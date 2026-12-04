const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const repositoryRoot = process.cwd();
const outputDirectory = path.resolve(process.env.HF1_OUT || 'docs/evidence/AB_R1B_HF1/browser');
const checksums = fs.readFileSync(path.join(repositoryRoot, 'docs/STATIC_ART_SHA256SUMS.txt'), 'utf8')
  .trim().split(/\r?\n/).map(line => line.match(/^([a-f0-9]{64})\s+(.+)$/)?.[2]).filter(Boolean);
const staticEnemyIds = [...new Set(checksums
  .filter(file => file.startsWith('public/assets/maze/enemies/'))
  .map(file => path.basename(file, '.png')))].sort();
const surfacePaths = {
  floor: '/assets/maze/static_art/surfaces/minoan_floor.png',
  ceiling: '/assets/maze/static_art/surfaces/minoan_ceiling.png',
  wallA: '/assets/maze/static_art/surfaces/minoan_wall_a.png',
  wallB: '/assets/maze/static_art/surfaces/minoan_wall_b.png',
};
const biomes = ['dungeon', 'moss', 'catacombs', 'frost', 'gilded', 'obsidian'];
const report = { status: 'running', browser: null, checks: [], screenshots: [], errors: [], consoleErrors: [], httpErrors: [], staticEnemyIds };
const servers = [];
let browser;

function record(check, detail) {
  report.checks.push({ check, detail });
  console.log(JSON.stringify({ check, detail }));
}

function writeReport() {
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(path.join(outputDirectory, 'report.json'), JSON.stringify(report, null, 2));
}

async function startVite(port, base = '/') {
  const { createServer } = await import(path.join(repositoryRoot, 'node_modules/vite/dist/node/index.js'));
  const server = await createServer({
    root: repositoryRoot, mode: 'legacy-fps-qa',
    base,
    server: { host: '127.0.0.1', port, strictPort: true },
  });
  await server.listen();
  servers.push(server);
  return `http://127.0.0.1:${port}`;
}

async function attachPageDiagnostics(page) {
  await page.route('**/favicon.ico', route => route.fulfill({ status: 204, body: '' }));
  page.on('pageerror', error => report.errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' || message.type() === 'warning') {
      report.consoleErrors.push({ text: message.text(), location: message.location() });
    }
  });
  page.on('response', response => {
    if (response.status() >= 400) report.httpErrors.push(`${response.status()} ${response.url()}`);
  });
  page.on('requestfailed', request => report.httpErrors.push(`request failed: ${request.url()} (${request.failure()?.errorText ?? 'unknown'})`));
}

async function capture(page, name) {
  const target = path.join(outputDirectory, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  await page.screenshot({ path: target, fullPage: false, animations: 'disabled' });
  const png = fs.readFileSync(target);
  assert.equal(png.toString('ascii', 1, 4), 'PNG', `${name}: actual PNG screenshot`);
  report.screenshots.push(path.relative(repositoryRoot, target));
  return target;
}

async function fixtureCall(page, name, ...args) {
  return page.evaluate(([method, values]) => {
    const fixture = window.__r6f1;
    if (!fixture) throw new Error('R6F1 fixture API is unavailable.');
    return fixture[method](...values);
  }, [name, args]);
}

async function settleFixtureViewport(page, width, height, quality = 'balanced') {
  const scale = width <= 767
    ? ({ performance: 0.45, balanced: 0.58, crisp: 0.72 })[quality]
    : ({ performance: 0.75, balanced: 0.9, crisp: 1 })[quality];
  const expectedWidth = Math.round(width * scale);
  const expectedHeight = Math.round(height * scale);
  await page.waitForFunction(({ targetWidth, targetHeight }) => {
    const canvas = document.querySelector('#world');
    return canvas instanceof HTMLCanvasElement && canvas.width === targetWidth && canvas.height === targetHeight;
  }, { targetWidth: expectedWidth, targetHeight: expectedHeight }, { timeout: 30000 });
  await fixtureCall(page, 'diagnostics');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function waitForAssetState(page, paths, state = 'ready') {
  await page.waitForFunction(({ expected, expectedState }) => {
    const diagnostics = window.__r6f1?.diagnostics()?.atlas;
    return Boolean(diagnostics) && expected.every(path => diagnostics.localTextures[path] === expectedState);
  }, { expected: paths, expectedState: state }, { timeout: 30000 });
}

async function framebufferError(page) {
  return page.evaluate(() => document.querySelector('canvas')?.getContext('webgl2')?.getError() ?? -1);
}

function createDelayedResponse() {
  let release;
  let seen;
  const gate = new Promise(resolve => { release = resolve; });
  const intercepted = new Promise(resolve => { seen = resolve; });
  return {
    intercepted,
    release,
    handler: async route => {
      seen();
      const response = await route.fetch();
      const body = await response.body();
      await gate;
      await route.fulfill({ response, body });
    },
  };
}

async function verifyNormalHopliteFlow(origin) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await attachPageDiagnostics(page);
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' });
  assert.equal(await page.title(), 'Maze of the Minotaur');
  await page.getByRole('heading', { name: /MAZE OF THE MINOTAUR/i }).waitFor();
  await capture(page, 'normal-flow/main-menu-1366x768.png');
  await page.getByRole('button', { name: /NEW RUN/i }).click();
  await page.getByRole('button', { name: /ENTER AS HOPLITE/i }).waitFor();
  const portraits = await page.locator('img').evaluateAll(images => images
    .map(image => ({ src: image.currentSrc || image.src, width: image.naturalWidth, height: image.naturalHeight }))
    .filter(image => image.src.includes('/assets/maze/characters/classes/')));
  assert.equal(portraits.length, 8, 'The class selection screen must render all eight authored portraits.');
  assert.ok(portraits.every(image => image.width > 0 && image.height > 0), 'Every class portrait must decode in the browser.');
  await capture(page, 'normal-flow/class-selection-1366x768.png');
  await page.getByRole('button', { name: /ENTER AS HOPLITE/i }).click();
  const canvas = page.locator('canvas[data-maze-fps-viewport]');
  await canvas.waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const element = document.querySelector('canvas[data-maze-fps-viewport]');
    if (!(element instanceof HTMLCanvasElement) || !element.getContext('webgl2')) return false;
    const diagnostics = JSON.parse(element.dataset.r6f1RenderDiagnostics || 'null');
    return diagnostics?.atlas?.localAssetDetails?.['/assets/maze/static_art/surfaces/minoan_floor.png']?.state === 'ready'
      && diagnostics?.atlas?.localAssetDetails?.['/assets/maze/static_art/surfaces/minoan_wall_a.png']?.state === 'ready'
      && diagnostics?.render?.calls > 0;
  }, undefined, { timeout: 30000 });
  const world = await canvas.evaluate(element => {
    const diagnostics = JSON.parse(element.dataset.r6f1RenderDiagnostics);
    return {
      width: element.width,
      height: element.height,
      webgl2: Boolean(element.getContext('webgl2')),
      worldEnemyCount: diagnostics.worldEnemyCount,
      enemyVisualCount: diagnostics.enemyVisualCount,
      renderCalls: diagnostics.render.calls,
      floor: diagnostics.atlas.localAssetDetails['/assets/maze/static_art/surfaces/minoan_floor.png'],
      wallA: diagnostics.atlas.localAssetDetails['/assets/maze/static_art/surfaces/minoan_wall_a.png'],
      wallB: diagnostics.atlas.localAssetDetails['/assets/maze/static_art/surfaces/minoan_wall_b.png'],
    };
  });
  assert.equal(world.webgl2, true);
  assert.ok(world.worldEnemyCount > 0, 'Hoplite enters an active dungeon with enemy encounters.');
  assert.equal(world.enemyVisualCount, world.worldEnemyCount);
  await capture(page, 'normal-flow/hoplite-dungeon-1366x768.png');

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(100);
  await capture(page, 'normal-flow/hoplite-dungeon-1920x1080.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(100);
  await capture(page, 'normal-flow/hoplite-dungeon-390x844.png');

  assert.deepEqual(report.errors, [], 'Normal game flow must not throw browser exceptions.');
  record('Normal menu → Hoplite → dungeon', { portraits: portraits.length, world, viewports: ['1366x768', '1920x1080', '390x844'] });
  await context.close();
}

async function startFixture(context, origin, basePath = '/') {
  const page = await context.newPage();
  await attachPageDiagnostics(page);
  await page.goto(`${origin}${basePath}tests/browser/r6f1.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#fixture-status')?.textContent === 'ready', undefined, { timeout: 30000 });
  const graphics = await page.evaluate(() => ({
    width: document.querySelector('canvas')?.width,
    height: document.querySelector('canvas')?.height,
    webgl2: Boolean(document.querySelector('canvas')?.getContext('webgl2')),
    seed: window.__r6f1?.seed,
    staticEnemyIds: window.__r6f1?.staticEnemyIds,
    rigIds: window.__r6f1?.enemyIds,
  }));
  assert.equal(graphics.webgl2, true, 'HF1 requires a real WebGL 2 context.');
  assert.deepEqual(graphics.staticEnemyIds, staticEnemyIds, 'Fixture static IDs must match the 27 registered authored enemy PNGs.');
  return { page, graphics };
}

async function verifyDelayedTextures(origin) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await context.newPage();
  await attachPageDiagnostics(page);
  const floorGate = createDelayedResponse();
  const wallAGate = createDelayedResponse();
  const wallBGate = createDelayedResponse();
  const gates = [
    [surfacePaths.floor, floorGate], [surfacePaths.wallA, wallAGate], [surfacePaths.wallB, wallBGate],
  ];
  for (const [assetPath, gate] of gates) await page.route(`**${assetPath}`, gate.handler);
  await page.goto(`${origin}/tests/browser/r6f1.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('#fixture-status')?.textContent === 'ready', undefined, { timeout: 30000 });
  const graphics = await page.evaluate(() => ({
    width: document.querySelector('canvas')?.width,
    height: document.querySelector('canvas')?.height,
    webgl2: Boolean(document.querySelector('canvas')?.getContext('webgl2')),
    staticEnemyIds: window.__r6f1?.staticEnemyIds,
  }));
  assert.equal(graphics.webgl2, true);
  assert.deepEqual(graphics.staticEnemyIds, staticEnemyIds);
  await Promise.all(gates.map(([, gate]) => gate.intercepted));
  await waitForAssetState(page, gates.map(([assetPath]) => assetPath), 'loading');
  await fixtureCall(page, 'setCameraPitch', -0.3);
  const before = await page.evaluate(() => window.__r6f1.diagnostics().atlas.localAssetDetails);
  for (const assetPath of gates.map(([path]) => path)) {
    assert.equal(before[assetPath].state, 'loading');
    assert.equal(before[assetPath].fallbackActivated, true);
  }
  const fallbackBaseline = await fixtureCall(page, 'captureBaseline');
  assert.equal(fallbackBaseline.width, 1229);
  await capture(page, 'delayed/fallback-before.png');

  floorGate.release();
  await waitForAssetState(page, [surfacePaths.floor]);
  const floorDiff = await fixtureCall(page, 'compareToBaseline');
  assert.ok(floorDiff.changedPixels > 10000, 'Late floor PNG must visibly change the actual WebGL framebuffer.');
  const floorBindings = await fixtureCall(page, 'textureBindings', surfacePaths.floor);
  assert.ok(floorBindings.some(binding => binding.object === 'DungeonFloor' && binding.imageType === 'HTMLImageElement' && binding.imageWidth === 1254));
  await capture(page, 'delayed/floor-after.png');

  await fixtureCall(page, 'captureBaseline');
  wallAGate.release();
  wallBGate.release();
  await waitForAssetState(page, [surfacePaths.wallA, surfacePaths.wallB]);
  const wallDiff = await fixtureCall(page, 'compareToBaseline');
  assert.ok(wallDiff.changedPixels > 1000, 'Late wall PNGs must visibly change the actual WebGL framebuffer.');
  const wallABindings = await fixtureCall(page, 'textureBindings', surfacePaths.wallA);
  const wallBBindings = await fixtureCall(page, 'textureBindings', surfacePaths.wallB);
  assert.ok(wallABindings.some(binding => String(binding.object).startsWith('DungeonWalls_V1') && binding.imageWidth === 1254));
  assert.ok(wallBBindings.some(binding => String(binding.object).startsWith('DungeonWalls_V2') && binding.imageWidth === 1254));
  await capture(page, 'delayed/walls-after.png');
  await page.unrouteAll({ behavior: 'wait' });
  assert.equal(await framebufferError(page), 0, 'Late resize must not leave a WebGL error.');

  await fixtureCall(page, 'captureBaseline');
  await fixtureCall(page, 'setBiome', 'dungeon');
  const rebuiltDiff = await fixtureCall(page, 'compareToBaseline');
  assert.equal(rebuiltDiff.changedPixels, 0, 'Rebuilding the scene after warm load must preserve the rendered surface pixels.');
  const rebuiltFloor = await fixtureCall(page, 'textureBindings', surfacePaths.floor);
  assert.ok(rebuiltFloor.some(binding => binding.object === 'DungeonFloor' && binding.imageWidth === 1254));

  record('Delayed texture replacement and warm rebuild', {
    fixture: graphics,
    lateFloorChangedPixels: floorDiff.changedPixels,
    lateWallChangedPixels: wallDiff.changedPixels,
    warmRebuildChangedPixels: rebuiltDiff.changedPixels,
    floorBinding: floorBindings,
    wallABinding: wallABindings,
    wallBBinding: wallBBindings,
    webglError: 0,
  });
  await context.close();
}

async function verifySurfacesEnemiesAndProps(origin) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const { page, graphics } = await startFixture(context, origin);
  await waitForAssetState(page, [surfacePaths.floor, surfacePaths.ceiling, surfacePaths.wallA, surfacePaths.wallB]);
  await fixtureCall(page, 'setCameraPitch', -0.3);

  for (const biome of biomes) {
    await fixtureCall(page, 'setBiome', biome);
    await waitForAssetState(page, [surfacePaths.floor, surfacePaths.ceiling, surfacePaths.wallA, surfacePaths.wallB]);
    const floor = await fixtureCall(page, 'textureBindings', surfacePaths.floor);
    const ceiling = await fixtureCall(page, 'textureBindings', surfacePaths.ceiling);
    const wallA = await fixtureCall(page, 'textureBindings', surfacePaths.wallA);
    const wallB = await fixtureCall(page, 'textureBindings', surfacePaths.wallB);
    assert.ok(floor.some(binding => binding.object === 'DungeonFloor' && binding.repeatX > 0 && binding.wrapS === 1000));
    assert.ok(ceiling.some(binding => binding.object === 'DungeonCeiling' && binding.repeatY > 0 && binding.wrapT === 1000));
    assert.ok(wallA.length > 0 && wallB.length > 0, `${biome}: both real wall variants must bind to actual instanced wall materials.`);
    await capture(page, `surfaces/${biome}-1366x768.png`);
  }

  await fixtureCall(page, 'setBiome', 'dungeon');
  await fixtureCall(page, 'setQuality', 'balanced');
  await page.setViewportSize({ width: 1920, height: 1080 });
  await settleFixtureViewport(page, 1920, 1080);
  await capture(page, 'surfaces/dungeon-1920x1080.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await settleFixtureViewport(page, 390, 844);
  await capture(page, 'surfaces/dungeon-390x844.png');
  await page.setViewportSize({ width: 1366, height: 768 });
  await settleFixtureViewport(page, 1366, 768);

  await fixtureCall(page, 'setEnemy', null);
  const noEnemy = await fixtureCall(page, 'captureBaseline');
  const enemyPixelResults = [];
  for (const visualId of staticEnemyIds) {
    await fixtureCall(page, 'setEnemy', visualId, 5.5, 'IDLE');
    const assetPath = `/assets/maze/enemies/${visualId}.png`;
    await waitForAssetState(page, [assetPath]);
    const binding = await fixtureCall(page, 'textureBindings', assetPath);
    assert.ok(binding.some(item => item.object === `WorldEnemy_r6f1-${visualId}` && item.imageType === 'HTMLImageElement' && item.imageWidth > 0), `${visualId}: authored PNG must bind to its actual world sprite.`);
    const diagnostics = await fixtureCall(page, 'diagnostics');
    assert.equal(diagnostics.worldEnemyCount, 1);
    assert.equal(diagnostics.enemyVisualCount, 1);
    assert.equal(diagnostics.enemyVisualsInCamera, 1);
    const pixels = await fixtureCall(page, 'compareToBaseline');
    assert.ok(Number.isFinite(pixels.changedPixels), `${visualId}: pixel buffers must have matching dimensions before comparison.`);
    assert.ok(pixels.changedPixels > 0, `${visualId}: authored sprite must affect visible WebGL pixels.`);
    enemyPixelResults.push({ visualId, changedPixels: pixels.changedPixels, bounds: pixels.bounds, path: assetPath });
    await fixtureCall(page, 'setEnemy', null);
    await fixtureCall(page, 'captureBaseline');
  }
  assert.equal(enemyPixelResults.length, 27);
  await fixtureCall(page, 'setEnemyGrid', staticEnemyIds);
  const gridDiagnostics = await fixtureCall(page, 'diagnostics');
  assert.equal(gridDiagnostics.worldEnemyCount, 27);
  assert.equal(gridDiagnostics.enemyVisualCount, 27);
  assert.ok(gridDiagnostics.enemyVisualsInCamera >= 20, 'The in-game contact view must show most of the static enemy set at once.');
  const gridChanged = await fixtureCall(page, 'compareToBaseline');
  assert.ok(gridChanged.changedPixels > 0);
  await capture(page, 'enemies/static-enemy-set-1366x768.png');

  await fixtureCall(page, 'setEnemy', 'bronze_gateward', 5.5, 'IDLE');
  await fixtureCall(page, 'captureBaseline');
  await fixtureCall(page, 'setEnemyState', 'HURT');
  const hurtPixels = await fixtureCall(page, 'compareToBaseline');
  assert.ok(Number.isFinite(hurtPixels.changedPixels) && hurtPixels.changedPixels > 0, 'Hurt feedback must change visible enemy pixels.');
  await capture(page, 'enemies/bronze-gateward-hurt-1366x768.png');
  await fixtureCall(page, 'setEnemyState', 'DEAD');
  const deathPixels = await fixtureCall(page, 'compareToBaseline');
  assert.ok(Number.isFinite(deathPixels.changedPixels) && deathPixels.changedPixels > 0, 'Static sprite death presentation must change visible pixels.');
  await capture(page, 'enemies/bronze-gateward-death-1366x768.png');

  await fixtureCall(page, 'setEnemy', 'bronze_gateward', 5.5, 'IDLE');
  await fixtureCall(page, 'setWallOcclusion', true);
  await fixtureCall(page, 'captureBaseline');
  await fixtureCall(page, 'setEnemy', null);
  const occlusionPixels = await fixtureCall(page, 'compareToBaseline');
  assert.equal(occlusionPixels.changedPixels, 0, `Removing a fully occluded static sprite must not change the framebuffer (${occlusionPixels.changedPixels} pixels changed).`);
  await capture(page, 'enemies/bronze-gateward-wall-occlusion-1366x768.png');
  await fixtureCall(page, 'setWallOcclusion', false);

  await fixtureCall(page, 'setEnemy', 'guardian_bronze_gatekeeper');
  await page.waitForFunction(() => window.__r6f1?.diagnostics()?.atlas.characterRigAtlas.state === 'ready', undefined, { timeout: 30000 });
  const rigDiagnostics = await fixtureCall(page, 'diagnostics');
  assert.equal(rigDiagnostics.atlas.characterRigAtlas.state, 'ready');
  assert.equal(rigDiagnostics.enemyVisualCount, 1);
  await capture(page, 'enemies/unchanged-rig-guardian-1366x768.png');

  await fixtureCall(page, 'setEnemy', null);
  await fixtureCall(page, 'setStaticProps');
  const props = await page.evaluate(() => window.__r6f1.propPaths);
  assert.ok(props.some(assetPath => assetPath.endsWith('/cistern_mirror.png')));
  const activeNewProps = [
    'amphora', 'broken_amphora', 'labyrinth_tablet', 'offering_altar', 'chthonic_altar',
    'column_fragment', 'oil_bowl', 'fresco_panel', 'bull_relief',
  ].map(id => `/assets/maze/props/${id}.png`);
  await waitForAssetState(page, [...activeNewProps, '/assets/maze/props/wall_torch.png']);
  const expectedObjects = new Map([
    ['amphora', 'KnossianProp_amphora_6_12'],
    ['broken_amphora', 'KnossianProp_brokenAmphora_8_12'],
    ['labyrinth_tablet', 'KnossianProp_labyrinthTablet_10_12'],
    ['offering_altar', 'KnossianProp_offeringAltar_12_12'],
    ['chthonic_altar', 'KnossianProp_chthonicAltar_14_12'],
    ['column_fragment', 'KnossianProp_columnFragment_16_12'],
    ['oil_bowl', 'KnossianProp_oilBowl_18_12'],
    ['fresco_panel', 'WallMounted_frescoPanel_0_13'],
    ['bull_relief', 'WallMounted_bullRelief_0_15'],
  ]);
  for (const [id, objectName] of expectedObjects) {
    const bindings = await fixtureCall(page, 'textureBindings', `/assets/maze/props/${id}.png`);
    assert.ok(bindings.some(binding => binding.object === objectName && binding.imageType === 'HTMLImageElement'), `${id}: actual placement must use the authored PNG.`);
  }
  const torchBindings = await fixtureCall(page, 'textureBindings', '/assets/maze/props/wall_torch.png');
  assert.ok(torchBindings.some(binding => binding.object === 'WallMounted_wallTorch_0_11' && binding.imageType === 'HTMLImageElement'));
  const unusedMirrorBindings = await fixtureCall(page, 'textureBindings', '/assets/maze/props/cistern_mirror.png');
  assert.deepEqual(unusedMirrorBindings, [], 'Cistern Mirror is registered as art but has no placement consumer.');
  await capture(page, 'props/static-props-and-unchanged-torch-1366x768.png');

  record('Biome surfaces, all static enemies and active prop consumers', {
    fixture: graphics,
    biomes,
    enemyCount: enemyPixelResults.length,
    enemyPixelResults,
    representativeLifecycle: {
      visualId: 'bronze_gateward',
      hurtChangedPixels: hurtPixels.changedPixels,
      deathChangedPixels: deathPixels.changedPixels,
      pixelsChangedWhenRemovingOccludedEnemy: occlusionPixels.changedPixels,
    },
    gridVisible: gridDiagnostics.enemyVisualsInCamera,
    newPropConsumers: [...expectedObjects.keys()],
    unchangedTorch: torchBindings.map(binding => binding.object),
    registeredUnused: '/assets/maze/props/cistern_mirror.png',
  });
  await context.close();
}

async function verifySubpath(baseOrigin) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const { page } = await startFixture(context, baseOrigin, '/hf1/');
  await waitForAssetState(page, [surfacePaths.floor, surfacePaths.ceiling, surfacePaths.wallA, surfacePaths.wallB]);
  const details = await page.evaluate(() => window.__r6f1.diagnostics().atlas.localAssetDetails);
  for (const path of Object.values(surfacePaths)) {
    assert.equal(details[path].state, 'ready');
    assert.ok(details[path].resolvedUrl.startsWith('/hf1/assets/'), `${path}: resolver must use the Vite subpath base.`);
  }
  await capture(page, 'subpath/dungeon-surfaces-hf1-1366x768.png');
  record('Vite subpath asset resolution', Object.fromEntries(Object.values(surfacePaths).map(path => [path, details[path].resolvedUrl])));
  await context.close();
}

(async () => {
  fs.mkdirSync(outputDirectory, { recursive: true });
  assert.equal(staticEnemyIds.length, 27, 'Static artwork manifest must contain exactly 27 static enemy PNGs.');
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || chromium.executablePath(),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--enable-unsafe-swiftshader'],
  });
  report.browser = { executable: process.env.CHROMIUM_PATH || chromium.executablePath(), renderer: 'Chromium WebGL2 / SwiftShader' };
  const rootOrigin = await startVite(5211, '/');
  const subpathOrigin = await startVite(5213, '/hf1/');
  await verifyNormalHopliteFlow(rootOrigin);
  await verifyDelayedTextures(rootOrigin);
  await verifySurfacesEnemiesAndProps(rootOrigin);
  await verifySubpath(subpathOrigin);
  assert.deepEqual(report.errors, [], 'Browser page exceptions');
  assert.deepEqual(report.httpErrors, [], 'Browser HTTP failures');
  assert.ok(report.consoleErrors.every(message => !/GL_INVALID|WebGL.*error/i.test(message)), 'WebGL must not report texture upload errors.');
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
  await Promise.all(servers.map(server => server.close().catch(() => undefined)));
});
