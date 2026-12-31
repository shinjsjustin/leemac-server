const { businessDay } = require('./businessDay');
const { isChargeLine } = require('./chargeLines');
const { clientJobStage, dueFlag, stageOf, stageIndex, stageLabel, dayNumber, todayNumber } = require('./shopStages');

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 28;
const TICKER_DAYS = 7;
const TICKER_LIMIT = 20;
const DAYS_FROM_THURSDAY_TO_MONDAY = 3; // day 0 (1970-01-01) was a Thursday

const dayString = (day) => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);

function getWindow(now) {
    const today = todayNumber(now);
    const start = today - ((today + DAYS_FROM_THURSDAY_TO_MONDAY) % 7) - 7;
    return { start: dayString(start), end: dayString(start + WINDOW_DAYS) };
}

// One entry per job with the star statuses of its parts; only the columns the schedule needs.
async function loadJobs(db, where, params) {
    const [rows] = await db.execute(
        `SELECT j.id, j.job_number, j.company_id, j.po_number, j.po_date, j.created_at, j.due_date, j.ship_date, j.invoice_date,
                jp.id AS job_part_id, jp.details, p.description AS part_description, s.status AS star_status
         FROM job j
         LEFT JOIN job_part jp ON jp.job_id = j.id
         LEFT JOIN part p ON p.id = jp.part_id
         LEFT JOIN stars s ON s.job_part_id = jp.id
         WHERE ${where}
         ORDER BY j.id`,
        params
    );
    const jobs = new Map();
    for (const row of rows) {
        if (!jobs.has(row.id)) jobs.set(row.id, { job: { ...row, part_count: 0 }, statuses: [] });
        const entry = jobs.get(row.id);
        if (row.star_status) entry.statuses.push(row.star_status);
        if (row.job_part_id && !isChargeLine(row)) entry.job.part_count += 1;
    }
    return [...jobs.values()].map(({ job, statuses }) => ({ job, statuses, stage: clientJobStage(job, statuses) }));
}

const overlaps = (job, window) => {
    // created_at is an instant, unlike the stored dates, so take its day in the shop's zone.
    const createdDay = job.created_at instanceof Date ? businessDay(job.created_at) : job.created_at;
    const start = dayNumber(job.po_date || createdDay);
    const end = dayNumber(job.ship_date || job.due_date || job.po_date || createdDay);
    return start <= dayNumber(window.end) && end >= dayNumber(window.start);
};

async function getSchedule(db, user, now = new Date()) {
    const window = getWindow(now);
    const [own, starred] = await Promise.all([
        loadJobs(db, 'j.company_id = ?', [user.company_id]),
        loadJobs(db, 'EXISTS (SELECT 1 FROM job_part x JOIN stars t ON t.job_part_id = x.id WHERE x.job_id = j.id)', []),
    ]);
    const timeline = own
        .filter(({ job }) => overlaps(job, window))
        .map(({ job, stage }) => ({
            id: job.id, job_number: job.job_number, start: job.po_date || job.created_at,
            due_date: job.due_date, ship_date: job.ship_date, stage: stageLabel(stage), flag: dueFlag(job, stage, now),
        }));
    const board = starred
        .filter(({ statuses }) => statuses.length)
        .sort((a, b) => stageIndex(a.stage) - stageIndex(b.stage) || String(a.job.job_number).localeCompare(String(b.job.job_number)))
        .map(({ job, stage }) => {
            const entry = {
                job_number: job.job_number, stage: stageLabel(stage), part_count: job.part_count,
                created_at: job.created_at ?? null, due_date: job.due_date ?? null,
            };
            if (job.company_id !== user.company_id) return entry;
            return { id: job.id, ...entry, flag: dueFlag(job, stage, now), own: true };
        });
    const undated = own
        .filter(({ job }) => !job.ship_date && !job.due_date)
        .sort((a, b) => String(a.job.job_number).localeCompare(String(b.job.job_number)))
        .map(({ job, stage }) => ({ id: job.id, job_number: job.job_number, stage: stageLabel(stage) }));
    return { window, timeline, board, undated };
}

const MINUTE_LENGTH = 16; // 'YYYY-MM-DD HH:MM'

const pad = (n) => String(n).padStart(2, '0');

// changed_at is the database's local clock, so format in local time, not UTC.
const sqlTimestamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

async function getTicker(db, user, now = new Date()) {
    const cutoff = sqlTimestamp(new Date(now.getTime() - TICKER_DAYS * MS_PER_DAY));
    const [rows] = await db.execute(
        `SELECT h.changed_at, h.company_id, h.from_status, h.to_status, j.job_number, p.number AS part_number
         FROM star_status_history h
         JOIN job j ON j.id = h.job_id
         LEFT JOIN job_part jp ON jp.id = h.job_part_id
         LEFT JOIN part p ON p.id = jp.part_id
         WHERE h.kind = 'status' AND h.changed_at >= ?
         ORDER BY h.changed_at DESC, h.id DESC`,
        [cutoff]
    );
    // Other clients see one event per job, stage and minute, however many parts moved.
    const seen = new Set();
    const isRepeat = (row) => {
        if (row.company_id === user.company_id) return false;
        const key = [row.job_number, stageOf(row.to_status), String(row.changed_at).slice(0, MINUTE_LENGTH)].join('|');
        if (seen.has(key)) return true;
        seen.add(key);
        return false;
    };
    return rows
        .filter((row) => stageOf(row.from_status) !== stageOf(row.to_status))
        .filter((row) => !isRepeat(row))
        .slice(0, TICKER_LIMIT)
        .map((row) => {
            const event = { at: row.changed_at, job_number: row.job_number, stage: stageLabel(stageOf(row.to_status)) };
            if (row.company_id !== user.company_id) return event;
            return { at: event.at, job_number: event.job_number, part_number: row.part_number, stage: event.stage, own: true };
        });
}

module.exports = { getSchedule, getTicker, getWindow };
