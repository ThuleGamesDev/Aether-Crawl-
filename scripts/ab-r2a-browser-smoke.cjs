const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const basePath = process.env.AB_R2A_BASE || '/';
const normalizedBase = `/${basePath.split('/').filter(Boolean).join('/')}${basePath === '/' ? '' : '/'}`;
const outDir = process.env.AB_R2A_OUT_DIR || 'dist';
const captureFolder = process.env.AB_R2A_CAPTURE_FOLDER || (normalizedBase === '/' ? 'root' : 'subpath');
const artifactDirectory = path.resolve('artifacts/ab-r2a', captureFolder);
const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
const viteCli = path.resolve('node_modules/vite/bin/vite.js');
const originHost = '127.0.0.1';
let server;
let browser;

function delay(milliseconds) { return new Promise(resolve => setTimeout(resolve, milliseconds)); }

async function waitForServer(url) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      if (response.status < 500) throw new Error(`Production preview returned HTTP ${response.status} at ${url}.`);
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('Production preview returned')) throw error;
    }
    await delay(250);
  }
  throw new Error(`Production preview did not start at ${url}.`);
}

async function startServer() {
  const firstPort = Number(process.env.AB_R2A_PORT || 4413);
  let lastError;
  for (let port = firstPort; port < firstPort + 6; port++) {
    server = spawn(process.execPath, [viteCli, 'preview', '--host', originHost, '--port', String(port), '--strictPort', '--outDir', outDir, '--base', normalizedBase, '--bypass-lock'], {
      stdio: 'ignore', env: process.env,
    });
    const processError = new Promise((_, reject) => server.once('error', reject));
    const processExit = new Promise((_, reject) => server.once('exit', (code, signal) => reject(new Error(`Vite preview exited before becoming ready (${code ?? signal ?? 'unknown'}).`))));
    try {
      const origin = `http://${originHost}:${port}`;
      await Promise.race([waitForServer(`${origin}${normalizedBase}`), processError, processExit]);
      return origin;
    } catch (error) {
      lastError = error;
      server.kill('SIGTERM');
      await delay(100);
    }
  }
  throw lastError ?? new Error('No available port for the production preview.');
}

function recordPageErrors(page, errors, badResponses, allowIntentionalSweepAbort = () => false) {
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()} · ${JSON.stringify(message.location())}`); });
  page.on('response', response => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });
  page.on('requestfailed', request => {
    const errorText = request.failure()?.errorText ?? 'unknown';
    const isSweepWorker = /(?:^|\/)sweepWorker-[^/]+\.js$/.test(new URL(request.url()).pathname);
    if (allowIntentionalSweepAbort() && isSweepWorker && errorText === 'net::ERR_ABORTED') return;
    errors.push(`request failed: ${request.url()} · ${errorText}`);
  });
}

async function capture(page, name) {
  fs.mkdirSync(artifactDirectory, { recursive: true });
  const filename = path.join(artifactDirectory, name);
  await page.screenshot({ path: filename, fullPage: false, animations: 'disabled' });
  return filename;
}

async function readFPSKeys(page) {
  return page.evaluate(() => Object.fromEntries(
    Object.keys(localStorage)
      .filter(key => /maze_of_the_minotaur|aether_save|aether_fps/i.test(key))
      .sort()
      .map(key => [key, localStorage.getItem(key)]),
  ));
}

function studioBoard(page, side) { return page.locator(`[data-studio-board="${side}"]`); }
function boardCell(board, x, y) { return board.locator(`[data-studio-cell][data-cell-x="${x}"][data-cell-y="${y}"]`); }
function itemCell(board, id) { return board.locator(`[data-studio-cell][data-item-id="${id}"]`).first(); }

async function moveItem(page, board, id, x, y) {
  await page.keyboard.press('Escape');
  await itemCell(board, id).click();
  const target = boardCell(board, x, y);
  assert.equal(await target.getAttribute('data-item-id'), null, `Move target ${x},${y} should be open.`);
  await target.click();
  assert.equal(await itemCell(board, id).count(), 1, `${id} must remain a single placed item after move.`);
  await page.keyboard.press('Escape');
}

async function exportBattle(page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export Battle JSON' }).click(),
  ]);
  const filename = await download.path();
  assert.ok(filename, 'The simulator should provide a downloadable battle result.');
  return JSON.parse(fs.readFileSync(filename, 'utf8'));
}

async function exportSeedSweep(page) {
  const results = page.locator('.ab-studio-sweep-results');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 10_000 }),
    results.getByRole('button', { name: 'Export JSON' }).click({ timeout: 10_000 }),
  ]);
  const filename = await download.path();
  assert.ok(filename, 'The completed seed sweep should provide a downloadable report.');
  return JSON.parse(fs.readFileSync(filename, 'utf8'));
}

async function assertXiphosMatches(page, board, expectedCount) {
  await page.keyboard.press('Escape');
  await itemCell(board, 'storm-xiphos').click();
  const details = board.locator('.ab-studio-item-details[data-item-id="storm-xiphos"]');
  const rule = details.locator('[data-synergy-rule-id="storm_neighbor_rate"][data-match-count]');
  await rule.waitFor({ state: 'visible', timeout: 5_000 });
  assert.equal(await rule.getAttribute('data-match-count'), String(expectedCount));
  assert.equal(await rule.getAttribute('data-status'), expectedCount > 0 ? 'active' : 'inactive');
  const localRate = details.locator('[data-resolved-stat="activationRateBps"][data-item-id="storm-xiphos"]');
  assert.equal(await localRate.getAttribute('data-bonus-bps'), String(expectedCount * 800));
  assert.equal(await localRate.getAttribute('data-effective-bps'), String(expectedCount * 800));
  await page.keyboard.press('Escape');
}

function firstXiphosCooldown(exportedBattle) {
  const scheduled = exportedBattle.result.events.find(event =>
    event.type === 'itemTimerScheduled' && event.source?.itemInstanceId === 'storm-xiphos' && event.data?.reason === 'activation');
  assert.ok(scheduled, 'The real simulator event log should include the Storm Xiphos post-activation timer.');
  return scheduled.data.cooldownMs;
}

async function runBasePath() {
  if (!fs.existsSync(executablePath)) throw new Error(`Chromium was not found at ${executablePath}.`);
  if (!fs.existsSync(path.resolve(outDir, 'index.html'))) throw new Error(`The production bundle ${outDir} is missing; run npm run build first.`);
  fs.mkdirSync(artifactDirectory, { recursive: true });
  const origin = await startServer();
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  const badResponses = [];
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, acceptDownloads: true });
  await context.addInitScript(() => {
    localStorage.setItem('maze_of_the_minotaur_fps_r2a_save_v2', 'fps-save-sentinel-ab-r2a');
    localStorage.setItem('aether_save', 'legacy-fps-save-sentinel-ab-r2a');
    localStorage.setItem('aether_fps_mouse_sensitivity', '0.0043');
  });
  const page = await context.newPage();
  let intentionalSweepCancellation = false;
  recordPageErrors(page, errors, badResponses, () => intentionalSweepCancellation);
  const menuUrl = `${origin}${normalizedBase}`;

  // Capture the FPS namespaces before entering the independent studio.
  await page.goto(menuUrl, { waitUntil: 'networkidle' });
  const fpsSentinels = await readFPSKeys(page);
  assert.equal(fpsSentinels.maze_of_the_minotaur_fps_r2a_save_v2, 'fps-save-sentinel-ab-r2a');
  assert.equal(fpsSentinels.aether_save, 'legacy-fps-save-sentinel-ab-r2a');

  await page.goto(`${menuUrl}?mode=ab-studio&package=r2a`, { waitUntil: 'networkidle' });
  await page.locator('[data-ab-studio]').waitFor({ state: 'visible', timeout: 10_000 });
  assert.match(await page.locator('.ab-studio-header').innerText(), /DEVELOPMENT STUDIO/i);
  const heroBoard = studioBoard(page, 'hero');
  const opponentBoard = studioBoard(page, 'opponent');
  assert.equal(await heroBoard.locator('[data-studio-cell]').count(), 30, 'Hero board should render the 6×5 inventory engine grid.');
  assert.equal(await opponentBoard.locator('[data-studio-cell]').count(), 30, 'Opponent board should have its own 6×5 grid.');
  assert.equal(await page.locator('[data-studio-stage-slot]').count(), 8, 'Both four-slot staging areas should remain reachable.');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Desktop Studio should not overflow horizontally.');
  assert.deepEqual(await readFPSKeys(page), fpsSentinels, 'Opening AB Studio must leave FPS save namespaces untouched.');

  const images = await page.locator('[data-ab-studio] img').evaluateAll(nodes => nodes.map(image => ({
    src: image.src, loaded: image.complete && image.naturalWidth > 0,
  })));
  assert.deepEqual(images.filter(image => !image.loaded), [], `Visible Studio artwork should load: ${images.filter(image => !image.loaded).map(image => image.src).join(', ')}`);
  if (normalizedBase !== '/') assert.ok(images.every(image => new URL(image.src).pathname.startsWith(normalizedBase)), 'Registered art paths should resolve under the configured Vite base.');
  // The R2A default fixture contains two Storm relays orthogonally adjacent to the Xiphos.
  await itemCell(heroBoard, 'storm-xiphos').click();
  const selectedDetails = heroBoard.locator('.ab-studio-item-details[data-item-id="storm-xiphos"]');
  const sourceRule = selectedDetails.locator('[data-synergy-rule-id="storm_neighbor_rate"][data-match-count]');
  await sourceRule.waitFor({ state: 'visible', timeout: 5_000 });
  assert.equal(await sourceRule.getAttribute('data-status'), 'active', 'The positioned Storm neighbors should activate the declared rule.');
  assert.equal(await sourceRule.getAttribute('data-match-count'), '2', 'Two adjacent Storm instances should count once each.');
  const matchedCells = await heroBoard.locator('[data-match-state="matched"]').count();
  assert.ok(matchedCells > 0, 'Matching cells must be identified with the structured state hook.');
  const activeRate = page.locator('[data-resolved-stat="activationRateBps"][data-item-id="storm-xiphos"]');
  await activeRate.waitFor({ state: 'visible', timeout: 5_000 });
  assert.equal(await activeRate.getAttribute('data-bonus-bps'), '1600', 'The snapshot preview should show 8% per each of two Storm matches.');
  assert.equal(await activeRate.getAttribute('data-effective-bps'), '1600', 'Resolved local Xiphos rate should equal its 16% synergy bonus.');
  await capture(page, 'studio-active-synergy-1366x768.png');

  // The simulator export is the source of truth for proving that the layout changes combat.
  await page.getByRole('button', { name: 'Run Battle' }).click();
  await page.getByRole('heading', { name: 'Battle Replay' }).waitFor({ state: 'visible', timeout: 15_000 });
  assert.match(await page.locator('[aria-label="Battle result"]').innerText(), /Victory|Defeat|Draw|Timeout|Simulation Error/);
  const activeBattle = await exportBattle(page);
  assert.equal(activeBattle.spec.contentVersion, 'ab-r2a-spatial-fixtures-v1', 'Replay should use versioned R2A content.');
  assert.notEqual(activeBattle.result.outcome.type, 'simulationError', 'Fixture replay must be a successful simulator result.');
  const activeCooldownMs = firstXiphosCooldown(activeBattle);
  assert.equal(activeCooldownMs, 2_156, 'A 16% local rate bonus should reduce the 2500 ms cooldown to the simulator’s ceil-rounded value.');
  await capture(page, 'studio-active-battle-result-1366x768.png');

  await page.getByRole('button', { name: 'Return to Setup' }).click();
  await heroBoard.locator('[role="grid"]').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '10 seeds' }).click();
  await page.locator('.ab-studio-sweep-results').waitFor({ state: 'visible', timeout: 30_000 });
  const sweepReport = await exportSeedSweep(page);
  const firstSeed = sweepReport.firstBattleSummary;
  assert.equal(firstSeed.simulatorStatus, 'simulated', 'The worker must report a real first-seed simulator result.');
  assert.equal(firstSeed.seed, activeBattle.spec.seed, 'The worker and direct replay must use the same starting seed.');
  assert.equal(firstSeed.outcomeType, activeBattle.result.outcome.type, 'Worker and direct simulator outcomes must match.');
  if (activeBattle.result.outcome.type === 'victory') assert.equal(firstSeed.winnerId, activeBattle.result.outcome.winnerId);
  assert.equal(firstSeed.durationMs, activeBattle.result.durationMs, 'Worker and direct simulator durations must match.');
  assert.deepEqual(firstSeed.itemStats, activeBattle.result.itemStats, 'Every first-seed item contribution must match the direct BattleResult.');

  // Register an observer before starting the sweep so cancellation happens as soon as its control appears.
  await page.evaluate(() => {
    window.__abR2aCancelWhenVisible = new Promise(resolve => {
      let completed = false;
      const finish = value => {
        if (completed) return;
        completed = true;
        observer.disconnect();
        window.clearTimeout(timeout);
        resolve(value);
      };
      const tryCancel = () => {
        const progress = document.querySelector('.ab-studio-sweep-progress');
        const cancel = Array.from(document.querySelectorAll('button')).find(button => button.textContent?.trim() === 'Cancel' && !button.disabled);
        if (!progress || !cancel) return;
        const progressText = progress.textContent ?? '';
        if (!/\b\d+\/100\b/.test(progressText)) return;
        cancel.click();
        finish({ clicked: true, progressText });
      };
      const observer = new MutationObserver(tryCancel);
      observer.observe(document.documentElement, { attributes: true, childList: true, characterData: true, subtree: true });
      const timeout = window.setTimeout(() => finish({ clicked: false, reason: 'Cancel control did not appear before timeout.' }), 8_000);
      tryCancel();
    });
  });
  // Worker termination may report its module request abort after the cancelled state is rendered.
  intentionalSweepCancellation = true;
  await page.getByRole('button', { name: '100 seeds' }).click({ timeout: 5_000 });
  const cancellation = await page.evaluate(() => window.__abR2aCancelWhenVisible);
  assert.equal(cancellation.clicked, true, cancellation.reason ?? 'The running worker must expose an enabled Cancel control.');
  const completedBeforeCancel = Number(cancellation.progressText.match(/\b(\d+)\/100\b/)?.[1]);
  assert.ok(Number.isSafeInteger(completedBeforeCancel) && completedBeforeCancel < 100,
    `Cancellation must stop the worker before all seeds complete; observed progress: ${cancellation.progressText}`);
  const cancelledStatus = page.getByText(/Sweep cancelled after \d+ of 100 battles/);
  await cancelledStatus.waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await page.locator('.ab-studio-sweep-results').count(), 0, 'A cancelled worker must not present a completed aggregate.');

  await moveItem(page, heroBoard, 'relay-north', 5, 0);
  await assertXiphosMatches(page, heroBoard, 1);
  await moveItem(page, heroBoard, 'relay-center', 5, 1);
  await assertXiphosMatches(page, heroBoard, 0);
  await heroBoard.locator('[data-studio-action="undo"]').click();
  await assertXiphosMatches(page, heroBoard, 1);
  await heroBoard.locator('[data-studio-action="undo"]').click();
  await assertXiphosMatches(page, heroBoard, 2);
  await heroBoard.locator('[data-studio-action="redo"]').click();
  await assertXiphosMatches(page, heroBoard, 1);
  await heroBoard.locator('[data-studio-action="redo"]').click();
  await assertXiphosMatches(page, heroBoard, 0);
  await itemCell(heroBoard, 'storm-xiphos').click();
  const inactiveDetails = heroBoard.locator('.ab-studio-item-details[data-item-id="storm-xiphos"]');
  const inactiveRate = inactiveDetails.locator('[data-resolved-stat="activationRateBps"][data-item-id="storm-xiphos"]');
  await inactiveRate.waitFor({ state: 'visible', timeout: 5_000 });
  assert.equal(await inactiveRate.getAttribute('data-bonus-bps'), '0');
  assert.equal(await inactiveRate.getAttribute('data-effective-bps'), '0');
  await capture(page, 'studio-inactive-synergy-1366x768.png');

  await page.getByRole('button', { name: 'Run Battle' }).click();
  await page.getByRole('heading', { name: 'Battle Replay' }).waitFor({ state: 'visible', timeout: 15_000 });
  const inactiveBattle = await exportBattle(page);
  const inactiveCooldownMs = firstXiphosCooldown(inactiveBattle);
  assert.equal(inactiveCooldownMs, 2_500, 'Without matching relays, the same base Xiphos cooldown should be 2500 ms.');
  assert.notEqual(activeCooldownMs, inactiveCooldownMs, 'The real simulator timer output must change with the spatial layout.');
  assert.notDeepEqual(activeBattle.result.events, inactiveBattle.result.events, 'A controlled spatial modifier must produce a distinct real BattleResult event log.');
  await capture(page, 'studio-inactive-battle-result-1366x768.png');

  await page.getByRole('button', { name: 'Return to Setup' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Hero Board' }).click();
  assert.equal(await heroBoard.isVisible(), true, 'Mobile portrait should expose the selected hero board.');
  assert.equal(await heroBoard.locator('[data-studio-cell]').count(), 30, 'Mobile board must keep the entire 6×5 geometry.');
  await itemCell(heroBoard, 'storm-xiphos').click();
  const touchDetails = heroBoard.locator('.ab-studio-item-details[data-item-id="storm-xiphos"]');
  assert.equal(await touchDetails.locator('[data-synergy-rule-id="storm_neighbor_rate"][data-match-count]').isVisible(), true, 'Touch selection must expose rule information.');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Mobile portrait should not clip the grid.');
  await capture(page, 'studio-mobile-portrait-390x844.png');

  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Opponent Board' }).click();
  assert.equal(await opponentBoard.isVisible(), true, 'Mobile landscape should keep the second board reachable.');
  assert.equal(await opponentBoard.locator('[data-studio-cell]').count(), 30);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Mobile landscape should not overflow horizontally.');
  await capture(page, 'studio-mobile-landscape-844x390.png');

  await page.setViewportSize({ width: 1920, height: 1080 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, '1920×1080 should not overflow horizontally.');
  await capture(page, 'studio-desktop-1920x1080.png');
  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  await touchContext.addInitScript(() => {
    localStorage.setItem('maze_of_the_minotaur_fps_r2a_save_v2', 'fps-save-sentinel-ab-r2a');
    localStorage.setItem('aether_save', 'legacy-fps-save-sentinel-ab-r2a');
    localStorage.setItem('aether_fps_mouse_sensitivity', '0.0043');
  });
  const touchPage = await touchContext.newPage();
  recordPageErrors(touchPage, errors, badResponses);
  await touchPage.goto(`${menuUrl}?mode=ab-studio&package=r2a`, { waitUntil: 'networkidle' });
  await touchPage.locator('[data-ab-studio]').waitFor({ state: 'visible', timeout: 10_000 });
  await touchPage.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Hero Board' }).tap();
  const touchHeroBoard = studioBoard(touchPage, 'hero');
  await itemCell(touchHeroBoard, 'storm-xiphos').tap();
  const touchFixtureDetails = touchHeroBoard.locator('.ab-studio-item-details[data-item-id="storm-xiphos"]');
  assert.equal(await touchFixtureDetails.locator('[data-synergy-rule-id="storm_neighbor_rate"][data-match-count]').getAttribute('data-status'), 'active', 'Touch selection must expose the same live resolver data.');
  assert.equal(await touchFixtureDetails.locator('[data-resolved-stat="activationRateBps"][data-item-id="storm-xiphos"]').getAttribute('data-bonus-bps'), '1600');
  assert.equal(await touchPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Touch portrait must not clip the 6×5 inventory grid.');
  assert.deepEqual(await readFPSKeys(touchPage), fpsSentinels, 'Touch access to R2A build data must preserve FPS saves.');
  await capture(touchPage, 'studio-touch-active-synergy-390x844.png');
  await touchContext.close();

  const afterStudio = await readFPSKeys(page);
  assert.deepEqual(afterStudio, fpsSentinels, 'Inventory edits, two battles and mobile navigation must not alter FPS saves.');

  // Retain explicit fixed-preview and main-menu route regressions alongside Studio checks.
  await page.goto(`${menuUrl}?mode=ab-preview`, { waitUntil: 'networkidle' });
  await page.locator('.ab-battle-arena').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await page.locator('.ab-board-cell').count(), 30, 'R1C0 fixed preview remains directly routable.');
  assert.deepEqual(await readFPSKeys(page), fpsSentinels);
  await page.goto(menuUrl, { waitUntil: 'networkidle' });
  await page.locator('.expedition-menu').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await page.getByRole('button', { name: 'New Expedition', exact: true }).isVisible(), true, 'The Expedition menu is the production root experience.');
  assert.deepEqual(await readFPSKeys(page), fpsSentinels, 'Root route must preserve the test FPS save sentinels.');
  await capture(page, 'expedition-main-menu-1366x768.png');

  if (badResponses.length || errors.length) console.log(JSON.stringify({ badResponses, errors }, null, 2));
  assert.deepEqual(badResponses, [], `Production routes returned HTTP errors: ${badResponses.join('; ')}`);
  assert.deepEqual(errors, [], `Production browser emitted runtime/request errors: ${errors.join('; ')}`);
  console.log(JSON.stringify({
    status: 'passed',
    productionPreview: `${menuUrl}?mode=ab-studio&package=r2a`,
    basePath: normalizedBase,
    activeXiphosCooldownMs: activeCooldownMs,
    inactiveXiphosCooldownMs: inactiveCooldownMs,
    workerBounds: {
      maxSweepSeeds: 100,
      maxAggregateSchedulerWork: 50_000_000,
      maxSchedulerWorkPerBattle: 500_000,
      maxEventsPerBattle: 1_000_000,
      maxReactionsPerRoot: 1_024,
      eventLogsRetainedAcrossSweepSeeds: false,
      heapBudgetMeasured: false,
      note: 'Workload and cancellation are browser-tested; no explicit JavaScript heap threshold or memory-budget fixture hook exists.',
    },
    assertions: [
      'direct AB Studio route on the production bundle', 'two independent 6×5 boards and staging areas',
      'structured source-rule, per-cell match-state and resolved-local-stat output',
      'same-item active/inactive layout comparison with actual exported simulator cooldown events',
      'seed-sweep worker parity for first-seed outcome, duration and itemStats; bounded cancellation without partial report',
      'resolver bonus history through two moves, two undo operations and two redo operations',
      'documented scheduler/event bounds; JavaScript heap is not instrumented',
      'real R2A battle result and R1C0 fixed-preview regression', 'FPS main-menu and save isolation',
      'desktop 1366×768 and 1920×1080; mobile portrait and landscape', 'Vite root/subpath asset routing',
    ],
    screenshots: fs.readdirSync(artifactDirectory).map(name => path.join(path.relative(process.cwd(), artifactDirectory), name)),
  }, null, 2));
  await context.close();
}

async function closeCurrentPreview() {
  if (browser) await browser.close().catch(() => undefined);
  if (server && server.exitCode === null && server.signalCode === null) {
    const active = server;
    await new Promise(resolve => {
      const finish = () => resolve();
      const forceKill = setTimeout(() => {
        if (active.exitCode === null && active.signalCode === null) active.kill('SIGKILL');
        finish();
      }, 1_500);
      active.once('exit', () => { clearTimeout(forceKill); finish(); });
      active.kill('SIGTERM');
    });
  }
  browser = undefined;
  server = undefined;
}

async function run() {
  try {
    await runBasePath();
  } finally {
    await closeCurrentPreview();
  }
  if (normalizedBase !== '/' || process.env.AB_R2A_SKIP_SUBPATH === '1') return;
  const subpathBuildDir = 'dist-ab-r2a-subpath';
  const build = spawn(process.execPath, [viteCli, 'build', '--base', '/r2a/', '--outDir', subpathBuildDir], { stdio: 'inherit', env: process.env });
  const exitCode = await new Promise((resolve, reject) => {
    build.once('error', reject);
    build.once('exit', code => resolve(code ?? 1));
  });
  if (exitCode !== 0) throw new Error(`The /r2a/ production build failed with exit code ${exitCode}.`);
  try {
    const subpath = spawn(process.execPath, [__filename], {
      stdio: 'inherit',
      env: {
        ...process.env,
        AB_R2A_BASE: '/r2a/',
        AB_R2A_OUT_DIR: subpathBuildDir,
        AB_R2A_CAPTURE_FOLDER: 'subpath',
        AB_R2A_PORT: process.env.AB_R2A_SUBPATH_PORT || '4420',
        AB_R2A_SKIP_SUBPATH: '1',
      },
    });
    const subpathExit = await new Promise((resolve, reject) => {
      subpath.once('error', reject);
      subpath.once('exit', code => resolve(code ?? 1));
    });
    if (subpathExit !== 0) throw new Error(`The /r2a/ browser smoke failed with exit code ${subpathExit}.`);
  } finally {
    fs.rmSync(path.resolve(subpathBuildDir), { recursive: true, force: true });
  }
}

run().catch(async error => {
  await closeCurrentPreview();
  console.error(error);
  process.exitCode = 1;
});
