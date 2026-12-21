// Racks page v4 (RACKS-UI-SPEC §16.4) on the isolated fixture (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1
// and POWER_PROTECTED_OUTLETS=pdu1:4, both required): layout and overflow, row states, search and filters, ON/OFF outside
// Edit mode with the in-app confirmation (armed against double clicks), cooling units (place, move, take off a shelf,
// undo, history), keyboard and focus, the ?rack= address and Back, text size and contrast, right-to-left names and the
// assistant launcher. One place (WP-5): a server opens its window in both modes (no rename, no PATCH on a double click),
// Find server's Enter on one server opens its window, a drag opens the window's move dialog (units_follow, no
// rack_items), power asks through the provider's dialog (toasts .lab-toast), and a unit is deleted through its window
// (the one delete dialog, Undo). Every change it makes is undone. Only fixture data is touched; no live site or hardware.
// RACKS_UI_ONLY=1,4 runs some sections only.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const origin=process.env.DCIM_PREVIEW_URL||'http://127.0.0.1:8951';
const SHOTS=process.env.DCIM_QA_SCREENSHOT_DIR||path.join(os.tmpdir(),'racks-v4');
const ONLY=(process.env.RACKS_UI_ONLY||'').split(',').filter(Boolean);
const run=n=>!ONLY.length||ONLY.includes(String(n));
const PASSWORD='test-password-123';
const EXTRA=[
 {id:'ch4b',name:'Chiller-2',rack:'Rack-04',u:3},          // two units on one floor
 {id:'ch4c',name:'Chiller-3',rack:'Rack-04',u:null},       // in the rack, not on a floor (the owner's case)
 {id:'ch-free',name:'צ׳ילר נייד',rack:null,u:null},        // unassigned, Hebrew name
 {id:'ch-lost',name:'Chiller-9',rack:'Rack-99',u:2},       // rack not found
];
fs.mkdirSync(SHOTS,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'});
 const errors=[],passed=[],cleanups=[];
 let nativeDialogs=0;
 async function session(username){
  const c=await browser.newContext({viewport:{width:1440,height:900}});
  await c.addInitScript(()=>{try{localStorage.setItem('dcim.seenVersion','LOCAL PREVIEW - TEST DATA');}catch{}});
  await c.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  const login=await c.request.post(origin+'/api/auth/login',{data:{username,password:PASSWORD}});
  assert.equal(login.status(),200,`${username} login`);
  return {c,csrf:(await login.json()).csrf_token,username};
 }
 async function open(s,{width=1440,height=900,url='/?tab=racks',wait=true,fresh=true}={}){
  const p=await s.c.newPage();
  await p.setViewportSize({width,height});
  p.on('pageerror',e=>errors.push(`${s.username}: ${e.message}`));
  p.on('dialog',d=>{nativeDialogs++;d.dismiss().catch(()=>{});});
  await p.goto(origin+url);
  // Each check starts like a new viewer: no remembered cards, panel, empty shelves or detail view.
  if(fresh&&await p.evaluate(()=>{const keys=Object.keys(localStorage).filter(k=>k.startsWith('dcim.racks.'));keys.forEach(k=>localStorage.removeItem(k));return keys.length;}))await p.reload();
  if(wait){await p.locator('[data-rack-id]').first().waitFor({timeout:20000});await settled(p);}
  return p;
 }
 // Every PDU has reported (no row is still "Reading…").
 const settled=p=>p.waitForFunction(()=>document.querySelector('[data-rack-id], #rack-detail-title')&&!document.querySelector('[data-state="loading"]')&&!document.querySelector('.rack-kpis[aria-busy]'),null,{timeout:20000});
 const shot=(p,name)=>p.screenshot({path:path.join(SHOTS,`${name}.png`)});
 const width=p=>p.evaluate(()=>({scroll:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth),inner:innerWidth}));
 async function noOverflow(p,label){
  const w=await width(p);if(w.scroll<=w.inner)return;
  const wide=await p.evaluate(()=>[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+0.5&&!e.closest('.app-tabs,.app-subnav,.racks-jump');}).slice(0,5).map(e=>`${e.tagName}.${String(e.className).slice(0,40)}@${Math.round(e.getBoundingClientRect().right)}`));
  assert.fail(`${label}: page is ${w.scroll}px wide in a ${w.inner}px window (${wide.join(', ')})`);
 }
 const editToggle=p=>p.locator('button.edit-toggle');
 async function setEdit(p,on){if((await editToggle(p).getAttribute('aria-pressed')==='true')!==on)await editToggle(p).click();await p.waitForFunction(v=>document.querySelector('button.edit-toggle')?.getAttribute('aria-pressed')===String(v),on);}
 const card=(p,rack)=>p.locator(`[data-rack-id="${rack}"]`);
 // A floor has one unit slot: a second unit on it is behind the floor's "+N" chip. Opens that list when loc is behind it.
 async function shown(loc,opts={}){await loc.waitFor({state:'attached',...opts});
  if(!(await loc.isVisible()))await loc.evaluate(e=>e.closest('.floor-more:not([data-open])')?.querySelector(':scope > .floor-more-toggle')?.click());
  await loc.waitFor(opts);return loc;}
 const visibleRacks=p=>p.locator('.racks-grid > [data-rack-id]').evaluateAll(els=>els.map(e=>e.dataset.rackId));
 async function openPanel(p){if(!(await p.locator('#cooling-panel').isVisible()))await p.locator('.racks-cooling-toggle').first().click();await p.locator('#cooling-panel').waitFor();
  const show=p.locator('#cooling-panel .cooling-panel-show[aria-expanded="false"]');if(await show.count())await show.click();}
 // The action buttons of a power confirmation work only ARM ms after it opened (a double click on a switch never confirms).
 const ARM=450;
 async function confirmPower(d,name,how='click'){await sleep(ARM);await d.getByRole('button',{name,exact:true})[how]();}
 // A double click on a row switch: the first click opens the confirmation, the second lands on its action button and
 // must switch nothing (the dialog stays open).
 async function doubleClickSwitch(page,posts,label){
  const dialog=page.locator('[role="alertdialog"]');
  const sws=page.locator('.server-cell [role="switch"][aria-checked="true"]:not([aria-disabled="true"])');
  await sws.first().scrollIntoViewIfNeeded();await sws.first().click();await dialog.waitFor();
  const btn=await dialog.locator('.power-confirm').boundingBox();
  await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'detached'});
  // a point on the button that is also on a switch's column (the full-width phone button covers every column)
  const by=btn.y+btn.height/2;let bx=null;
  const n=await sws.count();let hit=null;
  for(let i=0;i<n&&!hit;i++){const sw=sws.nth(i);const b0=await sw.boundingBox();if(!b0)continue;
   const x=Math.min(Math.max(b0.x+b0.width/2,btn.x+4),btn.x+btn.width-4);if(x<b0.x+2||x>b0.x+b0.width-2)continue;
   bx=x;await sw.scrollIntoViewIfNeeded();const b=await sw.boundingBox();
   await page.evaluate(dy=>window.scrollBy(0,dy),(b.y+b.height/2)-by);await sleep(150);
   const c=await sw.boundingBox();if(c&&Math.abs(c.y+c.height/2-by)<=4)hit=sw;}
  assert.ok(hit,`${label}: no switch lines up with the confirm button`);
  posts.length=0;
  await page.mouse.dblclick(bx,by);
  await dialog.waitFor();await sleep(600);
  assert.equal(posts.length,0,`${label}: a double click on a switch sends nothing`);
  assert.ok(await dialog.isVisible(),`${label}: the confirmation stays open`);
  assert.ok(await page.evaluate(([x,y])=>!!document.elementFromPoint(x,y)?.closest('[role="alertdialog"] .racks-dialog-actions'),[bx,by]),`${label}: the second click landed on the dialog's buttons`);
  await shot(page,`dblclick-switch-${label}`);
  await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'detached'});
 }

 try{
  const admin=await session('admin'),operator=await session('operator'),viewer=await session('viewer');
  assert.equal((await(await admin.c.request.get(origin+'/api/version')).json()).version,'LOCAL PREVIEW - TEST DATA','fixture marker');
  const H=(s,etag)=>({...(etag?{'If-Match':etag}:{}),'X-DCIM-CSRF':s.csrf});
  async function chillers(){const r=await admin.c.request.get(origin+'/api/chillers');return{data:await r.json(),etag:r.headers()['etag']};}
  async function putChillers(mutate){const {data,etag}=await chillers();const next=mutate(structuredClone(data));const r=await admin.c.request.put(origin+'/api/chillers',{data:next,headers:H(admin,etag)});return r;}
  const unitOf=async id=>(await chillers()).data.units.find(u=>u.id===id);
  // The saved place of a unit (the page shows a move before its save finishes, so this waits for the server).
  async function expectUnit(id,want,msg){let got;for(let i=0;i<40;i++){const u=await unitOf(id);got={rack:u?.rack??null,u:u?.u??null};if(got.rack===want.rack&&got.u===want.u)return;await sleep(150);}assert.deepEqual(got,want,msg);}
  async function labels(pdu){const r=await admin.c.request.get(origin+'/api/devices/');return (await r.json()).find(d=>d.id===pdu).labels||{};}
  async function setLabels(pdu,map){const r=await admin.c.request.patch(origin+`/api/devices/${pdu}/labels`,{data:map,headers:H(admin)});assert.equal(r.status(),200,await r.text());}
  async function power(pdu,n,action){const r=await admin.c.request.post(origin+`/api/pdus/${pdu}/outlets/${n}/power`,{data:{action},headers:H(admin)});return r.status();}

  // ── setup: the extra cooling units of RACKS-UI-SPEC §16.3 (kept, never deleted; reset to these places) ──
  const original=(await chillers()).data;
  const resetUnits=d=>{d.units=(d.units||[]).filter(u=>!EXTRA.some(x=>x.id===u.id));for(const x of EXTRA)d.units.push({...x});
   for(const u of d.units){const o=(original.units||[]).find(x=>x.id===u.id);if(o&&!EXTRA.some(x=>x.id===u.id)){u.rack=o.rack;u.u=o.u;u.name=o.name;}}return d;};
  assert.equal((await putChillers(resetUnits)).status(),200,'cooling setup');
  cleanups.push(async()=>{
   // Units are never deleted: put the original document back if the server allows it, else keep the extra units in place.
   const r=await putChillers(()=>structuredClone(original));
   if(r.status()!==200)await putChillers(resetUnits);
  });
  const unitCount=async()=>(await chillers()).data.units.length;
  const UNITS=await unitCount();

  // ── 1. layout and overflow ──
  if(run(1)){
   const p=await open(operator);
   assert.equal(await p.locator('[data-rack-id]').count(),9,'9 racks');
   // summary: four tiles of one height, the issues in one row under them; every rack chip shown whole; a rack card is on
   // the first screen although the cooling panel opened by itself
   const tiles=await p.locator('.rack-kpi').evaluateAll(els=>els.map(e=>Math.round(e.getBoundingClientRect().height)));
   assert.ok(Math.max(...tiles)-Math.min(...tiles)<=1&&Math.max(...tiles)<=110,`tiles ${tiles}`);
   assert.match(await p.locator('.rack-kpi[data-kpi="attention"] strong').innerText(),/^(\d+ issues?|All clear)$/);
   assert.ok((await p.locator('.rack-attention-row').boundingBox()).height<=40,'one row of attention chips');
   const jump=await p.locator('.racks-jump').evaluate(n=>{const b=n.getBoundingClientRect();return {sw:n.scrollWidth,cw:n.clientWidth,chips:n.children.length,cut:[...n.children].filter(c=>{const a=c.getBoundingClientRect();return a.right>b.right+0.5||a.left<b.left-0.5;}).length};});
   assert.ok(jump.chips===9&&jump.sw<=jump.cw&&jump.cut===0,`rack chips: ${JSON.stringify(jump)}`);
   await p.locator('#cooling-panel').waitFor();
   assert.ok((await card(p,'Rack-01').boundingBox()).y<900,'a rack card is on the first screen');
   for(const t of await p.locator('[data-rack-id]').evaluateAll(els=>els.map(e=>e.querySelector('.rack-meta span')?.textContent)))assert.match(t,/^\d+ OPTs$/);
   // a rack is its four floors: no shelves beyond floor 4, no fold line, no "Empty shelves" option
   assert.deepEqual(await card(p,'Rack-01').locator('[data-u-slot]').evaluateAll(els=>els.map(e=>e.dataset.uSlot)),['1','2','3','4'],'Rack-01 shows floors 1-4');
   assert.equal(await card(p,'Rack-01').locator('.shelf-gap, .shelf-empty, .floors-other').count(),0,'no extra empty shelves');
   assert.equal(await p.getByRole('button',{name:'Empty shelves'}).count(),0,'no Empty shelves option');
   await noOverflow(p,'overview 1440');
   await shot(p,'op-grid-1440');
   await p.evaluate(()=>window.scrollTo(0,2000));await sleep(200);
   const box=await p.locator('.racks-toolbar').boundingBox();
   assert.ok(box&&box.y<=0.5,`toolbar stays at the top (${box&&box.y})`);
   await p.close();
   for(const [w,h] of [[390,844],[375,812]]){
    const m=await open(operator,{width:w,height:h});
    await noOverflow(m,`overview ${w}`);
    const tb=await m.locator('.racks-toolbar').boundingBox(),sb=await m.locator('.racks-search').boundingBox();
    assert.ok(tb.height<=104&&sb.width>=w-40,`phone toolbar ${tb.height}px high, search ${sb.width}px wide`);
    assert.ok((await m.locator('.rack-attention-row').boundingBox()).height<=44,'one sideways row of attention chips');
    await m.locator('#cooling-panel').waitFor();
    assert.equal(await m.locator('#cooling-panel li').count(),0,'the cooling panel starts folded to its header on a phone');
    assert.equal(await m.locator('[data-rack-id][data-collapsed]').count(),9,'phones start with collapsed cards');
    assert.match(await card(m,'Rack-07').locator('.rack-attention').innerText(),/No reading from PDU 07/);
    if(w===375)await shot(m,'op-grid-375');
    await m.getByRole('button',{name:'Expand all'}).click();
    await noOverflow(m,`overview expanded ${w}`);
    if(w===375){await card(m,'Rack-01').scrollIntoViewIfNeeded();await shot(m,'op-grid-375-expanded');}
    await setEdit(m,true);await noOverflow(m,`overview Edit ${w}`);
    await openPanel(m);
    await noOverflow(m,`cooling panel ${w}`);
    await m.locator('#cooling-panel li[data-unit-id="ch4c"] button').click();
    await m.locator('[role="dialog"][data-dialog="cooling"]').waitFor();await noOverflow(m,`cooling dialog ${w}`);
    await m.keyboard.press('Escape');await setEdit(m,false);
    await m.goto(origin+'/?tab=racks&rack=Rack-04');await m.locator('#rack-detail-title').waitFor();await settled(m);
    assert.equal(await m.locator('.racks-segment button[aria-pressed="true"]').innerText(),'List','phones open the detail on the List');
    await noOverflow(m,`detail list ${w}`);
    if(w===390)await shot(m,'detail-rack04-phone-list');
    await m.getByRole('button',{name:'Diagram',exact:true}).click();await card(m,'Rack-04').waitFor();
    await noOverflow(m,`detail diagram ${w}`);
    if(w===390)await shot(m,'detail-rack04-phone-diagram');
    await m.getByRole('button',{name:'List',exact:true}).click();
    await m.locator('.detail-item[data-server="OPT41"] [role="switch"]').click();
    await m.locator('[role="alertdialog"]').waitFor();await noOverflow(m,`power dialog ${w}`);
    await m.getByRole('button',{name:'Cancel'}).click();
    await m.close();
   }
   passed.push('1 layout: 9 racks, "N OPTs" first, tiles one height + one attention row, 9 rack chips whole, a card on the first screen, four floors (no extra empty shelves), sticky toolbar, phone toolbar <=104 px with a full-width search, panel folded on phones, no page scroll at 1440/390/375 (grid, Edit, panel, dialogs, detail)');
  }

  // ── 2. states ──
  if(run(2)){
   const p=await open(operator);
   const r7=card(p,'Rack-07');
   assert.equal(await r7.getAttribute('data-status'),'offline');
   const states=await r7.locator('.server-cell').evaluateAll(els=>els.map(e=>[e.dataset.state,e.querySelector('.server-state').textContent]));
   assert.ok(states.length===4&&states.every(([s,w])=>s==='unreachable'&&w==='No reading'),JSON.stringify(states));
   for(const t of await r7.locator('.power-toggle').evaluateAll(els=>els.map(e=>[e.getAttribute('aria-disabled'),e.title])))
    {assert.equal(t[0],'true');assert.match(t[1],/unreachable/);}
   await r7.scrollIntoViewIfNeeded();await r7.screenshot({path:path.join(SHOTS,'rack07-offline.png')});
   // maintenance: pdu2 shut down through the API (fixture password), restored in finally
   const shut=await admin.c.request.post(origin+'/api/pdus/pdu2/maintenance/shutdown',{data:{password:PASSWORD,reason:'racks-ui QA'},headers:H(admin)});
   assert.equal(shut.status(),200,await shut.text());
   try{
    await p.reload();await settled(p);
    const r2=card(p,'Rack-02');
    await p.waitForFunction(()=>document.querySelector('[data-rack-id="Rack-02"]')?.hasAttribute('data-maintenance'));
    assert.ok(await r2.locator('.server-cell[data-maintenance] .maint-badge').count()>=4,'rows show Maintenance');
    const on=r2.getByRole('switch',{name:'Power OPT21'});
    await p.waitForFunction(()=>document.querySelector('[data-server="OPT21"]')?.dataset.state==='off');
    assert.equal(await on.getAttribute('aria-disabled'),'true','On is blocked');
    assert.equal(await on.getAttribute('data-blocked'),'maintenance');
    await r2.scrollIntoViewIfNeeded();await r2.screenshot({path:path.join(SHOTS,'rack02-maintenance.png')});
   }finally{
    const back=await admin.c.request.post(origin+'/api/pdus/pdu2/maintenance/restore',{data:{password:PASSWORD},headers:H(admin)});
    assert.equal(back.status(),200,await back.text());
   }
   await p.close();
   // loading: PDU readings held back 3 s; the summary never says 0/28
   const l=await operator.c.newPage();l.on('pageerror',e=>errors.push(e.message));
   await l.route('**/api/pdus/*/status',async r=>{await sleep(3000);await r.continue().catch(()=>{});});
   await l.goto(origin+'/?tab=racks');
   await l.locator('.server-cell[data-state="loading"]').first().waitFor();
   assert.match(await l.locator('.rack-kpis').innerText(),/Reading PDUs…/);
   assert.equal(await l.locator('.rack-kpis').getAttribute('aria-busy'),'true');
   assert.equal(await l.locator('.racks-filter').getAttribute('aria-busy'),'true');
   assert.ok(await l.locator('.racks-jump .racks-chip[data-status="loading"]').count()>0,'rack chips show loading');
   assert.doesNotMatch(await l.locator('.racks-toolbar').innerText(),/\b0\/4\b|Off\s+0|Maintenance\s+0/,'no 0/4 and no zero counts while loading');
   await shot(l,'loading');
   const seen=new Set();
   for(let i=0;i<20&&await l.locator('.server-cell[data-state="loading"]').count();i++){seen.add(await l.locator('.rack-kpi[data-kpi="servers"] strong').innerText());await sleep(150);}
   assert.ok(![...seen].some(t=>/^0\/\d+$/.test(t)),`never 0/N while loading (${[...seen].join(', ')})`);
   await l.close();
   // a failed layout load: a banner per store with Retry; nothing can be added on top of a failed cooling load
   const e=await operator.c.newPage();e.on('pageerror',x=>errors.push(x.message));
   const fail=r=>r.fulfill({status:500,contentType:'application/json',body:'{"detail":"fixture failure"}'});
   await e.route(/\/api\/chillers$/,fail);await e.route(/\/api\/rack-items$/,fail);
   await e.goto(origin+'/?tab=racks');
   await e.locator('.racks-banner[data-store="items"]').waitFor();await e.locator('.racks-banner[data-store="cooling"]').waitFor();
   assert.equal(await e.locator('.racks-banner[role="alert"]').count(),2);
   assert.match(await e.locator('.racks-banner[data-store="items"]').innerText(),/Equipment could not load \(HTTP 500\)/);
   await setEdit(e,true);
   await openPanel(e);
   assert.match(await e.locator('#cooling-panel').innerText(),/Cooling units could not load/);
   assert.equal(await e.getByRole('button',{name:/Add cooling unit/}).count(),0,'no Add on a failed load');
   await shot(e,'load-error-banners');
   await e.unroute(/\/api\/chillers$/);await e.unroute(/\/api\/rack-items$/);
   await e.locator('.racks-banner[data-store="cooling"]').getByRole('button',{name:'Retry'}).click();
   await e.waitForFunction(()=>!document.querySelector('.racks-banner'));
   await setEdit(e,false);await e.close();
   passed.push('2 states: Rack-07 offline (No reading, switch blocked "unreachable"), Rack-02 maintenance (badge, On blocked), loading (Reading PDUs…, never 0/N, toolbar counts "…", chips loading), load errors (2 banners, Retry clears, no Add)');
  }

  // ── 3. search and filter ──
  if(run(3)){
   const p=await open(operator);
   const search=p.getByRole('searchbox',{name:/Find server/});
   await search.fill('OPT43');
   await p.waitForFunction(()=>document.querySelectorAll('.racks-grid > [data-rack-id]').length===1);
   assert.deepEqual(await visibleRacks(p),['Rack-04']);
   assert.equal(await p.locator('.server-cell[data-server="OPT43"][data-match]').count(),1);
   assert.equal(await p.locator('.racks-count').innerText(),'1 match in 1 rack');
   await shot(p,'search-opt43');
   await search.press('Enter');
   const found=p.locator('[data-window="server"]');
   await found.locator('h2.lab-window-name',{hasText:'OPT43'}).waitFor();
   assert.equal(new URL(p.url()).searchParams.get('srv'),'opt43','Enter on the one server match opens its window');
   await p.keyboard.press('Escape');await found.waitFor({state:'detached'});
   await search.focus();await search.press('Escape');
   await p.waitForFunction(()=>document.querySelectorAll('.racks-grid > [data-rack-id]').length===9);
   await search.fill('Switch 04');
   await p.locator('.equipment-cell:has(.equipment-name[title="Switch 04"])[data-match]').waitFor();
   await search.fill('צ׳ילר');
   await p.locator('#cooling-panel li[data-unit-id="ch-free"][data-match]').waitFor();
   await search.fill('Chiller-3');
   await p.locator('#cooling-panel li[data-unit-id="ch4c"][data-match]').waitFor();
   assert.equal(await p.locator('#cooling-panel li[data-unit-id]').count(),1,'the panel lists only the units the search matches');
   await search.fill('zzzz');
   await p.locator('.racks-empty').waitFor();
   assert.equal(await p.locator('#cooling-panel').count(),0,'no cooling panel when no cooling unit matches');
   await search.fill('');
   await p.locator('.racks-filter').getByRole('button',{name:/^No reading/}).click();
   await p.waitForFunction(()=>document.querySelectorAll('.racks-grid > [data-rack-id]').length===1);
   assert.deepEqual(await visibleRacks(p),['Rack-07']);
   await shot(p,'filter-noreading');
   await p.locator('.racks-filter').getByRole('button',{name:/^All/}).click();
   await setEdit(p,true);
   for(const v of await p.locator('.racks-filter button').evaluateAll(els=>els.map(e=>e.getAttribute('aria-disabled'))))assert.equal(v,'true');
   await setEdit(p,false);await p.close();
   passed.push('3 search/filter: OPT43 (1 rack, match, Enter opens its window, Escape), Switch 04, Hebrew cooling name in the panel, the panel lists only matches (Chiller-3) and hides for none (zzzz), No reading -> Rack-07, filters off in Edit');
  }

  // ── 4. power with Edit off ──
  if(run(4)){
   const v=await open(viewer);
   assert.equal(await v.locator('.power-toggle').count(),0,'Viewer: no power control');
   await shot(v,'viewer-grid-1440');
   // the Viewer's server window lists the feeds (read only)
   await v.locator('button.server-open[aria-label="View OPT11"]').click();
   const vd=v.locator('[data-window="server"]');await vd.locator('h2.lab-window-name',{hasText:'OPT11'}).waitFor();
   await vd.locator('li.srv-feed[data-feed="pdu1:1"]').waitFor();
   assert.match(await vd.locator('li.srv-feed[data-feed="pdu1:1"]').innerText(),/OPT11 · PDU 01 · outlet 1 · On/);
   assert.equal(await vd.locator('.srv-feed-btn').count(),0,'Viewer: no power buttons');
   assert.match(await vd.innerText(),/Viewer · read only/);
   assert.doesNotMatch(await vd.innerText(),/No PDU outlet carries/);
   await shot(v,'viewer-server-details');
   await v.keyboard.press('Escape');await vd.waitFor({state:'detached'});
   await v.setViewportSize({width:375,height:812});await v.getByRole('button',{name:'Expand all'}).click();await card(v,'Rack-01').scrollIntoViewIfNeeded();
   assert.equal(await v.locator('.power-toggle').count(),0);await shot(v,'viewer-grid-375');await v.close();
   const p=await open(operator);
   const posts=[];p.on('request',r=>{if(r.method()==='POST'&&/\/api\/pdus\/[^/]+\/outlets\/\d+\/power$/.test(r.url()))posts.push({url:r.url().slice(origin.length),body:r.postData()});});
   const sw=name=>p.getByRole('switch',{name:`Power ${name}`});
   const dialog=p.locator('[role="alertdialog"]');
   await doubleClickSwitch(p,posts,'1440');
   assert.equal(await sw('OPT12').getAttribute('aria-checked'),'true');
   await sw('OPT12').click();await dialog.waitFor();
   assert.equal(await dialog.locator('h2').innerText(),'Power off OPT12?');
   assert.match(await dialog.innerText(),/PDU 01 · outlet 2/);
   assert.equal(await p.evaluate(()=>document.activeElement?.textContent),'Cancel','Cancel has focus');
   await shot(p,'power-confirm-off');
   await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'detached'});
   await sleep(300);assert.equal(posts.length,0,'Cancel sends nothing');
   assert.equal(await p.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Power OPT12','focus back on the switch');
   try{
    await sw('OPT12').click();await dialog.waitFor();
    // a click before the dialog is armed does nothing; after ARM ms it switches
    await dialog.getByRole('button',{name:'Power off',exact:true}).click();await sleep(100);
    assert.equal(posts.length,0,'too early: nothing sent');assert.ok(await dialog.isVisible());
    await confirmPower(dialog,'Power off');await dialog.waitFor({state:'detached'});
    assert.deepEqual(posts,[{url:'/api/pdus/pdu1/outlets/2/power',body:'{"action":"off"}'}]);
    await p.waitForFunction(()=>document.querySelector('.server-cell[data-server="OPT12"]')?.dataset.state==='off');
    assert.equal(await p.locator('.server-cell[data-server="OPT12"] .server-state').innerText(),'OFF');
    await p.locator('.lab-toast',{hasText:'OPT12 is off (PDU 01 · outlet 2).'}).waitFor();
    await sw('OPT12').click();await dialog.waitFor();
    assert.equal(await dialog.locator('h2').innerText(),'Power on OPT12?','On asks too (confirm_power defaults to true)');
    await confirmPower(dialog,'Power on','dblclick');await dialog.waitFor({state:'detached'});
    await sleep(400);assert.equal(posts.length,2,'a double click switches once');
    await p.waitForFunction(()=>document.querySelector('.server-cell[data-server="OPT12"]')?.dataset.state==='on');
   }finally{await power('pdu1',2,'on');}
   // OPT14 is protected on the fixture (POWER_PROTECTED_OUTLETS=pdu1:4): the page learns it from GET /api/pdus/maintenance
   // and blocks Off before anything is sent
   const protectedFixture=(await(await admin.c.request.get(origin+'/api/pdus/maintenance')).json());
   assert.equal(protectedFixture.protection,'ok','start the fixture with POWER_PROTECTED_OUTLETS=pdu1:4');
   assert.deepEqual(protectedFixture.protected,{pdu1:[4]});
   assert.equal(await sw('OPT14').getAttribute('aria-disabled'),'true');assert.match(await sw('OPT14').getAttribute('title'),/protected/);
   posts.length=0;await sw('OPT14').click({force:true});await sleep(300);
   assert.equal(await dialog.count(),0,'a blocked switch opens nothing');assert.equal(posts.length,0);
   // a server on two PDUs (PSU1/PSU2): one group, whole server by default, "Only this feed" switches one outlet
   const l1=await labels('pdu1'),l2=await labels('pdu2');
   try{
    await setLabels('pdu1',{...l1,'3':'OPT99 (PSU1)'});await setLabels('pdu2',{...l2,'3':'OPT99 (PSU2)'});
    await p.reload();await settled(p);
    posts.length=0;
    await sw('OPT99 (PSU1)').click();await dialog.waitFor();
    assert.equal(await dialog.locator('h2').innerText(),'Power off OPT99?','the title names the server, not the feed');
    assert.equal((await dialog.locator('.power-feeds .power-feed').count()),2,'two feeds listed');
    assert.equal(await dialog.getByRole('radio',{name:/Whole server \(2 feeds\)/}).isChecked(),true);
    await shot(p,'power-two-feeds');
    await confirmPower(dialog,'Power off');await dialog.waitFor({state:'detached'});
    assert.equal(posts.length,2,'whole server: 2 outlets');
    await p.waitForFunction(()=>['OPT99 (PSU1)','OPT99 (PSU2)'].every(n=>document.querySelector(`.server-cell[data-server="${n}"]`)?.dataset.state==='off'));
    posts.length=0;
    await sw('OPT99 (PSU1)').click();await dialog.waitFor();
    await dialog.getByRole('radio',{name:/Only this feed/}).check();
    assert.match(await dialog.innerText(),/Only this feed is switched on; PDU 02 outlet 3 stays off\./);
    assert.doesNotMatch(await dialog.innerText(),/stays powered by/,'a feed that is off powers nothing');
    await confirmPower(dialog,'Power on');await dialog.waitFor({state:'detached'});
    assert.deepEqual(posts.map(x=>x.url),['/api/pdus/pdu1/outlets/3/power'],'only this feed');
    await p.locator('.server-cell[data-server="OPT99 (PSU1)"] .power-toggle[data-power-state="partial"]').waitFor();
    // mixed (PSU1 on, PSU2 off), only the feed that is on: the dialog says it is the server's last power
    await p.locator('.server-cell[data-server="OPT99 (PSU1)"] .power-toggle').click();await dialog.waitFor();
    assert.equal(await dialog.locator('h2').innerText(),'Power OPT99');
    await dialog.getByRole('radio',{name:/Only this feed/}).check();
    assert.match(await dialog.innerText(),/This is the last powered feed — OPT99 loses power\./);
    assert.equal(await dialog.getByRole('button',{name:'Power off this feed',exact:true}).count(),1);
    assert.equal(await dialog.getByRole('button',{name:'Power on this feed',exact:true}).getAttribute('aria-disabled'),'true');
    assert.equal(await dialog.locator('.power-noop').innerText(),'OPT99 (PSU1) is already on');
    assert.equal(await dialog.locator('[role="alert"]').count(),0,'"already on" is not an error');
    await shot(p,'power-mixed-only-this-feed');
    await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'detached'});
    assert.equal(posts.length,1);
    // feed-only requests from the server window: named as a feed, with what keeps the server running
    await p.locator('button.server-open[aria-label="View OPT99 (PSU2)"]').click();
    const det=p.locator('[data-window="server"]');await det.locator('h2.lab-window-name',{hasText:'OPT99'}).waitFor();
    await det.locator('li.srv-feed[data-feed="pdu2:3"]').getByRole('button',{name:'Power on feed OPT99 (PSU2)',exact:true}).click();await dialog.waitFor();
    assert.equal(await dialog.locator('h2').innerText(),'Power on feed OPT99 (PSU2) of OPT99?');
    await confirmPower(dialog,'Power on');await dialog.waitFor({state:'detached'});
    await p.waitForFunction(()=>document.querySelector('.server-cell[data-server="OPT99 (PSU2)"]')?.dataset.state==='on');
    await det.locator('li.srv-feed[data-feed="pdu1:3"]').getByRole('button',{name:'Power off feed OPT99 (PSU1)',exact:true}).click();await dialog.waitFor();
    assert.equal(await dialog.locator('h2').innerText(),'Power off feed OPT99 (PSU1) of OPT99?');
    assert.match(await dialog.innerText(),/OPT99 stays powered by PDU 02 outlet 3\./);
    assert.doesNotMatch(await dialog.innerText(),/loses power/,'the server keeps running on PSU2');
    await shot(p,'power-feed-only-from-details');
    await confirmPower(dialog,'Power off');await dialog.waitFor({state:'detached'});
    await p.locator('.lab-toast',{hasText:'OPT99 (PSU1) is off (PDU 01 · outlet 3); OPT99 is still powered by PDU 02 · outlet 3.'}).waitFor();
    await p.keyboard.press('Escape');await det.waitFor({state:'detached'});
   }finally{
    await setLabels('pdu1',l1);await setLabels('pdu2',l2);await power('pdu1',3,'on');await power('pdu2',3,'on');
   }
   await p.reload();await settled(p);
   // Edit mode: no row switch; a click opens the server window at once, whose Power asks in-app; an offline PDU is
   // named as the reason on its feed
   posts.length=0;
   await setEdit(p,true);
   assert.equal(await p.locator('.server-cell .power-toggle').count(),0,'no row switch in Edit mode');
   await p.locator('button.server-open[aria-label="View OPT12"]').click();
   const panel=p.locator('[data-window="server"]');await panel.locator('h2.lab-window-name',{hasText:'OPT12'}).waitFor();
   await panel.getByRole('button',{name:'Power ▾'}).click();
   await panel.getByRole('menuitem',{name:'Power off…'}).click();
   await dialog.waitFor();assert.equal(await dialog.locator('h2').innerText(),'Power off OPT12?');
   assert.match(await dialog.innerText(),/The server loses power immediately/);
   await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'detached'});
   assert.ok(await panel.isVisible(),'Escape/Cancel of the confirmation leaves the window open');
   await p.keyboard.press('Escape');await panel.waitFor({state:'detached'});
   await p.locator('button.server-open[aria-label="View OPT71"]').click();
   await panel.locator('li.srv-feed[data-feed="pdu7:1"] .srv-feed-note').first().waitFor();
   assert.match(await panel.locator('li.srv-feed[data-feed="pdu7:1"]').innerText(),/unreachable|No reading|did not answer/i,'the unreachable PDU is named on its feed');
   await p.keyboard.press('Escape');await panel.waitFor({state:'detached'});
   await setEdit(p,false);
   assert.equal(posts.length,0);
   await p.close();
   // a double click on a switch on phones (the first card's switches, scrolled under the full-width Power off button)
   for(const [w,h] of [[390,844],[375,812]]){
    const m=await open(operator,{width:w,height:h});
    const mp=[];m.on('request',r=>{if(r.method()==='POST'&&/\/api\/pdus\/[^/]+\/outlets\/\d+\/power$/.test(r.url()))mp.push(r.url());});
    await m.getByRole('button',{name:'Expand all'}).click();
    await doubleClickSwitch(m,mp,String(w));
    await m.close();
   }
   // confirm_power=false (the Power page's "Ask before Power off and Power cycle") never skips this confirmation
   const me=await(await operator.c.request.get(origin+'/api/me')).json();
   const setPrefs=async v=>{const r=await operator.c.request.put(origin+'/api/me/preferences',{data:v,headers:H(operator)});assert.equal(r.status(),200,await r.text());};
   await setPrefs({...me.preferences,confirm_power:false});
   try{
    assert.equal(await power('pdu1',2,'off'),200);
    const q=await open(operator);
    const qp=[];q.on('request',r=>{if(r.method()==='POST'&&/\/outlets\/\d+\/power$/.test(r.url()))qp.push(r.url());});
    await q.waitForFunction(()=>document.querySelector('.server-cell[data-server="OPT12"]')?.dataset.state==='off');
    await q.getByRole('switch',{name:'Power OPT12'}).click();
    const d2=q.locator('[role="alertdialog"]');await d2.waitFor();
    assert.equal(await d2.locator('h2').innerText(),'Power on OPT12?');
    await sleep(500);assert.equal(qp.length,0,'nothing switched without the confirmation');
    await d2.getByRole('button',{name:'Cancel'}).click();await q.close();
   }finally{await setPrefs(me.preferences);await power('pdu1',2,'on');}
   passed.push('4 power: Viewer none (details list the feeds read only); double click on a switch sends 0 and keeps the dialog open at 1440/390/375; OPT12 Off asks (Cancel focused, sends 0), an early click does nothing, Off = 1 POST {"action":"off"} -> OFF, On asks, dblclick = 1 POST; protected OPT14 blocked up front (protection "ok", pdu1:[4]); PSU1/PSU2: title OPT99, whole = 2 POSTs, only this feed = 1 ("stays off"), mixed only-this-feed = "last powered feed" + "Power off this feed", window feed-only titles and "still powered by" toast; Edit mode opens the window, whose Power ▾ uses the same dialog; OPT71\'s feed says why it is blocked; confirm_power=false still asks');
  }

  // ── 5. cooling units (admin) ──
  if(run(5)){
   const p=await open(admin);
   const puts=[];p.on('request',r=>{if(r.method()==='PUT'&&r.url().endsWith('/api/chillers'))puts.push(r.postData());});
   const r4=card(p,'Rack-04');
   assert.equal(await r4.locator('[data-u-slot="3"] .cooling-chip').count(),2,'two units on floor 3 are both drawn');
   // outside Edit mode the strip offers Place… (it turns Edit on)
   assert.match(await r4.locator('.cooling-strip .cooling-chip[data-unit-id="ch4c"]').innerText(),/Chiller-3\s*Place…/);
   const panel=p.locator('#cooling-panel');
   await panel.waitFor();   // opens by itself: a unit needs a rack
   assert.match(await panel.locator('[data-group="needs-rack"]').innerText(),/צ׳ילר נייד[\s\S]*No rack/);
   assert.match(await panel.locator('li[data-unit-id="ch-lost"]').innerText(),/Rack-99 \(not found\)/);
   // first the units that need a place (no rack, rack not found, not on a floor); the rest after "Show all"
   assert.deepEqual((await panel.locator('li[data-unit-id]').evaluateAll(els=>els.map(e=>e.dataset.unitId))).sort(),['ch-free','ch-lost','ch4c'].sort());
   assert.match(await panel.locator('.cooling-on-shelf').innerText(),/Rack-04 · 2/);
   await shot(p,'cooling-panel');
   await panel.getByRole('button',{name:`Show all ${UNITS} units`}).click();
   assert.equal(await panel.locator('li[data-unit-id]').count(),UNITS,'every unit is listed after Show all');
   await panel.getByRole('button',{name:'Show only units that need a place'}).click();
   // view mode: a read-only dialog whose Move… turns Edit on and opens the unit to be edited; nothing is saved
   await r4.locator('[data-u-slot="3"] .cooling-chip[data-unit-id="ch4"]').click();
   const dlg=p.locator('[role="dialog"][data-dialog="cooling"]');
   await dlg.waitFor();assert.match(await dlg.innerText(),/This turns on Edit mode/);
   await shot(p,'cooling-dialog-view');
   await dlg.getByRole('button',{name:'Move…'}).click();
   await p.waitForFunction(()=>document.activeElement?.id==='cooling-rack');
   assert.equal(await editToggle(p).getAttribute('aria-pressed'),'true','Move… turned Edit on');
   await p.keyboard.press('Escape');await dlg.waitFor({state:'detached'});
   await setEdit(p,false);
   assert.equal(puts.length,0);
   // keyboard only, Edit mode: Chiller-3 to Rack-05 floor 2
   await setEdit(p,true);
   const chip=r4.locator('.cooling-strip .cooling-chip[data-unit-id="ch4c"]');
   await chip.focus();await p.keyboard.press('Enter');
   await dlg.waitFor();
   assert.equal(await p.evaluate(()=>document.activeElement?.id),'cooling-rack','the Rack select has focus');
   for(let i=0;i<12&&await p.evaluate(()=>document.activeElement.value)!=='Rack-05';i++)await p.keyboard.press('ArrowDown');
   assert.equal(await p.evaluate(()=>document.activeElement.value),'Rack-05');
   await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement?.id),'cooling-floor');
   // the rack's floors only (1-4, as its card numbers them), not shelves 1-42
   assert.equal(await dlg.locator('label[for="cooling-floor"]').innerText(),'Floor');
   assert.deepEqual(await dlg.locator('#cooling-floor option').evaluateAll(o=>o.map(e=>[e.value,e.textContent.split(' · ')[0]])),
    [['','Not on a floor (rack level)'],['1','Floor 1'],['2','Floor 2'],['3','Floor 3'],['4','Floor 4']]);
   for(let i=0;i<4&&await p.evaluate(()=>document.activeElement.value)!=='2';i++)await p.keyboard.press('ArrowDown');
   assert.match(await p.evaluate(()=>document.activeElement.selectedOptions[0].textContent),/^Floor 2 · /);
   await shot(p,'cooling-dialog-edit');
   await p.keyboard.press('Tab');assert.equal(await p.evaluate(()=>document.activeElement?.textContent),'Save');
   await p.keyboard.press('Enter');await dlg.waitFor({state:'detached'});
   assert.equal(puts.length,1,'exactly one save');
   await expectUnit('ch4c',{rack:'Rack-05',u:2});
   const moved=p.locator('[data-rack-id="Rack-05"] [data-u-slot="2"] [data-unit-id="ch4c"]');
   await moved.waitFor();
   await p.waitForFunction(()=>document.activeElement?.matches('[data-rack-id="Rack-05"] [data-u-slot="2"] [data-unit-id="ch4c"]'));
   assert.match(await p.locator('.toast').innerText(),/Chiller-3 moved to Rack-05 · Floor 2/);
   await shot(p,'toast-undo');
   await p.locator('.toast').getByRole('button',{name:'Undo'}).click();
   await p.waitForFunction(()=>/is back at Rack-04 · not on a floor/.test(document.querySelector('.toast')?.textContent||''));
   await expectUnit('ch4c',{rack:'Rack-04',u:null});
   assert.equal(await unitCount(),UNITS);
   // Take off floor keeps the rack; "Undo last change" in the panel puts it back
   await r4.locator('[data-u-slot="3"] .cooling-chip[data-unit-id="ch4"]').click();await dlg.waitFor();
   assert.match(await dlg.locator('#cooling-offshelf-hint').innerText(),/Take off floor keeps it in Rack-04, not on a floor\./);
   await dlg.getByRole('button',{name:'Take off floor'}).click();await dlg.waitFor({state:'detached'});
   await expectUnit('ch4',{rack:'Rack-04',u:null});
   await r4.locator('.cooling-strip [data-unit-id="ch4"]').waitFor();
   await panel.getByRole('button',{name:'Undo last change'}).click();
   await r4.locator('[data-u-slot="3"] [data-unit-id="ch4"]').waitFor();
   await expectUnit('ch4',{rack:'Rack-04',u:3});
   assert.equal(await unitCount(),UNITS);
   // the Hebrew unit to Rack-02 floor 2: it is drawn on that floor and its name reads right to left
   await panel.locator('li[data-unit-id="ch-free"] button').click();await dlg.waitFor();
   await dlg.locator('#cooling-rack').selectOption('Rack-02');await dlg.locator('#cooling-floor').selectOption('2');
   await dlg.getByRole('button',{name:'Save'}).click();await dlg.waitFor({state:'detached'});
   await expectUnit('ch-free',{rack:'Rack-02',u:2});
   await setEdit(p,false);
   const heb=card(p,'Rack-02').locator('[data-u-slot="2"] .cooling-chip[data-unit-id="ch-free"] .cooling-name');
   await shown(heb);
   assert.equal(await heb.getAttribute('dir'),'auto');
   assert.equal(await heb.evaluate(e=>getComputedStyle(e).direction),'rtl');
   // old data: saved on U6 (above floor 4) by another client. The card lists it under "Other" (no empty shelves around
   // it); the dialog says the saved floor is invalid and keeps U6 until a floor is chosen (nothing moves by itself)
   assert.equal((await putChillers(d=>{d.units.find(u=>u.id==='ch-free').u=6;return d;})).status(),200);
   await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await card(p,'Rack-02').locator('[data-u-slot="6"] .cooling-chip[data-unit-id="ch-free"]').waitFor({timeout:20000});
   assert.equal(await card(p,'Rack-02').locator('.shelf-row[data-u-slot="6"][data-cooling-only]').count(),1,'U6 is shown, not hidden');
   assert.equal(await card(p,'Rack-02').locator('.floors-other').innerText(),'Other · not on floors 1–4');
   assert.equal(await card(p,'Rack-02').locator('.shelf-gap, [data-u-slot="5"], [data-u-slot="7"], [data-u-slot="8"]').count(),0);
   await setEdit(p,true);
   await card(p,'Rack-02').locator('[data-unit-id="ch-free"]').click();await dlg.waitFor();
   assert.match(await dlg.locator('#cooling-floor-hint').innerText(),/^Saved floor is invalid \(6\); choose a floor or leave it off the floors\./);
   assert.equal(await dlg.locator('#cooling-floor').inputValue(),'6','the saved U6 stays selected');
   assert.deepEqual(await dlg.locator('#cooling-floor option').evaluateAll(o=>o.map(e=>e.value)),['','1','2','3','4','6']);
   assert.equal(await dlg.getByRole('button',{name:'Save'}).isDisabled(),true,'nothing to save until something changes');
   await shot(p,'cooling-dialog-invalid-floor');
   // another rack and back: the saved U6 is selected again (nothing to save)
   await dlg.locator('#cooling-rack').selectOption('Rack-03');
   assert.equal(await dlg.locator('#cooling-floor').inputValue(),'','another rack starts off its floors');
   await dlg.locator('#cooling-rack').selectOption('Rack-02');
   assert.equal(await dlg.locator('#cooling-floor').inputValue(),'6','back on Rack-02 the saved U6 is selected again');
   assert.equal(await dlg.getByRole('button',{name:'Save'}).isDisabled(),true,'back where it was: nothing to save');
   // a stale undo changes nothing
   await dlg.locator('#cooling-floor').selectOption('');await dlg.getByRole('button',{name:'Save'}).click();await dlg.waitFor({state:'detached'});
   await putChillers(d=>{d.units.find(u=>u.id==='ch-free').u=7;return d;});
   await p.locator('.toast').getByRole('button',{name:'Undo'}).click();
   await p.waitForFunction(()=>/changed in another session/.test(document.querySelector('.toast')?.textContent||''));
   await expectUnit('ch-free',{rack:'Rack-02',u:7},'the other session\'s change is kept');
   assert.equal(await unitCount(),UNITS);
   // add: a new unit (never deleted afterwards; it stays in the fixture with no rack)
   // change history (RU-BE): shown when the server keeps one
   const hist=await admin.c.request.get(origin+'/api/chillers/history');
   if(hist.status()===200){
    await panel.locator('summary',{hasText:'Change history'}).click();
    const newest=panel.locator('.cooling-history-list > li').first();await newest.waitFor();
    const rev=await newest.getAttribute('data-revision');
    // each version says what the save after it changed; the newest is "Before the last change"
    assert.match(await newest.innerText(),/Before the last change[\s\S]*צ׳ילר נייד: Rack-02 · not on a floor → Rack-02 · U7/);
    assert.match(await panel.locator('.cooling-history summary').innerText(),/Change history \(\d+ versions?\)/);
    await shot(p,'cooling-history');
    // the newest version is the document before the other session's change (Hebrew unit not on a floor)
    await newest.getByRole('button',{name:'Restore…'}).click();
    await newest.getByRole('button',{name:`Restore #${rev}`}).click();
    await p.waitForFunction(r=>document.querySelector('.toast')?.textContent.includes(`restored to version #${r}`),rev);
    await expectUnit('ch-free',{rack:'Rack-02',u:null},'restored version');
    assert.equal(await unitCount(),UNITS);
    passed.push(`5b cooling history: version #${rev} restored through the panel (If-Match), no unit lost`);
   }
   // old data: a rename keeps u 99 in a rack (not a U); u 5 with no rack has no floors, so no hint and no Take off
   const hebName=(await unitOf('ch-free')).name;
   assert.equal((await putChillers(d=>{Object.assign(d.units.find(u=>u.id==='ch-free'),{rack:'Rack-02',u:6});return d;})).status(),200);
   await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await card(p,'Rack-02').locator('[data-u-slot="6"] .cooling-chip[data-unit-id="ch-free"]').waitFor({timeout:20000});
   assert.equal((await putChillers(d=>{d.units.find(u=>u.id==='ch-free').u=99;return d;})).status(),200);
   await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await card(p,'Rack-02').locator('[data-u-slot="6"] .cooling-chip[data-unit-id="ch-free"]').waitFor({state:'detached',timeout:20000});
   await card(p,'Rack-02').locator('.cooling-chip[data-unit-id="ch-free"]').click();await dlg.waitFor();
   assert.match(await dlg.locator('#cooling-floor-hint').innerText(),/^Saved floor is invalid \(99\); choose a floor or leave it off the floors\. Until you do, the saved value is kept\./);
   assert.equal(await dlg.locator('#cooling-floor').inputValue(),'saved','the saved 99 stays selected');
   await dlg.locator('#cooling-name').fill('QA-Rename-99');await dlg.getByRole('button',{name:'Save'}).click();await dlg.waitFor({state:'detached'});
   await expectUnit('ch-free',{rack:'Rack-02',u:99},'a rename keeps the saved 99');
   assert.match(await p.locator('.toast').innerText(),/QA-Rename-99 renamed; it stays in Rack-02 · not on a floor\./);
   assert.equal((await unitOf('ch-free')).name,'QA-Rename-99');
   assert.equal((await putChillers(d=>{Object.assign(d.units.find(u=>u.id==='ch-free'),{rack:null,u:5});return d;})).status(),200);
   await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
   await card(p,'Rack-02').locator('[data-unit-id="ch-free"]').waitFor({state:'detached',timeout:20000});
   await panel.locator('li[data-unit-id="ch-free"] button').click();await dlg.waitFor();
   assert.equal(await dlg.locator('#cooling-rack').inputValue(),'');
   assert.equal(await dlg.locator('#cooling-floor-hint').count(),0,'no rack, no floors: no invalid-floor hint');
   assert.equal(await dlg.getByRole('button',{name:/^Take off/}).count(),0,'no rack: nothing to take off');
   assert.equal(await dlg.locator('#cooling-offshelf-hint').count(),0);
   await shot(p,'cooling-dialog-no-rack-u5');
   await dlg.locator('#cooling-name').fill(hebName);await dlg.getByRole('button',{name:'Save'}).click();await dlg.waitFor({state:'detached'});
   await expectUnit('ch-free',{rack:null,u:null},'a unit with no rack has no u (updateChiller, as before)');
   assert.equal((await unitOf('ch-free')).name,hebName);
   assert.equal((await putChillers(d=>{Object.assign(d.units.find(u=>u.id==='ch-free'),{rack:'Rack-02',u:null});return d;})).status(),200);
   assert.equal(await unitCount(),UNITS);
   passed.push('5c cooling old data: Rack-02 -> Rack-03 -> Rack-02 brings the saved U6 back; a rename keeps u 99 in a rack; a unit with no rack (old u 5) gets no invalid-floor hint and no Take off');
   await setEdit(p,false);await p.close();
   passed.push('5 cooling: 2 units on floor 3, Chiller-3 "Place…" in the strip, panel (needs a rack, Rack-99 not found, not on a floor first; Show all lists every unit), view dialog Move… turns Edit on (Rack focused, nothing saved), dialog offers Floor 1-4 only, keyboard move to Rack-05 floor 2 (1 PUT, focus on the chip), Undo, Take off floor + Undo last change, Hebrew unit on floor 2 rtl, old U6 under "Other" with the invalid-floor hint (kept until changed), stale undo refused, unit count unchanged');
  }

  // ── 6. keyboard and focus ──
  if(run(6)){
   const p=await open(operator);
   const search=p.getByRole('searchbox',{name:/Find server/});
   await search.focus();
   const order=[];
   for(let i=0;i<40;i++){await p.keyboard.press('Tab');const k=await p.evaluate(()=>{const a=document.activeElement;return a.closest('.racks-filter')?'filter':a.closest('.racks-jump')?'jump':a.matches('.rack-card-name')?'card':'other';});if(order[order.length-1]!==k)order.push(k);if(k==='card')break;}
   assert.ok(order.indexOf('filter')>=0&&order.indexOf('filter')<order.indexOf('jump')&&order.indexOf('jump')<order.indexOf('card'),order.join(' > '));
   await card(p,'Rack-04').locator('.rack-card-name').click();
   await p.waitForFunction(()=>document.activeElement?.id==='rack-detail-title');
   assert.match(p.url(),/[?&]tab=racks(&|$)/);assert.match(p.url(),/[?&]rack=Rack-04(&|$)/);
   await p.goBack();
   await p.waitForFunction(()=>document.activeElement?.matches('[data-rack-id="Rack-04"] .rack-card-name'));
   assert.doesNotMatch(p.url(),/rack=/,'Back closed the rack');
   await setEdit(p,true);
   await card(p,'Rack-04').locator('.rack-card-name').click();await p.locator('#rack-detail-title').waitFor();
   await p.goBack();await card(p,'Rack-04').waitFor();
   assert.equal(await editToggle(p).getAttribute('aria-pressed'),'true','Back between a rack and all racks stays in Edit mode');
   await setEdit(p,false);
   await card(p,'Rack-04').locator('.rack-card-name').click();
   await p.waitForFunction(()=>document.activeElement?.id==='rack-detail-title');
   const tb=await p.evaluate(()=>scrollY);assert.ok(tb<=120,`the detail starts at the top (${tb})`);
   await shot(p,'detail-rack04-1440');
   await noOverflow(p,'detail 1440');
   await p.getByRole('button',{name:'All racks'}).click();
   await p.waitForFunction(()=>document.activeElement?.matches('[data-rack-id="Rack-04"] .rack-card-name'));
   const inView=await card(p,'Rack-04').evaluate(e=>{const b=e.getBoundingClientRect();return b.top<innerHeight&&b.bottom>0;});assert.ok(inView,'the card is in view');
   // the window and its dialogs keep focus inside and give it back
   await p.locator('button.server-open[aria-label="View OPT41"]').click();
   const details=p.locator('[data-window="server"]');await details.locator('h2.lab-window-name',{hasText:'OPT41'}).waitFor();
   await shot(p,'server-window');
   for(let i=0;i<20;i++){await p.keyboard.press('Tab');assert.ok(await details.evaluate(d=>d.contains(document.activeElement)),'Tab stays in the window');}
   await details.getByRole('button',{name:'Power off feed OPT41',exact:true}).click();
   const confirm=p.locator('[role="alertdialog"]');await confirm.waitFor();
   for(let i=0;i<20;i++){await p.keyboard.press('Tab');assert.ok(await confirm.evaluate(d=>d.contains(document.activeElement)),'Tab stays in the confirmation');}
   await p.keyboard.press('Escape');await confirm.waitFor({state:'detached'});
   assert.ok(await details.isVisible(),'Escape closed only the confirmation');
   assert.equal(await p.evaluate(()=>document.activeElement?.getAttribute('aria-label')),'Power off feed OPT41','focus back on its opener');
   await p.keyboard.press('Escape');await details.waitFor({state:'detached'});
   await p.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='View OPT41',null,{timeout:5000});
   // Space opens an equipment cell: its unit window
   await p.locator('.equipment-cell:has(.equipment-name[title="Switch 04"])').focus();await p.keyboard.press(' ');
   const unitWin=p.locator('[data-window="unit"]');await unitWin.locator('h2.lab-window-name',{hasText:'Switch 04'}).waitFor();
   await p.keyboard.press('Escape');await unitWin.waitFor({state:'detached'});
   // an old link to a Racks unit (?item=<id>) opens its unit window; the address names the window instead
   await p.goto(origin+'/?tab=racks&item=ci-4');
   await unitWin.locator('h2.lab-window-name',{hasText:'Switch 04'}).waitFor({timeout:20000});
   assert.equal(new URL(p.url()).searchParams.get('open'),'unit:ci-4');assert.equal(new URL(p.url()).searchParams.has('item'),false);
   await p.close();
   passed.push('6 keyboard: search > filters > rack chips > card; rack opens at its heading with ?rack=Rack-04, browser Back closes it (and keeps Edit mode), "All racks" returns to its card; Tab trapped in the server window and the confirmation, Escape closes one at a time with focus returned; Space opens a unit\'s window; ?item=ci-4 opens that unit\'s window (open=unit:ci-4, item dropped)');
  }

  // ── 7. text size and contrast ──
  if(run(7)){
   const p=await open(operator);
   await openPanel(p);
   // Colours are read once no CSS transition runs: a switch whose first reading just arrived fades its track in from
   // transparent (state unknown -> on) for .15 s, and a colour read in that moment is not the colour on screen. A
   // contrast problem that is still there half a second later is real.
   const settled=()=>p.waitForFunction(()=>!document.getAnimations().some(a=>a instanceof CSSTransition&&a.playState==='running'),null,{timeout:5000}).catch(()=>{});
   const check=async label=>{
    let bad;for(let i=0;i<2&&(i===0||bad.length);i++){if(i)await sleep(500);await settled();bad=await p.evaluate(()=>{
     const lum=c=>{const [r,g,b]=c.map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4;});return 0.2126*r+0.7152*g+0.0722*b;};
     const rgb=s=>{const m=s.match(/rgba?\(([^)]+)\)/);if(!m)return null;const p=m[1].split(/[ ,/]+/).filter(Boolean).map(Number);return p.length>3&&p[3]===0?null:p.slice(0,3);};
     const bg=el=>{for(let e=el;e;e=e.parentElement){const c=rgb(getComputedStyle(e).backgroundColor);if(c)return c;}return [12,12,12];};
     const out=[];
     const roots=[...document.querySelectorAll('[data-rack-id], .racks-toolbar, .rack-kpis, .rack-attention-row, #cooling-panel, [role="dialog"], [role="alertdialog"]')];
     for(const root of roots){const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode())){
      const t=n.textContent.trim();if(!t)continue;const el=n.parentElement;
      if(el.closest('[aria-disabled="true"], :disabled, [hidden], .sr-only, option, select'))continue;
      const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;
      const cs=getComputedStyle(el);const size=parseFloat(cs.fontSize);const fg=rgb(cs.color);if(!fg)continue;
      const L1=lum(fg),L2=lum(bg(el));const ratio=(Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);
      const large=size>=24||(size>=18.66&&Number(cs.fontWeight)>=700);
      if(size<11)out.push(`${t.slice(0,30)}: ${size}px`);
      if(ratio<(large?3:4.5))out.push(`${t.slice(0,30)}: ${ratio.toFixed(2)}:1 (${cs.color} on ${bg(el)})`);
     }}
     return [...new Set(out)].slice(0,20);
    });}
    assert.deepEqual(bad,[],`${label}: text size/contrast`);
   };
   assert.ok(await p.locator('.shelf-row[data-auto] .shelf-index').count()>0,'auto shelf numbers are on the page');
   await check('overview');
   await p.locator('button.server-open[aria-label="View OPT41"]').click();await p.locator('[data-window="server"] h2.lab-window-name',{hasText:'OPT41'}).waitFor();
   await check('server window');
   await p.keyboard.press('Escape');await p.close();
   passed.push('7 contrast: every visible text in cards (auto shelf numbers included), toolbar, summary, attention row, cooling panel and dialogs is 11 px or more and 4.5:1 (3:1 large)');
  }

  // ── 8. right-to-left names ──
  if(run(8)){
   const l4=await labels('pdu4');
   try{
    await setLabels('pdu4',{...l4,'4':'שרת בדיקה 44'});
    const p=await open(operator);
    const name=p.locator('.server-cell[data-server="שרת בדיקה 44"] .server-name');
    await name.waitFor();
    assert.equal(await name.getAttribute('dir'),'auto');assert.equal(await name.evaluate(e=>getComputedStyle(e).direction),'rtl');
    await card(p,'Rack-04').locator('.rack-card-name').click();await p.locator('#rack-detail-title').waitFor();
    const cell=p.locator('tr[data-server="שרת בדיקה 44"] td:nth-child(2) .server-name');
    assert.equal(await cell.getAttribute('dir'),'auto');assert.equal(await cell.evaluate(e=>getComputedStyle(e).direction),'rtl');
    await p.close();
   }finally{await setLabels('pdu4',l4);}
   passed.push('8 rtl: a Hebrew server name reads right to left in the card and the detail table');
  }

  // ── 9. the assistant launcher never covers a server at the bottom ──
  if(run(9)){
   for(const [w,h] of [[1440,900],[375,812]]){
    const p=await open(operator,{width:w,height:h});
    if(w===375)await p.getByRole('button',{name:'Expand all'}).click();
    await p.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));await sleep(300);
    const hits=await p.evaluate(()=>{
     const launcher=[...document.querySelectorAll('button')].find(b=>getComputedStyle(b).position==='fixed'&&/z-\[45\]/.test(b.className));
     if(!launcher)return 'no launcher';
     const a=launcher.getBoundingClientRect();
     return [...document.querySelectorAll('button.server-open, .power-toggle')].filter(e=>{const b=e.getBoundingClientRect();return b.width&&!(b.right<=a.left||b.left>=a.right||b.bottom<=a.top||b.top>=a.bottom);}).map(e=>e.getAttribute('aria-label'));
    });
    assert.ok(hits==='no launcher'||hits.length===0,`${w}: launcher covers ${JSON.stringify(hits)}`);
    await p.close();
   }
   passed.push('9 the assistant launcher covers no server name or switch at the bottom (1440, 375)');
  }

  // ── 11. dragging in Edit mode: a cooling unit (pointer only) and an OPT onto another OPT of its rack: a swap (asked
  //       first; the outlet and KVM port stay with the floor, so each server takes the other's) ──
  if(run(11)){
   const p=await open(admin,{width:1440,height:1300});await setEdit(p,true);
   async function drag(from,to){
    await to.evaluate(e=>e.closest('[data-rack-id]').scrollIntoView({block:'center'}));await sleep(200);
    const a=await from.boundingBox();
    await p.mouse.move(a.x+a.width/2,a.y+a.height/2);await p.mouse.down();
    await p.mouse.move(a.x+a.width/2+12,a.y+a.height/2+12,{steps:4});
    const b=await to.boundingBox();await p.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:15});
    await sleep(200);await p.mouse.up();
   }
   await drag(card(p,'Rack-04').locator('.cooling-strip [data-unit-id="ch4c"]'),card(p,'Rack-05').locator('[data-u-slot="2"]'));
   await expectUnit('ch4c',{rack:'Rack-05',u:2},'cooling drag');
   await p.locator('.toast').getByRole('button',{name:'Undo'}).click();
   await expectUnit('ch4c',{rack:'Rack-04',u:null},'drag undone');
   // a row on the "Other" line (old data, here ch-free at U17) is no cooling drop target: dropping there saves nothing
   const keptFree=await unitOf('ch-free');
   assert.equal((await putChillers(d=>{Object.assign(d.units.find(u=>u.id==='ch-free'),{rack:'Rack-04',u:17});return d;})).status(),200);
   try{
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    const other=card(p,'Rack-04').locator('[data-u-slot="17"]');await other.waitFor({timeout:20000});
    const before=await unitOf('ch4c');let puts=0;const count=r=>{if(r.method()==='PUT'&&r.url().endsWith('/api/chillers'))puts++;};p.on('request',count);
    await drag(card(p,'Rack-04').locator('.cooling-strip [data-unit-id="ch4c"]'),other);await sleep(800);
    p.off('request',count);
    assert.equal(puts,0,'no save for a drop on the Other line');
    await expectUnit('ch4c',{rack:before.rack??null,u:before.u??null},'a drop on U17 (Other) changes nothing');
   }finally{
    await putChillers(d=>{Object.assign(d.units.find(u=>u.id==='ch-free'),{rack:keptFree?.rack??null,u:keptFree?.u??null});return d;});
   }
   const layoutOf=async path=>{const g=await admin.c.request.get(origin+path);return {data:await g.json(),etag:g.headers()['etag']};};
   const keptLayout={};for(const path of ['/api/rack-positions','/api/rack-slots','/api/rack-overrides'])keptLayout[path]=(await layoutOf(path)).data;
   const pduLabels=async()=>((await(await admin.c.request.get(origin+'/api/devices/')).json()).find(d=>d.id==='pdu1')||{}).labels||{};
   const keptLabels=await pduLabels();
   // Edit mode: a double click on a server name opens its window and renames nothing (no PATCH)
   const patches=[];const countPatch=r=>{if(r.method()==='PATCH')patches.push(r.url());};p.on('request',countPatch);
   await card(p,'Rack-01').locator('button.server-open[aria-label="View OPT12"]').dblclick();
   const win=p.locator('[data-window="server"]');await win.locator('h2.lab-window-name',{hasText:'OPT12'}).waitFor();
   assert.equal(await card(p,'Rack-01').locator('input').count(),0,'no rename field');
   await p.keyboard.press('Escape');await win.waitFor({state:'detached'});await sleep(300);
   p.off('request',countPatch);
   assert.deepEqual(patches,[],'a double click in Edit mode sends no PATCH');
   let swapped=false;
   try{
    await drag(card(p,'Rack-01').locator('[data-u-slot="4"] .shelf-grip'),card(p,'Rack-01').locator('.server-cell[data-server="OPT11"]'));
    await win.locator('h2.lab-window-name',{hasText:'OPT14'}).waitFor();
    assert.equal(new URL(p.url()).searchParams.get('sec'),'move','the drag opens OPT14\'s window on its move dialog');
    const dlg=p.locator('[data-dialog="server-move"]');await dlg.waitFor();
    assert.match(await dlg.locator('h2').innerText(),/^Swap OPT14 and OPT11$/);
    await dlg.locator('[data-action="confirm-move"]:not([disabled])').waitFor({timeout:15000});
    assert.match(await dlg.locator('[data-move-preview]').innerText(),/PDU 01 outlet 1: OPT11 → OPT14/);
    const done=p.waitForResponse(r=>r.url().endsWith('/api/devices/move-server')&&!JSON.parse(r.request().postData()||'{}').dry_run);
    await dlg.locator('[data-action="confirm-move"]').click();
    const applied=await done;
    assert.equal(applied.status(),200);swapped=true;
    const body=JSON.parse(applied.request().postData());
    assert.equal(body.units_follow,true,'the swap sends units_follow');
    assert.equal('rack_items' in body,false,'and no rack_items (the server moves the units)');
    await dlg.waitFor({state:'detached'});
    await p.keyboard.press('Escape');await win.waitFor({state:'detached'});
    await card(p,'Rack-01').locator('[data-u-slot="1"] .server-cell[data-server="OPT14"]').waitFor();
    const labels=await pduLabels();
    assert.deepEqual([labels['1'],labels['4']],['OPT14','OPT11'],'OPT14 takes floor 1\'s outlet, OPT11 floor 4\'s');
   }finally{
    if(swapped){const r=await admin.c.request.post(origin+'/api/devices/move-server',{data:{server:'OPT14',target_server:'OPT11',swap:true},headers:H(admin)});assert.equal(r.status(),200,await r.text());}
    for(const path of Object.keys(keptLayout)){const {etag}=await layoutOf(path);const r=await admin.c.request.put(origin+path,{data:keptLayout[path],headers:H(admin,etag)});assert.equal(r.status(),200,await r.text());}
    assert.deepEqual(await pduLabels(),keptLabels,'PDU 01 labels restored');
   }
   await setEdit(p,false);await p.close();
   passed.push('11 Edit-mode drag: a cooling unit onto Rack-05 floor 2 (saved, Undo), not onto a U17 row under Other (nothing saved); a double click on OPT12 opens its window and sends no PATCH; OPT14 onto OPT11 in its rack opens OPT14\'s window (sec=move): the swap dialog previews PDU 01 outlet 1 -> OPT14, sends units_follow and no rack_items, and the swap gives each the other\'s floor and outlet (restored)');
  }

  // ── 12. Operator outside Edit mode: Place… / Move… turn Edit on; in Edit mode cooling units keep reloading, so Undo
  //       goes back to where the unit really was; equipment Delete asks in the panel ──
  if(run(12)){
   const p=await open(operator);
   const panel=p.locator('#cooling-panel');await panel.waitFor();
   const dlg=p.locator('[role="dialog"][data-dialog="cooling"]');
   const chip=card(p,'Rack-04').locator('.cooling-strip .cooling-chip[data-unit-id="ch4c"]');
   assert.equal(await chip.getAttribute('aria-label'),'Place cooling unit Chiller-3, Rack-04 · not on a floor');
   await chip.click();await dlg.waitFor();
   await p.waitForFunction(()=>document.activeElement?.id==='cooling-rack');
   assert.equal(await editToggle(p).getAttribute('aria-pressed'),'true','Place… turned Edit on');
   await shot(p,'operator-place-from-strip');
   await p.keyboard.press('Escape');await dlg.waitFor({state:'detached'});
   await setEdit(p,false);
   assert.equal(await panel.locator('li[data-unit-id="ch-free"] button').innerText(),'Place…');
   await (await shown(card(p,'Rack-05').locator('[data-u-slot="3"] .cooling-chip[data-unit-id="ch5"]'))).click();await dlg.waitFor();
   assert.equal(await p.evaluate(()=>document.activeElement?.textContent),'Move…','Move… has focus');
   await p.keyboard.press('Enter');
   await p.waitForFunction(()=>document.activeElement?.id==='cooling-rack');
   await p.keyboard.press('Escape');await dlg.waitFor({state:'detached'});
   assert.equal(await editToggle(p).getAttribute('aria-pressed'),'true');
   // another session moves ch5 to floor 4 while this page is in Edit mode: the page shows it, and Undo returns there
   assert.equal((await putChillers(d=>{d.units.find(u=>u.id==='ch5').u=4;return d;})).status(),200);
   try{
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    const at4=card(p,'Rack-05').locator('[data-u-slot="4"] .cooling-chip[data-unit-id="ch5"]');
    await shown(at4,{timeout:20000});
    await at4.click();await dlg.waitFor();
    assert.equal(await dlg.locator('#cooling-floor').inputValue(),'4','the dialog shows the current floor');
    await dlg.locator('#cooling-rack').selectOption('Rack-01');await dlg.locator('#cooling-floor').selectOption('2');
    await dlg.getByRole('button',{name:'Save'}).click();await dlg.waitFor({state:'detached'});
    await expectUnit('ch5',{rack:'Rack-01',u:2});
    await p.locator('.toast').getByRole('button',{name:'Undo'}).click();
    await expectUnit('ch5',{rack:'Rack-05',u:4},'Undo returns to the place before this move (the other session\'s floor 4)');
   }finally{await putChillers(d=>{const u=d.units.find(x=>x.id==='ch5');u.rack='Rack-05';u.u=3;return d;});}
   assert.equal(await unitCount(),UNITS);
   await setEdit(p,false);await p.close();
   // a unit is deleted through its window: Delete… (More) opens the one delete dialog (Cancel focused, never a native
   // confirm); Cancel deletes nothing; "Delete Switch 01" removes it from Racks, the toast's Undo brings it back
   const a=await open(admin);
   const writes=[];a.on('request',r=>{if(['PUT','POST'].includes(r.method())&&/\/api\/(rack-items|lab\/delete)/.test(r.url())&&!/dry_run/.test(r.postData()||''))writes.push(r.url());});
   const switch01=card(a,'Rack-01').locator('.equipment-cell[data-item-id="ci-1"]');
   await (await shown(switch01)).click();
   const uw=a.locator('[data-window="unit"]');await uw.locator('h2.lab-window-name',{hasText:'Switch 01'}).waitFor();
   await uw.getByRole('button',{name:'⋯ More'}).click();
   await uw.getByRole('menuitem',{name:'Delete…',exact:true}).click();
   const del=a.locator('[data-dialog="delete"]');await del.waitFor();
   const go=del.locator('[data-action="delete"]');
   await a.waitForFunction(()=>!document.querySelector('[data-dialog="delete"] [data-action="delete"]')?.disabled,null,{timeout:15000});
   assert.equal((await go.innerText()).trim(),'Delete Switch 01');
   assert.equal(await a.evaluate(()=>document.activeElement?.textContent),'Cancel','Cancel has focus');
   await shot(a,'unit-delete-dialog');
   await del.getByRole('button',{name:'Cancel'}).click();await del.waitFor({state:'detached'});
   assert.deepEqual(writes,[],'Cancel deletes nothing');
   await uw.getByRole('button',{name:'⋯ More'}).click();
   await uw.getByRole('menuitem',{name:'Delete…',exact:true}).click();await del.waitFor();
   await a.waitForFunction(()=>!document.querySelector('[data-dialog="delete"] [data-action="delete"]')?.disabled,null,{timeout:15000});
   await go.click();
   const deleted=a.locator('.lab-toast',{hasText:'Deleted Switch 01'});await deleted.waitFor({timeout:15000});
   await uw.waitFor({state:'detached'});
   await switch01.waitFor({state:'detached',timeout:10000});
   const itemsNow=async()=>Object.values(await(await admin.c.request.get(origin+'/api/rack-items')).json()).flat().map(i=>i.id);
   assert.equal((await itemsNow()).includes('ci-1'),false,'Switch 01 is deleted');
   await deleted.getByRole('button',{name:'Undo'}).click();
   await a.locator('.lab-toast',{hasText:'Restored Switch 01'}).waitFor({timeout:15000});
   await switch01.waitFor({state:'attached',timeout:10000});
   assert.equal((await itemsNow()).includes('ci-1'),true,'Undo brings it back');
   await a.close();
   passed.push('12 Operator: strip Place… and dialog Move… turn Edit on with the Rack select focused; Edit mode shows another session\'s move (floor 4) and Undo returns there; a unit is deleted through its window: More › Delete… opens the one delete dialog (Cancel focused; Cancel saves nothing), "Delete Switch 01" removes it from Racks and the toast\'s Undo restores it');
  }

  // ── Edit-mode screenshot ──
  if(run(10)){
   const p=await open(admin);await setEdit(p,true);await shot(p,'admin-grid-edit-1440');
   const m=await open(admin,{width:375,height:812});await m.getByRole('button',{name:'Expand all'}).click();await setEdit(m,true);await shot(m,'admin-grid-edit-375');
   await setEdit(p,false);await p.close();await setEdit(m,false);await m.close();
   passed.push('10 Edit-mode screenshots');
  }

  assert.equal(nativeDialogs,0,'no native confirm or alert');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed,screenshots:SHOTS},null,1));
 }finally{
  for(const c of cleanups.reverse())await c().catch(e=>console.error('cleanup',e.message));
  await browser.close();
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
