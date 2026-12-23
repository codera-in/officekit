/* ── PDF & Documents (Phase D3): the PDF pages run on the 1.0.190 PDF client (OfficeKitPdfCode, cut unchanged from the old
   page), the PDF slice (OfficeKitEditorCode.pdf) and the local /api/pdf/* routes. The prototype's markup stays; real Files
   replace its samples. Passwords stay in the page's field values until the run and are cleared after it; they are never
   logged, toasted or put in a run record. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const PD=OfficeKitPdf, CL=OfficeKitPdfCode, SL=OfficeKitEditorCode.pdf;
  const invoke=(...a)=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f(...a):Promise.reject(Error('unavailable')); };
  const apiFetch=(u,i)=>window.fetch(u,i), apiUrl=p=>OfficeKitApi.url(p);
  const isPdf=s=>!!s&&PD.isTool(s.id)&&!(s.custom&&s.custom!=='pdf-pages');
  const here=s=>st.view==='tool'&&st.spec===s;
  const real=r=>!!r&&r.file instanceof Blob;
  const rowOf=file=>({name:file.name,meta:PD.size(file.size),file});
  const filesOf=ts=>ts.files.filter(real).map(r=>r.file);
  const SECRET=['password','confirm','passwordBoth','confirmBoth','owner','ownerConfirm','ownerBoth','ownerConfirmBoth','owner_confirm'];
  const SECRET_TOOLS=['pdf_unlock','pdf_protect','pdf_restrict_permissions'];
  const sliceKey=id=>PD.SLICE[id], coreTask=id=>PD.CORE[id];
  const COUNTS=new Set(['booklet','interleave','bates','header-footer','page-numbers']);
  const pagesTool=s=>!!s&&s.custom==='pdf-pages';
  const batch=id=>coreTask(id)==='merge'||(sliceKey(id)&&SL.acceptsBatch(sliceKey(id)));

  // Restrict permissions is 1.0.190's Protect opened on Restrict only (preset protectMode 'restrict'): its tabs and its
  // Protection choice switch the mode with Protect's fields. The prototype's own fields had no password to open, so
  // "Password to open" and "Both" could never run.
  const RESTRICT=SPECS.pdf_restrict_permissions;
  if(RESTRICT&&SPECS.pdf_protect){
    RESTRICT.fields=SPECS.pdf_protect.fields.map(f=>f.id==='mode'?{...f,default:'Restrict only'}:f); RESTRICT.openOn='Restrict only';
    const tabs=m=>$$('#v-tool [data-ttab]').forEach(b=>b.setAttribute('aria-selected',b.dataset.ttab===m));
    document.addEventListener('click',e=>{ const b=st.spec===RESTRICT&&e.target.closest&&e.target.closest('#v-tool [data-ttab]'); if(!b) return;
      const ts=tstate(RESTRICT); ts.values.mode=b.dataset.ttab; setTimeout(()=>{ if(here(RESTRICT)){ redrawFields(RESTRICT); tabs(ts.tab); } },0); },true);
    document.addEventListener('input',e=>{ if(st.spec!==RESTRICT||!(e.target&&e.target.id==='f-mode')) return; const ts=tstate(RESTRICT); ts.tab=e.target.value; setTimeout(()=>tabs(ts.tab),0); },true);
  }

  // Runs for Activity (Phase E): tool, output name, state and times only. Never a password, a path or file contents.
  const RUNS=[];
  window.OfficeKitPdfRuns=Object.freeze({list:()=>RUNS.map(r=>({...r}))});

  // Passwords leave the page's state once a copy exists, on Do another and whenever another page opens.
  function clearSecrets(except){
    SECRET_TOOLS.forEach(id=>{ const s=SPECS[id]; if(!s||s===except||!TS[id]) return; SECRET.forEach(k=>{ if(k in TS[id].values) TS[id].values[k]=''; }); TS[id].unlockWrong=false; });
    // The fields on screen too: a page that isn't redrawn after the run (Restrict on Both) kept them typed in.
    if(!except) SECRET.forEach(k=>{ const i=document.getElementById('f-'+k); if(i) i.value=''; });
  }
  const say=(msg,tone)=>{ const s=$('#status'); if(s){ s.className='status '+(tone||''); s.innerHTML=(tone==='ok'?ico('check'):'')+esc(msg); } };

  /* ── choosing files: 1.0.190's picker, drops on the page's own drop zone, and the intake selection ── */
  // A locked Mac sends a chosen PDF nowhere (1.0.190 never opened a paid PDF tool while locked): the page tools, which
  // read the pages at once, ask to activate first; the other tools skip their checks until Run asks.
  const askPages=spec=>{ const t=BYID[spec.id]; return !pagesTool(spec)||!t||canRun(t)||gate(t.n,toolIcon(t),()=>openTool(t.id,true)); };
  function accept(spec,incoming){
    if(pagesTool(spec)) return askPages(spec)&&pagesAccept(spec,incoming);
    const ts=tstate(spec), id=spec.id, cur=filesOf(ts), k=sliceKey(id);
    const res=k?SL.acceptFiles(k,cur,incoming):PD.acceptCore(id,cur,incoming);
    if(res.error){ ts.pdfMsg=res.error; if(here(spec)) bar(spec); return false; }
    ts.files=res.files.map(f=>ts.files.find(r=>r.file===f)||rowOf(f)); ts.pdfMsg=''; ts.stopNote=''; ts.done=false; ts.result=null; ts.error=null; ts.out=null; ts.unlockWrong=false; ts.pcState=undefined;
    if(here(spec)) redrawInput(spec);
    afterSelect(spec);
    return true;
  }
  const acceptOf=id=>sliceKey(id)?SL.acceptFor(sliceKey(id)):'.pdf,application/pdf';
  function pick(spec){
    const i=document.createElement('input'); i.type='file'; i.accept=acceptOf(spec.id); i.multiple=!!batch(spec.id)||sliceKey(spec.id)==='images-to-pdf';
    i.onchange=()=>{ const list=Array.from(i.files||[]); if(list.length&&st.spec===spec) accept(spec,list); }; i.click();
  }
  // The intake hands over the files chosen for this tool once (Start drop, ⌘O, Finder): read from the selection.
  const takenIntake=new WeakSet();
  async function takeIntake(spec){
    const set=st.intake; if(!set||st.fromIntake!==spec.id||takenIntake.has(set)||typeof set.selection!=='string') return;
    takenIntake.add(set); const want=set.files.filter(x=>x.on&&x.id); if(!want.length) return;
    const ts=tstate(spec), paint=()=>{ if(pagesTool(spec)) redrawPages(spec); else if(here(spec)) bar(spec); }; ts.pdfMsg=''; ts.stopNote=''; ts.reading=true; paint();
    try{
      const got=await Promise.all(want.map(async f=>{ const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${encodeURIComponent(set.selection)}/files/${encodeURIComponent(f.id)}/content`),{cache:'no-store'});
        if(!r.ok) throw Error(); const b=await r.blob(); return new File([b],f.name,{type:b.type||(/\.pdf$/i.test(f.name)?'application/pdf':'')}); }));
      ts.reading=false; ts.files=[]; accept(spec,got);
    }catch(_){ ts.reading=false; toast('OfficeKit could not open these files.'); paint(); }
  }
  // Page counts (1.0.190 loadFacts) for the previews that draw pages; one inspection per file, kept by the slice.
  function afterSelect(spec){
    const ts=tstate(spec), k=sliceKey(spec.id), files=filesOf(ts);
    if(!canRun(BYID[spec.id])) return;
    if(spec.id==='pdf_unlock'&&files.length) unlockCheck(spec);
    // Choosing pages from a list needs the count too: "Last page", "Even pages" and the page boxes.
    const picks=(spec.fields||[]).some(f=>f.id==='pages'||f.id==='every'); ts.countBad=false;
    if((k&&COUNTS.has(k)||picks)&&files.length){ const bad=()=>{ ts.countBad=ts.files.some(r=>r.file===files[0]); };
      SL.loadPageCounts(files,apiFetch,apiUrl).then(()=>{
      files.forEach(f=>{ const r=ts.files.find(x=>x.file===f), n=(SL.batesRanges([f],{start:1})||[])[0]; if(r&&n) r.meta=`${n.pages} page${n.pages===1?'':'s'} · ${PD.size(f.size)}`; else if(r) bad(); }); },bad).then(()=>{
      if(!here(spec)||ts.busy||ts.done) return; redrawInput(spec);
      if(picks&&(pageWay(ts.values)==='pick'||$('#f-every'))){ const i=document.activeElement, id=i&&i.closest&&i.closest('#tfields')?i.id:'', at=id&&i.selectionStart; redrawFields(spec); const n=id&&$('#'+id); if(n){ n.focus(); if(at!=null) n.setSelectionRange(at,at); } } }); }
  }
  // Unlock asks the engine first whether the file needs a password at all (1.0.190 checkPdfUnlockPassword).
  async function unlockCheck(spec){
    const ts=tstate(spec), file=filesOf(ts)[0]; if(!file) return;
    ts.unlockFile=file; ts.pcState='locked'; let state='locked';
    try{ const form=new FormData(); form.append('file',file,file.name);
      const r=await window.fetch(OfficeKitApi.url('/api/pdf/password-checks'),{method:'POST',body:form}), b=r.ok?await r.json():null;
      if(b&&typeof b.encrypted==='boolean'&&typeof b.password_required==='boolean') state=b.password_required?'locked':b.encrypted?'restricted':'open'; }
    catch(_){ state='locked'; }
    if(ts.unlockFile!==file) return;
    ts.pcState=state; if(here(spec)&&!ts.done){ bar(spec); if(state==='locked'){ const i=$('#f-password'); if(i) i.focus(); } }
  }

  document.addEventListener('click',e=>{
    const spec=st.spec; if(!isPdf(spec)||st.view!=='tool') return;
    const q=s=>e.target.closest&&e.target.closest(s); let el;
    if((el=q('#v-tool [data-tact="choose"],#v-tool [data-tact="choose2"],#v-tool [data-pg="choose"],#v-tool [data-pg="change"]'))){ e.preventDefault(); e.stopImmediatePropagation(); if(askPages(spec)) pick(spec); return; }
    if(q('#v-tool [data-tact="reveal"]')){ e.preventDefault(); e.stopImmediatePropagation(); invoke('result_reveal').catch(()=>toast('Finder could not show the saved file.')); return; }
    if((el=q('#v-tool [data-pdf-mv]'))){ e.preventDefault(); e.stopImmediatePropagation(); move(spec,+el.dataset.pdfMv,+el.dataset.d); return; }
    if(q('#v-tool [data-pdf-raster]')){ e.preventDefault(); const ts=tstate(spec); ts.values.method='Rasterize pages'; ts.error=null; redrawFields(spec); paintResult(spec); return; }
    if(q('#v-tool [data-pdf-ack]')){ e.preventDefault(); const ts=tstate(spec); ts.flattenAck=true; ts.error=null; paintResult(spec); runAction(); return; }
    if(q('#v-tool #f-image')&&spec.id==='pdf_watermark'){ e.preventDefault(); const i=document.createElement('input'); i.type='file'; i.accept='image/png,image/jpeg,.png,.jpg,.jpeg';
      i.onchange=()=>{ const f=i.files&&i.files[0]; if(!f) return; const ts=tstate(spec); ts.wmImage=f; ts.values.image=f.name; ts.done=false; redrawFields(spec); }; i.click(); return; }
  },true);
  // Drops on this page's drop zone or file list; other pages keep their own handlers (the tool area keeps none of ours).
  document.addEventListener('dragover',e=>{ if(isPdf(st.spec)&&st.view==='tool'&&e.target.closest&&e.target.closest('#v-tool [data-drop],#v-tool #tinput')) e.preventDefault(); },true);
  document.addEventListener('drop',e=>{
    const spec=st.spec; if(!isPdf(spec)||st.view!=='tool'||!(e.target.closest&&e.target.closest('#v-tool [data-drop],#v-tool #tinput'))) return;
    e.preventDefault(); e.stopImmediatePropagation(); const z=e.target.closest('[data-drop]'); if(z) z.classList.remove('hot');
    const list=Array.from(e.dataTransfer&&e.dataTransfer.files||[]); if(list.length) accept(spec,list);
  },true);
  // Typing again clears the wrong-password line and any selection message (1.0.190 clearPdfUnlockError).
  document.addEventListener('input',e=>{ const spec=st.spec; if(!isPdf(spec)||st.view!=='tool'||!(e.target.closest&&e.target.closest('#tfields'))) return;
    const ts=tstate(spec); if(ts.unlockWrong){ ts.unlockWrong=false; const x=$('.pdf-uerr'); if(x) x.remove(); e.target.removeAttribute('aria-invalid'); } if(ts.pdfMsg||ts.stopNote){ ts.pdfMsg=''; ts.stopNote=''; setTimeout(()=>{ if(here(spec)) bar(spec); },0); } });
  // Batch tools keep 1.0.190's order controls: ↑/↓ on each row and ⌥↑/⌥↓.
  function move(spec,i,d){ const ts=tstate(spec), j=i+d; if(j<0||j>=ts.files.length) return; [ts.files[i],ts.files[j]]=[ts.files[j],ts.files[i]]; ts.done=false; ts.result=null; ts.out=null; redrawInput(spec); const r=$$('#tinput .frow')[j]; if(r) r.focus(); }
  document.addEventListener('keydown',e=>{ const spec=st.spec; if(!isPdf(spec)||st.view!=='tool'||!batch(spec.id)) return; const r=e.target.closest&&e.target.closest('#tinput .frow[data-i]');
    if(!r||!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key)) return; e.preventDefault(); move(spec,+r.dataset.i,e.key==='ArrowUp'?-1:1); });

  /* ── the run ── */
  const extraFor=(spec,ts)=>{ if(coreTask(spec.id)!=='split') return {};
    if(ts.values.parity===SPLIT_EVERY) return {groups:splitEvery(ts)};
    return {groups:spec.fields.filter(f=>/^g\d+name$/.test(f.id)).map(f=>f.id.slice(0,-4)).map(g=>({name:ts.values[g+'name'],pageRanges:ts.values[g+'pages']}))}; };
  // One run: its card, the bar's Cancel, and the Activity record that can cancel it too.
  function startWork(spec,ts,redraw){
    const run={id:(crypto.randomUUID&&crypto.randomUUID())||String(Date.now()),tool:spec.id,title:BYID[spec.id].n,state:'running',started:new Date().toISOString(),finished:null,output:'',error:'',cancel:()=>w.stop()};
    const w=engineWork(PD.working(spec.id),()=>{ const n=w.now(); $('#actbadge').hidden=false;
      Object.assign(run,n&&n.unit==='percent'?{percent:n.done,done:undefined,total:undefined}:n&&n.total>1?{done:n.done,total:n.total,unit:EW_UNITS[n.unit][1],percent:undefined}:{done:undefined,total:undefined,percent:undefined});
      if(here(spec)) redraw(); });
    ts.work=w; ts.stopNote=''; st.running=BYID[spec.id].n; RUNS.unshift(run); RUNS.splice(50);
    const end=()=>{ w.end(); ts.work=null; delete run.cancel; run.finished=new Date().toISOString(); st.running=null; $('#actbadge').hidden=true;
      if(w.stopped){ run.state='cancelled'; run.error=''; ts.stopNote='Stopped. Nothing was saved.'; }
      return here(spec)?workRunClear($('#v-tool').firstElementChild):null; };
    return {w,run,end};
  }
  const stopBtn=w=>({l:w.stopping?'Stopping…':'Cancel',dis:w.stopping,fn:()=>w.stop()});
  async function pdfRun(spec){
    const ts=tstate(spec), t=BYID[spec.id], id=spec.id, k=sliceKey(id);
    if($('#b-act').disabled||ts.busy) return;
    if(!isFree(t)&&!gate(t.n,toolIcon(t),()=>{ openTool(t.id,true); runAction(); })) return;
    const files=filesOf(ts);
    if(coreTask(id)==='protect'){ const p=PD.protectProblem(ts.values); if(p){ ts.pdfMsg=p; bar(spec); return; } }
    if(id==='pdf_unlock'&&ts.pcState==='locked'&&!String(ts.values.password||'')){ ts.pdfMsg='Enter the known PDF password.'; bar(spec); const i=$('#f-password'); if(i) i.focus(); return; }
    let req=null;
    if(k){ const o=SL.state(k); Object.assign(o,PD.sliceOptions(id,ts.values));
      if(k==='watermark') o.imageFile=ts.wmImage||null;
      if(k==='flatten') Object.assign(o,{acknowledge:!!ts.flattenAck,signed:!!ts.flattenAck});
      const bad=SL.validate(k,files); if(bad){ ts.pdfMsg=bad; bar(spec); return; } }
    else req=PD.coreRequest(id,ts.values,extraFor(spec,ts));
    ts.busy=true; ts.error=null; ts.pdfMsg=''; ts.stopNote=''; ts.unlockWrong=false; ts.out=null; ts.saved=false;
    const {w,run,end}=startWork(spec,ts,()=>bar(spec)), t0=performance.now(); bar(spec);
    let out=null, done=null;
    try{
      if(k){
        const r=await SL.run(k,files,w.fetch,apiUrl);
        if(r.kind==='json'){ ts.report=r.report; out={copy:SL.reportText(r.report)}; done={headline:'PDF inspected',detail:SL.reportStatus(r.report)}; }
        else if(r.kind==='compare'){
          const pdf=await SL.send(SL.buildCompareReportRequest(files),w.fetch,apiUrl);
          ts.report=r.report; out={blob:pdf.blob,name:pdf.name,copy:SL.comparisonText(r.report,files)};
          done={headline:'PDFs compared',detail:r.report.equal?'No text changes.':`${r.report.stats.changed_pages} page${r.report.stats.changed_pages===1?'':'s'} changed · ${r.report.stats.lines_added} lines added · ${r.report.stats.lines_removed} lines removed.`};
        } else { out={blob:r.blob,name:r.name}; done=PD.done(id,{files,blob:r.blob,line:SL.doneLine(k,r,{...SL.state(k)})}); }
      } else if(req.task==='text'){
        const r=await CL.extractText(files[0],req.options,w.fetch), name=PD.outputName('text',files,req.options);
        const missing=r.missingTextPages.length?` · no selectable text on page${r.missingTextPages.length===1?'':'s'} ${r.missingTextPages.join(', ')}`:'';
        out={blob:r.blob,name,copy:r.text,preview:r.text.slice(0,20000)+(r.text.length>20000?'\n\n[Preview shortened. Download the full extracted text.]':''),line:`${r.characterCount.toLocaleString()} characters · ${r.selectedPages.length} selected pages of ${r.pageCount}${missing}`};
        done=PD.done(id,{files,result:r,text:r.text});
      } else if(req.task==='tables'){
        const r=await CL.tablePreview(files[0],w.fetch); ts.tables=r; ts.tableSel=0;
        if(!r.tables.length) throw Error('No selectable PDF tables were found. Scanned-page OCR is not included in this export.');
        out={tables:true}; done=PD.done(id,{tables:r.tables.length});
      } else {
        const r=await CL.runTask(req.task,files,req.options,w.fetch), name=PD.outputName(req.task,files,req.options);
        out={blob:r.blob,name}; done=PD.done(id,{files,blob:r.blob,task:req.task,options:req.options,result:r,protectMode:req.options.mode});
      }
      ts.out=out; ts.done=true; run.state='done'; run.output=out.name||'';
      clearSecrets();
    }catch(e){ if(!w.stopped){
      const m=e&&e.message||'The PDF task could not be completed. Check the file and settings, then try again.';
      run.state='failed'; run.error=m;
      if(id==='pdf_unlock'&&m.startsWith('Incorrect password.')) ts.unlockWrong=true;
      else{ ts.error=m; ts.errorCode=e&&e.code||''; }
      if(k==='compare'&&['no_text','diff_budget'].includes(e&&e.code)){ ts.tab='Visual'; if(here(spec)) $$('[data-ttab]').forEach(b=>b.setAttribute('aria-selected',b.dataset.ttab==='Visual')); }
      if(k==='flatten'&&e&&e.code==='signature_ack_required') ts.needAck=true;
    } }
    const from=end(); ts.took=((performance.now()-t0)/1000).toFixed(1); ts.busy=false;
    ts.result=ts.done?resultFor(spec,ts,done):null;
    if(here(spec)){ paintResult(spec); bar(spec); hydrate($('#v-tool')); if(from) wkSettle($('#v-tool').firstElementChild,from); if(ts.unlockWrong){ const i=$('#f-password'); if(i){ i.setAttribute('aria-invalid','true'); i.select(); i.focus(); } } }
    if(w.stopped) return;
    if(ts.error||ts.unlockWrong){ notify({title:`${t.n} couldn’t finish`,body:ts.error||'Nothing was saved',tool:id,bad:true,away:!here(spec)}); }
    else{ notify({title:`${t.n} finished`,body:[ts.result.title,ts.result.meta].filter(Boolean).join(' · '),tool:id,away:!here(spec)}); }
  }
  // The prototype's result card for a real outcome.
  function resultFor(spec,ts,d){
    const o=ts.out||{}, k=sliceKey(spec.id), head=d?[d.headline,d.detail].filter(Boolean).join(' · '):'';
    if(k==='metadata-view') return {...spec.compute(),meta:d.detail,copy:true};
    if(k==='compare') return {kind:'diff',title:d.detail.replace(/\.$/,''),lines:compareLines(ts.report),copy:true,download:true};
    if(coreTask(spec.id)==='tables') return tableResult(spec,ts,d);
    if(coreTask(spec.id)==='text') return {kind:'text',title:d.headline,meta:`${d.detail.replace(/\.$/,'')} · ${o.line}`,text:o.preview,copy:true,download:true};
    return {kind:'file',title:o.name,meta:[head.replace(/\.$/,''),PD.size(o.blob.size)].filter(Boolean).join(' · '),copy:false,download:true,reveal:!!ts.saved};
  }
  function compareLines(report){
    const out=[]; if(!report) return out;
    for(const p of report.pages){ if(p.status==='same') continue;
      out.push([' ',p.status==='added'?`New page ${p.new_page} added`:p.status==='removed'?`Old page ${p.old_page} removed`:p.old_page===p.new_page?`Page ${p.new_page} changed`:`Old page ${p.old_page} → new page ${p.new_page} changed`]);
      for(const r of p.rows){ if(r.op==='equal') continue; if(r.op==='delete'||r.op==='change') out.push(['-',r.left??'']); if(r.op==='insert'||r.op==='change') out.push(['+',r.right??'']); } }
    return out.slice(0,2000);
  }
  function tableResult(spec,ts,d){
    const r=ts.tables, tb=r.tables[ts.tableSel||0], rows=tb.preview_rows;
    return {kind:'table',title:`${d.headline} · Page ${tb.page_number} · Table ${tb.table_number} · ${tb.row_count} rows · ${tb.column_count} columns`,columns:rows[0]||[],rows:rows.slice(1),
      note:`Showing ${rows.length} of ${tb.row_count} rows · ${tb.column_count} columns · source cell text is preserved. Values stay text; inspect the preview before export.`,copy:true,download:true};
  }
  // Inspect's tabs read the real report (parity-fix-miscfiles keeps the tab logic; its sections were samples).
  const INSPECT_ORDER=['Document information','Pages and structure','Fonts','Attachments','Security','XMP metadata'];
  ['pdf_metadata_view','pdf_inspect'].forEach(id=>{ const s=SPECS[id]; if(!s) return;
    const MAP={Document:[0,5],Pages:[1],Fonts:[2],Attachments:[3],Security:[4]};
    s.compute=()=>{ const ts=tstate(s), rep=ts.report; if(!rep) return null;
      const set=v=>v.present&&v.value!==null&&v.value!==''?`${v.value}${v.truncated?' … (shortened)':''}`:'Not set';
      const mm=g=>`${g.count} × ${Math.round(g.width_pt*25.4/72)} × ${Math.round(g.height_pt*25.4/72)} mm${g.rotate?` (rotate ${g.rotate})`:''}`;
      const secs=[
        {h:INSPECT_ORDER[0],items:rep.docinfo.map(v=>[v.label,set(v)])},
        {h:INSPECT_ORDER[1],items:[['Pages',String(rep.page_count)],['PDF version',rep.pdf_version],['Page sizes',rep.page_sizes.length?rep.page_sizes.map(mm).join(' · ')+(rep.other_count?` · ${rep.other_count} more`:''):'Not available'],['Form fields',`${rep.forms.fields}${rep.forms.signed?' (signed)':''}`],['Signature fields',String(rep.forms.signature_fields??0)],['Annotations',String(rep.annotations)],['XFA forms',rep.forms.xfa?'Yes':'No'],['Encrypted',rep.encrypted?'Yes':'No']]},
        {h:INSPECT_ORDER[2],items:Array.isArray(rep.fonts)?(rep.fonts.length?rep.fonts.map(f=>[f.name,`${f.subtype} · ${f.embedded?(f.subset?'embedded subset':'embedded'):'not embedded'} · pages ${f.pages}`]):[['','No fonts are used.']]).concat(rep.fonts_truncated?[['','Only the first 500 fonts are listed.']]:[]):[['','Not available']]},
        {h:INSPECT_ORDER[3],items:Array.isArray(rep.attachments)?(rep.attachments.length?rep.attachments.map(a=>[a.name,a.size==null?'size not stated':PD.size(a.size)]):[['','No attached files.']]):[['','Not available']]},
        {h:INSPECT_ORDER[4],items:[['Encrypted',rep.encrypted?'Yes':'No'],...(rep.permissions?[['print','Printing'],['copy','Copying text'],['edit','Editing'],['annotate','Comments & forms']].map(([n,l])=>[l,rep.permissions[n]?'allowed':'not allowed']):[['Restrictions',rep.encrypted?'not readable':'none (not encrypted)']]),['JavaScript present',rep.javascript?'Yes':'No']]},
        {h:INSPECT_ORDER[5],items:rep.xmp.present&&rep.xmp.entries.length?rep.xmp.entries.map(x=>[x.name,`${x.value}${x.truncated?' … (shortened)':''}`]):[['',rep.xmp.present?'No readable XMP entries.':'No XMP metadata packet.']]},
      ];
      return {kind:'report',title:'PDF inspected',meta:SL.reportStatus(rep),sections:secs.filter((x,i)=>(MAP[ts.tab||'Document']||[0]).includes(i)),note:'Attached files are listed by name and size only. OfficeKit never opens them. Nothing is changed or saved.',copy:true};
    };
  });

  /* ── Download, Show in Finder, Copy ── */
  async function download(spec){
    const ts=tstate(spec), o=ts.out; if(!o) return;
    if(coreTask(spec.id)==='tables') return tableExport(spec);
    try{ const r=await resultSave(o.blob,o.name);
      if(r.state==='cancelled') return;
      if(r.state==='saved'){ ts.saved=true; if(ts.result) ts.result.reveal=true; if(here(spec)){ paintResult(spec); bar(spec); } toast(`Saved ${r.name}.`); say(`Saved ${r.name}. Your original PDF remains unchanged.`,'ok'); }
      else say('Download started. Your original PDF remains unchanged.','ok');
    }catch(e){ say(e.message,'bad'); }
  }
  async function tableExport(spec){
    const ts=tstate(spec), file=filesOf(ts)[0], tb=ts.tables&&ts.tables.tables[ts.tableSel||0]; if(!file||!tb) return;
    const fmt=(ts.pcFmt||'CSV').toLowerCase(), name=PD.tableName(file,tb.page_number,tb.table_number,fmt);
    say(`Preparing ${fmt.toUpperCase()} from the selected table locally…`);
    try{ const r=await CL.exportTable(file,tb,fmt), o=await resultSave(r.blob,name);
      if(o.state==='cancelled'){ say(''); return; }
      if(o.state==='saved'){ ts.saved=true; toast(`Saved ${o.name}.`); }
      say(`${name} is ready. The original PDF is unchanged.`,'ok');
    }catch(e){ say(e.message||'The table export could not be completed. Preview the PDF again and retry.','bad'); }
  }
  async function copy(spec){
    const ts=tstate(spec), o=ts.out; if(!o) return;
    try{
      let text=o.copy;
      if(coreTask(spec.id)==='tables'){ const file=filesOf(ts)[0], tb=ts.tables.tables[ts.tableSel||0]; text=CL.csvToTsv(await (await CL.exportTable(file,tb,'csv')).blob.text()); }
      await resultCopy(text); toast('Copied'); say(coreTask(spec.id)==='tables'?'Table copied.':sliceKey(spec.id)?'Report copied.':'Text copied.','ok');
    }catch(e){ say(e.message||'Clipboard access failed. Download the result instead.','bad'); }
  }
  const barClick_pdf=barClick;
  barClick=function(id){
    const spec=st.spec;
    if(!isPdf(spec)||spec.custom||(st.barFns&&st.barFns[id])) return barClick_pdf.apply(this,arguments);
    if(id==='b-act'){ const w=tstate(spec).work; return w?w.shown&&w.stop():runAction(); }
    if(!canRun(st.tool)) return activate({label:st.tool.n,icon:toolIcon(st.tool)});
    if(id==='b-dl') return download(spec);
    if(id==='b-copy') return copy(spec);
  };
  const runAction_pdf=runAction;
  runAction=function(){ const spec=st.spec; if(isPdf(spec)&&!spec.custom) return pdfRun(spec); return runAction_pdf.apply(this,arguments); };

  /* ── open, Do another, leaving: never the prototype's samples; passwords cleared ── */
  const openTool_pdf=openTool;
  openTool=function(id,rerender){
    const spec=SPECS[id]; clearSecrets(spec&&st.spec===spec?spec:null);
    if(spec&&isPdf(spec)){ const ts=tstate(spec); const had=ts.files.length;
      ts.files=ts.files.filter(real); ts.files2=[]; if(had&&!ts.files.length){ ts.result=null; ts.done=false; ts.out=null; }
      if(!ts.out){ ts.result=null; ts.done=false; } }
    const r=openTool_pdf.apply(this,arguments);
    if(spec&&isPdf(spec)) takeIntake(spec);
    return r;
  };
  const resetTool_pdf=resetTool;
  resetTool=function(spec){ if(isPdf(spec)){ const ts=tstate(spec); if(pagesTool(spec)) pagesClear(ts); Object.assign(ts,{out:null,report:null,tables:null,saved:false,pdfMsg:'',unlockWrong:false,pcState:undefined,wmImage:null,flattenAck:false,needAck:false}); clearSecrets(); } return resetTool_pdf.apply(this,arguments); };
  const show_pdf=show;
  show=function(view){ if(view!=='tool') clearSecrets(); return show_pdf.apply(this,arguments); };

  /* ── paint: the real receipt, messages, row order controls and the panels that were samples ── */
  const paint_pdf=paintResult;
  paintResult=function(spec){
    const r=paint_pdf.apply(this,arguments); if(!isPdf(spec)||!here(spec)||spec.custom) return r;
    const ts=tstate(spec), el=$('#tresult'); if(!el) return r;
    const f=$('.rfoot',el); if(f) f.innerHTML=`${ico('mac')}Made on this Mac in ${esc(ts.took||'0.0')} s · nothing uploaded · your original is unchanged`;
    if(ts.error){ const line=$('.errline span',el);
      if(line&&ts.errorCode==='grayscale_needs_raster') line.insertAdjacentHTML('beforeend',' <a class="link acc" data-pdf-raster>Rasterize instead</a>');
      if(line&&ts.needAck) line.insertAdjacentHTML('beforeend',' <a class="link acc" data-pdf-ack>I understand the signature will no longer be valid</a>'); }
    return r;
  };
  const bar_pdf=bar;
  bar=function(spec){
    bar_pdf.apply(this,arguments);
    if(!isPdf(spec)||!here(spec)||spec.custom) return;
    const ts=tstate(spec), s=$('#status'), act=$('#b-act');
    // Row order controls for batch tools (1.0.190 Move up / Move down), as links.
    if(batch(spec.id)&&!ts.done) $$('#tinput .frow').forEach((row,i)=>{ if(row.dataset.i) return; row.dataset.i=i; row.tabIndex=0;
      const x=$('.x',row); if(x&&ts.files.length>1) x.insertAdjacentHTML('beforebegin',`<span class="pcx-mv"><a class="link" data-pdf-mv="${i}" data-d="-1" ${i?'':'aria-disabled="true"'} aria-label="Move up: ${esc(ts.files[i].name)}">↑</a><a class="link" data-pdf-mv="${i}" data-d="1" ${i<ts.files.length-1?'':'aria-disabled="true"'} aria-label="Move down: ${esc(ts.files[i].name)}">↓</a></span>`); });
    if(spec.id==='pdf_watermark'){ const i=$('#f-image'); if(i){ i.readOnly=true; i.style.cursor='pointer'; } }
    if(ts.reading&&canRun(BYID[spec.id])){ s.className='status'; s.textContent='Reading the chosen files…'; act.disabled=true; }
    if(ts.unlockWrong){ const fld=$('#f-password'); const box=fld&&fld.closest('.fld'); if(box&&!$('.pdf-uerr',box)) box.insertAdjacentHTML('beforeend','<div class="help pdf-uerr" style="color:var(--bad)" role="alert">That password didn’t open this PDF. Check caps lock and try again.</div>'); s.className='status'; s.textContent='Nothing was saved'; }
    if(ts.stopNote&&!ts.busy&&!ts.done){ s.className='status'; s.textContent=ts.stopNote; }
    if(ts.pdfMsg&&!ts.busy){ s.className='status bad'; s.textContent=ts.pdfMsg; }
    // Working: nothing moves for a moment, then the card counts and the same button is Cancel.
    if(ts.work){ const w=ts.work, b=stopBtn(w); act.classList.remove('busy'); s.className='status'; s.textContent=w.shown?'Your original stays as it is.':'';
      act.disabled=!w.shown||b.dis; act.classList.toggle('primary',!w.shown); act.innerHTML=esc(w.shown?b.l:spec.action||'Working');
      workRunDraw(w,spec.id,$('#v-tool').firstElementChild); }
    // The table panel after Find tables: the real tables; the compare panel: the real changed pages and page images.
    const box=$('#pcx');
    if(box&&ts.done&&coreTask(spec.id)==='tables'&&ts.tables){ const T=ts.tables.tables, sel=ts.tableSel||0, file=filesOf(ts)[0], tb=T[sel], fmt=ts.pcFmt||'CSV';
      const html=`<div class="pcx-sec"><span class="lbl">${T.length} table${T.length===1?'':'s'} found · choose one</span>${T.map((x,i)=>`<div class="checkrow" role="radio" aria-checked="${i===sel}" data-pdf-table="${i}" tabindex="0"><span class="ck pcx-radio">${ico('dot')}</span><span class="t">Page ${x.page_number} · Table ${x.table_number} · ${x.row_count} rows · ${x.column_count} columns</span></div>`).join('')}<div class="fld pcx-fmt"><span class="lbl">Export as</span><div class="seg" role="group" aria-label="Export as">${['CSV','XLS','XLSX'].map(f=>`<button aria-pressed="${fmt===f}" data-pcfmt="${f}">${f}</button>`).join('')}</div></div><p class="faint pcx-cap">Saved as ${esc(PD.tableName(file,tb.page_number,tb.table_number,fmt.toLowerCase()))} · formula-safe export.</p></div>`;
      if(box._pcx!==html){ box._pcx=html; box.innerHTML=html; hydrate(box); } }
    if(box&&sliceKey(spec.id)==='compare'){
      const pages=ts.report?ts.report.pages.filter(p=>p.status!=='same'):[];
      if(ts.done&&ts.tab!=='Visual'){ const html=pages.length?`<p class="pcx-line">Changed pages: ${pages.slice(0,40).map(p=>`<a class="link" data-pdf-cpage="${p.old_page||1}:${p.new_page||1}">Page ${p.new_page||p.old_page}</a>`).join(' · ')}</p>`:''; if(box._pcx!==html){ box._pcx=html; box.innerHTML=html; } }
      if(ts.tab==='Visual'){ visual(spec,box); }
    }
    countButtons();
  };
  // Compare › Visual: one old page beside one new page from /api/pdf/comparisons/page-images (changed areas tinted).
  async function visual(spec,box){
    const ts=tstate(spec), files=filesOf(ts), o=ts.pcOld||1, n=ts.pcNew||1, key=`${o}:${n}:${files.map(f=>f.name+f.size).join('|')}`;
    if(box.dataset.pdfVis===key&&$('.pdf-vis',box)) return;
    box.dataset.pdfVis=key;
    const html=`<div class="pcx-sec"><div class="pcx-grow"><div class="fld"><label for="pc-old">Old page</label><div class="input"><input id="pc-old" type="number" min="1" max="2000" value="${o}" data-pcvis="old"></div></div><div class="fld"><label for="pc-new">New page</label><div class="input"><input id="pc-new" type="number" min="1" max="2000" value="${n}" data-pcvis="new"></div></div><a class="link" data-pdf-vshow>Show pages</a></div><div class="pdf-vis pcx-row"><p class="faint">${files.length===2?'Rendering the pages…':'Choose two PDFs: the old version, then the new one.'}</p></div><p class="faint pcx-cap">Old is on the left, new on the right. Changed areas are tinted.</p></div>`;
    box._pcx=html; box.innerHTML=html; hydrate(box);
    if(files.length!==2) return;
    const host=$('.pdf-vis',box), show=url=>{ const img=document.createElement('img'); img.alt=`Old page ${o} · new page ${n}`; img.style.maxWidth='100%'; img.src=url; host.replaceChildren(img); };
    // The last pair stays in memory as one image, so a redraw of the bar doesn't render it again.
    if(ts.vis&&ts.vis.key===key){ show(ts.vis.url); return; }
    try{ const req=SL.buildPageImageRequest(files,o,n), r=await window.fetch(OfficeKitApi.url(req.endpoint),{method:'POST',body:req.form});
      if(box.dataset.pdfVis!==key) return;
      if(!r.ok){ let m='The page images could not be shown.'; try{ const b=await r.json(); m=typeof b.detail==='string'?b.detail:b.detail&&b.detail.message||m; }catch(_){ /* keep */ } host.innerHTML=`<p class="faint">${esc(m)}</p>`; return; }
      const blob=await r.blob(); if((r.headers.get('content-type')||'').split(';')[0]!=='image/png'||!blob.size||blob.size>8*1024*1024) throw Error();
      if(ts.vis) URL.revokeObjectURL(ts.vis.url); ts.vis={key,url:URL.createObjectURL(blob)}; show(ts.vis.url);
    }catch(_){ if(box.dataset.pdfVis===key) host.innerHTML='<p class="faint">The page images could not be shown.</p>'; }
  }
  document.addEventListener('click',e=>{
    const spec=st.spec; if(!isPdf(spec)||st.view!=='tool') return;
    const q=s=>e.target.closest&&e.target.closest(s); let el;
    if((el=q('#v-tool [data-pdf-table]'))){ e.stopImmediatePropagation(); const ts=tstate(spec); ts.tableSel=+el.dataset.pdfTable; ts.result=tableResult(spec,ts,PD.done(spec.id,{tables:ts.tables.tables.length})); paintResult(spec); bar(spec); return; }
    if((el=q('#v-tool [data-pdf-cpage]'))){ e.stopImmediatePropagation(); const ts=tstate(spec), [o,n]=el.dataset.pdfCpage.split(':').map(Number); ts.tab='Visual'; ts.pcOld=o; ts.pcNew=n; $$('[data-ttab]').forEach(b=>b.setAttribute('aria-selected',b.dataset.ttab==='Visual')); bar(spec); return; }
    if(q('#v-tool [data-pdf-vshow]')){ const box=$('#pcx'); if(box){ box.dataset.pdfVis=''; visual(spec,box); } return; }
  },true);

  /* ── Delete, reorder and reverse pages, and blank pages: 1.0.190's page management on real page images ──
     One PDF; its page count from /api/pdf/page-thumbnails, 24 page images at a time; blank pages from the slice's
     /api/pdf/blank-page-reports. The prototype's markup stays; its sample file and pages are gone. */
  const LEVELS=[['near_white','Almost white (specks and scan noise allowed)'],['white','Completely white']];
  function pagesClear(ts){ Object.assign(ts,{files:[],pn:0,order:[],del:new Set(),thumbs:new Map(),at:0,ploading:false,tl:false,loadErr:'',pdone:null,out:null,saved:false,pbusy:false,perr:'',pdfMsg:''}); ts.gen=(ts.gen||0)+1; }
  const delTool=spec=>coreTask(spec.id)==='delete-pages';
  const blankCore=()=>SL.coreState('delete-pages');
  const redrawPages=spec=>{ if(here(spec)) BESPOKE['pdf-pages'](spec,$('#v-tool'),BYID[spec.id]); };
  function pagesAccept(spec,incoming){
    const ts=tstate(spec), res=PD.acceptCore(spec.id,[],incoming);
    if(res.error){ ts.pdfMsg=res.error; redrawPages(spec); return false; }
    pagesClear(ts); ts.files=[rowOf(res.files[0])];
    pagesInit(spec); return true;
  }
  // 1.0.190 initializePdfPageManagement: page 1's image gives the count, then the first window loads.
  async function pagesInit(spec){
    const ts=tstate(spec), file=filesOf(ts)[0], gen=ts.gen; if(!file) return;
    ts.ploading=true; redrawPages(spec);
    try{
      const r=await CL.thumbnails(file,[1]); if(gen!==ts.gen) return;
      ts.pn=r.page_count; ts.order=Array.from({length:ts.pn},(_,i)=>i+1);
      if(spec.id==='pdf_reverse_pages') ts.order.reverse();
      ts.ploading=false; ts.files[0].meta=`${PD.plural(ts.pn,'page')} · ${PD.size(file.size)}`;
      redrawPages(spec);
      await pagesWindow(spec);
    }catch(e){ if(gen!==ts.gen) return; ts.ploading=false; ts.loadErr=e.message||'The PDF page preview could not be loaded.'; redrawPages(spec); }
  }
  // 1.0.190 loadPdfPageWindow: the 24 pages on show; images off screen are let go.
  async function pagesWindow(spec){
    const ts=tstate(spec), file=filesOf(ts)[0]; if(!file||!ts.pn) return;
    const gen=++ts.gen, want=ts.order.slice(ts.at*24,ts.at*24+24), keep=new Set(want);
    for(const n of [...ts.thumbs.keys()]) if(!keep.has(n)) ts.thumbs.delete(n);
    const missing=want.filter(n=>!ts.thumbs.has(n)); if(!missing.length){ redrawPages(spec); return; }
    ts.tl=true; ts.loadErr=''; redrawPages(spec);
    try{ const r=await CL.thumbnails(file,missing); if(gen!==ts.gen) return;
      if(r.page_count!==ts.pn) throw Error('The PDF page count changed while it was being previewed. Select it again.');
      r.pages.forEach(p=>ts.thumbs.set(p.page_number,p)); ts.tl=false; redrawPages(spec);
    }catch(e){ if(gen!==ts.gen) return; ts.tl=false; ts.loadErr=e.message||'Page previews could not be rendered.'; redrawPages(spec); }
  }
  async function pagesBlank(spec){
    const ts=tstate(spec), file=filesOf(ts)[0], c=blankCore(); if(!file) return;
    c.mode='blank'; c._file=file; if(c.blank!==ts.level){ c.blank=ts.level; c.foundKey=''; }
    const pending=SL.loadBlankPages(file,apiFetch,apiUrl); redrawPages(spec);
    if(await pending) redrawPages(spec);
  }
  const pagesSelected=(spec,ts)=>!delTool(spec)?[]:ts.mode==='blank'?SL.blankSelection():[...ts.del].sort((a,b)=>a-b);
  async function pagesRun(spec){
    const ts=tstate(spec), t=BYID[spec.id], file=filesOf(ts)[0], del=delTool(spec), sel=pagesSelected(spec,ts);
    if(!file||!ts.pn||ts.pbusy) return;
    const req=PD.coreRequest(spec.id,{},del?{pageCount:ts.pn,deleted:sel}:{pageCount:ts.pn,order:ts.order});
    const run={id:(crypto.randomUUID&&crypto.randomUUID())||String(Date.now()),tool:spec.id,title:t.n,state:'running',started:new Date().toISOString(),finished:null,output:'',error:''};
    RUNS.unshift(run); RUNS.splice(50);
    ts.pbusy=true; ts.perr=''; st.running=t.n; $('#actbadge').hidden=false; redrawPages(spec);
    try{ const r=await CL.runTask(req.task,[file],req.options), name=PD.outputName(req.task,[file]);
      ts.out={blob:r.blob,name}; ts.pdone=PD.done(spec.id,{deleted:sel.length,pageCount:ts.pn}); run.state='done'; run.output=name;
      notify({title:`${t.n} finished`,body:`${name} · ${ts.pdone.detail}`,tool:spec.id,away:!here(spec)});
    }catch(e){ ts.perr=e&&e.message||'The PDF task could not be completed. Check the file and settings, then try again.'; run.state='failed'; run.error=ts.perr;
      notify({title:`${t.n} couldn’t finish`,body:ts.perr,tool:spec.id,bad:true,away:!here(spec)}); }
    finally{ run.finished=new Date().toISOString(); ts.pbusy=false; st.running=null; $('#actbadge').hidden=true; }
    redrawPages(spec);
  }
  async function pagesSave(spec){
    const ts=tstate(spec), o=ts.out; if(!o) return;
    try{ const r=await resultSave(o.blob,o.name); if(r.state==='cancelled') return;
      if(r.state==='saved'){ ts.saved=true; redrawPages(spec); toast(`Saved ${r.name}.`); say(`Saved ${r.name}. Your original PDF remains unchanged.`,'ok'); }
      else say('Download started. Your original PDF remains unchanged.','ok');
    }catch(e){ say(e.message,'bad'); }
  }
  BESPOKE['pdf-pages']=(spec,v,t)=>{
    const ts=tstate(spec), del=delTool(spec), file=filesOf(ts)[0], N=ts.pn;
    if(!ts.thumbs){ pagesClear(ts); }
    ts.mode=ts.mode||(spec.id==='pdf_delete_blank_pages'?'blank':'number'); ts.level=ts.level||'near_white';
    const run=fn=>paidOr(t,t.n,fn);
    v.onclick=e=>{ const q=s=>e.target.closest(s), g=q('[data-pg]'), d=q('[data-pd]'), m=q('[data-pm]'), pm=q('[data-pgm]'), pb=q('[data-pgb]');
      if(g){ if(g.getAttribute('aria-disabled')==='true') return; const k=g.dataset.pg;
        if(k==='again'){ pagesClear(ts); redrawPages(spec); return; }
        if(k==='rev'){ ts.order.reverse(); ts.at=0; } if(k==='reset'){ ts.order.sort((a,b)=>a-b); ts.at=0; }
        if(k==='prev') ts.at=Math.max(0,ts.at-1); if(k==='next') ts.at=Math.min(Math.ceil(N/24)-1,ts.at+1);
        if(['rev','reset','prev','next'].includes(k)) pagesWindow(spec); return; }
      if(pm){ ts.mode=pm.dataset.pgm==='Blank pages'?'blank':'number'; ts.del=new Set(); blankCore().mode=ts.mode; if(ts.mode==='blank') pagesBlank(spec); else redrawPages(spec); return; }
      if(pb){ const n=+pb.dataset.pgb, c=blankCore(); if(c.ticked.has(n)) c.ticked.delete(n); else c.ticked.add(n); redrawPages(spec); return; }
      if(d){ const n=+d.dataset.pd; if(ts.del.has(n)) ts.del.delete(n); else ts.del.add(n); redrawPages(spec); return; }
      if(m&&m.getAttribute('aria-disabled')!=='true') pmove(+m.dataset.pm,+m.dataset.d); };
    const pmove=(i,dd)=>{ const j=i+dd; if(j<0||j>=N) return; [ts.order[i],ts.order[j]]=[ts.order[j],ts.order[i]]; ts.at=Math.floor(j/24); pagesWindow(spec); const c=$(`[data-pgi="${j}"]`,v); if(c) c.focus(); };
    v.onchange=e=>{ if(e.target.matches('[data-pglevel]')){ ts.level=e.target.value; pagesBlank(spec); } };
    v.onkeydown=e=>{ const c=e.target.closest&&e.target.closest('[data-pgi]'); if(c&&e.altKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')){ e.preventDefault(); pmove(+c.dataset.pgi,e.key==='ArrowUp'?-1:1); } };
    v.ondragstart=e=>{ const c=e.target.closest('[data-pgi]'); if(c){ ts.drag=+c.dataset.pgi; e.dataTransfer.effectAllowed='move'; } };
    v.ondragover=e=>{ if(e.target.closest('[data-pgi]')) e.preventDefault(); };
    v.ondrop=e=>{ const c=e.target.closest('[data-pgi]'); if(!c||ts.drag==null) return; e.preventDefault(); const to=+c.dataset.pgi, [p]=ts.order.splice(ts.drag,1); ts.order.splice(to,0,p); ts.drag=null; ts.at=Math.floor(to/24); pagesWindow(spec); };
    const outName=()=>PD.outputName(del?'delete-pages':'reorder-pages',[file]);
    if(!file){
      v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}<div class="drop" data-drop><span class="di">${ico('pdf')}</span><div><b>Drop a PDF here</b><span>${esc(spec.input.hint||'')}</span></div><button class="btn" data-pg="choose">${ico('plus')}Choose files…</button></div></div>`;
      hydrate(v); ownBar(ts.pdfMsg?esc(ts.pdfMsg):'Select one PDF to load page thumbnails.',[{l:spec.action,p:1,dis:1}],ts.pdfMsg?'bad':''); return; }
    const head=`<div class="pcx-fhead"><span class="ftype pdf">PDF</span><b>${esc(file.name)}</b><span class="faint">${N?PD.plural(N,'page'):''}</span><a class="link" data-pg="change">Change</a>${!del&&N?'<a class="link" data-pg="rev" style="margin-left:auto">Reverse order</a><a class="link" data-pg="reset">Reset</a>':''}</div>`;
    if(ts.ploading||ts.loadErr&&!N){
      v.innerHTML=`<div class="tool" style="max-width:980px">${lockLine(t)}${head}<p class="pcx-line" ${ts.loadErr?'role="alert" style="color:var(--bad)"':'role="status"'}>${esc(ts.loadErr||'Loading page count and preview…')}</p></div>`;
      hydrate(v); ownBar(ts.loadErr?esc(ts.loadErr):'Rendering page previews locally…',[{l:spec.action,p:1,dis:1}],ts.loadErr?'bad':''); return; }
    if(ts.pdone){ const o=ts.out;
      v.innerHTML=`<div class="tool"><div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${esc(ts.pdone.headline)}</b><div class="m">${esc(ts.pdone.detail)}</div></div><a class="link" data-pg="again" style="margin-left:auto">${del?'Delete pages from another PDF':'Reorder another PDF'}</a></div><div class="rbody"><div style="display:flex;gap:14px;align-items:center"><span class="ftype pdf" style="width:44px;height:56px;font-size:10px">PDF</span><div class="muted" style="font-size:13.5px"><b>${esc(o.name)}</b> · ${PD.size(o.blob.size)} · 1 original unchanged${ts.saved?' · <a class="link acc" data-tact="reveal">Show in Finder</a>':''}</div></div></div><div class="rfoot">${ico('mac')}Made on this Mac · nothing uploaded · your original is unchanged</div></div></div>`;
      hydrate(v); ownBar(`${ico('check')}${del?'Pages deleted':'Pages reordered'}`,[{l:'Download PDF',p:1,ic:'download',fn:()=>pagesSave(spec)}],'ok'); return; }
    const c=blankCore(); if(del){ c.mode=ts.mode; if(ts.mode==='blank'&&(c._file!==file||c.blank!==ts.level)){ pagesBlank(spec); return; } }
    const sel=pagesSelected(spec,ts), marked=sel.length;
    const modeSeg=del?`<div class="seg" role="group" aria-label="Delete" style="margin-bottom:12px">${['By number','Blank pages'].map(m=>`<button aria-pressed="${(m==='Blank pages')===(ts.mode==='blank')}" data-pgm="${m}">${m}</button>`).join('')}</div>`:'';
    let body='';
    if(del&&ts.mode==='blank'){ const found=c.found||[];
      body=`<div class="card"><div class="fields"><div class="fld"><label for="pc-blank">Counts as blank</label><div class="input sel"><select id="pc-blank" data-pglevel>${LEVELS.map(([k,l])=>`<option value="${k}" ${k===ts.level?'selected':''}>${l}</option>`).join('')}</select></div></div></div>
        ${c.loading?'<p class="pcx-line" role="status">Looking for blank pages…</p>':c.error?`<p class="pcx-line" role="alert" style="color:var(--bad)">${esc(c.error)}</p>`:!c.found?'<p class="pcx-line">Choose a PDF to look for blank pages.</p>':found.length?`<p class="pcx-line">${found.length} blank page${found.length>1?'s':''} found. Untick a page to keep it.</p><div class="pcx-chips">${found.map(n=>`<div class="checkrow" role="checkbox" aria-checked="${c.ticked.has(n)}" data-pgb="${n}" tabindex="0"><span class="ck">${ico('check')}</span><span class="t">Page ${n}</span></div>`).join('')}</div>`:'<p class="pcx-line">No blank pages found. Nothing will be deleted.</p>'}</div>`;
    } else {
      const from=ts.at*24, view=ts.order.slice(from,from+24);
      body=`${N>24?`<div class="pcx-grow"><span class="faint">Showing ${from+1}–${Math.min(from+24,N)} of ${N} pages</span><a class="link" data-pg="prev" ${ts.at?'':'aria-disabled="true"'}>Previous pages</a><a class="link" data-pg="next" ${from+24<N?'':'aria-disabled="true"'}>Next pages</a></div>`:`<p class="faint pcx-cap">Showing 1–${N} of ${N} pages</p>`}
      <div class="pcx-grid" role="list" aria-label="PDF page thumbnails">${view.map((n,j)=>{ const i=from+j, th=ts.thumbs.get(n), x=del&&ts.del.has(n);
        return `<div class="pcx-card${x?' x':''}" role="listitem" data-page="${n}" ${del?'':`draggable="true" tabindex="0" data-pgi="${i}" aria-label="Page ${n}, position ${i+1} of ${N}. Use Alt plus arrow keys to reorder."`}><div class="pg" style="display:grid;place-items:center;padding:6px">${th?`<img src="${th.data_uri}" alt="Preview of page ${n}" style="max-width:100%;max-height:100%;object-fit:contain">`:`<span class="faint">${ts.tl?'Loading preview…':'Preview unavailable'}</span>`}</div><div class="pcx-cl"${th?` title="${Math.round(th.width_points)} × ${Math.round(th.height_points)} pt"`:''}>Page ${n}</div>${del?`<a class="link ${x?'':'red'}" data-pd="${n}" role="button" aria-pressed="${x}">${x?'Keep this page':'Delete this page'}</a>`:`<span class="pcx-mv"><a class="link" data-pm="${i}" data-d="-1" ${i?'':'aria-disabled="true"'} aria-label="Move page earlier: page ${n}">←</a><a class="link" data-pm="${i}" data-d="1" ${i<N-1?'':'aria-disabled="true"'} aria-label="Move page later: page ${n}">→</a></span>`}</div>`; }).join('')}</div>
      ${ts.tl?'<p class="faint pcx-cap" role="status">Rendering page previews locally…</p>':''}${ts.loadErr?`<p class="pcx-line" role="alert" style="color:var(--bad)">${esc(ts.loadErr)}</p>`:''}
      <p class="faint pcx-cap">${del?`${marked} page${marked===1?'':'s'} selected for removal · ${N-marked} will remain${marked>=N?' · keep at least one page':''}`:'Use the arrows, Alt + ↑ / Alt + ↓, or drag pages to change order.'}</p>`;
    }
    v.innerHTML=`<div class="tool" style="max-width:980px">${lockLine(t)}${head}${modeSeg}${del?'<div class="pcx-note warn">Deleting pages creates a new PDF. It is not secure redaction; removed information may still exist in other copies or files.</div>':''}${body}${wyg(outName(),del?'A copy without the pages you picked':'The pages in the order above')}</div>`;
    hydrate(v);
    const label=ts.pbusy?(del?'Deleting pages…':'Reordering…'):del&&ts.mode==='blank'?SL.deleteRunLabel(marked):spec.id==='pdf_reverse_pages'?'Create reordered PDF':spec.action;
    const status=ts.pbusy?`<span class="spin"></span>${label}`:ts.perr?esc(ts.perr):ts.pdfMsg?esc(ts.pdfMsg):del?`${marked} page${marked===1?'':'s'} selected`:'1 PDF ready. Originals remain unchanged.';
    ownBar(status,[{l:label,p:1,dis:ts.pbusy||!N||(del&&(marked===0||marked>=N)),fn:run(()=>pagesRun(spec))}],ts.perr||ts.pdfMsg?'bad':'');
  };
}
