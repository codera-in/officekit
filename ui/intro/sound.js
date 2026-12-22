/* The opening's music (owner, 2026-12-22: a film score, no sound effects). An original piece, played by this Mac from the
   notes below: no audio files. `build` rises out of the black; `bloom` starts when the bars break up, and lands with the
   tools 2.4 seconds later. Each part is worked out ahead, so it never stutters while the page moves. */
const SCORE=(()=>{
  const hz=n=>440*2**((n-69)/12);
  const node=(c,out,type,set={})=>{ const x=c['create'+type](); for(const [k,v] of Object.entries(set)) x[k] instanceof AudioParam?x[k].value=v:x[k]=v; x.connect(out); return x; };
  const noise=(c,secs,shape)=>{ const b=c.createBuffer(2,Math.ceil(secs*c.sampleRate),c.sampleRate); for(let ch=0;ch<2;ch++){ const x=b.getChannelData(ch); for(let i=0;i<x.length;i++) x[i]=(Math.random()*2-1)*(shape?shape(i/x.length):1); } return b; };
  /* The room: everything plays into it, and into a long soft hall. */
  function room(c){
    const out=node(c,c.destination,'Gain'), hall=node(c,node(c,out,'Gain',{gain:.55}),'Convolver'), dull=node(c,hall,'BiquadFilter',{type:'lowpass',frequency:4200}), lean=node(c,dull,'BiquadFilter',{type:'highpass',frequency:170});
    hall.buffer=noise(c,4.8,k=>Math.min(1,k*60)*(1-k)**3.4); const mix=node(c,out,'Gain'); mix.connect(lean); return mix;
  }
  /* Strings: each note is six players, a little apart in tune and place. */
  function strings(c,o,notes,t,{up=.5,hold=1,down=1.2,loud=.1,from=400,to=2200}={}){
    const g=node(c,o,'Gain',{gain:0}), f=node(c,g,'BiquadFilter',{type:'lowpass',frequency:from,Q:.3}), end=t+up+hold+down;
    g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(loud,t+up); g.gain.setValueAtTime(loud,t+up+hold); g.gain.setTargetAtTime(0,t+up+hold,down/4);
    f.frequency.setValueAtTime(from,t); f.frequency.exponentialRampToValueAtTime(to,t+up+hold*.4); f.frequency.exponentialRampToValueAtTime(from*1.4,end);
    for(const n of notes) for(let i=0;i<6;i++){ const p=node(c,f,'StereoPanner',{pan:(i-2.5)/3.2}), v=node(c,p,'Gain',{gain:n<48?.5:.34}), s=node(c,v,'Oscillator',{type:'sawtooth',frequency:hz(n),detune:(i-2.5)*4.4+Math.sin(n*7+i)*2}), sway=node(c,s.detune,'Gain',{gain:4}), slow=node(c,sway,'Oscillator',{frequency:4.3+i*.23}); for(const x of [s,slow]){ x.start(t+i*.012); x.stop(end+.4); } }
  }
  /* A soft piano: the higher parts of each note go first. */
  function piano(c,o,n,t,loud=.2,ring=2.6){
    const p=node(c,o,'StereoPanner',{pan:(n-74)/40});
    [[1,1,1],[2.001,.34,.6],[3.004,.13,.36],[4.01,.06,.22],[.5,.12,.8]].forEach(([k,v,r])=>{ const g=node(c,p,'Gain',{gain:0}), s=node(c,g,'Oscillator',{frequency:hz(n)*k}); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(loud*v,t+.012); g.gain.setTargetAtTime(0,t+.012,ring*r/3.2); s.start(t); s.stop(t+ring*2); });
  }
  function low(c,o,n,t,loud,ring){ const g=node(c,o,'Gain',{gain:0}), s=node(c,g,'Oscillator'); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(loud,t+.05); g.gain.setTargetAtTime(0,t+.05,ring/3); s.frequency.setValueAtTime(hz(n)*1.5,t); s.frequency.exponentialRampToValueAtTime(hz(n),t+.16); s.start(t); s.stop(t+ring*2); }
  /* Air, rising. */
  function air(c,o,t,secs,loud){ const g=node(c,o,'Gain',{gain:0}), f=node(c,g,'BiquadFilter',{type:'bandpass',Q:.6}), s=node(c,f,'BufferSource',{buffer:noise(c,secs+1)}); g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(loud,t+secs); g.gain.setTargetAtTime(0,t+secs,.18); f.frequency.setValueAtTime(500,t); f.frequency.exponentialRampToValueAtTime(5200,t+secs); s.start(t); }
  return {
    build:{secs:9,peak:.34,play(c,o){
      strings(c,o,[38,45,50],0,{up:2.4,hold:4.4,down:2,loud:.1,from:160,to:620}); strings(c,o,[57,62,64,69],.5,{up:2.8,hold:3.6,down:2,loud:.07,from:260,to:2100});
      [[69,.3],[74,.95],[76,1.6],[81,2.45],[78,4.1],[76,5.1]].forEach(([n,t])=>piano(c,o,n,t,.2,3)); air(c,o,.4,2.8,.05);
    }},
    bloom:{secs:11,peak:.8,play(c,o){
      low(c,o,31,0,.55,1.5); low(c,o,33,1.2,.35,1.3); low(c,o,26,2.4,.7,3.4);
      strings(c,o,[43,50,59,66,69,74],0,{up:.22,hold:.95,down:.7,loud:.1,from:700,to:3000});
      strings(c,o,[45,52,59,64,69,73],1.15,{up:.25,hold:.95,down:.7,loud:.105,from:800,to:3600});
      strings(c,o,[38,45,54,57,64,69,74,78],2.36,{up:.3,hold:2.4,down:4.4,loud:.12,from:900,to:4200});
      [67,71,74,78,81,83,86,90, 69,73,76,81,83,85,88,93].forEach((n,i)=>piano(c,o,n,.05+i*.146,.06+i*.003,1.3));
      [[83,0],[81,.6],[76,1.2],[85,1.8],[86,2.4],[74,2.4],[81,3.6],[78,4.4],[76,5.2],[74,6.2]].forEach(([n,t])=>piano(c,o,n,t,t<2.4?.2:.24,3.4)); air(c,o,1,1.4,.04);
    }},
  // Worked out faster than it plays, away from the page, then brought to its level with its end faded.
  async make(name){
    const {secs,peak,play}=this[name], c=new OfflineAudioContext(2,secs*44100,44100); play(c,room(c)); const b=await c.startRendering(), sides=[b.getChannelData(0),b.getChannelData(1)];
    let top=1e-6; for(const x of sides) for(const v of x) top=Math.max(top,Math.abs(v)); const end=b.length, fade=1.5*44100; for(const x of sides) for(let i=0;i<end;i++) x[i]*=peak/top*Math.min(1,(end-i)/fade); return b;
  }};
})();
const S=(()=>{
  const AC=navigator.webdriver?null:window.AudioContext||window.webkitAudioContext, made={}; // tests stay silent
  let c=null, out=null, on=true, cue=null, changed=()=>{}; // changed is told when sound starts or stops being possible
  const part=name=>made[name]||=SCORE.make(name), going=()=>!!cue&&performance.now()-cue.at<SCORE[cue.name].secs*1000;
  const quiet=(q,secs)=>{ if(q&&q.gain){ q.gain.gain.cancelScheduledValues(c.currentTime); q.gain.gain.setTargetAtTime(0,c.currentTime,secs/4); q.src.stop(c.currentTime+secs*1.6); q.gain=null; } };
  /* Plays the part that is due, from where it should be by now: sound may be allowed only later on. */
  async function sync(){
    const q=cue; if(!q||!c||c.state!=='running'||q.on) return; q.on=true; const b=await part(q.name).catch(()=>null); if(!b||cue!==q) return;
    const at=(performance.now()-q.at)/1000; if(at>=b.duration) return;
    q.gain=c.createGain(); q.gain.connect(out); q.gain.gain.setValueAtTime(0,c.currentTime); q.gain.gain.linearRampToValueAtTime(1,c.currentTime+(at<.15?.01:.5)); q.src=c.createBufferSource(); q.src.buffer=b; q.src.connect(q.gain); q.src.start(0,at<.15?0:at);
  }
  return {
    /* ready: an audio context the page around this one was already allowed to start */
    init(ready){ if(!AC) return; if(!c){ c=ready||new AC(); out=c.createGain(); out.gain.value=on?1:0; out.connect(c.destination); c.addEventListener('statechange',()=>{ changed(); sync(); }); } if(c.state!=='running') c.resume().catch(()=>{}); sync(); },
    /* A browser keeps a page silent until it is clicked. The Mac app never does. */
    blocked:()=>!!AC&&on&&(!c||c.state!=='running'), watch(f){ changed=f; },
    ready(){ if(AC) for(const name of ['build','bloom']) part(name).catch(()=>{}); },
    play(name){ if(!AC) return; quiet(cue,1); cue={name,at:performance.now()}; sync(); },
    set(v){ on=v; if(out) out.gain.setTargetAtTime(v?1:0,c.currentTime,.06); },
    again(){ if(!going()) this.play('bloom'); }, // asked for once it is over
    stop(){ quiet(cue,.5); cue=null; } };
})();
