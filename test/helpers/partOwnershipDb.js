const { makeShopDb } = require('./shopSqliteDb');

// makeDb from test/job/partTotals.test.js, plus the part list tables and MySQL's
// unique, case-insensitive part.number.
function makePartOwnershipDb() {
    const shop = makeShopDb();
    shop.sqlite.exec(`
        DROP TABLE part;
        CREATE TABLE part (
            id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT COLLATE NOCASE UNIQUE,
            description TEXT, process_steps TEXT
        );
        CREATE TABLE part_list (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER, name TEXT);
        CREATE TABLE part_list_item (
            id INTEGER PRIMARY KEY AUTOINCREMENT, list_id INTEGER, part_id INTEGER, added_at TEXT
        );
        CREATE TABLE admin_part_list_item (
            id INTEGER PRIMARY KEY AUTOINCREMENT, list_id INTEGER, part_id INTEGER, added_at TEXT,
            added_by_company_id INTEGER
        );
        CREATE TABLE metadata (metakey TEXT PRIMARY KEY, metavalue TEXT);
        INSERT INTO metadata VALUES ('current_job_num', '"41"');
        INSERT INTO job (id, job_number, tax_percent, subtotal, total_cost) VALUES (1, '40', 10, 999, 999);
        INSERT INTO part (id, number) VALUES (1, 'A-1'), (2, 'A-2'), (3, 'A-3');
        INSERT INTO job_part (id, job_id, part_id, quantity, price) VALUES (11, 1, 1, 2, 10), (12, 1, 2, 1, 5);
    `);
    const translate = (execute) => (sql, params) => execute(sql.replace('INSERT IGNORE', 'INSERT OR IGNORE'), params);
    return {
        sqlite: shop.sqlite,
        execute: translate(shop.execute),
        async getConnection() {
            const conn = await shop.getConnection();
            return { ...conn, execute: translate(conn.execute) };
        },
    };
}

module.exports = { makePartOwnershipDb };
