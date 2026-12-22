/* The first open (owner, 2026-12-22: OfficeKit is not only about paper, and the intro must be short). A private paragraph
   is covered by black bars, all but the words that say what OfficeKit promises. Then the bars break up, and each piece
   becomes one of this Mac's tools. The pointer looks under the bars, and later lifts the tools and says their names.
   After the website's first screen (officekit-website src/lib/hero.ts). PICS and NAMES (each tool's drawing and name)
   are bundled ahead by scripts/build-app-ui.mjs. */
const WELCOME_TEXT='Nice try. This part is private. *Your* salary sums are too, and so are the voice notes, the holiday photos and all those *files* named final, final two and really final. We will *never* hear that call or read that password. Contracts may *leave* only when you send them. Count, record, sign and tidy on *your* own desk. Still peeking? Good. The only other thing on this *Mac* is a very calm person with nothing to upload.';
const WELCOME={cover:.2,lit:1.6,cut:3.2,wait:6,land:2.4,hold:1100}; // seconds: covered from, lit at, broken up at (at the latest, while someone looks under the bars), how long the pieces take; then ms before it is over
/* The grid the tools stand in: the largest cells that leave one for each tool around the words in the middle. */
function welcomePlaces(total,w,h,midW,midH){
  const ratio=1.24, l=(w-midW)/2-10, r=(w+midW)/2+10, t=(h-midH)/2-4, b=(h+midH)/2+4;
  let cell=160, at=[];
  for(;cell>12;cell-=.5){
    const across=Math.floor(w/(cell*ratio)), down=Math.floor(h/cell), x=cell*ratio*.46, y=cell*.42; if(across*down<total) continue;
    at=[]; for(let j=0;j<down;j++) for(let i=0;i<across;i++){ const u=(i+.5)*w/across, v=(j+.5)*h/down; if(u+x<l||u-x>r||v+y<t||v-y>b) at.push([u,v]); }
    if(at.length>=total) break;
  }
  // The places left over stay empty: the corners, or the end of the last row when there are too few for that.
  const over=at.length-total; if(over<4) return {cell,at:at.slice(0,total)};
  const spare=new Set(at.map(([u,v],i)=>[Math.hypot(u-w/2,v-h/2),i]).sort((a,b)=>b[0]-a[0]).slice(0,over).map(a=>a[1]));
  return {cell,at:at.filter((_,i)=>!spare.has(i))};
}
function makeWelcome(el,{calm=false,sound:play=()=>{},over=null}={}){
  let rest=calm; // already at its end: nothing is covered or broken up again
  const sound=(...a)=>{ if(!rest) play(...a); };
  const $=s=>el.querySelector(s), stage=$('.wstage'), wall=$('.wwall'), field=$('.wfield'), mid=$('.wmid'), name=$('.wname'), line=name.textContent, AWAY=-1e4;
  const cl=v=>Math.max(0,Math.min(1,v)), io=v=>v<.5?4*v**3:1-(2-2*v)**3/2, bell=(d,r)=>d>=r?0:(1+Math.cos(Math.PI*d/r))/2;
  const words=WELCOME_TEXT.split(' ').map(w=>{ const open=w[0]==='*', e=document.createElement(open?'b':'span'); e.textContent=open?w.slice(1,-1):w; if(!open) e.append(document.createElement('i')); return e; });
  wall.replaceChildren(...words.flatMap(w=>[w,' ']));
  const bars=words.filter(w=>w.tagName==='SPAN').map(e=>({el:e,bar:e.lastElementChild,cover:0,drawn:false})), said=words.filter(w=>w.tagName==='B');
  // Tools of one kind don't stand side by side.
  const ids=Object.keys(PICS).filter(id=>NAMES[id]), list=ids.map((_,i)=>ids[(i*41+3)%ids.length]);
  const bits=list.map(id=>{ const e=document.createElement('span'); e.className='art'; e.innerHTML=`<i></i><svg viewBox="0 0 120 76">${PICS[id]}</svg>`; return {el:e,chip:e.firstChild,art:e.lastChild,scale:1,speed:0,px:0,py:0}; });
  field.replaceChildren(...bits.map(b=>b.el));

  let W=1, H=1, cell=60, reach=150, ox=0, oy=0, x=AWAY, y=AWAY, hit=-1, ring=null, began=null, cutAt=null, moved=-1e9, touched=false, last=0, frame=0, row=-1, chord=false, swept=false;
  function layout(){
    if(began===null||!stage.clientWidth) return; W=stage.clientWidth; H=stage.clientHeight; bars.forEach(b=>{ b.bar.style.right=''; });
    let lo=12, hi=150; const end=words[words.length-1]; // the largest words that fit
    for(let n=0;n<12;n++){ const s=(lo+hi)/2; wall.style.fontSize=s+'px'; end.offsetTop+end.offsetHeight+s*.07<=wall.clientHeight&&wall.scrollWidth<=wall.clientWidth+1?lo=s:hi=s; }
    wall.style.fontSize=lo+'px'; reach=Math.max(90,lo*2.6);
    const s=stage.getBoundingClientRect(), w=wall.getBoundingClientRect(), tw=wall.clientWidth; ox=w.left-s.left; oy=w.top-s.top;
    // The last bar of a line runs to the edge.
    bars.forEach(b=>{ const e=b.el, next=e.nextElementSibling; if(!next||next.offsetTop>e.offsetTop+4) b.bar.style.right=e.offsetLeft+e.offsetWidth-tw+'px'; });
    bars.forEach(b=>{ const e=b.el, i=b.bar; Object.assign(b,{x:e.offsetLeft+e.offsetWidth/2,y:e.offsetTop+e.offsetHeight/2,w:e.offsetWidth,left:e.offsetLeft+i.offsetLeft,top:e.offsetTop+i.offsetTop,width:i.offsetWidth,height:i.offsetHeight}); });
    const grid=welcomePlaces(bits.length,W,H,mid.offsetWidth,mid.offsetHeight); cell=grid.cell;
    // One piece for each tool: the widest bars break into more.
    const cuts=bars.map(()=>1); for(let n=bars.length;n<bits.length;n++){ let k=0; bars.forEach((b,i)=>{ if(b.width/cuts[i]>bars[k].width/cuts[k]) k=i; }); cuts[k]++; }
    let n=0; bars.forEach((bar,i)=>{ for(let nth=0;nth<cuts[i]&&n<bits.length;nth++,n++){ const o=bits[n], [px,py]=grid.at[n]||[AWAY,AWAY]; Object.assign(o,{x:px,y:py,bar,nth,of:cuts[i],late:.26*(bar.left+bar.width*nth/cuts[i])/tw+.1*(n*7919%97)/97}); o.el.style.cssText=`left:${px}px;top:${py}px;--w:${cell*2.44}px`; } });
    wall.classList.add('ready'); wake();
  }
  const call=i=>{ if(i===hit) return; hit=i; name.textContent=i<0?line:NAMES[list[i]]; name.classList.toggle('on',i>=0); };
  function draw(now){
    frame=0; if(began===null) return; const dt=Math.min(.05,(now-last)/1000||.016); last=now; const t=rest?1e3:(now-began)/1000;
    // Someone looking under the bars is given a little longer.
    if(cutAt===null&&t>=WELCOME.cut&&(now-moved>1300||t>=WELCOME.wait)){ cutAt=t; [0,4,7,12,7,4,12,16].forEach((n,i)=>sound('plink',n,.2+i*.12)); }
    const part=cutAt===null?0:rest?1:cl((t-cutAt)/WELCOME.land), cut=part>0, live=part>=1; let busy=!live;
    const u=cut?AWAY:x-ox, v=y-oy, tw=wall.clientWidth;
    for(const b of bars){
      const due=cut||t>WELCOME.cover+b.y/H+b.x/tw*.35, near=Math.hypot(Math.max(0,Math.abs(u-b.x)-b.w/2),v-b.y), want=due?1-Math.min(1,bell(near,reach)*1.5):0;
      if(due&&!cut&&b.top>row){ row=b.top; sound('plop',0,0); }
      if(b.cover>.985||b.cover<.015) b.right=!(b.cover<.015&&!b.drawn)&&u>-9e3&&u<b.x; // a bar opens away from the pointer
      b.cover=rest?want:b.cover+(want-b.cover)*(1-Math.exp(-dt*(want<b.cover?12:9))); if(Math.abs(want-b.cover)<.003) b.cover=want; if(b.cover>.98) b.drawn=true;
      b.bar.style.transformOrigin=b.right?'100% 50%':'0 50%'; b.bar.style.transform=`scaleX(${b.cover})`;
    }
    wall.classList.toggle('lit',t>=WELCOME.lit); wall.classList.toggle('broken',cut); field.classList.toggle('on',cut);
    const gone=cl(1-(part-.1)/.25); said.forEach((w,i)=>{ w.style.opacity=cut?cl(gone*2-i*.17):1; });
    const shown=io(cl((part-.5)/.4)); mid.style.opacity=shown; mid.style.transform=calm?'none':`translateY(${(1-shown)*28}px)`;
    if(cut){
      let near=-1, best=cell*.8; const lens=Math.max(90,cell*1.75), dw=cell*1.22, dh=dw*.633;
      bits.forEach((o,i)=>{
        const b=o.bar; if(!b) return; const e=io(cl((part-o.late)/.62)), w=b.width*b.cover/o.of, fx=ox+b.left+(b.right?b.width*(1-b.cover):0)+w*(o.nth+.5), fy=oy+b.top+b.height/2, sq=Math.min(1,e*2.2);
        let d=Infinity, lift=0;
        if(live){ d=Math.hypot(o.x-x,o.y-y); lift=bell(d,lens); if(d<best){ best=d; near=i; } if(ring) lift=Math.max(lift,.6*bell(Math.abs(Math.hypot(o.x-ring.x,o.y-ring.y)-(now-ring.at)*.8),cell*1.22)); }
        const want=1+.7*lift; if(calm) o.scale=want; else{ o.speed+=((want-o.scale)*190-o.speed*23.7)*dt; o.scale+=o.speed*dt; } if(Math.abs(want-o.scale)+Math.abs(o.speed)>.004) busy=true;
        const push=live&&d<lens?Math.sin(Math.PI*d/lens)*cell*.4/(d||1):0, f=calm?1:Math.min(1,dt*14); o.px+=(push*(o.x-x)-o.px)*f; o.py+=(push*(o.y-y)-o.py)*f; if(!push&&Math.abs(o.px)+Math.abs(o.py)>.05) busy=true;
        const landed=cl((e-.72)/.24), hot=cl((o.scale-1)/.7);
        o.el.style.transform=`translate(${((fx-o.x)*(1-e)+o.px).toFixed(2)}px,${((fy-o.y)*(1-e)-Math.sin(Math.PI*e)*H*.06+o.py).toFixed(2)}px)`;
        o.chip.style.transform=`scale(${((w+.6)*(1-sq)+dw*.96*sq)/40},${(b.height*(1-sq)+dh*1.04*sq)/40})`; o.chip.style.opacity=1-landed;
        o.art.style.transform=`scale(${Math.max(0,o.scale/2).toFixed(3)})`; // drawn at twice its size, so it is sharp when lifted
        o.art.style.opacity=cl((e-.22)/.2)*(1-.12*landed*(1-hot)); o.el.style.zIndex=hot>.5?1:0;
      });
      call(near);
      if(live&&!chord){ chord=true; [0,4,7,12].forEach((n,i)=>sound('plink',n,i*.07)); if(over) setTimeout(over,WELCOME.hold); }
    }
    if(ring){ busy=true; if(now-ring.at>1800) ring=null; }
    if(live&&!swept){ swept=true; if(!rest&&!over) setTimeout(sweep,500); }
    if(busy) frame=requestAnimationFrame(draw);
  }
  const wake=()=>{ if(frame||began===null) return; last=performance.now(); frame=requestAnimationFrame(draw); };
  /* Once by itself, to show that the tools answer the pointer. */
  function sweep(){ if(touched) return; const from=performance.now(); requestAnimationFrame(function f(now){ if(touched||began===null) return; const k=(now-from)/3400; if(k>=1){ x=y=AWAY; return wake(); } const e=k<.5?2*k*k:1-(2-2*k)**2/2; x=W*(-.1+1.2*e); y=H*(.5+.36*Math.sin(e*5)); wake(); requestAnimationFrame(f); }); }
  const point=e=>{ const s=stage.getBoundingClientRect(); touched=true; moved=performance.now(); x=e.clientX-s.left; y=e.clientY-s.top; wake(); };
  stage.addEventListener('pointermove',point); stage.addEventListener('pointerleave',()=>{ x=y=AWAY; wake(); });
  stage.addEventListener('pointerdown',e=>{ point(e); if(!field.classList.contains('on')) return; ring={x,y,at:performance.now()}; play('plink',[0,2,4,7,9,12,14,16][Math.min(7,Math.floor(x/W*8))],0); wake(); });
  const sized=new ResizeObserver(layout); sized.observe(stage);
  return { start(atRest){ if(began!==null) return; rest=calm||!!atRest; began=performance.now(); layout(); }, stop(){ began=null; sized.disconnect(); cancelAnimationFrame(frame); } };
}
