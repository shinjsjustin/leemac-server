const test = require('node:test');
const assert = require('node:assert');
const { makeFakeTxDb } = require('../helpers/fakeTxDb');
const { makePartOwnershipDb } = require('../helpers/partOwnershipDb');
const { PartOwnershipError } = require('../../src/lib/partOwnership');
const { addDrawingPartToJob } = require('../../src/lib/jobDrawings');
const { JobPartError } = require('../../src/lib/jobParts');

const file = (name, mimetype = 'application/pdf') => ({
    originalname: name, mimetype, size: 3, buffer: Buffer.from('abc'),
});
const body = (extra = {}) => ({ part_number: 'P-100', title: 'Bracket', rev: 'B', material: 'Al', finish: 'Anodize', quantity: '4', price: '12.50', ...extra });
const files = (extra = {}) => ({ drawing: [file('d.pdf')], ...extra });

function handlers({ existing }) {
    return [
        { match: /SELECT id FROM part WHERE number/, rows: existing ? [{ id: 7 }] : (() => []) },
        { match: /INSERT IGNORE INTO part/, rows: existing ? { affectedRows: 0, insertId: 0 } : { affectedRows: 1, insertId: 7 } },
        { match: /INSERT INTO job_part/, rows: { insertId: 21 } },
        { match: /INSERT INTO uploaded_files/, rows: { insertId: 90 } },
    ];
}
// SELECT after an ignored insert must find the part; before it, a new part is absent.
function newPartDb() {
    let inserted = false;
    return makeFakeTxDb([
        { match: /SELECT id FROM part WHERE number/, rows: () => (inserted ? [{ id: 7 }] : []) },
        { match: /INSERT IGNORE INTO part/, rows: () => { inserted = true; return { affectedRows: 1, insertId: 7 }; } },
        { match: /INSERT INTO job_part/, rows: { insertId: 21 } },
        { match: /INSERT INTO uploaded_files/, rows: { insertId: 90 } },
    ]);
}

test('creates new part with title description, links it, attaches pdf and step', async () => {
    const db = newPartDb();
    const result = await addDrawingPartToJob(db, 3, body(), files({ step: [file('m.STEP', 'application/octet-stream')] }));
    assert.deepStrictEqual(result, { job_part_id: 21, part_id: 7, part_created: true, file_ids: [90, 90] });
    const part = db.calls.find((c) => /INSERT IGNORE INTO part/.test(c.sql));
    assert.deepStrictEqual(part.params, ['P-100', 'Bracket']);
    const link = db.calls.find((c) => /INSERT INTO job_part/.test(c.sql));
    assert.deepStrictEqual(link.params, [3, 7, 4, 12.5, 'B', 'Al', 'Anodize', null, '*Al *Anodize']);
    const uploads = db.calls.filter((c) => /INSERT INTO uploaded_files/.test(c.sql));
    assert.deepStrictEqual(uploads.map((u) => [u.params[0], u.params[1], u.params[4]]), [
        ['d.pdf', 'application/pdf', 7], ['m.STEP', 'application/octet-stream', 7],
    ]);
    const tx = db.calls.filter((c) => c.tx).map((c) => c.tx);
    assert.deepStrictEqual(tx, ['beginTransaction', 'commit', 'release']);
});

test('reuses existing part, reports part_created false, defaults quantity and price to 1', async () => {
    const db = makeFakeTxDb(handlers({ existing: true }));
    const result = await addDrawingPartToJob(db, 3, { part_number: 'P-100', quantity: '' }, files());
    assert.strictEqual(result.part_created, false);
    assert.strictEqual(result.part_id, 7);
    const link = db.calls.find((c) => /INSERT INTO job_part/.test(c.sql));
    assert.strictEqual(link.params[2], 1);
    assert.strictEqual(link.params[3], 1);
});

const badInputs = [
    ['missing drawing', body(), {}],
    ['non-pdf drawing', body(), { drawing: [file('d.png')] }],
    ['bad step extension', body(), files({ step: [file('m.iges')] })],
    ['missing part_number', body({ part_number: '  ' }), files()],
];
for (const [name, b, f] of badInputs) {
    test(`rejects ${name} with 400 before any db call`, async () => {
        const db = makeFakeTxDb();
        await assert.rejects(addDrawingPartToJob(db, 3, b, f), (e) => e instanceof JobPartError && e.status === 400);
        assert.strictEqual(db.calls.length, 0);
    });
}

test('locks the job row before any other read in the transaction', async () => {
    const db = newPartDb();
    await addDrawingPartToJob(db, 3, body(), files());
    const begin = db.calls.findIndex((c) => c.tx === 'beginTransaction');
    assert.deepStrictEqual(db.calls[begin + 1], { sql: 'SELECT id FROM job WHERE id = ? FOR UPDATE', params: [3] });
});

test('accepts .stp and uppercase .PDF', async () => {
    const db = newPartDb();
    await addDrawingPartToJob(db, 3, body(), { drawing: [file('D.PDF')], step: [file('m.stp')] });
    assert.ok(db.calls.some((c) => c.tx === 'commit'));
});

test('rolls back and releases when a write fails', async () => {
    const boom = new Error('boom');
    const db = makeFakeTxDb([
        { match: /SELECT id FROM part WHERE number/, rows: [] },
        { match: /INSERT IGNORE INTO part/, error: boom },
    ]);
    await assert.rejects(addDrawingPartToJob(db, 3, body(), files()), boom);
    const tx = db.calls.filter((c) => c.tx).map((c) => c.tx);
    assert.deepStrictEqual(tx, ['beginTransaction', 'rollback', 'release']);
});


// Job 1 is company 5's; part A-3 is a fee line used only by company 6.
function sharedPartDb() {
    const db = makePartOwnershipDb();
    db.sqlite.exec(`
        INSERT INTO company (id, name) VALUES (5, 'Mine'), (6, 'Acme');
        UPDATE job SET company_id = 5 WHERE id = 1;
        INSERT INTO job (id, job_number, company_id) VALUES (2, '41', 6);
        INSERT INTO job_part (id, job_id, part_id, quantity, price, details) VALUES (21, 2, 3, 1, 1, '*Fee');
    `);
    return db;
}
const snapshot = (db) => ['job', 'job_part', 'part', 'uploaded_files']
    .map((t) => db.sqlite.prepare(`SELECT * FROM ${t} ORDER BY id`).all().map((r) => ({ ...r })));
const refused = (e) => e instanceof PartOwnershipError && e.body.lines[0].index === 0;

test("refuses a drawing for another company's part and changes nothing", async () => {
    const db = sharedPartDb();
    const before = snapshot(db);
    for (const join_existing of [undefined, 'false']) {
        await assert.rejects(addDrawingPartToJob(db, 1, body({ part_number: 'A-3', join_existing }), files()), refused);
    }
    assert.deepStrictEqual(snapshot(db), before);
});

test('refuses a fee drawing too, since its file would be shared', async () => {
    const db = sharedPartDb();
    await assert.rejects(addDrawingPartToJob(db, 1, body({ part_number: 'A-3', material: 'Fee' }), files()), refused);
});

test("joins another company's part when join_existing is the text true", async () => {
    const db = sharedPartDb();
    const result = await addDrawingPartToJob(db, 1, body({ part_number: 'A-3', join_existing: 'true' }), files());
    assert.strictEqual(result.part_id, 3);
    assert.strictEqual(result.part_created, false);
    assert.strictEqual(result.file_ids.length, 1);
});
