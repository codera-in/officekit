/* ── Work in progress: one working state for every tool ──
   A page that draws its own puts workCard() (or workView(), a card with a row per group) where the result will come.
   Every other page only has to say it is busy in the bar (a .spin in the status): the card is added to its work area,
   the rest is dimmed and can't be used, and the result or the reason takes the card's place.
   A percentage or count is shown only when the engine gives one; otherwise the bar moves and the time is counted. */
const WK={at:{},auto:null,fail:null,rect:null,wait:0};
const WK_SHOW_AFTER=300; // work shorter than this adds nothing to the page, so nothing moves
const WK_TIME_AFTER=3000;
const wkTime=ms=>{ const s=Math.floor(ms/1000); return s<60?`${s} s`:`${Math.floor(s/60)} min ${s%60} s`; };
const wkRan=key=>WK.at[key]===undefined?0:performance.now()-WK.at[key];
const wkPct=p=>p==null||!Number.isFinite(+p)?null:Math.max(0,Math.min(100,+p));

/* o: key, title, step, pct (null = not known), count, since (epoch ms, for work that started before the page opened) */
function workCard(o){
  if(o.since) WK.at[o.key]=performance.now()-Math.max(0,Date.now()-o.since); else if(WK.at[o.key]===undefined) WK.at[o.key]=performance.now();
  const ms=wkRan(o.key), p=wkPct(o.pct), t=BYID[o.key];
  return `<div class="wk${p===null?' ind':''}" data-wk="${esc(o.key)}" style="--wk-at:${-Math.round(ms)}ms;--wk-p:${((p||0)/100).toFixed(4)}">
    <span class="wk-ic" aria-hidden="true"><svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="18.5"/><circle class="r" cx="20" cy="20" r="18.5" pathLength="100"/></svg>${ico(t?toolIcon(t):'sync')}</span>
    <div class="wk-main"><div class="wk-h"><b class="wk-t" aria-live="polite">${esc(o.title)}</b><span class="wk-n">${esc(o.count||'')}</span></div>
      <div class="wk-bar" role="progressbar" aria-label="${esc(o.title)}" aria-valuemin="0" aria-valuemax="100"${p===null?'':` aria-valuenow="${Math.round(p)}"`}><i></i></div>
      <div class="wk-f"><span class="wk-s">${esc(o.step||'')}</span><span class="wk-e">${ms>=WK_TIME_AFTER?wkTime(ms):''}</span></div></div></div>`;
}
const wkText=(n,x)=>{ if(n&&n.textContent!==x) n.textContent=x; };
function workSet(el,o){
  const p=wkPct(o.pct), bar=$('.wk-bar',el);
  el.classList.toggle('ind',p===null); el.classList.toggle('back',p!==null&&(p||0)/100<+el.style.getPropertyValue('--wk-p')); // the next step starts at its beginning, without sliding back
  el.style.setProperty('--wk-p',((p||0)/100).toFixed(4));
  if(p===null) bar.removeAttribute('aria-valuenow'); else bar.setAttribute('aria-valuenow',Math.round(p));
  bar.setAttribute('aria-label',o.title); wkText($('.wk-t',el),o.title); wkText($('.wk-n',el),o.count||''); wkText($('.wk-s',el),o.step||'');
}

/* A list being worked through. o adds: big {value, text(value), label}, rows [{id, label, sub, value, state: wait|run|done|kept}] */
const wkMark=s=>s==='done'?ico('check'):s==='kept'?'<i class="wk-dash"></i>':s==='run'?'<i class="wk-spin"></i>':'<i class="wk-dot"></i>';
const wkRow=r=>`<div class="wk-row" data-wkr="${esc(r.id)}" data-s="${r.state}"><span class="wk-m">${wkMark(r.state)}</span><span class="t"><b>${esc(r.label)}</b><span class="wk-rs">${esc(r.sub||'')}</span></span><span class="v">${esc(r.value||'')}</span></div>`;
function workView(o){
  return `<div class="wkv">${workCard(o)}${o.big?`<p class="wk-big"><b data-v="${o.big.value}">${esc(o.big.text(o.big.value))}</b> <span>${esc(o.big.label)}</span></p>`:''}${o.rows&&o.rows.length?`<div class="scard wk-rows">${o.rows.map(wkRow).join('')}</div>`:''}</div>`;
}
function workViewSet(root,o){
  workSet($('.wk',root),o);
  const b=$('.wk-big b',root);
  if(b&&o.big&&+b.dataset.v!==o.big.value){ const from=+b.dataset.v, to=o.big.value, t0=performance.now(); b.dataset.v=to;
    if(RM.matches) b.textContent=o.big.text(to);
    else { const step=now=>{ if(+b.dataset.v!==to||!b.isConnected) return; const k=Math.min(1,(now-t0)/380); b.textContent=o.big.text(Math.round(from+(to-from)*(1-(1-k)**3))); if(k<1) requestAnimationFrame(step); }; requestAnimationFrame(step); } }
  for(const r of o.rows||[]){ const n=$(`[data-wkr="${CSS.escape(r.id)}"]`,root); if(!n) continue;
    if(n.dataset.s!==r.state){ n.dataset.s=r.state; $('.wk-m',n).innerHTML=wkMark(r.state); if(r.state==='run') n.scrollIntoView({block:'nearest'}); }
    wkText($('.wk-rs',n),r.sub||''); wkText($('.v',n),r.value||''); }
}

/* What a busy status line says: its words, and a count or percentage only if it holds one. */
function wkRead(html){
  const d=document.createElement('template'); d.innerHTML=html; $$('.spin,a,button',d.content).forEach(n=>n.remove());
  let title=d.content.textContent.replace(/\s+/g,' ').trim(), pct=null, count='', m;
  if((m=/([\d.]+)\s*%/.exec(title))){ pct=+m[1]; count=`${Math.round(pct)}%`; title=title.replace(m[0],''); }
  else if((m=/([\d,]+) of ([\d,]+)( [a-z]+)?/.exec(title))){ const n=+m[1].replace(/,/g,''), all=+m[2].replace(/,/g,'');
    // "Saving 2 of 5" is on the second one; "Converting · 2 of 5 files" has finished two.
    if(all>1) pct=(/^(Saving|Reading)/.test(title)&&!/·/.test(title)?n-1:n)/all*100;
    count=all>1?m[0]:''; title=title.replace(m[0],''); }
  title=title.replace(/\s*·\s*(?=…|$)/,'').replace(/\s+…/,'…').trim()||'Working…';
  return {title:count&&!title.endsWith('…')?title+'…':title,pct,count};
}
/* The card goes above the bar and what it works on steps back, so nothing under it can be changed meanwhile. */
function wkPlace(a,tool,editor){
  if(!a.isConnected||!tool.contains(a)) ($('#tresult',tool)||tool).append(a);
  const ab=$('#abar'); if(!editor&&getComputedStyle(ab).position==='sticky') a.style.bottom=`${ab.offsetHeight-18}px`; // above the bar
  if(!editor) for(const n of $$(':scope>:not(.dk-l),:scope>.dk-l>*',tool)) if(!n.contains(a)&&!n.dataset.wkoff&&!n.inert){ n.inert=true; n.dataset.wkoff='1'; }
}
const wkFree=root=>$$('[data-wkoff]',root||document).forEach(n=>{ n.inert=false; delete n.dataset.wkoff; });
function wkSync(status,cls,due){
  clearTimeout(WK.wait);
  const v=$('#v-tool'), tool=v&&v.firstElementChild, key=st.spec&&st.spec.id; if(!tool||!key||st.view!=='tool'||tstate(st.spec).work) return; // engineWork draws its own card
  const EDITOR='.pcx-ed,.screenshot-editor', editor=!!$('#win.editing')||tool.matches(EDITOR)||!!$(EDITOR,tool);
  if(/class="spin/.test(status||'')){
    WK.fail=null; if($('.job,.wkv,.wk:not(.auto)',tool)) return;
    const left=WK_SHOW_AFTER-(performance.now()-(WK.at[key]??=performance.now()));
    if(!due&&left>0){ WK.wait=setTimeout(()=>{ if(st.spec&&st.spec.id===key) wkSync(status,cls,true); },left); return; }
    const o={key,...wkRead(status)}; let a=WK.auto&&WK.auto.dataset.wk===key?WK.auto:null;
    if(!a){ const d=document.createElement('template'); d.innerHTML=workCard(o).trim(); a=WK.auto=d.content.firstElementChild; a.classList.add('auto'); } else workSet(a,o);
    a.classList.toggle('float',editor); // choosing a file can turn the page into an editor
    const slot=$('.fi-loading',tool);
    if(slot) slot.replaceWith(a);
    wkPlace(a,tool,editor);
    $('#status').classList.toggle('wk-said',!editor); // the card says it; the bar keeps its Cancel
    a.getAnimations({subtree:true}).forEach(x=>{ if(x.animationName==='wk-move'||x.animationName==='wk-turn') x.startTime=0; }); // a redraw does not restart the movement
    requestAnimationFrame(()=>{ if(a.isConnected) WK.rect=a.getBoundingClientRect(); });
    return;
  }
  const a=WK.auto, ran=wkRan(key), text=(()=>{ const d=document.createElement('template'); d.innerHTML=status||''; return d.content.textContent.trim(); })();
  if(a){ WK.auto=null; if(a.isConnected) a.remove(); wkFree();
    if(a.dataset.wk===key&&cls==='bad'&&text&&!editor) WK.fail={key,text};
    else if(a.dataset.wk===key&&ran>300) wkSettle(tool,WK.rect); }
  if(WK.fail&&(WK.fail.key!==key||WK.fail.text!==text)) WK.fail=null;
  // The reason takes the card's place, unless the page already says it itself.
  if(WK.fail&&!tool.textContent.includes(WK.fail.text)) ($('#tresult',tool)||tool).insertAdjacentHTML('beforeend',`<div class="errline wk-fail" role="alert">${ico('info')}<span>${esc(WK.fail.text)}</span></div>`);
  if(!$('.wk',tool)) delete WK.at[key];
}
/* The result comes in from where the card was, and its tick draws itself. */
function wkSettle(tool,from){
  const r=$('.rcard',tool); if(!r||RM.matches) return; const to=r.getBoundingClientRect(), dy=from?Math.max(-140,Math.min(140,from.top-to.top)):8;
  r.classList.remove('rise'); r.animate([{opacity:0,transform:`translateY(${dy}px)`},{opacity:1,transform:'none'}],{duration:360,easing:EASE_OUT});
}
/* ── Work the engine counts and can stop (officekit/engines/engine_work.py) ──
   w=engineWork(title,changed): send its requests with w.fetch, press Cancel with w.stop(), and always w.end().
   `changed` runs when there is something new to show. Nothing shows for the first 300 ms, so a quick job stays still. */
const EW_POLL=250, EW_UNITS={page:['page','pages'],sheet:['sheet','sheets'],file:['file','files'],image:['image','images']};
function ewCount(s){
  if(!s||!s.total) return {pct:null,count:''};
  if(s.unit==='percent') return {pct:s.done,count:`${s.done}%`};
  return s.total<2?{pct:null,count:''}:{pct:s.done/s.total*100,count:`${s.done.toLocaleString('en-US')} of ${s.total.toLocaleString('en-US')} ${(EW_UNITS[s.unit]||['',''])[1]}`.trim()};
}
function engineWork(title,changed){
  let id='', now=null, over=false, poll=0;
  const url=x=>OfficeKitApi.url(`/api/running-work/${id}${x}`), ask=()=>id&&window.fetch(url('/cancellations'),{method:'POST'}).catch(()=>{});
  const read=async()=>{
    const asked=id; try{ const r=asked&&await window.fetch(url(''),{cache:'no-store'}), s=r&&r.ok?await r.json():null;
      if(over) return; if(s&&asked===id&&typeof s.step==='string'){ now=s; if(w.stopping&&s.state==='running') ask(); if(w.shown) changed(); } }catch(_){ /* the request itself says what went wrong */ }
    if(!over) poll=setTimeout(read,EW_POLL);
  };
  const stopped=()=>{ w.stopped=true; return Object.assign(Error('Stopped. Nothing was saved.'),{stopped:true}); };
  const w={shown:false,stopping:false,stopped:false,since:Date.now(),
    now:()=>now,
    view:()=>({title:w.stopping?'Stopping…':title,step:w.stopping?'Finishing the current step. Nothing will be saved.':now?now.step:'',...ewCount(now)}),
    fetch:async(u,i={})=>{ if(w.stopping) throw stopped();
      id=crypto.randomUUID(); now=null; let r;
      try{ r=await window.fetch(u,{...i,headers:{...Object.fromEntries(new Headers(i.headers)),'X-OfficeKit-Work':id}}); }finally{ id=''; }
      if(w.stopping) throw stopped(); return r; },
    stop(){ if(w.stopping||over) return; w.stopping=true; ask(); changed(); },
    end(){ over=true; clearTimeout(poll); clearTimeout(show); }};
  poll=setTimeout(read,150); const show=setTimeout(()=>{ w.shown=true; changed(); },WK_SHOW_AFTER);
  return w;
}
/* Its card, in the page and kept up to date; workRunClear when it is over. */
function workRunDraw(w,key,tool){
  if(!w.shown||!tool) return; const o={key,since:w.since,...w.view()}, res=$('#tresult',tool); let a=$('.wk.run',tool);
  if(!a){ if(res) res.replaceChildren(); const d=document.createElement('template'); d.innerHTML=workCard(o).trim(); a=d.content.firstElementChild; a.classList.add('auto','run'); }
  workSet(a,o); wkPlace(a,tool,false);
}
function workRunClear(tool){ const a=tool&&$('.wk.run',tool), box=a&&a.getBoundingClientRect(); if(a) a.remove(); if(tool) wkFree(tool); return box; }
const ownBar_wk=ownBar, bar_wk=bar;
ownBar=function(status,btns,cls){ const r=ownBar_wk.apply(this,arguments); wkSync(status,cls); return r; };
bar=function(spec){ const r=bar_wk.apply(this,arguments), s=$('#status'); if(spec&&!(spec.custom&&BESPOKE[spec.custom]&&!tstate(spec).generic)) wkSync(tstate(spec).busy?`<span class="spin"></span>${esc(busyLabel(spec.action||'Working'))}`:s.innerHTML,s.classList.contains('bad')?'bad':''); return r; };
setInterval(()=>{ for(const key in WK.at){ const n=$$('[data-wk]').find(x=>x.dataset.wk===key), ms=wkRan(key);
  if(n){ if(ms>=WK_TIME_AFTER) wkText($('.wk-e',n),wkTime(ms)); if(n===WK.auto) WK.rect=n.getBoundingClientRect(); }
  else if(st.view==='tool'&&st.spec&&st.spec.id===key) delete WK.at[key]; } },500);
