/* ── Charts that answer when pointed at (owner, 2026-12-21): one readout for every graph in the app. A mark carries its
   numbers in data-tip, first line the title, then "label<tab>value" lines. A live graph works its own out from the point
   under the hand. The arrow keys do the same as the pointer. ── */
const nlNum=s=>{ const t=String(s??'').replace(/[−–]/g,'-').replace(/[^\d.,-]/g,''), m=/[.,](\d{1,2})$/.exec(t); return Number(t.slice(0,m?m.index:undefined).replace(/[.,]/g,'')+(m?'.'+m[1]:'')); };
const nlAgo=s=>s<2?'Now':s<60?`${Math.round(s)} seconds ago`:`${Math.floor(s/60)} min ${Math.round(s%60)} s ago`;
const NL_EVERY=()=>OfficeKitData.source==='real'?2:1; // seconds between two readings on a live graph
const gb=(n,of)=>`${n.toFixed(1)} GB${of?`, ${Math.round(n/of*100)}%`:''}`;
/* The live graphs: how many readings, and what one of them says. */
const NL_LIVE={
  'd-cpug':()=>[M.cpuH,i=>[['CPU',`${Math.round(M.cpuH[i])}%`]]],
  'sm-cpug':()=>{ const h=OfficeKitData.source==='real'&&typeof SO!=='undefined'?SO.cpuH:M.cpuH; return [h,i=>[['CPU',`${Math.round(h[i])}%`]]]; },
  'd-netg':()=>[M.downH,i=>[['Down',fmtRate(M.downH[i])],['Up',M.upH[i]==null?'—':fmtRate(M.upH[i])]]]
};
const NL_PARTS={
  'd-memb':()=>[['Apps',M.app],['Wired, kept by macOS',M.wired],['Compressed',M.comp]].map(([n,v])=>[n,gb(v,M.memTot)]),
  'd-diskb':()=>M.disk.sys==null?[['Used',gb(M.disk.tot-M.disk.free,M.disk.tot)]]:[['macOS',M.disk.sys],['Apps',M.disk.apps],['Documents',M.disk.docs],['Other',M.disk.other]].map(([n,v])=>[n,gb(v,M.disk.tot)])
};
const NL_MARK='[data-tip],.bar>i,.dv-chart :is(rect,circle),.treemap>*';
/* What a mark says. A chart drawn elsewhere names its marks with a title; that moves here so only one readout shows. */
function tipOf(el){
  if(el.dataset.tip) return el.dataset.tip;
  const box=el.parentElement, own=NL_PARTS[box.id]&&NL_PARTS[box.id]()[[...box.children].filter(x=>x.tagName==='I').indexOf(el)]; if(own) return `${own[0]}\nUses\t${own[1]}`;
  const kid=el.querySelector(':scope>title'), t=el.getAttribute('title')||kid&&kid.textContent||''; if(!t) return '';
  el.removeAttribute('title'); if(kid) kid.remove();
  const m=/^(.*?)(?: · |: )(.*)$/.exec(t); return el.dataset.tip=m?`${m[1]}\n\t${m[2]}`:t;
}
const nlTip=(()=>{
  let on=null;
  const box=()=>{ let b=$('#nl-tip'); if(!b){ b=document.createElement('div'); b.id='nl-tip'; b.className='nl-tip'; b.setAttribute('role','status'); $('#win').append(b); } return b; };
  function show(text,x,y,mark){
    const [h,...rows]=text.split('\n'), b=box(), html=`<b>${esc(h)}</b>${rows.map(r=>{ const [k,v]=r.split('\t'); return `<span>${k?`<i>${esc(k)}</i>`:''}<em>${esc(v??'')}</em></span>`; }).join('')}`;
    if(b._h!==html){ b.innerHTML=html; b._h=html; }
    const w=$('#win').getBoundingClientRect(), bw=b.offsetWidth, bh=b.offsetHeight, fresh=!b.classList.contains('on');
    const left=Math.max(10,Math.min(w.width-bw-10,x-w.left-bw/2)), above=y-w.top-bh-12, top=above<10?y-w.top+22:above;
    if(fresh) b.style.transition='opacity .12s'; b.style.transform=`translate(${Math.round(left)}px,${Math.round(top)}px)`; if(fresh){ b.offsetHeight; b.style.transition=''; }
    b.classList.add('on'); if(on!==mark){ if(on) on.classList.remove('at'); if(mark) mark.classList.add('at'); on=mark; }
  }
  function hide(){ const b=$('#nl-tip'); if(b) b.classList.remove('on'); if(on) on.classList.remove('at'); on=null; $$('.nl-at').forEach(x=>x.remove()); }
  return {show,hide};
})();
/* A share bar is a few pixels tall: pointing just above or below it counts. Between two bars, the one on the left answers,
   so the readout never blinks on its way across. */
function nearBar(e){
  if(e.target.matches('.nl-bars')) return [...e.target.querySelectorAll('[data-tip]')].filter(i=>i.getBoundingClientRect().left<=e.clientX).pop();
  const b=[...(e.target.closest('.tile,.card')||document.createElement('i')).querySelectorAll('.bar')].find(b=>{ const r=b.getBoundingClientRect(); return Math.abs(e.clientY-(r.top+r.height/2))<14; });
  return b&&[...b.children].find(i=>{ const r=i.getBoundingClientRect(); return e.clientX>=r.left&&e.clientX<r.right; });
}
function tipMark(el,x){ const t=tipOf(el); if(!t) return nlTip.hide(); const r=(el.querySelector('u')||el).getBoundingClientRect(), box=el.getBoundingClientRect(); nlTip.show(t,x??box.left+box.width/2,r.top,el); }
/* A live graph: a line and the numbers at the reading nearest the hand. */
function tipLive(svg,x){
  const src=NL_LIVE[svg.id]; if(!src) return; const [h,say]=src(); if(h.length<2) return nlTip.hide();
  const r=svg.getBoundingClientRect(), i=Math.max(0,Math.min(h.length-1,Math.round((x-r.left)/r.width*(h.length-1)))), at=i/(h.length-1);
  const host=svg.parentElement; host.style.position='relative'; let l=$('.nl-at',host); if(!l){ $$('.nl-at').forEach(z=>z.remove()); l=document.createElement('i'); l.className='nl-at'; host.append(l); }
  const hr=host.getBoundingClientRect(); l.style.left=r.left-hr.left+at*r.width+'px'; l.style.top=r.top-hr.top+'px'; l.style.height=r.height+'px';
  nlTip.show([nlAgo((h.length-1-i)*NL_EVERY()),...say(i).map(p=>p.join('\t'))].join('\n'),r.left+at*r.width,r.top);
}
{ let live=null;
  document.addEventListener('pointermove',e=>{ if(!e.target.closest) return;
    const s=e.target.closest('svg.spark')||(e.target.closest('.chart')&&$('svg.spark',e.target.closest('.chart')));
    if(s&&NL_LIVE[s.id]){ live={s,x:e.clientX}; tipLive(s,e.clientX); return; }
    live=null; const m=e.target.closest(NL_MARK)||nearBar(e); if(m) tipMark(m,m.closest('.nl-bars,.nl-line')?undefined:e.clientX); else if(!(document.activeElement&&document.activeElement.matches('.nl-keys'))) nlTip.hide(); });
  document.addEventListener('scroll',()=>nlTip.hide(),true); document.addEventListener('pointerleave',()=>{ live=null; nlTip.hide(); }); document.addEventListener('click',()=>nlTip.hide());
  /* The reading under a still hand keeps moving with the graph. */
  const pd=paintDash; paintDash=function(){ pd(); if(live&&live.s.isConnected) tipLive(live.s,live.x); };
  document.addEventListener('focusin',e=>{ if(e.target.matches&&e.target.matches('.nl-keys:focus-visible')) nlKeys(e.target,0); });
  document.addEventListener('focusout',e=>{ if(e.target.matches&&e.target.matches('.nl-keys')) nlTip.hide(); });
  document.addEventListener('keydown',e=>{ const c=e.target.closest&&e.target.closest('.nl-keys'), d={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1,Home:-1e4,End:1e4}[e.key]; if(!c||!d) return; e.preventDefault(); nlKeys(c,d); });
}
function nlKeys(c,d){ const all=$$('[data-tip]',c), i=Math.max(0,Math.min(all.length-1,(d?+c.dataset.at||0:0)+d)); c.dataset.at=i; if(all[i]) tipMark(all[i]); }

/* ── a calculator's picture, made from the answer the engine gave: nothing here works a sum out again except the
   break-even lines, which are the two straight lines the inputs describe. ── */
const nlLegend=xs=>`<div class="nl-leg">${xs.map(([n,c])=>`<span><i class="${c}"></i>${esc(n)}</span>`).join('')}</div>`;
/* Columns of one or two stacked parts: [{t, a, b, rows}] */
function nlBars(cols,names,label){
  const top=Math.max(...cols.map(c=>c.a+c.b),1e-9), pc=n=>(Math.max(0,n)/top*100).toFixed(2), at=Math.floor((cols.length-1)/2);
  const end=c=>`<span style="min-width:${(100/cols.length).toFixed(2)}%;text-align:center">${esc(c.t)}</span>`; // each name under its own column
  return `<div class="nl-chart"><div class="nl-bars nl-keys${cols.length>40?' thin':''}" tabindex="0" role="group" aria-label="${esc(label)}. Use the arrow keys to read each one.">${cols.map(c=>`<i data-tip="${esc([c.t,...c.rows.map(r=>r.join('\t'))].join('\n'))}"><u style="height:${pc(c.b)}%"></u><s style="height:${pc(c.a)}%"></s></i>`).join('')}</div>
    <div class="nl-axis">${end(cols[0])}${cols.length>2?`<span style="position:absolute;left:${((at+.5)/cols.length*100).toFixed(2)}%;transform:translateX(-50%)">${esc(cols[at].t)}</span>`:''}${cols.length>1?end(cols.at(-1)):''}</div>${nlLegend([[names[0],'a'],[names[1],'b']])}</div>`;
}
/* Speech Coach: filler words in each of the last sessions, the number on its column. */
function nlTrend(xs){
  const top=Math.max(...xs.map(x=>x.rate),1), n=xs.length, f=x=>x.rate.toFixed(1);
  return `<h2>Filler words per 100 words, last ${n} sessions</h2><div class="nl-chart nl-trend"><div class="nl-bars nl-keys" tabindex="0" role="group" aria-label="Filler words per 100 words in each session, from ${f(xs[0])} to ${f(xs[n-1])}. Use the arrow keys to read each one.">${xs.map((x,i)=>`<i data-tip="${esc(`${i===n-1?'Latest session':x.when||`Session ${i+1}`}\nFiller words\t${f(x)} per 100`)}"><em>${f(x)}</em><s style="height:calc((100% - 22px)*${(x.rate/top).toFixed(3)})"></s></i>`).join('')}</div>
    <div class="nl-axis"><span>${esc(xs[0].when||'Oldest')}</span><span>Latest</span></div></div>`;
}
/* One total and what it is made of. */
function nlSplit(parts,label){
  const all=parts.reduce((s,p)=>s+Math.max(0,p.n),0); if(!(all>0)||parts.some(p=>!Number.isFinite(p.n)||p.n<0)) return '';
  return `<div class="nl-chart"><div class="nl-split nl-keys" tabindex="0" role="group" aria-label="${esc(label)}. Use the arrow keys to read each part.">${parts.map((p,i)=>`<i class="${'abc'[i]}" style="flex-grow:${(p.n/all*1000).toFixed(1)}" data-tip="${esc(`${p.t}\nAmount\t${p.v}\nShare\t${(p.n/all*100).toFixed(1)}%`)}"></i>`).join('')}</div>${nlLegend(parts.map((p,i)=>[p.t,'abc'[i]]))}</div>`;
}
const nlF=n=>money(n);
function nlEven(v,units){
  const f=+v.fixed, p=+v.price, c=+v.cost, end=units*2; if(!(end>0)||![f,p,c].every(Number.isFinite)) return '';
  const top=Math.max(p*end,f+c*end), X=u=>u/end*600, Y=n=>220-n/top*212, steps=Math.min(40,end), pts=Array.from({length:steps+1},(_,i)=>Math.round(end*i/steps));
  return `<div class="nl-chart"><div class="nl-line nl-keys" tabindex="0" role="group" aria-label="Money in and money out by units sold. Use the arrow keys to read along the lines."><svg viewBox="0 0 600 220" preserveAspectRatio="none" aria-hidden="true"><path class="z" d="M${X(units)} ${Y(p*units)}L600 ${Y(p*end)}L600 ${Y(f+c*end)}Z"/><path class="lb" d="M0 ${Y(f)}L600 ${Y(f+c*end)}"/><path class="la" d="M0 220L600 ${Y(p*end)}"/></svg><div class="hit">${pts.map(u=>{ const g=p*u-f-c*u; return `<i data-tip="${esc(`${u.toLocaleString()} sold\nMoney in\t${nlF(p*u)}\nMoney out\t${nlF(f+c*u)}\n${g<0?'Loss':'Profit'}\t${nlF(Math.abs(g))}`)}"></i>`; }).join('')}</div><b class="pt" style="left:50%;top:${(Y(p*units)/220*100).toFixed(1)}%"></b></div>
    <div class="nl-axis"><span>None sold</span><span>${units.toLocaleString()} sold</span><span>${end.toLocaleString()} sold</span></div>${nlLegend([['Money in','a'],['Money out','c']])}</div>`;
}
function calcPicture(spec,ts){
  const r=ts.result, v=ts.values, t=r&&r.table; if(!r||r.kind!=='kv') return '';
  const item=re=>{ const x=(r.items||[]).find(i=>re.test(i[0])); return x?{v:String(x[1]),n:nlNum(x[1])}:null; }, part=(t,x)=>x&&{t,n:x.n,v:x.v}, val=(t,n)=>({t,n:+n,v:nlF(+n)});
  if(t&&t.rows&&t.rows.length){
    const col=n=>t.columns.findIndex(c=>n.test(c)), rows=t.rows;
    if(spec.id==='loan_emi'){ const P=col(/principal/i), I=col(/interest/i), L=col(/remaining|balance/i), by=rows.length>60?12:1, cols=[];
      for(let i=0;i<rows.length;i+=by){ const xs=rows.slice(i,i+by), a=xs.reduce((s,x)=>s+nlNum(x[P]),0), b=xs.reduce((s,x)=>s+nlNum(x[I]),0);
        cols.push({t:by>1?`Year ${i/12+1}`:`Month ${i+1}`,a,b,rows:[['Loan paid back',by>1?money(a):xs[0][P]],['Interest',by>1?money(b):xs[0][I]],['Still to pay',xs.at(-1)[L]]]}); }
      return nlBars(cols,['Loan paid back','Interest'],'What each payment covers'); }
    if(spec.id==='compound_interest'){ const N=col(/invested/i), I=col(/interest/i), B=col(/balance/i);
      return nlBars(rows.map(x=>({t:x[0],a:nlNum(x[N]),b:Math.max(0,nlNum(x[I])),rows:[['You put in',x[N]],['Interest earned',x[I]],['Balance',x[B]]]})),['You put in','Interest earned'],'How the balance grows'); }
    if(spec.id==='depreciation'){ const D=col(/^depreciation/i), B=col(/book/i), all=+v.cost;
      return nlBars(rows.map(x=>({t:`Year ${x[0]}`,a:nlNum(x[B]),b:Math.max(0,all-nlNum(x[B])),rows:[['Worth',x[B]],['Written off this year',x[D]],['Written off so far',nlF(all-nlNum(x[B]))]]})),['Still worth','Written off'],'Value left each year'); }
  }
  const P=(...xs)=>xs.every(Boolean)?nlSplit(xs,'What the total is made of'):'';
  if(spec.id==='vat_salestax') return P(part('Before tax',item(/^net/i)),part('Tax',item(/^tax/i)));
  if(spec.id==='simple_interest') return P(val('Starting amount',v.principal),part('Interest',item(/interest/i)));
  if(spec.id==='margin_markup') return P(val('Cost',v.cost),part('Profit',item(/^profit/i)));
  if(spec.id==='break_even'){ const u=item(/units/i); return u?nlEven(v,u.n):''; }
  if(spec.id==='everyday_percentages') return P(part('You pay',item(/after discount|sale price/i)),part('You save',item(/saving|save/i)));
  if(spec.id==='freelance_rate'){ const g=item(/gross annual/i); return g?P(val('You keep',v.target),val('Tax',g.n-v.target-v.expenses),val('Expenses',v.expenses)):''; }
  return '';
}
