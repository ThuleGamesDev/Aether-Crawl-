const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const host='127.0.0.1';
const port=Number(process.env.AB_HERO_PORT||4527);
const basePath=process.env.AB_HERO_BASE||'/';
const base=`/${basePath.split('/').filter(Boolean).join('/')}${basePath==='/'?'':'/'}`;
const origin=`http://${host}:${port}`;
const viteCli=path.resolve('node_modules/vite/bin/vite.js');
const server=spawn(process.execPath,[viteCli,'preview','--host',host,'--port',String(port),'--strictPort','--outDir',process.env.AB_HERO_OUT_DIR||'dist','--base',base,'--bypass-lock'],{stdio:'ignore',env:process.env});
const evidence=process.env.AB_HERO_EVIDENCE||'/tmp/ab-hero-selection-evidence';
const rangedEvidence=path.resolve(process.env.AB_HERO_RANGED_EVIDENCE||'docs/evidence/AB_PLAY05B4');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function ready(){for(let i=0;i<80;i++){if(server.exitCode!==null)throw Error(`This smoke's preview exited before binding port ${port}.`);try{const response=await fetch(`${origin}${base}`);if(response.ok)return;}catch{}await wait(250);}throw Error(`Preview did not start at ${origin}${base}`);}
async function noScroll(page,label){
  const g=await page.evaluate(()=>{const root=document.querySelector('.play04');const box=el=>{const r=el.getBoundingClientRect();return{cls:typeof el.className==='string'?el.className:el.tagName,x:r.x,y:r.y,w:r.width,h:r.height,b:r.bottom,scroll:[el.scrollHeight,el.clientHeight]}};const enemy=document.querySelector('.play-enemy');const options=document.querySelector('.play-loot-options');return {viewport:[innerWidth,innerHeight],media:{landscape:matchMedia('(orientation:landscape)').matches,short:matchMedia('(max-height:520px)').matches,grid:options&&getComputedStyle(options).gridTemplateColumns},document:[document.documentElement.scrollWidth,document.documentElement.clientWidth,document.documentElement.scrollHeight,document.documentElement.clientHeight],root:root&&[root.scrollWidth,root.clientWidth,root.scrollHeight,root.clientHeight,root.scrollTop],header:box(document.querySelector('.play04-header')),loot:[...document.querySelectorAll('.play-loot-tray>*')].map(box),options:[...document.querySelectorAll('.play-loot-options>*')].map(box),columns:[...document.querySelectorAll('.play-layout>*')].map(box),enemyChildren:enemy?[...enemy.children].map(box):[],boards:[...document.querySelectorAll('.play-board,.play-scene,.play-controls,.play-overlay,.play-map')].map(box),overflow:[...document.querySelectorAll('.play04 *')].map(el=>({tag:el.tagName,cls:typeof el.className==='string'?el.className:'',text:el.textContent?.trim().slice(0,50),r:el.getBoundingClientRect().toJSON()})).filter(item=>item.r.width&&item.r.height&&(item.r.bottom>innerHeight+1||item.r.right>innerWidth+1)).slice(0,12)};});
  assert.deepEqual(g.document.slice(0,2),[g.document[1],g.document[1]],`${label}: document width ${JSON.stringify(g)}`);
  assert.ok(g.document[2]<=g.document[3]+1,`${label}: document height ${JSON.stringify(g)}`);
  assert.ok(g.root&&g.root[0]<=g.root[1]+1&&g.root[2]<=g.root[3]+1&&g.root[4]===0,`${label}: expedition must fit without scroll ${JSON.stringify(g)}`);
  return g;
}
async function inViewportAndHit(page,locator,label){
  const box=await locator.boundingBox();
  const viewport=page.viewportSize();
  assert.ok(box&&box.width>0&&box.height>=40&&box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width+1&&box.y+box.height<=viewport.height+1,`${label}: visible target bounds ${JSON.stringify(box)} / ${JSON.stringify(viewport)}`);
  const hit=await locator.evaluate(element=>{const r=element.getBoundingClientRect();const stack=document.elementsFromPoint(r.x+r.width/2,r.y+r.height/2);return stack.some(node=>node===element||element.contains(node));});
  assert.ok(hit,`${label}: center receives a real pointer hit`);
}
async function tap(page,locator,label){await inViewportAndHit(page,locator,label);if(await page.evaluate(()=>navigator.maxTouchPoints>0))await locator.tap();else await locator.click();}
async function move(page,motion,expected){await tap(page,page.locator(`.play-controls [data-motion="${motion}"]`),motion);await page.waitForFunction(value=>document.querySelector('.play-compass')?.innerText.trim()===value,expected,{timeout:5000});await noScroll(page,`move ${motion}`);}
async function enter(page){
  await page.goto(`${origin}${base}`,{waitUntil:'networkidle'});
  const frame=await page.getByRole('button',{name:'New Expedition'}).evaluate(async button => {
    const source=getComputedStyle(button).borderImageSource;
    const url=source.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
    if(!url)return null;
    const image=new Image();image.src=url;await image.decode();
    return {path:new URL(url).pathname,width:image.naturalWidth};
  });
  assert.ok(frame?.path.endsWith('/assets/maze/ui/bronze-plaque.png')&&frame.width>0,'Menu uses the decoded bronze frame, including on a base path.');
  await tap(page,page.getByRole('button',{name:'New Expedition'}),'menu demo entry');
  await page.locator('.play04[data-floor-phase="hero-select"]').waitFor({state:'visible'});
}
async function viewportMatrix(browser){
  for(const [width,height] of [[740,320],[740,360],[390,844],[1366,768]]){
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,isMobile:width<800,hasTouch:width<800});
    const page=await context.newPage();await enter(page);await noScroll(page,`hero select ${width}×${height}`);
    const controls=page.locator('.play-hero-choice button[data-hero-choice]');
    assert.equal(await controls.count(),3);
    for(let i=0;i<3;i++)await inViewportAndHit(page,controls.nth(i),`${width}×${height} hero ${i+1}`);
    const infoButtons=page.locator('.play-hero-starter-peek .play-item-info-trigger:visible');
    if(await page.evaluate(()=>navigator.maxTouchPoints>0)){
      for(let i=0;i<await infoButtons.count();i++)await inViewportAndHit(page,infoButtons.nth(i),`${width}×${height} starter-item info ${i+1}`);
      const kopisInfo=page.locator('[data-hero-choice-card="hoplite"] .play-item-info-trigger');
      await tap(page,kopisInfo,`${width}×${height} starter item details`);
    }else{
      assert.equal(await infoButtons.count(),0,'Laptop cards do not need a separate info button.');
      await page.locator('[data-start-hero-item="bronze_kopis"]').first().hover();
    }
    const details=page.locator('body > .play-item-info-portal');await details.waitFor({state:'visible'});
    assert.match(await details.innerText(),/Cooldown/i,'Starter details expose the registered timer data.');
    assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'hero-select','Inspecting starter gear does not select a hero.');
    await page.keyboard.press('Escape');await details.waitFor({state:'hidden'});
    if(width===740&&height===320){
      await tap(page,controls.nth(0),'Hoplite at short landscape');await page.locator('.play04[data-floor-phase="start-kit"]').waitFor();
      await tap(page,page.locator('[data-start-kit="aspis"]'),'Hoplite weapon and shield at short landscape');await noScroll(page,'740×320 explore');
      await move(page,'forward','→ East · 2,5');await move(page,'forward','→ East · 3,5');
      await inViewportAndHit(page,page.getByRole('button',{name:'North · safer'}),'740×320 first route action');
      await tap(page,page.getByRole('button',{name:'North · safer'}),'740×320 safe route');
      await safeFirstFight(page,'hoplite',['bronze_kopis','bronze_aspis'],{atFork:true,routeChosen:true});
    }
    if(width===1366)fs.mkdirSync(evidence,{recursive:true}),await page.screenshot({path:path.join(evidence,'hero-select-1366x768.png')});
    if(width===390){fs.mkdirSync(evidence,{recursive:true});await page.screenshot({path:path.join(evidence,'hero-select-390x844.png')});}
    await context.close();
  }
}
async function choose(page,id,expectedItems,runItems=expectedItems,kitId){
  await noScroll(page,`${id} hero selection`);
  const cards=page.locator('.play-hero-choice');
  assert.equal(await page.locator('.play-hero-choice button[data-hero-choice]').count(),3,'All three starter choices are present.');
  const portraits=await cards.locator('img.play-hero-choice-portrait').evaluateAll(images=>images.map(image=>({src:image.currentSrc,width:image.naturalWidth,height:image.naturalHeight})));
  assert.equal(portraits.length,3);assert.ok(portraits.every(image=>image.width>0&&image.height>0),`All choice portraits decode: ${JSON.stringify(portraits)}`);
  for(const item of expectedItems)assert.ok(await cards.locator(`[data-start-hero-item="${item}"]`).count(),`${id} preview declares ${item}`);
  await tap(page,page.locator(`.play-hero-choice button[data-hero-choice="${id}"]`),`choose ${id}`);
  const kits={hoplite:'aspis',stormcaller:'storm-wind-bell',pyromancer:'fire-aspis'};
  await page.locator('.play04[data-floor-phase="start-kit"]').waitFor({state:'visible'});
  assert.equal(await page.locator('.play-start-kits button[data-start-kit]').count(),3,`${id} has three start options.`);
  await noScroll(page,`${id} optional gear before the first move`);
  await tap(page,page.locator(`.play-start-kits button[data-start-kit="${kitId??kits[id]}"]`),`${id} optional start item`);
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible'});
  assert.equal(await page.locator('.play04').getAttribute('data-hero-id'),id,`${id} remains the run combatant`);
  const starts={hoplite:{attributes:'10,5,5,10',hp:'64000',stamina:'60000',mana:'15000'},stormcaller:{attributes:'5,10,8,7',hp:'61000',stamina:'57000',mana:'18000'},pyromancer:{attributes:'4,5,13,8',hp:'62000',stamina:'58000',mana:'23000'}}[id];
  assert.equal(await page.locator('.play04').getAttribute('data-hero-level'),'1',`${id} starts at level one.`);
  assert.equal(await page.locator('.play04').getAttribute('data-hero-xp'),'0',`${id} starts with no carried-over XP.`);
  assert.equal(await page.locator('.play04').getAttribute('data-hero-xp-next'),'40');
  assert.equal(await page.locator('.play04').getAttribute('data-hero-attributes'),starts.attributes,`${id} uses its actual GDD start attributes.`);
  assert.equal(await page.locator('.play04').getAttribute('data-hero-max-hp'),starts.hp,`${id} VIT maps to its real maximum HP.`);
  assert.equal(await page.locator('.play04').getAttribute('data-hero-max-stamina'),starts.stamina,`${id} VIT maps to its real maximum stamina.`);
  assert.equal(await page.locator('.play04').getAttribute('data-hero-max-mana'),starts.mana,`${id} INT maps to a distinct real maximum Mana pool.`);
  const portrait=page.locator('.play-pack img[data-hero-portrait]');
  assert.equal(await portrait.getAttribute('data-hero-portrait'),id);
  assert.ok((await portrait.getAttribute('src')).endsWith(`/classes/${id}.png`),`${id} portrait is rendered in the run`);
  const packItems=await page.locator('.play-pack .play-board button[data-item-id]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
  const itemNames={bronze_kopis:'Bronze Kopis',bronze_aspis:'Bronze Aspis',zeus_conduit:"Zeus' Conduit",thunderstone:'Thunderstone',wind_bell:'Wind Bell',ember_wand:'Ember Wand',cinder_charm:'Cinder Charm'};
  for(const item of runItems)assert.ok(packItems.some(label=>label?.startsWith(itemNames[item]??item)),`${id} actual board contains ${itemNames[item]??item}: ${packItems}`);
  const uniqueNames=[...new Set(packItems.map(label=>label?.split('. ')[0]).filter(Boolean))].sort();
  assert.deepEqual(uniqueNames,runItems.map(item=>itemNames[item]??item).sort(),`${id} start has no gear left over from another hero run.`);
  await noScroll(page,`${id} loaded pack`);
}
async function safeFirstFight(page,id,activationItems,{atFork=false,routeChosen=false}={}){
  const packTab=page.getByRole('button',{name:'Pack',exact:true});
  if(await packTab.isVisible())await tap(page,packTab,`${id} inspect pack costs`);
  const itemLabels=[...new Set(await page.locator('.play-pack .play-board button[data-item-id]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')||'')))];
  if(id==='hoplite'){
    assert.ok(itemLabels.some(label=>/Bronze Kopis.*Stamina 2/.test(label)),`The Hoplite weapon has its actual Stamina cost: ${itemLabels}`);
    assert.ok(itemLabels.some(label=>/Bronze Aspis.*Stamina 4/.test(label)),`The active Hoplite shield has its actual Stamina cost: ${itemLabels}`);
  }
  if(id==='stormcaller')assert.ok(itemLabels.some(label=>/Thunderstone.*Stamina 3/.test(label)),`The storm weapon remains a Stamina action: ${itemLabels}`);
  if(id==='pyromancer')assert.ok(itemLabels.some(label=>/Ember Wand.*Mana 5/.test(label)),`The registered Ember Wand is a Mana action: ${itemLabels}`);
  if(await packTab.isVisible()){
    await tap(page,page.getByRole('button',{name:'World',exact:true}),`${id} return to world`);
    await noScroll(page,`${id} return to battle exploration`);
  }
  if(!atFork){await move(page,'forward','→ East · 2,5');await move(page,'forward','→ East · 3,5');}
  if(!routeChosen)await tap(page,page.getByRole('button',{name:'North · safer'}),'safe route');
  await move(page,'turn-left','↑ North · 3,5');await move(page,'forward','↑ North · 3,4');await move(page,'forward','↑ North · 3,3');
  await move(page,'turn-right','→ East · 3,3');await move(page,'forward','→ East · 4,3');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),'north-raider','The first visible enemy is the safe-route Raider.');
  const portrait=await page.locator('[data-opponent-art="north-raider"]').evaluate(async img=>{await img.decode();return {width:img.naturalWidth,path:new URL(img.src).pathname};});
  assert.ok(portrait.width>0&&portrait.path.endsWith('/labyrinth_raider.png'),'The first enemy uses the actual registered portrait art.');
  if(page.viewportSize().width>1000){
    const map=page.locator('.play-enemy .play-map');const mapBox=await map.boundingBox();
    assert.ok(await map.isVisible()&&mapBox&&mapBox.y>=0&&mapBox.y+mapBox.height<=page.viewportSize().height+1,`The current desktop minimap is visible without scrolling: ${JSON.stringify(mapBox)}`);
  }
  await page.evaluate(()=>{
    window.__abResourceSamples=[];
    const sample=()=>{
      const run=document.querySelector('.play04[data-floor-phase="battle"]');if(!run)return;
      const rows=[...document.querySelectorAll('.play-combat-resources')].map(row=>({id:row.getAttribute('data-combatant-id'),resources:[...row.querySelectorAll('[data-resource]')].map(item=>({type:item.getAttribute('data-resource'),current:Number(item.getAttribute('data-current')),max:Number(item.getAttribute('data-max'))}))}));
      const vfx=[...run.querySelectorAll('.play-scene [data-vfx-asset] > img')].filter(img=>img.complete&&img.naturalWidth===80&&img.naturalHeight===80).map(img=>img.parentElement.dataset.vfxAsset);
      window.__abResourceSamples.push({phase:run.dataset.floorPhase,combatTime:Number(run.dataset.combatTime),rows,vfx,scroll:[document.documentElement.scrollHeight,document.documentElement.clientHeight,run.scrollHeight,run.clientHeight]});
    };
    window.__abResourceObserver=new MutationObserver(sample);window.__abResourceObserver.observe(document.body,{subtree:true,childList:true,attributes:true});
    window.__abResourceTimer=window.setInterval(sample,15);sample();
  });
  const fight=page.getByRole('button',{name:'Fight',exact:true});await tap(page,fight,'Fight');
  await page.locator('.play04[data-floor-phase="battle"]').waitFor({state:'visible'});
  await page.waitForFunction(({id,activationItems})=>{const run=document.querySelector('.play04');return run?.dataset.heroId===id&&activationItems.includes(run.dataset.heroActivation||'');},{id,activationItems},{timeout:8_000});
  const spentResource=id==='pyromancer'?'mana':'stamina';
  await page.waitForFunction(({id,type})=>{const row=document.querySelector(`.play-combat-resources[data-combatant-id="${id}"] [data-resource="${type}"]`);return row&&Number(row.getAttribute('data-current'))<Number(row.getAttribute('data-max'));},{id,type:spentResource},{timeout:8_000});
  fs.mkdirSync(evidence,{recursive:true});
  await page.screenshot({path:path.join(evidence,`${id}-battle-resources-${page.viewportSize().width}x${page.viewportSize().height}.png`)});
  await noScroll(page,`${id} first battle`);
  const activeResources=page.locator(`.play-combat-resources[data-combatant-id="${id}"]`);
  const enemyResources=page.locator('.play-combat-resources[data-combatant-id="north-raider"]');
  assert.ok(await activeResources.isVisible(),`${id} has a visible own live-resource row in battle.`);
  assert.ok(await enemyResources.isVisible(),'The actual current opponent has a visible live-resource row.');
  for(const row of [activeResources,enemyResources]){
    assert.equal(await row.locator('[data-resource="stamina"]').count(),1,'Stamina is a separate visible meter.');
    assert.equal(await row.locator('[data-resource="mana"]').count(),1,'Mana is a separate visible meter.');
    const bounds=await row.boundingBox();
    assert.ok(bounds&&bounds.y>=0&&bounds.y+bounds.height<=page.viewportSize().height+1,`The actual ${await row.getAttribute('data-combatant-id')} resource values are fully in the viewport: ${JSON.stringify(bounds)}`);
  }
  const camera=await page.locator('.play-scene canvas').evaluate(canvas=>({rendered:canvas.getBoundingClientRect().width/canvas.getBoundingClientRect().height,intrinsic:canvas.width/canvas.height}));
  assert.ok(Math.abs(camera.rendered-camera.intrinsic)<.03,`The compact battle canvas retains its source camera aspect ratio: ${JSON.stringify(camera)}`);
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:25_000});
  const resourceSamples=await page.evaluate(()=>{window.clearInterval(window.__abResourceTimer);window.__abResourceObserver?.disconnect();return window.__abResourceSamples;});
  assert.ok(resourceSamples.length>0,`${id} resource HUD was sampled during real combat.`);
  const expectedVfx={hoplite:'bronze-slash',stormcaller:'storm-arc',pyromancer:'ember-impact'}[id];
  assert.ok(resourceSamples.some(sample=>sample.vfx.includes(`expedition/${expectedVfx}.png`)),
    `${id} rendered its actual decoded ${expectedVfx} PNG during combat.`);

  assert.ok(resourceSamples.every(sample=>sample.scroll[0]<=sample.scroll[1]+1&&sample.scroll[2]<=sample.scroll[3]+1),`${id} resource HUD never caused page/expedition scroll during the battle.`);
  const samplesForHero=resourceSamples.flatMap(sample=>sample.rows.filter(row=>row.id===id).map(row=>({time:sample.combatTime,resources:row.resources})));
  // A time-zero activation can spend before the first painted frame; verify
  // the actual HUD capacity and resource bounds rather than requiring a full frame.
  const expectedStamina={hoplite:60_000,stormcaller:57_000,pyromancer:58_000}[id];
  const staminaSamples=samplesForHero.map(sample=>sample.resources.find(resource=>resource.type==='stamina')).filter(Boolean);
  assert.ok(staminaSamples.length>0&&staminaSamples.every(resource=>resource.max===expectedStamina&&resource.current>=0&&resource.current<=resource.max),`${id} displays the correct live Stamina capacity and bounds.`);
  if(id==='hoplite')assert.ok(samplesForHero.some(sample=>{const r=sample.resources.find(resource=>resource.type==='stamina');return r&&r.current<r.max;}),'Hoplite weapon/shield activation visibly spends Stamina during the fight.');
  if(id==='pyromancer')assert.ok(samplesForHero.some(sample=>{const r=sample.resources.find(resource=>resource.type==='mana');return r&&r.current<r.max;}),'Pyromancer Ember Wand activation visibly spends Mana during the fight.');
  const run=page.locator('.play04');
  assert.equal(await run.getAttribute('data-hero-id'),id);
  assert.ok((await run.getAttribute('data-cleared')).includes('north-raider'),`${id} must win the safe first fight`);
  assert.ok(await page.locator('.play-loot-tray').isVisible(),`${id} victory proceeds to real enemy loot`);
  assert.equal(await run.getAttribute('data-last-xp-award'),'40',`${id} receives XP for the resolved North victory exactly once.`);
  assert.equal(await run.getAttribute('data-last-level-gain'),'1',`${id} levels once without grinding.`);
  assert.equal(await run.getAttribute('data-hero-level'),'2',`${id} reaches Level 2 on the first safe-route victory.`);
  assert.equal(await run.getAttribute('data-hero-xp'),'0');
  assert.equal(await run.getAttribute('data-hero-xp-next'),'70');
  const startAttributes={hoplite:[10,5,5,10],stormcaller:[5,10,8,7],pyromancer:[4,5,13,8]}[id];
  assert.equal(await run.getAttribute('data-hero-attributes'),startAttributes.map(value=>value+1).join(','),`${id} gains one of every attribute on level-up.`);
  const hp={hoplite:'65000',stormcaller:'62000',pyromancer:'63000'}[id];
  const stamina={hoplite:'61000',stormcaller:'58000',pyromancer:'59000'}[id];
  const mana={hoplite:'16000',stormcaller:'19000',pyromancer:'24000'}[id];
  assert.equal(await run.getAttribute('data-hero-max-hp'),hp,`${id} level-up VIT increases the next combat's maximum HP.`);
  assert.equal(await run.getAttribute('data-hero-max-stamina'),stamina,`${id} level-up VIT increases maximum stamina.`);
  assert.equal(await run.getAttribute('data-hero-max-mana'),mana,`${id} level-up INT increases maximum Mana.`);
  assert.equal(await run.getAttribute('data-hero-current-hp'),hp,`${id} victory restores actual, attribute-derived maximum HP.`);
  const stats=page.locator('.play-hero-stats');
  if(await page.evaluate(()=>navigator.maxTouchPoints>0)){
    await tap(page,stats,`${id} compact hero stat details`);
    assert.ok(await stats.evaluate(button=>button.classList.contains('details-open')),'Touch opens the compact attribute explanation without committing a game action.');
  }else{await stats.focus();await page.keyboard.press('Enter');assert.ok(await stats.evaluate(button=>button.classList.contains('details-open')),'Keyboard activation opens the effective attribute details.');}
  const statDetails=await stats.evaluate(button=>{const pseudo=getComputedStyle(button,'::after');return {label:button.getAttribute('aria-label'),className:button.className,parent:button.closest('.play04')?.className,matches:button.matches('.play04 button.play-hero-stats.details-open'),content:pseudo.content,position:pseudo.position,top:pseudo.top,maxHeight:pseudo.maxHeight,overflow:pseudo.overflow}});
  assert.match(statDetails.label||'',/STR \d+[\s\S]*melee[\s\S]*critical damage/);
  assert.match(statDetails.label||'',/DEX \d+[\s\S]*ranged[\s\S]*critical chance/);
  assert.match(statDetails.label||'',/INT \d+[\s\S]*spell damage \/ [\s\S]*max Mana/);
  assert.match(statDetails.label||'',/VIT \d+[\s\S]*max HP \/ [\s\S]*max Stamina/);
  assert.notEqual(statDetails.content,'none',`The accessible attribute tooltip explains effective bonuses: ${JSON.stringify(statDetails)}.`);
  assert.equal(statDetails.position,'fixed','Attribute detail tooltip is positioned against the viewport, not clipped above a compact panel.');
  assert.ok(parseFloat(statDetails.top)>=0&&statDetails.maxHeight!=='none'&&statDetails.overflow==='auto',`Compact attribute details must fit within the viewport: ${JSON.stringify(statDetails)}.`);
  if(await page.evaluate(()=>navigator.maxTouchPoints>0))await tap(page,stats,`${id} close hero stat details`);
  else await page.keyboard.press('Escape');
  await noScroll(page,`${id} first-fight loot`);
}

async function rangedBowFollowup(browser){
  const context=await browser.newContext({viewport:{width:740,height:360},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>{
    const nativeSetInterval=window.setInterval.bind(window);
    window.setInterval=((callback,delay,...args)=>{
      const id=nativeSetInterval(callback,delay,...args);
      if(Number(delay)===60)window.__motmBattleTimer={id,callback,delay,args,paused:false};
      return id;
    });
  });
  await enter(page);await choose(page,'stormcaller',['zeus_conduit','thunderstone','bronze_kopis'],['zeus_conduit','thunderstone','bronze_kopis'],'storm-base');
  await safeFirstFight(page,'stormcaller',['zeus_conduit','thunderstone','bronze_kopis']);
  const run=page.locator('.play04');
  const bowChoice=page.locator('.play-loot-options [data-loot-option="north-raider-reserve-2"]');
  await inViewportAndHit(page,bowChoice,'Hunting Bow enemy loot choice');
  const sourceArt=await bowChoice.locator('img').evaluate(img=>({src:img.currentSrc,width:img.naturalWidth,height:img.naturalHeight,complete:img.complete}));
  assert.ok(sourceArt.complete&&sourceArt.width>0&&sourceArt.height>0&&new URL(sourceArt.src).pathname.endsWith('/assets/maze/hands/hunting_bow.png'),`Loot uses the existing genuine bow artwork: ${JSON.stringify(sourceArt)}`);
  const bowInfo=page.locator('.play-loot-peek:has([data-loot-option="north-raider-reserve-2"]) .play-item-info-trigger');
  await tap(page,bowInfo,'Hunting Bow actual item details');
  const info=page.locator('body > .play-item-info-portal').filter({hasText:'Hunting Bow'});
  await info.waitFor({state:'visible'});
  const details=await info.evaluate(card=>({text:card.innerText.replace(/\s+/g,' '),damage:[...card.querySelectorAll('dl div')].find(row=>row.querySelector('dt')?.textContent==='Damage')?.querySelector('dd')?.textContent,box:card.getBoundingClientRect().toJSON()}));
  assert.match(details.text,/Ranged/);
  assert.equal(details.damage,'11 physical','Tooltip damage includes Stormcaller DEX applied to the 10 base damage.');
  assert.ok(details.box.x>=0&&details.box.y>=0&&details.box.x+details.box.width<=740&&details.box.y+details.box.height<=360,`Bow details fit the no-scroll combat viewport: ${JSON.stringify(details.box)}`);
  assert.equal(await run.getAttribute('data-floor-phase'),'loot','Inspecting the bow does not claim it.');
  await page.keyboard.press('Escape');await info.waitFor({state:'hidden'});
  await tap(page,bowChoice,'Choose the real Hunting Bow');
  const target=page.locator('.play-pack .play-board button[data-cell="5,0"]');
  const targetBox=await target.boundingBox();
  assert.ok(targetBox&&targetBox.width>=32&&targetBox.height>=32&&targetBox.x>=0&&targetBox.y>=0&&targetBox.x+targetBox.width<=740&&targetBox.y+targetBox.height<=360,`The compact 6×5 pack keeps the target cell visibly touchable at 740×360: ${JSON.stringify(targetBox)}`);
  const targetHit=await target.evaluate(element=>{const r=element.getBoundingClientRect();return document.elementsFromPoint(r.x+r.width/2,r.y+r.height/2).some(node=>node===element||element.contains(node));});
  assert.ok(targetHit,'The center of the target grid cell receives a real touch hit.');
  await target.tap();
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible',timeout:5_000});
  assert.equal((await run.getAttribute('data-claimed')).split(',').filter(id=>id==='north-raider').length,1,'Placing the optional Bow claims North Raider once.');
  const bow=page.locator('.play-pack .play-board button[data-item-id="north-bow"]');
  const bowArtwork=page.locator('.play-pack .ab-item-board-art[data-item-id="north-bow"]');
  assert.equal(await bowArtwork.locator('img').count(),1);
  const placedArt=await bowArtwork.locator('img').evaluate(img=>({src:img.currentSrc,width:img.naturalWidth,height:img.naturalHeight,complete:img.complete}));
  assert.ok(placedArt.complete&&placedArt.width===128&&placedArt.height===160&&new URL(placedArt.src).pathname.endsWith('/assets/maze/hands/hunting_bow.png'),`Placed bow is the existing decoded transparent source asset: ${JSON.stringify(placedArt)}`);
  assert.match(await bow.first().getAttribute('aria-label'),/RANGED attack · Stamina 4/);
  await noScroll(page,'Hunting Bow placed in the Stormcaller build at 740×360');
  await tap(page,page.getByRole('button',{name:'Pack',exact:true}),'Show placed Hunting Bow on the pack board');
  await noScroll(page,'Placed Hunting Bow is visible on the pack tab at 740×360');
  fs.mkdirSync(rangedEvidence,{recursive:true});
  await page.screenshot({path:path.join(rangedEvidence,'stormcaller-bow-placed-740x360.png')});
  await tap(page,page.getByRole('button',{name:'World',exact:true}),'Return to the world after inspecting the Bow');

  await move(page,'forward','→ East · 5,3');await move(page,'forward','→ East · 6,3');
  await tap(page,page.getByRole('button',{name:'Collect Drachmas'}),'Collect safe route cache');
  await move(page,'forward','→ East · 7,3');await move(page,'turn-right','↓ South · 7,3');
  await move(page,'forward','↓ South · 7,4');await move(page,'forward','↓ South · 7,5');
  await move(page,'turn-left','→ East · 7,5');await move(page,'forward','→ East · 8,5');await move(page,'forward','→ East · 9,5');
  await move(page,'turn-left','↑ North · 9,5');
  await tap(page,page.getByRole('button',{name:'Talk to Charon'}),'Open Charon after the ranged loot choice');
  await page.locator('.play04[data-floor-phase="shop"]').waitFor({state:'visible'});
  await tap(page,page.getByRole('button',{name:'Leave Charon'}),'Leave Charon with the ranged build intact');
  await move(page,'turn-right','→ East · 9,5');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),'vault-plunderer','Fight targets the actual Vault Plunderer on the safe route.');
  await noScroll(page,'Stormcaller ranged build at the second encounter');
  await tap(page,page.getByRole('button',{name:'Fight',exact:true}),'Fight with the placed Hunting Bow');
  await page.locator('.play04[data-floor-phase="battle"]').waitFor({state:'visible'});
  const projectileHandle=await page.waitForFunction(()=>{
    const run=document.querySelector('.play04');
    const element=document.querySelector('.play-scene .play-world-vfx-cue.ranged[data-source-id="labyrinth_bow"] .play-arrow-projectile');
    const cue=element?.closest('.play-world-vfx-cue');
    if(run?.dataset.floorPhase!=='battle'||!element||cue?.getAttribute('data-final')==='true'||Number(getComputedStyle(element).opacity)<=.5)return false;
    const scene=document.querySelector('.play-scene');if(!scene)return false;
    const bounds=element.getBoundingClientRect();const sceneBounds=scene.getBoundingClientRect();
    const visibleWidth=Math.max(0,Math.min(bounds.right,sceneBounds.right)-Math.max(bounds.left,sceneBounds.left));
    const visibleHeight=Math.max(0,Math.min(bounds.bottom,sceneBounds.bottom)-Math.max(bounds.top,sceneBounds.top));
    if(visibleWidth<10||visibleHeight<10)return false;
    const worldVfx=scene.querySelector('.play-world-vfx');const hazard=scene.querySelector('.play-minotaur-cue');
    element.style.pointerEvents='auto';if(worldVfx)worldVfx.style.pointerEvents='auto';
    const topHit=document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2);
    const unobscured=topHit===element||Boolean(topHit&&element.contains(topHit));
    element.style.pointerEvents='none';if(worldVfx)worldVfx.style.pointerEvents='none';
    if(!unobscured)return false;
    const timer=window.__motmBattleTimer;if(timer&&!timer.paused){window.clearInterval(timer.id);timer.paused=true;}
    element.style.animationPlayState='paused';
    if(cue)cue.style.animationPlayState='paused';
    const arrowStyle=getComputedStyle(element);
    const background=arrowStyle.backgroundImage;const url=background.match(/url\(["']?(.*?)["']?\)/)?.[1];
    return {background,url,animation:arrowStyle.animationName,bounds:bounds.toJSON(),sceneBounds:sceneBounds.toJSON(),visibleWidth,visibleHeight,unobscured,worldVfxZ:worldVfx&&getComputedStyle(worldVfx).zIndex,hazardZ:hazard&&getComputedStyle(hazard).zIndex,shortViewport:matchMedia('(max-height:520px)').matches,opacity:arrowStyle.opacity,phase:run.dataset.floorPhase,isSettled:cue.getAttribute('data-final')==='true',cueCount:document.querySelectorAll('.play-world-vfx-cue.ranged[data-source-id="labyrinth_bow"]').length,hasStaminaHud:Boolean(document.querySelector('.play-combat-resources[data-combatant-id="stormcaller"] [data-resource="stamina"]'))};
  },null,{timeout:12_000});
  const observed=await projectileHandle.jsonValue();
  const sprite=await page.evaluate(async url=>{
    if(!url)return {decoded:false,alphaPixels:0};const image=new Image();image.src=url;await image.decode();
    const canvas=document.createElement('canvas');canvas.width=22;canvas.height=14;
    const context=canvas.getContext('2d',{willReadFrequently:true});context.drawImage(image,78,54,22,14,0,0,22,14);
    const pixels=context.getImageData(0,0,22,14).data;let alphaPixels=0;for(let i=3;i<pixels.length;i+=4)if(pixels[i]>16)alphaPixels++;
    return {decoded:image.naturalWidth===128&&image.naturalHeight===160,alphaPixels};
  },observed.url);
  const arrow={...observed,...sprite};
  await page.screenshot({path:path.join(rangedEvidence,'stormcaller-ranged-projectile-740x360.png'),clip:arrow.sceneBounds});
  await page.screenshot({path:path.join(rangedEvidence,'stormcaller-ranged-battle-740x360.png')});
  await page.evaluate(()=>{
    const element=document.querySelector('.play-scene .play-world-vfx-cue.ranged[data-source-id="labyrinth_bow"] .play-arrow-projectile');
    if(element){element.style.animationPlayState='';const cue=element.closest('.play-world-vfx-cue');if(cue)cue.style.animationPlayState='';}
    const timer=window.__motmBattleTimer;if(timer?.paused){window.setInterval(timer.callback,timer.delay,...timer.args);timer.paused=false;}
  });
  assert.ok(arrow.decoded&&arrow.alphaPixels>80&&arrow.bounds.width>=18&&arrow.bounds.height>=24&&arrow.bounds.x>=0&&arrow.bounds.y>=0&&arrow.bounds.right<=740&&arrow.bounds.bottom<=360&&arrow.visibleWidth>=10&&arrow.visibleHeight>=10&&arrow.unobscured&&Number(arrow.opacity)>0&&arrow.animation==='play-arrow-to-enemy'&&arrow.phase==='battle'&&!arrow.isSettled&&arrow.shortViewport&&Number(arrow.worldVfxZ)>Number(arrow.hazardZ),`The live compact-world projectile is visibly hittable above the world layers and uses the real arrow PNG: ${JSON.stringify(arrow)}`);
  assert.match(arrow.background,/offhand_bow_draw\.png/);
  assert.equal(arrow.cueCount,1,'The active ranged hit renders one world cue at the same sampled frame as the arrow.');
  assert.ok(arrow.hasStaminaHud,'The Stormcaller has the live Stamina HUD in the same sampled frame as the ranged attack.');
  assert.ok((await page.locator('.play04').getAttribute('data-cleared'))?.includes('north-raider'));
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:25_000});
  await page.evaluate(()=>{const timer=window.__motmBattleTimer;if(timer?.id)window.clearInterval(timer.id);});
  assert.ok((await run.getAttribute('data-cleared')).includes('vault-plunderer'),'The second encounter remains a real resolved fight after the projectile cue.');
  assert.equal((await run.getAttribute('data-claimed')).split(',').filter(id=>id==='north-raider').length,1,'Ranged combat does not duplicate the earlier loot claim.');
  assert.deepEqual(errors,[],'The real ranged loot, tooltip, projectile and fight produce no runtime errors.');
  await context.close();
  return arrow;
}

(async()=>{
  await ready();
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:true,args:['--no-sandbox']});
  await viewportMatrix(browser);
  const rangedProjectile=await rangedBowFollowup(browser);
  const context=await browser.newContext({viewport:{width:740,height:360},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')console.error('BROWSER_CONSOLE',message.text())});page.on('requestfailed',request=>console.error('BROWSER_REQUEST',request.url(),request.failure()?.errorText));
  const heroes=[
    {id:'hoplite',items:['bronze_kopis'],runItems:['bronze_kopis','bronze_aspis'],activationItems:['bronze_kopis','bronze_aspis']},
    {id:'stormcaller',items:['zeus_conduit','thunderstone','bronze_kopis'],runItems:['zeus_conduit','thunderstone','bronze_kopis','wind_bell'],activationItems:['zeus_conduit','thunderstone','bronze_kopis']},
    {id:'pyromancer',items:['ember_wand','cinder_charm'],runItems:['ember_wand','cinder_charm','bronze_aspis'],activationItems:['ember_wand','cinder_charm']},
  ];
  for(let index=0;index<heroes.length;index++){
    const hero=heroes[index];
    await enter(page);
    if(index===0){fs.mkdirSync(evidence,{recursive:true});await page.screenshot({path:path.join(evidence,'hero-select-740x360.png')});}
    await choose(page,hero.id,hero.items,hero.runItems||hero.items);
    await safeFirstFight(page,hero.id,hero.activationItems);
    await page.screenshot({path:path.join(evidence,`${hero.id}-first-loot-740x360.png`)});
    if(index<heroes.length-1){
      await tap(page,page.getByRole('button',{name:'Main menu'}),`${hero.id} return to menu`);
      await page.getByRole('button',{name:'New Expedition'}).waitFor({state:'visible'});
    }
  }
  const desktop=await browser.newContext({viewport:{width:1366,height:768},deviceScaleFactor:1});
  const desktopPage=await desktop.newPage();
  await enter(desktopPage);await choose(desktopPage,'pyromancer',['ember_wand','cinder_charm'],['ember_wand','cinder_charm','bronze_aspis'],'fire-aspis');
  await safeFirstFight(desktopPage,'pyromancer',['ember_wand','cinder_charm']);
  await desktopPage.screenshot({path:path.join(evidence,'pyromancer-first-loot-1366x768.png')});
  await desktop.close();
  assert.deepEqual(errors,[],'No runtime errors while selecting and playing the three class builds.');
  await browser.close();server.kill('SIGTERM');
  console.log(JSON.stringify({entry:`Main menu → New Expedition`,base,viewports:['740×320 touch','740×360 touch','390×844 touch portrait','1366×768 desktop'],heroes:heroes.map(hero=>hero.id),firstEncounter:'North Raider victory and loot',rangedProjectile,evidence,result:'passed'},null,2));
})().catch(error=>{console.error(error);server.kill('SIGTERM');process.exit(1);});
