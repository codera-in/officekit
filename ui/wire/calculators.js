/* ── Calculators and Unit converters (Phase D1): the real API and the 1.0.190 logic; fixture mode keeps the prototype's ── */
const CALC={seq:0,timer:null,zones:null,twice:null,panel:null};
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
  const {status,body}=await resultPost(req.path,req.body);
  if(seq!==CALC.seq) return;
  ts.calcPending=false;
  if(spec.id==='time_zone_converter') CALC.twice=status===422&&body&&/^AMBIGUOUS_TIME: /.test(body.detail||'')?tzKey(ts.values):(CALC.twice===tzKey(ts.values)?CALC.twice:null);
  if(status===200){
    try{ ts.result=OfficeKitCalculators.answer(spec.id,req,body,ts.values); ts.error=null; ts.snap=OfficeKitCalculators.snapshot(spec.id,req,body,new Date().toISOString()); }
    catch(e){ ts.result=null; ts.snap=null; ts.error=e.message; }
  } else { ts.result=null; ts.snap=null; ts.error=OfficeKitCalculators.readError(spec.id,status,body,ts.values); }
  if(calcHere(spec)){ paintResult(spec); bar(spec); hydrate($('#v-tool')); }
}

/* The field a message is about (1.0.190, field by field): marked invalid and tied to the message, so a screen reader
   says which field to correct; the caret goes there for the three the old page moved it to (weights, holidays, the
   time), once per message and never from under a sheet, the finder, setup or the tour. Cleared when it is corrected. */
const calcFocusFree=()=>!['#sheet','#pal','#setup','#tourtip'].some(s=>{ const e=$(s); return e&&e.classList.contains('on'); });
function calcFaultEls(f){
  const i=$('#f-'+f.field); if(!i) return [];
  if(i.type!=='hidden') return [i];
  const box=i.closest('.fld'), row=box&&f.row?$$('.pl-shift',box)[f.row-1]:box; // a list keeps its text in a hidden field; its own controls are marked
  return row?$$('input:not([type=hidden])',row):[];
}
// An input to correct is not a bug to report (1.0.190 data-officekit-no-bug-report); a failed request or a bad answer is.
const calcOwnFault=m=>m!==OfficeKitCalculators.OPERATION&&!/^OfficeKit /.test(m);
function calcMark(spec){
  const ts=tstate(spec), line=ts.error?$('#calc-err')||$('#tresult .tzm:not([hidden])'):null, f=line?OfficeKitCalculators.fault(spec.id,ts.error):null;
  if(line){ line.id='calc-err'; line.toggleAttribute('data-ok-norb',calcOwnFault(ts.error)); }
  let els=[];
  const apply=()=>{ els=f?calcFaultEls(f):[];
    $$('#tfields [data-calc-bad]').forEach(e=>{ if(els.includes(e)) return; e.removeAttribute('aria-invalid'); e.removeAttribute('aria-describedby'); e.removeAttribute('data-calc-bad'); });
    els.forEach(e=>{ e.setAttribute('aria-invalid','true'); e.setAttribute('aria-describedby','calc-err'); e.setAttribute('data-calc-bad',''); }); };
  const said=ts.error;
  apply(); if(f) queueMicrotask(()=>{ if(calcHere(spec)&&ts.error===said) apply(); }); // a list field is redrawn right after it is written
  const key=els.length?`${f.field}|${ts.error}`:null;
  if(key&&f.focus&&ts.calcFault!==key&&document.activeElement!==els[0]&&calcFocusFree()) els[0].focus();
  ts.calcFault=key;
}

/* Download…: the prototype's Export result sheet with the real snapshot, then POST /api/export/result. */
const EXPORT_FORMAT={md:'markdown',jpg:'jpeg'};
async function calcExport(){
  const x=HX.exp, m=$('#ok-xmsg'), b=$('[data-ok-xgo]'); if(!x||!x.snap||!b) return;
  const format=EXPORT_FORMAT[$('#ok-xf').value]||$('#ok-xf').value, lbl=b.innerHTML;
  m.className='amsg'; m.textContent='Preparing a complete export…'; b.disabled=true; b.innerHTML='<span class="spin"></span>Preparing…';
  try{
    const req=JSON.stringify(OfficeKitResults.exportRequest(x.snap,format,$('#ok-xa').checked));
    if(new TextEncoder().encode(req).length>2*1024*1024) throw Error('The export request exceeds the 2 MB safety limit.');
    let r; try{ r=await window.fetch(OfficeKitApi.url('/api/export/result'),{method:'POST',headers:{'Content-Type':'application/json'},body:req}); }
    catch(_){ throw Error('The result could not be exported.'); }
    if(!r.ok){ let message='The result could not be exported.'; try{ const e=await r.json(); if(typeof e?.detail==='string'&&e.detail.length<=240) message=e.detail; }catch(_){ /* keep the safe text */ } throw Error(message); }
    if(!(r.headers.get('content-type')||'').toLowerCase().startsWith(OfficeKitResults.MEDIA_TYPES[format])) throw Error('OfficeKit returned a file in an unexpected format. Nothing was downloaded.');
    const blob=await r.blob();
    if(!(blob instanceof Blob)||blob.size<1||blob.size>64*1024*1024) throw Error('The export response was empty or exceeded the 64 MB output limit.');
    const name=OfficeKitResults.exportFileName(x.snap.toolId,format), outcome=await resultSave(blob,name);
    if(outcome.state==='cancelled'){ m.textContent=''; return; }
    lastPress={el:b,t:performance.now()}; closeSheet(); toast(outcome.state==='saved'?`Saved ${outcome.name}.`:`Download started: ${name}.`);
  }catch(e){ m.className='amsg err'; m.textContent=e&&e.message||'The result could not be exported.'; }
  finally{ b.disabled=false; b.innerHTML=lbl; }
}

/* Save result: the record store's saved results, once per exact result (officekitRenderCalculationActions). */
function calcSave(spec,el){
  const snap=OfficeKitResults.withCurrency(tstate(spec).snap); if(!snap) return;
  const loaded=REC?REC.read():{ok:false,code:'storage-unavailable'};
  if(!loaded.ok){ recFail(loaded.code||'storage-unavailable'); return; }
  if(loaded.state.savedResults.some(i=>i.toolId===snap.toolId&&JSON.stringify(i.inputs)===JSON.stringify(snap.inputs)&&JSON.stringify(i.result)===JSON.stringify(snap.result))){ toast('This exact result is already saved in Activity.'); return; }
  const saved=REC.saveResultSnapshot(snap);
  if(!saved.ok){ recFail(saved.code); toast('Could not save this result. Your calculation is unchanged.'); return; }
  toast('Saved on this device. Find it in Activity → Saved results.'); el.textContent='Saved';
}

/* Time zones: every zone the API knows, for the place finder (slice loadTimeZones; retried after a failure). */
function calcZones(){
  if(CALC.zones) return;
  CALC.zones='loading';
  OfficeKitApi.json('/api/calculator/time-zones').then(d=>{ CALC.zones=Array.isArray(d&&d.zones)?d.zones.filter(z=>typeof z==='string'):null; },()=>{ CALC.zones=null; });
}

/* The Color converter runs on the 1.0.190 page's own model (assets/officekit-color.js, bundled). */
function colorCompute(v){
  const C=window.OfficeKitColor, p=C.parseColor(String(v.color??''));
  if(!p.ok) throw new Error(p.message);
  const c=p.color, f=k=>C.formatColor(c,k), checks=C.contrastChecks(c), badge=x=>`${x.text} · ${x.pass?'AA':'Fail'}`;
  return {kind:'kv',title:`✓ ${C.describe(p)}`,items:[['HEX',f('hex')],['RGB',f('rgb')],['HSL',f('hsl')],['HSV',f('hsv')],['Swift',f('swift')],[checks[0].label,badge(checks[0])],[checks[1].label,badge(checks[1])]],
    swatch:`rgb(${c.r} ${c.g} ${c.b} / ${c.a})`,opacity:Math.round(c.a*100),shown:C.formatColor({...C.onWhite(c),a:1},'hex'),note:'Contrast is for the color as it looks on white.',copy:true,download:false};
}
const COLOR_FMT={HEX:'hex',RGB:'rgb',HSL:'hsl',HSV:'hsv',Swift:'swift'};
const colorStore=()=>{ try{ return window.localStorage; }catch(_){ return null; } };
function colorRemember(ts){ const C=window.OfficeKitColor; ts.recent=(ts.recent||[]).filter(h=>/^#[0-9A-F]{6}(?:[0-9A-F]{2})?$/i.test(h)).slice(0,C.RECENT_LIMIT); C.saveRecent(colorStore(),ts.recent); try{ colorStore().setItem('officekit.colorConverter.copyFormat',COLOR_FMT[ts.fmt]||'hex'); }catch(_){ /* storage may be off */ } }
// A new color into the field, as typing it would (the screen's own debounce redraws).
function colorSet(hex){ const i=$('#cpin'); if(!i) return; i.value=hex; i.dispatchEvent(new Event('input',{bubbles:true})); }
async function colorCopy(spec,k){
  const ts=tstate(spec), v=$('#v-tool'), row=(ts.last&&ts.last.items||[]).find(x=>x[0]===k); if(!row) return;
  try{ await resultCopy(row[1]); }catch(_){ toast('Could not copy. Try again.'); const s=$('#status'); if(s) s.textContent='Could not copy. Try again.'; return; }
  if(v&&v._copy) v._copy(k); colorRemember(ts);
}
async function colorPick(spec){
  const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke, s=()=>$('#status');
  if(typeof invoke!=='function'){ if(s()) s().textContent='Pick from screen is unavailable.'; return; }
  if(s()) s().textContent='Click anywhere on screen to pick a color. Esc cancels.';
  try{
    const p=await invoke('color_sample_screen');
    if(!p){ if(s()) s().textContent='Pick cancelled.'; return; }
    if(!['red','green','blue'].every(k=>Number.isInteger(p[k])&&p[k]>=0&&p[k]<=255)||typeof p.alpha!=='number'||p.alpha<0||p.alpha>1) throw new Error('That color could not be read. Try another spot.');
    const ts=tstate(spec), hex=window.OfficeKitColor.formatColor({r:p.red,g:p.green,b:p.blue,a:p.alpha},'hex');
    ts.recent=window.OfficeKitColor.addRecent(ts.recent,hex); colorRemember(ts); colorSet(hex);
    setTimeout(()=>{ if(s()) s().textContent=`Picked ${hex} from the screen.`; },200);
  }catch(e){ if(s()) s().textContent=typeof e==='string'?e:e&&e.message||'Pick from screen is unavailable.'; }
}
// "Colors…": the macOS color panel through a color well; its color keeps the current opacity.
function colorPanel(spec){
  if(!CALC.panel){ const i=document.createElement('input'); i.type='color'; i.hidden=true; i.setAttribute('aria-hidden','true'); document.body.appendChild(i); CALC.panel=i;
    i.addEventListener('input',()=>{ const C=window.OfficeKitColor, sp=SPECS.color_converter, ts=tstate(sp), p=C.parseColor(i.value), now=C.parseColor(String(ts.values.color??'')); if(p.ok) colorSet(C.formatColor({...p.color,a:now.ok?now.color.a:1},'hex')); });
    i.addEventListener('change',()=>{ const C=window.OfficeKitColor, ts=tstate(SPECS.color_converter), p=C.parseColor(i.value), now=C.parseColor(String(ts.values.color??'')); if(p.ok){ ts.recent=C.addRecent(ts.recent,C.formatColor({...p.color,a:now.ok?now.color.a:1},'hex')); colorRemember(ts); } }); }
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
    try{ OfficeKitCalculators.request(spec.id,ts.values); }catch(_){ return calcRun(spec); } // an input that cannot be used takes the old answer away at once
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
    // Until the new answer is here, the old one steps back and nothing says it is up to date.
    const out=$('#tresult'), s=$('#status'); if(out) out.classList.toggle('calc-wait',!!ts.calcPending);
    if(ts.calcPending&&s&&ts.result){ s.className='status'; s.textContent='Working it out…'; }
    if(spec.id==='time_zone_converter'||spec.id==='work_hours') calcZones();
    // Time zones draws its own stage (ui/look/zones.js): Save result sits under it while there is an answer to keep.
    if(spec.id===TZ){ const tz=$('#tresult .tz'), keep=!!ts.snap&&!ts.error&&!ts.calcPending; let line=tz&&$('.pcx-ract',tz);
      if(tz&&keep&&!line){ tz.insertAdjacentHTML('beforeend','<div class="pcx-ract"><a class="link" data-pcsave>Save result</a><span class="faint">Saved results are in Activity</span></div>'); line=$('.pcx-ract',tz); }
      if(line){ line.hidden=!keep; if(keep&&line._snap!==ts.snap){ line._snap=ts.snap; $('[data-pcsave]',line).textContent='Save result'; } } }
    calcMark(spec);
  };
  FENCE.runs.push(spec=>OfficeKitCalculators.has(spec.id));
  const barClick_calc=barClick;
  barClick=function(id){
    const spec=st.spec;
    if(spec&&spec.id==='color_converter'&&id==='b-act'&&!(tstate(spec).generic)){ colorCopy(spec,tstate(spec).fmt||'HEX'); return; }
    if(spec&&OfficeKitCalculators.has(spec.id)&&id==='b-copy'){
      const ts=tstate(spec); if(!ts.snap||ts.calcPending) return;
      const zones=spec.id===TZ;
      resultCopy(zones?tzText(ts):OfficeKitResults.snapshotText(ts.snap)).then(()=>toast(zones?'Times copied.':'Result copied with inputs and units.'),e=>toast(e.message));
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
        exportDialog({tool:snap.toolId,title:snap.title,calc:new Date(snap.createdAt).toLocaleString(),sum:OfficeKitResults.summary(snap),rows:OfficeKitResults.tableRows(snap),snap});
        return;
      }
      if((el=q('[data-pccopy]'))){ e.preventDefault(); e.stopImmediatePropagation(); const t=el.dataset.pccopy;
        resultCopy(t).then(()=>{ toast(`Copied ${t}`); const s=$('#status'); if(s) s.textContent=`Copied ${t}`; },()=>{ const s=$('#status'); if(s) s.textContent='Could not copy. Try again.'; }); return; }
    }
    if(spec.id==='color_converter'&&(el=q('#v-tool [data-cp]'))){
      const k=el.dataset.cp;
      if(k==='copyrow'){ e.preventDefault(); e.stopImmediatePropagation(); colorCopy(spec,el.dataset.k); return; }
      if(k==='pick'){ e.preventDefault(); e.stopImmediatePropagation(); colorPick(spec); return; }
      if(k==='panel'){ e.preventDefault(); e.stopImmediatePropagation(); colorPanel(spec); return; }
    }
  },true);
  // The color screen's own clicks (format, Recent, Clear recent) and changes are kept on this Mac afterwards.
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
