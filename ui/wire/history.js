/* ── History (Phase E): the saved results of 1.0.190's record store (calculator snapshots and meeting notes), exactly as
   saved, in the prototype's list and detail; Export through POST /api/export/result (ui/wire/calculators.js calcExport),
   Reuse inputs onto the calculator, Delete (1.0.190 asked nothing first), and the recent tools (Phase C). Nothing saved is
   recalculated, logged or sent anywhere but the export route. Fixture mode keeps the prototype's sample records. ── */
if(OfficeKitData.source==='real'){
  HX.recs=[];
  const saved=()=>{ const r=REC?REC.read():{ok:false}; return r.ok?r.state.savedResults:null; };
  const recOf=id=>{ const s=(saved()||[]).find(x=>x.id===id); return s?OfficeKitHistory.record(s):null; };
  const reusable=x=>!x.notes&&!!OfficeKitCalculators.restore(x.snap)&&!!BYID[OfficeKitCalculators.restore(x.snap).id];
  const dl=rows=>`<dl class="dl">${rows.map(([l,v])=>`<dt>${esc(l)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  renderHistory=function(){
    const v=$('#v-history'), list=saved(), recs=(list||[]).map(s=>OfficeKitHistory.record(s));
    HX.down=!list; if(HX.open&&!recs.some(r=>r.id===HX.open)) HX.open=null;
    const x=recs.find(r=>r.id===HX.open);
    const rows=HX.down?`<p class="amsg err" role="alert">Saved results are unavailable because local storage could not be read. Existing data has been left untouched.</p>`
      :recs.length?`<div class="ok-hlist">${recs.map(r=>{
        const act=(k,ic,l,cls='')=>`<button class="row-act ok-hact ${cls}" data-ok-h="${k}" data-id="${esc(r.id)}" title="${l}" aria-label="${l}: ${esc(r.title)}">${ico(ic)}</button>`;
        return `<div class="ok-hrec${r.id===HX.open?' on':''}" role="button" tabindex="0" data-ok-h="${r.id===HX.open?'close':'open'}" data-id="${esc(r.id)}" aria-expanded="${r.id===HX.open}">
        <span class="ok-hglyph">${ico(r.notes?'text':'calc')}</span>
        <span class="ok-htext"><b>${esc(r.title)}</b><span>${esc([r.meta,r.saved].filter(Boolean).join(' · '))}</span></span>
        <span class="ok-hacts">${act('export','download',r.notes?'Download Markdown':'Export')}${reusable(r)?act('reuse','sliders','Reuse inputs'):''}${act('del','trash','Delete','ok-hdel')}</span>
      </div>`; }).join('')}</div>`
      :'<p class="muted ok-empty">Results and meeting notes you save will appear here. They stay on this device.</p>';
    const detail=x?`<div class="card ok-hdet" role="region" aria-label="Saved result"><div class="ok-thead"><div><h2 style="margin:0">${esc(x.title)}</h2><p class="faint">${x.notes?`Saved ${esc(x.saved)} · Markdown, as saved`:`Calculated ${esc(x.calc)}`}</p></div><a class="link" data-ok-h="close">Close</a></div>
    ${x.notes?`<pre class="ok-pre">${esc(x.markdown)}</pre>`:`<div class="ok-hgrid"><div><div class="ok-relg">Original result</div>${dl(x.sum)}</div><div><div class="ok-relg">Inputs used</div>${dl(x.inputs)}</div></div>
      ${x.tables.map(t=>`<div class="ok-relg">${esc(t.title)} · ${t.total} rows</div><table class="ok-tbl"><thead><tr>${t.columns.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>${t.total>t.rows.length?`<p class="faint ok-hint2">Showing ${t.rows.length} of ${t.total} rows. Full-document exports retain every row.</p>`:''}`).join('')}
      ${x.assume.length?`<details class="ok-what"><summary>Assumptions</summary>${dl(x.assume)}</details>`:''}`}</div>`:'';
    v.innerHTML=`<div class="pagehead"><div><h1>History</h1><p>Saved results and tools you used recently. Kept on this Mac.</p></div></div>
  <div class="card"><div class="ok-thead ok-hhead"><h2 style="margin:0">Saved results</h2><span class="faint">On this Mac, exactly as saved</span></div>${rows}</div>${detail}
  <div class="card"><div class="ok-thead"><h2 style="margin:0">Recent tools</h2>${st.recent.length?'<a class="link" data-ok-h="clear">Clear history</a>':''}</div>${st.recent.length?`<div class="tools" style="grid-template-columns:1fr 1fr">${st.recent.map(id=>tile(BYID[id])).join('')}</div>`:'<p class="muted ok-empty">Tools you open show up here.</p>'}</div>`;
    if(x) ownBar(x.notes?'Saved on this Mac':'Saved on this Mac · not recalculated',x.notes
      ?[{l:'Copy',fn:()=>copy(x)},{l:'Download Markdown',p:1,fn:()=>exportRec(x)}]
      :[{l:'Copy',fn:()=>copy(x)},{l:'Download',p:!reusable(x),fn:()=>exportRec(x)},...(reusable(x)?[{l:'Reuse inputs',p:1,fn:()=>reuse(x)}]:[])]);
    else if(st.view==='history') bar(null);
    countButtons();
  };
  const copy=x=>resultCopy(x.notes?x.markdown:OfficeKitResults.snapshotText(x.snap)).then(()=>toast(x.notes?'Notes copied.':'Result copied with inputs and units.'),e=>toast(e.message));
  // Meeting notes download as the Markdown saved (1.0.190 officekitDownloadSavedMeetingNotes); a calculator result opens the
  // Export result sheet, which needs a licence like the calculator's own Download… (the route is licence-gated).
  async function exportRec(x){
    if(x.notes){
      try{ const o=await resultSave(new Blob([x.markdown],{type:'text/markdown;charset=utf-8'}),x.file); if(o.state!=='cancelled') toast(o.state==='saved'?`Saved ${o.name}.`:`Download started: ${x.file}.`); }
      catch(e){ toast(e.message); }
      return;
    }
    const open=()=>{ const r=recOf(x.id); if(r) exportDialog({tool:r.snap.toolId,title:r.title,calc:r.calc,sum:OfficeKitResults.summary(r.snap),rows:OfficeKitResults.tableRows(r.snap),snap:r.snap}); };
    if(gate('Export result','download',()=>{ navTo('history'); open(); })) open();
  }
  // 1.0.190 reuseSavedResultInputs: the saved inputs go into the calculator, which then works them out afresh.
  function reuse(x){
    const back=OfficeKitCalculators.restore(x.snap), spec=back&&SPECS[back.id];
    if(!spec||!BYID[back.id]){ toast('These inputs can’t be reused in this version.'); return; }
    const ts=tstate(spec); Object.assign(ts.values,back.values); ts.result=null; ts.snap=null; ts.error=null;
    HX.open=null; openToolNav(back.id); setTimeout(()=>toast('Saved inputs loaded. Run the calculator to create a fresh result.'),300);
  }
  // Window capture runs before the prototype's [data-ok-h] listener, which reads its sample records. Clear history is
  // left to it and to the record store (ui/wire/catalogue.js).
  window.addEventListener('click',e=>{
    const el=e.target.closest&&e.target.closest('#v-history [data-ok-h]'); if(!el||el.dataset.okH==='clear') return;
    e.preventDefault(); e.stopImmediatePropagation();
    const k=el.dataset.okH, x=el.dataset.id?recOf(el.dataset.id):null;
    if(k==='close'){ HX.open=null; renderHistory(); return; }
    if(!x){ renderHistory(); return; }
    if(k==='open'){ HX.open=x.id; renderHistory(); const d=$('.ok-hdet'); d&&d.scrollIntoView({block:'nearest',behavior:'smooth'}); }
    else if(k==='export') exportRec(x);
    else if(k==='reuse') reuse(x);
    else if(k==='del'){ const r=REC.deleteSavedResult(x.id); if(!r.ok) recFail(r.code); if(HX.open===x.id) HX.open=null; renderHistory(); }
  },true);
}
