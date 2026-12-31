const os = require('node:os');
const path = require('node:path');
const { SUITES: ADMIN_SUITES } = require('./admin');
const { SUITES: CLIENT_SUITES } = require('./client');
const { SUITES: FIXES_SUITES } = require('./adminFixes');
const { SUITES: FINANCE_SUITES } = require('./financeShots');
const { SUITES: INVITE_EXPENSE_SUITES } = require('./inviteExpenseShots');
const { SUITES: INVITE_EMAILS_SUITES } = require('./inviteEmailsShots');
const { SUITES: COPY_LINK_SUITES } = require('./copyLinkShots');
const { SUITES: SHARE_LINK_SUITES } = require('./shareLinkShots');
const { SUITES: SHARE_PAGE_SUITES } = require('./sharePageShots');
const { SUITES: PART_NOTES_SUITES } = require('./partNotesShots');
const { SUITES: PORTAL_NOTES_SUITES } = require('./portalNotesShots');
const { SUITES: BILL_TO_SUITES } = require('./billToShots');
const { SUITES: PART_CARDS_SUITES } = require('./partCardsShots');
const { SUITES: JOIN_PART_SUITES } = require('./joinPartShots');
const { startHarness } = require('./harness');
const { runEach, ALL_SUITE_NAMES } = require('./runEach');

const OVERVIEW_ROUTE = '/starred-jobs';
const PAGE_HEIGHT_PX = 800;
const WIDTHS_PX = [1000, 768, 393];
const ROW_SELECTOR = '.ov-prow';

const SUITES = {
  ...ADMIN_SUITES,
  ...CLIENT_SUITES,
  ...FIXES_SUITES,
  ...FINANCE_SUITES,
  ...INVITE_EXPENSE_SUITES,
  ...INVITE_EMAILS_SUITES,
  ...COPY_LINK_SUITES,
  ...SHARE_LINK_SUITES,
  ...SHARE_PAGE_SUITES,
  ...PART_NOTES_SUITES,
  ...PORTAL_NOTES_SUITES,
  ...BILL_TO_SUITES,
  ...PART_CARDS_SUITES,
  ...JOIN_PART_SUITES,
  async smoke({ openPage, check }) {
    for (const width of WIDTHS_PX) {
      const page = await openPage({ width, height: PAGE_HEIGHT_PX }, OVERVIEW_ROUTE);
      const rows = await page.$$eval(ROW_SELECTOR, (els) => els.length);
      check(`overview at ${width}px shows part rows`, rows > 0, `found ${rows}`);
      await page.screenshot({ path: path.join(os.tmpdir(), `overview-proof-${width}.png`) });
      await page.close();
    }
  },
  all: (context) => runEach(ALL_SUITE_NAMES, SUITES, context),
};

async function main() {
  const suite = SUITES[process.argv[2]];
  if (!suite) {
    console.error(`usage: run.js <${Object.keys(SUITES).join('|')}>`);
    return 2;
  }
  const harness = await startHarness();
  const failed = [];
  const check = (name, isOk, detail = '') => {
    console.log(`${isOk ? 'pass' : 'FAIL'} ${name}`);
    if (!isOk) failed.push(detail ? `${name}: ${detail}` : name);
  };
  try {
    await suite({ ...harness, check });
  } catch (e) {
    failed.push(`suite crashed: ${e.message}`);
  } finally {
    await harness.close();
  }
  failed.push(...harness.failures);
  failed.forEach((f) => console.error(`FAILED ${f}`));
  console.log(`screenshots in ${os.tmpdir()}`);
  return failed.length ? 1 : 0;
}

main().then((code) => process.exit(code));
