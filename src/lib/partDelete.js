const { withTransaction } = require('./quoteRequests');

const NOT_FOUND = 404;
const CONFLICT = 409;
const PART_LIST_TABLES = ['part_list_item', 'admin_part_list_item'];

class PartDeleteError extends Error {
    constructor(message, status) {
        super(message);
        this.name = 'PartDeleteError';
        this.status = status;
    }
}

const inUse = (reason) => new PartDeleteError(`This part is ${reason}, so it cannot be deleted.`, CONFLICT);

async function assertUnused(conn, partId) {
    const [jobs] = await conn.execute(
        `SELECT DISTINCT j.job_number FROM job_part jp JOIN job j ON j.id = jp.job_id
         WHERE jp.part_id = ? ORDER BY j.job_number`,
        [partId]
    );
    if (jobs.length > 0) throw inUse(`used on job ${jobs.map((job) => job.job_number).join(', ')}`);

    for (const table of PART_LIST_TABLES) {
        const [items] = await conn.execute(`SELECT part_id FROM ${table} WHERE part_id = ? LIMIT 1`, [partId]);
        if (items.length > 0) throw inUse('on a part list');
    }
}

async function deletePart(db, partId) {
    try {
        await withTransaction(db, async (conn) => {
            // The row lock holds off new references until the delete commits.
            const [rows] = await conn.execute('SELECT id FROM part WHERE id = ? FOR UPDATE', [partId]);
            if (rows.length === 0) throw new PartDeleteError('Part not found', NOT_FOUND);
            await assertUnused(conn, partId);
            await conn.execute('DELETE FROM uploaded_files WHERE part_id = ?', [partId]);
            await conn.execute('DELETE FROM part WHERE id = ?', [partId]);
        });
    } catch (err) {
        if (err.code === 'ER_ROW_IS_REFERENCED_2') throw inUse('still in use');
        throw err;
    }
}

module.exports = { deletePart, PartDeleteError };
