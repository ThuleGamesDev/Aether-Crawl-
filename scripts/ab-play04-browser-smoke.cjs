const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const basePath = process.env.AB_PLAY04_BASE || '/';
const base = `/${basePath.split('/').filter(Boolean).join('/')}${basePath === '/' ? '' : '/'}`;
const outDir = process.env.AB_PLAY04_OUT_DIR || 'dist';
const artifactRoot = path.resolve(process.env.AB_PLAY04_ARTIFACT_ROOT || 'docs/evidence/AB_PLAY05A2/browser',base === '/' ? 'root' : 'subpath');
const host = '127.0.0.1';
const firstPort = Number(process.env.AB_PLAY04_PORT || 4487);
const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
const viteCli = path.resolve('node_modules/vite/bin/vite.js');
let server;
let browser;
let vfxEvidenceCaptured=false;
let vfxFinalEvidenceCaptured=false;

const wait = ms => new Promise(resolve => setTimeout(resolve,ms));
async function closeItemInfo(page) {
  const card=page.locator('body > .play-item-info-portal');
  if(await card.isVisible()){
    await page.mouse.move(0,0);
    await card.waitFor({state:'hidden'});
  }
}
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
async function capture(page,name,animations='disabled') {
  fs.mkdirSync(artifactRoot,{recursive:true});
  const filename=path.join(artifactRoot,name);
  await page.screenshot({path:filename,fullPage:true,animations});
  return filename;
}
async function assertHeroFullHp(page,label='Hero HP') {
  const state=await page.locator('.play04').evaluate(run=>({current:Number(run.dataset.heroCurrentHp),max:Number(run.dataset.heroMaxHp),text:run.querySelector('.play-hero-stats')?.innerText.replace(/\s+/g,' ').trim()}));
  assert.equal(state.current,state.max,`${label}: current HP equals the attribute-derived maximum (${JSON.stringify(state)}).`);
  const expected=String(state.max/1000);
  assert.match(state.text||'',new RegExp(`♥\\s*${expected}\\s*\\/\\s*${expected}\\s*HP`),`${label}: HP is visibly legible (${JSON.stringify(state)}).`);
  return state;
}
async function assertTooltipHitTargets(page,card,label,width,height,interactive=true) {
  const box=await card.boundingBox();
  assert.ok(box&&box.x>=0&&box.y>=0&&box.x+box.width<=width&&box.y+box.height<=height,`${label} tooltip remains within ${width}×${height}.`);
  const hits=await card.evaluate((node,rect)=>{
    const points=[[rect.x+6,rect.y+6],[rect.x+rect.width/2,rect.y+rect.height/2],[rect.x+rect.width-6,rect.y+rect.height-6]];
    return points.map(([x,y])=>document.elementsFromPoint(x,y).some(element=>element.closest('.play-item-info-portal')===node));
  },box);
  assert.ok(hits.every(hit=>hit===interactive),`${label} tooltip ${interactive?'receives':'does not intercept'} pointers at its visible corners and center: ${JSON.stringify(hits)}.`);
  return box;
}
async function canvasHash(page) {
  return page.locator('.play-scene canvas').evaluate(canvas=>{
    let hash=2166136261; const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    for(let i=0;i<pixels.length;i++)hash=Math.imul(hash^pixels[i],16777619);
    return hash>>>0;
  });
}
async function enterDemo(page,kit='kopis',choiceScreenshot) {
  await page.getByRole('button',{name:'New Expedition'}).click();
  await page.locator('.play04').waitFor({state:'visible',timeout:10_000});
  await page.getByRole('heading',{name:'The Gatekeeper’s Floor'}).waitFor({state:'visible'});
  await page.locator('.play04[data-floor-phase="hero-select"]').waitFor({state:'visible'});
  assert.equal(await page.locator('.play-hero-choice button[data-hero-choice]').count(),3,'The run must offer all three real heroes from the normal entry.');
  await page.locator('.play-hero-choice button[data-hero-choice="hoplite"]').click();
  await page.locator('.play04[data-floor-phase="start-kit"]').waitFor({state:'visible'});
  assert.equal(await page.locator('.play-start-kits button[data-start-kit]').count(),3,'The run must present the three explicit starting loadouts before movement.');
  if(choiceScreenshot){
    await page.locator('.play-scene canvas').waitFor({state:'visible'});
    await page.waitForFunction(()=>Object.values(window.__abPlay04DrawSources??{}).some(entry=>entry.calls>0),null,{timeout:10_000});
    const stage=await page.evaluate(()=>{const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};const root=document.querySelector('.play04');return {viewport:{width:innerWidth,height:innerHeight},root:rect('.play04'),scene:rect('.play-scene'),canvas:rect('.play-scene canvas'),pack:rect('.play-pack'),map:rect('.play-map'),scroll:[root.scrollWidth,root.scrollHeight,document.documentElement.scrollWidth,document.documentElement.scrollHeight]}});
    assert.deepEqual(stage.scroll,[stage.viewport.width,stage.viewport.height,stage.viewport.width,stage.viewport.height],`The selected-kit screen fits the laptop viewport without scrolling: ${JSON.stringify(stage)}`);
    assert.deepEqual(stage.canvas,stage.scene,'The first-person canvas fills the entire scene instead of shrinking into an aspect-ratio letterbox.');
    assert.ok(stage.pack.left<stage.scene.left+stage.scene.width*.3&&stage.map.left>stage.scene.left+stage.scene.width*.7,'The kit screen keeps the pack on the left and the map on the right, over the world image.');
    await capture(page,choiceScreenshot);
  }
  await page.locator(`.play-start-kits button[data-start-kit="${kit}"]`).click();
  await page.waitForFunction(expected=>document.querySelector('.play04')?.getAttribute('data-floor-phase')==='explore' && document.querySelector('.play04')?.getAttribute('data-start-gear')===expected,kit,{timeout:5_000});
}
async function verifyWorldTexturesAndItem(page) {
  await page.locator('.play-scene canvas').waitFor({state:'visible'});
  await wait(250);
  const drawNames=await page.evaluate(()=>Object.keys(window.__abPlay04DrawSources??{}).map(source=>new URL(source).pathname.split('/').pop()));
  const missingTextures=['minoan_wall_a.png','minoan_wall_b.png','minoan_floor.png','minoan_ceiling.png'].filter(name=>!drawNames.includes(name));
  assert.deepEqual(missingTextures,[],`Merged Palace PNGs must reach the world/offscreen render paths; seen: ${drawNames.join(', ')}`);
  const render=await page.locator('.play-scene canvas').evaluate(canvas=>{
    const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    const colors=new Set(); let nonBlack=0;
    for(let i=0;i<pixels.length;i+=28){colors.add(`${pixels[i]}:${pixels[i+1]}:${pixels[i+2]}`);if(pixels[i]+pixels[i+1]+pixels[i+2]>12)nonBlack++;}
    const box=canvas.getBoundingClientRect();
    const fullStage=getComputedStyle(canvas).getPropertyValue('--maze-full-view').trim()==='1';
    return {width:canvas.width,height:canvas.height,viewAspect:box.width/box.height,fullStage,colors:colors.size,nonBlack,drawSources:window.__abPlay04DrawSources};
  });
  assert.equal(render.height,360,'Production keeps the pixel-rendering height.');
  if(render.fullStage){
    assert.ok(Math.abs(render.width/render.height-render.viewAspect)<0.004,'The full stage renders at viewport aspect without stretching its source.');
  }else{
    assert.equal(render.width,560,'Compact rendering keeps its intrinsic 560px width.');
  }
  assert.ok(render.colors>100 && render.nonBlack>1000,'The world canvas must contain visible rendered texture detail.');
  for(const [filename,target] of [['minoan_wall_a.png','world'],['minoan_wall_b.png','world'],['minoan_floor.png','offscreen'],['minoan_ceiling.png','offscreen']]){
    const entry=Object.entries(render.drawSources).find(([source])=>new URL(source).pathname.endsWith(filename));
    assert.ok(entry,`${filename} must be drawn into the production scene.`);
    assert.ok(entry[1].targets.includes(target),`${filename} must reach the ${target} canvas path.`);
    assert.ok(new URL(entry[0]).pathname.startsWith(base),`${filename} must respect hosting prefix ${base}.`);
  }
  const item=await page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"] img').evaluate(image=>({src:image.currentSrc,naturalWidth:image.naturalWidth,naturalHeight:image.naturalHeight,complete:image.complete}));
  assert.deepEqual([item.naturalWidth,item.naturalHeight],[128,256],'The merged Kopis PNG must decode at the normalized 1×2 footprint size.');
  assert.ok(item.complete && new URL(item.src).pathname.startsWith(base),'The item PNG must decode at the root or requested subpath asset URL.');
  const wallURLs=['minoan_wall_a.png','minoan_wall_b.png'].map(filename=>Object.keys(render.drawSources).find(url=>new URL(url).pathname.endsWith(filename)));
  const edges=await page.evaluate(async urls=>{
    const tiles=await Promise.all(urls.map(async url=>{const image=new Image();image.src=url;await image.decode();const canvas=document.createElement('canvas');canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(image,0,0);return ctx.getImageData(0,0,canvas.width,canvas.height);}));
    const result=[];
    for(const [i,a] of tiles.entries())for(const [j,b] of tiles.entries()){
      if(a.width!==b.width||a.height!==b.height)throw new Error('Wall PNG dimensions differ.');
      let horizontal=0,vertical=0;
      for(let y=0;y<a.height;y++)for(let c=0;c<4;c++)horizontal+=Math.abs(a.data[(y*a.width+a.width-1)*4+c]-b.data[y*b.width*4+c]);
      for(let x=0;x<a.width;x++)for(let c=0;c<4;c++)vertical+=Math.abs(a.data[((a.height-1)*a.width+x)*4+c]-b.data[x*4+c]);
      result.push({left:i,right:j,horizontal,vertical});
    }
    return result;
  },wallURLs);
  assert.equal(edges.length,4,'All A→A, A→B, B→A and B→B wall transitions are checked.');
  for(const edge of edges){
    assert.equal(edge.horizontal,0,`Horizontal wall edge must be seamless: ${JSON.stringify(edge)}`);
    assert.equal(edge.vertical,0,`Vertical wall edge must be seamless: ${JSON.stringify(edge)}`);
  }
  await wait(120);
  return {render:{width:render.width,height:render.height,colors:render.colors,nonBlack:render.nonBlack},item,edges};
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
async function rotateAndCheckInputScope(page) {
  const item=page.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first();
  await page.locator('.play01').focus();
  let reached=false;
  for(let index=0;index<40;index++){
    await page.keyboard.press('Tab');
    if(await page.evaluate(()=>document.activeElement?.getAttribute('data-item-id')==='bronze_kopis'&&Boolean(document.activeElement.closest('.play-pack')))){reached=true;break;}
  }
  assert.ok(reached,'Keyboard focus must reach the hero inventory item.');
  await page.locator('body > .play-item-info-portal').filter({hasText:'Bronze Kopis'}).waitFor({state:'visible'});
  assert.ok(await page.locator('body > .play-item-info-portal').getByText('Damage',{exact:true}).count(),'Focused gear exposes graphical item stats.');
  await capture(page,'01-item-tooltip-hero.png');
  await page.keyboard.press('Escape');
  await page.locator('body > .play-item-info-portal').waitFor({state:'hidden'});
  await page.keyboard.press('r');
  assert.equal(await page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'),'1','R rotates the focused item.');
  assert.equal(await page.locator('.play-touch-rotate').isVisible(),false,'Desktop has no persistent touch rotation button.');
  await item.click({button:'right'});
  assert.equal(await page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'),'2','Right-click rotates the item.');
  await page.locator('.play-controls [data-motion="forward"]').focus();
  await item.hover();
  await page.keyboard.press('r');
  assert.equal(await page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'),'3','R rotates the hovered item after focus leaves the board.');
  await page.keyboard.press('r');
  assert.equal(await page.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'),'0','Four turns restore the canonical orientation.');
  const scope=await page.evaluate(()=>{
    const field=document.createElement('input');document.body.appendChild(field);field.focus();
    const events=['r','ArrowUp','r'].map((key,index)=>{const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,ctrlKey:index===2});field.dispatchEvent(event);return event.defaultPrevented;});
    const outside=document.querySelector('.play01 h1');const context=new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2});outside.dispatchEvent(context);field.remove();return {events,contextPrevented:context.defaultPrevented};
  });
  assert.deepEqual(scope.events,[false,false,false],'Form fields and browser or OS shortcuts keep their default key handling.');
  assert.equal(scope.contextPrevented,false,'Context menus outside the inventory remain available.');
  const empty=page.locator('.play-pack .play-board button:not([data-item-id])').first();
  assert.equal(await empty.evaluate(element=>element.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))),true,'Empty pack cells keep the normal context menu.');
  const beforeUnclaimedDrop=await page.locator('.play-pack .play-board button[data-item-id]').evaluateAll(nodes=>nodes.map(node=>[node.dataset.cell,node.dataset.itemId]));
  await page.evaluate(()=>{
    const target=document.querySelector('.play-pack .play-board [data-cell="4,2"]');
    const transfer=new DataTransfer();transfer.setData('application/x-motm-pack-item','bronze_kopis');
    target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
  });
  assert.deepEqual(await page.locator('.play-pack .play-board button[data-item-id]').evaluateAll(nodes=>nodes.map(node=>[node.dataset.cell,node.dataset.itemId])),beforeUnclaimedDrop,'A synthetic pack payload without an active internal drag cannot move gear.');
  await page.evaluate(()=>{
    window.__isolatedPackTransfer=new DataTransfer();window.__isolatedPackTransfer.setData('application/x-motm-pack-item','bronze_kopis');
    document.querySelector('.play-pack .play-board button[data-cell="1,1"]').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:window.__isolatedPackTransfer}));
  });
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.evaluate(()=>document.querySelector('.play-pack .play-board button[data-cell="4,2"]').dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:window.__isolatedPackTransfer})));
  await page.locator('.play-pack .play-board [data-drag-preview="valid"]').first().waitFor({state:'visible'});
  await page.locator('.play-pack .play-board [data-drag-preview="valid"]').first().evaluate(cell=>cell.dispatchEvent(new DragEvent('dragleave',{bubbles:true,relatedTarget:document.body,dataTransfer:window.__isolatedPackTransfer})));
  await page.waitForFunction(()=>!document.querySelector('.play-pack .play-board [data-drag-preview]'),null,{timeout:3_000});
  await page.locator('.play-pack .play-board button[data-cell="1,1"]').evaluate(cell=>cell.dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true,dataTransfer:window.__isolatedPackTransfer})));
  assert.deepEqual(await page.locator('.play-pack .play-board button[data-item-id]').evaluateAll(nodes=>nodes.map(node=>[node.dataset.cell,node.dataset.itemId])),beforeUnclaimedDrop,'A dragleave clears its preview and a cancelled internal drag keeps the original board.');
  await page.evaluate(()=>{
    window.__outsideEscapeTransfer=new DataTransfer();window.__outsideEscapeTransfer.setData('application/x-motm-pack-item','bronze_kopis');
    document.querySelector('.play-pack .play-board button[data-cell="1,1"]').dispatchEvent(new DragEvent('dragstart',{bubbles:true,cancelable:true,dataTransfer:window.__outsideEscapeTransfer}));
  });
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.mouse.move(-10,-10);
  const escapedOutsideGame=await page.evaluate(()=>{
    document.body.tabIndex=-1;document.body.focus();
    const game=document.querySelector('.play04');
    const outsideBefore=!game.contains(document.activeElement)&&!game.matches(':hover');
    const event=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});window.dispatchEvent(event);
    return {outsideBefore,prevented:event.defaultPrevented,focusStayedOutside:document.activeElement===document.body};
  });
  assert.equal(escapedOutsideGame.outsideBefore,true,'Escape test starts with focus and pointer outside the game root.');
  assert.equal(escapedOutsideGame.prevented,true,'Escape cancels an active internal drag without requiring game focus.');
  assert.equal(escapedOutsideGame.focusStayedOutside,true,'Escape cancellation does not steal focus.');
  await page.locator('.play-pack .play-board button[data-cell="1,1"]').evaluate(cell=>cell.dispatchEvent(new DragEvent('dragend',{bubbles:true,cancelable:true,dataTransfer:window.__outsideEscapeTransfer})));
  const kopis=page.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first();
  await page.evaluate(()=>{
    window.__packDragPreviewSeen=false;window.__mismatchedPackDropRejected=false;
    let probeQueued=false;
    document.addEventListener('dragover',event=>requestAnimationFrame(()=>{
      if(document.querySelector('.play-pack .ab-item-board-art.drag-preview-art'))window.__packDragPreviewSeen=true;
      if(probeQueued||!document.querySelector('.play-pack .play-board [data-drag-preview="valid"]'))return;
      probeQueued=true;
      const target=document.querySelector('.play-pack .play-board button[data-cell="4,2"]');
      requestAnimationFrame(()=>{
        const transfer=new DataTransfer();transfer.setData('application/x-motm-pack-item','unrelated-item-id');
        target.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}));
        window.__mismatchedPackDropRejected=Boolean(document.querySelector('.play-pack .play-board button[data-cell="1,1"][data-item-id="bronze_kopis"]'));
      });
    }),true);
  });
  await kopis.dragTo(page.locator('.play-pack .play-board button[data-cell="5,4"]'),{steps:40});
  assert.equal(await page.evaluate(()=>window.__packDragPreviewSeen),true,'A rearranged item shows its full masked footprint while the pointer moves.');
  assert.equal(await page.evaluate(()=>window.__mismatchedPackDropRejected),true,'A mismatched payload during an active drag cannot move a different item.');
  assert.equal(await page.locator('.play-pack .play-board button[data-cell="1,1"][data-item-id="bronze_kopis"]').count(),1,'Invalid pack drag leaves the original footprint in place.');
  await kopis.hover();
  const hoverCard=page.locator('body > .play-item-info-portal.board-hover-card');
  await hoverCard.waitFor({state:'visible'});
  assert.equal(await hoverCard.evaluate(card=>getComputedStyle(card).pointerEvents),'none','A passive inventory tooltip must not intercept native dragging to nearby cells.');
  await kopis.dragTo(page.locator('.play-pack .play-board button[data-cell="4,2"]'),{steps:40});
  await page.waitForFunction(()=>document.querySelectorAll('.play-pack .play-board button[data-item-id="bronze_kopis"]').length===2);
  assert.equal(await page.locator('.play-pack .play-board button[data-cell="4,2"][data-item-id="bronze_kopis"]').count(),1,'Pointer drag moves a placed item through the validated R1A Move command.');
  assert.equal(await page.locator('.play-pack .play-board button[data-cell="4,3"][data-item-id="bronze_kopis"]').count(),1,'Moved polyomino keeps its full footprint exactly once.');
}
async function checkReducedMotion(page) {
  await page.emulateMedia({reducedMotion:'reduce'});
  const before=await canvasHash(page);
  await page.locator('.play-controls [data-motion="forward"]').click();
  await wait(35);
  const immediate=await canvasHash(page);
  await wait(160);
  const settled=await canvasHash(page);
  assert.notEqual(immediate,before,'Reduced-motion movement still draws the next tile.');
  assert.equal(immediate,settled,'Reduced-motion movement skips camera interpolation.');
  await blockedMove(page,'back','Your chosen passage leads onward.','→ East · 2,5');
  await page.emulateMedia({reducedMotion:'no-preference'});
  return {before,immediate,settled};
}
async function collectLoot(page,itemName,rotation=0) {
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:30_000});
  const tray=page.locator('.play-loot-tray');
  await tray.waitFor({state:'visible'});
  assert.equal(await page.locator('.play-scene .play-overlay').count(),0,'Loot is its own tray, not a blocking encounter modal.');
  const layout=await page.evaluate(()=>{const t=document.querySelector('.play-loot-tray').getBoundingClientRect(),s=document.querySelector('.play-scene').getBoundingClientRect();return {trayTop:t.top,trayBottom:t.bottom,sceneBottom:s.bottom,sceneHeight:s.height,height:innerHeight,fullStage:getComputedStyle(document.querySelector('canvas')).getPropertyValue('--maze-full-view').trim()==='1'};});
  assert.ok(layout.trayTop>=0&&layout.trayBottom<=layout.height+1,'The loot tray fits in the viewport.');
  if(layout.fullStage)assert.ok(layout.trayTop>layout.sceneHeight/2&&layout.trayBottom<=layout.sceneBottom,'Desktop loot sits over the lower half of the full world view.');
  else assert.ok(layout.trayTop>=layout.sceneBottom-1,'Compact loot keeps its separate pane.');
  await assertHeroFullHp(page,'A floor victory immediately restores full HP.');
  const specs={
    'Bronze Xiphos':{source:'north-raider-reserve-1',id:'north-xiphos',encounter:'north-raider',cell:'2,0',cells:3},
    'Venom Fang':{source:'south-gateward-reserve-1',id:'south-fang',encounter:'south-gateward',cell:'3,0',cells:2},
    'Ambrosia Flask':{source:'vault-plunderer-reserve-1',id:'vault-flask',encounter:'vault-plunderer',cell:'0,4',cells:1},
  };
  const spec=specs[itemName];
  assert.ok(spec,`Unexpected loot item: ${itemName}`);
  let temporarilyParkedItemId,temporarilyParkedAnchor,temporarilyParkedCellCount,temporarilyParkedCells=[];
  const option=tray.locator(`[data-loot-option="${spec.source}"]`);
  await option.waitFor({state:'visible'});
  if(itemName==='Bronze Xiphos'){
    await page.setViewportSize({width:1366,height:768});
    await option.hover();
    const lootCard=page.locator('body > .play-item-info-portal');
    await lootCard.waitFor({state:'visible',timeout:3_000});
    assert.equal(await page.locator('body > .play-item-info-portal').count(),1,'Only one item detail card can be active during loot selection.');
    await assertTooltipHitTargets(page,lootCard,'North Raider reserve loot',1366,768);
    await capture(page,'1366-north-loot-tooltip-hit-test.png');
    await page.mouse.move(4,4);
    await lootCard.waitFor({state:'hidden'});
    await page.setViewportSize({width:1560,height:980});
  }
  const art=await option.locator('img').evaluate(img=>({src:img.currentSrc,width:img.naturalWidth,height:img.naturalHeight,complete:img.complete}));
  assert.ok(art.complete && art.width>0 && art.height>0,`${itemName} artwork is visible before selecting the item.`);
  if(itemName==='Bronze Xiphos'){
    await capture(page,'23-north-loot-tray-before-pack-click.png');
    await page.evaluate(()=>{
      window.__dndTrace=[];
      for(const type of ['dragstart','dragenter','dragover','drop','dragend']){
        const record=event=>window.__dndTrace.push({type,phase:event.eventPhase,target:event.target?.closest?.('[data-cell],[data-loot-option]')?.getAttribute('data-cell')||event.target?.closest?.('[data-loot-option]')?.getAttribute('data-loot-option')||event.target?.tagName,types:[...(event.dataTransfer?.types||[])],defaultPrevented:event.defaultPrevented,disabled:event.target?.closest?.('[data-cell]')?.disabled});
        document.addEventListener(type,record,true);document.addEventListener(type,record,false);
      }
      document.addEventListener('dragover',()=>requestAnimationFrame(()=>{const cell=document.querySelector('.play-pack .play-board [data-drag-preview]');window.__dndTrace.push({type:'preview',visible:Boolean(document.querySelector('.play-pack .ab-item-board-art.drag-preview-art')),status:cell?.getAttribute('data-drag-preview'),cell:cell?.getAttribute('data-cell')});}),true);
    });
    await option.dragTo(page.locator('.play-scene canvas'),{sourcePosition:{x:100,y:48},steps:8});
    assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'loot','Dropping outside the pack keeps the loot decision open.');
    assert.ok(!(await page.locator('.play04').getAttribute('data-claimed')).includes(spec.encounter),'An outside drag cannot claim loot.');
    assert.equal(await page.locator(`.play-pack .play-board button[data-item-id="${spec.id}"]`).count(),0,'An outside drag inserts no loot instance.');
    await option.waitFor({state:'visible'});
    const sourceBox=await option.boundingBox();
    const targetCells=await page.locator('.play-pack .play-board button[data-cell]').evaluateAll(nodes=>nodes.map(node=>node.dataset.cell));
    assert.ok(sourceBox&&targetCells.length>0,'Loot card and destination cells have pointer bounds.');
    await page.evaluate(()=>{
      window.__escapeDuringDrag=false;window.__escapeDefaultPrevented=false;
      window.addEventListener('keydown',event=>{if(event.key==='Escape')window.__escapeDefaultPrevented=event.defaultPrevented;});
    });
    await page.mouse.move(sourceBox.x+sourceBox.width/2,sourceBox.y+sourceBox.height/2);
    await page.mouse.down();
    await page.mouse.move(sourceBox.x+sourceBox.width/2+12,sourceBox.y+sourceBox.height/2+8,{steps:4});
    let validAnchor;
    for(const cell of targetCells){
      const candidate=page.locator(`.play-pack .play-board button[data-cell="${cell}"]`);
      const bounds=await candidate.boundingBox();
      if(!bounds)continue;
      await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2,{steps:4});
      if(await page.locator('.play-pack .play-board [data-drag-preview="valid"]').count()){validAnchor=cell;break;}
    }
    assert.ok(validAnchor,'The loot drag finds an actual valid cell in the selected hero board.');
    const validCell=page.locator(`.play-pack .play-board button[data-cell="${validAnchor}"]`);
    const targetBox=await validCell.boundingBox();
    assert.ok(targetBox,'The resolved valid destination retains a real pointer hit box.');
    await page.locator('.play-pack .play-board [data-drag-preview="valid"]').first().waitFor({state:'visible',timeout:5_000});
    await page.evaluate(()=>{window.__escapeDuringDrag=true;});
    const escapeTraceStart=await page.evaluate(()=>window.__dndTrace.length);
    const validGhost=page.locator('.play-pack .ab-item-board-art.drag-preview-art.valid');
    await validGhost.waitFor({state:'visible',timeout:5_000});
    const ghostImage=await validGhost.locator('img').evaluate(img=>({complete:img.complete,width:img.naturalWidth,height:img.naturalHeight}));
    assert.ok(ghostImage.complete&&ghostImage.width>0&&ghostImage.height>0,'The valid masked ghost artwork is decoded before native Escape.');
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>document.querySelector('.play-pack .play-board [data-drag-preview]')===null,null,{timeout:5_000}).catch(async error=>{console.error('Escape trace:',JSON.stringify(await page.evaluate(()=>({events:window.__dndTrace,prevented:window.__escapeDefaultPrevented}))));throw error;});
    await page.mouse.up();
    assert.equal(await page.evaluate(()=>window.__escapeDuringDrag),true,'A real pointer drag reached the pack before cancellation.');
    assert.ok((await page.evaluate(start=>window.__dndTrace.slice(start),escapeTraceStart)).some(event=>event.type==='dragend'),'Native Escape ends this drag.');
    assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'loot','Escape cancels the live pointer drag without ending the encounter.');
    assert.ok(!(await page.locator('.play04').getAttribute('data-claimed')).includes(spec.encounter),'Escape during drag keeps loot unclaimed.');
    assert.equal(await page.locator(`.play-pack .play-board button[data-item-id="${spec.id}"]`).count(),0,'Escape during drag inserts no loot instance.');
    assert.ok(await page.locator('.play-pack .ab-item-board-art.drag-preview-art.valid').count()===0,'Native cancellation clears the valid ghost before releasing the pointer.');
    if(!(await option.isVisible()))await tray.getByRole('button',{name:'Back',exact:true}).click();
    await option.waitFor({state:'visible'});
    const invalidCell=page.locator('.play-pack .play-board button[data-cell="5,4"]');
    const invalidSourceBox=await option.boundingBox();
    const invalidTargetBox=await invalidCell.boundingBox();
    assert.ok(invalidSourceBox&&invalidTargetBox,'Loot source and occupied invalid target have pointer bounds.');
    await page.mouse.move(invalidSourceBox.x+invalidSourceBox.width/2,invalidSourceBox.y+invalidSourceBox.height/2);
    await page.mouse.down();
    await page.mouse.move(invalidSourceBox.x+invalidSourceBox.width/2+12,invalidSourceBox.y+invalidSourceBox.height/2+8,{steps:4});
    const invalidGhostCell=page.locator('.play-pack .play-board button[data-drag-preview="invalid"]');
    for(let step=0;step<8;step++){
      await page.mouse.move(invalidTargetBox.x+invalidTargetBox.width/2+(step%2?2:-2),invalidTargetBox.y+invalidTargetBox.height/2,{steps:4});
      if(await invalidGhostCell.count())break;
    }
    await invalidGhostCell.first().waitFor({state:'visible',timeout:5_000});
    assert.ok(await invalidGhostCell.first().getAttribute('data-drag-preview')==='invalid','The out-of-bounds placement shows a red invalid cell before release.');
    await page.mouse.up();
    const dragTrace=await page.evaluate(()=>({events:window.__dndTrace,phase:document.querySelector('.play04')?.getAttribute('data-floor-phase'),lootButtons:[...document.querySelectorAll('.play-loot-tray button')].map(button=>button.textContent.trim()),cells:[...document.querySelectorAll('.play-pack .play-board button.drag-over')].map(button=>button.dataset.cell)}));
    assert.ok(dragTrace.events.some(event=>event.type==='dragstart'&&event.types.includes('application/x-motm-loot-item')),'The loot choice starts a native pointer drag with its stable item ID.');
    assert.ok(dragTrace.events.some(event=>event.type==='dragover'&&event.phase===3&&event.defaultPrevented),'The inventory explicitly accepts the item drop.');
    assert.ok(dragTrace.events.some(event=>event.type==='drop'&&event.phase===3&&event.defaultPrevented),'The inventory receives the pointer drop.');
    assert.ok(dragTrace.events.some(event=>event.type==='preview'&&event.visible),`The dragged loot shows a masked polyomino preview over the board: ${JSON.stringify(dragTrace.events)}`);
    assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'loot','An out-of-bounds drag drop keeps the loot decision open.');
    assert.ok(!(await page.locator('.play04').getAttribute('data-claimed')).includes(spec.encounter),'An invalid drag cannot claim loot.');
    assert.equal(await page.locator(`.play-pack .play-board button[data-item-id="${spec.id}"]`).count(),0,'Invalid drag inserts no loot instance.');
    await tray.getByRole('button',{name:'Back',exact:true}).click();
    await option.click();
    await wait(100);
    assert.equal(await tray.getByRole('heading',{name:'Place item'}).count(),1,`The pack button remains clickable after cancellation and invalid drop: ${await tray.innerText()}`);
    await page.keyboard.press('Escape');
    await option.waitFor({state:'visible'});
    assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'loot','Escape cancels placement without resolving the encounter.');
    assert.ok(!(await page.locator('.play04').getAttribute('data-claimed')).includes(spec.encounter),'Escape preserves the unclaimed reward.');
    assert.equal(await page.locator(`.play-pack .play-board button[data-item-id="${spec.id}"]`).count(),0,'Escape inserts no loot instance.');
    await option.click();
    await tray.getByRole('heading',{name:'Place item'}).waitFor({state:'visible'});
    const lootInfoTrigger=tray.locator('.play-loot-selected-peek');
    assert.equal(await tray.locator('.play-item-info-trigger:visible').count(),0,'Laptop loot uses a focusable item card instead of an i button.');
    await lootInfoTrigger.focus();
    assert.ok(await lootInfoTrigger.evaluate(trigger=>document.activeElement===trigger),'Keyboard focus on the selected item opens details without committing loot.');
    const lootInfoCard=page.locator('body > .play-item-info-portal').filter({hasText:'Bronze Xiphos'});
    await lootInfoCard.waitFor({state:'visible',timeout:3_000});
    assert.ok(await lootInfoCard.getByText('Damage',{exact:true}).count(),'Keyboard focus opens loot item stats without committing the loot choice.');
    assert.doesNotMatch(await lootInfoCard.innerText(),/cells|\d+×\d+/i,'The compact tooltip shows neither raw cell geometry nor a redundant footprint label.');
    const focusedLootBounds=await lootInfoCard.boundingBox();
    assert.ok(focusedLootBounds&&focusedLootBounds.x>=0&&focusedLootBounds.y>=0&&focusedLootBounds.x+focusedLootBounds.width<=1560&&focusedLootBounds.y+focusedLootBounds.height<=980,'Keyboard-opened loot details are positioned inside the desktop viewport.');
    await capture(page,'23b-loot-item-tooltip.png');
    await lootInfoCard.getByRole('button',{name:/Close Bronze Xiphos details/}).focus();
    await page.keyboard.press('Enter');
    await lootInfoCard.waitFor({state:'hidden'});
    const returnedFocus=await page.waitForFunction(()=>document.activeElement?.matches('.play-loot-selected-peek'),null,{timeout:3_000}).then(()=>true).catch(()=>false);
    assert.ok(returnedFocus,`Closing the keyboard-opened card returns focus to its opener, got ${JSON.stringify(await page.evaluate(()=>({tag:document.activeElement?.tagName,label:document.activeElement?.getAttribute('aria-label'),text:document.activeElement?.textContent?.trim(),portal:document.querySelector('body > .play-item-info-portal')?.getAttribute('aria-label')})))}.`);
    assert.equal(await page.locator('body > .play-item-info-portal').count(),0,'Closing a keyboard-opened card returns focus without reopening or leaving a stale card.');
    await page.locator('.play-pack .play-board button[data-cell="5,4"]').click();
    await tray.locator('.play-loot-preview-status').getByText('Does not fit here',{exact:true}).waitFor({state:'visible'});
    await capture(page,'24-invalid-placement-retains-loot.png');
    assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'loot','Invalid placement keeps the loot decision open.');
    assert.ok(!(await page.locator('.play04').getAttribute('data-claimed')||'').includes(spec.encounter),'Invalid placement claims nothing.');
    assert.equal(await page.locator(`.play-pack .play-board button[data-item-id="${spec.id}"]`).count(),0,'Invalid placement creates no hero item.');
    await tray.getByRole('button',{name:'Back',exact:true}).click();
    await option.waitFor({state:'visible'});
    assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'loot','Back to choices retains the source item.');
    await option.click();
    await tray.getByRole('heading',{name:'Place item'}).waitFor({state:'visible'});
    const occupant=page.locator('.play-pack .play-board button[data-item-id]').first();
    const occupantId=await occupant.getAttribute('data-item-id');
    const originalAnchor=await occupant.getAttribute('data-cell');
    assert.ok(occupantId&&originalAnchor,'The selected hero has a real placed item for collision and keyboard-move checks.');
    const occupantCells=page.locator(`.play-pack .play-board button[data-item-id="${occupantId}"]`);
    temporarilyParkedItemId=occupantId;temporarilyParkedAnchor=originalAnchor;temporarilyParkedCellCount=await occupantCells.count();
    temporarilyParkedCells=await occupantCells.evaluateAll(nodes=>nodes.map(node=>node.dataset.cell));
    const lootArt=page.locator('.play-pack .ab-item-board-art.loot-preview-art');
    const occupantArt=page.locator(`.play-pack .ab-item-board-art[data-item-id="${occupantId}"]`);
    const originalItemRotation=await occupantArt.getAttribute('data-rotation');
    const waitForLootRotation=async expected=>{
      try { await page.waitForFunction(value=>document.querySelector('.play-pack .ab-item-board-art.loot-preview-art')?.getAttribute('data-rotation')===value,expected,{timeout:3_000}); }
      catch { throw new Error(`Expected loot-art rotation ${expected}: ${JSON.stringify(await page.evaluate(()=>({art:[...document.querySelectorAll('.play-pack .ab-item-board-art')].map(node=>({id:node.dataset.itemId,rotation:node.dataset.rotation,className:node.className})),tray:document.querySelector('.play-loot-tray')?.innerText,status:document.querySelector('.play-status')?.innerText,phase:document.querySelector('.play04')?.dataset.floorPhase})))}`); }
    };
    await occupant.hover();
    await page.locator('.play-pack .play-board [data-loot-preview]').first().waitFor({state:'visible'});
    await occupant.click();
    await tray.getByText('Does not fit here',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Park inactive'}).count(),0,'An occupied tile rejects placement, rather than selecting the underlying item.');
    const rotationCell=page.locator('.play-pack .play-board button[data-cell="0,0"]');
    await rotationCell.hover();
    await page.keyboard.press('r');
    await waitForLootRotation('1');
    await rotationCell.click({button:'right'});
    await waitForLootRotation('2');
    assert.equal(await occupantArt.getAttribute('data-rotation'),originalItemRotation,'Both inputs rotate loot, never the underlying gear.');
    await rotationCell.click({button:'right'});
    await waitForLootRotation('3');
    await rotationCell.click({button:'right'});
    await waitForLootRotation('0');
    const makeRoom=tray.getByRole('button',{name:'Make room in pack'});
    await makeRoom.focus();
    await page.keyboard.press('Enter');
    const keyboardStartCells=await occupantCells.evaluateAll(nodes=>nodes.map(node=>node.dataset.cell));
    await occupant.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(id=>document.activeElement?.getAttribute('data-item-id')===id&&document.activeElement?.classList.contains('selected'),occupantId);
    assert.equal(await page.evaluate(()=>document.activeElement?.matches('.play-loot-tray h2')),false,'Keyboard selection of hero gear must keep focus on the board instead of returning to the loot heading.');
    let keyboardMoved=false;let keyboardMoveCell;
    for(let step=0;step<32&&!keyboardMoved;step++){
      await page.keyboard.press('Tab');
      const cell=await page.evaluate(()=>{
        const active=document.activeElement;
        if(!active?.matches('.play-pack .play-board [data-cell]')||active.hasAttribute('data-item-id'))return undefined;
        return active.getAttribute('data-cell');
      });
      if(!cell)continue;
      await page.keyboard.press('Enter');
      await wait(25);
      const currentCells=await occupantCells.evaluateAll(nodes=>nodes.map(node=>node.dataset.cell));
      keyboardMoved=currentCells.includes(cell)&&currentCells.length===keyboardStartCells.length&&currentCells.some(value=>!keyboardStartCells.includes(value));
      if(keyboardMoved)keyboardMoveCell=cell;
    }
    assert.ok(keyboardMoved,'After selecting hero gear with Enter, Tab navigation and Enter place it on a valid board tile without pointer input.');
    assert.ok(keyboardMoveCell&&keyboardMoveCell!==originalAnchor,`Keyboard placement moves the selected gear to a new anchor (old ${keyboardStartCells.join(',')}, target ${keyboardMoveCell}).`);
    await capture(page,'28-keyboard-pack-move.png');
    await occupantCells.first().focus();
    await page.keyboard.press('Enter');
    const originalItemCell=page.locator(`.play-pack .play-board button[data-cell="${originalAnchor}"]`);
    await originalItemCell.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(({id,anchor})=>document.querySelector(`.play-pack .play-board button[data-cell="${anchor}"][data-item-id="${id}"]`),{id:occupantId,anchor:originalAnchor});
    await originalItemCell.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(id=>document.activeElement?.getAttribute('data-item-id')===id&&document.activeElement?.classList.contains('selected'),occupantId);
    assert.equal(await lootArt.count(),0,'Rearranging shows no misleading loot preview.');
    await page.getByRole('button',{name:'Park inactive'}).click();
    await page.locator(`.play-pack .play-staging button[data-staged-item-id="${occupantId}"]`).waitFor({state:'visible'});
    assert.ok(!(await page.locator('.play04').getAttribute('data-claimed')||'').includes(spec.encounter),'Parking a hero item does not claim or discard enemy loot.');
    await tray.getByRole('button',{name:'Resume loot placement'}).click();
  } else await option.click();
  await tray.getByRole('button',{name:'Focus pack'}).click();
  for(let turn=0;turn<rotation;turn++) await page.keyboard.press('r');
  const before=await page.locator('.play-pack .play-board button[data-item-id]').count();
  const beforeArt=await page.locator('.play-pack .ab-item-board-art:not(.loot-preview-art)').count();
  const cells=[spec.cell,...Array.from({length:30},(_,index)=>`${index%6},${Math.floor(index/6)}`).filter(cell=>cell!==spec.cell)];
  let target;
  for(const cell of cells){
    const candidate=page.locator(`.play-pack .play-board button[data-cell="${cell}"]`);
    await candidate.focus();
    if(await candidate.getAttribute('data-loot-preview')==='valid'){
      const previewCells=await page.locator('.play-pack .play-board [data-loot-preview]').evaluateAll(nodes=>nodes.map(node=>node.dataset.cell));
      if(!previewCells.some(previewCell=>temporarilyParkedCells.includes(previewCell))){target=candidate;break;}
    }
  }
  assert.ok(target,`${itemName} should show at least one valid R1A placement preview.`);
  if(itemName==='Bronze Xiphos')await capture(page,'25-valid-placement-preview.png');
  if(itemName==='Bronze Xiphos'){
    await tray.getByRole('button',{name:'Back',exact:true}).click();
    await option.dragTo(target,{sourcePosition:{x:100,y:48},steps:8});
  } else await target.click();
  await page.waitForFunction(id=>document.querySelectorAll(`.play-pack .play-board button[data-item-id="${id}"]`).length>0,spec.id,{timeout:5_000});
  assert.equal(await page.locator(`.play-pack .play-board button[data-item-id="${spec.id}"]`).count(),spec.cells,`${itemName} must occupy its full R1A footprint exactly once.`);
  assert.ok(await page.locator('.play-pack .play-board button[data-item-id]').count()>before,`${itemName} must be inserted into the pack.`);
  assert.equal(await page.locator('.play-pack .ab-item-board-art').count(),beforeArt+1,`${itemName} must render as one item illustration.`);
  assert.equal((await page.locator('.play04').getAttribute('data-claimed')).split(',').filter(id=>id===spec.encounter).length,1,'A successfully placed item resolves exactly one enemy choice.');
  if(itemName==='Bronze Xiphos')await capture(page,'25b-pointer-loot-placed.png');
  if(itemName==='Bronze Xiphos'){
    assert.ok(temporarilyParkedItemId&&temporarilyParkedAnchor&&temporarilyParkedCellCount,'The temporary pack-move check records the class item to restore.');
    await page.locator(`.play-pack .play-staging button[data-staged-item-id="${temporarilyParkedItemId}"]`).click();
    await closeItemInfo(page);
    await page.locator(`.play-pack .play-board button[data-cell="${temporarilyParkedAnchor}"]`).click();
    await page.waitForFunction(({id,count})=>document.querySelectorAll(`.play-pack .play-board button[data-item-id="${id}"]`).length===count,{id:temporarilyParkedItemId,count:temporarilyParkedCellCount});
    assert.equal(await page.locator(`.play-pack .play-board button[data-item-id="${temporarilyParkedItemId}"]`).count(),temporarilyParkedCellCount,'Staged class gear returns to its original R1A footprint after loot placement.');
  }
}
async function fightAndLoot(page,itemName,screenshotName,terminalResolution='combat') {
  await page.getByRole('button',{name:'Fight',exact:true}).waitFor({state:'visible',timeout:5_000});
  const expectedEnemy={'Bronze Xiphos':'north-raider','Venom Fang':'south-gateward','Ambrosia Flask':'vault-plunderer'}[itemName];
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),expectedEnemy,`${itemName} must show the encounter Fight will start.`);
  await page.setViewportSize({width:1366,height:768});
  const edgeGear=page.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first();
  await edgeGear.hover();
  const edgeGearCard=page.locator('body > .play-item-info-portal');
  await edgeGearCard.waitFor({state:'visible',timeout:3_000});
  await assertTooltipHitTargets(page,edgeGearCard,'Pack item hover',1366,768,false);
  await capture(page,'1366-pack-item-tooltip-hit-test.png');
  await page.locator('.play-pack .play-board button[data-cell="5,4"]').hover();
  await edgeGearCard.waitFor({state:'hidden'});
  await page.mouse.move(4,4);
  await page.setViewportSize({width:1920,height:1080});
  const desktopPanel=await page.evaluate(()=>{const c=document.querySelector('.play-scene canvas').getBoundingClientRect(),p=document.querySelector('.play-overlay').getBoundingClientRect(),s=document.querySelector('.play-scene').getBoundingClientRect(),l=document.querySelector('.play-layout').getBoundingClientRect();return {panelTop:p.top,canvasBottom:c.bottom,sceneWidth:s.width,layoutWidth:l.width,scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth};});
  assert.equal(desktopPanel.scrollWidth,desktopPanel.clientWidth,'Encounter layout fits 1920px without horizontal overflow.');
  assert.ok(desktopPanel.panelTop<desktopPanel.canvasBottom-1,'The encounter action is layered over the world rather than pushing or shrinking it.');
  assert.ok(Math.abs(desktopPanel.sceneWidth/desktopPanel.layoutWidth-1)<0.01,'The first-person scene spans the full desktop width.');
  await page.setViewportSize({width:390,height:844});
  const phonePanel=await page.evaluate(()=>{const c=document.querySelector('.play-scene canvas').getBoundingClientRect(),p=document.querySelector('.play-overlay').getBoundingClientRect();return {panelTop:p.top,canvasBottom:c.bottom,scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth};});
  assert.equal(phonePanel.scrollWidth,phonePanel.clientWidth,'Encounter layout fits 390px without horizontal overflow.');
  assert.ok(phonePanel.panelTop>=phonePanel.canvasBottom-1,'Fight panel is below the world at 390px.');
  await page.setViewportSize({width:1560,height:980});
  await page.evaluate(()=>{
    const root=document.querySelector('.play04');
    const evidence={hero:[],enemy:[]};
    const sample=()=>{
      for(const [side,selector] of [['hero','.play-pack'],['enemy','.play-enemy']]){
        for(const node of root.querySelectorAll(`${selector} .ab-item-board-art.activation-pulse[data-activation-count]`)){
          const itemId=node.dataset.itemId,activationCount=Number(node.dataset.activationCount);
          if(activationCount>0&&!evidence[side].some(sample=>sample.itemId===itemId&&sample.activationCount===activationCount)){
            evidence[side].push({itemId,activationCount,simulationTimeMs:Number(root.dataset.combatTime)});
          }
        }
      }
    };
    const observer=new MutationObserver(sample);
    observer.observe(root,{subtree:true,attributes:true,attributeFilter:['class','data-activation-count']});
    window.__abPlay05B1PulseEvidence={evidence,observer};
    sample();
  });
  await page.evaluate(()=>{
    const root=document.querySelector('.play04');
    if(!root)return;
    const evidence=window.__abPlay05B2VfxEvidence??new Map();
    window.__abPlay05B2VfxObserver?.disconnect();
    const save=node=>{
      if(!(node instanceof Element))return;
      const cues=[...(node.matches('.play-world-vfx-cue')?[node]:[]),...node.querySelectorAll('.play-world-vfx-cue')];
      for(const cue of cues){
        const img=cue.querySelector('img');
        const record={eventId:cue.dataset.eventId,kind:cue.dataset.vfxKind,sourceId:cue.dataset.sourceId,targetId:cue.dataset.targetId,timeMs:Number(cue.dataset.timeMs),src:img?.currentSrc??'',assetLoaded:Boolean(img?.complete&&img.naturalWidth>0)};
        evidence.set(record.eventId,record);
        img?.addEventListener('load',()=>{const current=evidence.get(record.eventId);if(current)current.assetLoaded=true;},{once:true});
      }
    };
    const observer=new MutationObserver(mutations=>mutations.forEach(mutation=>mutation.addedNodes.forEach(save)));
    observer.observe(root,{subtree:true,childList:true});
    window.__abPlay05B2VfxEvidence=evidence;
    window.__abPlay05B2VfxObserver=observer;
  });
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),expectedEnemy,'Battle keeps its actual target in the opponent panel.');
  if(terminalResolution==='minotaur'){
    const warning=page.locator('.play-minotaur-cue[data-minotaur-phase="warning"]');
    await warning.waitFor({state:'visible',timeout:10_000});
    assert.equal(await warning.getAttribute('data-event-time-ms'),'4000','The South encounter exposes the recorded Minotaur warning before its first pulse.');
    assert.equal(await warning.evaluate(cue=>getComputedStyle(cue).animationName),'none','The South encounter warning remains static under reduced motion.');
    await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:30_000});
    const run=page.locator('.play04');
    assert.equal(await run.getAttribute('data-last-xp-award'),'40','A resolved Minotaur-assisted victory awards progression XP once.');
    assert.equal(await run.getAttribute('data-last-level-gain'),'1','The first South victory reaches the configured first level.');
    assert.match(await page.locator('.play-status').innerText(),/Victory · \+40 XP · Level 2!/,'The South reward resolves as a real victory.');
    assert.equal(await page.locator('.play-minotaur-cue').count(),0,'The environmental warning disappears immediately when its terminal pulse resolves the encounter.');
    assert.equal(await page.locator('.play-world-vfx-cue').count(),0,'A Minotaur true-damage pulse is not misreported as a normal item hit when loot opens.');
    assert.equal(await page.locator('.play-world-vfx-cue[data-final="true"]').count(),0,'The result does not resurrect a stale ordinary combat cue for environmental damage.');
    await page.emulateMedia({reducedMotion:'no-preference'});
    if(screenshotName)await capture(page,screenshotName);
    await collectLoot(page,itemName);
    assert.equal(await page.locator('.play-pack .ab-item-cooldown').count(),0,'Combat cooldown and pulse cues clear when the Minotaur resolves into loot.');
    assert.equal(await page.locator('.play-pack .ab-item-board-art.activation-pulse').count(),0,'A resolved Minotaur encounter leaves no stale item pulse.');
    assert.equal(await page.locator('.play-enemy [data-opponent-id]').count(),0,'The Minotaur-assisted encounter does not leave a stale opponent after loot.');
    return;
  }
  assert.ok(await page.locator('.play-pack .play-board button[aria-disabled="true"][data-item-id]').count()>0,'The build must lock during R2B combat.');
  const enemyGear=page.locator('.play-enemy .play-board button[data-item-id]').first();
  await enemyGear.hover();
  const enemyItemInfo=page.locator('body > .play-item-info-portal');
  await enemyItemInfo.waitFor({state:'visible',timeout:3_000});
  assert.ok((await enemyItemInfo.getAttribute('aria-label')).endsWith('item details'),'The opponent board exposes the same item detail card for its real equipped gear.');
  await page.keyboard.press('Escape');
  await enemyItemInfo.waitFor({state:'hidden'});
  const heroTimer = page.locator('.play-pack .ab-item-board-art[data-cooldown-state]').first();
  const enemyTimer = page.locator('.play-enemy .ab-item-board-art[data-cooldown-state]').first();
  await heroTimer.waitFor({state:'visible',timeout:5_000});
  await enemyTimer.waitFor({state:'visible',timeout:5_000});
  for (const [side,locator] of [['hero',heroTimer],['enemy',enemyTimer]]) {
    const cue = await locator.evaluate(node=>({state:node.dataset.cooldownState,progress:Number(node.dataset.cooldownProgress),remaining:Number(node.dataset.cooldownRemainingMs)}));
    assert.ok(cue.state==='cooldown'||cue.state==='resource-wait',`${side} shows a scheduler-derived timer state.`);
    assert.ok(Number.isFinite(cue.progress)&&cue.progress>=0&&cue.progress<=1,`${side} progress is bounded by its recorded timer.`);
    assert.ok(Number.isFinite(cue.remaining)&&cue.remaining>=0,`${side} countdown comes from a due time.`);
  }
  const heroProgress = await heroTimer.getAttribute('data-cooldown-progress');
  await page.waitForFunction(initial=>{
    const current=document.querySelector('.play-pack .ab-item-board-art[data-cooldown-state]')?.getAttribute('data-cooldown-progress');
    return current!==null&&current!==undefined&&Number(current)!==Number(initial);
  },heroProgress,{timeout:5_000});
  await page.waitForFunction(()=>{
    const evidence=window.__abPlay05B1PulseEvidence?.evidence;
    return evidence?.hero.length>0&&evidence?.enemy.length>0;
  },null,{timeout:8_000});
  const pulses=await page.evaluate(()=>{
    const evidence=window.__abPlay05B1PulseEvidence;
    evidence.observer.disconnect();
    return evidence.evidence;
  });
  assert.ok(pulses.hero.every(sample=>sample.itemId&&sample.activationCount>0),'Hero pulse samples retain actual item activation identities.');
  assert.ok(pulses.enemy.every(sample=>sample.itemId&&sample.activationCount>0),'Enemy pulse samples retain actual item activation identities.');
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Pack',exact:true}).click();
  await heroTimer.waitFor({state:'visible'});
  const compactCue=await heroTimer.evaluate(node=>({width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height,label:getComputedStyle(node.querySelector('.ab-item-cooldown-label')).display,overflow:document.documentElement.scrollWidth>document.documentElement.clientWidth}));
  assert.ok(compactCue.width>=35&&compactCue.height>=35,'Cooldown remains legible over its item at 390px.');
  assert.equal(compactCue.label,'block','The compact cue label stays visible at mobile size.');
  assert.equal(compactCue.overflow,false,'Combat feedback does not cause horizontal overflow on mobile.');
  await page.getByRole('button',{name:'World',exact:true}).click();
  await page.setViewportSize({width:1560,height:980});
  await page.locator('.battle-overlay').getByText(/Hoplite ·/).first().waitFor({state:'visible',timeout:7_000});
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),expectedEnemy,'Battle resolution does not switch to another encounter.');
  await page.locator('.play-world-vfx-cue').first().waitFor({state:'visible',timeout:7_000});
  await page.waitForFunction(()=>[...document.querySelectorAll('.play-world-vfx-cue')].some(node=>{
    const img=node.querySelector('img'),style=getComputedStyle(node),rect=node.getBoundingClientRect();
    return node.dataset.eventId&&node.dataset.vfxKind&&node.dataset.sourceId&&node.dataset.targetId&&Number.isFinite(Number(node.dataset.timeMs))&&img?.complete&&img.naturalWidth>0&&Number(style.opacity)>0&&rect.width>0&&rect.height>0;
  }),null,{timeout:7_000});
  const liveWorldCue=await page.locator('.play-scene').evaluate(scene=>{const node=[...scene.querySelectorAll('.play-world-vfx-cue')].find(n=>{const i=n.querySelector('img'),r=n.getBoundingClientRect();return i?.complete&&i.naturalWidth>0&&Number(getComputedStyle(n).opacity)>0&&r.width>0&&r.height>0;}); if(!node)return null; return ({eventId:node.dataset.eventId,kind:node.dataset.vfxKind,sourceId:node.dataset.sourceId,targetId:node.dataset.targetId,timeMs:Number(node.dataset.timeMs),src:node.querySelector('img')?.currentSrc,loaded:(node.querySelector('img'))?.naturalWidth>0,scene:node.closest('.play-scene')!==null,opacity:Number(getComputedStyle(node).opacity),bounds:node.getBoundingClientRect().toJSON()});});
  assert.ok(liveWorldCue?.eventId&&liveWorldCue.sourceId&&liveWorldCue.targetId&&liveWorldCue.timeMs>=0,'A world effect preserves the actual combat event, source, target and simulation time.');
  assert.ok(liveWorldCue.loaded&&liveWorldCue.scene,`The themed PNG is decoded and rendered over the world canvas: ${JSON.stringify(liveWorldCue)}.`);
  assert.ok(new URL(liveWorldCue.src).pathname.includes('/assets/maze/vfx/'),'VFX asset URL respects the hosted asset path.');
  assert.ok(liveWorldCue.opacity>0&&liveWorldCue.bounds.width>0&&liveWorldCue.bounds.height>0,'The decoded cue is visibly painted inside the rendered scene.');
  const staticReducedCue=await page.waitForFunction(()=>{
    for(const node of document.querySelectorAll('.play-world-vfx-cue')){
      const style=getComputedStyle(node),rect=node.getBoundingClientRect(),image=node.querySelector('img');
      if(node.dataset.eventId&&image?.complete&&image.naturalWidth>0&&rect.width>0&&rect.height>0&&style.animationName==='none'&&style.opacity==='1')
        return {eventId:node.dataset.eventId,animation:style.animationName,opacity:style.opacity};
    }
    return false;
  },null,{timeout:2_000}).then(handle=>handle.jsonValue());
  assert.deepEqual({animation:staticReducedCue.animation,opacity:staticReducedCue.opacity},{animation:'none',opacity:'1'},'Reduced motion keeps a real combat event cue static and non-flashing.');
  assert.ok(staticReducedCue.eventId,'The static reduced-motion cue is a real, loaded combat event.');
  await page.emulateMedia({reducedMotion:'no-preference'});
  if(!vfxEvidenceCaptured){await capture(page,'combat-vfx-live.png','allow');vfxEvidenceCaptured=true;}
  if(screenshotName)await capture(page,screenshotName);
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:30_000});
  assert.ok(await page.locator('.play-world-vfx-cue').count()>0,'The final recorded hit remains visible as loot opens without delaying the reward.');
  const finalCue=page.locator('.play-world-vfx-cue[data-final="true"]');
  await finalCue.waitFor({state:'visible',timeout:2_000});
  const finalEventId=await finalCue.getAttribute('data-event-id');
  assert.ok(finalEventId&&await finalCue.count()===1,'The settlement retains exactly one final event effect.');
  assert.equal(await finalCue.getAttribute('data-target-id'),expectedEnemy,'The final cue targets the actual defeated encounter.');
  assert.ok((await page.evaluate(id=>window.__abPlay05B2VfxEvidence?.has(id),finalEventId)),'The terminal cue is present in the observed timeline of real simulator events.');
  assert.equal(await finalCue.evaluate(node=>getComputedStyle(node).animationName),'none','The terminal hit is held visibly without replaying or delaying battle resolution.');
  if(!vfxFinalEvidenceCaptured){await capture(page,'combat-vfx-final-hit.png','allow');vfxFinalEvidenceCaptured=true;}
  await collectLoot(page,itemName);
  assert.equal(await page.locator('.play-pack .ab-item-cooldown').count(),0,'Combat cooldown and pulse cues clear when the simulation resolves into loot or exploration.');
  assert.equal(await page.locator('.play-pack .ab-item-board-art.activation-pulse').count(),0,'A settled battle cannot leave a stale activation pulse.');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').count(),0,'After loot resolves, a cleared encounter is not shown as the next opponent.');
}
async function southFirstRun(page) {
  await page.setViewportSize({width:1150,height:650});
  await enterDemo(page,'aspis','00-start-kit-choice.png');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').count(),0,'The entrance has no opponent in reach.');
  assert.equal(await page.locator('.play04').getAttribute('data-cleared'),'','A fresh South run starts with no cleared North encounter.');
  await move(page,'forward','→ East · 2,5');
  await move(page,'forward','→ East · 3,5');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').count(),0,'The fork shows route information without an unrelated opponent.');
  await page.getByText(/Tier III Bronze Xiphos/).waitFor({state:'visible'});
  await page.getByRole('button',{name:'South · riskier'}).click();
  await move(page,'turn-right','↓ South · 3,5');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').count(),0,'Turning onto the empty South branch clears the opponent panel.');
  await move(page,'forward','↓ South · 3,6');
  await move(page,'forward','↓ South · 3,7');
  await move(page,'turn-left','→ East · 3,7');
  await move(page,'forward','→ East · 4,7');
  assert.equal(await page.locator('.play04').getAttribute('data-start-gear'),'aspis');
  assert.equal(await page.locator('.play04').getAttribute('data-cleared'),'','The first fight is the South Gateward, without a prior North victory.');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),'south-gateward','The South approach shows the actionable South Gateward.');
  await capture(page,'17-fresh-run-south-visible-gateward.png');
  await fightAndLoot(page,'Venom Fang',undefined,'minotaur');
  const run=page.locator('.play04');
  assert.ok((await run.getAttribute('data-cleared')).includes('south-gateward'));
  assert.ok(!(await run.getAttribute('data-cleared')).includes('north-raider'));
  assert.equal(await run.getAttribute('data-threads'),'5');
  assert.equal(await run.getAttribute('data-drachmas'),'30','South awards 20 Drachmas without first clearing North.');
  await assertHeroFullHp(page,'North victory restores full HP.');
  await capture(page,'18-fresh-run-south-victory-and-loot.png');
  await move(page,'forward','→ East · 5,7');
  await move(page,'forward','→ East · 6,7');
  await page.getByRole('button',{name:'Collect Drachmas'}).click();
  assert.equal(await run.getAttribute('data-drachmas'),'46');
  await blockedMove(page,'back','Your chosen passage leads onward.','→ East · 6,7');
  assert.equal(await page.getByRole('button',{name:'Collect Drachmas'}).count(),0);
  assert.equal(await run.getAttribute('data-drachmas'),'46');
  await move(page,'forward','→ East · 7,7');
  await move(page,'turn-left','↑ North · 7,7');
  await move(page,'forward','↑ North · 7,6');
  await move(page,'forward','↑ North · 7,5');
  await move(page,'turn-right','→ East · 7,5');
  await move(page,'forward','→ East · 8,5');
  await blockedMove(page,'back','Your chosen passage leads onward.','→ East · 8,5');
  await move(page,'forward','→ East · 9,5');
  await fightAndLoot(page,'Ambrosia Flask');
  await move(page,'forward','→ East · 10,5');
  await move(page,'forward','→ East · 11,5');
  await blockedMove(page,'back','Your chosen passage leads onward.','→ East · 11,5');
  await fightAndFinishGuardian(page,false);
}

async function observeMinotaurCue(page) {
  await page.evaluate(()=>{
    window.__abPlay05B3MinotaurTrace=[];
    window.__abPlay05B3MinotaurSeen=false;
    const sample=()=>{
      const cue=document.querySelector('.play-minotaur-cue');
      const trace=window.__abPlay05B3MinotaurTrace;
      if(cue){
        window.__abPlay05B3MinotaurSeen=true;
        const entry={phase:cue.getAttribute('data-minotaur-phase'),pulse:Number(cue.getAttribute('data-pulse')||0),eventId:cue.getAttribute('data-event-id'),eventTimeMs:Number(cue.getAttribute('data-event-time-ms')),shownAtMs:performance.now(),text:cue.textContent.trim()};
        const last=trace[trace.length-1];
        if(!last||last.phase!==entry.phase||last.pulse!==entry.pulse||last.eventId!==entry.eventId)trace.push(entry);
      }else if(window.__abPlay05B3MinotaurSeen && trace[trace.length-1]?.phase!=='absent')trace.push({phase:'absent'});
    };
    window.__abPlay05B3MinotaurObserver=new MutationObserver(sample);
    window.__abPlay05B3MinotaurObserver.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-minotaur-phase','data-pulse','data-event-id','data-event-time-ms']});
    sample();
  });
}

async function minotaurStalemateRun(page) {
  await page.getByRole('button',{name:'New Expedition'}).click();
  await page.locator('.play04[data-floor-phase="hero-select"]').waitFor({state:'visible'});
  // The old menu button can land beneath a different hero's starter-item
  // hover target on the newly rendered selection screen. Move deliberately
  // before choosing so a transient info card cannot intercept the next action.
  await page.mouse.move(0,0);
  await page.locator('body > .play-item-info-portal').waitFor({state:'hidden'});
  await page.locator('.play-hero-choice button[data-hero-choice="stormcaller"]').click();
  await page.locator('.play04[data-floor-phase="start-kit"]').waitFor({state:'visible'});
  // Preserve the original equipped loadout and guardian pressure timing.
  await page.locator('[data-start-kit="storm-base"]').click();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible'});
  await move(page,'forward','→ East · 2,5');
  await move(page,'forward','→ East · 3,5');
  await page.getByRole('button',{name:'North · safer'}).click();
  await move(page,'turn-left','↑ North · 3,5');
  await move(page,'forward','↑ North · 3,4');
  await move(page,'forward','↑ North · 3,3');
  await move(page,'turn-right','→ East · 3,3');
  await move(page,'forward','→ East · 4,3');
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:30_000});
  await collectLoot(page,'Bronze Xiphos');
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible'});
  assert.equal(await page.locator('.play-pack .play-board button[data-item-id="north-xiphos"]').count(),3,'The real Tier III Xiphos occupies its full footprint.');
  await move(page,'forward','→ East · 5,3');
  await move(page,'forward','→ East · 6,3');
  await move(page,'forward','→ East · 7,3');
  await move(page,'turn-right','↓ South · 7,3');
  await move(page,'forward','↓ South · 7,4');
  await move(page,'forward','↓ South · 7,5');
  await move(page,'turn-left','→ East · 7,5');
  await move(page,'forward','→ East · 8,5');
  await move(page,'forward','→ East · 9,5'); // Charon is intentionally skipped.
  assert.equal(await page.getByRole('button',{name:'Talk to Charon'}).count(),1);
  assert.equal(await page.locator('.play04').getAttribute('data-purchases'),'');
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  await page.waitForFunction(()=>['loot','battle-problem','defeat'].includes(document.querySelector('.play04')?.getAttribute('data-floor-phase')||''),null,{timeout:30_000});
  assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'loot','The AB-PLAY04 Vault fixture wins with the exact Tier III Xiphos board.');
  await assertHeroFullHp(page,'The Vault victory restores full HP before the final encounter.');
  // Park the starter Kopis, not the Thunderstone: now that melee hits can
  // crit, the old loadout wins before the first pressure pulse. This real
  // loadout choice reaches the first pulse instead of deciding combat early.
  await page.locator('.play-pack .play-board button[data-item-id="start-stormcaller-3"]').first().click();
  await closeItemInfo(page);
  await page.getByRole('button',{name:'Park inactive'}).click();
  assert.equal(await page.locator('.play-staging [data-staged-item-id="start-stormcaller-3"]').count(),1,'The Minotaur fixture uses the real loot-phase staging action to park the starter Kopis.');
  await page.getByRole('button',{name:'Skip item'}).click();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible'});
  assert.deepEqual((await page.locator('.play04').getAttribute('data-cleared')).split(',').sort(),['north-raider','vault-plunderer']);
  assert.deepEqual((await page.locator('.play04').getAttribute('data-claimed')).split(',').sort(),['north-raider','vault-plunderer']);
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'24');
  await move(page,'forward','→ East · 10,5');
  await move(page,'forward','→ East · 11,5');
  await page.setViewportSize({width:390,height:844});
  await observeMinotaurCue(page);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  await page.locator('.play-minotaur-cue[data-minotaur-phase="warning"]').waitFor({state:'visible',timeout:10_000});
  assert.equal(await page.locator('.play-minotaur-cue').evaluate(cue=>getComputedStyle(cue).animationName),'none','The Minotaur warning uses a static, non-flashing cue.');
  const mobileCue=await page.evaluate(()=>{const cue=document.querySelector('.play-minotaur-cue'),scene=document.querySelector('.play-scene');if(!cue||!scene)return undefined;const c=cue.getBoundingClientRect(),s=scene.getBoundingClientRect();return {width:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,cue:{left:c.left,right:c.right,top:c.top,bottom:c.bottom,width:c.width},scene:{left:s.left,right:s.right,top:s.top,bottom:s.bottom,width:s.width},inViewport:c.right>0&&c.left<innerWidth&&c.bottom>0&&c.top<innerHeight};});
  assert.ok(mobileCue,'The warning cue and scene render at the mobile breakpoint.');
  assert.equal(mobileCue.width,mobileCue.client,'The Minotaur warning does not create mobile horizontal overflow.');
  assert.ok(mobileCue.inViewport&&mobileCue.cue.left>=mobileCue.scene.left-1&&mobileCue.cue.right<=mobileCue.scene.right+1,'The warning marker remains visible within the world scene at 390px.');
  const minotaurArt=await page.locator('.play-minotaur-mark').evaluate(image=>({src:image.currentSrc,complete:image.complete,width:image.naturalWidth,height:image.naturalHeight}));
  assert.ok(minotaurArt.complete&&minotaurArt.width>0&&minotaurArt.height>0&&new URL(minotaurArt.src).pathname.startsWith(base),'The existing Bull Relief PNG decodes through the root or subpath asset URL.');
  await capture(page,'19-minotaur-warning-mobile.png');
  try {
    await page.waitForFunction(()=>window.__abPlay05B3MinotaurTrace?.some(event=>event.phase==='active'&&event.pulse===1),null,{timeout:10_000});
  } catch (error) {
    const state=await page.locator('.play04').evaluate(run=>({phase:run.dataset.floorPhase,combatTime:run.dataset.combatTime,heroHp:run.dataset.heroCurrentHp,opponent:document.querySelector('.play-opponent')?.innerText.replace(/\s+/g,' ').trim(),cue:document.querySelector('.play-minotaur-cue')?.outerHTML,trace:window.__abPlay05B3MinotaurTrace}));
    throw new Error(`The normal Expedition Minotaur fight did not record its first pressure cue: ${JSON.stringify(state)}; ${error.message}`);
  }
  await page.waitForFunction(()=>window.__abPlay05B3MinotaurTrace?.some(event=>event.phase==='absent'),null,{timeout:10_000});
  const minotaurTrace=await page.evaluate(()=>{window.__abPlay05B3MinotaurObserver?.disconnect();return window.__abPlay05B3MinotaurTrace;});
  fs.mkdirSync(artifactRoot,{recursive:true});
  fs.writeFileSync(path.join(artifactRoot,'minotaur-cue-trace.json'),`${JSON.stringify(minotaurTrace,null,2)}\n`);
  assert.deepEqual(minotaurTrace.map(event=>event.phase),['warning','active','absent'],'Normal gameplay observes warning, first pressure pulse, and immediate disappearance at resolution.');
  assert.equal(minotaurTrace[1].pulse,1,'The visible pressure cue follows the real first pulse event.');
  assert.ok(minotaurTrace[0].eventId&&minotaurTrace[1].eventId,'Visible warning and pressure carry actual simulator event identities.');
  assert.equal(minotaurTrace[0].eventTimeMs,4_000,'The warning cue is stamped at its recorded simulation event time.');
  assert.equal(minotaurTrace[1].eventTimeMs,8_000,'The pressure cue is stamped at the recorded intervention event time.');
  const realInterval=minotaurTrace[1].shownAtMs-minotaurTrace[0].shownAtMs;
  assert.ok(realInterval>=3_400&&realInterval<=5_500,`Four seconds of simulated combat should play at real-time speed; got ${Math.round(realInterval)} ms.`);
  assert.notEqual(minotaurTrace[0].eventId,minotaurTrace[1].eventId,'The warning and pulse are distinct recorded events.');
  const stopped=page.locator('.play04');
  const resultPhase=await page.waitForFunction(()=>{
    const phase=document.querySelector('.play04')?.getAttribute('data-floor-phase')||'';
    return ['loot','explore','defeat','gameover','battle-problem'].includes(phase) ? phase : false;
  },null,{timeout:10_000}).then(handle=>handle.jsonValue());
  assert.ok(['loot','defeat','explore'].includes(resultPhase),`The normal pressure fight must settle in a gameplay state, got ${resultPhase}.`);
  const won = resultPhase === 'loot';
  assert.equal(await page.locator('.play-minotaur-cue').count(),0,'The environmental presence is gone once the encounter resolves.');
  assert.equal(await page.locator('.play-enemy [data-opponent-id*="minotaur"]').count(),0,'The Minotaur is never a targetable enemy or inventory board.');
  assert.equal(await stopped.getAttribute('data-threads'),won?'5':'4','Only an ordinary loss spends one Ariadne Thread.');
  assert.equal(await stopped.getAttribute('data-drachmas'),'24','The environmental intervention grants no currency.');
  assert.equal(await stopped.getAttribute('data-last-xp-award'),won?'40':'12','The resolved battle awards ordinary XP once.');
  assert.equal(await stopped.getAttribute('data-hero-level'),won?'3':'2','Earlier victories and levels survive the resolution.');
  assert.equal(await stopped.getAttribute('data-hero-attributes'),won?'7,12,10,9':'6,11,9,8','Resolution retains the actual Stormcaller attribute gains.');
  const guardianClears=(await stopped.getAttribute('data-cleared')).split(',').filter(id=>id==='floor-guardian');
  assert.equal(guardianClears.length,won?1:0,'The Gatekeeper clears exactly once on a win and never on a loss.');
  if(won){
    assert.equal(await page.locator('.play-loot-tray [data-loot-option="floor-guardian-2"]').count(),1,'Only the real Gatekeeper contributes the post-win item choice.');
    await capture(page,'20-minotaur-resolved-enemy-loot-mobile.png');
    await page.getByRole('button',{name:'Skip item'}).click();
  }else{
    assert.equal(await page.locator('.play-loot-tray').count(),0,'A defeat cannot award Gatekeeper loot.');
  }
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible'});
  await assertHeroFullHp(page,'The hero returns at full HP after the pressure fight.');
  const guardianClaims=(await stopped.getAttribute('data-claimed')).split(',').filter(id=>id==='floor-guardian');
  assert.equal(guardianClaims.length,won?1:0,'A real encounter reward is resolved once on victory, never on a loss.');
  assert.equal(await stopped.getAttribute('data-threads'),won?'5':'4');
  assert.equal(await stopped.getAttribute('data-drachmas'),'24');
  if(!won)await capture(page,'20-minotaur-resolved-defeat-mobile.png');
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.setViewportSize({width:1560,height:980});
}
async function makeSafeRoute(page,photos=true) {
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').count(),0,'A fresh floor does not show a fallback opponent.');
  await capture(page,'00-floor-entry.png');
  assert.equal(await page.locator('.play-map [data-map-cell="5,3"].map-foe').count(),1,'The north route enemy must appear on the minimap tile.');
  assert.equal(await page.locator('.play-map [data-map-cell="5,7"].map-foe').count(),1,'The south route enemy must appear on the minimap tile.');
  await move(page,'forward','→ East · 2,5');
  await move(page,'forward','→ East · 3,5');
  await blockedMove(page,'forward','Stone blocks the way.','→ East · 3,5');
  await page.getByText('South · riskier treasury',{exact:false}).waitFor({state:'visible'});
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').count(),0,'The fork has no actionable opponent while facing the open passage.');
  await capture(page,'01-route-fork.png');
  await page.getByRole('button',{name:'North · safer'}).click();
  await move(page,'turn-left','↑ North · 3,5');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').count(),0,'Looking North from the fork does not show a distant encounter.');
  await capture(page,'01-route-fork-north-view.png');
  await move(page,'forward','↑ North · 3,4');
  await move(page,'forward','↑ North · 3,3');
  await move(page,'turn-right','→ East · 3,3');
  await move(page,'forward','→ East · 4,3');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),'north-raider','The North approach shows the same Raider as Fight.');
  await blockedMove(page,'forward','blocks the passage','→ East · 4,3');
  await page.locator('.play-scene canvas').waitFor({state:'visible'});
  await capture(page,'22-wall-and-item-assets-rendered.png');
  await fightAndLoot(page,'Bronze Xiphos',photos?'02-safe-route-raider-and-loot.png':undefined);
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').count(),0,'Walking away after the North encounter clears the opponent panel.');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'18');
  await move(page,'forward','→ East · 5,3');
  await move(page,'forward','→ East · 6,3');
  await page.getByRole('button',{name:'Collect Drachmas'}).click();
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'26','One safe cache and the fight award should total 26 Drachmas.');
  await blockedMove(page,'back','Your chosen passage leads onward.','→ East · 6,3');
  assert.equal(await page.getByRole('button',{name:'Collect Drachmas'}).count(),0,'Walking back over a collected cache cannot award it twice.');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'26');
  await move(page,'forward','→ East · 7,3');
  await move(page,'turn-right','↓ South · 7,3');
  await move(page,'forward','↓ South · 7,4');
  await move(page,'forward','↓ South · 7,5');
  await move(page,'turn-left','→ East · 7,5');
  await move(page,'forward','→ East · 8,5');
  assert.equal(await page.locator('.play04').getAttribute('data-checkpoint'),'8,5','The route merge is the next safe point.');

  await blockedMove(page,'back','Your chosen passage leads onward.','→ East · 8,5');
  await move(page,'forward','→ East · 9,5');
  await move(page,'turn-left','↑ North · 9,5');
  await page.getByRole('button',{name:'Talk to Charon'}).click();
  await page.locator('.play04[data-floor-phase="shop"]').waitFor({state:'visible'});
  await page.getByRole('heading',{name:/Charon ·/}).waitFor({state:'visible'});
  assert.equal(await page.locator('.play-charon-inventory .ab-item-board-art').count(),3,'Charon displays all wares together in the shared inventory grid.');
  assert.deepEqual(await page.locator('.play-charon-inventory .ab-item-board-art').evaluateAll(items=>items.map(item=>item.dataset.itemId).sort()),['charon-aspis','charon-fang','charon-flask'].sort(),'Each merchant item uses its own shared-grid art and footprint.');
  for(const [width,height] of [[1440,900],[1200,700],[1280,720],[1199,700],[1024,768],[1000,521]]) {
    await page.setViewportSize({width,height});
    const state=await page.evaluate(()=>{const root=document.querySelector('.play04');const controls=[...document.querySelectorAll('.play-charon-offer-page button:not(.play-item-info-trigger),.play-charon-leave')];return {scroll:[root.scrollHeight,root.clientHeight,root.scrollWidth,root.clientWidth,root.scrollTop],controls:controls.map(e=>{const r=e.getBoundingClientRect();return {text:e.textContent,rect:r.toJSON(),hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}}).filter(e=>e.rect.width>0&&e.rect.height>0)}});
    assert.deepEqual(state.scroll,[height,height,width,width,0],`Shop does not scroll at ${width}: ${JSON.stringify(state)}`);
    assert.equal(state.controls.length,4,'The visible shop presents offers and navigation, not redundant details buttons.');
    for(const c of state.controls)assert.ok(c.rect.width>0&&c.rect.height>0&&c.rect.left>=0&&c.rect.right<=width&&c.rect.top>=0&&c.rect.bottom<=height&&c.hit,`Shop control reachable: ${JSON.stringify(c)}`);
    await page.getByRole('heading',{name:/Charon ·/}).evaluate(e=>{e.tabIndex=-1;e.focus({preventScroll:true})});
    const inspection=page.locator('.play-charon-grid-slot[data-offer-id="charon-bronze-aspis"] .play-charon-peek');
    await inspection.focus();
    await page.locator('body > .play-item-info-portal').waitFor({state:'visible'});
    const clear=await page.evaluate(()=>[...document.querySelectorAll('.play-charon-offer-page button:not(.play-item-info-trigger),.play-charon-leave')].filter(e=>e.getBoundingClientRect().width>0).every(e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}));
    assert.ok(clear,`Tooltip must not cover shop controls at ${width}`);
    await page.keyboard.press('Escape');await page.locator('body > .play-item-info-portal').waitFor({state:'hidden'});
    const infoTrigger=page.locator('.play-charon-grid-slot[data-offer-id="charon-bronze-aspis"] .play-charon-peek');
    assert.ok(await infoTrigger.evaluate(el=>document.activeElement===el),'Escape returns focus to the trigger.');
    await page.getByRole('heading',{name:/Charon ·/}).evaluate(e=>e.focus({preventScroll:true}));
    await infoTrigger.focus();
    await page.locator('body > .play-item-info-portal').waitFor({state:'visible'});
    await page.keyboard.press('Escape');
    await page.locator('body > .play-item-info-portal').waitFor({state:'hidden'});
    assert.ok(await infoTrigger.evaluate(el=>document.activeElement===el),'Escape keeps focus on the trigger after reopening.');
  }
  await page.setViewportSize({width:1560,height:980});
  assert.equal(await page.locator('.play-charon-offer-page:visible').count(),3,'Desktop shows all three offers together.');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'26');
  const charonAspisAction=page.locator('.play-charon-offer-page[data-offer-id="charon-bronze-aspis"] button:not(.play-item-info-trigger)');
  const charonAspisInspect=page.locator('.play-charon-grid-slot[data-offer-id="charon-bronze-aspis"] .play-charon-peek');
  await page.getByRole('heading',{name:/Charon ·/}).evaluate(e=>e.focus({preventScroll:true}));
  await charonAspisInspect.focus();
  await page.locator('body > .play-item-info-portal').filter({hasText:'Bronze Aspis'}).waitFor({state:'visible'});
  assert.ok(await page.locator('body > .play-item-info-portal').getByText('Cooldown',{exact:true}).count(),'Charon offer details show the registered cooldown.');
  assert.match(await page.locator('body > .play-item-info-portal').innerText(),/\+10(?:\.0)? armor/,'Aspis effects show the actual Tier II guard value in compact form.');
  const charonCardBounds=await page.locator('body > .play-item-info-portal').boundingBox();
  assert.ok(charonCardBounds&&charonCardBounds.y>=0&&charonCardBounds.y+charonCardBounds.height<=980,'Charon item details fit within the desktop viewport.');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'26','Opening offer details does not purchase or debit currency.');
  await page.keyboard.press('Escape');
  await page.locator('body > .play-item-info-portal').waitFor({state:'hidden'});
  await page.locator('.play-charon-grid-slot[data-offer-id="charon-bronze-aspis"] .play-charon-product').click();
  await page.locator('body > .play-item-info-portal').waitFor({state:'visible'});
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'26','Tapping a merchant item inspects but never buys it.');
  assert.match(await page.locator('body > .play-item-info-portal').innerText(),/Price\s*24\s*◈/,'Item hover shows its exact Drachma price together with stats.');
  await capture(page,'07-charon-aspis-tooltip.png');
  await page.keyboard.press('Escape');
  await page.locator('body > .play-item-info-portal').waitFor({state:'hidden'});
  await page.mouse.move(4,4);
  await page.locator('.play-charon-grid-slot[data-offer-id="charon-bronze-aspis"] .play-charon-peek').hover();
  await page.locator('body > .play-item-info-portal').waitFor({state:'visible'});
  const disabledOffer=page.locator('.play-charon-offer-page button:disabled:not(.play-item-info-trigger)').first();
  if(await disabledOffer.count()){
    await page.mouse.move(4,4);
    await disabledOffer.hover();
    const disabledCard=page.locator('body > .play-item-info-portal');
    await disabledCard.waitFor({state:'visible'});
    assert.match(await disabledCard.getAttribute('aria-label')||'',/item details$/,'Unaffordable or sold offers still reveal their item details on hover.');
    assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'26','Inspecting a disabled offer never purchases or spends currency.');
    await page.mouse.move(4,4);
    await disabledCard.waitFor({state:'hidden'});
  }
  await page.getByRole('heading',{name:/Charon ·/}).hover();
  await page.locator('body > .play-item-info-portal').waitFor({state:'hidden'});
  await capture(page,'03-charon-fixed-offer.png');
  await page.locator('.play-charon-offer-page[data-offer-id="charon-bronze-aspis"] button').first().click();
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'2','The fixed offer must debit its cost exactly once.');
  assert.equal(await page.locator('.play-pack .play-board button[data-item-id="charon-aspis"]').count(),4,'The purchased Aspis uses the existing 2×2 board geometry.');
  await page.locator('.play-charon-offer-page[data-offer-id="charon-bronze-aspis"] button').first().getByText(/Sold/).waitFor({state:'visible'});
  assert.ok(await page.locator('.play-charon-offer-page[data-offer-id="charon-bronze-aspis"] button').first().isDisabled(),'Charon has no free reroll or second purchase.');
  await page.getByRole('button',{name:'Leave Charon'}).click();
  if(photos)await capture(page,'04-charon-purchase-in-pack.png');
  await move(page,'turn-right','→ East · 9,5');
  await fightAndLoot(page,'Ambrosia Flask',photos?'05-vault-loot.png':undefined);
  await move(page,'forward','→ East · 10,5');
  await move(page,'forward','→ East · 11,5');
  await blockedMove(page,'back','Your chosen passage leads onward.','→ East · 11,5');
  await fightAndFinishGuardian(page,photos);
}
async function checkCompactAction(page,name) {
  for (const [width,height] of [[740,360],[390,844]]) {
    await page.setViewportSize({width,height});
    const action=page.getByRole('button',{name,exact:true});
    const details=await action.evaluate(e=>{const r=e.getBoundingClientRect(),root=document.querySelector('.play04');return {rect:r.toJSON(),hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),scrollHeight:root.scrollHeight,clientHeight:root.clientHeight,scrollTop:root.scrollTop}});
    assert.ok(details.rect.width>0&&details.rect.height>0&&details.rect.x>=0&&details.rect.y>=0&&details.rect.right<=width&&details.rect.bottom<=height&&details.hit,`${name} is reachable at ${width}x${height}: ${JSON.stringify(details)}`);
    assert.ok(details.scrollHeight<=details.clientHeight+1&&details.scrollTop===0,`${name} fits without scrolling: ${JSON.stringify(details)}`);
  }
}
async function fightAndFinishGuardian(page,photos) {
  await page.getByRole('button',{name:'Fight',exact:true}).waitFor({state:'visible',timeout:5_000});
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:30_000});
  assert.equal(await page.locator('.play-loot-tray [data-loot-option="floor-guardian-1"]').count(),1,'Guardian Kopis is real enemy gear and can be selected.');
  assert.equal(await page.locator('.play-loot-tray [data-loot-option="floor-guardian-2"]').count(),1,'Guardian Aspis is real enemy gear and can be selected.');
  assert.equal(await page.locator('.play-loot-tray [data-loot-option="bronze-seal"]').count(),0,'The Bronze Seal is not misrepresented as enemy gear.');
  await page.getByRole('button',{name:'Skip item'}).click();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible',timeout:30_000});
  assert.ok((await page.locator('.play04').getAttribute('data-claimed')).includes('floor-guardian'),'Skipping the Guardian item choice resolves it exactly once.');
  await page.getByText(/Gatekeeper defeated.*Bronze Seal remains a separate/i).waitFor({state:'visible',timeout:5_000});
  await assertHeroFullHp(page,'Guardian victory restores full HP.');
  if(photos)await capture(page,'06-guardian-defeated-exit-open.png');
  await move(page,'forward','→ East · 12,5');
  await move(page,'forward','→ East · 13,5');
  assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'explore');
  await checkCompactAction(page,'Finish Floor');
  await page.getByRole('button',{name:'Finish Floor'}).click();
  await page.getByRole('heading',{name:'Floor 1 Complete'}).waitFor({state:'visible'});
  assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'complete');
  await checkCompactAction(page,'Play Floor 1 again');
  await page.setViewportSize({width:1560,height:980});
  if(photos)await capture(page,'07-floor-complete.png');
}
async function reachRiskEncounter(page) {
  await move(page,'forward','→ East · 2,5');
  await move(page,'forward','→ East · 3,5');
  await page.getByRole('button',{name:'South · riskier'}).click();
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
  await page.getByRole('button',{name:'North · safer'}).click();
  await move(page,'turn-left','↑ North · 3,5');
  await move(page,'forward','↑ North · 3,4');
  await move(page,'forward','↑ North · 3,3');
  await move(page,'turn-right','→ East · 3,3');
  await move(page,'forward','→ East · 4,3');
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:30_000});
  await assertHeroFullHp(page,'South-route victory restores full HP.');
  // Keep this retry check an honest loss case after progression is added: park
  // the real starter weapon through the loot-phase UI, then buy and preserve
  // Charon's Aspis while fighting with a deliberately non-damaging build.
  await page.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first().click();
  await closeItemInfo(page);
  await page.getByRole('button',{name:'Park inactive'}).click();
  assert.equal(await page.locator('.play-staging [data-staged-item-id="bronze_kopis"]').count(),1,'The intentional retry fixture visibly parks its only weapon before the next encounter.');
  await page.getByRole('button',{name:'Skip item'}).click();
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
  await page.locator('.play-charon-offer-page[data-offer-id="charon-bronze-aspis"] button').first().click();
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'2');
  assert.equal(await page.locator('.play04').getAttribute('data-purchases'),'charon-bronze-aspis');
  await page.getByRole('button',{name:'Leave Charon'}).click();
  await move(page,'turn-right','→ East · 9,5');
  await page.getByRole('button',{name:'Fight',exact:true}).click();
  await page.locator('.play04[data-floor-phase="defeat"]').waitFor({state:'visible',timeout:30_000});
  assert.equal(await page.locator('.play04').getAttribute('data-threads'),'4');
  await capture(page,'14-defeat-after-charon-purchase.png');
  await page.waitForFunction(()=>document.querySelector('.play04')?.getAttribute('data-floor-phase')==='explore' && document.querySelector('.play-compass')?.innerText.trim()==='→ East · 9,5',null,{timeout:5_000});
  await assertHeroFullHp(page,'Checkpoint return after Charon restores full HP.');
  const run=page.locator('.play04');
  assert.ok((await run.getAttribute('data-cleared')).includes('north-raider'),'The earlier victory remains cleared after return.');
  assert.ok((await run.getAttribute('data-claimed')).includes('north-raider'),'The declined item cannot be claimed again.');
  assert.ok((await run.getAttribute('data-collected')).includes('north-cache'),'The earlier cache remains collected.');
  assert.equal(await run.getAttribute('data-purchases'),'charon-bronze-aspis','Charon purchase remains recorded after defeat.');
  assert.equal(await run.getAttribute('data-drachmas'),'2','Only the paid offer is debited; defeat cannot award Drachmas.');
  assert.equal(await page.locator('.play-pack .play-board button[data-item-id="charon-aspis"]').count(),4,'The purchased item remains in the pack after return.');
  await capture(page,'15-checkpoint-retained-progress.png');
  await move(page,'turn-left','↑ North · 9,5');
  await page.getByRole('button',{name:'Talk to Charon'}).click();
  await page.locator('.play-charon-offer-page[data-offer-id="charon-bronze-aspis"] button').first().getByText(/Sold/).waitFor({state:'visible'});
  assert.ok(await page.locator('.play-charon-offer-page[data-offer-id="charon-bronze-aspis"] button').first().isDisabled(),'Returning after defeat cannot reroll or buy Charon’s offer again.');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'2');
  await capture(page,'16-charon-sold-after-return.png');
  await page.getByRole('button',{name:'Leave Charon'}).click();
}
async function riskThreadRun(page) {
  await enterDemo(page,'kopis');
  await capture(page,'08-risk-route-start.png');
  for(let loss=1;loss<=5;loss++) {
    if(loss===1) await reachRiskEncounter(page);
    if(loss===1){
      await page.waitForFunction(()=>document.querySelector('.play-scene canvas')?.dataset.cameraTile==='4,7');
      await page.evaluate(()=>{
        const canvas=document.querySelector('.play-scene canvas');
        window.__abPlay04CameraTiles=[];
        window.__abPlay04CameraObserver=new MutationObserver(()=>{
          const tile=canvas.dataset.cameraTile;
          if(tile!=='4,7' && window.__abPlay04CameraTiles.at(-1)!==tile) window.__abPlay04CameraTiles.push(tile);
        });
        window.__abPlay04CameraObserver.observe(canvas,{attributes:true,attributeFilter:['data-camera-tile']});
      });
    }
    await page.getByRole('button',{name:'Fight',exact:true}).click();
    if(loss<5) {
      await page.locator('.play04[data-floor-phase="defeat"]').waitFor({state:'visible',timeout:30_000});
      assert.equal(await page.locator('.play04').getAttribute('data-threads'),String(5-loss),`Defeat ${loss} must spend exactly one Thread node.`);
      assert.equal(await page.locator('.play04').getAttribute('data-last-xp-award'),'12',`A real defeat ${loss} grants the smaller XP award once.`);
      assert.equal(Number(await page.locator('.play04').getAttribute('data-hero-level')),loss>=4?2:1,`Defeat XP accumulates without changing the Thread loss.`);
      if(loss===1)await capture(page,'09-first-thread-loss.png');
      await page.waitForFunction(expected=>document.querySelector('.play04')?.getAttribute('data-floor-phase')==='explore' && document.querySelector('.play-compass')?.innerText.trim()==='→ East · 4,7' && document.querySelector('.play04')?.getAttribute('data-teleport-token')===String(expected) && document.querySelector('.play-scene canvas')?.dataset.cameraTile==='4,7',loss,{timeout:5_000});
      // Actors now animate independently of the camera. Compare the exact rendered camera
      // position and angle rather than all pixels, and still watch every tile crossed.
      const camera=page.locator('.play-scene canvas');
      const firstReturnPose=await camera.getAttribute('data-camera-pose');
      await wait(220);
      if(loss===1){
        const settledReturnPose=await camera.getAttribute('data-camera-pose');
        const cameraTiles=await page.evaluate(()=>{window.__abPlay04CameraObserver.disconnect();return window.__abPlay04CameraTiles;});
        assert.deepEqual(cameraTiles,[],'The encounter checkpoint does not interpolate through a wall.');
        assert.equal(firstReturnPose,'4.5000,7.5000,0.0000','The first rendered checkpoint pose snaps exactly to the expected position and facing.');
        assert.equal(settledReturnPose,firstReturnPose,'No delayed camera movement after the checkpoint snap.');
        await capture(page,'21-checkpoint-return-snap.png');
      }
      await assertHeroFullHp(page,'Thread return restores full HP.');
      assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'10','Failed battles cannot award Drachmas.');
      const carriedXp=loss===4?8:loss*12;
      assert.equal(Number(await page.locator('.play04').getAttribute('data-hero-xp')),carriedXp,`Thread return preserves the exact XP remainder after defeat ${loss}, including the level-up threshold conversion.`);
    } else {
      await page.locator('.play04[data-floor-phase="gameover"]').waitFor({state:'visible',timeout:30_000});
      assert.equal(await page.locator('.play04').getAttribute('data-threads'),'0');
      assert.equal(await page.locator('.play04').getAttribute('data-hero-level'),'2','Bounded defeat XP may level the hero without refunding any Thread nodes.');
      assert.equal(await page.locator('.play04').getAttribute('data-hero-xp'),'20');
      assert.equal(await page.getByRole('button',{name:'Restart Floor 1'}).count(),1);
      await capture(page,'10-zero-threads-run-ended.png');
    }
  }
  await checkCompactAction(page,'Restart Floor 1');
  await page.getByRole('button',{name:'Restart Floor 1'}).click();
  await page.setViewportSize({width:1560,height:980});
  await page.locator('.play04[data-floor-phase="hero-select"]').waitFor({state:'visible'});
  await page.locator('.play-hero-choice button[data-hero-choice="hoplite"]').click();
  await page.locator('.play04[data-floor-phase="start-kit"]').waitFor({state:'visible'});
  await page.locator('.play-start-kits button[data-start-kit="kopis"]').click();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible'});
  assert.equal(await page.locator('.play04').getAttribute('data-threads'),'5');
  assert.equal(await page.locator('.play04').getAttribute('data-drachmas'),'10');
  assert.equal(await page.locator('.play04').getAttribute('data-hero-level'),'1','Restart starts a fresh level one run.');
  assert.equal(await page.locator('.play04').getAttribute('data-hero-xp'),'0','Restart clears earned XP from the completed run.');
  assert.equal(await page.locator('.play04').getAttribute('data-hero-attributes'),'10,5,5,10','Restart restores the Hoplite baseline.');
  assert.equal(await page.locator('.play04').getAttribute('data-hero-max-hp'),'64000');
  assert.equal((await page.locator('.play-compass').innerText()).trim(),'→ East · 1,5');
  assert.equal(await page.locator('.play-pack .play-board button[data-item-id]').count(),2,'Restart creates a fresh run with the original pack.');
  await capture(page,'11-restarted-floor.png');
}

async function createContext() {
  return browser.newContext({viewport:{width:1560,height:980},deviceScaleFactor:1});
}
async function instrumentContext(context) {
  await context.addInitScript(()=>{
    localStorage.setItem('maze_of_the_minotaur_fps_r2a_save_v2','{"isolationFixture":"current-save"}');
    localStorage.setItem('aether_crawl_fps_r1_save_v1','{"isolationFixture":"legacy-save"}');
    window.__abPlay04DrawSources={};
    const draw=CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage=function(image,...args){
      const source=image instanceof HTMLImageElement?image.currentSrc||image.src:'';
      const worldCanvas=this.canvas.getAttribute('aria-label')==='First-person labyrinth';
      const registeredSurface=source.includes('/assets/maze/static_art/surfaces/');
      if(source&&(worldCanvas||registeredSurface)){
        const evidence=window.__abPlay04DrawSources[source]??={calls:0,targets:[]};evidence.calls++;
        const target=worldCanvas?'world':'offscreen';if(!evidence.targets.includes(target))evidence.targets.push(target);
      }
      return draw.call(this,image,...args);
    };
  });
}

async function run() {
  const errors=[]; const badResponses=[];
  const origin=await startServer();
  browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});
  const context=await createContext();
  await instrumentContext(context);
  const page=await context.newPage();
  page.on('pageerror',error=>errors.push(`pageerror: ${error.message}`));
  page.on('console',message=>{if(message.type()==='error')errors.push(`console: ${message.text()}`);});
  page.on('response',response=>{if(response.status()>=400)badResponses.push(`${response.status()} ${response.url()}`);});
  page.on('requestfailed',request=>errors.push(`request failed: ${request.url()} · ${request.failure()?.errorText}`));
  await page.goto(`${origin}${base}`,{waitUntil:'networkidle'});
  await page.getByRole('heading',{name:/Maze of the Minotaur/i}).waitFor({state:'visible'});
  const saveBefore=await page.evaluate(()=>Object.fromEntries(Object.keys(localStorage).filter(key=>/maze_of_the_minotaur|aether_save|aether_fps|aether_crawl_fps/i.test(key)).sort().map(key=>[key,localStorage.getItem(key)])));
  await southFirstRun(page);
  await page.getByRole('button',{name:'Main menu'}).click();
  await page.getByRole('button',{name:'New Expedition'}).waitFor({state:'visible'});
  await enterDemo(page,'kopis');
  await page.locator('.play-scene canvas').waitFor({state:'visible'});
  await page.setViewportSize({width:1920,height:1080});
  const desktopLayout=await page.evaluate(()=>{const box=s=>{const r=document.querySelector(s).getBoundingClientRect();return {x:r.x,width:r.width,height:r.height,top:r.top,bottom:r.bottom};};const scene=box('.play-scene'),canvas=box('.play-scene canvas'),pack=box('.play-pack'),enemy=box('.play-enemy'),layout=box('.play-layout');return {width:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,viewportWidth:innerWidth,viewportHeight:innerHeight,scene,canvas,pack,enemy,layout};});
  assert.equal(desktopLayout.width,desktopLayout.client,'1920px layout has no horizontal overflow.');
  assert.ok(desktopLayout.scene.x===0&&desktopLayout.scene.width>=desktopLayout.viewportWidth-1&&desktopLayout.scene.height>=desktopLayout.viewportHeight-1,'Desktop world is the full-screen background layer.');
  assert.ok(desktopLayout.pack.x>desktopLayout.scene.x&&desktopLayout.enemy.x>desktopLayout.pack.x&&desktopLayout.pack.x+desktopLayout.pack.width<desktopLayout.enemy.x,'Inventory and map sit above the scene on opposite sides.');
  assert.ok(Math.abs(desktopLayout.canvas.width-desktopLayout.viewportWidth)<1&&Math.abs(desktopLayout.canvas.height-desktopLayout.viewportHeight)<1,'Canvas fills the viewport without centered letterboxing.');
  await page.setViewportSize({width:390,height:844});
  const phoneLayout=await page.evaluate(()=>({width:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,scene:document.querySelector('.play-scene').getBoundingClientRect().toJSON(),canvas:document.querySelector('.play-scene canvas').getBoundingClientRect().toJSON(),pack:document.querySelector('.play-pack').getBoundingClientRect().toJSON(),enemy:document.querySelector('.play-enemy').getBoundingClientRect().toJSON()}));
  assert.equal(phoneLayout.width,phoneLayout.client,'390px layout has no horizontal overflow.');
  await page.setViewportSize({width:1560,height:980});
  await page.waitForFunction(()=>Object.values(window.__abPlay04DrawSources??{}).some(entry=>entry.calls>0),null,{timeout:10_000});
  await rotateAndCheckInputScope(page);
  const reducedMotion=await checkReducedMotion(page);
  await page.getByRole('button',{name:'Main menu'}).click();
  await enterDemo(page,'kopis');
  await page.locator('.play-scene canvas').waitFor({state:'visible'});
  assert.ok(await page.locator('.thread-track .thread-node.available').count()===5,'Five Ariadne Thread nodes are shown at run start.');
  assert.equal(await page.locator('.play-map [data-map-cell="14,5"].floor-exit').count(),1,'The map marks the floor exit.');
  await makeSafeRoute(page,true);
  const rootVfx=await page.evaluate(()=>{
    window.__abPlay05B2VfxObserver?.disconnect();
    const cues=[...(window.__abPlay05B2VfxEvidence?.values()??[])];
    return {kinds:[...new Set(cues.map(cue=>cue.kind))].sort(),uniqueEventIds:cues.length,allHaveRecordedOrigins:cues.every(cue=>cue.eventId&&cue.sourceId&&cue.targetId&&Number.isFinite(cue.timeMs)),loaded:cues.filter(cue=>cue.assetLoaded).length};
  });
  assert.ok(rootVfx.kinds.includes('slash')&&rootVfx.kinds.includes('poison'),'Real fights show distinct melee and causally linked poison PNG effects.');
  assert.ok(rootVfx.kinds.length>=3,`Real fights show at least three distinct world effects (saw ${rootVfx.kinds.join(', ')}).`);
  assert.equal(rootVfx.allHaveRecordedOrigins,true,'Recorded VFX retain source, target and simulation timing.');
  assert.ok(rootVfx.loaded>0,'At least one themed combat PNG was decoded and rendered.');
  const textureEvidence=await verifyWorldTexturesAndItem(page);
  await page.getByRole('button',{name:'Main menu'}).click();
  await page.getByRole('button',{name:'New Expedition'}).waitFor({state:'visible'});
  const saveAfter=await page.evaluate(()=>Object.fromEntries(Object.keys(localStorage).filter(key=>/maze_of_the_minotaur|aether_save|aether_fps|aether_crawl_fps/i.test(key)).sort().map(key=>[key,localStorage.getItem(key)])));
  assert.deepEqual(saveAfter,saveBefore,'The floor run must not write, migrate or clear FPS saves.');
  await checkpointPersistenceRun(page);
  await page.getByRole('button',{name:'Main menu'}).click();
  await page.getByRole('button',{name:'New Expedition'}).waitFor({state:'visible'});
  await minotaurStalemateRun(page);
  await page.getByRole('button',{name:'Main menu'}).click();
  await page.getByRole('button',{name:'New Expedition'}).waitFor({state:'visible'});
  await riskThreadRun(page);
  await context.close();

  const mobileContext=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const mobile=await mobileContext.newPage();
  mobile.on('pageerror',error=>errors.push(`mobile pageerror: ${error.message}`));
  mobile.on('console',message=>{if(message.type()==='error')errors.push(`mobile console: ${message.text()}`);});
  mobile.on('response',response=>{if(response.status()>=400)badResponses.push(`${response.status()} ${response.url()}`);});
  await mobile.goto(`${origin}${base}`,{waitUntil:'networkidle'});
  await enterDemo(mobile);
  await mobile.getByRole('button',{name:'Pack',exact:true}).tap();
  const mobileKopis=mobile.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first();
  await mobileKopis.tap();
  assert.equal(await mobile.locator('body > .play-item-info-portal').count(),0,'A normal touch tap selects hero gear but does not open item details.');
  assert.ok(await mobile.locator('.play-pack .play-board button[data-item-id="bronze_kopis"].selected').count(),'Normal touch selection still selects the tapped gear.');
  const mobileInfoTrigger=mobile.locator('.play-pack .play-board-info-trigger');
  await mobileInfoTrigger.waitFor({state:'visible'});
  await mobileInfoTrigger.scrollIntoViewIfNeeded();
  await mobileInfoTrigger.tap();
  const mobileInfo=mobile.locator('body > .play-item-info-portal').filter({hasText:'Bronze Kopis'});
  await mobileInfo.waitFor({state:'visible'});
  const mobileInfoBounds=await mobileInfo.boundingBox();
  assert.ok(mobileInfoBounds&&mobileInfoBounds.x>=0&&mobileInfoBounds.y>=0&&mobileInfoBounds.x+mobileInfoBounds.width<=390&&mobileInfoBounds.y+mobileInfoBounds.height<=844,'390px touch item card fits in the viewport.');
  await capture(mobile,'26b-mobile-item-tooltip.png');
  assert.equal(await mobile.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'),'0','Touch item details do not rotate gear.');
  await mobile.locator('.play-hero-stats').tap();
  await mobileInfo.waitFor({state:'hidden'});
  assert.ok(await mobile.locator('.play-touch-rotate').isVisible(),'Mobile exposes a visible rotation control after selecting an item.');
  await mobile.locator('.play-touch-rotate').tap();
  assert.equal(await mobile.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'),'1','Touch rotation changes the item orientation.');
  for(let turn=0;turn<3;turn++)await mobile.locator('.play-touch-rotate').tap();
  assert.equal(await mobile.locator('.play-pack .ab-item-board-art[data-item-id="bronze_kopis"]').getAttribute('data-rotation'),'0','Touch rotation restores the tested production build before combat.');
  await mobile.setViewportSize({width:740,height:360});
  await mobile.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first().scrollIntoViewIfNeeded();
  await mobile.locator('.play-pack .play-board button[data-item-id="bronze_kopis"]').first().tap();
  const landscapeTrigger=mobile.locator('.play-pack .play-board-info-trigger');
  await landscapeTrigger.scrollIntoViewIfNeeded();
  await landscapeTrigger.tap();
  const landscapeInfo=mobile.locator('body > .play-item-info-portal').filter({hasText:'Bronze Kopis'});
  await landscapeInfo.waitFor({state:'visible'});
  const landscapeInfoBounds=await landscapeInfo.boundingBox();
  assert.ok(landscapeInfoBounds&&landscapeInfoBounds.x>=0&&landscapeInfoBounds.y>=0&&landscapeInfoBounds.x+landscapeInfoBounds.width<=740&&landscapeInfoBounds.y+landscapeInfoBounds.height<=360,'740×360 touch item card fits within the viewport.');
  await landscapeInfo.getByRole('button',{name:/Close Bronze Kopis details/}).tap();
  await mobile.setViewportSize({width:390,height:844});
  await mobile.getByRole('button',{name:'World',exact:true}).tap();
  const forwardButton=mobile.locator('.play-controls [data-motion="forward"]');
  const controlOffset=()=>forwardButton.evaluate(el=>el.getBoundingClientRect().top - document.querySelector('.play-scene').getBoundingClientRect().bottom);
  const beforeFork=await controlOffset();
  await forwardButton.tap();
  await forwardButton.tap();
  const afterFork=await controlOffset();
  assert.ok(Math.abs(afterFork-beforeFork)<1.1,`The route panel does not move touch navigation relative to the scene (${beforeFork}px before, ${afterFork}px after).`);
  assert.equal((await mobile.locator('.play-compass').innerText()).trim(),'→ East · 3,5','Touch movement reaches the floor fork in discrete tiles.');
  assert.ok(await mobile.getByText('North · safer passage',{exact:false}).isVisible());
  await mobile.getByRole('button',{name:'North · safer'}).tap();
  await mobile.locator('.play-controls [data-motion="turn-left"]').tap();
  await mobile.locator('.play-controls [data-motion="forward"]').tap();
  assert.equal((await mobile.locator('.play-compass').innerText()).trim(),'↑ North · 3,4');
  await mobile.locator('.play-controls [data-motion="forward"]').tap();
  await mobile.locator('.play-controls [data-motion="turn-right"]').tap();
  await mobile.locator('.play-controls [data-motion="forward"]').tap();
  assert.equal((await mobile.locator('.play-compass').innerText()).trim(),'→ East · 4,3');
  await mobile.getByRole('button',{name:'Fight',exact:true}).tap();
  await mobile.locator('.play04[data-floor-phase="battle"]').waitFor({state:'visible',timeout:5_000});
  await mobile.getByRole('button',{name:'Enemy & map',exact:true}).tap();
  const enemyInfoButtons=mobile.locator('.play-enemy .play-board-touch-info-list button');
  const enemyReserveInfoButtons=mobile.locator('.play-enemy-reserve-peek .play-item-info-trigger');
  await mobile.waitForFunction(()=>document.querySelectorAll('.play-enemy .play-board-touch-info-list button').length>=1&&document.querySelectorAll('.play-enemy-reserve-peek .play-item-info-trigger').length>=1,null,{timeout:3_000});
  const enemyInfoNames=[...await enemyInfoButtons.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label'))),...await enemyReserveInfoButtons.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')))];
  const equippedEnemyItemCount=await mobile.locator('.play-enemy .play-board .ab-item-board-art[data-item-id]').evaluateAll(nodes=>new Set(nodes.map(node=>node.getAttribute('data-item-id'))).size);
  assert.equal(await enemyInfoButtons.count(),equippedEnemyItemCount,'Touch details provide one inspection control for every equipped item in the read-only enemy pack.');
  assert.ok(new Set(enemyInfoNames).size>=2,'Touch inspection controls expose two distinct items on the same enemy side.');
  const beforeEnemyInspect=await mobile.locator('.play04').evaluate(node=>({claimed:node.getAttribute('data-claimed'),purchases:node.getAttribute('data-purchases'),drachmas:node.getAttribute('data-drachmas'),selected:document.querySelector('.play-pack .play-board button.selected')?.getAttribute('data-item-id')}));
  for(const [index,button] of [enemyInfoButtons.first(),enemyReserveInfoButtons.first()].entries()){
    await button.scrollIntoViewIfNeeded();
    await button.tap();
    const card=mobile.locator('body > .play-item-info-portal');
    await card.waitFor({state:'visible'});
    const expectedName=(await button.getAttribute('aria-label')).replace(/^Item details: /,'');
    assert.equal(await card.getAttribute('aria-label'),`${expectedName} item details`,'The touch info control opens details for that exact enemy gear item.');
    assert.equal(await mobile.locator('body > .play-item-info-portal').count(),1,'Only one card remains active while inspecting enemy items.');
    await capture(mobile,`touch-enemy-item-details-${index+1}.png`);
    const afterEnemyInspect=await mobile.locator('.play04').evaluate(node=>({claimed:node.getAttribute('data-claimed'),purchases:node.getAttribute('data-purchases'),drachmas:node.getAttribute('data-drachmas'),selected:document.querySelector('.play-pack .play-board button.selected')?.getAttribute('data-item-id')}));
    assert.deepEqual(afterEnemyInspect,beforeEnemyInspect,'Enemy info inspection does not select hero gear, claim loot, buy, or spend currency.');
  }
  await mobile.locator('.play-map').tap();
  await mobile.waitForFunction(()=>document.querySelector('body > .play-item-info-portal')===null,null,{timeout:3_000});
  await mobile.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:30_000});
  const mobileTray=mobile.locator('.play-loot-tray');
  assert.equal(await mobile.locator('.play-scene .play-overlay').count(),0,'The mobile loot tray leaves the rendered corridor unobstructed.');
  const mobileOption=mobileTray.locator('[data-loot-option="north-raider-reserve-1"]');
  await mobile.waitForFunction(()=>{
    const r=document.querySelector('[data-loot-option="north-raider-reserve-1"]')?.getBoundingClientRect();
    return r && r.top>=0 && r.bottom<=window.innerHeight;
  },null,{timeout:5_000});
  assert.ok(await mobileOption.boundingBox().then(box=>box.height>=44),'Loot choices meet the 44px touch target size.');
  await mobileTray.getByRole('button',{name:'Item details: Bronze Xiphos'}).tap();
  const touchLootInfo=mobile.locator('body > .play-item-info-portal').filter({hasText:'Bronze Xiphos'});
  await touchLootInfo.waitFor({state:'visible'});
  assert.ok(await touchLootInfo.getByText('Damage',{exact:true}).count(),'Touch can inspect the real enemy item before selecting it.');
  const touchLootInfoBounds=await touchLootInfo.boundingBox();
  assert.ok(touchLootInfoBounds&&touchLootInfoBounds.x>=0&&touchLootInfoBounds.x+touchLootInfoBounds.width<=390&&touchLootInfoBounds.y>=0&&touchLootInfoBounds.y+touchLootInfoBounds.height<=844,'Touch loot details fit in the mobile viewport.');
  await mobileTray.getByRole('heading',{name:'Loot'}).tap();
  await touchLootInfo.waitFor({state:'hidden'});
  assert.equal(await mobileTray.locator('[data-loot-option="north-raider-reserve-1"]').count(),1,'Touching outside details closes the card without consuming loot.');
  await capture(mobile,'26-mobile-loot-tray.png');
  await mobileOption.tap();
  await mobile.locator('.play-pack .play-board button[data-cell="2,0"]').tap();
  await mobile.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible',timeout:5_000});
  assert.equal(await mobile.locator('.play-pack .play-board button[data-item-id="north-xiphos"]').count(),3,'Touch places the full Xiphos footprint from the external loot tray.');
  await capture(mobile,'27-mobile-loot-placed.png');
  await mobile.getByRole('button',{name:'Pack',exact:true}).tap();
  const mobileLayout=await mobile.evaluate(()=>({width:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,cell:document.querySelector('.play-pack .play-board button')?.getBoundingClientRect().width,forward:document.querySelector('.play-controls [data-motion="forward"]')?.getBoundingClientRect().height}));
  assert.equal(mobileLayout.width,mobileLayout.client,'Mobile floor layout must not overflow horizontally.');
  assert.ok(mobileLayout.cell>=44,`Mobile inventory cell must remain tappable: ${mobileLayout.cell}px.`);
  await mobile.getByRole('button',{name:'World',exact:true}).tap();
  assert.ok(await mobile.locator('.play-controls [data-motion="forward"]').evaluate(e=>e.getBoundingClientRect().height>=44),'Mobile movement control must remain tappable.');
  const scrollState=await mobile.locator('.play04').evaluate(el=>({scrollHeight:el.scrollHeight,clientHeight:el.clientHeight}));
  assert.ok(scrollState.scrollHeight<=scrollState.clientHeight+1,'Mobile world fits without scrolling.');
  await capture(mobile,'12-mobile-floor-branch.png');
  await mobile.getByRole('button',{name:'Enemy & map',exact:true}).tap();
  assert.ok(await mobile.locator('.play-enemy').isVisible(),'Enemy pack and map must be reachable below the mobile scene.');
  await capture(mobile,'13-mobile-enemy-map.png');
  await mobileContext.close();

  // Run the complete safe path against the Vite production bundle mounted below a hosting subpath.
  const subContext=await createContext();
  await instrumentContext(subContext);
  const subPage=await subContext.newPage();
  subPage.on('pageerror',error=>errors.push(`subpath pageerror: ${error.message}`));
  subPage.on('console',message=>{if(message.type()==='error')errors.push(`subpath console: ${message.text()}`);});
  subPage.on('response',response=>{if(response.status()>=400)badResponses.push(`${response.status()} ${response.url()}`);});
  await subPage.goto(`${origin}${base}`,{waitUntil:'networkidle'});
  await subPage.getByRole('heading',{name:/Maze of the Minotaur/i}).waitFor({state:'visible'});
  await enterDemo(subPage);
  await makeSafeRoute(subPage,false);
  const subpathTextures=await verifyWorldTexturesAndItem(subPage);
  await subContext.close();

  assert.deepEqual(errors,[],'Production-browser runs should not emit runtime, console or request errors.');
  assert.deepEqual(badResponses,[],'Root and subpath production assets should load without HTTP errors.');
  console.log(JSON.stringify({base,freshSouth:'Aspis II → South Gateward → Venom Fang (North not fought)',rootRoute:'safe passage → Charon → Tomb Plunderer → Bronze Gatekeeper → floor exit',
    subpathRoute:'safe passage → Charon → Tomb Plunderer → Bronze Gatekeeper → floor exit',riskRoute:'five true defeats → zero Threads → fresh restart',mobile:mobileLayout,
    minotaurRoute:'normal menu → warning → true-damage pulse → resolved Gatekeeper and correct rewards/Thread',textureEvidence,subpathTextures,reducedMotion,
    input:'R focus/hover, right-click, form and outside-game defaults',combatVfx:rootVfx,checkpoint:'snap-to-safe-point with no requestAnimationFrame interpolation',fpsSaveKeys:Object.keys(saveBefore),errors,badResponses,artifacts:artifactRoot},null,2));
  await browser.close(); server.kill('SIGTERM');
}

run().catch(async error=>{
  console.error(error);
  await browser?.close(); server?.kill('SIGTERM'); process.exitCode=1;
});
