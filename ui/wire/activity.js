/* ── Activity (Phase E): this session's real runs in the prototype's cards, strip and badge (1.0.190
   assets/officekit-activity.js: running first, recent results for 30 minutes, at most 20, Cancel while the tool can stop,
   Open tool / Return to tool, Continue in background). One source with Home: OfficeKitTasks.runs(). Fixture mode keeps
   the prototype's sample tasks. ── */
if(OfficeKitData.source==='real'){
  ACTV.run=[]; ACTV.done=[]; // the prototype's sample job and results
  const BG=new Set(), STOP=new Set();
  const name=id=>BYID[id]?BYID[id].n:'OfficeKit';
  const findRun=id=>{ const r=OfficeKitTasks.runs(); return [...r.running,...r.recent].find(x=>x.id===id); };
  const link=(k,id,label,acc)=>`<a class="link${acc?' acc':''}" data-ok-task="${k}" data-run="${esc(id)}">${label}</a>`;
  // The run's own tool page shows its progress already; the strip is for the other pages (and never Home or Activity).
  const ownPage=r=>st.view==='tool'&&st.spec&&st.spec.id===r.tool;
  function taskCardReal(r){
    const c=OfficeKitTasks.card(r,name(r.tool),STOP.has(r.id)), live=r.state==='running';
    const prog=live&&c.pct!==null?`<div class="prog" role="progressbar" aria-label="${esc(c.name)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${c.pct}"><i style="width:${c.pct}%"></i></div>`:'';
    const meta=c.count||c.meta;
    const acts=live?[link('open',r.id,BG.has(r.id)?'Return to tool':'Open tool',1),c.cancel?link('cancel',r.id,'Cancel'):'',BG.has(r.id)?'':link('bg',r.id,'Continue in background')]
      :[r.state==='done'&&BYID[r.tool]?`<a class="link acc" data-tool="${esc(r.tool)}">Open result</a>`:''];
    return `<div class="card ok-task"><div class="ok-thead"><b>${esc(c.name)}</b><span class="${PHASE[c.phase]||'chip-n'}">${esc(c.phase)}</span></div>${prog}${meta?`<p class="faint ok-tmeta">${esc(meta)}</p>`:''}${c.sum?`<p class="ok-tsum">${esc(c.sum)}</p>`:''}<div class="ok-tacts">${acts.filter(Boolean).join('<span class="faint">·</span>')}</div></div>`;
  }
  renderActivity=function(){
    const {running,recent}=OfficeKitTasks.runs();
    $('#v-activity').innerHTML=`<div class="pagehead"><div><h1>Activity</h1><p>Monitor running tasks and revisit saved results on this Mac.</p></div></div>
  <div class="sechead"><h2>Running · ${running.length}</h2></div>
  ${running.length?running.map(taskCardReal).join(''):'<div class="card ok-none"><b>No active operations</b><p class="muted">Background tasks and recent results will appear here as you work.</p></div>'}
  <div class="sechead"><h2>Recent results</h2><span>Kept for 30 minutes, up to 20</span></div>
  ${recent.map(taskCardReal).join('')}
  <p class="faint ok-more">Saved results and recent tools are in <a class="link" data-nav="history">History</a>.</p>`;
    ACT.key=actKey();
  };
  actBadge=function(){ const n=OfficeKitTasks.runs().running.length, b=$('#actbadge'); if(!b) return; b.hidden=!n; b.textContent=n; b.setAttribute('aria-label',`${n} active task${n===1?'':'s'}`); };
  okStrip=function(){
    let s=$('#ok-strip'); if(!s){ s=document.createElement('div'); s.id='ok-strip'; s.className='ok-strip'; s.setAttribute('role','status'); $('.content').appendChild(s); }
    const run=OfficeKitTasks.runs().running.filter(r=>!BG.has(r.id)&&!ownPage(r)).slice(0,2), show=run.length&&st.view!=='activity'&&st.view!=='start'&&!$('#win').classList.contains('away');
    s.hidden=!show; if(!show){ s.innerHTML=''; return; }
    s.innerHTML=run.map(r=>{ const c=OfficeKitTasks.card(r,name(r.tool),STOP.has(r.id));
      return `<div><b>${esc(c.name)}</b><span class="faint">${esc(c.phase)}${c.pct!==null?` · ${c.pct}%`:''}</span>${c.pct!==null?`<div class="prog"><i style="width:${c.pct}%"></i></div>`:''}<span class="ok-tacts"><a class="link acc" data-nav="activity">Open Activity</a>${c.cancel?`<span class="faint">·</span>${link('cancel',r.id,'Cancel')}`:''}<span class="faint">·</span>${link('bg',r.id,'Continue in background')}</span></div>`; }).join('');
  };
  // Activity redraws when a run starts, moves or ends, unless something on it has focus (the prototype's rule).
  const ACT={key:''};
  const actKey=()=>{ const {running,recent}=OfficeKitTasks.runs(); return [...running,...recent].map(r=>`${r.id}${r.state}${r.done}${r.total}${r.percent}${STOP.has(r.id)}${BG.has(r.id)}`).join('|'); };
  setInterval(()=>{ actBadge(); okStrip(); if(st.view==='activity'&&actKey()!==ACT.key&&!document.activeElement.closest('#v-activity')) renderActivity(); },500);
  async function stop(r){
    if(!r||typeof r.cancel!=='function'||STOP.has(r.id)) return;
    STOP.add(r.id); if(st.view==='activity') renderActivity(); okStrip();
    // A stop reports failure by throwing or by returning false (1.0.190 cancel).
    let failure=null;
    try{ if(await r.cancel()===false) failure='Cancellation failed'; }catch(e){ failure=(e&&e.message)||'Cancellation failed'; }
    if(failure){ STOP.delete(r.id); toast(failure); if(st.view==='activity') renderActivity(); okStrip(); }
  }
  // Window capture runs before the prototype's own [data-ok-task] listener, which drives the sample tasks.
  window.addEventListener('click',e=>{
    const el=e.target.closest&&e.target.closest('[data-ok-task][data-run]'); if(!el) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const r=findRun(el.dataset.run), k=el.dataset.okTask; if(!r) return;
    if(k==='cancel') stop(r);
    else if(k==='bg'&&r.state==='running'){ BG.add(r.id); navTo('tools'); }
    else if(k==='open'){ BG.delete(r.id); if(BYID[r.tool]) openToolNav(r.tool); }
  },true);
  actBadge();
}
