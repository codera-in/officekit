/* ── File intake (Phase C4): the native picker, ⌘O, drops and Finder hand the app a selection; the tool choice lists
   its real files (assets/file-intake-capabilities.js did the same). Fixture mode keeps the prototype's samples. ── */
if(OfficeKitData.source==='real'){
  const T=window.__TAURI__||{}, invoke=T.core&&T.core.invoke, listen=T.event&&T.event.listen;
  const ORIGIN={open_with:'Opened from Finder',launcher:'Selected in Finder',drop:'Dropped into OfficeKit',pick:'Chosen in OfficeKit'};
  const release=id=>{ if(id) OfficeKitApi.json(`/api/file-selections/${encodeURIComponent(id)}`,{method:'DELETE'}).catch(()=>{}); };
  /* ── Another page opens: the files are let go (1.0.190 leave and dropReturnable) ──
     They stay while the tool choice shows them and while the tool it opened is on screen, where Back leads to the
     choice again. A tool that works on the selection itself keeps it; these two set the same mark but read the file once. */
  const COPIES=['pii_redaction','screenshot_editor'];
  const kept=new Set();
  function intakeLeft(){
    const set=st.intake; if(!set||typeof set.selection!=='string') return;
    if(set._takenBy&&!COPIES.includes(set._takenBy)) kept.add(set.selection);
    if(st.view==='intake'||(st.view==='tool'&&st.tool&&st.fromIntake===st.tool.id)) return;
    if(!kept.has(set.selection)) release(set.selection);
    st.intake=null; st.fromIntake=null;
    // Back no longer leads to a choice whose files are gone, or to the page already on screen.
    for(let i=hist.length-1;i>=0;i--) if(hist[i].view==='intake') hist.splice(i,1);
    while(hist.length&&sameRoute(hist[hist.length-1],route())) hist.pop();
    backBtn();
  }
  const goRoute_intake=goRoute;
  goRoute=function(){ const r=goRoute_intake.apply(this,arguments); intakeLeft(); return r; };
  // One selection on screen at a time; a new one asks first, as the prototype does (Keep current releases the new one).
  async function intakeOpen(sel,source){
    if(!sel||typeof sel.id!=='string') return;
    if(sel.intakeKind==='folder') return folderOpen(sel);
    // One image dropped on the empty Image editor opens in it (ui/wire/screenshot.js; 1.0.190 openDroppedImageInEditor).
    if(source==='drop'&&typeof NB.dropImage==='function'&&await NB.dropImage(sel.id)) return;
    let set;
    try{ set={origin:ORIGIN[source]||ORIGIN.drop,selection:sel.id,tool:sel.intakeTool,files:OfficeKitCatalogue.toIntakeFiles(await OfficeKitApi.json(`/api/file-selections/${encodeURIComponent(sel.id)}?limit=30`))}; }
    catch(e){ release(sel.id); toast(e&&/at most 30/.test(e.message)?e.message:'OfficeKit could not read the selected file list.'); return; }
    if(source==='drop'){ if(await dropHere(set,sel)) return; if(st.view==='tool'&&st.spec&&suits(st.spec.id,set.files)){ set.tool=st.spec.id; set.here=true; } }
    present(set);
  }
  /* ── A drop belongs to the page it lands on ──
     The shell takes every drop on the window, so the page's own drop area never hears of it. The files are handed to
     that page here: pages that work on selections take the selection; the rest get the files as an ordinary drop.
     Files the open tool can't use still go to the tool choice. */
  const suits=(id,files)=>{ const g=CATALOGUE.filter(x=>x[4].some(([t])=>t===id)); return g.length?g.some(x=>unmet(x,files)!==null):undefined; };
  let dropAt=null;
  const dropZone=()=>{ if(st.view!=='tool') return $('#v-start.on #tray'); const at=dropAt&&document.elementFromPoint(dropAt.x,dropAt.y);
    return at&&at.closest('#v-tool [data-drop],#v-tool .drop')||$('#v-tool [data-drop]')||$('#v-tool .drop')||$('#v-tool #dc-inpane')||$('#v-tool .dv-edwrap')||$('#v-tool #tinput')||$('#v-tool .tool'); };
  const contentOf=set=>async f=>{ const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${encodeURIComponent(set.selection)}/files/${encodeURIComponent(f.id)}/content`),{cache:'no-store'}); if(!r.ok) throw Error(); return r.blob(); };
  async function dropHere(set,sel,read=contentOf(set)){
    const spec=st.view==='tool'&&st.spec, t=spec&&BYID[spec.id]; if(!t||!canRun(t)||suits(spec.id,set.files)===false) return false;
    const own=NB.drops[spec.custom]; if(own){ await own.take(spec,{...sel,displayNames:sel.displayNames&&sel.displayNames.length?sel.displayNames:set.files.map(f=>f.name),mode:'files'}); return true; }
    const zone=dropZone(); if(!zone||set.files.reduce((n,f)=>n+f.bytes,0)>LIMIT) return false;
    const data=new DataTransfer();
    try{ for(const f of set.files) data.items.add(new File([await read(f)],f.name,{type:MIME[extOf(f.name)]||''})); }
    catch(_){ return false; }
    if(st.view!=='tool'||st.spec!==spec||!zone.isConnected) return false;
    const e=new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}); zone.dispatchEvent(e); zone.classList.remove('hot');
    if(!e.defaultPrevented||e.unused) return false;
    release(set.selection); return true;
  }
  // A Mac that is not activated has no selections. The shell holds the dropped files instead, and the open free tool reads
  // them once; a drop no free tool can take asks to activate.
  async function dropLocked(held){
    let set=null; try{ set={files:OfficeKitCatalogue.toIntakeFiles(held)}; }catch(_){ /* a folder, or nothing readable */ }
    if(set&&await dropHere(set,{},async f=>new Uint8Array(await invoke('dropped_file_take',{id:f.id})))) return;
    if(gate('Work on files','drop',()=>toast('Drop your files again to open them.'))) toast('Drop your files again to open them.');
  }
  const MIME={pdf:'application/pdf',png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',bmp:'image/bmp',tif:'image/tiff',tiff:'image/tiff',heic:'image/heic',heif:'image/heif',svg:'image/svg+xml',csv:'text/csv',txt:'text/plain',md:'text/markdown',json:'application/json'};
  // A folder goes to the open page when it works on folders; otherwise the person picks what to do with it.
  const FOLDER_TOOLS=[['find_files','Old and empty files, broken links and wrong endings in it'],['batch_rename','Give the files better names'],['folder_compare','Compare it with another folder'],['zip_create','Pack it into one ZIP file'],['image_batch','Resize, convert or compress the photos in it']];
  let folder=null;
  async function folderOpen(sel){
    const s={...sel,mode:'folder',displayNames:sel.displayNames&&sel.displayNames.length?sel.displayNames:['Folder']}, spec=st.view==='tool'&&st.spec, own=spec&&canRun(BYID[spec.id]||{})&&NB.drops[spec.custom];
    if(own&&own.folder) return own.take(spec,s);
    if(folder) release(folder.id); folder=null;
    sheet(`<h2>What would you like to do with “${esc(s.displayNames[0])}”?</h2><div class="in-folder">${FOLDER_TOOLS.filter(([id])=>BYID[id]&&SPECS[id]).map(([id,d])=>`<button type="button" class="hp-row" data-in-folder="${id}">${nlArt(nlPic(id))}<span class="hp-tx"><b>${esc(callOf(BYID[id]))}</b><span>${esc(d)}</span></span></button>`).join('')}</div><div class="acts"><button class="btn" data-act="close">Cancel</button></div>`);
    folder=s; $('.in-folder').onclick=e=>{ const b=e.target.closest('[data-in-folder]'); if(!b||!folder) return; const f=folder, id=b.dataset.inFolder; folder=null; closeSheet(); openToolNav(id); NB.drops[SPECS[id].custom].take(SPECS[id],f); };
  }
  // A batch that arrives while another is being asked about waits its turn, so every batch is asked about once.
  const waiting=[]; let asking=null;
  const next=()=>{ const s=waiting.shift(); if(s) present(s); };
  // A tool picked in the launcher's drop list opens straight away while it fits these files; otherwise the choice stays.
  function showSet(set){
    intakeShow(set);
    dvOpenFocus('#ok-iq',250); // the search has the caret each time files arrive, also when they replace the ones on screen (1.0.190)
    const op=/^media_toolkit:(.+)$/.exec(set.tool||''), mine=st.intake;
    if(op&&NB.mediaRows) NB.mediaRows().then(()=>{ if(st.intake===mine&&st.view==='intake') openPick(set,`[data-ok-op="${CSS.escape(op[1])}"]`); });
    else if(typeof set.tool==='string') openPick(set,`[data-ok-pick="${CSS.escape(set.tool)}"]`);
  }
  function openPick(set,at){
    const t=$(`#v-intake ${at}`);
    if(!t||t.getAttribute('aria-disabled')==='true') return;
    t.click();
    // Dropped on this very tool: the choice was never seen, so Back does not lead to it.
    if(set.here&&hist.length>1&&hist[hist.length-1].view==='intake') hist.splice(-2);
  }
  function present(set){
    if(asking){ waiting.push(set); return; }
    if(!(st.view==='intake'&&st.intake)){ showSet(set); return; }
    const cur=st.intake, more=set.files.length-1;
    asking={set,fn:()=>{ asking=null; release(cur.selection); showSet(set); next(); }};
    PG.confirmFn=asking.fn;
    sheet(`<h2>Replace this file?</h2><p class="sub">You also opened ${esc(set.files[0].name)}${more?` and ${more} more`:''}.</p><p class="sub">Replace ${esc(cur.files[0].name)} with it, or finish this one first.</p><div class="acts"><button class="btn" data-act="close" data-ok-keep>Keep current</button><button class="btn primary" data-pgdo>Replace</button></div>`);
  }
  // Replace clears PG.confirmFn and keeps this sheet before it runs; any other close (Keep current, Escape, another
  // sheet taking its place) keeps the current files and releases the new ones.
  const closeSheet_intake=closeSheet;
  closeSheet=function(){
    const r=closeSheet_intake.apply(this,arguments);
    if(folder){ release(folder.id); folder=null; }
    if(asking&&!(PG.confirmFn===null&&$('#sheet [data-ok-keep]'))){ const a=asking; asking=null; if(PG.confirmFn===a.fn) PG.confirmFn=null; release(a.set.selection); next(); }
    return r;
  };
  async function pick(){
    if(typeof invoke!=='function'){ toast('Choosing files needs the OfficeKit app.'); return; }
    let sel=null;
    try{ sel=await invoke('file_selection_open',{mode:'files',access:'read'}); }
    catch(_){ toast('OfficeKit could not open these files.'); return; }
    intakeOpen(sel,'pick');
  }
  // file_selection_open and file_intake_* are paid native commands: a locked Mac asks to activate, checking waits.
  intake=function(){ if(gate('Work on files','drop',()=>pick())) pick(); };
  // One drain at a time; a batch that arrives during one is read when it ends (its event would otherwise be lost).
  let draining=false, again=false;
  async function drain(){
    if(typeof invoke!=='function') return;
    if(draining){ again=true; return; }
    draining=true;
    try{
      const pending=await invoke('file_intake_pending');
      for(const sel of Array.isArray(pending)?pending:[]){
        // Acknowledged before the next read, so the queue never hands the same selection over twice.
        if(sel&&typeof sel.id==='string') await Promise.resolve(invoke('file_intake_ack',{selectionId:sel.id})).catch(()=>{});
        await intakeOpen(sel,sel&&sel.intakeSource);
      }
    }catch(_){ /* locked, or the shell has none: the queue keeps them */ }
    finally{ draining=false; if(again){ again=false; drain(); } }
  }
  if(typeof listen==='function'){
    // The page answers a drag over it, as it does for a drag inside a browser.
    let hot=null; const heat=z=>{ if(z===hot) return; if(hot) hot.classList.remove('hot'); hot=z; if(hot) hot.classList.add('hot'); };
    const over=ev=>{ const p=ev&&ev.payload&&ev.payload.position; if(p) dropAt={x:p.x,y:p.y}; heat(dropZone()); };
    for(const [name,fn] of [['tauri://drag-enter',over],['tauri://drag-over',over],['tauri://drag-leave',()=>heat(null)],['tauri://drag-drop',ev=>{ over(ev); heat(null); }]]) Promise.resolve().then(()=>listen(name,fn)).catch(()=>{});
    Promise.resolve().then(()=>listen('officekit-file-intake',()=>{ if(gate('Work on files','drop',()=>drain())) drain(); })).catch(()=>{});
    Promise.resolve().then(()=>listen('officekit-file-drop-locked',ev=>dropLocked(ev&&ev.payload))).catch(()=>{});
    Promise.resolve().then(()=>listen('officekit-file-intake-error',ev=>toast((ev&&ev.payload&&ev.payload.message)||'OfficeKit could not open these files.'))).catch(()=>{});
  }
  // Files handed over before the window was ready: read them once the licence is known (locked Macs leave them queued).
  (function startDrain(){ if(st.lic==='checking') return setTimeout(startDrain,250); if(unlocked()) drain(); })();
}
