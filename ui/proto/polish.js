/* ── Polish: fields that know their type, copy feedback, notifications,
   running-job motion and the theme reveal. Loads after the parity files, before main.js. ── */
Object.assign(I,{
  bheart:'<path d="M12 20s-7.5-4.6-7.5-10.2A4.2 4.2 0 0 1 12 7.3a4.2 4.2 0 0 1 7.5 2.5C19.5 15.4 12 20 12 20z"/>',
  cycle:'<path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',
  bt:'<path d="M7 7l10 10-5 5V2l5 5L7 17"/>',
  headphones:'<path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="7" rx="1.5"/><rect x="17" y="14" width="4" height="7" rx="1.5"/>',
  mouse:'<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v4"/>',
  fan:'<circle cx="12" cy="12" r="2"/><path d="M12 10c0-4 1-7 4-7 2 0 2 3-1 5M14 12c4 0 7 1 7 4 0 2-3 2-5-1M12 14c0 4-1 7-4 7-2 0-2-3 1-5M10 12c-4 0-7-1-7-4 0-2 3-2 5 1"/>',
  bell:'<path d="M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  eyeoff:'<path d="m3 3 18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  pages:'<rect x="7" y="3" width="12" height="15" rx="2"/><path d="M5 7v12a2 2 0 0 0 2 2h9"/>',
  spark:'<path d="M12 3.5 13.6 9 19 10.5 13.6 12 12 17.5 10.4 12 5 10.5 10.4 9z"/><path d="M18.5 16.5l.6 1.9 1.9.6-1.9.6-.6 1.9-.6-1.9-1.9-.6 1.9-.6z"/>'
});

/* Preferences shown in Settings › General › Notifications. */
const PREF={mac:'always' /* always · bg · never */};


/* ── Copy feedback: the control itself dissolves into a tick (and “Copied” when it fits) for 2 s. ── */
let lastPress=null;
document.addEventListener('pointerdown',e=>{ const el=e.target.closest&&e.target.closest('button,a,[role=button],.row-act,[data-copy],[data-crcopy]'); lastPress=el?{el,t:performance.now()}:null; },true);
document.addEventListener('keydown',e=>{ if(e.key==='Enter'||e.key===' '){ const el=document.activeElement; if(el&&el.matches&&el.matches('button,a,[role=button]')) lastPress={el,t:performance.now()}; } },true);
const isCopyEl=el=>el.id==='b-copy'||el.hasAttribute('data-copy')||/^\s*copy\b/i.test(el.textContent||'')||/\bcopy\b/i.test(el.getAttribute('aria-label')||el.title||'');
function copyMorph(el,label='Copied',quiet=false,ms=2000){
  if(el._cm){ clearTimeout(el._cm.t); }
  else{
    const w=el.offsetWidth, html=el.innerHTML;
    el._cm={html,w,label,at:performance.now(),place:dzPlace()}; el.style.width=w+'px'; el.classList.add('cm-on');
    el.innerHTML=`<span class="cm-stack"><span class="cm-a">${html}</span><span class="cm-b">${ico('check')}<span class="cm-t">${label}</span></span></span>`;
    const a=$('.cm-a',el), b=$('.cm-b',el), room=el.clientWidth-14;
    if(!el.textContent.replace(label,'').trim()||b.scrollWidth>room) $('.cm-t',b).remove();
    if(!RM.matches&&!quiet){ a.animate([{opacity:1,filter:'blur(0)',transform:'none'},{opacity:0,filter:'blur(3px)',transform:'scale(.9)'}],{duration:150,easing:'ease-in',fill:'forwards'});
      b.animate([{opacity:0,filter:'blur(3px)',transform:'scale(.9)'},{opacity:1,filter:'blur(0)',transform:'none'}],{duration:220,delay:90,easing:EASE_OUT,fill:'backwards'}); }
    else a.style.opacity=0;
    el.classList.add('copied');
  }
  el._cm.t=setTimeout(()=>{
    const a=$('.cm-a',el), b=$('.cm-b',el), done=()=>{ if(!el._cm) return; el.innerHTML=el._cm.html; el.style.width=''; el.classList.remove('copied','cm-on'); el._cm=null; };
    if(!a||!b||RM.matches) return done();
    el.classList.remove('copied');
    b.animate([{opacity:1,filter:'blur(0)'},{opacity:0,filter:'blur(3px)',transform:'scale(.9)'}],{duration:150,easing:'ease-in',fill:'forwards'});
    a.animate([{opacity:0,filter:'blur(3px)',transform:'scale(.9)'},{opacity:1,filter:'blur(0)',transform:'none'}],{duration:220,delay:80,easing:EASE_OUT,fill:'forwards'}).finished.then(done);
  },ms);
}

/* ── Done states: any action button (bar, sheet, row action) turns into what it did ("✓ Saved",
   "✓ Exported"…) for 2 s and then returns. A sheet's action shows it before the sheet closes, and the
   button that opened the sheet shows it after. Refusals ("Paste a token first") leave the button alone. ── */
const ACTION_EL='.btn,.row-act,#abar button,.acts button,[data-copy],.ok-hacts button,.icon-btn';
const DONE_RE=/\b(copied|saved|exported|downloaded|added|applied|sent|created|merged|compressed|converted|freed|moved|cleaned|recorded|renamed|signed|encrypted|unlocked|removed|deleted|cleared|reset|pasted|inserted|updated|paid|scheduled|pinned|restored|imported|shared|printed|rotated|extracted|joined|protected|stamped|numbered|cropped|resized|redacted|masked|activated|deactivated|started|stopped|emailed|attached|reported|submitted)\b/i;
const NOT_DONE=/(first\b|can[’']t|cannot|couldn[’']t|could not|failed|unable|try again|nothing to|isn[’']t|not available|needs? |requires? |too (big|large|long)|no [a-z]+ (to|selected|found))/i;
const DONE_VERB={copy:'Copied',download:'Saved',save:'Saved',export:'Exported',send:'Sent',email:'Sent',add:'Added',apply:'Applied',record:'Recorded',create:'Created',share:'Shared',print:'Sent',insert:'Inserted',import:'Imported',delete:'Deleted',remove:'Removed',clear:'Cleared',reset:'Reset',pay:'Paid',schedule:'Scheduled',rename:'Renamed',move:'Moved',update:'Updated',merge:'Merged',compress:'Compressed',convert:'Converted',protect:'Protected',sign:'Signed',report:'Reported',submit:'Sent',restore:'Restored',pin:'Pinned',paste:'Pasted'};
function doneWord(el,msg){
  const w=(el.textContent||el.getAttribute('aria-label')||'').trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z]/g,'');
  if(DONE_VERB[w]) return DONE_VERB[w];
  const m=String(msg||'').match(DONE_RE); return m?m[1][0].toUpperCase()+m[1].slice(1).toLowerCase():'Done';
}
let sheetOpener=null;
const sheet_done=sheet;
sheet=function(){ const p=lastPress, sh=$('#sheet'); if(!sh.classList.contains('on')) sheetOpener=p&&performance.now()-p.t<900&&!sh.contains(p.el)&&p.el.matches(ACTION_EL)?p.el:null; clearTimeout(sh._closeT); sh._closing=false; return sheet_done.apply(this,arguments); }; // a new sheet is never closed by the last one's "✓ Saved" timer
const closeSheet_done=closeSheet;
closeSheet=function(){
  const p=lastPress, sh=$('#sheet'), el=p&&p.el;
  const act=el&&performance.now()-p.t<900&&sh.contains(el)&&el.matches('.acts .btn')&&!/^(cancel|close|not now|back|keep|no\b|done)/i.test(el.textContent.trim())&&el.dataset.act!=='close'&&!el.hasAttribute('data-work'); // data-work: the work only starts now, so no "✓ Deleted" yet
  if(act&&!sh._closing){
    const lbl=doneWord(el), op=sheetOpener; sh._closing=true; copyMorph(el,lbl);
    sh._closeT=setTimeout(()=>{ sh._closing=false; if(sh.classList.contains('on')) closeSheet_done(); if(op&&op.isConnected&&op.offsetParent) copyMorph(op,lbl); sheetOpener=null; },RM.matches?0:700);
    return;
  }
  if(sh._closing) return;
  return closeSheet_done.apply(this,arguments);
};
function sampleClip(text){
  const t=document.createElement('textarea'), was=document.activeElement; t.value=text; t.readOnly=true; t.style.cssText='position:fixed;top:0;opacity:0'; document.body.append(t); t.select(); const ok=document.execCommand('copy'); t.remove(); if(was&&was.focus) was.focus({preventScroll:true});
  if(!ok&&navigator.clipboard) navigator.clipboard.writeText(text).catch(()=>{});
}
/* The sample's copy: what the pressed control stands for, put on the clipboard while the press still counts. */
function sampleCopy(el,msg){
  if(/image|screenshot|picture/i.test(msg)) return;
  const d=el.dataset, said=n=>{ if(!n) return ''; return (n.matches('table')?[...n.rows].map(r=>[...r.cells].map(x=>x.innerText.trim()).join('\t')).join('\n'):n.value??n.innerText.split('\n').filter(l=>!/^(Copy|Copied)$/.test(l.trim())).join('\n')).trim(); };
  let text=d.pccopy||d.val||d.crcopy||(/^Copied [A-Z][A-Za-z]*: (.+)$/.exec(msg)||[])[1]||'';
  if(!text&&!el.closest('#abar')){ const row=el.closest('tr,.li,.row,.kv>*,.fld,.card'); if(row){ const c=[...row.children].filter(x=>!x.contains(el)&&x.textContent.trim()); text=said(c.at(-1)); } }
  const v=$('#scroll>.view.on'), seen=s=>$$(s,v).filter(e=>e.offsetParent&&said(e)&&!/^(Generate|Choose|Paste) /.test(said(e))).at(-1);
  if(!text&&v) text=said(seen('.pw')||seen('#tresult .rcard, #tresult')||seen('pre,.out,textarea[readonly]')||seen('table')||seen('textarea')||seen('.tool')||v);
  if(!text) return;
  sampleClip(text);
}
const toast0=toast;
toast=function(msg){
  if(OfficeKitData.source!=='real'&&lastPress&&performance.now()-lastPress.t<900&&/\bcopied\b/i.test(msg)&&!NOT_DONE.test(msg)) sampleCopy(lastPress.el,msg);
  const p=lastPress, fresh=p&&performance.now()-p.t<900&&p.el.isConnected;
  if(/^Copied\b/.test(msg)||/\bcopied\b/i.test(msg)&&!NOT_DONE.test(msg)){ if(fresh&&(isCopyEl(p.el)||p.el.matches(ACTION_EL))){ copyMorph(p.el,'Copied'); return; } }
  else if(fresh&&p.el.matches(ACTION_EL)&&!NOT_DONE.test(msg)&&DONE_RE.test(msg)) copyMorph(p.el,doneWord(p.el,msg));
  else if(/^(Saved|Exported|Created|Merged|Compressed|Converted|Freed|Moved|Cleaned|Recorded|Renamed|Signed|Encrypted|Unlocked)\b/.test(msg)){ notify({title:msg,tool:st.tool&&st.tool.id,banner:false}); }
  toast0(msg); $('#toast').classList.toggle('plain',NOT_DONE.test(msg)||!DONE_RE.test(msg)); // the tick is for things that were done
};

/* ── Notifications: a bell list in the window, and macOS banners ── */
const NOTES=[];
const agoTxt=ms=>ms<45e3?'now':ms<36e5?`${Math.round(ms/6e4)} min ago`:`${Math.round(ms/36e5)} h ago`;
function bellPaint(){
  const b=$('#bellbtn'); if(!b) return; const n=NOTES.filter(x=>!x.read).length;
  b.querySelector('.bdot').hidden=!n; b.setAttribute('aria-label',n?`Notifications, ${n} new`:'Notifications');
  const m=$('#bellmenu'); if(m&&m.classList.contains('on')) bellList();
}
function bellList(){
  const m=$('#bellmenu');
  m.innerHTML=`<div class="nh"><b>Notifications</b>${NOTES.length?'<a class="link" data-nclear>Clear</a>':''}</div>`+
    (NOTES.length?NOTES.map(n=>`<div class="nitem${n.bad?' bad':''}${n.read?'':' new'}"><span class="nic">${ico(n.icon||'check')}</span><div><b>${esc(n.title)}</b>${n.body?`<span>${esc(n.body)}</span>`:''}<span class="nt">${agoTxt(Date.now()-n.at)}${n.tool&&BYID[n.tool]?` · <a class="link acc" data-tool="${n.tool}">Open</a>`:''}</span></div></div>`).join('')
    :`<div class="nempty">${ico('bell')}<b>Nothing yet</b><span>When a job finishes it shows up here, and as a macOS notification.</span></div>`);
}
function macBanner(n){
  // While the window shows, it is a card in the page under the top bar; only a closed window gets the macOS look.
  const win=$('#win'), inside=!!win&&!win.classList.contains('away'), host=inside?win:$('#mac'); if(!host) return;
  let stack=$('#nbstack'); if(!stack){ stack=document.createElement('div'); stack.id='nbstack'; } if(stack.parentNode!==host){ stack.innerHTML=''; host.appendChild(stack); }
  const b=document.createElement('div'); b.className='nb'+(n.bad?' bad':''); b.setAttribute('role','status');
  b.innerHTML=`<svg class="nb-app" viewBox="0 0 1024 1024" aria-hidden="true"><use href="#icon"/></svg><div class="nb-tx"><div class="nb-top"><span>OfficeKit</span><span>now</span></div><b>${esc(n.title)}</b>${n.body?`<span>${esc(n.body)}</span>`:''}</div>`;
  if(inside){ b.classList.add('in'); b.innerHTML=`<span class="nb-ic">${ico(n.icon||'check')}</span><div class="nb-tx"><b>${esc(n.title)}</b>${n.body?`<span>${esc(n.bad?n.body:n.body.split(' · ')[0])}</span>`:''}</div><button class="nb-x" aria-label="Dismiss">${ico('x')}</button>`; }
  b.dataset.tool=n.tool||''; stack.prepend(b);
  [...stack.children].slice(3).forEach(x=>x.remove());
  if(!RM.matches) b.animate([{transform:'translateX(calc(100% + 24px))',opacity:.4},{transform:'translateX(-6px)',opacity:1,offset:.75},{transform:'none',opacity:1}],{duration:520,easing:EASE_OUT});
  let hold=false; b.onmouseenter=()=>hold=true; b.onmouseleave=()=>{ hold=false; later(); };
  const gone=()=>{ if(hold||!b.isConnected) return; const a=RM.matches?null:b.animate([{transform:'none',opacity:1},{transform:'translateX(calc(100% + 24px))',opacity:0}],{duration:320,easing:'ease-in',fill:'forwards'}); a?a.finished.then(()=>b.remove()):b.remove(); };
  const later=()=>setTimeout(gone,5200); later();
  b.onclick=e=>{ b.remove(); if(e.target.closest('.nb-x')) return; if(n.tool&&BYID[n.tool]){ winAway(false); openTool(n.tool); } };
}
function inAppNote(n){
  const w=$('#win'); if(!w) return; let c=$('#inote'); if(!c){ c=document.createElement('div'); c.id='inote'; w.appendChild(c); }
  c.className='inote'+(n.bad?' bad':''); c.innerHTML=`<span class="nic">${ico(n.icon||'check')}</span><div><b>${esc(n.title)}</b>${n.body?`<span>${esc(n.body)}</span>`:''}</div>${n.tool&&BYID[n.tool]?`<a class="link acc" data-tool="${n.tool}">Open</a>`:''}`;
  c.classList.remove('on'); void c.offsetWidth; c.classList.add('on'); clearTimeout(c._t); c._t=setTimeout(()=>c.classList.remove('on'),4800);
}
function notify({title,body='',tool=null,icon,bad=false,banner=true,away=false}){
  const n={title,body,tool,icon:icon||(bad?'x':'check'),bad,at:Date.now(),read:false};
  NOTES.unshift(n); NOTES.splice(30); bellPaint();
  const hidden=$('#win')&&$('#win').classList.contains('away');
  // Looking at the tool: its page already says so, and the bell keeps it. Elsewhere in the window: one small card.
  if(!hidden&&!away) return;
  if(banner&&(PREF.mac==='always'||(PREF.mac==='bg'&&(hidden||away)))) macBanner(n);
  else if(away&&!hidden) inAppNote(n);
}

/* ── Running jobs: a job card with a small 3D file stack that acts out the work ── */
const jobOp=t=>{ const s=(t.id+' '+t.n).toLowerCase();
  if(/compress|shrink|optimi[sz]e/.test(s)) return 'compress';
  if(/merge|combine|join/.test(s)) return 'merge';
  if(/split|extract.*pages|burst/.test(s)) return 'split';
  if(/unlock|password remover|decrypt/.test(s)) return 'unlock';
  if(/protect|encrypt|restrict|lock/.test(s)) return 'lock';
  if(/ to |convert|export|render/.test(s)) return 'convert';
  return 'scan'; };
const JOB_VERB={compress:'Compressing',merge:'Merging',split:'Extracting from',unlock:'Unlocking',lock:'Protecting',convert:'Converting',scan:'Working on'};
const toExt=t=>{ const m=/ to ([A-Za-z0-9]+)/.exec(t.n); return m?m[1].toUpperCase().slice(0,4):'OUT'; };
const sizeOf=f=>{ const m=/([\d.,]+)\s*(KB|MB|GB)/i.exec(f.meta||''); return m?parseFloat(m[1].replace(',',''))*({KB:1/1024,MB:1,GB:1024}[m[2].toUpperCase()]):0; };
const fmtMB=v=>v>=1024?`${(v/1024).toFixed(2)} GB`:v>=1?`${v.toFixed(1)} MB`:`${Math.max(1,Math.round(v*1024))} KB`;
function jobStart(spec,t,ts){
  const el=$('#tresult'); if(!el) return {update(){},finish:async()=>{}};
  const op=jobOp(t), files=(ts.files.length?ts.files:[(spec.input||{}).sample||[]].flat().filter(f=>typeof f==='object')).slice(0,12);
  const list=files.length?files:[{name:BYID[t.id]?.n||'Job',meta:''}];
  const src=ext(list[0].name), dst=op==='convert'?toExt(t):src, before=list.reduce((a,f)=>a+sizeOf(f),0)||4.2;
  const title=op==='convert'?`Converting ${list.length>1?list.length+' files':esc(list[0].name)} to ${dst}`:`${JOB_VERB[op]} ${list.length>1?list.length+' files':esc(list[0].name)}`;
  const sheet=(cls,face)=>`<div class="jsheet ${cls}">${face}</div>`, lines='<i class="jl"></i><i class="jl"></i><i class="jl s"></i><i class="jl"></i><i class="jl s"></i>';
  el.innerHTML=`<div class="job" data-op="${op}" style="--p:0">
    <div class="jstage" aria-hidden="true"><div class="jrig">
      ${list.length>1||op==='merge'||op==='split'?sheet('j3',lines)+sheet('j2',lines):''}
      <div class="jsheet j1"><div class="jface front"><span class="ftype ${ftype(list[0].name)}">${src}</span>${lines}<i class="jscan"></i></div><div class="jface back"><span class="ftype ${ftype('x.'+dst.toLowerCase())}">${dst}</span>${lines}<i class="jscan"></i></div></div>
      <span class="jlock">${ico('lock')}</span><span class="jdone">${ico('check')}</span>
    </div><i class="jfloor"></i></div>
    <div class="jinfo">
      <div class="jh"><b>${title}</b><span class="mono jpct">0%</span></div>
      <div class="jbar"><i></i></div>
      ${op==='compress'?`<div class="jsize mono"><span class="jfrom">${fmtMB(before)}</span>${ico('chev')}<span class="jto">${fmtMB(before)}</span></div>`:''}
      <div class="jrows">${list.slice(0,4).map((f,i)=>`<div class="jrow" data-i="${i}"><span class="ftype ${ftype(f.name)}">${ext(f.name)}</span><span class="nm">${esc(f.name)}</span><span class="jst faint">Waiting</span><span class="jmini"><i></i></span></div>`).join('')}${list.length>4?`<div class="jmore faint">and ${list.length-4} more</div>`:''}</div>
      <div class="jfoot faint"><span class="jeta">Starting…</span> · on this Mac, nothing uploaded</div>
    </div></div>`;
  const job=$('.job',el), rows=$$('.jrow',el), n=rows.length, t0=performance.now();
  job.scrollIntoView({block:'nearest',behavior:RM.matches?'auto':'smooth'});
  if(!RM.matches) job.animate([{opacity:0,transform:'translateY(8px) scale(.985)'},{opacity:1,transform:'none'}],{duration:320,easing:EASE_OUT});
  return {
    // No figure from the engine: the bar moves, the time counts, and no percentage is claimed.
    wait(text){ job.classList.add('ind','go'); job.style.setProperty('--p',.45);
      const s=(performance.now()-t0)/1000; $('.jeta',job).textContent=s>=3?`${text||'Working…'} ${Math.floor(s)} s`:text||'Working…'; rows.forEach(r=>{ $('.jst',r).textContent=''; }); },
    update(p){
      job.classList.remove('ind');
      job.style.setProperty('--p',(p/100).toFixed(3)); job.classList.toggle('go',p>0); $('.jpct',job).textContent=p+'%'; $('.jbar i',job).style.transform=`scaleX(${p/100})`;
      if(op==='convert') job.classList.toggle('flip',p>=52);
      if(op==='compress') $('.jto',job).textContent=fmtMB(before*(1-.62*p/100));
      rows.forEach((r,i)=>{ const span=100/n, k=p>=100?1:Math.max(0,Math.min(1,(p-i*span)/span));
        r.querySelector('.jmini i').style.transform=`scaleX(${k})`;
        const s=r.querySelector('.jst'), want=k>=1?'done':k>0?'run':'wait';
        if(r.dataset.s!==want){ r.dataset.s=want; s.innerHTML=want==='done'?`${ico('check')}Done`:want==='run'?'':'Waiting'; }
        if(want==='run') s.textContent=Math.round(k*100)+'%'; });
      const el2=(performance.now()-t0)/1000, left=p>3?el2*(100-p)/p:null;
      $('.jeta',job).textContent=p>=100?'Finishing…':left===null?'Starting…':left<1?'Almost done':`About ${Math.ceil(left)} s left`;
    },
    async finish(){
      this.update(100); job.classList.add('fin');
      if(!RM.matches){ await sleep(560); await job.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-6px) scale(.99)'}],{duration:220,easing:'ease-in',fill:'forwards'}).finished; }
    }
  };
}
async function runAction(){
  const spec=st.spec, t=st.tool; if(!spec) return;
  if(BESPOKE_ACTION[spec.custom]&&!tstate(spec).generic) return BESPOKE_ACTION[spec.custom](spec);
  const ts=tstate(spec);
  if($('#b-act').disabled||ts.busy) return;
  if(!isFree(t)&&!gate(t.n,toolIcon(t),()=>{ openTool(t.id,true); runAction(); })) return;
  ts.busy=true; ts.pct=0; st.running=t.n; $('#actbadge').hidden=false; bar(spec);
  const job=jobStart(spec,t,ts), D=RM.matches?500:2600, t0=performance.now(), ease=k=>k<.5?4*k*k*k:1-Math.pow(-2*k+2,3)/2;
  await new Promise(res=>{ const step=now=>{ const k=Math.min(1,(now-t0)/D), p=Math.round(ease(k)*100);
    if(p!==ts.pct){ ts.pct=p; if(st.spec===spec&&st.view==='tool') job.wait(); }
    k<1?requestAnimationFrame(step):res(); }; requestAnimationFrame(step); });
  const here=()=>st.spec===spec&&st.view==='tool';
  if(here()) await job.finish();
  ts.busy=false; st.running=null; $('#actbadge').hidden=true;
  if(spec.compute){ try{ const text=spec.input.kind==='two-texts'?[ts.text,ts.text2]:ts.text; ts.result=spec.compute(coerce(spec,ts.values),text,ts.files.length?ts.files:spec.input.sample)||spec.result; ts.error=null; }catch(e){ ts.error=e.message; ts.result=null; } }
  else ts.result=spec.result;
  if(!ts.result&&!ts.error) ts.error=`${callOf(t)} could not run here. Nothing was made.`;
  ts.done=!ts.error; ts.took=((performance.now()-t0)/1000).toFixed(1);
  if(here()){ paintResult(spec); bar(spec); hydrate($('#v-tool')); const r=$('#tresult'); if(r&&!RM.matches) r.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:340,easing:EASE_OUT}); }
  const r=ts.result||{}, body=[r.title,r.meta].filter(Boolean).join(' · ');
  if(ts.error){ notify({title:`${t.n} couldn’t finish`,body:ts.error,tool:t.id,bad:true,away:!here()}); }
  else{ notify({title:`${t.n} finished`,body,tool:t.id,away:!here()}); }
}

/* Files arriving and leaving: the drop area becomes the list (and back), a new file settles in, a removed one slides out
   while the rest close up. The list itself changes at once, so a click during the motion is never lost. */
const redrawInput0=redrawInput;
redrawInput=function(spec){
  const host=$('#tinput'), live=!RM.matches&&host;
  const keyed=list=>{ const seen={}; return list.map(r=>{ const n=($('.fn b',r)||r).textContent; seen[n]=(seen[n]||0)+1; return [n+'|'+seen[n],r]; }); };
  const box0=live&&host.getBoundingClientRect(), old=new Map(live?keyed($$('.frow',host)).map(([k,r])=>[k,{r,b:r.getBoundingClientRect()}]):[]);
  redrawInput0(spec);
  const now=$('#tinput'); if(!live||!now) return;
  const box=now.getBoundingClientRect(), rows=keyed($$('.frow',now)), keys=new Set(rows.map(x=>x[0])), first=now.firstElementChild; let fresh=0, left=0;
  rows.forEach(([k,r])=>{ const was=old.get(k);
    if(was){ const dy=(was.b.top-box0.top)-(r.getBoundingClientRect().top-box.top); if(Math.abs(dy)>1) r.animate([{transform:`translateY(${dy}px)`},{transform:'none'}],{duration:320,delay:dy>0?140:0,easing:EASE_OUT,fill:'backwards'}); return; } // after the removed row has left
    const d=Math.min(fresh++,8)*55;
    r.animate([{opacity:0,transform:'translateY(-14px) scale(.97)'},{opacity:1,transform:'none'}],{duration:380,delay:d,easing:EASE_OUT,fill:'backwards'});
    const b=$('.ftype',r); if(b) b.animate([{transform:'scale(.4)',opacity:0},{transform:'scale(1.12)',opacity:1,offset:.6},{transform:'none',opacity:1}],{duration:440,delay:d+80,easing:EASE_OUT,fill:'backwards'});
    const fn=$('.fn',r); if(fn){ const bar=document.createElement('i'); bar.className='fread'; fn.appendChild(bar);
      bar.animate([{transform:'scaleX(0)',opacity:1},{transform:'scaleX(1)',opacity:1,offset:.8},{transform:'scaleX(1)',opacity:0}],{duration:680,delay:d+140,easing:'cubic-bezier(.4,0,.2,1)',fill:'both'}).finished.then(()=>bar.remove(),()=>{}); } });
  old.forEach(({r,b},k)=>{ if(keys.has(k)) return; left++;
    const g=document.createElement('div'); g.className='fghost'; g.inert=true; g.setAttribute('aria-hidden','true'); g.append(...r.cloneNode(true).childNodes); $$('button',g).forEach(x=>x.remove());
    Object.assign(g.style,{left:b.left-box0.left+'px',top:b.top-box0.top+'px',width:b.width+'px',height:b.height+'px'}); now.appendChild(g);
    const end=()=>g.remove(); g.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateX(36px) scale(.98)'}],{duration:240,easing:'cubic-bezier(.4,0,1,1)',fill:'forwards'}).finished.then(end,end); });
  const more=left&&$('.addmore',now); if(more) more.animate([{opacity:0},{opacity:1}],{duration:220,delay:240,fill:'backwards'});
  if(!(fresh||left)||!first) return;
  const grow=box0.height-box.height, h=first.offsetHeight;
  if(Math.abs(grow)>4&&h+grow>20) first.animate([{height:`${h+grow}px`,minHeight:'0',overflow:'hidden'},{height:`${h}px`,minHeight:'0',overflow:'hidden'}],{duration:360,easing:EASE_OUT});
  if(left&&!rows.length) [...first.children].forEach((c,i)=>c.animate([{opacity:0,transform:'translateY(8px)'},{opacity:1,transform:'none'}],{duration:320,delay:90+i*40,easing:EASE_OUT,fill:'backwards'}));
};

/* ── Theme: the new appearance spreads out from where you clicked, with a soft edge ── */
document.addEventListener('pointerdown',e=>{
  if(!(e.target.closest&&e.target.closest('#theme button,[data-ht]'))) return;
  const x=e.clientX, y=e.clientY, r=Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y))+80, s=document.documentElement.style;
  s.setProperty('--vx',x+'px'); s.setProperty('--vy',y+'px'); s.setProperty('--vmax',r+'px');
},true);

/* ── Fields that know what they hold ── */
function fieldKind(f,spec){
  const L=(f.label||'')+' '+f.id;
  if(f.type==='password'){ if(/confirm/i.test(L)) return 'confirm'; if(/protect|restrict|encrypt/i.test(spec.id)) return 'newpass'; return 'pass'; }
  if(f.type==='text'){
    if(/^(g\d+)?pages$/.test(f.id)) return 'pages'; if(/colou?r/i.test(L)) return 'hex'; if(f.id==='check') return 'checksum';
    if(f.id==='server') return 'ip'; if(/zone/i.test(f.id)&&f.id!=='zones') return 'tz'; if(f.id==='time') return 'time';
  }
  if(f.type==='number'&&f.min!==undefined&&f.max!==undefined) return 'num';
  return null;
}
const FX_ICON={newpass:'key',pass:'key',confirm:'key',pages:'pages',checksum:'shield',ip:'net',tz:'globe',time:'clock'};
/* Called from fieldsHTML for plain inputs. Returns null when the field needs nothing special. */
function fxField(f,spec,val,id,lbl,help,type,pre,unit){
  const k=fieldKind(f,spec); if(!k) return null;
  const attrs=`id="${id}" data-f="${f.id}" data-fk="${k}" type="${type}" value="${esc(val)}" ${f.min!==undefined?`min="${f.min}"`:''} ${f.max!==undefined?`max="${f.max}"`:''} ${f.step!==undefined?`step="${f.step}"`:type==='number'?'step="any"':''} placeholder="${esc(f.placeholder||'')}" spellcheck="false" autocomplete="${k==='newpass'||k==='confirm'?'new-password':'off'}"`;
  if(k==='num') return `<div class="fld fx" data-fk="num"><label for="${id}" class="fx-scrub" title="Drag sideways to change">${lbl}</label><div class="input">${pre}<input ${attrs}>${unit}</div>${help}<div class="fx-note" aria-live="polite"></div></div>`;
  const lead=k==='hex'?`<span class="fx-sw" style="--sw:${esc(val||'transparent')}"><input type="color" data-plwell aria-label="Choose ${lbl.toLowerCase()}" value="${/^#[0-9a-f]{6}$/i.test(val)?esc(val):'#000000'}"></span>`:`<span class="fx-lead">${ico(FX_ICON[k])}</span>`;
  const pw=k==='newpass'||k==='pass'||k==='confirm';
  const tail=pw?`<span class="fx-caps" hidden>⇪ Caps Lock</span><button type="button" class="fx-eye" data-eye aria-label="Show password" aria-pressed="false">${ico('eye')}</button>`:`<span class="fx-ok" hidden>${ico('check')}</span>`;
  return `<div class="fld fx" data-fk="${k}"><label for="${id}">${lbl}</label><div class="input fxi">${lead}<input ${attrs}>${tail}</div>${k==='newpass'?'<div class="fx-meter" aria-hidden="true"><i></i><i></i><i></i><i></i></div>':''}${k==='confirm'?'<div class="fx-match" aria-hidden="true"><i></i></div>':''}<div class="fx-note" aria-live="polite"></div>${help}</div>`;
}
function pwScore(p){
  if(!p) return {s:0,bits:0};
  let pool=0; if(/[a-z]/.test(p)) pool+=26; if(/[A-Z]/.test(p)) pool+=26; if(/\d/.test(p)) pool+=10; if(/[^A-Za-z0-9]/.test(p)) pool+=33;
  let bits=p.length*Math.log2(Math.max(pool,2)); const low=p.toLowerCase();
  if(/(password|passw0rd|qwerty|letmein|admin|welcome|iloveyou|123456|abc123|officekit)/.test(low)) bits=Math.min(bits,14);
  if(/(.)\1{2,}/.test(p)) bits-=12; if(/(0123|1234|2345|3456|4567|5678|6789|abcd|bcde|cdef|wxyz)/.test(low)) bits-=12;
  bits=Math.max(0,bits); return {s:p.length<8||bits<40?1:bits<60?2:bits<80?3:4,bits};
}
const guessTime=bits=>{ const s=Math.pow(2,bits)/2/1e10; if(s<1) return 'instantly'; if(s>=31536e5) return 'centuries';
  for(const [d,n] of [[31536e3,'year'],[2592e3,'month'],[86400,'day'],[3600,'hour'],[60,'minute'],[1,'second']]) if(s>=d){ const v=Math.round(s/d); return `${v} ${n}${v>1?'s':''}`; } };
const PW_WORDS='maple orbit crane harbor velvet lantern quartz meadow summit cobalt pepper falcon river ember tundra violet saddle copper marble willow thunder canyon pixel juniper oyster saffron glacier tango walnut nimbus'.split(' ');
const fxNote=(fld,html,cls='')=>{ const n=$('.fx-note',fld); if(!n) return; n.className='fx-note'+(cls?' '+cls:''); n.innerHTML=html; fld.classList.toggle('has-note',!!html); };
const fxState=(fld,s)=>{ fld.classList.toggle('ok',s==='ok'); fld.classList.toggle('bad',s==='bad'); const o=$('.fx-ok',fld); if(o) o.hidden=s!=='ok'; };
const pairOf=inp=>{ const all=$$('input[data-fk="newpass"],input[data-fk="pass"],input[data-fk="confirm"]',inp.closest('.fields')||document); const i=all.indexOf(inp); for(let j=i-1;j>=0;j--) if(all[j].dataset.fk!=='confirm') return all[j]; return null; };
function fxUpdate(inp,fromUser){
  const fld=inp.closest('.fx'); if(!fld) return; const k=inp.dataset.fk, v=inp.value;
  if(k==='newpass'){
    const {s,bits}=pwScore(v), m=$('.fx-meter',fld), prev=+(m.dataset.s||0);
    m.dataset.s=s; [...m.children].forEach((x,i)=>x.classList.toggle('on',i<s));
    if(s===4&&prev<4&&fromUser&&!RM.matches){ m.classList.remove('peak'); void m.offsetWidth; m.classList.add('peak'); }
    const tm=guessTime(bits);
    fxNote(fld,!v?`Use a passphrase of 4 or more words. <a class="link acc" data-suggest>${ico('spark')}Suggest one</a>`
      :v.length<8?`Too short · ${8-v.length} more character${8-v.length>1?'s':''}`
      :s===1?`Weak · could be guessed ${tm==='instantly'?'instantly':'in about '+tm}. <a class="link acc" data-suggest>${ico('spark')}Suggest one</a>`
      :s===2?`Fair · about ${tm} to guess. Another word or a symbol makes it much stronger.`
      :s===3?`Good · about ${tm} to guess`:`Strong · would take ${tm} to guess`,'pws s'+s);
    fxState(fld,s===4?'ok':null);
    const c=$$('input[data-fk="confirm"]',fld.closest('.fields')||document).find(x=>pairOf(x)===inp); if(c) fxUpdate(c);
  } else if(k==='confirm'){
    const p=pairOf(inp), want=p?p.value:'', bar=$('.fx-match i',fld), same=v&&v===want;
    bar.style.transform=`scaleX(${want?Math.min(1,v.length/want.length):0})`; fld.classList.toggle('match',!!same);
    const wrong=v&&!same&&v.length>=want.length;
    fxNote(fld,!v?'':same?`${ico('check')}Matches`:wrong?`Doesn’t match the password above`:'',same?'okt':wrong?'badt':'');
    fxState(fld,same?'ok':wrong?'bad':null);
    if(wrong&&fromUser&&!fld._shook&&!RM.matches){ fld._shook=true; $('.input',fld).animate([{transform:'none'},{transform:'translateX(-4px)'},{transform:'translateX(4px)'},{transform:'translateX(-2px)'},{transform:'none'}],{duration:280}); }
    if(!wrong) fld._shook=false;
  } else if(k==='pages'){
    if(!v.trim()){ fxNote(fld,'No pages chosen yet'); fxState(fld,null); return; }
    let n=0, bad=null; const chips=v.split(/[,\s]+/).filter(Boolean).map(tok=>{ const m=/^(\d+)(?:\s*[-–]\s*(\d+))?$/.exec(tok);
      if(!m||+m[1]<1){ bad=bad||`‘${esc(tok)}’ isn’t a page number`; return `<span class="fx-chip bad">${esc(tok)}</span>`; }
      const a=+m[1], b=m[2]?+m[2]:a; if(b<a){ bad=bad||`‘${esc(tok)}’ runs backwards`; return `<span class="fx-chip bad">${esc(tok)}</span>`; }
      n+=b-a+1; return `<span class="fx-chip">${a===b?a:a+'–'+b}</span>`; });
    fxNote(fld,chips.join('')+`<span class="fx-sum">${bad||`${n} page${n>1?'s':''}`}</span>`,bad?'badt':''); fxState(fld,bad?'bad':'ok');
  } else if(k==='hex'){
    const m=/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v.trim()), sw=$('.fx-sw',fld);
    if(m){ const h='#'+(m[1].length===3?m[1].split('').map(c=>c+c).join(''):m[1]).toUpperCase(); sw.style.setProperty('--sw',h); sw.classList.remove('bad'); fxNote(fld,''); fxState(fld,'ok'); }
    else{ sw.classList.toggle('bad',!!v.trim()); sw.style.setProperty('--sw','transparent'); fxNote(fld,v.trim()?'Use #RRGGBB, for example #4F46E5':'',v.trim()?'badt':''); fxState(fld,v.trim()?'bad':null); }
  } else if(k==='checksum'){
    const clean=v.replace(/\s+/g,'').toLowerCase(), spec=st.spec, ts=spec&&tstate(spec), r=(ts&&ts.result)||(spec&&spec.result)||{};
    const pairs=[]; const walk=(x,label)=>{ if(Array.isArray(x)){ if(x.length===2&&typeof x[1]==='string') pairs.push([String(x[0]),x[1]]); else x.forEach(y=>walk(y,label)); } else if(x&&typeof x==='object') Object.entries(x).forEach(([kk,y])=>walk(y,kk)); else if(typeof x==='string') pairs.push([label||'',x]); };
    walk(r); const hit=clean&&pairs.find(([,h])=>(h.match(/[0-9a-f]{32,}/gi)||[]).some(x=>x.toLowerCase()===clean));
    fxNote(fld,!clean?'':hit?`${ico('check')}Matches ${esc(hit[0]||'the hash')}`:clean.length>=32?`${ico('x')}Doesn’t match any hash above`:'',hit?'okt':clean.length>=32?'badt':'');
    fxState(fld,hit?'ok':clean.length>=32?'bad':null);
  } else if(k==='ip'){
    const ok=/^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(v)||(/^[0-9a-f:]+$/i.test(v)&&v.includes('::')||/^([0-9a-f]{1,4}:){7}[0-9a-f]{1,4}$/i.test(v));
    fxNote(fld,v&&!ok?'Not an IP address, for example 1.1.1.1':'',v&&!ok?'badt':''); fxState(fld,!v?null:ok?'ok':'bad');
  } else if(k==='tz'){
    let ok=false, now=''; if(v.trim()){ try{ now=new Date().toLocaleTimeString('en-GB',{timeZone:v.trim(),hour:'2-digit',minute:'2-digit'}); ok=true; }catch(e){} }
    fxNote(fld,!v.trim()?'':ok?`${ico('clock')}${now} there now`:'Unknown time zone. Try Europe/London',ok?'':'badt'); fxState(fld,!v.trim()?null:ok?'ok':'bad');
  } else if(k==='time'){
    const ok=/^([01]?\d|2[0-3]):[0-5]\d$/.test(v.trim()); fxNote(fld,v&&!ok?'Use 24-hour HH:MM, for example 09:30':'',v&&!ok?'badt':''); fxState(fld,!v?null:ok?'ok':'bad');
  } else if(k==='num'){
    const n=+v, lo=+inp.min, hi=+inp.max, out=v!==''&&(isNaN(n)||n<lo||n>hi);
    fxNote(fld,out?`Between ${lo.toLocaleString()} and ${hi.toLocaleString()}`:'',out?'badt':''); fxState(fld,out?'bad':null);
  }
}
function fxRefresh(root){ $$('input[data-fk]',root||document).forEach(x=>fxUpdate(x,false)); }
/* Suggest a passphrase: it types itself in, letters settling left to right. */
function fxSuggest(fld){
  const inp=$('input',fld), a=new Uint32Array(5); crypto.getRandomValues(a);
  const words=[0,1,2,3].map(i=>PW_WORDS[a[i]%PW_WORDS.length]); words[a[4]%4]=words[a[4]%4].replace(/^./,c=>c.toUpperCase());
  const pass=words.join('-')+'-'+(10+a[4]%90), conf=$$('input[data-fk="confirm"]',fld.closest('.fields')||document).find(x=>pairOf(x)===inp);
  [inp,conf].filter(Boolean).forEach(x=>{ x.type='text'; const eye=$('[data-eye]',x.closest('.fx')); if(eye){ eye.setAttribute('aria-pressed','true'); eye.innerHTML=ico('eyeoff'); } });
  const set=v=>[inp,conf].filter(Boolean).forEach(x=>{ x.value=v; x.dispatchEvent(new Event('input',{bubbles:true})); });
  if(RM.matches){ set(pass); return; }
  const chars='abcdefghijkmnopqrstuvwxyz23456789-', t0=performance.now(), D=620;
  const step=now=>{ const k=Math.min(1,(now-t0)/D), keep=Math.floor(k*pass.length);
    const v=pass.slice(0,keep)+[...pass.slice(keep)].map(()=>chars[Math.random()*chars.length|0]).join('');
    [inp,conf].filter(Boolean).forEach(x=>x.value=v); if(k<1) requestAnimationFrame(step); else{ set(pass); fxNote(fld,`Strong · ${guessTime(pwScore(pass).bits)} to guess. Save it somewhere safe; OfficeKit doesn’t keep it.`,'pws s4'); } };
  requestAnimationFrame(step);
}
document.addEventListener('input',e=>{ const x=e.target; if(x.dataset&&x.dataset.fk) fxUpdate(x,e.isTrusted); caretLight(x,true); },true);
document.addEventListener('click',e=>{
  const eye=e.target.closest&&e.target.closest('[data-eye]');
  if(eye){ const inp=$('input',eye.closest('.input')), show=inp.type==='password'; inp.type=show?'text':'password'; eye.setAttribute('aria-pressed',show); eye.setAttribute('aria-label',show?'Hide password':'Show password'); eye.innerHTML=ico(show?'eyeoff':'eye'); inp.focus(); return; }
  const sg=e.target.closest&&e.target.closest('[data-suggest]'); if(sg){ fxSuggest(sg.closest('.fx')); return; }
  if(e.target.closest&&e.target.closest('#bellbtn')){ const m=$('#bellmenu'), on=!m.classList.contains('on'); $('#helpmenu')&&$('#helpmenu').classList.remove('on'); m.classList.toggle('on',on); if(on){ bellList(); NOTES.forEach(n=>n.read=true); setTimeout(bellPaint,600); } return; }
  if(e.target.closest&&e.target.closest('[data-nclear]')){ NOTES.length=0; bellList(); bellPaint(); return; }
  if(!(e.target.closest&&e.target.closest('#bellmenu'))) { const m=$('#bellmenu'); if(m) m.classList.remove('on'); }
  else if(e.target.closest('[data-tool]')) $('#bellmenu').classList.remove('on');
},true);
const capsCheck=e=>{ const x=e.target; if(!(x.dataset&&/pass|confirm/.test(x.dataset.fk||''))||!e.getModifierState) return; const c=$('.fx-caps',x.closest('.input')); if(c) c.hidden=!e.getModifierState('CapsLock'); };
document.addEventListener('keydown',capsCheck,true); document.addEventListener('keyup',capsCheck,true);
document.addEventListener('focusout',e=>{ const x=e.target; if(x.dataset&&x.dataset.fk==='hex'&&/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(x.value.trim())){ const m=x.value.trim().replace('#',''); const h='#'+(m.length===3?m.split('').map(c=>c+c).join(''):m).toUpperCase(); if(h!==x.value){ x.value=h; x.dispatchEvent(new Event('input',{bubbles:true})); } }
  const c=x.closest&&x.closest('.input'); if(c) c.classList.remove('lit'); },true);
/* The caret light: a soft accent glow on the field’s lower edge that follows the caret. */
const caretCtx=document.createElement('canvas').getContext('2d');
function caretLight(x,typed){
  if(!(x&&x.tagName==='INPUT'&&/^(text|password|search|email|url)$/.test(x.type))) return; const box=x.closest('.input'); if(!box||box.classList.contains('sel')) return;
  const cs=getComputedStyle(x); caretCtx.font=`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const pos=x.selectionStart??x.value.length, txt=x.type==='password'?'•'.repeat(pos):x.value.slice(0,pos);
  const cx=Math.max(8,Math.min(box.clientWidth-8,x.offsetLeft+caretCtx.measureText(txt).width-x.scrollLeft));
  box.style.setProperty('--cx',cx+'px'); box.classList.add('lit');
  if(typed&&!RM.matches){ box.classList.remove('tick'); void box.offsetWidth; box.classList.add('tick'); }
}
['keyup','click','focusin','select'].forEach(ev=>document.addEventListener(ev,e=>caretLight(e.target,false),true));
document.addEventListener('selectionchange',()=>caretLight(document.activeElement,false));
/* Number fields: drag the label sideways to change the value, like a dial. */
document.addEventListener('pointerdown',e=>{
  const l=e.target.closest&&e.target.closest('.fx-scrub'); if(!l||e.button!==0) return;
  const inp=$('#'+l.htmlFor); if(!inp) return; const x0=e.clientX, v0=+inp.value||0, step=+inp.step||1, lo=+inp.min, hi=+inp.max; let moved=false;
  const mv=ev=>{ const dx=ev.clientX-x0; if(!moved&&Math.abs(dx)<3) return; moved=true; document.body.classList.add('scrubbing');
    const v=Math.max(lo,Math.min(hi,v0+Math.round(dx/4)*step)), s=String(+v.toFixed(6)); if(s!==inp.value){ inp.value=s; inp.dispatchEvent(new Event('input',{bubbles:true})); } };
  const up=()=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); document.body.classList.remove('scrubbing'); if(moved) l.addEventListener('click',ev=>ev.preventDefault(),{once:true,capture:true}); };
  addEventListener('pointermove',mv); addEventListener('pointerup',up);
});
/* Long text: word, character and line counts while you write. */
document.addEventListener('input',e=>{ const x=e.target; if(!(x.tagName==='TEXTAREA'&&x.classList.contains('ta'))||x.closest('.dv-ed')) return;
  let c=x.nextElementSibling; if(!(c&&c.classList.contains('fx-count'))){ c=document.createElement('div'); c.className='fx-count mono'; x.after(c); }
  const v=x.value, w=(v.match(/\S+/g)||[]).length, ln=v?v.split('\n').length:0;
  c.textContent=v?`${w.toLocaleString()} word${w===1?'':'s'} · ${v.length.toLocaleString()} characters${ln>1?` · ${ln} lines`:''}`:''; },true);
/* Keep notes right after any redraw of the fields. */
new MutationObserver(ms=>{ if(ms.some(m=>[...m.addedNodes].some(n=>n.nodeType===1&&(n.matches('[data-fk]')||n.querySelector&&n.querySelector('input[data-fk]'))))) fxRefresh($('#v-tool')); })
  .observe($('#v-tool'),{childList:true,subtree:true});

/* ── Settings › General › Notifications ── */
if(SET.general&&!SET.general.cards.some(c=>c[0]==='Notifications'))
  SET.general.cards.splice(2,0,['Notifications',[
    ['seg','macOS notifications','Finished jobs always appear under the bell in OfficeKit.',[['Always','data-mac="always"'],['When OfficeKit is in the background','data-mac="bg"'],['Never','data-mac="never"']],0]]]);
document.addEventListener('click',e=>{
  const s=e.target.closest&&e.target.closest('[data-mac]'); if(!s) return;
  PREF.mac=s.dataset.mac;
  document.querySelectorAll('[data-mac]').forEach(b=>b.setAttribute('aria-pressed',b===s));
},true);

/* Toolbar bell, next to Help. */
(()=>{ const h=$('#helpbtn'); if(!h||$('#bellbtn')) return;
  h.insertAdjacentHTML('beforebegin',`<button class="tbtn" id="bellbtn" aria-label="Notifications" aria-haspopup="true">${ico('bell')}<span class="bdot" hidden></span></button>`);
  ($('#helpmenu')||h).insertAdjacentHTML('afterend','<div class="bellmenu" id="bellmenu" role="dialog" aria-label="Notifications"></div>'); })();
new MutationObserver(()=>{
  $$('[data-mac]').forEach(b=>{ const on=b.dataset.mac===PREF.mac; if(b.getAttribute('aria-pressed')!==String(on)) b.setAttribute('aria-pressed',on); }); }).observe($('#v-settings'),{childList:true,subtree:true});

/* Icons on bar buttons where they say what happens at a glance: copy, download or save, open, delete. */
const BAR_IC=[[/^copy/i,'copy'],[/^(download|save)/i,'download'],[/^(open|show in finder|reveal)/i,'ext'],[/^(delete|remove|empty|move to trash)/i,'trash']];
const ownBar0=ownBar;
ownBar=function(status,btns,cls){ (btns||[]).forEach(x=>{ if(!x.ic&&x.l){ const m=BAR_IC.find(([re])=>re.test(x.l)); if(m) x.ic=m[1]; } }); return ownBar0(status,btns,cls); };
(()=>{ const c=$('#b-copy'); if(c&&!c.querySelector('svg')) c.innerHTML=ico('copy')+`<span>${c.textContent.trim()||'Copy'}</span>`; })();

/* ── Segmented controls and tabs: the selection slides to the new choice ──
   One pseudo-element per group, placed with CSS variables. Screens redraw their
   groups on click, so the last pressed group's old position is kept for 1.5 s and
   a redrawn group with the same labels starts from there. */
const GLIDE='.seg,.scenes,.panel .chips,.ttabs,.mb-tabs';
const glideKey=g=>(g.getAttribute('aria-label')||'')+'|'+[...g.children].map(b=>b.textContent.trim()).join('|');
const glideSel=g=>[...g.children].find(c=>c.matches('[aria-pressed=true],[aria-selected=true]'));
let glideFrom=null;
function glideSet(g,b,anim){
  const s=g.style;
  if(!anim) g.classList.add('glide-snap');
  s.setProperty('--gx',b.offsetLeft+'px'); s.setProperty('--gy',b.offsetTop+'px');
  s.setProperty('--gw',b.offsetWidth+'px'); s.setProperty('--gh',b.offsetHeight+'px');
  if(!anim){ g.offsetWidth; g.classList.toggle('glide-snap',false); }
}
function glide(g){
  const b=glideSel(g);
  if(!b){ g.classList.toggle('glides',false); return; }
  if(!b.offsetWidth) return;
  if(!g._glide){
    g._glide=1; g.classList.add('glides');
    const f=glideFrom&&glideFrom.key===glideKey(g)&&performance.now()-glideFrom.t<1500&&glideFrom.box;
    if(f){ glideSet(g,f,false); requestAnimationFrame(()=>glideSet(g,b,true)); return; }
    glideSet(g,b,false); return;
  }
  glideSet(g,b,true);
}
let glideRaf=0;
const glideAll=()=>{ glideRaf=0; document.querySelectorAll(GLIDE).forEach(glide); };
const glideSoon=()=>{ if(!glideRaf) glideRaf=requestAnimationFrame(glideAll); };
new MutationObserver(glideSoon).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-pressed','aria-selected','hidden']});
addEventListener('resize',glideSoon); if(document.fonts) document.fonts.ready.then(glideSoon); glideSoon();
document.addEventListener('pointerdown',e=>{
  const g=e.target.closest&&e.target.closest(GLIDE); if(!g) return;
  const b=glideSel(g); if(b) glideFrom={key:glideKey(g),t:performance.now(),box:{offsetLeft:b.offsetLeft,offsetTop:b.offsetTop,offsetWidth:b.offsetWidth,offsetHeight:b.offsetHeight}};
},true);

/* ── Sidebar Favorites: up to 6 starred tools, one click from anywhere; hidden when nothing is starred ── */
function sideFavs(){
  const box=$('#sidefavs'); if(!box) return;
  const ids=st.favs.filter(id=>BYID[id]), open=st.sfOpen!==false, cur=st.view==='tool'&&st.tool?st.tool.id:null;
  box.hidden=!ids.length; if(!ids.length){ box.innerHTML=''; return; }
  box.innerHTML=`<button type="button" class="navlabel sf-head" data-sf aria-expanded="${open}">Favorites${ico('chev')}</button>
    <div class="sf-body${open?' open':''}"><div>${ids.slice(0,6).map(id=>`<button class="ni sf-ni" data-tool="${id}"${id===cur?' aria-current="page"':''} title="${esc(BYID[id].n)}"><span class="sf-ic">${ico(toolIcon(BYID[id]))}</span><span class="sf-n">${esc(BYID[id].n)}</span></button>`).join('')}${ids.length>6?`<button class="ni sf-more" data-sf-more>All ${ids.length} favorites</button>`:''}</div></div>`;
}
const render_sf=render; render=function(){ const r=render_sf.apply(this,arguments); sideFavs(); return r; };
const show_sf=show; show=function(){ const r=show_sf.apply(this,arguments); sideFavs(); return r; };
document.addEventListener('click',e=>{
  const h=e.target.closest&&e.target.closest('[data-sf]');
  if(h){ st.sfOpen=!(st.sfOpen!==false); h.setAttribute('aria-expanded',st.sfOpen); h.nextElementSibling.classList.toggle('open',st.sfOpen); return; }
  if(e.target.closest&&e.target.closest('[data-sf-more]')){ st.tchip='Favorites'; st.tq=''; $('[data-nav="tools"]').click(); }
});
sideFavs();

/* ── Reveals: every <details> opens and closes with a smooth height change and a turning chevron ── */
document.addEventListener('click',e=>{
  const s=e.target.closest&&e.target.closest('summary'), d=s&&s.parentElement;
  if(!d||d.tagName!=='DETAILS'||s!==d.querySelector(':scope>summary')||RM.matches||!d.animate) return;
  if(e.target.closest('a,button,input,select')&&e.target.closest('a,button,input,select')!==s) return;
  e.preventDefault();
  if(d._anim){ d._anim.cancel(); d._anim=null; }
  const closing=d.open&&!d.classList.contains('dt-closing'), from=d.offsetHeight;
  let to;
  if(closing){ d.classList.add('dt-closing'); d.open=false; to=d.offsetHeight; d.open=true; }
  else { d.classList.toggle('dt-closing',false); d.open=true; to=d.offsetHeight; }
  d.style.overflow='clip'; // hidden could still be scrolled from code, which moves what is under the pointer
  const a=d._anim=d.animate({height:[from+'px',to+'px']},{duration:closing?220:300,easing:'cubic-bezier(.22,1,.36,1)'});
  a.onfinish=()=>{ d._anim=null; d.style.overflow=''; if(closing){ d.open=false; d.classList.toggle('dt-closing',false); } };
},true);

/* ── Reveals, everywhere: any click or option change that makes part of a screen grow or shrink
   (Options ▾, Show more, a switch that shows its settings, a mode that adds fields, a row that opens its detail,
   a tab with taller content) eases the surface to its new height, fades in what appeared and turns any ▾ arrow.
   Page changes, the action bar and controls with their own motion are left alone. ── */
const DZ_ROOTS='#scroll .view, #sheet, #drawer, #qc, #capcard, #setup';
const DZ_SKIP='summary,#abar,.ok-showall,.sf-head,.mbw-head,[aria-haspopup],[data-nav],[data-tool],[data-set],[data-drawer],#crumbs,#backbtn,.snav,#nav,input[type=text],input[type=search],input[type=number],textarea';
const DZ_BOX='.card,.scard,.ok-sec,.mbw-row,.fld,.fields';
const dzPath=(el,root)=>{ const p=[]; while(el&&el!==root){ if(!el.parentNode) return null; p.unshift([...el.parentNode.children].indexOf(el)); el=el.parentNode; } return el===root?p:null; };
const dzAt=(root,p)=>p.reduce((el,i)=>el&&el.children[i],root);
/* An element's own identity: tag, class and its own text (not its children's), so changed numbers elsewhere don't count. */
const dzSig=e=>{ let t=''; for(const n of e.childNodes) if(n.nodeType===3) t+=n.nodeValue; return e.tagName+'.'+(typeof e.className==='string'?e.className:'')+'|'+t.trim().slice(0,40); };
const dzPlace=()=>[st.view,st.tool&&st.tool.id,st.sset,st.cat].join('|');
function dzCaret(nt){
  const w=document.createTreeWalker(nt,NodeFilter.SHOW_TEXT); let n, last=null;
  while((n=w.nextNode())) if(/[▾▴]\s*$/.test(n.nodeValue)) last=n;
  if(!last) return;
  const up=/▴\s*$/.test(last.nodeValue), c=document.createElement('span');
  last.nodeValue=last.nodeValue.replace(/[▾▴]\s*$/,''); c.className='dz-car'; c.textContent='▾'; c.style.transform=up?'rotate(180deg)':'none';
  last.parentNode.insertBefore(c,last.nextSibling);
  c.animate({transform:[up?'none':'rotate(180deg)',up?'rotate(180deg)':'none']},{duration:320,easing:'cubic-bezier(.22,1,.36,1)'});
}
/* After a click, watch the surface for 700 ms: screens may redraw at once or a moment later (a preview that
   recomputes). Each card whose height changes eases from its old height to its new one; new content fades in.
   Watching runs on DOM changes (before paint), so nothing jumps first. */
const DZ_CARD='.card,.scard,.ok-sec,.mbw-row';
const dzTops=root=>{ const all=[...root.querySelectorAll(DZ_CARD)]; return all.filter(el=>{ const p=el.parentElement&&el.parentElement.closest(DZ_CARD); return !p||!root.contains(p); }); };
const dzKey=(el,seen)=>{ const h=el.querySelector('h1,h2,h3,label,b'); const k=(typeof el.className==='string'?el.className:'')+'|'+(h?h.textContent.trim().slice(0,30):''); const n=seen[k]=(seen[k]||0)+1; return k+'#'+n; };
const dzMap=root=>{ const seen={}, m=new Map(); dzTops(root).forEach(el=>m.set(dzKey(el,seen),el)); return m; };
/* Height now (mid-animation) and natural height. A running animation whose target still holds is resumed where it was. */
const dzH=el=>{ const a=el._dz; if(a){ const cur=el.getBoundingClientRect().height, tm=a.currentTime; a.cancel(); el._dz=null; const nat=el.getBoundingClientRect().height;
    if(Math.abs(nat-el._dzTo)<2){ el._dz=el.animate(a.effect.getKeyframes(),a.effect.getTiming()); el._dz.currentTime=tm; el._dz.onfinish=()=>{ el._dz=null; }; return {cur:nat,nat,keep:true}; }
    return {cur,nat}; }
  const h=el.getBoundingClientRect().height; return {cur:h,nat:h}; };
/* The height an element has or is easing to: mid-motion it is clipped, and that height would play the motion again. */
const dzGoal=el=>el._dz?el._dzTo:el.getBoundingClientRect().height;
const dzVis=(el,set)=>{ for(const x of el.querySelectorAll('*')) if(x.getClientRects().length) set.add(dzSig(x)); };
function dzGrow(el,h0,h1,old,skip){
  const ms=Math.min(460,Math.max(260,Math.abs(h1-h0)*.9+200))*(h1>h0?1:.75);
  el._dz=el.animate({height:[h0+'px',h1+'px'],overflow:['clip','clip']},{duration:ms,easing:'cubic-bezier(.22,1,.36,1)'});
  el._dz.onfinish=()=>{ el._dz=null; }; el._dzTo=h1;
  if(h1>h0){
    const fresh=[...el.querySelectorAll('*')].filter(x=>!old.has(dzSig(x))&&x.getClientRects().length&&!(skip&&(x.contains(skip)||skip.contains(x))));
    let top=fresh.filter(x=>!fresh.includes(x.parentElement));
    if(top.length<3) top=top.flatMap(x=>x.children.length&&!x.matches('.ch-pages')?[...x.children]:[x]); /* one wrapper: stagger its rows */
    top.slice(0,40).forEach((x,i)=>
      x.animate({opacity:[0,1],transform:['translateY(-6px)','none']},{duration:340,delay:70+Math.min(i,10)*28,easing:'cubic-bezier(.22,1,.36,1)',fill:'backwards'}));
  }
  dzVis(el,old);
}
let dzMO=null, dzEnd=0;
function dzWatch(t){
  if(RM.matches||!t||t.closest(DZ_SKIP)) return;
  const root=t.closest(DZ_ROOTS); if(!root) return;
  if(dzMO){ dzMO.disconnect(); dzMO=null; }
  const place=dzPlace(), tpath=dzPath(t,root), old=new Set();
  dzVis(root,old);
  const base=new Map(); for(const [k,el] of dzMap(root)) base.set(k,dzGoal(el));
  let rootH=dzGoal(root), caretDone=false; const seen=new WeakSet();
  const check=()=>{
    if(dzPlace()!==place||!root.isConnected||performance.now()>dzEnd){ if(dzMO){ dzMO.disconnect(); dzMO=null; } return; }
    const nt=tpath&&dzAt(root,tpath);
    if(!caretDone&&nt&&nt!==t){ caretDone=true; dzCaret(nt); }
    const now=dzMap(root); let moved=false;
    /* A card whose heading changed (Split options → Join options) takes over the height of the one it replaced. */
    const added=[...now.keys()].filter(k=>!base.has(k)), gone=[...base.keys()].filter(k=>!now.has(k));
    added.forEach((k,i)=>{ if(i<gone.length){ base.set(k,base.get(gone[i])); base.delete(gone[i]); } });
    for(const [k,el] of now){
      const {cur,nat,keep}=dzH(el); if(keep){ base.set(k,nat); continue; }
      const h0=base.has(k)?(seen.has(el)?cur:base.get(k)):null;
      seen.add(el); base.set(k,nat);
      if(h0==null){ if(nat>8){ dzGrow(el,0,nat,old,nt); moved=true; } continue; }
      if(Math.abs(nat-h0)>=6){ dzGrow(el,h0,nat,old,nt); moved=true; }
      else if(Math.abs(nat-cur)>=2) dzGrow(el,cur,nat,old,nt);
    }
    const rh=root.getBoundingClientRect().height;
    if(!moved&&!now.size&&Math.abs(rh-rootH)>=6&&!root._dz&&!root.querySelector('.pcx-ed')) dzGrow(root,rootH,rh,old,nt);
    rootH=dzGoal(root);
  };
  dzEnd=performance.now()+700;
  dzMO=new MutationObserver(check);
  dzMO.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','hidden','aria-expanded','aria-pressed','aria-checked','aria-selected','open']});
  requestAnimationFrame(check);
}
document.addEventListener('click',e=>{ const t=e.target.closest&&e.target.closest('a,button,[role=button],[role=switch],[role=tab],[role=radio],[role=checkbox],label,input[type=checkbox],input[type=radio]'); dzWatch(t); },true);
document.addEventListener('change',e=>{ if(e.target.matches&&e.target.matches('select,input[type=checkbox],input[type=radio]')) dzWatch(e.target); },true);

/* ── Menu bar: every stat is customisable, like the Stats app ──
   Style per item (Buddy, Text, Compact, Graph, Bars, Ring), label and icon on or off, color
   (Monochrome, Accent, By load) and order (drag, or ⌥↑ ⌥↓). Settings › Menu bar shows a live preview. */
const MBW_STYLES={pal:'Buddy',text:'Text',mini:'Compact',graph:'Graph',bars:'Bars',ring:'Ring',batt:'Buddy'};
const MBW_FOR={cpu:['pal','text','mini','graph','bars','ring'],gpu:['pal','text','mini','graph','ring'],sensors:['pal','text','mini'],ram:['pal','text','mini','graph','ring'],
  ssd:['pal','text','mini','ring'],net:['pal','text','mini','graph'],battery:['batt','text','mini','ring'],bluetooth:['pal','text','mini']};
const MBW_SHORT={cpu:'CPU',gpu:'GPU',sensors:'TEMP',ram:'RAM',ssd:'SSD',net:'NET',battery:'BAT',bluetooth:'BT'};
MB.order=MB.order||MB_STATS.map(s=>s[0]);
const mbwFresh=()=>OfficeKitMenuBar.clean(null,Object.fromEntries(MB_STATS.map(([k])=>[k,MBW_FOR[k]]))).w;
MB.w=MB.w||mbwFresh();
MB.wOpen=MB.wOpen||null;
const MBW_H={};
function mbwVal(k){
  const ram=M.memUsed/M.memTot*100, bt=mbBtLow()??0;
  return {cpu:M.cpu,gpu:M.gpu,sensors:M.temp.cpu,ram,ssd:mbDiskUsed()/M.disk.tot*100,net:Math.min(100,(M.down+M.up)/24),battery:M.batt,bluetooth:bt}[k];
}
function mbwText(k){
  return {cpu:mbPct(M.cpu),gpu:mbPct(M.gpu),sensors:M.temp.cpu+'°',ram:mbPct(M.memUsed/M.memTot*100),ssd:(mbDiskUsed()/M.disk.tot*100).toFixed(1)+'%',
    net:'↑'+mbCompact(M.up)+' ↓'+mbCompact(M.down),battery:M.batt+'%',bluetooth:mbBtLow()==null?'Connected':mbBtLow()+'%'}[k];
}
function mbwTone(k,w,v){
  if(w.color==='accent') return 'var(--mbw-accent)';
  if(w.color==='load'){ const hot=k==='battery'||k==='bluetooth'?100-v:k==='sensors'?(v-40)*1.6:v; return hot>=85?'var(--mbw-red)':hot>=60?'var(--mbw-amber)':'var(--mbw-green)'; }
  return 'currentColor';
}
/* ── Buddy: the battery with a face ── the outline fills with the charge, the face and the colour say how it is going.
   The menu bar draws the same picture in Swift (batteryBuddy in macos-drawers.swift): change both together. */
const MOOD_T={battery:'On battery',charging:'Charging',fast:'Fast charging',slow:'Charging slowly',holding:'Not charging',full:'Fully charged',low:'Low',empty:'Almost empty'};
const MOOD_C={charging:'var(--mbw-green)',fast:'var(--mbw-blue)',slow:'var(--mbw-amber)',holding:'var(--mbw-violet)',full:'var(--mbw-green)',low:'var(--mbw-amber)',empty:'var(--mbw-red)'};
function mbBuddy(level,mood,tone){
  const m=MOOD_T[mood]?mood:'battery', c=MOOD_C[m]||tone||'currentColor', line=d=>`<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`;
  const eyes={holding:line('M7.6 7.3q1.4 1.3 2.8 0M15.6 7.3q1.4 1.3 2.8 0'),full:line('M7.6 7.7q1.4-1.9 2.8 0M15.6 7.7q1.4-1.9 2.8 0'),empty:line('M8 6l2 2m0-2-2 2M16 6l2 2m0-2-2 2')}[m]
    ||`<g class="bd-eye" fill="currentColor"><circle cx="9" cy="7" r="${m==='fast'?1.5:1.15}"/><circle cx="17" cy="7" r="${m==='fast'?1.5:1.15}"/></g>`;
  const mouth=m==='fast'?'<ellipse cx="13" cy="10" rx="1.7" ry="1.5" fill="currentColor"/>':line({holding:'M12.3 10.3h1.4',slow:'M11.4 10.3h3.2',low:'M11.2 11q1.8-1.6 3.6 0',empty:'M11.2 11q1.8-1.6 3.6 0'}[m]||'M10.9 9.5q2.1 2.1 4.2 0');
  const bolt=(x,y,s)=>`<path class="bd-bolt" d="M${x+3.4*s} ${y}l${-3.4*s} ${5*s}h${2.3*s}l${-.7*s} ${4*s}l${3.6*s} ${-5.2*s}h${-2.3*s}z" fill="${c}"/>`;
  const right={charging:bolt(26.3,3.5,1),slow:bolt(26.3,3.5,1),fast:bolt(25.9,3.5,1)+bolt(30.3,3.5,1),
    holding:`<path class="bd-z" d="M27 4.5h3.4l-3.4 4h3.4" fill="none" stroke="${c}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`,
    full:`<path class="bd-bolt" d="M29 3.5l1.1 3.1 3.1 1.1-3.1 1.1L29 11.9l-1.1-3.1-3.1-1.1 3.1-1.1z" fill="${c}"/>`}[m]
    ||'<rect x="26.3" y="5.8" width="1.7" height="4.4" rx=".85" fill="currentColor" opacity=".6"/>';
  return `<svg class="buddy bd-${m}" viewBox="0 0 35 16" role="img" aria-label="${MOOD_T[m]}"><rect x="2.6" y="3.1" width="${Math.max(1.5,20.8*Math.min(100,Math.max(0,level||0))/100).toFixed(1)}" height="9.8" rx="2.4" fill="${c}" opacity="${m==='battery'&&!tone?.32:.72}"/><rect x="1" y="1.5" width="24" height="13" rx="3.9" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".75"/>${eyes}${mouth}${right}</svg>`;
}
/* One item's reading, as its face reads it. */
function mbwRead(k){ return {text:mbwText(k),value:mbwVal(k),...(k==='net'?{lines:[`↑ ${mbCompact(M.up)}/s`,`↓ ${mbCompact(M.down)}/s`]}:{})}; }
function mbwHist(k){ const h=MBW_H[k]||(MBW_H[k]=Array.from({length:24},()=>mbwVal(k))); return k==='cpu'?M.cpuH.slice(-24):h; }
function mbwTick(){ MB_STATS.forEach(([k])=>{ const h=MBW_H[k]||(MBW_H[k]=Array.from({length:24},()=>mbwVal(k))); h.push(mbwVal(k)); h.shift(); }); }
/* One menu-bar item drawn in its chosen style. */
function mbWidget(k,w){
  const v=mbwVal(k), tone=mbwTone(k,w,v), short=MBW_SHORT[k], ic=MB_STATS.find(s=>s[0]===k)[2];
  const icon=w.icon?ico(ic):'', lab=w.label?`<span class="mbw-l">${short}</span>`:'';
  if(w.style==='mini'){
    if(k==='net') return `${icon}<span class="mbw-mini mbw-net"><i>↑ ${mbCompact(M.up)}/s</i><i>↓ ${mbCompact(M.down)}/s</i></span>`;
    return `${icon}<span class="mbw-mini">${w.label?`<i>${short}</i>`:''}<b style="color:${tone==='currentColor'?'inherit':tone}">${mbwText(k)}</b></span>`;
  }
  if(w.style==='graph'){
    const h=mbwHist(k), mx=Math.max(...h,1), pts=h.map((y,i)=>`${(i/(h.length-1)*30).toFixed(1)},${(15-y/mx*13).toFixed(1)}`).join(' ');
    return `${icon}${lab}<svg class="mbw-g" viewBox="0 0 30 16" aria-hidden="true"><polyline points="0,16 ${pts} 30,16" fill="${tone}" fill-opacity=".22" stroke="none"/><polyline points="${pts}" fill="none" stroke="${tone}" stroke-width="1.2" stroke-linejoin="round"/></svg><span>${mbwText(k)}</span>`;
  }
  if(w.style==='bars'){
    const cs=k==='cpu'?M.cores:[v];
    return `${icon}${lab}<span class="mbw-bars" aria-hidden="true">${cs.map(c=>`<i style="--h:${Math.max(6,Math.min(100,c)).toFixed(0)}%;--c:${tone}"></i>`).join('')}</span>`;
  }
  if(w.style==='ring') return `${icon}${lab}<span class="mbw-ring" style="--p:${Math.min(100,v).toFixed(0)};--c:${tone==='currentColor'?'var(--mbw-ink)':tone}" aria-hidden="true"></span><span>${mbwText(k)}</span>`;
  if(w.style==='pal'){ const r=mbwRead(k); return `${OfficeKitMenuBar.face(k,r,w.color)}<span>${esc(OfficeKitMenuBar.beside(k,r))}</span>`; }
  if(w.style==='batt') return `${mbBuddy(v,M.battMood,w.color==='mono'?null:tone)}<span>${mbwText(k)}</span>`;
  return `${icon}${w.label?`<span class="mbw-l">${k==='net'?'':k==='sensors'?'':short==='BAT'?'Battery':short}</span>`:''}<span>${mbwText(k)}</span>`;
}
mbBarItems=function(){
  const r=$('#menubar .r'); if(!r) return;
  let host=$('#mb-stats');
  if(!host){ ['#mb-cpu','#mb-ram'].forEach(s=>{ const x=$(s); if(x) x.parentNode.removeChild(x); }); host=document.createElement('span'); host.id='mb-stats'; r.insertBefore(host,$('#mb-ok')); }
  const open=$('#drawer').classList.contains('on')?drawerKind:null, cur=MB.deskOS?MB.desks.find(d=>d.cur):{n:'Desktops',fs:true};
  mbwTick(); host.classList.toggle('dense',false);
  host.innerHTML=(MB.qs.desk&&cur?`<button class="mi mb-desk" data-drawer="desk" aria-expanded="${open==='desk'}" title="Desktops"><span class="ddot" style="${cur.fs?'':'background:'+MB_TONE[cur.c]}"></span><span>${esc(cur.n)}</span></button>`:'')+
    MB.order.filter(k=>MB.on[k]&&unlocked()).map(k=>`<button class="mi mbw mbs-${MB.w[k].style}" data-drawer="${k}" aria-expanded="${open===k}" title="${MB_STATS.find(s=>s[0]===k)[1]}">${mbWidget(k,MB.w[k])}</button>`).join('');
  if(st.view==='settings'&&st.sset==='menubar') mbwPreview();
};

/* Settings › Menu bar */
SET.menubar={t:'Menu bar',g:'Mac features',cards:[]};
SET_SUB.menubar='Choose what shows in the menu bar and how each item looks. Click an item in the menu bar for its details.';
function mbwPreview(){ const p=$('#mbw-prev'); if(p) p.innerHTML=MB.order.filter(k=>MB.on[k]).map(k=>`<span class="mi mbw mbs-${MB.w[k].style}">${mbWidget(k,MB.w[k])}</span>`).join('')||'<span class="mbw-empty">Nothing in the menu bar</span>'; }
/* The look a style is offered in: a face comes in its own colors unless it was made monochrome. */
const mbwAs=(w,s)=>({...w,style:s,...(s==='pal'&&w.style!=='pal'?{color:'load'}:{})});
function mbwRow(k){
  const w=MB.w[k], open=MB.wOpen===k, name=MB_STATS.find(s=>s[0]===k)[1], ic=MB_STATS.find(s=>s[0]===k)[2];
  const seg=(key,opts,cur,lbl)=>`<span class="seg" role="group" aria-label="${lbl}">${opts.map(([v,l])=>`<button type="button" data-mbw="${key}" data-v="${v}" data-k="${k}" aria-pressed="${v===cur}">${l}</button>`).join('')}</span>`;
  const face=w.style==='pal'||w.style==='batt', styles=MBW_FOR[k].map(s=>`<button type="button" class="mbw-pick" data-mbw="style" data-v="${s}" data-k="${k}" aria-pressed="${s===w.style}"><span class="mbw-sample mi mbw mbs-${s}">${mbWidget(k,mbwAs(w,s))}</span><small>${MBW_STYLES[s]}</small></button>`).join('');
  return `<div class="mbw-row${open?' open':''}" data-mbw-row="${k}" draggable="true">
    <div class="mbw-head" data-mbw-toggle="${k}" role="button" tabindex="0" aria-expanded="${open}">
      <span class="mbw-grip" aria-hidden="true">${ico('grip')}</span><span class="mbw-ic">${ico(ic)}</span><b>${name}</b>
      <span class="mbw-now">${MB.on[k]?`<span class="mi mbw mbs-${w.style}">${mbWidget(k,w)}</span>`:'<span class="faint">Hidden</span>'}</span>
      <span class="mbw-chev">${ico('chev')}</span>
      <span class="sw-inline" role="switch" aria-checked="${!!MB.on[k]}" tabindex="0" data-mbw-on="${k}" aria-label="Show ${name} in the menu bar"><span class="sw"></span></span>
    </div>
    <div class="mbw-body"><div><div class="mbw-in">
      <div class="mbw-opt"><span class="lbl">Style</span><div class="mbw-picks">${styles}</div></div>
      ${face?'':`<div class="mbw-opt"><span class="lbl">Show</span>${seg('label',[[true,'Label'],[false,'No label']],w.label,'Label')}${seg('icon',[[true,'Icon'],[false,'No icon']],w.icon,'Icon')}</div>`}
      <div class="mbw-opt"><span class="lbl">Color</span>${seg('color',[['mono','Monochrome'],['accent','Accent'],['load',w.style==='pal'?'Its own':'By load']],w.color,'Color')}<span class="faint mbw-hint">${w.color!=='load'?'':w.style==='pal'?'Amber when it is busy, red at its limit':'Green, then amber past 60%, red past 85%'}</span></div>
    </div></div></div>
  </div>`;
}
function renderMenubarSettings(){
  const col=$('#v-settings .settings>div:last-child'); if(!col) return;
  col.innerHTML=`<div class="pagehead"><div><h1>Menu bar</h1><p>${SET_SUB.menubar}</p></div></div>
    <div class="mbw-stage"><div class="mbw-bar"><span class="mbw-apple"></span><span class="mbw-menus">Finder&nbsp;&nbsp;File&nbsp;&nbsp;Edit</span><span class="mbw-sp"></span><span id="mbw-prev" class="mbw-prev"></span><span class="mbw-clock">${mbTime()}</span></div><p class="faint">${unlocked()?'Live preview · drag rows to reorder, or ⌥↑ ⌥↓':'Live preview'}</p></div>
    <div class="scard mbw-card"><h2>Items</h2><div class="mbw-list">${MB.order.map(mbwRow).join('')}</div></div>
    <div class="scard"><h2>Defaults</h2><div class="srow"><span class="t"><b>Reset the menu bar</b><span>CPU and RAM with their faces, the rest hidden</span></span><a class="link" data-mbw-reset>Reset</a></div></div>`;
  mbwPreview(); countButtons();
}
const renderSettings_mb=renderSettings;
renderSettings=function(sec){ const r=renderSettings_mb.apply(this,arguments); if((sec||st.sset)==='menubar') renderMenubarSettings(); return r; };
const mbwSync=()=>{ mbBarItems(); if(st.view==='settings'&&st.sset==='menubar') renderMenubarSettings(); };
document.addEventListener('click',e=>{
  const q=s=>e.target.closest&&e.target.closest(s); let el;
  if((el=q('[data-mbw-on]'))){ e.stopPropagation(); const k=el.dataset.mbwOn; MB.on[k]=!MB.on[k]; mbwSync(); return; }
  if((el=q('[data-mbw]'))){ const k=el.dataset.k, key=el.dataset.mbw; let v=el.dataset.v; if(v==='true') v=true; else if(v==='false') v=false; MB.w[k]=key==='style'?mbwAs(MB.w[k],v):{...MB.w[k],[key]:v}; if(key==='style'&&!MB.on[k]) MB.on[k]=true; mbwSync(); return; }
  if((el=q('[data-mbw-toggle]'))){ const k=el.dataset.mbwToggle, row=el.closest('.mbw-row'), on=MB.wOpen!==k;
    $$('.mbw-row.open').forEach(x=>{ if(x!==row){ x.classList.toggle('open',false); x.querySelector('.mbw-head').setAttribute('aria-expanded',false); } });
    MB.wOpen=on?k:null; row.classList.toggle('open',on); el.setAttribute('aria-expanded',on); return; }
  if(q('[data-mbw-reset]')){ MB.order=MB_STATS.map(s=>s[0]); MB_STATS.forEach(([k])=>{ MB.on[k]=k==='cpu'||k==='ram'; }); MB.w=mbwFresh(); MB.wOpen=null; mbwSync(); toast('Menu bar reset'); return; }
  if((el=q('[data-mbcust]'))){ const k=el.dataset.mbcust; MB.wOpen=k; $('#drawer').classList.toggle('on',false); winAway(false); st.sset='menubar'; if(st.view==='settings') renderSettings('menubar'); else navTo('settings'); return; }
},true);
document.addEventListener('keydown',e=>{
  const h=e.target.closest&&e.target.closest('[data-mbw-toggle]'); if(!h) return;
  const k=h.dataset.mbwToggle, i=MB.order.indexOf(k);
  if(e.altKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')){ e.preventDefault(); const j=i+(e.key==='ArrowUp'?-1:1); if(j<0||j>=MB.order.length) return; [MB.order[i],MB.order[j]]=[MB.order[j],MB.order[i]]; mbwSync(); const n=$(`[data-mbw-toggle="${k}"]`); n&&n.focus(); }
  else if(e.key==='Enter'||e.key===' '){ if(e.target===h){ e.preventDefault(); h.click(); } }
});
let mbwDrag=null;
document.addEventListener('dragstart',e=>{ const r=e.target.closest&&e.target.closest('[data-mbw-row]'); if(r){ mbwDrag=r.dataset.mbwRow; r.classList.add('dragging'); e.dataTransfer.effectAllowed='move'; } });
document.addEventListener('dragover',e=>{ if(mbwDrag&&e.target.closest('[data-mbw-row]')) e.preventDefault(); });
document.addEventListener('drop',e=>{ const r=mbwDrag&&e.target.closest('[data-mbw-row]'); if(!r) return; e.preventDefault(); const to=r.dataset.mbwRow, a=MB.order.filter(x=>x!==mbwDrag); a.splice(a.indexOf(to)+(MB.order.indexOf(mbwDrag)<MB.order.indexOf(to)?1:0),0,mbwDrag); MB.order=a; mbwDrag=null; mbwSync(); });
document.addEventListener('dragend',()=>{ mbwDrag=null; $$('.mbw-row.dragging').forEach(x=>x.classList.toggle('dragging',false)); });
/* Each stat drawer links to its look. */
const drawer_mb=drawer;
drawer=function(kind){ const r=drawer_mb.apply(this,arguments); const f=$('#drawer .foot'); if(f&&kind&&kind!=='desk'&&MB.w[kind]&&!f.querySelector('[data-mbcust]')) f.insertAdjacentHTML('afterbegin',`<a class="link" data-mbcust="${kind}">Customize…</a>`); return r; };
mbBarItems();


/* Menu-bar stats need the full version: the meters stay out of the menu bar and their drawers ask to activate. */
const drawer_lic=drawer;
drawer=function(kind){
  if(kind&&kind!=='desk'&&MB.w[kind]&&!unlocked()){ $('#drawer').classList.toggle('on',false); activate({label:'Menu-bar stats',icon:'cpu',then:()=>{ mbBarItems(); }}); return; }
  return drawer_lic.apply(this,arguments);
};
document.addEventListener('click',e=>{
  const c=e.target.closest&&e.target.closest('[data-mstat]'); if(!c||unlocked()) return;
  e.preventDefault(); e.stopImmediatePropagation(); const k=c.dataset.mstat;
  gate('Menu-bar stats','cpu',()=>{ MB.on[k]=true; mbBarItems(); });
},true);
const setLic_mb=setLic;
setLic=function(){ const r=setLic_mb.apply(this,arguments); mbBarItems(); if(st.view==='settings'&&st.sset==='menubar') renderMenubarSettings(); return r; };

/* The bar's three buttons are shared and relabelled by every screen. A redraw keeps a running done state
   when the same button keeps its label, and drops it when the button now belongs to something else. */
function barKeep(fn){ return function(){
  const keep=['b-copy','b-dl','b-act'].map(id=>$('#'+id)).filter(b=>b&&b._cm).map(b=>{ const c=b._cm; clearTimeout(c.t); b.innerHTML=c.html; b.style.width=''; b.classList.toggle('copied',false); b.classList.toggle('cm-on',false); b._cm=null; return {b,c}; });
  const r=fn.apply(this,arguments);
  keep.forEach(({b,c})=>{ const left=2000-(performance.now()-c.at); if(!b.hidden&&b.innerHTML===c.html&&c.place===dzPlace()&&left>150) copyMorph(b,c.label,true,left); });
  return r; }; }
ownBar=barKeep(ownBar); bar=barKeep(bar);

/* ── This Mac: each reading opens a small panel with what's behind it ── */
const BT_DEV={'AirPods Pro':{ic:'headphones',parts:[['Left',64],['Right',62],['Case',80]]},'Magic Mouse':{ic:'mouse'},'Magic Keyboard':{ic:'keyboard'}};
const fBar=(p,tone)=>`<span class="fp-bar"><i style="width:${Math.max(3,Math.min(100,p))}%;background:${tone||'var(--accent)'}"></i></span>`;
const fTone=p=>p<=20?'var(--bad)':p<=40?'var(--warn)':'var(--ok)';
function factBody(k){
  if(k==='batt'){ const h=Math.floor(M.battMin/60), m=M.battMin%60;
    const en=battEnergy().slice(0,3);
    const state=[MOOD_T[M.battMood]||(M.onBattery===true?'On battery':M.onBattery===false?'On power':''),M.battMin!=null?`${h} h ${m} min ${M.charging?'to full':'left'}`:''].filter(Boolean).join(' · ');
    return `<div class="fp-hero">${mbBuddy(M.batt,M.battMood)}<b>${M.batt}%</b><span>${state}</span></div>
      ${battView()}
      <div class="fp-sub">Using the most energy</div>
      <div class="fp-list">${en.map(r=>`<div class="fp-en"><span class="ap" style="background:${r.c}"></span><span>${esc(r.n)}</span>${r.v!=null?`${fBar(r.f*100,'var(--chart)')}<b>${r.v}</b>`:''}</div>`).join('')}</div>
      <p class="fp-why">${ico('info')}<span>Health is the charge the battery holds now against when it was new. macOS suggests service below 80%.</span></p>`; }
  if(k==='temp'){ const S=[['cpu','CPU',M.temp.cpu],['gpu','GPU',M.temp.gpu],['disk','SSD',M.temp.ssd],['batt','Battery',M.temp.batt]].filter(x=>x[2]!=null);
    const kv=[M.thermal&&`<dt>Thermal state</dt><dd><span class="${M.thermal==='Normal'?'chip-ok':M.thermal==='Fair'?'chip-warn':'chip-bad'}">${esc(M.thermal)}</span></dd>`,M.fans&&`<dt>Fans</dt><dd>${esc(M.fans)}</dd>`].filter(Boolean).join('');
    return `<div class="fp-list">${S.map(([ic,n,v])=>`<div class="fp-row"><span class="fp-ic">${ico(ic)}</span><span class="fp-n">${n}</span>${fBar((v-20)/80*100,v>=95?'var(--bad)':v>=80?'var(--warn)':'var(--chart)')}<b>${v} °C</b></div>`).join('')}</div>
      ${kv?`<dl class="fp-kv">${kv}</dl>`:''}
      <p class="fp-why">${ico('info')}<span>Normal for light work. Past about 95 °C, macOS slows the chip down to cool it.</span></p>`; }
  if(k==='up') return `<dl class="fp-kv">${[['Started',M.since],['Running for',M.uptime!=null?fmtUp(M.uptime):null],['macOS',M.os],['Last update',M.lastUpdate]].filter(x=>x[1]).map(([t,d])=>`<dt>${t}</dt><dd>${esc(d)}</dd>`).join('')}</dl>
      <p class="fp-why">${ico('info')}<span>Restarting about once a week clears memory and finishes installing updates.</span></p>`;
  if(k==='bt') return `<div class="fp-list">${MB_BT.map(([n,p,parts])=>{ const d=BT_DEV[n]||{ic:'bt'}; const shown=parts&&parts.length?parts:null;
      return `<div class="fp-dev"><span class="fp-ic">${ico(d.ic)}</span><div class="fp-dn"><b>${esc(n)}</b><span>${shown?shown.map(([l,v])=>`${l} ${v}%`).join(' · '):p==null?'Connected':p<=20?'<span class="f-low">Charge soon</span>':'Connected'}</span></div>${p==null?'':fBar(p,fTone(p))}<b class="fp-pc">${p==null?'':p+'%'}</b></div>`; }).join('')}</div>
      <p class="fp-why">${ico('info')}<span>Connected now. Battery levels come from each device.</span></p>`;
  /* The apps using the most memory, with Quit; paintDash fills and refreshes the list while the panel is open. */
  if(k==='apps') return `<div class="plist fp-procs" id="d-procs"></div>
      <p class="fp-why">${ico('info')}<span>Quitting an app asks first. Unsaved changes in it may be lost.</span></p>`;
  return '';
}
const FACT_T={batt:'Battery',temp:'Temperature',up:'Up for',bt:'Bluetooth',apps:'Using the most memory'};
let factOpen=null;
function factClose(back){ const p=$('#factpop'); if(!p||!factOpen) return; const row=factOpen; factOpen=null; row.setAttribute('aria-expanded','false');
  if(RM.matches) p.hidden=true; else p.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-4px) scale(.98)'}],{duration:140,easing:'ease-in'}).onfinish=()=>{ if(!factOpen) p.hidden=true; };
  if(back) row.focus(); }
function factShow(row){
  let p=$('#factpop'); if(!p){ p=document.createElement('div'); p.id='factpop'; p.className='factpop'; p.setAttribute('role','dialog'); $('#win').appendChild(p); }
  if(factOpen===row){ factClose(); return; } if(factOpen) factOpen.setAttribute('aria-expanded','false');
  const k=row.dataset.fact; factOpen=row; row.setAttribute('aria-expanded','true');
  p.setAttribute('aria-label',FACT_T[k]); p.innerHTML=`<div class="fp-h">${ico({batt:'batt',temp:'temp',up:'clock',bt:'bt',apps:'apps'}[k])}<b>${FACT_T[k]}</b>${k==='bt'?`<span>${MB_BT.length} connected</span>`:''}</div>${factBody(k)}`;
  p.hidden=false; if(k==='apps') paintDash();
  /* Below the row, else above; if neither fits, beside the card, always inside the visible page. */
  const w=$('#win').getBoundingClientRect(), r=row.getBoundingClientRect(), sc=$('#scroll').getBoundingClientRect(), card=row.closest('.tile')||row, c=card.getBoundingClientRect(), pw=340;
  const lo=sc.top-w.top+8, hi=sc.bottom-w.top-8;
  p.style.width=pw+'px'; p.style.maxHeight=(hi-lo)+'px'; p.style.left='0px'; p.style.top='0px';
  const ph=p.offsetHeight, below=r.bottom-w.top+6, above=r.top-w.top-ph-6;
  let left=Math.max(12,Math.min(r.left-w.left,w.width-pw-12)), top, origin='top left';
  if(below+ph<=hi) top=below;
  else if(above>=lo){ top=above; origin='bottom left'; }
  else {
    left=c.right-w.left+pw+10<=w.width?c.right-w.left+8:c.left-w.left-pw-8>=0?c.left-w.left-pw-8:left;
    top=Math.max(lo,Math.min(hi-ph,r.top-w.top+r.height/2-ph/2)); origin=left>r.left-w.left?'left center':'right center';
  }
  p.style.left=left+'px'; p.style.top=top+'px'; p.style.transformOrigin=origin;
  if(!RM.matches) p.animate([{opacity:0,transform:'translateY(-6px) scale(.97)'},{opacity:1,transform:'none'}],{duration:260,easing:'cubic-bezier(.22,1,.36,1)'});
}
document.addEventListener('click',e=>{
  const row=e.target.closest&&e.target.closest('[data-fact]');
  if(row){ factShow(row); return; }
  if(factOpen&&!(e.target.closest&&e.target.closest('#factpop'))) factClose();
});
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&factOpen){ e.stopPropagation(); factClose(true); } },true);
$('#scroll').addEventListener('scroll',()=>factOpen&&factClose(),{passive:true});
const show_fact=show; show=function(){ factClose(); return show_fact.apply(this,arguments); };

/* ── The Tools list: Favorites and Recent sit above the groups; every redraw moves the markers (ui/look/look.js) ── */
sideFavs=function(){
  sideMark(); toolHead(); nlKey(); tabGlide();
};
window.addEventListener('click',e=>{
  if(e.target.closest&&e.target.closest('[data-nav-fav]')){ st._toFav=true; st.tq=''; $('.ni[data-nav="tools"]').click(); st._toFav=false; return; }
  if(e.target.closest&&e.target.closest('.ni[data-nav="tools"]')){ const want=st._toFav?'Favorites':'All', was=st.tchip; st.tchip=want; setTimeout(()=>{ if(st.view==='tools'&&was!==want) renderAll(); else sideFavs(); },0); }
},true);
const renderAll_fav=renderAll; renderAll=function(){ const r=renderAll_fav.apply(this,arguments); sideFavs(); return r; };
sideFavs();

/* ── Free version is view-only outside the free tools: look at everything, and any change or action asks to activate.
   One guard for the whole app, so a new screen is covered without its own check. ── */
const RO_SET=['clipboard','launcher','screenshots','dictation','windows','ergonomics','storage','menubar'];
const RO_ZONES=[
  ['#v-settings .settings > div:last-child',()=>RO_SET.includes(st.sset)&&SET[st.sset].t+' settings',()=>SET[st.sset]&&({clipboard:'clip',launcher:'search',screenshots:'img',dictation:'mic',windows:'grid',ergonomics:'heart',storage:'disk',menubar:'cpu'})[st.sset]],
  ['#qc',()=>'Quick controls',()=>'cpu'],
  ['#launcher',()=>'The launcher',()=>'search'],['#clip',()=>'Clipboard history',()=>'clip'],['#snip',()=>'Snippets',()=>'clip'],
  ['#capcard',()=>'The capture bar',()=>'img'],['#hud',()=>'Speech to text',()=>'mic'],['#poarea',()=>'This feature',()=>'lock']];
/* Moving around and reading stay free: tabs, disclosure, navigation, search fields, closing, and the ways to buy. */
const RO_FREE='[data-act="activate"],[data-act="buy"],[data-act="licence"],[data-act="actcontinue"],[data-act="whatsnew"],[data-act="updatedlg"],[data-act="doupdate"],[data-act="closenotice"],[data-act="close"],[data-act="report"],[data-act="allsettings"],#lchips button,#cchips button,#schips button,[data-set],[data-nav],[data-nav-fav],[data-tool],[data-mbcust],[role="tab"],summary,[aria-haspopup],[data-msys],input[type="search"],#lq,#cq,#sq,.pg-demo,.proto-only';
const RO_CTL='button,a,input,select,textarea,label,[role="switch"],[role="checkbox"],[role="radio"],[role="button"],[role="slider"],[role="option"],[tabindex],[data-keys],[draggable="true"]';
const roClose=el=>/^(close|cancel|done|not now|back|dismiss|×|✕)$/i.test((el.getAttribute('aria-label')||el.textContent||'').trim());
function roHit(t){
  if(unlocked()||!t||!t.closest) return null;
  for(const [sel,label,icon] of RO_ZONES){
    const z=t.closest(sel); if(!z) continue;
    const l=label(); if(!l) return null;
    const c=t.closest(RO_CTL); if(!c||!z.contains(c)||c===z) return null;
    if(c.closest(RO_FREE)||roClose(c)) return null;
    return {label:l,icon:icon()||'lock'};
  }
  return null;
}

/* Paid Settings pages say so once at the top, and their controls look read-only. */
const renderSettings_ro=renderSettings; renderSettings=function(){
  const r=renderSettings_ro.apply(this,arguments); setDress();
  const pane=$('#v-settings .settings > div:last-child'), ro=!unlocked()&&RO_SET.includes(st.sset);
  if(pane){ pane.classList.toggle('ps-ro',ro);
    if(ro&&!pane.querySelector('.ro-line')){ const head=pane.querySelector('.pagehead'), d=document.createElement('div'); d.className='freeline ro-line';
      d.innerHTML=`${ico('lock')}<span>You can look through these settings. Changing them comes with the full version.</span><a class="link acc" data-act="activate">Activate</a>`;
      head?head.after(d):pane.prepend(d); } }
  return r;
};
