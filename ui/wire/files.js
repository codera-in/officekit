/* ── File utilities (Phase D5): File inspector, Find files, Compare files & folders, ZIP & archives, Rename files and
   Split & join run on 1.0.190's own flows (assets/officekit-file-tools.js), in the prototype's markup. Each page reads or
   writes only what the person picked in the native chooser, through the file-job API; nothing is deleted or moved, and
   only Rename changes the originals (with Undo, as before). Its bounds, formats, lists and options run unchanged in
   OfficeKitFileCode. No path or file content is shown beyond what 1.0.190 showed, stored or logged.
   A locked Mac asks to activate before choosing, dropping or running. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const FC=OfficeKitFileCode;
  const NO_DESKTOP='Direct file access requires the OfficeKit desktop app. No files have been copied.';
  const MINE=new Set(['mf-inspect','mf-find','mf-compare','mf-zip','mf-rename','mf-split']);
  const nativeInvoke=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const onPage=c=>st.view==='tool'&&st.spec&&st.spec.custom===c;
  const repaint=c=>{ const s=st.spec; if(st.view==='tool'&&s&&MINE.has(s.custom)&&(!c||s.custom===c)) BESPOKE[s.custom](s,$('#v-tool'),BYID[s.id]); };
  // The bar's status line: text, an optional Cancel or Undo link, then more text (1.0.190 setStatus / appendUndoLink).
  const FT={token:0,busy:false,jobId:null,status:'',tone:'',link:'',after:'',undo:[],busyTool:'',cancel:()=>{}};
  // The engine keeps a rename's undo for 8 hours, also over a restart (engine_rename_journal.py); so does its link. Ids and
  // counts only, never a name or a path.
  const UNDO_KEY='officekit.rename.undo', UNDO_MS=8*3600e3;
  const undoKeep=()=>{ try{ localStorage.setItem(UNDO_KEY,JSON.stringify(FT.undo.slice(-20))); }catch(_){ /* this session only */ } };
  const undoAdd=(report,selectionId)=>{ if(!report.undoId) return; FT.undo.push({undoId:report.undoId,selectionId,count:report.renamed,until:Date.now()+UNDO_MS}); undoKeep(); };
  try{ const kept=JSON.parse(localStorage.getItem(UNDO_KEY)||'[]'); if(Array.isArray(kept)) FT.undo=kept.filter(u=>u&&typeof u.undoId==='string'&&typeof u.selectionId==='string'&&Number.isInteger(u.count)&&u.until>Date.now()); }catch(_){ /* nothing kept */ }
  const say=(text,tone='',link='',after='')=>{ Object.assign(FT,{status:text||'',tone,link,after}); };
  const statusHtml=fallback=>{ const text=FT.status||fallback||''; return (FT.busy&&FT.link==='cancel'?'<span class="spin"></span>':'')+esc(text)+(FT.link==='cancel'?' <a class="link" data-mfcancel>Cancel</a>':FT.link==='undo'?' <a class="link" data-mfundo>Undo</a>':'')+esc(FT.after); };
  const barCls=()=>FT.tone==='bad'?'bad':FT.tone==='ok'?'ok':'';
  const stale=()=>++FT.token, current=k=>k===FT.token;
  const askPaid=spec=>{ const t=BYID[spec.id]; return !t||canRun(t)||gate(t.n,toolIcon(t),()=>openTool(t.id,true)); };

  // Runs for Activity (Phase E): tool, title, state and times only. Never a name, a path or file contents.
  const RUNS=[];
  window.OfficeKitFileRuns=Object.freeze({list:()=>RUNS.map(r=>({...r}))});
  // 1.0.190's officekitDirectFilesState.busy: a running file job here, or an app removal (ui/wire/storage.js). The quit
  // guard asks while it is true, and the storage pages wait for it.
  window.OfficeKitFilesBusy=()=>FT.busy||OfficeKitAppsCode.filesState.busy;

  /* ── the file-job API (1.0.190 api, runJob, cancelJob, choose, reveal) ── */
  async function api(path,init){
    const r=await window.fetch(OfficeKitApi.url(path),init);
    if(!r.ok){ let d; try{ d=(await r.json()).detail; }catch(_){ /* no body */ }
      const e=Error(typeof d==='string'?d:'The file operation failed. Review the selection and try again.'); e.status=r.status; throw e; }
    return r;
  }
  // The files on the tool choice stay: another tool may be picked for them.
  const dropSelection=id=>{ if(!id||(st.intake&&st.intake.selection===id)||FT.undo.some(u=>u.selectionId===id)) return; api(`/api/file-selections/${encodeURIComponent(id)}`,{method:'DELETE'}).catch(()=>{}); };
  // The scans a page starts on its own (not under withBusy) are runs too, with their job's Cancel (Phase E).
  const SCAN={'find-files':'Search','file-inspect':'Inspect','compare-files':'Compare files','compare-folders':'Compare folders'};
  async function runJob(kind,selectionIds,options={},grant=null,hooks={}){
    const request={kind,selectionIds,options}; if(grant) request.outputGrantId=grant.id;
    const created=await (await api('/api/file-jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)})).json();
    if(hooks.onCreated) hooks.onCreated(created.id);
    if(!SCAN[kind]||hooks.onCreated) return poll(created,hooks);
    const run=newRun(SCAN[kind],()=>cancelJob(created.id));
    try{ const out=await poll(created,{onProgress:p=>runCount(run,p)}); endRun(run,'done'); return out; }
    catch(e){ endRun(run,e.cancelled?'cancelled':'failed',e.cancelled?'':e.message); throw e; }
  }
  async function poll(created,hooks){
    for(;;){
      const p=await (await api(`/api/file-jobs/${created.id}`)).json(); if(hooks.onProgress) hooks.onProgress(p);
      if(p.state==='ready'||(p.state==='failed'&&p.resultRef)){
        const report=await (await api(`/api/file-jobs/${created.id}/results?format=json`)).json();
        if(p.state==='failed'){ const e=Error(p.error||'Partial operation. Review the recovery report.'); e.report=report; throw e; }
        return {id:created.id,report};
      }
      if(p.state==='failed') throw Error(p.error||'The file operation failed.');
      if(p.state==='cancelled'){ const e=Error('Cancelled.'); e.cancelled=true; throw e; }
      await sleep(p.state==='queued'?60:120);
    }
  }
  const cancelJob=id=>api(`/api/file-jobs/${id}/cancellations`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).catch(()=>{});
  async function choose(mode,access='read'){
    const f=nativeInvoke(); if(!f){ say(NO_DESKTOP,'bad'); repaint(); return null; }
    try{ const sel=await f('file_selection_open',{mode,access}); return sel?{...sel,mode}:null; }
    catch(e){ say((e&&e.message)||'Selection could not be opened.','bad'); repaint(); return null; }
  }
  async function reveal(jobId,itemId){
    try{ await nativeInvoke()('file_job_reveal',{jobId,itemId}); say('Revealed in Finder.'); }
    catch(e){ say((e&&e.message)||'This item could not be revealed. Run a fresh search.','bad'); }
    repaint();
  }
  async function copyText(text,done='Copied to clipboard.'){
    try{ await resultCopy(text); say(done,'ok'); }catch(_){ say('Could not access the clipboard.','bad'); }
    repaint();
  }
  // A run for Activity; the caller sets its end with endRun.
  const newRun=(title,cancel)=>{ const run={id:(crypto.randomUUID&&crypto.randomUUID())||String(Date.now()),tool:st.spec?st.spec.id:'',title,state:'running',started:new Date().toISOString(),finished:null,output:'',error:'',cancel}; RUNS.unshift(run); RUNS.splice(50); return run; };
  const endRun=(run,state,error='')=>{ Object.assign(run,{state,error,finished:new Date().toISOString()}); delete run.cancel; };
  const runCount=(run,p)=>{ if(Number.isFinite(p.progress)) run.done=p.progress; if(Number.isFinite(p.total)) run.total=p.total; };
  // One long job with a Cancel link in the status line; the bar button waits meanwhile (1.0.190 withBusy). A Cancel
  // pressed before the first job has its id, or between two jobs, is kept.
  async function withBusy(tool,text,task){
    let cancelled=false;
    FT.cancel=()=>{ cancelled=true; return FT.jobId?cancelJob(FT.jobId):undefined; };
    const run=newRun(text.replace(/…$/,''),FT.cancel);
    FT.busy=true; FT.busyTool=tool; FT.jobId=null; say(text,'','cancel'); repaint();
    try{ await task({cancelled:()=>cancelled,onCreated:id=>{ FT.jobId=id; if(cancelled) cancelJob(id); },onProgress:p=>{ runCount(run,p); if(FT.link==='cancel'){ FT.status=`${text} ${p.progress?`${p.progress.toLocaleString('en-US')} done`:''}`.trim(); repaint(tool); } }}); endRun(run,'done'); }
    catch(e){ endRun(run,e.cancelled?'cancelled':'failed'); say(e.cancelled?'Cancelled. Nothing was changed.':e.message,e.cancelled?'':'bad'); }
    finally{ FT.busy=false; FT.busyTool=''; FT.jobId=null; repaint(); }
  }
  const busyLine=()=>FT.busy&&FT.link==='cancel';

  // A selection handed over by the tool choice (the whole selection, or a subset when some were unticked).
  async function intakeSelection(id){
    const set=st.intake; if(!set||st.fromIntake!==id||typeof set.selection!=='string'||set._takenBy) return null;
    set._takenBy=id; const on=set.files.filter(x=>x.on&&x.id); if(!on.length) return null;
    let sel={id:set.selection};
    if(on.length!==set.files.length) sel=await (await api(`/api/file-selections/${encodeURIComponent(set.selection)}/subsets`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fileIds:on.map(x=>x.id)})})).json();
    const m=await (await api(`/api/file-selections/${encodeURIComponent(sel.id)}?limit=1`)).json();
    return {id:sel.id,displayNames:m.displayNames||[],access:m.access,mode:'files'};
  }

  /* ══ File inspector (File Checksum Generator, File Type Detector and File info open it too) ══ */
  const PHOTO_NAME=/\.(jpe?g|png|webp|bmp|tiff?|gif|heic|heif)$/i;
  const INS={reading:false,selection:null,rows:[],index:0,jobId:null,check:'',report:null,photos:{},loading:new Set()};
  const exifDate=text=>{ const m=/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(text||''); if(!m) return text||'';
    return new Date(+m[1],+m[2]-1,+m[3],+m[4],+m[5]).toLocaleString(undefined,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}); };
  async function photoLoad(row,includeLocation=false){
    const key=row.id; if(!INS.selection||INS.loading.has(key)) return;
    INS.loading.add(key); const token=FT.token;
    try{ const {report}=await runJob('photo-details',[INS.selection.id],{file_id:key,include_location:includeLocation}); if(token!==FT.token||!INS.selection) return; INS.photos[key]=report.photo||null;
      if(report.photo) runJob('image-preview',[INS.selection.id],{steps:[],file_id:key}).then(({report:r})=>{ if(token!==FT.token||!INS.photos[key]) return; INS.photos[key].src=r.before.data_uri; repaint('mf-inspect'); },()=>{ /* the facts stand without the picture */ }); }
    catch(_){ INS.photos[key]=null; }
    finally{ INS.loading.delete(key); }
    if(token===FT.token&&INS.rows[INS.index]&&INS.rows[INS.index].id===key) repaint('mf-inspect');
  }
  async function inspectAccept(selection){
    const token=stale(), prev=INS.selection;
    Object.assign(INS,{reading:true,selection,rows:[],index:0,check:'',report:null,photos:{},loading:new Set()});
    if(prev&&prev.id!==selection.id) dropSelection(prev.id);
    say('Reading…'); repaint('mf-inspect');
    try{ const {id,report}=await runJob('file-inspect',[selection.id],{includeSubfolders:false}); if(!current(token)) return;
      INS.jobId=id; INS.rows=[...report.files].sort((a,b)=>a.name.localeCompare(b.name)); INS.report=report;
      say(report.files.length?'Read on this Mac · the file isn’t changed':'No files found in this selection.'); }
    catch(e){ if(!current(token)) return; say(e.message,'bad'); }
    INS.reading=false; repaint('mf-inspect');
  }
  async function inspectFixExtension(row){
    const extension=row.suggested_extension; if(!extension) return;
    const sel=await choose('files','read-write'); if(!sel) return;
    if(sel.displayNames.length!==1||sel.displayNames[0]!==FC.baseName(row.name)){ dropSelection(sel.id); say(`Choose ${FC.baseName(row.name)} again to rename it.`,'bad'); repaint(); return; }
    say('Renaming…'); repaint();
    try{
      const preview=await runJob('rename-preview',[sel.id],{pattern_type:'extension',new_extension:extension});
      const planned=preview.report.files[0];
      if(preview.report.clashes) throw Error(`A file named ${planned.newName} already exists here.`);
      await runJob('rename-apply',[sel.id],{previewId:preview.report.previewId});
      const folder=FC.folderOf(row.name); row.name=folder?`${folder}/${planned.newName}`:planned.newName;
      Object.assign(row,{extension,extension_matches:true,suggested_extension:null});
      say(`Renamed to ${planned.newName}.`,'ok');
    }catch(e){ say(e.message,'bad'); }
    finally{ dropSelection(sel.id); repaint(); }
  }
  BESPOKE['mf-inspect']=(spec,v,t)=>{
    const row=INS.rows[INS.index]||null, links=[['files','Choose files…'],['folder','Choose folder…']];
    mfKeepFocus(v,()=>{
      if(!row){
        v.innerHTML=`<div class="tool">${lockLine(t)}${INS.reading?mfChosen('file','Reading…','',[]):mfZone('file','Drop a file here, or choose one','',links)}<p class="faint mf-hint">It shows the real type, size, dates, permissions and checksums at once. Drop several files to get a list.</p></div>`;
        hydrate(v); ownBar(statusHtml(),[{l:'Copy details',p:1,dis:1}],barCls()); return; }
      const multi=INS.rows.length>1, kv=(k,val,extra='')=>`<div class="row"><span>${k}</span><b class="mf-v">${val}</b>${extra}</div>`;
      const verdict=FC.checksumMatch(row,INS.check);
      const photo=PHOTO_NAME.test(row.name)?INS.photos[row.id]:null;
      if(PHOTO_NAME.test(row.name)&&!Object.prototype.hasOwnProperty.call(INS.photos,row.id)) photoLoad(row);
      const loc=photo&&(!photo.location.present?'None':photo.location.text?`${esc(photo.location.text)} · <a class="link" data-mfloc="hide">Hide</a>`:'Hidden · <a class="link" data-mfloc="show">Show</a>');
      const photoCard=photo?`<div class="card" id="ft-photo"><h2>Photo</h2><div class="mf-photo">${photo.src?`<img src="${esc(photo.src)}" alt="${esc(FC.baseName(row.name))}">`:''}<div class="kv">${photo.taken?kv('Taken',esc(exifDate(photo.taken))):''}${photo.camera?kv('Camera',esc(photo.camera)):''}${kv('Size',`${photo.width} × ${photo.height}${photo.dpi?` · ${photo.dpi} DPI`:''}`)}${kv('Location',loc)}${photo.colors.length?kv('Colors',`<span class="mf-sw">${photo.colors.map(c=>`<i style="background:${esc(c.hex)}" title="${esc(c.hex)}"></i>`).join('')}</span> <a class="link" data-mfhex>Copy HEX</a>`):''}</div></div><p class="faint mf-hint">Remove location and camera info: <a class="link" data-mfclean>Make a clean copy…</a></p></div>`:'';
      const mime=row.mime_type&&row.mime_type!=='application/octet-stream'?` · ${row.mime_type}`:'';
      const where=nativeInvoke()?'In the folder you chose · <a class="link" data-mfreveal>Show in Finder</a>':'Not available outside the desktop app';
      const sum=(key,label,note)=>kv(label+note,`<span class="mono mf-hash" title="${esc(row[key])}">${esc(row[key])}</span>`,`<button class="row-act" data-mfcopy="${key}" aria-label="Copy ${label} checksum">Copy</button>`);
      const extras=[]; const rep=INS.report||{};
      if(rep.skipped_links) extras.push(`${FC.count(rep.skipped_links,'link')} not followed.`);
      if(rep.denied_folders) extras.push(`${FC.count(rep.denied_folders,'folder')} could not be opened (permission denied).`);
      for(const n of rep.platform_limits||[]) extras.push(n);
      const sums=`<h2>${spec.id==='file_hash'?`Fingerprints of ${esc(FC.baseName(row.name))}`:'Checksums'}</h2><div class="kv">${sum('sha256','SHA-256','')}${sum('sha512','SHA-512','')}${sum('md5','MD5',' · not for security')}</div>
        <div class="fld" style="margin-top:12px"><label for="mf-check">Check against</label><div class="input"><input id="mf-check" data-mfin="check" value="${esc(INS.check)}" placeholder="Paste the expected checksum" spellcheck="false" autocomplete="off"></div><div class="help" id="ft-check-result" role="status">${verdict?`<span class="${verdict.ok?'mf-good':'mf-bad'}">${esc(verdict.text)}</span>`:'Spaces and colons are ignored; upper or lower case both work.'}</div></div>`;
      const what=spec.id==='file_type'?`<div class="card mf-what" data-mfwhat><h2>${esc(row.detected_type)}</h2><p>${row.extension_matches===false?'The name says something else.':row.extension?`The name fits: ${esc(row.extension)}.`:'The name has no ending that says so.'}</p></div>`:'';
      const details=`<div class="card"><h2>${esc(FC.baseName(row.name))}</h2><div class="kv">${kv('Real type',esc(row.detected_type+mime))}${row.extension_matches===false?`<div class="row mf-warnrow" data-mismatch="true"><span></span><b class="mf-v"><span class="chip-warn">Name says ${esc(row.extension||'no extension')} · doesn’t match</span>${row.suggested_extension?` <a class="link" data-mfren>Rename to ${esc(row.suggested_extension)}…</a>`:''}</b></div>`:''}${kv('Size',row.size_bytes<1024?`${row.size_bytes} bytes`:`${FC.bytesText(row.size_bytes)} · ${row.size_bytes.toLocaleString('en-US')} bytes`)}${kv('Created',row.created_at?esc(FC.whenText(row.created_at)):'Unavailable on this system')}${kv('Modified',esc(FC.whenText(row.modified_at)))}${kv('Permissions',esc(`${FC.permissionText(row)} · ${row.mode}`))}${kv('Location',where)}</div>
        ${spec.id==='file_hash'||spec.id==='file_inspector'?'':`<details class="mf-sums" ${INS.sums||INS.check?'open':''}><summary>Fingerprints (checksums)</summary>${sums}</details>`}
        ${extras.length?`<p class="faint mf-hint">${esc(extras.join(' '))}</p>`:''}</div>`;
      const list=multi?`<div class="card mf-list" aria-label="Inspected files">${INS.rows.map((r,i)=>`<button class="mf-li" aria-pressed="${i===INS.index}" data-mfsel="${i}" title="${esc(r.name)}"><b>${esc(FC.baseName(r.name))}</b><span>${esc(FC.bytesText(r.size_bytes))}${r.extension_matches===false?' · doesn’t match':''}</span></button>`).join('')}</div>`:'';
      v.innerHTML=`<div class="tool" style="max-width:${multi?'1040px':'820px'}">${lockLine(t)}${mfChosen('file',multi?`${FC.count(INS.rows.length,'file')} · ${FC.bytesText(INS.rows.reduce((n,x)=>n+x.size_bytes,0))}`:`${FC.baseName(row.name)} · ${FC.bytesText(row.size_bytes)}`,'',links)}
        <div class="${multi?'mf-two':''}" style="margin-top:12px">${list}<div>${what}${spec.id==='file_hash'?`<div class="card">${sums}</div>`:''}${photoCard}${details}${spec.id==='file_inspector'?`<div class="card">${sums}</div>`:''}</div></div></div>`;
      hydrate(v); ownBar(statusHtml('Read on this Mac · the file isn’t changed'),[{l:'Copy details',p:1,fn:paidOr(t,t.n,()=>copyText(FC.inspectDetails(row),'Details copied to clipboard.'))}],barCls()||'ok');
    });
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-mfpick]'))){ if(!askPaid(spec)) return; choose(el.dataset.mfpick==='folder'?'folder':'files').then(sel=>{ if(sel) inspectAccept(sel); }); return; }
      if((el=q('[data-mfsel]'))){ INS.index=+el.dataset.mfsel; INS.check=''; repaint(); return; }
      const r=INS.rows[INS.index]; if(!r) return;
      if((el=q('[data-mfloc]'))){ const p=INS.photos[r.id]; if(el.dataset.mfloc==='hide'){ p.location={present:true}; repaint(); } else { INS.loading.delete(r.id); delete INS.photos[r.id]; photoLoad(r,true); } return; }
      if(q('[data-mfhex]')){ copyText(INS.photos[r.id].colors.map(c=>c.hex).join(', '),'Colors copied to clipboard.'); return; }
      if(q('[data-mfclean]')){ if(window.OfficeKitImageBatchUse&&INS.selection) window.OfficeKitImageBatchUse(INS.selection); return; }
      if((el=q('[data-mfcopy]'))){ const label={sha256:'SHA-256',sha512:'SHA-512',md5:'MD5'}[el.dataset.mfcopy]; copyText(r[el.dataset.mfcopy],`${label} copied to clipboard.`); return; }
      if(q('[data-mfreveal]')){ reveal(INS.jobId,r.id); return; }
      if(q('[data-mfren]')){ if(!askPaid(spec)) return; const name=FC.baseName(r.name), to=name.replace(/\.[^.]*$/,'')+r.suggested_extension;
        sheet(`<h2>Rename to ${esc(r.suggested_extension)}?</h2><p class="sub">Choose ${esc(name)} again to rename it. OfficeKit asks for write access to this one file only.</p><div class="kv" style="margin-top:12px"><div class="row"><span>Now</span><b>${esc(name)}</b></div><div class="row"><span>After</span><b>${esc(to)}</b></div></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="mf-doren">Choose and rename</button></div>`);
        $('#mf-doren').onclick=()=>{ closeSheet(); inspectFixExtension(r); }; }
    };
    const sums=$('.mf-sums',v); if(sums) sums.ontoggle=()=>{ INS.sums=sums.open; };
    v.oninput=e=>{ if(e.target.dataset.mfin==='check'){ INS.check=e.target.value; const r=FC.checksumMatch(INS.rows[INS.index],INS.check), h=$('#ft-check-result',v); if(h) h.innerHTML=r?`<span class="${r.ok?'mf-good':'mf-bad'}">${esc(r.text)}</span>`:'Spaces and colons are ignored; upper or lower case both work.'; } };
  };

  /* ══ Find files (File age, Empty file, Empty folder finders and Symlink inspector open it on a chip) ══ */
  const F=FC.find;
  const FIND_VIEW={file_age_finder:'old',empty_file_finder:'empty-files',empty_folder_finder:'empty-folders',symlink_inspector:'links',find_files:'old'};
  async function findRun(){
    if(!F.selection) return;
    const options={includeSubfolders:true}, from=FC.epochDay(F.from,false), to=FC.epochDay(F.to,true);
    if(from!==undefined) options.modifiedFrom=from; if(to!==undefined) options.modifiedTo=to;
    if(from!==undefined&&to!==undefined&&from>to){ say('The start date is after the end date.','bad'); repaint('mf-find'); return; }
    const token=stale(); F.report=null; say('Searching this folder…'); repaint('mf-find');
    try{ const {id,report}=await runJob('find-files',[F.selection.id],options); if(!current(token)) return; F.jobId=id; F.report=report; say('');
      if(F.chip==='old'&&st.spec&&st.spec.id!=='file_age_finder'&&!FC.findCount('old')) F.chip=(FC.FIND_CHIPS.find(([k])=>FC.findCount(k)>0)||[F.chip])[0]; } // open on something that was found
    catch(e){ if(!current(token)) return; say(e.message,'bad'); }
    repaint('mf-find');
  }
  BESPOKE['mf-find']=(spec,v,t)=>{
    const name=F.selection&&F.selection.displayNames&&F.selection.displayNames[0];
    const head=name?mfChosen('folder',`${name}${F.report?` · ${FC.count(F.report.scanned,'file')}`:''}`,'',[['folder','Change folder…']]):mfZone('folder','Drop a folder here, or choose one','',[['folder','Choose folder…']]);
    if(!F.selection||!F.report){
      v.innerHTML=`<div class="tool">${lockLine(t)}${head}${F.selection?'':'<p class="faint mf-hint">Choose a folder once. OfficeKit looks for every kind of file here at the same time.</p>'}</div>`;
      hydrate(v); ownBar(statusHtml(),[{l:'Copy list',p:1,dis:1}],barCls());
    } else {
      const {columns,rows}=FC.findRows(), r=F.report;
      const chips=FC.FIND_CHIPS.map(([key,label])=>{ const n=FC.findCount(key); return `<button aria-pressed="${key===F.chip}" data-mfchip="${key}">${esc(key==='old'?`Not opened in ${(FC.AGE_CHOICES.find(([d])=>d===F.age)||[0,''])[1]}`:label)}${n===null||n===undefined?'':` <span class="mf-count" data-count="${key}">${n.toLocaleString('en-US')}</span>`}</button>`; }).join('');
      const extra=F.chip==='old'?`<label class="mf-age">Not opened in <span class="input sel mf-inl"><select data-mfin="age" id="ft-age" aria-label="Not opened in">${FC.AGE_CHOICES.map(([d,l])=>`<option value="${d}" ${d===F.age?'selected':''}>${l}</option>`).join('')}</select></span></label>`
        :F.chip==='range'?`<div class="mf-range"><label>From <span class="input"><input type="date" id="ft-from" data-mfin="from" value="${esc(F.from)}"></span></label><label>To <span class="input"><input type="date" id="ft-to" data-mfin="to" value="${esc(F.to)}"></span></label><span class="faint">Uses this Mac’s time zone, both days included.</span></div>`:'';
      const can=!!nativeInvoke();
      const table=rows.length?`<table class="tb"><thead><tr>${columns.map(c=>`<th>${c}</th>`).join('')}<th></th></tr></thead><tbody>${rows.slice(0,FC.ROW_PREVIEW_LIMIT).map(x=>`<tr>${x.cells.map((c,i)=>`<td${i===0?` title="${esc(x.name)}"`:''}${i===columns.length-1&&F.chip==='links'?' class="mono"':''}>${esc(c)}</td>`).join('')}<td class="r">${x.id&&can?`<button class="row-act" data-mfreveal="${esc(x.id)}" aria-label="Show ${esc(FC.baseName(x.name))} in Finder">Show in Finder</button>`:''}</td></tr>`).join('')}</tbody></table>${rows.length>FC.ROW_PREVIEW_LIMIT?`<p class="faint mf-hint">Showing ${FC.ROW_PREVIEW_LIMIT} of ${rows.length.toLocaleString('en-US')}. Copy list includes all of them.</p>`:''}`
        :`<p class="faint mf-empty">${F.chip==='range'&&!(F.from||F.to)?'Choose a start or end date.':F.chip==='old'?'Every file here was opened within that time.':'Nothing found.'}</p>`;
      const notes=['App packages are skipped and links are not followed.']; if(r.lists_capped) notes.push('Each list is limited to 2,000 rows; the counts are complete.'); if(r.denied_folders) notes.push(`${FC.count(r.denied_folders,'folder')} could not be opened (permission denied).`);
      v.innerHTML=`<div class="tool" style="max-width:980px">${lockLine(t)}${head}<div class="mf-chips" role="group" aria-label="What to look for">${chips}</div>${extra}<div class="card" style="margin-top:10px;padding:6px 8px">${table}</div><p class="faint mf-hint">${esc(notes.join(' '))}</p></div>`;
      hydrate(v); ownBar(statusHtml('Only a list. Nothing is moved or deleted.'),[{l:'Copy list',p:1,dis:!rows.length,fn:paidOr(t,t.n,()=>copyText(rows.map(x=>x.name).join('\n'),`${FC.count(rows.length,'name')} copied to clipboard.`))}],barCls());
    }
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if(q('[data-mfpick]')){ if(!askPaid(spec)) return; choose('folder').then(sel=>{ if(!sel) return; const prev=F.selection; F.selection=sel; F.report=null; if(prev) dropSelection(prev.id); findRun(); }); return; }
      if((el=q('[data-mfchip]'))){ F.chip=el.dataset.mfchip; say(''); repaint(); return; }
      if((el=q('[data-mfreveal]'))) reveal(F.jobId,el.dataset.mfreveal);
    };
    v.onchange=e=>{ const k=e.target.dataset.mfin; if(!k) return;
      if(k==='age'){ F.age=Number(e.target.value); F.chip='old'; repaint(); } else { F[k]=e.target.value; findRun(); } };
    v.oninput=null;
  };

  /* ══ Compare › Files & folders (two files or two folders, by content) ══ */
  const C={mode:'files',slots:[null,null],report:null,jobId:null,chip:'different'};
  const compareDrop=()=>{ for(const s of C.slots) if(s) dropSelection(s.id); C.slots=[null,null]; C.report=null; };
  async function compareRun(){
    if(!C.slots[0]||!C.slots[1]){ repaint('mf-compare'); return; }
    const token=stale(); C.report=null; say('Comparing…'); repaint('mf-compare');
    try{ const {id,report}=await runJob(C.mode==='files'?'compare-files':'compare-folders',C.slots.map(s=>s.id)); if(!current(token)) return;
      C.jobId=id; C.report=report; say('');
      if(C.mode==='folders') C.chip=report.counts.different?'different':report.counts['only-left']?'only-left':report.counts['only-right']?'only-right':'equal'; }
    catch(e){ if(!current(token)) return; say(e.message,'bad'); }
    repaint('mf-compare');
  }
  function sideBySide(report){
    const L=[],R=[];
    for(const h of report.hunks){ let rm=[],ad=[];
      const flush=()=>{ for(let i=0;i<Math.max(rm.length,ad.length);i++){ L.push(rm[i]===undefined?['','']:['d',rm[i]]); R.push(ad[i]===undefined?['','']:['a',ad[i]]); } rm=[]; ad=[]; };
      for(const line of h.lines){ if(line.op==='-') rm.push(line.text); else if(line.op==='+') ad.push(line.text); else { flush(); L.push(['',line.text]); R.push(['',line.text]); } }
      flush(); L.push(['gap','']); R.push(['gap','']); }
    const col=xs=>`<div class="diff">${xs.map(([c,tx])=>`<div class="${c==='gap'?'mf-gap':c}">${esc(tx)||'&nbsp;'}</div>`).join('')}</div>`;
    return `<h2 style="margin-top:12px">Differences</h2><div class="mf-sbs" role="region" aria-label="Differences">${col(L)}${col(R)}</div>`;
  }
  BESPOKE['mf-compare']=(spec,v,t)=>{
    const files=C.mode==='files', rep=C.report, both=C.slots[0]&&C.slots[1];
    const tabs=`<div class="ttabs" role="tablist">${['Text','Files & folders','Images'].map(x=>`<button role="tab" aria-selected="${x==='Files & folders'}" data-mftab="${x}">${x}</button>`).join('')}<span class="pg-sp"></span><div class="seg mf-headseg" role="group" aria-label="Compare">${[['files','Files'],['folders','Folders']].map(([k,l])=>`<button aria-pressed="${k===C.mode}" data-mfmode="${k}">${l}</button>`).join('')}</div></div>`;
    const side=i=>{ const s=C.slots[i], L='AB'[i]; return s?mfChosen(files?'file':'folder',s.displayNames.join(', '),`${files?'File':'Folder'} ${L}`,[[`side${i}`,`Change ${files?'file':'folder'} ${L}…`]]):mfZone(files?'file':'folder',`${files?'File':'Folder'} ${L}`,'',[[`side${i}`,`Choose ${files?'file':'folder'} ${L}…`]]); };
    let res='', btn=null, fallback='';
    if(rep&&!files){
      const rows=rep.files.filter(r=>r.status===C.chip), sideTxt=x=>x?`${FC.bytesText(x.size_bytes)} · ${FC.dayText(x.modified_at)}`:'—';
      res=`<div class="mf-chips" role="group" aria-label="Show">${FC.COMPARE_CHIPS.map(([k,l,ck])=>`<button aria-pressed="${k===C.chip}" data-mfchip="${k}">${l} <span class="mf-count" data-count="${k}">${rep.counts[ck].toLocaleString('en-US')}</span></button>`).join('')}</div><div class="card" style="padding:6px 8px">${rows.length?`<table class="tb"><thead><tr><th>File</th><th>Left</th><th>Right</th></tr></thead><tbody>${rows.slice(0,FC.ROW_PREVIEW_LIMIT).map(r=>`<tr><td>${esc(r.name)}</td><td>${esc(sideTxt(r.left))}</td><td>${esc(sideTxt(r.right))}</td></tr>`).join('')}</tbody></table>${rows.length>FC.ROW_PREVIEW_LIMIT?`<p class="faint mf-hint">Showing ${FC.ROW_PREVIEW_LIMIT} of ${rows.length.toLocaleString('en-US')}. Download CSV has every row.</p>`:''}`:'<p class="faint mf-empty">Nothing here.</p>'}</div>`;
      fallback='Compared by content (SHA-256)';
      btn={l:'Download CSV',p:1,ic:'download',fn:paidOr(t,t.n,async()=>{ try{ const r=await resultSave(new Blob([FC.compareCsv(rep)],{type:'text/csv;charset=utf-8'}),'compare-folders.csv'); if(r.state!=='cancelled') say(r.state==='saved'?`Saved ${r.name}.`:'Saved compare-folders.csv.','ok'); }catch(e){ say((e&&e.message)||'The CSV could not be saved.','bad'); } repaint(); })};
    } else if(rep){
      const verdict=rep.same_file?'Same file chosen twice.':rep.equal?'Identical':`Differ from byte ${rep.first_difference_offset.toLocaleString('en-US')}`, same=rep.sha256_a===rep.sha256_b;
      const spaced=h=>h?h.match(/../g).join(' '):'—';
      res=`<div class="card"><h2 id="ft-compare-verdict" style="font:600 17px var(--display);color:var(--ink)">${esc(verdict)}</h2><table class="tb"><thead><tr><th></th><th>File A</th><th>File B</th></tr></thead><tbody>${[['Size',FC.bytesText(rep.size_a),FC.bytesText(rep.size_b)],['SHA-256',same?'Match':'Differ',same?'Match':'Differ'],['Text encoding',rep.encoding_a,rep.encoding_b],['Line endings',rep.line_endings_a,rep.line_endings_b]].map(r=>`<tr><td>${r[0]}</td><td>${esc(r[1]??'—')}</td><td>${esc(r[2]??'—')}</td></tr>`).join('')}</tbody></table>
        ${rep.mode==='text'&&rep.hunks.length?sideBySide(rep):''}${rep.mode==='text-too-large'?'<p class="faint mf-hint">The text view is limited to 2 MB per file. The byte comparison above is complete.</p>':''}
        ${rep.mode==='binary'&&rep.bytes_a!==null?`<h2 style="margin-top:12px">Bytes from the first difference</h2><div class="mono mf-hex">A  ${esc(spaced(rep.bytes_a))}<br>B  ${esc(spaced(rep.bytes_b))}</div>`:''}${rep.truncated?'<p class="faint mf-hint">Some differences are not shown.</p>':''}</div>`;
      fallback='Compared by content · nothing is changed';
      btn={l:'Copy result',p:1,fn:paidOr(t,t.n,()=>copyText(`${verdict}\nSize: ${FC.bytesText(rep.size_a)} / ${FC.bytesText(rep.size_b)}\nSHA-256: ${same?'match':'differ'}`,'Result copied to clipboard.'))};
    }
    v.innerHTML=`<div class="tool" style="max-width:980px">${tabs}${lockLine(t)}<div class="pair">${side(0)}${side(1)}</div>${rep?'':`<p class="faint mf-hint">${files?'Choose two files to see if they are the same, or where they start to differ.':'Choose two folders to see what differs, what is only on one side and what is the same.'}</p>`}<div style="margin-top:12px">${res}</div></div>`;
    hydrate(v); ownBar(statusHtml(fallback),btn?[btn]:[],barCls());
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-mftab]'))){ const x=el.dataset.mftab; if(x==='Text') openTool(BYID.text_diff?'text_diff':'json_compare'); else if(x==='Images'&&BYID.image_compare) openTool('image_compare'); return; }
      if((el=q('[data-mfmode]'))){ if(el.dataset.mfmode===C.mode) return; stale(); compareDrop(); C.mode=el.dataset.mfmode; say(''); repaint(); return; }
      if((el=q('[data-mfpick]'))){ if(!askPaid(spec)) return; const i=+el.dataset.mfpick.slice(4), pair=C.mode==='files';
        choose(pair?'files':'folder').then(sel=>{ if(!sel) return;
          if(pair&&sel.displayNames.length!==1){ dropSelection(sel.id); say('Choose one file for each side.','bad'); repaint(); return; }
          const prev=C.slots[i]; C.slots[i]=sel; C.report=null; if(prev) dropSelection(prev.id); compareRun(); }); return; }
      if((el=q('[data-mfchip]'))){ C.chip=el.dataset.mfchip; repaint(); }
    };
    v.oninput=v.onchange=null;
  };

  /* ══ ZIP & archives (Create ZIP, Extract ZIP and Archive inspector open it in a mode) ══ */
  const ZIP_VIEW={zip_create:'make',zip_extract:'open',archive_inspector:'open'};
  const Z={mode:'make',selection:null,entries:[],total:0,picked:new Set(),format:null,notice:'',makeName:'archive',caps:null,items:0};
  async function zipCaps(){ if(Z.caps) return Z.caps; try{ Z.caps=(await (await api('/api/archive-formats')).json()).formats; }catch(_){ Z.caps=[]; } return Z.caps; }
  async function zipLoadEntries(id){
    Z.entries=[]; Z.total=0; Z.format=null; Z.notice=''; Z.picked=new Set();
    let offset=0, more=true;
    while(more&&offset<FC.ARCHIVE_PICK_LIMIT){
      const l=await (await api(`/api/file-selections/${encodeURIComponent(id)}/archive-entries?offset=${offset}&limit=${FC.ARCHIVE_PAGE}`)).json();
      Z.format=l.format; Z.total=l.total; Z.entries.push(...l.entries); more=l.hasMore; offset+=FC.ARCHIVE_PAGE; }
    for(const e of Z.entries) if(e.extractable) Z.picked.add(e.id);
  }
  async function zipAccept(selection,forced){
    const token=stale(), prev=Z.selection;
    Object.assign(Z,{selection,entries:[],notice:'',holds:'',picked:new Set(),items:selection.displayNames.length});
    if(prev&&prev.id!==selection.id) dropSelection(prev.id);
    const caps=await zipCaps(); let archive=false, hint=null;
    if(selection.mode!=='folder'&&selection.displayNames.length===1){
      try{ await zipLoadEntries(selection.id); archive=true; }
      catch(_){ const n=selection.displayNames[0].toLowerCase(); hint=caps.find(f=>f.extensions&&f.extensions.some(x=>n.endsWith(x)))||null; } }
    if(!current(token)) return;
    if(forced==='make') Z.mode='make'; else if(archive||(hint&&hint.read==='unsupported')) Z.mode='open'; else if(forced==='open') Z.mode='open'; else Z.mode='make';
    if(hint&&hint.read==='unsupported'){ Z.format=hint.id; Z.notice=`${hint.id.toUpperCase()} files aren’t supported yet. OfficeKit can’t open or extract this format. Choose a supported archive such as ZIP, 7z, or TAR.`; }
    else if(Z.mode==='open'&&!archive) Z.notice=selection.mode==='folder'?'This is a folder. Choose a ZIP file to open.':selection.displayNames.length>1?'Open one archive at a time. Choose a single ZIP file.':'This file isn’t an archive OfficeKit can open, or it is damaged. Choose another file.';
    else if(archive){ const c=caps.find(f=>f.id===Z.format); if(c&&c.extract!=='supported') Z.notice=`Browsing ${Z.format.toUpperCase()} is available, but extraction is not currently supported for this format.`; }
    Z.makeName=FC.defaultZipName(selection); say(''); repaint('mf-zip');
    // What goes in, counted by the engine: a folder's name alone does not say.
    if(Z.mode==='make') try{ const m=await (await api(`/api/file-selections/${encodeURIComponent(selection.id)}?limit=200`)).json(); if(!current(token)) return;
      Z.holds=m.hasMore?`More than ${m.files.length} files`:`${FC.count(m.files.length,'file')} · ${FC.bytesText(m.files.reduce((n,x)=>n+x.size_bytes,0))}`; repaint('mf-zip'); }catch(_){ /* the ZIP can still be made */ }
  }
  async function zipRun(){
    const f=nativeInvoke(); if(!f||!Z.selection||FT.busy) return;
    const open=Z.mode==='open'; let grant;
    try{ grant=open?await f('file_output_choose',{kind:'directory',suggestedName:FC.baseName(Z.selection.displayNames[0]).replace(/\.[^.]*$/,'')||'extracted-files',jobKind:'archive-extract',overwrite:false})
      :await f('file_output_choose',{kind:'file',suggestedName:FC.zipSafeName(Z.makeName),jobKind:'archive-create',overwrite:false}); }
    catch(e){ say((e&&e.message)||'The destination could not be chosen.','bad'); repaint(); return; }
    if(!grant) return;
    const ext=Z.entries.filter(e=>e.extractable).length;
    const options=open?(Z.picked.size===ext?{all:true,entryIds:[]}:{all:false,entryIds:[...Z.picked]}):{format:'zip'};
    await withBusy('mf-zip',open?'Extracting…':'Making the ZIP…',async hooks=>{
      const {report}=await runJob(open?'archive-extract':'archive-create',[Z.selection.id],options,grant,hooks);
      say(open?`Extracted into ${report.displayName||grant.displayName}. The archive wasn’t changed.`:`Saved ${report.displayName||grant.displayName} · ${FC.bytesText(report.size_bytes)}. Originals unchanged.`,'ok'); });
  }
  BESPOKE['mf-zip']=(spec,v,t)=>{
    const open=Z.mode==='open', name=Z.selection?Z.selection.displayNames.join(', '):'';
    const head=`<div class="mf-headrow"><div class="seg" role="group" aria-label="Mode">${[['make','Make a ZIP'],['open','Open an archive']].map(([k,l])=>`<button aria-pressed="${k===Z.mode}" data-mfmode="${k}">${l}</button>`).join('')}</div></div>`;
    const links=open?[['files',Z.selection?'Change file…':'Choose file…']]:[['files',Z.selection?'Change files…':'Choose files…'],['folder','Choose folder…']];
    const zone=Z.selection?mfChosen('zip',open&&Z.entries.length?`${name} · ${FC.count(Z.total,'entry','entries')}${Z.format?` · ${Z.format.toUpperCase()}`:''}`:name,open?'':Z.holds,links)
      :mfZone('zip',open?'Drop an archive here, or choose one':'Drop files or folders here, or choose them','',links);
    const notice=Z.notice?`<div class="errline" role="status" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>${esc(Z.notice)}</span></div>`:'';
    const ext=Z.entries.filter(e=>e.extractable);
    let body='', ready=false;
    if(open&&Z.entries.length){
      const all=ext.length>0&&Z.picked.size===ext.length;
      body=`<div class="card" style="margin-top:12px;padding:6px 8px"><table class="tb"><thead><tr><th style="width:28px"><span class="mf-cb" role="checkbox" tabindex="0" id="ft-select-all" aria-checked="${all?'true':Z.picked.size?'mixed':'false'}" data-mfall aria-label="Select all entries"></span></th><th>Name</th><th class="r">Size</th></tr></thead><tbody>${Z.entries.map(e=>`<tr${e.extractable?'':' class="mf-dim"'}><td><span class="mf-cb ft-entry" role="checkbox" tabindex="0" aria-checked="${Z.picked.has(e.id)}" ${e.extractable?'':'aria-disabled="true"'} data-mfent="${esc(e.id)}" aria-label="Select ${esc(e.name)}"></span></td><td>${e.kind==='directory'?'📁 ':''}${esc(e.name)}</td><td class="r">${e.kind==='directory'?'—':esc(FC.bytesText(e.size_bytes))}</td></tr>`).join('')}</tbody></table></div>${Z.total>Z.entries.length?`<p class="faint mf-hint">Archives with more than ${FC.ARCHIVE_PICK_LIMIT} entries list the first ${Z.entries.length} and extract everything.</p>`:''}`;
      ready=true;
    } else if(!open&&Z.selection){
      body=`<div class="fld" style="margin-top:12px;max-width:420px"><label for="ft-zip-name">Name of the ZIP</label><div class="input"><input id="ft-zip-name" data-mfin="zn" maxlength="100" autocomplete="off" value="${esc(Z.makeName)}"><span class="unit">.zip</span></div><div class="help">Saved wherever you choose next. The files you picked are not changed.</div></div>${Z.selection.displayNames.length>1?`<div class="card mf-zin"><h2>What goes in</h2><ul>${Z.selection.displayNames.slice(0,200).map(n=>`<li>${ico('file')}<span>${esc(n)}</span></li>`).join('')}</ul>${Z.selection.displayNames.length>200?`<p class="faint mf-hint">and ${(Z.selection.displayNames.length-200).toLocaleString('en-US')} more</p>`:''}</div>`:''}`;
      ready=true;
    }
    mfKeepFocus(v,()=>{
      v.innerHTML=`<div class="tool" style="max-width:900px">${head}${lockLine(t)}${zone}${notice}${body}${Z.selection?'':'<p class="faint mf-hint">What you drop picks the mode: an archive opens so you can browse, pick and extract; files or folders make a ZIP. The toggle switches by hand.</p>'}</div>`;
      hydrate(v);
      const blocked=open&&(Z.picked.size===0||/extraction is not currently supported|aren’t supported yet/.test(Z.notice));
      const label=open?!ext.length?'Extract':`Extract ${Z.picked.size===ext.length?ext.length:Z.picked.size} ${Z.picked.size===1?'file':'files'}`:'Make ZIP';
      const fallback=ready&&open?`${Z.picked.size.toLocaleString('en-US')} of ${ext.length.toLocaleString('en-US')} selected · extracts into a new folder you choose`:'';
      ownBar(statusHtml(fallback),[{l:label,p:1,dis:!ready||FT.busy||!nativeInvoke()||blocked,fn:paidOr(t,t.n,zipRun)}],barCls());
    });
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if(q('[data-mfcancel]')){ if(FT.busy) FT.cancel(); return; }
      if((el=q('[data-mfmode]'))){ if(el.dataset.mfmode===Z.mode) return; Z.mode=el.dataset.mfmode; say(''); if(Z.selection) zipAccept(Z.selection,Z.mode); else repaint(); return; }
      if((el=q('[data-mfpick]'))){ if(!askPaid(spec)) return; choose(el.dataset.mfpick==='folder'?'folder':'files').then(sel=>{ if(sel) zipAccept(sel,Z.mode); }); return; }
      if(q('[data-mfall]')){ const on=!(ext.length>0&&Z.picked.size===ext.length); Z.picked=on?new Set(ext.map(x=>x.id)):new Set(); say(''); repaint(); return; }
      if((el=q('[data-mfent]'))&&el.getAttribute('aria-disabled')!=='true'){ const id=el.dataset.mfent; if(Z.picked.has(id)) Z.picked.delete(id); else Z.picked.add(id); say(''); repaint(); }
    };
    v.oninput=e=>{ if(e.target.dataset.mfin==='zn') Z.makeName=e.target.value; };
    v.onchange=null;
  };

  /* ══ Rename files: live preview, clash flags, then Rename N files with Undo (⌘Z) ══ */
  const R=FC.rename;
  Object.assign(R,{selection:null,preview:null});
  Object.assign(SPECS.batch_rename.fields[0],{options:FC.RENAME_MODES.map(([,l])=>l),default:'By content'});
  const MODE_KEY=Object.fromEntries(FC.RENAME_MODES.map(([k,l])=>[l,k])), CASE_KEY=Object.fromEntries(FC.CASE_CHOICES.map(([k,l])=>[l,k]));
  const DATE_KEY={'Date and time taken':'datetime','Date taken':'date'};
  // The prototype's fields hold the values; 1.0.190's options are built from them as it built them from its own fields.
  function renameSync(vals){
    Object.assign(R,{mode:MODE_KEY[vals.mode]||'content',template:`${vals.before??''}{n:${String(vals.digits||'001').split(',')[0].length}}${vals.after??''}`,start:vals.start,find:String(vals.find??''),replace:String(vals.replace??''),casing:CASE_KEY[vals.casing]||'kebab',datePattern:DATE_KEY[vals.datePattern]||'datetime'});
    if(R.mode==='date'){ R.prefix=String(vals.datePrefix??''); R.suffix=''; } else { R.prefix=String(vals.prefix??''); R.suffix=String(vals.suffix??''); }
  }
  async function renamePreview(){
    if(!R.selection) return;
    const token=stale();
    try{ const {report}=await runJob('rename-preview',[R.selection.id],FC.renameOptions()); if(!current(token)) return; R.preview=report; }
    catch(e){ if(!current(token)) return; R.preview={error:e.message}; }
    say(''); repaint('mf-rename');
  }
  async function renameApply(){
    const p=R.preview; if(!p||!p.previewId||p.clashes||!R.selection||FT.busy) return;
    const selectionId=R.selection.id;
    await withBusy('mf-rename','Renaming…',async hooks=>{
      const {report}=await runJob('rename-apply',[selectionId],{previewId:p.previewId},null,hooks);
      undoAdd(report,selectionId);
      // The chosen items now have new names, so the old selection no longer describes them: choose again to rename more.
      R.selection=null; R.preview=null;
      say(`Renamed ${FC.count(report.renamed,'file')}. `,'ok',report.undoId?'undo':'',' Choose files again to rename more.'); });
  }
  async function renameUndo(){
    const last=FT.undo[FT.undo.length-1]; if(!last||FT.busy) return;
    await withBusy('mf-rename','Undoing…',async hooks=>{
      const {report}=await runJob('rename-undo',[last.selectionId],{previewId:last.undoId},null,hooks);
      FT.undo.pop(); undoKeep(); dropSelection(last.selectionId); K.done=null;
      const gone=report.missing?`${FC.count(report.missing,'file')} moved, replaced or deleted since.`:'';
      if(report.renamed||!gone) say(`Undone: ${report.renamed===1?'1 file has its old name':`${FC.count(report.renamed,'file')} have their old names`} back. ${gone}`.trim(),'ok'); else say(`Nothing left to undo: ${gone}`); });
  }
  const CLASH=FC.CLASH_TEXT;
  /* ── By content (docs/lld/rename-by-content.md): read the start of each file, suggest a name where today's doesn't fit,
     and rename only what is ticked. The rules and words are 1.1's own (FC.content and the functions beside it); the page
     is drawn whole when the phase changes and touched in place while a name is typed, so the caret never moves. ── */
  const K=FC.content;
  const renameStart=()=>{ if(R.mode!=='content') return renamePreview(); if(K.phase==='idle') return contentRead(); };
  function renameRedraw(ts){ clearTimeout(K.timer); say(''); renameSync(ts.values); R.preview=null; repaint(); if(R.selection) renameStart(); }
  function renameTake(sel){
    if(FT.busy){ dropSelection(sel.id); return contentNotice('Stop reading before you choose other files.'); }
    const prev=R.selection; R.selection=sel; R.preview=null; FC.contentReset(); K.done=null; if(prev) dropSelection(prev.id);
    say(''); repaint('mf-rename'); return renameStart();
  }
  function renamePick(mode){
    if(FT.busy) return contentNotice('Stop reading before you choose other files.');
    choose(mode==='folder'?'folder':'files','read-write').then(sel=>{ if(sel) renameTake({...sel,filesOnly:mode!=='folder'}); });
  }
  // Said in the bar for a moment while the reading goes on.
  function contentNotice(text){ K.notice=text; clearTimeout(K.noticeTimer); K.noticeTimer=setTimeout(()=>{ K.notice=''; contentSync(); },FC.NOTICE_MS); contentSync(); }
  const contentShown=()=>onPage('mf-rename')&&R.mode==='content';
  async function contentRead(){
    if(!R.selection||FT.busy) return;
    const changes=FC.contentChanges(), refocus=document.activeElement&&document.activeElement.id==='rc-sub', key=st.spec.id;
    let jobId=null, failure='';
    FC.contentReset(true); Object.assign(K,{phase:'reading',stopping:false,live:null,notice:'',done:null}); delete WK.at[key];
    K.stop=()=>{ K.stopping=true; contentSync(); return jobId?cancelJob(jobId):undefined; };
    const run=newRun('Read names',K.stop);
    FT.busy=true; FT.busyTool='mf-rename'; say(''); repaint('mf-rename');
    try{
      const {id,report}=await runJob('rename-suggest',[R.selection.id],{includeSubfolders:K.subfolders},null,{
        onCreated:made=>{ jobId=made; if(K.stopping) cancelJob(made); },
        onProgress:p=>{ runCount(run,p); if(K.stopping) return; const live=p.insights||{}, more=Array.isArray(live.rows)&&live.rows.length!==K.rows.length;
          K.live={read:p.progress||0,total:p.total||0,suggested:live.suggested||0}; if(more) K.rows=live.rows.map(FC.contentRow);
          if(contentShown()) more?repaint('mf-rename'):contentSync(); }});
      K.rows=report.files.map(FC.contentRow); FC.contentRestore(changes);
      Object.assign(K,{report,sourceId:id,phase:'ready',readyAt:Date.now()}); endRun(run,report.stopped?'cancelled':'done');
    }catch(e){ FC.contentReset(true); failure=e.cancelled?'':e.message; endRun(run,e.cancelled?'cancelled':'failed',failure); }
    Object.assign(FT,{busy:false,busyTool:''}); Object.assign(K,{stop:null,notice:''});
    if(failure) say(failure,'bad'); repaint('mf-rename');
    // The box was disabled while reading, which drops its focus.
    if(refocus&&document.activeElement===document.body&&$('#rc-sub')) $('#rc-sub').focus();
    if(changes.size&&K.phase==='ready') contentChanged();
  }
  // The names as they stand now, checked by the engine; each clash is marked beside its name.
  async function contentCheck(hooks={}){
    const run=K.check=(K.check||0)+1, chosen=FC.contentChosen().filter(r=>r.newName.trim());
    let plan=null;
    if(chosen.length) plan=(await runJob('rename-choices',[R.selection.id],{sourceJobId:K.sourceId,names:chosen.map(r=>({fileId:r.id,name:r.newName.trim()})),declined:K.rows.filter(r=>!r.on).map(r=>r.id)},null,{onCreated:hooks.onCreated||(()=>{})})).report;
    if(run!==K.check) return plan;
    const clashes=new Map(plan?plan.files.map(f=>[f.id,f.clash]):[]);
    for(const r of K.rows) r.clash=clashes.get(r.id)||null;
    contentSync(); return plan;
  }
  function contentChanged(){
    clearTimeout(K.timer); contentSync(); const source=K.sourceId;
    K.timer=setTimeout(()=>{ if(FT.busy||K.sourceId!==source||!contentShown()) return;
      contentCheck().catch(e=>{ if(K.sourceId===source&&contentShown()){ say(e.message,'bad'); contentSync(); } }); },300);
  }
  async function contentApply(){
    // Stop turns into Rename in the same place: a click meant for Stop must not rename.
    if(FT.busy||K.phase!=='ready'||!FC.contentChosen().length||FC.contentClashes()||Date.now()-K.readyAt<FC.CLICK_GUARD_MS) return;
    clearTimeout(K.timer); const selectionId=R.selection.id;
    await withBusy('mf-rename','Renaming…',async hooks=>{
      const plan=await contentCheck(hooks);
      if(hooks.cancelled()) throw Object.assign(Error('Cancelled.'),{cancelled:true});
      if(!plan||plan.clashes||FC.contentClashes()){ say(''); return; }
      const names=FC.contentChosen().map(r=>{ const f=plan.files.find(x=>x.id===r.id); return [r.oldName,(f&&f.newName)||r.newName.trim()]; });
      const {report}=await runJob('rename-apply',[selectionId],{previewId:plan.previewId},null,hooks);
      undoAdd(report,selectionId);
      R.selection=null; FC.contentReset(); K.done={n:report.renamed,names,undo:!!report.undoId}; say(''); });
    // The list was scrolled down to its end: what happened, and Undo, are at the top.
    if(contentShown()) $('.rc-done .rhead')?.scrollIntoView({block:'nearest'});
  }
  const contentWork=()=>{ const l=K.live; return {key:st.spec.id,title:K.stopping?'Stopping…':l&&l.total?'Reading files…':'Looking for files…',pct:l&&l.total?l.read/l.total*100:null,
    count:l&&l.total?`${l.read.toLocaleString('en-US')} of ${FC.count(l.total,'file')}`:'',step:l&&l.total?`${FC.count(l.suggested,'suggestion')} so far`:''}; };
  function contentBar(){
    if(busyLine()) return [statusHtml(),[{l:'Rename',p:1,dis:1}],barCls()];
    if(K.phase==='reading') return [esc(K.notice||''),[{l:'Stop',dis:K.stopping,fn:()=>K.stop&&K.stop()}],K.notice?'bad':''];
    if(K.phase!=='ready'){
      // A reading that failed is started again from the same place.
      if(R.selection) return [statusHtml(),[{l:'Read again',p:1,fn:contentRead}],barCls()];
      if(FT.status) return [statusHtml(),[],barCls()];
      const last=!K.done&&FT.undo[FT.undo.length-1]; return [last?`Last rename: ${FC.count(last.count,'file')}. <a class="link" data-mfundo>Undo</a>`:'',[],'']; }
    if(!K.rows.length) return [esc(FT.status),[],barCls()];
    const n=FC.contentChosen().length, bad=FC.contentClashes(), of=`${n.toLocaleString('en-US')} of ${K.rows.length.toLocaleString('en-US')} selected`;
    const text=FT.tone==='bad'?FT.status:bad?`${FC.count(bad,'clash','clashes')} to fix · ${of}`:`${K.report.stopped?'Stopped early · ':''}${of} · no clashes`;
    return [esc(text),[{l:n?`Rename ${FC.count(n,'file')}`:'Rename',p:1,dis:!n||!!bad,fn:paidOr(BYID[st.spec.id],BYID[st.spec.id].n,contentApply)}],bad||FT.tone==='bad'?'bad':''];
  }
  // Marks, ticks, counts and the bar as they stand, without redrawing a field somebody is typing in.
  function contentSync(){
    if(!contentShown()) return;
    const v=$('#v-tool'), wk=$('#ft-rename-content .wk',v); if(wk&&K.phase==='reading') workSet(wk,contentWork());
    if(K.rows.length){
      $$('tr[data-rc]',v).forEach(tr=>{ const r=K.rows[tr.dataset.rc], clash=r.on?FC.contentClash(r):null, input=$('input[type=text]',tr), note=$('.rc-note',tr);
        tr.classList.toggle('off',!r.on); $('input[type=checkbox]',tr).checked=r.on;
        if(clash) input.setAttribute('aria-invalid','true'); else input.removeAttribute('aria-invalid'); wkText(note,clash?CLASH[clash]||'clash':''); });
      $$('[data-rcall]',v).forEach(box=>{ const rows=K.rows.filter(r=>r.group===box.dataset.rcall), on=rows.filter(r=>r.on).length; box.checked=on===rows.length; box.indeterminate=on>0&&on<rows.length; });
    }
    // Written only when it differs, so a screen reader is not interrupted on every key.
    const [text,btns,cls]=contentBar(), said=JSON.stringify([text,btns.map(b=>[b.l,!!b.dis]),cls]); if(said===K.said) return;
    K.said=said; ownBar(text,btns,cls);
  }
  const contentName=name=>`${esc(FC.baseName(name))}${FC.folderOf(name)?`<small>${esc(FC.folderOf(name))}</small>`:''}`;
  function contentTable(){
    const off=K.phase==='ready'&&!FT.busy?'':' disabled';
    return `<table class="rc-t"><thead><tr><th></th><th>Now</th><th>New name</th><th>Based on</th></tr></thead>${FC.GROUPS.map(([key,title,hint])=>{ const rows=K.rows.map((r,i)=>[r,i]).filter(([r])=>r.group===key); if(!rows.length) return '';
      return `<tbody><tr class="rc-g"><td><input type="checkbox" data-rcall="${key}" aria-label="All in ${esc(title)}"${off}></td><td colspan="3"><b>${esc(title)}</b> <span>${FC.count(rows.length,'file')}${K.phase==='reading'?' so far':esc(hint)}</span></td></tr>${rows.map(([r,i])=>`<tr data-rc="${i}"${r.on?'':' class="off"'}><td><input type="checkbox" aria-label="Rename ${esc(r.oldName)}"${r.on?' checked':''}${off}></td><td class="rc-old">${contentName(r.oldName)}</td><td class="rc-new"><input type="text" value="${esc(r.newName)}" maxlength="240" autocomplete="off" spellcheck="false" aria-label="New name for ${esc(r.oldName)}" aria-describedby="rc-n${i}"${off}><small class="rc-note" id="rc-n${i}"></small></td><td class="rc-from">${esc(FC.BASIS_TEXT[r.basis]||'Text')}</td></tr>`).join('')}</tbody>`; }).join('')}</table>`;
  }
  function contentPage(spec,v,t,head,name){
    const reading=K.phase==='reading', rep=K.phase==='ready'?K.report:null, links=R.selection?[['folder','Change folder…'],['files','Choose files…']]:[['folder','Choose folder…'],['files','Choose files…']];
    const sub=R.selection&&R.selection.filesOnly?'':`<label class="rc-sub"><input type="checkbox" id="rc-sub"${K.subfolders?' checked':''}${reading||FT.busy?' disabled':''}> Include subfolders</label>`;
    let body='';
    const done=!K.done?'':`<div class="rcard rise rc-done"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>Renamed ${FC.count(K.done.n,'file')}</b><div class="m">${K.done.undo?'Undo puts every old name back.':''}</div></div>${K.done.undo?'<a class="link acc" data-mfundo>Undo</a>':''}</div><table class="rc-t"><tbody>${K.done.names.slice(0,FC.ROW_PREVIEW_LIMIT).map(([a,b])=>`<tr><td class="rc-old">${contentName(a)}</td><td class="rc-new"><b>${esc(b)}</b></td></tr>`).join('')}</tbody></table></div>`;
    if(reading) body+=workCard(contentWork());
    if(rep&&FC.MODEL_TEXT[rep.model]) body+=`<p class="rc-ai">${ico('info')}<span>${esc(FC.MODEL_TEXT[rep.model])}, so names come only from titles, headings and dates.</span></p>`;
    if(K.rows.length) body+=`<div class="card rc-card">${contentTable()}</div>`;
    else if(rep) body+=`<div class="card rc-none"><b>${rep.stopped?'Stopped before anything was found.':rep.fineCount&&!rep.nothing?'Every name already fits its file.':'No better names were found.'}</b></div>`;
    if(rep){ const lines=FC.contentSummary(rep), more=rep.fineCount-rep.fine.length;
      if(rep.fineCount||lines.length) body+=`<div class="rc-rest">${rep.fineCount?`<details><summary>${FC.count(rep.fineCount,'name')} already fine</summary><ul>${rep.fine.map(n=>`<li>${esc(n)}</li>`).join('')}${more>0?`<li>and ${more.toLocaleString('en-US')} more</li>`:''}</ul></details>`:''}${lines.map(x=>`<p>${esc(x)}</p>`).join('')}</div>`; }
    v.innerHTML=`<div class="tool">${head}${lockLine(t)}${done}${R.selection?mfChosen('rename',name,'Reads only the beginning of each file, on this Mac',links):mfZone('rename','Drop a folder or files here','Finds files whose names don’t match what’s inside and suggests better ones. Nothing is renamed until you say so.',links)}${sub}<div id="ft-rename-content">${body}</div></div>`;
    hydrate(v); K.said=null; contentSync();
    const ts=tstate(spec), fc=mfFieldEvents(v,ts,()=>renameRedraw(ts));
    v.oninput=v.onchange=e=>{ const x=e.target, tr=x.closest('[data-rc]');
      if(x.id==='rc-sub'){ if(e.type!=='change') return; K.subfolders=x.checked; if(R.selection) contentRead(); return; }
      if(x.dataset.rcall){ if(e.type==='change'){ K.rows.forEach(r=>{ if(r.group===x.dataset.rcall) r.on=x.checked; }); say(''); contentChanged(); } return; }
      if(!tr) return; const r=K.rows[tr.dataset.rc];
      if(x.type==='checkbox'){ if(e.type!=='change') return; r.on=x.checked; } else { if(e.type!=='input') return; r.newName=x.value; r.on=true; }
      say(''); contentChanged(); };
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if(q('[data-mfcancel]')){ if(FT.busy) FT.cancel(); return; }
      if(q('[data-mfundo]')){ if(askPaid(spec)) renameUndo(); return; }
      if(q('[data-mfseg]')&&FT.busy) return contentNotice('Stop reading before you change the mode.');
      if(fc(e)) return;
      if((el=q('[data-mfpick]'))&&askPaid(spec)) renamePick(el.dataset.mfpick); };
  }
  BESPOKE['mf-rename']=(spec,v,t)=>{
    const ts=tstate(spec), p=R.preview;
    renameSync(ts.values);
    const head=`<div class="mf-headrow"><div class="seg" role="group" aria-label="Rename mode">${spec.fields[0].options.map(o=>`<button aria-pressed="${o===ts.values.mode}" data-mfseg="mode" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div></div>`;
    const name=R.selection&&R.selection.displayNames.join(', ');
    if(R.mode==='content') return contentPage(spec,v,t,head,name);
    const links=[['files',R.selection?'Change files…':'Choose files…'],['folder','Choose folder…']];
    let table, status='', tone=FT.tone, link=FT.link, after=FT.after, btn={l:'Rename',dis:true};
    if(!R.selection) table='<p class="faint mf-empty">Choose files to see each old name become its new name before anything changes.</p>';
    else if(!p) table='<p class="faint mf-empty">Building the preview…</p>';
    else if(p.error) table='<p class="faint mf-empty">Fix the options or choose files again.</p>';
    else { const changing=p.files.filter(r=>!r.unchanged).length;
      table=`<table class="tb"><thead><tr><th>Now</th><th>After</th></tr></thead><tbody>${p.files.slice(0,FC.ROW_PREVIEW_LIMIT).map(r=>`<tr${r.clash?` data-clash="${esc(r.clash)}"`:''}><td>${esc(FC.baseName(r.oldName))}</td><td>${esc(r.newName)}${r.clash?` <span class="chip-warn">${esc(CLASH[r.clash]||'clash')}</span>`:''}</td></tr>`).join('')}</tbody></table>${p.files.length>FC.ROW_PREVIEW_LIMIT?`<p class="faint mf-hint">Showing ${FC.ROW_PREVIEW_LIMIT} of ${p.files.length.toLocaleString('en-US')}. Every file is renamed.</p>`:''}`;
      btn={l:`Rename ${changing.toLocaleString('en-US')} ${changing===1?'file':'files'}`,dis:!!p.clashes||changing===0||FT.busy}; }
    if(!busyLine()&&!FT.status){
      if(R.selection&&!p){ status='Building the preview…'; }
      else if(p&&p.error){ status=p.error; tone='bad'; }
      else if(p){ status=`${FC.count(p.files.length,'file')} · ${p.clashes?`${FC.count(p.clashes,'clash','clashes')}: fix before renaming`:'no clashes'}${FT.undo.length?' · undo with ⌘Z':''}`; tone=p.clashes?'bad':''; link=FT.undo.length&&!p.clashes?'undo':''; after=''; }
      else if(FT.undo.length){ status=`Last rename: ${FC.count(FT.undo[FT.undo.length-1].count,'file')}. `; link='undo'; after=''; }
    }
    const shown=busyLine()||FT.status?statusHtml():esc(status)+(link==='undo'?' <a class="link" data-mfundo>Undo</a>':'')+esc(after);
    mfKeepFocus(v,()=>{
      v.innerHTML=`<div class="tool" style="max-width:900px">${head}${lockLine(t)}${R.selection?mfChosen('rename',name,'Renames the originals in their own folder',links):mfZone('rename','Drop files here, or choose them','',links)}
        <div class="card" style="margin-top:12px"><div class="fields two">${mfFields({...spec,fields:spec.fields.slice(1)},ts)}</div></div>
        <div class="card" id="ft-rename-preview" style="margin-top:12px;padding:6px 8px">${table}</div></div>`;
      hydrate(v); ownBar(shown,[{l:btn.l,p:1,dis:btn.dis||FT.busy,fn:paidOr(t,t.n,renameApply)}],(busyLine()||FT.status?barCls():tone==='bad'?'bad':''));
    });
    // A changed option rebuilds the preview 220 ms after the last keystroke (1.0.190 renameSchedule).
    const fc=mfFieldEvents(v,ts,()=>renameRedraw(ts));
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if(q('[data-mfcancel]')){ if(FT.busy) FT.cancel(); return; }
      if(q('[data-mfundo]')){ if(askPaid(spec)) renameUndo(); return; }
      if(fc(e)) return;
      if((el=q('[data-mfpick]'))){ if(!askPaid(spec)) return; renamePick(el.dataset.mfpick); }
    };
  };
  document.addEventListener('keydown',e=>{
    if(!onPage('mf-rename')||!(e.metaKey||e.ctrlKey)||e.shiftKey||e.key.toLowerCase()!=='z') return;
    if(e.target instanceof Element&&e.target.closest('input, textarea, select, [contenteditable]')) return;
    if(!FT.undo.length) return;
    e.preventDefault(); e.stopImmediatePropagation(); if(askPaid(st.spec)) renameUndo();
  },true);

  /* ══ Split & join ══ */
  const S=FC.split;
  Object.assign(S,{mode:'split',selection:null,size:null,name:''});
  const SIZE_KEY=Object.fromEntries(FC.PART_SIZES.map(([k,l])=>[l,k]));
  async function splitTake(sel){
    const token=stale();
    try{ const m=await (await api(`/api/file-selections/${encodeURIComponent(sel.id)}`)).json(); if(!current(token)) return;
      if(m.files.length!==1){ dropSelection(sel.id); say(S.mode==='split'?'Choose one file to split.':'Choose one split archive to join.'); repaint('mf-split'); return; }
      const prev=S.selection; Object.assign(S,{selection:sel,size:m.files[0].size_bytes,name:m.files[0].name}); if(prev) dropSelection(prev.id); say(''); }
    catch(e){ say(e.message,'bad'); }
    repaint('mf-split');
  }
  async function splitRun(){
    const f=nativeInvoke(); if(!f||!S.selection||FT.busy) return;
    const joining=S.mode==='join', chunk=FC.splitChunk();
    if(!joining&&chunk===null){ say('Choose a part size between 1 KB and 4 GB.','bad'); repaint(); return; }
    let grant;
    try{ grant=await f('file_output_choose',{kind:'file',suggestedName:joining?S.name.replace(/\.split\.zip$/i,'').replace(/\.zip$/i,'')||'joined-file':`${S.name}.split.zip`,jobKind:joining?'join':'split',overwrite:false}); }
    catch(e){ say((e&&e.message)||'The destination could not be chosen.','bad'); repaint(); return; }
    if(!grant) return;
    await withBusy('mf-split',joining?'Joining and checking every part…':'Splitting…',async hooks=>{
      const {report}=await runJob(joining?'join':'split',[S.selection.id],joining?{}:{chunkSize:chunk},grant,hooks);
      say(joining?`Joined and verified · saved ${report.displayName||grant.displayName} (${FC.bytesText(report.size_bytes)}).`:`Saved ${report.displayName||grant.displayName} · ${FC.bytesText(report.size_bytes)}, with a SHA-256 checksum for every part.`,'ok'); });
  }
  BESPOKE['mf-split']=(spec,v,t)=>{
    const ts=tstate(spec), joining=S.mode==='join';
    S.choice=SIZE_KEY[ts.values.partSize]||'4gb'; S.customMb=String(ts.values.customMb??'100');
    const head=`<div class="mf-headrow"><div class="seg" role="group" aria-label="Mode">${[['split','Split'],['join','Join']].map(([k,l])=>`<button aria-pressed="${k===S.mode}" data-mfmode="${k}">${l}</button>`).join('')}</div></div>`;
    const links=[['file',S.selection?'Change file…':'Choose file…']];
    const zone=S.selection?mfChosen('split',`${S.name} · ${FC.bytesText(S.size)}`,'',links):mfZone('split',joining?'Drop a split archive here':'Drop a file here','',links);
    let label=joining?'Join':'Split', dis=!S.selection||!nativeInvoke(), outcome='';
    if(!joining){ const chunk=FC.splitChunk();
      if(chunk===null){ outcome='<span class="mf-bad" id="ft-part-summary">Choose a size between 1 KB and 4 GB.</span>'; dis=true; }
      else if(S.selection){ const parts=Math.max(1,Math.ceil(S.size/chunk)); outcome=`<span id="ft-part-summary">→ ${FC.count(parts,'part')} + a checksum for each</span>`; label=`Split into ${FC.count(parts,'part')}`; } }
    const opts=joining?'<p class="faint mf-hint">Choose the split archive. OfficeKit checks every part against its SHA-256 and rebuilds the file only if all of them match.</p>'
      :`<div class="card" style="margin-top:12px"><div class="fields two">${mfFields({...spec,fields:spec.fields.slice(1)},ts)}</div><p class="faint mf-hint">${outcome}</p><p class="faint mf-hint">The parts are saved together in one .zip, so they travel as one file and can be checked when you join them.</p></div>`;
    mfKeepFocus(v,()=>{
      v.innerHTML=`<div class="tool" style="max-width:820px">${head}${lockLine(t)}${zone}${opts}</div>`;
      hydrate(v); ownBar(statusHtml(S.selection?'Saved wherever you choose next. The original is not changed.':''),[{l:label,p:1,dis:dis||FT.busy,fn:paidOr(t,t.n,splitRun)}],barCls());
    });
    const fc=mfFieldEvents(v,ts,()=>repaint());
    v.onclick=e=>{ if(fc(e)) return; const q=s=>e.target.closest(s); let el;
      if(q('[data-mfcancel]')){ if(FT.busy) FT.cancel(); return; }
      if((el=q('[data-mfmode]'))){ if(el.dataset.mfmode===S.mode) return; S.mode=el.dataset.mfmode; if(S.selection) dropSelection(S.selection.id); Object.assign(S,{selection:null,size:null}); say(''); repaint(); return; }
      if(q('[data-mfpick]')){ if(!askPaid(spec)) return; choose('files').then(sel=>{ if(sel) splitTake(sel); }); }
    };
  };

  /* ── drops, intake, opening and leaving ── */
  // The app's window hands drops to the file intake; a drop that reaches the page itself is outside the desktop app.
  document.addEventListener('dragover',e=>{ const s=st.spec; if(st.view==='tool'&&s&&MINE.has(s.custom)&&e.target.closest&&e.target.closest('#v-tool [data-drop]')) e.preventDefault(); },true);
  document.addEventListener('drop',e=>{ const s=st.spec; if(!(st.view==='tool'&&s&&MINE.has(s.custom)&&e.target.closest&&e.target.closest('#v-tool [data-drop]'))) return;
    e.preventDefault(); e.stopImmediatePropagation(); if(askPaid(s)){ say(NO_DESKTOP,'bad'); repaint(); } },true);
  function accept(spec,sel){
    const c=spec.custom;
    if(c==='mf-inspect') return inspectAccept(sel);
    if(c==='mf-find'){ const prev=F.selection; F.selection=sel; if(prev) dropSelection(prev.id); return findRun(); }
    if(c==='mf-zip') return zipAccept(sel,'');
    if(c==='mf-rename') return renameTake(sel);
    if(c==='mf-split') return splitTake(sel);
    if(c==='mf-compare') return compareTake(sel);
  }
  // Two files dropped together fill both sides; a folder turns the page to Folders.
  async function compareTake(sel){
      const mode=sel.mode==='folder'?'folders':'files';
      if(C.mode!==mode){ stale(); compareDrop(); C.mode=mode; }
      if(mode==='files'&&sel.displayNames.length>2){ dropSelection(sel.id); say('Drop two files to compare them.','bad'); return repaint('mf-compare'); }
      if(mode==='files'&&sel.displayNames.length===2){
        const at=`/api/file-selections/${encodeURIComponent(sel.id)}`, files=(await (await api(`${at}?limit=2`)).json()).files;
        const each=[]; for(const f of files) each.push({...await (await api(`${at}/subsets`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fileIds:[f.id]})})).json(),displayNames:[f.name],mode:'files'});
        compareDrop(); C.slots=each; return compareRun(); }
      if(C.slots.some(s=>s&&s.id===sel.id)) return; const i=C.slots[0]?1:0, prev=C.slots[i]; C.slots[i]=sel; if(prev) dropSelection(prev.id); return compareRun();
  }
  for(const custom of MINE) NB.drops[custom]={folder:['mf-find','mf-compare','mf-zip','mf-rename'].includes(custom),
    take:(spec,sel)=>{ if(FT.busy){ dropSelection(sel.id); toast('Wait for this to finish, or cancel it first.'); return; }
      // Find files looks inside a folder; single files are not its input.
      if(custom==='mf-find'&&sel.mode!=='folder'){ dropSelection(sel.id); say('Drop a folder here, not single files.','bad'); return repaint(); }
      return Promise.resolve(accept(spec,custom==='mf-rename'?{...sel,filesOnly:sel.mode!=='folder'}:sel)).catch(e=>{ say(e.message,'bad'); repaint(); }); }};
  const openTool_ft=openTool;
  openTool=function(id,rerender){
    const spec=SPECS[id], fresh=spec&&st.spec!==spec, mine=spec&&MINE.has(spec.custom);
    if(mine&&fresh&&FT.busy&&FT.busyTool!==spec.custom){ toast('Wait for this operation or cancel it before switching file tools.'); return; }
    if(mine&&fresh&&!FT.busy) say('');
    if(mine&&fresh&&spec.custom==='mf-find') F.chip=FIND_VIEW[id]||F.chip;
    if(mine&&fresh&&ZIP_VIEW[id]) Z.mode=ZIP_VIEW[id];
    if(mine&&fresh&&spec.custom==='mf-compare'&&C.mode!=='files'){ compareDrop(); C.mode='files'; }
    const r=openTool_ft.apply(this,arguments);
    if(mine&&fresh&&canRun(BYID[id]||{})) intakeSelection(id).then(sel=>{ if(sel&&st.spec===spec) accept(spec,sel); }).catch(e=>{ say(e.message,'bad'); repaint(); });
    return r;
  };
}
