/* ── Color Reader: the holdhue flow inside OfficeKit. It opens full screen on the MacBook's own display: the glow
   at the top lights what you hold, the screen goes white, black, white, and the color pours down from the camera.
   Timings, words and sounds follow holdhue.swift. Here a click or Space stands in for holding something up. ── */
if(BYID.color_reader) BYID.color_reader.ic='drop';
SPEC({
  id:'color_reader',
  src:'github.com/Rishikhesh/holdhue holdhue.swift: light sensor via IOKit HID, glow and pour drawn in Metal (EDR), scan white/black/white 0.55/0.45/0.45 s, pour 1.25 s, sounds synthesized',
  lede:'Hold something against the top of the screen and read its color. The camera stays off: the screen lights it and the light sensor beside the camera reads what bounces back.',
  custom:'color-reader', layout:'form', input:{kind:'live'}, fields:[], live:false, result:{kind:'stats',items:[]}
});

const CR={picks:[{hex:'#D42E3F',n:1,when:'Dec 18, 21:04'},{hex:'#3E6B48',n:2,when:'Dec 18, 21:06'}],fmt:0,sound:true,next:0};
const CR_SAMPLES=['#E3B23C','#2F5D9E','#C9A27A','#7A4E9C','#3E6B48','#D42E3F'];
const CR_FMT=[h=>h,h=>hexRgb(h),h=>hexToOklch(h)];
const CR_HOLD=.45, CR_STEPS=[.55,.45,.45], CR_RAMP=.12, CR_POUR=1.25;
const crEase=x=>{ const c=Math.max(0,Math.min(1,x)); return c*c*(3-2*c); };
function crRgb(h){ const n=parseInt(h.slice(1),16); return [(n>>16)&255,(n>>8)&255,n&255]; }
/* the chip's text: its own hue, very dark or nearly white, whichever reads better on it */
function crInk(h){
  const [r,g,b]=crRgb(h).map(x=>x/255), mx=Math.max(r,g,b), mn=Math.min(r,g,b); let hue=0;
  if(mx!==mn){ const d=mx-mn; hue=mx===r?((g-b)/d)%6:mx===g?(b-r)/d+2:(r-g)/d+4; hue=Math.round(hue*60+360)%360; }
  return lum(h)>.55?`hsl(${hue} 40% 12%)`:`hsl(${hue} 30% 96%)`;
}

/* sounds: short tones made here, like holdhue (mallet notes, a rising chord, a drop) */
const CRS={ac:null,
  a(){ return this.ac||(this.ac=new (window.AudioContext||window.webkitAudioContext)()); },
  tone(t0,f,d,g,type='sine',f2){ const a=this.a(), o=a.createOscillator(), v=a.createGain(); o.type=type; o.frequency.setValueAtTime(f,t0); if(f2) o.frequency.exponentialRampToValueAtTime(f2,t0+d);
    v.gain.setValueAtTime(0,t0); v.gain.linearRampToValueAtTime(g,t0+.006); v.gain.exponentialRampToValueAtTime(.0001,t0+d); o.connect(v).connect(a.destination); o.start(t0); o.stop(t0+d+.02); },
  mallet(t0,f,d,g){ [[1,1],[3.93,.3],[9.2,.1]].forEach(([m,k],i)=>this.tone(t0,f*m,d*7/(1+i*1.5),g*k)); },
  play(n){ if(!CR.sound) return; try{ const t=this.a().currentTime+.01;
    if(n==='tick') this.mallet(t,2637,.02,.07);
    else if(n==='lock'){ this.mallet(t,1318.5,.12,.14); this.mallet(t+.06,1975.5,.14,.11); }
    else if(n==='blink') this.tone(t,170,.3,.22,'sine',60);
    else if(n==='rise'){ [523.25,659.25,783.99].forEach(f=>this.tone(t,f,1.9,.035,'sine',f*2)); }
    else if(n==='done'){ [1046.5,1318.5,1568,2093].forEach((f,i)=>this.mallet(t+i*.07,f,.1,.12)); [523.25,659.25,783.99].forEach(f=>this.tone(t+.2,f,1.2,.03)); }
    else if(n==='pop') this.tone(t,520,.12,.16,'sine',1400);
    else if(n==='fail'){ this.mallet(t,880,.15,.12); this.mallet(t+.12,698.5,.2,.12); }
  }catch(e){} }
};

function crOpen(view){
  const mac=$('#mac'); let el=$('#cr');
  if(!el){ el=document.createElement('div'); el.id='cr'; el.className='cr'; mac.appendChild(el); }
  el.innerHTML=`<canvas></canvas><div class="cr-notch"><i></i></div>
    <div class="cr-arrow">↑</div><div class="cr-prompt"></div><div class="cr-sub"></div>
    <div class="cr-prog"><i></i></div><div class="cr-pill"></div>
    <div class="cr-name"></div><div class="cr-meta"></div>
    <div class="cr-brand"><svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#icon"/></svg><span>OfficeKit <b>Color Reader</b></span></div>
    <div class="cr-keys">${[['esc','Close'],['D','Your colors'],['C','Copy as hex, rgb or oklch'],['L','Room light'],['?','How it works'],['M',CR.sound?'Sound on':'Sound off']].map(k=>`<button data-crk="${k[0]}"><b>${k[0]}</b>${k[1]}</button>`).join('')}</div>
    <div class="cr-sensor"></div>
    <section class="cr-deck" hidden></section><section class="cr-how" hidden></section><section class="cr-room" hidden></section>`;
  const cv=$('canvas',el), ctx=cv.getContext('2d'), q=s=>$(s,el), rm=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const S={state:'watching',t0:0,chip:CR.picks.length&&view!=='fresh'?null:null,bg:'#ececea',prox:0,proxT:0,step:-1,newC:null,msgUntil:0,sel:0,start:performance.now()};
  const fade=(n,on,d=.45)=>{ n.style.transition=`opacity ${d}s ease`; n.style.opacity=on?1:0; };
  const inkNow=gray=>S.chip?crInk(S.chip):gray?'hsl(0 0% 36%)':'hsl(0 0% 7%)';
  const say=(s,{gray=false,sub=''}={})=>{ const p=q('.cr-prompt'); p.textContent=s; p.style.color=inkNow(gray); fade(p,1); const b=q('.cr-sub'); b.textContent=sub; b.style.color=S.chip?crInk(S.chip):'hsl(0 0% 27%)'; fade(b,!!sub); };
  const sayIdle=()=>{ if(!S.chip){ say('Hold something against the top of the screen',{sub:'Press it flat on the glass, right where it glows.\nThe screen blinks once, then shows its color.'}); fade(q('.cr-arrow'),1); } else { say('Hold up the next thing',{gray:true}); fade(q('.cr-arrow'),0); } };
  const paintChrome=()=>{ const k=S.chip?crInk(S.chip):'hsl(0 0% 14%)'; el.style.setProperty('--crink',k); q('.cr-arrow').style.color=S.chip?k:'hsl(0 0% 7% / .5)'; };
  const chrome=(on,d=.45)=>['.cr-brand','.cr-keys','.cr-sensor'].forEach(s=>fade(q(s),on,d));
  const pill=(text,sound='pop')=>{ const p=q('.cr-pill'); p.textContent=text; const k=S.chip?crInk(S.chip):'hsl(0 0% 12%)'; p.style.color=k; p.style.borderColor=`color-mix(in oklab,${k} 22%,transparent)`; p.style.background=`color-mix(in oklab,${k} 10%,transparent)`; fade(p,1,.25); CRS.play(sound); clearTimeout(S.pt); S.pt=setTimeout(()=>fade(p,0,.6),2000); };
  const setValue=()=>{ if(!S.chip) return; const v=CR_FMT[CR.fmt](S.chip), n=q('.cr-name'); n.textContent=v; n.style.fontSize=CR.fmt?'38px':'54px'; };
  const showChip=h=>{ const p={hex:h,n:(CR.picks.at(-1)?.n||0)+1,when:new Date().toLocaleString('en-US',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}; CR.picks.push(p);
    q('.cr-name').style.color=crInk(h); q('.cr-meta').style.color=crInk(h); q('.cr-meta').textContent=String(p.n).padStart(4,'0')+' · '+p.when; setValue(); paintChrome();
    fade(q('.cr-name'),1,.5); fade(q('.cr-meta'),1,.5); chrome(true,.5); pill('✓  Copied '+CR_FMT[CR.fmt](h)); };
  const progress=(f,c)=>{ const i=q('.cr-prog i'); i.style.width=Math.max(0,Math.min(1,f))*100+'%'; if(c) i.style.background=c; };
  const measure=()=>{ if(S.state!=='watching'||overlay()) return;
    S.state='hold'; S.t0=performance.now(); S.newC=CR_SAMPLES[CR.next++%CR_SAMPLES.length];
    fade(q('.cr-name'),0,.3); fade(q('.cr-meta'),0,.3); fade(q('.cr-sub'),0); fade(q('.cr-arrow'),0);
    const pr=q('.cr-prog'); pr.style.setProperty('--trk',S.chip?crInk(S.chip):'hsl(0 0% 45%)'); progress(0,S.chip?crInk(S.chip):'hsl(0 0% 45%)'); fade(pr,1,.2);
    say('Hold still',{gray:true}); CRS.play('lock'); CRS.play('rise'); };
  const startScan=()=>{ S.state='scan'; S.t0=performance.now(); S.step=-1;
    [q('.cr-sub'),q('.cr-arrow'),q('.cr-pill'),q('.cr-name'),q('.cr-meta'),q('.cr-brand'),q('.cr-keys'),q('.cr-sensor')].forEach(n=>{ n.style.transition='none'; n.style.opacity=0; });
    scanWord('Lighting it',false); q('.cr-prog').style.setProperty('--trk','hsl(0 0% 50%)'); progress(HOLDF(),'hsl(0 0% 50%)'); };
  const HOLDF=()=>CR_HOLD/(CR_HOLD+CR_STEPS.reduce((a,b)=>a+b,0));
  const scanWord=(s,black)=>{ const p=q('.cr-prompt'); p.style.transition='none'; p.textContent=s; p.style.color=black?'hsl(0 0% 42%)':'hsl(0 0% 30%)'; p.style.opacity=1; };
  const finish=()=>{ progress(1); fade(q('.cr-prog'),0,.9); scanWord('Got it',false); CRS.play('done');
    setTimeout(()=>{ if(S.state==='pour') fade(q('.cr-prompt'),0,.7); },450);
    S.state='pour'; S.t0=performance.now(); S.chip=null; S.bg='#ececea'; paintChrome(); };
  const overlay=()=>['.cr-deck','.cr-how','.cr-room'].some(s=>!q(s).hidden);
  const toggle=(sel,render)=>{ if(S.state!=='watching') return; const n=q(sel), open=n.hidden; ['.cr-deck','.cr-how','.cr-room'].forEach(s=>q(s).hidden=true); if(open){ render(n); n.hidden=false; } CRS.play('tick'); el.classList.toggle('over',overlay()); el.classList.toggle('dark',!q('.cr-room').hidden); };
  const deck=n=>{ const shown=CR.picks.slice(-5); S.sel=Math.min(S.sel,Math.max(0,shown.length-1));
    n.innerHTML=shown.length?`<div class="cr-cards">${shown.map((p,i)=>`<div class="cr-card${i===S.sel?' sel':''}" data-crc="${i}"><i style="background:${p.hex}"></i><b>${esc(CR_FMT[CR.fmt](p.hex))}</b><span>${String(p.n).padStart(4,'0')}</span></div>`).join('')}</div><p class="cr-today">Today: ${CR.picks.length} color${CR.picks.length===1?'':'s'}</p><p class="cr-help">Click or ← → to choose · return copies · delete removes · esc goes back</p>`
      :`<p class="cr-today" style="margin:auto">No colors yet. Press esc and hold something against the top of the screen.</p>`; };
  const how=n=>{ const c=CR.picks.at(-1)?.hex||'#D42E3F';
    n.innerHTML=`<div class="cr-hline"></div><p class="cr-hlbl">Light sensor, beside the camera</p><p class="cr-live" id="crlive"></p>
      <h2>How it sees color</h2><div class="cr-tiles">${[['white','The screen shines white light on it.'],['color','It bounces back its own color.'],['read','The sensor beside the camera reads that light.']].map((x,i)=>`<div><div class="cr-tile ${x[0]}" style="${i===1?`background:${c};--c:${c}`:''}">${i===2?'<span>X &nbsp; 57.2<br>Y &nbsp; 33.0<br>Z &nbsp; 13.2</span>':''}</div><small>0${i+1}</small><p>${x[1]}</p></div>${i<2?'<em>→</em>':''}`).join('')}</div>
      <p class="cr-fine">The screen blinks black once to measure the room’s own light, which is then subtracted. It’s the sensor macOS uses for True Tone. The camera stays off.</p><button class="cr-back" data-crk="esc"><b>esc</b>Back to measuring</button>`; };
  const tempName=k=>k<3000?'Warm, like a bulb':k<4000?'Warm white':k<5000?'Neutral white':k<6000?'Daylight':'Cool, like shade';
  const roomName=l=>l<50?'Dim room':l<300?'Indoor light':l<1000?'Bright room':l<10000?'Daylight indoors':'Outdoors';
  const tint=k=>k<3300?'#FFC48A':k<4500?'#FFDDB8':k<5600?'#FFEEDD':'#EEF2FF';
  const room=n=>{ n.innerHTML=`<div class="cr-orb"></div><div class="cr-k"></div><div class="cr-kn"></div><div class="cr-bar"><i></i></div><div class="cr-scale"><span>warm  2000 K</span><span>8000 K  cool</span></div><div class="cr-lux"></div><p class="cr-fine">The screen goes dark so its own light doesn’t count. Read by the sensor beside the camera; the camera stays off.</p><button class="cr-back" data-crk="esc"><b>esc</b>Back to measuring</button>`; roomTick(); };
  const roomTick=()=>{ const n=q('.cr-room'); if(n.hidden) return; const k=Math.round((4050+Math.random()*120)/50)*50, l=Math.round(300+Math.random()*30);
    $('.cr-orb',n).style.setProperty('--t',tint(k)); $('.cr-k',n).textContent=k+' K'; $('.cr-kn',n).textContent=tempName(k); $('.cr-lux',n).textContent=`${l} lux  ·  ${roomName(l)}`; $('.cr-bar i',n).style.left=((k-2000)/6000*100)+'%'; };
  const close=()=>{ cancelAnimationFrame(S.raf); clearInterval(S.tk); document.removeEventListener('keydown',onKey,true); el.classList.add('out'); setTimeout(()=>{ el.remove(); if(st.tool&&st.tool.id==='color_reader') openTool('color_reader',true); },rm?0:320); };
  const key=k=>{
    if(k==='esc'){ if(overlay()){ ['.cr-deck','.cr-how','.cr-room'].forEach(s=>q(s).hidden=true); el.classList.remove('over','dark'); CRS.play('tick'); } else close(); return; }
    if(k==='D') return toggle('.cr-deck',deck);
    if(k==='?') return toggle('.cr-how',how);
    if(k==='L') return toggle('.cr-room',room);
    if(k==='M'){ CR.sound=!CR.sound; const b=$('[data-crk="M"]',el); b.lastChild.textContent=CR.sound?'Sound on':'Sound off'; CRS.play('tick'); return; }
    if(k==='C'){ if(S.state!=='watching') return; CR.fmt=(CR.fmt+1)%3; const d=!q('.cr-deck').hidden, p=d?CR.picks.slice(-5)[S.sel]:null, h=d?p&&p.hex:S.chip; if(d) deck(q('.cr-deck')); else setValue(); if(h) pill('✓  Copied '+CR_FMT[CR.fmt](h)); return; }
  };
  const onKey=e=>{ if(e.metaKey||e.ctrlKey) return; const k=e.key==='Escape'?'esc':e.key==='?'||e.key==='/'?'?':e.key.toUpperCase();
    const d=!q('.cr-deck').hidden, shown=CR.picks.slice(-5);
    if(d&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){ S.sel=Math.max(0,Math.min(shown.length-1,S.sel+(e.key==='ArrowLeft'?-1:1))); deck(q('.cr-deck')); }
    else if(d&&e.key==='Enter'&&shown[S.sel]) pill('✓  Copied '+CR_FMT[CR.fmt](shown[S.sel].hex));
    else if(d&&(e.key==='Backspace'||e.key==='Delete')&&shown[S.sel]){ CR.picks.splice(CR.picks.length-shown.length+S.sel,1); deck(q('.cr-deck')); CRS.play('tick'); }
    else if(e.code==='Space') measure();
    else if(['esc','D','?','L','M','C'].includes(k)) key(k);
    else return;
    e.preventDefault(); e.stopPropagation(); };
  document.addEventListener('keydown',onKey,true);
  el.onclick=e=>{ const b=e.target.closest('[data-crk]'), c=e.target.closest('[data-crc]'); if(b){ key(b.dataset.crk); return; }
    if(c){ S.sel=+c.dataset.crc; deck(q('.cr-deck')); if(e.detail===2) pill('✓  Copied '+CR_FMT[CR.fmt](CR.picks.slice(-5)[S.sel].hex)); return; }
    if(!overlay()) measure(); };
  /* a pointer near the top stands in for something coming close: the glow reaches further down */
  el.onpointermove=e=>{ const r=el.getBoundingClientRect(); S.proxT=Math.max(0,Math.min(1,1-(e.clientY-r.top)/(r.height*.34))); };
  el.onpointerleave=()=>{ S.proxT=0; };
  /* the frame: page, the glow from the camera, the pour */
  const frame=now=>{
    const W=el.clientWidth, H=el.clientHeight, dpr=devicePixelRatio||1, s=H/982;
    if(cv.width!==Math.round(W*dpr)){ cv.width=Math.round(W*dpr); cv.height=Math.round(H*dpr); }
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const t=(now-S.start)/1000, e=(now-S.t0)/1000, pulse=Math.sin(t*Math.PI*2/4.2);
    let haloI=S.chip?.5:1.4, haloR=(S.chip?70+7*pulse:92+10*pulse)*s, swellI=0, swellR=haloR, pourR=0, rimI=0, scanB=-1;
    if(S.state==='watching'&&!overlay()){ S.prox+=(S.proxT-S.prox)*.12; }
    if(S.state==='hold'){ S.prox+=(1-S.prox)*.12; haloI+=1.2*Math.min(1,e/CR_HOLD); haloR+=40*s*Math.min(1,e/CR_HOLD); progress(e/(CR_HOLD+1.45)); if(e>CR_HOLD) startScan(); }
    swellI=S.prox*3.6; swellR=haloR+S.prox*230*s;
    if(S.state==='scan'){
      let acc=0, step=0; while(step<3&&e>=acc+CR_STEPS[step]){ acc+=CR_STEPS[step]; step++; }
      if(step>=3) finish();
      else { const x=e-acc;
        if(step!==S.step){ S.step=step; if(step===1){ CRS.play('blink'); scanWord('Reading the room',true); } else if(step===2){ CRS.play('tick'); scanWord('Reading its color',false); } }
        scanB=step===0?.95+.05*crEase(x/.3):step===1?1-crEase(x/CR_RAMP):crEase(x/CR_RAMP);
        progress((CR_HOLD+e)/(CR_HOLD+1.45), step>=1||x>.35?S.newC:null); }
    }
    if(S.state==='pour'){ const qq=crEase(e/CR_POUR); pourR=Math.hypot(W/2,H)*1.12*(qq*.97+.03); rimI=2.6*Math.pow(1-qq,1.5); haloI=(1-qq)*3; haloR=160*s;
      if(e>CR_POUR){ S.chip=S.newC; S.bg=S.newC; S.state='watching'; S.prox=0; showChip(S.newC); fade(q('.cr-prompt'),0); fade(q('.cr-sub'),0); S.msgUntil=now+2600; } }
    if(S.msgUntil&&now>S.msgUntil&&S.state==='watching'){ S.msgUntil=0; sayIdle(); }
    // paint
    if(scanB>=0){ const g=Math.round(scanB*255); ctx.fillStyle=`rgb(${g},${g},${g})`; ctx.fillRect(0,0,W,H); }
    else {
      ctx.fillStyle=S.bg; ctx.fillRect(0,0,W,H);
      if(pourR>0){ ctx.beginPath(); for(let i=0;i<=120;i++){ const th=Math.PI*i/120, rr=pourR*(1+.025*Math.sin(5*th+1.7*t)+.015*Math.sin(9*th-2.3*t)); const x=W/2+Math.cos(th)*rr, y=Math.sin(th)*rr; i?ctx.lineTo(x,y):ctx.moveTo(x,y); } ctx.closePath(); ctx.fillStyle=S.newC; ctx.fill();
        if(rimI>0){ ctx.save(); ctx.strokeStyle=`rgba(255,251,242,${Math.min(1,rimI*.35)})`; ctx.lineWidth=16*s; ctx.shadowColor='rgba(255,251,242,.9)'; ctx.shadowBlur=24*s; ctx.stroke(); ctx.restore(); } }
      const glow=(I,R)=>{ if(I<=0) return; ctx.save(); ctx.translate(W/2,0); ctx.scale(2.6,1); const gr=ctx.createRadialGradient(0,0,0,0,0,R*2.2); const a=Math.min(1,I*.7);
        gr.addColorStop(0,`rgba(255,254,250,${a})`); gr.addColorStop(.3,`rgba(255,252,243,${a*.7})`); gr.addColorStop(.65,`rgba(255,249,236,${a*.22})`); gr.addColorStop(1,'rgba(255,251,242,0)');
        ctx.fillStyle=gr; ctx.fillRect(-R*2.2,0,R*4.4,R*2.2); ctx.restore(); };
      glow(haloI,haloR); glow(swellI*.6,swellR);
    }
    S.raf=requestAnimationFrame(frame);
  };
  S.tk=setInterval(()=>{ const x=(12+Math.random()*1.5).toFixed(1), y=(12.8+Math.random()*1.5).toFixed(1), z=(9.6+Math.random()).toFixed(1);
    q('.cr-sensor').textContent=`sensor  X ${x}  Y ${y}  Z ${z}   camera off`; const lv=$('#crlive',el); if(lv) lv.textContent=`X ${x}   Y ${y}   Z ${z}   ·   4100 K`; roomTick(); },700);
  paintChrome(); sayIdle(); chrome(true,.8); S.raf=requestAnimationFrame(frame);
  requestAnimationFrame(()=>el.classList.add('in'));
  if(view==='room') setTimeout(()=>toggle('.cr-room',room),60);
}

/* the tool page: what it does, your colors, and Start (full screen) */
BESPOKE['color-reader']=(spec,v,t)=>{
  const draw=()=>{
    v.innerHTML=`<div class="tool" style="max-width:940px"><p class="lede">${esc(spec.lede)}</p>
      <div class="split r"><button class="cr-preview" data-crgo="start" aria-label="Start Color Reader"><span class="n"></span><span class="g"></span><b>Hold something against the top of the screen</b><small>Press it flat on the glass, right where it glows.</small><em>Opens full screen · Space</em></button>
      <div><div class="card"><h2>Before you start</h2><div class="rlist">${[['Brightness halfway up','The screen is the lamp; dimmer than half is too dark'],['Something matte','Fabric, paper, leaves and skin read best'],['Press it flat','On the glass, just under the camera, where it glows']].map(x=>`<div class="li"><b>${x[0]}</b><span>${x[1]}</span></div>`).join('')}</div></div>
        <div class="card"><h2>Your colors</h2>${CR.picks.length?`<div class="hh-mine">${CR.picks.slice(-8).reverse().map(p=>`<button data-crcopy="${p.hex}" title="Copy ${p.hex}"><i style="background:${p.hex}"></i><span class="mono">${p.hex}</span></button>`).join('')}</div>`:'<p class="muted">Colors you read show here.</p>'}
          <p style="margin-top:10px"><a class="link" data-crgo="room">Read the room’s light instead</a></p></div>
        <p class="faint hh-need">${ico('info')}<span>Needs a MacBook with True Tone (Pro 2018 or later, Air 2019 or later) and its lid open. On an external display it asks you to open the lid.</span></p></div></div></div>`;
    hydrate(v);
    ownBar('Camera off · nothing leaves this Mac',[{l:'Start',p:1,kc:['Space'],fn:()=>crOpen()}]);
  };
  v.onclick=e=>{ const g=e.target.closest('[data-crgo]'), c=e.target.closest('[data-crcopy]');
    if(g) crOpen(g.dataset.crgo==='room'?'room':undefined); else if(c) toast('Copied '+c.dataset.crcopy); };
  if(!BESPOKE._crKey){ BESPOKE._crKey=1; document.addEventListener('keydown',e=>{ const a=document.activeElement;
    if(e.code==='Space'&&st.view==='tool'&&st.tool&&st.tool.id==='color_reader'&&!$('#cr')&&!(a&&/INPUT|TEXTAREA|SELECT|BUTTON/.test(a.tagName))){ e.preventDefault(); crOpen(); } }); }
  draw();
};
