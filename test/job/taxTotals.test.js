const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');
const { makeShopDb } = require('../helpers/shopSqliteDb');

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

const jobRoutes = require('../../src/routes/job');
const { createBourneWriteRouter } = require('../../src/routes/bourne/write');
const { saveDocument } = require('../../src/lib/jobDocuments');

const BOURNE_KEY = 'test-bourne-write-key';

// Job 1: parts worth 25.00 at 10% tax, with stale stored totals. Job 2 owns invoice number 7.
function makeDb() {
    const shop = makeShopDb();
    shop.sqlite.exec(`
        ALTER TABLE job ADD COLUMN tax_code INTEGER;
        ALTER TABLE job ADD COLUMN invoice_clicked_at TEXT;
        ALTER TABLE company ADD COLUMN code TEXT;
        ALTER TABLE company ADD COLUMN address_line1 TEXT;
        ALTER TABLE company ADD COLUMN address_line2 TEXT;
        ALTER TABLE company ADD COLUMN bill_to_name TEXT;
        ALTER TABLE company ADD COLUMN bill_to_line1 TEXT;
        ALTER TABLE company ADD COLUMN bill_to_line2 TEXT;
        ALTER TABLE company ADD COLUMN bill_to_line3 TEXT;
        ALTER TABLE company ADD COLUMN bill_to_line4 TEXT;
        ALTER TABLE company ADD COLUMN bill_to_line5 TEXT;
        CREATE TABLE metadata (metakey TEXT PRIMARY KEY, metavalue TEXT);
        CREATE TABLE financial_period (id INTEGER PRIMARY KEY, start_date TEXT, end_date TEXT);
        CREATE TABLE job_period (id INTEGER PRIMARY KEY, job_id INTEGER, financial_period_id INTEGER);
        CREATE TABLE job_document (
            job_id INTEGER, type TEXT, fields TEXT, parts TEXT, file_id INTEGER, saved_by_id INTEGER,
            saved_by_name TEXT, saved_at TEXT, PRIMARY KEY (job_id, type));
        CREATE TABLE bourne_write_log (
            id INTEGER PRIMARY KEY, method TEXT, path TEXT, ip TEXT, status INTEGER, detail TEXT);
        INSERT INTO company (id, name) VALUES (1, 'Acme');
        INSERT INTO job (id, job_number, company_id, tax_percent, subtotal, total_cost) VALUES (1, '40', 1, 10, 999, 999);
        INSERT INTO job (id, job_number, company_id, invoice_number) VALUES (2, '41', 1, '7');
        INSERT INTO part (id, number) VALUES (1, 'A-1'), (2, 'A-2');
        INSERT INTO job_part (job_id, part_id, quantity, price) VALUES (1, 1, 2, 10), (1, 2, 1, 5);
    `);
    // Only the MySQL spellings sqlite lacks, and Dates, which it cannot bind.
    const translate = (execute) => (sql, params = []) => execute(
        sql.replace(`REGEXP '^[0-9]+$'`, `GLOB '[0-9]*'`)
            .replace('INSERT INTO job_document', 'INSERT OR REPLACE INTO job_document')
            .replace(/ON DUPLICATE KEY UPDATE[\s\S]*$/, ''),
        params.map((p) => (p instanceof Date ? p.toISOString() : p)),
    );
    return {
        sqlite: shop.sqlite,
        execute: translate(shop.execute),
        async getConnection() {
            const conn = await shop.getConnection();
            return { ...conn, execute: translate(conn.execute) };
        },
    };
}

beforeEach(() => {
    db = makeDb();
});

const jobRow = (id = 1) => ({
    ...db.sqlite.prepare('SELECT invoice_number, tax, tax_percent, subtotal, total_cost FROM job WHERE id = ?').get(id),
});
const totals = () => {
    const { subtotal, total_cost } = jobRow();
    return { subtotal, total_cost };
};
const STALE = { subtotal: 999, total_cost: 999 };
const setInvoiceNumber = (number) => db.sqlite.prepare('UPDATE job SET invoice_number = ? WHERE id = 1').run(number);
const failTotals = () => db.sqlite.exec(
    `CREATE TRIGGER fail_totals BEFORE UPDATE OF total_cost ON job BEGIN SELECT RAISE(ABORT, 'totals down'); END`
);

async function send(mount, router, path, body, headers = {}) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        req.user = { role: 'admin', access: 3 };
        next();
    });
    app.use(mount, router);
    const server = await start(app);
    const origError = console.error;
    console.error = () => {};
    try {
        const res = await fetch(`${server.baseUrl}${mount}/${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...headers },
            body: JSON.stringify(body),
        });
        return { status: res.status, json: await res.json() };
    } finally {
        console.error = origError;
        await server.close();
    }
}
const post = (path, body) => send('/job', jobRoutes, path, body);

// As JobBilling.js sends it: every field a string.
const poBody = (patch) => ({
    jobId: 1, poNum: 'PO1', poDate: '2026-12-01', dueDate: '2026-12-20', taxCode: '', tax: '', taxPercent: '10', ...patch,
});
// As EditJobModal.js sends it at level 2 and up.
const modalBody = (patch) => ({
    jobId: 1, attention: '', companyId: '1', poNum: '', poDate: '', dueDate: '', invoiceNumber: '', invoiceDate: '',
    taxCode: '', tax: '', taxPercent: '10', ...patch,
});
// Level 1 has no tax fields in the modal.
const levelOneBody = (patch) => {
    const { taxCode, tax, taxPercent, ...body } = modalBody(patch);
    return body;
};

const payNumberedJob = () => db.sqlite.exec(`UPDATE job SET invoice_number = '12', invoice_status = 'paid' WHERE id = 1`);

test('updatedetails changing only the attention leaves a paid job totals', async () => {
    payNumberedJob();
    assert.strictEqual((await post('updatedetails', modalBody({ invoiceNumber: '12', attention: 'Bo' }))).status, 200);
    assert.deepStrictEqual(totals(), STALE);
});

test('updatedetails sending a zero tax over a blank one leaves a paid job totals', async () => {
    payNumberedJob();
    assert.strictEqual((await post('updatedetails', modalBody({ invoiceNumber: '12', tax: '0' }))).status, 200);
    assert.deepStrictEqual(totals(), STALE);
});

test('updatepo changing only the PO number leaves a paid job totals', async () => {
    payNumberedJob();
    assert.strictEqual((await post('updatepo', poBody({ poNum: 'PO2' }))).status, 200);
    assert.deepStrictEqual(totals(), STALE);
});

for (const [name, path, body, expected] of [
    ['updatedetails changing the tax', 'updatedetails', modalBody({ invoiceNumber: '12', tax: '3' }), 28],
    ['updatedetails changing the tax percent', 'updatedetails', modalBody({ invoiceNumber: '12', taxPercent: '8' }), 27],
    ['updatedetails clearing the tax percent', 'updatedetails', modalBody({ invoiceNumber: '12', taxPercent: '' }), 25],
    ['updatepo changing the tax', 'updatepo', poBody({ tax: '4.50' }), 29.5],
    ['updatepo changing the tax percent', 'updatepo', poBody({ taxPercent: '8' }), 27],
]) {
    test(`${name} on a paid job stores parts plus tax`, async () => {
        payNumberedJob();
        assert.strictEqual((await post(path, body)).status, 200);
        assert.deepStrictEqual(totals(), { subtotal: 25, total_cost: expected });
    });
}

test('updatedetails answers 404 for an unknown job', async () => {
    assert.deepStrictEqual(await post('updatedetails', modalBody({ jobId: 99, invoiceNumber: '12' })),
        { status: 404, json: { error: 'Job not found' } });
});

test('updatepo saving a tax percent stores parts plus tax', async () => {
    assert.strictEqual((await post('updatepo', poBody({ taxPercent: '8' }))).status, 200);
    assert.deepStrictEqual(totals(), { subtotal: 25, total_cost: 27 });
});

test('updatepo saving a flat tax stores parts plus that tax', async () => {
    assert.strictEqual((await post('updatepo', poBody({ tax: '4.50' }))).status, 200);
    assert.deepStrictEqual(totals(), { subtotal: 25, total_cost: 29.5 });
});

test('updatepo with zero tax and percent writes neither and leaves totals', async () => {
    assert.strictEqual((await post('updatepo', poBody({ tax: '0', taxPercent: '0' }))).status, 200);
    assert.strictEqual(jobRow().tax_percent, 10);
    assert.deepStrictEqual(totals(), STALE);
});

test('updatepo keeps the old tax when the totals cannot be saved', async () => {
    failTotals();
    assert.strictEqual((await post('updatepo', poBody({ tax: '4.50' }))).status, 500);
    assert.strictEqual(jobRow().tax, null);
});

test('updatedetails saving a tax stores parts plus tax and leaves job.tax as typed', async () => {
    assert.strictEqual((await post('updatedetails', modalBody({ taxPercent: '8' }))).status, 200);
    assert.deepStrictEqual(totals(), { subtotal: 25, total_cost: 27 });
    assert.strictEqual(jobRow().tax, null);
});

test('updatedetails numbering an invoice without tax fields fills the totals', async () => {
    assert.strictEqual((await post('updatedetails', levelOneBody({ invoiceNumber: '12' }))).status, 200);
    assert.deepStrictEqual(totals(), { subtotal: 25, total_cost: 27.5 });
});

test('updatedetails with neither tax nor an invoice number leaves totals', async () => {
    assert.strictEqual((await post('updatedetails', levelOneBody({ attention: 'Bo' }))).status, 200);
    assert.deepStrictEqual(totals(), STALE);
});

test('updatedetails with a duplicate invoice number answers 409 and changes nothing', async () => {
    const before = jobRow();
    assert.strictEqual((await post('updatedetails', modalBody({ invoiceNumber: '7', tax: '3' }))).status, 409);
    assert.deepStrictEqual(jobRow(), before);
});

test('updatedetails changes nothing when the totals cannot be saved', async () => {
    const before = jobRow();
    failTotals();
    assert.strictEqual((await post('updatedetails', modalBody({ tax: '3' }))).status, 500);
    assert.deepStrictEqual(jobRow(), before);
});

test('the Bourne PO route changing the tax percent stores parts plus tax', async () => {
    const saved = process.env.BOURNE_WRITE_KEY;
    process.env.BOURNE_WRITE_KEY = BOURNE_KEY;
    try {
        const res = await send('/w', createBourneWriteRouter({ db }), 'jobs/1/po', { tax_percent: 20 },
            { 'X-Bourne-Key': BOURNE_KEY });
        assert.strictEqual(res.status, 200);
        assert.deepStrictEqual(totals(), { subtotal: 25, total_cost: 30 });
    } finally {
        if (saved === undefined) delete process.env.BOURNE_WRITE_KEY;
        else process.env.BOURNE_WRITE_KEY = saved;
    }
});

test('the first Update invoice click fills the totals and a second leaves them', async () => {
    assert.strictEqual((await post('updateinvoiceandincrement', { jobId: 1 })).status, 200);
    assert.strictEqual(jobRow().invoice_number, '8');
    assert.deepStrictEqual(totals(), { subtotal: 25, total_cost: 27.5 });

    db.sqlite.exec('UPDATE job SET subtotal = 999, total_cost = 999 WHERE id = 1');
    assert.strictEqual((await post('updateinvoiceandincrement', { jobId: 1 })).status, 200);
    assert.deepStrictEqual(totals(), STALE);
});

test('Update invoice leaves the job unnumbered when the totals cannot be saved', async () => {
    failTotals();
    assert.strictEqual((await post('updateinvoiceandincrement', { jobId: 1 })).status, 500);
    assert.strictEqual(jobRow().invoice_number, null);
});

const saveInvoice = (invoiceNumber) => {
    db.sqlite.exec(`UPDATE job SET invoice_clicked_at = '2026-12-01T00:00:00.000Z' WHERE id = 1`);
    const fields = {
        customer: { name: 'Acme', line1: '', line2: '', attention: '' }, reference: '',
        dates: { created: '', po: '', due: '', invoice: '', ship: '' }, poNumber: '', invoiceNumber,
        tax: { flag: 'N', percent: 0, amount: 0 },
    };
    return saveDocument(db, 1, 'invoice', { fields, parts: [] }, { id: 1, name: 'Ann' },
        { renderPdf: async () => Buffer.from('x') });
};

test('saving an invoice document on an unnumbered job fills the totals', async () => {
    await saveInvoice('');
    assert.strictEqual(jobRow().invoice_number, '8');
    assert.deepStrictEqual(totals(), { subtotal: 25, total_cost: 27.5 });
});

test('saving an invoice document on a numbered job leaves its totals', async () => {
    setInvoiceNumber('12');
    await saveInvoice('12');
    assert.deepStrictEqual(totals(), STALE);
});

test('saving an invoice document with a duplicate number answers 409 and changes nothing', async () => {
    const before = jobRow();
    await assert.rejects(saveInvoice('7'), (e) => e.status === 409);
    assert.deepStrictEqual(jobRow(), before);
});

test('calculatecost saves and returns totals to the cent', async () => {
    db.sqlite.exec('UPDATE job SET tax_percent = 8.25 WHERE id = 1');
    assert.deepStrictEqual(await post('calculatecost', { jobId: 1 }), {
        status: 200, json: { message: 'Cost calculated successfully', subtotal: 25, total_cost: 27.06 },
    });
    assert.deepStrictEqual(totals(), { subtotal: 25, total_cost: 27.06 });
});

test('calculatecost answers 404 for an unknown job', async () => {
    assert.deepStrictEqual(await post('calculatecost', { jobId: 99 }), { status: 404, json: { error: 'Job not found' } });
});
