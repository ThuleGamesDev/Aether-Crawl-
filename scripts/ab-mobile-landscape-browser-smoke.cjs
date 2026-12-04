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
  server = spawn(process.execPath, [viteCli, 'preview', '--host', host, '--port', String(port), '--strictPort', '--outDir', 'dist', '--bypass-lock'], {stdio:'ignore'});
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
  assert.ok(result.pageHeight<=result.viewport[1]+1,`${label}: no vertical overflow (${result.pageHeight})`);
  return result;
}
async function enter(page) {
  await page.goto(base,{waitUntil:'load'});
  await page.getByRole('button',{name:'New Expedition'}).click();
  await page.locator('.play04[data-floor-phase="hero-select"]').waitFor();
  await page.locator('.play-hero-choice button[data-hero-choice="hoplite"]').click();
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
  for(const [name,selector] of [['Pack','.play-pack .play-board button'],['Enemy & map','.play-map'],['World','.play-controls [data-motion="forward"]']]){
    const tab=page.getByRole('button',{name,exact:true});const box=await tab.boundingBox();assert.ok(box&&box.height>=44,`${name}: tab target`);const hit=await tab.evaluate(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))});assert.ok(hit,`${name}: tab is hittable`);await tab.tap();await page.locator(selector).first().waitFor({state:'visible'});const rootBounds=await page.locator('.play04').evaluate(e=>({scroll:e.scrollHeight,client:e.clientHeight,top:e.scrollTop}));assert.ok(rootBounds.scroll<=rootBounds.client+1&&rootBounds.top===0,`${name}: no scroll ${JSON.stringify(rootBounds)} ${JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll(".play04 *")].map(e=>({c:e.className,r:e.getBoundingClientRect().toJSON()})).filter(x=>x.r.width&&x.r.bottom>innerHeight).slice(0,8)))}`);if(name==='Pack'){const board=page.locator('.play-pack .play-board');const bb=await board.boundingBox();assert.ok(bb&&bb.y+bb.height<=height&&bb.width>=180,`complete usable pack ${JSON.stringify(bb)}`);const cell=page.locator('.play-pack .play-board button[data-cell="1,1"]');const snapshot=()=>cell.evaluate(e=>{const r=e.getBoundingClientRect();return {rect:r.toJSON(),hit:document.elementsFromPoint(r.x+r.width/2,r.y+r.height/2).map(n=>n.tagName+'.'+n.className),active:document.activeElement?.outerHTML,cell:e.outerHTML,phase:document.querySelector('.play04').dataset.floorPhase,view:document.querySelector('.play-layout').dataset.compactView,selected:[...document.querySelectorAll('.play-board button.selected')].map(n=>n.outerHTML)}});await page.evaluate(()=>{window.__tapEvents=[];for(const type of ['pointerdown','touchstart','pointerup','touchend','click','focusin'])for(const capture of [true,false])document.addEventListener(type,e=>{const target=e.target;window.__tapEvents.push({type,capture,target:target instanceof Element?target.outerHTML.slice(0,240):String(target),prevented:e.defaultPrevented,active:document.activeElement?.outerHTML,selected:document.querySelectorAll('.play-board .selected').length,portal:document.querySelector('body > .play-item-info-portal')?.getAttribute('aria-label'),scroll:document.querySelector('.play04')?.scrollTop});},capture)});const before=await snapshot();await cell.tap();try {await page.locator('.play-pack .play-board button[data-cell="1,1"].selected').waitFor({state:'visible',timeout:3000});}catch(e){console.error('TAP_DIAG',JSON.stringify({width,height,before,after:await snapshot(),events:await page.evaluate(()=>window.__tapEvents)}));throw e;} console.log('TAP_TRACE',JSON.stringify({width,height,before,after:await snapshot()}));} const visibleBox=await page.locator(selector).first().boundingBox();assert.ok(visibleBox&&visibleBox.x>=0&&visibleBox.y>=0&&visibleBox.x+visibleBox.width<=width+1&&visibleBox.y+visibleBox.height<=height+1,`${name}: view fits viewport ${JSON.stringify(visibleBox)} in ${width}x${height}`);assert.equal(await page.locator('.play04').evaluate(e=>e.scrollTop),0);
  }
  const before=await layout(page,name+' explore');
  assert.ok(before.canvas.h<=height*.53+2,`${name}: scene image respects short viewport height`);
  assert.ok(before.forward.y>=0&&before.forward.y+before.forward.h<=height, `${name}: movement starts inside the visible viewport`);
  await screenshot(page,`${name}-explore.png`);
  for(const [motion,expected] of [['forward','→ East · 2,5'],['forward','→ East · 3,5'],['turn-left','↑ North · 3,5'],['forward','↑ North · 3,4'],['forward','↑ North · 3,3'],['turn-right','→ East · 3,3'],['forward','→ East · 4,3']]){
    await page.locator(`.play-controls [data-motion="${motion}"]`).tap();
    await page.waitForFunction(text=>document.querySelector('.play-compass')?.innerText.trim()===text,expected,{timeout:4000});
    if(expected==='→ East · 3,5') await page.getByRole('button',{name:'North · safer'}).tap();
  }
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 4,3',`${name}: touch movement progresses through the labyrinth`);
  await page.getByRole('button',{name:'Fight',exact:true}).tap();
  await page.locator('.play04[data-floor-phase="battle"]').waitFor({timeout:7000});
  if(width>=700){
    const reads=await page.evaluate(()=>[...document.querySelectorAll('.play-pack,.play-center,.play-enemy')].map(el=>el.getBoundingClientRect().x));
    assert.ok(reads[0]<reads[1]&&reads[1]<reads[2],`${name}: both combat inventories flank the scene`);
    const battleTime=Number(await page.locator('.play04').getAttribute('data-combat-time'));
    for(const view of ['Enemy build','Pack','Enemy & map','World']) { const tab=page.getByRole('button',{name:view,exact:true});const hit=await tab.evaluate(e=>{const r=e.getBoundingClientRect();return r.height>=44&&e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))});assert.ok(hit,`${name}: ${view} battle tab is reachable, phase=${await page.locator('.play04').getAttribute('data-floor-phase')}, box=${JSON.stringify(await tab.boundingBox())}, hit=${JSON.stringify(await tab.evaluate(e=>{const r=e.getBoundingClientRect();return document.elementsFromPoint(r.x+r.width/2,r.y+r.height/2).map(n=>n.outerHTML.slice(0,160))}))}`);await tab.tap(); if(view==='Enemy & map') await page.locator('.play-map').waitFor({state:'visible'}); else if(view==='Pack'||view==='Enemy build'){const board=page.locator(view==='Pack'?'.play-pack .play-board':'.play-enemy .play-board');await board.waitFor({state:'visible'});const rect=await board.boundingBox();assert.ok(rect&&rect.width>=180&&rect.y+rect.height<=height,`${view} readable: ${JSON.stringify(rect)}`);} else {await page.locator('.play-pack .play-board').waitFor({state:'visible'});await page.locator('.play-enemy .play-board').waitFor({state:'visible'});} const state=await page.locator('.play04').evaluate(e=>({top:e.scrollTop,height:e.scrollHeight,client:e.clientHeight}));assert.equal(state.top,0);assert.ok(state.height<=state.client+1,`${view}: no overflow ${JSON.stringify(state)} ${JSON.stringify(await page.evaluate(()=>({phase:document.querySelector('.play04').dataset.floorPhase,boxes:[...document.querySelectorAll('.play04 *')].map(e=>({selector:e.tagName+'.'+(typeof e.className==='string'?e.className.replaceAll(' ','.'):''),rect:e.getBoundingClientRect().toJSON()})).filter(x=>x.rect.width>0&&x.rect.bottom>innerHeight).sort((a,b)=>b.rect.bottom-a.rect.bottom).slice(0,8)})))}`); if(view==='Enemy build'){await page.waitForFunction(t=>document.querySelector('.play04')?.dataset.floorPhase==='battle'&&Number(document.querySelector('.play04')?.dataset.combatTime)>t,battleTime,{timeout:3000});await screenshot(page,`${name}-battle.png`);} }
  }
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({timeout:20000});
  assert.equal(await page.locator('.play-scene .play-overlay').count(),0,`${name}: loot does not cover the scene with an overlay`);
  assert.equal(await page.locator('.play-layout').getAttribute('data-compact-view'),'world','Battle settlement resets the exclusive view');
  const tray=page.locator('.play-loot-tray');
  assert.ok(await tray.isVisible(),`${name}: loot tray is accessible`);
  const choice=tray.locator('[data-loot-option="north-raider-reserve-1"]');
  const card=await choice.boundingBox();
  assert.ok(card.height>=44,`${name}: loot choice has a 44px tap target`);
  assert.ok(card.y>=0&&card.y+card.height<=height,`${name}: the first row of loot choices stays in reach when it opens (y=${card.y})`);
  await screenshot(page,`${name}-loot.png`);
  // Rotate while loot is pending and verify the current decision stays in view.
  await page.setViewportSize({width:390,height:844});
  const portrait=await page.locator('.play04').evaluate(e=>({pageHeight:e.scrollHeight,clientHeight:e.clientHeight,scrollTop:e.scrollTop}));
  assert.ok(portrait.pageHeight<=portrait.clientHeight+1 && portrait.scrollTop===0,`${name}: portrait loot fits without scrolling`);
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
  const shorter=await testPhone(740,320,'phone-740x320');
  const desktopContext=await browser.newContext({viewport:{width:1440,height:900}});const desktop=await desktopContext.newPage();await enter(desktop);
  const desktopLayout=await layout(desktop,'desktop');
  assert.equal(desktopLayout.scene.w,1440,'Desktop uses a viewport-wide first-person stage.');
  assert.ok(desktopLayout.pack.x<desktopLayout.enemy.x,'Desktop retains the pack on the left and map on the right.');
  const desktopMap=await desktop.locator('.play-enemy .play-map').boundingBox();
  assert.ok(desktopMap&&desktopMap.y>=0&&desktopMap.y+desktopMap.height<=900,'Desktop exploration retains the minimap in the viewport.');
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
