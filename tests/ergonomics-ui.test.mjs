import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../assets/officekit-ergonomics.js',import.meta.url),'utf8');
const companionSource = readFileSync(new URL('../assets/ergonomics-companion.js',import.meta.url),'utf8');
const capability = JSON.parse(readFileSync(new URL('../src-tauri/capabilities/ergonomics.json',import.meta.url),'utf8'));
const sandbox = {window:{},TextEncoder,document:{readyState:'loading',addEventListener(){}}};
vm.runInNewContext(source,sandbox);
const {defaults,validate,time,minutes} = sandbox.window.OfficeKitErgonomicsCore;

test('first use is opt-in and clones independent reminder schedules',()=>{
  const settings = defaults();
  assert.equal(validate(settings),true);
  for (const key of ['breaks','eyes','water','posture']) assert.equal(settings[key].enabled,false);
  settings.eyes.intervalMinutes = 5;
  assert.equal(defaults().eyes.intervalMinutes,20);
});

test('calendar configuration is opt-in, bounded, and rejects duplicate or malformed selections',()=>{
  assert.equal(defaults().meetings.enabled,false);
  assert.equal(defaults().meetings.allCalendars,true);
  for (const meetings of [
    {enabled:'yes',allCalendars:true,calendarIds:[]},
    {enabled:true,allCalendars:0,calendarIds:[]},
    {enabled:true,allCalendars:false,calendarIds:['work','work']},
    {enabled:true,allCalendars:false,calendarIds:['']},
    {enabled:true,allCalendars:false,calendarIds:['x'.repeat(2049)]},
    {enabled:true,allCalendars:false,calendarIds:[null]},
  ]) {
    const settings=defaults(); settings.meetings=meetings;
    assert.equal(validate(settings),false);
  }
  assert.equal(defaults().meetings.offerRecording,false,'recording is only offered when the person turns it on');
  const settings=defaults();settings.meetings={enabled:true,allCalendars:false,calendarIds:['work'],offerRecording:false};
  assert.equal(validate(settings),true);
  settings.meetings.offerRecording=true;assert.equal(validate(settings),true);
  settings.meetings.offerRecording='yes';assert.equal(validate(settings),false);
  settings.meetings.offerRecording=false;
  delete settings.meetings;assert.equal(validate(settings),true,'previous settings remain migratable');
});

test('timing validates inclusive native boundaries and rejects fractional, missing and nonfinite values',()=>{
  for (const [key,field,min,max] of [['breaks','intervalMinutes',5,180],['breaks','durationSeconds',20,900],['eyes','intervalMinutes',5,120],['eyes','durationSeconds',10,120],['water','intervalMinutes',5,240],['water','durationSeconds',0,0],['posture','dwellSeconds',5,120],['posture','cooldownMinutes',1,60]]) {
    for (const value of [min,max]) { const settings = defaults(); settings[key][field] = value; assert.equal(validate(settings),true); }
    for (const value of [min-1,max+1,NaN,Infinity,undefined,5.5,'20',null]) { const settings = defaults(); settings[key][field] = value; assert.equal(validate(settings),false,`${key}.${field}: ${value}`); }
  }
  for (const key of ['breaks','eyes','water','posture']) {
    const settings = defaults(); settings[key].snoozeMinutes = 0; assert.equal(validate(settings),false);
    settings[key].snoozeMinutes = 61; assert.equal(validate(settings),false);
    settings[key].snoozeMinutes = 60; assert.equal(validate(settings),true);
  }
});

test('quiet hours support overnight and reject equal or invalid times; corners are constrained',()=>{
  const settings = defaults();
  assert.equal(time(1320),'22:00'); assert.equal(minutes('08:00'),480);
  assert.equal(Number.isNaN(minutes('broken')),true);
  settings.quietHours.endMinutes = 1320; assert.equal(validate(settings),false);
  settings.quietHours.endMinutes = 1440; assert.equal(validate(settings),false);
  settings.quietHours.endMinutes = 480;
  for (const corner of ['top-left','top-right','bottom-left','bottom-right']) { settings.corner = corner; assert.equal(validate(settings),true); }
  settings.corner = 'center'; assert.equal(validate(settings),false);
});

test('companion has no broad event-listener capability and polls its bounded native state command',()=>{
  assert.deepEqual(capability.permissions,[]);
  assert.match(companionSource,/invoke\('ergonomics_get_state'\)/);
  assert.doesNotMatch(companionSource,/\.event\.listen\(/);
  assert.match(readFileSync(new URL('../assets/ergonomics-companion.html',import.meta.url),'utf8'),/aria-live="polite" aria-atomic="true"/);
  assert.match(companionSource,/el\('announcement'\)\.textContent/);
  assert.doesNotMatch(source,/data-setting="posture\.enabled"/);
});

// Settings › Ergonomics (UI item 18): step menus, "Custom: N", pause until tomorrow and the status line.
// The page code runs in its own realm, so its objects are copied before deep comparison.
const plainCopy = value => JSON.parse(JSON.stringify(value));
const {STEPS,stepOptions,formatMinutes,formatSeconds,clockLabel,nextMorning,summary} = sandbox.window.OfficeKitErgonomicsCore;

test('every step menu value passes the native schema check, at both ends of each list',()=>{
  const paths = {'eyes.intervalMinutes':['eyes','intervalMinutes'],'eyes.durationSeconds':['eyes','durationSeconds'],'breaks.intervalMinutes':['breaks','intervalMinutes'],'breaks.durationSeconds':['breaks','durationSeconds'],'water.intervalMinutes':['water','intervalMinutes'],'posture.dwellSeconds':['posture','dwellSeconds']};
  for (const [key,[group,field]] of Object.entries(paths)) {
    for (const value of STEPS[key].values) { const settings = defaults(); settings[group][field] = value; assert.equal(validate(settings),true,`${key} = ${value}`); }
  }
  for (const value of STEPS.quiet.values) {
    const settings = defaults(); settings.quietHours.startMinutes = value; settings.quietHours.endMinutes = value === 480 ? 510 : 480;
    assert.equal(validate(settings),true,`quiet ${value}`);
  }
  const quiet = defaults(); quiet.quietHours.startMinutes = 480; assert.equal(validate(quiet),false,'equal quiet start and end is still refused');
});

test('step menus label minutes and seconds plainly, and keep a stored value off the list as Custom',()=>{
  assert.equal(formatMinutes(20),'20 min'); assert.equal(formatMinutes(60),'1 hour'); assert.equal(formatMinutes(120),'2 hours'); assert.equal(formatMinutes(90),'1 h 30 min');
  assert.equal(formatSeconds(20),'20 s'); assert.equal(formatSeconds(300),'5 min'); assert.equal(formatSeconds(90),'1 min 30 s');
  assert.equal(clockLabel(1320),'10:00 PM'); assert.equal(clockLabel(480),'8:00 AM'); assert.equal(clockLabel(0),'12:00 AM'); assert.equal(clockLabel(720),'12:00 PM'); assert.equal(clockLabel(1439),'11:59 PM');
  const plain = stepOptions('breaks.durationSeconds',300);
  assert.deepEqual([...plain.map(option=>option.label)],['30 s','1 min','2 min','3 min','5 min','10 min','15 min']);
  const custom = stepOptions('breaks.intervalMinutes',37);
  assert.deepEqual([...custom.map(option=>option.value)],[25,30,37,45,50,60,90,120,180],'the custom value sits in order');
  assert.equal(custom.find(option=>option.value === 37).label,'Custom: 37 min');
  assert.equal(stepOptions('quiet',1335).find(option=>option.custom).label,'Custom: 10:15 PM');
  assert.equal(stepOptions('eyes.intervalMinutes',NaN).some(option=>option.custom),false,'a missing value adds nothing');
});

test('until tomorrow resumes at the next end of quiet hours, or 8:00 AM when they are off',()=>{
  const at = (day,hours,mins=0) => new Date(2026,11,day,hours,mins).getTime();
  const settings = defaults();
  assert.equal(nextMorning(at(4,15),settings),at(5,8),'afternoon → tomorrow morning');
  assert.equal(nextMorning(at(5,1),settings),at(5,8),'after midnight → this morning');
  assert.equal(nextMorning(at(5,8),settings),at(6,8),'exactly at the time → the next day');
  settings.quietHours.endMinutes = 420; assert.equal(nextMorning(at(4,23),settings),at(5,7));
  settings.quietHours.enabled = false; assert.equal(nextMorning(at(4,23),settings),at(5,8));
  assert.equal(nextMorning(at(31,22),defaults()),at(32,8),'month rollover');
});

test('the status line says what is on, when the next reminders are, and why nothing will come',()=>{
  const state = extra => ({settings:defaults(),pausedRemainingSeconds:null,nextDue:[],...extra});
  assert.equal(summary(null).text,'Checking reminders…');
  assert.deepEqual(plainCopy(summary(state())),{on:false,paused:false,text:'Off · switch on a reminder below'});
  const on = state({nextDue:[{kind:'break',seconds:2040},{kind:'eyes',seconds:700},{kind:'water',seconds:2460}]});
  on.settings.eyes.enabled = on.settings.breaks.enabled = on.settings.water.enabled = true;
  assert.deepEqual(plainCopy(summary(on)),{on:true,paused:false,away:false,text:'On · Rest your eyes in 12 min · Move & stretch in 34 min · Have some water in 41 min · active time only'});
  const quiet = state({nextDue:[{kind:'eyes',seconds:null}]}); quiet.settings.eyes.enabled = true;
  assert.match(summary(quiet).text,/^On · waiting for quiet hours to end or for you to be back$/);
  const meetings = state(); meetings.settings.meetings.enabled = true;
  assert.equal(summary(meetings).text,'On · Meeting countdown on');
  assert.deepEqual(plainCopy(summary(state({pausedRemainingSeconds:3582}))),{on:false,paused:true,text:'Paused · back in 1 hour'});
  assert.equal(summary(state({pausedRemainingSeconds:5})).text,'Paused · back in 1 min');
  const off = state(); off.settings.quickControlsPaused = true; off.settings.eyes.enabled = true;
  assert.deepEqual(plainCopy(summary(off,null)),{on:false,paused:true,text:'Paused until you turn reminders back on'});
  const now = new Date(2026,11,4,15).getTime();
  assert.equal(summary(off,new Date(2026,11,5,8).getTime(),now).text,'Paused until 8:00 AM tomorrow');
  assert.equal(summary(off,new Date(2026,11,4,20).getTime(),now).text,'Paused until 8:00 PM today');
  assert.equal(summary(off,now - 1000,now).text,'Paused until you turn reminders back on','a passed resume time is not shown');
});

test('the status line counts active time: working, away and back from a natural break match the approved mock',()=>{
  // Copy from design/mocks/ergonomics-active-time.html (approved 2026-12-10).
  const state = extra => {
    const next = {settings:defaults(),pausedRemainingSeconds:null,away:false,naturalBreak:false,nextDue:[{kind:'break',seconds:2280},{kind:'eyes',seconds:720},{kind:'water',seconds:3120},{kind:'posture',seconds:null}],...extra};
    next.settings.eyes.enabled = next.settings.breaks.enabled = next.settings.water.enabled = true;
    return next;
  };
  assert.deepEqual(plainCopy(summary(state())),{on:true,paused:false,away:false,text:'On · Rest your eyes in 12 min · Move & stretch in 38 min · Have some water in 52 min · active time only'});
  assert.deepEqual(plainCopy(summary(state({away:true}))),{on:true,paused:false,away:true,text:'Paused while you\'re away · Rest your eyes in 12 min · Move & stretch in 38 min · Have some water in 52 min'});
  const back = state({naturalBreak:true,nextDue:[{kind:'break',seconds:3000},{kind:'eyes',seconds:1200},{kind:'water',seconds:3120}]});
  assert.deepEqual(plainCopy(summary(back)),{on:true,paused:false,away:false,text:'On · Break taken while you were away · Rest your eyes in 20 min · Move & stretch in 50 min · Have some water in 52 min · active time only'});
  assert.equal(summary(state({away:true,naturalBreak:true})).text.startsWith('Paused while you\'re away · '),true,'away wins until the person is back');
  // Only timed reminders are active time: a meeting countdown alone runs on clock time and is never "away".
  const meetings = {settings:defaults(),pausedRemainingSeconds:null,away:true,nextDue:[]}; meetings.settings.meetings.enabled = true;
  assert.deepEqual(plainCopy(summary(meetings)),{on:true,paused:false,away:false,text:'On · Meeting countdown on'});
  // Quiet hours, a pause and quick controls keep their own copy whether or not the person is away.
  const quiet = state({away:true,nextDue:[{kind:'eyes',seconds:null}]});
  assert.equal(summary(quiet).text,'On · waiting for quiet hours to end or for you to be back');
  assert.equal(summary(state({away:true,pausedRemainingSeconds:300})).text,'Paused · back in 5 min');
  const off = state({away:true}); off.settings.quickControlsPaused = true;
  assert.equal(summary(off,null).text,'Paused until you turn reminders back on');
  // A snapshot from an older native side (no away flags) reads as working.
  const legacy = state(); delete legacy.away; delete legacy.naturalBreak;
  assert.equal(summary(legacy).away,false);
});

test('a quick-controls pause value must be a boolean when present',()=>{
  const settings = defaults();
  settings.quickControlsPaused = true; assert.equal(validate(settings),true);
  settings.quickControlsPaused = 'yes'; assert.equal(validate(settings),false);
});
