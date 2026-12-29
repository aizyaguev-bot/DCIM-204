// Live sync and "everything moves with the server" (the owner's rules, 2026-11-10). Two browser contexts: context 1
// (Admin) makes the changes, context 2 (Operator) only watches its open pages: the Lab page as map and as table,
// Equipment with the window of PDU 03 open, Power with the window of OPT14 open, the Ping monitor and the lab display.
// Each of them must show each change within LIVE_MS of the save, without a reload, while an open edit form keeps what
// was typed in it.
//
// The PDU outlet and KVM port belong to the FLOOR: a server that lands on a floor takes over that floor's outlet and
// port (the labels are rewritten; the PDU and KVM devices never move), and the units on the floor it leaves go with it.
// On the map a server is dragged, or Move in the details band and then a click on a place; both open the move dialog,
// which shows what changes (now / after) and saves with units_follow (the server moves the units).
// Checks: (1) a swap inside Rack-01 that takes a floor's units along: the dialog previews the outlets and console ports
// and "Switch 01 goes along", ONE POST /api/devices/move-server with units_follow (no rack_items), no other write; PDU
// outlet and KVM port labels swapped, PDU / KVM devices and the 3D twin data unchanged; (2) the same with "Move the units
// on this floor with the server" cleared: the units stay; (3) a swap between racks; (4) Move in the band, then a click on
// an empty storage shelf: "Outlet that feeds shelf 9" keeps its outlet by default (also on the lab display); (5) a move
// from a list onto an empty floor whose PDU outlet is labelled "empty": that outlet is chosen, the KVM port stays, and an
// "empty" key in rack_slots is cleaned out; (5b) a change elsewhere between the preview and Confirm: 409, nothing at all
// was written (the units travel in the refused request), the dialog stays open and previews again; (6) a unit move and an
// owner change, and the 3D twin's message (only while the twin is switched on); (7) an open unit window in context 2 keeps
// its typed text, also when the same field was changed elsewhere; (8) a swap made in the server window and its Undo;
// (9) maintenance of PDU 03, started and ended from each of its three places (the Power page, the PDU's window, the
// details band). Everything is undone and checked.
//
// Fixture: tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1 (run.mjs sets it); needs the backend change feed
// (GET /api/changes). Only fixture data is touched; no live site or hardware.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {isDeepStrictEqual}=require('node:util');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const origin=process.env.DCIM_PREVIEW_URL||'http://127.0.0.1:8930';
const PASSWORD='test-password-123';
const LIVE_MS=Number(process.env.LIVE_MS||4000);
const TWIN_MS=Number(process.env.TWIN_MS||8000);
// The 3D twin is switched off: its part of (6) runs again when TWIN_ENABLED is true (the fixture needs TWIN_ENABLED=1 then).
const TWIN=/export const TWIN_ENABLED = true;/.test(readFileSync(join(__dirname,'../../frontend/src/twinLinks.js'),'utf8'));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'});
 const errors=[],passed=[],cleanups=[],timings={},answers={};
 async function session(username){
  const c=await browser.newContext({viewport:{width:1440,height:900}});
  await c.addInitScript(()=>{try{localStorage.setItem('dcim.seenVersion','LOCAL PREVIEW - TEST DATA');}catch{}});
  await c.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  const login=await c.request.post(origin+'/api/auth/login',{data:{username,password:PASSWORD}});
  assert.equal(login.status(),200,`${username} login`);
  return {c,csrf:(await login.json()).csrf_token,username};
 }
 const MAP_READY='[data-map] .map-floor[data-key]';
 async function open(s,url,{width=1440,height=900,ready=MAP_READY}={}){
  const p=await s.c.newPage();
  await p.setViewportSize({width,height});
  p.on('pageerror',e=>errors.push(`${s.username} ${url}: ${e.message}`));
  p.on('dialog',d=>{errors.push(`native dialog: ${d.message()}`);d.dismiss().catch(()=>{});});
  await p.goto(origin+url);
  await p.locator(ready).first().waitFor({timeout:30000}).catch(async e=>{throw new Error(`${url} did not open. ${errors.join('; ')} The page: ${(await p.locator('body').innerText()).slice(0,400)}\n${e.message}`);});
  // A marker that only a reload or a navigation would lose.
  await p.evaluate(()=>{window.__liveMarker='kept';});
  return p;
 }
 const kept=async p=>p.evaluate(()=>window.__liveMarker==='kept');
 // The limits are for the site. While this computer is busy with other work every page is late, and the fixture's smallest
 // answer tells it: a few ms, or a hundred. So a change whose time counts waits until the fixture answers about as fast as
 // before any page was open (6 s at most), the time of its answers is printed for every step, and a missed limit names it.
 let asker=null,rest=0;                                       // the session that asks (context 1), and its time without a page
 const middle=list=>[...list].sort((a,b)=>a-b)[list.length>>1];
 const ping=async()=>{const t=Date.now();await asker.c.request.get(origin+'/api/changes');return Date.now()-t;};
 async function calm(){for(let quick=0,end=Date.now()+6000;quick<3&&Date.now()<end;await sleep(100))quick=await ping()<2*rest+20?quick+1:0;}
 // Reads every place of a page until it says what it should: checks {name: [read, want]}, want a value or a RegExp. The
 // time counts from `since` (the moment the change was saved), and every one of them has to be there within the limit.
 async function shows(what,since,checks,limit=LIVE_MS){
  const late=[],took=[];let over=false;
  const asking=(async()=>{while(!over){took.push(await ping());await sleep(250);}})();
  await Promise.all(Object.entries(checks).map(async([name,[read,want]])=>{
   for(;;){
    const says=await read().catch(e=>`(${e.message})`),ms=Date.now()-since;
    if(want instanceof RegExp?want.test(says):isDeepStrictEqual(says,want)){timings[`${what}: ${name}`]=ms;if(ms>limit)late.push(`${name} after ${ms} ms`);return;}
    if(ms>limit+3000){late.push(`${name} not at all, it says ${JSON.stringify(says)} and not ${want instanceof RegExp?want:JSON.stringify(want)}`);return;}
    await sleep(100);
   }
  }));
  over=true;await asking;answers[what]=middle(took);
  assert.equal(late.length,0,`${what}: not shown within ${limit} ms: ${late.join('; ')} (the fixture's smallest answer took ${answers[what]} ms, and ${rest} ms before the pages were open; a few when the computer has time)`);
 }
 // What the page writes: every PUT /api/rack-layout (its parts) and every applied (not dry-run) move-server.
 function writes(p){
  const w={layout:[],moves:[]};
  p.on('request',r=>{
   if(r.method()==='PUT'&&r.url().endsWith('/api/rack-layout'))w.layout.push(Object.keys(JSON.parse(r.postData()||'{}')).sort());
   if(r.method()==='POST'&&r.url().endsWith('/api/devices/move-server')){const b=JSON.parse(r.postData()||'{}');if(!b.dry_run)w.moves.push(b);}
  });
  return w;
 }
 // ── the map and the move dialog in context 1 ──
 const tile=(p,place)=>p.locator(`[data-map] [data-floor="${place}"]`);          // "Rack-01.2", "Storage shelf.9"
 const moveDialog=p=>p.locator('[data-dialog="server-move"]');
 async function drag(p,from,to){
  await tile(p,from).locator('.map-srv').dragTo(tile(p,to).locator('.map-srv'));
  await moveDialog(p).waitFor();
  return moveDialog(p);
 }
 const title=dlg=>dlg.locator('h2').innerText();
 const unitsBox=dlg=>dlg.getByLabel('Move the units on this floor with the server');
 // The dialog's preview (the server's dry run) once it is the newest one and Confirm can be pressed: for every server its
 // [now, after] by row, {opt12: {place: ['Rack-01, floor 2', 'Rack-01, floor 4'], outlet: [...], 'console port': [...]}}.
 async function preview(dlg){
  await dlg.locator('[data-changes]:not([data-old])').waitFor({timeout:15000});
  await dlg.locator('[data-action="confirm-move"]:not([disabled])').waitFor({timeout:15000});
  return dlg.locator('[data-changes]').evaluate(table=>Object.fromEntries([...table.querySelectorAll('tbody')].map(g=>[g.dataset.server,
   Object.fromEntries([...g.querySelectorAll('tr[data-what]')].map(r=>[r.dataset.what,[...r.querySelectorAll('td')].map(c=>c.innerText.trim())]))])));
 }
 const applied=p=>p.waitForResponse(r=>r.url().endsWith('/api/devices/move-server')&&r.request().method()==='POST'&&!JSON.parse(r.request().postData()||'{}').dry_run,{timeout:20000});
 // Presses Confirm: the status of the save and the moment of its answer.
 async function confirm(p){const done=applied(p);await moveDialog(p).locator('[data-action="confirm-move"]').click();const status=(await done).status();return{status,at:Date.now()};}
 async function saved(p){await calm();const {status,at}=await confirm(p);assert.equal(status,200);await moveDialog(p).waitFor({state:'detached'});return at;}
 let verify=null;   // checks that the fixture is back as it was (set once the original is read)

 try{
  const s1=await session('admin'),s2=await session('operator'),first=[];
  asker=s1;for(let i=0;i<7;i++)first.push(await ping());rest=answers['before the pages were open']=middle(first);
  assert.equal((await(await s1.c.request.get(origin+'/api/version')).json()).version,'LOCAL PREVIEW - TEST DATA','fixture marker');
  const feed=await s1.c.request.get(origin+'/api/changes');
  assert.equal(feed.status(),200,'GET /api/changes (the backend change feed) must exist');
  assert.ok(Number.isFinite((await feed.json()).rev),'the change feed answers {rev, domains}');
  const H=(s,etag)=>({...(etag?{'If-Match':etag}:{}),'X-DCIM-CSRF':s.csrf});
  async function get(path){const r=await s1.c.request.get(origin+path);assert.equal(r.status(),200,path);return{data:await r.json(),etag:r.headers()['etag']};}
  async function put(path,mutate){const {data,etag}=await get(path);const r=await s1.c.request.put(origin+path,{data:mutate(structuredClone(data)),headers:H(s1,etag)});assert.equal(r.status(),200,`${path}: ${await r.text()}`);return Date.now();}
  const devicesNow=async()=>(await get('/api/devices/')).data;
  const labelsOf=async id=>((await devicesNow()).find(d=>d.id===id)||{}).labels||{};
  async function setLabels(id,map){const r=await s1.c.request.patch(origin+`/api/devices/${id}/labels`,{data:map,headers:H(s1)});assert.equal(r.status(),200,await r.text());return Date.now();}
  const findItem=(doc,id)=>{for(const [rack,list] of Object.entries(doc))for(const item of list||[])if(item.id===id)return{rack,item};return null;};
  const STORES=['/api/rack-slots','/api/rack-positions','/api/rack-overrides','/api/switch-assignments'];
  const strip=doc=>JSON.parse(JSON.stringify(doc,(k,v)=>k==='tracking_history'||k==='last_seen_at'?undefined:v));
  // Where every PDU and KVM is (never changed by a server move) and the 3D twin's data (never written by one).
  const placesOfDevices=async()=>(await devicesNow()).filter(d=>d.kind==='pdu'||d.kind==='kvm').map(d=>({id:d.id,rack:d.rack,notes:d.notes||'',name:d.name})).sort((a,b)=>a.id.localeCompare(b.id));
  const twinText=async()=>{const r=await s1.c.request.get(origin+'/twin/lab-data.json');assert.equal(r.status(),200);assert.match(r.headers()['content-type'],/json/,'the twin data itself, not a page');return r.text();};
  // Each server's ports and place as the server sees them (saved labels and the names the KVM reports).
  const locations=async()=>(await get('/api/devices/locations')).data;
  const portsOf=(loc,name)=>{const row=loc.servers.find(s=>s.name===name);return row?{rack:row.rack,pdu:row.pdu.map(p=>`${p.device_id}:${p.port}`),kvm:row.kvm.map(p=>`${p.device_id}:${p.port}`)}:null;};
  // PDU 03: is it in maintenance, and which of its outlets are off.
  const pdu3Now=async()=>({maintenance:!!(await get('/api/pdus/maintenance')).data.pdus.pdu3,off:(await get('/api/pdus/pdu3/status')).data.outlets.filter(o=>o.state!=='on').map(o=>o.number)});

  // ── the fixture as it was, put back at the end ──
  const PDUS=['pdu1','pdu2','pdu3','pdu4','pdu5','pdu6','pdu7'];
  const original={ports:{},items:(await get('/api/rack-items')).data,owners:(await get('/api/opt-owners')).data,labels:{},devices:await placesOfDevices(),twin:await twinText()};
  for(const path of STORES)original[path]=(await get(path)).data;
  for(const id of PDUS)original.labels[id]=await labelsOf(id);
  const kvmOriginal=await labelsOf('kvm1');
  assert.deepEqual(await pdu3Now(),{maintenance:false,off:[]},'start: PDU 03 is on');
  const sameDevices=async what=>assert.deepEqual(await placesOfDevices(),original.devices,`${what}: no PDU or KVM moved`);
  const sameTwin=async what=>assert.equal(await twinText(),original.twin,`${what}: the 3D twin data was not written`);
  verify=async()=>{
   for(const [id,map] of Object.entries(original.labels))assert.deepEqual(await labelsOf(id),map,`${id} labels restored`);
   for(const path of STORES)assert.deepEqual((await get(path)).data,original[path],`${path} restored`);
   assert.deepEqual(strip((await get('/api/rack-items')).data),strip(original.items),'rack items restored');
   assert.deepEqual((await get('/api/opt-owners')).data,original.owners,'owners restored');
   assert.deepEqual(await pdu3Now(),{maintenance:false,off:[]},'PDU 03 is on');
   const loc=await locations();
   for(const name of Object.keys(original.ports))assert.deepEqual(portsOf(loc,name),original.ports[name],`${name} ports and place restored`);
   await sameDevices('end');
  };
  cleanups.push(async()=>{
   for(const [id,map] of Object.entries(original.labels))if(JSON.stringify(await labelsOf(id))!==JSON.stringify(map))await setLabels(id,map);
   // The KVM: every port its own reported name again (a move saved those names on the ports it rewrote).
   if(JSON.stringify(await labelsOf('kvm1'))!==JSON.stringify(kvmOriginal))await setLabels('kvm1',{...kvmOriginal,1:'OPT11',2:'OPT12',3:'OPT13',4:'OPT14'});
   for(const path of STORES)await put(path,()=>original[path]);
   await put('/api/rack-items',()=>original.items);
   const owners=(await get('/api/opt-owners')).data;
   for(const key of Object.keys(owners))if(!(key in original.owners)){const r=await s1.c.request.put(origin+`/api/opt-owners/${encodeURIComponent(key)}`,{data:{engineer_id:null},headers:H(s1)});assert.equal(r.status(),200,await r.text());}
   if((await pdu3Now()).maintenance){const r=await s1.c.request.post(origin+'/api/pdus/pdu3/maintenance/restore',{data:{password:PASSWORD},headers:H(s1)});assert.equal(r.status(),200,await r.text());}
  });

  // ── context 2 (Operator): the pages that watch (they also read every PDU / KVM, so the KVM's port names are known) ──
  const map2=await open(s2,'/?tab=lab');
  const table2=await open(s2,'/?tab=lab&view=table',{ready:'.lab-table tr[data-row="opt14"]'});
  const equipment2=await open(s2,'/?tab=inventory&type=server&open=dev:pdu3',{ready:'[data-window="pdu"] .dv-row'});
  const power2=await open(s2,'/?tab=power&srv=opt14',{ready:'[data-window="server"] .srv-feed'});
  const ping2=await open(s2,'/?tab=monitoring',{width:1920,height:1080,ready:'.pm-t tbody tr'});   // wide: it has its owner column then
  const display2=await open(s2,'/?tab=display',{width:1920,height:1080,ready:'[data-rack="Rack-07"]'});
  const watching=[map2,table2,equipment2,power2,ping2,display2];
  for(const p of watching)assert.equal(await p.evaluate(()=>document.visibilityState),'visible','every watching page is visible (the feed polls only then)');

  // What each of these pages says about a server: [page, the facts it shows, a reader that gives them in this order].
  const SAYS={
   map:[map2,['place','outlet','console'],name=>{
    const mine=`[data-key="${name.toLowerCase()}"]`,floor=document.querySelector(`[data-map] [data-floor]${mine}`),[,rack,n]=/^(.*)\.(\d+)$/.exec(floor?.dataset.floor||'')||[];
    const ports=(kind,word)=>[...document.querySelectorAll(`[data-map] .map-${kind} [data-o]${mine}`)].map(o=>`${o.closest('[data-device]').querySelector('b').textContent} ${word} ${o.dataset.o}`).join(', ');
    return [floor?`${rack}, ${floor.closest('.map-store')?'shelf':'floor'} ${n}`:'',ports('pdu','outlet'),ports('kvm','port')];
   }],
   table:[table2,['place','outlet','console'],name=>{
    const heads=[...document.querySelectorAll('.lab-table thead th')].map(th=>th.dataset.c),row=document.querySelector(`.lab-table tr[data-row="${name.toLowerCase()}"]`);
    return ['place','outlet','console'].map(c=>row?.cells[heads.indexOf(c)].title||'');
   }],
   Equipment:[equipment2,['place','outlet','console'],name=>['place','outlet','console'].map(c=>document.querySelector(`.eq-t tr[data-server="${name.toLowerCase()}"] td[data-c="${c}"]`)?.title||'')],
   Power:[power2,['outlet'],name=>[[...document.querySelectorAll('.pw-o')].filter(o=>o.querySelector('strong')?.textContent===name)
    .map(o=>`${o.closest('[data-pdu]').querySelector('h2 button').textContent} outlet ${o.dataset.o.split(':')[1]}`).join(', ')]],
   'Ping monitor':[ping2,['place','console'],name=>{
    const row=[...document.querySelectorAll('.pm-t tbody tr')].find(tr=>tr.querySelector('th b')?.textContent===name);
    return ['place','console'].map(c=>row?.querySelector(`td[data-c="${c}"]`)?.innerText||'');
   }],
  };
  // Without what a cell says beside the fact (chosen automatically, a PDU of another rack), and "" for none.
  const fact=text=>text.replace(/ \(automatic\)$|, its floor was chosen automatically$|, a PDU that does not serve .*$/,'').replace(/^(No PDU outlet carries its name|No console port carries its name|No port|Not on a rack)$/,'');
  const at=(place,outlet,console)=>({place,outlet,console});
  // Every page says all of this about these servers within the limit: servers {OPT12: at('Rack-01, floor 4', …)}; also: more checks.
  const everywhere=(what,since,servers,also={},limit=LIVE_MS)=>shows(what,since,{...Object.fromEntries(Object.entries(SAYS).map(([name,[page,facts,read]])=>[name,[
   async()=>Object.fromEntries(await Promise.all(Object.keys(servers).map(async server=>[server,(await page.evaluate(read,server)).map(fact)]))),
   Object.fromEntries(Object.entries(servers).map(([server,where])=>[server,facts.map(f=>where[f])]))]])),...also},limit);
  // The units under each floor of a rack on the map ("Switch 05, Cooling" when there are two), and the windows that are open in context 2.
  const units=rack=>()=>map2.locator(`section.map-rack[aria-label="${rack}"] .map-slot`).evaluateAll(els=>els.map(e=>[e.querySelector('.map-unit')?.title.split('\n')[0],e.querySelector('.map-xtra')?.title].filter(Boolean).join(', ')));
  const windowOf14=async()=>[await power2.locator('[data-window="server"] [data-place-text]').innerText(),...await power2.locator('[data-window="server"] .srv-feed .sv-facts > span:first-child').allInnerTexts()];
  const windowOfPdu3=()=>equipment2.locator('[data-window="pdu"] .dv-row .dv-nm').allInnerTexts();

  await everywhere('start',Date.now(),{OPT11:at('Rack-01, floor 1','PDU 01 outlet 1','KVM 01 port 1'),OPT12:at('Rack-01, floor 2','PDU 01 outlet 2','KVM 01 port 2'),
   OPT13:at('Rack-01, floor 3','PDU 01 outlet 3','KVM 01 port 3'),OPT14:at('Rack-01, floor 4','PDU 01 outlet 4','KVM 01 port 4'),OPT21:at('Rack-02, floor 1','PDU 02 outlet 1','')},
   {'the units on the map':[units('Rack-01'),['','Switch 01','Cooling','']],'the window of OPT14':[windowOf14,['Rack-01, floor 4','PDU 01 outlet 4']],'the window of PDU 03':[windowOfPdu3,['OPT31','OPT32','OPT33','OPT34']]},20000);
  {const loc=await locations();for(const name of ['OPT11','OPT12','OPT13','OPT14','OPT21','OPT31','OPT33','OPT71','OPT74'])original.ports[name]=portsOf(loc,name);}
  assert.deepEqual(original.ports.OPT12,{rack:'Rack-01',pdu:['pdu1:2'],kvm:['kvm1:2']},'start: OPT12 on PDU 01 outlet 2 and KVM 01 port 2');
  // ── context 1 (Admin): the map ──
  const p1=await open(s1,'/?tab=lab');
  const w=writes(p1);

  // ── 1. a swap inside Rack-01 that takes a floor's units along; the outlets and KVM ports stay with the floors ──
  {
   const dlg=await drag(p1,'Rack-01.2','Rack-01.4');
   assert.equal(await title(dlg),'Swap OPT12 and OPT14');
   assert.equal(await unitsBox(dlg).isChecked(),true,'checked by default');
   assert.deepEqual(await preview(dlg),{
    opt12:{place:['Rack-01, floor 2','Rack-01, floor 4'],outlet:['PDU 01 outlet 2','PDU 01 outlet 4'],'console port':['KVM 01 port 2','KVM 01 port 4']},
    opt14:{place:['Rack-01, floor 4','Rack-01, floor 2'],outlet:['PDU 01 outlet 4','PDU 01 outlet 2'],'console port':['KVM 01 port 4','KVM 01 port 2']}},'the preview lists every change');
   assert.equal(await dlg.locator('[data-moves-with="OPT12"]').innerText(),'Switch 01 goes along to Rack-01, floor 4.');
   const before={layout:w.layout.length,moves:w.moves.length};
   const t=await saved(p1);
   assert.deepEqual(w.layout.slice(before.layout),[],'no PUT /api/rack-layout: the units travel in the move itself');
   assert.equal(w.moves.length-before.moves,1,'one move-server for the servers, their ports and the units');
   const sent=w.moves.at(-1);
   assert.deepEqual(sent,{server:'OPT12',target_server:'OPT14',swap:true,units_follow:true,dry_run:false,plan_revision:sent.plan_revision});
   assert.ok(sent.plan_revision,'the preview\'s plan revision');
   await everywhere('swap inside a rack',t,{OPT12:at('Rack-01, floor 4','PDU 01 outlet 4','KVM 01 port 4'),OPT14:at('Rack-01, floor 2','PDU 01 outlet 2','KVM 01 port 2')},
    {'the units on the map':[units('Rack-01'),['','','Cooling','Switch 01']],'the window of OPT14':[windowOf14,['Rack-01, floor 2','PDU 01 outlet 2']]});
   const pdu1=await labelsOf('pdu1');
   assert.deepEqual([pdu1['2'],pdu1['4']],['OPT14','OPT12'],'PDU 01 outlets 2 and 4 swapped names');
   const loc=await locations();
   assert.deepEqual(portsOf(loc,'OPT12'),{rack:'Rack-01',pdu:['pdu1:4'],kvm:['kvm1:4']},'OPT12 takes floor 4\'s outlet and KVM port');
   assert.deepEqual(portsOf(loc,'OPT14'),{rack:'Rack-01',pdu:['pdu1:2'],kvm:['kvm1:2']},'OPT14 takes floor 2\'s outlet and KVM port');
   const where=findItem((await get('/api/rack-items')).data,'ci-1');
   assert.deepEqual([where.rack,where.item.u],['Rack-01',4],'Switch 01 is on floor 4 with OPT12');
   await sameDevices('swap inside Rack-01');await sameTwin('swap inside Rack-01');
   passed.push('1 drag OPT12 onto OPT14 (Rack-01) on the map: the dialog previews both places, PDU 01 outlets 2/4 and KVM 01 ports 2/4 and "Switch 01 goes along" (box checked); ONE move-server with units_follow (no rack_items), no rack-layout request; labels and KVM ports swapped, Switch 01 on floor 4, no PDU/KVM moved, twin data untouched; the map, the table, Equipment, Power, the Ping monitor and the open window of OPT14 follow');
  }

  // ── 2. the same with the box cleared: the servers swap (with their floors' outlets), the units stay ──
  {
   const dlg=await drag(p1,'Rack-01.1','Rack-01.4');
   assert.equal(await title(dlg),'Swap OPT11 and OPT12');
   await preview(dlg);
   assert.equal(await dlg.locator('[data-moves-with="OPT12"]').innerText(),'Switch 01 goes along to Rack-01, floor 1.');
   await unitsBox(dlg).uncheck();
   await preview(dlg);
   assert.equal(await dlg.locator('[data-units-stay]').innerText(),'Switch 01 stays there.');
   const before=w.layout.length;
   const t=await saved(p1);
   assert.equal(w.layout.length,before,'no units: no rack-layout request');
   assert.equal('rack_items' in w.moves.at(-1),false,'no units in the move either');
   assert.equal(w.moves.at(-1).units_follow,false,'units_follow false: the units stay');
   await everywhere('units stay with the box cleared',t,{OPT12:at('Rack-01, floor 1','PDU 01 outlet 1','KVM 01 port 1'),OPT11:at('Rack-01, floor 4','PDU 01 outlet 4','KVM 01 port 4')},
    {'the units on the map':[units('Rack-01'),['','','Cooling','Switch 01']]});
   assert.equal(findItem((await get('/api/rack-items')).data,'ci-1').item.u,4,'Switch 01 stayed on floor 4');
   const pdu1=await labelsOf('pdu1');
   assert.deepEqual([pdu1['1'],pdu1['4']],['OPT12','OPT11']);
   passed.push('2 the same with "Move the units on this floor with the server" cleared: OPT11 and OPT12 swap floors, outlets and ports, Switch 01 stays on floor 4 (the dialog says so), no rack-layout request');
  }

  // ── 3. a swap between racks (drag OPT14 onto OPT21) ──
  {
   const dlg=await drag(p1,'Rack-01.2','Rack-02.1');
   assert.equal(await title(dlg),'Swap OPT14 and OPT21');
   const plan=await preview(dlg);
   assert.deepEqual([plan.opt14.outlet,plan.opt21.outlet],[['PDU 01 outlet 2','PDU 02 outlet 1'],['PDU 02 outlet 1','PDU 01 outlet 2']],'the preview lists both outlets');
   const t=await saved(p1);
   await everywhere('swap between racks',t,{OPT14:at('Rack-02, floor 1','PDU 02 outlet 1',''),OPT21:at('Rack-01, floor 2','PDU 01 outlet 2','KVM 01 port 2')},
    {'the window of OPT14':[windowOf14,['Rack-02, floor 1','PDU 02 outlet 1']]});
   assert.equal((await labelsOf('pdu2'))['1'],'OPT14');assert.equal((await labelsOf('pdu1'))['2'],'OPT21');
   await sameDevices('swap between racks');
   passed.push('3 drag OPT14 (Rack-01) onto OPT21 (Rack-02): each takes the other\'s place, outlet (PDU 01 #2 / PDU 02 #1) and console port; every page and the window of OPT14 follow');
  }

  // ── 4. Move in the details band, then a click on an empty storage shelf: its outlet stays (the default) ──
  {
   const rack1=()=>display2.locator('[data-rack="Rack-01"] .ld-rack-servers').innerText(),shownBefore=await rack1();
   await tile(p1,'Rack-01.3').locator('.map-srv').click();
   await p1.locator('.dock[data-dock="server"] h2',{hasText:'OPT13'}).waitFor();
   await p1.locator('.dock [data-action="move"]').click();
   await p1.locator('.dock[data-dock="ask"]').waitFor();
   await tile(p1,'Storage shelf.9').click();
   const dlg=moveDialog(p1);await dlg.waitFor();
   assert.equal(await title(dlg),'Move OPT13 to Storage shelf, shelf 9','an empty shelf: a move, not a swap');
   const feedOf=dlg.getByLabel('Outlet that feeds shelf 9');
   assert.equal(await feedOf.inputValue(),'keep','default: keep its current outlet');
   assert.equal(await feedOf.locator('option:checked').innerText(),'Keep PDU 01 outlet 3');
   assert.deepEqual(await preview(dlg),{opt13:{place:['Rack-01, floor 3','Storage shelf, shelf 9'],outlet:['PDU 01 outlet 3','Stays'],'console port':['KVM 01 port 3','Stays']}});
   const t=await saved(p1);
   await everywhere('Move to a shelf',t,{OPT13:at('Storage shelf, shelf 9','PDU 01 outlet 3','KVM 01 port 3')},{'the lab display':[rack1,/^3\s*\/\s*3/]});
   assert.deepEqual(portsOf(await locations(),'OPT13'),{rack:'Storage shelf',pdu:['pdu1:3'],kvm:['kvm1:3']},'it keeps PDU 01 outlet 3 and KVM 01 port 3');
   await sameDevices('move to a storage shelf');
   passed.push(`4 OPT13: Move in the details band, a click on shelf 9 of the Storage shelf: "Outlet that feeds shelf 9" keeps PDU 01 outlet 3 by default; every page and the lab display (Rack-01 "${shownBefore.replace(/\s+/g,' ')}" -> 3 / 3 on) follow`);
  }

  // ── 5. onto an empty floor whose outlet the PDU labels "empty": that outlet feeds it; an "empty" key is cleaned ──
  {
   await calm();
   const t0=await setLabels('pdu7',{...original.labels.pdu7,4:'empty'});   // Rack-07 floor 4 is empty now
   await put('/api/rack-slots',d=>({...d,'Rack-07':{...(d['Rack-07']||{}),empty:4}}));   // old data: a placeholder as a server
   await shows('Rack-07 floor 4 is free',t0,{'the map of context 1':[()=>tile(p1,'Rack-07.4').getAttribute('data-key'),null]});
   await tile(p1,'Storage shelf.9').click();
   await p1.locator('.dock[data-dock="server"] h2',{hasText:'OPT13'}).waitFor();
   await p1.locator('.dock .d-more').click();
   await p1.getByRole('menuitem',{name:'Move to a place from a list',exact:true}).click();
   const dlg=moveDialog(p1);await dlg.waitFor();
   assert.equal(await title(dlg),'Move OPT13');
   await dlg.getByRole('combobox',{name:'Rack',exact:true}).selectOption('Rack-07');
   assert.equal(await dlg.getByRole('radio',{checked:true}).inputValue(),'4','the first free floor');
   const feedOf=dlg.getByLabel('Outlet that feeds floor 4');
   assert.equal(await feedOf.inputValue(),'pdu7:4','the outlet labelled "empty" for floor 4 is chosen');
   assert.equal(await dlg.locator('[data-outlet-hint]').innerText(),'It is named "empty" and has the number of this floor. Choose another one if a different outlet feeds it.');
   assert.deepEqual(await preview(dlg),{opt13:{place:['Storage shelf, shelf 9','Rack-07, floor 4'],outlet:['PDU 01 outlet 3','PDU 07 outlet 4'],'console port':['KVM 01 port 3','Stays']}});
   const t=await saved(p1);
   await everywhere('move onto an empty floor',t,{OPT13:at('Rack-07, floor 4','PDU 07 outlet 4','KVM 01 port 3')});
   assert.deepEqual(portsOf(await locations(),'OPT13'),{rack:'Rack-07',pdu:['pdu7:4'],kvm:['kvm1:3']},'PDU 07 outlet 4 feeds it; its KVM port stays');
   assert.equal((await labelsOf('pdu1'))['3'],'Outlet 3','its old outlet is free');
   let slots;for(let i=0;i<30;i++){slots=(await get('/api/rack-slots')).data;if(!('empty' in (slots['Rack-07']||{})))break;await sleep(150);}
   assert.equal('empty' in (slots['Rack-07']||{}),false,`the "empty" key left rack_slots (${JSON.stringify(slots['Rack-07'])})`);
   await sameDevices('move onto an empty floor');await sameTwin('every move');
   passed.push('5 OPT13 to Rack-07 floor 4 from the list (its PDU outlet labelled "empty"): the dialog chooses PDU 07 outlet 4 and says why, the KVM port stays, PDU 01 outlet 3 is free, the stale "empty" rack_slots key is cleaned; every page follows');
  }

  // ── 5b. a change elsewhere between the preview and Confirm: nothing is left half done, the dialog stays open ──
  {
   const dlg=await drag(p1,'Rack-01.4','Rack-01.1');
   assert.equal(await title(dlg),'Swap OPT11 and OPT12');
   // This tab hears of the other change only through the refused save (its change feed is held for this step).
   await p1.route('**/api/changes',r=>r.fulfill({status:503,contentType:'application/json',body:'{}'}));
   const plan=await preview(dlg);
   assert.equal(await dlg.locator('[data-moves-with="OPT11"]').innerText(),'Switch 01 goes along to Rack-01, floor 1.');
   assert.deepEqual(plan.opt12['console port'],['KVM 01 port 1','KVM 01 port 4']);
   // The page's periodic device reload (App: every refresh_seconds) would also preview the latest before Confirm:
   // held from here until the refused save, so Confirm sends the preview made before the change elsewhere.
   let open;const gate=new Promise(r=>{open=r;});const deviceList=u=>u.pathname==='/api/devices/';
   await p1.route(deviceList,async r=>{await gate;await r.continue().catch(()=>{});});
   await setLabels('kvm1',{...(await labelsOf('kvm1')),1:'Port 1'});   // OPT12 loses its KVM port elsewhere
   const before={layout:w.layout.length,pdu1:await labelsOf('pdu1')};
   const refused=await confirm(p1);open();await p1.unroute(deviceList);
   assert.equal(refused.status,409,'the server refuses a plan that changed since the preview');
   await dlg.getByRole('alert').filter({hasText:'Something changed in another session meanwhile, so nothing was saved.'}).waitFor();
   assert.deepEqual(w.layout.slice(before.layout),[],'no other write: the units travelled in the refused move');
   assert.equal(findItem((await get('/api/rack-items')).data,'ci-1').item.u,4,'Switch 01 never left floor 4');
   assert.deepEqual(await labelsOf('pdu1'),before.pdu1,'no PDU label changed');
   assert.equal(await unitsBox(dlg).isChecked(),true,'the choice is kept');
   assert.equal(await title(dlg),'Swap OPT11 and OPT12','the dialog stays open on the same swap');
   await p1.unroute('**/api/changes');
   await shows('the dialog previews the latest',Date.now(),{'the dialog':[async()=>{const now=await preview(dlg);return [now.opt12['console port'],now.opt11['console port']];},[['None','KVM 01 port 4'],['KVM 01 port 4','None']]]},8000);
   const t=await saved(p1);
   await everywhere('swap after a refused save',t,{OPT11:at('Rack-01, floor 1','PDU 01 outlet 1',''),OPT12:at('Rack-01, floor 4','PDU 01 outlet 4','KVM 01 port 4')},{'the units on the map':[units('Rack-01'),['Switch 01','','Cooling','']]});
   assert.equal(findItem((await get('/api/rack-items')).data,'ci-1').item.u,1,'Switch 01 went to floor 1 with OPT11');
   assert.deepEqual(portsOf(await locations(),'OPT11'),{rack:'Rack-01',pdu:['pdu1:1'],kvm:[]},'OPT11 takes floor 1\'s outlet (its KVM port was cleared elsewhere)');
   passed.push('5b a KVM label changed elsewhere between the preview and Confirm: 409 and nothing written (Switch 01 never left floor 4, no label changed), the dialog stays open with its choice and previews the latest; the second Confirm swaps OPT11 and OPT12 with Switch 01');
  }

  // ── 6. a unit move and an owner change; the 3D twin's page is told about every change (while the twin is switched on) ──
  {
   let twin2=null,frame=null;
   if(TWIN){
    twin2=await open(s2,'/?tab=twin',{ready:'iframe[title="3D Digital Twin"]'});
    for(let i=0;i<100&&!(frame=twin2.frames().find(f=>f.url().includes('/twin/')));i++)await sleep(100);
    assert.ok(frame,'the twin iframe loaded');
    await frame.waitForLoadState('domcontentloaded');
    await frame.evaluate(()=>{window.__liveMsgs=[];addEventListener('message',e=>{if(e.origin===location.origin)window.__liveMsgs.push(e.data);});});
   }
   const inTable=(server,column)=>async()=>table2.locator(`.lab-table tr[data-row="${server}"] td:nth-child(${await table2.locator('.lab-table thead th').evaluateAll((els,c)=>els.findIndex(e=>e.dataset.c===c)+1,column)})`).innerText();
   await calm();
   const t=await put('/api/rack-items',doc=>{const f=findItem(doc,'ci-5');f.item.u=3;return doc;});
   await shows('unit move',t,{'the units on the map':[units('Rack-05'),['','','Switch 05, Cooling','']],'OPT52 in the table':[inTable('opt52','unit'),'–'],'OPT53 in the table':[inTable('opt53','unit'),'Switch 05']});
   // The twin page draws WebGL in the same thread as the App page around it (software rendering here), which delays
   // that page's timers: the forward gets its own limit (TWIN_MS); what the twin does with it is the twin's own check.
   if(TWIN)await shows('unit move',t,{'the 3D twin\'s message':[()=>frame.evaluate(()=>window.__liveMsgs.some(m=>m?.type==='twin:data-changed'&&m.domains?.includes('inventory'))),true]},TWIN_MS);
   const engineers=(await get('/api/engineers')).data;
   let person=engineers.find(e=>e.active);
   if(!person){const r=await s1.c.request.post(origin+'/api/engineers',{data:{name:'Live sync QA'},headers:H(s1)});assert.equal(r.status(),201);person=await r.json();
    cleanups.push(async()=>{await s1.c.request.put(origin+`/api/engineers/${person.id}`,{data:{name:person.name,active:false},headers:H(s1)});});}
   await calm();
   const r=await s1.c.request.put(origin+'/api/opt-owners/opt52',{data:{engineer_id:person.id},headers:H(s1)});
   assert.equal(r.status(),200,await r.text());const t2=Date.now();
   await shows('owner change',t2,{'the map':[()=>tile(map2,'Rack-05.2').locator('.map-srv .map-ln').nth(1).locator('[title]').first().getAttribute('title'),person.name],
    'the table':[inTable('opt52','owner'),person.name],'Equipment':[()=>equipment2.locator('.eq-t tr[data-server="opt52"] td[data-c="owner"]').innerText(),person.name],
    'Ping monitor':[()=>ping2.locator('.pm-t tbody tr').evaluateAll(rows=>rows.find(r=>r.querySelector('th b')?.textContent==='OPT52').querySelector('td[data-c="owner"]').innerText),person.name]});
   if(twin2)await twin2.close();
   passed.push(`6 a unit move (Switch 05 to floor 3: the map and the table) and an owner change (OPT52 -> ${person.name}: the map, the table, Equipment, the Ping monitor)${TWIN?'; the twin iframe gets {type: "twin:data-changed", domains}':'; the 3D twin is switched off, so its message was NOT checked'}`);
  }

  // ── 7. an open unit window in context 2 keeps what is typed when a change arrives, also in the same field ──
  {
   await tile(map2,'Rack-06.2').locator('.map-unit').click();
   await map2.locator('.dock[data-dock="server"] [data-action="open-unit"]').click();
   const win=map2.locator('[data-window="unit"]');await win.waitFor();
   await win.locator('[data-action="edit-unit"]').click();
   const notes=win.getByLabel('Notes',{exact:true}),serial=win.getByLabel('Serial number',{exact:true});
   assert.equal(await notes.inputValue(),'Fixture only');assert.equal(await serial.inputValue(),'TEST-006');
   await notes.fill('typed in context 2');
   await calm();
   const t=await put('/api/rack-items',doc=>{findItem(doc,'ci-6').item.serial_number='LIVE-SN-6';return doc;});
   await shows('unit window keeps typed text',t,{'the serial number in its form':[()=>serial.inputValue(),'LIVE-SN-6'],'the map':[async()=>/S\/N LIVE-SN-6/.test(await tile(map2,'Rack-06.2').locator('.map-unit').getAttribute('title')),true]});
   assert.equal(await notes.inputValue(),'typed in context 2','the typed notes are kept');
   await calm();
   const t2=await put('/api/rack-items',doc=>{findItem(doc,'ci-6').item.notes='changed in context 1';return doc;});
   await shows('the same field changed elsewhere',t2,{'the note at the field':[()=>win.locator('#unit-notes-note').innerText(),'It was changed meanwhile: changed in context 1 now. Saving replaces it.']});
   assert.equal(await notes.inputValue(),'typed in context 2','the typed notes are still there');
   await win.locator('[data-action="cancel-unit"]').click();   // leave without changing anything
   const discard=map2.getByRole('button',{name:'Discard',exact:true});await discard.waitFor();
   await sleep(450);await discard.click();                    // in its first 0.4 s a question takes no answer: it may be the second press of a double click
   await win.locator('[data-field="notes"]',{hasText:'changed in context 1'}).waitFor();
   await win.locator('.lab-window-close').click();await win.waitFor({state:'detached'});
   passed.push('7 context 2: the open unit window (opened from the map\'s details band, its details being edited) shows the new serial saved in another session and keeps its typed notes; when the notes themselves are changed elsewhere it says "It was changed meanwhile: … now. Saving replaces it." and still keeps the typed ones');
  }

  // ── 8. the server window (one place for every server change): a swap and its Undo reach context 2 ──
  {
   const w1=await open(s1,'/?tab=power&srv=opt31',{ready:'[data-window="server"] [data-section="place"]'});
   const win=w1.locator('[data-window="server"]');
   await win.locator('.lab-window-more').click();
   await w1.getByRole('menuitem',{name:'Swap with a server',exact:true}).click();
   const dlg=moveDialog(w1);await dlg.waitFor();
   await dlg.getByRole('combobox',{name:'Swap with'}).fill('OPT33');
   await dlg.getByRole('option').first().waitFor();
   await dlg.getByRole('combobox',{name:'Swap with'}).press('Enter');
   const plan=await preview(dlg);
   assert.deepEqual([plan.opt31,plan.opt33],[{place:['Rack-03, floor 1','Rack-03, floor 3'],outlet:['PDU 03 outlet 1','PDU 03 outlet 3']},{place:['Rack-03, floor 3','Rack-03, floor 1'],outlet:['PDU 03 outlet 3','PDU 03 outlet 1']}]);
   let t=await saved(w1);
   await everywhere('window swap',t,{OPT31:at('Rack-03, floor 3','PDU 03 outlet 3',''),OPT33:at('Rack-03, floor 1','PDU 03 outlet 1','')},{'the window of PDU 03':[windowOfPdu3,['OPT33','OPT32','OPT31','OPT34']]});
   const toast=w1.locator('.lab-toast',{hasText:'OPT31 and OPT33 swapped places.'});await toast.waitFor();
   await calm();
   const done=applied(w1);
   await toast.getByRole('button',{name:'Undo'}).click();
   assert.equal((await done).status(),200);t=Date.now();
   await everywhere('window Undo',t,{OPT31:at('Rack-03, floor 1','PDU 03 outlet 1',''),OPT33:at('Rack-03, floor 3','PDU 03 outlet 3','')},{'the window of PDU 03':[windowOfPdu3,['OPT31','OPT32','OPT33','OPT34']]});
   const loc=await locations();
   for(const name of ['OPT31','OPT33'])assert.deepEqual(portsOf(loc,name),original.ports[name],`${name} back on its ports after Undo`);
   await sameDevices('window swap and Undo');
   await w1.close();
   passed.push('8 the server window (over the Power page): OPT31, More, Swap with a server, "OPT33" previews both places and PDU 03 outlets 1/3; the swap and the toast\'s Undo each show on every page and in the open window of PDU 03 within the limit; no PDU/KVM moved');
  }

  // ── 9. maintenance of PDU 03: started once and ended once from each of its three places ──
  {
   const power1=await open(s1,'/?tab=power&focus=maintenance',{ready:'.pw-mrow'}),window1=await open(s1,'/?tab=lab&open=dev:pdu3&sec=full',{ready:'[data-window="pdu"] .dv-row'});
   await p1.locator('button.map-pdu[data-device="pdu3"]').click();
   const band=p1.locator('.dock[data-dock="pdu"]');await band.locator('h2',{hasText:'PDU 03'}).waitFor();
   // [its name, the page, what opens the dialog there]
   const START={
    power:['the Power page',power1,()=>power1.getByRole('button',{name:'Shut down all outlets on PDU 03',exact:true}).click()],
    window:['the window of PDU 03',window1,()=>window1.locator('[data-window="pdu"] [data-action="maintenance"]').click()],
    band:['the details band',p1,async()=>{await band.locator('.d-more').click();await p1.getByRole('menuitem',{name:'Shut down for maintenance',exact:true}).click();}],
   };
   const END={
    power:['the Power page',power1,()=>power1.getByRole('button',{name:'Restore power on PDU 03',exact:true}).click()],
    window:['the window of PDU 03',window1,()=>window1.locator('[data-window="pdu"] [data-action="restore-power"]').click()],
    band:['the details band',p1,()=>band.getByRole('button',{name:'Restore',exact:true}).click()],
   };
   async function answer(page,mode,words){
    const dlg=page.locator('[data-dialog="maintenance"]');await dlg.waitFor();
    assert.equal(await title(dlg),words);
    assert.match(await dlg.locator('.dlg-sub').innerText(),/^PDU 03, Rack-03/,'the dialog names the PDU');
    if(mode==='shutdown')await dlg.getByLabel('Reason').fill('Fixture: live sync');
    await dlg.getByLabel('Your account password').fill(PASSWORD);
    await calm();
    const done=page.waitForResponse(r=>r.url().endsWith(`/api/pdus/pdu3/maintenance/${mode}`)&&r.request().method()==='POST',{timeout:30000});
    await dlg.getByRole('button',{name:words,exact:true}).click();
    assert.equal((await done).status(),200);const at=Date.now();
    await dlg.waitFor({state:'detached'});
    return at;
   }
   // Every watching page and window, during maintenance and after it: what it says of it, and its four outlets or servers.
   const four=v=>[v,v,v,v],watts=['140 W','150 W','160 W','170 W'],powerCells=(page,rows)=>()=>page.locator(rows).evaluateAll(els=>els.map(e=>[...e.children].find(c=>c.dataset.c==='power')?.innerText));
   const maintained=(what,since,on)=>shows(what,since,{
    'the map':[()=>map2.locator('section.map-rack[aria-label="Rack-03"]').evaluate(e=>[/Maintenance/.test(e.querySelector('header').innerText),e.querySelectorAll('.map-floor[data-off]').length]),on?[true,4]:[false,0]],
    'PDU 03 on the map':[()=>map2.locator('button.map-pdu[data-device="pdu3"]').evaluate(e=>[/Maintenance/.test(e.innerText),e.querySelectorAll('.map-o[data-off]').length]),on?[true,4]:[false,0]],
    'table':[async()=>Promise.all(['opt31','opt32','opt33','opt34'].map(s=>table2.locator(`.lab-table tr[data-row="${s}"]`).evaluate(row=>row.cells[[...document.querySelectorAll('.lab-table thead th')].findIndex(th=>th.dataset.c==='power')].innerText))),on?four('Off'):watts],
    'Equipment':[powerCells(equipment2,'.eq-t tr[data-server^="opt3"]'),on?four('Off'):watts],
    // since when, by whom, why, what comes back | its outlets
    'the window of PDU 03':[async()=>`${(await equipment2.locator('[data-window="pdu"] [data-maintenance]').allInnerTexts()).join().replace(/\s+/g,' ')} | ${await equipment2.locator('[data-window="pdu"] .dv-row .dv-state').allInnerTexts()}`,
     on?/^In maintenance since \d\d:\d\d by admin .*Fixture: live sync.* 4 outlets: 1, 2, 3, 4\. \| Off,Off,Off,Off$/:' | On,On,On,On'],
    'Power':[()=>power2.locator('section.pw-pdu[data-pdu="pdu3"]').evaluate(e=>[/Maintenance since \d\d:\d\d/.test(e.innerText),e.querySelectorAll('.pw-o[data-off]').length]),on?[true,4]:[false,0]],
    'Ping monitor':[()=>ping2.locator('.pm-t tbody tr').evaluateAll(rows=>rows.filter(r=>/^OPT3\d$/.test(r.querySelector('th b')?.textContent||'')).map(r=>r.querySelector('td[data-c="power"]').innerText)),on?four('Off'):watts],
    'the lab display':[async()=>[(await display2.locator('[data-rack="Rack-03"] .ld-rack-servers strong').innerText()),await display2.locator('[data-testid="maint-band"]',{hasText:'PDU 03'}).count()],on?['0',1]:['4',0]],
   });
   const did=[];
   for(const [from,to] of [['power','window'],['window','band'],['band','power']]){
    const [fromName,fromPage,shutDown]=START[from],[toName,toPage,restore]=END[to];
    await shutDown();
    await maintained(`maintenance started in ${fromName}`,await answer(fromPage,'shutdown','Shut down all outlets'),true);
    assert.deepEqual(await pdu3Now(),{maintenance:true,off:[1,2,3,4]});
    await restore();
    await maintained(`maintenance ended in ${toName}`,await answer(toPage,'restore','Restore power'),false);
    assert.deepEqual(await pdu3Now(),{maintenance:false,off:[]});
    did.push(`${fromName} -> ${toName}`);
   }
   await power1.close();await window1.close();
   passed.push(`9 maintenance of PDU 03, started -> ended in: ${did.join('; ')}. Every watching page says so and shows its four outlets (servers) off, then on again, within the limit: the map, the table, Equipment, the open window of PDU 03, Power, the Ping monitor and the lab display`);
  }

  for(const p of watching)assert.ok(await kept(p),'context 2 pages were never reloaded');
  assert.ok(await kept(p1),'nor was the map of context 1');
  assert.equal(errors.length,0,errors.join('\n'));
 }finally{
  for(const c of cleanups.reverse())await c().catch(e=>{console.error('cleanup',e.message);process.exitCode=1;});
  // ── the fixture is as it was ──
  try{if(verify){await verify();passed.push('fixture restored (PDU labels, KVM ports, rack slots / positions / overrides, switch ports, rack items, owners, PDU 03 on; no PDU / KVM moved)');}}
  catch(e){console.error('fixture not restored:',e.message);process.exitCode=1;}
  console.log(JSON.stringify({passed,timings,'smallest answer of the fixture, ms':answers},null,1));
  // A page that drew the 3D twin can keep the browser from closing: give it 15 s, then leave anyway.
  await Promise.race([browser.close(),sleep(15000)]);
 }
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>process.exit());
