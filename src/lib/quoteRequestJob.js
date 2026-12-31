const { withTransaction, QuoteRequestError } = require('./quoteRequests');
const { insertQuoteJob } = require('./quoteJob');
const { findExactParts, pickJoinPart } = require('./partSearch');

const BAD_REQUEST = 400;
const CONFLICT = 409;
const UNAVAILABLE = 503;
const NOTE_MAX = 255;
const CLIENT_PORTAL_ADMIN_EMAIL = 'client-portal@leemac.invalid';

// Copies rows from quote_request_file into uploaded_files, skipping any file
// whose filename and size are already on the target part or job.
const copyFiles = (conn, targetColumn, fileFilter, params) => conn.execute(
    `INSERT INTO uploaded_files (filename, mimetype, size, content, ${targetColumn})
     SELECT f.filename, f.mimetype, f.size, f.content, ?
     FROM quote_request_file f
     WHERE ${fileFilter}
       AND NOT EXISTS (
           SELECT 1 FROM uploaded_files u
           WHERE u.${targetColumn} = ? AND u.filename = f.filename AND u.size = f.size
       )`,
    params
);

// A list line keeps its source part even if review edited the number: swap in
// the part's current number so insertQuoteJob finds it instead of creating one.
async function withSourcePartNumber(conn, line) {
    if (!line.source_part_id) return line;
    const [rows] = await conn.execute(`SELECT number FROM part WHERE id = ?`, [line.source_part_id]);
    if (!rows[0]) throw new QuoteRequestError('A listed part no longer exists.', CONFLICT);
    return { ...line, part_number: rows[0].number };
}

// A line without a source part joins the same part Check marks 'Will join', so
// INSERT IGNORE hits it instead of creating a near-duplicate. Similar parts don't count.
async function withJoinPartNumber(conn, line) {
    const joinPart = pickJoinPart(line.part_number, await findExactParts(conn, line.part_number));
    return joinPart ? { ...line, part_number: joinPart.number } : line;
}

function assertLineComplete(line) {
    const partNumber = line.part_number == null ? '' : String(line.part_number).trim();
    if (!partNumber || !Number.isInteger(line.quantity) || line.quantity < 1 || line.price == null) {
        throw new QuoteRequestError('Every line needs a part number, a quantity of at least 1 and a price.', BAD_REQUEST);
    }
}

// note.content holds NOTE_MAX chars: split at the last space that fits, or
// hard-split a word longer than that.
function splitNote(text) {
    const parts = [];
    let rest = text.trim();
    while (rest.length > NOTE_MAX) {
        const cut = rest.lastIndexOf(' ', NOTE_MAX);
        const end = cut > 0 ? cut : NOTE_MAX;
        parts.push(rest.slice(0, end).trim());
        rest = rest.slice(end).trim();
    }
    if (rest) parts.push(rest);
    return parts;
}

// The reviewer's choices by line id. A missing list means no choices.
function readChoices(choices, lines) {
    if (choices === undefined) return new Map();
    const lineIds = new Set(lines.map((line) => line.id));
    if (!Array.isArray(choices) || !choices.every((choice) => lineIds.has(choice?.id))) {
        throw new QuoteRequestError('Choices must be a list naming lines on this request.', BAD_REQUEST);
    }
    return new Map(choices.map((choice) => [choice.id, choice]));
}

// The request's note becomes the job's first shared client note(s).
async function insertRequestNotes(conn, request, jobId) {
    const parts = request.note ? splitNote(request.note) : [];
    if (parts.length === 0) return;
    const [admins] = await conn.execute('SELECT id FROM admin WHERE email = ?', [CLIENT_PORTAL_ADMIN_EMAIL]);
    if (admins.length === 0) throw new QuoteRequestError('Client note author missing; apply migration 009', UNAVAILABLE);
    for (const content of parts) {
        await conn.execute(
            `INSERT INTO note (content, userid, jobid, company_id, client_id, client_name, shared)
             VALUES (?, ?, ?, ?, ?, ?, 1)`,
            [content, admins[0].id, jobId, request.company_id, Number(request.client_id), request.client_name]
        );
    }
}

// Turns a reviewed request into a numbered job. Returns null when the request
// is missing or still a draft.
function createJobFromRequest(db, id, choices) {
    return withTransaction(db, async (conn) => {
        const [requests] = await conn.execute(
            `SELECT id, company_id, client_id, client_name, note, status FROM quote_request WHERE id = ? FOR UPDATE`,
            [id]
        );
        const request = requests[0];
        if (!request || request.status === 'draft') return null;
        if (request.status === 'job_created') throw new QuoteRequestError('This request already has a job.', CONFLICT);

        const [lines] = await conn.execute(
            `SELECT id, part_number, description, rev, material, finish, quantity, price, source_part_id
             FROM quote_request_line WHERE request_id = ? ORDER BY position`,
            [id]
        );
        lines.forEach(assertLineComplete);

        const chosen = readChoices(choices, lines);
        const [fileRows] = await conn.execute(`SELECT line_id FROM quote_request_file WHERE request_id = ?`, [id]);
        const lineIdsWithFiles = new Set(fileRows.map((file) => file.line_id));

        const jobLines = [];
        for (const line of lines) {
            const choice = chosen.get(line.id);
            const usesSourcePart = line.source_part_id && choice?.use_new_number !== true;
            const numbered = usesSourcePart ? await withSourcePartNumber(conn, line) : await withJoinPartNumber(conn, line);
            jobLines.push({
                ...numbered,
                line_id: line.id,
                join_existing: choice?.join_existing,
                attaches_files: lineIdsWithFiles.has(line.id),
            });
        }

        const job = await insertQuoteJob(conn, {
            company_id: request.company_id,
            attention: request.client_name,
            parts: jobLines,
        });
        await insertRequestNotes(conn, request, job.id);

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const partId = job.part_ids[i];
            await conn.execute(`UPDATE quote_request_line SET part_id = ? WHERE id = ?`, [partId, line.id]);
            await copyFiles(conn, 'part_id', 'f.line_id = ?', [partId, line.id, partId]);
        }
        await copyFiles(conn, 'job_id', 'f.request_id = ? AND f.line_id IS NULL', [job.id, id, job.id]);

        await conn.execute(
            `UPDATE quote_request SET status = 'job_created', job_id = ?, reviewed_at = NOW(), updated_at = NOW() WHERE id = ?`,
            [job.id, id]
        );
        return { id: job.id, job_number: job.job_number };
    });
}

module.exports = { createJobFromRequest };
