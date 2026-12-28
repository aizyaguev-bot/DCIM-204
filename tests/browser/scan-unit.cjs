// "Scan barcode" (components/racks/ScanUnitDialog.jsx) on the isolated fixture (tests/browser/preview-server.py with
// DCIM_TEST_ACCOUNTS=1). A hand scanner is a keyboard: it types the code and ends it with Enter or Tab. Every code joins
// a list that says what the unit is and what saving will do. Save, or Enter in the empty field, writes the list, and every
// unit in it can be undone. On the old Racks page each scan was saved at once; the checks keep the numbers they had there.
// SCAN-1  a GS1 label on a server's floor: name, type, P/N and S/N; nothing is written before Save; the floor shows it
// SCAN-2  codes faster than the server answers, also while a save runs: none is lost, one row and one record per code
// SCAN-3  Undo in the list and in the message        SCAN-4  a known unit moves here, and Undo puts it back in its place
// SCAN-5  refusals are sentences and write nothing: the label of another place, a code on two units, a part number alone
// SCAN-6  every way in goes to its own place: a free floor, a storage, "+", the server, rack and unit windows, Equipment
// SCAN-7  the camera (stubbed): a code held in view counts once, Escape stops the camera first
// SCAN-8  a Viewer finds no way to scan or add, and reads the unit's details
// SCAN-9  a label with S/N, P/N, model and MAC: a known unit gets only what it does not have
// SCAN-10 the unit window shows and edits these four; what another unit has is refused at its field
// SCAN-11 Undo keeps a unit that somebody else changed   SCAN-12 a label that contradicts the unit it finds is refused
// SCAN-13 a plain code is the serial number and the name is the product
// SCAN-14 a serial number typed in the unit window makes a unit nothing names a switch, as a scan does
// SCAN-15 what is not saved is never lost without a word: held Enter, closing, a reload, Back, a server that is away
// SCAN-16 before Save: another type, a row off the list, and somebody else who saves the same unit first
// SCAN-17 a phone: typed by hand, no page wider than the screen
// LOC-4   a shelf of Main storage
// Every change is taken back and the equipment list is compared at the end. Only fixture data; no hardware.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const origin=process.env.DCIM_PREVIEW_URL||'http://127.0.0.1:9713';
const PASSWORD='test-password-123';
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'});
 const T0=Date.now();let T1=T0;const errors=[],passed=Object.assign([],{push(line){const t=Date.now();console.log(`${String(t-T1).padStart(6)} ms  ${line.slice(0,90)}`);T1=t;return Array.prototype.push.call(this,line);}}),writes=[],cleanups=[];
 async function session(username,options={}){
  const c=await browser.newContext({viewport:{width:1440,height:900},...options});
  c.setDefaultTimeout(15000);
  await c.addInitScript(()=>{try{localStorage.setItem('dcim.seenVersion','LOCAL PREVIEW - TEST DATA');}catch{}});
  await c.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  const login=await c.request.post(origin+'/api/auth/login',{data:{username,password:PASSWORD}});
  assert.equal(login.status(),200,`${username} login`);
  // asked: what the browser itself asked or said. prepare(page) runs before the page loads.
  async function open(path,prepare=null){
   const p=await c.newPage();p.asked=[];
   p.on('pageerror',e=>errors.push(`${username}: ${e.message}`));
   p.on('dialog',d=>{p.asked.push(d.type());d.dismiss().catch(()=>{});});
   p.on('request',r=>{const {pathname}=new URL(r.url());if(!['GET','HEAD','OPTIONS'].includes(r.method())&&!pathname.startsWith('/api/auth/'))writes.push(`${r.method()} ${pathname}`);});
   await prepare?.(p);await p.goto(origin+path);return p;
  }
  return {c,csrf:(await login.json()).csrf_token,open};
 }
 try{
  const admin=await session('admin'),operator=await session('operator');
  assert.equal((await(await admin.c.request.get(origin+'/api/version')).json()).version,'LOCAL PREVIEW - TEST DATA');

  // ── the equipment list, read and changed by "somebody else" (the admin's session) ──
  async function change(path,mutate){
   const g=await admin.c.request.get(origin+path),data=await g.json();mutate(data);
   const r=await admin.c.request.put(origin+path,{data,headers:{'If-Match':g.headers().etag,'X-DCIM-CSRF':admin.csrf}});assert.equal(r.status(),200,await r.text());
  }
  const read=async path=>(await admin.c.request.get(origin+path)).json();
  const all=async()=>Object.entries(await read('/api/rack-items')).flatMap(([rack,list])=>list.map(i=>({...i,rack})));
  const withCode=async code=>(await all()).filter(i=>[i.barcode,i.serial_number].some(v=>String(v||'').toLowerCase()===code.toLowerCase()));
  // The one unit with this code: a second record is the mistake every check looks for.
  const unitOf=async code=>{const found=await withCode(code);assert.equal(found.length,1,`one unit has ${code}`);return found[0];};
  const put=(rack,...units)=>change('/api/rack-items',d=>{d[rack]=[...(d[rack]||[]),...units];});

  // ── what this run scans ── new codes in every run, and the lab owner's own examples (SCAN-13)
  const run=Date.now().toString(36).toUpperCase(),SN=letter=>`SN${letter}${run}`,EXAMPLES=['TESTSN12345','MT2245X01234'];
  const hex=Date.now().toString(16).slice(-10).padStart(10,'0').toUpperCase(),MAC=first=>[first,...hex.match(/../g)].join(':');
  const ours=i=>[i.barcode,i.serial_number,i.id].some(v=>String(v||'').toUpperCase().includes(run)||EXAMPLES.includes(String(v||'').toUpperCase()));
  const dropOurs=(keep=()=>false)=>change('/api/rack-items',d=>{for(const rack of Object.keys(d))d[rack]=d[rack].filter(i=>!ours(i)||keep(i));});
  const start=await all();
  assert.equal(start.some(ours),false,'the fixture has none of these codes');
  cleanups.push(()=>dropOurs());

  // ── where ── OPT24's floor has no unit yet
  const rows=await read('/api/devices/locations');
  const RACK='Rack-02',SERVER='OPT24',FLOOR=Number((rows.servers||rows).find(r=>r.name===SERVER&&r.drawn).drawn.u),HERE=`${RACK}.${FLOOR}`,PLACE=`${RACK}, floor ${FLOOR}`;
  const PRODUCT='Quantum QM8700 switch';                        // what a part number MQM87... stands for

  const settled=p=>p.waitForFunction(()=>document.querySelector('.lab[data-view] [data-floor]'),null,{timeout:20000});
  const choose=(p,key)=>p.locator(`[data-floor="${key}"]`).click({position:{x:12,y:10}});      // beside the buttons on it
  const bandOf=p=>p.locator('[data-dock]'),dialogOf=p=>p.getByRole('dialog',{name:'Scan units',exact:true}),windowOf=(p,kind)=>p.locator(`[data-window="${kind}"]`);
  const said=(p,text)=>p.locator('.lab-toast').filter({hasText:text}),question=p=>p.getByRole('alertdialog',{name:'Close without saving?'});
  const focus=p=>p.evaluate(()=>document.activeElement?.dataset.action||document.activeElement?.getAttribute('aria-label')||document.activeElement?.textContent);
  const inField=p=>p.waitForFunction(()=>document.activeElement?.name==='unit-barcode');
  const wedge=async(p,code,end='Enter')=>{await p.keyboard.type(code);await p.keyboard.press(end);};
  // The list, the newest first: [state, name, S/N, what is said about it].
  const listOf=p=>dialogOf(p).locator('li[data-status]').evaluateAll(els=>els.map(e=>[e.dataset.status,e.querySelector('b').textContent,e.querySelector('code')?.textContent||'',e.querySelector('p').textContent]));
  const rowOf=(p,text)=>dialogOf(p).locator('li[data-status]').filter({hasText:text});
  const looked=p=>p.waitForFunction(()=>{const d=document.querySelector('[data-dialog="scan-unit"]');return !!d&&!d.querySelector('[data-status="reading"],[data-status="saving"]');});
  const scan=async(p,...codes)=>{for(const code of codes)await wedge(p,code);await looked(p);};
  const save=async p=>{await p.keyboard.press('Enter');await dialogOf(p).getByText('Everything is saved',{exact:true}).waitFor();};      // Enter in the empty field
  const undo=async(p,code,words)=>{await rowOf(p,code).getByRole('button',{name:`Undo ${code}`,exact:true}).click();await rowOf(p,code).getByText(words,{exact:true}).waitFor();};
  const takeOff=(p,code)=>dialogOf(p).getByRole('button',{name:`Take ${code} off the list`,exact:true}).click();
  const done=async p=>{await dialogOf(p).getByRole('button',{name:'Done',exact:true}).click();await dialogOf(p).waitFor({state:'detached'});};
  const goesTo=async(p,sentence)=>{await dialogOf(p).waitFor();assert.equal(await dialogOf(p).locator('.dlg-sub').innerText(),sentence);await inField(p);};
  const escape=async p=>{await p.keyboard.press('Escape');await dialogOf(p).waitFor({state:'detached'});};

  // ── SCAN-1 a GS1 label on a server's floor ──
  const page=await operator.open('/?tab=lab');await settled(page);
  const dialog=dialogOf(page),band=bandOf(page),scanHere=band.locator('[data-action="scan-unit"]');
  const A=SN('A');
  await choose(page,HERE);await scanHere.click();
  await goesTo(page,`They go to ${PLACE}, where ${SERVER} is`);
  await scan(page,`(21)${A}(240)MQM8790-HS2F`);
  assert.deepEqual(await listOf(page),[['new',PRODUCT,A,`New, goes to ${PLACE}`]]);
  assert.deepEqual([writes,await withCode(A)],[[],[]],'nothing is written before Save');
  assert.equal(await dialog.locator('[data-action="save-scans"]').innerText(),'Save 1 unit');
  await save(page);
  assert.deepEqual(await listOf(page),[['saved',PRODUCT,A,`Added to ${PLACE}`]]);
  let unit=await unitOf(A);
  assert.deepEqual([unit.rack,unit.u,unit.type,unit.name,unit.serial_number,unit.part_number],[RACK,FLOOR,'switch',PRODUCT,A,'MQM8790-HS2F']);
  await inField(page);await done(page);
  await said(page,`Added ${PRODUCT} to ${PLACE}.`).getByRole('button',{name:'Undo'}).waitFor();
  const tile=page.locator(`[data-floor="${HERE}"] .map-unit`).filter({hasText:A});await tile.waitFor();
  for(const text of [PRODUCT,'MQM8790-HS2F'])assert.ok((await tile.textContent()).includes(text),`the floor shows ${text}`);
  assert.equal(await focus(page),'scan-unit','the focus goes back to Scan barcode');
  passed.push(`SCAN-1 a server's Scan barcode: a GS1 label is a ${PRODUCT} for ${PLACE}, written only by Save and shown on the floor`);

  // ── SCAN-2 codes faster than the server answers ──
  const B=SN('B'),C=SN('C');
  await scanHere.click();await inField(page);
  await wedge(page,B);await wedge(page,B,'Tab');await wedge(page,A);await looked(page);
  assert.deepEqual(await listOf(page),[['here',PRODUCT,A,`Is in ${PLACE} already`],['new','Switch',B,`New, goes to ${PLACE}`]],'one row per code');
  // The server's answer (to a LOOKUP or a SAVE) is held back while meanwhile() runs.
  const LOOKUP=/\/api\/inventory\?/,SAVE='**/api/inventory';
  const slowly=async(what,meanwhile)=>{
   let answer;const held=new Promise(go=>{answer=go;}),slow=async r=>{await held;await r.continue();};
   await page.route(what,slow);await meanwhile();answer();await looked(page);await page.unroute(what,slow);
  };
  // A click on Save takes the focus along; a code that comes while the server saves still lands in the list.
  await slowly(SAVE,async()=>{await dialog.locator('[data-action="save-scans"]').click();await wedge(page,C);await dialog.getByText('1 more scan waits. Keep scanning.',{exact:true}).waitFor();});
  await rowOf(page,C).waitFor();await looked(page);
  assert.deepEqual((await listOf(page)).map(r=>[r[0],r[2]]),[['new',C],['here',A],['saved',B]]);
  assert.equal((await withCode(C)).length,0,'it waits for the next Save');
  await scan(page,C);await dialog.getByText('Switch is in the list already.',{exact:true}).waitFor();assert.equal((await listOf(page)).length,3);
  await slowly(SAVE,async()=>{
   await page.keyboard.press('Enter');await rowOf(page,C).getByText('Saving',{exact:true}).waitFor();assert.equal(await dialog.getByText('Everything is saved').count(),0,'not said before it is true');
   await page.keyboard.press('Escape');assert.equal(await dialog.count(),1,'a save is not left');});
  await dialog.getByText('Everything is saved',{exact:true}).waitFor();
  for(const code of [A,B,C])await unitOf(code);
  passed.push('SCAN-2 codes back to back (Enter or Tab), repeated, and scanned while a save runs: none is lost, one row and one record per code');

  // ── SCAN-3 Undo in the list and in the message ──
  await undo(page,B,'Taken out again');
  assert.equal((await withCode(B)).length,0);await inField(page);
  await scan(page,B);await save(page);await done(page);              // taken out, it can be scanned again
  await said(page,`Added Switch to ${PLACE}.`).getByRole('button',{name:'Undo'}).click();
  await said(page,'The scan was undone.').waitFor();
  assert.deepEqual([(await withCode(B)).length,(await withCode(C)).length,(await withCode(A)).length],[0,1,1],'only what the last Save did');
  passed.push('SCAN-3 Undo takes an added unit out again, in the list and from the message after the dialog is closed');

  // ── SCAN-4 a unit that is known moves here ──
  const M=SN('M'),mover={id:`ci-move-${run}`,name:`Mover ${run}`,type:'cable',serial_number:M,u:1,shelf_position:'R'};
  await put('Rack-03',mover);
  await scanHere.click();await inField(page);
  await scan(page,M.toLowerCase());
  assert.deepEqual(await listOf(page),[['move',mover.name,M,`Moves to ${PLACE} from Rack-03, floor 1, R`]]);
  await save(page);
  assert.equal((await listOf(page))[0][3],`Moved to ${PLACE} from Rack-03, floor 1, R`);
  unit=await unitOf(M);assert.deepEqual([unit.id,unit.rack,unit.u],[mover.id,RACK,FLOOR]);
  await undo(page,M,'Is in Rack-03, floor 1, R again');
  unit=await unitOf(M);assert.deepEqual([unit.id,unit.rack,unit.u,unit.shelf_position],[mover.id,'Rack-03',1,'R']);
  passed.push('SCAN-4 a known serial number (in any case) moves its unit here; Undo puts it back with its position');

  // ── SCAN-11 Undo keeps what somebody else changed ──
  const H=SN('H'),KEPT='Someone else changed the unit after the scan, so the scan was not undone and the unit was left as it is.';
  await scan(page,H);await save(page);
  await change('/api/rack-items',d=>{d[RACK].find(i=>i.serial_number===H).name=`Renamed ${run}`;});
  await rowOf(page,H).getByRole('button',{name:'Undo'}).click();
  await rowOf(page,H).getByRole('alert').filter({hasText:KEPT}).waitFor();
  await said(page,`Not undone: ${KEPT}`).waitFor();
  unit=await unitOf(H);assert.deepEqual([unit.name,unit.rack,unit.u],[`Renamed ${run}`,RACK,FLOOR]);await inField(page);
  passed.push('SCAN-11 Undo of a unit that was renamed since keeps the unit and says why');

  // ── SCAN-9 a label with four details ──
  const F=SN('F'),G=SN('G'),MAC1=MAC('02'),MAC2=MAC('06'),MAC3=MAC('0A'),known={id:`ci-fill-${run}`,name:`Fill ${run}`,type:'cable',serial_number:G,part_number:'KEEP-PN',u:1,shelf_position:'R'};
  await put('Rack-03',known);
  await scan(page,`SN: ${F}; PN: MQM8790-HS2F; Model: QM8790; MAC: ${MAC1.toLowerCase().replace(/:/g,'-')}`,`SN: ${G}; PN: OTHER-PN; Model: QM8790; MAC: ${MAC2}`);
  assert.deepEqual((await listOf(page)).slice(0,2),[['move',known.name,G,`Moves to ${PLACE} from Rack-03, floor 1, R and gets its model and MAC address`],['new','QM8790',F,`New, goes to ${PLACE}`]]);
  await save(page);
  assert.equal((await listOf(page))[0][3],`Moved to ${PLACE} from Rack-03, floor 1, R, its model and MAC address were added`);
  unit=await unitOf(F);assert.deepEqual([unit.name,unit.type,unit.serial_number,unit.part_number,unit.model,unit.mac],['QM8790','switch',F,'MQM8790-HS2F','QM8790',MAC1],'the MAC address is stored clean');
  unit=await unitOf(G);assert.deepEqual([unit.rack,unit.u,unit.part_number,unit.model,unit.mac],[RACK,FLOOR,'KEEP-PN','QM8790',MAC2]);
  await undo(page,G,'Is in Rack-03, floor 1, R again');
  unit=await unitOf(G);assert.deepEqual([unit.rack,unit.u,unit.shelf_position,unit.part_number,'model' in unit,'mac' in unit],['Rack-03',1,'R','KEEP-PN',false,false]);
  // Its MAC address alone finds it, in any spelling.
  await change('/api/rack-items',d=>{d['Rack-03'].find(i=>i.id===known.id).mac=MAC3.toLowerCase();});
  assert.equal((await unitOf(G)).mac,MAC3);
  await scan(page,MAC3.replace(/:/g,''));
  assert.deepEqual((await listOf(page))[0],['move',known.name,G,`Moves to ${PLACE} from Rack-03, floor 1, R`]);
  await takeOff(page,G);
  passed.push('SCAN-9 S/N, P/N, model and MAC are saved as separate details; a known unit gets only the missing ones and Undo removes exactly those; a MAC finds its unit');

  // ── SCAN-13 a plain code is the serial number, the name is the product ──
  await done(page);await dropOurs(i=>i.serial_number===F||i.serial_number===G);
  const L=`LEGACY${run}`,LG=`GENERIC${run}`,LC=`GCODE${run}`,LU=`GUPS${run}`,old=(code,name,type)=>({id:`ci-${code}`,name,type,barcode:code,u:1,shelf_position:''});
  await put('Rack-03',old(L,`Legacy ${run}`,'switch'),old(LG,'Unit','other'),old(LC,LC,'other'),old(LU,`UPS ${run}`,'other'));
  await scanHere.click();await inField(page);
  await scan(page,'TESTSN12345','SN: MT2245X01234; PN: MCX75310AAS-NEAT',L,LG,LC,LU);
  assert.deepEqual((await listOf(page)).map(r=>[r[0],r[1]]),[['move',`UPS ${run}`],['move',LC],['move','Unit'],['move',`Legacy ${run}`],['new','ConnectX-7 NIC'],['new','Switch']]);
  assert.equal((await listOf(page))[3][3],`Moves to ${PLACE} from Rack-03, floor 1 and gets its serial number`);
  await save(page);
  const facts=async code=>{const i=await unitOf(code);return [i.name,i.type,i.serial_number,i.barcode,i.rack,i.u];};
  assert.deepEqual(await facts('TESTSN12345'),['Switch','switch','TESTSN12345','TESTSN12345',RACK,FLOOR],'a serial number and nothing else: most likely a switch');
  assert.deepEqual((await facts('MT2245X01234')).slice(0,3),['ConnectX-7 NIC','other','MT2245X01234']);
  assert.equal((await unitOf('MT2245X01234')).part_number,'MCX75310AAS-NEAT');
  assert.deepEqual((await facts(L)).slice(0,4),[`Legacy ${run}`,'switch',L,L],'a unit known by its barcode only gets its serial number and keeps its name');
  assert.deepEqual((await facts(LG)).slice(0,3),['Switch','switch',LG],'a unit called "Unit" becomes a switch');
  assert.deepEqual((await facts(LC)).slice(0,3),[LC,'switch',LC],'a unit named after its code becomes a switch and keeps its name');
  assert.deepEqual((await facts(LU)).slice(0,3),[`UPS ${run}`,'other',LU],'a unit whose name says what it is stays what it is');
  // The same code again: the unit is here, so there is nothing to save.
  await scan(page,L.toLowerCase());
  assert.deepEqual((await listOf(page))[0],['here',`Legacy ${run}`,L,`Is in ${PLACE} already`]);
  assert.equal(await dialog.locator('[data-action="save-scans"]').isDisabled(),true);
  await done(page);
  // One Undo for all that one Save did.
  await said(page,`Added 2 units and moved 4 to ${PLACE}.`).getByRole('button',{name:'Undo'}).click();
  await said(page,'6 scans were undone.').waitFor();
  assert.deepEqual([(await withCode('TESTSN12345')).length,(await withCode('MT2245X01234')).length],[0,0]);
  for(const [code,name,type] of [[L,`Legacy ${run}`,'switch'],[LG,'Unit','other'],[LC,LC,'other'],[LU,`UPS ${run}`,'other']])assert.deepEqual(await facts(code),[name,type,undefined,code,'Rack-03',1],`${name} is what it was`);
  passed.push('SCAN-13 a plain code is the serial number of a "Switch", a P/N names the product ("ConnectX-7 NIC"), a unit known by its barcode gets its serial number; one Undo takes six scans back');

  // ── SCAN-5 refusals are sentences and write nothing ──
  const D=SN('D'),count=writes.length;
  // The server refuses two units with one code, so an old pair is the answer of the look-up here.
  await page.route(`**/api/inventory?code=${D}`,async r=>{const real=await r.fetch(),body=await real.json();
   body.matches=[{id:`ci-d1-${run}`,name:'Dup one',rack:'Rack-04',u:1,serial_number:D},{id:`ci-d2-${run}`,name:'Dup two',rack:'Rack-05',u:2,barcode:D.toLowerCase()}];await r.fulfill({response:real,json:body});});
  const places=row=>row.locator('ul > li').allInnerTexts();
  await scanHere.click();await inField(page);
  await scan(page,'LOC:Rack-01:2:');
  await dialog.getByRole('alert').filter({hasText:`This is the label of Rack-01, floor 2. Scan the units themselves; they go to ${PLACE}.`}).waitFor();
  await scan(page,'MQM8790-HS2F');
  await dialog.getByRole('alert').filter({hasText:'This barcode only names the product, not this unit. Scan the serial number barcode on the unit.'}).waitFor();
  // A refused code keeps its row, so nobody scans on without learning that it was not taken; scanned again, it is one row.
  await scan(page,'mqm8790-hs2f');
  assert.deepEqual((await listOf(page)).map(r=>r.slice(0,2)),[['bad','mqm8790-hs2f']]);
  await scan(page,D);
  await rowOf(page,D).getByRole('alert').filter({hasText:'This code fits 2 units. Correct the barcode or the serial number of one of them first.'}).waitFor();
  assert.deepEqual(await places(rowOf(page,D)),[`Dup one ${D} Rack-04, floor 1`,'Dup two Rack-05, floor 2'],'each with its serial number, name and place');
  // ── SCAN-12 a label that contradicts the unit it finds ──
  const Q=SN('Q'),MACQ=MAC('12'),unitQ={id:`ci-q-${run}`,name:`Unit Q ${run}`,type:'switch',serial_number:Q,mac:MACQ,u:1,shelf_position:'L'};
  await put('Rack-03',unitQ);
  await scan(page,`SN: OTHER${run}; MAC: ${MACQ.toLowerCase()}`);
  await rowOf(page,Q).getByRole('alert').filter({hasText:`This label's serial number (OTHER${run}) does not match Unit Q ${run}'s (${Q}). Check the label, or correct the unit's serial number first.`}).waitFor();
  assert.deepEqual(await places(rowOf(page,Q)),[`Unit Q ${run} Rack-03, floor 1, L`],'and where that unit is');
  assert.deepEqual([await dialog.getByText('3 units not saved',{exact:true}).count(),await dialog.locator('[data-action="save-scans"]').isDisabled()],[1,true],'there is nothing to save');
  await page.keyboard.press('Enter');await page.waitForTimeout(300);
  assert.equal(writes.length,count,'refused codes write nothing');
  unit=await unitOf(Q);assert.deepEqual([unit.rack,unit.u,unit.shelf_position,unit.mac],['Rack-03',1,'L',MACQ]);
  assert.equal((await withCode(`OTHER${run}`)).length,0);
  await escape(page);assert.equal(await focus(page),'scan-unit');
  passed.push("SCAN-5 the label of another place, a code on two units (both named) and a part number alone are refused in a sentence; nothing is written");
  passed.push('SCAN-12 a label whose MAC finds a unit with another serial number is refused with both values and the place of that unit');

  // ── SCAN-15 what is not saved is never lost without a word ──
  const U1=SN('U1'),U2=SN('U2'),unsaved=writes.length;
  await scanHere.click();await inField(page);
  await page.keyboard.type(U1);for(let i=0;i<6;i++){await page.keyboard.down('Enter');await page.waitForTimeout(80);}      // held down
  await page.keyboard.up('Enter');await looked(page);
  assert.deepEqual((await listOf(page)).map(r=>r[0]),['new'],'an Enter that is held down saves nothing');
  // Escape asks, also for a code that is still looked up; Cancel keeps the list.
  await slowly(LOOKUP,async()=>{
   await wedge(page,U2);await page.keyboard.press('Escape');await question(page).waitFor();
   assert.match(await question(page).innerText(),/2 units you scanned are not saved yet\./);
   await page.keyboard.press('Escape');await question(page).waitFor({state:'detached'});
  });
  assert.deepEqual((await listOf(page)).map(r=>r[0]),['new','new']);
  // Reloading the page or closing its tab: the browser asks, and the page stays.
  await Promise.all([page.waitForEvent('dialog'),page.evaluate(()=>{setTimeout(()=>location.reload());})]);
  assert.deepEqual(page.asked.splice(0),['beforeunload']);assert.equal((await listOf(page)).length,2);
  await page.goBack();await dialog.waitFor({state:'detached'});
  await said(page,'2 units you scanned were not saved.').waitFor();
  // Closed on purpose: it asked, so it says nothing more.
  await choose(page,HERE);await scanHere.click();await inField(page);await scan(page,U1);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await question(page).waitFor();await page.waitForTimeout(500);      // it takes no click in its first moment
  await question(page).getByRole('button',{name:'Close without saving'}).click();await dialog.waitFor({state:'detached'});
  assert.equal(await said(page,'1 unit you scanned').count(),0);
  assert.equal(writes.length,unsaved,'none of this wrote anything');
  // The server is away: the reason is said, and the same code or the same Save works when it is back.
  const away=r=>r.abort(),AWAY='The server did not answer. Check the connection, then try again.';
  await scanHere.click();await inField(page);
  await page.route(LOOKUP,away);await scan(page,U1);
  assert.deepEqual((await listOf(page)).map(r=>[r[0],r[3]]),[['bad',AWAY]]);
  await page.unroute(LOOKUP,away);await takeOff(page,U1);
  await scan(page,U1);
  await page.route(SAVE,away);await page.keyboard.press('Enter');
  await rowOf(page,U1).getByRole('alert').filter({hasText:AWAY}).waitFor();
  assert.equal(await dialog.locator('[data-action="save-scans"]').innerText(),'Save 1 unit','it is still in the list');
  await page.unroute(SAVE,away);await save(page);await unitOf(U1);
  await undo(page,U1,'Taken out again');await done(page);
  passed.push('SCAN-15 a held Enter saves nothing; closing and reloading ask, Back says how many were not saved; a server that is away keeps the list');

  // ── SCAN-16 before Save ──
  const T=SN('T'),X=SN('X'),R=SN('R');
  await scanHere.click();await inField(page);await scan(page,T,X,R);
  await page.keyboard.type('half a co');await page.keyboard.press('Escape');
  assert.deepEqual([await dialog.count(),await question(page).count(),await dialog.getByRole('textbox',{name:'Barcode',exact:true}).inputValue()],[1,0,''],'Escape empties the field first');
  const type=code=>rowOf(page,code).getByRole('button',{name:/Change the type of/});
  await type(T).click();await page.getByRole('menuitem',{name:'UPS',exact:true}).waitFor();
  await page.keyboard.press('Escape');await page.getByRole('menuitem').first().waitFor({state:'detached'});
  assert.deepEqual([await dialog.count(),await question(page).count()],[1,0],'Escape closes the menu only');
  await type(T).click();await page.getByRole('menuitem',{name:'UPS',exact:true}).click();await inField(page);
  assert.equal((await listOf(page))[2][1],'UPS','a name that is only the word for the type follows it');
  await takeOff(page,X);await inField(page);
  await put('Rack-06',{id:`ci-first-${run}`,name:`First ${run}`,type:'switch',serial_number:R,u:1,shelf_position:''});      // somebody else, meanwhile
  await save(page);
  assert.deepEqual((await listOf(page)).map(r=>[r[2],r[3]]),[[R,`Moved to ${PLACE} from Rack-06, floor 1`],[T,`Added to ${PLACE}`]],'the row says what was really done');
  unit=await unitOf(T);assert.deepEqual([unit.name,unit.type],['UPS','ups']);
  assert.equal((await withCode(X)).length,0);
  assert.equal((await unitOf(R)).id,`ci-first-${run}`,'never a second record');
  await undo(page,R,'Is in Rack-06, floor 1 again');await undo(page,T,'Taken out again');
  assert.equal((await unitOf(R)).rack,'Rack-06');await done(page);
  passed.push('SCAN-16 the type of a new unit can be changed and a row taken off before Save; a unit that somebody else saved meanwhile is moved, never added twice');

  // ── LOC-4 a shelf of Main storage ──
  const S7=SN('S7'),shelf=page.locator('[data-floor="Storage-Main.7"]');
  assert.equal(await page.locator('.map-store[aria-label="Main storage"] [data-floor]').count(),16);
  // "+" on the shelf shows under the pointer, beside what stands on it, and opens this at once.
  const plusOn=key=>page.getByRole('button',{name:`Scan a unit into ${key.replace('Storage-Main.','Main storage, shelf ').replace('.',', floor ')}`,exact:true});
  const seen=l=>l.evaluate(e=>getComputedStyle(e).opacity==='1');
  assert.equal(await seen(plusOn('Storage-Main.7')),false);
  await shelf.hover();assert.equal(await seen(plusOn('Storage-Main.7')),true);
  await plusOn('Storage-Main.7').click();
  await goesTo(page,'They go to Main storage, shelf 7');
  await scan(page,S7);await save(page);
  assert.deepEqual(await listOf(page),[['saved','Switch',S7,'Added to Main storage, shelf 7']]);
  unit=await unitOf(S7);assert.deepEqual([unit.rack,unit.u,unit.serial_number,unit.name],['Storage-Main',7,S7,'Switch']);
  await done(page);await said(page,'Added Switch to Main storage, shelf 7.').waitFor();
  await shelf.filter({hasText:'Switch'}).filter({hasText:S7}).waitFor();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Scan a unit into Main storage, shelf 7',null,{timeout:5000});      // it is still there, for the next unit
  // The same from its details. Their buttons move to another column with the first unit; the focus goes to the new one.
  const S8=SN('S8'),shelf8=page.locator('[data-floor="Storage-Main.8"]');
  await shelf8.click();await scanHere.click();await goesTo(page,'They go to Main storage, shelf 8');
  await scan(page,S8);await save(page);await done(page);await shelf8.filter({hasText:S8}).waitFor();
  await page.waitForFunction(()=>document.activeElement?.dataset.action==='scan-unit');
  await page.goto(origin+'/?tab=lab&open=rack:Storage-Main&sec=full');
  const store=windowOf(page,'rack');
  assert.match(await store.locator('[data-section="shelves"] li').filter({hasText:S7}).first().innerText(),/^7\s+Switch\b/,'the window lists it on shelf 7');
  passed.push('LOC-4 a shelf of Main storage: the unit is saved on shelf 7 and shown there, on the map and in the window of the storage');

  // ── SCAN-6 every way in goes to its own place ──
  // The window of the storage and its band choose among the whole storage and the 16 shelves.
  await store.locator('[data-action="scan-units"]').click();
  await goesTo(page,'They go to Main storage, shelf 1');
  const shelves=dialog.getByRole('combobox',{name:/^Shelf/});
  assert.deepEqual(await shelves.locator('option').allInnerTexts(),['The whole storage',...Array.from({length:16},(_,i)=>`Shelf ${i+1}`)]);
  await escape(page);assert.equal(await focus(page),'scan-units');
  await page.goto(origin+'/?tab=lab&open=rack:Storage-Main');await settled(page);
  await band.getByRole('button',{name:'Scan units in',exact:true}).click();await goesTo(page,'They go to Main storage, shelf 1');
  await shelves.selectOption('The whole storage');await goesTo(page,'They go to Main storage');
  await escape(page);

  // A free floor: OPT34 stands on a storage shelf for a while.
  const kept={overrides:await read('/api/rack-overrides'),slots:await read('/api/rack-slots')},back=(d,key,was)=>{if(was===undefined)delete d[key];else d[key]=was;};
  cleanups.push(async()=>{await change('/api/rack-overrides',d=>back(d,'opt34',kept.overrides.opt34));await change('/api/rack-slots',d=>back(d,'Storage shelf',kept.slots['Storage shelf']));});
  await change('/api/rack-slots',d=>{d['Storage shelf']={...(d['Storage shelf']||{}),opt34:5};});
  await change('/api/rack-overrides',d=>{d.opt34='Storage shelf';});
  await page.goto(origin+'/?tab=lab');await settled(page);
  const free=page.locator('[data-floor="Rack-03.4"].is-free');await free.waitFor();await choose(page,'Rack-03.4');
  await band.getByRole('button',{name:'More',exact:true}).click();await page.getByRole('menuitem',{name:'Scan a unit here',exact:true}).click();
  await goesTo(page,'They go to Rack-03, floor 4');
  const E=SN('E');await scan(page,E);await save(page);await done(page);
  assert.deepEqual((await facts(E)).slice(4),['Rack-03',4]);await free.filter({hasText:E}).waitFor();

  // "+" on the map: on every floor and shelf, with a unit there or without one.
  const without=await page.locator('.map-floor, .map-shelf').evaluateAll(els=>els.filter(e=>!(e.querySelector('.map-add')||e.nextElementSibling?.querySelector('.map-add'))).map(e=>e.dataset.floor));
  assert.deepEqual(without,[]);
  await page.locator('[data-floor="Rack-04.1"]').hover();await plusOn('Rack-04.1').click();
  await dialog.waitFor();assert.match(await dialog.locator('.dlg-sub').innerText(),/^They go to Rack-04, floor 1/);await inField(page);
  // A unit without a barcode is typed; the form knows the place, and the way back to the scan.
  const form=page.locator('[data-dialog="add-unit"]');
  await dialog.locator('[data-action="add-by-hand"]').click();await form.waitFor();assert.equal(await dialog.count(),0);
  assert.equal(await form.locator('[data-action="confirm-add-unit"]').innerText(),'Add to Rack-04, floor 1');
  await form.getByRole('button',{name:'Scan it instead',exact:true}).click();await goesTo(page,await dialog.locator('.dlg-sub').innerText());
  await scan(page,SN('N'));assert.equal(await dialog.locator('[data-action="add-by-hand"]').count(),0,'not while something is scanned');
  await takeOff(page,SN('N'));await escape(page);assert.equal(await form.count(),0);
  // On a floor with a unit it stands at the end of the unit's name, which gives way to it: nothing is under it.
  const name=page.locator('[data-floor="Rack-03.4"] .map-unit > .map-ln > :first-child');
  await page.locator('[data-floor="Rack-03.4"]').hover();
  const [plusAt,nameAt]=[await plusOn('Rack-03.4').boundingBox(),await name.boundingBox()];
  assert.ok(await seen(plusOn('Rack-03.4'))&&plusAt.width>=24&&plusAt.height>=24&&nameAt.x+nameAt.width<=plusAt.x+6,`the name ends at ${nameAt.x+nameAt.width}, "+" starts at ${plusAt.x}`);
  await plusOn('Rack-03.4').click();await goesTo(page,'They go to Rack-03, floor 4');
  // Back closes it as well, and what was saved is still said, with its Undo.
  const B2=SN('B2'),told=said(page,`Added ${PRODUCT} to Rack-03, floor 4.`);
  await scan(page,`(21)${B2}(240)MQM8790-HS2F`);await save(page);assert.equal(await told.count(),0,'not over the list');
  await page.goBack();await dialog.waitFor({state:'detached'});
  await told.getByRole('button',{name:'Undo'}).click();await said(page,'The scan was undone.').first().waitFor();
  assert.equal((await withCode(B2)).length,0);

  // The server window says at once what was saved, and that Undo reaches the list under it.
  await page.goto(origin+'/?tab=lab&srv=opt22&sec=full');
  const server=windowOf(page,'server'),W=SN('W');
  await server.locator('[data-action="scan-unit"]').click();await goesTo(page,'They go to Rack-02, floor 2, where OPT22 is');
  await scan(page,W);await save(page);
  const onFloor=server.locator('li[data-unit-id]').filter({hasText:W});await onFloor.waitFor();
  await said(page,'Added Switch to Rack-02, floor 2.').getByRole('button',{name:'Undo'}).click();
  await rowOf(page,W).getByText('Taken out again',{exact:true}).waitFor();await onFloor.waitFor({state:'detached'});await inField(page);
  await escape(page);assert.deepEqual([await server.count(),await focus(page)],[1,'scan-unit'],'Escape closes the dialog only');

  // The rack window: a choice of floors, by a click or by the floor's own label; each floor's menu has its own floor.
  await page.goto(origin+'/?tab=lab&open=rack:Rack-02&sec=full');
  const rack=windowOf(page,'rack'),N=SN('N');
  await rack.locator('[data-action="scan-units"]').click();await dialog.waitFor();
  assert.deepEqual(await dialog.getByRole('group',{name:'Floor'}).getByRole('button').allInnerTexts(),['Whole rack','Floor 1','Floor 2','Floor 3','Floor 4']);
  await dialog.getByRole('button',{name:'Floor 1',exact:true}).click();await goesTo(page,'They go to Rack-02, floor 1');
  await scan(page,'LOC:Rack-02:3:');await dialog.getByText('Now scanning into Rack-02, floor 3.',{exact:true}).waitFor();await goesTo(page,'They go to Rack-02, floor 3');
  await scan(page,`SN: ${N}`);await save(page);await done(page);
  assert.deepEqual((await facts(N)).slice(4),['Rack-02',3]);assert.equal(await focus(page),'scan-units');
  await rack.getByRole('button',{name:'More for floor 4',exact:true}).click();await page.getByRole('menuitem',{name:'Scan units in',exact:true}).click();
  await goesTo(page,'They go to Rack-02, floor 4');await escape(page);

  // A unit's window: more units into its place.
  await page.goto(origin+`/?tab=lab&open=unit:${(await unitOf(N)).id}`);
  await windowOf(page,'unit').getByRole('button',{name:'More for Switch',exact:true}).click();await page.getByRole('menuitem',{name:'Scan more units into Rack-02, floor 3',exact:true}).click();
  await goesTo(page,'They go to Rack-02, floor 3');await escape(page);

  // Equipment, Add, Unit: the place is chosen first.
  await page.goto(origin+'/?tab=inventory');
  await page.getByRole('button',{name:'Add',exact:true}).click();await page.getByRole('menuitem',{name:'Unit',exact:true}).click();
  const instead=form.getByRole('button',{name:'Scan it instead',exact:true});await instead.waitFor();
  assert.deepEqual([await instead.isDisabled(),await instead.getAttribute('title')],[true,'Choose the place first']);
  await form.getByRole('button',{name:/^Rack-06, floor 3,/}).click();await instead.click();
  await goesTo(page,'They go to Rack-06, floor 3');await escape(page);
  passed.push('SCAN-6 a free floor, a storage, "+", the server, rack and unit windows and the Equipment page each scan into their own place; a floor is chosen by a click or by its label');
  await dropOurs(i=>[F,G].includes(i.serial_number));

  // ── SCAN-10 the unit window shows and edits the four details ──
  const own=windowOf(page,'unit'),saveUnit=own.locator('[data-action="save-unit"]'),row=name=>own.locator('[data-field]').filter({has:page.getByRole('heading',{name,exact:true})});
  const DETAILS=['Serial number','Part number','Model','MAC address'],box=name=>own.getByRole('textbox',{name,exact:true}),each=async of=>Promise.all(DETAILS.map(of));
  const shown=()=>each(async name=>(await row(name).innerText()).split(/\n+/).slice(1).join(' '));
  await page.goto(origin+`/?tab=lab&srv=${SERVER.toLowerCase()}`);await settled(page);
  await band.getByText('QM8790',{exact:true}).waitFor();await band.getByRole('button',{name:'Open',exact:true}).click();await own.waitFor();      // from the floor's band
  assert.deepEqual(await shown(),[F,'MQM8790-HS2F','QM8790',MAC1]);
  await own.locator('[data-action="edit-unit"]').click();
  assert.deepEqual(await each(name=>box(name).inputValue()),[F,'MQM8790-HS2F','QM8790',MAC1]);
  // What another unit has is refused at its field, with the unit and its place, and is not sent again.
  // However it is written: a MAC address with dashes, a serial number in small letters.
  for(const [field,value,reason] of [['MAC address',MAC3.toLowerCase().replace(/:/g,'-'),`${known.name} in Rack-03, floor 1, R has this MAC address.`],['Serial number',G.toLowerCase(),`${known.name} in Rack-03, floor 1, R has this serial number.`]]){
   const was=await box(field).inputValue();
   await box(field).fill(value);
   const [refused]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/rack-items')&&r.request().method()==='PUT'),saveUnit.click()]);
   assert.equal(refused.status(),409);
   await row(field).getByRole('alert').filter({hasText:reason}).waitFor();
   assert.deepEqual([await own.getByRole('alert').count(),await box(field).getAttribute('aria-invalid')],[1,'true'],'at its field and nowhere else');
   const sent=writes.length;await saveUnit.click();await page.waitForTimeout(200);
   assert.deepEqual([writes.length,await focus(page)],[sent,field],'the same value is not sent again');
   await box(field).fill(was);assert.equal(await own.getByRole('alert').count(),0);
  }
  await box('MAC address').fill('12:34');
  await own.getByRole('alert').filter({hasText:'MAC address must be six pairs of hex digits'}).waitFor();
  const sent=writes.length;await saveUnit.click();await page.waitForTimeout(200);assert.equal(writes.length,sent,'a wrong MAC address is not sent');
  const MAC4=MAC('0E');
  await box('MAC address').fill(MAC4.toLowerCase().replace(/:/g,'-'));await box('Part number').fill('MQM8790-HS2R');await box('Model').fill('');
  await saveUnit.click();await said(page,'Saved QM8790.').waitFor();
  unit=await unitOf(F);assert.deepEqual([unit.serial_number,unit.part_number,'model' in unit,unit.mac],[F,'MQM8790-HS2R',false,MAC4]);
  assert.deepEqual(await shown(),[F,'MQM8790-HS2R','Not recorded',MAC4]);
  passed.push('SCAN-10 the unit window shows and edits S/N, P/N, model and MAC: another unit\'s value is refused at its field, a wrong MAC is not sent, a right one is cleaned, an empty model is removed');

  // ── SCAN-14 a serial number typed for a unit that nothing names ──
  const codes=[['PGEN','Unit','','switch','Switch'],['PSRV','Unit','DGX H100','other','Unit'],['PUPS',`UPS box ${run}`,'','other',`UPS box ${run}`],['POPN','Unit','','other','Unit']];
  const kind=own.getByRole('combobox',{name:'Type',exact:true});
  await put(RACK,...codes.map(([code,name])=>({id:`ci-${code}${run}`,name,type:'other',barcode:`${code}${run}`,u:FLOOR,shelf_position:''})));
  for(const [code,,model,want,name] of codes){
   const serial=code==='POPN'?`900-9X766-003N-SQ${run}`:`SN${code}${run}`;      // the last one is the part number of a board
   await page.goto(origin+`/?tab=lab&open=unit:ci-${code}${run}`);await own.locator('[data-action="edit-unit"]').click();
   assert.equal(await kind.inputValue(),'other');
   if(model)await box('Model').fill(model);
   await box('Serial number').fill(serial);
   assert.equal(await kind.inputValue(),want,`${code}: the type once the serial number is typed`);
   assert.equal(await own.getByText('It becomes a switch').count(),want==='switch'?1:0);
   await saveUnit.click();await said(page,`Saved ${name}.`).waitFor();
   unit=await unitOf(serial);assert.deepEqual([unit.type,unit.name],[want,name],code);
  }
  passed.push('SCAN-14 a serial number typed for a unit called "Unit" makes it a switch, and says so; a DGX model, a UPS or the part number of a board does not');

  // ── SCAN-7 the camera ──
  const cam=await operator.open(`/?tab=lab&srv=${SERVER.toLowerCase()}`,p=>p.addInitScript(()=>{
   window.BarcodeDetector=class{static async getSupportedFormats(){return['code_128','qr_code'];}async detect(){const v=window.__code;return v?[{rawValue:v,format:'code_128'}]:[];}};
   // __hold: the camera opens only when the check calls __open() (somebody takes long to allow it).
   window.__streams=[];
   const open=()=>{const c=document.createElement('canvas');c.width=64;c.height=48;c.getContext('2d').fillRect(0,0,64,48);const s=c.captureStream(5);window.__streams.push(s);return s;};
   navigator.mediaDevices.getUserMedia=()=>window.__hold?new Promise(done=>{window.__open=()=>done(open());}):Promise.resolve(open());
  }));
  await settled(cam);
  const camDialog=dialogOf(cam),K=SN('K'),useCamera=camDialog.getByRole('button',{name:'Use the camera',exact:true});
  await bandOf(cam).locator('[data-action="scan-unit"]').click();await useCamera.click();await camDialog.locator('video').waitFor();
  await inField(cam);                                             // the hand scanner works beside the camera
  // The code stays in view, also while it is saved. After 3 s it would count again: the page's clock stands still, so a slow computer changes nothing.
  await cam.evaluate(code=>{const now=Date.now();Date.now=()=>now;window.__code=code;},K);await rowOf(cam,K).waitFor();await looked(cam);
  assert.deepEqual(await listOf(cam),[['new','Switch',K,`New, goes to ${PLACE}`]]);
  await save(cam);await cam.waitForTimeout(700);
  assert.deepEqual(await listOf(cam),[['saved','Switch',K,`Added to ${PLACE}`]],'a code held in view is read once');await unitOf(K);
  await cam.keyboard.press('Escape');await camDialog.locator('video').waitFor({state:'detached'});
  assert.equal(await camDialog.count(),1,'the first Escape stops the camera');await inField(cam);
  await escape(cam);
  assert.ok(await cam.evaluate(()=>window.__streams.length===1&&window.__streams[0].getTracks().every(t=>t.readyState==='ended')),'the camera is off');
  // Closed while the browser still opens the camera: it is turned off as soon as it opens.
  await cam.evaluate(()=>{window.__hold=true;});
  await bandOf(cam).locator('[data-action="scan-unit"]').click();await useCamera.click();await cam.waitForFunction(()=>!!window.__open);
  await camDialog.getByRole('button',{name:'Close',exact:true}).click();await camDialog.waitFor({state:'detached'});
  await cam.evaluate(()=>window.__open());
  await cam.waitForFunction(()=>window.__streams.length===2&&window.__streams[1].getTracks().every(t=>t.readyState==='ended'));
  assert.equal(await cam.locator('video').count(),0);await cam.close();
  passed.push('SCAN-7 the camera (stubbed): one row and one unit for a code held in view; Escape stops the camera, then closes; a camera that opens too late is turned off');

  // ── SCAN-17 a phone, typed by hand ──
  const phone=await session('operator',{viewport:{width:390,height:844},isMobile:true,hasTouch:true}),small=await phone.open(`/?tab=lab&srv=${SERVER.toLowerCase()}`);await settled(small);
  const sheet=dialogOf(small),field=sheet.getByRole('textbox',{name:'Barcode',exact:true}),Y=SN('Y');
  await bandOf(small).locator('[data-action="scan-unit"]').tap();await inField(small);
  assert.equal(await field.getAttribute('inputmode'),'none','a hand scanner needs no keyboard on the screen');
  await field.tap();assert.equal(await field.getAttribute('inputmode'),'text');
  await small.keyboard.type(Y);await sheet.getByRole('button',{name:'Add',exact:true}).tap();await looked(small);
  assert.deepEqual(await listOf(small),[['new','Switch',Y,`New, goes to ${PLACE}`]]);await inField(small);
  assert.deepEqual([await sheet.getByRole('button',{name:'Add',exact:true}).count(),await field.inputValue()],[0,'']);
  const fits=()=>small.evaluate(()=>{const d=document.querySelector('[data-dialog="scan-unit"]');return document.documentElement.scrollWidth<=innerWidth&&[...d.querySelectorAll('button, input')].every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth;});});
  assert.equal(await fits(),true,'nothing is wider than the phone');
  await sheet.getByRole('button',{name:'Save 1 unit',exact:true}).tap();await sheet.getByText('Everything is saved',{exact:true}).waitFor();await unitOf(Y);
  assert.equal(await fits(),true);
  await rowOf(small,Y).getByRole('button',{name:'Undo'}).tap();await rowOf(small,Y).getByText('Taken out again',{exact:true}).waitFor();
  assert.equal((await withCode(Y)).length,0);await phone.c.close();
  passed.push('SCAN-17 a 390 px phone: the screen keyboard comes when the field is tapped, a typed code goes in with Add, Save and Undo work, nothing is wider than the screen');

  // ── SCAN-8 a Viewer ──
  await put('Rack-01',{id:`ci-nic-${run}`,name:'ConnectX-7 NIC',type:'other',serial_number:SN('V'),part_number:'MCX75310AAS-NEAT',u:3,shelf_position:''});
  const viewer=await session('viewer'),look=await viewer.open('/?tab=lab');await settled(look);
  const adds=look.locator('[data-action="scan-unit"], [data-action="scan-units"], [data-action="add-unit"], .map-add').or(look.getByRole('button',{name:/\b(scan|add)\b/i})),items=look.getByRole('menuitem');
  const menu=async()=>{await items.first().waitFor();const names=(await items.allInnerTexts()).join('\n');await look.keyboard.press('Escape');await items.first().waitFor({state:'detached'});return names;};
  for(const key of [HERE,'Rack-03.4','Storage-Main.7']){
   await choose(look,key);await bandOf(look).getByText('Read only',{exact:true}).waitFor();
   assert.equal(await adds.count(),0,`${key}: no way to scan or add`);
   await bandOf(look).locator('.d-more').click();assert.doesNotMatch(await menu(),/\b(scan|add)\b/i);
  }
  await look.goto(origin+'/?tab=lab&open=rack:Storage-Main');await bandOf(look).getByText('Read only',{exact:true}).waitFor();assert.equal(await adds.count(),0);
  for(const [address,kind] of [['srv=opt22&sec=full','server'],['open=rack:Rack-02&sec=full','rack']]){
   await look.goto(origin+`/?tab=lab&${address}`);await windowOf(look,kind).getByText('Read only. Changes need the Operator role.',{exact:true}).waitFor();
   assert.equal(await windowOf(look,kind).locator('[data-action^="scan-unit"], [data-action="add-unit"]').or(windowOf(look,kind).getByRole('button',{name:/\b(scan|add)\b/i})).count(),0);
  }
  await windowOf(look,'rack').getByRole('button',{name:'More for floor 4',exact:true}).click();assert.doesNotMatch(await menu(),/\b(scan|add)\b/i);
  await look.goto(origin+'/?tab=inventory');await look.getByText('OPT11',{exact:true}).first().waitFor();assert.equal(await look.getByRole('button',{name:'Add',exact:true}).count(),0);
  const reads=windowOf(look,'unit');
  for(const [id,name,texts] of [[(await unitOf(F)).id,'QM8790',[F,'MQM8790-HS2R',MAC4]],[`ci-nic-${run}`,'ConnectX-7 NIC',[SN('V'),'MCX75310AAS-NEAT']]]){
   await look.goto(origin+`/?tab=lab&open=unit:${id}`);await reads.getByRole('heading',{name,exact:true}).waitFor();
   const text=await reads.innerText();for(const part of [...texts,'Serial number','Part number'])assert.ok(text.includes(part),`${name} shows ${part}`);
   assert.deepEqual([await reads.getByRole('textbox').count(),await reads.locator('[data-action="edit-unit"], button[data-edit]').count()],[0,0],'nothing to change it with');
   await reads.getByRole('button',{name:`More for ${name}`,exact:true}).click();assert.doesNotMatch(await menu(),/\b(scan|add)\b/i);
  }
  await viewer.c.close();
  passed.push('SCAN-8 a Viewer finds no way to scan or add on the map, in the band, the menus, the windows or Equipment, and reads S/N, P/N and MAC in the unit window');

  // Nothing but these: a unit registered, moved or given its details, and the equipment list itself (Undo, the unit window).
  assert.deepEqual(writes.filter(w=>!/^(POST|PUT|PATCH) \/api\/(inventory|inventory\/[^/]+\/(location|details)|rack-items)$/.test(w)),[]);
  assert.deepEqual(page.asked,[],'the browser itself never said or asked anything else');
  for(const undoIt of cleanups.splice(0).reverse())await undoIt();
  assert.deepEqual(await all(),start,'the equipment list is what it was');
  assert.deepEqual(errors,[],'no script errors');
 }catch(e){
  console.error(e);process.exitCode=1;
 }finally{
  for(const undoIt of cleanups.splice(0).reverse())await undoIt().catch(e=>{console.error('cleanup:',e.message);process.exitCode=1;});
  await browser.close();
  passed.forEach(p=>console.log('PASS',p));
  console.log(process.exitCode?'FAILED':`OK ${passed.length} checks`);
 }
})();
