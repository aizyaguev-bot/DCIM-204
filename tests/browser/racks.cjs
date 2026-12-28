// The map of the Lab page and what is opened from it, on the isolated fixture (tests/browser/preview-server.py with
// DCIM_TEST_ACCOUNTS=1): RACK-1 a unit's window opens from its floor and saves only its own changes / a unit deleted
// elsewhere, RACK-2 the number of a place is a whole number from 0 to 42, RACK-3 units moved elsewhere show up by
// themselves, RACK-4 a 375 px phone, RACK-5 an outlet named "empty" is no server, LOC-3 Main storage has 16 shelves and
// says what is saved outside them, CONN-4 a place nobody saved is marked "auto", TPL-1..5 the floor template: every floor
// has one size and one unit slot with Name, P/N and S/N on their own lines, "+N" for the rest, nothing wraps; every rack
// of type Storage has 16 shelves; names, P/N, S/N and watts can be read at 1366x768 and 1920x1080.
// More about the unit window: unit-window.cjs. Scan barcode: scan-unit.cjs. Every change it makes is undone.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const origin=process.env.DCIM_PREVIEW_URL||'http://127.0.0.1:8770';
const PASSWORD='test-password-123';
const ITEM='ci-b08-rack1', SPARE='ci-b08-spare', NIC='ci-st16-nic', OLD='ci-st16-old';
const SHELVES=Array.from({length:16},(_,i)=>i+1);
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'});
 const errors=[],dialogs=[],passed=[];let cleanup=null;
 const pass=text=>{passed.push(text);console.log(`PASS ${text}`);};
 async function session(username,viewport={width:1440,height:1000}){
  const c=await browser.newContext({viewport});
  // What's new opens over the page in a fresh profile; it is not under test here.
  await c.addInitScript(()=>{try{localStorage.setItem('dcim.seenVersion','LOCAL PREVIEW - TEST DATA');}catch{}});
  await c.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  const login=await c.request.post(origin+'/api/auth/login',{data:{username,password:PASSWORD}});
  assert.equal(login.status(),200,`${username} login`);
  return {c,csrf:(await login.json()).csrf_token};
 }
 try{
  const admin=await session('admin'),operator=await session('operator');
  assert.equal((await(await admin.c.request.get(origin+'/api/version')).json()).version,'LOCAL PREVIEW - TEST DATA');
  // ── API helpers (the operator is "another session") ──
  const headers=(api,etag)=>({...(etag?{'If-Match':etag}:{}),'X-DCIM-CSRF':api.csrf});
  async function items(){const r=await operator.c.request.get(origin+'/api/rack-items');return{data:await r.json(),etag:r.headers()['etag']};}
  async function putItems(mutate){const {data,etag}=await items();mutate(data);const r=await operator.c.request.put(origin+'/api/rack-items',{data,headers:headers(operator,etag)});assert.equal(r.status(),200,await r.text());}
  async function scan(path,body){const g=await operator.c.request.get(origin+'/api/inventory');const r=await operator.c.request.post(origin+'/api/inventory'+path,{data:body,headers:headers(operator,g.headers()['etag'])});assert.equal(r.status(),200,await r.text());}
  async function putLayout(path,mutate){const g=await operator.c.request.get(origin+path);const data=await g.json();mutate(data);const r=await operator.c.request.put(origin+path,{data,headers:headers(operator,g.headers()['etag'])});assert.equal(r.status(),200,await r.text());}
  async function labels(pdu,map){const r=await operator.c.request.patch(origin+`/api/devices/${pdu}/labels`,{data:map,headers:headers(operator)});assert.equal(r.status(),200,await r.text());}
  const find=(data,id)=>{for(const [rack,list] of Object.entries(data))for(const item of list)if(item.id===id)return{rack,item};return null;};
  const moved=item=>(item.tracking_history||[]).filter(e=>e.action==='moved').length;
  const layout=async path=>(await operator.c.request.get(origin+path)).json();
  const restore=(d,key,value)=>{if(value===undefined)delete d[key];else d[key]=value;};

  // ── the page ──
  async function newPage(api,viewport){
   const p=await api.c.newPage();p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>{dialogs.push(d.message());d.dismiss().catch(()=>{});});
   if(viewport)await p.setViewportSize(viewport);
   return p;
  }
  const settled=p=>p.waitForFunction(()=>document.querySelector('.lab[data-view="map"] [data-floor], .lab[data-view="table"] [data-row]')&&!document.querySelector('[title="The units are not read yet"]'),null,{timeout:20000});
  async function lab(p,query=''){await p.goto(origin+'/?tab=lab'+query);await settled(p);}
  const at=(p,key)=>p.locator(`[data-floor="${key}"]`);                 // "Rack-05.3", "Storage shelf.9"
  const unitOn=(p,key,name)=>at(p,key).locator('.map-unit',{hasText:name});
  const rack=(p,name)=>p.locator(`.map-rack[aria-label="${name}"]`);
  const tab=(p,name)=>p.getByRole('navigation',{name:'Main'}).getByRole('link',{name,exact:true}).click();
  // A click on a floor, on a shelf or on a rack's name selects it; the band under the map is about it then.
  async function pick(p,key){
   const place=at(p,key);
   if(!await place.count())await rack(p,key).locator('h2 button').click();
   else await (await place.locator('.map-srv').count()?place.locator('.map-srv'):place).click();
   return p.locator('.dock');
  }
  const windowOf=(p,kind)=>p.locator(`[data-window="${kind}"]`);
  const shut=async w=>{await w.locator('.lab-window-close').click();await w.waitFor({state:'detached'});};
  const dialogOf=(p,name)=>p.locator(`[data-dialog="${name}"]`);
  // The question before something typed is lost. It arms its button after a moment, so a double click cannot answer it.
  async function agree(p){const ask=dialogOf(p,'confirm');await ask.waitFor();await p.waitForTimeout(450);await ask.locator('[data-action="confirm"]').click();await ask.waitFor({state:'detached'});}

  // This suite's own equipment: removed first (a fresh record has no movement history), and again at the end.
  const dropOwn=d=>{for(const rack of Object.keys(d))d[rack]=d[rack].filter(i=>![ITEM,SPARE,NIC,OLD].includes(i.id));};
  cleanup=()=>putItems(dropOwn);
  await putItems(dropOwn);
  await putItems(d=>{d['Rack-05']=[...(d['Rack-05']||[]),{id:ITEM,name:'B08 Switch',type:'switch',u:3,notes:'before'}];});

  const page=await newPage(admin);
  const puts=[];page.on('request',r=>{if(r.method()==='PUT'&&r.url().endsWith('/api/rack-items'))puts.push(r.url());});
  await lab(page);

  // ── RACK-1: a unit opens its window from the band of its floor; the window saves only its own changes ──
  const unit=windowOf(page,'unit'),notes=unit.locator('#unit-notes'),edit=unit.locator('[data-action="edit-unit"]'),save=unit.locator('[data-action="save-unit"]');
  await unitOn(page,'Rack-05.3','B08 Switch').waitFor();
  await (await pick(page,'Rack-05.3')).locator('[data-action="open-unit"]').click();
  await edit.waitFor();
  assert.equal(new URL(page.url()).searchParams.get('open'),`unit:${ITEM}`,'the unit window, over the map');
  let before=puts.length;
  await edit.click();await notes.waitFor();
  await save.click();await notes.waitFor({state:'detached'});await page.waitForTimeout(300);
  assert.equal(puts.length,before,'Save without a change sends nothing');
  await edit.click();await notes.fill('after B08');
  await scan(`/${ITEM}/barcode`,{code:'B08-BC-1'});
  await scan(`/${ITEM}/location`,{rack:'Rack-05',u:4,position:'L'});
  const scanned=find((await items()).data,ITEM).item;assert.equal(moved(scanned),1);
  // The change feed brings the scans into the open window: what nobody typed in follows, what is typed stays.
  await unit.locator('[data-barcode-linked]',{hasText:'B08-BC-1'}).waitFor({timeout:20000});
  await unit.locator('[data-action="place"]',{hasText:'Rack-05, floor 4, L'}).waitFor();
  assert.deepEqual([await unit.locator('#unit-shelf_position').inputValue(),await notes.inputValue()],['L','after B08']);
  before=puts.length;
  await save.click();
  await page.locator('.lab-toast',{hasText:'Saved B08 Switch.'}).waitFor();
  assert.ok(puts.length>before);
  const saved=find((await items()).data,ITEM);
  assert.deepEqual([saved.rack,saved.item.u,saved.item.shelf_position,saved.item.barcode,saved.item.notes],['Rack-05',4,'L','B08-BC-1','after B08']);
  assert.equal(saved.item.tracking_history.length,scanned.tracking_history.length,'the save adds no movement event');
  pass('RACK-1 a unit opens its window from the band of its floor; Save without a change sends nothing; scans made elsewhere reach the open window, and its save keeps the barcode, the floor and the position');

  // ── RACK-2: a place by its number: a whole number from 0 to 42 ──
  // says: what the dialog's main button says after 42 was taken.
  async function byNumber(dialog,main,says){
   const now=await main.innerText();
   await dialog.getByRole('button',{name:'Another place or a position'}).click();
   const form=dialog.locator('.sc-otherform'),number=form.getByLabel(/^Floor/),use=form.getByRole('button',{name:'Use this place'}),why=form.getByRole('alert');
   await form.getByLabel('Rack or storage').selectOption('Rack-05');
   assert.equal(await why.count(),0);
   for(const bad of ['-1','43','1.5','99']){
    await number.fill(bad);
    assert.equal(await use.isDisabled(),true,`${bad} is no place`);
    assert.match(await why.innerText(),/whole number from 0 to 42/,`why ${bad} is refused`);
    await number.press('Enter');
    assert.deepEqual([await form.isVisible(),await main.innerText()],[true,now],`${bad} is not taken with Enter either`);
   }
   await number.fill('42');await why.waitFor({state:'detached'});await use.click();
   await form.waitFor({state:'detached'});
   assert.equal(await main.innerText(),says);
  }
  before=puts.length;
  await unit.locator('[data-action="move-unit"]').click();
  const move=dialogOf(page,'unit-move');await move.waitFor();
  await byNumber(move,move.locator('[data-action="confirm-move"]'),'Move to Rack-05, U 42');
  await move.getByRole('button',{name:'Cancel'}).click();await move.waitFor({state:'detached'});
  await shut(unit);
  await (await pick(page,'Rack-05.3')).locator('[data-action="add-unit"]').click();
  const add=dialogOf(page,'add-unit');await add.waitFor();
  await add.locator('[data-field="name"]').fill('B08 bad U');
  await add.locator('[data-action="change-place"]').click();
  await byNumber(add,add.locator('[data-action="confirm-add-unit"]'),'Add to Rack-05, U 42');
  await page.keyboard.press('Escape');await agree(page);await add.waitFor({state:'detached'});
  assert.equal(puts.length,before,'nothing was sent');
  pass('RACK-2 a place by its number: -1, 43, 1.5 and 99 are not taken, by a click or with Enter, and the form says why; 42 is; in Move and in Add unit');

  // ── RACK-3: units moved elsewhere show up without a page reload ──
  await scan(`/${ITEM}/location`,{rack:'Rack-05',u:1,position:''});
  const asked=Date.now();await unitOn(page,'Rack-05.1','B08 Switch').waitFor({timeout:20000});
  const byItself=Math.round((Date.now()-asked)/1000);
  await tab(page,'Power');await page.locator('[data-page-lab]').waitFor({state:'detached'});
  await scan(`/${ITEM}/location`,{rack:'Rack-05',u:4,position:''});
  await tab(page,'Lab');
  await unitOn(page,'Rack-05.4','B08 Switch').waitFor({timeout:4000});
  pass(`RACK-3 a unit that was moved elsewhere is shown on its new floor after ${byItself} s, and right away on the way from Power to Lab`);

  // ── RACK-1: the open unit is deleted in another session: its window says so, and the map goes on ──
  await (await pick(page,'Rack-05.4')).locator('[data-action="open-unit"]').click();
  await edit.click();await notes.waitFor();
  await putItems(dropOwn);
  await unit.getByText('It is no longer in the equipment list.').waitFor({timeout:20000});
  assert.equal(await unit.locator('#unit-notes, [data-action="save-unit"], [data-action="move-unit"]').count(),0,'nothing is left to save');
  await shut(unit);
  await putItems(d=>{d['Rack-05']=[...(d['Rack-05']||[]),{id:ITEM,name:'B08 Switch',type:'switch',u:3,notes:'back'}];});
  await unitOn(page,'Rack-05.3','B08 Switch').waitFor({timeout:20000});
  pass('RACK-1 the open unit was deleted elsewhere: its window says so and has nothing to save; the map goes on following the equipment list');

  // ── RACK-5: an outlet named "empty" is no server anywhere ──
  const group=page.locator('.tb-g',{hasText:'Rack-06'}),opt64=page.locator('[data-row="opt64"]');
  await lab(page,'&view=table');
  assert.match(await group.innerText(),/4 servers/);assert.match(await opt64.innerText(),/Floor 4/);
  await labels('pdu6',{'1':'OPT61','2':'OPT62','3':'OPT63','4':'empty'});
  try{
   await page.reload();await settled(page);
   await group.filter({hasText:'3 servers'}).waitFor({timeout:20000});
   assert.equal(await page.locator('[data-row="empty"]').count(),0);
   assert.match(await opt64.innerText(),/No outlet/,'OPT64 is still known by its ping monitor, on no floor');
   await lab(page);
   assert.equal(await at(page,'Rack-06.4').locator('.map-srv').innerText(),'Free');
   assert.match(await page.locator('[data-device="pdu6"] [data-o="4"]').getAttribute('title'),/^Outlet 4: no name/);
   assert.match(await page.locator('.map-key').innerText(),/Not on a floor: 1 server/);
   const dock=await pick(page,'Rack-06');
   assert.match(await dock.locator('.d-who').innerText(),/1 free floor/);
   assert.deepEqual(await dock.locator('.d-place b').allInnerTexts(),['OPT61','OPT62','OPT63','Free'],'its details say the same');
   assert.equal(await page.locator('.lab').getByText(/^empty$/i).count(),0);
  }finally{await labels('pdu6',{'1':'OPT61','2':'OPT62','3':'OPT63','4':'OPT64'});}
  pass('RACK-5 an outlet named "empty" is no server: Rack-06 has 3 servers and a free floor (table, map, the rack\'s details); OPT64, whose outlet it was, is listed as on no floor');

  // ── LOC-3 + CONN-4: the shelves of Main storage, and places nobody saved ──
  // Earlier suites on a reused fixture may have pinned or moved servers: remember what is there and put it back after.
  const kept={overrides:await layout('/api/rack-overrides'),slots:await layout('/api/rack-slots'),order:await layout('/api/rack-positions')};
  const RACK01=['opt11','opt12','opt13','opt14'];
  // Rack-01 gets the shared vector of automatic floors (C7): only OPT13 is saved, at the old number U 7; no order, nobody moved away.
  await putLayout('/api/rack-overrides',d=>{d.opt63='Storage-Main';d.opt72='Storage-Main';RACK01.forEach(id=>delete d[id]);});
  await putLayout('/api/rack-slots',d=>{d['Storage-Main']={...(d['Storage-Main']||{}),opt72:3};delete d['Storage-Main'].opt63;d['Rack-01']={opt13:7};});
  await putLayout('/api/rack-positions',d=>{delete d['Rack-01'];});
  // Main storage: OPT72 and a NIC share shelf 3, Spare is in the storage as a whole (u 0), an old record sits at u 20.
  await putItems(d=>{d['Storage-Main']=[...(d['Storage-Main']||[]).filter(i=>![SPARE,NIC,OLD].includes(i.id)),{id:SPARE,name:'Spare',type:'other',u:0},
   {id:NIC,name:'Shelf3 NIC',type:'other',u:3},{id:OLD,name:'Old U20',type:'other',u:20}];});
  try{
   await lab(page);
   const main=rack(page,'Storage-Main'),shelf=n=>at(page,`Storage-Main.${n}`);
   await shelf(3).filter({hasText:'OPT72'}).waitFor();
   assert.deepEqual(await main.locator('[data-floor]').evaluateAll(els=>els.map(e=>e.dataset.floor)),SHELVES.map(n=>`Storage-Main.${n}`),'16 shelves are always drawn, in their order');
   assert.deepEqual(await main.locator('[data-floor] > i').allInnerTexts(),SHELVES.map(String),'each with its number');
   assert.match(await shelf(1).innerText(),/OPT63/);
   const empty=main.locator('[data-floor][aria-label$="free"]');
   assert.equal(await empty.count(),14);assert.match(await empty.first().getAttribute('aria-label'),/shelf 2, free$/);
   // One line per shelf: its server, and what else is on it as "+N"; the band has all of it.
   assert.equal(await shelf(3).locator('.map-xtra').innerText(),'+1');
   assert.equal(await shelf(3).locator('.map-xtra').getAttribute('title'),'Shelf3 NIC');
   for(const n of SHELVES){
    const dock=await pick(page,`Storage-Main.${n}`);
    await dock.locator('.d-who').getByText(new RegExp(`Storage-Main, shelf ${n}( \\(automatic\\))?$`)).first().waitFor();
    for(const action of ['scan-unit','add-unit'])assert.equal(await dock.locator(`[data-action="${action}"]`).count(),1,`shelf ${n}: ${action}`);
    if(n===3)assert.match(await dock.locator('.d-units').innerText(),/Shelf3 NIC/);
   }
   // What is saved outside the shelves is not lost: counted at the name, listed in the details.
   const others=main.locator('.map-other');
   assert.match(await others.innerText(),/^\+2/);assert.equal(await others.getAttribute('title'),'Spare, Old U20');
   await others.click();
   const outside=page.locator('.dock .d-list',{hasText:'Saved outside its shelves'});
   assert.deepEqual((await outside.locator('.d-place').evaluateAll(els=>els.map(e=>[e.children[1].textContent,e.children[3].textContent]))),[['Spare','Whole storage'],['Old U20','U 20']]);
   pass('LOC-3 Main storage always has shelves 1 to 16, one line per shelf ("+1" for the NIC beside OPT72), each offers Scan barcode and Add unit; Spare (whole storage) and the old U 20 are counted at its name and listed in its details');

   const auto=key=>at(page,key).locator('.map-auto');
   assert.deepEqual(await main.locator('[data-floor]:has(.map-auto)').evaluateAll(els=>els.map(e=>e.dataset.floor)),['Storage-Main.1'],'OPT63 on shelf 1 is not saved, OPT72 on shelf 3 is');
   assert.match(await shelf(1).getAttribute('title'),/This shelf is not saved/);assert.doesNotMatch(await shelf(3).getAttribute('title'),/not saved/);
   assert.match(await shelf(1).getAttribute('aria-label'),/automatic shelf/);
   assert.deepEqual(await auto('Storage-Main.1').evaluate(e=>{const seen=[];for(let a=e;a&&!a.matches('.map-shelf');a=a.parentElement)seen.push(getComputedStyle(a).opacity);return seen.filter(o=>o!=='1');}),[],'the mark is no faded text');
   // OPT11, OPT12 and OPT14 stand on floors 1-3 because nobody saved a place for them; OPT13 is saved, on no floor of the rack.
   const floors=await rack(page,'Rack-01').locator('[data-floor]').evaluateAll(els=>els.map(e=>[e.querySelector('.map-nm').textContent,!!e.querySelector('.map-auto')]));
   assert.deepEqual(floors,[['OPT11',true],['OPT12',true],['OPT14',true],['Free',false]]);
   assert.equal(await rack(page,'Rack-01').locator('.map-other').getAttribute('title'),'OPT13');
   assert.match(await at(page,'Rack-01.1').locator('.map-ln').first().getAttribute('title'),/This floor is not saved/);
   assert.match(await (await pick(page,'Rack-01.2')).locator('.d-who').innerText(),/Rack-01, floor 2 \(automatic\)/);
   assert.doesNotMatch(await (await pick(page,'Storage-Main.3')).locator('.d-who').innerText(),/automatic/);
   const rows=(await pick(page,'Rack-01')).locator('.d-list',{hasText:'Saved outside its floors'}).locator('.d-place');
   assert.deepEqual(await rows.evaluateAll(els=>els.map(e=>[e.children[1].textContent,e.children[3].textContent])),[['OPT13','U 7']]);
   // The table says the same.
   await lab(page,'&view=table');
   const place=id=>page.locator(`[data-row="${id}"] td`).nth(2).innerText();
   assert.deepEqual([await place('opt11'),await place('opt12'),await place('opt14'),await place('opt13'),await place('opt63'),await place('opt72')],
    ['Floor 1, auto','Floor 2, auto','Floor 3, auto','–','Shelf 1, auto','Shelf 3']);
   pass('CONN-4 a place nobody saved is marked "auto" on the map, in the band and in the table (Main storage shelf 1, Rack-01 floors 1-3), a saved one is not; OPT13, saved at the old U 7, is listed outside the floors');
  }finally{
   await putLayout('/api/rack-overrides',d=>{['opt63','opt72',...RACK01].forEach(id=>restore(d,id,kept.overrides[id]));});
   await putLayout('/api/rack-positions',d=>{restore(d,'Rack-01',kept.order['Rack-01']);});
   await putLayout('/api/rack-slots',d=>{restore(d,'Storage-Main',kept.slots['Storage-Main']);restore(d,'Rack-01',kept.slots['Rack-01']);});
   await putItems(d=>{d['Storage-Main']=(d['Storage-Main']||[]).filter(i=>![SPARE,NIC,OLD].includes(i.id));});
  }

  // ── TPL-1..5: the floor template: one size and one unit slot for every floor, "+N" for the rest, nothing wraps; every
  //    rack of type Storage (the fixture's "Storage shelf") has 16 shelves ──
  {
   const SHOTS=process.env.DCIM_QA_SCREENSHOT_DIR||require('node:os').tmpdir();require('node:fs').mkdirSync(SHOTS,{recursive:true});
   const TPL=['ci-tpl-a','ci-tpl-b','ci-tpl-c','ci-tpl-s1','ci-tpl-s2','ci-tpl-s3','ci-tpl-s4','ci-tpl-move','ci-tpl-sn','ci-tpl-cx1','ci-tpl-cx2','ci-tpl-psu'];
   const LONG='TPL Switch A with a very long name, longer than a whole floor slot is wide, so that it cannot fit',LONG_PN='MQM8790-HS2F-LONG-PART-NUMBER';
   // Owners: 40 characters on OPT63, Hebrew on OPT61 (engineers deactivated and owners cleared after)
   const OWNERS={opt63:'Alexander Konstantinopolsky-Vanderbilt QA',opt61:'אברהם כהן-לוי בדיקה'};const ownerIds=[];
   const dropTpl=d=>{for(const name of Object.keys(d))d[name]=d[name].filter(i=>!TPL.includes(i.id));};
   const kept={overrides:await layout('/api/rack-overrides'),slots:await layout('/api/rack-slots')};
   try{
    // Rack-06: two servers on floor 1 and two on floor 3 (old data); floor 2 has only its Switch 06, floor 4 is empty;
    // floor 3 also has three units and a cooling unit.
    // Storage shelf: OPT72 on shelf 3, four units on shelf 5, two long names that differ at their end on shelves 6 and 8.
    await putLayout('/api/rack-slots',d=>{d['Rack-06']={opt61:1,opt62:1,opt63:3,opt64:3};d['Storage shelf']={opt72:3};});
    await putLayout('/api/rack-overrides',d=>{d.opt72='Storage shelf';});
    await putItems(d=>{dropTpl(d);
     d['Rack-05']=[...(d['Rack-05']||[]),{id:'ci-tpl-move',name:'TPL Move me',type:'other',u:1,part_number:'PN-MOVE'},
      {id:'ci-tpl-sn',name:'TPL QM8790',type:'switch',u:4,part_number:'MQM8790-HS2F',serial_number:'MT2231X12345',model:'QM8790',mac:'02:00:00:00:00:66'}];
     d['Rack-06']=[...(d['Rack-06']||[]),{id:'ci-tpl-a',name:LONG,type:'switch',u:3,part_number:LONG_PN,serial_number:'SN-TPL-A',model:'QM8790',mac:'02:00:00:00:00:0A'},
      {id:'ci-tpl-b',name:'TPL NIC B',type:'other',u:3,part_number:'MCX75310'},{id:'ci-tpl-c',name:'TPL UPS C',type:'ups',u:3}];
     d['Storage shelf']=[...(d['Storage shelf']||[]),...[1,2,3,4].map(n=>({id:`ci-tpl-s${n}`,name:`TPL Shelf item ${n}`,type:'other',u:5,part_number:`PN-S${n}`})),
      ...[1,2].map(n=>({id:`ci-tpl-cx${n}`,name:`Spare ConnectX-7 adapter long name ${n}`,type:'other',u:n===1?6:8,part_number:`MCX75310AAS-NEAT-${n}`})),
      {id:'ci-tpl-psu',name:'Spare PSU 2000W',type:'other',u:7,part_number:'930-9BPSU-0000-000',serial_number:'SN-PSU-1'}];});
    for(const [asset,name] of Object.entries(OWNERS)){
     let r=await admin.c.request.post(origin+'/api/engineers',{data:{name},headers:headers(admin)});
     let person=r.status()===201?await r.json():(await(await admin.c.request.get(origin+'/api/engineers')).json()).find(p=>p.name===name);
     if(!person.active)await admin.c.request.put(origin+`/api/engineers/${person.id}`,{data:{name,active:true},headers:headers(admin)});
     ownerIds.push([person.id,name]);
     r=await admin.c.request.put(origin+`/api/opt-owners/${asset}`,{data:{engineer_id:person.id},headers:headers(admin)});assert.equal(r.status(),200,await r.text());}
    const tp=await newPage(admin);

    // TPL-1: the sizes and places of all floors and shelves, and every text in them that is not drawn as it should be.
    const measure=()=>tp.evaluate(()=>{
     const bad=[],box=e=>{const {left,right,top,bottom,width,height}=e.getBoundingClientRect();return {left,right,top,bottom,width,height};};
     for(const f of document.querySelectorAll('.map-floor, .map-shelf')){
      const own=box(f),walk=document.createTreeWalker(f,NodeFilter.SHOW_TEXT);let n;
      while((n=walk.nextNode())){
       const text=n.textContent.trim(),el=n.parentElement,b=box(el);
       if(!text||!b.width||!b.height||el.closest('.k-sr'))continue;
       // What is in sight of it: its box without what the boxes around it (a "…" line, the slot) cut off.
       const seen={...b};
       for(let a=el.parentElement;a!==f;a=a.parentElement){if(getComputedStyle(a).overflowX==='visible')continue;
        const c=box(a);seen.left=Math.max(seen.left,c.left);seen.right=Math.min(seen.right,c.right);seen.top=Math.max(seen.top,c.top);seen.bottom=Math.min(seen.bottom,c.bottom);}
       if(seen.right-seen.left<1||seen.bottom-seen.top<3)continue;            // it gave way, whole
       const where=`${f.dataset.floor} "${text.slice(0,24)}"`,range=document.createRange();range.selectNodeContents(n);
       const lines=new Set([...range.getClientRects()].filter(r=>r.width>0).map(r=>Math.round(r.top))).size;
       if(lines>1)bad.push(`${where} wraps (${lines} lines)`);
       if(seen.left<own.left-1||seen.right>own.right+1||seen.top<own.top-1||seen.bottom>own.bottom+1)bad.push(`${where} leaves its floor`);
       if(seen.bottom-seen.top<b.height-1)bad.push(`${where} is cut in its height`);
      }
     }
     // Where the lines of a unit slot stand in it, those that can be seen whole
     const lines=f=>{const s=box(f.querySelector('.map-slot'));return [...f.querySelectorAll('.map-slot > * > *')].map(box).filter(b=>b.height>0&&b.left<s.right&&b.bottom<=s.bottom+1).map(b=>Math.round(b.top-s.top));};
     const read=(rack,what)=>({rack:rack.getAttribute('aria-label'),floors:[...rack.querySelectorAll('[data-floor]')].map(f=>({...box(f),...what(f)}))});
     return {bad,racks:[...document.querySelectorAll('.map-racks > .map-rack')].map(r=>read(r,f=>({free:f.querySelector('.map-nm').textContent==='Free',slots:f.querySelectorAll('.map-unit').length,lines:lines(f)}))),
      storages:[...document.querySelectorAll('.map-store')].map(r=>read(r,()=>({})))};
    });
    const spread=list=>Math.max(...list)-Math.min(...list);
    // The PDUs of the lab have 24 outlets, two rows under each rack that the floors make room for; the fixture's have 4.
    const outlets=async route=>{const r=await route.fetch(),list=await r.json();for(const d of list)if(d.kind==='pdu')d.port_count=24;await route.fulfill({response:r,json:list});};
    await tp.route('**/api/devices/',outlets);
    for(const [w,h] of [[1366,768],[1536,864],[1920,1080]]){
     await tp.setViewportSize({width:w,height:h});await lab(tp);
     await unitOn(tp,'Rack-06.3','+3').waitFor();await at(tp,'Storage shelf.5').filter({hasText:'+3'}).waitFor();
     const m=await measure(),floors=m.racks.flatMap(r=>r.floors),shelves=m.storages.flatMap(r=>r.floors);
     assert.deepEqual(m.bad,[],`${w}x${h}: text on the floors`);
     assert.deepEqual([m.racks.length,floors.length,m.storages.length,shelves.length],[7,28,2,32]);
     assert.ok(spread(floors.map(f=>f.height))<=1,`${w}: every floor has one height (${[...new Set(floors.map(f=>Math.round(f.height)))]})`);
     assert.ok(spread(shelves.map(f=>f.height))<=1,`${w}: every shelf has one height (${[...new Set(shelves.map(f=>Math.round(f.height)))]})`);
     assert.deepEqual(m.racks[5].floors.map(f=>f.free),[false,true,false,true],'Rack-06: floors 2 (only a unit) and 4 (nothing) are free, and as high as the full ones');
     assert.equal(await tp.locator('[data-device="pdu1"] [data-o]').count(),24);
     assert.ok(floors.every(f=>f.slots===1&&f.lines.length===3),`${w}: every floor has its one unit slot with three whole lines, filled or empty`);
     assert.equal(new Set(floors.map(f=>f.lines.join())).size,1,`${w}: Name, P/N and S/N stand at the same height in every slot, filled or empty`);
     for(let i=0;i<4;i++){
      const row=[...m.racks.map(r=>r.floors[i]),...m.storages.map(r=>r.floors[i*4])];
      assert.ok(spread(row.map(f=>f.top))<=1,`${w}: floor ${i+1} is on one line in every rack, four shelves beside it (${row.map(f=>Math.round(f.top))})`);}
     assert.ok(m.storages.every(r=>r.floors.every((f,i)=>!i||f.top>r.floors[i-1].top)),`${w}: the shelves stand under each other`);
     await tp.screenshot({path:`${SHOTS}/tpl-map-${w}.png`});
    }
    await tp.unroute('**/api/devices/',outlets);
    pass('TPL-1 at 1366x768, 1536x864 and 1920x1080, with PDUs of 24 outlets, every floor has one height and every shelf one, full or empty; a floor is on one line in all racks, four shelves beside it; every floor has one unit slot with three whole lines at the same places; no text wraps, leaves its floor or is cut in its height');

    // TPL-2: the unit slot: Name, P/N and S/N at fixed places, also when nothing is there; "+N" for the rest
    const slot=key=>at(tp,key).locator('.map-unit').evaluate(e=>[...e.children].map(line=>[...line.children].map(c=>c.textContent)));
    const f3=at(tp,'Rack-06.3'),a=f3.locator('.map-unit');
    assert.deepEqual(await slot('Rack-06.3'),[[LONG,'+3'],['P/N',LONG_PN],['S/N','SN-TPL-A']],'a line each: the name, P/N, S/N');
    assert.deepEqual(await slot('Rack-06.2'),[['Switch 06'],['P/N'],['S/N','TEST-006']],'no P/N recorded: its place is empty');
    assert.deepEqual(await slot('Rack-06.4'),[['Name'],['P/N'],['S/N']],'an empty slot keeps its places');
    assert.deepEqual(await slot('Rack-04.3'),[['Cooling'],['P/N'],['S/N']],'a cooling unit like any unit');
    assert.deepEqual((await a.getAttribute('title')).split('\n'),[LONG,'Switch',`P/N ${LONG_PN}`,'S/N SN-TPL-A','Model QM8790','MAC 02:00:00:00:00:0A',`Owner ${OWNERS.opt63}`],'its tooltip has everything, whole');
    const cut=line=>line.evaluate(e=>[e.children[0].scrollWidth>e.children[0].clientWidth&&getComputedStyle(e.children[0]).textOverflow==='ellipsis',e.children[1].textContent]);
    assert.deepEqual(await cut(a.locator('.map-ln .map-mid')),[true,'ot fit'],'a long name is cut in its middle, its end stays');
    assert.deepEqual(await cut(a.locator('code').first()),[true,'NUMBER'],'a long P/N too');
    const plus=a.locator('.map-xtra');
    assert.equal(await plus.getAttribute('title'),'TPL NIC B, TPL UPS C, Cooling');assert.ok((await plus.boundingBox()).width<=44,'"+3" is small');
    for(const key of ['Rack-06.2','Rack-06.4'])assert.equal(await at(tp,key).locator('.map-nm').innerText(),'Free');
    // The band lists all of them, and each opens its window.
    let dock=await pick(tp,'Rack-06.3');
    const units=dock.locator('.d-units');
    assert.equal(await units.locator('h3').innerText(),'Units on this floor, 4');
    for(const name of [LONG,'TPL NIC B','TPL UPS C','Cooling'])assert.ok((await units.innerText()).includes(name),name);
    const link=units.getByRole('button',{name:'TPL UPS C'});await link.click();
    const uwin=windowOf(tp,'unit');await uwin.locator('.lab-window-name',{hasText:'TPL UPS C'}).waitFor();
    assert.match(await uwin.locator('[data-field="part_number"]').innerText(),/Not recorded/);
    await tp.keyboard.press('Escape');await uwin.waitFor({state:'detached'});
    assert.equal(await tp.evaluate(()=>document.activeElement?.textContent),'TPL UPS C','Escape gives the focus back');
    // Two servers on one floor (old data): the first, and "+1"; the band leads to the other one.
    const f1=at(tp,'Rack-06.1').locator('.map-srv');
    assert.equal(await f1.locator('.map-nm').innerText(),'OPT61');
    assert.deepEqual([await f1.locator('.map-xtra').innerText(),await f1.locator('.map-xtra').getAttribute('title')],['+1','OPT62']);
    assert.match(await f1.getAttribute('aria-label'),/shares the floor with OPT62/);
    dock=await pick(tp,'Rack-06.1');
    await dock.locator('p',{hasText:'Shares the floor with'}).getByRole('button',{name:'OPT62'}).click();
    await dock.locator('.d-who h2',{hasText:'OPT62'}).waitFor();
    assert.match(await dock.locator('.d-who').innerText(),/Rack-06, floor 1/);
    // The search finds a unit behind "+N": the floor stays lit, the list says which unit it was, Enter goes there.
    const search=tp.getByRole('combobox',{name:'Search the lab'});
    await search.fill('TPL UPS C');
    await tp.locator('.lab-map[data-dim]').waitFor();
    assert.deepEqual(await tp.locator('.lab-map .is-hit[data-floor]').evaluateAll(els=>els.map(e=>e.dataset.floor)),['Rack-06.3']);
    assert.deepEqual(await dock.locator('.d-row').evaluateAll(els=>els.map(e=>[e.dataset.kind,e.querySelector('.d-nm').textContent,e.querySelector('.d-why').textContent])),[['server','OPT63','TPL UPS C'],['server','OPT64','TPL UPS C']],'both servers of that floor');
    await search.press('Enter');
    await dock.locator('.d-who h2',{hasText:'OPT63'}).waitFor();
    assert.match(await units.innerText(),/TPL UPS C/);
    assert.deepEqual([await search.inputValue(),await tp.evaluate(()=>!!document.activeElement?.closest('.dock'))],['',true],'the search is done, the keyboard goes on in the band');
    pass('TPL-2 a unit slot shows the name, P/N and S/N on a line each (cut in the middle, the end stays; everything whole in the tooltip, with type, model, MAC and owner); an empty slot keeps Name, P/N, S/N; one unit is shown and "+3" names the others, the band lists all and opens each; two servers on a floor: the first and "+1"; a search finds a unit behind "+N"');

    // TPL-3: the fixture's "Storage shelf" (rack type Storage) is a storage of 16 shelves like Main storage
    const st=rack(tp,'Storage shelf'),shelf=n=>at(tp,`Storage shelf.${n}`);
    await tp.setViewportSize({width:1536,height:900});await lab(tp);
    assert.deepEqual(await st.locator('[data-floor]').evaluateAll(els=>els.map(e=>e.dataset.floor)),SHELVES.map(n=>`Storage shelf.${n}`));
    assert.deepEqual(await st.locator('[data-floor] > i').allInnerTexts(),SHELVES.map(String));
    assert.equal(await st.locator('.map-srv, .map-slot').count(),0,'a shelf is one line, not a server with a unit under it');
    assert.match(await shelf(3).innerText(),/OPT72/);
    assert.deepEqual([await shelf(5).locator('.map-mid').first().textContent(),await shelf(5).locator('code').innerText()],['TPL Shelf item 1','PN-S1'],'the name has the first line, the P/N the second');
    assert.deepEqual([await shelf(5).locator('.map-xtra').innerText(),await shelf(5).locator('.map-xtra').getAttribute('title')],['+3','TPL Shelf item 2, TPL Shelf item 3, TPL Shelf item 4']);
    assert.equal(await st.locator('.map-other').getAttribute('title'),'Spare switch','the unit of the whole storage is counted at the name');
    dock=await pick(tp,'Storage shelf.5');
    assert.match(await dock.innerText(),/3 more units here[\s\S]*TPL Shelf item 2 PN-S2[\s\S]*TPL Shelf item 4 PN-S4/i);
    dock=await pick(tp,'Storage shelf.9');
    assert.match(await dock.locator('.d-who').innerText(),/Storage shelf, shelf 9\s+Free/);
    await dock.locator('[data-action="scan-unit"]').click();
    const scanning=dialogOf(tp,'scan-unit');await scanning.waitFor();
    assert.match(await scanning.innerText(),/They go to Storage shelf, shelf 9/);
    await tp.keyboard.press('Escape');await scanning.waitFor({state:'detached'});
    dock=await pick(tp,'Storage shelf.3');
    await dock.locator('.d-who',{hasText:'Storage shelf, shelf 3'}).waitFor();
    await dock.locator('.d-more').click();await tp.getByRole('menuitem',{name:'All details'}).click();
    const swin=windowOf(tp,'server');await swin.locator('.lab-window-name',{hasText:'OPT72'}).waitFor();
    assert.match(await swin.innerText(),/Storage shelf, shelf 3/);
    await shut(swin);
    pass('TPL-3 "Storage shelf" (rack type Storage) has shelves 1 to 16, a line each (name, P/N under it, "+3"); the band of shelf 5 lists all its units; the free shelf 9 scans onto "Storage shelf, shelf 9"; OPT72\'s band and window say "Storage shelf, shelf 3"');

    // TPL-4: every dialog that asks for a place offers the 16 shelves of a storage, and saves the one that was chosen
    dock=await pick(tp,'Storage shelf.3');
    await dock.locator('.d-more').click();await tp.getByRole('menuitem',{name:'Move to a place from a list'}).click();
    const smove=dialogOf(tp,'server-move'),choice=smove.locator('[data-floor-choice]');await choice.waitFor();
    assert.equal(await smove.getByRole('combobox',{name:/^Rack/}).inputValue(),'Storage shelf');
    assert.deepEqual([await choice.locator('legend').innerText(),await choice.getByRole('radio').count()],['Shelf',16],'a server: shelves 1 to 16');
    await smove.getByRole('button',{name:'Cancel'}).click();await smove.waitFor({state:'detached'});
    const offered=async dialog=>{await dialog.locator('[data-place]').first().waitFor();return dialog.locator('[data-place^="Storage shelf."]').evaluateAll(els=>els.map(e=>Number(e.dataset.place.split('.').pop())));};
    await lab(tp,'&open=cooling:ch7');
    const cwin=windowOf(tp,'cooling'),cmove=dialogOf(tp,'cooling-move');
    await cwin.locator('[data-action="move-cooling"]').click();
    assert.deepEqual(await offered(cmove),[0,...SHELVES],'a cooling unit: the whole storage and its shelves');
    await cmove.getByRole('button',{name:'Cancel'}).click();await shut(cwin);
    await (await pick(tp,'Storage shelf.9')).locator('[data-action="add-unit"]').click();
    const adding=dialogOf(tp,'add-unit');
    assert.equal(await adding.locator('[data-action="confirm-add-unit"]').innerText(),'Add to Storage shelf, shelf 9');
    await adding.locator('[data-action="change-place"]').click();
    assert.deepEqual(await offered(adding),[0,...SHELVES],'a new unit');
    await tp.keyboard.press('Escape');await adding.waitFor({state:'detached'});
    await lab(tp,'&open=unit:ci-tpl-move');
    await uwin.locator('[data-action="move-unit"]').click();
    const umove=dialogOf(tp,'unit-move');
    assert.deepEqual(await offered(umove),[0,...SHELVES],'a unit');
    await umove.locator('[data-place="Storage shelf.9"]').click();
    await umove.getByRole('button',{name:'Move to Storage shelf, shelf 9'}).click();await umove.waitFor({state:'detached'});
    await uwin.locator('[data-action="place"]',{hasText:'Storage shelf, shelf 9'}).waitFor();
    const put=find((await items()).data,'ci-tpl-move');
    assert.deepEqual([put.rack,put.item.u],['Storage shelf',9]);
    await shut(uwin);await shelf(9).filter({hasText:'TPL Move me'}).waitFor();
    // The storage's own window: what is on its shelves, what is free, what is in it as a whole.
    await lab(tp,`&open=${encodeURIComponent('rack:Storage shelf')}&sec=full`);
    const rwin=windowOf(tp,'rack'),part=id=>rwin.locator(`[data-section="${id}"]`);await part('shelves').waitFor();
    assert.deepEqual(await part('shelves').locator('.dv-n').allInnerTexts(),['3','5','6','7','8','9']);
    assert.match(await part('shelves').innerText(),/Shelves 1, 2, 4, 10 to 16 are free/);
    assert.match(await part('other').innerText(),/On no shelf\s+Spare switch\s+Switch\s+Whole storage/);
    await shut(rwin);
    pass('TPL-4 the 16 shelves of "Storage shelf" are offered in the Move of a server, of a cooling unit and of a unit and in Add a unit; a unit moved onto shelf 9 is saved there; its window lists the used shelves, the free ones and the whole storage');

    // TPL-5: what must be readable at 1366x768 (the common laptop) and at 1920x1080 without pointing at anything
    // whole: all of the element is drawn, nothing of it is cut off by itself or by a box around it
    const whole=locator=>locator.evaluate(el=>{
     const r=el.getBoundingClientRect();let {left,right,top,bottom}=r;
     for(let a=el.parentElement;a&&a!==document.body;a=a.parentElement){if(getComputedStyle(a).overflowX==='visible')continue;
      const q=a.getBoundingClientRect();left=Math.max(left,q.left);right=Math.min(right,q.right);top=Math.max(top,q.top);bottom=Math.min(bottom,q.bottom);}
     return r.width>0&&r.height>0&&![el,...el.querySelectorAll('*')].some(x=>getComputedStyle(x).display!=='inline'&&x.scrollWidth>x.clientWidth+1)&&right-left>=r.width-1&&bottom-top>=r.height-1;});
    const ending=line=>line.locator('span').nth(1);
    const edge=(key,sel)=>at(tp,key).evaluate((e,sel)=>getComputedStyle(sel?e.querySelector(sel):e).boxShadow,sel);
    const scrolls=()=>tp.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth);
    for(const [w,h] of [[1366,768],[1920,1080]]){
     await tp.setViewportSize({width:w,height:h});await lab(tp);await unitOn(tp,'Rack-06.3','+3').waitFor();
     // Storage: two names and P/Ns that differ only at their end; in a low window the P/Ns wait until the band is folded.
     for(const n of [1,2]){
      const line=shelf(n===1?6:8).locator('.map-ln .map-mid');
      assert.equal(await ending(line).textContent(),`name ${n}`);assert.ok(await whole(ending(line)),`${w}: "... name ${n}" can be told apart`);}
     assert.ok(await whole(shelf(7).locator('.map-ln .map-mid')),`${w}: "Spare PSU 2000W" is whole`);
     if(w===1366)await tp.locator('.d-fold').click();
     for(const n of [1,2]){
      const pn=shelf(n===1?6:8).locator('code');
      assert.equal(await ending(pn).textContent(),`NEAT-${n}`);assert.ok(await whole(ending(pn)),`${w}: P/N ...-${n} keeps its end`);}
     if(w===1366)await tp.locator('.d-fold').click();
     // The kind of a unit is only the colour of its edge, the one of the legend.
     for(const [type,key,sel] of [['switch','Rack-06.2','.map-unit'],['cooling','Rack-04.3','.map-unit'],['other','Storage shelf.6',null]]){
      const colour={switch:'rgb(90, 169, 240)',cooling:'rgb(99, 208, 220)',other:'rgb(115, 125, 112)'}[type];
      assert.equal(await edge(key,sel),`${colour} 3px 0px 0px 0px inset`,type);
      if(type!=='other')assert.equal(await tp.locator(`.map-key .map-edge[data-type="${type}"]`).evaluate(e=>getComputedStyle(e).backgroundColor),colour);}
     // A P/N and an S/N of 12 characters are whole in a slot; the values stand under each other.
     const values=at(tp,'Rack-05.4').locator('.map-unit code');
     assert.deepEqual(await values.allTextContents(),['MQM8790-HS2F','MT2231X12345']);
     assert.ok(await whole(values.nth(0))&&await whole(values.nth(1)),`${w}: a 12-character P/N and S/N are whole`);
     assert.ok(spread(await values.evaluateAll(els=>els.map(e=>e.getBoundingClientRect().left)))<=2);
     assert.ok(spread(await at(tp,'Rack-05.4').locator('.map-unit > *').evaluateAll(els=>els.map(e=>e.getBoundingClientRect().left)))<=1,`${w}: the three lines start at one place`);
     const watts=tp.locator('.map-floor:not(.is-free) .map-w'),drawn=await watts.allInnerTexts();
     assert.deepEqual([drawn.filter(t=>/^\d+ W$/.test(t)).length,drawn.filter(t=>t==='– W').length],[22,3],`${w}: the watts of every server that has a reading, and no number for the PDU that is offline`);
     for(let i=0;i<drawn.length;i++)assert.ok(await whole(watts.nth(i)),`${w}: ${drawn[i]} is whole`);
     // A long owner gives way to nothing but its own line, and is whole in the tooltip and in the band; Hebrew starts where Latin does.
     const owner=key=>at(tp,key).locator('.map-srv .map-ln').nth(1).locator('.k-cut');
     assert.equal(await owner('Rack-06.3').getAttribute('title'),OWNERS.opt63);
     const start=async key=>(await owner(key).evaluate(e=>e.getBoundingClientRect().left-e.closest('.map-srv').getBoundingClientRect().left));
     assert.equal(await owner('Rack-06.1').innerText(),OWNERS.opt61);assert.ok(Math.abs(await start('Rack-06.1')-await start('Rack-06.3'))<=1);
     dock=await pick(tp,'Rack-06.3');
     const said=dock.locator('.d-line',{hasText:'Owner'}).locator('.d-f1');
     assert.equal(await said.innerText(),OWNERS.opt63);assert.ok(await whole(said),`${w}: the band has the whole owner`);
     assert.equal(await scrolls(),false);
     await tp.screenshot({path:`${SHOTS}/tpl5-map-${w}.png`});
     // Under the server its connections instead: the outlet is whole, also beside such an owner.
     await lab(tp,'&under=connections');
     const outlet=at(tp,'Rack-06.3').locator('[data-w="pdu"] dd');
     assert.equal(await outlet.innerText(),'Outlet 3');assert.ok(await whole(outlet),`${w}: "Outlet 3" is whole`);
     // The table: unit, P/N and S/N of every server's floor in columns, all columns in sight.
     await lab(tp,'&view=table');
     const heads=await tp.locator('.lab-table thead th').allInnerTexts(),cellOf=(id,head)=>tp.locator(`[data-row="${id}"] > *`).nth(heads.indexOf(head));
     assert.deepEqual([await cellOf('opt63','P/N').textContent(),await cellOf('opt63','S/N').textContent(),await cellOf('opt61','P/N').textContent()],[LONG_PN,'SN-TPL-A','–']);
     assert.deepEqual([await cellOf('opt63','Unit').textContent(),await cellOf('opt63','Unit').getAttribute('title')],[`${LONG} +2`,`${LONG}, TPL NIC B, TPL UPS C`]);
     const inCell=await cellOf('opt61','Owner').evaluate(td=>{const range=document.createRange();range.selectNodeContents(td);return [td.textContent,Math.round(range.getBoundingClientRect().left-td.getBoundingClientRect().left)];});
     assert.equal(inCell[0],OWNERS.opt61);assert.ok(inCell[1]<=16,`${w}: the Hebrew owner sits at the start of its cell (${inCell[1]} px)`);
     assert.ok(await tp.locator('.lab-table').evaluate(e=>e.scrollWidth<=e.clientWidth),`${w}: Outlet, Switch and Actions stay in sight`);
     assert.equal(await scrolls(),false);
     await tp.screenshot({path:`${SHOTS}/tpl5-table-${w}.png`});
    }
    // The window of a rack names the P/N and the S/N of everything on it, whole; also on a phone.
    const rowsOf=n=>part(`floor-${n}`).locator('.dv-things li').evaluateAll(els=>els.map(e=>[...e.children].map(c=>c.textContent)));
    for(const [w,h] of [[1366,768],[390,844]]){
     await tp.setViewportSize({width:w,height:h});await lab(tp,'&open=rack:Rack-06&sec=full');await part('floor-3').waitFor();
     assert.deepEqual(await rowsOf(3),[[LONG,`P/N ${LONG_PN}`,'S/N SN-TPL-A'],['TPL NIC B','P/N MCX75310'],['TPL UPS C','UPS'],['Cooling','Cooling unit']]);
     for(const code of await part('floor-3').locator('.dv-things code').all()){await code.scrollIntoViewIfNeeded();assert.ok(await whole(code),`${w}: ${await code.innerText()} is whole`);}
     assert.equal(await scrolls(),false,`${w}: no sideways scroll`);
     await tp.screenshot({path:`${SHOTS}/tpl5-rack-${w}.png`});
    }
    pass('TPL-5 at 1366x768 and 1920x1080: storage names and P/Ns that differ at their end can be told apart, "Spare PSU 2000W" and a 12-character P/N and S/N are whole, the kind of a unit is the colour of its edge, watts on every floor with a reading, a 40-character owner whole in the band, "Outlet 3" whole beside it, Hebrew starts where Latin does; the table has unit, P/N and S/N with every column in sight; a rack\'s window names every P/N and S/N, also at 390 px; no sideways scroll');
    await tp.close();
   }finally{
    await putItems(dropTpl);
    for(const asset of Object.keys(OWNERS))await admin.c.request.put(origin+`/api/opt-owners/${asset}`,{data:{engineer_id:null},headers:headers(admin)});
    for(const [id,name] of ownerIds)await admin.c.request.put(origin+`/api/engineers/${id}`,{data:{name,active:false},headers:headers(admin)});
    await putLayout('/api/rack-slots',d=>{restore(d,'Rack-06',kept.slots['Rack-06']);restore(d,'Storage shelf',kept.slots['Storage shelf']);});
    await putLayout('/api/rack-overrides',d=>{restore(d,'opt72',kept.overrides.opt72);});
   }
  }

  // ── RACK-4: a phone: nothing scrolls sideways, and what closes or moves something is inside the screen ──
  const phone=await newPage(admin,{width:375,height:812});
  const fits=async what=>assert.equal(await phone.evaluate(()=>Math.max(document.documentElement.scrollWidth,document.body.scrollWidth)),375,`no sideways scroll: ${what}`);
  const inside=async(locator,what)=>{const b=await locator.boundingBox();assert.ok(b&&b.x>=0&&b.x+b.width<=375&&b.y>=0&&b.y+b.height<=812,`${what} is inside the screen (${JSON.stringify(b)})`);};
  await lab(phone);await fits('the map');
  const sheet=await pick(phone,'Rack-05');await sheet.locator('.d-place').first().waitFor();
  await fits('the sheet of a rack');await inside(sheet.getByRole('button',{name:'Close the details'}),'its Close');
  await sheet.locator('.d-more').click();await phone.getByRole('menuitem',{name:'All details'}).click();
  const rackWindow=windowOf(phone,'rack');await rackWindow.locator('.dv-things').first().waitFor();
  await fits('the window of a rack');await inside(rackWindow.locator('.lab-window-close'),'its Close');
  await rackWindow.getByRole('button',{name:'B08 Switch'}).click();
  const unitWindow=windowOf(phone,'unit');await unitWindow.locator('[data-action="move-unit"]').waitFor();
  await fits('the window of a unit');await inside(unitWindow.locator('.lab-window-close'),'its Close');await inside(unitWindow.locator('[data-action="move-unit"]'),'its Move');
  await unitWindow.locator('[data-action="edit-unit"]').click();await unitWindow.locator('#unit-notes').waitFor();
  await fits('its open form');await unitWindow.locator('[data-action="save-unit"]').scrollIntoViewIfNeeded();await inside(unitWindow.locator('[data-action="save-unit"]'),'its Save');
  await unitWindow.locator('[data-action="cancel-unit"]').click();await shut(unitWindow);
  await lab(phone);await pick(phone,'Rack-05.1');await sheet.locator('.d-who h2',{hasText:'OPT51'}).waitFor();
  await fits('the sheet of a server');await inside(sheet.getByRole('button',{name:'Close the details'}),'its Close');
  await sheet.locator('.d-more').click();await phone.getByRole('menuitem',{name:'All details'}).click();
  const serverWindow=windowOf(phone,'server');await serverWindow.locator('.lab-window-name',{hasText:'OPT51'}).waitFor();
  await fits('the window of a server');await inside(serverWindow.locator('.lab-window-close'),'its Close');
  await shut(serverWindow);
  pass('RACK-4 at 375 px nothing scrolls sideways: the map, the sheets of a rack and a server, the windows of a rack, a unit (also its open form) and a server; Close, Move and Save are inside the screen');

  await cleanup();cleanup=null;
  assert.deepEqual({errors,dialogs},{errors:[],dialogs:[]});
  console.log(`OK ${passed.length} checks`);
 }finally{if(cleanup)await cleanup().catch(()=>{});await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
