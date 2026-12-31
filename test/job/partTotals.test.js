const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');
const { makePartOwnershipDb } = require('../helpers/partOwnershipDb');

const dbPath = require.resolve('../../src/db/db.js');
let db;
require.cache[dbPath] = {
    id: dbPath,
    filename: dbPath,
    loaded: true,
    exports: {
        execute: (...a) => db.execute(...a),
        getConnection: (...a) => db.getConnection(...a),
    },
};

const { addPartToJob, updateJobPart, removeJobPart } = require('../../src/lib/jobParts');
const { addDrawingPartToJob } = require('../../src/lib/jobDrawings');
const { createQuoteJob } = require('../../src/lib/quoteJob');

beforeEach(() => {
    db = makePartOwnershipDb();
});

const jobRow = (id = 1) => ({ ...db.sqlite.prepare('SELECT subtotal, tax, total_cost FROM job WHERE id = ?').get(id) });
const partRows = () => db.sqlite.prepare('SELECT id, quantity FROM job_part ORDER BY id').all().map((r) => ({ ...r }));
const totals = (subtotal, total_cost) => ({ subtotal, tax: null, total_cost });
const STALE = totals(999, 999);
const failTotals = () => db.sqlite.exec(
    `CREATE TRIGGER fail_totals BEFORE UPDATE OF total_cost ON job BEGIN SELECT RAISE(ABORT, 'totals down'); END`
);

async function send(method, path, body) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        req.user = { role: 'admin', access: 3 };
        next();
    });
    app.use('/job', require('../../src/routes/job'));
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}/job/${path}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        return { status: res.status, json: await res.json() };
    } finally {
        await server.close();
    }
}

// Bodies exactly as AddPart.js and JobParts.js send them.
const joinBody = {
    jobId: '1', partId: 3, quantity: '3', price: '2.50', rev: '', details: '', material: '', finish: '', stock_size: '',
};
const editBody = {
    jobId: '1', partId: 1, quantity: 4, price: 10, rev: 'B', details: '', material: '', finish: '', stock_size: '', note: null,
};
const removeBody = { jobId: '1', partId: 1 };

const ROUTES = [
    ['jobpartjoin', 'POST', joinBody, 201, totals(32.5, 35.75)],
    ['updatejobpartjoin', 'POST', editBody, 200, totals(45, 49.5)],
    ['jobpartremove', 'DELETE', removeBody, 200, totals(5, 5.5)],
];

for (const [path, method, body, status, expected] of ROUTES) {
    test(`${path} saves the job totals`, async () => {
        const res = await send(method, path, body);
        assert.strictEqual(res.status, status);
        assert.deepStrictEqual(jobRow(), expected);
    });

    test(`${path} rolls the part change back when the totals cannot be saved`, async (t) => {
        t.mock.method(console, 'error', () => {});
        failTotals();
        const before = partRows();
        const res = await send(method, path, body);
        assert.strictEqual(res.status, 500);
        assert.deepStrictEqual(partRows(), before);
        assert.deepStrictEqual(jobRow(), STALE);
    });
}

test('updatejobparts saves the good lines and their totals when one line fails', async () => {
    const res = await send('POST', 'updatejobparts', {
        jobId: '1', parts: [{ job_part_id: 11, quantity: '7' }, { job_part_id: 12, quantity: '0' }],
    });
    assert.deepStrictEqual(res.json, { saved: [11], failed: [{ job_part_id: 12, error: 'Invalid quantity' }] });
    assert.deepStrictEqual(jobRow(), totals(75, 82.5));
});

const LIB = [
    ['addPartToJob by part_id', () => addPartToJob(db, 1, { part_id: 3, quantity: 3, price: 2.5 }), totals(32.5, 35.75)],
    ['addPartToJob by part_number', () => addPartToJob(db, 1, { part_number: 'N-1', quantity: 1, price: 1 }), totals(26, 28.6)],
    ['updateJobPart', () => updateJobPart(db, 1, 11, { price: '20' }), totals(45, 49.5)],
    ['removeJobPart', () => removeJobPart(db, 1, 11), totals(5, 5.5)],
    ['addDrawingPartToJob', () => addDrawingPartToJob(db, 1, { part_number: 'D-1', price: '5' }, {
        drawing: [{ originalname: 'd.pdf', mimetype: 'application/pdf', size: 3, buffer: Buffer.from('abc') }],
    }), totals(30, 33)],
];

for (const [name, write, expected] of LIB) {
    test(`${name} saves the job totals`, async () => {
        await write();
        assert.deepStrictEqual(jobRow(), expected);
    });

    test(`${name} rolls the part change back when the totals cannot be saved`, async () => {
        failTotals();
        const before = partRows();
        await assert.rejects(write(), /totals down/);
        assert.deepStrictEqual(partRows(), before);
        assert.strictEqual(db.sqlite.prepare('SELECT COUNT(*) AS n FROM part').get().n, 3);
    });
}

test('a new quote job is saved with its totals', async () => {
    const { id } = await createQuoteJob(db, { company_id: 5, parts: [{ part_number: 'Q-1', quantity: 3, price: '2.50' }] });
    assert.deepStrictEqual(jobRow(id), totals(7.5, 7.5));
});

test('a new quote job is not created when its totals cannot be saved', async () => {
    failTotals();
    await assert.rejects(createQuoteJob(db, { company_id: 5, parts: [{ part_number: 'Q-1', quantity: 1 }] }), /totals down/);
    assert.strictEqual(db.sqlite.prepare('SELECT COUNT(*) AS n FROM job').get().n, 1);
});

// Job 1 becomes company 5's; part 3 (A-3) has only been used by company 6.
const shareWithAcme = () => db.sqlite.exec(`
    INSERT INTO company (id, name) VALUES (5, 'Mine'), (6, 'Acme');
    UPDATE job SET company_id = 5 WHERE id = 1;
    INSERT INTO job (id, job_number, company_id) VALUES (2, '41', 6);
    INSERT INTO job_part (id, job_id, part_id, quantity, price) VALUES (21, 2, 3, 1, 1);
`);

test("jobpartjoin refuses another company's part and changes nothing", async () => {
    shareWithAcme();
    const before = partRows();
    const res = await send('POST', 'jobpartjoin', joinBody);
    assert.strictEqual(res.status, 409);
    assert.deepStrictEqual(res.json, {
        error: 'Part A-3 belongs to Acme. Use a different number or join anyway.',
        code: 'part_belongs_to_other_company',
        lines: [{ index: 0, part_number: 'A-3', part_id: 3, companies: ['Acme'] }],
    });
    assert.deepStrictEqual(partRows(), before);
    assert.deepStrictEqual(jobRow(), STALE);
});

test('jobpartjoin joins when join_existing is true', async () => {
    shareWithAcme();
    const res = await send('POST', 'jobpartjoin', { ...joinBody, join_existing: true });
    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(jobRow(), totals(32.5, 35.75));
});

test('jobpartjoin on a missing job does not ask about the part', async () => {
    shareWithAcme();
    const res = await send('POST', 'jobpartjoin', { ...joinBody, jobId: '99' });
    assert.strictEqual(res.status, 201);
});
