const isBlank = (value) => String(value ?? '').trim() === '';

// Run on an open transaction, before job.company_id is updated: the old company is read from it.
// Unstamped notes are stamped with the old company so the new one does not see them.
async function moveJobCompany(conn, jobId, newCompanyId) {
    if (isBlank(newCompanyId)) return;

    const [jobs] = await conn.execute('SELECT company_id FROM job WHERE id = ? FOR UPDATE', [jobId]);
    if (!jobs.length) return;
    const oldCompanyId = jobs[0].company_id;
    if (Number(oldCompanyId) === Number(newCompanyId)) return;

    await conn.execute('UPDATE note SET company_id = ? WHERE jobid = ? AND company_id IS NULL', [oldCompanyId, jobId]);
    await conn.execute('UPDATE star_status_history SET company_id = ? WHERE job_id = ?', [newCompanyId, jobId]);
}

module.exports = { moveJobCompany };
