import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

/* A small DOM: enough for the map view's nodes, classes, attributes, styles and events. */
class FakeNode {
  constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.style={setProperty:(key,value)=>{this.style[key]=value;}};this.dataset={};this.textContent='';this.className='';this.parent=null;
    this.classList={add:(...names)=>{this.className=[...new Set([...this.className.split(' ').filter(Boolean),...names])].join(' ');},contains:name=>this.className.split(' ').includes(name),toggle:()=>{}};}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  replaceWith(node){const siblings=this.parent.children;siblings[siblings.indexOf(this)]=node;node.parent=this.parent;}
  setAttribute(key,value){this.attributes[key]=String(value);}
  getAttribute(key){return this.attributes[key]??null;}
  focus(){}
  *walk(){yield this;for(const child of this.children)yield* child.walk();}
  get text(){return [this.textContent,...this.children.map(child=>child.text)].join('');}
}
const ids=new Map();
const document={createElement:tag=>new FakeNode(tag),getElementById:id=>[...ids.values()].flatMap(root=>[...root.walk()]).find(node=>node.id===id)||null,querySelector:()=>null};
const context=vm.createContext({Intl,Date,Set,Map,Math,Number,console,document,window:{}});
vm.runInContext(fs.readFileSync('assets/officekit-storage.js','utf8'),context);
vm.runInContext(fs.readFileSync('assets/officekit-storage-map.js','utf8'),context);
const state=()=>vm.runInContext('officekitStorage',context);
const node=(name,size,extra={})=>({name,path:`/Users/demo/${name}`,sizeBytes:size,cleanableBytes:0,category:'documents',children:[],...extra});
const tree=[{name:'/',path:'/',sizeBytes:300,cleanableBytes:40,category:'system',children:[
  node('Library',150,{cleanableBytes:40,category:'caches',children:[node('Caches',90,{cleanableBytes:40,category:'caches'}),node('Logs',60,{category:'system'})]}),
  node('Movies',100,{category:'media'}),node('Docs',50),{name:'3 more',path:null,sizeBytes:0,cleanableBytes:0,category:'other',children:[]}]}];
const plain=value=>JSON.parse(JSON.stringify(value));
const blocks=nodes=>nodes.flatMap(item=>[...item.walk()]).filter(item=>item.className?.includes('ok-storage-block'));

test('squarify fills the box exactly, keeps order and gives empty sizes no area',()=>{
  const values=[60,30,6,3,1,0];
  const rects=context.officekitStorageSquarify(values,16,9);
  assert.equal(rects.length,values.length);
  const area=rects.reduce((sum,rect)=>sum+rect.w*rect.h,0);
  assert.ok(Math.abs(area-144)<1e-9,`area ${area}`);
  values.forEach((value,index)=>{if(value)assert.ok(Math.abs(rects[index].w*rects[index].h-value/100*144)<1e-9,`block ${index} is proportional`);});
  assert.deepEqual({...rects[5]},{x:0,y:0,w:0,h:0});
  for(const rect of rects){assert.ok(rect.x>=-1e-9&&rect.y>=-1e-9&&rect.x+rect.w<=16+1e-9&&rect.y+rect.h<=9+1e-9,'inside the box');}
  for(let a=0;a<rects.length;a++)for(let b=a+1;b<rects.length;b++){
    const [p,q]=[rects[a],rects[b]];const overlap=Math.max(0,Math.min(p.x+p.w,q.x+q.w)-Math.max(p.x,q.x))*Math.max(0,Math.min(p.y+p.h,q.y+q.h)-Math.max(p.y,q.y));
    assert.ok(overlap<1e-9,`blocks ${a} and ${b} do not overlap`);
  }
  const worst=Math.max(...rects.filter(rect=>rect.w).map(rect=>Math.max(rect.w/rect.h,rect.h/rect.w)));
  assert.ok(worst<4,`squarified, not sliced (worst aspect ${worst.toFixed(2)})`);
});
test('squarify handles nothing to draw',()=>{
  assert.deepEqual(context.officekitStorageSquarify([],16,9).length,0);
  assert.deepEqual(JSON.parse(JSON.stringify(context.officekitStorageSquarify([0,0],16,9))),[{x:0,y:0,w:0,h:0},{x:0,y:0,w:0,h:0}]);
  assert.deepEqual(JSON.parse(JSON.stringify(context.officekitStorageSquarify([5],0,9))),[{x:0,y:0,w:0,h:0}]);
  const one=context.officekitStorageSquarify([5],16,9)[0];assert.deepEqual([one.x,one.y,one.w,one.h],[0,0,16,9]);
});
test('the trail follows the open path, stops at a leaf and joins several roots under This Mac',()=>{
  assert.deepEqual(plain(context.officekitStorageMapTrail(tree,[]).map(item=>item.name)),['/']);
  assert.deepEqual(plain(context.officekitStorageMapTrail(tree,[0]).map(item=>item.name)),['/','Library']);
  assert.deepEqual(plain(context.officekitStorageMapTrail(tree,[0,1,5]).map(item=>item.name)),['/','Library'],'a leaf or a stale index ends the path');
  assert.equal(context.officekitStorageMapTrail([],[]).length,0);
  const two=context.officekitStorageMapTrail([tree[0],{...tree[0],name:'Backup',path:'/Volumes/Backup'}],[]);
  assert.equal(two[0].name,'This Mac');assert.equal(two[0].sizeBytes,600);assert.equal(two[0].children.length,2);
  assert.equal(context.officekitStorageMapName(tree[0],true),'Macintosh HD');
  assert.equal(context.officekitStorageMapName(tree[0],false),'/');
});
test('the label says why a folder can be freed: the safe groups of what is inside it (mock frame 4)',()=>{
  const item=(group,path,extra={})=>({id:path,group,path,eligible:true,safe:true,...extra});
  Object.assign(state(),{report:{tree,candidates:[item('logs','/Users/demo/Library/Logs'),item('xcode','/Users/demo/Library/Developer/Xcode/DerivedData/A'),
    item('app-caches','/Users/demo/Library/Caches/com.example'),item('assistant','/Users/demo/Library/Caches/claude-cli-nodejs'),
    item('downloads','/Users/demo/Library/x.zip',{safe:false}),item('browser','/Users/demo/Library/Caches/Safari',{eligible:false}),item('logs','/Users/demo/Librarian/Logs')]}});
  assert.equal(context.officekitStorageMapLabel(tree[0].children[0]),'150 B · 40 B can be freed (Xcode, app caches, logs, AI assistants)');
  assert.equal(context.officekitStorageMapLabel(tree[0].children[1]),'100 B','nothing to free, no reason');
  assert.equal(context.officekitStorageMapLabel({...tree[0].children[3],cleanableBytes:5}),'0 B · 5 B can be freed','a folded block has no path to look inside');
  state().report=null;
});
test('the map draws one block per folder, hatches what can be freed and shows the focused row',()=>{
  Object.assign(state(),{report:{tree},mapPath:[],mapFocus:null,scan:'scan-1'});
  const nodes=context.officekitStorageMapView();
  const drawn=blocks(nodes);
  assert.deepEqual(plain(drawn.map(block=>block.children[0].textContent)),['Library','Movies','Docs'],'an empty "N more" block is not drawn');
  assert.ok(drawn[0].classList.contains('is-clean'));assert.ok(!drawn[1].classList.contains('is-clean'));
  assert.match(drawn[0].getAttribute('aria-label'),/^Library, 150 B · 40 B can be freed, press Enter to open$/);
  assert.equal(drawn[0].style['--c'],'var(--ok-storage-caches)');
  assert.match(nodes[0].text,/Macintosh HD · 300 B · hatched = can be freed/);
  const page=new FakeNode('div');page.append(...nodes);ids.set('page',page);
  drawn[1].onfocus();
  assert.equal(state().mapFocus,1);
  assert.match(document.getElementById('storage-map-detail').text,/Movies100 B/);
  ids.delete('page');
});
test('opening a folder and Backspace move along the path',()=>{
  let renders=0;context.officekitStorageRender=()=>{renders+=1;};
  Object.assign(state(),{report:{tree},mapPath:[],mapFocus:null});
  context.officekitStorageMapOpen(1);assert.deepEqual([...state().mapPath],[],'a folder with nothing inside does not open');
  context.officekitStorageMapOpen(0);assert.deepEqual([...state().mapPath],[0]);
  const nodes=context.officekitStorageMapView();
  assert.match(nodes[0].text,/Macintosh HD › Library · 150 B/);
  let prevented=false;nodes.find(item=>item.id==='storage-map').onkeydown({key:'Backspace',preventDefault:()=>{prevented=true;}});
  assert.ok(prevented);assert.deepEqual([...state().mapPath],[]);
  assert.equal(renders,2);
  assert.equal(context.officekitStorageMapView().find(item=>item.id==='storage-map').onkeydown({key:'Backspace',preventDefault:()=>assert.fail('nothing above the top')}),undefined);
});
test('a folder with no subfolders says so, and no tree points to the next check',()=>{
  Object.assign(state(),{report:{tree:[{...tree[0],children:[]}]},mapPath:[],mapFocus:null});
  assert.match(context.officekitStorageMapView().map(item=>item.text).join('|'),/Nothing larger to show inside this folder/);
  Object.assign(state(),{report:{tree:[]}});
  assert.match(context.officekitStorageMapView()[0].textContent,/appears after the next check/);
});
