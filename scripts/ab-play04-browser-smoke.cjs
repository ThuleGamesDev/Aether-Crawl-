const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const basePath = process.env.AB_PLAY04_BASE || '/';
const base = `/${basePath.split('/').filter(Boolean).join('/')}${basePath === '/' ? '' : '/'}`;
const outDir = process.env.AB_PLAY04_OUT_DIR || 'dist';
const artifactRoot = path.resolve('docs/evidence/AB_PLAY04/browser',base === '/' ? 'root' : 'subpath');
const host = '127.0.0.1';
const firstPort = Number(process.env.AB_PLAY04_PORT || 4487);
const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
const viteCli = path.resolve('node_modules/vite/bin/vite.js');
let server;
let browser;

const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
async function waitForServer(url) {
  for (let attempt=0;attempt<80;attempt++) {
    try { const response=await fetch(url); if(response.ok)return; } catch { /* Preview is still starting. */ }
    await wait(250);
  }
  throw new Error(`Production preview did not start at ${url}.`);
}
async function startServer() {
  for(let port=firstPort;port<firstPort+8;port++) {
    server=spawn(process.execPath,[viteCli,'preview','--host',host,'--port',String(port),'--strictPort','--outDir',outDir,'--base',base,'--bypass-lock'],{stdio:'ignore',env:process.env});
    const origin=`http://${host}:${port}`;
    try { await waitForServer(`${origin}${base}`); return origin; }
    catch { server.kill('SIGTERM'); await wait(100); }
  }
  throw new Error('Could not start the production preview on a free port.');
}
async function capture(page,name) {
  fs.mkdirSync(artifactRoot,{recursive:true});
  const filename=path.join(artifactRoot,name);
  await page.screenshot({path:filename,fullPage:true,animations:'disabled'});
  return filename;
}
async function enterDemo(page) {
  await page.getByRole('button',{name:'Play Autobattler Demo'}).click();
  await page.locator('.play04').waitFor({state:'visible',timeout:10_000});
  await page.getByRole('heading',{name:'The Gatekeeper’s Floor'}).waitFor({state:'visible'});
}
async function move(page,motion,expected) {
  await page.locator(`.play-controls [data-motion="${motion}"]`).click();
  await page.waitForFunction(text=>document.querySelector('.play-compass')?.innerText.trim()===text,expected,{timeout:5_000});
}
async function blockedMove(page,motion,message,expectedCompass) {
  await page.locator(`.play-controls [data-motion="${motion}"]`).click();
  await page.locator('.play-status').getByText(message).waitFor({state:'visible',timeout:3_000});
  assert.equal((await page.locator('.play-compass').innerText()).trim(),expectedCompass,'Blocked movement must stay on its current tile.');
}
async function collectLoot(page,itemName) {
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:20_000});
  await page.getByRole('heading',{name:itemName,exact:true}).waitFor({state:'visible'});
  assert.equal((await page.locator('.play-hero-stats').innerText()).replace(/\s+/g,' ').trim(),'♥ 64 / 64 HP','A floor victory must immediately restore full HP.');
  const itemId={'Bronze Xiphos':'north-xiphos','Venom Fang':'south-fang','Ambrosia Flask':'vault-flask'}[itemName];
  const cell={'Bronze Xiphos':'0,0','Venom Fang':'2,0','Ambrosia Flask':'1,0'}[itemName];
  assert.ok(itemId,`Unexpected loot item: ${itemName}`);
  const before=await page.locator('.play-pack .play-board button[data-item-id]').count();
  const beforeArt=await page.locator('.play-pack .ab-item-board-art').count();
  await page.locator(`.play-pack .play-board button[data-cell="${cell}"]`).click();
  await page.waitForFunction(id=>document.querySelectorAll(`.play-pack .play-board button[data-item-id="${id}"]`).length>0,itemId,{timeout:5_000});
  assert.ok(await page.locator('.play-pack .play-board button[data-item-id]').count()>before,`${itemName} must occupy its shaped footprint exactly once.`);
  assert.equal(await page.locator('.play-pack .ab-item-board-art').count(),beforeArt+1,`${itemName} must render as one item illustration.`);
}
async function fightAndLoot(page,itemName,screenshotName) {
  await page.getByRole('button',{name:'Fight',exact:true}).waitFor({state:'visible',timeout:5_000});
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  assert.ok(await page.locator('.play-pack .play-board button[aria-disabled="true"][data-item-id]').count()>0,'The build must lock during R2B combat.');
  await page.locator('.battle-overlay').getByText(/Hoplite ·/).first().waitFor({state:'visible',timeout:7_000});
  await page.locator('.play-cues').getByText(/SLASH|POISON|SPELL|HIT/).first().waitFor({state:'visible',timeout:7_000});
  if(screenshotName)await capture(page,screenshotName);
  await collectLoot(page,itemName);
}
async function makeSafeRoute(page,photos=true) {
  await capture(page,'00-floor-entry.png');
  assert.equal(await page.locator('.play-map [data-map-cell="5,3"].map-foe').count(),1,'The north route enemy must appear on the minimap tile.');
  assert.equal(await page.locator('.play-map [data-map-cell="5,7"].map-foe').count(),1,'The south route enemy must appear on the minimap tile.');
  await move(page,'forward','→ East · 2,5');
  await move(page,'forward','→ East · 3,5');
  await blockedMove(page,'forward','Stone blocks the way.','→ East · 3,5');
  await page.getByText('South · riskier treasury',{exact:false}).waitFor({state:'visible'});
  await capture(page,'01-route-fork.png');
  await move(page,'turn-left','↑ North · 3,5');
  await capture(page,'01-route-fork-north-view.png');
  await move(page,'forward','↑ North · 3,4');
  await move(page,'forward','↑ North · 3,3');
  await move(page,'turn-right','→ East · 3,3');
  await move(page,'forward','→ East · 4,3');
  await blockedMove(page,'forward','blocks the passage','→ East · 4,3');
  await page.locator('.play-scene canvas').waitFor({state:'visible'});
  await fightAndLoot(page,'Bronze Xiphos',photos?'02-safe-route-raider-and-loot.png':undefined);
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'18');
  await move(page,'forward','→ East · 5,3');
  await move(page,'forward','→ East · 6,3');
  await page.getByRole('button',{name:'Collect Drachmas'}).click();
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'26','One safe cache and the fight award should total 26 Drachmas.');
  await move(page,'back','→ East · 5,3');
  await move(page,'forward','→ East · 6,3');
  assert.equal(await page.getByRole('button',{name:'Collect Drachmas'}).count(),0,'Walking back over a collected cache cannot award it twice.');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'26');
  await move(page,'forward','→ East · 7,3');
  await move(page,'turn-right','↓ South · 7,3');
  await move(page,'forward','↓ South · 7,4');
  await move(page,'forward','↓ South · 7,5');
  await move(page,'turn-left','→ East · 7,5');
  await move(page,'forward','→ East · 8,5');
  assert.equal(await page.locator('.play04').getAttribute('data-checkpoint'),'8,5','The route merge is the next safe point.');

  // Return along the clear north route, then test the riskier treasury with the Tier III route reward.
  await move(page,'turn-left','↑ North · 8,5');
  await move(page,'turn-left','← West · 8,5');
  await move(page,'forward','← West · 7,5');
  await move(page,'turn-right','↑ North · 7,5');
  await move(page,'forward','↑ North · 7,4');
  await move(page,'forward','↑ North · 7,3');
  await move(page,'turn-right','→ East · 7,3');
  await move(page,'back','→ East · 6,3');
  await move(page,'back','→ East · 5,3');
  await move(page,'back','→ East · 4,3');
  await move(page,'back','→ East · 3,3');
  await move(page,'turn-right','↓ South · 3,3');
  await move(page,'forward','↓ South · 3,4');
  await move(page,'forward','↓ South · 3,5');
  await move(page,'forward','↓ South · 3,6');
  await move(page,'forward','↓ South · 3,7');
  await move(page,'turn-left','→ East · 3,7');
  await move(page,'forward','→ East · 4,7');
  await blockedMove(page,'forward','blocks the passage','→ East · 4,7');
  await fightAndLoot(page,'Venom Fang',photos?'03-risk-route-gateward-and-fang.png':undefined);
  assert.ok((await page.locator('.play04').getAttribute('data-cleared')).includes('south-gateward'));
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'46');
  await move(page,'forward','→ East · 5,7');
  await move(page,'forward','→ East · 6,7');
  await page.getByRole('button',{name:'Collect Drachmas'}).click();
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'62');
  await move(page,'back','→ East · 5,7');
  await move(page,'forward','→ East · 6,7');
  assert.equal(await page.getByRole('button',{name:'Collect Drachmas'}).count(),0,'Risk cache backtracking cannot award twice.');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'62');
  await move(page,'forward','→ East · 7,7');
  await move(page,'turn-left','↑ North · 7,7');
  await move(page,'forward','↑ North · 7,6');
  await move(page,'forward','↑ North · 7,5');
  await move(page,'turn-right','→ East · 7,5');
  await move(page,'forward','→ East · 8,5');

  await move(page,'forward','→ East · 9,5');
  await move(page,'turn-left','↑ North · 9,5');
  await page.getByRole('button',{name:'Talk to Charon'}).click();
  await page.locator('.play04[data-floor-phase="shop"]').waitFor({state:'visible'});
  await page.getByRole('heading',{name:'One fixed offer'}).waitFor({state:'visible'});
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'62');
  await capture(page,'03-charon-fixed-offer.png');
  await page.getByRole('button',{name:/Buy Bronze Aspis/}).click();
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'38','The fixed offer must debit its cost exactly once.');
  assert.equal(await page.locator('.play-pack .play-board button[data-item-id="charon-aspis"]').count(),4,'The purchased Aspis uses the existing 2×2 board geometry.');
  await page.getByText('Offer sold · Charon does not restock.').waitFor({state:'visible'});
  assert.equal(await page.getByRole('button',{name:/Buy Bronze Aspis/}).count(),0,'Charon has no free reroll or second purchase.');
  await page.getByRole('button',{name:'Leave Charon'}).click();
  if(photos)await capture(page,'04-charon-purchase-in-pack.png');
  await move(page,'turn-right','→ East · 9,5');
  await fightAndLoot(page,'Ambrosia Flask',photos?'05-vault-loot.png':undefined);
  await move(page,'forward','→ East · 10,5');
  await move(page,'forward','→ East · 11,5');
  await fightAndFinishGuardian(page,photos);
}
async function fightAndFinishGuardian(page,photos) {
  await page.getByRole('button',{name:'Fight',exact:true}).waitFor({state:'visible',timeout:5_000});
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible',timeout:20_000});
  await page.getByText('The Bronze Gatekeeper falls. The floor exit is open.').waitFor({state:'visible',timeout:5_000});
  assert.equal((await page.locator('.play-hero-stats').innerText()).replace(/\s+/g,' ').trim(),'♥ 64 / 64 HP');
  if(photos)await capture(page,'06-guardian-defeated-exit-open.png');
  await move(page,'forward','→ East · 12,5');
  await move(page,'forward','→ East · 13,5');
  assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'explore');
  await page.getByRole('button',{name:'Finish Floor'}).click();
  await page.getByRole('heading',{name:'Floor 1 Complete'}).waitFor({state:'visible'});
  assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'complete');
  if(photos)await capture(page,'07-floor-complete.png');
}
async function reachRiskEncounter(page) {
  await move(page,'forward','→ East · 2,5');
  await move(page,'forward','→ East · 3,5');
  await move(page,'turn-right','↓ South · 3,5');
  await move(page,'forward','↓ South · 3,6');
  await move(page,'forward','↓ South · 3,7');
  await move(page,'turn-left','→ East · 3,7');
  await move(page,'forward','→ East · 4,7');
  await page.getByRole('button',{name:'Fight',exact:true}).waitFor({state:'visible',timeout:5_000});
}
async function checkpointPersistenceRun(page) {
  await enterDemo(page);
  await move(page,'forward','→ East · 2,5');
  await move(page,'forward','→ East · 3,5');
  await move(page,'turn-left','↑ North · 3,5');
  await move(page,'forward','↑ North · 3,4');
  await move(page,'forward','↑ North · 3,3');
  await move(page,'turn-right','→ East · 3,3');
  await move(page,'forward','→ East · 4,3');
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:20_000});
  assert.equal((await page.locator('.play-hero-stats').innerText()).replace(/\s+/g,' ').trim(),'♥ 64 / 64 HP');
  await page.getByRole('button',{name:'Decline loot'}).click();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible'});
  assert.ok((await page.locator('.play04').getAttribute('data-cleared')).includes('north-raider'));
  assert.ok((await page.locator('.play04').getAttribute('data-claimed')).includes('north-raider'));
  await move(page,'forward','→ East · 5,3');
  await move(page,'forward','→ East · 6,3');
  await page.getByRole('button',{name:'Collect Drachmas'}).click();
  await move(page,'forward','→ East · 7,3');
  await move(page,'turn-right','↓ South · 7,3');
  await move(page,'forward','↓ South · 7,4');
  await move(page,'forward','↓ South · 7,5');
  await move(page,'turn-left','→ East · 7,5');
  await move(page,'forward','→ East · 8,5');
  assert.equal(await page.locator('.play04').getAttribute('data-checkpoint'),'8,5');
  await move(page,'forward','→ East · 9,5');
  await move(page,'turn-left','↑ North · 9,5');
  await page.getByRole('button',{name:'Talk to Charon'}).click();
  await page.getByRole('button',{name:/Buy Bronze Aspis/}).click();
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'2');
  assert.equal(await page.locator('.play04').getAttribute('data-purchases'),'charon-bronze-aspis');
  await page.getByRole('button',{name:'Leave Charon'}).click();
  await move(page,'turn-right','→ East · 9,5');
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  await page.locator('.play04[data-floor-phase="defeat"]').waitFor({state:'visible',timeout:20_000});
  assert.equal(await page.locator('.play04').getAttribute('data-threads'),'4');
  await capture(page,'14-defeat-after-charon-purchase.png');
  await page.waitForFunction(()=>document.querySelector('.play04')?.getAttribute('data-floor-phase')==='explore' && document.querySelector('.play-compass')?.innerText.trim()==='→ East · 8,5',null,{timeout:5_000});
  assert.equal((await page.locator('.play-hero-stats').innerText()).replace(/\s+/g,' ').trim(),'♥ 64 / 64 HP');
  const run=page.locator('.play04');
  assert.ok((await run.getAttribute('data-cleared')).includes('north-raider'),'The earlier victory remains cleared after return.');
  assert.ok((await run.getAttribute('data-claimed')).includes('north-raider'),'The declined item cannot be claimed again.');
  assert.ok((await run.getAttribute('data-collected')).includes('north-cache'),'The earlier cache remains collected.');
  assert.equal(await run.getAttribute('data-purchases'),'charon-bronze-aspis','Charon purchase remains recorded after defeat.');
  assert.equal(await run.getAttribute('data-drachmas'),'2','Only the paid offer is debited; defeat cannot award Drachmas.');
  assert.equal(await page.locator('.play-pack .play-board button[data-item-id="charon-aspis"]').count(),4,'The purchased item remains in the pack after return.');
  await capture(page,'15-checkpoint-retained-progress.png');
  await move(page,'forward','→ East · 9,5');
  await move(page,'turn-left','↑ North · 9,5');
  await page.getByRole('button',{name:'Talk to Charon'}).click();
  await page.getByText('Offer sold · Charon does not restock.').waitFor({state:'visible'});
  assert.equal(await page.getByRole('button',{name:/Buy Bronze Aspis/}).count(),0,'Returning after defeat cannot reroll or buy Charon’s offer again.');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'2');
  await capture(page,'16-charon-sold-after-return.png');
  await page.getByRole('button',{name:'Leave Charon'}).click();
}
async function riskThreadRun(page) {
  await enterDemo(page);
  await capture(page,'08-risk-route-start.png');
  for(let loss=1;loss<=5;loss++) {
    await reachRiskEncounter(page);
    await page.getByRole('button',{name:'Fight',exact:true}).click();
    if(loss<5) {
      await page.locator('.play04[data-floor-phase="defeat"]').waitFor({state:'visible',timeout:15_000});
      assert.equal(await page.locator('.play04').getAttribute('data-threads'),String(5-loss),`Defeat ${loss} must spend exactly one Thread node.`);
      if(loss===1)await capture(page,'09-first-thread-loss.png');
      await page.waitForFunction(()=>document.querySelector('.play04')?.getAttribute('data-floor-phase')==='explore' && document.querySelector('.play-compass')?.innerText.trim()==='→ East · 1,5',null,{timeout:5_000});
      assert.equal((await page.locator('.play-hero-stats').innerText()).replace(/\s+/g,' ').trim(),'♥ 64 / 64 HP','Thread return restores full HP.');
      assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'10','Failed battles cannot award Drachmas.');
    } else {
      await page.locator('.play04[data-floor-phase="gameover"]').waitFor({state:'visible',timeout:15_000});
      assert.equal(await page.locator('.play04').getAttribute('data-threads'),'0');
      assert.equal(await page.getByRole('button',{name:'Restart Floor 1'}).count(),1);
      await capture(page,'10-zero-threads-run-ended.png');
    }
  }
  await page.getByRole('button',{name:'Restart Floor 1'}).click();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible'});
  assert.equal(await page.locator('.play04').getAttribute('data-threads'),'5');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'10');
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 1,5');
  assert.equal(await page.locator('.play-pack .play-board button[data-item-id]').count(),2,'Restart creates a fresh run with the original pack.');
  await capture(page,'11-restarted-floor.png');
}

async function createContext() {
  return browser.newContext({viewport:{width:1560,height:980},deviceScaleFactor:1});
}

async function run() {
  const errors=[]; const badResponses=[];
  const origin=await startServer();
  browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const context=await createContext();
  await context.addInitScript(()=>{
    localStorage.setItem('maze_of_the_minotaur_fps_r2a_save_v2','{"isolationFixture":"current-save"}');
    localStorage.setItem('aether_crawl_fps_r1_save_v1','{"isolationFixture":"legacy-save"}');
    window.__abPlay04DrawSources={};
    const draw=CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage=function(image,...args){
      const source=image instanceof HTMLImageElement?image.currentSrc||image.src:'';
      if(source && this.canvas.getAttribute('aria-label')==='First-person labyrinth') {
        const evidence=window.__abPlay04DrawSources[source]??={calls:0}; evidence.calls++;
      }
      return draw.call(this,image,...args);
    };
  });
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(`pageerror: ${error.message}`));
  page.on('console',message=>{if(message.type()==='error')errors.push(`console: ${message.text()}`);});
  page.on('response',response=>{if(response.status()>=400)badResponses.push(`${response.status()} ${response.url()}`);});
  page.on('requestfailed',request=>errors.push(`request failed: ${request.url()} · ${request.failure()?.errorText}`));
  await page.goto(`${origin}${base}`,{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:/MAZE OF THE MINOTAUR/}).waitFor({state:'visible'});
  const saveBefore=await page.evaluate(()=>Object.fromEntries(Object.keys(localStorage).filter(key=>/maze_of_the_minotaur|aether_save|aether_fps|aether_crawl_fps/i.test(key)).sort().map(key=>[key,localStorage.getItem(key)])));
  await enterDemo(page);
  await page.locator('.play-scene canvas').waitFor({state:'visible'});
  await page.waitForFunction(()=>Object.values(window.__abPlay04DrawSources??{}).some(entry=>entry.calls>0),null,{timeout:10_000});
  assert.ok(await page.locator('.thread-track .thread-node.available').count()===5,'Five Ariadne Thread nodes are shown at run start.');
  assert.equal(await page.locator('.play-map [data-map-cell="14,5"].floor-exit').count(),1,'The map marks the floor exit.');
  await makeSafeRoute(page,true);
  await page.getByRole('button',{name:'Main menu'}).click();
  await page.getByRole('button',{name:'Play Autobattler Demo'}).waitFor({state:'visible'});
  const saveAfter=await page.evaluate(()=>Object.fromEntries(Object.keys(localStorage).filter(key=>/maze_of_the_minotaur|aether_save|aether_fps|aether_crawl_fps/i.test(key)).sort().map(key=>[key,localStorage.getItem(key)])));
  assert.deepEqual(saveAfter,saveBefore,'The floor run must not write, migrate or clear FPS saves.');
  await checkpointPersistenceRun(page);
  await page.getByRole('button',{name:'Main menu'}).click();
  await page.getByRole('button',{name:'Play Autobattler Demo'}).waitFor({state:'visible'});
  await riskThreadRun(page);
  await context.close();

  const mobileContext=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const mobile=await mobileContext.newPage();
  mobile.on('pageerror',error=>errors.push(`mobile pageerror: ${error.message}`));
  mobile.on('console',message=>{if(message.type()==='error')errors.push(`mobile console: ${message.text()}`);});
  mobile.on('response',response=>{if(response.status()>=400)badResponses.push(`${response.status()} ${response.url()}`);});
  await mobile.goto(`${origin}${base}`,{waitUntil:'networkidle'});
  await enterDemo(mobile);
  await mobile.locator('.play-controls [data-motion="forward"]').tap();
  await mobile.locator('.play-controls [data-motion="forward"]').tap();
  assert.equal((await mobile.locator('.play-compass').innerText()).trim(),'→ East · 3,5','Touch movement reaches the floor fork in discrete tiles.');
  assert.ok(await mobile.getByText('North · safer passage',{exact:false}).isVisible());
  await mobile.locator('.play-controls [data-motion="turn-left"]').tap();
  await mobile.locator('.play-controls [data-motion="forward"]').tap();
  assert.equal((await mobile.locator('.play-compass').innerText()).trim(),'↑ North · 3,4');
  const mobileLayout=await mobile.evaluate(()=>({width:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,cell:document.querySelector('.play-pack .play-board button')?.getBoundingClientRect().width,forward:document.querySelector('.play-controls [data-motion="forward"]')?.getBoundingClientRect().height}));
  assert.equal(mobileLayout.width,mobileLayout.client,'Mobile floor layout must not overflow horizontally.');
  assert.ok(mobileLayout.cell>=44,`Mobile inventory cell must remain tappable: ${mobileLayout.cell}px.`);
  assert.ok(mobileLayout.forward>=44,'Mobile movement control must remain tappable.');
  const scrollState=await mobile.locator('.play04').evaluate(el=>({scrollHeight:el.scrollHeight,clientHeight:el.clientHeight}));
  assert.ok(scrollState.scrollHeight>scrollState.clientHeight,'Mobile floor panels must remain reachable by vertical scrolling.');
  await capture(mobile,'12-mobile-floor-branch.png');
  await mobile.locator('.play-enemy').scrollIntoViewIfNeeded();
  assert.ok(await mobile.locator('.play-enemy').isVisible(),'Enemy pack and map must be reachable below the mobile scene.');
  await capture(mobile,'13-mobile-enemy-map.png');
  await mobileContext.close();

  // Run the complete safe path against the Vite production bundle mounted below a hosting subpath.
  const subContext=await createContext();
  const subPage=await subContext.newPage();
  subPage.on('pageerror',error=>errors.push(`subpath pageerror: ${error.message}`));
  subPage.on('console',message=>{if(message.type()==='error')errors.push(`subpath console: ${message.text()}`);});
  subPage.on('response',response=>{if(response.status()>=400)badResponses.push(`${response.status()} ${response.url()}`);});
  await subPage.goto(`${origin}${base}`,{waitUntil:'networkidle'});
  await subPage.getByRole('heading',{name:/MAZE OF THE MINOTAUR/}).waitFor({state:'visible'});
  await enterDemo(subPage);
  await makeSafeRoute(subPage,false);
  await subContext.close();

  assert.deepEqual(errors,[],'Production-browser runs should not emit runtime, console or request errors.');
  assert.deepEqual(badResponses,[],'Root and subpath production assets should load without HTTP errors.');
  console.log(JSON.stringify({base,rootRoute:'safe passage → Charon → Tomb Plunderer → Bronze Gatekeeper → floor exit',
    subpathRoute:'safe passage → Charon → Tomb Plunderer → Bronze Gatekeeper → floor exit',riskRoute:'five true defeats → zero Threads → fresh restart',mobile:mobileLayout,
    fpsSaveKeys:Object.keys(saveBefore),errors,badResponses,artifacts:artifactRoot},null,2));
  await browser.close(); server.kill('SIGTERM');
}

run().catch(async error=>{
  console.error(error);
  await browser?.close(); server?.kill('SIGTERM'); process.exitCode=1;
});
