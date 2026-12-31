// The exact bodies AddPart.js sends (asserted in AddPart.test.js), posted to the real job router.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');
const { makePartOwnershipDb } = require('../helpers/partOwnershipDb');
const contract = require('../../src/client/src/api/contracts/jobPartJoin.json');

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

beforeEach(() => {
    db = makePartOwnershipDb();
    // Job 1 is company 1's; part 3 is already on company 2's job.
    db.sqlite.exec(`
        INSERT INTO company (id, name) VALUES (1, 'Mine'), (2, 'Acme');
        UPDATE job SET company_id = 1 WHERE id = 1;
        INSERT INTO job (id, job_number, company_id, tax_percent) VALUES (2, '41', 2, 10);
        INSERT INTO job_part (id, job_id, part_id, quantity, price) VALUES (13, 2, 3, 1, 1);
    `);
});

async function send({ method, path, body }) {
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        req.user = { role: 'admin', access: 3 };
        next();
    });
    app.use('/internal/job', require('../../src/routes/job'));
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}${path}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        return { status: res.status, json: await res.json() };
    } finally {
        await server.close();
    }
}

const joinedParts = () => db.sqlite.prepare('SELECT part_id FROM job_part WHERE job_id = 1 ORDER BY id').all().map((r) => r.part_id);

test('jobpartjoin without the flag answers 409 naming the other company and joins nothing', async () => {
    const res = await send(contract.join);

    assert.strictEqual(res.status, 409);
    assert.deepStrictEqual(res.json, {
        error: 'Part A-3 belongs to Acme. Use a different number or join anyway.',
        code: 'part_belongs_to_other_company',
        lines: [{ index: 0, part_number: 'A-3', part_id: 3, companies: ['Acme'] }],
    });
    assert.deepStrictEqual(joinedParts(), [1, 2]);
});

test('jobpartjoin with join_existing answers 201 and joins the part', async () => {
    const res = await send(contract.joinAnyway);

    assert.strictEqual(res.status, 201);
    assert.deepStrictEqual(joinedParts(), [1, 2, 3]);
});
