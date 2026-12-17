import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source=fs.readFileSync('assets/officekit-storage.js','utf8');
const context=vm.createContext({Intl,Date,Set,Map,console});
vm.runInContext(source,context);
const base={sizeBytes:20,modifiedAt:100,createdAt:null,method:'trash',eligible:true,reason:'Old download',impact:'Review personal file.',setId:null,keep:false,best:false,fileCount:0,freshCount:0};
const candidate={...base,id:'candidate-1',name:'old.zip',path:'/Users/demo/Downloads/old.zip',category:'downloads',group:'downloads',safe:false,unit:'old.zip'};
const volume={path:'/',capacityBytes:1000,usedBytes:800,availableBytes:200,logicalBytes:20,categories:[{id:'documents',sizeBytes:20},{id:'unclassified',sizeBytes:780},{id:'available',sizeBytes:200}],logicalCategories:[{id:'documents',sizeBytes:20}],unclassifiedUsedBytes:780,categoryBasis:'allocated-estimate'};
const largestFile={path:candidate.path,name:candidate.name,sizeBytes:20,fileCount:1,modifiedAt:100,createdAt:null,partial:false};
const report={scope:'system',volumes:[volume],categories:[{id:'documents',sizeBytes:20}],logicalBytes:20,candidates:[candidate],coverage:[{path:'/',state:'partial',reason:'Permission denied.',inaccessibleCount:1}],complete:false,entriesScanned:2,tools:[{id:'docker',available:true,cleanupSupported:false,reason:'Remote context excluded.',cachePath:null,impact:null,usage:[]}],mutationSupported:true,limitations:['Category estimates.'],largestFiles:[largestFile],largestFolders:[{...largestFile,path:'/Users/demo/Downloads',name:'Downloads',partial:true}],tree:[{name:'/',path:'/',sizeBytes:20,cleanableBytes:20,category:'documents',children:[{name:'Downloads',path:'/Users/demo/Downloads',sizeBytes:20,cleanableBytes:20,category:'documents',children:[]}]}],systemData:[]};
const scan=(extra={})=>({id:'scan-1',state:'ready',progress:100,entriesScanned:2,candidateCount:1,candidateBytes:20,report,error:null,startedAt:1,checkedAt:2,groups:[{id:'downloads',count:1,sizeBytes:20}],safeReady:true,phase:'done',safeCandidates:[],...extra});
const clone=value=>structuredClone(value);
const plain=value=>JSON.parse(JSON.stringify(value));
const state=()=>vm.runInContext('officekitStorage',context);
const item=(id,group,extra={})=>({...base,id,name:`${id}.bin`,path:`/Users/demo/${id}.bin`,category:'caches',group,safe:['xcode','browser','app-caches','package-caches','logs','assistant','build'].includes(group),unit:group,...extra});

test('storage DTO accepts the grouped report, partial coverage and capacity-reconciling estimates',()=>{
  assert.equal(context.officekitStorageValidateReport(report),report);
  assert.equal(context.officekitStorageValidateScan(scan()).report,report);
  assert.equal(context.officekitStorageValidateReport({...clone(report),scope:'folder'}).scope,'folder');
  const linux=clone(report);linux.mutationSupported=false;linux.candidates[0].eligible=false;linux.candidates[0].method='unsupported';assert.equal(context.officekitStorageValidateReport(linux),linux);
});
test('storage rejects corrupt capacity, duplicate IDs, unknown groups and unsafe response additions',()=>{
  const invalid=[];let value=clone(report);value.volumes[0].capacityBytes=999;invalid.push(value);
  value=clone(report);value.candidates.push({...candidate});invalid.push(value);
  value=clone(report);value.tools[0].command=['rm','-rf'];invalid.push(value);
  value=clone(report);value.candidates[0].sizeBytes=-1;invalid.push(value);
  value=clone(report);value.candidates[0].group='system';invalid.push(value);
  value=clone(report);value.candidates[0].safe=true;invalid.push(value);
  value=clone(report);value.candidates[0].setId='abc';invalid.push(value);
  value=clone(report);value.candidates[0]={...item('d1','duplicates',{category:'duplicates'}),setId:null};invalid.push(value);
  value=clone(report);value.candidates[0]={...item('s1','similar',{category:'similar',setId:'ab12'}),best:true,keep:false};invalid.push(value);
  value=clone(report);value.candidates[0].path='x'.repeat(5000);invalid.push(value);
  for(const entry of invalid)assert.throws(()=>context.officekitStorageValidateReport(entry),/inconsistent/);
  assert.throws(()=>context.officekitStorageValidateScan(scan({report:null})),/inconsistent/);
  assert.throws(()=>context.officekitStorageValidateScan(scan({checkedAt:null})),/inconsistent/);
  assert.throws(()=>context.officekitStorageValidateScan(scan({groups:[{id:'secrets',count:1,sizeBytes:1}]})),/inconsistent/);
  assert.throws(()=>context.officekitStorageValidateScan({...scan(),path:'/Users/demo'}),/inconsistent/);
});
test('safe groups are pre-selected; your files, recent items and permanent tool caches never are',()=>{
  const items=[item('x1','xcode'),item('a1','app-caches'),item('n1','package-caches',{method:'tool',category:'developer'}),item('n2','package-caches'),
    item('r1','build',{eligible:false,reason:'Used in the last 7 days'}),item('o1','downloads',{category:'downloads'}),
    item('d1','duplicates',{category:'duplicates',setId:'aa',keep:true}),item('d2','duplicates',{category:'duplicates',setId:'aa'}),
    item('s1','similar',{category:'similar',setId:'bb',keep:true,best:true}),item('s2','similar',{category:'similar',setId:'bb'})];
  items.push(item('b1','browser',{method:'delete',fileCount:3}),item('l1','logs',{method:'delete',fileCount:1}));
  const chosen=plain([...context.officekitStoragePreselect({candidates:items})].sort());
  assert.deepEqual(chosen,['a1','b1','l1','n2','x1']);
  assert.equal(context.officekitStorageIsSafe(items[0]),true);
  assert.equal(context.officekitStorageIsSafe(items[4]),false);
  assert.equal(context.officekitStorageIsSafe(items[5]),false);
});
test('groups are listed SAFE first, then YOUR FILES, and kept copies never count as freeable',()=>{
  const items=[item('o1','downloads',{category:'downloads',sizeBytes:50}),item('x1','xcode',{sizeBytes:30}),
    item('d1','duplicates',{category:'duplicates',setId:'aa',keep:true,sizeBytes:100}),item('d2','duplicates',{category:'duplicates',setId:'aa',sizeBytes:100})];
  const groups=context.officekitStorageGroups({candidates:items});
  assert.deepEqual(plain(groups.map(group=>[group.id,group.section,group.size])),[['xcode','safe',30],['downloads','yours',50],['duplicates','yours',100]]);
  assert.deepEqual({...context.officekitStorageTotals({candidates:items})},{safe:30,yours:150});
});
test('the Keep rule picks the oldest, the newest, or the copy in a chosen folder',()=>{
  const members=[{id:'a',path:'/Users/demo/Desktop/a.mov',createdAt:300,modifiedAt:300},{id:'b',path:'/Users/demo/Movies/a.mov',createdAt:100,modifiedAt:100},{id:'c',path:'/Users/demo/Downloads/a.mov',createdAt:200,modifiedAt:200}];
  assert.equal(context.officekitStorageKeeper(members,'oldest').id,'b');
  assert.equal(context.officekitStorageKeeper(members,'newest').id,'a');
  assert.equal(context.officekitStorageKeeper(members,'folder','/Users/demo/Downloads').id,'c');
  assert.equal(context.officekitStorageKeeper(members,'folder','/Users/demo/Nowhere').id,'b','falls back to the oldest copy');
  assert.equal(context.officekitStorageKeeper(members,'folder','/Users/demo/Down').id,'b','a folder prefix is not a folder');
  assert.equal(context.officekitStorageKeeper([],'oldest'),null);
});
test('selecting a duplicate set never selects the copy that is kept',()=>{
  const items=[item('d1','duplicates',{category:'duplicates',setId:'aa',createdAt:10,keep:true}),item('d2','duplicates',{category:'duplicates',setId:'aa',createdAt:20}),item('d3','duplicates',{category:'duplicates',setId:'aa',createdAt:30})];
  vm.runInContext('officekitStorage.keepRule="oldest";officekitStorage.keepFolder="";officekitStorage.keepOverride=new Map();officekitStorage.selected=new Set();',context);
  state().report={candidates:items};
  context.officekitStorageSetSelection(items,true);
  assert.deepEqual([...state().selected].sort(),['d2','d3']);
  state().keepOverride.set('aa','d3');context.officekitStorageDropKept('duplicates');
  assert.deepEqual([...state().selected],['d2'],'choosing Keep this drops that copy from the selection');
  assert.equal(context.officekitStorageCheckState(items).checked,false);
  context.officekitStorageSetSelection(items,true);
  assert.deepEqual([...state().selected].sort(),['d1','d2']);
});
test('similar photos keep BEST unless a person chooses another',()=>{
  const items=[item('s1','similar',{category:'similar',setId:'bb'}),item('s2','similar',{category:'similar',setId:'bb',keep:true,best:true})];
  vm.runInContext('officekitStorage.keepOverride=new Map();officekitStorage.selected=new Set();',context);
  assert.equal(context.officekitStorageKeepers({candidates:items},'similar').get('bb'),'s2');
  state().report={candidates:items};context.officekitStorageSetSelection(items,true);
  assert.deepEqual([...state().selected],['s1']);
});
test('cleanup plan pins exact eligible individual selection and estimate',()=>{
  const plan={id:'plan-1',expiresAt:Date.now()/1000+300,items:[candidate],estimatedBytes:20,impact:'Move to Trash.'};
  assert.equal(context.officekitStorageValidatePlan(plan,new Set(['candidate-1'])),plan);
  assert.throws(()=>context.officekitStorageValidatePlan(plan,new Set(['other'])),/inconsistent/);
  assert.throws(()=>context.officekitStorageValidatePlan({...plan,expiresAt:1},new Set(['candidate-1'])),/inconsistent/);
  assert.throws(()=>context.officekitStorageValidatePlan({...plan,estimatedBytes:21},new Set(['candidate-1'])),/inconsistent/);
});
test('selections larger than a plan run as consecutive plans of at most 200',()=>{
  const ids=Array.from({length:450},(_,index)=>`c${index}`);
  assert.deepEqual(plain(context.officekitStorageChunks(ids).map(chunk=>chunk.length)),[200,200,50]);
  assert.equal(context.officekitStorageChunks([]).length,0);
});
test('partial cleanup results account for every selected item and allow negative measured change',()=>{
  const plan={id:'plan-1',items:[candidate]};const result={id:'plan-1',items:[{id:'candidate-1',status:'skipped',sizeBytes:0,message:'Kept: no other copy of this file is left.'}],movedBytes:0,measuredFreeSpaceChangeBytes:-100,trashOccupancyIncreaseBytes:0,reclaimedBytes:0};
  assert.equal(context.officekitStorageValidateOutcome(result,plan),result);
  assert.throws(()=>context.officekitStorageValidateOutcome({...result,items:[]},plan),/inconsistent/);
  assert.throws(()=>context.officekitStorageValidateOutcome({...result,id:'wrong'},plan),/inconsistent/);
});
test('time labels read as the mock does',()=>{
  assert.equal(context.officekitStorageAgo(30),'just now');
  assert.equal(context.officekitStorageAgo(600),'10 min ago');
  assert.equal(context.officekitStorageAgo(7200),'2 h ago');
  assert.equal(context.officekitStorageAgo(86400*3),'3 days ago');
  assert.equal(context.officekitStorageElapsed(83),'1 min 23 s');
  assert.equal(context.officekitStorageVolumeName({path:'/System/Volumes/Data'}),'Macintosh HD');
  assert.equal(context.officekitStorageVolumeName({path:'/Volumes/Backup'}),'Backup');
});
test('byte labels distinguish missing data from zero',()=>{
  assert.equal(context.officekitStorageBytes(0),'0 B');assert.equal(context.officekitStorageBytes(null),'Unavailable');assert.equal(context.officekitStorageBytes(-1),'Unavailable');assert.match(context.officekitStorageBytes(1234),/1\.2 KB/);
});
test('storage HTTP errors provide recovery and keep the server detail when it is text',async()=>{
  const client=vm.createContext({Intl,Date,Set,Map,officekitApiUrl:path=>path});vm.runInContext(source,client);
  for(const [status,message]of [[401,/expired/],[403,/desktop app/],[404,/Check again/],[409,/changed/],[422,/invalid/]]){
    client.fetch=async()=>({ok:false,status,json:async()=>({detail:[]})});await assert.rejects(client.officekitStorageRequest('/api/storage-cleanup-plans'),message);
  }
  client.fetch=async()=>({ok:false,status:409,json:async()=>({detail:'Keep at least one copy of every file.'})});await assert.rejects(client.officekitStorageRequest('/api/storage-cleanup-plans'),/Keep at least one copy/);
});
test('the page ships with the settings module, opens on the last result and sends opaque IDs only',()=>{
  const html=fs.readFileSync('index.html','utf8');
  assert.match(html,/assets\/officekit-storage\.js/);
  assert.match(html,/assets\/officekit-storage-settings\.js/);
  assert.match(html,/<section id="storage-settings" class="ok-gs-card[^"]*" aria-labelledby="storage-settings-heading">/);
  assert.match(fs.readFileSync('scripts/build-ui-assets.mjs','utf8'),/officekit-storage-settings\.js/);
  assert.match(fs.readFileSync('assets/officekit-files.js','utf8'),/officekitStorageOpen\(action, storageGroup\)/);
  assert.match(source,/\/api\/storage-scans\/latest/);
  assert.match(source,/storage_cleanup_apply',\{planId:plan\.id\}/);
  assert.match(source,/body:JSON\.stringify\(\{scanId,candidateIds:chunk\}\)/);
  assert.match(source,/storage_reveal',\{scanId:officekitStorage\.scan,nodePath:path\}/);
  assert.match(html,/assets\/officekit-storage\.js"><\/script>\n<script src="\.\/assets\/officekit-storage-map\.js/);
  assert.match(fs.readFileSync('scripts/build-ui-assets.mjs','utf8'),/officekit-storage-map\.js/);
  assert.doesNotMatch(source,/innerHTML|window\.confirm|window\.alert|console\.log/);
});

const unit=(id,group,extra={})=>item(id,group,{method:'delete',category:'caches',fileCount:4,...extra});
test('cache folders validate only in delete groups and carry their file counts',()=>{
  const value=clone(report);value.candidates=[unit('b1','browser',{freshCount:1}),unit('l1','logs'),unit('x1','xcode')];
  assert.equal(context.officekitStorageValidateReport(value),value);
  for(const bad of [unit('o1','downloads',{category:'downloads',safe:false}),{...candidate,fileCount:2},{...unit('b2','browser'),fileCount:-1}]){
    const broken=clone(report);broken.candidates=[bad];assert.throws(()=>context.officekitStorageValidateReport(broken),/inconsistent/);
  }
  // Regression: a cache folder whose files were all used today is shown, not offered, and still reports them.
  const busy=clone(report);busy.candidates=[unit('a1','app-caches',{method:'unsupported',eligible:false,sizeBytes:0,fileCount:0,freshCount:4})];
  assert.equal(context.officekitStorageValidateReport(busy),busy,'an unsupported cache folder keeps its fresh-file count');
  const fileWithCounts=clone(report);fileWithCounts.candidates=[{...candidate,method:'unsupported',eligible:false,freshCount:1}];
  assert.throws(()=>context.officekitStorageValidateReport(fileWithCounts),/inconsistent/,'a single file never carries folder counts');
  const outcome={id:'plan-1',items:[{id:'b1',status:'deleted',sizeBytes:20,message:'Deleted · 4 files in use kept · 0 could not be deleted.'}],movedBytes:20,measuredFreeSpaceChangeBytes:20,trashOccupancyIncreaseBytes:0,reclaimedBytes:20};
  assert.equal(context.officekitStorageValidateOutcome(outcome,{id:'plan-1',items:[{id:'b1'}]}),outcome);
  assert.equal(context.officekitStorageInUseKept(outcome.items[0].message),4);
  assert.equal(context.officekitStorageInUseKept('Deleted.'),0);
});
test('the scan carries the fast pass and early cache folders only while it runs',()=>{
  const running=scan({state:'running',report:null,checkedAt:null,safeReady:true,phase:'disk',safeCandidates:[unit('b1','browser')]});
  assert.equal(context.officekitStorageValidateScan(running),running);
  assert.throws(()=>context.officekitStorageValidateScan({...running,safeReady:false}),/inconsistent/,'no early folders before the fast pass');
  assert.throws(()=>context.officekitStorageValidateScan({...running,safeCandidates:[{...candidate}]}),/inconsistent/,'only delete units are early');
  assert.throws(()=>context.officekitStorageValidateScan(scan({safeCandidates:[unit('b1','browser')]})),/inconsistent/,'a finished scan lists none');
  assert.throws(()=>context.officekitStorageValidateScan(scan({phase:'walking'})),/inconsistent/);
  assert.equal(context.officekitStorageValidateScan(scan({groups:'xcode browser app-caches package-caches logs assistant build downloads duplicates similar'.split(' ').map(id=>({id,count:1,sizeBytes:1}))})).groups.length,10);
  // Every group the engine can stream, the six storage-system-data groups included (a literal list, not the page's constant).
  const all='xcode browser app-caches package-caches logs assistant build downloads duplicates similar claude-history android-emulators android-images ios-runtimes ios-unavailable leftovers'.split(' ');
  assert.equal(context.officekitStorageValidateScan(scan({groups:all.map(id=>({id,count:1,sizeBytes:1}))})).groups.length,16);
});
test('the Space map tree is bounded and the cleanable part never exceeds the size',()=>{
  const tree=clone(report.tree);assert.equal(context.officekitStorageValidateTree(tree),tree);
  const node=(extra={})=>({name:'x',path:'/x',sizeBytes:10,cleanableBytes:0,category:'other',children:[],...extra});
  for(const bad of [[node({cleanableBytes:11})],[node({category:'unclassified'})],[node({path:'relative'})],[node({path:null,children:[node()]})],[{...node(),extra:1}],[node({children:Array.from({length:14},()=>node())})]])
    assert.throws(()=>context.officekitStorageValidateTree(bad),/inconsistent/);
  let deep=node();for(let depth=0;depth<9;depth++)deep=node({children:[deep]});
  assert.throws(()=>context.officekitStorageValidateTree([deep]),/inconsistent/,'deeper than the engine builds');
  assert.throws(()=>context.officekitStorageValidateTree([node({children:Array.from({length:13},()=>node({children:Array.from({length:13},()=>node({children:Array.from({length:13},()=>node())}))}))})]),/inconsistent/,'more than 2,000 nodes');
});
test('the button names what happens: Free, Clean up, or Move to Trash',()=>{
  const cache=unit('b1','browser',{sizeBytes:2000000000}),file={...candidate,sizeBytes:300000000};
  assert.equal(context.officekitStorageActionLabel([]),'Clean up');
  assert.equal(context.officekitStorageActionLabel([cache]),'Free 2 GB');
  assert.equal(context.officekitStorageActionLabel([file]),'Move 300 MB to Trash');
  assert.equal(context.officekitStorageActionLabel([cache,file]),'Clean up 2.3 GB');
});
test('one confirmation whenever something is deleted, none for your files only',()=>{
  const cache=unit('b1','browser',{sizeBytes:2000000000}),logs=unit('l1','logs',{sizeBytes:1000000000}),file={...candidate,sizeBytes:300000000};
  assert.equal(context.officekitStorageConfirmCopy([file]),null);
  const mixed=context.officekitStorageConfirmCopy([cache,logs,file]);
  assert.equal(mixed.title,'Delete 3 GB of caches?');assert.equal(mixed.confirm,'Delete and clean up');
  assert.match(mixed.lines[0],/^Browser caches and logs are deleted now/);assert.match(mixed.lines.at(-1),/300 MB of your files move to the Trash/);
  const only=context.officekitStorageConfirmCopy([unit('x1','xcode',{sizeBytes:1000})]);
  assert.equal(only.confirm,'Delete');assert.match(only.lines[0],/^Xcode data is deleted now/);
  const docker=context.officekitStorageConfirmCopy([item('t1','package-caches',{method:'tool',unit:'Docker',sizeBytes:0})]);
  assert.equal(docker.title,'Delete caches?');assert.match(docker.lines[0],/Docker clears its own cache/);
});
test('while the check runs only cache folders can be cleaned, and only after the fast pass',()=>{
  const cache=unit('b1','browser'),running={state:'running',safeReady:true};
  vm.runInContext('officekitStorage.early=null;',context);
  assert.equal(context.officekitStorageCanClean([cache],running),false,'no early view yet');
  vm.runInContext('officekitStorage.early={scanId:"scan-1",previous:null,freedBytes:0};',context);
  assert.equal(context.officekitStorageCanClean([cache],running),true);
  assert.equal(context.officekitStorageCanClean([cache,candidate],running),false,'your files wait for the finished check');
  assert.equal(context.officekitStorageCanClean([cache],{state:'running',safeReady:false}),false);
  assert.equal(context.officekitStorageCanClean([],{state:'ready'}),false);
  assert.equal(context.officekitStorageCanClean([candidate],{state:'ready'}),true);
  context.officekitStorageEndEarly();assert.equal(state().early,null);
});
test('done-state copy: freed, in the Trash, and in-use files kept',()=>{
  assert.equal(context.officekitStorageDoneStatus({freedBytes:31400000000,trashBytes:2300000000}),'✓ 31.4 GB freed · 2.3 GB in Trash');
  assert.equal(context.officekitStorageDoneStatus({freedBytes:5000,trashBytes:0}),'✓ 5 KB freed');
  assert.equal(context.officekitStorageDoneStatus({freedBytes:0,trashBytes:0}),'✓ Cleaned up');
  assert.equal(context.officekitStorageDoneStatus({emptied:true,trashBytes:2000}),'✓ Trash emptied · 2 KB free again');
  assert.equal(context.officekitStorageDoneRowText({deleted:true,inUse:4}),'Deleted · 4 files in use were kept');
  assert.equal(context.officekitStorageDoneRowText({deleted:true,inUse:1}),'Deleted · 1 file in use was kept');
  assert.equal(context.officekitStorageDoneRowText({deleted:true,inUse:0}),'Deleted');
  assert.equal(context.officekitStorageDoneRowText({deleted:true,inUse:1,fresh:2}),'Deleted · 1 file in use and 2 changed today were kept');
  assert.equal(context.officekitStorageDoneRowText({deleted:true,inUse:0,fresh:1}),'Deleted · 1 changed today was kept');
  assert.equal(context.officekitStorageFreshKept('Deleted · 1 file in use kept · 2 changed today kept.'),2);
  assert.equal(context.officekitStorageInUseKept('Deleted · 1 file in use kept · 2 changed today kept.'),1);
  assert.equal(context.officekitStorageDoneRowText({moved:true}),'Moved to the Trash');
  assert.match(context.officekitStorageDoneRowText({tool:true}),/its own tool/);
});
test('group lines name what each new group holds',()=>{
  const units=[{label:'DerivedData · App',newest:0},{label:'DerivedData · Kit',newest:0},{label:'iOS device support · 17.4',newest:0},{label:'Simulator caches',newest:0}];
  assert.match(context.officekitStorageGroupSub('xcode',units,[]),/^DerivedData \(2 projects, oldest .+\), device support \(1 version\), simulator caches$/);
  assert.equal(context.officekitStorageGroupSub('browser',[{label:'Chrome'},{label:'Safari'}],[]),'Chrome, Safari · logins, history and cookies stay');
  assert.match(context.officekitStorageGroupSub('logs',[],[]),/nothing needs them to run/);
  assert.match(context.officekitStorageGroupSub('downloads',[],[candidate]),/^Not opened or changed in \d+\+ days · 1 item \(folders count as one\)$/);
  const now=Date.now()/1000;
  assert.equal(context.officekitStorageUnitDetail({id:'browser'},{items:[unit('b1','browser',{eligible:false})],newest:now},false,now),'In use — kept');
  assert.match(context.officekitStorageUnitDetail({id:'browser'},{items:[unit('b1','browser',{freshCount:2})],newest:now},true,now),/^4 files · 2 files changed today, kept · last changed today$/);
  // A cache folder whose files were all used today is not offered, and still says how many it kept.
  const allFresh=unit('b2','browser',{eligible:false,method:'unsupported',fileCount:0,freshCount:4});
  assert.equal(context.officekitStorageUnitDetail({id:'browser'},{items:[allFresh],newest:now},false,now),'4 files changed today, kept');
});

test('a running check always gives the activity strip a percent, so its bar never restarts on each poll',()=>{
  const now=Date.now()/1000;
  assert.equal(context.officekitStorageEstimate(scan({state:'running',progress:0,startedAt:now})),4,'just started: a visible sliver');
  assert.equal(context.officekitStorageEstimate(scan({state:'running',progress:0,startedAt:now-60})),50,'one minute of two');
  assert.equal(context.officekitStorageEstimate(scan({state:'running',progress:0,startedAt:now-600})),95,'past the bound: never shown as done');
  // The engine reports progress 0 until it finishes; a null percent draws an indeterminate bar that restarts per poll.
  assert.match(source,/percent:scan\.progress\|\|officekitStorageEstimate\(scan\)/);
  // Nothing to do in the footer while checking: the header and the activity strip say it runs.
  assert.match(source,/if\(view==='checking'\)\{body\.replaceChildren\(\.\.\.officekitStorageChecking\(\)\);footer\.hidden=true;/);
});

test('UX-8: while the early view is up, the activity strip shows the headline figure, less what was freed early',()=>{
  const groups=[{id:'xcode',count:2,sizeBytes:500},{id:'downloads',count:1,sizeBytes:900}];
  const previous={early:state().early,report:state().report};
  try{
    state().early=null;state().report=null;
    assert.equal(context.officekitStorageCheckingSafe(scan({state:'running',groups})),500,'before the early view: every safe group found so far');
    state().early={scanId:'scan-1',previous:null,freedBytes:300};
    state().report={early:true,candidates:[item('x1','xcode',{method:'delete',sizeBytes:200})]};
    assert.equal(context.officekitStorageCheckingSafe(scan({state:'running',groups})),200,'the headline figure: 300 B already freed is not counted again');
  }finally{Object.assign(state(),previous);}
});

/* A page with the API and the native bridge stubbed and no DOM: rendering is a no-op and status lines are recorded.
   `apply` answers storage_cleanup_apply with each item's message; `scanAnswers` answers status polls in order. */
function cleanupPage(candidates,{messages={},apply=null,scanAnswers=[],progress=null}={}) {
  const statuses=[],planned=[],scanRequests=[],progressRequests=[],stub=()=>({textContent:'',replaceChildren(){},showModal(){}});
  const page=vm.createContext({Intl,Date,Set,Map,console,officekitApiUrl:path=>path,setTimeout:callback=>setImmediate(callback),clearTimeout:()=>{},
    document:{getElementById:id=>id.startsWith('storage-confirm')?stub():null,createElement:()=>({})}});
  vm.runInContext(source,page);
  page.window={__TAURI__:{core:{invoke(){}}}};
  const plans=new Map(),outcome=plan=>({id:plan.id,items:plan.items.map(item=>({id:item.id,status:'deleted',sizeBytes:item.sizeBytes,message:messages[item.id]||'Deleted.'})),movedBytes:0,measuredFreeSpaceChangeBytes:0,trashOccupancyIncreaseBytes:0,reclaimedBytes:0});
  page.tauriInvoke=()=>async(command,args)=>{const plan=plans.get(args.planId);return apply?apply(()=>outcome(plan)):outcome(plan);};
  page.fetch=async(path,options)=>{
    if(path==='/api/storage-cleanup-plans'){
      const ids=JSON.parse(options.body).candidateIds;planned.push(ids);
      const plan={id:`plan-${planned.length}`,expiresAt:Date.now()/1000+300,items:candidates.filter(item=>ids.includes(item.id)),estimatedBytes:0,impact:'Delete.'};
      plan.estimatedBytes=officekitTestSum(plan.items);plans.set(plan.id,plan);return {ok:true,json:async()=>plan};
    }
    if(path.endsWith('/execution')){
      // Progress polls while a batch runs: answered by `progress`, else "not started yet" (404).
      progressRequests.push(path);const answer=progress?.(path);
      return answer?{ok:true,json:async()=>answer}:{ok:false,status:404,json:async()=>({detail:'Not found'})};
    }
    scanRequests.push(path);const answer=scanAnswers.shift();if(!answer)throw Error('The check could not finish.');
    return {ok:true,json:async()=>await answer()};
  };
  page.officekitStorageSetStatus=(text,error=false)=>statuses.push([text,!!error]);
  return {page,statuses,planned,scanRequests,progressRequests,state:vm.runInContext('officekitStorage',page)};
}
const officekitTestSum=items=>items.reduce((sum,entry)=>sum+entry.sizeBytes,0);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
/* The early view: the fast pass is done, the rest of the disk is still being checked. */
function earlyView(state,candidates,selected,previous=null) {
  Object.assign(state,{scan:'scan-1',status:{id:'scan-1',state:'running',safeReady:true,startedAt:1},early:{scanId:'scan-1',previous,freedBytes:0},
    report:{early:true,candidates},selected:new Set(selected),view:'checking'});
}
const readyReport=candidates=>({...clone(report),candidates});

test('a long cleanup counts item by item instead of sitting at "0 of N" until the batch ends',async()=>{
  // Reported 2026-12-16: "Cleaning up… 0 of 297" for minutes while a 200-item batch of large caches ran.
  const b1=unit('b1','browser'),b2=unit('b2','browser'),x1=unit('x1','xcode');
  let polls=0;
  const answers=[2,999];
  const {page,state,statuses,progressRequests}=cleanupPage([b1,b2,x1],{
    apply:async outcome=>{while(polls<answers.length)await tick();return outcome();},
    progress:path=>{const done=answers[polls];polls+=1;return done===undefined?null:{id:path.split('/')[3],state:'running',done,total:3,movedBytes:0,stopRequested:false};},
  });
  Object.assign(state,{scan:'scan-1',status:{id:'scan-1',state:'ready'},early:null,report:readyReport([b1,b2,x1]),selected:new Set(['b1','b2','x1']),view:'results'});
  await page.officekitStorageMove();
  const lines=statuses.map(([text])=>text);
  assert.ok(lines.includes('Deleting caches… 0 of 3'),'the batch starts at 0');
  assert.ok(lines.includes('Deleting caches… 2 of 3'),lines.join(' | '));
  assert.ok(lines.includes('Deleting caches… 3 of 3'),'a count past the batch is held to its size');
  assert.ok(!lines.some(line=>/999/.test(line)));
  assert.equal(progressRequests[0],'/api/storage-cleanup-plans/plan-1/execution');
  const seen=progressRequests.length;await tick();await tick();
  assert.equal(progressRequests.length,seen,'polling stops once the batch has answered');
});
test('CR 4924437441: the Delete dialog runs exactly what it named, even when the finished check changes the selection',async()=>{
  const b1=unit('b1','browser'),x1=unit('x1','xcode');
  const {page,state,planned,statuses}=cleanupPage([b1,x1]);
  earlyView(state,[b1,x1],['b1']);
  page.officekitStoragePrimary();
  assert.deepEqual(plain(state.confirmed),{scanId:'scan-1',ids:['b1']},'the dialog keeps the list it showed');
  // The check finishes while the dialog is open and ticks every safe group.
  Object.assign(state,{early:null,status:{id:'scan-1',state:'ready'},report:readyReport([b1,x1]),selected:new Set(['b1','x1']),view:'results'});
  await page.officekitStorageMove(state.confirmed);
  assert.deepEqual(plain(planned),[['b1']],'Xcode data was not named, so it is not deleted');
  assert.equal(state.confirmed,null);
  // What the dialog named is gone by the time it is confirmed: nothing runs.
  Object.assign(state,{view:'results',done:null,report:readyReport([x1]),selected:new Set(['x1'])});
  page.officekitStoragePrimary();state.report=readyReport([]);
  await page.officekitStorageMove(state.confirmed);
  assert.equal(planned.length,1);
  assert.deepEqual(statuses.at(-1),['Something changed since you confirmed. Nothing was deleted.',true]);
  assert.match(source,/'Delete and clean up',\(\)=>officekitStorageMove\(officekitStorage\.confirmed\)\)/,'the dialog button passes its own list');
});
test('CR review: files a cache cleanup could not delete are shown during the check and on the done screen',async()=>{
  const b1=unit('b1','browser'),x1=unit('x1','xcode');
  const {page,state,statuses}=cleanupPage([b1,x1],{messages:{b1:'Deleted · 2 could not be deleted.',x1:'Deleted · 1 file in use kept · 3 could not be deleted.'}});
  earlyView(state,[b1,x1],['b1']);
  await page.officekitStorageMove();
  assert.deepEqual(statuses.at(-1),['2 files could not be deleted.',true]);
  Object.assign(state,{early:null,status:{id:'scan-1',state:'ready'},report:readyReport([x1]),selected:new Set(['x1']),view:'results'});
  await page.officekitStorageMove();
  const entry=state.done.groups.get('xcode');
  assert.equal(entry.failed,3);
  assert.equal(page.officekitStorageDoneRowText(entry),'Deleted · 1 file in use was kept · 3 files could not be deleted');
  assert.equal(context.officekitStorageDoneRowText({deleted:true,failed:1}),'Deleted · 1 file could not be deleted');
  assert.equal(context.officekitStorageFailedKept('Deleted · 0 could not be deleted.'),0);
});
test('CR review: free space counts what was already freed on this check, whose disk figures predate it',async()=>{
  const b1=unit('b1','browser',{sizeBytes:10}),x1=unit('x1','xcode',{sizeBytes:5});
  const {page,state}=cleanupPage([b1,x1]);
  earlyView(state,[b1,x1],['b1']);
  await page.officekitStorageMove();
  assert.equal(state.view,'checking','freed early: the check carries on');
  // The finished check reports the disk as it was measured, before the early cleanup (200 B free).
  Object.assign(state,{early:null,status:{id:'scan-1',state:'ready'},report:readyReport([x1]),selected:new Set(['x1']),view:'results'});
  await page.officekitStorageMove();
  assert.equal(state.done.freedBytes,5);
  assert.equal(state.done.freeBefore,210,'200 B measured + 10 B freed early');
});
test('CR review: a cleanup that finishes after the check failed still shows its result',async()=>{
  const b1=unit('b1','browser',{sizeBytes:10});let release=null;
  const {page,state}=cleanupPage([b1],{apply:finish=>new Promise(resolve=>{release=()=>resolve(finish());})});
  earlyView(state,[b1],['b1']);
  const moving=page.officekitStorageMove();
  while(!release)await tick();
  await page.officekitStoragePoll('scan-1');
  assert.equal(state.report,null,'the failed check left no earlier result');
  release();await moving;
  assert.equal(state.view,'done');
  assert.equal(state.done.freedBytes,10);
  assert.equal(state.done.freeBefore,null,'no disk figures from a check that failed');
  assert.match(page.officekitStorageDone.toString(),/done\.freeBefore===null\?/);
});
test('CR review: a status read before a cleanup finished never brings back what it deleted',async()=>{
  const b1=unit('b1','browser'),l1=unit('l1','logs');let release=null;
  const stale=()=>new Promise(resolve=>{release=()=>resolve(scan({report:readyReport([b1,l1])}));});
  const {page,state,scanRequests}=cleanupPage([b1,l1],{scanAnswers:[stale,()=>scan({report:readyReport([l1])})]});
  earlyView(state,[b1,l1],['b1']);
  const polling=page.officekitStoragePoll('scan-1');
  while(!release)await tick();
  await page.officekitStorageMove();
  release();await polling;
  assert.equal(scanRequests.length,2,'the stale answer is dropped and the status is read again');
  assert.deepEqual(plain(state.report.candidates.map(entry=>entry.id)),['l1']);
  assert.equal(state.view,'results');
});

/* storage-system-data (approved mock design/mocks/storage-system-data.html). Group ids are literals here, never the page's constants (P-005). */
const device=(id,group,extra={})=>item(id,group,{category:'developer',safe:false,...extra});
const runtime=(id,extra={})=>device(id,'ios-runtimes',{method:'tool',unit:'iOS 18.5 (22F77)',sizeBytes:8200000000,...extra});
const systemItem=(id,extra={})=>({id,label:id,sizeBytes:1000,note:'A restart frees it',partial:false,...extra});
test('developer devices, Claude session history, leftovers and System Data validate; nothing new is safe',()=>{
  const value=clone(report);
  value.candidates=[device('e1','android-emulators'),device('i1','android-images',{reason:'Used by no emulator'}),runtime('r1'),device('u1','ios-unavailable',{method:'tool',unit:'Unavailable simulators'}),
    device('h1','claude-history'),device('h2','claude-history',{method:'unsupported',eligible:false}),device('m1','leftovers',{category:'applications'})];
  value.systemData=['swap','app-data','system-temp','toolchains','macos','snapshots','updates'].map(id=>systemItem(id));value.systemData[5].sizeBytes=null;value.systemData[4].partial=true;
  assert.equal(context.officekitStorageValidateReport(value),value);
  for(const group of ['claude-history','android-emulators','android-images','ios-runtimes','ios-unavailable','leftovers']){
    const broken=clone(report);broken.candidates=[device('z1',group,{safe:true})];assert.throws(()=>context.officekitStorageValidateReport(broken),/inconsistent/,`${group} is never safe`);
  }
});
test('System Data rows are exact, bounded and unique; a missing list is rejected',()=>{
  const bad=[[systemItem('pagefile')],[systemItem('swap'),systemItem('swap')],[systemItem('swap',{sizeBytes:-1})],[{...systemItem('swap'),extra:1}],
    [(({note,...rest})=>rest)(systemItem('swap'))],[systemItem('swap',{partial:'no'})],[systemItem('swap',{label:'x'.repeat(129)})],
    Array.from({length:9},(_,index)=>systemItem(['swap','app-data','system-temp','toolchains','macos','snapshots','updates','swap','app-data'][index]))];
  for(const items of bad){const value=clone(report);value.systemData=items;assert.throws(()=>context.officekitStorageValidateReport(value),/inconsistent/);}
  const missing=clone(report);delete missing.systemData;assert.throws(()=>context.officekitStorageValidateReport(missing),/inconsistent/);
  assert.equal(context.officekitStorageSystemLabel(systemItem('swap',{sizeBytes:null})),'Could not be measured');
  assert.equal(context.officekitStorageSystemLabel(systemItem('macos',{sizeBytes:15200000000,partial:true})),'≥ 15.2 GB');
  assert.equal(context.officekitStorageSystemLabel(systemItem('swap',{sizeBytes:23600000000})),'23.6 GB');
  // The collapsed line keeps each label's own case and lists at most four.
  const labels=['Swap and sleep image','App data','System temp and logs','Managed by macOS','Time Machine local snapshots · 2 snapshots'];
  assert.equal(context.officekitStorageSystemSummary(labels.slice(0,3).map(label=>({label}))),'Swap and sleep image, App data and System temp and logs');
  assert.equal(context.officekitStorageSystemSummary(labels.map(label=>({label}))),'Swap and sleep image, App data, System temp and logs, Managed by macOS and 1 more');
});
test('the unavailable-simulators line names the count the engine sent; the page accepts as many candidates as the engine sends',()=>{
  assert.equal(context.officekitStorageGroupSub('ios-unavailable',[],[{name:'3 unavailable simulators'}]),'3 unavailable simulators whose runtime is gone · Xcode deletes them');
});
test('the DEVELOPER DEVICES and System Data tags use the theme text ink, never the category swatch, for their text',()=>{
  // UX review round 1: #508db9 as 10 px text was 2.7:1 on its chip. The swatch is only the tint.
  const css=fs.readFileSync('assets/officekit.input.css','utf8');
  for(const tag of ['is-dev','is-info']){
    const rule=css.match(new RegExp(`\\.ok-storage-tag\\.${tag} \\{([^}]*)\\}`))?.[1]||'';
    assert.match(rule,/(^|;)\s*color: var\(--ok-text\);/,tag);assert.doesNotMatch(rule,/#[0-9a-f]{3,6}/i,tag);
  }
});
test('new groups are never pre-selected, sit in their own sections, and stay out of the headline figures',()=>{
  const items=[unit('b1','browser',{sizeBytes:30}),device('e1','android-emulators',{sizeBytes:500}),runtime('r1',{sizeBytes:700}),device('h1','claude-history',{sizeBytes:900}),
    device('m1','leftovers',{category:'applications',sizeBytes:400}),item('o1','downloads',{category:'downloads',sizeBytes:50})];
  assert.deepEqual(plain([...context.officekitStoragePreselect({candidates:items})]),['b1']);
  const groups=context.officekitStorageGroups({candidates:items});
  assert.deepEqual(plain(groups.map(group=>[group.id,group.section])),[['browser','safe'],['android-emulators','devices'],['ios-runtimes','devices'],['claude-history','yours'],['downloads','yours'],['leftovers','leftovers']]);
  assert.deepEqual({...context.officekitStorageTotals({candidates:items})},{safe:30,yours:50},'Claude history, devices and leftovers count in neither figure');
  assert.equal(groups.find(group=>group.id==='claude-history').sub,'Transcripts in 1 project · memory notes are kept');
});
test('section headings say what cleaning does and follow the ticks, never a stale "not selected"',()=>{
  const items=[unit('b1','browser',{sizeBytes:30}),device('e1','android-emulators',{sizeBytes:500}),runtime('r1',{sizeBytes:700}),device('h1','claude-history',{sizeBytes:900}),
    item('o1','downloads',{category:'downloads',sizeBytes:50}),device('m1','leftovers',{category:'applications',sizeBytes:400})];
  const groups=context.officekitStorageGroups({candidates:items}),bytes=context.officekitStorageBytes;
  state().report={candidates:items};
  const hint=(section,deletes=true)=>context.officekitStorageSectionHint(section,groups,deletes);
  state().selected=new Set();
  assert.equal(hint('safe'),'Deleted now · rebuilt automatically when needed');
  assert.equal(hint('safe',false),'Rebuilt automatically when needed');
  assert.equal(hint('devices'),'Off by default · slow to get back if you need them again');
  assert.equal(hint('yours'),'Off by default · go to the Trash, so you can put them back');
  assert.equal(hint('leftovers'),'Off by default · go to the Trash');
  for(const section of ['safe','devices','yours','leftovers'])assert.doesNotMatch(hint(section),/not selected|moved to/i,section);
  state().selected=new Set(['h1']);
  assert.equal(hint('yours'),`1 of 2 selected · ${bytes(900)} · goes to the Trash, so you can put it back`);
  assert.equal(hint('devices'),'Off by default · slow to get back if you need them again','a tick elsewhere leaves this heading alone');
  state().selected=new Set(['h1','o1','e1','m1','b1']);
  assert.equal(hint('yours'),`All 2 selected · ${bytes(950)} · go to the Trash, so you can put them back`);
  assert.equal(hint('devices'),`1 of 2 selected · ${bytes(500)} · slow to get back if you need it again`);
  assert.equal(hint('leftovers'),`Selected · ${bytes(400)} · goes to the Trash`,'a one-row section says Selected, not All 1');
  assert.equal(hint('safe'),`Selected · ${bytes(30)} · deleted now, rebuilt automatically when needed`);
  state().selected=new Set();
});
test('ticking Claude history or an iOS runtime warns at once; other groups never do',()=>{
  assert.deepEqual(plain(context.officekitStorageWarnings([unit('b1','browser'),device('e1','android-emulators')])),[]);
  const warnings=plain(context.officekitStorageWarnings([device('h1','claude-history'),device('h2','claude-history'),runtime('r1')]));
  assert.deepEqual(warnings.map(warning=>warning.group),['claude-history','ios-runtimes']);
  assert.equal(warnings[0].text,'Past Claude sessions can’t be resumed or searched after this. Memory notes stay. The session running now is kept.');
  assert.equal(warnings[1].text,'iOS 18.5 (22F77) is 8.2 GB to download again to get back (Xcode › Settings › Components).');
  assert.match(context.officekitStorageWarnings([runtime('r1'),runtime('r2',{unit:'iOS 17.5 (21F79)'})])[0].text,/^iOS 18\.5 \(22F77\) and iOS 17\.5 \(21F79\) are 16\.4 GB to download again/);
});
test('removing a simulator runtime is confirmed, named, and said to be for good; Docker’s copy is unchanged',()=>{
  const copy=context.officekitStorageConfirmCopy([runtime('r1')]);
  assert.equal(copy.title,'Delete 8.2 GB?');assert.equal(copy.confirm,'Delete');
  assert.deepEqual(plain(copy.lines),['Xcode removes iOS 18.5 (22F77) for good.']);assert.equal(copy.warning,'What Xcode removes can’t be put back.');
  // Mock frame 4: a mix with a simulator and Trash items is "Clean up N?", names what goes to the Trash, and says it can be restored.
  const mixed=context.officekitStorageConfirmCopy([unit('b1','browser',{sizeBytes:1000000000}),device('u1','ios-unavailable',{method:'tool',unit:'Unavailable simulators',sizeBytes:1000000000}),device('e1','android-emulators',{sizeBytes:2000000000}),device('h1','claude-history',{sizeBytes:1000000000})]);
  assert.equal(mixed.title,'Clean up 5 GB?');assert.equal(mixed.confirm,'Delete and clean up');
  assert.ok(mixed.lines.includes('Xcode removes the unavailable simulators for good.'));
  assert.ok(mixed.lines.includes('Moved to the Trash: Android emulators and Claude session history. You can put them back.'),mixed.lines.join('|'));
  assert.equal(mixed.warning,'Deleted caches and what Xcode removes can’t be put back. Trash items can be restored.');
  // Caches with old downloads only: the approved storage-cleanup wording stays.
  const caches=context.officekitStorageConfirmCopy([unit('b1','browser',{sizeBytes:1000000000}),item('d1','downloads',{sizeBytes:2000000000})]);
  assert.equal(caches.title,'Delete 1 GB of caches?');assert.ok(caches.lines.includes('2 GB of your files move to the Trash, where you can put them back.'));
  const docker=context.officekitStorageConfirmCopy([item('t1','package-caches',{method:'tool',unit:'Docker',sizeBytes:0})]);
  assert.equal(docker.warning,'Deleted caches can’t be put back.');
  assert.equal(context.officekitStorageActionLabel([runtime('r1')]),'Free 8.2 GB');
  assert.equal(context.officekitStorageDoneRowText({tool:true,deleted:false,moved:false},'ios-runtimes'),'Removed by Xcode; this can’t be put back');
  assert.equal(context.officekitStorageDoneRowText({tool:true,deleted:false,moved:false},'package-caches'),'Cleared by its own tool; this can’t be put back');
});
test('review lines for the new groups say what each row holds',()=>{
  const now=Date.now()/1000,group=id=>({id}),row=items=>({items,newest:now-90*86400});
  assert.equal(context.officekitStorageUnitDetail(group('android-images'),row([device('i1','android-images',{reason:'Used by mitm_probe'})]),true,now),'Used by mitm_probe');
  assert.equal(context.officekitStorageUnitDetail(group('android-emulators'),row([device('e1','android-emulators')]),true,now),'Last used 2 months ago');
  assert.match(context.officekitStorageUnitDetail(group('ios-runtimes'),row([runtime('r1')]),true,now),/^Xcode deletes it for good · last used/);
  assert.equal(context.officekitStorageUnitDetail(group('claude-history'),row([device('h1','claude-history',{eligible:false})]),false,now),'Can’t be moved from here');
  assert.equal(context.officekitStorageUnitDetail(group('leftovers'),row([device('m1','leftovers',{eligible:false})]),false,now),'Owned by the system · can’t be moved from here');
  assert.match(context.officekitStorageGroupHint('claude-history'),/Memory notes and sessions used in the last 24 hours stay/);
});
