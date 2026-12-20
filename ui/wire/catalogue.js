/* ── The real catalogue (Phase C): tools come from /api/tools/search; fixture mode keeps the prototype's ── */
const CAT={state:'loading'};
function catRepaint(){
  recSync(); $('#nav').innerHTML=navHTML(); sideFavs();
  if(['start','tools','group'].includes(st.view)) render();
  else if(st.view==='history') renderHistory();
}
function catApply(cat){
  TOOLS.splice(0,TOOLS.length,...cat.browse);
  Object.keys(BYID).forEach(k=>delete BYID[k]); cat.all.forEach(t=>{ BYID[t.id]=t; });
  IDX.splice(0,IDX.length,...cat.all.map(idxOf));
}
// The sidecar may still be starting: keep asking every 2 s until it answers (the old page waited the same way).
async function catLoad(){
  try{ catApply(OfficeKitCatalogue.toCatalogue(await OfficeKitApi.json('/api/tools/search?q='))); CAT.state='ready'; }
  catch(_){ if(CAT.state!=='failed'){ CAT.state='failed'; if(st.view==='tools') renderAll(); } setTimeout(catLoad,2000); return; }
  catRepaint();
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
  st.pinned=st.favs.slice(0,4); st.pinnedNote='Tools you starred'; // owner ruling 3: no setup source, so the first four favourites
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
  try{ REC=OfficeKitRecords.create(window.localStorage,()=>crypto.randomUUID(),()=>new Date().toISOString()); OfficeKitRecords.seedStarterFavorites(REC,window.localStorage); }
  catch(_){ REC=null; }
  recSync();
  // The star: the prototype flips st.favs first; the store then decides what is starred.
  document.addEventListener('click',e=>{ const el=e.target.closest&&e.target.closest('[data-ok-star]'); if(!el) return;
    const r=REC?REC.toggleFavorite(el.dataset.okStar):{ok:false,code:'storage-unavailable'}; if(!r.ok) recFail(r.code); recSync(); render(); });
  const moveFav_rec=moveFav; moveFav=function(){ const r=moveFav_rec.apply(this,arguments); favPersist(); return r; };
  window.addEventListener('drop',()=>{ if(dragFav) setTimeout(favPersist,0); },true);
  // Every way to a tool page goes through nav() (the prototype's own openTool only re-renders there).
  const nav_rec=nav; nav=function(r){
    const out=nav_rec.apply(this,arguments);
    if(r&&r.view==='tool'&&BYID[r.tool]&&REC){ const x=REC.recordRecent(r.tool); if(!x.ok) recFail(x.code); recSync(); }
    return out; };
  document.addEventListener('click',e=>{ if(e.target.closest&&e.target.closest('[data-ok-h="clear"]')&&REC){ const r=REC.clearRecents(); if(!r.ok) recFail(r.code); recSync(); } });
}
/* ── Tool search (Phase C3): ⌘K and the All tools filter ask the API, as the old page did; the latest query wins ── */
const SR={q:null,tools:[],down:false,seq:0};
function toolSearch(q,then){
  const seq=++SR.seq;
  OfficeKitApi.json(`/api/tools/search?q=${encodeURIComponent(q)}`).then(r=>OfficeKitCatalogue.toCatalogue(r).all.map(t=>BYID[t.id]||t),()=>null).then(tools=>{
    if(seq!==SR.seq) return;
    Object.assign(SR,{q,tools:tools||[],down:!tools}); then();
  });
}
const searchAnswered=q=>SR.q===q;
function searchStart(){
  const searchTools_local=searchTools;
  // The launcher panel (Phase I) still ranks on this Mac; the window's searches read the API's answer.
  searchTools=function(q){ const k=(q||'').trim(); return searchAnswered(k)?SR.tools:searchTools_local(q); };
  const palRender_api=palRender;
  palRender=function(){
    const q=$('#pin').value.trim();
    if(!q||searchAnswered(q)){ st.searchDown=!!q&&SR.down; return palRender_api.apply(this,arguments); }
    toolSearch(q,()=>{ if($('#pal').classList.contains('on')&&$('#pin').value.trim()===q) palRender(); });
  };
  const renderAll_api=renderAll;
  renderAll=function(){
    const q=(st.tq||'').trim();
    if(!q||searchAnswered(q)||CAT.state!=='ready'){
      const r=renderAll_api.apply(this,arguments);
      if(q&&SR.down){ const p=$('#v-tools .ok-empty'); if(p) p.innerHTML='Tool search is unavailable right now. Check that OfficeKit is ready, then try again. <a class="link acc" data-ok-retry>Retry</a>'; }
      return r;
    }
    toolSearch(q,()=>{ if(st.view==='tools'&&(st.tq||'').trim()===q){ const i=$('#ok-tq'), at=i&&document.activeElement===i; renderAll(); if(at){ const n=$('#ok-tq'); n.focus(); n.setSelectionRange(n.value.length,n.value.length); } } });
  };
  // Retry forgets the failed answer before the prototype redraws, so it asks again.
  window.addEventListener('click',e=>{ if(!(e.target.closest&&e.target.closest('[data-ok-retry]'))) return; SR.q=null; if(st.view==='tools'&&(st.tq||'').trim()) setTimeout(renderAll,0); },true);
}
if(OfficeKitData.source==='real'){
  // Nothing from the prototype's catalogue or its sample lists is shown.
  catApply({all:[],browse:[]}); recStart();
  const renderAll_cat=renderAll;
  renderAll=function(){
    if(CAT.state==='ready') return renderAll_cat.apply(this,arguments);
    const fav=st.tchip==='Favorites'&&!(st.tq||'').trim();
    $('#v-tools').innerHTML=`<div class="pagehead"><div><h1>${fav?'Favorites':'All tools'}</h1><p>${CAT.state==='failed'?'The tool catalog could not be loaded. Check that OfficeKit is ready, then try again.':'Loading tools…'}</p></div></div>`;
    sideFavs();
  };
  searchStart(); catRepaint(); catLoad();
}
