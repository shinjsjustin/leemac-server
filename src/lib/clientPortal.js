const { isChargeLine } = require('./chargeLines');

async function exists(db, sql, params) {
    const [rows] = await db.execute(sql, params);
    return rows.length > 0;
}

const ownsJob = (db, companyId, jobId) =>
    exists(db, 'SELECT job.id FROM job WHERE job.id = ? AND job.company_id = ? LIMIT 1', [jobId, companyId]);

// Fee-only parts are hidden from clients everywhere: a part whose every line for the company is a charge line.
async function isChargeOnlyPart(db, companyId, partId) {
    const [rows] = await db.execute(
        `SELECT jp.details, p.description AS part_description
         FROM job_part jp
         JOIN job j ON jp.job_id = j.id
         JOIN part p ON jp.part_id = p.id
         WHERE jp.part_id = ? AND j.company_id = ?`,
        [partId, companyId]
    );
    return rows.length > 0 && rows.every(isChargeLine);
}

async function ownsPart(db, companyId, partId) {
    const owned = await exists(
        db,
        `SELECT jp.part_id FROM job_part jp
         JOIN job j ON jp.job_id = j.id
         WHERE jp.part_id = ? AND j.company_id = ? LIMIT 1`,
        [partId, companyId]
    );
    return owned && !(await isChargeOnlyPart(db, companyId, partId));
}

module.exports = { ownsJob, ownsPart, isChargeOnlyPart };
