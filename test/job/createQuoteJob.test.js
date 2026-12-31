const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');
const { makeFakeTxDb } = require('../helpers/fakeTxDb');
const { makePartOwnershipDb } = require('../helpers/partOwnershipDb');

const dbPath = require.resolve('../../src/db/db.js');
let db;
require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
        execute: (...a) => db.execute(...a),
        query: (...a) => db.query(...a),
        getConnection: (...a) => db.getConnection(...a),
    },
};

// A-1 is on an Acme job and B-2 on a Bolt Co job; the quotes below are for company 5.
function makeOwnedDb() {
    const owned = makePartOwnershipDb();
    owned.sqlite.exec(`
        INSERT INTO company (id, name) VALUES (2, 'Acme'), (3, 'Bolt Co'), (5, 'Cyan');
        UPDATE part SET number = 'B-2', description = 'Plate' WHERE id = 2;
        UPDATE part SET description = 'Bracket' WHERE id = 1;
        UPDATE job_part SET job_id = 2 WHERE id = 11;
        UPDATE job_part SET job_id = 3 WHERE id = 12;
        INSERT INTO job (id, job_number, company_id) VALUES (2, '38', 2), (3, '39', 3);
    `);
    return owned;
}

const snapshot = (owned) => ['job', 'part', 'job_part', 'metadata']
    .map((table) => owned.sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all().map((r) => ({ ...r })));

const CONFLICT_BODY = {
    error: 'Part A-1 belongs to Acme. Part B-2 belongs to Bolt Co. Use a different number or join anyway.',
    code: 'part_belongs_to_other_company',
    lines: [
        { index: 0, part_number: 'A-1', part_id: 1, companies: ['Acme'] },
        { index: 2, part_number: 'B-2', part_id: 2, companies: ['Bolt Co'] },
    ],
};
const CONFLICT_QUOTE = {
    company_id: 5,
    parts: [{ part_number: 'a-1', quantity: 2 }, { part_number: 'N-1', quantity: 1 }, { part_number: 'B-2', quantity: 1 }],
};

beforeEach(() => {
    db = makeFakeTxDb([
        { match: /SELECT metavalue FROM metadata/, rows: [{ metavalue: '"41"' }] },
        { match: /INSERT INTO job \(/, rows: { insertId: 7 } },
        { match: /INSERT IGNORE INTO part/, rows: { insertId: 9, affectedRows: 1 } },
        { match: /INSERT INTO job_part/, rows: { insertId: 55 } },
    ]);
});

async function post(body) {
    const app = express();
    app.use(express.json());
    app.use('/job', require('../../src/routes/job'));
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}/job/createquotejob`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        return { status: res.status, json: await res.json() };
    } finally {
        await server.close();
    }
}

test('createquotejob returns 201 with id, job_number and job_part_ids', async () => {
    const res = await post({ company_id: 5, parts: [{ part_number: 'A-1', quantity: 2 }] });
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(res.json, { id: 7, job_number: '42', job_part_ids: [55] });
});

test('createquotejob returns 400 for invalid input without opening a transaction', async () => {
    const res = await post({ company_id: 5, parts: [] });
    assert.strictEqual(res.status, 400);
    assert.ok(res.json.error);
    assert.strictEqual(db.calls.length, 0);
});

test('createquotejob returns 500 when the transaction fails', async () => {
    db = makeFakeTxDb([{ match: /SELECT metavalue/, error: new Error('down') }]);
    const res = await post({ company_id: 5, parts: [{ part_number: 'A-1', quantity: 2 }] });
    assert.strictEqual(res.status, 500);
    assert.ok(res.json.error);
});

const flagged = (...indexes) => CONFLICT_QUOTE.parts.map((line, i) => (indexes.includes(i) ? { ...line, join_existing: true } : line));

test('createquotejob answers 409 naming both conflicting lines and changes nothing', async () => {
    db = makeOwnedDb();
    const before = snapshot(db);
    const res = await post(CONFLICT_QUOTE);
    assert.strictEqual(res.status, 409);
    assert.deepStrictEqual(res.json, CONFLICT_BODY);
    assert.deepStrictEqual(snapshot(db), before);
});

test('createquotejob still answers 409 for the line that is not flagged', async () => {
    db = makeOwnedDb();
    const res = await post({ company_id: 5, parts: flagged(0) });
    assert.strictEqual(res.status, 409);
    assert.deepStrictEqual(res.json.lines, [CONFLICT_BODY.lines[1]]);
});

test('createquotejob answers 201 when both conflicting lines are flagged and keeps the descriptions', async () => {
    db = makeOwnedDb();
    const parts = flagged(0, 2).map((line) => ({ ...line, description: 'Other' }));
    const res = await post({ company_id: 5, parts });
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(res.json, { id: 4, job_number: '42', job_part_ids: [13, 14, 15] });
    const descriptions = db.sqlite.prepare('SELECT description FROM part WHERE id IN (1, 2) ORDER BY id').all();
    assert.deepStrictEqual(descriptions.map((r) => r.description), ['Bracket', 'Plate']);
});

test('createquotejob answers 201 when one line is renumbered and the other flagged', async () => {
    db = makeOwnedDb();
    const [first, second, third] = flagged(0);
    const res = await post({ company_id: 5, parts: [first, second, { ...third, part_number: 'B-3' }] });
    assert.strictEqual(res.status, 201);
});

test('createquotejob answers 201 for fee lines, same-company parts and new numbers', async () => {
    db = makeOwnedDb();
    db.sqlite.exec(`
        INSERT INTO part (id, number) VALUES (4, 'SETUP');
        INSERT INTO job_part (id, job_id, part_id, quantity, price, details) VALUES (13, 2, 4, 1, 1, '*Fee');
    `);
    const res = await post({
        company_id: 2,
        parts: [{ part_number: 'A-1', quantity: 1 }, { part_number: 'N-1', quantity: 1 }],
    });
    assert.deepStrictEqual([res.status, res.json.job_part_ids], [201, [14, 15]]);
    const fee = await post({ company_id: 5, parts: [{ part_number: 'SETUP', quantity: 1, material: 'Fee' }] });
    assert.deepStrictEqual([fee.status, fee.json.job_number], [201, '43']);
});
