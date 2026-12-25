/* Wiring: clicks, inputs, keyboard shortcuts, drag and drop, start-up. */
/* Navigation keeps a history, like Finder: Back returns to the page you came from, not to a parent you never saw. */
const hist=[];
function route(){ return {view:st.view,cat:st.cat,tool:st.tool&&st.tool.id,y:$('#scroll').scrollTop}; }
function sameRoute(a,b){ return a.view===b.view&&(a.view!=='tools'||!b.cat||a.cat===b.cat)&&(a.view!=='tool'||a.tool===b.tool); }
function backBtn(){ const b=$('#backbtn'); if(b) b.disabled=!hist.length; }
function goRoute(r){
  if(r.view==='tool') return openTool(r.tool,true);
  if(r.view==='tools'&&r.cat) st.cat=r.cat;
  if(r.view==='settings') return renderSettings(st.sset);
  if(r.view==='history'){ crumbs([['History']]); show('history'); renderHistory(); return; }
  if(r.view==='activate'){ if(unlocked()) return goRoute({view:'start'}); show('activate'); renderActivate(); return; }
  if(r.view==='unlock'){ crumbs([['Unlock every tool']]); show('unlock'); renderUnlock(); return; }
  if(r.view==='intake'){ crumbs([['Files','files'],['Choose a tool']]); show('intake'); return; }
  crumbs([[r.view==='start'?'Home':r.view==='tools'?'Tools':r.view==='files'?'Files':'Activity']]); show(r.view); render();
}
/* Go to a page. `card` is the tile that was clicked: only a card opening its own page grows to cover the content. */
function nav(r,card){
  closeAll(); if(!window.OfficeKitIntroHost) $('#intro').hidden=true; winAway(false); // the first-open intro stays until it hands over
  const cur=route(); if(sameRoute(cur,r)) return;
  hist.push(cur); if(hist.length>40) hist.shift(); backBtn();
  const card2=card&&card.closest('.tl,.tile');
  if(r.view==='tool'&&card2){ growCover(card2,()=>goRoute(r)); return; }
  fadeSwap(()=>goRoute(r));
}
function navTo(k){ nav({view:k}); }
/* A group is a place inside Tools: from there it only switches the wall. */
function openCat(c){
  st.tchip='All'; st.tq=''; if(st.view!=='tools') return nav({view:'tools',cat:c});
  st.cat=c; renderAll(); $('#wall').scrollTop=0;
}
function crumbGo(k){ k.startsWith('cat:')?openCat(k.slice(4)):nav({view:k}); }
function back(){
  const r=hist.pop(); backBtn(); if(!r) return;
  closeAll();
  const restore=()=>{ goRoute(r); $('#scroll').scrollTop=r.y||0; };
  if(st.view==='tool'&&r.view!=='tool') shrinkCover(restore,`[data-tool="${st.tool.id}"]`);
  else fadeSwap(restore);
}
/* Tools opened from search, the launcher or a menu also go into the history. */
function openToolNav(id){ nav({view:'tool',tool:id}); }

const ACT={
  activate:()=>activate(st.view==='tool'&&st.tool&&!canRun(st.tool)?{label:st.tool.n,icon:toolIcon(st.tool),then:()=>openTool(st.tool.id,true)}:null),
  buy:()=>toast('Opens officekit.app/buy in your browser'),
  actcontinue:()=>actContinue(),
  gotoset:el=>{ const k=el.dataset.s; if(st.view==='settings') return renderSettings(k); st.sset=k; navTo('settings'); },
  actagents:()=>{ st.agentOffered=true; agentSetup(true); },
  close:()=>{ const s=$('#sheet'); shrinkTo(s,closeSheet); },
  choose:()=>intake(),
  licence:()=>licenceDetails(),
  setup:()=>setup(1),
  checknow:()=>{ toast('Checking your license…'); setTimeout(()=>setLic('active'),900); },
  request:()=>{ closePal(); reportDialog(); },
  copymcp:()=>toast('Copied'),
  deactivate:()=>deactivate(),
  dodeactivate:()=>{ closeSheet(); setLic('locked',true); toast('This Mac was deactivated. The free tools keep working.'); },
  copydetails:()=>toast('Copied license details'),
  pauseall:()=>{ toast('Paused for 1 hour: clipboard capture, reminders and speech to text'); },
  allsettings:()=>{ st.sset='general'; navTo('settings'); },
  record:()=>{ closeQC(); openToolNav('meeting_notes'); },
  'activate-rec':()=>activate({label:'Meeting Recorder',icon:'mic'}),
  'activate-clip':()=>{ closePanels(); activate({label:'Clipboard history and snippets',icon:'clip',then:()=>{ winAway(true); openPanel('clip'); }}); },
  capclose:()=>$('#capcard').classList.remove('on'),
  capcopy:()=>{ $('#capcard').classList.remove('on'); toast('Copied the screenshot'); },
  capedit:()=>{ $('#capcard').classList.remove('on'); const ts=tstate(SPECS.screenshot_editor); ts.img=1; openToolNav('screenshot_editor'); },
  checkagain:()=>toast('Read again from this Mac'),
  snipcancel:()=>panelRender('snip'),
  snipinsert:()=>{ closePanels(); toast('Inserted “Invoice reminder”'); },
  savedl:()=>{ closeSheet(); toast('Saved to Downloads'); },
  agentsetup:()=>{ if(gate('Your AI agents','code',()=>agentSetup(false))) agentSetup(false); },
  openagents:()=>{ st.sset='agents'; navTo('settings'); },
  update:()=>{ $('#helpmenu').classList.remove('on'); updateBanner(); },
  doupdate:()=>{ toast('Restarting to update…'); $('#notice').hidden=true; notice(); },
  closenotice:()=>{ notice(); },
  whatsnew:()=>{ sheet(`<h2>What’s new in 1.0.191</h2><div class="rlist" style="margin-top:12px">${[['PDF previews open faster','Big files show their first page at once'],['Two new calculators','CAGR and break-even'],['Copy text in screenshots','Press G in the image editor']].map(x=>`<div class="li"><b>${x[0]}<span class="faint" style="display:block;font-weight:400;font-size:12.5px">${x[1]}</span></b></div>`).join('')}</div><div class="acts"><button class="btn primary" data-act="close">Done</button></div>`); growFrom($('#sheet')); },
  tour:()=>{ $('#helpmenu').classList.remove('on'); tour(); },
  tournext:()=>window.__tourNext&&window.__tourNext(),
  shortcuts:()=>{ $('#helpmenu').classList.remove('on'); shortcutsDialog(); },
  report:()=>{ $('#helpmenu').classList.remove('on'); reportDialog(); },
  sentreport:()=>{ closeSheet(); toast('Report sent. We reply by email, usually within a day.'); },
  unlockpage:()=>navTo('unlock')
};

/* A control inside a clickable row (data-stop) does not also click the row. */
document.addEventListener('click',e=>{ if(e.target.closest('[data-stop]')) e.stopPropagation(); },true);
document.addEventListener('click',e=>{
  const T=e.target, q=s=>T.closest(s);
  if(!q('#helpmenu')&&!q('#helpbtn')) $('#helpmenu').classList.remove('on');
  if(!q('#qc')&&!q('#mb-ok')&&$('#qc').classList.contains('on')) closeQC();
  if(!q('#drawer')&&!q('[data-drawer]')&&$('#drawer').classList.contains('on')) $('#drawer').classList.remove('on');
  let el;
  if((el=q('#scenes button'))){ go(el.dataset.go); return; }
  if((el=q('#theme button'))||(el=q('[data-ht]'))){ setTheme(el.dataset.t||el.dataset.ht); return; }
  if((el=q('[data-act]'))){ const f=ACT[el.dataset.act]; if(f){ e.preventDefault(); f(el); return; } }
  if((el=q('[data-nav]'))){ navTo(el.dataset.nav); return; }
  if((el=q('[data-cat]'))&&q('.side')){ openCat(el.dataset.cat); return; }
  if((el=q('[data-crumb]'))){ crumbGo(el.dataset.crumb); return; }
  if(q('#backbtn')){ back(); return; }
  if((el=q('[data-set]'))){ renderSettings(el.dataset.set); return; }
  if((el=q('[data-paid="quit"]'))){ const a=el.dataset.app; if(gate(`Quitting ${a}`,'power',null)){ sheet(`<h2>Quit ${esc(a)}?</h2><p class="sub">Any unsaved changes in ${esc(a)} may be lost.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="doquit" data-app="${esc(a)}" data-pid="${el.dataset.pid||''}">Quit</button></div>`); growFrom($('#sheet')); } return; }
  if((el=q('[data-tool]'))&&!q('[data-pi]')){ nav({view:'tool',tool:el.dataset.tool},el); return; }
  if((el=q('#pal [data-pi]'))){ palGo(+el.dataset.pi); return; }
  if((el=q('.panel [data-pi]'))){ panelSel=+el.dataset.pi; panelGo(panelSel); return; }
  if((el=q('[data-lf]'))){ lfilter=el.dataset.lf; panelRender('launcher'); $('#lq').focus(); return; }
  if((el=q('[data-cf]'))){ cfilter=el.dataset.cf; panelRender('clip'); $('#cq').focus(); return; }
  if((el=q('[data-sf]'))){ sfilter=el.dataset.sf; panelRender('snip'); $('#sq').focus(); return; }
  if((el=q('[data-mcp]'))){ AGENTS.tab=el.dataset.mcp; renderSettings('agents'); return; }
  if((el=q('[data-agt]'))){ AGENTS.targets[el.dataset.agt]=!AGENTS.targets[el.dataset.agt]; el.setAttribute('aria-checked',!!AGENTS.targets[el.dataset.agt]); return; }
  if((el=q('[data-agg]'))){ if(!unlocked()&&!['calc','dev'].includes(el.dataset.agg)){ activate({label:'Agent access to '+el.querySelector('b').textContent,icon:'code',then:()=>renderSettings('agents')}); return; } AGENTS.groups[el.dataset.agg]=!AGENTS.groups[el.dataset.agg]; el.setAttribute('aria-checked',!!AGENTS.groups[el.dataset.agg]); return; }
  if((el=q('[data-setup]'))){ const s=el.dataset.setup; if(s==='done'){ st.setupDone=true; closeSetup(); toast('Setup finished'); } else setup(+s); return; }
  if((el=q('#mdl'))){ modelDownload(); return; }
  if((el=q('[data-allow]'))){ el.outerHTML='<span class="chip-ok">Allowed</span>'; return; }
  if((el=q('.model[role=radio]'))&&!q('[data-how]')&&!q('[data-src]')){ $$('.model',el.parentElement).forEach(m=>m.setAttribute('aria-checked',m===el)); return; }
  if((el=q('[data-meter]'))){ el.setAttribute('aria-pressed',el.getAttribute('aria-pressed')!=='true'); return; }
  if((el=q('[data-qk]'))){ if(q('.row-act')) return; const k=el.dataset.qk; if(!canRun(BYID.clipboard_manager)){ activate({label:{stt:'Speech to text',coach:'Speech Coach',listen:'Listen In',win:'Window layouts',clip:'Clipboard history',erg:'Ergonomics',desk:'Desktops',rec:'Meeting Recorder'}[k]||'This feature',icon:'lock'}); return; } if(el.getAttribute('role')==='switch') el.setAttribute('aria-checked',el.getAttribute('aria-checked')!=='true'); return; }
  if((el=q('[data-drawer]'))){ const on=$('#drawer').classList.contains('on')&&drawerKind===el.dataset.drawer; $('#drawer').classList.remove('on'); if(!on){ drawer(el.dataset.drawer); growFrom($('#drawer')); } return; }
  if(q('#mb-ok')){ if($('#qc').classList.contains('on')) closeQC(); else { qc(); growFrom($('#qc')); } return; }
  if(q('#search')){ openPal(); return; }
  if(q('#helpbtn')){ helpMenu(); return; }
  if(q('#closewin')){ winAway(true); setScene('desktop'); countButtons(); return; }
  if(q('#openapp')){ winAway(false); countButtons(); return; }
  if(q('#a-go')){ doActivate(); return; }
  if(q('#scrim')){ if($('#pal').classList.contains('on')) closePal(); else if($('#sheet').classList.contains('on')) ACT.close(); return; }
  if((el=q('#b-copy,#b-dl,#b-act'))){ barClick(el.id); return; }
  if((el=q('[data-keys]'))){ recordKeys(el); return; }
  if(q('#hudx')){ hudStop(true); return; }
  // tool page (generic)
  const spec=st.spec; if(st.view!=='tool'||!spec) { toggleSwitch(q); return; }
  const ts=tstate(spec);
  if((el=q('[data-tact]'))){ const a=el.dataset.tact;
    if(a==='choose'){ ts.files=[(spec.input||{}).sample||[]].flat().filter(f=>typeof f==='object').map(f=>({...f})); if(!ts.files.length) ts.files=[{name:'Sample.pdf',meta:'1 file'}]; ts.done=false; ts.result=null; redrawInput(spec); }
    else if(a==='choose2'){ const i=+el.dataset.slot, sm=(spec.input.sample||[])[i]||{name:'file.txt',meta:'1 KB'}; (i?ts.files2:ts.files).splice(0,1,{...sm}); redrawInput(spec); }
    else if(a==='reveal') toast('Shown in Finder');
    else if(a==='again') resetTool(spec);
    return; }
  if((el=q('[data-rm]'))){ ts.files.splice(+el.dataset.rm,1); ts.done=false; ts.result=null; redrawInput(spec); return; }
  if((el=q('[data-rm2]'))){ (+el.dataset.rm2?ts.files2:ts.files).splice(0,1); redrawInput(spec); return; }
  if((el=q('[data-seg]'))){ ts.values[el.dataset.seg]=el.dataset.v; redrawFields(spec); return; }
  if((el=q('[data-tog]'))){ ts.values[el.dataset.tog]=!ts.values[el.dataset.tog]; redrawFields(spec); return; }
  if((el=q('[data-ttab]'))&&!spec.custom){ const tab=el.dataset.ttab; const sib=Object.values(SPECS).find(s=>s!==spec&&s.openOn===tab&&JSON.stringify(s.tabs)===JSON.stringify(spec.tabs)); if(sib){ openTool(sib.id); return; } ts.tab=tab; $$('[data-ttab]').forEach(b=>b.setAttribute('aria-selected',b===el)); return; }
  toggleSwitch(q);
});
function toggleSwitch(q){ const sw=q('[role=switch]'); if(sw&&!sw.dataset.tog&&!sw.dataset.agg&&!sw.dataset.eo&&!sw.dataset.su&&!sw.dataset.qk) sw.setAttribute('aria-checked',sw.getAttribute('aria-checked')!=='true'); const cb=q('.checkrow[role=checkbox]'); if(cb&&cb.closest('#sheet')&&!cb.closest('.harness')) cb.setAttribute('aria-checked',cb.getAttribute('aria-checked')!=='true'); }
function redrawInput(spec){ const ts=tstate(spec), el=$('#tinput'); if(el){ el.innerHTML=inputHTML(spec,ts); hydrate(el); } if(spec.live) recompute(spec); else { paintResult(spec); bar(spec); } }
function redrawFields(spec){ const ts=tstate(spec), el=$('#tfields'); if(el){ el.innerHTML=fieldsHTML(spec,ts); hydrate(el); } ts.stale=!!ts.result&&!spec.live; if(spec.live||(spec.input||{}).kind==='none'&&spec.compute) recompute(spec); else bar(spec); }
function barClick(id){
  if(st.barFns&&st.barFns[id]) return st.barFns[id]();
  const spec=st.spec; if(!spec) return; const ts=tstate(spec), r=ts.result||spec.result;
  if(id==='b-act') return runAction();
  if(id==='b-copy'){ if(!canRun(st.tool)) return activate({label:st.tool.n,icon:toolIcon(st.tool)}); toast('Copied'); return; }
  if(id==='b-dl'){ if(!canRun(st.tool)) return activate({label:st.tool.n,icon:toolIcon(st.tool)}); toast(r&&r.title?`Saved ${r.title} to Downloads`:'Saved to Downloads'); }
}
document.addEventListener('input',e=>{
  const T=e.target;
  if(T.id==='pin'){ palRender(); return; }
  if(T.id==='lq'){ panelRender('launcher'); return; }
  if(T.id==='cq'){ panelRender('clip'); return; }
  if(T.id==='sq'){ panelRender('snip'); return; }
  const spec=st.spec; if(st.view!=='tool'||!spec||(spec.custom&&BESPOKE[spec.custom]&&!tstate(spec).generic)) return;
  const ts=tstate(spec);
  if(T.id==='ttext'){ ts.text=T.value; } else if(T.id==='ttext2'){ ts.text2=T.value; }
  else if(T.dataset.f){ ts.values[T.dataset.f]=T.type==='checkbox'?T.checked:'money' in T.dataset?moneyRead(T.value):T.value; const out=$('#'+T.id+'-v'); if(out) out.textContent=T.value; if(spec.fields.some(f=>f.showIf&&f.showIf.field===T.dataset.f)||spec.fields.some(f=>f.labelBy&&f.labelBy.field===T.dataset.f)){ redrawFields(spec); return; } }
  else return;
  if(spec.live||(spec.input||{}).kind==='none'&&spec.compute) recompute(spec);
  else { if(ts.result&&ts.done){ ts.done=false; } bar(spec); }
});
document.addEventListener('change',e=>{ if(e.target.id==='lic') setLic(e.target.value); else if(e.target.dataset.f&&e.target.tagName==='SELECT') e.target.dispatchEvent(new Event('input',{bubbles:true})); });

/* keyboard: the real shortcuts */
let altTimer=null, altAlone=false, recKeysEl=null;
document.addEventListener('keydown',e=>{
  if(recKeysEl){ e.preventDefault(); if(['Meta','Control','Alt','Shift'].includes(e.key)) return; const k=[e.ctrlKey&&'⌃',e.altKey&&'⌥',e.shiftKey&&'⇧',e.metaKey&&'⌘',e.code==='Space'?'Space':e.key.length===1?e.key.toUpperCase():e.key].filter(Boolean); if(e.key==='Escape'){ recKeysEl.classList.remove('rec'); recKeysEl.innerHTML=recKeysEl.dataset.prev; recKeysEl=null; return; } recKeysEl.classList.remove('rec'); recKeysEl.innerHTML=`<span>${k.map(x=>`<span class="kc">${x}</span>`).join('')}</span>`; recKeysEl=null; toast('Shortcut saved'); return; }
  // The floating panels, the capture bar and the listening box are native in the app; these keys draw the sample's own.
  if(DEMO&&e.key==='Alt'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){ altAlone=true; clearTimeout(altTimer); altTimer=setTimeout(()=>{ if(altAlone){ winAway(true); hud(); } },450); }
  else if(e.key!=='Alt'){ altAlone=false; clearTimeout(altTimer); }
  const mod=e.metaKey, typing=/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)||document.activeElement.isContentEditable;
  if(DEMO&&e.ctrlKey&&e.altKey&&e.code==='Space'){ e.preventDefault(); if($('#launcher').classList.contains('on')) closePanels(); else { winAway(true); openPanel('launcher'); growFrom($('#launcher')); } return; }
  if(DEMO&&mod&&e.altKey&&e.code==='KeyV'){ e.preventDefault(); winAway(true); openPanel('clip'); growFrom($('#clip')); return; }
  if(DEMO&&mod&&e.altKey&&e.code==='KeyS'){ e.preventDefault(); winAway(true); openPanel('snip'); growFrom($('#snip')); return; }
  if(DEMO&&mod&&e.shiftKey&&e.code==='Digit6'){ e.preventDefault(); capture(); return; }
  const pid=openPanelId();
  if(pid){
    if(e.key==='Escape'){ e.preventDefault(); closePanels(); return; }
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); const n=$$('.prow2,.calcrow',$('#'+pid)).length; panelSel=Math.max(0,Math.min(panelItems.length-1,panelSel+(e.key==='ArrowDown'?1:-1))); panelMark(); return; }
    if(e.key==='Enter'){ e.preventDefault(); if(/INPUT/.test(document.activeElement.tagName)&&document.activeElement.dataset.fill!==undefined){ ACT.snipinsert(); return; } panelGo(panelSel); return; }
    if(mod&&/^[1-9]$/.test(e.key)){ e.preventDefault(); panelGo(+e.key-1); return; }
    if(e.ctrlKey&&/^[1-4]$/.test(e.key)&&pid==='launcher'){ e.preventDefault(); lfilter=['All','Apps','Tools','Snippets'][+e.key-1]; panelRender('launcher'); return; }
    if(e.key==='Tab'&&pid!=='launcher'){ e.preventDefault(); if(pid==='clip'){ const F=['All','Text','Images','Links','Pinned','Dictation']; cfilter=F[(F.indexOf(cfilter)+1)%F.length]; panelRender('clip'); } else { const F=['All',...new Set(SNIPS.map(s=>s[2]))]; sfilter=F[(F.indexOf(sfilter)+1)%F.length]; panelRender('snip'); } return; }
    if(mod&&e.key==='p'&&pid==='clip'){ e.preventDefault(); toast('Pinned'); return; }
    return;
  }
  if($('#pal').classList.contains('on')){
    if(e.key==='Escape'){ e.preventDefault(); closePal(); return; }
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); palSel=Math.max(0,Math.min(palItems.length-1,palSel+(e.key==='ArrowDown'?1:-1))); palMark(); return; }
    if(e.key==='Enter'){ e.preventDefault(); palGo(palSel); return; }
    return;
  }
  if(mod&&e.key==='k'){ e.preventDefault(); winAway(false); openPal(); return; }
  if(e.key==='Escape'){
    if($('#tourtip').classList.contains('on')){ window.__tourNext&&window.__tourNext(); return; }
    if($('#sheet').classList.contains('on')){ ACT.close(); return; }
    if($('#setup').classList.contains('on')){ closeSetup(); return; }
    if($('#qc').classList.contains('on')){ closeQC(); return; }
    if($('#drawer').classList.contains('on')){ $('#drawer').classList.remove('on'); return; }
    if($('#hud').classList.contains('on')){ hudStop(true); return; }
    // Activate focuses its own email field, so what is in the form decides there, not focus: typed details stay.
    if(st.view==='activate'?$$('#v-activate input').every(i=>!i.value):!typing) back();
    return;
  }
  if(st.view==='activate'&&e.key==='Enter'&&$('#a-go')){ e.preventDefault(); doActivate(); return; }
  if(mod&&e.key===','){ e.preventDefault(); navTo('settings'); return; }
  if(mod&&e.key==='['&&!typing){ e.preventDefault(); back(); return; }
  if(mod&&e.key==='/'){ e.preventDefault(); shortcutsDialog(); return; }
  if(mod&&e.key==='o'){ e.preventDefault(); intake(); return; }
  if(mod&&e.key==='Enter'&&st.view==='tool'){ e.preventDefault(); const b=$('#b-act'), r=$('#v-tool :is(.recbtn,[data-mainact])'); if(r) r.click(); else if(!b.hidden&&!b.disabled) barClick('b-act'); return; }
});
document.addEventListener('keyup',e=>{ if(e.key==='Alt'){ clearTimeout(altTimer); if($('#hud').classList.contains('on')&&altAlone) hudStop(); altAlone=false; } });
function recordKeys(el){ if(recKeysEl) return; recKeysEl=el; el.dataset.prev=el.innerHTML; el.classList.add('rec'); el.innerHTML='<span class="rectext">Type the new shortcut…</span>'; }
async function modelDownload(){
  const b=$('#mdl'), p=$('#mprog'), t=$('#mprogt'); b.disabled=true; b.innerHTML='<span class="spin"></span>Downloading…'; p.hidden=false;
  for(let i=0;i<=100;i+=4){ $('i',p).style.width=i+'%'; t.textContent=`${Math.round(560*i/100)} of 560 MB`; await sleep(45); }
  t.textContent='Downloaded · ready for speech to text'; b.disabled=false; b.textContent='Finish'; b.removeAttribute('id'); b.dataset.setup='done';
}

/* drag real files from Finder onto any drop zone or the in-tray */
document.addEventListener('dragover',e=>{ const z=e.target.closest('[data-drop],#tray'); if(z){ e.preventDefault(); z.classList.add('hot'); } });
document.addEventListener('dragleave',e=>{ const z=e.target.closest('[data-drop],#tray'); if(z) z.classList.remove('hot'); });
document.addEventListener('drop',e=>{
  const z=e.target.closest('[data-drop],#tray'); if(!z) return; e.preventDefault(); z.classList.remove('hot');
  const files=[...e.dataTransfer.files].slice(0,50).map(f=>({name:f.name,meta:(f.size>1048576?(f.size/1048576).toFixed(1)+' MB':Math.max(1,Math.round(f.size/1024))+' KB')+' · stays on this Mac'}));
  if(!files.length) return;
  if(z.id==='tray'){ const e2=ftype(files[0].name), m={pdf:'pdf',img:'img',aud:'aud'}[e2]; st.intake={label:files.length+' file'+(files.length>1?'s':''),files:files.map(f=>({...f,ext:e2}))}; sampleIx=0; const set=st.intake; crumbs([['Files','files'],['Choose a tool']]); const ids=(INTAKE[m]||['pdf_merge','image_batch','file_inspector']).filter(id=>BYID[id]); $('#v-intake').innerHTML=`<div class="tool"><div class="pagehead"><div><h1>Choose a tool for your files</h1><p>${esc(set.label)} · nothing has been changed yet</p></div></div><div class="flist">${set.files.map(f=>`<div class="frow"><span class="ftype ${ftype(f.name)}">${ext(f.name)}</span><div class="fn"><b>${esc(f.name)}</b><span>${esc(f.meta)}</span></div></div>`).join('')}</div><div class="sechead"><h2>What do you want to do?</h2></div><div class="tools" style="grid-template-columns:1fr 1fr">${ids.map(id=>tl(BYID[id])).join('')}</div></div>`; show('intake'); return; }
  if(OfficeKitData.source==='real'){ e.unused=true; return; } // the page's own handler takes real files; this one only fills the sample
  if(st.view==='tool'&&st.spec){ const ts=tstate(st.spec); ts.files=files; ts.done=false; ts.result=null; redrawInput(st.spec); }
});

/* The first-open intro hands over to the window in ui/wire/intro.js (Phase J). */

/* theme */
function setTheme(t){
  const choice=t, apply=()=>{ if(t==='auto') t=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'; document.documentElement.dataset.theme=t; $$('#theme button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.t===t)); $$('[data-ht]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.ht===choice)); paintMetrics(); };
  if(document.startViewTransition&&!RM.matches){ document.documentElement.classList.add('vt-theme'); document.startViewTransition(apply).finished.finally(()=>document.documentElement.classList.remove('vt-theme')); } else apply();
}

/* clock */
function clock(){ const d=new Date(), c=$('#clock'); if(c) c.textContent=d.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'})+'  '+d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}); }

/* start */
Object.entries(CUSTOM_OVERRIDE).forEach(([id,c])=>{ if(SPECS[id]) SPECS[id].custom=c; });
hydrate(document);
$('#nav').innerHTML=navHTML();
sig(); notice(); crumbs([['Home']]); show('start'); renderStart();
/* Sample data only (the look comparison): Home as a new user sees it. */
if(OfficeKitData.source!=='real'&&location.hash==='#new-user') go('homefirst');
clock(); setInterval(clock,15000); setInterval(tick,1000);
