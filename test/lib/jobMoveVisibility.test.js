const test = require('node:test');
const assert = require('node:assert/strict');
const { makeShopDb } = require('../helpers/shopSqliteDb');
const { updateJobDetails } = require('../../src/lib/jobDetails');
const { listNotes } = require('../../src/lib/clientNotes');
const { loadJobNotes } = require('../../src/lib/jobNoteScope');
const { getTicker } = require('../../src/lib/portalSchedule');
const { listRequests } = require('../../src/lib/quoteRequests');

const A = 10;
const B = 20;
const alice = { id: 1, name: 'Alice', company_id: A };
const bea = { id: 2, name: 'Bea', company_id: B };
const JOB = 1;
const PART = 1;
const NOW = new Date(2026, 5, 15, 12, 0, 0);

const A_TIME = ['a job client', 'a job and part', 'a bourne shared', 'a part client', 'a private'];
const B_TIME = ['b job client', 'b bourne shared', 'b private'];

const insertNote = (db, { content, jobid = null, part_id = null, company_id = null, client = null, shared = 0 }) => {
    db.sqlite
        .prepare(`INSERT INTO note (content, userid, jobid, part_id, company_id, client_id, client_name, shared)
                  VALUES (?, 8, ?, ?, ?, ?, ?, ?)`)
        .run(content, jobid, part_id, company_id, client && client.id, client && client.name, shared);
};

// Job 1 starts as company A's, with notes of every kind, a status change and a quote request.
function seed() {
    const db = makeShopDb();
    db.sqlite.exec(`
        ALTER TABLE quote_request ADD COLUMN client_id TEXT;
        ALTER TABLE quote_request ADD COLUMN client_name TEXT;
        ALTER TABLE quote_request ADD COLUMN name TEXT;
        ALTER TABLE quote_request ADD COLUMN need_by TEXT;
        ALTER TABLE quote_request ADD COLUMN note TEXT;
        ALTER TABLE quote_request ADD COLUMN job_id INTEGER;
        ALTER TABLE quote_request ADD COLUMN created_at TEXT;
        ALTER TABLE quote_request ADD COLUMN updated_at TEXT;
        ALTER TABLE quote_request ADD COLUMN submitted_at TEXT;
        ALTER TABLE quote_request ADD COLUMN reviewed_at TEXT;
        CREATE TABLE quote_request_line (id INTEGER PRIMARY KEY, request_id INTEGER, source_part_id INTEGER);
        INSERT INTO admin (id, name) VALUES (8, 'Staff');
        INSERT INTO job (id, company_id, job_number) VALUES (${JOB}, ${A}, 'J-1');
        INSERT INTO part (id, number) VALUES (${PART}, 'P-1');
        INSERT INTO job_part (id, job_id, part_id) VALUES (1, ${JOB}, ${PART});
        INSERT INTO star_status_history (job_part_id, job_id, company_id, from_status, to_status, source, changed_at)
            VALUES (1, ${JOB}, ${A}, 'open', 'qa', 'test', '2026-06-15 10:00:00');
        INSERT INTO quote_request (company_id, client_id, client_name, status, job_id)
            VALUES ('${A}', '1', 'Alice', 'job_created', ${JOB});
    `);
    insertNote(db, { content: 'a job client', jobid: JOB, company_id: A, client: alice });
    insertNote(db, { content: 'a job and part', jobid: JOB, part_id: PART, shared: 1 });
    insertNote(db, { content: 'a bourne shared', jobid: JOB, shared: 1 });
    insertNote(db, { content: 'a part client', part_id: PART, company_id: A, client: alice });
    insertNote(db, { content: 'a private', jobid: JOB });
    return db;
}

const moveTo = (db, companyId) => updateJobDetails(db, JOB, { company_id: companyId });

const writeBTimeNotes = (db) => {
    insertNote(db, { content: 'b job client', jobid: JOB, company_id: B, client: bea });
    insertNote(db, { content: 'b bourne shared', jobid: JOB, shared: 1 });
    insertNote(db, { content: 'b private', jobid: JOB });
};

const contents = (group = {}) => Object.fromEntries(
    Object.entries(group).map(([key, notes]) => [key, notes.map((n) => n.content)])
);

const notesFor = async (db, user) => {
    const { jobs, parts } = await listNotes(db, user);
    return { jobs: contents(jobs), parts: contents(parts) };
};

test('listNotes hides notes from the old company after a job moves', async () => {
    const db = seed();
    await moveTo(db, B);

    assert.deepStrictEqual(await notesFor(db, bea), { jobs: {}, parts: {} });

    writeBTimeNotes(db);
    assert.deepStrictEqual(await notesFor(db, bea), { jobs: { [JOB]: ['b job client', 'b bourne shared'] }, parts: {} });
});

test('listNotes keeps the old company part notes under the part, not under the moved job', async () => {
    const db = seed();
    await moveTo(db, B);
    writeBTimeNotes(db);

    assert.deepStrictEqual(await notesFor(db, alice), {
        jobs: {},
        parts: { [PART]: ['a job and part', 'a part client'] },
    });
});

test('listNotes gives each company only its own notes after the job moves back', async () => {
    const db = seed();
    await moveTo(db, B);
    writeBTimeNotes(db);
    await moveTo(db, A);

    assert.deepStrictEqual(await notesFor(db, alice), {
        jobs: { [JOB]: ['a job client', 'a job and part', 'a bourne shared', 'a part client'] },
        parts: { [PART]: ['a job and part', 'a part client'] },
    });
    assert.deepStrictEqual(await notesFor(db, bea), { jobs: {}, parts: {} });
});

test('loadJobNotes returns every note written on the job through both moves', async () => {
    const db = seed();
    const onJob = async () => (await loadJobNotes(db, [JOB])).map((n) => n.content);
    const writtenOnJob = A_TIME.filter((content) => content !== 'a part client');

    await moveTo(db, B);
    assert.deepStrictEqual(await onJob(), writtenOnJob);
    writeBTimeNotes(db);
    assert.deepStrictEqual(await onJob(), [...writtenOnJob, ...B_TIME]);
    await moveTo(db, A);
    const all = await onJob();
    for (const content of [...writtenOnJob, ...B_TIME]) assert.ok(all.includes(content), content);
});

test('getTicker gives a past status change to whichever company has the job', async () => {
    const db = seed();
    const event = { at: '2026-06-15 10:00:00', job_number: 'J-1', stage: { key: 'inspection', label: 'Inspection' } };
    const own = { ...event, part_number: 'P-1', own: true };

    await moveTo(db, B);
    assert.deepStrictEqual(await getTicker(db, bea, NOW), [own]);
    assert.deepStrictEqual(await getTicker(db, alice, NOW), [event]);

    await moveTo(db, A);
    assert.deepStrictEqual(await getTicker(db, alice, NOW), [own]);
    assert.deepStrictEqual(await getTicker(db, bea, NOW), [event]);
});

test('listRequests drops the job number while the job belongs to another company', async () => {
    const db = seed();
    const requests = async (user) => (await listRequests(db, user)).map((r) => [r.id, r.job_id, r.job_number]);

    assert.deepStrictEqual(await requests(alice), [[1, JOB, 'J-1']]);
    await moveTo(db, B);
    assert.deepStrictEqual(await requests(alice), [[1, JOB, null]]);
    assert.deepStrictEqual(await requests(bea), []);
    await moveTo(db, A);
    assert.deepStrictEqual(await requests(alice), [[1, JOB, 'J-1']]);
    assert.deepStrictEqual(await requests(bea), []);
});
