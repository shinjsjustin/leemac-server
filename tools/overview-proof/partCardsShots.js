const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { includePartCards, cardDrawing } = require('./fixtures');

// IDEA-0068 headless shots of the Parts card grid and the restored Jobs search. SHOTS_DIR overrides where the PNGs go.
const VIEWPORTS = [{ name: 'phone', width: 390, height: 844 }, { name: 'desktop', width: 1440, height: 900 }];
const shotsDir = () => process.env.SHOTS_DIR || path.join(os.tmpdir(), 'idea-0068-shots');
const SETTLE_MS = 200;
const LOAD_TIMEOUT_MS = 10000;
const SLACK_PX = 1;
const MAX_GROW_TRIES = 4;
const LOADING_FILE_ID = 7007;
const FAILED_FILE_ID = 7006;
const ALL_PARTS = 10;
const FIRST_PAGE_PARTS = 8;
const SKELETONS = 6;
const PLATE_PARTS = 3;
const NEWEST_FIRST = '9009,9008,9007,9006,9005,9004,9003,9002,9001,9000';
const REAL_CARD = '.part-card:not(.part-card--skeleton)';
const SKELETON_CARD = '.part-card--skeleton';
const MENU = '.part-lists-menu-panel';
const ADD_BUTTON = '.part-lists-confirm button';
const JOB_SEARCH = { attention: 'Kim', periodId: '6', from: '2026-07-01', to: '2026-09-30', sortBy: 'job_number', order: 'asc' };

const settle = (page) => page.evaluate((ms) => new Promise((r) => { setTimeout(r, ms); }), SETTLE_MS);

// Runs in the page before the app. The harness replies only in JSON, so drawings are answered here with
// real PDF bytes; one fails, one never answers, and the second parts page can be held and then failed.
function preparePartsPage({ pdf, loadingId, failedId, isSecondPageHeld }) {
  const realFetch = window.fetch;
  window.fetch = async (url, init) => {
    const { pathname, searchParams } = new URL(String(url), window.location.href);
    if (pathname.endsWith('/part/blob/download')) {
      const fileId = Number(searchParams.get('fileID'));
      if (fileId === loadingId) return new Promise(() => {});
      if (fileId === failedId) return new Response('', { status: 500 });
      const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
      return new Response(bytes, { headers: { 'Content-Type': 'application/pdf' } });
    }
    if (isSecondPageHeld && pathname.endsWith('/part/getparts') && searchParams.has('beforeId')) {
      return new Promise((resolve) => { window.failSecondPage = () => resolve(new Response('', { status: 500 })); });
    }
    return realFetch(url, init);
  };
}

const countIs = (page, selector, count) => page.waitForFunction(
  (sel, n) => document.querySelectorAll(sel).length === n, { timeout: LOAD_TIMEOUT_MS }, selector, count,
);
const textShows = (page, text) => page.waitForFunction(
  (wanted) => document.body.innerText.includes(wanted), { timeout: LOAD_TIMEOUT_MS }, text,
);

// Only the grid shot has a failing and a never-answering drawing: a hung fetch holds a render slot for good,
// so two of them (one before and one after a list change) would stall every other tile.
async function openParts({ openPage }, viewport, { isSecondPageHeld = false, hasBadTiles = false } = {}) {
  // A static file loads first, so that the fetch wrapper is in place before the app starts.
  const page = await openPage({ width: viewport.width, height: viewport.height }, '/favicon.png');
  await page.evaluateOnNewDocument(preparePartsPage, {
    pdf: cardDrawing(), loadingId: hasBadTiles ? LOADING_FILE_ID : null, failedId: hasBadTiles ? FAILED_FILE_ID : null, isSecondPageHeld,
  });
  await page.goto(`${new URL(page.url()).origin}/partlist`, { waitUntil: 'load' });
  await page.waitForSelector(REAL_CARD, { timeout: LOAD_TIMEOUT_MS });
  return page;
}

// A full-page shot keeps the tab bar and sticky bars at the viewport's edges, so grow the viewport to the page.
async function growToPage(page, viewport) {
  for (let i = 0; i < MAX_GROW_TRIES; i += 1) {
    await settle(page);
    const height = await page.evaluate(() => document.scrollingElement.scrollHeight);
    if (height <= page.viewport().height) return;
    await page.setViewport({ width: viewport.width, height });
  }
}

const measureCards = (page) => page.evaluate((realSel, skeletonSel) => {
  const box = (el) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return { left: Math.round(left), top: Math.round(top + window.scrollY), width: Math.round(width), height: Math.round(height) };
  };
  return {
    real: [...document.querySelectorAll(realSel)].map(box),
    skeletons: [...document.querySelectorAll(skeletonSel)].map(box),
    ids: [...document.querySelectorAll('.part-card-link')].map((a) => a.getAttribute('href').split('/').pop()),
    numbers: [...document.querySelectorAll('.part-card-link')].map((a) => a.textContent),
  };
}, REAL_CARD, SKELETON_CARD);

// True when every corner and the middle of the element are the topmost thing on screen there.
const isUncovered = (page, selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) return false;
  const { left, right, top, bottom } = el.getBoundingClientRect();
  const inset = 3;
  return [
    [(left + right) / 2, (top + bottom) / 2], [left + inset, top + inset], [right - inset, top + inset],
    [left + inset, bottom - inset], [right - inset, bottom - inset],
  ].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
}, selector);

async function shoot({ check }, page, viewport, state) {
  const at = `${viewport.width}px`;
  const widths = await page.evaluate(() => [
    document.scrollingElement.scrollWidth,
    ...[...document.querySelectorAll('.admin-main')].map((el) => el.scrollWidth),
  ]);
  check(`${state} fits the viewport width at ${at}`, widths.every((w) => w <= viewport.width + SLACK_PX), widths.join(', '));
  await page.screenshot({ path: path.join(shotsDir(), `${state}-${viewport.name}-${viewport.width}.png`), fullPage: true });
}

async function gridState(context, viewport) {
  const { check } = context;
  const at = `${viewport.width}px`;
  const page = await openParts(context, viewport, { hasBadTiles: true });
  await growToPage(page, viewport);
  await countIs(page, REAL_CARD, ALL_PARTS);
  await growToPage(page, viewport);
  await countIs(page, `${REAL_CARD} img`, ALL_PARTS - 3);
  await textShows(page, 'Preview unavailable');
  const { real, ids } = await measureCards(page);
  const heights = real.map((card) => card.height);
  const widths = real.map((card) => card.width);
  check(`parts-grid cards are all one size at ${at}`, Math.max(...heights) - Math.min(...heights) <= SLACK_PX && Math.max(...widths) - Math.min(...widths) <= SLACK_PX, `heights ${heights} widths ${widths}`);
  check(`parts-grid lists parts newest first at ${at}`, ids.join() === NEWEST_FIRST, ids.join());
  const text = await page.evaluate(() => document.body.innerText);
  check(`parts-grid shows the no-drawing and failed tiles at ${at}`, text.includes('No drawing') && text.includes('Preview unavailable'), text);
  check(`parts-grid keeps one tile loading at ${at}`, await page.$$eval(`${REAL_CARD} .portal-tile--skeleton`, (els) => els.length) === 1);
  check(`parts-grid clamps the long description at ${at}`, await page.$$eval('.part-card-desc', (els) => els.some((el) => el.scrollHeight > el.clientHeight)));
  // Tab away and back, so the browser treats the focus as coming from the keyboard.
  await page.focus('.part-card-link');
  await page.keyboard.press('Tab');
  await page.keyboard.down('Shift');
  await page.keyboard.press('Tab');
  await page.keyboard.up('Shift');
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement, '::after').outlineStyle);
  check(`parts-grid rings the card that has keyboard focus at ${at}`, ring === 'solid', ring);
  await shoot(context, page, viewport, 'parts-grid');
  await page.close();
}

async function loadingAndErrorStates(context, viewport) {
  const { check } = context;
  const at = `${viewport.width}px`;
  const page = await openParts(context, viewport, { isSecondPageHeld: true });
  await growToPage(page, viewport);
  await countIs(page, SKELETON_CARD, SKELETONS);
  await growToPage(page, viewport);
  await countIs(page, `${REAL_CARD} img`, FIRST_PAGE_PARTS - 1);
  const loading = await measureCards(page);
  const last = loading.real[loading.real.length - 1];
  const isAfterLast = (card) => card.top > last.top || (card.top === last.top && card.left > last.left);
  check(`parts-loading keeps the loaded cards above the skeletons at ${at}`, loading.real.length === FIRST_PAGE_PARTS && loading.skeletons.every(isAfterLast), JSON.stringify(loading));
  await shoot(context, page, viewport, 'parts-loading');

  await page.evaluate(() => window.failSecondPage());
  await textShows(page, 'Retry');
  await growToPage(page, viewport);
  const failed = await measureCards(page);
  check(`parts-error leaves the loaded cards where they were at ${at}`, JSON.stringify(failed.real) === JSON.stringify(loading.real) && failed.skeletons.length === 0, JSON.stringify(failed));
  const errorTop = await page.$eval('.part-lists-error[role="alert"]', (el) => el.getBoundingClientRect().top + window.scrollY);
  check(`parts-error shows the error and Retry below the cards at ${at}`, failed.real.every((card) => card.top + card.height <= errorTop), `error at ${errorTop}`);
  await shoot(context, page, viewport, 'parts-error');
  await page.close();
}

async function searchState(context, viewport) {
  const at = `${viewport.width}px`;
  const page = await openParts(context, viewport);
  const input = 'input[placeholder="NUMBER SEARCH"]';
  await page.type(input, 'PLATE');
  await page.keyboard.press('Enter');
  await countIs(page, REAL_CARD, PLATE_PARTS);
  await textShows(page, 'No more parts');
  await growToPage(page, viewport);
  await countIs(page, `${REAL_CARD} img`, PLATE_PARTS);
  const { numbers } = await measureCards(page);
  context.check(`parts-search shows only matching parts at ${at}`, numbers.every((n) => n.includes('PLATE')), numbers.join());
  context.check(`parts-search keeps the search filled in at ${at}`, await page.$eval(input, (el) => el.value) === 'PLATE');
  await shoot(context, page, viewport, 'parts-search');
  await page.close();
}

async function endState(context, viewport) {
  const page = await openParts(context, viewport);
  await growToPage(page, viewport);
  await textShows(page, 'No more parts');
  await growToPage(page, viewport);
  await countIs(page, `${REAL_CARD} img`, ALL_PARTS - 1);
  const { ids } = await measureCards(page);
  context.check(`parts-end shows every part once with the end message at ${viewport.width}px`, ids.join() === NEWEST_FIRST, ids.join());
  await shoot(context, page, viewport, 'parts-end');
  await page.close();
}

const clickButton = (page, scope, label) => page.evaluate((root, text) => {
  [...document.querySelectorAll(`${root} button`)].find((b) => b.textContent.trim().startsWith(text)).click();
}, scope, label);

async function listState(context, viewport) {
  const { check } = context;
  const at = `${viewport.width}px`;
  const page = await openParts(context, viewport);
  const isDesktop = Boolean(await page.$('.part-lists-open'));
  if (isDesktop) await page.click('.part-lists-open');
  await clickButton(page, '.part-lists-rail', 'Brackets');
  await page.waitForSelector('.part-lists-divider', { timeout: LOAD_TIMEOUT_MS });
  if (isDesktop) await page.click('.part-lists-close');
  await countIs(page, REAL_CARD, ALL_PARTS);
  const ticks = await page.$$('.part-card-tick');
  await ticks[0].click();
  await ticks[1].click();
  await textShows(page, 'Add 2 parts to Brackets');
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  check(`parts-list shows the add bar uncovered at ${at}`, await isUncovered(page, ADD_BUTTON));

  // The second card under Other parts.
  const cardMenu = '.part-lists-divider + .part-cards .part-card:nth-child(2) .part-lists-menu > button';
  await page.$eval(cardMenu, (el) => el.scrollIntoView({ block: 'center' }));
  await page.click(cardMenu);
  await settle(page);
  check(`parts-list shows the open Lists menu uncovered at ${at}`, await isUncovered(page, MENU));
  await growToPage(page, viewport);
  await countIs(page, `${REAL_CARD} img`, ALL_PARTS - 1);
  check(`parts-list shows the open Lists menu uncovered in the shot at ${at}`, await isUncovered(page, MENU));
  const { ids } = await measureCards(page);
  check(`parts-list shows the list's parts then the others at ${at}`, ids.join() === '9001,9000,9009,9008,9007,9006,9005,9004,9003,9002', ids.join());
  check(`parts-list has two parts ticked at ${at}`, await page.$$eval('.part-card-tick:checked', (els) => els.length) === 2);
  await shoot(context, page, viewport, 'parts-list');
  await page.close();
}

// React only sees a date typed through the input's own value setter followed by an input event.
const setDate = (page, label, value) => page.$eval(`input[aria-label="${label}"]`, (el, v) => {
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, value);

async function jobsState(context, viewport) {
  const { check } = context;
  const at = `${viewport.width}px`;
  const page = await context.openPage({ width: viewport.width, height: viewport.height }, '/joblist');
  const queries = [];
  page.on('request', (request) => {
    if (request.method() === 'GET' && request.url().includes('/job/getjobs?')) queries.push(new URL(request.url()).searchParams);
  });
  const attention = 'input[placeholder="Search attention..."]';
  await page.type(attention, JOB_SEARCH.attention);
  await page.keyboard.press('Enter');
  await page.waitForSelector('select[aria-label="Period"]', { timeout: LOAD_TIMEOUT_MS });
  await page.select('select[aria-label="Period"]', JOB_SEARCH.periodId);
  await setDate(page, 'From', JOB_SEARCH.from);
  await setDate(page, 'To', JOB_SEARCH.to);
  await page.click('.requests-table th');
  await page.waitForNetworkIdle();
  await page.click('.requests-table tbody tr td');
  await page.waitForFunction(() => window.location.pathname.startsWith('/job/'), { timeout: LOAD_TIMEOUT_MS });
  await page.waitForNetworkIdle();
  const sentBefore = queries.length;
  await page.goBack();
  await page.waitForSelector('.requests-table tbody tr', { timeout: LOAD_TIMEOUT_MS });
  await page.waitForNetworkIdle();

  const shown = await page.evaluate((search) => [
    document.querySelector(search).value,
    ...['select[aria-label="Period"]', 'input[aria-label="From"]', 'input[aria-label="To"]'].map((sel) => document.querySelector(sel).value),
  ], attention);
  const wanted = [JOB_SEARCH.attention, JOB_SEARCH.periodId, JOB_SEARCH.from, JOB_SEARCH.to];
  check(`jobs-restored keeps the search, period and dates filled in at ${at}`, shown.join() === wanted.join(), shown.join());
  const query = queries.length > sentBefore ? queries[queries.length - 1] : new URLSearchParams();
  const isSameQuery = ['attention', 'periodId', 'sortBy', 'order'].every((key) => query.get(key) === JOB_SEARCH[key]);
  check(`jobs-restored asks for the same search and sort again at ${at}`, isSameQuery, String(query));
  await growToPage(page, viewport);
  await shoot(context, page, viewport, 'jobs-restored');
  await page.close();
}

const STATES = [
  ['parts-grid', gridState],
  ['parts-loading and parts-error', loadingAndErrorStates],
  ['parts-search', searchState],
  ['parts-end', endState],
  ['parts-list', listState],
  ['jobs-restored', jobsState],
];

const SUITES = {
  async 'part-cards-shots'(context) {
    fs.mkdirSync(shotsDir(), { recursive: true });
    includePartCards();
    for (const viewport of VIEWPORTS) {
      for (const [name, shootState] of STATES) {
        try {
          await shootState(context, viewport);
        } catch (e) {
          context.check(`${name} completes at ${viewport.width}px`, false, e.message);
        }
      }
    }
    console.log(`part card shots in ${shotsDir()}`);
  },
};

module.exports = { SUITES };
