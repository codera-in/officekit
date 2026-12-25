{
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
let s='home',lic='free',shown='',t=document.documentElement.dataset.theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');
const view=$('#view');
const fit=()=>{const q=getComputedStyle(view),w=view.clientWidth-parseFloat(q.paddingLeft)-parseFloat(q.paddingRight);view.style.setProperty('--k',Math.max(.5,Math.min(1.12,w/1240)))};
const host=$('.s-files .win'),sheet=[$('.scrim',host),$('.sheet2',host)],say=[...sheet[1].querySelectorAll('h1,h1+p')],merge=say.map(x=>x.textContent),again=[$('[data-ask]',host),$('.sheet2 [data-buy]',host)],price=again.map(x=>x.textContent);
let from='files',buying=false;
const spot=id=>{ const c=$(`[data-id="${id}"]`); if(!c) return; c.scrollIntoView({block:'nearest'}); c.classList.remove('spot'); c.offsetWidth; c.classList.add('spot'); };
const words=q=>q.toLowerCase().split(/\s+/).filter(w=>w&&!['a','an','the','my','to','make','it','in','into','of','for'].includes(w));
const match=q=>{const w=words(q);return w.length?FIND.filter(a=>w.every(x=>a.k.includes(x))):[]};
/* ⌘K: the window eases back while the panel rises in (the motion the current app has) */
const wrap=$('.palwrap'),pin=$('[data-q]',wrap),res=$('#res'); let hits=[],sel=0;
const still=matchMedia('(prefers-reduced-motion: reduce)');
const mark=(i,jump)=>{ sel=Math.max(0,Math.min(hits.length-1,i)); const rs=$$('.res',res),b=rs[sel],hl=$('.hl',res); rs.forEach((x,k)=>x.setAttribute('aria-selected',k===sel)); hl.hidden=!b; if(!b) return;
  if(jump) hl.style.transition='none'; hl.style.transform=`translateY(${b.offsetTop}px)`; hl.style.height=b.offsetHeight+'px'; if(jump){ hl.offsetHeight; hl.style.transition=''; } b.scrollIntoView({block:'nearest'}); };
const START=['Merge PDFs','Speech to text','Loan payments','Edit an image','Convert a spreadsheet','Clean up storage'];
const paint=()=>{ const q=pin.value,on=words(q).length; hits=on?match(q).slice(0,30):START.map(n=>FIND.find(a=>a.n===n)).filter(Boolean);
  const l=document.createElement('p'),hl=document.createElement('i'); l.className='rl'; l.textContent=on?(hits.length?hits.length+(hits.length===1?' result':' results'):'No tool matches that. Try fewer words.'):'Start here'; hl.className='hl';
  res.replaceChildren(l,hl,...hits.map((h,i)=>{ const b=document.createElement('a'),t=document.createElement('span'),n=document.createElement('b'),w=document.createElement('span'),k=document.createElement('em'); b.href='#'; b.className='res'; b.setAttribute('role','option'); b.dataset.go=h.g; b.dataset.i=i; const a=document.createElement('i'); a.className='art'; a.append($(`[data-id="${h.d}"] svg`).cloneNode(true)); b.append(a); n.textContent=h.n; w.textContent=h.w; k.textContent=h.f||lic!=='free'?'':'Needs a key'; t.append(n,w); b.append(t,k); return b; }));
  res.scrollTop=0; const last=res.lastElementChild; res.style.height=Math.min(348,last.offsetTop+last.offsetHeight+6)+'px'; mark(0,1); };
const pal=q=>{ wrap.hidden=false; pin.value=q||''; paint(); wrap.offsetHeight; wrap.classList.add('on'); view.classList.add('staged'); pin.focus({preventScroll:true}); };
const unpal=now=>{ if(wrap.hidden) return; wrap.classList.remove('on'); view.classList.remove('staged'); pin.blur(); clearTimeout(unpal.t); unpal.t=setTimeout(()=>{ if(!wrap.classList.contains('on')) wrap.hidden=true; },now?0:300); };
pin.addEventListener('input',paint);
res.addEventListener('pointermove',e=>{ const b=e.target.closest('.res'); if(b&&+b.dataset.i!==sel) mark(+b.dataset.i); });
/* the marker in the side list slides to the chosen group */
const slide=()=>{ const a=$('.frame.on .jump .on'),m=$('.frame.on .jump .mk'); if(a&&a.offsetHeight){ m.style.height=a.offsetHeight+'px'; m.style.transform=`translateY(${a.offsetTop}px)`; } };
const done=()=>{ $('.frame.on .done').hidden=false; };
const show=()=>{ if(lic!==shown){ shown=lic; $(`[data-jump="${lic==='free'?'Text & tables':'PDF'}"]`).click(); }
  if(s==='first'&&lic==='free') s='home'; const h=lic==='free'?'homefree':'home',over=s==='act'&&lic==='free',look=over?from:s==='act'?'files':s,on=look==='search'||look==='home'?h:look; sheet.forEach(x=>{ x.hidden=!over; $(`.s-${on} .win`).append(x); }); if(!over) buying=false; view.toggleAttribute('data-buying',buying); again.forEach((x,i)=>x.textContent=buying?['Page closed?','Open it again'][i]:price[i]); say.forEach((x,i)=>x.textContent=buying?['Finish in your browser','The buy page has opened there. Your key arrives by email right after you pay.'][i]:from==='files'?merge[i]:['Activate OfficeKit','Every tool opens as soon as you activate.'][i]); $('[data-go]',sheet[1]).dataset.go=from; view.dataset.lic=lic; $$('#lic button').forEach(b=>b.setAttribute('aria-selected',b.dataset.l===lic)); $('[data-s=act]').hidden=lic!=='free'; $('[data-s=first]').hidden=lic==='free'; $$('.done').forEach(d=>d.hidden=true); $$('.frame').forEach(f=>f.classList.toggle('on',f.dataset.scr===on)); if(s==='search') pal('make smaller'); else unpal();
  $$('#scrs button').forEach(b=>b.setAttribute('aria-selected',b.dataset.s===s)); $$('#theme button').forEach(b=>b.setAttribute('aria-selected',b.dataset.t===t)); view.dataset.look=t; slide(); if(on==='homefree'&&!over) sweep(); };
document.addEventListener('click',e=>{ if(e.target.closest('a[href="#"]')) e.preventDefault(); const b=e.target.closest('[data-buy],[data-f],[data-stop],[data-l],[data-run],[data-activate],[data-s],[data-t],[data-jump],[data-go],[data-pal],.dim'); if(!b||e.target.closest('input')) return; const x=b.dataset; if('pal' in x){ pal(); return; } if('f' in x){ view.toggleAttribute('data-full',!!x.f); $$('#size button').forEach(q=>q.setAttribute('aria-selected',q===b)); return; } if('stop' in x){ stopped=true; tock(); return; } if(b.matches('.dim')){ if(s==='search'){ s='home'; show(); } else unpal(); return; } if(s!=='act') from=x.s||s==='pick'||s==='empty'||s==='more'?'files':s==='search'?'home':s;
  if('buy' in x){ s='act'; buying=true; } else if(x.l) lic=x.l; else if('activate' in x){ lic='full'; s=from==='home'?'first':from; show(); if(from==='files') done(); return; } else if('run' in x){ if(lic==='free') s='act'; else { done(); return; } }
  else if(x.s) s=x.s; else if(x.t) t=x.t; else if(x.go&&x.go.startsWith('settings:')){ s='settings'; show(); $(`.s-settings [data-jump^="${x.go.slice(9)}"]`).click(); return; } else if(x.go==='money'||x.go&&x.go.startsWith('tools:')){ const [g,id]=x.go==='money'?['Money & numbers']:x.go.slice(6).split('#'); s='tools'; show(); if($('.s-tools [data-sec]:not([hidden])').dataset.sec!==g) $(`[data-jump="${g}"]`).click(); if(id) spot(id); return; } else if(x.go) s=x.go;
  else { const f=b.closest('.frame'); $$('[data-jump]',f).forEach(a=>a.classList.toggle('on',a===b)); $$('[data-sec]',f).forEach(g=>g.hidden=g.dataset.sec!==x.jump); $('.wall',f).scrollTop=0; slide(); return; }
  show(); });
/* Home without a key: the line follows the hand; picking a job sweeps it once */
const play=$('.play'),line=$('input',play),cutter=$('.cut',play); let v=100,goal=100,vel=0,last=0,loop=0,held=false;
const at=n=>{ const w=play.clientWidth; cutter.style.transform=`translate3d(${w*n/100}px,0,0)`; $$('.aft',play).forEach(a=>{ if(!a.parentNode.hidden) a.style.clipPath=`inset(0 0 0 ${n}%)`; }); };
/* damped spring, stiff while held so the line stays under the pointer */
const tick=n=>{ const dt=Math.min(.032,(n-last)/1000||.016); last=n; const k=held?900:play.classList.contains('used')?170:34,c=2*Math.sqrt(k); for(let i=0;i<4;i++){ vel+=(k*(goal-v)-c*vel)*dt/4; v+=vel*dt/4; } v=Math.max(0,Math.min(100,v));
  if(Math.abs(goal-v)<.02&&Math.abs(vel)<.05){ v=goal; vel=0; loop=0; at(v); return; } at(v); loop=requestAnimationFrame(tick); };
const run=()=>{ if(still.matches){ v=goal; vel=0; at(v); return; } if(!loop){ last=performance.now(); loop=requestAnimationFrame(tick); } };
const sweep=()=>{ play.classList.remove('used'); held=false; v=100; vel=0; at(100); goal=+$('[data-pick].on').dataset.end; line.value=goal; clearTimeout(sweep.t); sweep.t=setTimeout(run,still.matches?0:260); };
const where=e=>{ const r=play.getBoundingClientRect(); return Math.max(0,Math.min(100,(e.clientX-r.left)/r.width*100)); }; let lx=0,lt=0,speed=0;
play.addEventListener('pointerdown',e=>{ if(e.button) return; clearTimeout(sweep.t); play.setPointerCapture(e.pointerId); play.classList.add('used','held'); held=true; goal=lx=where(e); lt=e.timeStamp; speed=0; run(); line.focus({preventScroll:true}); e.preventDefault(); });
play.addEventListener('pointermove',e=>{ if(!held) return; const x=where(e),dt=e.timeStamp-lt; if(dt>0){ speed=.6*speed+.4*(x-lx)/dt; lx=x; lt=e.timeStamp; } goal=x; run(); });
const let_go=e=>{ if(!held) return; held=false; play.classList.remove('held'); if(e.timeStamp-lt<60) goal=Math.max(0,Math.min(100,goal+speed*45)); line.value=goal; run(); };
play.addEventListener('pointerup',let_go); play.addEventListener('pointercancel',let_go);
line.addEventListener('input',()=>{ play.classList.add('used'); goal=+line.value; run(); });
const picks=$$('[data-pick]'); picks.forEach(a=>a.addEventListener('click',()=>{ picks.forEach(b=>{ b.classList.toggle('on',a===b); b.setAttribute('aria-selected',a===b); }); $$('[data-sc]').forEach(x=>x.hidden=x.dataset.sc!==a.dataset.pick); sweep(); }));
document.addEventListener('keydown',e=>{ const open=!wrap.hidden&&wrap.classList.contains('on');
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){ e.preventDefault(); open?unpal():pal(); return; } if(!open||e.isComposing) return;
  if(e.key==='Escape'){ e.preventDefault(); if(s==='search'){ s='home'; show(); } else unpal(); } else if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); mark(sel+(e.key==='ArrowDown'?1:-1)); } else if(e.key==='Enter'){ e.preventDefault(); const b=$$('.res',res)[sel]; b&&b.click(); } else if(e.key==='Tab') e.preventDefault(); });
/* the loan sum */
const c=$('.calc'),o=k=>$(`[data-o=${k}]`,c),num=k=>Number($(`[data-n=${k}]`,c).value.replace(/[,\s]/g,'')),inr=n=>'₹'+Math.round(n).toLocaleString('en-IN');
const loan=()=>{ const p=num('p'),r=num('r')/1200,n=num('y')*12,ok=p>0&&r>=0&&r<=1/12&&n>=12&&n<=480&&Number.isInteger(n); $('.bad',c).textContent=ok?'':'Enter an amount above 0, interest from 0 to 100 and 1 to 40 whole years.'; if(!ok) return;
  const m=r?p*r/(1-(1+r)**-n):p/n; o('emi').textContent=inr(m); o('int').textContent=inr(m*n-p); o('tot').textContent=inr(m*n); o('end').textContent=n; let b=p,h=''; for(let y=0;y<n/12;y++){ let i=0; for(let k=0;k<12;k++){ i+=b*r; b-=m-b*r; } h+=`<i><u style="height:${(i/(m*12)*100).toFixed(1)}%"></u><s></s></i>`; } o('bars').innerHTML=h; };
c.addEventListener('input',loan); loan();
const sort=$('.sort'),gap=18,ease='transform .34s cubic-bezier(.22,1,.36,1)'; let dg=null;
const names=fs=>{ const side=$('.s-files .files'); (fs||$$('figure',sort)).map(f=>$(`a[data-n="${f.dataset.n}"]`,side)).reduceRight((n,a)=>{ side.insertBefore(a,n); return a; },$('.grow',side)); };
const flip=(els,change)=>{ const was=els.map(x=>x.offsetTop); change(); if(still.matches) return; els.forEach((x,i)=>{ const y=was[i]-x.offsetTop; if(!y) return; x.style.transition='none'; x.style.transform=`translateY(${y}px)`; x.offsetHeight; x.style.transition=ease; x.style.transform=''; }); };
const sync=fs=>flip($$('.s-files .files>a'),()=>names(fs));
sort.addEventListener('pointerdown',e=>{ const f=e.target.closest('figure'); if(!f||e.button||dg) return; const all=$$('figure',sort); all.forEach(x=>{ x.style.transition='none'; x.style.transform=''; });
  dg={f,all,from:all.indexOf(f),to:all.indexOf(f),y0:e.clientY,k:sort.getBoundingClientRect().width/sort.offsetWidth,tops:all.map(x=>x.offsetTop),hs:all.map(x=>x.offsetHeight)}; sort.setPointerCapture(e.pointerId); f.classList.add('lift'); sort.classList.add('busy'); e.preventDefault(); f.focus({preventScroll:true}); });
sort.addEventListener('pointermove',e=>{ if(!dg) return; const {f,all,from,tops,hs}=dg,n=all.length-1,y=(e.clientY-dg.y0)/dg.k,lo=tops[0]-tops[from],hi=tops[n]+hs[n]-tops[from]-hs[from],soft=y<lo?lo-(lo-y)*.25:y>hi?hi+(y-hi)*.25:y; dg.y=soft; f.style.transform=`translateY(${soft}px)`;
  const mid=tops[from]+soft+hs[from]/2; let to=from; all.forEach((x,i)=>{ const c=tops[i]+hs[i]/2; if(i<from&&mid<c+hs[from]/4) to=Math.min(to,i); if(i>from&&mid>c-hs[from]/4) to=Math.max(to,i); }); if(to===dg.to) return; dg.to=to; const now=all.filter(x=>x!==f); now.splice(to,0,f); sync(now);
  all.forEach((x,i)=>{ if(x===f) return; x.style.transition=ease; x.style.transform=i>from&&i<=to?`translateY(${-hs[from]-gap}px)`:i<from&&i>=to?`translateY(${hs[from]+gap}px)`:''; }); });
const drop=()=>{ if(!dg) return; const {f,all,from,to,hs}=dg; dg=null; let y=0; for(let i=Math.min(from,to);i<=Math.max(from,to);i++) if(i!==from) y+=(to>from?1:-1)*(hs[i]+gap); f.style.transition='transform .38s cubic-bezier(.2,1.12,.32,1)'; f.style.transform=`translateY(${y}px)`; f.classList.remove('lift');
  const end=()=>{ all.forEach(x=>{ x.style.transition='none'; x.style.transform=''; }); if(to!==from) all[to][to>from?'after':'before'](f); sort.classList.remove('busy'); f.focus({preventScroll:true}); sync(); }; still.matches?end():setTimeout(end,380); };
sort.addEventListener('pointerup',drop); sort.addEventListener('pointercancel',drop); sort.addEventListener('click',e=>e.preventDefault());
sort.addEventListener('keydown',e=>{ const f=e.target.closest('figure'),up=e.key==='ArrowUp',n=f&&(up?f.previousElementSibling:f.nextElementSibling); if(!up&&e.key!=='ArrowDown'||!f) return; e.preventDefault(); if(!n||sort.classList.contains('busy')) return; flip($$('figure',sort),()=>n[up?'before':'after'](f)); f.focus({preventScroll:true}); sync(); });
/* the sample job moves on while you look */
let n48=18,stopped=false; const tock=()=>{ $$('[data-live]').forEach(x=>x.textContent=stopped?`Stopped at ${n48} of 48`:n48<48?`${n48} of 48`:'48 of 48, done'); $$('[data-bar]').forEach(x=>x.style.width=n48/48*100+'%'); $$('[data-stop]').forEach(x=>x.hidden=stopped||n48>47); };
setInterval(()=>{ if(stopped||n48>47||!$('.frame.on [data-live]')||lic==='free') return; n48++; tock(); },1400);
const ro=new ResizeObserver(()=>requestAnimationFrame(()=>{ fit(); at(v); slide(); })); ro.observe(view); fit(); show();
}
