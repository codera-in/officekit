/* ── Images (Phase D4): the image pages run on 1.0.190's own flows, in the prototype's markup.
   Resize, convert & compress (and its nine entry names) and the Photo card read photos through the native file selection
   and the file-job API, as 1.0.190 did; the Image tools post the chosen files to the local multipart routes; Image to
   text uses 1.0.190's one /api/image-texts client; QR code uses the developer route. The 1.0.190 code runs unchanged in
   OfficeKitImageCode. File contents, paths and the Wi-Fi password are never logged, toasted or stored.
   Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const IM=OfficeKitImages, B=OfficeKitImageCode.batch, T=OfficeKitImageCode.tools, OCR=OfficeKitImageCode.text, QR=OfficeKitImageCode.qr, DS=OfficeKitDevCode.slice;
  const nativeInvoke=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const invoke=(...a)=>{ const f=nativeInvoke(); return f?f(...a):Promise.reject(Error('unavailable')); };
  const here=s=>st.view==='tool'&&st.spec===s;
  const clone=x=>JSON.parse(JSON.stringify(x));
  const base=f=>((f&&f.name)||'image').replace(/\.[^.]+$/,'')||'image';
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  if(SPECS.image_exif_strip) SPECS.image_exif_strip.custom='img-batch';
  const say=(msg,tone)=>{ const s=$('#status'); if(s){ s.className='status '+(tone||''); s.innerHTML=(tone==='ok'?ico('check'):'')+esc(msg); } };
  const reveal=()=>invoke('result_reveal').catch(()=>toast('Finder could not show the saved file.'));
  // Saves a result through the native save panel (a download outside the app). Resolves to {state,name}.
  async function saveBlob(blob,name){ const r=await resultSave(blob,name); if(r.state==='saved') toast(`Saved ${r.name}.`); return r; }

  /* ── the file-job API (1.0.190 runJob) ── */
  async function api(path,init,fallback){
    const r=await window.fetch(OfficeKitApi.url(path),init);
    if(!r.ok){ let d; try{ d=(await r.json()).detail; }catch(_){ /* no body */ }
      const e=Error(typeof d==='string'?d:(fallback||'The photos could not be processed. Review the selection and try again.')); e.status=r.status; throw e; }
    return r;
  }
  const dropSelection=id=>{ if(id&&!(st.intake&&st.intake.selection===id)) api(`/api/file-selections/${encodeURIComponent(id)}`,{method:'DELETE'}).catch(()=>{}); };
  async function runJob(kind,selectionIds,options,{grant=null,jobs=null,onProgress=null}={}){
    const request={kind,selectionIds,options}; if(grant) request.outputGrantId=grant.id;
    const created=await (await api('/api/file-jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)})).json();
    if(jobs) jobs.add(created.id);
    try{ for(;;){
      const p=await (await api(`/api/file-jobs/${created.id}`)).json(); if(onProgress) onProgress(p);
      if(p.state==='ready') return {id:created.id,report:await (await api(`/api/file-jobs/${created.id}/results?format=json`)).json()};
      if(p.state==='failed'){ const e=Error(p.error||'The photos could not be processed.'); e.refused=true; throw e; } // the engine's own refusal of the photos
      if(p.state==='cancelled'){ const e=Error('Cancelled.'); e.cancelled=true; throw e; }
      await sleep(p.state==='queued'?40:100); } }
    finally{ if(jobs) jobs.delete(created.id); }
  }
  const cancelJob=id=>api(`/api/file-jobs/${id}/cancellations`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(()=>{});
  // Batch saves for Activity (Phase E): the tool, state, times and photo count only; never a name or a folder.
  const RUNS=OfficeKitTasks.recorder();
  window.OfficeKitImageRuns=Object.freeze({list:RUNS.list});
  // The files of a selection, page by page (1.0.190 accept), up to a little past the photo bound.
  async function listed(selection){
    const files=[];
    for(let offset=0;files.length<IM.MAX_LISTED*4;offset+=IM.PAGE){
      const page=await (await api(`/api/file-selections/${encodeURIComponent(selection.id)}?offset=${offset}&limit=${IM.PAGE}`)).json();
      files.push(...page.files.filter(f=>IM.PHOTO_NAME.test(f.name))); if(!page.hasMore||files.length>IM.MAX_LISTED) break; }
    return files;
  }
  // The files the intake hands to a tool: the whole selection, or a subset when some were unticked. {selection, owned}.
  async function intakeSelection(id){
    const set=st.intake; if(!set||st.fromIntake!==id||typeof set.selection!=='string'||set._takenBy) return null;
    set._takenBy=id; const on=set.files.filter(x=>x.on&&x.id);
    if(!on.length) return null;
    if(on.length===set.files.length) return {selection:{id:set.selection},owned:false};
    const r=await api(`/api/file-selections/${encodeURIComponent(set.selection)}/subsets`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fileIds:on.map(x=>x.id)})});
    return {selection:await r.json(),owned:true};
  }

  /* ══ Resize, convert & compress (assets/officekit-image-batch.js): one page for image_batch and its entry names ══ */
  const BATCH=new Set(IM.BATCH_TOOLS);
  const DEF=IM.stepDefaults(B.ENTRY_STEPS);
  const RB={selection:null,owned:true,files:[],index:0,steps:clone(B.PRESETS.email.steps),preset:'email',preview:null,previewError:'',estimate:null,counting:false,grant:null,busy:false,status:'',tone:'',timer:0,run:0,jobs:new Set(),entry:false,progress:null};
  const readMine=()=>{ try{ const s=JSON.parse(localStorage.getItem(IM.MINE_KEY)||'null'); return Array.isArray(s)&&s.length?s:null; }catch(_){ return null; } };
  const writeMine=steps=>{ try{ localStorage.setItem(IM.MINE_KEY,JSON.stringify(steps)); }catch(_){ /* storage unavailable */ } };
  // 1.0.190 openView: an old tool name opens on its one step; the plain tool on My settings, else Smaller for email.
  function batchOpen(spec){
    const entry=IM.ENTRY[spec.id];
    if(entry){ RB.steps=clone(B.ENTRY_STEPS[entry]); RB.preset=B.presetFor(RB.steps); RB.entry=true; }
    else if(RB.entry||!RB.opened){ const mine=readMine(); RB.steps=clone(mine||B.PRESETS.email.steps); RB.preset=mine?'mine':'email'; RB.entry=false; }
    RB.opened=true; RB.status=''; RB.tone=''; RB.done=false; RB.id=spec.id; RB.started=false; if(RB.files.length) startFiles();
    if(RB.selection) schedule();
  }
  // A page for one job starts on a setting that does something for these photos, until the person changes one.
  const startWith=steps=>{ if(!steps) return false; RB.steps=steps; RB.preset=B.presetFor(steps); return true; };
  const startFiles=()=>startWith(IM.startForFiles(RB.id,RB.steps,RB.files));
  async function batchAccept(selection,owned){
    let files;
    try{ const r=IM.acceptPhotos(await listed(selection)); if(r.error) throw Error(r.error); files=r.files; }
    catch(e){ if(owned) dropSelection(selection.id); batchSay(e.message,'bad'); return false; }
    const prev=RB.selection; if(prev&&prev.id!==selection.id&&RB.owned) dropSelection(prev.id);
    Object.assign(RB,{selection,owned,files,index:0,preview:null,previewError:'',estimate:null,grant:null,status:'',tone:'',done:false}); if(RB.started!=='set'){ RB.started=false; startFiles(); }
    if(RB.draw) RB.draw(); schedule(); return true;
  }
  async function batchChoose(mode){
    const f=nativeInvoke(); if(!f){ batchSay(IM.NO_DESKTOP,'bad'); return; }
    try{ const sel=await f('file_selection_open',{mode,access:'read'}); if(sel) await batchAccept(sel,true); }
    catch(e){ batchSay((e&&e.message)||'The photos could not be opened.','bad'); }
  }
  async function batchChange(){
    const f=nativeInvoke(); if(!f){ batchSay(IM.NO_DESKTOP,'bad'); return; }
    try{ const g=await f('file_output_choose',{kind:'directory',suggestedName:'Smaller photos',jobKind:'image-batch',overwrite:false}); if(g){ RB.grant=g; RB.status=''; RB.done=false; batchBar(); } }
    catch(e){ batchSay((e&&e.message)||'The folder could not be chosen.','bad'); }
  }
  const batchSay=(text,tone)=>{ RB.status=text; RB.tone=tone||''; if(RB.draw) RB.draw(); };
  // The preview of the chosen photo and the batch estimate, 300 ms after the last change (1.0.190 schedule/refresh).
  function schedule(previewOnly=false){
    clearTimeout(RB.timer); RB.run+=1; for(const id of RB.jobs) cancelJob(id);
    if(!RB.selection||!RB.files.length||!RB.steps.length){ RB.preview=null; RB.estimate=null; return; }
    const run=RB.run; if(!previewOnly) RB.estimate=null; RB.preview=null; RB.previewError=''; RB.counting=!RB.estimate;
    paintPreview(); batchBar();
    RB.timer=setTimeout(()=>refresh(run,previewOnly),300);
  }
  async function refresh(run,previewOnly){
    const sel=RB.selection, file=RB.files[RB.index], jobs=[
      runJob('image-preview',[sel.id],{steps:RB.steps,file_id:file.id},{jobs:RB.jobs}).then(({report})=>{ if(run!==RB.run) return; RB.preview=report; RB.previewError='';
        if(!RB.started){ RB.started=true; if(startWith(IM.startForPhoto(RB.id,RB.steps,report.before,file.name))){ if(RB.draw) RB.draw(); schedule(); } } },
        e=>{ if(run===RB.run&&!e.cancelled){ RB.preview=null; RB.previewError=e.message; RB.previewRefused=!!e.refused; } })];
    if(!previewOnly||!RB.estimate) jobs.push(runJob('image-estimate',[sel.id],{steps:RB.steps},{jobs:RB.jobs}).then(({report})=>{ if(run===RB.run) RB.estimate=report; },e=>{ if(run===RB.run&&!e.cancelled) RB.estimate=null; }));
    await Promise.all(jobs); if(run!==RB.run) return; RB.counting=false; paintPreview(); batchBar();
  }
  async function batchSave(){
    if(RB.busy||!RB.selection||!RB.steps.length) return;
    clearTimeout(RB.timer); RB.run+=1; for(const id of RB.jobs) cancelJob(id);
    const t=BYID[st.spec.id]||{n:'Resize, convert & compress'}, spec=st.spec, grant=RB.grant; RB.grant=null;
    RB.busy=true; RB.progress=null; RB.status=''; st.running=t.n; $('#actbadge').hidden=false; if(RB.draw) RB.draw();
    const jobs=new Set(), run=RUNS.start(spec.id,t.n,{unit:'photos',cancel:()=>{ if(!jobs.size) return false; for(const id of jobs) cancelJob(id); }});
    try{
      const {id,report}=await runJob('image-batch',[RB.selection.id],{steps:RB.steps},{grant,jobs,onProgress:p=>{ if(p.total){ RB.progress=[Math.min(p.progress,p.total),p.total]; run.done=RB.progress[0]; run.total=p.total; batchBar(); } }});
      RUNS.end(run,'done');
      const line=IM.saveLine(report); RB.status=line.text; RB.tone=line.bad?'bad':'ok'; RB.done=true; RB.report=report; RB.folder=report.folder_id?{jobId:id,itemId:report.folder_id}:null; if(!RB.preview) schedule(true);
      notify({title:`${t.n} finished`,body:`Saved ${IM.photos(report.count)} in “${report.displayName}”`,tool:spec.id,away:!here(spec)});
    }catch(e){
      RB.status=e.cancelled?'Cancelled. Nothing was saved.':`${e.message} Nothing was saved.`; RB.tone='bad';
      RUNS.end(run,e.cancelled?'cancelled':'failed',{error:e.cancelled?'':e.message});
      notify({title:`${t.n} couldn’t finish`,body:'Nothing was saved',tool:spec.id,bad:true,away:!here(spec)});
      schedule(true);
    }finally{ RB.busy=false; RB.progress=null; st.running=null; $('#actbadge').hidden=true; if(RB.draw) RB.draw(); }
  }
  function edited(){ RB.started='set'; RB.preset=B.presetFor(RB.steps); if(RB.preset==='mine'&&RB.steps.length) writeMine(RB.steps); RB.status=''; RB.done=false; const h=$('#ib-presets'); if(h){ h.innerHTML=presetSeg(); } schedule(); }
  function presetSeg(){
    const list=Object.entries(B.PRESETS).map(([k,p])=>[k,p.label]); if(readMine()||RB.preset==='mine') list.push(['mine','My settings']);
    return `<div class="seg" role="group" aria-label="Presets">${list.map(([k,l])=>`<button aria-pressed="${k===RB.preset}" data-fi="preset" data-p="${k}">${esc(l)}</button>`).join('')}</div>${RB.from?`<span class="chip-n">From File inspector · Make a clean copy</span>`:''}`;
  }
  const OPT=(list,cur,unit)=>[...new Set([...list,cur])].sort((a,b)=>a-b).map(x=>[x,x+(unit||'')]);
  function stepFields(s,i){ const k=`s:${i}:`;
    switch(s.type){
      case 'resize': return fiF.sel(k+'max_edge','Fit within',OPT([800,1080,1280,1600,1920,2560,3840],s.max_edge,' px'),s.max_edge,'Small photos are never made bigger.');
      case 'format': return fiF.sel(k+'format','Save as',[['jpeg','JPEG'],['png','PNG'],['webp','WebP']],s.format,s.format==='jpeg'?(RB.files.some(f=>IM.formatOf(f.name)==='HEIC')?'HEIC isn’t opened by every email app':'opens everywhere, small files'):s.format==='webp'?'small, for websites':'keeps every detail, larger files');
      case 'compress': return fiF.sel(k+'quality','Quality',fiWords(FI_QUALITY,s.quality),s.quality,'Higher keeps more detail and makes a bigger file (JPEG and WebP).');
      case 'strip': return '<p class="fi-note">GPS location, camera and phone details are left out of the copies</p>';
      case 'rotate_flip': return fiF.sel(k+'degrees_cw','Turn',[[0,'None'],[90,'90° right'],[180,'180°'],[270,'90° left']],s.degrees_cw)+fiF.sel(k+'flip','Flip',[['none','None'],['horizontal','Left–right'],['vertical','Top–bottom']],s.flip);
      case 'grayscale': return '<p class="fi-note">keeps transparency</p>';
      case 'adjust': return fiF.num(k+'brightness','Brightness',s.brightness,{min:-100,max:100})+fiF.num(k+'contrast','Contrast',s.contrast,{min:-100,max:100})+fiF.num(k+'saturation','Color',s.saturation,{min:-100,max:100});
      case 'border': return fiF.num(k+'width','Width',s.width,{min:0,max:2000,unit:'px'})+fiF.num(k+'corner_radius','Corner',s.corner_radius,{min:0,max:5000,unit:'px',help:s.corner_radius&&RB.files.length&&IM.outFormat(RB.files[RB.index].name,RB.steps)==='JPG'?'A JPG can’t have see-through corners, so they take the border color. Save as PNG to keep them clear.':''})+fiF.color(k+'fill','Color',String(s.fill).toLowerCase());
      case 'density': return fiF.sel(k+'dpi','Print at',fiWords(FI_DPI,s.dpi),s.dpi,'changes the size it prints at, not the picture');
    } return ''; }
  function stepsCard(){ const add=B.addableSteps(RB.steps);
    return `<div class="card fi-steps"><h2>Steps, in order</h2>${RB.steps.length?RB.steps.map((s,i)=>{ const [title,icon]=IM.STEP_UI[s.type]; return `<div class="fi-step" data-step="${s.type}"><div class="fi-sh"><span class="fi-n">${i+1}</span>${ico(icon)}<b>${esc(title)}</b><button class="x" data-fi="rm" data-ix="${i}" aria-label="Remove ${esc(title)}" title="Remove ${esc(title)}">${ico('x')}</button></div><div class="fields">${stepFields(s,i)}</div></div>`; }).join(''):'<p class="faint" style="font-size:13px">Add a step, or pick a preset above.</p>'}
      ${add.length?`<div class="input sel fi-add"><select data-fich="add" aria-label="Add a step"><option value="">+ Add a step</option>${add.map(k=>`<option value="${k}">${esc(IM.STEP_UI[k][0])}</option>`).join('')}</select></div>`:''}</div>`; }
  function previewHTML(){
    const f=RB.files[Math.min(RB.index,RB.files.length-1)], p=RB.preview;
    const only=type=>RB.steps.length===1&&RB.steps[0].type===type, has=type=>RB.steps.find(s=>s.type===type), print=has('density');
    const fig=(side,cap)=>`<figure class="fi-fig"><div class="fi-figbox" style="aspect-ratio:${p[side].width}/${p[side].height}"><img src="${esc(p[side].data_uri)}" alt="${side==='before'?'Before':'After'} ${esc(f.name)}" style="width:100%;height:100%;object-fit:contain"></div><figcaption>${esc(cap)}</figcaption></figure>`;
    const from=IM.formatOf(f.name), to=IM.outFormat(f.name,RB.steps), head=`<h2>${esc(f.name)}${p?` · ${p.before.width} × ${p.before.height}`:''}${from!==to?` · ${from} → ${to}`:''}</h2>`;
    // A picture the engine refuses is the file's fault, not the app's: said at once, but not as an alert, which is
    // where a tool page adds Report bug (approved 2026-12-01). A failure of the service stays an alert.
    if(RB.previewError) return `${head}<div class="errline" ${RB.previewRefused?'role="status" aria-live="assertive"':'role="alert"'}>${ico('info')}<span>${esc(RB.previewError)}</span></div>`;
    if(!p) return `${head}<div class="fi-loading"><span class="spin"></span>Preparing the preview…</div>`;
    const sized=(side,l)=>print?`${l} · ${side==='after'?`prints at ${IM.printSize(p.after,print.dpi)}`:p.before.dpi?`prints at ${IM.printSize(p.before,p.before.dpi)}`:'no print size set'}`:'';
    const figs=p.details&&only('strip')?`<div class="fi-one">${fig('after',`${IM.bytesText(p.before.size_bytes)} → ${IM.bytesText(p.after.size_bytes)} · the picture itself stays the same`)}</div>`
      :`<div class="fi-figs${has('border')?' mat':''}">${fig('before',sized('before','Before')||`Before · ${IM.bytesText(p.before.size_bytes)}`)}${fig('after',sized('after','After')||`After · ${p.after.width} × ${p.after.height} · ${IM.bytesText(p.after.size_bytes)}`)}</div>`;
    const same=from===to&&only('format')?`Already a ${to}, so it is copied as it is`:'';
    const notes=[IM.resizeNote(RB.steps,p.before),same,IM.biggerNote(f.name,RB.steps,p.before.size_bytes,p.after.size_bytes)].filter(Boolean);
    return `${head}${figs}${notes.map(n=>`<p class="fi-say">${esc(n)}</p>`).join('')}${p.details?foundHTML(p.details):''}${RB.files.length>1?'<p class="faint" style="font-size:12px;margin-top:10px">Click a photo in the list to preview it.</p>':''}`;
  }
  // What this photo says about the person, and whether the copy still says it (read from both files by the engine).
  function foundHTML(d){
    const rows=IM.foundRows(d), all=RB.done?IM.removedLine(RB.report):IM.heldLine(RB.estimate), line=all?`<p class="fi-say">${esc(all)}</p>`:'';
    if(!rows.length) return `<div class="fi-found"><p><b>No location or camera details in this photo</b></p>${line}</div>`;
    return `<div class="fi-found"><h3>Found in this photo</h3>${rows.map(r=>`<div class="fi-frow"><span>${esc(r.label)}</span><b title="${esc(r.text)}">${esc(r.text)}</b><em class="${r.gone&&RB.done?'ok':''}">${!r.gone?'Stays in the copy':RB.done?`${ico('check')}Removed`:'Will be removed'}</em></div>`).join('')}${line}</div>`;
  }
  const paintPreview=()=>{ const el=$('#fi-prevbox'); if(el&&RB.files.length&&BATCH.has(st.spec&&st.spec.id)){ el.innerHTML=previewHTML(); hydrate(el); } };
  function batchBar(){
    const spec=st.spec; if(!spec||!BATCH.has(spec.id)||st.view!=='tool') return;
    const t=BYID[spec.id]||{id:spec.id,n:spec.id}, n=RB.files.length, total=RB.files.reduce((a,f)=>a+f.size_bytes,0);
    let s=n?`${esc(B.estimateText(total,RB.estimate&&RB.estimate.estimated_bytes))} · ${RB.grant?`saved to “${esc(RB.grant.displayName)}”`:'saved to a new folder next to the originals'} · <a class="link" data-fi="change">Change…</a>`:'Choose photos to begin';
    // Only taking details out: there is a copy to make when a photo holds some.
    const strip=n>0&&RB.steps.length===1&&RB.steps[0].type==='strip', none=strip&&!!RB.estimate&&RB.estimate.with_details===0;
    const looking=strip&&RB.counting&&!(RB.preview&&RB.preview.details&&RB.preview.details.found.length);
    if(none) s='Nothing to remove.'; else if(looking) s='<span class="spin"></span>Looking for location and camera details…';
    if(RB.busy) s=`<span class="spin"></span>${RB.progress?`Saving ${RB.progress[0]} of ${RB.progress[1]}…`:'Saving…'}`;
    else if(RB.status) s=(RB.tone==='ok'?ico('check'):'')+esc(RB.status);
    FI.bar=k=>{ if(k==='change') batchChange(); };
    // Saved: the button shows the new folder until something changes, so pressing again never makes a second copy.
    if(RB.done&&RB.folder&&!RB.busy) return ownBar(s,[{l:'Show in Finder',ic:'folder',p:1,fn:()=>invoke('file_job_reveal',RB.folder).catch(()=>toast('Finder could not show the saved folder.'))}],RB.tone==='bad'?'bad':'ok');
    ownBar(s,[{l:n?`Save ${IM.photos(n)}`:'Save',p:1,kc:['⌘','↩'],dis:!n||!RB.steps.length||none||looking||RB.busy||!nativeInvoke(),fn:paidOr(t,t.n,batchSave)}],RB.status&&!RB.busy?(RB.tone==='bad'?'bad':'ok'):'');
  }
  BESPOKE['img-batch']=(spec,v,t)=>{
    const draw=()=>{ if(!here(spec)) return;
      const n=RB.files.length;
      const zone=`<div class="drop fi-tall" data-drop title="JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP · up to 500 photos · 64 MB each (HEIC 128 MB)"><span class="di">${ico('img')}</span><div><b>Drop photos or a folder here, or choose them</b><span>Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.</span><span style="margin-top:8px"><a class="link acc" data-fi="files">Choose files…</a> · <a class="link acc" data-fi="folder">Choose folder…</a></span></div></div>`;
      const body=!n?`<div class="fi-two"><div>${zone}</div>${stepsCard()}</div>`
        :`<div class="fi-three"><div class="card fi-plist"><h2>Photos</h2>${RB.files.map((x,i)=>`<a class="fi-pi${i===RB.index?' on':''}" data-fi="pick" data-ix="${i}" aria-pressed="${i===RB.index}" title="${esc(x.name)}"><span>${esc(x.name)}</span></a>`).join('')}<p class="faint fi-sum">${IM.photos(n)} · ${IM.bytesText(RB.files.reduce((a,f)=>a+f.size_bytes,0))}</p><p class="fi-more"><a class="link" data-fi="files">Choose files…</a> <a class="link" data-fi="folder">Choose folder…</a> or drop more</p></div>
          <div class="card fi-prev" id="fi-prevbox">${previewHTML()}</div>${stepsCard()}</div>`;
      v.innerHTML=`<div class="tool wide fi-batch">${lockLine(t)}<div class="fi-presets" id="ib-presets">${presetSeg()}</div>${body}</div>`;
      hydrate(v); batchBar(); };
    RB.draw=draw;
    fiWire(v,spec,{draw,
      set:(k,val)=>{ const [,i,f]=k.split(':'), s=RB.steps[+i]; if(!s) return;
        if(['max_edge','quality','degrees_cw','dpi'].includes(f)) val=Number(val);
        else if(['brightness','contrast','saturation','width','corner_radius'].includes(f)){ if(val==='') return; const [lo,hi]=f==='width'?[0,2000]:f==='corner_radius'?[0,5000]:[-100,100]; const x=Math.round(Number(val)); val=Number.isFinite(x)?Math.min(hi,Math.max(lo,x)):s[f]; }
        else if(f==='fill') val=String(val).toUpperCase();
        s[f]=val; edited(); },
      act:(k,el)=>{
        if(k==='files'||k==='folder'){ if(gate(t.n,toolIcon(t),()=>batchChoose(k))) batchChoose(k); return; }
        if(k==='pick'){ RB.index=+el.dataset.ix; draw(); schedule(true); return; }
        if(k==='preset'){ const p=el.dataset.p, steps=p==='mine'?readMine():B.PRESETS[p]&&B.PRESETS[p].steps; if(!steps) return; RB.steps=clone(steps); RB.started='set'; RB.preset=p; RB.from=''; RB.status=''; RB.done=false; draw(); schedule(); return; }
        if(k==='rm'){ RB.steps.splice(+el.dataset.ix,1); edited(); draw(); return; }
        if(k==='change:add'){ if(!el.value||!DEF[el.value]) return; RB.steps.push(clone(DEF[el.value])); edited(); draw(); } }});
    // A number field is stored on input; on its change (blur, as Save is clicked) show the clamped value without a redraw
    // that would replace the bar under the click.
    v.onchange=(o=>e=>{ const el=e.target; if(el.type==='number'&&el.dataset.fk){ const [,i,f]=el.dataset.fk.split(':'), s=RB.steps[+i]; if(s&&String(s[f])!==el.value) el.value=s[f]; return; } o(e); })(v.onchange);
    draw();
  };
  BESPOKE_ACTION['img-batch']=()=>st.barFns&&st.barFns['b-act']&&!$('#b-act').disabled&&st.barFns['b-act']();

  /* ══ File inspector › Photo card (EXIF viewer, Dominant colors): assets/officekit-file-tools.js photoCard ══ */
  const RP={selection:null,file:null,photo:null,loading:false,err:''};
  async function photoLoad(loc){
    const f=RP.file; if(!RP.selection||!f) return; RP.loading=true; RP.err=''; if(RP.draw) RP.draw();
    try{ const {report}=await runJob('photo-details',[RP.selection.id],{file_id:f.id,include_location:!!loc}); if(RP.file!==f) return; const src=RP.photo&&RP.photo.src; RP.photo=report.photo||null; if(!RP.photo) RP.err='This file has no photo details to show.';
      else if(src) RP.photo.src=src; else runJob('image-preview',[RP.selection.id],{steps:[],file_id:f.id}).then(({report:r})=>{ if(RP.file===f&&RP.photo){ RP.photo.src=r.before.data_uri; if(RP.draw) RP.draw(); } },()=>{ /* the facts stand without the picture */ }); }
    catch(e){ if(RP.file!==f) return; RP.photo=null; RP.err=e.message; }
    finally{ if(RP.file===f){ RP.loading=false; if(RP.draw) RP.draw(); } }
  }
  async function photoChoose(){
    const f=nativeInvoke(); if(!f){ RP.err=IM.NO_DESKTOP; if(RP.draw) RP.draw(); return; }
    try{ const sel=await f('file_selection_open',{mode:'files',access:'read'}); if(!sel) return;
      const files=await listed(sel); if(!files.length){ dropSelection(sel.id); RP.err=IM.NO_PHOTOS; if(RP.draw) RP.draw(); return; }
      if(RP.selection) dropSelection(RP.selection.id); Object.assign(RP,{selection:sel,file:files[0],photo:null}); photoLoad(false); }
    catch(e){ RP.err=(e&&e.message)||'The photos could not be opened.'; if(RP.draw) RP.draw(); }
  }
  BESPOKE['img-photo']=(spec,v,t)=>{
    const draw=()=>{ if(!here(spec)) return; const f=RP.file, p=RP.photo;
      const kv=(l,val)=>`<div class="row"><span>${esc(l)}</span><b>${val}</b></div>`, colors=spec.id==='image_palette', pic=p?`<div class="fi-pic">${p.src?`<img src="${esc(p.src)}" alt="${esc(f.name)}">`:'<span class="spin"></span>'}</div>`:'';
      const facts=p&&(p.taken||p.camera||p.location.present);
      const card=!p?'':colors?`<div class="card fi-cols">${pic}<div class="fi-sws">${p.colors.map(c=>`<button class="fi-swb" data-fi="hex" data-h="${esc(c.hex)}" title="Press to copy ${esc(c.hex)}"><i style="background:${esc(c.hex)}"></i><b>${esc(c.hex)}</b></button>`).join('')}</div><p class="faint">Press a color to copy its code, or <a class="link" data-fi="hex">copy all ${p.colors.length}</a>.</p></div>`
        :`<div class="card fi-facts">${pic}<div>${facts?'':'<p class="fi-none"><b>No camera or date details in this photo</b></p>'}<div class="kv">${IM.photoRows(p).map(([l,x])=>kv(l,esc(x))).join('')}
          ${kv('Location',!p.location.present?'None':p.location.text?`${esc(p.location.text)} <a class="link" data-fi="hide">Hide</a>`:'Hidden <a class="link" data-fi="show">Show</a>')}</div>
          ${facts?'<p class="faint" style="font-size:12.5px;margin-top:10px">Remove location and camera info: <a class="link" data-fi="clean">Make a clean copy…</a></p>':''}</div></div>`;
      const inner=!f?`<div class="drop" data-drop><span class="di">${ico('file')}</span><div><b>Drop a photo here, or choose one</b><span>JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP</span><span style="margin-top:8px"><a class="link acc" data-fi="pick">Choose files…</a></span></div></div>`
        :`<div class="fi-fbar"><div><b>${esc(f.name)}</b><span class="mono faint">${esc(IM.bytesText(f.size_bytes))}</span></div><a class="link" data-fi="pick" style="margin-left:auto">Choose another</a></div>${RP.loading?'<div class="fi-loading"><span class="spin"></span>Reading the photo…</div>':''}${card}`;
      v.innerHTML=`<div class="tool wide" style="max-width:1040px">${lockLine(t)}<p class="lede">${esc(spec.lede)}</p>${inner}${fiErr(RP.err)}</div>`; hydrate(v);
      ownBar(f?'Read on this Mac · the file isn’t changed':'Choose a photo to begin',[]); };
    RP.draw=draw;
    fiWire(v,spec,{draw,set:()=>{},act:(k,el)=>{
      if(k==='pick'){ if(gate(t.n,toolIcon(t),photoChoose)) photoChoose(); return; }
      if(k==='show') return photoLoad(true);
      if(k==='hide'){ RP.photo.location={present:true}; return draw(); }
      if(k==='hex') return resultCopy(el.dataset.h||RP.photo.colors.map(c=>c.hex).join(', ')).then(()=>toast(el.dataset.h?`${el.dataset.h} copied.`:'Colors copied to clipboard.'),e=>toast(e.message));
      if(k==='clean'){ const sel=RP.selection; RB.from='inspector'; openTool('image_exif_strip'); batchAccept(sel,false); } }});
    draw();
  };

  /* ══ Image tools (assets/officekit-slice-image.js): the chosen files go to the local multipart routes ══ */
  const EXT=T.SUPPORTED_EXTENSIONS, EXT_TEXT=[...EXT,'.heic','.heif'];
  const okExt=(f,list)=>list.includes((String(f.name).match(/\.[^.]+$/)||[''])[0].toLowerCase());
  function pickFiles(list,multiple){ return new Promise(res=>{ const i=document.createElement('input'); i.type='file'; i.accept=list.join(','); i.multiple=!!multiple; i.onchange=()=>res(Array.from(i.files||[])); i.click(); }); }
  async function postForm(path,body){
    let r; try{ r=await window.fetch(OfficeKitApi.url(path),{method:'POST',body}); }catch(_){ throw Error('OfficeKit could not reach its local service. Try again.'); }
    if(!r.ok){ const text=await r.text().catch(()=>''); const e=Error(T.errorMessageFromResponse(r.status,text)); e.status=r.status; throw e; }
    return r;
  }
  const EXT_OF={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/bmp':'bmp','image/tiff':'tif','image/gif':'gif','application/pdf':'pdf','application/zip':'zip','text/plain':'txt'};
  const outName=(r,blob,name)=>`${name}.${EXT_OF[(r.headers.get('Content-Type')||blob.type||'').split(';')[0].trim()]||'bin'}`;
  const URLS=new Map(); const urlOf=f=>{ if(!URLS.has(f)) URLS.set(f,URL.createObjectURL(f)); return URLS.get(f); };
  const forget=f=>{ const u=URLS.get(f); if(u){ URL.revokeObjectURL(u); URLS.delete(f); } };
  const thumb=(f,size)=>`<img src="${urlOf(f)}" alt="" style="width:${size}px;height:${size}px;border-radius:6px;object-fit:cover;flex:none">`;
  // A paid Image tool reads nothing while locked: choosing, dropping or pasting an image asks to activate first (1.0.190
  // never opened the tool while locked, so the image never reached its paid route).
  const askPaid=spec=>{ const t=BYID[spec.id]; return !t||canRun(t)||gate(t.n,toolIcon(t),()=>openTool(t.id,true)); };
  // Every Image tools page reads drops on its own drop zone only, and only while it is the page on screen.
  const DROPS={};
  document.addEventListener('dragover',e=>{ const s=st.spec; if(st.view==='tool'&&s&&DROPS[s.custom]&&e.target.closest&&e.target.closest('#v-tool [data-drop],#v-tool .fi-clist')) e.preventDefault(); },true);
  document.addEventListener('drop',e=>{ const s=st.spec; if(!(st.view==='tool'&&s&&DROPS[s.custom]&&e.target.closest&&e.target.closest('#v-tool [data-drop]'))) return;
    e.preventDefault(); e.stopImmediatePropagation(); const list=Array.from(e.dataTransfer&&e.dataTransfer.files||[]); if(list.length&&askPaid(s)) DROPS[s.custom](s,list); },true);
  // A bar status with a Show in Finder link after a native save (the app's save panel; 1.0.190 offered it then).
  const savedLine=(r,lead)=>r.state==='saved'?`${ico('check')}${esc(lead||`Saved ${r.name}.`)} <a class="link acc" data-fi="reveal">Show in Finder</a>`:esc('Download started.');
  const barLinks=extra=>{ FI.bar=k=>{ if(k==='reveal') reveal(); else if(extra) extra(k); }; };

  // Photos reach the batch and the Photo card through the native selection; the app's window hands drops to the file
  // intake. A drop that reaches the page itself is outside the desktop app (1.0.190's message).
  // The File inspector's Photo card offers the same clean copy (1.0.190 officekitImageBatch.useSelection); the inspector keeps the selection.
  window.OfficeKitImageBatchUse=sel=>{ RB.from='inspector'; openTool('image_exif_strip'); return batchAccept(sel,false); };
  NB.drops['img-batch']={folder:true,take:(s,sel)=>batchAccept(sel,true)};
  DROPS['img-batch']=()=>batchSay(IM.NO_DESKTOP,'bad');
  DROPS['img-photo']=()=>{ RP.err=IM.NO_DESKTOP; if(RP.draw) RP.draw(); };

  /* ── Collage & contact sheet ── */
  BESPOKE['img-collage']=(spec,v,t)=>{
    const ts=tstate(spec);
    if(!ts.rc) ts.rc={mode:spec.id==='image_contact_sheet'?'pages':'image',files:[],c:{columns:3,cell_width:1200,cell_height:800,gap:20,padding:40,fit:'contain',background:'#ffffff',format:'png'},p:{page:'a4',orientation:'portrait',columns:4,rows:6,show_names:true,format:'pdf'},prev:null,prevMsg:'',busy:false,line:'',bad:false,pick:''};
    const S=ts.rc, one=()=>S.mode==='image';
    const check=()=>{ try{ if(one()){ const c=T.collageCanvas(S.c,Math.max(S.files.length,2)); return {read:c.overflow?c.reason:`Saves at ${c.width} × ${c.height} px`,err:c.overflow?c.reason:'',ok:!c.overflow&&S.files.length>=2}; }
        const pages=T.contactSheetPages(S.files.length||1,Number(S.p.columns)||1,Number(S.p.rows)||1); T.integerInRange(S.p.columns,1,10,'Columns'); T.integerInRange(S.p.rows,1,20,'Rows');
        return {read:`${pages} page${pages===1?'':'s'} · ${(Number(S.p.columns)||0)*(Number(S.p.rows)||0)} per page`,err:'',ok:S.files.length>=1}; }
      catch(e){ return {read:e.message,err:e.message,ok:false}; } };
    const form=preview=>{ if(one()){ const f=T.buildCollageForm(S.files,S.c); if(preview) f.append('preview_max_edge',String(T.LIMITS.previewMaxEdge)); return ['/api/image-collages',f]; } return ['/api/contact-sheets',T.buildContactSheetForm(S.files,S.p,preview)]; };
    // The preview is the engine's own output: a collage at a 1024 px edge, or page 1 of the sheet (1.0.190 previewOrdered).
    const preview=()=>{ clearTimeout(S.pt); if(!check().ok){ S.prev=null; return paintPv(); } S.prevMsg='Building preview…'; paintPv(); const gen=S.gen=(S.gen||0)+1;
      S.pt=setTimeout(async()=>{ try{ const [path,body]=form(true), r=await postForm(path,body), b=await r.blob(); if(gen!==S.gen) return; if(S.prev) URL.revokeObjectURL(S.prev); S.prev=URL.createObjectURL(b); S.prevMsg=''; }
        catch(e){ if(gen!==S.gen) return; S.prevMsg=e.message||'The preview could not be made.'; } if(here(spec)) paintPv(); },350); };
    const pvHTML=()=>`<h2>Preview${S.prevMsg?` · <span class="faint" style="font-weight:400">${esc(S.prevMsg)}</span>`:''}</h2>${S.prev&&check().ok?`<img src="${S.prev}" alt="Preview" >`:`<div class="fi-empty">${ico('grid')}<span>${S.files.length?'Fix the settings to see the preview.':'Add images to see the preview.'}</span></div>`}<p class="faint" style="font-size:12px;margin-top:10px">${one()?'A smaller preview. The saved picture is full size.':'The first page, as it will print.'}</p>`;
    const paintPv=()=>{ if(!here(spec)) return; const a=$('#fi-pvb',v), b=$('#fi-read',v), c=$('#fi-cerr',v), k=check(); if(a){ a.innerHTML=pvHTML(); hydrate(a); } if(b) b.textContent=k.read; if(c){ c.innerHTML=fiErr(k.err); hydrate(c); } bar(); };
    const draw=()=>{ if(!here(spec)) return; const n=S.files.length, c=S.c, p=S.p, k=check();
      const list=n?`<div class="flist fi-clist">${S.files.map((f,i)=>`<div class="frow" draggable="true" data-ci="${i}"><span class="n">${i+1}</span><span class="grip" title="Drag to reorder">${ico('grip')}</span>${thumb(f,30)}<div class="fn"><b>${esc(f.name)}</b><span>${esc(IM.bytesText(f.size))}</span></div><span class="fi-racts"><a class="row-act" data-fi="up" data-ix="${i}" title="Move up" aria-label="Move up">↑</a><a class="row-act" data-fi="down" data-ix="${i}" title="Move down" aria-label="Move down">↓</a><a class="row-act" data-fi="rm" data-ix="${i}" title="Remove" aria-label="Remove">×</a></span></div>`).join('')}</div>`:'';
      const opts=one()?fiF.num('c:columns','Columns',c.columns,{min:1,max:10})+fiF.num('c:cell_width','Width of each picture (px)',c.cell_width,{min:16,max:4000})+fiF.num('c:cell_height','Height of each picture (px)',c.cell_height,{min:16,max:4000})+fiF.num('c:gap','Space between (px)',c.gap,{min:0,max:200})+fiF.num('c:padding','Space around the edge (px)',c.padding,{min:0,max:400})+fiF.sel('c:fit','Fit',[['contain','Show the whole picture'],['cover','Fill the space']],c.fit)+fiF.color('c:background','Background',c.background)+fiF.sel('c:format','Format',[['png','PNG'],['jpeg','JPEG'],['webp','WebP']],c.format)
        :fiF.sel('p:page','Page',[['a4','A4'],['letter','Letter']],p.page)+fiF.sel('p:orientation','Orientation',[['portrait','Portrait'],['landscape','Landscape']],p.orientation)+fiF.num('p:columns','Columns',p.columns,{min:1,max:10})+fiF.num('p:rows','Rows',p.rows,{min:1,max:20})+fiF.sw('p:show_names','File names under each image',p.show_names)+fiF.sel('p:format','Output',[['pdf','PDF'],['png-zip','PNG pages in ZIP']],p.format);
      v.innerHTML=`<div class="tool wide fi-tools">${fiShell(spec,t,`<div class="fi-chead"><div class="seg" role="group" aria-label="Output"><button aria-pressed="${one()}" data-fk="mode" data-v="image">One image</button><button aria-pressed="${!one()}" data-fk="mode" data-v="pages">Pages (PDF)</button></div><span class="faint">${n} image${n===1?'':'s'}</span><a class="link acc" data-fi="add" style="margin-left:auto">${ico('plus')}Add images</a></div>
        ${n?`<div class="fi-two fi-big"><div class="card fi-pv${one()?'':' page'}" id="fi-pvb">${pvHTML()}</div><div>${list}${S.pick?fiErr(S.pick):''}
          <div class="card" style="margin-top:12px"><h2>${one()?'One image':'Pages'}</h2><div class="fields">${opts}</div><p class="mono faint fi-read" id="fi-read" aria-live="polite">${esc(k.read)}</p><div id="fi-cerr">${fiErr(k.err)}</div></div></div></div>`
          :`<div class="drop" data-drop><span class="di">${ico('img')}</span><div><b>Add images</b><span>${FI_TYPES} · ${one()?'2 to 50 images':'1 to 200 images'}</span><span style="margin-top:8px"><a class="link acc" data-fi="add">Choose files…</a></span></div></div>${S.pick?fiErr(S.pick):''}`}${S.bad?fiErr(S.line):''}`)}</div>`;
      hydrate(v); bar(); };
    const add=list=>{ const lim=one()?T.LIMITS.collageFiles:T.LIMITS.contactSheetFiles, ok=list.filter(f=>okExt(f,EXT));
      S.pick=ok.length<list.length?'Choose a supported image file.':''; S.files=[...S.files,...ok].slice(0,lim); if(!S.cols) S.c.columns=Math.min(3,Math.max(2,S.files.length)); /* two pictures fill the width until Columns is set */ S.line=''; S.bad=false; draw(); preview(); };
    DROPS['img-collage']=(s,list)=>{ if(s===spec) add(list); };
    const save=async()=>{ const k=check(); if(!k.ok||S.busy) return; S.busy=true; S.line=''; S.bad=false; bar();
      try{ const [path,body]=form(false), r=await postForm(path,body), b=await r.blob(), o=await saveBlob(b,outName(r,b,one()?'collage':'contact-sheet'));
        S.line=o.state==='cancelled'?'Save cancelled.':''; S.saved=o; S.bad=false; }
      catch(e){ S.line=e.message||'The file could not be built.'; S.bad=true; S.saved=null; }
      finally{ S.busy=false; if(here(spec)) draw(); } };
    const bar=()=>{ if(!here(spec)) return; const n=S.files.length, k=check(), lbl=one()?'Save collage':S.p.format==='png-zip'?'Save ZIP':'Save PDF'; barLinks();
      ownBar(S.busy?'<span class="spin"></span>Building…':S.saved&&!S.bad&&S.saved.state!=='cancelled'?savedLine(S.saved,`Saved ${S.saved.name}. Your originals are unchanged.`):S.line&&!S.bad?esc(S.line):n?'Originals are unchanged.':'Add images to begin.',[{l:lbl,p:1,kc:['⌘','↩'],dis:!k.ok||S.busy,fn:paidOr(t,t.n,save)}],S.saved&&!S.bad?'ok':''); };
    fiWire(v,spec,{draw,
      set:(key,val)=>{ S.saved=null;
        if(key==='mode'){ S.mode=val; if(one()&&S.files.length>T.LIMITS.collageFiles) S.files=S.files.slice(0,T.LIMITS.collageFiles); preview(); return; }
        const [g,f]=key.split(':'); if(val==='!') val=!S[g][f]; S[g][f]=val; if(key==='c:columns') S.cols=true; S.line=''; S.bad=false; preview(); },
      act:async(k,el)=>{ const i=+(el&&el.dataset.ix);
        if(k==='add'){ if(!askPaid(spec)) return; const list=await pickFiles(EXT,true); if(list.length&&here(spec)) add(list); return; }
        if(k==='up'&&i>0) [S.files[i-1],S.files[i]]=[S.files[i],S.files[i-1]];
        if(k==='down'&&i<S.files.length-1) [S.files[i+1],S.files[i]]=[S.files[i],S.files[i+1]];
        if(k==='rm'){ forget(S.files[i]); S.files.splice(i,1); }
        S.saved=null; draw(); preview(); }});
    // A number field already updated on input; its change (on blur, as Save is clicked) must not redraw the bar under the click.
    v.onchange=(o=>e=>{ if(e.target.type==='number') return; o(e); if(e.target.type==='color') draw(); })(v.onchange);
    v.ondragstart=e=>{ const r=e.target.closest('[data-ci]'); if(r){ S.drag=+r.dataset.ci; e.dataTransfer.effectAllowed='move'; } };
    v.ondragover=e=>{ if(e.target.closest('[data-ci]')) e.preventDefault(); };
    v.ondrop=e=>{ const r=e.target.closest('[data-ci]'); if(!r||S.drag==null) return; e.preventDefault(); const to=+r.dataset.ci, [m]=S.files.splice(S.drag,1); S.files.splice(to,0,m); S.drag=null; draw(); preview(); };
    draw(); if(S.files.length&&!S.prev) preview();
  };

  /* ── App & web icons ── */
  BESPOKE['img-icons']=(spec,v,t)=>{
    const ts=tstate(spec); if(!ts.ri) ts.ri={file:null,web:true,windows:false,macos:false,fit:'pad',up:'',line:'',bad:false,saved:null,busy:false};
    const S=ts.ri;
    const take=list=>{ const f=list[0]; if(!f) return; if(!okExt(f,EXT)){ S.line=`Choose a supported image file.${S.file?' The current image is unchanged.':''}`; S.bad=true; return draw(); } if(S.file) forget(S.file); Object.assign(S,{file:f,line:'',bad:false,up:'',saved:null}); draw(); };
    DROPS['img-icons']=(s,list)=>{ if(s===spec) take(list); };
    const save=async()=>{ if(!S.file||S.busy) return; let body; try{ body=T.buildIconPackForm(S.file,S,S.fit); }catch(e){ S.line=e.message; S.bad=true; return draw(); }
      S.busy=true; S.line=''; draw();
      try{ const r=await postForm('/api/icon-packs',body); S.up=r.headers.get('X-OfficeKit-Upscaled-Sizes')||''; const b=await r.blob(), o=await saveBlob(b,outName(r,b,`${base(S.file)}-icons`)); S.saved=o.state==='cancelled'?null:o; S.line=o.state==='cancelled'?'Save cancelled.':'ZIP saved.'; S.bad=false; }
      catch(e){ S.line=e.message; S.bad=true; } finally{ S.busy=false; if(here(spec)) draw(); } };
    const draw=()=>{ if(!here(spec)) return; const f=S.file;
      const inner=!f?`<div class="drop fi-tall" data-drop><span class="di">${ico('img')}</span><div><b>Make website, Windows and Mac app icons from one picture, in one ZIP.</b><span>${FI_TYPES} · up to 64 MB · a square image of 1024 px or more looks sharpest</span><span style="margin-top:8px"><a class="link acc" data-fi="pick">Choose image…</a></span></div></div>`
        :`<div class="fi-fbar">${thumb(f,40)}<div><b>${esc(f.name)}</b><span class="mono faint">${esc(IM.bytesText(f.size))}</span></div><a class="link" data-fi="pick" style="margin-left:auto">Change image</a></div>
         <div class="card" style="margin-top:12px"><h2>How it looks at each size</h2><div class="fi-icons">${[256,128,64,32,16].map(n=>`<figure><img src="${urlOf(f)}" alt="" style="width:${n}px;height:${n}px;object-fit:${S.fit==='crop'?'cover':'contain'}"><figcaption>${n} px</figcaption></figure>`).join('')}</div></div>
         <div class="card" style="margin-top:12px"><h2>Platforms</h2>${fiF.ck('web','Web (favicon 16–48, PNG 16–512, apple-touch 180)',S.web)}${fiF.ck('windows','Windows (app.ico 16–256)',S.windows)}${fiF.ck('macos','macOS (icon.icns, and each size 16–1024 as PNG)',S.macos)}
         <div class="fields" style="margin-top:8px">${fiF.sel('fit','Fit',[['pad','Show the whole picture'],['crop','Fill the square']],S.fit)}</div></div>
         ${S.up?`<div class="rnote" style="border-radius:10px;margin-top:12px">${ico('info')}<span>Enlarged sizes (edges may look soft): ${esc(S.up)}</span></div>`:''}`;
      v.innerHTML=`<div class="tool wide fi-tools">${fiShell(spec,t,inner+(S.bad?fiErr(S.line):''))}</div>`; hydrate(v); barLinks();
      ownBar(S.busy?'<span class="spin"></span>Building…':S.saved?savedLine(S.saved):S.line&&!S.bad?esc(S.line):f?'Choose platforms and save the ZIP.':'Choose an image to begin.',[{l:'Save ZIP',p:1,kc:['⌘','↩'],dis:!f||S.busy,fn:paidOr(t,t.n,save)}],S.saved?'ok':''); };
    fiWire(v,spec,{draw,set:(k,val)=>{ S[k]=val==='!'?!S[k]:val; S.line=''; S.bad=false; S.saved=null; },act:async k=>{ if(k==='pick'){ const l=await pickFiles(EXT,false); if(here(spec)) take(l); } }});
    draw();
  };

  /* ── Image ↔ data URI ── */
  BESPOKE['img-datauri']=(spec,v,t)=>{
    const ts=tstate(spec); if(!ts.ru) ts.ru={dir:'encode',file:null,busy:false,uri:null,text:'',line:'',bad:false,saved:null};
    const S=ts.ru;
    const encode=async()=>{ const f=S.file; S.busy=true; S.uri=null; S.line=''; S.bad=false; draw();
      try{ const form=new FormData(); form.append('file',f,f.name); const r=await postForm('/api/data-uris',form), u=T.parseDataUri(await r.json()); if(S.file===f) S.uri=u; }
      catch(e){ if(S.file===f){ S.line=e.message; S.bad=true; } } finally{ if(S.file===f){ S.busy=false; if(here(spec)) draw(); } } };
    const take=list=>{ const f=list[0]; if(!f) return; if(!okExt(f,EXT)){ S.line=`Choose a supported image file.${S.file?' The current image is unchanged.':''}`; S.bad=true; return draw(); } S.dir='encode'; S.file=f; S.saved=null; encode(); };
    DROPS['img-datauri']=(s,list)=>{ if(s===spec) take(list); };
    // Text the service refuses (422) is the user's to mend: 1.0.190 marked the box and said why under it. Any other
    // failure is the app's, and stays an alert.
    const decode=async()=>{ const c=T.validateDataUriText(S.text); if(!c.ok){ S.line=c.reason; S.bad=true; return draw(); } S.refused='';
      try{ const r=await postForm('/api/data-uri-images',new Blob([JSON.stringify({data_uri:S.text})],{type:'application/json'})), b=await r.blob(), sub=(S.text.match(/^data:image\/([a-z+]+);/)||[])[1]||'bin';
        const o=await saveBlob(b,`decoded-image.${sub==='svg+xml'?'svg':sub}`); S.saved=o.state==='cancelled'?null:o; S.line=o.state==='cancelled'?'Save cancelled.':'Image saved.'; S.bad=false; }
      catch(e){ S.saved=null; if(e.status===422){ S.refused=e.message; S.line=''; S.bad=false; } else { S.line=e.message; S.bad=true; } } if(here(spec)) draw(); };
    const draw=()=>{ if(!here(spec)) return; const enc=S.dir==='encode', f=S.file, c=T.validateDataUriText(S.text), no=!c.ok||!!S.refused;
      const head=`<div class="fields" style="margin-bottom:14px">${fiF.sel('dir','Direction',[['encode','Image to text'],['decode','Text back to image']],S.dir)}</div>`;
      const inner=enc?(!f?`<div class="drop fi-tall" data-drop><span class="di">${ico('code')}</span><div><b>Turn an image into text you can paste into a web page</b><span>${FI_TYPES} · up to 8 MB</span><span style="margin-top:8px"><a class="link acc" data-fi="pick">Choose image…</a></span></div></div>`
          :`<div class="fi-fbar">${thumb(f,40)}<div><b>${esc(f.name)}</b><span class="mono faint">${S.busy?'Encoding image as text…':S.uri?`${esc(S.uri.mime)} · ${S.uri.byte_length} bytes → ${S.uri.data_uri_length} characters of text.`:''}</span></div><a class="link" data-fi="pick" style="margin-left:auto">Change image</a></div>${S.uri?`<textarea class="ta mono fi-uri" readonly aria-label="Data URI">${esc(S.uri.data_uri)}</textarea>`:''}`)
        :`<div class="fld"><label for="fi-uri">Paste the image’s text (a data URI)</label><textarea class="ta mono fi-uri" id="fi-uri" data-fiin="uri" placeholder="data:image/png;base64,…" spellcheck="false"${S.text&&no?' aria-invalid="true"':''}>${esc(S.text)}</textarea><div class="help fi-chk" data-tone="${S.text?(no?'bad':'ok'):''}" aria-live="polite">${esc(c.ok?S.refused||'Looks like an image data URI.':c.reason)}</div></div>`;
      v.innerHTML=`<div class="tool wide fi-tools">${fiShell(spec,t,head+inner+(S.bad?fiErr(S.line):''))}</div>`; hydrate(v); bar(); };
    const bar=()=>{ if(!here(spec)) return; barLinks(); const ok=T.validateDataUriText(S.text).ok, msg=S.saved?savedLine(S.saved,S.line):S.line&&!S.bad?esc(S.line):'Read on this Mac · nothing uploaded';
      if(S.dir==='encode') ownBar(msg,[{l:'Save .txt',dis:!S.uri,fn:paidOr(t,t.n,async()=>{ try{ const o=await saveBlob(new Blob([S.uri.data_uri],{type:'text/plain;charset=utf-8'}),`${base(S.file)}-data-uri.txt`); S.saved=o.state==='cancelled'?null:o; S.line=o.state==='cancelled'?'Save cancelled.':'Text saved.'; S.bad=false; }catch(e){ S.line=e.message; S.bad=true; } draw(); })},
        {l:'Copy text',p:1,dis:!S.uri,fn:paidOr(t,t.n,()=>resultCopy(S.uri.data_uri).then(()=>{ S.saved=null; S.line='Text copied.'; S.bad=false; toast('Text copied.'); bar(); },e=>{ S.line=e.message; S.bad=true; draw(); }))}],S.line&&!S.bad?'ok':'');
      else ownBar(msg,[{l:'Save image',p:1,dis:!ok,fn:paidOr(t,t.n,decode)}],S.line&&!S.bad?'ok':''); };
    fiWire(v,spec,{draw,set:(k,val)=>{ S[k]=val; S.line=''; S.bad=false; S.saved=null; S.refused=''; },
      act:async(k,el)=>{ if(k==='pick'){ if(!askPaid(spec)) return; const l=await pickFiles(EXT,false); if(here(spec)) take(l); return; }
        if(k==='input:uri'){ S.text=el.value; S.line=''; S.bad=false; S.saved=null; S.refused=''; const c=T.validateDataUriText(S.text), h=$('.fi-chk',v); if(h){ h.dataset.tone=S.text?(c.ok?'ok':'bad'):''; h.textContent=c.ok?'Looks like an image data URI.':c.reason; } if(c.ok) el.removeAttribute('aria-invalid'); else el.setAttribute('aria-invalid','true'); bar(); } }});
    draw();
  };

  /* ── Compare images ── */
  const CMODE={side:'Side by side',overlay:'Overlay',diff:'Difference'};
  BESPOKE['img-compare']=(spec,v,t)=>{
    const ts=tstate(spec); if(!ts.rk) ts.rk={a:null,b:null,mode:'side',op:50,th:8,align:'none',res:null,err:'',busy:false,line:'',saved:null};
    const S=ts.rk;
    const compare=async()=>{ if(!S.a||!S.b) return; const gen=S.gen=(S.gen||0)+1; S.busy=true; S.err=''; draw();
      try{ const r=await postForm('/api/image-comparisons',T.buildComparisonForm(S.a,S.b,{alignment:S.align,threshold:S.th})), res=T.parseComparison(await r.json()); if(gen===S.gen) S.res=res; }
      catch(e){ if(gen===S.gen){ S.res=null; S.err=e.message||'Images could not be compared. Check the files and try again.'; } }
      finally{ if(gen===S.gen){ S.busy=false; if(here(spec)) draw(); } } };
    const take=(slot,list)=>{ const f=list[0]; if(!f) return; if(!okExt(f,EXT)){ S.err=`Choose a supported image file.${S[slot]?' The current image is unchanged.':''}`; return draw(); } if(S[slot]) forget(S[slot]); S[slot]=f; S.align='none'; S.res=null; S.saved=null; S.line=''; compare(); };
    DROPS['img-compare']=(s,list)=>{ if(s!==spec) return; if(list.length>1){ take('a',[list[0]]); take('b',[list[1]]); } else take(S.a?'b':'a',list); };
    const draw=()=>{ if(!here(spec)) return; const A=S.a, B2=S.b, R=S.res;
      const pick=(k,l)=>{ const f=S[k]; return f?`<div class="fi-fbar">${thumb(f,34)}<div><b>${k==='a'?'First':'Second'} · ${esc(f.name)}</b><span class="mono faint">${esc(IM.bytesText(f.size))}</span></div><a class="link" data-fi="pick" data-k="${k}" style="margin-left:auto" aria-label="Change the ${k==='a'?'first':'second'} image">Change</a></div>`:`<div class="drop fi-drop2" data-drop><span class="di">${ico('img')}</span><div><b>${l}</b><span>JPEG, PNG, WebP, HEIC and more</span></div><button class="btn" data-fi="pick" data-k="${k}">Choose image…</button></div>`; };
      let view='';
      if(!A||!B2) view='<p class="faint" style="font-size:13px;margin-top:10px">Choose two images to compare them on this device. Up to 64 MB combined.</p>';
      else if(S.busy&&!R) view='<div class="fi-loading"><span class="spin"></span>Comparing…</div>';
      else if(R&&!R.comparable) view=`<div class="errline" role="alert">${ico('info')}<span><b>The images are different sizes.</b> The first is ${R.a.w} × ${R.a.h} and the second is ${R.b.w} × ${R.b.h}. They need the same size to be compared. <a class="link" data-fi="scale">Make the second fit the first</a></span></div>`;
      // changed_bbox is the route's [left, upper, right, lower] (right and lower exclusive), as 1.0.190 read it.
      else if(R){ const tot=R.a.w*R.a.h, pct=((R.changed_ratio||0)*100).toFixed(2), cb=R.changed_bbox, bb=Array.isArray(cb)&&cb.length===4&&cb.every(Number.isInteger)&&cb[2]>cb[0]&&cb[3]>cb[1]?cb:null, img=(src,alt,extra='')=>`<img src="${esc(src)}" alt="${alt}" style="width:100%;height:100%;object-fit:contain;${extra}">`;
        view=`<div class="ttabs" role="tablist" style="margin-top:14px">${Object.entries(CMODE).map(([k,l])=>`<button role="tab" aria-selected="${k===S.mode}" data-fk="mode" data-v="${k}">${l}</button>`).join('')}</div>
          ${S.mode==='side'?`<div class="fi-figs">${[A,B2].map((f,i)=>`<figure class="fi-fig"><div class="fi-figbox" style="aspect-ratio:${R.a.w}/${R.a.h}">${img(urlOf(f),`Image ${i?'B':'A'}`)}</div><figcaption>${i?'Second':'First'} · ${esc(f.name)}</figcaption></figure>`).join('')}</div>`
          :S.mode==='overlay'?`<div class="fi-figbox fi-ov" style="aspect-ratio:${R.a.w}/${R.a.h};position:relative">${img(urlOf(A),'Image A')}<div style="position:absolute;inset:0;opacity:${S.op/100}">${img(urlOf(B2),'Image B')}</div></div><div class="fields" style="margin-top:12px"><div class="fld"><label>How much of the second picture shows</label><div class="rng"><input type="range" min="0" max="100" value="${S.op}" data-fk="op" aria-label="How much of the second picture shows"><output>${S.op}%</output></div></div></div>`
          :`<div class="fi-figbox" style="aspect-ratio:${R.a.w}/${R.a.h}">${R.difference_png?img(R.difference_png,'Difference map'):''}</div>
            <div class="fields" style="margin-top:12px"><div class="fld"><label>Ignore small color changes</label><div class="rng"><input type="range" min="0" max="255" value="${S.th}" data-fk="th" aria-label="Ignore small color changes"><output>${fiPct(S.th)}</output></div><div class="help">Higher skips more of the small changes, such as the ones saving a JPEG makes.</div></div></div>
            ${R.changed_pixels?`<div class="stats" style="margin-top:12px"><div><span>of the picture changed</span><b>${pct}%</b></div><div><span>dots changed, of ${tot.toLocaleString()}</span><b>${R.changed_pixels.toLocaleString()}</b></div><div><span>biggest color change</span><b>${R.max_channel_delta==null?'—':fiPct(R.max_channel_delta)}</b></div></div>${bb?`<p class="faint" style="font-size:12.5px;margin-top:8px">All the changes fit in an area of ${bb[2]-bb[0]} × ${bb[3]-bb[1]}, starting ${bb[0]} from the left and ${bb[1]} from the top.</p>`:''}`:`<p class="muted" style="margin-top:12px">No change found with this setting. Both pictures are ${R.a.w} × ${R.a.h}.</p>`}
            <div class="rnote" style="border-radius:10px;margin-top:10px">${ico('info')}<span>This compares the pictures dot by dot. It can’t say whether they look the same to a person.</span></div>`}`; }
      setHtml(v,`<div class="tool wide fi-tools">${fiShell(spec,t,`<div class="pair">${pick('a','First image')}${pick('b','Second image')}</div>${view}${fiErr(S.err)}`)}</div>`); hydrate(v); barLinks();
      const mm=R&&!R.comparable;
      ownBar(mm?'Waiting for a choice.':S.saved?savedLine(S.saved):S.line?esc(S.line):'Not kept in Activity.',[{l:'Save difference image',p:1,dis:!R||mm||!R.difference_png,fn:paidOr(t,t.n,async()=>{
        try{ const o=await saveBlob(T.dataUriToBlob(S.res.difference_png),`${base(S.a)}-vs-${base(S.b)}-difference.png`); S.saved=o.state==='cancelled'?null:o; S.line=o.state==='cancelled'?'Save cancelled.':''; }catch(e){ S.line=e.message||'The difference image could not be saved.'; } draw(); })}],S.saved?'ok':''); };
    fiWire(v,spec,{draw,
      set:(k,val)=>{ if(k==='mode'){ S.mode=val; return; } if(k==='op'){ S.op=+val; const o=$('.fi-ov>div',v), out=$('output',v); if(o) o.style.opacity=val/100; if(out) out.textContent=val+'%'; return; }
        if(k==='th'){ S.th=+val; const out=$('output',v); if(out) out.textContent=fiPct(val); clearTimeout(S.tt); S.tt=setTimeout(()=>{ S.saved=null; compare(); },250); } },
      act:async(k,el)=>{ if(k==='pick'){ if(!askPaid(spec)) return; const l=await pickFiles(EXT,false); if(here(spec)) take(el.dataset.k,l); return; } if(k==='scale'){ S.align='scale-b-to-a'; S.mode='diff'; compare(); } }});
    draw(); if(S.a&&S.b&&!S.res&&!S.busy) compare();
  };

  /* ── Image to text: 1.0.190's one client for POST /api/image-texts (Apple Vision first) ── */
  const READERS={vision:'Apple Vision',rapidocr:'the built-in OCR',tesseract:'Tesseract'};
  const RT={file:null,res:null,busy:false,err:'',text:'',line:'',saved:null};
  async function readText(spec,f){
    if(!okExt(f,EXT_TEXT)){ RT.err=`Choose a supported image file.${RT.file?' The current image is unchanged.':''}`; if(RT.draw) RT.draw(); return; }
    if(RT.file) forget(RT.file); Object.assign(RT,{file:f,res:null,busy:true,err:'',text:'',line:'',saved:null}); if(RT.draw) RT.draw();
    try{ const r=await OCR.readImageText(f,(...a)=>window.fetch(...a)); if(RT.file!==f) return; RT.res=r; RT.text=r.text; }
    catch(e){ if(RT.file!==f) return; RT.err=e.message||OCR.FAILED; }
    finally{ if(RT.file===f){ RT.busy=false; if(RT.draw) RT.draw(); } }
  }
  // A pasted or dropped image (1.0.190 imageFromTransfer): an image file, named by its type when it has no name.
  function imageFrom(transfer){
    const f=[...(transfer&&transfer.files||[])].find(x=>/^image\//.test(x.type)||/\.(heic|heif)$/i.test(x.name||'')); if(!f) return null;
    if(f.name&&/\.[a-z0-9]+$/i.test(f.name)) return f;
    return new File([f],`pasted-image.${{'image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/tiff':'tiff','image/bmp':'bmp'}[f.type]||'png'}`,{type:f.type});
  }
  document.addEventListener('paste',e=>{ const s=st.spec; if(!(st.view==='tool'&&s&&s.custom==='img-text')) return; const a=document.activeElement;
    if(a&&(a.isContentEditable||['INPUT','TEXTAREA'].includes(a.tagName))) return; const f=imageFrom(e.clipboardData); if(!f) return; e.preventDefault(); if(askPaid(s)) readText(s,f); });
  BESPOKE['img-text']=(spec,v,t)=>{
    DROPS['img-text']=(s,list)=>{ if(s!==spec) return; const f=imageFrom({files:list}); if(f) readText(s,f); else { RT.err='Choose a supported image file.'; if(RT.draw) RT.draw(); } };
    const draw=()=>{ if(!here(spec)) return; const f=RT.file, r=RT.res;
      const inner=!f?`<div class="drop fi-tall" data-drop><span class="di">${ico('scan')}</span><div><b>Read the text in a screenshot, photo or scan on this Mac. Drop an image or paste one (⌘V).</b><span>JPEG, PNG, WebP, BMP, TIFF, GIF or HEIC · up to 64 MB</span><span style="margin-top:8px"><a class="link acc" data-fi="pick">Choose image…</a></span></div></div>${fiErr(RT.err)}`
        :`<div class="fi-two fi-ocr"><div class="card"><h2>${esc(f.name)} <a class="link" data-fi="pick" style="float:right;font-weight:400">Change image</a></h2><div class="fi-figbox" style="aspect-ratio:${r?`${r.width}/${r.height}`:'16/10'}"><img src="${urlOf(f)}" alt="The image being read" style="width:100%;height:100%;object-fit:contain"></div></div>
          <div class="fld"><label for="fi-ocrt">Recognised text</label><textarea class="ta" id="fi-ocrt" rows="12" data-fiin="text" ${r?r.lines.length?'':'readonly':'disabled'} placeholder="${RT.busy?'Reading text…':r&&!r.lines.length?'No text found':''}" spellcheck="false">${esc(RT.text)}</textarea>${fiErr(RT.err)}</div></div>`;
      v.innerHTML=`<div class="tool wide fi-tools">${fiShell(spec,t,inner)}</div>`; hydrate(v); bar(); };
    const bar=()=>{ if(!here(spec)) return; const r=RT.res, ok=!!(r&&RT.text.trim()); barLinks();
      const s=RT.busy?'<span class="spin"></span>Reading text…':RT.saved?savedLine(RT.saved):RT.line?esc(RT.line):r&&!r.lines.length?'No text found in this image.':ok?esc(`${OCR.summary(r)} · read on this Mac with ${READERS[r.engine]}`):RT.err&&RT.file?esc(RT.err):'Read on this Mac · nothing is uploaded';
      ownBar(s,[{l:'Download .txt',dis:!ok,fn:paidOr(t,t.n,async()=>{ try{ const o=await saveBlob(new Blob([RT.text],{type:'text/plain;charset=utf-8'}),`${base(RT.file)}-text.txt`); RT.saved=o.state==='cancelled'?null:o; RT.line=o.state==='cancelled'?'Save cancelled.':''; }catch(e){ RT.saved=null; RT.line=e.message; } bar(); })},
        {l:'Copy text',p:1,dis:!ok,fn:paidOr(t,t.n,()=>resultCopy(RT.text).then(()=>{ RT.saved=null; RT.line='Text copied.'; toast('Text copied.'); bar(); },e=>{ RT.line=e.message; bar(); }))}],ok||RT.saved?'ok':RT.err&&RT.file?'bad':''); };
    RT.draw=draw;
    fiWire(v,spec,{draw,set:()=>{},act:async(k,el)=>{ if(k==='pick'){ if(!askPaid(spec)) return; const l=await pickFiles(EXT_TEXT,false); if(l[0]&&here(spec)) readText(spec,l[0]); return; } if(k==='input:text'){ RT.text=el.value; RT.line=''; RT.saved=null; bar(); } }});
    draw();
  };

  /* ══ QR code (assets/officekit-qr.js): the developer route draws black on white; color and logo are applied here ══ */
  const RQ={};
  const qrReset=()=>Object.assign(RQ,{kind:'link',values:{},security:'WPA',size:'medium',color:'black',save:'png',logo:null,logoUrl:'',png:null,token:(RQ.token||0)+1,err:'',line:'',bad:false,saved:null,wifi:'',has:false});
  qrReset();
  const label=(list,key)=>(list.find(x=>x[0]===key)||list[0])[1];
  const keyOf=(list,l)=>(list.find(x=>x[1]===l)||list[0])[0];
  const HELP={link:'Point a phone camera at it to open the link.',wifi:'Point a phone camera at it to join. The password is not saved anywhere.',text:'Point a phone camera at it to read the text.',contact:'Needs a name, phone or email.',email:'Point a phone camera at it to write the email.'};
  const loadImage=src=>new Promise((res,rej)=>{ const i=new Image(); i.onload=()=>res(i); i.onerror=()=>rej(Error('The image could not be drawn.')); i.src=src; });
  // 1.0.190 paint: modules darker than middle grey take the color; a logo sits on a white square in the middle.
  async function qrPaint(b64,hex,logoUrl){
    const img=await loadImage(`data:image/png;base64,${b64}`), c=document.createElement('canvas'); c.width=img.width; c.height=img.height; const x=c.getContext('2d'); x.drawImage(img,0,0);
    if(hex!=='#000000'){ const d=x.getImageData(0,0,c.width,c.height), r=parseInt(hex.slice(1,3),16), g=parseInt(hex.slice(3,5),16), b=parseInt(hex.slice(5,7),16);
      for(let i=0;i<d.data.length;i+=4) if(d.data[i]<128){ d.data[i]=r; d.data[i+1]=g; d.data[i+2]=b; } x.putImageData(d,0,0); }
    if(logoUrl){ const logo=await loadImage(logoUrl), box=Math.round(c.width*0.22), at=Math.round((c.width-box)/2), pad=Math.round(box*0.12);
      x.fillStyle='#ffffff'; x.fillRect(at-pad,at-pad,box+2*pad,box+2*pad); const s=Math.min(box/logo.width,box/logo.height), w=logo.width*s, h=logo.height*s; x.drawImage(logo,at+(box-w)/2,at+(box-h)/2,w,h); }
    return c;
  }
  const qrText=()=>QR.payload(RQ.kind,RQ.values,RQ.security);
  async function qrUpdate(){
    const token=++RQ.token, text=qrText(); RQ.png=null; RQ.url='';
    if(!text){ RQ.err=''; qrPaintBox(); return; }
    try{ const req=DS.qrRequest({payload:text,errorCorrection:QR.errorCorrection(!!RQ.logoUrl),sizePx:QR.sizePx(RQ.size),format:'png'});
      const data=DS.parseQrResponse(await DS.postJson(req.path,req.body,DS.MESSAGES.qr)), c=await qrPaint(data.data,QR.colourHex(RQ.color),RQ.logoUrl);
      if(token!==RQ.token) return; RQ.png=await new Promise((res,rej)=>c.toBlob(b=>b?res(b):rej(Error('The image could not be made.')),'image/png')); RQ.url=c.toDataURL('image/png'); RQ.err=''; }
    catch(e){ if(token!==RQ.token) return; RQ.err=(e&&e.message)||DS.MESSAGES.qr; }
    qrPaintBox();
  }
  let qrPaintBox=()=>{};
  BESPOKE.qr=(spec,v,t)=>{
    const V=RQ.values;
    const txt=(k,l,ph,type)=>fiF.text(k,l,V[k],{ph,max:2953,type});
    const draw=()=>{ if(!here(spec)) return; const kind=RQ.kind;
      let f='';
      if(kind==='link') f=txt('url','Link','https://example.com');
      if(kind==='wifi') f=txt('ssid','Network name','Studio-5G')+(RQ.wifi?`<p class="fi-under"><a class="link" data-fi="net">Use this Mac's network</a></p>`:'')+txt('password','Password','','password')+fiF.sel('security','Security',QR.SECURITY.map(x=>[x[0],x[1]]),RQ.security);
      if(kind==='text') f=`<div class="fld fi-wide"><label>Text</label><textarea class="ta" data-fk="text" maxlength="2953" placeholder="Type or paste text" aria-label="Text" style="min-height:90px">${esc(V.text||'')}</textarea></div>`;
      if(kind==='contact') f=txt('name','Name','Ada Lovelace')+txt('phone','Phone','+44 20 7946 0000')+txt('email','Email','ada@example.com')+txt('company','Company','');
      if(kind==='email') f=txt('to','To','name@example.com')+txt('subject','Subject','')+`<div class="fld fi-wide"><label>Message</label><textarea class="ta" data-fk="body" maxlength="2953" aria-label="Message" style="min-height:80px">${esc(V.body||'')}</textarea></div>`;
      v.innerHTML=`<div class="tool wide" style="max-width:900px"><p class="lede">${esc(spec.lede)}</p><div class="fi-two fi-qr"><div><div class="card">${fiF.seg('kind','What the code holds',QR.KINDS.map(x=>x[1]),label(QR.KINDS,kind))}<div class="fields" style="margin-top:10px">${f}</div><p class="help" style="font-size:12px;color:var(--ink-3);margin-top:6px">${esc(HELP[kind])}</p></div>
        <div class="card"><div class="fields">${fiF.sel('size','Size',QR.SIZES.map(([k,l,px])=>[k,`${l} ${px} px`]),RQ.size)}${fiF.sel('color','Color',QR.COLOURS.map(x=>[x[0],x[1]]),RQ.color)}${fiF.sel('save','Save as',[['png','PNG'],['svg','SVG']],RQ.save)}</div>
        <p style="margin-top:10px;font-size:13px">${RQ.logo?`${esc(RQ.logo)} in the centre · error correction H · <a class="link" data-fi="logo">Remove logo</a>`:`<a class="link" data-fi="logo">Add a logo…</a> <span class="faint">PNG, JPEG, SVG or WebP up to 1 MB</span>`}</p></div>${RQ.bad?fiErr(RQ.line):''}</div>
        <div class="card fi-qrv" id="fi-qrv"></div></div>${RQ.logo?'<p class="faint" style="font-size:12px;margin-top:10px">A logo covers the middle of the code, so the code uses the strongest error correction (H).</p>':''}</div>`;
      hydrate(v); qrPaintBox(); };
    qrPaintBox=()=>{ if(!here(spec)) return; const el=$('#fi-qrv',v); if(!el) return; const px=QR.sizePx(RQ.size), ready=!!RQ.png;
      el.innerHTML=ready?`<img src="${RQ.url}" alt="QR code" style="width:100%;max-width:300px;image-rendering:pixelated;display:block;margin:auto"><p class="mono faint" style="font-size:12px;margin-top:10px">${px} × ${px} px · error correction ${QR.errorCorrection(!!RQ.logoUrl)}</p>`
        :`<div class="fi-empty">${ico('qr')}<span>${esc(RQ.err||'Fill in the fields to see the code.')}</span></div>`;
      hydrate(el); barLinks();
      ownBar(RQ.saved?savedLine(RQ.saved):RQ.line&&!RQ.bad?esc(RQ.line):RQ.err?esc(RQ.err):ready?'Updates as you type':'Fill in the fields to see the code.',[
        {l:'Copy image',dis:!ready,fn:async()=>{ try{ if(!navigator.clipboard||!navigator.clipboard.write||typeof ClipboardItem!=='function') throw Error(); await navigator.clipboard.write([new ClipboardItem({'image/png':RQ.png})]); RQ.saved=null; RQ.line='Image copied. Paste it into a document.'; RQ.bad=false; toast(RQ.line); }catch(_){ RQ.line='Could not copy the image. Use Save instead.'; RQ.bad=true; } draw(); }},
        {l:`Save ${RQ.save.toUpperCase()}`,p:1,dis:!ready,fn:async()=>{ const text=qrText(); if(!text) return;
          try{ let blob, name;
            if(RQ.save==='svg'){ const req=DS.qrRequest({payload:text,errorCorrection:QR.errorCorrection(!!RQ.logoUrl),sizePx:QR.sizePx(RQ.size),format:'svg'}), d=DS.parseQrResponse(await DS.postJson(req.path,req.body,DS.MESSAGES.qr));
              blob=new Blob([QR.styleSvg(d.data,QR.colourHex(RQ.color),RQ.logoUrl)],{type:'image/svg+xml'}); name='qr-code.svg'; }
            else { blob=RQ.png; name='qr-code.png'; }
            const o=await saveBlob(blob,name); RQ.saved=o.state==='cancelled'?null:o; RQ.line=o.state==='cancelled'?'Save cancelled.':o.state==='saved'?'':`Saved ${name}.`; RQ.bad=false; }
          catch(e){ RQ.line=(e&&e.message)||'The file could not be saved.'; RQ.bad=true; } draw(); }}],RQ.saved||(RQ.line&&!RQ.bad)?'ok':RQ.err||RQ.bad?'bad':''); };
    const schedule=()=>{ RQ.saved=null; RQ.line=''; RQ.bad=false; clearTimeout(RQ.qt); RQ.qt=setTimeout(qrUpdate,150); };
    fiWire(v,spec,{draw,
      set:(k,val,big)=>{ if(k==='kind'){ RQ.kind=keyOf(QR.KINDS,val); schedule(); return; }
        if(['size','color','security','save'].includes(k)){ RQ[k]=val; if(k==='save') qrPaintBox(); else schedule(); return; }
        V[k]=val; schedule(); },
      act:k=>{ if(k==='net'){ V.ssid=RQ.wifi; draw(); schedule(); const p=$('[data-fk="password"]',v); if(p) p.focus(); return; }
        if(k==='logo'){ if(RQ.logo){ RQ.logo=null; RQ.logoUrl=''; draw(); schedule(); return; }
          pickFiles(['.png','.jpg','.jpeg','.svg','.webp'],false).then(([file])=>{ if(!file||!here(spec)) return;
            if(!/^image\/(png|jpeg|svg\+xml|webp)$/.test(file.type)||file.size>1048576){ RQ.line='Choose a PNG, JPEG, SVG or WebP logo up to 1 MB.'; RQ.bad=true; return draw(); }
            const rd=new FileReader(); rd.onload=()=>{ RQ.logo=file.name; RQ.logoUrl=String(rd.result); RQ.line=''; RQ.bad=false; draw(); schedule(); }; rd.onerror=()=>{ RQ.line='The logo could not be read.'; RQ.bad=true; draw(); }; rd.readAsDataURL(file); }); } }});
    draw(); if(qrText()&&!RQ.png) schedule();
  };
  // The Wi-Fi name is offered only when macOS already lets the app read it (1.0.190 probeNetwork); no prompt.
  async function qrProbe(){ RQ.wifi=''; try{ const n=await invoke('current_wifi_name'); if(typeof n==='string'&&n.trim()&&n.length<=32) RQ.wifi=n.trim(); }catch(_){ /* not allowed or not on Wi-Fi */ }
    if(RQ.wifi&&st.spec&&st.spec.custom==='qr'&&RQ.kind==='wifi'&&st.view==='tool') BESPOKE.qr(st.spec,$('#v-tool'),BYID[st.spec.id]); }

  /* ══ Convert a picture, laid out for one SVG (owner approval 2026-12-25, mock images-convert-svg) ══
     1.0.190 drew an SVG in the web view and sent the PNG to /api/convert/image. The same code draws it here
     (OfficeKitSvgCode, cut from legacy/index.html by the build). An SVG is untrusted: the page hands the chosen file to
     that code and gets a PNG back; it never reads the file, never puts it into the window, and shows only the PNG.
     One SVG at a time; the photo page is untouched and takes over again when photos arrive. */
  const SV=OfficeKitSvgCode, SVG_ID='image_converter', PHOTO_LEDE=SPECS[SVG_ID]&&SPECS[SVG_ID].lede;
  const RS={on:false,file:null,png:null,url:'',w:0,h:0,loading:false,fmt:IM.SVG_DEFAULT,busy:false,saved:null,line:'',bad:false,soft:false,refused:'',gen:0,draw:null,tt:0};
  const svgHere=()=>st.view==='tool'&&!!st.spec&&st.spec.id===SVG_ID;
  // The page is the photo page or the SVG layout, and its heading says which.
  function svgMode(on){ RS.on=on; if(SPECS[SVG_ID]) SPECS[SVG_ID].lede=on?IM.SVG_LEDE:PHOTO_LEDE; }
  function svgClear(){ RS.gen+=1; if(RS.url) URL.revokeObjectURL(RS.url); Object.assign(RS,{file:null,png:null,url:'',w:0,h:0,loading:false,busy:false,saved:null,line:'',bad:false,soft:false}); }
  // Draws the layout again; `whole` when the page was the photo page until now (its heading changes too).
  const svgShow=whole=>{ if(!svgHere()) return; if(whole||!RS.draw||!$('#v-tool .ok-svg')) openTool(SVG_ID,true); else RS.draw(); };
  // The file is at fault, not the app: back to the drop zone, the reason once as a toast and in a line that stays.
  function svgRefuse(r){
    svgClear(); RS.refused=r.line; if(!svgHere()) return; svgShow();
    const t=$('#toast'); t.setAttribute('role','alert'); toast(r.toast); clearTimeout(RS.tt); RS.tt=setTimeout(()=>t.setAttribute('role','status'),2300);
  }
  // A chosen file: drawn once for the preview, and that PNG is the one that is converted.
  async function svgTake(file){
    svgClear(); svgMode(true); RS.refused=''; const gen=RS.gen, whole=!$('#v-tool .ok-svg');
    Object.assign(RS,{file,loading:true}); svgShow(whole);
    try{
      if(!IM.SVG_NAME.test(file.name)||!file.size) throw Error(IM.SVG_INVALID);
      const png=await SV.rasterize(file), size=IM.pngSize(new Uint8Array(await png.slice(0,24).arrayBuffer())); if(gen!==RS.gen) return;
      Object.assign(RS,{png,url:URL.createObjectURL(png),w:size?size[0]:0,h:size?size[1]:0});
    }catch(e){ if(gen!==RS.gen) return; const r=IM.svgRefusal(e&&e.message,file.name); if(r) return svgRefuse(r); /* drawn again at the press */ }
    RS.loading=false; svgShow();
  }
  // One SVG handed over as a selection (the tool choice, Choose files…, a drop on the window): its bytes are read once.
  // false: not one SVG, so the photo page takes the selection.
  async function svgFromSelection(selection,owned){
    let f;
    try{ const page=await (await api(`/api/file-selections/${encodeURIComponent(selection.id)}?offset=0&limit=2`)).json(); if(!IM.svgOnly(page.files)||page.hasMore) return false; f=page.files[0]; }
    catch(_){ return false; }
    svgClear(); svgMode(true); RS.refused=''; const gen=RS.gen, whole=!$('#v-tool .ok-svg');
    Object.assign(RS,{file:{name:f.name,size:f.size_bytes},loading:true}); svgShow(whole);
    try{
      if(!(f.size_bytes<=IM.SVG_LIMITS.bytes)) return svgRefuse(IM.svgRefusal('SVG files must be smaller than 10 MiB.',f.name)), true;
      const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${encodeURIComponent(selection.id)}/files/${encodeURIComponent(f.id)}/content`),{cache:'no-store'});
      if(!r.ok) throw Error(); const file=new File([await r.blob()],f.name,{type:'image/svg+xml'}); if(gen!==RS.gen) return true;
      await svgTake(file);
    }catch(_){ if(gen===RS.gen) svgRefuse(IM.svgRefusal(IM.SVG_INVALID,f.name)); }
    finally{ if(owned) dropSelection(selection.id); }
    return true;
  }
  async function svgConvert(){
    const f=RS.file, fmt=RS.fmt, gen=RS.gen; if(!f||RS.busy||RS.loading) return;
    Object.assign(RS,{busy:true,saved:null,line:'',bad:false}); svgShow();
    try{
      let png=RS.png;
      if(!png){ try{ png=await SV.rasterize(f); }catch(e){ if(gen===RS.gen) svgRefuse(IM.svgRefusal(e&&e.message,f.name)||IM.svgRefusal(IM.SVG_INVALID,f.name)); return; } }
      const form=new FormData(); form.append('target_format',fmt); form.append('file',png,png.name);
      const r=await postForm('/api/convert/image',form), b=await r.blob(); if(gen!==RS.gen) return;
      const o=await saveBlob(b,IM.svgOutName(f.name,fmt)); if(gen!==RS.gen) return;
      RS.saved=o.state==='cancelled'?null:o; RS.line=o.state==='cancelled'?'Save cancelled.':'';
    }catch(e){ if(gen!==RS.gen) return; RS.line=(e&&e.message)||'The picture could not be converted. Try again.'; RS.bad=true; RS.soft=e&&e.status>=400&&e.status<500; }
    finally{ if(gen===RS.gen){ RS.busy=false; svgShow(); } }
  }
  function svgPage(spec,v,t){
    const bar=()=>{ if(!here(spec)||!RS.on) return; barLinks();
      ownBar(RS.busy?'<span class="spin"></span>Converting…':RS.saved?savedLine(RS.saved):RS.line&&!RS.bad?esc(RS.line):RS.file?'A new file is saved. The SVG stays as it is.':'Choose an SVG to begin.',
        [{l:`Convert to ${IM.svgLabel(RS.fmt)}`,p:1,kc:['⌘','↩'],dis:!RS.file||RS.loading||RS.busy,fn:paidOr(t,t.n,svgConvert)}],RS.saved?'ok':''); };
    const draw=()=>{ if(!here(spec)||!RS.on) return; const f=RS.file, note=IM.svgWhiteNote(RS.fmt), size=RS.w?` · ${RS.w} × ${RS.h}`:'', at=document.activeElement, held=at&&v.contains(at)&&at.dataset.fk==='fmt';
      const inner=!f?`<div class="drop fi-tall" data-drop><span class="di">${ico('img')}</span><div><b>Drop an SVG here, or choose one</b><span>One file · up to 10 MB · up to 8,192 px on a side</span><span style="margin-top:8px"><a class="link acc" data-fi="pick">Choose file…</a></span></div></div>${RS.refused?`<div class="errline" role="status" aria-live="assertive">${ico('info')}<span>${esc(RS.refused)}</span></div>`:''}`
        :`<div class="fi-fbar">${RS.url?`<img src="${RS.url}" alt="" style="width:40px;height:40px;border-radius:6px;object-fit:contain;flex:none">`:ico('img')}<div><b>${esc(f.name)}</b><span class="mono faint">${esc(IM.bytesText(f.size))}${size}</span></div><a class="link" data-fi="pick" style="margin-left:auto;flex:none">Change file</a></div>
         <div class="card" style="margin-top:12px"><h2>Save as</h2><div class="seg" role="group" aria-label="Save as" style="width:max-content;max-width:100%">${IM.SVG_FORMATS.map(([k,l])=>`<button aria-pressed="${k===RS.fmt}" data-fk="fmt" data-v="${k}" tabindex="0">${l}</button>`).join('')}</div>${note?`<div class="rnote" role="note" style="border-radius:10px;margin-top:10px">${ico('info')}<span>${esc(note)}</span></div>`:''}
         <p class="help" style="margin-top:10px;font-size:12.5px;color:var(--ink-3)">Drawn on this Mac at the size the file gives. Anything the file links to from elsewhere is not loaded.</p></div>
         <div class="card" style="margin-top:12px"><h2 style="overflow-wrap:anywhere">${esc(f.name)}${size}</h2>${RS.loading?'<div class="fi-loading"><span class="spin"></span>Preparing the preview…</div>'
           :RS.url?`<figure class="fi-fig"><div class="fi-figbox wsurface" style="height:240px;justify-content:center"><img src="${RS.url}" alt="Preview of ${esc(f.name)}" style="height:100%;width:auto;max-width:100%;object-fit:contain"></div><figcaption>The squares show where the drawing is see-through.</figcaption></figure>`
           :'<p class="faint" style="font-size:13px">No preview for this file. You can still convert it.</p>'}</div>
         ${RS.bad?(RS.soft?`<div class="errline" role="status" aria-live="assertive">${ico('info')}<span>${esc(RS.line)}</span></div>`:fiErr(RS.line)):''}`;
      v.innerHTML=`<div class="tool wide fi-tools ok-svg">${fiShell(spec,t,inner)}</div>`; hydrate(v); bar();
      if(held){ const b=$(`[data-fk="fmt"][data-v="${RS.fmt}"]`,v); if(b) b.focus(); } };
    RS.draw=draw;
    fiWire(v,spec,{draw,
      set:(k,val)=>{ if(k==='fmt'&&IM.SVG_FORMATS.some(x=>x[0]===val)){ RS.fmt=val; RS.saved=null; RS.line=''; RS.bad=false; } },
      act:async k=>{ if(k!=='pick'||!askPaid(spec)) return; const l=await pickFiles(['.svg'],false); if(l[0]&&here(spec)) svgTake(l[0]); }});
    draw();
  }
  // One page, two layouts: the photo page, or the layout for one SVG. While the SVG is on screen the photo page's
  // own redraws (a preview or an estimate still on its way) leave the window alone.
  const batchPage=BESPOKE['img-batch'];
  BESPOKE['img-batch']=(spec,v,t)=>{ if(RS.on&&spec.id===SVG_ID){ RB.draw=null; return svgPage(spec,v,t); } return batchPage(spec,v,t); };
  const batchBar_photos=batchBar;
  batchBar=function(){ if(RS.on&&svgHere()) return; return batchBar_photos(); };
  // A selection that is one SVG goes to the SVG layout (Convert a picture only); anything else is the photo page's.
  const batchAccept_photos=batchAccept;
  batchAccept=async function(selection,owned){
    if(svgHere()){
      if(await svgFromSelection(selection,owned)) return true;
      if(RS.on&&svgHere()){ svgClear(); RS.refused=''; svgMode(false); openTool(SVG_ID,true); }
    }
    return batchAccept_photos(selection,owned);
  };
  // A file dropped on the page outside the desktop app: the SVG layout takes it; the photo page says what it needs.
  const dropPhotos=DROPS['img-batch'];
  DROPS['img-batch']=(s,list)=>{ if(s.id===SVG_ID&&(RS.on||IM.svgOnly(list))) svgTake(list[0]); else dropPhotos(s,list); };
  // Opened for one SVG from the tool choice: the layout is there at once, and the file follows. Opened any other way,
  // it is the photo page.
  function svgOpen(){
    const set=st.intake, on=set&&st.fromIntake===SVG_ID&&typeof set.selection==='string'&&!set._takenBy?set.files.filter(x=>x.on&&x.id):null;
    svgClear(); RS.refused=''; RS.fmt=IM.SVG_DEFAULT; svgMode(!!on&&IM.svgOnly(on));
    if(RS.on) Object.assign(RS,{file:{name:on[0].name,size:on[0].bytes},loading:true});
  }

  /* ── open, leaving: pages open as 1.0.190 did; QR forgets what was typed (and the Wi-Fi password) on every visit ── */
  const openTool_img=openTool;
  openTool=function(id,rerender){
    const spec=SPECS[id], fresh=spec&&st.spec!==spec;
    if(fresh&&spec.custom==='qr'){ qrReset(); qrProbe(); }
    if(st.spec&&st.spec.custom==='qr'&&fresh) qrReset();
    if(fresh&&id===SVG_ID) svgOpen(); else if(fresh&&(RS.on||RS.file)){ svgClear(); svgMode(false); } // another tool: the drawing is let go
    if(fresh&&BATCH.has(id)) batchOpen(spec);
    const r=openTool_img.apply(this,arguments);
    // An SVG the tool choice promised and could not hand over is said in the SVG layout's own words.
    const lost=()=>RS.on&&RS.loading&&svgHere()&&!svgRefuse(IM.svgRefusal(IM.SVG_INVALID,RS.file.name));
    if(fresh&&BATCH.has(id)) intakeSelection(id).then(x=>{ if(x) batchAccept(x.selection,x.owned); else lost(); }).catch(e=>{ if(!lost()) batchSay(e.message,'bad'); });
    return r;
  };
  const show_img=show;
  show=function(view){ if(view!=='tool'&&st.spec&&st.spec.custom==='qr') qrReset(); return show_img.apply(this,arguments); };
}
