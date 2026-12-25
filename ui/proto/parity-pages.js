/* ── Parity slice D: in-window pages ──
   Voice Transcription, Meeting Notes, Speech Coach, Clipboard & Snippets Studio, Ergonomics, first-run setup,
   licence and activation, brought in line with today's app (copy, states and limits read from the code).
   Lines marked "Prototype:" are review helpers that show a state the sample data would not reach on its own. */

const PG={
  // Permissions as macOS reports them: granted, not-asked (Allow shows the prompt) or denied (Open System Settings).
  perm:{microphone:'granted',accessibility:'not-asked',screen:'denied',calendar:'not-asked'}, pend:{}, poll:0,
  model:{state:'none',pct:0,choice:'parakeet_v3',err:'',failedOnce:false,checked:false},
  rec:null, redraw:null, redrawSpec:null, confirmFn:null,
  setupOn:{desktop:true,clipboard:true,windows:true,dictation:false,login:true},
  keys:{desktop:'⌃⌥Space',clipboard:'⌘⌥V',windows:'⌃⌥←',dictation:'Left Option'}, recKey:null, keyErr:{},
  lic:{overdue:false,noBuy:false,unreadable:false,busy:false,checks:0},
  autoClear:30, voiceChecked:false, coachLoaded:false
};
// ACT is declared in main.js, after this file: these handlers are installed once the script has run.
const PG_ACT={};
setTimeout(()=>{ const pause=ACT.pauseall; delete PG_ACT.wrapPause; Object.assign(ACT,PG_ACT); ACT.pauseall=el=>{ PG.coach.paused=true; PG.erg.paused='hour'; pause&&pause(el); }; },0);
const PG_PERMS=[
  {id:'microphone',label:'Microphone',features:['Speech to text','Speech Coach','Listen In','Meeting Recorder'],missing:'Speech to text and Speech Coach cannot hear you without it.'},
  {id:'accessibility',label:'App control',features:['Launcher paste','Clipboard paste','Snippet expansion','Window layouts','Typing dictation into other apps'],missing:'Pasting into other apps, snippet expansion and window layouts need it.'},
  {id:'screen',label:'Screen Recording',features:['Screenshot capture','Meeting Recorder (system audio)'],missing:'Screenshot capture and meeting system audio need it. Choosing a file still works.'},
  {id:'calendar',label:'Calendar',optional:true,features:['Meeting reminders'],missing:'Meeting reminders cannot read your calendar without it.'}];
// The same eight models as Settings › Dictation; sizes are the download. MB drives the progress text.
const PG_MODELS=[['parakeet_v3','Parakeet v3','560 MB','Recommended · 25 European languages · fastest to download',560],['parakeet_v2','Parakeet v2','','English only',0],['parakeet_unified_en','Parakeet Unified','709 MB','English',709],['qwen3_asr','Qwen3 ASR 0.6B','','Wider language coverage',0],['sensevoice_small','SenseVoice','240 MB','Chinese, Japanese, Korean',240],['nemotron_3_5_asr','Nemotron 3.5','665 MB','Multilingual',665],['whisper_base','Whisper Base','148 MB','Multilingual · smallest',148],['whisper_small','Whisper Small','488 MB','Multilingual',488],['whisper_medium','Whisper Medium','1.54 GB','Multilingual · English translation',1577],['whisper_large_v3','Whisper Large v3','3.10 GB','Multilingual · most accurate · English translation',3174],['whisper_large_v3_turbo','Whisper Large v3 Turbo','1.63 GB','Multilingual · fast',1669]];
const pgP=id=>PG_PERMS.find(p=>p.id===id);
// What to press in System Settings; the app fills in the words its version of macOS uses (ui/wire/settings.js).
PG.steps={accessibility:'In System & App Protection Override, press +, pick OfficeKit, then choose Override System Protections and press OK on each line.'}; PG.asked={};
// macOS asks for the screen once, and an entry left by an earlier copy looks on but no longer counts.
const PG_SCREEN='In Screen & System Audio Recording, switch OfficeKit on. Already on? Remove it with −, press + and pick OfficeKit again.';
const pgHowTo=id=>pgOk(id)?'':PG.steps[id]||(id==='screen'&&PG.asked.screen?PG_SCREEN:'');
const pgOk=id=>PG.perm[id]==='granted';
const pgHow=id=>pgOk(id)?null:PG.perm[id]==='denied'?'settings':'allow';
/* Two models are slow to load, and the status lines that show a model being prepared say so (setup, Settings, the audio pages). */
const PG_WAIT={sensevoice_small:'The first time, macOS prepares this model. It can take about three minutes, and can happen again after a macOS update.',nemotron_3_5_asr:'After OfficeKit starts, the first dictation waits about 25 seconds while this model loads.'};
// A model the shell runs and no list offers (Whisper Tiny, Whisper Large v3 Turbo Quantized) still has a row: the shell's name for it.
const pgModel=()=>PG_MODELS.find(m=>m[0]===PG.model.choice)||[PG.model.choice,PG.model.name||'The speech model on this Mac','','',0];
const pgModelRows=()=>PG_MODELS.some(m=>m[0]===PG.model.choice)?PG_MODELS:[...PG_MODELS,pgModel()];
const pgWait=()=>PG_WAIT[PG.model.choice]?' '+PG_WAIT[PG.model.choice]:'';
const pgReady=()=>PG.model.state==='ready';
const pgClock=s=>`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;
const pgNow=()=>{ const d=new Date(); return `Today, ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`; };
const pgWords=s=>(s||'').trim()?s.trim().split(/\s+/).length:0;

/* Redraw whatever shows the shared state: the setup dialog, else the open page. */
function pgRefresh(){
  if($('#setup').classList.contains('on')) return setup(setupStep);
  if(st.view==='settings') return renderSettings(st.sset);
  if(st.view!=='tool'||!st.tool) return;
  if(PG.redraw&&PG.redrawSpec===st.spec) PG.redraw(); else openTool(st.tool.id,true);
}
function pgPage(spec,draw){ PG.redraw=draw; PG.redrawSpec=spec; }

/* Allow shows the macOS prompt while macOS still asks; after a refusal the button opens System Settings, and the
   page re-reads access every 1.5 s until it changes. */
function pgAsk(id){
  PG.asked[id]=true;
  const p=pgP(id);
  if(pgHow(id)==='allow'){ toast(`macOS asks once: allow OfficeKit to use ${p.label}?`); setTimeout(()=>{ PG.perm[id]='granted'; pgRefresh(); },900); return; }
  toast(`Opens System Settings › Privacy & Security › ${p.label}`);
  PG.pend[id]=Date.now()+3000; clearInterval(PG.poll);
  PG.poll=setInterval(()=>{ let changed=false; for(const k in PG.pend) if(Date.now()>=PG.pend[k]){ PG.perm[k]='granted'; delete PG.pend[k]; changed=true; } if(changed) pgRefresh(); if(!Object.keys(PG.pend).length) clearInterval(PG.poll); },1500);
}
/* The banner a feature page shows while a permission it needs is missing. Its action is an inline row link. */
const pgBanner=(id,text)=>pgOk(id)?'':`<div class="pg-banner" role="status"><span class="pg-bi" aria-hidden="true">!</span><span class="pg-bt"><b>Needs ${pgP(id).label} access</b><small>${esc(PG.asked[id]&&pgHowTo(id)||text||pgP(id).missing)}</small></span><a class="link acc" data-pgallow="${id}">${pgHow(id)==='settings'?'Open System Settings':'Allow'}</a></div>`;
function pgConfirm(title,sub,label,fn){ PG.confirmFn=fn; sheet(`<h2>${esc(title)}</h2>${sub?`<p class="sub">${esc(sub)}</p>`:''}<div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" data-pgdo>${esc(label)}</button></div>`); }
const pgReadyLine=(tone,parts,link)=>`<p class="pg-ready" data-tone="${tone}" role="status" aria-live="polite"><span class="pg-dot" aria-hidden="true"></span><span>${parts.map(esc).join(' · ')}</span>${link?`<a class="link" data-act="gotoset" data-s="dictation">${esc(link)}</a>`:''}</p>`;
const pgDemo=links=>`<p class="pg-demo">Prototype: ${links.map(([k,l])=>`<a class="link" data-pgdemo="${k}">${esc(l)}</a>`).join(' · ')}</p>`;

/* ── speech model (setup step 3 and the "Steps before you can record" box share it) ── */
function pgModelText(){
  const m=PG.model, x=pgModel();
  if(m.state==='checking') return 'Checking the local model…';
  if(m.state==='starting') return 'Starting the download…';
  if(m.state==='downloading') return (x[4]?`Downloading… ${m.pct}% · ${Math.round(x[4]*m.pct/100)} of ${x[4]} MB`:`Downloading… ${m.pct}%`)+pgWait();
  if(m.state==='ready') return 'Model ready. Speech to text works offline.';
  if(m.state==='failed') return `Speech model download failed: ${m.err}`;
  return '';
}
function pgPaintModel(){
  $$('[data-pgm="t"]').forEach(e=>e.textContent=pgModelText()+(PG.model.state==='downloading'&&e.dataset.keep?' It keeps going if you close setup.':''));
  $$('[data-pgm="b"]').forEach(e=>{ e.style.width=PG.model.pct+'%'; e.parentElement.setAttribute('aria-valuenow',PG.model.pct); });
}
async function pgDownload(){
  const m=PG.model; if(['starting','downloading','ready'].includes(m.state)) return;
  m.state='starting'; m.pct=0; m.err=''; pgRefresh(); await sleep(700);
  m.state='downloading'; pgRefresh();
  // Prototype: the first Whisper Large v3 download fails part-way, to show the failure and Retry download.
  const failAt=m.choice==='whisper_large_v3'&&!m.failedOnce?40:999;
  for(let p=0;p<=100;p+=2){ m.pct=p; pgPaintModel(); if(p>=failAt){ m.failedOnce=true; m.state='failed'; m.err='Download failed. Try again.'; pgRefresh(); return; } await sleep(45); }
  m.state='ready'; m.have=[...new Set([...(m.have||[]),m.choice])]; pgRefresh();
}

/* ── first-run setup (3 steps) ── */
const PG_BG=[['desktop','Launcher','Find apps and tools','accessibility'],['clipboard','Clipboard history','Save what you copy · expand ;keywords','accessibility'],['windows','Window layouts','Halves, corners, maximize','accessibility'],['dictation','Speech to text','Hold to dictate','microphone']];
function setup(step){
  setupStep=step||1; winAway(false); const s=$('#setup');
  const dots=`<div class="dots" aria-hidden="true">${[1,2,3].map(i=>`<i class="${i<=setupStep?'on':''}"></i>`).join('')}</div>`;
  let body='',foot='';
  if(setupStep===1){
    body=`<h2 id="pg-st">What OfficeKit needs, and why</h2><p class="sub">Allow what you plan to use. You can change this later in Settings.</p>
    <div class="pg-perms">${PG_PERMS.map(p=>`<div class="pg-perm" data-permission-row="${p.id}"><div class="pg-prow"><b>${p.label}</b>${p.optional?'<span class="chip-n">Optional</span>':''}<span class="pg-sp"></span>${pgOk(p.id)?'<span class="chip-ok">Allowed</span>':`<a class="link acc" data-pgallow="${p.id}">${pgHow(p.id)==='settings'?'Open System Settings':'Allow'}</a>`}</div><div class="pg-feats"><span>Needed for</span>${p.features.map(f=>`<em>${esc(f)}</em>`).join('')}</div>${pgHowTo(p.id)?`<p class="pg-how">${esc(pgHowTo(p.id))}</p>`:''}</div>`).join('')}</div>
    <p class="pg-fine">Not asked now: Files and folders (asked when you pick a file), Finder control for Trash commands (first use) and AirPods motion (only if you turn on head-angle reminders).</p>`;
    foot=`${dots}<a class="link" data-pgs="2">Skip for now</a><button class="btn primary" data-pgs="2">Continue</button>`;
  } else if(setupStep===2){
    const chip=(id)=>{
      if(id==='windows') return `<span class="pg-key static">${PG.keys.windows}</span>`;
      const rec=PG.recKey===id, label=rec?(id==='dictation'?'Press a modifier key… (Esc to cancel)':'Press keys… (Esc to cancel)'):PG.keys[id];
      return `<button type="button" class="pg-key${rec?' rec':''}" data-pgkey="${id}" aria-label="${id==='dictation'?'Change the speech to text key':`Change the ${esc(PG_BG.find(r=>r[0]===id)[1])} shortcut`}">${esc(label)}</button>`;
    };
    body=`<h2 id="pg-st">Choose what runs in the background</h2><p class="sub">These work in every app. Click a shortcut to change it, here or later in Settings.</p>
    <div class="pg-bglist">${PG_BG.map(([id,l,note,need])=>{ const miss=!pgOk(need), on=PG.setupOn[id]&&!miss;
      return `<div class="pg-bg"><span class="t"><b>${l}</b><small class="${miss?'warn':''}">${miss?`Needs ${pgP(need).label} · allow it in the previous step`:note}</small>${PG.keyErr[id]?`<small class="err" role="alert">${esc(PG.keyErr[id])}</small>`:''}</span>${chip(id)}<span class="pg-swc" role="switch" tabindex="0" data-su="1" data-pgtog="${id}" aria-label="${l}" aria-checked="${on}" aria-disabled="${miss}"><span class="sw"></span></span></div>`; }).join('')}</div>
    <label class="pg-login"><input type="checkbox" data-pglogin ${PG.setupOn.login?'checked':''}> Open OfficeKit at login</label>`;
    foot=`${dots}<button class="btn primary" data-pgs="3">Continue</button>`;
  } else {
    const m=PG.model, busy=m.state==='starting'||m.state==='downloading', locked=busy||m.state==='ready';
    if(m.state==='none'&&!m.checked){ m.checked=true; m.state='checking'; setTimeout(()=>{ if(m.state==='checking'){ m.state='none'; pgRefresh(); } },500); }
    body=`<h2 id="pg-st">Download a speech model</h2><p class="sub">Speech to text and Speech Coach run on this Mac. Pick a model once; audio never leaves your device. The download keeps going in the background after you finish.</p>
    <div class="pg-models" role="radiogroup" aria-label="Speech model">${pgModelRows().map(x=>`<div class="model pg-model" role="radio" tabindex="0" data-pgmodel="${esc(x[0])}" aria-checked="${m.choice===x[0]}" aria-disabled="${locked}"><span class="rd"></span><span class="t"><b>${esc(x[1])}${x[2]?` · ${x[2]}`:''}</b><span>${x[3]}</span></span></div>`).join('')}</div>
    ${m.state==='downloading'?`<div class="prog" role="progressbar" aria-label="Speech model download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${m.pct}"><i data-pgm="b" style="width:${m.pct}%"></i></div>`:''}
    <p class="pg-mstat${m.state==='failed'?' err':''}" role="status" aria-live="polite" data-pgm="t" data-keep="1">${esc(pgModelText()+(m.state==='downloading'?' It keeps going if you close setup.':''))}</p>`;
    foot=`${dots}<a class="link" data-pgs="done">Skip for now</a>${m.state==='ready'||busy?'<button class="btn primary" data-pgs="done">Finish</button>':`<button class="btn primary" data-pgs="dl" ${m.state==='checking'?'disabled':''}>${m.state==='failed'?'Retry download':'Download'}</button>`}`;
  }
  // A status poll draws the step that is already up (every second while a model downloads). Each half is written only
  // when it changed, and a download's progress is painted into the nodes that are there, so the scroll position and the
  // keyboard focus stay (1.0.190 updated its dialog in place). When a half is written, the focus goes back to the same
  // control in the new markup, or to the dialog's main button when that control is gone.
  const still=h=>h.replace(/ aria-valuenow="\d+"/,'').replace(/ style="width:[\d.]+%"/,'').replace(/(<p class="pg-mstat"[^>]*>)[^<]*/,'$1');
  const parts=[['.body',body],['.foot',foot]], up=s.classList.contains('on')&&s._step===setupStep&&parts.every(p=>$(p[0],s));
  if(!up){ s.innerHTML=`<div class="body">${body}</div><div class="foot">${foot}</div>`; parts.forEach(([sel,html])=>{ $(sel,s)._still=still(html); }); }
  else{
    const a=document.activeElement, had=a&&s.contains(a)?a:null, k=had&&['pgs','pgkey','pgtog','pgmodel','pgallow','pglogin'].find(x=>x in had.dataset);
    const like=k?`${had.tagName.toLowerCase()}[data-${k}="${CSS.escape(had.dataset[k])}"]`:'';
    parts.forEach(([sel,html])=>{ const el=$(sel,s), key=still(html); if(el._still===key) return; const y=el.scrollTop; el.innerHTML=html; el._still=key; el.scrollTop=y; });
    pgPaintModel();
    if(had&&!had.isConnected){ const to=(like&&$(like,s))||$('.foot .btn.primary:not([disabled])',s); if(to) to.focus({preventScroll:true}); }
  }
  s._step=setupStep;
  s.setAttribute('role','dialog'); s.setAttribute('aria-modal','true'); s.setAttribute('aria-labelledby','pg-st');
  s.classList.add('on'); $('#scrim').classList.add('on');
  setScene('setup'); countButtons();
}

/* ── licence: states, notice strip, top-bar pill ── */
// What a Mac that isn't activated keeps (ui/data/catalogue.js FREE_TOOL_*: Calculators, Unit Converters, Developer &
// network except Clipboard, the launcher and Network diagnostics, plus QR code), and Start's readings.
const PG_FREE='This Mac’s readings, the calculators, unit converters, QR code and most developer tools';
const PG_KEEP=`${PG_FREE} stay free. Support stays available.`;
const PG_LAST='25 Oct 2026', PG_PAUSE='24 Dec 2026';
// Buy now is offered only once the app knows this Mac has no licence: never while the check runs, never to an
// activated Mac, and never in a build that sells nothing (1.0.190 OFFICEKIT_PURCHASE_STATES).
const pgBuys=()=>!PG.lic.noBuy&&['locked','expired','revoked','removed'].includes(st.lic);
(()=>{ // Review states the redesign lacked: checking at launch, overdue in its last week, a store build without Buy.
  const s=$('#lic'); if(!s) return;
  const add=(v,l,after)=>{ const o=document.createElement('option'); o.value=v; o.textContent=l; const ref=s.querySelector(`option[value="${after}"]`); ref?ref.after(o):s.append(o); };
  add('checking','Checking at launch','locked'); add('locked-nobuy','Not activated · build without Buy','locked');
  add('unreadable','Activated · details unreadable','active'); add('overdue','Activated · check overdue (last week)','active');
})();
function setLic(v,quiet){
  const L=PG.lic;
  L.overdue=v==='overdue'; L.unreadable=v==='unreadable';
  if(v==='locked-nobuy') L.noBuy=true; else if(v==='locked') L.noBuy=false;
  st.lic=v==='overdue'||v==='unreadable'?'active':v==='locked-nobuy'?'locked':v;
  const ls=$('#lic'); if(ls) ls.value=v; sig(); notice(); render(); pgPill();
  $$('[data-pg-buy]').forEach(x=>{ x.hidden=!pgBuys(); }); // an open Activate page follows the answer without losing what was typed
  if(st.view==='unlock') renderUnlock(); // …and an open License page offers Buy now only while pgBuys()
  if(!quiet&&st.lic==='active') toast("Activated. Every tool is open on this Mac.");
}
/* The notice slot is a polite live region (index.html #notice): it is written only when what it says changes, so a
   screen reader is told once and not again on every re-read (1.0.190 officekitRenderLicenseNotice). A notice that
   goes is emptied (the wrapper in parity-fix-app.js), so the same words are told again if they come back. */
function noticeHtml(el,html){ if(el.okHtml===html) return; el.innerHTML=html; el.okHtml=html; }
function notice(){
  const el=$('#notice'), L=PG.lic; let n=null;
  if(st.lic==='checking') n=['','spin','Checking your license.',''];
  else if(st.lic==='active'&&L.overdue) n=['warn','clock','Connect to the internet within 7 days.',`OfficeKit hasn’t been able to check your license since ${PG_LAST}. Pro tools pause on ${PG_PAUSE} until it can.`];
  else if(st.lic==='expired') n=['warn','lock','Connect to the internet to keep using OfficeKit.',`OfficeKit couldn’t check your license for 60 days. It checks again by itself as soon as this Mac is online, or use Check now. ${PG_KEEP}`];
  else if(st.lic==='revoked') n=['err','lock','This license is no longer active.',`It was refunded or revoked. If that looks wrong, contact us with the Help button and we will sort it out. ${PG_KEEP}`];
  else if(st.lic==='removed') n=['','lock','This Mac was removed from your license.','It was deactivated from another place, or the license was reset. If you still want OfficeKit here, activate again with your email and current key. Lost your key? <a class="link acc" data-act="pgreset">Reset your license on officekit.app ↗</a>.'];
  if(!n){ el.hidden=true; return; }
  el.hidden=false; el.className='notice pg-notice '+n[0];
  noticeHtml(el,`${n[1]==='spin'?'<span class="spin pg-nspin" aria-hidden="true"></span>':ico(n[1])}<span><b>${n[2]}</b>${n[3]?' '+n[3]:''}</span>`);
}
/* The pill shows only while the licence needs attention: Checking, Activate, or Check now when expired. */
function pgPill(){
  nlKey(); // without a key the bar shows the Get a key link instead
  let p=$('#pg-pill');
  if(!p){ p=document.createElement('button'); p.id='pg-pill'; p.type='button'; p.className='pg-pill'; $('#helpbtn').before(p); }
  const w={checking:'Checking',expired:'Check now',revoked:'Activate',removed:'Activate'}[st.lic];
  p.hidden=!w; if(!w) return;
  const busy=PG.lic.busy||st.lic==='checking';
  p.disabled=busy; busy?p.setAttribute('aria-busy','true'):p.removeAttribute('aria-busy');
  p.dataset.act=st.lic==='expired'?'checknow':'activate';
  p.innerHTML=busy?`<span class="spin" aria-hidden="true"></span>${st.lic==='expired'?'Checking…':'Checking'}`:`${ico(st.lic==='expired'?'clock':'key')}${w}`;
}
PG_ACT.pgreset=()=>toast('Opens officekit.app/reset in your browser');
// Check now: one licence check at once. Prototype: the first two fail (generic, then this Mac's clock), the third works.
PG_ACT.checknow=async()=>{
  if(PG.lic.busy) return; PG.lic.busy=true; pgPill(); await sleep(1100); PG.lic.busy=false;
  const n=PG.lic.checks++%3;
  if(n===0){ pgPill(); toast('The license check could not be completed.'); }
  else if(n===1){ pgPill(); toast('OfficeKit couldn’t check your license because this Mac’s date and time look wrong. Check them in System Settings, then try again.'); }
  else setLic('active');
};

/* ── activation page (the redesign's page and success moment, with today's copy, fields and errors) ── */
const PG_ACT_ERR=[['INPUT','Enter a valid purchase email and license key and try again.'],['RESP','The licensing service returned an invalid response. No license was saved.'],['BAD','The email or license key is not valid. Check both and try again.'],['FULL','This license is already in use on another Mac. Deactivate it there, or contact support.'],['OFF','The licensing service is unavailable. Try again when you are online.'],['CONFIG','License verification is not configured in this build.'],['KEYCHAIN','macOS Keychain could not store or read the device license safely.'],['FAIL','Activation could not be completed. Try again.']];
function renderActivate(){
  const p=st.pending;
  crumbs([['Activate OfficeKit']]);
  const why=p&&p.label?`<div class="unlockfor"><span class="well">${ico(p.icon||'lock')}</span><span>${esc(p.label)} opens as soon as you’re done.</span></div>`:'';
  $('#v-activate').innerHTML=`<div class="actpage"><div class="acard" id="acard">
    <div class="amark"><svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#icon"/></svg><span class="aseal" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6.5 12.5l3.5 3.5 7.5-8"/></svg></span></div>
    <div class="ahead"><h1>Activate OfficeKit</h1><p>Enter the email you purchased with and the license key we sent you.</p></div>
    <div class="aform">${why}
      <div class="fields">
        <div class="fld"><label for="a-email">Purchase email</label><div class="input"><input id="a-email" type="email" maxlength="254" placeholder="you@example.com" autocomplete="email" aria-describedby="amsg"></div></div>
        <div class="fld"><label for="a-key">License key</label><div class="input"><input id="a-key" type="password" maxlength="512" class="mono" placeholder="Paste your license key" autocomplete="off" spellcheck="false" aria-describedby="amsg"></div><div class="help">Prototype: any key activates. A key containing FULL, OFF, BAD, RESP, KEYCHAIN, CONFIG, INPUT or FAIL shows that error.</div></div>
      </div>
      <p class="pg-afine">OfficeKit checks both online once. After that it works offline on this Mac. Your email and key are not saved.</p>
      <p class="amsg" id="amsg" role="status" aria-live="polite"></p>
      <button class="btn primary awide" id="a-go">Activate license</button>
      <p class="afoot">${PG.lic.noBuy?'':`<span data-pg-buy${pgBuys()?'':' hidden'}>No license key yet? <a class="link" data-act="buy">Buy now ↗</a><br></span>`}Calculators, converters and developer tools stay free either way.</p>
    </div></div></div>`;
  hydrate($('#v-activate'));
  setScene('activate'); countButtons();
  setTimeout(()=>{ const e=$('#a-email'); e&&!$('#v-activate').contains(document.activeElement)&&e.focus({preventScroll:true}); },60); // never out of a field already in use
}
async function doActivate(){
  const ei=$('#a-email'), ki=$('#a-key'), m=$('#amsg'), b=$('#a-go'); if(!b||b.disabled) return;
  const e=ei.value.trim(), k=ki.value.trim();
  m.className='amsg'; ei.removeAttribute('aria-invalid');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)||e.length>254){ m.className='amsg err'; m.textContent='Enter the email you purchased with to continue.'; ei.setAttribute('aria-invalid','true'); ei.focus(); return; }
  if(!k){ m.className='amsg err'; m.textContent='Enter your license key to continue.'; ki.focus(); return; }
  b.disabled=true; b.innerHTML='<span class="spin"></span>Activating…';
  m.className='amsg pg-work'; m.textContent='Verifying your email and key, and binding this device securely…';
  await sleep(1100);
  b.disabled=false; b.textContent='Activate license';
  const hit=PG_ACT_ERR.find(x=>k.toUpperCase().includes(x[0]));
  if(hit){ m.className='amsg err'; m.textContent=hit[1]; return; }
  ei.value=''; ki.value='';
  setLic('active',true); activated();
}
function activated(){
  const c=$('#acard'), p=st.pending;
  const form=$('.aform',c), head=$('.ahead',c), rm=RM.matches;
  const after=`<div class="aopen">${UNLOCKED.map((u,i)=>`<span class="achip" style="--i:${i}"><span class="well">${ico(u[1])}</span>${u[0]}</span>`).join('')}</div>
    <button class="btn primary awide" id="a-cont" data-act="actcontinue">${p&&p.label?'Continue to '+esc(p.label):'Continue'}</button>
    ${p?'':'<p class="afoot"><a class="link" data-act="actagents">Let your AI agents use OfficeKit</a></p>'}`;
  let fade=null;
  const finish=()=>{
    form.outerHTML=`<div class="adone">${after}</div>`;
    head.innerHTML=`<h1>OfficeKit is activated on this Mac</h1><p role="status">${licMacs()}. Your signed license works offline.</p>`;
    if(fade) fade.cancel();
    c.classList.add('done'); hydrate(c); countButtons();
    if(!rm) head.animate([{opacity:0,transform:'translateY(6px)',filter:'blur(4px)'},{opacity:1,transform:'none',filter:'blur(0)'}],{duration:420,easing:EASE_OUT});
    setTimeout(()=>{ const b=$('#a-cont'); b&&b.focus({preventScroll:true}); },rm?0:700);
  };
  if(rm) return finish();
  fade=head.animate([{opacity:1},{opacity:0}],{duration:160,fill:'forwards'});
  form.style.overflow='hidden';
  form.animate([{height:form.offsetHeight+'px',opacity:1},{height:'0px',opacity:0}],{duration:320,easing:'cubic-bezier(.45,0,.15,1)',fill:'forwards'}).onfinish=finish;
}
function licenceDetails(){
  winAway(false);
  const L=PG.lic;
  if(unlocked()){
    const rows=L.unreadable?[['Status','Activated'],['Edition','Paid'],['Devices','—'],['Last checked','—'],['Activation ID','—']]
      :[['Status','<span class="chip-ok">Activated</span>'],['Edition','Paid'],['Macs',LIC.allowed>1?`${LIC.used} of ${LIC.allowed} in use`:'This Mac'],['Last checked',L.overdue?`${PG_LAST}, 09:41`:'Today, 09:41'],...(L.overdue?[['Works offline',`Until ${PG_PAUSE}`]]:[]),['Activation ID','<span class="mono">act_7Q…9F1c</span>']];
    sheet(`<h2>OfficeKit is activated</h2><p class="sub">This Mac is licensed. OfficeKit checks your license once a week when you’re online, and keeps working offline for up to 60 days between checks.</p>
    <dl class="dl">${rows.map(r=>`<dt>${r[0]}</dt><dd>${r[1]}</dd>`).join('')}</dl>
    ${L.unreadable?'<p class="amsg" role="status">License details are unavailable right now.</p>':`<div class="licmacs"><h3>Moving to another Mac?</h3><p class="faint">A license works on one Mac at a time. Deactivate this one first, then activate the other with the same key.</p></div>`}
    <div class="acts"><a class="link red pg-left" data-act="deactivate">Deactivate this Mac…</a>${L.unreadable?'':'<button class="btn" data-act="copydetails">Copy details</button>'}<button class="btn primary" data-act="close">Close</button></div>`);
  } else {
    const sub={checking:'Checking your license…',locked:'OfficeKit is not activated on this Mac.',expired:'OfficeKit couldn’t check your license for 60 days.',revoked:'This license is no longer active.',removed:'This Mac was removed from your license.'}[st.lic]||'OfficeKit is not activated on this Mac.';
    sheet(`<h2>Your OfficeKit license</h2><p class="sub">${sub}</p><dl class="dl"><dt>Status</dt><dd><span class="chip-n">${st.lic==='checking'?'Checking':st.lic==='expired'?'Offline too long':st.lic==='revoked'?'Revoked':st.lic==='removed'?'Removed':'Not activated'}</span></dd><dt>Free tools</dt><dd>Calculators, converters and developer tools</dd></dl>
    <div class="acts">${pgBuys()?'<a class="link pg-left" data-act="buy">Buy now ↗</a>':''}${st.lic==='expired'?'<button class="btn" data-act="checknow">Check now</button>':st.lic==='checking'?'':'<button class="btn" data-act="activate">Activate…</button>'}<button class="btn primary" data-act="close">Close</button></div>`);
  }
  setScene('licence');
}
/* Deactivating asks for the email and key again, so a seat is only freed by its owner. */
function deactivate(){
  sheet(`<h2>Deactivate OfficeKit on this Mac?</h2><p class="sub pg-what"><b>What happens:</b> your seat is freed so you can activate another Mac, and OfficeKit locks on this one. The free tools keep working. You can activate again any time with your email and license key.</p>
  <div class="fields pg-dfields"><div class="fld"><label for="d-email">Purchase email</label><div class="input"><input id="d-email" type="email" maxlength="254" autocomplete="email" placeholder="you@example.com" aria-describedby="dmsg"></div></div>
  <div class="fld"><label for="d-key">License key</label><div class="input"><input id="d-key" type="password" maxlength="512" autocomplete="off" placeholder="Paste your license key" aria-describedby="dmsg"></div><div class="help">Prototype: a key containing OFF shows the offline error.</div></div></div>
  <p class="amsg" id="dmsg" role="status" aria-live="polite"></p>
  <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" id="d-go" data-act="dodeactivate">Deactivate</button></div>`);
  setTimeout(()=>{ const e=$('#d-email'); e&&e.focus({preventScroll:true}); },60);
}
PG_ACT.dodeactivate=async()=>{
  const ei=$('#d-email'), ki=$('#d-key'), m=$('#dmsg'), b=$('#d-go'); if(!b||b.disabled) return;
  const e=ei.value.trim(), k=ki.value.trim(); m.className='amsg';
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)||e.length>254){ m.className='amsg err'; m.textContent='Enter the email you purchased with to continue.'; ei.focus(); return; }
  if(!k){ m.className='amsg err'; m.textContent='Enter your license key to continue.'; ki.focus(); return; }
  b.disabled=true; m.className='amsg pg-work'; m.textContent='Freeing this Mac’s seat…';
  await sleep(1000); b.disabled=false;
  if(/OFF/i.test(k)){ m.className='amsg err'; m.textContent='Could not reach the licensing service. Nothing was changed and this Mac is still activated. Try again when you are online.'; b.textContent='Try again'; return; }
  ei.value=''; ki.value=''; closeSheet(); setLic('locked',true); toast('This Mac was deactivated. The free tools keep working.');
};
/* The License page (today's "Your OfficeKit license"), reached from "See what unlocks". */
function renderUnlock(){
  crumbs([['Your OfficeKit license']]);
  const row=x=>`<div class="li"><b>${x[0]}<span class="faint" style="display:block;font-weight:400;font-size:12.5px;font-family:var(--font)">${x[1]}</span></b></div>`;
  $('#v-unlock').innerHTML=`<div class="tool" style="max-width:900px"><div class="unlockhero"><svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#icon"/></svg><div><p class="pg-eyebrow">OfficeKit license</p><h1>Your OfficeKit license</h1><p>${PG.lic.noBuy?'Activate a key you already have.':'Buy a license on officekit.app, or activate a key you already have.'}</p></div></div>
  <div class="split" style="grid-template-columns:1fr 1fr;margin-top:20px">
    <div class="card"><h2>Free, always</h2><div class="rlist">${[['Calculators and unit converters','Loans, tax, dates, units, colors'],['Developer and text tools','JSON, Base64, JWT, diff, regex, QR'],['This Mac, live','CPU, memory, storage, network, battery'],['Look inside any tool','Open it and see how it works before you buy']].map(row).join('')}</div></div>
    <div class="card" style="box-shadow:var(--shadow),0 0 0 1.5px var(--accent)"><h2 style="color:var(--accent-ink)">Unlock every tool</h2><div class="rlist">${[['Every PDF and image tool','Merge, compress, edit, sign, convert, remove backgrounds'],['Free up space','Clean caches, duplicates, old downloads, apps and leftovers'],['Voice','Speech to text, Meeting Notes with action items, Speech Coach'],['Privacy','Find and mask personal information, password generator'],['Finance','Bank statements to Excel, invoices, quotes and receipts'],['Your AI agents','Claude Code, Codex and Cursor run OfficeKit tools'],['Clipboard history and snippets','Everything you copy, searchable; text by keyword']].map(row).join('')}</div>
      <p class="faint pg-unote">One-time payment; your key arrives by email right after checkout.</p></div></div>
  <div class="pg-uacts">${pgBuys()?'<button class="btn primary" data-act="buy">Buy now ↗</button>':''}<button class="btn${pgBuys()?'':' primary'}" data-act="activate">Activate a license key</button><a class="link" data-nav="tools">Browse available tools</a></div>
  <p class="faint pg-unote">A license is for one Mac. You can move it: deactivate here, then activate the other Mac.</p></div>`;
  countButtons();
}

/* ── shared recording (one at a time across Voice Transcription and Meeting Notes) ── */
setInterval(()=>{
  const r=PG.rec; if(!r) return;
  const ms=Date.now()-r.t0;
  $$('[data-pgtimer]').forEach(e=>e.textContent=pgClock(Math.floor(ms/1000)));
  if(!RM.matches) $$('.pg-wave i').forEach(i=>i.style.height=(4+Math.random()*34)+'px');
  const lv=$('[data-pglive]'); if(lv&&r.owner==='voice_transcription'){ const w=Math.min(WORDS.length,Math.floor(ms/450)); lv.textContent=w?WORDS.slice(0,w).join(' '):'Waiting for speech…'; }
},250);
const pgRecName=()=>PG.rec&&BYID[PG.rec.owner]?BYID[PG.rec.owner].n:'another tool';
function pgSteps(kind,panel,src){
  // While any recording runs the steps stay hidden (like today's app): the recorder says where it is recording.
  if(!['record','file','import'].includes(panel)||PG.rec) return '';
  const steps=[{id:'model',done:pgReady(),req:1}];
  if(panel==='record'){ steps.push({id:'microphone',done:pgOk('microphone'),req:1}); if(kind==='meeting'&&src==='both') steps.push({id:'screen',done:pgOk('screen'),req:1}); if(kind==='voice') steps.push({id:'accessibility',done:pgOk('accessibility'),req:0}); }
  const miss=steps.filter(s=>s.req&&!s.done).length; if(!miss) return '';
  const m=PG.model, busy=m.state==='starting'||m.state==='downloading'; let n=0;
  const act=id=>`<a class="link acc" data-pgallow="${id}">${pgHow(id)==='settings'?'Open System Settings':'Allow'}</a>`;
  const row=s=>{ const mark=s.done?ico('check'):s.req?String(++n):'·';
    const [t,sub,a]=s.id==='model'?['Download a speech model',busy||m.state==='failed'?pgModelText():s.done?'Model ready. Speech to text works offline.':`${pgModel()[1]}${pgModel()[2]?' · '+pgModel()[2]:''} · change it in Settings › Dictation`,s.done||busy?'':`<a class="link acc" data-pgdl>${m.state==='failed'?'Retry download':'Download'}</a>`]
      :s.id==='microphone'?['Allow the microphone','macOS asks once',s.done?'':act('microphone')]
      :s.id==='screen'?['Allow this Mac’s audio','Screen & System Audio Recording, to hear the other people on a call',s.done?'':act('screen')]
      :['App control (optional)','Only needed to type dictation into other apps',s.done?'':act('accessibility')];
    return `<li class="pg-step${s.done?' done':''}"><span class="pg-n" aria-hidden="true">${mark}</span><span class="pg-st"><b>${t}</b><small ${s.id==='model'?'data-pgm="t"':''} class="${s.id==='model'&&m.state==='failed'?'err':''}">${esc(sub)}</small>${s.id==='model'&&m.state==='downloading'?`<span class="prog" role="progressbar" aria-label="Speech model setup progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${m.pct}"><i data-pgm="b" style="width:${m.pct}%"></i></span>`:''}</span>${a}</li>`; };
  return `<div class="pg-setup" role="group" aria-labelledby="pg-stt"><p class="pg-stt" id="pg-stt">${miss} ${miss===1?'step':'steps'} before you can ${panel==='record'?'record':'transcribe'}</p><ol>${steps.map(row).join('')}</ol></div>`;
}

/* ── Voice Transcription ── */
const PG_FAIL={'no-speech':'No speech heard','capture-error':'Capture error','model-error':'Speech model error','cleanup-failed':'Cleanup failed','cancelled':'Cancelled'};
PG.hist=[
  {id:1,kind:'RECORDING',text:'Okay so the plan for Thursday is to finish the review in the morning, then send the summary to the whole team before lunch.',src:'Recording',when:'Today, 10:42',days:30,secs:14},
  {id:2,kind:'DICTATION',text:'Remind the team the review moved to Thursday at two.',src:'Slack',when:'Today, 09:15',days:30,secs:4,steps:{rec:4.2,speech:3.6,level:-18,heard:'remind the team the review moved to thursday at two',clean:'Remind the team the review moved to Thursday at two.',to:'Slack'}},
  {id:3,kind:'DICTATION',text:'',src:'Mail',when:'Today, 08:58',days:30,fail:'no-speech',steps:{rec:3.1,speech:0,level:-52}},
  {id:4,kind:'DICTATION',text:'Send the deck.',src:'Mail',when:'Yesterday, 17:20',days:29,secs:5,lost:70,steps:{rec:5.4,speech:4.8,level:-21,heard:'send the deck to priya before the review on thursday',clean:'Send the deck.',to:'Mail'}},
  {id:5,kind:'DICTATION',text:'',src:'Notes',when:'Yesterday, 11:03',days:29,fail:'capture-error',msg:'No sound from “AirPods Pro” · check System Settings › Sound › Input',steps:{}},
  {id:6,kind:'FILE',text:'Notas de la entrevista, segunda parte. Hablamos del traslado a Bristol y de la fecha de inicio en marzo.',translation:'Interview notes, part two. We talked about the move to Bristol and the start date in March.',src:'entrevista-parte-2.m4a',when:'16 Dec, 14:05',days:27,secs:291}];
const pgFailSummary=h=>h.fail==='no-speech'?`Nothing was transcribed. Recorded ${h.steps.rec.toFixed(1)} s, loudest level ${h.steps.level} dB.`:h.fail==='capture-error'?h.msg:'';
function pgStepsView(h){
  const S=h.steps, sec=(t,badges,body,num)=>`<li class="pg-sec"><p class="pg-sech">${num?`<span class="pg-sn">${num}</span>`:''}<b>${t}</b>${badges||''}</p>${body}</li>`;
  const badge=(t,tone)=>`<span class="pg-badge ${tone||''}">${t}</span>`, skip=t=>`<p class="faint pg-skip">${t}</p>`, diag=(t,tone)=>`<p class="pg-diag ${tone}">${t}</p>`;
  const parts=[];
  if(h.fail==='capture-error'){
    parts.push(sec('Microphone',badge('no recording','bad'),`<p>${esc(h.msg)}</p>`,1),sec('Speech model','',skip('Skipped.'),2),sec('Cleanup, translation and polish','',skip('Skipped.')),sec('Final text','',skip('Nothing was pasted.')));
  } else if(h.fail==='no-speech'){
    parts.push(sec('Microphone',badge('no speech','bad'),`<p class="pg-meta">Recorded ${S.rec.toFixed(1)} s · no speech detected · loudest level ${S.level} dB</p>${diag('The recording was too quiet to count as speech, so nothing was sent to the speech model. Check the input device and its volume in System Settings → Sound.','bad')}`,1),
      sec('Speech model',`<span class="pg-sm">${pgModel()[1]}</span>`,skip('Skipped, there was no speech.'),2),sec('Cleanup, translation and polish','',skip('Skipped.')),sec('Final text','',skip('Nothing was pasted.')));
  } else {
    parts.push(sec('Microphone','',`<p class="pg-meta">Recorded ${S.rec.toFixed(1)} s · speech found ${S.speech.toFixed(1)} s (${(S.rec-S.speech).toFixed(1)} s of silence trimmed) · loudest level ${S.level} dB</p><p class="pg-meta">Raw audio kept until Sun 10:15 · <a class="link" data-pgfinder>Show in Finder</a></p>`,1),
      sec('Speech model (raw)',`<span class="pg-sm">${pgModel()[1]} · ${pgWords(S.heard)} words</span>`,`<p class="pg-quote">${esc(S.heard)}</p>`,2),
      sec('Cleanup',h.lost?badge(`lost ${h.lost}% of words`,'warn'):badge('changed'),`<p class="pg-quote">${esc(S.clean)}</p>${h.lost?diag(`This level removed ${h.lost}% of the words. Turn off Smart cleanup in Speech-to-Text and dictate again to compare.`,'warn'):''}`,3),
      sec('Final text','',`<p class="pg-meta">Pasted into ${esc(S.to)}</p>`));
  }
  return `<div class="card pg-detail" role="region" aria-label="How this transcript was made"><a class="link" data-pgv="back">← History</a><p class="pg-dtitle">${esc(h.when)} · Push-to-talk</p><ol class="pg-secs">${parts.join('')}</ol><p class="faint pg-fine">Esc closes this view.</p></div>`;
}
/* A redraw keeps the reader's place in the transcript and the keyboard on the round Start/Stop button. */
const pgKeep=v=>{ const top=$('.pg-ta',v)?.scrollTop||0, rec=!!document.activeElement?.closest?.('.recbtn'); return ()=>{ if(top&&$('.pg-ta',v)) $('.pg-ta',v).scrollTop=top; if(rec) $('.recbtn',v)?.focus(); }; };
BESPOKE.dictation=(spec,v,t)=>{
  const ts=tstate(spec); ts.tab=ts.tab||'Record';
  const panel=()=>({Record:'record','Transcribe a file':'file',History:'history'})[ts.tab];
  const mine=()=>!!PG.rec&&PG.rec.owner===spec.id, other=()=>!!PG.rec&&PG.rec.owner!==spec.id;
  if(!PG.voiceChecked) setTimeout(()=>{ PG.voiceChecked=true; if(st.spec===spec) draw(); },450);
  const draw=()=>{
    pgPage(spec,draw);
    const p=panel(), r=ts.result&&ts.result.tab===ts.tab?ts.result:null, steps=r||mine()?'':pgSteps('voice',p);
    let ready='';
    if(mine()) ready=pgReadyLine('rec',['Recording','Microphone']);
    else if(!PG.voiceChecked) ready=pgReadyLine('off',['Checking speech setup…'],'Dictation settings');
    else if(!steps) ready=pgReadyLine('ok',['Ready',pgModel()[1],'English',...(p==='record'?['Microphone']:[])],'Dictation settings');
    let body='';
    if(r){
      const tabs=['Transcript',...(r.translation?['English translation']:[])], rt=tabs.includes(ts.rt)?ts.rt:'Transcript', inHist=PG.hist.some(h=>h.id===r.historyId);
      body=`<div class="rcard rise"><div class="ttabs pg-rtabs" role="tablist" aria-label="Result">${tabs.map(x=>`<button role="tab" aria-selected="${x===rt}" data-pgrt="${x}">${x}</button>`).join('')}</div><div class="rbody">
        <textarea class="ta pg-ta" data-pgedit maxlength="262144" aria-label="${rt==='Transcript'?'Transcript text':'Editable English translation'}">${esc(rt==='Transcript'?r.text:r.translation)}</textarea>
        <p class="pg-meta">${pgClock(r.secs)} · ${pgWords(rt==='Transcript'?r.text:r.translation)} words · ${inHist?'Saved to History':'Not in History'} · <a class="link" data-pgv="edit">Edit</a> · <a class="link" data-pgv="again">${r.from==='file'?'Transcribe another file':'Start a new recording'}</a> · <a class="link red" data-pgv="del">Delete</a></p>
        ${ts.msg?`<p class="pg-msg ${ts.msgTone||''}" role="status">${esc(ts.msg)}</p>`:''}</div></div>`;
    } else if(p==='record'){
      if(steps) body=steps;
      else body=`<div class="card rec pg-rec">${mine()?`<button class="recbtn on" data-pgv="stop" aria-label="Stop recording">${ico('stop')}</button><b class="pg-mict">Stop recording</b><div class="timer" data-pgtimer role="timer" aria-label="Recording time">${pgClock(Math.floor((Date.now()-PG.rec.t0)/1000))}</div><div class="wave pg-wave" aria-hidden="true">${'<i></i>'.repeat(40)}</div><p class="pg-livelbl">Live transcript</p><p class="muted pg-live" data-pglive role="status" aria-live="polite">Waiting for speech…</p>`
        :`<button class="recbtn" data-pgv="start" aria-label="Start recording" ${other()?'disabled':''}>${ico('mic')}</button><b class="pg-mict">${other()?`Recording in ${esc(pgRecName())}`:'Start recording'}</b><p class="faint pg-mich">${other()?'Stop that recording first.':PG.setupOn.dictation?`Or hold ${esc(PG.keys.dictation)} in any app to dictate where you type`:'To dictate into any app, turn on <a class="link" data-act="gotoset" data-s="dictation">Hold a key to dictate</a> in Settings.'}</p>`}
        ${ts.recErr?`<p class="pg-err" role="alert">${esc(ts.recErr)}</p>`:''}</div>${mine()?'':pgDemo([['recerr','show a recording that heard nothing']])}`;
    } else if(p==='file'){
      body=steps||`<div class="drop" data-drop><span class="di">${ico('wave')}</span><div><b>Transcribe a recording on this Mac</b><span>WAV, MP3 or M4A · up to 64 MB and five minutes · <a class="link" data-pgv="file">Choose file…</a></span>${ts.fileMsg?`<span class="pg-fmsg ${ts.fileTone||''}" role="status">${esc(ts.fileMsg)}</span>`:''}</div></div>
        <p class="faint pg-hint">A recorded meeting? <a class="link" data-pgmeet>Make meeting notes from it in Meeting Notes</a></p>${pgDemo([['nospeech','show a file with no speech']])}`;
    } else if(ts.detail&&PG.hist.find(h=>h.id===ts.detail)){
      body=pgStepsView(PG.hist.find(h=>h.id===ts.detail));
    } else {
      const n=PG.hist.length;
      body=`<div class="card pg-hist"><h2 id="pg-hh">History</h2>${n?`<ul class="pg-hlist" aria-labelledby="pg-hh">${PG.hist.map(h=>{ const can=h.text||h.steps;
        return `<li class="pg-hrow"><span class="pg-kind" data-kind="${h.kind}">${h.kind}</span><div class="pg-hbody"><p class="pg-htext${can?' open':''}${h.text?'':' fail'}" ${can?`tabindex="0" role="button" data-pg${h.text?'open':'steps'}="${h.id}" title="${h.text?'Open this transcript':'See how this attempt went'}"`:''}>${esc(h.text||pgFailSummary(h))}</p>
          <span class="pg-hmeta"><span>${esc(h.when)}</span><span>${esc(h.src)}</span><span>${PG.autoClear?`Auto-clears in ${h.days} ${h.days===1?'day':'days'}`:'Auto-clear off'}</span>${h.fail?`<span class="pg-flag ${['no-speech','capture-error','model-error'].includes(h.fail)?'bad':'warn'}">${PG_FAIL[h.fail]}</span>`:h.lost?'<span class="pg-flag warn">Words lost</span>':''}${h.steps?`<a class="link" data-pgsteps="${h.id}" aria-label="Show how the transcript from ${esc(h.when)} was made">How it was made</a>`:h.kind==='DICTATION'?'<span>No steps recorded</span>':''}</span>${h.fb?`<span class="pg-fb" role="status">${esc(h.fb)}</span>`:''}</div>
          <div class="pg-hact">${h.text?`<a class="link" data-pgopen="${h.id}" aria-label="Open the transcript from ${esc(h.when)}">Open</a><button class="row-act pg-ia" data-pgcopy="${h.id}" title="Copy transcript" aria-label="Copy transcript">${ico('copy')}</button><button class="row-act pg-ia" data-pgdlh="${h.id}" title="Download transcript" aria-label="Download transcript">${ico('download')}</button>`:''}<button class="row-act pg-ia" data-pgrm="${h.id}" title="Remove transcript" aria-label="Remove transcript from ${esc(h.when)}">${ico('trash')}</button></div></li>`; }).join('')}</ul>`
        :'<p class="muted pg-empty">Recordings, files and dictation from other apps appear here.</p>'}
        <p class="pg-foot">${n} ${n===1?'transcript':'transcripts'} · stored on this Mac · ${PG.autoClear?`Kept ${PG.autoClear} days`:'Kept until you remove them'} · <a class="link" data-act="gotoset" data-s="dictation">Change in Settings</a>${n?' · <a class="link red" data-pgv="clearall">Clear all</a>':''}</p></div>`;
    }
    const keep=pgKeep(v);
    v.innerHTML=`<div class="tool">${tabsHTML(spec,ts)}${ready}${lockLine(t)}${body}<p class="faint" style="font-size:12.5px;margin-top:16px">Related: <a class="link" data-tool="meeting_notes">Meeting Notes</a> records a call and gets decisions and action items. <a class="link" data-tool="speech_coach">Speech Coach</a> shows how you’re pacing.</p></div>`;
    hydrate(v); keep();
    if(mine()) ownBar('Recording on this Mac',[]);
    else if(r) ownBar(`${ico('check')}Transcribed on this Mac`,[{l:ts.copied?'Copied ✓':'Copy',fn:copy},{l:'Download .txt',p:1,ic:'download',fn:download}],'ok');
    else if(p==='record') ownBar(steps?'Set up what is listed above to record':other()?`Recording in ${esc(pgRecName())}`:'',[]);
    else ownBar('',[]);
  };
  const start=()=>{ if(PG.rec||pgSteps('voice','record')) return; PG.rec={owner:spec.id,t0:Date.now()}; ts.recErr=''; draw(); };
  const stop=()=>{ const secs=Math.floor((Date.now()-PG.rec.t0)/1000); PG.rec=null;
    if(secs<2){ ts.recErr='Recording stopped. No speech has been recognized yet.'; draw(); return; }
    const text=WORDS.slice(0,Math.max(4,Math.min(WORDS.length,Math.round(secs*2.2)))).join(' ')+'.', id=Date.now();
    PG.hist.unshift({id,kind:'RECORDING',text,src:'Recording',when:pgNow(),days:PG.autoClear||0,secs});
    ts.result={text,secs,from:'record',historyId:id,tab:'Record'}; ts.rt='Transcript'; ts.msg='The transcript is ready and saved on this Mac.'; ts.msgTone=''; draw(); };
  const activeText=()=>{ const r=ts.result; return ts.rt==='English translation'?r.translation:r.text; };
  const copy=paidOr(t,'Speech to text',()=>{ if(!activeText().trim()) return; ts.copied=true; ts.msg='Copied to the clipboard.'; ts.msgTone='ok'; draw(); clearTimeout(ts.ct); ts.ct=setTimeout(()=>{ ts.copied=false; if(st.spec===spec) draw(); },1600); });
  const download=paidOr(t,'Speech to text',()=>{ ts.msg=`${ts.rt==='English translation'?'English translation':'Transcript'} downloaded as a text file.`; ts.msgTone='ok'; draw(); });
  const openEntry=id=>{ const h=PG.hist.find(x=>x.id===id); if(!h||!h.text) return; ts.result={text:h.text,translation:h.translation,secs:h.secs||0,from:'history',historyId:h.id,tab:ts.tab}; ts.rt='Transcript'; ts.msg=''; draw(); };
  v.onclick=e=>{
    const q=s=>e.target.closest(s); let el;
    if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; ts.detail=null; draw(); return; }
    if((el=q('[data-pgrt]'))){ ts.rt=el.dataset.pgrt; ts.msg=''; draw(); return; }
    if((el=q('[data-pgdl]'))){ paidOr(t,'Speech to text',pgDownload)(); return; }
    if((el=q('[data-pgmeet]'))){ tstate(SPECS.meeting_notes).tab='Import a recording'; openToolNav('meeting_notes'); return; }
    if((el=q('[data-pgopen]'))){ openEntry(+el.dataset.pgopen); return; }
    if((el=q('[data-pgsteps]'))){ ts.detail=+el.dataset.pgsteps; draw(); return; }
    if((el=q('[data-pgfinder]'))){ toast('Shown in Finder'); return; }
    if((el=q('[data-pgcopy]'))){ const h=PG.hist.find(x=>x.id===+el.dataset.pgcopy); paidOr(t,'Speech to text',()=>{ h.fb='Complete transcript copied.'; draw(); })(); return; }
    if((el=q('[data-pgdlh]'))){ const h=PG.hist.find(x=>x.id===+el.dataset.pgdlh); paidOr(t,'Speech to text',()=>{ h.fb='Transcript downloaded as a text file.'; draw(); })(); return; }
    if((el=q('[data-pgrm]'))){ const id=+el.dataset.pgrm; paidOr(t,'Speech to text',()=>{ PG.hist=PG.hist.filter(x=>x.id!==id); draw(); })(); return; }
    if((el=q('[data-pgdemo]'))){ const k=el.dataset.pgdemo; if(k==='recerr'){ ts.recErr='No sound from “AirPods Pro” · check System Settings › Sound › Input'; } else if(k==='nospeech'){ ts.fileMsg='No speech was recognized in this audio file.'; ts.fileTone='err'; } draw(); return; }
    if((el=q('[data-pgv]'))){ const k=el.dataset.pgv;
      if(k==='start') paidOr(t,'Speech to text',start)();
      else if(k==='stop'){ if(e.detail<2) stop(); } // the second half of a double-click on Start lands here
      else if(k==='back'){ ts.detail=null; draw(); }
      else if(k==='edit'){ const a=$('[data-pgedit]',v); a&&a.focus(); }
      else if(k==='again'){ const from=ts.result.from; ts.result=null; ts.msg=''; if(from==='file') ts.tab='Transcribe a file'; else if(from!=='history') ts.tab='Record'; else ts.tab='Record'; draw(); }
      else if(k==='del') pgConfirm('Delete this transcript from this Mac?','It is removed from History too.','Delete',()=>{ const r=ts.result; PG.hist=PG.hist.filter(h=>h.id!==r.historyId); ts.result=null; if(r.from==='history') ts.tab='History'; ts.msg=''; draw(); toast('Transcript deleted from this Mac.'); });
      else if(k==='clearall') pgConfirm('Clear all transcripts?',`${PG.hist.length} transcripts are removed from this Mac.`,'Clear all',()=>{ PG.hist=[]; draw(); });
      else if(k==='file') paidOr(t,'Speech to text',async()=>{ if(pgSteps('voice','file')) return; ts.fileMsg='Choose an audio file to transcribe on this Mac…'; ts.fileTone=''; draw(); await sleep(900); if(st.spec!==spec) return;
        const h=PG.hist.find(x=>x.id===6)||{text:'Interview notes, part two. We talked about the move to Bristol and the start date in March.',secs:291}; const id=Date.now();
        PG.hist.unshift({id,kind:'FILE',text:h.text,translation:h.translation,src:'entrevista-parte-2.m4a',when:pgNow(),days:PG.autoClear||0,secs:h.secs});
        ts.fileMsg=''; ts.result={text:h.text,translation:h.translation,secs:h.secs,from:'file',historyId:id,tab:'Transcribe a file'}; ts.rt='Transcript'; ts.msg=h.translation?'Audio transcribed on this Mac, with an English translation.':'Audio transcribed on this Mac and saved to History.'; ts.msgTone=''; draw(); })();
      return; }
  };
  v.oninput=e=>{ if(e.target.matches('[data-pgedit]')&&ts.result){ const r=ts.result; if(ts.rt==='English translation') r.translation=e.target.value; else { r.text=e.target.value; const h=PG.hist.find(x=>x.id===r.historyId); if(h) h.text=r.text; } } };
  v.onkeydown=e=>{ const el=e.target.closest('[data-pgopen],[data-pgsteps]'); if(el&&e.key==='Enter'&&el.tagName==='P'){ e.preventDefault(); el.click(); } };
  draw();
};

/* ── Meeting Notes ── */
const PG_NOTES=`# Team sync · 18 Dec\n\n## Key Discussion Points\n- Q4 board pack is final; numbers checked against the ledger.\n- The design review moves to Thursday at 14:00.\n\n## Action Items & Next Steps\n- [ ] Sam: send the board pack to the directors by Friday\n- [ ] Priya: book the room for Thursday's review\n\n## Key Decisions\n- Ship the redesign behind a setting first.\n\n## Full Transcript\nSam: Okay, so the board pack is final…`;
const PG_TRANSCRIPT=`Sam: Okay, so the board pack is final. I checked the numbers against the ledger this morning.\nPriya: Great. Are we still on for the design review Wednesday?\nSam: Um, we was going to, but less people can make it, so let's move it to Thursday at two.\nPriya: Fine. I'll book the room and send a update to the team.`;
const PG_COACH_ROWS=[['we was going to','we were going to','Subject–verb agreement',2],['less people','fewer people','Word choice',0],['a update','an update','Articles',0]];
PG.meetings=[{id:'m1',title:'Team sync',when:'18 Dec 2026, 14:30',mins:24,items:2},{id:'m2',title:'Client kickoff · Northwind',when:'12 Dec 2026, 10:00',mins:41,items:5}];
BESPOKE['meeting-notes']=(spec,v,t)=>{
  const ts=tstate(spec); ts.tab=ts.tab||'Record'; ts.src=ts.src||'both';
  const panel=()=>({Record:'record','Import a recording':'import','Saved meetings':'saved'})[ts.tab];
  const mine=()=>!!PG.rec&&PG.rec.owner===spec.id, other=()=>!!PG.rec&&PG.rec.owner!==spec.id;
  const srcLabel=()=>ts.src==='both'?'Microphone + Mac audio':'Microphone only';
  const draw=()=>{
    pgPage(spec,draw); ts.rec=mine(); // read by parity-overlays (recording title)
    const p=panel(), r=ts.result, steps=r||ts.phase||mine()?'':pgSteps('meeting',p,ts.src);
    let ready='';
    if(mine()) ready=pgReadyLine('rec',['Recording',PG.rec.src==='both'?'Microphone + Mac audio':'Microphone']);
    else if(!steps&&!r&&!ts.phase&&p!=='saved') ready=pgReadyLine('ok',['Ready',pgModel()[1],srcLabel()],'Dictation settings');
    let body='';
    if(ts.phase==='making'){
      body=`<p class="pg-msg" role="status">${ts.from==='import'?'Audio transcribed on this Mac. Making the notes…':'The meeting transcript is saved on this Mac. Making the notes…'}</p><div class="card"><h2>${esc(ts.title||'Team sync')}</h2>${[ts.from==='import'?'Recording transcribed':'Recording saved','Transcript saved (in History)','Making the notes (about 20 s)'].map((s,i)=>`<div class="checkrow" style="cursor:default" aria-checked="${i<ts.step}" role="checkbox" aria-disabled="true"><span class="ck">${ico('check')}</span><span class="t">${s}</span>${i===ts.step?'<span class="pg-spin" aria-hidden="true"></span>':''}</div>`).join('')}</div>`;
    } else if(r){
      const tabs=['Notes','Transcript',...(r.coached&&PG.coach.on?['Coaching']:[])], rt=tabs.includes(ts.rt)?ts.rt:'Notes';
      let pane='';
      if(rt==='Notes') pane=ts.edited?`<p class="pg-empty">The transcript changed. <a class="link acc" data-pgmn="remake">Make the notes again</a></p>`:`<textarea class="ta pg-ta" data-pgnotes maxlength="262144" spellcheck="false" aria-label="Editable meeting notes Markdown" style="min-height:300px">${esc(r.notes)}</textarea>`;
      else if(rt==='Transcript') pane=`<textarea class="ta pg-ta" data-pgtr maxlength="262144" aria-label="Transcript text">${esc(r.transcript)}</textarea>`;
      else pane=`<div class="pg-ctiles"><div><span>Pace</span><b>146 <small>words/min</small></b></div><div><span>Filler words</span><b>9</b><small>3 per 100 words</small></div><div><span>Corrections</span><b>${PG_COACH_ROWS.length}</b><small>this meeting</small></div></div>
        <table class="pg-ctable" aria-label="Language corrections"><thead><tr><th scope="col">You said</th><th scope="col">Better</th><th scope="col">Why</th></tr></thead><tbody>${PG_COACH_ROWS.map(x=>`<tr><td><s>${esc(x[0])}</s>${x[3]?` <span class="faint">×${x[3]}</span>`:''}</td><td><b>${esc(x[1])}</b></td><td class="faint">${esc(x[2])}</td></tr>`).join('')}<tr><td>um, uh, erm <span class="faint">×9</span></td><td><b>pause instead</b></td><td class="faint">Filler words</td></tr></tbody></table>
        <p class="faint pg-fine">Private to you. Not part of the notes, Copy notes or the notes’ download. <a class="link" data-tool="speech_coach">See all coaching</a></p>`;
      body=`<div class="rcard rise"><div class="ttabs pg-rtabs" role="tablist" aria-label="Result">${tabs.map(x=>`<button role="tab" aria-selected="${x===rt}" data-pgrt="${x}">${x}</button>`).join('')}</div><div class="rbody">${pane}
        <p class="pg-meta">${r.mins} min · ${r.items} action items · ${r.saved?'Saved to Saved meetings':'Not saved yet'} · <a class="link" data-pgmn="edit">Edit notes</a> · <a class="link" data-pgmn="again">Record another</a> · <a class="link red" data-pgmn="del">Delete</a></p>
        ${ts.msg?`<p class="pg-msg ${ts.msgTone||''}" role="status">${esc(ts.msg)}</p>`:''}</div></div>`;
    } else if(p==='record'){
      const src=`<div class="card" ${mine()?'inert':''}><span class="lbl" id="pg-src">What to record</span><div role="radiogroup" aria-labelledby="pg-src">${[['both','Microphone + this Mac’s audio','For calls in Zoom, Meet, Teams…'],['mic','Microphone only','For a meeting in the room']].map(o=>`<div class="model" role="radio" tabindex="0" aria-checked="${ts.src===o[0]}" data-src="${o[0]}" style="padding:8px 0"><span class="rd"></span><span class="t"><b>${o[1]}</b><span>${o[2]}</span></span></div>`).join('')}</div></div>`;
      body=src+(steps?`<div style="margin-top:12px">${steps}</div>`:`<div class="card rec pg-rec" style="margin-top:12px">${mine()?`<button class="recbtn on" data-pgmn="stop" aria-label="Stop recording">${ico('stop')}</button><b class="pg-mict">Stop recording</b><div class="timer" data-pgtimer role="timer" aria-label="Recording time">${pgClock(Math.floor((Date.now()-PG.rec.t0)/1000))}</div><div class="wave pg-wave" aria-hidden="true">${'<i></i>'.repeat(40)}</div><p class="pg-livelbl">Live transcript</p><p class="muted">“…so the board pack is final, and the review moves to Thursday…”</p>`
        :`<button class="recbtn" data-pgmn="start" aria-label="Start the meeting recording" ${other()?'disabled':''}>${ico('mic')}</button><b class="pg-mict">${other()?`Recording in ${esc(pgRecName())}`:'Start the meeting recording'}</b><p class="faint pg-mich">${other()?'Stop that recording first.':'Your calendar meeting: <b>Team sync</b> at 14:30. Its title is used as the note’s name.'}</p>`}</div>`);
    } else if(p==='import'){
      body=steps||`<div class="drop" data-drop><span class="di">${ico('wave')}</span><div><b>Make notes from a recording</b><span>WAV, MP3 or M4A · up to 64 MB and five minutes · <a class="link" data-pgmn="file">Choose file…</a></span></div></div>`;
    } else {
      body=`<div class="card">${PG.meetings.length?`<ul class="pg-mlist" aria-label="Saved meetings">${PG.meetings.map(m=>`<li><span class="pg-kind" data-kind="MEETING">MEETING</span><span class="pg-mt"><b>${esc(m.title)}</b><span>${esc(m.when)} · ${m.mins} min · ${m.items} action items</span></span><a class="link" data-pgmopen="${m.id}" aria-label="Open ${esc(m.title)}">Open</a></li>`).join('')}</ul>`:'<p class="muted pg-empty">No saved meetings yet. Notes are saved here as soon as a recording stops.</p>'}</div>`;
    }
    const keep=pgKeep(v);
    v.innerHTML=`<div class="tool">${ts.phase?'':tabsHTML(spec,ts)}${ready}${lockLine(t)}${body}</div>`;
    hydrate(v); keep();
    if(mine()) ownBar('Recording · notes are made when you stop',[]);
    else if(ts.phase) ownBar('Making the notes…',[]);
    else if(r){ const rt=ts.rt||'Notes'; ownBar(r.saved?`${ico('check')}Notes saved`:'Saving…',[{l:ts.copied?'Copied ✓':rt==='Notes'?'Copy notes':'Copy',fn:copy},{l:rt==='Notes'?'Download .md':'Download .txt',p:1,ic:'download',fn:download}],r.saved?'ok':''); }
    else if(p==='record') ownBar(steps?'Set up what is listed above to record':other()?`Recording in ${esc(pgRecName())}`:'Decisions and action items are picked out of the transcript',[]);
    else ownBar('',[]);
  };
  const start=()=>{ if(PG.rec||pgSteps('meeting','record',ts.src)) return; PG.rec={owner:spec.id,t0:Date.now(),src:ts.src}; draw(); };
  const make=async(from)=>{ ts.from=from; ts.phase='making'; ts.title=from==='import'?'Imported recording':'Team sync';
    for(ts.step=0;ts.step<3;ts.step++){ draw(); await sleep(650); }
    ts.phase=null; ts.edited=false; ts.rt='Notes'; ts.msg='';
    ts.result={title:ts.title,notes:PG_NOTES,transcript:PG_TRANSCRIPT,mins:from==='import'?4:24,items:2,saved:false,coached:from!=='import',id:'m'+Date.now()};
    draw(); await sleep(700); ts.result.saved=true; PG.meetings.unshift({id:ts.result.id,title:ts.title,when:'Today, '+pgNow().slice(7),mins:ts.result.mins,items:2}); if(st.spec===spec) draw(); };
  const stop=()=>{ PG.rec=null; make('record'); };
  const copy=paidOr(t,'Meeting Notes',()=>{ ts.copied=true; ts.msg='Copied to the clipboard.'; ts.msgTone='ok'; draw(); clearTimeout(ts.ct); ts.ct=setTimeout(()=>{ ts.copied=false; if(st.spec===spec) draw(); },1600); });
  const download=paidOr(t,'Meeting Notes',()=>{ const rt=ts.rt||'Notes'; ts.msg=rt==='Notes'?`Saved ${ts.result.title}.md`:`${rt==='Coaching'?'Coaching':'Transcript'} downloaded as a text file.`; ts.msgTone='ok'; draw(); });
  v.onclick=e=>{
    const q=s=>e.target.closest(s); let el;
    if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; draw(); return; }
    if((el=q('[data-pgrt]'))){ ts.rt=el.dataset.pgrt; ts.msg=''; draw(); return; }
    if((el=q('[data-src]'))){ ts.src=el.dataset.src; draw(); return; }
    if((el=q('[data-pgdl]'))){ paidOr(t,'Meeting Notes',pgDownload)(); return; }
    if((el=q('[data-pgmopen]'))){ const m=PG.meetings.find(x=>x.id===el.dataset.pgmopen); ts.result={title:m.title,notes:PG_NOTES.replace('Team sync · 18 Dec',m.title),transcript:PG_TRANSCRIPT,mins:m.mins,items:m.items,saved:true,coached:m.id==='m1',id:m.id,from:'saved'}; ts.rt='Notes'; ts.edited=false; ts.msg=''; draw(); return; }
    if((el=q('[data-pgmn]'))){ const k=el.dataset.pgmn;
      if(k==='start') paidOr(t,'Meeting Notes',start)();
      else if(k==='stop'){ if(e.detail<2) stop(); }
      else if(k==='file') paidOr(t,'Meeting Notes',()=>make('import'))();
      else if(k==='edit'){ ts.rt='Notes'; draw(); const a=$('[data-pgnotes]',v); a&&a.focus(); }
      else if(k==='again'){ ts.result=null; ts.tab='Record'; ts.msg=''; draw(); }
      else if(k==='remake'){ ts.edited=false; ts.msg='Notes made again from the edited transcript.'; ts.msgTone='ok'; draw(); }
      else if(k==='del') pgConfirm('Delete these meeting notes from this Mac?','The notes and transcript are removed from Saved meetings.','Delete',()=>{ const r=ts.result; PG.meetings=PG.meetings.filter(m=>m.id!==r.id); ts.result=null; if(r.from==='saved') ts.tab='Saved meetings'; draw(); toast('Meeting notes deleted from this Mac.'); });
      return; }
  };
  v.oninput=e=>{ const r=ts.result; if(!r) return;
    if(e.target.matches('[data-pgnotes]')) r.notes=e.target.value;
    if(e.target.matches('[data-pgtr]')){ r.transcript=e.target.value; if(!ts.edited){ ts.edited=true; ts.msg='The transcript changed. Make the notes again from the Notes tab.'; ts.msgTone=''; const m=$('.pg-msg',v); if(m) m.textContent=ts.msg; else $('.rbody',v).insertAdjacentHTML('beforeend',`<p class="pg-msg" role="status">${esc(ts.msg)}</p>`); } } };
  draw();
};

/* ── Speech Coach ── */
PG.coach={on:true,paused:false,baseline:false,practice:false,busy:false,failStart:false,msg:'',dismissed:{},useful:{},
  sessions:[{ctx:'presentation',when:'18 Dec, 10:42',dur:'6 min',wpm:138,rate:2.4},{meeting:true,when:'17 Dec, 14:30',dur:'24 min',wpm:151,rate:3.1,corr:PG_COACH_ROWS},{ctx:'interview',when:'16 Dec, 16:05',dur:'12 min',wpm:146,rate:2.9},{ctx:'casual',when:'16 Dec, 09:20',dur:'4 min',wpm:129,rate:1.8},{ctx:'practice',when:'15 Dec, 18:10',dur:'5 min',wpm:155,rate:3.6}]};
const PG_CTX={casual:'Conversation',practice:'Practice session',presentation:'Presentation',interview:'Interview',dictation:'Dictation'};
BESPOKE['speech-coach']=(spec,v,t)=>{
  const ts=tstate(spec); ts.tab=ts.tab||'Overview'; const C=PG.coach;
  if(!PG.coachLoaded) setTimeout(()=>{ PG.coachLoaded=true; if(st.spec===spec) draw(); },500);
  const pat=(id,label,count,rule)=>{ const hid=!!C.dismissed[id];
    const text=id==='filler_words'?(hid?'You hid this filler pattern. Turn it back on to include it in your notes and trend.':`Filler words (um, uh, erm) appeared ${count} times. Try a short pause when you notice one.`)
      :(hid?`You hid the possible ${label} pattern. It remains excluded from this view.`:`Possible ${label} appeared ${count} times in recognized speech. Check each suggestion against the transcript and your meaning.`);
    return `<li class="pg-pat"><p>${text}</p>${rule&&!hid?`<p class="pg-rule"><span>Rule: ${esc(rule[0])}</span><span>Not: ${esc(rule[1])}</span><b>Say: ${esc(rule[2])}</b></p>`:''}<div class="pg-patacts"><label><input type="checkbox" class="pg-cb" data-pgpat="${id}" data-k="dismissed" ${hid?'checked':''} aria-label="${esc(label)} pattern Hide this tip"> Hide this tip</label><label><input type="checkbox" class="pg-cb" data-pgpat="${id}" data-k="useful" ${C.useful[id]?'checked':''} aria-label="${esc(label)} pattern This helped"> This helped</label></div></li>`; };
  const draw=()=>{
    pgPage(spec,draw);
    const micOff=!pgOk('microphone'), noModel=!pgReady(), state=!PG.coachLoaded?'checking':!C.on?'off':C.paused?'paused':'on';
    const ready=pgReadyLine(state==='on'&&!noModel?'ok':'off',[state==='checking'?'Checking Speech Coach…':state==='off'?'Live cues are off':state==='paused'?'Live cues are paused':noModel?'Live cues need the speech model':'Live cues are on in every app'],'Coach settings');
    let body='';
    if(ts.tab==='Overview'){
      const n=C.baseline?2:C.sessions.length?12:0, modelNotice=noModel?'Live cues need a speech model. Download one in Settings › Dictation; microphone audio stays on this Mac.':'';
      let status, retro;
      if(!PG.coachLoaded){ status='Loading local coaching history…'; retro=''; }
      else if(C.on&&micOff){ status='Speech Coach is enabled, but microphone monitoring is unavailable. Check microphone permission and input device in System Settings.'; retro='Your saved session notes remain available. Re-enable the coach after microphone access is restored.'; }
      else if(n<4){ status=modelNotice||(n?`Baseline building: ${n} of 4 comparable conversation sessions. Short samples do not count toward pace.`:'No completed sessions yet. Enable Speech Coach, then dictate naturally to build a private baseline.'); if(modelNotice&&n) status+=` Baseline building: ${n} of 4 sessions.`; retro='Progress will appear after four sessions. Next-session focus: pace.'; }
      else { status=modelNotice?`${modelNotice} ${n} practice sessions kept.`:`${n} sessions · 9 had enough speech for a pace estimate.`; retro='Filler words decreased from 3.4 to 2.4 per 100 words. Median pace changed from 151 to 142 words per minute. Compare this with your chosen target; faster is not automatically better. Practice goal: Stay near your pace range and pause between key points.'; }
      const full=PG.coachLoaded&&n>=4&&!(C.on&&micOff);
      body=`${full?`<div class="dash" style="grid-template-columns:repeat(3,1fr)"><div class="tile"><h3>Pace</h3><div class="big">142<small>words/min</small></div><div class="sub pg-ok">In range (110–160)</div></div><div class="tile"><h3>Filler words</h3><div class="big">2.4<small>per 100 words</small></div><div class="sub">↓ 1.0 since the sessions before</div></div><div class="tile"><h3>Sessions</h3><div class="big">${n}</div><div class="sub">Your usual pitch: 168 Hz</div></div></div>
        <div class="card" style="margin-top:12px">${nlTrend([4.1,3.8,3.9,3.2,3.4,2.9,3.1,2.6,2.5,2.4].map((rate,i)=>({rate,when:`${9+i} Dec`})))}</div>`:''}
        <div class="card" style="margin-top:12px"><p class="pg-cstatus" role="status" aria-live="polite">${esc(status)}</p>${C.paused&&C.on&&!micOff?'<p class="pg-cnote">Speech Coach is paused. Resume it from the OfficeKit menu bar controls.</p>':''}${retro?`<p class="pg-retro">${esc(retro)}</p>`:''}
        ${full?`<ul class="pg-pats" aria-label="Common speaking patterns">${pat('filler_words','filler',14)}${pat('grammar.subject_verb','mix-up between subject and verb (“the prices is”)',3,['A plural subject takes a plural verb (are, were, have). Only a singular subject takes is, was or has.','The prices is low.','The prices are low.'])}</ul>`:''}</div>
        ${C.practice?`<div class="card" style="margin-top:12px;border:1px solid var(--accent-soft)"><h2>Live workspace · listening, speak naturally</h2><div style="display:flex;gap:20px;align-items:baseline"><span style="font:600 26px var(--display)">142</span><span class="muted">WPM</span><span class="muted" style="margin-left:auto">um, uh ×2 · 3.1 per 100 words</span></div></div>`:''}
        ${C.msg?`<p class="pg-msg ${C.msgTone||''}" role="status">${esc(C.msg)}</p>`:''}
        <p class="faint pg-fine">Grammar and vocabulary suggestions need Apple’s on-device language model (macOS 26 and supported Apple Intelligence settings). Pace and pitch monitoring remain available.</p>
        ${pgDemo([['on','coach on'],['off','off'],['paused','paused'],['baseline',C.baseline?'with 12 sessions':'with 2 sessions'],['fail','a practice session that fails to start']])}`;
    } else {
      const S=C.sessions;
      body=`<div class="card"><h2 id="pg-csh">Speech Coach sessions</h2>${S.length?`<ul class="pg-slist" aria-labelledby="pg-csh">${S.map(s=>{ const kind=s.meeting?'MEETING':s.ctx==='practice'?'PRACTICE':s.ctx==='dictation'?'DICTATION':s.ctx.toUpperCase();
        return `<li><span class="pg-kind" data-kind="${kind}">${kind}</span><span class="pg-mt"><b>${s.meeting?'Meeting':PG_CTX[s.ctx]}</b><span>${s.when} · ${s.dur} · ${s.wpm} wpm · ${s.rate.toFixed(1)} fillers per 100 words</span>${s.corr?`<details class="pg-fold"><summary>${s.corr.length} corrections</summary><ul>${s.corr.map(c=>`<li><s>${esc(c[0])}</s> → <b>${esc(c[1])}</b> <span class="faint">${esc(c[2])}</span></li>`).join('')}</ul></details>`:''}</span></li>`; }).join('')}</ul>`
        :'<p class="muted pg-empty">No sessions yet. Turn on Speech Coach in Settings, then speak in any app or start a practice session.</p>'}
        <p class="pg-foot">Kept on this Mac: the numbers and a coached meeting’s corrections, never the audio${S.length?' · <a class="link red" data-pgc="clear">Clear coach history</a>':''}</p></div>`;
    }
    v.innerHTML=`<div class="tool">${tabsHTML(spec,ts)}${ready}${lockLine(t)}${pgBanner('microphone')}${body}</div>`;
    hydrate(v);
    ownBar(C.practice?'Practice session started':'',[{l:C.practice?'Stop practice session':'Start a practice session',p:!C.practice,red:C.practice,dis:C.busy||micOff,fn:paidOr(t,'Speech Coach',practice)}]);
  };
  const practice=async()=>{ if(C.busy) return; C.busy=true; draw(); await sleep(600); C.busy=false;
    if(!C.practice&&C.failStart){ C.failStart=false; C.msg='The practice session could not start.'; C.msgTone='err'; draw(); return; }
    C.practice=!C.practice; ts.live=C.practice;
    if(typeof poCoach==='function'){ if(C.practice){ PO_WS.mode='practice'; PO_COACH.meeting=false; poCoach(true); poWork(true); } else { poHide('pocoach'); poHide('powork'); clearInterval(PO_COACH.iv); } }
    C.msg=C.practice?'Practice session started. The coach window shows your cues; it is not saved as a transcript.':'Practice session ended. Its numbers are in Sessions.'; C.msgTone='';
    if(!C.practice) C.sessions.unshift({ctx:'practice',when:'Today, '+pgNow().slice(7),dur:'1 min',wpm:140,rate:2.2});
    if(st.spec===spec) draw(); };
  v.onclick=e=>{
    const q=s=>e.target.closest(s); let el;
    if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; draw(); return; }
    if((el=q('[data-pgdemo]'))){ const k=el.dataset.pgdemo; if(k==='on'){ C.on=true; C.paused=false; } else if(k==='off'){ C.on=false; } else if(k==='paused'){ C.on=true; C.paused=true; } else if(k==='baseline') C.baseline=!C.baseline; else if(k==='fail'){ C.failStart=true; C.msg='Prototype: the next Start fails.'; C.msgTone=''; } draw(); return; }
    if((el=q('[data-pgc="clear"]'))){ paidOr(t,'Speech Coach',()=>pgConfirm('Clear coach history?','Every session’s numbers and a coached meeting’s corrections are removed from this Mac.','Clear',()=>{ C.sessions=[]; draw(); }))(); return; }
  };
  v.onchange=e=>{ const c=e.target.closest('[data-pgpat]'); if(!c) return; if(!gate('Speech Coach','mic',()=>openTool(t.id,true))){ c.checked=!c.checked; return; } C[c.dataset.k][c.dataset.pgpat]=c.checked; draw(); };
  draw();
};
// Quick controls' Pause all also pauses the coach's live cues (it already pauses dictation and reminders).
PG_ACT.wrapPause=true;

/* ── Clipboard & Snippets Studio ── */
const PG_TF=[['trim','Trim',s=>s.trim()],['uppercase','UPPER',s=>s.toUpperCase()],['lowercase','lower',s=>s.toLowerCase()],['titlecase','Title',s=>s.toLowerCase().replace(/\b\w/g,c=>c.toUpperCase())],['slugify','Slugify',s=>s.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')],['strip_html','Strip HTML',s=>s.replace(/<[^>]*>/g,'')],['prettify_json','Format JSON',s=>JSON.stringify(JSON.parse(s),null,2)],['minify_json','Minify JSON',s=>JSON.stringify(JSON.parse(s))],['extract_urls','Extract URLs',s=>(s.match(/https?:\/\/\S+/g)||[]).join('\n')],['extract_emails','Extract Emails',s=>(s.match(/[\w.+-]+@[\w-]+\.[\w.]+/g)||[]).join('\n')]];
function pgClipData(){
  if(PG.clips) return;
  PG.clips=[...CLIPS.filter(c=>c[0]!=='dict'),['code','{"order": 1042, "status": "paid"}','Xcode','31 min'],['text','Hi {{name}}, your order {{number}} ships on {{date}}.','Mail','2 h']].map((c,i)=>({id:'c'+i,type:c[1].startsWith('{')||c[1].startsWith('SELECT')?'code':c[0],text:c[1],app:c[2],ago:c[3],pinned:!!c[4]}));
  PG.snips=SNIPS.map((s,i)=>({id:'s'+i,title:s[0],trigger:s[1],folder:s[2],content:s[3].replace(/\{(\w+)\}/g,'{{$1}}')}));
  PG.folders=['Personal','Work'];
  PG.dicts=CLIPS.filter(c=>c[0]==='dict').map((c,i)=>({id:'d'+i,type:'dict',text:c[1],app:c[2],ago:c[3]}));
}
BESPOKE.clipboard=(spec,v,t)=>{
  pgClipData();
  const ts=tstate(spec); ts.sel=ts.sel??0; ts.board=ts.board||'All Clips'; ts.folder=ts.folder||'All Folders'; ts.q=ts.q||'';
  const tab=()=>ts.tab||'History';
  const g=(fn)=>(...a)=>{ if(gate('Clipboard history','clip',()=>openTool(t.id,true))) fn(...a); };
  const match=x=>!ts.q||(x.text||x.content||'').toLowerCase().includes(ts.q.toLowerCase())||(x.title||'').toLowerCase().includes(ts.q.toLowerCase());
  const list=()=>tab()==='Snippets'?PG.snips.filter(s=>ts.folder==='All Folders'||s.folder===ts.folder).filter(match)
    :tab()==='Dictation'?PG.dicts.filter(match)
    :PG.clips.filter(c=>ts.board==='All Clips'||(ts.board==='Pinned Items'&&c.pinned)||(ts.board==='Code & JSON'&&c.type==='code')||(ts.board==='Links & URLs'&&c.type==='link')||(ts.board==='Images'&&c.type==='img')).filter(match);
  const cur=()=>{ const l=list(); return l[Math.min(ts.sel,l.length-1)]||null; };
  const body=x=>x.content??x.text;
  const many=(n,w)=>`${n} ${w}${n===1?'':'s'}`, stats=s=>`${many(s.length,'char')} · ${many(s.split(/\s+/).filter(Boolean).length,'word')} · ${many(s.split('\n').length,'line')}`;
  const listHTML=()=>{ const l=list(), snip=tab()==='Snippets';
    if(!l.length) return `<p class="muted pg-empty">${ts.q?'No clipboard items found':snip?'No snippets in this folder':tab()==='Dictation'?'No dictation transcripts yet. Dictate with your shortcut and they appear here.':'No clipboard items found'}</p>`;
    return l.map((c,i)=>{ const on=i===Math.min(ts.sel,l.length-1);
      return `<div class="pg-crow${on?' on':''}" role="option" aria-selected="${on}" tabindex="${on?0:-1}" data-pgclip="${i}">${c.type==='img'?'<span class="thumbimg"></span>':`<span class="well">${ico(snip?'snip':c.type==='link'?'link':c.type==='code'?'code':c.type==='dict'?'mic':'text')}</span>`}<span class="tx"><b>${esc((snip?c.title:c.text).split('\n')[0])}</b><span>${snip?`${esc(c.trigger||'No keyword')} · ${esc(c.folder)} · ${c.content.length} chars`:`${esc(c.app)} · ${esc(c.ago)} ago${c.type==='img'?'':` · ${many(c.text.length,'char')} · ${many(pgWords(c.text),'word')}`}`}</span></span>${c.pinned?`<span class="pg-pin" aria-label="Pinned">${ico('star')}</span>`:''}<span class="pg-racts">${snip?`<button class="row-act" data-pgsedit="${c.id}">Edit</button><button class="row-act pg-red" data-pgsrm="${c.id}">Remove</button>`:tab()==='History'?`<button class="row-act" data-pgpin="${c.id}">${c.pinned?'Unpin':'Pin'}</button><button class="row-act pg-red" data-pgcdel="${c.id}">Delete</button>`:''}</span></div>`; }).join(''); };
  const inspHTML=()=>{ const c=cur(); if(!c) return `<div class="pg-iempty">${ico('clip')}<b>Select an item to preview &amp; transform</b><span>Transform text, format JSON, or expand dynamic templates</span></div>`;
    const s=body(c), tpl=/\{\{\w+\}\}/.test(s), snip=tab()==='Snippets';
    return `<div class="pg-ihead"><h3>${esc(snip?c.title:(c.type==='img'?c.text:'Clip from '+c.app))}</h3><p class="faint" id="pg-istats">${c.type==='img'?'Image · 1440 × 900':stats(s)}</p></div>
      ${c.type==='img'?'<span class="thumbimg pg-bigimg"></span>':`<textarea class="ta pg-ita" data-pgiedit aria-label="Preview, editable" spellcheck="false">${esc(s)}</textarea>`}
      ${tpl?`<div class="unlockfor pg-tplbox">${ico('star')}<span><b>Dynamic Template Detected</b> Fill in ${[...new Set(s.match(/\{\{(\w+)\}\}/g))].map(x=>x.slice(2,-2)).join(', ')} and paste. <a class="link acc" data-pgtpl>Expand &amp; paste →</a></span></div>`:''}
      ${c.type==='img'?'':`<div class="fld" style="margin-top:12px"><label for="pg-tf">Transform</label><div class="input sel"><select id="pg-tf" data-pgtf aria-label="Transform the selected clip"><option value="">Choose…</option>${PG_TF.map(x=>`<option value="${x[0]}">${x[1]}</option>`).join('')}</select></div></div>`}
      <div class="pg-ilinks">${snip?`<a class="link" data-pgsedit="${c.id}">Edit</a><a class="link red" data-pgsrm="${c.id}">Remove</a>`:tab()==='History'?`<a class="link" data-pgpin="${c.id}">${c.pinned?'Unpin':'Pin'}</a>${c.type==='img'?'':`<a class="link" data-pgsas="${c.id}">Save as Snippet</a>`}<a class="link red" data-pgcdel="${c.id}">Delete</a>`:''}</div>`; };
  const paintList=()=>{ const l=$('#pg-clist',v); if(l) l.innerHTML=listHTML(); const i=$('#pg-insp',v); if(i){ i.innerHTML=inspHTML(); hydrate(i); } hydrate(l); bar(); };
  const bar=()=>{ const c=cur(); ownBar(c?`${esc(c.app||c.folder||'')}${c.ago?' · '+esc(c.ago)+' ago':''}`:'',[{l:'Copy',dis:!c,fn:paidOr(t,'Clipboard history',()=>toast('Copied'))},{l:'Paste',p:1,kc:['↩'],dis:!c,fn:paidOr(t,'Clipboard history',()=>toast('Pasted into Notes'))}]); };
  const draw=()=>{
    pgPage(spec,draw);
    const more=ts.more?`<div class="pg-menu" role="menu" aria-label="More clipboard actions"><a role="menuitem" class="link" data-pgm2="new">New snippet</a><a role="menuitem" class="link" data-pgm2="import">Import Snippets (JSON)</a><a role="menuitem" class="link" data-pgm2="export">Export Snippets (JSON)</a><hr><a role="menuitem" class="link red" data-pgm2="unpinned">Clear Unpinned History</a><a role="menuitem" class="link red" data-pgm2="all">Clear Everything</a></div>`:'';
    v.innerHTML=`<div class="tool wide" style="max-width:none">
      <div class="pg-chead"><h2 class="pg-ctitle">All clips and snippets</h2><span class="pg-sp"></span><a class="link" data-pgqp>Quick paste <span class="kc">⌥</span><span class="kc">V</span></a><a class="link acc" data-pgm2="new">New snippet</a><span class="pg-mwrap"><a class="link" data-pgmore aria-haspopup="menu" aria-expanded="${!!ts.more}">More ▾</a>${more}</span></div>
      ${tabsHTML(spec,{tab:tab()})}${lockLine(t)}${pgBanner('accessibility')}
      <div class="pg-cgrid">
      <div class="card" style="padding:8px">${['All Clips','Pinned Items','Code & JSON','Links & URLs','Images'].map(b=>`<button class="ni" data-board="${b}" ${tab()==='History'&&b===ts.board?'aria-current="page"':''}>${b}${b==='All Clips'?`<small>${PG.clips.length}</small>`:''}</button>`).join('')}
        <div class="navlabel pg-fh">Snippet folders<a class="link" data-pgfolder title="New folder" aria-label="New folder">+</a></div>${['All Folders',...PG.folders].map(f=>`<button class="ni" data-pgfold="${esc(f)}" ${tab()==='Snippets'&&ts.folder===f?'aria-current="page"':''}>${esc(f)}<small>${f==='All Folders'?PG.snips.length:PG.snips.filter(s=>s.folder===f).length}</small></button>`).join('')}
        <p class="faint" style="font-size:11.5px;line-height:15px;padding:10px 8px 4px">Password managers (1Password, Bitwarden, Keychain) automatically concealed &amp; ignored.</p></div>
      <div class="card" style="padding:4px"><div class="input" style="margin:6px"><span class="pre">${ico('search')}</span><input id="pg-cq" placeholder="${tab()==='Snippets'?'Search snippets':'Search clips'}" value="${esc(ts.q)}" aria-label="Search" autocomplete="off"></div><div id="pg-clist" role="listbox" aria-label="${tab()}">${listHTML()}</div></div>
      <div class="card pg-insp" id="pg-insp">${inspHTML()}</div></div>
      <p class="faint" style="font-size:12px;margin-top:10px">Auto-saved to a local database on this Mac. Backspace or Delete removes the selected item.</p></div>`;
    hydrate(v); bar();
  };
  // snippet editor: Title and Content are required; the trigger is optional.
  const editor=(s)=>{ const isNew=!s; s=s||{title:'',folder:ts.folder!=='All Folders'?ts.folder:'Personal',trigger:'',content:''};
    PG.snipEdit={id:isNew?null:s.id};
    sheet(`<h2>${isNew?'New snippet':'Edit snippet'}</h2><div class="fields" style="margin-top:12px">
      <div class="fld"><label for="sf-title">Snippet Title</label><div class="input"><input id="sf-title" value="${esc(s.title)}" placeholder="e.g. Standard Email Signature, SQL User Query" maxlength="200"></div></div>
      <div class="pg-2col"><div class="fld"><label for="sf-folder">Folder</label><div class="input sel"><select id="sf-folder">${PG.folders.map(f=>`<option ${f===s.folder?'selected':''}>${esc(f)}</option>`).join('')}</select></div></div>
      <div class="fld"><label for="sf-trig">Trigger keyword (optional)</label><div class="input"><input id="sf-trig" class="mono" value="${esc(s.trigger)}" placeholder="e.g. :sig or ;email" maxlength="32"></div></div></div>
      <div class="fld"><label for="sf-body">Content</label><textarea class="ta" id="sf-body" rows="6" placeholder="Enter snippet body or template…" style="min-height:120px">${esc(s.content)}</textarea><div class="help">Supports <code>{{date}}</code>, <code>{{time}}</code>, <code>{{clipboard}}</code>, <code>{{name}}</code></div></div></div>
      <p class="amsg" id="sf-msg" role="alert"></p>
      <div class="acts">${isNew?'':'<a class="link red pg-left" data-pgsrm2>Remove snippet</a>'}<button class="btn" data-act="close">Cancel</button><button class="btn primary" data-pgsave>Save snippet</button></div>`);
    setTimeout(()=>{ const i=$('#sf-title'); i&&i.focus(); },60); };
  const removeSnip=id=>{ const s=PG.snips.find(x=>x.id===id); if(!s) return; pgConfirm(`Remove “${s.title}”?`,'The snippet and its keyword are removed from this Mac.','Remove',()=>{ PG.snips=PG.snips.filter(x=>x.id!==id); ts.sel=0; draw(); toast('Snippet removed'); }); };
  const deleteClip=id=>{ PG.clips=PG.clips.filter(c=>c.id!==id); ts.sel=Math.max(0,ts.sel-0); paintList(); toast('Clip deleted'); };
  const template=()=>{ const c=cur(); const s=body(c); const vars=[...new Set((s.match(/\{\{(\w+)\}\}/g)||[]).map(x=>x.slice(2,-2)))];
    const auto={date:'19 Dec 2026',time:'10:42',clipboard:PG.clips[0]?PG.clips[0].text:''};
    const fill=()=>s.replace(/\{\{(\w+)\}\}/g,(m,k)=>auto[k]!==undefined?auto[k]:($(`#tv-${k}`)?.value||`{{${k}}}`));
    sheet(`<h2>Expand Dynamic Template</h2><p class="sub">Fill in the prompt variables below to generate your customized snippet:</p><div class="fields" style="margin-top:12px">${vars.filter(k=>auto[k]===undefined).map(k=>`<div class="fld"><label for="tv-${k}">${esc(k)}</label><div class="input"><input id="tv-${k}" data-pgtv placeholder="${esc(k)}"></div></div>`).join('')}</div>
      <div class="pg-prev"><span class="lbl">Preview</span><pre class="out" id="pg-tprev">${esc(fill())}</pre></div>
      <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-pgins>Insert / Paste</button></div>`);
    $('#sheet').oninput=e=>{ if(e.target.matches('[data-pgtv]')) $('#pg-tprev').textContent=fill(); };
    PG.tplFill=fill; setTimeout(()=>{ const i=$('[data-pgtv]'); i&&i.focus(); },60); };
  PG.clipApi={editor,removeSnip,deleteClip,draw,paintList,cur,list,ts,template,g};
  v.onclick=e=>{
    const q=s=>e.target.closest(s); let el;
    if(!q('.pg-mwrap')&&ts.more){ ts.more=false; draw(); }
    if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; ts.sel=0; draw(); return; }
    if((el=q('[data-board]'))){ ts.tab='History'; ts.board=el.dataset.board; ts.sel=0; draw(); return; }
    if((el=q('[data-pgfold]'))){ ts.tab='Snippets'; ts.folder=el.dataset.pgfold; ts.sel=0; draw(); return; }
    if((el=q('[data-pgfolder]'))){ g(()=>{ sheet(`<h2>New folder</h2><div class="fld" style="margin-top:12px"><label for="pg-fname">Folder name</label><div class="input"><input id="pg-fname" maxlength="60" placeholder="e.g. Support replies"></div></div><p class="amsg" id="pg-fmsg" role="alert"></p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-pgmkfold>Create folder</button></div>`); setTimeout(()=>$('#pg-fname')?.focus(),60); })(); return; }
    if((el=q('[data-pgmore]'))){ ts.more=!ts.more; draw(); return; }
    if((el=q('[data-pgqp]'))){ pgPalette(); return; }
    if((el=q('[data-pgm2]'))){ const k=el.dataset.pgm2; ts.more=false;
      if(k==='new') g(()=>editor(null))();
      else if(k==='import') g(()=>{ draw(); toast('Imported 2 snippets & 1 folder'); PG.folders.includes('Support')||PG.folders.push('Support'); PG.snips.push({id:'s'+Date.now(),title:'Refund policy',trigger:';refund',folder:'Support',content:'Refunds are available within 30 days of purchase.'},{id:'s'+(Date.now()+1),title:'Thanks',trigger:';ty',folder:'Support',content:'Thanks {{name}}, glad that helped.'}); draw(); })();
      else if(k==='export') g(()=>{ draw(); toast('Snippets exported · officekit-snippets.json'); })();
      else if(k==='unpinned') g(()=>pgConfirm('Clear unpinned clipboard history?','Pinned clips are kept.','Clear',()=>{ const n=PG.clips.filter(c=>!c.pinned).length; PG.clips=PG.clips.filter(c=>c.pinned); ts.sel=0; draw(); toast(`Cleared ${n} items`); }))();
      else if(k==='all') g(()=>pgConfirm('Clear all clipboard history, including pinned items?','Every clip is removed from this Mac. Snippets are kept.','Clear everything',()=>{ const n=PG.clips.length; PG.clips=[]; ts.sel=0; draw(); toast(`Cleared ${n} items`); }))();
      else draw();
      return; }
    if((el=q('[data-pgpin]'))){ g(()=>{ const c=PG.clips.find(x=>x.id===el.dataset.pgpin); c.pinned=!c.pinned; paintList(); toast(c.pinned?'Pinned':'Unpinned'); })(); return; }
    if((el=q('[data-pgcdel]'))){ g(()=>deleteClip(el.dataset.pgcdel))(); return; }
    if((el=q('[data-pgsas]'))){ g(()=>{ const c=PG.clips.find(x=>x.id===el.dataset.pgsas); editor(); $('#sf-body').value=c.text; $('#sf-title').focus(); })(); return; }
    if((el=q('[data-pgsedit]'))){ g(()=>editor(PG.snips.find(x=>x.id===el.dataset.pgsedit)))(); return; }
    if((el=q('[data-pgsrm]'))){ g(()=>removeSnip(el.dataset.pgsrm))(); return; }
    if((el=q('[data-pgtpl]'))){ g(template)(); return; }
    if((el=q('[data-pgclip]'))){ ts.sel=+el.dataset.pgclip; paintList(); $(`[data-pgclip="${ts.sel}"]`,v)?.focus({preventScroll:true}); return; }
  };
  v.oninput=e=>{
    if(e.target.id==='pg-cq'){ ts.q=e.target.value; ts.sel=0; paintList(); return; }
    if(e.target.matches('[data-pgiedit]')){ const c=cur(); if(!c) return; if(c.content!==undefined) c.content=e.target.value; else c.text=e.target.value; $('#pg-istats',v).textContent=stats(e.target.value); }
  };
  v.onchange=e=>{ if(!e.target.matches('[data-pgtf]')||!e.target.value) return; const sel=e.target, tf=PG_TF.find(x=>x[0]===sel.value);
    g(()=>{ const ta=$('[data-pgiedit]',v); try{ ta.value=tf[2](ta.value); $('#pg-istats',v).textContent=stats(ta.value); toast(`Applied ${tf[1]} & copied to clipboard`); }catch(_){ toast(`${tf[1]} needs valid JSON`); } })(); sel.value=''; };
  v.onkeydown=e=>{ const r=e.target.closest('[data-pgclip]'); if(!r) return; const l=list();
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); ts.sel=Math.max(0,Math.min(l.length-1,ts.sel+(e.key==='ArrowDown'?1:-1))); paintList(); $(`[data-pgclip="${ts.sel}"]`,v)?.focus(); } };
  draw();
};
/* Quick paste (⌥V or ⌘⇧V in the studio): 1–9 paste, ↑↓ move, ↵ picks, ⌫ removes the highlighted clip. */
function pgPalette(){
  pgClipData(); const ts=tstate(SPECS.clipboard_manager), snip=(ts.tab||'History')==='Snippets'; PG.pal={i:0,q:'',snip};
  sheet(`<div class="pg-pal"><div class="input pg-palq"><span class="pre">${ico('search')}</span><input id="pg-palq" type="search" placeholder="Type to search clips, or press 1–9 to paste…" autocomplete="off" aria-label="Search clips" aria-controls="pg-pallist"><span class="kc">esc</span></div>
    <div id="pg-pallist" role="listbox" aria-label="${snip?'Snippets':'Clips'}"></div>
    <div class="pg-palfoot"><span><span class="kc">1</span>–<span class="kc">9</span> Paste</span><span><span class="kc">↑↓</span> Navigate</span><span><span class="kc">↵</span> Select</span><span><span class="kc">⌫</span> Delete</span><span class="pg-conc">${ico('shield')}Concealed Data Filtered</span></div></div>`,true);
  $('#sheet').classList.add('pg-palsheet');
  pgPalPaint(); setTimeout(()=>$('#pg-palq')?.focus(),60);
  $('#pg-palq').oninput=e=>{ PG.pal.q=e.target.value; PG.pal.i=0; pgPalPaint(); };
}
const pgPalItems=()=>{ const q=PG.pal.q.toLowerCase(); return PG.pal.snip?PG.snips.filter(s=>!q||s.title.toLowerCase().includes(q)||s.content.toLowerCase().includes(q)).map(s=>({id:s.id,title:s.title,snip:1})):PG.clips.filter(c=>!q||c.text.toLowerCase().includes(q)).map(c=>({id:c.id,title:c.text.replace(/\n/g,' ').slice(0,100),pinned:c.pinned,type:c.type})); };
function pgPalPaint(){ const l=$('#pg-pallist'); if(!l) return; const it=pgPalItems();
  l.innerHTML=it.length?it.slice(0,25).map((x,i)=>`<div class="pg-palrow" role="option" aria-selected="${i===PG.pal.i}" data-pgpal="${i}">${i<9?`<span class="kc">${i+1}</span>`:'<span class="kc pg-blank"></span>'}<span class="well">${ico(x.snip?'snip':x.type==='link'?'link':x.type==='code'?'code':x.type==='img'?'img':'text')}</span><span class="tx">${esc(x.title)}</span>${x.pinned?`<span class="pg-pin">${ico('star')}</span>`:''}</div>`).join(''):'<p class="muted pg-empty">No items found matching your search</p>';
  hydrate(l); $('.pg-palrow[aria-selected="true"]',l)?.scrollIntoView({block:'nearest'}); }
function pgPalPick(i){ const x=pgPalItems()[i]; if(!x) return; closeSheet(); PG.pal=null; if(!canRun(BYID.clipboard_manager)){ activate({label:'Clipboard history',icon:'clip'}); return; } toast(`Pasted “${x.title.slice(0,40)}” into Notes`); }

/* ── Ergonomics (one page for the five reminder tools) ── */
const PG_STEPS={eyes:[10,15,20,30,45,60,90,120],eyesDur:[10,20,30,45,60,90,120],brk:[25,30,45,50,60,90,120,180],brkDur:[30,60,120,180,300,600,900],water:[30,45,60,90,120,180,240],dwell:[10,20,30,45,60,90,120]};
const pgMin=v=>v<60?`${v} min`:v%60?`${Math.floor(v/60)} h ${v%60} min`:`${v/60} ${v===60?'hour':'hours'}`;
const pgSec=v=>v<60?`${v} s`:v%60?`${Math.floor(v/60)} min ${v%60} s`:`${v/60} min`;
const pgClockLabel=v=>{ const h=Math.floor(v/60), m=v%60; return `${h%12||12}:${String(m).padStart(2,'0')} ${h<12?'AM':'PM'}`; };
PG.erg={on:{eyes:true,break:true,water:false,posture:false,meeting:false},v:{eyes:20,eyesDur:20,brk:50,brkDur:120,water:60,dwell:20},quiet:{on:true,start:1320,end:480},corner:'bottom-right',reduce:false,offerRec:false,scope:'all',cals:{Work:true,Home:true,Birthdays:false},paused:null,mode:null,motion:'disabled',cal:null,checked:false};
const PG_EROW={ergonomics_eyes:'eyes',ergonomics_break:'break',ergonomics_water:'water',ergonomics_posture:'posture',meeting_countdown:'meeting'};
const PG_MOTION={disabled:'Turning on asks you to sit comfortably for a few seconds while your baseline is measured.','permission-needed':'Motion access is needed. Turn this on to request it.',denied:'Motion access was denied. Allow OfficeKit motion access in System Settings, then try again.',unavailable:'Needs AirPods Pro. Compatible AirPods motion is unavailable on this Mac.',calibrating:'Sit comfortably while your baseline is measured.',ready:'Calibrated ·',disconnected:'AirPods disconnected. Sensing is paused.',stale:'Motion readings are stale. Sensing is paused until fresh readings arrive.'};
function pgErgSummary(){
  const E=PG.erg;
  if(!E.checked) return {tone:'off',text:'Checking reminders…'};
  if(E.paused==='off') return {tone:'off',text:'Paused until you turn reminders back on'};
  if(E.paused==='tomorrow') return {tone:'off',text:`Paused until ${pgClockLabel(E.quiet.on?E.quiet.end:480)} tomorrow`};
  if(E.paused==='hour') return {tone:'off',text:'Paused · back in 1 hour'};
  const timed=[['eyes','Rest your eyes',12],['break','Move & stretch',37],['water','Have some water',44]].filter(x=>E.on[x[0]]);
  if(!timed.length&&!E.on.posture&&!E.on.meeting) return {tone:'off',text:'Off · switch on a reminder below'};
  const parts=E.mode==='quiet'?[]:timed.map(x=>`${x[1]} in ${pgMin(x[2])}`);
  if(E.on.posture) parts.push('Head angle on'); if(E.on.meeting) parts.push('Meeting countdown on');
  if(E.mode==='away'&&timed.length) return {tone:'off',text:`Paused while you’re away · ${parts.join(' · ')}`};
  const lead=E.mode==='quiet'&&timed.length?'waiting for quiet hours to end or for you to be back · ':E.mode==='natural'&&timed.length?'Break taken while you were away · ':'';
  return {tone:'ok',text:`On · ${lead}${parts.join(' · ')}`.replace(/ · $/,'')+(timed.length&&E.mode!=='quiet'?' · active time only':'')};
}
/* The reminder that was opened comes first, on its own; the rest follow. Shared by the sample and the app. */
const pgReminders=(rows,hi)=>{ const own=rows.filter(r=>r[0]===hi), rest=rows.filter(r=>r[0]!==hi), sec=(id,h,l)=>`<section class="pg-esec" aria-labelledby="${id}"><h3 id="${id}">${h}</h3><div class="pg-egroup">${l.map(r=>r[1]).join('')}</div></section>`;
  return (own.length?sec('pg-eh0','This reminder',own)+sec('pg-eh1','Other reminders',rest):sec('pg-eh1','Reminders',rest))+'<p class="faint pg-fine">Snooze is on the reminder itself. Reminders need OfficeKit running. Calendar and motion data stay on this Mac.</p>'; };
/* Turning the opened reminder on is the page's main action, in the bar like every other tool. */
const pgReminderBar=(hi,on,v)=>hi?ownBar(on?'On. Changes save on their own':'This reminder is off',on?[]:[{l:'Turn it on',p:1,fn:()=>$(`#pg-er-${hi} [role="switch"]`,v).click()}],on?'ok':''):ownBar('Changes save on their own',[]);
BESPOKE['ergonomics-timer']=(spec,v,t)=>{
  const E=PG.erg, hi=PG_EROW[spec.id];
  if(!E.checked) setTimeout(()=>{ E.checked=true; if(st.spec===spec) draw(); },400);
  const sel=(k,vals,fmt,label)=>`<select class="pg-sel" data-pgev="${k}" aria-label="${label}">${vals.map(x=>`<option value="${x}" ${x===E.v[k]?'selected':''}>${fmt(x)}</option>`).join('')}</select>`;
  const qsel=(k,label)=>`<select class="pg-sel" data-pgeq="${k}" aria-label="${label}">${Array.from({length:48},(_,i)=>i*30).map(x=>`<option value="${x}" ${x===E.quiet[k]?'selected':''}>${pgClockLabel(x)}</option>`).join('')}</select>`;
  const sw=(k,label,on)=>`<span class="pg-swc" role="switch" tabindex="0" data-eo="1" data-pges="${k}" aria-label="${label}" aria-checked="${on}"><span class="sw"></span></span>`;
  const row=(id,icon,title,body,control,extra='')=>`<div class="pg-erow${id===hi?' hi':''}${control.includes('aria-checked="false"')?' off':''}" id="pg-er-${id}" role="group" aria-labelledby="pg-et-${id}">${icon?`<span class="pg-eicon" aria-hidden="true">${ico(icon)}</span>`:''}<span class="pg-etext"><b id="pg-et-${id}">${title}</b><small>${body}</small>${extra}</span>${control}</div>`;
  const calLine=()=>{ if(!E.on.meeting) return ''; const c=E.cal||(pgOk('calendar')?'allowed':PG.perm.calendar==='denied'?'denied':'permission-needed');
    const text={'permission-needed':'Calendar access is needed to see upcoming meetings.',requesting:'Waiting for your calendar permission choice…',denied:'Calendar access is off.',restricted:'Calendar access is restricted by this Mac.',refreshing:'Refreshing local calendars…',none:'No calendars available. Add an account in macOS Calendar.',allowed:'No meeting in the next 30 minutes.'}[c];
    const chosen=E.scope==='chosen'&&c==='allowed';
    return `<small class="pg-estate" role="status">${text} ${c==='permission-needed'?'<a class="link acc" data-pge="calask">Allow calendar access</a>':''}${['denied','restricted'].includes(c)?'<a class="link acc" data-pge="calprivacy">Open Privacy settings</a>':''}</small>${chosen?`<div class="pg-cals"><div class="pg-calh"><span>Calendars</span><span>${Object.values(E.cals).filter(Boolean).length} of 3</span></div>${Object.keys(E.cals).map(k=>`<label><input type="checkbox" data-pgcal="${k}" ${E.cals[k]?'checked':''}> ${k}</label>`).join('')}</div>`:''}`; };
  const draw=()=>{
    pgPage(spec,draw);
    const s=pgErgSummary(), paused=!!E.paused;
    v.innerHTML=`<div class="tool" style="max-width:780px">${lockLine(t)}
      <div class="card pg-enow"><span class="pg-dot" data-tone="${s.tone}" aria-hidden="true"></span><span class="pg-entext" role="status" aria-live="polite">${esc(s.text)}</span><span class="pg-saved" role="status">${E.savedAt&&Date.now()-E.savedAt<2500?'Saved':''}</span>
        <span class="pg-elinks"><span class="pg-mwrap">${paused?'<a class="link acc" data-pge="resume">Resume</a>':`<a class="link" data-pge="pause" aria-haspopup="menu" aria-expanded="${!!E.menu}">Pause ▾</a>${E.menu?'<div class="pg-menu" role="menu" aria-label="Pause reminders"><a role="menuitem" class="link" data-pgpause="hour">For 1 hour</a><a role="menuitem" class="link" data-pgpause="tomorrow">Until tomorrow</a><a role="menuitem" class="link" data-pgpause="off">Until I turn it back on</a></div>':''}`}</span><a class="link acc" data-pge="try">Try one now</a></span></div>
      ${pgReminders([['eyes',row('eyes','eye','Rest your eyes',`Every ${sel('eyes',PG_STEPS.eyes,pgMin,'Eye rest interval')} look away for ${sel('eyesDur',PG_STEPS.eyesDur,pgSec,'Eye rest duration')}`,sw('eyes','Rest your eyes reminders',E.on.eyes))],
        ['break',row('break','user','Move &amp; stretch',`Every ${sel('brk',PG_STEPS.brk,pgMin,'Break interval')} take ${sel('brkDur',PG_STEPS.brkDur,pgSec,'Break duration')} to stretch`,sw('break','Move & stretch reminders',E.on.break))],
        ['water',row('water','water','Have some water',`Every ${sel('water',PG_STEPS.water,pgMin,'Water interval')}`,sw('water','Have some water reminders',E.on.water))],
        ['posture',row('posture','heart','Head angle (AirPods Pro)',`When your head stays tilted down for ${sel('dwell',PG_STEPS.dwell,pgSec,'Head tilt dwell')}`,sw('posture','Head-angle nudges',E.on.posture),`<small class="pg-estate" role="status">${PG_MOTION[E.on.posture?E.motion:(E.motion==='denied'||E.motion==='unavailable'?E.motion:'disabled')]} ${E.on.posture&&E.motion==='ready'?'<a class="link" data-pge="recal">Recalibrate</a>':''}</small>`)],
        ['meeting',row('meeting','cal','Meeting countdown',`30 minutes before meetings in <select class="pg-sel" data-pgscope aria-label="Which calendars"><option value="all" ${E.scope==='all'?'selected':''}>All calendars</option><option value="chosen" ${E.scope==='chosen'?'selected':''}>Chosen calendars</option></select> <label class="pg-icheck"><input type="checkbox" data-pgoffer ${E.offerRec?'checked':''} aria-label="Offer to record calls"> Offer to record calls</label>`,sw('meeting','Meeting countdowns',E.on.meeting),calLine())]],hi)}
      <section class="pg-esec" aria-labelledby="pg-eh2"><h3 id="pg-eh2">When not to remind me</h3><div class="pg-egroup">
        ${row('quiet','','Quiet hours',`From ${qsel('start','Quiet hours start')} to ${qsel('end','Quiet hours end')}`,sw('quiet','Quiet hours',E.quiet.on))}
        ${row('away','','When I’m away','Reminders wait until you use the keyboard or pointer again, and start over after the Mac sleeps','<span class="pg-fixed">Always</span>')}
      </div></section>
      <section class="pg-esec" aria-labelledby="pg-eh3"><h3 id="pg-eh3">Companion</h3><div class="pg-egroup">
        ${row('corner','','Where it appears',`${{'top-left':'Top-left','top-right':'Top-right','bottom-left':'Bottom-left','bottom-right':'Bottom-right'}[E.corner]} corner of the screen`,`<span class="pg-corners" role="radiogroup" aria-label="Companion corner">${['top-left','top-right','bottom-left','bottom-right'].map(c=>`<span role="radio" tabindex="0" class="pg-corner c-${c}" data-pgcorner="${c}" aria-checked="${E.corner===c}" aria-label="${c.replace('-',' ')}"><i></i></span>`).join('')}</span>`)}
        ${row('motion','','Reduce motion','A still image instead of animation · also on when macOS Reduce motion is on',sw('reduce','Reduce companion motion',E.reduce))}
      </div></section>
      ${pgDemo([['away','away from the Mac'],['quiet','in quiet hours'],['natural','after a natural break'],['airoff','AirPods disconnected'],['airna','no AirPods Pro'],['caldeny','calendar access off'],['calnone','no calendars']])}</div>`;
    hydrate(v); pgReminderBar(hi,!!E.on[hi],v); showReminder(v,hi);
  };
  const saved=()=>{ E.savedAt=Date.now(); draw(); setTimeout(()=>{ if(st.spec===spec) draw(); },2600); };
  const paid=fn=>{ if(gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) fn(); };
  const calibrate=async()=>{ E.motion='calibrating'; draw(); await sleep(1800); if(E.motion==='calibrating'){ E.motion='ready'; if(st.spec===spec) draw(); } };
  const calAsk=async()=>{ if(pgHow('calendar')==='settings'){ pgAsk('calendar'); return; } E.cal='requesting'; draw(); await sleep(1000); PG.perm.calendar='granted'; E.cal='refreshing'; if(st.spec===spec) draw(); await sleep(700); E.cal=null; if(st.spec===spec) draw(); };
  v.onclick=e=>{
    const q=s=>e.target.closest(s); let el;
    if(E.menu&&!q('.pg-mwrap')){ E.menu=false; draw(); return; }
    if((el=q('[data-pges]'))){ const k=el.dataset.pges; paid(()=>{
      if(k==='quiet') E.quiet.on=!E.quiet.on; else if(k==='reduce') E.reduce=!E.reduce; else { E.on[k]=!E.on[k]; if(k==='posture'){ if(E.on.posture&&!['denied','unavailable'].includes(E.motion)) return calibrate(); if(!E.on.posture&&!['denied','unavailable'].includes(E.motion)) E.motion='disabled'; } if(k==='meeting'&&E.on.meeting&&PG.perm.calendar==='not-asked') return calAsk(); }
      saved(); }); return; }
    if((el=q('[data-pgcorner]'))){ paid(()=>{ E.corner=el.dataset.pgcorner; saved(); }); return; }
    if((el=q('[data-pgpause]'))){ E.paused=el.dataset.pgpause; E.menu=false; saved(); return; }
    if((el=q('[data-pgdemo]'))){ const k=el.dataset.pgdemo;
      if(['away','quiet','natural'].includes(k)){ E.mode=E.mode===k?null:k; E.paused=null; }
      else if(k==='airoff'){ E.on.posture=true; E.motion='disconnected'; } else if(k==='airna'){ E.on.posture=false; E.motion='unavailable'; }
      else if(k==='caldeny'){ E.on.meeting=true; PG.perm.calendar='denied'; E.cal=null; } else if(k==='calnone'){ E.on.meeting=true; E.cal='none'; }
      draw(); return; }
    if((el=q('[data-pge]'))){ const k=el.dataset.pge;
      if(k==='pause'){ E.menu=!E.menu; draw(); }
      else if(k==='resume'){ E.paused=null; PG.coach.paused=false; saved(); }
      else if(k==='recal') calibrate();
      else if(k==='calask') paid(calAsk);
      else if(k==='calprivacy'){ E.cal=null; pgAsk('calendar'); }
      else if(k==='try'&&typeof poComp==='function'){ if(gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) poComp(hi==='break'?'break':hi==='water'?'water':'eyes',true); }
      else if(k==='try'&&gate('Ergonomics reminders','heart',()=>openTool(t.id,true))){ winAway(true); const c=$('#capcard'); c.innerHTML=`<div style="padding:8px"><b style="font:600 15px var(--display)">A little stretch?</b><p class="muted" style="font-size:13px;margin-top:4px">${pgSec(E.v.brkDur)}. Follow the steps, 20 s each.</p><div style="display:flex;gap:8px;margin-top:10px;align-items:center"><button class="btn primary" data-act="capclose">Start break</button><a class="link" data-act="capclose">Snooze · 5 min</a></div></div>`; c.classList.add('on'); hydrate(c); countButtons(); }
      return; }
  };
  v.onchange=e=>{ const x=e.target;
    if(x.dataset.pgev){ paid(()=>{ E.v[x.dataset.pgev]=+x.value; saved(); }); }
    else if(x.dataset.pgeq){ paid(()=>{ const k=x.dataset.pgeq, val=+x.value, other=k==='start'?E.quiet.end:E.quiet.start; if(val===other){ x.value=E.quiet[k]; toast('Quiet hours need a different start and end'); return; } E.quiet[k]=val; saved(); }); }
    else if(x.matches('[data-pgscope]')){ paid(()=>{ E.scope=x.value; if(E.scope==='chosen'&&pgOk('calendar')){ E.cal='refreshing'; draw(); setTimeout(()=>{ E.cal=null; if(st.spec===spec) saved(); },700); } else saved(); }); }
    else if(x.matches('[data-pgoffer]')){ paid(()=>{ E.offerRec=x.checked; saved(); }); }
    else if(x.dataset.pgcal){ paid(()=>{ E.cals[x.dataset.pgcal]=x.checked; saved(); }); }
  };
  v.onkeydown=e=>{ const s=e.target.closest('[data-pges],[data-pgcorner]'); if(s&&(e.key===' '||e.key==='Enter')){ e.preventDefault(); s.click(); } };
  draw();
};

/* ── global listeners for this slice (registered before main.js, so they run first) ── */
document.addEventListener('click',e=>{
  const q=s=>e.target.closest(s); let el;
  if((el=q('[data-pgallow]'))){ e.preventDefault(); pgAsk(el.dataset.pgallow); return; }
  if((el=q('[data-pgdo]'))){ const f=PG.confirmFn; PG.confirmFn=null; closeSheet(); f&&f(); return; }
  if((el=q('[data-pgs]'))){ const k=el.dataset.pgs; if(k==='done'){ st.setupDone=true; PG.recKey=null; closeSetup(); toast('Setup finished'); } else if(k==='dl') pgDownload(); else setup(+k); return; }
  if((el=q('[data-pgtog]'))){ if(el.getAttribute('aria-disabled')==='true') return; const id=el.dataset.pgtog, val=!PG.setupOn[id]; PG.setupOn[id]=val; if(id==='desktop'||id==='clipboard') PG.setupOn.desktop=PG.setupOn.clipboard=val; setup(2); return; }
  if((el=q('[data-pgkey]'))){ PG.recKey=el.dataset.pgkey; PG.keyErr={}; setup(2); return; }
  if((el=q('[data-pgmodel]'))){ if(el.getAttribute('aria-disabled')==='true') return; PG.model.choice=el.dataset.pgmodel; if(PG.model.state==='failed') PG.model.state='none'; setup(3); return; }
  if((el=q('[data-pglogin]'))){ PG.setupOn.login=el.checked; return; }
  if((el=q('[data-pgpal]'))){ pgPalPick(+el.dataset.pgpal); return; }
  if((el=q('[data-pgsave]'))){ const ti=$('#sf-title').value.trim(), body=$('#sf-body').value, m=$('#sf-msg');
    if(!ti||!body.trim()){ m.className='amsg err'; m.textContent='Title and content are required.'; (ti?$('#sf-body'):$('#sf-title')).focus(); return; }
    const rec={title:ti,folder:$('#sf-folder').value,trigger:$('#sf-trig').value.trim(),content:body};
    if(PG.snipEdit.id) Object.assign(PG.snips.find(s=>s.id===PG.snipEdit.id),rec); else PG.snips.unshift({id:'s'+Date.now(),...rec});
    closeSheet(); const ts=tstate(SPECS.clipboard_manager); ts.tab='Snippets'; ts.sel=0; ts.folder='All Folders'; PG.clipApi&&st.spec===SPECS.clipboard_manager&&PG.clipApi.draw(); toast(PG.snipEdit.id?'Snippet saved':'Snippet added'); return; }
  if((el=q('[data-pgsrm2]'))){ const id=PG.snipEdit.id; closeSheet(); PG.clipApi.removeSnip(id); return; }
  if((el=q('[data-pgins]'))){ const txt=PG.tplFill?PG.tplFill():''; closeSheet(); toast(`Pasted “${txt.slice(0,40)}${txt.length>40?'…':''}”`); return; }
  if((el=q('[data-pgmkfold]'))){ const n=$('#pg-fname').value.trim(), m=$('#pg-fmsg'); if(!n){ m.className='amsg err'; m.textContent='Enter a folder name.'; return; } if(PG.folders.some(f=>f.toLowerCase()===n.toLowerCase())){ m.className='amsg err'; m.textContent='A folder with that name already exists.'; return; } PG.folders.push(n); closeSheet(); const ts=tstate(SPECS.clipboard_manager); ts.tab='Snippets'; ts.folder=n; ts.sel=0; PG.clipApi&&PG.clipApi.draw(); toast('Folder created'); return; }
});
/* Setup's shortcut recorder: the next key press becomes the row's key (the app saves it natively, ui/wire/setup.js). */
function pgRecordKey(e){ const id=PG.recKey;
    if(e.key==='Escape'){ PG.recKey=null; setup(2); return; }
    if(id==='dictation'){ const k={AltLeft:'Left Option',AltRight:'Right Option',ControlLeft:'Left Control',ControlRight:'Right Control',MetaRight:'Right Command',ShiftRight:'Right Shift',Fn:'Fn'}[e.code]; if(!k) return; PG.keys.dictation=k; PG.recKey=null; setup(2); return; }
    if(['Meta','Control','Alt','Shift'].includes(e.key)) return;
    if(!/^(Key[A-Z]|Digit\d|F\d{1,2}|Space|Arrow(Left|Right|Up|Down))$/.test(e.code)){ PG.keyErr[id]='That key is not supported. Try a letter, number or F-key.'; PG.recKey=null; setup(2); return; }
    PG.keys[id]=[e.ctrlKey&&'⌃',e.altKey&&'⌥',e.shiftKey&&'⇧',e.metaKey&&'⌘'].filter(Boolean).join('')+(e.code==='Space'?'Space':{ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓'}[e.code]||e.code.replace(/^Key|^Digit/,''));
    PG.recKey=null; setup(2);
}
window.addEventListener('keydown',e=>{
  // Recording a shortcut in setup: the next key press is saved, Esc cancels (and does not close setup).
  if(PG.recKey){ e.preventDefault(); e.stopImmediatePropagation(); pgRecordKey(e); return; }
  // Esc closes setup and marks it done, like today's app.
  if(e.key==='Escape'&&$('#setup').classList.contains('on')&&!$('#sheet').classList.contains('on')){ e.preventDefault(); e.stopImmediatePropagation(); st.setupDone=true; closeSetup(); return; }
  const typing=['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName);
  // Voice Transcription: Esc closes the "How it was made" view instead of going back.
  if(e.key==='Escape'&&st.view==='tool'&&st.spec&&st.spec.custom==='dictation'&&!$('#sheet').classList.contains('on')){ const ts=tstate(st.spec); if(ts.detail){ e.preventDefault(); e.stopImmediatePropagation(); ts.detail=null; PG.redraw&&PG.redraw(); return; } }
  // Quick paste palette keys.
  if(PG.pal&&$('#sheet').classList.contains('on')&&$('#pg-pallist')){
    const it=pgPalItems(), qi=$('#pg-palq'), emptyQ=!qi||qi.value==='';
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); e.stopImmediatePropagation(); PG.pal.i=Math.max(0,Math.min(Math.min(it.length,25)-1,PG.pal.i+(e.key==='ArrowDown'?1:-1))); pgPalPaint(); return; }
    if(e.key==='Enter'){ e.preventDefault(); e.stopImmediatePropagation(); pgPalPick(PG.pal.i); return; }
    if(/^[1-9]$/.test(e.key)&&!e.metaKey&&!e.ctrlKey&&emptyQ){ e.preventDefault(); e.stopImmediatePropagation(); pgPalPick(+e.key-1); return; }
    if((e.key==='Backspace'||e.key==='Delete')&&(e.metaKey||e.altKey||emptyQ)){ e.preventDefault(); e.stopImmediatePropagation(); const x=it[PG.pal.i]; if(x&&!x.snip&&canRun(BYID.clipboard_manager)){ PG.clips=PG.clips.filter(c=>c.id!==x.id); PG.pal.i=Math.max(0,PG.pal.i-1); pgPalPaint(); PG.clipApi&&st.spec===SPECS.clipboard_manager&&PG.clipApi.paintList(); } return; }
    if(e.key==='Escape'){ PG.pal=null; }
    return;
  }
  if(st.view==='tool'&&st.spec&&st.spec.custom==='clipboard'&&!$('#sheet').classList.contains('on')&&!$('#win').classList.contains('away')){
    if((e.altKey&&e.code==='KeyV'&&!e.metaKey)||(e.metaKey&&e.shiftKey&&e.code==='KeyV')){ e.preventDefault(); e.stopImmediatePropagation(); pgPalette(); return; }
    if((e.key==='Backspace'||e.key==='Delete')&&!typing&&PG.clipApi){ const A=PG.clipApi, c=A.cur(); if(!c) return; e.preventDefault(); e.stopImmediatePropagation();
      if((A.ts.tab||'History')==='Snippets') A.g(()=>A.removeSnip(c.id))(); else if((A.ts.tab||'History')==='History') A.g(()=>A.deleteClip(c.id))(); return; }
  }
},true);
pgPill();
