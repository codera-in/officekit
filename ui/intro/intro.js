/* The first-open intro: the screen fades to black, private text is covered by bars, and the bars break up into this Mac's
   tools (ui/intro/welcome.js). Get started puts that away: the setup card then sits over this Mac's real Home. The app
   plays the opening in a window of its own over the whole Mac screen (#film,
   src-tauri/src/intro_film.rs) and has the page at rest underneath in its main window (#welcome), where the card is too; where that window can't open, and in the
   prototype, one page does both. The tools' drawings and names, the page and the sound (sound.js) are bundled ahead of this file by
   scripts/build-app-ui.mjs. Everything real comes from the window that shows this page (ui/wire/intro.js,
   window.OfficeKitIntroHost, same origin): its Home, its tool groups, the licence's own activation with its answer word
   for word, and Buy. A Mac that is already activated skips Unlock; a private beta shows no Buy link. The email and key
   are never kept: both are cleared on success and when the intro ends. */
document.addEventListener('DOMContentLoaded',async()=>{
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches, E='cubic-bezier(.22,1,.36,1)';
/* The film's own window has no app around it: the shell says where the OfficeKit window is, and its theme. */
async function shell(){
  if(location.hash!=='#film'||!window.__TAURI__) return null;
  const call=c=>window.__TAURI__.core.invoke(c), shot=await call('intro_film_shot');
  return {alone:true,theme:()=>shot.theme,frame:()=>shot.frame,begin:()=>call('intro_film_show'),covered:()=>call('intro_film_covered'),end:()=>call('intro_film_end')};
}
const host=await (async()=>{ try{ return window.parent!==window&&window.parent.OfficeKitIntroHost||await shell(); }catch(_){ return null; } })();
if(!host) return;
const state=()=>{ try{ return host.state(); }catch(_){ return {unlocked:false,noBuy:false}; } };

/* The window's theme, and its place on this page: the card matches them. The opening over the whole screen is on black. */
let night=!reduce&&location.hash!=='#welcome'; // the opening is on black
const root=document.documentElement, up=host.alone?null:window.parent.document, theme=()=>{ root.dataset.theme=up&&!night?up.documentElement.dataset.theme||'light':'dark'; };
theme(); if(up) new MutationObserver(theme).observe(up.documentElement,{attributes:true,attributeFilter:['data-theme']});
let F; // where the OfficeKit window is on this page
const place=()=>{ F=host.frame?host.frame():{x:0,y:0,w:innerWidth,h:innerHeight}; for(const [k,v] of Object.entries({x:F.x,y:F.y,w:F.w,h:F.h})) root.style.setProperty('--win-'+k,v+'px'); };
place();

/* ── The opening ── */
const bar=$('.filmbar'), film=$('#film'), wel=$('#wel');
let landed=false;
const still=ms=>new Promise(r=>setTimeout(r,ms));
async function play(){
  // The blackout: everything on the page's screen fades to black, a beat, then the words.
  if(!reduce) S.ready(); if(host.begin) await host.begin(); if(landed) return; asks();
  film.style.opacity=''; film.animate([{opacity:0},{opacity:1}],{duration:500,easing:'ease-in-out'}); await still(500); if(host.alone) host.covered(); await still(200); if(landed) return;
  if(!host.alone||reduce) return land(); // in the window itself the page plays there
  wel.classList.add('whole'); wel.hidden=false; hello.start();
}
/* The black goes, and the page is in the window. */
function land(early){
  if(landed) return; landed=true; bar.hidden=true; if(early===true) S.stop(); if(!host.alone) welcome(); // left to its end, the music rings out over the page
  const gone=[film,...host.alone?[wel]:[]].map(e=>e.animate([{opacity:getComputedStyle(e).opacity},{opacity:0}],{duration:early===true||reduce?250:450,easing:'ease-in-out',fill:'forwards'}).finished);
  Promise.all(gone).then(()=>{ film.hidden=true; if(host.alone){ hello.stop(); wel.hidden=true; host.end(); } });
}
const hello=makeWelcome(wel,{calm:reduce,sound:part=>{ S.play(part); if(part==='bloom') day(); },over:host.alone?()=>land():null}); let met=false;
function day(){ night=false; wel.classList.remove('night'); theme(); }
if(night) wel.classList.add('night');
function welcome(atRest){ host.home(); wel.hidden=false; asks(); hello.start(atRest); $('#go').focus({preventScroll:true,focusVisible:false}); }
/* It stays until Get started. */
function started(){ if(met) return; met=true; day(); wel.inert=true; const on=settle(); for(const e of on?[$('.wfield'),$('.wfoot')]:[]) e.animate([{opacity:1},{opacity:0}],{duration:200,easing:'ease-out',fill:'forwards'});
  // Without a key Home itself says what OfficeKit does, what it costs and where a key goes, so nothing covers it.
  if(on) setTimeout(end,900); else card(120);
  wel.animate([{opacity:1},{opacity:0}],{duration:reduce?1:360,delay:on?170:0,easing:'ease-in-out',fill:'forwards'}).finished.then(()=>{ hello.stop(); wel.hidden=true; }); }
/* “65+ tools. Zero uploads.” moves to where Home says it and takes Home's colour, so the two are one page. An activated
   Mac's Home says something else: the page just fades. */
function settle(){
  const at=!reduce&&window.frameElement, to=at?$$('#v-start .pitch h1 span',up):[], from=$$('.wmid h2 span');
  if(to.length!==from.length||!to.every(e=>e.offsetWidth)) return false;
  const f=at.getBoundingClientRect(); $('.wmid').style.visibility='hidden';
  to.forEach((e,i)=>{ const a=from[i].getBoundingClientRect(), b=e.getBoundingClientRect(), c=getComputedStyle(e), x=b.left-f.left, y=b.top-f.top, w=document.createElement('span');
    w.className='wfly'; w.textContent=e.textContent; Object.assign(w.style,{left:x+'px',top:y+'px',font:c.font,letterSpacing:c.letterSpacing}); document.body.append(w); e.style.visibility='hidden';
    w.animate([{color:getComputedStyle(from[i]).color},{color:c.color}],{duration:220,delay:230,fill:'both'}); // as the page behind it turns to Home's colour
    w.animate([{transform:`translate(${a.left-x}px,${a.top-y}px) scale(${a.width/b.width})`},{transform:'none'}],{duration:760,delay:i*50,easing:E,fill:'both'})
      .finished.then(()=>{ e.style.visibility=''; w.hidden=true; }); });
  return true;
}
$('#go').onclick=started;
function card(wait){
  setTimeout(()=>{ const s=$('#card'), v=$('#veil'); v.classList.add('on'); s.classList.add('on'); step(state().unlocked?2:1); v.animate([{opacity:0},{opacity:1}],{duration:300});
    s.animate(reduce?[{opacity:0},{opacity:1}]:[{opacity:0,transform:'translate(-50%,-48%) scale(.98)'},{opacity:1,transform:'translate(-50%,-50%)'}],{duration:420,easing:E}); },wait);
}
$('#skipi').onclick=e=>{ e.preventDefault(); land(true); };
/* Sound is on or off for the whole intro. Where a browser holds it back, the button asks for the click it needs. */
const QUIET='officekit.intro.quiet_v1', snds=$$('.wsnd'); let asking=false, asked=false;
const pressed=v=>{ snds.forEach(b=>b.setAttribute('aria-pressed',v)); S.set(v); };
function asks(){ asking=S.blocked(); snds.forEach(b=>{ b.textContent=asking?'Turn on sound':'Sound'; b.classList.toggle('ask',asking); }); }
S.watch(asks);
snds.forEach(b=>{ for(const e of ['pointerdown','keydown']) b.addEventListener(e,()=>{ asked=asking; },true);
  b.onclick=()=>{ if(asked){ asked=false; S.init(); return S.again(); } const v=b.getAttribute('aria-pressed')!=='true'; pressed(v); if(v) S.again(); asks(); try{ v?localStorage.removeItem(QUIET):localStorage.setItem(QUIET,'1'); }catch(_){ /* not kept */ } }; });
// The window over the whole screen plays on for a moment after it has gone: the page under it can turn it off.
addEventListener('storage',e=>{ if(host.alone&&e.key===QUIET) pressed(!e.newValue); });
if(reduce) snds.forEach(b=>{ b.hidden=true; }); // nothing moves, and nothing plays
addEventListener('resize',place);

/* ── The setup card, over the real Home ── */
const next=$('#next'), em=$('#em'), lk=$('#lk'), msg=$('#amsg');
let n=0, unlocked=false, busy=false;
function step(k){ n=k; $$('.okstep').forEach(s=>s.classList.toggle('on',+s.dataset.s===k)); next.textContent=['','Unlock','Start using OfficeKit'][k]; $('#skip').textContent=k===1?'Use the free tools for now':'Skip'; if(k===1) $('#alt').hidden=!!state().noBuy;
  (k===1?em:next).focus(); if(!reduce&&k>1) $(`.okstep[data-s="${k}"]`).animate([{opacity:0,transform:'translateX(14px)'},{opacity:1,transform:'none'}],{duration:300,easing:E}); }
// A Mac that is already activated (or has no licence lock) has nothing to unlock.
next.onclick=()=>{ if(busy) return; if(n===1) return unlocked?step(2):unlock(); end(); };
$('#skip').onclick=e=>{ e.preventDefault(); if(busy) return; n===1?step(2):end(); };
$('#buy').onclick=e=>{ e.preventDefault(); host.buy(); };

const say=(text,cls)=>{ msg.className='amsg '+cls; msg.textContent=text; };
const wrong=(text,field)=>{ say(text,'bad'); field.setAttribute('aria-invalid','true'); field.focus(); };
[em,lk].forEach(f=>f.addEventListener('input',()=>f.removeAttribute('aria-invalid')));
$('#act').addEventListener('submit',e=>e.preventDefault());
// The form has no submit button, so Return in either field would do nothing: it presses Unlock.
$('#act').addEventListener('keydown',e=>{ if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); next.click(); } });
async function unlock(){
  const email=em.value.trim(), key=lk.value.trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254) return wrong('Enter the email you bought OfficeKit with.',em);
  if(!key) return wrong('Paste the license key from your receipt. It starts with OK1.',lk);
  busy=true; next.setAttribute('aria-busy','true'); next.textContent='Checking…'; em.disabled=lk.disabled=true; say('Checking your email and key, and linking this Mac…','');
  let a; try{ a=await host.activate(email,key); }catch(_){ a=null; }
  busy=false; next.removeAttribute('aria-busy'); em.disabled=lk.disabled=false;
  if(!a||!a.ok){ next.textContent='Try again'; return wrong(String(a&&a.message||'Activation could not be completed. Try again.'),lk); }
  em.value=lk.value=''; unlocked=true; next.textContent='Continue'; next.focus();
  // The slot counts license_activate returned, when it returned them.
  const {used,allowed}=a; say(Number.isInteger(used)&&Number.isInteger(allowed)&&used>0&&allowed>=used?`Unlocked. This Mac is ${used} of ${allowed} on your license.`:'Unlocked.','ok');
  $('#alt').hidden=true; $('#skip').style.visibility='hidden';
}
function end(){
  if(busy) return; busy=true; em.value=lk.value='';
  const s=$('#card'); $('#veil').animate([{opacity:1},{opacity:0}],{duration:260,fill:'forwards'});
  s.animate(reduce?[{opacity:1},{opacity:0}]:[{opacity:1,transform:'translate(-50%,-50%)'},{opacity:0,transform:'translate(-50%,-50%) scale(.98)'}],{duration:220,easing:'ease-in',fill:'forwards'});
  setTimeout(()=>host.done(),280);
}

/* The app window may play sound at once; a browser waits for the first click or key, which starts it too. */
const wake=()=>S.init(host.audio&&host.audio());
for(const e of ['pointerdown','pointerup','click']) addEventListener(e,wake,true); // Safari counts the click, not the press
addEventListener('keydown',e=>{ wake();
  if(e.key==='Escape'&&!landed){ e.preventDefault(); return land(true); }
  if(e.key==='Escape'&&!wel.hidden&&!met){ e.preventDefault(); return started(); }
  if(n===2&&e.ctrlKey&&e.altKey&&e.code==='Space'){ e.preventDefault(); $('#bigkeys').classList.add('down'); setTimeout(()=>$('#bigkeys').classList.remove('down'),180); $('#keyline').textContent='That’s the one. It works from any app.'; } },true);
wake();
// The whole-screen window may have been told to be quiet.
const quiet=()=>{ try{ return localStorage.getItem(QUIET)==='1'; }catch(_){ return false; } };
if(location.hash==='#welcome'){ landed=true; film.hidden=true; welcome(true); host.over.then(()=>{ if(quiet()) pressed(false); }); return; }
try{ localStorage.removeItem(QUIET); }catch(_){ /* nothing kept */ }
play();
});
