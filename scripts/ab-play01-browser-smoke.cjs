const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const basePath = process.env.AB_PLAY01_BASE || '/';
const base = `/${basePath.split('/').filter(Boolean).join('/')}${basePath === '/' ? '' : '/'}`;
const outDir = process.env.AB_PLAY01_OUT_DIR || 'dist';
const artifacts = path.resolve('docs/evidence/AB_PLAY03/browser', base === '/' ? 'root' : 'subpath');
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

async function canvasHash(page) {
  return page.locator('.play-scene canvas').evaluate(canvas => {
    let hash=2166136261; const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    for(let i=0;i<pixels.length;i++) hash=Math.imul(hash^pixels[i],16777619);
    return hash>>>0;
  });
}

async function beginDemo(page) {
  await page.getByRole('button', { name: 'Play Autobattler Demo' }).click();
  await page.locator('.play01').waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByText('Labyrinth Raider', { exact: true }).first().waitFor({ state: 'visible', timeout: 10_000 });
}

async function startFirstFight(page) {
  await page.getByRole('button', { name: 'Fight', exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  assert.ok(await page.locator('.play-pack .play-board button[aria-disabled="true"][data-item-id]').count() > 0,
    'Occupied inventory cells must announce that the pack is locked during battle.');
}

async function finishFirstFight(page) {
  await page.getByRole('heading', { name: 'Venom Fang', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByRole('button', { name: 'Decline loot' }).waitFor({ state: 'visible' });
  assert.equal((await page.locator('.play-hero-stats').innerText()).replace(/\s+/g,' ').trim(), '♥ 64 / 64 HP',
    'A win must immediately restore the hero to full HP.');
}

async function reachSecondFight(page) {
  await page.locator('.play-center').hover();
  await page.keyboard.down('w');
  await wait(700);
  await page.keyboard.up('w');
  assert.equal((await page.locator('.play-compass').innerText()).trim(), '→ East · 4,1',
    'A held move must repeat discrete tile steps and stop at the wall.');
  await page.keyboard.press('d');
  await page.keyboard.press('w');
  assert.equal((await page.locator('.play-compass').innerText()).trim(), '↓ South · 4,2');
  await page.getByRole('button', { name: 'Fight', exact: true }).waitFor({ state: 'visible', timeout: 5_000 });
}

async function rotateAndCheckInputScope(page) {
  const item = page.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first();
  await page.locator('.play01').focus();
  let keyboardFocusFound = false;
  for (let index=0; index<40; index++) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(() => document.activeElement?.getAttribute('data-item-id')==='bronze_kopis' && Boolean(document.activeElement.closest('.play-pack')))) {
      keyboardFocusFound = true; break;
    }
  }
  assert.ok(keyboardFocusFound,'Tab navigation must reach the hero inventory item.');
  const focusTip = await item.evaluate(element => getComputedStyle(element,'::after').content);
  assert.match(focusTip,/Bronze Kopis/,'Item details must be available from keyboard focus.');
  await page.keyboard.press('r');
  assert.equal(await page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'), '1',
    'R must rotate the keyboard-focused item.');
  await capture(page,'01b-kopis-r-key-rotation.png');
  assert.equal(await page.locator('.play-touch-rotate').isVisible(), false, 'Desktop must not show a persistent rotate button.');

  await page.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first().click({ button: 'right' });
  assert.equal(await page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'), '2',
    'Right-click on an item must rotate it.');

  await page.locator('[data-motion="forward"]').focus();
  const hovered = page.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first();
  await hovered.hover();
  await page.keyboard.press('r');
  assert.equal(await page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'), '3',
    'R must rotate the item under the pointer when no item cell has focus.');
  await page.keyboard.press('r');
  assert.equal(await page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'), '0',
    'Four turns must return the item to its canonical orientation.');

  const scope = await page.evaluate(() => {
    const field = document.createElement('input');
    field.id = 'ab-play03-scope-probe';
    document.body.appendChild(field);
    field.focus();
    const keys = ['r','ArrowUp','r'];
    const events = keys.map((key,index) => {
      const event = new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,ctrlKey:index===2});
      field.dispatchEvent(event);
      return event.defaultPrevented;
    });
    const outside = document.querySelector('.play01 h1');
    const context = new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2});
    outside.dispatchEvent(context);
    field.remove();
    return {events,contextPrevented:context.defaultPrevented};
  });
  assert.deepEqual(scope.events,[false,false,false],'Inputs and browser/OS shortcuts must retain their default key behavior.');
  assert.equal(scope.contextPrevented,false,'The game must not suppress context menus outside an item.');
  const empty = page.locator('.play-pack .play-board button:not([data-item-id])').first();
  const emptyContextAllowed = await empty.evaluate(element => element.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2})));
  assert.equal(emptyContextAllowed,true,'Empty pack cells must keep their normal context menu.');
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
    window.__abPlay01DrawSources = {};
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function(image, ...args) {
      const source = image instanceof HTMLImageElement ? image.currentSrc || image.src : '';
      const worldCanvas = this.canvas.getAttribute('aria-label') === 'First-person labyrinth';
      const registeredSurface = source.includes('/assets/maze/static_art/surfaces/');
      if (source && (worldCanvas || registeredSurface)) {
        const evidence = window.__abPlay01DrawSources[source] ??= { calls: 0, targets: [] };
        evidence.calls += 1;
        const target = worldCanvas ? 'world' : 'offscreen';
        if (!evidence.targets.includes(target)) evidence.targets.push(target);
      }
      return drawImage.call(this, image, ...args);
    };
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
  const turnLeftControl=page.locator('.play-controls [data-motion="turn-left"]');
  await turnLeftControl.hover();
  await page.mouse.down(); await wait(470); await page.mouse.up();
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'← West · 1,1',
    'Holding a movement control must repeat whole quarter-turns.');
  await page.keyboard.press('d'); await page.keyboard.press('d');
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 1,1');
  await wait(220);
  const kopisArt = page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]');
  assert.equal(await page.locator('.play-pack .ab-item-board-art').count(), 1, 'The hero item must render one full-footprint illustration.');
  await capture(page, '01a-kopis-before-rotation.png');
  await rotateAndCheckInputScope(page);
  await capture(page, '01b-kopis-all-rotation-inputs.png');
  const rotatedBounds = await kopisArt.evaluate(element => {
    const box = element.getBoundingClientRect();
    return { width: box.width, height: box.height, rotation: element.getAttribute('data-rotation') };
  });
  assert.equal(rotatedBounds.rotation, '0');
  assert.ok(rotatedBounds.height > rotatedBounds.width, 'A 1×2 Kopis must return to two vertical cells after four quarter turns.');
  const itemSprite = await page.locator('.play-pack .ab-item-board-art img').evaluate(img => ({
    src: img.currentSrc, width: img.naturalWidth, height: img.naturalHeight,
  }));
  assert.deepEqual([itemSprite.width, itemSprite.height], [128, 256], 'The item sprite must decode from its normalized 1×2 PNG.');
  assert.ok(new URL(itemSprite.src).pathname.startsWith(base), 'The item sprite path must respect the Vite base.');
  await page.locator('.play-scene canvas').waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const sources = Object.keys(window.__abPlay01DrawSources ?? {});
    return ['minoan_wall_a.png', 'minoan_wall_b.png', 'minoan_floor.png', 'minoan_ceiling.png']
      .every(filename => sources.some(source => source.endsWith(filename)));
  }, null, { timeout: 10_000 });
  await wait(300);
  const firstScene = await capture(page, '01-first-person-raider.png');
  const firstSceneCanvas = path.join(artifacts, '01-first-person-canvas.png');
  const canvasDataUrl = await page.locator('.play-scene canvas').evaluate(canvas => canvas.toDataURL('image/png'));
  fs.writeFileSync(firstSceneCanvas, Buffer.from(canvasDataUrl.split(',')[1], 'base64'));
  const renderEvidence = await page.evaluate(() => {
    const canvas = document.querySelector('.play-scene canvas');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    const colors = new Set();
    let nonBlackSamples = 0;
    let hash = 2166136261;
    for (let i = 0; i < pixels.length; i += 4) {
      hash = Math.imul(hash ^ pixels[i], 16777619);
      hash = Math.imul(hash ^ pixels[i + 1], 16777619);
      hash = Math.imul(hash ^ pixels[i + 2], 16777619);
      if (i % 28 === 0) {
        colors.add([pixels[i], pixels[i + 1], pixels[i + 2]].join(':'));
        if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 12) nonBlackSamples += 1;
      }
    }
    return { width: canvas.width, height: canvas.height, hash: hash >>> 0, colors: colors.size,
      nonBlackSamples, drawSources: window.__abPlay01DrawSources };
  });
  assert.equal(renderEvidence.width, 560, 'The first-person canvas must render at its configured width.');
  assert.equal(renderEvidence.height, 360, 'The first-person canvas must render at its configured height.');
  assert.ok(renderEvidence.colors > 100, 'The scene canvas must contain rendered texture color variation: ' +
    JSON.stringify({ renderEvidence, errors, badResponses }));
  assert.ok(renderEvidence.nonBlackSamples > 1000, 'The scene canvas must contain visible rendered pixels.');
  assert.ok(Object.entries(renderEvidence.drawSources).some(([source,entry]) => source.includes('labyrinth_raider') && entry.targets.includes('world')),
    'The visible raider sprite must be drawn into the first-person canvas.');
  for (const [filename, target] of [
    ['minoan_wall_a.png', 'world'],
    ['minoan_wall_b.png', 'world'],
    ['minoan_floor.png', 'offscreen'],
    ['minoan_ceiling.png', 'offscreen'],
  ]) {
    const entry = Object.entries(renderEvidence.drawSources).find(([source]) => new URL(source).pathname.endsWith(filename));
    assert.ok(entry, filename + ' must be drawn into the scene render.');
    assert.ok(entry[1].targets.includes(target), filename + ' must reach the ' + target + ' canvas path.');
    assert.ok(new URL(entry[0]).pathname.startsWith(base), filename + ' must respect the ' + base + ' hosting prefix.');
  }
  const seamBaseline = fs.readFileSync(path.resolve('docs/evidence/AB_PLAY03/seams/corridor-before-seam-blend.png')).toString('base64');
  const seamComparisonEvidence = await page.evaluate(async baselineBase64 => {
    const reference = new Image();
    reference.src = 'data:image/png;base64,' + baselineBase64;
    await reference.decode();
    const referenceCanvas = document.createElement('canvas');
    referenceCanvas.width = reference.naturalWidth;
    referenceCanvas.height = reference.naturalHeight;
    const referenceContext = referenceCanvas.getContext('2d', { willReadFrequently: true });
    referenceContext.drawImage(reference, 0, 0);
    const before = referenceContext.getImageData(0, 0, referenceCanvas.width, referenceCanvas.height).data;
    const canvas = document.querySelector('.play-scene canvas');
    const after = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
    let changedPixels = 0;
    let absoluteDifference = 0;
    for (let i = 0; i < before.length; i += 4) {
      const difference = Math.max(Math.abs(before[i] - after[i]), Math.abs(before[i + 1] - after[i + 1]), Math.abs(before[i + 2] - after[i + 2]));
      absoluteDifference += difference;
      if (difference > 8) changedPixels += 1;
    }
    return {
      width: canvas.width,
      height: canvas.height,
      changedPixels,
      changedRatio: changedPixels / (canvas.width * canvas.height),
      meanAbsoluteChannelDifference: absoluteDifference / (canvas.width * canvas.height * 3),
    };
  }, seamBaseline);
  assert.equal(seamComparisonEvidence.width, 560, 'The before/after canvas comparison must use the same width.');
  assert.equal(seamComparisonEvidence.height, 360, 'The before/after canvas comparison must use the same height.');
  assert.ok(seamComparisonEvidence.changedPixels > 0, 'The same-corridor production canvas must reflect the seam blend.');
  assert.ok(seamComparisonEvidence.changedRatio < 0.15, 'The seam correction must stay localized to texture edges.');

  const stableCanvasHash = await page.locator('.play-scene canvas').evaluate(canvas => {
    let hash = 2166136261;
    const pixels = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    for (let i=0;i<pixels.length;i++) hash=Math.imul(hash^pixels[i],16777619);
    return hash>>>0;
  });
  await page.locator('.play-center').hover();
  await page.keyboard.down('w');
  await wait(85);
  await capture(page, '02a-world-in-motion.png');
  const movingCanvasHash = await page.locator('.play-scene canvas').evaluate(canvas => {
    let hash=2166136261; const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    for(let i=0;i<pixels.length;i++) hash=Math.imul(hash^pixels[i],16777619);
    return hash>>>0;
  });
  await page.keyboard.up('w');
  await wait(240);
  assert.notEqual(movingCanvasHash,stableCanvasHash,'The world canvas must visibly interpolate between tile steps.');
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 2,1');
  await page.keyboard.down('w'); await wait(650); await page.keyboard.up('w');
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 2,1',
    'The visible enemy collision must stop held movement without auto-starting combat.');
  assert.equal(await page.getByRole('button',{name:'Fight',exact:true}).count(),1,'Fight must be an explicit nearby interaction.');
  await page.keyboard.press('a');
  await page.keyboard.down('w'); await wait(520); await page.keyboard.up('w');
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'↑ North · 2,1',
    'Wall collision must leave the player on the last valid tile.');
  assert.equal(await page.getByRole('button',{name:'Fight',exact:true}).count(),0,'Facing away must hide the fight action.');
  const turnStart = await canvasHash(page);
  await page.keyboard.press('d');
  await wait(75);
  const turnMiddle = await canvasHash(page);
  await capture(page,'02b-turn-in-motion.png');
  await wait(150);
  const turnEnd = await canvasHash(page);
  assert.notEqual(turnMiddle,turnStart,'A quarter turn must begin rendering before the tile-facing state finishes animating.');
  assert.notEqual(turnMiddle,turnEnd,'The quarter turn must interpolate rather than snap.');
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 2,1');

  await startFirstFight(page);
  await page.getByText('Pack locked').waitFor({ state: 'visible' });
  await page.locator('.play-cues').getByText(/SLASH|HIT/).first().waitFor({state:'visible',timeout:5000});
  assert.ok(await page.getByText(/Hoplite ·/).count() > 0, 'The battle panel must show simulator activation events.');
  await capture(page, '02b-first-battle-real-cues.png');
  await finishFirstFight(page);
  await capture(page, '02-venom-fang-loot.png');
  await page.locator('.play-pack .play-board button:not([data-item-id])').first().click();
  await page.getByText('Venom Fang equipped.', { exact: false }).waitFor({ state: 'visible' });
  assert.equal(await page.locator('.play-pack .play-board button[data-item-id="fang"]').count(), 2, 'The two-cell Venom Fang must be placed once.');
  assert.equal(await page.locator('.play-pack .ab-item-board-art[data-item-id="fang"]').count(),1,'The loot must be awarded once as one shaped item.');
  assert.equal((await page.locator('.play-hero-stats').innerText()).replace(/\s+/g,' ').trim(),'♥ 64 / 64 HP','The second fight must begin at full HP.');
  await reachSecondFight(page);
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  await page.locator('.play-cues').getByText(/POISON/).first().waitFor({state:'visible',timeout:5000});
  await capture(page,'03a-fang-poison-event-cue.png');
  await page.getByRole('heading', { name: 'Passage cleared', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal((await page.locator('.play-hero-stats').innerText()).replace(/\s+/g,' ').trim(),'♥ 64 / 64 HP','Victory must restore full HP immediately.');
  const victory = await capture(page, '03-two-fights-victory-full-hp.png');

  await page.getByRole('button', { name: 'Main menu' }).click();
  await page.getByRole('button', { name: 'Play Autobattler Demo' }).waitFor({ state: 'visible' });
  const saveAfter = await page.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter(key => /maze_of_the_minotaur|aether_save|aether_fps|aether_crawl_fps/i.test(key)).sort().map(key => [key, localStorage.getItem(key)])));
  assert.deepEqual(saveAfter, saveBefore, 'The demo must not alter or migrate FPS save keys.');
  await beginDemo(page);
  await page.locator('.play-center').hover();
  await page.keyboard.down('w'); await wait(650); await page.keyboard.up('w');
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 2,1');
  await startFirstFight(page);
  await finishFirstFight(page);
  await page.getByRole('button', { name: 'Decline loot' }).click();
  await reachSecondFight(page);
  await page.getByRole('button', { name: 'Fight', exact: true }).click();
  await page.getByRole('heading', { name: 'Defeat', exact: true }).waitFor({ state: 'visible', timeout: 10_000 });
  assert.equal((await page.locator('.play-hero-stats').innerText()).replace(/\s+/g,' ').trim(),'♥ 0 / 64 HP','The no-loot comparison must use the same full-health start and show defeat.');
  assert.match((await page.locator('.play-enemy strong').innerText()).trim(),/^2 HP$/,'The seeded no-loot result must leave 2 HP on the Gateward.');
  const defeat = await capture(page, '04-no-loot-defeat.png');
  await page.getByRole('button', { name: 'Restart demo' }).click();
  await page.locator('.play-hero-stats').waitFor({state:'visible'});
  assert.match((await page.locator('.play-hero-stats').innerText()).trim(),/64 \/ 64 HP/,'Restart must restore full HP.');
  assert.equal((await page.locator('.play-compass').innerText()).trim(), '→ East · 1,1', 'Restart must reset position and facing.');
  await page.emulateMedia({reducedMotion:'reduce'});
  const reduceBefore=await canvasHash(page);
  await page.locator('.play-controls [data-motion="forward"]').click();
  await wait(35);
  const reduceImmediate=await canvasHash(page);
  await wait(160);
  const reduceSettled=await canvasHash(page);
  assert.notEqual(reduceImmediate,reduceBefore,'Reduced-motion movement must still render the new tile.');
  assert.equal(reduceImmediate,reduceSettled,'Reduced-motion movement must skip the camera interpolation.');
  await page.emulateMedia({reducedMotion:'no-preference'});

  const mobileContext = await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const mobilePage = await mobileContext.newPage();
  mobilePage.on('pageerror',error=>errors.push(`mobile pageerror: ${error.message}`));
  mobilePage.on('console',message=>{if(message.type()==='error')errors.push(`mobile console: ${message.text()}`);});
  mobilePage.on('response',response=>{if(response.status()>=400)badResponses.push(`${response.status()} ${response.url()}`);});
  await mobilePage.goto(`${origin}${base}`,{waitUntil:'networkidle'});
  await beginDemo(mobilePage);
  const mobileItem=mobilePage.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first();
  await mobileItem.tap();
  assert.ok(await mobilePage.locator('.play-touch-rotate').isVisible(),'Touch must expose a visible item rotation control.');
  assert.match(await mobilePage.locator('.play-selected-detail').innerText(),/Bronze Kopis/,'Touch selection must expose item details.');
  await mobilePage.locator('.play-touch-rotate').tap();
  assert.equal(await mobilePage.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'),'1');
  await mobilePage.locator('.play-hero-stats').tap();
  assert.equal(await mobilePage.locator('.play-hero-stats').getAttribute('aria-pressed'),'true','Hero values must open from touch.');
  const mobileTip = await mobilePage.locator('.play-hero-stats').evaluate(element => {
    const rect=element.getBoundingClientRect(); const style=getComputedStyle(element,'::after');
    const left=rect.left+Number.parseFloat(style.left||'0'); const width=Number.parseFloat(style.width||'0');
    return {left,width,right:left+width,content:style.content};
  });
  assert.ok(mobileTip.left>=0 && mobileTip.right<=390,`Touch tooltip must fit the phone viewport: ${JSON.stringify(mobileTip)}.`);
  await mobilePage.locator('.play-controls [data-motion="forward"]').tap();
  assert.equal((await mobilePage.locator('.play-compass').innerText()).trim(),'→ East · 2,1','Touch movement must use the same discrete steps.');
  await capture(mobilePage,'05-mobile-controls-and-tooltips.png');
  const mobile = await mobilePage.evaluate(() => ({
    width: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    cell: document.querySelector('.play-pack .play-board button[data-item-id]')?.getBoundingClientRect().width,
    forward: document.querySelector('.play-controls button[data-motion="forward"]')?.getBoundingClientRect().height,
  }));
  assert.equal(mobile.width, mobile.clientWidth, 'Mobile layout must not overflow horizontally.');
  assert.ok(mobile.cell >= 44, `Mobile inventory cells must remain tappable. Got ${mobile.cell}px.`);
  assert.ok(mobile.forward >= 44, 'Mobile movement controls must remain tappable.');

  assert.deepEqual(errors, [], 'Production bundle should not emit browser runtime errors.');
  assert.deepEqual(badResponses, [], 'Production assets should load without HTTP errors.');
  await mobileContext.close();
  console.log(JSON.stringify({ base, firstScene, firstSceneCanvas, renderEvidence, seamComparisonEvidence, victory, defeat, mobile, mobileTip, fpsSaveKeys: Object.keys(saveBefore), errors, badResponses }, null, 2));
  await browser.close();
  server.kill('SIGTERM');
}

run().catch(async error => {
  console.error(error);
  await browser?.close();
  server?.kill('SIGTERM');
  process.exitCode = 1;
});
