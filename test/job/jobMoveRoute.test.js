const { test } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');
const { makeShopDb } = require('../helpers/shopSqliteDb');

let shop;
const db = {
    execute: (sql, params) => shop.execute(sql, params),
    getConnection: () => shop.getConnection(),
};
const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
const crud = require('../../src/routes/job/crud');

const A = 1;
const B = 2;

// The body EditJobModal sends at level 3 when Created is left alone.
const MODAL_BODY = {
    jobId: 10,
    attention: 'Priya',
    companyId: '2',
    poNum: '4500-88221',
    poDate: '2026-10-14',
    dueDate: '2026-11-03',
    invoiceNumber: '10850',
    invoiceDate: '2026-10-20',
    taxCode: 'CA-SC',
    tax: '1157.42',
    taxPercent: '9.125',
};

// Job 10 moves; job 20 is the bystander. Note 2 was stamped by a client of company 9.
function seed() {
    shop = makeShopDb();
    shop.sqlite.exec(`
        ALTER TABLE job ADD COLUMN tax_code TEXT;
        INSERT INTO job (id, job_number, company_id) VALUES (10, 'J10', 1), (20, 'J20', 1);
        INSERT INTO note (id, content, userid, jobid, company_id) VALUES
            (1, 'bourne', 1, 10, NULL), (2, 'stamped', 1, 10, 9), (3, 'other', 1, 20, NULL);
        INSERT INTO star_status_history (id, job_part_id, job_id, company_id, to_status, source) VALUES
            (1, 1, 10, 1, 'open', 'x'), (2, 2, 20, 1, 'open', 'x');
    `);
}
const column = (table) => shop.sqlite.prepare(`SELECT company_id FROM ${table} ORDER BY id`).all().map((r) => r.company_id);
const notes = () => column('note');
const history = () => column('star_status_history');
const failJobUpdates = () => shop.sqlite.exec(
    "CREATE TRIGGER fail_job BEFORE UPDATE ON job BEGIN SELECT RAISE(ABORT, 'boom'); END");

async function post(body) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.user = { role: 'admin', access: 3 }; next(); });
    app.use('/j', crud);
    const server = await start(app);
    const origErr = console.error; console.error = () => {};
    try {
        const res = await fetch(`${server.baseUrl}/j/updatedetails`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
    } finally { console.error = origErr; await server.close(); }
}

const BODIES = [
    ['with tax', MODAL_BODY],
    ['without tax', { jobId: 10, companyId: '2' }],
];

for (const [name, body] of BODIES) {
    test(`moving a job ${name} stamps its old notes and moves its history, and back again`, async () => {
        seed();
        assert.strictEqual((await post(body)).status, 200);
        assert.deepStrictEqual(notes(), [A, 9, null]);
        assert.deepStrictEqual(history(), [B, A]);
        assert.deepStrictEqual(column('job'), [B, A]);

        shop.sqlite.exec("INSERT INTO note (id, content, userid, jobid) VALUES (4, 'during B', 1, 10)");
        assert.strictEqual((await post({ ...body, companyId: '1' })).status, 200);
        assert.deepStrictEqual(notes(), [A, 9, null, B]);
        assert.deepStrictEqual(history(), [A, A]);
    });

    test(`saving ${name} with the company unchanged touches no note or history row`, async () => {
        seed();
        assert.strictEqual((await post({ ...body, companyId: '1' })).status, 200);
        assert.deepStrictEqual(notes(), [null, 9, null]);
        assert.deepStrictEqual(history(), [A, A]);
    });

    test(`a failed job update ${name} leaves notes and history alone`, async () => {
        seed();
        failJobUpdates();
        assert.strictEqual((await post(body)).status, 500);
        assert.deepStrictEqual(notes(), [null, 9, null]);
        assert.deepStrictEqual(history(), [A, A]);
    });

    test(`an unknown job ${name} is a 404 and touches nothing`, async () => {
        seed();
        assert.strictEqual((await post({ ...body, jobId: 99 })).status, 404);
        assert.deepStrictEqual(notes(), [null, 9, null]);
        assert.deepStrictEqual(history(), [A, A]);
    });
}
