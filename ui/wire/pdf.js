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

  // Restrict permissions is 1.0.190's Protect opened on Restrict only (preset protectMode 'restrict'): its
  // Protection choice switches the mode with Protect's fields. The prototype's own fields had no password to open, so
  // "Password to open" and "Both" could never run.
  const RESTRICT=SPECS.pdf_restrict_permissions;
  if(RESTRICT&&SPECS.pdf_protect){
    RESTRICT.fields=SPECS.pdf_protect.fields.map(f=>f.id==='mode'?{...f,default:'Restrict only'}:f.id==='allowPrint'?{...f,default:false}:f); RESTRICT.openOn='Restrict only';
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
  // A password too long for a PDF is said under its box while it is typed, and the run waits (1.0.190 said it under the
  // Protect and Unlock boxes and kept the button off). It is a mistake to fix: a status inside the field, no Report bug.
  // The boxes to fix are marked for a screen reader (1.0.190 aria-invalid): Protect's password when it is too long and its
  // confirmation while the pair is not right; Unlock's password when it is too long or was refused.
  function secretsCheck(spec,ts){
    let stop=''; const protect=coreTask(spec.id)==='protect', bad=protect?PD.protectInvalid(ts.values):[];
    SECRET.forEach(k=>{ const i=document.getElementById('f-'+k), fld=i&&i.closest('.fld'); if(!fld) return;
      if(protect?bad.includes(k):!!PD.passwordTooLong(i.value)) i.setAttribute('aria-invalid','true'); else if(protect||!ts.unlockWrong) i.removeAttribute('aria-invalid');
      const long=/confirm/i.test(k)?'':PD.passwordTooLong(i.value), line=$('.pdf-plen',fld);
      if(long&&!line) fld.insertAdjacentHTML('beforeend',`<div class="help pdf-plen" style="color:var(--bad)" role="status">${esc(long)}</div>`);
      else if(long) line.textContent=long; else if(line) line.remove();
      if(long&&i.getClientRects().length) stop=stop||long; });
    return stop;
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
  // New numbers arrived while someone may be typing: the options are drawn again with the cursor where it was.
  const sameFields=spec=>{ const i=document.activeElement, id=i&&i.closest&&i.closest('#tfields')?i.id:'', at=id&&i.selectionStart; redrawFields(spec); const n=id&&$('#'+id); if(n){ n.focus(); if(at!=null) n.setSelectionRange(at,at); } };
  // Page counts (1.0.190 loadFacts) for the previews that draw pages; one inspection per file, kept by the slice.
  function afterSelect(spec){
    const ts=tstate(spec), k=sliceKey(spec.id), files=filesOf(ts);
    if(!canRun(BYID[spec.id])) return;
    if(spec.id==='pdf_unlock'&&files.length) unlockCheck(spec);
    if(spec.id==='pdf_metadata_strip') detailsRead(spec,files[0]);
    // Choosing pages from a list needs the count too: "Last page", "Even pages" and the page boxes.
    const picks=(spec.fields||[]).some(f=>f.id==='pages'||f.id==='every'); ts.countBad=false;
    if((k&&COUNTS.has(k)||picks||spec.id==='pdf_merge')&&files.length){ const bad=()=>{ ts.countBad=ts.files.some(r=>r.file===files[0]); };
      SL.loadPageCounts(files,apiFetch,apiUrl).then(()=>{
      files.forEach(f=>{ const r=ts.files.find(x=>x.file===f), n=(SL.batesRanges([f],{start:1})||[])[0]; if(r&&n) r.meta=`${n.pages} page${n.pages===1?'':'s'} · ${PD.size(f.size)}`; else if(r) bad(); }); },bad).then(()=>{
      if(!here(spec)||ts.busy||ts.done) return; redrawInput(spec);
      if(picks&&(pageWay(ts.values)==='pick'||$('#f-every')))sameFields(spec) }); }
  }
  // Remove details: what this PDF really holds, read as soon as it is chosen. ts.details is null when it can't be read.
  async function detailsRead(spec,file){
    const ts=tstate(spec); ts.detailsOf=file; ts.details=undefined; if(!file) return; let got=null;
    try{ got=PD.hiddenDetails((await SL.run('metadata-view',[file],apiFetch,apiUrl)).report); }catch(_){ /* the run says what is wrong with the file */ }
    if(ts.detailsOf!==file) return; ts.details=got; if(here(spec)&&!ts.busy) bar(spec);
  }
  const detailsHTML=ts=>ts.details.length?`<div class="pcx-sec pd-info"><span class="lbl">${ts.done?'Removed from the new PDF':'Stored in this PDF'}</span><div class="kv">${ts.details.map(([l,v])=>`<div class="row"><span>${esc(l)}</span><b>${ts.done?`<del>${esc(v)}</del>`:esc(v)}</b></div>`).join('')}</div></div>`
    :'<div class="pcx-sec pd-info"><b>Nothing hidden in this PDF</b><p class="faint">No title, author, dates or app names are stored in it.</p></div>';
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
    // The link to another PDF tool ("No tables found…") takes the same file along.
    if((el=q('#dk .dk-h a[data-tool]'))&&isPdf(SPECS[el.dataset.tool])){ e.preventDefault(); e.stopImmediatePropagation(); const files=filesOf(tstate(spec)); openTool(el.dataset.tool); if(files.length&&canRun(st.tool)) accept(st.spec,files); return; }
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
  const groups=spec=>spec.fields.filter(f=>/^g\d+name$/.test(f.id)).map(f=>f.id.slice(0,-4));
  const extraFor=(spec,ts)=>{ if(coreTask(spec.id)!=='split') return {};
    if(ts.values.parity===SPLIT_EVERY) return {groups:splitEvery(ts)};
    return {groups:groups(spec).map(g=>({name:ts.values[g+'name'],pageRanges:ts.values[g+'pages']}))}; };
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
  // A run's requests, with what the local API last answered: 0 nothing asked yet, -1 the request itself failed.
  const answers=send=>{ const got={status:0}; return {got,fetch:async(u,i)=>{ got.status=-1; const r=await send(u,i); got.status=r.status; return r; }}; };
  // What the options ask for: {bad} says why it can't run yet.
  function ask(spec,ts,files){
    const id=spec.id, k=sliceKey(id); if(!k) return {req:PD.coreRequest(id,ts.values,extraFor(spec,ts))};
    const o=SL.state(k); Object.assign(o,PD.sliceOptions(id,ts.values));
    if(k==='watermark') o.imageFile=ts.wmImage||null;
    if(k==='flatten') Object.assign(o,{acknowledge:!!ts.flattenAck,signed:!!ts.flattenAck});
    return {bad:SL.validate(k,files)};
  }
  // How many pages Stamp the date writes the date on; 0 when the date was taken out. Pressed before the file's count came back, it asks.
  async function stampedPages(ts,file){
    const v={...ts.values}; if(!Object.keys(v).some(k=>/^[hf](Left|Centre|Right)$/.test(k)&&String(v[k]).includes('{date}'))) return 0;
    const n=pageCount(ts)||await pageOne(file).then(x=>x.page_count,()=>0);
    return v.range==='All pages'?n:v.range==='Custom…'?[...pageList(v.pages)].filter(p=>p<=n).length:Math.max(0,n-1);
  }
  // …and the new file with what the done card says about it.
  async function make(spec,ts,files,req,send){
    const id=spec.id, k=sliceKey(id); let r, name;
    if(k){ const stamped=id==='pdf_date_stamp'?stampedPages(ts,files[0]):0; r=await SL.run(k,files,send,apiUrl); const n=await stamped; return {r,out:{blob:r.blob,name:r.name},done:()=>PD.done(id,{files,blob:r.blob,stamped:n,line:SL.doneLine(k,r,{...SL.state(k)})})}; }
    r=await CL.runTask(req.task,files,req.options,send); name=PD.outputName(req.task,files,req.options);
    // A locked copy can't be read back, so its result shows the original's first page under a lock.
    const lock=req.task==='protect'?PD.lockSays(req.options.mode,req.options.permissions):null;
    return {r,out:{blob:r.blob,name,from:req.task==='images'||lock?files[0]:null,lock,parts:req.task==='merge'?files:null},done:()=>PD.done(id,{files,blob:r.blob,task:req.task,options:req.options,result:r,protectMode:req.options.mode})};
  }

  /* ── The new pages before anything is saved ──
     Where the result is pages, they are made while the options change and shown in the originals' place (ui/look/desk.js),
     so the button only has to save them. Tools that only read a file read it as soon as it is chosen. Nothing is kept:
     the next change replaces it. A big file waits for the button. */
  const LOOK=new Set(['pdf_rotate_pages','pdf_watermark','pdf_page_numbers','pdf_resize_pages','pdf_grayscale','pdf_flatten','pdf_n_up','pdf_booklet','pdf_crop_margins','pdf_interleave','pdf_header_footer',
    'pdf_date_stamp','pdf_bates','pdf_from_documents','pdf_from_images','pdf_compress','pdf_merge','pdf_odd_even_pages','pdf_even_pages']);
  const READ=new Set(['pdf_text_extract','pdf_table_extractor','pdf_metadata_view','pdf_inspect','pdf_compare']);
  const LOOK_MAX=25*1024*1024, LOOK_AFTER=400;
  const lookSig=(spec,ts)=>JSON.stringify([ts.values,filesOf(ts).map(f=>[f.name,f.size,f.lastModified]),ts.wmImage&&[ts.wmImage.name,ts.wmImage.size],!!ts.flattenAck]);
  function lookSync(spec){
    const ts=tstate(spec), id=spec.id; if(ts.look&&ts.look.stop){ if(ts.look.sig===lookSig(spec,ts)) return; ts.look=null; } if(!(LOOK.has(id)||READ.has(id))||ts.busy||ts.done||ts.reading) return;
    const files=filesOf(ts), ready=canRun(BYID[id])&&files.length>=((spec.input||{}).min||1)&&files.reduce((n,f)=>n+f.size,0)<=LOOK_MAX||id==='pdf_from_documents'&&!files.length&&!!String(ts.values.text||'').trim()&&canRun(BYID[id]);
    if(!ready){ if(ts.look||ts.lookSig){ lookStop(ts); ts.look=null; } return; }
    const sig=lookSig(spec,ts); if(sig===ts.lookSig) return;
    lookStop(ts); ts.lookSig=sig; if(ts.look) ts.look.busy=true;
    if(ts.result||ts.error){ ts.result=ts.error=null; paintResult(spec); } // the old answer was for the old options
    ts.lookT=setTimeout(()=>{ if(!here(spec)){ ts.lookSig=''; return; } READ.has(id)?pdfRun(spec,true):look(spec,sig); },ts.look?LOOK_AFTER:60);
  }
  function lookStop(ts){ clearTimeout(ts.lookT); ts.lookSig=''; if(ts.lookW){ ts.lookW.stop(); ts.lookW.end(); ts.lookW=null; } }
  async function look(spec,sig){
    const ts=tstate(spec), files=filesOf(ts), {bad,req}=ask(spec,ts,files), was=ts.look, now=ts.look={sig,busy:true,pages:was&&was.pages,note:was&&was.note,before:was&&was.before};
    if(bad){ Object.assign(now,{busy:false,bad}); deskNow(); return; }
    const w=ts.lookW=engineWork('',()=>{}); deskNow();
    const send=(u,i)=>w.fetch(u,i), again=async()=>{ try{ return await make(spec,ts,files,req,send); }catch(e){ if(w.stopping||e&&e.code) throw e; return make(spec,ts,files,req,send); } }; // asked twice: WebKit can send a just-picked file empty
    try{
      const m=await again(); if(ts.look!==now) return; const d=m.done(), out=m.out;
      const same=spec.id==='pdf_compress'&&PD.noSmaller(ts.values.preset,files[0].size,out.blob.size);
      if(same){ if(ts.lookSig===sig){ ts.look={sig,stop:true,...same}; if(here(spec)){ deskNow(); bar(spec); } } return; }
      now.pages=out.pages=await outPages(out);
      if(ts.look!==now||ts.lookSig!==sig) return;
      Object.assign(now,{busy:false,out,done:d,note:[d.detail.replace(/\.$/,''),!d.detail.includes('→')&&PD.size(out.blob.size)].filter(Boolean).join(' · ')});
    }catch(e){ if(w.stopping||ts.look!==now||ts.lookSig!==sig) return; Object.assign(now,{busy:false,bad:e&&e.message||'The new pages could not be shown.'}); }
    finally{ w.end(); if(ts.lookW===w) ts.lookW=null; }
    if(here(spec)){ deskNow(); bar(spec); }
  }
  // The first pages of what was made: its own, or the first page of each PDF in a ZIP.
  async function outPages(out){
    const pdfs=out.from?[out.from]:/\.pdf$/i.test(out.name||'')?[new File([out.blob],out.name,{type:'application/pdf'})]:await PD.zipPdfs(out.blob,50); if(!pdfs.length) return null;
    const one=await pageOne(pdfs[0]);
    if(pdfs.length>1) return {total:pdfs.length,each:true,list:[one,...await Promise.all(pdfs.slice(1,8).map(pageOne))].map((x,i)=>({...x.pages[0],name:pdfs[i].name}))};
    const n=out.lock?1:Math.min(one.page_count,8), list=(n>1?await CL.thumbnails(pdfs[0],Array.from({length:n},(_,i)=>i+1),sharp):one).pages;
    if(out.parts){ await SL.loadPageCounts(out.parts,apiFetch,apiUrl).catch(()=>{}); const from=SL.batesRanges(out.parts,{start:1})||[]; list.forEach(p=>{ p.of=(from.find(r=>p.page_number>=r.first&&p.page_number<=r.last)||{}).name; }); }
    return {total:one.page_count,list};
  }
  // The pages shown are the file: the button saves that one. Changing your mind in the save window changes nothing.
  async function lookSave(spec){
    const ts=tstate(spec), l=ts.look;
    try{ const r=await resultSave(l.out.blob,l.out.name); if(r.state==='cancelled') return;
      const at=new Date().toISOString(); RUNS.unshift({id:crypto.randomUUID(),tool:spec.id,title:BYID[spec.id].n,state:'done',started:at,finished:at,output:l.out.name,error:''}); RUNS.splice(50);
      Object.assign(ts,{out:l.out,done:true,saved:r.state==='saved',took:0,pdfMsg:'',stopNote:''}); ts.result=resultFor(spec,ts,l.done);
      if(here(spec)){ paintResult(spec); bar(spec); hydrate($('#v-tool')); resultInView(); }
      if(r.state==='saved'){ toast(`Saved ${r.name}.`); say(`Saved ${r.name}. Your originals are unchanged.`,'ok'); } else say('Download started. Your originals are unchanged.','ok');
    }catch(e){ say(e.message,'bad'); }
  }
  document.addEventListener('click',e=>{ const b=e.target.closest&&e.target.closest('#dk [data-dk]'), ts=b&&st.spec&&tstate(st.spec); if(ts&&ts.look){ ts.look.before=b.dataset.dk==='before'; deskNow(); } });

  async function pdfRun(spec,auto){
    const ts=tstate(spec), t=BYID[spec.id], id=spec.id, k=sliceKey(id);
    if($('#b-act').disabled||ts.busy) return;
    if(!isFree(t)&&!gate(t.n,toolIcon(t),()=>{ openTool(t.id,true); runAction(); })) return;
    const files=filesOf(ts);
    if(coreTask(id)==='protect'){ const p=PD.protectProblem(ts.values); if(p){ ts.pdfMsg=p; bar(spec); return; } }
    if(id==='pdf_unlock'&&ts.pcState==='locked'&&!String(ts.values.password||'')){ ts.pdfMsg='Enter the known PDF password.'; bar(spec); const i=$('#f-password'); if(i) i.focus(); return; }
    if(!auto&&ts.look&&ts.look.out&&ts.look.sig===lookSig(spec,ts)) return lookSave(spec);
    const {bad,req}=ask(spec,ts,files), seen=ts.look&&ts.look.note, asked=lookSig(spec,ts); if(bad){ ts.pdfMsg=bad; bar(spec); return; }
    if(LOOK.has(id)){ lookStop(ts); ts.look=null; ts.lookSig=lookSig(spec,ts); }
    ts.busy=true; ts.error=null; ts.bug=false; ts.pdfMsg=''; ts.stopNote=''; ts.unlockWrong=false; ts.out=null; ts.saved=false;
    const {w:w0,run,end}=startWork(spec,ts,()=>bar(spec)), t0=performance.now(); bar(spec);
    // What the local API last answered, so a failure of the app can be told from a file or choice it refused.
    const {got,fetch}=answers(w0.fetch), w={get stopped(){ return w0.stopped; },fetch};
    let out=null, done=null, stop=null;
    try{
      if(READ.has(id)&&k){
        const r=await SL.run(k,files,w.fetch,apiUrl);
        if(r.kind==='json'){ ts.report=r.report; out={copy:SL.reportText(r.report)}; done={headline:'PDF inspected',detail:SL.reportStatus(r.report)}; }
        else if(r.kind==='compare'){
          const pdf=await SL.send(SL.buildCompareReportRequest(files),w.fetch,apiUrl);
          ts.report=r.report; out={blob:pdf.blob,name:pdf.name,copy:SL.comparisonText(r.report,files)};
          done={headline:'PDFs compared',detail:compareSays(r.report)};
        }
      } else if(req&&req.task==='text'){
        const r=await CL.extractText(files[0],req.options,w.fetch), name=PD.outputName('text',files,req.options);
        const missing=r.missingTextPages.length?` · no text to copy on page${r.missingTextPages.length===1?'':'s'} ${r.missingTextPages.join(', ')}`:'';
        out={blob:r.blob,name,copy:r.text,preview:r.text.slice(0,20000)+(r.text.length>20000?'\n\n[Preview shortened. Download the full extracted text.]':''),line:`${r.characterCount.toLocaleString()} characters${missing}`};
        done=PD.done(id,{files,result:r,text:r.text});
      } else if(req&&req.task==='tables'){
        const r=await CL.tablePreview(files[0],w.fetch); ts.tables=r; ts.tableSel=0;
        if(!r.tables.length) stop={bad:'No tables found in this PDF.',more:'Only tables with lines around every cell can be read, and not scanned pages.',tool:'pdf_text_extract'};
        out={tables:true}; done=PD.done(id,{tables:r.tables.length});
      } else {
        const m=await make(spec,ts,files,req,w.fetch); out=m.out; done=m.done(); if(id==='pdf_compress') stop=PD.noSmaller(ts.values.preset,files[0].size,out.blob.size);
      }
      run.state='done';
      if(stop) ts.look={sig:lookSig(spec,ts),stop:true,...stop}; else{ ts.out=out; ts.done=true; run.output=out.name||''; }
      clearSecrets();
    }catch(e){ if(!w.stopped){
      const m=e&&e.message||'The PDF task could not be completed. Check the file and settings, then try again.';
      run.state='failed'; run.error=m;
      if(id==='pdf_unlock'&&m.startsWith('Incorrect password.')) ts.unlockWrong=true;
      else{ ts.error=m; ts.errorCode=e&&e.code||''; ts.bug=PD.failureReports(coreTask(id)||k,m,got.status); }
      if(k==='compare'&&['no_text','diff_budget'].includes(e&&e.code)){ ts.error=run.error=m.replace('Use the Visual tab instead.','The pages are side by side below.'); ts.tab='Visual'; if(here(spec)) $$('[data-ttab]').forEach(b=>b.setAttribute('aria-selected',b.dataset.ttab==='Visual')); }
      if(k==='flatten'&&e&&e.code==='signature_ack_required') ts.needAck=true;
    } }
    const from=end(); ts.took=((performance.now()-t0)/1000).toFixed(1); ts.busy=false;
    // A file read by itself whose options changed before the answer came: that answer is for the old options, so it
    // is not shown or offered to save. lookSync (from bar, below) reads the file again as the options now stand.
    if(auto&&!w.stopped&&asked!==lookSig(spec,ts)){ ts.done=false; ts.out=null; ts.error=null; ts.bug=false; ts.lookSig=''; if(stop){ stop=null; ts.look=null; } }
    ts.result=ts.done?resultFor(spec,ts,done):null;
    if(here(spec)){ paintResult(spec); bar(spec); hydrate($('#v-tool')); if(from) wkSettle($('#v-tool').firstElementChild,from); if(ts.done) resultInView(); if(stop) deskNow();
       if(ts.unlockWrong){ const i=$('#f-password'); if(i){ i.setAttribute('aria-invalid','true'); i.select(); i.focus(); } } }
    if(w.stopped) return;
    if(auto&&here(spec)) return; // it was only read, and the answer is on screen
    if(ts.done&&seen&&here(spec)) return download(spec); // its pages were already seen, so the button said Save
    if(ts.error||ts.unlockWrong){ notify({title:`${t.n} couldn’t finish`,body:ts.error||'Nothing was saved',tool:id,bad:true,away:!here(spec)}); }
    else{ notify({title:`${t.n} finished`,body:stop?stop.bad:[ts.result.title,ts.result.meta].filter(Boolean).join(' · '),tool:id,away:!here(spec)}); }
  }
  // The prototype's result card for a real outcome.
  function resultFor(spec,ts,d){
    const o=ts.out||{}, k=sliceKey(spec.id), head=d?[d.headline,d.detail].filter(Boolean).join(' · '):'';
    if(k==='metadata-view') return {...spec.compute(),copy:true};
    if(k==='compare') return {kind:'diff',title:d.detail.replace(/\.$/,''),lines:compareLines(ts.report),copy:true,download:true};
    if(coreTask(spec.id)==='tables') return tableResult(spec,ts,d);
    if(coreTask(spec.id)==='text') return {kind:'text',title:d.headline,meta:`${d.detail.replace(/\.$/,'')} · ${o.line}`,text:o.preview,copy:true,download:true};
    return {kind:'file',title:o.name,meta:[head.replace(/\.$/,''),PD.size(o.blob.size)].filter(Boolean).join(' · '),copy:false,download:true,reveal:!!ts.saved};
  }
  // A page only one file has is "added" or "removed"; "changed" is for pages in both.
  function compareSays(r){
    const n=s=>r.pages.filter(p=>p.status===s).length, a=n('added'), d=n('removed'), c=r.stats.changed_pages-a-d, x=r.stats;
    return r.equal?'No text changes.':[c&&`${PD.plural(c,'page')} changed`,a&&`${PD.plural(a,'page')} added`,d&&`${PD.plural(d,'page')} removed`,x.lines_added&&`${PD.plural(x.lines_added,'line')} added`,x.lines_removed&&`${PD.plural(x.lines_removed,'line')} removed`].filter(Boolean).join(' · ')+'.';
  }
  function compareLines(report){
    const out=[]; if(!report) return out;
    for(const p of report.pages){ if(p.status==='same') continue;
      out.push([' ',p.status==='added'?`New page ${p.new_page} added`:p.status==='removed'?`Old page ${p.old_page} removed`:p.old_page===p.new_page?`Page ${p.new_page} changed`:`Old page ${p.old_page} → new page ${p.new_page} changed`]);
      let gone=[], added=[]; const flush=()=>{ out.push(...gone,...added); gone=[]; added=[]; }; // each changed passage: the old lines, then the new
      for(const r of p.rows){ if(r.op==='equal'){ flush(); continue; } if(r.op==='delete'||r.op==='change') gone.push(['-',r.left??'']); if(r.op==='insert'||r.op==='change') added.push(['+',r.right??'']); } flush(); }
    return out.slice(0,2000);
  }
  function tableResult(spec,ts,d){
    const r=ts.tables, tb=r.tables[ts.tableSel||0], rows=tb.preview_rows;
    return {kind:'table',title:`${d.headline} · Page ${tb.page_number} · Table ${tb.table_number} · ${tb.row_count} rows · ${tb.column_count} columns`,columns:rows[0]||[],rows:rows.slice(1),
      note:`Showing ${rows.length} of ${tb.row_count} rows · ${tb.column_count} columns · numbers are copied exactly as printed. Check them before you use them.`,copy:true,download:true};
  }
  // Inspect's tabs read the real report (parity-fix-miscfiles keeps the tab logic; its sections were samples).
  const INSPECT_ORDER=['Document information','Pages and structure','Fonts','Attachments','Security','More details saved by the app that made it'];
  const {INFO_LABEL,infoDay}=PD;
  ['pdf_metadata_view','pdf_inspect'].forEach(id=>{ const s=SPECS[id]; if(!s) return;
    const MAP={Document:[0,5],Pages:[1],Fonts:[2],Attachments:[3],Security:[4]};
    s.compute=()=>{ const ts=tstate(s), rep=ts.report; if(!rep) return null;
      const set=v=>v.present&&v.value!==null&&v.value!==''?`${v.value}${v.truncated?' … (shortened)':''}`:'Not set';
      const mm=g=>`${g.count} × ${Math.round(g.width_pt*25.4/72)} × ${Math.round(g.height_pt*25.4/72)} mm${g.rotate?` (rotate ${g.rotate})`:''}`;
      const secs=[
        {h:INSPECT_ORDER[0],items:rep.docinfo.filter(v=>v.label!=='Trapped').map(v=>[INFO_LABEL[v.label]||v.label,infoDay((rep.dates||{})[v.label])||set(v)])},
        {h:INSPECT_ORDER[1],items:[['Pages',String(rep.page_count)],['PDF version',rep.pdf_version],['Page sizes',rep.page_sizes.length?rep.page_sizes.map(mm).join(' · ')+(rep.other_count?` · ${rep.other_count} more`:''):'Not available'],['Form fields',`${rep.forms.fields}${rep.forms.signed?' (signed)':''}`],['Signature fields',String(rep.forms.signature_fields??0)],['Annotations',String(rep.annotations)],['XFA forms',rep.forms.xfa?'Yes':'No'],['Encrypted',rep.encrypted?'Yes':'No']]},
        {h:INSPECT_ORDER[2],items:Array.isArray(rep.fonts)?(rep.fonts.length?rep.fonts.map(f=>[f.name,`${f.subtype} · ${f.embedded?(f.subset?'embedded subset':'embedded'):'not embedded'} · pages ${f.pages}`]):[['','No fonts are used.']]).concat(rep.fonts_truncated?[['','Only the first 500 fonts are listed.']]:[]):[['','Not available']]},
        {h:INSPECT_ORDER[3],items:Array.isArray(rep.attachments)?(rep.attachments.length?rep.attachments.map(a=>[a.name,a.size==null?'size not stated':PD.size(a.size)]):[['','No attached files.']]):[['','Not available']]},
        {h:INSPECT_ORDER[4],items:[['Encrypted',rep.encrypted?'Yes':'No'],...(rep.permissions?[['print','Printing'],['copy','Copying text'],['edit','Editing'],['annotate','Comments & forms']].map(([n,l])=>[l,rep.permissions[n]?'allowed':'not allowed']):[['Restrictions',rep.encrypted?'not readable':'none (not encrypted)']]),['JavaScript present',rep.javascript?'Yes':'No']]},
        {h:INSPECT_ORDER[5],items:rep.xmp.present&&rep.xmp.entries.length?rep.xmp.entries.map(x=>[x.name,`${x.value}${x.truncated?' … (shortened)':''}`]):[['',rep.xmp.present?'They can’t be read.':'None.']]},
      ];
      return {kind:'report',title:'What this PDF says about itself',meta:'',sections:secs.filter((x,i)=>(MAP[ts.tab||'Document']||[0]).includes(i)),note:{Document:'These details go with the file when you share it.',Attachments:'Attached files are listed by name and size only. OfficeKit never opens them.'}[ts.tab||'Document']||'',copy:true};
    };
  });

  /* ── Download, Show in Finder, Copy ── */
  async function download(spec){
    const ts=tstate(spec), o=ts.out; if(!o) return;
    if(coreTask(spec.id)==='tables') return tableExport(spec);
    try{ const r=await resultSave(o.blob,o.name);
      if(r.state==='cancelled') return;
      if(r.state==='saved'){ ts.saved=true; if(ts.result) ts.result.reveal=true; if(here(spec)){ paintResult(spec); bar(spec); } toast(`Saved ${r.name}.`); say(`Saved ${r.name}. Your originals are unchanged.`,'ok'); }
      else say('Download started. Your originals are unchanged.','ok');
    }catch(e){ say(e.message,'bad'); }
  }
  async function tableExport(spec){
    const ts=tstate(spec), file=filesOf(ts)[0], tb=ts.tables&&ts.tables.tables[ts.tableSel||0]; if(!file||!tb) return;
    const fmt=(ts.pcFmt||'CSV').toLowerCase(), name=PD.tableName(file,tb.page_number,tb.table_number,fmt);
    say(`Preparing ${fmt.toUpperCase()} from the selected table locally…`);
    try{ const r=await CL.exportTable(file,tb,fmt), o=await resultSave(r.blob,name);
      if(o.state==='cancelled'){ say(''); return; }
      if(o.state==='saved'){ ts.saved=true; toast(`Saved ${o.name}.`); }
      say(`${name} is ready. Your originals are unchanged.`,'ok');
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
  FENCE.runs.push(spec=>isPdf(spec));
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
  resetTool=function(spec){ if(isPdf(spec)){ const ts=tstate(spec); lookStop(ts); ts.look=null; if(pagesTool(spec)) pagesClear(ts); Object.assign(ts,{out:null,report:null,tables:null,saved:false,pdfMsg:'',unlockWrong:false,pcState:undefined,details:undefined,wmImage:null,flattenAck:false,needAck:false}); clearSecrets(); } return resetTool_pdf.apply(this,arguments); };
  const show_pdf=show;
  show=function(view){ if(view!=='tool') clearSecrets(); return show_pdf.apply(this,arguments); };

  /* ── paint: the real receipt, messages, row order controls and the panels that were samples ── */
  const paint_pdf=paintResult;
  paintResult=function(spec){
    const r=paint_pdf.apply(this,arguments); if(!isPdf(spec)||!here(spec)||spec.custom) return r;
    const ts=tstate(spec), el=$('#tresult'); if(!el) return r;
    const f=$('.rfoot',el); if(f) f.innerHTML=`${ico('mac')}Made on this Mac${+ts.took>=1?` in ${esc(ts.took)} s`:''} · nothing uploaded · your originals are unchanged`;
    if(sliceKey(spec.id)==='metadata-view'){ const x=$('.rhead .ok',el); if(x) x.remove(); } // it was read, nothing was done to it
    if(ts.done&&sliceKey(spec.id)==='compare'){ const d=$('.diff',el), f=filesOf(ts); if(d&&f.length===2) d.insertAdjacentHTML('beforebegin',`<div class="pd-vs"><span class="d" title="${esc(f[0].name)}">− ${esc(f[0].name)}</span><span class="a" title="${esc(f[1].name)}">+ ${esc(f[1].name)}</span></div>`); }
    if(ts.done&&spec.id==='pdf_split'&&/^(Page ranges|Every few pages)$/.test(ts.values.parity)){ const parts=extraFor(spec,ts).groups, b=$('.rbody',el);
      if(b) b.insertAdjacentHTML('beforeend',`<div class="rlist pb-parts">${parts.slice(0,50).map(g=>`<div class="li"><b>${esc(g.name)}</b><span>${/[-,]/.test(g.pageRanges)?'pages':'page'} ${esc(String(g.pageRanges).replace(/\s*,\s*/g,', '))}</span></div>`).join('')}${parts.length>50?`<div class="li"><span>and ${parts.length-50} more</span></div>`:''}</div>`); }
    { const c=$('.rcard',el); if(c) c.classList.add('pdf-read'); } // a document's words, not code
    if(ts.done&&ts.out) resultPages(ts.out,el);
    if(ts.error){ const line=$('.errline span',el);
      // A failure of the app is an alert, which gets Report bug (ui/proto/parity-fix-app.js); a mistake to fix is not.
      { const box=$('.errline',el); if(box) box.setAttribute('role',ts.bug?'alert':'status'); }
      if(line&&ts.errorCode==='grayscale_needs_raster') line.insertAdjacentHTML('beforeend',' <a class="link acc" data-pdf-raster>Rasterize instead</a>');
      if(line&&ts.needAck) line.insertAdjacentHTML('beforeend',' <a class="link acc" data-pdf-ack>I understand the signature will no longer be valid</a>'); }
    return r;
  };
  /* What changed is the pages, so a finished PDF shows its own first pages where the originals were. A file that can't be
     read back (it now has a password) and a ZIP keep the file picture. Pages to images shows the pages it took the pictures of. */
  // A finished result is on screen: never above the window, nor under a long list of options in a narrow one.
  let landing=null; const landed=()=>{ if(landing) landing.disconnect(); landing=null; };
  ['wheel','keydown','pointerdown'].forEach(k=>document.addEventListener(k,landed,{capture:true,passive:true})); // from here on the person decides what is on screen
  function resultInView(){
    desk(); // the pages that were over it go first, or it would move up under the path
    const v=$('#v-tool'), sc=$('#scroll'); if(!$('.rcard',v)||!sc) return;
    const top=n=>{ let y=0; for(;n;n=n.offsetParent) y+=n.offsetTop; return y; }; // where it comes to rest: a new card is still sliding in
    const max=()=>sc.scrollHeight-sc.clientHeight, GAP=12; let moving=false; // cards are 14 apart, so the one above is just gone
    const land=()=>{ const c=landing&&$('.rcard',v); if(!c) return landed(); // the card may have been drawn again
      const y=top(c)-top(sc)-sc.scrollTop, h=sc.clientHeight; moving=moving||y<GAP||y>h*.45||y+c.offsetHeight>h; if(!moving||y===GAP) return;
      const to=sc.scrollTop+y-GAP, short=to-max();
      const gliding=v.getAnimations(); if(short>0&&gliding.length) Promise.allSettled(gliding.map(a=>a.finished)).then(land);
      else if(short>0) c.style.marginBottom=`${(parseFloat(getComputedStyle(c).marginBottom)||0)+short}px`; // room to reach the edge on a short page
      sc.scrollTop=to; };
    // The page glides to its new height and the files above close their progress lines: land again as they settle.
    landed(); landing=new ResizeObserver(()=>requestAnimationFrame(land)); land(); [v,$('#tinput')].forEach(x=>x&&landing.observe(x));
  }
  const lockHTML=o=>{ const p=o.pages&&o.pages.list[0], key=o.lock.title==='Opens without a password'?'':`<span class="pd-key">${ico('lock')}</span>`, row=(l,x)=>x.length?`<div class="row"><span>${l}</span><b>${esc(x.join(', '))}</b></div>`:'';
    return `<div class="pd-lock">${p?`<figure><img src="${esc(p.data_uri)}" alt="Page 1 of your PDF">${key}</figure>`:key}<div><b>${esc(o.lock.title)}</b>${o.lock.blocked.length+o.lock.allowed.length?`<div class="kv">${row('Blocked',o.lock.blocked)}${row('Allowed',o.lock.allowed)}</div>`:'<p>Anyone without it can’t see the pages. OfficeKit can’t recover it, so keep it safe.</p>'}</div></div>`; };
  function resultPages(out,el){
    const b=$('.nl-file',el)&&$('.rbody',el); if(!b||out.pages===null&&!out.lock||!out.blob||!(out.from||/\.(pdf|zip)$/i.test(out.name||''))) return;
    if(out.pages===undefined){ b.style.visibility='hidden';
      out.reading=out.reading||outPages(out).catch(()=>null).then(got=>{ out.pages=got; });
      out.reading.then(()=>{ if(!b.isConnected) return; b.style.visibility=''; resultPages(out,el); }); return; }
    Promise.resolve().then(()=>Promise.allSettled($$('img',b).map(i=>i.decode()))).then(()=>{ if(b.isConnected&&!out.shown){ out.shown=true; resultInView(); } }); // the pictures give the page its height
    if(out.lock){ b.innerHTML=lockHTML(out); return; }
    const {total,list,each}=out.pages, n=list.length;
    b.innerHTML=`<div class="dk-g n${Math.min(n,4)}">${list.map(p=>`<figure><img src="${esc(p.data_uri)}" alt="${p.name?`Page 1 of ${esc(p.name)}`:`New page ${p.page_number}`}"><figcaption title="${esc(p.name||p.of||'')}">${p.name?esc(p.name):`Page ${p.page_number}`}${p.of?`<small>${esc(p.of)}</small>`:''}</figcaption></figure>`).join('')}</div>${total>n?`<p class="faint">The first ${n} of ${total} ${each?'files':'pages'}</p>`:''}`;
  }
  const bar_pdf=bar;
  bar=function(spec){
    bar_pdf.apply(this,arguments);
    if(!isPdf(spec)||!here(spec)||spec.custom) return;
    const ts=tstate(spec), s=$('#status'), act=$('#b-act');
    // Row order controls for batch tools (1.0.190 Move up / Move down), as links.
    if(batch(spec.id)&&!ts.done) $$('#tinput .frow').forEach((row,i)=>{ if(row.dataset.i) return; row.dataset.i=i; row.tabIndex=0;
      const x=$('.x',row); if(x&&ts.files.length>1) x.insertAdjacentHTML('beforebegin',`<span class="pcx-mv"><a class="link" data-pdf-mv="${i}" data-d="-1" ${i?'':'aria-disabled="true"'} aria-label="Move up: ${esc(ts.files[i].name)}">↑</a><a class="link" data-pdf-mv="${i}" data-d="1" ${i<ts.files.length-1?'':'aria-disabled="true"'} aria-label="Move down: ${esc(ts.files[i].name)}">↓</a></span>`); });
    if(spec.id==='pdf_split') splitBoard(spec);
    lookSync(spec);
    if(ts.look&&ts.look.note&&!ts.done&&!ts.work&&!act.disabled&&canRun(BYID[spec.id])){ const l=$('#b-actl'); if(l) l.textContent=ts.look.out&&/\.zip$/i.test(ts.look.out.name)?'Save ZIP':'Save new PDF'; }
    if(spec.id==='pdf_watermark'){ const i=$('#f-image'); if(i){ i.readOnly=true; i.style.cursor='pointer'; } }
    if(ts.done&&!ts.busy){ s.innerHTML=`${ico('check')}<b>Done</b>${+ts.took>=1?` · in ${esc(ts.took)} s`:''}`; if(sliceKey(spec.id)==='metadata-view'){ s.className='status'; s.textContent='Read on this Mac. Nothing was changed.'; $('#b-copy').className='btn'; } }
    // Once a locked or unlocked copy exists its passwords are gone, so nothing is left to fill in.
    if(SECRET_TOOLS.includes(spec.id)){ const c=$('#tfields'), t=$('#v-tool .ttabs'), gone=!!ts.done&&!ts.busy; if(c&&(gone||spec.id!=='pdf_unlock')) c.closest('.card').hidden=gone; if(t) t.hidden=gone; }
    if(spec.id==='pdf_from_documents') ['text','sourceFormat'].forEach(f=>{ const i=$('#f-'+f), x=i&&i.closest('.fld'); if(x) x.hidden=!!ts.files.length; });
    if(ts.reading&&canRun(BYID[spec.id])){ s.className='status'; s.textContent='Reading the chosen files…'; act.disabled=true; }
    if(ts.unlockWrong){ const fld=$('#f-password'); const box=fld&&fld.closest('.fld'); if(box&&!$('.pdf-uerr',box)) box.insertAdjacentHTML('beforeend','<div class="help pdf-uerr" style="color:var(--bad)" role="alert">That password didn’t open this PDF. Check caps lock and try again.</div>'); s.className='status'; s.textContent='Nothing was saved'; }
    if(ts.stopNote&&!ts.busy&&!ts.done){ s.className='status'; s.textContent=ts.stopNote; }
    if(ts.pdfMsg&&!ts.busy){ s.className='status bad'; s.textContent=ts.pdfMsg; }
    if(SECRET_TOOLS.includes(spec.id)&&!ts.done&&!ts.busy){ const long=secretsCheck(spec,ts); if(long){ act.disabled=true; s.className='status'; s.textContent=long; } }
    // Working: nothing moves for a moment, then the card counts and the same button is Cancel.
    if(ts.work){ const w=ts.work, b=stopBtn(w); act.classList.remove('busy'); s.className='status'; s.textContent=w.shown?'Your originals are unchanged.':'';
      act.disabled=!w.shown||b.dis; act.classList.toggle('primary',!w.shown); act.innerHTML=esc(w.shown?b.l:spec.action||'Working');
      workRunDraw(w,spec.id,$('#v-tool').firstElementChild); }
    // The table panel after Find tables: the real tables; the compare panel: the real changed pages and page images.
    const box=$('#pcx');
    if(box&&ts.details&&ts.files.length){ const html=detailsHTML(ts)+(ts.details.length?box._pcx||'':''); box._pcx=html; box.innerHTML=html; hydrate(box);
      if(!ts.details.length&&!ts.done&&!ts.busy){ act.disabled=true; s.className='status'; s.textContent='Nothing to remove.'; } }
    if(ts.look&&ts.look.stop&&!ts.busy){ act.disabled=true; s.className='status'; s.textContent='Your originals are unchanged.'; if(box) box.innerHTML=box._pcx=''; }
    if(box&&ts.done&&coreTask(spec.id)==='tables'&&ts.tables){ const T=ts.tables.tables, sel=ts.tableSel||0, file=filesOf(ts)[0], tb=T[sel], fmt=ts.pcFmt||'CSV';
      const html=`<div class="pcx-sec"><span class="lbl">${T.length} table${T.length===1?'':'s'} found${T.length>1?' · choose one':''}</span>${T.map((x,i)=>`<div class="checkrow" role="radio" aria-checked="${i===sel}" data-pdf-table="${i}" tabindex="0"><span class="ck pcx-radio">${ico('dot')}</span><span class="t">Page ${x.page_number} · Table ${x.table_number} · ${x.row_count} rows · ${x.column_count} columns</span></div>`).join('')}<div class="fld pcx-fmt"><span class="lbl">Export as</span><div class="seg" role="group" aria-label="Export as">${['CSV','XLS','XLSX'].map(f=>`<button aria-pressed="${fmt===f}" data-pcfmt="${f}">${f}</button>`).join('')}</div></div><p class="faint pcx-cap">Saved as ${esc(PD.tableName(file,tb.page_number,tb.table_number,fmt.toLowerCase()))}.</p></div>`;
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

  // Page pictures as sharp as a card on a Retina screen shows them.
  const sharp=(u,i)=>{ i.body.append('max_edge','560'); return window.fetch(u,i); };
  const pageOne=file=>CL.thumbnails(file,[1],sharp);

  /* ── Split: the same board shows which new PDF each page goes into ──
     "Pages I choose" presses pages into the chosen part and writes them as the part's page numbers; the other ways only show. */
  const partName=(ts,g,i)=>String(ts.values[g+'name']||'').trim().replace(/\.pdf$/i,'')||`Part ${i+1}`;
  function splitTags(spec,ts){
    const v=ts.values, m=new Map();
    if(v.parity==='Page ranges') groups(spec).forEach((g,i)=>{ for(const n of pageList(v[g+'pages'])) if(!m.has(n)) m.set(n,{i,name:partName(ts,g,i)}); });
    else if(v.parity===SPLIT_EVERY){ const k=Math.max(1,+v.every||1); for(let n=1;n<=ts.sbN;n++) m.set(n,{i:Math.floor((n-1)/k),name:`Part ${Math.floor((n-1)/k)+1}`}); }
    else{ const odd=v.parity==='Odd pages'; for(let n=odd?1:2;n<=ts.sbN;n+=2) m.set(n,{i:0,name:'In the new PDF'}); }
    return m;
  }
  function splitPress(spec,ts,list,n){
    if(ts.values.parity!=='Page ranges'||ts.busy) return; const g=groups(spec), to=g.includes(ts.sbAt)?ts.sbAt:g[0], mine=pageList(ts.values[to+'pages']), off=mine.has(n);
    for(const x of g){ const set=x===to?mine:pageList(ts.values[x+'pages']), was=set.size; let hit=x===to; list.forEach(p=>{ if(x===to&&!off) set.add(p); else if(set.delete(p)) hit=true; });
      if(hit||set.size!==was){ ts.values[x+'pages']=pageText(set); const i=$(`#f-${x}pages`); if(i){ i.value=ts.values[x+'pages']; i.dispatchEvent(new Event('input',{bubbles:true})); } } }
    ts.pdfMsg=''; bar(spec);
  }
  async function splitRead(spec,ts,file){
    ts.sbFile=file; if(ts.sb) ts.sb.end(); ts.sb=null; ts.sbN=0;
    try{ const r=await pageOne(file); if(ts.sbFile!==file) return; ts.sbN=r.page_count;
      ts.sb=pageBoard({count:r.page_count,mode:'part',label:`Pages of ${file.name}`,read:async l=>(await CL.thumbnails(file,l,sharp)).pages,tag:n=>(ts.sbTags||new Map()).get(n)||null,press:(l,n)=>splitPress(spec,ts,l,n)});
      ts.sb.known(r.pages);
      // It starts cut in two, so there is something to see and change. Pages chosen by hand are never replaced.
      const v=ts.values, g=groups(spec), n=r.page_count, now=()=>g.map(x=>v[x+'pages']||'').join('|');
      if(n>1&&g.length===2&&(now()==='|'||now()===ts.sbAuto)){ const half=Math.ceil(n/2), say=(a,b)=>a===b?`${a}`:`${a}-${b}`; v[g[0]+'pages']=say(1,half); v[g[1]+'pages']=say(half+1,n); ts.sbAuto=now(); if(here(spec)) sameFields(spec); }
      if(here(spec)) bar(spec); }catch(_){ /* the run says what is wrong with the file */ }
  }
  function splitBoard(spec){
    const ts=tstate(spec), file=filesOf(ts)[0], tool=$('#v-tool .tool'), res=$('#tresult'); let box=$('#sb'); if(!tool||!res) return;
    if(!file||ts.done||!canRun(BYID[spec.id])){ if(box) box.remove(); if(!file&&ts.sb){ ts.sb.end(); ts.sb=ts.sbFile=null; } return; }
    if(ts.sbFile!==file){ splitRead(spec,ts,file); } if(!ts.sb){ if(box) box.remove(); return; }
    if(!box){ box=document.createElement('section'); box.id='sb'; box.innerHTML='<p class="pb-line"></p>'; box.append(ts.sb.el,ts.sb.live); PB.now=null; res.before(box); }
    else if(ts.sb.el.parentElement!==box){ box.querySelectorAll('.pb,.pb-live').forEach(n=>n.remove()); box.append(ts.sb.el,ts.sb.live); }
    const g=groups(spec), free=ts.values.parity==='Page ranges', line=$('.pb-line',box); if(!g.includes(ts.sbAt)) ts.sbAt=g[0];
    ts.sbTags=splitTags(spec,ts); const left=ts.sbN-ts.sbTags.size;
    const html=free?`<label for="sb-to">Press pages to put them in</label><span class="input sel"><select id="sb-to">${g.map((x,i)=>`<option value="${x}" ${x===ts.sbAt?'selected':''}>${esc(partName(ts,x,i))}</option>`).join('')}</select></span><span>Hold ⇧ for several in a row.${left&&left<ts.sbN?` ${PD.plural(left,'page')} left out so far.`:''}</span>`:'';
    if(line._h!==html){ line._h=html; line.innerHTML=html; }
    ts.sb.el.classList.toggle('look',!free); ts.sb.draw();
  }
  document.addEventListener('focusin',e=>{ const spec=st.spec, m=/^f-(g\d+)(name|pages)$/.exec(e.target.id||''); if(!m||!spec||spec.id!=='pdf_split') return; const ts=tstate(spec), s=$('#sb-to'); ts.sbAt=m[1]; if(s) s.value=m[1]; });
  document.addEventListener('change',e=>{ if(e.target.id==='sb-to') tstate(st.spec).sbAt=e.target.value; });

  /* ── Delete, reorder and reverse pages, and blank pages: one PDF on the page board (ui/look/board.js) ──
     The page count and pictures come from /api/pdf/page-thumbnails, blank pages from the slice's
     /api/pdf/blank-page-reports. The board owns order, turns and what goes; this owns the file and the run. */
  const LEVELS=[['near_white','Almost white (specks and scan noise allowed)'],['white','Completely white']];
  function pagesClear(ts){ if(ts.board) ts.board.end(); Object.assign(ts,{files:[],pn:0,board:null,ploading:false,loadErr:'',pdone:null,out:null,saved:false,perr:'',pdfMsg:'',stopNote:''}); ts.gen=(ts.gen||0)+1; }
  const delTool=spec=>coreTask(spec.id)==='delete-pages';
  const blankCore=()=>SL.coreState('delete-pages');
  const redrawPages=spec=>{ if(here(spec)) BESPOKE['pdf-pages'](spec,$('#v-tool'),BYID[spec.id]); };
  function pagesAccept(spec,incoming){
    const ts=tstate(spec), res=PD.acceptCore(spec.id,[],incoming);
    if(res.error){ ts.pdfMsg=res.error; redrawPages(spec); return false; }
    pagesClear(ts); ts.files=[rowOf(res.files[0])];
    pagesInit(spec); return true;
  }
  // Page 1's picture gives the count and the shape of the boxes; the board reads the rest as it comes into view.
  async function pagesInit(spec){
    const ts=tstate(spec), file=filesOf(ts)[0], gen=ts.gen, del=delTool(spec); if(!file) return;
    ts.ploading=true; redrawPages(spec);
    try{
      const r=await pageOne(file); if(gen!==ts.gen) return;
      ts.pn=r.page_count; ts.ploading=false; ts.files[0].meta=`${PD.plural(ts.pn,'page')} · ${PD.size(file.size)}`;
      ts.board=pageBoard({count:ts.pn,mode:del?'mark':'arrange',label:`Pages of ${file.name}`,
        read:async list=>{ const x=await CL.thumbnails(file,list,sharp); if(x.page_count!==ts.pn) throw Error(); return x.pages; },
        changed:()=>{ ts.perr=''; ts.stopNote=''; if(here(spec)) pagesTop(spec); }, refuse:m=>say(m)});
      ts.board.known(r.pages); if(spec.id==='pdf_reverse_pages') ts.board.act.reverse();
      redrawPages(spec); if(del&&ts.mode==='blank') pagesBlank(spec);
    }catch(e){ if(gen!==ts.gen) return; ts.ploading=false; ts.loadErr=e.message||'The PDF page preview could not be loaded.'; redrawPages(spec); }
  }
  async function pagesBlank(spec){
    const ts=tstate(spec), file=filesOf(ts)[0], c=blankCore(), b=ts.board; if(!file||!b) return;
    c.mode='blank'; c._file=file; if(c.blank!==ts.level){ c.blank=ts.level; c.foundKey=''; }
    const pending=SL.loadBlankPages(file,apiFetch,apiUrl); pagesTop(spec);
    if(await pending&&ts.board===b&&ts.mode==='blank'){ b.act.set(c.found||[]); pagesTop(spec); }
  }
  const pagesGone=ts=>[...ts.board.state().gone].sort((a,b)=>a-b);
  const pagesSay=(c,N)=>[`${PD.plural(N-c.gone,'page')}`,c.moved&&'new order',c.turned&&`${c.turned} turned`,c.gone&&`${c.gone} taken out`].filter(Boolean).join(' · ');
  async function pagesRun(spec){
    const ts=tstate(spec), t=BYID[spec.id], file=filesOf(ts)[0], del=delTool(spec), b=ts.board; if(!file||!b||ts.work) return;
    const s=b.state(), gone=pagesGone(ts), c=b.changes(), all=Array.from({length:ts.pn},(_,i)=>i+1);
    const req=PD.coreRequest(spec.id,{},del?{pageCount:ts.pn,deleted:gone}:{pageCount:ts.pn,order:all});
    ts.perr=''; const {w,run,end}=startWork(spec,ts,()=>{ pagesBar(spec); workRunDraw(ts.work,spec.id,$('#v-tool').firstElementChild); }); pagesBar(spec);
    // The client checks a whole order; the board's own order, turns and pages taken out go in its place.
    const {got,fetch}=answers(w.fetch);
    const send=del?fetch:(u,i)=>{ const f=i.body, turns=Object.entries(s.turn).filter(([n])=>!s.gone.has(+n)); f.set('page_order',CL.compactPages(b.order())); if(gone.length) f.set('removed',CL.compactPages(gone)); if(turns.length) f.set('rotations',JSON.stringify(Object.fromEntries(turns))); return fetch(u,i); };
    let bug=false;
    try{ const r=await CL.runTask(req.task,[file],req.options,send), name=PD.outputName(req.task,[file]);
      ts.out={blob:r.blob,name}; ts.pdone=del?PD.done(spec.id,{deleted:gone.length,pageCount:ts.pn}):{headline:'New PDF ready',detail:pagesSay(c,ts.pn)}; run.state='done'; run.output=name;
    }catch(e){ if(!w.stopped){ ts.perr=e&&e.message||'The PDF task could not be completed. Check the file and settings, then try again.'; run.state='failed'; run.error=ts.perr; bug=PD.failureReports(req.task,ts.perr,got.status); } }
    const from=end(); redrawPages(spec); if(from&&here(spec)&&ts.pdone) wkSettle($('#v-tool').firstElementChild,from);
    if(w.stopped) return;
    // The bar's line has no room for a link: a failure of the app opens the popup that offers Report bug.
    if(bug&&here(spec)&&window.OfficeKitOpError) window.OfficeKitOpError(ts.perr);
    notify(ts.perr?{title:`${t.n} couldn’t finish`,body:ts.perr,tool:spec.id,bad:true,away:!here(spec)}:{title:`${t.n} finished`,body:`${ts.out.name} · ${ts.pdone.detail}`,tool:spec.id,away:!here(spec)});
  }
  async function pagesSave(spec){
    const ts=tstate(spec), o=ts.out; if(!o) return;
    try{ const r=await resultSave(o.blob,o.name); if(r.state==='cancelled') return;
      if(r.state==='saved'){ ts.saved=true; redrawPages(spec); toast(`Saved ${r.name}.`); say(`Saved ${r.name}. Your originals are unchanged.`,'ok'); }
      else say('Download started. Your originals are unchanged.','ok');
    }catch(e){ say(e.message,'bad'); }
  }
  function pagesBar(spec){
    const ts=tstate(spec), t=BYID[spec.id], del=delTool(spec), b=ts.board, w=ts.work;
    if(w){ ownBar(w.shown?'Your originals are unchanged.':'',[w.shown?stopBtn(w):{l:del?'Delete pages':'Create new PDF',p:1,dis:1}]); return; }
    if(!b){ const m=ts.loadErr||ts.pdfMsg; ownBar(esc(m||(ts.ploading?'Counting the pages…':'Choose a PDF to see its pages.')),[{l:del?'Delete pages':'Create new PDF',p:1,dis:1}],m?'bad':''); return; }
    const c=b.changes(), k=c.gone, bad=ts.perr||ts.pdfMsg, none=del&&k>=ts.pn;
    ownBar(esc(bad||ts.stopNote||(del?none?'Keep at least one page.':k?`${PD.plural(ts.pn-k,'page')} will stay.`:ts.mode==='blank'?'':'Press the pages you don’t want.':c.any?pagesSay(c,ts.pn):'Drag a page to move it.')),
      [{l:del?k?`Delete ${PD.plural(k,'page')}`:'Delete pages':'Create new PDF',p:1,dis:del?!k||none:!c.any,fn:paidOr(t,t.n,()=>pagesRun(spec))}],bad?'bad':'');
  }
  // Over the board: the file on the left, what can be done now on the right. Redrawn alone, so the board keeps its focus.
  const pageKeys=del=>`<details class="pb-keys"><summary>Shortcuts</summary><p>${del?'Hold ⇧ to press several pages in a row. Arrow keys walk from page to page, Space presses one, ⌘Z undoes.':'⇧ or ⌘ click picks several pages. R turns them, ⌫ takes them out, ⌥ with an arrow key moves them, ⌘Z undoes.'}</p></details>`;
  function pagesTop(spec){
    const ts=tstate(spec), del=delTool(spec), b=ts.board, x=$('#v-tool .pb-do'), line=$('#v-tool .pb-line'), c=blankCore(); if(!b||!x) return;
    const a=(k,l,ic='')=>`<a class="link" role="button" tabindex="0" data-pg="${k}">${ic}${l}</a>`, sel=b.selected().length, undo=b.canUndo()?a('undo','Undo'):'';
    x.innerHTML=del?undo+(b.changes().gone?a('reset','Keep every page'):''):sel?`<b>${sel} selected</b>${a('left','Turn left',PB_LEFT)}${a('right','Turn right',PB_RIGHT)}${a('out','Take out',ico('trash'))}${undo}`:undo+a('rev','Reverse the order')+(b.changes().any?a('reset','Start over'):'');
    if(line&&del){ const found=c.found||[]; line.innerHTML=ts.mode!=='blank'?`Words on the pages you keep stay readable. To cover some of them, use <a class="link" data-tool="pii_redaction">${esc(BYID.pii_redaction?callOf(BYID.pii_redaction):'Hide personal details')}</a>.`
      :c.loading?'Looking for blank pages…':c.error?`<span role="alert" style="color:var(--bad)">${esc(c.error)}</span>`:!c.found?'':found.length?`${PD.plural(found.length,'blank page')} found: ${found.slice(0,30).map(n=>`<a class="link" data-pgo="${n}">${n}</a>`).join(', ')}${found.length>30?` and ${found.length-30} more`:''}. Press a page to keep it.`:'No blank pages found.'; }
    pagesBar(spec);
  }
  BESPOKE['pdf-pages']=(spec,v,t)=>{
    const ts=tstate(spec), del=delTool(spec), file=filesOf(ts)[0], N=ts.pn;
    if(ts.gen===undefined) pagesClear(ts);
    ts.mode=ts.mode||(spec.id==='pdf_delete_blank_pages'?'blank':'number'); ts.level=ts.level||'near_white';
    v.onclick=e=>{ const q=s=>e.target.closest(s), g=q('[data-pg]'), pm=q('[data-pgm]'), go=q('[data-pgo]'), b=ts.board;
      if(g){ const k=g.dataset.pg;
        if(k==='again'){ pagesClear(ts); redrawPages(spec); return; } if(k==='back'){ ts.pdone=null; ts.out=null; ts.saved=false; redrawPages(spec); return; }
        if(!b) return; const l=b.selected();
        if(k==='undo') b.act.undo(); else if(k==='rev') b.act.reverse(); else if(k==='reset') b.act.reset(); else if(k==='left') b.act.turn(l,-90); else if(k==='right') b.act.turn(l,90); else if(k==='out') b.act.out(l); return; }
      if(pm&&b){ const m=pm.dataset.pgm; if(m===ts.mode) return; ts.mode=m; b.act.set([]); blankCore().mode=m; redrawPages(spec); if(m==='blank') pagesBlank(spec); return; }
      if(go&&b){ const c=$(`#pb-${go.dataset.pgo}`,v); if(c){ c.scrollIntoView({block:'center',behavior:RM.matches?'auto':'smooth'}); c.focus({preventScroll:true}); } } };
    v.onkeydown=e=>{ if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-pg][role=button]')){ e.preventDefault(); e.target.click(); } };
    v.onchange=e=>{ if(e.target.matches('[data-pglevel]')){ ts.level=e.target.value; pagesBlank(spec); } };
    v.ondragstart=v.ondragover=v.ondrop=null;
    if(!file){
      v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}<div class="drop" data-drop><span class="di">${ico('pdf')}</span><div><b>Drop a PDF here</b><span>${esc(spec.input.hint||'')}</span></div><button class="btn" data-pg="choose">${ico('plus')}Choose files…</button></div></div>`;
      hydrate(v); pagesBar(spec); return; }
    if(ts.pdone){ const o=ts.out, some=ts.board.first(8), rest=N-ts.board.changes().gone-some.length;
      v.innerHTML=`<div class="tool pb-tool"><div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${esc(ts.pdone.headline)}</b><div class="m">${esc(ts.pdone.detail)}</div></div><span class="pb-do"><a class="link" data-pg="back">Back to the pages</a><a class="link" data-pg="again">Another PDF</a></span></div><div class="rbody">
        <div class="dk-g n${Math.min(some.length,4)} pb-strip">${some.map((p,i)=>`<figure><div>${p.pic?`<img src="${p.pic.data_uri}" alt="New page ${i+1}, page ${p.n} before" style="${p.turn?`transform:rotate(${p.turn}deg)${p.turn%180?` scale(${Math.min(p.pic.width_points/p.pic.height_points,p.pic.height_points/p.pic.width_points).toFixed(3)})`:''}`:''}">`:'<span class="pb-w"></span>'}</div><figcaption>${p.n===i+1?`<b>${i+1}</b>`:`<span>${p.n}</span><i>→</i><b>${i+1}</b>`}</figcaption></figure>`).join('')}</div>${rest>0?`<p class="faint">and ${PD.plural(rest,'more page')}</p>`:''}
        <p class="pb-file"><b>${esc(o.name)}</b><span>${PD.size(o.blob.size)}</span>${ts.saved?'<a class="link acc" data-tact="reveal">Show in Finder</a>':''}</p></div><div class="rfoot">${ico('mac')}Made on this Mac · nothing uploaded · your originals are unchanged</div></div></div>`;
      hydrate(v); resultInView(); ownBar(`${ico('check')}${esc(ts.pdone.headline)}`,[{l:'Download PDF',p:1,ic:'download',fn:()=>pagesSave(spec)}],'ok'); return; }
    const head=`<div class="pb-head"><span class="ftype pdf">PDF</span><b title="${esc(file.name)}">${esc(file.name)}</b><span class="faint">${N?PD.plural(N,'page'):''}</span><a class="link" data-pg="change">Change</a><span class="pb-do"></span></div>`;
    if(!ts.board){
      v.innerHTML=`<div class="tool pb-tool">${lockLine(t)}${head}<p class="pcx-line" ${ts.loadErr?'role="alert" style="color:var(--bad)"':'role="status"'}>${esc(ts.loadErr||'Counting the pages…')}</p></div>`;
      hydrate(v); pagesBar(spec); return; }
    v.innerHTML=`<div class="tool pb-tool">${lockLine(t)}${head}${del?`<div class="pb-mode"><div class="seg" role="group" aria-label="Delete">${[['number','Pages I choose'],['blank','Blank pages']].map(([m,l])=>`<button aria-pressed="${m===ts.mode}" data-pgm="${m}">${l}</button>`).join('')}</div>${ts.mode==='blank'?`<div class="input sel"><select id="pc-blank" data-pglevel aria-label="Counts as blank">${LEVELS.map(([k,l])=>`<option value="${k}" ${k===ts.level?'selected':''}>${l}</option>`).join('')}</select></div>`:''}</div><div class="pcx-note warn pb-warn">Deleting pages makes a new PDF. The pages you delete stay in the original file and in any copy of it.</div><p class="pb-line"></p>`:''}${pageKeys(del)}</div>`;
    v.firstElementChild.append(ts.board.el,ts.board.live); PB.now=ts.board; hydrate(v);
    pagesTop(spec);
    if(ts.work) workRunDraw(ts.work,spec.id,v.firstElementChild);
  };
}
