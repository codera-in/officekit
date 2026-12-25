/* ── Parity fixes, app slice: the app-wide parts of today's app in the redesign's look ──
   Help menu, updates and What's new, Help & feedback, the error and crash dialogs, keyboard shortcuts, the tour,
   History with Export result, the macOS app menu and Quit, and "Report bug" beside errors. Function declarations
   here replace extras.js's (later declarations win); ACT is extended once main.js has run. */
// The running app's version, from index.html (scripts/bump-version.mjs keeps it current). OKN is the update on
// offer, sample text until the update check is wired in Phase G.
const OKV=document.querySelector('meta[name="officekit-version"]').content, OKN='1.0.191';
const UPD={avail:false,state:'idle',pct:0,next:'works',dismissed:null,installed:null};
const OK_NOTES=[['1.0.191','18 Dec 2026',{New:['Copy text from screenshots: press G in the image editor','Two calculators: CAGR and break-even'],Improved:['PDF previews open faster on big files'],Fixed:['Compress PDF no longer stalls at 90% on scanned files']}]];
const okRec=()=>PG.rec&&PG.rec.owner==='voice_transcription';

/* ── ? menu ── */
function helpMenu(){
  const m=$('#helpmenu');
  if(m.classList.contains('on')){ m.classList.remove('on'); return; }
  const act=unlocked(), upd=act&&UPD.avail;
  const word=st.lic==='checking'?'Checking licence':st.lic==='expired'?'Licence expired':act?'Activated':'Not activated';
  const tgt=act?'licence':st.lic==='expired'?'checknow':st.lic==='checking'?'':'activate';
  m.innerHTML=`${act?`<button class="mrow" role="menuitem" data-act="update">${upd?`<span class="ok-mdot" aria-hidden="true"></span>Update to ${OKN}`:'Check for updates…'}</button>`:''}<button class="mrow" role="menuitem" data-act="tour">Take the tour</button><button class="mrow" role="menuitem" data-act="shortcuts">Keyboard shortcuts<span class="kcs"><span class="kc">⌘</span><span class="kc">/</span></span></button><button class="mrow" role="menuitem" data-act="report">Report a problem…</button><div class="msep"></div><div class="mrow" style="cursor:default">Appearance<div class="seg" style="margin-left:auto" id="helptheme">${['Light','Dark','Auto'].map(x=>`<button aria-pressed="${(document.documentElement.dataset.theme||'light')===x.toLowerCase()}" data-ht="${x.toLowerCase()}">${x}</button>`).join('')}</div></div><div class="msep"></div><button class="mrow faint ok-ver" role="menuitem" ${tgt?`data-act="${tgt}"`:'disabled'}>Version ${OKV} · ${word}</button><div class="mrow faint" style="cursor:default;font-size:12.5px">Files stay on this Mac</div>`;
  m.setAttribute('role','menu'); m.classList.add('on'); growFrom(m);
}
/* The ? button says whether its menu is open (1.0.190 aria-expanded). The menu is closed from many places (a row, a
   press outside, Escape, Tab, the bell), so the button follows the menu's own class. */
{ const m=$('#helpmenu'), h=$('#helpbtn'), say=()=>{ const on=String(m.classList.contains('on')); if(h.getAttribute('aria-expanded')!==on) h.setAttribute('aria-expanded',on); };
  if(m&&h){ say(); new MutationObserver(say).observe(m,{attributes:true,attributeFilter:['class']}); } }
function okHelpDot(){ const h=$('#helpbtn'); if(!h) return; let d=h.querySelector('.ok-hdot'); if(!d){ d=document.createElement('span'); d.className='ok-hdot'; d.setAttribute('aria-hidden','true'); h.appendChild(d); } d.hidden=!(unlocked()&&UPD.avail); }
document.addEventListener('keydown',e=>{
  const m=$('#helpmenu'), open=m&&m.classList.contains('on');
  if(!open&&e.key==='ArrowDown'&&document.activeElement===$('#helpbtn')){ e.preventDefault(); helpMenu(); const f=$('#helpmenu .mrow[role=menuitem]'); f&&f.focus(); return; }
  if(!open) return;
  const items=$$('#helpmenu [role=menuitem]:not([disabled])'), i=items.indexOf(document.activeElement);
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); e.stopImmediatePropagation(); const n=items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length]; n&&n.focus(); }
  else if(e.key==='Home'||e.key==='End'){ e.preventDefault(); const n=e.key==='Home'?items[0]:items[items.length-1]; n&&n.focus(); }
  else if(e.key==='Escape'){ e.preventDefault(); e.stopImmediatePropagation(); m.classList.remove('on'); $('#helpbtn').focus(); }
  else if(e.key==='Tab'){ m.classList.remove('on'); }
},true);

/* ── updates: banner, dialog and What's new ── */
function updateBanner(){
  const n=$('#notice');
  if(UPD.installed){ const ok=UPD.installed==='ok'; n.hidden=false; n.className='notice'+(ok?'':' warn');
    noticeHtml(n,`${ico(ok?'check':'info')}<span>${ok?`<b>Updated to OfficeKit ${OKN}.</b> Your data and settings stayed. <a class="link acc" data-act="whatsnew">What’s new</a>`:`<b>The update didn’t install.</b> Nothing was changed. OfficeKit ${OKV} is still installed.`}</span><button class="tbtn ok-nx" data-act="closenotice" aria-label="Hide">${ico('x')}</button>`); return; }
  if(!(unlocked()&&UPD.avail)||UPD.dismissed===OKN) return;
  n.hidden=false; n.className='notice';
  noticeHtml(n,`${ico('download')}<span><b>OfficeKit ${OKN} is available.</b> You have ${OKV}. Your data and settings stay. <a class="link acc" data-act="whatsnew">What’s new</a></span><span class="ok-nacts"><a class="link acc" data-act="updatedlg">Update…</a><button class="tbtn ok-nx" data-act="closenotice" aria-label="Hide until the next version">${ico('x')}</button></span>`);
}
const okSteps=(upTo,fail)=>`<ol class="ok-steps">${['Opening the update','Checking it is signed by OfficeKit','Copying the new version','Closing and reopening OfficeKit (a few seconds)'].map((s,i)=>`<li class="${i<upTo?'done':i===upTo?(fail?'bad':'run'):''}">${i<upTo?ico('check'):i===upTo&&fail?ico('x'):'<span class="ok-sd"></span>'}${s}${i===2&&i===upTo&&!fail?`<div class="prog"><i style="width:${UPD.pct}%"></i></div>`:''}${i===upTo&&fail?`<small>${esc(fail)}</small>`:''}</li>`).join('')}</ol>`;
const okNotesHTML=()=>OK_NOTES.map(([v,d,g])=>`<div class="ok-rel"><b>${v}</b><span class="faint"> · ${d}</span>${Object.entries(g).map(([k,ls])=>`<div class="ok-relg">${k}</div><ul>${ls.map(l=>`<li>${esc(l)}</li>`).join('')}</ul>`).join('')}</div>`).join('');
function updateDialog(){
  const s=UPD.state, demo=`<p class="pg-demo">Prototype, next outcome: ${[['works','works'],['dlfail','download fails'],['instfail','install fails'],['notwritable','can’t replace itself'],['offline','server unreachable'],['latest','up to date']].map(([k,l])=>`<a class="link${UPD.next===k?' acc':''}" data-ok-next="${k}">${l}</a>`).join(' · ')}</p>`;
  const V={
    checking:['Checking for updates…','','','<button class="btn primary" data-act="close">Close</button>'],
    uptodate:['You’re up to date',`OfficeKit ${UPD.installed==='ok'?OKN:OKV} is the latest release.`,'','<button class="btn primary" data-act="close">Close</button>'],
    unavailable:['Couldn’t check for updates','OfficeKit couldn’t reach the update server. Everything else keeps working offline. Try again later.','','<button class="btn primary" data-act="close">Close</button>'],
    available:[`OfficeKit ${OKN} is available`,`You have ${OKV}. Download size: 212 MB.`,`<div class="ok-relbox"><p class="ok-relh">What’s new since ${OKV} · 1 release</p>${okNotesHTML()}</div><p class="faint ok-hint2">The download happens here and is checked before you install it. Your data and settings stay.</p>`,'<button class="btn" data-act="close">Not now</button><button class="btn primary" data-ok-upd="dl">Download update</button>'],
    downloading:[`Downloading OfficeKit ${OKN}`,'',`<div class="prog" role="progressbar" aria-valuenow="${UPD.pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${UPD.pct}%"></i></div><p class="faint" id="ok-updpct">${Math.round(212*UPD.pct/100)} MB of 212 MB · ${UPD.pct}%</p><p class="faint ok-hint2">You can keep working. Close this and the download continues; choose Check for updates… in the Help menu to see it again.</p>`,'<button class="btn" data-ok-upd="cancel">Cancel download</button>'],
    ready:[`OfficeKit ${OKN} is ready to install`,'Downloaded to your Downloads folder and checked against the published checksum.',`${okRec()?'<p class="amsg err" role="alert">Finish what is running first. Dictation is recording. Stop it, then install.</p>':''}<p class="faint ok-hint2">OfficeKit will close, replace itself in Applications and open again. It takes a few seconds.</p><p><a class="link" data-ps-toast="Shown in Finder: OfficeKit_${OKN}_aarch64.dmg" data-ok-finder>Show in Finder</a></p>`,`<button class="btn" data-act="close">Later</button><button class="btn primary" data-ok-upd="install" ${okRec()?'disabled':''}>Install and restart</button>`],
    installing:[`Installing OfficeKit ${OKN}`,'',okSteps(UPD.step||0)+'<p class="faint ok-hint2">Keep working; nothing you have open changes until OfficeKit closes. It reopens by itself.</p>',''],
    failed:['The update didn’t install','',okSteps(2,'There is not enough free space to copy the new version. Nothing was installed.'),'<button class="btn" data-act="close">Close</button><button class="btn primary" data-ok-upd="install">Try again</button>'],
    notwritable:['OfficeKit can’t replace itself here','OfficeKit cannot replace itself here. Open the installer and drag OfficeKit to Applications.','','<button class="btn" data-act="close">Close</button><button class="btn primary" data-ok-upd="openinst">Open installer and quit</button>'],
    dlfailed:['The download didn’t finish','The connection dropped before the download finished. Nothing was installed.','','<button class="btn" data-act="close">Close</button><button class="btn primary" data-ok-upd="dl">Try again</button>']}[s];
  if(!V) return;
  sheet(`<h2>${V[0]}</h2>${V[1]?`<p class="sub">${V[1]}</p>`:''}${s==='checking'?'<p class="faint"><span class="spin ok-spin"></span> Checking…</p>':''}${V[2]}${['checking','available','ready'].includes(s)?demo:''}${V[3]?`<div class="acts">${V[3]}</div>`:''}`);
}
async function okCheck(){
  if(['downloading','ready','installing'].includes(UPD.state)) return updateDialog();
  UPD.state='checking'; updateDialog(); await sleep(900); if(UPD.state!=='checking') return;
  UPD.state=UPD.next==='offline'?'unavailable':UPD.next==='latest'||UPD.installed==='ok'?'uptodate':'available';
  if(UPD.state==='available'){ UPD.avail=true; okHelpDot(); notice(); }
  if($('#sheet').classList.contains('on')) updateDialog();
}
async function okDownload(){
  UPD.state='downloading'; UPD.pct=0; updateDialog();
  while(UPD.state==='downloading'&&UPD.pct<100){ await sleep(60); UPD.pct+=2; const p=$('#ok-updpct'); if(p){ p.textContent=`${Math.round(212*UPD.pct/100)} MB of 212 MB · ${UPD.pct}%`; $('#sheet .prog i').style.width=UPD.pct+'%'; }
    if(UPD.next==='dlfail'&&UPD.pct>=46){ UPD.state='dlfailed'; UPD.next='works'; break; } }
  if(UPD.state==='downloading') UPD.state='ready';
  if($('#sheet').classList.contains('on')) updateDialog();
}
async function okInstall(){
  if(UPD.next==='notwritable'){ UPD.state='notwritable'; UPD.next='works'; return updateDialog(); }
  UPD.state='installing'; UPD.pct=0;
  for(UPD.step=0;UPD.step<4;UPD.step++){ updateDialog();
    if(UPD.step===2){ for(UPD.pct=0;UPD.pct<=100;UPD.pct+=10){ const b=$('#sheet .ok-steps .prog i'); if(b) b.style.width=UPD.pct+'%'; await sleep(70); if(UPD.next==='instfail'&&UPD.pct>=60){ UPD.state='failed'; UPD.next='works'; return updateDialog(); } } }
    else await sleep(600); }
  closeSheet(); UPD.state='idle'; UPD.avail=false; UPD.installed='ok'; okHelpDot(); notice(); toast(`OfficeKit reopened on ${OKN}`);
}
function whatsNew(){
  sheet(`<h2>What’s new in OfficeKit</h2><p class="faint" id="ok-wn">Loading…</p><div class="acts"><button class="btn primary" data-act="close">Close</button></div>`); growFrom($('#sheet'));
  setTimeout(()=>{ const w=$('#ok-wn'); if(!w) return;
    if(UPD.next==='offline'){ w.className='amsg err'; w.textContent='What’s new could not be loaded. Check your connection and try again.'; return; }
    if(UPD.installed==='ok'&&!UPD.avail){ w.outerHTML=`<div class="ok-relbox">${okNotesHTML()}</div>`; return; }
    if(!UPD.avail){ w.textContent='You’re up to date.'; return; }
    w.outerHTML=`<div class="ok-relbox">${okNotesHTML()}</div>`; },500);
}

/* ── Help & feedback ── */
const FB={tab:'new',sending:false,next:'works',reports:[{t:'Compress PDF stalls at 90%',k:'Bug',pill:'Fixed in 1.0.189',sent:'2 Dec',ref:'OK-4F7M2',leaves:'25 Dec'},{t:'Add a CAGR calculator',k:'Feature',pill:'Received',sent:'9 Dec',ref:'OK-8Q1ZD',leaves:'9 Mar'},{t:'Bank statement totals off by one row',k:'Bug',pill:'Received',sent:'',ref:'',old:1}],empty:false};
const FB_ERR={offline:'Could not reach OfficeKit support. Nothing was sent and your text is kept here. Try again when you are online.',many:'Too many reports from this Mac today. Try again tomorrow.',rejected:'That report could not be sent. Check the title and your text, then try again.',down:'OfficeKit support is temporarily unavailable. Nothing was sent. Try again later.'};
function reportDialog(pre){
  pre=pre||{}; FB.tab=pre.tab||'new'; FB.pre=pre; fbPaint(); growFrom($('#sheet'));
}
function fbPaint(){
  const p=FB.pre||{}, n=FB.empty?0:FB.reports.length;
  const tabs=`<div class="ttabs" role="tablist" style="margin:10px 0 12px"><button role="tab" aria-selected="${FB.tab==='new'}" data-ok-fbtab="new">New report</button><button role="tab" aria-selected="${FB.tab==='mine'}" data-ok-fbtab="mine">My reports${n?` <span class="badge ok-fbn">${n}</span>`:''}</button></div>`;
  let body, acts;
  if(FB.tab==='new'){
    const type=p.type||'Report a bug';
    body=`<div class="fields ok-fb">
      <div class="fld"><label for="fb-email">Email for a reply (optional)</label><div class="input"><input id="fb-email" type="email" placeholder="you@example.com" maxlength="254"></div></div>
      <div class="fld"><label for="fb-type">What would you like to share?</label><select id="fb-type">${['Report a bug','Request a feature','Leave a testimonial'].map(o=>`<option ${o===type?'selected':''}>${o}</option>`).join('')}</select></div>
      <div class="fld"><label for="fb-title">Short title</label><div class="input"><input id="fb-title" maxlength="160" placeholder="Brief summary of the issue..." value="${esc(p.title||'')}"></div></div>
      <div class="fld"><label for="fb-desc">Your feedback</label><textarea id="fb-desc" class="ta" rows="4" maxlength="8000" style="font-family:var(--font)" placeholder="Describe what you were doing, expected behavior, and error messages...">${esc(p.desc||'')}</textarea></div>
      <div class="ok-testi" ${type==='Leave a testimonial'?'':'hidden'}><div class="fld"><label for="fb-name">Display name (optional)</label><div class="input"><input id="fb-name" maxlength="80" placeholder="Name to show with your testimonial"></div></div>
      <label class="ok-chk"><input type="checkbox" id="fb-ok"> OfficeKit may publish this testimonial with my display name. This permission is separate from sending the report.</label></div>
      <details class="ok-what"><summary>See exactly what is sent</summary><p>Your title and text, your email if you enter one, the OfficeKit version, the macOS version, your Mac model and an anonymous install id${unlocked()?' (and a hash of this Mac’s activation id)':''}. Never your files, file names or paths. Nothing is attached.</p></details>
      <p class="amsg" id="fb-msg" role="status" aria-live="polite"></p>
      <p class="pg-demo">Prototype, next send: ${[['works','works'],['offline','offline'],['many','too many today'],['rejected','rejected'],['down','support unavailable']].map(([k,l])=>`<a class="link${FB.next===k?' acc':''}" data-ok-fbnext="${k}">${l}</a>`).join(' · ')}</p></div>`;
    acts=`<span class="faint ok-fbfoot">You get a reference to quote in replies.</span><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="fb-send" data-ok-fbsend>${FB.retry?'Try again':'Send report'}</button>`;
  } else {
    body=FB.empty?`<div class="ok-none"><b>No reports yet</b><p class="muted">Reports you send from this Mac appear here with their status. <a class="link acc" data-ok-fbtab="new">Write a report</a></p></div>`
      :`<div class="rlist">${FB.reports.map(r=>`<div class="li"><b>${esc(r.t)}<span class="faint ok-fbm">${r.old?'Sent before this list existed':`${r.k} · sent ${r.sent} · ${r.ref} · leaves this list on ${r.leaves}`}</span></b><span class="${/Fixed/.test(r.pill)?'chip-ok':'chip-n'}">${r.pill}</span></div>`).join('')}</div>`;
    body+=`<p class="faint ok-fbfoot2">Reports stay on this Mac. A fixed report leaves the list 10 days after the fix is found.</p><p class="pg-demo">Prototype: <a class="link" data-ok-fbempty>${FB.empty?'show reports':'show an empty list'}</a> · <a class="link" data-ok-fbtoast>the launch toast for a fixed report</a></p>`;
    acts=`<span class="faint ok-fbfoot">Quote the reference if you write to us.</span><button class="btn primary" data-act="close">Close</button>`;
  }
  sheet(`<h2>Help &amp; feedback</h2><p class="sub">Send a report to OfficeKit support. We tell you here when a fix ships.</p>${tabs}${body}<div class="acts">${acts}</div>`,true);
}
async function fbSend(){
  const m=$('#fb-msg'), b=$('#fb-send'), ti=$('#fb-title').value.trim(), de=$('#fb-desc').value.trim(), testi=$('#fb-type').value==='Leave a testimonial';
  m.className='amsg';
  if(!ti||!de){ m.className='amsg err'; m.textContent='Add a short title and describe your feedback before sending.'; (ti?$('#fb-desc'):$('#fb-title')).focus(); return; }
  if(testi&&$('#fb-ok').checked&&!$('#fb-name').value.trim()){ m.className='amsg err'; m.textContent='Add a display name before allowing publication.'; $('#fb-name').focus(); return; }
  b.disabled=true; m.className='amsg pg-work'; m.textContent='Sending your report…'; await sleep(1000); b.disabled=false;
  if(FB.next!=='works'){ m.className='amsg err'; m.textContent=FB_ERR[FB.next]; b.textContent='Try again'; FB.next='works'; return; }
  const ref='OK-'+Math.random().toString(36).slice(2,7).toUpperCase(), mail=$('#fb-email').value.trim();
  FB.reports.unshift({t:ti,k:testi?'Testimonial':$('#fb-type').value==='Request a feature'?'Feature':'Bug',pill:'Received',sent:'19 Dec',ref,leaves:'19 Mar'});
  ['fb-title','fb-desc','fb-email'].forEach(id=>$('#'+id).value=''); b.textContent='Send report';
  m.className='amsg ok'; m.textContent=`Sent. Your reference is ${ref}. We will tell you in the app when a fix ships${mail?' and email you':''}.`;
  $('.ttabs [data-ok-fbtab="mine"]').innerHTML=`My reports <span class="badge ok-fbn">${FB.reports.length}</span>`;
}

/* ── "This operation didn't finish" and "OfficeKit closed unexpectedly" ── */
function opError(){
  sheet(`<h2>This operation didn’t finish</h2><p class="sub">Review the error details and choose whether to copy them.</p>
    <div class="ok-errsum"><b>Error summary</b><p>Compress PDF stopped: the PDF engine exited while writing page 14 of Scanned archive 1998.pdf.</p></div>
    <details class="ok-what"><summary>Technical details</summary><pre class="mono ok-pre">PdfEngineError: write failed (code 5)\n  at compress_pages (engine_pdf.py:812)\n  at run_job (jobs.py:144)</pre></details>
    <p class="faint ok-hint2" id="ok-cmsg" role="status">Your diagnostic details stay on this Mac unless you choose to copy them into a report.</p>
    <div class="acts"><button class="btn" data-act="close">Close</button><button class="btn" data-ok-copydiag>Copy diagnostic details</button><button class="btn primary" data-ok-bug="crash_modal">Report bug</button></div>`); growFrom($('#sheet'));
}
function crashNotice(stage){
  const facts=`<dl class="dl"><dt>OfficeKit version</dt><dd>${OKV}</dd><dt>macOS</dt><dd>15.2</dd><dt>Closed</dt><dd>18 Dec 2026, 16:42</dd></dl>`;
  if(stage==='sent') return sheet(`<h2>Thank you. Report sent</h2><p class="sub">Your reference is OK-9XQ3T. We tell you here when a fix ships.</p><div class="acts"><button class="btn primary" data-act="close">Done</button></div>`);
  sheet(`<h2>OfficeKit closed unexpectedly</h2><p class="sub">It quit on 18 Dec, 16:42. Your files were not changed.</p>${facts}
    <details class="ok-what"><summary>See exactly what is sent</summary><p>Only the lines above and the title “OfficeKit closed unexpectedly”. Never your files, file names or text. It goes through Help &amp; feedback and you get an OK- reference.</p></details>
    <label class="ok-chk"><input type="checkbox" id="ok-crr"> Reopen OfficeKit automatically after a crash</label>
    ${stage==='sending'?'<div class="prog"><i class="ok-ind"></i></div>':''}${stage==='fail'?'<p class="amsg err" role="alert">The report could not be sent. Nothing was sent.</p>':''}
    <div class="acts"><button class="btn" data-act="close">Not now</button><button class="btn primary" data-ok-crsend ${stage==='sending'?'disabled':''}>${stage==='sending'?'Sending…':stage==='fail'?'Try again':'Send report'}</button></div>`);
}

/* ── Keyboard shortcuts ── */
function shortcutsDialog(){
  if($('#sheet').classList.contains('on')&&$('#sheet .ok-keys')){ ACT.close(); return; }
  const S=[['In OfficeKit',[['Search tools, settings and tasks','⌘K'],['All tools','⌘1'],['Activity','⌘2'],['Settings','⌘,'],['Keyboard shortcuts','⌘/'],['Recent tools','⌥R'],['Favorites','⌥F'],['Open files','⌘O'],['Run the tool’s action','⌘↩'],['Back','⌘[ or Esc']]],
    ['This window',[['Halves','⌃⌥ ← → ↑ ↓'],['Corners','⌃⌥ U I J K'],['Center','⌃⌥C'],['Maximize','⌃⌥↩'],['Restore','⌃⌥⌫'],['Fullscreen','⌃⌥F'],['Previous / next screen','⌃⌥⇧ ← →']]],
    ['Anywhere on this Mac',[['Launcher','⌃⌥Space'],['Clipboard history','⌘⌥V'],['Snippets','⌘⌥S'],['Screenshot','⌘⇧6'],['Speech to text','Hold Left ⌥']]]];
  sheet(`<h2>Keyboard shortcuts</h2><div class="ok-keys">${S.map(([h,r])=>`<div><div class="faint ok-kh">${h}</div>${r.map(x=>`<div class="ok-kr"><span>${x[0]}</span><span class="mono faint">${x[1]}</span></div>`).join('')}</div>`).join('')}</div><p class="faint ok-hint2">Typing on the All tools page starts a search. Window keys can be changed in Settings › Windows &amp; desktops.</p><div class="acts"><a class="link" data-act="allsettings" data-s="windows">Change shortcuts in Settings</a><button class="btn primary" data-act="close">Done</button></div>`,true); growFrom($('#sheet'));
}
const WIN_KEY={ArrowLeft:'Left half',ArrowRight:'Right half',ArrowUp:'Top half',ArrowDown:'Bottom half',KeyU:'Top-left',KeyI:'Top-right',KeyJ:'Bottom-left',KeyK:'Bottom-right',KeyC:'Center',Enter:'Maximize',Backspace:'Restore',KeyF:'Fullscreen'};
document.addEventListener('keydown',e=>{
  const a=document.activeElement, typing=a&&(/INPUT|TEXTAREA|SELECT/.test(a.tagName)||a.isContentEditable);
  const overlay=['#pal','#sheet','#setup','#launcher','#clip','#snip'].some(s=>$(s)&&$(s).classList.contains('on'))||$('#win').classList.contains('away');
  if(e.metaKey&&e.code==='KeyQ'){ e.preventDefault(); okQuit(); return; }
  if(overlay) return;
  if(e.metaKey&&!e.shiftKey&&!e.altKey&&(e.key==='1'||e.key==='2')){ e.preventDefault(); navTo(e.key==='1'?'tools':'activity'); return; }
  if(DEMO&&e.metaKey&&e.code==='KeyW'&&!typing){ e.preventDefault(); winAway(true); setScene('desktop'); countButtons(); return; }
  if(typing) return;
  if(e.altKey&&!e.metaKey&&!e.ctrlKey&&(e.code==='KeyR'||e.code==='KeyF')){ e.preventDefault(); st.tchip=e.code==='KeyR'?'Recent':'Favorites'; st.tq=''; if(st.view==='tools') renderAll(); else navTo('tools'); return; }
  if(DEMO&&e.ctrlKey&&e.altKey&&!e.metaKey&&(WIN_KEY[e.code]||e.shiftKey)){ const n=e.shiftKey?{ArrowLeft:'Previous screen',ArrowRight:'Next screen'}[e.code]:WIN_KEY[e.code]; if(n){ e.preventDefault(); toast(`OfficeKit window: ${n}`); } return; }
  if(st.view==='tools'&&e.key.length===1&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&/\S/.test(e.key)){ e.preventDefault(); openPal(); setTimeout(()=>{ const p=$('#pin'); p.value=e.key; palRender(); },40); return; }
  if(st.view==='tool'&&st.tool&&st.fromIntake===st.tool.id&&(e.key==='Backspace'||(e.metaKey&&e.code==='KeyZ'))){ e.preventDefault(); back(); }
});

/* ── App tour: 7 steps, as today, pointed at the redesign's places ── */
const TOUR=[['[data-nav="start"]','Step 1 of 7 · Your files','Everything stays on this Mac','Your files, recordings and numbers are worked on here, never uploaded. OfficeKit goes online for licence checks, updates and reports you choose to send.'],
  ['#search','Step 2 of 7 · Search','Say what you want to do','Press ⌘K and type it: “shrink pdf”, “bank statement to excel”, “20% of 480”. You don’t need to know a tool’s name.'],
  ['voice_transcription','Step 3 of 7 · Voice','Talk instead of typing','Hold one key in any app and speak; the words are typed for you. macOS asks once for the microphone and once for App control.'],
  ['clipboard_manager','Step 4 of 7 · Clipboard','Get back what you copied','Press ⌘⌥V in any app to see what you copied before, and press 1 to 9 to paste it. Passwords are never saved.'],
  ['@windows','Step 5 of 7 · Windows','Put windows side by side','Move any window to a half or a corner with a shortcut. You can also show CPU, memory and battery in the menu bar.'],
  ['storage_analyzer','Step 6 of 7 · Storage','Find space to free','See what takes up room, and clear only what you tick.'],
  ['[data-nav="activity"]','Step 7 of 7 · Activity','See what is running','Long jobs keep going while you do something else. Watch or stop them here.']];
const TR={i:0,on:false,from:null,dont:false,seen:false};
function tour(){ TR.from=route(); TR.on=true; TR.i=0; tourPaint(); }
function tourPaint(){
  const [where,badge,title,desc]=TOUR[TR.i], tip=$('#tourtip');
  TR.sel=where; TR.at='';
  if(where==='@windows'){ if(st.view!=='settings'||st.sset!=='windows'){ st.sset='windows'; navTo('settings'); } TR.sel='#v-settings h1'; }
  else if(BYID[where]){ if(canRun(BYID[where])&&!(st.view==='tool'&&st.tool&&st.tool.id===where)) openToolNav(where); TR.sel=canRun(BYID[where])?'#toolhead h1':'.tbar [data-nav="tools"]'; }
    tip.innerHTML=`<div class="ok-tt"><span class="faint">${esc(badge)}</span><a class="ok-tx" data-ok-tour="x" aria-label="Close tour">${ico('x')}</a></div><b class="ok-ttl">${esc(title)}</b><div>${esc(desc)}</div>
      <div class="ok-tdots" aria-hidden="true">${TOUR.map((_,i)=>`<i class="${i===TR.i?'on':''}"></i>`).join('')}</div>
      <div class="ok-tnav"><label class="ok-tdont"><input type="checkbox" data-ok-tour="dont" ${TR.dont?'checked':''}> Don’t show on start</label><a class="link${TR.i?'':' ok-dis'}" data-ok-tour="back" ${TR.i?'':'aria-disabled="true"'}>Back</a><a class="link acc" data-ok-tour="next">${TR.i===TOUR.length-1?'Get Started':'Next'}</a></div>`;
  tip.setAttribute('aria-label',title); tip.classList.add('on'); if(!TR.follows){ TR.follows=true; tourFollow(); }
}
/* What the step points at. A title is outlined by its words, not by the empty line after them. */
function tourRect(){
  const el=$(TR.sel); if(!el||!el.getClientRects().length) return null; if(el.tagName!=='H1') return el.getBoundingClientRect();
  const words=document.createRange(); words.selectNodeContents(el); return words.getBoundingClientRect();
}
/* Pages scroll, and lay out after they open, so the outline and the card stay with what they point at. */
function tourFollow(){
  const m=$('#tourmark')||$('#mac').appendChild(Object.assign(document.createElement('i'),{id:'tourmark'}));
  if(!TR.on){ TR.follows=false; m.hidden=true; return; }
  const r=tourRect(), mr=$('#mac').getBoundingClientRect(), tip=$('#tourtip'), at=r?[r.left,r.top,r.width,r.height,mr.width,mr.height].join():''; m.hidden=!r;
  if(r&&at!==TR.at){ TR.at=at;
    Object.assign(m.style,{left:`${r.left-mr.left-6}px`,top:`${r.top-mr.top-6}px`,width:`${r.width+12}px`,height:`${r.height+12}px`});
    tip.style.left=Math.min(mr.width-310,Math.max(10,r.left-mr.left-6))+'px'; tip.style.top=Math.max(10,Math.min(mr.height-tip.offsetHeight-10,r.bottom-mr.top+18))+'px'; }
  requestAnimationFrame(tourFollow);
}
function tourEnd(){ TR.on=false; TR.seen=true; $('#tourtip').classList.remove('on'); if(TR.from) goRoute(TR.from); }
document.addEventListener('click',e=>{ const el=e.target.closest('[data-ok-tour]'); if(!el) return; const k=el.dataset.okTour;
  if(k==='dont'){ TR.dont=el.checked; TR.seen=true; return; } e.preventDefault();
  if(k==='x') tourEnd(); else if(k==='back'&&TR.i){ TR.i--; tourPaint(); } else if(k==='next'){ if(TR.i===TOUR.length-1) tourEnd(); else { TR.i++; tourPaint(); } } });
window.addEventListener('keydown',e=>{ if(!TR.on) return;
  if(e.key==='Escape'){ e.preventDefault(); e.stopImmediatePropagation(); tourEnd(); }
  else if(e.key==='ArrowRight'&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName)){ e.preventDefault(); e.stopImmediatePropagation(); if(TR.i<TOUR.length-1){ TR.i++; tourPaint(); } }
  else if(e.key==='ArrowLeft'&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName)){ e.preventDefault(); e.stopImmediatePropagation(); if(TR.i){ TR.i--; tourPaint(); } } },true);
/* First install: the tour starts 350 ms after first-run setup closes, unless "Don't show on start". */
new MutationObserver(()=>{ const s=$('#setup'); if(!s.classList.contains('on')&&s.dataset.okWas&&!TR.seen&&!TR.dont){ TR.seen=true; setTimeout(()=>{ if(!$('#win').classList.contains('away')) tour(); },350); } s.dataset.okWas=s.classList.contains('on')?'1':''; }).observe($('#setup'),{attributes:true,attributeFilter:['class']});

/* ── History: saved results (calculator snapshots and meeting notes) and recent tools ── */
const HX={open:null,down:false,recs:[
  {id:'r1',tool:'loan_emi',title:'Loan EMI · 40,00,000 at 8.5% for 20 years',sum:[['EMI','₹34,713'],['Total interest','₹43,31,103'],['Total paid','₹83,31,103']],saved:'Today 10:12',calc:'19 Dec 2026, 10:12',inputs:[['Loan amount','₹40,00,000'],['Interest rate','8.5%'],['Term','20 years'],['Start date','Undefined']],rows:240,assume:[['Rate basis','nominal annual'],['Rounding','to the nearest rupee']]},
  {id:'r2',tool:'meeting_notes',title:'Team sync · 18 Dec',notes:true,sum:[['Action items','2'],['Decisions','1']],saved:'Yesterday 15:40'},
  {id:'r3',tool:'percentage',title:'Percentage · 15% of 800',sum:[['Result','120']],saved:'Mon 09:05',calc:'15 Dec 2026, 09:05',inputs:[['Mode','Percent of'],['Percent','15%'],['Value','800']],rows:0,assume:[]}]};
function renderHistory(){
  const v=$('#v-history'), x=HX.recs.find(r=>r.id===HX.open);
  const saved=HX.down?`<p class="amsg err" role="alert">Saved results are unavailable because local storage could not be read. Existing data has been left untouched.</p>`
    :HX.recs.length?`<div class="ok-hlist">${HX.recs.map(r=>{
      const meta=r.notes?r.sum.map(([l,v])=>`${v} ${l.toLowerCase().replace(/s$/,+v===1?'':'s')}`).join(' · '):`${r.sum[0][0]} ${r.sum[0][1]}`;
      const act=(k,ic,l,cls='')=>`<button class="row-act ok-hact ${cls}" data-ok-h="${k}" data-id="${r.id}" title="${l}" aria-label="${l}: ${esc(r.title)}">${ico(ic)}</button>`;
      return `<div class="ok-hrec${r.id===HX.open?' on':''}" role="button" tabindex="0" data-ok-h="${r.id===HX.open?'close':'open'}" data-id="${r.id}" aria-expanded="${r.id===HX.open}">
        <span class="ok-hglyph">${ico(r.notes?'text':'calc')}</span>
        <span class="ok-htext"><b>${esc(r.title)}</b><span>${meta} · ${r.saved}</span></span>
        <span class="ok-hacts">${act('export','download',r.notes?'Download Markdown':'Export')}${r.notes?'':act('reuse','sliders','Reuse inputs')}${act('del','trash','Delete','ok-hdel')}</span>
      </div>`; }).join('')}</div>`
    :'<p class="muted ok-empty">Results and meeting notes you save will appear here. They stay on this device.</p>';
  const detail=x?`<div class="card ok-hdet" role="region" aria-label="Saved result"><div class="ok-thead"><div><h2 style="margin:0">${esc(x.title)}</h2><p class="faint">${x.notes?`Saved ${x.saved} · Markdown, as saved`:`Calculated ${x.calc}`}</p></div><a class="link" data-ok-h="close">Close</a></div>
    ${x.notes?`<pre class="ok-pre">${esc(PG_NOTES.split('\n').slice(0,12).join('\n'))}</pre>`:`<div class="ok-hgrid"><div><div class="ok-relg">Original result</div><dl class="dl">${x.sum.map(([l,v])=>`<dt>${l}</dt><dd>${v}</dd>`).join('')}</dl></div><div><div class="ok-relg">Inputs used</div><dl class="dl">${x.inputs.map(([l,v])=>`<dt>${l}</dt><dd>${v}</dd>`).join('')}</dl></div></div>
      ${x.rows?`<div class="ok-relg">Loan schedule · ${x.rows} rows</div><table class="ok-tbl"><thead><tr><th>Month</th><th>EMI</th><th>Interest</th><th>Principal</th><th>Balance</th></tr></thead><tbody>${[1,2,3].map(i=>`<tr><td>${i}</td><td>34,713</td><td>${(28333-i*96).toLocaleString('en-IN')}</td><td>${(6380+i*96).toLocaleString('en-IN')}</td><td>${(4000000-i*6430).toLocaleString('en-IN')}</td></tr>`).join('')}</tbody></table><p class="faint ok-hint2">Showing 50 of ${x.rows} rows. Full-document exports retain every row.</p>`:''}
      ${x.assume.length?`<details class="ok-what"><summary>Assumptions</summary><dl class="dl">${x.assume.map(([l,v])=>`<dt>${l}</dt><dd>${v}</dd>`).join('')}</dl></details>`:''}`}</div>`:'';
  v.innerHTML=`<div class="pagehead"><div><h1>History</h1><p>Saved results and tools you used recently. Kept on this Mac.</p></div></div>
  <div class="card"><div class="ok-thead ok-hhead"><h2 style="margin:0">Saved results</h2><span class="faint">On this Mac, exactly as saved</span></div>${saved}</div>${detail}
  <div class="card"><div class="ok-thead"><h2 style="margin:0">Recent tools</h2>${st.recent.length?'<a class="link" data-ok-h="clear">Clear history</a>':''}</div>${st.recent.length?`<div class="tools" style="grid-template-columns:1fr 1fr">${st.recent.map(id=>tile(BYID[id])).join('')}</div>`:'<p class="muted ok-empty">Tools you open show up here.</p>'}</div>
  ${pgDemo([['okhdown',HX.down?'local storage reads again':'local storage could not be read'],['okhsave','a save that fails']])}`;
  if(x) ownBar(x.notes?'Saved on this Mac':'Saved on this Mac · not recalculated',x.notes?[{l:'Copy',fn:()=>toast('Copied')},{l:'Download Markdown',p:1,fn:()=>toast('Saved officekit-meeting-notes-2026-12-18.md')}]:[{l:'Copy',fn:()=>toast('Copied')},{l:'Download',fn:()=>exportDialog(x)},{l:'Reuse inputs',p:1,fn:()=>okReuse(x)}]);
  else if(st.view==='history') bar(null);
  countButtons();
}
function okReuse(x){ HX.open=null; openToolNav(x.tool); setTimeout(()=>toast('Saved inputs loaded. Run the calculator to create a fresh result.'),300); }
const EXP_F=[['Markdown (.md)','md'],['HTML (.html)','html'],['JSON (.json)','json'],['CSV (.csv)','csv'],['Excel workbook (.xlsx)','xlsx'],['PowerPoint (.pptx)','pptx'],['PDF report (.pdf)','pdf'],['JPEG summary (.jpg)','jpg'],['PNG summary (.png)','png']];
function exportDialog(x){
  HX.exp=x;
  sheet(`<p class="pg-eyebrow">Saved result</p><h2>Export result</h2><p class="sub"><b>${esc(x.title)}</b><br>Calculated ${x.calc}<br>${x.sum.map(([l,v])=>`${l}: ${v}`).join(' · ')}</p>
    ${x.rows?`<p class="faint ok-hint2">${x.rows} detail rows included in full-document formats. PNG/JPEG are one-page summaries.</p>`:''}
    <div class="fields"><div class="fld"><label for="ok-xf">Format</label><select id="ok-xf">${EXP_F.map(([l,v])=>`<option value="${v}">${l}</option>`).join('')}</select></div>
    <label class="ok-chk"><input type="checkbox" id="ok-xa" checked> Add “Generated with OfficeKit · officekit.app” to formats that support attribution.</label></div>
    <p class="faint ok-hint2">The export uses this saved calculation without recalculating it.</p><p class="amsg" id="ok-xmsg" role="status" aria-live="polite"></p>
    <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-ok-xgo>Download export</button></div>`); growFrom($('#sheet'));
}
async function exportGo(){
  /* The button shows the work, then "✓ Saved", and the sheet closes; an error keeps the sheet open. */
  const x=HX.exp, f=$('#ok-xf').value, m=$('#ok-xmsg'), b=$('[data-ok-xgo]'), lbl=b.innerHTML;
  m.className='amsg'; m.textContent=''; b.disabled=true; b.innerHTML='<span class="spin"></span>Preparing…'; await sleep(700);
  b.disabled=false; b.innerHTML=lbl;
  if((f==='png'||f==='jpg')&&x.rows>100){ m.className='amsg err'; m.textContent='Result summary is too long for a one-page image; export it as PDF or HTML'; return; }
  lastPress={el:b,t:performance.now()}; closeSheet(); toast(`Saved ${x.tool}-result.${f} to Downloads`);
}

/* ── macOS app menu (Tauri's default menus) and Quit ── */
const APPMENU={OfficeKit:[['About OfficeKit','about'],['-'],['Services','svc'],['-'],['Hide OfficeKit','hide','⌘H'],['Hide Others','none','⌥⌘H'],['Show All','none'],['-'],['Quit OfficeKit','quit','⌘Q']],File:[['Close Window','hide','⌘W']],Edit:[['Undo','none','⌘Z'],['Redo','none','⇧⌘Z'],['-'],['Cut','none','⌘X'],['Copy','none','⌘C'],['Paste','none','⌘V'],['Select All','none','⌘A']],View:[['Enter Full Screen','full','⌃⌘F']],Window:[['Minimize','hide','⌘M'],['Zoom','none'],['-'],['Close Window','hide']],Help:[['Search','none']]};
(()=>{ const mb=$('#menubar'); if(!mb) return; [...mb.children].filter(x=>!x.classList.contains('r')&&APPMENU[x.textContent.trim()]).forEach(x=>{ x.dataset.okMenu=x.textContent.trim(); x.setAttribute('role','button'); x.tabIndex=0; });
  const d=document.createElement('div'); d.id='ok-amenu'; d.className='ok-amenu'; d.setAttribute('role','menu'); $('#mac').appendChild(d); })();
function okMenu(el){ const d=$('#ok-amenu'), k=el&&el.dataset.okMenu; if(!k||(d.classList.contains('on')&&d.dataset.k===k)){ d.classList.remove('on'); return; }
  const r=el.getBoundingClientRect(), mr=$('#mac').getBoundingClientRect(); d.dataset.k=k; d.style.left=(r.left-mr.left)+'px';
  d.innerHTML=APPMENU[k].map(([l,a,kc])=>l==='-'?'<div class="msep"></div>':`<button class="mrow" role="menuitem" data-ok-am="${a}">${l}${kc?`<span class="faint ok-amk">${kc}</span>`:''}</button>`).join(''); d.classList.add('on'); }
function okQuit(){
  const busy=PG.rec||st.running||ACTV.run.length;
  if(!busy){ winAway(true); setScene('desktop'); toast('OfficeKit quit. Open it again from the Dock.'); countButtons(); return; }
  winAway(false); sheet(`<h2>Quit OfficeKit?</h2><p class="sub">Quitting stops the active recording or file operations.</p><div class="acts"><button class="btn" data-act="close" id="ok-qcancel">Cancel</button><button class="btn primary" data-ok-quit>Quit</button></div>`); setTimeout(()=>{ const c=$('#ok-qcancel'); c&&c.focus(); },40);
}
document.addEventListener('click',e=>{
  const q=s=>e.target.closest(s); let el;
  if((el=q('[data-ok-menu]'))){ okMenu(el); return; }
  if(!q('#ok-amenu')) $('#ok-amenu')?.classList.remove('on'); // no app menu without the review menu bar
  if((el=q('[data-ok-am]'))){ $('#ok-amenu').classList.remove('on'); const a=el.dataset.okAm;
    if(a==='about') sheet(`<div style="text-align:center"><svg viewBox="0 0 1024 1024" width="64" height="64" aria-hidden="true"><use href="#icon"/></svg><h2>OfficeKit</h2><p class="sub">Version ${OKV}</p></div><div class="acts"><button class="btn primary" data-act="close">Close</button></div>`);
    else if(a==='quit') okQuit(); else if(a==='hide'){ winAway(true); setScene('desktop'); countButtons(); } else if(a==='full') toast('OfficeKit fills the screen'); else if(a==='svc') toast('No services apply'); return; }
  if(q('[data-ok-quit]')){ closeSheet(); ACTV.run=[]; winAway(true); setScene('desktop'); toast('OfficeKit quit.'); return; }
});

/* ── Activity, updates, feedback, errors: the click wiring ── */
document.addEventListener('click',e=>{
  const q=s=>e.target.closest(s); let el;
  if((el=q('[data-pgdemo]'))&&/^ok/.test(el.dataset.pgdemo)){ e.stopImmediatePropagation(); const k=el.dataset.pgdemo;
    if(k==='oktask'){ ACTV.run.push({tool:BYID.duplicate_finder?BYID.duplicate_finder.n:'Find duplicates',id:BYID.duplicate_finder?'duplicate_finder':'storage_analyzer',title:'Pictures folder',phase:'Working',pct:4,total:2000,unit:'files'}); renderActivity(); actBadge(); }
    else if(k==='okerr') opError(); else if(k==='okcrash') crashNotice();
    else if(k==='oksearch'){ st.searchDown=!st.searchDown; renderActivity(); toast(st.searchDown?'Tool search is now unavailable. Try ⌘K.':'Tool search works again'); }
    else if(k==='okupd'){ if(!unlocked()){ toast('Updates show only while OfficeKit is activated'); return; } UPD.avail=true; UPD.dismissed=null; okHelpDot(); notice(); toast(`The launch check found ${OKN}`); }
    else if(k==='okhdown'){ HX.down=!HX.down; renderHistory(); } else if(k==='okhsave') okCornerNote('Could not save this preference on this device (storage-full). The tool is still available.');
    return; }
  if((el=q('[data-ok-h]'))){ e.stopPropagation(); const k=el.dataset.okH, x=HX.recs.find(r=>r.id===el.dataset.id);
    if(k==='open'){ HX.open=x.id; renderHistory(); const d=$('.ok-hdet'); d&&d.scrollIntoView({block:'nearest',behavior:'smooth'}); }
    else if(k==='close'){ HX.open=null; renderHistory(); }
    else if(k==='export'){ if(x.notes) toast('Saved officekit-meeting-notes-2026-12-18.md'); else exportDialog(x); }
    else if(k==='reuse') okReuse(x);
    else if(k==='del'){ HX.recs=HX.recs.filter(r=>r!==x); if(HX.open===x.id) HX.open=null; renderHistory(); }
    else if(k==='clear'){ st.recent=[]; renderHistory(); toast('Recent history cleared'); }
    return; }
  if(q('[data-ok-xgo]')){ exportGo(); return; }
  if((el=q('[data-ok-next]'))){ UPD.next=el.dataset.okNext; updateDialog(); return; }
  if((el=q('[data-ok-upd]'))){ const k=el.dataset.okUpd; if(k==='dl') okDownload(); else if(k==='cancel'){ UPD.state='available'; toast('The download was cancelled.'); updateDialog(); } else if(k==='install'){ if(okRec()) return; okInstall(); } else if(k==='openinst'){ closeSheet(); UPD.state='idle'; winAway(true); setScene('desktop'); toast('Opened the installer. Drag OfficeKit to Applications.'); } return; }
  if((el=q('[data-ok-fbtab]'))){ FB.tab=el.dataset.okFbtab; fbPaint(); return; }
  if((el=q('[data-ok-fbnext]'))){ FB.next=el.dataset.okFbnext; $$('[data-ok-fbnext]').forEach(a=>a.classList.toggle('acc',a===el)); return; }
  if(q('[data-ok-fbsend]')){ fbSend(); return; }
  if(q('[data-ok-fbempty]')){ FB.empty=!FB.empty; fbPaint(); return; }
  if(q('[data-ok-fbtoast]')){ toast('Your report OK-4F7M2 is fixed in OfficeKit 1.0.189.'); return; }
  if(q('[data-ok-copydiag]')){ const m=$('#ok-cmsg'); if(m) m.textContent='Copied to clipboard. No report was sent. Copied details may include local file paths. Nothing is sent automatically.'; return; }
  if((el=q('[data-ok-bug]'))){ const src=el.dataset.okBug, ctx=el.dataset.ctx||'Compress PDF stopped: the PDF engine exited while writing page 14.'; closeSheet(); reportDialog({type:'Report a bug',title:src==='crash_modal'?'This operation didn’t finish':`Error in ${st.tool?st.tool.n:'OfficeKit'}`,desc:`What happened:\n${ctx}\n\nTool: ${st.tool?st.tool.n:'—'}\nSteps:\n1. `}); return; }
  if(q('[data-ok-crsend]')){ crashNotice('sending'); setTimeout(()=>{ if($('#sheet').classList.contains('on')&&$('#sheet [data-ok-crsend]')) crashNotice('sent'); },1300); return; }
});
document.addEventListener('change',e=>{ if(e.target.id==='fb-type'){ const t=$('.ok-testi'); if(t) t.hidden=e.target.value!=='Leave a testimonial'; } if(e.target.id==='ok-crr'&&e.target.checked){ toast('OfficeKit reopens by itself after a crash'); e.target.closest('label').hidden=true; } });
function okCornerNote(text){ let n=$('#ok-corner'); if(!n){ n=document.createElement('div'); n.id='ok-corner'; n.className='ok-corner'; n.setAttribute('role','alert'); $('#win').appendChild(n); }
  n.innerHTML=`<span>${esc(text)}</span><button class="tbtn" aria-label="Dismiss" data-ok-cx>${ico('x')}</button>`; n.hidden=false; n.querySelector('[data-ok-cx]').onclick=()=>{ n.hidden=true; }; }

/* "Report bug" beside error text on tool pages (not beside input errors in a field). */
new MutationObserver(()=>{ $$('#v-tool [role=alert], #v-tool .amsg.err, #v-tool .pg-msg.err').forEach(x=>{ if(x.closest('.fld')||x.hasAttribute('data-ok-norb')||x.querySelector('.ok-rb')||!x.textContent.trim()) return; x.insertAdjacentHTML('beforeend',' <a class="link red ok-rb" data-ok-bug="error" data-ctx="'+esc(x.textContent.trim().slice(0,300))+'">Report bug</a>'); });
  const t=st.view==='tool'&&st.tool&&st.fromIntake===st.tool.id&&hist.length&&hist[hist.length-1].view==='intake', v=$('#v-tool');
  if(t&&!$('.ok-iback',v)) ($('.tool',v)||v).insertAdjacentHTML('afterbegin','<a class="link ok-iback" data-ok-iback>‹ Back to tool choice <span class="kc">esc</span></a>');
}).observe($('#v-tool'),{childList:true,subtree:true});
document.addEventListener('click',e=>{ if(e.target.closest('[data-ok-iback]')) back(); });

/* ACT is declared in main.js, after this file. */
setTimeout(()=>{
  Object.assign(ACT,{
    update:()=>{ $('#helpmenu').classList.remove('on'); okCheck(); },
    updatedlg:()=>{ if(UPD.state==='idle') UPD.state='available'; updateDialog(); },
    doupdate:()=>{ UPD.state='ready'; updateDialog(); },
    closenotice:()=>{ if(UPD.installed) UPD.installed=null; else UPD.dismissed=OKN; $('#notice').hidden=true; notice(); },
    whatsnew:()=>{ closeQC&&closeQC(); whatsNew(); },
    tour:()=>{ $('#helpmenu').classList.remove('on'); tour(); },
    tournext:()=>{ if(TR.on){ if(TR.i<TOUR.length-1){ TR.i++; tourPaint(); } else tourEnd(); } },
    shortcuts:()=>{ $('#helpmenu').classList.remove('on'); shortcutsDialog(); },
    report:()=>{ $('#helpmenu').classList.remove('on'); reportDialog(); },
    request:()=>{ closePal(); reportDialog({type:'Request a feature'}); },
    psrequest:el=>{ closePal(); reportDialog({type:'Request a feature',title:`Request tool: ${el.dataset.q||''}`.slice(0,160),desc:'What should this tool do?\n\nWhat would you give it (files, text or numbers)?\n\nWhat should come out?\n'}); },
    allsettings:el=>{ st.sset=el&&el.dataset.s||'general'; closeSheet(); navTo('settings'); }
  });
  const n0=notice; notice=function(){ n0(); okHelpDot(); const n=$('#notice'); if(n.hidden) updateBanner(); if(n.hidden) noticeHtml(n,''); };
  okHelpDot();
  const pin=$('#pin'); if(pin) pin.maxLength=256; // today's search box takes up to 256 characters
},0);

/* Calculator Download… opens Export result, as today's saved-result export does. */
document.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('#b-dl'); if(!b||!/Download…/.test(b.textContent)||!st.tool||st.tool.c!=='Calculators'||!canRun(st.tool)) return;
  const spec=st.spec, ts=spec&&tstate(spec), r=ts&&!ts.error&&(ts.result||spec.result); if(!r) return;
  e.preventDefault(); e.stopImmediatePropagation();
  exportDialog({tool:st.tool.id,title:st.tool.n+(r.title?` · ${r.title}`:''),calc:'just now',sum:(r.items||[]).filter(Array.isArray).slice(0,3).map(x=>[x[0],fmtCell(x[1])]),rows:(r.rows||[]).length});
},true);

/* ok-hrec keys: Enter or Space on a saved result opens it */
document.addEventListener('keydown',e=>{ const r=e.target.closest&&e.target.closest('.ok-hrec'); if(!r||e.target!==r||(e.key!=='Enter'&&e.key!==' ')) return; e.preventDefault(); r.click(); });
