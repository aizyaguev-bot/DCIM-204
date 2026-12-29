// Whose is a unit? The lab owner's rule of 2026-11-10: a product on a floor belongs to whoever is registered on the server
// there; its own saved owner counts only where no server stands (frontend/src/unitOwner.js). Checked on the Lab page and
// in the unit's window, on the isolated fixture (tests/browser/preview-server.py with DCIM_TEST_ACCOUNTS=1).
// UO-1 a unit on a server's floor shows that server's owner, never its own saved one: its slot on the map, the band, its
//      window ("The owner of <server>, the server on this floor. It is changed there." with nothing to change it), a
//      Viewer's, and on a phone the window of the rack and of the unit;
// UO-2 the search by the server's owner finds the floor of the unit, by its own old owner nothing; a unit in the storage
//      is found by its own;
// UO-3 the server's owner changed in another session reaches the map without a page reload;
// UO-4 the unit's window: a change made in another session reaches it and what is typed stays; its link to the server asks
//      before it discards that; the owner changed at the server is the unit's at once, and the way back is its window;
// UO-5 moved to another server's floor it has that server's owner; moved to no floor of the rack its own saved owner is
//      back and can be changed (nothing was migrated);
// UO-6 a unit in the storage keeps its own owner, changed in its window; a Viewer only reads it;
// UO-7 the same by the address of the window (open=unit:<id>).
// Every change it makes (owners, two units) is undone and checked. Only fixture data; no hardware.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const origin=process.env.DCIM_PREVIEW_URL||'http://127.0.0.1:8770';
const PASSWORD='test-password-123';
const RACK='Rack-04', SHELF='Storage shelf.5';
const TRAY='ci-unit-owner-tray', TRAY_NAME='Owner QA tray', BOX='ci-unit-owner-box', BOX_NAME='Owner QA box';
const S1='OPT41', S1_ID='opt41', S2='OPT44', S2_ID='opt44';
const A='Ariel Vinograd', B='Eden Levi', C='Liran Cohen', D='Adam Cohen', OWN='Roy Mendelson', BOX_OWN='Yaniv Shnur', BOX_NEW='Limor Romano';
const KEYS=[S1_ID,S2_ID,`item:${TRAY}`,`item:${BOX}`];
// What the window says under a server's owner, and for an Operator also where it is changed.
const FROM=server=>`The owner of ${server}, the server on this floor.`, THERE=' It is changed there.';
const only=text=>new RegExp(`^${text}$`);
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'msedge'});
 const errors=[],passed=[],cleanups=[];
 async function session(username){
  const c=await browser.newContext({viewport:{width:1440,height:1000}});
  // What's new opens over the page in a fresh profile; it is not under test here.
  await c.addInitScript(()=>{try{localStorage.setItem('dcim.seenVersion','LOCAL PREVIEW - TEST DATA');}catch{}});
  await c.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  const login=await c.request.post(origin+'/api/auth/login',{data:{username,password:PASSWORD}});
  assert.equal(login.status(),200,`${username} login`);
  return {c,csrf:(await login.json()).csrf_token};
 }
 const headers=(api,etag)=>({...(etag?{'If-Match':etag}:{}),'X-DCIM-CSRF':api.csrf});
 let admin,operator,viewer;
 async function items(){const r=await admin.c.request.get(origin+'/api/rack-items');return{data:await r.json(),etag:r.headers()['etag']};}
 async function putItems(mutate){const {data,etag}=await items();mutate(data);const r=await admin.c.request.put(origin+'/api/rack-items',{data,headers:headers(admin,etag)});assert.equal(r.status(),200,await r.text());}
 const find=(data,id)=>{for(const [rack,list] of Object.entries(data))for(const item of list)if(item.id===id)return{rack,item};return null;};
 const owners=async()=>(await admin.c.request.get(origin+'/api/opt-owners')).json();
 // Made by the operator, so it is another session's change for the admin's page.
 async function setOwner(key,id){const r=await operator.c.request.put(origin+`/api/opt-owners/${key}`,{data:{engineer_id:id},headers:headers(operator)});assert.equal(r.status(),200,await r.text());}
 async function newPage(api,viewport){
  const p=await api.c.newPage();if(viewport)await p.setViewportSize(viewport);
  p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>{errors.push('native dialog: '+d.message());d.dismiss().catch(()=>{});});
  return p;
 }
 try{
  admin=await session('admin');operator=await session('operator');viewer=await session('viewer');
  assert.equal((await(await admin.c.request.get(origin+'/api/version')).json()).version,'LOCAL PREVIEW - TEST DATA');
  const people=await(await admin.c.request.get(origin+'/api/engineers')).json();
  const engineer=name=>{const e=people.find(p=>p.name===name&&p.active);assert.ok(e,`${name} is an active engineer`);return e.id;};
  const saved0=await owners();
  for(const key of KEYS)assert.equal(saved0[key],undefined,`${key} has no owner in the fixture`);
  cleanups.push(async()=>{for(const key of KEYS)await setOwner(key,null);});
  // The test units leave through the one delete path (POST /api/lab/delete, Operator): a save of the whole list that
  // leaves a unit out is refused.
  cleanups.push(async()=>{const {data}=await items();const targets=[TRAY,BOX].filter(id=>find(data,id)).map(id=>({kind:'unit',id}));
   if(!targets.length)return;
   const plan=await(await operator.c.request.post(origin+'/api/lab/delete',{data:{targets,dry_run:true},headers:headers(operator)})).json();
   assert.deepEqual(plan.blockers,[],'nothing blocks deleting the test units');
   const r=await operator.c.request.post(origin+'/api/lab/delete',{data:{targets,plan_revision:plan.plan_revision},headers:headers(operator)});
   assert.equal(r.status(),200,await r.text());});
  assert.equal(find((await items()).data,TRAY)||find((await items()).data,BOX),null,'start the fixture fresh (the test units are there)');

  // ── the page ──
  const page=await newPage(admin);
  const settled=p=>p.waitForFunction(()=>document.querySelector('.lab [data-floor]')&&!document.querySelector('[title="The units are not read yet"]'),null,{timeout:20000});
  const at=(p,key)=>p.locator(`[data-floor="${key}"]`);                  // "Rack-04.1", "Storage shelf.5"
  const band=p=>p.locator('.dock');
  // The owner in the tooltip of a floor's slot, or of a shelf: the name of the unit, then a line for each thing that is known.
  const lineOf=(p,key)=>at(p,key).evaluate(e=>(e.matches('.map-shelf')?e:e.querySelector('.map-unit')).title.split('\n').slice(1).filter(l=>l.startsWith('Owner ')).join());
  const waitLine=(p,key,name,timeout=3000)=>p.waitForFunction(([key,line])=>{const e=document.querySelector(`[data-floor="${key}"]`);
   return (e?.matches('.map-shelf')?e:e?.querySelector('.map-unit'))?.title.split('\n').includes(line);},[key,`Owner ${name}`],{timeout});
  const windowOf=p=>p.locator('[data-window="unit"]');
  const nameOf=w=>w.locator('.lab-window-name');
  // Opened from the band of its floor or shelf.
  async function openUnit(p,key,name){
   const floor=at(p,key);await (await floor.locator('.map-srv').count()?floor.locator('.map-srv'):floor).click();
   await band(p).locator('[data-action="open-unit"]').click();
   await nameOf(windowOf(p)).filter({hasText:only(name)}).waitFor();
  }
  const closeUnit=async p=>{await p.keyboard.press('Escape');await windowOf(p).waitFor({state:'detached'});};
  // The window shows the server's owner, says whose it is, and has nothing to change it with.
  const derived=w=>w.locator('[data-unit-owner="derived"]'), own=w=>w.locator('[data-unit-owner="own"]');
  async function readsServer(w,owner,server,{operate=true,timeout}={}){
   await derived(w).locator('[data-owner-value]',{hasText:only(owner)}).waitFor(timeout?{timeout}:undefined);
   assert.equal(await derived(w).getByRole('heading').innerText(),'Owner');
   assert.equal(await derived(w).locator('p').innerText(),FROM(server)+(operate?THERE:''),operate?'':'a Viewer is not told to change it');
   assert.equal(await own(w).count()+await w.locator('[data-action="owner"]').count(),0,'nothing to change the owner with');
  }
  // Its own owner, in a button that opens the list of the engineers.
  async function readsOwn(w,name,owner,where){
   const button=own(w).getByRole('button',{name:`${owner}. Change the owner of ${name}`,exact:true});
   await button.waitFor();
   assert.equal(await button.isEnabled(),true,'its own owner can be changed');
   await own(w).getByText(`Its own, because no server is on ${where}`,{exact:true}).waitFor();
   assert.equal(await derived(w).count(),0);
   return button;
  }

  // ── setup: the servers' owners, a unit on S1's floor with an own saved owner, a unit in the storage ──
  await page.goto(origin+'/?tab=lab');await settled(page);
  const floorOf=async id=>{const key=await page.locator(`.map-floor[data-key="${id}"]`).getAttribute('data-floor');assert.equal(key.split('.')[0],RACK);return key;};
  const f1=await floorOf(S1_ID),f2=await floorOf(S2_ID),n1=Number(f1.split('.')[1]),n2=Number(f2.split('.')[1]);
  assert.ok(n1>=1&&n2>=1&&n1!==n2,`${S1} and ${S2} are on two floors (${n1}, ${n2})`);
  const [store,shelf]=SHELF.split('.');
  await putItems(d=>{d[RACK]=[...(d[RACK]||[]),{id:TRAY,name:TRAY_NAME,type:'other',part_number:'UO-PN-1',u:n1}];
   d[store]=[...(d[store]||[]),{id:BOX,name:BOX_NAME,type:'other',part_number:'UO-PN-2',u:Number(shelf)}];});
  await setOwner(S1_ID,engineer(A));await setOwner(S2_ID,engineer(B));
  await setOwner(`item:${TRAY}`,engineer(OWN));await setOwner(`item:${BOX}`,engineer(BOX_OWN));
  await page.reload();await settled(page);
  // No page reload from here on (a reload would drop this mark).
  await page.evaluate(()=>{window.__unitOwnerPage=1;});
  const same=async()=>assert.equal(await page.evaluate(()=>window.__unitOwnerPage),1,'no page reload');
  const uw=windowOf(page);

  // ── UO-1 ──
  await waitLine(page,f1,A);
  assert.equal(await lineOf(page,f1),`Owner ${A}`);
  assert.match(await at(page,f1).locator('.map-srv').getAttribute('aria-label'),new RegExp(`^${S1} .*${A}, ${RACK}, floor ${n1}`),'said with the floor');
  await openUnit(page,f1,TRAY_NAME);
  assert.doesNotMatch(await band(page).innerText(),new RegExp(OWN));
  await readsServer(uw,A,S1);
  assert.doesNotMatch(await uw.innerText(),new RegExp(OWN),'its own saved owner is not shown');
  await closeUnit(page);
  const vp=await newPage(viewer),vw=windowOf(vp);
  await vp.goto(origin+'/?tab=lab');await settled(vp);
  await waitLine(vp,f1,A);
  await openUnit(vp,f1,TRAY_NAME);
  await readsServer(vw,A,S1,{operate:false});
  await closeUnit(vp);
  // A phone: the window of the rack names the owner on the floor, a tap on the unit opens its own.
  const phone=await newPage(admin,{width:390,height:844}),pw=windowOf(phone);
  await phone.goto(origin+`/?tab=lab&open=rack:${RACK}&sec=full`);
  const rackWindow=phone.locator('[data-window="rack"]'),floor=rackWindow.locator(`[data-section="floor-${n1}"]`);
  await floor.getByText(A,{exact:true}).waitFor();
  await floor.getByRole('button',{name:TRAY_NAME,exact:true}).waitFor();
  assert.doesNotMatch(await rackWindow.innerText(),new RegExp(OWN));
  await floor.getByRole('button',{name:TRAY_NAME,exact:true}).click();
  await readsServer(pw,A,S1);
  await phone.close();
  passed.push(`UO-1 ${TRAY_NAME} on the floor of ${S1} belongs to ${A} on the map, in the band, in its window ("${FROM(S1)}${THERE}", no menu), in a Viewer's and on a phone; its own saved owner ${OWN} is shown nowhere`);

  // ── UO-2 ──
  const search=page.getByRole('combobox',{name:'Search the lab'});
  const heading=band(page).getByRole('status'),hits=()=>page.locator('[data-map][data-dim] [data-floor].is-hit').evaluateAll(list=>list.map(e=>e.dataset.floor));
  await search.fill(A);
  await heading.filter({hasText:`1 server for “${A}”`}).waitFor();
  assert.deepEqual(await hits(),[f1],'the floor of the server and the unit');
  await search.fill(OWN);
  await heading.filter({hasText:`Nothing found for “${OWN}”`}).waitFor();
  assert.deepEqual(await hits(),[]);
  await search.fill(BOX_OWN);
  await heading.filter({hasText:`1 unit for “${BOX_OWN}”`}).waitFor();
  assert.deepEqual(await hits(),[SHELF]);
  assert.equal(await band(page).getByRole('button',{name:BOX_NAME,exact:true}).count(),1);
  await search.fill('');
  await page.locator('[data-map][data-dim]').waitFor({state:'detached'});
  passed.push(`UO-2 the search "${A}" finds ${S1} and marks its floor with the unit; "${OWN}", the unit's own old owner, finds nothing; "${BOX_OWN}" finds the unit in the storage`);

  // ── UO-3 ──
  const t0=Date.now();
  await setOwner(S1_ID,engineer(C));
  await waitLine(page,f1,C,30000);
  await same();
  passed.push(`UO-3 the owner of ${S1} set to ${C} in another session: the unit shows ${C} after ${Math.round((Date.now()-t0)/1000)} s, without a reload`);

  // ── UO-4 ──
  await openUnit(page,f1,TRAY_NAME);
  await readsServer(uw,C,S1);
  const toServer=derived(uw).getByRole('button',{name:S1,exact:true}),notes=uw.locator('#unit-notes');
  await uw.locator('[data-action="edit-unit"]').click();
  await notes.fill('unsaved note');
  const t1=Date.now();
  await setOwner(S1_ID,engineer(D));
  await readsServer(uw,D,S1,{timeout:30000});
  const live=Math.round((Date.now()-t1)/1000);
  assert.equal(await notes.inputValue(),'unsaved note','what is typed stays');
  await waitLine(page,f1,D);
  // The link asks first. It is reached with the keyboard too.
  const question=page.locator('[data-dialog="confirm"]');
  await toServer.focus();
  assert.equal(await toServer.evaluate(e=>e===document.activeElement),true);
  await page.keyboard.press('Enter');
  await question.waitFor();
  assert.equal(await question.getByRole('heading').innerText(),`Discard your unsaved changes to ${TRAY_NAME} and open ${S1}?`);
  await question.getByRole('button',{name:'Cancel',exact:true}).click();
  await question.waitFor({state:'detached'});
  assert.equal(await notes.inputValue(),'unsaved note','Cancel keeps the window and what is typed');
  await toServer.click();
  await question.waitFor();await page.waitForTimeout(450);                // its button is armed after a moment
  await question.locator('[data-action="confirm"]').click();
  await uw.waitFor({state:'detached'});
  // The server's band, over the same map: its owner is changed there.
  await band(page).getByRole('heading',{name:S1}).waitFor();
  await band(page).locator('[data-action="owner"]').click();
  const t2=Date.now();
  await page.getByRole('menuitem',{name:A,exact:true}).click();
  await waitLine(page,f1,A);
  const ms=Date.now()-t2;
  assert.equal((await owners())[S1_ID],A);
  await page.keyboard.press('Escape');
  await nameOf(uw).filter({hasText:only(TRAY_NAME)}).waitFor();
  await readsServer(uw,A,S1);
  await uw.locator('[data-action="edit-unit"]').click();
  assert.equal(await notes.inputValue(),'','what was discarded is not brought back');
  await uw.locator('[data-action="cancel-unit"]').click();
  await same();
  passed.push(`UO-4 the unit's window: ${S1}'s owner set to ${D} in another session is there after ${live} s and the typed note stays; its link to ${S1} works with the keyboard and asks before it discards the note (Cancel keeps it); ${A} chosen at ${S1} is the unit's owner after ${ms} ms, and Escape leads back to its window`);

  // ── UO-5 ──
  const move=page.locator('[data-dialog="unit-move"]');
  async function moveTo(n,words){
   await uw.locator('[data-action="move-unit"]').click();
   await move.locator(`[data-place="${RACK}.${n}"]`).click();
   const go=move.locator('[data-action="confirm-move"]');
   assert.equal(await go.innerText(),`Move to ${words}`);
   await go.click();await move.waitFor({state:'detached'});
   await page.locator('.lab-toast',{hasText:`Moved ${TRAY_NAME} to ${words}.`}).waitFor();
   assert.equal(find((await items()).data,TRAY).item.u,n);
  }
  await moveTo(n2,`${RACK}, floor ${n2}`);
  await readsServer(uw,B,S2);
  await waitLine(page,f2,B);
  await moveTo(0,`${RACK}, whole rack`);
  await readsOwn(uw,TRAY_NAME,OWN,'its place');
  assert.equal((await owners())[`item:${TRAY}`],OWN,'its saved owner was never changed');
  await closeUnit(page);
  await search.fill(OWN);
  await heading.filter({hasText:`1 unit for “${OWN}”`}).waitFor();
  await search.fill('');
  passed.push(`UO-5 moved to the floor of ${S2} it belongs to ${B}; moved to no floor of ${RACK} its own saved owner ${OWN} is back, can be changed and is found again (it was never changed)`);

  // ── UO-6 ──
  assert.equal(await lineOf(page,SHELF),`Owner ${BOX_OWN}`);
  assert.match(await at(page,SHELF).getAttribute('aria-label'),new RegExp(`, owner ${BOX_OWN}$`));
  await openUnit(page,SHELF,BOX_NAME);
  assert.match(await band(page).innerText(),new RegExp(BOX_OWN),'the band of the shelf');
  await (await readsOwn(uw,BOX_NAME,BOX_OWN,'this shelf')).click();
  await page.getByRole('menuitem',{name:BOX_NEW,exact:true}).click();
  await page.locator('.lab-toast',{hasText:`The owner of ${BOX_NAME} is ${BOX_NEW} now.`}).waitFor();
  assert.equal((await owners())[`item:${BOX}`],BOX_NEW);
  await readsOwn(uw,BOX_NAME,BOX_NEW,'this shelf');
  await waitLine(page,SHELF,BOX_NEW);
  await closeUnit(page);
  await same();
  // The window of the storage names it too (on a rack's floor the server's line does, UO-1).
  await page.goto(origin+'/?tab=lab&open=rack:Storage+shelf&sec=full');
  await page.locator('[data-window="rack"] .dv-things li',{hasText:BOX_NAME}).filter({hasText:BOX_NEW}).waitFor();
  await vp.goto(origin+`/?tab=lab&open=unit:${BOX}`);
  await own(vw).locator('[data-owner-value]',{hasText:only(BOX_NEW)}).waitFor();
  assert.equal(await vw.locator('[data-action="owner"]').count(),0,'a Viewer has nothing to change it with');
  await vp.close();
  passed.push(`UO-6 ${BOX_NAME} on shelf ${shelf} of the storage has its own owner ${BOX_OWN}; ${BOX_NEW} chosen in its window is saved and shown on the shelf; a Viewer only reads it`);

  // ── UO-7 ──
  await putItems(d=>{d[RACK]=d[RACK].map(i=>i.id===TRAY?{...i,u:n1}:i);});
  await page.goto(origin+`/?tab=lab&open=unit:${TRAY}`);
  await readsServer(uw,A,S1);
  await page.evaluate(()=>{window.__unitOwnerPage=1;});
  const t3=Date.now();
  await setOwner(S1_ID,engineer(B));
  await readsServer(uw,B,S1,{timeout:30000});
  const late=Math.round((Date.now()-t3)/1000);
  await moveTo(0,`${RACK}, whole rack`);
  await readsOwn(uw,TRAY_NAME,OWN,'its place');
  await same();
  await closeUnit(page);
  passed.push(`UO-7 open=unit:${TRAY}: on the floor of ${S1} it shows ${A} read-only, a change made in another session after ${late} s, and moved to no floor its own owner ${OWN}`);

  // ── UO-8 two servers on one floor: the first in the rack's saved order gives the units there their owner, everywhere ──
  async function layout(path,mutate){const g=await operator.c.request.get(origin+path),data=await g.json(),was=data[RACK];mutate(data);
   const r=await operator.c.request.put(origin+path,{data,headers:headers(operator,g.headers()['etag'])});assert.equal(r.status(),200,await r.text());return was;}
  for(const [path,value] of [['/api/rack-slots',{[S1_ID]:n1,[S2_ID]:n1}],['/api/rack-positions',[S2_ID,S1_ID]]]){
   const was=await layout(path,d=>{d[RACK]=value;});
   cleanups.push(()=>layout(path,d=>{if(was===undefined)delete d[RACK];else d[RACK]=was;}));}
  await setOwner(S1_ID,engineer(A));
  await putItems(d=>{d[RACK]=d[RACK].map(i=>i.id===TRAY?{...i,u:n1}:i);});
  await page.locator(`[data-floor="${f1}"][data-key="${S2_ID}"]`).waitFor();
  await waitLine(page,f1,B);
  assert.match(await at(page,f1).locator('.map-srv').getAttribute('aria-label'),new RegExp(`^${S2} .*shares the floor with ${S1}`));
  await openUnit(page,f1,TRAY_NAME);
  await readsServer(uw,B,S2);
  await closeUnit(page);
  passed.push(`UO-8 ${S1} and ${S2} on one floor, saved in the order ${S2}, ${S1}: on the map and in its window ${TRAY_NAME} there belongs to ${B}`);

  assert.deepEqual(errors,[],'no page errors');
 }catch(e){
  console.error(e);process.exitCode=1;
 }finally{
  for(const undo of cleanups.reverse()){try{await undo();}catch(e){console.error('cleanup:',e.message);process.exitCode=1;}}
  try{
   const left=await owners();const {data}=await items();
   assert.deepEqual(KEYS.filter(k=>left[k]!==undefined),[],'owners restored');
   assert.equal(find(data,TRAY)||find(data,BOX),null,'units removed');
   passed.push('fixture restored: the four owners cleared, both units removed');
  }catch(e){console.error('restore:',e.message);process.exitCode=1;}
  await browser.close();
  passed.forEach(p=>console.log('PASS',p));
  console.log(process.exitCode?'FAILED':`OK ${passed.length} checks`);
 }
})();
