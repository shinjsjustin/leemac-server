const { test } = require('node:test');
const assert = require('node:assert');
const { makeShopDb } = require('../helpers/shopSqliteDb');
const { moveJobCompany } = require('../../src/lib/jobMove');

const A = 1;
const B = 2;

// Job 10 moves; job 20 is the bystander. Note 2 was stamped by a client of company 9.
function seeded() {
    const db = makeShopDb();
    db.sqlite.exec(`
        INSERT INTO job (id, job_number, company_id) VALUES (10, 'J10', 1), (20, 'J20', 1);
        INSERT INTO note (id, content, userid, jobid, company_id) VALUES
            (1, 'bourne', 1, 10, NULL), (2, 'stamped', 1, 10, 9), (3, 'other', 1, 20, NULL);
        INSERT INTO star_status_history (id, job_part_id, job_id, company_id, to_status, source) VALUES
            (1, 1, 10, 1, 'open', 'x'), (2, 2, 20, 1, 'open', 'x');
    `);
    return db;
}
const notes = (db) => db.sqlite.prepare('SELECT company_id FROM note ORDER BY id').all().map((r) => r.company_id);
const history = (db) => db.sqlite.prepare('SELECT company_id FROM star_status_history ORDER BY id').all().map((r) => r.company_id);
const jobCompany = (db) => db.sqlite.prepare('SELECT company_id FROM job WHERE id = 10').get().company_id;

test('stamps the old company on unstamped notes and hands the history to the new one', async () => {
    const db = seeded();
    await moveJobCompany(db, 10, B);
    assert.deepStrictEqual(notes(db), [A, 9, null]);
    assert.deepStrictEqual(history(db), [B, A]);
    assert.strictEqual(jobCompany(db), A);
});

test('takes a string job id and company id', async () => {
    const db = seeded();
    await moveJobCompany(db, '10', '2');
    assert.deepStrictEqual(notes(db), [A, 9, null]);
    assert.deepStrictEqual(history(db), [B, A]);
});

for (const [name, jobId, companyId] of [
    ['the company is unchanged', 10, 1],
    ['the unchanged company is a string', 10, '1'],
    ['the new company is undefined', 10, undefined],
    ['the new company is null', 10, null],
    ['the new company is empty', 10, ''],
    ['the new company is whitespace', 10, '  '],
    ['the job is missing', 99, 2],
]) {
    test(`writes nothing when ${name}`, async () => {
        const db = seeded();
        await moveJobCompany(db, jobId, companyId);
        assert.deepStrictEqual(notes(db), [null, 9, null]);
        assert.deepStrictEqual(history(db), [A, A]);
    });
}
