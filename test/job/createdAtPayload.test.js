process.env.TZ = 'UTC';
const { test } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');

const calls = [];
const db = {
    execute: async (sql, params) => {
        calls.push({ sql, params });
        return /SELECT job_number/.test(sql) ? [[]] : [{ affectedRows: 1 }];
    },
};
db.getConnection = async () => ({
    execute: db.execute, beginTransaction() {}, commit() {}, rollback() {}, release() {},
});
const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
const crud = require('../../src/routes/job/crud');

// The body EditJobModal sends at level 3 once Created has been edited.
const MODAL_BODY = {
    jobId: 55,
    attention: 'Priya',
    companyId: '7',
    createdAt: '2026-10-15T06:30:00.000Z',
    poNum: '4500-88221',
    poDate: '2026-10-14',
    dueDate: '2026-11-03',
    invoiceNumber: '10850',
    invoiceDate: '2026-10-20',
    taxCode: 'CA-SC',
    tax: '1157.42',
    taxPercent: '9.125',
};

async function post(body) {
    calls.length = 0;
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => { req.user = { role: 'admin', access: 3 }; next(); });
    app.use('/j', crud);
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}/j/updatedetails`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        return { status: res.status, body: await res.json() };
    } finally {
        await server.close();
    }
}
const writes = () => calls.filter((c) => /^\s*UPDATE/i.test(c.sql));
const createdParam = () => {
    const { sql, params } = writes()[0];
    const columns = [...sql.matchAll(/(\w+) = \?/g)].map((m) => m[1]);
    return params[columns.indexOf('created_at')];
};

test('writes created_at as a Date of the edited instant', async () => {
    assert.strictEqual((await post(MODAL_BODY)).status, 200);
    assert.deepStrictEqual(createdParam(), new Date(Date.UTC(2026, 9, 15, 6, 30)));
});

test('still saves the old date-and-time text', async () => {
    assert.strictEqual((await post({ ...MODAL_BODY, createdAt: '2026-10-14 09:30:00' })).status, 200);
    assert.deepStrictEqual(createdParam(), new Date(Date.UTC(2026, 9, 14, 9, 30)));
});

for (const createdAt of ['not a date', 12345, null, ['2026-10-14']]) {
    test(`answers 400 and writes nothing for createdAt ${JSON.stringify(createdAt)}`, async () => {
        assert.deepStrictEqual(await post({ ...MODAL_BODY, createdAt }),
            { status: 400, body: { error: 'Created date is not a valid date' } });
        assert.deepStrictEqual(calls, []);
    });
}

for (const createdAt of ['', '   ']) {
    test(`ignores a blank createdAt ${JSON.stringify(createdAt)}`, async () => {
        assert.strictEqual((await post({ ...MODAL_BODY, createdAt })).status, 200);
        assert.doesNotMatch(writes()[0].sql, /created_at/);
        assert.strictEqual(writes()[0].params.length, 11);
    });
}
