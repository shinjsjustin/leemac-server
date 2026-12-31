const { isChargeLine } = require('./chargeLines');

const CONFLICT = 409;
const CODE = 'part_belongs_to_other_company';

class PartOwnershipError extends Error {
    constructor(lines) {
        const owners = lines.map((l) => `Part ${l.part_number} belongs to ${l.companies.join(', ')}.`);
        const message = `${owners.join(' ')} Use a different number or join anyway.`;
        super(message);
        this.name = 'PartOwnershipError';
        this.status = CONFLICT;
        this.body = { error: message, code: CODE, lines };
    }
}

const isJoining = (line) => line.join_existing === true || line.join_existing === 'true';

// Locks the line's part row, creating the number first when it is new.
async function claimPart(conn, line) {
    let id = line.part_id;
    if (!id) {
        const [result] = await conn.execute(
            `INSERT IGNORE INTO part (number, description) VALUES (?, ?)`,
            [line.part_number, line.description ?? null]
        );
        if (result.affectedRows !== 0) return { id: result.insertId, created: true };
        const [rows] = await conn.execute(`SELECT id FROM part WHERE number = ? FOR UPDATE`, [line.part_number]);
        id = rows[0].id;
    }
    const [rows] = await conn.execute(`SELECT id, number, description FROM part WHERE id = ? FOR UPDATE`, [id]);
    return { id, number: line.part_number, ...rows[0], created: false };
}

// Locking reads: a plain read would miss a use committed while this transaction waited.
async function readUses(conn, partId) {
    const [jobs] = await conn.execute(
        `SELECT j.company_id, jp.details FROM job_part jp JOIN job j ON j.id = jp.job_id WHERE jp.part_id = ? FOR UPDATE`,
        [partId]
    );
    const [lists] = await conn.execute(
        `SELECT l.company_id FROM part_list_item i JOIN part_list l ON l.id = i.list_id WHERE i.part_id = ? FOR UPDATE`,
        [partId]
    );
    const [adders] = await conn.execute(
        `SELECT added_by_company_id AS company_id FROM admin_part_list_item WHERE part_id = ? FOR UPDATE`,
        [partId]
    );
    return { jobs, listed: [...lists, ...adders] };
}

async function isFeeOnly(conn, part, line, jobs, listed) {
    if (line.attaches_files || listed.length > 0) return false;
    const isFee = ({ details }) => isChargeLine({ details, part_description: part.description });
    if (![line, ...jobs].every(isFee)) return false;
    const [files] = await conn.execute(`SELECT id FROM uploaded_files WHERE part_id = ? LIMIT 1 FOR UPDATE`, [part.id]);
    return files.length === 0;
}

// Ids of the other companies this line would have to ask about.
async function otherCompanyIds(conn, companyId, part, line) {
    const { jobs, listed } = await readUses(conn, part.id);
    const isOther = (use) => use.company_id != null && Number(use.company_id) !== Number(companyId);
    const otherJobs = jobs.filter(isOther);
    const otherListed = listed.filter(isOther);
    const ids = [...new Set([...otherJobs, ...otherListed].map((use) => Number(use.company_id)))];
    if (ids.length === 0 || await isFeeOnly(conn, part, line, otherJobs, otherListed)) return [];
    return ids;
}

async function companyNames(conn, ids) {
    const [rows] = await conn.execute(
        `SELECT name FROM company WHERE id IN (${ids.map(() => '?').join(', ')})`,
        ids
    );
    return rows.map((row) => row.name).sort();
}

// Links each line to a part, creating numbers that are new, on the caller's open
// transaction. Throws once, for every line on another company's part without join_existing.
async function claimParts(conn, companyId, lines) {
    const parts = [];
    const refused = [];
    for (const [index, line] of lines.entries()) {
        const part = await claimPart(conn, line);
        parts.push(part);
        if (part.created || isJoining(line)) continue;
        const ids = await otherCompanyIds(conn, companyId, part, line);
        if (ids.length === 0) continue;
        refused.push({
            index,
            ...(line.line_id != null && { line_id: line.line_id }),
            part_number: part.number,
            part_id: part.id,
            companies: await companyNames(conn, ids),
        });
    }
    if (refused.length > 0) throw new PartOwnershipError(refused);

    for (const [index, part] of parts.entries()) {
        const { description } = lines[index];
        if (part.created || !String(description ?? '').trim()) continue;
        await conn.execute(
            `UPDATE part SET description = ? WHERE id = ? AND (description IS NULL OR TRIM(description) = '')`,
            [description, part.id]
        );
    }
    return parts.map(({ id, created }) => ({ part_id: id, created }));
}

module.exports = { claimParts, PartOwnershipError };
