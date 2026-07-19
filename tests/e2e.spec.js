/* ============================================================
   e2e.spec.js — headless-browser QA pass using Playwright directly
   (no test-runner dependency, so this can run as a plain script).
   Usage: node tests/e2e.spec.js http://localhost:8791
   Exits non-zero if any check fails, printing every failure found
   rather than stopping at the first one.
   ============================================================ */
const { chromium } = require('playwright');

const BASE = process.argv[2] || 'http://localhost:8791';
const issues = [];
let checks = 0;

function fail(area, msg) {
  issues.push(`[${area}] ${msg}`);
}
function ok(area, label) {
  checks++;
}

(async () => {
  const browser = await chromium.launch();

  // ---------- Desktop pass: console errors + full CRUD flow ----------
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', err => pageErrors.push(err.message));

    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    ok('load', 'page loaded');

    const chartLibLoaded = await page.evaluate(() => typeof window.Chart !== 'undefined');
    if (!chartLibLoaded) fail('dependencies', 'window.Chart is undefined — the chart library did not load');

    // Every nav view should be reachable with zero console/page errors
    const views = await page.$$eval('.nav-btn', els => els.map(e => e.dataset.view));
    if (views.length === 0) fail('nav', 'no nav buttons found with data-view attributes');
    for (const view of views) {
      await page.click(`.nav-btn[data-view="${view}"]`);
      await page.waitForTimeout(150);
      const visible = await page.isVisible(`#view-${view}`);
      if (!visible) fail('nav', `clicking nav "${view}" did not show #view-${view}`);
      const heading = await page.$(`#view-${view} h1`);
      if (!heading) fail('nav', `#view-${view} has no <h1> — heading hierarchy / screen-reader landmark missing`);
    }

    // Dashboard stat cards should be populated (not empty / NaN / undefined)
    await page.click('.nav-btn[data-view="dashboard"]');
    await page.waitForTimeout(150);
    const statText = await page.textContent('#dashboard-stats');
    if (!statText || statText.trim().length === 0) fail('dashboard', 'stat grid is empty');
    if (/NaN|undefined|null/.test(statText)) fail('dashboard', 'stat grid contains NaN/undefined/null: ' + statText.slice(0, 200));

    // Charts should render onto canvases with nonzero size
    const chartBoxes = await page.$$eval('canvas', els => els.map(e => ({ w: e.width, h: e.height })));
    chartBoxes.forEach((box, i) => {
      if (box.w === 0 || box.h === 0) fail('charts', `canvas #${i} rendered with zero size (w=${box.w}, h=${box.h})`);
    });
    if (chartBoxes.length === 0) fail('charts', 'no canvas elements found on dashboard');

    // ---- Add member flow ----
    await page.click('.nav-btn[data-view="members"]');
    await page.waitForTimeout(150);
    await page.click('[data-action="open-add-member"]');
    await page.waitForTimeout(100);
    const dialogOpenA = await page.isVisible('#modal-add-member');
    if (!dialogOpenA) fail('members', 'Add member dialog did not open');
    await page.fill('#modal-add-member input[name="name"]', 'QA Test Member');
    await page.fill('#modal-add-member input[name="shares"]', '2');
    await page.fill('#modal-add-member input[name="joinedOn"]', '2026-01-15');
    await page.click('#modal-add-member button[type="submit"]');
    await page.waitForTimeout(150);
    const memberAdded = await page.evaluate(() => window.TBApp.state.members.some(m => m.name === 'QA Test Member'));
    if (!memberAdded) fail('members', 'New member was not added to state after form submit');
    const dialogClosedA = await page.isVisible('#modal-add-member');
    if (dialogClosedA) fail('members', 'Add member dialog did not close after successful submit');

    // ---- Add member validation: empty form should NOT add a member ----
    const beforeCount = await page.evaluate(() => window.TBApp.state.members.length);
    await page.click('[data-action="open-add-member"]');
    await page.waitForTimeout(100);
    await page.click('#modal-add-member button[type="submit"]');
    await page.waitForTimeout(100);
    const afterCount = await page.evaluate(() => window.TBApp.state.members.length);
    if (afterCount !== beforeCount) fail('members', 'Submitting an empty Add Member form added a member anyway (validation bypassed)');
    const invalidField = await page.$('#modal-add-member .invalid, #modal-add-member [aria-invalid="true"]');
    if (!invalidField) fail('members', 'Empty required field was not visibly/programmatically marked invalid');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

    // ---- Issue loan + live preview ----
    await page.click('.nav-btn[data-view="loans"]');
    await page.waitForTimeout(150);
    await page.click('[data-action="open-issue-loan"]');
    await page.waitForTimeout(100);
    const loanDialogOpen = await page.isVisible('#modal-issue-loan');
    if (!loanDialogOpen) fail('loans', 'Issue loan dialog did not open');
    await page.selectOption('#modal-issue-loan select[name="memberId"]', { index: 1 });
    await page.fill('#il-principal', '12000');
    await page.waitForTimeout(150);
    const previewText = await page.textContent('#il-schedule-preview');
    if (!previewText || !/total repayable/i.test(previewText)) fail('loans', 'Live loan schedule preview did not populate after entering a principal');
    await page.fill('#modal-issue-loan input[name="issuedOn"]', '2026-06-01');
    await page.click('#modal-issue-loan button[type="submit"]');
    await page.waitForTimeout(150);
    const loanAdded = await page.evaluate(() => window.TBApp.state.loans.some(l => l.principal === 12000));
    if (!loanAdded) fail('loans', 'New loan was not added to state after form submit');

    // ---- Negative-number guard on loan principal ----
    await page.click('[data-action="open-issue-loan"]');
    await page.waitForTimeout(100);
    await page.selectOption('#modal-issue-loan select[name="memberId"]', { index: 1 });
    await page.fill('#il-principal', '-500');
    await page.fill('#modal-issue-loan input[name="issuedOn"]', '2026-06-01');
    const loanCountBefore = await page.evaluate(() => window.TBApp.state.loans.length);
    await page.click('#modal-issue-loan button[type="submit"]');
    await page.waitForTimeout(150);
    const loanCountAfter = await page.evaluate(() => window.TBApp.state.loans.length);
    if (loanCountAfter !== loanCountBefore) fail('loans', 'A negative loan principal (-500) was accepted and created a loan');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

    // ---- Credit scoring view: every active member should show a score in [300,850] ----
    await page.click('.nav-btn[data-view="scoring"]');
    await page.waitForTimeout(150);
    const scores = await page.evaluate(() => {
      return window.TBApp.state.members.filter(m => m.status === 'active').map(m => window.TBApp.memberScore(m.id).score);
    });
    scores.forEach(s => {
      if (!(s >= 300 && s <= 850)) fail('scoring', `member score ${s} outside the documented 300-850 band`);
    });

    // ---- Reports / export ----
    await page.click('.nav-btn[data-view="reports"]');
    await page.waitForTimeout(150);
    const exportBtn = await page.$('[data-action="export-json"]');
    if (!exportBtn) fail('reports', 'No export control found on the reports view');

    // ---- Persistence: reload the page, data should survive ----
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(150);
    const survived = await page.evaluate(() => window.TBApp.state.members.some(m => m.name === 'QA Test Member'));
    if (!survived) fail('persistence', 'Data added before reload did not survive a page reload (localStorage persistence broken)');

    if (consoleErrors.length) fail('console', consoleErrors.length + ' console.error call(s): ' + consoleErrors.slice(0, 5).join(' | '));
    if (pageErrors.length) fail('console', pageErrors.length + ' uncaught page error(s): ' + pageErrors.slice(0, 5).join(' | '));

    await page.close();
  }

  // ---------- Keyboard-only navigation pass ----------
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    // Tab to the skip link and confirm it's the first focus stop
    await page.keyboard.press('Tab');
    const firstFocusText = await page.evaluate(() => document.activeElement && document.activeElement.textContent);
    if (!firstFocusText || !/skip to main content/i.test(firstFocusText)) {
      fail('a11y', 'First Tab stop is not the "Skip to main content" link (got: ' + JSON.stringify(firstFocusText) + ')');
    }
    // Open a modal with the keyboard and confirm Escape closes it
    // (the Add Member trigger lives on the Members view, not Dashboard —
    // it must be visible before it can receive focus)
    await page.click('.nav-btn[data-view="members"]');
    await page.waitForTimeout(150);
    await page.focus('[data-action="open-add-member"]');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(100);
    const opened = await page.isVisible('#modal-add-member');
    if (!opened) fail('a11y', 'Add Member dialog did not open via Enter key on a focused button');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const closed = await page.isVisible('#modal-add-member');
    if (closed) fail('a11y', 'Escape key did not close the Add Member dialog');
    await page.close();
  }

  // ---------- Responsive pass: mobile viewport ----------
  {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } }); // iPhone-class width
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(150);
    // Nothing should force horizontal scroll at mobile width
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) fail('responsive', `page has horizontal overflow of ${overflow}px at 375px viewport width`);
    // Primary nav must still be operable (visible or in an accessible menu) at mobile width
    const navVisible = await page.isVisible('.primary-nav');
    if (!navVisible) fail('responsive', 'Primary nav is not visible/reachable at 375px width');
    await page.screenshot({ path: 'tests/screenshots/mobile-dashboard.png' });
    await page.close();
  }

  // ---------- Responsive pass: tablet viewport ----------
  {
    const page = await browser.newPage({ viewport: { width: 834, height: 1112 } });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) fail('responsive', `page has horizontal overflow of ${overflow}px at 834px viewport width`);
    await page.screenshot({ path: 'tests/screenshots/tablet-dashboard.png' });
    await page.close();
  }

  // ---------- Desktop screenshot for visual review ----------
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    await page.waitForTimeout(200);
    await page.screenshot({ path: 'tests/screenshots/desktop-dashboard.png' });
    await page.click('.nav-btn[data-view="loans"]');
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'tests/screenshots/desktop-loans.png' });
    await page.click('.nav-btn[data-view="scoring"]');
    await page.waitForTimeout(150);
    await page.screenshot({ path: 'tests/screenshots/desktop-scoring.png' });
    await page.close();
  }

  // ---------- Automated accessibility scan (axe-core) ----------
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(BASE + '/index.html', { waitUntil: 'networkidle' });
    const fs = require('fs');
    const axeSource = fs.readFileSync(require('path').join(__dirname, 'axe.min.js'), 'utf8');
    await page.addScriptTag({ content: axeSource });
    const results = await page.evaluate(async () => await axe.run());
    if (results.violations.length) {
      results.violations.forEach(v => {
        fail('axe', `${v.id} (${v.impact}): ${v.help} — ${v.nodes.length} node(s) — ${v.helpUrl}`);
      });
    }
    await page.close();
  }

  await browser.close();

  console.log('e2e.spec.js');
  console.log(checks + ' basic checkpoints passed along the way');
  if (issues.length === 0) {
    console.log('0 issues found');
  } else {
    console.log(issues.length + ' ISSUE(S) FOUND:');
    issues.forEach(i => console.log('  - ' + i));
    process.exitCode = 1;
  }
})();
