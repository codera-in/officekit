/* ── Calculators and Unit converters (Phase D1): the real API and the 1.0.190 logic; fixture mode keeps the prototype's ── */
const CALC={seq:0,timer:null,zones:null,twice:null,panel:null};
// One POST with a bounded wait, as the page's fetch: {status, body}; status 0 when the API could not be reached.
async function calcPost(path,body){
  const ctl=new AbortController(), timer=setTimeout(()=>ctl.abort(),15000);
  try{
    const r=await window.fetch(OfficeKitApi.url(path),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:ctl.signal});
    let data=null; try{ data=await r.json(); }catch(_){ data=null; }
    return {status:r.status,body:data};
  }catch(_){ return {status:0,body:null}; }
  finally{ clearTimeout(timer); }
}
const calcHere=spec=>st.spec===spec&&st.view==='tool';
// The age calculator's "on this date" starts as today on this Mac (slice onShown).
const calcToday=()=>{ const t=new Date(), p=n=>String(n).padStart(2,'0'); return `${t.getFullYear()}-${p(t.getMonth()+1)}-${p(t.getDate())}`; };
const tzKey=v=>[v.date,v.time,v.from].map(x=>String(x??'').trim()).join('|');
// One live run (slice runLive): the latest edit wins, an older answer never replaces a newer one.
async function calcRun(spec){
  const ts=tstate(spec), t=BYID[spec.id], seq=++CALC.seq;
  ts.calcPending=false;
  if(!canRun(t)){ ts.result=null; ts.error=null; ts.snap=null; if(calcHere(spec)){ paintResult(spec); bar(spec); } return; }
  let req;
  try{ req=OfficeKitCalculators.request(spec.id,ts.values); }
  catch(e){ ts.result=null; ts.snap=null; ts.error=e.message; if(calcHere(spec)){ paintResult(spec); bar(spec); } return; }
  ts.calcPending=true; if(calcHere(spec)) bar(spec);
  const {status,body}=await calcPost(req.path,req.body);
  if(seq!==CALC.seq) return;
  ts.calcPending=false;
  if(spec.id==='time_zone_converter') CALC.twice=status===422&&body&&/^AMBIGUOUS_TIME: /.test(body.detail||'')?tzKey(ts.values):(CALC.twice===tzKey(ts.values)?CALC.twice:null);
  if(status===200){
    try{ ts.result=OfficeKitCalculators.answer(spec.id,req,body,ts.values); ts.error=null; ts.snap=OfficeKitCalculators.snapshot(spec.id,req,body,new Date().toISOString()); }
    catch(e){ ts.result=null; ts.snap=null; ts.error=e.message; }
  } else { ts.result=null; ts.snap=null; ts.error=OfficeKitCalculators.readError(spec.id,status,body,ts.values); }
  if(calcHere(spec)){ paintResult(spec); bar(spec); hydrate($('#v-tool')); }
}

/* Copy (assets/officekit-results.js copyText) and the file save (downloadBlob): native in the app, the browser's otherwise. */
async function calcCopyText(text){
  if(typeof text!=='string'||!text.length) throw Error('There is no result to copy.');
  if(new TextEncoder().encode(text).byteLength>8*1024*1024) throw Error('Too large to copy—download the complete result.');
  const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
  try{ if(typeof invoke==='function') await invoke('result_copy_text',{text}); else await navigator.clipboard.writeText(text); }
  catch(_){ throw Error('Clipboard access failed. Download the result instead.'); }
}
async function calcSaveBlob(blob,fileName){
  if(!(blob instanceof Blob)||blob.size>64*1024*1024) throw Error('Result exceeds the 64 MiB save limit.');
  const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
  if(typeof invoke==='function'){
    try{
      const bytes=new Uint8Array(await blob.arrayBuffer()), chunks=[];
      for(let i=0;i<bytes.length;i+=32768) chunks.push(String.fromCharCode(...bytes.subarray(i,i+32768)));
      const outcome=await invoke('result_save',{suggestedName:fileName,base64Data:btoa(chunks.join(''))});
      if(outcome===null) return {state:'cancelled',name:fileName};
      if(!outcome||outcome.state!=='saved') throw Error('Invalid outcome');
      return {state:'saved',name:outcome.name||fileName};
    }catch(_){ throw Error('The result could not be saved. Try another destination.'); }
  }
  const href=URL.createObjectURL(blob);
  try{ const a=document.createElement('a'); a.href=href; a.download=fileName; document.body.append(a); a.click(); a.remove(); }
  catch(_){ throw Error('The download could not be started. Try again.'); }
  finally{ setTimeout(()=>URL.revokeObjectURL(href),1000); }
  return {state:'download-started',name:fileName};
}

/* Download…: the prototype's Export result sheet with the real snapshot, then POST /api/export/result. */
const EXPORT_FORMAT={md:'markdown',jpg:'jpeg'};
async function calcExport(){
  const x=HX.exp, m=$('#ok-xmsg'), b=$('[data-ok-xgo]'); if(!x||!x.snap||!b) return;
  const format=EXPORT_FORMAT[$('#ok-xf').value]||$('#ok-xf').value, lbl=b.innerHTML;
  m.className='amsg'; m.textContent='Preparing a complete export…'; b.disabled=true; b.innerHTML='<span class="spin"></span>Preparing…';
  try{
    const req=JSON.stringify(OfficeKitResults.exportRequest(x.snap,format,$('#ok-xa').checked));
    if(new TextEncoder().encode(req).length>2*1024*1024) throw Error('The export request exceeds the 2 MiB safety limit.');
    let r; try{ r=await window.fetch(OfficeKitApi.url('/api/export/result'),{method:'POST',headers:{'Content-Type':'application/json'},body:req}); }
    catch(_){ throw Error('The result could not be exported.'); }
    if(!r.ok){ let message='The result could not be exported.'; try{ const e=await r.json(); if(typeof e?.detail==='string'&&e.detail.length<=240) message=e.detail; }catch(_){ /* keep the safe text */ } throw Error(message); }
    if(!(r.headers.get('content-type')||'').toLowerCase().startsWith(OfficeKitResults.MEDIA_TYPES[format])) throw Error('OfficeKit returned a file in an unexpected format. Nothing was downloaded.');
    const blob=await r.blob();
    if(!(blob instanceof Blob)||blob.size<1||blob.size>64*1024*1024) throw Error('The export response was empty or exceeded the 64 MiB output limit.');
    const name=OfficeKitResults.exportFileName(x.snap.toolId,format), outcome=await calcSaveBlob(blob,name);
    if(outcome.state==='cancelled'){ m.textContent=''; return; }
    lastPress={el:b,t:performance.now()}; closeSheet(); toast(outcome.state==='saved'?`Saved ${outcome.name}.`:`Download started: ${name}.`);
  }catch(e){ m.className='amsg err'; m.textContent=e&&e.message||'The result could not be exported.'; }
  finally{ b.disabled=false; b.innerHTML=lbl; }
}

/* Save result: the record store's saved results, once per exact result (officekitRenderCalculationActions). */
function calcSave(spec,el){
  const snap=tstate(spec).snap; if(!snap) return;
  const loaded=REC?REC.read():{ok:false,code:'storage-unavailable'};
  if(!loaded.ok){ recFail(loaded.code||'storage-unavailable'); return; }
  if(loaded.state.savedResults.some(i=>i.toolId===snap.toolId&&JSON.stringify(i.inputs)===JSON.stringify(snap.inputs)&&JSON.stringify(i.result)===JSON.stringify(snap.result))){ toast('This exact result is already saved in History.'); return; }
  const saved=REC.saveResultSnapshot(snap);
  if(!saved.ok){ recFail(saved.code); toast('Could not save this result. Your calculation is unchanged.'); return; }
  toast('Saved on this device. Find it in History → Saved results.'); el.textContent='Saved';
}

/* Time zones: every zone the API knows, as suggestions (slice loadTimeZones; retried after a failure). */
function calcZones(){
  if(CALC.zones==='loading') return;
  if(Array.isArray(CALC.zones)){
    let dl=$('#ok-tz'); if(!dl){ dl=document.createElement('datalist'); dl.id='ok-tz'; dl.innerHTML=CALC.zones.map(z=>`<option value="${esc(z)}"></option>`).join(''); $('#win').appendChild(dl); }
    ['#f-from','#f-zone'].forEach(s=>{ const i=$(s); if(i) i.setAttribute('list','ok-tz'); });
    return;
  }
  CALC.zones='loading';
  OfficeKitApi.json('/api/calculator/time-zones').then(d=>{ CALC.zones=Array.isArray(d&&d.zones)?d.zones.filter(z=>typeof z==='string'):null; if(CALC.zones) calcZones(); },()=>{ CALC.zones=null; });
}

/* The Color converter runs on the 1.0.190 page's own model (assets/officekit-color.js, bundled). */
function colorCompute(v){
  const C=window.OfficeKitColor, p=C.parseColor(String(v.color??''));
  if(!p.ok) throw new Error(p.message);
  const c=p.color, f=k=>C.formatColor(c,k), checks=C.contrastChecks(c), badge=x=>`${x.text} · ${x.pass?'AA':'Fail'}`;
  return {kind:'kv',title:`✓ ${C.describe(p)}`,items:[['HEX',f('hex')],['RGB',f('rgb')],['HSL',f('hsl')],['HSV',f('hsv')],['Swift',f('swift')],[checks[0].label,badge(checks[0])],[checks[1].label,badge(checks[1])]],
    swatch:`rgb(${c.r} ${c.g} ${c.b} / ${c.a})`,opacity:Math.round(c.a*100),note:'Contrast is for the solid colour (opacity ignored).',copy:true,download:false};
}
const COLOR_FMT={HEX:'hex',RGB:'rgb',HSL:'hsl',HSV:'hsv',Swift:'swift'};
const colorStore=()=>{ try{ return window.localStorage; }catch(_){ return null; } };
function colorRemember(ts){ const C=window.OfficeKitColor; ts.recent=(ts.recent||[]).filter(h=>/^#[0-9A-F]{6}(?:[0-9A-F]{2})?$/i.test(h)).slice(0,C.RECENT_LIMIT); C.saveRecent(colorStore(),ts.recent); try{ colorStore().setItem('officekit.colorConverter.copyFormat',COLOR_FMT[ts.fmt]||'hex'); }catch(_){ /* storage may be off */ } }
// A new colour into the field, as typing it would (the screen's own debounce redraws).
function colorSet(hex){ const i=$('#cpin'); if(!i) return; i.value=hex; i.dispatchEvent(new Event('input',{bubbles:true})); }
async function colorCopy(spec,k){
  const ts=tstate(spec), v=$('#v-tool'), row=(ts.last&&ts.last.items||[]).find(x=>x[0]===k); if(!row) return;
  try{ await calcCopyText(row[1]); }catch(_){ toast('Could not copy. Try again.'); const s=$('#status'); if(s) s.textContent='Could not copy. Try again.'; return; }
  if(v&&v._copy) v._copy(k); colorRemember(ts);
}
async function colorPick(spec){
  const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke, s=()=>$('#status');
  if(typeof invoke!=='function'){ if(s()) s().textContent='Pick from screen is unavailable.'; return; }
  if(s()) s().textContent='Click anywhere on screen to pick a colour. Esc cancels.';
  try{
    const p=await invoke('color_sample_screen');
    if(!p){ if(s()) s().textContent='Pick cancelled.'; return; }
    if(!['red','green','blue'].every(k=>Number.isInteger(p[k])&&p[k]>=0&&p[k]<=255)||typeof p.alpha!=='number'||p.alpha<0||p.alpha>1) throw new Error('That colour could not be read. Try another spot.');
    const ts=tstate(spec), hex=window.OfficeKitColor.formatColor({r:p.red,g:p.green,b:p.blue,a:p.alpha},'hex');
    ts.recent=window.OfficeKitColor.addRecent(ts.recent,hex); colorRemember(ts); colorSet(hex);
    setTimeout(()=>{ if(s()) s().textContent=`Picked ${hex} from the screen.`; },200);
  }catch(e){ if(s()) s().textContent=typeof e==='string'?e:e&&e.message||'Pick from screen is unavailable.'; }
}
// "Colours…": the macOS colour panel through a colour well; its colour keeps the current opacity.
function colorPanel(spec){
  if(!CALC.panel){ const i=document.createElement('input'); i.type='color'; i.hidden=true; i.setAttribute('aria-hidden','true'); document.body.appendChild(i); CALC.panel=i;
    i.addEventListener('input',()=>{ const C=window.OfficeKitColor, sp=SPECS.color_converter, ts=tstate(sp), p=C.parseColor(i.value), now=C.parseColor(String(ts.values.color??'')); if(p.ok) colorSet(C.formatColor({...p.color,a:now.ok?now.color.a:1},'hex')); });
    i.addEventListener('change',()=>{ const C=window.OfficeKitColor, ts=tstate(SPECS.color_converter), p=C.parseColor(i.value); if(p.ok){ ts.recent=C.addRecent(ts.recent,C.formatColor({...p.color,a:1},'hex')); colorRemember(ts); } }); }
  CALC.panel.click();
}

if(OfficeKitData.source==='real'){
  // No calculator computes on its own: the API answers; the page keeps that answer for repaints.
  OfficeKitCalculators.ids.forEach(id=>{ const s=SPECS[id]; if(!s) return;
    s.compute=id==='time_zone_converter'
      ?v=>{ if(CALC.twice&&CALC.twice===tzKey(v)) throw new Error('happens twice'); return tstate(s).result; }
      :()=>tstate(s).result; });
  if(SPECS.color_converter){ SPECS.color_converter.compute=colorCompute; }
  const recompute_calc=recompute;
  recompute=function(spec,now){
    if(!spec||!OfficeKitCalculators.has(spec.id)) return recompute_calc.apply(this,arguments);
    clearTimeout(rcT); clearTimeout(CALC.timer);
    const ts=tstate(spec);
    if(spec.id==='age_calculator'&&!String(ts.values.asOf||'').trim()&&!ts.asOfSet){ ts.asOfSet=true; ts.values.asOf=calcToday(); const i=$('#f-asOf'); if(i) i.value=ts.values.asOf; }
    if(now) return calcRun(spec);
    ts.calcPending=true; if(calcHere(spec)) bar(spec);
    CALC.timer=setTimeout(()=>calcRun(spec),300); // slice LIVE_DELAY_MS
  };
  // Copy and Download… act on the answer on screen; while inputs wait for their answer they are off.
  const bar_calc=bar;
  bar=function(spec){
    bar_calc.apply(this,arguments);
    if(!spec||!OfficeKitCalculators.has(spec.id)||!calcHere(spec)) return;
    const ts=tstate(spec), off=!!ts.calcPending||!ts.snap&&spec.id!=='units_convert';
    ['#b-copy','#b-dl'].forEach(s=>{ const b=$(s); if(b&&!b.hidden) b.disabled=off; });
    if(spec.id==='time_zone_converter'||spec.id==='work_hours') calcZones();
  };
  const barClick_calc=barClick;
  barClick=function(id){
    const spec=st.spec;
    if(spec&&spec.id==='color_converter'&&id==='b-act'&&!(tstate(spec).generic)){ colorCopy(spec,tstate(spec).fmt||'HEX'); return; }
    if(spec&&OfficeKitCalculators.has(spec.id)&&id==='b-copy'){
      const ts=tstate(spec); if(!ts.snap||ts.calcPending) return;
      calcCopyText(OfficeKitResults.snapshotText(ts.snap)).then(()=>toast('Result copied with inputs and units.'),e=>toast(e.message));
      return;
    }
    return barClick_calc.apply(this,arguments);
  };
  // Window capture runs before the prototype's document listeners for the same clicks.
  window.addEventListener('click',e=>{
    const q=s=>e.target.closest&&e.target.closest(s), spec=st.spec; let el;
    if(q('[data-ok-xgo]')&&HX.exp&&HX.exp.snap){ e.preventDefault(); e.stopImmediatePropagation(); calcExport(); return; }
    if(!spec||st.view!=='tool') return;
    if(OfficeKitCalculators.has(spec.id)){
      if((el=q('[data-pcsave]'))){ e.preventDefault(); e.stopImmediatePropagation(); calcSave(spec,el); return; }
      if(q('#b-dl')){
        e.preventDefault(); e.stopImmediatePropagation();
        const ts=tstate(spec), snap=ts.snap; if(!snap||ts.calcPending) return;
        // The export route needs a licence (engine_license_gate ROUTE_FEATURES); checking waits.
        if(!gate(st.tool.n,toolIcon(st.tool),()=>{ openTool(spec.id,true); })) return;
        exportDialog({tool:snap.toolId,title:snap.title,calc:new Date(snap.createdAt).toLocaleString(),sum:OfficeKitResults.summary(snap),rows:OfficeKitResults.tableRows(snap),snap});
        return;
      }
      if((el=q('[data-pccopy]'))){ e.preventDefault(); e.stopImmediatePropagation(); const t=el.dataset.pccopy;
        calcCopyText(t).then(()=>{ toast(`Copied ${t}`); const s=$('#status'); if(s) s.textContent=`Copied ${t}`; },()=>{ const s=$('#status'); if(s) s.textContent='Could not copy. Try again.'; }); return; }
    }
    if(spec.id==='color_converter'&&(el=q('#v-tool [data-cp]'))){
      const k=el.dataset.cp;
      if(k==='copyrow'){ e.preventDefault(); e.stopImmediatePropagation(); colorCopy(spec,el.dataset.k); return; }
      if(k==='pick'){ e.preventDefault(); e.stopImmediatePropagation(); colorPick(spec); return; }
      if(k==='panel'){ e.preventDefault(); e.stopImmediatePropagation(); colorPanel(spec); return; }
    }
  },true);
  // The colour screen's own clicks (format, Recent, Clear recent) and changes are kept on this Mac afterwards.
  ['click','change'].forEach(type=>document.addEventListener(type,()=>{ const spec=st.spec; if(spec&&spec.id==='color_converter'&&st.view==='tool') colorRemember(tstate(spec)); }));
  // Recent and the copy format come from this Mac before the screen first draws.
  const colorOpen=BESPOKE['color-picker'];
  if(colorOpen) BESPOKE['color-picker']=function(spec,v,t){
    const ts=tstate(spec);
    if(!ts.colorLoaded){ ts.colorLoaded=true; const C=window.OfficeKitColor; ts.recent=C.loadRecent(colorStore());
      let f='hex'; try{ f=colorStore().getItem('officekit.colorConverter.copyFormat')||'hex'; }catch(_){ /* storage may be off */ }
      ts.fmt=Object.keys(COLOR_FMT).find(k=>COLOR_FMT[k]===f)||'HEX'; }
    return colorOpen.apply(this,arguments);
  };
}
