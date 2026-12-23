/* Storage analyser & cleaner (UI/UX item 9; storage cleanup upgrade, docs/hld/storage-cleanup.md).
   The page opens on the last result: a disk bar, how much can be freed right now, safe groups pre-selected and
   "Your files" (old downloads, duplicate files, similar photos) never pre-selected. Safe cache folders are deleted
   (one confirmation, the space comes back at once); your files go to the Trash. Cache folders can be freed while the
   rest of the disk is still being checked, and a Space map shows where the space went.
   Scans are native-authorised; cleanup sends opaque IDs only. OfficeKit never deletes anything on its own. */
const officekitStorage = { busy:false, scan:null, status:null, report:null, selected:new Set(), expanded:new Set(), showAll:new Set(),
  keepRule:'oldest', keepFolder:'', keepOverride:new Map(), similarIndex:0, seenSets:new Set(), view:'loading', done:null,
  focusGroup:null, pollToken:0, activity:null, olderThanDays:90, folderName:'', moving:false,
  mode:'clean', mapPath:[], mapFocus:null, early:null, confirmed:null, cleanupRevision:0, freed:null };
const officekitStorageCategories = Object.freeze({ applications:'Applications', documents:'Documents', media:'Photos & media', developer:'Developer data', caches:'Caches', system:'System', other:'Other', unclassified:'Unclassified', available:'Available' });
const officekitStorageGroupIds = Object.freeze(['xcode','browser','app-caches','package-caches','logs','assistant','build','downloads','duplicates','similar',
  'claude-history','android-emulators','android-images','ios-runtimes','ios-unavailable','leftovers']);
const officekitStorageSafeGroups = Object.freeze(['xcode','browser','app-caches','package-caches','logs','assistant','build']);
/* Safe groups made of cache folders that are deleted for good. */
const officekitStorageDeleteGroups = Object.freeze(['xcode','browser','app-caches','package-caches','logs','assistant','build']);
/* Your files, Claude session history first (storage-system-data mock frame 2). Never pre-selected. */
const officekitStorageYourGroups = Object.freeze(['claude-history','downloads','duplicates','similar']);
/* The headline's "more in your files" figure counts what the engine summary counts (Claude history is left out). */
const officekitStorageHeadlineYourGroups = Object.freeze(['downloads','duplicates','similar']);
/* Developer devices: emulators, system images and simulators. Slow to get back, so never pre-selected or counted as safe. */
const officekitStorageDeviceGroups = Object.freeze(['android-emulators','android-images','ios-runtimes','ios-unavailable']);
/* Removed by Xcode's own tool (method tool), with a measured size. */
const officekitStorageSimulatorGroups = Object.freeze(['ios-runtimes','ios-unavailable']);
const officekitStorageLeftoverGroups = Object.freeze(['leftovers']);
const officekitStorageGroupCopy = Object.freeze({
  xcode:{label:'Xcode',color:'developer'}, browser:{label:'Browser caches',color:'caches'}, 'app-caches':{label:'App caches',color:'caches'},
  'package-caches':{label:'Package caches',color:'developer'}, logs:{label:'Logs',color:'system'}, assistant:{label:'AI assistant caches',color:'developer'},
  build:{label:'Project build files',color:'developer'}, downloads:{label:'Old downloads',color:'documents'},
  duplicates:{label:'Duplicate files',color:'documents'}, similar:{label:'Similar photos',color:'media'},
  'claude-history':{label:'Claude session history',color:'developer'}, 'android-emulators':{label:'Android emulators',color:'developer'},
  'android-images':{label:'Android system images',color:'developer'}, 'ios-runtimes':{label:'iOS simulator runtimes',color:'developer'},
  'ios-unavailable':{label:'Unavailable simulators',color:'developer'}, leftovers:{label:'Old macOS installers',color:'applications'} });
/* The read-only System Data list (report.systemData). */
const officekitStorageSystemIds = Object.freeze(['swap','app-data','system-temp','toolchains','macos','snapshots','updates']);
/* Engine bounds (engine_storage_cleaner.py): report candidates, early cache candidates, and the Space map tree. */
// Matches MAX_CANDIDATES in engine_storage_cleaner.py (a Python test reads this line and compares).
const officekitStorageMaxCandidates = 10481;
const officekitStorageMaxUnitCandidates = 3000;
const officekitStorageTreeChildren = 12;
const officekitStorageTreeNodes = 2000;
const officekitStorageTreeDepth = 8;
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
const officekitStorageCandidateKeys=['id','name','path','category','sizeBytes','modifiedAt','createdAt','method','eligible','reason','impact','group','safe','unit','setId','keep','best','fileCount','freshCount'];
function officekitStorageValidateCandidate(item) {
  if(!officekitStorageExact(item,officekitStorageCandidateKeys)||!officekitStorageId(item.id)||!officekitStorageText(item.name,1024)||!officekitStorageText(item.path)||!['downloads','duplicates','similar',...Object.keys(officekitStorageCategories)].includes(item.category)||!officekitStorageNumber(item.sizeBytes)||!Number.isFinite(item.modifiedAt)||!(item.createdAt===null||Number.isFinite(item.createdAt))||!['trash','unsupported','delete','tool'].includes(item.method)||typeof item.eligible!=='boolean'||!officekitStorageText(item.reason)||!officekitStorageText(item.impact)||item.eligible&&item.method==='unsupported'
    ||!officekitStorageGroupIds.includes(item.group)||typeof item.safe!=='boolean'||item.safe!==officekitStorageSafeGroups.includes(item.group)||!officekitStorageText(item.unit,256)||!(item.setId===null||/^[a-f0-9]{1,64}$/.test(item.setId))||typeof item.keep!=='boolean'||typeof item.best!=='boolean'
    ||(item.setId===null)!==!['duplicates','similar'].includes(item.group)||item.best&&!item.keep
    // Only cache folders are deleted, and only they count the files inside them. A cache folder whose files were all
    // used today is shown but not offered (method unsupported); it still reports those fresh files.
    ||item.method==='delete'&&!officekitStorageDeleteGroups.includes(item.group)||!officekitStorageNumber(item.fileCount)||!officekitStorageNumber(item.freshCount)||(item.fileCount||item.freshCount)&&!(['delete','unsupported'].includes(item.method)&&officekitStorageDeleteGroups.includes(item.group)))officekitStorageInvalid();
  return item;
}
/* The Space map tree: bounded depth, children and node count; the cleanable part never exceeds the size. */
function officekitStorageValidateTree(roots) {
  if(!Array.isArray(roots)||roots.length>256)officekitStorageInvalid();
  let count=0;const stack=roots.map(node=>[node,0]);
  while(stack.length){
    const [node,depth]=stack.pop();count+=1;
    if(count>officekitStorageTreeNodes||depth>officekitStorageTreeDepth||!officekitStorageExact(node,['name','path','sizeBytes','cleanableBytes','category','children'])||!officekitStorageText(node.name,512)||!(node.path===null||officekitStorageText(node.path)&&node.path.startsWith('/'))
      ||!officekitStorageNumber(node.sizeBytes)||!officekitStorageNumber(node.cleanableBytes)||node.cleanableBytes>node.sizeBytes||!officekitStorageLegend.some(([id])=>id===node.category)||!Array.isArray(node.children)||node.children.length>officekitStorageTreeChildren+1||node.path===null&&node.children.length)officekitStorageInvalid();
    for(const child of node.children)stack.push([child,depth+1]);
  }
  return roots;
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
/* What else is System Data: read-only rows; a size the check could not reach is null, never a guess. */
function officekitStorageValidateSystemData(items) {
  if(!Array.isArray(items)||items.length>8||new Set(items.map(item=>item?.id)).size!==items.length)officekitStorageInvalid();
  for(const item of items)if(!officekitStorageExact(item,['id','label','sizeBytes','note','partial'])||!officekitStorageSystemIds.includes(item.id)||!officekitStorageText(item.label,128)||!(item.sizeBytes===null||officekitStorageNumber(item.sizeBytes))||!officekitStorageText(item.note,256)||typeof item.partial!=='boolean')officekitStorageInvalid();
  return items;
}
function officekitStorageValidateReport(report) {
  if(!officekitStorageExact(report,['scope','volumes','categories','logicalBytes','candidates','coverage','complete','entriesScanned','tools','mutationSupported','limitations','largestFiles','largestFolders','tree','systemData'])||!['system','home','folder'].includes(report.scope)||!officekitStorageNumber(report.logicalBytes)||!officekitStorageNumber(report.entriesScanned)||typeof report.complete!=='boolean'||typeof report.mutationSupported!=='boolean'||!Array.isArray(report.volumes)||report.volumes.length>256||!Array.isArray(report.candidates)||report.candidates.length>officekitStorageMaxCandidates||!Array.isArray(report.coverage)||report.coverage.length>256||!Array.isArray(report.tools)||report.tools.length>6||!Array.isArray(report.limitations)||report.limitations.some(item=>!officekitStorageText(item)))officekitStorageInvalid();
  officekitStorageValidateLargest(report.largestFiles,true);officekitStorageValidateLargest(report.largestFolders,false);officekitStorageValidateTree(report.tree);officekitStorageValidateSystemData(report.systemData);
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
  if(!officekitStorageExact(scan,['id','state','progress','entriesScanned','candidateCount','candidateBytes','report','error','startedAt','checkedAt','groups','safeReady','phase','safeCandidates'])||!officekitStorageId(scan.id)||!['queued','running','ready','cancelled','failed'].includes(scan.state)||!officekitStorageNumber(scan.progress)||scan.progress>100||!officekitStorageNumber(scan.entriesScanned)||!officekitStorageNumber(scan.candidateCount)||!officekitStorageNumber(scan.candidateBytes)||!(scan.error===null||officekitStorageText(scan.error))||!Number.isFinite(scan.startedAt)||!(scan.checkedAt===null||Number.isFinite(scan.checkedAt))||!Array.isArray(scan.groups)||scan.groups.length>officekitStorageGroupIds.length||typeof scan.safeReady!=='boolean'||!['caches','disk','extras','done'].includes(scan.phase)
    ||!Array.isArray(scan.safeCandidates)||scan.safeCandidates.length>officekitStorageMaxUnitCandidates||scan.safeCandidates.length&&(!scan.safeReady||!['queued','running'].includes(scan.state)))officekitStorageInvalid();
  for(const item of scan.safeCandidates)if(officekitStorageValidateCandidate(item).method!=='delete')officekitStorageInvalid();
  if(new Set(scan.safeCandidates.map(item=>item.id)).size!==scan.safeCandidates.length)officekitStorageInvalid();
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
  const expected=new Set(plan.items.map(item=>item.id));for(const item of result.items)if(!officekitStorageExact(item,['id','status','sizeBytes','message'])||!expected.delete(item.id)||!['moved','deleted','cleaned','skipped','failed'].includes(item.status)||!officekitStorageNumber(item.sizeBytes)||!officekitStorageText(item.message))officekitStorageInvalid();return result;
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
  const result=[],byGroup=new Map();
  for(const item of report?.candidates||[]){if(!byGroup.has(item.group))byGroup.set(item.group,[]);byGroup.get(item.group).push(item);}
  for(const id of [...officekitStorageSafeGroups,...officekitStorageDeviceGroups,...officekitStorageYourGroups,...officekitStorageLeftoverGroups]){
    const items=byGroup.get(id)||[];if(!items.length)continue;
    const eligible=items.filter(item=>item.eligible),freeable=eligible.filter(item=>!(item.setId&&item.keep));
    const units=officekitStorageUnits(items);
    result.push({id,section:officekitStorageGroupSection(id),label:officekitStorageGroupCopy[id].label,color:officekitStorageGroupCopy[id].color,items,eligible,size:officekitStorageSum(freeable),units,sub:officekitStorageGroupSub(id,units,items)});
  }
  return result;
}
/* The collapsed System Data line: the first four labels in their own case (macOS, Time Machine), then "N more". */
function officekitStorageSystemSummary(items) {
  const labels=items.slice(0,4).map(item=>item.label);
  return items.length>4?`${labels.join(', ')} and ${items.length-4} more`:officekitStorageList(labels);
}
/* Open or close one expandable row (a group's review list, or the System Data list), then render. */
function officekitStorageToggleExpanded(id) {
  if(officekitStorage.expanded.has(id))officekitStorage.expanded.delete(id);else officekitStorage.expanded.add(id);
  officekitStorageRender();
}
/* The results section a group is listed in: safe, devices, yours or leftovers. */
function officekitStorageGroupSection(id) {
  return officekitStorageSafeGroups.includes(id)?'safe':officekitStorageDeviceGroups.includes(id)?'devices':officekitStorageLeftoverGroups.includes(id)?'leftovers':'yours';
}
function officekitStorageGroupSub(id,units,items) {
  const now=Date.now()/1000;
  if(id==='xcode'){
    const kinds=[['DerivedData',units.filter(unit=>unit.label.startsWith('DerivedData')).length],['device support',units.filter(unit=>/device support/.test(unit.label)).length],['simulator caches',units.filter(unit=>unit.label.startsWith('Simulator')).length]];
    return kinds.filter(([,count])=>count).map(([name,count])=>name==='device support'?`device support (${officekitStorageCount(count,'version')})`:name==='DerivedData'&&count>1?`DerivedData (${officekitStorageCount(count,'project')}, oldest ${officekitStorageAge(now-Math.min(...units.map(unit=>unit.newest))).replace(' ago','')})`:name).join(', ')||officekitStorageNames(units);
  }
  if(id==='browser')return `${officekitStorageNames(units)} · logins, history and cookies stay`;
  if(id==='logs')return 'App and diagnostic logs in your Library · nothing needs them to run';
  if(id==='assistant')return `${officekitStorageNames(units)} · past sessions can’t be resumed`;
  if(id==='build')return `node_modules, target and caches in ${officekitStorageCount(units.length,'project')}`;
  if(id==='downloads')return `Not opened or changed in ${officekitStorage.olderThanDays}+ days · ${officekitStorageCount(items.length,'item')} (folders count as one)`;
  if(id==='duplicates')return `Exact copies · ${officekitStorageCount(units.length,'set')} · one copy of each is always kept`;
  if(id==='similar')return `Bursts and near-copies · ${officekitStorageCount(units.length,'set')} in Pictures, Desktop, Downloads`;
  if(id==='claude-history')return `Transcripts in ${officekitStorageCount(units.length,'project')} · memory notes are kept`;
  if(id==='android-emulators')return `${officekitStorageCount(units.length,'emulator')} · go to the Trash`;
  if(id==='android-images')return `${officekitStorageNames(units)} · go to the Trash`;
  if(id==='ios-runtimes')return `${officekitStorageNames(units)} · Xcode deletes them for good`;
  if(id==='ios-unavailable')return `${items[0]?.name||'Simulators'} whose runtime is gone · Xcode deletes them`;
  if(id==='leftovers')return 'Installers left in Applications · go to the Trash';
  return officekitStorageNames(units);
}
function officekitStorageTotals(report,groups=officekitStorageGroups(report)) {
  return {safe:groups.filter(group=>group.section==='safe').reduce((sum,group)=>sum+officekitStorageSum(group.eligible.filter(item=>item.method!=='tool')),0),
    yours:groups.filter(group=>officekitStorageHeadlineYourGroups.includes(group.id)).reduce((sum,group)=>sum+group.size,0)};
}
/* Ticked groups that need a warning under their row before anything is confirmed (mock frame 2). */
function officekitStorageWarnings(items) {
  const warnings=[];
  if(items.some(item=>item.group==='claude-history'))warnings.push({group:'claude-history',text:'Past Claude sessions can’t be resumed or searched after this. Memory notes stay. The session running now is kept.'});
  const ticked=items.filter(item=>item.group==='ios-runtimes'),runtimes=[...new Set(ticked.map(item=>item.unit))];
  const size=officekitStorageBytes(officekitStorageSum(ticked));
  if(runtimes.length)warnings.push({group:'ios-runtimes',text:`${officekitStorageList(runtimes)} ${runtimes.length===1?'is':'are'} ${size} to download again to get back (Xcode › Settings › Components).`});
  return warnings;
}
/* Xcode's own removal: a simulator runtime or the unavailable simulators, measured, deleted for good. */
function officekitStorageIsSimulator(item) { return item.method==='tool'&&officekitStorageSimulatorGroups.includes(item.group); }
function officekitStorageSelectedItems() {
  return (officekitStorage.report?.candidates||[]).filter(item=>officekitStorage.selected.has(item.id));
}
/* Deleted for good (cache folders, Docker's own prune) versus moved to the Trash (everything else). */
function officekitStorageIsPermanent(item) { return item.method==='delete'||item.method==='tool'; }
/* The primary button's words follow the selection (mock frame 1). */
function officekitStorageActionLabel(items) {
  if(!items.length)return 'Clean up';
  const permanent=items.filter(officekitStorageIsPermanent),trash=items.filter(item=>!officekitStorageIsPermanent(item)),bytes=officekitStorageBytes(officekitStorageSum(items));
  // Docker's own prune has no measured size: "Free 0 B" would undersell it.
  if(!officekitStorageSum(items))return 'Clean up';
  if(!trash.length)return `Free ${bytes}`;
  if(!permanent.length)return `Move ${bytes} to Trash`;
  return `Clean up ${bytes}`;
}
/* While the check runs, only cache folders can be cleaned; after it, anything ready. */
function officekitStorageCanClean(items,status=officekitStorage.status) {
  if(!items.length)return false;
  if(status?.state==='ready')return true;
  return !!officekitStorage.early&&['queued','running'].includes(status?.state)&&status.safeReady&&items.every(item=>item.method==='delete');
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
  // A segmented toggle (not counted by the Button Limit): the cleanup list or the Space map of the same check.
  const toggle=officekitStorageNode('span','','ok-segmented ok-storage-modes');toggle.id='storage-modes';toggle.setAttribute('role','group');toggle.setAttribute('aria-label','View');
  for(const [mode,label]of [['clean','Clean up'],['map','Space map']]){
    const option=officekitStorageNode('button',label,'ok-segment');option.type='button';option.id=`storage-mode-${mode}`;option.dataset.inlineAction='true';
    option.onclick=()=>officekitStorageSetMode(mode);toggle.append(option);
  }
  head.append(metaText,metaLink,toggle);
  const body=officekitStorageNode('div','','ok-storage-body');body.id='storage-body';
  const footer=officekitStorageNode('div','','ok-storage-footer');footer.id='storage-footer';footer.hidden=true;
  const status=officekitStorageNode('span','','ok-storage-bar-status');status.id='storage-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  const primary=officekitStorageNode('button','Move to Trash','btn btn-primary');primary.type='button';primary.id='storage-primary';primary.dataset.officekitAction='true';primary.onclick=()=>officekitStoragePrimary();
  footer.append(status,primary);
  root.append(head,body,footer,officekitStorageDialog('storage-confirm','Delete caches?','Cancel','Delete and clean up',()=>officekitStorageMove(officekitStorage.confirmed)),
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
function officekitStorageSetMode(mode) {
  if(!['clean','map'].includes(mode)||officekitStorage.mode===mode)return;
  officekitStorage.mode=mode;officekitStorage.mapFocus=null;officekitStorageRender();
  if(mode==='map')document.querySelector('#storage-map .ok-storage-block')?.focus?.();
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
  officekitStorage.scan=scan.id;officekitStorage.status=scan;officekitStorage.early=null;
  if(scan.state==='failed'||!scan.report){officekitStorage.view='message';officekitStorage.message=scan.error||'The check could not finish. No files were changed.';officekitStorageRender();return;}
  // The engine leaves out of the finished report what was already cleaned while the check ran.
  officekitStorage.report=scan.report;officekitStorage.done=null;
  officekitStorage.mapPath=[];officekitStorage.mapFocus=null;if(!scan.report.tree.length)officekitStorage.mode='clean';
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
  const token=++officekitStorage.pollToken;officekitStorage.busy=true;officekitStorage.asked=false;
  try{
    while(token===officekitStorage.pollToken){
      // The cache folders are asked for once, as soon as the fast pass has measured them.
      const ask=!officekitStorage.early&&!officekitStorage.asked,revision=officekitStorage.cleanupRevision;
      const scan=officekitStorageValidateScan(await officekitStorageRequest(`/api/storage-scans/${encodeURIComponent(id)}${ask?'?candidates=safe':''}`));
      if(token!==officekitStorage.pollToken)return;
      // Read before a cleanup finished, it can still list what that cleanup deleted: ask again.
      if(revision!==officekitStorage.cleanupRevision)continue;
      officekitStorage.status=scan;
      if(ask&&scan.safeReady)officekitStorage.asked=true;
      if(ask&&scan.safeCandidates.length)officekitStorageStartEarly(scan);
      // The engine's own progress stays 0 until the end, so the strip shows the page bar's estimate: an empty
      // percent would draw an indeterminate bar that restarts on every poll.
      officekitStorage.activity?.update({phase:'Checking',progress:scan.entriesScanned,total:null,percent:scan.progress||officekitStorageEstimate(scan),insights:[{label:'Can be freed safely',value:officekitStorageBytes(officekitStorageCheckingSafe(scan))}]});
      if(['ready','cancelled','failed'].includes(scan.state)){
        officekitStorage.busy=false;
        if(scan.state!=='ready')officekitStorageEndEarly();
        if(scan.state==='cancelled'){officekitStorage.view=officekitStorage.report?'results':'message';officekitStorage.message='Check stopped. Nothing was changed.';officekitStorageRender();officekitStorageSetStatus('Check stopped.');}
        else officekitStorageShowResult(scan);
        officekitStorage.activity?.finish({state:scan.state==='ready'?'complete':scan.state==='cancelled'?'cancelled':'failed',phase:scan.state==='ready'?'Complete':'Stopped',summary:scan.state==='ready'?`${officekitStorageBytes(officekitStorageTotals(scan.report).safe)} can be freed safely`:'Check stopped',percent:100});
        officekitStorage.activity=null;return;
      }
      // The early view holds checkboxes: only its elapsed line changes between polls, so focus is never lost.
      if(officekitStorage.view==='checking'){if(officekitStorage.early&&document.getElementById('storage-early'))officekitStorageEarlyTick();else officekitStorageRender();}
      await new Promise(resolve=>setTimeout(resolve,600));
    }
  }catch(error){
    officekitStorage.busy=false;officekitStorageEndEarly();officekitStorage.view=officekitStorage.report?'results':'message';officekitStorage.message=error?.message||'The check could not finish.';officekitStorageRender();
    officekitStorage.activity?.finish({state:'failed',phase:'Could not complete',summary:officekitStorage.message});officekitStorage.activity=null;
  }
}
/* Fast pass done: the measured cache folders can be freed while the rest of the disk is checked (mock frame 2). */
function officekitStorageStartEarly(scan) {
  officekitStorage.early={scanId:scan.id,previous:officekitStorage.report,freedBytes:0};
  officekitStorage.report={early:true,candidates:scan.safeCandidates};
  officekitStorage.selected=officekitStoragePreselect(officekitStorage.report);officekitStorage.showAll=new Set();
  if(officekitStorage.view==='checking')officekitStorageRender();
}
/* A check that stops or fails puts back the last finished result. */
function officekitStorageEndEarly() {
  if(!officekitStorage.early)return;
  officekitStorage.report=officekitStorage.early.previous;officekitStorage.early=null;officekitStorage.selected=new Set();
}
function officekitStorageFoundSafe(scan) {
  return (scan?.groups||[]).filter(group=>officekitStorageSafeGroups.includes(group.id)).reduce((sum,group)=>sum+group.sizeBytes,0);
}
/* While the early view is up, the strip says what its headline says (what is left after an early cleanup). */
function officekitStorageCheckingSafe(scan) {
  return officekitStorage.early&&officekitStorage.report?.early?officekitStorageTotals(officekitStorage.report).safe:officekitStorageFoundSafe(scan);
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
  const early=view==='checking'&&!!officekitStorage.early;
  metaLink.hidden=!officekitStorageHasNative()||view==='loading'||officekitStorage.moving;
  if(view==='checking'){metaText.textContent=early?'Checking the rest of the disk… · ':'Checking… · ';metaLink.textContent='Stop';}
  else{const checkedAt=officekitStorage.status?.checkedAt;metaText.textContent=checkedAt?`Checked ${officekitStorage.folderName?`${officekitStorage.folderName} `:''}${officekitStorageAgo(Date.now()/1000-checkedAt)} · `:'';metaLink.textContent='Check now';}
  // The Space map needs a finished check with a folder tree.
  const modes=document.getElementById('storage-modes'),mapReady=view==='results'&&!!officekitStorage.report?.tree?.length;
  modes.hidden=!mapReady;if(!mapReady&&view!=='done')officekitStorage.mode='clean';
  for(const mode of ['clean','map'])document.getElementById(`storage-mode-${mode}`).setAttribute('aria-pressed',String(officekitStorage.mode===mode));
  if(view==='loading'){body.replaceChildren(officekitStorageNode('p','Opening the last check…','ok-storage-hint'));footer.hidden=true;return;}
  if(view==='message'){body.replaceChildren(officekitStorageNode('p',officekitStorage.message||'','ok-storage-hint'));footer.hidden=true;return;}
  if(early){body.replaceChildren(...officekitStorageEarly());footer.hidden=false;officekitStorageFooter();return;}
  // The header (Checking… · Stop) and the activity strip already say a check runs: no footer with nothing to do.
  if(view==='checking'){body.replaceChildren(...officekitStorageChecking());footer.hidden=true;primary.hidden=true;officekitStorageSetStatus('');return;}
  if(view==='done'){body.replaceChildren(...officekitStorageDone());footer.hidden=false;officekitStorageFooter();return;}
  if(officekitStorage.mode==='map'&&typeof officekitStorageMapView==='function'){body.replaceChildren(...officekitStorageMapView());footer.hidden=false;officekitStorageFooter();return;}
  body.replaceChildren(...officekitStorageResults());footer.hidden=false;officekitStorageFooter();
}
/* The safe groups, ready while the disk walk carries on; your files appear when the check finishes. */
function officekitStorageEarly() {
  const report=officekitStorage.report,groups=officekitStorageGroups(report),nodes=[];
  const big=officekitStorageNode('div','','ok-storage-big');big.id='storage-early';
  const text=officekitStorageNode('span','','ok-storage-big-text');
  const elapsed=officekitStorageNode('span','');elapsed.id='storage-early-elapsed';
  text.append(officekitStorageNode('span','of caches can be freed right now. '),elapsed);
  big.append(officekitStorageNode('span',officekitStorageBytes(officekitStorageTotals(report,groups).safe),'ok-storage-big-n'),text);nodes.push(big);
  if(officekitStorage.early.freedBytes)nodes.push(officekitStorageNode('p',`✓ ${officekitStorageBytes(officekitStorage.early.freedBytes)} freed so far.`,'ok-storage-hint is-ok'));
  const list=groups.filter(group=>group.section==='safe');
  if(list.length){
    nodes.push(officekitStorageSection('safe','SAFE','Deleted now · rebuilt automatically when needed'));
    const rows=officekitStorageNode('div','','ok-storage-rows');rows.id='storage-groups-safe';for(const group of list)rows.append(...officekitStorageGroupRows(group));nodes.push(rows);
  }
  nodes.push(officekitStorageSection('review','YOUR FILES','Appear when the check finishes'));
  elapsed.textContent=officekitStorageEarlyText();
  return nodes;
}
function officekitStorageEarlyText() {
  const scan=officekitStorage.status;
  return `Still checking your files, duplicates and the space map (${officekitStorageElapsed(scan?Date.now()/1000-scan.startedAt:0)} so far).`;
}
function officekitStorageEarlyTick() {
  const node=document.getElementById('storage-early-elapsed');if(node)node.textContent=officekitStorageEarlyText();
}
function officekitStorageSection(kind,tag,hint) {
  const heading=officekitStorageNode('div','','ok-storage-sec');heading.append(officekitStorageNode('span',tag,`ok-storage-tag is-${kind}`),officekitStorageNode('span',hint));return heading;
}
/* A check's progress estimated from its elapsed time against the two-minute bound: 4–95%, never done before it is. */
function officekitStorageEstimate(scan) {
  const elapsed=scan?Date.now()/1000-scan.startedAt:0;
  return Math.min(95,Math.max(4,Math.round(elapsed/officekitStorageTypicalSeconds*100)));
}
function officekitStorageChecking() {
  const scan=officekitStorage.status,elapsed=scan?Date.now()/1000-scan.startedAt:0;
  const card=officekitStorageNode('div','','ok-storage-card');
  const top=officekitStorageNode('div','','ok-storage-disk-top');top.append(officekitStorageNode('b','Checking this Mac'),officekitStorageNode('span',`${officekitStorageElapsed(elapsed)} so far · usually about ${Math.round(officekitStorageTypicalSeconds/60)} min`));
  const progress=officekitStorageNode('div','','ok-storage-progress');progress.setAttribute('role','progressbar');progress.setAttribute('aria-label','Checking storage');
  const fill=officekitStorageNode('i');const percent=officekitStorageEstimate(scan);fill.style.width=`${percent}%`;progress.setAttribute('aria-valuenow',String(percent));progress.append(fill);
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
  const groups=officekitStorageGroups(report),totals=officekitStorageTotals(report,groups);
  const disk=officekitStorageDisk(report,totals.safe);if(disk)nodes.push(disk);
  const big=officekitStorageNode('div','','ok-storage-big');big.id='storage-headline';
  const text=officekitStorageNode('span','','ok-storage-big-text');
  const deletes=report.candidates.some(item=>item.method==='delete');
  text.append(officekitStorageNode('span',deletes?'can be freed right now':'can be freed safely'));
  if(totals.yours>0){text.append(officekitStorageNode('span',', and '),officekitStorageNode('b',officekitStorageBytes(totals.yours)),officekitStorageNode('span',' more in your files once you’ve checked them.'));}
  else text.append(officekitStorageNode('span','.'));
  text.append(officekitStorageNode('small',deletes?'Safe caches are deleted, so the space comes back at once; apps rebuild them. Your files go to the Trash.':totals.safe?'Hatched in the bar above. Nothing is removed until you confirm.':'Nothing is removed until you confirm.'));
  big.append(officekitStorageNode('span',officekitStorageBytes(totals.safe),'ok-storage-big-n'),text);nodes.push(big);
  const sections=[['safe','safe','SAFE'],['devices','dev','DEVELOPER DEVICES'],['yours','review','YOUR FILES']];
  for(const [section,kind,tag]of sections)nodes.push(...officekitStorageSectionNodes(groups,section,kind,tag,()=>officekitStorageSectionHint(section,groups,deletes)));
  nodes.push(...officekitStorageSystemData(report.systemData||[]));
  nodes.push(...officekitStorageSectionNodes(groups,'leftovers','review','LEFTOVERS',()=>officekitStorageSectionHint('leftovers',groups,deletes)));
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
function officekitStorageSectionNodes(groups,section,kind,tag,hint) {
  const list=groups.filter(group=>group.section===section);if(!list.length)return [];
  const rows=officekitStorageNode('div','','ok-storage-rows');rows.id=`storage-groups-${section}`;
  for(const group of list)rows.append(...officekitStorageGroupRows(group));
  // Rows can tick items as they render (an opened Similar photos set), so the hint is read after them.
  const heading=officekitStorageSection(kind,tag,typeof hint==='function'?hint():hint);heading.id=`storage-sec-${section}`;
  return [heading,rows];
}
/* A section heading follows the ticks (mock storage-cleanup-labels): what cleaning does, and
   "N of M selected · size" once a row in it is ticked; "Off by default" while none is. */
function officekitStorageSectionHint(section,groups,deletes) {
  const list=groups.filter(group=>group.section===section);
  const ids=new Set(list.map(group=>group.id));
  const items=officekitStorageSelectedItems().filter(item=>ids.has(item.group));
  const ticked=new Set(items.map(item=>item.group)).size,one=ticked===1;
  const does={safe:deletes?(ticked?'deleted now, rebuilt automatically when needed':'Deleted now · rebuilt automatically when needed'):(ticked?'rebuilt automatically when needed':'Rebuilt automatically when needed'),
    devices:`slow to get back if you need ${one?'it':'them'} again`,
    yours:`${one?'goes':'go'} to the Trash, so you can put ${one?'it':'them'} back`,
    leftovers:`${one?'goes':'go'} to the Trash`}[section];
  if(!ticked)return section==='safe'?does:`Off by default · ${does}`;
  const count=list.length===1?'Selected':ticked===list.length?`All ${list.length} selected`:`${ticked} of ${list.length} selected`;
  return `${count} · ${officekitStorageBytes(officekitStorageSum(items))} · ${does}`;
}
/* Other System Data: read-only, collapsed until Show (a list-row action, not counted). */
function officekitStorageSystemLabel(item) {
  if(item.sizeBytes===null)return 'Could not be measured';
  return `${item.partial?'≥ ':''}${officekitStorageBytes(item.sizeBytes)}`;
}
function officekitStorageSystemData(items) {
  if(!items.length)return [];
  const open=officekitStorage.expanded.has('system-data'),total=items.reduce((sum,item)=>sum+(item.sizeBytes||0),0);
  const heading=officekitStorageSection('info','OTHER SYSTEM DATA',`About ${officekitStorageBytes(total)} · macOS manages this, it can’t be cleaned here`);
  const rows=officekitStorageNode('div','','ok-storage-rows');rows.id='storage-system-data';
  const toggle=()=>officekitStorageToggleExpanded('system-data');
  if(open)for(const item of items){
    const row=officekitStorageNode('div','','ok-storage-row');row.id=`storage-system-${item.id}`;
    row.append(officekitStorageDot('system'),officekitStorageText2(item.label,item.note),officekitStorageNode('span',officekitStorageSystemLabel(item),'ok-storage-size'));rows.append(row);
  }
  const last=officekitStorageNode('div','','ok-storage-row');
  last.append(officekitStorageNode('span','','ok-storage-spacer'),officekitStorageText2(open?officekitStorageCount(items.length,'item'):officekitStorageSystemSummary(items),''),officekitStorageRowAction(open?'Hide':'Show',toggle,'storage-system-toggle'));
  rows.append(last);
  return [heading,rows];
}
function officekitStorageCheckbox(id,state,label,onchange) {
  const input=officekitStorageNode('input','','ok-storage-check');input.type='checkbox';input.id=id;input.checked=state.checked;input.indeterminate=state.mixed;input.disabled=state.disabled||officekitStorage.moving;input.setAttribute('aria-label',label);input.onchange=()=>onchange(input.checked);return input;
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
    officekitStorageRowAction(open?'Hide':'Review',()=>officekitStorageToggleExpanded(group.id),`storage-review-${group.id}`));
  // Ticked Claude history or an iOS runtime: what it costs, shown under the row at once (mock frame 2).
  const head=[row,...officekitStorageWarnings(chosen).map(warning=>{const line=officekitStorageNode('p',warning.text,'ok-storage-warn');line.id=`storage-warning-${warning.group}`;line.setAttribute('role','note');return line;})];
  if(!open)return head;
  if(group.id==='duplicates')return [...head,...officekitStorageDuplicateRows(group)];
  if(group.id==='similar')return [...head,...officekitStorageSimilarRows(group)];
  return [...head,...officekitStorageUnitRows(group)];
}
function officekitStorageUnitRows(group) {
  const rows=[],all=officekitStorage.showAll.has(group.id),shown=all?group.units:group.units.slice(0,3),now=Date.now()/1000;
  const tool=group.items.some(item=>item.method==='tool');
  for(const unit of shown){
    const row=officekitStorageNode('div','','ok-storage-row is-sub');const eligible=unit.items.some(item=>item.eligible);
    // Simulator items are tool items with a measured size; only Docker's prune is an unmeasured tool cache.
    const toolUnit=unit.items.every(item=>item.method==='tool'&&!officekitStorageIsSimulator(item));
    const detail=toolUnit?`${officekitStorageToolName(unit.label)} clears its own cache; this can’t be put back`:officekitStorageUnitDetail(group,unit,eligible,now);
    row.append(officekitStorageCheckbox(`storage-unit-${group.id}-${rows.length}`,officekitStorageCheckState(unit.items),unit.label,checked=>{officekitStorageSetSelection(unit.items,checked);officekitStorageRender();}),
      officekitStorageText2(toolUnit?`${officekitStorageToolName(unit.label)} cache`:unit.label,detail),officekitStorageNode('span',toolUnit?'Not measured':officekitStorageBytes(unit.size),'ok-storage-size'));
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
  const folders=group.items.some(item=>item.method==='delete');
  const own=officekitStorageGroupHint(group.id);
  const hint=officekitStorageNode('p',own?own:folders?'Each folder is emptied for good. Files an app has open or changed in the last 24 hours are kept.':tool?'Things used in the last 7 days are unticked, because they’d only be rebuilt straight away. Package tool caches are cleared for good, so they are never ticked for you.':'Things used in the last 7 days are unticked, because they’d only be rebuilt straight away.','ok-storage-hint is-sub');
  rows.push(hint);return rows;
}
/* The note under an opened developer-device, Claude or leftover group. */
function officekitStorageGroupHint(id) {
  return {'claude-history':'Only session transcripts move to the Trash, one by one, so you can put them back. Memory notes and sessions used in the last 24 hours stay.',
    'android-emulators':'Each emulator moves to the Trash with its settings file. A running emulator is kept. Android Studio can create it again.',
    'android-images':'Each image moves to the Trash. Android Studio downloads it again when an emulator needs it.',
    'ios-runtimes':'Xcode removes the runtime for good. Get it back in Xcode › Settings › Components.',
    'ios-unavailable':'Xcode removes simulators whose runtime is no longer installed, for good.',
    leftovers:'Installers move to the Trash. An installer owned by the system is listed but can’t be moved from here.'}[id]||'';
}
/* One review row's second line: a cache folder's files and what is kept, else when it was last used. */
function officekitStorageUnitDetail(group,unit,eligible,now) {
  if(officekitStorageSimulatorGroups.includes(group.id))return eligible?`Xcode deletes it for good · last used ${officekitStorageAge(now-unit.newest)}`:'Xcode can’t remove this one';
  if(group.id==='android-images')return `${unit.items[0].reason}${eligible?'':' · can’t be moved from here'}`;
  if(group.id==='android-emulators')return eligible?`Last used ${officekitStorageAge(now-unit.newest)}`:'Can’t be moved from here';
  if(group.id==='claude-history')return eligible?`Sessions last changed ${officekitStorageAge(now-unit.newest)}`:'Can’t be moved from here';
  if(group.id==='leftovers')return eligible?`Goes to the Trash · added ${officekitStorageAge(now-unit.newest)}`:'Owned by the system · can’t be moved from here';
  // A cache folder whose files were all used today is not offered (method unsupported) but still names them.
  const folders=unit.items.filter(item=>item.method==='delete'||item.method==='unsupported'&&item.freshCount>0);
  if(folders.length){
    const files=folders.reduce((sum,item)=>sum+item.fileCount,0),fresh=folders.reduce((sum,item)=>sum+item.freshCount,0);
    if(!eligible)return fresh&&!files?`${officekitStorageCount(fresh,'file')} changed today, kept`:'In use — kept';
    return `${officekitStorageCount(files,'file')}${fresh?` · ${officekitStorageCount(fresh,'file')} changed today, kept`:''} · last changed ${officekitStorageAge(now-unit.newest)}`;
  }
  if(!eligible)return 'Used in the last 7 days · kept, it would only be rebuilt';
  if(group.id==='xcode')return `Last built ${officekitStorageAge(now-unit.newest)}`;
  return `${officekitStorageCount(unit.items.length,'file')} · last changed ${officekitStorageAge(now-unit.newest)}`;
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
/* A Space map folder: the sidecar shows it only if it is a node of this check's tree. */
async function officekitStorageRevealFolder(path) {
  try{await officekitStorageNative()('storage_reveal',{scanId:officekitStorage.scan,nodePath:path});}catch(error){officekitStorageSetStatus(error?.message||'Finder could not show this folder.',true);}
}

/* ---- The one button ---- */
function officekitStorageDoneStatus(done) {
  if(!done)return '';
  if(done.emptied)return `✓ Trash emptied · ${officekitStorageBytes(done.trashBytes)} free again`;
  const parts=[];if(done.freedBytes)parts.push(`${officekitStorageBytes(done.freedBytes)} freed`);if(done.trashBytes)parts.push(`${officekitStorageBytes(done.trashBytes)} in Trash`);
  return `✓ ${parts.join(' · ')||'Cleaned up'}`;
}
function officekitStorageFooter() {
  const primary=document.getElementById('storage-primary'),status=document.getElementById('storage-status');
  if(officekitStorage.view==='done'){
    const done=officekitStorage.done;primary.hidden=!done||done.emptied||!done.trashBytes||!officekitStorageHasNative();primary.disabled=officekitStorage.busy;primary.textContent='Empty Trash…';
    officekitStorageSetStatus(officekitStorageDoneStatus(done));status.classList.add('is-ok');return;
  }
  status.classList.remove('is-ok');
  const items=officekitStorageSelectedItems(),bytes=officekitStorageSum(items);
  primary.hidden=false;primary.disabled=officekitStorage.moving||!officekitStorageHasNative()||!officekitStorageCanClean(items);
  primary.textContent=officekitStorageActionLabel(items);
  if(officekitStorage.moving)return;
  const permanent=officekitStorageSum(items.filter(officekitStorageIsPermanent)),trash=bytes-permanent;
  const groups=new Set(items.map(item=>item.group)).size;
  officekitStorageSetStatus(!items.length?'Nothing selected':permanent&&trash?`${officekitStorageBytes(permanent)} deleted at once · ${officekitStorageBytes(trash)} goes to the Trash`:officekitStorage.expanded.size?`${officekitStorageBytes(bytes)} selected`:`${officekitStorageCount(groups,'group')} selected`);
}
/* Tool candidates carry the tool id as their unit ("docker"). */
function officekitStorageToolName(unit) { return unit?`${unit[0].toUpperCase()}${unit.slice(1)}`:unit; }
function officekitStorageList(names) { return names.length>1?`${names.slice(0,-1).join(', ')} and ${names[names.length-1]}`:names[0]||''; }
/* The one confirmation, shown whenever something is deleted for good (mock frame 3). Only your files: no dialog. */
function officekitStorageConfirmCopy(items) {
  const permanent=items.filter(officekitStorageIsPermanent);if(!permanent.length)return null;
  const deleted=officekitStorageSum(permanent),trash=officekitStorageSum(items)-deleted;
  const names=[...new Set(permanent.filter(item=>item.method==='delete').map(item=>item.group))].map(id=>id==='xcode'?'Xcode data':id==='assistant'?'AI assistant caches':officekitStorageGroupCopy[id].label.toLowerCase());
  const lines=[];
  const subject=officekitStorageList(names);
  if(names.length)lines.push(`${subject[0].toUpperCase()}${subject.slice(1)} ${names.length===1&&!/s$/.test(names[0])?'is':'are'} deleted now, so the space comes back at once. Apps rebuild what they need; the first launch or build may be slower.`);
  const tools=permanent.filter(item=>item.method==='tool'&&!officekitStorageIsSimulator(item)),simulators=permanent.filter(officekitStorageIsSimulator);
  if(tools.length)lines.push(`${officekitStorageList([...new Set(tools.map(item=>officekitStorageToolName(item.unit)))])} clears its own cache.`);
  if(simulators.length)lines.push(`Xcode removes ${officekitStorageList([...new Set(simulators.map(item=>item.group==='ios-unavailable'?'the unavailable simulators':item.unit))])} for good.`);
  // What goes to the Trash is named by group when it is more than your own files (emulators, Claude history…).
  const trashGroups=[...new Set(items.filter(item=>!officekitStorageIsPermanent(item)).map(item=>item.group))];
  const yoursOnly=trashGroups.every(id=>officekitStorageHeadlineYourGroups.includes(id));
  if(trash)lines.push(yoursOnly?`${officekitStorageBytes(trash)} of your files move to the Trash, where you can put them back.`
    :`Moved to the Trash: ${officekitStorageList(trashGroups.map(id=>officekitStorageGroupCopy[id].label))}. You can put them back.`);
  const caches=permanent.length>simulators.length;
  if(simulators.length)return {title:trash?`Clean up ${officekitStorageBytes(deleted+trash)}?`:`Delete ${officekitStorageBytes(deleted)}?`,lines,confirm:trash?'Delete and clean up':'Delete',
    warning:`${caches?'Deleted caches and what Xcode removes':'What Xcode removes'} can’t be put back.${trash?' Trash items can be restored.':''}`};
  return {title:deleted?`Delete ${officekitStorageBytes(deleted)} of caches?`:'Delete caches?',lines,confirm:trash?'Delete and clean up':'Delete',
    warning:'Deleted caches can’t be put back.'};
}
function officekitStoragePrimary() {
  if(officekitStorage.view==='done'){
    const done=officekitStorage.done;if(!done)return;
    document.getElementById('storage-empty-confirm-text').replaceChildren(
      officekitStorageNode('p',`This permanently deletes everything in the Trash, including the ${officekitStorageBytes(done.trashBytes)} moved just now.`),
      officekitStorageNode('p','This can’t be undone.','ok-storage-warning'));
    document.getElementById('storage-empty-confirm').showModal();return;
  }
  const items=officekitStorageSelectedItems();if(!items.length)return;
  const copy=officekitStorageConfirmCopy(items);
  if(copy){
    // The dialog runs exactly what it names, even if the finished check changes the selection while it is open.
    officekitStorage.confirmed={scanId:officekitStorage.scan,ids:items.map(item=>item.id)};
    document.getElementById('storage-confirm-title').textContent=copy.title;
    document.getElementById('storage-confirm-apply').textContent=copy.confirm;
    document.getElementById('storage-confirm-text').replaceChildren(...copy.lines.map(line=>officekitStorageNode('p',line)),officekitStorageNode('p',copy.warning,'ok-storage-warning'));
    document.getElementById('storage-confirm').showModal();return;
  }
  void officekitStorageMove();
}
/* While a batch runs, its count comes from the engine item by item: a batch of large cache folders can take minutes,
   and the line must not sit at "0 of N" meanwhile. A failed poll is ignored; the batch's own result still arrives. */
const officekitStorageProgressMs=400;
function officekitStorageWatchCleanup(planId,report) {
  let stopped=false,timer=null;
  const poll=async()=>{
    if(stopped)return;
    try{const progress=await officekitStorageRequest(`/api/storage-cleanup-plans/${encodeURIComponent(planId)}/execution`);
      if(!stopped)report(progress);}catch{/* not started yet, or already finished */}
    if(!stopped)timer=setTimeout(poll,officekitStorageProgressMs);
  };
  timer=setTimeout(poll,officekitStorageProgressMs);
  return()=>{stopped=true;clearTimeout(timer);};
}
/* What a running cleanup knows: the engine's own answers (current item, bytes freed inside it, finished items), added up
   over the batches a large selection needs. Nothing here is estimated. */
function officekitStorageWork(items,startedAt=Date.now()) {
  return {items,byId:new Map(items.map(item=>[item.id,item])),startedAt,total:items.length,done:0,freed:0,percent:0,phase:'checking',currentId:null,currentBytes:0,
    results:new Map(),batchDone:0,batchFreed:0,planId:null,stopping:false};
}
function officekitStorageWorkReport(work,progress) {
  if(!progress||!Number.isInteger(progress.done)||progress.done<0)return;
  const done=Math.min(work.total,work.batchDone+progress.done);if(done<work.done)return;
  work.done=done;if(Number.isFinite(progress.movedBytes))work.freed=work.batchFreed+Math.max(0,progress.movedBytes);
  if(progress.phase==='checking'||progress.phase==='working')work.phase=progress.phase;
  work.currentId=work.byId.has(progress.currentId)?progress.currentId:null;work.currentBytes=Number.isFinite(progress.currentBytes)?Math.max(0,progress.currentBytes):0;
  for(const item of Array.isArray(progress.items)?progress.items:[])if(work.byId.has(item?.id))work.results.set(item.id,item);
  const current=work.byId.get(work.currentId),inside=current?.sizeBytes?Math.min(1,work.currentBytes/current.sizeBytes):0;
  work.percent=work.total?Math.min(100,Math.round((work.done+inside)/work.total*100)):0;
}
/* One plan's own result is in: the next one counts on from here. */
function officekitStorageWorkBatch(work,outcomes) {
  for(const item of outcomes)work.results.set(item.id,item);
  work.batchDone+=outcomes.length;work.batchFreed+=officekitStorageSum(outcomes);work.done=work.batchDone;work.freed=work.batchFreed;work.currentId=null;work.currentBytes=0;
  work.percent=Math.round(work.done/Math.max(1,work.total)*100);
}
function officekitStorageWorkGroups(work) {
  const groups=new Map(),current=work.byId.get(work.currentId);
  for(const item of work.items){
    const entry=groups.get(item.group)||{id:item.group,total:0,done:0,freed:0,cleaned:0,bytes:0,state:'wait'};groups.set(item.group,entry);
    entry.total+=1;entry.bytes+=item.sizeBytes;const result=work.results.get(item.id);
    if(result){entry.done+=1;entry.freed+=result.sizeBytes;if(['moved','deleted','cleaned'].includes(result.status))entry.cleaned+=1;}
  }
  for(const entry of groups.values()){
    if(current?.group===entry.id){entry.state='run';entry.freed+=work.currentBytes;}
    else if(entry.done===entry.total)entry.state=entry.cleaned?'done':'kept';
  }
  return [...groups.values()];
}
let officekitStorageProgress=()=>{};
async function officekitStorageStopMove() {
  const work=officekitStorage.work;if(!officekitStorage.moving||!work||work.stopping)return;
  work.stopping=true;officekitStorageProgress();
  if(work.planId)await officekitStorageRequest(`/api/storage-cleanup-plans/${encodeURIComponent(work.planId)}/execution`,{method:'DELETE'}).catch(()=>{});
}
function officekitStorageChunks(ids,size=officekitStoragePlanLimit) {
  const chunks=[];for(let index=0;index<ids.length;index+=size)chunks.push(ids.slice(index,index+size));return chunks;
}
/* "Deleted · 4 files in use kept · 2 changed today kept" → in use 4, changed today 2. */
function officekitStorageKeptCount(message,pattern) { const match=pattern.exec(message||'');return match?Number(match[1].replace(/,/g,''))||0:0; }
function officekitStorageInUseKept(message) { return officekitStorageKeptCount(message,/([\d,]+) files? in use kept/); }
function officekitStorageFreshKept(message) { return officekitStorageKeptCount(message,/([\d,]+) changed today kept/); }
function officekitStorageFailedKept(message) { return officekitStorageKeptCount(message,/([\d,]+) could not be deleted/); }
/* A confirmed run takes the dialog's own list; if any of it is gone, nothing runs and the person chooses again. */
function officekitStorageMoveItems(confirmed) {
  if(!confirmed)return officekitStorageSelectedItems();
  officekitStorage.confirmed=null;const ids=new Set(confirmed.ids);
  const items=(officekitStorage.report?.candidates||[]).filter(item=>ids.has(item.id));
  return confirmed.scanId===officekitStorage.scan&&items.length===ids.size?items:null;
}
async function officekitStorageMove(confirmed=null) {
  if(officekitStorage.moving)return;
  const items=officekitStorageMoveItems(confirmed);
  if(!items){officekitStorageRender();officekitStorageSetStatus('Something changed since you confirmed. Nothing was deleted.',true);return;}
  if(!officekitStorageCanClean(items))return;
  const early=officekitStorage.early,scanId=officekitStorage.scan,permanentOnly=items.every(officekitStorageIsPermanent);
  officekitStorage.moving=true;const work=officekitStorage.work=officekitStorageWork(items);officekitStorageRender();
  const outcomes=[],byId=new Map(items.map(item=>[item.id,item]));let error=null;
  try{
    // Plans hold at most 200 items; larger selections run as consecutive plans.
    for(const chunk of officekitStorageChunks(items.map(item=>item.id))){
      officekitStorageSetStatus(`${permanentOnly?'Deleting caches…':'Cleaning up…'} ${outcomes.length.toLocaleString()} of ${items.length.toLocaleString()}`);
      if(work.stopping)break;
      const ids=new Set(chunk);
      const plan=officekitStorageValidatePlan(await officekitStorageRequest('/api/storage-cleanup-plans',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scanId,candidateIds:chunk})}),ids);
      if(work.stopping)break;
      work.planId=plan.id;
      const label=done=>`${permanentOnly?'Deleting caches…':'Cleaning up…'} ${(outcomes.length+Math.min(done,chunk.length)).toLocaleString()} of ${items.length.toLocaleString()}`;
      const stopWatching=officekitStorageWatchCleanup(plan.id,progress=>{officekitStorageWorkReport(work,progress);officekitStorageSetStatus(label(work.done-work.batchDone));officekitStorageProgress();
        // Cancel pressed before the engine had started this plan: ask again now that it answers.
        if(work.stopping&&progress&&progress.stopRequested===false)void officekitStorageRequest(`/api/storage-cleanup-plans/${encodeURIComponent(plan.id)}/execution`,{method:'DELETE'}).catch(()=>{});});
      let applied;try{applied=await officekitStorageNative()('storage_cleanup_apply',{planId:plan.id});}finally{stopWatching();}
      const result=officekitStorageValidateOutcome(applied,plan);
      outcomes.push(...result.items);officekitStorageWorkBatch(work,result.items);officekitStorageProgress();officekitStorage.cleanupRevision+=1;
    }
  }catch(caught){error=caught;}
  officekitStorage.moving=false;officekitStorage.work=null;
  if(!outcomes.length){officekitStorageRender();officekitStorageSetStatus(error?.message||(work.stopping?'Stopped. Nothing was cleaned up.':'Nothing was cleaned up. Check again.'),!work.stopping);return;}
  const notReached=item=>item.message==='Stopped before this item.',reached=new Set(outcomes.filter(item=>!notReached(item)).map(item=>item.id));
  const unreached=items.filter(item=>!reached.has(item.id)),stopped=unreached.length;
  const moved=outcomes.filter(item=>item.status==='moved'),deleted=outcomes.filter(item=>item.status==='deleted'),cleaned=outcomes.filter(item=>item.status==='cleaned'),skipped=outcomes.filter(item=>['skipped','failed'].includes(item.status)&&item.message!=='Stopped before this item.');
  // What was moved, deleted or cleared leaves the result (the engine drops it from the check too), so the totals reflect the disk.
  const gone=new Set([...moved,...deleted,...cleaned].map(item=>item.id));
  for(const id of gone)officekitStorage.selected.delete(id);
  // The check may have stopped, failed or finished meanwhile: what was cleaned leaves whatever result is shown now.
  const current=officekitStorage.report;
  if(current)officekitStorage.report={...current,candidates:current.candidates.filter(item=>!gone.has(item.id))};
  const freedBytes=officekitStorageSum(deleted),failed=deleted.reduce((sum,item)=>sum+officekitStorageFailedKept(item.message),0);
  // Everything freed on this check so far: its disk figures were measured before any of it.
  if(officekitStorage.freed?.scanId!==scanId)officekitStorage.freed={scanId,bytes:0};
  officekitStorage.freed.bytes+=freedBytes;
  // Cleaned during the check: stay on it; the finished result follows.
  if(early&&officekitStorage.early===early&&officekitStorage.view==='checking'){
    early.freedBytes+=freedBytes;officekitStorageRender();
    const notes=[skipped.length?`${officekitStorageCount(skipped.length,'folder was','folders were')} kept: in use, changed or could not be deleted.`:'',failed?`${officekitStorageCount(failed,'file')} could not be deleted.`:'',error?.message||''].filter(Boolean);
    if(notes.length)officekitStorageSetStatus(notes.join(' '),!!error||!!failed);
    return;
  }
  const groups=new Map();
  for(const outcome of [...deleted,...moved,...cleaned]){
    const item=byId.get(outcome.id);if(!item)continue;
    const entry=groups.get(item.group)||{bytes:0,deleted:false,moved:false,tool:false,inUse:0,fresh:0,failed:0};
    entry.bytes+=outcome.sizeBytes;entry.inUse+=officekitStorageInUseKept(outcome.message);entry.fresh+=officekitStorageFreshKept(outcome.message);entry.failed+=officekitStorageFailedKept(outcome.message);
    entry[outcome.status==='deleted'?'deleted':outcome.status==='moved'?'moved':'tool']=true;groups.set(item.group,entry);
  }
  const shownFreed=(early?.freedBytes||0)+freedBytes,volume=current&&current!==early?.previous?current.volumes?.[0]:null;
  const keptGroups=new Map();
  if(work.stopping)for(const item of unreached){const entry=keptGroups.get(item.group)||{count:0,bytes:0};entry.count+=1;entry.bytes+=item.sizeBytes;keptGroups.set(item.group,entry);}
  officekitStorage.done={trashBytes:officekitStorageSum(moved),freedBytes:shownFreed,moved:moved.length,count:gone.size,groups,skipped:skipped.length,stopped:work.stopping?stopped:0,keptGroups,stayed:skipped.slice(0,5).map(item=>({name:byId.get(item.id)?.name||'',message:item.message})),
    kept:skipped.filter(item=>/no other copy/.test(item.message)).length,freeBefore:volume?volume.availableBytes+officekitStorage.freed.bytes-shownFreed:null,error:error?.message||null,emptied:false};
  officekitStorage.view='done';officekitStorageRender();
}
/* The heading of a finished cleanup. Nothing removed is not a success, and a stopped one says so. */
function officekitStorageDoneTitle(done) {
  if(done.emptied)return {ok:true,title:'Trash emptied'};
  const stopped=done.stopped?'Stopped. ':'';
  if(done.freedBytes)return {ok:true,title:`${stopped}${officekitStorageBytes(done.freedBytes)} freed`};
  if(done.trashBytes)return {ok:true,title:`${stopped}${officekitStorageBytes(done.trashBytes)} moved to Trash`};
  return done.count?{ok:true,title:`${stopped}Cleaned up`}:{ok:false,title:`${stopped}Nothing was cleaned up`};
}
function officekitStorageDoneRowText(entry,group='') {
  if(entry.tool&&!entry.deleted&&!entry.moved&&officekitStorageSimulatorGroups.includes(group))return 'Removed by Xcode; this can’t be put back';
  if(entry.tool&&!entry.deleted&&!entry.moved)return 'Cleared by its own tool; this can’t be put back';
  if(entry.deleted){
    const kept=[entry.inUse?`${officekitStorageCount(entry.inUse,'file')} in use`:'',entry.fresh?`${entry.fresh.toLocaleString()} changed today`:''].filter(Boolean);
    const failed=entry.failed?` · ${officekitStorageCount(entry.failed,'file')} could not be deleted`:'';
    return `${kept.length?`Deleted · ${kept.join(' and ')} ${(entry.inUse||0)+(entry.fresh||0)===1?'was':'were'} kept`:'Deleted'}${failed}`;
  }
  return 'Moved to the Trash';
}
function officekitStorageDone() {
  const done=officekitStorage.done,nodes=[];if(!done)return nodes;
  const card=officekitStorageNode('div','','ok-storage-done');card.setAttribute('role','status');card.id='storage-done';
  const top=officekitStorageNode('div','','ok-storage-done-top');const copy=officekitStorageNode('div');
  const title=done.emptied?'Trash emptied':done.freedBytes?`${officekitStorageBytes(done.freedBytes)} freed`:done.trashBytes?`${officekitStorageBytes(done.trashBytes)} moved to Trash`:'Cleaned up';
  const text=done.emptied?`${officekitStorageBytes(done.trashBytes)} is free again.`
    // No disk figures from this check (it stopped or failed during the cleanup): the count stands in for them.
    :done.freedBytes?`${done.freeBefore===null?`${officekitStorageCount(done.count,'item')} cleaned up.`:`Free space ${officekitStorageBytes(done.freeBefore)} → ${officekitStorageBytes(done.freeBefore+done.freedBytes)}.`}${done.trashBytes?` ${officekitStorageBytes(done.trashBytes)} of your files are in the Trash.`:''}`
    :done.trashBytes?`${officekitStorageCount(done.count,'item')} from ${officekitStorageCount(done.groups.size,'group')}. Nothing was deleted, so you can still put any of them back.`:`${officekitStorageCount(done.count,'item')} cleaned up.`;
  copy.append(officekitStorageNode('h2',title),officekitStorageNode('p',text));
  top.append(officekitStorageNode('span','✓','ok-storage-tick'),copy);card.append(top);
  if(!done.emptied&&done.trashBytes&&!done.freedBytes){const note=officekitStorageNode('div','','ok-storage-card ok-storage-hint');note.append(officekitStorageNode('b','The space comes back when the Trash is emptied.'));if(done.freeBefore!==null)note.append(officekitStorageNode('span',` Free space now: ${officekitStorageBytes(done.freeBefore)} → ${officekitStorageBytes(done.freeBefore+done.trashBytes)} after emptying.`));card.append(note);}
  nodes.push(card);
  const rows=officekitStorageNode('div','','ok-storage-rows');
  for(const [group,entry]of done.groups){
    const row=officekitStorageNode('div','','ok-storage-row');row.append(officekitStorageNode('span','✓','ok-storage-ok'),officekitStorageText2(officekitStorageGroupCopy[group].label,officekitStorageDoneRowText(entry,group)),officekitStorageNode('span',entry.tool&&!entry.bytes?'Cleared':officekitStorageBytes(entry.bytes),'ok-storage-size'));rows.append(row);
  }
  if(rows.children.length)nodes.push(rows);
  if(done.skipped)nodes.push(officekitStorageNode('p',`${officekitStorageCount(done.skipped,'item was','items were')} left where they were${done.kept?` (${done.kept} kept because no other copy was left)`:''}: they changed, were in use or could not be removed.`,'ok-storage-warning'));
  if(done.error)nodes.push(officekitStorageNode('p',done.error,'ok-storage-warning'));
  if(!done.emptied&&done.moved){
    const restore=officekitStorageNode('p','','ok-storage-hint is-center');
    // Restore from Trash may be left out of a release profile; then the Finder route is named instead.
    if(typeof officekitOpenDirectFileTool==='function'&&(typeof officekitReleaseAllowsTool!=='function'||officekitReleaseAllowsTool('trash_restore')))restore.append(officekitStorageLink('Put items back (Restore from Trash)',()=>officekitOpenDirectFileTool('trash_restore'),'storage-restore'));
    else restore.append(officekitStorageNode('span','To put items back, open the Trash in Finder and choose Put Back.'));
    nodes.push(restore);
    // The approved Restore-from-Trash disclosure (S06): what OfficeKit keeps so items can be put back.
    if(typeof officekitTrashDisclosure==='function')nodes.push(officekitTrashDisclosure(false));
  }
  return nodes;
}
async function officekitStorageEmptyTrash() {
  const done=officekitStorage.done;if(!done||officekitStorage.busy)return;
  officekitStorage.busy=true;officekitStorageFooter();officekitStorageSetStatus('Emptying the Trash…');
  try{const result=await officekitStorageNative()('storage_trash_empty');if(result?.state!=='emptied')officekitStorageInvalid();done.emptied=true;officekitStorage.busy=false;officekitStorageRender();}
  catch(error){officekitStorage.busy=false;officekitStorageFooter();officekitStorageSetStatus(error?.message||'The Trash could not be emptied.',true);}
}
