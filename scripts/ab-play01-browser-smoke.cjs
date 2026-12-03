const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const basePath = process.env.AB_PLAY01_BASE || '/';
const base = `/${basePath.split('/').filter(Boolean).join('/')}${basePath === '/' ? '' : '/'}`;
const outDir = process.env.AB_PLAY01_OUT_DIR || 'dist';
const artifacts = path.resolve('artifacts/ab-play01', base === '/' ? 'root' : 'subpath');
const host = '127.0.0.1';
const firstPort = Number(process.env.AB_PLAY01_PORT || 4457);
const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
const viteCli = path.resolve('node_modules/vite/bin/vite.js');
let server;
let browser;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForServer(url) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch { /* Preview is still starting. */ }
    await wait(250);
  }
  throw new Error(`Production preview did not start at ${url}.`);
}

async function startServer() {
  for (let port = firstPort; port < firstPort + 8; port++) {
    server = spawn(process.execPath, [viteCli, 'preview', '--host', host, '--port', String(port), '--strictPort', '--outDir', outDir, '--base', base, '--bypass-lock'], {
      stdio: 'ignore', env: process.env,
    });
    const origin = `http://${host}:${port}`;
    try {
      await waitForServer(`${origin}${base}`);
      return origin;
    } catch {
      server.kill('SIGTERM');
      await wait(100);
    }
  }
  throw new Error('Could not start the production preview on a free port.');
}

async function capture(page, name) {
  fs.mkdirSync(artifacts, { recursive: true });
  const filename = path.join(artifacts, name);
  await page.screenshot({ path: filename, fullPage: false, animations: 'disabled' });
  return filename;
}

async function beginDemo(page) {
  await page.getByRole('button', { name: 'Play Autobattler Demo' }).click();
  await page.locator('.play01').waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByText('Labyrinth Raider', { exact: true }).first().waitFor({ state: 'visible', timeout: 10_000 });
}

async function startFirstFight(page) {
  assert.equal(await page.getByRole('button', { name: 'Fight', exact: true }).count(), 0, 'The fight should require approaching the visible enemy.');
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  assert.ok(await page.locator('.play-pack .play-board button:disabled').count() > 0, 'The inventory cells must be locked during the battle.');
}

async function finishFirstFight(page) {
  await page.getByRole('heading', { name: 'Venom Fang', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByRole('button', { name: 'Decline loot' }).waitFor({ state: 'visible' });
}

async function reachSecondFight(page) {
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await page.getByRole('button', { name: 'Turn right', exact: true }).click();
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await page.getByRole('button', { name: 'Forward', exact: true }).click();
  await page.getByRole('button', { name: 'Fight', exact: true }).waitFor({ state: 'visible', timeout: 5_000 });
}

async function run() {
  const errors = [];
  const badResponses = [];
  const origin = await startServer();
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  await context.addInitScript(() => {
    localStorage.setItem('maze_of_the_minotaur_fps_r2a_save_v2', '{\"isolationFixture\":\"current-save\"}');
    localStorage.setItem('aether_crawl_fps_r1_save_v1', '{\"isolationFixture\":\"legacy-save\"}');
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('response', response => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()} · ${request.failure()?.errorText}`));

  await page.goto(`${origin}${base}`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: /MAZE OF THE MINOTAUR/ }).waitFor({ state: 'visible' });
  await capture(page, '00-normal-main-menu.png');
  const saveBefore = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(key => /maze_of_the_minotaur|aether_save|aether_fps|aether_crawl_fps/i.test(key)).sort().map(key => [key, localStorage.getItem(key)])));
  assert.equal(await page.getByRole('button', { name: 'Play Autobattler Demo' }).count(), 1, 'The demo must have a normal, visible main-menu entry.');
  await beginDemo(page);
  await page.locator('.play-pack .play-board button').nth(7).click();
  await page.getByRole('button', { name: 'Rotate piece' }).click();
  await page.locator('.play-pack .play-board button').nth(0).click();
  assert.match(await page.locator('.play-pack').innerText(), /Bronze Kopis/);
  await page.locator('.play-scene canvas').waitFor({ state: 'visible' });
  await wait(300);
  const firstScene = await capture(page, '01-first-person-raider.png');

  await startFirstFight(page);
  await page.getByText('Pack locked during battle').waitFor({ state: 'visible' });
  assert.ok(await page.getByText(/Hoplite ·/).count() > 0, 'The battle panel must show simulator activation events.');
  await capture(page, '01b-live-r2b-activations.png');
  await finishFirstFight(page);
  await capture(page, '02-venom-fang-loot.png');
  await page.locator('.play-pack .play-board button').nth(9).click();
  await page.getByText('Venom Fang equipped.', { exact: false }).waitFor({ state: 'visible' });
  assert.equal(await page.locator('.play-pack .play-board button[aria-label*="Venom Fang"]').count(), 2, 'The two-cell Venom Fang must be placed once.');
  await reachSecondFight(page);
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  await page.getByRole('heading', { name: 'Passage cleared', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  assert.match(await page.locator('.play-pack').innerText(), /8\.313 \/ 64 HP/, 'Second battle must carry remaining HP and reflect the loot build.');
  const victory = await capture(page, '03-two-fights-victory.png');

  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('button', { name: 'Play Autobattler Demo' }).waitFor({ state: 'visible' });
  const saveAfter = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(key => /maze_of_the_minotaur|aether_save|aether_fps|aether_crawl_fps/i.test(key)).sort().map(key => [key, localStorage.getItem(key)])));
  assert.deepEqual(saveAfter, saveBefore, 'The demo must not alter or migrate FPS save keys.');
  await beginDemo(page);
  await startFirstFight(page);
  await finishFirstFight(page);
  await page.getByRole('button', { name: 'Decline loot' }).click();
  await reachSecondFight(page);
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  await page.getByRole('heading', { name: 'Defeat', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  const defeat = await capture(page, '04-no-loot-defeat.png');
  await page.getByRole('button', { name: 'Restart demo' }).click();
  await page.getByText('64 / 64 HP', { exact: true }).waitFor({ state: 'visible' });
  assert.equal(await page.locator('.play-compass').innerText(), 'East · 1,1', 'Restart must reset position and facing.');
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, '05-mobile-start.png');
  const mobile = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    cell: document.querySelector('.play-pack .play-board button')?.getBoundingClientRect().width,
    forward: document.querySelector('.play-controls button:nth-child(2)')?.getBoundingClientRect().height,
  }));
  assert.equal(mobile.width, mobile.clientWidth, 'Mobile layout must not overflow horizontally.');
  assert.ok(mobile.cell >= 44, `Mobile inventory cells must remain tappable. Got ${mobile.cell}px.`);
  assert.ok(mobile.forward >= 44, 'Mobile movement controls must remain tappable.');

  assert.deepEqual(errors, [], 'Production bundle should not emit browser runtime errors.');
  assert.deepEqual(badResponses, [], 'Production assets should load without HTTP errors.');
  console.log(JSON.stringify({ base, firstScene, victory, defeat, mobile, fpsSaveKeys: Object.keys(saveBefore), errors, badResponses }, null, 2));
  await browser.close();
  server.kill('SIGTERM');
}

run().catch(async error => {
  console.error(error);
  await browser?.close();
  server?.kill('SIGTERM');
  process.exitCode = 1;
});
