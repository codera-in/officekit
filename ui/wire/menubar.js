/* ── Settings › Menu bar on this Mac: each item's switch is the shell's own (menu_stats.rs, shared with Quick controls),
   its style, label, icon, color and order are saved here and go out with the drawers (ui/data/menubar.js), and the
   preview shows the same readings the menu bar does. Fixture mode keeps the prototype's samples. ── */
if(OfficeKitData.source==='real'){
  const B=OfficeKitMenuBar, F=OfficeKitMenuFeed, KEY='officekit.menu-bar.looks.v1';
  const stored=()=>{ try{ return JSON.parse(localStorage.getItem(KEY)); }catch(_){ return null; } };
  const onPane=()=>st.view==='settings'&&st.sset==='menubar';
  const styles=Object.fromEntries(MB_STATS.map(([k])=>[k,MBW_FOR[k]]));
  Object.assign(MB,B.clean(stored(),styles));
  let saved=JSON.stringify({order:MB.order,w:MB.w}), shell=null, sending=false, told=null, READ=null;

  F.hooks.look=drawers=>B.look(drawers,MB);
  F.hooks.stats=stats=>{ if(sending){ told=stats; return; } shell=B.fromShell(stats); Object.assign(MB.on,shell); if(onPane()) renderMenubarSettings(); };

  /* A changed look is saved and drawn in the menu bar at once; a changed switch goes to the shell, one at a time. A switch
     the shell refuses goes back. Nothing is sent before the shell has said what is on, or on a Mac that isn't activated. */
  async function sync(){
    const now=JSON.stringify({order:MB.order,w:MB.w});
    if(now!==saved){ saved=now; try{ localStorage.setItem(KEY,now); }catch(_){ toast('How the menu bar looks could not be saved.'); } if(F.any()) F.hooks.refresh(); }
    if(!shell||sending||!unlocked()) return;
    sending=true; let refused=false;
    for(let next;(next=B.changes(MB.on,shell)[0]);){
      const [k,tool,on]=next;
      try{ await window.__TAURI__.core.invoke('quick_controls_set_tool',{tool,enabled:on}); shell[k]=on; }
      catch(e){ MB.on[k]=shell[k]; refused=true; toast(typeof e==='string'&&e&&e!=='license_required'?e.slice(0,200):'The menu bar could not be changed.'); }
    }
    sending=false; const last=told; told=null;
    if(last) F.hooks.stats(last); else if(refused&&onPane()) renderMenubarSettings();
  }
  const mbBarItems_nb=mbBarItems; mbBarItems=function(){ mbBarItems_nb.apply(this,arguments); sync(); };

  /* The readings, out of the same drawers the menu bar gets. Before the first one, a dash. */
  const got=k=>READ&&READ[k]||{text:'—',value:0,lines:['↑ —','↓ —'],history:[]};
  mbwText=k=>esc(got(k).text); mbwVal=k=>got(k).value;
  mbwRead=got;
  mbwHist=k=>{ const h=got(k).history.slice(-24); return h.length>1?h:[got(k).value,got(k).value]; };
  const mbWidget_f=mbWidget;
  mbWidget=function(k,w){ return k==='net'&&w.style==='mini'?`${w.icon?ico('net'):''}<span class="mbw-mini mbw-net">${got(k).lines.map(l=>`<i>${esc(l)}</i>`).join('')}</span>`:mbWidget_f.apply(this,arguments); };
  function paint(){
    mbwPreview();
    $$('#v-settings [data-mbw-row]').forEach(row=>{ const k=row.dataset.mbwRow, w=MB.w[k], now=row.querySelector('.mbw-now .mbw');
      row.hidden=k==='battery'&&!!READ&&!READ.battery; // a Mac without a battery has nothing to show
      if(now) now.innerHTML=mbWidget(k,w);
      row.querySelectorAll('.mbw-pick').forEach(p=>{ p.querySelector('.mbw-sample').innerHTML=mbWidget(k,mbwAs(w,p.dataset.v)); }); });
  }
  F.hooks.read=data=>{
    READ=Object.fromEntries(F.build(data,{cpu:[],memory:[],gpu:[]},{groupApplications:true}).drawers.map(d=>[d.id,{...B.read(d),history:d.history||[]}]));
    if(data.battery) M.battMood=data.battery.mood||null;
    if(Array.isArray(data.cpu_cores_percent)&&data.cpu_cores_percent.length) M.cores=data.cpu_cores_percent;
    paint();
  };
  let opened=false;
  const renderMenubar_f=renderMenubarSettings; renderMenubarSettings=function(){ renderMenubar_f.apply(this,arguments); if(READ) paint(); };
  const renderSettings_nb=renderSettings; renderSettings=function(){ const r=renderSettings_nb.apply(this,arguments), on=onPane(); if(on&&!opened) F.hooks.refresh(); opened=on; return r; };
}
