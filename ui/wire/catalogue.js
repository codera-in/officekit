/* ── The real catalogue (Phase C): tools come from /api/tools/search; fixture mode keeps the prototype's ── */
if(OfficeKitData.source==='real'){
  // The prototype's made-up answers and sample files stay out of the real app: a page with no real engine behind it
  // says so (runAction), it never shows an answer nobody worked out.
  for(const s of Object.values(SPECS)){ delete s.result; const i=s.input; if(i&&Array.isArray(i.sample)&&typeof i.sample[0]==='object') i.sample=[]; }
}
const CAT={state:'loading',wanted:null}; // wanted: a tool asked for before the list came (ui/wire/native.js toTool)
function catRepaint(){
  recSync(); $('#nav').innerHTML=navHTML(); sideFavs();
  if(['start','tools','files'].includes(st.view)) render();
  else if(st.view==='history') renderHistory();
}
function catApply(cat){
  cat.all.forEach(plainly);
  TOOLS.splice(0,TOOLS.length,...cat.browse);
  Object.keys(BYID).forEach(k=>delete BYID[k]); cat.all.forEach(t=>{ BYID[t.id]=t; });
  IDX.splice(0,IDX.length,...cat.all.map(idxOf));
}
// The sidecar may still be starting: keep asking every 2 s until it answers (the old page waited the same way).
async function catLoad(){
  try{ catApply(OfficeKitCatalogue.toCatalogue(await OfficeKitApi.json('/api/tools/search?q='))); CAT.state='ready'; }
  catch(_){ if(CAT.state!=='failed'){ CAT.state='failed'; if(st.view==='tools') renderAll(); } setTimeout(catLoad,2000); return; }
  catRepaint();
  const wanted=CAT.wanted; CAT.wanted=null; if(wanted) wanted();
}
/* ── Favourites and recent tools (Phase C2): the old page's record store, so an upgraded Mac keeps them ── */
let REC=null;
const recFail=code=>okCornerNote(`Could not save this preference on this device (${code}). The tool is still available.`);
const recState=()=>{ const r=REC?REC.read():{ok:false}; return r.ok?r.state:null; };
// The prototype's lists, from the store; tools this build doesn't list stay stored but unshown.
function recSync(){
  const s=recState();
  st.favs=s?s.favorites.filter(id=>BYID[id]):[];
  st.recent=s?s.recents.map(x=>x.toolId).filter(id=>BYID[id]):[];
}
// Saves the order on screen; favourites not shown keep their place after the ones that are.
function favPersist(){
  const s=recState(); if(!s) return;
  const order=[...st.favs,...s.favorites.filter(id=>!st.favs.includes(id))];
  if(order.every((id,i)=>id===s.favorites[i])) return;
  const r=REC.reorderFavorites(order); if(!r.ok) recFail(r.code);
  recSync();
}
function recStart(){
  try{ REC=OfficeKitRecords.create(window.localStorage,()=>crypto.randomUUID(),()=>new Date().toISOString()); }
  catch(_){ REC=null; }
  recSync();
  // The star: the prototype flips st.favs first; the store then decides what is starred.
  document.addEventListener('click',e=>{ const el=e.target.closest&&e.target.closest('[data-ok-star]'); if(!el) return;
    const r=REC?REC.toggleFavorite(el.dataset.okStar):{ok:false,code:'storage-unavailable'}; if(!r.ok) recFail(r.code); recSync(); render(); });
  const moveFav_rec=moveFav; moveFav=function(){ const r=moveFav_rec.apply(this,arguments); favPersist(); return r; };
  // Every way to a tool page goes through nav() (the prototype's own openTool only re-renders there).
  const nav_rec=nav; nav=function(r){
    const out=nav_rec.apply(this,arguments);
    if(r&&r.view==='tool'&&BYID[r.tool]&&REC){ const x=REC.recordRecent(r.tool); if(!x.ok) recFail(x.code); recSync(); }
    return out; };
  document.addEventListener('click',e=>{ if(e.target.closest&&e.target.closest('[data-ok-h="clear"]')&&REC){ const r=REC.clearRecents(); if(!r.ok) recFail(r.code); recSync(); } });
}
/* ── Tool search (Phase C3): ⌘K asks the API, as the old page did; the latest query wins ── */
const SR={q:null,tools:[],down:false,seq:0};
function toolSearch(q,then){
  const seq=++SR.seq;
  OfficeKitApi.json(`/api/tools/search?q=${encodeURIComponent(q)}`).then(r=>OfficeKitCatalogue.toCatalogue(r).all.map(t=>BYID[t.id]||t),()=>null).then(tools=>{
    if(seq!==SR.seq) return;
    Object.assign(SR,{q,tools:tools||[],down:!tools}); then();
  });
}
const searchAnswered=q=>SR.q===q;
// The API knows the tools by their full names; the window shows plain ones ("Split"). A tool whose shown name has every
// word typed comes first, then the API's own answer, then names that start with what is typed so far.
function shownFirst(q,list){ const hit=namedBy(q); return [...list.filter(hit),...list.filter(t=>!hit(t))]; }
function plainMatches(q){
  const words=norm(q).split(/\s+/).filter(Boolean);
  return words.length?Object.values(BYID).filter(t=>{ const name=norm(`${nameOf(t)} ${callOf(t)} ${t.full||t.n}`).split(/[^a-z0-9]+/); return words.every(w=>name.some(n=>n.startsWith(w))); }):[];
}
function searchStart(){
  const searchTools_local=searchTools;
  // The launcher panel (Phase I) still ranks on this Mac; the window's searches read the API's answer.
  searchTools=function(q){ const k=(q||'').trim(); return searchAnswered(k)?SR.down?[]:onePage(shownFirst(k,[...SR.tools,...plainMatches(k)])):searchTools_local(q); };
  const palRender_api=palRender;
  palRender=function(){
    const q=$('#pin').value.trim();
    if(!q||searchAnswered(q)){ st.searchDown=!!q&&SR.down; return palRender_api.apply(this,arguments); }
    toolSearch(q,()=>{ if($('#pal').classList.contains('on')&&$('#pin').value.trim()===q) palRender(); });
  };
  // Retry forgets the failed answer before the prototype redraws, so it asks again.
  window.addEventListener('click',e=>{ if(!(e.target.closest&&e.target.closest('[data-ok-retry]'))) return; SR.q=null; },true);
}
if(OfficeKitData.source==='real'){
  // Nothing from the prototype's catalogue or its sample lists is shown.
  catApply({all:[],browse:[]}); recStart();
  // Tools keeps Grid or List and the open group over a restart, under 1.0.190's keys: 'list' or no key (Grid is the
  // default), and the group's name. A stored group this build does not have is not followed (curCat picks its own).
  const KEPT={view:'officekit.tools.view',group:'officekit.tools.chip'}, kept={view:null,group:null};
  try{ kept.view=localStorage.getItem(KEPT.view)==='list'?'List':'Grid'; kept.group=localStorage.getItem(KEPT.group)||null; }catch(_){ kept.view='Grid'; }
  if(kept.view==='List') st.tview='List'; if(kept.group&&!st.cat) st.cat=kept.group;
  const toolsKeep=()=>{ const view=st.tview==='List'?'List':'Grid', group=st.cat||null;
    try{ if(view!==kept.view){ view==='List'?localStorage.setItem(KEPT.view,'list'):localStorage.removeItem(KEPT.view); kept.view=view; }
      if(group&&group!==kept.group){ localStorage.setItem(KEPT.group,group); kept.group=group; } }catch(_){ /* the choice lasts for this run only */ } };
  const renderAll_cat=renderAll;
  renderAll=function(){
    toolsKeep();
    if(CAT.state==='ready') return renderAll_cat.apply(this,arguments);
    const fav=st.tchip==='Favorites';
    $('#wall').innerHTML=`<div class="nl-wh"><div><h1>${fav?'Favorites':'Tools'}</h1><p>${CAT.state==='failed'?'The tool catalog could not be loaded. Check that OfficeKit is ready, then try again.':'Loading tools…'}</p></div></div>`;
    sideFavs();
  };
  searchStart(); catRepaint(); catLoad();
}
