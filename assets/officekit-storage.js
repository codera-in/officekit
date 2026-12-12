/* Storage analyser & cleaner (UI/UX item 9).
   The page opens on the last result: a disk bar, how much can be freed safely, safe groups pre-selected and
   "Your files" (old downloads, duplicate files, similar photos) never pre-selected. Groups are reviewed in place,
   one button moves the selection to the Trash, and the done state offers Empty Trash… with a confirmation.
   Scans are native-authorised; cleanup sends opaque IDs only. OfficeKit never deletes anything on its own. */
const officekitStorage = { busy:false, scan:null, status:null, report:null, selected:new Set(), expanded:new Set(), showAll:new Set(),
  keepRule:'oldest', keepFolder:'', keepOverride:new Map(), similarIndex:0, seenSets:new Set(), view:'loading', done:null,
  focusGroup:null, pollToken:0, activity:null, olderThanDays:90, folderName:'' };
const officekitStorageCategories = Object.freeze({ applications:'Applications', documents:'Documents', media:'Photos & media', developer:'Developer data', caches:'Caches', system:'System', other:'Other', unclassified:'Unclassified', available:'Available' });
const officekitStorageGroupIds = Object.freeze(['xcode','app-caches','package-caches','assistant','build','downloads','duplicates','similar']);
const officekitStorageSafeGroups = Object.freeze(['xcode','app-caches','package-caches','assistant','build']);
const officekitStorageYourGroups = Object.freeze(['duplicates','similar','downloads']);
const officekitStorageGroupCopy = Object.freeze({
  xcode:{label:'Xcode build data',color:'developer'}, 'app-caches':{label:'App caches',color:'caches'},
  'package-caches':{label:'Package caches',color:'developer'}, assistant:{label:'AI assistant caches',color:'developer'},
  build:{label:'Project build files',color:'developer'}, downloads:{label:'Old downloads',color:'documents'},
  duplicates:{label:'Duplicate files',color:'documents'}, similar:{label:'Similar photos',color:'media'} });
/* The disk bar's legend: classification estimates folded into the seven names people know. */
const officekitStorageLegend = Object.freeze([['applications','Apps'],['documents','Documents'],['media','Photos & media'],['developer','Developer'],['caches','Caches'],['system','System'],['other','Other']]);
/* A full check is bounded at two minutes (engine max_seconds). */
const officekitStorageTypicalSeconds = 120;
const officekitStoragePlanLimit = 200;

function officekitStorageBytes(value) {
  if (!Number.isSafeInteger(value) || value < 0) return 'Unavailable';
  const units = ['B','KB','MB','GB','TB']; let amount=value, index=0;
  while (amount >= 1000 && index < units.length-1) { amount/=1000; index++; }
  return `${new Intl.NumberFormat(undefined,{maximumFractionDigits:index ? 1 : 0}).format(amount)} ${units[index]}`;
}
function officekitStorageNode(tag, text='', className='') {
  const node=document.createElement(tag); node.textContent=text; if(className)node.className=className; return node;
}
function officekitStorageLink(text, action, id='') {
  const link=officekitStorageNode('button',text,'link ok-text-link ok-storage-link');link.type='button';link.onclick=action;if(id)link.id=id;return link;
}
function officekitStorageCount(count,noun,plural=`${noun}s`) { return `${count.toLocaleString()} ${count===1?noun:plural}`; }
function officekitStorageSum(items) { return items.reduce((sum,item)=>sum+item.sizeBytes,0); }
function officekitStorageAgo(seconds) {
  if(!Number.isFinite(seconds)||seconds<60)return 'just now';
  if(seconds<3600)return `${Math.floor(seconds/60)} min ago`;
  if(seconds<86400)return `${Math.floor(seconds/3600)} h ago`;
  const days=Math.floor(seconds/86400);return `${days} day${days===1?'':'s'} ago`;
}
function officekitStorageAge(seconds) {
  if(seconds<86400)return 'today';const days=Math.floor(seconds/86400);
  if(days<31)return `${days} day${days===1?'':'s'} ago`;const months=Math.floor(days/30.4);
  if(months<12)return `${months} month${months===1?'':'s'} ago`;const years=Math.floor(days/365);return `${years} year${years===1?'':'s'} ago`;
}
function officekitStorageElapsed(seconds) {
  const total=Math.max(0,Math.round(seconds)),minutes=Math.floor(total/60),rest=total%60;
  return minutes?`${minutes} min ${rest} s`:`${rest} s`;
}

/* ---- Response validation: exact shapes, bounded values (unchanged rules, new fields). ---- */
function officekitStorageExact(value,keys) { return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key)); }
function officekitStorageText(value,max=4096) { return typeof value==='string'&&value.length<=max; }
function officekitStorageNumber(value) { return Number.isSafeInteger(value)&&value>=0; }
function officekitStorageId(value) { return typeof value==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(value); }
function officekitStorageInvalid() { throw Error('OfficeKit returned an inconsistent storage response. Check again.'); }
const officekitStorageCandidateKeys=['id','name','path','category','sizeBytes','modifiedAt','createdAt','method','eligible','reason','impact','group','safe','unit','setId','keep','best'];
function officekitStorageValidateCandidate(item) {
  if(!officekitStorageExact(item,officekitStorageCandidateKeys)||!officekitStorageId(item.id)||!officekitStorageText(item.name,1024)||!officekitStorageText(item.path)||!['downloads','duplicates','similar',...Object.keys(officekitStorageCategories)].includes(item.category)||!officekitStorageNumber(item.sizeBytes)||!Number.isFinite(item.modifiedAt)||!(item.createdAt===null||Number.isFinite(item.createdAt))||!['trash','unsupported','tool'].includes(item.method)||typeof item.eligible!=='boolean'||!officekitStorageText(item.reason)||!officekitStorageText(item.impact)||item.eligible&&item.method==='unsupported'
    ||!officekitStorageGroupIds.includes(item.group)||typeof item.safe!=='boolean'||item.safe!==officekitStorageSafeGroups.includes(item.group)||!officekitStorageText(item.unit,256)||!(item.setId===null||/^[a-f0-9]{1,64}$/.test(item.setId))||typeof item.keep!=='boolean'||typeof item.best!=='boolean'
    ||(item.setId===null)!==!['duplicates','similar'].includes(item.group)||item.best&&!item.keep)officekitStorageInvalid();
  return item;
}
function officekitStorageValidateCategories(items) {
  if(!Array.isArray(items)||items.length>9||new Set(items.map(item=>item?.id)).size!==items.length||items.some(item=>!officekitStorageExact(item,['id','sizeBytes'])||!Object.hasOwn(officekitStorageCategories,item.id)||!officekitStorageNumber(item.sizeBytes)))officekitStorageInvalid();return items;
}
function officekitStorageValidateLargest(items,files) {
  if(!Array.isArray(items)||items.length>100)officekitStorageInvalid();
  for(const [index,item]of items.entries()) {
    if(!officekitStorageExact(item,['path','name','sizeBytes','fileCount','modifiedAt','createdAt','partial'])||!officekitStorageText(item.path)||!officekitStorageText(item.name,1024)||!officekitStorageNumber(item.sizeBytes)||!officekitStorageNumber(item.fileCount)||!Number.isFinite(item.modifiedAt)||!(item.createdAt===null||Number.isFinite(item.createdAt))||typeof item.partial!=='boolean'||files&&(item.fileCount!==1||item.partial)||index>0&&items[index-1].sizeBytes<item.sizeBytes)officekitStorageInvalid();
  }
  if(new Set(items.map(item=>item.path)).size!==items.length)officekitStorageInvalid();return items;
}
function officekitStorageValidateTool(tool) {
  if(!officekitStorageExact(tool,['id','available','cleanupSupported','reason','cachePath','impact','usage'])||!['docker','npm','yarn','pnpm','pip','uv'].includes(tool.id)||typeof tool.available!=='boolean'||typeof tool.cleanupSupported!=='boolean'||!officekitStorageText(tool.reason)||!(tool.cachePath===null||officekitStorageText(tool.cachePath))||!(tool.impact===null||officekitStorageText(tool.impact))||!Array.isArray(tool.usage)||tool.usage.length>16||tool.id!=='docker'&&tool.usage.length)officekitStorageInvalid();
  for(const item of tool.usage)if(!officekitStorageExact(item,['id','label','totalCount','activeCount','sizeBytes','reclaimableBytes'])||!['images','containers','volumes','build-cache','other'].includes(item.id)||!officekitStorageText(item.label,128)||!['totalCount','activeCount','sizeBytes','reclaimableBytes'].every(key=>item[key]===null||officekitStorageNumber(item[key])))officekitStorageInvalid();return tool;
}
function officekitStorageValidateReport(report) {
  if(!officekitStorageExact(report,['scope','volumes','categories','logicalBytes','candidates','coverage','complete','entriesScanned','tools','mutationSupported','limitations','largestFiles','largestFolders'])||!['system','home','folder'].includes(report.scope)||!officekitStorageNumber(report.logicalBytes)||!officekitStorageNumber(report.entriesScanned)||typeof report.complete!=='boolean'||typeof report.mutationSupported!=='boolean'||!Array.isArray(report.volumes)||report.volumes.length>256||!Array.isArray(report.candidates)||report.candidates.length>5506||!Array.isArray(report.coverage)||report.coverage.length>256||!Array.isArray(report.tools)||report.tools.length>6||!Array.isArray(report.limitations)||report.limitations.some(item=>!officekitStorageText(item)))officekitStorageInvalid();
  officekitStorageValidateLargest(report.largestFiles,true);officekitStorageValidateLargest(report.largestFolders,false);
  officekitStorageValidateCategories(report.categories);
  if(report.categories.length>7||report.categories.reduce((sum,item)=>sum+item.sizeBytes,0)!==report.logicalBytes)officekitStorageInvalid();
  for(const volume of report.volumes){if(!officekitStorageExact(volume,['path','capacityBytes','usedBytes','availableBytes','logicalBytes','categories','logicalCategories','unclassifiedUsedBytes','categoryBasis'])||!officekitStorageText(volume.path)||!['capacityBytes','usedBytes','availableBytes','logicalBytes','unclassifiedUsedBytes'].every(key=>officekitStorageNumber(volume[key]))||volume.usedBytes+volume.availableBytes!==volume.capacityBytes||volume.unclassifiedUsedBytes>volume.usedBytes||volume.categoryBasis!=='allocated-estimate')officekitStorageInvalid();officekitStorageValidateCategories(volume.categories);officekitStorageValidateCategories(volume.logicalCategories);if(volume.categories.reduce((sum,item)=>sum+item.sizeBytes,0)!==volume.capacityBytes)officekitStorageInvalid();}
  for(const volume of report.volumes)if(volume.logicalCategories.length>7||volume.logicalCategories.reduce((sum,item)=>sum+item.sizeBytes,0)!==volume.logicalBytes||volume.categories.find(item=>item.id==='available')?.sizeBytes!==volume.availableBytes||volume.categories.find(item=>item.id==='unclassified')?.sizeBytes!==volume.unclassifiedUsedBytes)officekitStorageInvalid();
  for(const item of report.candidates)officekitStorageValidateCandidate(item);
  if(new Set(report.candidates.map(item=>item.id)).size!==report.candidates.length)officekitStorageInvalid();
  for(const item of report.coverage)if(!officekitStorageExact(item,['path','state','reason','inaccessibleCount'])||!officekitStorageText(item.path)||!['complete','partial','inaccessible'].includes(item.state)||!officekitStorageText(item.reason)||!(item.inaccessibleCount===null||officekitStorageNumber(item.inaccessibleCount)))officekitStorageInvalid();
  for(const tool of report.tools)officekitStorageValidateTool(tool);
  return report;
}
function officekitStorageValidateScan(scan) {
  if(!officekitStorageExact(scan,['id','state','progress','entriesScanned','candidateCount','candidateBytes','report','error','startedAt','checkedAt','groups'])||!officekitStorageId(scan.id)||!['queued','running','ready','cancelled','failed'].includes(scan.state)||!officekitStorageNumber(scan.progress)||scan.progress>100||!officekitStorageNumber(scan.entriesScanned)||!officekitStorageNumber(scan.candidateCount)||!officekitStorageNumber(scan.candidateBytes)||!(scan.error===null||officekitStorageText(scan.error))||!Number.isFinite(scan.startedAt)||!(scan.checkedAt===null||Number.isFinite(scan.checkedAt))||!Array.isArray(scan.groups)||scan.groups.length>8)officekitStorageInvalid();
  for(const group of scan.groups)if(!officekitStorageExact(group,['id','count','sizeBytes'])||!officekitStorageGroupIds.includes(group.id)||!officekitStorageNumber(group.count)||!officekitStorageNumber(group.sizeBytes))officekitStorageInvalid();
  if(scan.report!==null)officekitStorageValidateReport(scan.report);if(scan.state==='ready'&&(scan.report===null||scan.checkedAt===null))officekitStorageInvalid();return scan;
}
function officekitStorageValidatePlan(plan,selected) {
  if(!officekitStorageExact(plan,['id','expiresAt','items','estimatedBytes','impact'])||!officekitStorageId(plan.id)||!Number.isFinite(plan.expiresAt)||plan.expiresAt<=Date.now()/1000||!Array.isArray(plan.items)||plan.items.length!==selected.size||!officekitStorageNumber(plan.estimatedBytes)||!officekitStorageText(plan.impact))officekitStorageInvalid();
  for(const item of plan.items){officekitStorageValidateCandidate(item);if(!item.eligible||!selected.has(item.id))officekitStorageInvalid();}
  if(new Set(plan.items.map(item=>item.id)).size!==plan.items.length||plan.items.reduce((sum,item)=>sum+item.sizeBytes,0)!==plan.estimatedBytes)officekitStorageInvalid();return plan;
}
function officekitStorageValidateOutcome(result,plan) {
  if(!officekitStorageExact(result,['id','items','movedBytes','measuredFreeSpaceChangeBytes','trashOccupancyIncreaseBytes','reclaimedBytes'])||result.id!==plan.id||!Array.isArray(result.items)||result.items.length!==plan.items.length||!['movedBytes','trashOccupancyIncreaseBytes','reclaimedBytes'].every(key=>officekitStorageNumber(result[key]))||!Number.isSafeInteger(result.measuredFreeSpaceChangeBytes))officekitStorageInvalid();
  const expected=new Set(plan.items.map(item=>item.id));for(const item of result.items)if(!officekitStorageExact(item,['id','status','sizeBytes','message'])||!expected.delete(item.id)||!['moved','cleaned','skipped','failed'].includes(item.status)||!officekitStorageNumber(item.sizeBytes)||!officekitStorageText(item.message))officekitStorageInvalid();return result;
}

/* ---- Rules (pure): what is safe, what is pre-selected, which copy is kept. ---- */
/* Safe = rebuilds itself. "Your files" are never safe. */
function officekitStorageIsSafe(item) { return item.eligible&&item.safe; }
/* Pre-selected: eligible items in safe groups, except tool-managed caches, which are cleared permanently and have no
   measured size. Items used in the last 7 days are not eligible, so they start unticked. Your files never start ticked. */
function officekitStoragePreselect(report) {
  return new Set((report?.candidates||[]).filter(item=>officekitStorageIsSafe(item)&&item.method!=='tool').map(item=>item.id));
}
function officekitStorageCreated(item) { return item.createdAt??item.modifiedAt; }
/* The copy a duplicate set keeps: oldest, newest, or the copy in a chosen folder (oldest when none is there). */
function officekitStorageKeeper(members,rule='oldest',folder='') {
  if(!members.length)return null;
  const byAge=members.slice().sort((a,b)=>officekitStorageCreated(a)-officekitStorageCreated(b)||a.modifiedAt-b.modifiedAt||a.path.localeCompare(b.path));
  if(rule==='newest')return byAge[byAge.length-1];
  if(rule==='folder'&&folder){const inFolder=byAge.find(item=>item.path.startsWith(`${folder.replace(/\/$/,'')}/`));if(inFolder)return inFolder;}
  return byAge[0];
}
function officekitStorageSets(report,group) {
  const sets=new Map();
  for(const item of report?.candidates||[])if(item.group===group&&item.setId){if(!sets.has(item.setId))sets.set(item.setId,[]);sets.get(item.setId).push(item);}
  return sets;
}
/* The id kept in every set of a group: a person's choice wins, then the rule (duplicates) or BEST (similar photos). */
function officekitStorageKeepers(report,group,rule=officekitStorage.keepRule,folder=officekitStorage.keepFolder,override=officekitStorage.keepOverride) {
  const keepers=new Map();
  for(const [setId,members]of officekitStorageSets(report,group)){
    const chosen=override.get(setId);
    const keeper=members.find(item=>item.id===chosen)||(group==='similar'?members.find(item=>item.best)||members[0]:officekitStorageKeeper(members,rule,folder));
    keepers.set(setId,keeper.id);
  }
  return keepers;
}
/* Units are the rows inside a group: a project, an app, a package manager, a duplicate set. */
function officekitStorageUnits(items) {
  const units=new Map();
  for(const item of items){const key=item.setId||item.unit;if(!units.has(key))units.set(key,{key,label:item.unit,items:[]});units.get(key).items.push(item);}
  return [...units.values()].map(unit=>({...unit,size:officekitStorageSum(unit.items.filter(item=>!item.keep||!item.setId)),newest:Math.max(...unit.items.map(item=>item.modifiedAt))})).sort((a,b)=>b.size-a.size||a.label.localeCompare(b.label));
}
function officekitStorageNames(units,limit=3) {
  const names=units.map(unit=>unit.label);
  return names.length>limit?`${names.slice(0,limit).join(', ')} and ${names.length-limit} more`:names.join(', ');
}
/* The groups shown in the results, in display order, with their freeable size (keepers never count). */
function officekitStorageGroups(report) {
  const result=[];
  for(const id of [...officekitStorageSafeGroups,...officekitStorageYourGroups]){
    const items=(report?.candidates||[]).filter(item=>item.group===id);if(!items.length)continue;
    const eligible=items.filter(item=>item.eligible),freeable=eligible.filter(item=>!(item.setId&&item.keep));
    const units=officekitStorageUnits(items);
    result.push({id,section:officekitStorageSafeGroups.includes(id)?'safe':'yours',label:officekitStorageGroupCopy[id].label,color:officekitStorageGroupCopy[id].color,items,eligible,size:officekitStorageSum(freeable),units,sub:officekitStorageGroupSub(id,units,items)});
  }
  return result;
}
function officekitStorageGroupSub(id,units,items) {
  const now=Date.now()/1000;
  if(id==='xcode'){const oldest=Math.min(...units.map(unit=>unit.newest));return `DerivedData · ${officekitStorageCount(units.length,'project')}, oldest ${officekitStorageAge(now-oldest).replace(' ago','')}`;}
  if(id==='assistant')return `${officekitStorageNames(units)} · history and logs only`;
  if(id==='build')return `node_modules, target and caches in ${officekitStorageCount(units.length,'project')}`;
  if(id==='downloads')return `Not changed in ${officekitStorage.olderThanDays}+ days · ${officekitStorageCount(items.length,'file')}`;
  if(id==='duplicates')return `Exact copies · ${officekitStorageCount(units.length,'set')} · one copy of each is always kept`;
  if(id==='similar')return `Bursts and near-copies · ${officekitStorageCount(units.length,'set')} in Pictures, Desktop, Downloads`;
  return officekitStorageNames(units);
}
function officekitStorageTotals(report) {
  const groups=officekitStorageGroups(report);
  return {safe:groups.filter(group=>group.section==='safe').reduce((sum,group)=>sum+officekitStorageSum(group.eligible.filter(item=>item.method!=='tool')),0),
    yours:groups.filter(group=>group.section==='yours').reduce((sum,group)=>sum+group.size,0)};
}
function officekitStorageSelectedItems() {
  return (officekitStorage.report?.candidates||[]).filter(item=>officekitStorage.selected.has(item.id));
}
/* Ticking a group or unit selects its eligible items, never a kept copy. */
function officekitStorageSelectable(items) {
  const keepers=new Map();
  return items.filter(item=>{
    if(!item.eligible)return false;if(!item.setId)return true;
    if(!keepers.has(item.group))keepers.set(item.group,officekitStorageKeepers(officekitStorage.report,item.group));
    return keepers.get(item.group).get(item.setId)!==item.id;
  });
}
function officekitStorageSetSelection(items,checked) {
  for(const item of officekitStorageSelectable(items)){if(checked)officekitStorage.selected.add(item.id);else officekitStorage.selected.delete(item.id);}
}
function officekitStorageCheckState(items) {
  const selectable=officekitStorageSelectable(items),chosen=selectable.filter(item=>officekitStorage.selected.has(item.id)).length;
  return {disabled:!selectable.length,checked:selectable.length>0&&chosen===selectable.length,mixed:chosen>0&&chosen<selectable.length};
}

/* ---- Native and API calls ---- */
function officekitStorageNative() {
  if(typeof window.__TAURI__?.core?.invoke!=='function')throw Error('Storage checks need the OfficeKit desktop app.');
  return tauriInvoke();
}
function officekitStorageHasNative() { return typeof window.__TAURI__?.core?.invoke==='function'; }
async function officekitStorageRequest(path,options) {
  const response=await fetch(officekitApiUrl(path),options);
  if(!response.ok){let detail;try{detail=(await response.json()).detail;}catch{}
    const messages={401:'The app connection expired. Reopen OfficeKit.',403:'This action needs the OfficeKit desktop app.',404:'This check is no longer available. Check again.',409:'Something changed since the check. Check again.',422:'The storage request is invalid. Check your selection.'};
    const error=Error(typeof detail==='string'?detail:messages[response.status]||'The storage operation failed. Try again.');error.status=response.status;throw error;}
  return response.json();
}

/* ---- Page structure ---- */
function officekitStorageMount() {
  if(document.getElementById('storage-system'))return;
  const root=officekitStorageNode('section','','ok-storage');root.id='storage-system';root.hidden=true;
  const head=officekitStorageNode('div','','ok-storage-meta');head.id='storage-meta';
  const metaText=officekitStorageNode('span','');metaText.id='storage-meta-text';
  const metaLink=officekitStorageLink('Check now',()=>officekitStorageMetaAction(),'storage-check-now');
  head.append(metaText,metaLink);
  const body=officekitStorageNode('div','','ok-storage-body');body.id='storage-body';
  const footer=officekitStorageNode('div','','ok-storage-footer');footer.id='storage-footer';footer.hidden=true;
  const status=officekitStorageNode('span','','ok-storage-bar-status');status.id='storage-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const primary=officekitStorageNode('button','Move to Trash','btn btn-primary');primary.type='button';primary.id='storage-primary';primary.dataset.officekitAction='true';primary.onclick=()=>officekitStoragePrimary();
  footer.append(status,primary);
  root.append(head,body,footer,officekitStorageDialog('storage-confirm','Some caches are cleared for good','Back','Move to Trash',()=>officekitStorageMove(true)),
    officekitStorageDialog('storage-empty-confirm','Empty the Trash?','Cancel','Empty Trash',()=>officekitStorageEmptyTrash()));
  document.getElementById('tab-workspace').append(root);
}
function officekitStorageDialog(id,title,cancelText,confirmText,confirm) {
  const dialog=officekitStorageNode('dialog','','modal ok-storage-dialog');dialog.id=id;dialog.setAttribute('aria-labelledby',`${id}-title`);
  const box=officekitStorageNode('div','','modal-box');const heading=officekitStorageNode('h2',title);heading.id=`${id}-title`;
  const text=officekitStorageNode('div','','ok-storage-dialog-text');text.id=`${id}-text`;
  const cancel=officekitStorageNode('button',cancelText,'btn btn-outline');cancel.type='button';cancel.id=`${id}-cancel`;cancel.onclick=()=>dialog.close();
  const ok=officekitStorageNode('button',confirmText,'btn btn-primary');ok.type='button';ok.id=`${id}-apply`;ok.onclick=()=>{dialog.close();confirm();};
  const actions=officekitStorageNode('div','','modal-action');actions.append(cancel,ok);box.append(heading,text,actions);dialog.append(box);return dialog;
}
function officekitStorageOpen(action,group=null) {
  officekitStorageMount();const active=action==='storage';
  document.getElementById('storage-system').hidden=!active;
  const picker=document.getElementById('direct-selections');if(picker)picker.hidden=true;
  if(!active)return;
  document.getElementById('direct-file-title').textContent='Storage analyser & cleaner';
  document.getElementById('direct-file-description').textContent='Finds what takes up space and what can safely go. OfficeKit never deletes anything without your confirmation.';
  officekitStorage.focusGroup=group;
  if(group){officekitStorage.expanded.add(group);}
  if(officekitStorageHasNative())officekitStorageNative()('storage_auto_badge_clear').catch(()=>{});
  if(officekitStorage.view==='loading'&&officekitStorage.loading)return;
  if(officekitStorage.view==='checking'||officekitStorage.busy){officekitStorageRender();return;}
  if(officekitStorage.report&&['results','done'].includes(officekitStorage.view)){officekitStorageRender();officekitStorageFocus();return;}
  void officekitStorageLoad();
}
/* Old links to the removed Fast Duplicate Finder and Find Similar Images pages open their group here. */
function officekitStorageOpenGroup(group) {
  if(typeof switchTab==='function')switchTab('workspace');
  const action={duplicates:'duplicates',similar:'similar_images'}[group]||'storage';
  if(typeof officekitOpenDirectFileTool==='function')officekitOpenDirectFileTool(action);
  else officekitStorageOpen('storage',group);
}
async function officekitStorageLoadSettings() {
  if(!officekitStorageHasNative())return;
  try{const settings=await officekitStorageNative()('storage_settings_get');if(Number.isInteger(settings?.olderThanDays))officekitStorage.olderThanDays=settings.olderThanDays;}catch{}
}
async function officekitStorageLoad() {
  officekitStorage.view='loading';officekitStorage.loading=true;officekitStorageRender();
  try{await officekitStorageLoadLatest();}finally{officekitStorage.loading=false;}
}
async function officekitStorageLoadLatest() {
  await officekitStorageLoadSettings();
  try{
    const scan=officekitStorageValidateScan(await officekitStorageRequest('/api/storage-scans/latest'));
    if(['queued','running'].includes(scan.state)){officekitStorage.scan=scan.id;officekitStorage.status=scan;officekitStorage.view='checking';officekitStorageRender();void officekitStoragePoll(scan.id);return;}
    officekitStorageShowResult(scan);
  }catch(error){
    if(error?.status===404){
      // No earlier result: the check starts on open, so there is never an empty page with a lone button.
      if(officekitStorageHasNative()){void officekitStorageCheck();return;}
      officekitStorage.view='message';officekitStorage.message='Storage checks need the OfficeKit desktop app.';officekitStorageRender();return;
    }
    officekitStorage.view='message';officekitStorage.message=error?.message||'The last check could not be loaded.';officekitStorageRender();
  }
}
function officekitStorageShowResult(scan) {
  officekitStorage.scan=scan.id;officekitStorage.status=scan;
  if(scan.state==='failed'||!scan.report){officekitStorage.view='message';officekitStorage.message=scan.error||'The check could not finish. No files were changed.';officekitStorageRender();return;}
  officekitStorage.report=scan.report;officekitStorage.done=null;
  officekitStorage.keepOverride=new Map();officekitStorage.seenSets=new Set();officekitStorage.similarIndex=0;officekitStorage.showAll=new Set();
  officekitStorage.selected=scan.state==='ready'?officekitStoragePreselect(scan.report):new Set();
  officekitStorage.folderName=scan.report.scope==='folder'?(scan.report.coverage[0]?.path||'').split('/').filter(Boolean).pop()||'':'';
  officekitStorage.view='results';officekitStorageRender();officekitStorageFocus();
}
function officekitStorageFocus() {
  const group=officekitStorage.focusGroup;if(!group)return;officekitStorage.focusGroup=null;
  const row=document.getElementById(`storage-group-${group}`);
  if(row){row.scrollIntoView?.({block:'nearest'});row.querySelector('input')?.focus();}
  else if(officekitStorage.view==='results')officekitStorageSetStatus(`No ${officekitStorageGroupCopy[group]?.label.toLowerCase()||'items'} were found in the last check.`);
}

/* ---- Checking ---- */
async function officekitStorageCheck(folder=false) {
  if(officekitStorage.busy)return;
  officekitStorage.busy=true;officekitStorage.view='checking';officekitStorage.status=null;officekitStorage.done=null;officekitStorageRender();
  const activity=window.OfficeKitActivity?.start({title:'Storage check',tool:'Storage analyser',tab:'workspace',phase:'Starting',progress:0,total:null,cancel:officekitStorageStop,returnTo:()=>officekitStorageOpenGroup(null)});officekitStorage.activity=activity||null;
  try{
    const started=await officekitStorageNative()(folder?'storage_scan_folder':'storage_scan_start');
    if(started===null){officekitStorage.busy=false;officekitStorage.view=officekitStorage.report?'results':'message';officekitStorage.message='Choose a folder to check.';activity?.finish({state:'cancelled',phase:'Cancelled',summary:'No folder chosen.'});officekitStorageRender();return;}
    const scan=officekitStorageValidateScan(started);officekitStorage.scan=scan.id;officekitStorage.status=scan;officekitStorageRender();
    await officekitStoragePoll(scan.id);
  }catch(error){
    officekitStorage.busy=false;officekitStorage.view=officekitStorage.report?'results':'message';officekitStorage.message=error?.message||'The check could not start.';
    officekitStorageRender();officekitStorageSetStatus(officekitStorage.message,true);activity?.finish({state:'failed',phase:'Could not complete',summary:officekitStorage.message});officekitStorage.activity=null;
  }
}
/* Polls a running check; it keeps going if the person leaves the page and the result shows here when it is done. */
async function officekitStoragePoll(id) {
  const token=++officekitStorage.pollToken;officekitStorage.busy=true;
  try{
    while(token===officekitStorage.pollToken){
      const scan=officekitStorageValidateScan(await officekitStorageRequest(`/api/storage-scans/${encodeURIComponent(id)}`));
      officekitStorage.status=scan;
      officekitStorage.activity?.update({phase:'Checking',progress:scan.entriesScanned,total:null,percent:scan.progress||null,insights:[{label:'Can be freed safely',value:officekitStorageBytes(officekitStorageFoundSafe(scan))}]});
      if(['ready','cancelled','failed'].includes(scan.state)){
        officekitStorage.busy=false;
        if(scan.state==='cancelled'){officekitStorage.view=officekitStorage.report?'results':'message';officekitStorage.message='Check stopped. Nothing was changed.';officekitStorageRender();officekitStorageSetStatus('Check stopped.');}
        else officekitStorageShowResult(scan);
        officekitStorage.activity?.finish({state:scan.state==='ready'?'complete':scan.state==='cancelled'?'cancelled':'failed',phase:scan.state==='ready'?'Complete':'Stopped',summary:scan.state==='ready'?`${officekitStorageBytes(officekitStorageTotals(scan.report).safe)} can be freed safely`:'Check stopped',percent:100});
        officekitStorage.activity=null;return;
      }
      if(officekitStorage.view==='checking')officekitStorageRender();
      await new Promise(resolve=>setTimeout(resolve,600));
    }
  }catch(error){
    officekitStorage.busy=false;officekitStorage.view=officekitStorage.report?'results':'message';officekitStorage.message=error?.message||'The check could not finish.';officekitStorageRender();
    officekitStorage.activity?.finish({state:'failed',phase:'Could not complete',summary:officekitStorage.message});officekitStorage.activity=null;
  }
}
function officekitStorageFoundSafe(scan) {
  return (scan?.groups||[]).filter(group=>officekitStorageSafeGroups.includes(group.id)).reduce((sum,group)=>sum+group.sizeBytes,0);
}
async function officekitStorageStop() {
  if(!officekitStorage.scan)return;
  try{await officekitStorageRequest(`/api/storage-scans/${encodeURIComponent(officekitStorage.scan)}`,{method:'DELETE'});officekitStorageSetStatus('Stopping the check…');return true;}catch(error){officekitStorageSetStatus(error.message,true);return false;}
}
function officekitStorageMetaAction() {
  if(officekitStorage.view==='checking')return officekitStorageStop();
  return officekitStorageCheck(false);
}

/* ---- Rendering ---- */
function officekitStorageSetStatus(text,error=false) {
  const node=document.getElementById('storage-status');if(!node)return;
  node.textContent=text;node.classList.toggle('is-error',!!error);
}
function officekitStorageRender() {
  const body=document.getElementById('storage-body');if(!body)return;
  const metaText=document.getElementById('storage-meta-text'),metaLink=document.getElementById('storage-check-now');
  const footer=document.getElementById('storage-footer'),primary=document.getElementById('storage-primary');
  const view=officekitStorage.view;
  metaLink.hidden=!officekitStorageHasNative()||view==='loading'||officekitStorage.moving;
  if(view==='checking'){metaText.textContent='Checking… · ';metaLink.textContent='Stop';}
  else{const checkedAt=officekitStorage.status?.checkedAt;metaText.textContent=checkedAt?`Checked ${officekitStorage.folderName?`${officekitStorage.folderName} `:''}${officekitStorageAgo(Date.now()/1000-checkedAt)} · `:'';metaLink.textContent='Check now';}
  if(view==='loading'){body.replaceChildren(officekitStorageNode('p','Opening the last check…','ok-storage-hint'));footer.hidden=true;return;}
  if(view==='message'){body.replaceChildren(officekitStorageNode('p',officekitStorage.message||'','ok-storage-hint'));footer.hidden=true;return;}
  if(view==='checking'){body.replaceChildren(...officekitStorageChecking());footer.hidden=false;primary.hidden=true;officekitStorageSetStatus('Checking…');return;}
  if(view==='done'){body.replaceChildren(...officekitStorageDone());footer.hidden=false;officekitStorageFooter();return;}
  body.replaceChildren(...officekitStorageResults());footer.hidden=false;officekitStorageFooter();
}
function officekitStorageChecking() {
  const scan=officekitStorage.status,elapsed=scan?Date.now()/1000-scan.startedAt:0;
  const card=officekitStorageNode('div','','ok-storage-card');
  const top=officekitStorageNode('div','','ok-storage-disk-top');top.append(officekitStorageNode('b','Checking this Mac'),officekitStorageNode('span',`${officekitStorageElapsed(elapsed)} so far · usually about ${Math.round(officekitStorageTypicalSeconds/60)} min`));
  const progress=officekitStorageNode('div','','ok-storage-progress');progress.setAttribute('role','progressbar');progress.setAttribute('aria-label','Checking storage');
  const fill=officekitStorageNode('i');const percent=Math.min(95,Math.max(4,Math.round(elapsed/officekitStorageTypicalSeconds*100)));fill.style.width=`${percent}%`;progress.setAttribute('aria-valuenow',String(percent));progress.append(fill);
  card.append(top,progress,officekitStorageNode('p',`Found so far: ${officekitStorageBytes(officekitStorageFoundSafe(scan))} that can be freed safely. You can leave this page; OfficeKit keeps checking and shows the result here.`,'ok-storage-hint'));
  const rows=officekitStorageNode('div','','ok-storage-rows is-dim');
  for(const group of (scan?.groups||[]).slice().sort((a,b)=>b.sizeBytes-a.sizeBytes)){
    const row=officekitStorageNode('div','','ok-storage-row');row.append(officekitStorageDot(officekitStorageGroupCopy[group.id].color),officekitStorageText2(officekitStorageGroupCopy[group.id].label,''),officekitStorageNode('span',officekitStorageBytes(group.sizeBytes),'ok-storage-size'));rows.append(row);
  }
  return rows.children.length?[card,rows]:[card];
}
function officekitStorageDot(color) { const dot=officekitStorageNode('span','','ok-storage-dot');dot.style.setProperty?.('--c',`var(--ok-storage-${color})`);dot.setAttribute('aria-hidden','true');return dot; }
function officekitStorageText2(title,sub) { const wrap=officekitStorageNode('div','','ok-storage-row-text');wrap.append(officekitStorageNode('b',title));if(sub)wrap.append(officekitStorageNode('small',sub));return wrap; }
function officekitStorageVolumeName(volume) {
  if(['/','/System/Volumes/Data'].includes(volume.path))return 'Macintosh HD';
  return volume.path.split('/').filter(Boolean).pop()||volume.path;
}
function officekitStorageDisk(report,safeBytes) {
  const volume=report.volumes[0];if(!volume)return null;
  const card=officekitStorageNode('div','','ok-storage-card ok-storage-disk');card.id='storage-disk';
  const low=volume.availableBytes*10<volume.capacityBytes||volume.availableBytes<20e9;
  const top=officekitStorageNode('div','','ok-storage-disk-top');const free=officekitStorageNode('span',`${officekitStorageBytes(volume.availableBytes)} free`,`ok-storage-free${low?' is-low':''}`);
  top.append(officekitStorageNode('b',officekitStorageVolumeName(volume)),officekitStorageNode('span',`${officekitStorageBytes(volume.usedBytes)} of ${officekitStorageBytes(volume.capacityBytes)} used`),free);
  const sizes=new Map(volume.categories.map(item=>[item.id,item.sizeBytes]));
  const value=id=>id==='system'?(sizes.get('system')||0)+(sizes.get('unclassified')||0):sizes.get(id)||0;
  const bar=officekitStorageNode('div','','ok-storage-stack');bar.setAttribute('role','img');
  bar.setAttribute('aria-label',`${officekitStorageLegend.map(([id,name])=>`${name} ${officekitStorageBytes(value(id))}`).join('; ')}; ${officekitStorageBytes(volume.availableBytes)} free`);
  const legend=officekitStorageNode('div','','ok-storage-legend');
  for(const [id,name]of officekitStorageLegend){
    const size=value(id);if(!size)continue;
    const segment=officekitStorageNode('i');segment.style.width=`${(size/Math.max(1,volume.capacityBytes)*100).toFixed(2)}%`;segment.style.setProperty?.('--c',`var(--ok-storage-${id})`);
    // Hatched: the part of the disk that holds what can be freed safely.
    if(safeBytes>0&&['developer','caches'].includes(id))segment.className='is-clean';
    bar.append(segment);
    const key=officekitStorageNode('span',`${name} ${officekitStorageBytes(size)}`);key.style.setProperty?.('--c',`var(--ok-storage-${id})`);legend.append(key);
  }
  card.append(top,bar,legend);return card;
}
function officekitStorageResults() {
  const report=officekitStorage.report,nodes=[];if(!report)return nodes;
  const totals=officekitStorageTotals(report),groups=officekitStorageGroups(report);
  const disk=officekitStorageDisk(report,totals.safe);if(disk)nodes.push(disk);
  const big=officekitStorageNode('div','','ok-storage-big');big.id='storage-headline';
  const text=officekitStorageNode('span','','ok-storage-big-text');
  text.append(officekitStorageNode('span','can be freed safely'));
  if(totals.yours>0){text.append(officekitStorageNode('span',', and '),officekitStorageNode('b',officekitStorageBytes(totals.yours)),officekitStorageNode('span',' more in your files once you’ve checked them.'));}
  else text.append(officekitStorageNode('span','.'));
  text.append(officekitStorageNode('small',totals.safe?'Hatched in the bar above. Nothing is removed until you confirm.':'Nothing is removed until you confirm.'));
  big.append(officekitStorageNode('span',officekitStorageBytes(totals.safe),'ok-storage-big-n'),text);nodes.push(big);
  const sections=[['safe','SAFE','Rebuilt automatically when needed'],['yours','YOUR FILES','Check before removing · not selected']];
  for(const [section,tag,hint]of sections){
    const list=groups.filter(group=>group.section===section);if(!list.length)continue;
    const heading=officekitStorageNode('div','','ok-storage-sec');heading.append(officekitStorageNode('span',tag,`ok-storage-tag is-${section==='safe'?'safe':'review'}`),officekitStorageNode('span',hint));
    const rows=officekitStorageNode('div','','ok-storage-rows');rows.id=`storage-groups-${section}`;
    for(const group of list)rows.append(...officekitStorageGroupRows(group));
    nodes.push(heading,rows);
  }
  if(!groups.length)nodes.push(officekitStorageNode('p','Nothing to clean up was found. Your caches, downloads and files look tidy.','ok-storage-hint'));
  if(officekitStorageHasNative()){
    const choose=officekitStorageNode('p','Want to check one folder only, such as an external drive? ','ok-storage-hint');
    choose.append(officekitStorageLink('Choose a folder…',()=>officekitStorageCheck(true),'storage-choose-folder'));nodes.push(choose);
  }
  const partial=report.coverage.some(item=>item.state==='inaccessible'||item.inaccessibleCount);
  if(partial&&report.mutationSupported&&officekitStorageHasNative()){
    const access=officekitStorageNode('p','Some folders could not be read. ','ok-storage-hint');
    access.append(officekitStorageLink('Review access…',()=>officekitStorageNative()('storage_permissions_open').catch(()=>{}),'storage-access'));nodes.push(access);
  }
  return nodes;
}
function officekitStorageCheckbox(id,state,label,onchange) {
  const input=officekitStorageNode('input','','ok-storage-check');input.type='checkbox';input.id=id;input.checked=state.checked;input.indeterminate=state.mixed;input.disabled=state.disabled||officekitStorage.busy;input.setAttribute('aria-label',label);input.onchange=()=>onchange(input.checked);return input;
}
function officekitStorageRowAction(text,action,id='') {
  // A list-row action (AGENTS.md Button Limit): link-styled and never counted or docked.
  const button=officekitStorageNode('button',text,'link row-act ok-storage-row-act');button.type='button';button.dataset.inlineAction='true';button.onclick=action;if(id)button.id=id;return button;
}
function officekitStorageGroupRows(group) {
  const open=officekitStorage.expanded.has(group.id);
  const row=officekitStorageNode('div','','ok-storage-row');row.id=`storage-group-${group.id}`;
  const chosen=group.items.filter(item=>officekitStorage.selected.has(item.id));
  const sub=open&&group.section==='safe'&&chosen.length?`${officekitStorageCount(new Set(chosen.map(item=>item.unit)).size,'item')} of ${group.units.length} selected`:group.sub;
  row.append(officekitStorageCheckbox(`storage-select-${group.id}`,officekitStorageCheckState(group.items),group.label,checked=>{officekitStorageSetSelection(group.items,checked);if(checked&&group.id==='similar')for(const set of officekitStorageSets(officekitStorage.report,'similar').keys())officekitStorage.seenSets.add(set);officekitStorageRender();}),
    officekitStorageDot(group.color),officekitStorageText2(group.label,sub),officekitStorageNode('span',officekitStorageBytes(group.size),'ok-storage-size'),
    officekitStorageRowAction(open?'Hide':'Review',()=>{if(open)officekitStorage.expanded.delete(group.id);else officekitStorage.expanded.add(group.id);officekitStorageRender();},`storage-review-${group.id}`));
  if(!open)return [row];
  if(group.id==='duplicates')return [row,...officekitStorageDuplicateRows(group)];
  if(group.id==='similar')return [row,...officekitStorageSimilarRows(group)];
  return [row,...officekitStorageUnitRows(group)];
}
function officekitStorageUnitRows(group) {
  const rows=[],all=officekitStorage.showAll.has(group.id),shown=all?group.units:group.units.slice(0,3),now=Date.now()/1000;
  const tool=group.items.some(item=>item.method==='tool');
  for(const unit of shown){
    const row=officekitStorageNode('div','','ok-storage-row is-sub');const eligible=unit.items.some(item=>item.eligible);
    const toolUnit=unit.items.every(item=>item.method==='tool');
    const detail=toolUnit?`${unit.label} clears its own cache; this can’t be put back`:!eligible?`Used in the last 7 days · kept, it would only be rebuilt`:group.id==='xcode'?`Last built ${officekitStorageAge(now-unit.newest)}`:`${officekitStorageCount(unit.items.length,'file')} · last changed ${officekitStorageAge(now-unit.newest)}`;
    row.append(officekitStorageCheckbox(`storage-unit-${group.id}-${rows.length}`,officekitStorageCheckState(unit.items),unit.label,checked=>{officekitStorageSetSelection(unit.items,checked);officekitStorageRender();}),
      officekitStorageText2(toolUnit?`${unit.label} cache`:unit.label,detail),officekitStorageNode('span',toolUnit?'Not measured':officekitStorageBytes(unit.size),'ok-storage-size'));
    const first=unit.items.find(item=>item.method!=='tool');
    if(first&&officekitStorageHasNative())row.append(officekitStorageRowAction('Show in Finder',()=>officekitStorageReveal(first.id)));
    rows.push(row);
  }
  if(!all&&group.units.length>shown.length){
    const rest=group.units.slice(shown.length),row=officekitStorageNode('div','','ok-storage-row is-sub');
    row.append(officekitStorageCheckbox(`storage-unit-${group.id}-rest`,officekitStorageCheckState(rest.flatMap(unit=>unit.items)),`${rest.length} more`,checked=>{officekitStorageSetSelection(rest.flatMap(unit=>unit.items),checked);officekitStorageRender();}),
      officekitStorageText2(`${officekitStorageCount(rest.length,'more item','more items')}`,officekitStorageNames(rest)),officekitStorageNode('span',officekitStorageBytes(officekitStorageSum(rest.flatMap(unit=>unit.items))),'ok-storage-size'),
      officekitStorageRowAction('Show all',()=>{officekitStorage.showAll.add(group.id);officekitStorageRender();}));
    rows.push(row);
  }
  const hint=officekitStorageNode('p',tool?'Things used in the last 7 days are unticked, because they’d only be rebuilt straight away. Package tool caches are cleared for good, so they are never ticked for you.':'Things used in the last 7 days are unticked, because they’d only be rebuilt straight away.','ok-storage-hint is-sub');
  rows.push(hint);return rows;
}
function officekitStorageHomePath(path) { return path.replace(/^\/Users\/[^/]+/,'~'); }
function officekitStorageFolderOf(path) { const parts=officekitStorageHomePath(path).split('/');parts.pop();return `${parts.join('/')}/`; }
function officekitStorageDuplicateRows(group) {
  const rows=[],report=officekitStorage.report,keepers=officekitStorageKeepers(report,'duplicates');
  const toolbar=officekitStorageNode('div','','ok-storage-row is-sub ok-storage-toolbar');
  const label=officekitStorageNode('label','Keep','ok-storage-hint');const select=officekitStorageNode('select','','select select-sm');select.id='storage-keep-rule';label.htmlFor=select.id;
  const folders=[...new Set(group.items.map(item=>officekitStorageFolderOf(item.path).split('/').slice(0,2).join('/')).filter(folder=>folder.length>2))].slice(0,6);
  for(const [value,name]of [['oldest','Oldest copy'],['newest','Newest copy'],...folders.map(folder=>[`folder:${folder}`,`Copy in ${folder}`])]){const option=officekitStorageNode('option',name);option.value=value;select.append(option);}
  select.value=officekitStorage.keepRule==='folder'?`folder:${officekitStorage.keepFolderLabel||''}`:officekitStorage.keepRule;
  select.onchange=()=>{const value=select.value;officekitStorage.keepOverride=new Map();if(value.startsWith('folder:')){officekitStorage.keepRule='folder';officekitStorage.keepFolderLabel=value.slice(7);officekitStorage.keepFolder=value.slice(7).replace(/^~/,(group.items[0].path.match(/^\/Users\/[^/]+/)||['~'])[0]);}else{officekitStorage.keepRule=value;officekitStorage.keepFolder='';}officekitStorageDropKept('duplicates');officekitStorageRender();};
  toolbar.append(officekitStorageText2(`${officekitStorageCount(group.units.length,'set')} · ${officekitStorageBytes(group.size)}`,''),label,select);rows.push(toolbar);
  const all=officekitStorage.showAll.has('duplicates'),units=all?group.units:group.units.slice(0,3);
  for(const unit of units){
    const chosen=unit.items.filter(item=>officekitStorage.selected.has(item.id)).length;
    const set=officekitStorageNode('div','','ok-storage-row is-sub');
    set.append(officekitStorageCheckbox(`storage-set-${unit.key.slice(0,12)}`,officekitStorageCheckState(unit.items),unit.label,checked=>{officekitStorageSetSelection(unit.items,checked);officekitStorageRender();}),
      officekitStorageText2(unit.label,`${officekitStorageCount(unit.items.length,'copy','copies')} · ${chosen} extra selected`),officekitStorageNode('span',officekitStorageBytes(unit.size),'ok-storage-size'));
    rows.push(set);
    for(const item of unit.items.slice().sort((a,b)=>officekitStorageCreated(a)-officekitStorageCreated(b))){
      const kept=keepers.get(item.setId)===item.id,member=officekitStorageNode('div','','ok-storage-row is-sub2');
      const date=new Date(officekitStorageCreated(item)*1000).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
      if(kept)member.append(officekitStorageNode('span','KEEP','ok-storage-tag is-safe'));
      else member.append(officekitStorageCheckbox(`storage-item-${item.id}`,{checked:officekitStorage.selected.has(item.id),mixed:false,disabled:!item.eligible},item.path,checked=>{if(checked)officekitStorage.selected.add(item.id);else officekitStorage.selected.delete(item.id);officekitStorageRender();}));
      member.append(officekitStorageText2(officekitStorageFolderOf(item.path),kept?`Kept · ${date}`:item.eligible?date:`${date} · changed in the last 7 days, kept`),officekitStorageNode('span',officekitStorageBytes(item.sizeBytes),'ok-storage-size'));
      if(!kept)member.append(officekitStorageRowAction('Keep this',()=>{officekitStorage.keepOverride.set(item.setId,item.id);officekitStorage.selected.delete(item.id);officekitStorageRender();}));
      if(officekitStorageHasNative())member.append(officekitStorageRowAction('Show',()=>officekitStorageReveal(item.id)));
      rows.push(member);
    }
  }
  if(!all&&group.units.length>units.length){const more=officekitStorageNode('div','','ok-storage-row is-sub');more.append(officekitStorageText2(officekitStorageCount(group.units.length-units.length,'more set','more sets'),''),officekitStorageNode('span',officekitStorageBytes(officekitStorageSum(group.units.slice(units.length).map(unit=>({sizeBytes:unit.size})))),'ok-storage-size'),officekitStorageRowAction('Show all',()=>{officekitStorage.showAll.add('duplicates');officekitStorageRender();}));rows.push(more);}
  rows.push(officekitStorageNode('p','Copies are byte-for-byte identical (checked in full, not by name or size). One copy of each set is always kept; choose “Keep this” to keep another one instead.','ok-storage-hint is-sub'));
  return rows;
}
/* A kept copy is never selected: after the rule or a choice changes, drop any selected keepers. */
function officekitStorageDropKept(group) {
  for(const id of officekitStorageKeepers(officekitStorage.report,group).values())officekitStorage.selected.delete(id);
}
function officekitStorageSimilarRows(group) {
  const rows=[],units=group.units;if(!units.length)return rows;
  const index=Math.min(officekitStorage.similarIndex,units.length-1),unit=units[index],keepers=officekitStorageKeepers(officekitStorage.report,'similar');
  // Nothing is chosen until a set is seen; then the suggestion is to keep the sharpest and remove the rest.
  if(!officekitStorage.seenSets.has(unit.key)){officekitStorage.seenSets.add(unit.key);officekitStorageSetSelection(unit.items,true);}
  const nav=officekitStorageNode('div','','ok-storage-row is-sub ok-storage-toolbar');
  nav.append(officekitStorageText2(`Set ${index+1} of ${units.length}`,`${officekitStorageCount(unit.items.length,'photo')}`));
  if(index>0)nav.append(officekitStorageRowAction('‹ Previous',()=>{officekitStorage.similarIndex=index-1;officekitStorageRender();},'storage-similar-previous'));
  if(index<units.length-1)nav.append(officekitStorageRowAction('Next ›',()=>{officekitStorage.similarIndex=index+1;officekitStorageRender();},'storage-similar-next'));
  rows.push(nav);
  const grid=officekitStorageNode('div','','ok-storage-photos');grid.id='storage-similar-set';
  for(const item of unit.items){
    const kept=keepers.get(item.setId)===item.id,figure=officekitStorageNode('button','',`ok-storage-photo${kept?' is-best':''}${officekitStorage.selected.has(item.id)?' is-selected':''}`);
    figure.type='button';figure.dataset.inlineAction='true';figure.setAttribute('aria-pressed',String(officekitStorage.selected.has(item.id)));
    figure.setAttribute('aria-label',`${item.name}${kept?', best, kept':officekitStorage.selected.has(item.id)?', selected to move to Trash':''}`);
    const frame=officekitStorageNode('span','','ok-storage-photo-frame');const image=officekitStorageNode('img');image.alt='';frame.append(image);void officekitStorageThumbnail(image,item.id);
    if(kept)frame.append(officekitStorageNode('span','BEST','ok-storage-tag is-safe'));
    figure.append(frame,officekitStorageNode('span',kept?'Sharpest · keep':item.name,'ok-storage-photo-name'));
    figure.onclick=()=>{if(kept||!item.eligible)return;if(officekitStorage.selected.has(item.id))officekitStorage.selected.delete(item.id);else officekitStorage.selected.add(item.id);officekitStorageRender();};
    grid.append(figure);
  }
  rows.push(grid);
  const selected=unit.items.filter(item=>officekitStorage.selected.has(item.id));
  rows.push(officekitStorageNode('p',`Suggested: keep the sharpest one and remove ${selected.length}. Nothing is chosen until you open a set; click a photo to change it.`,'ok-storage-hint is-sub'));
  const rest=units.filter(other=>!officekitStorage.seenSets.has(other.key));
  if(rest.length){const row=officekitStorageNode('div','','ok-storage-row is-sub');row.append(officekitStorageText2(officekitStorageCount(rest.length,'more set','more sets'),'not reviewed yet'),officekitStorageNode('span',officekitStorageBytes(officekitStorageSum(rest.map(other=>({sizeBytes:other.size})))),'ok-storage-size'));if(index<units.length-1)row.append(officekitStorageRowAction('Next set',()=>{officekitStorage.similarIndex=index+1;officekitStorageRender();}));rows.push(row);}
  return rows;
}
const officekitStorageThumbnails=new Map();
async function officekitStorageThumbnail(image,id) {
  const key=`${officekitStorage.scan}/${id}`;
  if(!officekitStorageThumbnails.has(key))officekitStorageThumbnails.set(key,(async()=>{const response=await fetch(officekitApiUrl(`/api/storage-scans/${encodeURIComponent(officekitStorage.scan)}/thumbnails/${encodeURIComponent(id)}`));if(!response.ok)return '';return URL.createObjectURL(await response.blob());})().catch(()=>''));
  const url=await officekitStorageThumbnails.get(key);if(url)image.src=url;
}
async function officekitStorageReveal(id) {
  try{await officekitStorageNative()('storage_reveal',{scanId:officekitStorage.scan,candidateId:id});}catch(error){officekitStorageSetStatus(error?.message||'Finder could not show this item.',true);}
}

/* ---- The one button ---- */
function officekitStorageFooter() {
  const primary=document.getElementById('storage-primary');
  if(officekitStorage.view==='done'){
    const done=officekitStorage.done;primary.hidden=!done||done.emptied||!done.trashBytes||!officekitStorageHasNative();primary.disabled=officekitStorage.busy;primary.textContent='Empty Trash…';
    officekitStorageSetStatus(done?.emptied?`✓ Trash emptied · ${officekitStorageBytes(done.trashBytes)} free again`:`✓ ${officekitStorageBytes(done?.trashBytes||0)} in Trash`);
    document.getElementById('storage-status').classList.add('is-ok');return;
  }
  document.getElementById('storage-status').classList.remove('is-ok');
  const items=officekitStorageSelectedItems(),bytes=officekitStorageSum(items);
  primary.hidden=false;primary.disabled=officekitStorage.busy||!items.length||!officekitStorageHasNative()||officekitStorage.status?.state!=='ready';
  primary.textContent=items.length?`Move ${officekitStorageBytes(bytes)} to Trash`:'Move to Trash';
  if(officekitStorage.moving)return;
  const groups=new Set(items.map(item=>item.group)).size;
  officekitStorageSetStatus(!items.length?'Nothing selected':officekitStorage.expanded.size?`${officekitStorageBytes(bytes)} selected`:`${officekitStorageCount(groups,'group')} selected`);
}
function officekitStoragePrimary() {
  if(officekitStorage.view==='done'){
    const done=officekitStorage.done;if(!done)return;
    document.getElementById('storage-empty-confirm-text').replaceChildren(
      officekitStorageNode('p',`This permanently deletes everything in the Trash, including the ${officekitStorageBytes(done.trashBytes)} moved just now.`),
      officekitStorageNode('p','This can’t be undone.','ok-storage-warning'));
    document.getElementById('storage-empty-confirm').showModal();return;
  }
  const items=officekitStorageSelectedItems(),permanent=items.filter(item=>item.method==='tool');
  if(permanent.length){
    document.getElementById('storage-confirm-text').replaceChildren(
      officekitStorageNode('p',`${permanent.map(item=>item.unit).join(', ')} ${permanent.length===1?'clears its':'clear their'} own cache. That part can’t be put back from the Trash.`),
      officekitStorageNode('p',`Everything else (${officekitStorageBytes(officekitStorageSum(items))}) moves to the Trash.`));
    document.getElementById('storage-confirm').showModal();return;
  }
  void officekitStorageMove(false);
}
function officekitStorageChunks(ids,size=officekitStoragePlanLimit) {
  const chunks=[];for(let index=0;index<ids.length;index+=size)chunks.push(ids.slice(index,index+size));return chunks;
}
async function officekitStorageMove() {
  if(officekitStorage.busy)return;
  const items=officekitStorageSelectedItems();if(!items.length)return;
  officekitStorage.busy=true;officekitStorage.moving=true;officekitStorageRender();
  const outcomes=[],byId=new Map(items.map(item=>[item.id,item]));let error=null;
  try{
    // Plans hold at most 200 items; larger selections run as consecutive plans.
    for(const chunk of officekitStorageChunks(items.map(item=>item.id))){
      officekitStorageSetStatus(`Moving to Trash… ${outcomes.length.toLocaleString()} of ${items.length.toLocaleString()}`);
      const ids=new Set(chunk);
      const plan=officekitStorageValidatePlan(await officekitStorageRequest('/api/storage-cleanup-plans',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scanId:officekitStorage.scan,candidateIds:chunk})}),ids);
      const result=officekitStorageValidateOutcome(await officekitStorageNative()('storage_cleanup_apply',{planId:plan.id}),plan);
      outcomes.push(...result.items);
    }
  }catch(caught){error=caught;}
  officekitStorage.busy=false;officekitStorage.moving=false;
  if(!outcomes.length){officekitStorageRender();officekitStorageSetStatus(error?.message||'Nothing was moved. Check again.',true);return;}
  const freeBefore=officekitStorage.report.volumes[0]?.availableBytes||0;
  const moved=outcomes.filter(item=>item.status==='moved'),cleaned=outcomes.filter(item=>item.status==='cleaned'),skipped=outcomes.filter(item=>['skipped','failed'].includes(item.status));
  // What was moved or cleared leaves the result, so the totals and the next selection reflect the disk.
  const gone=new Set([...moved,...cleaned].map(item=>item.id));
  officekitStorage.report={...officekitStorage.report,candidates:officekitStorage.report.candidates.filter(item=>!gone.has(item.id))};
  for(const id of gone)officekitStorage.selected.delete(id);
  const groups=new Map();
  for(const outcome of [...moved,...cleaned]){const item=byId.get(outcome.id);if(!item)continue;const entry=groups.get(item.group)||{bytes:0,tool:false,count:0};entry.bytes+=outcome.sizeBytes;entry.count+=1;entry.tool=entry.tool||outcome.status==='cleaned';groups.set(item.group,entry);}
  officekitStorage.done={trashBytes:officekitStorageSum(moved),moved:moved.length,count:moved.length+cleaned.length,groups,skipped:skipped.length,kept:skipped.filter(item=>/no other copy/.test(item.message)).length,freeBefore,error:error?.message||null,emptied:false};
  officekitStorage.view='done';officekitStorageRender();}
function officekitStorageDone() {
  const done=officekitStorage.done,nodes=[];if(!done)return nodes;
  const card=officekitStorageNode('div','','ok-storage-done');card.setAttribute('role','status');card.id='storage-done';
  const top=officekitStorageNode('div','','ok-storage-done-top');const copy=officekitStorageNode('div');
  copy.append(officekitStorageNode('h2',done.emptied?'Trash emptied':`${officekitStorageBytes(done.trashBytes)} moved to Trash`),
    officekitStorageNode('p',done.emptied?`${officekitStorageBytes(done.trashBytes)} is free again.`:`${officekitStorageCount(done.count,'item')} from ${officekitStorageCount(done.groups.size,'group')}. Nothing was deleted, so you can still put any of them back.`));
  top.append(officekitStorageNode('span','✓','ok-storage-tick'),copy);card.append(top);
  if(!done.emptied){const note=officekitStorageNode('div','','ok-storage-card ok-storage-hint');note.append(officekitStorageNode('b','The space comes back when the Trash is emptied.'),officekitStorageNode('span',` Free space now: ${officekitStorageBytes(done.freeBefore)} → ${officekitStorageBytes(done.freeBefore+done.trashBytes)} after emptying.`));card.append(note);}
  nodes.push(card);
  const rows=officekitStorageNode('div','','ok-storage-rows');
  for(const [group,entry]of done.groups){
    const row=officekitStorageNode('div','','ok-storage-row');row.append(officekitStorageNode('span','✓','ok-storage-ok'),officekitStorageText2(officekitStorageGroupCopy[group].label,entry.tool?'Package tools clear their own caches; this can’t be put back':''),officekitStorageNode('span',entry.tool&&!entry.bytes?'Cleared':officekitStorageBytes(entry.bytes),'ok-storage-size'));rows.append(row);
  }
  nodes.push(rows);
  if(done.skipped)nodes.push(officekitStorageNode('p',`${officekitStorageCount(done.skipped,'item was','items were')} left where they were${done.kept?` (${done.kept} kept because no other copy was left)`:''}: they changed, were in use or could not be moved.`,'ok-storage-warning'));
  if(done.error)nodes.push(officekitStorageNode('p',done.error,'ok-storage-warning'));
  if(!done.emptied){
    const restore=officekitStorageNode('p','','ok-storage-hint is-center');
    // Restore from Trash may be left out of a release profile; then the Finder route is named instead.
    if(typeof officekitOpenDirectFileTool==='function'&&(typeof officekitReleaseAllowsTool!=='function'||officekitReleaseAllowsTool('trash_restore')))restore.append(officekitStorageLink('Put items back (Restore from Trash)',()=>officekitOpenDirectFileTool('trash_restore'),'storage-restore'));
    else restore.append(officekitStorageNode('span','To put items back, open the Trash in Finder and choose Put Back.'));
    nodes.push(restore);
    // The approved Restore-from-Trash disclosure (S06): what OfficeKit keeps so items can be put back.
    if(done.moved&&typeof officekitTrashDisclosure==='function')nodes.push(officekitTrashDisclosure(false));
  }
  return nodes;
}
async function officekitStorageEmptyTrash() {
  const done=officekitStorage.done;if(!done||officekitStorage.busy)return;
  officekitStorage.busy=true;officekitStorageFooter();officekitStorageSetStatus('Emptying the Trash…');
  try{const result=await officekitStorageNative()('storage_trash_empty');if(result?.state!=='emptied')officekitStorageInvalid();done.emptied=true;officekitStorage.busy=false;officekitStorageRender();}
  catch(error){officekitStorage.busy=false;officekitStorageFooter();officekitStorageSetStatus(error?.message||'The Trash could not be emptied.',true);}
}
