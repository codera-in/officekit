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
  const SR={loaded:{},loading:{},msg:{},err:{},feat:{},rec:null};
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
    PG.steps=SU.accessSteps();
    for(const id of ['microphone','accessibility','screen','calendar']){ const s=a[id];
      // Accessibility and Screen Recording only say allowed or not; 1.0.190 offered Allow (the prompt, then System Settings).
      PG.perm[id]=s==='granted'?'granted':s==='unknown'?'unknown':(id==='microphone'||id==='calendar')&&s==='denied'?'denied':'not-asked'; }
  }
  // Allow: 1.0.190 requestAccess (the macOS prompt while it still asks, else System Settings), then read again.
  window.OfficeKitReadPerms=readPerms; // setup (ui/wire/setup.js) re-reads access while it is open
  // Every permission command is Paid (license_gate.rs): a Mac that isn't activated asks to activate and sends nothing.
  pgAsk=async function(id){ if(!unlocked()){ activate(); return; } PG.asked[id]=true; try{ await SU.requestAccess(id); }catch(_){ /* the row is read again below */ } await readPerms(); if(DXA) await DXA.restoreIfWaiting(); pgRefresh(); };
  function syncModel(){
    const m=DXA&&DXA.state.model; if(!m||!m.model_id) return;
    const sum=SU.modelSummary(m);
    PG.model.choice=m.model_id; PG.model.name=typeof m.model==='string'?m.model:''; PG.model.state=sum.ready?'ready':sum.busy?'downloading':m.state==='failed'?'failed':'none';
    PG.model.pct=sum.fraction||0; PG.model.err=m.state==='failed'?m.message||'':'';
    PG.model.have=(SR.inventory||[]).filter(x=>x.removable!==false&&(x.state==='installed'||x.state==='ready')).map(x=>x.model_id);
    // While setup is open its Speech to text switch is the person's choice, applied when they leave that step.
    const h=DXA.state.hotkey; if(!$('#setup').classList.contains('on')) PG.setupOn.dictation=!!h&&h.state!=='disabled'||wished();
  }
  const wished=()=>{ try{ return localStorage.getItem('officekit.dictation.hotkey-enabled')==='true'; }catch(_){ return false; } };
  if(DXA) DXA.on(()=>{ syncModel(); if(st.view==='settings'&&st.sset==='dictation'&&!SR.rec) renderSettings('dictation'); });
  // On/off dots (1.0.190 refreshFeatures: quick_controls_status and the capture bar).
  async function readFeatures(){
    if(!unlocked()) return;
    const [q,cb,gd]=await Promise.all([call('quick_controls_status'),call('capture_bar_settings'),call('global_desktop_status')]);
    const f={}; if(q&&typeof q==='object') for(const k of ['clipboardHistory','speechToText','windowManager','ergonomics']) if(typeof q[k]==='boolean') f[k]=q[k];
    if(gd&&gd.settings&&typeof gd.settings.launcherEnabled==='boolean') f.launcher=gd.settings.launcherEnabled;
    if(gd&&gd.settings){ SR.desk=gd; syncEdge(); } // the OfficeKit window's own keys and dragging need it from the start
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
  const SMART={'Smart cleanup':'smartCleanup','Fix grammar':'fixGrammar','Use the app you are typing in':'appContext','Use text around the cursor':'fieldText','Faster results':'fasterResults','Ready sound':'readySound','Ask to stop when a call ends':'askWhenCallEnds','Keep raw audio for 24 hours':'rawAudio'};
  const APPLY={appContext:'context',fieldText:'context',fasterResults:'speed',readySound:'mic',keepMicReadySeconds:'mic',rawAudio:'raw'};
  const KEY_OPTS=Object.entries({fn:'Fn',left_option:'Left Option',right_option:'Right Option',left_control:'Left Control',right_control:'Right Control',left_command:'Left Command',right_command:'Right Command',left_shift:'Left Shift',right_shift:'Right Shift',custom:'Custom key combination…'});
  const LANGS=[['auto','Auto-detect'],['ta','Tamil'],['en','English'],['hi','Hindi'],['te','Telugu'],['ml','Malayalam'],['kn','Kannada'],['bn','Bengali'],['mr','Marathi'],['gu','Gujarati'],['ur','Urdu'],['si','Sinhala'],['ar','Arabic'],['zh','Chinese'],['ja','Japanese'],['ko','Korean'],['fr','French'],['de','German'],['es','Spanish'],['pt','Portuguese'],['ru','Russian'],['id','Indonesian'],['ms','Malay'],['th','Thai']];
  // Names for the languages SenseVoice and Nemotron take that Whisper's list above does not have, or names differently.
  const LANG_MORE={zh:'Mandarin',yue:'Cantonese',it:'Italian',nl:'Dutch',tr:'Turkish',vi:'Vietnamese',uk:'Ukrainian',pl:'Polish',sv:'Swedish',cs:'Czech',nb:'Norwegian Bokmål',da:'Danish',bg:'Bulgarian',fi:'Finnish',hr:'Croatian',sk:'Slovak',hu:'Hungarian',ro:'Romanian',et:'Estonian'};
  const langName=c=>LANG_MORE[c]||(LANGS.find(o=>o[0]===c)||[c,c])[1];
  const MIC_READY=[[0,'Close at once'],[1,'1 second'],[2,'2 seconds'],[5,'5 seconds'],[30,'30 seconds']];
  const COACH={'Practice context':['context',[['casual','Casual conversation'],['practice','Solo practice'],['presentation','Presentation'],['interview','Interview'],['dictation','Dictation']]],
    'Next-session focus':['focus',[['pace','Speaking pace'],['fillers','Filler words'],['pauses','Pauses between points'],['grammar','Grammar suggestions'],['vocabulary','Vocabulary suggestions']]],
    'Pace zone · WPM':['pace',[['90-130','90–130'],['100-150','100–150'],['110-160','110–160'],['120-170','120–170'],['130-180','130–180'],['140-190','140–190'],['150-200','150–200']]],
    'HUD position':['placement',[['top_center','Top center'],['top_left','Top left'],['top_right','Top right'],['bottom_center','Bottom center'],['bottom_left','Bottom left'],['bottom_right','Bottom right']]]};
  const SUMMARY=[['apple','Apple Intelligence'],['basic','Basic']];
  const mb=b=>{ const v=Number(b); return !Number.isFinite(v)||v<=0?'0 MB':v>=1e9?`${(v/1e9).toFixed(2)} GB`:`${Math.round(v/1e6)} MB`; };
  const hist=()=>window.OfficeKitAudioHistory&&window.OfficeKitAudioHistory.store();
  const hotkeyLabel=h=>h?OfficeKitAudioCode.hotkeyLabel(h.key,h.custom_binding):'Left Option';
  PANE.dictation={
    load:async()=>{ if(!DXA) return; await Promise.all([readPerms(),DXA.refreshModel(),DXA.refreshHotkey(),readInventory(),readCoach(),readRaw(),readApple()]); syncModel(); },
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
      if(k==='sel'&&l==='Spoken language') return langRow(r,model);
      if(k==='dictout'){ const tr=!!det.translateEnglish;
        return `<div class="srow"><span class="t"><b>Transcript output</b><span>${tr?'Whisper translates supported speech into English locally. The source transcript is preserved.':'English translation requires Whisper Medium or Large v3. Transcription stays in the spoken language.'}</span></span><select aria-label="Transcript output" data-sk="dict.out"><option value="source" ${D().mode!=='translate_english'?'selected':''}>Transcribe only · keep spoken language</option><option value="en" ${tr?'':'disabled'} ${D().mode==='translate_english'?'selected':''}>${tr?'English · translate transcript':'English · requires Whisper Medium or Large v3'}</option></select></div>`; }
      if(k==='model') return modelRows(m);
      if(k==='tg'&&SMART[l]) return R.tg(r,p[SMART[l]],'dict.smart.'+SMART[l]);
      if(k==='sel'&&l==='Keep mic ready') return R.sel(r,MIC_READY,optIdx(MIC_READY,p.keepMicReadySeconds),'dict.smart.keepMicReadySeconds');
      if(k==='sel'&&l==='Meeting summary') return R.sel([k,l,r[2]+(SR.apple===false?' It is not available on this Mac right now, so Basic is used.':'')],SUMMARY,p.appleSummary===false?1:0,'dict.smart.appleSummary');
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
  // The spoken language is per model: Whisper's list, SenseVoice's five, Nemotron's 28 (OfficeKitDictation.spokenFor).
  // A model that takes none shows the row switched off, as before.
  function langRow(r,model){
    if(model==='tinyasr') return tinyLangRow(r);
    const codes=DXA.spokenFor(model), own=codes.length>1, opts=!own||String(model).startsWith('whisper_')?LANGS:codes.map(c=>[c,langName(c)]);
    return R.sel(r,opts,own?optIdx(opts,D().lang):0,'dict.lang',!own);
  }
  /* TinyASR listens for exactly one language, so there is no Auto-detect. The languages whose pack is on this Mac come
     first; the others say what choosing them downloads (approved mock tinyasr-model, owner 2026-12-30). */
  const tinyHave=()=>{ const m=D().model||{}, on=new Set((SR.inventory||[]).filter(x=>x.state==='installed'||x.state==='ready').map(x=>x.model_id)), now=DXA.tinyPack(D().lang);
    if(now&&m.model_id==='tinyasr'&&['installed','ready','preparing'].includes(m.state)) on.add(now.id); return on; };
  function tinyLangRow(r){
    const lang=D().lang, on=tinyHave(), all=DXA.TINY.flatMap(p=>p.languages.map(([code,name])=>({code,name,mb:p.mb,have:on.has(p.id)}))).sort((a,b)=>a.name.localeCompare(b.name,'en'));
    const opts=list=>list.map(l=>`<option value="${esc(l.code)}" ${l.code===lang?'selected':''}>${esc(l.name)}${l.have?'':` · ${l.mb} MB`}</option>`).join(''), have=all.filter(l=>l.have);
    return `<div class="srow"><span class="t"><b>${esc(r[1])}</b><span>${DXA.tinyPack(lang)?'TinyASR listens for this one language only.':'Choose the language you speak. TinyASR listens for one at a time.'}</span></span><select aria-label="${esc(r[1])}" data-sk="dict.lang" ${(D().model||{}).state==='preparing'?'disabled':''}>${DXA.tinyPack(lang)?'':'<option value="auto" selected disabled>Choose a language</option>'}${have.length?`<optgroup label="Downloaded">${opts(have)}</optgroup><optgroup label="Not downloaded">${opts(all.filter(l=>!l.have))}</optgroup>`:opts(all)}</select></div>`;
  }
  // "39 MB model download for Tamil, Telugu, Kannada and Malayalam"; '' until a language is chosen.
  function tinySize(){ const p=DXA.tinyPack(D().lang); if(!p) return '';
    const names=[...new Set(p.languages.map(l=>l[1].replace(/ \(.*/,'')))]; return `${p.mb} MB model download for ${names.length<2?names[0]:`${names.slice(0,-1).join(', ')} and ${names.at(-1)}`}`; }
  const histPolicy=()=>{ try{ const h=hist(); return h?h.retention():{enabled:false,days:30}; }catch(_){ return {enabled:false,days:30}; } };
  function modelRows(m){
    const id=m.model_id||'parakeet_v3', sum=SU.modelSummary(m.state?m:null), busy=sum.busy, tiny=id==='tinyasr', pack=tiny?DXA.tinyPack(D().lang):null, noLang=tiny&&!pack, inUse=tiny?pack&&pack.id:id;
    const info=tiny?[SM.tinyasr[0],SM.tinyasr[1],tinySize(),SM.tinyasr[3]]:SM[id]||SM.parakeet_v3;
    const chip=sum.ready?'<span class="chip-ok">Downloaded</span>':busy?`<span class="chip-n">Downloading ${sum.fraction||0}%</span>`:m.state==='failed'?'<span class="chip-warn">Download failed</span>':m.state==='unsupported'?'<span class="chip-warn">Unavailable on this Mac</span>':'<span class="chip-n">Not downloaded</span>';
    const inst=(SR.inventory||[]).filter(x=>x.state==='installed'||x.state==='ready'), speech=inst.filter(x=>x.removable!==false);
    const lib=inst.length?`<div class="ssub">Downloaded models · ${speech.length} ${speech.length===1?'model':'models'} · ${mb(inst.reduce((s,x)=>s+(Number(x.size_bytes)||0),0))}</div>${inst.map(x=>`<div class="srow pitem"><span class="pic">${ico('mic')}</span><span class="t"><b>${esc(x.model)} · ${mb(x.size_bytes)}</b><span>${x.removable===false?'Removed with the last Parakeet model':x.model_id===inUse?'In use':''}</span></span>${x.removable===false?'':`<a class="link red" data-sk="dict.rmmodel" data-id="${esc(x.model_id)}">Remove model</a>`}</div>`).join('')}<p class="snote">Removing a model only frees its local model files. Saved transcripts stay on this Mac.</p>`
      :SR.invErr?`<p class="snote ps-warn" role="alert">${esc(SR.invErr)} <a class="link acc" data-sk="dict.inv">Retry model list</a></p>`:'';
    const wait=PG_WAIT[id]||'', line=SR.modelMsg||(busy?`${sum.text} It keeps going if you leave this page.${wait?' '+wait:''}`:m.state==='failed'?m.message||'':'');
    return `<div class="srow"><span class="t"><b>Speech model</b><span>${esc(info[0])}.${info[1]?' '+esc(info[1]):''}</span></span>${chip}<select aria-label="Speech model" data-sk="dict.model" ${busy||m.state==='unsupported'?'disabled':''}>${SU.MODELS.map(x=>`<option value="${esc(x.id)}" ${x.id===id?'selected':''}>${esc(x.label)}${x.size?' · '+esc(x.size):''}</option>`).join('')}${SU.MODELS.some(x=>x.id===id)?'':`<option value="${esc(id)}" selected>${esc(m.model||id)}</option>`}</select></div>
      ${busy?`<div class="srow ps-dl"><div class="prog" role="progressbar" aria-label="Speech model download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${sum.fraction||0}"><i style="width:${sum.fraction||0}%"></i></div><span class="faint">${esc(sum.text)}</span></div>`:''}
      ${noLang?`<div class="srow"><span class="t"><b>Choose your spoken language above</b><span>Only that language’s pack is downloaded, 30 to 40 MB.</span></span></div>`:!sum.ready&&!busy&&m.state&&m.state!=='unsupported'&&m.state!=='error'?`<div class="srow"><span class="t"><b>${m.state==='failed'?'The download did not finish. Try Download again.':'This model is not on this Mac yet'}</b><span>${esc(info[2])}</span></span><a class="link acc" data-sk="dict.download">Download</a></div>`:''}
      ${line?`<p class="snote${m.state==='failed'||SR.modelErr?' ps-warn':''}" role="status">${esc(line)}</p>`:''}
      <p class="snote">${info[2]&&(sum.ready||busy||!m.state||m.state==='unsupported'||m.state==='error')?esc(info[2])+'. ':''}${wait&&!(busy&&!SR.modelMsg)?esc(wait)+' ':''}${esc(info[3])} Quality varies by language, accent, microphone and background noise.</p>${lib}`;
  }
  async function readApple(){ const f=native(); if(!f) return; try{ SR.apple=!!await f('dictation_polish_available'); }catch(_){ SR.apple=undefined; } }
  async function readInventory(){ const f=native(); if(!f) return; try{ SR.inventory=await f('dictation_model_inventory'); SR.invErr=''; }catch(e){ SR.invErr=errText(e,'Could not load downloaded models. Try again.'); } }
  async function readCoach(){ const s=await call('speech_coach_status'); SR.coach=s&&s.settings?s.settings:null; }
  async function readRaw(){
    const s=await call('raw_audio_status'), on=!!(DXA&&DXA.prefs()&&DXA.prefs().rawAudio), n=s&&Number.isFinite(s.count)?s.count:0;
    const oldest=s&&Number.isFinite(s.oldestExpiresAt)?new Date(s.oldestExpiresAt*1000):null;
    SR.raw=n===0?(on?'No recordings saved yet.':'No recordings saved yet.'):`${n} recording${n===1?'':'s'} · ${((s.bytes||0)/1e6).toFixed(1)} MB · the oldest is deleted ${oldest?oldest.toLocaleString([],{weekday:'short',hour:'numeric',minute:'2-digit'}):'within 24 hours'}`;
  }
  // A finished dictation may have saved a recording (1.0.190 handleNativeDictationTranscript read the line again).
  let rawSeen=0; if(DXA) DXA.on(()=>{ const n=D().finished||0; if(n===rawSeen) return; rawSeen=n; readRaw().then(()=>{ if(st.view==='settings'&&st.sset==='dictation'&&!SR.rec) renderSettings('dictation'); }); });

  /* ── Dictation actions (1.0.190 toggleDictationHotkey via setup, configureDictationHotkey, selectDictation*, changeModel) ── */
  async function dictAct(key,el){
    const f=native(), S=DXA.stores; if(!f) return;
    if(key==='dict.on'){ const on=el.getAttribute('aria-checked')==='true';
      if(!on&&!pgOk('microphone')){ toast('Needs Microphone access. Allow it in Permissions.'); return; }
      if(on) SR.resume=false; // Off, chosen while a model downloads, is not undone when the download ends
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
      // A new model starts transcribing in its spoken language. The language stays when the new model takes it (1.0.190's
      // Settings kept it); one it does not take goes back to Auto-detect here and is never sent. The shell drops both on a switch.
      const lang=DXA.spokenFor(id).includes(D().lang)?D().lang:'auto';
      D().mode='transcribe'; D().lang=lang;
      try{ localStorage.setItem('officekit.dictation.mode','transcribe'); localStorage.setItem('officekit.dictation.language',lang); localStorage.setItem('officekit.dictation.model',id); }catch(_){ /* the native side has it */ }
      await f('dictation_set_translation_mode',{enabled:false});
      try{ D().lang=(await f('dictation_set_spoken_language',{language:lang}))||'auto'; }catch(_){ D().lang='auto'; } }
    catch(e){ if(wasOn) await SU.setDictationShortcut(true); SR.resume=false; SR.modelErr=true; SR.modelMsg=errText(e,'The model could not be changed right now.'); await DXA.refreshModel(); redraw('dictation'); return; }
    const m=await DXA.refreshModel(), label=(SU.MODELS.find(x=>x.id===id)||{}).label||'The speech model';
    if(m&&SU.modelSummary(m).ready){ SR.modelMsg=`Switched to ${label}.`; if(SR.resume) await SU.setDictationShortcut(true); SR.resume=false; await DXA.refreshHotkey(); redraw('dictation'); return; }
    // Nothing to download until a language is chosen. The shortcut stays wanted, also if the app quits before that: it comes
    // back by itself when the pack is here (OfficeKitDictation.restoreIfWaiting).
    if(id==='tinyasr'&&!DXA.tinyPack(D().lang)){ if(SR.resume) await SU.setDictationShortcut(true); SR.resume=false; await DXA.refreshHotkey(); redraw('dictation'); return; }
    startDownload();
  }
  // Another TinyASR language. In the same pack it only changes what the model listens for; in another pack it is another
  // model file, so the shortcut goes off while it changes, as for a model change, and the pack is downloaded if needed.
  async function setTinyLang(lang){
    const f=native(), before=DXA.tinyPack(D().lang), pack=DXA.tinyPack(lang), other=before!==pack, wasOn=other&&!!D().hotkey&&D().hotkey.state!=='disabled'; SR.modelMsg=''; SR.modelErr=false;
    try{ if(wasOn){ await SU.setDictationShortcut(false); SR.resume=true; }
      D().lang=(await f('dictation_set_spoken_language',{language:lang}))||'auto';
      try{ localStorage.setItem('officekit.dictation.language',D().lang); }catch(_){ /* the native side has it */ } say('dictation',''); }
    catch(e){ if(wasOn){ await SU.setDictationShortcut(true); SR.resume=false; } say('dictation',errText(e,'The spoken language could not be changed.'),true); await DXA.refreshHotkey(); redraw('dictation'); return; }
    if(!other&&SU.modelSummary(D().model||{}).ready){ redraw('dictation'); return; }
    const m=await DXA.refreshModel();
    if(!m||!SU.modelSummary(m).ready){ startDownload(); return; }
    if(SR.resume) await SU.setDictationShortcut(true); SR.resume=false; await DXA.refreshHotkey(); redraw('dictation');
  }
  function startDownload(){
    const f=native(); SR.modelErr=false; SR.modelMsg='Starting the download…'; if(SR.resume) SU.keepDictationShortcutWish();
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
    if(key==='dict.lang'&&(D().model||{}).model_id==='tinyasr'){ x.blur(); await setTinyLang(x.value); return; }
    if(key==='dict.lang'){ try{ const sel=await f('dictation_set_spoken_language',{language:x.value}); D().lang=sel||'auto'; localStorage.setItem('officekit.dictation.language',D().lang); say('dictation',''); }
      catch(e){ say('dictation',errText(e,'The spoken language could not be changed.'),true); } redraw('dictation'); return; }
    if(key==='dict.out'){ const mode=x.value==='en'?'translate_english':'transcribe';
      try{ await f('dictation_set_translation_mode',{enabled:mode==='translate_english'}); D().mode=mode; try{ localStorage.setItem('officekit.dictation.mode',mode); }catch(_){ /* in force natively */ } say('dictation',''); }
      catch(e){ say('dictation',errText(e,'The transcript output could not be changed.'),true); } redraw('dictation'); return; }
    if(key==='dict.model'){ x.blur(); await setModel(x.value); return; }
    if(key==='dict.smart.keepMicReadySeconds'){ await smartPref('keepMicReadySeconds',Number(x.value)); return; }
    if(key==='dict.smart.appleSummary'){ await smartPref('appleSummary',x.value==='apple'); return; }
    if(key==='dict.app'){ try{ DXA.stores.modes.setChoice(x.dataset.app,x.dataset.f,x.value); say('dictation',''); }catch(e){ say('dictation',e.message,true); redraw('dictation'); } return; }
    if(key==='dict.hist.days'){ setRetention(histPolicy().enabled,x.value); return; }
    if(key.startsWith('coach.')){ coachSet(key.slice(6),x.value); return; }
  }

  /* ── Shared: the global desktop (global_desktop_*), the clipboard store (/api/clipboard/global-settings) and the capture
     bar (capture_bar_settings*), as 1.0.190's officekit-global-desktop.js and officekit-capture-bar.js read and saved them ── */
  const CBA=OfficeKitClipboard;
  async function readDesk(){ const f=native(); if(!f) return; try{ SR.desk=await f('global_desktop_status'); }catch(_){ SR.desk=null; } }
  async function readPy(){ const r=await CBA.call('GET','/api/clipboard/global-settings'); SR.py=r.ok&&r.data&&r.data.settings?r.data.settings:null; if(!r.ok) SR.pyErr='Global clipboard settings could not be loaded.'; else SR.pyErr=''; }
  async function readCb(){ SR.cb=await call('capture_bar_settings'); }
  async function readQuick(){ SR.quick=await call('quick_controls_status'); }
  async function saveDesk(sec,change){
    const f=native(); if(!f||!SR.desk) return false; let ok=false;
    try{ SR.desk=await f('global_desktop_configure',{settings:{...SR.desk.settings,...change}}); ok=true;
      say(sec,(SR.desk.registrationFailures||[]).length?'macOS refused a shortcut. Pick a different combination.':''); }
    catch(e){ say(sec,errText(e,'That setting could not be saved.'),true); }
    readFeatures().then(()=>redraw(sec)); redraw(sec); return ok;
  }
  async function savePy(sec,change){
    const r=await CBA.call('POST','/api/clipboard/global-settings',change);
    if(r.ok&&r.data&&r.data.settings){ SR.py=r.data.settings; say(sec,''); call('global_desktop_refresh'); }
    else say(sec,r.detail||'The local clipboard store rejected that setting.',true);
    redraw(sec); return r.ok;
  }
  // 1.0.190 capture bar change(): the new value shows at once and the saved settings come back; a refusal puts it back.
  async function saveCb(sec,update){
    const f=native(); if(!f||!SR.cb) return; const prev=SR.cb;
    SR.cb={...prev,...update,sources:{...prev.sources,...(update.sources||{})},privacy:{...(prev.privacy||{}),...(update.privacy||{})}}; redraw(sec);
    try{ const saved=await f('capture_bar_settings_save',{update}); if(saved) SR.cb=saved; say(sec,''); }
    catch(e){ SR.cb=prev; say(sec,errText(e,'That change could not be saved. Nothing was changed.'),true); }
    readFeatures().then(()=>redraw(sec)); redraw(sec);
  }
  const ds=()=>SR.desk&&SR.desk.settings||null;
  const keyParts=sc=>sc?GD.shortcutParts(sc):null;
  // An app is shown by its name; its bundle id only when this Mac does not know it.
  const SKIP_NAMES={'com.1password.1password':'1Password','com.agilebits.onepassword7':'1Password 7','com.bitwarden.desktop':'Bitwarden','com.apple.keychainaccess':'Keychain Access','com.apple.Passwords':'Passwords','org.keepassxc.keepassxc':'KeePassXC'};
  const appName=id=>((SR.apps||[]).find(a=>a[0]===id)||[])[1]||SKIP_NAMES[id]||id;
  const skipSummary=ids=>ids.length?`${ids.length} app${ids.length===1?'':'s'}: ${ids.slice(0,3).map(id=>esc(appName(id))).join(', ')}${ids.length>3?'…':''}`:'No apps skipped';
  const chips=(key,ids,addLabel)=>`<span class="pchips">${ids.map(n=>`<span class="pchip${appName(n)===n?' mono':''}" title="${esc(n)}">${esc(appName(n))}<a class="px" data-sk="${key}.rm" data-v="${esc(n)}" aria-label="Remove ${esc(appName(n))}">×</a></span>`).join('')}<span class="pnone"${ids.length?' hidden':''}>None</span>${SR.adding===key?`<input class="ptext mono" type="text" maxlength="200" placeholder="com.example.app" aria-label="App bundle id" data-sk="${key}.new"><a class="link acc" data-sk="${key}.add">Add</a>`:`<a class="link acc" data-sk="${key}.open">${esc(addLabel)}</a>`}</span>`;
  // The installed apps to tick (1.0.190's list: the skipped ones first, then by name, with a search by name or bundle
  // id). The chips and the bundle-id field below it are the same list, so the two stay in step. Nothing is drawn until
  // the apps are read; when they cannot be listed the bundle-id way is pointed to.
  const skipHit=(a,q)=>!q||a[1].toLowerCase().includes(q)||a[0].toLowerCase().includes(q);
  const skipApps=ids=>{ const apps=SR.apps; if(!apps) return '';
    if(!apps.length) return `<p class="snote" data-skn>Installed apps could not be listed. Use “Add an app…” below.</p>`;
    const on=new Set(ids.map(x=>x.toLowerCase())), has=a=>on.has(a[0].toLowerCase()), q=(SR.skipQ||'').trim().toLowerCase(), rows=[...apps].sort((a,b)=>(has(b)-has(a))||a[1].localeCompare(b[1]));
    return `<div class="srow padd"><input class="ptext" type="search" maxlength="64" placeholder="Search installed apps" aria-label="Search installed apps" data-skq value="${esc(SR.skipQ||'')}" autocomplete="off" spellcheck="false"></div>
      <div class="ps-apps" role="group" aria-label="Installed apps">${rows.map(a=>`<div class="checkrow" role="checkbox" tabindex="0" data-sk="py.skip.app" data-v="${esc(a[0])}" aria-checked="${has(a)}" aria-label="Skip ${esc(a[1])}"${skipHit(a,q)?'':' hidden'}><span class="ck">${ico('check')}</span><span class="t"><b style="font-weight:500">${esc(a[1])}</b><span class="mono">${esc(a[0])}</span></span></div>`).join('')}</div>
      <p class="snote" data-skn${rows.some(a=>skipHit(a,q))?' hidden':''}>No installed app matches.</p>`; };
  // Typing in the search narrows the rows that are there: the pane is not drawn again, so the field keeps the focus.
  document.addEventListener('input',e=>{ const x=e.target; if(!x.matches||!x.matches('#v-settings [data-skq]')) return;
    SR.skipQ=x.value.slice(0,64); const q=SR.skipQ.trim().toLowerCase(); let n=0;
    $$('#v-settings [data-sk="py.skip.app"]').forEach(r=>{ const hit=!q||r.dataset.v.toLowerCase().includes(q)||$('b',r).textContent.toLowerCase().includes(q); r.hidden=!hit; if(hit) n++; });
    const none=$('#v-settings [data-skn]'); if(none) none.hidden=n>0; });
  const listRow=(r,key,ids)=>`<div class="srow plist"><span class="t"><b>${r[1]}</b><span>${r[2]}</span></span>${chips(key,ids,r[4])}</div>`;
  const expandRow=(r,sum)=>{ const open=!!PS.open[r[2]]; return `<div class="srow"><span class="t"><b>${r[1]}</b><span>${sum}</span></span><a class="link acc" data-ps-exp="${r[2]}" aria-expanded="${open}">${open?'Done':'Edit'}</a></div>${open?`<div class="ps-exp">${r[3].map(srow).join('')}</div>`:''}`; };

  /* ── Clipboard & snippets ── */
  const PAUSE=[['off','Off'],['15m','15 min'],['1h','1 hour'],['until_resume','Until I resume']];
  const PANEL=[['all','All'],['text','Text'],['images','Images'],['links','Links'],['pinned','Pinned']];
  PANE.clipboard={
    load:async()=>{ await Promise.all([readPerms(),readDesk(),readPy(),readCb(),readRecent(),readApps()]); },
    row(r){
      const [k,l]=r, d=ds(), py=SR.py;
      if(k==='tg'&&l==='Use OfficeKit from any app') return R.tg(r,d&&d.enabled,'desk.enabled');
      if(k==='cpause'){ if(!py||!py.capture_paused) return '';
        return `<div class="pg-banner" role="status"><span class="pg-bi" aria-hidden="true">!</span><span class="pg-bt"><b>${esc(GD.pauseBannerText(py))}</b><small>Pausing never deletes history.</small></span><a class="link acc" data-sk="py.resume">Resume</a></div>`; }
      if(k==='tg'&&l==='Capture clipboard history') return R.tg(r,py&&py.capture_enabled,'py.capture_enabled');
      if(k==='seg'&&l==='Pause capture') return R.seg(r,PAUSE,optIdx(PAUSE,py&&py.capture_pause||'off'),'py.capture_pause');
      if(k==='seg'&&l==='Panel opens on') return R.seg(r,PANEL,optIdx(PANEL,py&&PANEL.some(o=>o[0]===py.panel_default_filter)?py.panel_default_filter:'text'),'py.panel_default_filter');
      if(k==='keys'&&l==='Clipboard history shortcut') return R.keys(r,SR.rec==='sc.clipboard.history'?['…']:keyParts(d&&d.shortcuts['clipboard.history']),'sc.clipboard.history');
      if(k==='keys'&&l==='Snippets shortcut') return R.keys(r,SR.rec==='sc.snippets.panel'?['…']:keyParts(d&&d.shortcuts['snippets.panel']),'sc.snippets.panel');
      if(k==='expand'&&r[2]==='apps'){ if(!PS.open.apps) SR.skipQ=''; return expandRow(r,skipSummary(py?py.skip_bundle_ids||[]:[])); }
      if(k==='note'&&/^Nothing copied in these apps/.test(l)) return R.note(l);
      if(k==='list'&&l==='Apps skipped'){ const ids=py?py.skip_bundle_ids||[]:[]; return (py?skipApps(ids):'')+listRow(r,'py.skip',ids); }
      if(k==='num'&&l==='Keep up to') return R.num(r,py?py.retention_clips:r[3],'py.retention');
      if(k==='num'&&l==='Keep for') return R.num(r,py?py.retention_days:r[3],'py.retention');
      if(k==='tg'&&l==='Trim copied text') return SR.cb?R.tg(r,SR.cb.trimCopiedText,'cb.trimCopiedText'):'';
      if(k==='tg'&&l==='Snippets panel') return R.tg(r,d&&d.snippetsEnabled,'desk.snippetsEnabled');
      if(k==='tg'&&l==='Expand snippet keywords while typing') return R.tg(r,py&&py.expansion_enabled,'py.expansion_enabled');
      if(k==='items'&&r[2]==='copy') return (SR.clips||[]).length?SR.clips.map((c,i)=>`<div class="srow pitem"><span class="pic">${ico(c.content_type==='image'?'img':c.content_type==='link'?'globe':'text')}</span><span class="t"><b>${esc(String(c.content_type==='image'?'Image':c.text_content||'').split('\n')[0].slice(0,120))}</b><span>${esc([c.content_type==='image'?'Image':c.content_type==='link'?'Link':'Text',c.source_app,CBA.relativeTime(c.created_at)].filter(Boolean).join(' · '))}</span></span>${c.content_type==='image'?'':`<a class="link" data-sk="clip.copy" data-ix="${i}">Copy</a>`}</div>`).join(''):R.note('Nothing copied yet.');
      if(k==='links'&&/Show all/.test(r[1][0][0])) return R.links([[(SR.clipTotal?`Show all ${SR.clipTotal} clips`:'Open clipboard history'),'data-tool="clipboard_manager"']]);
      if(k==='items'&&r[2]==='edit') return (SR.snips||[]).slice(0,3).map(x=>`<div class="srow pitem"><span class="pic">${ico('text')}</span><span class="t"><b>${esc(x.trigger_key||x.title||'Snippet')}</b><span>${esc(x.title||'')}</span></span><a class="link" data-tool="clipboard_manager">Edit</a></div>`).join('')||R.note('No snippets yet.');
      if(k==='note'&&/^and \d+ more/.test(l)) return (SR.snips||[]).length>3?R.note(`and ${SR.snips.length-3} more in the snippet editor`):'';
      if(k==='links'&&r[1][0][0]==='Add a snippet') return R.links([['Open the snippet editor','data-tool="clipboard_manager"']]);
    }};
  async function readRecent(){
    const [h,sn]=await Promise.all([CBA.call('GET',CBA.historyPath({})),CBA.call('GET',CBA.snippetsPath({}))]);
    const items=h.ok&&CBA.list(h.data,'clips')||[];
    SR.clips=items.slice(0,3); SR.clipTotal=h.ok&&h.data&&Number.isInteger(h.data.total)?h.data.total:items.length;
    SR.snips=sn.ok&&CBA.list(sn.data,'snippets')||[];
  }

  /* ── Launcher ── */
  const FILTERS=[['all','All'],['app','Apps'],['tool','Tools'],['snippet','Snippets']];
  const FILTER_DEFAULT={all:['⌃','1'],app:['⌃','2'],tool:['⌃','3'],snippet:['⌃','4']};
  PANE.launcher={
    load:async()=>{ await Promise.all([readPerms(),readDesk()]); },
    row(r){
      const [k,l]=r, d=ds();
      if(k==='tg'&&l==='Use OfficeKit from any app'){ const keys=d?['launcher.open','clipboard.history'].map(a=>d.shortcuts[a]).filter(Boolean).map(GD.shortcutLabel).join(' · '):'';
        return R.tg(r,d&&d.enabled,'desk.enabled',`Turns on the launcher, clipboard history and snippets${keys?' · '+esc(keys):''}`); }
      if(k==='tg'&&l==='Launcher') return R.tg(r,d&&d.launcherEnabled,'desk.launcherEnabled');
      if(k==='keys'&&l==='Shortcut') return R.keys(r,SR.rec==='sc.launcher.open'?['…']:keyParts(d&&d.shortcuts['launcher.open']),'sc.launcher.open');
      if(k==='checks') return `<div class="srow"><span class="t"><b>${r[1]}</b><span>${r[2]}</span></span><span class="pchecks">${[['Apps','launcherShowApps'],['Tools','launcherShowTools'],['Snippets','launcherShowSnippets']].map(([n,f])=>`<span class="pck" role="checkbox" tabindex="0" data-sk="desk.${f}" aria-checked="${!!(d&&d[f])}"><span class="ck">${ico('check')}</span>${n}</span>`).join('')}</span></div>`;
      if(k==='tg'&&l==='Calculator') return R.tg(r,d&&d.quickCalculator,'desk.quickCalculator');
      if(k==='tg'&&l==='UUID generator') return R.tg(r,d&&d.quickUuid,'desk.quickUuid');
      if(k==='tg'&&l==='Password generator') return R.tg(r,d&&d.quickPassword,'desk.quickPassword');
      if(k==='num'&&l==='Default length') return R.num(r,d?d.quickPasswordLength??20:20,'desk.quickPasswordLength');
      if(k==='text'&&l==='Allowed special characters') return R.text(r,d?d.quickPasswordSymbols??'!@#$%&*?-_+=':'!@#$%&*?-_+=','desk.quickPasswordSymbols');
      if(k==='kgrid') return `<div class="pkgrid">${FILTERS.map(([f,n])=>{ const sc=d&&(d.launcherFilters||{})[f]; const key='sc.'+'launcher.filter.'+f;
        return `<div class="pk"><span>${n}</span><span class="keys" tabindex="0" data-sk="${key}">${KC(SR.rec===key?['…']:sc?GD.shortcutParts(sc):FILTER_DEFAULT[f])}</span></div>`; }).join('')}</div>`;
      if(k==='links'&&/Reset to default keys/.test(r[1][0][0])) return R.links([['Reset to default keys','data-sk="desk.filters.reset"']]);
    }};
  PS_RANGE['Default length']='Choose a whole number from 8 to 128 characters.';

  /* ── Windows & desktops ── */
  // The page is drawn by ui/look/settings.js (WN); here it gets this Mac's settings, apps and saves.
  const EDGE_KEY='officekit.window-snap-edge-enabled', SNAP_KEY='officekit.window-snap-shortcuts';
  const edgeLocal=()=>{ try{ return localStorage.getItem(EDGE_KEY)!=='false'; }catch(_){ return true; } };
  // OfficeKit's own dragging is off while the shortcuts and dragging cover every app.
  function syncEdge(){ const d=ds(); if(d) call('window_snap_set_edge_enabled',{enabled:!d.windowsEnabled&&edgeLocal()}); }
  Object.assign(WN,{own:edgeLocal(),get:ds,refused:()=>SR.desk&&SR.desk.registrationFailures||[],rectangle:()=>!!(SR.desk&&SR.desk.rectangleRunning),apps:()=>SR.apps||[],preview:()=>SR.snapPreview||'',
    save:async change=>{ const ok=await saveDesk('windows',change); if(ok&&('windowsEnabled' in change||'edgeDrag' in change)) syncEdge(); return {ok,message:ok?'':SR.msg.windows}; },
    defaults:async()=>{ const d=await call('global_desktop_default_shortcuts'); if(!d) say('windows','The default shortcuts could not be restored.',true); return d; },
    setOwn:async on=>{ try{ await native()('window_snap_set_edge_enabled',{enabled:on}); WN.own=on; localStorage.setItem(EDGE_KEY,String(on)); say('windows',''); }catch(e){ say('windows',errText(e,'Could not update edge snapping.'),true); } }});
  async function readApps(){ const l=await call('list_installed_apps'); SR.apps=Array.isArray(l)?l.filter(a=>a&&typeof a.name==='string'&&/^[A-Za-z0-9][A-Za-z0-9.-]{0,199}$/.test(a.bundleId||'')).map(a=>[a.bundleId,a.name]).sort((a,b)=>a[1].localeCompare(b[1])):[]; }
  // 1.0.190 kept separate letters for the OfficeKit window. The ones changed by hand move to the shared shortcuts, once.
  async function moveOldKeys(){
    let old=null; try{ old=JSON.parse(localStorage.getItem(SNAP_KEY)||'null'); }catch(_){ old=null; } if(!old||typeof old!=='object'||!ds()) return;
    const DEF={'left-half':'ArrowLeft','right-half':'ArrowRight','top-half':'ArrowUp','bottom-half':'ArrowDown','top-left':'u','top-right':'i','bottom-left':'j','bottom-right':'k',center:'c',maximize:'Enter',restore:'Backspace','move-previous-monitor':'ArrowLeft','move-next-monitor':'ArrowRight'}, TO={'move-previous-monitor':'previous-display','move-next-monitor':'next-display'};
    const next={...ds().shortcuts}, moved=Object.keys(DEF).filter(a=>typeof old[a]==='string'&&old[a]!==DEF[a]); for(const a of moved) delete next['window.'+(TO[a]||a)];
    for(const a of moved){ const code=OfficeKitDictationCode.KEYCODES[/^[a-z]$/.test(old[a])?'Key'+old[a].toUpperCase():old[a]], sc={keyCode:code,modifierMask:TO[a]?7:3}, id='window.'+(TO[a]||a), was=ds().shortcuts[id], free=x=>x&&!Object.values(next).some(v=>v.keyCode===x.keyCode&&v.modifierMask===x.modifierMask);
      if(Number.isInteger(code)&&free(sc)) next[id]=sc; else if(free(was)) next[id]=was; }
    if(!moved.length||await saveDesk('windows',{shortcuts:next})) try{ localStorage.removeItem(SNAP_KEY); }catch(_){ /* tried again next time */ }
  }
  // With the shortcuts for every app off, they still work in the OfficeKit window (macOS sends them itself when on).
  window.addEventListener('keydown',e=>{
    const d=ds(), t=e.target; if(SR.rec||WN.rec||e.repeat||!d||d.windowsEnabled||!unlocked()||!(e.ctrlKey||e.altKey||e.metaKey)) return;
    if(t&&(t.isContentEditable||['INPUT','TEXTAREA','SELECT'].includes(t.tagName))) return;
    const code=OfficeKitDictationCode.KEYCODES[e.code], mask=(e.ctrlKey?1:0)|(e.altKey?2:0)|(e.shiftKey?4:0)|(e.metaKey?8:0), m=Object.entries(d.shortcuts||{}).find(([a,s])=>a.startsWith('window.')&&s.keyCode===code&&s.modifierMask===mask);
    if(!m) return; e.preventDefault(); const f=native(); if(f) f('window_snap',{action:m[0].slice(7)}).then(()=>say('windows',''),x=>say('windows',errText(x,'Could not apply that window layout.'),true));
  });
  (async()=>{ const listen=window.__TAURI__&&window.__TAURI__.event&&window.__TAURI__.event.listen; if(typeof listen!=='function') return;
    // While dragging the OfficeKit window, the native side names the layout a pause would snap to (1.0.190 window-snap-preview).
    try{ await listen('window-snap-preview',ev=>{ const a=ev&&ev.payload&&ev.payload.action!==undefined?ev.payload.action:ev&&ev.payload, m=GD.windowLayouts.find(x=>x[0]===a);
      SR.snapPreview=m?`Pause to snap ${m[1].toLowerCase()}`:''; const el=$('#v-settings .sk-snap'); if(el){ el.textContent=SR.snapPreview; el.hidden=!SR.snapPreview; } });
      // The menu bar menu ignored an app, or stopped ignoring it.
      await listen('global-desktop-changed',()=>{ readDesk().then(()=>redraw('windows')); }); }catch(_){ /* read again when Settings opens */ } })();
  PANE.windows={
    load:async()=>{ await Promise.all([readPerms(),readDesk(),readQuick()]); await moveOldKeys(); if(!SR.apps) readApps().then(()=>redraw('windows')); },
    row(r){
      const [k,l]=r, d=ds();
      if(k==='num'&&l==='Gap between windows') return R.num(r,d?d.windowGap??0:0,'desk.windowGap');
      if(k==='tg'&&l==='Desktops in the menu bar') return SR.quick&&typeof SR.quick.desktops==='boolean'?R.tg(r,SR.quick.desktops,'quick.desktops'):'';
    }};

  /* ── Screenshots ── */
  const SHOT=[['1','⌘⇧6'],['2','⌃⇧S'],['0','Off']];
  const AUTO=()=>[['compress','Compress, keep format'],...[['jpeg','JPEG'],['webp','WebP'],['avif','AVIF'],['heic','HEIC']].map(([f,n])=>[`convert:${f}`,`Compress and convert to ${n}`]),...(SR.pipes||[]).map(p=>[`pipeline:${p.id}`,`Run pipeline: ${p.name}`]),['off','Off — just show the preview']];
  const autoValue=a=>a&&a.kind==='convert'?`convert:${a.format}`:a&&a.kind==='pipeline'?`pipeline:${a.pipelineId}`:a&&a.kind||'compress';
  const autoFrom=v=>v.startsWith('convert:')?{kind:'convert',format:v.slice(8)}:v.startsWith('pipeline:')?{kind:'pipeline',pipelineId:v.slice(9)}:{kind:v};
  const CLOSE=[[30,'30 seconds'],[60,'1 minute'],[120,'2 minutes'],[300,'5 minutes'],[0,'Never — until dismissed']], KEEP=[[7,'7 days'],[1,'1 day'],[30,'30 days']];
  const MASK=[['partial','Partial (p•••@acme.com)'],['box','Black box'],['pixelate','Pixelate'],['blur','Blur']], CORNERS=['top-left','top-right','bottom-left','bottom-right'];
  const priv=c=>({maskStyle:'partial',maskFaces:true,maskBarcodes:true,maskNew:false,...(c&&c.privacy||{})});
  PANE.screenshots={
    load:async()=>{ const [,folder]=await Promise.all([readCb(),call('capture_bar_screenshot_folder')]); SR.folder=folder&&typeof folder.displayPath==='string'&&folder.displayPath?folder.displayPath:'your screenshot folder';
      const r=await OfficeKitClipboard.call('GET','/api/media-pipelines'); SR.pipes=r.ok&&Array.isArray(r.data)?r.data.filter(p=>p&&p.media==='image'&&typeof p.id==='string').map(p=>({id:p.id,name:String(p.name||'Untitled')})):[]; },
    row(r){
      const [k,l]=r, c=SR.cb;
      if(k==='sel'&&l==='Take a screenshot from any app'){ let v='1'; try{ v=localStorage.getItem('officekit.screenshot-shortcut')||'1'; }catch(_){ v='1'; } return R.sel(r,SHOT,optIdx(SHOT,v),'shot.shortcut'); }
      if(!c) return k==='tg'||k==='sel'||k==='corner'||k==='sub'?'':undefined;
      const on=!!c.enabled;
      if(k==='tg'&&l==='Show the capture bar') return R.tg(r,on,'cb.enabled');
      if(!on&&(k==='tg'||k==='sel'||k==='corner'||k==='sub')) return '';
      const shot=SHOT.find(x=>x[0]===(localStorage.getItem('officekit.screenshot-shortcut')||'1'));
      if(k==='tg'&&/^macOS screenshots/.test(l)) return R.tg(r,c.sources.folder,'cb.folder',`Watches ${esc(SR.folder||'your screenshot folder')} (from Screenshot.app › Options › Save to)`);
      if(k==='tg'&&l==='OfficeKit capture shortcut') return R.tg(r,c.sources.shortcut,'cb.shortcut',shot&&shot[0]!=='0'?`${shot[1]} opens the preview instead of the main window`:'Your capture shortcut opens the preview instead of the main window');
      if(k==='tg'&&l==='Images copied to the clipboard') return R.tg(r,c.sources.clipboard,'cb.clipboard');
      if(k==='sel'&&l==='Auto-compress'){ const o=AUTO(), v=autoValue(c.autoAction); if(!o.some(x=>x[0]===v)) o.splice(o.length-1,0,[v,v.startsWith('pipeline:')?'Run pipeline: saved pipeline':`Compress and convert to ${v.slice(8).toUpperCase()}`]); return R.sel(r,o,optIdx(o,v),'cb.autoAction'); }
      if(k==='sel'&&l==='Close the preview after') return R.sel(r,CLOSE,optIdx(CLOSE,c.closeAfterSeconds),'cb.closeAfterSeconds');
      if(k==='sel'&&l==='Keep originals') return R.sel(r,KEEP,optIdx(KEEP,c.keepOriginalsDays),'cb.keepOriginalsDays');
      if(k==='corner'){ const i=Math.max(0,CORNERS.indexOf(c.corner)); return srow0(['corner',l,'',i]).replace(/<i role="radio"/g,(m=>{ let j=0; return ()=>`<i role="radio" data-sk="cb.corner" data-v="${CORNERS[j++]}"`; })()); }
      if(k==='sel'&&l==='Mask style'){ return R.sel(r,MASK,optIdx(MASK,priv(c).maskStyle),'cb.maskStyle'); }
      if(k==='tg'&&l==='Also mask faces') return R.tg(r,priv(c).maskFaces,'cb.maskFaces');
      if(k==='tg'&&l==='Also mask QR codes and barcodes') return R.tg(r,priv(c).maskBarcodes,'cb.maskBarcodes');
      if(k==='tg'&&l==='Mask every new screenshot') return R.tg(r,priv(c).maskNew,'cb.maskNew');
    }};

  /* ── General (1.0.190 officekit-general-settings.js): startup, appearance, Finder, license and setup ── */
  const GLASS=['clear','tinted','solid'];
  // Settings › General › Temperature (review/temperature-unit, approved 2026-12-29): the values app_settings_save takes.
  const TEMPS=[['celsius','°C'],['fahrenheit','°F'],['auto','Follow macOS']];
  const THEMES=[['light','Light'],['dark','Dark'],['system','Follow macOS']];
  const dateText=iso=>{ const d=new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime())?'':d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'}); };
  // Every General read is a paid command: a Mac that isn't activated sees what each row does, not a value.
  const unread=(r,why)=>`<div class="srow"><span class="t"><b>${r[1]}</b><span>${why}</span></span></div>`;
  const LOCKED_LINE='Read and changed once OfficeKit is activated.';
  PANE.general={
    load:async()=>{ const [saved,finder,crash]=await Promise.all([SU.readSaved(),call('finder_open_in_status'),call('crash_restart_status'),readDesk()]);
      SR.saved=saved&&typeof saved==='object'?saved:null; SR.finder=typeof finder==='boolean'?finder:null; SR.crash=typeof crash==='boolean'?crash:null;
      if(SR.saved) st.setupDone=SR.saved.setupDone===true; },
    row(r){
      const [k,l]=r, locked=!unlocked();
      if(k==='tg'&&l==='Open at login') return locked?unread(r,LOCKED_LINE):ds()?R.tg(r,ds().openAtLogin,'desk.openAtLogin'):'';
      if(k==='tg'&&l==='Restart after a crash') return locked?unread(r,LOCKED_LINE):SR.crash===null||SR.crash===undefined?'':R.tg(r,SR.crash,'gen.crash',SR.crashErr?`<span class="ps-warn">${esc(SR.crashErr)}</span>`:undefined);
      // Off by default: the Home opening stays one colour until the person picks Weather (officekit.home.weather).
      if(k==='seg'&&l==='Home background') return R.seg(r,[['off','Off'],['weather','Weather']],homeWeatherOn()?1:0,'gen.home_weather');
      // Saved by the shell, which also gives the Weather widget its unit, so the widget and Home always agree.
      // Hidden on a locked Mac, also when it was read before the Mac was deactivated (SR.saved keeps the old reading).
      if(k==='seg'&&l==='Temperature'){ const u=locked?-1:TEMPS.findIndex(([v])=>v===(SR.saved&&SR.saved.temperature)); return u<0?'':R.seg(r,TEMPS,u,'gen.temperature'); }
      if(k==='seg'&&l==='Theme'){ const pref=themePref(); return srow0(['seg',l,r[2],THEMES.map(([v,n])=>[n,`data-ht="${v==='system'?'auto':v}"`]),Math.max(0,THEMES.findIndex(t=>t[0]===pref))]); }
      // Glass shows only where the shell keeps a level (macOS), as in 1.0.190.
      // The window itself may not be at the saved level (macOS reducing transparency, or no glass): the row says so.
      if(k==='glass'){ const g=GLASS.indexOf(SR.saved&&SR.saved.glass); return g<0?'':srow0(['glass',l,r[2]+OfficeKitWindowGlass.note(GLASS[g]),g]); }
      if(k==='tg'&&l==='Open in OfficeKit') return locked?unread(r,LOCKED_LINE):SR.finder===null||SR.finder===undefined?'':R.tg(r,SR.finder,'gen.finder');
      // The free list is the one the notice uses (refinements R2), so the two never disagree.
      if(k==='lic') return `<div class="srow"><span class="t"><b>${unlocked()?'Activated':'Not activated'}</b><span>${unlocked()?licMacs():`${PG_FREE} are free`}</span></span><a class="link acc" data-act="licence">License details</a></div>`;
      if(k==='setup'){ const sv=SR.saved, done=!!sv&&sv.setupDone===true, when=done&&sv.setupCompletedAt?dateText(sv.setupCompletedAt):'';
        if(!sv) return `<div class="srow"><span class="t"><b>First-run setup</b><span>Permissions, background features and the speech model.</span></span><a class="link acc" data-act="setup">Run setup</a></div>`;
        return `<div class="srow"><span class="t"><b>${done?'First-run setup':'This Mac is not set up yet'}</b><span>${done?`Done${when?` · ${esc(when)}`:''}. Your choices are kept if you run it again.`:'The launcher, clipboard, window layouts and speech model are off until you run setup.'}</span></span><a class="link acc" data-act="setup">${done?'Run setup again':'Run setup'}</a></div>`; }
    }};
  // The heading chip: setup done and its date from this Mac's saved settings, never the prototype's date.
  function setupChip(){
    const chip=$('#v-settings .ps-hchip'); if(!chip) return; const sv=SR.saved;
    if(!sv){ chip.remove(); return; }
    const done=sv.setupDone===true, when=done&&sv.setupCompletedAt?dateText(sv.setupCompletedAt):'';
    const now=document.createElement(done?'span':'a'); now.className=`${done?'chip-ok':'chip-warn'} ps-hchip`; now.textContent=done?`Setup done${when?` · ${when}`:''}`:'Finish setup'; if(!done) now.dataset.act='setup'; chip.replaceWith(now);
  }

  /* ── Storage (1.0.190 officekit-storage-settings.js): the automatic check's settings file, owned by the menu-bar process ── */
  const ST_CH={frequencyDays:[[1,'Daily'],[7,'Weekly'],[30,'Monthly']],freePercent:[[5,'Under 5%'],[10,'Under 10%'],[15,'Under 15%'],[20,'Under 20%']],
    safeGb:[[5,'Over 5 GB'],[10,'Over 10 GB'],[20,'Over 20 GB'],[50,'Over 50 GB']],scope:[['system','Entire computer · local disks'],['home','My home folder']],
    olderThanDays:[[30,'Not opened in 30 days'],[60,'Not opened in 60 days'],[90,'Not opened in 90 days'],[180,'Not opened in 6 months'],[365,'Not opened in a year']]};
  const ST_DEF={version:1,autoCheck:true,frequencyDays:7,freePercent:10,safeGb:10,scope:'system',olderThanDays:90,skipFolders:[]};
  // Only known keys with allowed values survive; anything else falls back to the default (1.0.190 normalise).
  function stNorm(v){ const r={...ST_DEF,skipFolders:[]}; if(!v||typeof v!=='object') return r;
    if(typeof v.autoCheck==='boolean') r.autoCheck=v.autoCheck;
    for(const k of Object.keys(ST_CH)) if(ST_CH[k].some(([a])=>a===v[k])) r[k]=v[k];
    if(Array.isArray(v.skipFolders)) r.skipFolders=v.skipFolders.filter(x=>typeof x==='string'&&x.startsWith('/')&&x.length<=4096).slice(0,32);
    return r; }
  async function readStorage(){ try{ SR.storage=stNorm(await native()('storage_settings_get')); }catch(_){ SR.storage=stNorm(null); } }
  let stSaving=Promise.resolve();
  function saveStorage(change){
    const f=native(); if(!f||!SR.storage) return stSaving; const next={...SR.storage,...change}; SR.storage=next; redraw('storage');
    stSaving=stSaving.then(()=>f('storage_settings_set',{settings:next})).then(v=>{ SR.storage=stNorm(v); say('storage',''); redraw('storage'); })
      .catch(async e=>{ say('storage',typeof e==='string'&&e?e:'The setting could not be saved.',true); await readStorage(); redraw('storage'); });
    return stSaving; }
  const ST_ROW={'How often':'frequencyDays','Notify me when free space is':'freePercent','…or when this much can be freed safely':'safeGb','Scope':'scope','Old downloads':'olderThanDays'};
  PANE.storage={
    load:readStorage,
    row(r){
      const [k,l]=r, v=SR.storage; if(!v) return ['tg','sel','expand'].includes(k)?'':undefined;
      if(k==='tg'&&l==='Check storage automatically') return R.tg(r,v.autoCheck,'st.autoCheck');
      if(k==='sel'&&ST_ROW[l]){ const key=ST_ROW[l]; return R.sel(r,ST_CH[key],optIdx(ST_CH[key],v[key]),'st.'+key,['frequencyDays','freePercent','safeGb'].includes(key)&&!v.autoCheck); }
      if(k==='expand'&&r[2]==='skip'){ const n=v.skipFolders.length;
        return expandRow(['expand',l,'skip',[['stskip']]],n?`${n} folder${n===1?'':'s'}`:'None'); }
      if(k==='stskip') return `<div class="srow plist"><span class="t"><b>Folders the check skips</b><span>The check never looks in these folders or drives. Up to 32.</span></span><span class="pchips">${v.skipFolders.map(x=>`<span class="pchip mono">${esc(x)}<a class="px" data-sk="st.skip.rm" data-v="${esc(x)}" aria-label="Remove ${esc(x)}">×</a></span>`).join('')}<span class="pnone"${v.skipFolders.length?' hidden':''}>None</span><a class="link acc" data-sk="st.skip.add">Add folder…</a></span></div>`;
    }};

  /* ── Ergonomics: the same reminder state and saves as the Ergonomics page (ui/wire/ergonomics.js, 1.0.190's model) ── */
  const EG=window.OfficeKitErgo;
  const egSel=(k,label)=>{ const S=EG.settings(), v=EG.get(S,EG.PATH[k]); return `<select class="isel" data-sk="erg.v" data-p="${EG.PATH[k]}" aria-label="${label}">${EG.C.stepOptions(EG.PATH[k],v).map(o=>`<option value="${o.value}" ${o.value===v?'selected':''}>${esc(o.label)}</option>`).join('')}</select>`; };
  const egQ=(k,label)=>{ const v=EG.settings().quietHours[k]; return `<select class="isel" data-sk="erg.q" data-p="${k}" aria-label="${label}">${EG.C.stepOptions('quiet',v).map(o=>`<option value="${o.value}" ${o.value===v?'selected':''}>${esc(o.label)}</option>`).join('')}</select>`; };
  const ERG_CORNERS=[['top-left','Top left'],['top-right','Top right'],['bottom-left','Bottom left'],['bottom-right','Bottom right']];
  PANE.ergonomics=EG&&{
    load:()=>EG.load(),
    row(r){
      const [k,l]=r, S=EG.settings(), N=EG.state().next, m=S.meetings||EG.C.defaults().meetings;
      // Until this Mac's reminders are read nothing is claimed (and a locked Mac reads none: every command is paid).
      if(!N) return k==='status'?`<div class="srow pnow"><span class="pdot"></span><span class="t"><b>${unlocked()?EG.status().text:'Reminders are read once OfficeKit is activated.'}</b></span></div>`:['tg','motion','calstat','corner','rstyle','micuse'].includes(k)?'':undefined;
      if(k==='rstyle') return R.seg(r,[['full','Full screen'],['side','Side panel'],['corner','Corner card']],Math.max(0,['full','side','corner'].indexOf(S.reminderStyle)),'erg.style');
      if(k==='micuse') return R.seg(r,[['corner','Corner card'],['off','Off']],S.micUse==='off'?1:0,'erg.mic');
      if(k==='status'){ const info=EG.status();
        return `<div class="srow pnow"><span class="pdot" data-tone="${info.on&&!info.away?'ok':'off'}"></span><span class="t"><b role="status" aria-live="polite">${esc(info.text)}</b></span>${info.paused?'<a class="link acc" data-sk="erg.resume">Resume</a>':info.on?'<select aria-label="Pause reminders" data-sk="erg.pause"><option value="">Pause ▾</option><option value="hour">For 1 hour</option><option value="tomorrow">Until tomorrow</option><option value="off">Until I turn it back on</option></select>':''}<a class="link acc" data-sk="erg.try">Try one now</a></div>`; }
      if(k==='tg'&&l==='Rest your eyes') return R.tg(r,S.eyes.enabled,'erg.sw.eyes',`Every ${egSel('eyes','Eye rest interval')} look away for ${egSel('eyesDur','Eye rest duration')}`);
      if(k==='tg'&&l==='Move &amp; stretch') return R.tg(r,S.breaks.enabled,'erg.sw.break',`Every ${egSel('brk','Break interval')} take ${egSel('brkDur','Break duration')} to stretch`);
      if(k==='tg'&&l==='Have some water') return R.tg(r,S.water.enabled,'erg.sw.water',`Every ${egSel('water','Water interval')}`);
      if(k==='tg'&&l==='Head angle (AirPods Pro)') return R.tg(r,S.posture.enabled,'erg.posture',`When your head stays tilted down for ${egSel('dwell','Head tilt dwell')}`);
      if(k==='motion'){ const ms=N.motion&&N.motion.status; return `<p class="snote">${esc(EG.C.motionText[ms]||EG.C.motionText.error)}${S.posture.enabled&&ms==='ready'?' <a class="link" data-sk="erg.recal">Recalibrate</a>':''}</p>`; }
      if(k==='tg'&&l==='Meeting countdown') return R.tg(r,m.enabled,'erg.sw.meeting',`A countdown 30 min before meetings in <select class="isel" data-sk="erg.scope" aria-label="Which calendars"><option value="all" ${m.allCalendars?'selected':''}>All calendars</option><option value="chosen" ${m.allCalendars?'':'selected'}>Chosen calendars</option></select>`);
      if(k==='calstat'){ const html=EG.calLine(); return html?`<div class="snote">${html}</div>`:''; }
      if(k==='tg'&&l==='Offer to record calls') return R.tg(r,m.offerRecording,'erg.offer');
      if(k==='tg'&&l==='Quiet hours') return R.tg(r,S.quietHours.enabled,'erg.sw.quiet',`From ${egQ('startMinutes','Quiet hours start')} to ${egQ('endMinutes','Quiet hours end')}`);
      if(k==='corner'){ const i=Math.max(0,ERG_CORNERS.findIndex(c=>c[0]===S.corner));
        return `<div class="srow"><span class="t"><b>${l}</b><span>${ERG_CORNERS[i][1]} corner of the screen</span></span><span class="pcorner" role="radiogroup" aria-label="${esc(l)}">${ERG_CORNERS.map(([v,n],j)=>`<i role="radio" tabindex="0" aria-label="${n}" aria-checked="${j===i}" data-sk="erg.corner" data-v="${v}"></i>`).join('')}</span></div>`; }
      if(k==='tg'&&l==='Reduce motion') return R.tg(r,S.reducedMotion,'erg.reduce');
    }};
  // Its saves and the ergonomics:state event repaint the pane; the page's status line is the pane's.
  if(EG) EG.on(()=>{ const E=EG.state(); if(E.msg!==SR.msg.ergonomics||(E.tone==='bad')!==!!SR.err.ergonomics) say('ergonomics',E.msg==='Saved.'?'':E.msg,E.tone==='bad');
    if(st.view==='settings'&&st.sset==='ergonomics'&&!(document.activeElement&&document.activeElement.matches&&document.activeElement.matches('#v-settings select'))) renderSettings('ergonomics'); });
  async function ergAct(key,el){
    const E=EG; if(!E) return;
    if(key.startsWith('erg.sw.')){ const k=key.slice(7), turningOn=k==='meeting'&&!E.settings().meetings.enabled;
      const next=await E.save(s=>{ s[E.KEY[k]].enabled=!s[E.KEY[k]].enabled; });
      // Switching meeting countdowns on asks macOS for calendar access when it has not been asked yet (1.0.190).
      if(turningOn&&next&&next.calendar&&next.calendar.status==='permission-needed') E.call('ergonomics_calendar_action',{action:'permission'}); return; }
    if(key==='erg.posture'){ E.call('ergonomics_motion_action',{action:E.settings().posture.enabled?'disable':'enable'}); return; }
    if(key==='erg.recal'){ E.call('ergonomics_motion_action',{action:'calibrate'}); return; }
    if(key==='erg.offer'){ E.save(s=>{ s.meetings.offerRecording=!s.meetings.offerRecording; }); return; }
    if(key==='erg.reduce'){ E.save(s=>{ s.reducedMotion=!s.reducedMotion; }); return; }
    if(key==='erg.corner'){ E.save(s=>{ s.corner=el.dataset.v; }); return; }
    if(key==='erg.style'){ E.save(s=>{ s.reminderStyle=el.dataset.sv; }); return; }
    if(key==='erg.mic'){ E.save(s=>{ s.micUse=el.dataset.sv; }); return; }
    if(key==='erg.resume'){ E.resume(); return; }
    if(key==='erg.try'){ E.call('ergonomics_preview',{kind:E.tryKind()},'Showing a sample reminder.'); return; }
  }
  function ergChange(key,x){
    const E=EG; if(!E) return;
    if(key==='erg.v'){ const p=x.dataset.p, v=+x.value; E.save(s=>E.put(s,p,v)); return; }
    if(key==='erg.q'){ const k=x.dataset.p, v=+x.value; E.save(s=>{ s.quietHours[k]=v; }); return; }
    if(key==='erg.pause'){ if(x.value) E.pause(x.value); return; }
    if(key==='erg.scope'){ const all=x.value==='all', N=E.state().next, list=(N&&N.calendar&&N.calendar.calendars)||[];
      E.save(s=>{ if(!all&&s.meetings.allCalendars&&list.length) s.meetings.calendarIds=list.map(c=>c.id); s.meetings.allCalendars=all; }); return; }
  }
  // The calendar line's links and boxes are the Ergonomics page's own (data-erc, data-ercal).
  window.addEventListener('click',e=>{ const el=e.target.closest&&e.target.closest('#v-settings [data-erc]'); if(!el||!EG) return; e.preventDefault();
    if(can('ergonomics')) EG.call('ergonomics_calendar_action',{action:el.dataset.erc}); },true);
  document.addEventListener('change',e=>{ const x=e.target; if(!EG||!x.matches||!x.matches('#v-settings [data-ercal]')||!can('ergonomics')) return; const id=x.dataset.ercal, on=x.checked;
    EG.save(s=>{ const ids=new Set(s.meetings.calendarIds); if(on) ids.add(id); else ids.delete(id); s.meetings.calendarIds=[...ids]; }); });

  /* ── AI agents (1.0.190 officekit-agents.js, its helpers run whole as SC.agents): skill, MCP, tool groups, folders ── */
  const AG=SC.agents, AG_NOTE='Saved. Changes apply the next time your agent app starts.';
  const AG_TAB={'Claude Code':'claude-code','Claude Desktop':'claude-desktop','Cursor':'cursor','Codex':'codex'};
  const AG_GROUPS=[['pdf','PDF','Text, tables, merge, split, compress, protect'],['image','Images','Convert, resize, remove metadata'],['calc','Calculators and units','Loans, tax, percentages, conversions'],['privacy','Privacy','Find and redact personal information'],['dev','Developer and security','JSON, Base64, JWT, hashes'],['system','System info','Read-only machine details']];
  const agErr=e=>e&&e.message?e.message:String(e);
  const agSay=(card,text,err=false)=>{ SR.ag.msg[card]={text,err}; redraw('agents'); };
  SR.ag={helper:null,settings:null,defaults:null,targets:null,sel:null,msg:{}};
  async function readAgents(){
    const f=native(); if(!f) return;
    try{ const [helper,loaded,skill]=await Promise.all([f('agent_helper_status'),f('agent_settings_read'),f('agent_skill_status')]);
      SR.ag.helper=helper; SR.ag.settings=loaded.settings; SR.ag.defaults=loaded.defaults; agTargets(skill); SR.ag.msg.skill=null; }
    catch(e){ SR.ag.msg.skill={text:agErr(e),err:true}; }
  }
  // Only a skill that is missing or out of date can be (re)installed, and only for an agent on this Mac (1.0.190 canInstall).
  const agCan=t=>t.present&&(t.state==='not-installed'||t.state==='outdated');
  function agTargets(skill){ const list=Array.isArray(skill&&skill.targets)?skill.targets:[], first=SR.ag.sel===null;
    SR.ag.targets=list; SR.ag.sel=new Set(list.filter(t=>agCan(t)&&(first||SR.ag.sel.has(t.id))).map(t=>t.id)); }
  const agNote=t=>t.state==='unavailable'?AG.skillMessage('unavailable'):!t.present&&t.state!=='installed'?'Not found on this Mac':AG.skillMessage(t.state);
  async function agSave(next,card){ try{ SR.ag.settings=await native()('agent_settings_write',{settings:next}); agSay(card,AG_NOTE); }catch(e){ agSay(card,agErr(e),true); } }
  const agLine=card=>{ const m=SR.ag.msg[card]; return m&&m.text?`<p class="snote${m.err?' ps-warn':''}" role="status">${esc(m.text)}</p>`:''; };
  // The free list is the notice's (refinements R2), narrowed to what agents reach: calculators, units and developer tools.
  const AG_FREE='Agents can use the free tools now: the calculators, unit converters and most developer tools. PDF, images, privacy and system info come with the full version.';
  renderAgents=function(){
    const locked=!unlocked(), A=SR.ag, head=`<div class="pagehead"><div><h1>AI agents</h1><p>${SET_SUB.agents}</p></div></div>`;
    const free=locked?`<div class="freeline" style="margin:0 0 14px">${ico('lock')}<span>${AG_FREE}</span><a class="link acc" data-act="activate">Activate</a></div>`:'';
    const wait=`<p class="snote">${locked?'Read and changed once OfficeKit is activated.':'Checking…'}</p>`;
    const skill=A.targets&&!locked?`${A.targets.map(t=>{ const can=agCan(t); return `<div class="checkrow" role="checkbox" tabindex="0" data-sk="ag.target" data-v="${esc(t.id)}" aria-checked="${can&&A.sel.has(t.id)}" ${can?'':'aria-disabled="true"'} aria-label="${esc(t.label)}"><span class="ck">${ico('check')}</span><span class="t"><b style="font-weight:500">${esc(t.label)}</b><span class="mono">${esc(t.path||'')}</span></span><span class="${t.state==='installed'?'chip-ok':'chip-n'}">${esc(agNote(t))}</span></div>`; }).join('')}
      <div class="srow"><span class="t"><span>An agent that is not on this Mac is skipped. A skill with another author is never overwritten.</span></span>${A.sel.size?`<a class="link acc" data-sk="ag.install">${A.targets.some(t=>A.sel.has(t.id)&&t.state==='outdated')?'Update skill':'Install skill'}</a>`:''}</div>`:wait;
    const client=AG_TAB[AGENTS.tab]||'claude-code', h=A.helper, cfg=h&&h.available?AG.clientConfig(client,h.path):null;
    const mcp=h&&!locked?`<div class="ttabs" role="tablist" style="margin:4px 12px 0">${Object.keys(AG_TAB).map(k=>`<button role="tab" aria-selected="${k===AGENTS.tab}" data-mcp="${k}">${k}</button>`).join('')}</div>
      <div class="mcp" style="margin-top:10px">${esc(cfg?cfg.text:'The agent helper ships with the macOS app. Run the packaged OfficeKit build to connect an agent.')}</div><div class="srow"><span class="t"><span>${esc(cfg?cfg.note:'')}</span></span><span class="${h.available?'chip-ok':'chip-warn'}">${h.available?'Agent helper found':'Agent helper not available in this build'}</span>${cfg?'<a class="link acc" data-sk="ag.copy">Copy</a>':''}</div>`:wait;
    const on=A.settings?AG.enabledGroups(A.settings):[];
    const groups=A.settings&&!locked?AG_GROUPS.map(([id,n,hint])=>`<div class="srow swrow" role="switch" aria-checked="${on.includes(id)}" tabindex="0" data-sk="ag.group" data-tog="1" data-v="${id}"><span class="t"><b>${n}</b><span>${hint}</span></span><span class="sw"></span></div>`).join(''):wait;
    const custom=A.settings&&Array.isArray(A.settings.allowed_dirs), dirs=A.settings?(custom?A.settings.allowed_dirs:(A.defaults&&A.defaults.allowed_dirs)||[]):[];
    const out=A.settings?A.settings.output_dir||(A.defaults&&A.defaults.output_dir)||'':'';
    const files=A.settings&&!locked?`<div class="srow"><span class="t"><b>Read from</b><span title="${esc(dirs.join('\n'))}">${esc(dirs.map(AG.folderLabel).join(', ')+(custom?'':' (default)'))}</span></span><a class="link acc" data-sk="ag.folders">Change…</a></div>
      <div class="srow"><span class="t"><b>Save results to</b><span class="mono">${esc(out)}</span></span><a class="link" data-sk="ag.reveal">Show output folder</a></div>`:wait;
    return `${head}${free}
  <div class="scard"><h2 style="display:flex;gap:8px;align-items:center">Agent skill <span class="chip-ok">Recommended</span></h2>
    <p class="snote">A short guide that tells your AI agent when to use OfficeKit instead of reading large files itself. It costs about 80 tokens until it is used. Pick the agents you use.</p>${skill}${agLine('skill')}</div>
  <div class="scard"><h2>Connect through MCP</h2><p class="snote">For apps without skills, or for tasks with many calls. Adds about 770 tokens of tool descriptions per session. Copy the setting for your app, paste it once, then restart that app.</p>${mcp}${agLine('copy')}</div>
  <div class="scard"><h2>What agents can use</h2><p class="snote">Fewer groups keeps the agent’s context small. These choices apply to the skill and to MCP.</p>${groups}${agLine('tools')||(A.settings&&!locked?'<p class="snote" role="status">Changes apply the next time the agent app starts.</p>':'')}</div>
  <div class="scard"><h2>Files agents can use</h2><p class="snote">Agents read only from these folders. Results are saved as new files; originals are never changed.</p>${files}${agLine('folders')}</div>
  <div class="scard"><h2>Try asking your agent</h2>${[['“Merge the three invoices in Downloads and pull out the tables.”','The PDFs stay out of the chat; only the saved file’s path comes back.'],['“Find personal information in contract.pdf and make a redacted copy.”','You approve which findings are redacted.'],['“What is the EMI on 40 lakh at 8.5% over 20 years?”','Exact maths from OfficeKit instead of the model’s estimate.']].map(x=>`<div class="srow"><span class="t"><b>${x[0]}</b><span>${x[1]}</span></span></div>`).join('')}</div>
  <div class="freeline" style="max-width:740px">${ico('shield')}<span><b style="color:var(--ink)">Privacy:</b> OfficeKit works offline, but what an agent receives back (extracted text, numbers, file names) goes to that agent’s AI provider under their terms. A password you give an agent is visible to it. Clipboard history, snippets, dictation and transcripts are never shared with agents.</span></div>`;
  };
  PANE.agents={load:readAgents};
  async function agAct(key,el){
    const f=native(), A=SR.ag; if(!f) return;
    if(key==='ag.target'){ if(el.getAttribute('aria-disabled')==='true') return; const id=el.dataset.v; if(A.sel.has(id)) A.sel.delete(id); else A.sel.add(id); redraw('agents'); return; }
    if(key==='ag.install'){ const ids=[...A.sel], names=A.targets.filter(t=>ids.includes(t.id)).map(t=>t.label);
      try{ agTargets(await f('agent_skill_install',{targets:ids})); agSay('skill',`Skill installed for ${names.join(' and ')}. ${names.length>1?'They load':'It loads'} it automatically.`); }catch(e){ agSay('skill',agErr(e),true); } return; }
    if(key==='ag.copy'){ const cfg=AG.clientConfig(AG_TAB[AGENTS.tab]||'claude-code',A.helper.path);
      try{ await navigator.clipboard.writeText(cfg.text); agSay('copy','Copied.'); }catch(_){ agSay('copy','Copy failed. Select the text above and copy it.',true); } return; }
    if(key==='ag.group'){ const id=el.dataset.v, on=AG.enabledGroups(A.settings); agSave(AG.withTools(A.settings,on.includes(id)?on.filter(x=>x!==id):[...on,id]),'tools'); return; }
    if(key==='ag.folders'){ try{ const dirs=await f('agent_choose_folders',{purpose:'read'}); if(dirs.length) await agSave(AG.withAllowedDirs(A.settings,dirs),'folders'); }catch(e){ agSay('folders',agErr(e),true); } return; }
    if(key==='ag.reveal'){ f('agent_reveal_output').catch(e=>agSay('folders',agErr(e),true)); return; }
  }

  /* ── Their actions ── */
  async function macAct(key,el){
    const sec=st.sset, on=el.getAttribute('aria-checked')!=='true', f=native();
    if(key.startsWith('desk.')&&['enabled','snippetsEnabled','launcherEnabled','quickCalculator','quickUuid','quickPassword','launcherShowApps','launcherShowTools','launcherShowSnippets'].includes(key.slice(5))){
      // From the stored value: parity-settings.js has already flipped a .pck box's aria-checked by now.
      await saveDesk(sec,{[key.slice(5)]:!(ds()&&ds()[key.slice(5)])}); return; }
    if(key==='st.autoCheck'){ saveStorage({autoCheck:!SR.storage.autoCheck}); return; }
    if(key==='st.skip.rm'){ saveStorage({skipFolders:SR.storage.skipFolders.filter(x=>x!==el.dataset.v)}); return; }
    // The native folder panel adds the path; the page may only remove (1.0.190).
    if(key==='st.skip.add'){ try{ SR.storage=stNorm(await f('storage_skip_folder_add')); PS.open.skip=true; say(sec,''); }catch(e){ say(sec,typeof e==='string'&&e?e:'The folder could not be added.',true); } redraw(sec); return; }
    if(key==='desk.openAtLogin'){ saveDesk(sec,{openAtLogin:!(ds()&&ds().openAtLogin)}); return; }
    if(key==='gen.finder'){ try{ await f('finder_open_in_set',{enabled:!SR.finder}); say(sec,''); }catch(e){ say(sec,errText(e,'That change could not be saved.'),true); } SR.finder=await call('finder_open_in_status'); redraw(sec); return; }
    if(key==='gen.crash'){ SR.crashErr=''; try{ await f('crash_restart_set',{enabled:!SR.crash}); }catch(e){ SR.crashErr=errText(e,'Could not change this. Nothing was changed.'); } SR.crash=await call('crash_restart_status'); redraw(sec); return; }
    if(key==='gen.home_weather'){ try{ localStorage.setItem('officekit.home.weather',el.dataset.sv==='weather'?'on':'off'); }catch(_){} redraw(sec); return; }
    // One save at a time; a choice made while one is saving is kept and saved after it, so the last click wins.
    if(key==='gen.temperature'){ const v=el.dataset.sv; if(!SR.saved||!unlocked()||!TEMPS.some(([t])=>t===v)) return; SR.tempWant=v; if(SR.tempSaving) return;
      SR.tempSaving=true; let saved=SR.saved;
      try{ while(saved&&typeof saved==='object'&&SR.tempWant&&SR.saved.temperature!==SR.tempWant){ saved=await SU.saveSettings({temperature:SR.tempWant}); if(saved&&typeof saved==='object') SR.saved=saved; } }
      finally{ SR.tempSaving=false; SR.tempWant=null; }
      // Home shows the new unit when it is next opened: coming back to Home always asks for a fresh reading (look.js show()).
      if(saved&&typeof saved==='object'){ SR.saved=saved; say(sec,''); } else say(sec,'The temperature unit could not be changed. Try again.',true); redraw(sec); return; }
    if(key==='gen.glass'){ const v=el.dataset.sv; if(!SR.saved||SR.saved.glass===v) return; const saved=await SU.saveSettings({glass:v});
      if(saved&&typeof saved==='object'){ SR.saved=saved; say(sec,''); await OfficeKitWindowGlass.refresh(); } else say(sec,'Glass could not be changed. Try again.',true); redraw(sec); return; }
    if(key==='desk.filters.reset'){ saveDesk(sec,{launcherFilters:{}}); return; }
    if(key.startsWith('py.')&&['capture_enabled','expansion_enabled'].includes(key.slice(3))){ savePy(sec,{[key.slice(3)]:on}); return; }
    if(key==='py.resume'){ savePy(sec,{capture_pause:'off'}); return; }
    if(key==='py.capture_pause'||key==='py.panel_default_filter'){ savePy(sec,{[key.slice(3)]:el.dataset.sv}); return; }
    // A tick in the installed apps saves at once (1.0.190 toggleSkipApp). The pane is drawn again with the app where it
    // now stands in the list, and the focus goes with it.
    if(key==='py.skip.app'){ const id=el.dataset.v, low=id.toLowerCase(), next=((SR.py&&SR.py.skip_bundle_ids)||[]).filter(x=>x.toLowerCase()!==low); if(el.getAttribute('aria-checked')!=='true') next.push(id);
      const parsed=GD.parseSkipList(next.join('\n')); if(parsed.error){ say(sec,parsed.error,true); return; }
      await savePy(sec,{skip_bundle_ids:parsed.ids}); const row=$$('#v-settings [data-sk="py.skip.app"]').find(r=>r.dataset.v===id); if(row){ row.focus({preventScroll:true}); row.scrollIntoView({block:'nearest'}); } return; }
    if(/^py\.skip\.(open|add|rm)$/.test(key)){ const cur=(SR.py&&SR.py.skip_bundle_ids)||[], base='py.skip';
      if(key.endsWith('.open')){ SR.adding=base; redraw(sec); const i=$(`#v-settings [data-sk="${base}.new"]`); i&&i.focus(); return; }
      const next=key.endsWith('.rm')?cur.filter(x=>x!==el.dataset.v):[...cur,($(`#v-settings [data-sk="${base}.new"]`)||{}).value||''];
      const parsed=GD.parseSkipList(next.join('\n')); if(parsed.error){ say(sec,parsed.error,true); return; }
      SR.adding=null; savePy(sec,{skip_bundle_ids:parsed.ids}); return; }
    if(key.startsWith('sc.')){ SR.rec=key; say(sec,'Press the combination to use. It needs a modifier key.'); redraw(sec); return; }
    if(key==='cb.enabled'){ const s=SR.cb.sources||{}; const u={enabled:on}; if(on&&!s.shortcut&&!s.folder&&!s.clipboard) u.sources={folder:true}; saveCb(sec,u); return; }
    if(['cb.folder','cb.shortcut','cb.clipboard'].includes(key)){ saveCb(sec,{sources:{[key.slice(3)]:on}}); return; }
    if(key==='cb.trimCopiedText'){ saveCb(sec,{trimCopiedText:on}); return; }
    if(['cb.maskFaces','cb.maskBarcodes','cb.maskNew'].includes(key)){ saveCb(sec,{privacy:{[key.slice(3)]:on}}); return; }
    if(key==='cb.corner'){ saveCb(sec,{corner:el.dataset.v}); return; }
    if(key==='quick.desktops'){ try{ await f('quick_controls_set_tool',{tool:'desktops',enabled:on}); say(sec,''); }catch(e){ say(sec,errText(e,'That change could not be saved.'),true); } await readQuick(); redraw(sec); return; }
    if(key==='clip.copy'){ const c=(SR.clips||[])[Number(el.dataset.ix)]; if(c) try{ await resultCopy(String(c.text_content||'')); toast('Copied'); }catch(_){ toast('Could not copy to clipboard.'); } return; }
  }
  async function macChange(key,x){
    const sec=st.sset;
    if(key.startsWith('st.')&&ST_CH[key.slice(3)]){ const k=key.slice(3); saveStorage({[k]:typeof ST_DEF[k]==='number'?Number(x.value):x.value}); return; }
    if(key==='py.retention'){ const a=$('#v-settings [aria-label="Keep up to"]'), b=$('#v-settings [aria-label="Keep for"]'), r=GD.parseRetention(a.value,b.value); if(r.error) return; savePy(sec,{retention_clips:r.clips,retention_days:r.days}); return; }
    if(key==='desk.quickPasswordLength'){ const n=x.valueAsNumber; if(!Number.isInteger(n)||n<8||n>128) return; saveDesk(sec,{quickPasswordLength:n}); return; }
    if(key==='desk.quickPasswordSymbols'){ const v=x.value, ok=[...v].every(ch=>{ const c=ch.codePointAt(0); return (c>=33&&c<=47)||(c>=58&&c<=64)||(c>=91&&c<=96)||(c>=123&&c<=126); });
      if(v.length>32||!ok||new Set(v).size!==v.length){ say(sec,'Use up to 32 unique ASCII punctuation characters.',true); return; } saveDesk(sec,{quickPasswordSymbols:v}); return; }
    if(key==='desk.windowGap'){ const n=Number(x.value); if(!Number.isInteger(n)||n<0||n>64) return; saveDesk(sec,{windowGap:n}); return; }
    if(key==='shot.shortcut'){ try{ await native()('screenshot_shortcut_configure',{choice:Number(x.value)}); localStorage.setItem('officekit.screenshot-shortcut',x.value); say(sec,''); }
      catch(e){ say(sec,errText(e,'That change could not be saved. Nothing was changed.'),true); } redraw(sec); return; }
    if(key==='cb.autoAction'){ saveCb(sec,{autoAction:autoFrom(x.value)}); return; }
    if(key==='cb.closeAfterSeconds'||key==='cb.keepOriginalsDays'){ saveCb(sec,{[key.slice(3)]:Number(x.value)}); return; }
    if(key==='cb.maskStyle'){ if(MASK.some(([style])=>style===x.value)) saveCb(sec,{privacy:{maskStyle:x.value}}); return; } // 1.0.190: only one of its four styles is sent
  }
  // Recording a global shortcut (1.0.190 onCaptureKey).
  async function recordKey(e){
    const key=SR.rec, sec=st.sset;
    const codes=OfficeKitDictationCode.KEYCODES, keyCode=codes[e.code]; SR.rec=null;
    if(!Number.isInteger(keyCode)){ say(sec,'That key is not supported. Try a letter, number or F-key.'); redraw(sec); return; }
    const sc={keyCode,modifierMask:(e.ctrlKey?1:0)|(e.altKey?2:0)|(e.shiftKey?4:0)|(e.metaKey?8:0)}, action=key.slice(3);
    if(action.startsWith('launcher.filter.')) await saveDesk(sec,{launcherFilters:{...(ds().launcherFilters||{}),[action.slice(16)]:sc}});
    else await saveDesk(sec,{shortcuts:{...ds().shortcuts,[action]:sc}});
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
    paintStatus(sec); if(sec==='general') setupChip();
    if(!SR.loaded[sec]&&unlocked()&&PANE[sec]&&PANE[sec].load){ SR.loaded[sec]=true; SR.loading[sec]=Promise.resolve(PANE[sec].load()).catch(()=>{}).then(()=>redraw(sec)); }
    return r;
  };
  // 1.0.190 opened Settings on the last category used.
  try{ const last=localStorage.getItem(LAST_KEY); if(last&&SET[last]) st.sset=last; }catch(_){ /* General */ }
  // "Read from macOS each time you open Settings": leaving Settings forgets what was read.
  const show_f=show; show=function(v){ if(v!=='settings'&&st.view==='settings') SR.loaded={}; return show_f.apply(this,arguments); };
  window.addEventListener('focus',()=>{ readPerms().then(()=>{ if(st.view==='settings'&&!SR.rec){ SR.loaded[st.sset]=false; renderSettings(st.sset); } }); });

  /* ── Theme (1.0.190 officekitApplyThemePreference): Light or Dark is kept in officekit.theme; Follow macOS removes it ── */
  const THEME_KEY='officekit.theme', ROOT=document.documentElement, DARK=matchMedia('(prefers-color-scheme: dark)');
  const themePref=()=>ROOT.dataset.themePreference||'system';
  const setTheme_f=setTheme;
  setTheme=function(t){ const pref=t==='light'||t==='dark'?t:'system'; ROOT.dataset.themePreference=pref;
    try{ if(pref==='system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY,pref); }catch(_){ /* this session only */ }
    return setTheme_f.call(this,pref==='system'?'auto':pref); };
  { let pref='system'; try{ const v=localStorage.getItem(THEME_KEY); if(v==='light'||v==='dark') pref=v; }catch(_){ /* Follow macOS */ }
    ROOT.dataset.themePreference=pref; ROOT.dataset.theme=pref==='system'?(DARK.matches?'dark':'light'):pref;
    DARK.addEventListener('change',e=>{ if(themePref()==='system') ROOT.dataset.theme=e.matches?'dark':'light'; }); }

  // The ? menu's Appearance shows the preference (Auto while following macOS), not the theme it resolved to.
  const helpMenu_f=helpMenu; helpMenu=function(){ const r=helpMenu_f.apply(this,arguments); const want=themePref()==='system'?'auto':themePref();
    $$('#helptheme [data-ht]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.ht===want)); return r; };

  /* ── ⌘K, Home search and the launcher find settings in 1.0.190's list (assets/officekit-settings-index.js) ── */
  const IDX=OfficeKitSettingsIndex;
  const idxWords=t=>String(t||'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z0-9⌘⌥⇧⌃]+/).filter(Boolean);
  // 1.0.190 score(): every typed word must match the label (6 exact, 4 prefix), a keyword (3, 2) or the help (1, 3+ letters).
  function idxScore(e,terms){ const L=idxWords(e.label), K=(e.keywords||[]).flatMap(idxWords), H=idxWords(e.help); let n=0;
    for(const t of terms){ const v=L.includes(t)?6:L.some(w=>w.startsWith(t))?4:K.includes(t)?3:K.some(w=>w.startsWith(t))?2:t.length>=3&&H.some(w=>w.startsWith(t))?1:0; if(!v) return 0; n+=v; }
    return n; }
  // No On/Off beside a result: the value is only known once its pane has been read.
  setSearch=function(q){ const terms=idxWords(String(q||'').slice(0,120)); if(!terms.length) return [];
    return IDX.settings.map((e,order)=>({e,order,s:idxScore(e,terms)})).filter(x=>x.s>0&&SET[x.e.category]).sort((a,b)=>b.s-a.s||a.order-b.order).map(({e,s})=>({label:e.label,sec:e.category,s,on:null,id:e.id})); };
  // Mac features: the list's names and help; no shortcut is shown, since the user may have changed it.
  MAC_FEATURES.length=0;
  for(const f of IDX.features) MAC_FEATURES.push([f.label,f.help,'',f.id]);
  // The row a result names: the list's label, or the row's own wording where the pane words it differently.
  const ROW_AS={'general.finder':'Open in OfficeKit','storage.frequency':'How often','storage.free-percent':'Notify me when free space is','storage.safe-gb':'…or when this much can be freed safely','storage.scope':'Scope','storage.old-downloads':'Old downloads','storage.skip-folders':'Folders to skip',
    'agents.skill-targets':'Agent skill','agents.tools.pdf':'PDF','agents.tools.image':'Images','agents.tools.calc':'Calculators and units','agents.tools.privacy':'Privacy','agents.tools.dev':'Developer and security','agents.tools.system':'System info','agents.folders':'Read from','agents.output':'Save results to',
    'clipboard.history':'Capture clipboard history','clipboard.skip-apps':'Skip these apps','screenshots.shortcut':'Take a screenshot from any app','screenshots.macos':'macOS screenshots','screenshots.officekit-shortcut':'OfficeKit capture shortcut','screenshots.corner':'Corner',
    'dictation.key':'Key','dictation.app-modes':'Per app','ergonomics.pause':'.pnow','ergonomics.posture':'Head angle','ergonomics.companion':'Where it appears',
    'clipboard.panel-filter':'Panel opens on','clipboard.keep-days':'Keep for','launcher.shortcut':'Shortcut','launcher.calculator':'Calculator','launcher.uuid':'UUID generator','launcher.password':'Password generator',
    'launcher.password-length':'Default length','launcher.password-symbols':'Allowed special characters','launcher.filter-keys':'Filter keys',
    'dictation.coach-context':'Practice context','dictation.coach-focus':'Next-session focus','dictation.coach-pace':'Pace zone','dictation.coach-placement':'HUD position','dictation.history-days':'Keep for',
    'windows.snap-drag':'Snap when dragged','windows.edge-drag':'Snap when dragged'};
  const rowTitle=r=>{ const b=r.querySelector('b'); return norm((b||r).textContent||''); };
  function findRow(want){
    if(want.startsWith('.')) return $('#v-settings '+want);
    // Rows first, then card headings (a whole card, such as Agent skill or Personal dictionary).
    const rows=[...$$('#v-settings .srow, #v-settings .checkrow, #v-settings .pk'),...$$('#v-settings .scard > h2')], ws=norm(want).replace(/\s*\(.*\)$/,'').split(/\s+/);
    for(let n=ws.length;n>0;n--){ const w=ws.slice(0,n).join(' '); if(n<ws.length&&w.length<4) break;
      const row=rows.find(r=>rowTitle(r)===w)||rows.find(r=>rowTitle(r).startsWith(w)); if(row) return row; }
    return null; }
  settingsAt=function(sec,label){
    renderSettings(sec);
    // A pane still reading this Mac draws its rows when the read ends; the row is found after that.
    Promise.resolve(SR.loading[sec]).then(()=>{ if(st.view!=='settings'||st.sset!==sec) return;
    const e=IDX.settings.find(x=>x.category===sec&&x.label===label), row=findRow((e&&ROW_AS[e.id])||label); if(!row) return;
    row.scrollIntoView({block:'center'}); row.classList.add('ps-hl'); setTimeout(()=>row.classList.toggle('ps-hl',false),2000);
    // The keyboard focus goes with it (1.0.190 focused the row's control): the row when it is the switch or box itself,
    // else its first control that can be used (of a set of choices, the chosen one); a heading stands for its card. A
    // row with nothing to press (an access already allowed, a choice that is off) takes the focus itself, so Tab
    // carries on from there and not from the top of the window.
    const usable=x=>!x.disabled&&x.getAttribute('aria-disabled')!=='true'&&x.getClientRects().length>0;
    const all=row.matches('[role=switch],[role=checkbox]')?[row]:[...(row.matches('h2')?row.closest('.scard')||row:row).querySelectorAll('select,input,textarea,button,a,[data-sk],[tabindex]:not([tabindex="-1"])')].filter(usable);
    const ctl=all.find(x=>x.getAttribute('aria-pressed')==='true'&&row.contains(x))||all[0]||row;
    if(ctl===row&&!row.hasAttribute('tabindex')) row.setAttribute('tabindex','-1');
    ctl.focus({preventScroll:true}); });
  };
  // The launcher's "open this setting" (launcher-open-setting): Settings at that row, as ⌘K opens it.
  window.OfficeKitSettingsOpen=id=>{ const e=IDX.settings.find(x=>x.id===id); if(!e||!SET[e.category]) return false;
    const go=()=>settingsAt(e.category,e.label); if(st.view==='settings') go(); else { st.sset=e.category; navTo('settings'); setTimeout(()=>{ if(st.view==='settings') go(); },260); } return true; };

  // 1.0.190's Global Launcher entry opened Settings › Launcher; the prototype's toast named a shortcut the user may have changed.
  BESPOKE.launcher=()=>renderSettings('launcher');

  /* ══ One handler for the tagged controls ══ */
  window.addEventListener('click',e=>{
    const el=e.target.closest&&e.target.closest('#v-settings [data-sk]'); if(!el||el.matches('select,input')) return;
    if(!can(st.sset)) return; // polish.js asks to activate
    if(el.matches('[data-ps-need],[aria-disabled="true"]')) return; // "Needs … access": parity-settings.js says so; nothing is saved
    e.preventDefault(); const key=el.dataset.sk;
    if(key.startsWith('dict.')||key.startsWith('coach.')) dictAct(key,el); else if(key.startsWith('erg.')) ergAct(key,el); else if(key.startsWith('ag.')) agAct(key,el); else macAct(key,el);
  },true);
  document.addEventListener('change',e=>{
    const x=e.target; if(!x.closest||!x.closest('#v-settings')||!x.dataset||!x.dataset.sk) return;
    if(!can(st.sset)) return;
    const key=x.dataset.sk;
    if(key.startsWith('dict.')||key.startsWith('coach.')) dictChange(key,x); else if(key.startsWith('erg.')) ergChange(key,x); else macChange(key,x);
  });
  // Space or Return works a tagged switch, box or corner, as a click does.
  document.addEventListener('keydown',e=>{ const t=e.target; if(SR.rec||(e.key!==' '&&e.key!=='Enter')||!t.matches||!t.matches('#v-settings [data-sk][role=switch],#v-settings [data-sk][role=checkbox],#v-settings [data-sk][role=radio]')) return;
    e.preventDefault(); e.stopPropagation(); t.click(); },true);
  // Right and Left arrow on an app tab of AI agents choose the tab beside it, round and round, as a click does (1.0.190);
  // the pane is drawn again, so the focus goes to the tab now chosen.
  document.addEventListener('keydown',e=>{ const t=e.target.closest&&e.target.closest('#v-settings [data-mcp]');
    if(!t||SR.rec||(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey) return;
    const all=Object.keys(AG_TAB), like=`#v-settings [data-mcp="${all[(all.indexOf(t.dataset.mcp)+(e.key==='ArrowRight'?1:all.length-1))%all.length]}"]`, next=$(like); if(!next) return;
    e.preventDefault(); e.stopPropagation(); next.click(); const now=$(like); now&&now.focus(); },true);
  document.addEventListener('keydown',e=>{
    if(!SR.rec) return; e.preventDefault(); e.stopImmediatePropagation();
    if(e.key==='Escape'){ const was=SR.rec; SR.rec=null; say(st.sset,was==='dict.custom'?'Shortcut capture cancelled.':'Shortcut unchanged.'); redraw(); return; }
    if(e.repeat||['Alt','Control','Meta','Shift','Fn'].includes(e.key)) return;
    if(SR.rec==='dict.custom') captureKey(e); else recordKey(e);
  },true);
  // A retry of the dictation events (1.0.190 retryNativeDictationEvents).
  window.addEventListener('click',e=>{ if(e.target.closest&&e.target.closest('#v-settings [data-ps-retry]')&&DXA) DXA.start(); },true);

  // Activating reads what a locked Mac could not.
  const setLic_s=setLic; setLic=function(){ const was=unlocked(), r=setLic_s.apply(this,arguments); if(!was&&unlocked()){ SR.loaded={}; readPerms().then(()=>pgRefresh()); readFeatures(); } return r; };
  // At start: permissions for the badge and banners, and the feature dots.
  (function boot(){ if(st.lic==='checking') return setTimeout(boot,250); readPerms().then(()=>{ if(st.view==='settings') renderSettings(st.sset); }); readFeatures(); })();
}
