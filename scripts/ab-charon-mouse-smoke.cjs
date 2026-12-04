const assert = require('node:assert/strict');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright');
const cwd=process.cwd();
const port=Number(process.env.AB_CHARON_PORT||4499);
const base=`http://127.0.0.1:${port}/`;
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(port),'--strictPort','--bypass-lock'],{cwd,stdio:'ignore'});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function ready(){for(let i=0;i<40;i++){try{let r=await fetch(base);if(r.ok)return;}catch{}await wait(250)}throw Error('preview failed')}
async function move(page, motion, expected){await page.locator(`.play-controls [data-motion="${motion}"]`).click();await page.waitForFunction(s=>document.querySelector('.play-compass')?.innerText.trim()===s,expected,{timeout:5000});}
(async()=>{await ready();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || chromium.executablePath(),headless:true,args:['--no-sandbox']});
for(const [width,height] of [[740,360],[740,320]]){
 const run=width;
 const page=await browser.newPage({viewport:{width,height},isMobile:false,hasTouch:false});
 await page.goto(base,{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'New Expedition'}).click();
 await page.locator('.play04[data-floor-phase="hero-select"]').waitFor({state:'visible'});
 await page.locator('.play-hero-choice button[data-hero-choice="hoplite"]').click();
 await page.locator('.play04[data-floor-phase="start-kit"]').waitFor({state:'visible'});
 await page.locator('.play-start-kits button[data-start-kit="kopis"]').click();
 await page.waitForFunction(()=>document.querySelector('.play04')?.dataset.floorPhase==='explore');
 await move(page,'forward','→ East · 2,5'); await move(page,'forward','→ East · 3,5');
 await page.getByRole('button',{name:'North · safer'}).click();
 await move(page,'turn-left','↑ North · 3,5'); await move(page,'forward','↑ North · 3,4'); await move(page,'forward','↑ North · 3,3');
 await move(page,'turn-right','→ East · 3,3'); await move(page,'forward','→ East · 4,3');
 assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),'north-raider');
 await page.getByRole('button',{name:'Fight',exact:true}).click();
 await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:20000});
 await page.getByRole('button',{name:'Skip item'}).click();
 for(const [motion,expected] of [['forward','→ East · 5,3'],['forward','→ East · 6,3'],['forward','→ East · 7,3'],['turn-right','↓ South · 7,3'],['forward','↓ South · 7,4'],['forward','↓ South · 7,5'],['turn-left','→ East · 7,5'],['forward','→ East · 8,5'],['forward','→ East · 9,5'],['turn-left','↑ North · 9,5']]) { await move(page,motion,expected); if(expected==='→ East · 6,3') await page.getByRole('button',{name:'Collect Drachmas'}).click(); }
 await page.getByRole('button',{name:'Talk to Charon'}).click(); await page.locator('.play04[data-floor-phase="shop"]').waitFor();
 const portrait=page.locator('[data-charon-portrait]');
 await portrait.waitFor({state:'visible'});
 assert.ok(await portrait.evaluate(async img=>{await img.decode();return img.naturalWidth>0&&new URL(img.src).pathname.endsWith('/characters/charon/charon_portrait.png');}),'Charon has his own existing portrait in the shop.');

 for(let index=0;index<3;index++){
  const active=page.locator('.play-charon-offer-page[data-active="true"]');const buy=active.locator('button').first();const card=active.locator('.play-charon-peek');
  assert.equal(await active.locator('.play-item-info-trigger:visible').count(),0,'Mouse users do not need a separate item info button.');
  for(const control of [buy,page.getByRole('button',{name:'Next offer'}),page.getByRole('button',{name:'Leave Charon'})]){const check=await control.evaluate(e=>{const r=e.getBoundingClientRect(),root=document.querySelector('.play04');return {r:r.toJSON(),hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),height:root.scrollHeight,client:root.clientHeight,scroll:root.scrollTop}});assert.ok(check.r.height>=44&&check.r.left>=0&&check.r.right<=width&&check.r.top>=0&&check.r.bottom<=height&&check.hit,JSON.stringify({width,height,index,check}));assert.equal(check.height,check.client);assert.equal(check.scroll,0);}
  const before=await page.locator('.play04').getAttribute('data-drachmas');await card.hover();await page.locator('body > .play-item-info-portal').waitFor({state:'visible'});assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),before);await page.keyboard.press('Escape');await page.locator('body > .play-item-info-portal').waitFor({state:'hidden'});await page.getByRole('button',{name:'Next offer'}).click();
 }
 await page.getByRole('button',{name:'Next offer'}).click(); await page.locator('.play-charon-offer-page[data-active="true"] button').first().click(); assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'6'); await page.getByRole('button',{name:'Leave Charon'}).click(); await page.getByRole('button',{name:'Talk to Charon'}).click(); assert.ok(await page.locator('.play-charon-offer-page[data-active="true"] button').first().isDisabled()); assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'6'); assert.match(await page.locator('.play-charon-offer-page[data-active="true"] button').first().innerText(),/Sold/); await page.getByRole('button',{name:'Next offer'}).click(); let other=page.locator('.play-charon-offer-page[data-active="true"] button').first(); assert.ok(await other.isDisabled()); assert.doesNotMatch(await other.innerText(),/Sold/); assert.match(await other.innerText(),/18/);
 const unaffordable=page.locator('.play-charon-offer-page[data-active="true"] .play-charon-peek');
 const offerDetails=page.locator('body > .play-item-info-portal');
 await unaffordable.hover(); await offerDetails.waitFor({state:'visible'});
 assert.match(await offerDetails.innerText(),/Ambrosia Flask/);
 await page.mouse.move(2,2);
 await offerDetails.waitFor({state:'hidden'});
 await unaffordable.focus(); await offerDetails.waitFor({state:'visible'});
 await page.keyboard.press('Escape'); await offerDetails.waitFor({state:'hidden'});
 assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'6');
 await page.getByRole('button',{name:'Next offer'}).click(); other=page.locator('.play-charon-offer-page[data-active="true"] button').first(); assert.ok(await other.isDisabled()); assert.doesNotMatch(await other.innerText(),/Sold/); assert.match(await other.innerText(),/24/); await page.getByRole('button',{name:'Leave Charon'}).click();await page.locator('.play04[data-floor-phase="explore"]').waitFor();console.log(JSON.stringify({width,height,checked:3}));await page.close();
}
await browser.close();server.kill('SIGTERM');})().catch(e=>{console.error(e);server.kill('SIGTERM');process.exit(1)});
