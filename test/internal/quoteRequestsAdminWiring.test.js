const { test } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');
const { makeFakeTxDb } = require('../helpers/fakeTxDb');
const { assertMysqlQuotesClosed } = require('../helpers/mysqlSql');
const { makePartOwnershipDb } = require('../helpers/partOwnershipDb');

// The router module builds a default router on the real pool at require time; keep that off MySQL.
const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { execute: async () => [[]], query: async () => [[]] } };
const { createQuoteRequestsAdminRouter } = require('../../src/routes/quoteRequestsAdmin');

const REQUEST = { id: 5, company_id: 2, client_id: '9', client_name: 'Bob', name: 'Brackets', need_by: null, note: null, status: 'sent', job_id: null };
const LINE = { id: 10, request_id: 5, position: 0, part_number: 'P-1', description: 'Bracket', rev: 'A', material: 'Al', finish: null, quantity: 3, price: '12.50', part_id: null, bourne_suggestion: '{"rev":"B"}' };
const FILE = { id: 20, line_id: 10, filename: 'a.pdf', mimetype: 'application/pdf', size: 4 };

function makeDb(request = REQUEST) {
    return makeFakeTxDb([
        { match: /FROM quote_request WHERE id/, rows: [request] },
        { match: /FROM quote_request_line WHERE request_id = \? ORDER BY position, id/, rows: [LINE] },
        { match: /FROM quote_request_file WHERE request_id/, rows: [FILE] },
        { match: /SELECT id FROM quote_request_line WHERE request_id/, rows: [{ id: 10 }] },
        { match: /SELECT id, part_number, description, rev, material, finish, quantity, price/, rows: [LINE] },
        { match: /FROM metadata/, rows: [{ metavalue: '"100"' }] },
        { match: /INSERT INTO job \(/, rows: { insertId: 77 } },
        { match: /INSERT IGNORE INTO part/, rows: { insertId: 31, affectedRows: 1 } },
        { match: /INSERT INTO job_part/, rows: { insertId: 41 } },
        { match: /FROM part p/, rows: [{ id: 31, number: 'P-1', description: 'Bracket', job_number: '90' }] },
    ]);
}

async function call(db, method, path, body) {
    const app = express();
    app.use(express.json());
    app.use('/q', createQuoteRequestsAdminRouter({ db }));
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}/q${path}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined,
        });
        const result = { status: res.status, body: await res.json() };
        (db.calls ?? []).filter((c) => c.sql).forEach((c) => assertMysqlQuotesClosed(c.sql));
        return result;
    } finally { await server.close(); }
}

test('GET /:id returns the review with priced lines, parsed suggestion and files', async () => {
    const res = await call(makeDb(), 'GET', '/5');
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.id, 5);
    assert.strictEqual(res.body.lines[0].price, '12.50');
    assert.deepStrictEqual(res.body.lines[0].bourne_suggestion, { rev: 'B' });
    assert.deepStrictEqual(res.body.lines[0].files, [FILE]);
    assert.deepStrictEqual(res.body.files, []);
});

test('GET /:id is 404 for a draft request', async () => {
    assert.strictEqual((await call(makeDb({ ...REQUEST, status: 'draft' }), 'GET', '/5')).status, 404);
});

test('PUT /:id saves the lines in a transaction and returns the review', async () => {
    const db = makeDb();
    const res = await call(db, 'PUT', '/5', { lines: [{ id: 10, part_number: ' P-1 ', quantity: 4, price: '15' }] });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body.id, 5);
    assert.ok(Array.isArray(res.body.lines));
    const update = db.calls.find((c) => /UPDATE quote_request_line SET part_number/.test(c.sql));
    assert.strictEqual(update.params[0], 'P-1');
    assert.strictEqual(update.params[5], 4);
    assert.ok(db.calls.some((c) => c.tx === 'commit'));
});

test('PUT /:id answers 400 when lines is not an array', async () => {
    const res = await call(makeDb(), 'PUT', '/5', {});
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error, 'lines must be an array.');
});

test('POST /:id/check lists the matches for the typed numbers', async () => {
    const res = await call(makeDb(), 'POST', '/5/check', { lines: [{ id: 10, part_number: 'P-1' }] });
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.body[0].line_id, 10);
    assert.deepStrictEqual(res.body[0].matches.map((m) => [m.id, m.number, m.match]), [[31, 'P-1', 'join']]);
});

test('POST /:id/check answers 400 for a non-array body', async () => {
    const res = await call(makeDb(), 'POST', '/5/check', {});
    assert.strictEqual(res.status, 400);
    assert.strictEqual(res.body.error, 'lines must be an array.');
});

test('POST /:id/job answers 201 with the new job id and number', async () => {
    const db = makeDb();
    const res = await call(db, 'POST', '/5/job');
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(res.body, { id: 77, job_number: '101' });
    assert.ok(db.calls.some((c) => /UPDATE quote_request SET status = 'job_created'/.test(c.sql)));
    assert.ok(db.calls.some((c) => c.tx === 'commit'));
});

test('POST /:id/job answers 409 when the request already has a job', async () => {
    const res = await call(makeDb({ ...REQUEST, status: 'job_created' }), 'POST', '/5/job');
    assert.strictEqual(res.status, 409);
});

// Real SQL: company 2 asks; Acme's part A-1 and Bolt Co's part A-2 are each on one of their jobs.
function makeRealDb(lines) {
    const db = makePartOwnershipDb();
    db.sqlite.function('NOW', () => '2026-01-01 00:00:00');
    db.sqlite.exec(`
        DROP TABLE quote_request;
        CREATE TABLE quote_request (
            id INTEGER PRIMARY KEY, company_id INTEGER, client_id TEXT, client_name TEXT, note TEXT,
            status TEXT, job_id INTEGER, reviewed_at TEXT, updated_at TEXT
        );
        CREATE TABLE quote_request_line (
            id INTEGER PRIMARY KEY, request_id INTEGER, position INTEGER, part_number TEXT, description TEXT,
            rev TEXT, material TEXT, finish TEXT, quantity INTEGER, price REAL, source_part_id INTEGER, part_id INTEGER
        );
        CREATE TABLE quote_request_file (
            id INTEGER PRIMARY KEY, request_id INTEGER, line_id INTEGER, filename TEXT, mimetype TEXT,
            size INTEGER, content BLOB
        );
        INSERT INTO company (id, name) VALUES (2, 'Mine'), (3, 'Acme'), (4, 'Bolt Co');
        INSERT INTO job (id, job_number, company_id) VALUES (2, '39', 3), (3, '38', 4);
        UPDATE job_part SET job_id = 2 WHERE id = 11;
        UPDATE job_part SET job_id = 3 WHERE id = 12;
        INSERT INTO quote_request (id, company_id, client_id, client_name, status) VALUES (5, 2, '9', 'Bob', 'sent');
    `);
    const insert = db.sqlite.prepare(
        `INSERT INTO quote_request_line (id, request_id, position, part_number, description, quantity, price, source_part_id)
         VALUES (?, 5, ?, ?, ?, 1, 2, ?)`
    );
    lines.forEach((l, i) => insert.run(l.id, i, l.part_number, l.description ?? null, l.source_part_id ?? null));
    return db;
}

const rows = (db, sql) => db.sqlite.prepare(sql).all().map((r) => ({ ...r }));
const snapshot = (db) => ['quote_request', 'quote_request_line', 'job', 'job_part', 'part', 'uploaded_files', 'metadata']
    .map((table) => rows(db, `SELECT * FROM ${table}`));
const linePartIds = (db) => rows(db, 'SELECT part_id FROM quote_request_line ORDER BY position').map((r) => r.part_id);
const createJob = (db, body) => call(db, 'POST', '/5/job', body);

const CONFLICTS = [{ id: 31, part_number: 'A-1', description: 'Mine 1' }, { id: 32, part_number: 'a-2' }];

test('POST /:id/job answers 409 naming both conflicting lines and changes nothing', async () => {
    const db = makeRealDb(CONFLICTS);
    db.sqlite.exec("INSERT INTO quote_request_file (request_id, line_id, filename, size) VALUES (5, 31, 'a.pdf', 4)");
    const before = snapshot(db);

    const res = await createJob(db);

    assert.strictEqual(res.status, 409);
    assert.deepStrictEqual(res.body, {
        error: 'Part A-1 belongs to Acme. Part A-2 belongs to Bolt Co. Use a different number or join anyway.',
        code: 'part_belongs_to_other_company',
        lines: [
            { index: 0, line_id: 31, part_number: 'A-1', part_id: 1, companies: ['Acme'] },
            { index: 1, line_id: 32, part_number: 'A-2', part_id: 2, companies: ['Bolt Co'] },
        ],
    });
    assert.deepStrictEqual(snapshot(db), before);
});

test('POST /:id/job lets a join_existing choice cover only its own line', async () => {
    const res = await createJob(makeRealDb(CONFLICTS), { lines: [{ id: 31, join_existing: true }] });

    assert.strictEqual(res.status, 409);
    assert.deepStrictEqual(res.body.lines.map((l) => l.line_id), [32]);
});

test('POST /:id/job creates the job once every refused line is joined or renumbered', async () => {
    const db = makeRealDb([CONFLICTS[0], { id: 32, part_number: 'NEW-9', source_part_id: 2 }]);

    const res = await createJob(db, { lines: [{ id: 31, join_existing: true }, { id: 32, use_new_number: true }] });

    assert.strictEqual(res.status, 201);
    const [made] = rows(db, "SELECT id FROM part WHERE number = 'NEW-9'");
    assert.deepStrictEqual(linePartIds(db), [1, made.id]);
});

test('POST /:id/job uses the source part of a saved-list line without use_new_number', async () => {
    const db = makeRealDb([{ id: 31, part_number: 'NEW-9', source_part_id: 3 }]);

    assert.strictEqual((await createJob(db, { lines: [] })).status, 201);
    assert.deepStrictEqual(linePartIds(db), [3]);
});

test('POST /:id/job joins the part matching the typed number of a use_new_number line', async () => {
    const db = makeRealDb([{ id: 31, part_number: 'a - 3', source_part_id: 1 }]);

    assert.strictEqual((await createJob(db, { lines: [{ id: 31, use_new_number: true }] })).status, 201);
    assert.deepStrictEqual(linePartIds(db), [3]);
});

test('POST /:id/job still checks the typed number of a use_new_number line', async () => {
    const db = makeRealDb([{ id: 31, part_number: 'A-2', source_part_id: 3 }]);

    const res = await createJob(db, { lines: [{ id: 31, use_new_number: true }] });

    assert.strictEqual(res.status, 409);
    assert.deepStrictEqual(res.body.lines.map((l) => [l.line_id, l.part_id]), [[31, 2]]);
});

test('POST /:id/job asks about a fee part when the request line attaches a file', async () => {
    const db = makeRealDb([{ id: 31, part_number: 'A-1', description: 'Setup fee' }]);
    db.sqlite.exec("UPDATE part SET description = 'Setup fee' WHERE id = 1");
    db.sqlite.exec("INSERT INTO quote_request_file (request_id, line_id, filename, size) VALUES (5, 31, 'a.pdf', 4)");

    assert.strictEqual((await createJob(db)).status, 409);
});

test('POST /:id/job keeps an existing description and fills an empty one', async () => {
    const db = makeRealDb([
        { id: 31, part_number: 'A-1', description: 'Theirs' },
        { id: 32, part_number: 'A-3', description: 'Filled' },
    ]);
    db.sqlite.exec("UPDATE part SET description = 'Original' WHERE id = 1");

    assert.strictEqual((await createJob(db, { lines: [{ id: 31, join_existing: true }] })).status, 201);
    assert.deepStrictEqual(
        rows(db, 'SELECT description FROM part WHERE id IN (1, 3) ORDER BY id').map((r) => r.description),
        ['Original', 'Filled']
    );
});

test('POST /:id/job answers 400 for a lines value that is not a list or an unknown line id', async () => {
    const db = makeRealDb([{ id: 31, part_number: 'NEW-1' }]);
    const before = snapshot(db);

    for (const lines of [null, 'x', { id: 31 }, [{ id: 99, join_existing: true }], [null]]) {
        assert.strictEqual((await createJob(db, { lines })).status, 400, JSON.stringify(lines));
    }
    assert.deepStrictEqual(snapshot(db), before);
});
