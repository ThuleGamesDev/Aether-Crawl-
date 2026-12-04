const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const port = Number(process.env.AB_MENU_PORT || 4533);
const origin = `http://127.0.0.1:${port}`;
const base = process.env.AB_MENU_BASE || '/';
const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
const saveKey = 'maze_of_the_minotaur_fps_r2a_save_v2';
const legacyBytes = ' { "version": 8, "qualifier": "legacy test bytes" }\n';
const server = spawn(process.execPath,[path.resolve('node_modules/vite/bin/vite.js'),'preview','--host','127.0.0.1','--port',String(port),'--strictPort','--outDir',process.env.AB_MENU_OUT_DIR||'dist','--base',base,'--bypass-lock'],{stdio:'ignore'});

async function ready() {
  for (let i=0;i<80;i++) {
    if (server.exitCode !== null) throw new Error('Production preview failed to start.');
    try { if ((await fetch(origin+base)).ok) return; } catch {}
    await new Promise(resolve=>setTimeout(resolve,200));
  }
  throw new Error('Production preview did not start.');
}
async function fits(page) {
  const shape=await page.evaluate(()=>{
    const rects=[...document.querySelectorAll('.expedition-menu button, .expedition-menu h1, .expedition-menu-guide:not([hidden])')].map(e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom,r.height]});
    return {viewport:[innerWidth,innerHeight],document:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],rects};
  });
  const [w,h]=shape.viewport;
  assert.ok(shape.document[0]<=w+1&&shape.document[1]<=h+1,`Menu fits without scroll: ${JSON.stringify(shape)}`);
  assert.ok(shape.rects.every(([left,top,right,bottom])=>left>=0&&top>=0&&right<=w+1&&bottom<=h+1),`Menu controls and help are visible: ${JSON.stringify(shape)}`);
  assert.ok(await page.locator('.expedition-menu-actions button').evaluateAll(nodes=>nodes.every(e=>e.getBoundingClientRect().height>=44)),'Touch targets are at least 44 pixels.');
}

(async()=>{
  let browser;
  try {
    await ready();
    browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
    for(const [width,height,old] of [[1440,900,false],[740,320,true],[390,844,true]]){
      const ctx=await browser.newContext({viewport:{width,height},isMobile:width<800,hasTouch:width<800,
        storageState:old?{cookies:[],origins:[{origin,localStorage:[{name:saveKey,value:legacyBytes}]}]}:undefined});
      const page=await ctx.newPage();
      const pageErrors=[];page.on('pageerror',err=>pageErrors.push(err.message));
      await page.goto(origin+base+(old?'?mode=legacy-fps-qa':''),{waitUntil:'load'});
      await page.locator('.expedition-menu h1').waitFor();
      for(const name of ['Continue Run','New Run','Play Autobattler Demo']) assert.equal(await page.getByRole('button',{name,exact:true}).count(),0);
      assert.equal(await page.locator('.fps-menu-screen').count(),0,'The shipped game does not mount historical FPS even with a query flag.');
      const art=await page.locator('.expedition-menu img:not(.expedition-menu-guide img)').evaluateAll(imgs=>imgs.map(img=>[new URL(img.currentSrc).pathname,img.naturalWidth]));
      assert.equal(art.length,3); assert.ok(art.every(([src,size])=>size>0&&src.startsWith(base+'assets/maze/menu/')),JSON.stringify(art));
      await fits(page);
      const help=page.getByRole('button',{name:'How to play',exact:true});
      await help.click();await page.locator('#expedition-menu-guide').waitFor();await fits(page);
      assert.equal(await help.getAttribute('aria-expanded'),'true');
      await help.click();
      const start=page.getByRole('button',{name:'New Expedition',exact:true});
      if(width>=800){await start.focus();await page.keyboard.press('Enter');}else await start.tap();
      await page.locator('.play04[data-floor-phase="hero-select"]').waitFor();
      assert.equal(await page.locator('[data-hero-choice]').count(),3,'Expedition starts at the real hero selector.');
      await page.getByRole('button',{name:'Main menu',exact:true}).click();
      await page.locator('.expedition-menu h1').waitFor();
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),saveKey),old?legacyBytes:null,'Historical save bytes unchanged, no new FPS save created.');
      assert.deepEqual(pageErrors,[]);
      await ctx.close();
    }
    console.log(JSON.stringify({base,viewports:['1440x900','740x320','390x844'],legacySaveBytes:'unchanged',result:'passed'}));
  } finally { if(browser) await browser.close(); server.kill('SIGTERM'); }
})().catch(err=>{console.error(err);process.exitCode=1;});
