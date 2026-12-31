const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const { start } = require('../helpers/server');

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(`
    CREATE TABLE financial_period (id INTEGER PRIMARY KEY, start_date TEXT, end_date TEXT);
    CREATE TABLE expense (id INTEGER PRIMARY KEY, description TEXT, vendor TEXT, amount REAL, expense_date TEXT, category TEXT, notes TEXT);
    CREATE TABLE expense_financial_period (id INTEGER PRIMARY KEY, expense_id INTEGER, financial_period_id INTEGER,
        UNIQUE (expense_id, financial_period_id));
    INSERT INTO financial_period (id, start_date, end_date) VALUES
        (6, '2026-04-01', '2026-06-30'), (7, '2026-07-01', '2026-09-30'), (8, '2026-10-01', '2026-12-31');
`);

// mysql2 hands DATE columns back as a Date at local midnight.
let datesAsObjects = false;
const toRow = (r) => (datesAsObjects && r.expense_date
    ? { ...r, expense_date: new Date(`${r.expense_date}T00:00:00`) }
    : { ...r });

const execute = async (sql, params = []) => {
    // sqlite has no row locks and spells INSERT IGNORE differently.
    const stmt = sqlite.prepare(sql.replace(/\s+FOR UPDATE\s*$/i, '').replace(/INSERT IGNORE/i, 'INSERT OR IGNORE'));
    if (/^\s*SELECT/i.test(sql)) return [stmt.all(...params).map(toRow)];
    const r = stmt.run(...params);
    return [{ insertId: Number(r.lastInsertRowid), affectedRows: Number(r.changes) }];
};
const conn = {
    execute,
    release: () => {},
    beginTransaction: async () => sqlite.exec('BEGIN'),
    commit: async () => sqlite.exec('COMMIT'),
    rollback: async () => sqlite.exec('ROLLBACK'),
};
const db = { execute, getConnection: async () => conn };
const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
const router = require('../../src/routes/expense');

beforeEach(() => {
    datesAsObjects = false;
    sqlite.exec('DROP TRIGGER IF EXISTS fail_link; DELETE FROM expense; DELETE FROM expense_financial_period');
});

function seed(expenseDate, periodIds) {
    sqlite.prepare(`INSERT INTO expense (id, description, vendor, amount, expense_date) VALUES (1, 'Bolts', 'Acme', 12.5, ?)`)
        .run(expenseDate);
    for (const periodId of periodIds) {
        sqlite.prepare('INSERT INTO expense_financial_period (expense_id, financial_period_id) VALUES (1, ?)').run(periodId);
    }
}

// The body handleUpdate in JobExpenses.js sends.
const body = (expenseDate) => ({
    description: 'Nuts', vendor: 'Acme', amount: '12.50', expense_date: expenseDate, category: null, notes: null,
});

async function update(expenseDate, id = 1) {
    const app = express();
    app.use(express.json());
    app.use('/e', router);
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}/e/update/${id}`, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body(expenseDate)),
        });
        return { status: res.status, body: await res.json() };
    } finally { await server.close(); }
}

const links = () => sqlite.prepare('SELECT financial_period_id p FROM expense_financial_period ORDER BY p').all().map((r) => r.p);
const stored = () => ({ ...sqlite.prepare('SELECT description, expense_date FROM expense WHERE id = 1').get() });

test('moving from Q3 to Q4 swaps those links and keeps other quarters', async () => {
    seed('2026-08-14', [6, 7]);
    const res = await update('2026-11-14');
    assert.deepStrictEqual(res, { status: 200, body: { message: 'Expense updated successfully' } });
    assert.deepStrictEqual(stored(), { description: 'Nuts', expense_date: '2026-11-14' });
    assert.deepStrictEqual(links(), [6, 8]);
});

test('an ISO text date moves the link by its date part', async () => {
    seed('2026-08-14', [7]);
    await update('2026-11-14T00:00:00.000Z');
    assert.deepStrictEqual(links(), [8]);
});

test('a stored date read back as a Date moves the link', async () => {
    seed('2026-08-14', [7]);
    datesAsObjects = true;
    await update('2026-11-14');
    assert.deepStrictEqual(links(), [8]);
});

test('a move to a date already linked by hand leaves one link to it', async () => {
    seed('2026-08-14', [7, 8]);
    const res = await update('2026-11-14');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(links(), [8]);
});

test('a move to a date with no quarter only removes the old link', async () => {
    seed('2026-08-14', [6, 7]);
    const res = await update('2025-01-01');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(links(), [6]);
});

test('a move from a date with no quarter adds the new link', async () => {
    seed('2025-01-01', [6]);
    await update('2026-11-14');
    assert.deepStrictEqual(links(), [6, 8]);
});

test('an edit within the same quarter leaves the links alone', async () => {
    seed('2026-08-14', [6]);
    await update('2026-09-02');
    assert.deepStrictEqual(links(), [6]);
});

test('no new link is added when the old quarter was unlinked by hand', async () => {
    seed('2026-08-14', [6]);
    await update('2026-11-14');
    assert.deepStrictEqual(links(), [6]);
});

test('an unknown expense answers 404 and links nothing', async () => {
    const res = await update('2026-11-14', 99);
    assert.deepStrictEqual(res, { status: 404, body: { error: 'Expense not found' } });
    assert.deepStrictEqual(links(), []);
});

test('a failed link rolls back the edit and the links', async (t) => {
    t.mock.method(console, 'error', () => {});
    seed('2026-08-14', [7]);
    sqlite.exec(`CREATE TRIGGER fail_link BEFORE INSERT ON expense_financial_period BEGIN SELECT RAISE(ABORT, 'boom'); END`);
    const res = await update('2026-11-14');
    assert.deepStrictEqual(res, { status: 500, body: { error: 'Failed to update expense' } });
    assert.deepStrictEqual(stored(), { description: 'Bolts', expense_date: '2026-08-14' });
    assert.deepStrictEqual(links(), [7]);
});
