const test = require('node:test');
const assert = require('node:assert');

const { computeTotals, recalcJobTotals, withJobTotals, withTaxTotals } = require('../../src/lib/jobTotals');
const { makeShopDb } = require('../helpers/shopSqliteDb');
const { makeFakeTxDb } = require('../helpers/fakeTxDb');

test('computeTotals adds percent tax to the subtotal in cents', () => {
    assert.deepStrictEqual(computeTotals(23250, { tax: null, tax_percent: 10.25 }), {
        subtotal: 23250, tax: 2383.13, total_cost: 25633.13,
    });
});

test('computeTotals rounds an exact half cent up', () => {
    // 35 * 2.3% is 0.805, which float math holds as 0.80499...
    assert.deepStrictEqual(computeTotals(35, { tax_percent: 2.3 }), { subtotal: 35, tax: 0.81, total_cost: 35.81 });
});

test('computeTotals uses a flat tax above 0 over the percent', () => {
    assert.deepStrictEqual(computeTotals(100, { tax: 7.5, tax_percent: 10 }), { subtotal: 100, tax: 7.5, total_cost: 107.5 });
});

test('computeTotals falls back to the percent when the flat tax is zero or null', () => {
    for (const tax of [0, '0.00', null]) {
        assert.deepStrictEqual(computeTotals(100, { tax, tax_percent: 10 }), { subtotal: 100, tax: 10, total_cost: 110 });
    }
});

test('computeTotals accepts the DECIMAL strings the driver returns', () => {
    assert.deepStrictEqual(computeTotals('200.10', { tax: '0.20', tax_percent: '9.00' }), {
        subtotal: 200.1, tax: 0.2, total_cost: 200.3,
    });
});

test('computeTotals treats null subtotal and tax fields as zero', () => {
    assert.deepStrictEqual(computeTotals(null, { tax: null, tax_percent: null }), { subtotal: 0, tax: 0, total_cost: 0 });
});

const JOB_ID = 1;

// Job 1 has parts worth 2 * 10.25 + 3 * 1.10 = 23.80; job 2's part must not count.
function seedDb({ tax = null, taxPercent = 10 } = {}) {
    const db = makeShopDb();
    const addJob = db.sqlite.prepare('INSERT INTO job (id, tax, tax_percent, subtotal, total_cost) VALUES (?, ?, ?, 1, 1)');
    addJob.run(JOB_ID, tax, taxPercent);
    addJob.run(2, null, null);
    const addPart = db.sqlite.prepare('INSERT INTO job_part (job_id, price, quantity) VALUES (?, ?, ?)');
    addPart.run(JOB_ID, 10.25, 2);
    addPart.run(JOB_ID, 1.1, 3);
    addPart.run(2, 500, 1);
    return db;
}

const readJob = (db, id = JOB_ID) => ({
    ...db.sqlite.prepare('SELECT subtotal, tax, total_cost FROM job WHERE id = ?').get(id),
});

test('recalcJobTotals saves subtotal and total from the job parts and leaves job.tax alone', async () => {
    const db = seedDb();

    const totals = await recalcJobTotals(db, JOB_ID);

    assert.deepStrictEqual(totals, { subtotal: 23.8, tax: 2.38, total_cost: 26.18 });
    assert.deepStrictEqual(readJob(db), { subtotal: 23.8, tax: null, total_cost: 26.18 });
    assert.deepStrictEqual(readJob(db, 2), { subtotal: 1, tax: null, total_cost: 1 });
});

test('recalcJobTotals adds a flat tax and keeps the stored value', async () => {
    const db = seedDb({ tax: 5 });

    await recalcJobTotals(db, JOB_ID);

    assert.deepStrictEqual(readJob(db), { subtotal: 23.8, tax: 5, total_cost: 28.8 });
});

test('recalcJobTotals saves zero totals for a job with no parts', async () => {
    const db = seedDb();
    db.sqlite.exec('DELETE FROM job_part');

    await recalcJobTotals(db, JOB_ID);

    assert.deepStrictEqual(readJob(db), { subtotal: 0, tax: null, total_cost: 0 });
});

test('recalcJobTotals returns null for a job that does not exist', async () => {
    assert.strictEqual(await recalcJobTotals(seedDb(), 99), null);
});

test('withJobTotals locks the job row, writes, recalculates and commits', async () => {
    const db = makeFakeTxDb([{ match: /^SELECT tax/, rows: [{ tax: null, tax_percent: '10.00' }] }]);

    const result = await withJobTotals(db, JOB_ID, async (conn) => {
        await conn.execute('DELETE FROM job_part WHERE id = ?', [7]);
        return 'written';
    });

    assert.strictEqual(result, 'written');
    const steps = db.calls.map((call) => call.tx || call.sql.split(' ')[0]);
    assert.deepStrictEqual(steps, [
        'beginTransaction', 'SELECT', 'DELETE', 'SELECT', 'SELECT', 'UPDATE', 'commit', 'release',
    ]);
    assert.deepStrictEqual(db.calls[1], { sql: 'SELECT id FROM job WHERE id = ? FOR UPDATE', params: [JOB_ID] });
});

test('withJobTotals stores totals that include the write', async () => {
    const db = seedDb();

    await withJobTotals(db, JOB_ID, (conn) => conn.execute('UPDATE job_part SET quantity = 4 WHERE price = ?', [10.25]));

    assert.deepStrictEqual(readJob(db), { subtotal: 44.3, tax: null, total_cost: 48.73 });
});

test('withJobTotals rolls back the write and the totals when the write fails', async () => {
    const db = seedDb();

    await assert.rejects(withJobTotals(db, JOB_ID, async (conn) => {
        await conn.execute('DELETE FROM job_part WHERE job_id = ?', [JOB_ID]);
        throw new Error('write failed');
    }), /write failed/);

    assert.strictEqual(db.sqlite.prepare('SELECT COUNT(*) AS n FROM job_part').get().n, 3);
    assert.deepStrictEqual(readJob(db), { subtotal: 1, tax: null, total_cost: 1 });
});

test('withJobTotals rolls back the write when saving the totals fails', async () => {
    const db = seedDb();
    db.sqlite.exec("CREATE TRIGGER no_totals BEFORE UPDATE ON job BEGIN SELECT RAISE(ABORT, 'totals failed'); END");

    await assert.rejects(
        withJobTotals(db, JOB_ID, (conn) => conn.execute('DELETE FROM job_part WHERE job_id = ?', [JOB_ID])),
        /totals failed/
    );

    assert.strictEqual(db.sqlite.prepare('SELECT COUNT(*) AS n FROM job_part').get().n, 3);
});

const STORED = { subtotal: 1, total_cost: 1 };
const RECALCULATED = { subtotal: 23.8, total_cost: 26.18 };

for (const [name, before, set, expected] of [
    ['numbers a job whose invoice number was spaces', { number: '  ' }, "invoice_number = '12'", RECALCULATED],
    ['renumbers a numbered job', { number: '11' }, "invoice_number = '12'", STORED],
    ['blanks an invoice number', { number: '11' }, 'invoice_number = NULL', STORED],
    ['turns a null flat tax into zero', {}, 'tax = 0', STORED],
    ['adds one cent of flat tax', {}, 'tax = 0.01', { subtotal: 23.8, total_cost: 23.81 }],
]) {
    test(`withTaxTotals ${expected === STORED ? 'keeps' : 'recalculates'} totals when the write ${name}`, async () => {
        const db = seedDb();
        db.sqlite.prepare('UPDATE job SET invoice_number = ? WHERE id = ?').run(before.number ?? null, JOB_ID);

        await withTaxTotals(db, JOB_ID, (conn) => conn.execute(`UPDATE job SET ${set} WHERE id = ?`, [JOB_ID]));

        const { subtotal, total_cost } = readJob(db);
        assert.deepStrictEqual({ subtotal, total_cost }, expected);
    });
}

test('withTaxTotals locks the job before writing and returns what the write returned', async () => {
    const db = makeFakeTxDb([{ match: /^SELECT tax/, rows: [{ tax: '5.00', tax_percent: '10.00', invoice_number: '12' }] }]);

    const result = await withTaxTotals(db, JOB_ID, async (conn) => {
        await conn.execute('UPDATE job SET attention = ? WHERE id = ?', ['Bo', JOB_ID]);
        return 'written';
    });

    assert.strictEqual(result, 'written');
    assert.deepStrictEqual(db.calls.map((call) => call.tx || call.sql.split(' ')[0]),
        ['beginTransaction', 'SELECT', 'UPDATE', 'SELECT', 'commit', 'release']);
    assert.match(db.calls[1].sql, /FOR UPDATE$/);
});

test('withTaxTotals returns the write result without recalculating for an unknown job', async () => {
    const db = makeFakeTxDb();

    assert.strictEqual(await withTaxTotals(db, 99, async () => 'written'), 'written');
    assert.strictEqual(db.calls.some((call) => /^UPDATE/.test(call.sql)), false);
});
