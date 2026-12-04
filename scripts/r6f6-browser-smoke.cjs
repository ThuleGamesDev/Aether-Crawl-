// R6F6 current runtime browser smoke. The legacy v2 migration contract remains covered by fpsR2A unit tests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const repositoryRoot = process.cwd();
const port = Number(process.env.R6F6_PORT || 5199);
const origin = `http://127.0.0.1:${port}`;
const outputDirectory = path.resolve(process.env.R6F6_OUT || 'artifacts/r6f6-browser-smoke');
const saveKey = 'maze_of_the_minotaur_fps_r2a_save_v2';
const renderQualityKey = 'aether_fps_render_quality_r6f1';
const report = { status: 'running', checks: [], errors: [], httpErrors: [], screenshots: [] };
let server;
let browser;

function record(check, detail) {
  report.checks.push({ check, detail });
  console.log(JSON.stringify({ check, detail }));
}

function writeReport() {
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(path.join(outputDirectory, 'report.json'), JSON.stringify(report, null, 2));
}

async function screenshot(page, name) {
  const file = path.join(outputDirectory, name);
  await page.screenshot({ path: file, fullPage: true, animations: 'disabled' });
  report.screenshots.push(file);
}

(async () => {
  fs.mkdirSync(outputDirectory, { recursive: true });
  const { createServer } = await import(path.join(repositoryRoot, 'node_modules/vite/dist/node/index.js'));
  server = await createServer({ root: repositoryRoot, mode: 'legacy-fps-qa', server: { host: '127.0.0.1', port, strictPort: true } });
  await server.listen();
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--enable-unsafe-swiftshader'],
  });

  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400) report.httpErrors.push(`${response.status()} ${response.url()}`);
  });

  await page.goto(origin);
  assert.equal(await page.title(), 'Maze of the Minotaur');
  await page.getByRole('heading', { name: /MAZE OF THE MINOTAUR/i }).waitFor();
  await screenshot(page, 'main-menu.png');
  record('Maze main menu', { title: await page.title() });

  await page.getByRole('button', { name: /NEW RUN/i }).click();
  await page.getByRole('button', { name: /ENTER AS MYRMIDON/i }).click();
  const canvas = page.locator('canvas[data-maze-fps-viewport]');
  await canvas.waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const element = document.querySelector('canvas[data-maze-fps-viewport]');
    if (!(element instanceof HTMLCanvasElement) || !element.getContext('webgl2')) return false;
    const raw = element.dataset.r6f1RenderDiagnostics;
    if (!raw) return false;
    const diagnostics = JSON.parse(raw);
    return diagnostics.atlas.characterRigAtlas.state === 'ready'
      && diagnostics.viewmodels.mainHandVisible
      && diagnostics.viewmodels.offHandVisible
      && diagnostics.render.calls > 0;
  }, undefined, { timeout: 20000 });
  const graphics = await canvas.evaluate(element => {
    const diagnostics = JSON.parse(element.dataset.r6f1RenderDiagnostics);
    return {
      width: element.width,
      height: element.height,
      webgl2: Boolean(element.getContext('webgl2')),
      worldEnemyCount: diagnostics.worldEnemyCount,
      enemyVisualCount: diagnostics.enemyVisualCount,
      enemiesInCamera: diagnostics.enemyVisualsInCamera,
      mainHandVisible: diagnostics.viewmodels.mainHandVisible,
      offHandVisible: diagnostics.viewmodels.offHandVisible,
      renderCalls: diagnostics.render.calls,
      atlas: diagnostics.atlas.characterRigAtlas.state,
    };
  });
  assert.equal(graphics.webgl2, true);
  assert.ok(graphics.worldEnemyCount > 0);
  assert.equal(graphics.enemyVisualCount, graphics.worldEnemyCount);
  assert.equal(graphics.mainHandVisible, true);
  assert.equal(graphics.offHandVisible, true);
  await page.getByText('3 HOSTILES', { exact: true }).waitFor({ timeout: 5000 }).catch(() => undefined);
  await screenshot(page, 'myrmidon-world.png');
  record('Myrmidon WebGL 2 world and local assets', graphics);

  await page.keyboard.press('i');
  await page.getByRole('heading', { name: /Inventory & Equipment/i }).waitFor();
  await screenshot(page, 'inventory.png');
  await page.keyboard.press('Escape');
  await page.getByRole('heading', { name: /Inventory & Equipment/i }).waitFor({ state: 'hidden' });
  record('Inventory open and close', 'Inventory & Equipment rendered from the active run.');

  await page.keyboard.press('Escape');
  await page.getByRole('heading', { name: 'Paused' }).waitFor();
  await screenshot(page, 'pause-menu.png');
  await page.getByRole('button', { name: 'Save Run', exact: true }).click();
  const saved = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), saveKey);
  assert.equal(saved.version, 8);
  assert.equal(saved.player.classId, 'BARBARIAN');
  assert.equal(saved.world.level, 1);
  await page.getByRole('button', { name: 'Save & Main Menu', exact: true }).click();
  await page.getByRole('button', { name: /CONTINUE RUN/i }).waitFor();
  record('Version 8 save', { version: saved.version, stableClassId: saved.player.classId, floor: saved.world.level });

  await page.getByRole('button', { name: /CONTROLS & OPTIONS/i }).click();
  const quality = page.getByRole('combobox', { name: 'World render quality' });
  await quality.selectOption({ label: 'Crisp' });
  assert.equal(await page.evaluate(key => localStorage.getItem(key), renderQualityKey), 'crisp');
  await page.reload();
  await page.getByRole('button', { name: /CONTROLS & OPTIONS/i }).click();
  assert.equal(await page.getByRole('combobox', { name: 'World render quality' }).inputValue(), 'crisp');
  record('Display settings persistence', 'Crisp render quality remains selected after reload.');

  await page.getByRole('button', { name: /Main Menu/i }).click();
  await page.getByRole('button', { name: /CONTINUE RUN/i }).click();
  await canvas.waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const element = document.querySelector('canvas[data-maze-fps-viewport]');
    return element instanceof HTMLCanvasElement && Boolean(element.getContext('webgl2'))
      && document.body.innerText.includes('Myrmidon') && document.body.innerText.includes('FLOOR 1');
  }, undefined, { timeout: 20000 });
  const resumedQuality = await canvas.evaluate(element => JSON.parse(element.dataset.r6f1RenderDiagnostics).drawingBuffer.quality);
  assert.equal(resumedQuality, 'crisp');
  await screenshot(page, 'continue-run.png');
  record('Continue after reload', { class: 'Myrmidon', floor: 1, renderQuality: resumedQuality });

  assert.deepEqual(report.errors, [], 'Browser page exceptions');
  assert.deepEqual(report.httpErrors, [], 'HTTP errors during app flow');
  report.status = 'passed';
  writeReport();
  console.log(JSON.stringify({ complete: true, checks: report.checks.length, screenshots: report.screenshots.length, outputDirectory }));
})().catch(error => {
  report.status = 'failed';
  report.errors.push(error instanceof Error ? error.stack || error.message : String(error));
  writeReport();
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await browser?.close().catch(() => undefined);
  await server?.close().catch(() => undefined);
});
