const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 100;
const LIST_FILTERS = [['inList', 'IN'], ['notInList', 'NOT IN']];
// Smallest accepted value of each integer param.
const INTEGER_PARAMS = { limit: 1, offset: 0, beforeId: 1, inList: 1, notInList: 1 };

// limit and offset are interpolated into the SQL, so only safe whole numbers get through.
function isBadInteger(value, min) {
    if (value === undefined) return false;
    return typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min;
}

// '!' escapes on both MySQL and sqlite, where a backslash would be read differently.
const containsPattern = (text) => `%${String(text).replace(/[!%_]/g, '!$&')}%`;

// Metadata only (never content); rows arrive newest first, so the first per part is the latest.
async function withDrawings(db, parts) {
    if (parts.length === 0) return [];

    const [files] = await db.execute(
        `SELECT id, filename, mimetype, part_id
         FROM uploaded_files
         WHERE part_id IN (${parts.map(() => '?').join(', ')})
           AND job_id IS NULL AND note_id IS NULL
           AND (mimetype = 'application/pdf' OR LOWER(filename) LIKE '%.pdf')
         ORDER BY uploaded_at DESC, id DESC`,
        parts.map((part) => part.id)
    );

    const drawingsByPart = new Map();
    for (const file of files) {
        drawingsByPart.set(file.part_id, [...(drawingsByPart.get(file.part_id) || []), file]);
    }

    return parts.map((part) => {
        const drawings = drawingsByPart.get(part.id) || [];
        const latest = drawings[0];
        return {
            ...part,
            drawing_count: drawings.length,
            latest_drawing: latest
                ? { id: latest.id, filename: latest.filename, mimetype: latest.mimetype }
                : null,
        };
    });
}

// Returns { error } for a bad param, otherwise the reply body.
async function listParts(db, query) {
    const badName = Object.keys(INTEGER_PARAMS).find((name) => isBadInteger(query[name], INTEGER_PARAMS[name]));
    if (badName) return { error: `Invalid ${badName}` };

    const { number, description } = query;
    const limit = Math.min(Number(query.limit ?? DEFAULT_LIMIT), MAX_LIMIT);
    const offset = Number(query.offset ?? 0);

    const conditions = [];
    const params = [];
    if (number) {
        conditions.push("number LIKE ? ESCAPE '!'");
        params.push(containsPattern(number));
    }
    if (description) {
        conditions.push("description LIKE ? ESCAPE '!'");
        params.push(containsPattern(description));
    }
    if (query.beforeId !== undefined) {
        conditions.push('id < ?');
        params.push(Number(query.beforeId));
    }
    for (const [name, operator] of LIST_FILTERS) {
        if (query[name] === undefined) continue;
        conditions.push(`id ${operator} (SELECT part_id FROM admin_part_list_item WHERE list_id = ?)`);
        params.push(Number(query[name]));
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total FROM part ${where}`, params);
    const [rows] = await db.execute(
        `SELECT id, number, description FROM part ${where} ORDER BY id DESC LIMIT ${limit} OFFSET ${offset}`,
        params
    );

    return {
        parts: await withDrawings(db, rows),
        pagination: { total, limit, offset, hasMore: offset + limit < total },
    };
}

module.exports = { listParts };
