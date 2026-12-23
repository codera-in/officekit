/* Applications (Storage & Cleanup; approved mock storage-cleanup.html, frame 5). Every app in /Applications and
   ~/Applications with its size and when it was last used. Ticked apps move to the Trash with their leftovers, after an
   in-page confirmation, through a native-authorised plan. Apps that are part of macOS, running, not writable by you or
   that have their own uninstaller can't be ticked. One counted button: the primary in the bottom bar. */
const officekitApps = { scan:null, status:null, report:null, selected:new Set(), orphans:new Set(), expanded:new Set(),
  sort:'size', view:'idle', busy:false, message:'', done:null, pollToken:0 };
const officekitAppsPageId = 'applications-system';
const officekitAppsTitle = 'Applications';
const officekitAppsDescription = 'Every app on this Mac with its size and when you last used it. Removing an app moves it and its leftovers to the Trash.';
// Plan limits (API-CONTRACT.md): 50 apps and 200 leftover groups per removal.
const officekitAppsPlanApps = 50;
const officekitAppsPlanOrphans = 200;
// A check expires on the server after 30 minutes; an older result is checked again on open.
const officekitAppsStaleSeconds = 25 * 60;
const officekitAppsPollMs = 600;
const officekitAppsSorts = Object.freeze([['size','Size'],['used','Last used'],['name','Name']]);

/* ---- Validation (exact keys, bounded values) ---- */
function officekitAppsItemId(value) { return typeof value==='string'&&/^[a-f0-9]{24}$/.test(value); }
function officekitAppsOpaqueId(value) { return typeof value==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(value); }
function officekitAppsSum(items) { return items.reduce((sum,item)=>sum+item.sizeBytes,0); }
function officekitAppsValidateLeftover(item) {
  if(!officekitSysExact(item,['id','path','kind','sizeBytes'])||!officekitAppsItemId(item.id)||!officekitSysText(item.path,4096,1)||!officekitSysText(item.kind,64,1)||!officekitSysNumber(item.sizeBytes))officekitSysInvalid();
  return item;
}
const officekitAppsKeys=['id','name','bundleId','version','path','sizeBytes','appBytes','leftoverBytes','lastUsedAt','source','apple','running','removable','reason','uninstaller','leftovers'];
function officekitAppsValidateApp(app) {
  if(!officekitSysExact(app,officekitAppsKeys)||!officekitAppsItemId(app.id)||!officekitSysText(app.name,1024,1)||!officekitSysText(app.bundleId,255,1)||!(app.version===null||officekitSysText(app.version,256))||!officekitSysText(app.path,4096,1)
    ||!['sizeBytes','appBytes','leftoverBytes'].every(key=>officekitSysNumber(app[key]))||!(app.lastUsedAt===null||officekitSysTime(app.lastUsedAt))||!['app-store','other'].includes(app.source)
    ||!['apple','running','removable','uninstaller'].every(key=>typeof app[key]==='boolean')||!officekitSysText(app.reason,256)||app.removable!==(app.reason==='')||app.apple&&app.removable||app.uninstaller&&app.removable
    ||!Array.isArray(app.leftovers)||app.leftovers.length>64)officekitSysInvalid();
  app.leftovers.forEach(officekitAppsValidateLeftover);
  if(app.leftoverBytes!==officekitAppsSum(app.leftovers)||app.sizeBytes!==app.appBytes+app.leftoverBytes)officekitSysInvalid();
  return app;
}
function officekitAppsValidateOrphan(orphan) {
  if(!officekitSysExact(orphan,['id','bundleId','sizeBytes','items'])||!officekitAppsItemId(orphan.id)||!officekitSysText(orphan.bundleId,255,1)||!officekitSysNumber(orphan.sizeBytes)||!Array.isArray(orphan.items)||orphan.items.length>64)officekitSysInvalid();
  orphan.items.forEach(officekitAppsValidateLeftover);
  if(orphan.sizeBytes!==officekitAppsSum(orphan.items))officekitSysInvalid();
  return orphan;
}
function officekitAppsValidateReport(report) {
  if(!officekitSysExact(report,['apps','orphans','totalBytes','orphanBytes','spotlight'])||!Array.isArray(report.apps)||report.apps.length>2000||!Array.isArray(report.orphans)||report.orphans.length>1000
    ||!officekitSysNumber(report.totalBytes)||!officekitSysNumber(report.orphanBytes)||typeof report.spotlight!=='boolean'||!report.spotlight&&report.orphans.length)officekitSysInvalid();
  report.apps.forEach(officekitAppsValidateApp);report.orphans.forEach(officekitAppsValidateOrphan);
  const ids=[...report.apps.map(app=>app.id),...report.orphans.map(orphan=>orphan.id)];
  if(new Set(ids).size!==ids.length||report.totalBytes!==officekitAppsSum(report.apps)||report.orphanBytes!==officekitAppsSum(report.orphans))officekitSysInvalid();
  return report;
}
function officekitAppsValidateStatus(status) {
  if(!officekitSysExact(status,['id','state','report','error','startedAt','checkedAt'])||!officekitAppsOpaqueId(status.id)||!['queued','running','ready','failed'].includes(status.state)
    ||!(status.error===null||officekitSysText(status.error,300))||!officekitSysTime(status.startedAt)||!(status.checkedAt===null||officekitSysTime(status.checkedAt)))officekitSysInvalid();
  if(status.report!==null)officekitAppsValidateReport(status.report);
  if(status.state==='ready'&&(status.report===null||status.checkedAt===null))officekitSysInvalid();
  return status;
}
function officekitAppsValidatePlan(plan, appIds, orphanIds) {
  if(!officekitSysExact(plan,['id','expiresAt','apps','orphanIds','estimatedBytes'])||!officekitAppsOpaqueId(plan.id)||!officekitSysTime(plan.expiresAt)||plan.expiresAt<=Date.now()/1000
    ||!Array.isArray(plan.apps)||plan.apps.length!==appIds.length||!Array.isArray(plan.orphanIds)||plan.orphanIds.length!==orphanIds.length||!officekitSysNumber(plan.estimatedBytes))officekitSysInvalid();
  const apps=new Set(appIds),orphans=new Set(orphanIds);
  for(const app of plan.apps)if(!officekitSysExact(app,['id','name','sizeBytes'])||!apps.delete(app.id)||!officekitSysText(app.name,1024,1)||!officekitSysNumber(app.sizeBytes))officekitSysInvalid();
  for(const id of plan.orphanIds)if(!orphans.delete(id))officekitSysInvalid();
  return plan;
}
const officekitAppsReasons=['','app-management','admin','locked','open','running','changed','no-check','kept','stopped','failed'];
function officekitAppsValidateOutcome(result, plan) {
  if(!officekitSysExact(result,['id','items','movedBytes'])||result.id!==plan.id||!Array.isArray(result.items)||result.items.length>(plan.apps.length+plan.orphanIds.length)*65||!officekitSysNumber(result.movedBytes))officekitSysInvalid();
  for(const item of result.items)if(!officekitSysExact(item,['id','path','status','sizeBytes','message','reason'])||!officekitAppsItemId(item.id)||!officekitSysText(item.path,4096)||!['moved','skipped','failed'].includes(item.status)||!officekitSysNumber(item.sizeBytes)||!officekitSysText(item.message,300)||!officekitAppsReasons.includes(item.reason)||(item.status==='moved')!==(item.reason===''))officekitSysInvalid();
  const ids=result.items.map(item=>item.id);
  if(new Set(ids).size!==ids.length||plan.apps.some(app=>!ids.includes(app.id))||result.movedBytes!==officekitAppsSum(result.items))officekitSysInvalid();
  return result;
}

/* ---- Rules (pure) ---- */
// An app is ticked only when the engine says it can be moved: not Apple's, not running, writable, no own uninstaller.
function officekitAppsSelectable(app) { return !!app&&app.removable&&!app.apple&&!app.uninstaller; }
function officekitAppsSorted(apps, sort) {
  const list=apps.slice();
  if(sort==='name')return list.sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base'}));
  // Last used: the longest unused first; apps Spotlight has no date for come first.
  if(sort==='used')return list.sort((a,b)=>(a.lastUsedAt??-1)-(b.lastUsedAt??-1)||a.name.localeCompare(b.name));
  return list.sort((a,b)=>b.sizeBytes-a.sizeBytes||a.name.localeCompare(b.name));
}
function officekitAppsSelection(state=officekitApps) {
  const apps=(state.report?.apps||[]).filter(app=>state.selected.has(app.id));
  const orphans=(state.report?.orphans||[]).filter(orphan=>state.orphans.has(orphan.id));
  return {apps,orphans,bytes:officekitAppsSum(apps)+officekitAppsSum(orphans)};
}
function officekitAppsPrimaryLabel(selection) {
  if(selection.apps.length)return `Move ${officekitSysCount(selection.apps.length,'app')} to Trash`;
  if(selection.orphans.length)return 'Move leftovers to Trash';
  return 'Move to Trash';
}
function officekitAppsStatusText(selection) {
  if(!selection.apps.length&&!selection.orphans.length)return 'Nothing selected';
  const parts=[];
  if(selection.apps.length)parts.push(`${officekitSysCount(selection.apps.length,'app')} selected`);
  if(selection.orphans.length)parts.push(`leftovers of ${officekitSysCount(selection.orphans.length,'removed app')}`);
  const text=parts.join(' and ');
  return `${text[0].toUpperCase()}${text.slice(1)} · ${officekitSysBytes(selection.bytes)}`;
}
function officekitAppsNames(names) {
  if(names.length<=1)return names[0]||'';
  if(names.length<=3)return `${names.slice(0,-1).join(', ')} and ${names[names.length-1]}`;
  return `${names.slice(0,3).join(', ')} and ${names.length-3} more apps`;
}
// The confirmation copy (mock frame 5 note): it names each app.
function officekitAppsConfirmCopy(selection) {
  const orphans=selection.orphans.length?`Leftovers of ${officekitSysCount(selection.orphans.length,'removed app')} go too. `:'';
  if(selection.apps.length)return {title:`Move ${officekitAppsNames(selection.apps.map(app=>app.name))} to the Trash?`,text:selection.apps.length===1&&!orphans?'Its settings go too. You can put it back from Restore from Trash.':`Their settings go too. ${orphans}You can put them back from Restore from Trash.`};
  return {title:`Move leftovers of ${officekitSysCount(selection.orphans.length,'removed app')} to the Trash?`,text:'You can put them back from Restore from Trash.'};
}
// The plan body sends opaque IDs only, never a path.
function officekitAppsPlanBody(scanId, selection) {
  return {scanId,appIds:selection.apps.map(app=>app.id),orphanIds:selection.orphans.map(orphan=>orphan.id)};
}
function officekitAppsToggle(app, checked, state=officekitApps) {
  if(!officekitAppsSelectable(app))return false;
  if(checked)state.selected.add(app.id);else state.selected.delete(app.id);return true;
}
// A readable name from a bundle id (mock frame 5): its last part, a trailing version dropped, first letter capital.
function officekitAppsOrphanName(bundleId) {
  const last=bundleId.split('.').filter(Boolean).pop()||bundleId,name=last.replace(/[-_ ]?\d+$/,'')||last;
  return name[0].toUpperCase()+name.slice(1);
}
function officekitAppsKinds(items) { return [...new Set(items.map(item=>item.kind))].join(', '); }
function officekitAppsHome(path) { return path.replace(/^\/Users\/[^/]+/,'~'); }
function officekitAppsInitials(name) { const letters=name.replace(/[^\p{L}\p{N}]/gu,'');return letters?`${letters[0].toUpperCase()}${(letters[1]||'').toLowerCase()}`:'?'; }

/* ---- Opening and checking ---- */
function officekitApplicationsShow(on) {
  if(!on&&!document.getElementById(officekitAppsPageId))return;
  officekitSysPage(officekitAppsPageId);officekitSysShow(officekitAppsPageId,on,officekitAppsTitle,officekitAppsDescription);
}
function officekitApplicationsOpen() {
  officekitApplicationsShow(true);
  if(officekitApps.busy||officekitApps.view==='checking'){officekitAppsRender();return;}
  const checkedAt=officekitApps.status?.checkedAt;
  if(officekitApps.report&&checkedAt&&Date.now()/1000-checkedAt<officekitAppsStaleSeconds){officekitAppsRender();return;}
  void officekitAppsCheck();
}
async function officekitAppsCheck() {
  if(officekitApps.busy)return;
  if(!officekitSysHasNative()){officekitApps.view='message';officekitApps.message='Applications needs the OfficeKit desktop app.';officekitAppsRender();return;}
  officekitApps.busy=true;officekitApps.view='checking';officekitApps.done=null;officekitAppsRender();
  try{
    const status=officekitAppsValidateStatus(await officekitSysNative('application_scan_start'));
    officekitApps.scan=status.id;officekitApps.status=status;
    await officekitAppsPoll(status);
  }catch(error){
    officekitApps.busy=false;officekitApps.view='message';officekitApps.message=officekitSysMessage(error,'The apps could not be checked. Try again.');officekitAppsRender();
  }
}
async function officekitAppsPoll(status) {
  const token=++officekitApps.pollToken;
  while(['queued','running'].includes(status.state)){
    await new Promise(resolve=>setTimeout(resolve,officekitAppsPollMs));
    if(token!==officekitApps.pollToken)return;
    status=officekitAppsValidateStatus(await officekitSysRequest(`/api/application-scans/${encodeURIComponent(officekitApps.scan)}`));
    if(status.id!==officekitApps.scan)officekitSysInvalid();
    officekitApps.status=status;
  }
  officekitApps.busy=false;
  if(status.state==='failed'||!status.report){officekitApps.view='message';officekitApps.message=status.error||'The apps could not be checked. Nothing was changed.';officekitAppsRender();return;}
  officekitApps.report=status.report;officekitApps.selected=new Set();officekitApps.orphans=new Set();officekitApps.expanded=new Set();
  officekitApps.view='results';officekitAppsRender();
}

/* ---- Rendering ---- */
function officekitAppsRender() {
  const page=document.getElementById(officekitAppsPageId);if(!page)return;
  const {meta,body,dock,status}=officekitSysParts(page);
  const primary=officekitAppsPrimary(dock);
  const view=officekitApps.view;
  meta.replaceChildren();
  if(view==='checking'||view==='idle'){
    meta.append(officekitSysNode('span','Checking apps…'));
    body.replaceChildren(officekitSysNode('p','Reading the apps in /Applications and ~/Applications, their sizes and their leftovers. Nothing is changed.','ok-storage-hint'));
    primary.hidden=true;officekitSysStatus(status,'Checking…');return;
  }
  if(view==='message'){
    if(officekitSysHasNative())meta.append(officekitSysLink('Check again',()=>officekitAppsCheck(),'apps-check-again'));
    body.replaceChildren(officekitSysNode('p',officekitApps.message,'ok-storage-hint'));
    primary.hidden=true;officekitSysStatus(status,'Nothing was changed.');return;
  }
  if(view==='done'){officekitAppsDone(meta,body,primary,status);return;}
  officekitAppsMeta(meta);
  body.replaceChildren(...officekitAppsResults());
  officekitAppsFooter(primary,status);
}
function officekitAppsPrimary(dock) {
  let primary=document.getElementById('apps-primary');
  if(!primary){primary=officekitSysNode('button','Move to Trash','btn btn-primary');primary.type='button';primary.id='apps-primary';primary.dataset.officekitAction='true';primary.onclick=()=>officekitAppsConfirm();dock.append(primary);}
  return primary;
}
function officekitAppsMeta(meta) {
  const report=officekitApps.report;
  const text=`${officekitSysCount(report.apps.length,'app')} · ${officekitSysBytes(report.totalBytes)}${report.orphans.length?` · leftovers from removed apps: ${officekitSysBytes(report.orphanBytes)}`:''}`;
  const seg=officekitSysNode('div','','ok-segmented ok-systool-seg');seg.setAttribute('role','group');seg.setAttribute('aria-label','Sort apps');
  for(const [id,label]of officekitAppsSorts){
    const button=officekitSysNode('button',label,'ok-segment');button.type='button';button.id=`apps-sort-${id}`;button.dataset.inlineAction='true';
    button.setAttribute('aria-pressed',String(officekitApps.sort===id));button.onclick=()=>{officekitApps.sort=id;officekitAppsRender();};seg.append(button);
  }
  meta.append(officekitSysNode('span',text));
  if(officekitSysHasNative())meta.append(officekitSysLink('Check again',()=>officekitAppsCheck(),'apps-check-again'));
  meta.append(seg);
}
function officekitAppsResults() {
  const report=officekitApps.report;
  if(!report.apps.length&&!report.orphans.length)return [officekitSysNode('p','No apps were found in /Applications or ~/Applications.','ok-storage-hint')];
  const rows=officekitSysNode('div','','ok-storage-rows');rows.id='apps-rows';
  for(const app of officekitAppsSorted(report.apps,officekitApps.sort))rows.append(...officekitAppsRows(app));
  if(report.orphans.length)rows.append(...officekitAppsOrphanRows(report));
  const nodes=[rows];
  if(!report.spotlight)nodes.push(officekitSysNode('p','Leftovers of removed apps are found with Spotlight, which didn’t answer this time.','ok-storage-hint'));
  return nodes;
}
function officekitAppsCheckbox(id, label, state, onchange) {
  const input=officekitSysNode('input','','ok-storage-check');input.type='checkbox';input.id=id;input.setAttribute('aria-label',label);
  input.checked=!!state.checked;input.indeterminate=!!state.mixed;input.disabled=!!state.disabled||officekitApps.busy;input.onchange=()=>onchange(input.checked);return input;
}
function officekitAppsIcon(text, seed) {
  const icon=officekitSysNode('span',text,'ok-systool-ico');icon.setAttribute('aria-hidden','true');
  icon.style.setProperty?.('--c',`hsl(${officekitSysHue(seed)} 42% 46%)`);return icon;
}
function officekitAppsSub(app) {
  if(app.apple)return 'Part of macOS · can’t be removed';
  const used=app.lastUsedAt===null?'Last use unknown':`Last used ${officekitSysAgo(Date.now()/1000-app.lastUsedAt)}`;
  if(app.uninstaller)return [`${used} · `,officekitSysNode('span','Use its uninstaller','ok-storage-tag is-review')];
  return `${used}${app.source==='app-store'?' · App Store':''}${app.removable?'':` · ${app.reason}`}`;
}
function officekitAppsRows(app) {
  const open=officekitApps.expanded.has(app.id);
  const row=officekitSysNode('div','','ok-storage-row');row.id=`apps-row-${app.id}`;
  row.append(officekitAppsCheckbox(`apps-select-${app.id}`,app.name,{checked:officekitApps.selected.has(app.id),disabled:!officekitAppsSelectable(app)},checked=>{officekitAppsToggle(app,checked);officekitAppsRender();}),
    officekitAppsIcon(officekitAppsInitials(app.name),app.bundleId),officekitSysRowText(app.name,officekitAppsSub(app)),
    officekitSysNode('span',app.apple?'—':officekitSysBytes(app.sizeBytes),'ok-storage-size'));
  if(app.uninstaller&&!app.apple){if(officekitSysHasNative())row.append(officekitSysRowAction('Open uninstaller',()=>officekitAppsUninstaller(app),`apps-uninstaller-${app.id}`));}
  else if(!app.apple)row.append(officekitSysRowAction(open?'Hide':'Review',()=>{if(open)officekitApps.expanded.delete(app.id);else officekitApps.expanded.add(app.id);officekitAppsRender();},`apps-review-${app.id}`));
  if(!open||app.apple)return [row];
  const parts=app.path.split('/'),name=parts.pop();
  const bundle=officekitSysNode('div','','ok-storage-row is-sub');
  bundle.append(officekitSysRowText(name,officekitAppsHome(parts.join('/')||'/')),officekitSysNode('span',officekitSysBytes(app.appBytes),'ok-storage-size'));
  const rows=[row,bundle];
  const leftovers=officekitSysNode('div','','ok-storage-row is-sub');
  if(app.leftovers.length){
    leftovers.append(officekitSysRowText('Leftovers',`${officekitAppsKinds(app.leftovers)} · ${officekitSysCount(app.leftovers.length,'item')}`),officekitSysNode('span',officekitSysBytes(app.leftoverBytes),'ok-storage-size'));
    if(officekitSysHasNative())leftovers.append(officekitSysRowAction('Show in Finder',()=>officekitAppsReveal(app.leftovers[0].id)));
  }else leftovers.append(officekitSysRowText('Leftovers','None found in your Library'),officekitSysNode('span',officekitSysBytes(0),'ok-storage-size'));
  rows.push(leftovers);return rows;
}
function officekitAppsOrphanRows(report) {
  const open=officekitApps.expanded.has('orphans');
  const chosen=report.orphans.filter(orphan=>officekitApps.orphans.has(orphan.id)).length;
  const row=officekitSysNode('div','','ok-storage-row');row.id='apps-row-orphans';
  const names=report.orphans.map(orphan=>officekitAppsOrphanName(orphan.bundleId));
  const listed=names.length>3?`${names.slice(0,3).join(', ')} and ${names.length-3} more`:names.join(', ');
  row.append(officekitAppsCheckbox('apps-select-orphans','Leftovers from removed apps',{checked:chosen===report.orphans.length,mixed:chosen>0&&chosen<report.orphans.length},checked=>{for(const orphan of report.orphans){if(checked)officekitApps.orphans.add(orphan.id);else officekitApps.orphans.delete(orphan.id);}officekitAppsRender();}),
    officekitAppsIcon('?','orphans'),officekitSysRowText('Leftovers from removed apps',`${listed} · app no longer installed`),officekitSysNode('span',officekitSysBytes(report.orphanBytes),'ok-storage-size'),
    officekitSysRowAction(open?'Hide':'Review',()=>{if(open)officekitApps.expanded.delete('orphans');else officekitApps.expanded.add('orphans');officekitAppsRender();},'apps-review-orphans'));
  if(!open)return [row];
  const rows=[row];
  for(const orphan of report.orphans){
    const sub=officekitSysNode('div','','ok-storage-row is-sub');
    sub.append(officekitAppsCheckbox(`apps-orphan-${orphan.id}`,orphan.bundleId,{checked:officekitApps.orphans.has(orphan.id)},checked=>{if(checked)officekitApps.orphans.add(orphan.id);else officekitApps.orphans.delete(orphan.id);officekitAppsRender();}),
      officekitSysRowText(orphan.bundleId,`${officekitAppsKinds(orphan.items)} · ${officekitSysCount(orphan.items.length,'item')}`),officekitSysNode('span',officekitSysBytes(orphan.sizeBytes),'ok-storage-size'));
    if(officekitSysHasNative()&&orphan.items.length)sub.append(officekitSysRowAction('Show in Finder',()=>officekitAppsReveal(orphan.id)));
    rows.push(sub);
  }
  return rows;
}
function officekitAppsFooter(primary, status) {
  const selection=officekitAppsSelection();
  primary.hidden=false;primary.textContent=officekitAppsPrimaryLabel(selection);
  primary.disabled=officekitApps.busy||!officekitSysHasNative()||!selection.apps.length&&!selection.orphans.length;
  if(!officekitApps.busy)officekitSysStatus(status,officekitAppsStatusText(selection));
}

/* ---- Actions ---- */
async function officekitAppsReveal(itemId) {
  const status=document.getElementById(`${officekitAppsPageId}-status`);
  try{await officekitSysNative('application_reveal',{scanId:officekitApps.scan,itemId});}catch(error){officekitSysStatus(status,officekitSysMessage(error,'Finder could not show this item.'),true);}
}
async function officekitAppsUninstaller(app) {
  const status=document.getElementById(`${officekitAppsPageId}-status`);
  try{await officekitSysNative('application_uninstaller_open',{scanId:officekitApps.scan,appId:app.id});officekitSysStatus(status,`${app.name}’s uninstaller is open. Check again when it has finished.`);}
  catch(error){officekitSysStatus(status,officekitSysMessage(error,'The uninstaller could not be opened.'),true);}
}
function officekitAppsConfirm() {
  const selection=officekitAppsSelection(),status=document.getElementById(`${officekitAppsPageId}-status`);
  if(officekitApps.busy||!selection.apps.length&&!selection.orphans.length)return;
  if(selection.apps.length>officekitAppsPlanApps||selection.orphans.length>officekitAppsPlanOrphans){
    officekitSysStatus(status,`Choose at most ${officekitAppsPlanApps} apps and ${officekitAppsPlanOrphans} leftover groups at a time.`,true);return;
  }
  const dialog=officekitSysDialog('apps-confirm','Move to Trash',()=>officekitAppsMove());
  const copy=officekitAppsConfirmCopy(selection);
  document.getElementById('apps-confirm-title').textContent=copy.title;
  document.getElementById('apps-confirm-text').replaceChildren(officekitSysNode('p',copy.text));
  dialog.showModal();
}
/* The engine's own progress while apps move: which one is on, and what became of the others. A failed poll is ignored. */
const officekitAppsProgressMs=300;
let officekitAppsProgress=()=>{};
function officekitAppsWatchMove(planId,work) {
  let stopped=false,timer=null;
  const poll=async()=>{
    if(stopped)return;
    try{const progress=await officekitSysRequest(`/api/application-removal-plans/${encodeURIComponent(planId)}/execution`);
      if(!stopped&&Array.isArray(progress?.items)){Object.assign(work,{phase:progress.phase,currentId:progress.currentId,done:progress.done,total:progress.total,freed:progress.movedBytes});for(const item of progress.items)work.results.set(item.id,item);officekitAppsProgress();
      // Cancel pressed before the engine had started this plan: ask again now that it answers.
      if(work.stopping&&progress.stopRequested===false)officekitAppsAskStop(planId);}
    }catch{/* not started yet, or already finished */}
    if(!stopped)timer=setTimeout(poll,officekitAppsProgressMs);
  };
  timer=setTimeout(poll,officekitAppsProgressMs);
  return()=>{stopped=true;clearTimeout(timer);};
}
function officekitAppsAskStop(planId) { return officekitSysRequest(`/api/application-removal-plans/${encodeURIComponent(planId)}/execution`,{method:'DELETE'}).catch(()=>{}); }
/* Cancel: the item being moved finishes, the rest stay. Nothing already in the Trash is put back or left out of the report. */
async function officekitAppsStopMove() {
  const work=officekitApps.work;if(!officekitApps.busy||!work||work.stopping)return;
  work.stopping=true;officekitAppsRender();
  if(work.planId)await officekitAppsAskStop(work.planId);
}
async function officekitAppsMove() {
  if(officekitApps.busy)return;
  const selection=officekitAppsSelection();if(!selection.apps.length&&!selection.orphans.length)return;
  const status=document.getElementById(`${officekitAppsPageId}-status`);
  const work=officekitApps.work={selection,phase:'checking',currentId:null,done:0,total:0,freed:0,results:new Map(),startedAt:Date.now()};
  officekitApps.busy=true;officekitAppsRender();officekitSysStatus(status,'Moving to Trash…');
  // The quit guard (officekit-workspace.js) asks before ⌘Q while a file operation is busy; a removal is one.
  officekitAppsMarkBusy(true);
  try{
    const body=officekitAppsPlanBody(officekitApps.scan,selection);
    const plan=officekitAppsValidatePlan(await officekitSysRequest('/api/application-removal-plans',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),body.appIds,body.orphanIds);
    if(work.stopping)throw new Error('Stopped. Nothing was moved.');
    work.planId=plan.id;
    const stopWatching=officekitAppsWatchMove(plan.id,work);let applied;
    try{applied=await officekitSysNative('application_removal_apply',{planId:plan.id});}finally{stopWatching();}
    const result=officekitAppsValidateOutcome(applied,plan);
    officekitAppsMarkBusy(false);
    officekitAppsFinish(plan,result,selection);
  }catch(error){
    officekitAppsMarkBusy(false);
    officekitApps.busy=false;officekitAppsRender();officekitSysStatus(status,officekitSysMessage(error,'Nothing was moved. Check again.'),!work.stopping);
  }
}
function officekitAppsMarkBusy(on) { if(typeof officekitDirectFilesState!=='undefined')officekitDirectFilesState.busy=on; }
// The heading of a finished removal: a success only when something moved.
function officekitAppsDoneTitle(done) {
  const moved=done.apps.filter(app=>app.moved).length,size=officekitSysBytes(done.movedBytes);
  if(done.stopped)return {tone:'part',title:done.movedBytes?`Stopped · ${size} moved to the Trash`:'Stopped. Nothing was moved'};
  if(!moved&&!done.orphansMoved&&!done.movedBytes)return {tone:'bad',title:done.apps.length===1?`${done.apps[0].name} was not moved`:'Nothing was moved'};
  if(moved<done.apps.length)return {tone:'part',title:`${moved} of ${officekitSysCount(done.apps.length,'app')} moved to the Trash · ${size}`};
  return {tone:'ok',title:`${size} moved to Trash`};
}
// What helps with an app that stayed: macOS's own switch, or Finder, which asks for the password itself.
function officekitAppsNextStep(reason) { return reason==='app-management'?'settings':['admin','locked','failed'].includes(reason)?'finder':''; }
// Each app's row from its own outcomes: the bytes that really moved, and any leftover that stayed.
function officekitAppsDoneRows(plan, byId, selection) {
  const leftovers=new Map(selection.apps.map(app=>[app.id,app.leftovers]));
  return plan.apps.map(planned=>{
    const outcome=byId.get(planned.id),moved=outcome?.status==='moved';
    const outcomes=[planned.id,...(leftovers.get(planned.id)||[]).map(item=>item.id)].map(id=>byId.get(id)).filter(Boolean);
    const kept=outcomes.filter(item=>item.status!=='moved').length;
    const stopped=outcomes.filter(item=>item.reason==='stopped').length;
    const text=!moved?outcome?.reason==='stopped'?'Kept: not reached before you stopped':outcome?.message||'Not moved':kept&&kept===stopped?`Moved to the Trash; ${officekitSysCount(kept,'leftover')} kept because you stopped`:kept?`Moved to the Trash; ${officekitSysCount(kept,'leftover')} stayed where ${kept===1?'it was':'they were'}`:'Moved to the Trash with its leftovers';
    return {id:planned.id,name:planned.name,reason:outcome?.reason||'',moved,stopped,movedBytes:officekitAppsSum(outcomes.filter(item=>item.status==='moved')),text};
  });
}
// What was moved leaves the list, so the totals and the next selection match the disk.
function officekitAppsFinish(plan, result, selection) {
  const byId=new Map(result.items.map(item=>[item.id,item]));
  const movedApps=new Set(plan.apps.filter(app=>byId.get(app.id)?.status==='moved').map(app=>app.id));
  const movedOrphans=new Set(selection.orphans.filter(orphan=>orphan.items.every(item=>byId.get(item.id)?.status==='moved')).map(orphan=>orphan.id));
  const report=officekitApps.report;
  const apps=report.apps.filter(app=>!movedApps.has(app.id)),orphans=report.orphans.filter(orphan=>!movedOrphans.has(orphan.id));
  officekitApps.report={...report,apps,orphans,totalBytes:officekitAppsSum(apps),orphanBytes:officekitAppsSum(orphans)};
  officekitApps.selected=new Set();officekitApps.orphans=new Set();
  officekitApps.done={plan,byId,apps:officekitAppsDoneRows(plan,byId,selection),movedBytes:result.movedBytes,orphansMoved:movedOrphans.size,orphansStopped:selection.orphans.filter(orphan=>orphan.items.some(item=>byId.get(item.id)?.reason==='stopped')).length,orphanCount:selection.orphans.length,
    // An app that stayed keeps its leftovers: its own row says why, so they are not counted again.
    stopped:result.items.filter(item=>item.reason==='stopped').length,
    skipped:result.items.filter(item=>item.status!=='moved'&&!['kept','stopped'].includes(item.reason)&&!plan.apps.some(app=>app.id===item.id)).length,
    // Moved, but the restore record could not be written (the engine's message says so): Restore from Trash can't put these back.
    unrecorded:result.items.filter(item=>item.status==='moved'&&item.message!=='Moved to Trash.').length};
  officekitApps.busy=false;officekitApps.view='done';officekitAppsRender();
}
function officekitAppsDone(meta, body, primary, status) {
  const done=officekitApps.done;
  if(officekitSysHasNative())meta.append(officekitSysLink('Check again',()=>officekitAppsCheck(),'apps-check-again'));
  const card=officekitSysNode('div','','ok-storage-done');card.id='apps-done';card.setAttribute('role','status');
  const top=officekitSysNode('div','','ok-storage-done-top'),copy=officekitSysNode('div');
  copy.append(officekitSysNode('h2',`${officekitSysBytes(done.movedBytes)} moved to Trash`),officekitSysNode('p','Nothing was deleted, so you can still put any of it back.'));
  top.append(officekitSysNode('span','✓','ok-storage-tick'),copy);card.append(top);
  const rows=officekitSysNode('div','','ok-storage-rows');
  for(const app of done.apps){
    const row=officekitSysNode('div','','ok-storage-row');
    row.append(officekitSysNode('span',app.moved?'✓':'!',app.moved?'ok-storage-ok':'ok-systool-skip'),officekitSysRowText(app.name,app.text),officekitSysNode('span',officekitSysBytes(app.movedBytes),'ok-storage-size'));
    rows.append(row);
  }
  if(done.orphanCount){
    const row=officekitSysNode('div','','ok-storage-row');
    row.append(officekitSysNode('span',done.orphansMoved?'✓':'!',done.orphansMoved?'ok-storage-ok':'ok-systool-skip'),officekitSysRowText('Leftovers from removed apps',`${done.orphansMoved} of ${done.orphanCount} moved to the Trash`));
    rows.append(row);
  }
  const nodes=[card,rows];
  if(done.skipped)nodes.push(officekitSysNode('p',`${officekitSysCount(done.skipped,'item was','items were')} left where they were: they changed, were in use or could not be moved.`,'ok-storage-warning'));
  if(done.unrecorded)nodes.push(officekitSysNode('p',`${officekitSysCount(done.unrecorded,'item has','items have')} no restore record, so Restore from Trash can’t put ${done.unrecorded===1?'it':'them'} back. ${done.unrecorded===1?'It is':'They are'} in the Trash: drag ${done.unrecorded===1?'it':'them'} out in Finder.`,'ok-storage-warning'));
  const restore=officekitSysNode('p','','ok-storage-hint is-center');
  if(typeof officekitOpenDirectFileTool==='function'&&(typeof officekitReleaseAllowsTool!=='function'||officekitReleaseAllowsTool('trash_restore')))restore.append(officekitSysLink('Put items back (Restore from Trash)',()=>officekitOpenDirectFileTool('trash_restore'),'apps-restore'));
  else restore.append(officekitSysNode('span','To put items back, open the Trash in Finder and choose Put Back.'));
  nodes.push(restore);
  body.replaceChildren(...nodes);
  primary.hidden=true;officekitSysStatus(status,`✓ ${officekitSysBytes(done.movedBytes)} moved to Trash`);
}
