/* The intro's sound: synthesised on this Mac, no audio files. Low and soft. */
const FX=(()=>{
  const env=(c,out,t,a,pk,d)=>{ const g=c.createGain(); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(pk,t+a); g.gain.exponentialRampToValueAtTime(.0001,t+a+d); g.connect(out); return g; };
  const osc=(c,out,type,f,t,d,to)=>{ const o=c.createOscillator(); o.type=type; o.frequency.setValueAtTime(f,t); if(to) o.frequency.exponentialRampToValueAtTime(to,t+d); o.connect(out); o.start(t); o.stop(t+d+.1); };
  const filt=(c,out,type,f,q=.7)=>{ const b=c.createBiquadFilter(); b.type=type; b.frequency.value=f; b.Q.value=q; b.connect(out); return b; };
  const noise=(c,out,t,d)=>{ if(!c._n){ const b=c._n=c.createBuffer(1,c.sampleRate*2,c.sampleRate), x=b.getChannelData(0); for(let i=0;i<x.length;i++) x[i]=Math.random()*2-1; } const s=c.createBufferSource(); s.buffer=c._n; s.loop=true; s.connect(out); s.start(t,Math.random()); s.stop(t+d); };
  const m={
    tap:(c,o,t,v=.12)=>{ noise(c,filt(c,env(c,o,t,.002,v*2.2,.035),'bandpass',900+Math.random()*350,1.2),t,.06); osc(c,env(c,o,t,.002,v*.7,.05),'sine',190,t,.06,140); },
    thock:(c,o,t,v=.4,f=170)=>{ noise(c,filt(c,env(c,o,t,.001,v,.05),'lowpass',1500),t,.08); osc(c,env(c,o,t,.002,v,.12),'sine',f,t,.14,f*.6); },
    note:(c,o,t,f,v=.16,d=1.1)=>{ osc(c,env(c,o,t,.006,v,d),'sine',f,t,d); osc(c,env(c,o,t,.004,v*.28,d*.4),'triangle',f*2,t,d*.5); },
    air:(c,o,t,d,v=.3,up=true)=>{ const g=c.createGain(); g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(v,t+d*.52); g.gain.exponentialRampToValueAtTime(.0001,t+d); g.connect(o); const b=filt(c,g,'bandpass',300,.8); b.frequency.setValueAtTime(up?220:1300,t); b.frequency.exponentialRampToValueAtTime(up?1300:750,t+d*.52); b.frequency.exponentialRampToValueAtTime(200,t+d); noise(c,b,t,d); },
    sub:(c,o,t,v=.5)=>osc(c,env(c,o,t,.006,v,.4),'sine',92,t,.42,48),
    pad:(c,o,t,d,fs,v=.05)=>fs.forEach((f,i)=>[-5,5].forEach(dt=>{ const g=c.createGain(); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(v,t+d*.35); g.gain.setValueAtTime(v,t+d*.6); g.gain.linearRampToValueAtTime(0,t+d); g.connect(filt(c,o,'lowpass',780)); const x=c.createOscillator(); x.type='sawtooth'; x.frequency.value=f; x.detune.value=dt+i; x.connect(g); x.start(t); x.stop(t+d+.05); }))
  };
  /* at: when each camera move starts, in seconds. */
  const score=(c,o,t0,at,words)=>{ const D=[146.83,220,293.66], end=at[10];
    m.pad(c,o,t0,at[7]+.5,[73.42,110,146.83],.045);                                   // one low bed holds the film together
    m.note(c,o,t0+.05,293.66,.14,.5); m.note(c,o,t0+.17,440,.14,.7);                  // recording on
    for(let i=0;i<words;i++) m.tap(c,o,t0+.18+i*.092,.075+(i%3===0?.035:0));
    [1,3,5].forEach(k=>{ m.air(c,o,t0+at[k]-.04,.86,.3); m.sub(c,o,t0+at[k]+.6,.34); });
    [0,1,2].forEach(i=>m.thock(c,o,t0+at[2]+.1+i*.33,.34,200-i*28));                   // each detail covered
    m.tap(c,o,t0+at[4]+.42,.2); m.air(c,o,t0+at[4]+.46,.56,.1); m.thock(c,o,t0+at[4]+1.03,.36,185); // press, drag, release
    [146.83,164.81,185,220,246.94,293.66,329.63].forEach((f,i)=>m.note(c,o,t0+at[6]-.2+i*.085,f,.12,.5)); m.note(c,o,t0+at[6]+.72,440,.16,1);
    m.air(c,o,t0+at[7],1.3,.36,false); m.pad(c,o,t0+at[7]+.1,2.9,[146.83,220,293.66,369.99],.05); m.air(c,o,t0+at[9],.95,.34);
    m.sub(c,o,t0+end-.12,.55); D.concat(369.99).forEach((f,i)=>m.note(c,o,t0+end-.1+i*.035,f,.13,2.2)); };
  return {m,score};
})();
/* The film's score is rendered once, ahead of the film, and played from wherever the picture is. So a page that may not
   make sound before the first click still joins in step instead of playing everything it missed at once. */
const S=(()=>{
  let c=null, out=null, buf=null, src=null, vol=null, on=true, began=null;
  const AC=navigator.webdriver?null:window.AudioContext||window.webkitAudioContext; // tests stay silent
  const chain=x=>{ const g=x.createGain(), k=x.createDynamicsCompressor(); g.gain.value=1.5; k.threshold.value=-14; k.ratio.value=3; k.knee.value=10; g.connect(k); k.connect(x.destination); return g; };
  const ok=()=>on&&c&&c.state==='running', now=()=>c.currentTime+.01;
  const join=()=>{ if(!ok()||!buf||src||began===null) return; const at=(performance.now()-began)/1000; if(at>=buf.duration) return;
    vol=c.createGain(); vol.connect(c.destination); src=c.createBufferSource(); src.buffer=buf; src.connect(vol); src.start(0,at); };
  const hush=()=>{ if(!src) return; vol.gain.setTargetAtTime(0,c.currentTime,.06); src.stop(c.currentTime+.4); src=null; };
  return {
    init(){ if(!AC) return; if(!c){ c=new AC(); out=chain(c); c.onstatechange=join; } if(c.state!=='running') c.resume().then(join,()=>{}); },
    async prepare(at,words){ const O=window.OfflineAudioContext||window.webkitOfflineAudioContext; if(!O) return; const x=new O(2,Math.ceil(44100*(at[10]+2.6)),44100); FX.score(x,chain(x),.02,at,words); buf=await x.startRendering(); join(); },
    film(){ began=performance.now(); join(); },
    stop(){ began=null; hush(); },
    set(v){ on=v; v?join():hush(); },
    tap(){ ok()&&FX.m.tap(c,out,now(),.2); }, thock(){ ok()&&FX.m.thock(c,out,now(),.3); }, done(){ ok()&&[293.66,369.99,440].forEach((f,i)=>FX.m.note(c,out,now()+i*.07,f,.15,1.2)); } };
})();
