const test = require('node:test');
const assert = require('node:assert/strict');
const { makeShopDb } = require('../helpers/shopSqliteDb');
const { ownsJob, ownsPart, isChargeOnlyPart } = require('../../src/lib/clientPortal');

// Company 1: part 1 is real work, part 2 is only a fee line, part 3 has both. Company 2 owns job 2 and part 4.
// Part 5 is a fee line for company 1 and real work for company 2.
function seed() {
    const db = makeShopDb();
    db.sqlite.exec(`
        INSERT INTO company (id, name) VALUES (1, 'Acme'), (2, 'Zeta');
        INSERT INTO job (id, job_number, company_id) VALUES (1, 'J-1', 1), (2, 'J-2', 2);
        INSERT INTO part (id, number, description) VALUES
            (1, 'P-1', 'Bracket'), (2, 'P-2', 'Setup fee'), (3, 'P-3', 'Plate'), (4, 'P-4', 'Gear'), (5, 'P-5', 'Pin');
        INSERT INTO job_part (job_id, part_id, details) VALUES
            (1, 1, '*AL6061'), (1, 2, '*Fee'), (1, 3, '*Fee'), (1, 3, '*AL6061'), (2, 4, '*Steel'),
            (1, 5, '*Fee'), (2, 5, '*Steel');
    `);
    return db;
}

for (const [label, companyId, jobId, expected] of [
    ['its own job', 1, 1, true],
    ["another company's job", 1, 2, false],
    ['a missing job', 1, 99, false],
]) {
    test(`ownsJob is ${expected} for ${label}`, async () => {
        assert.equal(await ownsJob(seed(), companyId, jobId), expected);
    });
}

for (const [label, partId, expected] of [
    ['a part on its own job', 1, true],
    ['a fee-only part', 2, false],
    ['a part with a fee line and a real line', 3, true],
    ["another company's part", 4, false],
    ['a part that is only a fee line here but real work elsewhere', 5, false],
    ['a missing part', 99, false],
]) {
    test(`ownsPart is ${expected} for ${label}`, async () => {
        assert.equal(await ownsPart(seed(), 1, partId), expected);
    });
}

for (const [label, companyId, partId, expected] of [
    ['only charge lines', 1, 2, true],
    ['a real line beside a charge line', 1, 3, false],
    ['only real lines', 1, 1, false],
    ['no lines for the company', 1, 4, false],
    ["charge lines, ignoring another company's real line", 1, 5, true],
    ["a real line, ignoring another company's charge line", 2, 5, false],
]) {
    test(`isChargeOnlyPart is ${expected} with ${label}`, async () => {
        assert.equal(await isChargeOnlyPart(seed(), companyId, partId), expected);
    });
}
