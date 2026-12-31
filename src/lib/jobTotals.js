const { withTransaction } = require('./quoteRequests');

// Percent is held in hundredths, so 100% is 10000.
const PERCENT_SCALE = 10000;

const toHundredths = (value) => Math.round(Number(value) * 100);

// Integer cents keep sums exact and let half cents round up. Number(null) is 0.
function computeTotals(subtotal, { tax, tax_percent }) {
    const subtotalCents = toHundredths(subtotal);
    const flatCents = toHundredths(tax ?? 0);
    const taxCents = flatCents > 0
        ? flatCents
        : Math.round((subtotalCents * toHundredths(tax_percent ?? 0)) / PERCENT_SCALE);
    return { subtotal: subtotalCents / 100, tax: taxCents / 100, total_cost: (subtotalCents + taxCents) / 100 };
}

// Never writes job.tax: a flat tax is staff input, and a stored computed tax would override the percent.
async function recalcJobTotals(conn, jobId) {
    const [jobs] = await conn.execute('SELECT tax, tax_percent FROM job WHERE id = ?', [jobId]);
    if (!jobs.length) return null;

    const [sums] = await conn.execute('SELECT SUM(price * quantity) AS subtotal FROM job_part WHERE job_id = ?', [jobId]);
    const totals = computeTotals(sums[0]?.subtotal, jobs[0]);
    await conn.execute('UPDATE job SET subtotal = ?, total_cost = ? WHERE id = ?', [totals.subtotal, totals.total_cost, jobId]);
    return totals;
}

// The row lock comes first so two edits at once cannot save a stale sum.
function withJobTotals(db, jobId, write) {
    return withTransaction(db, async (conn) => {
        await conn.execute('SELECT id FROM job WHERE id = ? FOR UPDATE', [jobId]);
        const result = await write(conn);
        await recalcJobTotals(conn, jobId);
        return result;
    });
}

const TAX_INPUTS_SQL = 'SELECT tax, tax_percent, invoice_number FROM job WHERE id = ? FOR UPDATE';

const isBlank = (value) => String(value ?? '').trim() === '';

// The job screens resend tax and invoice number on every save, so only a real change may
// replace a stored total.
function withTaxTotals(db, jobId, write) {
    return withTransaction(db, async (conn) => {
        const [[before]] = await conn.execute(TAX_INPUTS_SQL, [jobId]);
        const result = await write(conn);
        if (!before) return result;

        const [[after]] = await conn.execute(TAX_INPUTS_SQL, [jobId]);
        const isTaxChanged = ['tax', 'tax_percent']
            .some((column) => toHundredths(before[column] ?? 0) !== toHundredths(after[column] ?? 0));
        const isNumbered = isBlank(before.invoice_number) && !isBlank(after.invoice_number);
        if (isTaxChanged || isNumbered) await recalcJobTotals(conn, jobId);
        return result;
    });
}

module.exports = { computeTotals, recalcJobTotals, withJobTotals, withTaxTotals };
