const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { start } = require('../helpers/server');
const { makeFakeTxDb } = require('../helpers/fakeTxDb');

// The router module builds a default router on the real pool at require time; keep that off MySQL.
const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { execute: async () => [[]], query: async () => [[]] } };

const contracts = require('../../src/client/src/api/contracts/quoteRequestsAdminApi.json');
const { createQuoteRequestsAdminRouter } = require('../../src/routes/quoteRequestsAdmin');

const REQUEST = { id: 5, company_id: 2, client_id: '9', client_name: 'Bob', name: 'Brackets', need_by: null, note: null, status: 'sent', job_id: null };
const LINE = { id: 10, request_id: 5, position: 0, part_number: 'P-1', description: 'Bracket', rev: 'A', material: 'Al', finish: null, quantity: 3, price: '12.50', part_id: null, bourne_suggestion: '{"rev":"B"}' };
const FILE = { id: 20, line_id: 10, filename: 'a.pdf', mimetype: 'application/pdf', size: 4 };

function makeDb() {
    return makeFakeTxDb([
        { match: /FROM quote_request WHERE id/, rows: [REQUEST] },
        { match: /SELECT id, status FROM quote_request WHERE id/, rows: [REQUEST] },
        { match: /SELECT id FROM quote_request_line WHERE id = \? AND request_id/, rows: [{ id: 10 }] },
        { match: /FROM quote_request_line WHERE request_id = \? ORDER BY position, id/, rows: [LINE] },
        { match: /FROM quote_request_file WHERE request_id/, rows: [FILE] },
        { match: /FROM quote_request_file f\s+JOIN quote_request r/, rows: [{ filename: 'a.pdf', mimetype: 'application/pdf', content: Buffer.from('%PDF') }] },
        { match: /SELECT id FROM quote_request_line WHERE request_id/, rows: [{ id: 10 }] },
        { match: /SELECT id, part_number, description, rev, material, finish, quantity, price/, rows: [LINE] },
        { match: /FROM metadata/, rows: [{ metavalue: '"100"' }] },
        { match: /INSERT INTO job \(/, rows: { insertId: 77 } },
        { match: /INSERT IGNORE INTO part/, rows: { insertId: 31, affectedRows: 1 } },
        { match: /INSERT INTO job_part/, rows: { insertId: 41 } },
        { match: /FROM part p/, rows: [{ id: 31, number: 'P-1', description: 'Bracket', job_number: '90' }] },
    ]);
}

const PREFIX = '/internal/quote-requests';

// Two lines whose parts another company already uses. sourced puts both on a saved list's part.
function makeOwnedDb({ sourced }) {
    const numbers = { 18: 'OLD-1', 31: 'P-1', 32: 'P-2' };
    const idOf = (number) => Number(Object.keys(numbers).find((id) => numbers[id] === number));
    const source = sourced ? { source_part_id: 18 } : {};
    return makeFakeTxDb([
        { match: /SELECT id, company_id, client_id, client_name, note, status FROM quote_request/, rows: [REQUEST] },
        { match: /SELECT id, part_number, description, rev, material, finish, quantity, price/, rows: [
            { ...LINE, ...source },
            { ...LINE, ...source, id: 11, part_number: 'P-2' },
        ] },
        { match: /FROM metadata/, rows: [{ metavalue: '"100"' }] },
        { match: /INSERT INTO job \(/, rows: { insertId: 77 } },
        { match: /SELECT number FROM part WHERE id/, rows: ([id]) => [{ number: numbers[id] }] },
        { match: /INSERT IGNORE INTO part/, rows: { affectedRows: 0 } },
        { match: /SELECT id FROM part WHERE number/, rows: ([number]) => [{ id: idOf(number) }] },
        { match: /SELECT id, number, description FROM part WHERE id/, rows: ([id]) => [{ id, number: numbers[id], description: 'Bracket' }] },
        { match: /SELECT j\.company_id, jp\.details FROM job_part/, rows: [{ company_id: 3, details: null }] },
        { match: /SELECT name FROM company/, rows: [{ name: 'Acme' }] },
    ]);
}

async function send({ method, path, body }, db = makeDb()) {
    const app = express();
    app.use(express.json());
    app.use(PREFIX, createQuoteRequestsAdminRouter({ db }));
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}${path}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: body ? JSON.stringify(body) : undefined,
        });
        const text = await res.text();
        return { status: res.status, text };
    } finally { await server.close(); }
}

for (const [name, entry] of Object.entries(contracts)) {
    [].concat(entry).forEach((one, i) => {
        test(`${name} #${i + 1} request gets 2xx from the real router`, async () => {
            const { status } = await send(one);
            assert.ok(status >= 200 && status < 300, `${one.method} ${one.path} answered ${status}`);
        });
    });
}

const [bare, join, useNew] = contracts.createJob;
const refusedParts = async (one, options) => {
    const { status, text } = await send(one, makeOwnedDb(options));
    assert.equal(status, 409);
    return JSON.parse(text).lines.map((line) => [line.line_id, line.part_number]);
};

test('createJob join_existing body joins its own line only', async () => {
    assert.deepEqual(await refusedParts(bare, { sourced: false }), [[10, 'P-1'], [11, 'P-2']]);
    assert.deepEqual(await refusedParts(join, { sourced: false }), [[11, 'P-2']]);
});

test('createJob use_new_number body moves its own line to the typed number only', async () => {
    assert.deepEqual(await refusedParts(bare, { sourced: true }), [[10, 'OLD-1'], [11, 'OLD-1']]);
    assert.deepEqual(await refusedParts(useNew, { sourced: true }), [[10, 'P-1'], [11, 'OLD-1']]);
});
