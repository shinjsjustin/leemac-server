const { test } = require('node:test');
const assert = require('node:assert');
const { makeFakeTxDb } = require('../helpers/fakeTxDb');
const { makePartOwnershipDb } = require('../helpers/partOwnershipDb');
const { insertQuoteJob, QuoteJobError, normaliseParts } = require('../../src/lib/quoteJob');

function makeConn() {
    let partId = 10;
    let jobPartId = 100;
    const db = makeFakeTxDb([
        { match: /SELECT metavalue FROM metadata/, rows: [{ metavalue: '"41"' }] },
        { match: /INSERT INTO job \(/, rows: { insertId: 7 } },
        { match: /INSERT IGNORE INTO part/, rows: () => ({ insertId: (partId += 1), affectedRows: 1 }) },
        { match: /INSERT INTO job_part/, rows: () => ({ insertId: (jobPartId += 1) }) },
    ]);
    return db.getConnection().then((conn) => ({ db, conn }));
}

const part = (n) => ({ part_number: n, quantity: 1 });

test('insertQuoteJob returns job id, number, job_part_ids and part_ids in part order', async () => {
    const { conn } = await makeConn();
    const result = await insertQuoteJob(conn, { company_id: 5, attention: 'Bob', parts: [part('A'), part('B')] });
    assert.deepStrictEqual(result, { id: 7, job_number: '42', job_part_ids: [101, 102], part_ids: [11, 12] });
});

test('insertQuoteJob does not open, commit or roll back a transaction itself', async () => {
    const { db, conn } = await makeConn();
    await insertQuoteJob(conn, { company_id: 5, parts: [part('A')] });
    assert.deepStrictEqual(db.calls.filter((c) => c.tx), []);
});

test('insertQuoteJob rejects a body without parts with a 400', async () => {
    const { conn } = await makeConn();
    await assert.rejects(insertQuoteJob(conn, { company_id: 5, parts: [] }), (e) => e instanceof QuoteJobError && e.status === 400);
});

test('normaliseParts carries join_existing, attaches_files and line_id through unchanged', () => {
    const [line] = normaliseParts([{ ...part('A'), join_existing: 'true', attaches_files: true, line_id: 31 }]);
    assert.deepStrictEqual(
        [line.join_existing, line.attaches_files, line.line_id],
        ['true', true, 31]
    );
});

test('insertQuoteJob refuses a fee line that attaches files to another company part and names its line_id', async () => {
    const owned = makePartOwnershipDb();
    owned.sqlite.exec(`
        INSERT INTO company (id, name) VALUES (2, 'Acme');
        INSERT INTO job (id, job_number, company_id) VALUES (2, '39', 2);
        UPDATE job_part SET job_id = 2, details = '*Fee' WHERE id = 11;
    `);
    const line = { part_number: 'A-1', quantity: 1, material: 'Fee', attaches_files: true, line_id: 31 };
    await assert.rejects(insertQuoteJob(owned, { company_id: 5, parts: [line] }), (e) => {
        assert.strictEqual(e.status, 409);
        assert.deepStrictEqual(e.body.lines, [{ index: 0, line_id: 31, part_number: 'A-1', part_id: 1, companies: ['Acme'] }]);
        return true;
    });
});
