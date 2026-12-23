const { clientReply } = require('./clientFixtures');

const STATUSES = [
  'running_machine_a', 'running_machine_d', 'running_manual', 'checking_stock', 'waiting_material',
  'programming', 'setup', 'at_subvendor', 'waiting_finish', 'deburr_clean', 'qa', 'packing',
];
const JOB_COUNT = 5;
const PARTS_PER_JOB = 6;
const COMPANIES = ['Acme', 'Beta Tools', 'Cobalt', 'Delta Aero', 'Echo Medical'];
const CONTACTS = ['Kim', 'Lee'];

function buildPart(jobIndex, partIndex) {
  const n = jobIndex * PARTS_PER_JOB + partIndex;
  return {
    job_part_id: 1000 + n,
    part_id: 500 + n,
    number: `HSX${jobIndex}-${String(870 + partIndex).padStart(4, '0')}`,
    rev: 'C',
    description: 'Bracket, mounting',
    material: '6061-T6',
    finish: 'Anodize',
    quantity: 10 + n,
    price: 12.5 + n,
    status: STATUSES[n % STATUSES.length],
    urgent: n % 7 === 0,
    waiting: n % 5 === 0,
    since: '2026-11-04T14:30:00Z',
    paired: false,
    notes: [],
    attention: CONTACTS[jobIndex % CONTACTS.length],
  };
}

function overviewData() {
  const jobs = Array.from({ length: JOB_COUNT }, (_, j) => ({
    id: 100 + j,
    job_number: String(13800 + j),
    company_name: COMPANIES[j],
    attention: CONTACTS[j % CONTACTS.length],
    po_number: `PO${j}`,
    invoice_number: null,
    parts: Array.from({ length: PARTS_PER_JOB }, (__, p) => buildPart(j, p)),
  }));
  const total = jobs.reduce((sum, job) => sum + job.parts.length, 0);
  return {
    headline: { active_parts: total, open_value: 25000, due_soon: 3, overdue: 1, invoices_waiting: { count: 2, total: 900 } },
    contacts: CONTACTS.map((attention) => ({ attention, count: total / CONTACTS.length })),
    jobs,
  };
}

const FIRST_FIXTURE_PART_ID = 9000;
const LONG_UNBROKEN = 'ANODIZE-TYPE-II-CLASS-2-BLACK-PER-MIL-A-8625-WITH-SEALED-DICHROMATE-AND-LOT-TRACEABILITY-0123456789';
const LONG_SUBJECT = 'Re: Revised drawings and updated purchase order for the machined bracket assemblies, please confirm lead time and finish before Friday';
const A_FEW_FILES = [];

// A one-page PDF whose xref offsets are computed so any reader accepts it.
function tinyPdf(drawing = '') {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200]${drawing && ' /Contents 4 0 R'} >>`,
  ];
  if (drawing) objects.push(`<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`);
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xrefAt = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(out).toString('base64');
}

function fixtureBlob(params) {
  if (Number(params.get('partID')) < FIRST_FIXTURE_PART_ID) return [];
  return [{ id: 7001, filename: 'bracket.pdf', mimetype: 'application/pdf', content: tinyPdf() }];
}

// Job 101 has no total yet, so its net row shows a dash.
const NO_TOTAL_JOB_ID = 101;
const jobSummary = (params) => ({
  job: {
    id: Number(params.get('id')), job_number: '13800', company_name: 'Acme', attention: 'Kim', po_number: 'PO0', po_date: '2026-10-01',
    due_date: '2026-11-20', created_at: '2026-10-01T00:00:00Z', invoice_number: null, invoice_date: null,
    tax: 0, tax_code: null, tax_percent: 0, subtotal: 1200,
    total_cost: Number(params.get('id')) === NO_TOTAL_JOB_ID ? '' : 1200,
  },
  parts: [0, 1, 2].map((i) => ({
    id: FIRST_FIXTURE_PART_ID + i,
    job_part_id: 3000 + i,
    number: `HSX-BRACKET-${9000 + i}`,
    description: 'Mounting bracket, machined from bar stock',
    rev: 'C',
    details: LONG_UNBROKEN,
    material: LONG_UNBROKEN,
    finish: LONG_UNBROKEN,
    stock_size: LONG_UNBROKEN,
    price: 12.5 + i,
    quantity: 10,
    note: LONG_UNBROKEN,
  })),
});

const jobStages = () => ({ stages: [3000, 3001, 3002].map((id) => ({ job_part_id: id, starred: id !== 3002, status: 'setup' })) });

const emails = () => ({
  emails: [1, 2].map((id) => ({
    id, message_id: `<msg-${id}@example.com>`, subject: `${LONG_SUBJECT} (${id})`, from: 'buyer@example.com', date: '2026-11-03',
  })),
});

const partLists = () => [
  { id: 1, name: 'Brackets', part_ids: [9000, 9001], owner: 'proof' },
  { id: 2, name: 'Spares', part_ids: [9002], owner: 'proof' },
];

// IDEA-0068 card shots: ten parts in pages of eight, off until asked so other suites keep their three.
const PART_CARD_PAGE = 8;
const BRACKET = 'Mounting bracket, machined from bar stock';
const PART_CARDS = [
  { id: 9009 }, { id: 9008, hasNoDrawing: true }, { id: 9007 }, { id: 9006 },
  { id: 9005, number: `HSX-BRACKET-9005-${LONG_UNBROKEN}`, description: `${LONG_SUBJECT} ${LONG_UNBROKEN}` },
  { id: 9004, number: 'HSX-PLATE-9004', description: 'Base plate' },
  { id: 9003, number: 'HSX-PLATE-9003', description: 'Cover plate' },
  { id: 9002, number: 'HSX-PLATE-9002', description: 'Adapter plate' },
  { id: 9001 }, { id: 9000 },
].map(({ id, number = `HSX-BRACKET-${id}`, description = BRACKET, hasNoDrawing }) => ({
  id,
  number,
  description,
  latest_drawing: hasNoDrawing ? null : { id: id - 2000, filename: `${id}.pdf`, mimetype: 'application/pdf' },
  drawing_count: hasNoDrawing ? 0 : 1,
}));
// A framed plate with two diagonals, so a rendered tile is visibly a drawing.
const cardDrawing = () => tinyPdf('3 w 20 40 160 120 re S 20 40 m 180 160 l S 20 160 m 180 40 l S');

let hasPartCards = false;
const includePartCards = () => { hasPartCards = true; };
const contains = (text, typed) => !typed || text.toLowerCase().includes(typed.toLowerCase());

const PARTS_PAGE_LIMIT = 40;
const partRows = (params) => {
  const listMembers = (name) => partLists().find((list) => list.id === Number(params.get(name)))?.part_ids ?? [];
  const all = hasPartCards ? PART_CARDS : [0, 1, 2].map((i) => ({
    id: FIRST_FIXTURE_PART_ID + i,
    number: `HSX-BRACKET-${9000 + i}`,
    description: 'Mounting bracket, machined from bar stock',
    latest_drawing: null,
    drawing_count: 0,
  }));
  const matches = all
    .filter((part) => !params.has('inList') || listMembers('inList').includes(part.id))
    .filter((part) => !params.has('notInList') || !listMembers('notInList').includes(part.id))
    .filter((part) => !hasPartCards || (contains(part.number, params.get('number')) && contains(part.description, params.get('description'))));
  const older = matches.filter((part) => !params.has('beforeId') || part.id < Number(params.get('beforeId')));
  const parts = hasPartCards ? older.slice(0, PART_CARD_PAGE) : older;
  return { parts, pagination: { total: matches.length, limit: PARTS_PAGE_LIMIT, offset: 0, hasMore: parts.length < older.length } };
};

const STAGE = {
  machining: { key: 'machining', label: 'Machining' },
  inspection: { key: 'inspection', label: 'Inspection' },
  packing: { key: 'packing', label: 'Packing' },
};
const boardRow = (id, stage, dates) => ({
  id, job_number: String(13700 + id), company_name: COMPANIES[id - 100], stage, part_count: PARTS_PER_JOB, own: true, ...dates,
});

// The last overview job is undated and sits furthest down the list, so jumping to it must scroll.
const schedule = () => ({
  window: { start: '2026-11-02', end: '2026-11-29' },
  board: [
    boardRow(100, STAGE.machining, { created_at: '2026-10-28', due_date: '2026-11-10' }),
    boardRow(101, STAGE.machining, { created_at: '2026-11-03', due_date: '2026-11-18' }),
    boardRow(102, STAGE.inspection, { created_at: '2026-11-01', due_date: '2026-11-06' }),
    boardRow(103, STAGE.packing, { created_at: '2026-11-04', due_date: '2026-11-24' }),
  ],
  undated: [{ id: 104, job_number: '13804', company_name: COMPANIES[4], stage: STAGE.packing }],
});

const printable = (type, label, reason = null) => ({ type, label, file_id: reason ? null : 5, filename: `${type}.pdf`, reason });
const printables = () => ({
  documents: [
    printable('quote', 'Quote'),
    printable('order', 'Order', 'Not made yet'),
    printable('invoice', 'Invoice', 'Click Update invoice first'),
    printable('packing', 'Packing list', 'Click Update invoice first'),
    printable('shipping', 'Shipping label', 'Click Update invoice first'),
  ],
  drawings: 6,
});

// The six bill-to values migration 030 sets for WD Media, Inc.
const WD_BILL_TO = {
  companyName: 'WD Media, Inc',
  columns: {
    bill_to_name: 'Western Digital Technologies, Inc.',
    bill_to_line1: 'c/o Accounts Payable - Shared Service Center',
    bill_to_line2: '109 Technology Avenue, Laguna Technopark',
    bill_to_line3: 'Binan, Laguna 4024',
    bill_to_line4: 'Philippines',
    bill_to_line5: 'AP.US@wdc.com',
  },
};

// Deliberately out of A-Z order so the invite form's sorted select is visible.
const inviteCompanies = () => [
  { id: 12, name: 'Zenith Aerospace' }, { id: 7, name: 'Acme' }, { id: 31, name: 'Cobalt Industries' },
  { id: 4, name: 'Beta Tools' }, { id: 18, name: 'Acme Fasteners' },
];

// Other suites check the exact company list, so WD Media, Inc joins it only after the bill-to shots ask for it.
let includesWd = false;
const includeWdCompany = () => { includesWd = true; };
const companyList = () => (includesWd ? [...inviteCompanies(), { id: 40, name: WD_BILL_TO.companyName, ...WD_BILL_TO.columns }] : inviteCompanies());

const jobExpenses = () => [
  { id: 1, expense_date: '2026-10-05T00:00:00.000Z', vendor: 'McMaster-Carr', category: 'Tooling', amount: '342.50', notes: 'Carbide end mills', file_id: 77 },
  { id: 2, expense_date: '2026-10-12T00:00:00.000Z', vendor: 'Local supply', category: 'Shop supplies', amount: '88.00', notes: 'Coolant and gloves for the long run', file_id: null },
];

// Share link fixtures for the IDEA-0064 shots: job 100 and part 9000 have live links, job 101 has no saved quote.
const UNSAVED_QUOTE_JOB = '101';
const liveLink = () => ({
  id: 55, token: 'proof-token-0123456789abcdef', expires_at: '2026-12-15T00:00:00.000Z', open_count: 3, last_opened_at: '2026-11-10T00:00:00.000Z',
});
const shareLookup = (params) => (params.get('type') === 'quote' && params.get('target_id') === UNSAVED_QUOTE_JOB
  ? { link: null, ready: false }
  : { link: liveLink(), ready: true });
const shareCompanies = () => ({ companies: [{ id: 7, name: 'Acme' }, { id: 12, name: 'Zenith Aerospace' }] });

// Public share fixtures for the IDEA-0064 shots. The token travels in the request body, so the shots add it to the URL query.
const GONE_TOKEN = 'gone';
const SHARE_PATH = /^\/api\/share\//;
const sharedQuote = () => ({
  fields: {
    reference: 'Q-13800', dates: { created: '2026-11-03' }, leadtime: '4 weeks', tax: { flag: 'Y', amount: '0', percent: '8.5' },
  },
  parts: [
    { number: 'HSX-BRACKET-9000', rev: 'C', description: 'Mounting bracket', details: '6061-T6, black anodize', quantity: 25, price: 42.5 },
    { number: 'HSX-BRACKET-9001', rev: 'A', description: 'Cover plate', details: '', quantity: 10, price: 18.75 },
  ],
  saved_at: '2026-11-03T17:00:00.000Z',
  company_name: 'Acme',
});
const sharedQc = () => ({
  part: { number: 'HSX-BRACKET-9000', description: 'Mounting bracket, machined from bar stock' },
  markings: [
    { id: 1, file_id: 7001, page: 1, kind: 'point', x1: 0.3, y1: 0.35, note: 'Bore diameter checked at 12.00 mm', size: 28 },
    { id: 2, file_id: 7001, page: 1, kind: 'box', x1: 0.55, y1: 0.55, x2: 0.8, y2: 0.8, note: 'Anodize thickness verified' },
  ],
  photos: [
    { id: 11, marking_id: 1, value: '12.00 mm', caption: 'Bore gauge reading' },
    { id: 12, marking_id: 2, value: '0.0004 in', caption: 'Coating thickness' },
  ],
});
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mN8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
const sharedDrawing = () => ({ mimetype: 'application/pdf', content: tinyPdf() });
const sharedPhoto = () => ({ mimetype: 'image/png', content: PNG_BASE64 });

const sharing = () => ({ enabled: false, token: null, members: [], parts: [] });

// Finances fixtures for the IDEA-0061 shots: Q4 2026 with three paid and two waiting invoices.
const PERIODS = [
  { id: 7, year: 2026, quarter: 4, lable: 'Q4 2026' },
  { id: 6, year: 2026, quarter: 3, lable: 'Q3 2026' },
  { id: 5, year: 2026, quarter: 2, lable: 'Q2 2026' },
  { id: 4, year: 2026, quarter: 1, lable: 'Q1 2026' },
];
const PAID_DATES = ['2026-10-20T00:00:00.000Z', '2026-10-28T00:00:00.000Z', null];
const periodInvoice = (i) => {
  const isPaid = i >= 2;
  return {
    id: 100 + i,
    job_number: String(13800 + i),
    company_id: i + 1,
    company_name: COMPANIES[i],
    invoice_number: 4100 + i,
    invoice_date: `2026-10-0${i + 1}T00:00:00.000Z`,
    invoice_status: isPaid ? 'paid' : 'waiting',
    paid_date: isPaid ? PAID_DATES[i - 2] : null,
    attention: CONTACTS[i % CONTACTS.length],
    po_number: `PO${100 + i}`,
    total_cost: String(1300 + i),
  };
};
const periodInvoices = () => ({
  invoices: [0, 1, 2, 3, 4].map(periodInvoice),
  pagination: { total: 5, hasMore: false },
});
const periodExpenses = () => ({
  expenses: [
    { id: 1, expense_date: '2026-10-05T00:00:00.000Z', vendor: 'McMaster', description: 'Carbide end mills', amount: '342.50', file_id: null, jobs: [{ job_id: 100, job_number: '13800' }] },
    { id: 2, expense_date: '2026-10-12T00:00:00.000Z', vendor: null, description: 'Shop supplies', amount: '88.00', file_id: null, jobs: [] },
  ],
  pagination: { total: 2, hasMore: false },
});
const quarter = () => ({
  invoiced: { total: 6515, count: 5 },
  paid: { total: 3912, count: 3 },
  waiting: { total: 2603, count: 2, over_30: 1 },
  expenses: { total: 430.5, count: 2 },
  profit: 3481.5,
  months: [{ month: '2026-10', invoiced: 6515, expenses: 430.5 }, { month: '2026-11', invoiced: 0, expenses: 0 }],
});
const jobRows = () => ({
  jobs: [0, 1, 2, 3, 4].map((j) => ({
    id: 100 + j, job_number: String(13800 + j), company_name: COMPANIES[j], attention: CONTACTS[j % CONTACTS.length],
    created_at: '2026-10-01T15:00:00Z', po_number: `PO${j}`, po_date: '2026-10-01T15:00:00Z', invoice_number: 4100 + j,
  })),
  pagination: { total: 5, hasMore: false },
});

// The /finances routes need level 3; the shots turn this off to show what a level 1 admin gets.
let financesAllowed = true;
const allowFinances = (isAllowed) => { financesAllowed = isAllowed; };

// IDEA-0065 fixtures for the admin note screens: part messages, process steps, the job's notes and the Simple overview.
const PROCESS_STEPS = '1. Saw bar stock to length\n2. Mill both faces, hold 0.05 mm flatness\n3. Drill and ream the 12.00 mm bore\n4. Deburr, then anodize black';
const note = (fields) => ({ created_at: '2026-11-05T09:30:00.000Z', is_client: false, shared: false, files: [], ...fields });
const partNotes = () => [
  note({ id: 1, job_number: '13800', author: 'Justin', content: 'Hold the bore tolerance tight on this lot.' }),
  note({ id: 2, job_number: '13800', author: 'Justin', shared: true, content: 'Anodize colour confirmed against the last order.' }),
  note({ id: 3, job_number: null, author: 'Pat Example', is_client: true, shared: true, content: 'Please keep the same finish as before.' }),
];
const jobNotes = () => [
  note({ id: 11, author: 'Justin', content: 'Waiting on material from the supplier.' }),
  note({ id: 12, author: 'Justin', shared: true, content: 'Quote approved, start when ready.' }),
  note({ id: 13, author: 'Pat Example', is_client: true, shared: true, content: 'Can this ship before the 20th?' }),
  note({ id: 14, author: 'Justin', part_number: 'HSX-BRACKET-9000', content: 'Check the bore after anodize.' }),
];
const simpleOverview = () => ({
  page: 1,
  pages: 1,
  jobs: [{
    id: 100, job_number: '13800', company: 'Acme', attention: 'Kim', created_at: '2026-10-01T00:00:00Z', po_number: 'PO0',
    invoice_number: null, invoice_status: null, total: 1250, due_date: '2026-11-20',
    parts: [{
      part_id: 9000, number: 'HSX-BRACKET-9000', rev: 'C', description: 'Mounting bracket, machined from bar stock', details: '6061-T6, black anodize',
      quantity: 10, price: 125, line_total: 1250, drawing_file_id: null, star_status: 'setup', urgent: false, waiting: false,
      notes: [note({ author: 'Pat Example', is_client: true, shared: true, content: 'Please keep the same finish as before.' })],
    }],
    notes: [
      note({ author: 'Justin', shared: true, content: 'Quote approved, start when ready.' }),
      note({ author: 'Justin', content: 'Waiting on material from the supplier.' }),
    ],
  }],
});

const ROUTES = {
  'GET /api/internal/finances/overview': () => ({ periods: PERIODS }),
  'GET /api/internal/finances/currentfinancialperiod': () => ({ current_financial_period_id: 7 }),
  'GET /api/internal/finances/periods/7/invoices': periodInvoices,
  'GET /api/internal/finances/periods/7/expenses': periodExpenses,
  'GET /api/internal/finances/periods/7/quarter': quarter,
  'GET /api/internal/job/getjobs': jobRows,
  'GET /api/internal/job/getstarredjobsfull': () => [{ job_id: 101 }],
  'GET /api/internal/print/job': printables,
  'DELETE /api/internal/job/unstarjob': () => ({}),
  'GET /api/internal/job/overview': overviewData,
  'GET /api/internal/job/schedule': schedule,
  'GET /api/internal/badges': () => ({ active_parts: 3, new_requests: 0 }),
  'GET /api/internal/part/getblob': (params) => fixtureBlob(params),
  'GET /api/internal/job/jobsummary': jobSummary,
  'GET /api/internal/job/jobstages': jobStages,
  'GET /api/internal/job/checkjobstarred': () => ({ isStarred: false }),
  'GET /api/internal/job/files': () => A_FEW_FILES,
  'GET /api/internal/job/documents': () => ({}),
  'GET /api/internal/expenses/byjob/100': jobExpenses,
  'GET /api/internal/expenses/byjob/101': jobExpenses,
  'GET /api/internal/company/getcompanies': companyList,
  'GET /api/internal/notes/getnote': jobNotes,
  'GET /api/internal/notes/getblob': () => A_FEW_FILES,
  'GET /api/internal/notes/partnotes': partNotes,
  'GET /api/internal/simple/overview': simpleOverview,
  'GET /api/internal/emails': emails,
  'GET /api/internal/part/getpart': () => ({ number: 'HSX-BRACKET-9000', description: 'Mounting bracket, machined from bar stock', process_steps: PROCESS_STEPS }),
  'GET /api/internal/part/getjobs': () => A_FEW_FILES,
  'GET /api/internal/part/getparts': partRows,
  'GET /api/internal/qc/requests': () => [],
  'GET /api/internal/qc/parts/9000': () => ({ markings: [], pings: [], photos: [], jobs: [] }),
  'GET /api/internal/part/blob/download': () => ({}),
  'GET /api/internal/share-links': shareLookup,
  'GET /api/internal/share-links/companies': shareCompanies,
  'POST /api/internal/share-links': () => ({ link: liveLink() }),
  'POST /api/share/quote': sharedQuote,
  'POST /api/share/quote/pdf': sharedDrawing,
  'POST /api/share/qc': sharedQc,
  'POST /api/share/qc/drawing': sharedDrawing,
  'POST /api/share/qc/photo': sharedPhoto,
  'GET /api/internal/part-lists': partLists,
  'GET /api/internal/part-lists/1/sharing': sharing,
  'GET /api/internal/part-lists/2/sharing': sharing,
};

// Returns { status, body } for a stubbed call, or null when no fixture exists.
function replyFor(method, url) {
  const [path, query = ''] = url.split('?');
  if (!financesAllowed && path.startsWith('/api/internal/finances')) return { status: 403, body: { error: 'Insufficient access' } };
  if (SHARE_PATH.test(path) && new URLSearchParams(query).get('token') === GONE_TOKEN) return { status: 404, body: { error: 'Not found' } };
  const route = ROUTES[`${method} ${path}`];
  return route ? { status: 200, body: route(new URLSearchParams(query)) } : clientReply(method, url);
}

module.exports = { overviewData, replyFor, allowFinances, WD_BILL_TO, includeWdCompany, includePartCards, cardDrawing };
