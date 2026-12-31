const { DatabaseSync } = require('node:sqlite');

const SCHEMA = `
CREATE TABLE admin (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, email TEXT);
CREATE TABLE note (
  id INTEGER PRIMARY KEY AUTOINCREMENT, content TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new',
  userid INTEGER NOT NULL, jobid INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  part_id INTEGER, company_id INTEGER, client_id INTEGER, client_name TEXT,
  shared INTEGER NOT NULL DEFAULT 0, updated_at TEXT
);
CREATE TABLE company (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT);
CREATE TABLE job (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_number TEXT, company_id INTEGER, po_number TEXT,
  po_date TEXT, due_date TEXT, ship_date TEXT, invoice_number TEXT, invoice_date TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, attention TEXT,
  invoice_status TEXT DEFAULT 'waiting', total_cost REAL, subtotal REAL, tax REAL, tax_percent REAL,
  no_bid_at TEXT, no_bid_by INTEGER, paid_date TEXT, leadtime TEXT
);
CREATE TABLE part (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT, description TEXT, process_steps TEXT);
CREATE TABLE job_part (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_id INTEGER, part_id INTEGER, quantity INTEGER,
  price REAL, rev TEXT, details TEXT, note TEXT, material TEXT, finish TEXT, stock_size TEXT
);
CREATE TABLE stars (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_part_id INTEGER UNIQUE, attention TEXT,
  status TEXT DEFAULT 'open', nfc_tag_id TEXT UNIQUE,
  urgent INTEGER DEFAULT 0, waiting INTEGER DEFAULT 0
);
CREATE TABLE star_status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT, job_part_id INTEGER NOT NULL, job_id INTEGER NOT NULL,
  company_id INTEGER NOT NULL, from_status TEXT, to_status TEXT NOT NULL, source TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'status',
  changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE quote_request (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER, status TEXT);
CREATE TABLE uploaded_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT, part_id INTEGER, job_id INTEGER, note_id INTEGER,
  filename TEXT, mimetype TEXT, size INTEGER, uploaded_at TEXT DEFAULT CURRENT_TIMESTAMP, content BLOB
);
CREATE TABLE qc_marking (
  id INTEGER PRIMARY KEY AUTOINCREMENT, part_id INTEGER NOT NULL, file_id INTEGER NOT NULL,
  page INTEGER NOT NULL, company_id INTEGER, kind TEXT NOT NULL, x1 REAL NOT NULL, y1 REAL NOT NULL,
  x2 REAL, y2 REAL, size REAL, note TEXT, author_id TEXT NOT NULL, author_name TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE qc_photo (
  id INTEGER PRIMARY KEY AUTOINCREMENT, marking_id INTEGER NOT NULL, job_id INTEGER NOT NULL,
  position INTEGER NOT NULL, value TEXT, caption TEXT, mimetype TEXT NOT NULL, size INTEGER NOT NULL,
  content BLOB NOT NULL, uploaded_by_name TEXT NOT NULL, uploaded_at TEXT NOT NULL
);
CREATE TABLE qc_ping (
  id INTEGER PRIMARY KEY AUTOINCREMENT, part_id INTEGER NOT NULL, company_id INTEGER NOT NULL,
  pinged_by_name TEXT NOT NULL, pinged_at TEXT NOT NULL, ping_count INTEGER NOT NULL,
  dismissed_at TEXT, UNIQUE (part_id, company_id)
);
`;

// Real SQL on an in-memory sqlite, shaped like the mysql2 pool's execute().
function makeShopDb() {
    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(SCHEMA);
    async function execute(sql, params = []) {
        // sqlite has no row locks.
        const stmt = sqlite.prepare(sql.replace(/\s+FOR UPDATE\s*$/i, ''));
        if (/^\s*SELECT/i.test(sql)) return [stmt.all(...params).map((r) => ({ ...r }))];
        const r = stmt.run(...params);
        return [{ insertId: Number(r.lastInsertRowid), affectedRows: Number(r.changes) }];
    }
    return {
        sqlite,
        execute,
        async getConnection() {
            return {
                execute,
                beginTransaction: async () => sqlite.exec('BEGIN'),
                commit: async () => sqlite.exec('COMMIT'),
                rollback: async () => sqlite.exec('ROLLBACK'),
                release() {},
            };
        },
    };
}

module.exports = { makeShopDb };
