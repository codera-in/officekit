/* ── Audio (Phase D6): Voice Transcription, Meeting Notes and Speech Coach run on 1.0.190's flows (legacy/index.html
   toggleMeetingRecording, the dictation-meeting-* events, transcribeDictationAudioFile, processMeetingNotes,
   saveMeetingNotes, the transcript History, refreshSpeechCoachNotes) and model (OfficeKitAudioCode: the History store, the
   steps helpers, assets/officekit-audio-tools.js and the saved-meeting card), in the prototype's markup. Recording,
   file transcription, permissions and the speech model are the native commands 1.0.190 called; the notes come from
   POST /api/dictate/format-notes. Transcripts stay where 1.0.190 kept them (this Mac's History store, the record store's
   saved meeting notes) and are never logged. Every command here is paid: a locked Mac reads nothing native and asks to
   activate first. One recording at a time; leaving the page does not stop it, and Quit asks while it runs. ── */
if(OfficeKitData.source==='real'){
  const AC=OfficeKitAudioCode, AU=AC.audio;
  const native=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const errText=(e,fallback)=>typeof e==='string'&&e?e:(e&&e.message)||fallback;
  const isLicence=e=>String(e&&e.message||e).includes('license_required');
  const VIEW={dictation:'voice','meeting-notes':'meeting','speech-coach':'coach'};
  const TOOL={voice:'voice_transcription',meeting:'meeting_notes',coach:'speech_coach'};
  const PANEL={voice:{Record:'record','Transcribe a file':'file',History:'history'},meeting:{Record:'record','Import a recording':'import','Saved meetings':'saved'},coach:{Overview:'overview',Sessions:'sessions'}};
  const viewOf=()=>st.view==='tool'&&st.spec?VIEW[st.spec.custom]||null:null;
  // Redraws the open audio page only; reading this Mac's state happens when a page opens, a tab changes or the window gains focus.
  const paint=()=>{ if(viewOf()&&PG.redraw&&PG.redrawSpec===st.spec) PG.redraw(); };
  const day=()=>new Date().toISOString().slice(0,10);
  const words=s=>AC.wordCount(s);
  const ask=(t,label,fn)=>{ if(gate(label,toolIcon(t),()=>{ openTool(t.id,true); fn(); })) fn(); };

  const A={native:null,reading:false,poll:0,rec:null,calendar:null,pendingCoach:null,coaching:null,coachingLoading:null,
    voice:{result:null,fileBusy:false,fileMsg:'',fileTone:'',recErr:'',msg:'',tone:'',copied:false,busy:false},
    meeting:{result:null,fileBusy:false,fileMsg:'',fileTone:'',recErr:'',msg:'',tone:'',copied:false,busy:false,source:'dual',seq:0},
    coach:{status:null,notes:[],rules:[],loaded:false,loading:false,msg:'',practice:false,busy:false},
    hist:{msg:'',tone:'',fb:{}}};
  const say=(view,msg,tone='')=>{ A[view].msg=msg; A[view].tone=tone; };

  /* ══ Stores: 1.0.190's transcript History (officekit.dictation.history.v1) and the record store's saved meeting notes ══ */
  let HS=null; try{ HS=AC.history(window.localStorage); }catch(_){ HS=null; }
  let REC=null; try{ REC=OfficeKitRecords.create(window.localStorage,()=>crypto.randomUUID(),()=>new Date().toISOString()); }catch(_){ REC=null; }
  const histList=()=>{ try{ return HS?HS.list():[]; }catch(e){ A.hist.msg=e.message; A.hist.tone='bad'; return []; } };
  const histPolicy=()=>{ try{ return HS?HS.retention():{enabled:false,days:30}; }catch(_){ return {enabled:false,days:30}; } };
  // The ⌘⌥V panel's Dictation tab reads these from memory (1.0.190 syncDictationPanel); never the clipboard database.
  function syncPanel(){ const f=native(); if(!f||!unlocked()) return;
    const items=histList().filter(e=>typeof e.text==='string'&&e.text.trim()).slice(0,50).map(e=>({id:String(e.id),text:e.text,createdAt:Date.parse(e.createdAt)||0}));
    Promise.resolve(f('global_panel_set_dictations',{items})).catch(()=>{}); }
  // Returns the saved entry's id, or false when it could not be saved (1.0.190 saveDictationHistory).
  function saveHistory(text,source,steps,extra){
    try{ if(!HS) throw Error('Transcript history is unavailable in this window.');
      const list=extra===undefined?HS.add(text,source,steps):HS.add(text,source,steps,extra); syncPanel(); return (list&&list[0]&&list[0].id)||true; }
    catch(e){ A.hist.msg=e.message; A.hist.tone='bad'; return false; }
  }
  const savedMeetings=()=>{ try{ const l=REC&&REC.read(); return l&&l.ok?l.state.savedResults.filter(x=>x.kind==='meeting-notes'):[]; }catch(_){ return []; } };
  const meetingTitle=()=>A.calendar&&A.calendar.title?A.calendar.title:`Meeting notes · ${new Date().toLocaleDateString()}`;
  // 1.0.190 saveMeetingNotes: only the Markdown is kept (never the transcript or audio); an edit replaces the earlier copy.
  function saveMeetingNotes(r){
    const markdown=r.notes||''; if(!markdown.trim()||markdown.length>262144||!REC) return null;
    const loaded=REC.read(); if(!loaded||!loaded.ok){ say('meeting','Could not save these notes. Your edited notes are unchanged.','bad'); return null; }
    const same=loaded.state.savedResults.find(x=>x.kind==='meeting-notes'&&x.result&&x.result.markdown===markdown); if(same) return same.id;
    const createdAt=new Date().toISOString(), title=(r.title||meetingTitle()).trim().slice(0,120);
    // 1.0.190 also sent inputs.coachSessionId, but its store (ui/data/records.js, unchanged) refuses any meeting-notes inputs,
    // so a coached meeting never saved there. Saving with none keeps the notes; the Coaching tab lasts while the result is open.
    const saved=REC.saveResultSnapshot({kind:'meeting-notes',toolId:'dictate_stt',title,createdAt,inputs:{},result:{markdown}});
    if(!saved.ok){ say('meeting','Could not save these notes. Your edited notes are unchanged.','bad'); return null; }
    if(r.snapshotId&&r.snapshotId!==saved.snapshot.id) REC.deleteSavedResult(r.snapshotId);
    return saved.snapshot.id;
  }
  function notesReady(){ const r=A.meeting.result; if(!r) return; const id=saveMeetingNotes(r); if(id){ r.snapshotId=id; r.title=r.title||meetingTitle(); } }

  /* ══ This Mac's speech setup (assets/officekit-audio-tools.js readNative) ══ */
  async function readNative(view,t){
    const f=native(); if(!f){ A.native={desktop:false}; paint(); return; }
    if(!canRun(t)||A.reading) return; A.reading=true;
    const safe=async(c,a)=>{ try{ return await f(c,a); }catch(_){ return null; } };
    try{
      const [model,mic,acc,screen,hotkey,coach,quick]=await Promise.all([safe('dictation_model_status'),safe('dictation_microphone_permission'),safe('dictation_accessibility_permission'),
        view==='meeting'?safe('dictation_screen_recording_permission'):null,safe('dictation_hotkey_status'),view==='coach'?safe('speech_coach_status'):null,view==='coach'?safe('quick_controls_status'):null]);
      A.native={desktop:true,model:model&&typeof model==='object'?{state:model.state,model:model.model,message:model.message,progress:model.progress}:null,
        microphone:(mic&&mic.permission)||'unknown',inputMissing:!!mic&&mic.permission==='granted'&&mic.input_available===false,accessibility:(acc&&acc.permission)||'unknown',
        screen:(screen&&screen.permission)||(A.native&&A.native.screen)||'unknown',source:A.meeting.source,
        hotkey:{on:!!hotkey&&!!hotkey.state&&hotkey.state!=='disabled',label:AC.hotkeyLabel(hotkey&&hotkey.key,hotkey&&hotkey.custom_binding)},
        coach:coach&&coach.settings?{enabled:!!coach.settings.enabled,paused:!!coach.settings.paused}:(A.native&&A.native.coach)||null};
      if(quick&&typeof quick.listenIn==='boolean') A.coach.practice=quick.listenIn;
      if(view==='meeting'){ const s=await safe('ergonomics_get_state'), ev=s&&s.calendar&&s.calendar.selectedEvent;
        A.calendar=ev&&typeof ev.title==='string'&&ev.title.trim()?{title:ev.title.trim().slice(0,100),start:Number(ev.start)}:null; }
    }finally{ A.reading=false; }
    paint(); schedulePoll(view,t);
  }
  // While a setup step is open, re-read every 2 s so a download or an Allow in System Settings shows without a click.
  function schedulePoll(view,t){
    clearTimeout(A.poll); const panel=panelOf(view);
    const steps=AU.setupSteps(view,panel,A.native), preparing=A.native&&A.native.model&&A.native.model.state==='preparing';
    if(!steps.some(s=>s.required&&!s.done)&&!preparing) return;
    A.poll=setTimeout(()=>{ if(viewOf()===view&&!document.hidden) readNative(view,BYID[TOOL[view]]); },preparing?1000:2000);
  }
  const panelOf=view=>{ const s=SPECS[TOOL[view]]; const tab=s&&tstate(s).tab; return PANEL[view][tab]||Object.values(PANEL[view])[0]; };
  window.addEventListener('focus',()=>{ const v=viewOf(); if(v) readNative(v,BYID[TOOL[v]]); });

  /* ══ The recorder: one at a time across Voice Transcription and Meeting Notes (1.0.190 toggleMeetingRecording) ══ */
  const quitFlag=on=>OfficeKitMenuFeed.setRecording(on);
  const card=AC.card.create({invoke:(c,a)=>native()(c,a),onScreen:()=>document.hasFocus()&&!document.hidden&&viewOf()==='meeting',
    handlers:{'open-notes':()=>openResult('notes'),'open-transcript':()=>openResult('transcript'),'open-coaching':()=>openResult('coaching'),'open-recorder':()=>openResult(null),
      copy:()=>{ const r=A.meeting.result, text=r&&r.notes||''; if(!text.trim()) return undefined; return Promise.resolve(native()('result_copy_text',{text})).catch(()=>{}); },
      retry:()=>{ makeNotes(); }}});
  function openResult(tab){ if(tab&&A.meeting.result) A.meeting.result.tab=tab; if(BYID.meeting_notes) openToolNav('meeting_notes'); }
  window.OfficeKitMeetingAct=payload=>card.act(payload);

  function startRec(owner,source){
    card.reset(); A.rec={owner,source,seconds:0,draft:'',translation:'',stopping:false};
    A[owner].result=null; A[owner].recErr=''; A[owner].msg=''; quitFlag(true);
  }
  async function toggle(view){
    const f=native(), V=A[view]; if(!f||V.busy) return;
    V.busy=true; V.recErr=''; paint();
    try{
      if(!A.rec){ const source=view==='meeting'?A.meeting.source:'microphone';
        await f('dictation_meeting_record_start',{source}); startRec(view,source); }
      else if(A.rec.owner===view&&!A.rec.stopping){ // The "stopped" event can arrive before the command returns; it has already cleared the recording then.
        await f('dictation_meeting_record_stop'); if(A.rec) A.rec.stopping=true; quitFlag(false); }
    }catch(e){ V.recErr=errText(e,'Recording failed.'); }
    finally{ V.busy=false; paint(); }
  }
  async function bindRecorder(){
    const listen=window.__TAURI__&&window.__TAURI__.event&&window.__TAURI__.event.listen; if(typeof listen!=='function') return;
    const on=(name,fn)=>Promise.resolve(listen(name,e=>fn(e&&e.payload))).catch(()=>{});
    // A recording started outside the page (the reminder's Record, Quick controls, the launcher) is a meeting.
    await on('dictation-meeting-started',p=>{ card.reset(); if(A.rec) return; startRec('meeting',p&&p.source==='dual'?'dual':'microphone'); paint(); });
    await on('dictation-meeting-chunk',p=>{ if(!A.rec||!p||typeof p.text!=='string'||!p.text.trim()) return;
      A.rec.draft=A.rec.draft?`${A.rec.draft} ${p.text.trim()}`:p.text.trim();
      const tr=typeof p.translated_text==='string'?p.translated_text.trim():''; if(tr) A.rec.translation=A.rec.translation?`${A.rec.translation} ${tr}`:tr;
      const live=$('#v-tool [data-audlive]'); if(live) live.textContent=A.rec.draft; });
    await on('dictation-meeting-progress',p=>{ if(!p||!Number.isFinite(p.duration_seconds)) return; if(A.rec) A.rec.seconds=p.duration_seconds; card.progress(p.duration_seconds);
      const tm=$('#v-tool [data-audtimer]'); if(tm) tm.textContent=AU.clockText(p.duration_seconds); });
    await on('dictation-meeting-stopping',()=>{ if((A.rec?A.rec.owner:'meeting')==='meeting') card.stopping(A.calendar?A.calendar.title:''); });
    await on('dictation-meeting-stopped',p=>{
      const r=A.rec||{owner:viewOf()==='meeting'?'meeting':'voice',draft:'',translation:'',seconds:0}, owner=r.owner;
      const seconds=p&&Number.isFinite(p.duration_seconds)?p.duration_seconds:r.seconds, text=r.draft.trim(), translation=r.translation.trim();
      A.rec=null; quitFlag(false);
      let historyId=null;
      if(text) historyId=saveHistory(text,'meeting',undefined,owner==='voice'?{tool:'voice'}:undefined)||null;
      if(owner==='meeting') card.transcriptSaved({text,seconds,calendarTitle:A.calendar?A.calendar.title:''});
      if(!text){ A[owner].recErr='Recording stopped. No speech has been recognized yet.'; paint(); return; }
      if(owner==='voice'){ A.voice.result={text,translation,historyId,seconds,from:'record',tab:'transcript'};
        say('voice',translation?'The transcript and its English translation are ready and saved on this Mac.':'The transcript is ready and saved on this Mac.'); paint(); return; }
      showMeeting({transcript:text,historyId,seconds,from:'record'}); say('meeting','The meeting transcript is saved on this Mac. Making the notes…'); makeNotes();
    });
    // A coached meeting's note was saved as it stopped: the meeting's result gets a Coaching tab, and the card its tips.
    await on('speech-coach-meeting-saved',async p=>{ const id=p&&typeof p.sessionId==='string'&&p.sessionId.length<=64?p.sessionId:null; if(!id) return;
      const r=A.meeting.result;
      if(r&&r.from==='record'&&!r.coachSessionId){ r.coachSessionId=id; paint(); } else A.pendingCoach={id,at:Date.now()};
      try{ const notes=await native()('speech_coach_notes'), s=Array.isArray(notes)?notes.find(x=>x&&x.id===id):null, tips=s?AU.coachingSummary(s).tips:0; if(tips>0) await card.coachingTips(tips); }catch(_){ /* the card still shows the saved notes */ } });
    await on('dictation-error',p=>{ if(p&&p.speech_model===true&&typeof p.message==='string'&&p.meeting){ A.meeting.recErr=p.message; paint(); } });
  }
  bindRecorder();
  // The bar's wave while recording (the prototype's own motion); still under Reduce motion.
  setInterval(()=>{ if(!A.rec||A.rec.stopping||RM.matches) return; $$('#v-tool .pg-wave i').forEach(i=>i.style.height=(4+Math.random()*34)+'px'); },250);

  /* ══ Audio files (1.0.190 transcribeDictationAudioFile): the shell's own picker, transcribed on this Mac ══ */
  // For Activity (Phase E): the tool, state and times only; never a transcript or a file name.
  const RUNS=OfficeKitTasks.recorder();
  window.OfficeKitAudioRuns=Object.freeze({list:RUNS.list});
  // Push-to-talk (ui/wire/dictation.js, Phase F) saves to the same History store and refreshes the Speech Coach notes.
  window.OfficeKitAudioHistory=Object.freeze({save:(...a)=>{ const id=saveHistory(...a); paint(); return id; },list:histList,policy:histPolicy,store:()=>HS,repaint:paint,
    coach:()=>{ A.coach.loaded=false; if(viewOf()==='coach') refreshCoach(st.spec&&BYID[st.spec.id]); }});
  async function transcribeFile(view){
    const f=native(), V=A[view]; if(V.fileBusy) return;
    if(!f){ V.fileMsg='Audio-file transcription is available in the macOS desktop app.'; V.fileTone=''; paint(); return; }
    V.fileBusy=true; V.fileMsg='Choose an audio file to transcribe on this Mac…'; V.fileTone=''; paint();
    const run=RUNS.start(TOOL[view],'Transcribe an audio file');
    try{
      const p=await f('dictation_transcribe_audio_file');
      const text=typeof (p&&p.text)==='string'?p.text.trim():''; if(!text) throw Error('No speech was recognized in this audio file.');
      RUNS.end(run,'done');
      const translation=typeof (p&&p.translated_text)==='string'?p.translated_text.trim():'';
      const historyId=saveHistory(text,view==='meeting'?'meeting':'audio-file')||null;
      V.fileMsg='';
      if(view==='meeting'){ showMeeting({transcript:text,historyId,seconds:0,from:'file'}); say('meeting','Audio transcribed on this Mac. Making the notes…'); makeNotes(); }
      else { A.voice.result={text,translation,historyId,seconds:0,from:'file',tab:'transcript'};
        say('voice',translation?'Audio transcribed on this Mac, with an English translation.':'Audio transcribed on this Mac and saved to History.'); }
    }catch(e){ const m=errText(e,'Audio could not be transcribed.');
      // Closing the picker is not a task: it leaves Activity.
      if(/cancel/i.test(m)) RUNS.drop(run); else if(run.state==='running') RUNS.end(run,'failed',{error:'Audio could not be transcribed.'});
      if(/cancel/i.test(m)){ V.fileMsg='No file was chosen.'; V.fileTone=''; }
      else if(/prepare|model/i.test(m)){ V.fileMsg='Download the speech model in Settings › Dictation, then try again.'; V.fileTone='err'; }
      else { V.fileMsg=m; V.fileTone='err'; } }
    finally{ V.fileBusy=false; paint(); }
  }

  /* ══ Meeting notes (1.0.190 processMeetingNotes): a local formatter picks out decisions and action items ══ */
  function showMeeting(d){
    let coach=null; if(d.from==='record'&&A.pendingCoach&&Date.now()-A.pendingCoach.at<600000) coach=A.pendingCoach.id; if(d.from==='record') A.pendingCoach=null;
    A.meeting.result={transcript:d.transcript||'',notes:d.notes||'',notesState:d.notes?'ready':'idle',historyId:d.historyId||null,snapshotId:d.snapshotId||null,seconds:d.seconds||0,from:d.from,
      hasTranscript:d.from!=='saved',coachSessionId:d.coachSessionId||coach,title:d.title||'',tab:'notes'};
  }
  async function makeNotes(){
    const r=A.meeting.result; if(!r) return; const transcript=r.transcript.trim();
    if(!transcript){ say('meeting','There is no transcript to make notes from yet.'); paint(); return; }
    if(A.rec){ say('meeting','Stop the recording before making notes.'); paint(); return; }
    const seq=++A.meeting.seq; r.notesState='making'; r.notes=''; if(!A.meeting.msg) say('meeting','Making the meeting notes on this Mac…'); paint();
    const run=RUNS.start('meeting_notes','Make the notes');
    let res=null, data=null;
    try{ res=await window.fetch(OfficeKitApi.url('/api/dictate/format-notes'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({transcript}),cache:'no-store'});
      try{ data=await res.json(); }catch(_){ data=null; } }
    catch(_){ res=null; }
    const md=data&&data.markdown, made=res&&res.ok&&typeof md==='string'&&md.trim()&&md.length<=262144;
    RUNS.end(run,made?'done':'failed',{error:made?'':'The notes could not be made.'});
    const cur=A.meeting.result; if(seq!==A.meeting.seq||cur!==r||r.transcript.trim()!==transcript) return;
    if(!res||!res.ok||typeof md!=='string'||!md.trim()||md.length>262144){
      r.notesState='failed'; card.notesFailed('could not finish');
      const why=!res?'The notes could not be made. The local service is not answering. Try again.':!res.ok?String((data&&typeof data.detail==='string'&&data.detail)||'Error processing notes').slice(0,300):'The notes service returned an invalid Markdown result.';
      say('meeting',why,'bad'); paint();
      // 1.0.190 processMeetingNotes opened "This operation didn't finish" for every notes failure but a licence refusal.
      if(!(res&&res.status===403)&&st.view==='tool'&&st.tool&&st.tool.id==='meeting_notes'&&window.OfficeKitOpError) window.OfficeKitOpError(why);
      return; }
    r.notes=md; r.notesState='ready'; say('meeting','Meeting notes are ready. Review or edit them before sharing.'); notesReady(); card.notesSaved(md); paint();
  }

  /* ══ Coaching (Speech Coach notes, 1.0.190 refreshSpeechCoachNotes) ══ */
  async function loadCoaching(id){
    const f=native(); if(!f||A.coachingLoading===id) return; A.coachingLoading=id;
    try{ const n=await f('speech_coach_notes'); A.coaching={id,session:(Array.isArray(n)?n.find(x=>x&&x.id===id):null)||null}; }
    catch(_){ A.coaching={id,session:null}; } finally{ A.coachingLoading=null; }
    paint();
  }
  const coachingOf=r=>{ if(!r||!r.coachSessionId) return null; if(A.coaching&&A.coaching.id===r.coachSessionId) return A.coaching.session; loadCoaching(r.coachSessionId); return null; };
  async function refreshCoach(t){
    const f=native(), C=A.coach; if(!f||!canRun(t)||C.loading) return; C.loading=true;
    try{ const [status,notes]=await Promise.all([f('speech_coach_status'),f('speech_coach_notes')]);
      C.notes=Array.isArray(notes)?notes:[]; C.status=status&&typeof status==='object'?status:null;
      if(!C.rules.length){ try{ const r=await f('speech_coach_rules'); C.rules=Array.isArray(r)?r:[]; }catch(_){ C.rules=[]; } }
      C.loaded=true; C.err='';
      if(A.native&&C.status&&C.status.settings) A.native.coach={enabled:!!C.status.settings.enabled,paused:!!C.status.settings.paused}; }
    catch(e){ C.loaded=true; if(!isLicence(e)) C.err='Speech Coach history is unavailable. Your transcripts are unaffected.'; }
    finally{ C.loading=false; paint(); }
  }

  /* ══ Shared pieces of the three pages ══ */
  const readyHTML=(view,panel)=>{
    const recording=!!A.rec&&A.rec.owner===view&&!A.rec.stopping;
    const lang=(()=>{ try{ const c=localStorage.getItem('officekit.dictation.language'); return c&&c!=='auto'?new Intl.DisplayNames(['en'],{type:'language'}).of(c):'Auto-detect'; }catch(_){ return 'Auto-detect'; } })();
    const info=AU.readyLine(view,panel,A.native||{desktop:!!native()},{recording,language:lang,source:recording?A.rec.source:'microphone'});
    return pgReadyLine(info.tone,info.parts,info.link&&info.link.label);
  };
  // The setup steps (1.0.190 renderSetup): the model, the microphone, this Mac's audio for a call, Accessibility to type.
  function stepsHTML(view,panel){
    if(A.rec&&!A.rec.stopping) return '';
    const N=A.native, steps=AU.setupSteps(view,panel,N), miss=steps.filter(s=>s.required&&!s.done).length; if(!miss) return '';
    let n=0; const m=N.model||{}, frac=m.progress&&Number.isFinite(m.progress.fraction)?Math.round(Math.max(0,Math.min(1,m.progress.fraction))*100):null;
    const how=k=>N[k]==='denied'?'Open System Settings':'Allow';
    const row=s=>{ const mark=s.done?ico('check'):s.required?String(++n):'·';
      const [title,sub,act]=s.id==='model'?['Download a speech model',m.message||(s.done?'Model ready. Speech to text works offline.':'Checking local model…'),s.done||m.state==='preparing'||m.state==='unsupported'?'':`<a class="link acc" data-aud="model">${m.state==='failed'?'Retry setup':'Download'}</a>`]
        :s.id==='microphone'?['Allow the microphone',N.inputMissing?'No microphone detected. Connect one, or choose an input in macOS System Settings → Sound → Input.':'macOS asks once',s.done?'':`<a class="link acc" data-audperm="microphone">${how('microphone')}</a>`]
        :s.id==='screen'?['Allow this Mac’s audio','Screen & System Audio Recording, to hear the other people on a call',s.done?'':`<a class="link acc" data-audperm="screen">${how('screen')}</a>`]
        :['Accessibility (optional)','Only needed to type dictation into other apps',s.done?'':`<a class="link acc" data-audperm="accessibility">${how('accessibility')}</a>`];
      return `<li class="pg-step${s.done?' done':''}"><span class="pg-n" aria-hidden="true">${mark}</span><span class="pg-st"><b>${title}</b><small class="${s.id==='model'&&m.state==='failed'?'err':''}">${esc(sub)}</small>${s.id==='model'&&m.state==='preparing'?`<span class="prog" role="progressbar" aria-label="Speech model setup progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${frac??0}"><i style="width:${frac??35}%"></i></span>`:''}</span>${act}</li>`; };
    return `<div class="pg-setup" role="group" aria-labelledby="pg-stt"><p class="pg-stt" id="pg-stt">${miss} ${miss===1?'step':'steps'} before you can ${panel==='record'?'record':'transcribe'}</p><ol>${steps.map(row).join('')}</ol></div>`;
  }
  async function setupAct(el,view,t){
    const f=native(); if(!f) return;
    if(el.dataset.aud==='model'){ try{ await f('dictation_prepare_model'); }catch(e){ if(A.native&&A.native.model) A.native.model={...A.native.model,state:'failed',message:errText(e,'The speech model could not be prepared.')}; } A.reading=false; readNative(view,t); return; }
    const kind=el.dataset.audperm;
    if(A.native&&A.native[kind]==='denied'){ f('dictation_open_permission_settings',{kind}).catch(()=>{}); return; }
    const cmd={microphone:'dictation_request_microphone_permission',accessibility:'dictation_request_accessibility_permission',screen:'dictation_request_screen_recording_permission'}[kind];
    try{ await f(cmd); }catch(e){ A[view].recErr=errText(e,'Permission request failed.'); }
    A.reading=false; readNative(view,t);
  }
  const live=view=>`<button class="recbtn on" ${view==='voice'?'data-aud':'data-audmn'}="stop" aria-label="Stop recording">${ico('stop')}</button><b class="pg-mict">Stop recording</b><div class="timer" data-audtimer role="timer" aria-label="Recording time">${AU.clockText(A.rec.seconds)}</div><div class="wave pg-wave" aria-hidden="true">${'<i></i>'.repeat(40)}</div><p class="pg-livelbl">Live transcript</p><p class="muted pg-live" data-audlive role="status" aria-live="polite">${esc(A.rec.draft||'Recording; recognized words will appear here as each segment is transcribed.')}</p>`;
  const recName=()=>A.rec?(BYID[TOOL[A.rec.owner]]||{n:'another tool'}).n:'';
  const resTabs=(tabs,cur)=>tabs.length<2?'':`<div class="ttabs pg-rtabs" role="tablist" aria-label="Result">${tabs.map(([k,l])=>`<button role="tab" aria-selected="${k===cur}" data-audrt="${k}">${l}</button>`).join('')}</div>`;
  const msgLine=V=>V.msg?`<p class="pg-msg ${V.tone==='bad'?'err':V.tone||''}" role="status">${esc(V.msg)}</p>`:'';
  async function copyText(view,text){
    const V=A[view]; if(!text.trim()) return;
    try{ await resultCopy(text); V.copied=true; say(view,'Copied to the clipboard.','ok'); paint(); clearTimeout(V.ct); V.ct=setTimeout(()=>{ V.copied=false; paint(); },1500); }
    catch(_){ say(view,'Copy failed. Select the text and copy it with ⌘C.','bad'); paint(); }
  }
  async function saveText(view,text,name,type,done,saved){
    if(!text.trim()) return;
    try{ const o=await resultSave(new Blob([text],{type}),name); if(o.state!=='cancelled') say(view,o.state==='saved'?saved:done,'ok'); }
    catch(e){ say(view,errText(e,'The transcript could not be downloaded.'),'bad'); }
    paint();
  }
  function remove(view){
    const r=A[view].result; if(!r) return; const what=view==='meeting'?'these meeting notes':'this transcript';
    pgConfirm(`Delete ${what} from this Mac?`,view==='meeting'?'The notes and transcript are removed from Saved meetings.':'It is removed from History too.','Delete',()=>{
      try{ if(r.historyId&&HS){ try{ HS.remove(r.historyId); }catch(_){ /* already gone */ } syncPanel(); }
        if(r.snapshotId&&REC) REC.deleteSavedResult(r.snapshotId); }
      finally{ A[view].result=null; A[view].msg=''; const s=SPECS[TOOL[view]];
        if(s&&r.from==='history') tstate(s).tab='History'; if(s&&r.from==='saved') tstate(s).tab='Saved meetings';
        toast(view==='meeting'?'Meeting notes deleted from this Mac.':'Transcript deleted from this Mac.'); paint(); } });
  }

  /* ══ Voice Transcription ══ */
  const FLAG_BAD=['no-speech','capture-error','model-error'];
  function historyHTML(){
    const list=histList(), pol=histPolicy(), n=list.length, fb=A.hist.fb;
    const rows=list.map(h=>{ const date=new Date(h.createdAt), when=AC.when(date), lost=h.steps?AC.lossLevel(h):null, fail=h.steps&&h.steps.failure;
      const src=h.source==='meeting'?(h.tool==='voice'?'Recording':'Meeting recording'):h.source==='audio-file'?'Audio file':'Push-to-talk', kind=AU.historyKind(h);
      const left=pol.enabled&&!Number.isNaN(date.getTime())?Math.max(0,Math.ceil((date.getTime()+pol.days*86400000-Date.now())/86400000)):null;
      const exp=left===null?'Auto-clear off':left===0?'Clears when history refreshes':`Auto-clears in ${left} ${left===1?'day':'days'}`;
      const can=h.text||h.steps, id=esc(h.id);
      return `<li class="pg-hrow"><span class="pg-kind" data-kind="${kind}">${kind}</span><div class="pg-hbody"><p class="pg-htext${can?' open':''}${h.text?'':' fail'}" ${can?`tabindex="0" role="button" data-aud${h.text?'open':'steps'}="${id}" title="${h.text?'Open this transcript':'See how this attempt went'}"`:''}>${esc(h.text||AC.failureSummary(h))}</p>
        <span class="pg-hmeta"><span>${esc(when)}</span><span>${src}</span><span>${exp}</span>${fail||lost?`<span class="pg-flag ${fail&&FLAG_BAD.includes(fail.kind)?'bad':'warn'}">${fail?esc(AC.FAILURE[fail.kind]||''):'Words lost'}</span>`:''}${h.steps?`<a class="link" data-audsteps="${id}" aria-label="Show how the transcript from ${esc(when)} was made">How it was made</a>`:h.source==='push-to-talk'?'<span>No steps recorded</span>':''}</span>${h.text&&fail?`<span class="pg-fb">${esc(AC.failureSummary(h))}</span>`:''}${fb[h.id]?`<span class="pg-fb" role="status">${esc(fb[h.id])}</span>`:''}</div>
        <div class="pg-hact">${h.text?`<a class="link" data-audopen="${id}" aria-label="Open the transcript from ${esc(when)}">Open</a><button class="row-act pg-ia" data-audhcopy="${id}" title="Copy transcript" aria-label="Copy transcript">${ico('copy')}</button><button class="row-act pg-ia" data-audhdl="${id}" title="Download transcript" aria-label="Download transcript">${ico('download')}</button>`:''}<button class="row-act pg-ia" data-audrm="${id}" title="Remove transcript" aria-label="Remove transcript from ${esc(when)}">${ico('trash')}</button></div></li>`; }).join('');
    return `<div class="card pg-hist"><h2 id="pg-hh">History</h2>${n?`<ul class="pg-hlist" aria-labelledby="pg-hh">${rows}</ul>`:'<p class="muted pg-empty">Recordings, files and dictation from other apps appear here.</p>'}
      <p class="pg-foot">${n} ${n===1?'transcript':'transcripts'} · stored on this Mac · ${pol.enabled?`Kept ${pol.days} days`:'Kept until you remove them'} · <a class="link" data-act="gotoset" data-s="dictation">Change in Settings</a>${n?' · <a class="link red" data-aud="clearall">Clear all</a>':''}</p>${A.hist.msg?`<p class="pg-msg ${A.hist.tone==='bad'?'err':A.hist.tone}" role="status">${esc(A.hist.msg)}</p>`:''}</div>`;
  }
  // "How it was made" (1.0.190 showDictationHistoryDetail) in the prototype's steps view.
  function stepsView(h){
    const S=h.steps, fail=S.failure, lv=AC.levels(h); let num=0;
    const badge=(t,tone)=>`<span class="pg-badge ${tone||''}">${esc(t)}</span>`, skip=t=>`<p class="faint pg-skip">${esc(t)}</p>`, diag=(t,tone)=>`<p class="pg-diag ${tone}">${esc(t)}</p>`;
    const sec=(t,badges,body,numbered=true)=>`<li class="pg-sec"><p class="pg-sech">${numbered?`<span class="pg-sn">${++num}</span>`:''}<b>${esc(t)}</b>${badges||''}</p>${body}</li>`;
    const diff=(a,b)=>{ const toks=AC.wordDiff(a,b); if(!toks) return {html:`<p class="pg-quote">${esc(b)}</p>`,added:0,removed:0,same:a===b};
      let added=0,removed=0; const html=toks.map(x=>x.kind==='added'?(added++,`<ins>${esc(x.word)}</ins>`):x.kind==='removed'?(removed++,`<del>${esc(x.word)}</del>`):esc(x.word)).join(' ');
      return {html:`<p class="pg-quote">${html}</p>`,added,removed,same:!added&&!removed}; };
    const chg=d=>d.added?badge(`${d.added} changed`):d.removed?badge(`${d.removed} removed`):'';
    const flow=(a,b)=>badge(`${words(a)} → ${words(b)}`,AC.lostWords(a,b)?'warn':'');
    const SAME='No changes from the step above.', parts=[], cap=S.capture, sec1=v=>`${v.toFixed(1)} s`;
    if(cap){ const level=cap.levelDb===null?'silent':`${cap.levelDb} dB`;
      let body=`<p class="pg-meta">${cap.hadSpeech?`Recorded ${sec1(cap.recordedSeconds)} · speech found ${sec1(cap.speechSeconds)} (${sec1(Math.max(0,cap.recordedSeconds-cap.speechSeconds))} of silence trimmed) · loudest level ${level}`:`Recorded ${sec1(cap.recordedSeconds)} · no speech detected · loudest level ${level}`}</p>`;
      if(cap.rawAudioExpiresAt&&cap.rawAudioExpiresAt*1000>Date.now()) body+=`<p class="pg-meta">Raw audio kept until ${esc(new Date(cap.rawAudioExpiresAt*1000).toLocaleString([],{weekday:'short',hour:'numeric',minute:'2-digit'}))} · <a class="link" data-aud="rawaudio">Show in Finder</a></p>`;
      if(fail&&fail.kind==='no-speech') body+=diag('The recording was too quiet to count as speech, so nothing was sent to the speech model. Check the input device and its volume in System Settings → Sound.','bad');
      parts.push(sec('Microphone',cap.hadSpeech?'':badge('no speech','bad'),body)); }
    else if(fail) parts.push(sec('Microphone',badge('no recording','bad'),`<p>${esc(fail.message)}</p>`));
    const model=S.model?`<span class="pg-sm">${esc(S.model)}</span>`:'';
    if(fail&&!S.heard){ const stopped=fail.kind==='model-error';
      parts.push(sec('Speech model',model+(stopped?badge('failed','bad'):''),stopped?diag(`${fail.message} Nothing was pasted.`,'bad'):skip(fail.kind==='no-speech'?'Skipped, there was no speech.':'Skipped.')),
        sec('Cleanup, translation and polish','',skip('Skipped.'),false),sec('Final text','',skip('Nothing was pasted.'),false)); }
    else {
      parts.push(sec('Speech model (raw)',`${model}<span class="pg-sm">${words(S.heard)} words</span>`,`<p class="pg-quote">${esc(S.heard)}</p>${S.pieces&&S.pieces.length>1?`<p class="faint">Faster results was on, so it was decoded in ${S.pieces.length} pieces:</p><p class="pg-meta">${S.pieces.map(esc).join(' | ')}</p>`:''}`));
      if(S.translated!==undefined){ const d=diff(S.heard,S.translated); parts.push(sec('English translation',chg(d)+badge(`${words(S.translated)} words`),d.same?skip(SAME):d.html)); }
      if(fail&&fail.kind==='cleanup-failed') parts.push(sec('Cleanup',badge('failed','bad'),diag(fail.message,'bad')),sec('Final text','',skip('Raw text kept here; nothing was pasted.'),false));
      else if(fail) parts.push(sec('Final text','',skip('Cancelled before pasting; nothing was pasted.'),false));
      else {
        if(!lv.smart) parts.push(sec('Smart cleanup',badge('off'),skip('Not used.')));
        else { const d=diff(lv.smart.before,lv.smart.after), lost=AC.lostWords(lv.smart.before,lv.smart.after);
          parts.push(sec('Smart cleanup',`<span class="pg-sm">removed ${d.removed} ${d.removed===1?'word':'words'}</span>${chg(d)}${flow(lv.smart.before,lv.smart.after)}`,(d.same?skip(SAME):d.html)+(lost?diag(`This level removed ${lost.percent}% of the words. Turn off Smart cleanup in Speech-to-Text and dictate again to compare.`,'warn'):''))); }
        const ch=S.dictionaryChanges||[], td=diff(lv.tidy.before,lv.tidy.after), tl=AC.lostWords(lv.tidy.before,lv.tidy.after);
        parts.push(sec('Dictionary and tidy',`<span class="pg-sm">${ch.length?`${ch.length} dictionary ${ch.length===1?'change':'changes'}`:'no dictionary changes'}</span>${chg(td)}${flow(lv.tidy.before,lv.tidy.after)}`,
          (td.same?skip(SAME):td.html)+ch.map(c=>`<p class="faint">Dictionary: “${esc(c.from)}” → ${esc(c.to)}</p>`).join('')+(tl?diag(`This level dropped ${tl.percent}% of the words. Check the Replace entries in your personal dictionary.`,'warn'):'')));
        if(lv.grammar){ const d=diff(lv.grammar.before,lv.grammar.after), fx=S.grammarFixes||[];
          parts.push(sec('Fix grammar',chg(d)+flow(lv.grammar.before,lv.grammar.after),(d.same?skip(`${SAME} (Harper only changes mistakes it is sure about.)`):d.html)+(fx.length?`<p class="faint">${esc(fx.map(x=>`“${x.from}” → “${x.to}” (${x.hint})`).join(' · '))}</p>`:''))); }
        else parts.push(sec('Fix grammar',badge('off'),skip('Not used.')));
        if(!lv.polish) parts.push(sec('On-device polish',badge('off'),skip('Not used.')));
        else { const d=diff(lv.polish.before,lv.polish.after), lost=AC.lostWords(lv.polish.before,lv.polish.after);
          parts.push(sec('On-device polish',badge('used')+chg(d)+flow(lv.polish.before,lv.polish.after),(d.same?skip(SAME):d.html)+(lost?diag(`Polish shortened the text by ${lost.percent}%. Turn off on-device polish in Speech-to-Text to keep your wording.`,'warn'):''))); }
        const last=(lv.polish||lv.grammar||lv.tidy||lv.smart||{}).after, fd=last===undefined?null:diff(last,h.text);
        parts.push(sec('Final text',`<span class="pg-sm">${esc(AC.DELIVERY[S.delivery]||'')}</span>`,(fd?fd.html:`<p class="pg-quote">${esc(h.text)}</p>`)+(fd&&fd.same?skip('Same as the step above.'):''),false));
      }
    }
    if(S.settings){ const o=v=>v?'on':'off'; parts.push(sec('Settings at the time','',`<p class="faint">Smart cleanup ${o(S.settings.smartCleanup)} · Faster results ${o(S.settings.fasterResults)} · App context ${o(S.settings.appContext)} · Fix grammar ${o(S.settings.fixGrammar)}</p>`,false)); }
    const date=new Date(h.createdAt);
    return `<div class="card pg-detail" role="region" aria-label="How this transcript was made"><a class="link" data-aud="back">← History</a><p class="pg-dtitle">${esc(Number.isNaN(date.getTime())?'Push-to-talk':`${date.toLocaleString()} · Push-to-talk`)}</p><p class="faint"><ins>added or changed</ins> <del>removed</del> · compared with the step above</p><ol class="pg-secs">${parts.join('')}</ol>
      <p class="pg-meta"><a class="link" data-audcopyraw="${esc(h.id)}">Copy raw</a>${fail?'':` · <a class="link" data-audcopyfinal="${esc(h.id)}">Copy final</a>`}</p>${A.hist.fb.detail?`<p class="pg-fb" role="status">${esc(A.hist.fb.detail)}</p>`:''}<p class="faint pg-fine">Esc closes this view.</p></div>`;
  }

  BESPOKE.dictation=(spec,v,t)=>{
    const ts=tstate(spec); ts.tab=ts.tab||'Record'; const V=A.voice, paid=canRun(t);
    const draw=()=>{
      pgPage(spec,draw); const panel=PANEL.voice[ts.tab]||'record';
      const r=V.result, mine=!!A.rec&&A.rec.owner==='voice'&&!A.rec.stopping, other=!!A.rec&&A.rec.owner!=='voice', steps=r||mine||!paid?'':stepsHTML('voice',panel);
      let body='';
      if(r){
        const tabs=[['transcript','Transcript'],...(r.translation?[['translation','English translation']]:[])], rt=tabs.some(x=>x[0]===r.tab)?r.tab:'transcript', text=rt==='translation'?r.translation:r.text;
        body=`<div class="rcard rise">${resTabs(tabs,rt)}<div class="rbody"><textarea class="ta pg-ta" data-audedit maxlength="262144" aria-label="${rt==='transcript'?'Transcript text':'Editable English translation'}" placeholder="The transcript appears here.">${esc(text)}</textarea>
          <p class="pg-meta" data-audmeta>${r.seconds>0?`${AU.durationText(r.seconds)} · `:''}<span data-audwords>${words(text)} ${words(text)===1?'word':'words'}</span> · ${r.historyId?'Saved to History':'Not in History'} · <a class="link" data-aud="edit">Edit</a> · <a class="link" data-aud="again">${r.from==='file'?'Transcribe another file':'Start a new recording'}</a> · <a class="link red" data-aud="del">Delete</a></p>${msgLine(V)}</div></div>`;
      } else if(panel==='record'){
        body=steps||`<div class="card rec pg-rec">${mine?live('voice'):`<button class="recbtn" data-aud="start" aria-label="Start recording" ${other||(A.rec&&A.rec.stopping)?'disabled':''}>${ico('mic')}</button><b class="pg-mict">${other?`Recording in ${esc(recName())}`:'Start recording'}</b><p class="faint pg-mich">${other?'Stop that recording first.':A.native&&A.native.hotkey&&A.native.hotkey.on?`Or hold ${esc(A.native.hotkey.label)} in any app to dictate where you type`:'To dictate into any app, turn on <a class="link" data-act="gotoset" data-s="dictation">Hold a key to dictate</a> in Settings.'}</p>`}
          ${V.recErr?`<p class="pg-err" role="alert">${esc(V.recErr)}</p>`:''}</div>`;
      } else if(panel==='file'){
        body=steps||(V.fileBusy?workCard({key:spec.id,title:'Transcribing your recording…',step:'Choose the file first. It is turned into text on this Mac.'}):'')||`<div class="drop"><span class="di">${ico('wave')}</span><div><b>Transcribe a recording on this Mac</b><span>WAV, MP3 or M4A · up to 64 MB and five minutes · <a class="link" data-aud="file" ${V.fileBusy||A.rec?'aria-disabled="true"':''}>Choose file…</a></span>${V.fileMsg?`<span class="pg-fmsg ${V.fileTone}" role="status">${esc(V.fileMsg)}</span>`:''}</div></div>
          <p class="faint pg-hint">A recorded meeting? <a class="link" data-audgo="meeting">Make meeting notes from it in Meeting Notes</a></p>`;
      } else { const h=ts.detail&&histList().find(x=>x.id===ts.detail&&x.steps); if(!h) ts.detail=null; body=h?stepsView(h):historyHTML(); }
      const keep=pgKeep(v);
      v.innerHTML=`<div class="tool">${tabsHTML(spec,ts)}${steps&&!mine?'':readyHTML('voice',panel)}${lockLine(t)}${body}${mine?'':'<p class="faint" style="font-size:12.5px;margin-top:16px">Related: <a class="link" data-tool="meeting_notes">Meeting Notes</a> records a call and gets decisions and action items. <a class="link" data-tool="speech_coach">Speech Coach</a> shows how you’re pacing.</p>'}</div>`;
      hydrate(v); keep();
      if(mine) ownBar('Recording on this Mac',[]);
      else if(A.rec&&A.rec.stopping&&A.rec.owner==='voice') ownBar('Recording stopped. The transcript is being finished.',[]);
      else if(r){ const text=r.tab==='translation'?r.translation:r.text;
        ownBar(`${ico('check')}Transcribed on this Mac`,[{l:V.copied?'Copied ✓':'Copy',dis:!text.trim(),fn:paidOr(t,'Speech to text',()=>copyText('voice',r.tab==='translation'?r.translation:r.text))},
          {l:'Download .txt',p:1,ic:'download',dis:!text.trim(),fn:paidOr(t,'Speech to text',()=>r.tab==='translation'?saveText('voice',r.translation,`officekit-translation-${day()}.txt`,'text/plain;charset=utf-8','English translation downloaded as a text file.','English translation saved.')
            :saveText('voice',r.text,`transcript-${day()}.txt`,'text/plain;charset=utf-8','Transcript downloaded as a text file.','Transcript saved.'))}],'ok'); }
      else if(panel==='record') ownBar(steps?'Set up what is listed above to record':other?`Recording in ${esc(recName())}`:'',[]);
      else ownBar('',[]);
    };
    const histById=id=>histList().find(x=>x.id===id);
    v.onclick=e=>{
      const q=s=>e.target.closest(s); let el;
      if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; ts.detail=null; if(V.result){ V.result=null; V.msg=''; } draw(); readNative('voice',t); return; }
      if((el=q('[data-audrt]'))){ V.result.tab=el.dataset.audrt; V.msg=''; draw(); return; }
      if((el=q('[data-aud="model"],[data-audperm]'))){ ask(t,'Speech to text',()=>setupAct(el,'voice',t)); return; }
      if((el=q('[data-audgo]'))){ const s=SPECS.meeting_notes; if(s) tstate(s).tab='Import a recording'; openToolNav('meeting_notes'); return; }
      if((el=q('[data-audopen]'))){ const h=histById(el.dataset.audopen); if(!h||!h.text) return;
        V.result={text:h.text,translation:'',historyId:h.id,seconds:0,from:'history',tab:'transcript'}; say('voice','Transcript reopened from this Mac’s history.'); draw(); return; }
      if((el=q('[data-audsteps]'))){ ts.detail=el.dataset.audsteps; A.hist.fb.detail=''; draw(); $('[data-aud="back"]',v)?.focus(); return; }
      if((el=q('[data-audhcopy]'))){ const h=histById(el.dataset.audhcopy); ask(t,'Speech to text',async()=>{ try{ await resultCopy(h.text); A.hist.fb[h.id]='Complete transcript copied.'; }catch(x){ A.hist.fb[h.id]=x.message; } draw(); }); return; }
      if((el=q('[data-audhdl]'))){ const h=histById(el.dataset.audhdl); ask(t,'Speech to text',async()=>{ try{ const o=await resultSave(new Blob([h.text],{type:'text/plain;charset=utf-8'}),`transcript-${h.createdAt.slice(0,10)}.txt`); if(o.state!=='cancelled') A.hist.fb[h.id]=o.state==='saved'?'Transcript saved.':'Transcript downloaded as a text file.'; }catch(x){ A.hist.fb[h.id]=x.message; } draw(); }); return; }
      if((el=q('[data-audrm]'))){ const id=el.dataset.audrm; ask(t,'Speech to text',()=>{ try{ HS.remove(id); syncPanel(); A.hist.msg='Transcript removed from history.'; A.hist.tone='ok'; }catch(x){ A.hist.msg=x.message; A.hist.tone='bad'; } draw(); }); return; }
      if((el=q('[data-audcopyraw],[data-audcopyfinal]'))){ const h=histById(el.dataset.audcopyraw||el.dataset.audcopyfinal), raw=!!el.dataset.audcopyraw, text=raw?h&&h.steps.heard:h&&h.text;
        if(!text) return; ask(t,'Speech to text',async()=>{ try{ await resultCopy(text); A.hist.fb.detail=`${raw?'Raw':'Final'} text copied.`; }catch(x){ A.hist.fb.detail=x.message; } draw(); }); return; }
      if((el=q('[data-aud]'))){ const k=el.dataset.aud;
        if(k==='start') paidOr(t,'Speech to text',()=>toggle('voice'))();
        else if(k==='stop'){ if(e.detail<2) toggle('voice'); } // the second half of a double-click on Start lands here
        else if(k==='file'){ if(el.getAttribute('aria-disabled')!=='true') paidOr(t,'Speech to text',()=>transcribeFile('voice'))(); }
        else if(k==='back'){ ts.detail=null; draw(); }
        else if(k==='rawaudio') ask(t,'Speech to text',()=>{ native()&&native()('raw_audio_show').catch(()=>{ A.hist.fb.detail='The raw audio folder could not be opened.'; draw(); }); });
        else if(k==='edit') $('[data-audedit]',v)?.focus();
        else if(k==='again'){ const from=V.result&&V.result.from; V.result=null; V.msg=''; ts.tab=from==='file'?'Transcribe a file':'Record'; draw(); }
        else if(k==='del') remove('voice');
        else if(k==='clearall') ask(t,'Speech to text',()=>pgConfirm('Clear all transcripts?','Every transcript in History is removed from this Mac. Saved meeting notes are kept.','Clear all',()=>{
          try{ HS.clear(); syncPanel(); A.hist.msg='Transcript history cleared from this Mac.'; A.hist.tone='ok'; }catch(x){ A.hist.msg=x.message; A.hist.tone='bad'; } draw(); }));
        return; }
    };
    // Typing in the result keeps the editor: only the word count changes. A changed transcript drops its translation (1.0.190).
    v.oninput=e=>{ const r=V.result; if(!r||!e.target.matches('[data-audedit]')) return;
      if(r.tab==='translation') r.translation=e.target.value;
      else { r.text=e.target.value; if(r.translation){ r.translation=''; say('voice','Source transcript changed. Translate it again to refresh the English result.'); const m=$('.pg-msg',v); if(m) m.textContent=V.msg; else $('.rbody',v).insertAdjacentHTML('beforeend',msgLine(V)); } }
      const n=words(e.target.value), w=$('[data-audwords]',v); if(w) w.textContent=`${n} ${n===1?'word':'words'}`; };
    v.onkeydown=e=>{ const el=e.target.closest('[data-audopen],[data-audsteps]'); if(el&&e.key==='Enter'&&el.tagName==='P'){ e.preventDefault(); el.click(); } };
    draw();
    if(paid&&!A.reading) readNative('voice',t);
  };

  /* ══ Meeting Notes ══ */
  BESPOKE['meeting-notes']=(spec,v,t)=>{
    const ts=tstate(spec); ts.tab=ts.tab||'Record'; const V=A.meeting, paid=canRun(t);
    const draw=()=>{
      pgPage(spec,draw); const panel=PANEL.meeting[ts.tab]||'record';
      const r=V.result, mine=!!A.rec&&A.rec.owner==='meeting'&&!A.rec.stopping, other=!!A.rec&&A.rec.owner!=='meeting', making=r&&r.notesState==='making';
      const steps=r||mine||!paid?'':stepsHTML('meeting',panel);
      let body='';
      if(making){
        body=`${workCard({key:spec.id,title:'Making the notes…',step:'Usually about 20 s, on this Mac'})}<div class="card" style="margin-top:12px"><h2>${esc(r.title||meetingTitle())}</h2>${[r.from==='file'?'Recording transcribed':'Recording saved',r.historyId?'Transcript saved (in History)':'Transcript ready','Making the notes'].map((s,i)=>`<div class="checkrow" style="cursor:default" aria-checked="${i<2}" role="checkbox" aria-disabled="true"><span class="ck">${ico('check')}</span><span class="t">${s}</span>${i===2?'<span class="pg-spin" aria-hidden="true"></span>':''}</div>`).join('')}</div>`;
      } else if(r){
        const coaching=coachingOf(r), tabs=[['notes','Notes'],...(r.hasTranscript?[['transcript','Transcript']]:[]),...(coaching?[['coaching','Coaching']]:[])];
        const rt=tabs.some(x=>x[0]===r.tab)?r.tab:'notes';
        let pane='';
        if(rt==='notes') pane=r.notesState==='ready'?`<textarea class="ta pg-ta" data-audnotes maxlength="262144" spellcheck="false" aria-label="Editable meeting notes Markdown" style="min-height:300px">${esc(r.notes)}</textarea>`
          :`<p class="pg-empty">${r.notesState==='stale'?'The transcript changed.':'The notes are not ready.'} <a class="link acc" data-audmn="remake">Make the notes again</a></p>`;
        else if(rt==='transcript') pane=`<textarea class="ta pg-ta" data-audtr maxlength="262144" aria-label="Transcript text">${esc(r.transcript)}</textarea>`;
        else { const s=AU.coachingSummary(coaching), rows=AU.coachingRows(coaching);
          pane=`<div class="pg-ctiles"><div><span>Pace</span><b>${s.pace===null?'—':s.pace} <small>words/min</small></b></div><div><span>Filler words</span><b>${s.fillers}</b><small>${s.fillerRate===null?'filler words':`${s.fillerRate} per 100 words`}</small></div><div><span>Corrections</span><b>${s.corrections}</b><small>${s.repeats?`${s.repeats} said again`:'this meeting'}</small></div></div>
            ${rows.length?`<table class="pg-ctable" aria-label="Language corrections"><thead><tr><th scope="col">You said</th><th scope="col">Better</th><th scope="col">Why</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${x.filler?esc(x.said):`<s>${esc(x.said)}</s>`}${x.times?` <span class="faint">×${x.times}</span>`:''}</td><td><b>${esc(x.better)}</b></td><td class="faint">${esc(x.why)}</td></tr>`).join('')}</tbody></table>`:'<p class="muted">Nothing to correct in this meeting.</p>'}
            <p class="faint pg-fine">Private to you. Not part of the notes, Copy notes or the notes’ download. <a class="link" data-audmn="allcoaching">See all coaching</a></p>`; }
        r.shown=rt;
        body=`<div class="rcard rise">${resTabs(tabs,rt)}<div class="rbody">${pane}
          <p class="pg-meta">${r.seconds>0?`${AU.durationText(r.seconds)} · `:''}${rt==='transcript'?`<span data-audwords>${words(r.transcript)} words</span> · `:''}${r.snapshotId?'Saved to Saved meetings':'Not saved yet'}${rt==='coaching'?'':` · <a class="link" data-audmn="edit">${rt==='notes'?'Edit notes':'Edit'}</a>`} · <a class="link" data-audmn="again">Record another</a> · <a class="link red" data-audmn="del">Delete</a></p>
          ${msgLine(V)}</div></div>`;
      } else if(panel==='record'){
        const src=`<div class="card" ${mine?'inert':''}><span class="lbl" id="pg-src">What to record</span><div role="radiogroup" aria-labelledby="pg-src">${[['dual','Microphone + this Mac’s audio','For calls in Zoom, Meet, Teams…'],['microphone','Microphone only','For a meeting in the room']].map(o=>`<div class="model" role="radio" tabindex="0" aria-checked="${(mine?A.rec.source:V.source)===o[0]}" data-audsrc="${o[0]}" style="padding:8px 0"><span class="rd"></span><span class="t"><b>${o[1]}</b><span>${o[2]}</span></span></div>`).join('')}</div></div>`;
        const ev=A.calendar, at=ev&&Number.isFinite(ev.start)?new Date(ev.start*1000).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'}):'';
        const hint=other?'Stop that recording first.':ev?`Your calendar meeting: <b>${esc(ev.title)}</b>${at?` at ${esc(at)}`:''}. Its title is used as the note’s name.`:'Notes are made when you stop. Decisions and action items are picked out of the transcript.';
        body=src+(steps?`<div style="margin-top:12px">${steps}</div>`:`<div class="card rec pg-rec" style="margin-top:12px">${mine?live('meeting'):`<button class="recbtn" data-audmn="start" aria-label="Start the meeting recording" ${other||(A.rec&&A.rec.stopping)?'disabled':''}>${ico('mic')}</button><b class="pg-mict">${other?`Recording in ${esc(recName())}`:'Start the meeting recording'}</b><p class="faint pg-mich">${hint}</p>`}${V.recErr?`<p class="pg-err" role="alert">${esc(V.recErr)}</p>`:''}</div>`);
      } else if(panel==='import'){
        body=steps||(V.fileBusy?workCard({key:spec.id,title:'Transcribing your recording…',step:'Choose the file first. It is turned into text on this Mac.'}):'')||`<div class="drop"><span class="di">${ico('wave')}</span><div><b>Make notes from a recording</b><span>WAV, MP3 or M4A · up to 64 MB and five minutes · <a class="link" data-audmn="file" ${V.fileBusy||A.rec?'aria-disabled="true"':''}>Choose file…</a></span>${V.fileMsg?`<span class="pg-fmsg ${V.fileTone}" role="status">${esc(V.fileMsg)}</span>`:''}</div></div>`;
      } else { const list=savedMeetings();
        body=`<div class="card">${list.length?`<ul class="pg-mlist" aria-label="Saved meetings">${list.map(m=>{ const d=new Date(m.createdAt||m.savedAt||''); return `<li><span class="pg-kind" data-kind="MEETING">MEETING</span><span class="pg-mt"><b>${esc(m.title)}</b><span>${Number.isNaN(d.getTime())?'':esc(d.toLocaleString(undefined,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}))}</span></span><a class="link" data-audmopen="${esc(m.id)}" aria-label="Open ${esc(m.title)}">Open</a></li>`; }).join('')}</ul>`:'<p class="muted pg-empty">No saved meetings yet. Notes are saved here as soon as a recording stops.</p>'}</div>`; }
      const ready=mine||(!steps&&!r&&panel!=='saved')?readyHTML('meeting',panel):'';
      const keep=pgKeep(v);
      v.innerHTML=`<div class="tool">${making?'':tabsHTML(spec,ts)}${ready}${lockLine(t)}${body}</div>`;
      hydrate(v); keep();
      if(mine) ownBar('Recording · notes are made when you stop',[]);
      else if(A.rec&&A.rec.stopping&&A.rec.owner==='meeting') ownBar('Recording stopped. The transcript is being finished.',[]);
      else if(making) ownBar('Making the notes…',[]);
      else if(r){ const rt=r.shown, text=activeMeetingText(r);
        ownBar(r.snapshotId?`${ico('check')}Notes saved`:'',[{l:V.copied?'Copied ✓':rt==='notes'?'Copy notes':'Copy',dis:!text.trim(),fn:paidOr(t,'Meeting Notes',()=>copyText('meeting',activeMeetingText(r)))},
          {l:rt==='notes'?'Download .md':'Download .txt',p:1,ic:'download',dis:!text.trim(),fn:paidOr(t,'Meeting Notes',()=>downloadMeeting(r))}],r.snapshotId?'ok':''); }
      else if(panel==='record') ownBar(steps?'Set up what is listed above to record':other?`Recording in ${esc(recName())}`:'Decisions and action items are picked out of the transcript',[]);
      else ownBar('',[]);
    };
    v.onclick=e=>{
      const q=s=>e.target.closest(s); let el;
      if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; if(V.result&&V.result.notesState!=='making'){ V.result=null; V.msg=''; } draw(); readNative('meeting',t); return; }
      if((el=q('[data-audrt]'))){ V.result.tab=el.dataset.audrt; V.msg=''; draw(); return; }
      if((el=q('[data-audsrc]'))){ V.source=el.dataset.audsrc; if(A.native) A.native.source=V.source; draw(); A.reading=false; readNative('meeting',t); return; }
      if((el=q('[data-aud="model"],[data-audperm]'))){ ask(t,'Meeting Notes',()=>setupAct(el,'meeting',t)); return; }
      if((el=q('[data-audmopen]'))){ const m=savedMeetings().find(x=>x.id===el.dataset.audmopen); if(!m) return;
        showMeeting({notes:typeof (m.result&&m.result.markdown)==='string'?m.result.markdown:'',snapshotId:m.id,from:'saved',title:m.title,coachSessionId:m.inputs&&typeof m.inputs.coachSessionId==='string'?m.inputs.coachSessionId:null});
        V.msg=''; draw(); return; }
      if((el=q('[data-audmn]'))){ const k=el.dataset.audmn;
        if(k==='start') paidOr(t,'Meeting Notes',()=>toggle('meeting'))();
        else if(k==='stop'){ if(e.detail<2) toggle('meeting'); }
        else if(k==='file'){ if(el.getAttribute('aria-disabled')!=='true') paidOr(t,'Meeting Notes',()=>transcribeFile('meeting'))(); }
        else if(k==='remake') paidOr(t,'Meeting Notes',makeNotes)();
        else if(k==='edit'){ const f=$('[data-audnotes],[data-audtr]',v); f&&f.focus(); }
        else if(k==='again'){ V.result=null; V.msg=''; ts.tab='Record'; draw(); }
        else if(k==='del') remove('meeting');
        else if(k==='allcoaching'){ const s=SPECS.speech_coach; if(s) tstate(s).tab='Sessions'; openToolNav('speech_coach'); }
        return; }
    };
    v.oninput=e=>{ const r=V.result; if(!r) return;
      // Notes edits are saved shortly after typing stops (1.0.190: saving on blur dropped clicks on Copy in WebKit).
      if(e.target.matches('[data-audnotes]')){ r.notes=e.target.value; clearTimeout(V.saveT); V.saveT=setTimeout(()=>{ if(r.notes.trim()&&V.result===r){ notesReady(); const m=$('.pg-meta',v); if(m&&r.snapshotId) m.innerHTML=m.innerHTML.replace('Not saved yet','Saved to Saved meetings'); } },700); }
      if(e.target.matches('[data-audtr]')){ r.transcript=e.target.value; const n=words(r.transcript), w=$('[data-audwords]',v); if(w) w.textContent=`${n} words`;
        // A changed transcript invalidates the notes (1.0.190 invalidateMeetingNotes).
        if(r.notesState!=='stale'){ A.meeting.seq++; const had=r.notesState==='ready'||r.notesState==='making'; r.notesState='stale'; r.notes='';
          if(had){ say('meeting','The transcript changed. Make the notes again from the Notes tab.'); const m=$('.pg-msg',v); if(m) m.textContent=V.msg; else $('.rbody',v).insertAdjacentHTML('beforeend',msgLine(V)); } } } };
    v.onkeydown=e=>{ const s=e.target.closest('[data-audsrc]'); if(s&&(e.key===' '||e.key==='Enter')){ e.preventDefault(); s.click(); } };
    draw();
    if(paid&&!A.reading) readNative('meeting',t);
  };
  function activeMeetingText(r){
    const rt=r.shown||'notes';
    if(rt==='coaching'){ const s=coachingOf(r); return s?AU.coachingText(s,r.title):''; }
    return rt==='transcript'?r.transcript:r.notesState==='ready'?r.notes:'';
  }
  function downloadMeeting(r){
    const rt=r.shown||'notes', text=activeMeetingText(r);
    if(rt==='notes') return saveText('meeting',text,`officekit-meeting-notes-${day()}.md`,'text/markdown;charset=utf-8','Meeting notes downloaded as Markdown.','Meeting notes saved.');
    return saveText('meeting',text,`${rt==='coaching'?'coaching':'transcript'}-${day()}.txt`,'text/plain;charset=utf-8',`${rt==='coaching'?'Coaching':'Transcript'} downloaded as a text file.`,`${rt==='coaching'?'Coaching':'Transcript'} saved.`);
  }

  /* ══ Speech Coach (1.0.190 renderSpeechCoachNoteDetails and the audio module's renderCoach) ══ */
  const LANG_PATTERNS={'grammar.subject_verb':'mix-up between subject and verb (“the prices is”)','grammar.tense':'verb tense','grammar.articles':'article use','grammar.prepositions':'preposition choice','grammar.sentence_clarity':'sentence clarity',
    'vocabulary.vague_word':'vague word choice','vocabulary.repetition':'repeated wording','vocabulary.precision':'word precision','vocabulary.word_choice':'word choice'};
  const GOALS={pace:'Stay near your pace range and pause between key points.',fillers:'Replace a filler word with a brief pause when you notice one.',pauses:'Leave a brief pause between main points.',grammar:'Check a possible grammar suggestion, then try the corrected phrasing in your next sentence.'};
  function coachModel(){
    const C=A.coach, settings=C.status&&C.status.settings||null, context=settings&&settings.context||'casual', focus=settings&&settings.focus||'pace', state=C.status&&C.status.state||'unavailable';
    const sessions=C.notes.filter(x=>x&&x.context===context&&(x.focus||'pace')===focus), eligible=sessions.filter(x=>Number.isFinite(x.paceWpm)&&x.recognizedWords>=20&&x.speechSeconds>=10);
    const recent=sessions.slice(-5).filter(x=>!(x.dismissedPatterns||[]).includes('filler_words'));
    const wsum=recent.reduce((a,x)=>a+(Number(x.recognizedWords)||0),0), fsum=recent.reduce((a,x)=>a+(Number(x.fillerWords)||0),0);
    const med=l=>l.length?l[Math.floor(l.length/2)]:null;
    const pace=med(eligible.slice(-5).map(x=>Number(x.paceWpm)).filter(Number.isFinite).sort((a,b)=>a-b)), pitch=med(sessions.map(x=>x.pitchMedianHz).filter(Number.isFinite).sort((a,b)=>a-b));
    const paceModel=state==='waiting_for_model'?'Live cues need a speech model. Download one in Settings › Dictation; microphone audio stays on this Mac.':'';
    const langModel=['grammar','vocabulary'].includes(focus)&&!(C.status&&C.status.languageModelAvailable)?'Grammar and vocabulary suggestions need Apple’s on-device language model (macOS 26 and supported Apple Intelligence settings). Pace and pitch monitoring remain available.':'';
    const notice=[paceModel,langModel].filter(Boolean).join(' ');
    let status='', retro='';
    if(state==='unavailable'){ status='Speech Coach is enabled, but microphone monitoring is unavailable. Check microphone permission and input device in System Settings.'; retro='Your saved session notes remain available. Re-enable the coach after microphone access is restored.'; }
    else if(sessions.length<4){ status=notice||(sessions.length?`Baseline building: ${sessions.length} of 4 comparable ${context} sessions. Short samples do not count toward pace.`:'No completed sessions yet. Enable Speech Coach, then dictate naturally to build a private baseline.');
      if(notice&&sessions.length) status+=` Baseline building: ${sessions.length} of 4 sessions.`;
      retro=`Progress will appear after four sessions. Next-session focus: ${focus}.`; }
    else { const split=Math.floor(sessions.length/2), first=sessions.slice(0,split), second=sessions.slice(split);
      const rate=g=>{ const vis=g.filter(x=>!(x.dismissedPatterns||[]).includes('filler_words')), d=vis.reduce((a,x)=>a+(Number(x.recognizedWords)||0),0); return d?vis.reduce((a,x)=>a+(Number(x.fillerWords)||0),0)*100/d:null; };
      const gp=g=>med(g.map(x=>x.paceWpm).filter(Number.isFinite).sort((a,b)=>a-b));
      const bf=rate(first), af=rate(second), bp=gp(first), ap=gp(second), notes=[];
      if(bf!==null&&af!==null){ const c=af-bf; notes.push(c<-0.1?`Filler words decreased from ${bf.toFixed(1)} to ${af.toFixed(1)} per 100 words.`:c>0.1?`Filler words increased from ${bf.toFixed(1)} to ${af.toFixed(1)} per 100 words.`:`Filler words stayed about the same at ${af.toFixed(1)} per 100 words.`); }
      if(bp!==null&&ap!==null) notes.push(`Median pace changed from ${bp} to ${ap} words per minute. Compare this with your chosen target; faster is not automatically better.`);
      status=notice?`${notice} ${sessions.length} practice sessions kept.`:`${sessions.length} sessions · ${eligible.length} had enough speech for a pace estimate.`;
      retro=notes.length?`${notes.join(' ')} Practice goal: ${GOALS[focus]||'Try one more precise word when it makes your point clearer.'}`:'There is not enough comparable data for a progress claim yet. Keep recording sessions in this context.'; }
    const pats=[];
    if(state!=='unavailable'&&sessions.reduce((a,x)=>a+(Number(x.fillerWords)||0),0)>=3){ const part=sessions.filter(x=>(Number(x.fillerWords)||0)>0);
      pats.push({id:'filler_words',label:'filler',dismissed:part.length>0&&part.every(x=>(x.dismissedPatterns||[]).includes('filler_words')),useful:part.some(x=>(x.usefulPatterns||[]).includes('filler_words')),
        text:(n=>n?`Filler words (um, uh, erm) appeared ${n} times. Try a short pause when you notice one.`:'You hid this filler pattern. Turn it back on to include it in your notes and trend.')(sessions.filter(x=>!(x.dismissedPatterns||[]).includes('filler_words')).reduce((a,x)=>a+(Number(x.fillerWords)||0),0))}); }
    if(state!=='unavailable') for(const [id,label] of Object.entries(LANG_PATTERNS)){ const part=sessions.filter(x=>(x.languagePatterns||[]).includes(id)); if(!part.length) continue;
      const count=part.filter(x=>!(x.dismissedPatterns||[]).includes(id)).reduce((a,x)=>a+x.languagePatterns.filter(p=>p===id).length,0), dismissed=part.every(x=>(x.dismissedPatterns||[]).includes(id));
      pats.push({id,label,dismissed,useful:part.some(x=>(x.usefulPatterns||[]).includes(id)),rule:dismissed?null:C.rules.find(r=>r&&r.id===id),
        text:dismissed?`You hid the possible ${label} pattern. It remains excluded from this view.`:`Possible ${label} appeared ${count} times in recognized speech. Check each suggestion against the transcript and your meaning.`}); }
    return {settings,state,sessions,pace,pitch,fillers:wsum>0?(fsum*100/wsum).toFixed(1):'—',status,retro,pats};
  }
  BESPOKE['speech-coach']=(spec,v,t)=>{
    const ts=tstate(spec); ts.tab=ts.tab||'Overview'; const C=A.coach, paid=canRun(t);
    const draw=()=>{
      pgPage(spec,draw); const panel=PANEL.coach[ts.tab]||'overview';
      const M=coachModel(), micOff=!!A.native&&A.native.desktop&&A.native.microphone!=='granted'&&A.native.microphone!=='unknown';
      const banner=micOff?`<div class="pg-banner" role="status"><span class="pg-bi" aria-hidden="true">!</span><span class="pg-bt"><b>Needs Microphone access</b><small>Speech to text and Speech Coach cannot hear you without it.</small></span><a class="link acc" data-audperm="microphone">${A.native.microphone==='denied'?'Open System Settings':'Allow'}</a></div>`:'';
      let body='';
      if(ts.tab==='Overview'){
        const pn=AU.paceNote(M.pace,M.settings), fc=AU.fillerChange(M.sessions), trend=AU.trendRates(M.sessions);
        const fnote=fc===null?'Lower is better':Math.abs(fc)<0.1?'About the same as before':`${fc<0?'↓':'↑'} ${Math.abs(fc).toFixed(1)} since the sessions before`;
        const tiles=C.loaded&&M.sessions.length&&M.state!=='unavailable'?`<div class="dash" style="grid-template-columns:repeat(3,1fr)"><div class="tile"><h3>Pace</h3><div class="big">${M.pace===null?'—':M.pace}<small>words/min</small></div><div class="sub${pn.tone==='ok'?' pg-ok':''}">${esc(pn.text)}</div></div><div class="tile"><h3>Filler words</h3><div class="big">${M.fillers}<small>per 100 words</small></div><div class="sub">${esc(fnote)}</div></div><div class="tile"><h3>Sessions</h3><div class="big">${M.sessions.length}</div><div class="sub">${M.pitch===null?'':`Your usual pitch: ${M.pitch} Hz`}</div></div></div>
          ${trend.length>1?`<div class="card" style="margin-top:12px">${nlTrend(trend)}</div>`:''}`:'';
        const status=!C.loaded?(paid?'Loading local coaching history…':'Speech Coach history appears here once OfficeKit is activated.'):C.err||M.status;
        body=`${tiles}<div class="card" style="margin-top:12px"><p class="pg-cstatus" role="status" aria-live="polite">${esc(status)}</p>${C.loaded&&M.state==='paused'?'<p class="pg-cnote">Speech Coach is paused. Resume it from the OfficeKit menu bar controls.</p>':''}${C.loaded&&!C.err&&M.retro?`<p class="pg-retro">${esc(M.retro)}</p>`:''}
          ${M.pats.length?`<ul class="pg-pats" aria-label="Common speaking patterns">${M.pats.map(p=>`<li class="pg-pat"><p>${esc(p.text)}</p>${p.rule?`<p class="pg-rule"><span>Rule: ${esc(p.rule.rule)}</span><span>Not: ${esc(p.rule.wrong)}</span><b>Say: ${esc(p.rule.right)}</b></p>`:''}<div class="pg-patacts"><label><input type="checkbox" class="pg-cb" data-audpat="${esc(p.id)}" data-k="dismissed" ${p.dismissed?'checked':''} aria-label="${esc(p.label)} pattern Hide this tip"> Hide this tip</label><label><input type="checkbox" class="pg-cb" data-audpat="${esc(p.id)}" data-k="useful" ${p.useful?'checked':''} aria-label="${esc(p.label)} pattern This helped"> This helped</label></div></li>`).join('')}</ul>`:''}</div>
          ${C.msg?`<p class="pg-msg ${C.tone||''}" role="status">${esc(C.msg)}</p>`:''}`;
      } else {
        const S=M.sessions.slice().reverse();
        body=`<div class="card"><h2 id="pg-csh">Speech Coach sessions</h2>${S.length?`<ul class="pg-slist" aria-labelledby="pg-csh">${S.map(s=>{ const row=AU.sessionRow(s), corr=AU.coachingRows(s).filter(x=>!x.filler);
          return `<li><span class="pg-kind" data-kind="${row.kind}">${row.kind}</span><span class="pg-mt"><b>${esc(row.title)}</b><span>${esc(row.meta)}</span>${corr.length?`<details class="pg-fold"><summary>${corr.length} ${corr.length===1?'correction':'corrections'}</summary><ul>${corr.map(c=>`<li><s>${esc(c.said)}${c.times?` ×${c.times}`:''}</s> → <b>${esc(c.better)}</b></li>`).join('')}</ul></details>`:''}</span></li>`; }).join('')}</ul>`
          :'<p class="muted pg-empty">No sessions yet. Turn on Speech Coach in Settings, then speak in any app or start a practice session.</p>'}
          <p class="pg-foot">Kept on this Mac: the numbers and a coached meeting’s corrections, never the audio${C.notes.length?' · <a class="link red" data-audc="clear">Clear coach history</a>':''}</p></div>${C.msg?`<p class="pg-msg ${C.tone||''}" role="status">${esc(C.msg)}</p>`:''}`;
      }
      v.innerHTML=`<div class="tool">${tabsHTML(spec,ts)}${readyHTML('coach',panel)}${lockLine(t)}${banner}${body}</div>`;
      hydrate(v);
      ownBar(C.practice?'Practice session started':'',[{l:C.practice?'Stop practice session':'Start a practice session',p:!C.practice,red:C.practice,dis:C.busy||(!!A.native&&!A.native.desktop),fn:paidOr(t,'Speech Coach',practice)}]);
    };
    async function practice(){
      const f=native(); if(!f||C.busy) return; C.busy=true; draw();
      try{ const snap=await f('quick_controls_set_tool',{tool:'listenIn',enabled:!C.practice}); C.practice=typeof (snap&&snap.listenIn)==='boolean'?snap.listenIn:!C.practice;
        C.msg=C.practice?'Practice session started. The coach window shows your cues; it is not saved as a transcript.':'Practice session ended. Its numbers are in Sessions.'; C.tone=''; refreshCoach(t); }
      catch(e){ C.msg=errText(e,'The practice session could not start.'); C.tone='err'; }
      finally{ C.busy=false; draw(); }
    }
    v.onclick=e=>{
      const q=s=>e.target.closest(s); let el;
      if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; draw(); return; }
      if((el=q('[data-audperm]'))){ ask(t,'Speech Coach',()=>setupAct(el,'coach',t)); return; }
      if(q('[data-audc="clear"]')){ ask(t,'Speech Coach',()=>pgConfirm('Clear coach history?','Clear all saved Speech Coach notes and progress from this Mac?','Clear',async()=>{
        try{ await native()('speech_coach_clear_notes'); C.notes=[]; C.msg=''; }catch(_){ C.msg='Speech Coach history could not be cleared.'; C.tone='err'; } draw(); })); return; }
    };
    v.onchange=e=>{ const c=e.target.closest('[data-audpat]'); if(!c) return;
      if(!gate('Speech Coach','mic',()=>openTool(t.id,true))){ c.checked=!c.checked; return; }
      const dismissed=c.dataset.k==='dismissed', cmd=dismissed?'speech_coach_set_pattern_dismissed':'speech_coach_set_pattern_useful';
      c.disabled=true;
      Promise.resolve(native()(cmd,{patternId:c.dataset.audpat,[dismissed?'dismissed':'useful']:c.checked})).then(()=>refreshCoach(t)).catch(()=>{ c.checked=!c.checked; c.disabled=false; C.msg='Feedback could not be saved.'; C.tone='err'; draw(); }); };
    draw();
    if(paid){ if(!A.reading) readNative('coach',t); refreshCoach(t); }
  };
}
