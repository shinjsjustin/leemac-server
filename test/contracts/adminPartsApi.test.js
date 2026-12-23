const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { start } = require('../helpers/server');
const contracts = require('../../src/client/src/api/contracts/adminPartsApi.json');

const calls = [];
const fakeDb = {
    execute: async (sql, params) => {
        calls.push(params);
        return [sql.includes('COUNT(*)') ? [{ total: 0 }] : []];
    },
};

const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };

const partRouter = require('../../src/routes/part');

async function send({ method, path }) {
    const app = express();
    app.use('/internal/part', partRouter);
    const { baseUrl, close } = await start(app);
    calls.length = 0;
    try {
        const res = await fetch(`${baseUrl}${path}`, { method });
        return res.status;
    } finally {
        await close();
    }
}

for (const entry of contracts.listParts) {
    test(`listParts ${entry.method} ${entry.path} answers 200`, async () => {
        assert.equal(await send(entry), 200);
    });
}

test('the special-character search reaches the query as typed, with LIKE wildcards escaped', async () => {
    const entry = contracts.listParts.find(({ args }) => args[0].number);
    await send(entry);
    assert.deepEqual(calls[0], ['%A&1 50!%!_#%', '%A&1 50!%!_#%']);
});
