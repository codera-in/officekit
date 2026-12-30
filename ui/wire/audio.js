/* ── Audio (Phase D6): Voice Transcription, Meeting Notes and Speech Coach run on 1.0.190's flows (legacy/index.html
   toggleMeetingRecording, the dictation-meeting-* events, transcribeDictationAudioFile, processMeetingNotes,
   saveMeetingNotes, the transcript History, refreshSpeechCoachNotes) and model (OfficeKitAudioCode: the History store, the
   steps helpers, assets/officekit-audio-tools.js and the saved-meeting card), in the prototype's markup. Recording,
   file transcription, permissions and the speech model are the native commands 1.0.190 called; the notes come from
   POST /api/dictate/format-notes. Transcripts stay where 1.0.190 kept them (this Mac's History store, the record store's
   saved meeting notes) and are never logged. Every command here is paid: a locked Mac reads nothing native and asks to
   activate first. One recording at a time; leaving the page does not stop it, and Quit asks while it runs. ── */
if(OfficeKitData.source==='real'){
  const AC=OfficeKitAudioCode, AU=AC.audio, SP=OfficeKitSpeech;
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
  const words=s=>AC.card.wordsIn(s); // times and names are not words
  const prefs=()=>(window.OfficeKitDictation&&OfficeKitDictation.prefs())||{};
  const ask=(t,label,fn)=>{ if(gate(label,toolIcon(t),()=>{ openTool(t.id,true); fn(); })) fn(); };

  const A={native:null,reading:false,poll:0,rec:null,work:null,held:null,interrupted:[],calendar:null,pendingCoach:null,coaching:null,coachingLoading:null,
    voice:{result:null,fileBusy:false,fileMsg:'',fileTone:'',recErr:'',msg:'',tone:'',copied:false,busy:false},
    meeting:{result:null,fileBusy:false,fileMsg:'',fileTone:'',recErr:'',msg:'',tone:'',copied:false,busy:false,source:'dual',seq:0,making:null},
    coach:{status:null,notes:[],rules:[],loaded:false,loading:false,msg:'',practice:false,busy:false,show:null,what:'fillers'},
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
  // 1.0.190 read History every hour: reading is what removes transcripts past the chosen period, so they leave this Mac
  // (and the panel's memory) while the window stays on another page. Nothing is read while automatic cleanup is off.
  const sweepHistory=()=>{ if(!histPolicy().enabled) return; histList(); syncPanel(); paint(); };
  setInterval(sweepHistory,60*60*1000);
  // Returns the saved entry's id, or false when it could not be saved (1.0.190 saveDictationHistory).
  function saveHistory(text,source,steps,extra){
    try{ if(!HS) throw Error('Transcript history is unavailable in this window.');
      const list=extra===undefined?HS.add(text,source,steps):HS.add(text,source,steps,extra); syncPanel(); return (list&&list[0]&&list[0].id)||true; }
    catch(e){ A.hist.msg=e.message; A.hist.tone='bad'; return false; }
  }
  const savedMeetings=()=>{ try{ const l=REC&&REC.read(); return l&&l.ok?l.state.savedResults.filter(x=>x.kind==='meeting-notes'):[]; }catch(_){ return []; } };
  // The calendar event's name, or the meeting's own date (today only when the meeting has no date).
  const meetingTitle=r=>A.calendar&&A.calendar.title?A.calendar.title:OfficeKitMeetingTitles.defaultTitle(r||{});
  // Only the Markdown is kept (never the transcript as a field, or audio); an edit replaces the earlier copy in one write.
  // Another meeting that happens to have the same notes keeps its own copy. A coached meeting keeps its coach note's id.
  function saveMeetingNotes(r){
    const markdown=r.notes||''; if(!markdown.trim()||markdown.length>262144||!REC) return null;
    // The store's own reason is shown with it, as 1.0.190 did (showRecordStoreError): a full store is fixed by deleting a saved meeting.
    const bad=code=>{ recFail(code); say('meeting','Could not save these notes. Your edited notes are unchanged.','bad'); return null; };
    const loaded=REC.read(); if(!loaded||!loaded.ok) return bad(loaded&&loaded.code||'storage-unavailable');
    const list=loaded.state.savedResults, coach=r.coachSessionId||'', fresh=!['history','saved'].includes(r.from);
    const title=(r.title||meetingTitle(r)).trim().slice(0,120);
    // Unchanged only when the Markdown and the title both match: a new title on the same notes is still saved.
    const same=list.find(x=>x.kind==='meeting-notes'&&x.result&&x.result.markdown===markdown&&(x.title||'')===title&&(r.snapshotId?x.id===r.snapshotId:!fresh)&&(!coach||(x.inputs&&x.inputs.coachSessionId)===coach)); if(same) return same.id;
    const old=list.find(x=>x.id===r.snapshotId);
    const saved=REC.saveResultSnapshot({kind:'meeting-notes',toolId:'dictate_stt',title,createdAt:old&&old.createdAt||new Date().toISOString(),inputs:{...(coach?{coachSessionId:coach}:{}),...(r.titleSource?{titleSource:r.titleSource}:{})},result:{markdown},replaceId:r.snapshotId||undefined});
    return saved.ok?saved.snapshot.id:bad(saved.code);
  }
  // The notes were made or edited. Once they are saved, what the person wrote is in them, so its draft and any audio kept for it go.
  function notesReady(){
    const r=A.meeting.result; if(!r) return; const id=saveMeetingNotes(r); if(!id) return;
    r.snapshotId=id; Object.assign(r, OfficeKitMeetingTitles.initial(r, A.calendar&&A.calendar.title));
    if(r.draftAt){ if(A.held&&A.held.at===r.draftAt){ if(A.held.release) A.held.release(); A.held=null; } AU.writeDraft(r.draftAt,''); r.draftAt=null; }
  }

  /* ══ This Mac's speech setup (assets/officekit-audio-tools.js readNative) ══ */
  async function readNative(view,t){
    const f=native(); if(!f){ A.native={desktop:false}; paint(); return; }
    if(!canRun(t)||A.reading) return; A.reading=true;
    const safe=async(c,a)=>{ try{ return await f(c,a); }catch(_){ return null; } };
    try{
      const [model,mic,acc,screen,hotkey,coach,quick,left]=await Promise.all([safe('dictation_model_status'),safe('dictation_microphone_permission'),safe('dictation_accessibility_permission'),
        view==='meeting'?safe('dictation_screen_recording_permission'):null,safe('dictation_hotkey_status'),view==='coach'?safe('speech_coach_status'):null,view==='coach'?safe('quick_controls_status'):null,view==='coach'?null:safe('dictation_meeting_interrupted')]);
      // While one is being finished the recorder lists none; keep showing it.
      if(Array.isArray(left)&&!(A.work&&A.work.kind==='finish')) A.interrupted=left.filter(x=>x&&typeof x.id==='string'&&Number.isFinite(x.startedAt)&&Number.isFinite(x.seconds));
      A.native={desktop:true,model:model&&typeof model==='object'?{id:model.model_id,state:model.state,model:model.model,message:model.message,progress:model.progress}:null,
        microphone:(mic&&mic.permission)||'unknown',inputMissing:!!mic&&mic.permission==='granted'&&mic.input_available===false,accessibility:(acc&&acc.permission)||'unknown',
        screen:(screen&&screen.permission)||(A.native&&A.native.screen)||'unknown',source:A.meeting.source,
        hotkey:{on:!!hotkey&&!!hotkey.state&&hotkey.state!=='disabled',label:AC.hotkeyLabel(hotkey&&hotkey.key,hotkey&&hotkey.custom_binding)},
        coach:coach&&coach.settings?{enabled:!!coach.settings.enabled,paused:!!coach.settings.paused}:(A.native&&A.native.coach)||null};
      // The microphone was allowed while a dictation shortcut was waiting for it: it is turned on now, not at the next launch.
      const DK=window.OfficeKitDictation; if(DK&&mic&&mic.permission==='granted'&&hotkey&&hotkey.state==='disabled') DK.restoreIfWaiting().then(()=>{ const h=DK.state.hotkey; if(h&&h.state!=='disabled'&&A.native&&A.native.hotkey&&!A.native.hotkey.on){ A.native.hotkey={on:true,label:AC.hotkeyLabel(h.key,h.custom_binding)}; paint(); } }).catch(()=>{});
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
      retry:()=>{ makeNotes(); },
      // Nothing was stopped by the app itself; if the recording has ended some other way, the question goes.
      'stop-recording':()=>{ if(A.rec&&A.rec.owner==='meeting'&&!A.rec.stopping) return toggle('meeting'); card.callBack(); return undefined; }}});
  function openResult(tab){ if(tab&&A.meeting.result) A.meeting.result.tab=tab; if(BYID.meeting_notes) openToolNav('meeting_notes'); }
  window.OfficeKitMeetingAct=payload=>card.act(payload);

  const LEVELS=40;
  function startRec(owner,source){
    card.reset(); A.pendingCoach=null; // a coach note still waiting was of an earlier recording that had no transcript
    A.rec={owner,source,seconds:0,draft:'',translation:'',stopping:false,health:null,mic:[],mac:[],at:owner==='meeting'?Date.now():null,own:'',id:null};
    A[owner].result=null; A[owner].recErr=''; A[owner].msg=''; quitFlag(true);
  }
  async function toggle(view){
    const f=native(), V=A[view]; if(V.busy) return;
    if(!f){ V.recErr='Recording works in the OfficeKit desktop app.'; paint(); return; }
    V.busy=true; V.recErr=''; paint();
    try{
      if(!A.rec){ const source=view==='meeting'?A.meeting.source:'microphone';
        await f('dictation_meeting_record_start',{source,owner:view}); if(!A.rec) startRec(view,source); }
      else if(A.rec.owner===view&&!A.rec.stopping){ // The "stopped" event can arrive before the command returns; it has already cleared the recording then.
        await f('dictation_meeting_record_stop'); if(A.rec) A.rec.stopping=true; quitFlag(false); }
    }catch(e){ V.recErr=errText(e,'Recording failed.'); }
    finally{ V.busy=false; paint(); }
  }
  async function retrySource(){
    const f=native(), R=A.rec, w=R&&AU.sourceWarning(R.health,R.owner); if(!f||!w||!w.source) return;
    A[R.owner].recErr='';
    try{ await f('dictation_meeting_restart_source',{source:w.source}); }catch(e){ A[R.owner].recErr=errText(e,'The audio source could not be started.'); }
    livePaint();
  }
  // A recording's audio goes only once nothing in it can still be lost.
  const releaseAudio=id=>{ const f=native(); if(id&&f) Promise.resolve(f('dictation_meeting_delete_recording',{id})).catch(()=>{ /* the recorder clears it after seven days */ }); };
  /* A recording has ended (or an interrupted one was finished): its transcript goes to History, then its audio may go, then a
     meeting's notes are made. `d` is what the page had: {owner, draft, translation, seconds, own, at, title, recovered}. */
  function finished(p,d){
    p=p||{}; const owner=d.owner, whole=typeof p.text==='string', text=(whole?p.text:d.draft||'').trim(), translation=(whole?String(p.translated_text||''):d.translation||'').trim();
    const seconds=Number.isFinite(p.duration_seconds)?p.duration_seconds:d.seconds||0, failed=Number(p.failed_seconds)||0, canRetry=p.can_retry!==false, V=A[owner];
    const own=owner==='meeting'?String(d.own||'').trim():'';
    const saved=text?saveHistory(text,'meeting',undefined,owner==='voice'?{tool:'voice'}:undefined):true, historyId=typeof saved==='string'?saved:null;
    const release=p.recording_id&&saved&&!(failed>0&&canRetry)?()=>releaseAudio(p.recording_id):null;
    // From here the History entry leads back to what the person wrote; without one, the audio waits until the notes are saved.
    const safe=!own||(!!historyId&&AU.writeDraft(d.at,d.own,{history:historyId}));
    A.held=safe?null:{at:d.at,release}; if(safe&&release) release();
    if(owner==='meeting'&&!d.recovered) card.transcriptSaved({text,ownNotes:!!own,seconds,calendarTitle:A.calendar?A.calendar.title:''});
    // One that could not be finished shows up on the page once the recorder has let go of it.
    if(failed>0||!text||!saved) setTimeout(()=>{ const v=viewOf(); if(v&&v!=='coach') readNative(v,BYID[TOOL[v]]); },1000);
    V.recErr=!text&&failed>0?canRetry?'The recording could not be transcribed. It is kept on this Mac, so you can try again.':'The recording could not be transcribed, and its sound could not be saved on this Mac.'
      :!text&&!own?d.recovered?'No speech was found in that recording, so it was deleted.':'Recording stopped. No speech has been recognized yet.':'';
    if(!text&&!own){ paint(); return; }
    const lost='The transcript could not be saved to History. Copy or download it now.';
    if(owner==='voice'){ V.result={text,translation,historyId,seconds,from:'record',tab:'transcript',failed,canRetry};
      if(saved) say('voice',translation?'The transcript and its English translation are ready and saved on this Mac.':'The transcript is ready and saved on this Mac.'); else say('voice',lost,'bad'); paint(); return; }
    showMeeting({transcript:text,historyId,seconds,from:d.recovered?'recovered':'record',title:d.title,when:d.when,own,draftAt:own?d.at:null,failed,canRetry});
    if(saved) say('meeting',text?'The meeting transcript is saved on this Mac. Making the notes…':'Making the notes from what you wrote…'); else say('meeting',lost,'bad');
    makeNotes();
  }
  async function bindRecorder(){
    const listen=window.__TAURI__&&window.__TAURI__.event&&window.__TAURI__.event.listen; if(typeof listen!=='function') return;
    const on=(name,fn)=>Promise.resolve(listen(name,e=>fn(e&&e.payload))).catch(()=>{});
    // A recording started outside the page (the reminder's Record, Quick controls, the launcher) is a meeting.
    await on('dictation-meeting-started',p=>{ card.reset(); if(A.rec) return; startRec('meeting',p&&p.source==='dual'?'dual':'microphone'); paint(); });
    await on('dictation-meeting-chunk',p=>{ if(!A.rec||!p||typeof p.text!=='string'||!p.text.trim()) return;
      const R=A.rec, gap=R.owner==='meeting'?'\n':' ', tr=typeof p.translated_text==='string'?p.translated_text.trim():'';
      R.draft=R.draft?R.draft+gap+p.text.trim():p.text.trim(); if(tr) R.translation=R.translation?R.translation+gap+tr:tr;
      livePaint(); });
    await on('dictation-meeting-progress',p=>{ if(!p||!Number.isFinite(p.duration_seconds)) return; card.progress(p.duration_seconds);
      const R=A.rec; if(!R) return; R.seconds=p.duration_seconds;
      // The draft is tied to its recording as soon as the recording has an id, so a crash finds it again.
      if(typeof p.recording_id==='string'&&R.id!==p.recording_id){ R.id=p.recording_id; if(R.at) AU.writeDraft(R.at,R.own,{recording:R.id}); }
      if(p.microphone){ R.health=p; for(const [list,level] of [[R.mic,p.microphone_level],[R.mac,p.system_level]]){ list.push(Math.max(0,Math.min(1,Number(level)||0))); if(list.length>LEVELS) list.shift(); } }
      livePaint(); });
    await on('dictation-meeting-stopping',()=>{ if((A.rec?A.rec.owner:'meeting')==='meeting') card.stopping(A.calendar?A.calendar.title:''); if(A.rec&&!A.rec.stopping){ A.rec.stopping=true; paint(); } });
    await on('dictation-meeting-stopped',p=>{
      const r=A.rec||{draft:'',translation:'',seconds:0,own:'',at:null}, said=p&&(p.owner==='voice'||p.owner==='meeting')?p.owner:null;
      const owner=said||r.owner||(viewOf()==='meeting'?'meeting':'voice'); A.rec=null; quitFlag(false);
      finished(p,{...r,owner}); });
    await on('meeting-call-ended',p=>{ if(!A.rec||A.rec.owner!=='meeting'||A.rec.stopping||prefs().askWhenCallEnds===false) return; card.callEnded(p&&p.app); });
    await on('meeting-call-back',()=>card.callBack());
    await on('dictation-transcription-progress',p=>{ if(A.work&&p) workMoved(p); });
    await on('meeting-notes-progress',p=>{ const M=A.meeting.making; if(!M||M.basic||!p||!(p.parts>0)) return; const first=!M.parts; M.done=Math.min(p.parts,Number(p.done)||0); M.parts=p.parts; if(first) return paint(); const el=$('#v-tool .wk'); if(el&&viewOf()==='meeting') workSet(el,makingOpts()); });
    // A coached meeting's note was saved as it stopped: the meeting's result gets a Coaching tab, and the card its tips.
    await on('speech-coach-meeting-saved',async p=>{ const id=p&&typeof p.sessionId==='string'&&p.sessionId.length<=64?p.sessionId:null; if(!id) return;
      const r=A.meeting.result;
      if(r&&r.from==='record'&&!r.coachSessionId){ r.coachSessionId=id; if(r.snapshotId) notesReady(); paint(); } else A.pendingCoach={id,at:Date.now()};
      try{ const notes=await native()('speech_coach_notes'), s=Array.isArray(notes)?notes.find(x=>x&&x.id===id):null, tips=s?AU.coachingSummary(s).tips:0; if(tips>0) await card.coachingTips(tips); }catch(_){ /* the card still shows the saved notes */ } });
    await on('dictation-error',p=>{ if(p&&p.speech_model===true&&typeof p.message==='string'&&p.meeting){ A.meeting.recErr=p.message; paint(); } });
  }
  bindRecorder();
  /* ══ Audio files (1.0.190 transcribeDictationAudioFile): the shell's own picker, transcribed on this Mac ══ */
  // For Activity (Phase E): the tool, state and times only; never a transcript or a file name.
  const RUNS=OfficeKitTasks.recorder();
  window.OfficeKitAudioRuns=Object.freeze({list:RUNS.list});
  // Push-to-talk (ui/wire/dictation.js, Phase F) saves to the same History store and refreshes the Speech Coach notes.
  window.OfficeKitAudioHistory=Object.freeze({save:(...a)=>{ const id=saveHistory(...a); paint(); return id; },list:histList,policy:histPolicy,store:()=>HS,repaint:paint,pushToTalk:()=>pttPaint(),
    coach:()=>{ A.coach.loaded=false; if(viewOf()==='coach') refreshCoach(st.spec&&BYID[st.spec.id]); }});
  /* Work the speech engine reports on: a file, or an interrupted recording. The time done out of the length comes from the
     engine; a step it cannot measure shows only the time spent (workCard). Stop ends it in the engine, not only here. */
  const STOPPED='Transcription stopped';
  const STEP={choose:['Choose a recording…','It is turned into text on this Mac'],reading:['Opening the recording…',''],loading:['Getting the speech model ready…',''],transcribing:['Turning speech into text…','On this Mac'],translating:['Translating into English…','On this Mac']};
  // SenseVoice and Nemotron are slow to load (PG_WAIT): while a recording waits for the model, the card says why.
  const modelWait=()=>PG_WAIT[((A.native||{}).model||{}).id]||'';
  function workOpts(){ const w=A.work, [title,step]=STEP[w.step]||STEP.transcribing, known=w.total>0&&w.done!==null;
    return {key:TOOL[w.view],title,step:w.stopping?'Stopping…':w.step==='loading'&&modelWait()||w.name||step,pct:known?w.done/w.total*100:null,count:known?`${AU.clockText(w.done)} of ${AU.clockText(w.total)}`:''}; }
  function workMoved(p){ const w=A.work, was=w.step; if(!STEP[p.step]) return;
    w.step=p.step; w.total=Number.isFinite(p.total_seconds)?p.total_seconds:0; w.done=Number.isFinite(p.done_seconds)?Math.min(p.done_seconds,w.total||p.done_seconds):null;
    if(w.run) w.run.percent=w.total>0&&w.done!==null?w.done/w.total*100:undefined;
    if(viewOf()!==w.view) return; const el=$('#v-tool .au-work .wk'); if(!el||was==='choose') paint(); else workSet(el,workOpts()); }
  const workHTML=()=>`<div class="au-work">${workCard(workOpts())}${A.work.step==='choose'?'':`<button class="btn" data-austop ${A.work.stopping?'disabled':''}>${A.work.stopping?'Stopping…':'Stop'}</button>`}</div>`;
  function stopWork(){ const f=native(), w=A.work; if(!f||!w||w.stopping) return; w.stopping=true; paint();
    Promise.resolve(f('dictation_transcription_stop')).then(ok=>{ if(ok===false&&A.work===w){ w.stopping=false; paint(); } }).catch(()=>{ if(A.work===w){ w.stopping=false; paint(); } }); }
  // A recording picked on the tool choice (dropped, or opened from Finder) is read at once, on the tab that shows it.
  function handedFile(id){ const set=st.intake; if(!set||st.fromIntake!==id||typeof set.selection!=='string'||set._takenBy) return null;
    set._takenBy=id; const f=set.files.find(x=>x.on&&x.id); return f?{selectionId:set.selection,fileId:f.id,fileName:f.name}:null; }
  // The drop area once a handed file could not be read: its name, and another try without choosing it again.
  const givenLine=(V,attr)=>V.given?`<b>${esc(V.given.fileName)}</b><span><a class="link acc" ${attr}="given" ${V.fileBusy||A.rec||A.work?'aria-disabled="true"':''}>Try again</a> · <a class="link" ${attr}="file" ${V.fileBusy||A.rec||A.work?'aria-disabled="true"':''}>Choose another file…</a></span>`:'';
  async function transcribeFile(view,given){
    const f=native(), V=A[view]; V.given=given||null; if(V.fileBusy||A.work){ if(given){ V.fileMsg='Wait for the current transcription to finish, then try again.'; V.fileTone=''; paint(); } return; }
    if(!f){ V.fileMsg='Audio-file transcription is available in the macOS desktop app.'; V.fileTone=''; paint(); return; }
    const run=RUNS.start(TOOL[view],'Transcribe an audio file',{cancel:stopWork});
    V.fileBusy=true; V.fileMsg=''; V.fileTone=''; A.work={view,kind:'file',step:given?'reading':'choose',name:given?given.fileName:'',done:null,total:0,stopping:false,run}; paint();
    try{
      const p=await (given?f('dictation_transcribe_audio_file',{picked:given}):f('dictation_transcribe_audio_file'));
      const text=typeof (p&&p.text)==='string'?p.text.trim():''; if(!text) throw Error('No speech was recognized in this audio file.');
      RUNS.end(run,'done'); A.work=null; V.given=null;
      const translation=typeof (p&&p.translated_text)==='string'?p.translated_text.trim():'';
      const saved=saveHistory(text,view==='meeting'?'meeting':'audio-file'), historyId=typeof saved==='string'?saved:null, lost='The transcript could not be saved to History. Copy or download it now.';
      if(view==='meeting'){ showMeeting({transcript:text,historyId,seconds:0,from:'file'}); if(saved) say('meeting','Audio transcribed on this Mac. Making the notes…'); else say('meeting',lost,'bad'); makeNotes(); }
      else { A.voice.result={text,translation,historyId,seconds:0,from:'file',tab:'transcript'};
        if(saved) say('voice',translation?'Audio transcribed on this Mac, with an English translation.':'Audio transcribed on this Mac and saved to History.'); else say('voice',lost,'bad'); }
    }catch(e){ const m=errText(e,'Audio could not be transcribed.');
      if(m===STOPPED){ RUNS.end(run,'cancelled'); V.fileMsg='Stopped. Nothing was saved, and your file is unchanged.'; V.fileTone=''; }
      // Closing the picker is not a task: it leaves Activity.
      else if(/cancel/i.test(m)){ RUNS.drop(run); V.fileMsg='No file was chosen.'; V.fileTone=''; }
      else { if(run.state==='running') RUNS.end(run,'failed',{error:'Audio could not be transcribed.'});
        V.fileMsg=/prepare|model/i.test(m)?'Download the speech model in Settings › Dictation, then try again.':m; V.fileTone='err'; } }
    finally{ V.fileBusy=false; if(A.work&&A.work.run===run) A.work=null; paint(); }
  }

  /* ══ A recording OfficeKit could not finish (a crash, a quit, a model that failed): finish it, or delete it ══ */
  const interruptedFor=view=>A.interrupted.find(x=>x.owner===view)||null;
  async function finishInterrupted(view){
    const f=native(), item=interruptedFor(view), V=A[view]; if(!f||!item||A.work||A.rec) return;
    const run=RUNS.start(TOOL[view],'Finish a recording',{cancel:stopWork});
    A.work={view,kind:'finish',step:'loading',done:null,total:0,stopping:false,run}; V.recErr=''; V.msg=''; paint();
    try{
      const p=await f('dictation_meeting_finish_interrupted',{id:item.id});
      RUNS.end(run,'done'); A.work=null; A.interrupted=A.interrupted.filter(x=>x.id!==item.id);
      const draft=view==='meeting'?AU.draftOf(item):null;
      // A recovered meeting is dated by when it was recorded, not by when it was recovered.
      finished(p,{owner:view,seconds:item.seconds,own:draft?draft.text:'',at:draft?draft.at:null,recovered:true,when:new Date(item.startedAt*1000).toISOString(),title:view==='meeting'?`Meeting notes · ${new Date(item.startedAt*1000).toLocaleDateString()}`:''});
    }catch(e){ const m=errText(e,'The recording could not be transcribed. It is still saved.'), stop=m===STOPPED; A.work=null;
      RUNS.end(run,stop?'cancelled':'failed',{error:stop?'':'The recording could not be transcribed.'});
      if(stop) say(view,'Stopped. What is already done is kept, so you can go on later.'); else V.recErr=m; paint(); }
  }
  function deleteInterrupted(view){
    const item=interruptedFor(view); if(!item||A.work) return;
    pgConfirm(`Delete this interrupted ${view==='voice'?'recording':'meeting'} from this Mac?`,'Its sound and anything already transcribed are removed. This cannot be undone.','Delete',async()=>{
      const V=A[view]; V.recErr='';
      try{ await native()('dictation_meeting_delete_recording',{id:item.id}); A.interrupted=A.interrupted.filter(x=>x.id!==item.id); }
      catch(e){ V.recErr=errText(e,'The recording could not be deleted.'); } paint(); });
  }
  function interruptedHTML(view){
    const item=interruptedFor(view); if(!item||A.rec) return ''; if(A.work&&A.work.kind==='finish') return A.work.view===view?workHTML():'';
    const x=AU.interruptedText(item);
    return `<div class="card au-left" role="group" aria-label="Interrupted recording"><span class="au-ic" aria-hidden="true">${ico('undo')}</span><span class="au-lt"><b>${esc(x.title)}</b><span>${esc(x.detail)}</span></span><a class="link red" data-auleft="delete">Delete</a><button class="btn primary" data-auleft="finish" ${A.work?'disabled':''}>${view==='voice'?'Make the transcript':'Make the notes'}</button></div>`;
  }

  /* ══ Meeting notes (1.0.190 processMeetingNotes): a local formatter picks out decisions and action items ══ */
  function showMeeting(d){
    let coach=null; if(d.from==='record'&&A.pendingCoach&&Date.now()-A.pendingCoach.at<600000) coach=A.pendingCoach.id; if(d.from==='record') A.pendingCoach=null;
    const old=d.notes?SP.split(d.notes).transcript:''; // saved notes carry their transcript
    A.meeting.result={transcript:d.transcript||old,notes:d.notes||'',notesState:d.notes?'ready':'idle',stale:false,historyId:d.historyId||null,snapshotId:d.snapshotId||null,seconds:d.seconds||0,from:d.from,
      own:d.own||(d.notes?SP.ownNotes(d.notes):''),draftAt:d.draftAt||null,failed:d.failed||0,canRetry:d.canRetry!==false,hasTranscript:!!(d.transcript||old),coachSessionId:d.coachSessionId||coach,title:d.title||'',titleSource:d.titleSource||'',when:d.when||new Date().toISOString(),tab:'notes'};
  }
  // OfficeKit closed before these notes were saved: opening the transcript goes on with them.
  function resumeNotes(entry){
    const draft=AU.readDrafts().find(x=>x.history&&x.history===entry.id); if(!draft) return false;
    showMeeting({transcript:entry.text,historyId:entry.id,from:'recovered',own:draft.text,draftAt:draft.at,when:draft.at,title:`Meeting notes · ${new Date(draft.at).toLocaleDateString()}`});
    A.meeting.msg=''; openToolNav('meeting_notes'); makeNotes(); return true;
  }
  const makingOpts=()=>{ const M=A.meeting.making||{}; return {key:'meeting_notes',title:'Making the notes…',step:M.parts?'Reading the meeting on this Mac':'On this Mac',pct:M.parts?M.done/M.parts*100:null,count:M.parts?`${M.done} of ${M.parts} parts`:''}; };
  /** The summary by Apple's model on this Mac, or null: then the notes are made with keyword rules. */
  async function summarize(transcript,ownNotes,M){
    const f=native(); if(!f||!transcript||prefs().appleSummary===false) return null;
    const skip=new Promise(done=>{ M.skip=()=>{ M.basic=true; done(null); Promise.resolve(f('meeting_notes_summarize',{transcript:'',ownNotes:''})).catch(()=>{ /* a new request ends the one before */ }); }; });
    try{ const s=await Promise.race([f('meeting_notes_summarize',{transcript,ownNotes}),skip]); return s&&Array.isArray(s.points)?s:null; }catch(_){ return null; }
  }
  async function makeNotes(){
    const r=A.meeting.result; if(!r) return; const transcript=r.transcript.trim(), own=(r.own||'').trim();
    if(!transcript&&!own){ say('meeting','There is no transcript to make notes from yet.'); paint(); return; }
    if(A.rec){ say('meeting','Stop the recording before making notes.'); paint(); return; }
    const seq=++A.meeting.seq, M=A.meeting.making={done:0,parts:0,basic:false,skip:null}; r.notesState='making'; if(!A.meeting.msg) say('meeting','Making the meeting notes on this Mac…'); paint();
    const run=RUNS.start('meeting_notes','Make the notes'), late=()=>seq!==A.meeting.seq||A.meeting.result!==r||r.transcript.trim()!==transcript;
    const summary=await summarize(transcript,own,M); M.parts=0; M.skip=null;
    if(late()){ RUNS.end(run,'cancelled'); return; }
    let res=null, data=null;
    try{ res=await window.fetch(OfficeKitApi.url('/api/dictate/format-notes'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({transcript,...(own?{own_notes:own}:{}),...(summary?{summary}:{})}),cache:'no-store'});
      try{ data=await res.json(); }catch(_){ data=null; } }
    catch(_){ res=null; }
    const md=data&&data.markdown, made=res&&res.ok&&typeof md==='string'&&md.trim()&&md.length<=262144;
    RUNS.end(run,made?'done':'failed',{error:made?'':'The notes could not be made.'});
    if(late()) return; A.meeting.making=null;
    if(!made){
      r.notesState='failed'; card.notesFailed('could not finish');
      const why=!res?'The notes could not be made. The local service is not answering. Try again.':!res.ok?String((data&&typeof data.detail==='string'&&data.detail)||'Error processing notes').slice(0,300):'The notes service returned an invalid Markdown result.';
      say('meeting',why,'bad'); paint();
      // 1.0.190 processMeetingNotes opened "This operation didn't finish" for every notes failure but a licence refusal.
      if(!(res&&res.status===403)&&st.view==='tool'&&st.tool&&st.tool.id==='meeting_notes'&&window.OfficeKitOpError) window.OfficeKitOpError(why);
      return; }
    // A calendar event keeps its own name; otherwise the notes are named from their summary, with the date.
    Object.assign(r, OfficeKitMeetingTitles.regenerated(r, summary&&summary.title, A.calendar&&A.calendar.title));
    r.notes=md; r.stale=false; r.notesState='ready'; if(A.meeting.tone!=='bad') say('meeting','Meeting notes are ready. Review or edit them before sharing.'); notesReady(); card.notesSaved(md); paint();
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
  // TinyASR's pack follows from the spoken language: without one there is nothing to download, and each pack has its size.
  const tinyNow=()=>{ const D=window.OfficeKitDictation; return D?D.tinyPack(D.state.lang):null; };
  const modelSize=m=>{ if(m.id==='tinyasr'){ const p=tinyNow(); return p?` · ${p.mb} MB`:''; } const said=/([\d.]+ [MG]B)/.exec((SM[m.id]||[])[2]||''); return said?` · ${said[1]}`:''; };
  // The setup steps (1.0.190 renderSetup): the model, the microphone, this Mac's audio for a call, Accessibility to type.
  function stepsHTML(view,panel){
    if(A.rec&&!A.rec.stopping) return '';
    const N=A.native, steps=AU.setupSteps(view,panel,N), miss=steps.filter(s=>s.required&&!s.done).length; if(!miss) return '';
    let n=0; const m=N.model||{}, frac=m.progress&&Number.isFinite(m.progress.fraction)?Math.round(Math.max(0,Math.min(1,m.progress.fraction))*100):null;
    const noLang=m.id==='tinyasr'&&m.state==='not_installed'&&!tinyNow();
    const how=k=>N[k]==='denied'?'Open System Settings':'Allow';
    const row=s=>{ const mark=s.done?ico('check'):s.required?String(++n):'';
      const [title,sub,act]=s.id==='model'?['Download a speech model',!m.state?(s.done?'Model ready. Speech to text works offline.':'Checking what is on this Mac…'):noLang?m.message:m.state==='not_installed'?`${m.model||'The speech model'}${modelSize(m)}. Downloaded once, then it works offline.`:m.state==='preparing'&&PG_WAIT[m.id]?`${m.message||''} ${PG_WAIT[m.id]}`.trim():m.message,s.done||!m.state||m.state==='preparing'||m.state==='unsupported'?'':noLang?'<a class="link acc" data-act="gotoset" data-s="dictation">Open Settings</a>':`<a class="link acc" data-aud="model">${m.state==='failed'?'Retry setup':'Download'}</a>`]
        :s.id==='microphone'?['Allow the microphone',N.inputMissing?'No microphone detected. Connect one, or choose an input in macOS System Settings → Sound → Input.':'macOS asks once',s.done?'':`<a class="link acc" data-audperm="microphone">${how('microphone')}</a>`]
        :s.id==='screen'?['Allow this Mac’s audio','Screen & System Audio Recording, to hear the other people on a call',s.done?'':`<a class="link acc" data-audperm="screen">${how('screen')}</a>`]
        :['App control (optional)','Only needed to type dictation into other apps',s.done?'':`<a class="link acc" data-audperm="accessibility">${how('accessibility')}</a>`];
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
  /* ── While it records: what is heard, who says what, and the person's own notes. Drawn once, then only the parts that change
     are written, so the notes keep their cursor and a warning is announced once. ── */
  const HEARING='Words appear here a few seconds after they are said.';
  const sidesOf=R=>R.owner==='voice'?[['microphone','',R.mic]]:R.source==='dual'?[['microphone','You',R.mic],['system','Others',R.mac]]:[['microphone','Microphone',R.mic]];
  const bars=list=>Array.from({length:LEVELS},(_,i)=>`<i style="--h:${(list[list.length-LEVELS+i]||0).toFixed(2)}"></i>`).join('');
  const levels=R=>`<div class="au-sides">${sidesOf(R).map(([side,name,list])=>`<div class="au-side" data-auside="${side}">${name?`<span class="au-sn">${name}</span>`:''}<span class="au-bars" aria-hidden="true">${bars(list)}</span></div>`).join('')}</div>`;
  const WARN='<div class="au-warn" data-auwarn role="status" aria-live="assertive" hidden><span><b></b><span></span></span><a class="link" data-auretry>Try again</a></div>';
  // One transcript as a conversation. Each line can be changed in place when `edit` is on.
  const convo=(text,edit)=>SP.turns(text).map(t=>`<div class="cv" data-who="${t.who}">${t.who?`<b class="cv-w">${t.who}</b>`:''}${t.items.map(x=>`<div class="cv-l"${x.time?` data-at="${x.time}"`:''}><time>${x.time}</time><p${edit?` contenteditable="plaintext-only" role="textbox" aria-label="${esc([t.who,x.time].filter(Boolean).join(', ')||'Transcript line')}" data-cvl="${x.i}"`:''}>${esc(x.text)}</p></div>`).join('')}</div>`).join('');
  const liveText=R=>!R.draft?`<p class="faint">${HEARING}</p>`:R.owner==='meeting'?convo(R.draft,false):esc(R.draft);
  const recBtn=(view,on,off)=>`<button class="recbtn${on?' on':''}" ${view==='voice'?'data-aud':'data-audmn'}="${on?'stop':'start'}" aria-label="${on?'Stop recording':view==='voice'?'Start recording':'Start the meeting recording'}" ${off?'disabled':''}>${ico(on?'stop':'mic')}</button>`;
  const liveKey=(view,panel)=>`${view}:${panel}:${A.rec.stopping?'end':'on'}`;
  function livePaint(){
    const root=$('#v-tool [data-aulive]'), R=A.rec; if(!root||!R||viewOf()!==R.owner) return;
    const tm=$('[data-audtimer]',root); if(tm) wkText(tm,AU.clockText(R.seconds));
    for(const [side,name,list] of sidesOf(R)){ const el=$(`[data-auside="${side}"]`,root); if(!el) continue; const missing=!!R.health&&R.health[side]==='missing';
      el.classList.toggle('off',missing); if(name) wkText($('.au-sn',el),missing?`${name}: no sound`:name);
      $$('.au-bars i',el).forEach((b,i)=>b.style.setProperty('--h',(list[list.length-LEVELS+i]||0).toFixed(2))); }
    const w=R.stopping?null:AU.sourceWarning(R.health,R.owner), box=$('[data-auwarn]',root);
    if(box){ const say=w?`${w.title}|${w.detail}`:''; if(box._say!==say){ box._say=say; $('b',box).textContent=w?w.title:''; $('span>span',box).textContent=w?w.detail:''; box.hidden=!w; $('[data-auretry]',box).hidden=!(w&&w.source); } }
    const err=$('[data-auerr]',root); if(err) wkText(err,A[R.owner].recErr||'');
    const t=$('[data-audlive]',root); if(t&&t._draft!==R.draft){ const end=t.scrollHeight-t.scrollTop-t.clientHeight<48; t._draft=R.draft; t.innerHTML=liveText(R); if(end) t.scrollTop=t.scrollHeight; }
  }
  const recName=()=>A.rec?(BYID[TOOL[A.rec.owner]]||{n:'another tool'}).n:'';
  const resTabs=(tabs,cur)=>tabs.length<2?'':`<div class="ttabs pg-rtabs" role="tablist" aria-label="Result">${tabs.map(([k,l])=>`<button role="tab" aria-selected="${k===cur}" data-audrt="${k}">${l}</button>`).join('')}</div>`;
  const msgLine=V=>V.msg?`<p class="pg-msg ${V.tone==='bad'?'err':V.tone||''}" role="status">${esc(V.msg)}</p>`:'';
  // Push-to-talk on the Record card (1.0.190 #dictation-live-transcript and #dictation-transcript-status): the words
  // while the key is held, then what became of the paste, from ui/wire/dictation.js. Drawn once with the card, then only
  // the text is written, so each change is announced once and nothing else on the page is redrawn.
  const pttNow=()=>{ const D=window.OfficeKitDictation; return D&&D.shown?D.shown():{live:'',text:''}; };
  const pttHTML=()=>{ const s=pttNow(); return `<div class="au-said" data-audpttlive role="log" aria-label="What is being dictated" tabindex="0"${s.live?'':' hidden'}>${esc(s.live)}</div><p class="pg-msg" data-audpttmsg role="status">${esc(s.text)}</p>`; };
  function pttPaint(){ const root=$('#v-tool'); if(!root||viewOf()!=='voice') return; const s=pttNow(), live=$('[data-audpttlive]',root);
    if(live&&live.textContent!==s.live){ live.textContent=s.live; live.hidden=!s.live; live.scrollTop=live.scrollHeight; }
    wkText($('[data-audpttmsg]',root),s.text); }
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

  // Part of the sound had no transcript: say so for as long as the result is shown.
  const lostNote=r=>r.failed>0?` · ${AU.durationText(r.failed)} not transcribed${r.canRetry?', try again in Record':''}`:'';
  // What both recorders and both file tabs answer.
  function sharedClick(e,view,t){
    const q=x=>e.target.closest(x), name=view==='voice'?'Speech to text':'Meeting Notes'; let el;
    if(q('[data-auretry]')){ retrySource(); return true; }
    if(q('[data-austop]')){ stopWork(); return true; }
    if((el=q('[data-auleft]'))){ const k=el.dataset.auleft; ask(t,name,()=>k==='finish'?finishInterrupted(view):deleteInterrupted(view)); return true; }
    return false;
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
      return `<li class="pg-hrow"><span class="au-ic" data-kind="${kind}" aria-hidden="true">${ico({FILE:'wave',RECORDING:'mic',MEETING:'user',DICTATION:'keyboard'}[kind])}</span><div class="pg-hbody"><p class="pg-htext${can?' open':''}${h.text?'':' fail'}" ${can?`tabindex="0" role="button" data-aud${h.text?'open':'steps'}="${id}" title="${h.text?'Open this transcript':'See how this attempt went'}"`:''}>${esc(h.text?AC.card.spoken(h.text):AC.failureSummary(h))}</p>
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

  /* A word corrected in a transcript is offered for the personal dictionary (1.0.190 learnFromDictationEdit): the
     suggestion store compares the text as it was (r.base, kept before the first keystroke) with the text as it was left,
     and Settings › Dictation shows what it learned under "Suggested from your edits". */
  function learnFromEdit(r){
    const D=window.OfficeKitDictation, S=D&&D.stores&&D.stores.sugg;
    if(!r||typeof r.base!=='string'||r.base===r.text) return;
    try{ if(S) S.learn(r.base,r.text,D.entries()); }catch(_){ /* a suggestion is never worth an error */ }
    r.base=r.text;
  }
  BESPOKE.dictation=(spec,v,t)=>{
    const ts=tstate(spec); ts.tab=ts.tab||'Record'; const V=A.voice, paid=canRun(t), given=handedFile(t.id); if(given){ ts.tab='Transcribe a file'; V.result=null; V.msg=''; }
    const draw=()=>{
      pgPage(spec,draw); const panel=PANEL.voice[ts.tab]||'record';
      const r=V.result, mine=!!A.rec&&A.rec.owner==='voice', other=!!A.rec&&!mine, steps=r||mine||!paid?'':stepsHTML('voice',panel);
      if(mine&&$(`[data-aulive="${liveKey('voice',panel)}"]`,v)){ livePaint(); return; }
      let body='';
      if(r){
        const tabs=[['transcript','Transcript'],...(r.translation?[['translation','English translation']]:[])], rt=tabs.some(x=>x[0]===r.tab)?r.tab:'transcript', text=rt==='translation'?r.translation:r.text;
        body=`<div class="rcard rise">${resTabs(tabs,rt)}<div class="rbody">${SP.isConversation(text)?`<div class="au-talk" data-autalk>${convo(text,true)}</div>`:`<textarea class="ta pg-ta au-ta" data-audedit maxlength="262144" aria-label="${rt==='transcript'?'Transcript text':'Editable English translation'}" placeholder="The transcript appears here.">${esc(text)}</textarea>`}
          <p class="pg-meta" data-audmeta>${r.seconds>0?`${AU.durationText(r.seconds)} · `:''}<span data-audwords>${words(text)} ${words(text)===1?'word':'words'}</span> · ${r.historyId?'Saved to History':'Not in History'}${lostNote(r)} · <a class="link" data-aud="again">${r.from==='file'?'Transcribe another file':'Start a new recording'}</a> · <a class="link red" data-aud="del">Delete</a></p>${msgLine(V)}</div></div>`;
      } else if(panel==='record'){
        const off=other||!!A.work;
        body=mine?`<div class="card rec pg-rec" data-aulive="${liveKey('voice',panel)}">${A.rec.stopping?`${workCard({key:spec.id,title:'Writing down the last words…',step:'On this Mac'})}`:`${recBtn('voice',true)}<b class="pg-mict">Stop recording</b><div class="timer" data-audtimer role="timer" aria-label="Recording time">${AU.clockText(A.rec.seconds)}</div>${levels(A.rec)}`}${WARN}<p class="pg-err" data-auerr role="status" aria-live="assertive"></p><div class="au-said" data-audlive role="log" aria-label="What is being said" tabindex="0">${liveText(A.rec)}</div></div>`
          :(steps||`<div class="card rec pg-rec">${recBtn('voice',false,off)}<b class="pg-mict">${other?`Recording in ${esc(recName())}`:'Start recording'}</b><p class="faint pg-mich">${other?'Stop that recording first.':A.native&&A.native.hotkey&&A.native.hotkey.on?`Or hold ${esc(A.native.hotkey.label)} in any app to dictate where you type`:'To dictate into any app, turn on <a class="link" data-act="gotoset" data-s="dictation">Hold a key to dictate</a> in Settings.'}</p>${pttHTML()}
          ${V.recErr?`<p class="pg-err" role="alert">${esc(V.recErr)}</p>`:''}</div>`)+interruptedHTML('voice')+(V.msg?msgLine(V):'');
      } else if(panel==='file'){
        body=steps||(A.work&&A.work.kind==='file'&&A.work.view===VIEW[spec.custom]?workHTML():'')||`<div class="drop"><span class="di">${ico('wave')}</span><div>${givenLine(V,'data-aud')||`<b>Transcribe a recording on this Mac</b><span>WAV, MP3 or M4A · up to 64 MB and five minutes · <a class="link" data-aud="file" ${V.fileBusy||A.rec?'aria-disabled="true"':''}>Choose file…</a></span>`}${V.fileMsg?`<span class="pg-fmsg ${V.fileTone}" role="status">${esc(V.fileMsg)}</span>`:''}</div></div>
          <p class="faint pg-hint">A recorded meeting? <a class="link" data-audgo="meeting">Make meeting notes from it in Meeting Notes</a></p>`;
      } else { const h=ts.detail&&histList().find(x=>x.id===ts.detail&&x.steps); if(!h) ts.detail=null; body=h?stepsView(h):historyHTML(); }
      const keep=pgKeep(v);
      v.innerHTML=`<div class="tool">${tabsHTML(spec,ts)}${steps&&!mine?'':readyHTML('voice',panel)}${lockLine(t)}${body}</div>`;
      hydrate(v); keep();
      if(mine) livePaint();
      if(r&&!mine){ const text=r.tab==='translation'?r.translation:r.text;
        ownBar(`${ico('check')}Transcribed on this Mac`,[{l:V.copied?'Copied ✓':'Copy',dis:!text.trim(),fn:paidOr(t,'Speech to text',()=>copyText('voice',r.tab==='translation'?r.translation:r.text))},
          {l:'Download .txt',p:1,ic:'download',dis:!text.trim(),fn:paidOr(t,'Speech to text',()=>r.tab==='translation'?saveText('voice',r.translation,`officekit-translation-${day()}.txt`,'text/plain;charset=utf-8','English translation downloaded as a text file.','English translation saved.')
            :saveText('voice',r.text,`transcript-${day()}.txt`,'text/plain;charset=utf-8','Transcript downloaded as a text file.','Transcript saved.'))}],'ok'); }
      else if(panel==='record') ownBar(steps?'Finish the steps on this page to record':other?`Recording in ${esc(recName())}`:'',[]);
      else ownBar('',[]);
    };
    const histById=id=>histList().find(x=>x.id===id);
    v.onclick=e=>{
      const q=s=>e.target.closest(s); let el;
      if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; ts.detail=null; if(V.result){ V.result=null; V.msg=''; } draw(); readNative('voice',t); return; }
      if((el=q('[data-audrt]'))){ V.result.tab=el.dataset.audrt; V.msg=''; draw(); return; }
      if((el=q('[data-aud="model"],[data-audperm]'))){ ask(t,'Speech to text',()=>setupAct(el,'voice',t)); return; }
      if(sharedClick(e,'voice',t)) return;
      if((el=q('[data-audgo]'))){ const s=SPECS.meeting_notes; if(s) tstate(s).tab='Import a recording'; openToolNav('meeting_notes'); return; }
      if((el=q('[data-audopen]'))){ const h=histById(el.dataset.audopen); if(!h||!h.text) return;
        if(resumeNotes(h)) return;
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
        else if(k==='given'){ if(el.getAttribute('aria-disabled')!=='true') paidOr(t,'Speech to text',()=>transcribeFile('voice',V.given))(); }
        else if(k==='back'){ ts.detail=null; draw(); }
        else if(k==='rawaudio') ask(t,'Speech to text',()=>{ native()&&native()('raw_audio_show').catch(()=>{ A.hist.fb.detail='The raw audio folder could not be opened.'; draw(); }); });
        else if(k==='again'){ const from=V.result&&V.result.from; V.result=null; V.msg=''; ts.tab=from==='file'?'Transcribe a file':'Record'; draw(); }
        else if(k==='del') remove('voice');
        else if(k==='clearall') ask(t,'Speech to text',()=>pgConfirm('Clear all transcripts?','Every transcript in History is removed from this Mac. Saved meeting notes are kept.','Clear all',()=>{
          try{ HS.clear(); syncPanel(); A.hist.msg='Transcript history cleared from this Mac.'; A.hist.tone='ok'; }catch(x){ A.hist.msg=x.message; A.hist.tone='bad'; } draw(); }));
        return; }
    };
    // Typing in the result keeps the editor: only the word count changes. A changed transcript drops its translation (1.0.190).
    v.oninput=e=>{ const r=V.result; if(!r) return;
      if(e.target.matches('[data-cvl]')){ if(r.base===undefined) r.base=r.text; r.text=SP.setTurn(r.text,+e.target.dataset.cvl,e.target.textContent); wkText($('[data-audwords]',v),`${words(r.text)} words`); return; }
      if(!e.target.matches('[data-audedit]')) return;
      if(r.tab==='translation') r.translation=e.target.value;
      else { if(r.base===undefined) r.base=r.text; r.text=e.target.value; if(r.translation){ r.translation=''; say('voice','Source transcript changed. Translate it again to refresh the English result.'); const m=$('.pg-msg',v); if(m) m.textContent=V.msg; else $('.rbody',v).insertAdjacentHTML('beforeend',msgLine(V)); } }
      const n=words(e.target.value), w=$('[data-audwords]',v); if(w) w.textContent=`${n} ${n===1?'word':'words'}`; };
    // Leaving the edited transcript (not its English translation) is when its corrections are learned.
    v.onchange=e=>{ if(st.spec===spec&&e.target.matches('[data-audedit]')&&V.result&&V.result.tab!=='translation') learnFromEdit(V.result); };
    v.onfocusout=e=>{ if(st.spec===spec&&e.target.matches('[data-cvl]')) learnFromEdit(V.result); };
    v.onkeydown=e=>{ if(e.key==='Enter'&&e.target.matches('[data-cvl]')){ e.preventDefault(); return; }
      const el=e.target.closest('[data-audopen],[data-audsteps]'); if(el&&e.key==='Enter'&&el.tagName==='P'){ e.preventDefault(); el.click(); } };
    draw();
    if(given) paidOr(t,'Speech to text',()=>transcribeFile('voice',given))();
    if(paid&&!A.reading) readNative('voice',t);
  };

  /* ══ Meeting Notes ══ */
  const SOURCES=[['dual','Microphone + this Mac’s audio','For calls in Zoom, Meet, Teams…','<g class="a"><rect x="10" y="10" width="64" height="26" rx="9"/><path d="M22 34v10l11-10z"/></g><g class="b"><rect x="56" y="34" width="54" height="24" rx="9"/><path d="M98 56v10L87 56z"/></g><path class="w" d="M24 23h36"/><path class="x" d="M70 46h26"/>'],
    ['microphone','Microphone only','For a meeting in the room','<g class="a"><rect x="48" y="8" width="24" height="38" rx="12"/></g><path class="l" d="M38 34a22 22 0 0 0 44 0M60 56v10M48 67h24"/><path class="l" d="M22 26v14M10 30v6M98 26v14M110 30v6"/>']];
  const NOTE_NAME={'Action Items':'Action items','Your Notes':'Your notes','Meeting Notes':'Meeting notes'};
  /* The notes as people read them; every line is changed where it stands, and kept as the same Markdown underneath. */
  function notesHTML(r){
    const N=SP.notes(r.notes), known=new Set(SP.turns(r.transcript).flatMap(t=>t.items.map(x=>x.time)));
    const line=(x,own)=>{ const text=`<p contenteditable="plaintext-only" role="textbox" data-nt="${x.i}"${own?' data-own="1"':''} data-kind="${x.kind}" aria-label="${x.kind==='task'?'Action item':'Note'}">${esc(x.text)}</p>`;
      return `<div class="nt-l${x.done?' done':''}" data-kind="${x.kind}">${x.kind==='task'?`<input type="checkbox" class="pg-cb" data-ntick="${x.i}" ${x.done?'checked':''} aria-label="Done: ${esc(x.text)}">`:x.kind==='item'?'<i class="nt-m" aria-hidden="true"></i>':''}${x.who?`<span class="nt-w">${x.who}</span>`:''}${text}${x.time?known.has(x.time)?`<a class="link nt-at" data-ntat="${x.time}" title="See it in the transcript">${x.time}</a>`:`<span class="nt-at">${x.time}</span>`:''}</div>`; };
    return `<div class="nt-doc">${N.sections.map(x=>{ const none=x.lines.length===1&&x.lines[0].empty, kind=x.title==='Action Items'?'task':x.own?'text':'item', last=x.lines.at(-1);
      return `<section class="nt" data-s="${esc(x.title)}">${x.title?`<h3>${esc(NOTE_NAME[x.title]||x.title)}</h3>`:''}${none?'':x.lines.map(l=>line(l,x.own)).join('')}${x.i<0?'':`<p class="nt-add">${none?'<span>None found.</span> ':''}<a class="link" data-ntadd="${last?last.i:x.i}" data-kind="${kind}" ${none?`data-none="${last.i}"`:''}>${kind==='task'?'Add an action item':kind==='text'?'Add a line':x.title==='Decisions'?'Add a decision':'Add a point'}</a></p>`}</section>`; }).join('')}</div>${N.source.length?`<p class="pg-meta">${N.source.map(esc).join(' ')}</p>`:''}`;
  }
  // The numbers and corrections of a coached session: Speech Coach and a meeting's Coaching tab show the same.
  const fixesHTML=list=>`<ul class="co-fix">${list.map(c=>`<li><span class="co-said"><span class="sr">You said </span>${esc(c.said)}</span><span class="co-to" aria-hidden="true">${ico('chev')}</span><span class="co-better"><b><span class="sr">Better: </span>${esc(c.better)}</b>${c.why||c.times>1?`<span>${esc([c.why,c.times>1?`said ${SP.times(c.times)}`:''].filter(Boolean).join(' · '))}</span>`:''}</span></li>`).join('')}</ul>`;
  function numsHTML(s,settings,vs){
    const pace=SP.paceOf(s), rate=SP.rateOf(s), {min,max}=SP.range(settings), lo=Math.min(min-50,pace===null?min:pace-15), hi=Math.max(max+50,pace===null?max:pace+15), x=n=>((n-lo)/(hi-lo)*100).toFixed(1)+'%';
    const where=pace===null?'':pace<min?`${min-pace} below your range`:pace>max?`${pace-max} above your range`:'In your range', n=Number(s.fillerWords)||0, on=rate===null?0:Math.min(100,Math.round(rate));
    const moved=vs&&Math.abs(vs.change)>=0.1?`${Math.abs(vs.change).toFixed(1)} ${vs.change<0?'fewer':'more'} than ${vs.count===1?'the time before':`the ${vs.count} before`}`:vs?'About the same as before':'';
    return `<div class="co-nums"><div><h3>Pace</h3><p class="co-n"><b>${pace===null?'—':pace}</b> words a minute</p>${pace===null?'<p class="co-s">Not enough speech to measure</p>':`<div class="co-scale" role="img" aria-label="${pace} words a minute. Your range is ${min} to ${max}."><i class="co-band" style="left:${x(min)};right:calc(100% - ${x(max)})"></i><i class="co-mark" style="left:${x(pace)}"></i><span style="left:${x(min)}">${min}</span><span style="left:${x(max)}">${max}</span></div><p class="co-s" data-ok="${pace>=min&&pace<=max?1:0}">${where}</p>`}</div>
      <div><h3>Filler words</h3><p class="co-n"><b>${rate===null?n:rate.toFixed(1)}</b> ${rate===null?'in all':'in every 100 words'}</p>${rate===null?'':`<div class="co-dots" role="img" aria-label="${n} filler words in ${s.recognizedWords} words">${Array.from({length:100},(_,i)=>`<i${i<on?' class="on"':''}></i>`).join('')}</div>`}<p class="co-s">${moved||(n?`${n} in ${Number(s.recognizedWords).toLocaleString()} words`:'None')}</p></div></div>`;
  }
  /* What the person wrote during a meeting is kept for a week (1.0.190 readDrafts). Reading the list deletes the drafts
     that are older, so it is read as Meeting Notes opens, as 1.0.190 did: an old draft does not wait on this Mac for the
     next recording. */
  function tidyDrafts(){
    try{ AU.readDrafts(); }catch(_){ /* the drafts stay; the page opens */ }
  }
  BESPOKE['meeting-notes']=(spec,v,t)=>{
    tidyDrafts();
    const ts=tstate(spec); ts.tab=ts.tab||'Record'; const V=A.meeting, paid=canRun(t);
    const given=handedFile(t.id); if(given&&!(V.result&&V.result.notesState==='making')){ ts.tab='Import a recording'; V.result=null; V.msg=''; }
    const draw=()=>{
      pgPage(spec,draw); const panel=PANEL.meeting[ts.tab]||'record';
      const r=V.result, mine=!!A.rec&&A.rec.owner==='meeting', other=!!A.rec&&!mine, making=r&&r.notesState==='making';
      if(mine&&$(`[data-aulive="${liveKey('meeting',panel)}"]`,v)){ livePaint(); return; }
      const steps=r||mine||!paid?'':stepsHTML('meeting',panel);
      let body='';
      if(making){
        const M=V.making||{};
        body=`<div class="au-work">${workCard(makingOpts())}${M.skip&&M.parts?'<a class="link" data-audmn="basic">Use simple notes now</a>':''}</div>${r.transcript?`<div class="rcard"><div class="rbody au-res"><h2 class="nt-h">${esc(r.title||meetingTitle(r))}</h2>${msgLine(V)}<div class="au-talk">${SP.isConversation(r.transcript)?convo(r.transcript,false):`<p>${esc(r.transcript)}</p>`}</div></div></div>`:''}`;
      } else if(r){
        const coaching=coachingOf(r), tabs=[['notes','Notes'],...(r.hasTranscript?[['transcript','Transcript']]:[]),...(coaching?[['coaching','Coaching']]:[])];
        const rt=tabs.some(x=>x[0]===r.tab)?r.tab:'notes', d=new Date(r.when);
        let pane='';
        if(rt==='notes') pane=r.notesState==='ready'?`${r.stale?'<p class="au-stale">The transcript changed after these notes were made. <a class="link acc" data-audmn="remake">Make the notes again</a></p>':''}<div data-notes>${notesHTML(r)}</div>`
          :'<p class="pg-empty">The notes are not ready. <a class="link acc" data-audmn="remake">Make the notes again</a></p>';
        else if(rt==='transcript') pane=SP.isConversation(r.transcript)?`<div class="au-talk" data-autalk>${convo(r.transcript,true)}</div>`:`<textarea class="ta pg-ta au-ta" data-audtr maxlength="262144" aria-label="Transcript text">${esc(r.transcript)}</textarea>`;
        else { const fixes=SP.corrections(coaching);
          pane=`${numsHTML(coaching,null,null)}${fixes.length?`<h3 class="co-sub">Say it better</h3>${fixesHTML(fixes)}`:'<p class="muted">Nothing to correct in this meeting.</p>'}
            <p class="faint pg-fine">Private to you. Not part of the notes, Copy notes or the notes’ download. <a class="link" data-audmn="allcoaching">See all coaching</a></p>`; }
        r.shown=rt;
        body=`<div class="rcard rise">${resTabs(tabs,rt)}<div class="rbody au-res"><h2 class="nt-h">${esc(r.title||meetingTitle(r))}</h2>
          <p class="pg-meta">${Number.isNaN(d.getTime())?'':`${esc(d.toLocaleDateString(undefined,{weekday:'long',day:'numeric',month:'long'}))} · `}${r.seconds>0?`${AU.durationText(r.seconds)} · `:''}${rt==='transcript'?`<span data-audwords>${words(r.transcript)} words</span> · `:''}<span data-ausaved>${r.snapshotId?'Saved to Saved meetings':'Not saved yet'}</span>${lostNote(r)} · <a class="link" data-audmn="again">Record another</a> · <a class="link red" data-audmn="del">Delete</a></p>
          ${msgLine(V)}${pane}</div></div>`;
      } else if(panel==='record'){
        const ev=A.calendar, at=ev&&Number.isFinite(ev.start)?new Date(ev.start*1000).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):'';
        const hint=other?'Stop that recording first.':ev?`<b>${esc(ev.title)}</b>${at?` at ${esc(at)}`:''}. The notes get its name.`:'Notes are made when you stop.';
        if(mine){ const R=A.rec;
          body=`<div class="au-meet" data-aulive="${liveKey('meeting',panel)}">${R.stopping?workCard({key:spec.id,title:'Writing down the last words…',step:'On this Mac'}):`<div class="card au-rec">${recBtn('meeting',true)}<div class="au-rt"><div class="timer" data-audtimer role="timer" aria-label="Recording time">${AU.clockText(R.seconds)}</div><span>${ev?esc(ev.title):'Notes are made when you stop.'}</span></div>${levels(R)}</div>`}
            ${WARN}<p class="pg-err" data-auerr role="status" aria-live="assertive"></p>
            <div class="au-two"><section class="card"><h2 id="au-tlk">Conversation</h2><div class="au-talk" data-audlive role="log" aria-labelledby="au-tlk" tabindex="0">${liveText(R)}</div></section>
            <section class="card"><h2 id="au-own">Your notes</h2><textarea class="au-own" data-audown maxlength="20000" aria-labelledby="au-own" placeholder="Write what matters to you. It is kept with the notes.">${esc(R.own)}</textarea></section></div></div>`; }
        else body=(steps||`<div class="card au-rec">${recBtn('meeting',false,other||!!A.work)}<div class="au-rt"><b>${other?`Recording in ${esc(recName())}`:'Start recording'}</b><span>${hint}</span>${V.recErr?`<span class="err" role="alert">${esc(V.recErr)}</span>`:''}</div></div>`)+interruptedHTML('meeting')+(V.msg?msgLine(V):'')
          +`<h2 class="au-q" id="pg-src">What to record</h2><div class="au-src" role="radiogroup" aria-labelledby="pg-src">${SOURCES.map(o=>`<div class="card" role="radio" tabindex="${V.source===o[0]?0:-1}" aria-checked="${V.source===o[0]}" data-audsrc="${o[0]}"><svg viewBox="0 0 120 76" aria-hidden="true">${o[3]}</svg><span class="rd"></span><span class="t"><b>${o[1]}</b><span>${o[2]}</span></span></div>`).join('')}</div>`;
      } else if(panel==='import'){
        body=steps||(A.work&&A.work.kind==='file'&&A.work.view==='meeting'?workHTML():'')||`<div class="drop"><span class="di">${ico('wave')}</span><div>${givenLine(V,'data-audmn')||`<b>Make notes from a recording</b><span>WAV, MP3 or M4A · up to 64 MB and five minutes · <a class="link" data-audmn="file" ${V.fileBusy||A.rec||A.work?'aria-disabled="true"':''}>Choose file…</a></span>`}${V.fileMsg?`<span class="pg-fmsg ${V.fileTone}" role="status">${esc(V.fileMsg)}</span>`:''}</div></div>`;
      } else { const list=savedMeetings();
        body=`<div class="card">${list.length?`<ul class="pg-mlist au-rows" aria-label="Saved meetings">${list.map(m=>{ const d=new Date(m.createdAt||m.savedAt||''), md=m.result&&m.result.markdown||'', todo=AC.card.actionItemsFrom(md);
          return `<li><div class="au-row" role="button" tabindex="0" data-audmopen="${esc(m.id)}" aria-label="Open ${esc(m.title)}"><span class="au-ic" aria-hidden="true">${ico('user')}</span><span class="pg-mt"><b>${esc(m.title)}</b><span>${esc(AC.card.summaryFrom(md))}</span></span>${todo?`<span class="au-c">${todo} to do</span>`:''}<span class="au-c">${Number.isNaN(d.getTime())?'':esc(d.toLocaleString(undefined,{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'}))}</span></div></li>`; }).join('')}</ul>`:'<p class="muted pg-empty">No saved meetings yet. Notes are saved here as soon as a recording stops.</p>'}</div>`; }
      const ready=mine||(!steps&&!r&&panel!=='saved')?readyHTML('meeting',panel):'';
      const keep=pgKeep(v);
      v.innerHTML=`<div class="tool au-page">${making?'':tabsHTML(spec,ts)}${ready}${lockLine(t)}${body}</div>`;
      hydrate(v); keep();
      if(mine) livePaint();
      if(r&&!making){ const rt=r.shown, text=activeMeetingText(r);
        ownBar(r.snapshotId?`${ico('check')}Notes saved`:'',[{l:V.copied?'Copied ✓':rt==='notes'?'Copy notes':'Copy',dis:!text.trim(),fn:paidOr(t,'Meeting Notes',()=>copyText('meeting',activeMeetingText(r)))},
          {l:rt==='notes'?'Download .md':'Download .txt',p:1,ic:'download',dis:!text.trim(),fn:paidOr(t,'Meeting Notes',()=>downloadMeeting(r))}],r.snapshotId?'ok':''); }
      else ownBar('',[]);
    };
    // The notes redraw in place after a line is added, removed or ticked; the cursor goes to line `at`.
    const redoNotes=(r,at)=>{ const box=$('[data-notes]',v); if(!box) return; box.innerHTML=notesHTML(r); if(at!==undefined){ const p=$(`[data-nt="${at}"]`,box); if(p){ p.focus(); const g=getSelection(); g.selectAllChildren(p); g.collapseToEnd(); } } };
    // Edits are saved shortly after typing stops (1.0.190: saving on blur dropped clicks on Copy in WebKit).
    const saveSoon=r=>{ clearTimeout(V.saveT); V.saveT=setTimeout(()=>{ if(r.notes.trim()&&V.result===r){ notesReady(); if(r.snapshotId) wkText($('[data-ausaved]',v),'Saved to Saved meetings'); } },700); };
    const talkChanged=r=>{ wkText($('[data-audwords]',v),`${words(r.transcript)} words`); A.meeting.seq++; if(r.stale||r.notesState!=='ready') return; r.stale=true;
      say('meeting','The transcript changed. Make the notes again from the Notes tab.'); const m=$('.pg-msg',v); if(m) m.textContent=V.msg; else $('.pg-meta',v).insertAdjacentHTML('afterend',msgLine(V)); };
    v.onclick=e=>{
      const q=s=>e.target.closest(s); let el;
      if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; if(V.result&&V.result.notesState!=='making'){ V.result=null; V.msg=''; } draw(); readNative('meeting',t); return; }
      if((el=q('[data-audrt]'))){ V.result.tab=el.dataset.audrt; V.msg=''; draw(); return; }
      if((el=q('[data-audsrc]'))){ V.source=el.dataset.audsrc; if(A.native) A.native.source=V.source; draw(); A.reading=false; readNative('meeting',t); return; }
      if((el=q('[data-aud="model"],[data-audperm]'))){ ask(t,'Meeting Notes',()=>setupAct(el,'meeting',t)); return; }
      if(sharedClick(e,'meeting',t)) return;
      if((el=q('[data-ntat]'))){ V.result.tab='transcript'; V.msg=''; draw(); const at=$(`.cv-l[data-at="${el.dataset.ntat}"]`,v); if(at){ at.scrollIntoView({block:'center'}); at.classList.add('here'); } return; }
      if((el=q('[data-ntadd]'))){ const r=V.result, i=+el.dataset.ntadd, none=el.dataset.none!==undefined; r.notes=SP.addLine(r.notes,i,el.dataset.kind); if(none) r.notes=SP.dropLine(r.notes,i); redoNotes(r); const p=$(`[data-nt="${none?i:i+1}"]`,v); if(p) p.focus(); else redoNew(r,none?i:i+1,el.dataset.kind); return; }
      if((el=q('[data-audmopen]'))){ const m=savedMeetings().find(x=>x.id===el.dataset.audmopen); if(!m) return;
        showMeeting({notes:typeof (m.result&&m.result.markdown)==='string'?m.result.markdown:'',snapshotId:m.id,from:'saved',title:m.title,titleSource:m.inputs&&typeof m.inputs.titleSource==='string'?m.inputs.titleSource:'',when:m.createdAt||m.savedAt,coachSessionId:m.inputs&&typeof m.inputs.coachSessionId==='string'?m.inputs.coachSessionId:null});
        V.msg=''; draw(); return; }
      if((el=q('[data-audmn]'))){ const k=el.dataset.audmn;
        if(k==='start') paidOr(t,'Meeting Notes',()=>toggle('meeting'))();
        else if(k==='stop'){ if(e.detail<2) toggle('meeting'); } // the second half of a double-click on Start lands here
        else if(k==='file'){ if(el.getAttribute('aria-disabled')!=='true') paidOr(t,'Meeting Notes',()=>transcribeFile('meeting'))(); }
        else if(k==='given'){ if(el.getAttribute('aria-disabled')!=='true') paidOr(t,'Meeting Notes',()=>transcribeFile('meeting',V.given))(); }
        else if(k==='basic'){ if(V.making&&V.making.skip) V.making.skip(); }
        else if(k==='remake'){ V.msg=''; V.tone=''; if(V.result&&V.result.notes) V.result.own=SP.ownNotes(V.result.notes)||V.result.own; paidOr(t,'Meeting Notes',makeNotes)(); }
        else if(k==='again'){ V.result=null; V.msg=''; ts.tab='Record'; draw(); }
        else if(k==='del') remove('meeting');
        else if(k==='allcoaching'){ const s=SPECS.speech_coach; if(s) tstate(s).tab='Sessions'; openToolNav('speech_coach'); }
        return; }
    };
    v.onchange=e=>{ const r=V.result; if(!r||!e.target.matches('[data-ntick]')) return; r.notes=SP.tick(r.notes,+e.target.dataset.ntick,e.target.checked); e.target.closest('.nt-l').classList.toggle('done',e.target.checked); saveSoon(r); };
    v.oninput=e=>{ const el=e.target;
      if(el.matches('[data-audown]')){ const R=A.rec; if(R&&R.at){ R.own=el.value; AU.writeDraft(R.at,R.own,R.id?{recording:R.id}:{}); } return; }
      const r=V.result; if(!r) return;
      if(el.matches('[data-nt]')){ r.notes=SP.setLine(r.notes,+el.dataset.nt,el.textContent,!!el.dataset.own); saveSoon(r); }
      else if(el.matches('[data-audtr]')){ r.transcript=el.value; talkChanged(r); }
      else if(el.matches('[data-cvl]')){ r.transcript=SP.setTurn(r.transcript,+el.dataset.cvl,el.textContent); talkChanged(r); } };
    v.onkeydown=e=>{ const el=e.target;
      const s=el.closest('[data-audsrc]'); if(s&&(e.key===' '||e.key==='Enter')){ e.preventDefault(); s.click(); return; }
      if(s&&/^Arrow/.test(e.key)){ e.preventDefault(); const o=$$('[data-audsrc]',v).find(x=>x!==s); if(o){ o.click(); $(`[data-audsrc="${o.dataset.audsrc}"]`,v).focus(); } return; }
      if(e.key==='Enter'&&el.matches('[data-audmopen]')||e.key===' '&&el.matches('[data-audmopen]')){ e.preventDefault(); el.click(); return; }
      if(e.key==='Enter'&&el.matches('[data-cvl]')){ e.preventDefault(); return; }
      const r=V.result; if(!r||!el.matches('[data-nt]')) return; const i=+el.dataset.nt, kind=el.dataset.kind;
      if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); if(!el.textContent.trim()) return; r.notes=SP.addLine(r.notes,i,kind); redoNew(r,i+1,kind); }
      else if(e.key==='Backspace'&&!el.textContent){ e.preventDefault(); const all=$$('[data-nt]',v), before=all[all.indexOf(el)-1]; r.notes=SP.dropLine(r.notes,i); redoNotes(r,before?+before.dataset.nt:undefined); saveSoon(r); } };
    // A new line is empty, and an empty line of plain text is not a line of the notes yet: it is drawn after the one before it.
    function redoNew(r,i,kind){ redoNotes(r,i); if($(`[data-nt="${i}"]`,v)) return;
      const own=kind==='text', html=`<div class="nt-l" data-kind="${kind}"><p contenteditable="plaintext-only" role="textbox" data-nt="${i}"${own?' data-own="1"':''} data-kind="${kind}" aria-label="Note"></p></div>`, prev=$(`[data-nt="${i-1}"]`,v), at=prev&&prev.closest('.nt-l')||$('.nt[data-s="Your Notes"] h3',v);
      if(at){ at.insertAdjacentHTML('afterend',html); $(`[data-nt="${i}"]`,v).focus(); } }
    draw();
    if(given) paidOr(t,'Meeting Notes',()=>transcribeFile('meeting',given))();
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

  /* ══ Speech Coach: the last session first. How did it go, the one thing to work on, then the way there over time. ══ */
  const TIPS={'filler_words':'Pause where you would say “um”','grammar.subject_verb':'Match the verb to its subject','grammar.tense':'Stay in one tense','grammar.articles':'Check “a”, “an” and “the”','grammar.prepositions':'Check small words such as “in”, “on” and “at”','grammar.sentence_clarity':'Finish one sentence before the next',
    'vocabulary.vague_word':'Swap a vague word for an exact one','vocabulary.repetition':'Say it once, or in new words','vocabulary.precision':'Choose the more exact word','vocabulary.word_choice':'Check this choice of word'};
  const KIND={meeting:'Meeting',casual:'Conversation',practice:'Practice',presentation:'Presentation',interview:'Interview',dictation:'Dictation'}, MANY={meeting:'meetings',casual:'conversations',practice:'practice sessions',presentation:'presentations',interview:'interviews',dictation:'dictations'};
  const kindName=s=>KIND[SP.kindOf(s)]||KIND.casual;
  const at=(iso,long)=>{ const d=new Date(iso||''); return Number.isNaN(d.getTime())?'':d.toLocaleString(undefined,{day:'numeric',month:long?'long':'short',hour:'numeric',minute:'2-digit'}); };
  const onDay=iso=>{ const d=new Date(iso||''); return Number.isNaN(d.getTime())?'':d.toLocaleDateString(undefined,{day:'numeric',month:'short'}); };
  // Habits the coach heard more than once across sessions like the one shown. Hidden ones stay listed, so they can come back.
  function habits(like){
    const out=[], hidden=(x,id)=>(x.dismissedPatterns||[]).includes(id), add=(id,part,count)=>{ if(part.length) out.push({id,n:part.filter(x=>!hidden(x,id)).reduce((a,x)=>a+count(x),0),dismissed:part.every(x=>hidden(x,id)),useful:part.some(x=>(x.usefulPatterns||[]).includes(id)),rule:A.coach.rules.find(r=>r&&r.id===id)}); };
    if(like.reduce((a,x)=>a+(Number(x.fillerWords)||0),0)>=3) add('filler_words',like.filter(x=>Number(x.fillerWords)>0),x=>Number(x.fillerWords)||0);
    for(const id of Object.keys(TIPS)) if(id!=='filler_words') add(id,like.filter(x=>(x.languagePatterns||[]).includes(id)),x=>x.languagePatterns.filter(y=>y===id).length);
    return out;
  }
  function trendHTML(all,shown,what,settings){
    const pts=SP.trend(all,shown,what), other=what==='pace'?'fillers':'pace', many=MANY[SP.kindOf(shown)]||'sessions', byId=new Map(all.map(x=>[x.id,x]));
    const seg=`<div class="seg" role="group" aria-label="What to show">${[['fillers','Filler words'],['pace','Pace']].map(([k,l])=>`<button data-cowhat="${k}" aria-pressed="${k===what}">${l}</button>`).join('')}</div>`;
    const head=`<div class="co-ch"><h2>${what==='pace'?'Words a minute':'Filler words in every 100'}</h2>${seg}</div>`;
    if(pts.length<2) return `<section class="card">${head}<p class="muted co-wait">${pts.length?`One session so far. The picture starts with your next ${KIND[SP.kindOf(shown)].toLowerCase()}.`:'No session like this one had enough speech to measure.'}</p></section>`;
    const {min,max}=SP.range(settings), vals=pts.map(p=>p.value), lo=what==='pace'?Math.min(min,...vals)-15:0, hi=what==='pace'?Math.max(max,...vals)+15:Math.max(4,...vals)*1.18, n=pts.length;
    const X=i=>(i+.5)/n*100, Y=x=>(hi-x)/(hi-lo)*100, f=x=>what==='pace'?String(Math.round(x)):x.toFixed(1), at0=pts.findIndex(p=>p.id===shown.id);
    const tip=p=>{ const x=byId.get(p.id), o=other==='pace'?SP.paceOf(x):SP.rateOf(x); return [at(p.at),`${what==='pace'?'Pace':'Filler words'}\t${what==='pace'?`${f(p.value)} words a minute`:`${f(p.value)} in 100`}`,...(o===null?[]:[`${other==='pace'?'Pace':'Filler words'}\t${other==='pace'?`${o} words a minute`:`${o.toFixed(1)} in 100`}`])].join('\n'); };
    return `<section class="card">${head}<div class="nl-line nl-keys co-line" tabindex="0" role="group" aria-label="${what==='pace'?'Words a minute':'Filler words in every 100 words'} in your last ${n} ${many}, from ${f(vals[0])} to ${f(vals[n-1])}. Use the arrow keys to read each one, and Return to open it.">
      ${what==='pace'?`<i class="co-zone" style="top:${Y(max).toFixed(1)}%;bottom:${(100-Y(min)).toFixed(1)}%"><span>Your range</span></i>`:''}<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="z" d="M${X(0)} 100${pts.map((p,i)=>`L${X(i).toFixed(2)} ${Y(p.value).toFixed(2)}`).join('')}L${X(n-1)} 100Z" ${what==='pace'?'style="display:none"':''}/><path class="la" d="${pts.map((p,i)=>`${i?'L':'M'}${X(i).toFixed(2)} ${Y(p.value).toFixed(2)}`).join('')}"/></svg>
      ${pts.map((p,i)=>`<b class="pt${i===at0?' now':''}" style="left:${X(i).toFixed(2)}%;top:${Y(p.value).toFixed(2)}%">${i===at0||(at0<0&&i===n-1)?`<em>${f(p.value)}</em>`:''}</b>`).join('')}<div class="hit">${pts.map(p=>`<i data-tip="${esc(tip(p))}" data-coshow="${esc(p.id)}"></i>`).join('')}</div></div>
      <div class="nl-axis"><span>${esc(onDay(pts[0].at))}</span><span>Your last ${n} ${many}</span><span>${esc(onDay(pts[n-1].at))}</span></div></section>`;
  }
  BESPOKE['speech-coach']=(spec,v,t)=>{
    const ts=tstate(spec); ts.tab=ts.tab||'Overview'; const C=A.coach, paid=canRun(t);
    const button=()=>`<button class="btn ${C.practice?'danger':'primary'}" data-mainact data-copractice ${C.busy||(A.native&&!A.native.desktop)?'disabled':''}>${ico(C.practice?'stop':'mic')}${C.practice?'Stop practice session':'Start a practice session'}</button>`;
    const said=()=>C.practice?'<p class="co-d" role="status">Speak as you normally would. The coach window shows your cues, and nothing is saved as a transcript.</p>':C.msg?`<p class="pg-msg ${C.tone||''}" role="status">${esc(C.msg)}</p>`:'';
    // What stops the coach from listening, if anything does: one line, with the way out.
    function notice(state,settings,like){
      const N=A.native;
      if(N&&N.desktop&&N.microphone!=='granted'&&N.microphone!=='unknown') return `<div class="au-warn" role="status"><span><b>Needs Microphone access</b><span>Speech Coach cannot hear you without it.</span></span><a class="link" data-audperm="microphone">${N.microphone==='denied'?'Open System Settings':'Allow'}</a></div>`;
      const line=state==='unavailable'?'The microphone cannot be used right now. Your saved sessions are still here.':state==='waiting_for_model'?'Live cues need a speech model. Download one in Settings › Dictation.':state==='paused'?'Speech Coach is paused. Resume it from the OfficeKit menu bar controls.'
        :settings&&['grammar','vocabulary'].includes(settings.focus)&&!(C.status&&C.status.languageModelAvailable)?'Grammar and vocabulary tips need Apple Intelligence, which is not available on this Mac right now. Pace and filler words still work.':'';
      return line?`<p class="co-note">${ico('info')}<span>${line}</span></p>`:'';
    }
    const draw=()=>{
      pgPage(spec,draw); const settings=C.status&&C.status.settings||null, state=C.status&&C.status.state||'', all=C.notes.filter(x=>x&&x.id), last=all.at(-1), shown=all.find(x=>x.id===C.show)||last;
      let body='';
      if(!C.loaded||C.err||!all.length&&ts.tab==='Overview'){
        const quiet=!C.loaded?(paid?'Opening your sessions…':''):C.err;
        body=quiet?`<div class="card"><p class="muted pg-empty" role="status">${esc(quiet)}</p></div>`:`<div class="card co-first"><h2>Speak, then see how it went</h2><p>After each session you get one thing to work on, your pace, and how often you say “um”. Everything is measured on this Mac.</p>${button()}${said()}</div>`;
      } else if(ts.tab==='Overview'){
        const like=all.filter(x=>SP.kindOf(x)===SP.kindOf(shown)), g=SP.glance(shown,settings), fixes=SP.corrections(shown), H=habits(like), pitch=like.map(x=>x.pitchMedianHz).filter(Number.isFinite).sort((a,b)=>a-b);
        body=`<section class="card co-hero" data-key="${g.key}"><div class="co-say"><p class="co-when">${shown===last?'Your last session':`<a class="link" data-coshow="">Back to your last session</a>`} · ${kindName(shown)}${shown.startedAt?` · ${esc(at(shown.startedAt,true))}`:''} · ${AU.durationText(shown.durationSeconds||shown.speechSeconds||0)}</p>
            <h2 class="co-h">${esc(g.headline)}</h2><p class="co-d">${esc(g.detail)}</p><div class="co-go">${button()}</div>${said()}</div>${numsHTML(shown,settings,SP.against(SP.trend(all,shown,'fillers'),shown.id))}</section>
          ${trendHTML(all,shown,C.what,settings)}
          ${fixes.length||H.length?`<div class="co-two">${fixes.length?`<section class="card"><h2>What you said, and what is better</h2>${fixesHTML(fixes)}</section>`:''}${H.length?`<section class="card"><h2>Habits to work on</h2><ul class="co-hab" aria-label="Common speaking patterns">${H.map(h=>`<li class="${h.dismissed?'hid':''}"><b>${esc(TIPS[h.id])}</b><p>${h.dismissed?'Hidden. It is left out of your results.':`${h.id==='filler_words'?`You said “um”, “uh” or “erm” ${SP.times(h.n)}`:`Heard ${SP.times(h.n)}`} in your last ${like.length===1?KIND[SP.kindOf(shown)].toLowerCase():`${like.length} ${MANY[SP.kindOf(shown)]||'sessions'}`}.${h.id==='filler_words'?'':' Check it against what you meant.'}`}</p>${h.rule&&!h.dismissed?`<p class="co-eg">For example: <s>${esc(h.rule.wrong)}</s> <span>${esc(h.rule.right)}</span></p>`:''}
            <div class="pg-patacts"><label><input type="checkbox" class="pg-cb" data-audpat="${esc(h.id)}" data-k="useful" ${h.useful?'checked':''}> This helped</label><label><input type="checkbox" class="pg-cb" data-audpat="${esc(h.id)}" data-k="dismissed" ${h.dismissed?'checked':''}> Hide this tip</label></div></li>`).join('')}</ul></section>`:''}</div>`:''}
          ${pitch.length?`<p class="pg-foot">Your usual voice pitch in ${MANY[SP.kindOf(shown)]||'sessions'} is ${pitch[Math.floor(pitch.length/2)]} Hz.</p>`:''}`;
      } else {
        body=`<div class="card">${all.length?`<div class="co-rows" role="table" aria-label="Speech Coach sessions"><div class="co-row head" role="row"><span role="columnheader">Session</span><span role="columnheader">Length</span><span role="columnheader">Words a minute</span><span role="columnheader">Fillers in 100</span><span role="columnheader">To correct</span></div>${all.slice().reverse().map(x=>{ const pace=SP.paceOf(x), rate=SP.rateOf(x), n=SP.corrections(x).length;
            return `<div class="co-row" role="row" tabindex="0" data-coshow="${esc(x.id)}" aria-label="Open ${kindName(x)}, ${esc(at(x.startedAt))}"><span role="cell"><b>${kindName(x)}</b><small>${esc(at(x.startedAt))}</small></span><span role="cell">${AU.durationText(x.durationSeconds||x.speechSeconds||0)}</span><span role="cell">${pace===null?'—':pace}</span><span role="cell">${rate===null?'—':rate.toFixed(1)}</span><span role="cell">${n||'—'}</span></div>`; }).join('')}</div>`
          :'<p class="muted pg-empty">No sessions yet. Turn on Speech Coach in Settings, then speak in any app or start a practice session.</p>'}
          <p class="pg-foot">Kept on this Mac: the numbers and a coached meeting’s corrections, never the sound${all.length?' · <a class="link red" data-audc="clear">Clear coach history</a>':''}</p></div>${said()}`;
      }
      const main=!!document.activeElement?.matches?.('[data-copractice]');
      v.innerHTML=`<div class="tool co">${tabsHTML(spec,ts)}${readyHTML('coach',ts.tab==='Overview'?'overview':'sessions')}${lockLine(t)}${C.loaded?notice(state,settings):''}${body}</div>`;
      hydrate(v); if(main) $('[data-copractice]',v)?.focus(); ownBar('',[]);
    };
    async function practice(){
      const f=native(); if(!f||C.busy) return; C.busy=true; draw();
      try{ const snap=await f('quick_controls_set_tool',{tool:'listenIn',enabled:!C.practice}); C.practice=typeof (snap&&snap.listenIn)==='boolean'?snap.listenIn:!C.practice;
        C.msg=C.practice?'':'Practice session ended. Its numbers show here once there was enough speech.'; C.tone=''; C.show=null; refreshCoach(t); }
      catch(e){ C.msg=errText(e,'The practice session could not start.'); C.tone='err'; }
      finally{ C.busy=false; draw(); }
    }
    const show=id=>{ C.show=id||null; C.msg=''; nlTip.hide(); if(ts.tab!=='Overview') ts.tab='Overview'; draw(); };
    v.onclick=e=>{
      const q=s=>e.target.closest(s); let el;
      if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; draw(); return; }
      if((el=q('[data-audperm]'))){ ask(t,'Speech Coach',()=>setupAct(el,'coach',t)); return; }
      if(q('[data-copractice]')){ paidOr(t,'Speech Coach',practice)(); return; }
      if((el=q('[data-cowhat]'))){ C.what=el.dataset.cowhat; draw(); $(`[data-cowhat="${C.what}"]`,v)?.focus({preventScroll:true}); return; }
      if((el=q('[data-coshow]'))){ show(el.dataset.coshow); return; }
      if(q('[data-audc="clear"]')){ ask(t,'Speech Coach',()=>pgConfirm('Clear coach history?','Clear all saved Speech Coach notes and progress from this Mac?','Clear',async()=>{
        try{ await native()('speech_coach_clear_notes'); C.notes=[]; C.show=null; C.msg=''; }catch(_){ C.msg='Speech Coach history could not be cleared.'; C.tone='err'; } draw(); })); return; }
    };
    v.onkeydown=e=>{ if(e.key!=='Enter') return; const el=e.target;
      if(el.matches('.co-row[data-coshow]')) show(el.dataset.coshow); else if(el.matches('.co-line')){ const p=$$('[data-coshow]',el)[+el.dataset.at||0]; if(p) show(p.dataset.coshow); } };
    v.onchange=e=>{ const c=e.target.closest('[data-audpat]'); if(!c) return;
      if(!gate('Speech Coach','mic',()=>openTool(t.id,true))){ c.checked=!c.checked; return; }
      const dismissed=c.dataset.k==='dismissed', cmd=dismissed?'speech_coach_set_pattern_dismissed':'speech_coach_set_pattern_useful';
      c.disabled=true;
      Promise.resolve(native()(cmd,{patternId:c.dataset.audpat,[dismissed?'dismissed':'useful']:c.checked})).then(()=>refreshCoach(t)).catch(()=>{ c.checked=!c.checked; c.disabled=false; C.msg='Feedback could not be saved.'; C.tone='err'; draw(); }); };
    draw();
    if(paid){ if(!A.reading) readNative('coach',t); refreshCoach(t); }
  };
}
