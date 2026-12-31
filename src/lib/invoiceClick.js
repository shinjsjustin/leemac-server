const { nextInvoiceNumber } = require('./invoiceNumbers');
const { businessDay } = require('./businessDay');
const { recalcJobTotals } = require('./jobTotals');
const { withTransaction } = require('./quoteRequests');

// "Update invoice" click: number a job once, and stamp every click as the ship date.
// Returns null when the job does not exist.
function recordInvoiceClick(db, jobId, { now = () => new Date() } = {}) {
    // One transaction, so a job is never left numbered without its totals.
    return withTransaction(db, async (conn) => {
        const [rows] = await conn.execute(`SELECT invoice_number FROM job WHERE id = ? FOR UPDATE`, [jobId]);
        if (!rows.length) return null;

        const clickedAt = now();
        const today = businessDay(clickedAt);
        const existing = String(rows[0].invoice_number ?? '').trim();

        if (existing) {
            await conn.execute(
                `UPDATE job SET invoice_clicked_at = ?, ship_date = ? WHERE id = ?`,
                [clickedAt, today, jobId]
            );
            return { invoiceNumber: existing, assigned: false };
        }

        const invoiceNumber = await nextInvoiceNumber(conn);
        // ship_date = invoice_date: MySQL applies SET assignments left to right, so both are today.
        await conn.execute(
            `UPDATE job SET invoice_number = ?, invoice_date = ?, invoice_clicked_at = ?, ship_date = invoice_date WHERE id = ?`,
            [invoiceNumber, today, clickedAt, jobId]
        );
        await conn.execute(
            `REPLACE INTO metadata (metakey, metavalue) VALUES ('current_invoice_num', JSON_QUOTE(?))`,
            [invoiceNumber]
        );
        await recalcJobTotals(conn, jobId);
        return { invoiceNumber, assigned: true };
    });
}

module.exports = { recordInvoiceClick };
