const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { makeShopDb } = require('../helpers/shopSqliteDb');
const { backfill } = require('../../tools/backfill-job-totals');

function addJob(db, { number, invoice = null, status = 'waiting', total = null, tax = null, taxPercent = null, parts = [[100, 1]] }) {
    const id = Number(db.sqlite.prepare(
        'INSERT INTO job (job_number, invoice_number, invoice_status, total_cost, tax, tax_percent) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(number, invoice, status, total, tax, taxPercent).lastInsertRowid);
    for (const [price, quantity] of parts) {
        db.sqlite.prepare('INSERT INTO job_part (job_id, price, quantity) VALUES (?, ?, ?)').run(id, price, quantity);
    }
    return id;
}

const stored = (db) => db.sqlite.prepare('SELECT id, subtotal, tax, total_cost FROM job ORDER BY id').all().map((r) => ({ ...r }));

async function run(db, options = {}) {
    const lines = [];
    await backfill(db, { ...options, log: (line) => lines.push(line) });
    return lines;
}

test('a dry run prints job, invoice, status, old and new total and writes nothing', async () => {
    const db = makeShopDb();
    addJob(db, { number: 'J-1', invoice: 'INV-7', total: 50, taxPercent: 10, parts: [[100, 2]] });
    addJob(db, { number: 'J-2', status: null });
    const before = stored(db);

    const lines = await run(db);

    assert.ok(lines.includes('job J-1 | invoice INV-7 | status waiting | old 50.00 | new 220.00'), lines.join('\n'));
    assert.ok(lines.includes('job J-2 | invoice - | status - | old NULL | new 100.00'), lines.join('\n'));
    assert.deepStrictEqual(stored(db), before);
});

const section = (lines, title) => {
    const start = lines.findIndex((line) => line.startsWith(title));
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((line) => !line.startsWith('job '));
    return { heading: lines[start], jobs: rest.slice(0, end === -1 ? rest.length : end).map((line) => line.split(' ')[1]) };
};

function addMixedJobs(db) {
    addJob(db, { number: 'NULL-TOTAL' });
    addJob(db, { number: 'OFF-101', total: 101.01 });
    addJob(db, { number: 'OFF-UNDER', total: 98.99 });
    addJob(db, { number: 'EXACT-OVER', total: 101 });
    addJob(db, { number: 'EXACT-UNDER', total: 99 });
    addJob(db, { number: 'PAID-NULL', status: 'paid' });
    addJob(db, { number: 'PAID-OFF', status: 'paid', total: 5 });
    addJob(db, { number: 'PAID-OK', status: 'paid', total: 100 });
    addJob(db, { number: 'NO-PARTS', total: 500, parts: [] });
    addJob(db, { number: 'NO-PRICE', total: 500, parts: [[null, 3]] });
    addJob(db, { number: 'ZERO-PRICE', status: 'paid', total: 500, parts: [[0, 3]] });
}

test('wrong unpaid, wrong paid and unpriced jobs are listed apart with counts', async () => {
    const db = makeShopDb();
    addMixedJobs(db);

    const lines = await run(db);

    assert.deepStrictEqual(section(lines, 'Unpaid'), { heading: 'Unpaid to fix: 3', jobs: ['NULL-TOTAL', 'OFF-101', 'OFF-UNDER'] });
    assert.deepStrictEqual(section(lines, 'Paid'), { heading: 'Paid, wrong, never written: 2', jobs: ['PAID-NULL', 'PAID-OFF'] });
    assert.deepStrictEqual(section(lines, 'Skipped'), { heading: 'Skipped, no priced part: 3', jobs: ['NO-PARTS', 'NO-PRICE', 'ZERO-PRICE'] });
});

test('--apply fixes only the wrong unpaid jobs', async () => {
    const db = makeShopDb();
    addMixedJobs(db);
    const before = stored(db);

    const lines = await run(db, { apply: true });

    const fixed = { subtotal: 100, tax: null, total_cost: 100 };
    const expected = before.map((row, i) => (i < 3 ? { ...row, ...fixed } : row));
    assert.deepStrictEqual(stored(db), expected);
    assert.ok(lines.includes('Fixed: 3'), lines.join('\n'));
});

// Changes the data after the report was read but before the first transaction.
function changeBeforeFixing(db, sql) {
    let changed = false;
    return {
        ...db,
        async getConnection() {
            if (!changed) db.sqlite.exec(sql);
            changed = true;
            return db.getConnection();
        },
    };
}

const changes = {
    'paid': "UPDATE job SET invoice_status = 'paid'",
    'corrected': 'UPDATE job SET total_cost = 100.5',
    'stripped of its prices': 'UPDATE job_part SET price = NULL',
};

for (const [what, sql] of Object.entries(changes)) {
    test(`--apply leaves a job ${what} meanwhile untouched`, async () => {
        const db = makeShopDb();
        addJob(db, { number: 'J-1', total: 5 });
        const expected = what === 'corrected' ? 100.5 : 5;

        const lines = await run(changeBeforeFixing(db, sql), { apply: true });

        assert.deepStrictEqual(stored(db), [{ id: 1, subtotal: null, tax: null, total_cost: expected }]);
        assert.ok(lines.includes('Fixed: 0'), lines.join('\n'));
    });
}

// Only ever with a bad argument. The temp cwd keeps .env out, so no real database is reachable.
test('an unknown argument prints usage and exits 1', () => {
    const script = path.join(__dirname, '../../tools/backfill-job-totals.js');
    const env = { ...process.env, DB_HOST: '127.0.0.1', DB_USER: 'none', DB_NAME: 'none', DB_PASSWORD: '' };

    for (const args of [['--aply'], ['--apply', 'extra']]) {
        const result = spawnSync(process.execPath, [script, ...args], { cwd: os.tmpdir(), env, encoding: 'utf8' });

        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /^Usage: node tools\/backfill-job-totals\.js \[--apply\]/);
    }
});
