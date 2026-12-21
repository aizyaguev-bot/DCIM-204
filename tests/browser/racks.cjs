// DCIM Racks view on the isolated fixture (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1). Since one-place
// WP-5 a unit opens its unit window and a server its server window (both modes); the unit form's own checks (409, owner,
// Move, Delete) are tests/browser/unit-window.cjs.
// RACK-1 the unit window saves only its own changes / a unit deleted elsewhere, RACK-2 U validation, RACK-3 equipment
// reload, RACK-4 phone width,
// RACK-5 non-server labels, LOC-3 Main storage shelves, CONN-4 auto-placed shelves, TPL-1..5 the floor template (one size for
// every floor, fixed labelled unit slots, +N, no wrapping; every rack of type Storage has 16 shelves; names, P/N, S/N,
// watts and PDU feeds readable at 1366), SCAN-1..13 Scan barcode (add units to a
// server's floor with a USB scanner or a stubbed camera; serial, part number, model and MAC saved as the unit's own
// fields, shown and edited in its panels; Undo keeps a unit someone else changed; a label that contradicts its unit is
// refused; the scanned code is the Serial number and the Name is the product). Every change it makes is undone.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const origin=process.env.DCIM_PREVIEW_URL||'http://127.0.0.1:8770';
const PASSWORD='test-password-123';
const ITEM='ci-b08-rack1', SPARE='ci-b08-spare', NIC='ci-st16-nic', OLD='ci-st16-old';
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'});
 const errors=[],passed=[];let cleanup=null;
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

  // This suite's own equipment: removed first (a fresh record has no movement history), and again at the end.
  const dropOwn=d=>{for(const rack of Object.keys(d))d[rack]=d[rack].filter(i=>![ITEM,SPARE,NIC,OLD].includes(i.id)&&!String(i.serial_number||'').startsWith('SNST16'));};
  cleanup=()=>putItems(dropOwn);
  await putItems(dropOwn);
  await putItems(d=>{d['Rack-05']=[...(d['Rack-05']||[]),{id:ITEM,name:'B08 Switch',type:'switch',u:3,notes:'before'}];});

  const page=await admin.c.newPage();page.on('pageerror',e=>errors.push(e.message));
  const dialogs=[];page.on('dialog',d=>{dialogs.push(d.message());d.accept().catch(()=>{});});
  const puts=[];page.on('request',r=>{if(r.method()==='PUT'&&r.url().endsWith('/api/rack-items'))puts.push(r.url());});
  const card=rack=>page.locator(`[data-rack-id="${rack}"]`);
  const cell=name=>page.locator(`.equipment-cell:has(.equipment-name[title="${name}"])`);
  // A unit behind its floor's "+N units" chip (the floor template has one unit slot): open that list first.
  // The unit cell by its id (several units can share a product name), opening its floor's "+N" list when it is behind it.
  async function revealId(pg,id){const c=pg.locator(`.equipment-cell[data-item-id="${id}"]`).first();await c.waitFor({state:'attached'});
   if(!(await c.isVisible()))await pg.locator('.floor-more').filter({has:c}).first().locator('.floor-more-toggle').first().click();await c.waitFor();}
  async function reveal(pg,name){const c=pg.locator(`.equipment-cell:has(.equipment-name[title="${name}"])`).first();await c.waitFor({state:'attached'});
   if(!(await c.isVisible()))await pg.locator('.floor-more').filter({has:c}).first().locator('.floor-more-toggle').first().click();await c.waitFor();}
  await page.goto(origin+'/?tab=racks');
  await cell('B08 Switch').waitFor();
  await page.locator('button.edit-toggle').click();
  assert.equal(await page.locator('button.edit-toggle').getAttribute('aria-pressed'),'true');

  // ── RACK-1: a unit's click opens its unit window (Edit mode too); it saves only its own changes ──
  const panel=page.locator('[data-window="unit"]');
  await cell('B08 Switch').locator('.slot-field[data-field="part_number"]').click();
  await panel.locator('#unit-form-notes').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('open'),`unit:${ITEM}`,'the unit window, over Racks');
  const save=panel.locator('[data-action="save-unit"]');
  let before=puts.length;
  await save.click();await panel.getByText('No changes to save.').waitFor();await page.waitForTimeout(300);
  assert.equal(puts.length,before,'An unchanged form must not save');
  await scan(`/${ITEM}/barcode`,{code:'B08-BC-1'});
  await scan(`/${ITEM}/location`,{rack:'Rack-05',u:4,position:'L'});
  const scanned=find((await items()).data,ITEM).item;assert.equal(moved(scanned),1);
  const historyBefore=scanned.tracking_history.length;
  // the change feed brings the scans into the open window (the fields nobody typed in follow the saved unit)
  await page.waitForFunction(()=>document.querySelector('#unit-form-barcode')?.value==='B08-BC-1'&&document.querySelector('#unit-form-position')?.value==='L',null,{timeout:20000});
  assert.equal(await panel.locator('#unit-form-u').inputValue(),'4');
  await panel.locator('#unit-form-notes').fill('after B08');
  let answer=page.waitForResponse(r=>r.url().endsWith('/api/rack-items')&&r.request().method()==='PUT');
  await save.click();
  let status=(await answer).status();
  if(status===409){   // a save that raced the reload: refused, the edit kept; the next one goes through
   assert.equal(await panel.locator('#unit-form-notes').inputValue(),'after B08','The edit is kept');
   answer=page.waitForResponse(r=>r.url().endsWith('/api/rack-items')&&r.request().method()==='PUT');
   await save.click();status=(await answer).status();
  }
  assert.equal(status,200);
  await panel.getByText('Saved').waitFor();
  let saved=find((await items()).data,ITEM);
  assert.equal(saved.rack,'Rack-05');assert.equal(saved.item.barcode,'B08-BC-1');assert.equal(saved.item.u,4);
  assert.equal(saved.item.shelf_position,'L');assert.equal(saved.item.notes,'after B08');
  assert.equal(saved.item.tracking_history.length,historyBefore,'The save adds no movement event');assert.equal(moved(saved.item),1);
  passed.push('RACK-1 a unit click in Edit mode opens its unit window; an unchanged Save sends nothing; scans saved elsewhere reach the open window and its save keeps barcode, U and position');

  // ── RACK-2: U must be a whole number from 0 to 42 ──
  const uInput=panel.locator('#unit-form-u');
  before=puts.length;
  for(const bad of ['-1','43','1.5']){
   await uInput.fill(bad);
   await panel.getByRole('alert').filter({hasText:'U slot must be a whole number from 0 to 42.'}).waitFor();
   assert.equal(await uInput.getAttribute('aria-invalid'),'true');
   assert.equal(await save.isDisabled(),true);
   await uInput.press('Enter');
  }
  await page.waitForTimeout(400);assert.equal(puts.length,before,'An invalid U is never sent');
  await uInput.fill('4');assert.equal(await panel.getByRole('alert').count(),0);
  await panel.locator('.lab-window-close').click();await panel.waitFor({state:'detached'});
  await card('Rack-05').locator('.rack-card-name').click();
  await page.getByRole('button',{name:'All racks'}).waitFor();
  await page.getByRole('button',{name:'Equipment',exact:true}).click();
  const modal=page.locator('div.fixed.inset-0.z-50').filter({hasText:'Add Equipment — Rack-05'});
  await modal.locator('input[placeholder="e.g. SW-Lab-01"]').fill('B08 bad U');
  await modal.locator('input[aria-label="U slot"]').fill('-1');
  await modal.getByRole('alert').filter({hasText:'U slot must be a whole number from 0 to 42.'}).waitFor();
  assert.equal(await modal.getByRole('button',{name:'Add',exact:true}).isDisabled(),true);
  await modal.locator('input[placeholder="e.g. SW-Lab-01"]').press('Enter');
  await modal.locator('input[aria-label="U slot"]').fill('99');await modal.locator('input[aria-label="U slot"]').press('Enter');
  await page.waitForTimeout(400);assert.equal(puts.length,before,'Add with an invalid U sends nothing');
  await modal.locator('input[aria-label="U slot"]').fill('42');
  assert.equal(await modal.getByRole('button',{name:'Add',exact:true}).isDisabled(),false);
  await page.keyboard.press('Escape');await modal.waitFor({state:'detached'});
  await page.getByRole('button',{name:'All racks'}).click();
  passed.push('RACK-2 U -1 / 43 / 1.5 / 99 shows an error and sends nothing');

  // ── RACK-3: equipment moved elsewhere shows up without a page reload ──
  const shelf=(rack,u,name)=>card(rack).locator(`[data-u-slot="${u}"] .equipment-cell:has(.equipment-name[title="${name}"])`);
  await scan(`/${ITEM}/location`,{rack:'Rack-05',u:6,position:''});
  const t0=Date.now();await shelf('Rack-05',6,'B08 Switch').waitFor({timeout:20000});
  const pollMs=Date.now()-t0;
  const nav=label=>page.locator('nav[aria-label="Main navigation"] button',{hasText:new RegExp(`^${label}$`)}).click();
  await nav('Power');await page.getByText('Amperage per PDU').waitFor();
  await scan(`/${ITEM}/location`,{rack:'Rack-05',u:7,position:''});
  await nav('Racks');
  await shelf('Rack-05',7,'B08 Switch').waitFor({timeout:4000});
  passed.push(`RACK-3 scan move shown after ${Math.round(pollMs/1000)} s and right after Power -> Racks`);

  // ── RACK-1: the open unit was deleted in another session: its window says so, and equipment reloads go on ──
  if(await page.locator('button.edit-toggle').getAttribute('aria-pressed')!=='true')await page.locator('button.edit-toggle').click();
  await cell('B08 Switch').locator('.slot-field[data-field="part_number"]').click();
  await panel.locator('#unit-form-notes').waitFor();
  await putItems(dropOwn);
  await panel.getByText('This unit is no longer in Lab Manager.').waitFor({timeout:20000});
  assert.equal(await panel.locator('#unit-form-notes').count(),0,'nothing left to save');
  await panel.locator('.lab-window-close').click();await panel.waitFor({state:'detached'});
  await putItems(d=>{d['Rack-05']=[...(d['Rack-05']||[]),{id:ITEM,name:'B08 Switch',type:'switch',u:3,notes:'back'}];});
  await shelf('Rack-05',3,'B08 Switch').waitFor({timeout:20000});
  passed.push('RACK-1 unit deleted elsewhere: its open window says "This unit is no longer in Lab Manager." and equipment reloads go on');

  // ── RACK-5: an outlet renamed to "empty" is not an OPT anywhere ──
  const kpi=async()=>{const t=await page.locator('.rack-kpi',{has:page.locator('span',{hasText:/^Servers on$/})}).locator('strong').innerText();const [on,all]=t.split('/').map(Number);return{on,all};};
  const meta=rack=>card(rack).locator('.rack-meta span').first().innerText();
  assert.equal(await meta('Rack-06'),'4 OPTs');
  const k0=await kpi();
  await labels('pdu6',{'1':'OPT61','2':'OPT62','3':'OPT63','4':'empty'});
  try{
   await page.reload();await card('Rack-06').waitFor();
   await page.waitForFunction(()=>document.querySelector('[data-rack-id="Rack-06"] .rack-meta span')?.textContent==='3 OPTs');
   await page.waitForFunction(k=>{const el=[...document.querySelectorAll('.rack-kpi')].find(e=>e.querySelector('span')?.textContent==='Servers on');return el&&el.querySelector('strong').textContent===`${k.on-1}/${k.all-1}`;},k0);
   assert.equal(await card('Rack-06').locator('.server-cell[data-server="empty"]').count(),0);
   await card('Rack-06').locator('.rack-card-name').click();
   // the rack detail's figures line says the same
   await page.locator('#rack-detail-title').waitFor();
   assert.equal(await page.locator('.rack-detail .rack-meta span').first().innerText(),'3 OPTs');
   await page.getByRole('button',{name:'All racks'}).click();
  }finally{await labels('pdu6',{'1':'OPT61','2':'OPT62','3':'OPT63','4':'OPT64'});}
  passed.push('RACK-5 "empty" label: 3 OPTs on the card and in the detail, KPI down by 1/1');

  // ── LOC-3 + CONN-4: Main storage shelves, auto-placed shelves ──
  // Earlier suites on a reused fixture may have pinned or moved OPTs: remember what is there and put it back after.
  const layout=async path=>(await operator.c.request.get(origin+path)).json();
  const kept={overrides:await layout('/api/rack-overrides'),slots:await layout('/api/rack-slots'),order:await layout('/api/rack-positions')};
  const RACK01=['opt11','opt12','opt13','opt14'];
  const restore=(d,key,value)=>{if(value===undefined)delete d[key];else d[key]=value;};
  // Rack-01 gets the shared auto-U vector (C7): only OPT13 saved at U7, no shelf order, no OPT moved away.
  await putLayout('/api/rack-overrides',d=>{d.opt63='Storage-Main';d.opt72='Storage-Main';RACK01.forEach(id=>delete d[id]);});
  await putLayout('/api/rack-slots',d=>{d['Storage-Main']={...(d['Storage-Main']||{}),opt72:3};delete d['Storage-Main'].opt63;d['Rack-01']={opt13:7};});
  await putLayout('/api/rack-positions',d=>{delete d['Rack-01'];});
  // Main storage: OPT72 and a NIC share shelf 3, Spare is the whole unit (u 0), an old item sits at u 20 (above shelf 16).
  await putItems(d=>{d['Storage-Main']=[...(d['Storage-Main']||[]).filter(i=>![SPARE,NIC,OLD].includes(i.id)),{id:SPARE,name:'Spare',type:'other',u:0},
   {id:NIC,name:'Shelf3 NIC',type:'other',u:3},{id:OLD,name:'Old U20',type:'other',u:20}];});
  try{
   await page.reload();
   const storage=card('Storage-Main');
   await storage.locator('.server-cell[data-server="OPT72"]').waitFor();
   const sixteen=Array.from({length:16},(_,i)=>String(i+1));
   assert.deepEqual(await storage.locator('[data-u-slot]').evaluateAll(els=>els.map(e=>e.dataset.uSlot)),[...sixteen,'20','0']);
   assert.equal(await storage.locator('[data-u-slot][data-empty]').count(),14,'shelves 1-16 always drawn; 14 of them are empty');
   assert.deepEqual(await storage.locator('[data-u-slot][data-empty]').first().evaluate(e=>[e.dataset.uSlot,e.querySelectorAll('.unit-slot-empty').length,!!e.querySelector('[data-floor-add]')]),['2',1,true],'an empty shelf keeps its one empty slot and its +');
   assert.deepEqual(await storage.locator('[data-u-slot] .shelf-index').evaluateAll(els=>els.slice(1,16).map(e=>e.title)),sixteen.slice(1).map(n=>`Shelf ${n}`));
   assert.equal(await storage.locator('[data-u-slot="3"] .server-cell[data-server="OPT72"]').count(),1);
   assert.equal(await storage.locator('[data-u-slot="1"] .server-cell[data-server="OPT63"]').count(),1);
   assert.equal(await storage.locator('[data-u-slot="0"] .equipment-cell:has(.equipment-name[title="Spare"])').count(),1);
   // one list per shelf: servers and units together, never the rack's server | units columns
   assert.equal(await storage.locator('[data-units]').count(),0);
   assert.equal(await storage.locator('.floor-servers, .floor-units').count(),0);
   assert.deepEqual(await storage.locator('[data-u-slot="3"][data-shelf-list] .shelf-list > [role="listitem"]').evaluateAll(els=>els.map(e=>e.querySelector('.server-cell')?.dataset.server||e.querySelector('.equipment-cell .equipment-name')?.title)),['OPT72'],'one slot per shelf: OPT72 in it');
   assert.equal(await storage.locator('[data-u-slot="3"] [data-floor-more="shelf"] > .floor-more-toggle').innerText(),'+1','the NIC beside it is behind +1');
   assert.equal(await storage.locator('[data-u-slot="3"] [data-floor-more="shelf"] > .floor-more-list .equipment-cell:has(.equipment-name[title="Shelf3 NIC"])').count(),1);
   assert.equal(await storage.locator('[data-floor-add]').count(),16,'one + per shelf 1-16');
   // old data above shelf 16 is not lost
   assert.equal(await storage.locator('.floors-other').innerText(),'Other · not on shelves 1–16');
   assert.equal(await storage.locator('[data-u-slot="20"] .equipment-cell:has(.equipment-name[title="Old U20"])').count(),1);
   passed.push('LOC-3 Main storage draws shelves 1-16 (empty ones keep their empty slot), one list per shelf (OPT72 + NIC on shelf 3), Spare as the whole unit, old u20 under Other');
   assert.equal(await storage.locator('.shelf-row[data-auto]').count(),1);
   assert.equal(await storage.locator('[data-u-slot="1"][data-auto]').count(),1);
   const autoIndex=storage.locator('[data-u-slot="1"] .shelf-index');
   assert.match(await autoIndex.getAttribute('title'),/^Auto-placed — no saved U/);
   // Auto-placed shelf numbers are italic at full contrast (no opacity on text, RACKS-UI-SPEC §14).
   assert.deepEqual(await autoIndex.evaluate(e=>{const s=getComputedStyle(e);return[s.opacity,s.fontStyle];}),['1','italic']);
   assert.deepEqual(await storage.locator('[data-u-slot="3"] .shelf-index').evaluate(e=>{const s=getComputedStyle(e);return[s.opacity,s.fontStyle,e.title];}),['1','normal','Shelf 3']);
   // Rack-01 (C7 vector): OPT11, OPT12 and OPT14 are auto-placed on U1-U3 and marked; OPT13 is saved at U7 and is not.
   const rack01=card('Rack-01');
   const shelves01=await rack01.locator('.shelf-row').evaluateAll(els=>els.map(e=>[e.dataset.uSlot,e.hasAttribute('data-auto'),
     [...e.querySelectorAll('.server-cell')].map(c=>c.dataset.server)]).filter(r=>r[2].length));
   assert.deepEqual(shelves01,[['1',true,['OPT11']],['2',true,['OPT12']],['3',true,['OPT14']],['7',false,['OPT13']]]);
   // the rack detail table says the same (by U: servers before equipment, rack level last)
   await rack01.locator('.rack-card-name').click();await page.getByRole('button',{name:'All racks'}).waitFor();
   const uCells=await page.locator('tbody tr').evaluateAll(rows=>rows.filter(r=>r.cells[4]?.textContent==='OPT').map(r=>[r.cells[1].textContent.trim(),r.cells[0].textContent.trim()]));
   assert.deepEqual(uCells,[['OPT11','U1 (auto)'],['OPT12','U2 (auto)'],['OPT14','U3 (auto)'],['OPT13','U7']]);
   await page.getByRole('button',{name:'All racks'}).click();
   passed.push('CONN-4 auto-placed shelves marked (Main storage 1 of 2, Rack-01 U1-U3 of the C7 vector, not the saved U7)');
  }finally{
   await putLayout('/api/rack-overrides',d=>{['opt63','opt72',...RACK01].forEach(id=>restore(d,id,kept.overrides[id]));});
   await putLayout('/api/rack-positions',d=>{restore(d,'Rack-01',kept.order['Rack-01']);});
   await putLayout('/api/rack-slots',d=>{restore(d,'Storage-Main',kept.slots['Storage-Main']);restore(d,'Rack-01',kept.slots['Rack-01']);});
   await putItems(d=>{d['Storage-Main']=(d['Storage-Main']||[]).filter(i=>![SPARE,NIC,OLD].includes(i.id));});
  }

  // ── LOC-4: "+" on a Main storage shelf scans a unit onto that shelf (saved as u 7); the detail names shelves ──
  {
   const code=`SNST16${Date.now().toString(36).toUpperCase()}`;
   try{
    await page.reload();
    const storage=card('Storage-Main');
    await storage.locator('[data-u-slot="7"] [data-floor-add="7"]').click();
    const dialog=page.getByRole('dialog',{name:'Scan unit barcode'});
    await dialog.waitFor();
    assert.match(await dialog.innerText(),/Units go to Main storage · shelf 7\./);
    await page.waitForFunction(()=>document.activeElement?.name==='unit-barcode');
    await page.keyboard.type(code);await page.keyboard.press('Enter');
    await page.locator('.toast-region .toast, .lab-toast').filter({hasText:`Added Switch (SN ${code}) to Main storage · shelf 7.`}).waitFor();
    const saved=Object.entries((await items()).data).flatMap(([rack,list])=>list.map(i=>({...i,rack}))).filter(i=>i.serial_number===code||i.barcode===code);
    assert.deepEqual(saved.map(i=>[i.rack,i.u,i.serial_number,i.name]),[['Storage-Main',7,code,'Switch']]);
    await dialog.getByRole('button',{name:'Done'}).click();await dialog.waitFor({state:'detached'});
    await storage.locator(`[data-u-slot="7"][data-shelf-list] .equipment-cell[data-item-id="${saved[0].id}"]:has(.equipment-name[title="Switch"])`).waitFor();
    // The storage detail: the same 16 shelves, its table says Shelf N
    await storage.locator('.rack-card-name').click();await page.getByRole('button',{name:'All racks'}).waitFor();
    assert.equal(await page.locator('.rack-detail [data-rack-id="Storage-Main"] [data-u-slot]').count(),16);
    assert.equal(await page.locator('.racks-table thead th').first().textContent(),'Shelf');
    assert.equal(await page.locator(`.racks-table tr[data-item-id] td`).filter({hasText:/^Shelf 7$/}).count(),1);
    await page.getByRole('button',{name:'All racks'}).click();
    passed.push('LOC-4 + on Main storage shelf 7 scans a unit onto it (saved u 7, shown in that shelf); the detail draws shelves 1-16 and names them Shelf N');
   }finally{
    await putItems(d=>{for(const rack of Object.keys(d))d[rack]=d[rack].filter(i=>i.serial_number!==code&&i.barcode!==code);});
   }
  }

  // ── TPL-1..6: the floor template: every floor of every rack the same size with fixed unit slots (labelled Name / P/N /
  //    S/N), "+N" for the rest, nothing wraps; every rack of type Storage (the fixture's "Storage shelf") has 16 shelves ──
  {
   const SHOTS=process.env.DCIM_QA_SCREENSHOT_DIR||require('node:os').tmpdir();require('node:fs').mkdirSync(SHOTS,{recursive:true});
   const TPL=['ci-tpl-a','ci-tpl-b','ci-tpl-c','ci-tpl-s1','ci-tpl-s2','ci-tpl-s3','ci-tpl-s4','ci-tpl-move','ci-tpl-sn','ci-tpl-cx1','ci-tpl-cx2','ci-tpl-psu'];
   // TPL-5 owners: a 40-character owner on OPT63 and a Hebrew one on OPT61 (engineers deactivated and owners cleared after)
   const OWNERS={opt63:'Alexander Konstantinopolsky-Vanderbilt QA',opt61:'אברהם כהן-לוי בדיקה'};const ownerIds=[];
   const dropTpl=d=>{for(const rack of Object.keys(d))d[rack]=d[rack].filter(i=>!TPL.includes(i.id));};
   const kept={overrides:await layout('/api/rack-overrides'),slots:await layout('/api/rack-slots')};
   try{
    // Rack-06: two OPTs on floor 1 and two on floor 3 (old data); floor 2 keeps only its Switch 06, floor 4 is empty;
    // floor 3 also holds three units.
    // Storage shelf: OPT72 on shelf 3, four units on shelf 5 (three more than its one slot); the two long names on shelves 6 and 8.
    await putLayout('/api/rack-slots',d=>{d['Rack-06']={opt61:1,opt62:1,opt63:3,opt64:3};d['Storage shelf']={opt72:3};});
    await putLayout('/api/rack-overrides',d=>{d.opt72='Storage shelf';});
    await putItems(d=>{dropTpl(d);
     d['Rack-05']=[...(d['Rack-05']||[]),{id:'ci-tpl-move',name:'TPL Move me',type:'other',u:1,part_number:'PN-MOVE'},
      {id:'ci-tpl-sn',name:'TPL QM8790',type:'switch',u:4,part_number:'MQM8790-HS2F',serial_number:'MT2231X12345',model:'QM8790',mac:'02:00:00:00:00:66'}];
     d['Rack-06']=[...(d['Rack-06']||[]),{id:'ci-tpl-a',name:'TPL Switch A with a very long name, longer than a whole floor slot is wide, so that it cannot fit',type:'switch',u:3,part_number:'MQM8790-HS2F-LONG-PART-NUMBER',serial_number:'SN-TPL-A',model:'QM8790',mac:'02:00:00:00:00:0A'},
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
    const tp=await admin.c.newPage();tp.on('pageerror',e=>errors.push(e.message));
    const settledTp=()=>tp.waitForFunction(()=>document.querySelector('[data-rack-id]')&&!document.querySelector('[data-state="loading"]'),null,{timeout:20000});
    const tcard=rack=>tp.locator(`[data-rack-id="${rack}"]`);
    for(const [w,h] of [[1536,864],[1920,1080]]){
     await tp.setViewportSize({width:w,height:h});
     await tp.goto(origin+'/?tab=racks');await settledTp();
     if(await tp.locator('button.edit-toggle').getAttribute('aria-pressed')==='true')await tp.locator('button.edit-toggle').click();
     await tcard('Rack-06').locator('[data-u-slot="3"] [data-floor-more="units"]').waitFor();
     await tcard('Storage shelf').locator('[data-u-slot="5"] [data-floor-more="shelf"]').waitFor();
     const m=await tp.evaluate(()=>{
      const cards=[...document.querySelectorAll('.racks-grid > [data-rack-id]')].map(c=>({rack:c.dataset.rackId,type:c.dataset.rackType,top:Math.round(c.getBoundingClientRect().top),
       floors:[...c.querySelectorAll('.rack-shelves > [data-u-slot]')].map(f=>({u:f.dataset.uSlot,h:f.getBoundingClientRect().height,top:f.getBoundingClientRect().top,empty:f.hasAttribute('data-empty'),
        slots:f.querySelectorAll(':scope > .floor-units > .floor-unit, :scope > .shelf-list > .shelf-list-item').length}))}));
      // every text in a floor box: one line (no wrap), and its element inside the floor box
      const bad=[];
      for(const f of document.querySelectorAll('.racks-grid .rack-shelves > [data-u-slot]')){
       const box=f.getBoundingClientRect();const w=document.createTreeWalker(f,NodeFilter.SHOW_TEXT);let n;
       while((n=w.nextNode())){const t=n.textContent.trim();if(!t)continue;const el=n.parentElement;if(el.closest('[hidden]'))continue;
        // what is drawn of it: its box cut by every ancestor that clips (a "…" line), up to the floor box
        let r=el.getBoundingClientRect();if(!r.width)continue;
        for(let a=el.parentElement;a&&a!==f;a=a.parentElement){const cs=getComputedStyle(a);if(cs.overflowX==='visible'&&cs.overflowY==='visible')continue;
         const c=a.getBoundingClientRect();r={left:Math.max(r.left,c.left),right:Math.min(r.right,c.right),top:Math.max(r.top,c.top),bottom:Math.min(r.bottom,c.bottom)};}
        const range=document.createRange();range.selectNodeContents(n);const tops=new Set([...range.getClientRects()].filter(x=>x.width>0).map(x=>Math.round(x.top)));
        const where=`${f.closest('[data-rack-id]').dataset.rackId} ${f.dataset.uSlot} "${t.slice(0,24)}"`;
        if(tops.size>1)bad.push(`${where} wraps (${tops.size} lines)`);
        if(r.left<box.left-1||r.right>box.right+1||r.top<box.top-1||r.bottom>box.bottom+1)bad.push(`${where} outside its floor box`);}
      }
      return {cards,bad};
     });
     assert.deepEqual(m.bad,[],`${w}x${h}: text in floor boxes`);
     const compute=m.cards.filter(c=>c.type==='compute'),storage=m.cards.filter(c=>c.type==='storage');
     const hs=compute.flatMap(c=>c.floors.map(f=>f.h)),ss=storage.flatMap(c=>c.floors.map(f=>f.h));
     assert.ok(Math.max(...hs)-Math.min(...hs)<=1,`${w}: every compute floor box is one height (${[...new Set(hs.map(Math.round))]})`);
     assert.ok(Math.max(...ss)-Math.min(...ss)<=1,`${w}: every storage shelf is one height (${[...new Set(ss.map(Math.round))]})`);
     const r6=compute.find(c=>c.rack==='Rack-06');
     assert.deepEqual(r6.floors.map(f=>[f.u,f.empty]),[['1',false],['2',false],['3',false],['4',true]],'Rack-06: floor 4 is empty');
     assert.ok(r6.floors.every(f=>Math.abs(f.h-r6.floors[3].h)<=1),'filled (two servers, a unit with no server, three units) and empty floors are the same height');
     assert.ok(compute.every(c=>c.floors.every(f=>f.slots===1)),`${w}: every floor has its one unit slot, filled or empty`);
     assert.ok(storage.every(c=>c.floors.every(f=>f.slots===1)),`${w}: every storage shelf has its one slot`);
     // two cards side by side in one grid row: their floors are the same height and line up
     const row=compute.filter(c=>c.top===compute[0].top);
     assert.ok(row.length>=2,`${w}: at least two cards in the first grid row (${row.map(c=>c.rack)})`);
     for(let i=0;i<4;i++){const tops=row.map(c=>c.floors[i].top),heights=row.map(c=>c.floors[i].h);
      assert.ok(Math.max(...heights)-Math.min(...heights)<=1&&Math.max(...tops)-Math.min(...tops)<=1,`${w}: floor ${i+1} lines up across ${row.map(c=>c.rack)} (${tops.map(Math.round)})`);}
     await tp.screenshot({path:`${SHOTS}/tpl-overview-${w}.png`});
    }
    passed.push('TPL-1 every floor box is one height in every compute card and every shelf one height in the storage racks (1536x864 and 1920x1080), filled = empty, floors line up across the cards of a grid row, every floor and storage shelf keeps its one unit slot, no text wraps or leaves its floor box');

    // TPL-2: the unit slots: labelled fields at fixed places; empty slots keep their labels; "+N units" opens the rest
    const f3=tcard('Rack-06').locator('[data-u-slot="3"]');
    const a=f3.locator('.equipment-cell[data-item-id="ci-tpl-a"]');
    assert.deepEqual(await a.locator('.slot-field').evaluateAll(els=>els.map(e=>[e.dataset.field,e.querySelector('.slot-label').textContent,e.querySelector('.slot-value').textContent])),
     [['part_number','P/N','MQM8790-HS2F-LONG-PART-NUMBER'],['serial_number','S/N','SN-TPL-A']],'one field per line: P/N, then S/N on its own line');
    assert.deepEqual(await a.locator('.slot-label').allInnerTexts(),['Name','P/N','S/N'],'a filled slot has the same labelled places as an empty one');
    assert.match(await a.getAttribute('title'),/^Switch: TPL Switch A .* · Model QM8790 · MAC 02:00:00:00:00:0A$/,'type, model and MAC are in its tooltip');
    assert.equal(await a.locator('.slot-field[data-field="part_number"]').getAttribute('title'),'P/N: MQM8790-HS2F-LONG-PART-NUMBER','a cut value is whole in its tooltip');
    assert.ok(await a.locator('.equipment-name .mid-head').evaluate(e=>e.scrollWidth>e.clientWidth&&getComputedStyle(e).textOverflow==='ellipsis'),'a long name is cut with …');
    assert.equal(await a.locator('.equipment-name .mid-tail').innerText(),'ot fit','… in the middle: its end stays');
    assert.equal(await a.locator('.slot-field[data-field="part_number"] .mid-tail').innerText(),'UMBER','a long P/N keeps its end');
    assert.deepEqual(await f3.locator(':scope > .floor-units > .floor-unit > .equipment-cell').evaluateAll(els=>els.map(e=>e.dataset.itemId)),['ci-tpl-a'],'the one slot shows a unit');
    const toggle=f3.locator('[data-floor-more="units"] > .floor-more-toggle');
    assert.equal(await toggle.innerText(),'+3','4 units (3 + its cooling unit) in one slot: 1 drawn, +3 on it');
    assert.equal(await toggle.getAttribute('aria-label'),'3 more units on floor 3');
    assert.ok((await toggle.boundingBox()).width<=44,'+N is a small chip, not a slot');
    assert.equal(await f3.locator('[data-floor-more="units"] > .floor-more-list').isVisible(),false);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    assert.deepEqual(await f3.locator('[data-floor-more="units"] > .floor-more-list .equipment-cell').evaluateAll(els=>els.map(e=>e.dataset.itemId)),['ci-tpl-b','ci-tpl-c']);
    assert.equal(await f3.locator('[data-floor-more="units"] > .floor-more-list .cooling-chip[data-unit-id="ch6"]').count(),1,'its cooling unit is listed too');
    assert.equal(await f3.locator('[data-floor-more="units"] > .floor-more-list .equipment-cell[data-item-id="ci-tpl-c"] .slot-field[data-field="part_number"] .slot-value').innerText(),'—','no P/N recorded: its place says —');
    await tp.keyboard.press('Escape');
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    assert.equal(await tp.evaluate(()=>document.activeElement?.classList.contains('floor-more-toggle')),true,'Escape returns focus to +N');
    const empty=tcard('Rack-06').locator('[data-u-slot="4"] .unit-slot-empty').first();
    assert.deepEqual(await empty.locator('.slot-label').allInnerTexts(),['Name','P/N','S/N'],'an empty slot keeps its labelled places');
    assert.equal(await tcard('Rack-06').locator('[data-u-slot="4"] .shelf-empty-line').innerText(),'Free');
    assert.equal(await tcard('Rack-06').locator('[data-u-slot="2"] .floor-no-server').innerText(),'Free','a floor with a unit and no server: Free in the server zone');
    // two servers on one floor (old data): the first, and "+1 server" (the floor does not grow)
    const f1=tcard('Rack-06').locator('[data-u-slot="1"]');
    assert.equal(await f1.locator('.floor-servers > .unit-sortable > .server-cell, .floor-servers > .server-cell').count(),1);
    const more1=f1.locator('[data-floor-more="servers"] > .floor-more-toggle');
    assert.equal(await more1.innerText(),'+1 server');
    await more1.click();
    await f1.locator('[data-floor-more="servers"] > .floor-more-list .server-cell[data-server="OPT62"]').waitFor();
    await f1.locator('[data-floor-more="servers"] > .floor-more-list button.server-open[aria-label="View OPT62"]').click();
    await tp.locator('[data-window="server"] h2.lab-window-name',{hasText:'OPT62'}).waitFor();
    await tp.keyboard.press('Escape');await tp.locator('[data-window="server"]').waitFor({state:'detached'});
    await tp.mouse.click(5,5);
    // search finds a unit behind "+N": Enter opens the list and focuses it
    const search=tp.getByRole('searchbox',{name:/Find server/});
    await search.fill('TPL UPS C');await tp.waitForFunction(()=>document.querySelectorAll('.racks-grid > [data-rack-id]').length===1);
    assert.equal(await f3.locator('[data-floor-more="units"] > .floor-more-toggle[data-match]').count(),1,'+N is marked when a hit is behind it');
    await search.press('Enter');
    await tp.waitForFunction(()=>document.activeElement?.matches('.equipment-cell[data-item-id="ci-tpl-c"]'));
    await search.fill('');await tp.waitForFunction(()=>document.querySelectorAll('.racks-grid > [data-rack-id]').length===9);
    passed.push('TPL-2 unit slots show labelled Name, P/N, S/N one per line (cut in the middle, the end stays; whole in the tooltip; — when not recorded; type, model and MAC in the tooltip); empty slots keep Name / P/N / S/N; the one slot shows a unit and a small "+3" chip opens the rest, Escape closes it with focus back; two OPTs on a floor show the first + "+1 server"; search Enter opens the +N list and focuses the hit');

    // TPL-3: the fixture's "Storage shelf" (rack type Storage) is a 16-shelf storage unit like Storage-Main
    const st=tcard('Storage shelf');
    assert.equal(await st.getAttribute('data-rack-type'),'storage');
    assert.deepEqual(await st.locator('.rack-shelves > [data-u-slot]').evaluateAll(els=>els.map(e=>e.dataset.uSlot)),[...Array.from({length:16},(_,i)=>String(i+1)),'0']);
    assert.equal(await st.locator('[data-floor-add]').count(),16,'one + per shelf 1-16');
    assert.equal(await st.locator('.floor-servers, .floor-units').count(),0,'no server-beside layout');
    assert.deepEqual(await st.locator('[data-u-slot] > .shelf-index').evaluateAll(els=>els.slice(0,16).map(e=>e.title)),Array.from({length:16},(_,i)=>`Shelf ${i+1}`));
    assert.equal(await st.locator('[data-u-slot="3"] .server-cell[data-server="OPT72"]').count(),1,'OPT72 on shelf 3, a slot of the shelf line');
    assert.equal(await st.locator('[data-u-slot="5"] [data-floor-more="shelf"] > .floor-more-toggle').innerText(),'+3');
    assert.equal(await st.locator('[data-u-slot="5"] [data-floor-more="shelf"] > .floor-more-toggle').getAttribute('aria-label'),'3 more on shelf 5');
    assert.deepEqual(await st.locator('[data-u-slot="5"] .shelf-list > [role="listitem"] > .equipment-cell .slot-field[data-field="part_number"] .slot-value').allInnerTexts(),['PN-S1'],'name + P/N in the shelf slot');
    assert.deepEqual(await st.locator('[data-u-slot="5"] .shelf-list > [role="listitem"] > .equipment-cell .slot-label').allInnerTexts(),['P/N'],'a storage slot: the name has the whole first line (no type chip, no label)');
    assert.equal(await st.locator('[data-u-slot="0"] .equipment-cell:has(.equipment-name[title="Spare switch"])').count(),1,'the whole-storage row');
    await st.locator('[data-floor-add="9"]').click();
    const scanDialog=tp.getByRole('dialog',{name:'Scan unit barcode'});await scanDialog.waitFor();
    assert.match(await scanDialog.innerText(),/Units go to Storage shelf · shelf 9\./);
    await scanDialog.getByRole('button',{name:'Close'}).click();await scanDialog.waitFor({state:'detached'});
    // the server window names its shelf (was "U3")
    await st.locator('button.server-open[aria-label="View OPT72"]').click();
    const det=tp.locator('[data-window="server"]');await det.locator('h2.lab-window-name',{hasText:'OPT72'}).waitFor();
    await det.locator('[data-facts]',{hasText:'Storage shelf · shelf 3'}).waitFor();
    await tp.keyboard.press('Escape');await det.waitFor({state:'detached'});
    passed.push('TPL-3 "Storage shelf" (rack type Storage) draws shelves 1-16 + whole storage, a + per shelf, one slot per shelf (name + P/N, "+3"), no server-beside layout; its + scans onto "Storage shelf · shelf 9"; OPT72\'s window says "Storage shelf · shelf 3"');

    // TPL-4: Edit mode: its cooling dialog and selects follow it (16 shelves), the server panel says Shelf, and
    //        "Move to rack" a storage rack offers its shelves and saves the shelf chosen
    const edit=async on=>{if((await tp.locator('button.edit-toggle').getAttribute('aria-pressed')==='true')!==on)await tp.locator('button.edit-toggle').click();
     await tp.waitForFunction(v=>document.querySelector('button.edit-toggle')?.getAttribute('aria-pressed')===String(v),on);};
    await edit(true);
    await st.locator('button.server-open[aria-label="View OPT72"]').click();
    const side=tp.locator('[data-window="server"]');await side.locator('h2.lab-window-name',{hasText:'OPT72'}).waitFor();
    await side.locator('[data-action="move-to"]').click();
    const mv=tp.locator('[data-dialog="server-move"]');await mv.waitFor();
    assert.equal(await mv.getByLabel('Rack',{exact:true}).inputValue(),'Storage shelf');
    assert.equal(await mv.getByLabel('Shelf',{exact:true}).locator('option').count(),16,'its move offers shelves 1-16');
    await mv.getByRole('button',{name:'Cancel'}).click();await mv.waitFor({state:'detached'});
    await side.locator('.lab-window-close').click();await side.waitFor({state:'detached'});
    await tp.goto(origin+'/?tab=racks&rack=Storage%20shelf');await tp.locator('#rack-detail-title').waitFor();await edit(true);
    await tp.locator('.rack-detail [data-rack-id="Storage shelf"] [data-u-slot="0"] .equipment-cell').waitFor();
    assert.equal(await tp.locator('.rack-detail [data-rack-id="Storage shelf"] .rack-shelves > [data-u-slot]').count(),17);
    assert.equal(await tp.locator('.racks-table thead th').first().textContent(),'Shelf');
    await tp.getByRole('button',{name:'Cooling unit',exact:false}).filter({hasText:'Cooling unit'}).first().click();
    const cd=tp.locator('[role="dialog"][data-dialog="cooling"]');await cd.waitFor();
    assert.equal(await cd.locator('label[for="cooling-floor"]').innerText(),'Shelf');
    const opts=await cd.locator('#cooling-floor option').allInnerTexts();
    assert.equal(opts.length,17,`cooling dialog: not on a shelf + shelves 1-16 (${opts.length})`);
    assert.match(opts.at(-1),/^Shelf 16 · /);
    await tp.keyboard.press('Escape');await cd.waitFor({state:'detached'});
    await tp.getByRole('button',{name:'Equipment',exact:true}).click();
    const add=tp.locator('div.fixed.inset-0.z-50').filter({hasText:'Add Equipment — Storage shelf'});
    assert.equal(await add.locator('select[aria-label="Shelf"] option').count(),17,'Add equipment: whole unit + shelves 1-16');
    await tp.keyboard.press('Escape');await add.waitFor({state:'detached'});
    await tp.goto(origin+'/?tab=racks&rack=Rack-05');await tp.locator('#rack-detail-title').waitFor();await edit(true);
    await tp.locator('.rack-detail .equipment-cell[data-item-id="ci-tpl-move"]').waitFor();
    await tp.locator('.rack-detail .equipment-cell[data-item-id="ci-tpl-move"] .slot-field[data-field="part_number"]').click();
    const uwin=tp.locator('[data-window="unit"]');await uwin.locator('[data-action="move-unit"]').waitFor();
    await uwin.locator('[data-action="move-unit"]').click();
    const um=tp.locator('[data-dialog="unit-move"]');await um.waitFor();
    await um.getByLabel('Rack',{exact:true}).selectOption('Storage shelf');
    await um.getByLabel('Shelf',{exact:true}).selectOption('9');
    await um.locator('[data-action="move-unit"]').click();await um.waitFor({state:'detached'});
    await uwin.locator('.lab-window-close').click();await uwin.waitFor({state:'detached'});
    let movedItem;for(let i=0;i<30;i++){movedItem=find((await items()).data,'ci-tpl-move');if(movedItem?.rack==='Storage shelf')break;await tp.waitForTimeout(150);}
    assert.deepEqual([movedItem?.rack,movedItem?.item.u],['Storage shelf',9],'moved onto shelf 9');
    await edit(false);
    passed.push('TPL-4 Edit mode on "Storage shelf": OPT72\'s window Move to… offers shelves 1-16, its detail has 16 shelves + whole storage and a Shelf column, the cooling dialog and Add equipment offer shelves 1-16, a unit window\'s Move… onto it saves the shelf chosen (u 9)');

    // TPL-5: what the floor template must keep readable at 1366x768 (the common laptop) and wider: storage names and the
    //        end of their P/N, a compute S/N whole, the watts on every floor, the PDU feeds next to a 40-character owner
    //        (also in Edit mode); the rack detail is wider and its table has P/N and S/N; a Hebrew owner stays at the
    //        start of its cell; the phone list names every unit's P/N and S/N.
    const whole=el=>{const r=el.getBoundingClientRect();let l=r.left,rt=r.right;
     for(let a=el.parentElement;a&&a!==document.body;a=a.parentElement){if(getComputedStyle(a).overflowX!=='visible'){const q=a.getBoundingClientRect();l=Math.max(l,q.left);rt=Math.min(rt,q.right);}}
     const cut=[el,...el.querySelectorAll('*')].some(x=>getComputedStyle(x).display!=='inline'&&x.scrollWidth>x.clientWidth+1);
     return r.width>0&&!cut&&rt-l>=r.width-1;};
    const shown=(loc)=>loc.evaluate(new Function('el',`return (${whole})(el);`));
    for(const [w,h] of [[1366,768],[1920,1080]]){
     await tp.setViewportSize({width:w,height:h});await tp.goto(origin+'/?tab=racks');await settledTp();
     const sc=tcard('Storage shelf');
     for(const n of [1,2]){
      assert.equal(await sc.locator(`[data-item-id="ci-tpl-cx${n}"] .equipment-name .mid-tail`).innerText(),`name ${n}`);
      assert.ok(await shown(sc.locator(`[data-item-id="ci-tpl-cx${n}"] .equipment-name .mid-tail`)),`${w}: "... name ${n}" can be told apart without hovering`);
      assert.ok(await shown(sc.locator(`[data-item-id="ci-tpl-cx${n}"] [data-field="part_number"] .mid-tail`)),`${w}: P/N ...-${n} keeps its end`);}
     if(w===1366){assert.ok(await shown(sc.locator('[data-item-id="ci-tpl-psu"] .equipment-name')),'1366: "Spare PSU 2000W" whole in a storage card slot');
      assert.ok(await sc.locator('[data-item-id="ci-tpl-psu"] .equipment-name .mid-head').evaluate(e=>e.scrollWidth<=e.clientWidth),'1366: "Spare PSU 2000W" not cut by even 1 px (no "…")');}
     assert.equal(await tp.locator('.racks-grid .equipment-type').count(),0,'no type chip');
     assert.deepEqual(await sc.locator('[data-item-id="ci-tpl-cx1"], [data-u-slot="0"] .equipment-cell').evaluateAll(els=>els.map(e=>getComputedStyle(e).borderLeftWidth+' '+getComputedStyle(e).borderLeftColor)),
      ['3px rgb(113, 113, 122)','3px rgb(56, 189, 248)'],'the type is the colour of the slot edge (other grey, switch blue)');
     const sn=tcard('Rack-05').locator('[data-item-id="ci-tpl-sn"]');
     assert.equal(await sn.locator('[data-field="serial_number"] .slot-value').textContent(),'MT2231X12345');
     assert.ok(await shown(sn.locator('[data-field="serial_number"] .slot-value')),`${w}: a 12-character S/N is whole in a card slot`);
     assert.equal(await tp.locator('.racks-grid .unit-slot [data-field="model"], .racks-grid .unit-slot [data-field="mac"]').count(),0,'no Model or MAC label squeezed into a slot');
     const nameX=await tcard('Rack-05').evaluate(card=>{const x=e=>Math.round(e.getBoundingClientRect().left-e.closest('.unit-slot').getBoundingClientRect().left);
      return [x(card.querySelector('[data-item-id="ci-tpl-sn"] .equipment-name')),x(card.querySelector('[data-item-id="ci-tpl-sn"] [data-field="part_number"] .slot-value')),x(card.querySelector('.unit-slot-empty .slot-value'))];});
     assert.ok(Math.max(...nameX)-Math.min(...nameX)<=1,`${w}: Name, P/N and S/N values start at one place in filled and empty slots (${nameX})`);
     const watts=await tp.locator('.racks-grid .server-cell[data-variant="floor"]').evaluateAll(new Function('els',`const whole=${whole};
      return els.filter(s=>(s.dataset.state==='on'||s.dataset.state==='off')&&!s.closest('[hidden]')).map(s=>{const wt=s.querySelector('.server-watts');return [s.dataset.server,!!wt&&getComputedStyle(wt).display!=='none'&&whole(wt)];});`));
     assert.ok(watts.length>=20&&watts.every(([,ok])=>ok),`${w}: every ON/OFF floor shows its watts (${watts.filter(([,ok])=>!ok).map(([n])=>n)})`);
     const o63=tcard('Rack-06').locator('.server-cell[data-server="OPT63"]');
     assert.equal(await o63.locator(':scope > .unit-facts > .unit-fact[data-fact="owner"]').innerText(),OWNERS.opt63);
     assert.equal(await o63.locator(':scope > .unit-facts > .unit-fact[data-fact="feeds"]').textContent(),'PDU 06 · 3');
     assert.ok(await shown(o63.locator(':scope > .unit-facts > .unit-fact[data-fact="feeds"]')),`${w}: "PDU 06 · 3" whole next to a 40-character owner`);
     const cool=tcard('Rack-04').locator('.cooling-chip[data-variant="slot"]').first();
     assert.deepEqual(await cool.locator('.slot-label').allInnerTexts(),['Name','P/N','S/N'],'a cooling unit in a slot: Name, P/N, S/N like any unit');
     if(w===1366){
      await edit(true);
      assert.ok(await shown(tcard('Rack-06').locator('.server-cell[data-server="OPT63"] > .unit-facts > .unit-fact[data-fact="feeds"]')),'Edit mode: "PDU 06 · 3" whole');
      await tp.screenshot({path:`${SHOTS}/tpl5-edit-${w}.png`});
      await edit(false);}
     await tp.screenshot({path:`${SHOTS}/tpl5-overview-${w}.png`});
    }
    // the rack detail at 1920: a wider shelves card, P/N and S/N columns, the Hebrew owner at its cell's start
    await tp.goto(origin+'/?tab=racks&rack=Rack-06');await tp.locator('#rack-detail-title').waitFor();await settledTp();
    assert.ok((await tp.locator('.rack-detail [data-rack-id="Rack-06"]').boundingBox()).width>=740,'1920: the detail shelves card is about 760 px');
    const heads=await tp.locator('.racks-table thead th').allTextContents();
    assert.deepEqual(heads.slice(0,5),['U','Name','P/N','S/N','Type']);
    const rowA=tp.locator('.racks-table tr[data-item-id="ci-tpl-a"] td');
    assert.deepEqual([await rowA.nth(2).textContent(),await rowA.nth(3).textContent()],['MQM8790-HS2F-LONG-PART-NUMBER','SN-TPL-A']);
    assert.deepEqual([await tp.locator('.racks-table tr[data-item-id="ci-tpl-c"] td').nth(2).textContent(),await tp.locator('.racks-table tr[data-server="OPT61"] td').nth(3).textContent()],['—','—']);
    assert.ok(await shown(tp.locator('.rack-detail [data-item-id="ci-tpl-a"] [data-field="serial_number"] .slot-value')),'detail: the S/N is whole');
    const he=await tp.locator('.racks-table tr[data-server="OPT61"] td').nth(heads.indexOf('Owner')).evaluate(td=>{const b=td.querySelector('bdi');
     return [b?.textContent,getComputedStyle(td).direction,b?Math.round(b.getBoundingClientRect().left-td.getBoundingClientRect().left):null];});
    assert.equal(he[0],OWNERS.opt61);assert.equal(he[1],'ltr');assert.ok(he[2]<=16,`the Hebrew owner sits at the start of its cell (${he[2]} px)`);
    assert.ok(await tp.locator('.racks-table-wrap').evaluate(w=>w.scrollWidth<=w.clientWidth),'1920: long names and P/Ns wrap in their columns, Outlet, Switch and Actions stay in view');
    await tp.screenshot({path:`${SHOTS}/tpl5-detail-1920.png`,fullPage:true});
    // 1366: the table may scroll inside its box, never the page (also with a power switch in a row scrolled out of view)
    await tp.setViewportSize({width:1366,height:768});
    for(const rack of ['Storage shelf','Rack-06']){
     await tp.goto(origin+`/?tab=racks&rack=${encodeURIComponent(rack)}`);await tp.locator('#rack-detail-title').waitFor();await settledTp();
     assert.ok(await tp.evaluate(()=>document.documentElement.scrollWidth===document.documentElement.clientWidth),`1366 ${rack} detail: no sideways page scroll`);}
    // the phone list: every unit with its labelled P/N and S/N, no sideways scroll
    await tp.setViewportSize({width:390,height:844});
    await tp.goto(origin+'/?tab=racks&rack=Rack-06');await tp.locator('#rack-detail-title').waitFor();
    if(await tp.getByRole('button',{name:'List',exact:true}).count())await tp.getByRole('button',{name:'List',exact:true}).click();
    await tp.locator('.detail-list li[data-item-id="ci-tpl-a"]').waitFor();
    assert.deepEqual(await tp.locator('.detail-list li[data-item-id="ci-tpl-a"] .detail-item-id').allTextContents(),['P/NMQM8790-HS2F-LONG-PART-NUMBER','S/NSN-TPL-A']);
    assert.deepEqual(await tp.locator('.detail-list li[data-item-id="ci-tpl-c"] .detail-item-id').allTextContents(),['P/N—','S/N—']);
    assert.ok(await tp.evaluate(()=>document.documentElement.scrollWidth===document.documentElement.clientWidth),'no sideways scroll at 390');
    await tp.screenshot({path:`${SHOTS}/tpl5-phone-390.png`,fullPage:true});
    passed.push('TPL-5 at 1366x768 and 1920x1080: storage names "... name 1/2" and their P/N ends stay apart, "Spare PSU 2000W" whole at 1366, type on the slot edge (no chip), a 12-character S/N whole, no Model/MAC squeezed in, Name/P/N/S/N values at one place, watts on every ON/OFF floor, "PDU 06 · 3" whole beside a 40-character owner (and in Edit mode), cooling slots Name/P/N/S/N; the 1920 detail is ~760 px with P/N and S/N columns (wrapped, Actions in view) and the Hebrew owner at its cell start, no page scroll in the 1366 detail; the 390 phone list shows P/N and S/N');
    await tp.close();
   }finally{
    await putItems(dropTpl);
    for(const asset of Object.keys(OWNERS))await admin.c.request.put(origin+`/api/opt-owners/${asset}`,{data:{engineer_id:null},headers:headers(admin)});
    for(const [id,name] of ownerIds)await admin.c.request.put(origin+`/api/engineers/${id}`,{data:{name,active:false},headers:headers(admin)});
    await putLayout('/api/rack-slots',d=>{restore(d,'Rack-06',kept.slots['Rack-06']);restore(d,'Storage shelf',kept.slots['Storage shelf']);});
    await putLayout('/api/rack-overrides',d=>{restore(d,'opt72',kept.overrides.opt72);});
   }
  }

  // ── SCAN-1..8: "Scan barcode" adds units to a server's floor in one step (USB scanner = typed code + Enter) ──
  {
   const run=Date.now().toString(36).toUpperCase();
   // SCAN-13 scans the owner's exact example codes; they are removed with this run's units.
   const EXAMPLES=['TESTSN12345','MT2245X01234'];
   const ours=i=>[i.barcode,i.serial_number].some(v=>String(v||'').toUpperCase().includes(run)||EXAMPLES.includes(String(v||'').toUpperCase()));
   const dropScans=d=>{for(const rack of Object.keys(d))d[rack]=d[rack].filter(i=>!ours(i));};
   const all=async()=>Object.entries((await items()).data).flatMap(([rack,list])=>list.map(i=>({...i,rack})));
   const withCode=async code=>(await all()).filter(i=>[i.barcode,i.serial_number].some(v=>String(v||'').toLowerCase()===code.toLowerCase()));
   const writes=[];
   const SCAN_WRITE=/^\/api\/(inventory|inventory\/[^/]+\/(location|details)|rack-items)$/;
   // Unique MAC addresses for this run (locally administered: 02, 06, 0A …).
   const macHex=Date.now().toString(16).slice(-10).padStart(10,'0').toUpperCase();
   const macOf=first=>[first,...macHex.match(/../g)].join(':');
   const MAC1=macOf('02'),MAC2=macOf('06'),MAC3=macOf('0A');
   try{
    const op=await operator.c.newPage();op.on('pageerror',e=>errors.push(e.message));
    op.on('request',r=>{const u=new URL(r.url());if(!['GET','HEAD','OPTIONS'].includes(r.method())&&u.pathname!=='/api/auth/login')writes.push(`${r.method()} ${u.pathname}`);});
    const wedge=async code=>{await op.keyboard.type(code);await op.keyboard.press('Enter');};
    // Racks' own toasts (.toast-region) and the provider's (a scan from the server window: .lab-toast)
    const toast=op.locator('.toast-region .toast, .lab-toast');
    await op.goto(origin+'/?tab=racks');
    const opt=op.locator('[data-rack-id="Rack-02"] .server-cell[data-server="OPT22"]');
    await opt.waitFor();
    const floor=Number(await opt.evaluate(e=>e.closest('[data-u-slot]').dataset.uSlot));
    assert.ok(floor>=1,'OPT22 has a floor');
    await op.locator('[data-rack-id="Rack-02"] button.server-open[aria-label="View OPT22"]').click();
    const details=op.getByRole('dialog',{name:'OPT22'});   // the server window (labelled by its name)
    await details.getByRole('button',{name:'Scan barcode'}).click();
    const dialog=op.getByRole('dialog',{name:'Scan unit barcode'});
    await dialog.waitFor();
    assert.match(await dialog.innerText(),new RegExp(`Units go to OPT22 · floor ${floor} in Rack-02`));
    await op.waitForFunction(()=>document.activeElement?.name==='unit-barcode');
    const log=dialog.locator('.scan-unit-log > li');

    // SCAN-1: a GS1 serial + part number: type, name and place are filled in and saved; the unit shows on the floor.
    const A=`SNA${run}`;
    await wedge(`(21)${A}(240)MQM8790-HS2F`);
    await toast.filter({hasText:`Added Quantum QM8700 switch (SN ${A}) to OPT22 · floor ${floor}.`}).waitFor();
    let found=await withCode(A);
    assert.equal(found.length,1);
    assert.deepEqual([found[0].rack,found[0].u,found[0].type,found[0].name,found[0].serial_number],['Rack-02',floor,'switch','Quantum QM8700 switch',A]);
    await op.locator(`[data-rack-id="Rack-02"] [data-u-slot="${floor}"] .equipment-cell[data-item-id="${found[0].id}"]:has(.equipment-name[title="Quantum QM8700 switch"])`).waitFor({state:'attached'});
    assert.equal(await op.evaluate(()=>document.activeElement?.name),'unit-barcode','Focus stays in the scan field');
    passed.push(`SCAN-1 server window -> Units on this floor -> Scan barcode: GS1 serial added as a switch on OPT22 floor ${floor}, shown on the floor, focus kept`);

    // SCAN-2: back-to-back scans while saving, including repeats: one row per code, never a second one.
    const B=`SNB${run}`;
    await op.keyboard.type(B);await op.keyboard.press('Enter');await op.keyboard.type(B);await op.keyboard.press('Tab');await wedge(A);
    await op.waitForFunction(()=>document.querySelectorAll('.scan-unit-log > li').length===4);
    await dialog.getByText('Ready for the next scan.').waitFor();
    assert.deepEqual(await log.evaluateAll(els=>els.map(e=>e.dataset.action)),['confirmed','confirmed','created','created']);
    assert.equal((await withCode(A)).length,1);assert.equal((await withCode(B)).length,1);
    passed.push('SCAN-2 three wedge scans back to back (Enter / Tab), two repeats: no duplicate row, repeats change nothing');

    // SCAN-3: Undo in the list removes the unit this scan added; the toast's Undo does the same. Focus returns to the field.
    await log.filter({hasText:`Added Switch (SN ${B})`}).getByRole('button',{name:'Undo'}).click();
    await log.filter({hasText:`Added Switch (SN ${B})`}).getByText('Undone').waitFor();
    assert.equal((await withCode(B)).length,0);
    assert.equal(await op.evaluate(()=>document.activeElement?.name),'unit-barcode');
    const C=`SNC${run}`;
    await wedge(C);
    await toast.filter({hasText:`Added Switch (SN ${C}) to OPT22`}).getByRole('button',{name:'Undo'}).click();
    await toast.filter({hasText:`Undone: Switch (SN ${C}) was removed.`}).waitFor();
    assert.equal((await withCode(C)).length,0);
    await op.waitForFunction(()=>document.activeElement?.name==='unit-barcode');
    passed.push('SCAN-3 Undo (list and toast) removes the unit the scan added; focus goes back to the scan field');

    // SCAN-4: a unit already in DCIM (elsewhere) is moved here, not added; Undo moves it back.
    const M=`SNM${run}`;
    await putItems(d=>{d['Rack-03']=[...(d['Rack-03']||[]),{id:`ci-move-${run}`,name:`Moved ${run}`,type:'cable',serial_number:M,u:1,shelf_position:'R'}];});
    await wedge(M.toLowerCase());
    await toast.filter({hasText:`Moved Moved ${run} (SN ${M}) to OPT22 · floor ${floor} (it was in Rack-03 · floor 1).`}).waitFor();
    found=await withCode(M);
    assert.deepEqual([found.length,found[0].rack,found[0].u,found[0].id],[1,'Rack-02',floor,`ci-move-${run}`]);
    await log.filter({hasText:`Moved Moved ${run}`}).getByRole('button',{name:'Undo'}).click();
    await toast.filter({hasText:`Undone: Moved ${run} (SN ${M}) is back in Rack-03 · floor 1.`}).waitFor();
    found=await withCode(M);
    assert.deepEqual([found[0].rack,found[0].u,found[0].shelf_position],['Rack-03',1,'R']);
    passed.push('SCAN-4 a known serial (any case) moves that unit to the floor; Undo puts it back with its position');

    // SCAN-11: Undo never removes or moves back a unit that someone else changed after the scan (here: renamed).
    const H=`SNH${run}`;
    await wedge(H);
    await toast.filter({hasText:`Added Switch (SN ${H}) to OPT22`}).waitFor();
    await putItems(d=>{const i=d['Rack-02'].find(x=>x.serial_number===H||x.barcode===H);i.name=`Renamed ${run}`;});
    await log.filter({hasText:`Added Switch (SN ${H})`}).getByRole('button',{name:'Undo'}).click();
    await log.filter({hasText:`Added Switch (SN ${H})`}).getByText('Someone else changed the unit after the scan, so the scan was not undone and the unit was left as it is.').waitFor();
    found=await withCode(H);
    assert.deepEqual([found.length,found[0].name,found[0].rack,found[0].u],[1,`Renamed ${run}`,'Rack-02',floor],'the renamed unit is kept where it is');
    assert.equal(await op.evaluate(()=>document.activeElement?.name),'unit-barcode');
    passed.push('SCAN-11 Undo of a scan-added unit that someone renamed meanwhile keeps the unit and says why');

    // SCAN-9: a label with serial, part number, model and MAC: all four are saved as the unit's own fields (MAC cleaned).
    const F=`SNF${run}`;
    await wedge(`SN: ${F}; PN: MQM8790-HS2F; Model: QM8790; MAC: ${MAC1.toLowerCase().replace(/:/g,'-')}`);
    await toast.filter({hasText:`Added QM8790 (SN ${F}) to OPT22 · floor ${floor}.`}).waitFor();
    found=await withCode(F);
    assert.deepEqual([found.length,found[0].serial_number,found[0].part_number,found[0].model,found[0].mac,found[0].type],[1,F,'MQM8790-HS2F','QM8790',MAC1,'switch']);
    // A known unit (serial and part number only) scanned with a full label: moved here, only its missing fields are
    // filled (its part number is kept), and Undo puts it back exactly as it was.
    const G=`SNG${run}`;
    await putItems(d=>{d['Rack-03']=[...(d['Rack-03']||[]),{id:`ci-fill-${run}`,name:`Fill ${run}`,type:'cable',serial_number:G,part_number:'KEEP-PN',u:1,shelf_position:'R'}];});
    await wedge(`SN: ${G}; PN: OTHER-PN; Model: QM8790; MAC: ${MAC2}`);
    await toast.filter({hasText:`Moved Fill ${run} (SN ${G}) to OPT22 · floor ${floor} (it was in Rack-03 · floor 1). Added its model and MAC address.`}).waitFor();
    found=await withCode(G);
    assert.deepEqual([found[0].rack,found[0].u,found[0].part_number,found[0].model,found[0].mac],['Rack-02',floor,'KEEP-PN','QM8790',MAC2]);
    await log.filter({hasText:`Moved Fill ${run}`}).getByRole('button',{name:'Undo'}).click();
    await toast.filter({hasText:`Undone: Fill ${run} (SN ${G}) is back in Rack-03 · floor 1, without the model and MAC address the scan added.`}).waitFor();
    found=await withCode(G);
    assert.deepEqual([found[0].rack,found[0].u,found[0].shelf_position,found[0].part_number,'model' in found[0],'mac' in found[0]],['Rack-03',1,'R','KEEP-PN',false,false]);
    // The same unit scanned by its MAC alone is found (lookup matches the MAC field) once it has one.
    await putItems(d=>{const i=d['Rack-03'].find(x=>x.id===`ci-fill-${run}`);i.mac=MAC3.toLowerCase();});
    await wedge(MAC3.replace(/:/g,''));
    await toast.filter({hasText:`Moved Fill ${run} (SN ${G}) to OPT22 · floor ${floor}`}).waitFor();
    assert.equal((await withCode(G))[0].mac,MAC3,'a MAC saved through the DCIM edit endpoint is stored cleaned');
    passed.push('SCAN-9 serial, part number, model and MAC saved as separate fields; a known unit gets only missing fields; Undo restores it; a MAC scan finds its unit');

    // SCAN-13: the scanned code is the unit's Serial number and its Name is the product, never the code.
    await wedge('TESTSN12345');
    await toast.filter({hasText:`Added Switch (SN TESTSN12345) to OPT22 · floor ${floor}.`}).waitFor();
    found=await withCode('TESTSN12345');
    assert.deepEqual([found.length,found[0].serial_number,found[0].barcode,found[0].name,found[0].type,found[0].rack,found[0].u],[1,'TESTSN12345','TESTSN12345','Switch','switch','Rack-02',floor],'a serial number alone is saved as a switch');
    await wedge('SN: MT2245X01234; PN: MCX75310AAS-NEAT');
    await toast.filter({hasText:`Added ConnectX-7 NIC (SN MT2245X01234) to OPT22 · floor ${floor}.`}).waitFor();
    found=await withCode('MT2245X01234');
    assert.deepEqual([found.length,found[0].name,found[0].serial_number,found[0].part_number],[1,'ConnectX-7 NIC','MT2245X01234','MCX75310AAS-NEAT']);
    // A unit already in DCIM by its barcode only (no serial): scanning it fills its Serial number and keeps its Name.
    const L=`LEGACY${run}`;
    await putItems(d=>{d['Rack-03']=[...(d['Rack-03']||[]),{id:`ci-legacy-${run}`,name:`Legacy ${run}`,type:'switch',barcode:L,u:1,shelf_position:''}];});
    await wedge(L);
    await toast.filter({hasText:`Moved Legacy ${run} (SN ${L}) to OPT22 · floor ${floor} (it was in Rack-03 · floor 1). Added its serial number.`}).waitFor();
    found=await withCode(L);
    assert.deepEqual([found.length,found[0].id,found[0].name,found[0].barcode,found[0].serial_number],[1,`ci-legacy-${run}`,`Legacy ${run}`,L,L]);
    // The same code again: found, nothing changed (no "another unit has this serial" refusal).
    await wedge(L.toLowerCase());
    await toast.filter({hasText:`Legacy ${run} (SN ${L}) is already on OPT22 · floor ${floor}. Nothing changed.`}).waitFor();
    // A generic barcode-only unit (type Other, named "Unit" or after its code): the scan fills its serial number and marks
    // it as a switch by the same rule ("Unit" becomes "Switch", a code name stays); a unit whose name says what it is does not.
    const LG=`GENERIC${run}`,LC=`GCODE${run}`,LU=`GUPS${run}`;
    await putItems(d=>{d['Rack-03']=[...(d['Rack-03']||[]),{id:`ci-generic-${run}`,name:'Unit',type:'other',barcode:LG,u:1,shelf_position:''},{id:`ci-gcode-${run}`,name:LC,type:'other',barcode:LC,u:1,shelf_position:''},{id:`ci-gups-${run}`,name:`UPS ${run}`,type:'other',barcode:LU,u:1,shelf_position:''}];});
    for(const code of [LG,LC,LU]){await wedge(code);await toast.filter({hasText:code}).filter({hasText:`to OPT22 · floor ${floor} (it was in Rack-03 · floor 1). Added its serial number.`}).waitFor();}
    const typed=async code=>{const [i]=await withCode(code);return [i.type,i.name,i.serial_number];};
    assert.deepEqual(await typed(LG),['switch','Switch',LG],'a generic "Unit" whose serial a scan fills is marked as a switch');
    assert.deepEqual(await typed(LC),['switch',LC,LC],'a unit named after its code is marked as a switch and keeps its name');
    assert.deepEqual(await typed(LU),['other',`UPS ${run}`,LU],'a unit whose name says what it is keeps its type');
    passed.push('SCAN-13 a plain code TESTSN12345 is saved as Serial number with Name "Switch" and type switch; an SN + PN label gives "ConnectX-7 NIC"; a known barcode-only unit gets its serial filled and keeps its name; scanning it again changes nothing; a generic barcode-only unit whose serial is filled is marked as a switch');

    // SCAN-5: refusals are sentences and write nothing: a location label, a code on two units, a part number only.
    // The API refuses to create two units with one code, so the legacy duplicate is the lookup's answer, stubbed here.
    const D=`DUP${run}`;
    await op.route(`**/api/inventory?code=${D}`,async r=>{const real=await r.fetch();const body=await real.json();
     body.matches=[{id:`ci-d1-${run}`,name:'Dup one',rack:'Rack-04',u:1,serial_number:D},{id:`ci-d2-${run}`,name:'Dup two',rack:'Rack-05',u:2,barcode:D.toLowerCase()}];
     await r.fulfill({response:real,json:body});});
    const before=writes.length;
    await wedge('LOC:Rack-01:2:');
    await dialog.getByRole('alert').filter({hasText:'This is a location label. Scan the barcode on the unit itself.'}).waitFor();
    await wedge(D);
    await dialog.getByRole('alert').filter({hasText:'This barcode matches 2 units, so nothing was changed.'}).waitFor();
    assert.equal(await log.first().locator('.scan-unit-matches li').count(),2);
    assert.deepEqual(await log.first().locator('.scan-unit-matches li').allTextContents(),
      [`Dup one (SN ${D}) · Rack-04 · floor 1 · ci-d1-${run}`,`Dup two · Rack-05 · floor 2 · ci-d2-${run}`],'Each match reads "Name (SN serial) · place · id"');
    await wedge('MQM8790-HS2F');
    await dialog.getByRole('alert').filter({hasText:'only names the product'}).waitFor();
    // SCAN-12: a label whose MAC finds unit Q but whose serial is not Q's is refused, and Q is listed and left as it is.
    const Q=`SNQ${run}`,MACQ=macOf('12');
    const unitQ={id:`ci-q-${run}`,name:`Unit Q ${run}`,type:'switch',serial_number:Q,mac:MACQ,u:1,shelf_position:'L'};
    await putItems(d=>{d['Rack-03']=[...(d['Rack-03']||[]),{...unitQ}];});
    await wedge(`SN: OTHER${run}; MAC: ${MACQ.toLowerCase()}`);
    await dialog.getByRole('alert').filter({hasText:`This label's serial number (OTHER${run}) does not match Unit Q ${run}'s (${Q}). Nothing was changed.`}).waitFor();
    assert.equal(await log.first().locator('.scan-unit-matches li').count(),1);
    found=await withCode(Q);
    assert.deepEqual([found.length,found[0].rack,found[0].u,found[0].shelf_position,found[0].mac,found[0].serial_number],[1,'Rack-03',1,'L',MACQ,Q]);
    assert.equal(writes.length,before,'Refused scans write nothing');
    passed.push('SCAN-5 location label, ambiguous code (both listed) and part-number-only code are refused, nothing written');
    passed.push('SCAN-12 a label whose MAC matches a unit but whose serial number differs is refused with both values; the unit is listed and unchanged');

    // Escape closes only the scan dialog; focus goes back to its button in the server window.
    await op.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
    await details.waitFor();
    assert.equal(await op.evaluate(()=>document.activeElement?.textContent),'Scan barcode');
    await op.keyboard.press('Escape');await details.waitFor({state:'detached'});

    // SCAN-6: Edit mode: the rack's "+ Equipment" dialog offers Scan barcode, with a floor choice.
    await op.locator('button.edit-toggle').click();
    await op.locator('[data-rack-id="Rack-02"] .rack-card-name').click();
    await op.getByRole('button',{name:'All racks'}).waitFor();
    assert.equal(await op.locator('.rack-detail-actions').getByRole('button',{name:'Scan barcode'}).count(),1);
    await op.getByRole('button',{name:'Equipment',exact:true}).click();
    await op.locator('div.fixed.inset-0.z-50').filter({hasText:'Add Equipment — Rack-02'}).getByRole('button',{name:'Scan barcode'}).click();
    await dialog.waitFor();
    await dialog.getByLabel('Floor in Rack-02').selectOption('3');
    await op.waitForFunction(()=>document.activeElement?.name==='unit-barcode');
    const E=`SNE${run}`;
    await wedge(`SN: ${E}`);
    await toast.filter({hasText:`Added Switch (SN ${E}) to Rack-02 · floor 3.`}).waitFor();
    found=await withCode(E);assert.deepEqual([found.length,found[0].rack,found[0].u],[1,'Rack-02',3]);
    await dialog.getByRole('button',{name:'Done'}).click();await dialog.waitFor({state:'detached'});
    await op.locator('[data-rack-id="Rack-02"] button.server-open[aria-label="View OPT22"]').first().click();
    await op.getByRole('dialog',{name:'OPT22'}).getByRole('button',{name:'Scan barcode'}).waitFor();
    await op.keyboard.press('Escape');
    passed.push('SCAN-6 Edit mode: Scan barcode in + Equipment (floor 3 chosen), in the rack actions and in the server window');

    // SCAN-10: the unit window shows the four fields, editable for an Operator (its form), read-only for a Viewer.
    await op.getByRole('dialog',{name:'OPT22'}).waitFor({state:'detached'});
    const equip=op.locator('[data-window="unit"]');
    const saveUnit=equip.locator('[data-action="save-unit"]');
    const F_ID=(await withCode(F))[0].id;
    await revealId(op,F_ID);
    await op.locator(`.equipment-cell[data-item-id="${F_ID}"] .slot-field[data-field="part_number"]`).first().click();
    await saveUnit.waitFor();
    const field=label=>equip.getByRole('textbox',{name:label,exact:true});
    assert.deepEqual(await Promise.all(['Serial number','Part number','Model','MAC address'].map(l=>field(l).inputValue())),[F,'MQM8790-HS2F','QM8790',MAC1]);
    await op.setViewportSize({width:1536,height:864});
    // A MAC or serial number of another unit is refused with that reason at the field, not as a change elsewhere.
    const opDialogs=[];op.on('dialog',d=>{opDialogs.push(d.message());d.dismiss().catch(()=>{});});
    for(const [label,value,reason] of [['MAC address',MAC3.toLowerCase().replace(/:/g,'-'),'This MAC address already belongs to another item.'],['Serial number',G.toLowerCase(),'This barcode or serial number already belongs to another item.']]){
      const original=await field(label).inputValue();
      await field(label).fill(value);
      const refused=op.waitForResponse(r=>r.url().endsWith('/api/rack-items')&&r.request().method()==='PUT');
      await saveUnit.click();
      assert.equal((await refused).status(),409);
      await equip.getByRole('alert').filter({hasText:reason}).waitFor();
      assert.equal(await saveUnit.isDisabled(),true,'the taken value cannot be saved again');
      assert.equal(await equip.getByRole('status').filter({hasText:'changed in another session'}).count(),0);
      assert.equal(await field(label).getAttribute('aria-invalid'),'true');
      await field(label).fill(original);
      await equip.getByRole('alert').filter({hasText:reason}).waitFor({state:'detached'});
    }
    assert.deepEqual(opDialogs,[],'a taken value is shown in the window, never as a browser alert');
    await op.setViewportSize({width:1440,height:1000});
    await field('MAC address').fill('12:34');
    await equip.getByRole('alert').filter({hasText:'MAC address must be six pairs of hex digits'}).waitFor();
    assert.equal(await saveUnit.isDisabled(),true,'a bad MAC cannot be saved');
    const MAC4=macOf('0E');
    await field('MAC address').fill(MAC4.toLowerCase().replace(/:/g,'-'));
    await field('Part number').fill('MQM8790-HS2R');
    await field('Model').fill('');
    await saveUnit.click();
    await equip.getByText('Saved',{exact:true}).waitFor();
    found=await withCode(F);
    assert.deepEqual([found[0].serial_number,found[0].part_number,'model' in found[0],found[0].mac],[F,'MQM8790-HS2R',false,MAC4]);
    await equip.locator('.lab-window-close').click();await equip.waitFor({state:'detached'});
    await op.locator('button.edit-toggle').click();
    await revealId(op,F_ID);
    await op.locator(`.equipment-cell[data-item-id="${F_ID}"] .slot-field[data-field="part_number"]`).first().click();
    const shown=op.getByRole('dialog',{name:'QM8790',exact:true});
    await shown.waitFor();
    assert.deepEqual(await Promise.all(['Serial number','Part number','MAC address'].map(l=>shown.getByRole('textbox',{name:l,exact:true}).inputValue())),[F,'MQM8790-HS2R',MAC4],'the same window outside Edit mode');
    await shown.locator('.lab-window-close').click();await shown.waitFor({state:'detached'});
    passed.push('SCAN-10 the four fields are shown and edited in the unit window (a taken MAC or serial shown at its field, bad MAC refused, MAC cleaned, blank clears), Edit mode or not');

    // SCAN-14: a Serial number typed into the equipment panel of a generic unit (type Other, named "Unit") marks it as a
    // switch, with a hint, by the scan's rule; a model that names a server, or a unit that says what it is, stays Other.
    const PG=`PGEN${run}`,PS=`PSRV${run}`,PU=`PUPS${run}`,PO=`POPN${run}`;
    // on OPT22's floor of Rack-02 (shown open throughout this suite)
    await putItems(d=>{d['Rack-02']=[...(d['Rack-02']||[]),...[[PG,'Unit'],[PS,'Unit'],[PU,`UPS box ${run}`],[PO,'Unit']].map(([code,name])=>({id:`ci-${code.toLowerCase()}`,name,type:'other',barcode:code,u:floor,shelf_position:''}))];});
    await op.reload();await op.locator(`[data-rack-id="Rack-02"] .equipment-cell[data-item-id="ci-${PG.toLowerCase()}"]`).first().waitFor({state:'attached'});
    if(await op.locator('button.edit-toggle').getAttribute('aria-pressed')!=='true')await op.locator('button.edit-toggle').click();
    const typeSelect=equip.locator('#unit-form-type');
    for(const [code,model,want,serial=`SN${code}`] of [[PG,'','switch'],[PS,'DGX H100','other'],[PU,'','other'],[PO,'','other',`900-9X766-003N-SQ${run}`]]){
      // one unit slot per floor: the others are behind the floor's "+N" chip
      await op.locator(`.equipment-cell[data-item-id="ci-${code.toLowerCase()}"]`).first().evaluate(e=>{if(!e.offsetParent)e.closest('.floor-more:not([data-open])')?.querySelector(':scope > .floor-more-toggle')?.click();});
      await op.locator(`.equipment-cell[data-item-id="ci-${code.toLowerCase()}"] .slot-field[data-field="part_number"]`).first().click();
      await saveUnit.waitFor();
      assert.equal(await typeSelect.inputValue(),'other');
      if(model)await field('Model').fill(model);
      await field('Serial number').fill(serial);
      assert.equal(await typeSelect.inputValue(),want,`${code}: type after typing a serial number`);
      assert.equal(await equip.getByText('Marked as a switch').count(),want==='switch'?1:0);
      await saveUnit.click();await equip.getByText('Saved',{exact:true}).waitFor();
      const [i]=await withCode(serial);
      assert.deepEqual([i.type,i.name],[want,code===PG?'Switch':code===PU?`UPS box ${run}`:'Unit'],`${code} saved`);
      await equip.locator('.lab-window-close').click();await equip.waitFor({state:'detached'});
    }
    passed.push('SCAN-14 typing a Serial number for a generic "Unit" in the unit window marks it as a switch named Switch (with a hint); a DGX model, a named UPS box or an NVIDIA board OPN typed as the serial stays Other');

    const unexpected=writes.filter(w=>!SCAN_WRITE.test(w.split(' ')[1]));
    assert.deepEqual(unexpected,[],'Scanning writes only inventory registrations, locations and the equipment list (Undo)');
    await op.close();

    // SCAN-7: the camera path (BarcodeDetector + getUserMedia stubbed) goes through the same one-step save.
    const cam=await operator.c.newPage();cam.on('pageerror',e=>errors.push(e.message));
    await cam.addInitScript(()=>{
     window.BarcodeDetector=class{static async getSupportedFormats(){return['code_128','qr_code'];}async detect(){const v=window.__cameraCode;return v?[{rawValue:v,format:'code_128'}]:[];}};
     // window.__holdCamera: the camera opens only when the test calls window.__openCamera() (a slow permission prompt).
     window.__streams=[];
     const open=()=>{const c=document.createElement('canvas');c.width=64;c.height=48;c.getContext('2d').fillRect(0,0,64,48);const s=c.captureStream(5);window.__streams.push(s);return s;};
     if(navigator.mediaDevices)navigator.mediaDevices.getUserMedia=()=>window.__holdCamera?new Promise(resolve=>{window.__openCamera=()=>resolve(open());}):Promise.resolve(open());
    });
    await cam.goto(origin+'/?tab=racks');
    await cam.locator('[data-rack-id="Rack-02"] button.server-open[aria-label="View OPT22"]').click();
    await cam.getByRole('dialog',{name:'OPT22'}).getByRole('button',{name:'Scan barcode'}).click();
    const camDialog=cam.getByRole('dialog',{name:'Scan unit barcode'});
    await camDialog.getByRole('button',{name:'Use camera'}).click();
    await camDialog.locator('video').waitFor();
    const K=`SNK${run}`;
    await cam.evaluate(code=>{window.__cameraCode=code;},K);
    await cam.locator('.toast-region .toast, .lab-toast').filter({hasText:`Added Switch (SN ${K}) to OPT22 · floor ${floor}.`}).waitFor();
    await cam.waitForTimeout(700);
    assert.equal((await withCode(K)).length,1,'The code held in view is saved once');
    assert.equal(await camDialog.locator('.scan-unit-log > li').count(),1,'The code held in view is read once');
    await cam.keyboard.press('Escape');await camDialog.locator('video').waitFor({state:'detached'});
    assert.equal(await camDialog.count(),1,'The first Escape only stops the camera');
    await cam.keyboard.press('Escape');await camDialog.waitFor({state:'detached'});
    assert.ok(await cam.evaluate(()=>window.__streams.every(s=>s.getTracks().every(t=>t.readyState==='ended'))),'the camera is off after Stop');
    // Closed while the browser is still opening the camera: the camera it opens afterwards is turned off at once.
    await cam.evaluate(()=>{window.__holdCamera=true;window.__openCamera=null;});
    await cam.getByRole('dialog',{name:'OPT22'}).getByRole('button',{name:'Scan barcode'}).click();
    await camDialog.getByRole('button',{name:'Use camera'}).click();
    await cam.waitForFunction(()=>typeof window.__openCamera==='function');
    await camDialog.getByRole('button',{name:'Close'}).click();await camDialog.waitFor({state:'detached'});
    const opened=await cam.evaluate(()=>window.__streams.length);
    await cam.evaluate(()=>window.__openCamera());
    await cam.waitForFunction(n=>window.__streams.length===n+1,opened);
    await cam.waitForTimeout(300);
    assert.deepEqual(await cam.evaluate(()=>window.__streams.at(-1).getTracks().map(t=>t.readyState)),['ended'],'a camera that opens after the dialog closed is stopped');
    assert.equal(await cam.locator('video').count(),0);
    await cam.close();
    passed.push('SCAN-7 camera (stubbed BarcodeDetector): one save per code in view, Escape stops the camera, then closes; a camera that finishes opening after the dialog closed is turned off');

    // SCAN-8: Viewers see no Scan barcode anywhere.
    const viewer=await session('viewer');
    const vp=await viewer.c.newPage();vp.on('pageerror',e=>errors.push(e.message));
    await vp.goto(origin+'/?tab=racks&rack=Rack-02');
    await vp.getByRole('button',{name:'All racks'}).waitFor();
    await vp.locator('[data-rack-id="Rack-02"] button.server-open[aria-label="View OPT22"]').first().click();
    await vp.getByRole('dialog',{name:'OPT22'}).getByText('Viewer · read only').waitFor();
    assert.equal(await vp.getByRole('button',{name:'Scan barcode'}).count(),0);
    await vp.keyboard.press('Escape');await vp.getByRole('dialog',{name:'OPT22'}).waitFor({state:'detached'});
    await revealId(vp,F_ID);
    await vp.locator(`.equipment-cell[data-item-id="${F_ID}"] .slot-field[data-field="part_number"]`).first().click();
    const viewerUnit=vp.getByRole('dialog',{name:'QM8790',exact:true});
    await viewerUnit.waitFor();
    assert.ok((await viewerUnit.innerText()).includes('MQM8790-HS2R'),'Viewer sees the part number');
    assert.equal(await viewerUnit.getByRole('textbox').count(),0,'Viewer cannot edit the fields');
    await vp.keyboard.press('Escape');await viewerUnit.waitFor({state:'detached'});
    // SCAN-13 in the unit panel: the scanned NIC reads as its product, with its serial and part number in their fields.
    const NIC_ID=(await withCode('MT2245X01234'))[0].id;
    await vp.locator(`.equipment-cell[data-item-id="${NIC_ID}"]:has(.equipment-name[title="ConnectX-7 NIC"]) .slot-field[data-field="part_number"]`).first().click();
    const nicUnit=vp.getByRole('dialog',{name:'ConnectX-7 NIC',exact:true});
    await nicUnit.waitFor();
    const nicText=await nicUnit.innerText();
    for(const part of ['Serial number','MT2245X01234','Part number','MCX75310AAS-NEAT'])assert.ok(nicText.includes(part),`NIC panel shows ${part}`);
    assert.equal(await vp.locator('button.edit-toggle').count(),0,'Viewer has no Edit mode');
    await viewer.c.close();
    passed.push('SCAN-8 Viewer: no Scan barcode in the server window or the rack; the unit window read-only');
   }finally{await putItems(dropScans);}
  }

  // ── RACK-4: the rack detail fits a 375 px phone, with Edit off and on ──
  const phone=await admin.c.newPage();phone.on('pageerror',e=>errors.push(e.message));
  await phone.setViewportSize({width:375,height:812});
  await phone.goto(origin+'/?tab=racks&rack=Rack-05');
  await phone.getByRole('button',{name:'All racks'}).waitFor();await phone.waitForTimeout(300);
  const width=()=>phone.evaluate(()=>Math.max(document.documentElement.scrollWidth,document.body.scrollWidth));
  assert.equal(await width(),375,'Edit off');
  await phone.locator('button.edit-toggle').click();
  await phone.getByRole('button',{name:'Equipment',exact:true}).waitFor();await phone.waitForTimeout(300);
  assert.equal(await width(),375,'Edit on');
  const inside=async locator=>{const b=await locator.boundingBox();assert.ok(b,'visible');assert.ok(b.x>=0&&b.x+b.width<=375,`${b.x}+${b.width} within 375`);};
  await phone.locator('.equipment-cell:has(.equipment-name[title="B08 Switch"]) .slot-field[data-field="part_number"]').click();
  const phonePanel=phone.locator('[data-window="unit"]');
  await phonePanel.locator('[data-action="save-unit"]').waitFor();
  await inside(phonePanel.getByRole('button',{name:'Close',exact:true}));
  await inside(phonePanel.getByRole('button',{name:'Move…',exact:true}));
  assert.equal(await width(),375,'unit window open');
  await phonePanel.locator('.lab-window-close').click();await phonePanel.waitFor({state:'detached'});
  await phone.locator('[data-rack-id="Rack-05"] button.server-open[aria-label="View OPT51"]').click();
  const phoneServer=phone.locator('[data-window="server"]');await phoneServer.locator('h2.lab-window-name',{hasText:'OPT51'}).waitFor();
  await inside(phoneServer.getByRole('button',{name:'Close',exact:true}));
  assert.equal(await width(),375,'server window open');
  await phoneServer.locator('.lab-window-close').click();
  passed.push('RACK-4 rack detail at 375 px: no page scroll with Edit off and on; the unit window\'s Close and Move… and the server window\'s Close inside the screen');

  await cleanup();cleanup=null;
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({passed,dialogs,errors}));
 }finally{if(cleanup)await cleanup().catch(()=>{});await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
