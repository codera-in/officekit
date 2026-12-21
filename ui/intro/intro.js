/* The first-open intro (Phase J): the approved mock's script (design/mocks/officekit-first-open.html), from the opening
   on. What the mock faked is real here, through the window that shows this page (ui/wire/intro.js,
   window.OfficeKitIntroHost, same origin): Unlock sends the email and key to the licence's own activation and shows its
   answer word for word; Buy opens the checkout page; the picks are kept and put those tools first in the sidebar; the
   end hands over to the window. A Mac that is already activated skips Unlock; a private beta shows no Buy link. The
   email and key are never kept: both are cleared on success and when the intro ends. */
document.addEventListener('DOMContentLoaded',()=>{
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE='cubic-bezier(.2,.8,.2,1)', SPRING='cubic-bezier(.3,1.5,.5,1)';
const scr=$('#scr');
const host=()=>{ try{ return window.parent!==window&&window.parent.OfficeKitIntroHost||null; }catch(_){ return null; } };
const hostState=()=>{ const h=host(); try{ return h?h.state():{unlocked:false,noBuy:false}; }catch(_){ return {unlocked:false,noBuy:false}; } };

/* ── Icons ── */
const I={
  pdf:'<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M10 13h6M10 17h4"/>',
  img:'<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/>',
  mic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4"/>',
  folder:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  num:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2M12 12h2M16 12h0M8 16h2M12 16h2"/>',
  check:'<path d="m5 12 5 5 9-10"/>',
  on:'<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>',
  off:'<path d="M4 9v6h4l5 4V5L8 9z"/><path d="m17 10 4 4M21 10l-4 4"/>'
};
const ico=(n,cls='')=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="${cls}">${I[n]}</svg>`;
$$('[data-i]').forEach(e=>e.outerHTML=ico(e.dataset.i));

/* ── Sound: synthesised on this Mac with Web Audio, no audio files (the mock's). It starts on the first click or key,
   as a page may not play sound before one. ── */
const S=(()=>{
  let c=null, master=null, rev=null, noise=null, on=true;
  const init=()=>{
    if(c) return c.resume();
    const AC=window.AudioContext||window.webkitAudioContext; if(!AC) return Promise.resolve();
    c=new AC();
    const comp=c.createDynamicsCompressor(); comp.threshold.value=-18; comp.knee.value=14; comp.ratio.value=3; comp.connect(c.destination);
    master=c.createGain(); master.gain.value=on?.85:0; master.connect(comp);
    const len=c.sampleRate*3.4|0, ir=c.createBuffer(2,len,c.sampleRate);
    for(let ch=0;ch<2;ch++){const d=ir.getChannelData(ch); for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/len,2.6);}
    rev=c.createConvolver(); rev.buffer=ir; const rg=c.createGain(); rg.gain.value=.55; rev.connect(rg); rg.connect(master);
    const nl=c.sampleRate*2|0; noise=c.createBuffer(1,nl,c.sampleRate); const nd=noise.getChannelData(0); for(let i=0;i<nl;i++) nd[i]=Math.random()*2-1;
    return c.resume();
  };
  const ready=()=>c&&on&&c.state==='running';
  const bus=(wet)=>{const g=c.createGain(); g.connect(master); if(wet){const s=c.createGain(); s.gain.value=wet; g.connect(s); s.connect(rev);} return g;};
  const env=(g,t,a,peak,d)=>{g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(peak,t+a); g.gain.exponentialRampToValueAtTime(.0001,t+a+d);};
  const tone=(type,f,t,dur,out,{detune=0,to=null}={})=>{const o=c.createOscillator(); o.type=type; o.frequency.setValueAtTime(f,t); if(to) o.frequency.exponentialRampToValueAtTime(to,t+dur); o.detune.value=detune; o.connect(out); o.start(t); o.stop(t+dur+.05); return o;};
  const hiss=(t,dur,out)=>{const s=c.createBufferSource(); s.buffer=noise; s.connect(out); s.start(t,Math.random()*1.5); s.stop(t+dur);};
  const filt=(type,f,q,out)=>{const b=c.createBiquadFilter(); b.type=type; b.frequency.value=f; b.Q.value=q; b.connect(out); return b;};
  const D=[146.83,164.81,185,220,246.94,293.66,329.63,369.99,440,493.88,587.33,659.25,739.99,880]; // D major pentatonic, rising
  return {
    init, D,
    get on(){return on;},
    set(v){on=v; if(master) master.gain.setTargetAtTime(v?.85:0,c.currentTime,.06);},
    pluck(i){ if(!ready()) return; const t=c.currentTime, f=D[5+(i%9)];
      const g=c.createGain(); env(g,t,.003,.2,1.2); g.connect(bus(.5)); tone('sine',f,t,1.3,g);
      const g2=c.createGain(); env(g2,t,.002,.05,.35); g2.connect(bus(.3)); tone('triangle',f*2,t,.4,g2); },
    bell(root=293.66,gain=.16){ if(!ready()) return; const t=c.currentTime;
      [[1,1,3.4],[2.0,.42,2.2],[2.76,.3,1.5],[5.4,.1,.8]].forEach(([r,v,d])=>[root,root*1.25,root*1.5].forEach((f,k)=>{const g=c.createGain(); env(g,t+k*.05,.004,gain*v/(k?1.4:1),d); g.connect(bus(.7)); tone('sine',f*r,t+k*.05,d+.1,g);})); },
    whoosh(dur=1,f0=300,f1=2600,gain=.16){ if(!ready()) return; const t=c.currentTime;
      const g=c.createGain(); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(gain,t+dur*.6); g.gain.exponentialRampToValueAtTime(.0001,t+dur); g.connect(bus(.4));
      const b=c.createBiquadFilter(); b.type='bandpass'; b.Q.value=1.3; b.frequency.setValueAtTime(f0,t); b.frequency.exponentialRampToValueAtTime(f1,t+dur); b.connect(g); hiss(t,dur,b); },
    thump(gain=.75){ if(!ready()) return; const t=c.currentTime; const g=c.createGain(); env(g,t,.004,gain,.45); g.connect(bus(.2)); tone('sine',120,t,.45,g,{to:40});
      const g2=c.createGain(); env(g2,t,.001,.07,.02); hiss(t,.03,filt('highpass',3000,.7,g2)); g2.connect(master); },
    clack(){ if(!ready()) return; const t=c.currentTime; [0,.042].forEach((o,k)=>{const g=c.createGain(); env(g,t+o,.001,k?.22:.32,.03); g.connect(bus(.25)); hiss(t+o,.04,filt('bandpass',k?2300:3100,3,g));});
      const g=c.createGain(); env(g,t,.001,.05,.08); g.connect(bus(.3)); tone('sine',1760,t,.1,g); },
    key(){ if(!ready()) return; const t=c.currentTime, f=900+Math.random()*500; const g=c.createGain(); env(g,t,.001,.05,.025); g.connect(bus(.06)); hiss(t,.03,filt('bandpass',f,1.4,g));
      const g2=c.createGain(); env(g2,t,.001,.025,.03); g2.connect(master); tone('sine',140+Math.random()*30,t,.04,g2); },
    tick(g0=.035,f=2600){ if(!ready()) return; const t=c.currentTime; const g=c.createGain(); env(g,t,.001,g0,.03); g.connect(bus(.15)); tone('sine',f,t,.05,g); },
    cut(){ if(!ready()) return; const t=c.currentTime; const g=c.createGain(); env(g,t,.002,.14,.07); g.connect(bus(.2)); hiss(t,.09,filt('bandpass',5200+Math.random()*1400,5,g));
      const g2=c.createGain(); env(g2,t,.001,.025,.06); g2.connect(master); tone('sine',3300,t,.07,g2,{to:2500}); },
    thock(){ if(!ready()) return; const t=c.currentTime; const g=c.createGain(); env(g,t,.001,.28,.05); g.connect(bus(.12)); hiss(t,.05,filt('lowpass',1400,.8,g));
      const g2=c.createGain(); env(g2,t,.002,.22,.08); g2.connect(master); tone('sine',170,t,.1,g2,{to:120}); },
    buzz(){ if(!ready()) return; const t=c.currentTime; [0,.17].forEach(o=>{const g=c.createGain(); env(g,t+o,.004,.16,.12); g.connect(bus(.1)); tone('square',98,t+o,.14,filt('lowpass',380,.7,g));}); }
  };
})();
const wake=()=>{ S.init().catch(()=>{}); };
addEventListener('pointerdown',wake,true); addEventListener('keydown',wake,true);

/* ── State ── */
let run=0, T=[], ostep=0, picks=new Set(), unlocked=false, busy=false;
const later=(ms,f)=>{const r=run; T.push(setTimeout(()=>{if(r===run) f();},ms));};
const wait=ms=>new Promise(r=>later(ms,r));
// Every earlier label leaves, not just the first: a quick answer (Checking… then Try again) otherwise kept one behind.
const label=html=>{const l=$('#nextlbl'), olds=[...l.children]; if(olds.length&&olds[olds.length-1].innerHTML===html) return; const n=document.createElement('span'); n.innerHTML=html; l.append(n);
  if(reduce){olds.forEach(o=>o.remove()); return;}
  n.animate([{opacity:0,transform:'translateY(8px)',filter:'blur(4px)'},{opacity:1,transform:'none',filter:'blur(0)'}],{duration:260,easing:EASE});
  olds.forEach(old=>old.animate([{opacity:1},{opacity:0,transform:'translateY(-8px)',filter:'blur(4px)'}],{duration:200,easing:EASE}).finished.then(()=>old.remove(),()=>old.remove()));};

/* ── 1. The window opens straight into the opening (the mock's Dock click is the real launch) ── */
function begin(){
  const r=++run;
  scr.classList.add('live');
  const st=hostState(); unlocked=!!st.unlocked; if(st.noBuy) $('#alt').hidden=true;
  opening(r);
}

/* ── 2. The opening: ⌃⌥ Space, four everyday requests, each answered on the spot (about 8 s) ── */
const rise=(el,d=0,dist=12)=>el.animate(reduce?[{opacity:0},{opacity:1}]:[{opacity:0,transform:`translateY(${dist}px)`,filter:'blur(6px)'},{opacity:1,transform:'none',filter:'blur(0)'}],{duration:480,delay:d,easing:EASE,fill:'both'});
const sink=(el,dur=280)=>el.animate(reduce?[{opacity:1},{opacity:0}]:[{opacity:1},{opacity:0,filter:'blur(6px)'}],{duration:dur,easing:EASE,fill:'forwards'});
const count=(el,from,to,ms,fmt)=>new Promise(res=>{const t0=performance.now(); const f=now=>{const k=Math.min(1,(now-t0)/ms), e=1-Math.pow(1-k,3); el.textContent=fmt(from+(to-from)*e); k<1?requestAnimationFrame(f):res();}; requestAnimationFrame(f);});
const ASKS=[
  // Each request is one the app's own tool search answers (CommsEngine.search_tools), with the tool's real name and group.
  {q:'bank statement to excel',tool:'Bank Statement Extractor',grp:'Finance & Documents',ic:'pdf',from:'Statement.pdf',num:[0,214],fmt:v=>Math.round(v)+' rows',to:'✓ 214 rows in Excel'},
  {q:'heic to jpg',tool:'Resize, convert & compress',grp:'Images',ic:'img',from:'12 × HEIC',to:'✓ 12 × JPG'},
  {q:'meeting notes',tool:'Meeting Notes',grp:'Audio & Dictation',ic:'mic',from:'58 min recording',to:'✓ Notes + action items'},
  {q:'mask personal information',tool:'Find & Mask Personal Information',grp:'Privacy',ic:'lock',from:'4929 1730 2284 4821',to:'✓ •••• •••• •••• 4821'}
];
let skipped=false; const NEVER=new Promise(()=>{}); const W=ms=>skipped?NEVER:wait(ms).then(()=>skipped?NEVER:0); // after Skip intro, the running request stops where it is
async function opening(r){
  skipped=false; scr.classList.add('story-on');
  $('#story').animate([{opacity:0},{opacity:1}],{duration:400,fill:'both'});
  $('#sline').textContent='Type what you need'; rise($('#sline'),150);
  later(200,()=>{ $('#lbar').animate(reduce?[{opacity:0},{opacity:1}]:[{opacity:0,transform:'translateY(10px) scale(.97)'},{opacity:1,transform:'none'}],{duration:420,easing:EASE,fill:'both'}); S.thock(); });
  rise($('#skipi'),600);
  await W(700);
  for(let i=0;i<ASKS.length;i++){ await ask(ASKS[i],i); if(r!==run||skipped) return; }
  endCard();
}
async function ask(a,i){
  const txt=$('#qtxt'), list=$('#qres');
  [...a.q].forEach((ch,j)=>later(j*26,()=>{txt.textContent+=ch; if(j%2===0) S.key();}));
  await W(a.q.length*26+90);
  list.querySelector('.go')?.classList.remove('go');
  const row=document.createElement('div'); row.className='row go';
  row.innerHTML=`<span class="ic">${ico(a.ic)}</span><span>${a.tool} <small>· ${a.grp}</small></span><span class="proof">${a.from}</span>`;
  list.prepend(row); S.pluck(i*2+2);
  if(!reduce) row.animate([{height:'0px',opacity:0},{height:'56px',opacity:1}],{duration:260,easing:EASE});
  await W(240);
  const pf=row.querySelector('.proof');
  if(a.num) await count(pf,a.num[0],a.num[1],520,a.fmt);
  else await W(260);
  if(skipped) return W(0);
  pf.textContent=a.to; pf.classList.add('ok'); S.tick(.02,1700);
  if(!reduce) pf.animate([{opacity:0,filter:'blur(4px)'},{opacity:1,filter:'blur(0)'}],{duration:220});
  await W(380);
  txt.textContent='';
}
function endCard(){
  $('#lbar .go')?.classList.remove('go');
  const t=$('#sline'); t.getAnimations().forEach(x=>x.cancel());
  t.textContent='65+ tools like these, all on this Mac'; rise(t,0,8); S.bell(293.66,.12);
  sink($('#skipi'),200);
  later(1300,toStage);
}
$('#skipi').onclick=e=>{e.preventDefault(); if(skipped) return; skipped=true; T.forEach(clearTimeout); T=[]; toStage();};

/* ── 3. The setup steps ── */
function toStage(){
  const st=$('#stage');
  scr.classList.add('onb');
  S.whoosh(1,240,3200,.1);
  sink($('#story'),480);
  st.animate(reduce?[{opacity:0},{opacity:1}]:[{opacity:0,filter:'blur(24px)',transform:'scale(1.04)'},{opacity:1,filter:'blur(0)',transform:'none'}],{duration:900,delay:200,easing:EASE,fill:'both'});
  later(380,()=>goStep(2));
  later(1100,()=>scr.classList.remove('story-on'));
}

/* ── 4. Steps ── */
const LABELS={1:'Continue',2:'Continue',3:'Unlock',4:'Open OfficeKit'};
function goStep(n){
  const prev=$('.step.on'); ostep=n;
  $$('.prog i').forEach((b,i)=>b.classList.toggle('done',i<n-1));
  label(n===3&&unlocked?'Continue':LABELS[n]);
  $('#skip').textContent=n===3?'Use the free tools for now':'Skip';
  const next=$(`.step[data-s="${n}"]`);
  const show=()=>{ prev?.classList.remove('on'); next.classList.add('on'); if(reduce){ if(n===3) later(400,()=>$('#em').focus()); return; }
    const h=next.querySelector('h1');
    if(!h.dataset.split){h.dataset.split=1; h.innerHTML=h.textContent.split(' ').map(w=>`<span class="wm"><span>${w}</span></span>`).join(' ');}
    h.querySelectorAll('.wm>span').forEach((w,i)=>w.animate([{transform:'translateY(110%) rotate(5deg)'},{transform:'none'}],{duration:760,delay:i*45,easing:EASE,fill:'both'}));
    [...next.children].filter(c=>c!==h).forEach((c,i)=>c.animate([{opacity:0,transform:'translateY(14px)',filter:'blur(6px)'},{opacity:1,transform:'none',filter:'blur(0)'}],{duration:620,delay:200+i*90,easing:EASE,fill:'both'}));
    if(n===3) later(400,()=>$('#em').focus());
  };
  if(prev&&!reduce){ S.whoosh(.45,700,2400,.05); prev.animate([{opacity:1},{opacity:0,transform:'translateY(-12px)',filter:'blur(8px)'}],{duration:280,easing:EASE}).finished.then(show); }
  else show();
}
// A Mac that is already activated (or has no licence lock) has nothing to unlock: Continue goes on to the shortcut.
const afterPicks=()=>{ const st=hostState(); if(st.unlocked) unlocked=true; if(st.noBuy) $('#alt').hidden=true; return unlocked?4:3; };
$('#next').onclick=()=>{
  if(busy) return;
  if(ostep===2) return goStep(afterPicks());
  if(ostep===3) return unlocked?goStep(4):unlock();
  if(ostep===4) return finale();
};
$('#skip').onclick=e=>{e.preventDefault(); if(busy) return; if(ostep===3) goStep(4); else finale();};
$('#picks').onclick=e=>{const p=e.target.closest('.pick'); if(!p) return; const on=p.getAttribute('aria-pressed')!=='true'; p.setAttribute('aria-pressed',on);
  on?picks.add(p.dataset.g):picks.delete(p.dataset.g); if(on) S.pluck([...$$('.pick')].indexOf(p)+2); else S.tick(.03,1400);};
$('#buy').onclick=e=>{e.preventDefault(); const h=host(); if(h) h.buy();};

/* ── 5. Unlock: typing the key cuts it ── */
const NOTCH=10, dep=Array(NOTCH).fill(0), tgt=Array(NOTCH).fill(0);
const fnv=s=>{let h=2166136261; for(let i=0;i<s.length;i++){h^=s.charCodeAt(i); h=Math.imul(h,16777619);} return h>>>0;};
const blade=()=>{let d='M162 92H584L614 110L584 128'; for(let i=NOTCH-1;i>=0;i--){const x=300+i*28, y=128-dep[i]; d+=`L${x+11} 128L${x+5} ${y}L${x-5} ${y}L${x-11} 128`;} return d+'L162 128Z';};
let raf=0; const tickBlade=()=>{let moving=false; for(let i=0;i<NOTCH;i++){const dd=tgt[i]-dep[i]; if(Math.abs(dd)>.15){dep[i]+=dd*.28; moving=true;} else dep[i]=tgt[i];} $('#kpath').setAttribute('d',blade()); raf=moving?requestAnimationFrame(tickBlade):0;};
const sparks=x=>{ if(reduce) return; const g=$('#ksparks'); for(let i=0;i<6;i++){const c=document.createElementNS('http://www.w3.org/2000/svg','circle'); c.setAttribute('cx',x); c.setAttribute('cy',128); c.setAttribute('r',1.6+Math.random()*1.6); c.setAttribute('fill',i%2?'#ffffff':'#a9a5ff'); g.append(c);
  const a=Math.PI*(.15+Math.random()*.7), v=26+Math.random()*34; c.animate([{transform:'none',opacity:1},{transform:`translate(${Math.cos(a)*v*(Math.random()<.5?-1:1)}px,${Math.sin(a)*v}px)`,opacity:0}],{duration:420+Math.random()*260,easing:'cubic-bezier(.2,.7,.3,1)'}).onfinish=()=>c.remove();}};
let lastLen=0;
$('#lk').addEventListener('input',e=>{
  const v=e.target.value, n=v.length; e.target.removeAttribute('aria-invalid');
  for(let p=0;p<NOTCH;p++){let j=-1; for(let q=p;q<n;q+=NOTCH) j=q; tgt[p]=j<0?0:6+(fnv(v.slice(0,j+1))%4)*4;}
  if(n>lastLen){S.cut(); sparks(300+((n-1)%NOTCH)*28);} else if(n<lastLen) S.tick(.025,1200);
  lastLen=n; if(reduce){ for(let i=0;i<NOTCH;i++) dep[i]=tgt[i]; $('#kpath').setAttribute('d',blade()); } else if(!raf) raf=requestAnimationFrame(tickBlade);
  $('#kglow').style.opacity=Math.min(1,n/18)*.9;
});
$('#em').addEventListener('input',e=>e.target.removeAttribute('aria-invalid'));
$('#act').addEventListener('submit',e=>{e.preventDefault(); $('#next').click();});
// The form has no submit button, so Return in either field would do nothing: it presses Unlock.
$('#act').addEventListener('keydown',e=>{ if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); $('#next').click(); } });
const msg=(text,cls='')=>{const m=$('#amsg'); m.className='amsg '+cls; m.textContent=text; if(!reduce) m.animate([{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:240,easing:EASE});};
const shake=el=>{el.setAttribute('aria-invalid','true'); el.focus(); if(!reduce) el.animate([{transform:'none'},{transform:'translateX(-7px)'},{transform:'translateX(6px)'},{transform:'translateX(-4px)'},{transform:'translateX(2px)'},{transform:'none'}],{duration:380,easing:'ease-out'}); S.buzz();};

async function unlock(){
  const em=$('#em'), lk=$('#lk'), email=em.value.trim(), key=lk.value.trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254){ msg('Enter the email you bought OfficeKit with.','bad'); return shake(em); }
  if(!key){ msg('Paste the license key from your receipt. It starts with OK1.','bad'); return shake(lk); }
  busy=true; const kw=$('#kwrap'); $('#next').setAttribute('aria-busy','true'); label('Checking…'); em.disabled=lk.disabled=true;
  msg('Checking your email and key, and linking this Mac…');
  const ins=reduce?null:kw.animate([{transform:'none'},{transform:'translateX(26px)'}],{duration:320,easing:EASE,fill:'forwards'});
  S.tick(.05,1800);
  const hum=reduce?null:$('#kturn').animate([{transform:'none'},{transform:'translateY(-1px)'},{transform:'translateY(1px)'},{transform:'none'}],{duration:180,iterations:Infinity});
  for(let i=0;i<6;i++) later(260+i*200,()=>S.tick(.018,1500+i*60));
  // The licence's own activation (license_activate) answers; its message is shown as the shell words it.
  const h=host();
  let answer;
  try{ answer=h?await h.activate(email,key):{ok:false,message:'License activation is available in the OfficeKit desktop app.'}; }
  catch(_){ answer={ok:false,message:'Activation could not be completed. Try again.'}; }
  hum?.cancel();
  if(answer&&answer.ok){ em.value=''; lk.value=''; return unlocked_(answer); }
  // Not unlocked: the key will not turn and slides back out
  if(!reduce){ kw.animate([{transform:'translateX(26px)'},{transform:'translateX(26px) rotate(-3deg)'},{transform:'translateX(26px) rotate(2.5deg)'},{transform:'translateX(26px) rotate(-1.5deg)'},{transform:'translateX(26px)'},{transform:'none'}],{duration:620,easing:'ease-out',fill:'forwards'}).finished.then(()=>ins?.cancel()); }
  S.buzz(); $('#kpath').animate([{fill:'#ff9b8f'},{fill:'url(#kmetal)'}],{duration:900,easing:'ease-out'});
  busy=false; $('#next').removeAttribute('aria-busy'); label('Try again'); em.disabled=lk.disabled=false;
  msg(String(answer&&answer.message||'Activation could not be completed. Try again.'),'bad'); lk.setAttribute('aria-invalid','true'); lk.focus();
}
async function unlocked_(answer){
  const kw=$('#kwrap'), kt=$('#kturn'), kb=$('#kblade'), kk=$$('.kk'), cur=$('#kcur'), tile=$('#ktile'), fin='translate(170px,0) scale(.618)';
  $('#kk').style.opacity=1;
  if(reduce){ kb.style.opacity=0; cur.style.opacity=1; tile.style.opacity=1; kw.style.transform=fin; }
  else{
    // turn the key
    await kt.animate([{transform:'none'},{transform:'rotateX(68deg)'},{transform:'rotateX(-6deg)',offset:.8},{transform:'none'}],{duration:560,easing:'cubic-bezier(.5,0,.3,1)'}).finished;
    S.clack(); S.thump(.55);
    // the blade folds into the bow (the O), the K draws itself in, and the key becomes the OK icon
    kb.animate([{transform:'none',opacity:1},{transform:'scaleX(0)',opacity:.3}],{duration:320,easing:'cubic-bezier(.5,0,.8,.4)',fill:'forwards'});
    kk.forEach((pth,i)=>{const L=pth.getTotalLength(); pth.style.strokeDasharray=L; pth.animate([{strokeDashoffset:L},{strokeDashoffset:0}],{duration:420,delay:220+i*120,easing:EASE,fill:'both'}); later(240+i*120,()=>S.tick(.05,1500+i*320));});
    later(640,()=>S.clack());
    kw.animate([{transform:'translateX(26px)'},{transform:fin}],{duration:820,delay:420,easing:EASE,fill:'forwards'});
    tile.animate([{opacity:0,transform:'scale(.5)'},{opacity:1,transform:'none'}],{duration:760,delay:560,easing:SPRING,fill:'forwards'});
    $('#kglow').animate([{opacity:.9,transform:'scale(1)'},{opacity:1,transform:'scale(1.6)'},{opacity:.55,transform:'scale(1.3)'}],{duration:1200,delay:520,easing:EASE,fill:'forwards'});
    // the amber underline blinks twice, like a text cursor
    later(1150,()=>{cur.style.opacity=1; cur.animate([{opacity:1},{opacity:0,offset:.25},{opacity:1,offset:.5},{opacity:0,offset:.75},{opacity:1}],{duration:900,easing:'steps(1,end)'}); S.tick(.05,2400); later(450,()=>S.tick(.05,2400));});
    await wait(620);
  }
  S.bell(293.66,.17); later(140,()=>S.bell(440,.08));
  unlocked=true; busy=false; $('#next').removeAttribute('aria-busy'); label('Continue');
  // The slot counts license_activate returned, when it returned them.
  const used=answer.used, allowed=answer.allowed;
  msg(Number.isInteger(used)&&Number.isInteger(allowed)&&used>0&&allowed>=used?`Unlocked. This Mac is ${used} of ${allowed} on your license.`:'Unlocked.','ok');
  $('#alt').style.visibility='hidden'; $('#skip').style.visibility='hidden';
}

/* ── 6. Shortcut ── */
let tried=false;
const press=()=>{ $$('#bigkeys .kc').forEach((k,i)=>{later(i*40,()=>{k.classList.add('down'); S.thock(); later(150,()=>k.classList.remove('down'));});});
  if(!tried){tried=true; later(260,()=>{S.bell(587.33,.08); $('#keyline').innerHTML='<span class="ok">That’s the one. It works from any app.</span>';});}};
addEventListener('keydown',e=>{ if(ostep!==4||!scr.classList.contains('onb')) return; if(e.ctrlKey&&e.altKey&&e.code==='Space'){e.preventDefault(); press();} });
$('#bigkeys').onclick=press;

/* ── 7. Hand over to the app window ── */
function finale(){
  if(busy) return; busy=true;
  $('#em').value=''; $('#lk').value='';
  run++; T.forEach(clearTimeout); T=[];
  S.whoosh(.9,2600,260,.12); setTimeout(()=>S.bell(220,.12),700);
  const h=host(); if(h) h.done([...picks]);
}

/* ── Sound toggle ── */
$('#snd').onclick=()=>{const v=$('#snd').getAttribute('aria-pressed')!=='true'; $('#snd').setAttribute('aria-pressed',v); S.set(v); if(v) S.tick(.04,1800);};
$('#kpath').setAttribute('d',blade());
begin();
});
