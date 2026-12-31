const mime = require('mime');

const GENERIC_MIMETYPE = 'application/octet-stream';

// Browsers often send octet-stream for drawings; the part page only previews application/pdf.
function resolveMimetype(file) {
    if (file.mimetype && file.mimetype !== GENERIC_MIMETYPE) return file.mimetype;
    return mime.getType(file.originalname) || GENERIC_MIMETYPE;
}

// ownerColumn is a fixed column name from the callers below, never request input.
async function insertOwnedFiles(db, ownerColumn, ownerId, files) {
    const ids = [];
    for (const file of files) {
        const [result] = await db.execute(
            `INSERT INTO uploaded_files (filename, mimetype, size, content, ${ownerColumn}) VALUES (?, ?, ?, ?, ?)`,
            [file.originalname, resolveMimetype(file), file.size, file.buffer, ownerId]
        );
        ids.push(result.insertId);
    }
    return ids;
}

const insertPartFiles = (db, partId, files) => insertOwnedFiles(db, 'part_id', partId, files);
const insertNoteFiles = (db, noteId, files) => insertOwnedFiles(db, 'note_id', noteId, files);

module.exports = { insertPartFiles, insertNoteFiles };
