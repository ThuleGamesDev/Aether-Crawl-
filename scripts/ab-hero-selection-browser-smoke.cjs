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
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function ready(){for(let i=0;i<80;i++){if(server.exitCode!==null)throw Error(`This smoke's preview exited before binding port ${port}.`);try{const response=await fetch(`${origin}${base}`);if(response.ok)return;}catch{}await wait(250);}throw Error(`Preview did not start at ${origin}${base}`);}
async function noScroll(page,label){
  const g=await page.evaluate(()=>{const root=document.querySelector('.play04');return {viewport:[innerWidth,innerHeight],document:[document.documentElement.scrollWidth,document.documentElement.clientWidth,document.documentElement.scrollHeight,document.documentElement.clientHeight],root:root&&[root.scrollWidth,root.clientWidth,root.scrollHeight,root.clientHeight,root.scrollTop],overflow:[...document.querySelectorAll('.play04 *')].map(el=>({tag:el.tagName,cls:typeof el.className==='string'?el.className:'',text:el.textContent?.trim().slice(0,50),r:el.getBoundingClientRect().toJSON()})).filter(item=>item.r.width&&item.r.height&&(item.r.bottom>innerHeight+1||item.r.right>innerWidth+1)).slice(0,12)};});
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
  await tap(page,page.getByRole('button',{name:'Play Autobattler Demo'}),'menu demo entry');
  await page.locator('.play04[data-floor-phase="hero-select"]').waitFor({state:'visible'});
}
async function viewportMatrix(browser){
  for(const [width,height] of [[740,320],[740,360],[390,844],[1366,768]]){
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,isMobile:width<800,hasTouch:width<800});
    const page=await context.newPage();await enter(page);await noScroll(page,`hero select ${width}×${height}`);
    const controls=page.locator('.play-hero-choice button[data-hero-choice]');
    assert.equal(await controls.count(),3);
    for(let i=0;i<3;i++)await inViewportAndHit(page,controls.nth(i),`${width}×${height} hero ${i+1}`);
    const infoButtons=page.locator('.play-hero-starter-peek .play-item-info-trigger');
    for(let i=0;i<await infoButtons.count();i++)await inViewportAndHit(page,infoButtons.nth(i),`${width}×${height} starter-item info ${i+1}`);
    const kopisInfo=page.locator('[data-hero-choice-card="hoplite"] .play-item-info-trigger');
    await inViewportAndHit(page,kopisInfo,`${width}×${height} starter item details`);
    if(await page.evaluate(()=>navigator.maxTouchPoints>0))await kopisInfo.tap();else await page.locator('[data-start-hero-item="bronze_kopis"]').first().hover();
    const details=page.locator('body > .play-item-info-portal');await details.waitFor({state:'visible'});
    assert.match(await details.innerText(),/Cooldown/i,'Starter details expose the registered timer data.');
    assert.equal(await page.locator('.play04').getAttribute('data-floor-phase'),'hero-select','Inspecting starter gear does not select a hero.');
    await page.keyboard.press('Escape');await details.waitFor({state:'hidden'});
    if(width===740&&height===320){
      await tap(page,controls.nth(0),'Hoplite at short landscape');await page.locator('.play04[data-floor-phase="start-kit"]').waitFor();
      await tap(page,page.locator('[data-start-kit="kopis"]'),'Hoplite base pack at short landscape');await noScroll(page,'740×320 explore');
      await move(page,'forward','→ East · 2,5');await move(page,'forward','→ East · 3,5');
      await inViewportAndHit(page,page.getByRole('button',{name:'North · safer'}),'740×320 first route action');
    }
    if(width===1366)fs.mkdirSync(evidence,{recursive:true}),await page.screenshot({path:path.join(evidence,'hero-select-1366x768.png')});
    if(width===390){fs.mkdirSync(evidence,{recursive:true});await page.screenshot({path:path.join(evidence,'hero-select-390x844.png')});}
    await context.close();
  }
}
async function choose(page,id,expectedItems){
  await noScroll(page,`${id} hero selection`);
  const cards=page.locator('.play-hero-choice');
  assert.equal(await page.locator('.play-hero-choice button[data-hero-choice]').count(),3,'All three starter choices are present.');
  const portraits=await cards.locator('img.play-hero-choice-portrait').evaluateAll(images=>images.map(image=>({src:image.currentSrc,width:image.naturalWidth,height:image.naturalHeight})));
  assert.equal(portraits.length,3);assert.ok(portraits.every(image=>image.width>0&&image.height>0),`All choice portraits decode: ${JSON.stringify(portraits)}`);
  for(const item of expectedItems)assert.ok(await cards.locator(`[data-start-hero-item="${item}"]`).count(),`${id} preview declares ${item}`);
  await tap(page,page.locator(`.play-hero-choice button[data-hero-choice="${id}"]`),`choose ${id}`);
  if(id==='hoplite'){
    await page.locator('.play04[data-floor-phase="start-kit"]').waitFor({state:'visible'});
    await tap(page,page.locator('.play-start-kits button[data-start-kit="kopis"]'),'Hoplite balanced floor kit');
  }
  await page.locator('.play04[data-floor-phase="explore"]').waitFor({state:'visible'});
  assert.equal(await page.locator('.play04').getAttribute('data-hero-id'),id,`${id} remains the run combatant`);
  const starts={hoplite:{attributes:'10,5,5,10',hp:'64000',stamina:'60000'},stormcaller:{attributes:'5,10,8,7',hp:'61000',stamina:'57000'},pyromancer:{attributes:'4,5,13,8',hp:'62000',stamina:'58000'}}[id];
  assert.equal(await page.locator('.play04').getAttribute('data-hero-level'),'1',`${id} starts at level one.`);
  assert.equal(await page.locator('.play04').getAttribute('data-hero-xp'),'0',`${id} starts with no carried-over XP.`);
  assert.equal(await page.locator('.play04').getAttribute('data-hero-xp-next'),'40');
  assert.equal(await page.locator('.play04').getAttribute('data-hero-attributes'),starts.attributes,`${id} uses its actual GDD start attributes.`);
  assert.equal(await page.locator('.play04').getAttribute('data-hero-max-hp'),starts.hp,`${id} VIT maps to its real maximum HP.`);
  assert.equal(await page.locator('.play04').getAttribute('data-hero-max-stamina'),starts.stamina,`${id} VIT maps to its real maximum stamina.`);
  const portrait=page.locator('.play-pack img[data-hero-portrait]');
  assert.equal(await portrait.getAttribute('data-hero-portrait'),id);
  assert.ok((await portrait.getAttribute('src')).endsWith(`/classes/${id}.png`),`${id} portrait is rendered in the run`);
  const packItems=await page.locator('.play-pack .play-board button[data-item-id]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('aria-label')));
  const itemNames={bronze_kopis:'Bronze Kopis',zeus_conduit:"Zeus' Conduit",thunderstone:'Thunderstone',wind_bell:'Wind Bell',ember_wand:'Ember Wand',cinder_charm:'Cinder Charm'};
  for(const item of expectedItems)assert.ok(packItems.some(label=>label?.startsWith(itemNames[item]??item)),`${id} actual board contains ${itemNames[item]??item}: ${packItems}`);
  const uniqueNames=[...new Set(packItems.map(label=>label?.split('. ')[0]).filter(Boolean))].sort();
  assert.deepEqual(uniqueNames,expectedItems.map(item=>itemNames[item]??item).sort(),`${id} start has no gear left over from another hero run.`);
  await noScroll(page,`${id} loaded pack`);
}
async function safeFirstFight(page,id,activationItems){
  await move(page,'forward','→ East · 2,5');await move(page,'forward','→ East · 3,5');
  await tap(page,page.getByRole('button',{name:'North · safer'}),'safe route');
  await move(page,'turn-left','↑ North · 3,5');await move(page,'forward','↑ North · 3,4');await move(page,'forward','↑ North · 3,3');
  await move(page,'turn-right','→ East · 3,3');await move(page,'forward','→ East · 4,3');
  assert.equal(await page.locator('.play-enemy [data-opponent-id]').getAttribute('data-opponent-id'),'north-raider','The first visible enemy is the safe-route Raider.');
  const fight=page.getByRole('button',{name:'Fight',exact:true});await tap(page,fight,'Fight');
  await page.locator('.play04[data-floor-phase="battle"]').waitFor({state:'visible'});
  await page.waitForFunction(({id,activationItems})=>{const run=document.querySelector('.play04');return run?.dataset.heroId===id&&activationItems.includes(run.dataset.heroActivation||'');},{id,activationItems},{timeout:8_000});
  await noScroll(page,`${id} first battle`);
  await page.locator('.play04[data-floor-phase="loot"]').waitFor({state:'visible',timeout:25_000});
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
  assert.equal(await run.getAttribute('data-hero-max-hp'),hp,`${id} level-up VIT increases the next combat's maximum HP.`);
  assert.equal(await run.getAttribute('data-hero-max-stamina'),stamina,`${id} level-up VIT increases maximum stamina.`);
  assert.equal(await run.getAttribute('data-hero-current-hp'),hp,`${id} victory restores actual, attribute-derived maximum HP.`);
  const stats=page.locator('.play-hero-stats');
  await stats.tap();
  assert.ok(await stats.evaluate(button=>button.classList.contains('details-open')),'Touch opens the compact attribute explanation without committing a game action.');
  const statDetails=await stats.evaluate(button=>{const pseudo=getComputedStyle(button,'::after');return {label:button.getAttribute('aria-label'),content:pseudo.content,position:pseudo.position,top:pseudo.top,maxHeight:pseudo.maxHeight,overflow:pseudo.overflow}});
  assert.match(statDetails.label||'',/STR \d+[\s\S]*direct physical item damage/);
  assert.match(statDetails.label||'',/DEX \d+[\s\S]*not in this simulator yet/);
  assert.match(statDetails.label||'',/INT \d+[\s\S]*direct magic item damage/);
  assert.match(statDetails.label||'',/VIT \d+[\s\S]*max HP \/ [\s\S]*max energy/);
  assert.notEqual(statDetails.content,'none','Touch-visible tooltip explains effective bonuses.');
  assert.equal(statDetails.position,'fixed','Attribute detail tooltip is positioned against the viewport, not clipped above a compact panel.');
  assert.ok(parseFloat(statDetails.top)>=0&&statDetails.maxHeight!=='none'&&statDetails.overflow==='auto',`Compact attribute details must fit within the viewport: ${JSON.stringify(statDetails)}.`);
  await stats.tap();
  await noScroll(page,`${id} first-fight loot`);
}

(async()=>{
  await ready();
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||chromium.executablePath(),headless:true,args:['--no-sandbox']});
  await viewportMatrix(browser);
  const context=await browser.newContext({viewport:{width:740,height:360},deviceScaleFactor:1,isMobile:true,hasTouch:true});
  const page=await context.newPage();
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')console.error('BROWSER_CONSOLE',message.text())});page.on('requestfailed',request=>console.error('BROWSER_REQUEST',request.url(),request.failure()?.errorText));
  const heroes=[
    {id:'hoplite',items:['bronze_kopis'],activationItems:['bronze_kopis']},
    {id:'stormcaller',items:['zeus_conduit','thunderstone','bronze_kopis'],activationItems:['zeus_conduit','thunderstone','bronze_kopis']},
    {id:'pyromancer',items:['ember_wand','cinder_charm'],activationItems:['ember_wand','cinder_charm']},
  ];
  for(let index=0;index<heroes.length;index++){
    const hero=heroes[index];
    await enter(page);
    if(index===0){fs.mkdirSync(evidence,{recursive:true});await page.screenshot({path:path.join(evidence,'hero-select-740x360.png')});}
    await choose(page,hero.id,hero.items);
    await safeFirstFight(page,hero.id,hero.activationItems);
    await page.screenshot({path:path.join(evidence,`${hero.id}-first-loot-740x360.png`)});
    if(index<heroes.length-1){
      await tap(page,page.getByRole('button',{name:'Main menu'}),`${hero.id} return to menu`);
      await page.getByRole('button',{name:'Play Autobattler Demo'}).waitFor({state:'visible'});
    }
  }
  assert.deepEqual(errors,[],'No runtime errors while selecting and playing the three class builds.');
  await browser.close();server.kill('SIGTERM');
  console.log(JSON.stringify({entry:`Main menu → Play Autobattler Demo`,base,viewports:['740×320 touch','740×360 touch','390×844 touch portrait','1366×768 desktop'],heroes:heroes.map(hero=>hero.id),firstEncounter:'North Raider victory and loot',evidence,result:'passed'},null,2));
})().catch(error=>{console.error(error);server.kill('SIGTERM');process.exit(1);});
