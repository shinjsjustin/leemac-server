const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');
const { makeSqliteDb } = require('../helpers/sqliteDb');

const db = makeSqliteDb();
db.sqlite.exec(`
    CREATE TABLE uploaded_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT, mimetype TEXT, part_id INTEGER,
        job_id INTEGER, note_id INTEGER, uploaded_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE admin_part_list_item (list_id INTEGER, part_id INTEGER, PRIMARY KEY (list_id, part_id));
`);
const calls = [];
const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = {
    id: dbPath, filename: dbPath, loaded: true,
    exports: { execute: (sql, params) => { calls.push({ sql, params }); return db.execute(sql, params); } },
};
const partRouter = require('../../src/routes/part');

beforeEach(() => {
    db.sqlite.exec(`
        DELETE FROM uploaded_files;
        DELETE FROM admin_part_list_item;
        DELETE FROM part;
        DELETE FROM sqlite_sequence WHERE name = 'part';
    `);
    calls.length = 0;
});

// Ids run from 1 in the order given.
function addParts(...parts) {
    const insert = db.sqlite.prepare('INSERT INTO part (number, description) VALUES (?, ?)');
    for (const [number, description = ''] of parts) insert.run(number, description);
}
const addNumbered = (count) => addParts(...Array.from({ length: count }, (_, i) => [`P-${i + 1}`]));

async function get(query = '') {
    const app = express();
    app.use('/part', partRouter);
    const server = await start(app);
    try {
        const res = await fetch(`${server.baseUrl}/part/getparts${query}`);
        return { status: res.status, body: await res.json() };
    } finally { await server.close(); }
}

const ids = (res) => res.body.parts.map((part) => part.id);
const range = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => from - i);

test('replies with the newest 40 parts and the pagination by default', async () => {
    addNumbered(41);
    const res = await get();
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(ids(res), range(41, 2));
    assert.deepStrictEqual(res.body.pagination, { total: 41, limit: 40, offset: 0, hasMore: true });
});

test('limit and offset page through, and the last page has no more', async () => {
    addNumbered(5);
    const res = await get('?limit=2&offset=4');
    assert.deepStrictEqual(ids(res), [1]);
    assert.deepStrictEqual(res.body.pagination, { total: 5, limit: 2, offset: 4, hasMore: false });
});

test('limit is capped at 100', async () => {
    addNumbered(101);
    const res = await get('?limit=500');
    assert.strictEqual(res.body.parts.length, 100);
    assert.deepStrictEqual(res.body.pagination, { total: 101, limit: 100, offset: 0, hasMore: true });
});

test('beforeId keeps only older parts and total counts it', async () => {
    addNumbered(5);
    const res = await get('?beforeId=4&limit=2');
    assert.deepStrictEqual(ids(res), [3, 2]);
    assert.deepStrictEqual(res.body.pagination, { total: 3, limit: 2, offset: 0, hasMore: true });
});

test('the drawings query covers only the ids on the page', async () => {
    addNumbered(3);
    db.sqlite.exec("INSERT INTO uploaded_files (filename, mimetype, part_id) VALUES ('a.pdf', 'application/pdf', 2)");
    const res = await get('?limit=2');
    assert.deepStrictEqual(res.body.parts.map((p) => p.drawing_count), [0, 1]);
    assert.deepStrictEqual(res.body.parts[1].latest_drawing, { id: 1, filename: 'a.pdf', mimetype: 'application/pdf' });
    assert.deepStrictEqual(calls.find((c) => /uploaded_files/.test(c.sql)).params, [3, 2]);
});

test('an empty page skips the drawings query', async () => {
    addNumbered(2);
    const res = await get('?offset=2');
    assert.deepStrictEqual(res.body, { parts: [], pagination: { total: 2, limit: 40, offset: 2, hasMore: false } });
    assert.strictEqual(calls.filter((c) => /uploaded_files/.test(c.sql)).length, 0);
});

test('number and description search all parts, alone or together', async () => {
    addParts(['AB-1', 'Bracket'], ['AB-2', 'Plate'], ['CD-3', 'Bracket'], ...Array.from({ length: 45 }, (_, i) => [`Z-${i}`]));
    assert.deepStrictEqual(ids(await get('?number=ab')), [2, 1]);
    assert.deepStrictEqual(ids(await get('?description=brack')), [3, 1]);
    const both = await get('?number=ab&description=brack');
    assert.deepStrictEqual(ids(both), [1]);
    assert.strictEqual(both.body.pagination.total, 1);
});

test('a typed %, _ or ! matches only that character', async () => {
    addParts(['A%1', 'x%y'], ['A_1', 'x_y'], ['A!1', 'x!y'], ['AB1', 'xzy']);
    for (const [char, id] of [['%', 1], ['_', 2], ['!', 3]]) {
        const typed = encodeURIComponent(char);
        assert.deepStrictEqual(ids(await get(`?number=${typed}`)), [id], `number ${char}`);
        assert.deepStrictEqual(ids(await get(`?description=${typed}`)), [id], `description ${char}`);
    }
});

const addToList = (listId, ...partIds) => {
    const insert = db.sqlite.prepare('INSERT INTO admin_part_list_item (list_id, part_id) VALUES (?, ?)');
    for (const partId of partIds) insert.run(listId, partId);
};

test('inList returns only members and notInList only the rest', async () => {
    addNumbered(5);
    addToList(1, 1, 3, 5);
    addToList(2, 2);
    const members = await get('?inList=1');
    assert.deepStrictEqual(ids(members), [5, 3, 1]);
    assert.strictEqual(members.body.pagination.total, 3);
    assert.deepStrictEqual(ids(await get('?notInList=1')), [4, 2]);
});

test('list filters combine with search, beforeId and paging', async () => {
    addParts(['A-1'], ['B-2'], ['A-3'], ['A-4'], ['A-5'], ['A-6']);
    addToList(1, 1, 2, 3, 5);
    const members = await get('?inList=1&number=A&beforeId=5&limit=1&offset=1');
    assert.deepStrictEqual(ids(members), [1]);
    assert.deepStrictEqual(members.body.pagination, { total: 2, limit: 1, offset: 1, hasMore: false });
    const others = await get('?notInList=1&number=A&beforeId=6&limit=1');
    assert.deepStrictEqual(ids(others), [4]);
    assert.deepStrictEqual(others.body.pagination, { total: 1, limit: 1, offset: 0, hasMore: false });
});

test('an unknown list id answers an empty inList page', async () => {
    addNumbered(2);
    const res = await get('?inList=99');
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(res.body, { parts: [], pagination: { total: 0, limit: 40, offset: 0, hasMore: false } });
});

test('a bad limit, offset, beforeId, inList or notInList answers 400', async () => {
    const bad = [
        'limit=0', 'limit=-1', 'limit=abc', 'limit=1.5', 'limit=', 'limit=1&limit=2',
        'offset=-1', 'offset=x', `offset=${'9'.repeat(30)}`,
        'beforeId=0', 'beforeId=abc', 'inList=0', 'inList=1%3BDROP', 'notInList=', 'notInList=-2',
    ];
    for (const query of bad) {
        const res = await get(`?${query}`);
        assert.strictEqual(res.status, 400, query);
        assert.ok(res.body.error, query);
    }
    assert.strictEqual(calls.length, 0);
});
