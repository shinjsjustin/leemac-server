// One-off fix for stored job totals that are NULL or more than $1.00 off.
// Back up the database first. Run from the repo root (reads .env):
//   node tools/backfill-job-totals.js           report only, writes nothing
//   node tools/backfill-job-totals.js --apply   fix the unpaid jobs listed
// Paid jobs are only listed. Jobs with no priced part are skipped.
const { computeTotals, recalcJobTotals } = require('../src/lib/jobTotals');
const { withTransaction } = require('../src/lib/quoteRequests');

const JOB_COLUMNS = 'id, job_number, invoice_number, invoice_status, total_cost, tax, tax_percent';
const PART_SUMS = 'SUM(price * quantity) AS subtotal, COUNT(CASE WHEN price > 0 THEN 1 END) AS priced_parts';
const JOBS_SQL = `SELECT ${JOB_COLUMNS}, ${PART_SUMS}
    FROM job LEFT JOIN (SELECT job_id, price, quantity FROM job_part) p ON p.job_id = job.id
    GROUP BY job.id ORDER BY job.id`;

// A stored total exactly $1.00 off is left alone.
const TOLERANCE_CENTS = 100;

const money = (value) => (value === null ? 'NULL' : Number(value).toFixed(2));

const describe = (job) => `job ${job.job_number} | invoice ${job.invoice_number || '-'} | status ${job.invoice_status || '-'} | old ${money(job.total_cost)}`;

const toCents = (value) => Math.round(Number(value) * 100);

const rightTotal = (job) => computeTotals(job.subtotal, job).total_cost;

const isWrong = (job) => job.total_cost === null
    || Math.abs(toCents(job.total_cost) - toCents(rightTotal(job))) > TOLERANCE_CENTS;

const hasPricedPart = (job) => Number(job.priced_parts) > 0;

const isPaid = (job) => job.invoice_status === 'paid';

// Checked again under the row lock: the job may have changed since the report was read.
function fixJob(db, jobId) {
    return withTransaction(db, async (conn) => {
        const [[job]] = await conn.execute(`SELECT ${JOB_COLUMNS} FROM job WHERE id = ? FOR UPDATE`, [jobId]);
        if (!job || isPaid(job)) return false;
        const [[sums]] = await conn.execute(`SELECT ${PART_SUMS} FROM job_part WHERE job_id = ?`, [jobId]);
        const current = { ...job, ...sums };
        if (!hasPricedPart(current) || !isWrong(current)) return false;
        await recalcJobTotals(conn, jobId);
        return true;
    });
}

function logSection(log, title, jobs, newTotal) {
    log(`${title}: ${jobs.length}`);
    for (const job of jobs) log(`${describe(job)} | new ${newTotal(job)}`);
}

async function backfill(db, { apply = false, log = console.log } = {}) {
    const [jobs] = await db.execute(JOBS_SQL);
    const wrong = jobs.filter((job) => hasPricedPart(job) && isWrong(job));
    const unpaid = wrong.filter((job) => !isPaid(job));
    const paid = wrong.filter(isPaid);
    const skipped = jobs.filter((job) => !hasPricedPart(job));
    const newTotal = (job) => money(rightTotal(job));

    logSection(log, 'Unpaid to fix', unpaid, newTotal);
    logSection(log, 'Paid, wrong, never written', paid, newTotal);
    logSection(log, 'Skipped, no priced part', skipped, () => '-');
    if (!apply) return;

    let fixed = 0;
    for (const job of unpaid) {
        if (await fixJob(db, job.id)) fixed += 1;
    }
    log(`Fixed: ${fixed}`);
}

async function main(args) {
    if (args.some((arg) => arg !== '--apply')) {
        console.error('Usage: node tools/backfill-job-totals.js [--apply]');
        process.exitCode = 1;
        return;
    }
    // Loaded only here, so tests and bad arguments never open a connection.
    const db = require('../src/db/db');
    try {
        await backfill(db, { apply: args.includes('--apply') });
    } catch (err) {
        console.error('Backfill failed:', err);
        process.exitCode = 1;
    } finally {
        await db.end();
    }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { backfill };
