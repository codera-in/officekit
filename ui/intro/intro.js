/* The first-open intro (owner, 2026-12-21: "very unique and playful"): the screen fades to black, a sheet of paper hops
   through what OfficeKit does (ui/intro/film.js), and it opens into the window, at the welcome page
   (ui/intro/welcome.js). Get started puts that away: the setup card then sits over this Mac's real Home. The app plays the film in a window of its own over the whole Mac screen (#film,
   src-tauri/src/intro_film.rs) and shows the welcome page and the card in its main window (#welcome); where that window can't open, and in the
   prototype, one page does both. The tools' drawings and names, the film, the welcome page and the sound (sound.js) are bundled ahead of this file by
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

/* The window's theme and its place on this page: the card and the film match them. */
const root=document.documentElement, up=host.alone?null:window.parent.document, theme=()=>{ root.dataset.theme=(up?up.documentElement.dataset.theme:host.theme())||'light'; };
theme(); if(up) new MutationObserver(theme).observe(up.documentElement,{attributes:true,attributeFilter:['data-theme']});
let F; // where the OfficeKit window is on this page
const place=()=>{ F=host.frame?host.frame():{x:0,y:0,w:innerWidth,h:innerHeight}; for(const [k,v] of Object.entries({x:F.x,y:F.y,w:F.w,h:F.h})) root.style.setProperty('--win-'+k,v+'px'); };
place();

/* ── The film ── */
const bar=$('.filmbar'), film=$('#film'), show=makeFilm($('canvas',film),{frame:()=>F,dark:()=>root.dataset.theme==='dark',hop:()=>S.boing()});
let landed=false;
const still=ms=>new Promise(r=>setTimeout(r,ms));
async function play(){
  // The blackout: everything on the page's screen fades to black, a beat, then the sheet drops in.
  if(host.begin) await host.begin(); if(landed) return; asks();
  film.style.opacity=''; film.animate([{opacity:0},{opacity:1}],{duration:700,easing:'ease-in-out'}); await still(700); if(host.alone) host.covered(); else{ host.home(); wel.hidden=false; } await still(250); if(landed) return;
  if(reduce) return land(); // Reduce motion: straight to the welcome page, already in its place
  S.film(); setTimeout(()=>{ film.style.background='none'; },show.OPEN*1000-300); // the sheet opens onto the welcome page: from here the film draws its own black
  show.play(land);
}
function land(early){
  if(landed) return; landed=true; if(early===true){ show.stop(); S.stop(); }
  if(!host.alone){ host.home(); wel.hidden=false; }
  bar.hidden=true;
  film.animate([{opacity:getComputedStyle(film).opacity},{opacity:0}],{duration:early===true||reduce?300:120,easing:'ease-in-out',fill:'forwards'}).finished.then(()=>{ film.hidden=true; if(host.end) host.end(); });
  if(!host.alone) welcome();
}
/* The welcome page stays until Get started. */
const wel=$('#wel'), hello=host.alone?null:makeWelcome(wel,{calm:reduce,sound:(w,k,after)=>S.voice(w,k,after)}); let met=false;
function welcome(){ wel.hidden=false; asks(); hello.start(); $('#go').focus({preventScroll:true,focusVisible:false}); }
function started(){ if(met) return; met=true; wel.inert=true; wel.animate([{opacity:1},{opacity:0}],{duration:reduce?1:360,easing:'ease-in-out',fill:'forwards'}).finished.then(()=>{ hello.stop(); wel.hidden=true; }); card(120); }
$('#go').onclick=started;
function card(wait){
  setTimeout(()=>{ const s=$('#card'), v=$('#veil'); v.classList.add('on'); s.classList.add('on'); step(1); v.animate([{opacity:0},{opacity:1}],{duration:300});
    s.animate(reduce?[{opacity:0},{opacity:1}]:[{opacity:0,transform:'translate(-50%,-48%) scale(.98)'},{opacity:1,transform:'translate(-50%,-50%)'}],{duration:420,easing:E}); },wait);
}
$('#skipi').onclick=e=>{ e.preventDefault(); land(true); };
/* Sound is on or off for the whole intro. Where a browser holds it back, the button asks for the click it needs. */
const QUIET='officekit.intro.quiet_v1', snds=$$('.wsnd'); let asking=false, asked=false;
const pressed=v=>{ snds.forEach(b=>b.setAttribute('aria-pressed',v)); S.set(v); };
function asks(){ asking=S.blocked(); snds.forEach(b=>{ b.textContent=asking?'Turn on sound':'Sound'; b.classList.toggle('ask',asking); }); }
S.watch(asks);
snds.forEach(b=>{ for(const e of ['pointerdown','keydown']) b.addEventListener(e,()=>{ asked=asking; },true);
  b.onclick=()=>{ if(asked){ asked=false; return S.init(); } const v=b.getAttribute('aria-pressed')!=='true'; pressed(v); asks(); try{ v?localStorage.removeItem(QUIET):localStorage.setItem(QUIET,'1'); }catch(_){ /* not kept */ } }; });
addEventListener('resize',place);

/* ── The setup card, over the real Home ── */
const next=$('#next'), em=$('#em'), lk=$('#lk'), msg=$('#amsg');
let n=0, unlocked=false, busy=false;
function drawPicks(){ $('#picks').replaceChildren(...host.picks().map(p=>{ const l=document.createElement('label'), i=document.createElement('input'), s=document.createElement('span'); i.type='checkbox'; i.value=p.id; i.checked=p.on; s.textContent=p.groups.join(', '); i.setAttribute('aria-label',p.label); l.append(i,p.label,s); return l; })); }
$('#picks').onchange=()=>{ host.pick($$('#picks input').filter(x=>x.checked).map(x=>x.value)); S.tap(); };
function step(k){ n=k; if(k===1) drawPicks(); $$('.okstep').forEach(s=>s.classList.toggle('on',+s.dataset.s===k)); next.textContent=['','Continue','Unlock','Start using OfficeKit'][k]; $('#skip').textContent=k===2?'Use the free tools for now':'Skip'; if(k===2) $('#alt').hidden=!!state().noBuy;
  (k===2?em:next).focus(); if(!reduce&&k>1) $(`.okstep[data-s="${k}"]`).animate([{opacity:0,transform:'translateX(14px)'},{opacity:1,transform:'none'}],{duration:300,easing:E}); }
// A Mac that is already activated (or has no licence lock) has nothing to unlock.
next.onclick=()=>{ if(busy) return; if(n===1) return step(state().unlocked?3:2); if(n===2) return unlocked?step(3):unlock(); end(); };
$('#skip').onclick=e=>{ e.preventDefault(); if(busy) return; n===2?step(3):end(); };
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
  em.value=lk.value=''; unlocked=true; next.textContent='Continue'; next.focus(); S.done();
  // The slot counts license_activate returned, when it returned them.
  const {used,allowed}=a; say(Number.isInteger(used)&&Number.isInteger(allowed)&&used>0&&allowed>=used?`Unlocked. This Mac is ${used} of ${allowed} on your license.`:'Unlocked.','ok');
  $('#alt').hidden=true; $('#skip').style.visibility='hidden';
}
function end(){
  if(busy) return; busy=true; em.value=lk.value=''; if(n===3) S.done();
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
  if(n===3&&e.ctrlKey&&e.altKey&&e.code==='Space'){ e.preventDefault(); $('#bigkeys').classList.add('down'); setTimeout(()=>$('#bigkeys').classList.remove('down'),180); S.thock(); $('#keyline').textContent='That’s the one. It works from any app.'; } },true);
wake();
// The film's own window may have been told to be quiet.
const quiet=()=>{ try{ return localStorage.getItem(QUIET)==='1'; }catch(_){ return false; } };
if(location.hash==='#welcome'){ landed=true; film.hidden=true; wel.hidden=false; host.over.then(()=>{ if(quiet()) pressed(false); welcome(); }); return; }
try{ localStorage.removeItem(QUIET); }catch(_){ /* nothing kept */ }
if(!reduce) await Promise.race([S.prepare(show.END).catch(()=>{}),still(700)]);
play();
});
