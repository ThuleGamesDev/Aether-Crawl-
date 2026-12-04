const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

const host = '127.0.0.1';
const port = process.env.AB_LAPTOP_PORT || '4688';
const origin = `http://${host}:${port}/`;

async function waitForPreview() {
  for (let attempt=0;attempt<60;attempt++) {
    try { if ((await fetch(origin)).ok) return; } catch { /* preview starting */ }
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  throw new Error('Production preview did not start');
}

async function exerciseLayout(b) {
    for (const viewport of [{width:1366,height:768},{width:1120,height:600},{width:950,height:570},{width:740,height:360}]) {
      const touch=viewport.width===740;
      const page = await b.newPage({viewport, hasTouch:touch, isMobile:touch, reducedMotion:'reduce'});
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.goto(origin);
      const click = async (target) => {
        await target.waitFor();
        const rect=await target.boundingBox();
        assert(rect, 'Control has no box');
        assert(rect.x>=-1 && rect.y>=-1 && rect.x+rect.width<=viewport.width+1 && rect.y+rect.height<=viewport.height+1,
            `Control outside ${JSON.stringify(viewport)}: ${JSON.stringify(rect)}`);
        if(touch) await target.tap(); else await target.click();
      };
      await click(page.getByRole('button',{name:'New Expedition'}));
      await click(page.locator('[data-hero-choice="stormcaller"]'));
      const stage = async () => {
        await page.locator('canvas[data-camera-pose]').waitFor();
        return await page.locator('canvas[aria-label="First-person labyrinth"]').evaluate(e=>{
          const b=e.getBoundingClientRect(), m=e.closest('main'), r=m.getBoundingClientRect();
          return {width:b.width,height:b.height,x:b.x,y:b.y, mw:r.width,mh:r.height,vw:innerWidth,vh:innerHeight,
            rootOverflow:m.scrollHeight-m.clientHeight, winOverflow:document.documentElement.scrollHeight-innerHeight,
            image:e.style.objectFit||getComputedStyle(e).objectFit};
        });
      };
      const kit=await stage();
      if(!touch) {
        assert(kit.width / kit.mw > .96, `Canvas not full width: ${JSON.stringify(kit)}`);
        assert(kit.height / kit.mh > .87, `Canvas not close to full height: ${JSON.stringify(kit)}`);
        assert(kit.image!=='contain','Canvas has object-fit contain; may show letterbox');
      }
      assert(kit.rootOverflow<=1 && kit.winOverflow<=1, JSON.stringify(kit));
      await click(page.getByRole('button',{name:/Base gear only/}));
      for (let i=0;i<2;i++) await click(page.locator('[data-motion="forward"]'));
      await page.getByRole('button',{name:'North · safer'}).waitFor();
      const fork=await stage();
      if (!touch) {
        assert.equal(Math.round(fork.height),Math.round(kit.height),'Fork prompt changes scene height');
        const pack = page.locator('.play-pack');
        await pack.getByText('Your pack').waitFor();
        const trigger=pack.locator('button[aria-label*="Thunderstone" i]').first();
        assert.equal(await pack.locator('.play-board-info-trigger:visible').count(),0);
        await trigger.hover();
        const tip=page.locator('body > .play-item-info-portal').filter({hasText:'Thunderstone'}).first();
        await tip.waitFor();
        const text=(await tip.innerText()).replace(/\s+/g,' ');
        assert(!/\b2 cells\b|\b1\s*[x×]\s*2\b/i.test(text),text);
        assert(!/Deal 5 physical damage to the opponent/i.test(text),text);
        assert(/shock/i.test(text),text);
        await page.keyboard.press('Escape');
        await tip.waitFor({state:'hidden'});

      }
      await click(page.getByRole('button',{name:'North · safer'}));
      assert.equal(errors.length,0,errors.join('\n'));
      console.log(JSON.stringify({viewport,kit,fork}));
      await page.close();
    }
}

async function exerciseTorch(b) {
  for (const motion of ['no-preference','reduce']) {
    const page=await b.newPage({viewport:{width:1120,height:600},reducedMotion:motion});
    await page.goto(origin);
    await page.getByRole('button',{name:'New Expedition'}).click();
    await page.getByRole('button',{name:'Choose Hoplite'}).click();
    const scene=page.locator('canvas[data-camera-pose]');
    await scene.waitFor();
    await page.waitForFunction(()=>document.querySelector('canvas').width>560);
    const samples=await scene.evaluate(async canvas=>{
      const samples=[canvas.toDataURL()];
      for(let i=0;i<5;i++){
        await new Promise(resolve=>setTimeout(resolve,105));
        samples.push(canvas.toDataURL());
      }
      return new Set(samples).size;
    });
    if(motion==='reduce') assert.equal(samples,1,'Reduced motion keeps torchlight static.');
    else assert(samples>1,'Torch animation changes pixels with the camera still.');
    await page.close();
  }
}

async function exerciseDefeat(b) {
  const page=await b.newPage({viewport:{width:1120,height:600},reducedMotion:'reduce'});
  await page.goto(origin);
  const btn = name=>page.getByRole('button',{name});
  const move=async (dir,position)=>{
    await page.locator(`[data-motion="${dir}"]`).click();
    await page.waitForFunction(value=>document.querySelector('.play-compass')?.textContent.trim()===value,position,{timeout:4000});
  };
  await btn('New Expedition').click();
  await btn('Choose Hoplite').click();
  await page.locator('[data-start-kit="kopis"]').click();
  await move('forward','→ East · 2,5'); await move('forward','→ East · 3,5');
  await move('turn-left','↑ North · 3,5');
  await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.cameraPose?.startsWith('3.5000,5.5000,-1.5708'));
  const before=await page.locator('canvas').evaluate(canvas=>canvas.toDataURL());
  await btn('South · riskier').click();
  await page.waitForFunction(()=>document.querySelector('canvas')?.dataset.sealedTiles==='3,4;7,4');
  const after=await page.locator('canvas').evaluate(canvas=>canvas.toDataURL());
  assert.notEqual(after,before,'Sealing a route changes the actual rendered frame, not only the minimap.');
  // The unchosen passage is physically visible but never passable; check both model and rendering markers.
  const scene=page.locator('canvas[aria-label="First-person labyrinth"]');
  await scene.waitFor();
  await page.locator('[data-motion="forward"]').click();
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'↑ North · 3,5');
  assert.match((await page.locator('[data-map-cell="3,4"]').getAttribute('aria-label'))||'',/sealed|closed|blocked|gate/i);
  await move('turn-right','→ East · 3,5'); await move('turn-right','↓ South · 3,5');
  await move('forward','↓ South · 3,6'); await move('forward','↓ South · 3,7');
  await move('turn-left','→ East · 3,7'); await move('forward','→ East · 4,7');
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  const floor=page.locator('.play04');
  await page.locator('.play04[data-floor-phase="defeat"]').waitFor({timeout:25_000});
  assert.equal(await floor.getAttribute('data-threads'),'4');
  await page.locator('.play04[data-floor-phase="explore"]').waitFor();
  const xp=await floor.getAttribute('data-hero-xp');
  assert(Number(xp)>0,'A genuine defeat still grants existing XP');
  const bypass=page.getByRole('button',{name:/pass|sneak|slip|bypass/i});
  await bypass.waitFor();
  await bypass.click();
  assert.equal(await floor.getAttribute('data-threads'),'4','Bypass does not spend a second Thread');
  assert.equal(await floor.getAttribute('data-hero-xp'),xp,'Bypass does not award XP');
  assert.equal(await floor.getAttribute('data-drachmas'),'10','Bypass grants no Drachmas');
  assert(!((await floor.getAttribute('data-cleared'))||'').includes('south-gateward'),'Bypass does not mark a victory');
  for(const [dir,position] of [['forward','→ East · 5,7'],['forward','→ East · 6,7'],['forward','→ East · 7,7'],['turn-left','↑ North · 7,7'],['forward','↑ North · 7,6'],['forward','↑ North · 7,5'],['turn-right','→ East · 7,5'],['forward','→ East · 8,5'],['forward','→ East · 9,5'],['turn-left','↑ North · 9,5']]) {
    const current=(await page.locator('.play-compass').innerText()).trim();
    if(current!==position) await move(dir,position);
    assert.equal(await btn('Collect Drachmas').count(),0,'A bypass does not unlock the victory cache');
  }
  await btn('Talk to Charon').click();
  await page.locator('.play04[data-floor-phase="shop"]').waitFor();
  assert.equal(await floor.getAttribute('data-drachmas'),'10');
  console.log('Initial South route defeat spends a thread; bypass with no loot/XP/currency; alternate passage remains blocked; reached Charon.');
  await page.close();
}

(async()=>{
  const server = spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host',host,'--port',port,'--strictPort','--bypass-lock'],{stdio:'ignore'});
  let browser;
  try {
    await waitForPreview();
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:true,args:['--no-sandbox']});
    await exerciseLayout(browser);
    await exerciseTorch(browser);
    await exerciseDefeat(browser);
  } finally {
    await browser?.close();
    server.kill('SIGTERM');
  }
})().catch(err=>{console.error(err);process.exitCode=1;});
