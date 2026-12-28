// The Lab page (docs/layout.md) on the isolated fixture (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 and
// POWER_PROTECTED_OUTLETS=pdu1:4, both required). It took the place of the Racks page, and this suite keeps that page's
// rules, each on what does the job now:
//    1 layout: racks, PDUs, KVMs and the details band on one screen; no sideways scroll at 1440, 390 and 375
//    2 states: a PDU that does not answer, one in maintenance, readings on their way, lists that could not be read
//    3 the search and the counts above the map
//    4 power: always asked, armed against double clicks, refused with the reason, servers with two feeds
//    5 cooling units: a move by keyboard alone, Undo, old numbers, earlier places (5b), a rename (5c)
//    6 keyboard: arrows, Enter, Escape one step at a time, Tab, where the focus goes (after a save too), Back, old
//      addresses
//    7 text size and contrast   8 right-to-left names   9 nothing lies over a floor or a button   10 pictures
//   11 dragging a server opens the previewed move and saves nothing by itself
//   12 a change of another session arrives by itself, and Undo keeps it; a unit is deleted and brought back
// Every change it makes is undone. Only fixture data is touched; no live site or hardware.
// RACKS_UI_ONLY=1,4 runs some sections only.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const origin=process.env.DCIM_PREVIEW_URL||'http://127.0.0.1:8951';
const SHOTS=process.env.DCIM_QA_SCREENSHOT_DIR||path.join(os.tmpdir(),'racks-ui');
const ONLY=(process.env.RACKS_UI_ONLY||'').split(',').filter(Boolean);
const run=n=>!ONLY.length||ONLY.includes(String(n));
const PASSWORD='test-password-123';
const EXTRA=[
 {id:'ch4b',name:'Chiller-2',rack:'Rack-04',u:3},          // two units on one floor
 {id:'ch4c',name:'Chiller-3',rack:'Rack-04',u:null},       // in the rack, not on a floor (the owner's case)
 {id:'ch-free',name:'צ׳ילר נייד',rack:null,u:null},        // in no rack, Hebrew name
 {id:'ch-lost',name:'Chiller-9',rack:'Rack-99',u:2},       // its rack does not exist
];
fs.mkdirSync(SHOTS,{recursive:true});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'});
 const errors=[],passed=[],cleanups=[];
 let nativeDialogs=0;
 const watch=(p,who)=>{p.on('pageerror',e=>errors.push(`${who}: ${e.message}`));p.on('dialog',d=>{nativeDialogs++;d.dismiss().catch(()=>{});});};
 async function session(username){
  const c=await browser.newContext({viewport:{width:1440,height:900}});
  await c.addInitScript(()=>{try{localStorage.setItem('dcim.seenVersion','LOCAL PREVIEW - TEST DATA');}catch{}});
  await c.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  const login=await c.request.post(origin+'/api/auth/login',{data:{username,password:PASSWORD}});
  assert.equal(login.status(),200,`${username} login`);
  return {c,csrf:(await login.json()).csrf_token,username};
 }
 async function open(s,{width=1440,height=900,url='/?tab=lab'}={}){
  const p=await s.c.newPage();
  await p.setViewportSize({width,height});watch(p,s.username);
  await p.goto(origin+url);await settled(p);
  return p;
 }
 // The lab is read and every PDU has answered or failed to: each count above the map is a number ("–" until then).
 const settled=p=>p.waitForFunction(()=>{const counts=[...document.querySelectorAll('.lab-filters [data-filter]')];return counts.length>0&&counts.every(c=>/^\d/.test(c.textContent.trim()));},null,{timeout:20000});
 const shot=(p,name)=>p.screenshot({path:path.join(SHOTS,`${name}.png`)});
 // Neither the page nor what lies over it (the phone's sheet, a window, a dialog) scrolls sideways.
 async function noOverflow(p,label){
  const wide=await p.evaluate(()=>{
   const d=document.documentElement,name=e=>`${e.tagName}.${String(e.className).slice(0,40)}`;
   if(Math.max(d.scrollWidth,document.body.scrollWidth)>innerWidth)return [`the page is ${d.scrollWidth}px wide in ${innerWidth}px`,...[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.right>innerWidth+.5&&!e.closest('.lab-filters,.lab-table');}).slice(0,5).map(name)];
   return [...document.querySelectorAll('.dock,[data-window],[role="dialog"],[role="alertdialog"]')].filter(e=>e.getClientRects().length&&e.scrollWidth>e.clientWidth+1).map(name);
  });
  assert.deepEqual(wide,[],label);
 }
 const floor=(p,rack,n)=>p.locator(`[data-floor="${rack}.${n}"]`);
 const rackOf=(p,name)=>p.locator(`.map-rack[aria-label="${name}"]`);
 const band=p=>p.locator('.dock');
 const bandOf=(p,name)=>p.locator('.dock .d-who h2',{hasText:name}).waitFor();
 async function select(p,name){await p.locator(`[data-key="${name.toLowerCase()}"] [data-focus]`).click();await bandOf(p,name);}
 const close=async p=>{await p.keyboard.press('Escape');await p.locator('.dock[data-dock="list"]').waitFor();};
 const param=(p,name)=>new URL(p.url()).searchParams.get(name);
 const says=(p,text)=>p.locator('.lab-toast',{hasText:text}).last();
 const undo=(p,text)=>says(p,text).getByRole('button',{name:'Undo'}).click();
 // Where the keyboard is: the words of the button or the field ("body": nowhere).
 const focus=p=>p.evaluate(()=>{const a=document.activeElement;return a===document.body?'body':(a.getAttribute('aria-label')||a.textContent).trim();});
 const focusIs=(p,words,msg)=>p.waitForFunction(w=>{const a=document.activeElement;return a!==document.body&&(a.getAttribute('aria-label')||a.textContent).trim().startsWith(w);},words,{timeout:5000}).catch(async()=>assert.fail(`${msg}: the focus is on "${await focus(p)}", not on "${words}"`));
 // Why a button is refused: it can still be reached, and says it.
 const refused=async button=>{assert.equal(await button.getAttribute('aria-disabled'),'true');return button.getAttribute('title');};
 const menu=(p,name)=>p.locator('.k-pop').getByRole('menuitem',{name,exact:true});
 // The questions before a switch: of a server's outlets, and of one outlet of a PDU. Their button works only ARM ms after
 // the question opened, so a double click never confirms.
 const ARM=450;
 const question=p=>p.locator('[data-dialog="power"][role="alertdialog"]');
 const outletAsk=p=>p.locator('[data-dialog="confirm"][role="alertdialog"]');
 const goOf=(d,action)=>d.locator(`.power-confirm[data-action="${action}"]`);
 const cancel=async d=>{await d.getByRole('button',{name:'Cancel',exact:true}).click();await d.waitFor({state:'detached'});};
 const posts=p=>{const list=[];p.on('request',r=>{if(r.method()==='POST'&&/\/api\/pdus\/[^/]+\/outlets\/\d+\/power$/.test(r.url()))list.push({url:r.url().slice(origin.length),body:r.postData()});});return list;};

 try{
  const admin=await session('admin'),operator=await session('operator'),viewer=await session('viewer');
  assert.equal((await(await admin.c.request.get(origin+'/api/version')).json()).version,'LOCAL PREVIEW - TEST DATA','fixture marker');
  const H=(s,etag)=>({...(etag?{'If-Match':etag}:{}),'X-DCIM-CSRF':s.csrf});
  async function chillers(){const r=await admin.c.request.get(origin+'/api/chillers');return{data:await r.json(),etag:r.headers()['etag']};}
  // Another session's save of the cooling units.
  async function putChillers(mutate){const {data,etag}=await chillers();const next=mutate(structuredClone(data));return admin.c.request.put(origin+'/api/chillers',{data:next,headers:H(admin,etag)});}
  const setUnit=async(id,values)=>assert.equal((await putChillers(d=>{Object.assign(d.units.find(u=>u.id===id),values);return d;})).status(),200);
  const unitOf=async id=>(await chillers()).data.units.find(u=>u.id===id);
  const unitCount=async()=>(await chillers()).data.units.length;
  // The saved place of a unit (the page may show a move before its save has ended, so this waits for the server).
  async function expectUnit(id,want,msg){let got;for(let i=0;i<40;i++){const u=await unitOf(id);got={rack:u?.rack??null,u:u?.u??null};if(got.rack===want.rack&&got.u===want.u)return;await sleep(150);}assert.deepEqual(got,want,msg);}
  async function labels(pdu){const r=await admin.c.request.get(origin+'/api/devices/');return (await r.json()).find(d=>d.id===pdu).labels||{};}
  async function setLabels(pdu,map){const r=await admin.c.request.patch(origin+`/api/devices/${pdu}/labels`,{data:map,headers:H(admin)});assert.equal(r.status(),200,await r.text());}
  async function power(pdu,n,action){const r=await admin.c.request.post(origin+`/api/pdus/${pdu}/outlets/${n}/power`,{data:{action},headers:H(admin)});return r.status();}

  // ── setup: more cooling units (kept, never deleted; put back to these places) ──
  const original=(await chillers()).data;
  const resetUnits=d=>{d.units=(d.units||[]).filter(u=>!EXTRA.some(x=>x.id===u.id));for(const x of EXTRA)d.units.push({...x});
   for(const u of d.units){const o=(original.units||[]).find(x=>x.id===u.id);if(o&&!EXTRA.some(x=>x.id===u.id)){u.rack=o.rack;u.u=o.u;u.name=o.name;}}return d;};
  assert.equal((await putChillers(resetUnits)).status(),200,'cooling setup');
  cleanups.push(async()=>{
   // Units are never deleted: put the original document back if the server allows it, else keep the extra units in place.
   const r=await putChillers(()=>structuredClone(original));
   if(r.status()!==200)await putChillers(resetUnits);
  });
  const UNITS=await unitCount();

  // ── 1. layout and overflow ──
  if(run(1)){
   const p=await open(operator);
   assert.equal(await p.locator('.map-rack').count(),9,'7 racks and 2 storages');
   // the line above the map: one row, every button whole, no group over another; each count with its word
   const line=await p.locator('.lab-line').evaluate(n=>{
    const box=e=>e.getBoundingClientRect(),b=box(n),groups=[...n.children].map(box);
    return {height:b.height,cut:[...n.querySelectorAll('button')].filter(e=>{const r=box(e);return r.left<b.left-.5||r.right>b.right+.5||r.top<b.top-.5||r.bottom>b.bottom+.5||e.scrollWidth>e.clientWidth+1;}).map(e=>e.textContent),
     over:groups.some((g,i)=>i>0&&g.left<groups[i-1].right)};});
   assert.ok(line.height<=44&&!line.cut.length&&!line.over,`the line: ${JSON.stringify(line)}`);
   for(const t of await p.locator('.lab-filters [data-filter]').allInnerTexts())assert.match(t.replace(/\s+/g,' ').trim(),/^\d+ (no reply|check failed|no address|no power reading|off)$/);
   // a rack is its four floors, a storage its 16 shelves
   assert.deepEqual(await rackOf(p,'Rack-01').locator('[data-floor]').evaluateAll(els=>els.map(e=>e.dataset.floor)),['Rack-01.1','Rack-01.2','Rack-01.3','Rack-01.4']);
   assert.equal(await rackOf(p,'Storage-Main').locator('[data-floor]').count(),16);
   // one screen: the page does not scroll, and every floor, shelf, PDU and KVM lies between the line and the band
   for(const [w,h] of [[1440,900],[1366,768],[1920,1080]]){
    await p.setViewportSize({width:w,height:h});await sleep(300);
    const seen=await p.evaluate(()=>{
     const box=e=>e.getBoundingClientRect(),dock=box(document.querySelector('.dock')),top=box(document.querySelector('.lab-line')).bottom,d=document.documentElement;
     return {scrolls:d.scrollHeight>innerHeight+1||document.querySelector('.lab-map').scrollWidth>document.querySelector('.lab-map').clientWidth+1,band:Math.round(dock.bottom)<=innerHeight&&dock.height>=150,
      outside:[...document.querySelectorAll('.map-floor,.map-shelf,.map-dev')].filter(e=>{const r=box(e);return !r.width||r.top<top-.5||r.left<0||r.right>innerWidth+.5||r.bottom>dock.top+.5;}).map(e=>e.dataset.floor||e.dataset.device),
      cut:[...document.querySelectorAll('.map-rack h2 button,.map-nm')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.textContent)};});
    assert.deepEqual(seen,{scrolls:false,band:true,outside:[],cut:[]},`one screen at ${w}x${h}`);
    await noOverflow(p,`map ${w}`);
   }
   await p.setViewportSize({width:1440,height:900});
   await shot(p,'map-1440');
   await p.getByRole('button',{name:'Connections',exact:true}).click();await p.locator('.map-con').first().waitFor();
   await noOverflow(p,'connections 1440');
   assert.deepEqual(await p.locator('.map-con dd span').evaluateAll(els=>els.filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth).map(e=>e.textContent)),[],'which KVM and which port is never cut');
   await p.getByRole('button',{name:'Table',exact:true}).click();await p.locator('tr[data-row="opt12"]').waitFor();
   assert.equal(await p.locator('tr[data-row]').count(),28,'the table has every server');
   await noOverflow(p,'table 1440');
   await p.close();
   const l6=await labels('pdu6');cleanups.push(()=>setLabels('pdu6',l6));
   await setLabels('pdu6',{...l6,'4':''});                       // OPT64's floor is free while the phones are looked at
   for(const [w,h] of [[390,844],[375,812]]){
    const m=await open(operator,{width:w,height:h});
    await noOverflow(m,`map ${w}`);
    // every rack's floors are on the first screen, as wide as it is
    const last=await floor(m,'Rack-07',1).boundingBox();assert.equal(Math.round(last.x+last.width),w-12,'no empty column at the right');
    const tiles=await m.locator('.map-racks .map-floor').evaluateAll(els=>els.map(e=>{const r=e.getBoundingClientRect();return r.width>=36&&r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight/2;}));
    assert.deepEqual([tiles.length,tiles.every(Boolean)],[28,true],`28 floors in the upper half of the screen at ${w}`);
    // what needs a look stands under them, with the PDU that does not answer
    assert.match(await band(m).locator('li',{hasText:'PDU 07'}).innerText(),/Not reachable: Fixture: PDU unavailable\s+4 servers/);
    if(w===375)await shot(m,'map-375');
    // the search covers the bar and takes the focus
    await m.getByRole('button',{name:'Search',exact:true}).click();
    const field=m.getByRole('combobox',{name:'Search the lab'});
    assert.ok((await field.boundingBox()).width>=w-120,'the search is as wide as the phone allows');
    await focusIs(m,'Search the lab','the opened search');
    await m.getByRole('button',{name:'Close the search'}).click();await field.waitFor({state:'hidden'});
    await m.getByRole('button',{name:'Table',exact:true}).click();await m.locator('li[data-row="opt12"]').waitFor();
    await noOverflow(m,`table ${w}`);
    // the sheet of what is selected, under the racks: they stay in sight
    for(const [what,url,dock] of [['server','srv=opt12','server'],['PDU','open=dev:pdu1&port=4','pdu'],['KVM','open=dev:kvm1&port=2','kvm'],['rack','open=rack:Rack-04','rack'],['shelf','open=floor:Storage-Main.5','shelf'],['free floor','open=floor:Rack-06.4','free']]){
     await m.goto(`${origin}/?tab=lab&${url}`);await m.locator(`.dock[data-dock="${dock}"]`).waitFor();await settled(m);
     await noOverflow(m,`${what} sheet ${w}`);
     assert.ok(await m.evaluate(()=>{const s=document.querySelector('.dock').getBoundingClientRect();return s.bottom>=innerHeight-1&&[...document.querySelectorAll('.map-racks .map-floor')].every(e=>e.getBoundingClientRect().bottom<=s.top+.5);}),`${what} sheet ${w}: under the racks`);
     if(w===390)await shot(m,`sheet-${what.toLowerCase().replace(' ','-')}-390`);
    }
    // the dialogs
    await m.goto(`${origin}/?tab=lab&srv=opt12`);await bandOf(m,'OPT12');await settled(m);
    await band(m).locator('[data-action="power"]').click();await menu(m,'Power off').click();
    await question(m).waitFor();await noOverflow(m,`power question ${w}`);await cancel(question(m));
    await band(m).locator('.d-more').click();await menu(m,'Move to a place from a list').click();
    const move=m.locator('[data-dialog="server-move"]');await move.waitFor();await noOverflow(m,`move dialog ${w}`);await cancel(move);
    await m.goto(`${origin}/?tab=lab&open=cooling:ch4c`);await m.locator('[data-window="cooling"]').waitFor();
    await noOverflow(m,`cooling window ${w}`);
    await m.locator('[data-action="move-cooling"]').click();await m.locator('[data-dialog="cooling-move"]').waitFor();
    await noOverflow(m,`move of a cooling unit ${w}`);await cancel(m.locator('[data-dialog="cooling-move"]'));
    await m.goto(`${origin}/?tab=inventory&type=cooling`);await m.locator('[data-uid]').first().waitFor();
    await noOverflow(m,`list of the cooling units ${w}`);
    await m.close();
   }
   await setLabels('pdu6',l6);
   passed.push('1 layout: 9 racks; the line in one row, nothing cut; every floor, shelf, PDU and KVM over the band without scrolling at 1440x900, 1366x768 and 1920x1080; on a phone 28 floors in the upper half and every sheet under them; no sideways scroll (map, Connections, table, sheets, questions, windows, list of cooling units)');
  }

  // ── 2. states ──
  if(run(2)){
   const p=await open(operator);
   // PDU 07 does not answer: its servers have no reading, which is never 0 W and never off
   const pdu7=p.locator('[data-device="pdu7"]');
   assert.match(await rackOf(p,'Rack-07').locator('header').innerText(),/PDU offline/);
   assert.match(await pdu7.innerText(),/Offline/);assert.doesNotMatch(await pdu7.innerText(),/\d W|free/);
   for(let n=1;n<=4;n++){
    assert.equal(await floor(p,'Rack-07',n).locator('.map-w').innerText(),'– W');
    assert.equal(await floor(p,'Rack-07',n).getAttribute('data-off'),null);
    assert.match(await floor(p,'Rack-07',n).locator('[data-focus]').getAttribute('aria-label'),/no power reading/);
   }
   assert.match(await p.locator('[data-filter="noreading"]').innerText(),/^4\s*no power reading$/);
   await select(p,'OPT71');
   assert.match(await band(p).innerText(),/Outlet 1, no reading\s+PDU 07 does not answer, so nothing is switched there\./);
   for(const a of ['on','off','cycle'])assert.equal(await refused(band(p).locator(`[data-power="${a}"]`)),'PDU 07 does not answer');
   await shot(p,'offline');
   await pdu7.click();await bandOf(p,'PDU 07');
   assert.match(await band(p).innerText(),/Offline: Fixture: PDU unavailable\s+4 outlets, none with a reading/);
   await band(p).locator('.d-cell[data-n="1"]').click();
   assert.equal(await refused(band(p).locator('[data-power="off"]')),'PDU 07 is not reachable, so its outlets cannot be switched');
   await p.goto(origin+'/?tab=lab&srv=opt71&sec=full');
   const dark=p.locator('[data-window="server"] li.srv-feed[data-feed="pdu7:1"]');await dark.filter({hasText:'No reading'}).waitFor();
   assert.match(await dark.innerText(),/PDU 07 outlet 1\s+No reading[\s\S]*PDU 07 does not answer, so nothing is switched there\./,'its window says the same');
   for(const a of ['on','off','cycle'])assert.equal(await refused(dark.locator(`[data-power="${a}"]`)),'PDU 07 does not answer');
   // maintenance: PDU 02 shut down through the API (the fixture's password), restored in finally
   const shut=await admin.c.request.post(origin+'/api/pdus/pdu2/maintenance/shutdown',{data:{password:PASSWORD,reason:'racks-ui QA'},headers:H(admin)});
   assert.equal(shut.status(),200,await shut.text());
   try{
    await p.goto(`${origin}/?tab=lab&srv=opt21`);await bandOf(p,'OPT21');await settled(p);
    await rackOf(p,'Rack-02').locator('header',{hasText:'Maintenance'}).waitFor();
    await p.locator('[data-floor="Rack-02.1"][data-off]').waitFor();
    assert.match(await band(p).innerText(),/Its PDU is in maintenance/);
    assert.match(await band(p).innerText(),/In maintenance: racks-ui QA \(started by admin today at \d\d:\d\d\)\./);
    for(const a of ['on','cycle'])assert.equal(await refused(band(p).locator(`[data-power="${a}"]`)),'PDU 02 is in maintenance');
    await p.locator('.lab-more').click();
    assert.match(await p.locator('.k-pop [data-item="maint"]').innerText(),/\b4\b/,'its four servers are counted');
    await p.keyboard.press('Escape');
    await shot(p,'maintenance');
   }finally{
    const back=await admin.c.request.post(origin+'/api/pdus/pdu2/maintenance/restore',{data:{password:PASSWORD},headers:H(admin)});
    assert.equal(back.status(),200,await back.text());
   }
   await p.close();
   // readings on their way (held back 3 s): "Reading" and "–", never a number and never a fault
   const l=await operator.c.newPage();watch(l,'operator');
   await l.route('**/api/pdus/*/status',async r=>{await sleep(3000);await r.continue().catch(()=>{});});
   await l.goto(origin+'/?tab=lab&srv=opt12');
   await l.locator('[data-device="pdu2"] .map-trouble',{hasText:'Reading'}).waitFor();await bandOf(l,'OPT12');
   assert.match(await l.locator('[data-filter="noreading"]').innerText(),/^–\s*no power reading$/);
   assert.equal(await l.locator('[data-filter="off"]').count(),0);
   assert.match(await band(l).innerText(),/Outlet 2, reading it now/);
   assert.match(await refused(band(l).locator('[data-power="off"]')),/Waiting for the first PDU reading/);
   await shot(l,'loading');
   const seen=new Set(),reading=l.locator('[data-device="pdu3"] .map-trouble',{hasText:'Reading'});
   for(let i=0;i<20&&await reading.count();i++){seen.add((await l.locator('.lab-line, .lab-map, .dock').allInnerTexts()).join(' ').replace(/\s+/g,' '));await sleep(150);}
   assert.ok(seen.size>0);
   for(const t of seen)assert.doesNotMatch(t,/\b0 W\b|\b0 no power reading|\b0 off\b|does not answer|Offline/,'nothing is claimed while the PDUs are read');
   await settled(l);await floor(l,'Rack-01',2).locator('.map-w',{hasText:'110 W'}).waitFor();
   await l.close();
   // two lists that could not be read: one note names both, nothing is claimed about them, Try again clears it
   const e=await operator.c.newPage();watch(e,'operator');
   const fail=r=>r.fulfill({status:500,contentType:'application/json',body:'{"detail":"fixture failure"}'}),lists=/\/api\/(chillers|rack-items)$/;
   await e.route(lists,fail);
   await e.goto(origin+'/?tab=lab&srv=opt12');
   const note=e.locator('.lab-note[role="alert"]');await note.waitFor();await bandOf(e,'OPT12');
   assert.match(await note.innerText(),/Could not be read: units, cooling units \(.+\)\. What is shown of them may be old or missing\./);
   assert.equal(await floor(e,'Rack-01',2).locator('.map-unit').getAttribute('title'),'The units are not read yet');
   assert.match(await rackOf(e,'Storage shelf').locator('header').innerText(),/– of 16/);
   assert.match(await band(e).locator('.d-units').innerText(),/The units are not read yet/);assert.doesNotMatch(await band(e).innerText(),/No unit/);
   await shot(e,'load-errors');
   // a cooling unit is not added on top of a list that could not be read
   const f=await operator.c.newPage();watch(f,'operator');await f.route(lists,fail);
   const saves=[];f.on('request',r=>{if(!['GET','HEAD'].includes(r.method())&&/\/api\/(chillers|rack-items)/.test(r.url()))saves.push(r.method());});
   await f.goto(origin+'/?tab=inventory&type=cooling');
   await f.locator('[role="alert"]',{hasText:'could not be read'}).waitFor({timeout:15000});
   await f.locator('[data-action="add"]').click();await menu(f,'Cooling unit').click();
   const add=f.locator('[role="dialog"]');await add.getByLabel('Name',{exact:true}).fill('QA unit');await f.keyboard.press('Enter');
   await add.locator('[role="alert"]',{hasText:'The cooling unit was not added'}).waitFor();
   assert.deepEqual(saves,[],'nothing is sent');await f.close();
   await e.unroute(lists);
   await note.getByRole('button',{name:'Try again'}).click();await note.waitFor({state:'detached'});
   await floor(e,'Rack-01',2).locator('.map-unit',{hasText:'Switch 01'}).waitFor();
   await band(e).locator('.d-units',{hasText:'Switch 01'}).waitFor();
   await e.close();
   passed.push('2 states: Rack-07 (PDU offline, "– W", every switch refused with the reason, on the server and on the PDU); PDU 02 in maintenance (its reason, On and Cycle refused); readings on their way ("Reading", "–", no 0 and no fault); units and cooling units not read (one note names both, nothing claimed, nothing added, Try again)');
  }

  // ── 3. the search and the counts ──
  if(run(3)){
   const p=await open(operator);
   const search=p.getByRole('combobox',{name:'Search the lab'}),found=p.locator('.dock h3 [role="status"]'),rows=band(p).locator('li.d-row');
   const hits=()=>p.locator('[data-floor].is-hit').evaluateAll(els=>els.map(e=>e.dataset.floor));
   const look=async(text,heading)=>{await search.fill(text);await found.filter({hasText:heading}).waitFor();};
   await look('OPT43','1 server for “OPT43”');
   assert.deepEqual(await hits(),['Rack-04.3'],'only its floor stands out');
   assert.equal(await p.locator('.lab-map[data-dim]').count(),1);assert.equal(param(p,'q'),'OPT43','the address keeps the text');
   assert.match(await p.locator('[role="search"] output').innerText(),/^1 found$/);
   await shot(p,'search-opt43');
   await search.press('Enter');await bandOf(p,'OPT43');
   assert.equal(param(p,'srv'),'opt43','Enter selects the one server that was found');
   await p.keyboard.press('Escape');await found.filter({hasText:'OPT43'}).waitFor();
   await search.focus();await search.press('Escape');await p.locator('.lab-map:not([data-dim])').waitFor();
   assert.equal(param(p,'q'),null);
   await look('Switch 04','Switch 04');
   assert.deepEqual(await hits(),['Rack-04.2'],'a unit is found on its floor');
   await look('Chiller-3','Chiller-3');
   assert.equal(await rows.count(),1,'one cooling unit');assert.deepEqual(await hits(),[],'which stands on no floor');
   await look('צ׳ילר','צ׳ילר');
   await rows.filter({hasText:'צ׳ילר נייד'}).locator('.d-nm').click();
   const win=p.locator('[data-window="cooling"]');await win.locator('h2',{hasText:'צ׳ילר נייד'}).waitFor();
   await p.keyboard.press('Escape');await win.waitFor({state:'detached'});
   await look('zzzz','Nothing found for “zzzz”');
   assert.equal(await rows.count(),0);assert.deepEqual(await hits(),[]);
   await search.fill('');await p.locator('.lab-map:not([data-dim])').waitFor();
   // a count is a filter; the address keeps it, and Escape ends it
   const chip=p.locator('[data-filter="noreading"]');
   await chip.click();await found.filter({hasText:'4 servers, no power reading'}).waitFor();
   assert.deepEqual(await hits(),['Rack-07.1','Rack-07.2','Rack-07.3','Rack-07.4']);assert.equal(param(p,'show'),'noreading');
   await shot(p,'filter-noreading');
   const first=async()=>{await rows.filter({hasText:'OPT71'}).locator('.d-nm').click();await bandOf(p,'OPT71');};
   await first();await close(p);assert.equal(await chip.getAttribute('aria-pressed'),'true','Escape closed the details, the filter is still on');
   await p.keyboard.press('Escape');await p.locator('.lab-map:not([data-dim])').waitFor();
   assert.equal(param(p,'show'),null);
   // a move offers every other floor and shelf, so it ends the filter that hides them
   await chip.click();await first();
   await band(p).locator('[data-action="move"]').click();await p.locator('.dock[data-dock="ask"]').waitFor();
   assert.deepEqual(await p.locator('[data-floor]').evaluateAll(els=>[els.length,els.filter(e=>e.classList.contains('is-target')).length,els.filter(e=>getComputedStyle(e).opacity<1).map(e=>e.dataset.floor)]),[60,59,['Rack-07.1']]);
   assert.equal(param(p,'show'),null);
   await band(p).locator('[data-action="cancel-move"]').click();await bandOf(p,'OPT71');
   await p.close();
   passed.push('3 search and counts: OPT43 (its floor, 1 found, q= in the address, Enter selects it, Escape), Switch 04 on its floor, Chiller-3 and a Hebrew name on no floor, nothing for zzzz; "no power reading" is Rack-07 (show= in the address); Escape closes the details, then ends the filter; a move ends it too and offers every floor');
  }

  // ── 4. power ──
  if(run(4)){
   // a Viewer sees every reading and can switch nothing: band, PDU, window, phone
   const v=await open(viewer);
   await select(v,'OPT11');
   assert.match(await band(v).innerText(),/Read only/);assert.match(await band(v).innerText(),/PDU 01\s+Outlet 1, on, 100 W/);
   assert.equal(await v.locator('[data-power],[data-action="power"],[data-action="console"],[data-action="move"],[data-action="add-server"]').count(),0);
   await shot(v,'viewer');
   await band(v).locator('.d-more').click();await menu(v,'All details').click();
   const vw=v.locator('[data-window="server"]'),feed=vw.locator('li.srv-feed[data-feed="pdu1:1"]');await feed.waitFor();
   assert.match(await feed.innerText(),/PDU 01 outlet 1\s+On, 100 W/);
   assert.equal(await vw.locator('[data-power]').count(),0);
   assert.match(await vw.innerText(),/Read only\. Changes need the Operator role\./);assert.doesNotMatch(await vw.innerText(),/No PDU outlet carries/);
   await v.keyboard.press('Escape');await vw.waitFor({state:'detached'});
   await v.locator('[data-device="pdu1"]').click();await bandOf(v,'PDU 01');await band(v).locator('.d-cell[data-n="2"]').click();
   assert.match(await band(v).innerText(),/Outlet 2, OPT12\. On, 110 W/);assert.equal(await v.locator('[data-power],[data-action="name-port"]').count(),0);
   await v.setViewportSize({width:375,height:812});await v.goto(origin+'/?tab=lab&srv=opt11');await bandOf(v,'OPT11');
   assert.equal(await v.locator('[data-power],[data-action="power"]').count(),0);await v.close();

   const p=await open(operator),sent=posts(p),ask=question(p);
   const press=(page,action)=>page.locator(`.dock [data-power="${action}"]`);
   // A double click on what opens the question sends nothing. Its second click may land where the first did (beside the
   // question, or on it), or on the question's own button under the pointer; the question stays either way.
   async function doubleClick(page,list,label,opener,dialog,go){
    list.length=0;
    const o=await opener();await o.click();await dialog.waitFor();const b=await go.boundingBox();await cancel(dialog);
    const again=await opener(),a=await again.boundingBox(),at=[a.x+a.width/2,a.y+a.height/2];
    await page.mouse.click(...at);await go.waitFor();
    await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down({clickCount:2});await page.mouse.up({clickCount:2});
    await sleep(500);
    assert.ok(await dialog.isVisible(),`${label}: the question stays`);
    await shot(page,`double-click-${label}`);await cancel(dialog);
    await opener();await page.mouse.dblclick(...at);await sleep(500);
    assert.ok(await dialog.isVisible(),`${label}: a double click in one place leaves the question open`);await cancel(dialog);
    assert.deepEqual(list,[],`${label}: a double click sends nothing`);
   }
   await select(p,'OPT12');
   await doubleClick(p,sent,'band-1440',async()=>press(p,'off'),ask,goOf(ask,'off'));
   await press(p,'off').click();await ask.waitFor();
   assert.equal(await ask.locator('h2').innerText(),'Power off OPT12?');
   assert.match(await ask.innerText(),/PDU 01 outlet 2\s+in Rack-01\s+On, goes off/);assert.match(await ask.innerText(),/OPT12 loses power at once\. Unsaved work on it is lost\./);
   assert.equal(await focus(p),'Cancel','Cancel has the focus');
   await shot(p,'power-off');
   await cancel(ask);await sleep(200);assert.deepEqual(sent,[],'Cancel sends nothing');
   assert.equal(await focus(p),'Power off, OPT12','the focus is back on the button');
   try{
    await press(p,'off').click();await ask.waitFor();
    await goOf(ask,'off').click();await sleep(100);            // before the question is armed
    assert.deepEqual(sent,[],'too early: nothing sent');assert.ok(await ask.isVisible());
    await sleep(ARM);await goOf(ask,'off').click();await ask.waitFor({state:'detached'});
    assert.deepEqual(sent,[{url:'/api/pdus/pdu1/outlets/2/power',body:'{"action":"off"}'}]);
    await says(p,'OPT12 is off (PDU 01 · outlet 2).').waitFor();
    await p.locator('.map-floor[data-key="opt12"][data-off]').waitFor();
    assert.match(await p.locator('[data-filter="off"]').innerText(),/^1\s*off$/);
    assert.equal(await refused(press(p,'off')),'OPT12 is already off');
    await press(p,'on').click();await ask.waitFor();
    assert.equal(await ask.locator('h2').innerText(),'Power on OPT12?','On asks too');
    await sleep(ARM);await goOf(ask,'on').dblclick();await ask.waitFor({state:'detached'});
    await sleep(400);assert.equal(sent.length,2,'a double click on the armed button switches once');
    await p.locator('.map-floor[data-key="opt12"]:not([data-off])').waitFor();
   }finally{await power('pdu1',2,'on');}
   // the same from the Power menu, and one outlet of the PDU's band
   await doubleClick(p,sent,'menu-1440',async()=>{await band(p).locator('[data-action="power"]').click();return menu(p,'Power off');},ask,goOf(ask,'off'));
   // … and from the Power menu of its window: the same question over it
   await band(p).locator('.d-more').click();await menu(p,'All details').click();
   const details=p.locator('[data-window="server"]');await details.locator('[data-action="power"]').click();await menu(p,'Power off').click();await ask.waitFor();
   assert.equal(await ask.locator('h2').innerText(),'Power off OPT12?');assert.equal(await focus(p),'Cancel');
   await cancel(ask);assert.ok(await details.isVisible(),'the window stays open');await focusIs(p,'Power','the menu\'s button');assert.deepEqual(sent,[]);
   const askOutlet=outletAsk(p),goOutlet=askOutlet.locator('[data-action="confirm"]');
   await p.goto(origin+'/?tab=lab&open=dev:pdu1&port=2');await bandOf(p,'PDU 01');await settled(p);
   await doubleClick(p,sent,'outlet-1440',async()=>press(p,'off'),askOutlet,goOutlet);
   try{
    await press(p,'off').click();await askOutlet.waitFor();
    assert.equal(await askOutlet.locator('h2').innerText(),'Power off OPT12 (PDU 01 outlet 2)?');
    assert.equal(await focus(p),'Cancel');
    await goOutlet.click();await sleep(100);assert.deepEqual(sent,[],'too early: nothing sent');
    await sleep(ARM);await goOutlet.click();await askOutlet.waitFor({state:'detached'});
    await says(p,'PDU 01 outlet 2 (OPT12) is off.').waitFor();
    assert.deepEqual(sent,[{url:'/api/pdus/pdu1/outlets/2/power',body:'{"action":"off"}'}]);
   }finally{await power('pdu1',2,'on');}
   // OPT14 is protected on the fixture (POWER_PROTECTED_OUTLETS=pdu1:4): the page learns it from GET /api/pdus/maintenance
   // and refuses Off before anything is sent
   const rules=await(await admin.c.request.get(origin+'/api/pdus/maintenance')).json();
   assert.equal(rules.protection,'ok','start the fixture with POWER_PROTECTED_OUTLETS=pdu1:4');assert.deepEqual(rules.protected,{pdu1:[4]});
   sent.length=0;
   await p.goto(origin+'/?tab=lab&srv=opt14');await bandOf(p,'OPT14');await settled(p);
   for(const a of ['off','cycle'])assert.equal(await refused(press(p,a)),'Outlet 4 is protected and is never switched off from here');
   await press(p,'off').click({force:true});await says(p,'Outlet 4 is protected').waitFor();
   assert.equal(await ask.count(),0,'a refused button asks nothing, it says why');
   await band(p).getByRole('button',{name:'PDU 01',exact:true}).click();await bandOf(p,'PDU 01');
   assert.match(await band(p).innerText(),/Outlet 4, OPT14\. On, 130 W, protected/);
   assert.equal(await refused(press(p,'off')),'Protected: it is never switched off from Lab Manager');
   assert.deepEqual(sent,[]);
   // a server on two PDUs (PSU1, PSU2) is one server: whole by default, "Only this feed" switches one outlet
   const l1=await labels('pdu1'),l2=await labels('pdu2');
   try{
    await setLabels('pdu1',{...l1,'3':'OPT99 (PSU1)'});await setLabels('pdu2',{...l2,'3':'OPT99 (PSU2)'});
    await p.goto(origin+'/?tab=lab&srv=opt99');await bandOf(p,'OPT99');await settled(p);
    const tile=p.locator('.map-floor[data-key="opt99"]');
    assert.equal(await tile.count(),1,'one server, not one per feed');
    assert.match(await band(p).innerText(),/Power, 2 feeds/);
    await press(p,'off').click();await ask.waitFor();
    assert.equal(await ask.locator('h2').innerText(),'Power off OPT99?','the title names the server, not a feed');
    assert.deepEqual((await ask.locator('.power-feed').allInnerTexts()).map(t=>t.replace(/\s+/g,' ')),['PDU 01 outlet 3 OPT99 (PSU1), in Rack-01 On, goes off','PDU 02 outlet 3 OPT99 (PSU2), in Rack-02 On, goes off']);
    assert.equal(await ask.getByRole('radio',{name:'Whole server, 2 feeds'}).isChecked(),true);
    await shot(p,'power-two-feeds');
    await sleep(ARM);await goOf(ask,'off').click();await ask.waitFor({state:'detached'});
    assert.deepEqual(sent.map(x=>x.url),['/api/pdus/pdu1/outlets/3/power','/api/pdus/pdu2/outlets/3/power'],'the whole server: both outlets');
    await p.locator('.map-floor[data-key="opt99"][data-off]').waitFor();
    sent.length=0;
    await press(p,'on').click();await ask.waitFor();
    await ask.getByRole('radio',{name:/Only this feed, OPT99 \(PSU1\)/}).check();
    assert.match(await ask.innerText(),/Only this feed is switched on\. PDU 02 outlet 3 stays off\./);
    assert.doesNotMatch(await ask.innerText(),/keeps its power/,'a feed that is off powers nothing');
    await sleep(ARM);await goOf(ask,'on').click();await ask.waitFor({state:'detached'});
    assert.deepEqual(sent.map(x=>x.url),['/api/pdus/pdu1/outlets/3/power'],'only this feed');
    await tile.locator('.map-w',{hasText:'1 of 2 off'}).waitFor();
    // PSU1 on, PSU2 off. Off for PSU1 alone says that it is the last power; On for PSU1 has nothing to do, which is no error
    await press(p,'off').click();await ask.waitFor();
    await ask.getByRole('radio',{name:/Only this feed/}).check();
    assert.match(await ask.innerText(),/This is the last feed with power\./);assert.match(await ask.innerText(),/OPT99 loses power at once\./);
    await cancel(ask);
    await press(p,'on').click();await ask.waitFor();
    assert.match(await ask.innerText(),/PDU 02 outlet 3[\s\S]*Off, goes on/);
    await ask.getByRole('radio',{name:/Only this feed/}).check();
    assert.equal(await ask.locator('.power-noop').innerText(),'OPT99 (PSU1) is already on');
    assert.equal(await goOf(ask,'on').getAttribute('aria-disabled'),'true');assert.equal(await ask.locator('[role="alert"]').count(),0,'"already on" is not an error');
    await shot(p,'power-only-this-feed');await cancel(ask);
    assert.equal(sent.length,1);
    // one feed from the server's window: named as a feed, with what keeps the server running
    await band(p).locator('.d-more').click();await menu(p,'All details').click();
    const win=p.locator('[data-window="server"]'),of=(id,action)=>win.locator(`li.srv-feed[data-feed="${id}"] [data-power="${action}"]`);
    await of('pdu2:3','on').click();await ask.waitFor();
    assert.equal(await ask.locator('h2').innerText(),'Power on feed OPT99 (PSU2) of OPT99?');
    await sleep(ARM);await goOf(ask,'on').click();await ask.waitFor({state:'detached'});
    await win.locator('li.srv-feed[data-feed="pdu2:3"][data-state="on"]').waitFor();
    await of('pdu1:3','off').click();await ask.waitFor();
    assert.equal(await ask.locator('h2').innerText(),'Power off feed OPT99 (PSU1) of OPT99?');
    assert.match(await ask.innerText(),/OPT99 keeps its power from PDU 02 outlet 3\./);assert.doesNotMatch(await ask.innerText(),/loses power/);
    await sleep(ARM);await goOf(ask,'off').click();await ask.waitFor({state:'detached'});
    await says(p,'OPT99 (PSU1) is off (PDU 01 · outlet 3); OPT99 is still powered by PDU 02 · outlet 3.').waitFor();
    assert.ok(await win.isVisible(),'the window stays open under the question');
    await p.keyboard.press('Escape');await win.waitFor({state:'detached'});
   }finally{
    await setLabels('pdu1',l1);await setLabels('pdu2',l2);await power('pdu1',3,'on');await power('pdu2',3,'on');
   }
   await p.close();
   // the same questions on phones: the Power menu of the sheet, and an outlet
   for(const [w,h] of [[390,844],[375,812]]){
    const m=await open(operator,{width:w,height:h,url:'/?tab=lab&srv=opt12'}),mp=posts(m);await bandOf(m,'OPT12');
    await doubleClick(m,mp,`menu-${w}`,async()=>{await band(m).locator('[data-action="power"]').click();return menu(m,'Power off');},question(m),goOf(question(m),'off'));
    await m.goto(origin+'/?tab=lab&open=dev:pdu1&port=2');await bandOf(m,'PDU 01');await settled(m);
    await doubleClick(m,mp,`outlet-${w}`,async()=>press(m,'off'),outletAsk(m),outletAsk(m).locator('[data-action="confirm"]'));
    await m.close();
   }
   // the account's old setting "do not ask before Power off" (confirm_power: false) never skips a question
   const me=await(await operator.c.request.get(origin+'/api/me')).json();
   const setPrefs=async values=>{const r=await operator.c.request.put(origin+'/api/me/preferences',{data:values,headers:H(operator)});assert.equal(r.status(),200,await r.text());};
   await setPrefs({...me.preferences,confirm_power:false});
   try{
    const q=await open(operator,{url:'/?tab=lab&srv=opt12'}),qp=posts(q);await bandOf(q,'OPT12');
    await press(q,'off').click();await question(q).waitFor();await cancel(question(q));
    await q.goto(origin+'/?tab=lab&open=dev:pdu1&port=2');await bandOf(q,'PDU 01');await settled(q);
    await press(q,'off').click();await outletAsk(q).waitFor();await cancel(outletAsk(q));
    assert.deepEqual(qp,[],'nothing is switched without the question');await q.close();
   }finally{await setPrefs(me.preferences);}
   passed.push('4 power: a Viewer has no switch; from the band, the Power menu and an outlet (1440, 390, 375) a double click sends nothing and leaves the question open; OPT12 off: Cancel focused, too early sends nothing, then one POST; On asks, a double click on it switches once; protected OPT14 refused with the reason on both ways; two feeds are one server (whole: 2 POSTs, only this feed: 1, the last feed with power, "already on"), a feed from the window says what keeps the server running; confirm_power=false still asks');
  }

  // ── 5. cooling units (Admin) ──
  if(run(5)){
   const p=await open(admin);
   const puts=[];p.on('request',r=>{if(r.method()==='PUT'&&r.url().endsWith('/api/chillers'))puts.push(r.postData());});
   const win=p.locator('[data-window="cooling"]'),dlg=p.locator('[data-dialog="cooling-move"]'),go=dlg.locator('[data-action="confirm-move"]');
   const place=()=>win.locator('[data-action="place"]');
   const show=async id=>{await p.goto(`${origin}/?tab=lab&open=cooling:${id}`);await win.waitFor();await settled(p);};
   const more=async name=>{await win.getByRole('button',{name:/^More for/}).click();await menu(p,name).click();};
   // two units on one floor: the floor counts the second, the band names both
   const slot=floor(p,'Rack-04',3).locator('.map-unit');
   assert.match(await slot.innerText(),/^Cooling\s+\+1/);assert.equal(await slot.locator('.map-xtra').getAttribute('title'),'Chiller-2');
   await select(p,'OPT43');assert.match(await band(p).locator('.d-units').innerText(),/Units on this floor, 2\s+Cooling\s+Cooling unit\s+And Chiller-2/);
   // what stands on no floor is named beside the map and in its rack
   assert.match((await p.locator('.map-key p').first().innerText()).replace(/\s+/g,' '),/^Not on a floor: Chiller-3 and 2 more$/);
   await rackOf(p,'Rack-04').locator('h2 button').click();await bandOf(p,'Rack-04');
   assert.match(await band(p).innerText(),/Saved outside its floors\s+–\s*Chiller-3\s+Cooling unit\s+Whole rack/);
   // Equipment lists every one, with its place
   await p.goto(origin+'/?tab=inventory&type=cooling');await p.locator('[data-uid]').first().waitFor();
   assert.equal(await p.locator('[data-uid]').count(),UNITS,'every cooling unit is listed');
   const row=name=>p.locator('[data-uid]',{hasText:name});
   assert.match(await row('Chiller-3').innerText(),/Rack-04/);assert.doesNotMatch(await row('צ׳ילר נייד').innerText(),/Rack-/);
   // Chiller-9 names Rack-99, which does not exist: the list and its window say so, and none offers it on the map
   await p.getByText('3 not on a floor or a shelf',{exact:true}).waitFor();
   assert.match(await row('Chiller-9').innerText(),/Rack-99 is not in the lab/);
   await shot(p,'cooling-list');
   await show('ch-lost');await win.getByText('Rack-99 is not in the lab any more. Move the cooling unit to where it stands now.',{exact:true}).waitFor();
   assert.equal(await win.locator('[data-action="show-on-map"]').count(),0);
   await win.getByRole('button',{name:/^More for/}).click();assert.equal(await menu(p,'Show on the map').count(),0);await p.keyboard.press('Escape');
   await p.goto(origin+'/?tab=inventory&type=cooling');await row('Chiller-3').waitFor();
   // by keyboard alone: from its name in the list to its window, to its move, to Rack-05 floor 2
   await row('Chiller-3').locator('[data-focus]').focus();await p.keyboard.press('Enter');await win.locator('h2',{hasText:'Chiller-3'}).waitFor();
   assert.equal(param(p,'open'),'cooling:ch4c');
   const tabTo=async(selector,max=30)=>{for(let i=0;i<max;i++){if(await p.evaluate(s=>!!document.activeElement?.matches(s),selector))return;await p.keyboard.press('Tab');}assert.fail(`Tab does not reach ${selector}, the focus is on "${await focus(p)}"`);};
   await tabTo('[data-action="move-cooling"]');await p.keyboard.press('Enter');await dlg.waitFor();
   assert.equal(await p.evaluate(()=>document.activeElement?.closest('label')?.textContent.trim()),'Place label','the field for a scanned label has the focus');
   assert.match(await dlg.innerText(),/Now in Rack-04, whole rack/);
   assert.deepEqual(await dlg.locator('[data-place^="Rack-05."]').evaluateAll(els=>els.map(e=>e.dataset.place)),['Rack-05.0','Rack-05.1','Rack-05.2','Rack-05.3','Rack-05.4'],'the whole rack and its four floors, no shelf 5 to 42');
   assert.equal(await go.isDisabled(),true,'nothing is chosen yet');
   await tabTo('[data-dialog="cooling-move"] [data-place]');
   const at=()=>p.evaluate(()=>document.activeElement?.dataset.place);
   for(let i=0;i<8&&!/^Rack-05/.test(await at());i++)await p.keyboard.press('ArrowRight');
   for(let i=0;i<6&&await at()!=='Rack-05.2';i++)await p.keyboard.press('ArrowDown');
   assert.equal(await at(),'Rack-05.2');await p.keyboard.press('Enter');
   assert.equal((await go.innerText()).trim(),'Move to Rack-05, floor 2');
   await shot(p,'cooling-move');
   await tabTo('[data-action="confirm-move"]');await p.keyboard.press('Enter');await dlg.waitFor({state:'detached'});
   assert.equal(puts.length,1,'one save');await expectUnit('ch4c',{rack:'Rack-05',u:2});
   await place().filter({hasText:'Rack-05, floor 2'}).waitFor();
   assert.notEqual(await focus(p),'body','the focus is in the window again');
   await undo(p,'Moved Chiller-3 to Rack-05, floor 2.');await says(p,'Chiller-3 is in Rack-04, whole rack again.').waitFor();
   await expectUnit('ch4c',{rack:'Rack-04',u:null});assert.equal(await unitCount(),UNITS);
   // off its floor it stays in the rack; Undo puts it back
   await show('ch4');assert.equal((await place().innerText()).trim(),'Rack-04, floor 3');
   await more('Take off the floor');await expectUnit('ch4',{rack:'Rack-04',u:null});
   await undo(p,'Cooling is in Rack-04 now, on no floor.');await expectUnit('ch4',{rack:'Rack-04',u:3});assert.equal(await unitCount(),UNITS);
   // the Hebrew unit to Rack-02 floor 1: the map draws it there, right to left
   await show('ch-free');assert.match(await win.innerText(),/No rack/);
   await win.locator('[data-action="move-cooling"]').click();await dlg.locator('[data-place="Rack-02.1"]').click();await go.click();await dlg.waitFor({state:'detached'});
   await expectUnit('ch-free',{rack:'Rack-02',u:1});
   await p.keyboard.press('Escape');await win.waitFor({state:'detached'});
   const heb=floor(p,'Rack-02',1).locator('.map-unit [dir="auto"]',{hasText:'צ׳ילר נייד'}).first();await heb.waitFor();
   assert.equal(await heb.evaluate(e=>getComputedStyle(e).direction),'rtl');
   // an old number (6, above floor 4) that another session saves arrives by itself. It is shown, not hidden and not
   // changed: nothing moves until a place is chosen
   await rackOf(p,'Rack-02').locator('h2 button').click();await bandOf(p,'Rack-02');
   await setUnit('ch-free',{u:6});
   const outside=band(p).locator('.d-place',{hasText:'צ׳ילר נייד'});await outside.filter({hasText:'U 6'}).waitFor({timeout:20000});
   assert.equal(await p.locator('[data-floor^="Rack-02."]').count(),4,'no floor is drawn for it');
   await outside.click();await win.waitFor();
   assert.match(await win.innerText(),/Rack-02, U 6[\s\S]*Rack-02 has no floor 6\. The old number is kept until it is moved\./);
   await win.locator('[data-action="move-cooling"]').click();await dlg.waitFor();
   assert.match(await dlg.innerText(),/Now in Rack-02, U 6/);assert.equal(await go.isDisabled(),true);
   await dlg.locator('[data-place="Rack-03.2"]').click();assert.equal((await go.innerText()).trim(),'Move to Rack-03, floor 2');
   await shot(p,'cooling-old-number');await cancel(dlg);await expectUnit('ch-free',{rack:'Rack-02',u:6},'only looked at: still 6');
   // an Undo that came too late changes nothing
   await more('Take off the floor');await expectUnit('ch-free',{rack:'Rack-02',u:null});
   await setUnit('ch-free',{u:7});
   await undo(p,'צ׳ילר נייד is in Rack-02 now, on no floor.');await says(p,'Not undone: צ׳ילר נייד was changed again meanwhile.').waitFor();
   await expectUnit('ch-free',{rack:'Rack-02',u:7},'the change of the other session is kept');assert.equal(await unitCount(),UNITS);
   // every save is kept; the newest version is the list before the other session's change
   await p.goto(origin+'/?tab=inventory&type=cooling');await p.locator('[data-uid]').first().waitFor();
   await p.locator('[data-action="more"]').click();await menu(p,'Earlier places of the cooling units').click();
   const past=p.locator('[data-dialog="cooling-history"]'),newest=past.locator('li[data-revision]').first();await newest.waitFor();
   assert.match(await newest.innerText(),/changed: צ׳ילר נייד/);
   const rev=await newest.getAttribute('data-revision');
   await shot(p,'cooling-history');
   await newest.getByRole('button',{name:/^Restore the places of/}).click();
   await newest.locator('.eq-ask').getByRole('button',{name:'Restore',exact:true}).click();
   await past.locator('[role="status"]',{hasText:'The cooling units are where they were on'}).waitFor();
   await expectUnit('ch-free',{rack:'Rack-02',u:null},'the restored version');assert.equal(await unitCount(),UNITS);
   await past.getByRole('button',{name:'Close',exact:true}).last().click();await past.waitFor({state:'detached'});
   passed.push(`5b earlier places: version ${rev} put back from the list, no unit lost`);
   // a rename keeps an old number (99 is no floor and no U)
   await setUnit('ch-free',{u:99});
   const rename=async name=>{await win.locator('[data-action="rename-cooling"]').click();await win.getByLabel('Name',{exact:true}).fill(name);await p.keyboard.press('Enter');};
   await show('ch-free');await rename('QA-Rename-99');await says(p,'to QA-Rename-99.').waitFor();
   await expectUnit('ch-free',{rack:'Rack-02',u:99},'a rename keeps the saved 99');assert.equal((await unitOf('ch-free')).name,'QA-Rename-99');
   // … and a unit in no rack has no floor to be taken off, whatever number it was saved with
   await setUnit('ch-free',{rack:null,u:5});
   await show('ch-free');assert.equal((await place().innerText()).trim(),'No rack');
   await win.getByRole('button',{name:/^More for/}).click();assert.equal(await p.locator('.k-pop').getByRole('menuitem',{name:/Take off|Show on the map/}).count(),0);await p.keyboard.press('Escape');
   await rename('צ׳ילר נייד');await says(p,'to צ׳ילר נייד.').waitFor();
   await expectUnit('ch-free',{rack:null,u:null},'a unit in no rack has no number');assert.equal((await unitOf('ch-free')).name,'צ׳ילר נייד');
   assert.equal(await unitCount(),UNITS);
   await p.close();
   passed.push('5c a rename keeps the old number 99 of a unit in a rack; a unit in no rack has nothing to be taken off');
   passed.push('5 cooling units: two on one floor (+1, both named in the band), what stands on no floor named beside the map and in its rack, all of them in Equipment; Chiller-3 to Rack-05 floor 2 by keyboard alone (one PUT), Undo; off its floor and back; the Hebrew one drawn right to left; an old U 6 arrives by itself, is shown and kept until a place is chosen; a late Undo refused; no unit lost');
  }

  // ── 6. keyboard and focus ──
  if(run(6)){
   const p=await open(operator);
   // Tab: the search, the counts, the map, the band
   await p.getByRole('combobox',{name:'Search the lab'}).focus();
   const order=[];
   for(let i=0;i<60&&order[order.length-1]!=='band';i++){await p.keyboard.press('Tab');const k=await p.evaluate(()=>{const a=document.activeElement;return a.closest('.lab-filters')?'counts':a.closest('.map-floor')?'floor':a.closest('.dock')?'band':'';});if(k&&!order.includes(k))order.push(k);}
   assert.deepEqual(order,['counts','floor','band']);
   // the arrows walk the floors and the shelves beside them; what they reach is selected, in the address too
   await p.mouse.click(5,400);
   const walk=async(key,name)=>{await p.keyboard.press(key);await bandOf(p,name);await focusIs(p,name,`after ${key}`);};
   await walk('ArrowRight','OPT11');await walk('ArrowRight','OPT21');await walk('ArrowDown','OPT22');await walk('ArrowLeft','OPT12');
   assert.equal(param(p,'srv'),'opt12');
   // one Back closes the details, however many floors the arrows passed; the focus stays, and they go on from there
   await p.goBack();await p.locator('.dock[data-dock="list"]').waitFor();assert.equal(param(p,'srv'),null);await focusIs(p,'OPT12','after Back');
   await walk('ArrowRight','OPT22');
   // Enter opens its console (OPT12 has a port) over the page. The keys are the console's then; Back is the lab with the
   // same floor selected and focused
   const screen=p.locator('[data-console-pane]');
   await walk('ArrowLeft','OPT12');await p.keyboard.press('Enter');await screen.waitFor();
   assert.equal(await screen.getAttribute('aria-label'),'Console of OPT12');
   await p.keyboard.press('ArrowRight');await p.keyboard.press('ArrowDown');await sleep(300);
   assert.equal(param(p,'srv'),'opt12','the arrows do not walk the map under the console');
   await p.goBack();await screen.waitFor({state:'detached'});await bandOf(p,'OPT12');await focusIs(p,'OPT12','after the console');
   await walk('ArrowRight','OPT22');await walk('ArrowLeft','OPT12');
   // × and Escape give the focus back to what was selected, also from inside the band and from a row of its list
   await p.getByRole('button',{name:'Close the details'}).click();await focusIs(p,'OPT12','after ×');
   await select(p,'OPT12');await band(p).locator('[data-action="power"]').focus();await close(p);await focusIs(p,'OPT12','after Escape in the band');
   await band(p).locator('.d-nm',{hasText:'OPT72'}).click();await bandOf(p,'OPT72');await focusIs(p,'OPT72','a row of the list');
   await walk('ArrowDown','OPT73');
   await band(p).locator('[data-action="move"]').click();await p.locator('.dock[data-dock="ask"]').waitFor();await focusIs(p,'OPT73','Move');
   await p.keyboard.press('Escape');await bandOf(p,'OPT73');await focusIs(p,'OPT73','Escape ends the move only');
   await close(p);
   // a rack: its own address, Back closes it and the focus is on its name again
   await rackOf(p,'Rack-04').locator('h2 button').click();await bandOf(p,'Rack-04');
   assert.equal(param(p,'open'),'rack:Rack-04');await shot(p,'rack');
   await p.goBack();await p.locator('.dock[data-dock="list"]').waitFor();await focusIs(p,'Rack-04','Back from a rack');assert.equal(param(p,'open'),null);
   // the window and the question over it keep Tab inside, and Escape closes one at a time
   await select(p,'OPT41');await band(p).locator('.d-more').click();await menu(p,'All details').click();
   const win=p.locator('[data-window="server"]');await win.locator('h2',{hasText:'OPT41'}).waitFor();await win.locator('li.srv-feed').first().waitFor();
   await shot(p,'server-window');
   for(let i=0;i<30;i++){await p.keyboard.press('Tab');assert.ok(await win.evaluate(d=>d.contains(document.activeElement)),'Tab stays in the window');}
   const off=win.getByRole('button',{name:'Off, PDU 04 outlet 1',exact:true}),ask=question(p);
   await off.click();await ask.waitFor();
   for(let i=0;i<10;i++){await p.keyboard.press('Tab');assert.ok(await ask.evaluate(d=>d.contains(document.activeElement)),'Tab stays in the question');}
   await p.keyboard.press('Escape');await ask.waitFor({state:'detached'});
   assert.ok(await win.isVisible(),'Escape closed only the question');await focusIs(p,'Off, PDU 04 outlet 1','after the question');
   await p.keyboard.press('Escape');await win.waitFor({state:'detached'});await focusIs(p,'More for OPT41','after the window');
   // the unit under a server: its window opens over the page, the selection stays
   await select(p,'OPT42');const openUnit=band(p).locator('[data-action="open-unit"]'),unit=p.locator('[data-window="unit"]');
   await openUnit.focus();await p.keyboard.press(' ');await unit.locator('h2',{hasText:'Switch 04'}).waitFor();
   await p.keyboard.press('Escape');await unit.waitFor({state:'detached'});await bandOf(p,'OPT42');await focusIs(p,'Open','after the unit');
   // what waits for a save is disabled, and has the focus again after it: the owner is changed by keyboard, and put back …
   await select(p,'OPT32');const owner=band(p).locator('[data-action="owner"]');
   await owner.focus();await p.keyboard.press('Enter');const person=await focus(p);await p.keyboard.press('Enter');
   await band(p).locator('.d-line .d-f1',{hasText:person}).waitFor();await focusIs(p,'Change','after the owner was saved');
   await p.keyboard.press('Enter');await p.keyboard.press('End');await p.keyboard.press('Enter');
   await band(p).locator('.d-line .d-f1',{hasText:'No owner'}).waitFor();await focusIs(p,'Set owner','after it was cleared');
   // … and a new server that could not be added keeps what was typed (OPT64's floor is free for a moment)
   const l6=await labels('pdu6');
   try{
    await setLabels('pdu6',{...l6,'4':''});
    await p.goto(origin+'/?tab=lab&open=floor:Rack-06.4');const name=band(p).getByLabel('Name',{exact:true});await name.waitFor();await settled(p);
    await band(p).locator('[data-chips="outlet"] button').first().click();await name.fill('QA64');
    await p.route('**/api/**',r=>r.request().method()==='GET'?r.fallback():r.fulfill({status:500,contentType:'application/json',body:'{"detail":"fixture failure"}'}));
    await name.press('Enter');await band(p).locator('[role="alert"]',{hasText:'Nothing was added: fixture failure'}).waitFor();
    await focusIs(p,'Name','after the server was not added');assert.equal(await name.inputValue(),'QA64');
    await p.unroute('**/api/**');
   }finally{await setLabels('pdu6',l6);}
   // old links of the Racks page
   await p.goto(origin+'/?tab=racks&rack=Rack-04');await bandOf(p,'Rack-04');
   assert.deepEqual([param(p,'tab'),param(p,'open'),param(p,'rack')],['lab','rack:Rack-04',null]);
   await p.goto(origin+'/?tab=racks&item=ci-4');await unit.locator('h2',{hasText:'Switch 04'}).waitFor({timeout:20000});
   assert.deepEqual([param(p,'tab'),param(p,'open'),param(p,'item')],['lab','unit:ci-4',null]);
   // an address of something that is not here says so, in the words of the page
   for(const [url,name,says] of [['srv=opt999','opt999','No server has this name now'],['open=rack:Rack-99','Rack-99','No rack has this name now'],['open=floor:Rack-99.2','Rack-99, floor 2','There is no such floor'],['open=dev:pdu99','pdu99','No PDU or KVM has this id now']]){
    await p.goto(`${origin}/?tab=lab&${url}`);await bandOf(p,name);
    assert.equal((await band(p).locator('.d-who [role="status"]').innerText()).trim(),says,url);
   }
   await p.getByRole('button',{name:'Close',exact:true}).click();await p.locator('.dock[data-dock="list"]').waitFor();assert.equal(param(p,'open'),null);
   await p.close();
   passed.push('6 keyboard: Tab goes search, counts, floors, band; the arrows select floor by floor, one Back closes the details and they go on from there; Enter opens the console; ×, Escape and Back give the focus back; a rack has its address; Tab stays in the window and the question, Escape closes one at a time; after a save, or one that failed, the focus is where it was; old links (?rack=, ?item=) open the same things; an address of something that is gone says so');
  }

  // ── 7. text size and contrast ──
  if(run(7)){
   const p=await open(admin);
   // Colours are read once no CSS transition runs; a problem that is still there half a second later is real.
   const still=()=>p.waitForFunction(()=>!document.getAnimations().some(a=>a instanceof CSSTransition&&a.playState==='running'),null,{timeout:5000}).catch(()=>{});
   const check=async label=>{
    let bad=[];for(let i=0;i<2&&(i===0||bad.length);i++){if(i)await sleep(500);await still();bad=await p.evaluate(()=>{
     const lum=c=>{const [r,g,b]=c.map(v=>{v/=255;return v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4;});return 0.2126*r+0.7152*g+0.0722*b;};
     const rgb=s=>{const m=s.match(/rgba?\(([^)]+)\)/);if(!m)return null;const p=m[1].split(/[ ,/]+/).filter(Boolean).map(Number);return p.length>3&&p[3]===0?null:p.slice(0,3);};
     const bg=el=>{for(let e=el;e;e=e.parentElement){const c=rgb(getComputedStyle(e).backgroundColor);if(c)return c;}return [16,20,16];};
     const out=[];
     for(const root of document.querySelectorAll('header.sh-bar, main, [data-window], [role="dialog"], [role="alertdialog"], .k-pop')){const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;while((n=w.nextNode())){
      const t=n.textContent.trim();if(!t)continue;const el=n.parentElement;
      if(el.closest('[aria-disabled="true"], :disabled, [hidden], .k-sr, option, select'))continue;
      const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;
      const cs=getComputedStyle(el),size=parseFloat(cs.fontSize),fg=rgb(cs.color);if(!fg||!size||cs.visibility==='hidden')continue;
      const L1=lum(fg),L2=lum(bg(el)),ratio=(Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05),large=size>=24||(size>=18.66&&Number(cs.fontWeight)>=700);
      if(size<11)out.push(`${t.slice(0,30)}: ${size}px`);
      if(ratio<(large?3:4.5))out.push(`${t.slice(0,30)}: ${ratio.toFixed(2)}:1 (${cs.color} on ${bg(el)}, ${String(el.className).slice(0,30)})`);
     }}
     return [...new Set(out)].slice(0,20);
    });}
    assert.deepEqual(bad,[],`${label}: text size and contrast`);
   };
   await check('the map and what needs a look');
   await select(p,'OPT41');await band(p).locator('h2').hover();await check('a server');
   for(const tone of ['warn','bad']){await floor(p,'Rack-04',1).evaluate((e,t)=>{e.dataset.tone=t;},tone);await floor(p,'Rack-04',1).hover();await check(`a floor in ${tone} under the pointer`);}
   await floor(p,'Rack-04',1).evaluate(e=>{delete e.dataset.tone;});
   await band(p).locator('.d-more').click();await check('a menu');await p.keyboard.press('Escape');
   await p.locator('[data-device="pdu1"]').click();await bandOf(p,'PDU 01');await band(p).locator('.d-cell[data-n="2"]').click();await check('a PDU');
   await rackOf(p,'Rack-04').locator('h2 button').click();await bandOf(p,'Rack-04');await check('a rack');await close(p);
   await p.getByRole('button',{name:'Connections',exact:true}).click();await p.locator('.map-con').first().waitFor();await check('Connections');
   await p.getByRole('button',{name:'Table',exact:true}).click();await p.locator('tr[data-row]').first().waitFor();await check('the table');
   await p.goto(origin+'/?tab=lab&srv=opt41&sec=full');await p.locator('[data-window="server"] li.srv-feed').first().waitFor();await check('the window of a server');
   await p.locator('[data-window="server"] [data-power="off"]').first().click();await question(p).waitFor();await check('the power question');await cancel(question(p));
   await p.goto(origin+'/?tab=lab&open=cooling:ch4c');await p.locator('[data-window="cooling"]').waitFor();await p.locator('[data-action="move-cooling"]').click();
   await p.locator('[data-dialog="cooling-move"] [data-place]').first().waitFor();await check('the move of a cooling unit');
   await p.setViewportSize({width:375,height:812});await p.goto(origin+'/?tab=lab&srv=opt41');await bandOf(p,'OPT41');await settled(p);await check('a phone');
   await p.close();
   passed.push('7 contrast: every visible text of the bar, the line, the map, the band (server, PDU, rack, list), menus, Connections, the table, the windows and the questions is 11 px or more and 4.5:1 (3:1 large)');
  }

  // ── 8. right-to-left names ──
  if(run(8)){
   const NAME='שרת בדיקה 44',l4=await labels('pdu4');
   const rtl=async(loc,label)=>{await loc.first().waitFor();assert.deepEqual(await loc.first().evaluate(e=>[e.getAttribute('dir'),getComputedStyle(e).direction]),['auto','rtl'],label);};
   try{
    await setLabels('pdu4',{...l4,'4':NAME});
    const p=await open(operator);
    const name=floor(p,'Rack-04',4).locator('.map-nm');await rtl(name,'on the map');
    await name.click();await rtl(p.locator('.dock h2 [dir]',{hasText:NAME}),'in the band');
    await p.locator('[data-device="pdu4"]').click();await bandOf(p,'PDU 04');await rtl(band(p).locator('.d-cell[data-n="4"] strong'),'on its outlet');
    await rackOf(p,'Rack-04').locator('h2 button').click();await bandOf(p,'Rack-04');await rtl(band(p).locator('.d-place b',{hasText:NAME}),'in its rack');
    await p.getByRole('button',{name:'Table',exact:true}).click();await rtl(p.locator('tr[data-row] th [dir]',{hasText:NAME}),'in the table');
    await p.close();
   }finally{await setLabels('pdu4',l4);}
   passed.push('8 rtl: a Hebrew server name reads right to left on the map, in the band, on its outlet, in its rack and in the table');
  }

  // ── 9. nothing lies over a floor or a button: the assistant is in the bar, messages keep to the free corner ──
  if(run(9)){
   for(const [w,h] of [[1440,900],[375,812]]){
    const p=await open(operator,{width:w,height:h,url:'/?tab=lab&srv=opt14'});await bandOf(p,'OPT14');
    const covered=()=>p.evaluate(()=>[...document.querySelectorAll('.map-floor,.map-dev,.map-shelf,.lab-line button,.dock button')].filter(e=>{
     const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
     if(!r.width||x<0||x>innerWidth||y<0||y>innerHeight)return false;
     const top=document.elementFromPoint(x,y);
     return !(e.contains(top)||top?.closest('[data-floor]')===e||(e.matches('.map-floor,.map-dev,.map-shelf')&&innerWidth<1181&&top?.closest('.dock')));      // the phone's sheet lies over what is below the racks
    }).map(e=>e.getAttribute('aria-label')||e.dataset.floor||e.textContent.trim()));
    assert.deepEqual(await covered(),[],`${w}: every floor and button can be pressed`);
    if(w===1440){                                          // a message is over none of them either
     await band(p).locator('[data-power="off"]').click({force:true});await says(p,'Outlet 4 is protected').waitFor();
     assert.deepEqual(await covered(),[],'with a message on the screen');
     // FINDING: that message lies over the end of the search field and the account menu in the bar (at 1440 px). When the
     // messages have their one place, add .sh-bar to what is looked at here.
    }
    await p.close();
   }
   passed.push('9 nothing lies over a floor, a PDU or a button of the page (1440 with a message on the screen, 375)');
  }

  // ── 11. dragging: a server onto another floor opens the previewed move; nothing is saved until it is confirmed ──
  if(run(11)){
   const p=await open(admin);
   const layoutOf=async url=>{const g=await admin.c.request.get(origin+url);return {data:await g.json(),etag:g.headers()['etag']};};
   const keptLayout={};for(const url of ['/api/rack-positions','/api/rack-slots','/api/rack-overrides'])keptLayout[url]=(await layoutOf(url)).data;
   const keptLabels=await labels('pdu1');
   const writes=[];p.on('request',r=>{if(['POST','PUT','PATCH','DELETE'].includes(r.method())&&r.url().startsWith(origin+'/api/')&&!/"dry_run":\s*true/.test(r.postData()||''))writes.push(`${r.method()} ${r.url().slice(origin.length)}`);});
   const tile=key=>p.locator(`[data-key="${key}"] [data-focus]`),dlg=p.locator('[data-dialog="server-move"]'),go=dlg.locator('[data-action="confirm-move"]');
   // a double click on a server selects it: no rename field, nothing is sent
   await tile('opt12').dblclick();await bandOf(p,'OPT12');await sleep(300);
   assert.equal(await p.locator('.lab input').count(),0,'no field to rename it opens');
   // onto a free shelf: a move, only shown
   await tile('opt14').dragTo(floor(p,'Storage-Main',5));await dlg.waitFor();
   assert.match(await dlg.locator('h2').innerText(),/^Move OPT14/);assert.equal(await dlg.getAttribute('data-mode'),'move');
   await p.locator('[data-dialog="server-move"] [data-action="confirm-move"]:not([disabled])').waitFor({timeout:15000});
   await cancel(dlg);await bandOf(p,'OPT14');
   // onto its own floor: nothing
   await tile('opt14').dragTo(floor(p,'Rack-01',4));await sleep(300);assert.equal(await dlg.count(),0);
   assert.deepEqual(writes,[],'neither the drags nor the double click saved anything');
   let swapped=false;
   try{
    await tile('opt14').dragTo(floor(p,'Rack-01',1));await dlg.waitFor();
    assert.equal(await dlg.locator('h2').innerText(),'Swap OPT14 and OPT11');
    await p.locator('[data-dialog="server-move"] [data-action="confirm-move"]:not([disabled])').waitFor({timeout:15000});
    // the outlet and the console port stay with the floor, so each server gets the other's
    const now=key=>dlg.locator(`tbody[data-server="${key}"] tr[data-what="outlet"] [data-new]`).innerText();
    assert.match(await now('opt14'),/PDU 01 outlet 1/);assert.match(await now('opt11'),/PDU 01 outlet 4/);
    await shot(p,'swap');assert.deepEqual(writes,[],'the preview saves nothing');
    const done=p.waitForResponse(r=>r.url().endsWith('/api/devices/move-server')&&!JSON.parse(r.request().postData()||'{}').dry_run);
    await go.click();const applied=await done;
    assert.equal(applied.status(),200);swapped=true;
    const body=JSON.parse(applied.request().postData());
    assert.equal(body.units_follow,true,'the units move with their server');assert.equal('rack_items' in body,false,'and the backend moves them, not this page');
    await dlg.waitFor({state:'detached'});
    await p.locator('[data-floor="Rack-01.1"][data-key="opt14"]').waitFor();await p.locator('[data-floor="Rack-01.4"][data-key="opt11"]').waitFor();
    const now1=await labels('pdu1');assert.deepEqual([now1['1'],now1['4']],['OPT14','OPT11']);
   }finally{
    if(swapped){const r=await admin.c.request.post(origin+'/api/devices/move-server',{data:{server:'OPT14',target_server:'OPT11',swap:true},headers:H(admin)});assert.equal(r.status(),200,await r.text());}
    for(const url of Object.keys(keptLayout)){const {etag}=await layoutOf(url);const r=await admin.c.request.put(origin+url,{data:keptLayout[url],headers:H(admin,etag)});assert.equal(r.status(),200,await r.text());}
    assert.deepEqual(await labels('pdu1'),keptLabels,'the names on PDU 01 are back');
   }
   await p.close();
   passed.push('11 dragging: OPT14 onto a free shelf opens the previewed move, onto its own floor nothing; onto OPT11 the swap, which gives each the other\'s outlet, saves only on its button and sends units_follow and no rack_items (put back); a double click on a server sends nothing');
  }

  // ── 12. an Operator, another session, and a unit that is deleted ──
  if(run(12)){
   const p=await open(operator);
   // the unit named beside the map: an Operator moves it, but does not delete it
   await p.locator('.map-key').getByRole('button',{name:'Chiller-3',exact:true}).click();
   const win=p.locator('[data-window="cooling"]'),dlg=p.locator('[data-dialog="cooling-move"]');await win.locator('h2',{hasText:'Chiller-3'}).waitFor();
   await win.locator('[data-action="move-cooling"]').click();await dlg.waitFor();await shot(p,'operator-move-cooling');await cancel(dlg);
   await win.getByRole('button',{name:/^More for/}).click();assert.match(await p.locator('.k-pop').innerText(),/Delete\s+Needs the Admin role/);await p.keyboard.press('Escape');
   await p.keyboard.press('Escape');await win.waitFor({state:'detached'});
   // another session moves a unit from floor 3 to 4 while this page is open: the map shows it by itself; a move from
   // there is undone to there, not to where the page first saw it
   const unitAt=n=>floor(p,'Rack-05',n).locator('.map-unit',{hasText:'Cooling'});await unitAt(3).waitFor();
   await setUnit('ch5',{u:4});
   try{
    await unitAt(4).waitFor({timeout:20000});await unitAt(3).waitFor({state:'detached'});
    await select(p,'OPT54');await band(p).locator('[data-action="open-unit"]').click();await win.waitFor();
    assert.equal((await win.locator('[data-action="place"]').innerText()).trim(),'Rack-05, floor 4');
    await win.locator('[data-action="move-cooling"]').click();await dlg.locator('[data-place="Rack-01.2"]').click();
    await dlg.locator('[data-action="confirm-move"]').click();await dlg.waitFor({state:'detached'});
    await expectUnit('ch5',{rack:'Rack-01',u:2});
    await undo(p,'Moved Cooling to Rack-01, floor 2.');
    await expectUnit('ch5',{rack:'Rack-05',u:4},'Undo goes back to the other session\'s floor 4');
   }finally{await setUnit('ch5',{rack:'Rack-05',u:3});}
   assert.equal(await unitCount(),UNITS);await p.close();
   // a unit is deleted from its window, after the one question for every delete (Cancel focused, never the browser's own);
   // the message's Undo brings it back
   const a=await open(admin);
   const writes=[];a.on('request',r=>{if(['PUT','POST'].includes(r.method())&&/\/api\/(rack-items|lab\/delete)/.test(r.url())&&!/dry_run/.test(r.postData()||''))writes.push(r.url());});
   const itemsNow=async()=>Object.values(await(await admin.c.request.get(origin+'/api/rack-items')).json()).flat().map(i=>i.id);
   const switch01=floor(a,'Rack-01',2).locator('.map-unit',{hasText:'Switch 01'}),uw=a.locator('[data-window="unit"]'),del=a.locator('[data-dialog="delete"]'),go=del.locator('[data-action="delete"]');
   const askDelete=async()=>{await uw.getByRole('button',{name:/^More for/}).click();await menu(a,'Delete').click();await a.locator('[data-dialog="delete"] [data-action="delete"]:not([disabled])').waitFor({timeout:15000});};
   await select(a,'OPT12');await band(a).locator('[data-action="open-unit"]').click();await uw.locator('h2',{hasText:'Switch 01'}).waitFor();
   await askDelete();
   assert.equal((await go.innerText()).trim(),'Delete Switch 01');assert.equal(await focus(a),'Cancel');
   await shot(a,'delete-unit');await cancel(del);assert.deepEqual(writes,[],'Cancel deletes nothing');
   await askDelete();await go.click();
   const deleted=says(a,'Deleted Switch 01');await deleted.waitFor({timeout:15000});await uw.waitFor({state:'detached'});
   await switch01.waitFor({state:'detached',timeout:10000});assert.equal((await itemsNow()).includes('ci-1'),false);
   await deleted.getByRole('button',{name:'Undo'}).click();await says(a,'Restored Switch 01').waitFor({timeout:15000});
   await switch01.waitFor({timeout:10000});assert.equal((await itemsNow()).includes('ci-1'),true);
   await a.close();
   passed.push('12 an Operator moves a cooling unit from beside the map (its delete needs an Admin); another session\'s move arrives by itself and Undo goes back to it; Switch 01 is deleted from its window after the question (Cancel focused, Cancel deletes nothing) and the message\'s Undo brings it back');
  }

  // ── 10. pictures ──
  if(run(10)){
   const p=await open(admin,{url:'/?tab=lab&view=table'});await shot(p,'table-1440');
   await p.goto(origin+'/?tab=lab&under=connections');await p.locator('.map-con').first().waitFor();await settled(p);await shot(p,'connections-1440');await p.close();
   const m=await open(admin,{width:375,height:812,url:'/?tab=lab&view=table'});await shot(m,'table-375');await m.close();
   passed.push('10 pictures');
  }

  assert.equal(nativeDialogs,0,'no native confirm or alert');
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed,seconds:Math.round(process.uptime()),screenshots:SHOTS},null,1));
 }catch(e){                                                // what was on the screen when it failed
  let n=0;for(const p of browser.contexts().flatMap(c=>c.pages()))await p.screenshot({path:path.join(SHOTS,`failed-${++n}.png`),timeout:5000}).catch(()=>{});
  throw e;
 }finally{
  for(const c of cleanups.reverse())await c().catch(e=>{console.error('cleanup',e.message);process.exitCode=1;});
  await Promise.race([browser.close(),sleep(15000)]);          // closing Edge can take a minute here
 }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>process.exit());
