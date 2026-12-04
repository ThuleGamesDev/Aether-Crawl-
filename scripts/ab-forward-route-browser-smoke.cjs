const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const origin = process.env.ROUTE_ORIGIN || 'http://127.0.0.1:4498/';
async function tap(page, locator, label) {
  const info = await locator.evaluate(el => {
    const r=el.getBoundingClientRect(), root=document.querySelector('.play04') || document.documentElement;
    const x=r.left+r.width/2,y=r.top+r.height/2;
    return {rect:r.toJSON(),x,y,hit:el.contains(document.elementFromPoint(x,y)),width:innerWidth,height:innerHeight,scroll:root.scrollTop,scrollHeight:root.scrollHeight,clientHeight:root.clientHeight,phase:root.dataset.floorPhase,view:document.querySelector('.play-layout')?.dataset.compactView,compass:document.querySelector('.play-compass')?.innerText,overflow:[...root.querySelectorAll('*')].map(e=>({name:e.tagName+'.'+e.className,rect:e.getBoundingClientRect().toJSON()})).filter(e=>e.rect.width&&e.rect.height&&e.rect.bottom>innerHeight).slice(-12)};
  });
  assert.ok(info.rect.left>=0 && info.rect.right<=info.width && info.rect.top>=0 && info.rect.bottom<=info.height && info.hit && info.scroll===0 && info.scrollHeight<=info.clientHeight+1,`${label}: ${JSON.stringify(info)}`);
  await page.touchscreen.tap(info.x,info.y);
}
async function movement(page,motion,expected) {
  await tap(page,page.locator(`.play-controls [data-motion="${motion}"]`),motion);
  await page.waitForFunction(value=>document.querySelector('.play-compass')?.innerText.trim()===value,expected,{timeout:5000});
}
async function run(page,route,lose=false) {
  await page.goto(origin,{waitUntil:'networkidle'});
  await tap(page,page.getByRole('button',{name:'Play Autobattler Demo'}),'menu');
  await page.locator('.play04[data-floor-phase="hero-select"]').waitFor({state:'visible'});
  await tap(page,page.locator('.play-hero-choice button[data-hero-choice="hoplite"]'),'hero');
  await tap(page,page.locator(`[data-start-kit="${lose?'kopis':'aspis'}"]`),'kit');
  await movement(page,'forward','→ East · 2,5'); await movement(page,'forward','→ East · 3,5');
  await tap(page,page.getByRole('button',{name:route==='north'?'North · safer':'South · riskier'}),'route');
  const vertical=route==='north'?'↑ North':'↓ South', row=route==='north'?3:7;
  await movement(page,route==='north'?'turn-left':'turn-right',`${vertical} · 3,5`);
  await movement(page,'forward',`${vertical} · 3,${route==='north'?4:6}`);
  await tap(page,page.locator('[data-motion="back"]'),'blocked back');
  assert.equal((await page.locator('.play-compass').innerText()).trim(),`${vertical} · 3,${route==='north'?4:6}`);
  await movement(page,'forward',`${vertical} · 3,${row}`);
  await movement(page,route==='north'?'turn-right':'turn-left',`→ East · 3,${row}`);
  await movement(page,'forward',`→ East · 4,${row}`);
  await tap(page,page.getByRole('button',{name:'Fight',exact:true}),'fight');
  if(lose){
    await page.locator('.play04[data-floor-phase="defeat"]').waitFor({timeout:20000});
    assert.equal(await page.locator('.play04').getAttribute('data-threads'),'4');
    await page.waitForFunction(()=>document.querySelector('.play04')?.dataset.floorPhase==='explore',{},{timeout:10000});
    assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 4,7');
    assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'10');
    assert.equal(await page.getByRole('button',{name:'Fight',exact:true}).count(),1);
    await tap(page,page.locator('[data-motion="back"]'),'retry back blocked');
    assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 4,7');
    console.log('south loss: one thread, encounter checkpoint, retry and route lock verified');return;
  }
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({timeout:20000});
  assert.ok((await page.locator('.play04').getAttribute('data-cleared')).includes(route==='north'?'north-raider':'south-gateward'));
  const lootId=route==='north'?'north-raider-reserve-1':'south-gateward-reserve-1';
  await tap(page,page.locator(`[data-loot-option="${lootId}"]`),'choose loot');
  await tap(page,page.locator(`.play-pack .play-board [data-cell="${route==='north'?'2,0':'0,0'}"]`),'place loot');
  assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'explore');
  assert.ok(await page.locator(`.play-pack [data-item-id="${route==='north'?'north-xiphos':'south-fang'}"]`).count());
  const claimed=await page.locator('.play04').getAttribute('data-claimed');assert.ok(claimed.includes(route==='north'?'north-raider':'south-gateward'));
  await movement(page,'forward',`→ East · 5,${row}`);await movement(page,'forward',`→ East · 6,${row}`);
  await tap(page,page.getByRole('button',{name:'Collect Drachmas'}),'cache');
  const money=await page.locator('.play04').getAttribute('data-drachmas');
  await tap(page,page.locator('[data-motion="back"]'),'cache back blocked');assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),money);
  await movement(page,'forward',`→ East · 7,${row}`);
  await movement(page,route==='north'?'turn-right':'turn-left',`${route==='north'?'↓ South':'↑ North'} · 7,${row}`);
  await movement(page,'forward',`${route==='north'?'↓ South · 7,4':'↑ North · 7,6'}`);
  await movement(page,'forward',`${route==='north'?'↓ South':'↑ North'} · 7,5`);
  await movement(page,route==='north'?'turn-left':'turn-right','→ East · 7,5');
  await movement(page,'forward','→ East · 8,5'); await movement(page,'forward','→ East · 9,5');
  await movement(page,'turn-left','↑ North · 9,5');
  await tap(page,page.getByRole('button',{name:'Talk to Charon'}),'Charon');
  await page.locator('.play04[data-floor-phase="shop"]').waitFor();
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),money);
  await tap(page,page.getByRole('button',{name:'Leave Charon'}),'leave Charon');
  console.log(`${route} victory: loot, cache, route lock and Charon verified (${money} drachmas)`);
}
(async()=>{const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});try{for(const [route,lose] of [['north',false],['south',false],['south',true]]){const context=await browser.newContext({viewport:{width:740,height:360},hasTouch:true,isMobile:true});try{await run(await context.newPage(),route,lose)}finally{await context.close()}}}finally{await browser.close()}})().catch(e=>{console.error(e);process.exitCode=1});
