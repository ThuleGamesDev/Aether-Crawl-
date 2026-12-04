const assert = require('node:assert/strict');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright');
const cwd=process.cwd();
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4499','--strictPort','--bypass-lock'],{cwd,stdio:'ignore'});
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function ready(){for(let i=0;i<40;i++){try{let r=await fetch('http://127.0.0.1:4499/');if(r.ok)return;}catch{}await wait(250)}throw Error('preview failed')}
async function move(page, motion, expected){await page.locator(`.play-controls [data-motion="${motion}"]`).click();await page.waitForFunction(s=>document.querySelector('.play-compass')?.innerText.trim()===s,expected,{timeout:5000});}
(async()=>{await ready();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || chromium.executablePath(),headless:true,args:['--no-sandbox']});
for(const [width,height] of [[740,360],[390,844]]){
 const run=width;
 const page=await browser.newPage({viewport:{width,height}});
 await page.goto('http://127.0.0.1:4499/',{waitUntil:'networkidle'});
 await page.getByRole('button',{name:'Play Autobattler Demo'}).click();
 await page.locator('.play04[data-floor-phase="hero-select"]').waitFor({state:'visible'});
 await page.locator('.play-hero-choice button[data-hero-choice="hoplite"]').click();
 await page.locator('.play04[data-floor-phase="start-kit"]').waitFor({state:'visible'});
 await page.locator('.play-start-kits button[data-start-kit="kopis"]').click();
 await page.waitForFunction(()=>document.querySelector('.play04')?.dataset.floorPhase==='explore');
 await move(page,'forward','→ East · 2,5'); await move(page,'forward','→ East · 3,5');
 await move(page,'turn-left','↑ North · 3,5'); await move(page,'forward','↑ North · 3,4'); await move(page,'forward','↑ North · 3,3');
 await move(page,'turn-right','→ East · 3,3'); await move(page,'forward','→ East · 4,3');
 assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),'north-raider');
 await page.getByRole('button',{name:'Fight',exact:true}).click();
 await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:20000});
 await page.getByRole('button',{name:'Skip item'}).click();
 for(const [motion,expected] of [['forward','→ East · 5,3'],['forward','→ East · 6,3'],['forward','→ East · 7,3'],['turn-right','↓ South · 7,3'],['forward','↓ South · 7,4'],['forward','↓ South · 7,5'],['turn-left','→ East · 7,5'],['forward','→ East · 8,5'],['forward','→ East · 9,5'],['turn-left','↑ North · 9,5']]) { await move(page,motion,expected); if(expected==='→ East · 6,3') await page.getByRole('button',{name:'Collect Drachmas'}).click(); }
 await page.getByRole('button',{name:'Talk to Charon'}).click(); await page.locator('.play04[data-floor-phase="shop"]').waitFor();
 const data=await page.evaluate(()=>({root:[document.querySelector('.play04').scrollHeight,document.querySelector('.play04').clientHeight],buttons:[...document.querySelectorAll('.play-overlay button')].map(e=>({text:e.textContent,rect:e.getBoundingClientRect().toJSON()}))}));console.log(JSON.stringify({width,height,data})); assert.equal(data.root[0],data.root[1]); for(const b of data.buttons){assert.ok(b.rect.top>=0&&b.rect.bottom<=height&&b.rect.left>=0&&b.rect.right<=width);} await page.getByRole('button',{name:'Buy Bronze Aspis · 24'}).click(); assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'2'); await page.getByRole('button',{name:'Leave Charon'}).click(); await page.locator('.play04[data-floor-phase=\"explore\"]').waitFor(); await move(page,'turn-right','→ East · 9,5'); await page.getByRole('button',{name:'Fight',exact:true}).click(); await page.locator('.play04[data-floor-phase=\"defeat\"]').waitFor({timeout:20000}); assert.equal(await page.locator('.play04').getAttribute('data-threads'),'4'); await page.waitForFunction(()=>document.querySelector('.play04')?.dataset.floorPhase==='explore' && document.querySelector('.play-compass')?.textContent.includes('8,5'),null,{timeout:7000}); console.log('RETURN',width,height); await page.close();
}
await browser.close();server.kill('SIGTERM');})().catch(e=>{console.error(e);server.kill('SIGTERM');process.exit(1)});
