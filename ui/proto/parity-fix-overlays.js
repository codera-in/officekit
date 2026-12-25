/* ═══ Parity fill: overlays and the menu bar ═══
   The menu-bar icon's right-click menu and the app menu with the quit guard (workspace_native.rs,
   officekit-workspace.js), the Media clipboard shortcut, and shortcut-conflict rules for the key recorders
   (global_desktop.rs). This file loads before parity-menubar.js and parity-overlays.js, so everything that
   touches their state runs at event time or after a 0 ms timeout. */
const PF={trayRec:false,used:false,draft:false};

/* ── Menu-bar icon: left click is Quick controls (main.js); right click opens this menu ── */
function pfTrayItems(){
  const paused=MB.clipPaused||(mbPausedUntil()&&MB.saved&&MB.saved.clip), coach=$('#pocoach.on')||PO.coachHidden;
  return [
    ...(paused?[{l:'● Clipboard paused',dis:true},'-']:[]),
    {l:PF.used?(PF.trayRec?'Transcribe · Stop recording':'Transcribe · Start recording'):'Transcribe · Start / Stop',a:'transcribe'},
    ...(coach?[{l:PO.coachHidden?'Show Speech Coach':'Hide Speech Coach',a:'coach'},'-']:[]),
    {l:'Capture screenshot',a:'shot'},{l:'System stats',a:'stats'},{l:'Open OfficeKit',a:'open'},{l:'Quit OfficeKit',a:'quit'}];
}
function pfTrayMenu(){ const ok=$('#mb-ok'); if(!ok) return; closeQC(); $('#drawer').classList.remove('on'); ok.setAttribute('aria-expanded','true');
  poMenu(ok,pfTrayItems(),pfTrayAct,()=>ok.setAttribute('aria-expanded',$('#qc').classList.contains('on')?'true':'false')); }
function pfTrayAct(a){
  if(a==='transcribe'){
    if(PF.trayRec){ PF.trayRec=false; poRecTitle(false); hudStop(); return; }
    if(MB.rec) return toast('Stop the meeting recording before using quick dictation');
    if(MB.qs.stt&&!mbPausedUntil()) return toast('Use the enabled push-to-talk shortcut, or turn it off before starting quick dictation');
    if(!canRun(BYID.voice_transcription||BYID.clipboard_manager)){ activate({label:'Transcribe',icon:'mic'}); return; }
    PF.used=true; PF.trayRec=true; poRecTitle(true); winAway(true); hud(); return;
  }
  if(a==='coach'){ const el=$('#pocoach'); if(!el) return; if(PO.coachHidden){ PO.coachHidden=false; poShow(el); } else { PO.coachHidden=true; poHide('pocoach'); } return; }
  if(a==='shot') return capture();
  if(a==='stats'){ closeAll(); winAway(false); navTo('start'); return; }
  if(a==='open'){ closeAll(); winAway(false); navTo('tools'); return; }
  if(a==='quit') return pfQuit();
}
/* ⌘Q, the app menu and the menu-bar menu all ask first when quitting would lose something. */
function pfQuit(){
  const why=[];
  if(PF.draft) why.push('The Markdown draft has changes that are not saved.');
  if(MB.rec||PF.trayRec||$('#hud').classList.contains('on')||(typeof JOBS!=='undefined'&&Array.isArray(JOBS)&&JOBS.some(j=>j.running))) why.push('Quitting stops the active recording or file operations.');
  if(!why.length) return pfQuitNow();
  winAway(false);
  sheet(`<h2>Quit OfficeKit?</h2><p class="sub">${esc(why.join(' '))}</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="pfquit">Quit</button></div>`);
  setTimeout(()=>{ const c=$('#sheet [data-act="close"]'); c&&c.focus(); },30); countButtons();
}
function pfQuitNow(){ closeAll(); poCloseAll(); MB.rec=false; PF.trayRec=false; poRecTitle(false); winAway(true); setScene('desktop'); toast('OfficeKit quit · it opens again from the Dock'); countButtons(); }
function pfAppMenu(anchor){
  poMenu(anchor,[{l:'About OfficeKit',a:'about'},'-',{l:'Hide OfficeKit',a:'hide',k:'⌘H'},'-',{l:'Quit OfficeKit',a:'quit',k:'⌘Q'}],a=>{
    if(a==='about') toast('OfficeKit 1.0.190');
    else if(a==='hide'){ winAway(true); setScene('desktop'); countButtons(); }
    else if(a==='quit') pfQuit();
  });
}
document.addEventListener('contextmenu',e=>{ if(!e.target.closest('#mb-ok')) return; e.preventDefault(); pfTrayMenu(); });
document.addEventListener('click',e=>{
  const b=e.target.closest('#menubar > b'); if(!b) return;
  e.stopPropagation(); if($('#pomenu.on')) return poMenuClose(); pfAppMenu(b);
},true);
setTimeout(()=>{
  const b=$('#menubar > b'); if(b){ b.setAttribute('data-pomenu-anchor',''); b.setAttribute('role','button'); b.setAttribute('aria-label','OfficeKit menu'); b.classList.add('pf-appmenu'); }
  const ok=$('#mb-ok'); if(ok) ok.setAttribute('data-pomenu-anchor','');
  ACT.pfquit=()=>{ closeSheet(); pfQuitNow(); };
  /* A review entry that opens the menu-bar menu, with the states that change it. */
  PO_SCENES.pftray=()=>{ pfTrayMenu(); pfTrayReview(); };
  SCENE_DESC.pftray=['Menu-bar menu','Right-click the OfficeKit icon · left click opens Quick controls'];
  const nav=$('#scenes'); if(!nav) return; const qcb=nav.querySelector('[data-go="drawer"]'), btn=document.createElement('button');
  btn.dataset.go='pftray'; btn.setAttribute('aria-pressed','false'); btn.textContent='Menu-bar menu'; nav.insertBefore(btn,qcb);
},0);
function pfTrayReview(){
  poReview([
    {l:'Markdown draft',v:PF.draft?'y':'n',o:[['n','Saved'],['y','Unsaved changes']],f:v=>{ PF.draft=v==='y'; }},
    {l:'Meeting recording',v:MB.rec?'y':'n',o:[['n','Off'],['y','Recording']],f:v=>{ MB.rec=v==='y'; poRecTitle(MB.rec); }},
    {l:'Clipboard capture',v:MB.clipPaused?'p':'on',o:[['on','On'],['p','Paused']],f:v=>{ MB.clipPaused=v==='p'; }},
    {l:'Speech to text shortcut',v:MB.qs.stt?'on':'off',o:[['on','On'],['off','Off']],f:v=>{ MB.qs.stt=v==='on'; }}
  ],'Menu-bar menu');
}

/* ── Keys: Media clipboard (⌃⇧C) and the shortcut recorder's conflict rules ── */
document.addEventListener('keydown',e=>{
  const typing=/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)||document.activeElement.isContentEditable;
  if(recKeysEl&&!['Meta','Control','Alt','Shift','Escape'].includes(e.key)){
    const el=recKeysEl, combo=[e.ctrlKey&&'⌃',e.altKey&&'⌥',e.shiftKey&&'⇧',e.metaKey&&'⌘',e.code==='Space'?'Space':e.key.length===1?e.key.toUpperCase():e.key].filter(Boolean);
    const keyText=x=>$$('.kc',x).map(k=>k.textContent).join(''), mine=combo.join('');
    const filter=el.closest('.pkgrid')&&/Filter keys/.test((el.closest('.scard')||{}).textContent||'');
    let err='';
    if(filter){ const fs=$$('[data-keys]',el.closest('.pkgrid')).filter(x=>x!==el);
      if(!e.ctrlKey&&!e.altKey&&!e.metaKey) err='A launcher filter shortcut needs a modifier key.';
      else if(e.metaKey&&!e.ctrlKey&&!e.altKey&&/^([0-9P]|Backspace)$/.test(combo[combo.length-1])) err='That key is used by the launcher panel.';
      else if(fs.some(x=>keyText(x)===mine)) err='Two launcher filters cannot share the same shortcut.'; }
    else if($$('[data-keys]',$('#v-settings')).some(x=>x!==el&&!x.closest('.pkgrid')&&keyText(x)===mine)) err='That shortcut is already used by another OfficeKit action.';
    if(err){ e.preventDefault(); e.stopImmediatePropagation(); el.classList.remove('rec'); el.innerHTML=el.dataset.prev; recKeysEl=null; toast(err); return; }
  }
  if(e.ctrlKey&&e.shiftKey&&!e.metaKey&&!e.altKey&&e.code==='KeyC'&&!typing&&BYID.media_toolkit){
    e.preventDefault(); e.stopPropagation(); closeAll(); winAway(false); openToolNav('media_toolkit'); toast('Sent the clipboard image to the Media Toolkit'); }
},true);

