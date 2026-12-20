/* ── Settings (Phase F): every pane reads and writes this Mac's real settings with 1.0.190's checks, side effects and
   messages, in the prototype's markup. The prototype's rows are drawn from SET; here each row a pane owns is drawn
   with the stored value and tagged data-sk, so the prototype's demo handlers no longer match it, and one handler
   saves it through the native command or local API 1.0.190 used. A failed save puts the saved value back and says so
   in the pane's status line. Permissions and the speech model are read from macOS into PG, so every "Needs …" line,
   banner and badge in the window is real. Paid panes stay read-only on a Mac that isn't activated (polish.js). ── */
if(OfficeKitData.source==='real'){
  const SC=OfficeKitSettingsCode, SU=SC.setup, GD=SC.desktop, DXA=window.OfficeKitDictation;
  const native=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const call=async(c,a)=>{ const f=native(); if(!f) return null; try{ return await f(c,a); }catch(_){ return null; } };
  const errText=(e,fallback)=>typeof e==='string'&&e?e:(e&&e.message)||fallback;
  const LAST_KEY='officekit.settings.category';
  const SR={loaded:{},msg:{},err:{},feat:{},rec:null};
  let CUR='general';
  const say=(sec,msg,err=false)=>{ SR.msg[sec]=msg||''; SR.err[sec]=!!err; if(st.view==='settings'&&st.sset===sec) paintStatus(sec); };
  const redraw=sec=>{ if(st.view==='settings'&&(!sec||st.sset===sec)) renderSettings(st.sset); };
  const can=sec=>unlocked()||!RO_SET.includes(sec);
  // The prototype's per-pane "Saved." line and its review links give way to the real status line.
  for(const k of Object.keys(SET_ERR)) delete SET_ERR[k];

  /* ══ Row helpers: the prototype's own row markup, with the stored value and a data-sk tag ══ */
  const tagFirst=(html,key)=>html.replace(/^<(\w+) /,`<$1 data-sk="${key}" data-tog="1" `);
  const tagCtl=(html,sel,key)=>html.replace(`<${sel} `,`<${sel} data-sk="${key}" `);
  const R={
    tg:(r,on,key,hint)=>tagFirst(srow0(['tg',r[1],hint===undefined?r[2]:hint,!!on,r[4],r[5]]),key),
    sel:(r,opts,idx,key,disabled)=>{ let i=0; return srow0(['sel',r[1],r[2],opts.map(o=>o[1]),Math.max(0,idx)]).replace('<select ',`<select data-sk="${key}" ${disabled?'disabled ':''}`).replace(/<option /g,()=>`<option value="${esc(String(opts[i++][0]))}" `); },
    num:(r,v,key)=>tagCtl(srow0(['num',r[1],r[2],v,r[4],r[5],r[6],r[7]]),'input',key),
    text:(r,v,key)=>tagCtl(srow0(['text',r[1],r[2],v,r[4]]),'input',key),
    keys:(r,keys,key,hint)=>srow0(['keys',r[1],keys,hint===undefined?r[3]:hint]).replace('<span class="keys" tabindex="0" data-keys',`<span class="keys" tabindex="0" data-sk="${key}"`),
    seg:(r,opts,idx,key)=>srow0(['seg',r[1],r[2],opts.map(([v,l])=>[l,`data-sk="${key}" data-sv="${esc(String(v))}"`]),idx]),
    note:t=>`<p class="snote">${t}</p>`,
    links:l=>`<div class="plinks">${l.map(([n,at])=>`<a class="link acc" ${at}>${n}</a>`).join('<span class="faint">·</span>')}</div>`,
  };
  const optIdx=(opts,v)=>opts.findIndex(o=>String(o[0])===String(v));

  /* ══ Permissions and the speech model in PG (shared with setup, banners and the feature pages) ══ */
  // Until macOS answers (and on a Mac that isn't activated, where every permission command is paid) nothing is claimed.
  for(const id of Object.keys(PG.perm)) PG.perm[id]='unknown';
  async function readPerms(){
    if(!unlocked()) return;
    let a=null; try{ a=await SU.refreshAccess(); }catch(_){ a=null; } if(!a) return;
    for(const id of ['microphone','accessibility','screen','calendar']){ const s=a[id];
      // Accessibility and Screen Recording only say allowed or not; 1.0.190 offered Allow (the prompt, then System Settings).
      PG.perm[id]=s==='granted'?'granted':s==='unknown'?'unknown':(id==='microphone'||id==='calendar')&&s==='denied'?'denied':'not-asked'; }
  }
  // Allow: 1.0.190 requestAccess (the macOS prompt while it still asks, else System Settings), then read again.
  pgAsk=async function(id){ try{ await SU.requestAccess(id); }catch(_){ /* the row is read again below */ } await readPerms(); pgRefresh(); };
  function syncModel(){
    const m=DXA&&DXA.state.model; if(!m||!m.model_id) return;
    const sum=SU.modelSummary(m);
    PG.model.choice=m.model_id; PG.model.state=sum.ready?'ready':sum.busy?'downloading':m.state==='failed'?'failed':'none';
    PG.model.pct=sum.fraction||0; PG.model.err=m.state==='failed'?m.message||'':'';
    PG.model.have=(SR.inventory||[]).filter(x=>x.removable!==false&&(x.state==='installed'||x.state==='ready')).map(x=>x.model_id);
    const h=DXA.state.hotkey; PG.setupOn.dictation=!!h&&h.state!=='disabled'||wished();
  }
  const wished=()=>{ try{ return localStorage.getItem('officekit.dictation.hotkey-enabled')==='true'; }catch(_){ return false; } };
  if(DXA) DXA.on(()=>{ syncModel(); if(st.view==='settings'&&st.sset==='dictation'&&!SR.rec) renderSettings('dictation'); });
  // On/off dots (1.0.190 refreshFeatures: quick_controls_status and the capture bar).
  async function readFeatures(){
    if(!unlocked()) return;
    const [q,cb]=await Promise.all([call('quick_controls_status'),call('capture_bar_settings')]);
    const f={}; if(q&&typeof q==='object') for(const k of ['clipboardHistory','speechToText','windowManager','ergonomics','launcher']) if(typeof q[k]==='boolean') f[k]=q[k];
    if(cb&&typeof cb.enabled==='boolean') f.captureBar=cb.enabled; SR.feat=f;
  }
  const dot=k=>()=>SR.feat[k]===true;
  Object.assign(SET_ON,{clipboard:dot('clipboardHistory'),launcher:dot('launcher'),screenshots:dot('captureBar'),dictation:dot('speechToText'),windows:dot('windowManager'),ergonomics:dot('ergonomics')});

  /* ══ Panes ══ */
  const PANE={};
  const srow0=srow;
  srow=function(r){ const P=PANE[CUR]; if(P&&P.row){ const out=P.row(r); if(out!==undefined) return out; } return srow0(r); };

  /* ── Permissions: read from macOS each time Settings opens (1.0.190) ── */
  PANE.permissions={load:async()=>{ await readPerms(); }};

  /* ── Dictation ── */
  const D=()=>DXA.state;
  const SMART={'Smart cleanup':'smartCleanup','Fix grammar':'fixGrammar','Use the app you are typing in':'appContext','Use text around the cursor':'fieldText','Faster results':'fasterResults','Ready sound':'readySound','Keep raw audio for 24 hours':'rawAudio'};
  const APPLY={appContext:'context',fieldText:'context',fasterResults:'speed',readySound:'mic',keepMicReadySeconds:'mic',rawAudio:'raw'};
  const KEY_OPTS=Object.entries({fn:'Fn',left_option:'Left Option',right_option:'Right Option',left_control:'Left Control',right_control:'Right Control',left_command:'Left Command',right_command:'Right Command',left_shift:'Left Shift',right_shift:'Right Shift',custom:'Custom key combination…'});
  const LANGS=[['auto','Auto-detect'],['ta','Tamil'],['en','English'],['hi','Hindi'],['te','Telugu'],['ml','Malayalam'],['kn','Kannada'],['bn','Bengali'],['mr','Marathi'],['gu','Gujarati'],['ur','Urdu'],['si','Sinhala'],['ar','Arabic'],['zh','Chinese'],['ja','Japanese'],['ko','Korean'],['fr','French'],['de','German'],['es','Spanish'],['pt','Portuguese'],['ru','Russian'],['id','Indonesian'],['ms','Malay'],['th','Thai']];
  const MIC_READY=[[0,'Close at once'],[1,'1 second'],[2,'2 seconds'],[5,'5 seconds'],[30,'30 seconds']];
  const COACH={'Practice context':['context',[['casual','Casual conversation'],['practice','Solo practice'],['presentation','Presentation'],['interview','Interview'],['dictation','Dictation']]],
    'Next-session focus':['focus',[['pace','Speaking pace'],['fillers','Filler words'],['pauses','Pauses between points'],['grammar','Grammar suggestions'],['vocabulary','Vocabulary suggestions']]],
    'Pace zone · WPM':['pace',[['90-130','90–130'],['100-150','100–150'],['110-160','110–160'],['120-170','120–170'],['130-180','130–180'],['140-190','140–190'],['150-200','150–200']]],
    'HUD position':['placement',[['top_center','Top center'],['top_left','Top left'],['top_right','Top right'],['bottom_center','Bottom center'],['bottom_left','Bottom left'],['bottom_right','Bottom right']]]};
  const mb=b=>{ const v=Number(b); return !Number.isFinite(v)||v<=0?'0 MB':v>=1024**3?`${(v/1024**3).toFixed(2)} GB`:`${Math.round(v/1024**2)} MB`; };
  const hist=()=>window.OfficeKitAudioHistory&&window.OfficeKitAudioHistory.store();
  const hotkeyLabel=h=>h?OfficeKitAudioCode.hotkeyLabel(h.key,h.custom_binding):'Left Option';
  PANE.dictation={
    load:async()=>{ if(!DXA) return; await Promise.all([readPerms(),DXA.refreshModel(),DXA.refreshHotkey(),readInventory(),readCoach(),readRaw()]); syncModel(); },
    row(r){
      if(!DXA) return;
      const [k,l]=r, S=DXA.stores, p=DXA.prefs()||{}, h=D().hotkey, m=D().model||{}, model=m.model_id||'parakeet_v3', det=OfficeKitDictationCode.MODELS[model]||{};
      if(k==='dictsw'){ const on=!!h&&h.state!=='disabled', want=on||wished(), need=!pgOk('microphone');
        const hint=need?'<span class="ps-warn">Needs Microphone · allow it in Permissions</span>':!on&&want?'The shortcut will turn on as soon as the speech model is ready and access is allowed.':`Hold ${esc(hotkeyLabel(h))} to dictate anywhere`;
        return `<div class="srow swrow" role="switch" data-sk="dict.on" data-tog="1" aria-checked="${want&&!need}" ${need&&!want?'aria-disabled="true"':''} tabindex="0"><span class="t"><b>Speech to text shortcut</b><span>${hint}</span></span><span class="sw"></span></div>`; }
      if(k==='dictkey'){ const on=!!h&&h.state!=='disabled', key=h?h.key:'left_option';
        let html=R.sel(['sel','Key',`Hold it, speak, let go.${on?' Turn the shortcut off above to change the key.':''}`],KEY_OPTS,optIdx(KEY_OPTS,key),'dict.key',on);
        if(key==='custom'){ const b=h&&h.custom_binding, rec=SR.rec==='dict.custom';
          html+=`<div class="srow"><span class="t"><b>Custom key combination</b><span>${rec?'Press the key combination you want to hold while speaking. Escape cancels.':b&&b.label?`Use a modifier with a key, or F13–F20 alone. Current shortcut: ${esc(b.label)}`:'Use a modifier with a key, or F13–F20 alone.'}</span></span><span class="keys" tabindex="0" data-sk="dict.custom" ${on?'aria-disabled="true"':''}>${rec?'<span class="faint">Press shortcut… (Esc to cancel)</span>':b&&b.label?`<span><span class="kc">${esc(b.label)}</span></span>`:'<span class="faint ps-unset">Record shortcut</span>'}</span></div>`; }
        return html; }
      if(k==='sel'&&l==='Spoken language') return R.sel(r,LANGS,optIdx(LANGS,D().lang),'dict.lang',!String(model).startsWith('whisper_'));
      if(k==='dictout'){ const tr=!!det.translateEnglish;
        return `<div class="srow"><span class="t"><b>Transcript output</b><span>${tr?'Whisper translates supported speech into English locally. The source transcript is preserved.':'English translation requires Whisper Medium or Large v3. Transcription stays in the spoken language.'}</span></span><select aria-label="Transcript output" data-sk="dict.out"><option value="source" ${D().mode!=='translate_english'?'selected':''}>Transcribe only · keep spoken language</option><option value="en" ${tr?'':'disabled'} ${D().mode==='translate_english'?'selected':''}>${tr?'English · translate transcript':'English · requires Whisper Medium or Large v3'}</option></select></div>`; }
      if(k==='model') return modelRows(m);
      if(k==='tg'&&SMART[l]) return R.tg(r,p[SMART[l]],'dict.smart.'+SMART[l]);
      if(k==='sel'&&l==='Keep mic ready') return R.sel(r,MIC_READY,optIdx(MIC_READY,p.keepMicReadySeconds),'dict.smart.keepMicReadySeconds');
      if(k==='note'&&/^Apps you have dictated into/.test(l)) return R.note(l);
      if(k==='perapp'){ let apps=[]; try{ apps=S.modes?S.modes.list():[]; }catch(_){ apps=[]; }
        if(!apps.length) return R.note('No apps yet. Dictate into an app and it will appear here. Needs “Use the app you are typing in” to be on.');
        const s=(a,f,t)=>`<select aria-label="${esc(t)} for ${esc(a.name)}" data-sk="dict.app" data-app="${esc(a.bundleId)}" data-f="${f}">${[['default','Default'],['on','On'],['off','Off']].map(([v,x])=>`<option value="${v}" ${a[f]===v?'selected':''}>${x}</option>`).join('')}</select>`;
        return `<div class="pperapp"><div class="ph"><span>App</span><span>Smart cleanup</span><span>Fix grammar</span></div>${apps.map(a=>`<div><span title="${esc(a.bundleId)}">${esc(a.name)}</span>${s(a,'smart','Smart cleanup')}${s(a,'fixGrammar','Fix grammar')}</div>`).join('')}</div>`; }
      if(k==='note'&&/^Saved on this Mac and applied/.test(l)) return R.note(`Saved on this Mac and applied to future transcripts. ${DXA.entries().length} of 256 terms.`);
      if(k==='dict') return DXA.entries().map((e,i)=>`<div class="srow pitem"><span class="t"><b>${esc(e.replacement)}</b><span>${e.source?`Often misheard as “${esc(e.source)}”`:'Word'}</span></span><a class="link" data-sk="dict.rm" data-ix="${i}" aria-label="Remove ${esc(e.source||e.replacement)} from personal dictionary">Remove</a></div>`).join('');
      if(k==='add') return `<div class="srow padd"><input class="ptext" type="text" maxlength="64" placeholder="Word or phrase" aria-label="Word or phrase" data-sk="dict.addw"><input class="ptext" type="text" maxlength="200" placeholder="Leave empty if unsure" aria-label="Often misheard as" data-sk="dict.adds"><a class="link acc" data-sk="dict.add">Add</a></div>`;
      if(k==='links'&&/Import/.test(r[1][0][0])) return R.links([['Import…','data-sk="dict.import"'],['Export','data-sk="dict.export"']]);
      if(k==='suggest'){ let list=[]; try{ list=S.sugg?S.sugg.list():[]; }catch(_){ list=[]; } if(!list.length) return '';
        return `<div class="ssub">Suggested from your edits · ${list.length} ${list.length===1?'suggestion':'suggestions'}</div><p class="snote">You corrected these in recent transcripts. Add one to fix it next time.</p>${list.map((x,i)=>`<div class="srow pitem"><span class="t"><b>${esc(x.source)} → ${esc(x.replacement)}</b></span><a class="link acc" data-sk="dict.sugg" data-ix="${i}" data-v="add">Add</a><a class="link" data-sk="dict.sugg" data-ix="${i}" data-v="no">Dismiss</a></div>`).join('')}`; }
      if(k==='tg'&&l==='Pace and filler cues while you speak') return R.tg(r,SR.coach&&SR.coach.enabled,'coach.enabled');
      if(k==='sel'&&COACH[l]){ const [f,opts]=COACH[l], c=SR.coach||{}; const v=f==='pace'?`${c.targetPaceMin}-${c.targetPaceMax}`:c[f]; return R.sel(r,opts,optIdx(opts,v),'coach.'+f); }
      if(k==='tg'&&l==='Show HUD') return R.tg(r,SR.coach?SR.coach.overlayVisible!==false:true,'coach.overlayVisible');
      if(k==='tg'&&l==='Automatically clear old transcripts'){ const pol=histPolicy(); return R.tg(r,pol.enabled,'dict.hist.on'); }
      if(k==='sel'&&l==='Keep for'){ const o=[[7,'7 days'],[30,'30 days'],[90,'90 days']]; return R.sel(r,o,optIdx(o,histPolicy().days),'dict.hist.days'); }
      if(k==='note'&&l==='No recordings saved yet.') return R.note(esc(SR.raw||'No recordings saved yet.'));
      if(k==='links'&&r[1][0][0]==='Show in Finder') return R.links([['Show in Finder','data-sk="dict.raw.show"'],['Clear now','data-sk="dict.raw.clear"']]);
    }};
  const histPolicy=()=>{ try{ const h=hist(); return h?h.retention():{enabled:false,days:30}; }catch(_){ return {enabled:false,days:30}; } };
  function modelRows(m){
    const id=m.model_id||'parakeet_v3', sum=SU.modelSummary(m.state?m:null), info=SM[id]||SM.parakeet_v3, busy=sum.busy;
    const chip=sum.ready?'<span class="chip-ok">Downloaded</span>':busy?`<span class="chip-n">Downloading ${sum.fraction||0}%</span>`:m.state==='failed'?'<span class="chip-warn">Download failed</span>':m.state==='unsupported'?'<span class="chip-warn">Unavailable on this Mac</span>':'<span class="chip-n">Not downloaded</span>';
    const inst=(SR.inventory||[]).filter(x=>x.state==='installed'||x.state==='ready'), speech=inst.filter(x=>x.removable!==false);
    const lib=inst.length?`<div class="ssub">Downloaded models · ${speech.length} ${speech.length===1?'model':'models'} · ${mb(inst.reduce((s,x)=>s+(Number(x.size_bytes)||0),0))}</div>${inst.map(x=>`<div class="srow pitem"><span class="pic">${ico('mic')}</span><span class="t"><b>${esc(x.model)} · ${mb(x.size_bytes)}</b><span>${x.removable===false?'Removed with the last Parakeet model':x.model_id===id?'In use':''}</span></span>${x.removable===false?'':`<a class="link red" data-sk="dict.rmmodel" data-id="${esc(x.model_id)}">Remove model</a>`}</div>`).join('')}<p class="snote">Removing a model only frees its local model files. Saved transcripts stay on this Mac.</p>`
      :SR.invErr?`<p class="snote ps-warn" role="alert">${esc(SR.invErr)} <a class="link acc" data-sk="dict.inv">Retry model list</a></p>`:'';
    const line=SR.modelMsg||(busy?`${sum.text} It keeps going if you leave this page.`:m.state==='failed'?m.message||'':'');
    return `<div class="srow"><span class="t"><b>Speech model</b><span>${esc(info[0])}. ${esc(info[1])}</span></span>${chip}<select aria-label="Speech model" data-sk="dict.model" ${busy||m.state==='unsupported'?'disabled':''}>${SU.MODELS.map(x=>`<option value="${esc(x.id)}" ${x.id===id?'selected':''}>${esc(x.label)}${x.size?' · '+esc(x.size):''}</option>`).join('')}</select></div>
      ${busy?`<div class="srow ps-dl"><div class="prog" role="progressbar" aria-label="Speech model download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${sum.fraction||0}"><i style="width:${sum.fraction||0}%"></i></div><span class="faint">${esc(sum.text)}</span></div>`:''}
      ${!sum.ready&&!busy&&m.state&&m.state!=='unsupported'&&m.state!=='error'?`<div class="srow"><span class="t"><b>${m.state==='failed'?'The download did not finish. Try Download again.':'This model is not on this Mac yet'}</b><span>${esc(info[2])}</span></span><a class="link acc" data-sk="dict.download">Download</a></div>`:''}
      ${line?`<p class="snote${m.state==='failed'||SR.modelErr?' ps-warn':''}" role="status">${esc(line)}</p>`:''}
      <p class="snote">${esc(info[2])}. ${esc(info[3])} Quality varies by language, accent, microphone and background noise.</p>${lib}`;
  }
  async function readInventory(){ const f=native(); if(!f) return; try{ SR.inventory=await f('dictation_model_inventory'); SR.invErr=''; }catch(e){ SR.invErr=errText(e,'Could not load downloaded models. Try again.'); } }
  async function readCoach(){ const s=await call('speech_coach_status'); SR.coach=s&&s.settings?s.settings:null; }
  async function readRaw(){
    const s=await call('raw_audio_status'), on=!!(DXA&&DXA.prefs()&&DXA.prefs().rawAudio), n=s&&Number.isFinite(s.count)?s.count:0;
    const oldest=s&&Number.isFinite(s.oldestExpiresAt)?new Date(s.oldestExpiresAt*1000):null;
    SR.raw=n===0?(on?'No recordings saved yet.':'No recordings saved yet.'):`${n} recording${n===1?'':'s'} · ${((s.bytes||0)/1048576).toFixed(1)} MB · the oldest is deleted ${oldest?oldest.toLocaleString([],{weekday:'short',hour:'numeric',minute:'2-digit'}):'within 24 hours'}`;
  }

  /* ── Dictation actions (1.0.190 toggleDictationHotkey via setup, configureDictationHotkey, selectDictation*, changeModel) ── */
  async function dictAct(key,el){
    const f=native(), S=DXA.stores; if(!f) return;
    if(key==='dict.on'){ const on=el.getAttribute('aria-checked')==='true';
      if(!on&&!pgOk('microphone')){ toast('Needs Microphone access. Allow it in Permissions.'); return; }
      const r=await SU.setDictationShortcut(!on);
      say('dictation',!r?'The speech to text shortcut could not be changed.':r==='pending'?'The shortcut will turn on as soon as the speech model is ready and access is allowed.':'',!r);
      await DXA.refreshHotkey(); readFeatures().then(()=>redraw('dictation')); return; }
    if(key==='dict.custom'){ if(el.getAttribute('aria-disabled')==='true') return; SR.rec='dict.custom'; renderSettings('dictation'); return; }
    if(key==='dict.download'){ startDownload(); return; }
    if(key==='dict.inv'){ await readInventory(); redraw('dictation'); return; }
    if(key==='dict.rmmodel'){ const x=(SR.inventory||[]).find(i=>i.model_id===el.dataset.id); if(!x) return;
      const extra=Number(x.also_removes_bytes)>0?` and its dictionary model (${mb(x.also_removes_bytes)})`:'';
      PG.confirmFn=async()=>{ try{ SR.inventory=await f('dictation_model_delete',{modelId:x.model_id}); await DXA.refreshModel(); toast('Downloaded speech model removed. Transcripts were kept.'); }
        catch(e){ say('dictation',errText(e,'Could not remove this model. Stop recording and turn off the shortcut, then try again.'),true); } redraw('dictation'); };
      sheet(`<h2>Remove downloaded model?</h2><p class="sub">${esc(`Remove ${x.model} (${mb(x.size_bytes)})${extra} from this Mac? Saved transcripts will stay here.`)}</p><div class="acts"><button class="btn" data-act="close">Keep model</button><button class="btn danger" data-pgdo>Remove model</button></div>`); return; }
    if(key==='dict.rm'){ try{ S.dict.remove(Number(el.dataset.ix)); say('dictation','Term removed.'); DXA.syncVocabulary(); }catch(e){ say('dictation',e.message,true); } redraw('dictation'); return; }
    if(key==='dict.add'){ addTerm(); return; }
    if(key==='dict.sugg'){ const i=Number(el.dataset.ix);
      if(el.dataset.v==='no'){ S.sugg.dismiss(i); redraw('dictation'); return; }
      const x=S.sugg.list()[i]; if(!x) return;
      try{ S.dict.add(x.source,x.replacement); S.sugg.remove(i); say('dictation','Term saved on this Mac.'); DXA.syncVocabulary(); }
      catch(e){ if(/already exists/i.test(e.message)) S.sugg.remove(i); say('dictation',e.message,true); }
      redraw('dictation'); return; }
    if(key==='dict.export'){ try{ if(!S.dict.list().length){ say('dictation','Nothing to export yet. Add a word first.',true); return; }
        const u=URL.createObjectURL(new Blob([S.dict.exportJson()],{type:'application/json'})), a=document.createElement('a');
        a.href=u; a.download=`officekit-dictionary-${new Date().toISOString().slice(0,10)}.json`; a.click(); setTimeout(()=>URL.revokeObjectURL(u),0);
        say('dictation','Dictionary exported as a JSON file.'); }catch(e){ say('dictation',e.message,true); } return; }
    if(key==='dict.import'){ const inp=document.createElement('input'); inp.type='file'; inp.accept='.json,.csv,.tsv,.txt,application/json,text/csv,text/plain';
      inp.addEventListener('change',async()=>{ const file=inp.files&&inp.files[0]; if(!file) return;
        try{ if(file.size>1024*1024) throw Error('The file is larger than 1 MB.');
          const r=S.dict.importText(await file.text()), sk=[];
          if(r.duplicates) sk.push(`${r.duplicates} already in your dictionary`); if(r.invalid) sk.push(`${r.invalid} that could not be read`); if(r.overLimit) sk.push(`${r.overLimit} that did not fit under 256`);
          const added=r.added===1?'Imported 1 term.':`Imported ${r.added} terms.`;
          say('dictation',`${r.added||!sk.length?added:'Nothing new to import.'}${sk.length?` Skipped ${sk.join(' and ')}.`:''}`,!(r.added||!(r.invalid||r.overLimit)));
        }catch(e){ say('dictation',e.message,true); }
        DXA.syncVocabulary(); redraw('dictation'); }); inp.click(); return; }
    if(key==='dict.raw.show'){ try{ await f('raw_audio_show'); }catch(_){ SR.raw='The raw audio folder could not be opened.'; redraw('dictation'); } return; }
    if(key==='dict.raw.clear'){ try{ const n=await f('raw_audio_clear'); SR.raw=`Cleared ${n} recording${n===1?'':'s'}`; }catch(_){ SR.raw='The recordings could not be cleared.'; } redraw('dictation'); return; }
    if(key.startsWith('dict.smart.')){ const name=key.slice(11); await smartPref(name,el.getAttribute('aria-checked')!=='true'); return; }
    if(key==='dict.hist.on'){ setRetention(el.getAttribute('aria-checked')!=='true',histPolicy().days); return; }
    if(key==='coach.enabled'){ const on=el.getAttribute('aria-checked')!=='true';
      if(on&&!pgOk('microphone')){ toast('Needs Microphone access. Allow it in Permissions.'); return; }
      try{ await f('speech_coach_set_enabled',{enabled:on}); say('dictation',''); }catch(_){ say('dictation','Speech Coach state could not be changed.',true); }
      await readCoach(); redraw('dictation'); return; }
    if(key==='coach.overlayVisible'){ coachSet('overlayVisible',el.getAttribute('aria-checked')!=='true'); return; }
  }
  async function smartPref(name,value){
    const S=DXA.stores, prev=(DXA.prefs()||{})[name];
    try{ S.smart.set(name,value); say('dictation',''); }catch(e){ say('dictation',e.message,true); redraw('dictation'); return; }
    redraw('dictation');
    const ok=APPLY[name]?await DXA.apply(APPLY[name]):true;
    if(name==='rawAudio') await readRaw();
    if(!ok){ try{ S.smart.set(name,prev); }catch(_){ /* keep the saved value */ } say('dictation','That setting could not be changed, so it stays as it was. Dictation keeps working.',true); }
    redraw('dictation');
  }
  function setRetention(enabled,days){
    try{ const r=hist().configureRetention(enabled,Number(days));
      say('dictation',r.enabled?`Automatic cleanup is on. Transcripts older than ${r.days} days are removed from this Mac.`:'Automatic cleanup is off. Your transcript history is kept until you remove it.'); }
    catch(e){ say('dictation',e.message,true); }
    if(window.OfficeKitAudioHistory) window.OfficeKitAudioHistory.repaint(); redraw('dictation');
  }
  async function coachSet(field,value){
    const f=native();
    try{ const s=await f('speech_coach_status'); let next={...s.settings,[field]:value};
      if(field==='pace'){ const r=String(value).split('-').map(Number); if(r.length!==2||!r.every(Number.isInteger)||r[0]>=r[1]) return; next={...s.settings,targetPaceMin:r[0],targetPaceMax:r[1]}; }
      await f('speech_coach_configure',{settings:next}); say('dictation',''); }
    catch(_){ say('dictation',field==='pace'?'The pace zone could not be saved.':'The practice preference could not be saved.',true); }
    await readCoach(); redraw('dictation');
  }
  function addTerm(){
    const S=DXA.stores, w=$('#v-settings [data-sk="dict.addw"]'), s=$('#v-settings [data-sk="dict.adds"]'); if(!S.dict||!w||!s) return;
    const variants=S.dict.parseVariants(s.value);
    if(variants.length>1){
      try{ const r=S.dict.addVariants(variants,w.value), n=[];
        if(r.duplicates) n.push(`${r.duplicates} already in your dictionary`); if(r.invalid) n.push(`${r.invalid} not saved (terms are up to 64 characters, without control characters)`); if(r.overLimit) n.push(`${r.overLimit} did not fit under 256`);
        say('dictation',`${r.added?`${r.added} variants saved on this Mac.`:'Nothing was saved.'}${n.length?` ${n.join('; ')}.`:''}`,!r.added); }
      catch(e){ say('dictation',e.message,true); }
      DXA.syncVocabulary(); redraw('dictation'); return;
    }
    const source=variants.length===1?variants[0]:s.value;
    const words=source.trim()?[w.value]:w.value.split(',').filter(x=>x.trim());
    let saved=0;
    try{ if(!words.length) throw Error('A word or phrase is required.'); for(const x of words){ S.dict.add(source,x); saved++; }
      say('dictation',saved===1?'Saved on this Mac.':`${saved} words saved on this Mac.`); }
    catch(e){ say('dictation',saved?`${saved} saved. ${e.message}`:e.message,true); }
    DXA.syncVocabulary(); redraw('dictation');
  }
  // 1.0.190 configureDictationHotkey: a failed change puts the previous key back.
  async function setKey(key){
    const f=native(); let prevKey='left_option', prev=null;
    try{
      prev=await f('dictation_hotkey_status'); prevKey=prev.key||'left_option';
      localStorage.setItem('officekit.dictation.hotkey',key);
      if(key==='custom'){ const b=OfficeKitDictationCode.customHotkey(); if(b) await f('dictation_hotkey_configure_custom',b); else await f('dictation_hotkey_configure',{key:'custom'}); }
      else { await f('dictation_hotkey_configure',{key}); localStorage.removeItem('officekit.dictation.custom-hotkey'); }
      say('dictation',`${OfficeKitAudioCode.hotkeyLabel(key,OfficeKitDictationCode.customHotkey())} is your push-to-talk key on this Mac.`);
    }catch(e){
      try{ localStorage.setItem('officekit.dictation.hotkey',prevKey);
        if(prevKey==='custom'&&prev&&prev.custom_binding){ const b={keyCode:prev.custom_binding.keyCode,modifierMask:prev.custom_binding.modifierMask,label:prev.custom_binding.label};
          localStorage.setItem('officekit.dictation.custom-hotkey',JSON.stringify(b)); await f('dictation_hotkey_configure_custom',b); }
        else await f('dictation_hotkey_configure',{key:prevKey}); }catch(_){ /* the status below shows what is in force */ }
      say('dictation',errText(e,'The shortcut could not be changed.'),true);
    }
    await DXA.refreshHotkey(); redraw('dictation');
  }
  // 1.0.190 saveCapturedDictationHotkey: the same key codes, modifier rule and reserved combinations.
  async function captureKey(e){
    const codes=OfficeKitDictationCode.KEYCODES, keyCode=codes[e.code];
    if(!Number.isInteger(keyCode)){ SR.rec=null; say('dictation','That key is not supported. Try a letter, number, navigation key, or F13–F20.'); redraw('dictation'); return; }
    const mask=(e.ctrlKey?1:0)|(e.altKey?2:0)|(e.shiftKey?4:0)|(e.metaKey?8:0);
    if(!mask&&!/^F(?:1[3-9]|20)$/.test(e.code)){ say('dictation','Add a modifier key, or use F13–F20 alone to avoid starting dictation while typing.'); return; }
    if((e.metaKey&&['KeyQ','KeyW','Tab','Space'].includes(e.code))||(e.metaKey&&e.altKey&&e.code==='Escape')||(e.ctrlKey&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.code))){
      say('dictation','That combination is reserved by macOS. Choose another key combination.',true); return; }
    const label=[[e.ctrlKey,'Control'],[e.altKey,'Option'],[e.shiftKey,'Shift'],[e.metaKey,'Command']].filter(x=>x[0]).map(x=>x[1]).concat(e.code.startsWith('Key')?e.code.slice(3):e.code.startsWith('Digit')?e.code.slice(5):e.code).join(' + ');
    SR.rec=null;
    try{ const b={keyCode,modifierMask:mask,label}; await native()('dictation_hotkey_configure_custom',b);
      localStorage.setItem('officekit.dictation.hotkey','custom'); localStorage.setItem('officekit.dictation.custom-hotkey',JSON.stringify(b));
      say('dictation',`${label} is your push-to-talk shortcut on this Mac.`); }
    catch(err){ say('dictation',errText(err,'The custom shortcut could not be saved.'),true); }
    await DXA.refreshHotkey(); redraw('dictation');
  }
  // 1.0.190 general settings changeModel/startDownload: the shortcut goes off while the model changes and back on after.
  async function setModel(id){
    const f=native(), wasOn=!!D().hotkey&&D().hotkey.state!=='disabled'; SR.modelMsg=''; SR.modelErr=false;
    try{ if(wasOn){ await SU.setDictationShortcut(false); SR.resume=true; }
      await f('dictation_model_select',{modelId:id}); await SU.saveSettings({modelId:id});
      // 1.0.190 selectDictationModel: a new model starts transcribing in its spoken language.
      D().mode='transcribe'; D().lang='auto';
      try{ localStorage.setItem('officekit.dictation.mode','transcribe'); localStorage.setItem('officekit.dictation.language','auto'); localStorage.setItem('officekit.dictation.model',id); }catch(_){ /* the native side has it */ }
      await f('dictation_set_translation_mode',{enabled:false}); await f('dictation_set_spoken_language',{language:'auto'}); }
    catch(e){ if(wasOn) await SU.setDictationShortcut(true); SR.resume=false; SR.modelErr=true; SR.modelMsg=errText(e,'The model could not be changed right now.'); await DXA.refreshModel(); redraw('dictation'); return; }
    const m=await DXA.refreshModel(), label=(SU.MODELS.find(x=>x.id===id)||{}).label||'The speech model';
    if(m&&SU.modelSummary(m).ready){ SR.modelMsg=`Switched to ${label}.`; if(SR.resume) await SU.setDictationShortcut(true); SR.resume=false; await DXA.refreshHotkey(); redraw('dictation'); return; }
    startDownload();
  }
  function startDownload(){
    const f=native(); SR.modelErr=false; SR.modelMsg='Starting the download…';
    D().model={...(D().model||{}),state:'preparing',message:'Starting the download…',progress:null}; redraw('dictation');
    f('dictation_prepare_model').catch(e=>{ D().model={...(D().model||{}),state:'failed',message:errText(e,'The download failed. Try again.')}; SR.modelErr=true; SR.modelMsg=D().model.message; redraw('dictation'); });
    clearTimeout(SR.dl);
    const watch=()=>{ SR.dl=setTimeout(async()=>{ const m=await DXA.refreshModel(), s=SU.modelSummary(m);
      if(s.busy){ SR.modelMsg=''; redraw('dictation'); watch(); return; }
      const label=(SU.MODELS.find(x=>x.id===(m&&m.model_id))||{}).label||'The speech model';
      if(s.ready) SR.modelMsg=`${label} is ready.`; else { SR.modelErr=true; SR.modelMsg=(m&&m.message)||'The download did not finish. Try Download again.'; }
      if(SR.resume) await SU.setDictationShortcut(true); SR.resume=false; await readInventory(); await DXA.refreshHotkey(); redraw('dictation'); },1000); };
    watch();
  }
  async function dictChange(key,x){
    const f=native();
    if(key==='dict.key'){ await setKey(x.value); return; }
    if(key==='dict.lang'){ try{ const sel=await f('dictation_set_spoken_language',{language:x.value}); D().lang=sel||'auto'; localStorage.setItem('officekit.dictation.language',D().lang); say('dictation',''); }
      catch(e){ say('dictation',errText(e,'The spoken language could not be changed.'),true); } redraw('dictation'); return; }
    if(key==='dict.out'){ const mode=x.value==='en'?'translate_english':'transcribe';
      try{ await f('dictation_set_translation_mode',{enabled:mode==='translate_english'}); D().mode=mode; try{ localStorage.setItem('officekit.dictation.mode',mode); }catch(_){ /* in force natively */ } say('dictation',''); }
      catch(e){ say('dictation',errText(e,'The transcript output could not be changed.'),true); } redraw('dictation'); return; }
    if(key==='dict.model'){ x.blur(); await setModel(x.value); return; }
    if(key==='dict.smart.keepMicReadySeconds'){ await smartPref('keepMicReadySeconds',Number(x.value)); return; }
    if(key==='dict.app'){ try{ DXA.stores.modes.setChoice(x.dataset.app,x.dataset.f,x.value); say('dictation',''); }catch(e){ say('dictation',e.message,true); redraw('dictation'); } return; }
    if(key==='dict.hist.days'){ setRetention(histPolicy().enabled,x.value); return; }
    if(key.startsWith('coach.')){ coachSet(key.slice(6),x.value); return; }
  }

  /* ══ Drawing: values before, tags and the status line after ══ */
  function paintStatus(sec){
    const pane=$('#v-settings .settings > div:last-child'); if(!pane) return;
    let p=pane.querySelector('.sk-status'); const msg=SR.msg[sec]||'';
    if(!p){ p=document.createElement('p'); p.className='snote ps-status sk-status'; p.setAttribute('role','status'); p.setAttribute('aria-live','polite'); pane.append(p); }
    p.classList.toggle('err',!!SR.err[sec]); p.textContent=msg;
  }
  const rs_f=renderSettings;
  renderSettings=function(sec){
    sec=SET[sec]?sec:'general'; CUR=sec;
    try{ localStorage.setItem(LAST_KEY,sec); }catch(_){ /* only a convenience */ }
    if(sec==='dictation'&&DXA) PS.dictDown=!!DXA.state.down;
    const r=rs_f.apply(this,[sec]);
    paintStatus(sec);
    if(!SR.loaded[sec]&&unlocked()&&PANE[sec]&&PANE[sec].load){ SR.loaded[sec]=true; Promise.resolve(PANE[sec].load()).catch(()=>{}).then(()=>redraw(sec)); }
    return r;
  };
  // 1.0.190 opened Settings on the last category used.
  try{ const last=localStorage.getItem(LAST_KEY); if(last&&SET[last]) st.sset=last; }catch(_){ /* General */ }
  // "Read from macOS each time you open Settings": leaving Settings forgets what was read.
  const show_f=show; show=function(v){ if(v!=='settings'&&st.view==='settings') SR.loaded={}; return show_f.apply(this,arguments); };
  window.addEventListener('focus',()=>{ readPerms().then(()=>{ if(st.view==='settings'&&!SR.rec){ SR.loaded[st.sset]=false; renderSettings(st.sset); } }); });

  /* ══ One handler for the tagged controls ══ */
  window.addEventListener('click',e=>{
    const el=e.target.closest&&e.target.closest('#v-settings [data-sk]'); if(!el||el.matches('select,input')) return;
    if(!can(st.sset)) return; // polish.js asks to activate
    e.preventDefault(); const key=el.dataset.sk;
    if(key.startsWith('dict.')||key.startsWith('coach.')) dictAct(key,el);
  },true);
  document.addEventListener('change',e=>{
    const x=e.target; if(!x.closest||!x.closest('#v-settings')||!x.dataset||!x.dataset.sk) return;
    if(!can(st.sset)) return;
    const key=x.dataset.sk;
    if(key.startsWith('dict.')||key.startsWith('coach.')) dictChange(key,x);
  });
  document.addEventListener('keydown',e=>{
    if(!SR.rec) return; e.preventDefault(); e.stopImmediatePropagation();
    if(e.key==='Escape'){ SR.rec=null; say(st.sset,'Shortcut capture cancelled.'); redraw(); return; }
    if(e.repeat||['Alt','Control','Meta','Shift','Fn'].includes(e.key)) return;
    if(SR.rec==='dict.custom') captureKey(e);
  },true);
  // A retry of the dictation events (1.0.190 retryNativeDictationEvents).
  window.addEventListener('click',e=>{ if(e.target.closest&&e.target.closest('#v-settings [data-ps-retry]')&&DXA) DXA.start(); },true);

  // Activating reads what a locked Mac could not.
  const setLic_s=setLic; setLic=function(){ const was=unlocked(), r=setLic_s.apply(this,arguments); if(!was&&unlocked()){ SR.loaded={}; readPerms().then(()=>pgRefresh()); readFeatures(); } return r; };
  // At start: permissions for the badge and banners, and the feature dots.
  (function boot(){ if(st.lic==='checking') return setTimeout(boot,250); readPerms().then(()=>{ if(st.view==='settings') renderSettings(st.sset); }); readFeatures(); })();
}
