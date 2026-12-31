const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createMigrationDb } = require('../helpers/migrationSqlite');

const sql = fs.readFileSync(path.join(__dirname, '../../src/db/schema.sql'), 'utf8');
const chunks = sql
  .split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
  .split('CREATE TABLE').slice(1).map((chunk) => ({
  name: /^\s*`?(\w+)`?/.exec(chunk)[1],
  body: chunk.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').trim(),
}));

test('every CREATE TABLE statement ends with a semicolon', () => {
  for (const { name, body } of chunks) {
    assert.ok(body.endsWith(';'), `${name} is not terminated with ;`);
  }
});

for (const table of ['auth_session', 'auth_token', 'auth_backup_code']) {
  test(`${table} is closed with a parenthesis, optional table options, then a semicolon`, () => {
    const chunk = chunks.find((c) => c.name === table);
    assert.ok(chunk, `${table} not found`);
    assert.match(chunk.body, /\)[^;()]*;$/);
  });
}

const STUBS = ['company', 'job', 'admin', 'financial_period']
  .map((name) => `CREATE TABLE ${name} (id INT NOT NULL AUTO_INCREMENT, PRIMARY KEY (id)) ENGINE=InnoDB;`)
  .join('\n');

const tableFromSchema = (name) => {
  const chunk = chunks.find((c) => c.name === name);
  assert.ok(chunk, `${name} not found`);
  return `CREATE TABLE ${chunk.body}`;
};

const openDb = () => {
  const mdb = createMigrationDb();
  mdb.run(STUBS);
  mdb.run(['clients', 'job_period', 'job_admin'].map(tableFromSchema).join('\n'));
  for (const parent of ['company', 'job', 'admin', 'financial_period']) {
    mdb.db.exec(`INSERT INTO ${parent} (id) VALUES (1), (2)`);
  }
  return mdb.db;
};

const insertClient = (db, { email = null, username = null, company = 1 } = {}) =>
  db.prepare('INSERT INTO clients (name, email, username, company_id) VALUES (?, ?, ?, ?)')
    .run('Pat', email, username, company);
const insertPeriod = (db, job, period) =>
  db.prepare('INSERT INTO job_period (job_id, financial_period_id) VALUES (?, ?)').run(job, period);
const insertJobAdmin = (db, job, admin) =>
  db.prepare('INSERT INTO job_admin (job_id, admin_id) VALUES (?, ?)').run(job, admin);
const countOf = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test('a client needs only a name and starts with no failed logins', () => {
  const db = openDb();
  db.prepare("INSERT INTO clients (name) VALUES ('Pat')").run();

  assert.deepEqual({ ...db.prepare('SELECT * FROM clients').get() }, {
    id: 1, name: 'Pat', email: null, password: null, company_id: null, username: null,
    email_verified_at: null, failed_logins: 0, locked_until: null, totp_secret: null,
    totp_enabled_at: null, totp_last_step: null,
  });
  assert.throws(() => db.prepare('INSERT INTO clients (name) VALUES (NULL)').run(), /NOT NULL/);
});

test('a second client with the same email or username is refused', () => {
  const db = openDb();
  insertClient(db, { email: 'a@x.test', username: 'a' });

  assert.throws(() => insertClient(db, { email: 'a@x.test', username: 'b' }), /UNIQUE/);
  assert.throws(() => insertClient(db, { email: 'b@x.test', username: 'a' }), /UNIQUE/);
  assert.equal(countOf(db, 'clients'), 1);
});

test('a client company must exist, follows an id change and becomes NULL on delete', () => {
  const db = openDb();
  insertClient(db, { company: 1 });
  assert.throws(() => insertClient(db, { company: 99 }), /FOREIGN KEY/);

  db.exec('UPDATE company SET id = 7 WHERE id = 1');
  assert.equal(db.prepare('SELECT company_id FROM clients').get().company_id, 7);

  db.exec('DELETE FROM company WHERE id = 7');
  assert.equal(db.prepare('SELECT company_id FROM clients').get().company_id, null);
});

for (const { table, insert, parents } of [
  { table: 'job_period', insert: insertPeriod, parents: ['job', 'financial_period'] },
  { table: 'job_admin', insert: insertJobAdmin, parents: ['job', 'admin'] },
]) {
  test(`${table} refuses a repeated pair, a missing parent and a NULL`, () => {
    const db = openDb();
    insert(db, 1, 1);
    insert(db, 1, 2);
    insert(db, 2, 1);

    assert.throws(() => insert(db, 1, 1), /UNIQUE/);
    assert.throws(() => insert(db, 99, 1), /FOREIGN KEY/);
    assert.throws(() => insert(db, 1, 99), /FOREIGN KEY/);
    assert.throws(() => insert(db, null, 1), /NOT NULL/);
    assert.throws(() => insert(db, 1, null), /NOT NULL/);
    assert.equal(countOf(db, table), 3);
  });

  for (const parent of parents) {
    test(`deleting a ${parent} removes its ${table} rows`, () => {
      const db = openDb();
      insert(db, 1, 1);
      insert(db, 2, 2);

      db.exec(`DELETE FROM ${parent} WHERE id = 1`);

      assert.equal(countOf(db, table), 1);
    });
  }
}

test('the helper still rejects syntax it was not taught', () => {
  const mdb = createMigrationDb();
  mdb.run(STUBS);
  const table = (fk, options = ' ENGINE=InnoDB') =>
    `CREATE TABLE t (id INT NOT NULL, a INT NULL, ${fk})${options}`;
  const named = 'CONSTRAINT fk_t FOREIGN KEY (a) REFERENCES company (id)';

  assert.throws(() => mdb.run(table(`${named} ON UPDATE SET NULL`)), /unsupported foreign key/);
  assert.throws(() => mdb.run(table('CONSTRAINT uq_t UNIQUE (a)')), /unsupported foreign key/);
  assert.throws(
    () => mdb.run(table(named, ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=latin1_bin')),
    /unsupported table option/
  );
});
