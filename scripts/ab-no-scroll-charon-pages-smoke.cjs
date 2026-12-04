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
for(const [width,height] of [[740,360],[740,320],[390,844]]){
 const page=await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true});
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
 assert.equal(await page.locator('.play-charon-inventory .ab-item-board-art').count(),3,'All three merchant items share one inventory board.');
 assert.equal(await page.locator('.play-charon-offer-page').count(),3,'All prices are presented together, not paged.');
 assert.equal(await page.getByRole('button',{name:'Next offer'}).count(),0,'The touch shop is not a carousel.');
 assert.ok(await page.locator('.play-compact-nav button').count()>=3,'Pack and map tabs remain available while Charon is open.');
 const buyButtons=page.locator('.play-charon-buy');const leave=page.getByRole('button',{name:'Leave Charon'});
 for(const [index,control] of [...await buyButtons.all(),leave].entries()){
  const check=await control.evaluate(e=>{const r=e.getBoundingClientRect(),root=document.querySelector('.play04');return {r:r.toJSON(),hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),height:root.scrollHeight,client:root.clientHeight,scroll:root.scrollTop}});
  assert.ok(check.r.height>=44&&check.r.left>=0&&check.r.right<=width&&check.r.top>=0&&check.r.bottom<=height&&check.hit,JSON.stringify({width,height,index,check}));
  assert.equal(check.height,check.client);assert.equal(check.scroll,0);
 }
 const before=await page.locator('.play04').getAttribute('data-drachmas');
 const info=page.locator('.play-charon-grid-slot[data-offer-id="charon-bronze-aspis"] .play-charon-peek');
 await info.tap();const tooltip=page.locator('body > .play-item-info-portal');await tooltip.waitFor({state:'visible'});
 assert.match(await tooltip.innerText(),/Bronze Aspis/);assert.match(await tooltip.innerText(),/24\s*◈/);
 assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),before,'Tapping an item opens its stats without purchasing.');
 await page.keyboard.press('Escape');await tooltip.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Leave Charon'}).click();await page.locator('.play04[data-floor-phase="explore"]').waitFor();console.log(JSON.stringify({width,height,checked:3}));await page.close();
}
await browser.close();server.kill('SIGTERM');})().catch(e=>{console.error(e);server.kill('SIGTERM');process.exit(1)});
