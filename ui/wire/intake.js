/* ── File intake (Phase C4): the native picker, ⌘O, drops and Finder hand the app a selection; the tool choice lists
   its real files (assets/file-intake-capabilities.js did the same). Fixture mode keeps the prototype's samples. ── */
if(OfficeKitData.source==='real'){
  const T=window.__TAURI__||{}, invoke=T.core&&T.core.invoke, listen=T.event&&T.event.listen;
  const ORIGIN={open_with:'Opened from Finder',launcher:'Selected in Finder',drop:'Dropped into OfficeKit',pick:'Chosen in OfficeKit'};
  const release=id=>{ if(id) OfficeKitApi.json(`/api/file-selections/${encodeURIComponent(id)}`,{method:'DELETE'}).catch(()=>{}); };
  // One selection on screen at a time; a new one asks first, as the prototype does (Keep current releases the new one).
  async function intakeOpen(sel,source){
    if(!sel||typeof sel.id!=='string') return;
    // One image dropped on the empty Image editor opens in it (ui/wire/screenshot.js; 1.0.190 openDroppedImageInEditor).
    if(source==='drop'&&typeof NB.dropImage==='function'&&await NB.dropImage(sel.id)) return;
    let set;
    try{ set={origin:ORIGIN[source]||ORIGIN.drop,selection:sel.id,tool:sel.intakeTool,files:OfficeKitCatalogue.toIntakeFiles(await OfficeKitApi.json(`/api/file-selections/${encodeURIComponent(sel.id)}?limit=30`))}; }
    catch(e){ release(sel.id); toast(e&&/at most 30/.test(e.message)?e.message:'OfficeKit could not read the selected file list.'); return; }
    present(set);
  }
  // A batch that arrives while another is being asked about waits its turn, so every batch is asked about once.
  const waiting=[]; let asking=null;
  const next=()=>{ const s=waiting.shift(); if(s) present(s); };
  // A tool picked in the launcher's drop list opens straight away while it fits these files; otherwise the choice stays.
  function showSet(set){
    intakeShow(set);
    const t=typeof set.tool==='string'&&$(`#v-intake [data-ok-pick="${CSS.escape(set.tool)}"]`);
    if(t&&t.getAttribute('aria-disabled')!=='true') t.click();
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
    Promise.resolve().then(()=>listen('officekit-file-intake',()=>{ if(gate('Work on files','drop',()=>drain())) drain(); })).catch(()=>{});
    Promise.resolve().then(()=>listen('officekit-file-intake-error',ev=>toast((ev&&ev.payload&&ev.payload.message)||'OfficeKit could not open these files.'))).catch(()=>{});
  }
  // Files handed over before the window was ready: read them once the licence is known (locked Macs leave them queued).
  (function startDrain(){ if(st.lic==='checking') return setTimeout(startDrain,250); if(unlocked()) drain(); })();
}
