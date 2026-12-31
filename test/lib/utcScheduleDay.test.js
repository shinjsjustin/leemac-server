process.env.TZ = 'UTC';
const { test } = require('node:test');
const assert = require('node:assert');
const { makeFakeDb } = require('../helpers/fakeDb');
const { dueFlag } = require('../../src/lib/shopStages');
const { getSchedule, getWindow } = require('../../src/lib/portalSchedule');
const { getOverview } = require('../../src/lib/portalOverview');

// 23:30 on Thursday 2026-12-31 Pacific, already 2027-01-01 in UTC.
const NOW = new Date('2027-01-01T07:30:00Z');

test('dueFlag is due_soon for a job due on the current Pacific day, as a string or a driver DATE', () => {
    assert.strictEqual(dueFlag({ due_date: '2026-12-31' }, 'machining', NOW), 'due_soon');
    assert.strictEqual(dueFlag({ due_date: new Date(2026, 11, 31) }, 'machining', NOW), 'due_soon');
    assert.strictEqual(dueFlag({ due_date: '2026-12-30' }, 'machining', NOW), 'overdue');
});

test('getWindow at Sunday 23:30 Pacific is still that Sunday\'s week', () => {
    // 2027-01-03 is a Sunday; its week began Monday 2026-12-28.
    assert.deepStrictEqual(getWindow(new Date('2027-01-04T07:30:00Z')), { start: '2026-12-21', end: '2027-01-18' });
});

test('overview headline counts a job due that Pacific day as next_due and due soon', async () => {
    const rows = [{ job_id: 1, job_number: 'J1', due_date: '2026-12-31', ship_date: null, invoice_date: null, star_status: null }];
    const db = makeFakeDb([
        { match: /COUNT\(\*\) AS total/, rows: [{ total: 0 }] },
        { match: /LEFT JOIN stars/, rows },
    ]);

    const { headline } = await getOverview(db, { id: 1, company_id: 5 }, {}, NOW);

    assert.strictEqual(headline.next_due, '2026-12-31');
    assert.strictEqual(headline.due_soon, 1);
    assert.strictEqual(headline.overdue, 0);
});

test('a job with no PO date is in the schedule window by the Pacific day it was created', async () => {
    // The window is 2026-12-21 to 2027-01-18; 00:30 UTC is still the previous Pacific day.
    const rows = [
        { id: 1, job_number: 'BEFORE', company_id: 5, created_at: new Date('2026-12-21T00:30:00Z') },
        { id: 2, job_number: 'LAST-DAY', company_id: 5, created_at: new Date('2027-01-19T00:30:00Z') },
    ];
    const db = makeFakeDb([{ match: /j\.company_id = \?/, rows }]);

    const { timeline } = await getSchedule(db, { id: 1, company_id: 5 }, NOW);

    assert.deepStrictEqual(timeline.map((entry) => entry.job_number), ['LAST-DAY']);
});
