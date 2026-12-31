const express = require('express');
const router = express.Router();
const db = require('../../db/db');
const { requireAdmin } = require('../../middleware/requireRole');
const { isDuplicateInvoice } = require('../../lib/invoiceNumbers');
const { recordInvoiceClick } = require('../../lib/invoiceClick');
const { periodIdForDate } = require('../../lib/periodForDate');
const { recalcJobTotals } = require('../../lib/jobTotals');
const { withTransaction } = require('../../lib/quoteRequests');

// POST domain.com/api/internal/job/updateinvoiceandincrement
// Number a job that has no invoice number yet (keeps an existing one), record the click time and ship date,
// and link the job to the financial period of its invoice date.
// Affects: job, metadata, job_period tables.
router.post('/updateinvoiceandincrement', requireAdmin(3), async (req, res) => {
    const { jobId } = req.body;

    if (!jobId) return res.status(400).json({ error: 'Job ID is required' });

    try {
        const click = await recordInvoiceClick(db, jobId);
        if (!click) return res.status(404).json({ error: 'Job not found' });

        // Link a job that is in no period yet to the period holding its invoice date
        try {
            const [[job]] = await db.execute(`SELECT invoice_date FROM job WHERE id = ?`, [jobId]);
            const periodId = job.invoice_date ? await periodIdForDate(db, job.invoice_date) : null;
            if (periodId !== null) {
                const [linked] = await db.execute(`SELECT id FROM job_period WHERE job_id = ? LIMIT 1`, [jobId]);
                if (linked.length === 0) {
                    await db.execute(`INSERT INTO job_period (job_id, financial_period_id) VALUES (?, ?)`, [jobId, periodId]);
                }
            }
        } catch (periodError) {
            console.error('Warning: Failed to auto-assign job to financial period:', periodError);
            // Don't fail the invoice creation if period assignment fails
        }

        res.status(200).json({ message: 'Invoice updated and invoice number incremented successfully' });
    } catch (e) {
        if (isDuplicateInvoice(e)) return res.status(409).json({ error: 'Invoice number was just taken by another job; try again' });
        console.error(e);
        res.status(500).json({ error: 'Failed to update invoice and increment invoice number' });
    }
});

// POST domain.com/api/internal/job/calculatecost
// Calculate subtotal and total_cost (with tax) for a job from its parts and save the result. Affects: job table. Reads: job_part table.
router.post('/calculatecost', async (req, res) => {
    const { jobId } = req.body;

    if (!jobId) {
        return res.status(400).json({ error: 'Job ID is required' });
    }

    try {
        const totals = await withTransaction(db, async (conn) => {
            // The row lock comes first so an edit at the same time cannot leave a stale sum.
            await conn.execute('SELECT id FROM job WHERE id = ? FOR UPDATE', [jobId]);
            return recalcJobTotals(conn, jobId);
        });
        if (!totals) return res.status(404).json({ error: 'Job not found' });

        res.status(200).json({ message: 'Cost calculated successfully', subtotal: totals.subtotal, total_cost: totals.total_cost });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Failed to calculate cost' });
    }
});

module.exports = router;
