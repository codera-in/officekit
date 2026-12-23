/* ═══ Parity pass, slice C: overlays, HUDs and the Screenshot Editor ═══
   Capture bar (macos-capture-bar*.swift, capture_bar/*.rs), speech-to-text HUD (macos-dictation.swift, lib.rs),
   Speech Coach HUD and Live Workspace (coach-workspace.*), meeting card (meeting-result.js),
   ergonomics companion (ergonomics-companion.js), Screenshot Editor (officekit-screenshot*.js, index.html). */

/* ── shared: floating panels, drag, compact menus, review-only state pickers ── */
const PO={pos:{},pick:null};
function poEl(id,cls){ let el=document.getElementById(id); if(!el){ el=document.createElement('div'); el.id=id; $('#mac').appendChild(el); } el.className=cls+(el.classList.contains('on')?' on':''); return el; }
function poPlace(el){ const p=PO.pos[el.id]; if(p){ Object.assign(el.style,{left:p.x+'px',top:p.y+'px',right:'auto',bottom:'auto'}); el.classList.add('podragged'); } }
function poShow(el){ hydrate(el); poPlace(el); if(!el.classList.contains('on')){ el.getBoundingClientRect(); el.classList.add('on'); } }
function poHide(id){ const el=document.getElementById(id); if(el) el.classList.remove('on'); }
/* Drag by any [data-podrag] handle; the position is remembered for the next time it opens. */
document.addEventListener('pointerdown',e=>{
  const h=e.target.closest('[data-podrag]'); if(!h||e.button!==0||e.target.closest('button,a,input,select,[contenteditable],.pomenu')) return;
  const el=h.closest('[data-podrag-root]')||h, mac=$('#mac'), mr=mac.getBoundingClientRect(), r=el.getBoundingClientRect(), ox=e.clientX-r.left, oy=e.clientY-r.top;
  const mv=ev=>{ const x=Math.round(Math.max(4,Math.min(mac.offsetWidth-r.width-4,ev.clientX-mr.left-ox))), y=Math.round(Math.max(32,Math.min(mac.offsetHeight-r.height-4,ev.clientY-mr.top-oy)));
    Object.assign(el.style,{left:x+'px',top:y+'px',right:'auto',bottom:'auto'}); el.classList.add('podragged','pomoving'); PO.pos[el.id]={x,y}; };
  const up=()=>{ el.classList.remove('pomoving'); removeEventListener('pointermove',mv); removeEventListener('pointerup',up); };
  addEventListener('pointermove',mv); addEventListener('pointerup',up); e.preventDefault();
});
/* Compact pop-up menu: items are {l,a,k,on,dis,red,sub}, '-' or {h}. */
function poMenu(anchor,items,pick,onClose){
  let m=$('#pomenu'); if(!m){ m=document.createElement('div'); m.id='pomenu'; m.setAttribute('role','menu'); $('#mac').appendChild(m);
    m.addEventListener('click',e=>{ const r=e.target.closest('[data-pom]'); if(!r||r.classList.contains('dis')) return; const f=PO.pick; poMenuClose(); f&&f(r.dataset.pom); });
    m.addEventListener('mouseover',e=>{ const r=e.target.closest('.pomi.has'); const s=r&&r.querySelector('.pomsub'); if(!s) return; s.classList.remove('up'); const mb=$('#mac').getBoundingClientRect(); if(s.getBoundingClientRect().bottom>mb.bottom-6) s.classList.add('up'); }); }
  const row=it=>it==='-'?'<div class="msep"></div>':it.h?`<div class="pomh">${esc(it.h)}</div>`:`<div class="pomi${it.sub?' has':''}${it.dis?' dis':''}${it.red?' red':''}" role="${it.on!=null?'menuitemradio':'menuitem'}"${it.on!=null?` aria-checked="${!!it.on}"`:''}${it.a&&!it.sub?` data-pom="${esc(it.a)}"`:''}${it.dis?' aria-disabled="true"':''}><span class="pomc">${it.on?'✓':''}</span><span class="pomt">${esc(it.l)}</span>${it.k?`<span class="pomk">${it.k}</span>`:''}${it.sub?`<span class="pomk">›</span><div class="pomenu pomsub on">${it.sub.map(row).join('')}</div>`:''}</div>`;
  m.className='pomenu'; m.innerHTML=items.map(row).join('');
  const mac=$('#mac'), mr=mac.getBoundingClientRect(); let x,y,ar=null;
  if(anchor.getBoundingClientRect){ ar=anchor.getBoundingClientRect(); x=ar.left-mr.left; y=ar.bottom-mr.top+4; } else { x=anchor.x-mr.left; y=anchor.y-mr.top; }
  m.style.left='0px'; m.style.top='0px'; m.classList.add('on');
  const w=m.offsetWidth, h=m.offsetHeight;
  if(x+w>mac.offsetWidth-8) x=Math.max(8,(ar?ar.right-mr.left:x)-w);
  if(y+h>mac.offsetHeight-8) y=ar?Math.max(32,ar.top-mr.top-h-4):Math.max(32,mac.offsetHeight-8-h);
  m.style.left=x+'px'; m.style.top=y+'px'; m.classList.toggle('flip',x+w+200>mac.offsetWidth);
  PO.pick=pick; PO.menuClose=onClose||null;
}
function poMenuClose(){ const m=$('#pomenu'); if(!m||!m.classList.contains('on')) return false; m.classList.remove('on'); const f=PO.menuClose; PO.menuClose=null; f&&f(); return true; }
document.addEventListener('pointerdown',e=>{ if(!e.target.closest('#pomenu')&&!e.target.closest('[data-pomenu-anchor]')) poMenuClose(); },true);
/* Review-only state pickers, in the frame caption (never on the mock screen itself). */
function poReview(groups,owner){
  PO.reviewFor=owner||null;
  let r=$('#poreview'); if(!r){ r=document.createElement('span'); r.id='poreview'; r.className='poreview'; const cap=$('#f-app .cap'); if(!cap) return; cap.insertBefore(r,$('#count')); }
  r.innerHTML=`<span class="porl">Review states</span>`+groups.map((g,i)=>`<label>${esc(g.l)}<select data-porg="${i}">${g.o.map(o=>`<option value="${esc(o[0])}"${o[0]===g.v?' selected':''}>${esc(o[1])}</option>`).join('')}</select></label>`).join('');
  r.onchange=e=>{ const s=e.target.closest('[data-porg]'); if(s){ const g=groups[+s.dataset.porg]; g.v=s.value; g.f(s.value); } };
  r.hidden=false;
}
/* The pickers belong to one scene: they go when the caption names another screen. */
new MutationObserver(()=>{ const r=$('#poreview'); if(r&&!r.hidden&&PO.reviewFor&&$('#caplbl').textContent!==PO.reviewFor) r.hidden=true; }).observe($('#caplbl')||document.createElement('i'),{childList:true,characterData:true,subtree:true});
function poReviewOff(){ const r=$('#poreview'); if(r) r.hidden=true; }
function poCloseAll(){ if($('#hud').classList.contains('on')) hudStop(true); ['pocoach','powork','pomeet','pocomp'].forEach(poHide); poMenuClose(); poReviewOff(); clearInterval(PO_COACH.iv); clearInterval(PO_WS.iv); clearInterval(PO_COMP.iv); PO_MEET.run++; PO.coachHidden=false; if(typeof PF!=='undefined') PF.trayRec=false; poRecTitle(false); }
function poRecTitle(on){ let el=$('#porec'); if(on&&!el){ el=document.createElement('span'); el.id='porec'; el.className='porec'; el.setAttribute('aria-label','Recording'); const r=$('#menubar .r'); if(r) r.insertBefore(el,$('#mb-ok')); } if(el) el.hidden=!on; const ok=$('#mb-ok'); if(ok) ok.title=on?'OfficeKit · Recording':'OfficeKit quick access'; }
poRecTitle(false);

/* ── Scenes: new review entries, and the HUD scene keeps listening until you stop ── */
const PO_SCENES={
  hud:()=>{ hud(); },
  pocoach:()=>{ poCoach(true); poCoachReview(); },
  powork:()=>{ poWork(true); poWorkReview(); },
  pomeet:()=>{ poMeetFlow(); poMeetReview(); },
  pocomp:()=>{ poComp(PO_COMP.kind,false); poCompReview(); },
  pose:()=>{ winAway(false); const ts=tstate(SPECS.screenshot_editor); ts.img=1; ts.status='Image ready.'; openToolNav('screenshot_editor'); poSeReview(); }
};
Object.assign(SCENE_DESC,{
  capture:['Capture bar','After ⌘⇧6: the card rests with its size pill; hover for details, Copy and Edit; right-click for the rest'],
  hud:['Speech to text','Hold Left Option and speak; let go or press ■ to type it, Esc cancels · drag the HUD to move it'],
  pocoach:['Speech Coach HUD','Floats while you practise or a meeting is coached; audio stays on this Mac'],
  powork:['Live Workspace','Private coach window · hidden from screen sharing · ←/→ switch tabs'],
  pomeet:['Meeting card','Appears in the reminder corner when a recording stops; you can close it, notes keep being made'],
  pocomp:['Reminder','The ergonomics companion: water, eyes, posture, a meeting or a call'],
  pose:['Screenshot Editor','Full editor (exempt from the 3-button limit) · ? shows every shortcut']
});
(()=>{ const nav=$('#scenes'); if(!nav) return; const desk=nav.querySelector('[data-go="desktop"]');
  [['pose','Screenshot Editor'],['pocoach','Speech Coach HUD'],['powork','Live Workspace'],['pomeet','Meeting card'],['pocomp','Reminder']].forEach(([k,l])=>{ const b=document.createElement('button'); b.dataset.go=k; b.setAttribute('aria-pressed','false'); b.textContent=l; nav.insertBefore(b,desk); });
})();
document.addEventListener('click',e=>{
  const b=e.target.closest('#scenes button'); if(!b) return;
  poCloseAll(); const k=b.dataset.go; if(k==='capture') PO_CAP.direct=true; if(!PO_SCENES[k]) return;
  e.stopPropagation(); closeAll(); hist.length=0; backBtn(); $('#intro').hidden=true;
  if(k!=='pose') winAway(true);
  PO_SCENES[k](); setScene(k); countButtons();
},true);

/* ── Capture bar ── */
const PO_CAP={cards:[],n:0,hover:null,menu:null,iv:null,closeAfter:30,next:'ok',ocr:'found',mask:'found',route:'bar',corner:'br',comp:'Balanced',direct:false};
const PO_FMT=['PNG','JPEG','WebP','AVIF','HEIC'], PO_LOSSLESS=['PNG','WebP'], PO_EXT={PNG:'png',JPEG:'jpg',WebP:'webp',AVIF:'avif',HEIC:'heic',PDF:'pdf'};
const poKB=b=>b>=1e6?(b/1e6).toFixed(1).replace(/\.0$/,'')+' MB':Math.max(1,Math.round(b/1e3))+' KB';
const poPct=c=>Math.round((1-c.size/c.orig)*100);
/* The real close-after choices (settings.rs: 30 s, 1, 2 or 5 min, Never; default 30 s). */
(()=>{ try{ const card=SET.screenshots.cards.find(c=>c[0]==='Capture bar'), row=card&&card[1].find(r=>r[1]==='Close after'); if(row){ row[3]=['30 seconds','1 minute','2 minutes','5 minutes','Never']; row[4]=0; } }catch(_){} })();
/* ⌘⇧6: the macOS area picker (drag a rectangle, no shutter sound; Esc cancels and nothing happens). */
function capture(){
  if(PO_CAP.direct){ PO_CAP.direct=false; return poCapShot(); }
  let a=$('#poarea'); if(a) return;
  a=document.createElement('div'); a.id='poarea'; a.className='poarea'; a.innerHTML='<span class="poahint">Drag to capture an area · Esc cancels</span><i class="poasel" hidden></i>'; $('#mac').appendChild(a);
  const sel=$('.poasel',a), mr=()=>$('#mac').getBoundingClientRect(), k=()=>mr().width/$('#mac').offsetWidth||1;
  let x0=0,y0=0,on=false;
  a.onpointerdown=e=>{ const r=mr(); x0=(e.clientX-r.left)/k(); y0=(e.clientY-r.top)/k(); on=true; sel.hidden=false; Object.assign(sel.style,{left:x0+'px',top:y0+'px',width:'0px',height:'0px'}); a.setPointerCapture(e.pointerId); };
  a.onpointermove=e=>{ if(!on) return; const r=mr(), x=(e.clientX-r.left)/k(), y=(e.clientY-r.top)/k(); Object.assign(sel.style,{left:Math.min(x,x0)+'px',top:Math.min(y,y0)+'px',width:Math.abs(x-x0)+'px',height:Math.abs(y-y0)+'px'}); sel.dataset.wh=`${Math.round(Math.abs(x-x0)*2)} × ${Math.round(Math.abs(y-y0)*2)}`; };
  a.onpointerup=()=>{ if(!on) return; on=false; const big=sel.offsetWidth>8&&sel.offsetHeight>8; a.remove(); if(!big) return;
    if(PO_CAP.route==='editor'){ poOpenEditor('Shapes'); return; } poCapShot(); };
  setScene('capture'); poCapReview();
}
function poAreaCancel(){ const a=$('#poarea'); if(!a) return false; a.remove(); return true; }
function poCapShot(){
  const box=$('#capcard');
  if(!box.classList.contains('on')||!box.classList.contains('pocap')) PO_CAP.cards=[];
  box.className='capcard pocap on pc-'+PO_CAP.corner;
  const n=++PO_CAP.n, sec=String((40+n)%60).padStart(2,'0');
  const c={id:n,name:`Screenshot 2026-12-18 at 10.31.${sec}.png`,fmt:'PNG',orig:1.8e6,size:1.8e6,w:1440,h:900,comp:PO_CAP.comp,priv:'off',busy:'',msg:'',fb:null,fbBtn:null,mask:null,left:PO_CAP.closeAfter};
  PO_CAP.cards.push(c); if(PO_CAP.cards.length>3) PO_CAP.cards.shift();
  setScene('capture'); poCapReview();
  if(PO_CAP.next==='over'){ c.orig=c.size=71.2e6; c.w=5120; c.h=2880; c.msg='File is over 64 MB'; poCapDraw(); }
  else poCapWork(c,'Compressing…',1100,c=>{ const o=PO_CAP.next;
    if(o==='opt') c.msg='Already optimal'; else if(o==='fail') c.msg='Couldn’t compress — original kept'; else if(o==='changed') c.msg='File changed while compressing'; else c.size=412e3; });
  poCapTick();
}
function poCapReview(){
  poReview([
    {l:'Next capture',v:PO_CAP.next,o:[['ok','Compresses'],['opt','Already optimal'],['over','Over 64 MB'],['fail','Couldn’t compress'],['changed','File changed'],['maskfail','Mask fails'],['savefail','Save as fails'],['gone','Restore: original gone'],['name','Restore: name taken'],['copyfail','Copy fails']],f:v=>PO_CAP.next=v},
    {l:'Mask PII finds',v:PO_CAP.mask,o:[['found','7 items'],['none','Nothing'],['noface','Nothing, no face check']],f:v=>PO_CAP.mask=v},
    {l:'Copy text',v:PO_CAP.ocr,o:[['found','Finds 5 lines'],['none','No text'],['off','Unavailable']],f:v=>PO_CAP.ocr=v},
    {l:'Close after',v:String(PO_CAP.closeAfter),o:[['30','30 s'],['60','1 min'],['120','2 min'],['300','5 min'],['0','Never']],f:v=>{ PO_CAP.closeAfter=+v; PO_CAP.cards.forEach(c=>c.left=+v); poCapDraw(); }},
    {l:'Corner',v:PO_CAP.corner,o:[['br','Bottom right'],['bl','Bottom left'],['tr','Top right'],['tl','Top left']],f:v=>{ PO_CAP.corner=v; const b=$('#capcard'); b.classList.remove('pc-br','pc-bl','pc-tr','pc-tl'); b.classList.add('pc-'+v); }},
    {l:'⌘⇧6 opens',v:PO_CAP.route,o:[['bar','The capture bar'],['editor','The editor (bar off)']],f:v=>{ PO_CAP.route=v; }}
  ],SCENE_DESC.capture[0]);
}
async function poCapWork(c,label,ms,done){
  c.busy=label; c.msg=''; c.fb=c.fbBtn=null; poCapDraw(); await sleep(ms);
  if(!PO_CAP.cards.includes(c)) return; c.busy=''; done(c); c.left=PO_CAP.closeAfter; poCapDraw();
}
function poCapFlash(c,pill,btn,ms=1600){ c.fb=pill; c.fbBtn=btn||null; poCapDraw(); clearTimeout(c.fbT); c.fbT=setTimeout(()=>{ c.fb=c.fbBtn=null; poCapDraw(); },ms); }
function poCapCard(c,newest){
  const pct=poPct(c), bad=/^(Couldn|File|Original|Another|Copy failed|No text|Text reading)/;
  const rest=pct>0?`${poKB(c.size)} −${pct}%`:poKB(c.size);
  const pill=c.busy?`<span class="pospin" aria-hidden="true"></span>${esc(c.busy)}`:esc(c.fb||c.msg||(c.mask?c.mask.head:rest));
  const pcls=bad.test(c.fb||c.msg||'')?' bad':(c.fb&&!bad.test(c.fb))||(c.mask&&c.mask.found&&!c.msg)?' ok':'';
  const meta=c.busy==='Masking personal details…'?'Scanning on this Mac…':c.mask?`<b class="${c.mask.found?'okt':''}">${esc(c.mask.head)}</b>${c.mask.detail?' · '+esc(c.mask.detail):''}${c.mask.found?' · '+poKB(c.size):''}`:pct>0?`${poKB(c.orig)} → ${poKB(c.size)} −${pct}%`:poKB(c.size);
  const canRestore=!c.busy&&c.msg!=='File is over 64 MB'&&(c.size!==c.orig||c.mask||c.fmt!=='PNG'||c.w!==1440);
  const ll=PO_LOSSLESS.includes(c.fmt), dis=c.busy||c.msg==='File is over 64 MB'?' disabled':'';
  const shot=`<i style="left:7%;top:10%;width:58%;height:8%"></i><i style="left:7%;top:24%;width:80%;height:5%;opacity:.6"></i><i style="left:7%;top:33%;width:70%;height:5%;opacity:.6"></i><i style="left:7%;top:48%;width:38%;height:32%;background:oklch(70% .12 277 / .5)"></i><i style="left:50%;top:48%;width:42%;height:12%;opacity:.5"></i>${c.mask&&c.mask.found?'<i class="pmask" style="left:50%;top:64%;width:30%;height:7%"></i><i class="pmask" style="left:7%;top:24%;width:34%;height:5%"></i>':''}`;
  return `<div class="pcc${newest?'':' old'}${PO_CAP.hover===c.id?' hov':''}${c.busy?' busy':''}" data-id="${c.id}" role="group" aria-label="${esc(c.name)}">
    <div class="pshot" draggable="true" title="Drag to Finder or another app">${shot}${c.busy?`<span class="pwork"><span class="pospin" aria-hidden="true"></span>${esc(c.busy)}</span>`:''}<span class="ppill${pcls}">${pill}</span>${PO_CAP.closeAfter&&!c.busy?`<i class="ptime" style="transform:scaleX(${(c.left/PO_CAP.closeAfter).toFixed(3)})"></i>`:''}</div>
    <button class="px" data-pc="dismiss" aria-label="Dismiss" title="Dismiss · ⌘⌫">${ico('x')}</button>
    <div class="pdet">
      <div class="pname"><b title="${esc(c.name)}">${esc(c.name)}</b><span class="pbadge">${c.fmt}</span></div>
      <div class="pmeta">${meta}</div>
      <div class="pdims"><span>${esc((c.msg&&!c.busy?c.msg+' · ':'')+`${c.w} × ${c.h}`)}</span>${canRestore?'<a class="link" data-pc="restore">Restore original</a>':''}</div>
      <div class="prow"><span>Format</span><div class="seg">${PO_FMT.map(f=>`<button aria-pressed="${f===c.fmt}" data-pc="convert:${f}"${dis}>${f}</button>`).join('')}</div></div>
      <div class="prow"><span>Compression</span><div class="seg">${['Lossless','Balanced','Smallest'].map(f=>`<button aria-pressed="${f===c.comp}" data-pc="comp:${f}"${dis||(f==='Lossless'&&!ll?' disabled title="Lossless is for PNG and WebP"':'')}>${f}</button>`).join('')}</div></div>
      <div class="prow"><span>Privacy</span><div class="seg">${[['off','Off'],['mask','Mask PII']].map(p=>`<button aria-pressed="${c.priv===p[0]}" data-pc="priv:${p[0]}"${dis}>${p[1]}</button>`).join('')}</div><span class="kc">⌘M</span></div>
      <div class="pacts"><button class="btn primary${c.fbBtn==='Copied ✓'?' pok':c.fbBtn==='Copy failed'?' pbad':''}" data-pc="copy">${c.fbBtn||'Copy'}</button><button class="btn" data-pc="edit">Edit</button></div>
      <div class="plegend">⌘C copy · ⌘E edit · ⌘M mask · right-click for more</div>
    </div></div>`;
}
function poCapDraw(){
  const box=$('#capcard'); if(!box.classList.contains('pocap')) return;
  if(!PO_CAP.cards.length){ box.classList.remove('on'); countButtons(); return; }
  box.innerHTML=PO_CAP.cards.map((c,i,a)=>poCapCard(c,i===a.length-1)).join(''); hydrate(box); countButtons();
}
function poCapClose(c){ PO_CAP.cards=PO_CAP.cards.filter(x=>x!==c); if(PO_CAP.hover===c.id) PO_CAP.hover=null; poCapDraw(); }
function poCapTick(){
  if(PO_CAP.iv) return;
  PO_CAP.iv=setInterval(()=>{ const box=$('#capcard');
    if(!box.classList.contains('on')||!box.classList.contains('pocap')||!PO_CAP.cards.length){ clearInterval(PO_CAP.iv); PO_CAP.iv=null; return; }
    if(!PO_CAP.closeAfter) return;
    for(const c of [...PO_CAP.cards]){ if(c.busy||c.id===PO_CAP.hover||c.id===PO_CAP.menu) continue; c.left-=.1;
      if(c.left<=0){ poCapClose(c); continue; } const t=box.querySelector(`.pcc[data-id="${c.id}"] .ptime`); if(t) t.style.transform=`scaleX(${(c.left/PO_CAP.closeAfter).toFixed(3)})`; }
  },100);
}
const poCapOf=el=>{ const p=el&&el.closest('.pcc'); return p?PO_CAP.cards.find(c=>c.id===+p.dataset.id):null; };
function poCapHover(id){ if(id===PO_CAP.hover) return; const was=PO_CAP.cards.find(c=>c.id===PO_CAP.hover); if(was) was.left=PO_CAP.closeAfter; PO_CAP.hover=id; $$('#capcard .pcc').forEach(x=>x.classList.toggle('hov',+x.dataset.id===id)); countButtons(); }
(()=>{ const box=$('#capcard');
  box.addEventListener('mouseover',e=>{ if(!box.classList.contains('pocap')) return; const c=poCapOf(e.target); poCapHover(c?c.id:null); });
  box.addEventListener('mouseleave',()=>{ if(box.classList.contains('pocap')) poCapHover(null); });
  box.addEventListener('click',e=>{ const a=e.target.closest('[data-pc]'), c=poCapOf(e.target); if(a&&c&&!a.disabled){ e.stopPropagation(); poCapAct(c,a.dataset.pc); } });
  box.addEventListener('dragstart',e=>{ const c=poCapOf(e.target); if(!c||!e.target.closest('.pshot')) return; e.dataTransfer.effectAllowed='copy'; e.dataTransfer.setData('text/plain',c.name.replace(/\.\w+$/,'.'+PO_EXT[c.fmt])); });
  box.addEventListener('dragend',e=>{ const c=poCapOf(e.target); if(c&&e.dataTransfer.dropEffect!=='none') toast('Copied '+c.name.replace(/\.\w+$/,'.'+PO_EXT[c.fmt])); });
  box.addEventListener('contextmenu',e=>{ const c=poCapOf(e.target); if(!c) return; e.preventDefault(); PO_CAP.menu=c.id; poMenu({x:e.clientX,y:e.clientY},poCapMenu(c),a=>poCapAct(c,a),()=>{ PO_CAP.menu=null; }); });
})();
function poCapMenu(c){
  const busy=!!c.busy, ll=PO_LOSSLESS.includes(c.fmt);
  return [{l:'Dismiss',a:'dismiss',k:'⌘⌫'},{l:'Restore original',a:'restore',k:'⌘Z',dis:busy},{l:'Quick Look',a:'ql',k:'Space'},{l:'Compare with original',a:'compare',k:'⌘D'},'-',
    {h:'File'},{l:'Save as…',a:'save',k:'⌘S'},{l:'Copy to clipboard',a:'copy',k:'⌘C'},{l:'Copy text',a:'text',k:'⌘T'},{l:'Show in Finder',a:'finder',k:'⌘F'},'-',
    {h:'Edit'},{l:'Open in Screenshot Editor',a:'edit',k:'⌘E'},{l:'Crop and resize…',a:'crop',k:'⌘K'},'-',
    {h:'Transform'},{l:'Aggressive optimisation',a:'aggressive',k:'⌘A',dis:busy},
    {l:'Downscale',dis:busy,sub:[75,50,25].map(p=>({l:p+' %',a:'down:'+p}))},
    {l:'Compression',dis:busy,sub:[...(ll?['Lossless']:[]),'Balanced','Smallest'].map(x=>({l:x,a:'comp:'+x,on:x===c.comp}))},
    {l:'Convert to',dis:busy,sub:['PNG','JPEG','WebP','AVIF','HEIC','PDF'].map(f=>({l:f,a:'convert:'+f,k:{JPEG:'⌘1',WebP:'⌘2',AVIF:'⌘3'}[f],on:f===c.fmt,dis:f===c.fmt}))},
    {l:'Fit under size',dis:busy,sub:['500 KB','1 MB','2 MB','5 MB','10 MB'].map(x=>({l:x,a:'fit:'+x}))},'-',
    {h:'Advanced'},{l:'Strip metadata',a:'strip',dis:busy},{l:'Run pipeline',dis:busy,sub:[{l:'Web export',a:'pipe'}]},'-',
    {l:'Capture bar settings…',a:'settings',k:'⌘,'}];
}
function poCapAct(c,a){
  if(!PO_CAP.cards.includes(c)) return;
  const [k,v]=a.split(':'), nx=PO_CAP.next;
  if(c.busy&&!['dismiss','ql','compare','finder','settings'].includes(k)) return; // a busy card refuses a second action
  if(c.msg==='File is over 64 MB'&&!['dismiss','finder','ql','settings','edit','crop','save','copy'].includes(k)) return;
  const name=()=>c.name.replace(/\.\w+$/,'.'+PO_EXT[c.fmt]);
  if(k==='dismiss') return poCapClose(c);
  if(k==='copy') return nx==='copyfail'?poCapFlash(c,'Copy failed','Copy failed'):poCapFlash(c,'Copied','Copied ✓');
  if(k==='text'){ if(PO_CAP.ocr==='off') return poCapFlash(c,'Text reading isn’t available',null,2400);
    return poCapWork(c,'Reading text…',900,c=>{ if(PO_CAP.ocr==='none') poCapFlash(c,'No text found',null,2400); else poCapFlash(c,'Copied 5 lines of text',null,2400); }); }
  if(k==='save'){ if(nx==='savefail'){ c.msg='Couldn’t save the file — original kept'; poCapDraw(); return; } return toast('Saved '+name()); }
  if(k==='finder') return toast('Shown in Finder · '+name());
  if(k==='ql') return toast('Quick Look · Space or Esc closes it');
  if(k==='compare') return toast(`Compare with original · ${poKB(c.orig)} → ${poKB(c.size)}`);
  if(k==='edit') return poOpenEditor('Shapes');
  if(k==='crop') return poOpenEditor('Crop');
  if(k==='settings'){ $('#capcard').classList.remove('on'); poReviewOff(); winAway(false); renderSettings('screenshots'); return; }
  if(k==='restore'){
    if(nx==='gone'){ c.msg='Original no longer available'; return poCapDraw(); }
    if(nx==='name'){ c.msg='Another file now has the original’s name'; return poCapDraw(); }
    Object.assign(c,{size:c.orig,fmt:'PNG',w:1440,h:900,mask:null,priv:'off',comp:'Balanced',msg:''}); c.name=name(); return poCapFlash(c,'Original restored');
  }
  const F={Lossless:.9,Balanced:.229,Smallest:.16}, FMT={PNG:.229,JPEG:.19,WebP:.14,AVIF:.11,HEIC:.13,PDF:.3};
  if(k==='aggressive') return poCapWork(c,'Compressing…',900,c=>{ c.comp='Smallest'; c.size=Math.round(c.orig*.16); });
  if(k==='comp') return poCapWork(c,'Compressing…',800,c=>{ c.comp=v; PO_CAP.comp=v; c.size=Math.round(c.orig*(v==='Lossless'?F.Lossless:FMT[c.fmt]*(v==='Smallest'?.7:1))); });
  if(k==='convert'){ if(v===c.fmt) return; return poCapWork(c,'Compressing…',900,c=>{ c.fmt=v; c.name=name(); if(!PO_LOSSLESS.includes(v)&&c.comp==='Lossless') c.comp='Balanced'; c.size=Math.round(c.orig*FMT[v]); }); }
  if(k==='down') return poCapWork(c,'Compressing…',800,c=>{ c.w=Math.round(1440*v/100); c.h=Math.round(900*v/100); c.size=Math.round(c.orig*FMT[c.fmt]*(v/100)**2); });
  if(k==='fit'){ const lim=parseFloat(v)*(/MB/.test(v)?1e6:1e3); return poCapWork(c,'Compressing…',900,c=>{ c.size=Math.min(c.size,Math.round(lim*.93)); }); }
  if(k==='strip') return poCapWork(c,'Compressing…',500,c=>{ c.size=Math.round(c.size*.98); poCapFlash(c,'Metadata stripped'); });
  if(k==='pipe') return poCapWork(c,'Compressing…',1000,c=>{ c.fmt='WebP'; c.name=name(); c.w=1600; c.h=1000; c.size=Math.round(c.orig*.12); });
  if(k==='priv'){
    if(v===c.priv) return;
    if(v==='off'){ c.priv='off'; c.mask=null; c.size=Math.round(c.orig*FMT[c.fmt]); return poCapDraw(); }
    c.priv='mask';
    return poCapWork(c,'Masking personal details…',1300,c=>{
      if(nx==='maskfail'){ c.priv='off'; c.msg='Couldn’t mask — original kept'; return; }
      c.mask=PO_CAP.mask==='found'?{head:'7 items masked',detail:'1 face, 1 code',found:true}:PO_CAP.mask==='noface'?{head:'No details found',detail:'No face or code check',found:false}:{head:'No personal details found',detail:null,found:false};
      if(c.mask.found) c.size=171e3;
    });
  }
}
function poOpenEditor(tool){
  const ts=tstate(SPECS.screenshot_editor); ts.img=1; ts.tool=tool; ts.crop=null; if(tool==='Shapes') ts.shape='Rectangle';
  ts.status=tool==='Crop'?'Crop selected · drag a rectangle':'Image ready.';
  $('#capcard').classList.remove('on'); poReviewOff(); winAway(false); openToolNav('screenshot_editor');
}
setTimeout(()=>{ // ACT is declared in main.js, which runs after this file
  ACT.capedit=()=>poOpenEditor('Shapes');
  ACT.capcopy=()=>{ const c=PO_CAP.cards[PO_CAP.cards.length-1]; c?poCapAct(c,'copy'):toast('Copied the screenshot'); };
},0);

/* ── Speech to text HUD ── */
const PO_HUD={out:'ok',paste:'ok',coach:'off',run:0,civ:null};
function poHudReview(){
  poReview([
    {l:'Outcome',v:PO_HUD.out,o:[['ok','Types the text'],['nomic','No microphone'],['perm','No microphone access'],['model','Model not ready'],['cache','Model cache incomplete'],['busy','Already recording'],['unavail','Mic unavailable'],['nosound','No sound from input'],['silence','Only silence'],['short','Too short'],['limit','Five-minute limit'],['nospeech','No speech recognized'],['cleanup','Cleanup fails']],f:v=>PO_HUD.out=v},
    {l:'Paste',v:PO_HUD.paste,o:[['ok','Pasted'],['moved','App changed, copied'],['ax','Needs Accessibility'],['fail','Paste failed']],f:v=>PO_HUD.paste=v},
    {l:'Speech Coach',v:PO_HUD.coach,o:[['off','Off'],['on','On']],f:v=>PO_HUD.coach=v}
  ],SCENE_DESC.hud[0]);
}
async function hud(){
  const h=$('#hud'); if(h.classList.contains('on')&&!h.classList.contains('pofail')&&h.dataset.st!=='done') return; // a new hold replaces a failure or the check
  if(!gate('Speech to text','mic',()=>hud())) return;
  const run=++PO_HUD.run; clearInterval(hudTimer); clearInterval(PO_HUD.civ);
  h.setAttribute('data-podrag',''); h.classList.remove('pofail','pocoachon');
  h.innerHTML=`<span class="pohmark"><i class="podot" id="hudd"></i><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.6 6.4 12 13 4.8" pathLength="1"/></svg></span><span class="lv" id="hudlv" aria-hidden="true">${'<i></i>'.repeat(PO_BARS)}</span><span class="pohudtx" id="hudtx"><span id="hudt" role="status"></span><span class="pohudsub" id="hudsub" hidden></span></span><span class="pohudr"><span class="kc">esc</span><button class="pohstop" id="pohstop" aria-label="Cancel dictation" title="Cancel · nothing is pasted"><i></i></button></span>`;
  poHudStage('warming','Getting mic ready…',true);
  $('#pohstop').onclick=()=>poHudCancel();
  poPlace(h); h.getBoundingClientRect(); h.classList.add('on'); setScene('hud'); poHudReview();
  await sleep(650); if(run!==PO_HUD.run) return;
  if(PO_HUD.out==='nomic') return poHudFail('No microphone detected · connect one or choose an input in Sound settings');
  const startErr={perm:'Allow microphone access before recording',model:'Prepare the local speech model before recording',cache:'The cached speech model is incomplete. Prepare it again before recording',busy:'Dictation is already recording',unavail:'The microphone is unavailable'}[PO_HUD.out];
  if(startErr) return poHudFail(startErr);
  if(PO_HUD.out==='nosound'||PO_HUD.out==='silence') return; // nothing arrives: it stays on "Getting mic ready…" with flat bars
  if(PO_HUD.coach==='on') h.classList.add('pocoachon');
  poHudStage('listening','Listening — speak now'); poHudBars();
  if(PO_HUD.coach==='on'){ let s=0; const sub=$('#hudsub'); sub.hidden=false;
    const paint=()=>{ if(s<10){ sub.textContent=`Measuring your pace · ${s} of 10 s of speech`; return; } const w=128+Math.round(Math.random()*30); sub.innerHTML=`<span class="pozone sm"><i></i><i></i><i></i><b style="left:${Math.min(96,Math.max(4,(w-60)/1.4))}%"></b></span>${w} WPM`; };
    paint(); PO_HUD.civ=setInterval(()=>{ if(run!==PO_HUD.run) return clearInterval(PO_HUD.civ); s++; paint(); },600); }
  else { /* the words heard so far, about every 1.5 s: the newest stay in view */
    const words=PO_HUD_SAID.split(' '); let n=0; const sub=$('#hudsub');
    PO_HUD.civ=setInterval(()=>{ if(run!==PO_HUD.run) return clearInterval(PO_HUD.civ); n=Math.min(words.length,n+3); const t=words.slice(0,n).join(' '); poHudWords(t); },1500); }
}
const PO_HUD_SAID='Remind the team the review moved to Thursday at two, and ask Priya to bring the new numbers.';
/* One capsule, five stages (data-st): warming, listening, transcribing, done, failed. The same motion as the native
   one in src-tauri/macos-dictation-capsule.swift: the text's room is measured, CSS springs the capsule to it. */
const PO_BARS=16;
function poHudStage(st,title,now){
  const h=$('#hud'), t=$('#hudt'), had=t.textContent; h.dataset.st=st;
  if(st==='done'||st==='failed') $('#hudsub').hidden=true;
  if(now||!had||poStill()){ t.textContent=title; t.classList.remove('out'); }
  else { t.classList.add('out'); setTimeout(()=>{ if(t.isConnected&&h.dataset.st===st){ t.textContent=title; t.classList.remove('out'); } },110); }
  poHudFit(title);
}
function poHudFit(title){
  const box=$('#hudtx'), sub=$('#hudsub'), h=$('#hud'), c=(poHudFit.c||=document.createElement('canvas').getContext('2d'));
  if(h.dataset.st==='failed'||h.classList.contains('pocoachon')){ box.style.width=''; return; }
  const wide=(el,x)=>{ const f=getComputedStyle(el); c.font=`${f.fontWeight} ${f.fontSize} ${f.fontFamily}`; return Math.ceil(c.measureText(x).width)+2; };
  box.style.width=Math.min(312,Math.max(wide($('#hudt'),title),sub.hidden?0:wide(sub,sub.textContent)))+'px';
}
function poHudWords(t){
  const sub=$('#hudsub'), had=sub.textContent; sub.hidden=false; sub.classList.add('pohudlive');
  if(t===had) return;
  const same=t.startsWith(had)?had:'', line=document.createElement('span'), add=document.createElement('span');
  add.className="pohnew"; add.textContent=t.slice(same.length); line.append(same,add); sub.replaceChildren(line); poHudFit($('#hudt').textContent);
  sub.classList.toggle('pohcut',line.offsetWidth>312);
}
const poStill=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
/* The bars: up at once, down slowly, each a little different; a travelling wave while transcribing. Runs only while shown. */
function poHudBars(){
  const run=PO_HUD.run, lv=new Array(PO_BARS).fill(0), bars=$$('#hudlv i'); let last=performance.now(), wave=0;
  const paint=now=>{
    const st=$('#hud').dataset.st; if(!bars[0].isConnected||!$('#hud').classList.contains('on')||(st!=='listening'&&st!=='transcribing')) return;
    const dt=Math.min(.05,(now-last)/1000), t=now/1000, calm=poStill(); last=now;
    const loud=st==='listening'?Math.max(0,.55+.45*Math.sin(t*2.1)+.25*Math.sin(t*7.3))*(Math.sin(t*.8)>-.75?1:0):0; // stands in for the microphone
    wave+=((st==='transcribing'?1:0)-wave)*Math.min(1,dt*9);
    bars.forEach((b,i)=>{ const x=i/(PO_BARS-1)*2-1, gap=Math.min(1,loud)-lv[i];
      lv[i]+=gap*Math.min(1,dt*(gap>0?26:5+i%4)); const w=calm?i:t;
      const tall=3+21*lv[i]*(1-.45*x*x)*(.64+.36*Math.sin(w*(5.1+i%5*1.3)+i*2.4))+(calm?0:.7+.7*Math.sin(t*2.2+i*.5));
      const crest=calm?.4:Math.pow(.5+.5*Math.sin(t*6-i*.62),2);
      b.style.height=(tall+(4+11*crest-tall)*wave).toFixed(1)+'px'; });
    requestAnimationFrame(paint); };
  requestAnimationFrame(paint);
}

function poHudCancel(){ const h=$('#hud'); if(!h.classList.contains('on')||h.classList.contains('pofail')||h.dataset.st==='done') return false; hudStop(true); toast('Dictation cancelled; no text was pasted.'); return true; }
async function hudStop(cancel){
  const h=$('#hud'); if(!h.classList.contains('on')) return;
  if(h.classList.contains('pofail')||h.dataset.st==='done'){ if(cancel){ ++PO_HUD.run; h.classList.remove('on'); } return; } // a failure or the check stays until it fades or Esc
  if(!cancel&&h.dataset.st==='transcribing') return;
  clearInterval(hudTimer); clearInterval(PO_HUD.civ); const run=++PO_HUD.run;
  if(cancel){ h.classList.remove('on'); return; }
  const o=PO_HUD.out, input='“MacBook Pro Microphone”';
  if(o==='nosound') return poHudFail(`No sound from ${input} · check System Settings › Sound › Input`);
  if(o==='silence') return poHudFail(`Only silence from ${input} · check System Settings › Sound › Input`);
  if(o==='short') return poHudFail('The recording was shorter than a tenth of a second. Hold the key a little longer.');
  if(o==='limit') return poHudFail('Dictation exceeded the five-minute limit');
  const was=h.dataset.st; if(PO_HUD.coach==='on'){ $('#hudsub').hidden=true; h.classList.remove('pocoachon'); }
  poHudStage('transcribing','Transcribing…'); if(was==='warming') poHudBars();
  if(PO_HUD.coach!=='on'&&was==='listening') poHudWords(PO_HUD_SAID);
  await sleep(1300); if(run!==PO_HUD.run) return;
  if(o==='nospeech') return poHudFail('No speech was recognized. Check the microphone and try speaking again.');
  if(o==='cleanup'){ h.classList.remove('on'); toast('Cleanup failed. The raw transcript is in History; no text was pasted.'); return; }
  const end={ok:['Pasted',900],moved:['Copied · paste it where you want it',2200]}[PO_HUD.paste];
  if(end){ poHudStage('done',end[0]); setTimeout(()=>{ if(run===PO_HUD.run) h.classList.remove('on'); },end[1]); } else h.classList.remove('on');
  const said='“'+PO_HUD_SAID+'”';
  toast({ok:'Pasted into Slack: '+said,moved:'The target app changed. Your complete transcript is on the clipboard; paste it at the intended cursor.',ax:'Paste permission is required. Your complete transcript is saved in History.',fail:'Paste failed. Your complete transcript is saved in History; use Copy text.'}[PO_HUD.paste]);
}
function poHudFail(msg){
  const h=$('#hud'); clearInterval(hudTimer); clearInterval(PO_HUD.civ); h.classList.remove('pocoachon'); h.classList.add('pofail');
  poHudStage('failed',msg.slice(0,100));
  const run=PO_HUD.run; setTimeout(()=>{ if(run===PO_HUD.run) h.classList.remove('on'); },4500);
}

/* ── Speech Coach HUD ── */
const PO_COACH={pos:'top-right',meeting:false,iv:null,t:0,focus:'pace'};
const PO_CPOS={'top-left':'left:16px;top:40px','top-centre':'left:50%;top:40px;margin-left:-150px','top-right':'right:16px;top:40px','bottom-left':'left:16px;bottom:24px','bottom-centre':'left:50%;bottom:24px;margin-left:-150px','bottom-right':'right:16px;bottom:24px'};
function poCoach(open){
  const el=poEl('pocoach','pofloat pocoachhud'); clearInterval(PO_COACH.iv); PO_COACH.t=0;
  el.style.cssText=PO_CPOS[PO_COACH.pos];
  const tip=PO_COACH.meeting?'Hide · a meeting keeps recording':'Hide Speech Coach';
  el.innerHTML=`<div class="pch"><span class="podot live"></span><b>Speech Coach · Listening</b><button class="pox" data-pco="hide" aria-label="${tip}" title="${tip}">${ico('x')}</button></div><div class="pcb" id="pcb"></div>`;
  el.onclick=e=>{ if(e.target.closest('[data-pco="hide"]')){ poHide('pocoach'); clearInterval(PO_COACH.iv); if(PO_COACH.meeting) toast('Speech Coach hidden · the meeting keeps recording'); } };
  poShow(el); poCoachPaint();
  PO_COACH.iv=setInterval(()=>{ PO_COACH.t+=.5; poCoachPaint(); },500);
}
function poCoachPaint(){
  const b=$('#pcb'); if(!b) return; const t=PO_COACH.t, lv=n=>`<span class="pclv">${Array.from({length:5},(_,i)=>`<i style="height:${t<2?3:Math.max(3,Math.round(Math.random()*16))}px"></i>`).join('')}</span>`;
  if(t<2){ b.innerHTML=`<div class="pcl"><span>Speak naturally · audio stays on this Mac</span>${lv()}</div><div class="pcsm">Pitch variation · descriptive only</div>`; return; }
  const sp=Math.min(10,Math.floor(t-2));
  if(sp<10){ b.innerHTML=`<div class="pcl"><span>Measuring your pace · ${sp} of 10 s of speech</span>${lv()}</div><div class="pcprog"><i style="width:${sp*10}%"></i></div>`; return; }
  const w=PO_COACH.w=Math.round(Math.min(178,Math.max(104,(PO_COACH.w||140)+(Math.random()-.5)*10)));
  PO_COACH.pitch=(PO_COACH.pitch||Array.from({length:24},()=>16)).slice(1).concat(Math.round(6+Math.random()*20));
  b.innerHTML=`<div class="pcl"><span class="pcsm">Your pace</span><b class="pcw">${w}<small> WPM</small></b>${lv()}</div>
    <span class="pozone"><i></i><i></i><i></i><b style="left:${Math.min(97,Math.max(3,(w-80)/1.2))}%"></b></span><div class="pczl"><span>Slow</span><span>110–160</span><span>Fast</span></div>
    <svg class="pcpitch" viewBox="0 0 230 30" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" points="${PO_COACH.pitch.map((y,i)=>`${i*10},${30-y}`).join(' ')}"/></svg>
    <div class="pcsm">Pitch median 168 Hz · variation 42 Hz</div>${poCoachCue(w)}`;
}
/* At most one cue every 20 s after 10 s of speech; each stays 15 s. */
function poCoachCue(w){
  const t=PO_COACH.t-12; if(t<0||t%20>=15) return '';
  if(PO_COACH.focus!=='pace'&&Math.floor(t/20)%2===1) return `<p class="pccue">Possible ${PO_COACH.focus} suggestion: “less people” → “fewer people”. Use fewer for things you can count. Check the transcript against what you meant.</p>`;
  const cue=w>160?'Estimated pace is above your 110–160 WPM zone. Ease into your next sentence.':w<110?'Estimated pace is below your 110–160 WPM zone. Bring your next point forward.':'Estimated pace is in your zone. Pause briefly before your next point.';
  return `<p class="pccue">${cue}</p>`;
}
function poCoachReview(){
  poReview([
    {l:'Position',v:PO_COACH.pos,o:Object.keys(PO_CPOS).map(k=>[k,k.replace('-',' ').replace(/^./,c=>c.toUpperCase())]),f:v=>{ PO_COACH.pos=v; const el=$('#pocoach'); if(el) el.style.cssText=PO_CPOS[v]; }},
    {l:'Session',v:PO_COACH.meeting?'meeting':'practice',o:[['practice','Practice'],['meeting','A meeting is recording']],f:v=>{ PO_COACH.meeting=v==='meeting'; poCoach(true); }},
    {l:'Focus',v:PO_COACH.focus,o:[['pace','Speaking pace'],['grammar','Grammar'],['vocabulary','Vocabulary']],f:v=>{ PO_COACH.focus=v; }}
  ],SCENE_DESC.pocoach[0]);
}

/* ── Live Workspace ── */
const PO_RULES={'Subject–verb agreement':'A plural subject takes a plural verb (are, were, have). Only a singular subject takes is, was or has.','Word choice':'Some words are mixed up or used in a way that is not standard. Use the word whose meaning fits what you mean.','Word precision':'Choose the word that says exactly what you mean. A more specific word is clearer than a general one.'};
const PO_WS_FIX=[{said:'the slides was',sug:'the slides were',rule:'Subject–verb agreement',n:1,age:'2 min ago'},{said:'over their',sug:'over there',rule:'Word choice',n:1,age:'2 min ago'},{said:'very unique',sug:'unique',rule:'Word precision',n:2,age:'just now'},{said:'less people',sug:'fewer people',rule:'Word choice',n:1,age:'just now'}];
const PO_WS={tab:'Corrections',mode:'practice',ai:'on',fixes:PO_WS_FIX.slice(),clear:'2',pop:null,copied:false,checking:false,iv:null,said:true,note:''};
const PO_WS_TEXT='So the board pack is final, and the slides was ready by the door over their. Honestly the design is very unique, and, um, less people joined this week than last.';
function poWork(open){
  const el=poEl('powork','pofloat poworkwin'); el.setAttribute('data-podrag-root','');
  if(open){ PO_WS.pop=null; clearInterval(PO_WS.iv); PO_WS.iv=setInterval(()=>{ if(PO_WS.ai!=='on'||!$('#powork.on')) return; PO_WS.checking=true; poWorkDraw(); setTimeout(()=>{ PO_WS.checking=false; poWorkDraw(); },1300); },6000); }
  poWorkDraw(); poShow(el);
}
function poWorkDraw(){
  const el=$('#powork'); if(!el) return; const W=PO_WS, meet=W.mode==='meeting', basic=W.ai==='none';
  const fixes=W.fixes, text=W.said?W.text||PO_WS_TEXT:'';
  const rules=[...new Set(fixes.map(f=>f.rule))], rn=r=>rules.indexOf(r)+1;
  const status=W.checking?'Checking the last sentence…':meet?`Coaching this meeting${basic?' · pace and pitch only':''}`:basic?'Listening · pace and pitch only':'Listening · speak naturally';
  const warn={off:'Apple Intelligence is turned off, so word-choice suggestions are off. Basic grammar checks are on.',ready:'Apple Intelligence is still getting ready. Basic grammar checks are on.',none:'This Mac can’t run Apple Intelligence (it needs an Apple Silicon Mac on macOS 26 or later), so word-choice suggestions are off. Basic grammar checks are on.'}[W.ai];
  const marked=fixes.reduce((s,f,i)=>s.replace(esc(f.said),`<mark data-wfix="${i}" tabindex="0" class="r${rn(f.rule)}"><s>${esc(f.said)}</s> ${esc(f.sug)}<sup>${rn(f.rule)}</sup></mark>`),esc(text));
  const key=rules.length?`<div class="pwkey">${rules.map((r,i)=>`<p><b class="r${i+1}">${i+1}</b><span><b>${r}</b> · ${PO_RULES[r]}</span></p>`).join('')}</div>`:'';
  const pad=text?`<p class="pwtext">${marked}</p>${key}`:`<p class="pwempty">Your words appear here as you speak. Fixes show up right on your words.</p>`;
  const list=fixes.length?`<div class="pwlist">${fixes.map((f,i)=>`<div class="pwrow" data-wfix="${i}" tabindex="0"><div class="pwrl"><s>${esc(f.said)}</s>${f.n>1?` <span class="faint">×${f.n}</span>`:''} <span class="pwarr">→</span> <b>${esc(f.sug)}</b></div><div class="pwwhy">${f.rule} · ${f.age} · <a class="link" data-wa="nam" data-wi="${i}">Not a mistake</a></div></div>`).join('')}<div class="pwrow pwfill"><div class="pwrl"><s>um</s> <span class="pwarr">→</span> <b>pause instead</b></div><div class="pwwhy">Filler words · 3.1 per 100 words</div></div></div>`:`<p class="pwempty">Corrections show up here as you speak. Only you can see them.</p>`;
  const body=meet&&W.tab==='Corrections'?list:pad;
  const pf=W.pop!=null&&fixes[W.pop]?fixes[W.pop]:null;
  const count=W.copied?W.copied:fixes.length?`${fixes.length} ${meet?'corrections':'improvements'}`:'';
  const note=W.note||(meet?'Hidden from screen sharing · saved privately with this meeting':W.clear==='off'?'Stays on this Mac · cleared when you press Clear or close':'Stays on this Mac · cleared by Clear, selected timer or close');
  el.innerHTML=`<div class="pwh" data-podrag title="Drag to move, including to another display"><span class="pwgrip">${ico('grip')}</span><b>Live Workspace</b><span class="pwpriv" title="${meet?'Hidden from screen sharing · saved privately with this meeting':'Private · hidden from screen sharing'}">${ico('lock')}Private</span><button class="pox" data-wa="more" data-pomenu-anchor aria-label="More options" title="More options">⋯</button></div>
    <div class="pwstat"><span class="podot ${W.checking?'busy':'live'}"></span><span>${status}</span><span class="pwpace">Pace 142 WPM</span></div>
    ${warn?`<div class="pwwarn">${ico('info')}<span>${warn}${W.ai==='off'?' <a class="link" data-wa="ai">Turn on Apple Intelligence</a>':''}</span></div>`:''}
    ${meet?`<div class="ttabs pwtabs" role="tablist">${[['Corrections',fixes.length||''],['Transcript','']].map(([x,n])=>`<button role="tab" aria-selected="${W.tab===x}" data-wtab="${x}">${x}${n!==''?` <span class="chip-n">${n}</span>`:''}</button>`).join('')}</div>`:''}
    <div class="pwbody">${body}${pf?`<div class="pwpop" role="dialog" aria-label="Fix"><div><b>${pf.rule}</b></div><div class="pwwhy">${PO_RULES[pf.rule]}</div><div>Not: <s>${esc(pf.said)}</s> · Say: <b>${esc(pf.sug)}</b></div><div class="pwpopa"><a class="link" data-wa="nam">Not a mistake</a></div></div>`:''}</div>
    <div class="pwfoot"><span class="pwnote">${esc(note)}${count?`<br><b class="pwcount">${esc(count)}</b>`:''}</span><button class="btn" data-wa="done">Done</button><button class="btn primary" data-wa="copy" title="${fixes.length?'Copy the corrected text':'Copy the text'}"${text?'':' disabled'}>Copy</button></div>`;
  hydrate(el);
  el.onclick=e=>{ const a=e.target.closest('[data-wa]'), tb=e.target.closest('[data-wtab]'), fx=e.target.closest('[data-wfix]');
    if(tb){ W.tab=tb.dataset.wtab; W.pop=null; return poWorkDraw(); }
    if(fx&&!a&&!fx.classList.contains('pwrow')){ W.pop=+fx.dataset.wfix===W.pop?null:+fx.dataset.wfix; return poWorkDraw(); }
    if(!a) { if(W.pop!=null&&!e.target.closest('.pwpop')){ W.pop=null; poWorkDraw(); } return; }
    const k=a.dataset.wa;
    if(k==='done'){ poHide('powork'); clearInterval(PO_WS.iv); Object.assign(W,{fixes:PO_WS_FIX.slice(),said:true,text:'',pop:null}); }
    else if(k==='copy'){ W.copied='Copied'; poWorkDraw(); setTimeout(()=>{ W.copied=false; poWorkDraw(); },2000); }
    else if(k==='nam'){ const i=a.dataset.wi!=null?+a.dataset.wi:W.pop, f=fixes[i]; if(!f) return; W.note=`Not a mistake: ${f.said} · shown less from now on`; W.fixes=W.fixes.filter(x=>x!==f); W.pop=null; poWorkDraw(); setTimeout(()=>{ W.note=''; poWorkDraw(); },2200); }
    else if(k==='ai'){ toast('Opening System Settings › Apple Intelligence & Siri'); }
    else if(k==='more') poMenu(a,[...(text?[{l:'Clear now',a:'clear'}]:[]),...(meet?[]:[...(text?['-']:[]),{h:'Auto-clear'},...[['2','After 2 min'],['5','After 5 min'],['10','After 10 min'],['off','Off']].map(([v,l])=>({l,a:'auto:'+v,on:W.clear===v}))])],p=>{ if(p==='clear'){ W.fixes=[]; W.said=false; W.text=''; W.pop=null; } else W.clear=p.split(':')[1]; poWorkDraw(); });
  };
}
function poWorkReview(){
  poReview([
    {l:'Session',v:PO_WS.mode,o:[['practice','Practice'],['meeting','Coaching a meeting']],f:v=>{ PO_WS.mode=v; poWorkDraw(); }},
    {l:'Apple Intelligence',v:PO_WS.ai,o:[['on','On'],['off','Turned off'],['ready','Getting ready'],['none','Not on this Mac']],f:v=>{ PO_WS.ai=v; poWorkDraw(); }},
    {l:'Content',v:'some',o:[['some','4 fixes'],['reset','Start again']],f:v=>{ if(v==='reset'){ Object.assign(PO_WS,{fixes:PO_WS_FIX.slice(),said:true,text:'',pop:null}); poWorkDraw(); } }}
  ],SCENE_DESC.powork[0]);
}

/* ── Meeting card (reminder corner) ── */
const PO_MEET={state:'finish',titled:true,run:0,copied:false};
function poMeet(state){
  PO_MEET.state=state; const M=PO_MEET, el=poEl('pomeet','pofloat pomeetcard'); el.setAttribute('data-podrag-root','');
  const title=M.titled?'Team sync':'Meeting at 10:30', len='24 min';
  poRecTitle(state==='rec');
  if(state==='rec'){ el.classList.remove('on'); return; }
  const step=(t,done)=>`<div class="pmstep${done===1?' done':done===2?' todo':''}">${done===1?ico('check'):done===2?'<i class="pmtodo" aria-hidden="true"></i>':'<span class="pospin dark" aria-hidden="true"></span>'}<span>${t}</span></div>`;
  let body='', acts='';
  if(state==='finish') body=`<p class="pmhead">Recording stopped · ${len}</p>${step('Recording saved',1)}${step('Finishing the transcript',0)}${step('Writing the notes',2)}<p class="pmnote">You can close this; OfficeKit keeps going and saves the notes.</p>`;
  else if(state==='write'){ body=`<p class="pmhead">${len} · 3,412 words</p>${step('Transcript saved · in History',1)}${step('Writing the notes · about 20 s',0)}`; acts=`<button class="btn" data-mc="transcript">Open transcript</button>`; }
  else if(state==='saved'){ body=`<p class="pmhead">${len} · 2 action items · Saved meetings · <a class="link" data-mc="notes">3 coaching tips</a></p><p class="pmsum">Summary: The Q4 board pack is final, and the design review moves to Thursday at 14:00.</p>`; acts=`<button class="btn primary" data-mc="notes">Open notes</button><button class="btn" data-mc="copy">${M.copied?'Copied':'Copy notes'}</button><button class="btn" data-mc="close">Close</button>`; }
  else if(state==='empty'){ body=`<p class="pmhead bad">No speech was heard</p><p class="pmnote">Nothing was saved. Check that the right microphone is selected in Sound settings, then record again.</p>`; acts=`<button class="btn primary" data-mc="recorder">Open Meeting recorder</button><button class="btn" data-mc="close">Close</button>`; }
  else if(state==='failed'){ body=`<p class="pmhead bad">The notes weren’t made</p>${step('Transcript saved · in History',1)}<div class="pmstep bad">${ico('x')}<span>Writing the notes · could not finish</span></div>`; acts=`<button class="btn primary" data-mc="transcript">Open transcript</button><button class="btn" data-mc="retry">Try again</button><button class="btn" data-mc="close">Close</button>`; }
  el.innerHTML=`<div class="pmh" data-podrag><span class="pmic">${ico('mic')}</span><b title="${title}">${state==='saved'?title+' notes saved':title}</b><button class="pox" data-mc="close" aria-label="Close" title="Close · Esc">${ico('x')}</button></div><div class="pmb">${body}</div>${acts?`<div class="pmacts">${acts}</div>`:''}`;
  el.onclick=e=>{ const a=e.target.closest('[data-mc]'); if(!a) return; const k=a.dataset.mc;
    if(k==='close'){ poHide('pomeet'); M.run++; }
    else if(k==='copy'){ M.copied=true; poMeet('saved'); setTimeout(()=>{ M.copied=false; if(M.state==='saved') poMeet('saved'); },1400); }
    else if(k==='retry'){ poMeetFlow('write'); }
    else if(k==='notes'||k==='transcript'||k==='recorder'){ poHide('pomeet'); M.run++; poReviewOff(); const s=SPECS.meeting_notes; if(s){ const t=tstate(s); t.phase=k==='recorder'?null:'done'; t.rt=k==='transcript'?'Transcript':'Notes'; } winAway(false); openToolNav('meeting_notes'); }
  };
  poShow(el); countButtons();
}
async function poMeetFlow(from){
  const run=++PO_MEET.run; const seq=from==='write'?['write','saved']:['finish','write','saved'];
  for(const s of seq){ if(run!==PO_MEET.run) return; poMeet(s); if(s!=='saved') await sleep(s==='finish'?2600:3200); }
}
function poMeetReview(){
  poReview([
    {l:'State',v:'flow',o:[['flow','Play from Stop'],['rec','Recording (menu bar)'],['finish','Finishing'],['write','Writing notes'],['saved','Saved'],['empty','No speech'],['failed','Notes failed']],f:v=>{ PO_MEET.run++; v==='flow'?poMeetFlow():poMeet(v); }},
    {l:'Title',v:PO_MEET.titled?'cal':'none',o:[['cal','From the calendar'],['none','No calendar event']],f:v=>{ PO_MEET.titled=v==='cal'; if(PO_MEET.state!=='rec') poMeet(PO_MEET.state); }}
  ],SCENE_DESC.pomeet[0]);
}

/* ── Ergonomics companion ── */
const PO_COMP_K={
  water:{i:'drop',t:'Time for a sip?',c:'Have some water when it suits you.',p:'Done'},
  break:{i:'heart',t:'A little stretch?',c:'Step away and move comfortably for a moment.',p:'Start break',r:{t:'Follow me!',ms:20,s:[['Reach up high','Breathe in slowly, stretch tall.'],['Lean to the left','Hold it, keep breathing.'],['Lean to the right','Hold it, keep breathing.'],['Roll your shoulders','Loose and easy.']]}},
  eyes:{i:'eye',t:'Give your eyes a little rest?',c:'Look away from your screen into the distance.',p:'Start eye rest',r:{t:'Rest your eyes',ms:7,s:[['Look far away','Pick something about 20 feet (6 m) away and let your eyes soften.'],['Blink slowly','Close your eyes gently, then open them. Repeat.'],['Look side to side','Follow my gaze slowly from left to right, keeping your head relaxed.']]}},
  posture:{i:'user',t:'A comfortable reset?',c:'Your head has stayed tilted from your comfortable baseline.',p:'Done'},
  meeting:{i:'cal',t:'Your next meeting',c:''},
  call:{i:'mic',t:'Call in progress',c:'Your microphone is in use by Zoom.'}
};
const PO_COMP={kind:'eyes',meet:'soon',phase:'ready',preview:false,step:0,left:0,iv:null,cd:299,fb:'',teaser:false,fail:'none'};
const PO_COMP_FAIL={update:'Could not update this reminder. Try again.',refresh:'Could not refresh this reminder. Reopen OfficeKit to try again.',unavail:'Desktop reminders are unavailable. Reopen OfficeKit to try again.',anim:'Animation unavailable. Your reminder controls still work.'};
const PO_ASK='Record a transcript, or just coach your speaking? Nothing is recorded unless you choose Record.';
function poComp(kind,preview){
  Object.assign(PO_COMP,{kind,preview:!!preview,phase:'ready',step:0,cd:PO_COMP.meet==='soon'?299:0,fb:preview?'Preview · no reminder schedule is changed.':['refresh','unavail','anim'].includes(PO_COMP.fail)?PO_COMP_FAIL[PO_COMP.fail]:''});
  clearInterval(PO_COMP.iv); PO_COMP.iv=setInterval(()=>{ const C=PO_COMP; if(!$('#pocomp.on')) return;
    if(C.phase==='active'){ C.left--; if(C.left<=0){ C.step++; const r=PO_COMP_K[C.kind].r; if(C.step>=r.s.length) C.phase='complete'; else C.left=r.ms; } poCompDraw(); }
    else if(C.kind==='meeting'&&C.meet==='soon'&&C.cd>0){ C.cd--; const n=$('#pocd'); if(n) n.textContent=`${Math.floor(C.cd/60)}:${String(C.cd%60).padStart(2,'0')}`; } },1000);
  poCompDraw();
}
function poCompDraw(){
  const C=PO_COMP, K=PO_COMP_K[C.kind], el=poEl('pocomp','pofloat pocompcard'); el.setAttribute('data-podrag-root','');
  const meet=C.kind==='meeting', call=C.kind==='call', offer=meet&&C.meet==='offer', starting=meet&&C.meet!=='soon';
  let title=K.t, copy=K.c, detail='', clock='', btns=[], link='';
  if(meet){ copy=starting?'Starting now · Work':'Design review · Work'; clock=offer?'':starting?'<span class="pcclock now">Now<small>starting</small></span>':`<span class="pcclock"><b id="pocd">${Math.floor(C.cd/60)}:${String(C.cd%60).padStart(2,'0')}</b><small>to start</small></span>`; if(starting) title='Design review'; }
  if(C.phase==='active'){ const r=K.r; title=r.t; copy=`Step ${C.step+1} of ${r.s.length}: ${r.s[C.step][0]}. ${r.s[C.step][1]}`; clock=`<span class="pcclock"><b>0:${String(C.left).padStart(2,'0')}</b></span>`; }
  else if(C.phase==='complete'){ title='A little refreshed?'; copy='Nice work. The next reminder comes at its usual time.'; btns=[['done','Done',1]]; }
  else if(C.preview&&meet){ link='<a class="link" data-cm="close">Close preview</a>'; }
  else if(call||offer){ detail=PO_ASK; btns=[['record',call?'Record this call':'Record this meeting',1],['coach','Coach me']]; link='<a class="link" data-cm="later">Not now</a>'; }
  else if(meet){ btns=[[starting?'join':'calendar',starting?'Join':'Open Calendar',1]]; link='<a class="link" data-cm="later">Hide this meeting</a>'; }
  else btns=[[K.r?'start':'done',K.p,1],['snooze','Snooze · 5 min']];
  const more=C.phase==='ready'&&!meet&&!call, tease=C.teaser&&C.phase==='ready'&&!C.preview;
  if(tease){ btns=[]; link=''; }
  el.classList.toggle('poteaser',tease); el.setAttribute('aria-hidden',tease?'true':'false');
  el.innerHTML=`<div class="pcdrag" data-podrag title="Drag to move"><i></i></div>
    <div class="pchd">${more||C.preview?`<button class="pox" data-cm="more" data-pomenu-anchor aria-label="More" title="More">⋯</button>`:''}<button class="pox" data-cm="close" aria-label="Close" title="Close · Esc">${ico('x')}</button></div>
    <div class="pcmain"><span class="pcpic ${C.kind}">${ico(K.i)}</span><div class="pctx"><div class="pctt"><b>${esc(title)}</b>${clock}</div><p>${esc(copy)}</p>${detail?`<p class="pcask">${esc(detail)}</p>`:''}</div></div>
    ${C.phase==='active'?`<div class="pcprog"><i style="width:${(C.step/K.r.s.length+((K.r.ms-C.left)/K.r.ms)/K.r.s.length)*100}%"></i></div>`:''}
    ${btns.length||link?`<div class="pcacts">${btns.map(b=>`<button class="btn${b[2]?' primary':''}" data-cm="${b[0]}">${b[1]}</button>`).join('')}${link}</div>`:''}
    ${C.fb?`<p class="pcfb">${esc(C.fb)}</p>`:''}`;
  el.onclick=e=>{ const a=e.target.closest('[data-cm]'); if(!a||el.classList.contains('poteaser')) return; const k=a.dataset.cm;
    if(C.fail==='update'&&['done','snooze','later'].includes(k)){ C.fb=PO_COMP_FAIL.update; return poCompDraw(); }
    if(k==='coach'&&MB.rec){ C.fb='A meeting recording is running. Speech Coach coaches it while it is on.'; return poCompDraw(); }
    if(k==='coach'&&$('#pocoach.on')){ C.fb='Speech Coach is already listening.'; return poCompDraw(); }
    if(k==='more') return poMenu(a,[...(C.preview?[{l:'Replay',a:'replay'}]:[]),{l:'Pause all · 1 hour',a:'pause'}],p=>{ if(p==='replay'){ growFrom(el); } else { poHide('pocomp'); toast('Reminders paused for 1 hour'); } });
    if(k==='start'){ C.phase='active'; C.step=0; C.left=K.r.ms; return poCompDraw(); }
    poHide('pocomp');
    if(k==='snooze') toast('Snoozed · 5 min');
    else if(k==='join') toast('Opening the meeting link in Zoom');
    else if(k==='calendar') toast('Opening Calendar');
    else if(k==='coach'){ PO_WS.mode='meeting'; PO_COACH.meeting=true; poWork(true); poCoach(true); }
    else if(k==='record'){ poRecTitle(true); toast(call?'Recording this call · stop it from the menu bar':'Recording this meeting · stop it from the menu bar'); const run=++PO_MEET.run; setTimeout(()=>{ if(run===PO_MEET.run) poMeetFlow(); },4000); }
  };
  poShow(el); countButtons();
}
function poCompReview(){
  poReview([
    {l:'Reminder',v:PO_COMP.kind,o:[['water','Water'],['break','Move & stretch'],['eyes','Eye rest'],['posture','Head angle'],['meeting','Meeting'],['call','Call in progress']],f:v=>poComp(v,false)},
    {l:'Meeting',v:PO_COMP.meet,o:[['soon','5 min before'],['start','Starting, with a link'],['offer','Offer to record']],f:v=>{ PO_COMP.meet=v; poComp(PO_COMP.kind,false); }},
    {l:'Shows as',v:PO_COMP.teaser?'teaser':'due',o:[['due','Due now'],['teaser','Fading in (2 min before)']],f:v=>{ PO_COMP.teaser=v==='teaser'; poCompDraw(); }},
    {l:'Fails',v:PO_COMP.fail,o:[['none','Nothing'],['update','Updating'],['refresh','Refreshing'],['unavail','Reminders unavailable'],['anim','Animation']],f:v=>{ PO_COMP.fail=v; poComp(PO_COMP.kind,false); }}
  ],SCENE_DESC.pocomp[0]);
}

/* ── Places in the app that open these ── */
(()=>{ const er=BESPOKE['ergonomics-timer'];
  BESPOKE['ergonomics-timer']=(spec,v,t)=>{ er(spec,v,t); const o=v.onclick;
    v.onclick=e=>{ if(e.target.closest('[data-er]')){ if(gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) poComp('eyes',true); return; } o&&o(e); }; };
})();
document.addEventListener('click',e=>{ // Speech Coach: Start a practice session opens the HUD and the Live Workspace
  if(!e.target.closest('#b-act')||!st.spec) return; const c=st.spec.custom;
  setTimeout(()=>{ const ts=st.spec&&tstate(st.spec);
    if(c==='speech-coach'&&ts){ if(ts.live){ PO_WS.mode='practice'; PO_COACH.meeting=false; poCoach(true); poWork(true); } else { poHide('pocoach'); poHide('powork'); clearInterval(PO_COACH.iv); } }
    if(c==='meeting-notes'&&ts) poRecTitle(!!ts.rec);
  },0);
});

/* ── Keyboard for the overlays (capture phase, so the app's own keys don't also fire) ── */
document.addEventListener('keydown',e=>{
  const typing=/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)||document.activeElement.isContentEditable;
  if(e.key==='Escape'&&(poMenuClose()||poAreaCancel()||poHudCancel())){ e.preventDefault(); e.stopPropagation(); return; }
  const box=$('#capcard'), hc=box.classList.contains('pocap')&&box.classList.contains('on')&&PO_CAP.cards.find(c=>c.id===PO_CAP.hover);
  if(hc&&!typing){
    const K={c:'copy',t:'text',s:'save',e:'edit',k:'crop',a:'aggressive',z:'restore',d:'compare',f:'finder','1':'convert:JPEG','2':'convert:WebP','3':'convert:AVIF'};
    let a=null; if(e.metaKey&&e.key==='Backspace') a='dismiss'; else if(e.metaKey&&e.key.toLowerCase()==='m') a='priv:'+(hc.priv==='mask'?'off':'mask'); else if(e.metaKey&&e.key===',') a='settings'; else if(e.metaKey&&K[e.key.toLowerCase()]) a=K[e.key.toLowerCase()]; else if(e.key===' ') a='ql'; else if(e.key==='Escape') a='dismiss';
    if(a){ e.preventDefault(); e.stopPropagation(); poCapAct(hc,a); return; }
  }
  if(e.key==='Escape'&&$('#powork.on')&&PO_WS.pop!=null){ e.preventDefault(); e.stopPropagation(); PO_WS.pop=null; poWorkDraw(); return; }
  if(e.key==='Escape'&&$('#pocomp.on')&&!$('#sheet.on')){ e.preventDefault(); e.stopPropagation(); poHide('pocomp'); return; }
  if(e.key==='Escape'&&$('#pomeet.on')&&!$('#sheet.on')){ e.preventDefault(); e.stopPropagation(); poHide('pomeet'); return; }
  if((e.key==='ArrowLeft'||e.key==='ArrowRight')&&$('#powork.on')&&!typing&&!(st.spec&&st.spec.custom==='screenshot-editor'&&!$('#win').classList.contains('away'))){ e.preventDefault(); PO_WS.tab=e.key==='ArrowLeft'?'Corrections':'Transcript'; PO_WS.pop=null; poWorkDraw(); return; }
  poSeKey(e,typing);
},true);
document.addEventListener('keyup',e=>{ if(e.key===' '&&PO.se&&PO.se.ts.pan){ PO.se.ts.pan=0; PO.se.draw(); } });

/* ── Screenshot Editor (exempt from the 3-button limit) ── */
const PO_SE={sample:'ui',scr:'on',rbg:'ok',clip:'ok',load:'ok',lastFrame:null};
const SE_COL=['#e5484d','#f59e0b','#10b981','#4f46e5','#111111'], SE_HL=['#facc15','#fb923c','#4ade80','#60a5fa','#f472b6'];
const SE_STAMPS={check:['✓','#10b981'],question:['?','#4f46e5'],x:['✕','#e5484d'],alert:['!','#f59e0b'],heart:['♥','#e5484d']};
const SE_SHAPES=['Rectangle','Rounded','Circle','Line'], SE_FR={None:'transparent',Sunset:'linear-gradient(135deg,#ff9a8b,#ff6a88 55%,#ff99ac)',Ocean:'linear-gradient(135deg,#2e9cdb,#4f46e5)',Mint:'linear-gradient(135deg,#43e97b,#38f9d7)',Amber:'linear-gradient(135deg,#f6d365,#fda085)',Sky:'linear-gradient(135deg,#a1c4fd,#c2e9fb)',Peach:'linear-gradient(135deg,#ffecd2,#fcb69f)',Graphite:'linear-gradient(135deg,#434343,#000)',Dusk:'linear-gradient(135deg,#5f2c82,#49a09d)'};
const SE_LINES=['Quarterly review · Q4 2026','Revenue  $1.24M  ▲ 12%','Active customers  8,412','Churn  2.1%','Export to CSV'];
const SE_PX=2880/620; // image pixels per canvas unit
const SE_TIP={Select:'Select · click a mark to edit it',Pen:'Freehand selected · draw on the image',Arrow:'Arrow selected · drag from tail to tip',Highlight:'Highlight selected · drag over an area',Text:'Text selected · click where the text should go',Stamps:'Click to place · drag to point at something',Eraser:'Annotation eraser · drag across marks to remove them',Crop:'Crop selected · drag a rectangle',Blur:'Blur selected · drag over sensitive detail',Mask:'Opaque mask selected · drag over sensitive detail',Pixelate:'Pixelate selected · drag over an area',Frame:'Frame selected · choose a backdrop for the saved image'};
const SE_SHTIP={Rectangle:'Rectangle selected · drag over an area',Rounded:'Rounded rectangle selected · drag over an area',Circle:'Circle selected · drag over an area',Line:'Line selected · drag from start to end'};
function poSeReview(){
  const redraw=()=>PO.se&&PO.se.draw();
  poReview([
    {l:'Image',v:PO_SE.sample,o:[['ui','UI screenshot'],['photo','Photo']],f:v=>{ PO_SE.sample=v; if(PO.se){ Object.assign(PO.se.ts,{marks:[],undo:[],redo:[],crop:null,cropped:null,rbg:null,bgRem:null,ocr:null,sel:-1,status:'Image ready.'}); } redraw(); }},
    {l:'Screen Recording',v:PO_SE.scr,o:[['on','Allowed'],['off','Not allowed']],f:v=>{ PO_SE.scr=v; redraw(); }},
    {l:'Opening a file',v:PO_SE.load,o:[['ok','Works'],['big','Over 64 MB'],['mp','Over 40 MP'],['heic','A HEIC file'],['paste','Paste fails']],f:v=>PO_SE.load=v},
    {l:'Remove background',v:PO_SE.rbg,o:[['ok','Available'],['os','Needs macOS 14'],['app','Needs the OfficeKit app']],f:v=>{ PO_SE.rbg=v; redraw(); }},
    {l:'Clipboard',v:PO_SE.clip,o:[['ok','Works'],['fail','Fails']],f:v=>PO_SE.clip=v}
  ],SCENE_DESC.pose[0]);
}
BESPOKE['screenshot-editor']=(spec,v,t)=>{
  const ts=tstate(spec);
  const D={tool:'Shapes',shape:'Rectangle',stamp:'check',marks:[],undo:[],redo:[],sel:-1,c:'#e5484d',hl:'#facc15',sw:3,swp:'M',tsz:'M',ssz:'M',blk:'M',fill:1,border:0,oc:'#ffffff',ow:2,mk:'#111111',frame:'None',pad:'M',cor:'12',shadow:1,zoom:64,rot:0,ratio:'Free',fmt:'PNG · lossless',status:'',ox:0,oy:0};
  for(const k in D) if(ts[k]===undefined) ts[k]=Array.isArray(D[k])?[]:D[k];
  if(!SE_SHAPES.includes(ts.shape)) ts.shape='Rectangle';
  const photo=()=>PO_SE.sample==='photo';
  const dims=()=>{ let w=ts.cropped?Math.round(ts.cropped.w*SE_PX):2880, h=ts.cropped?Math.round(ts.cropped.h*SE_PX):1800; if(ts.rot%180) [w,h]=[h,w]; return [w,h]; };
  const snap=()=>{ ts.undo.push(JSON.stringify({m:ts.marks,c:ts.cropped,r:ts.rot,b:ts.bgRem})); if(ts.undo.length>20) ts.undo.shift(); ts.redo=[]; };
  const restore=s=>{ const o=JSON.parse(s); ts.marks=o.m; ts.cropped=o.c; ts.rot=o.r; ts.bgRem=o.b; ts.sel=-1; };
  const cur=()=>JSON.stringify({m:ts.marks,c:ts.cropped,r:ts.rot,b:ts.bgRem});
  const say=m=>{ ts.status=m; };
  const bbox=m=>m.k==='arrow'||m.k==='line'?{x:Math.min(m.x,m.x+m.w),y:Math.min(m.y,m.y+m.h),w:Math.abs(m.w),h:Math.abs(m.h)}:m.k==='pen'?(()=>{ const xs=m.pts.map(p=>p[0]),ys=m.pts.map(p=>p[1]); return {x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)}; })():m.k==='stamp'?{x:m.x-m.s/2,y:m.y-m.s/2,w:m.s,h:m.s}:m.k==='text'?{x:m.x,y:m.y,w:Math.max(40,Math.max(...m.lines.map(l=>l.length))*m.fs*.55),h:m.lines.length*m.fs*1.3}:{x:m.x,y:m.y,w:m.w,h:m.h};
  const hit=p=>{ for(let i=ts.marks.length-1;i>=0;i--){ const b=bbox(ts.marks[i]); if(p.x>=b.x-6&&p.x<=b.x+b.w+6&&p.y>=b.y-6&&p.y<=b.y+b.h+6) return i; } return -1; };
  const cross=(a,b)=>!(b.x>a.x+a.w||b.x+b.w<a.x||b.y>a.y+a.h||b.y+b.h<a.y);
  const SZ={S:22,M:30,L:40}, TSZ={S:13,M:16,L:22,XL:30}, WSZ={S:2,M:3,L:6,XL:10}, BLK={S:6,M:10,L:16};
  const markHTML=(m,i)=>{
    const sel=i===ts.sel?' sesel':'', st=`left:${m.x}px;top:${m.y}px;width:${m.w}px;height:${m.h}px`;
    if(m.k==='box') return `<div class="semk${sel}" data-mi="${i}" style="${st};border:${m.sw}px solid ${m.c};border-radius:${m.shape==='Circle'?'50%':m.shape==='Rounded'?'14px':'3px'}"></div>`;
    if(m.k==='hl') return `<div class="semk${sel}" data-mi="${i}" style="${st};${m.fill?`background:${m.c}59;`:''}${m.border?`box-shadow:inset 0 0 0 2px ${m.c};`:''}border-radius:2px"></div>`;
    if(m.k==='blur') return `<div class="semk seblur${sel}" data-mi="${i}" style="${st}"></div>`;
    if(m.k==='mask') return `<div class="semk${sel}" data-mi="${i}" style="${st};background:${m.c}"></div>`;
    if(m.k==='pix') return `<div class="semk sepix${sel}" data-mi="${i}" style="${st};--b:${m.b}px"></div>`;
    if(m.k==='text') return `<div class="semk setext${sel}" data-mi="${i}" style="left:${m.x}px;top:${m.y}px;font-size:${m.fs}px;color:${m.c};${m.ow?`-webkit-text-stroke:${Math.min(4,m.ow/2)}px ${m.oc};paint-order:stroke fill;`:''}"${ts.editing===i?' contenteditable="true" spellcheck="false"':''}>${m.lines.map(esc).join('<br>')||'&#8203;'}</div>`;
    if(m.k==='stamp'){ const [g,c]=SE_STAMPS[m.stamp]; return `${m.tail?`<svg class="sesvg"><line x1="${m.tail.x}" y1="${m.tail.y}" x2="${m.x}" y2="${m.y}" stroke="${c}" stroke-width="3" stroke-linecap="round"/><circle cx="${m.tail.x}" cy="${m.tail.y}" r="4" fill="${c}"/></svg>`:''}<div class="semk sestamp${sel}" data-mi="${i}" style="left:${m.x-m.s/2}px;top:${m.y-m.s/2}px;width:${m.s}px;height:${m.s}px;background:${c};font-size:${m.s*.55}px">${g}</div>`; }
    const b=bbox(m), pad=`left:${b.x-8}px;top:${b.y-8}px;width:${b.w+16}px;height:${b.h+16}px`;
    const svg=inner=>`<svg class="sesvg">${inner}</svg><div class="semk sehit${sel}" data-mi="${i}" style="${pad}"></div>`;
    if(m.k==='line') return svg(`<line x1="${m.x}" y1="${m.y}" x2="${m.x+m.w}" y2="${m.y+m.h}" stroke="${m.c}" stroke-width="${m.sw}" stroke-linecap="round"/>`);
    if(m.k==='arrow'){ const a=Math.atan2(m.h,m.w), L=10+m.sw*2, x2=m.x+m.w, y2=m.y+m.h; return svg(`<line x1="${m.x}" y1="${m.y}" x2="${x2}" y2="${y2}" stroke="${m.c}" stroke-width="${m.sw}" stroke-linecap="round"/><path d="M${x2-L*Math.cos(a-.45)} ${y2-L*Math.sin(a-.45)}L${x2} ${y2}L${x2-L*Math.cos(a+.45)} ${y2-L*Math.sin(a+.45)}" fill="none" stroke="${m.c}" stroke-width="${m.sw}" stroke-linecap="round" stroke-linejoin="round"/>`); }
    if(m.k==='pen') return svg(`<polyline points="${m.pts.map(p=>p.join(',')).join(' ')}" fill="none" stroke="${m.c}" stroke-width="${m.sw}" stroke-linecap="round" stroke-linejoin="round"/>`);
    return '';
  };
  const uiScene=()=>`<div style="height:30px;background:#ececf1;display:flex;gap:6px;align-items:center;padding:0 10px"><i style="width:10px;height:10px;border-radius:50%;background:#ff5f57"></i><i style="width:10px;height:10px;border-radius:50%;background:#febc2e"></i><i style="width:10px;height:10px;border-radius:50%;background:#28c840"></i></div>
    <div style="padding:22px 28px">${SE_LINES.map((l,i)=>{ const on=ts.ocr&&ts.ocr.phase==='ready'&&ts.tool==='Copy text', ch=on&&ts.ocr.chosen.includes(i); return `<div data-ln="${i}" style="${i===0?'font:700 20px var(--display);margin-bottom:16px':'font-size:14px;margin-bottom:12px'};${on?`outline:1.5px solid ${ch?'var(--accent)':'oklch(51% .22 277 / .35)'};outline-offset:3px;border-radius:2px;cursor:pointer;${ch?'background:oklch(51% .22 277 / .12)':''}`:''}">${l}</div>`; }).join('')}<div style="display:flex;gap:6px;align-items:flex-end;height:90px;margin-top:10px">${[40,62,48,75,58,88,70].map(h=>`<i style="flex:1;height:${h}%;background:oklch(70% .12 277);border-radius:3px"></i>`).join('')}</div></div>`;
  const SUBJ=[{n:'Mug',x:150,y:150,w:130,h:180},{n:'Plant',x:360,y:96,w:140,h:240}];
  const photoScene=()=>{ const rb=ts.rbg, bg=ts.bgRem;
    const back=bg?(bg==='None'?'repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/14px 14px':bg==='White'?'#fff':ts.rbgc||'#dbeafe'):'linear-gradient(180deg,#f3d9b8 0 62%,#b98a5e 62%)';
    return `<div style="position:absolute;inset:0;background:${back}"></div>${bg||!rb?'':''}
    ${(!bg||ts.keep[0])?`<div style="position:absolute;left:170px;top:190px;width:90px;height:130px;border-radius:8px 8px 18px 18px;background:linear-gradient(90deg,#3b5bdb,#5c7cfa)"></div><div style="position:absolute;left:252px;top:216px;width:34px;height:56px;border:9px solid #4263eb;border-left:0;border-radius:0 26px 26px 0"></div>`:''}
    ${(!bg||ts.keep[1])?`<div style="position:absolute;left:392px;top:250px;width:80px;height:80px;background:#c2703d;clip-path:polygon(0 0,100% 0,85% 100%,15% 100%)"></div>${[[372,110,-25],[420,96,8],[448,130,32],[392,150,-48],[440,170,58]].map(([x,y,r])=>`<div style="position:absolute;left:${x}px;top:${y}px;width:40px;height:120px;border-radius:50%;background:#2f9e44;transform:rotate(${r}deg);transform-origin:50% 100%"></div>`).join('')}`:''}
    ${rb&&rb.phase==='pick'?SUBJ.map((s,i)=>`<div class="sesubj${ts.keep[i]?' keep':''}" data-subj="${i}" style="left:${s.x}px;top:${s.y}px;width:${s.w}px;height:${s.h}px"><span>${ts.keep[i]?'Keep':'Drop'} · ${s.n}</span></div>`).join(''):''}`;
  };
  const strip=()=>{
    const swatches=(list,key)=>`<span class="sesw">${list.map(c=>`<button class="seswb" data-sv="${key}" data-val="${c}" aria-label="Color ${c}" aria-pressed="${ts[key]===c}" style="--c:${c}"></button>`).join('')}<label class="seswb secustom" title="Custom color" style="--c:${list.includes(ts[key])?'conic-gradient(red,yellow,lime,cyan,blue,magenta,red)':ts[key]}"><input type="color" value="${ts[key]}" data-sv="${key}" aria-label="Custom color"></label></span>`;
    const seg=(key,opts)=>`<div class="seg">${opts.map(o=>`<button aria-pressed="${String(ts[key])===String(o)}" data-sv="${key}" data-val="${o}">${o}</button>`).join('')}</div>`;
    const width=`<span class="faint">Width</span>${seg('swp',['S','M','L','XL'])}<input type="range" min="1" max="32" value="${ts.sw}" data-sv="sw" aria-label="Width" class="serange"><span class="mono faint sepx">${ts.sw} px</span>`;
    const outline=`<span class="sepopw"><a class="link" data-se="outline">Outline <span class="sedot" style="background:${ts.ow?ts.oc:'transparent'};box-shadow:inset 0 0 0 1px var(--line-2)"></span></a>${ts.outOpen?`<div class="sepop" role="dialog" aria-label="Outline"><div class="sepr"><span>Outline color</span>${swatches(['#ffffff','#111111','#e5484d','#4f46e5'],'oc')}</div><label class="sepr"><span>Outline width</span><input type="range" min="1" max="32" value="${ts.ow||1}" data-sv="ow"><span class="mono">${ts.ow} px</span></label><a class="link" data-se="nooutline">No outline</a></div>`:''}</span>`;
    const selm=ts.sel>=0&&ts.marks[ts.sel];
    if(ts.rbg){ const r=ts.rbg; if(r.phase!=='pick') return `<b>Remove background</b><span class="pospin dark"></span><span class="faint">${r.phase==='finding'?'Finding subjects…':'Removing the background…'}</span>`;
      return `<b>Remove background</b><span class="faint">Click a subject to keep or drop it</span><span class="faint">Background</span>${seg('rbgb',['None','White','Color'])}${ts.rbgb==='Color'?`<label class="seswb secustom" style="--c:${ts.rbgc||'#dbeafe'}"><input type="color" value="${ts.rbgc||'#dbeafe'}" data-sv="rbgc" aria-label="Background color"></label>`:''}`; }
    if(selm&&ts.tool==='Select'){ const b=bbox(selm); return `<b>${{box:selm.shape,hl:'Highlight',blur:'Blur',mask:'Mask',pix:'Pixelate',text:'Text',stamp:'Stamp',line:'Line',arrow:'Arrow',pen:'Pen'}[selm.k]}</b><span class="faint">${selm.k==='text'?'Double-click to edit · Delete removes it':'Drag to move or resize · Delete removes it'}</span><span class="sepopw"><a class="link" data-se="pos">Position…</a>${ts.posOpen?`<div class="sepop" role="dialog" aria-label="Position">${[['X',b.x],['Y',b.y],['W',b.w],['H',b.h]].map(([l,n])=>`<label class="sepr"><span>${l}</span><input class="input mono" type="number" value="${Math.round(n*SE_PX)}" data-pos="${l}" aria-label="${l}"><span class="faint">px</span></label>`).join('')}</div>`:''}</span><a class="link red" data-se="del">Delete</a>`; }
    switch(ts.tool){
      case 'Select': return `<b>Select</b><span class="faint">Click annotation to select · drag to move or resize</span>`;
      case 'Pen': return `<b>Pen</b><span class="faint">Color</span>${swatches(SE_COL,'c')}${width}`;
      case 'Shapes': return `<b>${ts.shape==='Rounded'?'Rounded rectangle':ts.shape}</b><span class="faint">R cycles</span><span class="faint">Color</span>${swatches(SE_COL,'c')}${width}`;
      case 'Arrow': return `<b>Arrow</b><span class="faint">Color</span>${swatches(SE_COL,'c')}${width}${outline}`;
      case 'Highlight': return `<b>Highlight</b><span class="faint">Color</span>${swatches(SE_HL,'hl')}<div class="seg"><button aria-pressed="${!!ts.fill}" data-sv="fill">Fill</button><button aria-pressed="${!!ts.border}" data-sv="border">Border</button></div><span class="faint">Fill is translucent; border stays solid</span>`;
      case 'Text': return `<b>Text</b><span class="faint">Color</span>${swatches(SE_COL,'c')}<span class="faint">Size</span>${seg('tsz',['S','M','L','XL'])}${outline}`;
      case 'Stamps': return `<b>Stamps</b><span class="sesw">${Object.entries(SE_STAMPS).map(([k,[g,c]])=>`<button class="sestampb" data-sv="stamp" data-val="${k}" aria-pressed="${ts.stamp===k}" aria-label="${k}" style="--c:${c}">${g}</button>`).join('')}</span><span class="faint">Size</span>${seg('ssz',['S','M','L'])}<span class="faint">Click to place · drag to point at something</span>`;
      case 'Eraser': return `<b>Eraser</b><span class="faint">Drag across marks to remove them</span>`;
      case 'Crop': return `<b>Crop</b><a class="link acc" data-se="auto">Auto ⇧C</a><a class="link ${ts.panel?'acc':''}" data-se="panel" aria-pressed="${!!ts.panel}">Panel ⇧P${ts.panel?' · on':''}</a><span class="faint">Ratio</span>${seg('ratio',['Free','Original','1:1','16:9','4:3'])}<span class="mono faint">${ts.crop?`Size ${Math.round(ts.crop.w*SE_PX)} × ${Math.round(ts.crop.h*SE_PX)}`:ts.panel?'Panel · click a card, dialog or window to crop to it':'Drag over the image'}</span>`;
      case 'Blur': return `<b>Blur</b><span class="faint">Strong blur · drag over sensitive detail</span>`;
      case 'Mask': return `<b>Mask</b><span class="faint">Color</span><span class="sesw">${[['#111111','Black'],['#ffffff','White']].map(([c,l])=>`<button class="seswb" data-sv="mk" data-val="${c}" aria-pressed="${ts.mk===c}" aria-label="${l}" title="${l}" style="--c:${c}"></button>`).join('')}</span><span class="faint">Fully opaque · nothing underneath is kept in the saved image</span>`;
      case 'Pixelate': return `<b>Pixelate</b><span class="faint">Block size</span>${seg('blk',['S','M','L'])}`;
      case 'Frame': return `<b>Frame</b><span class="sesw">${Object.keys(SE_FR).map(k=>`<button title="${k}" aria-label="${k}" data-sv="frame" data-val="${k}" aria-pressed="${ts.frame===k}" class="sefrb" style="--c:${k==='None'?'repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/8px 8px':SE_FR[k]}"></button>`).join('')}</span><span class="faint">Padding</span>${seg('pad',['S','M','L'])}<span class="faint">Corners</span>${seg('cor',['0','12','24'])}<span class="seshadow" role="switch" aria-checked="${!!ts.shadow}" aria-label="Shadow" data-sv="shadow" tabindex="0" title="Soft shadow under the screenshot"><span class="faint">Shadow</span><span class="sw"></span></span>`;
      case 'Copy text': { const o=ts.ocr||{}; if(o.phase==='reading') return `<b>Copy text</b><span class="pospin dark"></span><span class="chip-n">Reading text…</span>`;
        if(o.phase==='none') return `<b>Copy text</b><span class="chip-n">No text found in this image.</span>`;
        return `<b>Copy text</b><span class="chip-n">${o.chosen&&o.chosen.length?`${o.chosen.length} of ${SE_LINES.length} lines chosen`:`All ${SE_LINES.length} lines`} · English</span><span class="faint">Click a line · ⇧-click adds or drops · drag a box · Esc clears · ⌘C copies</span>`; }
    }
    return '';
  };
  const tipFor=k=>k==='Shapes'?SE_SHTIP[ts.shape]:SE_TIP[k]||'';
  const draw=()=>{
    PO.se={ts,draw,act,spec};
    if(!ts.img){
      const err={big:'Choose an image between 1 byte and 64 MB.',mp:'This image exceeds the 40 million pixel editor limit.',heic:'Choose a PNG, JPEG, WebP or TIFF image.'}[ts.loadErr]||ts.loadErr||'';
      v.innerHTML=`<div style="padding:28px"><div class="tool">${PO_SE.scr==='off'?`<div class="sebanner">${ico('info')}<span><b>Screen Recording is off.</b> Screenshot capture needs it. Choosing a file still works. <a class="link">Open System Settings</a></span></div>`:''}<div class="drop" data-drop style="min-height:280px;flex-direction:column;justify-content:center;text-align:center"><span class="di">${ico('img')}</span><div><b>Drop an image or screenshot</b><span>PNG, JPEG, WebP or TIFF · up to 64 MB and 40 MP · <a class="link" data-se="capture">Capture area</a> · <a class="link" data-se="paste">Paste from clipboard ⌘V</a></span></div><button class="btn" data-se="open" style="margin:8px auto 0">${ico('plus')}Choose image…</button><a class="link" data-se="cbsettings" style="font-size:12px">Capture bar settings</a>${err?`<p class="seerr" role="alert">${esc(err)}</p>`:''}</div></div></div>`;
      hydrate(v); ownBar('',[]); return; }
    const [W,H]=dims(), fr=ts.frame!=='None', padp={S:.06,M:.1,L:.16}[ts.pad], pp=Math.round(620*padp);
    const RAIL=[['Select','V','pointer'],['Pen','P','pen'],['Shapes','R','shapes'],['Arrow','A','arrow'],['Highlight','H','marker'],['Text','T','type'],['Stamps','N','stamp'],['Eraser','E','eraser'],'|',['Crop','C','crop'],['Blur','B','drop2'],['Mask','M','maskbox'],['Pixelate','X','pixels'],['Remove background','⇧R','img'],['Frame','F','frame'],['Copy text','G','scan']];
    const rbgOff=PO_SE.rbg!=='ok'?{os:'Needs macOS 14',app:'Needs the OfficeKit app'}[PO_SE.rbg]:'';
    const cropBox=ts.crop?`<div class="secrop" style="left:${ts.crop.x}px;top:${ts.crop.y}px;width:${ts.crop.w}px;height:${ts.crop.h}px"><span class="mono">${Math.round(ts.crop.w*SE_PX)} × ${Math.round(ts.crop.h*SE_PX)}</span></div>`:'';
    const vp=ts.cropped, scale=ts.zoom/64*(ts.rot%180?.62:1);
    const canvas=`<div id="secanvas" class="${ts.pan?'sepan':''}" style="position:absolute;left:${vp?-vp.x:0}px;top:${vp?-vp.y:0}px;width:620px;height:388px;overflow:hidden;background:#fbfbfd;color:#1d1d24;cursor:${ts.pan?'grab':ts.tool==='Select'?'default':'crosshair'}">${photo()?photoScene():uiScene()}${ts.marks.map(markHTML).join('')}${cropBox}</div>`;
    setHtml(v,`<div class="seed" style="display:flex;flex-direction:column;min-height:560px;height:100%">
      <div class="sehead"><b style="font-size:13.5px">${photo()?'IMG_2041.jpg':'Screenshot 2026-12-18 at 10.31.png'}</b><span class="faint mono" style="font-size:12px">${W} × ${H}${fr?` · framed ${Math.round(W*(1+2*padp))} × ${Math.round(H*(1+2*padp))}`:''}</span><a class="link" data-se="imgmenu" data-pomenu-anchor title="Image menu: replace, rotate or clear">Image ▾</a>
        <span style="margin-left:auto;display:flex;gap:4px;align-items:center"><button class="tbtn" title="Undo · ⌘Z" aria-label="Undo" data-se="undo"${ts.undo.length?'':' disabled'}>${ico('undo')}</button><button class="tbtn" title="Redo · ⇧⌘Z" aria-label="Redo" data-se="redo"${ts.redo.length?'':' disabled'}>${ico('redo')}</button><a class="link" data-se="zout" title="Zoom out · ⌘−">−</a><span class="faint mono sezoom" aria-live="polite">${ts.zoom}%</span><a class="link" data-se="zin" title="Zoom in · ⌘+">+</a><a class="link" data-se="fit" title="Fit to view · ⌘0">Fit ⌘0</a><a class="link" data-se="keys" title="Keyboard shortcuts · ?">?</a></span></div>
      <div style="flex:1;display:grid;grid-template-columns:56px 1fr;gap:12px;padding:12px 20px;min-height:0">
        <div class="toolrail" aria-label="Annotation tools">${RAIL.map(r=>r==='|'?'<i class="sesep"></i>':`<button aria-pressed="${r[0]===ts.tool||(r[0]==='Remove background'&&!!ts.rbg)}" data-st="${r[0]}" data-k="${r[1]}" title="${r[0]==='Remove background'&&rbgOff?`Remove background, unavailable: ${rbgOff}`:r[0]==='Shapes'?`Shapes · ${ts.shape} · R`:`${r[0]} · ${r[1]}`}" aria-label="${r[0]}"${r[0]==='Remove background'&&rbgOff?' class="seoff"':''}${r[0]==='Shapes'?' data-pomenu-anchor':''}>${ico(r[2])}</button>`).join('')}</div>
        <div style="display:grid;grid-template-rows:auto 1fr;gap:10px;min-width:0"><div class="optstrip sestrip">${strip()}</div>
          <div class="wsurface" style="display:grid;place-items:center;padding:24px;background:repeating-conic-gradient(var(--raised) 0 25%,var(--card) 0 50%) 0 0/16px 16px">
            <div class="seframe" style="transform:translate(${ts.ox}px,${ts.oy}px) rotate(${ts.rot}deg) scale(${scale});padding:${fr?pp+'px':'0'};background:${SE_FR[ts.frame]};border-radius:${fr?Math.round(+ts.cor*1.2)+'px':'0'}"><div class="sevp" style="position:relative;width:${vp?vp.w:620}px;height:${vp?vp.h:388}px;overflow:hidden;border-radius:${fr?ts.cor+'px':'4px'};box-shadow:${!fr||ts.shadow?'0 10px 30px -10px oklch(0% 0 0 / .35)':'none'}">${canvas}</div></div></div></div></div></div>`);
    hydrate(v);
    if(ts.editing!=null){ const ed=v.querySelector('[contenteditable]'); if(ed){ ed.focus(); const r=document.createRange(); r.selectNodeContents(ed); r.collapse(false); const s=getSelection(); s.removeAllRanges(); s.addRange(r); ed.onblur=()=>finishText(); } }
    const copyImg={l:'Copy',kc:['⌘','C'],fn:paidOr(t,'Image editor',()=>{ PO_SE.clip==='fail'?(say('Clipboard access failed.'),draw()):toast('Copied the edited image'+(fr?' with its frame':'')); })};
    const save={l:'Save',kc:['⌘','S'],p:ts.tool!=='Copy text',fn:paidOr(t,'Image editor',()=>act('save'))};
    ts.copyFn=copyImg.fn; ts.saveFn=save.fn;
    const fmt=`<a class="link" data-sefmt data-pomenu-anchor title="Save format">${esc(ts.fmt)} ▾</a>`, msg=ts.status?esc(ts.status)+' · ':'';
    if(ts.crop) return ownBar(esc(ts.status||'Crop ready. Enter applies · Esc cancels.'),[{l:'Cancel',fn:()=>act('cropcancel')},{l:'Apply crop',p:1,kc:['↩'],fn:()=>act('cropapply')}]);
    if(ts.rbg) return ownBar(esc(ts.status||''),[{l:'Cancel',fn:()=>act('rbgcancel')},{l:'Remove background',p:1,dis:ts.rbg.phase!=='pick',fn:()=>act('rbgapply')}]);
    if(ts.tool==='Copy text'&&ts.ocr&&ts.ocr.phase==='ready'){ const n=ts.ocr.chosen.length; return ownBar(msg+fmt,[copyImg,save,{l:n?`Copy ${n} line${n>1?'s':''}`:'Copy text',p:1,fn:()=>act('copytext')}]); }
    ownBar(msg+`${ts.marks.length} mark${ts.marks.length===1?'':'s'} · `+fmt,[copyImg,save]);
  };
  const finishText=()=>{ const i=ts.editing; if(i==null) return; const ed=v.querySelector('[contenteditable]'); ts.editing=null; const m=ts.marks[i]; if(!m) return draw();
    let lines=(ed?ed.innerText:m.lines.join('\n')).replace(/​/g,'').split('\n'); while(lines.length&&!lines[lines.length-1].trim()) lines.pop();
    if(!lines.length){ ts.marks.splice(i,1); ts.sel=-1; say('Annotation removed. Undo restores it.'); return draw(); }
    const all=lines.join('\n'); let cut=false; if(lines.length>20){ lines=lines.slice(0,20); cut=true; } if(all.length>200){ let n=0; lines=lines.map(l=>{ const r=l.slice(0,Math.max(0,200-n)); n+=r.length; return r; }).filter((l,j)=>l||j===0); cut=true; }
    m.lines=lines; ts.sel=i; ts.tool='Select'; say(cut?'Text saved. It was cut to 20 lines and 200 characters.':'Text saved. Select to move; double-click to edit.'); draw(); };
  const placeAt=(p,q)=>{ // q: end of a drag, or null for a click
    const tool=ts.tool, dx=q?q.x-p.x:0, dy=q?q.y-p.y:0, box=q?{x:Math.min(p.x,q.x),y:Math.min(p.y,q.y),w:Math.abs(dx),h:Math.abs(dy)}:null;
    const def=(w,h)=>({x:p.x-w/2,y:p.y-h/2,w,h});
    let m=null;
    if(tool==='Shapes') m=ts.shape==='Line'?{k:'line',x:p.x,y:p.y,w:q?dx:90,h:q?dy:0,c:ts.c,sw:ts.sw}:{k:'box',shape:ts.shape,...(box||def(ts.shape==='Circle'?80:120,ts.shape==='Circle'?80:56)),c:ts.c,sw:ts.sw};
    else if(tool==='Arrow') m=q?{k:'arrow',x:p.x,y:p.y,w:dx,h:dy,c:ts.c,sw:ts.sw}:{k:'arrow',x:p.x-80,y:p.y-46,w:80,h:46,c:ts.c,sw:ts.sw};
    else if(tool==='Highlight') m={k:'hl',...(box||def(160,24)),c:ts.hl,fill:ts.fill,border:ts.border};
    else if(tool==='Blur') m={k:'blur',...(box||def(140,28))};
    else if(tool==='Mask') m={k:'mask',...(box||def(140,28)),c:ts.mk};
    else if(tool==='Pixelate') m={k:'pix',...(box||def(140,28)),b:BLK[ts.blk]};
    else if(tool==='Stamps') m=q?{k:'stamp',stamp:ts.stamp,x:q.x,y:q.y,s:SZ[ts.ssz],tail:{x:p.x,y:p.y}}:{k:'stamp',stamp:ts.stamp,x:p.x,y:p.y,s:SZ[ts.ssz]};
    else if(tool==='Text'){ snap(); ts.marks.push({k:'text',x:p.x,y:p.y-10,lines:[''],c:ts.c,fs:TSZ[ts.tsz],ow:ts.ow,oc:ts.oc}); ts.editing=ts.marks.length-1; say('Annotation text. Enter adds a line; Escape or a click outside finishes.'); return draw(); }
    if(!m) return; if(m.w!==undefined&&m.k!=='line'&&m.k!=='arrow'&&(m.w<4||m.h<4)) return;
    snap(); ts.marks.push(m); ts.sel=-1; say(tool==='Stamps'&&q?'Stamp callout placed':'Annotation added · Undo removes it'); draw();
  };
  const act=(k,arg)=>{
    if(k==='save'){ const ext={'PNG · lossless':'png','PNG · optimized':'png',JPEG:'jpg',WebP:'webp'}[ts.fmt]; toast(`Saved ${photo()?'IMG_2041':'Screenshot 2026-12-18 at 10.31'} edited.${ext} · ${ts.fmt}${ts.fmt==='PNG · optimized'?' · sent to Media Toolkit':''}`); say('Saved'); return draw(); }
    if(k==='copytext'){ if(PO_SE.clip==='fail'){ say('Clipboard access failed.'); return draw(); } const n=ts.ocr.chosen.length||SE_LINES.length; toast(`Copied ${n} line${n>1?'s':''}`); return; }
    if(k==='cropcancel'){ ts.crop=null; say('Crop cancelled. The image is unchanged.'); return draw(); }
    if(k==='cropapply'){ snap(); ts.cropped={...ts.crop}; ts.crop=null; ts.panel=0; say('Crop applied. Undo restores the full image.'); return draw(); }
    if(k==='rbgcancel'){ ts.rbg=null; ts.tool='Select'; say('The image is unchanged.'); return draw(); }
    if(k==='rbgapply'){ ts.rbg.phase='removing'; say(''); draw(); setTimeout(()=>{ if(!ts.rbg) return; snap(); ts.bgRem=ts.rbgb||'None'; ts.rbg=null; ts.tool='Select'; say('Background removed · Undo brings it back'); draw(); },1100); return; }
    if(k==='undo'||k==='redo'){ const from=k==='undo'?ts.undo:ts.redo, to=k==='undo'?ts.redo:ts.undo; if(!from.length) return; to.push(cur()); restore(from.pop()); say(k==='undo'?'Undone':'Redone'); return draw(); }
    if(k==='zoom'){ const Z=[25,33,50,64,75,100,150,200,300]; const i=Z.indexOf(ts.zoom); ts.zoom=arg===0?64:Z[Math.max(0,Math.min(Z.length-1,(i<0?3:i)+arg))]; if(arg===0){ ts.ox=ts.oy=0; } return draw(); }
    if(k==='auto'){ ts.tool='Crop'; if(ts.cropped||photo()){ ts.crop=null; say('No plain border found · the image already fills its edges'); } else { ts.crop={x:12,y:8,w:596,h:372}; say('Found the edges · trimmed a plain border · Enter applies'); } return draw(); }
    if(k==='panel'){ ts.tool='Crop'; ts.panel=!ts.panel; say(ts.panel?'Panel · click a card, dialog or window to crop to it':'Crop selected · drag a rectangle'); return draw(); }
    if(k==='tool'){ const was=ts.tool; ts.tool=arg; ts.sel=-1; ts.posOpen=ts.outOpen=0; if(ts.crop&&arg!=='Crop') ts.crop=null;
      if(arg==='Shapes'&&was==='Shapes') ts.shape=SE_SHAPES[(SE_SHAPES.indexOf(ts.shape)+1)%4];
      if(arg==='Frame'&&ts.frame==='None') ts.frame=PO_SE.lastFrame||'Ocean';
      if(arg==='Copy text'){ ts.ocr={phase:'reading',chosen:[]}; say('Reading text…'); draw(); setTimeout(()=>{ if(!ts.ocr) return; ts.ocr.phase=photo()?'none':'ready'; say(photo()?'No text found in this image.':''); if(st.spec===spec) draw(); },900); return; }
      if(arg==='Remove background'){ if(PO_SE.rbg!=='ok'){ ts.tool=was; say('Remove background · '+{os:'Needs macOS 14',app:'Needs the OfficeKit app'}[PO_SE.rbg]); return draw(); }
        if(!photo()){ ts.tool='Crop'; ts.panel=1; say('This looks like a screenshot, not a photo · Panel is on: click the card or window to keep'); return draw(); }
        ts.tool='Remove background'; ts.rbg={phase:'finding'}; ts.keep=[1,1]; ts.rbgb=ts.rbgb||'None'; say(''); draw(); setTimeout(()=>{ if(!ts.rbg) return; ts.rbg.phase='pick'; say('Click a subject to keep or drop it.'); draw(); },900); return; }
      say(tipFor(ts.tool)); return draw(); }
  };
  /* clicks: head, rail, strip */
  v.onclick=e=>{ const s=e.target.closest('[data-se]'), r=e.target.closest('[data-st]'), sv=e.target.closest('[data-sv]:not(input)');
    if(s){ const k=s.dataset.se;
      if(k==='open'||k==='paste'||k==='capture'){ const L=PO_SE.load; if(k==='paste'&&L==='paste'){ ts.loadErr='Clipboard image access failed. Choose an image file or press ⌘V to paste.'; return draw(); }
        if(k!=='capture'&&['big','mp','heic'].includes(L)){ ts.loadErr=L; return draw(); } if(k==='capture'&&PO_SE.scr==='off'){ ts.loadErr='Screen Recording is off, so OfficeKit can’t capture the screen. Choosing a file still works.'; return draw(); }
        ts.img=1; ts.loadErr=null; say(k==='paste'?'Pasted image · Image ready.':'Image ready.'); return draw(); }
      if(k==='cbsettings'){ renderSettings('screenshots'); return; }
      if(k==='imgmenu') return poMenu(s,[{l:'Replace image…',a:'replace'},{l:'Rotate 90° right',a:'rotr'},{l:'Rotate 90° left',a:'rotl'},'-',{l:'Capture bar settings',a:'cbs'},'-',{l:'Clear image',a:'clear',red:1}],a=>{
        if(a==='replace'){ PO_SE.sample=PO_SE.sample==='ui'?'photo':'ui'; Object.assign(ts,{marks:[],undo:[],redo:[],crop:null,cropped:null,rbg:null,bgRem:null,ocr:null,sel:-1,rot:0}); say('Image ready.'); const rv=$('#poreview'); if(rv&&!rv.hidden&&PO.reviewFor===SCENE_DESC.pose[0]) poSeReview(); }
        else if(a==='rotr'||a==='rotl'){ snap(); ts.rot=(ts.rot+(a==='rotr'?90:270))%360; say(a==='rotr'?'Image rotated 90° clockwise. Undo restores the previous orientation.':'Image rotated 90° counter-clockwise. Undo restores the previous orientation.'); }
        else if(a==='cbs'){ renderSettings('screenshots'); return; }
        else if(a==='clear'){ Object.assign(ts,{img:0,marks:[],undo:[],redo:[],crop:null,cropped:null,rbg:null,bgRem:null,ocr:null,sel:-1,rot:0,status:''}); }
        draw(); });
      if(k==='undo'||k==='redo') return act(k);
      if(k==='zin') return act('zoom',1); if(k==='zout') return act('zoom',-1); if(k==='fit') return act('zoom',0);
      if(k==='keys') return poSeKeys();
      if(k==='auto'||k==='panel') return act(k);
      if(k==='outline'){ ts.outOpen=!ts.outOpen; return draw(); } if(k==='nooutline'){ ts.ow=0; ts.outOpen=0; return draw(); }
      if(k==='pos'){ ts.posOpen=!ts.posOpen; return draw(); }
      if(k==='del'){ snap(); ts.marks.splice(ts.sel,1); ts.sel=-1; ts.posOpen=0; say('Annotation removed. Undo restores it.'); return draw(); }
      return; }
    if(r){ const k=r.dataset.st;
      if(k==='Shapes'){ if(ts.tool!=='Shapes') act('tool','Shapes'); { const a=v.querySelector('[data-st="Shapes"]'); poMenu({getBoundingClientRect:()=>{ const b=a.getBoundingClientRect(); return {left:b.right+6,right:b.right+6,top:b.top,bottom:b.top-4}; }},SE_SHAPES.map(x=>({l:x,a:x,k:'R',on:x===ts.shape})),x=>{ ts.shape=x; say(SE_SHTIP[x]); draw(); }); } return; }
      return act('tool',k); }
    if(sv){ const key=sv.dataset.sv, val=sv.dataset.val;
      if(key==='fill'||key==='border'){ ts[key]=ts[key]?0:1; if(!ts.fill&&!ts.border) ts.fill=1; }
      else if(key==='shadow') ts.shadow=ts.shadow?0:1;
      else if(key==='swp'){ ts.sw=WSZ[val]; }
      else if(key==='frame'){ ts.frame=val; if(val!=='None') PO_SE.lastFrame=val; }
      else if(key==='rbgb'){ ts.rbgb=val; }
      else ts[key]=val;
      if(['c','sw'].includes(key)&&ts.sel>=0&&ts.marks[ts.sel]) ts.marks[ts.sel][key]=ts[key];
      return draw(); }
  };
  v.oninput=e=>{ const el=e.target, key=el.dataset.sv;
    if(key==='sw'||key==='ow'){ ts[key]=+el.value; if(key==='sw'&&ts.sel>=0&&ts.marks[ts.sel]) ts.marks[ts.sel].sw=ts.sw; const px=el.parentElement.querySelector(key==='sw'?'.sepx':'.mono'); if(px) px.textContent=el.value+' px'; clearTimeout(ts.rt); ts.rt=setTimeout(draw,260); return; }
    if(key&&el.type==='color'){ ts[key]=el.value; clearTimeout(ts.rt); ts.rt=setTimeout(draw,200); return; }
    if(el.dataset.pos&&ts.sel>=0){ const m=ts.marks[ts.sel], n=(+el.value||0)/SE_PX, f=el.dataset.pos; if(f==='X') m.x=n; if(f==='Y') m.y=n; if(f==='W'&&m.w!==undefined) m.w=Math.max(4,n); if(f==='H'&&m.h!==undefined) m.h=Math.max(4,n); const keep=document.activeElement.dataset.pos; draw(); const i=v.querySelector(`[data-pos="${keep}"]`); if(i){ i.focus(); const L=i.value.length; try{ i.setSelectionRange(L,L); }catch(_){} } }
  };
  v.ondblclick=e=>{ const mk=e.target.closest('.setext'); if(mk){ ts.editing=+mk.dataset.mi; draw(); } };
  /* pointer: draw, drag-to-move, eraser, crop, panel, subjects */
  v.onpointerdown=e=>{
    const cv=e.target.closest('#secanvas'); if(!cv||e.button!==0||e.target.closest('[contenteditable]')) return;
    if(ts.editing!=null){ finishText(); return; }
    const b=cv.getBoundingClientRect(), sc=b.width/620, P=ev=>({x:Math.round((ev.clientX-b.left)/sc),y:Math.round((ev.clientY-b.top)/(b.height/388))});
    const p0=P(e), pts=[[p0.x,p0.y]]; let p1=p0, moved=false;
    if(ts.pan){ const ox=ts.ox, oy=ts.oy, sx=e.clientX, sy=e.clientY, fr=v.querySelector('.seframe');
      const mv=ev=>{ ts.ox=ox+ev.clientX-sx; ts.oy=oy+ev.clientY-sy; fr.style.transform=`translate(${ts.ox}px,${ts.oy}px) rotate(${ts.rot}deg) scale(${ts.zoom/64*(ts.rot%180?.62:1)})`; };
      const up=()=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); }; addEventListener('pointermove',mv); addEventListener('pointerup',up); return; }
    const mi=e.target.closest('[data-mi]'), hi=ts.tool==='Select'?(mi?+mi.dataset.mi:hit(p0)):-1, orig=hi>=0?JSON.stringify(ts.marks[hi]):null, before=hi>=0?cur():null;
    const lnHit=e.target.closest('[data-ln]'), shift=e.shiftKey;
    const rb=document.createElement('div'); rb.className='serb'+(ts.tool==='Eraser'?' erase':'');
    e.preventDefault();
    const mv=ev=>{ p1=P(ev); if(!moved&&Math.hypot(p1.x-p0.x,p1.y-p0.y)<6) return; moved=true; pts.push([p1.x,p1.y]);
      if(hi>=0){ const o=JSON.parse(orig), m=ts.marks[hi], dx=p1.x-p0.x, dy=p1.y-p0.y; m.x=o.x+dx; m.y=o.y+dy; if(o.pts) m.pts=o.pts.map(q=>[q[0]+dx,q[1]+dy]); if(o.tail) m.tail={x:o.tail.x+dx,y:o.tail.y+dy}; const el=cv.querySelectorAll(`[data-mi="${hi}"]`); if(el.length&&!['line','arrow','pen'].includes(m.k)&&!o.tail){ const bx=bbox(m); el[0].style.left=(m.k==='stamp'?bx.x:m.x)+'px'; el[0].style.top=(m.k==='stamp'?bx.y:m.y)+'px'; } return; }
      if(!rb.isConnected) cv.appendChild(rb);
      Object.assign(rb.style,{left:Math.min(p0.x,p1.x)+'px',top:Math.min(p0.y,p1.y)+'px',width:Math.abs(p1.x-p0.x)+'px',height:Math.abs(p1.y-p0.y)+'px'}); };
    const up=ev=>{ removeEventListener('pointermove',mv); removeEventListener('pointerup',up); if(rb.isConnected) rb.remove();
      const box={x:Math.min(p0.x,p1.x),y:Math.min(p0.y,p1.y),w:Math.abs(p1.x-p0.x),h:Math.abs(p1.y-p0.y)};
      if(ts.tool==='Select'){ if(hi>=0&&moved){ ts.undo.push(before); ts.redo=[]; ts.sel=hi; say('Drag to move or resize · Delete removes it'); } else { ts.sel=hi; ts.posOpen=0; say(hi>=0?(ts.marks[hi].k==='text'?'Double-click to edit · Delete removes it':'Drag to move or resize · Delete removes it'):SE_TIP.Select); } return draw(); }
      if(ts.rbg){ if(ts.rbg.phase!=='pick') return; const si=SUBJ.findIndex(s=>p0.x>=s.x&&p0.x<=s.x+s.w&&p0.y>=s.y&&p0.y<=s.y+s.h);
        if(si<0){ say('That is background. Click a subject to keep or drop it.'); return draw(); }
        if(ts.keep[si]&&ts.keep.filter(Boolean).length===1){ say('Keep at least one subject.'); return draw(); }
        ts.keep[si]=ts.keep[si]?0:1; say(`${SUBJ[si].n} ${ts.keep[si]?'kept':'dropped'}`); return draw(); }
      if(ts.tool==='Crop'){ if(ts.panel&&!moved){ if(photo()||p0.y<30){ say(photo()?'No separate panel here · click inside a card, dialog or window':'No panel found there · click inside a card, dialog or window'); return draw(); }
          ts.crop=p0.y>250?{x:28,y:262,w:564,h:112}:{x:20,y:42,w:580,h:338}; say(`Found the panel · ${Math.round(ts.crop.w*SE_PX)} × ${Math.round(ts.crop.h*SE_PX)} px · Enter applies`); return draw(); }
        if(moved&&box.w>8&&box.h>8){ const R={'1:1':1,'16:9':16/9,'4:3':4/3,Original:620/388}[ts.ratio]; if(R) box.h=Math.min(388-box.y,Math.round(box.w/R)); ts.crop=box; say('Crop ready. Enter applies · Esc cancels.'); return draw(); } return; }
      if(ts.tool==='Eraser'){ const area=moved?box:{x:p0.x-4,y:p0.y-4,w:8,h:8}; const keep=ts.marks.filter(m=>!cross(area,bbox(m)));
        if(keep.length===ts.marks.length){ say('No annotation crossed. Original image pixels are unchanged.'); return draw(); }
        snap(); const n=ts.marks.length-keep.length; ts.marks=keep; ts.sel=-1; say(n>1?`${n} annotations removed. Undo restores them.`:'Annotation removed. Undo restores it.'); return draw(); }
      if(ts.tool==='Pen'){ if(!moved||pts.length<2) return; snap(); ts.marks.push({k:'pen',pts:pts.slice(0,512),c:ts.c,sw:ts.sw}); say('Annotation added · Undo removes it'); return draw(); }
      if(ts.tool==='Copy text'){ if(!ts.ocr||ts.ocr.phase!=='ready') return; const c=ts.ocr.chosen;
        if(moved){ const cb=cv.getBoundingClientRect(); ts.ocr.chosen=[...cv.querySelectorAll('[data-ln]')].filter(el=>{ const r=el.getBoundingClientRect(); return cross(box,{x:(r.left-cb.left)/sc,y:(r.top-cb.top)/sc,w:r.width/sc,h:r.height/sc}); }).map(el=>+el.dataset.ln); }
        else if(lnHit){ const i=+lnHit.dataset.ln; ts.ocr.chosen=shift?(c.includes(i)?c.filter(x=>x!==i):[...c,i]):(c.length===1&&c[0]===i?[]:[i]); }
        say(''); return draw(); }
      if(ts.tool==='Frame') return;
      placeAt(p0,moved?p1:null);
    };
    addEventListener('pointermove',mv); addEventListener('pointerup',up);
  };
  ts.finishText=finishText; ts.placeAt=placeAt;
  draw();
};
function poSeKeys(){
  const R=[['V P R A H T N E C B M X F','Select, Pen, Shapes (R again cycles), Arrow, Highlight, Text, Stamps, Eraser, Crop, Blur, Mask, Pixelate, Frame'],['⇧R','Remove the background (click a subject to keep or drop it)'],['↩','Place a mark in the centre, or apply a crop'],['Stamps','Click to place a stamp · drag to point it at something'],['⇧C','Auto crop · find the content’s edges, then Enter applies'],['G','Copy text · click lines or drag a box to choose, ⌘C copies'],['⇧P','Crop to a panel · click a card, dialog or window, then Enter applies'],['esc','Cancel a crop, or clear the selection'],['Space','Hold to pan the image'],['← → ↑ ↓','Move the selected mark · ⇧ moves 10 px · ⌥ resizes it'],['⌫','Remove the selected mark'],['⌘Z · ⇧⌘Z','Undo · redo'],['⌘+ ⌘− ⌘0','Zoom in · zoom out · fit'],['⌘S · ⌘C','Save · copy the edited image'],['?','Show this sheet']];
  sheet(`<h2>Keyboard shortcuts</h2><dl class="sekeys">${R.map(([k,d])=>`<dt>${k.split(' ').map(x=>x.length<=3||/^[⌘⇧]/.test(x)?`<span class="kc">${x}</span>`:`<span class="faint">${x}</span>`).join('')}</dt><dd>${d}</dd>`).join('')}</dl><div class="acts"><button class="btn primary" data-act="close">Close</button></div>`,true);
}
function poSeKey(e,typing){
  const se=PO.se; if(!se||st.spec!==se.spec||st.view!=='tool'||$('#win').classList.contains('away')) return;
  if($('#sheet.on,#pal.on,#setup.on,#launcher.on,#clip.on,#snip.on')) return;
  const ts=se.ts, stop=()=>{ e.preventDefault(); e.stopPropagation(); };
  if(ts.editing!=null){ if(e.key==='Escape'){ stop(); ts.finishText(); } return; }
  if(typing||!ts.img) return;
  const k=e.key, mod=e.metaKey||e.ctrlKey;
  if(mod&&k.toLowerCase()==='z'){ stop(); return se.act(e.shiftKey?'redo':'undo'); }
  if(mod&&(k==='='||k==='+')){ stop(); return se.act('zoom',1); }
  if(mod&&k==='-'){ stop(); return se.act('zoom',-1); }
  if(mod&&k==='0'){ stop(); return se.act('zoom',0); }
  if(mod&&k.toLowerCase()==='s'){ stop(); return !ts.crop&&!ts.rbg&&ts.saveFn&&ts.saveFn(); }
  if(mod&&k.toLowerCase()==='c'){ stop(); return ts.tool==='Copy text'&&ts.ocr&&ts.ocr.phase==='ready'?se.act('copytext'):!ts.crop&&!ts.rbg&&ts.copyFn&&ts.copyFn(); }
  if(mod||e.altKey&&!k.startsWith('Arrow')) return;
  if(k==='Escape'){ if(ts.crop){ stop(); return se.act('cropcancel'); } if(ts.rbg){ stop(); return se.act('rbgcancel'); } if(ts.ocr&&ts.ocr.chosen&&ts.ocr.chosen.length){ stop(); ts.ocr.chosen=[]; return se.draw(); } if(ts.sel>=0||ts.posOpen||ts.outOpen){ stop(); ts.sel=-1; ts.posOpen=ts.outOpen=0; return se.draw(); } return; }
  if(k==='Enter'){ stop(); if(ts.crop) return se.act('cropapply'); if(ts.rbg&&ts.rbg.phase==='pick') return se.act('rbgapply'); return ts.placeAt({x:310,y:194},null); }
  if(k===' '){ stop(); if(!ts.pan){ ts.pan=1; ts.status='Pan view · drag to move the image'; se.draw(); } return; }
  if(k==='?'){ stop(); return poSeKeys(); }
  if((k==='Delete'||k==='Backspace')&&ts.sel>=0){ stop(); ts.undo.push(JSON.stringify({m:ts.marks,c:ts.cropped,r:ts.rot,b:ts.bgRem})); ts.marks.splice(ts.sel,1); ts.sel=-1; ts.status='Annotation removed. Undo restores it.'; return se.draw(); }
  if(k.startsWith('Arrow')&&ts.sel>=0){ e.preventDefault(); /* not stopped: the app still sees a non-Option key and drops its hold-Option timer */ const m=ts.marks[ts.sel], d=e.shiftKey?10:1, dx=k==='ArrowLeft'?-d:k==='ArrowRight'?d:0, dy=k==='ArrowUp'?-d:k==='ArrowDown'?d:0;
    if(e.altKey&&m.w!==undefined){ m.w=Math.max(4,m.w+dx); m.h=Math.max(4,m.h+dy); } else { m.x+=dx; m.y+=dy; if(m.pts) m.pts=m.pts.map(p=>[p[0]+dx,p[1]+dy]); if(m.tail) m.tail={x:m.tail.x+dx,y:m.tail.y+dy}; }
    return se.draw(); }
  if(e.shiftKey){ const S={R:'Remove background',C:'auto',P:'panel'}[k.toUpperCase()]; if(S){ stop(); return S==='Remove background'?se.act('tool',S):se.act(S); } return; }
  const T={v:'Select',p:'Pen',r:'Shapes',a:'Arrow',h:'Highlight',t:'Text',n:'Stamps',e:'Eraser',c:'Crop',b:'Blur',m:'Mask',x:'Pixelate',f:'Frame',g:'Copy text'}[k.toLowerCase()];
  if(T){ stop(); se.act('tool',T); }
}
document.addEventListener('click',e=>{ // the dock's save-format caret
  const f=e.target.closest('[data-sefmt]'); if(!f||!PO.se) return; e.stopPropagation(); const ts=PO.se.ts;
  poMenu(f,['PNG · lossless','PNG · optimized','JPEG','WebP'].map(x=>({l:x,a:x,on:x===ts.fmt})),x=>{ ts.fmt=x; PO.se.draw(); });
});

