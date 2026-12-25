/* ── Media Toolkit (Phase D4): Prepare runs 1.0.190's media jobs in the prototype's markup. Files come from the native
   picker, a drop on the window (the shell's media drop target, NB.media) or the tool choice; the operations, their
   settings and their availability come from /api/media-capabilities; jobs, progress, cancel and the per-file results
   are /api/media-jobs; each copy is read from /api/media-artifacts and saved through the native save panel. The tool
   choice lists only the media operations this Mac can run (Phase C ruling 9). Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const MC=OfficeKitMediaCode, M=OfficeKitMedia;
  const nativeInvoke=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const here=()=>st.view==='tool'&&st.spec&&st.spec.custom==='media-toolkit';
  const clone=x=>JSON.parse(JSON.stringify(x));
  async function api(path,init,fallback){
    let r; try{ r=await window.fetch(OfficeKitApi.url(path),init); }catch(_){ throw Error('OfficeKit could not reach its local service. Try again.'); }
    if(!r.ok){ let d; try{ d=(await r.json()).detail; }catch(_){ /* no body */ } const e=Error(typeof d==='string'?d:(fallback||'The media job could not be completed.')); e.status=r.status; throw e; }
    return r;
  }
  const json=(path,body,method='POST')=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const release=id=>{ if(id) api(`/api/file-selections/${encodeURIComponent(id)}`,{method:'DELETE'}).catch(()=>{}); };

  const R={caps:null,capsErr:'',loading:null,defaults:{},files:[],selections:[],kind:'image',opId:'',options:{},drafts:{},adv:false,panel:false,
    link:null,staged:null,url:'',linkOpen:false,linkMsg:'',linkBad:false,checking:false,watermark:null,wmMsg:'',wmBad:false,
    running:false,jobId:null,items:[],retained:[],sent:null,finished:false,saves:new Map(),status:'',tone:'',progress:'',latest:'',tab:'Prepare',pendingOp:'',dropOn:null,pipe:null};
  const ops=()=>M.operations(R.caps);
  const op=id=>M.operation(R.caps,id);
  const kindOfFile=f=>M.kindOf(MC,f.name);
  const checked=()=>R.files.filter(f=>f.checked!==false);
  const batchKinds=()=>MC.kinds.filter(k=>R.files.some(f=>kindOfFile(f)===k));
  const say=(text,tone)=>{ R.status=text; R.tone=tone||''; if(R.draw) R.draw(); };

  // 1.0.190 init: the capabilities and the saved local defaults, once. The intake's media rows come from the same answer.
  function loadCaps(){
    if(R.caps) return Promise.resolve(R.caps);
    if(!R.loading) R.loading=(async()=>{
      try{ const caps=await (await api('/api/media-capabilities')).json(); if(!caps||!Array.isArray(caps.media)) throw Error('Operation availability could not be loaded.');
        R.caps=caps; MC.setCapabilities(caps); R.capsErr='';
        try{ const saved=await (await api('/api/media-operation-defaults')).json(); R.defaults=saved&&typeof saved==='object'&&!Array.isArray(saved)?Object.fromEntries(Object.entries(saved).filter(([id,o])=>MC.validLocalDefault(id,o))):{}; }
        catch(_){ R.defaults={}; }
        if(!R.opId) selectKind(R.kind,true);
        addIntakeRows();
      }catch(e){ R.capsErr=e.message||'Operation availability could not be loaded.'; }
      finally{ R.loading=null; if(here()&&R.draw) R.draw(); }
      return R.caps; })();
    return R.loading;
  }

  /* ── the operation on screen: a task per kind, its settings remembered per kind (1.0.190 kindDrafts) ── */
  const startOptions=id=>clone(R.defaults[id]||MC.defaults[id]||{});
  function remember(){ if(R.opId) R.drafts[R.kind]={opId:R.opId,options:clone(R.options)}; }
  function setOp(id,fresh){ if(!fresh) remember(); R.opId=id; const d=R.drafts[R.kind]; R.options=d&&d.opId===id?clone(d.options):startOptions(id); R.finished=false; R.jsonBad=false; }
  function selectKind(kind,fresh){
    if(!fresh) remember(); R.kind=kind; R.jsonBad=false; const d=R.drafts[kind], o=d&&op(d.opId);
    if(o&&o.available){ R.opId=d.opId; R.options=clone(d.options); return; }
    const first=M.firstAvailable(R.caps,kind); R.opId=first?first.id:''; R.options=first?startOptions(first.id):{};
  }
  // A single-kind batch asks for that kind's operations; a mixed one keeps the chosen kind while it is in the batch.
  function followBatch(){ const ks=batchKinds(); if(ks.length&&!ks.includes(R.kind)) selectKind(ks[0]); }

  /* ── a saved pipeline on the batch (1.0.190 activePipeline): its steps run on every chosen file, in order, under its own
     naming pattern. While one is selected the tasks and the settings give way to it; clearing it gives them back. ── */
  const pipeReady=p=>!!p&&Array.isArray(p.operations)&&p.operations.length>0&&p.operations.every(s=>(op(s.operationId)||{}).available===true);
  function usePipe(p){ if(!R.pipe) remember(); R.pipe=clone(p); R.kind=p.media; R.opId=p.operations[0].operationId; R.options=clone(p.operations[0].options||{}); R.jsonBad=false; R.finished=false; }
  function dropPipe(){ if(!R.pipe) return; R.pipe=null; R.finished=false; if(R.caps) selectKind(R.kind,true); }
  function pipeFits(p,m){ if(m.files.some(f=>kindOfFile(f)!==p.media)) throw Error('The pinned pipeline does not match every dropped file.'); }

  /* ── files: a native selection, appended or replacing (1.0.190 acceptSelection) ── */
  async function manifest(sel){
    const m=await (await api(`/api/file-selections/${encodeURIComponent(sel.id)}`,undefined,'The dropped files could not be opened.')).json();
    if(m.hasMore||m.files.length>M.MAX_FILES) throw Error('Select at most 30 files at a time.');
    if(!m.files.length) throw Error('No files were selected.');
    return m;
  }
  async function accept(sel,{append=false,owned=true,read=null}={}){
    if(R.running) throw Error('Wait for the current job to finish before adding files.');
    const m=read||await manifest(sel);
    if(append&&R.files.length+m.files.length>M.MAX_FILES) throw Error('A batch can contain up to 30 files. Clear or replace the selection before adding more.');
    // One file it can't work on must not stop the rest: those are left out, and the status says so.
    const rows=m.files.filter(kindOfFile).map(f=>({id:f.id,name:f.name,size_bytes:f.size_bytes,selectionId:sel.id,checked:true})), left=m.files.length-rows.length;
    if(!rows.length) throw Error(`This tool works on images, videos, audio and PDFs. ${left===1?'That file is':'Those files are'} something else.`);
    R.left=left?` ${left} left out: not an image, video, audio file or PDF.`:'';
    if(append){ R.selections.push({id:sel.id,owned}); R.files.push(...rows); }
    else { clearSelections(); R.selections=[{id:sel.id,owned}]; R.files=rows; }
    R.finished=false; R.items=[]; followBatch(); return rows.length;
  }
  function clearSelections(){ for(const s of R.selections) if(s.owned) release(s.id); R.selections=[]; }
  async function choose(append){
    const f=nativeInvoke(); if(!f){ say(M.NO_DESKTOP); return; }
    let sel=null;
    try{ sel=await f('file_selection_open',{mode:'files',access:'read'}); if(!sel) return; const n=await accept(sel,{append}); sel=null; say(`${n} file${n===1?'':'s'} ready.${R.left} The originals will not be modified.`); }
    catch(e){ if(sel) release(sel.id); say((e&&e.message)||'The file selection could not be opened.','bad'); }
  }
  // A drop on the window's media target (1.0.190 handleDroppedSelection): added to the batch on the Prepare screen. When a
  // pipeline is pinned to the drop (the `drop-zone` trigger, set from the command line or by an agent), the dropped files
  // become the batch and the pipeline runs on them at once; files of another kind are refused and the batch is kept.
  async function dropped(sel){
    if(R.running){ release(sel.id); say('Wait for the current job to finish before adding files.'); return; }
    if(sel.presetZoneId) return zoneDrop(sel);
    try{ const p=await pinnedPipeline('drop-zone');
      if(p){ const m=await manifest(sel); pipeFits(p,m); const n=await accept(sel,{read:m}); usePipe(p);
        say(`${n} file${n===1?'':'s'} dropped on the pinned pipeline. Preparing separate local copies…`); await run(); return; }
      const n=await accept(sel,{append:true}); say(`${n} dropped file${n===1?'':'s'} added to the batch.${R.left} The originals will not be modified.`); }
    catch(e){ release(sel.id); say(e.message||'The dropped files could not be added.','bad'); }
  }
  // A drop on a preset zone (1.0.190 handlePresetZoneDrop; the shell names the zone it landed on): the zone's pipeline
  // runs on the dropped files at once. It is said on Automatic, where the zone is, and on Prepare, where the results are.
  const tell=(text,tone)=>{ autoSay(text,tone==='bad'); say(text,tone); };
  async function zoneDrop(sel){
    const z=(AU.zones||[]).find(x=>x.id===sel.presetZoneId&&x.enabled), p=z&&AU.recipes.find(x=>x.id===z.pipelineId);
    if(!z||!pipeReady(p)){ release(sel.id); return tell('That preset zone is off or unavailable. Enable it and drop the file again.'); }
    try{ const m=await manifest(sel); pipeFits(p,m); const n=await accept(sel,{read:m}); usePipe(p);
      tell(`${n} file${n===1?'':'s'} dropped on “${z.name}”. Preparing a separate local copy…`); await run(); }
    catch(e){ release(sel.id); tell(e.message||'The preset-zone drop could not be prepared.','bad'); }
  }
  // The tool choice hands over its selection (a subset when some files were unticked) and the operation picked there.
  async function fromIntake(){
    const set=st.intake; if(!set||st.fromIntake!=='media_toolkit'||typeof set.selection!=='string'||set._takenBy) return;
    set._takenBy='media_toolkit'; const on=set.files.filter(x=>x.on&&x.id); if(!on.length) return;
    dropPipe(); // the operation picked in the tool choice is what runs, not a pipeline left selected
    let sel={id:set.selection}, owned=false;
    if(on.length<set.files.length){ sel=await (await api(`/api/file-selections/${encodeURIComponent(set.selection)}/subsets`,json('',{fileIds:on.map(x=>x.id)}))).json(); owned=true; }
    const n=await accept(sel,{owned}); const want=R.pendingOp; R.pendingOp='';
    if(want&&op(want)&&op(want).available){ const k=want.split('-')[0]; if(R.kind!==k) selectKind(k); setOp(want); }
    say(`${n} file${n===1?'':'s'} ready.${R.left} The originals will not be modified.`);
  }

  /* ── the window's drop target: on while Prepare is on screen and nothing runs (1.0.190 enableMediaDrop) ── */
  // macOS AppKit and GTK report logical points; Windows WebView2 uses physical client pixels (1.0.190 syncEnabled).
  const dropScale=()=>/Win/i.test(`${navigator.platform||''} ${navigator.userAgent||''}`)?(window.devicePixelRatio||1):1;
  function syncDrop(){
    const f=nativeInvoke(); if(!f||!unlocked()) return;
    const box=here()&&R.tab==='Prepare'&&!R.running&&$('#v-tool .mt'), r=box&&box.getBoundingClientRect(), s=dropScale();
    // On Automatic the targets are the preset zones that are on (1.0.190: only while that view shows), each the part of
    // its drop area that is on screen, so a zone scrolled away takes nothing.
    const view=here()&&R.tab!=='Prepare'&&!R.running&&$('#scroll'), v=view&&view.getBoundingClientRect();
    const targets=v?$$('#v-tool [data-zone-id]').filter(n=>n.classList.contains('on')).map(n=>{ const b=n.getBoundingClientRect(), x=Math.max(b.left,v.left,0), y=Math.max(b.top,v.top,0);
      return {id:n.dataset.zoneId,x:x*s,y:y*s,width:(Math.min(b.right,v.right)-x)*s,height:(Math.min(b.bottom,v.bottom)-y)*s}; }).filter(t=>t.width>0&&t.height>0):[];
    const want=r||targets.length?[r?[r.left,r.top,r.width,r.height].map(Math.round).join():'',s,...targets.map(t=>[t.id,...[t.x,t.y,t.width,t.height].map(Math.round)].join())].join('|'):'';
    if(want===R.dropOn) return; R.dropOn=want;
    Promise.resolve(f('media_toolkit_drop_set_enabled',{enabled:!!r||targets.length>0,x:r?r.left*s:null,y:r?r.top*s:null,width:r?r.width*s:null,height:r?r.height*s:null,targets})).catch(()=>{});
  }
  window.addEventListener('resize',()=>{ if(R.dropOn) { R.dropOn=null; syncDrop(); } });
  // A zone moves with the page, so its target follows the scroll (1.0.190 listened the same way).
  { let wait=0; document.addEventListener('scroll',()=>{ if(!here()||R.tab==='Prepare') return; clearTimeout(wait); wait=setTimeout(syncDrop,80); },true); }

  /* ── a public link (1.0.190 previewImport) and a logo for the overlay watermark (stageWatermark) ── */
  async function checkLink(){
    const why=M.linkProblem(R.url); if(why){ R.linkMsg=why; R.linkBad=true; return R.draw(); }
    R.checking=true; R.link=null; R.linkMsg='Checking public link…'; R.linkBad=false; R.draw();
    try{ R.link=await (await api('/api/media-import-previews',json('',{url:R.url.trim()}),'The link could not be previewed.')).json(); R.linkMsg='Link checked. The file is not downloaded until you press the button above.';
      const k=M.linkKind(String(R.link.contentType||'')); if(k&&!R.files.length) selectKind(k); }
    catch(e){ R.linkMsg=e.message||'The public media link could not be previewed.'; R.linkBad=true; }
    finally{ R.checking=false; if(here()) R.draw(); }
  }
  async function clearLogo(){
    const w=R.watermark; R.watermark=null;
    if(w){ const r=await window.fetch(OfficeKitApi.url(`/api/media-watermark-stagings/${encodeURIComponent(w.stagingId)}`),{method:'DELETE'}).catch(()=>null); if(r&&!r.ok&&r.status!==404) throw Error('The logo could not be cleared. Its grant expires automatically.'); }
    R.wmMsg='No logo selected. Choose one before preparing a watermark copy.'; R.wmBad=false;
  }
  function pickLogo(){
    const i=document.createElement('input'); i.type='file'; i.accept='.png,.jpg,.jpeg,.webp';
    i.onchange=async()=>{ const file=i.files&&i.files[0]; if(!file||R.running) return;
      try{ const why=M.logoProblem(file); if(why) throw Error(why); await clearLogo(); const body=new FormData(); body.append('file',file);
        R.watermark=await (await api('/api/media-watermark-stagings',{method:'POST',body},'The logo could not be staged. Choose a valid image and try again.')).json();
        R.wmMsg=`${R.watermark.filename} · ready for one job · expires in five minutes`; R.wmBad=false; }
      catch(e){ R.wmMsg=e.message||'The logo could not be selected.'; R.wmBad=true; }
      if(here()) R.draw(); };
    i.click();
  }

  /* ── the Screenshot Editor's edited copy (1.0.190 addStagedImage / clearStagedImage): a one-job staging grant ── */
  async function clearStaged(){
    const g=R.staged; R.staged=null;
    if(g){ const r=await window.fetch(OfficeKitApi.url(`/api/media-image-stagings/${encodeURIComponent(g.stagingId)}`),{method:'DELETE'}).catch(()=>null);
      if(!r||(!r.ok&&r.status!==404)) say('The edited-image grant could not be cleared immediately; it expires automatically in five minutes.','bad'); }
  }
  window.officekitMediaToolkit=Object.freeze({async addStagedImage(g){
    if(R.running||!g||!/^[0-9a-f-]{36}$/i.test(g.stagingId||'')||typeof g.filename!=='string'||!Number.isSafeInteger(g.sizeBytes)) return false;
    await clearStaged(); await loadCaps(); R.staged=g; R.finished=false;
    if(R.caps) selectKind('image');
    say('Edited copy ready. Choose an image operation and prepare a new copy; the editor export remains unchanged.');
    return true;
  }});

  /* ── ⌃⇧C (1.0.190 initClipboardHotkey / runClipboardHotkey / prepareClipboardImage): with the shortcut on (its saved
     preference), a press prepares the clipboard image with the pinned clipboard pipeline, or Optimize, and puts the copy
     back on the clipboard. Its switch is on the Automatic tab (setHotkey). ── */
  const HOTKEY_KEY='officekit.media.clipboardHotkey';
  let hotkeyBusy=false;
  // The pipeline pinned to a trigger, `clipboard` or `drop-zone` (1.0.190 pinnedPipelineForTrigger); null when none is.
  async function pinnedPipeline(trigger){
    const bindings=await (await api('/api/media-pipeline-triggers',undefined,'Saved media trigger settings could not be read.')).json();
    const id=bindings&&bindings[trigger]; if(!id) return null;
    const list=await (await api('/api/media-pipelines',undefined,'The pinned media pipeline could not be loaded.')).json();
    const p=Array.isArray(list)?list.find(x=>x.id===id):null; await loadCaps();
    if(!pipeReady(p)) throw Error('The pinned media pipeline is unavailable or has unsupported steps.');
    return p;
  }
  async function clipboardPipeline(){
    const p=await pinnedPipeline('clipboard');
    if(p&&p.media!=='image') throw Error('The pinned clipboard pipeline must contain image operations.');
    return p;
  }
  // `watched` is a picture taken by "Prepare every picture I copy": it is not written once that switch is off again.
  async function prepareClipboardImage(file,watched){
    let stagingId=null;
    try{
      const p=await clipboardPipeline();
      const body=new FormData(); body.append('file',file,file.name||'clipboard-image.png');
      stagingId=(await (await api('/api/media-image-stagings',{method:'POST',body},'Clipboard image staging failed.')).json()).stagingId;
      const operations=p?p.operations:[{operationId:'image-optimize',options:{quality:82,preserveMetadata:false}}];
      const {id}=await (await api('/api/media-jobs',json('',{items:[{source:{kind:'staged-image',stagingId},operations,...(p&&p.outputNameTemplate?{outputNameTemplate:p.outputNameTemplate}:{})}]}),'Clipboard image preparation could not start.')).json();
      stagingId=null;
      let res;
      for(let i=0;i<300;i++){ res=await (await api(`/api/media-jobs/${encodeURIComponent(id)}`,undefined,'Clipboard preparation status is unavailable.')).json();
        if(['ready','partial','failed','cancelled'].includes(res.state)) break; await new Promise(r=>setTimeout(r,350)); }
      const item=res&&res.items&&res.items[0];
      if(!res||res.state!=='ready'||!item||item.state!=='ready'||!item.artifactId) throw Error((item&&item.errorCode)||'Clipboard image could not be prepared.');
      const blob=await (await api(`/api/media-artifacts/${encodeURIComponent(item.artifactId)}`,undefined,'Prepared clipboard image is unavailable.')).blob();
      if(watched&&!monOn()) return null;
      await NB.clipboardImage.write(blob);
      return {outputBytes:blob.size,outputName:item.outputName};
    }catch(e){
      if(stagingId) await window.fetch(OfficeKitApi.url(`/api/media-image-stagings/${encodeURIComponent(stagingId)}`),{method:'DELETE'}).catch(()=>null);
      throw e;
    }
  }
  async function runClipboardHotkey(){
    if(hotkeyBusy){ toast('Clipboard preparation is already in progress.'); return; }
    hotkeyBusy=true;
    try{
      const file=NB.clipboardImage&&await NB.clipboardImage.read();
      if(!file){ toast('The clipboard does not contain a readable image; no content was changed.'); return; }
      const r=await prepareClipboardImage(file);
      toast(`Prepared ${r.outputName||'clipboard image'} · ${M.size(r.outputBytes)}. The prepared image is on the clipboard; the source file is unchanged.`);
    }catch(e){
      toast(/clipboard.*image|image.*clipboard|clipboard.*contain/i.test((e&&e.message)||'')||(e&&e.name)==='NotAllowedError'?'The clipboard does not contain a readable image; no content was changed.':(e&&e.message)||'Clipboard image preparation failed.');
    }finally{ hotkeyBusy=false; }
  }
  // The press arrives through ui/wire/native.js (officekit-media-clipboard-hotkey); a shortcut left on is registered again.
  // What a press puts on the clipboard is not a newly copied picture: the watcher below starts again from there.
  NB.mediaClipboard=()=>{ if(MON.work){ toast('Clipboard preparation is already in progress.'); return; } void runClipboardHotkey().then(()=>{ MON.rev=null; }); };
  { const inv=nativeInvoke(); let on=false; try{ on=localStorage.getItem(HOTKEY_KEY)==='true'; }catch(_){}
    if(inv&&on) Promise.resolve(inv('media_clipboard_hotkey_set_enabled',{enabled:true}))
      .then(r=>{ if(r!==true) throw Error('unconfirmed'); })
      .catch(()=>{ try{ localStorage.setItem(HOTKEY_KEY,'false'); }catch(_){} }); }

  /* ── every copied picture (1.0.190 initClipboardAutomation; owner approval 2026-12-25, mock
     `media-clipboard-monitoring`): with "Prepare every picture I copy" on (its saved preference, off until the person
     turns it on), the Mac is asked every 0.8 s whether the clipboard changed. A new picture is prepared as ⌃⇧C would
     and put back on the clipboard. While the switch is off, or the licence is not active, there is no timer and
     nothing is asked or read; copied text is never read; what was copied is never logged. It stands aside while the
     capture bar takes copied pictures, and turns itself off on a Mac that cannot report clipboard changes. ── */
  const MON_KEY='officekit.media.clipboardAutomation';
  const MON={rev:null,skip:false,busy:false,work:false,timer:0,wait:false,bad:''};
  const monOn=()=>{ try{ return localStorage.getItem(MON_KEY)==='true'; }catch(_){ return false; } };
  const monStore=on=>{ try{ localStorage.setItem(MON_KEY,String(on)); }catch(_){ /* it lasts until the app quits */ } };
  const monShow=()=>{ if(here()&&R.tab!=='Prepare'&&R.draw&&!v0busy()) R.draw(); };
  const monRowHTML=()=>{ const on=monOn(), usual='Each copied picture is replaced by the prepared one, ready to paste. Text is never read. Works while OfficeKit is open.';
    const says=MON.bad?`<span class="fi-bad">${MON.bad}</span>`:`<span>${!on?usual:MON.wait?'Waiting: copied pictures go to the capture bar while it is on.':MON.skip?'The next picture you copy is left as it is. After that one, pictures are prepared again.':`${usual} <a class="link" data-fi="skipnext">Skip the next picture</a>`}</span>`;
    return `<div class="mt-wrow"><div class="fn"><b>Prepare every picture I copy</b>${says}</div><span class="pg-swc" role="switch" tabindex="0" data-fk="monitor" data-v="${on?'off':'on'}" aria-label="Prepare every picture I copy" aria-checked="${on}"><span class="sw"></span></span></div>`; };
  function monStop(){ clearInterval(MON.timer); MON.timer=0; MON.rev=null; MON.skip=false; MON.wait=false; }
  // The one place the timer starts: only with the switch on, in the desktop app, with an active licence.
  function monSync(){
    const want=monOn()&&unlocked()&&!!nativeInvoke();
    if(want&&!MON.timer) MON.timer=setInterval(()=>{ void monCheck(); },800);
    else if(!want&&MON.timer) monStop();
  }
  // The change count could not be read. Without a licence that is a state: the timer stops and the choice is kept.
  function monFail(e){
    const lic=/license_required/i.test((e&&e.message)||(typeof e==='string'?e:''));
    monStop(); if(lic) return;
    monStore(false); MON.bad='This Mac did not let OfficeKit see when the clipboard changes.';
    window.OfficeKitToastError('Copied pictures can’t be watched on this Mac.'); monShow();
  }
  async function monCheck(){
    const inv=nativeInvoke();
    if(!inv||!monOn()||!unlocked()){ if(MON.timer) monStop(); return; }
    if(document.hidden||MON.busy||hotkeyBusy) return;
    MON.busy=true;
    try{
      const owns=await Promise.resolve(inv('capture_bar_owns_clipboard')).catch(()=>false)===true;
      if(owns!==MON.wait){ MON.wait=owns; monShow(); }
      if(owns){ MON.rev=null; return; }
      let rev; try{ rev=await inv('media_clipboard_revision'); if(!Number.isSafeInteger(rev)) throw Error('unavailable'); }catch(e){ return monFail(e); }
      if(MON.rev===null){ MON.rev=rev; return; }
      if(rev===MON.rev) return;
      MON.rev=rev;
      // Only a picture is read. Text, or anything that is not a readable picture, is left alone and nothing is said.
      let file=null; try{ file=NB.clipboardImage&&await NB.clipboardImage.read(); }catch(_){ file=null; }
      if(!file) return;
      if(MON.skip){ MON.skip=false; monShow(); return; }
      MON.work=true;
      const r=await prepareClipboardImage(file,true);
      if(!r) return;
      MON.rev=await Promise.resolve(inv('media_clipboard_revision')).then(x=>Number.isSafeInteger(x)?x:null,()=>null);
      toast(`Copied picture prepared · ${M.size(file.size)} → ${M.size(r.outputBytes)}. Ready to paste.`);
    }catch(e){
      const m=(e&&e.message)||'';
      if(!/clipboard.*image|image.*clipboard|clipboard.*contain/i.test(m)&&(e&&e.name)!=='NotAllowedError') window.OfficeKitToastError(m||'The copied picture could not be prepared.');
    }finally{ MON.busy=false; MON.work=false; }
  }
  async function setMonitor(on){
    const inv=nativeInvoke(); if(!inv){ autoSay('Turn this on in the OfficeKit desktop app.',true); return R.draw(); }
    MON.bad='';
    if(!on){ monStore(false); monStop(); autoSay('Copied pictures are no longer watched.'); return R.draw(); }
    try{ const rev=await inv('media_clipboard_revision'); if(!Number.isSafeInteger(rev)) throw Error('unavailable');
      monStore(true); monSync(); MON.rev=rev; MON.skip=false; autoSay('Watching for copied pictures. Copied text is never read.'); }
    catch(e){ autoSay(''); monFail(e); }
    if(here()) R.draw();
  }
  // A switch left on starts with the app once the licence is known, and stops and starts with the licence after that.
  const setLic_mon=setLic; setLic=function(){ const r=setLic_mon.apply(this,arguments); monSync(); return r; };
  (function boot(){ if(st.lic==='checking') return setTimeout(boot,250); monSync(); })();

  /* ── run, cancel, save (1.0.190 run / cancel / saveReady / saveOne) ── */
  // Jobs for Activity (Phase E): the operation, state, times and file count only (1.0.190 started its activity the same way).
  const RUNS=OfficeKitTasks.recorder();
  window.OfficeKitMediaRuns=Object.freeze({list:RUNS.list});
  function operationsFor(file){
    if(R.pipe) return clone(R.pipe.operations);
    const k=kindOfFile(file);
    if(k===R.kind) return [{operationId:R.opId,options:clone(R.options)}];
    const d=R.drafts[k]; if(d) return [{operationId:d.opId,options:clone(d.options)}];
    const first=M.firstAvailable(R.caps,k); if(!first) throw Error(`No local operation is available for ${file.name}.`);
    return [{operationId:first.id,options:startOptions(first.id)}];
  }
  async function run({retryFileId=null}={}){
    const o=op(R.opId); if(R.running||!o||(!R.files.length&&!R.link&&!R.staged)) return;
    const pipe=R.pipe, named=pipe&&pipe.outputNameTemplate?{outputNameTemplate:pipe.outputNameTemplate}:{};
    if(pipe&&R.link){ say('Public link imports are only available in a manual operation, not a saved pipeline.','bad'); return; }
    if(R.jsonBad){ say('Operation settings must be a valid JSON object.','bad'); return; }
    const why=pipe?'':M.problem(MC,R.opId,R.options); if(why){ say('Correct the highlighted operation settings before preparing files.','bad'); return; }
    if(!pipe) remember();
    const files=R.files.filter(f=>retryFileId?f.id===retryFileId:f.checked!==false);
    if(pipe&&(files.some(f=>kindOfFile(f)!==pipe.media)||!retryFileId&&R.staged&&pipe.media!=='image')){ say(`The selected files do not all match the ${pipe.media} pipeline.`,'bad'); return; }
    let items;
    try{ items=files.map(f=>({source:{kind:'selection',selectionId:f.selectionId,fileId:f.id},operations:operationsFor(f),...named}));
      if(items.some(x=>x.operations.some(s=>!(op(s.operationId)||{}).available))) throw Error('One selected media type has no available operation. Review its settings.'); }
    catch(e){ say(e.message,'bad'); return; }
    if(!retryFileId&&R.link) items.push({source:{kind:'import',importId:R.link.importId},operations:[{operationId:R.opId,options:clone(R.options)}]});
    try{ if(!retryFileId&&R.staged) items.push({source:{kind:'staged-image',stagingId:R.staged.stagingId},operations:operationsFor({name:R.staged.filename})}); }
    catch(e){ say(e.message,'bad'); return; }
    if(!items.length){ say('Select at least one file to prepare.','bad'); return; }
    const overlay=items.some(x=>x.operations.some(s=>/watermark-overlay$/.test(s.operationId)));
    if(overlay&&!R.watermark){ say('Choose a logo before preparing watermark copies.','bad'); return; }
    R.retained=retryFileId?R.items.filter(x=>x.fileId!==retryFileId):[]; if(!retryFileId) R.sent=null;
    if(retryFileId){ const p=R.items.find(x=>x.fileId===retryFileId); if(p&&p.artifactId) R.saves.delete(p.artifactId); } else R.saves.clear();
    const t=BYID.media_toolkit||{n:'Media Toolkit'}, label=pipe?pipe.name:o.label;
    R.running=true; R.stopping=false; R.finished=false; R.jobId=null; R.items=R.retained.slice(); R.progress='Submitting local media job…'; R.status=''; st.running=t.n; $('#actbadge').hidden=false; R.draw(); syncDrop();
    let final=null; const run=RUNS.start('media_toolkit',label,{unit:'files',total:items.length,done:0,cancel:()=>R.jobId?cancel():false});
    try{
      R.jobId=(await (await api('/api/media-jobs',json('',{items,...(overlay?{watermarkStagingId:R.watermark.stagingId}:{})}),'The media job could not be submitted.')).json()).id;
      if(overlay){ R.watermark=null; R.wmMsg='Logo submitted for this job. Choose it again for another run.'; R.wmBad=false; }
      if(!retryFileId){ R.sent=sentOf(R.link,R.staged); R.staged=null; }
      if(!retryFileId&&R.link){ R.link=null; R.url=''; R.linkMsg='One-use link grant submitted. The file is fetched only for this job.'; R.linkBad=false; }
      while(R.jobId){
        const res=await (await api(`/api/media-jobs/${encodeURIComponent(R.jobId)}`)).json();
        R.progress=R.stopping?'Stopping…':`${/^Queued/.test(res.phase)?'Waiting to start':'Preparing'} · ${res.progress} of ${res.total} files`; run.done=res.progress; run.total=res.total; R.items=[...R.retained,...res.items]; if(here()) R.draw();
        if(['ready','partial','failed','cancelled'].includes(res.state)){ final=res; break; }
        await new Promise(r=>setTimeout(r,350));
      }
    }catch(e){ say(e.message||'The media job could not be completed.','bad'); RUNS.end(run,'failed',{error:e.message||'The media job could not be completed.'}); }
    finally{
      if(run.state==='running') RUNS.end(run,!final?'failed':final.state==='cancelled'?'cancelled':final.state==='ready'||final.state==='partial'?'done':'failed',{error:final&&final.state==='failed'?'Review each file result in the Media Toolkit.':''});
      R.running=false; R.finished=!!R.jobId; st.running=null; $('#actbadge').hidden=true;
      if(final){ const all=R.items, ok=all.filter(x=>x.state==='ready').length, [noun,many]=M.resultNoun(MC,all,itemKind), head=M.batchHeadline({ok,total:all.length,noun,many,verb:doneVerb(all)});
        if(final.state==='ready'){ R.status=/ready$/.test(head)?`✓ ${head}`:`✓ ${head}. Results are ready.`; R.tone='ok'; }
        else if(final.state==='partial'&&ok){ R.status=`✓ ${head} · ${all.length-ok} failed`; R.tone=''; }
        else { R.status=`Job ${final.state}.${final.state==='cancelled'?'':' Review each file result below.'}`; R.tone=final.state==='cancelled'?'':'bad'; }
        R.latest=`${new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})} · ${label} · ${final.progress} of ${final.total} files · ${final.state}. Detailed results are shown in Prepare.`;
        notify({title:ok?`${t.n} finished`:`${t.n} couldn’t finish`,body:head,tool:'media_toolkit',bad:!ok,away:!here()}); }
      if(R.tab!=='Prepare') autoSay(R.status,R.tone==='bad'); // a job a zone started ends where the zone is
      R.progress=''; if(here()) R.draw(); syncDrop(); }
  }
  const itemKind=x=>{ const f=R.files.find(y=>y.id===x.fileId); return f?kindOfFile(f):M.kindOf(MC,x.name); };
  async function cancel(){ if(!R.jobId||R.stopping) return; R.stopping=true; R.progress='Stopping…'; if(here()) R.draw(); try{ await api(`/api/media-jobs/${encodeURIComponent(R.jobId)}/cancellations`,json('',{})); }catch(e){ R.stopping=false; if(here()) R.draw(); toast(e.message||'Cancellation could not be requested.'); } }
  const savable=()=>R.items.filter(x=>x.state==='ready'&&x.artifactId&&!['saved','download-started','missing'].includes((R.saves.get(x.artifactId)||{}).state));
  async function saveItem(x){
    let r; try{ r=await window.fetch(OfficeKitApi.url(`/api/media-artifacts/${encodeURIComponent(x.artifactId)}`)); }catch(_){ r=null; }
    if(r&&[404,410].includes(r.status)){ R.saves.set(x.artifactId,{state:'missing'}); return {missing:true}; }
    if(!r||!r.ok) throw Error('The result could not be saved.');
    const o=await resultSave(await r.blob(),x.outputName);
    if(o.state==='cancelled') return {cancelled:true};
    R.saves.set(x.artifactId,{state:o.state}); return {state:o.state};
  }
  async function save(list,single){
    for(const x of list){
      try{ const o=await saveItem(x);
        if(o.cancelled){ say(`Save cancelled for ${x.outputName}. No copy was saved.`); return; }
        if(o.missing){ const total=R.items.filter(y=>y.state==='ready'&&y.artifactId).length, done=R.items.filter(y=>['saved','download-started'].includes((R.saves.get(y.artifactId)||{}).state)).length;
          say(single?`${x.outputName} is no longer available. Run this file again to create a fresh copy.`:`${done} of ${total} copies saved. ${x.outputName} is no longer available.`,'bad'); return; }
        R.lastSaved=o.state==='saved'; say(`${o.state==='saved'?'Saved':'Download started for'} ${x.outputName}.`,'ok');
      }catch(e){ say(e.message||'The result could not be saved.','bad'); return; }
    }
  }
  /* ── After saving (1.0.190 loadHandoffs / appendHandoff; owner approval 2026-12-25, mock `media-open-result`): a saved
     copy can go straight on to a shelf app, to Dropshare or to one of the person's Shortcuts. What this Mac has is read
     once (R.hand); one menu in the result card chooses for the whole batch (R.after: an app's id or `shortcut:<name>`,
     kept on this Mac), and with a choice each finished file gets "Save and continue". The shell asks where to save,
     saves, and hands on that saved copy, never the original. App and Shortcut names come from the system: always esc(). ── */
  const AFTER_KEY='officekit.media.afterSaving';
  const AFTER_APPS=[['yoink','Add to Yoink'],['dropover','Add to Dropover'],['dockside','Add to Dockside'],['atoll','Add to Atoll'],['dropshare','Upload with Dropshare…']];
  const afterName=v=>v.startsWith('shortcut:')?`the Shortcut “${v.slice(9)}”`:v[0].toUpperCase()+v.slice(1);
  function afterChoices(){
    const h=R.hand; if(!h||!h.available) return {apps:[],shortcuts:[]};
    return {apps:AFTER_APPS.filter(([id])=>!!h.apps&&h.apps[id]===true),shortcuts:(Array.isArray(h.shortcuts)?h.shortcuts:[]).filter(n=>typeof n==='string'&&n).map(n=>[`shortcut:${n}`,`Run Shortcut: ${n}`])};
  }
  const afterValid=v=>{ const c=afterChoices(); return [...c.apps,...c.shortcuts].some(x=>x[0]===v); };
  async function loadHand(){
    const inv=nativeInvoke(); if(!inv||!unlocked()||R.hand!==undefined||R.handBusy) return;
    R.handBusy=true;
    try{ const h=await inv('media_handoff_capabilities'); R.hand=h&&typeof h==='object'?h:null; }catch(_){ R.hand=null; }
    R.handBusy=false;
    let last=''; try{ last=localStorage.getItem(AFTER_KEY)||''; }catch(_){ /* it starts on "Do nothing more" */ }
    R.after=afterValid(last)?last:'';
    if(here()&&R.finished&&R.draw) R.draw();
  }
  function setAfter(v){ R.after=afterValid(v)?v:''; try{ localStorage.setItem(AFTER_KEY,R.after); }catch(_){ /* it lasts until the app quits */ } }
  const afterHTML=()=>{ const c=afterChoices(), opt=([v,l])=>`<option value="${esc(v)}"${v===R.after?' selected':''}>${esc(l)}</option>`;
    if(!c.apps.length&&!c.shortcuts.length) return R.hand&&R.hand.available?'<p class="faint" style="font-size:12.5px;margin-top:12px">To send a saved copy straight on, make a Shortcut in the Shortcuts app, or install Yoink, Dropover, Dockside, Atoll or Dropshare.</p>':'';
    return `<div class="mt-step" style="margin-top:12px"><span>After saving</span><div class="input sel"><select data-fk="after" aria-label="After saving"><option value="">Do nothing more</option>${c.apps.length?`<optgroup label="Apps">${c.apps.map(opt).join('')}</optgroup>`:''}${c.shortcuts.length?`<optgroup label="Shortcuts">${c.shortcuts.map(opt).join('')}</optgroup>`:''}</select></div></div>`; };
  // Three ends: handed on (said once in the status line), cancelled (nothing saved), saved but not taken (the alert).
  async function handOn(x){
    const inv=nativeInvoke(), to=R.after; if(!inv||!to||!afterValid(to)||R.handing) return;
    const sc=to.startsWith('shortcut:'), who=afterName(to); R.handing=true;
    try{
      const r=await inv('media_handoff_open',{artifactId:x.artifactId,suggestedName:x.outputName,destination:sc?'shortcut':to,shortcutName:sc?to.slice(9):null})||{};
      if(r.state==='cancelled'){ say(`Save cancelled for ${x.outputName}. No copy was saved.`); return; }
      const name=typeof r.savedName==='string'&&r.savedName?r.savedName:x.outputName;
      R.saves.set(x.artifactId,{state:'saved'}); R.lastSaved=false; // "Show in Finder" is for a copy the Save dialog wrote
      if(r.state==='handoff-requested'){ say(`Saved ${name} and passed it to ${who}.`,'ok'); return; }
      say('');
      window.OfficeKitToastError(sc&&/took too long/i.test(r.message||'')?'The Shortcut took too long. The saved copy is still there.':`${name} is saved, but ${who} did not take it. Open it from where you saved it.`);
    }catch(e){
      const m=(e&&e.message)||(typeof e==='string'?e:'');
      if(/no longer available/i.test(m)){ R.saves.set(x.artifactId,{state:'missing'}); say(`${x.outputName} is no longer available. Run this file again to create a fresh copy.`,'bad'); return; }
      say(''); window.OfficeKitToastError(`${(m||'The prepared copy could not be handed on').replace(/\.$/,'')}.`);
    }finally{ R.handing=false; }
  }
  async function reset(){
    if(R.running){ say('Finish or cancel the current job before clearing its selection.','bad'); return; }
    clearSelections(); try{ await clearLogo(); }catch(e){ R.wmMsg=e.message; } await clearStaged();
    Object.assign(R,{files:[],items:[],retained:[],sent:null,drafts:{},finished:false,link:null,url:'',linkMsg:'',panel:false,pipe:null}); R.saves.clear(); PAGES.clear();
    if(R.caps) selectKind(R.kind,true); say('Selection cleared. Original files and prepared copies remain in place.');
  }

  /* ── the page ── */
  const field=(key,value)=>{
    const id=`o:${key}`, label=MC.settingLabels[key]||key, choices=MC.choicesFor(key,R.opId);
    if(key==='targetFormat'){ const exts=new Set(R.files.map(f=>(f.name.split('.').pop()||'').toLowerCase())), allJpeg=exts.size>0&&[...exts].every(e=>e==='jpg'||e==='jpeg');
      const offered=(choices||[]).filter(f=>!(allJpeg&&f==='jpeg')); if(!offered.length) return '';
      return fiF.sel(id,'Result format',offered.map(f=>[f,MC.formatLabel(f,offered)]),offered.includes(value)?value:offered[0],offered.includes('m4v')&&offered.includes('mov')?'MOV is also offered.':'Applies to the prepared copy. The original stays unchanged.'); }
    if(key==='quality'&&typeof value==='string'&&choices) return fiF.seg(id,label,choices.map(c=>c[0].toUpperCase()+c.slice(1)),value[0].toUpperCase()+value.slice(1));
    if(typeof value==='boolean') return fiF.sw(id,label,value,key==='preserveMetadata'?M.helpFor('image-optimize'):'');
    if(choices&&typeof value==='string') return fiF.sel(id,label,choices.map(c=>[c,c.toUpperCase()]),value);
    if(typeof value==='number'){ const b=MC.boundsFor(key,R.opId)||[]; return fiF.num(id,label,M.toField(key,value),{min:key==='targetBytes'?0:b[0],max:b[1],step:b[2]}); }
    return fiF.text(id,label,value,{max:256});
  };
  /* The files themselves, from the service's own previews (1.0.190 assets/officekit-media-preview.js; its rules are cut by
     the build as OfficeKitMediaPreviewCode): a picture, a video frame, a page or the sound's shape, and what the preview
     learned about the file: pixel size, length, pages, "password protected". One request at a time, each asked once and
     kept in memory only. A PDF steps through its pages in place; Return or a double-click opens the viewer. */
  const MP=OfficeKitMediaPreviewCode, LOOK_SIZE=640, LOOK_MAX=12, LOOKS=new Map(), PAGES=new Map(), lookKey=f=>`${f.selectionId}/${f.id}`; let looking=Promise.resolve();
  function ask(f,size,{page=1,position=MP.DEFAULT_POSITION}={}){
    const named=MP.kindOf(f.name), kind=named==='other'?kindOfFile(f):named, p=kind==='pdf'?page:1, at=kind==='video'?position:MP.DEFAULT_POSITION;
    const query=`size=${size}${p>1?`&page=${p}`:''}${at!==MP.DEFAULT_POSITION?`&position=${at}`:''}`, key=`${lookKey(f)}?${query}`;
    if(LOOKS.has(key)) return LOOKS.get(key);
    const e={status:'loading'}; let done; e.settled=new Promise(r=>{ done=r; }); LOOKS.set(key,e);
    if(size===MP.SIZES.viewer){ const big=[...LOOKS.keys()].filter(k=>k.includes(`?size=${size}`)); for(const k of big.slice(0,Math.max(0,big.length-MP.VIEWER_CACHE_LIMIT))) LOOKS.delete(k); }
    else if(LOOKS.size>120) LOOKS.delete(LOOKS.keys().next().value);
    looking=looking.then(async()=>{
      if(!here()||!R.files.includes(f)){ LOOKS.delete(key); e.status='none'; return done(); }
      try{ const r=await window.fetch(OfficeKitApi.url(`/api/media-previews/${encodeURIComponent(f.selectionId)}/${encodeURIComponent(f.id)}?${query}`)), b=r.ok?await r.json():null;
        const got=b&&b.kind==='pdf'&&b.locked===true?'locked':b&&MP.parseBody(b,kind);
        if(got==='locked') e.status='locked';
        // Only a PNG or JPEG the service made is drawn (the src goes into markup), and only in the alphabet of base64.
        else if(got&&(!got.src||/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(got.src))) Object.assign(e,got,{status:'ready'});
        else e.status='none'; }
      catch(_){ e.status='none'; /* the file's icon stays */ }
      done(); if(size===LOOK_SIZE) paintLook(f); });
    return e;
  }
  const lookOf=f=>ask(f,LOOK_SIZE,{page:PAGES.get(lookKey(f))||1});
  // Second line of a file: its size, then what the preview learned (1.0.190 describe).
  const lookText=(f,size)=>{ const e=ask(f,LOOK_SIZE); return (MP.kindOf(f.name)==='other'&&e.status==='ready'?size:MP.describe(f,e,size)).replace(/^ · /,''); };
  const peaksHTML=e=>`<span class="mt-peaks">${e.peaks.map(n=>`<i style="height:${Math.max(3,Math.min(100,+n||0))}%"></i>`).join('')}</span>`;
  const lookHTML=(f,e)=>e.status==='ready'&&e.src?`<img src="${e.src}" alt="">`:e.status==='ready'&&e.peaks?peaksHTML(e):e.status==='locked'?'<span class="ftype pdf mt-locked">LOCKED</span>':`<span class="ftype ${ftype(f.name)}">${esc(ext(f.name))}</span>`;
  const look=f=>`<span class="mt-look" data-look="${esc(lookKey(f))}" aria-hidden="true">${lookHTML(f,lookOf(f))}</span>`;
  function figHTML(f){
    const key=lookKey(f), first=ask(f,LOOK_SIZE), e=lookOf(f), can=first.status==='ready'&&MP.kindOf(f.name)!=='other', n=can&&MP.kindOf(f.name)==='pdf'?first.pageCount||1:1, p=PAGES.get(key)||1;
    const step=(d,label,text,off)=>`<a class="link" data-fi="pg" data-f="${esc(f.id)}" data-d="${d}" aria-label="${label}"${off?' aria-disabled="true"':''}>${text}</a>`;
    return `<figure data-lookfig="${esc(key)}"><span class="mt-look" data-look="${esc(key)}"${can?` role="button" tabindex="0" data-view="${esc(f.id)}" aria-label="Expand preview of ${esc(f.name)}" title="Double-click to open the viewer"`:' aria-hidden="true"'}>${lookHTML(f,e)}</span><figcaption title="${esc(f.name)}"><b>${esc(f.name)}</b><span>${esc(lookText(f,M.size(f.size_bytes)||''))}</span></figcaption>${n>1?`<p class="faint mt-pager">${step(-1,'Previous page','‹',p<=1)} ${p} / ${n} ${step(1,'Next page','›',p>=n)}</p>`:''}</figure>`;
  }
  // A preview that arrived is put where its file is shown, without drawing the page again (focus and typing stay put).
  function paintLook(f){
    if(!here()) return; const key=lookKey(f), e=lookOf(f);
    $$('#v-tool [data-lookfig]').forEach(n=>{ if(n.dataset.lookfig!==key) return; const a=document.activeElement, had=n.contains(a)&&a, d=had&&had.dataset.d, box=n.parentNode; n.outerHTML=figHTML(f);
      if(had){ const to=$$('[data-lookfig]',box).find(x=>x.dataset.lookfig===key), next=to&&(d&&$(`[data-d="${d}"]:not([aria-disabled])`,to)||$('[data-view]',to)||$('[data-fi="pg"]:not([aria-disabled])',to)); if(next) next.focus({preventScroll:true}); } });
    $$('#v-tool [data-look]').forEach(n=>{ if(n.dataset.look===key&&!n.closest('[data-lookfig]')) n.innerHTML=lookHTML(f,e); });
    $$('#v-tool [data-lookd]').forEach(n=>{ if(n.dataset.lookd===key) n.textContent=lookText(f,M.size(f.size_bytes)||'Size unavailable'); });
  }
  function looksHTML(){
    const mine=checked().filter(f=>kindOfFile(f)===R.kind), some=mine.slice(0,LOOK_MAX); if(!some.length) return '';
    return `<div class="mt-looks n${Math.min(some.length,4)}">${some.map(figHTML).join('')}</div>${mine.length>some.length?`<p class="faint mt-more">and ${mine.length-some.length} more</p>`:''}<p class="faint mt-more mt-note">${esc(MP.NOTE)}</p>`;
  }
  function turnPage(el){
    const f=R.files.find(x=>x.id===el.dataset.f); if(!f||el.getAttribute('aria-disabled')) return;
    const key=lookKey(f), n=ask(f,LOOK_SIZE).pageCount||1; PAGES.set(key,Math.max(1,Math.min(n,(PAGES.get(key)||1)+Number(el.dataset.d)))); paintLook(f);
  }

  /* ── the viewer (1.0.190 openViewer, in the prototype's sheet): a larger copy of one file. A picture or a PDF page zooms
     (100%, + − 0, the wheel, a double-click) and moves under a drag; ← → step through the files that have a preview,
     PgUp PgDn through a PDF's pages; a video has a frame slider; F fills the window and Esc leaves that first. The sheet
     has one button, Close; the rest are in-text controls. Nothing is played, changed or kept. ── */
  const V={list:[],i:0,page:1,pos:MP.DEFAULT_POSITION,scale:1,fit:1,x:0,y:0,token:0,full:false,img:null,pages:1,drag:null}, VIEWER='Preview viewer';
  const viewerBox=()=>{ const s=$('#sheet'); return s&&s.classList.contains('on')?$('.mt-v',s):null; };
  const viewerPart=k=>$(`#sheet .mt-v [data-mv="${k}"]`);
  const viewerKind=()=>MP.kindOf((V.list[V.i]||{}).name), viewerZooms=()=>['image','pdf'].includes(viewerKind());
  function viewerApply(){ if(!V.img) return; V.img.style.transform=`translate(-50%, -50%) translate(${V.x}px, ${V.y}px) scale(${V.scale})`; viewerPart('level').textContent=`${Math.round(V.scale*100)}%`; }
  function viewerMeasure(){ const b=viewerPart('stage').getBoundingClientRect(); V.fit=Math.min(MP.MAX_SCALE,b.width/(V.img&&V.img.naturalWidth||1),b.height/(V.img&&V.img.naturalHeight||1))||1; }
  function viewerFit(){ viewerMeasure(); V.scale=V.fit; V.x=0; V.y=0; viewerApply(); }
  function viewerScale(next,cx=0,cy=0){ const to=Math.min(MP.MAX_SCALE,Math.max(MP.MIN_SCALE,next)); V.x=cx-(cx-V.x)*(to/V.scale); V.y=cy-(cy-V.y)*(to/V.scale); V.scale=to; viewerApply(); }
  function viewerFull(on){
    V.full=on; $('#sheet').classList.toggle('mt-vfull',on);
    const a=viewerPart('full'), label=on?'Exit full screen':'Full screen'; a.textContent=on?'⤡':'⤢'; a.setAttribute('aria-label',label); a.title=`${label} · F`;
    if(viewerZooms()&&V.img) viewerFit();
  }
  async function viewerLoad(){
    const box=viewerBox(); if(!box) return;
    const token=++V.token, f=V.list[V.i], kind=viewerKind(), zooms=viewerZooms(), stage=viewerPart('stage'), group=k=>$(`[data-mvg="${k}"]`,box);
    viewerPart('name').textContent=f.name; viewerPart('detail').textContent=''; viewerPart('hint').textContent='';
    viewerPart('prev').hidden=viewerPart('next').hidden=V.list.length<2; group('zoom').hidden=!zooms; group('frame').hidden=kind!=='video'; group('page').hidden=kind!=='pdf';
    viewerPart('pos').textContent=`${V.pos}%`; viewerPart('msg').textContent='Loading…';
    const e=ask(f,MP.SIZES.viewer,{page:V.page,position:V.pos}); await e.settled;
    if(token!==V.token||viewerBox()!==box) return;
    $$('img,.mt-peaks',stage).forEach(n=>n.remove()); V.img=null; delete stage.dataset.zoom;
    if(e.status!=='ready'){ viewerPart('msg').textContent=e.status==='locked'?'This PDF is password protected.':'No preview is available for this file.'; return; }
    viewerPart('msg').textContent=''; V.pages=e.pageCount||1;
    viewerPart('detail').textContent=`${MP.detailText(kind,e)}${V.list.length>1?` · ${V.i+1} of ${V.list.length}`:''}`;
    group('page').innerHTML=kind==='pdf'?`<a class="link" data-mv="pgup" aria-label="Previous page" title="Previous page · PgUp"${V.page<=1?' aria-disabled="true"':''}>‹</a><span class="mono">${V.page} / ${V.pages}</span><a class="link" data-mv="pgdn" aria-label="Next page" title="Next page · PgDn"${V.page>=V.pages?' aria-disabled="true"':''}>›</a>`:'';
    if(e.src){ const img=document.createElement('img'); img.alt=`Preview of ${f.name}`; img.draggable=false; img.decoding='async'; img.className=zooms?'mt-vimg':e.peaks?'mt-vstill high':'mt-vstill'; stage.append(img);
      if(zooms){ V.img=img; stage.dataset.zoom='1';
        img.addEventListener('load',()=>{ if(token!==V.token) return; viewerFit();
          viewerPart('hint').textContent=(e.width>0&&img.naturalWidth>0&&e.width>img.naturalWidth+1?`Reduced copy of the original (up to ${MP.SIZES.viewer} px). `:'')+'Scroll or pinch to zoom · drag to pan · double-click toggles Fit / 100%'; },{once:true}); }
      img.src=e.src; }
    if(!zooms){ if(e.peaks){ stage.insertAdjacentHTML('beforeend',peaksHTML(e)); if(e.src) $('.mt-peaks',stage).classList.add('low'); }
      viewerPart('hint').textContent=kind==='video'?'A still frame; drag the slider to choose another. Video is not played.':'Waveform of the whole file. Audio is not played.'; }
    viewerPart('keys').textContent=`← → other files${kind==='pdf'?' · PgUp PgDn pages':''}${zooms?' · + − 0 zoom':''} · F full screen · Esc close`;
  }
  function viewerDo(k){
    if(k==='prev'||k==='next'){ const n=V.list.length; if(n<2) return; V.i=(V.i+(k==='next'?1:n-1))%n; V.page=1; V.pos=MP.DEFAULT_POSITION; viewerPart('frame').value=String(V.pos); return viewerLoad(); }
    if(k==='pgup'||k==='pgdn'){ const p=V.page+(k==='pgdn'?1:-1); if(viewerKind()!=='pdf'||p<1||p>V.pages) return; V.page=p; return viewerLoad(); }
    if(k==='full') return viewerFull(!V.full);
    if(!viewerZooms()||!V.img) return;
    if(k==='in') viewerScale(V.scale*1.25); else if(k==='out') viewerScale(V.scale/1.25); else if(k==='fit') viewerFit(); else if(k==='one'){ V.x=0; V.y=0; viewerScale(1); }
  }
  function openViewer(id){
    // The files that have a preview, and those of another kind that were not asked for one yet (the viewer asks).
    const seen=f=>(LOOKS.get(`${lookKey(f)}?size=${LOOK_SIZE}`)||{status:'ready'}).status;
    const list=R.files.filter(f=>MP.kindOf(f.name)!=='other'&&['ready','loading'].includes(seen(f))), i=list.findIndex(f=>f.id===id); if(i<0) return;
    Object.assign(V,{list,i,page:1,pos:MP.DEFAULT_POSITION,scale:1,fit:1,x:0,y:0,full:false,img:null,pages:1,drag:null});
    const a=(k,label,text,key)=>`<a class="link" data-mv="${k}" aria-label="${label}" title="${label}${key?` · ${key}`:''}">${text}</a>`;
    sheet(`<div class="mt-v"><h2 data-mv="name"></h2><p class="sub" data-mv="detail"></p>
      <div class="mt-view" data-mv="stage"><p class="faint" data-mv="msg" aria-live="polite"></p></div>
      <div class="mt-vbar">${a('prev','Previous file','‹','←')}<span data-mvg="zoom">${a('out','Zoom out','−','−')}<span class="mono" data-mv="level"></span>${a('in','Zoom in','+','+')}${a('fit','Fit to window','Fit','0')}${a('one','Actual size (100%)','100%')}</span><span data-mvg="page"></span><label class="faint" data-mvg="frame">Frame <input type="range" min="0" max="100" step="5" value="${V.pos}" data-mv="frame" aria-label="Frame position"><span class="mono" data-mv="pos"></span></label>${a('next','Next file','›','→')}${a('full','Full screen','⤢','F')}</div>
      <p class="faint mt-vhint" data-mv="hint"></p><p class="faint mt-vhint" data-mv="keys"></p><div class="acts"><button class="btn primary" data-act="close">Close</button></div></div>`,true);
    const sh=$('#sheet'), box=$('.mt-v',sh), stage=viewerPart('stage'), mid=e=>{ const b=stage.getBoundingClientRect(); return [e.clientX-b.left-b.width/2,e.clientY-b.top-b.height/2]; };
    sh.classList.add('mt-vsheet'); sh.setAttribute('aria-label',VIEWER);
    box.onclick=e=>{ const el=e.target.closest('a[data-mv]'); if(el&&!el.getAttribute('aria-disabled')) viewerDo(el.dataset.mv); };
    box.oninput=e=>{ if(e.target.dataset.mv==='frame') viewerPart('pos').textContent=`${e.target.value}%`; };
    box.onchange=e=>{ if(e.target.dataset.mv==='frame'){ V.pos=Number(e.target.value); viewerLoad(); } };
    stage.onwheel=e=>{ if(!V.img) return; e.preventDefault(); viewerScale(V.scale*Math.exp(-e.deltaY*(e.ctrlKey?0.01:0.0015)),...mid(e)); };
    stage.ondblclick=e=>{ if(!V.img) return; if(Math.abs(V.scale-V.fit)<1e-6) viewerScale(1,...mid(e)); else viewerFit(); };
    stage.onpointerdown=e=>{ if(!V.img||e.button!==0) return; V.drag={id:e.pointerId,x:e.clientX-V.x,y:e.clientY-V.y}; try{ stage.setPointerCapture(e.pointerId); }catch(_){ /* the drag still follows the pointer over the stage */ } };
    stage.onpointermove=e=>{ if(V.drag&&V.drag.id===e.pointerId){ V.x=e.clientX-V.drag.x; V.y=e.clientY-V.drag.y; viewerApply(); } };
    stage.onpointerup=stage.onpointercancel=e=>{ if(V.drag&&V.drag.id===e.pointerId) V.drag=null; };
    viewerLoad();
  }
  // The viewer's keys, before the window's own (Esc closes a sheet there; here it leaves full screen first).
  document.addEventListener('keydown',e=>{
    if(e.metaKey||e.ctrlKey||e.altKey||!viewerBox()) return;
    if(e.key==='Escape'){ if(V.full){ e.preventDefault(); e.stopPropagation(); viewerFull(false); } return; }
    const k={ArrowLeft:'prev',ArrowRight:'next',f:'full',F:'full',PageDown:'pgdn',PageUp:'pgup','+':'in','=':'in','-':'out',_:'out',0:'fit'}[e.key];
    if(!k||/^pg/.test(k)&&viewerKind()!=='pdf'||/^(in|out|fit)$/.test(k)&&!viewerZooms()) return;
    e.preventDefault(); e.stopPropagation(); viewerDo(k);
  },true);
  window.addEventListener('resize',()=>{ if(viewerBox()&&viewerZooms()&&V.img){ const atFit=Math.abs(V.scale-V.fit)<1e-6; viewerMeasure(); if(atFit) viewerFit(); } });
  // When the viewer has gone (Close, Esc, a click outside, another dialog), the dialog is no longer called by its name,
  // and once it has faded it is no longer the viewer's size.
  new MutationObserver(()=>{ const s=$('#sheet'); if(viewerBox()||s.getAttribute('aria-label')!==VIEWER) return; s.removeAttribute('aria-label');
    setTimeout(()=>{ if(!viewerBox()) s.classList.remove('mt-vsheet','mt-vfull'); },s.classList.contains('on')?0:260); }).observe($('#sheet'),{attributes:true,attributeFilter:['class'],childList:true});
  const kindTabs=()=>{ const ks=batchKinds();
    return ks.length>1?`<div class="ttabs" role="tablist">${ks.map(k=>{ const d=k===R.kind?R.opId:(R.drafts[k]||{}).opId||(M.firstAvailable(R.caps,k)||{}).id, tl=MC.tileForOperation(d);
      return `<button role="tab" aria-selected="${k===R.kind}" data-fi="kind" data-k="${k}">${esc(M.KIND_LABEL[k])} · ${R.files.filter(f=>kindOfFile(f)===k).length}${tl?` · ${esc(tl.title)}`:''}</button>`; }).join('')}</div>`:''; };
  function tilesHTML(){
    const off=[];
    const tiles=(MC.taskTiles[R.kind]||[]).map(tile=>{ const os=tile.ops.map(op).filter(Boolean); if(!os.length) return '';
      const ok=os.some(o=>o.available), why=ok?'':(os[0].reason||'Not available on this Mac'); if(!ok){ off.push([tile.title,why]); return ''; }
      return `<button class="mt-tile" aria-pressed="${tile.ops.includes(R.opId)}" data-fi="task" data-t="${esc(tile.ops.find(id=>(op(id)||{}).available)||tile.ops[0])}"${R.running?' aria-disabled="true"':''}><b>${esc(tile.title)}</b><span>${esc(tile.hint)}</span></button>`; }).join('');
    const ks=batchKinds(), cur=(MC.taskTiles[R.kind]||[]).find(t=>t.ops.includes(R.opId)), variants=cur&&cur.ops.length>1?cur.ops.filter(op):[];
    return `<div class="card"><h2>What to do with these files${ks.length<2?` · ${esc(M.KIND_LABEL[R.kind])}`:''}</h2><div class="mt-tiles">${tiles}</div>${off.length?`<p class="faint mt-off" title="${esc([...new Set(off.map(x=>x[1]))].join(' '))}">Not in this version yet: ${esc(off.map(x=>x[0]).join(', '))}.</p>`:''}
      ${variants.length>1?`<div class="fields" style="margin-top:10px">${fiF.seg('variant',`${cur.title} type`,variants.map(id=>MC.variantLabels[id]||id),MC.variantLabels[R.opId]||R.opId)}</div>`:''}
      ${R.caps?'':R.capsErr?`<p class="fi-chk" data-tone="bad" style="margin-top:10px">${esc(R.capsErr)}</p>`:'<p class="faint" style="font-size:12.5px;margin-top:10px">Loading operation availability…</p>'}</div>`;
  }
  /* The settings are shown twice, as fields and as JSON under Advanced settings (1.0.190 syncSettingsFromForm and
     renderSettings): a field that changes is in the box at once, the box edited is in the fields at once, and a box that
     is not a JSON object shows no fields and sends nothing. So what is on screen is what the job gets. */
  const jsonShown=()=>R.jsonBad?R.jsonText:JSON.stringify(R.options,null,1);
  const settingsProblem=opId=>R.jsonBad?'Operation settings must be a valid JSON object.':M.problem(MC,opId,R.options);
  function jsonEdited(text){
    let o=null; try{ o=JSON.parse(text); }catch(_){ o=null; }
    if(!o||typeof o!=='object'||Array.isArray(o)){ R.jsonBad=true; R.jsonText=text; return; }
    R.options=o; R.jsonBad=false; R.status=''; R.finished=false;
  }
  function fieldsHTML(){
    const o=op(R.opId); if(!o) return '';
    if(R.jsonBad) return fiErr(settingsProblem(R.opId));
    const keys=Object.keys(R.options), w=M.warningFor(R.opId), err=settingsProblem(R.opId), logo=/watermark-overlay$/.test(R.opId);
    const logoF=logo?`<div class="fld fi-wide"><span class="lbl">Logo</span>${R.watermark?`<span style="font-size:13px">${esc(R.wmMsg)} · <a class="link" data-fi="nologo">Clear logo</a></span>`:`<span><a class="link acc" data-fi="logo">Choose logo…</a> <span class="faint" style="font-size:12px">PNG, JPEG or WebP up to 5 MB</span></span>`}${R.wmMsg&&!R.watermark?`<div class="help"${R.wmBad?' data-tone="bad"':''}>${esc(R.wmMsg)}</div>`:!R.watermark?'<div class="help">No logo selected. Choose one before preparing a watermark copy.</div>':''}</div>`:'';
    return `${keys.length||logo?`<div class="fields">${keys.map(k=>field(k,R.options[k])).join('')}${logoF}</div>`:'<p class="faint" style="font-size:13px">No settings for this task.</p>'}
      ${w?`<div class="${w.strong?'mt-warn':'rnote'}" role="note"${w.strong?'':' style="border-radius:10px;margin-top:10px"'}>${esc(w.text)}</div>`:''}${M.helpFor(R.opId)&&!keys.includes('preserveMetadata')?`<p class="help" style="margin-top:8px;font-size:12.5px;color:var(--ink-3)">${esc(M.helpFor(R.opId))}</p>`:''}${o.available?'':fiErr(o.reason||'No local adapter is available.')}${fiErr(err)}`;
  }
  function settingsHTML(){
    const o=op(R.opId); if(!o) return '';
    return `<div class="card"><h2>Settings</h2><div data-mt="fields">${fieldsHTML()}</div>
      <details class="mt-adv"${R.adv?' open':''}><summary data-fi="adv">Advanced settings</summary><p class="help">The same settings as JSON. Edits here update the fields above.</p><textarea class="ta mono" data-fiin="json" spellcheck="false" style="min-height:90px" aria-label="Operation settings as JSON">${esc(jsonShown())}</textarea></details>
      <p style="margin-top:10px;font-size:13px"><a class="link${o.available?'':' fi-dim'}" data-fi="def">Use these settings next time</a>${R.defaults[R.opId]?' <span class="chip-n">Saved</span>':''}</p></div>`;
  }
  function linkHTML(){
    return `<details class="mt-link"${R.linkOpen||R.link?' open':''}><summary data-fi="linkopen">Or use a link</summary>
      ${R.link?`<div class="fi-fbar">${ico('link')}<div><b>${esc(R.link.host)} · ${esc(R.link.contentType)} · ${R.link.sizeBytes==null?'size unknown':esc(M.size(R.link.sizeBytes))} · expires in ${Number(R.link.expiresInSeconds)||0} seconds</b><span class="faint">Link checked. The file is not downloaded until you press the button above.</span></div><a class="link" data-fi="unlink" style="margin-left:auto">Remove link</a></div>`
      :`<div class="mt-linkrow"><div class="input"><input type="url" data-fiin="url" value="${esc(R.url)}" maxlength="2048" placeholder="https://example.org/photo.webp" aria-label="Public HTTPS media link"></div><a class="link acc" data-fi="check">${R.checking?'Checking public link…':'Check link'}</a></div>
       <p class="help">A direct link to an image, video, PDF or audio file. Public HTTPS only; YouTube and X pages, sign-in links and private network addresses are refused.</p>`}
      ${R.linkMsg&&!R.link?`<p class="fi-chk" data-tone="${R.linkBad?'bad':'ok'}">${esc(R.linkMsg)}</p>`:''}
      <p class="faint" style="font-size:12px;margin-top:6px">OfficeKit checks the link and file details first. The file is fetched only after you press the button above. It is processed on this device and the result stays in OfficeKit until you save it.</p></details>`;
  }
  // A mix of tasks, or a batch that didn't shrink, wasn't "compressed": it is ready.
  function doneVerb(all){
    const v=R.pipe?'prepared':M.resultVerb(MC,R.opId,R.options), ok=all.filter(x=>x.state==='ready'), add=k=>ok.reduce((a,x)=>a+(+x[k]||0),0);
    if(ok.length&&ok.length===all.length&&ok.every(M.kept)) return M.KEPT;
    return new Set(all.map(itemKind)).size>1||v==='compressed'&&ok.length&&add('outputBytes')>=add('inputBytes')?'ready':v;
  }
  function doneHTML(){
    const all=R.items, ready=all.filter(x=>x.state==='ready'), [noun,many]=M.resultNoun(MC,all,itemKind), verb=doneVerb(all);
    const measured=ready.filter(x=>Number.isSafeInteger(x.inputBytes)&&Number.isSafeInteger(x.outputBytes));
    const sv=ready.length&&measured.length===ready.length?M.saving(measured.reduce((a,x)=>a+x.inputBytes,0),measured.reduce((a,x)=>a+x.outputBytes,0)):'';
    const failed=all.length-ready.length, canRetry=x=>['failed','cancelled'].includes(x.state)&&R.files.some(f=>f.id===x.fileId);
    const go=!!R.after&&afterValid(R.after); // an "After saving" choice: each copy not saved yet can be saved and handed on
    const rows=all.map(x=>{ const s=(R.saves.get(x.artifactId)||{}).state;
      const f=R.files.find(y=>y.id===x.fileId); return `<div class="li">${f?look(f):''}<b>${esc(x.state==='ready'?x.outputName||x.name:x.name)}</b>${x.state==='ready'?`<span>${esc(M.detailLine(x))}${s==='missing'?' · <span class="fi-bad">Retry this file to prepare a fresh copy.</span>':''}</span>${x.artifactId?s==='saved'||s==='download-started'?`<span class="chip-ok">${s==='saved'?'Saved':'Download started'}</span>`:s==='missing'?'<span class="chip-warn">Needs a new copy</span>':`${go?`<a class="row-act" data-fi="save2" data-a="${esc(x.artifactId)}">Save and continue</a>`:''}<a class="row-act" data-fi="save1" data-a="${esc(x.artifactId)}">Save</a>`:''}`
        :`<span class="fi-bad">${esc(M.failure(MC,x))}</span>${canRetry(x)||s==='missing'?`<a class="link" data-fi="retry" data-f="${esc(x.fileId)}">Try this file again</a>`:''}`}</div>`; }).join('');
    return `<div class="card mt-done"><h2>${esc(M.batchHeadline({ok:ready.length,total:all.length,noun,many,verb}))}</h2>
      ${sv||failed&&ready.length?`<p class="muted" style="font-size:13px">${esc([sv,failed&&ready.length?'Download saves only the files that worked.':''].filter(Boolean).join(' '))}</p>`:''}
      <p class="faint" style="font-size:12.5px">${ready.length>1||all.length>1?'Your originals are unchanged.':'Your original is unchanged.'} Results stay available for 30 minutes or until OfficeKit closes.</p>
      <div class="rlist">${rows}</div>
      ${afterHTML()}
      <p style="margin-top:12px;font-size:13px">${R.files.length?'<a class="link" data-fi="again">Change the tasks and run again</a> · ':''}<a class="link" data-fi="more">Prepare more ${esc(many)}</a></p></div>`;
  }
  /* A link and the Screenshot Editor's edited copy are for one job, so they leave the batch once the job is accepted.
     What the job was given stays known (the host and the file name only) while its progress or its result is on
     screen: 1.0.190 showed the result whenever a job had finished, with or without a file still chosen. */
  const sentOf=(link,staged)=>link||staged?{link:link?{host:String(link.host||'')}:null,staged:staged?{filename:String(staged.filename||'')}:null}:null;
  const jobShown=()=>!!(R.running||R.finished&&R.items.length);
  // A pipeline in one line: its kind, its steps in order, and how its copies are named (1.0.190 renderPipelines).
  const pipeLine=p=>`${String(p.media).toUpperCase()} · ${p.operations.map(s=>autoName(s.operationId)).join(' → ')} · ${p.outputNameTemplate||'numbered copy'}`;
  const pipeHTML=()=>R.pipe?`<div class="fi-fbar mt-pipe">${ico('sliders')}<div><b>“${esc(R.pipe.name)}” selected</b><span class="faint">${esc(pipeLine(R.pipe))} · It runs locally and remains paused for automatic triggers.</span></div><a class="link" data-fi="unpipe" style="margin-left:auto"${R.running?' aria-disabled="true"':''}>Clear</a></div>`:'';
  function prepareHTML(){
    const sent=jobShown()&&R.sent||{}, present=R.files.length||R.link||R.staged||jobShown();
    const drop=`<div class="drop fi-tall" data-drop><span class="di">${ico('drop')}</span><div><b>Drop images, videos, PDFs or audio</b><span>Up to 30 files. Types can be mixed. Originals are never changed.</span></div><button class="btn" data-fi="choose">${ico('plus')}Choose files…</button></div>`;
    if(!present) return `${R.pipe?`<div style="margin-bottom:12px">${pipeHTML()}</div>`:''}${drop}${linkHTML()}`;
    const total=R.files.reduce((a,f)=>a+(Number.isSafeInteger(f.size_bytes)?f.size_bytes:0),0)+(R.link&&Number.isSafeInteger(R.link.sizeBytes)?R.link.sizeBytes:0)+(R.staged?R.staged.sizeBytes:0), left=R.files.length-checked().length, count=R.files.length+(R.link||sent.link?1:0)+(R.staged||sent.staged?1:0);
    const sum=[`${count} ${count===1?'file':'files'}`,total?M.size(total):'',left?`${left} left out`:'',R.link?`link from ${R.link.host}, fetched when you prepare`:sent.link?`link from ${sent.link.host}`:'',R.staged?`${R.staged.filename} · edited copy · expires in ${Number(R.staged.expiresInSeconds)||0} seconds`:sent.staged?`${sent.staged.filename} · edited copy`:''].filter(Boolean).join(' · ');
    const strip=`<div class="mt-strip"><span class="mt-sum">${esc(sum)}</span><a class="link" data-fi="panel" aria-expanded="${R.panel}">${R.panel?'Done':'Add or remove'}</a></div>`;
    const panel=R.panel?`<div class="card mt-panel"><h2>Files</h2>${R.files.map((f,i)=>{ const k=kindOfFile(f);
      return `<div class="mt-frow${k===R.kind?' on':''}"><span class="ck" role="checkbox" aria-checked="${f.checked!==false}" tabindex="0" data-fi="tog" data-ix="${i}" aria-label="Prepare ${esc(f.name)}">${ico('check')}</span><span class="ftype ${ftype(f.name)}">${esc(ext(f.name))}</span><div class="fn"><b title="${esc(f.name)}">${esc(f.name)}</b><span data-lookd="${esc(lookKey(f))}">${esc(lookText(f,M.size(f.size_bytes)||'Size unavailable'))}</span></div>${k?`<a class="row-act" data-fi="fset" data-ix="${i}" aria-label="Settings for ${esc(f.name)}">Settings</a>`:''}<a class="row-act" data-fi="frm" data-ix="${i}" aria-label="Remove ${esc(f.name)} from this batch" title="Remove from this batch"${R.running?' aria-disabled="true"':''}>×</a></div>`; }).join('')}
      <p class="help" style="margin-top:8px">Select a file’s Settings to edit the settings for its type. Unchecked files are left out of this run. Dropping more files on this page also adds them.</p><p style="margin-top:8px"><a class="link acc" data-fi="add">Add files…</a> · <a class="link" data-fi="panel">Done</a></p>${linkHTML()}</div>`:'';
    const looks=looksHTML(), work=R.finished&&!R.running&&R.items.length?doneHTML():R.running?`<div>${workCard({key:st.spec.id,...wkRead(R.progress||'Preparing…')})}${R.items.length?`<div class="rlist" style="margin-top:10px">${R.items.map(x=>{ const f=R.files.find(y=>y.id===x.fileId); return `<div class="li">${f?look(f):''}<b>${esc(x.name)}</b><span>${esc({queued:'Waiting',running:'Working…',ready:'Done',failed:'Couldn’t be done',cancelled:'Stopped'}[x.state]||x.state)}</span></div>`; }).join('')}</div>`:''}</div>`:`${kindTabs()}<div class="${looks?'mt-work':''}">${looks?`<div>${looks}</div>`:''}<div>${R.pipe?pipeHTML():tilesHTML()+settingsHTML()}</div></div>`;
    return `${strip}${panel}<div>${work}</div>`;
  }
  /* ── Automatic: a folder that prepares what is put into it, and ⌃⇧C for the picture on the clipboard. What to do is a
     saved recipe (/api/media-pipelines) of one to eight steps; the shell asks for the folder, watches it while the app is
     open and gives the page its name only. ── */
  const AU={steps:[],watches:null,recipes:[],msg:'',bad:false,ok:false,busy:false,timer:0,clip:'',zones:null,zname:'',zpipe:'',zbusy:false,finder:undefined,finderBusy:false,finderErr:''};
  const askPaid=spec=>{ const t=BYID[spec.id]; return !t||canRun(t)||gate(t.n,toolIcon(t),()=>openTool(t.id,true)); };
  const autoSay=(text,bad=false,ok=false)=>{ AU.msg=text; AU.bad=bad; AU.ok=ok; };
  const autoOps=kind=>(MC.taskTiles[kind]||[]).flatMap(tile=>tile.ops.map(op).filter(o=>o&&o.available&&!/watermark-overlay$/.test(o.id)&&!M.problem(MC,o.id,startOptions(o.id))).map(o=>[o.id,tile.ops.length>1&&MC.variantLabels[o.id]?`${tile.title} · ${MC.variantLabels[o.id]}`:tile.title]));
  const autoName=id=>{ for(const k of MC.kinds){ const hit=autoOps(k).find(x=>x[0]===id); if(hit) return hit[1]; } return (op(id)||{}).label||id; };
  const autoSelect=(attr,label,value,kinds,first)=>`<div class="input sel"><select ${attr} aria-label="${label}">${first?`<option value="">${first}</option>`:''}${kinds.map(k=>{ const list=autoOps(k); return list.length?`<optgroup label="${esc(M.KIND_LABEL[k])}">${list.map(([id,l])=>`<option value="${id}"${id===value?' selected':''}>${esc(l)}</option>`).join('')}</optgroup>`:''; }).join('')}</select></div>`;
  const kindOfOp=id=>MC.kinds.find(k=>autoOps(k).some(x=>x[0]===id));
  async function autoLoad(quiet){
    const finder=finderLoad(); // the switch is dimmed from now until Finder has answered
    try{ const [w,r,b]=await Promise.all([api('/api/media-folder-watches',undefined,'Watched folders could not be read.'),api('/api/media-pipelines',undefined,'Saved recipes could not be read.'),api('/api/media-pipeline-triggers',undefined,'The clipboard setting could not be read.')].map(p=>p.then(x=>x.json())));
      AU.watches=Array.isArray(w)?w:[]; AU.recipes=Array.isArray(r)?r:[]; const c=AU.recipes.find(x=>b&&x.id===b.clipboard); AU.clip=c&&c.operations.length===1?c.operations[0].operationId:'image-optimize'; if(!quiet&&AU.bad) autoSay(''); }
    catch(e){ if(!quiet){ AU.watches=AU.watches||[]; autoSay(e.message,true); } }
    // The zones are read on their own: a service without them still shows the folders and the pipelines.
    try{ const z=await (await api('/api/media-preset-zones',undefined,'Preset zones could not be loaded.')).json(); AU.zones=Array.isArray(z)?z:[]; }
    catch(e){ AU.zones=AU.zones||[]; if(!quiet&&!AU.bad) autoSay(e.message,true); }
    await finder;
    if(here()&&R.tab!=='Prepare') R.draw();
  }
  function autoTick(){ clearTimeout(AU.timer); if(!here()||R.tab==='Prepare'||!(AU.watches||[]).some(w=>w.state==='watching')) return;
    AU.timer=setTimeout(async()=>{ if(!document.hidden&&!v0busy()){ const was=JSON.stringify(AU.watches); try{ AU.watches=await (await api('/api/media-folder-watches')).json(); }catch(_){ /* the next look tries again */ } if(JSON.stringify(AU.watches)!==was&&here()&&R.tab!=='Prepare') R.draw(); } autoTick(); },2500); }
  const v0busy=()=>{ const a=document.activeElement; return !!a&&a.tagName==='SELECT'&&!!a.closest('#v-tool'); }; // never redraw an open menu
  // The same steps with the same settings are the same recipe, so choosing a second folder does not save it again.
  async function autoRecipe(steps){
    const operations=steps.map(id=>({operationId:id,options:startOptions(id)})), same=AU.recipes.find(r=>JSON.stringify(r.operations.map(x=>[x.operationId,x.options]))===JSON.stringify(operations.map(x=>[x.operationId,x.options])));
    if(same) return same;
    const r=await (await api('/api/media-pipelines',json('',{name:steps.map(autoName).join(', then ').slice(0,60),media:kindOfOp(steps[0]),operations,outputNameTemplate:null}),'These steps could not be saved.')).json();
    AU.recipes.push(r); return r;
  }
  async function autoWatch(){
    const inv=nativeInvoke(); if(!inv){ autoSay('Choose a folder from the OfficeKit desktop app.',true); return R.draw(); }
    if(AU.busy) return; AU.busy=true;
    try{ const r=await autoRecipe(AU.steps), w=await inv('media_folder_watch_open',{pipelineId:r.id});
      if(w){ AU.watches=[...(AU.watches||[]).filter(x=>x.id!==w.id),w]; autoSay(`Watching ${w.folderName}. New files are prepared while OfficeKit is open.`); } else autoSay(''); }
    catch(e){ autoSay((e&&e.message)||(typeof e==='string'?e:'')||'This folder could not be watched.',true); }
    finally{ AU.busy=false; if(here()) R.draw(); }
  }
  async function autoPause(id,paused){
    try{ const w=await (await api(`/api/media-folder-watches/${encodeURIComponent(id)}`,json('',{paused},'PATCH'),'This folder could not be changed.')).json(); AU.watches=AU.watches.map(x=>x.id===id?w:x); autoSay(paused?`${w.folderName} is paused.`:`Watching ${w.folderName} again.`); }
    catch(e){ autoSay(e.message,true); } if(here()) R.draw(); }
  async function autoStop(id){
    const w=AU.watches.find(x=>x.id===id);
    try{ await api(`/api/media-folder-watches/${encodeURIComponent(id)}`,{method:'DELETE'},'This folder could not be removed.'); AU.watches=AU.watches.filter(x=>x.id!==id); autoSay(`${w?w.folderName:'The folder'} is no longer watched. Its files stay where they are.`); }
    catch(e){ autoSay(e.message,true); } if(here()) R.draw(); }
  const hotkeyOn=()=>{ try{ return localStorage.getItem(HOTKEY_KEY)==='true'; }catch(_){ return false; } };
  async function setHotkey(on){
    const inv=nativeInvoke(); if(!inv){ autoSay('Turn this on in the OfficeKit desktop app.',true); return R.draw(); }
    try{ if(await inv('media_clipboard_hotkey_set_enabled',{enabled:on})!==on) throw Error('The shortcut could not be changed.'); try{ localStorage.setItem(HOTKEY_KEY,String(on)); }catch(_){ /* it stays on until the app quits */ } autoSay(on?'⌃⇧C is on. The clipboard is read only when you press it.':'⌃⇧C is off.'); }
    catch(e){ autoSay((e&&e.message)||(typeof e==='string'?e:'')||'The shortcut could not be changed.',true); } if(here()) R.draw(); }
  async function setClip(id){
    try{ const r=await autoRecipe([id]); await api('/api/media-pipeline-triggers/clipboard',json('',{pipelineId:r.id},'PUT'),'This could not be saved.'); AU.clip=id; autoSay(`⌃⇧C now does this: ${autoName(id)}.`); }
    catch(e){ autoSay(e.message,true); } if(here()) R.draw(); }
  /* ── Finder's right-click menu (1.0.190 initFinderAction; owner approval 2026-12-25, mock `media-finder-quick-action`):
     one switch for the Quick Action "Optimize Image with OfficeKit". Its state is read from the Mac each time the tab
     opens (AU.finder: on, off, taken = another Quick Action has the name, unread, none = not a Mac); on adds it and
     off removes it. A failed change is the alert toast and a line under the row's name, until the next try. ── */
  const finderText=e=>(e&&e.message)||(typeof e==='string'?e:'');
  const finderHTML=()=>{ if(AU.finder==='none') return '';
    const on=AU.finder==='on', stuck=AU.finder==='taken'||AU.finder==='unread';
    const bad=AU.finder==='taken'?'Finder already has a different Quick Action with this name. OfficeKit will not replace one it did not add; remove it in Finder first.':AU.finder==='unread'?'OfficeKit could not see whether this is in Finder. Open Automatic again to try once more.':AU.finderErr;
    return `<div class="card mt-ac"><h2>In Finder’s right-click menu</h2><div class="mt-wrow"><div class="fn"><b>Optimize Image with OfficeKit</b>${bad?`<span class="fi-bad">${bad}</span>`:'<span>Select pictures in Finder, right-click and choose Quick Actions. A smaller, numbered copy is saved beside each one.</span>'}</div><span class="pg-swc" role="switch" tabindex="0" data-fk="finder" data-v="${on?'off':'on'}" aria-label="Optimize Image with OfficeKit in Finder" aria-checked="${on}"${AU.finderBusy||stuck?' aria-disabled="true"':''}><span class="sw"></span></span></div></div>`; };
  async function finderLoad(){
    const inv=nativeInvoke(); if(!inv||!unlocked()) return;
    AU.finderBusy=true;
    try{ AU.finder=await inv('media_finder_action_status')==='installed'?'on':'off'; }
    catch(e){ const m=finderText(e); AU.finder=/already uses the OfficeKit name/i.test(m)?'taken':/supported on macOS/i.test(m)?'none':'unread'; }
    finally{ AU.finderBusy=false; }
  }
  async function setFinder(on){
    const inv=nativeInvoke(); if(!inv){ autoSay('Turn this on in the OfficeKit desktop app.',true); return R.draw(); }
    if(AU.finderBusy) return;
    if(AU.finder===undefined) await finderLoad(); // pressed before the tab read it
    if(AU.finder!==(on?'off':'on')){ if(here()) R.draw(); return; }
    AU.finderBusy=true; AU.finderErr=''; if(here()) R.draw();
    let failed=null;
    try{ await inv(on?'media_finder_action_install':'media_finder_action_remove'); }catch(e){ failed=e; }
    await finderLoad(); // what Finder has now, whether the change worked or not
    if(!failed&&AU.finder===(on?'on':'off')) autoSay(on?'Added to Finder. Right-click a picture, then Quick Actions › Optimize Image with OfficeKit.':'Removed from Finder. Your pictures and their copies stay where they are.',false,on);
    else { autoSay('');
      if(AU.finder===(on?'off':'on')) AU.finderErr=on?'It could not be added to Finder. Turn it on to try again.':'It could not be removed from Finder. Turn it off to try again.';
      window.OfficeKitToastError(`${(finderText(failed)||(on?'The Finder Quick Action could not be installed':'The Finder Quick Action could not be removed')).replace(/\.$/,'')}.`); }
    if(here()) R.draw();
  }
  /* Saved pipelines (1.0.190 renderPipelines / savePipeline / deletePipeline): every one the local service keeps, also
     those made here for a folder or for ⌃⇧C, or by the command line or an agent. "Use pipeline" takes one to Prepare for
     the files chosen there; Delete asks the service, which refuses one a zone or a trigger still uses. */
  async function autoSave(){
    if(AU.busy||!AU.steps.length) return; AU.busy=true; const had=AU.recipes.length;
    try{ const p=await autoRecipe(AU.steps);
      if(AU.recipes.length===had) autoSay(`“${p.name}” is already saved.`);
      else { if(!R.running&&pipeReady(p)) usePipe(p); autoSay(`“${p.name}” saved paused. Choose files and run it when ready.`); } }
    catch(e){ autoSay(e.message,true); }
    finally{ AU.busy=false; if(here()) R.draw(); }
  }
  async function autoDelete(id){
    try{ await api(`/api/media-pipelines/${encodeURIComponent(id)}`,{method:'DELETE'},'The pipeline could not be deleted.'); AU.recipes=AU.recipes.filter(x=>x.id!==id); if(R.pipe&&R.pipe.id===id&&!R.running) dropPipe(); autoSay('Pipeline deleted. Files and previous results are unchanged.'); }
    catch(e){ autoSay(e.message,true); } if(here()) R.draw(); }
  function pipesHTML(){
    const rows=AU.recipes.map(p=>{ const ok=pipeReady(p), on=!!R.pipe&&R.pipe.id===p.id;
      return `<div class="mt-wrow" data-pipe="${esc(p.id)}"><div class="fn"><b>${esc(p.name)}</b><span>${esc(pipeLine(p))}${ok?'':' · has a step this Mac cannot run'}</span></div><span class="chip-n">Paused</span><button class="row-act" data-fi="usepipe" data-p="${esc(p.id)}" aria-label="${on?'Selected':'Use pipeline'}: ${esc(p.name)}"${ok&&!R.running?'':' disabled style="opacity:.45;cursor:default"'}>${on?'Selected':'Use pipeline'}</button><button class="row-act" data-fi="delpipe" data-p="${esc(p.id)}" aria-label="Delete pipeline ${esc(p.name)}">Delete</button></div>`; }).join('');
    return `<div class="card mt-ac"><h2>Saved pipelines</h2><p class="mt-p">Save local recipes and run them on selected files. Every pipeline starts paused: it runs when you use it, or for a folder or a shortcut you set up. Files are processed on this device. Original files are preserved.</p>
      ${rows?`<div class="mt-list" style="margin-top:10px">${rows}</div>`:AU.watches?'<p class="help" style="margin-top:10px">No saved pipelines yet.</p>':''}
      ${AU.steps.length?`<p class="help" style="margin-top:10px"><a class="link acc" data-fi="savepipe">Save paused pipeline</a> <span class="faint">from the steps chosen above: ${esc(AU.steps.map(autoName).join(', then '))}</span></p>`:''}</div>`;
  }
  /* Preset zones (1.0.190 renderPresetZones / createPresetZone / updatePresetZone / deletePresetZone): a named drop area
     bound to a saved pipeline. A zone is off until it is enabled, for this session only; while it is on and this tab
     shows, files dropped on it become the batch and its pipeline runs on them at once (zoneDrop). "Use preset" takes the
     pipeline to Prepare instead. */
  const zoneOf=id=>(AU.zones||[]).find(z=>z.id===id);
  async function zoneAdd(){
    const name=AU.zname.trim(), pipelineId=AU.zpipe;
    if(!name||!pipelineId){ autoSay('Enter a zone name and choose a saved pipeline.',true); return R.draw(); }
    if(AU.zbusy) return; AU.zbusy=true;
    try{ const z=await (await api('/api/media-preset-zones',json('',{name,pipelineId}),'The preset zone could not be saved.')).json(); AU.zones=[...(AU.zones||[]),z]; AU.zname=''; autoSay(`“${z.name}” saved off. Enable it for this session when ready.`); }
    catch(e){ autoSay(e.message,true); }
    finally{ AU.zbusy=false; if(here()) R.draw(); }
  }
  async function zoneSet(id){
    const z=zoneOf(id); if(!z) return; const enabled=!z.enabled;
    try{ const got=await (await api(`/api/media-preset-zones/${encodeURIComponent(id)}`,json('',{enabled},'PATCH'),'The preset zone could not be updated.')).json(); AU.zones=AU.zones.map(x=>x.id===id?got:x); autoSay(enabled?'Preset zone enabled for this session.':'Preset zone turned off.'); }
    catch(e){ autoSay(e.message,true); } if(here()) R.draw(); }
  async function zoneRemove(id){
    try{ await api(`/api/media-preset-zones/${encodeURIComponent(id)}`,{method:'DELETE'},'The preset zone could not be removed.'); AU.zones=(AU.zones||[]).filter(x=>x.id!==id); autoSay('Preset zone removed. Its pipeline and files are unchanged.'); }
    catch(e){ autoSay(e.message,true); } if(here()) R.draw(); }
  function zonesHTML(){
    const ready=AU.recipes.filter(pipeReady), off=' disabled style="opacity:.45;cursor:default"'; if(!ready.some(p=>p.id===AU.zpipe)) AU.zpipe='';
    const rows=(AU.zones||[]).map(z=>{ const p=AU.recipes.find(x=>x.id===z.pipelineId), ok=pipeReady(p), on=!!z.enabled&&ok;
      return `<div class="mt-zone" data-zone="${esc(z.id)}"><div class="mt-wrow"><div class="fn"><b>${esc(z.name)}</b><span>${p?esc(`${p.name} · ${String(p.media).toUpperCase()}`):'Saved pipeline is unavailable.'}</span></div><span class="${z.enabled?'chip-ok':'chip-n'}">${z.enabled?'Enabled · this session':'Off'}</span><button class="row-act" data-fi="zuse" data-z="${esc(z.id)}" aria-label="Use preset ${esc(z.name)}"${p&&!R.running?'':off}>Use preset</button><button class="row-act" data-fi="ztog" data-z="${esc(z.id)}" aria-label="${z.enabled?'Turn off':'Enable for session'}: ${esc(z.name)}"${ok&&!R.running?'':off}>${z.enabled?'Turn off':'Enable for session'}</button><button class="row-act" data-fi="zrem" data-z="${esc(z.id)}" aria-label="Remove preset zone ${esc(z.name)}">Remove</button></div>
        <div class="mt-zdrop${on?' on':''}" data-zone-id="${esc(z.id)}">${on?'Drop supported files here to prepare copies automatically':'Enable this zone to drop files on it'}</div></div>`; }).join('');
    return `<div class="card mt-ac"><h2>Preset zones</h2><p class="mt-p">Bind a named drop target to a saved pipeline. Enablement lasts for this session. Dropped files run locally and produce a separate copy to review and save; use “Use preset” to load the pipeline into Prepare instead.</p>
      <div class="mt-step" style="margin-top:12px"><span>New zone</span><div class="input"><input type="text" data-fiin="zname" value="${esc(AU.zname)}" maxlength="48" placeholder="Zone name" aria-label="Preset zone name"></div><div class="input sel"><select data-fk="zpipe" aria-label="Pipeline for preset zone"><option value="">Choose a saved pipeline</option>${ready.map(p=>`<option value="${esc(p.id)}"${p.id===AU.zpipe?' selected':''}>${esc(`${p.name} · ${String(p.media).toUpperCase()}`)}</option>`).join('')}</select></div></div>
      <p class="help" style="margin-top:10px"><a class="link acc" data-fi="addzone">Add zone</a> <span class="faint">All zones start off. Enable one for this session to register its drop target.</span></p>
      ${AU.zones?`<div class="mt-list" role="group" aria-label="Preset zones" style="margin-top:10px">${rows||'<p class="help">No preset zones yet.</p>'}</div>`:''}</div>`;
  }
  // What the last job did, said where the automatic ways of starting one are (1.0.190 "Latest outcome"; run() writes it).
  const latestHTML=()=>`<div class="card mt-ac"><h2>Latest outcome</h2><p class="mt-p" data-mt="latest">${R.latest?esc(R.latest):'No preparation run in this session yet. Results appear after you prepare files.'}</p></div>`;
  function autoHTML(){
    const all=ops(), ready=all.filter(o=>o.available).length, saved=Object.keys(R.defaults), kinds=MC.kinds.filter(k=>autoOps(k).length);
    if(!AU.steps.length||AU.steps.some(id=>!kindOfOp(id))) AU.steps=autoOps('image').length?[(autoOps('image').find(x=>x[0]==='image-optimize')||autoOps('image')[0])[0]]:[];
    const kind=kindOfOp(AU.steps[0]), many={image:'pictures',video:'videos',pdf:'PDFs',audio:'audio files'}[kind];
    const rows=(AU.watches||[]).map(w=>{ const on=w.state==='watching', last=w.lastOutcome, n=Number(w.processedCount)||0;
      return `<div class="mt-wrow"><span class="mt-wic">${ico('folder')}</span><div class="fn"><b>${esc(w.folderName)}</b><span>${esc(w.pipelineName)} · ${n?`${n} prepared`:on?'waiting for the first file':'nothing prepared yet'}</span>${last&&last.message?`<span${last.state==='error'?' class="fi-bad"':''}>${esc(last.filename?`${last.filename}: ${last.message}`:last.message)}</span>`:''}</div>
        <span class="pg-swc" role="switch" tabindex="0" data-fk="watch:${esc(w.id)}" data-v="${on?'off':'on'}" aria-label="Watch ${esc(w.folderName)}" aria-checked="${on}"><span class="sw"></span></span><button class="row-act" data-fi="unwatch" data-w="${esc(w.id)}" aria-label="Stop watching ${esc(w.folderName)}">Remove</button></div>`; }).join('');
    return `<div class="card mt-ac"><h2>A folder that does it for you</h2><p class="mt-p">Put a file in the folder and OfficeKit saves the prepared copy next to it. The file you put in is never changed. It works while OfficeKit is open.</p>
      ${rows?`<div class="mt-watch" aria-live="polite">${rows}</div>`:''}
      ${kind?`<div class="mt-new"><div class="mt-steps">${AU.steps.map((id,i)=>`<div class="mt-step"><span>${i?'then':'For each new file'}</span>${autoSelect(`data-fk="step:${i}"`,i?`Step ${i+1}`:'What to do',id,i?[kind]:kinds)}${i?`<button class="row-act" data-fi="unstep" data-ix="${i}" aria-label="Remove step ${i+1}">×</button>`:''}</div>`).join('')}
        ${AU.steps.length<8&&autoOps(kind).length>1?`<div class="mt-step"><span></span>${autoSelect('data-fk="step:add"','Add a step','',[kind],'+ Then also…')}</div>`:''}</div>
        <button class="btn" data-fi="watch"${AU.busy?' disabled':''}>${ico('folder')}Choose folder…</button><p class="help">Only ${many} in that folder are used. Each step uses the settings you saved for it under Prepare.</p></div>`:R.caps?'<p class="help">No task is available on this Mac.</p>':R.capsErr?'':`<p class="faint">Reading what this Mac can do…</p>`}</div>
      <div class="card mt-ac"><h2>The picture you just copied</h2><div class="mt-wrow"><div class="fn"><b>Press ⌃⇧C to prepare it</b><span>The new picture replaces the one on the clipboard, ready to paste. Nothing is read until you press.</span></div><span class="pg-swc" role="switch" tabindex="0" data-fk="hotkey" data-v="${hotkeyOn()?'off':'on'}" aria-label="⌃⇧C prepares the copied picture" aria-checked="${hotkeyOn()}"><span class="sw"></span></span></div>
        ${monRowHTML()}
        ${autoOps('image').length?`<div class="mt-step"><span>What to do</span>${autoSelect('data-fk="clip"','What ⌃⇧C does',AU.clip||'image-optimize',['image'])}</div>`:''}</div>
      ${finderHTML()}
      ${pipesHTML()}
      ${zonesHTML()}
      ${saved.length?`<div class="card mt-ac"><h2>Settings you saved</h2><div class="mt-list">${saved.map(id=>`<div class="mt-wrow"><div class="fn"><b>${esc(autoName(id))}</b><span>${esc(M.KIND_LABEL[id.split('-')[0]]||'')}</span></div><button class="row-act" data-fi="usedef" data-o="${esc(id)}">Open</button></div>`).join('')}</div><p class="help" style="margin-top:8px"><a class="link" data-fi="cleardef">Forget them all</a></p></div>`:''}
      ${latestHTML()}
      <details class="mt-link"><summary>For AI agents and the command line</summary><p class="help">The same tasks run from <span class="mono">OfficeKit.app/Contents/Resources/binaries/officekit-media</span>, also as an MCP server with <span class="mono">--mcp-server</span>. ${R.caps?`${ready} of ${all.length} operations available in this build.`:'Availability unavailable.'}</p></details>`;
  }

  BESPOKE['media-toolkit']=(spec,v,t)=>{
    const draw=()=>{ if(!here()) return; FI.bar=null;
      // Automatic is a long page whose rows redraw it: the place on the page is kept, so a zone switched on stays in view.
      const sc=$('#scroll'), keep=sc&&R.tab!=='Prepare'&&R.shown===R.tab?sc.scrollTop:null; R.shown=R.tab;
      v.innerHTML=`<div class="tool wide mt" style="max-width:1080px"><div class="ttabs" role="tablist">${[['Prepare','Prepare'],['Automations','Automatic']].map(([x,l])=>`<button role="tab" aria-selected="${x===R.tab}" data-fi="tab" data-t="${x}">${l}</button>`).join('')}</div><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}
        ${R.tab==='Prepare'?prepareHTML():autoHTML()}</div>`;
      hydrate(v); if(keep) sc.scrollTop=keep; bar(); syncDrop(); autoTick(); };
    const bar=()=>{ if(!here()) return;
      FI.bar=k=>{ if(k==='reveal') nativeInvoke()&&nativeInvoke()('result_reveal').catch(()=>toast('Finder could not show the saved file.')); };
      if(R.tab!=='Prepare'&&!R.running) return ownBar(esc(AU.msg),[],AU.bad?'bad':AU.ok?'ok':'');
      if(R.running) return ownBar(`<span class="spin"></span>${esc(R.progress||'Preparing…')}`,[{l:R.stopping?'Stopping…':'Cancel',dis:R.stopping,fn:cancel}]);
      const st0=R.status?(R.tone==='ok'&&R.lastSaved&&/^Saved /.test(R.status)?`${ico('check')}${esc(R.status)} <a class="link acc" data-fi="reveal">Show in Finder</a>`:esc(R.status)):'';
      if(R.finished&&R.items.length){ const n=savable().length, missing=R.items.find(x=>x.state==='ready'&&x.artifactId&&(R.saves.get(x.artifactId)||{}).state==='missing'&&R.files.some(f=>f.id===x.fileId));
        const [noun,many]=M.resultNoun(MC,R.items,itemKind), btns=[];
        if(missing) btns.push({l:`Retry ${(R.files.find(f=>f.id===missing.fileId)||missing).name}`,fn:paidOr(t,t.n,()=>run({retryFileId:missing.fileId}))});
        // Download here is for the copies not saved yet, so it never becomes "Show in Finder" for one that is (results.js savedBar).
        if(n){ savedEnd(); btns.push({l:n>1?`Download ${n} ${many}`:`Download ${noun}`,p:1,kc:['⌘','↩'],fn:paidOr(t,t.n,()=>save(savable(),false))}); }
        return ownBar(st0,btns,R.tone==='ok'?'ok':R.tone==='bad'?'bad':''); }
      const total=checked().length+(R.link?1:0)+(R.staged?1:0);
      // A pipeline is run as it was saved: "Prepare 3 files", no settings to correct, and never with a link.
      if(R.pipe){ const blocked=R.link?'Public link imports are only available in a manual operation, not a saved pipeline.':'';
        return ownBar(blocked?esc(blocked):st0||(total?esc(`${total} ready · originals are never changed`):'Choose files to begin'),
          [{l:total?`Prepare ${total} ${total===1?'file':'files'}`:'Prepare',p:1,kc:['⌘','↩'],dis:!total||!!blocked||!pipeReady(R.pipe),fn:paidOr(t,t.n,()=>run())}],blocked||R.tone==='bad'?'bad':R.tone==='ok'?'ok':''); }
      const err=R.caps?settingsProblem(R.opId):'', o=op(R.opId);
      const kinds=[...new Set(checked().map(kindOfFile))], lbl=M.runLabel(MC,total,kinds.length?kinds:[R.kind],kinds.length>1?kinds.map(k=>k===R.kind?R.opId:(R.drafts[k]||{}).opId||(M.firstAvailable(R.caps,k)||{}).id):R.opId);
      ownBar(err?esc(R.jsonBad?err:'Correct the highlighted operation settings before preparing files.'):st0||(total?esc(`${total} ready · originals are never changed`):'Choose files to begin'),
        [{l:lbl,p:1,kc:['⌘','↩'],dis:!total||!!err||!o||!o.available,fn:paidOr(t,t.n,()=>run())}],err||R.tone==='bad'?'bad':R.tone==='ok'?'ok':''); };
    R.draw=draw;
    fiWire(v,spec,{draw,
      set:(k,val)=>{ const [g,key]=k.split(':');
        if(k==='variant'){ const id=Object.keys(MC.variantLabels).find(x=>MC.variantLabels[x]===val); if(id&&(op(id)||{}).available) setOp(id); return; }
        if(g==='step'){ if(!askPaid(spec)) return; if(key==='add'){ if(val) AU.steps.push(val); } else { const i=+key, was=kindOfOp(AU.steps[0]); AU.steps[i]=val; if(!i&&kindOfOp(val)!==was) AU.steps=[val]; } return; }
        if(g==='watch'){ autoPause(key,val==='off'); return; }
        if(g==='hotkey'){ if(askPaid(spec)) setHotkey(val==='on'); return; }
        if(g==='monitor'){ if(askPaid(spec)) setMonitor(val==='on'); return; }
        if(g==='finder'){ if(askPaid(spec)) setFinder(val==='on'); return; }
        if(g==='clip'){ if(askPaid(spec)) setClip(val); return; }
        if(g==='zpipe'){ AU.zpipe=val; return; }
        if(g==='after'){ setAfter(val); return; }
        if(g!=='o'||!(key in R.options)) return;
        const tpl=MC.defaults[R.opId]&&key in MC.defaults[R.opId]?MC.defaults[R.opId][key]:R.options[key];
        if(val==='!') val=!R.options[key];
        else if(key==='quality'&&typeof tpl==='string') val=String(val).toLowerCase();
        else val=M.fromField(key,val,tpl);
        R.options[key]=val; R.finished=false; R.status=''; const box=$('[data-fiin="json"]',v); if(box) box.value=jsonShown(); bar(); },
      act:(k,el)=>{ const i=+(el&&el.dataset.ix);
        const go={
          tab:()=>{ R.tab=el.dataset.t; if(R.tab!=='Prepare'&&canRun(t)) autoLoad(); },
          watch:()=>{ if(gate(t.n,toolIcon(t),autoWatch)) autoWatch(); return 'async'; },
          unwatch:()=>{ autoStop(el.dataset.w); return 'async'; },
          unstep:()=>{ AU.steps.splice(i,1); },
          skipnext:()=>{ if(monOn()) MON.skip=true; },
          usepipe:()=>{ const p=AU.recipes.find(x=>x.id===el.dataset.p); if(!p||R.running||!pipeReady(p)) return; usePipe(p); R.tab='Prepare'; R.status=`“${p.name}” selected. It runs locally and remains paused for automatic triggers.`; R.tone=''; },
          unpipe:()=>{ if(R.running) return; dropPipe(); R.status=''; },
          savepipe:()=>{ if(askPaid(spec)) autoSave(); return 'async'; },
          delpipe:()=>{ autoDelete(el.dataset.p); return 'async'; },
          addzone:()=>{ if(askPaid(spec)) zoneAdd(); return 'async'; },
          ztog:()=>{ if(askPaid(spec)) zoneSet(el.dataset.z); return 'async'; },
          zrem:()=>{ zoneRemove(el.dataset.z); return 'async'; },
          zuse:()=>{ const z=zoneOf(el.dataset.z), p=z&&AU.recipes.find(x=>x.id===z.pipelineId); if(!p||R.running) return; usePipe(p); R.tab='Prepare'; R.status=`“${p.name}” loaded from preset “${z.name}”. Choose files and prepare copies.`; R.tone=''; },
          choose:()=>{ if(gate(t.n,toolIcon(t),()=>choose(false))) choose(false); return 'async'; },
          add:()=>{ if(!R.running&&gate(t.n,toolIcon(t),()=>choose(true))) choose(true); return 'async'; },
          panel:()=>{ R.panel=!R.panel; },
          linkopen:()=>{ R.linkOpen=!R.linkOpen; },
          check:()=>{ if(!R.checking&&gate(t.n,toolIcon(t),()=>{ openTool(t.id,true); checkLink(); })) checkLink(); return 'async'; }, // a paid request: held without a key, like Choose files
          unlink:()=>{ R.link=null; R.url=''; R.linkMsg='Link cleared. Other selected files remain.'; R.linkBad=false; },
          tog:()=>{ if(R.running) return; const f=R.files[i]; f.checked=f.checked===false; R.finished=false; },
          fset:()=>{ const k=kindOfFile(R.files[i]); dropPipe(); if(k&&k!==R.kind) selectKind(k); },
          frm:()=>{ if(R.running) return; R.files.splice(i,1); R.finished=false; if(!R.files.length) R.panel=false; followBatch(); },
          kind:()=>{ if(R.running) return; if(R.pipe){ R.pipe=null; R.kind=el.dataset.k; selectKind(R.kind,true); } else selectKind(el.dataset.k); },
          task:()=>{ if(el.getAttribute('aria-disabled')||R.opId===el.dataset.t) return; setOp(el.dataset.t); },
          logo:()=>{ pickLogo(); return 'async'; },
          nologo:()=>{ clearLogo().catch(e=>{ R.wmMsg=e.message; R.wmBad=true; }).then(draw); return 'async'; },
          adv:()=>{ R.adv=!R.adv; },
          def:()=>{ storeDefault(); return 'async'; },
          usedef:()=>{ const id=el.dataset.o, o=op(id); if(!o||!o.available) return; const k=id.split('-')[0]; delete R.drafts[k]; R.pipe=null; R.kind=k; R.opId=id; R.options=startOptions(id); R.jsonBad=false; R.tab='Prepare'; },
          cleardef:()=>{ clearDefaults(); return 'async'; },
          save1:()=>{ const x=R.items.find(y=>y.artifactId===el.dataset.a); if(x) paidOr(t,t.n,()=>save([x],true))(); return 'async'; },
          save2:()=>{ const x=R.items.find(y=>y.artifactId===el.dataset.a); if(x) paidOr(t,t.n,()=>handOn(x))(); return 'async'; },
          retry:()=>{ paidOr(t,t.n,()=>run({retryFileId:el.dataset.f}))(); return 'async'; },
          again:()=>{ R.finished=false; R.saves.clear(); R.status=''; },
          more:()=>{ reset(); return 'async'; },
          pg:()=>{ turnPage(el); return 'async'; },
        }[k];
        if(k==='input:url'){ R.url=el.value; return; }
        if(k==='input:zname'){ AU.zname=el.value; return; }
        if(k==='input:json'){ jsonEdited(el.value); const part=$('[data-mt="fields"]',v); if(part){ part.innerHTML=fieldsHTML(); hydrate(part); } return bar(); }
        if(go&&go()!=='async') draw(); }});
    // Number fields update on input without a redraw (focus and the bar's buttons stay put); a change re-checks them.
    v.onchange=(o=>e=>{ if(e.target.type==='number'){ const err=settingsProblem(R.opId); const box=$('.card .errline',v); if(!!err!==!!box) draw(); else if(box) $('span',box).textContent=err; return; } o(e); })(v.onchange);
    // A picture opens in the viewer on a double-click, or on Return or Space when it has the focus.
    v.ondblclick=e=>{ const a=e.target.closest('[data-view]'); if(a) openViewer(a.dataset.view); };
    v.onkeydown=(o=>e=>{ if((e.key==='Enter'||e.key===' ')&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&e.target.matches('[data-view]')){ e.preventDefault(); return openViewer(e.target.dataset.view); } o(e); })(v.onkeydown);
    draw(); loadCaps(); loadHand(); // what a saved copy can go on to is read once, with the page
  };
  BESPOKE_ACTION['media-toolkit']=()=>st.barFns&&st.barFns['b-act']&&!$('#b-act').disabled&&st.barFns['b-act']();

  async function storeDefault(){
    const o=op(R.opId); if(!o||!o.available) return;
    if(R.jsonBad){ toast('Operation settings must be a valid JSON object.'); return; }
    if(!MC.validLocalDefault(o.id,R.options)){ toast('These settings do not match the operation’s typed fields.'); return; }
    try{ const p=await (await api(`/api/media-operation-defaults/${encodeURIComponent(o.id)}`,json('',{options:R.options},'PUT'),'The operation default could not be saved.')).json();
      R.defaults[o.id]=p.options; toast(`Saved a local default for ${o.label}. No files or media are stored.`); }
    catch(e){ toast(e.message||'The operation default could not be saved.'); }
    if(here()) R.draw();
  }
  async function clearDefaults(){
    try{ await api('/api/media-operation-defaults',{method:'DELETE'},'Saved operation defaults could not be cleared.'); R.defaults={}; toast('Saved operation defaults cleared.'); }
    catch(e){ toast(e.message); }
    if(here()) R.draw();
  }

  /* ── the tool choice: the fixed audio/video row gives way to this Mac's media operations (file-intake-capabilities.js) ── */
  const AV=CATALOGUE.findIndex(g=>g[0]==='Audio / Video operations'); let avAt=AV;
  if(AV>=0) CATALOGUE.splice(AV,1);
  Object.assign(GROUP_IC,{Video:'video',Audio:'mic'});
  let intakeOps={}, rowsAdded=false;
  function addIntakeRows(){ if(rowsAdded||!R.caps) return; rowsAdded=true; const {rows,ops:o}=M.intakeRows(R.caps); intakeOps=o; CATALOGUE.splice(avAt<0?CATALOGUE.length:avAt,0,...rows); if(st.view==='intake'&&st.intake) intakeRender(); }
  NB.mediaRows=()=>loadCaps().then(addIntakeRows); // the launcher may hand over an operation before the list was read
  const intakeShow_media=intakeShow;
  intakeShow=function(){ loadCaps(); return intakeShow_media.apply(this,arguments); };
  const intakeRender_media=intakeRender;
  intakeRender=function(){ const r=intakeRender_media.apply(this,arguments);
    $$('#v-intake [data-ok-pick="media_toolkit"]').forEach(el=>{ const b=$('b',el), label=b&&b.firstChild?b.firstChild.textContent:''; const id=intakeOps[`${el.dataset.g}|${label}`]; if(id) el.dataset.okOp=id; });
    return r; };
  // Runs before the tool choice's own click handler (window capture comes first), so the operation is known on open.
  window.addEventListener('click',e=>{ const el=e.target.closest&&e.target.closest('#v-intake [data-ok-op]'); if(el&&el.getAttribute('aria-disabled')!=='true') R.pendingOp=el.dataset.okOp; },true);

  /* ── open and leave: the intake's files and a window drop are taken when the page opens; leaving turns the target off ── */
  const openTool_media=openTool;
  openTool=function(id){
    const spec=SPECS[id], mine=spec&&spec.custom==='media-toolkit';
    const r=openTool_media.apply(this,arguments);
    if(mine){
      loadCaps().then(()=>{
        if(st.fromIntake==='media_toolkit') return fromIntake().catch(e=>say(e.message||'The selected files could not be opened.','bad'));
      }).then(()=>{ const sel=NB.media; NB.media=null; if(sel) return dropped(sel); }).finally(()=>{ if(here()&&R.draw) R.draw(); });
    } else syncDrop();
    return r;
  };
  // A drop that arrives while the page is already on screen is taken now (opening the same page again does nothing).
  let pendingDrop=NB.media; NB.media=null;
  Object.defineProperty(NB,'media',{configurable:true,get:()=>pendingDrop,set:sel=>{ pendingDrop=sel; if(sel&&here()){ pendingDrop=null; loadCaps().then(()=>dropped(sel)).finally(()=>R.draw&&R.draw()); } }});
  const show_media=show;
  show=function(view){ const r=show_media.apply(this,arguments); if(view!=='tool') syncDrop(); return r; };
}
