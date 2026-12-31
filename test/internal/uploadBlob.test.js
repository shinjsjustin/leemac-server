const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert');
const express = require('express');
const { start } = require('../helpers/server');
const { makeShopDb } = require('../helpers/shopSqliteDb');

const db = makeShopDb();
const dbPath = require.resolve('../../src/db/db.js');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };

const partRouter = require('../../src/routes/part');
const { createNotesRouter } = require('../../src/routes/notes');

const MB = 1024 * 1024;
const ROUTES = [
    { path: '/part/uploadblob', column: 'part_id' },
    { path: '/notes/uploadblob', column: 'note_id' },
];

let server;
const ready = (async () => {
    const app = express();
    app.use('/part', partRouter);
    app.use('/notes', createNotesRouter({ db }));
    server = await start(app);
})();

after(() => server.close());

beforeEach(async () => {
    await ready;
    db.sqlite.exec('DROP TRIGGER IF EXISTS refuse_bad_file; DELETE FROM uploaded_files;');
});

// The browser appends each picked File under "files".
function formOf(files, field = 'files') {
    const form = new FormData();
    for (const [name, content = 'abc', type = 'application/pdf'] of files) {
        form.append(field, new File([content], name, { type }));
    }
    return form;
}

const post = (path, body) => fetch(`${server.baseUrl}${path}`, { method: 'POST', body, signal: AbortSignal.timeout(5000) });
const saved = (column) => db.sqlite
    .prepare(`SELECT id, filename, mimetype, size, ${column} AS owner FROM uploaded_files ORDER BY id`)
    .all()
    .map((row) => ({ ...row }));
const numbered = (count) => Array.from({ length: count }, (_, i) => [`f${i}.pdf`]);

for (const { path, column } of ROUTES) {
    test(`${path} saves the one file a part page sends`, async () => {
        const res = await post(`${path}?id=5`, formOf([['draw.pdf']]));

        assert.strictEqual(res.status, 201);
        const rows = saved(column);
        assert.deepStrictEqual(await res.json(), { id: rows[0].id });
        assert.deepStrictEqual(rows.map((r) => [r.filename, r.mimetype, r.size, r.owner]), [['draw.pdf', 'application/pdf', 3, 5]]);
    });

    test(`${path} saves all 10 files and answers the first id`, async () => {
        const res = await post(`${path}?id=5`, formOf(numbered(10)));

        assert.strictEqual(res.status, 201);
        const rows = saved(column);
        assert.deepStrictEqual(rows.map((r) => r.filename), numbered(10).map(([name]) => name));
        assert.ok(rows.every((r) => r.owner === 5));
        assert.deepStrictEqual(await res.json(), { id: rows[0].id });
    });

    const refusals = [
        ['an 11th file', () => formOf(numbered(11)), 400, 'At most 10 files can be uploaded at once'],
        ['a file over 20 MB', () => formOf([['ok.pdf'], ['big.pdf', new Uint8Array(20 * MB + 1)]]), 413, 'File exceeds the 20 MB limit'],
        ['a .exe', () => formOf([['ok.pdf'], ['run.exe']]), 400, 'File type .exe is not allowed'],
        ['a wrong field name', () => formOf([['ok.pdf']], 'file'), 400, 'Unexpected field'],
        ['an empty form', () => new FormData(), 400, 'No Files Uploaded'],
        ['no body', () => undefined, 400, 'No Files Uploaded'],
    ];
    for (const [name, body, status, error] of refusals) {
        test(`${path} refuses ${name} and saves nothing`, async () => {
            const res = await post(`${path}?id=5`, body());

            assert.strictEqual(res.status, status);
            assert.deepStrictEqual(await res.json(), { error });
            assert.deepStrictEqual(saved(column), []);
        });
    }

    test(`${path} refuses a request with no id`, async () => {
        const res = await post(path, formOf([['draw.pdf']]));

        assert.strictEqual(res.status, 400);
        assert.deepStrictEqual(await res.json(), { error: 'No Id Provided' });
        assert.deepStrictEqual(saved(column), []);
    });

    test(`${path} keeps none of the files when one fails to save`, async (t) => {
        const logged = t.mock.method(console, 'error', () => {});
        db.sqlite.exec(`CREATE TRIGGER refuse_bad_file BEFORE INSERT ON uploaded_files
            WHEN NEW.filename = 'bad.pdf' BEGIN SELECT RAISE(ABORT, 'disk full'); END`);

        const res = await post(`${path}?id=5`, formOf([['ok.pdf'], ['bad.pdf']]));

        assert.strictEqual(res.status, 500);
        assert.deepStrictEqual(await res.json(), { error: 'Failed to upload files' });
        assert.deepStrictEqual(saved(column), []);
        assert.strictEqual(logged.mock.callCount(), 1);
    });
}
