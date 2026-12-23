/* ── Settings in the new look: an icon for every page in the list, a drawing at the top, the disk's live meter on Storage,
   and icons for what macOS allows. Called by the last renderSettings wrapper (ui/proto/polish.js). ── */
const SET_LOOK={general:['system_resources','gear'],storage:['storage_analyzer','disk'],permissions:['security_check','shield'],agents:['developer_utilities','code'],clipboard:['clipboard_manager','clip'],launcher:['find_files','search'],screenshots:['screenshot_editor','crop'],dictation:['voice_transcription','mic'],windows:['window_layouts','window'],ergonomics:['ergonomics_eyes','heart'],menubar:['system_resources','cpu']};
const PERM_IC={microphone:'mic',accessibility:'keyboard',screen:'mac',calendar:'cal'};
function setDisk(){
  const d=M.disk, free='free' in d?d.free:d.tot-d.sys-d.apps-d.docs-d.other; if(free==null||!d.tot) return '';
  const part=[['macOS',d.sys,'var(--ink-3)'],['Apps',d.apps,'var(--accent)'],['Documents',d.docs,'var(--chart-2)'],['Other',d.other,'var(--warn)']];
  const all=part.every(p=>p[1]!=null)?part:[['Used',Math.round(d.tot)-Math.round(free),'var(--accent)']];
  return `<section class="nl-disk"><p><b>${Math.round(free)} GB</b> free of ${Math.round(d.tot)} GB</p><div class="bar nl-keys" tabindex="0" role="group" aria-label="What uses this disk. Use the arrow keys to read each part.">${all.map(([n,v,c])=>`<i data-tip="${esc(`${n}\nUses\t${gb(v,d.tot)}`)}" style="width:${(v/d.tot*100).toFixed(2)}%;background:${c}"></i>`).join('')}</div>
    <div class="nl-leg">${all.map(([n,v,c])=>`<span><i style="background:${c}"></i>${n} <b>${Math.round(v)} GB</b></span>`).join('')}</div></section>`;
}
function setDress(){
  const v=$('#v-settings'), sec=st.sset, L=SET_LOOK[sec], nav=$('.snav',v), head=$('.pagehead',v); if(!nav) return;
  /* The page is drawn again after each change: the control in use keeps the focus. */
  if(sec==='windows'){ const el=WN.focus&&$('#v-settings '+WN.focus); if(el&&(!document.activeElement||document.activeElement===document.body)) el.focus({preventScroll:true}); wnShow(el&&el.dataset.wn==='area'?el.dataset.v:'left'); } else { WN.rec=WN.err=WN.focus=null; }
  const mk=document.createElement('i'); mk.className='mk'; mk.setAttribute('aria-hidden','true'); nav.prepend(mk);
  $$('.ni[data-set]',nav).forEach(b=>b.insertAdjacentHTML('afterbegin',ico((SET_LOOK[b.dataset.set]||[])[1]||'dot')));
  if(head&&L&&!$('.art',head)){ head.classList.add('nl-shead'); head.insertAdjacentHTML('afterbegin',nlArt(L[0])); if(sec==='storage') head.insertAdjacentHTML('afterend',setDisk()); }
  $$('[data-perm]',v).forEach(r=>r.insertAdjacentHTML('afterbegin',`<span class="well">${ico(PERM_IC[r.dataset.perm]||'shield')}</span>`));
  /* The marker starts where the last page's was, so it slides although the list is drawn again. */
  const b=$('[aria-current=page]',nav); if(!b) return;
  const put=el=>{ mk.style.height=el.offsetHeight+'px'; mk.style.transform=`translateY(${el.offsetTop}px)`; }, was=setDress.was&&$(`[data-set="${setDress.was}"]`,nav);
  put(was||b); if(was&&was!==b&&!RM.matches){ mk.offsetHeight; mk.classList.add('set'); } put(b); setDress.was=sec;
}

/* ── Windows & desktops: where the shortcuts work, one list of every layout with its key, the snap areas around a small
   screen, and how windows behave. The sample keeps its choices in WN.s; the app (ui/wire/settings.js) gives WN this Mac's. ── */
const WN_AREAS=[['top-left','Top left corner'],['top','Top edge'],['top-right','Top right corner'],['left','Left edge'],['right','Right edge'],['bottom-left','Bottom left corner'],['bottom','Bottom edge'],['bottom-right','Bottom right corner']];
const WN_SNAP={'top-left':'top-left',top:'maximize','top-right':'top-right',left:'side',right:'side','bottom-left':'bottom-left',bottom:'thirds','bottom-right':'bottom-right'};
const WN_REPEAT=[['nothing','Nothing more happens'],['next-display','The window goes to the next display'],['cycle-size','Its size changes: half, two thirds, a third']];
const wnGD=()=>OfficeKitSettingsCode.desktop, wnName=id=>(wnGD().windowLayouts.find(x=>x[0]===id)||[id,id])[1];
const wnSampleKeys=()=>Object.fromEntries(Object.entries({'left-half':[123,3],'right-half':[124,3],'top-half':[126,3],'bottom-half':[125,3],'top-left':[32,3],'top-right':[34,3],'bottom-left':[38,3],'bottom-right':[40,3],maximize:[36,3],center:[8,3],'first-third':[2,3],'center-third':[3,3],'last-third':[5,3],'first-two-thirds':[14,3],'center-two-thirds':[15,3],'last-two-thirds':[17,3],'maximize-height':[126,7],larger:[24,3],smaller:[27,3],restore:[51,3],'next-display':[124,11],'previous-display':[123,11]}).map(([k,[keyCode,modifierMask]])=>['window.'+k,{keyCode,modifierMask}]));
const WN={rec:null,err:null,focus:null,refused:()=>[],rectangle:()=>false,preview:()=>'',s:null,own:true,
  get:()=>WN.s||(WN.s={windowsEnabled:true,edgeDrag:true,windowGap:0,windowSkipApps:[],windowIgnoredApps:['com.apple.FinalCut'],windowRepeat:'nothing',windowRestoreOnDrag:true,windowHaptics:false,windowAnimatePreview:true,windowMovePointer:false,windowSnapAreas:{...WN_SNAP},shortcuts:wnSampleKeys()}),
  save:async change=>{ Object.assign(WN.get(),change); return {ok:true}; }, setOwn:async on=>{ WN.own=on; }, defaults:async()=>wnSampleKeys(),
  apps:()=>[['com.apple.FinalCut','Final Cut Pro'],['com.apple.Safari','Safari'],['com.apple.Terminal','Terminal'],['com.apple.mail','Mail'],['com.apple.Notes','Notes'],['com.figma.Desktop','Figma']]};
const wnDraw=()=>{ if(st.view==='settings'&&st.sset==='windows') renderSettings('windows'); };
const wnTag=(html,key,v='')=>html.replace(/^<(\w+) /,`<$1 data-tog="1" data-wn="${key}" data-v="${v}" `);
const wnAppName=id=>(WN.apps().find(a=>a[0].toLowerCase()===id.toLowerCase())||[0,id.split('.').pop()])[1];
const wnPic=id=>`<svg viewBox="0 0 44 30" aria-hidden="true" data-l="${id}">${wnGD().layoutShapes(id).map(([t,a])=>`<${t} ${Object.entries(a).map(([k,v])=>`${k}="${v}"`).join(' ')}/>`).join('')}</svg>`;
function wnKeys(id){
  const s=WN.get(), a='window.'+id, k=(s.shortcuts||{})[a], n=esc(wnName(id)), rec=WN.rec===a, bad=WN.err&&WN.err[0]===a?WN.err[1]:!rec&&k&&s.windowsEnabled&&WN.refused().includes(a)?'macOS refused this shortcut. Record another.':'';
  return `<div class="pk wn-l"><span class="wn-p">${wnPic(id)}</span><span class="wn-n">${n}</span>
    <span class="keys${rec?' rec':''}" role="button" tabindex="0" data-wn="rec" data-v="${a}" aria-label="${n}: ${k?wnGD().shortcutLabel(k)+', record another shortcut':'record a shortcut'}">${rec?'<span class="rectext">Press the keys…</span>':k?`<span>${wnGD().shortcutParts(k).map(x=>`<span class="kc">${esc(x)}</span>`).join('')}</span>`:'<span class="wn-none">Record shortcut</span>'}</span>
    ${k&&!rec?`<a class="px" role="button" tabindex="0" data-wn="clear" data-v="${a}" aria-label="Clear the ${n} shortcut">✕</a>`:'<i class="px"></i>'}${bad?`<small class="ps-warn" role="alert">${esc(bad)}</small>`:''}</div>`;
}
function wnArea([area,label]){
  const cur={...WN_SNAP,...WN.get().windowSnapAreas}[area], o=(v,l)=>`<option value="${v}"${v===cur?' selected':''}>${l}</option>`, own=/^(left|right)$/.test(area)?o('side','Half, by position'):/^(top|bottom)$/.test(area)?o('thirds','Thirds, by position'):'';
  return `<label class="wn-a" style="grid-area:${area}"><span>${label}</span><select data-wn="area" data-v="${area}" aria-label="${label}">${o('none','Do nothing')}${own}${wnGD().windowLayoutGroups.map(([g,ids])=>{ const l=ids.filter(id=>!/^(maximize-height|larger|smaller|restore)$/.test(id)); return /^(Move|Displays)$/.test(g)?'':`<optgroup label="${g}">${l.map(id=>o(id,esc(wnName(id)))).join('')}</optgroup>`; }).join('')}</select></label>`;
}
/* What a drop there does, drawn on the small screen. */
const wnPlaces=(area,v)=>v==='none'?[]:v==='thirds'?[0,1,2].map(i=>[i/3,0,1/3,1]):v==='side'?[[area==='left'?0:.5,0,.5,1]]:[wnGD().layoutPlace(v)].filter(Boolean);
function wnShow(area){
  const box=$('#v-settings .wn-screen'), sel=box&&$(`#v-settings [data-wn=area][data-v="${area}"]`); if(!sel) return;
  box.dataset.at=area; $('div',box).innerHTML=wnPlaces(area,sel.value).map(p=>`<i style="left:${p[0]*100}%;top:${p[1]*100}%;width:${p[2]*100}%;height:${p[3]*100}%"></i>`).join('');
}
function wnRow(kind){
  const s=WN.get(); if(!s) return kind==='scope'?'<p class="snote">Reading this Mac’s settings…</p>':'';
  const every=!!s.windowsEnabled, need=!pgOk('accessibility')&&!every?' data-ps-need="accessibility"':'', tg=(key,l,h,on,p)=>wnTag(srow(['tg',l,h,on,'',p]),'tg',key);
  if(kind==='scope') return `<div class="srow"><span class="t"><b>Window shortcuts work in</b><span>${every?'They move the window you are using, in any app':'They move only the OfficeKit window, while it is in front'}</span></span><span class="seg pseg" role="group" aria-label="Window shortcuts work in"><button type="button" data-wn="scope" data-v="every" aria-pressed="${every}"${need}>Every app</button><button type="button" data-wn="scope" data-v="own" aria-pressed="${!every}">Only OfficeKit</button></span></div>${WN.rectangle()&&every?'<p class="snote ps-warn">Rectangle is open too, so both apps will move your windows. Quit one of them.</p>':''}`;
  if(kind==='list') return `<div class="wn-list">${wnGD().windowLayoutGroups.map(([g,ids])=>`<section><h3>${g}</h3>${ids.map(wnKeys).join('')}</section>`).join('')}</div><div class="plinks"><a class="link acc" role="button" tabindex="0" data-wn="reset">Reset to default shortcuts</a></div>`;
  if(kind==='snap'){ const on=every?!!s.edgeDrag:WN.own;
    return tg('edge','Snap when dragged to a screen edge',every?'Any app’s window. You see where it will go first, and it snaps when you let go.':'The OfficeKit window. Pause near an edge to see the layout, then it snaps.',on,every?'accessibility':'')
      +(every?on&&pgOk('accessibility')?`<div class="wn-snap">${WN_AREAS.map(wnArea).join('')}<div class="wn-screen" aria-hidden="true"><div></div></div></div><p class="snote">By position: on a side, near its ends you get the top or bottom half. Along the top or bottom, you get the third under the pointer.</p>`:'':`<p class="snote sk-snap" role="status" aria-live="polite"${WN.preview()?'':' hidden'}>${esc(WN.preview())}</p>`); }
  if(kind==='behavior') return every?`<div class="srow"><span class="t"><b>Press the same half again</b><span>What a second press of its shortcut does</span></span><select data-wn="repeat" aria-label="Press the same half again">${WN_REPEAT.map(([v,l])=>`<option value="${v}"${v===s.windowRepeat?' selected':''}>${l}</option>`).join('')}</select></div>`
      +tg('windowRestoreOnDrag','Give a window its size back','When you drag a snapped window away',s.windowRestoreOnDrag)+tg('windowMovePointer','Move the pointer too','When a shortcut sends a window to another display',s.windowMovePointer)
      +tg('windowAnimatePreview','Animate the preview','The shape that shows where a window will go',s.windowAnimatePreview)+tg('windowHaptics','Tap the trackpad','One light tap as the preview shows',s.windowHaptics):'';
  if(kind==='ignored'){ if(!every) return ''; const both=s.windowSkipApps||[], ids=[...both,...(s.windowIgnoredApps||[])], low=ids.map(x=>x.toLowerCase());
    return `<div class="srow plist"><span class="t"><b>Ignored apps</b><span>Their windows are left alone. The menu bar menu can also ignore the app you are using.${both.length?` Clipboard history skips ${esc(both.map(wnAppName).join(', '))} too.`:''}</span></span><span class="pchips">${ids.map(id=>`<span class="pchip" title="${esc(id)}">${esc(wnAppName(id))}<a class="px" role="button" tabindex="0" data-wn="unignore" data-v="${esc(id)}" aria-label="Stop ignoring ${esc(wnAppName(id))}">×</a></span>`).join('')}<select data-wn="ignore" aria-label="Ignore an app"><option value="">Add an app…</option>${WN.apps().filter(a=>!low.includes(a[0].toLowerCase())).map(a=>`<option value="${esc(a[0])}">${esc(a[1])}</option>`).join('')}</select></span></div>`; }
  return '';
}
const srow_wn=srow; srow=function(r){ return r[0]==='wn'?wnRow(r[1]):srow_wn(r); };
async function wnSave(change,action){ const r=await WN.save(change); WN.err=!r.ok&&action?[action,r.message||'That shortcut could not be saved.']:null; wnDraw(); return r.ok; }
async function wnAct(key,v,el){
  const s=WN.get(); if(!s) return;
  if(key==='rec'){ WN.rec=v; WN.err=null; wnDraw(); return; }
  if(key==='clear'){ const next={...s.shortcuts}; delete next[v]; WN.focus=`[data-wn=rec][data-v="${v}"]`; await wnSave({shortcuts:next}); return; }
  if(key==='reset'){ const keep=Object.entries(s.shortcuts||{}).filter(([a])=>!a.startsWith('window.')), def=Object.entries(await WN.defaults()||{}).filter(([a])=>a.startsWith('window.')); if(def.length) await wnSave({shortcuts:Object.fromEntries([...keep,...def])}); return; }
  if(key==='scope'){ if((v==='every')!==!!s.windowsEnabled) await wnSave({windowsEnabled:v==='every'}); return; }
  if(key==='tg'&&v==='edge'){ if(s.windowsEnabled) await wnSave({edgeDrag:!s.edgeDrag}); else { await WN.setOwn(!WN.own); wnDraw(); } return; }
  if(key==='tg'){ await wnSave({[v]:!s[v]}); return; }
  if(key==='unignore'){ const off=l=>(l||[]).filter(x=>x!==v); WN.focus='[data-wn=ignore]'; await wnSave({windowSkipApps:off(s.windowSkipApps),windowIgnoredApps:off(s.windowIgnoredApps)}); }
}
window.addEventListener('click',e=>{
  const el=e.target.closest&&e.target.closest('#v-settings [data-wn]');
  if(WN.rec&&!(el&&el.dataset.v===WN.rec)){ WN.rec=null; if(!el){ wnDraw(); return; } }
  if(!el||el.matches('select')||!unlocked()||el.matches('[data-ps-need],[aria-disabled="true"]')) return;
  e.preventDefault(); WN.focus=`[data-wn="${el.dataset.wn}"]`+(el.dataset.v?`[data-v="${el.dataset.v}"]`:''); wnAct(el.dataset.wn,el.dataset.v,el);
},true);
document.addEventListener('change',e=>{
  const x=e.target; if(!x.matches||!x.matches('#v-settings select[data-wn]')||!unlocked()) return; const s=WN.get(), key=x.dataset.wn; WN.focus=`[data-wn="${key}"]`+(x.dataset.v?`[data-v="${x.dataset.v}"]`:'');
  if(key==='area') wnSave({windowSnapAreas:{...WN_SNAP,...s.windowSnapAreas,[x.dataset.v]:x.value}}); if(key==='repeat') wnSave({windowRepeat:x.value});
  if(key==='ignore'&&x.value) wnSave({windowIgnoredApps:[...(s.windowIgnoredApps||[]),x.value]});
});
for(const ev of ['pointerover','focusin']) document.addEventListener(ev,e=>{ const a=e.target.closest&&e.target.closest('#v-settings .wn-a'); if(a) wnShow($('select',a).dataset.v); });
/* Recording: the next key pressed with a modifier. Esc keeps what was there. */
window.addEventListener('keydown',e=>{
  if(!WN.rec){ const t=e.target; if((e.key===' '||e.key==='Enter')&&t.matches&&t.matches('#v-settings [data-wn][role]')){ e.preventDefault(); e.stopPropagation(); t.click(); } return; }
  e.preventDefault(); e.stopImmediatePropagation();
  const a=WN.rec, code=OfficeKitDictationCode.KEYCODES[e.code], mask=(e.ctrlKey?1:0)|(e.altKey?2:0)|(e.shiftKey?4:0)|(e.metaKey?8:0);
  if(e.repeat||['Alt','Control','Meta','Shift','Fn'].includes(e.key)) return;
  if(e.key==='Escape'){ WN.rec=null; WN.err=null; wnDraw(); return; }
  const tell=t=>{ WN.err=[a,t]; wnDraw(); };
  if(!Number.isInteger(code)) return tell('That key cannot be used. Try a letter, number or arrow.');
  if(!mask&&!/^F\d+$/.test(e.code)) return tell('Hold ⌃, ⌥, ⇧ or ⌘ with the key.');
  const sc={keyCode:code,modifierMask:mask}, all=WN.get().shortcuts||{}, other=Object.keys(all).find(k=>k!==a&&all[k].keyCode===code&&all[k].modifierMask===mask);
  if(other) return tell(`${wnGD().shortcutLabel(sc)} is used by ${other.startsWith('window.')?wnName(other.slice(7)):'another OfficeKit shortcut'}. Press other keys.`);
  WN.rec=null; wnSave({shortcuts:{...all,[a]:sc}},a);
},true);

/* ── Activity: what is running, what finished, and the results you kept, beside each other ── */
function actPage(run,done){
  const kept=homeDone().filter(x=>x.hist).slice(0,6);
  return `<div class="pagehead"><div><h1>Activity</h1></div></div><div class="nl-act"><div>
  <div class="sechead"><h2>Running${run.length?` · ${run.length}`:''}</h2></div>
  ${run.join('')||'<div class="ok-none"><b>Nothing is running</b><p>Long jobs show here with their progress. You can keep using the app while they work.</p></div>'}
  <div class="sechead"><h2>Finished</h2><span>Listed for 30 minutes</span></div>
  <div class="nl-done">${done.join('')||'<div class="ok-none"><p>Results show here as jobs finish.</p></div>'}</div></div>
  <aside><h2>Saved results</h2><p>Kept on this Mac until you delete them.</p>${kept.map(x=>`<button class="tl" data-home-hist="${x.hist}">${nlArt(nlPic(x.id))}<span><b>${esc(x.t)}</b>${esc([x.m,x.w].filter(Boolean).join(', '))}</span></button>`).join('')||'<p>Press “Save result” under a calculator’s answer to keep it here.</p>'}<a class="link acc" data-nav="history">All saved results and recent tools</a></aside></div>`;
}
