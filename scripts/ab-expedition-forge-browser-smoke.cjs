const assert = require('node:assert/strict');
const {spawn}=require('node:child_process');
const {chromium}=require('playwright');

const host='127.0.0.1';
const port=process.env.AB_FORGE_PORT||'4780';
const origin=`http://${host}:${port}/`;
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host',host,'--port',port,'--strictPort','--bypass-lock'],{stdio:'ignore'});

async function ready() {
  for(let i=0;i<60;i++){
    try { if((await fetch(origin)).ok) return; } catch {}
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  throw new Error('Production preview failed to start.');
}

const sceneSelector = 'canvas[aria-label="First-person labyrinth"]';

function frameFingerprint(canvas) {
  const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let hash = 2166136261;
  for (const byte of data) hash = Math.imul(hash ^ byte, 16777619) >>> 0;
  return { pose: canvas.dataset.cameraPose, width: canvas.width, height: canvas.height, hash };
}

async function verify(browser,viewport,touch,{blockRelief=false, blockActorAndGateRelief=false, captureMaterials=false} = {}) {
  const page=await browser.newPage({viewport,hasTouch:touch,isMobile:touch,reducedMotion:'reduce'});
  if(blockRelief) {
    await page.route('**/amphora.normal.png',route=>route.abort());
    await page.route('**/minoan_floor.normal.png',route=>route.abort());
  }
  if (blockActorAndGateRelief) {
    await page.route(/\/(charon_front|labyrinth_raider|sealed_gate)\.normal\.png$/, route => route.abort());
  }
  const frames = {};
  const scene = page.locator(sceneSelector);
  const capture = async (label, pose) => {
    await page.waitForFunction(({ selector, pose }) =>
      document.querySelector(selector)?.dataset.cameraPose === pose, { selector: sceneSelector, pose });
    frames[label] = await scene.evaluate(frameFingerprint);
  };
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const root=page.locator('.play04');
  const button=(name)=>page.getByRole('button',{name,exact:true});
  const action=async control=>{
    const d=await control.evaluate(e=>{
      const r=e.getBoundingClientRect(),hit=e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      return { x:r.x,y:r.y,right:r.right,bottom:r.bottom,view:[innerWidth,innerHeight],hit};
    });
    assert.ok(d.hit&&d.x>=-1&&d.y>=-1&&d.right<=d.view[0]+1&&d.bottom<=d.view[1]+1,`Control should be visible without scroll: ${JSON.stringify(d)}`);
    if(touch)await control.tap();else await control.click();
  };
  const docNoScroll=async ()=>{
    const dims=await root.evaluate(e=>[e.scrollHeight,e.clientHeight,document.documentElement.scrollHeight,innerHeight]);
    assert.ok(dims[0]<=dims[1]+1&&dims[2]<=dims[3]+1,JSON.stringify(dims));
  };
  const move=async (id,to)=>{
    await action(page.locator(`[data-motion="${id}"]`));
    await page.waitForFunction(value=>document.querySelector('.play-compass')?.innerText.trim()===value,to,{timeout:4000});
  };
  await page.goto(origin,{waitUntil:'networkidle'});
  await action(button('New Expedition'));
  await button('Choose Hoplite').waitFor();
  await action(button('Choose Hoplite'));
  await action(page.locator('[data-start-kit="kopis"]'));
  // All four active surface materials decode, or only the missing optional floor
  // companion falls back while the remaining three still prepare.
  await page.waitForFunction(count=>document.querySelector('canvas[aria-label="First-person labyrinth"]')?.getAttribute('data-surface-materials')===String(count),blockRelief?3:4,{timeout:10000});
  await page.waitForFunction(({ selector, sprites, gate }) => {
    const scene = document.querySelector(selector);
    return scene?.dataset.spriteMaterials === String(sprites) && scene.dataset.gateMaterial === String(gate);
  }, { selector: sceneSelector, sprites: 3 - Number(blockRelief) - 2 * Number(blockActorAndGateRelief), gate: !blockActorAndGateRelief });
  if(touch) await action(button('Pack'));
  const tables=page.getByRole('region',{name:'Hero attributes'});
  await tables.getByRole('heading',{name:'Secondary Stats'}).waitFor();
  assert.deepEqual(await tables.locator('[data-hero-stat]').allTextContents(),['10','5','5','10']);
  assert.deepEqual(await tables.locator('[data-hero-derived]').allTextContents(),['+1','+0','+0','0%','150% + 1']);
  await docNoScroll();
  if(touch) await action(button('World'));
  await move('forward','→ East · 2,5');await move('forward','→ East · 3,5');
  await action(button('North · safer'));
  if (captureMaterials) {
    await move('turn-right', '↓ South · 3,5');
    await capture('sealed gate', '3.5000,5.5000,1.5708');
    await move('turn-left', '→ East · 3,5');
  }
  for(const [id,to] of [['turn-left','↑ North · 3,5'],['forward','↑ North · 3,4'],['forward','↑ North · 3,3'],['turn-right','→ East · 3,3'],['forward','→ East · 4,3']])await move(id,to);
  if (captureMaterials) await capture('Labyrinth Raider', '4.5000,3.5000,0.0000');
  await action(button('Fight'));
  const reward=page.locator('[data-loot-option="north-raider-1"]');
  await reward.waitFor({timeout:25_000});
  await action(reward);
  await action(page.locator('.play-pack [data-cell="4,0"]'));
  await move('forward','→ East · 5,3');
  const vase=button('Collect Drachmas');
  await vase.waitFor();
  // Check that the prepared relief is used by the real north-cache draw, not only registered.
  await page.waitForFunction(blocked=>{
    const canvas=document.querySelector('canvas[aria-label="First-person labyrinth"]');
    return canvas?.getAttribute('data-world-relief-active') === String(!blocked) &&
      (blocked ? !canvas.hasAttribute('data-world-relief') : canvas.getAttribute('data-world-relief')==='amphora');
  },blockRelief,{timeout:10000});
  await move('turn-left','↑ North · 5,3');
  assert.equal(await vase.count(),0,'An adjacent vase behind or beside the hero is not an active target.');
  await move('turn-right','→ East · 5,3');
  const purse=Number(await root.getAttribute('data-drachmas'));
  if(touch)await action(vase);
  else await page.keyboard.press('e');
  assert.equal(await root.getAttribute('data-drachmas'),String(purse+8));
  assert.equal(await page.locator('.play-compass').innerText(),'→ East · 5,3','Taking the vase loot does not move the hero.');
  await move('forward','→ East · 6,3');
  assert.equal(await vase.count(),0,'Walking onto the vase cannot collect it again.');
  for(const [id,to] of [['forward','→ East · 7,3'],['turn-right','↓ South · 7,3'],['forward','↓ South · 7,4'],['forward','↓ South · 7,5'],['turn-left','→ East · 7,5'],['forward','→ East · 8,5']])await move(id,to);
  const gold=await root.getAttribute('data-drachmas');
  await action(button('Open forge'));
  const forge=page.getByRole('region',{name:'Olympian Forge'});
  await forge.waitFor();
  await action(button('Leave forge'));
  await move('forward','→ East · 9,5');
  await action(button('Talk to Charon'));
  await action(button('Leave Charon'));
  if (captureMaterials) {
    await move('turn-left', '↑ North · 9,5');
    await capture('Charon', '9.5000,5.5000,-1.5708');
    await move('turn-right', '→ East · 9,5');
  }
  await action(button('Open forge'));
  await forge.waitFor();
  assert.equal(await page.locator('.play-compass').innerText(),'→ East · 9,5','Reopening the Forge does not backtrack or teleport the player.');
  assert.match(await forge.innerText(),/2 × Tier I\s*→\s*1 × Tier II/);
  assert.match(await forge.locator('.play-forge-changes').innerText(),/Damage[\s\S]*9\s*→\s*10/i);
  await docNoScroll();
  await action(button('Fuse 2 → 1 · Free'));
  assert.equal(await root.getAttribute('data-drachmas'),gold);
  assert.equal(await forge.locator('[data-forge-fuse]').count(),0);
  await action(button('Leave forge'));
  await action(button('Open forge'));
  assert.equal(await forge.locator('[data-forge-fuse]').count(),0,'Reopening does not recreate consumed ingredients.');
  assert.equal(await root.getAttribute('data-drachmas'),gold);
  await action(button('Leave forge'));
  if(touch) await action(button('Pack'));
  const survivor=page.locator('.play-pack button[data-item-id="bronze_kopis"]');
  assert.equal(await survivor.count(),2,'One two-cell Kopis remains in the original placement.');
  assert.match(await survivor.first().getAttribute('aria-label'),/Tier 2/);
  assert.equal(await page.locator('.play-pack button[data-item-id]:not([data-item-id="bronze_kopis"])').count(),0,'The spare was consumed exactly once.');
  await docNoScroll();
  assert.deepEqual(errors,[]);
  console.log(`Forge: ${viewport.width}×${viewport.height}, stats, return from Charon and real North loot fusion verified`);
  await page.close();
  return frames;
}

// Compare the actual rendered scene at the same camera pose, not just decoded assets.
async function surfaceFrame(browser,enabled){
  const page=await browser.newPage({viewport:{width:1366,height:768},reducedMotion:'reduce'});
  try{
    if(!enabled) await page.route('**/materials/minoan_*.normal.png',route=>route.abort());
    await page.goto(origin,{waitUntil:'networkidle'});
    await page.getByRole('button',{name:'New Expedition',exact:true}).click();
    await page.getByRole('button',{name:'Choose Hoplite',exact:true}).click();
    await page.locator('[data-start-kit="kopis"]').click();
    const scene=page.locator('canvas[aria-label="First-person labyrinth"]');
    await page.waitForFunction(count=>{
      const c=document.querySelector('canvas[aria-label="First-person labyrinth"]');
      return c?.dataset.cameraPose && c.dataset.surfaceMaterials===String(count) && c.dataset.surfaceMaterialsPainted===String(count);
    },enabled?4:0,{timeout:10000});
    return await scene.evaluate(frameFingerprint);
  }finally{await page.close();}
}
async function verifySurfacePixels(browser){
  const plain=await surfaceFrame(browser,false);
  const relief=await surfaceFrame(browser,true);
  assert.deepEqual([relief.pose,relief.width,relief.height],[plain.pose,plain.width,plain.height],
    'Surface material fallback must not change camera pose or raster size.');
  assert.notEqual(relief.hash,plain.hash,'Prepared surface materials must affect the real Expedition pixels.');
  console.log('Dungeon surface maps affect actual pixels and preserve the camera pose.');
}

let browser;
(async()=>{
  await ready();
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:true,args:['--no-sandbox']});
  await verifySurfacePixels(browser);
  const lit = await verify(browser, {width:1366,height:768}, false, {captureMaterials:true});
  const plain = await verify(browser, {width:1366,height:768}, false, {captureMaterials:true, blockActorAndGateRelief:true});
  for (const [label, {hash, ...frame}] of Object.entries(lit)) {
    const {hash: plainHash, ...plainFrame} = plain[label];
    assert.deepEqual(frame, plainFrame, label + ' fallback preserves pose and raster size');
    assert.notEqual(hash, plainHash, label + ' relief changes visible pixels');
  }
  console.log('Charon, Labyrinth Raider and sealed gate maps affect actual pixels and fall back independently of surface maps.');
  await verify(browser,{width:740,height:360},true);
  await verify(browser,{width:740,height:320},true,{blockRelief:true});
})().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill('SIGTERM');});
