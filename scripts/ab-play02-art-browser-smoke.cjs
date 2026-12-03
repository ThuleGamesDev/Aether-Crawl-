const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const rawBase = process.env.AB_PLAY02_BASE || '/';
const base = `/${rawBase.split('/').filter(Boolean).join('/')}${rawBase === '/' ? '' : '/'}`;
const host = '127.0.0.1';
const firstPort = Number(process.env.AB_PLAY02_PORT || 4462);
const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
const viteCli = path.resolve('node_modules/vite/bin/vite.js');
const artifacts = path.resolve('artifacts/ab-play02', base === '/' ? 'root' : 'subpath');
let server;
let browser;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitForServer(url) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try { if ((await fetch(url)).ok) return; } catch { /* Vite is still starting. */ }
    await wait(250);
  }
  throw new Error(`Vite did not start at ${url}.`);
}

async function startServer() {
  for (let port = firstPort; port < firstPort + 8; port++) {
    server = spawn(process.execPath, [viteCli, '--host', host, '--port', String(port), '--strictPort', '--base', base], {
      stdio: 'ignore', env: process.env,
    });
    const origin = `http://${host}:${port}`;
    try { await waitForServer(`${origin}${base}`); return origin; }
    catch { server.kill('SIGTERM'); await wait(100); }
  }
  throw new Error('Could not start the isolated item-art fixture.');
}

async function capture(page, name) {
  fs.mkdirSync(artifacts, { recursive: true });
  const filename = path.join(artifacts, name);
  await page.screenshot({ path: filename, fullPage: true, animations: 'disabled' });
  return filename;
}

async function run() {
  const errors = [];
  const badResponses = [];
  const origin = await startServer();
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('response', response => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });
  page.on('requestfailed', request => errors.push(`request failed: ${request.url()} · ${request.failure()?.errorText}`));

  await page.goto(`${origin}${base}tests/fixtures/ab-play02-art.html`, { waitUntil: 'networkidle' });
  await page.getByRole('heading', { name: 'Polyomino item art' }).waitFor({ state: 'visible' });
  const sixBoard = page.getByRole('region', { name: 'Six-item footprint fixture' }).locator('.play-board');
  await page.waitForFunction(() => [...document.querySelectorAll('[aria-label="Six-item footprint fixture"] .ab-item-board-art img')]
    .length === 6 && [...document.querySelectorAll('[aria-label="Six-item footprint fixture"] .ab-item-board-art img')]
    .every(image => image.complete && image.naturalWidth > 0));

  const geometry = await sixBoard.locator('.ab-item-board-art').evaluateAll(elements => elements.map(element => {
    const image = element.querySelector('img');
    const box = element.getBoundingClientRect();
    const computed = getComputedStyle(image);
    return {
      id: element.getAttribute('data-item-id'),
      rotation: Number(element.getAttribute('data-rotation')),
      occupiedCells: JSON.parse(element.getAttribute('data-occupied-cells')),
      maskCells: JSON.parse(element.getAttribute('data-mask-cells')),
      naturalSize: [image.naturalWidth, image.naturalHeight],
      mask: computed.maskImage || computed.webkitMaskImage,
      pointerEvents: getComputedStyle(element).pointerEvents,
      bounds: { width: box.width, height: box.height },
    };
  }));
  assert.equal(geometry.length, 6, 'Each placed item must have one overlay illustration.');
  const byId = Object.fromEntries(geometry.map(item => [item.id, item]));
  assert.deepEqual(byId['fixture-kopis'].naturalSize, [128, 256]);
  assert.deepEqual(byId['fixture-xiphos'].naturalSize, [128, 384]);
  assert.deepEqual(byId['fixture-fang'].naturalSize, [128, 256]);
  assert.deepEqual(byId['fixture-aspis'].naturalSize, [256, 256]);
  assert.deepEqual(byId['fixture-flask'].naturalSize, [128, 128]);
  assert.deepEqual(byId['fixture-laurel'].naturalSize, [256, 256]);
  assert.deepEqual(byId['fixture-laurel'].maskCells, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]);
  assert.deepEqual(byId['fixture-laurel'].occupiedCells, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]);
  assert.ok(byId['fixture-laurel'].mask.includes('data:image/svg+xml'), 'The L-shape mask must be applied to its single image.');
  assert.equal(byId['fixture-laurel'].pointerEvents, 'none', 'Artwork must not intercept cell input.');
  assert.equal(await sixBoard.locator('button[data-cell="0,1"][data-item-id="fixture-flask"]').count(), 1,
    'The one-cell Flask must occupy the Laurel concavity as a separate, selectable item.');
  const clickTarget = await sixBoard.locator('button[data-cell="0,1"]').evaluate(button => {
    const box = button.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.getAttribute('data-cell');
  });
  assert.equal(clickTarget, '0,1', 'The Flask cell must remain the topmost input target.');

  const contact = await capture(page, '00-six-item-formset.png');
  const firstCell = sixBoard.locator('button[data-cell="2,0"]');
  await firstCell.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('status').getByText('Selected fixture-kopis.').waitFor({ state: 'visible' });
  assert.ok(await sixBoard.locator('button[data-cell="2,0"].selected').count() > 0, 'Keyboard activation must select the item cell.');

  const rotationSection = page.getByRole('region', { name: 'Rotation fixture' });
  const spinXiphos = rotationSection.locator('.ab-item-board-art[data-item-id="spin-xiphos"]');
  const spinAspis = rotationSection.locator('.ab-item-board-art[data-item-id="spin-aspis"]');
  const rotationEvidence = [];
  for (let turn = 0; turn < 4; turn++) {
    const item = await spinXiphos.evaluate(element => {
      const box = element.getBoundingClientRect();
      return {
        rotation: Number(element.getAttribute('data-rotation')),
        cells: JSON.parse(element.getAttribute('data-occupied-cells')),
        width: box.width,
        height: box.height,
      };
    });
    const shield = await spinAspis.evaluate(element => ({
      rotation: Number(element.getAttribute('data-rotation')),
      cells: JSON.parse(element.getAttribute('data-occupied-cells')),
    }));
    assert.equal(item.rotation, turn, `Xiphos rotation ${turn * 90}°`);
    assert.equal(shield.rotation, turn, `Aspis rotation ${turn * 90}°`);
    assert.equal(item.cells.length, 3);
    assert.equal(shield.cells.length, 4);
    if (turn % 2) assert.ok(item.width > item.height * 2, `The rotated 1×3 art must span three horizontal cells at ${turn * 90}°.`);
    else assert.ok(item.height > item.width * 2, `The 1×3 art must span three vertical cells at ${turn * 90}°.`);
    rotationEvidence.push(item);
    await capture(page, `rotation-${turn * 90}.png`);
    await rotationSection.getByRole('button', { name: 'Rotate Xiphos and Aspis' }).click();
  }

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
  });
  const mobile = await mobileContext.newPage();
  mobile.on('pageerror', error => errors.push(`mobile pageerror: ${error.message}`));
  mobile.on('console', message => { if (message.type() === 'error') errors.push(`mobile console: ${message.text()}`); });
  mobile.on('response', response => { if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`); });
  await mobile.goto(`${origin}${base}tests/fixtures/ab-play02-art.html`, { waitUntil: 'networkidle' });
  const mobileMetrics = await mobile.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    cell: document.querySelector('[aria-label="Six-item footprint fixture"] button[data-cell="0,0"]')?.getBoundingClientRect().width,
  }));
  assert.equal(mobileMetrics.width, mobileMetrics.clientWidth, 'The isolated art board must not overflow mobile.');
  assert.ok(mobileMetrics.cell >= 44, `Touch cells must remain at least 44px; received ${mobileMetrics.cell}px.`);
  await mobile.locator('[aria-label="Six-item footprint fixture"] button[data-cell="0,0"]').tap();
  await mobile.getByRole('status').getByText('Selected fixture-laurel.').waitFor({ state: 'visible' });
  const mobileScreenshot = await capture(mobile, '05-mobile-six-item-formset.png');

  assert.deepEqual(errors, [], 'The item-art UI must not emit browser runtime errors: ' + JSON.stringify({ errors, badResponses }));
  assert.deepEqual(badResponses, [], 'All local item sprites must load successfully: ' + JSON.stringify(badResponses));
  console.log(JSON.stringify({ base, contact, geometry, rotationEvidence, mobileScreenshot, mobileMetrics, errors, badResponses }, null, 2));
  await mobileContext.close();
  await context.close();
  await browser.close();
  server.kill('SIGTERM');
}

run().catch(async error => {
  console.error(error);
  await browser?.close();
  server?.kill('SIGTERM');
  process.exitCode = 1;
});
