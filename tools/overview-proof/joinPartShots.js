const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// IDEA-0071 headless shots of the "belongs to another company" warning on the request page and the Add Part form.
// SHOTS_DIR overrides where the PNGs go.
const VIEWPORTS = [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }];
const shotsDir = () => process.env.SHOTS_DIR || path.join(os.tmpdir(), 'idea-0071-shots');
const SETTLE_MS = 200;
const LOAD_TIMEOUT_MS = 10000;
const SLACK_PX = 1;
const MAX_GROW_TRIES = 4;
// .jp-modal-box is capped at 80vh, so the viewport must be this much taller than the form to show all of it.
const MODAL_HEIGHT_RATIO = 0.8;
const REQUEST_ID = 7;
const JOB_ID = 100;
const WARNING = '.join-warning';
const MODAL = '.jp-modal-box';
const NEW_PART_NUMBER = 'NW-4410-R2';

const COMPANY_A = 'Northwind Machining';
const COMPANY_B = 'Bluepeak Robotics';

const line = (id, partNumber, description, quantity, price) => ({
  id, part_number: partNumber, description, rev: 'B', material: '6061-T6', finish: 'Black anodize', quantity, price,
  source_part_id: null, source_part_number: null, bourne_suggestion: null, files: [], part_files: [],
});
const LINES = [
  line(31, 'NW-4410', 'Bearing housing', 4, '82.50'),
  line(32, 'CP-2207', 'Cover plate', 10, '18.75'),
  line(33, 'BP-0093', 'Sensor bracket', 25, '12.00'),
];
const REVIEW = {
  id: REQUEST_ID, name: 'Spring order', status: 'in_review', company_id: 5, company_name: 'Acme', client_name: 'Pat Example',
  submitted_at: '2026-11-03T17:00:00.000Z', need_by: '2026-12-01T00:00:00.000Z', note: 'Same finish as last time.',
  lines: LINES, files: [],
};

const refusedBody = (lines) => ({
  error: `${lines.map((l) => `Part ${l.part_number} belongs to ${l.companies.join(' and ')}.`).join(' ')} Use a different number or join anyway.`,
  code: 'part_belongs_to_other_company',
  lines,
});
const REQUEST_REFUSAL = refusedBody([
  { index: 0, line_id: 31, part_number: 'NW-4410', part_id: 18, companies: [COMPANY_A] },
  { index: 2, line_id: 33, part_number: 'BP-0093', part_id: 40, companies: [COMPANY_B] },
]);
const PART_REFUSAL = refusedBody([{ index: 0, part_number: 'NW-4410', part_id: 18, companies: [COMPANY_A] }]);

const TYPED = [
  ['input[placeholder="Part Number"]', 'NW-4410'],
  ['textarea[placeholder="Description"]', 'Bearing housing'],
  ['textarea[placeholder="Details"]', 'Ream bore to 12.00 mm'],
  ['input[placeholder="Revision"]', 'B'],
  ['input[placeholder="Material"]', '6061-T6'],
  ['input[placeholder="Finish"]', 'Black anodize'],
  ['input[placeholder="Stock Size"]', '2in round bar'],
  ['input[placeholder="Unit Price"]', '82.5'],
  ['input[placeholder="Quantity"]', '4'],
];

// Runs in the page before the app: answers the calls this tool has no fixtures for.
function answerInPage({ review, requestRefusal, partRefusal }) {
  const realFetch = window.fetch;
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, init) => {
    const { pathname } = new URL(String(url), window.location.href);
    const method = init?.method || 'GET';
    const reviewPath = `/internal/quote-requests/${review.id}`;
    if (method === 'GET' && pathname.endsWith('/internal/quote-requests')) {
      return reply([{ ...review, line_count: review.lines.length, job_number: null }]);
    }
    if (pathname.endsWith(reviewPath)) return reply(review);
    if (method === 'POST' && pathname.endsWith(`${reviewPath}/job`)) return reply(requestRefusal, 409);
    if (method === 'POST' && pathname.endsWith('/internal/part/newpart')) return reply({ id: 18, existing: true });
    if (method === 'POST' && pathname.endsWith('/internal/job/jobpartjoin')) return reply(partRefusal, 409);
    return realFetch(url, init);
  };
}

const settle = (page) => page.evaluate((ms) => new Promise((r) => { setTimeout(r, ms); }), SETTLE_MS);
const countIs = (page, selector, count) => page.waitForFunction(
  (sel, n) => document.querySelectorAll(sel).length === n, { timeout: LOAD_TIMEOUT_MS }, selector, count,
);
const textShows = (page, text) => page.waitForFunction(
  (wanted) => document.body.innerText.includes(wanted), { timeout: LOAD_TIMEOUT_MS }, text,
);

async function clickButton(page, scope, label) {
  const button = await page.waitForSelector(`${scope} ::-p-xpath(.//button[normalize-space()="${label}"])`, { timeout: LOAD_TIMEOUT_MS });
  await button.click();
}

async function openAt({ openPage }, viewport, route, readySelector) {
  // A static file loads first, so that the fetch wrapper is in place before the app starts.
  const page = await openPage({ width: viewport.width, height: viewport.height }, '/favicon.png');
  await page.evaluateOnNewDocument(answerInPage, { review: REVIEW, requestRefusal: REQUEST_REFUSAL, partRefusal: PART_REFUSAL });
  await page.goto(`${new URL(page.url()).origin}${route}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector(readySelector, { timeout: LOAD_TIMEOUT_MS });
  return page;
}

// A full-page shot keeps the tab bar and fixed overlays at the viewport's edges, so grow the viewport to the content.
async function growToContent(page, viewport) {
  for (let i = 0; i < MAX_GROW_TRIES; i += 1) {
    await settle(page);
    const height = await page.evaluate((sel, ratio) => {
      const modal = document.querySelector(sel);
      return Math.max(document.scrollingElement.scrollHeight, modal ? Math.ceil((modal.scrollHeight + 2) / ratio) : 0);
    }, MODAL, MODAL_HEIGHT_RATIO);
    if (height <= page.viewport().height) return;
    await page.setViewport({ width: viewport.width, height });
  }
}

async function shoot({ check }, page, viewport, state) {
  await growToContent(page, viewport);
  const overflows = await page.evaluate((width, slack) => {
    const wholePage = document.scrollingElement.scrollWidth > width + slack ? ['page'] : [];
    const boxes = [...document.querySelectorAll('.admin-main, .jp-modal-box, .jp-modal-box .container > div, .join-warning')]
      .filter((el) => el.scrollWidth > el.clientWidth + slack || el.getBoundingClientRect().right > width + slack)
      .map((el) => el.className || el.innerText.split('\n')[0]);
    return [...wholePage, ...boxes];
  }, viewport.width, SLACK_PX);
  check(`${state} fits the viewport width at ${viewport.width}px`, overflows.length === 0, overflows.join(', '));
  await page.screenshot({ path: path.join(shotsDir(), `${state}-${viewport.name}-${viewport.width}.png`), fullPage: true });
}

// Per request line: its number, the warning's text and which choice is pressed.
const readLines = (page) => page.$$eval('.review-line', (rows) => rows.map((row) => ({
  number: row.querySelector('input[id$="-part_number"]').value,
  warning: row.querySelector('.join-warning span')?.textContent ?? null,
  buttons: [...row.querySelectorAll('.join-warning button')].map((b) => `${b.textContent}:${b.getAttribute('aria-pressed')}`),
})));

const belongsTo = (company) => `This part number belongs to ${company}. If you join it, both clients can see its drawings.`;
const UNCHOSEN = ['Use a new number:false', 'Join anyway:false'];

async function openRefusedRequest(context, viewport) {
  const page = await openAt(context, viewport, `/quote-request/${REQUEST_ID}`, '.review-line');
  await clickButton(page, '.requests', 'Create job');
  await countIs(page, WARNING, REQUEST_REFUSAL.lines.length);
  await textShows(page, REQUEST_REFUSAL.error);
  return page;
}

async function requestRefused(context, viewport) {
  const page = await openRefusedRequest(context, viewport);
  const rows = await readLines(page);
  const wanted = [[belongsTo(COMPANY_A), UNCHOSEN], [null, []], [belongsTo(COMPANY_B), UNCHOSEN]];
  context.check(
    `request-refused warns two of three lines with their company and both choices at ${viewport.width}px`,
    JSON.stringify(rows.map((r) => [r.warning, r.buttons])) === JSON.stringify(wanted), JSON.stringify(rows),
  );
  await shoot(context, page, viewport, 'request-refused');
  await page.close();
}

async function requestChosen(context, viewport) {
  const page = await openRefusedRequest(context, viewport);
  await clickButton(page, '.review-line:nth-child(1)', 'Use a new number');
  // The click focuses the number box, so selecting and typing replaces what was there.
  await page.evaluate(() => document.activeElement.select());
  await page.keyboard.type(NEW_PART_NUMBER);
  await clickButton(page, '.review-line:nth-child(3)', 'Join anyway');
  await countIs(page, WARNING, 1);
  const rows = await readLines(page);
  context.check(
    `request-chosen shows one new number and one join anyway at ${viewport.width}px`,
    rows[0].number === NEW_PART_NUMBER && rows[0].warning === null
      && rows[2].number === 'BP-0093' && rows[2].buttons.join() === 'Use a new number:false,Join anyway:true',
    JSON.stringify(rows),
  );
  await shoot(context, page, viewport, 'request-chosen');
  await page.close();
}

async function addPartRefused(context, viewport) {
  const page = await openAt(context, viewport, `/job/${JOB_ID}`, '.jp-tools button');
  await clickButton(page, '.jp-tools', '+ Add part');
  for (const [selector, value] of TYPED) {
    await page.waitForSelector(`${MODAL} ${selector}`, { timeout: LOAD_TIMEOUT_MS });
    await page.click(`${MODAL} ${selector}`);
    await page.$eval(`${MODAL} ${selector}`, (el) => el.select());
    await page.keyboard.type(value);
  }
  await clickButton(page, `${MODAL} form`, 'Add Part');
  await countIs(page, WARNING, 1);
  const kept = await Promise.all(TYPED.map(([selector]) => page.$eval(`${MODAL} ${selector}`, (el) => el.value)));
  context.check(
    `add-part-refused keeps the typed values at ${viewport.width}px`,
    JSON.stringify(kept) === JSON.stringify(TYPED.map(([, value]) => value)), kept.join(' | '),
  );
  const warning = await page.$eval(WARNING, (el) => el.innerText);
  context.check(
    `add-part-refused shows the warning with both choices at ${viewport.width}px`,
    [belongsTo(COMPANY_A), 'Use a new number', 'Join anyway'].every((text) => warning.includes(text)), warning,
  );
  await shoot(context, page, viewport, 'add-part-refused');
  await page.close();
}

const STATES = [
  ['request-refused', requestRefused],
  ['request-chosen', requestChosen],
  ['add-part-refused', addPartRefused],
];

const SUITES = {
  async 'join-part-shots'(context) {
    fs.mkdirSync(shotsDir(), { recursive: true });
    for (const viewport of VIEWPORTS) {
      for (const [name, shootState] of STATES) {
        try {
          await shootState(context, viewport);
        } catch (e) {
          context.check(`${name} completes at ${viewport.width}px`, false, e.message);
        }
      }
    }
    console.log(`join part shots in ${shotsDir()}`);
  },
};

module.exports = { SUITES };
