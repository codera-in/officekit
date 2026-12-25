/* ── The page board: the pages of one PDF as real pictures, on one sheet that fits the window ──
   b=pageBoard({count,mode,read,changed,...}) and put b.el on the page; b.el keeps its state when it is taken off and put back.
     'arrange'  drag, turn and take out pages (Reorder pages)
     'mark'     press the pages that go (Delete pages)
     'part'     press pages into a part; the host owns the parts: tag(n) → {i,name}|null, press(pages,page) (Split)
   Every page has the same box, so its place is arithmetic: moving a page only changes a transform, and the others make room.
   Pictures are read as they come near the window: read(pages) → [{page_number,width_points,height_points,data_uri}]. */
const PB_GAP=18, PB_CAP=30, PB_READ=8, PB_KEEP=400, PB={now:null};
const pbIcon=d=>`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const PB_RIGHT=pbIcon('<path d="M20 5v5h-5M20 10a8 8 0 1 0 0 5"/>'), PB_LEFT=pbIcon('<path d="M4 5v5h5M4 10a8 8 0 1 1 0 5"/>');
function pageBoard(o){
  const N=o.count, all=Array.from({length:N},(_,i)=>i+1), arrange=o.mode==='arrange', mark=o.mode==='mark';
  const el=document.createElement('div'); el.className='pb '+o.mode; el.setAttribute('role','listbox'); el.setAttribute('aria-multiselectable','true'); el.setAttribute('aria-label',o.label||'Pages');
  const s={order:o.order?[...o.order]:[...all],turn:{},gone:new Set(o.gone||[])}, past=[], next=[];
  const cells=new Map(), pics=new Map(), near=new Set(), asked=new Set(), failed=new Set();
  let sel=new Set(), at=s.order[0], anchor=at, drag=null, box={cols:1,w:0,h:0,x:0}, ratio=1.3, reading=false, dead=false;
  const shown=()=>drag?drag.view:arrange?s.order.filter(n=>!s.gone.has(n)):s.order;
  const live=document.createElement('p'); live.className='pb-live'; live.setAttribute('aria-live','polite');

  for(const n of all){
    const c=document.createElement('div'); c.className='pb-c'; c.id=`pb-${n}`; c.dataset.page=n; c.setAttribute('role','option'); c.tabIndex=-1;
    c.innerHTML=`<div class="pb-p"><span class="pb-w"></span></div><div class="pb-n"></div>${arrange?`<div class="pb-t"><button tabindex="-1" data-pbt="left" title="Turn left">${PB_LEFT}</button><button tabindex="-1" data-pbt="right" title="Turn right">${PB_RIGHT}</button><button tabindex="-1" data-pbt="out" title="Take out">${ico('trash')}</button></div>`:mark?`<span class="pb-x">${ico('x')}</span>`:''}`;
    cells.set(n,c);
  }
  el.append(...s.order.map(n=>cells.get(n)));

  /* ── places ── */
  function measure(){
    const W=el.clientWidth; if(!W) return false;
    const want=N<=4?300:N<=12?216:176, fit=x=>Math.max(1,Math.min(Math.floor((W+PB_GAP)/(x+PB_GAP)),N)), max=Math.max(150,($('#scroll').clientHeight-360)/ratio), cols=fit(Math.min(want,max)), w=Math.floor(Math.min(want*1.3,(W-PB_GAP*(cols-1))/cols,max));
    box={cols,w,h:Math.round(w*ratio)+PB_CAP,x:Math.max(0,Math.floor((W-cols*w-(cols-1)*PB_GAP)/2))};
    el.style.setProperty('--pb-w',w+'px'); el.style.setProperty('--pb-h',box.h-PB_CAP+'px'); return true;
  }
  const spot=i=>[box.x+(i%box.cols)*(box.w+PB_GAP),Math.floor(i/box.cols)*(box.h+PB_GAP)];
  function place(){
    if(!box.w&&!measure()) return;
    const v=shown(), rows=Math.ceil(v.length/box.cols);
    v.forEach((n,i)=>{ if(drag&&drag.set.has(n)) return; const [x,y]=spot(i), t=`translate(${x}px,${y}px)`, c=cells.get(n); if(c.style.transform!==t) c.style.transform=t; });
    el.style.height=Math.max(0,rows*(box.h+PB_GAP)-PB_GAP)+'px';
  }
  /* ── what each page says ── */
  function draw(){
    const v=shown(), out=mark?s.gone:new Set(); let k=0;
    v.forEach((n,i)=>{ const c=cells.get(n), goes=out.has(n), to=goes?0:++k, tag=o.tag?o.tag(n):null, on=arrange?sel.has(n):mark?goes:!!tag, cap=$('.pb-n',c);
      const html=goes?`<span>${n}</span>`:tag?`<span>${n}</span><b class="pb-g" title="${esc(tag.name)}">${esc(tag.name)}</b>`:o.mode==='part'||to===n?`<b>${n}</b>`:`<span>${n}</span><i>→</i><b>${to}</b>`;
      if(cap._h!==html){ cap._h=html; cap.innerHTML=html; }
      c.classList.toggle('on',on); c.classList.toggle('goes',goes); if(tag){ c.dataset.part=tag.i; c.dataset.tint=tag.i%6; } else{ delete c.dataset.part; delete c.dataset.tint; }
      c.setAttribute('aria-selected',on); c.setAttribute('aria-posinset',i+1); c.setAttribute('aria-setsize',v.length); c.tabIndex=n===at?0:-1;
      const turned=s.turn[n]?`, turned ${s.turn[n]===180?'upside down':s.turn[n]===90?'right':'left'}`:'';
      c.setAttribute('aria-label',`Page ${n}${goes?', goes':tag?`, in ${tag.name}`:to!==n&&o.mode!=='part'?`, becomes page ${to}`:''}${turned}`);
      turnPic(n); });
    if(arrange) for(const n of all){ const c=cells.get(n), x=s.gone.has(n); c.classList.toggle('out',x); c.inert=x; if(x) c.setAttribute('aria-hidden','true'); else c.removeAttribute('aria-hidden'); }
    el.setAttribute('aria-owns',v.map(n=>`pb-${n}`).join(' '));
  }
  /* A turned page shrinks to stay inside its own box. */
  function turnPic(n){
    const i=$('img',cells.get(n)), p=pics.get(n), t=s.turn[n]||0; if(!i||!p) return;
    const bw=box.w, bh=box.h-PB_CAP, f=Math.min(bw/p.width_points,bh/p.height_points), w=p.width_points*f, h=p.height_points*f, k=t%180?Math.min(bw/h,bh/w):1;
    i.style.width=w+'px'; i.style.height=h+'px'; const was=+i.dataset.t||0, to=was+((t-was)%360+540)%360-180; i.dataset.t=to; i.style.transform=to||k!==1?`rotate(${to}deg) scale(${k.toFixed(4)})`:'';
  }
  const redraw=()=>{ place(); draw(); };

  /* ── pictures, nearest first ── */
  function show(n){
    const c=cells.get(n), p=pics.get(n), b=$('.pb-p',c); if(!p||$('img',b)) return;
    const i=new Image(); i.alt=''; i.draggable=false; i.src=p.data_uri; b.replaceChildren(i); turnPic(n);
  }
  async function pump(){
    if(reading||dead||!o.read) return; const v=shown(), want=v.filter(n=>near.has(n)&&!pics.has(n)&&!asked.has(n)&&!failed.has(n)).slice(0,PB_READ); if(!want.length) return;
    reading=true; want.forEach(n=>asked.add(n));
    let got=[]; try{ got=await o.read(want); }catch(_){ for(const n of want){ if(dead) break; try{ got.push(...await o.read([n])); }catch(__){ failed.add(n); } } } // one bad page never hides the others
    if(dead) return; reading=false; want.forEach(n=>asked.delete(n));
    got.forEach(p=>{ pics.set(p.page_number,p); show(p.page_number); }); want.forEach(n=>{ if(failed.has(n)) $('.pb-p',cells.get(n)).innerHTML='<span class="pb-w none">No picture</span>'; });
    for(const n of pics.keys()){ if(pics.size<=PB_KEEP) break; if(near.has(n)) continue; pics.delete(n); $('.pb-p',cells.get(n)).innerHTML='<span class="pb-w"></span>'; }
    pump();
  }
  const seen=new IntersectionObserver(es=>{ es.forEach(e=>{ const n=+e.target.dataset.page; e.isIntersecting?near.add(n):near.delete(n); e.target.classList.toggle('near',e.isIntersecting); }); pump(); },{root:$('#scroll'),rootMargin:'500px 0px'});
  cells.forEach(c=>seen.observe(c));
  const sized=new ResizeObserver(()=>{ const was=box.w+'.'+box.cols+'.'+box.x; if(measure()&&was!==box.w+'.'+box.cols+'.'+box.x){ el.classList.add('still'); redraw(); el.offsetWidth; el.classList.remove('still'); } }); sized.observe(el);
  function known(list){ // pages the host has already read
    list.forEach(p=>pics.set(p.page_number,p)); const p=list[0]; if(p) ratio=Math.max(.62,Math.min(1.42,p.height_points/p.width_points)); list.forEach(x=>show(x.page_number)); }

  /* ── changes, each one step of Undo ── */
  const copy=()=>({order:[...s.order],turn:{...s.turn},gone:new Set(s.gone)});
  function commit(fn,words){ past.push(copy()); if(past.length>100) past.shift(); next.length=0; fn(); sel=new Set([...sel].filter(n=>!s.gone.has(n))); keepAt(); redraw(); if(words) say(words); o.changed&&o.changed(); }
  function step(from,to,words){ const w=from.pop(); if(!w) return; to.push(copy()); Object.assign(s,w); keepAt(); redraw(); say(words); o.changed&&o.changed(); }
  const say=x=>{ live.textContent=x; };
  function keepAt(){ const v=shown(); if(!v.includes(at)) at=v[0]; }
  const words=l=>l.length===1?`Page ${l[0]}`:`${l.length} pages`;
  const picked=n=>sel.has(n)||n===undefined?shown().filter(x=>sel.has(x)):[n];
  const act={
    turn(list,by){ if(list.length) commit(()=>list.forEach(n=>{ const t=((s.turn[n]||0)+by+360)%360; if(t) s.turn[n]=t; else delete s.turn[n]; }),`${words(list)} turned ${by>0?'right':'left'}.`); },
    out(list){ const left=shown().length-list.length; if(!list.length) return; if(left<1){ say('Keep at least one page.'); o.refuse&&o.refuse('Keep at least one page.'); return; }
      const v=shown(), i=v.indexOf(at), stay=v.filter(n=>!list.includes(n)); at=stay[Math.min(v.slice(0,i).filter(n=>!list.includes(n)).length,stay.length-1)]; commit(()=>list.forEach(n=>s.gone.add(n)),`${words(list)} taken out.`); if(document.activeElement===document.body||el.contains(document.activeElement)) focus(); },
    mark(list,on){ const l=list.filter(n=>s.gone.has(n)!==on); if(l.length) commit(()=>l.forEach(n=>on?s.gone.add(n):s.gone.delete(n)),`${words(l)} ${on?'goes':'stays'}.`.replace('pages goes','pages go').replace('pages stays','pages stay')); },
    move(list,to){ const rest=s.order.filter(n=>!s.gone.has(n)&&!list.includes(n)), kept=[...rest.slice(0,to),...list,...rest.slice(to)], v=shown(); if(kept.every((n,i)=>n===v[i])){ redraw(); return; }
      commit(()=>{ s.order=[...kept,...s.order.filter(n=>s.gone.has(n))]; },`${words(list)} moved to place ${to+1}.`); },
    reverse(){ commit(()=>{ s.order=[...shown()].reverse().concat(s.order.filter(n=>s.gone.has(n))); },'Order reversed.'); },
    reset(){ commit(()=>{ Object.assign(s,{order:[...all],turn:{},gone:new Set()}); sel=new Set(); },'Every page is back where it was.'); },
    undo(){ step(past,next,'Undone.'); }, redo(){ step(next,past,'Done again.'); },
    set(gone){ s.gone=new Set(gone); redraw(); }, clear(){ sel=new Set(); draw(); o.changed&&o.changed(); }
  };
  function focus(){ const c=cells.get(at); if(c){ c.focus({preventScroll:true}); c.scrollIntoView({block:'nearest'}); } }
  const range=(a,b)=>{ const v=shown(), i=v.indexOf(a), j=v.indexOf(b); return i<0?[b]:v.slice(Math.min(i,j),Math.max(i,j)+1); };
  function press(n,e){
    const span=e.shiftKey?range(anchor,n):[n]; at=n;
    if(mark){ act.mark(span,e.shiftKey?s.gone.has(anchor):!s.gone.has(n)); }
    else if(!arrange){ o.press(span,n); draw(); }
    else{ if(e.shiftKey) sel=new Set(e.metaKey?[...sel,...span]:span); else if(e.metaKey) sel.has(n)?sel.delete(n):sel.add(n); else sel=sel.size===1&&sel.has(n)?new Set():new Set([n]); o.changed&&o.changed(); }
    if(!e.shiftKey) anchor=n; draw(); cells.get(n).focus({preventScroll:true});
  }

  /* ── dragging: the pages in hand follow the pointer, the rest close up around the gap ── */
  const scroller=()=>$('#scroll');
  function lift(p){
    const n=p.n; if(!sel.has(n)){ sel=new Set([n]); anchor=n; } at=n;
    const v=shown(), set=new Set(sel), list=v.filter(x=>set.has(x)), rest=v.filter(x=>!set.has(x));
    drag={n,set,list,rest,to:rest.filter(x=>v.indexOf(x)<v.indexOf(n)).length,view:v,x:p.x,y:p.y};
    const i=v.indexOf(n), [sx,sy]=spot(i), r=el.getBoundingClientRect(); drag.dx=p.x0-r.left-sx; drag.dy=p.y0-r.top-sy; drag.from=drag.to;
    el.classList.add('dragging'); list.forEach(x=>{ const c=cells.get(x); c.classList.add('lift'); c.classList.toggle('lead',x===n); }); if(list.length>1) cells.get(n).dataset.many=list.length;
    draw(); follow(); drag.raf=requestAnimationFrame(edge);
  }
  function follow(){
    const d=drag, r=el.getBoundingClientRect(), x=d.x-r.left, y=d.y-r.top, k=d.list.length;
    const cw=box.w+PB_GAP, ch=box.h+PB_GAP, col=Math.max(0,Math.min(box.cols-1,Math.floor((x-box.x)/cw))), slot=Math.max(0,Math.min(d.view.length-1,Math.max(0,Math.floor(y/ch))*box.cols+col));
    if(slot<d.to) d.to=slot; else if(slot>=d.to+k) d.to=Math.min(d.rest.length,slot-k+1);
    d.view=[...d.rest.slice(0,d.to),...d.list,...d.rest.slice(d.to)]; place(); draw();
    d.list.forEach((n,i)=>{ const j=n===d.n?0:Math.min(3,1+d.list.filter(q=>q!==d.n).indexOf(n)); cells.get(n).style.transform=`translate(${x-d.dx+j*7}px,${y-d.dy+j*7}px) scale(1.04)`; cells.get(n).style.zIndex=n===d.n?9:8-j; cells.get(n).classList.toggle('under',j===3); });
  }
  function edge(){ if(!drag) return; const c=scroller(), r=c.getBoundingClientRect(), m=70, y=drag.y, by=y<r.top+m?-(r.top+m-y)/5:y>r.bottom-m?(y-r.bottom+m)/5:0; if(by){ const was=c.scrollTop; c.scrollTop+=Math.max(-26,Math.min(26,by)); if(c.scrollTop!==was) follow(); } drag.raf=requestAnimationFrame(edge); }
  function drop(keep){
    const d=drag; if(!d) return; cancelAnimationFrame(d.raf); drag=null; el.classList.remove('dragging');
    d.list.forEach(n=>{ const c=cells.get(n); c.classList.remove('lift','lead','under'); c.classList.add('land'); c.style.zIndex=''; delete c.dataset.many; setTimeout(()=>c.classList.remove('land'),320); });
    if(keep) act.move(d.list,d.to); else redraw(); o.changed&&o.changed(); cells.get(d.n).focus({preventScroll:true});
  }
  let down=null, dropped=false; // the click that ends a drag lands on the board itself
  el.addEventListener('pointerdown',e=>{ dropped=false; const c=e.target.closest('.pb-c'); if(e.button||!c||e.target.closest('[data-pbt]')) return; down={n:+c.dataset.page,x0:e.clientX,y0:e.clientY,id:e.pointerId}; });
  el.addEventListener('pointermove',e=>{ if(drag){ drag.x=e.clientX; drag.y=e.clientY; follow(); return; }
    if(!down||!arrange||Math.hypot(e.clientX-down.x0,e.clientY-down.y0)<5||shown().length<2) return; el.setPointerCapture(down.id); lift({...down,x:e.clientX,y:e.clientY}); });
  el.addEventListener('pointerup',e=>{ const d=down; down=null; if(drag){ dropped=true; drop(true); return; } if(d&&e.target.closest('.pb-c')===cells.get(d.n)) press(d.n,e); });
  el.addEventListener('pointercancel',()=>{ down=null; drop(false); });
  el.addEventListener('click',e=>{ const b=e.target.closest('[data-pbt]'); if(b){ const n=+b.closest('.pb-c').dataset.page, l=picked(n); at=n; b.dataset.pbt==='out'?act.out(l):act.turn(l,b.dataset.pbt==='left'?-90:90); return; }
    if(arrange&&!e.target.closest('.pb-c')&&sel.size&&e.target===el&&!dropped) act.clear(); });
  el.addEventListener('focusin',e=>{ const c=e.target.closest('.pb-c'); if(c&&+c.dataset.page!==at){ at=+c.dataset.page; draw(); } });

  el.addEventListener('keydown',e=>{
    if(drag){ if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); down=null; drop(false); } return; }
    const v=shown(), i=v.indexOf(at), by={ArrowLeft:-1,ArrowRight:1,ArrowUp:-box.cols,ArrowDown:box.cols}[e.key], stop=()=>{ e.preventDefault(); e.stopPropagation(); };
    if(e.altKey&&by&&arrange){ stop(); const l=picked(at), rest=v.filter(n=>!l.includes(n)), first=rest.filter(n=>v.indexOf(n)<v.indexOf(l[0])).length; act.move(l,Math.max(0,Math.min(rest.length,first+by))); focus(); return; }
    if(by||e.key==='Home'||e.key==='End'){ if(e.metaKey||e.altKey) return; stop(); const j=e.key==='Home'?0:e.key==='End'?v.length-1:i+by; if(j<0||j>=v.length) return; at=v[j]; if(arrange&&e.shiftKey){ sel=new Set(range(anchor,at)); o.changed&&o.changed(); } else anchor=at; draw(); focus(); return; }
    if(e.key===' '||e.key==='Enter'&&!arrange&&!e.metaKey){ stop(); press(at,{shiftKey:e.shiftKey,metaKey:true}); return; }
    if(e.metaKey&&e.key.toLowerCase()==='a'){ stop(); if(arrange){ sel=new Set(v); draw(); o.changed&&o.changed(); } return; }
    if(e.metaKey||e.ctrlKey||e.altKey) return;
    if(e.key==='Backspace'||e.key==='Delete'){ if(arrange){ stop(); act.out(picked(at)); } else if(mark){ stop(); act.mark([at],true); } return; }
    if(arrange&&e.key.toLowerCase()==='r'){ stop(); act.turn(picked(at),e.shiftKey?-90:90); return; }
    if(e.key==='Escape'&&arrange&&sel.size){ stop(); act.clear(); }
  });
  const b={el,live,act,known,draw,order:()=>s.order.filter(n=>!s.gone.has(n)),state:()=>s,selected:()=>shown().filter(n=>sel.has(n)),canUndo:()=>past.length>0,
    changes(){ const v=this.order(), turned=v.filter(n=>s.turn[n]).length, gone=s.gone.size, stay=all.filter(n=>!s.gone.has(n)), moved=v.filter((n,i)=>n!==stay[i]).length; return {moved,turned,gone,any:!!(moved||turned||gone)}; },
    /* the first pages as they will be, for the result */
    first(k){ return this.order().slice(0,k).map(n=>({n,turn:s.turn[n]||0,pic:pics.get(n)||null})); },
    end(){ dead=true; seen.disconnect(); sized.disconnect(); if(PB.now===b) PB.now=null; }};
  PB.now=b; draw(); requestAnimationFrame(()=>{ if(!dead) redraw(); }); return b;
}
document.addEventListener('keydown',e=>{ const b=PB.now; if(!b||!b.el.isConnected||b.el.closest('[inert]')||!e.metaKey||e.key.toLowerCase()!=='z'||/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)||$('#sheet').classList.contains('on')) return; e.preventDefault(); e.shiftKey?b.act.redo():b.act.undo(); });
