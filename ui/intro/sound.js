/* The intro's sound: synthesised on this Mac, no audio files. */
const FX=(()=>{
  const env=(c,out,t,a,pk,d)=>{ const g=c.createGain(); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(pk,t+a); g.gain.exponentialRampToValueAtTime(.0001,t+a+d); g.connect(out); return g; };
  const osc=(c,out,type,f,t,d,to)=>{ const o=c.createOscillator(); o.type=type; o.frequency.setValueAtTime(f,t); if(to) o.frequency.exponentialRampToValueAtTime(to,t+d); o.connect(out); o.start(t); o.stop(t+d+.1); };
  const filt=(c,out,type,f,q=.7)=>{ const b=c.createBiquadFilter(); b.type=type; b.frequency.value=f; b.Q.value=q; b.connect(out); return b; };
  const noise=(c,out,t,d)=>{ if(!c._n){ const b=c._n=c.createBuffer(1,c.sampleRate*2,c.sampleRate), x=b.getChannelData(0); for(let i=0;i<x.length;i++) x[i]=Math.random()*2-1; } const s=c.createBufferSource(); s.buffer=c._n; s.loop=true; s.connect(out); s.start(t,Math.random()); s.stop(t+d); };
  const m={
    tap:(c,o,t,v=.12)=>{ noise(c,filt(c,env(c,o,t,.002,v*2.2,.035),'bandpass',900+Math.random()*350,1.2),t,.06); osc(c,env(c,o,t,.002,v*.7,.05),'sine',190,t,.06,140); },
    thock:(c,o,t,v=.4,f=170)=>{ noise(c,filt(c,env(c,o,t,.001,v,.05),'lowpass',1500),t,.08); osc(c,env(c,o,t,.002,v,.12),'sine',f,t,.14,f*.6); },
    note:(c,o,t,f,v=.16,d=1.1)=>{ osc(c,env(c,o,t,.006,v,d),'sine',f,t,d); osc(c,env(c,o,t,.004,v*.28,d*.4),'triangle',f*2,t,d*.5); },
  };
  const slide=(c,o,t,f,to,d,v,type='sine')=>osc(c,env(c,o,t,.005,v,d),type,f,t,d,to);
  /* A bar comes down, and a wooden plink. n is a step of the scale, in semitones. */
  const v={
    plop:(c,o,t)=>{ slide(c,o,t,210,95,.16,.4); slide(c,o,t,640,300,.05,.12,'triangle'); },
    plink:(c,o,t,n=0)=>{ const f=392*2**(n/12); slide(c,o,t,f,f*.995,.5,.24); slide(c,o,t,f*3.98,f*3.9,.09,.08); } };
  return {m,v};
})();
const S=(()=>{
  let changed=()=>{}; // told when sound starts or stops being possible
  let c=null, out=null, on=true;
  const AC=navigator.webdriver?null:window.AudioContext||window.webkitAudioContext; // tests stay silent
  const chain=x=>{ const g=x.createGain(), k=x.createDynamicsCompressor(); g.gain.value=2.4; k.threshold.value=-14; k.ratio.value=3; k.knee.value=10; g.connect(k); k.connect(x.destination); return g; };
  const ok=()=>on&&c&&c.state==='running', now=()=>c.currentTime+.01;
  return {
    /* ready: an audio context the page around this one was already allowed to start */
    init(ready){ if(!AC) return; if(!c){ c=ready||new AC(); out=chain(c); c.addEventListener('statechange',()=>changed()); } if(c.state!=='running') c.resume().catch(()=>{}); },
    /* A browser keeps a page silent until it is clicked. The Mac app never does. */
    blocked:()=>!!AC&&on&&(!c||c.state!=='running'), watch(f){ changed=f; },
    voice(w,n,after){ ok()&&FX.v[w](c,out,now()+after,n); },
    set(v){ on=v; },
    tap(){ ok()&&FX.m.tap(c,out,now(),.2); }, thock(){ ok()&&FX.m.thock(c,out,now(),.3); }, done(){ ok()&&[293.66,369.99,440].forEach((f,i)=>FX.m.note(c,out,now()+i*.07,f,.15,1.2)); } };
})();
