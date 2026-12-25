/* ── First-run setup and the tour (Phase G): 1.0.190's flow (assets/officekit-setup.js, officekit-tour.js) in the
   prototype's dialog and tour tip. Setup opens at launch when this Mac's saved settings say it isn't done (never under
   automation unless ?setup=auto). Its permission rows read macOS, its switches start from what is on now, leaving
   the tools step applies them with global_desktop_configure and the dictation shortcut, its shortcut chips record
   real keys, and Download fetches the chosen speech model. Finishing or Esc marks it done. A first run then leads to
   Home, where the new-user page takes over. The tour starts by itself on 1.0.190's rule (a fresh install or a new
   major.minor version, never after "Don't show on start" in the same one) and remembers it was seen.
   Rulings: setup waits for an unlocked licence (every setup step is paid) and for Continue after activating; a launch
   that shows the crash notice skips setup and the tour. Both wait for the first-open intro (ui/wire/intro.js). ── */
if(OfficeKitData.source==='real'){
  const SU=OfficeKitSettingsCode.setup, DXA=window.OfficeKitDictation, TC=OfficeKitTourCode;
  const native=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const errText=(e,fallback)=>typeof e==='string'&&e?e:(e&&e.message)||fallback;
  const isOn=()=>$('#setup').classList.contains('on');
  const SS={decided:false,first:false,poll:0,dl:0,tourDue:false,tourDone:false};
  const ls={ get:k=>{ try{ return localStorage.getItem(k); }catch(_){ return null; } }, set:(k,v)=>{ try{ localStorage.setItem(k,v); }catch(_){ /* not kept */ } },
    del:k=>{ try{ localStorage.removeItem(k); }catch(_){ /* not kept */ } } };

  /* ── the switches and keys: what is on now (1.0.190 syncTools) ── */
  async function refreshKeys(){
    const a=await SU.readTools();
    for(const id of ['desktop','clipboard','windows','dictation']) PG.keys[id]=a.keys[id]||'Not set';
    return a;
  }
  async function syncTools(){
    const [a,saved]=await Promise.all([refreshKeys(),SU.readSaved()]), rerun=!!saved&&saved.setupDone===true;
    for(const t of SU.TOOLS) PG.setupOn[t.id]=rerun?!!a.on[t.id]:(t.on||!!a.on[t.id]);
  }
  // 1.0.190 applyTools: a tool whose permission was skipped stays off; its page offers Allow later.
  async function applyTools(){
    const f=native(); if(!f||!unlocked()) return; // every step is paid: a licence lost while setup is open writes nothing
    const allowed=id=>{ const t=SU.TOOLS.find(x=>x.id===id); return !!PG.setupOn[id]&&(!t.needs||pgOk(t.needs)); };
    try{ const s=await f('global_desktop_status');
      await f('global_desktop_configure',{settings:{...s.settings,enabled:allowed('desktop'),windowsEnabled:allowed('windows'),openAtLogin:!!PG.setupOn.login}}); }
    catch(_){ /* 1.0.190 moved on; Settings shows what is on */ }
    await SU.setDictationShortcut(allowed('dictation'));
  }

  /* ── the dialog ── */
  const setup0=setup, perms=()=>JSON.stringify(PG.perm);
  setup=function(step){
    const opening=!isOn(), from=setupStep;
    // Every setup step is a paid command: on a Mac that isn't activated, Run setup asks to activate and opens after.
    if(opening&&!unlocked()){ activate({label:'Setup',icon:'gear',then:()=>setup(step)}); return; }
    setup0.apply(this,arguments);
    SS.shown=perms(); // the access the dialog now shows
    if(opening) opened();
    else if(from===2&&setupStep===3) applyTools();
  };
  async function opened(){
    clearInterval(SS.poll);
    await window.OfficeKitReadPerms(); await syncTools(); if(DXA) await DXA.refreshModel();
    if(isOn()) setup(setupStep);
    // Coming back from System Settings: re-read access so Allow turns into Allowed (1.0.190, every 1.5 s).
    // It is drawn again when it differs from what the dialog shows, whoever read it: Settings reads access too, the
    // moment the window gets the focus back, and that reading must not hide the change from this one.
    SS.poll=setInterval(async()=>{ if(!isOn()) return clearInterval(SS.poll); await window.OfficeKitReadPerms(); if(isOn()&&perms()!==SS.shown&&!PG.recKey) setup(setupStep); },1500);
  }
  if(DXA) DXA.on(()=>{ if(isOn()&&setupStep===3) setup(3); });

  // Recording a shortcut chip: the next key press is saved on this Mac (1.0.190 onRecordKey); a clash comes back as a
  // sentence and shows under the row. The speech to text key is a held modifier.
  pgRecordKey=async function(e){
    const id=PG.recKey, f=unlocked()?native():null;
    if(id==='dictation'){
      const r=SU.dictationKeyFromEvent(e); if(r.pending) return;
      PG.recKey=null; setup(2); if(r.cancel||!f) return;
      try{ await f('dictation_hotkey_configure',{key:r.key}); PG.keyErr.dictation=''; if(DXA) await DXA.refreshHotkey(); }
      catch(err){ PG.keyErr.dictation=errText(err,'That key could not be set. Nothing was changed.'); }
      await refreshKeys(); if(isOn()) setup(2); return;
    }
    const r=SU.shortcutFromEvent(e,OfficeKitDictationCode.KEYCODES); if(r.pending) return;
    PG.recKey=null;
    if(r.error) PG.keyErr[id]=r.error;
    setup(2); if(r.cancel||r.error||!f) return;
    const action={desktop:'launcher.open',clipboard:'clipboard.history'}[id];
    try{ const s=await f('global_desktop_status');
      await f('global_desktop_configure',{settings:{...s.settings,shortcuts:{...s.settings.shortcuts,[action]:r.shortcut}}}); PG.keyErr[id]=''; }
    catch(err){ PG.keyErr[id]=typeof err==='string'&&err?err:'That shortcut could not be saved. Nothing was changed.'; }
    await refreshKeys(); if(isOn()) setup(2);
  };

  // Download: the chosen model is selected and kept, then prepared in the background (1.0.190 startDownload).
  pgDownload=async function(){
    const m=PG.model, f=unlocked()?native():null; if(!f||['starting','downloading','ready'].includes(m.state)) return;
    m.state='starting'; m.pct=0; m.err=''; pgRefresh();
    try{ const cur=DXA&&DXA.state.model; if(!cur||cur.model_id!==m.choice) await f('dictation_model_select',{modelId:m.choice});
      await SU.saveSettings({modelId:m.choice}); ls.set('officekit.dictation.model',m.choice); }
    catch(err){ m.state='failed'; m.err=errText(err,'The model could not be chosen. Try again.'); pgRefresh(); return; }
    if(DXA) DXA.state.model={...(DXA.state.model||{}),model_id:m.choice,state:'preparing',message:'Starting the download…',progress:null};
    m.state='downloading'; pgRefresh();
    f('dictation_prepare_model').catch(err=>{ clearTimeout(SS.dl); m.state='failed'; m.err=errText(err,'Download failed. Try again.'); pgRefresh(); });
    clearTimeout(SS.dl);
    const watch=()=>{ SS.dl=setTimeout(async()=>{ if(m.state==='failed'||!DXA) return; const s=SU.modelSummary(await DXA.refreshModel()); if(s.busy) watch(); },1000); };
    watch();
  };

  // Finish or Esc marks setup done (1.0.190 markDone); a first run then leads to Home and the tour.
  const close0=closeSetup;
  closeSetup=function(){
    const was=isOn(); close0.apply(this,arguments); if(!was) return;
    clearInterval(SS.poll);
    if(window.OfficeKitDictation) OfficeKitDictation.refreshModel(); // a model chosen here is the one dictation uses next
    if(st.setupDone) SU.markDone();
    // A first run leads to Home, unless setup opened over the tool the person activated for (Continue went back to it).
    if(SS.first){ SS.first=false; if(st.view!=='tool') navTo('start'); }
    tourLater();
  };

  /* ── the tour ── */
  TR.seen=true; // the prototype's own after-setup start gives way to 1.0.190's rule below
  TR.dont=ls.get(TC.KEYS.dont)==='true';
  function tourLater(){ if(!SS.tourDue||SS.tourDone) return; SS.tourDone=true; setTimeout(()=>{ if(!isOn()&&!$('#sheet').classList.contains('on')&&!$('#win').classList.contains('away')) tour(); },350); }
  const tourEnd0=tourEnd;
  tourEnd=function(){ ls.set(TC.KEYS.seen,'true'); ls.set(TC.KEYS.version,OKV); return tourEnd0.apply(this,arguments); };
  document.addEventListener('change',e=>{ const el=e.target.closest('[data-ok-tour="dont"]'); if(!el) return;
    TR.dont=el.checked;
    if(el.checked){ ls.set(TC.KEYS.dont,'true'); ls.set(TC.KEYS.seen,'true'); ls.set(TC.KEYS.version,OKV); } else ls.del(TC.KEYS.dont); });

  /* ── at launch: once the licence is unlocked and any activation is continued from ── */
  async function decide(){
    await OfficeKitIntroDone; // setup never opens under the first-open intro (Phase J): it follows it
    if(SS.decided) return;
    if(st.lic==='checking') return setTimeout(decide,250);
    if(!unlocked()||st.view==='activate') return;
    SS.decided=true; SS.tourDue=TC.shouldAutoStart();
    if(await window.OfficeKitCrashCheck){ SS.tourDue=false; return; }
    const forced=new URLSearchParams(location.search).get('setup')==='auto';
    if(forced||(native()&&!navigator.webdriver&&!(await SU.isDone()))){ SS.first=true; setup(1); }
    else tourLater();
  }
  const setLic_su=setLic;
  setLic=function(){ const r=setLic_su.apply(this,arguments); if(!SS.decided&&unlocked()) setTimeout(decide,0); return r; };
  const actContinue0=actContinue;
  actContinue=function(){ const r=actContinue0.apply(this,arguments); setTimeout(decide,400); return r; };
  decide();
}
