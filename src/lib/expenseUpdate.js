const { periodIdForDate } = require('./periodForDate');
const { withTransaction } = require('./quoteRequests');

// Updates an expense and moves its quarter link with its date. False when there is no such expense.
async function updateExpense(db, id, fields) {
    const { description, vendor, amount, expense_date, category, notes } = fields;
    return withTransaction(db, async (conn) => {
        const [rows] = await conn.execute(`SELECT expense_date FROM expense WHERE id = ? FOR UPDATE`, [id]);
        if (rows.length === 0) return false;

        await conn.execute(
            `UPDATE expense
             SET description = ?, vendor = ?, amount = ?, expense_date = ?, category = ?, notes = ?
             WHERE id = ?`,
            [description, vendor, amount, expense_date, category, notes, id]
        );

        const oldPeriodId = await periodIdForDate(conn, rows[0].expense_date);
        const newPeriodId = await periodIdForDate(conn, expense_date);
        if (oldPeriodId === newPeriodId) return true;

        let canLink = true;
        if (oldPeriodId !== null) {
            const [removed] = await conn.execute(
                `DELETE FROM expense_financial_period WHERE expense_id = ? AND financial_period_id = ?`,
                [id, oldPeriodId]
            );
            // No old link means someone unlinked it by hand, so don't link the new quarter either.
            canLink = removed.affectedRows > 0;
        }
        if (canLink && newPeriodId !== null) {
            await conn.execute(
                `INSERT IGNORE INTO expense_financial_period (expense_id, financial_period_id) VALUES (?, ?)`,
                [id, newPeriodId]
            );
        }
        return true;
    });
}

module.exports = { updateExpense };
