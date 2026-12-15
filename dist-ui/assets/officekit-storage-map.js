/* Space map (docs/hld/storage-cleaner-parity.md §1.5, mock frame 4): a squarified treemap of the last check's folder
   tree, drawn as absolutely positioned buttons. A click (or Enter) opens a folder, the path goes back, Backspace goes
   up; hover or focus shows the folder's row with Show in Finder and Open. Hatched blocks hold space that can be freed.
   Needs no request: the tree comes with the check's report. Uses officekit-storage.js helpers at call time. */

/* Squarified layout (Bruls, Huizing, van Wijk): sizes largest first → rectangles in the same order, in the units of
   width × height. Zero and negative sizes get an empty rectangle. */
function officekitStorageSquarify(values,width,height) {
  const empty={x:0,y:0,w:0,h:0},total=values.reduce((sum,value)=>sum+(value>0?value:0),0);
  if(!(total>0)||!(width>0)||!(height>0))return values.map(()=>({...empty}));
  const scale=width*height/total,order=values.map((value,index)=>[value>0?value*scale:0,index]).filter(([area])=>area>0);
  const rects=values.map(()=>({...empty}));let x=0,y=0,w=width,h=height,row=[];
  const worst=(areas,side)=>{const sum=areas.reduce((a,b)=>a+b,0),max=Math.max(...areas),min=Math.min(...areas);return Math.max(side*side*max/(sum*sum),sum*sum/(side*side*min));};
  const layout=entries=>{
    const sum=entries.reduce((total,[area])=>total+area,0);
    if(w>=h){const width=Math.min(w,sum/h);let top=y;for(const [area,index]of entries){const height=area/width;rects[index]={x,y:top,w:width,h:height};top+=height;}x+=width;w-=width;}
    else{const height=Math.min(h,sum/w);let left=x;for(const [area,index]of entries){const width=area/height;rects[index]={x:left,y,w:width,h:height};left+=width;}y+=height;h-=height;}
  };
  for(let next=0;next<order.length;){
    const side=Math.min(w,h),areas=row.map(([area])=>area);
    if(!row.length||side<=0||worst([...areas,order[next][0]],side)<=worst(areas,side)){row.push(order[next]);next+=1;}
    else{layout(row);row=[];}
  }
  if(row.length)layout(row);
  return rects;
}
/* The folders from the top of the map down to the open one. More than one checked root gets a "This Mac" top. */
function officekitStorageMapTrail(tree=officekitStorage.report?.tree||[],path=officekitStorage.mapPath) {
  if(!tree.length)return [];
  let node=tree.length===1?tree[0]:{name:'This Mac',path:null,sizeBytes:tree.reduce((sum,item)=>sum+item.sizeBytes,0),cleanableBytes:tree.reduce((sum,item)=>sum+item.cleanableBytes,0),category:'other',children:tree};
  const trail=[node];
  for(const index of path){const next=node.children[index];if(!next?.children?.length)break;node=next;trail.push(node);}
  return trail;
}
function officekitStorageMapName(node,top) {
  if(top&&node.path&&typeof officekitStorageVolumeName==='function'&&['/','/System/Volumes/Data'].includes(node.path))return officekitStorageVolumeName({path:node.path});
  return node.name;
}
function officekitStorageMapGo(depth) {
  officekitStorage.mapPath=officekitStorage.mapPath.slice(0,Math.max(0,depth));officekitStorage.mapFocus=null;officekitStorageRender();
  document.querySelector('#storage-map .ok-storage-block')?.focus?.();
}
function officekitStorageMapOpen(index) {
  const trail=officekitStorageMapTrail(),node=trail.at(-1)?.children[index];if(!node?.children?.length)return;
  officekitStorage.mapPath=[...officekitStorage.mapPath.slice(0,trail.length-1),index];
  officekitStorage.mapFocus=null;officekitStorageRender();document.querySelector('#storage-map .ok-storage-block')?.focus?.();
}
function officekitStorageMapWhy(node) {
  if(!node.path)return [];const inside=node.path==='/'?'/':`${node.path}/`;
  const ids=new Set((officekitStorage.report?.candidates||[]).filter(item=>item.eligible&&item.safe&&(item.path===node.path||item.path.startsWith(inside))).map(item=>item.group));
  return officekitStorageSafeGroups.filter(id=>ids.has(id)).map(id=>id==='xcode'?'Xcode':id==='assistant'?'AI assistants':officekitStorageGroupCopy[id].label.toLowerCase());
}
function officekitStorageMapLabel(node) {
  const why=node.cleanableBytes?officekitStorageMapWhy(node):[];
  return `${officekitStorageBytes(node.sizeBytes)}${node.cleanableBytes?` · ${officekitStorageBytes(node.cleanableBytes)} can be freed${why.length?` (${why.join(', ')})`:''}`:''}`;
}
/* The row under the map: the focused or hovered block, else the open folder. */
function officekitStorageMapDetail(node,index=null) {
  const rows=officekitStorageNode('div','','ok-storage-rows');rows.id='storage-map-detail';
  const row=officekitStorageNode('div','','ok-storage-row');
  row.append(officekitStorageDot(node.category),officekitStorageText2(node.name,officekitStorageMapLabel(node)));
  if(node.path&&officekitStorageHasNative())row.append(officekitStorageRowAction('Show in Finder',()=>officekitStorageRevealFolder(node.path),'storage-map-reveal'));
  if(index!==null&&node.children?.length)row.append(officekitStorageRowAction('Open',()=>officekitStorageMapOpen(index),'storage-map-open'));
  rows.append(row);return rows;
}
function officekitStorageMapShow(node,index) {
  officekitStorage.mapFocus=index;document.getElementById('storage-map-detail')?.replaceWith(officekitStorageMapDetail(node,index));
}
function officekitStorageMapView() {
  const trail=officekitStorageMapTrail(),nodes=[];if(!trail.length)return [officekitStorageNode('p','The Space map appears after the next check.','ok-storage-hint')];
  const folder=trail[trail.length-1];
  const crumbs=officekitStorageNode('nav','','ok-storage-crumbs');crumbs.setAttribute('aria-label','Folder path');
  trail.forEach((node,depth)=>{
    if(depth)crumbs.append(officekitStorageNode('span',' › ','ok-storage-crumb-sep'));
    const name=officekitStorageMapName(node,depth===0);
    if(depth<trail.length-1)crumbs.append(officekitStorageLink(name,()=>officekitStorageMapGo(depth)));
    else{const current=officekitStorageNode('b',name);current.setAttribute('aria-current','location');crumbs.append(current);}
  });
  crumbs.append(officekitStorageNode('span',` · ${officekitStorageBytes(folder.sizeBytes)} · hatched = can be freed`));
  nodes.push(crumbs);
  const map=officekitStorageNode('div','','ok-storage-map');map.id='storage-map';map.setAttribute('role','group');map.setAttribute('aria-label',`Folders in ${officekitStorageMapName(folder,trail.length===1)}`);
  map.onkeydown=event=>{if(event.key==='Backspace'&&trail.length>1){event.preventDefault();officekitStorageMapGo(trail.length-2);}};
  const children=folder.children.map((node,index)=>[node,index]).filter(([node])=>node.sizeBytes>0);
  const rects=officekitStorageSquarify(children.map(([node])=>node.sizeBytes),16,9);
  children.forEach(([node,index],position)=>{
    const rect=rects[position],block=officekitStorageNode('button','','ok-storage-block');block.type='button';block.dataset.inlineAction='true';
    block.style.left=`${(rect.x/16*100).toFixed(3)}%`;block.style.top=`${(rect.y/9*100).toFixed(3)}%`;block.style.width=`${(rect.w/16*100).toFixed(3)}%`;block.style.height=`${(rect.h/9*100).toFixed(3)}%`;
    block.style.setProperty?.('--c',`var(--ok-storage-${node.category})`);
    if(node.cleanableBytes)block.classList.add('is-clean');if(!node.path)block.classList.add('is-more');
    block.setAttribute('aria-label',`${node.name}, ${officekitStorageMapLabel(node)}${node.children.length?', press Enter to open':''}`);
    block.append(officekitStorageNode('b',node.name),officekitStorageNode('span',officekitStorageBytes(node.sizeBytes)));
    if(node.cleanableBytes)block.append(officekitStorageNode('span',`−${officekitStorageBytes(node.cleanableBytes)}`,'ok-storage-badge'));
    block.onfocus=()=>officekitStorageMapShow(node,index);block.onmouseenter=()=>officekitStorageMapShow(node,index);
    block.onclick=()=>{if(node.children.length)officekitStorageMapOpen(index);else officekitStorageMapShow(node,index);};
    map.append(block);
  });
  if(!children.length)nodes.push(officekitStorageNode('p','Nothing larger to show inside this folder.','ok-storage-hint'));else nodes.push(map);
  const focused=officekitStorage.mapFocus!==null?folder.children[officekitStorage.mapFocus]:null;
  nodes.push(officekitStorageMapDetail(focused||folder,focused?officekitStorage.mapFocus:null));
  nodes.push(officekitStorageNode('p','Click a block to open it, the path to go back. Up to 12 folders per level, the rest grouped as “N more”. Sizes come from the last check.','ok-storage-hint'));
  return nodes;
}
