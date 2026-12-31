const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { makePartOwnershipDb } = require('../helpers/partOwnershipDb');
const { makeFakeTxDb } = require('../helpers/fakeTxDb');
const { claimParts, PartOwnershipError } = require('../../src/lib/partOwnership');

const OURS = 5;
const ACME = 7;
const BOLT = 8;

let db;

const run = (sql, ...params) => db.sqlite.prepare(sql).run(...params);
const description = (id) => db.sqlite.prepare('SELECT description FROM part WHERE id = ?').get(id).description;

const addPart = (id, number, text = null) =>
    run('INSERT INTO part (id, number, description) VALUES (?, ?, ?)', id, number, text);
const useOnJob = (partId, companyId, details = null) => {
    const { lastInsertRowid } = run('INSERT INTO job (company_id) VALUES (?)', companyId);
    run('INSERT INTO job_part (job_id, part_id, details) VALUES (?, ?, ?)', lastInsertRowid, partId, details);
};
const useOnList = (partId, companyId) => {
    const { lastInsertRowid } = run('INSERT INTO part_list (company_id) VALUES (?)', companyId);
    run('INSERT INTO part_list_item (list_id, part_id) VALUES (?, ?)', lastInsertRowid, partId);
};
const useAsAdder = (partId, companyId) =>
    run('INSERT INTO admin_part_list_item (list_id, part_id, added_by_company_id) VALUES (1, ?, ?)', partId, companyId);
const addFile = (partId) => run('INSERT INTO uploaded_files (part_id, filename) VALUES (?, ?)', partId, 'f.pdf');

beforeEach(() => {
    db = makePartOwnershipDb();
    run('INSERT INTO company (id, name) VALUES (?, ?), (?, ?), (?, ?)', OURS, 'Us', ACME, 'Acme', BOLT, 'Bolt Co');
});

async function refusal(lines, companyId = OURS) {
    let caught;
    await assert.rejects(claimParts(db, companyId, lines), (e) => {
        caught = e;
        return e instanceof PartOwnershipError;
    });
    return caught;
}

test('creates a new number with its description and returns ids in line order', async () => {
    const claimed = await claimParts(db, OURS, [
        { part_number: 'N-1', description: 'Bracket' },
        { part_id: 3 },
        { part_number: 'n-1' },
    ]);

    assert.deepEqual(claimed, [
        { part_id: 4, created: true },
        { part_id: 3, created: false },
        { part_id: 4, created: false },
    ]);
    assert.equal(description(4), 'Bracket');
});

test('refuses once, naming each line on another company part by job, list or adder', async () => {
    addPart(18, 'B-1');
    addPart(40, 'B-2');
    addPart(41, 'B-3');
    useOnJob(18, ACME);
    useOnList(40, BOLT);
    useAsAdder(41, BOLT);
    useAsAdder(41, ACME);
    useOnJob(41, ACME);

    const error = await refusal([
        { part_number: 'b-1' },
        { part_number: 'N-1' },
        { part_id: '40' },
    ]);
    assert.equal(error.status, 409);
    assert.deepEqual(error.body, {
        error: 'Part B-1 belongs to Acme. Part B-2 belongs to Bolt Co. Use a different number or join anyway.',
        code: 'part_belongs_to_other_company',
        lines: [
            { index: 0, part_number: 'B-1', part_id: 18, companies: ['Acme'] },
            { index: 2, part_number: 'B-2', part_id: 40, companies: ['Bolt Co'] },
        ],
    });

    const adders = await refusal([{ part_id: 41, line_id: 31 }]);
    assert.deepEqual(adders.body.lines, [
        { index: 0, line_id: 31, part_number: 'B-3', part_id: 41, companies: ['Acme', 'Bolt Co'] },
    ]);
});

test('lets a same-company part and an unused part through, comparing ids as numbers', async () => {
    addPart(18, 'B-1');
    useOnJob(18, OURS);
    useOnList(18, OURS);
    useAsAdder(18, OURS);

    const claimed = await claimParts(db, String(OURS), [{ part_number: 'B-1' }, { part_id: 3 }]);

    assert.deepEqual(claimed.map((c) => c.part_id), [18, 3]);
});

test('lets only the line with join_existing true or "true" through', async () => {
    addPart(18, 'B-1');
    useOnJob(18, ACME);

    for (const join_existing of [true, 'true']) {
        assert.deepEqual(await claimParts(db, OURS, [{ part_id: 18, join_existing }]), [{ part_id: 18, created: false }]);
    }
    for (const join_existing of [false, 'false', 1, 'yes', undefined]) {
        await refusal([{ part_id: 18, join_existing }]);
    }
    const error = await refusal([{ part_id: 18, join_existing: true }, { part_id: 18 }]);
    assert.deepEqual(error.body.lines.map((l) => l.index), [1]);
});

test('lets a fee line join a part that others use only as a fee', async () => {
    addPart(18, 'FEE', 'Drawing Fee');
    addPart(19, 'SETUP');
    useOnJob(18, ACME);
    useOnJob(19, ACME, '*Setup');

    const claimed = await claimParts(db, OURS, [{ part_id: 18 }, { part_id: 19, details: '*Fee' }]);

    assert.deepEqual(claimed.map((c) => c.part_id), [18, 19]);
});

const REAL_USES = [
    ['another company uses it as a real part', () => useOnJob(19, BOLT, '*AL6061'), {}],
    ['it has a file', () => addFile(19), {}],
    ['another company lists it', () => useOnList(19, ACME), {}],
    ['another company added it to a shared list', () => useAsAdder(19, ACME), {}],
    ['the new line attaches files', () => {}, { attaches_files: true }],
    ['the new line is a real part', () => {}, { details: '*AL6061' }],
];

for (const [name, arrange, extra] of REAL_USES) {
    test(`still asks about a fee line when ${name}`, async () => {
        addPart(19, 'SETUP');
        useOnJob(19, ACME, '*Setup');
        arrange();

        await refusal([{ part_id: 19, details: '*Fee', ...extra }]);
    });
}

test('keeps an existing description and fills a NULL or blank one', async () => {
    addPart(18, 'B-1', 'Kept');
    addPart(19, 'B-2');
    addPart(20, 'B-3', '  ');

    await claimParts(db, OURS, [
        { part_id: 18, description: 'New' },
        { part_id: 19, description: 'First' },
        { part_id: 19, description: 'Second' },
        { part_id: 20, description: 'Filled' },
    ]);

    assert.deepEqual([18, 19, 20].map(description), ['Kept', 'First', 'Filled']);
});

test('changes no description when any line is refused', async () => {
    addPart(18, 'B-1');
    useOnJob(18, ACME);

    await refusal([{ part_id: 3, description: 'Mine' }, { part_id: 18 }]);

    assert.equal(description(3), null);
});

test('reads existing parts and their users FOR UPDATE', async () => {
    addPart(18, 'B-1');
    useOnJob(18, OURS);
    const reads = [];
    const conn = {
        execute: (sql, params) => {
            if (/^\s*SELECT/i.test(sql)) reads.push(sql);
            return db.execute(sql, params);
        },
    };

    await claimParts(conn, OURS, [{ part_number: 'B-1' }]);

    for (const table of ['part WHERE number', 'part WHERE id', 'job_part', 'part_list_item', 'admin_part_list_item']) {
        const sql = reads.find((s) => new RegExp(`FROM ${table}\\b`).test(s));
        assert.match(sql ?? '', /FOR UPDATE$/, table);
    }
});

test('tolerates a connection that answers no rows', async () => {
    const fake = makeFakeTxDb();

    const claimed = await claimParts(fake, OURS, [{ part_number: 'N-1' }, { part_id: 9 }]);

    assert.deepEqual(claimed.map((c) => c.created), [true, false]);
});
