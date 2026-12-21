/* ── Settings parity: every section matches today's app ──
   Values, ranges, option lists and copy come from today's index.html settings panes,
   officekit-capture-bar.js, officekit-storage-settings.js, officekit-ergonomics.js,
   officekit-general-settings.js, officekit-setup.js and the Rust/Python defaults.
   Permissions and the speech model are the shared state in parity-pages.js (PG), so Settings, setup and the
   feature pages always agree. */
const PERM_TXT={ok:'Allowed',no:'Not allowed',denied:'Denied in System Settings',ask:'Not asked yet',unknown:'Not checked'};
/* Microphone and Calendar tell "not asked" from "denied"; Accessibility and Screen Recording only say allowed or not. */
const permOf=id=>{ const s=PG.perm[id], two=id==='microphone'||id==='calendar';
  return s==='granted'?'ok':s==='unknown'?'unknown':s==='denied'?(two?'denied':'no'):(two?'ask':'no'); };
const fmtMin=v=>v<60?`${v} min`:(v%60?`${Math.floor(v/60)} h ${v%60} min`:`${v/60} ${v===60?'hour':'hours'}`);
const fmtSec=v=>v<60?`${v} s`:(v%60?`${Math.floor(v/60)} min ${v%60} s`:`${v/60} min`);
const clock12=v=>`${Math.floor(v/60)%12||12}:${String(v%60).padStart(2,'0')} ${v<720?'AM':'PM'}`;
const isel=(label,vals,fmt,def)=>`<select class="isel" aria-label="${label}">${vals.map(v=>`<option ${v===def?'selected':''}>${fmt(v)}</option>`).join('')}</select>`;
const HALF=Array.from({length:48},(_,i)=>i*30);
const PS={clipPause:'Off',dictKey:'Left Option',saved:{},err:null,open:{},motion:'disabled',suggest:true};
const SET_SUB={general:'Everything here stays on this Mac.',storage:'A quiet weekly check that tells you when space can be freed. Nothing is removed on its own.',permissions:'What macOS lets OfficeKit do. Read from macOS each time you open Settings.',agents:'Files stay on this Mac; an agent sends a file path and gets a small result back.',clipboard:'Everything here stays on this Mac.',launcher:'Find apps, tools, snippets and settings from any app.',screenshots:'The screenshot shortcut and the capture bar.',dictation:'Hold a key and talk to type in any app.',windows:'Snap windows to halves and corners; name and switch desktops.',ergonomics:'Reminders to rest your eyes, move and drink water while you work.'};
/* What each pane says when a change could not be saved (Prototype link at the foot of each pane). */
const SET_ERR={general:'That change could not be saved.',storage:'The setting could not be saved.',clipboard:'That change could not be saved.',launcher:'That change could not be saved.',screenshots:'That change could not be saved. Nothing was changed.',dictation:'That change could not be saved.',windows:'That change could not be saved.',ergonomics:'Could not save that change. Your other settings are unchanged. Try again.'};
/* Speech models as Settings › Dictation lists them (today's dictation model table). */
const SM={parakeet_v3:['25 European languages','Best for supported European languages. Does not cover Tamil or Hindi.','About 560 MB on disk after setup, including a 100 MB dictionary model · macOS 14+','Model: NVIDIA Parakeet TDT 0.6B, converted to Core ML by FluidInference. License: CC BY 4.0.'],
  parakeet_v2:['English only','A compact choice when you dictate in English.','About 540 MB on disk after setup, including a 100 MB dictionary model · macOS 14+','Model: NVIDIA Parakeet TDT 0.6B v2 (English), converted to Core ML by FluidInference. License: CC BY 4.0.'],
  qwen3_asr:['30 languages + 22 Chinese dialects','Includes Hindi. Broader language coverage uses more disk space; Tamil is not in the published language list.','About 4 GB on disk after setup · macOS 15+','Model license: Apache 2.0.'],
  whisper_tiny:['99+ languages · Tamil included','Fastest and smallest Whisper option. Best for short, clear clips on low storage; expect more mistakes than the larger models.','78 MB model download · Apple Silicon','whisper.cpp runtime: MIT. Whisper model weights: MIT.'],
  whisper_base:['99+ languages · Tamil included','Smallest Whisper option. Best for short clips and lower storage use; quality varies by language.','148 MB model download · Apple Silicon','whisper.cpp runtime: MIT. Whisper model weights: MIT.'],
  whisper_small:['99+ languages · Tamil included','Balanced multilingual accuracy and speed for everyday dictation.','488 MB model download · Apple Silicon','whisper.cpp runtime: MIT. Whisper model weights: MIT.'],
  whisper_medium:['99+ languages · Tamil included','Higher multilingual accuracy; supports Whisper speech-to-English translation.','1.54 GB model download · Apple Silicon','whisper.cpp runtime: MIT. Whisper model weights: MIT.'],
  whisper_large_v3:['99+ languages · Tamil included','Highest Whisper accuracy; supports speech-to-English translation and needs the most storage.','3.10 GB model download · Apple Silicon','whisper.cpp runtime: MIT. Whisper model weights: MIT.'],
  whisper_large_v3_turbo:['99+ languages · Tamil included','Faster large-model transcription. Whisper Turbo does not support translation.','1.63 GB model download · Apple Silicon','whisper.cpp runtime: MIT. Whisper model weights: MIT.'],
  whisper_large_v3_turbo_q5:['99+ languages · Tamil included','Large Turbo quality in a smaller file: about a third of the size of the full Turbo model with slightly lower accuracy. Does not support translation.','574 MB model download · Apple Silicon','whisper.cpp runtime: MIT. Whisper model weights: MIT.']};
const modelName=id=>(PG_MODELS.find(m=>m[0]===id)||[id,id])[1];
const dictOn=()=>PG.setupOn.dictation&&pgReady()&&pgOk('microphone');
/* Window layouts in every app: today's Rust defaults, grouped as in the shortcuts panel. ⌃⌥F is both Center third
   here and Fullscreen for the OfficeKit window (see the parity map). */
const WIN_ALL=[['Halves',[['Left half',['⌃','⌥','←']],['Right half',['⌃','⌥','→']],['Top half',['⌃','⌥','↑']],['Bottom half',['⌃','⌥','↓']],['Center half',null]]],
  ['Corners',[['Top left',['⌃','⌥','U']],['Top right',['⌃','⌥','I']],['Bottom left',['⌃','⌥','J']],['Bottom right',['⌃','⌥','K']]]],
  ['Thirds',[['First third',['⌃','⌥','D']],['Center third',['⌃','⌥','F']],['Last third',['⌃','⌥','G']],['First two thirds',['⌃','⌥','E']],['Last two thirds',['⌃','⌥','T']]]],
  ['Size',[['Maximize',['⌃','⌥','↩']],['Almost maximize',null],['Maximize height',['⌃','⌥','⇧','↑']],['Center',['⌃','⌥','C']],['Larger',['⌃','⌥','=']],['Smaller',['⌃','⌥','-']],['Restore',['⌃','⌥','⌫']]]],
  ['Move',[['Move left',null],['Move right',null],['Move up',null],['Move down',null]]],
  ['Displays',[['Next display',['⌃','⌥','⌘','→']],['Previous display',['⌃','⌥','⌘','←']]]]];
const WIN_OWN=[['Left half',['⌃','⌥','←']],['Right half',['⌃','⌥','→']],['Top half',['⌃','⌥','↑']],['Bottom half',['⌃','⌥','↓']],['Top-left',['⌃','⌥','U']],['Top-right',['⌃','⌥','I']],['Bottom-left',['⌃','⌥','J']],['Bottom-right',['⌃','⌥','K']],['Center',['⌃','⌥','C']],['Maximize',['⌃','⌥','↩']],['Restore',['⌃','⌥','⌫']],['Fullscreen',['⌃','⌥','F']],['Previous screen',['⌃','⌥','⇧','←']],['Next screen',['⌃','⌥','⇧','→']]];
const CLIP_SKIP=['1Password','1Password 7','Bitwarden','Keychain Access','Passwords','KeePassXC'];

Object.assign(SET,{
  general:{t:'General',g:'OfficeKit',cards:[
    ['Startup',[['tg','Open at login','So shortcuts and the menu-bar items are always ready',true],['tg','Restart after a crash','If OfficeKit closes unexpectedly, open it again. Quitting normally does not restart it.',false]]],
    ['Appearance',[['seg','Theme','Also in the ? menu',[['Light','data-ht="light"'],['Dark','data-ht="dark"'],['Follow macOS','data-ht="auto"']],'theme'],
      ['seg','Glass','How see-through the capture bar, dictation HUD, Quick Access, Stats and the Speech Coach workspace are. Reduce Transparency in macOS settings always wins.',[['Clear','title="Most see-through"'],['Tinted','title="Frosted, easier to read"'],['Solid','title="No transparency"']],0],
      ['glass']]],
    ['Sidebar',[['picks','What you work with most','Those tools come first in the sidebar. Choose as many as you like.']]],
    ['Finder',[['tg','Open in OfficeKit','Adds it to Finder’s right-click menu, under Quick Actions and Services',false]]],
    ['License',[['lic']]],
    ['Setup',[['setup']]]]},
  storage:{t:'Storage',g:'OfficeKit',cards:[
    ['Automatic checks',[['tg','Check storage automatically','A quiet, low-priority scan. Only when the Mac is idle and on power. Nothing is removed.',true,'dim'],
      ['sel','How often','',['Daily','Weekly','Monthly'],1],
      ['sel','Notify me when free space is','Or under 20 GB, whichever comes first',['Under 5%','Under 10%','Under 15%','Under 20%'],1],
      ['sel','…or when this much can be freed safely','',['Over 5 GB','Over 10 GB','Over 20 GB','Over 50 GB'],1]],'Every change saves at once.'],
    ['What to look at',[['sel','Scope','',['Entire computer · local disks','My home folder'],0],
      ['sel','Old downloads','Listed as “Your files”, never pre-selected',['Not opened in 30 days','Not opened in 60 days','Not opened in 90 days','Not opened in 6 months','Not opened in a year'],2],
      ['expand','Folders to skip','skip',[['list','Folders the check skips','The check never looks in these folders or drives. Up to 32.',[],'Add folder…']]]]],
    ['Free up space',[['open','What’s using space, and what you can free now','storage_analyzer']]]]},
  permissions:{t:'Permissions',g:'OfficeKit',cards:[['What OfficeKit can use',[
    ['perm','Microphone','Speech to text, Speech Coach, Listen In, Meeting Recorder','microphone'],
    ['perm','Accessibility','Launcher paste, Clipboard paste, Snippet expansion, Window layouts, Typing dictation into other apps','accessibility'],
    ['perm','Screen Recording','Screenshot capture, Meeting Recorder (system audio)','screen'],
    ['perm','Calendar','Meeting reminders','calendar',true]],
    'Allow shows the macOS prompt when macOS still asks. After a refusal macOS never asks again, so the button opens System Settings instead. Files and folders, Finder (Trash) control and AirPods motion are asked the first time you use them and are not listed.']]},
  clipboard:{t:'Clipboard & snippets',g:'Mac features',cards:[
    ['Global clipboard and snippets',[['banner','accessibility','Accessibility access is needed to paste into other apps and expand keywords.'],
      ['tg','Use OfficeKit from any app','Turns on the shortcuts below and keeps OfficeKit running in the background.',true]]],
    ['Clipboard history',[['cpause'],['tg','Capture clipboard history','Turn off to stop saving anything you copy.',true,'hide'],
      ['seg','Pause capture','Stops saving for a while, then resumes by itself.',[['Off','data-cp="Off"'],['15 min','data-cp="15 min"'],['1 hour','data-cp="1 hour"'],['Until I resume','data-cp="Until I resume"']],'cpause'],
      ['seg','Panel opens on','The filter shown first in the clipboard panel.',[['All'],['Text'],['Images'],['Links'],['Pinned']],1],
      ['keys','Clipboard history shortcut',['⌘','⌥','V'],'Click, then press the new shortcut. It needs a modifier; Esc leaves it unchanged.'],
      ['expand','Skip these apps','apps',[['note','Nothing copied in these apps is saved. Changes save as you make them.'],['list','Apps skipped','Search installed apps, or add one by bundle id (one per line). Up to 64.',CLIP_SKIP,'Add an app…']]],
      ['num','Keep up to','Older clips are removed first. Pinned clips are kept',500,50,5000,50,'clips'],
      ['num','Keep for','Pausing never deletes history',30,1,365,1,'days'],
      ['tg','Trim copied text','Removes spaces, tabs and blank lines from the start and end of text you copy. Spaces inside the text are kept.',false]]],
    ['Snippets',[['tg','Snippets panel','The snippets shortcut panel and your snippet library.',true],
      ['tg','Expand snippet keywords while typing','Keystrokes are never logged or stored. Off in password fields.',true,null,'accessibility'],
      ['keys','Snippets shortcut',['⌘','⌥','S'],'Click, then press the new shortcut. It needs a modifier; Esc leaves it unchanged.']]],
    ['Recent clips',[['note','The same list as the clipboard panel. Click a clip to copy it again.'],
      ['items',[['text','Quarterly numbers are in the shared folder','Text · Notes · 2 min ago'],['link','https://example.com/invoice/2291','Link · Safari · 14 min ago'],['img','Screenshot 1280 × 720','Image · Screenshot · 1 h ago']],'copy'],
      ['links',[['Show all 7 clips','data-tool="clipboard_manager"']]]]],
    ['Your snippets',[['items',[['text',';addr','Home address'],['text',';sig','Email signature'],['text',';mtg','Meeting follow-up template']],'edit'],
      ['note','and 2 more in the snippet editor'],
      ['links',[['Add a snippet','data-ps-toast="New snippet"'],['Import','data-ps-toast="Choose a snippets file to import"'],['Open the snippet editor','data-tool="clipboard_manager"']]]]]]},
  launcher:{t:'Launcher',g:'Mac features',cards:[
    ['Launcher',[['banner','accessibility','You can still search and copy; pasting into other apps and snippet expansion need it.'],
      ['tg','Use OfficeKit from any app','Turns on the launcher, clipboard history and snippets · ⌃⌥Space · ⌘⌥V',true],
      ['tg','Launcher','Turn off to free its shortcut for other apps.',true,'hide'],
      ['keys','Shortcut',['⌃','⌥','Space'],'⌘Space works once Spotlight’s shortcut is off.'],
      ['checks','Show in results','Apps include Finder commands',[['Apps',true],['Tools',true],['Snippets',true]]]]],
    ['Quick answers',[['tg','Calculator','Sums like 24*7+12 and 15% of 800.',true],['tg','UUID generator','Type uuid or guid.',true],
      ['tg','Password generator','Type pw or password. Add a length to override the default.',true,'dim'],
      ['num','Default length','Choose 8–128 characters. “pw 32” overrides this setting.',20,8,128,1,'characters'],
      ['text','Allowed special characters','Use unique punctuation only. Leave empty for letters and numbers.','!@#$%&*?-_+=',32]]],
    ['Filter keys',[['note','Jump to a filter while the launcher is open. Click a key to change it. A key needs a modifier, cannot be ⌘ with a digit, P or Delete, and two filters cannot share one.'],['kgrid',[['All',['⌃','1']],['Apps',['⌃','2']],['Tools',['⌃','3']],['Snippets',['⌃','4']]]],
      ['links',[['Reset to default keys','data-ps-toast="Filter keys reset to ⌃1–⌃4"']]]]]]},
  screenshots:{t:'Screenshots',g:'Mac features',cards:[
    ['Screenshot shortcut',[['sel','Take a screenshot from any app','Opens the area picker, then the capture bar or the editor',['⌘⇧6','⌃⇧S','Off'],0]]],
    ['Capture bar',[['tg','Show the capture bar','A floating preview in the corner after each screenshot. Every change saves at once.',false,'hide'],
      ['sub','Show it for'],
      ['tg','macOS screenshots (⌘⇧3 / 4 / 5)','Watches ~/Desktop (from Screenshot.app › Options › Save to)',false],
      ['tg','OfficeKit capture shortcut','⌘⇧6 opens the preview instead of the main window',false],
      ['tg','Images copied to the clipboard','Compresses and puts the smaller image back on the clipboard',false],
      ['sub','Behaviour'],
      ['sel','Auto-compress','Runs as soon as the screenshot lands',['Compress, keep format','Compress and convert to JPEG','Compress and convert to WebP','Compress and convert to AVIF','Compress and convert to HEIC','Run pipeline: Web-ready (saved image pipeline)','Off — just show the preview'],0],
      ['sel','Close the preview after','Hovering or right-clicking pauses it',['30 seconds','1 minute','2 minutes','5 minutes','Never — until dismissed'],0],
      ['sel','Keep originals','For Restore original. Stored privately in OfficeKit’s app data',['7 days','1 day','30 days'],0],
      ['corner','Corner','',3],
      ['sub','Privacy'],
      ['sel','Mask style','How Mask PII covers what it finds',['Partial (p•••@acme.com)','Black box','Pixelate','Blur'],0],
      ['tg','Also mask faces','Found with Apple Vision on this Mac',true],
      ['tg','Also mask QR codes and barcodes','They often hold links, names or account numbers',true],
      ['tg','Mask every new screenshot','Runs before auto-compress. Restore original still undoes it',false]]],
    ['Edit',[['open','Annotate, crop, blur and copy text from an image','screenshot_editor']]]]},
  dictation:{t:'Dictation',g:'Mac features',cards:[
    ['Key and language',[['dictsw'],
      ['dictkey'],
      ['sel','Spoken language','Whisper models use it as a hint; the other models detect it',['Auto-detect','Tamil','English','Hindi','Telugu','Malayalam','Kannada','Bengali','Marathi','Gujarati','Urdu','Sinhala','Arabic','Chinese','Japanese','Korean','French','German','Spanish','Portuguese','Russian','Indonesian','Malay','Thai'],0],
      ['dictout']]],
    ['Speech model',[['model']]],
    ['Smart dictation <span class="chip-ok">Runs on this Mac</span>',[['note','Cleaner text without leaving your Mac. Nothing you say or type is sent anywhere or written to logs.'],
      ['tg','Smart cleanup','Removes “um” and false starts, applies corrections (“at 3, no, 4” becomes “at 4”) and fixes punctuation. Never adds new content. English only.',true],
      ['tg','Fix grammar','Fixes clear mistakes such as “we was” → “we were” before pasting. Names, jargon and your dictionary are left alone.',false],
      ['tg','Use the app you are typing in','Uses the app name (for example Slack or Mail) to pick vocabulary. Password fields are never used.',true],
      ['tg','Use text around the cursor','Reads a short piece of the text already in the field to spell names correctly. Used for this dictation only, never stored.',false],
      ['warn','Needs Accessibility access, which dictation already uses. Password fields are always skipped.'],
      ['tg','Faster results','Finalizes completed phrases while you are still speaking. Turn off if words go missing after pauses.',true],
      ['tg','Ready sound','A short, quiet tick the moment the microphone is ready. Helpful with AirPods.',false],
      ['sel','Keep mic ready','After you finish, the mic stays open this long so a quick follow-up starts at once. Nothing is recorded while it waits.',['Close at once','1 second','2 seconds','5 seconds','30 seconds'],2]]],
    ['Per app',[['note','Apps you have dictated into. “Default” follows the switches above. Only the app name is kept, on this Mac.'],
      ['perapp',[['Slack',0,0],['Mail',1,0],['Notes',0,2]]]]],
    ['Personal dictionary',[['note','Saved on this Mac and applied to future transcripts. 3 of 256 terms.'],
      ['dict',[['OfficeKit','office kit'],['Kubernetes','cooper netties'],['Priya','Prea']]],
      ['add'],
      ['note','Paste several words separated by commas. Import takes JSON, CSV, TSV or text, up to 1 MB and 2,000 rows.'],
      ['links',[['Import…','data-ps-toast="Choose a dictionary file"'],['Export','data-ps-toast="Saved officekit-dictionary-2026-12-19.json"']]],
      ['suggest']]],
    ['Speech Coach',[['tg','Pace and filler cues while you speak','Live cues in every app. Only the numbers are kept, never the audio.',false,null,'microphone'],
      ['sel','Practice context','The Speech Coach overview compares sessions in this context',['Casual conversation','Solo practice','Presentation','Interview','Dictation'],0],
      ['sel','Next-session focus','',['Speaking pace','Filler words','Pauses between points','Grammar suggestions','Vocabulary suggestions'],0],
      ['sel','Pace zone · WPM','Words per minute that count as in range',['90–130','100–150','110–160','120–170','130–180','140–190','150–200'],2],
      ['sel','HUD position','',['Top center','Top left','Top right','Bottom center','Bottom left','Bottom right'],0],
      ['tg','Show HUD','The small cue window while you speak',true]]],
    ['Transcript history',[['tg','Automatically clear old transcripts','History stays on this Mac. Automatic cleanup is off until you enable it.',false,'dim'],
      ['sel','Keep for','Transcripts older than this are deleted automatically. You can still remove any transcript sooner.',['7 days','30 days','90 days'],1]]],
    ['Troubleshooting',[['tg','Keep raw audio for 24 hours','Saves each dictation’s untouched microphone audio on this Mac. Never sent anywhere or included in reports. Deleted after 24 hours.',false],
      ['note','No recordings saved yet.'],
      ['links',[['Show in Finder','data-ps-toast="Shown in Finder"'],['Clear now','data-ps-toast="Raw audio cleared"']]]]],
    ['Tools that use speech',[['open','Speech to text history, dictionary and models','voice_transcription'],['open','Meeting notes','meeting_notes','Records a call and writes notes with action items'],['open','Speech Coach','speech_coach','Pace, filler words and Listen In practice']]]]},
  windows:{t:'Windows & desktops',g:'Mac features',cards:[
    ['Window layout',[['note','Layouts for the OfficeKit window. Click a name to apply it, or its key to record a new one: a letter or arrow with the fixed ⌃⌥ or ⌃⌥⇧ (Esc cancels).'],
      ['kgrid',WIN_OWN,'apply'],
      ['tg','Snap while dragging','Pause near a screen edge to preview and apply a layout. Off while “Snap by dragging to a screen edge” is on.',true],
      ['links',[['Reset to default shortcuts','data-ps-toast="Shortcuts reset"']]]]],
    ['Windows in every app',[['banner','accessibility','Window layouts cannot move the windows of other apps without it.'],
      ['tg','Window shortcuts work in every app','Halves, corners, maximize. Uses the same Accessibility access as voice dictation.',true,'dim','accessibility'],
      ['tg','Snap by dragging to a screen edge','Preview first, snap on release. Replaces OfficeKit-only dragging.',false],
      ['num','Gap between windows','Applied to every layout',0,0,64,1,'px'],
      ['expand','Skip these apps','apps0',[['list','Apps to leave alone','One bundle id per line, like com.apple.Safari. Up to 64.',[],'Add an app…']]],
      ['expand','Shortcuts','wshort',[['note','Click a shortcut to record a new one.'],...WIN_ALL.flatMap(([g,ks])=>[['sub',g],['kgrid',ks]]),['links',[['Reset to default shortcuts','data-ps-toast="Shortcuts reset"']]]]]]],
    ['Desktops',[['tg','Desktops in the menu bar','Name your desktops and go to any of them, including full-screen apps',false]]],
    ['Everything about windows',[['open','Every layout, snapping, workspaces and ignored apps','window_layouts']]]]},
  ergonomics:{t:'Ergonomics',g:'Mac features',cards:[
    ['Now',[['status']]],
    ['Reminders',[
      ['tg','Rest your eyes',`Every ${isel('Eye rest interval',[10,15,20,30,45,60,90,120],fmtMin,20)}, look away for ${isel('Eye rest duration',[10,20,30,45,60,90,120],fmtSec,20)} · the 20-20-20 rule`,false],
      ['tg','Move &amp; stretch',`Every ${isel('Break interval',[25,30,45,50,60,90,120,180],fmtMin,50)}, a ${isel('Break duration',[30,60,120,180,300,600,900],fmtSec,120)} break with a stretch to follow`,false],
      ['tg','Have some water',`Every ${isel('Water interval',[30,45,60,90,120,180,240],fmtMin,60)}`,false],
      ['tg','Head angle (AirPods Pro)',`A nudge when your head stays tilted down for ${isel('Head tilt dwell',[10,20,30,45,60,90,120],fmtSec,20)}`,false],
      ['motion'],
      ['tg','Meeting countdown',`A countdown 30 min before meetings in <select class="isel" aria-label="Which calendars"><option>All calendars</option><option>Chosen calendars</option></select>`,false],
      ['calstat'],
      ['tg','Offer to record calls','With the meeting countdown',false]],
      'Snooze is on the reminder itself (5 min). Reminders need OfficeKit running. Calendar and motion data stay on this Mac.'],
    ['When not to remind me',[['tg','Quiet hours',`From ${isel('Quiet hours start',HALF,clock12,1320)} to ${isel('Quiet hours end',HALF,clock12,480)}`,true],
      ['fixed','When I’m away','Reminders wait until you use the keyboard or pointer again, and start over after the Mac sleeps','Always']]],
    ['Companion',[['corner','Where it appears','Bottom-right corner of the screen',3],
      ['tg','Reduce motion','A still image instead of animation · also on when macOS Reduce motion is on',false]]]]}
});

const ICO_ITEM={text:'text',link:'globe',img:'img',mic:'mic'};
const KC=ks=>ks?`<span>${ks.map(x=>`<span class="kc">${x}</span>`).join('')}</span>`:'<span class="faint ps-unset">Not set</span>';
function srow(r){
  const [k,a,b,c,d,e,f,g]=r;
  const T=(l,h)=>`<span class="t"><b>${l}</b>${h?`<span>${h}</span>`:''}</span>`;
  if(k==='tg'){ const need=e&&!pgOk(e), on=!!c&&!need;
    return `<div class="srow swrow${d?` master ${d}`:''}" role="switch" aria-checked="${on}" ${need?'aria-disabled="true" data-ps-need="'+e+'"':''} tabindex="0">${T(a,need?`<span class="ps-warn">Needs ${pgP(e).label} · allow it in Permissions</span>`:b)}<span class="sw"></span></div>`; }
  if(k==='sel') return `<div class="srow">${T(a,b)}<select aria-label="${esc(a)}">${c.map((o,i)=>`<option ${i===(d||0)?'selected':''}>${o}</option>`).join('')}</select></div>`;
  if(k==='seg'){ const cur=d==='theme'?(document.documentElement.dataset.theme||'light'):null;
    return `<div class="srow">${T(a,b)}<span class="seg pseg" role="group" aria-label="${esc(a)}">${c.map(([o,at],i)=>`<button type="button" ${at||''} aria-pressed="${d==='cpause'?o===PS.clipPause:cur?(at||'').includes(`"${cur}"`):i===d}">${o}</button>`).join('')}</span></div>`; }
  if(k==='keys') return `<div class="srow">${T(a,c||'Click to record a new shortcut')}<span class="keys" tabindex="0" data-keys>${KC(b)}</span></div>`;
  if(k==='open') return BYID[b]?`<div class="srow">${T(a,c)}<a class="link acc" data-tool="${b}">Open ${esc(BYID[b].n)}</a></div>`:'';
  if(k==='val') return `<div class="srow">${T(a)}<span class="val">${b}</span></div>`;
  if(k==='fixed') return `<div class="srow">${T(a,b)}<span class="val">${c}</span></div>`;
  if(k==='sub') return `<div class="ssub">${a}</div>`;
  if(k==='note') return `<p class="snote">${a}</p>`;
  if(k==='warn') return `<p class="snote ps-warn">${a}</p>`;
  if(k==='num') return `<div class="srow">${T(a,b)}<span class="pnum"><input type="number" value="${c}" min="${d}" max="${e}" step="${f}" aria-label="${esc(a)}">${g?`<span>${g}</span>`:''}</span></div>`;
  if(k==='text') return `<div class="srow">${T(a,b)}<input class="ptext mono" type="text" value="${esc(c)}" ${d?`maxlength="${d}"`:''} aria-label="${esc(a)}"></div>`;
  if(k==='checks') return `<div class="srow">${T(a,b)}<span class="pchecks">${c.map(([n,on])=>`<span class="pck" role="checkbox" tabindex="0" aria-checked="${on}"><span class="ck">${ico('check')}</span>${n}</span>`).join('')}</span></div>`;
  if(k==='list') return `<div class="srow plist">${T(a,b)}<span class="pchips">${c.map(n=>`<span class="pchip">${esc(n)}<a class="px" data-ps-rm aria-label="Remove ${esc(n)}">×</a></span>`).join('')}<span class="pnone"${c.length?' hidden':''}>None</span><a class="link acc" data-ps-toast="${esc(d)}">${d}</a></span></div>`;
  if(k==='kgrid') return `<div class="pkgrid">${a.map(([n,ks])=>`<div class="pk">${b==='apply'?`<a class="link" data-ps-apply="${esc(n)}">${n}</a>`:`<span>${n}</span>`}<span class="keys" tabindex="0" data-keys>${KC(ks)}</span></div>`).join('')}</div>`;
  if(k==='links') return `<div class="plinks">${a.map(([n,at])=>`<a class="link acc" ${at}>${n}</a>`).join('<span class="faint">·</span>')}</div>`;
  if(k==='items') return a.map(([ic,n,m])=>`<div class="srow pitem"><span class="pic">${ico(ICO_ITEM[ic]||'text')}</span>${T(esc(n),m)}${b==='copy'?'<a class="link" data-ps-toast="Copied">Copy</a>':b==='edit'?'<a class="link" data-tool="clipboard_manager">Edit</a>':''}</div>`).join('');
  if(k==='dict') return a.map(([w,h])=>`<div class="srow pitem">${T(esc(w),'Often misheard as “'+esc(h)+'”')}<a class="link" data-ps-rmrow>Remove</a></div>`).join('');
  if(k==='add') return `<div class="srow padd"><input class="ptext" type="text" maxlength="64" placeholder="Word or phrase" aria-label="Word or phrase"><input class="ptext" type="text" maxlength="64" placeholder="Leave empty if unsure" aria-label="Often misheard as"><a class="link acc" data-ps-toast="Added to your dictionary">Add</a></div>`;
  if(k==='suggest') return PS.suggest?`<div class="ssub">Suggested from your edits · 1 suggestion</div><p class="snote">You corrected these in recent transcripts. Add one to fix it next time.</p><div class="srow pitem">${T('para keet → Parakeet')}<a class="link acc" data-ps-sugg="add">Add</a><a class="link" data-ps-sugg="no">Dismiss</a></div>`:'';
  if(k==='perapp'){ const o=['Default','On','Off'], s=(l,i)=>`<select aria-label="${l}">${o.map((x,j)=>`<option ${i===j?'selected':''}>${x}</option>`).join('')}</select>`;
    return `<div class="pperapp"><div class="ph"><span>App</span><span>Smart cleanup</span><span>Fix grammar</span></div>${a.map(([n,x,y])=>`<div><span>${n}</span>${s(n+' smart cleanup',x)}${s(n+' fix grammar',y)}</div>`).join('')}</div>`; }
  if(k==='corner') return `<div class="srow">${T(a,['Top left','Top right','Bottom left','Bottom right'][c]+' corner of the screen')}<span class="pcorner" role="radiogroup" aria-label="${esc(a)}">${['Top left','Top right','Bottom left','Bottom right'].map((n,i)=>`<i role="radio" tabindex="0" aria-label="${n}" aria-checked="${i===c}"></i>`).join('')}</span></div>`;
  if(k==='status'){ const p=PS.ergPause;
    return `<div class="srow pnow"><span class="pdot"></span>${T(p?{hour:'Paused · back in 60 min',tomorrow:'Paused until 8:00 AM tomorrow',on:'Paused until you turn reminders back on'}[p]:'Off · switch on a reminder below')}${p?'<a class="link acc" data-ps-erg="">Resume</a>':`<select aria-label="Pause reminders" data-ps-ergsel><option value="">Pause ▾</option><option value="hour">For 1 hour</option><option value="tomorrow">Until tomorrow</option><option value="on">Until I turn it back on</option></select>`}<a class="link acc" data-ps-toast="A reminder is on its way">Try one now</a></div>`; }
  if(k==='motion') return `<p class="snote">${esc(PG_MOTION[PS.motion]||'')}</p>`;
  if(k==='calstat') return pgOk('calendar')?'<p class="snote">Calendar access allowed. No meeting in the next 30 minutes.</p>':`<p class="snote ps-warn">Calendar access is needed to see your meetings. <a class="link acc" data-pgallow="calendar">${pgHow('calendar')==='settings'?'Open Privacy settings':'Allow calendar access'}</a></p>`;
  if(k==='perm'){ const s=permOf(c), p=pgP(c);
    return `<div class="srow" data-perm="${c}">${T(a,`${b}${d?' · optional':''}${s==='ok'?'':`<br><span class="ps-warn">${esc(p.missing)}</span>`}`)}<span class="${s==='ok'?'chip-ok':s==='unknown'?'chip-n':'chip-warn'}">${PERM_TXT[s]}</span>${s==='ok'?'':`<a class="link acc" data-pgallow="${c}">${pgHow(c)==='settings'?'Open System Settings':'Allow'}</a>`}</div>`; }
  if(k==='banner') return pgBanner(a,b);
  if(k==='cpause'){ const p=PS.clipPause; if(p==='Off') return ''; const d=new Date(Date.now()+(p==='15 min'?15:60)*60000);
    return `<div class="pg-banner" role="status"><span class="pg-bi" aria-hidden="true">!</span><span class="pg-bt"><b>${p==='Until I resume'?'Capture paused until you resume':`Capture paused until ${clock12(d.getHours()*60+d.getMinutes())}`}</b><small>Pausing never deletes history.</small></span><a class="link acc" data-ps-resume>Resume</a></div>`; }
  if(k==='expand'){ const open=!!PS.open[b], sum=b==='skip'?'None':b==='apps'?`${CLIP_SKIP.length} apps: ${CLIP_SKIP.slice(0,3).join(', ')}…`:b==='apps0'?'No apps skipped':'31 layouts · 24 with a key';
    return `<div class="srow">${T(a,sum)}<a class="link acc" data-ps-exp="${b}" aria-expanded="${open}">${open?'Done':'Edit'}</a></div>${open?`<div class="ps-exp">${c.map(srow).join('')}</div>`:''}`; }
  if(k==='glass') return `<div class="ps-glass" aria-hidden="true">${[['Clear','Most see-through'],['Tinted','Frosted, easier to read'],['Solid','No transparency']].map(([n,h],i)=>`<span class="g${i}"><i></i><b>${n}</b><small>${h}</small></span>`).join('')}</div>`;
  if(k==='dictsw'){ const on=dictOn(), pend=PG.setupOn.dictation&&!on, need=!pgOk('microphone');
    return `<div class="srow swrow" role="switch" data-ps-dict aria-checked="${on}" tabindex="0">${T('Speech to text shortcut',need?`<span class="ps-warn">Needs Microphone · allow it in Permissions</span>`:pend?'The shortcut will turn on as soon as the speech model is ready and access is allowed.':pgReady()?`Hold ${esc(PS.dictKey==='Custom key combination…'?'⌃⌥D':PS.dictKey)} to dictate anywhere`:'Turns on when the speech model is ready')}<span class="sw"></span></div>`; }
  if(k==='dictkey'){ const on=dictOn(), keys=['Fn','Left Option','Right Option','Left Control','Right Control','Left Command','Right Command','Left Shift','Right Shift','Custom key combination…'];
    return `<div class="srow">${T('Key',`Hold it, speak, let go.${on?' Turn the shortcut off above to change the key.':''}`)}<select aria-label="Key" data-ps-key ${on?'disabled':''}>${keys.map(x=>`<option ${x===PS.dictKey?'selected':''}>${x}</option>`).join('')}</select></div>`+
      (PS.dictKey==='Custom key combination…'?`<div class="srow">${T('Custom key combination','Use a modifier with a key, or F13–F20 alone. Current shortcut: ⌃⌥D')}<span class="keys" tabindex="0" data-keys ${on?'aria-disabled="true"':''}>${KC(['⌃','⌥','D'])}</span></div>`:''); }
  if(k==='dictout'){ const tr=['whisper_medium','whisper_large_v3'].includes(PG.model.choice);
    return `<div class="srow">${T('Transcript output',tr?'Whisper can translate what you say into English.':'English translation is available with Whisper Medium and Large v3.')}<select aria-label="Transcript output"><option selected>Transcribe only · keep spoken language</option><option ${tr?'':'disabled'}>${tr?'English · translate transcript':'English · requires Whisper Medium or Large v3'}</option></select></div>`; }
  if(k==='model'){ const m=PG.model, info=SM[m.choice]||SM.parakeet_v3, busy=m.state==='starting'||m.state==='downloading', have=m.have||[];
    const chip=m.state==='ready'?'<span class="chip-ok">Downloaded</span>':busy?`<span class="chip-n">Downloading ${m.pct}%</span>`:m.state==='failed'?'<span class="chip-warn">Download failed</span>':'<span class="chip-n">Not downloaded</span>';
    const lib=have.length?`<div class="ssub">Downloaded models · ${have.length} model${have.length>1?'s':''} · ${have.map(id=>(PG_MODELS.find(x=>x[0]===id)||[])[2]||'').filter(Boolean).join(' + ')||'on this Mac'}</div>${have.map(id=>`<div class="srow pitem"><span class="pic">${ico('mic')}</span>${T(esc(modelName(id)),id===m.choice?'In use':'')}<a class="link red" data-ps-rmmodel="${id}">Remove model</a></div>`).join('')}<p class="snote">Removing a model only frees its local model files. Saved transcripts stay on this Mac.</p>`:'';
    return `<div class="srow">${T('Speech model',`${info[0]}. ${info[1]}`)}${chip}<select aria-label="Speech model" data-ps-model ${busy?'disabled':''}>${PG_MODELS.map(x=>`<option value="${x[0]}" ${x[0]===m.choice?'selected':''}>${x[1]}${x[2]?' · '+x[2]:''}</option>`).join('')}</select></div>
      ${busy?`<div class="srow ps-dl"><div class="prog" role="progressbar" aria-label="Speech model download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${m.pct}"><i data-pgm="b" style="width:${m.pct}%"></i></div><span class="faint" data-pgm="t">${esc(pgModelText())}</span></div><p class="snote">It keeps going if you leave this page.</p>`:''}
      ${m.state==='none'||m.state==='failed'||m.state==='checking'?`<div class="srow">${T(m.state==='failed'?'The download did not finish. Try Download again.':'This model is not on this Mac yet',info[2])}<a class="link acc" data-ps-dl>Download</a></div>`:''}
      <p class="snote">${esc(info[2])}. ${esc(info[3])} Quality varies by language, accent, microphone and background noise.</p>${lib}`; }
  if(k==='picks') return `<div class="srow ps-picks">${T(a,b)}<div role="group" aria-label="${esc(a)}">${PICKS.map(([id,n])=>`<label><input type="checkbox" data-ps-pick="${id}"${pickGet().includes(id)?' checked':''}>${n}</label>`).join('')}</div></div>`;
  if(k==='lic') return `<div class="srow">${T(unlocked()?'Activated':'Not activated',unlocked()?`${LIC.used} of ${LIC.allowed} Macs on your license`:'Calculators, converters and developer tools are free')}<a class="link acc" data-act="licence">License details</a></div>`;
  if(k==='setup') return `<div class="srow">${T(st.setupDone?'First-run setup':'This Mac is not set up yet',st.setupDone?'Done · 23 Oct 2026. Your choices are kept if you run it again.':'The launcher, clipboard, window layouts and speech model are off until you run setup.')}<a class="link acc" data-act="setup">${st.setupDone?'Run setup again':'Run setup'}</a></div>`;
  return '';
}
const permBadge=()=>['microphone','accessibility','screen'].filter(p=>!pgOk(p)).length;
/* What you work with most: the first-open intro asks, Settings › General changes it. Those groups come first in the sidebar. */
const PICKS=[['pdf','PDFs',['PDF & Documents']],['img','Photos and images',['Images']],['voice','Recordings and meetings',['Audio & video']],['files','Files and folders',['File Utilities','Storage & Cleanup']],
  ['privacy','Private information',['Privacy & Security']],['num','Numbers and money',['Calculators','Finance & Documents','Unit Converters']]];
let pickGet=()=>st.picks||[], pickKeep=p=>{ st.picks=p; };
const navHTML_pk=navHTML;
navHTML=function(){
  const html=navHTML_pk.apply(this,arguments), on=pickGet(), first=PICKS.filter(p=>on.includes(p[0])).flatMap(p=>p[2]); if(!first.length) return html;
  const btns=html.match(/<button class="ni" data-cat="[^"]*">[\s\S]*?<\/button>/g)||[], at=b=>{ const i=first.findIndex(c=>b.includes(`data-cat="${esc(c)}"`)); return i<0?first.length:i; };
  return btns.join('').length===html.length?btns.sort((x,y)=>at(x)-at(y)).join(''):html;
};
function pickSet(p){ pickKeep(PICKS.map(x=>x[0]).filter(id=>p.includes(id))); $('#nav').innerHTML=navHTML(); if(typeof sideFavs==='function') sideFavs(); }
document.addEventListener('change',e=>{ if(e.target.matches&&e.target.matches('[data-ps-pick]')) pickSet($$('#v-settings [data-ps-pick]').filter(x=>x.checked).map(x=>x.dataset.psPick)); });
/* Each Mac feature shows a green dot while it is on (today's nav reads quick-controls status). */
const SET_ON={clipboard:()=>true,launcher:()=>true,screenshots:()=>false,dictation:()=>dictOn(),windows:()=>pgOk('accessibility'),ergonomics:()=>false};
function renderSettings(sec){
  sec=sec||'general'; st.sset=sec; const s=SET[sec], n=permBadge();
  const nav=g=>Object.entries(SET).filter(([,v])=>v.g===g).map(([k,v])=>`<button class="ni" data-set="${k}" ${k===sec?'aria-current="page"':''}>${v.t}${k==='permissions'&&n?`<span class="badge ps-need">${n} needed</span>`:''}${SET_ON[k]?`<span class="ps-dot${SET_ON[k]()?' on':''}"><span class="sr">${SET_ON[k]()?'On':'Off'}</span></span>`:''}</button>`).join('');
  const head=`<div class="pagehead"><div><h1>${s.t}${sec==='general'?(st.setupDone?' <span class="chip-ok ps-hchip">Setup done · 23 Oct 2026</span>':' <span class="chip-warn ps-hchip">Setup not done</span>'):''}</h1><p>${SET_SUB[sec]||''}</p></div></div>`;
  const foot=SET_ERR[sec]?`<p class="snote ps-status${PS.err===sec?' err':''}" role="status" aria-live="polite">${PS.err===sec?esc(SET_ERR[sec]):PS.saved[sec]?'Saved.':''}</p>${pgDemo([['pserr','show a save error'],...(sec==='dictation'?[['psdict','dictation controls could not connect']]:[]),...(sec==='ergonomics'?[['psmotion','next motion status']]:[])])}`:'';
  const recov=sec==='dictation'&&PS.dictDown?`<div class="pg-banner" role="status"><span class="pg-bi" aria-hidden="true">!</span><span class="pg-bt"><b>Dictation controls could not connect.</b><small>The shortcut and model list may be out of date.</small></span><a class="link acc" data-ps-retry>Retry connection</a></div>`:'';
  $('#v-settings').innerHTML=`<div class="settings"><nav class="snav"><div class="navlabel">OfficeKit</div>${nav('OfficeKit')}<div class="navlabel">Mac features</div>${nav('Mac features')}</nav>
  <div>${sec==='agents'?renderAgents():`${head}${recov}${s.cards.map(([h,rows,note])=>{ const body=rows.map(srow).join(''); return body||note?`<div class="scard"><h2>${h}</h2>${body}${note?`<p class="snote">${note}</p>`:''}</div>`:''; }).join('')}${foot}`}</div></div>`;
  hydrate($('#v-settings'));
  crumbs([['Settings']]);
  if(st.view!=='settings') show('settings');
}
/* Other screens open Settings at a row: it scrolls into view, is highlighted for 2 s and its control gets focus. */
function settingsAt(sec,label){
  renderSettings(sec);
  const want=norm(label).replace(/\s*\(.*\)$/,'');
  const row=$$('#v-settings .srow, #v-settings .pk').find(r=>{ const b=r.querySelector('b')||r.querySelector('span,a'); return b&&norm(b.textContent).startsWith(want.slice(0,Math.max(6,want.length-2))); });
  if(!row) return;
  row.scrollIntoView({block:'center'}); row.classList.add('ps-hl'); setTimeout(()=>row.classList.remove('ps-hl'),2000);
  const ctl=row.matches('[role=switch]')?row:row.querySelector('select,input,[data-keys],a'); ctl&&ctl.focus({preventScroll:true});
}

/* ── AI agents (today's pane, in the redesign's look) ── */
function renderAgents(){
  const free=!unlocked();
  const G=[['pdf','PDF','Text, tables, merge, split, compress, protect'],['image','Images','Convert, resize, remove metadata'],['calc','Calculators and units','Loans, tax, percentages, conversions'],['privacy','Privacy','Find and redact personal information'],['dev','Developer and security','JSON, Base64, JWT, hashes'],['system','System info','Read-only machine details']];
  const m=MCP[AGENTS.tab];
  const state=id=>AGENTS.installed&&AGENTS.targets[id]?'<span class="chip-ok">Installed</span>':'<span class="chip-n">Not installed</span>';
  return `<div class="pagehead"><div><h1>AI agents</h1><p>${SET_SUB.agents}</p></div></div>
  ${free?`<div class="freeline" style="margin:0 0 14px">${ico('lock')}<span>Agents can use the free tools now: calculators, converters and developer tools. PDF, images and privacy tools come with the full version.</span><a class="link acc" data-act="activate">Activate</a></div>`:''}
  <div class="scard"><h2 style="display:flex;gap:8px;align-items:center">Agent skill <span class="chip-ok">Recommended</span></h2>
    <p class="snote">A short guide that tells your AI agent when to use OfficeKit instead of reading large files itself. It costs about 80 tokens until it is used. Pick the agents you use.</p>
    ${[['claude-code','Claude Code','~/.claude/skills/officekit/SKILL.md'],['codex','Codex','~/.agents/skills/officekit/SKILL.md']].map(a=>`<div class="checkrow" role="checkbox" aria-checked="${!!AGENTS.targets[a[0]]}" data-agt="${a[0]}"><span class="ck">${ico('check')}</span><span class="t"><b style="font-weight:500">${a[1]}</b><span class="mono">${a[2]}</span></span>${state(a[0])}</div>`).join('')}
    <div class="srow"><span class="t"><span>An agent that is not on this Mac is skipped. A skill with another author is never overwritten.</span>${AGENTS.installed?'<span class="ps-ok">Skill installed for Claude Code and Codex. They load it automatically.</span>':''}</span><a class="link acc" data-act="agentsetup">${AGENTS.installed?'Update skill':'Install skill'}</a></div></div>
  <div class="scard"><h2>Connect through MCP</h2><p class="snote">For apps without skills, or for tasks with many calls. Adds about 770 tokens of tool descriptions per session. Copy the setting for your app, paste it once, then restart that app.</p>
    <div class="ttabs" role="tablist" style="margin:4px 12px 0">${Object.keys(MCP).map(k=>`<button role="tab" aria-selected="${k===AGENTS.tab}" data-mcp="${k}">${k}</button>`).join('')}</div>
    <div class="mcp" style="margin-top:10px">${esc(m[1])}</div><div class="srow"><span class="t"><span>${m[2]}</span></span><span class="chip-ok">Agent helper found</span><a class="link acc" data-act="copymcp">Copy</a></div></div>
  <div class="scard"><h2>What agents can use</h2><p class="snote">Fewer groups keeps the agent’s context small. These choices apply to the skill and to MCP.</p>
    ${G.map(g=>`<div class="srow swrow" role="switch" aria-checked="${!!AGENTS.groups[g[0]]}" tabindex="0" data-agg="${g[0]}"><span class="t"><b>${g[1]}</b><span>${g[2]}</span></span>${free&&!['calc','dev'].includes(g[0])?`<span class="lockchip">${ico('lock')}Full version</span>`:''}<span class="sw"></span></div>`).join('')}
    <p class="snote" id="ps-agstat" role="status">${AGENTS.saved?'Saved. Changes apply the next time your agent app starts.':'Changes apply the next time the agent app starts.'}</p></div>
  <div class="scard"><h2>Files agents can use</h2><p class="snote">Agents read only from these folders. Results are saved as new files; originals are never changed.</p>
    <div class="srow"><span class="t"><b>Read from</b><span><span title="/Users/sam/Documents">Documents (default)</span> · <span title="/Users/sam/Downloads">Downloads (default)</span> · <span title="/Users/sam/Desktop">Desktop (default)</span></span></span><a class="link acc" data-ps-toast="Choose 1 to 20 folders agents can read. A whole drive is never allowed.">Change…</a></div>
    <div class="srow"><span class="t"><b>Save results to</b><span class="mono">~/OfficeKit Output</span></span><a class="link" data-ps-toast="Shown in Finder">Show output folder</a></div></div>
  <div class="scard"><h2>Try asking your agent</h2>${[['“Merge the three invoices in Downloads and pull out the tables.”','The PDFs stay out of the chat; only the saved file’s path comes back.'],['“Find personal information in contract.pdf and make a redacted copy.”','You approve which findings are redacted.'],['“What is the EMI on 40 lakh at 8.5% over 20 years?”','Exact maths from OfficeKit instead of the model’s estimate.']].map(x=>`<div class="srow"><span class="t"><b>${x[0]}</b><span>${x[1]}</span></span></div>`).join('')}</div>
  <div class="freeline" style="max-width:740px">${ico('shield')}<span><b style="color:var(--ink)">Privacy:</b> OfficeKit works offline, but what an agent receives back (extracted text, numbers, file names) goes to that agent’s AI provider under their terms. A password you give an agent is visible to it. Clipboard history, snippets, dictation and transcripts are never shared with agents.</span></div>`;
}

/* Controls the shared click handler does not know: capture first so a select inside a switch row never flips it. */
const psSaved=()=>{ if(!SET_ERR[st.sset]||st.view!=='settings') return; PS.err=null; PS.saved[st.sset]=true; const s=$('#v-settings .ps-status'); if(s){ s.classList.remove('err'); s.textContent='Saved.'; } };
window.addEventListener('click',e=>{
  const t=e.target, c=s=>t.closest(s);
  if(!c('#v-settings')) return;
  let el;
  if(c('[data-agg]')) setTimeout(()=>{ AGENTS.saved=true; const s=$('#ps-agstat'); if(s) s.textContent='Saved. Changes apply the next time your agent app starts.'; },0);
  if(c('.swrow select,.swrow input')){ e.stopPropagation(); return; }
  if((el=c('[data-ps-need]'))){ e.stopPropagation(); toast(`Needs ${pgP(el.dataset.psNeed).label} access. Allow it in Permissions.`); return; }
  if((el=c('[data-ps-dict]'))){ e.stopPropagation(); if(!pgOk('microphone')){ toast('Needs Microphone access. Allow it in Permissions.'); return; }
    PG.setupOn.dictation=!PG.setupOn.dictation; // off → on waits for the model when it is not ready yet
    renderSettings('dictation'); psSaved(); return; }
  if((el=c('.pseg button'))){ $$('button',el.parentElement).forEach(b=>b.setAttribute('aria-pressed',b===el)); if(el.dataset.cp){ PS.clipPause=el.dataset.cp; renderSettings('clipboard'); } if(!el.dataset.ht) e.stopPropagation(); psSaved(); return; }
  if(c('.swrow')) setTimeout(psSaved,0);
  const own=c('.pcorner i,.pck,[data-ps-rm],[data-ps-rmrow],[data-ps-toast],[data-ps-exp],[data-ps-resume],[data-ps-dl],[data-ps-rmmodel],[data-ps-sugg],[data-ps-apply],[data-ps-erg],[data-ps-retry],[data-pgdemo]');
  if(!own) return;
  e.stopPropagation();
  if((el=c('[data-pgdemo]'))){ const k=el.dataset.pgdemo; if(k==='pserr'){ PS.err=st.sset; renderSettings(st.sset); } else if(k==='psdict'){ PS.dictDown=true; renderSettings('dictation'); } else if(k==='psmotion'){ const ks=Object.keys(PG_MOTION); PS.motion=ks[(ks.indexOf(PS.motion)+1)%ks.length]; renderSettings('ergonomics'); } return; }
  if((el=c('.pcorner i'))){ $$('i',el.parentElement).forEach(b=>b.setAttribute('aria-checked',b===el)); const row=el.closest('.srow').querySelector('.t span'); if(row) row.textContent=el.getAttribute('aria-label')+' corner of the screen'; psSaved(); return; }
  if((el=c('.pck'))){ el.setAttribute('aria-checked',el.getAttribute('aria-checked')!=='true'); return; }
  if((el=c('[data-ps-rm]'))){ const box=el.closest('.pchips'); el.parentElement.remove(); box.querySelector('.pnone').hidden=!!box.querySelector('.pchip'); psSaved(); return; }
  if((el=c('[data-ps-exp]'))){ PS.open[el.dataset.psExp]=!PS.open[el.dataset.psExp]; renderSettings(st.sset); return; }
  if((el=c('[data-ps-resume]'))){ PS.clipPause='Off'; renderSettings('clipboard'); toast('Clipboard capture resumed'); return; }
  if((el=c('[data-ps-retry]'))){ PS.dictDown=false; renderSettings('dictation'); return; }
  if((el=c('[data-ps-erg]'))){ PS.ergPause=null; renderSettings('ergonomics'); psSaved(); return; }
  if((el=c('[data-ps-dl]'))){ toast('Starting the download…'); pgDownload(); return; }
  if((el=c('[data-ps-rmmodel]'))){ const id=el.dataset.psRmmodel, x=PG_MODELS.find(m=>m[0]===id)||[id,id,''];
    PG.confirmFn=()=>{ PG.model.have=(PG.model.have||[]).filter(h=>h!==id); if(id===PG.model.choice){ PG.model.state='none'; PG.model.pct=0; } renderSettings('dictation'); toast('Downloaded speech model removed. Transcripts were kept.'); };
    sheet(`<h2>Remove downloaded model?</h2><p class="sub">Remove ${esc(x[1])}${x[2]?` (${esc(x[2])})`:''} from this Mac? Saved transcripts will stay here.</p><div class="acts"><button class="btn" data-act="close">Keep model</button><button class="btn danger" data-pgdo>Remove model</button></div>`); return; }
  if((el=c('[data-ps-sugg]'))){ PS.suggest=false; renderSettings('dictation'); if(el.dataset.psSugg==='add') toast('Added to your dictionary'); return; }
  if((el=c('[data-ps-apply]'))){ toast(`OfficeKit window: ${el.dataset.psApply}`); return; }
  if((el=c('[data-ps-rmrow]'))){ if(el.dataset.psToast) toast(el.dataset.psToast); el.closest('.srow').remove(); return; }
  if((el=c('[data-ps-toast]'))){ toast(el.dataset.psToast); return; }
},true);
/* Changes: the dictation key and model, ranges with today's messages, quiet hours, and the Saved. line. */
const PS_RANGE={'Default length':'The launcher password length must be between 8 and 128.','Keep up to':'Keep between 50 and 5000 clips.','Keep for':'Keep history for 1 to 365 days.','Gap between windows':'The gap must be a whole number from 0 to 64 pixels.'};
document.addEventListener('change',e=>{
  const x=e.target; if(!x.closest||!x.closest('#v-settings')) return;
  if(x.matches('[data-ps-key]')){ PS.dictKey=x.value; renderSettings('dictation'); psSaved(); return; }
  if(x.matches('[data-ps-ergsel]')){ PS.ergPause=x.value||null; renderSettings('ergonomics'); psSaved(); return; }
  if(x.matches('[data-ps-model]')){ const id=x.value, m=PG.model; m.choice=id;
    if((m.have||[]).includes(id)){ m.state='ready'; renderSettings('dictation'); toast(`Switched to ${modelName(id)}.`); }
    else { m.state='none'; m.pct=0; renderSettings('dictation'); toast(`Switched to ${modelName(id)}. Starting the download…`); pgDownload(); }
    return; }
  if(x.type==='number'){ const v=+x.value, bad=!Number.isInteger(v)||v<+x.min||v>+x.max, row=x.closest('.srow'); let m=row.nextElementSibling;
    if(m&&m.classList.contains('ps-rangeerr')) m.remove();
    if(bad){ row.insertAdjacentHTML('afterend',`<p class="snote ps-warn ps-rangeerr" role="alert">${esc(PS_RANGE[x.getAttribute('aria-label')]||'That value is out of range.')}</p>`); return; } }
  if(/Quiet hours (start|end)/.test(x.getAttribute('aria-label')||'')){ const a=$('#v-settings [aria-label="Quiet hours start"]'), b=$('#v-settings [aria-label="Quiet hours end"]'), row=a.closest('.srow'); let m=row.nextElementSibling;
    if(m&&m.classList.contains('ps-rangeerr')) m.remove();
    if(a.value===b.value){ row.insertAdjacentHTML('afterend','<p class="snote ps-warn ps-rangeerr" role="alert">Quiet hours need different start and end times.</p>'); return; } }
  psSaved();
},true);

SETTINGS_INDEX.push(...[["Open at login","general"],["What you work with most","general"],["Restart after a crash","general"],["Theme","general"],["Glass","general"],["Open in OfficeKit (Finder)","general"],["First-run setup","general"],["Check storage automatically","storage"],["How often to check storage","storage"],["Notify when free space is low","storage"],["Notify when space can be freed","storage"],["What the storage check looks at","storage"],["Old downloads age","storage"],["Folders the storage check skips","storage"],["Accessibility permission","permissions"],["Microphone permission","permissions"],["Screen Recording permission","permissions"],["Calendar permission","permissions"],["Agent skill","agents"],["Agents that get the skill","agents"],["Connect through MCP","agents"],["Agents can use PDF tools","agents"],["Agents can use image tools","agents"],["Agents can use calculators and units","agents"],["Agents can use privacy tools","agents"],["Agents can use developer and security tools","agents"],["Agents can use system info","agents"],["Files agents can use","agents"],["Agent output folder","agents"],["Use OfficeKit from any app","clipboard"],["Save clipboard history","clipboard"],["Clipboard history shortcut","clipboard"],["Pause clipboard history","clipboard"],["Clipboard panel opens on","clipboard"],["Apps to skip","clipboard"],["Keep up to … clips","clipboard"],["Keep clips for … days","clipboard"],["Trim copied text","clipboard"],["Snippets panel","clipboard"],["Snippets shortcut","clipboard"],["Expand snippet keywords while typing","clipboard"],["Use OfficeKit from any app (Launcher)","launcher"],["Launcher","launcher"],["Launcher shortcut","launcher"],["Show in launcher results","launcher"],["Launcher calculator","launcher"],["Launcher UUID generator","launcher"],["Launcher password generator","launcher"],["Password default length","launcher"],["Password special characters","launcher"],["Launcher filter keys","launcher"],["Screenshot shortcut","screenshots"],["Show the capture bar","screenshots"],["Capture bar for macOS screenshots","screenshots"],["Capture bar for the OfficeKit shortcut","screenshots"],["Images copied to the clipboard","screenshots"],["Auto-compress screenshots","screenshots"],["Close the preview after","screenshots"],["Keep originals","screenshots"],["Mask style","screenshots"],["Also mask faces","screenshots"],["Also mask QR codes and barcodes","screenshots"],["Mask every new screenshot","screenshots"],["Capture bar corner","screenshots"],["Speech to text shortcut","dictation"],["Speech model","dictation"],["Dictation key","dictation"],["Custom key combination","dictation"],["Spoken language","dictation"],["Transcript output","dictation"],["Smart cleanup","dictation"],["Fix grammar","dictation"],["Use the app you are typing in","dictation"],["Use text around the cursor","dictation"],["Faster results","dictation"],["Ready sound","dictation"],["Keep mic ready","dictation"],["Keep raw audio for 24 hours","dictation"],["Per-app dictation","dictation"],["Personal dictionary","dictation"],["Speech Coach","dictation"],["Speech Coach practice context","dictation"],["Speech Coach focus","dictation"],["Speech Coach pace zone","dictation"],["Speech Coach HUD position","dictation"],["Show the Speech Coach HUD","dictation"],["Automatically clear old transcripts","dictation"],["Keep transcripts for","dictation"],["Window shortcuts work in every app","windows"],["Desktops in the menu bar","windows"],["Window layout","windows"],["Snap while dragging","windows"],["Snap by dragging to a screen edge","windows"],["Gap between windows","windows"],["Window shortcuts","windows"],["Pause reminders","ergonomics"],["Rest your eyes reminders","ergonomics"],["Move & stretch reminders","ergonomics"],["Have some water reminders","ergonomics"],["Head-angle nudges","ergonomics"],["Meeting countdowns","ergonomics"],["Offer to record calls","ergonomics"],["Quiet hours","ergonomics"],["Companion position","ergonomics"],["Reduce companion motion","ergonomics"]]
.filter(([l])=>!SETTINGS_INDEX.some(s=>s[0].toLowerCase()===l.toLowerCase())));
window.addEventListener('keydown',e=>{
  if((e.key===' '||e.key==='Enter')&&e.target.matches&&e.target.matches('#v-settings .pck,#v-settings .pcorner i')){ e.preventDefault(); e.stopPropagation(); e.target.click(); }
},true);
