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
  /* The sheet of paper's own voice: wooden plinks, a squeak and a boing. n is a step of the scale, in semitones. */
  const v={
    plop:(c,o,t)=>{ slide(c,o,t,210,95,.16,.4); slide(c,o,t,640,300,.05,.12,'triangle'); }, pop:(c,o,t)=>slide(c,o,t,300,1100,.09,.32),
    plink:(c,o,t,n=0)=>{ const f=392*2**(n/12); slide(c,o,t,f,f*.995,.5,.24); slide(c,o,t,f*3.98,f*3.9,.09,.08); }, blow:(c,o,t,n=0)=>slide(c,o,t,240*2**(n/12),430*2**(n/12),.2,.22,'triangle'),
    boing:(c,o,t)=>{ slide(c,o,t,190,520,.13,.22,'triangle'); slide(c,o,t+.12,520,250,.22,.16,'triangle'); }, squeak:(c,o,t)=>{ slide(c,o,t,420,1250,.34,.07,'triangle'); slide(c,o,t+.2,700,1500,.2,.05); },
    slap:(c,o,t)=>{ slide(c,o,t,150,60,.2,.5); slide(c,o,t,1900,400,.04,.1,'square'); } };
  /* What is heard and when, in the scenes' seconds (filmTime in ui/intro/film.js). */
  const run=(t,by,notes,w='plink')=>notes.map((n,i)=>[t+i*by,w,n]);
  const SCORE=[[1.12,'plop'],[1.38,'plink',7],[1.62,'plink',3],[2.2,'plop'],[2.34,'blow',0],[2.62,'blow',4],[2.9,'blow',7],[3.24,'slap'],[3.3,'squeak'],[3.86,'pop'],[4.3,'plop'],[4.8,'plop'],...run(5.42,.13,[0,4,7,12]),[6.36,'slap'],
    [7.15,'plop'],...run(8.2,.2,[0,0,0],'slap'),[8.72,'plink',12],[9.55,'plop'],...run(10.05,.115,[5,9,12,9,14,12,9,7,9,5]),[11.8,'plop'],...run(12.4,.23,[12,11,9,7,5,4,2]),...run(13.9,.06,[0,4,7,12]),[14.16,'boing'],[14.66,'blow',-5],...run(15.05,.06,[0,4,7,12])];
  const score=(c,o,t0)=>SCORE.forEach(([t,w,n])=>v[w](c,o,t0+filmTime(t),n));
  return {m,v,score};
})();
/* The film's score is rendered once, ahead of the film, and played from wherever the picture is. So a page that may not
   make sound before the first click still joins in step instead of playing everything it missed at once. */
const S=(()=>{
  let changed=()=>{}; // told when sound starts or stops being possible
  let c=null, out=null, buf=null, src=null, vol=null, on=true, began=null;
  const AC=navigator.webdriver?null:window.AudioContext||window.webkitAudioContext; // tests stay silent
  const chain=x=>{ const g=x.createGain(), k=x.createDynamicsCompressor(); g.gain.value=2.4; k.threshold.value=-14; k.ratio.value=3; k.knee.value=10; g.connect(k); k.connect(x.destination); return g; };
  const ok=()=>on&&c&&c.state==='running', now=()=>c.currentTime+.01;
  const join=()=>{ if(!ok()||!buf||src||began===null) return; const at=(performance.now()-began)/1000; if(at>=buf.duration) return;
    vol=c.createGain(); vol.connect(c.destination); src=c.createBufferSource(); src.buffer=buf; src.connect(vol); src.start(0,at); };
  const hush=()=>{ if(!src) return; vol.gain.setTargetAtTime(0,c.currentTime,.06); src.stop(c.currentTime+.4); src=null; };
  return {
    /* ready: an audio context the page around this one was already allowed to start */
    init(ready){ if(!AC) return; if(!c){ c=ready||new AC(); out=chain(c); c.addEventListener('statechange',()=>{ join(); changed(); }); } if(c.state!=='running') c.resume().then(join,()=>{}); },
    async prepare(seconds){ const O=window.OfflineAudioContext||window.webkitOfflineAudioContext; if(!O) return; const x=new O(2,Math.ceil(44100*(seconds+1.5)),44100); FX.score(x,chain(x),0); buf=await x.startRendering(); join(); },
    /* A browser keeps a page silent until it is clicked. The Mac app never does. */
    blocked:()=>!!AC&&on&&(!c||c.state!=='running'), watch(f){ changed=f; },
    voice(w,n,after){ ok()&&FX.v[w](c,out,now()+after,n); },
    film(){ began=performance.now(); join(); },
    stop(){ began=null; hush(); },
    set(v){ on=v; v?join():hush(); },
    boing(){ ok()&&FX.v.boing(c,out,now()); },
    tap(){ ok()&&FX.m.tap(c,out,now(),.2); }, thock(){ ok()&&FX.m.thock(c,out,now(),.3); }, done(){ ok()&&[293.66,369.99,440].forEach((f,i)=>FX.m.note(c,out,now()+i*.07,f,.15,1.2)); } };
})();
