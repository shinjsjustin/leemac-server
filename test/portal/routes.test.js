const { test } = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
const { start } = require('../helpers/server');
const { SESSION_HANDLER, adminToken: signAdminToken, clientToken: signClientToken } = require('../helpers/session');

const fakeDb = { calls: [] };
fakeDb.execute = async (sql, params) => {
    if (SESSION_HANDLER.match.test(sql)) return [SESSION_HANDLER.rows];
    fakeDb.calls.push({ sql, params });
    return [[]];
};
fakeDb.query = fakeDb.execute;

const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };

const clientToken = signClientToken({ id: 1, username: 'u', name: 'Pat', company_id: 5 });
const adminToken = signAdminToken({ id: 7, email: 'a@x.com', name: 'A', access_level: 3 });
const rolelessToken = jwt.sign({ id: 3 }, process.env.JWT_SECRET);

async function call(server, method, path, { token, body } = {}) {
    const res = await fetch(`${server.baseUrl}/api/client/portal${path}`, {
        method,
        headers: {
            ...(body ? { 'Content-Type': 'application/json' } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    return res;
}

const ROUTES = [
    ['GET', '/starred'], ['GET', '/jobs'], ['GET', '/parts'], ['GET', '/jobs/1'],
    ['GET', '/jobs/1/files'], ['GET', '/jobs/1/notes'], ['GET', '/parts/1'], ['GET', '/parts/1/files'],
    ['GET', '/files/1/download'], ['POST', '/jobs/1/notes', { content: 'hi' }],
    ['PUT', '/status', { jobPartId: 1, status: 'done' }],
];

test('every portal route is 401 without a token and 403 for admin and role-less tokens', async () => {
    const server = await start(require('../../src/app'));
    try {
        fakeDb.calls.length = 0;
        for (const [method, path, body] of ROUTES) {
            assert.strictEqual((await call(server, method, path, { body })).status, 401, `${method} ${path} anon`);
            assert.strictEqual((await call(server, method, path, { body, token: adminToken })).status, 403, `${method} ${path} admin`);
            assert.strictEqual((await call(server, method, path, { body, token: rolelessToken })).status, 403, `${method} ${path} roleless`);
        }
        assert.strictEqual(fakeDb.calls.length, 0);
    } finally {
        await server.close();
    }
});

test('every method and path, listed or unknown, is 410 with only an error for a client, with no query', async () => {
    const server = await start(require('../../src/app'));
    try {
        fakeDb.calls.length = 0;
        const unknown = [['GET', ''], ['GET', '/nothing/here'], ['DELETE', '/jobs/1'], ['PATCH', '/jobs/abc']];
        for (const [method, path, body] of [...ROUTES, ...unknown]) {
            const res = await call(server, method, path, { body, token: clientToken });
            assert.strictEqual(res.status, 410, `${method} ${path}`);
            const json = await res.json();
            assert.deepStrictEqual(Object.keys(json), ['error'], `${method} ${path}`);
            assert.match(json.error, /\/api\/portal\b/);
        }
        assert.strictEqual(fakeDb.calls.length, 0);
    } finally {
        await server.close();
    }
});
