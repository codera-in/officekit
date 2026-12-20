/* ── Bank Statement Extractor (Phase D3b): 1.0.190's flow on /api/extract/statement and /api/export/{csv,excel,xls},
   in the prototype's markup. The statement client is 1.0.190's (OfficeKitStatementCode, cut unchanged); the copy is
   renderStatementResults' (OfficeKitStatement). Statements are private: the file and the answer stay in this page's
   memory until another statement replaces them, as in 1.0.190; nothing is logged, stored, or put in a toast or a run
   record. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'&&SPECS.bank_statement){
  const SC=OfficeKitStatementCode, SD=OfficeKitStatement, SPEC=SPECS.bank_statement;
  const here=()=>st.view==='tool'&&st.spec===SPEC;
  // The page's statement: file, the locale choices it was read with, the answer, and the correction draft.
  const X={file:null,locale:'auto',order:'auto',data:null,busy:false,pct:0,err:'',again:false,resultMsg:'',draft:[],resolved:new Set(),fmt:'csv'};
  const say=(msg,tone)=>{ const s=$('#status'); if(s){ s.className='status '+(tone||''); s.innerHTML=(tone==='ok'?ico('check'):'')+esc(msg); } };
  const readJson=async r=>{ try{ return await r.json(); }catch(_){ return {}; } };
  const post=(path,init)=>window.fetch(OfficeKitApi.url(path),{method:'POST',cache:'no-store',...init});

  /* ── extraction (1.0.190 uploadStatement) ── */
  async function upload(file){
    const ts=tstate(SPEC), t=BYID.bank_statement;
    if(!canRun(t)){ gate(t.n,toolIcon(t),()=>{ openTool(t.id,true); upload(file); }); return; }
    if(X.busy) return;
    X.file=file; X.locale=SD.locale(ts.values.number_locale); X.order=SD.dateOrder(ts.values.date_order); X.data=null; X.err=''; X.again=false; X.resultMsg=''; X.draft=[]; X.resolved=new Set();
    let form;
    try{ form=SC.formData(file,X.locale,X.order); }catch(e){ X.err=e.message; draw(); return; }
    X.busy=true; X.pct=0; draw();
    const t0=performance.now(), tick=setInterval(()=>{ X.pct=Math.round(90*(1-Math.exp(-(performance.now()-t0)/2500))); const b=$('#v-tool .stx-prog i'); if(b) b.style.width=X.pct+'%'; },120);
    try{
      const r=await post('/api/extract/statement',{body:form}), data=await readJson(r);
      if(X.file!==file) return;
      // 1.0.190: input errors stay on the page without a bug report; anything else went to its bug-report dialog.
      X.trace='';
      if(!r.ok){ const input=SC.inputError(r.status,data.detail,file.name); X.err=input||(typeof data.detail==='string'&&data.detail)||'Statement Extraction Failure'; X.bug=!input&&r.status!==403; X.again=true; }
      else X.data=data;
    }catch(e){ if(X.file===file){ X.err='OfficeKit’s local service didn’t answer. Try again.'; X.bug=true; X.again=true; X.trace=`Process: OfficeKit\nClient Error: ${(e&&e.message)||e}`; } }
    finally{ clearInterval(tick); if(X.file===file) X.busy=false; }
    if(X.file!==file) return;
    draw();
    if(X.err){ SND.play('error'); notify({title:`${t.n} couldn’t finish`,body:X.err,tool:t.id,bad:true,away:!here()}); }
    // 1.0.190 opened "This operation didn't finish" for any failure that wasn't the file's (showAppleCrashReport).
    if(X.err&&X.bug&&here()&&window.OfficeKitOpError) window.OfficeKitOpError(X.err,X.trace);
    else{ SND.play('done'); notify({title:`${t.n} finished`,body:SD.reconciliation(X.data).headline,tool:t.id,away:!here()}); }
  }
  const pickFile=()=>new Promise(res=>{ const i=document.createElement('input'); i.type='file'; i.accept=SPEC.input.accept.join(','); i.onchange=()=>res(i.files&&i.files[0]||null); i.click(); });
  async function choose(){ const t=BYID.bank_statement; if(!canRun(t)){ gate(t.n,toolIcon(t),()=>{ openTool(t.id,true); choose(); }); return; } const f=await pickFile(); if(f&&here()) upload(f); }
  // A statement handed over from Start, ⌘O or Finder is read once from the selection.
  const takenIntake=new WeakSet();
  async function takeIntake(){
    const set=st.intake; if(!set||st.fromIntake!==SPEC.id||takenIntake.has(set)||typeof set.selection!=='string') return;
    takenIntake.add(set); const f=set.files.find(x=>x.on&&x.id); if(!f) return;
    try{ const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${encodeURIComponent(set.selection)}/files/${encodeURIComponent(f.id)}/content`),{cache:'no-store'});
      if(!r.ok) throw Error(); upload(new File([await r.blob()],f.name)); }
    catch(_){ toast('OfficeKit could not open these files.'); }
  }

  /* ── the page ── */
  const guidance=`<p class="faint mf-hint">Automatic keeps ambiguous amounts unverified and leaves ambiguous dates as written. Choose a format only when you know the statement’s conventions. These choices apply to this extraction; review each row and the reconciliation result before exporting.</p>`;
  const top=ts=>`<div class="fields two" style="margin-bottom:4px">${mfFields({...SPEC,fields:SPEC.fields.map(f=>({...f,help:''}))},ts)}</div>${guidance}`;
  const TONE={ok:'chip-ok',warn:'chip-warn',bad:'chip-bad',n:'chip-n'};
  // 1.0.190 statementCellMarkup: long dates (24+) and descriptions (80+) show a preview that expands.
  function cell(value,label){ const text=String(value??'').trim(); if(!text) return '-'; const e=esc(text);
    if(text.length<(label==='Date'?24:80)) return e; const k=label.toLowerCase();
    return `<details class="stx-cell"><summary><span class="stx-prev">${e}</span><span class="link stx-more">Show full ${k}</span></summary><div class="faint" aria-label="Full extracted ${k}">${e}</div></details>`; }
  function draw(){
    if(!here()) return;
    const v=$('#v-tool'), ts=tstate(SPEC), t=BYID.bank_statement;
    if(X.busy){ v.innerHTML=`<div class="tool" style="max-width:980px">${top(ts)}<div class="card"><b>${esc(X.file.name)}</b><p class="muted" style="margin-top:4px">Analyzing tables, extracting rows &amp; verifying balance checksums...</p><div class="prog stx-prog"><i style="width:${X.pct}%"></i></div></div></div>`; hydrate(v); ownBar('Working on this Mac',[]); return; }
    if(!X.data){
      v.innerHTML=`<div class="tool" style="max-width:980px"><p class="lede">${esc(SPEC.lede)}</p>${lockLine(t)}${top(ts)}${mfZone('money',SPEC.input.zone,SPEC.input.hint,[['file',X.again?'Choose another statement…':'Choose statement file…']])}${X.err?`<div class="errline" role="${X.bug?'alert':'status'}">${ico('info')}<span>${esc(X.err)}</span></div>`:''}</div>`;
      hydrate(v); noBar(); countButtons(); return; }
    const d=X.data, R=SD.reconciliation(d), ex=SD.excluded(d), rows=d.transactions||[];
    v.innerHTML=`<div class="tool" style="max-width:none">${top(ts)}<div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${esc(R.headline)}</b><div class="m">${esc(R.detail)}</div></div><a class="link" data-mfpick="again">Choose another statement</a></div>
      ${X.resultMsg?`<div class="rnote" role="status" style="color:var(--ok)">${ico('check')}<span>${esc(X.resultMsg)}</span></div>`:''}
      <div class="rnote" role="status" aria-live="polite"><span class="${TONE[R.tone]}">${esc(R.title)}</span><span>${esc(R.message)}<br><span class="faint" aria-label="Reconciliation counts">${esc(R.counts)}</span></span></div>
      ${ex?`<div class="rnote" role="status" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>${esc(ex.title)} These source rows were not counted as transactions. <details class="mf-disc" style="margin-top:6px"><summary>Review excluded rows</summary><p>${ex.items.map(esc).join('<br>')}${ex.overflow?`<br>${esc(ex.overflow)}`:''}</p></details></span></div>`:''}
      <div class="rbody"><div style="overflow:auto"><table class="tb"><thead><tr>${['#','Date','Description','Debit (Out)','Credit (In)','Balance','Status'].map((c,i)=>`<th class="${i>=3&&i<=5?'r':''}">${c}</th>`).join('')}</tr></thead><tbody>${rows.map(tx=>{ const s=SD.rowState(tx);
        return `<tr class="${s.tone==='bad'?'mf-badrow':s.tone==='warn'?'mf-warnrow':''}"><td class="faint">${esc(tx.id)}</td><td>${cell(tx.date||'-','Date')}</td><td>${cell(tx.description||'-','Description')}</td><td class="r">${tx.debit!=null?SD.amount(tx.debit):'-'}</td><td class="r">${tx.credit!=null?SD.amount(tx.credit):'-'}</td><td class="r">${tx.balance!=null?SD.amount(tx.balance):'-'}</td><td><span class="${TONE[s.tone]}">${esc(s.label)}</span></td></tr>`; }).join('')}</tbody></table></div></div>
      <div class="rfoot">${ico('mac')}Amounts have no currency symbol because the source currency is not inferred or converted. A balance check confirms arithmetic only. It does not verify the statement’s authenticity. Missing amounts stay unverified. Long values show two lines and expand; exports keep full values.</div></div></div>`;
    hydrate(v);
    ownBar(`${SD.plural(rows.length,'transaction')}`,[{l:'Review & correct',fn:paidOr(t,t.n,review)},{l:'Copy',fn:paidOr(t,t.n,copy)},{l:'Download',p:1,ic:'download',fn:paidOr(t,t.n,downloadSheet)}],'ok');
  }

  /* ── Copy and Download (1.0.190's result row: snapshot text; CSV/XLSX/XLS from the export routes, text and JSON) ── */
  async function copy(){ try{ await resultCopy(SD.copyText(X.data)); toast('Copied'); say('Copied to clipboard.','ok'); }catch(e){ say(e.message,'bad'); } }
  function downloadSheet(){
    const paint=()=>sheet(`<h2>Download the table</h2><p class="sub">The file is named statement_export.</p><div class="fields" style="margin-top:12px" role="radiogroup" aria-label="File format">${SD.FORMATS.map(f=>`<div class="model" role="radio" tabindex="0" aria-checked="${f.id===X.fmt}" data-stfmt="${f.id}"><span class="rd"></span><span class="t"><b>${esc(f.label)}</b></span></div>`).join('')}</div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="stx-dl">Download</button></div>`);
    paint();
    const s=$('#sheet'); s.onclick=e=>{ const r=e.target.closest('[data-stfmt]'); if(r){ X.fmt=r.dataset.stfmt; $$('[data-stfmt]',s).forEach(x=>x.setAttribute('aria-checked',x===r)); } if(e.target.closest('#stx-dl')){ s.onclick=null; closeSheet(); exportAs(X.fmt); } };
  }
  async function exportAs(id){
    const f=SD.FORMATS.find(x=>x.id===id), data=X.data; if(!f||!data) return;
    try{
      let blob;
      if(f.path){ let r;
        // 1.0.190 exportStatement opened "This operation didn't finish" for a failed export or an unanswered request.
        try{ r=await post(f.path,{headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}); }
        catch(e){ throw Object.assign(Error('OfficeKit’s local service didn’t answer. Try again.'),{op:true,trace:`Process: OfficeKit [Export]\nError: ${(e&&e.message)||e}`}); }
        if(!r.ok){ const b=await readJson(r); throw Object.assign(Error(typeof b.detail==='string'?b.detail:'Export Failed'),{op:r.status!==403}); }
        blob=await r.blob(); }
      else blob=new Blob([f.text(data)],{type:f.mime});
      const o=await resultSave(blob,`statement_export.${f.ext}`);
      if(o.state==='cancelled') return;
      const m=o.state==='saved'?`Saved ${o.name}.`:`Download started: ${o.name}.`; toast(m); say(m,'ok');
    }catch(e){ const m=e.message||'The statement could not be downloaded.'; say(m,'bad'); if(e.op&&here()&&window.OfficeKitOpError) window.OfficeKitOpError(m,e.trace); }
  }

  /* ── Review & correct (1.0.190 beginStatementCorrection, the column mapping and applyStatementCorrection) ── */
  function review(){
    X.draft=SD.draft(X.data); X.resolved=new Set();
    sheet(`<h2>Correct extracted transactions</h2><p class="sub">Edit values and recheck them locally before export. The source file stays unchanged. <span class="chip-warn" id="stc-unres" role="status"></span></p>
      <details class="mf-disc" id="stc-map"><summary>Map source columns</summary><div class="fields two" style="margin-top:8px" id="stc-mapf" aria-label="Statement column mapping"></div><p class="faint mf-hint">Use separate Debit and Credit columns or one Combined amount column. Each source column can map once. Re-reading clears unsaved row edits.</p><a class="link acc" id="stc-reread" role="button">Re-read &amp; recalculate</a> <span class="faint" id="stc-mapmsg" role="status" aria-live="polite"></span></details>
      <div style="max-height:320px;overflow:auto;margin-top:10px" id="stc-rows"></div>
      <p class="faint mf-hint">Enter a debit or a credit for a transaction, not both. Enter a date or description for each transaction.</p><a class="link acc" id="stc-add" role="button">Add transaction</a>
      <p class="faint" id="stc-msg" role="status" aria-live="polite" style="min-height:18px;margin-top:8px"></p>
      <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="stc-apply">Recheck and apply</button></div>`,true);
    mapFields(); rowsEditor();
    const s=$('#sheet');
    $('#stc-map').ontoggle=e=>{ $('#stc-add').hidden=e.currentTarget.open; };
    $('#stc-add').onclick=()=>{ X.draft.push({date:'',description:'',debit:'',credit:'',balance:'',sourceRowIndex:null}); rowsEditor(); };
    $('#stc-reread').onclick=reread;
    $('#stc-apply').onclick=apply;
    s.oninput=e=>{ const f=e.target.dataset.stcf; if(f){ const [i,k]=f.split(':'); if(X.draft[+i]) X.draft[+i][k]=e.target.value; } };
  }
  const sheetMsg=(id,m,bad)=>{ const p=$('#'+id); if(p){ p.textContent=m; p.style.color=bad?'var(--bad)':''; if(bad) p.setAttribute('role','alert'); else p.setAttribute('role','status'); } };
  function mapFields(){
    const host=$('#stc-mapf'), btn=$('#stc-reread'); if(!host) return; const d=X.data;
    if(!X.file||!SD.headersOk(d)){ host.innerHTML=''; btn.setAttribute('aria-disabled','true'); sheetMsg('stc-mapmsg','The original file or source column headers are unavailable. Select the statement again to remap columns.',true); return; }
    const m=d.column_mapping||{};
    host.innerHTML=SD.MAP_FIELDS.map(([k,l,req])=>{ const cur=Number.isSafeInteger(m[k])&&m[k]>=0&&m[k]<d.headers.length?String(m[k]):'';
      return `<div class="fld"><label for="stc-map-${k}">${esc(l)}${req?' *':''}</label><div class="input sel"><select id="stc-map-${k}" aria-label="${esc(l)} source column">${req?'':`<option value="" ${cur===''?'selected':''}>Not mapped</option>`}${d.headers.map((h,i)=>`<option value="${i}" ${cur===String(i)?'selected':''}>${i+1}. ${esc(h)}</option>`).join('')}</select></div></div>`; }).join('');
  }
  function rowsEditor(){
    const host=$('#stc-rows'); if(!host) return;
    const fld=(i,k,l,val,num,min)=>`<div class="fld"><label for="stc-${i}-${k}">${l}</label><div class="input"><input id="stc-${i}-${k}" data-stcf="${i}:${k}" aria-label="${l}" value="${esc(val)}" ${num?`type="number" step="any" inputmode="decimal" ${min?'min="0"':''}`:''}></div></div>`;
    const cards=X.draft.map((r,i)=>`<fieldset class="mf-txn"><legend><b>Transaction ${i+1}${r.sourceRowIndex===null?'':` · corrected source row ${r.sourceRowIndex+1}`}</b></legend><div class="fields two">${fld(i,'date','Date',r.date)}${fld(i,'description','Description',r.description)}${fld(i,'debit','Debit',r.debit,1,1)}${fld(i,'credit','Credit',r.credit,1,1)}${fld(i,'balance','Balance',r.balance,1,0)}</div><a class="link red" data-stcrm="${i}" role="button">Remove transaction</a></fieldset>`).join('');
    const ex=SD.excludedCards(X.data).map(c=>{ const done=X.resolved.has(c.index), linked=X.draft.some(r=>r.sourceRowIndex===c.index);
      return `<div class="mf-txn"><b>Excluded source row ${c.index+1} · ${done?'reviewed':'still excluded'}</b><p class="faint" style="font-size:12.5px">Date cell: ${esc(c.date||'not detected')} · Description: ${esc(c.description||'not detected')}</p><a class="link acc" data-stcadd="${c.index}" role="button">Add corrected transaction</a> · <a class="link" data-stcnot="${c.index}" role="button">${done&&!linked?'Undo “not a transaction”':'Confirm not a transaction'}</a></div>`; }).join('');
    host.innerHTML=cards+ex;
    const unres=SD.excludedCards(X.data).filter(c=>!X.resolved.has(c.index)).length, u=$('#stc-unres'); if(u){ u.textContent=`${unres} source row${unres===1?'':'s'} still unresolved`; }
    host.onclick=e=>{ let el;
      if((el=e.target.closest('[data-stcrm]'))){ const i=+el.dataset.stcrm, src=X.draft[i]&&X.draft[i].sourceRowIndex; X.draft.splice(i,1); if(src!==null&&!X.draft.some(r=>r.sourceRowIndex===src)) X.resolved.delete(src); rowsEditor(); return; }
      if((el=e.target.closest('[data-stcadd]'))){ const i=+el.dataset.stcadd, c=SD.excludedCards(X.data).find(x=>x.index===i); X.draft.push({date:'',description:c?c.description:'',debit:'',credit:'',balance:'',sourceRowIndex:i}); X.resolved.add(i); rowsEditor(); return; }
      if((el=e.target.closest('[data-stcnot]'))){ const i=+el.dataset.stcnot;
        if(X.draft.some(r=>r.sourceRowIndex===i)){ sheetMsg('stc-msg','Remove linked corrected transactions before marking this source row as not a transaction.'); return; }
        if(X.resolved.has(i)) X.resolved.delete(i); else X.resolved.add(i); rowsEditor(); } };
  }
  async function reread(){
    const btn=$('#stc-reread'); if(!btn||btn.getAttribute('aria-disabled')==='true') return;
    let mapping;
    try{ if(!X.file) throw Error('Select the original statement again before remapping columns.');
      mapping=Object.fromEntries(['date','desc','debit','credit','amount','balance'].map(k=>{ const v=$(`#stc-map-${k}`)?.value; return [k,v===''||v===undefined?null:Number(v)]; }));
      SC.mappingJson(mapping); }
    catch(e){ sheetMsg('stc-mapmsg',e.message||'Choose valid statement columns.',true); return; }
    btn.setAttribute('aria-disabled','true'); sheetMsg('stc-mapmsg','Re-reading the selected file with these column choices…');
    try{
      const r=await post('/api/extract/statement',{body:SC.formData(X.file,X.locale,X.order,FormData,mapping)}), data=await readJson(r);
      if(!r.ok) throw Error(data.detail||data.error||'OfficeKit could not re-read these columns.');
      if(!SC.mappingMatches(data,mapping)) throw Error('The statement service returned a different column mapping.');
      X.data=data; X.draft=[]; X.resolved=new Set(); X.resultMsg='Column mapping updated. Review the recalculated rows before exporting.';
      closeSheet(); draw();
    }catch(e){ sheetMsg('stc-mapmsg',typeof e.message==='string'&&e.message?e.message:'OfficeKit could not re-read these columns.',true); }
    finally{ const b=$('#stc-reread'); if(b) b.removeAttribute('aria-disabled'); }
  }
  async function apply(){
    const btn=$('#stc-apply'); let csv;
    try{ csv=SC.correctionCsv(X.data,X.draft,X.resolved); }catch(e){ sheetMsg('stc-msg',e.message,true); return; }
    btn.disabled=true; sheetMsg('stc-msg','Rechecking corrected transactions…');
    try{
      const r=await post('/api/extract/statement',{body:SC.formData(new File([csv],'statement-corrections.csv',{type:'text/csv'}),X.locale,X.order)}), data=await readJson(r);
      if(!r.ok) throw Error(data.detail||data.error||'OfficeKit could not recheck the corrected statement.');
      X.data=data; X.resultMsg='Corrections applied. Review the recalculated balance checks below.';
      closeSheet(); draw();
    }catch(e){ sheetMsg('stc-msg',typeof e.message==='string'&&e.message?e.message:'OfficeKit could not recheck the corrected statement.',true); }
    finally{ const b=$('#stc-apply'); if(b) b.disabled=false; }
  }

  /* ── events: this page only (#v-tool keeps its on* handlers across tools) ── */
  BESPOKE['bank-statement']=(spec,v)=>{
    const ts=tstate(spec);
    v.onclick=e=>{ if(!here()) return; const p=e.target.closest('[data-mfpick]'); if(!p) return; e.preventDefault();
      if(p.dataset.mfpick==='again'){ X.data=null; X.file=null; X.err=''; X.again=false; X.resultMsg=''; X.draft=[]; X.resolved=new Set(); draw(); return; }
      choose(); };
    v.oninput=v.onchange=e=>{ if(!here()) return; const f=e.target.dataset&&e.target.dataset.mff; if(f) ts.values[f]=e.target.value; };
    draw(); takeIntake();
  };
  // A drop on this page's drop zone (main.js would put sample rows in the generic file list).
  document.addEventListener('dragover',e=>{ if(here()&&e.target.closest&&e.target.closest('#v-tool [data-drop]')) e.preventDefault(); },true);
  document.addEventListener('drop',e=>{
    if(!here()||!(e.target.closest&&e.target.closest('#v-tool [data-drop]'))) return;
    e.preventDefault(); e.stopImmediatePropagation(); e.target.closest('[data-drop]').classList.remove('hot');
    const f=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0]; if(f&&!X.busy) upload(f);
  },true);
}
