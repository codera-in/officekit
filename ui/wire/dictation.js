/* ── Push-to-talk (Phase F): 1.0.190's main window started hold-to-dictate (legacy/index.html initNativeDictation) and
   finished every dictation (handleNativeDictationTranscript). The new shell does the same at start, without a page:
   it configures the saved key, selects the saved speech model, translation mode and spoken language, applies the smart
   dictation settings and the dictionary, listens to the native dictation events and turns the shortcut back on when it
   was on. Each finished dictation is cleaned and pasted through dictation_cleanup_and_paste with 1.0.190's arguments,
   saved to the transcript History and counted by Speech Coach. Every dictation command is paid: a locked Mac starts
   nothing, a Mac still checking waits, and the start runs again when the licence turns active. Transcripts are never
   logged. Settings › Dictation (ui/wire/settings.js) reads and changes the same state through OfficeKitDictation. ── */
if(OfficeKitData.source==='real'){
  const DC=OfficeKitDictationCode;
  const SPOKEN=['auto','ta','en','hi','te','ml','kn','bn','mr','gu','ur','si','ar','zh','ja','ko','fr','de','es','pt','ru','id','ms','th'];
  // The spoken languages each model can be told, as the shell takes them (spoken_language_allowed in src-tauri/src/lib.rs):
  // SPOKEN is Whisper's, SenseVoice has five, Nemotron 28, TinyASR its packs' (and no Auto-detect: 'auto' means none is chosen); every other model detects the language and is told none.
  const SPOKEN_BY={sensevoice_small:['auto','zh','yue','en','ja','ko'],
    nemotron_3_5_asr:['auto','en','es','fr','it','pt','nl','de','tr','ru','ar','hi','ja','ko','vi','uk','pl','sv','cs','nb','da','bg','fi','hr','sk','zh','hu','ro','et']};
  // TinyASR's language packs, as the shell lists them (PACKS in src-tauri/src/tinyasr_packs.rs): the pack's id in the
  // downloaded-models list, its download in MB, and its languages. One pack is one download, whichever language is chosen.
  const TINY=[
    ['tinyasr:ta-te-kn-ml',39,'ta Tamil,te Telugu,kn Kannada,ml Malayalam'],
    ['tinyasr:hi-mr-ur',32,'hi Hindi,mr Marathi,ur Urdu'],
    ['tinyasr:bn',36,'bn Bengali'],
    ['tinyasr:gu-bn-pa-si-or-as',38,'gu Gujarati,pa Punjabi,or Odia,as Assamese,si Sinhala'],
    ['tinyasr:en-ru-uk',33,'en English,ru Russian,uk Ukrainian'],
    ['tinyasr:en-es-it-pt',32,'es Spanish,it Italian,pt Portuguese'],
    ['tinyasr:fr-de',32,'fr French,de German'],
    ['tinyasr:nl-sv-no-da-is-af',38,'nl Dutch,sv Swedish,nb Norwegian (Bokmål),nn Norwegian (Nynorsk),da Danish,is Icelandic,af Afrikaans'],
    ['tinyasr:bg-sr-hr-bs-sl-mk',37,'bg Bulgarian,sr Serbian (Cyrillic),sr-Latn Serbian (Latin),hr Croatian,bs Bosnian,sl Slovenian,mk Macedonian'],
    ['tinyasr:pl-cs-sk',32,'pl Polish,cs Czech,sk Slovak'],
    ['tinyasr:ro-sq',37,'ro Romanian,sq Albanian'],
    ['tinyasr:hu-fi-et',38,'hu Hungarian,fi Finnish,et Estonian'],
    ['tinyasr:lt-lv',37,'lt Lithuanian,lv Latvian'],
    ['tinyasr:el',36,'el Greek'],
    ['tinyasr:be',37,'be Belarusian'],
    ['tinyasr:ar',31,'ar Arabic'],
    ['tinyasr:he',38,'he Hebrew'],
    ['tinyasr:fa',36,'fa Persian'],
    ['tinyasr:ku',37,'ku Kurdish (Kurmanji),ckb Kurdish (Sorani)'],
    ['tinyasr:tr-az',31,'tr Turkish,az Azerbaijani'],
    ['tinyasr:ka-hy',37,'hy Armenian,ka Georgian'],
    ['tinyasr:kk-ky',38,'kk Kazakh,ky Kyrgyz'],
    ['tinyasr:uz',34,'uz Uzbek (Latin),uz-Cyrl Uzbek (Cyrillic)'],
    ['tinyasr:tg',37,'tg Tajik'],
    ['tinyasr:tk',37,'tk Turkmen'],
    ['tinyasr:tt-ba',38,'tt Tatar,ba Bashkir'],
    ['tinyasr:mn',37,'mn Mongolian'],
    ['tinyasr:zh',37,'zh Chinese (Simplified),zh-Hant Chinese (Traditional)'],
    ['tinyasr:yue',40,'yue Cantonese'],
    ['tinyasr:ja',39,'ja Japanese'],
    ['tinyasr:ko',38,'ko Korean'],
    ['tinyasr:vi',37,'vi Vietnamese'],
    ['tinyasr:th-lo',37,'th Thai,lo Lao'],
    ['tinyasr:en-km',30,'km Khmer'],
    ['tinyasr:my',36,'my Burmese'],
    ['tinyasr:id-ms',31,'id Indonesian,ms Malay'],
    ['tinyasr:am',37,'am Amharic']
  ].map(([id,mb,list])=>Object.freeze({id,mb,languages:Object.freeze(list.split(',').map(l=>Object.freeze([l.slice(0,l.indexOf(' ')),l.slice(l.indexOf(' ')+1)])))}));
  SPOKEN_BY.tinyasr=['auto',...TINY.flatMap(p=>p.languages.map(l=>l[0]))];
  const tinyPack=lang=>TINY.find(p=>p.languages.some(l=>l[0]===lang))||null;
  const spokenFor=id=>String(id).startsWith('whisper_')?SPOKEN:Object.hasOwn(SPOKEN_BY,String(id))?SPOKEN_BY[id]:['auto'];
  const KEY_LABELS={fn:'Fn',left_option:'Left Option',right_option:'Right Option',left_control:'Left Control',right_control:'Right Control',left_command:'Left Command',right_command:'Right Command',left_shift:'Left Shift',right_shift:'Right Shift',custom:'Custom shortcut'};
  const native=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const ls=()=>{ try{ return window.localStorage; }catch(_){ return null; } };
  const get=k=>{ try{ return ls().getItem(k); }catch(_){ return null; } };
  const put=(k,v)=>{ try{ if(v===null) ls().removeItem(k); else ls().setItem(k,v); }catch(_){ /* the native side keeps working */ } };
  const errText=(e,fallback)=>typeof e==='string'&&e?e:(e&&e.message)||fallback;
  const make=fn=>{ try{ return fn(ls()); }catch(_){ return null; } };
  const S={dict:make(DC.dictionary),sugg:make(DC.suggestions),smart:make(DC.smart),modes:make(DC.appModes)};
  const DX={started:false,starting:false,ready:false,restoring:false,listening:false,down:'',seq:0,poll:0,
    hotkey:null,model:null,mic:null,acc:null,mode:'transcribe',lang:'auto',modelPref:false,modeInit:false,status:'',err:false,preview:'',finished:0};
  const listeners=new Set();
  // What the Voice Transcription page shows of push-to-talk (1.0.190 #dictation-live-transcript and
  // #dictation-transcript-status): the words while the key is held, then what became of the paste. An error is the popup only.
  const LIVE='Live preview updating on this Mac; final text is pasted when you release the shortcut.';
  const shown=()=>({live:DX.preview,text:DX.preview?LIVE:DX.err?'':DX.status});
  const changed=()=>{ listeners.forEach(fn=>{ try{ fn(); }catch(_){ /* a listener never stops dictation */ } });
    try{ const h=window.OfficeKitAudioHistory; if(h&&typeof h.pushToTalk==='function') h.pushToTalk(); }catch(_){ /* the page is only a view */ } };
  // 1.0.190 setDictationStatus: an error is also an error toast with Report bug (there is no dictation page).
  const say=(text,err=false)=>{ DX.status=String(text||''); DX.err=!!err; changed(); if(err&&window.OfficeKitToastError) window.OfficeKitToastError(DX.status); };
  const entries=()=>{ try{ return S.dict?S.dict.list():[]; }catch(_){ return []; } };
  const prefs=()=>{ try{ return S.smart?S.smart.all():null; }catch(_){ return null; } };

  // 1.0.190 dictationLanguageHint: the chosen spoken language, else English for the English-only Parakeet models.
  const languageHint=()=>DX.lang&&DX.lang!=='auto'?DX.lang:['parakeet_v2','parakeet_unified_en'].includes(get('officekit.dictation.model'))?'en':undefined;
  const nativeModes=()=>{ try{ return S.modes?S.modes.nativeModes():{}; }catch(_){ return {}; } };
  function rememberApp(app){ const p=prefs(); if(!S.modes||!app||!p||!p.appContext) return; try{ S.modes.remember(app.bundle_id,app.name); }catch(_){ /* only a convenience */ } }
  const syncVocabulary=()=>{ const f=native(); if(f) Promise.resolve(f('dictation_set_vocabulary',{terms:DC.vocabulary(entries())})).catch(()=>{}); };
  const hist=()=>window.OfficeKitAudioHistory||null;
  const save=(text,steps)=>{ const h=hist(); return h?h.save(text,'push-to-talk',steps):false; };

  /* ══ The native options (1.0.190 applyDictation*Option): each returns whether the native side took it ══ */
  async function apply(name){
    const f=native(), p=prefs(); if(!f||!p) return true;
    const call={context:['dictation_set_context_options',{appContext:p.appContext,fieldText:p.fieldText}],speed:['dictation_set_streaming_commit',{enabled:p.fasterResults}],
      mic:['dictation_set_mic_ready',{readySound:p.readySound,keepSeconds:p.keepMicReadySeconds}],raw:['dictation_set_raw_audio',{enabled:p.rawAudio}]}[name];
    try{ await f(call[0],call[1]); return true; }catch(_){ return false; }
  }
  const applyAll=async()=>{ for(const n of ['context','speed','mic','raw']) await apply(n); };

  /* ══ The key (1.0.190 initNativeDictation, refreshDictationHotkeyStatus, restoreDictationHotkeyIfRequested) ══ */
  async function configureSavedKey(f){
    const stored=get('officekit.dictation.hotkey'), key=Object.hasOwn(KEY_LABELS,stored)?stored:'left_option';
    try{
      if(key==='custom'){ const b=DC.customHotkey();
        if(b) await f('dictation_hotkey_configure_custom',b); else { put('officekit.dictation.hotkey',null); await f('dictation_hotkey_configure',{key:'left_option'}); } }
      else await f('dictation_hotkey_configure',{key});
    }catch(_){ /* 1.0.190 showed Left Option and went on */ }
  }
  async function refreshHotkey(){ const f=native(); if(!f) return null;
    try{ DX.hotkey=await f('dictation_hotkey_status'); }catch(e){ DX.hotkey=null; say(errText(e,'Shortcut check failed.'),true); }
    changed(); return DX.hotkey; }
  async function refreshPermissions(){ const f=native(); if(!f) return;
    const [mic,acc]=await Promise.all(['dictation_microphone_permission','dictation_accessibility_permission'].map(c=>Promise.resolve(f(c)).catch(()=>null)));
    DX.mic=mic; DX.acc=acc; changed(); }
  async function restoreHotkey(){
    const f=native(); if(!f||!DX.ready||DX.restoring) return;
    const pref=make(DC.hotkeyPref); if(!pref||!pref.shouldEnable()) return;
    DX.restoring=true;
    try{
      const [model,mic,acc,cur]=await Promise.all(['dictation_model_status','dictation_microphone_permission','dictation_accessibility_permission','dictation_hotkey_status'].map(c=>f(c)));
      if(cur.state!=='disabled'||!['installed','ready'].includes(model.state)||mic.permission!=='granted'||acc.permission!=='granted') return;
      // Off may be chosen while these calls run; the saved choice is read again before and after turning it on.
      if(!pref.shouldEnable()) return;
      await f('dictation_hotkey_enable'); if(!pref.shouldEnable()) await f('dictation_hotkey_disable');
      await refreshHotkey();
    }catch(e){ say(errText(e,'The saved shortcut could not be restored.'),true); }
    finally{ DX.restoring=false; }
  }

  /* ══ The model (1.0.190 refreshDictationModelStatus without its page) ══ */
  async function refreshModel(){
    const f=native(); if(!f) return null;
    try{
      let status=await f('dictation_model_status');
      if(!DX.modelPref){ DX.modelPref=true; let want=get('officekit.dictation.model');
        // Settings and setup save the choice in the app's own settings; local storage may hold an older one.
        try{ want=((await f('app_settings_status'))||{}).modelId||want; }catch(_){ /* the older one */ }
        if(Object.hasOwn(DC.MODELS,want)&&want!==status.model_id) status=await f('dictation_model_select',{modelId:want}); }
      // The native side drops the language and translation on every switch (setup, Settings), so both are applied again.
      if(status.model_id&&status.model_id!==DX.lastModel){ DX.lastModel=status.model_id; DX.modeInit=false; DX.mode='transcribe'; DX.lang='auto';
        try{ localStorage.setItem('officekit.dictation.model',status.model_id); }catch(_){ /* the native choice is in force */ } }
      if(!DX.modeInit){ DX.modeInit=true;
        if(get('officekit.dictation.mode')==='translate_english'&&DC.MODELS[status.model_id]&&DC.MODELS[status.model_id].translateEnglish){
          DX.mode='translate_english'; try{ await f('dictation_set_translation_mode',{enabled:true}); }catch(_){ DX.mode='transcribe'; } }
        // The saved language goes to a model that takes it; one the model does not take is never sent, and Auto-detect shows.
        const langs=spokenFor(status.model_id), lang=get('officekit.dictation.language');
        if(langs.length>1&&lang&&langs.includes(lang)){ try{ DX.lang=(await f('dictation_set_spoken_language',{language:lang}))||'auto'; }catch(_){ DX.lang='auto'; }
          // Which TinyASR pack is wanted, and so whether it is on this Mac, follows from the language just told.
          if(status.model_id==='tinyasr') status=await f('dictation_model_status'); } }
      if(!spokenFor(status.model_id).includes(DX.lang)) DX.lang='auto';
      if(!(DC.MODELS[status.model_id]||{}).translateEnglish&&DX.mode==='translate_english') DX.mode='transcribe';
      DX.model=status;
      if(status.state==='preparing'&&!DX.poll) DX.poll=setInterval(()=>refreshModel().catch(()=>{}),1000);
      else if(status.state!=='preparing'&&DX.poll){ clearInterval(DX.poll); DX.poll=0; }
      // A model that is on this Mac reads "installed" until its first use, so that counts as much as "ready".
      if(['installed','ready'].includes(status.state)) restoreIfWaiting();
      changed(); return status;
    }catch(e){ DX.model={state:'error',message:errText(e,'The speech model could not be checked.')}; changed(); return null; }
  }

  /* ══ A finished dictation (1.0.190 handleNativeDictationTranscript) ══ */
  async function onTranscript(p){
    const f=native();
    if(!f||!p||typeof p.text!=='string'||!Number.isFinite(p.audio_duration_seconds)) return;
    const seq=++DX.seq, translated=typeof p.translated_text==='string'&&p.translated_text.trim();
    DX.preview=''; DX.finished++; // Settings reads the saved recordings again on this count (1.0.190 refreshDictationRawAudioStatus)
    say('Cleaning transcript locally…');
    try{
      const list=entries(), p2=prefs()||{};
      const result=await f('dictation_cleanup_and_paste',{text:translated?p.translated_text:p.text,audioDurationSeconds:p.audio_duration_seconds,captureGeneration:p.capture_generation,
        dictionary:Object.fromEntries(list.filter(e=>e.source).map(e=>[e.source,e.replacement])),mode:p2.smartCleanup?'smart':'rules',language:languageHint(),
        words:DC.words(list),fixGrammar:p2.fixGrammar===true,appModes:nativeModes()});
      if(seq!==DX.seq) return;
      rememberApp(result.app);
      save(result.text,DC.steps(p,result));
      const d=result.delivery_status;
      say(d==='target-changed-clipboard-retained'?'The target app changed. Your complete transcript is on the clipboard; paste it at the intended cursor.'
        // 1.0.190 said "preserved here": its page held the transcript. The new window keeps it in History.
        :d==='permission-required-transcript-retained'?'Paste permission is required. Your complete transcript is kept in History.'
        :d==='paste-failed-transcript-retained'?'Paste failed. Your complete transcript is kept in History; copy it from there.'
        :'Paste requested. The complete transcript remains on the clipboard if the target app needs more time.');
    }catch(e){
      if(seq!==DX.seq) return;
      if(String(e&&e.message||e).includes('Dictation cancelled')){ save(p.text,DC.failure('cancelled','Dictation cancelled',p)); say(translated?'Translation paste cancelled; both results are preserved.':'Dictation cancelled.'); return; }
      save(p.text,DC.failure('cleanup-failed',errText(e,''),p)); say(errText(e,'Local dictation failed. Try again.'),true);
    }
  }
  // 1.0.190 handleSpeechCoachTranscript: a dictation counts as a Speech Coach session while the coach is on.
  async function onCoachTranscript(p){
    const f=native(), c=p&&p.capture; if(!f||!p||typeof p.text!=='string'||!c||!Number.isFinite(c.speech_seconds)) return;
    try{
      const cur=await f('speech_coach_status'); if(!cur||!cur.settings||!cur.settings.enabled||cur.settings.paused) return;
      await f('speech_coach_record_session',{input:{text:p.text,durationSeconds:Math.max(0,Math.floor(c.recorded_seconds||0)),speechSeconds:Math.max(0,Math.floor(c.speech_seconds||0)),
        captureGeneration:p.capture_generation,pitchMedianHz:p.speech_coach_metrics&&p.speech_coach_metrics.pitch_median_hz,pitchRangeHz:p.speech_coach_metrics&&p.speech_coach_metrics.pitch_range_hz}});
      const h=hist(); if(h) h.coach();
    }catch(_){ /* 1.0.190 ignored a coach failure */ }
  }
  // 1.0.190 handleNativeDictationPreview: the words so far, while the key is held. Kept in memory for the page only;
  // never saved, pasted or logged. A new dictation's first words take the last outcome away.
  const onPreview=p=>{ const text=p&&p.text; if(typeof text!=='string'||!text.trim()) return;
    if(!DX.preview){ DX.status=''; DX.err=false; } DX.preview=text.slice(0,262144); changed(); };
  const endPreview=()=>{ if(DX.preview){ DX.preview=''; changed(); } };
  const onAttemptFailed=p=>{ endPreview(); if(p&&typeof p.message==='string') save('',DC.failure(String(p.kind),p.message,p)); };
  const onError=p=>{ DX.preview=''; const model=p&&p.speech_model===true&&typeof p.message==='string'; say(typeof p==='string'?p:model?p.message:'Local dictation failed. Try again.',true); };

  // 1.0.190 createDictationEventListenerManager.connect: all or nothing, so a half-connected window never pastes twice.
  async function connect(){
    const listen=window.__TAURI__&&window.__TAURI__.event&&window.__TAURI__.event.listen;
    if(typeof listen!=='function') return {ok:false,event:'Tauri event API'};
    if(DX.listening) return {ok:true};
    const done=[];
    for(const [name,fn] of [['dictation-transcript',onTranscript],['dictation-transcript',onCoachTranscript],['dictation-error',onError],['dictation-attempt-failed',onAttemptFailed],['dictation-hotkey-state',()=>refreshHotkey()],['dictation-preview',onPreview]]){
      try{ const un=await listen(name,e=>fn(e&&e.payload)); if(typeof un!=='function') throw Error('Invalid event unsubscriber'); done.push(un); }
      catch(_){ for(const un of done.reverse()){ try{ await un(); }catch(_){ /* already gone */ } } return {ok:false,event:name}; }
    }
    DX.listening=true; return {ok:true};
  }

  async function start(){
    const f=native(); if(!f||DX.starting||!unlocked()) return;
    DX.starting=true;
    try{
      if(!DX.started){ await configureSavedKey(f); }
      await refreshModel();
      await Promise.all([refreshPermissions(),refreshHotkey()]);
      await applyAll(); syncVocabulary();
      const c=await connect();
      if(!c.ok){ DX.down=c.event; say('Dictation controls are not connected yet. You can retry without restarting OfficeKit.',true); return; }
      DX.down=''; DX.started=true; DX.ready=true;
      await restoreHotkey();
    }finally{ DX.starting=false; changed(); }
  }
  /* ══ A shortcut that was switched on before access was allowed (1.0.190 refreshDictationPermissionsOnFocus and the
     restore after a permission request): it is turned on when the window comes back from System Settings, and when
     Settings or an audio page reads the permission as granted. Nothing is asked for a shortcut nobody switched on. ══ */
  const waiting=()=>{ const pref=make(DC.hotkeyPref); return !!native()&&DX.ready&&!!pref&&pref.shouldEnable()&&!(DX.hotkey&&DX.hotkey.state!=='disabled'); };
  const restoreIfWaiting=()=>waiting()?restoreHotkey():Promise.resolve();
  let focusBusy=false;
  function onFocus(){
    if(focusBusy||(typeof document!=='undefined'&&document.visibilityState==='hidden')||!waiting()) return;
    focusBusy=true; // System Settings hands focus back a moment before macOS reports the new answer
    setTimeout(async()=>{ try{ await refreshPermissions(); await restoreHotkey(); }catch(_){ /* the next focus tries again */ }finally{ focusBusy=false; } },150);
  }
  if(typeof window.addEventListener==='function'){ window.addEventListener('focus',onFocus); if(typeof document!=='undefined') document.addEventListener('visibilitychange',onFocus); }

  // The licence: start once it is active (1.0.190 sent the paid commands again on officekit-license-active).
  const setLic_dx=setLic; setLic=function(v){ const was=unlocked(), r=setLic_dx.apply(this,arguments); if(!was&&unlocked()) start(); return r; };
  (function boot(){ if(st.lic==='checking') return setTimeout(boot,250); if(unlocked()&&!DX.started) start(); })(); // the licence turning active may have started it already

  window.OfficeKitDictation=Object.freeze({state:DX,stores:S,start,refreshHotkey,refreshModel,refreshPermissions,restoreHotkey,restoreIfWaiting,apply,syncVocabulary,say,shown,
    entries,prefs,SPOKEN,spokenFor,TINY,tinyPack,KEY_LABELS,on:fn=>{ listeners.add(fn); return ()=>listeners.delete(fn); }});
}
