/* ── The native bridge (Phase N): what the shell sends the main window lands where the new window keeps it, and the
   menu-bar meters get their readings again. 1.0.190 did this in assets/officekit-workspace.js and legacy/index.html.
   Fixture mode and a browser without the shell are untouched. ── */
// Native payloads kept for the screen that will show them: the Screenshot editor loads images in Phase H; the Media
// Toolkit takes dropped selections when its page opens (ui/wire/media.js).
const NB={image:null,media:null,shooting:false,editFile:null,shoot:null,dropImage:null,take:null,clipboardImage:null,mediaClipboard:null,
  // Pages that take a dropped selection themselves, by the page's own name: {folder: true when it takes folders, take(spec, selection)}.
  drops:{}};
const MBF={timer:null,busy:false,again:false,at:0};
if(OfficeKitData.source==='real'&&window.__TAURI__&&window.__TAURI__.event&&typeof window.__TAURI__.event.listen==='function'){
  const T=window.__TAURI__, F=OfficeKitMenuFeed;
  const call=(cmd,args)=>Promise.resolve().then(()=>T.core.invoke(cmd,args));
  const emit=name=>Promise.resolve().then(()=>T.event.emit(name)).catch(()=>{});
  const front=()=>{ closeAll(); winAway(false); };
  // While the tool list is still loading (the sidecar is starting) the last tool asked for waits, and opens when it comes.
  const toTool=id=>{ if(BYID[id]) openToolNav(id); else if(CAT.state!=='ready') CAT.wanted=()=>toTool(id); else toast('That tool is not available in this build.'); };
  const openSettings=sec=>{ st.sset=sec; if(st.view==='settings'){ front(); renderSettings(sec); } else navTo('settings'); };

  /* Quit from the menu-bar menu, the app menu or ⌘Q asks only when work would be lost (quit_guard.rs). */
  async function quit(){
    if($('#sheet.on [data-nb-quit]')) return;
    const warning=F.quitWarning();
    if(!warning){ call('officekit_quit').catch(()=>{}); return; }
    front();
    sheet(`<h2>Quit OfficeKit?</h2><p class="sub">${esc(warning)}</p><div class="acts"><button class="btn" data-act="close" id="ok-qcancel">Cancel</button><button class="btn primary" data-nb-quit>Quit</button></div>`);
    setTimeout(()=>{ const c=$('#ok-qcancel'); c&&c.focus(); },40);
    // The window may be hidden: the shell brings it forward with the question.
    emit('officekit-quit-guard-asking');
  }
  okQuit=quit;
  document.addEventListener('click',e=>{ if(e.target.closest&&e.target.closest('[data-nb-quit]')){ closeSheet(); call('officekit_quit').catch(()=>{}); } });

  /* The screenshot shortcut and the menu-bar "Capture screenshot": macOS's area picker, then the capture bar (native)
     or the Screenshot editor (legacy officekitCaptureScreenshot). */
  async function shoot(){
    if(NB.shooting) return; NB.shooting=true;
    try{ const image=await call('screenshot_capture'); if(image) editImage({image,name:'screenshot.png',mime:'image/png',tool:'edit'}); }
    catch(e){ toTool('screenshot_editor'); toast((e&&e.message)||(typeof e==='string'&&e!=='license_required'&&e)||'Screenshot capture could not start.'); }
    finally{ NB.shooting=false; }
  }
  // Already on the editor, the page is not drawn again, so it takes the image itself (NB.take, ui/wire/screenshot.js).
  function editImage(img){ NB.image=img; front(); toTool('screenshot_editor'); if(typeof NB.take==='function') NB.take(); }
  NB.shoot=shoot;
  async function transcribe(){
    try{ const s=await call('quick_access_transcribe'); window.officekitTrayRecording=s&&s.recording===true; await call('quick_access_recording',{recording:window.officekitTrayRecording}); }
    catch(e){ toast((e&&e.message)||'Transcription could not start. Open OfficeKit to check microphone/model setup.'); }
  }

  /* The paid start-up settings the old page applied, again once the licence turns active (legacy officekitReapplyNativeSettings). */
  const stored=(key,ok,fallback)=>{ try{ const v=localStorage.getItem(key); return ok.includes(v)?v:fallback; }catch(_){ return fallback; } };
  function applyNative(){
    call('screenshot_shortcut_configure',{choice:Number(stored('officekit.screenshot-shortcut',['0','1','2'],'1'))}).catch(()=>{});
    call('window_snap_set_edge_enabled',{enabled:stored('officekit.window-snap-edge-enabled',['true','false'],'true')==='true'}).catch(()=>{});
    F.load();
  }
  const setLic_nb=setLic;
  setLic=function(v){ const was=unlocked(), r=setLic_nb.apply(this,arguments); if(!was&&unlocked()) applyNative(); return r; };

  /* The menu-bar meters (legacy officekitRefreshQuickStats): with none on, one reading every 10 s keeps the drawers'
     history graphs; with any on, every 5 s, or every 2 s while Start is on screen, reusing Start's own readings.
     Settings › Menu bar reads every 2 s too, for its live preview (ui/wire/menubar.js). While this window is hidden
     macOS slows its timer, so the shell asks every 5 s as well, and at once when the cable goes in or out. */
  async function feed(power){
    clearTimeout(MBF.timer);
    if(MBF.busy){ MBF.again=true; return; } MBF.busy=true; MBF.at=Date.now();
    const on=F.any(), seen=document.visibilityState==='visible'&&!$('#win').classList.contains('away');
    const looks=seen&&st.view==='settings'&&st.sset==='menubar', fast=looks||seen&&st.view==='start';
    try{
      const now=Date.now(), fresh=power!==true&&SYS.raw&&now-SYS.raw.at<2500?SYS.raw:null;
      const data=fresh?{...fresh.metrics}:await OfficeKitApi.json('/api/system/metrics');
      if(on||looks){
        const sensors=fresh?fresh.sensors:await call('system_sensor_metrics').catch(()=>null);
        const hardware=fresh?fresh.hardware:await call('system_hardware_metrics').catch(()=>null);
        if(Array.isArray(sensors)&&sensors.length) data.sensors=sensors;
        if(hardware&&typeof hardware==='object') data.hardware=hardware;
      }
      F.record(data,now); F.setLatest(data); if(looks) F.hooks.read(data);
      if(on){ F.setCadence(fast?2:5); await call('tray_stats_update',{text:''}); await F.update(data); }
    }catch(_){ /* the API is starting, or the Mac is locked: next round */ }
    finally{ const again=MBF.again; MBF.busy=MBF.again=false; MBF.timer=setTimeout(feed,again?0:looks?2000:!on?10000:fast?2000:5000); }
  }
  F.hooks.refresh=feed;

  /* What's new (legacy openWhatsNew): the release feed's versions newer than this one, written as text only. */
  const RF=OfficeKitReleaseFeed, GROUPS=[['new','New'],['improved','Improved'],['fixed','Fixed']];
  // After an update ("Updated to" notice) the version just installed leads the list; it is not newer than itself.
  ACT.whatsinstalled=()=>whatsNew(true);
  whatsNew=async function(justUpdated=false){
    sheet(`<h2>What’s new in OfficeKit</h2><p class="faint" id="ok-wn">Loading…</p><div class="acts"><button class="btn primary" data-act="close">Close</button></div>`); growFrom($('#sheet'));
    let text=null, failed='What’s new could not be loaded.';
    try{ text=await call('release_feed_fetch'); }catch(e){ if(typeof e==='string'&&e&&e!=='license_required') failed=e.slice(0,200); }
    const w=$('#ok-wn'); if(!w) return; // closed, or another sheet took its place
    const parsed=text==null?null:RF.parseFeed(text);
    if(!parsed){ w.className='amsg err'; w.textContent=text==null?failed:'What’s new could not be read.'; return; }
    const entries=RF[justUpdated?'installedAndNewer':'newerThan'](parsed,OKV);
    // A newer version's notes do not stand in for the ones of the version just installed.
    const missing=justUpdated&&!entries.some(e=>e.version===OKV)?'Notes for this version aren’t available yet.':'';
    if(!entries.length){ w.textContent=missing||'You’re up to date.'; return; }
    w.outerHTML=`${missing?`<p class="sub">${missing}</p>`:''}<div class="ok-relbox">${entries.map(e=>`<div class="ok-rel"><b>${esc(e.version)}</b><span class="faint"> · ${esc(RF.formatDate(e.date))}</span>${GROUPS.filter(([k])=>e[k].length).map(([k,l])=>`<div class="ok-relg">${l}</div><ul>${e[k].map(x=>`<li>${esc(RF.displayLine(x))}</li>`).join('')}</ul>`).join('')}</div>`).join('')}</div>`;
  };

  OfficeKitNative.bind(T.event,{
    view:k=>navTo(k), tool:toTool, settings:openSettings,
    setting:id=>{ front(); if(!(window.OfficeKitSettingsOpen&&window.OfficeKitSettingsOpen(id))) toast('That setting is not available in this build.'); },
    capture:()=>{ if(gate('Screenshot','img',shoot)) shoot(); },
    transcribe:()=>{ if(gate('Speech to text','mic',transcribe)) transcribe(); },
    editImage, quit, recording:on=>{ window.officekitTrayRecording=on; },
    menuStats:stats=>F.apply(stats), menuTick:power=>{ if(power||Date.now()-MBF.at>=4000) feed(power); }, drawerQuit:pid=>F.quit(pid), drawerQuitCancel:pid=>F.cancelQuit(pid), networkCheck:()=>F.networkCheck(),
    reportDesktops:v=>{ front(); reportDialog({type:'Report a bug',title:`Desktops unavailable on macOS ${v}`,desc:`The Desktops menu-bar item could not read this Mac’s desktop list. macOS ${v}.`}); },
    notice:m=>toast(m), whatsNew:()=>{ front(); whatsNew(); },
    mediaDrop:sel=>{ NB.media=sel; front(); toTool('media_toolkit'); },
    // ⌃⇧C prepares the clipboard image (ui/wire/media.js, 1.0.190 runClipboardHotkey); the sample only opens the tool.
    mediaClipboard:()=>{ if(typeof NB.mediaClipboard==='function') NB.mediaClipboard(); else toTool('media_toolkit'); },
    // ui/wire/audio.js owns the card in the real source; the sample has no recordings, so a press only opens the tool.
    meeting:x=>{ if(typeof window.OfficeKitMeetingAct==='function') window.OfficeKitMeetingAct(x); else if(x.action.startsWith('open-')) toTool('meeting_notes'); },
  });
  if(unlocked()) applyNative(); // they are paid commands: a locked or still-checking Mac sends neither
}
