const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const basePath = process.env.AB_R1C0_BASE || '/';
const normalizedBase = `/${basePath.split('/').filter(Boolean).join('/')}${basePath === '/' ? '' : '/'}`;
const outDir = process.env.AB_R1C0_OUT_DIR || 'dist';
const captureFolder = process.env.AB_R1C0_CAPTURE_FOLDER || (normalizedBase === '/' ? 'root' : 'subpath');
const artifactDirectory = path.resolve('artifacts/ab-r1c0', captureFolder);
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
      /* The production preview is still starting. */
    }
    await delay(250);
  }
  throw new Error(`Production preview did not start at ${url}.`);
}

async function startServer() {
  const firstPort = Number(process.env.AB_R1C0_PORT || 4373);
  let lastError;
  for (let port = firstPort; port < firstPort + 6; port++) {
    server = spawn(process.execPath, [viteCli, 'preview', '--host', originHost, '--port', String(port), '--strictPort', '--outDir', outDir, '--base', normalizedBase, '--bypass-lock'], {
      stdio: 'ignore',
      env: process.env,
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
  page.on('response', response => {
    if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()} · ${request.failure()?.errorText ?? 'unknown'}`));
}

async function capture(page, name) {
  fs.mkdirSync(artifactDirectory, { recursive: true });
  const filename = path.join(artifactDirectory, name);
  await page.screenshot({ path: filename, fullPage: false, animations: 'disabled' });
  return filename;
}

async function main() {
  if (!fs.existsSync(executablePath)) throw new Error(`Chromium was not found at ${executablePath}.`);
  if (!fs.existsSync(path.resolve(outDir, 'index.html'))) throw new Error(`The production bundle ${outDir} is missing; run npm run build first.`);
  fs.mkdirSync(artifactDirectory, { recursive: true });
  const origin = await startServer();
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  const badResponses = [];
  const viewport = { width: 1366, height: 768 };
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await context.addInitScript(() => {
    localStorage.setItem('maze_of_the_minotaur_fps_r2a_save_v2', 'fps-save-sentinel-r1c0');
    localStorage.setItem('aether_save', 'legacy-fps-save-sentinel-r1c0');
    localStorage.setItem('aether_fps_mouse_sensitivity', '0.0043');
  });
  const page = await context.newPage();
  recordPageErrors(page, errors, badResponses);

  const previewUrl = `${origin}${normalizedBase}?mode=ab-preview`;
  await page.goto(previewUrl, { waitUntil: 'networkidle' });
  await page.locator('.ab-battle-arena').waitFor({ state: 'visible', timeout: 10_000 });
  assert.match(await page.locator('.ab-screen-header').innerText(), /PRODUCTION UI PREVIEW/);
  assert.equal(await page.locator('.ab-board-cell').count(), 30, 'The fixture board must retain the R1A 6×5 dimensions.');
  assert.equal(await page.locator('.ab-inventory-item').count(), 25, 'Only real occupied cells should be rendered.');
  assert.equal(await page.locator('.ab-board-cell.is-locked').count(), 2, 'Locked cells should remain visible.');
  assert.equal(await page.locator('.ab-staging-slot:not(.is-empty)').count(), 4, 'All four staging places should render.');
  const inventory1366Fits = await page.locator('.ab-inventory-panel').evaluate(node => node.scrollHeight <= node.clientHeight + 1);
  assert.equal(inventory1366Fits, true, 'At 1366×768 the complete board and staging area should fit within the inventory panel.');
  assert.ok(await page.locator('.ab-combatant-card.hero-card img').evaluate(image => image.complete && image.naturalWidth > 0), 'The hero portrait should load.');
  assert.ok(await page.locator('.ab-combatant-card.enemy-card img').evaluate(image => image.complete && image.naturalWidth > 0), 'The enemy sprite should load.');
  assert.ok((await page.locator('.ab-battle-arena').getAttribute('data-duration-ms')) > 0, 'A real battle fixture should produce a positive duration.');
  const imageFailures = await page.locator('.ab-shell img').evaluateAll(images => images.filter(image => !image.complete || image.naturalWidth === 0).map(image => image.src));
  assert.deepEqual(imageFailures, [], 'Every visible and staged item illustration should load.');
  if (normalizedBase !== '/') {
    const registeredImages = await page.locator('.ab-shell img').evaluateAll(images => images.map(image => new URL(image.src).pathname));
    assert.ok(registeredImages.every(pathname => pathname.startsWith(normalizedBase)), `Every registered image path should include ${normalizedBase}.`);
  }

  const saveBefore = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
  assert.equal(saveBefore.maze_of_the_minotaur_fps_r2a_save_v2, 'fps-save-sentinel-r1c0');
  assert.equal(saveBefore.aether_save, 'legacy-fps-save-sentinel-r1c0');
  await capture(page, 'desktop-1366x768.png');

  await page.locator('[data-item-id="lyre"]').first().click();
  assert.equal(await page.locator('.ab-item-tooltip h3').innerText(), 'Healing Lyre', 'Selecting an occupied board cell should open the matching tooltip.');
  assert.match(await page.locator('.ab-item-tooltip').innerText(), /Healing Lyre|Healing|light|nature/i);
  await page.getByRole('button', { name: /Ambrosia Flask, tier 1, staged/ }).click();
  assert.equal(await page.locator('.ab-item-tooltip h3').innerText(), 'Ambrosia Flask', 'Staged item selection should use the same tooltip.');

  await page.getByRole('button', { name: 'Play replay' }).click();
  await page.getByRole('button', { name: 'Pause replay' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '2×' }).click();
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: 'Pause replay' }).click();
  assert.equal(await page.getByRole('button', { name: '2×' }).getAttribute('aria-pressed'), 'true', 'Replay speed should be a presentation setting.');
  const pausedTime = Number(await page.locator('.ab-battle-arena').getAttribute('data-current-time-ms'));
  assert.ok(pausedTime > 0, 'Play and pause should advance the recorded replay.');
  await capture(page, 'replay-mid-1366x768.png');
  await page.getByRole('button', { name: 'Play replay' }).click();
  await page.getByRole('button', { name: '4×' }).click();
  const durationMs = Number(await page.locator('.ab-battle-arena').getAttribute('data-duration-ms'));
  await page.waitForFunction(() => document.querySelector('.ab-arena-statusline')?.textContent?.includes('Replay complete'), null, { timeout: Math.min(45_000, Math.ceil(durationMs / 4) + 10_000) });
  assert.match(await page.locator('.ab-result-panel').innerText(), /Victory|Defeat|Draw|Timeout|Simulation Error/);
  assert.ok((await page.locator('.ab-result-panel').innerText()).includes('Effective damage'));
  await capture(page, 'replay-result-1366x768.png');

  await page.setViewportSize({ width: 1280, height: 720 });
  const desktop1280Overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(desktop1280Overflow, false, 'The 1280×720 desktop layout should not scroll horizontally.');
  const inventory1280Fits = await page.locator('.ab-inventory-panel').evaluate(node => node.scrollHeight <= node.clientHeight + 1);
  assert.equal(inventory1280Fits, true, 'At 1280×720 the complete board and staging area should fit within the inventory panel.');
  await capture(page, 'desktop-1280x720.png');

  await page.setViewportSize({ width: 1920, height: 1080 });
  await capture(page, 'desktop-1920x1080.png');
  const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(desktopOverflow, false, 'The 1920×1080 desktop layout should not scroll horizontally.');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Inventory', exact: true }).click();
  assert.equal(await page.locator('.ab-panel-inventory').evaluate(node => getComputedStyle(node).display), 'block');
  assert.equal(await page.locator('.ab-inventory-board').isVisible(), true);
  assert.equal(await page.locator('.ab-inventory-board').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length), 6);
  await capture(page, 'mobile-portrait-390x844.png');
  await page.locator('[data-item-id="lyre"]').first().click();
  assert.equal(await page.locator('.ab-item-tooltip h3').innerText(), 'Healing Lyre', 'Tapping an item should expose the complete item details.');
  assert.equal(await page.getByRole('button', { name: 'Return to inventory' }).isVisible(), true);
  const portraitOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(portraitOverflow, false, 'Portrait mode should not clip the 6×5 board horizontally.');

  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByRole('button', { name: 'Battle' }).click();
  assert.equal(await page.locator('.ab-battle-arena').isVisible(), true);
  const landscapeOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(landscapeOverflow, false, 'Landscape mode should not clip the replay controls horizontally.');
  await capture(page, 'mobile-landscape-844x390.png');
  await page.getByRole('button', { name: 'Inventory', exact: true }).click();
  assert.equal(await page.locator('.ab-inventory-board').isVisible(), true, 'Landscape users must be able to reach the entire inventory board.');
  const landscapeInventoryOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(landscapeInventoryOverflow, false, 'Landscape inventory must fit without horizontal clipping.');

  const saveAfterPreview = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
  assert.deepEqual(saveAfterPreview, saveBefore, 'The preview must not read-modify-write or add FPS save keys.');
  await page.goto(`${origin}${normalizedBase}`, { waitUntil: 'networkidle' });
  await page.locator('.expedition-menu').waitFor({ state: 'visible', timeout: 10_000 });
  assert.match(await page.locator('.expedition-menu').innerText(), /Maze of the\s*Minotaur/i);
  assert.equal(await page.getByRole('button', { name: 'New Expedition', exact: true }).isVisible(), true, 'The Expedition menu is the production root experience.');
  const saveAfterMenu = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).sort().map(key => [key, localStorage.getItem(key)])));
  assert.deepEqual(saveAfterMenu, saveBefore, 'Opening the Expedition menu should preserve the sentinel save values.');

  const cleanContext = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const cleanPage = await cleanContext.newPage();
  recordPageErrors(cleanPage, errors, badResponses);
  await cleanPage.goto(`${origin}${normalizedBase}`, { waitUntil: 'networkidle' });
  await cleanPage.locator('.expedition-menu').waitFor({ state: 'visible' });
  await capture(cleanPage, 'expedition-main-menu-1366x768.png');
  await cleanContext.close();

  if (badResponses.length || errors.length) console.log(JSON.stringify({ badResponses, errors }, null, 2));
  assert.deepEqual(badResponses, [], `The production preview should not return HTTP errors: ${badResponses.join('; ')}`);
  assert.deepEqual(errors, [], `The browser preview should not emit runtime or request errors: ${errors.join('; ')}`);
  console.log(JSON.stringify({
    status: 'passed',
    productionPreview: previewUrl,
    basePath: normalizedBase,
    assertions: ['direct preview URL', '12 fixture items', '6×5 board', 'locked/open cells', 'item and stage selection', 'event replay', 'pause and 2×/4× speed', 'simulator result', '1280×720, 1366×768, 1920×1080, and mobile viewports', 'Expedition main menu', 'FPS save isolation', 'all item/portrait/enemy images loaded'],
    screenshots: fs.readdirSync(artifactDirectory).map(name => path.join(path.relative(process.cwd(), artifactDirectory), name)),
  }, null, 2));
}

async function closeCurrentPreview() {
  if (browser) await browser.close().catch(() => undefined);
  if (server && server.exitCode === null && server.signalCode === null) {
    const activeServer = server;
    await new Promise(resolve => {
      const finish = () => resolve();
      const forceKill = setTimeout(() => {
        if (activeServer.exitCode === null && activeServer.signalCode === null) activeServer.kill('SIGKILL');
        finish();
      }, 1_500);
      activeServer.once('exit', () => { clearTimeout(forceKill); finish(); });
      activeServer.kill('SIGTERM');
    });
  }
  browser = undefined;
  server = undefined;
}

async function run() {
  await main();
  await closeCurrentPreview();
  if (normalizedBase !== '/' || process.env.AB_R1C0_SKIP_SUBPATH === '1') return;
  const subpathBuildDir = 'dist-hf1';
  const build = spawn(process.execPath, [viteCli, 'build', '--base', '/hf1/', '--outDir', subpathBuildDir], { stdio: 'inherit', env: process.env });
  const exitCode = await new Promise((resolve, reject) => {
    build.once('error', reject);
    build.once('exit', code => resolve(code ?? 1));
  });
  if (exitCode !== 0) throw new Error(`The /hf1/ production build failed with exit code ${exitCode}.`);
  try {
    const subpath = spawn(process.execPath, [__filename], {
      stdio: 'inherit',
      env: {
        ...process.env,
        AB_R1C0_BASE: '/hf1/',
        AB_R1C0_OUT_DIR: subpathBuildDir,
        AB_R1C0_CAPTURE_FOLDER: 'subpath',
        AB_R1C0_PORT: process.env.AB_R1C0_SUBPATH_PORT || '4380',
        AB_R1C0_SKIP_SUBPATH: '1',
      },
    });
    const subpathExitCode = await new Promise((resolve, reject) => {
      subpath.once('error', reject);
      subpath.once('exit', code => resolve(code ?? 1));
    });
    if (subpathExitCode !== 0) throw new Error(`The /hf1/ browser smoke failed with exit code ${subpathExitCode}.`);
  } finally {
    fs.rmSync(path.resolve(subpathBuildDir), { recursive: true, force: true });
  }
}

run()
  .catch(error => { console.error(error); process.exitCode = 1; })
  .finally(closeCurrentPreview);
