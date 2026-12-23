/* ── System (Phase D5): System overview, Startup items and Security check run on 1.0.190's own code (OfficeKitSysCode)
   and routes, in the prototype's markup. The overview reads this Mac every 2 s while its page is on screen in a focused
   window (1.0.190), nothing while closed; Startup items and Security check read on open. A paid page reads nothing on a
   locked Mac: its routes are paid, and 1.0.190 never opened them while locked. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const SC=OfficeKitSysCode, OV=SC.overview;
  const here=s=>st.view==='tool'&&st.spec===s;
  const onPage=c=>st.view==='tool'&&st.spec&&st.spec.custom===c;
  const apiJson=async path=>{ const r=await window.fetch(OfficeKitApi.url(path),{cache:'no-store'}); let b=null; try{ b=await r.json(); }catch(_){ b=null; }
    if(!r.ok) throw Error(typeof (b&&b.detail)==='string'?b.detail:'This Mac could not be read. Try again.');
    if(!b||typeof b!=='object') throw Error('OfficeKit received an incomplete system report.'); return b; };

  /* ══ System overview (assets/officekit-system-overview.js) ══ */
  const SO={sort:'cpu',info:null,resources:null,timer:0,busy:false,cpuH:[],tiles:null,rows:[],apps:[],tips:[],quitting:null,msg:'',bad:false,loaded:false,seq:0};
  const SORTS=[['cpu','CPU'],['memory','Memory'],['energy','Energy']];
  const temp=async()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; if(typeof f!=='function') return null;
    try{ return OV.cpuTemperature(await f('system_sensor_metrics')); }catch(_){ return null; } };
  async function soTick(){
    if(SO.busy||!onPage('system-monitor')) return; SO.busy=true; const seq=SO.seq;
    try{
      const [metrics,t,list,mem]=await Promise.all([apiJson('/api/system/metrics'),temp(),apiJson(`/api/system/processes?limit=8&sort_by=${SO.sort}`).catch(()=>null),
        SO.sort==='memory'?Promise.resolve(null):apiJson('/api/system/processes?limit=1&sort_by=memory').catch(()=>null)]);
      if(!SO.info) SO.info=await apiJson('/api/system/info').catch(()=>null);
      if(!SO.resources&&canRun(BYID[st.spec.id]||{})) SO.resources=await apiJson('/api/system/resources').catch(()=>null);
      if(seq!==SO.seq) return;
      if(typeof metrics.cpu_percent==='number'&&Number.isFinite(metrics.cpu_percent)){ SO.cpuH.push(Math.min(100,Math.max(0,metrics.cpu_percent))); if(SO.cpuH.length>48) SO.cpuH.shift(); }
      SO.tiles=OV.buildTiles(metrics,t); SO.rows=OV.thisMacRows(SO.info,metrics);
      const apps=list&&Array.isArray(list.applications)?list.applications:null; if(apps) SO.apps=apps;
      SO.tips=OV.buildSuggestions({info:SO.info,metrics,topMemoryApp:((SO.sort==='memory'?SO.apps:mem&&mem.applications)||[])[0]||null});
      SO.loaded=true; if(SO.bad){ SO.msg=''; SO.bad=false; }
    }catch(e){ if(seq===SO.seq){ SO.msg=(e&&e.message)||'This Mac could not be read. Try again.'; SO.bad=true; } }
    finally{ SO.busy=false; if(onPage('system-monitor')) BESPOKE['system-monitor'].paint(); }
  }
  function soSchedule(){ clearTimeout(SO.timer); if(!onPage('system-monitor')) return;
    SO.timer=setTimeout(async()=>{ if(!document.hidden&&document.hasFocus()) await soTick(); soSchedule(); },2000); }
  const soStop=()=>{ clearTimeout(SO.timer); SO.timer=0; SO.seq+=1; SO.cpuH=[]; SO.tiles=null; SO.loaded=false; SO.msg=''; SO.bad=false; SO.apps=[]; SO.tips=[]; SO.rows=[]; };
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden&&onPage('system-monitor')) soTick(); });
  const soPaint={v:null,t:null,spec:null};
  BESPOKE['system-monitor']=(spec,v,t)=>{
    soPaint.v=v; soPaint.t=t; soPaint.spec=spec;
    v.onclick=e=>{ const s=e.target.closest('[data-ss]'), q=e.target.closest('[data-quit]');
      if(s){ if(s.dataset.ss!==SO.sort){ SO.sort=s.dataset.ss; SO.apps=[]; BESPOKE['system-monitor'].paint(); soTick(); } return; }
      if(q){ const pid=+q.dataset.quit, name=q.dataset.name||'this app'; if(!gate(`Quitting ${name}`,'power',()=>openTool(t.id,true))) return;
        sheet(`<h2>Quit ${esc(name)}?</h2><p class="sub">Any unsaved changes in ${esc(name)} may be lost.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="so-quit">Quit</button></div>`);
        $('#so-quit').onclick=()=>{ closeSheet(); soQuit(pid,name); }; } };
    BESPOKE['system-monitor'].paint();
    if(!SO.timer){ soTick().then(soSchedule); SO.timer=-1; }
  };
  BESPOKE['system-monitor'].paint=()=>{ const {v,t,spec}=soPaint; if(!v||!here(spec)) return;
    const T=SO.tiles, n=x=>esc(String(x)), dash='—', chart=getComputedStyle(document.documentElement).getPropertyValue('--chart').trim();
    const cpuBig=T?n(T.cpu.value.replace(/%$/,'')):dash, cpuUnit=T&&/%$/.test(T.cpu.value)?'<small>%</small>':'';
    const memBig=T?n(T.memory.value):dash, memUnit=T&&T.memory.unit?`<small>${n(T.memory.unit)}</small>`:'';
    const disk=T&&T.disk, batt=T&&T.battery, cols=batt||!T?4:3;
    const warn=SO.tips.filter(x=>x.tone==='warn').length;
    const apps=SO.apps.slice(0,8);
    v.innerHTML=`<div class="tool" style="max-width:none"><div style="display:flex;gap:10px;align-items:center;margin-bottom:14px"><span class="chip-ok">Live</span><span class="faint" style="font-size:12.5px" title="${esc(OV.aboutText(SO.resources))}">Updates every 2 s while open · read from this Mac only, nothing is sent or kept</span></div>${lockLine(t)}
    <div class="split" style="grid-template-columns:1fr 300px"><div>
      <div class="dash" style="grid-template-columns:repeat(${cols},1fr)">
        <div class="tile"><h3>${ico('cpu')}CPU</h3><div class="big"><span id="sm-cpu">${cpuBig}</span>${cpuUnit}</div><div class="sub">${T?n(T.cpu.detail):''}</div><svg class="spark" id="sm-cpug" viewBox="0 0 200 44" preserveAspectRatio="none">${spark(SO.cpuH,100,chart)}</svg></div>
        <div class="tile"><h3>${ico('mem')}Memory</h3><div class="big"><span id="sm-mem">${memBig}</span>${memUnit}</div><div class="sub">${T?n(T.memory.detail):''}</div></div>
        <div class="tile"><h3>${ico('disk')}Disk</h3><div class="big">${disk?n(disk.value):dash}${disk&&disk.unit?`<small>${n(disk.unit)}</small>`:''}</div><div class="sub">${disk?n(disk.detail):''}${disk&&disk.unit?' · <a class="link" data-tool="storage_analyzer">Free up space</a>':''}</div></div>
        ${batt||!T?`<div class="tile"><h3>${ico('batt')}Battery</h3><div class="big">${batt?`${n(batt.value.replace(/%$/,''))}<small>%</small>`:dash}</div><div class="sub">${batt?n(batt.detail):''}</div></div>`:''}</div>
      <div class="card" style="margin-top:12px"><div style="display:flex;align-items:center;margin-bottom:6px"><h2 style="margin:0">What’s using your Mac</h2><div class="seg" style="margin-left:auto">${SORTS.map(([k,l])=>`<button aria-pressed="${k===SO.sort}" data-ss="${k}">${l}</button>`).join('')}</div></div>
        ${apps.length?`<table class="tb"><thead><tr><th>App</th><th>CPU</th><th class="r">Memory</th><th></th></tr></thead><tbody>${apps.map(a=>{ const cpu=Math.min(100,Math.max(0,Number(a.cpu_percent)||0)), name=a.name||'App';
          return `<tr><td>${esc(name)}${Number.isInteger(a.process_count)&&a.process_count>1?` <span class="faint">${a.process_count}</span>`:''}</td><td><span style="display:inline-block;width:60px;height:5px;border-radius:3px;background:var(--raised);vertical-align:middle;margin-right:8px"><i style="display:block;height:100%;width:${cpu}%;border-radius:3px;background:var(--chart)"></i></span>${Math.round(cpu)}%</td><td class="r">${esc(OV.formatMemory(a.memory_bytes))}</td><td class="r">${a.is_killable===true&&Number.isInteger(a.pid)?(SO.quitting===a.pid?'<span class="faint">Quitting…</span>':`<a class="link" data-quit="${a.pid}" data-name="${esc(name)}" aria-label="Quit ${esc(name)}">Quit</a>`):''}</td></tr>`; }).join('')}</tbody></table>`
          :`<p class="faint mf-empty">${SO.loaded?'No apps to show.':'Reading this Mac…'}</p>`}</div></div>
    <div><div class="card"><h2>For this Mac${SO.tips.length?` · ${warn?`${warn} suggestion${warn===1?'':'s'}`:'all good'}`:''}</h2><div class="rlist">${SO.tips.map(x=>`<div class="li"${x.tone==='warn'?' style="color:var(--warn)"':''}><b${x.tone==='warn'?' style="color:var(--ink)"':''}>${x.tone==='warn'?'':'✓ '}${esc(x.title)}</b><span>${esc(x.detail)}${x.link?` <a class="link" data-tool="${esc(x.link.tool)}">${esc(x.link.label)}</a>`:''}</span></div>`).join('')}</div></div>
      <div class="card"><h2>This Mac</h2><div class="kv">${SO.rows.map(x=>`<div class="row"><span>${esc(x[0])}</span><b style="font-size:13px">${esc(x[1])}</b></div>`).join('')}</div><p class="faint" style="font-size:12px;margin-top:8px">No serial number, user name or network details.</p></div></div></div></div>`;
    hydrate(v);
    ownBar(esc(SO.msg||'Read from this Mac · nothing sent'),[{l:'Copy summary',p:1,dis:!SO.tiles,fn:paidOr(t,t.n,soCopy)}],SO.bad?'bad':SO.msg?'ok':'');
  };
  async function soCopy(){ if(!SO.tiles) return;
    try{ await resultCopy(OV.summaryText(SO.rows,SO.tiles)); SO.msg='Summary copied.'; SO.bad=false; }
    catch(_){ SO.msg='Could not copy the summary. Try again.'; SO.bad=true; }
    BESPOKE['system-monitor'].paint(); }
  async function soQuit(pid,name){
    if(!Number.isInteger(pid)||pid<2||SO.quitting) return; SO.quitting=pid; BESPOKE['system-monitor'].paint();
    try{ const r=await window.fetch(OfficeKitApi.url('/api/system/processes/terminate'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pid,force:false})});
      const b=await r.json().catch(()=>({})); if(!r.ok) throw Error(typeof b.detail==='string'?b.detail:`Could not quit ${name}.`);
      SO.msg=`${name} quit.`; SO.bad=false; }
    catch(e){ SO.msg=(e&&e.message)||`Could not quit ${name}.`; SO.bad=true; }
    finally{ SO.quitting=null; await soTick(); } }

  /* ══ Startup items (assets/officekit-startup.js) ══ */
  const SU={items:[],view:'idle',message:'',pending:new Set(),token:0,msg:'',bad:false};
  async function suLoad(){ const token=++SU.token; SU.view=SU.items.length?SU.view:'loading'; SU.msg=''; SU.bad=false; suPaint();
    try{ const list=SC.startup.validateList(await SC.request('/api/startup-items')); if(token!==SU.token) return; SU.items=list.items; SU.pending=new Set(); SU.view='results'; }
    catch(e){ if(token!==SU.token) return; SU.items=[]; SU.view='message'; SU.message=SC.message(e,'The startup items could not be read. Try again.'); }
    suPaint(); }
  async function suSet(id,enabled){
    const i=SU.items.findIndex(x=>x.id===id), item=SU.items[i];
    if(!item||!item.switchable||SU.pending.has(id)||item.enabled===enabled) return;
    SU.items[i]={...item,enabled}; SU.pending.add(id); SU.msg=''; SU.bad=false; suPaint();
    try{ const updated=SC.startup.validateItem(await SC.native('startup_item_set',{itemId:id,enabled})); if(updated.id!==id) throw Error('OfficeKit returned an unexpected answer. Try again.');
      const k=SU.items.findIndex(x=>x.id===id); if(k>=0) SU.items[k]=updated; SU.pending.delete(id); SU.msg=`${updated.name} is ${updated.enabled?'on':'off'}.`; }
    catch(e){ const k=SU.items.findIndex(x=>x.id===id); if(k>=0) SU.items[k]={...SU.items[k],enabled:item.enabled}; SU.pending.delete(id);
      SU.msg=SC.message(e,`${item.name} could not be switched ${enabled?'on':'off'}.`); SU.bad=true; }
    suPaint(); }
  const suPaintRef={v:null,t:null,spec:null};
  function suPaint(){ const {v,t,spec}=suPaintRef; if(!v||!here(spec)) return;
    const locked=!canRun(t); let body;
    if(locked) body='';
    else if(SU.view==='loading'||SU.view==='idle') body='<p class="muted" style="font-size:13px">Reading startup items…</p>';
    else if(SU.view==='message') body=`<div class="card"><b>${esc(SU.message)}</b></div>`;
    else if(!SU.items.length) body=`<div class="card"><b>No startup items were found.</b><p class="muted" style="font-size:13px;margin-top:4px">Nothing starts in the background when you log in, apart from macOS itself.</p></div>`;
    else body=`<p class="muted" style="font-size:13px;margin-bottom:12px">${esc(SC.startup.summary(SU.items))}</p>${SC.startup.sections.map(([scope,label])=>{ const rows=SU.items.filter(x=>x.scope===scope); if(!rows.length) return '';
      return `<div class="scard" style="max-width:none"><h2>${esc(label)}</h2>${rows.map(r=>{ const sw=r.switchable&&!SU.pending.has(r.id), letter=((r.name.match(/[\p{L}\p{N}]/u)||['?'])[0]).toUpperCase();
        const sub=r.broken?'Its program is missing':`${r.publisher||'Unknown maker'}${r.switchable?'':' · can’t be switched here'}`;
        return `<div class="srow ${r.switchable?'swrow':''}" ${r.switchable?`role="switch" aria-checked="${r.enabled}" ${sw?'tabindex="0"':'aria-disabled="true"'} data-su="${esc(r.id)}"`:''} aria-label="${esc(r.name)} starts at login"><span class="well" style="width:30px;height:30px;font:600 12px var(--font);color:hsl(${SC.hue(r.label)} 42% 46%)">${esc(letter)}</span><span class="t"><b>${esc(r.name)}</b><span data-tip="${esc(r.label)}">${esc(sub)}</span></span>${r.broken?'<span class="chip-warn">Broken</span>':''}${r.switchable?'<span class="sw"></span>':`<span class="faint" style="font-size:12.5px">${r.enabled?'On':'Off'}</span>`}</div>`; }).join('')}</div>`; }).join('')}`;
    const foot=locked?'':`<p class="faint" style="font-size:12.5px">Apps that add themselves to Login Items are managed by macOS. ${SC.hasNative()?'<a class="link" data-mfli>Open Login Items in System Settings</a>':'They are in System Settings › General › Login Items.'}</p>`;
    v.innerHTML=`<div class="tool" style="max-width:780px"><p class="lede">${esc(SC.startup.description)}</p>${lockLine(t)}${body}${foot}</div>`;
    hydrate(v); ownBar(esc(locked?'':SU.view==='message'?'Nothing was changed.':SU.msg||'Switch changes apply at once.'),[],SU.bad?'bad':''); }
  BESPOKE.startup=(spec,v,t)=>{ Object.assign(suPaintRef,{v,t,spec});
    v.onclick=async e=>{
      if(e.target.closest('[data-mfli]')){ try{ await SC.native('security_settings_open',{pane:'login-items'}); }catch(err){ SU.msg=SC.message(err,'System Settings could not be opened.'); SU.bad=true; suPaint(); } return; }
      const r=e.target.closest('[data-su]'); if(!r||r.getAttribute('aria-disabled')==='true') return; if(!gate(t.n,'power',()=>openTool(t.id,true))) return;
      const it=SU.items.find(x=>x.id===r.dataset.su); if(it) suSet(it.id,!it.enabled); };
    v.onkeydown=e=>{ if((e.key===' '||e.key==='Enter')&&e.target.closest&&e.target.closest('[data-su]')){ e.preventDefault(); e.target.click(); } };
    suPaint(); if(canRun(t)&&SU.loadedFor!==st.openSeq){ SU.loadedFor=st.openSeq; suLoad(); } };

  /* ══ Security check (assets/officekit-security.js) ══ */
  const SE={status:null,view:'idle',message:'',token:0,msg:'',bad:false};
  async function seLoad(){ const token=++SE.token; SE.view='loading'; sePaint();
    try{ const s=SC.security.validate(await SC.request('/api/security-status')); if(token!==SE.token) return; SE.status=s; SE.view='results'; }
    catch(e){ if(token!==SE.token) return; SE.view='message'; SE.message=SC.message(e,'The security status could not be read. Try again.'); }
    sePaint(); }
  const sePaintRef={v:null,t:null,spec:null};
  function sePaint(){ const {v,t,spec}=sePaintRef; if(!v||!here(spec)) return;
    const locked=!canRun(t), names=new Map(SC.security.items); let body='';
    if(locked) body='';
    else if(SE.view==='loading'||SE.view==='idle') body=`<div class="card"><b>Checking…</b>${SE.status?'':'<p class="muted" style="font-size:13px;margin-top:4px">Reading the protection settings on this Mac. Nothing goes over the network.</p>'}</div>`;
    else if(SE.view==='message') body=`<div class="card"><b>${esc(SE.message)}</b> <a class="link" data-mfagain>Check again</a></div>`;
    else { const r=SE.status, s=SC.security.summary(r.items);
      body=`<div class="card"><div style="display:flex;align-items:baseline;gap:10px"><span style="font:600 30px var(--display);${s.attention?'color:var(--warn)':''}">${esc(s.figure)}</span><span class="muted">${esc(s.lead)}${s.note?` <b style="font-weight:600">${esc(s.note)}</b>`:''}</span></div><p class="faint" style="font-size:12.5px">Checked ${esc(SC.ago(Date.now()/1000-r.checkedAt))} · <a class="link" data-mfagain>Check again</a></p></div>
        <div class="scard" style="max-width:none;margin-top:12px"><h2>Protections</h2>${r.items.map(x=>{ const [label,tone]=SC.security.states[x.state], att=SC.security.needsAttention(x);
          return `<div class="srow"><span class="t"><b>${esc(names.get(x.id))}</b><span>${esc(x.detail)}</span></span><span class="${tone==='ok'?'chip-ok':tone==='unknown'?'chip-n':'chip-warn'}">${esc(label)}</span>${att?(SC.security.panes[x.id]?(SC.hasNative()?`<button class="row-act" data-mfset="${esc(x.id)}">Open Settings</button>`:''):`<span class="faint" style="font-size:12px">${esc(SC.security.recovery)}</span>`):''}</div>`; }).join('')}</div>`; }
    v.innerHTML=`<div class="tool" style="max-width:820px"><p class="lede">${esc(SC.security.description)}</p>${lockLine(t)}${body}</div>`;
    hydrate(v); ownBar(esc(locked?'':SE.msg||'Nothing was changed.'),[],SE.bad?'bad':''); }
  BESPOKE['mf-security']=(spec,v,t)=>{ Object.assign(sePaintRef,{v,t,spec});
    v.onclick=async e=>{ let el;
      if(e.target.closest('[data-mfagain]')){ if(canRun(t)) seLoad(); return; }
      if((el=e.target.closest('[data-mfset]'))){ const pane=SC.security.panes[el.dataset.mfset]; if(!pane) return;
        try{ await SC.native('security_settings_open',{pane}); }catch(err){ SE.msg=SC.message(err,'System Settings could not be opened.'); SE.bad=true; sePaint(); } } };
    sePaint(); if(canRun(t)&&SE.loadedFor!==st.openSeq){ SE.loadedFor=st.openSeq; SE.msg=''; SE.bad=false; seLoad(); } };

  /* ── open and leaving: each page loads on open (1.0.190); the overview stops reading when it leaves the screen ── */
  st.openSeq=0;
  const openTool_sys=openTool;
  openTool=function(id,rerender){ const spec=SPECS[id];
    if(!rerender||!spec||spec!==st.spec) st.openSeq+=1;
    if(st.spec&&st.spec.custom==='system-monitor'&&(!spec||spec.custom!=='system-monitor'||spec!==st.spec)) soStop();
    return openTool_sys.apply(this,arguments); };
  const show_sys=show;
  show=function(view){ if(view!=='tool'&&st.spec&&st.spec.custom==='system-monitor') soStop(); return show_sys.apply(this,arguments); };
}
