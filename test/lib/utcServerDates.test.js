process.env.TZ = 'UTC'; // Production runs in UTC; set before any Date is made.
const { test } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const { start } = require('../helpers/server');
const { saveDocument, getDocument } = require('../../src/lib/jobDocuments');
const { getQuarterSummary } = require('../../src/lib/financeSummary');
const { createFinanceReportsRouter } = require('../../src/routes/financeReports');

// 11:30 pm on Dec 31 in Pacific, already Jan 1 in UTC.
const NEW_YEARS_EVE = new Date('2027-01-01T07:30:00Z');

const job = {
    job_number: 'J42', company_name: 'Acme', address_line1: '1 Main', address_line2: 'Town',
    tax_code: 0, tax: 0, tax_percent: 0, attention: 'Bob',
    created_at: NEW_YEARS_EVE,
    invoice_clicked_at: new Date('2027-01-02T07:30:00Z'),
    po_date: null, due_date: null, invoice_date: null,
};

const connection = (db) => ({
    execute: (...a) => db.execute(...a), beginTransaction() {}, commit() {}, rollback() {}, release() {},
});

function stubDb({ jobRow = job, saved = [] } = {}) {
    const calls = [];
    const db = {
        calls,
        getConnection: async () => connection(db),
        execute: async (sql, params) => {
            calls.push({ sql, params });
            if (/FROM job WHERE id/.test(sql)) return [[]];
            if (/FROM job_document/.test(sql)) return [saved];
            if (/INSERT INTO job_document/.test(sql)) return [{}];
            if (/UPDATE job\b/.test(sql)) return [{}];
            if (/SELECT job_number FROM job/.test(sql)) return [[]];
            if (/FROM job\b/.test(sql) && /JOIN company/.test(sql)) return [[jobRow]];
            if (/FROM job_part/.test(sql)) return [[]];
            if (/INSERT INTO uploaded_files/.test(sql)) return [{ insertId: 99 }];
            throw new Error(`unexpected sql ${sql}`);
        },
    };
    return db;
}

const snapFields = {
    customer: { name: 'Snap Co', line1: 'a', line2: 'b', attention: 'c' }, reference: 'R1',
    dates: { created: '', po: '', due: '', invoice: '', ship: '' }, poNumber: '', invoiceNumber: '55',
    tax: { flag: 'N', percent: 0, amount: 0 },
};

test('invoice save with a blank date stores the Pacific day on the job and in the snapshot', async () => {
    const db = stubDb();
    await saveDocument(db, 7, 'invoice', { fields: snapFields, parts: [] }, {},
        { renderPdf: async () => Buffer.from('x'), now: () => NEW_YEARS_EVE });
    assert.deepEqual(db.calls.find((c) => /UPDATE job\b/.test(c.sql)).params, ['55', '2026-12-31', 7]);
    const insert = db.calls.find((c) => /INSERT INTO job_document/.test(c.sql));
    assert.equal(JSON.parse(insert.params[2]).dates.invoice, '12-31-2026');
});

test('created and ship dates are the Pacific day of created_at and invoice_clicked_at', async () => {
    const { fields } = await getDocument(stubDb(), 7, 'invoice');
    assert.equal(fields.dates.created, '12-31-2026');
    assert.equal(fields.dates.ship, '01-01-2027');
});

test('an empty created_at or invoice_clicked_at prints a blank date', async () => {
    const jobRow = { ...job, created_at: null, invoice_clicked_at: null };
    const { fields } = await getDocument(stubDb({ jobRow }), 7, 'quote');
    assert.equal(fields.dates.created, '');
    assert.equal(fields.dates.ship, '');
});

test('a snapshot saved before the click gets the Pacific click day as ship date', async () => {
    const saved = [{
        fields: JSON.stringify(snapFields), parts: '[]', file_id: 1,
        saved_at: new Date('2027-01-01T00:00:00Z'), saved_by_name: 'Ann',
    }];
    const { fields } = await getDocument(stubDb({ saved }), 7, 'invoice');
    assert.equal(fields.dates.ship, '01-01-2027');
});

test('stored PO, due and invoice dates print the same day', async () => {
    // mysql2 reads a DATE as local midnight.
    const jobRow = {
        ...job, po_date: new Date(2026, 11, 1), due_date: new Date(2026, 11, 31), invoice_date: new Date(2027, 0, 1),
    };
    const { fields } = await getDocument(stubDb({ jobRow }), 7, 'quote');
    assert.equal(fields.dates.po, '12-01-2026');
    assert.equal(fields.dates.due, '12-31-2026');
    assert.equal(fields.dates.invoice, '01-01-2027');
});

const REPORT_SCHEMA = `
CREATE TABLE company (id INTEGER PRIMARY KEY, name TEXT);
CREATE TABLE job (id INTEGER PRIMARY KEY, job_number TEXT, company_id INTEGER, invoice_number TEXT,
    invoice_date TEXT, subtotal REAL, tax REAL, total_cost REAL, invoice_status TEXT, paid_date TEXT);
CREATE TABLE part (id INTEGER PRIMARY KEY, number TEXT, description TEXT);
CREATE TABLE job_part (id INTEGER PRIMARY KEY, job_id INTEGER, part_id INTEGER, quantity INTEGER, price REAL);
INSERT INTO company VALUES (1, 'Acme');
INSERT INTO job VALUES (1, 'J1', 1, 'INV-1', '2026-12-30', 10, 0, 10, 'waiting', NULL);
`;

test('a report ages as of the Pacific day and stamps the Pacific date and time', async () => {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(REPORT_SCHEMA);
    const db = { execute: async (sql, params = []) => [sqlite.prepare(sql).all(...params).map((r) => ({ ...r }))] };
    let html;
    const renderPdf = async (h) => { html = h; return Buffer.from('%PDF-fake'); };
    const app = express();
    app.use('/r', createFinanceReportsRouter({ db, renderPdf, now: () => NEW_YEARS_EVE }));
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}/r/receivables.pdf`);
        assert.equal(res.status, 200);
    } finally { await server.close(); }
    assert.match(html, /Generated 2026-12-31 23:30/);
    // The invoice dated 12-30 is one day old as of 12-31, two as of the UTC day.
    assert.match(html.replace(/<[^>]*>/g, ' '), /2026-12-30\s+1\s/);
});

test('the over-30-days cutoff counts back from the Pacific day', async () => {
    const jobs = ['2026-11-30', '2026-12-01'].map((day) => ({
        invoice_status: 'waiting', total_cost: 1, invoice_date: new Date(`${day}T00:00:00Z`),
    }));
    const db = {
        execute: async (sql) => {
            if (/FROM financial_period WHERE/.test(sql)) return [[{ year: 2026, quarter: 4 }]];
            if (/FROM job_period jp JOIN job/.test(sql)) return [jobs];
            return [[]];
        },
    };
    const summary = await getQuarterSummary(db, 7, NEW_YEARS_EVE);
    assert.equal(summary.waiting.over_30, 1);
});
