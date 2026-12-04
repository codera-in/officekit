import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source=fs.readFileSync('assets/officekit-storage.js','utf8');
const context=vm.createContext({Intl,Date,Set,Map,console});
vm.runInContext(source,context);
const base={sizeBytes:20,modifiedAt:100,createdAt:null,method:'trash',eligible:true,reason:'Old download',impact:'Review personal file.',setId:null,keep:false,best:false};
const candidate={...base,id:'candidate-1',name:'old.zip',path:'/Users/demo/Downloads/old.zip',category:'downloads',group:'downloads',safe:false,unit:'old.zip'};
const volume={path:'/',capacityBytes:1000,usedBytes:800,availableBytes:200,logicalBytes:20,categories:[{id:'documents',sizeBytes:20},{id:'unclassified',sizeBytes:780},{id:'available',sizeBytes:200}],logicalCategories:[{id:'documents',sizeBytes:20}],unclassifiedUsedBytes:780,categoryBasis:'allocated-estimate'};
const largestFile={path:candidate.path,name:candidate.name,sizeBytes:20,fileCount:1,modifiedAt:100,createdAt:null,partial:false};
const report={scope:'system',volumes:[volume],categories:[{id:'documents',sizeBytes:20}],logicalBytes:20,candidates:[candidate],coverage:[{path:'/',state:'partial',reason:'Permission denied.',inaccessibleCount:1}],complete:false,entriesScanned:2,tools:[{id:'docker',available:true,cleanupSupported:false,reason:'Remote context excluded.',cachePath:null,impact:null,usage:[]}],mutationSupported:true,limitations:['Category estimates.'],largestFiles:[largestFile],largestFolders:[{...largestFile,path:'/Users/demo/Downloads',name:'Downloads',partial:true}]};
const scan=(extra={})=>({id:'scan-1',state:'ready',progress:100,entriesScanned:2,candidateCount:1,candidateBytes:20,report,error:null,startedAt:1,checkedAt:2,groups:[{id:'downloads',count:1,sizeBytes:20}],...extra});
const clone=value=>structuredClone(value);
const plain=value=>JSON.parse(JSON.stringify(value));
const state=()=>vm.runInContext('officekitStorage',context);
const item=(id,group,extra={})=>({...base,id,name:`${id}.bin`,path:`/Users/demo/${id}.bin`,category:'caches',group,safe:['xcode','app-caches','package-caches','assistant','build'].includes(group),unit:group,...extra});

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
  const chosen=plain([...context.officekitStoragePreselect({candidates:items})].sort());
  assert.deepEqual(chosen,['a1','n2','x1']);
  assert.equal(context.officekitStorageIsSafe(items[0]),true);
  assert.equal(context.officekitStorageIsSafe(items[4]),false);
  assert.equal(context.officekitStorageIsSafe(items[5]),false);
});
test('groups are listed SAFE first, then YOUR FILES, and kept copies never count as freeable',()=>{
  const items=[item('o1','downloads',{category:'downloads',sizeBytes:50}),item('x1','xcode',{sizeBytes:30}),
    item('d1','duplicates',{category:'duplicates',setId:'aa',keep:true,sizeBytes:100}),item('d2','duplicates',{category:'duplicates',setId:'aa',sizeBytes:100})];
  const groups=context.officekitStorageGroups({candidates:items});
  assert.deepEqual(plain(groups.map(group=>[group.id,group.section,group.size])),[['xcode','safe',30],['duplicates','yours',100],['downloads','yours',50]]);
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
  assert.match(source,/body:JSON\.stringify\(\{scanId:officekitStorage\.scan,candidateIds:chunk\}\)/);
  assert.doesNotMatch(source,/innerHTML|window\.confirm|window\.alert|console\.log/);
});
