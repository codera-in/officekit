import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const outcome = readFileSync(new URL('../assets/officekit-outcome.js',import.meta.url),'utf8');
const workbench = readFileSync(new URL('../assets/officekit-ergonomics.js',import.meta.url),'utf8');
const companion = readFileSync(new URL('../assets/ergonomics-companion.js',import.meta.url),'utf8');
const companionHtml = readFileSync(new URL('../assets/ergonomics-companion.html',import.meta.url),'utf8');
const css = readFileSync(new URL('../assets/ergonomics.css',import.meta.url),'utf8');
const officekitCss = readFileSync(new URL('../dist-ui/assets/officekit.css',import.meta.url),'utf8');
// The reminder window wears the side-window stylesheet (Phase H); the Settings page keeps officekit.css and ergonomics.css.
const sideCss = readFileSync(new URL('../dist-ui/assets/officekit-side.css',import.meta.url),'utf8');
const actionDock = readFileSync(new URL('../assets/officekit-tool-actions.js',import.meta.url),'utf8');

// AGENTS.md button limit: every button counts unless it is a text link, a segment or a row action.
const countedButtons = page => page.locator('button:visible:not(.ok-row-action):not(.ok-text-link):not(.ok-segment)').count();

async function mount(page,options={}) {
  // A real origin, so the page can keep "until tomorrow" in localStorage.
  if (!options.companion) {
    await page.route('http://ergonomics.test/blank',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><head></head><body></body></html>'}));
    await page.goto('http://ergonomics.test/blank');
  }
  if (options.companion) await page.route('http://ergonomics.test/assets/ergonomics/*.png',async route=>{
    const file = new URL(route.request().url()).pathname.split('/').at(-1);
    await route.fulfill({contentType:'image/png',body:readFileSync(new URL(`../assets/ergonomics/${file}`,import.meta.url))});
  });
  if (options.companion) {
    await page.route('http://ergonomics.test/fixture',route=>route.fulfill({contentType:'text/html',body:companionHtml.replace('<head>','<head><base href="http://ergonomics.test/assets/">').replace(/<script[^>]*><\/script>/g,'').replace(/<link[^>]*>/g,'')}));
    await page.goto('http://ergonomics.test/fixture');
  } else if (options.withDock) await page.setContent('<div class="ok-app" style="height:100vh;display:flex"><div id="officekit-workspace-column"><main id="app-main"><section id="tab-ergonomics" style="min-height:1000px"></section></main><div id="officekit-tool-actions" role="group" aria-label="Current tool actions" hidden><span id="officekit-tool-action-summary"></span></div></div></div>');
  else await page.setContent('<section id="tab-ergonomics"></section>');
  if (options.companion) await page.addStyleTag({content:sideCss});
  else {
    if (options.withDock) await page.addStyleTag({content:officekitCss});
    await page.addStyleTag({content:css});
  }
  await page.evaluate(({desktop,prompt,companion,calendar})=>{
    window.calls = [];
    // Click-area reports are geometry, not reminder actions, so they are kept apart from window.calls.
    window.hitAreas = [];
    if (!desktop) return;
    window.testState = {settings:{version:1,corner:'bottom-right',reducedMotion:false,quietHours:{enabled:true,startMinutes:1320,endMinutes:480},breaks:{enabled:false,intervalMinutes:50,durationSeconds:120,snoozeMinutes:5},eyes:{enabled:false,intervalMinutes:20,durationSeconds:20,snoozeMinutes:5},water:{enabled:false,intervalMinutes:60,durationSeconds:0,snoozeMinutes:5},posture:{enabled:false,dwellSeconds:20,cooldownMinutes:5,snoozeMinutes:5}},activitySupported:true,pausedRemainingSeconds:null,nextDue:[],prompt:prompt || null,motion:{status:'disabled',calibrated:false,relativePitchDegrees:null,relativeRollDegrees:null,stable:false},error:null};
    window.testState.calendar = calendar || {status:'disabled',calendars:[],selectedEvent:null,preview:false};
    window.testState.settings.meetings={enabled:false,allCalendars:true,calendarIds:[],offerRecording:false};
    window.__TAURI__ = {event:{listen:async(_name,handler)=>{if(companion)throw new Error('Companion must not request broad event access');window.nativeEvent=handler;return ()=>{};}},core:{invoke:async(command,args)=>{
      if (command === 'ergonomics_companion_hit_areas') { window.hitAreas.push(args); return null; }
      window.calls.push({command,args});
      if (window.failNext) { window.failNext=false; throw new Error('secret native detail'); }
      if (command === 'ergonomics_update_settings') window.testState.settings = structuredClone(args.settings);
      if (command === 'ergonomics_reminder_action') {
        if (args.action === 'pause' && args.reminderId !== '') throw new Error('pause requires an empty reminder ID');
        if (args.action === 'pause') window.testState.pausedRemainingSeconds = 3600;
        if (args.action === 'resume') window.testState.pausedRemainingSeconds = null;
        if (args.action === 'start') window.testState.prompt.phase = 'active';
        if (['done','dismiss','close-preview','snooze'].includes(args.action)) window.testState.prompt = null;
      }
      // Like the native side: enable and disable change the saved switch; calibrate only measures a new baseline.
      if (command === 'ergonomics_motion_action' && args.action === 'calibrate') window.testState.motion.status='calibrating';
      else if (command === 'ergonomics_motion_action') {window.testState.settings.posture.enabled=args.action === 'enable';window.testState.motion.status=args.action === 'enable'?'calibrating':'disabled';}
      return structuredClone(window.testState);
    }}};
  },{desktop:options.desktop !== false,prompt:options.prompt,companion:Boolean(options.companion),calendar:options.calendar});
  if (options.failStart) await page.evaluate(()=>{window.failNext=true;});
  if (!options.companion) await page.addScriptTag({content:outcome});
  await page.addScriptTag({content:options.companion ? companion : workbench});
  if (options.withDock) await page.addScriptTag({content:actionDock});
}

test('browser fallback cannot save or start sensing',async({page})=>{
  await mount(page,{desktop:false});
  await expect(page.locator('#ergonomics-availability')).toContainText('Desktop only');
  await expect(page.locator('[data-setting="eyes.enabled"]')).toBeDisabled();
  await expect(page.locator('[data-setting="water.intervalMinutes"]')).toBeDisabled();
  await expect(page.locator('#ergonomics-posture-toggle')).toBeDisabled();
  await expect(page.locator('#ergonomics-try')).toBeDisabled();
  await expect(page.locator('#ergonomics-pause')).toBeDisabled();
  expect(await page.evaluate(()=>window.calls)).toEqual([]);
});

test('calendar selection persists only deliberate changes, permission failures stay actionable',async({page})=>{
  await mount(page,{calendar:{status:'allowed',calendars:[{id:'work',title:'Work'},{id:'personal',title:'Personal <script>'}],selectedEvent:null,preview:false}});
  const scope = page.locator('[data-calendar-scope]');
  await expect(scope).toHaveValue('all');
  await expect(page.locator('#ergonomics-calendar-list')).toBeHidden();
  await page.locator('[data-setting="water.intervalMinutes"]').selectOption('90');
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.water.intervalMinutes)).toBe(90);
  expect(await page.evaluate(()=>window.testState.settings.meetings.allCalendars)).toBe(true);
  await scope.selectOption('chosen');
  await expect(page.locator('#ergonomics-calendar-list')).toBeVisible();
  await expect(page.locator('#ergonomics-calendar-list')).toContainText('Personal <script>');
  await expect(page.locator('[data-calendar-id="work"]')).toBeChecked();
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.meetings)).toEqual({enabled:false,allCalendars:false,calendarIds:['work','personal'],offerRecording:false});
  await page.locator('[data-calendar-id="personal"]').uncheck();
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.meetings)).toEqual({enabled:false,allCalendars:false,calendarIds:['work'],offerRecording:false});
  await page.evaluate(()=>{window.testState.calendar.status='denied';window.nativeEvent({payload:structuredClone(window.testState)});});
  const privacy = page.getByRole('button',{name:'Open Privacy settings'});
  await expect(privacy).toBeVisible();
  await expect(privacy).toHaveClass(/ok-text-link/);
  await expect(page.locator('#ergonomics-calendar-status')).toHaveText('Calendar access is off.');
  await privacy.click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_calendar_action',args:{action:'privacy'}});
});

test('calendar list shows a count, a loading state and an Open in Calendar row action',async({page})=>{
  await mount(page,{calendar:{status:'refreshing',calendars:[],selectedEvent:null,preview:false}});
  await page.locator('[data-calendar-scope]').selectOption('chosen');
  await expect(page.locator('#ergonomics-calendar-loading')).toBeVisible();
  await expect(page.locator('#ergonomics-calendar-loading')).toContainText('Loading your calendars');
  await page.evaluate(()=>{window.testState.calendar={status:'allowed',calendars:[{id:'work',title:'Work'},{id:'family',title:'Family'}],selectedEvent:null,preview:false};window.nativeEvent({payload:structuredClone(window.testState)});});
  await expect(page.locator('#ergonomics-calendar-loading')).toBeHidden();
  await expect(page.locator('#ergonomics-calendar-count')).toHaveText('0 of 2 selected');
  await page.locator('[data-calendar-id="family"]').check();
  await expect(page.locator('#ergonomics-calendar-count')).toHaveText('1 of 2 selected');
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.meetings.calendarIds)).toEqual(['family']);
  await page.getByRole('button',{name:'Open Work in Calendar'}).click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_calendar_action',args:{action:'open'}});
  expect(await countedButtons(page)).toBe(0);
});

test('a meeting bubble and mascot fade in from 30 to 5 minutes out and stay at full strength after',async({page})=>{
  const start=Math.floor(Date.now()/1000)+1200;
  const calendar={status:'allowed',calendars:[],selectedEvent:{id:'meeting-1',title:'Design review',calendarTitle:'Work',start},preview:false};
  const opacityAt=async seconds=>{
    await page.evaluate(seconds=>{window.testState.prompt={id:'meeting-1',kind:'meeting',phase:'ready',remainingSeconds:seconds,preview:false};document.dispatchEvent(new Event('visibilitychange'));},seconds);
    await expect(page.locator('#companion-countdown')).toContainText(`${Math.floor(seconds/60)}:`);
    return page.locator('#ergonomics-companion').evaluate(el=>parseFloat(el.style.opacity));
  };
  await mount(page,{companion:true,prompt:{id:'meeting-1',kind:'meeting',phase:'ready',remainingSeconds:1740,preview:false},calendar});
  await expect(page.locator('#companion-title')).toHaveText('Design review');
  expect(await page.locator('#ergonomics-companion').evaluate(el=>parseFloat(el.style.opacity))).toBeCloseTo(0.04,2);
  expect(await opacityAt(1500)).toBeCloseTo(0.2,2);
  expect(await opacityAt(900)).toBeCloseTo(0.6,2);
  expect(await opacityAt(300)).toBe(1);
  expect(await opacityAt(120)).toBe(1);
  await page.evaluate(()=>{window.testState.prompt={id:'meeting-1',kind:'meeting',phase:'starting',remainingSeconds:0,preview:false};document.dispatchEvent(new Event('visibilitychange'));});
  await expect.poll(()=>page.locator('#ergonomics-companion').evaluate(el=>el.style.opacity)).toBe('1');
});

// Rust now presents every wellness teaser as the pill (next test); this covers the card's fade when a teaser arrives
// without that presentation, the fallback the page keeps.
test('fallback: a wellness teaser without the pill presentation fades in over two minutes with only a fully visible close button, and a preview fades in over a few seconds',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'teaser-water',kind:'water',phase:'teaser',remainingSeconds:60,preview:false}});
  await expect(page.locator('#companion-title')).toHaveText('Time for a sip?');
  expect(await page.locator('#ergonomics-companion').evaluate(el=>parseFloat(el.style.opacity))).toBeCloseTo(0.5,2);
  // The close button is outside the fading area, so it is never faded.
  await expect(page.locator('body button:visible')).toHaveCount(1);
  await expect(page.locator('#companion-close')).toBeVisible();
  expect(await page.locator('#companion-close').evaluate(el=>getComputedStyle(el).opacity)).toBe('1');
  await expect(page.locator('#companion-countdown')).toHaveText('');
  await page.locator('#companion-close').click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'teaser-water',action:'dismiss'}});
  await page.evaluate(()=>{window.testState.prompt={id:'teaser-water',kind:'water',phase:'teaser',remainingSeconds:6,preview:false};document.dispatchEvent(new Event('visibilitychange'));});
  await expect.poll(()=>page.locator('#ergonomics-companion').evaluate(el=>parseFloat(el.style.opacity))).toBeCloseTo(0.95,2);
  // The real reminder takes over at full strength with its buttons back.
  await page.evaluate(()=>{window.testState.prompt={id:'water-real',kind:'water',phase:'ready',remainingSeconds:null,preview:false};document.dispatchEvent(new Event('visibilitychange'));});
  await expect(page.getByRole('button',{name:'Close reminder'})).toBeVisible();
  expect(await page.locator('#ergonomics-companion').evaluate(el=>parseFloat(el.style.opacity))).toBe(1);
});

test('the warning before a break is a small pill with a countdown, only the pill takes clicks, and ✕ skips it',async({page})=>{
  // The native window for the pill is 320 x 64 pt under the menu bar (PILL_WINDOW_WIDTH and PILL_WINDOW_HEIGHT).
  await page.setViewportSize({width:320,height:64});
  await mount(page,{companion:true,prompt:{id:'teaser-break',kind:'break',phase:'teaser',remainingSeconds:102,preview:false}});
  await page.evaluate(()=>{window.testState.presentation='pill';document.dispatchEvent(new Event('visibilitychange'));});
  const pill = page.locator('#companion-upnext');
  await expect(pill).toBeVisible();
  await expect(pill).toHaveText(/Stretch break\s+in\s+1:42/);
  // A screen reader hears it once when it appears, from a live region that is always in the page.
  await expect(page.locator('#companion-upnext-announce')).toHaveText('Reminder: Stretch break in 2 min');
  // Nothing of the card shows: no dim, no mascot, no card close button. The pill's ✕ is the only control
  // (an icon close, not one of the three counted buttons).
  await expect(page.locator('#ergonomics-companion')).toBeHidden();
  await expect(page.locator('#companion-close')).toBeHidden();
  await expect(page.locator('body button:visible')).toHaveCount(1);
  // The pill fits its window, and it is the only click area (the rest of the window passes clicks through).
  const box = await pill.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x+box.width).toBeLessThanOrEqual(320);
  // The pill and its shadow (16 px below it) stay inside the window, so the shadow is never cut off.
  expect(box.y+box.height+16).toBeLessThanOrEqual(64);
  await expect.poll(()=>page.evaluate(()=>window.hitAreas.at(-1)?.rects?.length ?? 0)).toBe(1);
  const rect = await page.evaluate(()=>window.hitAreas.at(-1).rects[0]);
  for (const [key,value] of [['x',box.x],['y',box.y],['width',box.width],['height',box.height]]) expect(rect[key]).toBeCloseTo(value,0);
  // It counts down with the native state, with the right name for each reminder.
  for (const [kind,name,seconds,text] of [['eyes','Eye rest',9,'0:09'],['water','Water break',60,'1:00']]) {
    await page.evaluate(({kind,seconds})=>{window.testState.prompt={id:`teaser-${kind}`,kind,phase:'teaser',remainingSeconds:seconds,preview:false};document.dispatchEvent(new Event('visibilitychange'));},{kind,seconds});
    await expect(pill).toHaveText(new RegExp(`${name}\\s+in\\s+${text}`));
  }
  // Each kind keeps its card's colour: Eye rest takes the accent, not Stretch break's green.
  const dot = kind => page.evaluate(kind=>{document.querySelector('#companion-upnext').dataset.kind=kind;return getComputedStyle(document.querySelector('.upnext-dot'),'::after').backgroundColor;},kind);
  const [eyes,stretch] = [await dot('eyes'), await dot('break')];
  expect(eyes).not.toBe(stretch);
  await page.evaluate(()=>{document.querySelector('#companion-upnext').dataset.kind='water';});
  // A ✕ that fails says so on the pill, where it can be seen (the card's feedback line is hidden with the card).
  // Set and clicked in one step, so the page's once-a-second refresh cannot take the failure first.
  await page.evaluate(()=>{window.failNext=true;document.querySelector('#companion-upnext-close').click();});
  await expect(page.locator('#companion-upnext-note')).toHaveText('Could not skip. Try again.');
  await expect(pill).toBeVisible();
  // The note is for a few seconds (PILL_NOTE_MS, 4 s): the countdown comes back on a later refresh.
  await expect(page.locator('#companion-upnext-note')).toBeHidden({timeout:7000});
  await expect(pill).toHaveText(/Water break\s+in\s+1:00/);
  // The note belongs to the reminder that failed: a skip fails, then the next pill shows its own countdown.
  await page.evaluate(()=>{window.failNext=true;document.querySelector('#companion-upnext-close').click();});
  await expect(page.locator('#companion-upnext-note')).toHaveText('Could not skip. Try again.');
  await page.evaluate(()=>{window.testState.prompt={id:'teaser-eyes',kind:'eyes',phase:'teaser',remainingSeconds:30,preview:false};document.dispatchEvent(new Event('visibilitychange'));});
  await expect(pill).toHaveText(/Eye rest\s+in\s+0:30/);
  await expect(page.locator('#companion-upnext-note')).toBeHidden();
  await page.evaluate(()=>{window.testState.prompt={id:'teaser-water',kind:'water',phase:'teaser',remainingSeconds:60,preview:false};document.dispatchEvent(new Event('visibilitychange'));});
  // ✕ skips this one: the same dismiss as the fading card's ✕, so the next comes at its normal interval.
  await page.getByRole('button',{name:'Skip this reminder'}).click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'teaser-water',action:'dismiss'}});
  await expect(pill).toBeHidden();
  // When the reminder is due it takes its chosen style with its own buttons, and the pill is gone.
  await page.setViewportSize({width:380,height:240});
  await page.evaluate(()=>{window.testState.presentation='corner';window.testState.prompt={id:'water-real',kind:'water',phase:'ready',remainingSeconds:null,preview:false};document.dispatchEvent(new Event('visibilitychange'));});
  await expect(page.locator('#companion-primary')).toBeVisible();
  await expect(pill).toBeHidden();
  // The click areas follow: the card's bubble, close and mascot, not the pill's old box.
  await expect.poll(()=>page.evaluate(()=>window.hitAreas.at(-1)?.rects?.length ?? 0)).toBe(3);
  const cardAreas = await page.evaluate(()=>['.ergonomics-bubble','#companion-close','#companion-character'].map(selector=>{const b=document.querySelector(selector).getBoundingClientRect();return {x:b.left,y:b.top,width:b.width,height:b.height};}));
  const sentAreas = await page.evaluate(()=>window.hitAreas.at(-1).rects);
  sentAreas.forEach((rect,index)=>{ for (const key of ['x','y','width','height']) expect(rect[key]).toBeCloseTo(cardAreas[index][key],0); });
});

test('a preview starts transparent and fades in, and reduced motion shows it at once',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'preview-water',kind:'water',phase:'ready',remainingSeconds:null,preview:true}});
  await expect(page.locator('#companion-close')).toBeVisible();
  const fade=await page.locator('#ergonomics-companion').evaluate(el=>({transition:el.style.transition,opacity:parseFloat(getComputedStyle(el).opacity)}));
  expect(fade.transition).toContain('8s');
  expect(fade.opacity).toBeLessThan(0.9);
  await expect.poll(()=>page.locator('#ergonomics-companion').evaluate(el=>parseFloat(getComputedStyle(el).opacity)),{timeout:12000}).toBe(1);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.evaluate(()=>{window.testState.prompt={id:'preview-eyes',kind:'eyes',phase:'ready',remainingSeconds:20,preview:true};document.dispatchEvent(new Event('visibilitychange'));});
  await expect.poll(()=>page.locator('#ergonomics-companion').evaluate(el=>el.style.opacity)).toBe('1');
});

test('meeting mascot loops watch, pointing and wave stages with a readable countdown and hide action',async({page},testInfo)=>{
  await page.setViewportSize({width:300,height:460});
  const start=Math.floor(Date.now()/1000)+1200;
  const prompt={id:'meeting-1',kind:'meeting',phase:'ready',remainingSeconds:1200,preview:false};
  const calendar={status:'allowed',calendars:[],selectedEvent:{id:'meeting-1',title:'Design <review>',calendarTitle:'Work',start},preview:false};
  await mount(page,{companion:true,prompt,calendar});
  await expect(page.locator('#companion-title')).toHaveText('Design <review>');
  await expect(page.locator('#companion-countdown')).toHaveText('20:00');
  // Option A (mock meeting-reminder-layout, 2026-12-16): the countdown sits in the header row, beside the title.
  await expect(page.locator('#companion-clock-note')).toHaveText('to start');
  expect(await page.locator('#companion-countdown').evaluate(el=>parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(22);
  const rows=await page.evaluate(()=>({clock:document.getElementById('companion-countdown').getBoundingClientRect().top,title:document.getElementById('companion-title').getBoundingClientRect().bottom}));
  expect(rows.clock).toBeLessThan(rows.title);
  const frame=()=>page.locator('#companion-character').getAttribute('data-frame');
  await expect.poll(async()=>Number(await frame())).toBeGreaterThan(0);
  await page.screenshot({path:testInfo.outputPath('meeting-companion.png')});
  await page.waitForTimeout(2000);
  expect(Number(await frame())).toBeLessThan(8);
  await page.evaluate(()=>{window.testState.prompt.remainingSeconds=299;});
  await expect.poll(async()=>Number(await frame())).toBeGreaterThanOrEqual(8);
  expect(Number(await frame())).toBeLessThan(12);
  await page.evaluate(()=>{window.testState.prompt.phase='starting';window.testState.prompt.remainingSeconds=0;});
  await expect.poll(async()=>Number(await frame())).toBeGreaterThanOrEqual(12);
  await expect(page.locator('#companion-countdown')).toHaveText('Now');
  await expect(page.locator('#companion-clock-note')).toHaveText('starting');
  await expect(page.locator('#companion-copy')).toContainText('Work');
  await expect(page.locator('#companion-snooze')).toBeHidden();
  await page.getByRole('button',{name:'Hide this meeting',exact:true}).click();
  expect(await page.evaluate(()=>window.calls.find(c=>c.command==='ergonomics_reminder_action'))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'meeting-1',action:'done'}});
});

const meetingCalendar=(start)=>({status:'allowed',calendars:[],selectedEvent:{id:'meeting-1',title:'Weekly sync',calendarTitle:'Work',start},preview:false});
const lastAction=page=>page.evaluate(()=>window.calls.filter(c=>c.command==='ergonomics_reminder_action').at(-1));
const visibleButtons=page=>page.locator('body button:not([hidden])');

test('a meeting reminder opens the Calendar app and keeps Hide as a quiet link',async({page})=>{
  const start=Math.floor(Date.now()/1000)+240;
  await mount(page,{companion:true,prompt:{id:'meeting-1',kind:'meeting',phase:'ready',remainingSeconds:240,preview:false,recordOffer:false,callApp:null},calendar:meetingCalendar(start)});
  await expect(page.locator('#companion-primary')).toHaveText('Open Calendar');
  await expect(page.locator('#companion-later')).toHaveText('Hide this meeting');
  await expect(visibleButtons(page)).toHaveCount(3);
  await expectActionsFit(page);
  await page.locator('#companion-primary').click();
  expect(await lastAction(page)).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'meeting-1',action:'open-calendar'}});
});

test('a meeting that has started offers Record, and Not now only hides the reminder',async({page})=>{
  const start=Math.floor(Date.now()/1000);
  await mount(page,{companion:true,prompt:{id:'meeting-1',kind:'meeting',phase:'starting',remainingSeconds:0,preview:false,recordOffer:true,callApp:null},calendar:meetingCalendar(start)});
  await expect(page.locator('#companion-primary')).toHaveText('Record this meeting');
  await expect(page.locator('#companion-copy')).toContainText('Starting now');
  await expect(page.locator('#companion-detail')).toContainText('Record a transcript, or just coach your speaking?');
  await expect(page.locator('#companion-countdown')).toHaveText('');
  await expect(page.locator('#companion-clock')).toBeHidden();
  await expectActionsFit(page);
  await expect(page.locator('#companion-later')).toHaveText('Not now');
  await page.locator('#companion-primary').click();
  expect(await lastAction(page)).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'meeting-1',action:'record'}});
  await page.locator('#companion-later').click();
  expect(await lastAction(page)).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'meeting-1',action:'done'}});
});

test('an ad-hoc call names the app, offers Record, and close only dismisses it',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'call-1',kind:'call',phase:'ready',remainingSeconds:null,preview:false,recordOffer:true,callApp:'Zoom'}});
  await expect(page.locator('#companion-title')).toHaveText('Zoom call');
  await expect(page.locator('#companion-copy')).toContainText('Your microphone is in use by Zoom.');
  await expect(page.locator('#companion-primary')).toHaveText('Record this call');
  await expect(page.locator('#companion-snooze')).toBeHidden();
  await expect(page.locator('#companion-pause')).toBeHidden();
  await page.locator('#companion-close').click();
  expect(await lastAction(page)).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'call-1',action:'dismiss'}});
  await page.evaluate(()=>{window.testState.prompt={id:'call-2',kind:'call',phase:'ready',remainingSeconds:null,preview:false,recordOffer:true,callApp:null};document.dispatchEvent(new Event('visibilitychange'));});
  await expect(page.locator('#companion-title')).toHaveText('Call in progress');
  await expect(page.locator('#companion-copy')).toContainText('in use by a browser');
});

// The three actions of the approved prompt are Record, Coach me and Not now; Not now is a quiet link,
// so the card has two buttons. A third `.btn` or a hidden action must fail here.
const visibleActions=page=>page.locator('body .btn:not([hidden])').allInnerTexts();
// The reminder window is 380 x 240 pt (src-tauri/src/ergonomics.rs): every action must be visible without scrolling
// the card. Reported 2026-12-16: a meeting card scrolled and cut Open Calendar in half at this size.
async function expectActionsFit(page){
  await page.setViewportSize({width:380,height:240});
  const fit=await page.evaluate(()=>{
    const bubble=document.querySelector('.ergonomics-bubble');
    const bottoms=[...document.querySelectorAll('.ergonomics-actions > :not([hidden])')].map(node=>node.getBoundingClientRect().bottom);
    return {scrolls:bubble.scrollHeight>bubble.clientHeight+1,bottom:Math.max(...bottoms),height:window.innerHeight};
  });
  expect(fit.scrolls,'the reminder card scrolls').toBe(false);
  expect(fit.bottom).toBeLessThanOrEqual(fit.height);
}

test('a call offers Record, Coach me and Not now, all in view, with two buttons',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'call-1',kind:'call',phase:'ready',remainingSeconds:null,preview:false,recordOffer:true,callApp:'Zoom'}});
  expect(await visibleActions(page)).toEqual(['Record this call','Coach me']);
  await expect(page.locator('#companion-later')).toHaveText('Not now');
  await expect(page.locator('#companion-detail')).toContainText('Nothing is recorded unless you choose Record');
  await expectActionsFit(page);
  await page.locator('#companion-coach').click();
  expect(await lastAction(page)).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'call-1',action:'coach'}});
});

test('a started meeting offers Record, Coach me and Not now, all in view, with two buttons',async({page})=>{
  const start=Math.floor(Date.now()/1000);
  await mount(page,{companion:true,prompt:{id:'meeting-1',kind:'meeting',phase:'starting',remainingSeconds:0,preview:false,recordOffer:true,callApp:null},calendar:meetingCalendar(start)});
  expect(await visibleActions(page)).toEqual(['Record this meeting','Coach me']);
  await expect(page.locator('#companion-later')).toHaveText('Not now');
  await expectActionsFit(page);
  await page.locator('#companion-coach').click();
  expect(await lastAction(page)).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'meeting-1',action:'coach'}});
});

test('Coach me is not offered for a reminder that has no Record offer, a preview or a teaser',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'meeting-1',kind:'meeting',phase:'ready',remainingSeconds:240,preview:false,recordOffer:false,callApp:null},calendar:meetingCalendar(Math.floor(Date.now()/1000)+240)});
  await expect(page.locator('#companion-coach')).toBeHidden();
  await mount(page,{companion:true,prompt:{id:'preview',kind:'meeting',phase:'ready',remainingSeconds:12,preview:true,recordOffer:true},calendar:{status:'preview',calendars:[],selectedEvent:{id:'preview',title:'Sample',calendarTitle:'Sample',start:Math.floor(Date.now()/1000)},preview:true}});
  await expect(page.locator('#companion-coach')).toBeHidden();
  await mount(page,{companion:true,prompt:{id:'call-preview',kind:'call',phase:'ready',remainingSeconds:null,preview:true,recordOffer:true,callApp:'Zoom'}});
  await expect(page.locator('#companion-coach')).toBeHidden();
  await mount(page,{companion:true,prompt:{id:'teaser-1',kind:'call',phase:'teaser',remainingSeconds:null,preview:false,recordOffer:true,callApp:'Zoom'}});
  await expect(page.locator('#companion-coach')).toBeHidden();
});

test('a recording that cannot start shows the reason on the reminder',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'call-1',kind:'call',phase:'ready',remainingSeconds:null,preview:false,recordOffer:true,callApp:'Slack'}});
  // The native side rejects with a plain sentence, as Tauri does for an Err(String).
  await page.evaluate(()=>{const invoke=window.__TAURI__.core.invoke;window.__TAURI__.core.invoke=async(command,args)=>{if(args?.action==='record') throw 'Prepare the local speech model before recording a meeting';return invoke(command,args);};});
  await page.locator('#companion-primary').click();
  await expect(page.locator('#companion-feedback')).toHaveText('Prepare the local speech model before recording a meeting');
});

test('no pose draws the feet of the pose above it at the top of the mascot',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'preview',kind:'meeting',phase:'ready',remainingSeconds:12,preview:true},calendar:{status:'preview',calendars:[],selectedEvent:{id:'preview',title:'Sample meeting',calendarTitle:'Sample',start:Math.floor(Date.now()/1000)+12},preview:true}});
  // Poses in the lower rows sit under another pose; watch every frame the preview plays.
  const worst=await page.locator('#companion-character').evaluate(canvas=>new Promise(resolve=>{
    const context=canvas.getContext('2d');
    const framesSeen=new Set();
    let worstRow=0;
    const sample=()=>{
      framesSeen.add(canvas.dataset.frame);
      const opaque=context.getImageData(0,0,400,16).data.filter((value,index)=>index%4===3&&value>0).length;
      worstRow=Math.max(worstRow,opaque);
      if (framesSeen.size>=16||performance.now()>8000) resolve({worstRow,frames:framesSeen.size});
      else setTimeout(sample,40);
    };
    sample();
  }));
  expect(worst.frames).toBeGreaterThanOrEqual(12);
  expect(worst.worstRow).toBe(0);
});

test('meeting preview shows all poses and reduced motion freezes its character',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'preview',kind:'meeting',phase:'ready',remainingSeconds:12,preview:true},calendar:{status:'preview',calendars:[],selectedEvent:{id:'preview',title:'Sample meeting',calendarTitle:'Sample',start:Math.floor(Date.now()/1000)+12},preview:true}});
  await expect(page.getByRole('button',{name:'Close reminder',exact:true})).toHaveCount(1);
  expect(await page.locator('body button:not(.ergonomics-link):not(.ergonomics-row-action):visible').count()).toBeLessThanOrEqual(3);
  const seen=new Set();
  await expect.poll(async()=>{seen.add(Math.floor(Number(await page.locator('#companion-character').getAttribute('data-frame'))/4));return seen.size;},{timeout:6000,intervals:[100]}).toBe(4);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(page.locator('#companion-character')).toHaveAttribute('data-frame','0');
  await page.waitForTimeout(500);
  await expect(page.locator('#companion-character')).toHaveAttribute('data-frame','0');
  await page.getByRole('button',{name:'Close reminder',exact:true}).click();
  expect(await page.evaluate(()=>window.calls.find(c=>c.command==='ergonomics_reminder_action'))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'',action:'close-preview'}});
});

test('each change autosaves a complete snapshot through the schema check, and custom values round-trip',async({page})=>{
  await mount(page);
  const water = page.locator('[data-setting="water.intervalMinutes"]');
  await expect(water).toHaveValue('60');
  await expect(water.locator('option:checked')).toHaveText('1 hour');
  await expect(page.locator('#ergonomics-availability')).toBeHidden();
  await page.evaluate(()=>{window.testState.activitySupported=false;window.nativeEvent({payload:structuredClone(window.testState)});});
  await expect(page.locator('#ergonomics-availability')).toContainText('supported on macOS only');
  await page.evaluate(()=>{window.testState.activitySupported=true;window.nativeEvent({payload:structuredClone(window.testState)});});
  await water.selectOption('90');
  await expect(page.locator('#ergonomics-status')).toHaveText('Saved.');
  await expect(page.locator('#ergonomics-status')).toHaveAttribute('data-state','success');
  await expect(page.locator('#ergonomics-status')).toHaveAttribute('role','status');
  const save = await page.evaluate(()=>window.calls.find(item=>item.command==='ergonomics_update_settings'));
  expect(save.args.settings.water).toEqual({enabled:false,intervalMinutes:90,durationSeconds:0,snoozeMinutes:5});
  expect(Object.keys(save.args)).toEqual(['settings']);
  // A switch applies at once, and its row stops looking off.
  await expect(page.locator('#ergonomics-row-eyes')).toHaveClass(/\boff\b/);
  await page.locator('[data-setting="eyes.enabled"]').check();
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.eyes.enabled)).toBe(true);
  await expect(page.locator('#ergonomics-row-eyes')).not.toHaveClass(/\boff\b/);
  // A stored value off the step list shows as Custom and survives a save of something else.
  await page.evaluate(()=>{window.testState.settings.breaks.intervalMinutes=37;window.testState.settings.breaks.durationSeconds=45;window.nativeEvent({payload:structuredClone(window.testState)});});
  const breakInterval = page.locator('[data-setting="breaks.intervalMinutes"]');
  await expect(breakInterval).toHaveValue('37');
  await expect(breakInterval.locator('option:checked')).toHaveText('Custom: 37 min');
  await expect(page.locator('[data-setting="breaks.durationSeconds"] option:checked')).toHaveText('Custom: 45 s');
  await page.locator('[data-setting="reducedMotion"]').check();
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.reducedMotion)).toBe(true);
  expect(await page.evaluate(()=>window.testState.settings.breaks)).toEqual({enabled:false,intervalMinutes:37,durationSeconds:45,snoozeMinutes:5});
  // Picking a step moves off the custom value; the custom entry then leaves the menu.
  await breakInterval.selectOption('45');
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.breaks.intervalMinutes)).toBe(45);
  await expect(breakInterval.locator('option', {hasText:'Custom'})).toHaveCount(0);
  // Snooze has no field on this page; the stored value is kept.
  expect(await page.evaluate(()=>window.calls.filter(item=>item.command==='ergonomics_update_settings').every(item=>item.args.settings.eyes.snoozeMinutes===5))).toBe(true);
});

test('a failed save puts the saved value back and hides raw errors; head angle uses the explicit sensing action',async({page})=>{
  await mount(page);
  const interval = page.locator('[data-setting="breaks.intervalMinutes"]');
  await page.evaluate(()=>window.failNext=true);
  await interval.selectOption('90');
  await expect(page.locator('#ergonomics-status')).toContainText('Could not save that change.');
  await expect(page.locator('#ergonomics-status')).toContainText('Your other settings are unchanged');
  await expect(page.locator('#ergonomics-status')).not.toContainText('secret');
  await expect(interval).toHaveValue('50');
  // A settings page reports inline; it never opens the error dialog.
  await expect(page.locator('#ok-error-dialog[open]')).toHaveCount(0);
  // Invalid input never reaches the native side: equal quiet-hours times are refused and put back.
  const before = await page.evaluate(()=>window.calls.length);
  await page.locator('[data-time="startMinutes"]').selectOption('480');
  await expect(page.locator('#ergonomics-status')).toHaveText('Quiet hours need different start and end times.');
  await expect(page.locator('[data-time="startMinutes"]')).toHaveValue('1320');
  expect(await page.evaluate(()=>window.calls.length)).toBe(before);
  // Quiet hours across midnight save as stored minutes.
  await page.locator('[data-time="startMinutes"]').selectOption('1410');
  await page.locator('[data-time="endMinutes"]').selectOption('390');
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.quietHours)).toEqual({enabled:true,startMinutes:1410,endMinutes:390});
  await expect(page.locator('[data-time="startMinutes"] option:checked')).toHaveText('11:30 PM');
  // Head angle: the switch calls the explicit sensing action, never a settings save of posture.enabled.
  await page.locator('#ergonomics-posture-toggle').check();
  await expect(page.locator('#ergonomics-motion-status')).toContainText('baseline is measured');
  await expect(page.locator('[data-setting="posture.enabled"]')).toHaveCount(0);
  const calls = await page.evaluate(()=>window.calls);
  expect(calls.filter(item=>item.command==='ergonomics_motion_action')).toEqual([{command:'ergonomics_motion_action',args:{action:'enable'}}]);
  await page.evaluate(()=>{window.testState.motion.status='ready';window.nativeEvent({payload:structuredClone(window.testState)});});
  await expect(page.locator('#ergonomics-motion-status')).toHaveText('Calibrated ·');
  await page.getByRole('button',{name:'Recalibrate'}).click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_motion_action',args:{action:'calibrate'}});
  await page.locator('#ergonomics-posture-toggle').uncheck();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_motion_action',args:{action:'disable'}});
  await expect(page.getByRole('button',{name:'Recalibrate'})).toBeHidden();
  // Macs or AirPods that cannot sense head angle say so.
  await page.evaluate(()=>{window.testState.motion.status='unavailable';window.nativeEvent({payload:structuredClone(window.testState)});});
  await expect(page.locator('#ergonomics-motion-status')).toContainText('Needs AirPods Pro');
  await expect(page.locator('#ergonomics-posture-toggle')).not.toBeChecked();
});

test('companion actions use the current prompt identity and native countdown phase',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'reminder-1',kind:'eyes',phase:'ready',remainingSeconds:20,preview:false}});
  await expect(page.locator('#companion-primary')).toHaveText('Start eye rest');
  await page.locator('#companion-primary').click();
  // The countdown has no End early button; the close button is the way out.
  await expect(page.locator('#companion-primary')).toBeHidden();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'reminder-1',action:'start'}});
  await page.locator('#companion-close').click();
  await expect(page.locator('#ergonomics-companion')).toBeHidden();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'reminder-1',action:'dismiss'}});
});

test('Pause all uses the native global-action contract with an empty reminder ID',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'reminder-pause',kind:'water',phase:'ready',remainingSeconds:null,preview:false}});
  await expect(page.locator('#companion-pause')).toBeHidden();
  await page.locator('#companion-more').click();
  await expect(page.locator('#companion-more')).toHaveAttribute('aria-expanded','true');
  await page.locator('#companion-pause').click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'',action:'pause'}});
  await expect(page.locator('#companion-feedback')).not.toContainText('Could not update');
});

test('preview closes without acknowledging a reminder and all four corner states apply',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'preview-1',kind:'water',phase:'ready',remainingSeconds:null,preview:true}});
  for (const corner of ['top-left','top-right','bottom-left','bottom-right']) {
    await page.evaluate(corner=>{window.testState.settings.corner=corner;document.dispatchEvent(new Event('visibilitychange'));},corner);
    await expect(page.locator('#ergonomics-companion')).toHaveAttribute('data-corner',corner);
  }
  await expect(page.locator('#companion-snooze')).toBeHidden();
  await page.locator('#companion-primary').click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'',action:'close-preview'}});
});

test('an eye-rest preview has an explicit Close button and at most three buttons',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'preview-2',kind:'eyes',phase:'ready',remainingSeconds:null,preview:true}});
  await expect(page.locator('#companion-close')).toBeVisible();
  await expect(page.locator('#companion-pause')).toBeHidden();
  expect(await page.locator('body button:not(.ergonomics-link):not(.ergonomics-row-action):visible').count()).toBeLessThanOrEqual(3);
  await page.locator('#companion-close').click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'',action:'close-preview'}});
});

test('the close button dismisses a live reminder without snoozing, and Escape does the same',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'live-1',kind:'water',phase:'ready',remainingSeconds:null,preview:false}});
  await expect(page.locator('#companion-close')).toBeVisible();
  const box = await page.locator('#companion-close').boundingBox();
  const bubble = await page.locator('.ergonomics-bubble').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(bubble.x + bubble.width);
  expect(box.y).toBeGreaterThanOrEqual(bubble.y);
  expect(await page.locator('body button:not(.ergonomics-link):not(.ergonomics-row-action):visible').count()).toBe(3);
  // Pause all is tucked into the ⋯ menu, which is a row action rather than a counted button.
  await expect(page.locator('#companion-pause')).toBeHidden();
  await expect(page.locator('#companion-more')).toHaveClass(/ergonomics-row-action/);
  await page.locator('#companion-close').click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'live-1',action:'dismiss'}});
  await expect(page.locator('#ergonomics-companion')).toBeHidden();
  await page.evaluate(()=>{window.testState.prompt={id:'live-2',kind:'water',phase:'ready',remainingSeconds:null,preview:false};document.dispatchEvent(new Event('visibilitychange'));});
  await expect(page.locator('#ergonomics-companion')).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'live-2',action:'dismiss'}});
});

test('closing a meeting reminder hides that meeting through the native done action',async({page})=>{
  const start = Math.floor(Date.now()/1000)+600;
  await mount(page,{companion:true,prompt:{id:'meeting-live',kind:'meeting',phase:'ready',remainingSeconds:600,preview:false},calendar:{status:'allowed',calendars:[],selectedEvent:{id:'e1',title:'Standup',calendarTitle:'Work',start},preview:false}});
  await page.locator('#companion-close').click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'meeting-live',action:'done'}});
});

test('an eye rest in progress animates poses that match each exercise instruction',async({page})=>{
  await page.setViewportSize({width:300,height:460});
  await page.clock.install();
  await mount(page,{companion:true,prompt:{id:'eyes-1',kind:'eyes',phase:'active',remainingSeconds:20,preview:false}});
  await page.clock.runFor(1000);
  await expect(page.locator('#companion-title')).toHaveText('Rest your eyes');
  await expect(page.locator('#companion-cue')).toHaveText('Look far away');
  await expect(page.locator('#companion-copy')).toContainText('20 feet');
  await expect(page.locator('#companion-countdown')).toContainText('step 1 of 3');
  await expect(page.locator('#companion-dots i')).toHaveCount(3);
  await expect(page.locator('#companion-dots i.on')).toHaveCount(1);
  const frame = () => page.locator('#companion-character').getAttribute('data-frame');
  const expectFrameIn = allowed => expect.poll(async()=>allowed.includes(Number(await frame()))).toBe(true);
  const observeFrames = () => page.evaluate(()=>{
    window.eyeExerciseFrames=[Number(document.querySelector('#companion-character').dataset.frame)];
    const character=document.querySelector('#companion-character');
    window.eyeExerciseObserver=new MutationObserver(()=>window.eyeExerciseFrames.push(Number(character.dataset.frame)));
    window.eyeExerciseObserver.observe(character,{attributes:true,attributeFilter:['data-frame']});
  });
  const expectObservedFrames = async expected => {
    const observed=await page.evaluate(()=>[...new Set(window.eyeExerciseFrames)]);
    for (const expectedFrame of expected) expect(observed).toContain(expectedFrame);
  };
  const first = await frame();
  await expectFrameIn([2,3,4,5,6,7]);
  await page.clock.runFor(1500);
  expect(await frame()).not.toBe(first);
  await observeFrames();
  // 20 s shared by three steps is about 6.7 s each.
  await page.clock.runFor(5000);
  await expect(page.locator('#companion-cue')).toHaveText('Blink slowly');
  await expect(page.locator('#companion-countdown')).toContainText('step 2 of 3');
  await page.evaluate(()=>{window.eyeExerciseFrames=[];});
  await page.clock.runFor(4000);
  await expectObservedFrames([8,9]);

  await page.clock.runFor(3000);
  await expect(page.locator('#companion-cue')).toHaveText('Look side to side');
  await expect(page.locator('#companion-countdown')).toContainText('step 3 of 3');
  await page.evaluate(()=>{window.eyeExerciseFrames=[];});
  await page.clock.runFor(3000);
  await expectObservedFrames([2,3,4,5,6,7]);

  await page.clock.runFor(3500);
  await expect(page.locator('#companion-cue')).toHaveText('Look far away');
  await expect(page.locator('#companion-countdown')).toContainText('step 1 of 3');
  await expect(page.locator('#companion-announcement')).toContainText('Step 1 of 3: Look far away');
  expect(await page.locator('body button:not(.ergonomics-link):not(.ergonomics-row-action):visible').count()).toBe(2);
  expect(await page.locator('.ergonomics-bubble').evaluate(node=>node.scrollHeight-node.clientHeight)).toBeLessThanOrEqual(0);
});

test('the eye exercises start only once the rest is active',async({page})=>{
  await page.clock.install();
  await mount(page,{companion:true,prompt:{id:'eyes-2',kind:'eyes',phase:'ready',remainingSeconds:20,preview:false}});
  await page.clock.runFor(1000);
  await expect(page.locator('#companion-title')).toHaveText('Give your eyes a little rest?');
  await expect(page.locator('#companion-cue')).toBeHidden();
  await page.locator('#companion-primary').click();
  await page.clock.runFor(1000);
  await expect(page.locator('#companion-title')).toHaveText('Rest your eyes');
  await expect(page.locator('#companion-cue')).toHaveText('Look far away');
});

test('approved sprite sheets decode, loop without stopping, and reduced motion renders a still frame',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'animation-water',kind:'water',phase:'ready',remainingSeconds:null,preview:true}});
  const character = page.locator('#companion-character');
  await page.evaluate(()=>{
    const canvas=document.getElementById('companion-character');
    window.frameLog=[canvas.dataset.frame];
    new MutationObserver(()=>window.frameLog.push(canvas.dataset.frame)).observe(canvas,{attributes:true,attributeFilter:['data-frame']});
  });
  await expect(character).toHaveAttribute('data-frame',/^(?:[1-9]|1[0-5])$/);
  // The last frame is shown, then the animation starts over instead of holding it.
  await page.waitForFunction(()=>{
    const log=window.frameLog,last=log.indexOf('15');
    if (last < 0) return false;
    const wrap=log.indexOf('0',last);
    return wrap > last && log.slice(wrap).includes('3');
  },null,{timeout:10000});
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(character).toHaveAttribute('data-frame','0');
  for (const kind of ['break','eyes']) {
    await page.evaluate(kind=>{window.testState.prompt={id:`animation-${kind}`,kind,phase:'ready',remainingSeconds:20,preview:true};document.dispatchEvent(new Event('visibilitychange'));},kind);
    await expect(character).toHaveAttribute('data-frame','0');
    await expect(page.locator('#companion-feedback')).not.toContainText('unavailable');
    await expect(character).toHaveAttribute('aria-label',kind==='break'?/stretches/:/blinks/);
    await page.waitForFunction(()=>{
      const pixels = document.getElementById('companion-character').getContext('2d').getImageData(0,0,400,400).data;
      return pixels.some((value,index)=>index%4===3 && value>0);
    });
  }
});

test('all companion controls fit the native window at every corner and reminder phase',async({page})=>{
  await page.setViewportSize({width:300,height:460});
  await mount(page,{companion:true,prompt:{id:'fit-water',kind:'water',phase:'ready',remainingSeconds:null,preview:false}});
  const scenarios = [
    ['water','ready'],['break','ready'],['eyes','ready'],['eyes','active'],['break','active'],['break','complete'],['posture','ready'],
  ];
  for (const [kind,phase] of scenarios) for (const corner of ['top-left','top-right','bottom-left','bottom-right']) {
    await page.evaluate(({kind,phase,corner})=>{
      window.testState.prompt={id:`fit-${kind}-${phase}`,kind,phase,remainingSeconds:phase==='active'?42:null,preview:false};
      window.testState.settings.corner=corner;
      document.dispatchEvent(new Event('visibilitychange'));
    },{kind,phase,corner});
    await expect(page.locator('#ergonomics-companion')).toHaveAttribute('data-corner',corner);
    const bounds = await page.locator('#companion-primary,#companion-snooze,#companion-more').evaluateAll(elements=>elements.filter(el=>!el.hidden).map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom};}));
    for (const rect of bounds) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(300);
      expect(rect.bottom).toBeLessThanOrEqual(460);
    }
  }
});

test('a break in progress loops a guided stretch routine with a named step, dots and three buttons',async({page})=>{
  await page.setViewportSize({width:300,height:460});
  await page.clock.install();
  await mount(page,{companion:true,prompt:{id:'break-1',kind:'break',phase:'active',remainingSeconds:100,preview:false}});
  await page.clock.runFor(1000);
  await expect(page.locator('#companion-title')).toHaveText('Follow me!');
  await expect(page.locator('#companion-cue')).toHaveText('Reach up high');
  await expect(page.locator('#companion-countdown')).toContainText('step 1 of 4');
  await expect(page.locator('#companion-dots i')).toHaveCount(4);
  await expect(page.locator('#companion-dots i.on')).toHaveCount(1);
  const frame = () => page.locator('#companion-character').getAttribute('data-frame');
  const first = await frame();
  await page.clock.runFor(1000);
  expect(await frame()).not.toBe(first);
  for (const [seconds,cue,step] of [[20,'Lean to the left',2],[20,'Lean to the right',3],[20,'Roll your shoulders',4],[20,'Reach up high',1]]) {
    await page.clock.runFor(seconds*1000);
    await expect(page.locator('#companion-cue')).toHaveText(cue);
    await expect(page.locator('#companion-countdown')).toContainText(`step ${step} of 4`);
  }
  await expect(page.locator('#companion-announcement')).toContainText('Step 1 of 4: Reach up high');
  expect(await page.locator('body button:not(.ergonomics-link):not(.ergonomics-row-action):visible').count()).toBe(2);
  expect(await page.locator('.ergonomics-bubble').evaluate(node=>node.scrollHeight-node.clientHeight)).toBeLessThanOrEqual(0);
});

test('reduced motion keeps one still pose per stretch step',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.clock.install();
  await mount(page,{companion:true,prompt:{id:'break-2',kind:'break',phase:'active',remainingSeconds:100,preview:false}});
  await page.clock.runFor(1000);
  await expect(page.locator('#companion-cue')).toHaveText('Reach up high');
  const first = await page.locator('#companion-character').getAttribute('data-frame');
  await page.clock.runFor(1500);
  expect(await page.locator('#companion-character').getAttribute('data-frame')).toBe(first);
  await page.clock.runFor(20000);
  await expect(page.locator('#companion-cue')).toHaveText('Lean to the left');
});

test('the routine starts only once the break is active and stops when it ends',async({page})=>{
  await page.clock.install();
  await mount(page,{companion:true,prompt:{id:'break-3',kind:'break',phase:'ready',remainingSeconds:120,preview:false}});
  await page.clock.runFor(1000);
  await expect(page.locator('#companion-title')).toHaveText('A little stretch?');
  await expect(page.locator('#companion-cue')).toBeHidden();
  await page.locator('#companion-primary').click();
  await page.clock.runFor(1000);
  await expect(page.locator('#companion-title')).toHaveText('Follow me!');
  await page.evaluate(()=>{window.testState.prompt.phase='complete';});
  await page.clock.runFor(1500);
  await expect(page.locator('#companion-title')).toHaveText('A little refreshed?');
  await expect(page.locator('#companion-cue')).toBeHidden();
});

test('companion controls follow a predictable keyboard focus order',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'keyboard-water',kind:'water',phase:'ready',remainingSeconds:null,preview:false}});
  // WebKit on macOS skips buttons on a plain Tab unless Full Keyboard Access is on (the app's WKWebView too, in 1.0.190 as
  // now); ⌥Tab reaches every control, so it checks the order the window gives either way.
  const next = test.info().project.name.includes('webkit') && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  for (const id of ['companion-primary','companion-snooze','companion-more','companion-close']) {
    await page.keyboard.press(next);
    await expect(page.locator(`#${id}`)).toBeFocused();
  }
});

test('the page has no Save button and nothing in the action dock: changes save themselves',async({page})=>{
  await mount(page,{withDock:true});
  await expect(page.locator('#ergonomics-now')).toBeVisible();
  await expect(page.getByRole('button',{name:'Save settings'})).toHaveCount(0);
  await expect(page.locator('#ergonomics-action-dock')).toHaveCount(0);
  await expect(page.locator('#officekit-tool-actions')).toBeHidden();
});

test('the page shows no counted buttons, one row per reminder in order, and meetings ask for calendar access',async({page})=>{
  await mount(page,{desktop:true});
  expect(await countedButtons(page)).toBe(0);
  const rows = await page.locator('.ergonomics-row b').allTextContents();
  expect(rows).toEqual(['Rest your eyes','Move & stretch','Have some water','Head angle (AirPods Pro)','Meeting countdown','Quiet hours','When I\u2019m away','Where it appears','Reduce motion']);
  await expect(page.locator('[data-setting="eyes.intervalMinutes"] option:checked')).toHaveText('20 min');
  await expect(page.locator('[data-setting="eyes.durationSeconds"] option:checked')).toHaveText('20 s');
  await expect(page.locator('[data-setting="breaks.durationSeconds"] option:checked')).toHaveText('2 min');
  await expect(page.locator('#ergonomics-row-eyes')).toContainText('look away for');
  await expect(page.locator('#ergonomics-now-text')).toHaveText('Off · switch on a reminder below');
  // Switching meeting countdowns on asks macOS for calendar access once.
  await page.evaluate(()=>{window.testState.calendar.status='permission-needed';});
  await page.locator('[data-setting="meetings.enabled"]').check();
  await expect.poll(()=>page.evaluate(()=>window.calls.map(call=>call.command))).toContain('ergonomics_calendar_action');
  expect(await page.evaluate(()=>window.calls.find(call=>call.command==='ergonomics_calendar_action'))).toEqual({command:'ergonomics_calendar_action',args:{action:'permission'}});
  await expect(page.getByRole('button',{name:'Allow calendar access'})).toHaveClass(/ok-text-link/);
  expect(await countedButtons(page)).toBe(0);
  // The companion corner is a 2 × 2 picker.
  await page.getByRole('radio',{name:'top left'}).check();
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.corner)).toBe('top-left');
  await expect(page.locator('#ergonomics-corner-text')).toHaveText('Top-left corner of the screen');
});

// The companion window is click-through everywhere except its bubble, Close button and mascot, so other
// OfficeKit windows under the transparent area stay usable. The page reports those three rectangles.
test('the reminder companion reports its bubble, close button and mascot as its only click areas',async({page})=>{
  await mount(page,{companion:true,prompt:{id:'water-real',kind:'water',phase:'ready',remainingSeconds:null,preview:false}});
  await expect(page.locator('#companion-close')).toBeVisible();
  const sent = () => page.evaluate(()=>window.hitAreas.at(-1)?.rects ?? null);
  await expect.poll(()=>sent()).not.toBeNull();
  const expected = await page.evaluate(()=>['.ergonomics-bubble','#companion-close','#companion-character'].map(selector=>{
    const box = document.querySelector(selector).getBoundingClientRect();
    return {x:box.left,y:box.top,width:box.width,height:box.height};
  }));
  const rects = await sent();
  expect(rects).toHaveLength(3);
  rects.forEach((rect,index)=>{
    for (const key of ['x','y','width','height']) expect(rect[key]).toBeCloseTo(expected[index][key],0);
  });
});

// A background reminder error is state, not an action the person just took, so it must not open the modal dialog
// that makes the whole page inert. It shows inline and the rest of the page stays usable.
test('a background reminder error shows inline and never blocks the page with the error dialog',async({page})=>{
  await mount(page,{withDock:true});
  await page.evaluate(()=>{document.body.insertAdjacentHTML('beforeend','<button type="button" id="unrelated-control">Other control</button>');});
  for (let round = 0; round < 2; round++) {
    await page.evaluate(()=>{window.testState.error='Reminder engine failed.';window.nativeEvent({payload:structuredClone(window.testState)});});
    await expect(page.locator('#ergonomics-availability')).toContainText('Reminders need attention. Your settings are preserved; try again.');
    await expect(page.locator('#ok-error-dialog[open]')).toHaveCount(0);
  }
  await page.locator('#unrelated-control').click();
  await expect(page.locator('[data-setting="eyes.enabled"]')).toBeEnabled();
});

// The first state read runs when the app starts, on whatever page is open, so its failure must not open the
// error dialog over that page either (it blocked every other screen in the desktop app).
test('a failed first state read at startup shows inline and never opens the error dialog',async({page})=>{
  await mount(page,{withDock:true,failStart:true});
  await expect(page.locator('#ergonomics-availability')).toContainText('Could not connect to desktop reminders. Reopen Settings to try again.');
  await expect(page.locator('#ergonomics-availability')).not.toContainText('secret');
  await expect(page.locator('#ok-error-dialog[open]')).toHaveCount(0);
  expect(await page.evaluate(()=>window.calls.map(call=>call.command))).toEqual(['ergonomics_get_state']);
});

test('the status line counts active time: grey and paused while away, a natural break noted on return',async({page})=>{
  // Copy from design/mocks/ergonomics-active-time.html (approved 2026-12-10). No buttons are added.
  await mount(page);
  const send = extra => page.evaluate(extra=>{const s=window.testState;s.settings.eyes.enabled=s.settings.breaks.enabled=s.settings.water.enabled=true;Object.assign(s,{away:false,naturalBreak:false,nextDue:[{kind:'break',seconds:2280},{kind:'eyes',seconds:720},{kind:'water',seconds:3120}]},extra);window.nativeEvent({payload:structuredClone(s)});},extra);
  const text = page.locator('#ergonomics-now-text'), dot = page.locator('#ergonomics-now-dot');
  await send({});
  await expect(text).toHaveText('On · Rest your eyes in 12 min · Move & stretch in 38 min · Have some water in 52 min · active time only');
  await expect(dot).toHaveClass(/\bon\b/);
  await send({away:true});
  await expect(text).toHaveText('Paused while you\'re away · Rest your eyes in 12 min · Move & stretch in 38 min · Have some water in 52 min');
  await expect(dot).not.toHaveClass(/\bon\b/);
  await expect(dot).not.toHaveClass(/\bpaused\b/);
  await expect(page.locator('#ergonomics-pause')).toBeVisible();
  await send({naturalBreak:true,nextDue:[{kind:'break',seconds:3000},{kind:'eyes',seconds:1200},{kind:'water',seconds:3120}]});
  await expect(text).toHaveText('On · Break taken while you were away · Rest your eyes in 20 min · Move & stretch in 50 min · Have some water in 52 min · active time only');
  await expect(dot).toHaveClass(/\bon\b/);
});

test('the status line names the next reminders; Pause offers 1 hour, until tomorrow and until turned back on',async({page})=>{
  await mount(page);
  await page.evaluate(()=>{const s=window.testState;s.settings.eyes.enabled=s.settings.breaks.enabled=s.settings.water.enabled=true;s.nextDue=[{kind:'break',seconds:2040},{kind:'eyes',seconds:700},{kind:'water',seconds:2460}];window.nativeEvent({payload:structuredClone(s)});});
  await expect(page.locator('#ergonomics-now-text')).toHaveText('On · Rest your eyes in 12 min · Move & stretch in 34 min · Have some water in 41 min · active time only');
  await expect(page.locator('#ergonomics-now-dot')).toHaveClass(/\bon\b/);
  const pause = page.locator('#ergonomics-pause');
  const menu = page.getByRole('menu',{name:'Pause reminders'});
  await expect(menu).toBeHidden();
  await pause.click();
  await expect(menu).toBeVisible();
  await expect(pause).toHaveAttribute('aria-expanded','true');
  expect(await menu.getByRole('menuitem').allTextContents()).toEqual(['For 1 hour','Until tomorrow','Until I turn it back on']);
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem').nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(pause).toBeFocused();
  // For 1 hour: the native global pause.
  await pause.click();
  await menu.getByRole('menuitem',{name:'For 1 hour'}).click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'',action:'pause'}});
  await expect(page.locator('#ergonomics-now-text')).toHaveText('Paused · back in 1 hour');
  await expect(pause).toBeHidden();
  await page.getByRole('button',{name:'Resume'}).click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_reminder_action',args:{reminderId:'',action:'resume'}});
  // Until I turn it back on: the saved switch Quick controls also uses.
  await pause.click();
  await menu.getByRole('menuitem',{name:'Until I turn it back on'}).click();
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.quickControlsPaused)).toBe(true);
  await expect(page.locator('#ergonomics-now-text')).toHaveText('Paused until you turn reminders back on');
  await page.getByRole('button',{name:'Resume'}).click();
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.quickControlsPaused)).toBe(false);
  // Until tomorrow: the same switch, turned back on by itself at the end of quiet hours.
  await pause.click();
  await menu.getByRole('menuitem',{name:'Until tomorrow'}).click();
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.quickControlsPaused)).toBe(true);
  await expect(page.locator('#ergonomics-now-text')).toHaveText(/^Paused until 8:00 AM (today|tomorrow)$/);
  const resumeAt = await page.evaluate(()=>Number(localStorage.getItem('officekit.ergonomics.resumeAt')));
  expect(resumeAt).toBeGreaterThan(Date.now());
  expect(new Date(resumeAt).getHours()).toBe(8);
  await page.evaluate(()=>{localStorage.setItem('officekit.ergonomics.resumeAt',String(Date.now()-1000));window.nativeEvent({payload:structuredClone(window.testState)});});
  await expect.poll(()=>page.evaluate(()=>window.testState.settings.quickControlsPaused)).toBe(false);
  expect(await page.evaluate(()=>localStorage.getItem('officekit.ergonomics.resumeAt'))).toBeNull();
  // Every pause save kept the rest of the settings.
  const saves = await page.evaluate(()=>window.calls.filter(call=>call.command==='ergonomics_update_settings').map(call=>call.args.settings));
  expect(saves.every(settings=>settings.eyes.enabled && settings.water.intervalMinutes===60)).toBe(true);
});

test('Try one now previews the first reminder that is on, or eye rest',async({page})=>{
  await mount(page);
  await page.getByRole('button',{name:'Try one now'}).click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_preview',args:{kind:'eyes'}});
  await page.evaluate(()=>{window.testState.settings.water.enabled=true;window.nativeEvent({payload:structuredClone(window.testState)});});
  await page.getByRole('button',{name:'Try one now'}).click();
  expect(await page.evaluate(()=>window.calls.at(-1))).toEqual({command:'ergonomics_preview',args:{kind:'water'}});
});

test('catalogue and search entries open Settings at the reminder row',async({page})=>{
  await mount(page);
  await page.evaluate(()=>{window.opened=[];window.officekitOpenSettings=(category,row)=>{window.opened.push([category,row]);return true;};});
  for (const kind of ['break','eyes','water','posture','meeting']) await page.evaluate(kind=>window.OfficeKitErgonomics.open(kind),kind);
  await page.evaluate(()=>window.OfficeKitErgonomics.open('unknown'));
  expect(await page.evaluate(()=>window.opened)).toEqual([['ergonomics','#ergonomics-row-break'],['ergonomics','#ergonomics-row-eyes'],['ergonomics','#ergonomics-row-water'],['ergonomics','#ergonomics-row-posture'],['ergonomics','#ergonomics-row-meeting'],['ergonomics','#ergonomics-row-break']]);
  for (const selector of await page.evaluate(()=>Object.values(window.OfficeKitErgonomics.ROWS))) await expect(page.locator(selector)).toHaveCount(1);
});
