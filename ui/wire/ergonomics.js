/* ── Ergonomics (Phase D6): the prototype's one page for the five reminder entries (Break & Stretch, Eye Rest, Water,
   AirPods Head-Angle, Meeting Countdown) runs on 1.0.190's Settings › Ergonomics: its model (OfficeKitErgoCode,
   assets/officekit-ergonomics.js) and its native commands, as that page called them. State comes from
   ergonomics_get_state and the ergonomics:state event; every change is checked with the native schema and saved at once
   through ergonomics_update_settings (newest last; a failed save puts the saved values back). Every ergonomics command is
   paid: a locked Mac reads nothing and every control asks to activate first. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const C=OfficeKitErgoCode, RESUME_KEY='officekit.ergonomics.resumeAt', SAVED_MS=2500, READ_MS=10000;
  const native=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const isLicence=e=>String(e&&e.message||e).includes('license_required');
  const onPage=()=>st.view==='tool'&&st.spec&&st.spec.custom==='ergonomics-timer';
  const clone=v=>JSON.parse(JSON.stringify(v));
  const ER={next:null,view:null,saving:false,pending:null,busy:false,msg:'',tone:'',menu:false,bg:'',listening:false,loaded:false,failed:0,savedT:0};
  const readResumeAt=()=>{ try{ const v=Number(localStorage.getItem(RESUME_KEY)); return v>0?v:null; }catch(_){ return null; } };
  const writeResumeAt=v=>{ try{ if(v) localStorage.setItem(RESUME_KEY,String(v)); else localStorage.removeItem(RESUME_KEY); }catch(_){ /* only a convenience */ } };
  const subs=[]; // Settings › Ergonomics draws the same state (ui/wire/settings.js)
  const paint=()=>{ if(onPage()) BESPOKE['ergonomics-timer'](st.spec,$('#v-tool'),BYID[st.spec.id]); for(const f of subs) f(); };
  const say=(text,tone='')=>{ ER.msg=text; ER.tone=tone; clearTimeout(ER.savedT);
    if(tone==='ok') ER.savedT=setTimeout(()=>{ if(ER.tone==='ok'){ ER.msg=''; ER.tone=''; paint(); } },SAVED_MS); paint(); };
  // What is on now, or that it could not be read: never "Checking" for good.
  const status=()=>!ER.next&&ER.bg?{on:false,paused:false,text:'Your reminders could not be read.'}:C.summary(ER.next,readResumeAt());
  const settings=()=>ER.view||(ER.next&&ER.next.settings)||C.defaults();

  function update(next){
    if(!next||!C.validate(next.settings)){ ER.bg='Could not read reminder settings. Try reopening Settings.'; paint(); return; }
    ER.next=next; if(!ER.saving) ER.view=clone(next.settings);
    ER.bg=next.activitySupported===false?'Automatic reminders are supported on macOS only. Try one now still works here.':next.error?'Reminders need attention. Your settings are preserved; try again.':'';
    checkResume(); paint();
  }
  async function load(){
    const f=native(); if(!f||ER.loaded||Date.now()-ER.failed<2000) return; ER.loaded=true; // drawing the page asks again, so a failure waits a little
    try{
      if(!ER.listening&&window.__TAURI__.event&&window.__TAURI__.event.listen){ ER.listening=true; await window.__TAURI__.event.listen('ergonomics:state',e=>update(e&&e.payload)); }
      const next=await Promise.race([f('ergonomics_get_state',{}),new Promise((_,no)=>setTimeout(()=>no(Error('no answer')),READ_MS))]);
      if(ER.next&&!(next&&next.settings)) return; // the state came as an event meanwhile
      if(!next||!C.validate(next.settings)) throw Error('no state'); update(next);
    }catch(e){ ER.loaded=false; ER.failed=Date.now(); if(!isLicence(e)&&!ER.next){ ER.bg='Your settings are kept. Open this page again to try once more.'; paint(); } }
  }
  async function call(command,args,success){
    const f=native(); if(!f||ER.busy) return; ER.busy=true;
    try{ const next=await f(command,args); if(next&&next.settings) update(next); if(success) say(success,'ok'); return next; }
    catch(e){ if(!isLicence(e)) say('Could not complete that action. Your settings are preserved. Try again.','bad'); if(ER.next) ER.view=clone(ER.next.settings); paint(); }
    finally{ ER.busy=false; }
  }
  // 1.0.190 save(): check with the native schema, then save at once; changes made meanwhile are saved right after, newest last.
  async function save(mutate){
    const f=native(); if(!f) return;
    const next=clone(settings()); next.meetings=next.meetings||C.defaults().meetings; mutate&&mutate(next);
    if(!C.validate(next)){
      say(next.quietHours.startMinutes===next.quietHours.endMinutes?'Quiet hours need different start and end times.':'That value is out of range.','bad');
      if(ER.next) ER.view=clone(ER.next.settings); paint(); return;
    }
    ER.view=next; ER.pending=next; if(ER.saving){ paint(); return; }
    ER.saving=true; let answer=null;
    try{
      while(ER.pending){ const s=ER.pending; ER.pending=null; say('Saving…'); answer=await f('ergonomics_update_settings',{settings:s}); if(!answer||!answer.settings) throw Error('no state'); ER.next=answer; }
      say('Saved.','ok');
    }catch(e){ ER.pending=null; if(!ER.next) ER.view=null; if(!isLicence(e)) say('Could not save that change. Your other settings are unchanged. Try again.','bad'); }
    finally{ ER.saving=false; if(ER.next) update(ER.next); }
    return answer;
  }
  function checkResume(){
    const at=readResumeAt(); if(!at||!ER.next) return;
    if(!ER.next.settings.quickControlsPaused){ writeResumeAt(null); return; }
    if(Date.now()>=at){ writeResumeAt(null); save(s=>{ s.quickControlsPaused=false; }); }
  }
  // "Until tomorrow" resumes on its own (1.0.190 checked every 30 s from app start). Only a stored resume time reads the
  // (paid) state, and only on an unlocked Mac: one exists only if this Mac paused while activated.
  setInterval(()=>{ if(!readResumeAt()) return; if(ER.next) checkResume(); else if(unlocked()) load(); },30000);
  async function pause(kind){
    ER.menu=false;
    if(kind==='hour') return call('ergonomics_reminder_action',{reminderId:'',action:'pause'});
    writeResumeAt(kind==='tomorrow'?C.nextMorning(Date.now(),ER.next&&ER.next.settings):null);
    return save(s=>{ s.quickControlsPaused=true; });
  }
  async function resume(){
    writeResumeAt(null);
    if(ER.next&&ER.next.settings.quickControlsPaused) await save(s=>{ s.quickControlsPaused=false; });
    if(ER.next&&ER.next.pausedRemainingSeconds!==null&&ER.next.pausedRemainingSeconds!==undefined) await call('ergonomics_reminder_action',{reminderId:'',action:'resume'});
  }
  const tryKind=()=>{ const s=settings(); return [['eyes','eyes'],['break','breaks'],['water','water']].find(([,k])=>s[k].enabled)?.[0]||'eyes'; };
  const CAL_TEXT={disabled:'',refreshing:'Refreshing local calendars…',allowed:'Calendar access allowed.','permission-needed':'Calendar access is needed to see upcoming meetings.',requesting:'Waiting for your calendar permission choice…',denied:'Calendar access is off.',restricted:'Calendar access is restricted by this Mac.',unavailable:'Meeting countdowns are supported on macOS only.',error:'Could not read calendars. Your settings are preserved; try again.',preview:'Showing a sample meeting countdown.'};
  const PATH={eyes:'eyes.intervalMinutes',eyesDur:'eyes.durationSeconds',brk:'breaks.intervalMinutes',brkDur:'breaks.durationSeconds',water:'water.intervalMinutes',dwell:'posture.dwellSeconds'};
  const get=(s,p)=>p.split('.').reduce((o,k)=>o&&o[k],s);
  const put=(s,p,v)=>{ const k=p.split('.'), last=k.pop(); k.reduce((o,x)=>o[x],s)[last]=v; };
  const KEY={eyes:'eyes',break:'breaks',water:'water',meeting:'meetings',quiet:'quietHours'};

  function calLine(){
    const N=ER.next, meetings=settings().meetings||C.defaults().meetings;
    const cal=N&&N.calendar, status=(cal&&cal.status)||(N&&N.activitySupported===false?'unavailable':'disabled');
    let text=CAL_TEXT[status]??CAL_TEXT.error;
    if(status==='allowed'){ if(!(cal.calendars||[]).length) text='No calendars available. Add an account in macOS Calendar.'; else if(!cal.selectedEvent) text='No meeting in the next 30 minutes.'; }
    const ask=meetings.enabled&&['permission-needed','requesting'].includes(status), privacy=['denied','restricted'].includes(status);
    const chosen=!meetings.allCalendars, list=cal&&status!=='preview'&&Array.isArray(cal.calendars)?cal.calendars:[];
    const loading=chosen&&(status==='refreshing'||(status==='allowed'&&!Array.isArray(cal&&cal.calendars)));
    const ticked=c=>meetings.allCalendars||meetings.calendarIds.includes(c.id);
    return `${text||status==='permission-needed'?`<small class="pg-estate${status==='error'?' err':''}" role="status">${esc(text)} ${ask?'<a class="link acc" data-erc="permission">Allow calendar access</a>':''}${privacy?'<a class="link acc" data-erc="privacy">Open Privacy settings</a>':''}</small>`:''}${loading?'<small class="pg-estate" role="status">Loading your calendars…</small>':''}${chosen&&list.length?`<div class="pg-cals"><div class="pg-calh"><span>Calendars</span><span>${list.filter(ticked).length} of ${list.length} selected · <a class="link" data-erc="open">Open Calendar</a></span></div>${list.map(c=>`<label title="${esc(c.title)}"><input type="checkbox" data-ercal="${esc(c.id)}" ${ticked(c)?'checked':''}> ${esc(c.title)}</label>`).join('')}</div>`:''}`;
  }
  window.OfficeKitErgo=Object.freeze({C,state:()=>ER,status,settings,load,save,call,pause,resume,tryKind,calLine,readResumeAt,PATH,KEY,put,get,on:f=>subs.push(f)});

  BESPOKE['ergonomics-timer']=(spec,v,t)=>{
    const hi=PG_EROW[spec.id], paid=canRun(t);
    if(paid) load();
    const S=settings(), N=ER.next, meetings=S.meetings||C.defaults().meetings, info=paid?status():{on:false,text:'Off'};
    const sel=(k,label)=>`<select class="pg-sel" data-erv="${k}" aria-label="${label}">${C.stepOptions(PATH[k],get(S,PATH[k])).map(o=>`<option value="${o.value}" ${o.value===get(S,PATH[k])?'selected':''}>${esc(o.label)}</option>`).join('')}</select>`;
    const qsel=(k,label)=>`<select class="pg-sel" data-erq="${k}" aria-label="${label}">${C.stepOptions('quiet',S.quietHours[k]).map(o=>`<option value="${o.value}" ${o.value===S.quietHours[k]?'selected':''}>${esc(o.label)}</option>`).join('')}</select>`;
    const sw=(k,label,on)=>`<span class="pg-swc" role="switch" tabindex="0" data-eo="1" data-ers="${k}" aria-label="${label}" aria-checked="${!!on}"><span class="sw"></span></span>`;
    const row=(id,icon,title,body,control,extra='')=>`<div class="pg-erow${id===hi?' hi':''}${control.includes('aria-checked="false"')?' off':''}" id="pg-er-${id}" role="group" aria-labelledby="pg-et-${id}">${icon?`<span class="pg-eicon" aria-hidden="true">${ico(icon)}</span>`:''}<span class="pg-etext"><b id="pg-et-${id}">${title}</b><small>${body}</small>${extra}</span>${control}</div>`;
    const motion=N&&N.motion&&N.motion.status;
    v.innerHTML=`<div class="tool" style="max-width:780px">${lockLine(t)}
      <div class="card pg-enow"><span class="pg-dot" data-tone="${info.on&&!info.away?'ok':'off'}" aria-hidden="true"></span><span class="pg-entext" role="status" aria-live="polite">${esc(info.text)}</span><span class="pg-saved${ER.tone==='bad'?' err':''}" role="status">${esc(ER.msg)}</span>
        <span class="pg-elinks"><span class="pg-mwrap">${info.paused?'<a class="link acc" data-ere="resume">Resume</a>':info.on?`<a class="link" data-ere="pause" aria-haspopup="menu" aria-expanded="${ER.menu}">Pause ▾</a>${ER.menu?'<div class="pg-menu" role="menu" aria-label="Pause reminders"><a role="menuitem" tabindex="0" class="link" data-erpause="hour">For 1 hour</a><a role="menuitem" tabindex="0" class="link" data-erpause="tomorrow">Until tomorrow</a><a role="menuitem" tabindex="0" class="link" data-erpause="off">Until I turn it back on</a></div>':''}`:''}</span><a class="link acc" data-ere="try">Try one now</a></span></div>
      ${ER.bg?`<p class="faint pg-fine" role="status">${esc(ER.bg)}</p>`:''}
      ${pgReminders([['eyes',row('eyes','eye','Rest your eyes',`Every ${sel('eyes','Eye rest interval')} look away for ${sel('eyesDur','Eye rest duration')}`,sw('eyes','Rest your eyes reminders',S.eyes.enabled))],
        ['break',row('break','user','Move &amp; stretch',`Every ${sel('brk','Break interval')} take ${sel('brkDur','Break duration')} to stretch`,sw('break','Move & stretch reminders',S.breaks.enabled))],
        ['water',row('water','water','Have some water',`Every ${sel('water','Water interval')}`,sw('water','Have some water reminders',S.water.enabled))],
        ['posture',row('posture','heart','Head angle (AirPods Pro)',`When your head stays tilted down for ${sel('dwell','Head tilt dwell')}`,sw('posture','Head-angle nudges',S.posture.enabled),`<small class="pg-estate${motion==='error'?' err':''}" role="status">${esc(C.motionText[motion]||(N?C.motionText.error:''))} ${S.posture.enabled&&motion==='ready'?'<a class="link" data-ere="recal">Recalibrate</a>':''}</small>`)],
        ['meeting',row('meeting','cal','Meeting countdown',`30 minutes before meetings in <select class="pg-sel" data-erscope aria-label="Which calendars"><option value="all" ${meetings.allCalendars?'selected':''}>All calendars</option><option value="chosen" ${meetings.allCalendars?'':'selected'}>Chosen calendars</option></select> <label class="pg-icheck"><input type="checkbox" data-eroffer ${meetings.offerRecording?'checked':''} aria-label="Offer to record calls"> Offer to record calls</label>`,sw('meeting','Meeting countdowns',meetings.enabled),calLine())]],hi)}
      <section class="pg-esec" aria-labelledby="pg-eh2"><h3 id="pg-eh2">When not to remind me</h3><div class="pg-egroup">
        ${row('quiet','','Quiet hours',`From ${qsel('startMinutes','Quiet hours start')} to ${qsel('endMinutes','Quiet hours end')}`,sw('quiet','Quiet hours',S.quietHours.enabled))}
        ${row('away','','When I’m away','Reminders wait until you use the keyboard or pointer again, and start over after the Mac sleeps','<span class="pg-fixed">Always</span>')}
      </div></section>
      <section class="pg-esec" aria-labelledby="pg-eh3"><h3 id="pg-eh3">Companion</h3><div class="pg-egroup">
        ${row('corner','','Where it appears',`${{'top-left':'Top-left','top-right':'Top-right','bottom-left':'Bottom-left','bottom-right':'Bottom-right'}[S.corner]} corner of the screen`,`<span class="pg-corners" role="radiogroup" aria-label="Companion corner">${['top-left','top-right','bottom-left','bottom-right'].map(c=>`<span role="radio" tabindex="0" class="pg-corner c-${c}" data-ercorner="${c}" aria-checked="${S.corner===c}" aria-label="${c.replace('-',' ')}"><i></i></span>`).join('')}</span>`)}
        ${row('motion','','Reduce motion','A still image instead of animation · also on when macOS Reduce motion is on',sw('reduce','Reduce companion motion',S.reducedMotion))}
      </div></section></div>`; showReminder(v,hi);
    hydrate(v); pgReminderBar(hi,{eyes:S.eyes,break:S.breaks,water:S.water,posture:S.posture,meeting:meetings}[hi]?.enabled,v);
    const ask=fn=>{ if(gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) fn(); };
    v.onclick=e=>{
      const q=s=>e.target.closest(s); let el;
      if(ER.menu&&!q('.pg-mwrap')){ ER.menu=false; paint(); return; }
      if((el=q('[data-ers]'))){ const k=el.dataset.ers; ask(()=>{
        if(k==='posture'){ call('ergonomics_motion_action',{action:settings().posture.enabled?'disable':'enable'}); return; }
        if(k==='reduce'){ save(s=>{ s.reducedMotion=!s.reducedMotion; }); return; }
        const key=KEY[k], turningOn=k==='meeting'&&!settings().meetings.enabled;
        save(s=>{ s[key].enabled=!s[key].enabled; }).then(next=>{
          // Switching meeting countdowns on asks macOS for calendar access when it has not been asked yet (1.0.190).
          if(turningOn&&next&&next.calendar&&next.calendar.status==='permission-needed') call('ergonomics_calendar_action',{action:'permission'}); }); }); return; }
      if((el=q('[data-ercorner]'))){ const c=el.dataset.ercorner; ask(()=>save(s=>{ s.corner=c; })); return; }
      if((el=q('[data-erpause]'))){ const k=el.dataset.erpause; ask(()=>pause(k)); return; }
      if((el=q('[data-erc]'))){ const k=el.dataset.erc; ask(()=>call('ergonomics_calendar_action',{action:k})); return; }
      if((el=q('[data-ere]'))){ const k=el.dataset.ere;
        if(k==='pause'){ ER.menu=!ER.menu; paint(); if(ER.menu) $('[data-erpause]',v)?.focus(); }
        else if(k==='resume') ask(resume);
        else if(k==='recal') ask(()=>call('ergonomics_motion_action',{action:'calibrate'}));
        else if(k==='try') ask(()=>call('ergonomics_preview',{kind:tryKind()},'Showing a sample reminder.'));
        return; }
    };
    v.onchange=e=>{ const x=e.target;
      const undo=()=>paint();
      if(x.dataset.erv){ const p=PATH[x.dataset.erv], val=+x.value; if(!gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) return undo(); save(s=>put(s,p,val)); }
      else if(x.dataset.erq){ const k=x.dataset.erq, val=+x.value; if(!gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) return undo(); save(s=>{ s.quietHours[k]=val; }); }
      else if(x.matches('[data-erscope]')){ const all=x.value==='all'; if(!gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) return undo();
        // "Chosen" starts from what was on: every listed calendar while all were on (1.0.190 kept the boxes' ticks).
        const list=(N&&N.calendar&&N.calendar.calendars)||[];
        save(s=>{ if(!all&&s.meetings.allCalendars&&list.length) s.meetings.calendarIds=list.map(c=>c.id); s.meetings.allCalendars=all; }); }
      else if(x.matches('[data-eroffer]')){ const on=x.checked; if(!gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) return undo(); save(s=>{ s.meetings.offerRecording=on; }); }
      else if(x.dataset.ercal){ const id=x.dataset.ercal, on=x.checked; if(!gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) return undo();
        save(s=>{ const ids=new Set(s.meetings.calendarIds); if(on) ids.add(id); else ids.delete(id); s.meetings.calendarIds=[...ids]; }); }
    };
    v.onkeydown=e=>{
      const s=e.target.closest('[data-ers],[data-ercorner],[data-erpause]'); if(s&&(e.key===' '||e.key==='Enter')){ e.preventDefault(); s.click(); return; }
      const items=[...v.querySelectorAll('[data-erpause]')], i=items.indexOf(document.activeElement);
      if(i<0) return;
      if(e.key==='Escape'){ e.preventDefault(); ER.menu=false; paint(); $('[data-ere="pause"]',v)?.focus(); }
      else if(e.key==='ArrowDown'){ e.preventDefault(); items[(i+1)%items.length].focus(); }
      else if(e.key==='ArrowUp'){ e.preventDefault(); items[(i-1+items.length)%items.length].focus(); }
    };
  };
}
