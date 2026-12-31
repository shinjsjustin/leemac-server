const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { start } = require('../helpers/server');
const { makeShopDb } = require('../helpers/shopSqliteDb');
const { deletePart, PartDeleteError } = require('../../src/lib/partDelete');

let routeDb;
const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = {
    id: dbPath, filename: dbPath, loaded: true,
    exports: { execute: (...args) => routeDb.execute(...args), getConnection: () => routeDb.getConnection() },
};
const partRouter = require('../../src/routes/part');

// Part 1 has two files, part 2 has one.
function makeDb() {
    const db = makeShopDb();
    db.sqlite.exec(`
        CREATE TABLE part_list_item (list_id INTEGER, part_id INTEGER);
        CREATE TABLE admin_part_list_item (list_id INTEGER, part_id INTEGER);
        INSERT INTO part (number) VALUES ('A'), ('B');
        INSERT INTO uploaded_files (part_id, filename) VALUES (1, 'a.pdf'), (1, 'b.pdf'), (2, 'c.pdf');
    `);
    return db;
}

const column = (db, sql) => db.sqlite.prepare(sql).all().map((row) => Object.values(row)[0]);
const parts = (db) => column(db, 'SELECT id FROM part ORDER BY id');
const files = (db) => column(db, 'SELECT filename FROM uploaded_files ORDER BY id');

const refuses = (status, message) => (err) => {
    assert.ok(err instanceof PartDeleteError);
    assert.equal(err.status, status);
    assert.match(err.message, message);
    return true;
};

async function assertKept(db, status, message) {
    await assert.rejects(deletePart(db, 1), refuses(status, message));
    assert.deepEqual(parts(db), [1, 2]);
    assert.deepEqual(files(db), ['a.pdf', 'b.pdf', 'c.pdf']);
}

test('deletes an unused part and only its own files', async () => {
    const db = makeDb();
    await deletePart(db, 1);
    assert.deepEqual(parts(db), [2]);
    assert.deepEqual(files(db), ['c.pdf']);
});

test('refuses a part used on jobs, naming each job number once, and keeps its files', async () => {
    const db = makeDb();
    db.sqlite.exec(`
        INSERT INTO job (job_number) VALUES ('J-100'), ('J-200');
        INSERT INTO job_part (job_id, part_id) VALUES (1, 1), (1, 1), (2, 1);
    `);
    await assertKept(db, 409, /used on job J-100, J-200,/);
});

for (const table of ['part_list_item', 'admin_part_list_item']) {
    test(`refuses a part in ${table} and keeps its files`, async () => {
        const db = makeDb();
        db.sqlite.exec(`INSERT INTO ${table} (list_id, part_id) VALUES (1, 1)`);
        await assertKept(db, 409, /on a part list/);
    });
}

test('answers 404 for an unknown part and deletes nothing', async () => {
    const db = makeDb();
    await assert.rejects(deletePart(db, 99), refuses(404, /Part not found/));
    assert.deepEqual(files(db), ['a.pdf', 'b.pdf', 'c.pdf']);
});

test('keeps the files when deleting the part fails', async () => {
    const db = makeDb();
    db.sqlite.exec(`CREATE TRIGGER block BEFORE DELETE ON part BEGIN SELECT RAISE(ABORT, 'disk gone'); END`);
    await assert.rejects(deletePart(db, 1), /disk gone/);
    assert.deepEqual(files(db), ['a.pdf', 'b.pdf', 'c.pdf']);
});

test('turns a foreign key refusal into a 409 and keeps the files', async () => {
    const db = makeDb();
    const getConnection = db.getConnection;
    db.getConnection = async () => {
        const conn = await getConnection();
        return {
            ...conn,
            execute: async (sql, params) => {
                if (/^DELETE FROM part /.test(sql)) {
                    throw Object.assign(new Error('fk'), { code: 'ER_ROW_IS_REFERENCED_2' });
                }
                return conn.execute(sql, params);
            },
        };
    };
    await assertKept(db, 409, /still in use/);
});

test('locks the part row before anything else in the transaction', async () => {
    const db = makeDb();
    const statements = [];
    const getConnection = db.getConnection;
    db.getConnection = async () => {
        const conn = await getConnection();
        return { ...conn, execute: (sql, params) => { statements.push(sql); return conn.execute(sql, params); } };
    };
    await deletePart(db, 1);
    assert.match(statements[0], /FROM part WHERE id = \? FOR UPDATE$/);
});

async function sendDelete(db, query) {
    routeDb = db;
    const app = express();
    app.use((req, res, next) => { req.user = { role: 'admin', access: 3 }; next(); });
    app.use('/part', partRouter);
    const { baseUrl, close } = await start(app);
    try {
        const res = await fetch(`${baseUrl}/part/deletepart${query}`, { method: 'DELETE' });
        return { status: res.status, body: await res.json() };
    } finally { await close(); }
}

test('DELETE /deletepart answers 409 with the reason and keeps the files', async () => {
    const db = makeDb();
    db.sqlite.exec('INSERT INTO part_list_item (list_id, part_id) VALUES (1, 1)');
    const res = await sendDelete(db, '?id=1');
    assert.deepEqual(res, { status: 409, body: { error: 'This part is on a part list, so it cannot be deleted.' } });
    assert.deepEqual(files(db), ['a.pdf', 'b.pdf', 'c.pdf']);
});

test('DELETE /deletepart answers 404 for an unknown part', async () => {
    assert.equal((await sendDelete(makeDb(), '?id=99')).status, 404);
});

test('DELETE /deletepart answers 200 and removes an unused part', async () => {
    const db = makeDb();
    assert.equal((await sendDelete(db, '?id=1')).status, 200);
    assert.deepEqual(parts(db), [2]);
});
