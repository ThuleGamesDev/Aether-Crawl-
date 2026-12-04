const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const basePath = process.env.AB_R2B_BASE || '/';
const normalizedBase = `/${basePath.split('/').filter(Boolean).join('/')}${basePath === '/' ? '' : '/'}`;
const outDir = process.env.AB_R2B_OUT_DIR || 'dist';
const captureFolder = process.env.AB_R2B_CAPTURE_FOLDER || (normalizedBase === '/' ? 'root' : 'subpath');
const artifactDirectory = path.resolve('artifacts/ab-r2b', captureFolder);
const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
const viteCli = path.resolve('node_modules/vite/bin/vite.js');
const originHost = '127.0.0.1';
let server;
let browser;
let intentionalSweepCancellation = false;
const intentionalSweepRequests = new WeakSet();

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
  const firstPort = Number(process.env.AB_R2B_PORT || 4423);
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

function recordPageErrors(page, errors, badResponses) {
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()} · ${JSON.stringify(message.location())}`);
  });
  page.on('response', response => {
    if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`);
  });
  page.on('request', request => {
    const isSweepWorker = /(?:^|\/)sweepWorker-[^/]+\.js$/.test(new URL(request.url()).pathname);
    if (intentionalSweepCancellation && isSweepWorker) intentionalSweepRequests.add(request);
  });
  page.on('requestfailed', request => {
    const errorText = request.failure()?.errorText ?? 'unknown';
    const isSweepWorker = /(?:^|\/)sweepWorker-[^/]+\.js$/.test(new URL(request.url()).pathname);
    if (isSweepWorker && errorText === 'net::ERR_ABORTED' &&
        (intentionalSweepCancellation || intentionalSweepRequests.has(request))) return;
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

async function captureDownload(page, click) {
  const [download] = await Promise.all([page.waitForEvent('download'), click()]);
  const filename = await download.path();
  assert.ok(filename, 'The browser download must produce a file for the smoke assertions.');
  return JSON.parse(fs.readFileSync(filename, 'utf8'));
}

async function exportBattle(page) {
  const envelope = await captureDownload(page, () => page.getByRole('button', { name: 'Export Battle JSON' }).click());
  assert.equal(envelope.schemaVersion, 'ab-r2b-battle-export-v1');
  return envelope;
}

async function selectFixture(page, fixtureId) {
  await page.getByTestId('ab-r2b-fixture-picker').selectOption(fixtureId);
  await page.waitForFunction(expectedId => {
    const selected = document.querySelector('[data-testid="ab-r2b-selected-fixture"]');
    return selected?.getAttribute('data-fixture-id') === expectedId;
  }, fixtureId);
  assert.equal(await page.getByTestId('ab-r2b-selected-fixture').getAttribute('data-fixture-id'), fixtureId);
}

async function runBattle(page, fixtureId) {
  if (await page.getByRole('button', { name: 'Return to Setup' }).count()) {
    await page.getByRole('button', { name: 'Return to Setup' }).click();
  }
  await page.locator('.ab-studio-setup').waitFor({ state: 'visible', timeout: 10_000 });
  await selectFixture(page, fixtureId);
  await page.getByRole('button', { name: 'Run Battle' }).click();
  await page.locator('.ab-studio-replay').waitFor({ state: 'visible', timeout: 15_000 });
  const envelope = await exportBattle(page);
  assert.equal(envelope.contentVersion, 'ab-r2b-dynamic-fixtures-v1');
  assert.equal(envelope.rulesetVersion, 'ab-r2b-dynamic-rules-v1');
  assert.notEqual(envelope.result.outcome.type, 'simulationError', `The ${fixtureId} fixture must not hide a technical failure.`);
  return envelope;
}

function extraActivationEvents(result) {
  return result.events.filter(event => event.type === 'activation' && event.data.activationKind === 'extra');
}

async function seekReplay(page, timeMs) {
  const slider = page.getByRole('slider', { name: 'Seek battle replay' });
  await slider.evaluate((node, value) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('Replay slider value setter is unavailable.');
    setter.call(node, String(value));
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }, timeMs);
  await delay(100);
  assert.equal(Number(await slider.inputValue()), timeMs);
}

async function verifyChainInspector(page, linkedResult) {
  const linkedShock = linkedResult.events.find(event => event.type === 'statusApplied' && event.data.status === 'shock');
  assert.ok(linkedShock, 'The linked fixture should apply a real Shock status.');
  await seekReplay(page, linkedShock.timeMs);
  const statusTexts = await page.locator('.ab-studio-statuses').allInnerTexts();
  assert.ok(statusTexts.some(text => /shock/i.test(text)), 'The replay must show the simulator-derived Shock status chip.');

  const inspector = page.getByTestId('ab-r2b-chain-inspector');
  await inspector.waitFor({ state: 'visible', timeout: 5_000 });
  const steps = inspector.getByTestId('ab-r2b-chain-step');
  assert.ok(await steps.count() > 0, 'Selecting an R2B root must expose its simulator-backed chain steps.');
  const shockStep = inspector.locator(`[data-testid="ab-r2b-chain-step"][data-event-id="${linkedShock.eventId}"]`);
  assert.equal(await shockStep.count(), 1, 'The displayed chain must include the actual Shock event from BattleResult.');
  assert.equal(await shockStep.getAttribute('data-root-event-id'), linkedShock.rootEventId);
  assert.ok(await shockStep.getAttribute('data-parent-event-id'), 'The chain row must preserve its parent event when present.');
  await shockStep.evaluate(node => {
    let parent = node.parentElement;
    while (parent && parent.tagName !== 'DETAILS') parent = parent.parentElement;
    if (parent) parent.open = true;
  });
  const causalText = await inspector.innerText();
  assert.match(causalText, /trigger/i);
  assert.match(causalText, /source|item/i);
}

async function verifyEditorImportExport(page) {
  await page.getByRole('button', { name: 'Item Studio', exact: true }).click();
  const catalog = page.getByRole('listbox', { name: 'Item catalog' });
  await catalog.getByRole('option', { name: /Zeus' Conduit/ }).click();
  const statusCondition = page.locator('[data-r2b-condition="eventStatus"]');
  await statusCondition.waitFor({ state: 'visible', timeout: 5_000 });
  await statusCondition.getByLabel('Event status').selectOption('poison');
  await page.getByLabel('Content version').fill('ab-r2b-dynamic-fixtures-v1-smoke');

  const contentExportButton = page.locator('.abce-file-actions').getByRole('button', { name: 'Export JSON' });
  const contentDownloadPromise = page.waitForEvent('download', { timeout: 5_000 }).catch(() => undefined);
  await contentExportButton.click();
  const contentDownload = await contentDownloadPromise;
  assert.ok(contentDownload, `Content export did not download JSON. Studio status: ${await page.locator('.ab-studio-status').innerText()}`);
  const contentExportPath = await contentDownload.path();
  assert.ok(contentExportPath);
  const exported = JSON.parse(fs.readFileSync(contentExportPath, 'utf8'));
  const conduit = exported.battleItems.find(item => item.definitionId === 'zeus_conduit');
  const condition = conduit.tiers[0].effects.find(effect => effect.id === 'marked-storm-relay').conditions.find(entry => entry.type === 'eventStatus');
  assert.equal(condition.status, 'poison', 'Content export must include the edited, validated condition.');

  fs.mkdirSync(artifactDirectory, { recursive: true });
  const importFile = path.join(artifactDirectory, 'edited-content-import.json');
  fs.writeFileSync(importFile, JSON.stringify(exported));
  await page.locator('.abce-file-actions input[type="file"]').setInputFiles(importFile);
  await page.getByText('Draft validates against versioned content rules').waitFor({ state: 'visible', timeout: 5_000 });
  await page.getByRole('button', { name: 'Validate boards & apply content' }).click();
  await page.getByText(/Applied validated test content ab-r2b-dynamic-fixtures-v1-smoke/).waitFor({ state: 'visible', timeout: 5_000 });

  await page.getByRole('button', { name: 'Build Files', exact: true }).click();
  const build = await captureDownload(page, () => page.getByRole('button', { name: 'Export two-board JSON' }).click());
  assert.equal(build.schema, 'motm-ab-r1c1-build');
  assert.equal(build.contentVersion, 'ab-r2b-dynamic-fixtures-v1-smoke');
  fs.writeFileSync(importFile, JSON.stringify(build));
  await page.getByRole('button', { name: 'Import build JSON' }).click();
  await page.locator('input[aria-label="Import build configuration"]').setInputFiles(importFile);
  await page.locator('.ab-studio-status').getByText(/Build configuration imported against ab-r2b-dynamic-fixtures-v1-smoke/).waitFor({ state: 'visible', timeout: 5_000 });
}

async function cancelLargeSweep(page) {
  await page.evaluate(() => {
    window.__abR2bCancelWhenVisible = new Promise(resolve => {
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
  intentionalSweepCancellation = true;
  await page.getByRole('button', { name: '100 seeds' }).click({ timeout: 5_000 });
  const cancellation = await page.evaluate(() => window.__abR2bCancelWhenVisible);
  assert.equal(cancellation.clicked, true, cancellation.reason ?? 'The worker must expose an enabled Cancel button.');
  const completed = Number(cancellation.progressText.match(/\b(\d+)\/100\b/)?.[1]);
  assert.ok(Number.isSafeInteger(completed) && completed < 100, 'Cancellation must happen before the final seed completes.');
  await page.getByText(/Sweep cancelled after \d+ of 100 battles/).waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await page.locator('.ab-studio-sweep-results').count(), 0, 'Cancellation must not present a partial aggregate as complete.');
  intentionalSweepCancellation = false;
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
    localStorage.setItem('maze_of_the_minotaur_fps_r2a_save_v2', 'fps-save-sentinel-ab-r2b');
    localStorage.setItem('aether_save', 'legacy-fps-save-sentinel-ab-r2b');
    localStorage.setItem('aether_fps_mouse_sensitivity', '0.0043');
  });
  const page = await context.newPage();
  recordPageErrors(page, errors, badResponses);
  const menuUrl = `${origin}${normalizedBase}`;

  await page.goto(menuUrl, { waitUntil: 'networkidle' });
  const fpsSentinels = await readFPSKeys(page);
  assert.equal(fpsSentinels.maze_of_the_minotaur_fps_r2a_save_v2, 'fps-save-sentinel-ab-r2b');
  assert.equal(fpsSentinels.aether_save, 'legacy-fps-save-sentinel-ab-r2b');
  assert.equal(await page.getByRole('button', { name: 'New Expedition', exact: true }).isVisible(), true, 'The Expedition menu is the production root experience.');
  await capture(page, 'expedition-main-menu-1366x768.png');

  await page.goto(`${menuUrl}?mode=ab-studio`, { waitUntil: 'networkidle' });
  await page.locator('[data-ab-studio]').waitFor({ state: 'visible', timeout: 10_000 });
  assert.match(await page.locator('.ab-studio-versions').innerText(), /ab-r2b-dynamic-fixtures-v1/);
  const heroBoard = studioBoard(page, 'hero');
  const opponentBoard = studioBoard(page, 'opponent');
  assert.equal(await heroBoard.locator('[data-studio-cell]').count(), 30, 'The hero grid must remain 6×5.');
  assert.equal(await opponentBoard.locator('[data-studio-cell]').count(), 30, 'The opponent grid must remain 6×5.');
  assert.equal(await page.locator('[data-studio-stage-slot]').count(), 8, 'Both four-slot staging areas remain present.');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, '1366×768 desktop Studio must not overflow horizontally.');
  assert.deepEqual(await readFPSKeys(page), fpsSentinels, 'Opening R2B Studio must not change FPS save namespaces.');
  const imageStates = await page.locator('[data-ab-studio] img').evaluateAll(nodes => nodes.map(image => ({
    src: image.src, loaded: image.complete && image.naturalWidth > 0,
  })));
  assert.deepEqual(imageStates.filter(image => !image.loaded), [], `R2B preview assets must load: ${imageStates.filter(image => !image.loaded).map(image => image.src).join(', ')}`);
  if (normalizedBase !== '/') assert.ok(imageStates.every(image => new URL(image.src).pathname.startsWith(normalizedBase)), 'Registered assets must resolve under the configured Vite subpath.');
  await capture(page, 'studio-setup-1366x768.png');

  await selectFixture(page, 'storm-chain-linked');
  await heroBoard.press('Escape');
  const conduitCell = heroBoard.locator('[data-studio-cell][data-item-id="fixture-conduit"]').first();
  await conduitCell.waitFor({ state: 'visible', timeout: 5_000 });
  await conduitCell.click();
  const spatialPreview = page.getByTestId('ab-r2b-spatial-selector-preview');
  await spatialPreview.waitFor({ state: 'visible', timeout: 5_000 });
  const markedTarget = heroBoard.locator('[data-studio-cell][data-item-id="fixture-thunderstone"][data-r2b-selector-match]');
  assert.ok(await spatialPreview.locator('[data-r2b-spatial-match="triggerTarget"][data-item-id="fixture-thunderstone"]').count() > 0,
    'The shared spatial resolver preview must list the linked Thunderstone as an eligible extra-activation target.');
  assert.ok(await markedTarget.count() > 0, 'The matching Thunderstone footprint must be highlighted on the board.');
  assert.match(await markedTarget.first().getAttribute('data-r2b-selector-match'), /marked-storm-relay/);
  await capture(page, 'studio-spatial-target-1366x768.png');

  const linked = await runBattle(page, 'storm-chain-linked');
  const linkedResult = linked.result;
  const linkedRequests = linkedResult.events.filter(event => event.type === 'extraActivationRequested');
  const linkedExtras = extraActivationEvents(linkedResult);
  assert.ok(linkedRequests.length > 0, 'A matched Storm chain must queue an extra-activation request.');
  assert.ok(linkedExtras.length > 0, 'The real linked BattleResult must include an extra activation.');
  assert.ok(linkedResult.events.some(event => event.type === 'reactionTriggered'), 'The result must contain an accepted trigger event.');
  assert.ok(linkedResult.events.some(event => event.type === 'statusApplied' && event.data.status === 'shock'), 'The simulator must apply Shock before the conduit reaction.');
  for (const extra of linkedExtras) {
    assert.ok(linkedRequests.some(request => request.rootEventId === extra.rootEventId), 'An extra activation must retain its triggering root.');
  }
  await verifyChainInspector(page, linkedResult);
  await capture(page, 'storm-chain-replay-1366x768.png');

  const linkedBeforePlayback = JSON.parse(JSON.stringify(linkedResult));
  await page.getByRole('button', { name: 'Restart' }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: '2×', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '2×', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: '4×', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '4×', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Restart' }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const linkedAfterPlayback = await exportBattle(page);
  assert.deepEqual(linkedAfterPlayback.result, linkedBeforePlayback, 'Pause, speed and restart must not mutate or resimulate the stored result.');

  const unlinked = await runBattle(page, 'storm-chain-unlinked');
  const unlinkedResult = unlinked.result;
  assert.equal(unlinkedResult.events.filter(event => event.type === 'extraActivationRequested').length, 0, 'The unlinked layout cannot resolve a marked target.');
  assert.equal(extraActivationEvents(unlinkedResult).length, 0, 'The unlinked layout cannot activate a target item.');
  assert.notDeepEqual(unlinkedResult.events, linkedResult.events, 'The same items with different spatial links must produce different real results.');

  await page.getByRole('button', { name: 'Return to Setup' }).click();
  await selectFixture(page, 'storm-chain-linked');
  const [sweepDownload] = await Promise.all([
    page.waitForEvent('download'),
    (async () => {
      await page.getByRole('button', { name: '10 seeds' }).click();
      await page.locator('.ab-studio-sweep-results').waitFor({ state: 'visible', timeout: 30_000 });
      await page.locator('.ab-studio-sweep-results').getByRole('button', { name: 'Export JSON' }).click();
    })(),
  ]);
  const sweepFilename = await sweepDownload.path();
  assert.ok(sweepFilename, 'The worker sweep must produce its JSON report.');
  const sweep = JSON.parse(fs.readFileSync(sweepFilename, 'utf8'));
  const firstSeed = sweep.firstBattleSummary;
  assert.equal(sweep.seedCount, 10, 'The 10-seed worker sweep must complete the requested number of seeds.');
  assert.equal(sweep.attempted, 10);
  assert.equal(firstSeed.simulatorStatus, 'simulated');
  assert.equal(firstSeed.seed, linked.spec.seed);
  assert.equal(firstSeed.outcomeType, linkedResult.outcome.type);
  assert.equal(firstSeed.durationMs, linkedResult.durationMs);
  assert.deepEqual(firstSeed.itemStats, linkedResult.itemStats, 'The worker first-seed totals must equal the direct simulator result.');
  assert.ok(sweep.schemaVersion.includes('r2b'), 'The worker export must carry its versioned R2B schema.');

  await page.getByRole('button', { name: '50 seeds' }).click();
  await page.locator('.ab-studio-sweep-results').waitFor({ state: 'visible', timeout: 60_000 });
  const fiftySeedSweep = await captureDownload(page, () => page.locator('.ab-studio-sweep-results').getByRole('button', { name: 'Export JSON' }).click());
  assert.equal(fiftySeedSweep.schemaVersion, 'ab-r2b-seed-sweep-v2');
  assert.equal(fiftySeedSweep.seedCount, 50, 'The 50-seed worker sweep must complete the requested number of seeds.');
  assert.equal(fiftySeedSweep.attempted, 50);
  assert.equal(fiftySeedSweep.firstBattleSummary.seed, linked.spec.seed);
  assert.equal(fiftySeedSweep.firstBattleSummary.durationMs, linkedResult.durationMs);
  assert.deepEqual(fiftySeedSweep.firstBattleSummary.itemStats, linkedResult.itemStats, 'The 50-seed worker must preserve direct simulator parity for its first seed.');

  await cancelLargeSweep(page);
  await verifyEditorImportExport(page);
  assert.deepEqual(await readFPSKeys(page), fpsSentinels, 'Replay, worker runs, content edits and build imports must preserve FPS saves.');

  await page.getByRole('link', { name: 'Fixed Preview' }).click();
  await page.locator('.ab-battle-arena').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await page.locator('.ab-board-cell').count(), 30, 'The fixed R1C0 preview remains routable from the Studio.');
  assert.deepEqual(await readFPSKeys(page), fpsSentinels, 'The legacy R1C0 preview must leave FPS sentinels untouched.');
  await page.goto(menuUrl, { waitUntil: 'networkidle' });
  await page.locator('.expedition-menu').waitFor({ state: 'visible', timeout: 10_000 });
  assert.deepEqual(await readFPSKeys(page), fpsSentinels);
  await context.close();

  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  await touchContext.addInitScript(() => {
    localStorage.setItem('maze_of_the_minotaur_fps_r2a_save_v2', 'fps-save-sentinel-ab-r2b');
    localStorage.setItem('aether_save', 'legacy-fps-save-sentinel-ab-r2b');
    localStorage.setItem('aether_fps_mouse_sensitivity', '0.0043');
  });
  const touchPage = await touchContext.newPage();
  recordPageErrors(touchPage, errors, badResponses);
  await touchPage.goto(`${menuUrl}?mode=ab-studio`, { waitUntil: 'networkidle' });
  await touchPage.locator('[data-ab-studio]').waitFor({ state: 'visible', timeout: 10_000 });
  await touchPage.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Hero Board' }).tap();
  const touchHero = studioBoard(touchPage, 'hero');
  assert.equal(await touchHero.locator('[data-studio-cell]').count(), 30, 'Touch portrait must keep the entire R1A grid reachable.');
  await touchHero.locator('[data-studio-cell][data-item-id]').first().tap();
  assert.equal(await touchPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, '390×844 touch Studio must not overflow horizontally.');
  assert.deepEqual(await readFPSKeys(touchPage), fpsSentinels);
  await capture(touchPage, 'studio-touch-390x844.png');
  await touchPage.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Battle' }).tap();
  await touchPage.setViewportSize({ width: 844, height: 390 });
  await touchPage.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Opponent Board' }).tap();
  assert.equal(await studioBoard(touchPage, 'opponent').locator('[data-studio-cell]').count(), 30, '844×390 landscape must keep the opponent grid reachable.');
  assert.equal(await touchPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, '844×390 landscape Studio must not overflow horizontally.');
  await capture(touchPage, 'studio-touch-landscape-844x390.png');
  await touchContext.close();

  const desktopPage = await browser.newPage({ viewport: { width: 1920, height: 1080 }, acceptDownloads: true });
  recordPageErrors(desktopPage, errors, badResponses);
  await desktopPage.goto(`${menuUrl}?mode=ab-studio`, { waitUntil: 'networkidle' });
  await desktopPage.locator('[data-ab-studio]').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await desktopPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, '1920×1080 desktop Studio must not overflow horizontally.');
  await capture(desktopPage, 'studio-desktop-1920x1080.png');
  await desktopPage.close();

  if (badResponses.length || errors.length) console.log(JSON.stringify({ badResponses, errors }, null, 2));
  assert.deepEqual(badResponses, [], `Production routes returned HTTP errors: ${badResponses.join('; ')}`);
  assert.deepEqual(errors, [], `Browser reported runtime/request errors: ${errors.join('; ')}`);
  console.log(JSON.stringify({
    status: 'passed',
    productionPreview: `${menuUrl}?mode=ab-studio`,
    basePath: normalizedBase,
    linkedExtraActivations: linkedExtras.length,
    unlinkedExtraActivations: extraActivationEvents(unlinkedResult).length,
    workerSchema: sweep.schemaVersion,
    workerFirstSeedParity: true,
    completed50SeedSweep: fiftySeedSweep.attempted,
    cancellation: 'cancelled before all 100 seeds; no partial report shown',
    screenshots: fs.readdirSync(artifactDirectory).map(name => path.join(path.relative(process.cwd(), artifactDirectory), name)),
  }, null, 2));
}

async function closePreview() {
  if (browser) await browser.close().catch(() => undefined);
  if (server && server.exitCode === null && server.signalCode === null) {
    const active = server;
    await new Promise(resolve => {
      const forceKill = setTimeout(() => {
        if (active.exitCode === null && active.signalCode === null) active.kill('SIGKILL');
        resolve();
      }, 1_500);
      active.once('exit', () => { clearTimeout(forceKill); resolve(); });
      active.kill('SIGTERM');
    });
  }
}

function runProcess(command, args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', env });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(command)} exited with ${code ?? signal ?? 'unknown status'}.`));
    });
  });
}

async function runProductionSubpathPass() {
  const temporaryOutput = fs.mkdtempSync(path.join(os.tmpdir(), 'ab-r2b-subpath-'));
  const childEnv = {
    ...process.env,
    AB_R2B_BASE: '/r2b/',
    AB_R2B_OUT_DIR: temporaryOutput,
    AB_R2B_CAPTURE_FOLDER: 'subpath',
    AB_R2B_PORT: String(Number(process.env.AB_R2B_PORT || 4423) + 10),
    AB_R2B_SUBPATH_CHILD: '1',
  };

  try {
    await runProcess(process.execPath, [viteCli, 'build', '--base', '/r2b/', '--outDir', temporaryOutput, '--emptyOutDir'], process.env);
    await runProcess(process.execPath, [__filename], childEnv);
  } finally {
    fs.rmSync(temporaryOutput, { recursive: true, force: true });
  }
}

async function main() {
  try {
    await runBasePath();
  } finally {
    await closePreview();
  }

  if (normalizedBase === '/' && process.env.AB_R2B_SUBPATH_CHILD !== '1') {
    await runProductionSubpathPass();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
