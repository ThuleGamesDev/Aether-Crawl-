const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const host = '127.0.0.1';
const port = Number(process.env.AB_MOBILE_PORT || 4498);
const base = `http://${host}:${port}/`;
const viteCli = path.resolve('node_modules/vite/bin/vite.js');
const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
const output = process.env.AB_MOBILE_OUT_DIR || '/tmp/maze-mobile-evidence';
let server;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function start() {
  server = spawn(process.execPath, [viteCli, 'preview', '--host', host, '--port', String(port), '--strictPort', '--outDir', 'dist'], {stdio:'ignore'});
  for (let i=0;i<80;i++) { try { const r=await fetch(base); if (r.ok) return; } catch {} await wait(250); }
  throw new Error('Production preview did not start.');
}
async function screenshot(page,name){fs.mkdirSync(output,{recursive:true});await page.screenshot({path:path.join(output,name),fullPage:true});}
async function layout(page, label, stacked=false) {
  const result = await page.evaluate(() => {
    const root=document.querySelector('.play04'), scene=document.querySelector('.play-center'), pack=document.querySelector('.play-pack'), enemy=document.querySelector('.play-enemy'), canvas=document.querySelector('.play-scene canvas'), forward=document.querySelector('.play-controls [data-motion="forward"]');
    const rect=el=>{const r=el.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}};
    return {viewport:[innerWidth,innerHeight],documentWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,grid:getComputedStyle(document.querySelector('.play-layout')).gridTemplateColumns,scene:rect(scene),pack:rect(pack),enemy:rect(enemy),canvas:rect(canvas),forward:rect(forward),cell:Math.round(document.querySelector('.play-pack .play-board button').getBoundingClientRect().width),pageHeight:root.scrollHeight};
  });
  assert.equal(result.documentWidth,result.clientWidth,`${label}: no horizontal overflow`);
  assert.ok(result.forward.h>=44,`${label}: movement hit area is at least 44px`);
  assert.ok(result.cell>=34,`${label}: inventory cells remain usable (${result.cell}px)`);
  if (stacked) assert.ok(result.pack.y>=result.scene.y+result.scene.h-1, `${label}: portrait panels stack below the scene`);
  else assert.ok(result.scene.x+result.scene.w<=result.pack.x+1 || result.pack.x+result.pack.w<=result.scene.x+1,`${label}: scene and pack are separate columns`);
  return result;
}
async function enter(page) {
  await page.goto(base,{waitUntil:'load'});
  await page.getByRole('button',{name:'Play Autobattler Demo'}).click();
  await page.locator('.play04[data-floor-phase="start-kit"]').waitFor();
  await page.locator('.play-start-kits button[data-start-kit="kopis"]').click();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor();
  await page.waitForFunction(()=>{const canvas=document.querySelector('.play-scene canvas');const pixel=canvas?.getContext('2d').getImageData(280,70,1,1).data;return pixel?.[0]+pixel?.[1]+pixel?.[2]>10;},null,{timeout:5000});
}
async function testPhone(width,height,name) {
  const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await context.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await enter(page);
  const before=await layout(page,name+' explore');
  assert.ok(before.canvas.h<=height*.53+2,`${name}: scene image respects short viewport height`);
  assert.ok(before.forward.y>=0&&before.forward.y+before.forward.h<=height, `${name}: movement starts inside the visible viewport`);
  await screenshot(page,`${name}-explore.png`);
  for(const [motion,expected] of [['forward','→ East · 2,5'],['forward','→ East · 3,5'],['turn-left','↑ North · 3,5'],['forward','↑ North · 3,4'],['forward','↑ North · 3,3'],['turn-right','→ East · 3,3'],['forward','→ East · 4,3']]){
    await page.locator(`.play-controls [data-motion="${motion}"]`).tap();
    await page.waitForFunction(text=>document.querySelector('.play-compass')?.innerText.trim()===text,expected,{timeout:4000});
  }
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 4,3',`${name}: touch movement progresses through the labyrinth`);
  await page.getByRole('button',{name:'Fight',exact:true}).tap();
  await page.locator('.play04[data-floor-phase="battle"]').waitFor({timeout:7000});
  if(width>=700){
    const reads=await page.evaluate(()=>[...document.querySelectorAll('.play-pack,.play-center,.play-enemy')].map(el=>el.getBoundingClientRect().x));
    assert.ok(reads[0]<reads[1]&&reads[1]<reads[2],`${name}: both combat inventories flank the scene`);
    await screenshot(page,`${name}-battle.png`);
  }
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({timeout:20000});
  assert.equal(await page.locator('.play-scene .play-overlay').count(),0,`${name}: loot does not cover the scene with an overlay`);
  const tray=page.locator('.play-loot-tray');
  assert.ok(await tray.isVisible(),`${name}: loot tray is accessible`);
  const choice=tray.locator('[data-loot-option="north-raider-reserve-1"]');
  const card=await choice.boundingBox();
  assert.ok(card.height>=44,`${name}: loot choice has a 44px tap target`);
  assert.ok(card.y>=0&&card.y+card.height<=height,`${name}: the first row of loot choices stays in reach when it opens (y=${card.y})`);
  await screenshot(page,`${name}-loot.png`);
  // Portrait stays a normal scrollable one-column page with accessible movement and loot.
  await page.setViewportSize({width:390,height:844});
  const portrait=await layout(page,`${name} portrait loot`,true);
  assert.ok(portrait.pageHeight>844,`${name}: portrait panels remain reachable by vertical scrolling`);
  assert.equal((await page.locator('.play04').getAttribute('data-floor-phase')),'loot');
  assert.ok(errors.length===0,`${name}: no runtime errors (${errors.join('; ')})`);
  await screenshot(page,`${name}-portrait-loot.png`);
  await page.setViewportSize({width,height});
  await choice.tap();
  await page.locator('.play-pack .play-board button[data-cell="2,0"]').tap();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({timeout:5000});
  assert.equal(await page.locator('.play-pack .play-board button[data-item-id="north-xiphos"]').count(),3,`${name}: touch places the complete item footprint in landscape`);
  await context.close();
  return {landscape:before,portrait};
}
let browser;
(async()=>{
  await start();browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox']});
  const short=await testPhone(740,360,'phone-740x360');
  const larger=await testPhone(844,390,'phone-844x390');
  const desktopContext=await browser.newContext({viewport:{width:1440,height:900}});const desktop=await desktopContext.newPage();await enter(desktop);
  const desktopLayout=await layout(desktop,'desktop');
  const columns=await desktop.locator('.play-layout').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length);
  assert.equal(columns,3,'Desktop retains its three-column layout');
  await screenshot(desktop,'desktop-explore.png');
  const tabletContext=await browser.newContext({viewport:{width:1024,height:768},deviceScaleFactor:1,isMobile:true,hasTouch:true});const tablet=await tabletContext.newPage();await enter(tablet);
  const tabletLayout=await layout(tablet,'tablet');
  assert.ok(tabletLayout.scene.w>350,'Tablet keeps a roomy scene alongside the inventories');
  assert.ok(tabletLayout.cell>=44,'1024px touch tablet has at least 44px inventory targets');
  assert.ok(tabletLayout.pack.x<tabletLayout.scene.x&&tabletLayout.scene.x<tabletLayout.enemy.x,'Landscape tablet keeps both boards beside the scene');
  await screenshot(tablet,'tablet-explore.png');
  console.log(JSON.stringify({screenshots:output,phone740:short,phone844:larger,tablet:tabletLayout,desktop:desktopLayout},null,2));
  await browser.close();server.kill('SIGTERM');
})().catch(async error=>{console.error(error);if(browser)await browser.close();if(server)server.kill('SIGTERM');process.exitCode=1;});
