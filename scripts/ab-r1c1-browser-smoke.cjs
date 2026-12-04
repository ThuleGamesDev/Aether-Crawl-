const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const basePath = process.env.AB_R1C1_BASE || '/';
const normalizedBase = `/${basePath.split('/').filter(Boolean).join('/')}${basePath === '/' ? '' : '/'}`;
const outDir = process.env.AB_R1C1_OUT_DIR || 'dist';
const captureFolder = process.env.AB_R1C1_CAPTURE_FOLDER || (normalizedBase === '/' ? 'root' : 'subpath');
const artifactDirectory = path.resolve('artifacts/ab-r1c1', captureFolder);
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
  const firstPort = Number(process.env.AB_R1C1_PORT || 4393);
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
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()} · ${JSON.stringify(message.location())}`); });
  page.on('response', response => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()} · ${request.failure()?.errorText ?? 'unknown'}`));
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

async function readBoardItems(board) {
  return board.locator('[data-studio-cell][data-item-id]').evaluateAll(cells => cells.map(cell => ({
    id: cell.getAttribute('data-item-id'), x: cell.getAttribute('data-cell-x'), y: cell.getAttribute('data-cell-y'),
  })).sort((a, b) => String(a.id).localeCompare(String(b.id)) || String(a.x).localeCompare(String(b.x)) || String(a.y).localeCompare(String(b.y))));
}

async function firstOpenCoordinates(board) {
  const cell = board.locator('[data-studio-cell].is-open:not([data-item-id])').first();
  await cell.waitFor({ state: 'visible', timeout: 5_000 });
  return {
    x: await cell.getAttribute('data-cell-x'),
    y: await cell.getAttribute('data-cell-y'),
  };
}

function boardCell(board, point) {
  return board.locator(`[data-studio-cell][data-cell-x="${point.x}"][data-cell-y="${point.y}"]`);
}

async function openCellCount(board) {
  return board.locator('[data-studio-cell].is-open:not([data-item-id])').count();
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
    localStorage.setItem('maze_of_the_minotaur_fps_r2a_save_v2', 'fps-save-sentinel-ab-r1c1');
    localStorage.setItem('aether_save', 'legacy-fps-save-sentinel-ab-r1c1');
    localStorage.setItem('aether_fps_mouse_sensitivity', '0.0043');
  });
  const page = await context.newPage();
  recordPageErrors(page, errors, badResponses);
  const menuUrl = `${origin}${normalizedBase}`;
  await page.goto(menuUrl, { waitUntil: 'networkidle' });
  const fpsSentinels = await readFPSKeys(page);

  await page.goto(`${menuUrl}?mode=ab-studio&package=r2a`, { waitUntil: 'networkidle' });
  await page.locator('[data-ab-studio]').waitFor({ state: 'visible', timeout: 10_000 });
  assert.match(await page.locator('.ab-studio-header').innerText(), /DEVELOPMENT STUDIO/i);
  const heroBoard = page.locator('[data-studio-board="hero"]');
  const opponentBoard = page.locator('[data-studio-board="opponent"]');
  assert.equal(await heroBoard.locator('[data-studio-cell]').count(), 30, 'Hero board must be the real R1A 6×5 grid.');
  assert.equal(await opponentBoard.locator('[data-studio-cell]').count(), 30, 'Opponent board must be independent and use the 6×5 R1A grid.');
  assert.equal(await page.locator('[data-studio-stage-slot]').count(), 8, 'Each combatant must show the four real staging places.');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Desktop studio should not scroll horizontally.');
  const initialStudioStorage = await readFPSKeys(page);
  assert.deepEqual(initialStudioStorage, fpsSentinels, 'Opening the studio must not alter FPS save keys.');

  await capture(page, 'studio-desktop-1366x768.png');
  const initialImages = await page.locator('[data-ab-studio] img').evaluateAll(images => images.map(image => ({ src: image.src, loaded: image.complete && image.naturalWidth > 0 })));
  const imageDescriptions = await page.locator('[data-ab-studio] img').evaluateAll(images => images.map(image => ({ alt: image.alt, src: image.src })));
  assert.ok(imageDescriptions.some(image => image.alt === 'Theseus portrait'), 'The hero class portrait should be present.');
  assert.ok(imageDescriptions.some(image => image.alt === 'Bronze Gateward portrait'), 'The opponent artwork should be present.');
  assert.deepEqual(initialImages.filter(image => !image.loaded), [], `Studio artwork should load: ${initialImages.filter(image => !image.loaded).map(image => image.src).join(', ')}`);
  if (normalizedBase !== '/') assert.ok(initialImages.every(image => new URL(image.src).pathname.startsWith(normalizedBase)), 'All images should resolve beneath the configured Vite base path.');

  // Create different live test builds by placing a new item on each independent R1A board.
  await page.getByLabel('Hero item catalog').selectOption({ label: 'Cinder Charm' });
  await heroBoard.locator('[data-studio-action="add-item"]').click();
  const heroPlace = await firstOpenCoordinates(heroBoard);
  await boardCell(heroBoard, heroPlace).click();
  const heroAddedId = await boardCell(heroBoard, heroPlace).getAttribute('data-item-id');
  assert.ok(heroAddedId && heroAddedId.includes('cinder'), 'Catalog placement should create a uniquely identified instance.');

  // Free the Aspis cells and rotate the real multi-cell Gateward Dory into a horizontal footprint.
  await opponentBoard.locator('[data-studio-cell][data-item-id="gateward-aspis"]').first().click();
  await opponentBoard.getByRole('button', { name: 'Move selected item to staging' }).click();
  assert.equal(await opponentBoard.getByRole('button', { name: 'Bronze Aspis, tier 1, staged' }).count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await opponentBoard.locator('[aria-pressed="true"]').count(), 0, 'Escape should clear a staged-item selection before selecting another board item.');
  const gatewardDory = opponentBoard.locator('[data-studio-cell][data-item-id="gateward-dory"]');
  const gatewardDoryBefore = await gatewardDory.evaluateAll(cells => cells.map(cell => `${cell.getAttribute('data-cell-x')},${cell.getAttribute('data-cell-y')}`).sort());
  await boardCell(opponentBoard, { x: 0, y: 3 }).click();
  await opponentBoard.getByRole('button', { name: 'Rotate selected item' }).click();
  const applyDoryRotation = opponentBoard.getByRole('button', { name: 'Apply rotation' });
  if (!await applyDoryRotation.isVisible().catch(() => false)) {
    throw new Error(`Gateward Dory rotation preview was not valid: ${await opponentBoard.locator('.ab-studio-inventory-status').innerText()}`);
  }
  await applyDoryRotation.click();
  const gatewardDoryAfter = await opponentBoard.locator('[data-studio-cell][data-item-id="gateward-dory"]').evaluateAll(cells => cells.map(cell => `${cell.getAttribute('data-cell-x')},${cell.getAttribute('data-cell-y')}`).sort());
  assert.notDeepEqual(gatewardDoryAfter, gatewardDoryBefore, 'A real multi-cell Dory rotation should change occupied board coordinates.');
  assert.deepEqual(gatewardDoryAfter, ['0,3', '1,3', '2,3', '3,3'], 'The rotated Dory should render its true horizontal line footprint around the grabbed cell.');

  await page.getByLabel('Opponent item catalog').selectOption({ label: 'Cinder Charm' });
  await opponentBoard.locator('[data-studio-action="add-item"]').click();
  const opponentPlace = await firstOpenCoordinates(opponentBoard);
  await boardCell(opponentBoard, opponentPlace).click();
  const opponentAddedId = await boardCell(opponentBoard, opponentPlace).getAttribute('data-item-id');
  assert.ok(opponentAddedId && opponentAddedId.includes('cinder'), 'Opponent catalog placement should update only the opponent inventory.');
  assert.equal(await heroBoard.locator(`[data-item-id="${opponentAddedId}"]`).count(), 0, 'Opponent instance IDs must not leak onto the hero board.');

  // Pointer drag is a real board action; dropping across sides must leave both inventories untouched.
  const crossBoardHeroBefore = await readBoardItems(heroBoard);
  const crossBoardOpponentBefore = await readBoardItems(opponentBoard);
  const crossBoardSource = heroBoard.locator(`[data-studio-cell][data-item-id="${heroAddedId}"]`).first();
  const crossBoardTargetPoint = await firstOpenCoordinates(opponentBoard);
  await crossBoardSource.dragTo(boardCell(opponentBoard, crossBoardTargetPoint), { steps: 6 });
  assert.deepEqual(await readBoardItems(heroBoard), crossBoardHeroBefore, 'A cross-board drag must not mutate the source board.');
  assert.deepEqual(await readBoardItems(opponentBoard), crossBoardOpponentBefore, 'A cross-board drag must not duplicate or relocate the item onto the other side.');

  // Escape during an active pointer gesture must discard the transient move and selection.
  const escapeHeroBefore = await readBoardItems(heroBoard);
  const escapeSourceCell = heroBoard.locator(`[data-studio-cell][data-item-id="${heroAddedId}"]`).first();
  const escapeTargetPoint = await firstOpenCoordinates(heroBoard);
  const escapeSourceBox = await escapeSourceCell.boundingBox();
  const escapeTargetBox = await boardCell(heroBoard, escapeTargetPoint).boundingBox();
  assert.ok(escapeSourceBox && escapeTargetBox);
  await page.mouse.move(escapeSourceBox.x + escapeSourceBox.width / 2, escapeSourceBox.y + escapeSourceBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(escapeTargetBox.x + escapeTargetBox.width / 2, escapeTargetBox.y + escapeTargetBox.height / 2, { steps: 6 });
  await page.keyboard.press('Escape');
  assert.equal(await heroBoard.locator('[data-studio-cell][aria-pressed="true"]').count(), 0, 'Escape should immediately clear selection while the pointer gesture is active.');
  await page.mouse.up();
  assert.deepEqual(await readBoardItems(heroBoard), escapeHeroBefore, 'Escape should cancel a pointer move without committing its preview.');
  assert.equal(await heroBoard.locator('[data-studio-cell][aria-pressed="true"]').count(), 0, 'Escape should clear the active item selection.');

  // Keyboard navigation stays within the board that owns focus.
  const opponentKeyboardOrigin = boardCell(opponentBoard, { x: 0, y: 0 });
  await opponentKeyboardOrigin.focus();
  await page.keyboard.press('ArrowRight');
  const opponentKeyboardTarget = boardCell(opponentBoard, { x: 1, y: 0 });
  assert.equal(await opponentKeyboardTarget.evaluate(node => document.activeElement === node), true, 'Arrow-key focus should remain inside the focused opponent board.');

  // Move, rotate, undo and redo using actual board controls.
  await heroBoard.locator(`[data-studio-cell][data-item-id="${heroAddedId}"]`).first().click();
  const moveTo = await firstOpenCoordinates(heroBoard);
  await boardCell(heroBoard, moveTo).click();
  assert.equal(await boardCell(heroBoard, moveTo).getAttribute('data-item-id'), heroAddedId, 'Selecting an item and an open cell should commit an R1A move.');
  await heroBoard.getByRole('button', { name: 'Undo last inventory edit' }).click();
  assert.equal(await boardCell(heroBoard, heroPlace).getAttribute('data-item-id'), heroAddedId, 'Undo should restore the prior immutable board state.');
  await heroBoard.getByRole('button', { name: 'Redo inventory edit' }).click();
  assert.equal(await boardCell(heroBoard, moveTo).getAttribute('data-item-id'), heroAddedId, 'Redo should restore the moved item.');
  await heroBoard.getByRole('button', { name: 'Rotate selected item' }).click();
  await heroBoard.getByRole('button', { name: 'Apply rotation' }).click();
  assert.equal(await heroBoard.locator(`[data-studio-cell][data-item-id="${heroAddedId}"]`).count(), 1, 'A successful rotation should retain a single item instance.');

  // Duplicate the catalog item and swap the two dots by targeting the occupied cell.
  await heroBoard.locator('[data-studio-action="add-item"]').click();
  const secondPlace = await firstOpenCoordinates(heroBoard);
  await boardCell(heroBoard, secondPlace).click();
  const secondId = await boardCell(heroBoard, secondPlace).getAttribute('data-item-id');
  assert.ok(secondId && secondId !== heroAddedId);
  const firstDotCell = heroBoard.locator(`[data-studio-cell][data-item-id="${heroAddedId}"]`).first();
  const firstDotPosition = {
    x: await firstDotCell.getAttribute('data-cell-x'),
    y: await firstDotCell.getAttribute('data-cell-y'),
  };
  await firstDotCell.click();
  assert.equal(await boardCell(heroBoard, firstDotPosition).getAttribute('data-item-id'), secondId, 'Clicking another occupied cell should atomically swap compatible items.');
  assert.equal(await boardCell(heroBoard, secondPlace).getAttribute('data-item-id'), heroAddedId);

  // Verify a full staging rejection, then free and refill a slot without losing the item.
  const selectedDotCell = heroBoard.locator(`[data-studio-cell][data-item-id="${secondId}"]`).first();
  await selectedDotCell.click();
  await heroBoard.getByRole('button', { name: 'Move selected item to staging' }).click();
  assert.match(await heroBoard.locator('.ab-studio-inventory-status').innerText(), /STAGING_FULL/i);
  assert.equal(await heroBoard.locator(`[data-studio-cell][data-item-id="${secondId}"]`).count(), 1, 'A failed full-staging operation must retain its item.');
  await heroBoard.getByRole('button', { name: 'Ambrosia Flask, tier 1, staged' }).click();
  const transferTarget = await firstOpenCoordinates(heroBoard);
  await boardCell(heroBoard, transferTarget).click();
  assert.equal(await heroBoard.locator('[data-studio-stage-slot].is-empty').count(), 1, 'Transferring a staged item to the board should free one real slot.');
  await heroBoard.getByRole('button', { name: 'Move selected item to staging' }).click();
  assert.equal(await heroBoard.locator('[data-studio-stage-slot].is-empty').count(), 0, 'Board-to-staging should use the freed slot.');
  const stagedAmbrosia = heroBoard.getByRole('button', { name: 'Ambrosia Flask, tier 1, staged' });
  await stagedAmbrosia.click();
  const protectedTarget = heroBoard.locator('[data-studio-cell][data-item-id="storm-xiphos"]').first();
  await protectedTarget.click();
  assert.match(await heroBoard.locator('.ab-studio-inventory-status').innerText(), /OVERLAP/i, 'An invalid staged drop should report the real R1A conflict.');
  assert.equal(await heroBoard.getByRole('button', { name: 'Ambrosia Flask, tier 1, staged' }).count(), 1, 'A failed staged drop must not consume the instance.');
  await capture(page, 'studio-two-builds-1366x768.png');

  // Author and apply a valid data-only content change, then reject disconnected geometry.
  await page.locator('.ab-studio-nav').getByRole('button', { name: 'Item Studio', exact: true }).click();
  const beforeInvalidContent = {
    version: await page.locator('.ab-studio-versions').innerText(),
    hero: await readBoardItems(heroBoard),
    opponent: await readBoardItems(opponentBoard),
  };
  const malformedContent = page.locator('.abce-file-actions input[type="file"]');
  await malformedContent.setInputFiles({ name: 'invalid-content.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  assert.match(await page.getByRole('alert').last().innerText(), /malformed JSON|Import failed/i);
  assert.equal(await page.locator('.ab-studio-versions').innerText(), beforeInvalidContent.version, 'Rejected content import must leave the applied package unchanged.');
  assert.deepEqual(await readBoardItems(heroBoard), beforeInvalidContent.hero, 'Rejected content import must not change hero placements.');
  assert.deepEqual(await readBoardItems(opponentBoard), beforeInvalidContent.opponent, 'Rejected content import must not change opponent placements.');

  const versionInput = page.getByLabel('Content version');
  await versionInput.fill('ab-r1b-fixtures-studio-v2');
  await versionInput.press('Tab');
  await page.getByLabel('Display name').fill('Bronze Xiphos Studio');
  await page.getByLabel('Display name').press('Tab');
  await page.getByRole('button', { name: 'Validate boards & apply content' }).click();
  await page.locator('.ab-studio-versions').getByText(/ab-r1b-fixtures-studio-v2/).waitFor({ state: 'visible', timeout: 5_000 });
  assert.match(await page.locator('.abce-validation').innerText(), /Applied: ab-r1b-fixtures-studio-v2/);
  await page.getByRole('button', { name: 'Shape cell 5, 5' }).click();
  assert.match(await page.getByRole('alert').last().innerText(), /DISCONNECTED_CELLS|orthogonally connected/i);
  assert.equal(await page.getByRole('button', { name: 'Apply geometry' }).isDisabled(), true, 'Invalid footprint geometry cannot be committed.');
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await capture(page, 'studio-item-editor-1366x768.png');

  // Download and re-import actual versioned files; imports remain validated and offline.
  const [contentDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const contentFile = await contentDownload.path();
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Import JSON' }).click(),
  ]);
  await fileChooser.setFiles(contentFile);
  await expectStatus(page, /Validated content draft .* imported as test data/i);

  await page.locator('.ab-studio-nav').getByRole('button', { name: 'Build Files', exact: true }).click();
  const [buildDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export two-board JSON' }).click(),
  ]);
  const buildFile = await buildDownload.path();
  await page.getByRole('button', { name: 'Import build JSON' }).click();
  await page.locator('input[aria-label="Import build configuration"]').setInputFiles(buildFile);
  await expectStatus(page, /Build configuration imported against ab-r1b-fixtures-studio-v2/i);
  const beforeInvalidBuild = {
    seed: await page.locator('.ab-studio-exchange-meta').innerText(),
    hero: await readBoardItems(heroBoard),
    opponent: await readBoardItems(opponentBoard),
  };
  await page.locator('input[aria-label="Import build configuration"]').setInputFiles({
    name: 'invalid-build.json', mimeType: 'application/json', buffer: Buffer.from('{"schema":"wrong","version":9}'),
  });
  await expectStatus(page, /Build import rejected/i);
  assert.equal(await page.locator('.ab-studio-exchange-meta').innerText(), beforeInvalidBuild.seed, 'Rejected build import must preserve the seed and content references.');
  assert.deepEqual(await readBoardItems(heroBoard), beforeInvalidBuild.hero, 'Rejected build import must preserve hero placements.');
  assert.deepEqual(await readBoardItems(opponentBoard), beforeInvalidBuild.opponent, 'Rejected build import must preserve opponent placements.');

  // Run once through the real build and simulator APIs, then interact only with its immutable replay.
  await page.locator('.ab-studio-nav').getByRole('button', { name: 'Battle', exact: true }).click();
  await page.getByLabel('Battle seed').fill('4294967295');
  await page.getByLabel('Battle seed').press('Enter');
  await page.getByRole('button', { name: 'Run Battle' }).click();
  await page.getByRole('heading', { name: 'Battle Replay' }).waitFor({ state: 'visible', timeout: 15_000 });
  assert.match(await page.locator('.ab-studio-replay-topline').innerText(), /4294967295/);
  assert.equal(await page.locator('[aria-label="Theseus item activation timers"]').count(), 1);
  assert.equal(await page.locator('[aria-label="Bronze Gateward item activation timers"]').count(), 1);
  assert.equal(await page.locator('[data-studio-board="hero"] [role="grid"]').getAttribute('aria-readonly'), 'true', 'Both boards must be locked throughout replay.');
  assert.equal(await page.locator('[data-studio-board="opponent"] [role="grid"]').getAttribute('aria-readonly'), 'true');
  assert.match(await page.locator('[aria-label="Battle result"]').innerText(), /Victory|Defeat|Draw|Timeout|Simulation Error/);
  const [battleDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export Battle JSON' }).click(),
  ]);
  const directBattlePath = await battleDownload.path();
  const directBattle = JSON.parse(fs.readFileSync(directBattlePath, 'utf8'));
  assert.equal(directBattle.spec.seed, 0xffff_ffff, 'The battle export should retain the entered uint32 seed.');
  await capture(page, 'studio-replay-start-1366x768.png');
  const currentTime = page.locator('.ab-studio-arena-center strong');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForTimeout(150);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  assert.ok((await currentTime.innerText()).trim() !== '00:00.000', 'Play and pause should advance the recorded simulator clock.');
  await page.getByRole('button', { name: '2×', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '2×', exact: true }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: '4×', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '4×', exact: true }).getAttribute('aria-pressed'), 'true');
  const replaySeek = page.getByLabel('Seek battle replay');
  await replaySeek.focus();
  await replaySeek.press('Home');
  assert.equal((await currentTime.innerText()).trim(), '00:00.000', 'Seeking should only change the playback position.');
  await page.getByRole('button', { name: 'Restart', exact: true }).click();
  await page.getByRole('button', { name: 'Return to Setup' }).click();
  await page.waitForFunction(() => document.querySelector('[data-studio-board="hero"] [role="grid"]')?.getAttribute('aria-readonly') === 'false', null, { timeout: 5_000 });
  assert.equal(await page.locator('[data-studio-board="hero"] [role="grid"]').getAttribute('aria-readonly'), 'false', 'Returning to setup should unlock both board states.');
  assert.equal(await page.locator('[data-studio-board="opponent"] [role="grid"]').getAttribute('aria-readonly'), 'false');

  // Complete a small sample and cancel a larger one to cover both worker paths.
  await page.getByRole('button', { name: '10 seeds' }).click();
  await page.getByText('10 seeds · denominator 10', { exact: false }).waitFor({ state: 'visible', timeout: 30_000 });
  assert.match(await page.locator('.ab-studio-sweep-results').innerText(), /valid completed/);
  const [sweepDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('.ab-studio-sweep-downloads').getByRole('button', { name: 'Export JSON' }).click(),
  ]);
  const sweepPath = await sweepDownload.path();
  const sweepReport = JSON.parse(fs.readFileSync(sweepPath, 'utf8'));
  const firstSeedSummary = sweepReport.firstBattleSummary;
  assert.ok(firstSeedSummary, 'The aggregate worker report should carry a compact first-seed cross-check.');
  assert.equal(sweepReport.seeds[0], directBattle.spec.seed, 'The worker sweep and direct run must use the exact same first seed.');
  assert.equal(firstSeedSummary.seed, directBattle.spec.seed);
  assert.equal(firstSeedSummary.simulatorStatus, 'simulated');
  assert.equal(firstSeedSummary.durationMs, directBattle.result.durationMs, 'The worker sample duration must match the direct simulator result.');
  assert.equal(firstSeedSummary.outcomeType, directBattle.result.outcome.type, 'The worker sample outcome must match the direct result.');
  if (directBattle.result.outcome.type === 'victory') assert.equal(firstSeedSummary.winnerId, directBattle.result.outcome.winnerId);
  assert.deepEqual(firstSeedSummary.itemStats, directBattle.result.itemStats, 'The worker per-item summary must match the actual first battle.');
  await page.getByRole('button', { name: '100 seeds' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).waitFor({ state: 'visible', timeout: 5_000 });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByText(/Sweep cancelled after/i).waitFor({ state: 'visible', timeout: 15_000 });
  assert.equal(await page.locator('.ab-studio-sweep-results').count(), 0, 'Partial cancelled output must not be presented as a completed sample.');

  // Desktop size sweep and both mobile orientations; both boards and each editor remain reachable.
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(viewport);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${viewport.width}×${viewport.height} should not overflow horizontally.`);
    await capture(page, `studio-desktop-${viewport.width}x${viewport.height}.png`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Hero Board' }).click();
  assert.equal(await page.locator('[data-studio-board="hero"]').isVisible(), true);
  assert.equal(await page.locator('[data-studio-board="hero"] [data-studio-cell]').count(), 30);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Portrait mode should not clip the 6×5 board.');
  await capture(page, 'studio-mobile-portrait-390x844.png');
  await page.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Opponent Board' }).click();
  assert.equal(await page.locator('[data-studio-board="opponent"]').isVisible(), true, 'Mobile users must be able to edit the opponent board.');
  await page.locator('.ab-studio-nav').getByRole('button', { name: 'Item Studio', exact: true }).click();
  await page.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Item Studio' }).click();
  assert.equal(await page.locator('[aria-label="Item content studio"]').isVisible(), true, 'Mobile users must be able to inspect content tools.');
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator('.ab-studio-nav').getByRole('button', { name: 'Battle', exact: true }).click();
  await page.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Battle' }).click();
  assert.equal(await page.locator('.ab-studio-battle-sandbox').isVisible(), true, 'Mobile landscape must keep the battle panel reachable.');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'Landscape mode should not overflow horizontally.');
  await capture(page, 'studio-mobile-landscape-844x390.png');

  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  try {
    const touchPage = await touchContext.newPage();
    recordPageErrors(touchPage, errors, badResponses);
    await touchPage.goto(`${menuUrl}?mode=ab-studio&package=r2a`, { waitUntil: 'networkidle' });
    await touchPage.locator('[data-ab-studio]').waitFor({ state: 'visible', timeout: 10_000 });
    await touchPage.locator('.ab-studio-mobile-nav').getByRole('button', { name: 'Hero Board' }).tap();
    const touchBoard = touchPage.locator('[data-studio-board="hero"]');
    const stagedFixture = touchBoard.getByRole('button', { name: 'Restorative Draught, tier 1, staged' });
    assert.equal(await stagedFixture.count(), 1, 'The fixture should include a staged one-cell item for touch placement.');
    await stagedFixture.tap();
    const initialTouchCell = await firstOpenCoordinates(touchBoard);
    await boardCell(touchBoard, initialTouchCell).tap();
    const touchId = await boardCell(touchBoard, initialTouchCell).getAttribute('data-item-id');
    assert.equal(touchId, 'restorative-draught', 'A touch tap should transfer the fixture item from staging onto the board.');
    const touchBefore = await readBoardItems(touchBoard);
    const touchSource = touchBoard.locator(`[data-studio-cell][data-item-id="${touchId}"]`).first();
    await touchSource.tap();
    assert.equal(await touchBoard.locator('[data-studio-cell][aria-pressed="true"]').count(), 1, 'A touch tap should select the existing board item.');
    const touchTarget = await firstOpenCoordinates(touchBoard);
    assert.equal(await boardCell(touchBoard, touchTarget).getAttribute('data-item-id'), null, 'The touch destination should be open.');
    await boardCell(touchBoard, touchTarget).tap();
    const touchAfter = await readBoardItems(touchBoard);
    assert.notDeepEqual(touchAfter, touchBefore, 'A second touch tap should move the selected existing board item.');
    assert.equal(await boardCell(touchBoard, touchTarget).getAttribute('data-item-id'), 'restorative-draught');
    assert.equal(touchAfter.filter(item => item.id === 'restorative-draught').length, 1, 'Touch placement must retain the fixture item instance.');
  } finally {
    await touchContext.close();
  }

  const afterStudio = await readFPSKeys(page);
  assert.deepEqual(afterStudio, fpsSentinels, 'Studio editing, import/export, replay and sweeps must not read or write FPS save namespaces.');

  // The original fixed preview remains directly routable and is still independent of the FPS menu.
  await page.goto(`${menuUrl}?mode=ab-preview`, { waitUntil: 'networkidle' });
  await page.locator('.ab-battle-arena').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await page.locator('.ab-board-cell').count(), 30);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false);
  const afterPreview = await readFPSKeys(page);
  assert.deepEqual(afterPreview, fpsSentinels, 'Fixed preview must preserve FPS saves.');
  await page.goto(menuUrl, { waitUntil: 'networkidle' });
  await page.locator('.expedition-menu').waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal(await page.getByRole('button', { name: 'New Expedition', exact: true }).isVisible(), true, 'The Expedition menu is the production root experience.');
  const afterMenu = await readFPSKeys(page);
  assert.deepEqual(afterMenu, fpsSentinels, 'Opening the Expedition menu should preserve the sentinel save values.');
  await capture(page, 'expedition-main-menu-1366x768.png');

  if (badResponses.length || errors.length) console.log(JSON.stringify({ badResponses, errors }, null, 2));
  assert.deepEqual(badResponses, [], `Production routes should not return HTTP errors: ${badResponses.join('; ')}`);
  assert.deepEqual(errors, [], `Production routes should not emit runtime or request errors: ${errors.join('; ')}`);
  console.log(JSON.stringify({
    status: 'passed',
    productionPreview: `${menuUrl}?mode=ab-studio&package=r2a`,
    basePath: normalizedBase,
    assertions: [
      'direct lazy studio URL and original fixture preview', 'independent 6×5 R1A boards and staging areas',
      'catalog place, move, rotate, swap, undo/redo, stage, transfer, invalid-drop and full-staging rollback',
      'content authoring, geometry rejection, atomic apply, offline JSON import/export',
      'validated two-board build import/export', 'real R1B battle, immutable replay controls and result',
      'worker seed sweep completion and cancellation', 'FPS save isolation',
      'desktop 1280×720, 1366×768, 1920×1080; mobile 390×844 and 844×390; touch select-and-move at 390×844', 'Vite base path asset routing',
    ],
    screenshots: fs.readdirSync(artifactDirectory).map(name => path.join(path.relative(process.cwd(), artifactDirectory), name)),
  }, null, 2));
  await context.close();
}

async function expectStatus(page, pattern) {
  await page.locator('.ab-studio-status').filter({ hasText: pattern }).waitFor({ state: 'visible', timeout: 5_000 });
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
  if (normalizedBase !== '/' || process.env.AB_R1C1_SKIP_SUBPATH === '1') return;
  const subpathBuildDir = 'dist-ab-r1c1-hf1';
  const build = spawn(process.execPath, [viteCli, 'build', '--base', '/hf1/', '--outDir', subpathBuildDir], { stdio: 'inherit', env: process.env });
  const exitCode = await new Promise((resolve, reject) => {
    build.once('error', reject);
    build.once('exit', code => resolve(code ?? 1));
  });
  if (exitCode !== 0) throw new Error(`The /hf1/ production build failed with exit code ${exitCode}.`);
  const subpath = spawn(process.execPath, [__filename], {
    stdio: 'inherit',
    env: { ...process.env, AB_R1C1_BASE: '/hf1/', AB_R1C1_OUT_DIR: subpathBuildDir, AB_R1C1_CAPTURE_FOLDER: 'subpath', AB_R1C1_PORT: process.env.AB_R1C1_SUBPATH_PORT || '4399', AB_R1C1_SKIP_SUBPATH: '1' },
  });
  const subpathExit = await new Promise((resolve, reject) => {
    subpath.once('error', reject);
    subpath.once('exit', code => resolve(code ?? 1));
  });
  if (subpathExit !== 0) throw new Error(`The /hf1/ browser acceptance failed with exit code ${subpathExit}.`);
}

run().catch(async error => {
  await closeCurrentPreview();
  console.error(error);
  process.exitCode = 1;
});
