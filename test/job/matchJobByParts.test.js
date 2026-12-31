const { test } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');

let handler;
const db = { execute: async (sql, params) => handler(sql, params) };
const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };
const retrieval = require('../../src/routes/job/retrieval');

const JOB = { id: 5, job_number: 'J-5' };

// One job (id 5) holding the given parts.
function jobWith(parts) {
    return async (sql) => {
        if (/COUNT\(\*\)/.test(sql)) return [[{ job_id: 5, part_count: parts.length }]];
        if (/WHERE p\.number IN/.test(sql)) return [parts.map((p) => ({ job_id: 5, ...p }))];
        return [[JOB]];
    };
}

async function match(parts, lineItems) {
    handler = jobWith(parts);
    const app = express();
    app.use(express.json());
    app.use('/j', retrieval);
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}/j/matchjobbyparts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ lineItems }),
        });
        assert.strictEqual(res.status, 200);
        return await res.json();
    } finally {
        await server.close();
    }
}

const part = (price, quantity = 2) => ({ part_number: 'A-1', quantity, price });
const line = (price, quantity = 2) => ({ part_number: 'A-1', quantity, price });

test('matches a price with cents against the stored decimal string', async () => {
    assert.deepStrictEqual(await match([part('12.35')], [line(12.35)]), { matched: true, job: JOB });
});

test('does not match a price a cent off or a whole-dollar job price', async () => {
    for (const [stored, asked] of [['12.35', 12.34], ['12.35', 12.36], ['12.00', 12.35]]) {
        const body = await match([part(stored)], [line(asked)]);
        assert.strictEqual(body.matched, false, `${stored} vs ${asked}`);
    }
});

test('matches whole-dollar prices given as numbers or strings', async () => {
    for (const [stored, asked] of [['12.00', 12], ['12.00', '12'], [12, '12.00'], [12, 12]]) {
        const body = await match([part(stored)], [line(asked)]);
        assert.strictEqual(body.matched, true, `${stored} vs ${asked}`);
    }
});

test('does not match a wrong quantity', async () => {
    const body = await match([part('12.35')], [line(12.35, 3)]);
    assert.strictEqual(body.matched, false);
});

test('does not match a job with an extra part', async () => {
    const extra = { part_number: 'B-2', quantity: 1, price: '1.00' };
    const body = await match([part('12.35'), extra], [line(12.35)]);
    assert.strictEqual(body.matched, false);
});
