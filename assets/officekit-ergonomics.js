(function (global) {
  'use strict';
  // Settings › Ergonomics (UI item 18, approved 2026-12-04): one autosaving page. A status line with the next
  // reminders, Pause ▾ and Try one now; one row per reminder with a switch and a sentence holding its timing as
  // step menus; quiet hours; the companion. The stored settings and the native commands are unchanged.
  const kinds = ['break', 'eyes', 'water', 'posture', 'meeting'];
  const corners = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
  const defaults = () => ({version:1, corner:'bottom-right', reducedMotion:false,
    quietHours:{enabled:true,startMinutes:1320,endMinutes:480},
    breaks:{enabled:false,intervalMinutes:50,durationSeconds:120,snoozeMinutes:5},
    eyes:{enabled:false,intervalMinutes:20,durationSeconds:20,snoozeMinutes:5},
    water:{enabled:false,intervalMinutes:60,durationSeconds:0,snoozeMinutes:5},
    posture:{enabled:false,dwellSeconds:20,cooldownMinutes:5,snoozeMinutes:5},
    meetings:{enabled:false,allCalendars:true,calendarIds:[],offerRecording:false}});
  const clone = value => JSON.parse(JSON.stringify(value));
  function validate(settings) {
    if (!settings || settings.version !== 1 || !corners.includes(settings.corner) || typeof settings.reducedMotion !== 'boolean') return false;
    const integer = (value,min,max) => Number.isInteger(value) && value >= min && value <= max;
    const quiet = settings.quietHours;
    if (!quiet || typeof quiet.enabled !== 'boolean' || !integer(quiet.startMinutes,0,1439) || !integer(quiet.endMinutes,0,1439) || quiet.startMinutes === quiet.endMinutes) return false;
    for (const [key,max,minDuration,maxDuration] of [['breaks',180,20,900],['eyes',120,10,120],['water',240,0,0]]) {
      const item = settings[key];
      if (!item || typeof item.enabled !== 'boolean' || !integer(item.intervalMinutes,5,max) || !integer(item.durationSeconds,minDuration,maxDuration) || !integer(item.snoozeMinutes,1,60)) return false;
    }
    if (settings.quickControlsPaused !== undefined && typeof settings.quickControlsPaused !== 'boolean') return false;
    const posture = settings.posture;
    const meetings = settings.meetings;
    if (meetings && (typeof meetings.enabled !== 'boolean' || typeof meetings.allCalendars !== 'boolean' || typeof meetings.offerRecording !== 'boolean' || !Array.isArray(meetings.calendarIds) || meetings.calendarIds.length > 256 || new Set(meetings.calendarIds).size !== meetings.calendarIds.length || meetings.calendarIds.some(id=>typeof id !== 'string' || !id || new TextEncoder().encode(id).length > 2048))) return false;
    return !!posture && typeof posture.enabled === 'boolean' && integer(posture.dwellSeconds,5,120) && integer(posture.cooldownMinutes,1,60) && integer(posture.snoozeMinutes,1,60);
  }
  const time = minutes => `${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
  const minutes = value => /^\d{2}:\d{2}$/.test(value) ? Number(value.slice(0,2))*60 + Number(value.slice(3)) : NaN;
  const motionText = {
    disabled:'Turning on asks you to sit comfortably for a few seconds while your baseline is measured.', 'permission-needed':'Motion access is needed. Turn this on to request it.',
    denied:'Motion access was denied. Allow OfficeKit motion access in System Settings, then try again.',
    unavailable:'Needs AirPods Pro. Compatible AirPods motion is unavailable on this Mac.', calibrating:'Sit comfortably while your baseline is measured.',
    ready:'Calibrated ·', disconnected:'AirPods disconnected. Sensing is paused.',
    stale:'Motion readings are stale. Sensing is paused until fresh readings arrive.', error:'Motion sensing could not continue. Reconnect your AirPods and try again.'
  };

  // Step menus. Every value is inside the native bounds above, so a step can never fail validation; a stored value
  // off the list (from an earlier version) is kept and shown as "Custom: …".
  const formatMinutes = value => {
    if (value < 60) return `${value} min`;
    const hours = Math.floor(value/60), rest = value % 60;
    return rest ? `${hours} h ${rest} min` : `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  };
  const formatSeconds = value => {
    if (value < 60) return `${value} s`;
    const whole = Math.floor(value/60), rest = value % 60;
    return rest ? `${whole} min ${rest} s` : `${whole} min`;
  };
  // 12-hour clock without locale lookups, so the labels are the same everywhere ("10:00 PM").
  const clockLabel = value => {
    const hours = Math.floor(value/60), mins = value % 60;
    return `${hours % 12 || 12}:${String(mins).padStart(2,'0')} ${hours < 12 ? 'AM' : 'PM'}`;
  };
  const STEPS = Object.freeze({
    'eyes.intervalMinutes': {values:[10,15,20,30,45,60,90,120], format:formatMinutes},
    'eyes.durationSeconds': {values:[10,20,30,45,60,90,120], format:formatSeconds},
    'breaks.intervalMinutes': {values:[25,30,45,50,60,90,120,180], format:formatMinutes},
    'breaks.durationSeconds': {values:[30,60,120,180,300,600,900], format:formatSeconds},
    'water.intervalMinutes': {values:[30,45,60,90,120,180,240], format:formatMinutes},
    'posture.dwellSeconds': {values:[10,20,30,45,60,90,120], format:formatSeconds},
    quiet: {values:Array.from({length:48},(_,index)=>index*30), format:clockLabel},
  });
  function stepOptions(key,value) {
    const step = STEPS[key];
    const options = step.values.map(item=>({value:item,label:step.format(item)}));
    if (Number.isInteger(value) && !step.values.includes(value)) {
      options.push({value,label:`Custom: ${step.format(value)}`,custom:true});
      options.sort((a,b)=>a.value-b.value);
    }
    return options;
  }
  // "Until tomorrow" resumes at the end of quiet hours (8:00 AM when quiet hours are off), the next time it comes.
  function nextMorning(nowMs,settings) {
    const morning = settings?.quietHours?.enabled ? settings.quietHours.endMinutes : 480;
    const date = new Date(nowMs);
    date.setHours(Math.floor(morning/60), morning % 60, 0, 0);
    if (date.getTime() <= nowMs) date.setDate(date.getDate() + 1);
    return date.getTime();
  }
  const REMINDER_LABELS = [['eyes','Rest your eyes','eyes'],['break','Move & stretch','breaks'],['water','Have some water','water']];
  // The status line: what's on and when the next reminders are, or why nothing will come. The minutes are active
  // minutes (keyboard, mouse, trackpad or dictation): while the person is away they hold still (approved mock
  // design/mocks/ergonomics-active-time.html, 2026-12-10).
  function summary(next,resumeAt,nowMs = Date.now()) {
    const settings = next?.settings;
    if (!settings) return {on:false,paused:false,text:'Checking reminders…'};
    if (settings.quickControlsPaused) {
      if (Number.isFinite(resumeAt) && resumeAt > nowMs) {
        const when = new Date(resumeAt), today = new Date(nowMs);
        const day = when.toDateString() === today.toDateString() ? 'today' : 'tomorrow';
        return {on:false,paused:true,text:`Paused until ${clockLabel(when.getHours()*60 + when.getMinutes())} ${day}`};
      }
      return {on:false,paused:true,text:'Paused until you turn reminders back on'};
    }
    if (next.pausedRemainingSeconds !== null && next.pausedRemainingSeconds !== undefined) {
      return {on:false,paused:true,text:`Paused · back in ${formatMinutes(Math.max(1,Math.ceil(next.pausedRemainingSeconds/60)))}`};
    }
    const anyOn = ['breaks','eyes','water','posture'].some(key=>settings[key]?.enabled) || !!settings.meetings?.enabled;
    if (!anyOn) return {on:false,paused:false,text:'Off · switch on a reminder below'};
    const parts = [];
    for (const [kind,label,key] of REMINDER_LABELS) {
      if (!settings[key].enabled) continue;
      const due = next.nextDue?.find(item=>item.kind === kind);
      if (Number.isFinite(due?.seconds)) parts.push(`${label} in ${formatMinutes(Math.max(1,Math.ceil(due.seconds/60)))}`);
    }
    const timed = parts.length > 0;
    if (settings.posture.enabled) parts.push('Head angle on');
    if (settings.meetings?.enabled) parts.push('Meeting countdown on');
    if (timed && next.away === true) return {on:true,paused:false,away:true,text:`Paused while you're away · ${parts.join(' · ')}`};
    const waiting = REMINDER_LABELS.some(([,,key])=>settings[key].enabled) && !timed;
    const lead = waiting ? 'waiting for quiet hours to end or for you to be back · ' : timed && next.naturalBreak === true ? 'Break taken while you were away · ' : '';
    const tail = timed ? ' · active time only' : '';
    return {on:true,paused:false,away:false,text:`On · ${lead}${parts.join(' · ')}`.replace(/ · $/,'') + tail};
  }
  const invoke = (command,args = {}) => global.__TAURI__?.core?.invoke(command,args);
  global.OfficeKitErgonomicsCore = {defaults,validate,time,minutes,motionText,STEPS,stepOptions,formatMinutes,formatSeconds,clockLabel,nextMorning,summary};

  const RESUME_KEY = 'officekit.ergonomics.resumeAt';
  const ROWS = Object.freeze({break:'#ergonomics-row-break',eyes:'#ergonomics-row-eyes',water:'#ergonomics-row-water',posture:'#ergonomics-row-posture',meeting:'#ergonomics-row-meeting'});
  const CORNER_TEXT = Object.freeze({'top-left':'Top-left','top-right':'Top-right','bottom-left':'Bottom-left','bottom-right':'Bottom-right'});
  const SAVED_MESSAGE_MS = 2500;
  let root, form, state, busy = false, available = false, saving = false, pending = null, calendarSignature = '', savedTimer = null;
  const el = id => document.getElementById(`ergonomics-${id}`);
  const message = (text, state = 'info', recovery = '') => officekitOutcome.show(el('status'), { state, text, recovery });
  // Background state problems (the reminder poll and the state event) are not something the person just did, so they
  // appear inline in the availability line, never in the error dialog.
  const backgroundError = text => officekitOutcome.show(el('availability'), { state: 'error', text });
  const readResumeAt = () => { try { const value = Number(global.localStorage.getItem(RESUME_KEY)); return value > 0 ? value : null; } catch (_) { return null; } };
  const writeResumeAt = value => { try { if (value) global.localStorage.setItem(RESUME_KEY, String(value)); else global.localStorage.removeItem(RESUME_KEY); } catch (_) { /* only a convenience */ } };

  const step = (key,label) => `<select class="ergonomics-step" data-setting="${key}" data-step="${key}" aria-label="${label}"></select>`;
  const quietStep = (key,label) => `<select class="ergonomics-step" data-time="${key}" aria-label="${label}"></select>`;
  function row(id,icon,title,body,control,extra = '') {
    return `<div class="ergonomics-row" id="ergonomics-row-${id}" role="group" aria-labelledby="ergonomics-${id}-title" data-settings-row>${icon ? `<span class="ergonomics-row__icon ergonomics-row__icon--${id}" aria-hidden="true"><i class="fa-solid ${icon}"></i></span>` : ''}<span class="ergonomics-row__text"><b id="ergonomics-${id}-title">${title}</b><small>${body}</small>${extra}</span>${control}</div>`;
  }
  const toggle = (setting,label) => `<input class="toggle toggle-primary toggle-sm ergonomics-switch" type="checkbox" role="switch" data-setting="${setting}" aria-label="${label}">`;
  function renderMarkup() {
    const cornerPicker = `<span class="ergonomics-corners" role="radiogroup" aria-label="Companion corner">${corners.map(corner=>`<label class="ergonomics-corner" title="${corner.replace('-',' ')}"><input type="radio" name="ergonomics-corner" value="${corner}" data-corner aria-label="${corner.replace('-',' ')}"><i aria-hidden="true"></i></label>`).join('')}</span>`;
    root.innerHTML = `<div class="ergonomics-page">
      <div class="ergonomics-now" id="ergonomics-now" data-settings-row>
        <span class="ergonomics-now__dot" id="ergonomics-now-dot" aria-hidden="true"></span>
        <span class="ergonomics-now__text" id="ergonomics-now-text" role="status" aria-live="polite">Checking reminders…</span>
        <span id="ergonomics-status" class="ergonomics-save-status" role="status" aria-live="polite"></span>
        <span class="ergonomics-now__links">
          <span class="ergonomics-menu-wrap"><button type="button" class="ok-text-link ergonomics-link" id="ergonomics-pause" aria-haspopup="menu" aria-expanded="false" aria-controls="ergonomics-pause-menu">Pause ▾</button>
            <span class="ergonomics-menu" id="ergonomics-pause-menu" role="menu" aria-label="Pause reminders" hidden>
              <button type="button" role="menuitem" class="ok-text-link ergonomics-menu__item" data-pause="hour">For 1 hour</button>
              <button type="button" role="menuitem" class="ok-text-link ergonomics-menu__item" data-pause="tomorrow">Until tomorrow</button>
              <button type="button" role="menuitem" class="ok-text-link ergonomics-menu__item" data-pause="off">Until I turn it back on</button>
            </span></span>
          <button type="button" class="ok-text-link ergonomics-link" id="ergonomics-resume" hidden>Resume</button>
          <button type="button" class="ok-text-link ergonomics-link" id="ergonomics-try">Try one now</button>
        </span>
      </div>
      <p id="ergonomics-availability" class="ergonomics-note" role="status"></p>
      <form id="ergonomics-form" class="ergonomics-form" novalidate>
        <section class="ergonomics-section" aria-labelledby="ergonomics-reminders-heading"><h3 class="ergonomics-section__title" id="ergonomics-reminders-heading">Reminders</h3>
          <div class="ergonomics-group">
            ${row('eyes','fa-eye','Rest your eyes',`Every ${step('eyes.intervalMinutes','Eye rest interval')}, look away for ${step('eyes.durationSeconds','Eye rest duration')} · the 20-20-20 rule`,toggle('eyes.enabled','Rest your eyes reminders'))}
            ${row('break','fa-person-walking','Move &amp; stretch',`Every ${step('breaks.intervalMinutes','Break interval')}, a ${step('breaks.durationSeconds','Break duration')} break with a stretch to follow`,toggle('breaks.enabled','Move & stretch reminders'))}
            ${row('water','fa-droplet','Have some water',`Every ${step('water.intervalMinutes','Water interval')}`,toggle('water.enabled','Have some water reminders'))}
            ${row('posture','fa-headphones','Head angle (AirPods Pro)',`A nudge when your head stays tilted down for ${step('posture.dwellSeconds','Head tilt dwell')}.`,`<input class="toggle toggle-primary toggle-sm ergonomics-switch" type="checkbox" role="switch" id="ergonomics-posture-toggle" aria-label="Head-angle nudges">`,`<small class="ergonomics-row__state"><span id="ergonomics-motion-status" role="status"></span> <button type="button" class="ok-text-link ergonomics-link" data-motion="calibrate" id="ergonomics-recalibrate" hidden>Recalibrate</button></small>`)}
            ${row('meeting','fa-calendar-days','Meeting countdown',`A countdown 30 min before meetings in <select class="ergonomics-step" data-calendar-scope aria-label="Which calendars"><option value="all">All calendars</option><option value="chosen">Chosen calendars</option></select> · <label class="ergonomics-inline-check"><input type="checkbox" class="checkbox checkbox-xs" data-setting="meetings.offerRecording" aria-label="Offer to record calls"> offer to record calls</label>`,toggle('meetings.enabled','Meeting countdowns'),`<small class="ergonomics-row__state" id="ergonomics-calendar-line"><span id="ergonomics-calendar-status" role="status"></span> <button type="button" class="ok-text-link ergonomics-link" data-calendar="permission" hidden>Allow calendar access</button><button type="button" class="ok-text-link ergonomics-link" data-calendar="privacy" hidden>Open Privacy settings</button></small><div id="ergonomics-calendar-loading" class="ergonomics-loading-line" hidden><span class="ergonomics-spinner" aria-hidden="true"></span><span>Loading your calendars…</span></div><div class="ergonomics-calendars-head" id="ergonomics-calendar-head" hidden><span>Calendars</span><span id="ergonomics-calendar-count"></span></div><div id="ergonomics-calendar-list" class="ergonomics-calendar-list" role="group" aria-label="Calendars" hidden></div>`)}
          </div>
          <p class="ergonomics-note">Snooze is on the reminder itself. Reminders need OfficeKit running. Calendar and motion data stay on this Mac.</p>
        </section>
        <section class="ergonomics-section" aria-labelledby="ergonomics-quiet-heading"><h3 class="ergonomics-section__title" id="ergonomics-quiet-heading">When not to remind me</h3>
          <div class="ergonomics-group">
            ${row('quiet','','Quiet hours',`From ${quietStep('startMinutes','Quiet hours start')} to ${quietStep('endMinutes','Quiet hours end')}`,toggle('quietHours.enabled','Quiet hours'))}
            ${row('away','','When I’m away','Reminders wait until you use the keyboard or pointer again, and start over after the Mac sleeps','<span class="ergonomics-row__fixed">Always</span>')}
          </div>
        </section>
        <section class="ergonomics-section" aria-labelledby="ergonomics-companion-heading"><h3 class="ergonomics-section__title" id="ergonomics-companion-heading">Companion</h3>
          <div class="ergonomics-group">
            ${row('corner','','Where it appears','<span id="ergonomics-corner-text">Bottom-right corner of the screen</span>',cornerPicker)}
            ${row('motion','','Reduce motion','A still image instead of animation · also on when macOS Reduce motion is on',toggle('reducedMotion','Reduce companion motion'))}
          </div>
        </section>
      </form>
    </div>`;
    form = el('form');
  }
  function setStep(select,key,value) {
    const options = stepOptions(key,value);
    const signature = options.map(option=>option.value).join(',');
    if (select.dataset.options !== signature) {
      select.replaceChildren(...options.map(option=>{ const node = document.createElement('option'); node.value = String(option.value); node.textContent = option.label; return node; }));
      select.dataset.options = signature;
    }
    select.value = String(value);
  }
  const lookup = (settings,path) => path.split('.').reduce((item,key)=>item?.[key],settings);
  function fill(settings) {
    settings = {...settings,meetings:settings.meetings || defaults().meetings};
    for (const field of form.querySelectorAll('[data-setting]')) {
      const value = lookup(settings,field.dataset.setting);
      if (field.type === 'checkbox') field.checked = !!value;
      else if (field.dataset.step) setStep(field,field.dataset.step,value);
    }
    for (const field of form.querySelectorAll('[data-time]')) setStep(field,'quiet',settings.quietHours[field.dataset.time]);
    for (const radio of form.querySelectorAll('[data-corner]')) radio.checked = radio.value === settings.corner;
    el('corner-text').textContent = `${CORNER_TEXT[settings.corner]} corner of the screen`;
    el('posture-toggle').checked = !!settings.posture.enabled;
    form.querySelector('[data-calendar-scope]').value = settings.meetings.allCalendars ? 'all' : 'chosen';
    for (const [id,key] of [['eyes','eyes'],['break','breaks'],['water','water'],['posture','posture'],['meeting','meetings'],['quiet','quietHours'],['motion','reducedMotion']]) {
      const on = key === 'reducedMotion' ? settings.reducedMotion : !!settings[key]?.enabled;
      el(`row-${id}`)?.classList.toggle('off', !on);
    }
  }
  function read() {
    const settings = clone(state?.settings || defaults());
    settings.meetings ||= defaults().meetings;
    for (const field of form.querySelectorAll('[data-setting]')) {
      const keys = field.dataset.setting.split('.'), last = keys.pop();
      const target = keys.reduce((item,key)=>item[key],settings);
      target[last] = field.type === 'checkbox' ? field.checked : (field.value === '' ? NaN : Number(field.value));
    }
    for (const field of form.querySelectorAll('[data-time]')) settings.quietHours[field.dataset.time] = field.value === '' ? NaN : Number(field.value);
    const corner = form.querySelector('[data-corner]:checked');
    if (corner) settings.corner = corner.value;
    const scope = form.querySelector('[data-calendar-scope]').value;
    settings.meetings.allCalendars = scope === 'all';
    const calendars = [...form.querySelectorAll('[data-calendar-id]')];
    if (scope === 'chosen' && calendars.length) settings.meetings.calendarIds = calendars.filter(field=>field.checked).map(field=>field.dataset.calendarId);
    return settings;
  }
  function calendarStatus(next) {
    const calendar = next.calendar;
    const meetingsOn = !!next.settings.meetings?.enabled;
    const messages = {disabled:'',refreshing:'Refreshing local calendars…',allowed:'Calendar access allowed.', 'permission-needed':'Calendar access is needed to see upcoming meetings.',requesting:'Waiting for your calendar permission choice…',denied:'Calendar access is off.',restricted:'Calendar access is restricted by this Mac.',unavailable:'Meeting countdowns are supported on macOS only.',error:'Could not read calendars. Your settings are preserved; try again.',preview:'Showing a sample meeting countdown.'};
    const status = calendar?.status || (next.activitySupported === false ? 'unavailable' : 'disabled');
    let text = messages[status] ?? messages.error;
    if (status === 'allowed') {
      if (!calendar.calendars?.length) text = 'No calendars available. Add an account in macOS Calendar.';
      else if (!calendar.selectedEvent) text = 'No meeting in the next 30 minutes.';
    }
    officekitOutcome.show(el('calendar-status'), { state: status === 'error' ? 'error' : 'info', text });
    el('calendar-line').hidden = !text && status !== 'permission-needed';
    root.querySelector('[data-calendar="permission"]').hidden = !(meetingsOn && ['permission-needed','requesting'].includes(status));
    root.querySelector('[data-calendar="privacy"]').hidden = !['denied','restricted'].includes(status);
    const chosen = form.querySelector('[data-calendar-scope]').value === 'chosen';
    const loading = chosen && (status === 'refreshing' || (status === 'allowed' && !Array.isArray(calendar?.calendars)));
    el('calendar-loading').hidden = !loading;
    const list = el('calendar-list');
    if (!saving && calendar && status !== 'preview') {
      const signature = JSON.stringify([calendar.calendars,next.settings.meetings]);
      if (calendarSignature !== signature) {
        list.replaceChildren(); calendarSignature = signature;
        const settings = next.settings.meetings || defaults().meetings;
        for (const item of calendar.calendars || []) {
          const line = document.createElement('div'); line.className='ergonomics-calendar';
          const label = document.createElement('label');
          const input = document.createElement('input'); input.type='checkbox'; input.className='checkbox checkbox-xs'; input.dataset.calendarId=item.id;
          input.checked = settings.allCalendars || settings.calendarIds.includes(item.id);
          const name = document.createElement('span'); name.textContent = item.title; name.title = item.title;
          label.append(input,name);
          const open = document.createElement('button'); open.type='button'; open.className='ergonomics-open ok-row-action'; open.dataset.calendar='open'; open.textContent='↗';
          open.title = open.ariaLabel = `Open ${item.title} in Calendar`;
          line.append(label,open); list.append(line);
        }
      }
    }
    list.hidden = !chosen || !list.children.length;
    calendarCount();
  }
  function calendarCount() {
    const boxes = [...form.querySelectorAll('[data-calendar-id]')];
    el('calendar-head').hidden = el('calendar-list').hidden || !boxes.length;
    el('calendar-count').textContent = `${boxes.filter(box=>box.checked).length} of ${boxes.length} selected`;
  }
  function renderStatus() {
    const info = summary(state,readResumeAt());
    el('now-text').textContent = info.text;
    // Away keeps the controls (reminders are still on) but the dot turns grey: the timers are holding still.
    el('now-dot').classList.toggle('on', info.on && !info.away);
    el('now-dot').classList.toggle('away', !!info.away);
    el('now-dot').classList.toggle('paused', info.paused);
    el('pause').hidden = !info.on;
    el('resume').hidden = !info.paused;
    if (!info.on) closeMenu(false);
  }
  function update(next) {
    if (!next || !validate(next.settings)) { backgroundError('Could not read reminder settings. Try reopening Settings.'); return; }
    state = next;
    if (!saving) fill(next.settings);
    calendarStatus(next);
    if (next.activitySupported === false) officekitOutcome.show(el('availability'), { state: 'info', text: 'Automatic reminders are supported on macOS only. Try one now still works here.' });
    else if (next.error) backgroundError('Reminders need attention. Your settings are preserved; try again.');
    else officekitOutcome.clear(el('availability'));
    const motion = next.motion?.status;
    officekitOutcome.show(el('motion-status'), { state: motion === 'error' ? 'error' : 'info', text: motionText[motion] || motionText.error });
    el('recalibrate').hidden = !(next.settings.posture.enabled && motion === 'ready');
    renderStatus();
    checkResume();
    global.document.dispatchEvent(new CustomEvent('officekit:settings-rendered', { detail: { category: 'ergonomics' } }));
  }
  async function call(command,args,success) {
    if (!available || busy) { if (state && !saving) fill(state.settings); return; }
    busy = true; setDisabled();
    try { const next = await invoke(command,args); if (next?.settings) update(next); if (success) message(success, 'success'); return next; }
    catch (error) {
      // A locked app rejects every native command with license_required: not a fault, so no message.
      if (!global.officekitOutcome?.isLicenseRequired?.(error)) message('Could not complete that action.', 'error', 'Your settings are preserved. Try again.');
      if (state) fill(state.settings);
    }
    finally { busy = false; setDisabled(); }
  }
  // Autosave: each change is checked with the same schema the native side uses, then saved at once. Changes made
  // while a save is in flight are saved right after it, newest last; a failed save puts the saved values back.
  async function save(mutate) {
    if (!available) return;
    const settings = read();
    mutate?.(settings);
    if (!validate(settings)) {
      const quiet = settings.quietHours.startMinutes === settings.quietHours.endMinutes;
      message(quiet ? 'Quiet hours need different start and end times.' : 'That value is out of range.', 'error');
      if (state) fill(state.settings);
      return;
    }
    pending = settings;
    if (saving) return;
    saving = true;
    let next = null;
    try {
      while (pending) {
        const settingsToSave = pending; pending = null;
        message('Saving…', 'working');
        next = await invoke('ergonomics_update_settings',{settings:settingsToSave});
        if (next?.settings) state = next;
      }
      message('Saved.', 'success');
      clearTimeout(savedTimer);
      savedTimer = setTimeout(()=>{ if (el('status')?.dataset.state === 'success') officekitOutcome.clear(el('status')); }, SAVED_MESSAGE_MS);
    } catch (error) {
      pending = null;
      if (!global.officekitOutcome?.isLicenseRequired?.(error)) message('Could not save that change.', 'error', 'Your other settings are unchanged. Try again.');
    } finally {
      saving = false;
      if (state) update(state);
    }
    return next;
  }
  function setDisabled() {
    for (const node of root.querySelectorAll('button, input, select')) node.disabled = !available || (busy && !node.matches('[data-setting], [data-time], [data-corner], [data-calendar-scope], [data-calendar-id]'));
  }
  function checkResume() {
    const resumeAt = readResumeAt();
    if (!resumeAt || !state) return;
    if (!state.settings.quickControlsPaused) { writeResumeAt(null); return; }
    if (Date.now() >= resumeAt) { writeResumeAt(null); void save(settings=>{ settings.quickControlsPaused = false; }); }
  }
  function menuItems() { return [...el('pause-menu').querySelectorAll('[role="menuitem"]')]; }
  function openMenu() { el('pause-menu').hidden = false; el('pause').setAttribute('aria-expanded','true'); menuItems()[0]?.focus(); }
  function closeMenu(focus = true) {
    const menu = el('pause-menu'); if (!menu || menu.hidden) return;
    menu.hidden = true; el('pause').setAttribute('aria-expanded','false');
    if (focus) el('pause').focus();
  }
  async function pause(kind) {
    closeMenu();
    if (kind === 'hour') return call('ergonomics_reminder_action',{reminderId:'',action:'pause'});
    writeResumeAt(kind === 'tomorrow' ? nextMorning(Date.now(),state?.settings) : null);
    return save(settings=>{ settings.quickControlsPaused = true; });
  }
  async function resume() {
    writeResumeAt(null);
    if (state?.settings?.quickControlsPaused) await save(settings=>{ settings.quickControlsPaused = false; });
    if (state?.pausedRemainingSeconds !== null && state?.pausedRemainingSeconds !== undefined) await call('ergonomics_reminder_action',{reminderId:'',action:'resume'});
  }
  function tryKind() {
    const settings = state?.settings || defaults();
    return [['eyes','eyes'],['break','breaks'],['water','water']].find(([,key])=>settings[key].enabled)?.[0] || 'eyes';
  }
  async function onChange(event) {
    const target = event.target;
    if (target.dataset.calendarId) calendarCount();
    if (target.id === 'ergonomics-posture-toggle') { void call('ergonomics_motion_action',{action:target.checked ? 'enable' : 'disable'}); return; }
    // Show or hide the calendar list at once; the boxes keep their ticks, so "chosen" starts from what was on.
    if (target.matches('[data-calendar-scope]') && state) calendarStatus(state);
    const turningOnMeetings = target.dataset.setting === 'meetings.enabled' && target.checked;
    const next = await save();
    // Switching meeting countdowns on asks macOS for calendar access when it has not been asked yet.
    if (turningOnMeetings && next?.calendar?.status === 'permission-needed') void call('ergonomics_calendar_action',{action:'permission'});
  }
  async function start() {
    // Settings › Ergonomics since the Settings regroup (2026-12-04); the old tab id is the fallback.
    root = document.getElementById('settings-ergonomics-root') || document.getElementById('tab-ergonomics'); if (!root) return;
    renderMarkup(); fill(defaults());
    available = typeof global.__TAURI__?.core?.invoke === 'function'; setDisabled();
    if (!available) el('availability').textContent = 'Desktop only. Open OfficeKit desktop to turn reminders on.';
    form.addEventListener('change', event=>{ void onChange(event); });
    form.addEventListener('submit', event=>event.preventDefault());
    root.addEventListener('click',event=>{
      const control = event.target.closest('button'); if (!control || control.disabled) return;
      if (control === el('pause')) { if (el('pause-menu').hidden) openMenu(); else closeMenu(); return; }
      if (control.dataset.pause) { void pause(control.dataset.pause); return; }
      if (control === el('resume')) { void resume(); return; }
      if (control === el('try')) { void call('ergonomics_preview',{kind:tryKind()},'Showing a sample reminder.'); return; }
      if (control.dataset.motion) { void call('ergonomics_motion_action',{action:control.dataset.motion}); return; }
      if (control.dataset.calendar) void call('ergonomics_calendar_action',{action:control.dataset.calendar});
    });
    el('pause-menu').addEventListener('keydown',event=>{
      const items = menuItems(), index = items.indexOf(document.activeElement);
      if (event.key === 'Escape') { event.preventDefault(); closeMenu(); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); items[(index + 1) % items.length].focus(); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); items[(index - 1 + items.length) % items.length].focus(); }
    });
    document.addEventListener('click',event=>{ if (!event.target.closest?.('.ergonomics-menu-wrap')) closeMenu(false); });
    if (!available) return;
    setInterval(checkResume, 30000);
    // The first state read runs at app start on every page, so a failure is a background error (inline), not call()'s message.
    try { await global.__TAURI__?.event?.listen('ergonomics:state',event=>update(event.payload)); const next = await invoke('ergonomics_get_state',{}); if (next?.settings) update(next); setDisabled(); }
    catch (error) { if (!global.officekitOutcome?.isLicenseRequired?.(error)) backgroundError('Could not connect to desktop reminders. Reopen Settings to try again.'); }
  }
  // Catalogue and search entries open Settings › Ergonomics at the reminder's own row.
  global.OfficeKitErgonomics = {ROWS, open(kind) {
    const selector = ROWS[kinds.includes(kind) ? kind : 'break'];
    if (typeof global.officekitOpenSettings === 'function') return global.officekitOpenSettings('ergonomics', selector);
    const row = document.querySelector(selector); row?.scrollIntoView({block:'nearest'}); row?.querySelector('input')?.focus({preventScroll:true});
    return !!row;
  }};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',start,{once:true}); else void start();
})(window);
