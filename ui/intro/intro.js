/* The first-open intro (approved: "The real app, up close"): the screen fades to black, one camera move goes over the
   app's own screens, and it lands on this Mac's real Home, where its window sits. The setup card then sits over it.
   The app plays the film in a window of its own over the whole Mac screen (#film, src-tauri/src/intro_film.rs) and shows
   the card in its main window (#card); where that window can't open, and in the prototype, one page does both. SCREENS (ui/intro/screens) and the sound
   (sound.js) are bundled ahead of this file by scripts/build-app-ui.mjs. Everything real comes from the window that
   shows this page (ui/wire/intro.js, window.OfficeKitIntroHost, same origin): its Home, its sidebar, the licence's own
   activation with its answer word for word, and Buy. A Mac that is already activated skips Unlock; a private beta shows
   no Buy link. The email and key are never kept: both are cleared on success and when the intro ends. */
document.addEventListener('DOMContentLoaded',async()=>{
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches, E='cubic-bezier(.22,1,.36,1)';
/* The film's own window has no app around it: the shell hands it a copy of the main window's Home. */
async function shell(){
  if(location.hash!=='#film'||!window.__TAURI__) return null;
  const call=c=>window.__TAURI__.core.invoke(c), look=async()=>{ shot=await call('intro_film_shot'); const d=document.createElement('template'); d.innerHTML=shot.home; return d.content; };
  let shot=null, page=await look();
  return {alone:true,theme:()=>shot.theme,side:()=>shot.side,frame:()=>shot.frame,defs:()=>$('svg defs',page),home:async()=>{ page=await look(); return $('.win',page); },
    begin:()=>call('intro_film_show'),covered:()=>call('intro_film_covered'),end:()=>call('intro_film_end')};
}
const host=await (async()=>{ try{ return window.parent!==window&&window.parent.OfficeKitIntroHost||await shell(); }catch(_){ return null; } })();
if(!host) return;
const state=()=>{ try{ return host.state(); }catch(_){ return {unlocked:false,noBuy:false}; } };

/* The window's theme, its shared icon shapes and its place on this page: the card and the film match them. */
const root=document.documentElement, up=host.alone?null:window.parent.document, theme=()=>{ root.dataset.theme=(up?up.documentElement.dataset.theme:host.theme())||'light'; };
theme(); if(up) new MutationObserver(theme).observe(up.documentElement,{attributes:true,attributeFilter:['data-theme']});
const defs=up?$('svg defs',up):host.defs(); if(defs) document.body.append(document.importNode(defs.parentNode,true));
let F; // where the OfficeKit window is on this page
const place=()=>{ F=host.frame?host.frame():{x:0,y:0,w:innerWidth,h:innerHeight}; const side=up?($('#win .side',up)||{offsetWidth:224}).offsetWidth:host.side();
  for(const [k,v] of Object.entries({side,x:F.x,y:F.y,w:F.w,h:F.h})) root.style.setProperty('--win-'+k,v+'px'); };
place();

/* ── The film: six windows of the app side by side, each the size of the real one. W and H are a window's; VW and VH are what
   the camera sees (the Mac's whole screen, or the window when the film plays inside it) ── */
const GAP=70, POS={voice:[0,0],mask:[1,0],shot:[2,0],invoice:[0,1],home:[1,1],storage:[2,1]};
const film=$('#film'), world=$('#world'), win={};
world.innerHTML=Object.keys(POS).map(k=>`<div data-win="${k}">${SCREENS[k]||'<div class="win"></div>'}</div>`).join('');
for(const k in POS){ win[k]=$(`[data-win="${k}"] .win`); win[k].inert=true; }
let W=0, H=0, VW=0, VH=0, cam={x:0,y:0,z:1}, SH, PATH, landed=false, T=[];
const later=(ms,f)=>T.push(setTimeout(f,ms));
const at=k=>[POS[k][0]*(W+GAP),POS[k][1]*(H+GAP)];
const box=n=>{ const r=n.getBoundingClientRect(), o=world.getBoundingClientRect(), k=cam.z; return {x:(r.left-o.left)/k,y:(r.top-o.top)/k,w:r.width/k,h:r.height/k}; };
// Windows out of view are not painted.
const put=c=>{ cam=c; world.style.transform=`translate(${VW/2-c.x*c.z}px,${VH/2-c.y*c.z}px) scale(${c.z})`;
  const hw=VW/2/c.z+40, hh=VH/2/c.z+40; for(const k in win){ const [x,y]=at(k), v=x<c.x+hw&&x+W>c.x-hw&&y<c.y+hh&&y+H>c.y-hh?'visible':'hidden'; if(win[k].style.visibility!==v) win[k].style.visibility=v; } };
const lerp=(a,b,t)=>a+(b-a)*t, zl=(a,b,t)=>Math.exp(lerp(Math.log(a),Math.log(b),t));
const io=t=>t<.5?16*t**5:1-(-2*t+2)**5/2, soft=t=>t<.5?4*t**3:1-(-2*t+2)**3/2;
/* The camera's stops, measured from the real layout at this window's size: a card fills most of the window, no closer than
   `max`, so type never blows up in a big window or runs off a small one. */
function measure(){
  place(); W=F.w; H=F.h; VW=innerWidth; VH=innerHeight; const big=VW/W;
  for(const k in win){ const [x,y]=at(k); Object.assign(win[k].style,{left:x+'px',top:y+'px',width:W+'px',height:H+'px'}); }
  put({x:0,y:0,z:1});
  const card=(n,max,dy=0)=>{ const b=box(n), z=Math.min(max*big,.94*VW/b.w); return {x:b.x+b.w/2,y:b.y+b.h/2+dy,z}; };
  const side=$('.side',win.shot).offsetWidth, sc=box($('.sestrip',win.shot)), bar=box($('.bar',win.storage).closest('.card')), sz=1.7*Math.min(1,W/1220)*big;
  const [hx,hy]=at('home'), all={x:(3*W+2*GAP)/2,y:(2*H+GAP)/2,z:.93*VW/(3*W+2*GAP)};
  // In a big window the mask card is far wider than its text: it is framed from its left edge, where the text is.
  const mb=box($('pre.out',win.mask).closest('.card')); let mask=card($('pre.out',win.mask).closest('.card'),2.02,14); if(mask.z<1.6*big) mask={...mask,x:mb.x-34+W/2/1.7,z:1.7*big};
  SH={voice:card($('.pg-rec',win.voice),1.95),mask,
    shot:{x:at('shot')[0]+side+(W-side)/2,y:sc.y-14+VH/2*(W-side)/VW,z:VW/(W-side)},storage:{x:bar.x-34+VW/2/sz,y:bar.y+bar.h/2+40,z:sz},all,home:{x:hx+VW/2-F.x,y:hy+VH/2-F.y,z:1}};
  for(const k of ['voice','mask','shot','storage']) SH[k].y=Math.max(SH[k].y,at(k)[1]+VH/2/SH[k].z); // never above the window's top edge
  const drift=(c,by=1.045)=>({...c,z:c.z*by}); let t=0; PATH=[];
  // from, to, ms, easing, how far the camera backs off on the way
  const seg=(a,b,ms,e=x=>x,dip=0)=>{ PATH.push({a,b,t,ms,e,dip}); t+=ms; };
  seg(SH.voice,drift(SH.voice),1700); seg(drift(SH.voice),SH.mask,760,io,.28); seg(SH.mask,drift(SH.mask),1500); seg(drift(SH.mask),SH.shot,760,io,.24);
  seg(SH.shot,drift(SH.shot,1.012),1450); seg(drift(SH.shot,1.012),SH.storage,740,io,.2); seg(SH.storage,drift(SH.storage),1150); seg(drift(SH.storage),SH.all,1050,soft);
  seg(SH.all,drift(SH.all,1.02),380); seg(drift(SH.all,1.02),SH.home,980,io); PATH.total=t;
}
function camAt(t){ const s=PATH.find(p=>t<p.t+p.ms)||PATH[PATH.length-1], k=s.e(Math.min(1,Math.max(0,(t-s.t)/s.ms))), z=zl(s.a.z,s.b.z,k)*(1-s.dip*Math.sin(Math.PI*k));
  // pan in step with the zoom, so the target grows from the middle instead of sliding in from the side
  const q=s.dip||Math.abs(s.a.z-s.b.z)<.2?k:(1/z-1/s.a.z)/(1/s.b.z-1/s.a.z); return {x:lerp(s.a.x,s.b.x,q),y:lerp(s.a.y,s.b.y,q),z}; }
/* The middle window is a copy of this Mac's Home as it is now, so the film ends on what is really behind it. */
let copied=false;
const copyHome=async()=>{ if(copied) return; copied=true; const real=await host.home(), old=win.home; if(!real) return; const w=document.importNode(real,true); w.inert=true; w.classList.remove('away'); w.style.cssText=old.style.cssText; old.replaceWith(w); win.home=w; const y=$('#scroll',w); if(y) y.scrollTop=0; };

/* ── What happens on each screen ── */
const SAID='Okay, so the board pack goes out on Thursday. Sam checks the numbers, and I’ll send it to the directors before lunch.'.split(' ');
const RAW=['jordan.ellis@northwind.example','+44 20 7946 0958','4539 1488 0323 4821'];
const live=$('.pg-live',win.voice), timer=$('.timer',win.voice), hits=$$('pre .pii-hit.masked',win.mask).slice(0,RAW.length), masked=hits.map(n=>n.textContent);
const bars=$$('.bar i',win.storage), widths=bars.map(n=>n.style.width), freed=$$('span',win.storage).find(n=>/^[\d.]+ GB$/.test(n.textContent)&&/600 30px/.test(n.getAttribute('style')||''));
function rest(){ live.textContent=''; timer.textContent='00:12'; hits.forEach((n,i)=>{ n.textContent=RAW[i]; n.classList.remove('masked'); }); bars.forEach(n=>{ n.style.width='0%'; }); if(freed) freed.textContent='0.0 GB'; }
const frames=(ms,f)=>{ const t0=performance.now(); requestAnimationFrame(function g(now){ if(landed) return; const t=Math.max(0,now-t0); f(Math.min(t,ms)); if(t<ms) requestAnimationFrame(g); }); };
function talk(){ SAID.forEach((_,i)=>later(180+i*92,()=>{ live.textContent=SAID.slice(0,i+1).join(' '); })); later(760,()=>{ timer.textContent='00:13'; }); later(1760,()=>{ timer.textContent='00:14'; });
  const wave=$$('.pg-wave i',win.voice); frames(2500,ms=>{ const t=ms/1000; wave.forEach((b,i)=>{ b.style.height=5+34*Math.sin(i/39*Math.PI)*Math.abs(Math.sin(t*5.1+i*.55)*.6+Math.sin(t*8.3+i*1.3)*.4)+'px'; }); }); }
function hide(){ hits.forEach((n,i)=>{ const to=masked[i], from=RAW[i], t=260+i*330; later(t,()=>n.classList.add('masked')); [...to].forEach((_,j)=>later(t+j*11,()=>{ n.textContent=to.slice(0,j+1)+from.slice(j+1); })); later(t+to.length*11+11,()=>{ n.textContent=to; }); }); }
function draw(){ const c=$('#secanvas',win.shot), ln=$('[data-ln="1"]',c); if(!ln) return;
  c.insertAdjacentHTML('beforeend','<div class="oki-mark"></div><svg class="oki-cur" viewBox="0 0 20 22"><path d="M3 2v15l4-3.6 2.6 6 2.7-1.2-2.6-5.8H15z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>');
  const o=c.getBoundingClientRect(), k=cam.z, rg=document.createRange(); rg.selectNodeContents(ln); const b=rg.getBoundingClientRect(), x=(b.left-o.left)/k-10, y=(b.top-o.top)/k-7, w=b.width/k+20, h=b.height/k+14, m=$('.oki-mark',c), go='cubic-bezier(.4,0,.2,1)', to=(a,d)=>`translate(${a}px,${d}px)`;
  $('.oki-cur',c).animate([{opacity:0,transform:to(x+w+70,y+130)},{opacity:1,transform:to(x-3,y-2),offset:.42,easing:go},{opacity:1,transform:to(x-3,y-2),offset:.48,easing:go},{opacity:1,transform:to(x+w-3,y+h-2)}],{duration:1150,easing:'cubic-bezier(.3,0,.2,1)',fill:'forwards'});
  Object.assign(m.style,{left:x+'px',top:y+'px'}); m.animate([{opacity:1,width:'0px',height:'0px'},{opacity:1,width:w+'px',height:h+'px'}],{duration:598,delay:552,easing:go,fill:'forwards'}); }
function fill(){ bars.forEach((n,i)=>{ n.style.width=widths[i]; n.animate([{width:'0%'},{width:widths[i]}],{duration:620,delay:i*55,easing:E,fill:'backwards'}); }); if(freed) frames(950,ms=>{ freed.textContent=(20*(1-(1-ms/950)**3)).toFixed(1)+' GB'; }); }

const still=ms=>new Promise(r=>setTimeout(r,ms));
async function play(){
  // The blackout: everything on the page's screen fades to black, a beat, then the first picture.
  if(host.begin) await host.begin(); if(landed) return;
  film.style.opacity=''; film.animate([{opacity:0},{opacity:1}],{duration:700,easing:'ease-in-out'}); await still(700); if(host.covered) host.covered(); await still(250); if(landed) return;
  world.style.opacity=''; world.animate([{opacity:0},{opacity:1}],{duration:450,easing:'ease-out'});
  if(reduce){ await copyHome(); put(SH.all); later(1800,land); return; } // Reduce motion: the overview, held, then the card
  const t=i=>PATH[i].t; rest(); talk(); later(t(2)-160,hide); later(t(4)-120,draw); later(t(6)-220,fill); later(t(6)+500,copyHome); S.film();
  let t0=null; requestAnimationFrame(function f(now){ if(landed) return; if(t0===null) t0=now; const k=now-t0; put(camAt(k)); if(k<PATH.total) requestAnimationFrame(f); else land(); });
}
function land(early){
  if(landed) return; landed=true; T.forEach(clearTimeout); T=[]; if(early===true) S.stop();
  if(!copied&&!host.alone) host.home();
  $('.filmbar').hidden=true;
  film.animate([{opacity:getComputedStyle(film).opacity},{opacity:0}],{duration:early===true?300:500,easing:'ease-in-out',fill:'forwards'}).finished.then(()=>{ film.hidden=true; world.textContent=''; if(host.end) host.end(); });
  if(!host.alone) card(early===true?150:600);
}
function card(wait){
  setTimeout(()=>{ const s=$('#card'), v=$('#veil'); v.classList.add('on'); s.classList.add('on'); step(1); v.animate([{opacity:0},{opacity:1}],{duration:300});
    s.animate(reduce?[{opacity:0},{opacity:1}]:[{opacity:0,transform:'translate(-50%,-48%) scale(.98)'},{opacity:1,transform:'translate(-50%,-50%)'}],{duration:420,easing:E}); },wait);
}
$('#skipi').onclick=e=>{ e.preventDefault(); land(true); };
$('#snd').onclick=()=>{ const v=$('#snd').getAttribute('aria-pressed')!=='true'; $('#snd').setAttribute('aria-pressed',v); S.set(v); };
addEventListener('resize',()=>{ landed?place():measure(); });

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
const wake=()=>S.init();
addEventListener('pointerdown',wake,true);
addEventListener('keydown',e=>{ wake();
  if(e.key==='Escape'&&!landed){ e.preventDefault(); return land(true); }
  if(n===3&&e.ctrlKey&&e.altKey&&e.code==='Space'){ e.preventDefault(); $('#bigkeys').classList.add('down'); setTimeout(()=>$('#bigkeys').classList.remove('down'),180); S.thock(); $('#keyline').textContent='That’s the one. It works from any app.'; } },true);
wake();
if(location.hash==='#card'){ landed=true; film.hidden=true; world.textContent=''; host.home(); document.fonts.ready.then(()=>card(0)); return; }
document.fonts.ready.then(async()=>{ measure(); if(!reduce){ put(SH.voice); await Promise.race([S.prepare([...PATH.map(p=>p.t/1000),PATH.total/1000],SAID.length).catch(()=>{}),new Promise(r=>setTimeout(r,700))]); } play(); });
});
