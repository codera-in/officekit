/* ── The ? menu, updates, Help & feedback, the crash notice and the communications notice (Phase G), on 1.0.190's
   commands and routes (legacy/index.html checkAppUpdates and the update dialog, submitSupportTicket, loadSupportReports,
   checkSupportTicketUpdates, checkCrashNotice, officekitShowInstallOutcome). The prototype's sheets and notice slot
   draw them; fixture mode keeps the prototype's sample states. ── */
if(OfficeKitData.source==='real'){
  const T=window.__TAURI__||{}, invoke=T.core&&T.core.invoke, H=OfficeKitHelp, RF=OfficeKitReleaseFeed;
  const call=(cmd,args)=>typeof invoke==='function'?Promise.resolve().then(()=>invoke(cmd,args)):Promise.reject(new Error('Downloads work in the desktop app.'));
  const errText=(e,fallback)=>typeof e==='string'&&e?e:fallback;
  const store={get:k=>{ try{ return localStorage.getItem(k); }catch(_){ return null; } },set:(k,v)=>{ try{ localStorage.setItem(k,v); }catch(_){ /* not kept */ } }};
  const DISMISSED='officekit.update-banner-dismissed', COMMS_DISMISSED='officekit.comms-notice-dismissed';
  const NOT_WRITABLE='OfficeKit cannot replace itself here.';
  const SHOWN_AS_IS=['downloading','ready','installing','install_failed'], RUNNING=['downloading','installing'];
  // profile: 'loading' until /api/release answers; updates are offered only in the development profile (never in
  // private beta, never while unknown). pending: the launch check waits for an unlocked licence.
  const U={info:null,profile:'loading',last:0,poll:null,feed:null,outcome:null,pending:true,comms:null};
  const allowsUpdates=()=>U.profile==='development';
  const ready=()=>!!(U.info&&U.info.update_available&&U.info.latest_version)&&unlocked();

  /* ── the update dialog: one sheet, redrawn from what update_download_status says ── */
  const dlgOpen=()=>!!$('#sheet.on [data-ok-updt]');
  const progress=(received,total,label)=>{ const t=Math.max(1,Number(total)||1), pct=Math.min(100,Math.floor(Number(received)/t*100));
    return `<div class="prog" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div><p class="faint">${H.megabytes(received)} of ${H.megabytes(total)} · ${pct}%</p>`; };
  const stepsHTML=(steps,prog)=>`<ol class="ok-steps">${steps.map(s=>`<li class="${s.state==='done'?'done':s.state==='now'?'run':s.state==='failed'?'bad':''}"${s.state==='now'?' aria-current="step"':''}>${s.state==='done'?ico('check'):s.state==='failed'?ico('x'):'<span class="ok-sd"></span>'}${esc(s.label)}${s.state==='now'&&prog?prog:''}${s.note?`<small>${esc(s.note)}</small>`:''}</li>`).join('')}</ol>`;
  const GROUPS=[['new','New'],['improved','Improved'],['fixed','Fixed']];
  const notesHTML=entries=>`<div class="ok-relbox" tabindex="0" aria-label="Release notes">${entries.map(e=>`<div class="ok-rel"><b>${esc(e.version)}</b>${e.date?`<span class="faint"> · ${esc(RF.formatDate(e.date))}</span>`:''}${GROUPS.filter(([k])=>e[k]&&e[k].length).map(([k,l])=>`<div class="ok-relg">${l}</div><ul>${e[k].map(x=>`<li>${esc(RF.displayLine(x))}</li>`).join('')}</ul>`).join('')}</div>`).join('')}</div>`;
  function draw({title,sub,body='',acts=''}){
    sheet(`<h2 data-ok-updt>${esc(title)}</h2>${sub?`<p class="sub">${esc(sub)}</p>`:''}${body}${acts?`<div class="acts">${acts}</div>`:''}`);
  }
  const CLOSE='<button class="btn primary" data-act="close">Close</button>', CLOSE2='<button class="btn" data-act="close">Close</button>';
  const showChecking=()=>draw({title:'Checking for updates…',body:'<p class="faint"><span class="spin ok-spin"></span> Checking…</p>',acts:CLOSE});
  const showUnavailable=()=>draw({title:'Couldn’t check for updates',sub:'OfficeKit couldn’t reach the update server. Everything else keeps working offline. Try again later.',acts:CLOSE});
  const showCurrent=v=>draw({title:'You’re up to date',sub:`OfficeKit ${v} is the latest release.`,acts:CLOSE});
  // The release notes: the feed's versions since this one when loaded, else the manifest's notes (as groups, or as text).
  function notesFor(info){
    const fromFeed=U.feed&&U.feed.latest===info.latest_version?U.feed.entries:[];
    const head=n=>`<p class="ok-relh">What’s new since ${esc(info.current_version)}${n>1?` · ${n} releases`:''}</p>`;
    if(fromFeed.length) return head(fromFeed.length)+notesHTML(fromFeed);
    const parsed=RF.parseReleaseBody(info.release_notes);
    if(parsed) return head(1)+notesHTML([{version:info.latest_version,date:'',...parsed}]);
    return typeof info.release_notes==='string'&&info.release_notes.trim()?`<div class="ok-relbox" tabindex="0" aria-label="Release notes"><p>${esc(info.release_notes.trim().slice(0,4000))}</p></div>`:'';
  }
  async function loadFeed(info){
    if(U.feed&&U.feed.latest===info.latest_version) return;
    let entries;
    try{ const feed=RF.parseFeed(await call('release_feed_fetch')); if(!feed) return; entries=RF.between(feed,info.current_version,info.latest_version); }catch(_){ return; }
    U.feed={latest:info.latest_version,entries};
    if(entries.length&&dlgOpen()&&$('#sheet [data-ok-updt]').textContent===`OfficeKit ${info.latest_version} is available`) showAvailable(info);
  }
  function showAvailable(info){
    loadFeed(info);
    const can=!!(info.download_sha256&&info.download_size);
    draw({title:`OfficeKit ${info.latest_version} is available`,sub:`You have ${info.current_version}.${can?` Download size: ${H.megabytes(info.download_size)}.`:''}`,
      body:`${notesFor(info)}<p class="faint ok-hint2">${can?'The download happens here and is checked before you install it. Your data and settings stay.':'This release is not set up for in-app download yet. Get it from officekit.app.'}</p>`,
      acts:can?'<button class="btn" data-act="close">Not now</button><button class="btn primary" data-ok-upd="dl">Download update</button>':CLOSE});
  }
  function showStatus(s){
    if(s.state==='installing'){
      const reopening=s.step==='reopening';
      draw({title:reopening?'Reopening OfficeKit…':s.version?`Installing OfficeKit ${s.version}`:'Installing the update',
        body:stepsHTML(H.installSteps(s.step,reopening?'a few seconds':'',false),s.step==='copying'&&s.total>0?progress(s.copied,s.total,'Copy progress'):'')
          +`<p class="faint ok-hint2">${esc(reopening?`OfficeKit closes now and opens again${s.version?` on ${s.version}`:''}.`:'Keep working; nothing you have open changes until OfficeKit closes. It reopens by itself.')}</p>`});
    } else if(s.state==='install_failed'){
      draw({title:'The update didn’t install',sub:s.message||'Nothing was installed.',body:stepsHTML(H.installSteps(s.step,s.note,true),''),acts:`${CLOSE2}<button class="btn primary" data-ok-upd="install">Try again</button>`});
    } else if(s.state==='downloading'){
      draw({title:`Downloading OfficeKit ${s.version}`,body:progress(s.received,s.total,'Download progress')+'<p class="faint ok-hint2">You can keep working. Close this and the download continues; choose Check for updates… in the Help menu to see it again.</p>',acts:'<button class="btn" data-ok-upd="cancel">Cancel download</button>'});
    } else if(s.state==='ready'){
      draw({title:`OfficeKit ${s.version} is ready to install`,sub:'Downloaded to your Downloads folder and checked against the published checksum.',
        body:'<p class="faint ok-hint2">OfficeKit will close, replace itself in Applications and open again. It takes a few seconds.</p><p><a class="link" data-ok-upd="finder">Show in Finder</a></p>',
        acts:'<button class="btn" data-act="close">Later</button><button class="btn primary" data-ok-upd="install">Install and restart</button>'});
    } else if(s.state==='failed'){
      draw({title:'The download didn’t finish',sub:`${s.message||'The download failed.'} Nothing was installed.`,acts:`${CLOSE2}<button class="btn primary" data-ok-upd="dl">Try again</button>`});
    }
  }
  const stopPoll=()=>{ clearInterval(U.poll); U.poll=null; };
  async function refreshDlg(){
    if(!dlgOpen()){ stopPoll(); return; }
    let s; try{ s=await call('update_download_status'); }catch(_){ stopPoll(); return; }
    if(!dlgOpen()){ stopPoll(); return; }
    if(RUNNING.includes(s.state)){ showStatus(s); return; }
    stopPoll();
    if(s.state==='idle'){ if(U.info) showAvailable(U.info); else closeSheet(); return; }
    showStatus(s);
  }
  const startPoll=()=>{ stopPoll(); U.poll=setInterval(refreshDlg,500); refreshDlg(); };

  // checkAppUpdates: at launch and on a timer it only lights the dot and the banner; from the menu it opens the dialog.
  async function check(manual){
    if(!unlocked()) return;
    if(manual){
      showChecking();
      try{ const s=await call('update_download_status'); if(SHOWN_AS_IS.includes(s.state)){ showStatus(s); if(RUNNING.includes(s.state)) startPoll(); return; } }catch(_){ /* not in the shell: just check */ }
    }
    U.last=Date.now();
    try{
      const data=await OfficeKitApi.json('/api/system/check-update');
      if(data.status==='unavailable'){ if(manual) showUnavailable(); return; }
      U.info=data.update_available?data:null; UPD.avail=ready();
      if(manual) data.update_available?showAvailable(data):showCurrent(data.current_version);
      notice();
    }catch(_){ if(manual) showUnavailable(); }
  }
  async function openFromBanner(){
    if(!U.info) return;
    try{ const s=await call('update_download_status'); if(SHOWN_AS_IS.includes(s.state)){ showStatus(s); if(RUNNING.includes(s.state)) startPoll(); return; } }catch(_){ /* show the release on offer */ }
    showAvailable(U.info);
  }
  async function download(){
    const i=U.info; if(!i||!i.download_sha256||!i.download_size) return;
    try{ await call('update_download_start',{version:i.latest_version,url:i.download_url,sha256:i.download_sha256,size:i.download_size}); }
    catch(e){ showStatus({state:'failed',message:errText(e,'The download could not start.')}); return; }
    showStatus({state:'downloading',version:i.latest_version,received:0,total:i.download_size}); startPoll();
  }
  async function install(fallback){
    if(!fallback){
      let recording=!!(PG.rec);
      try{ const h=await call('dictation_hotkey_status'); recording=recording||(h&&h.state==='recording'); }catch(_){ /* nothing is recording here */ }
      if(recording){ draw({title:'Finish what is running first',sub:'Dictation is recording. Stop it, then install.',acts:CLOSE2}); return; }
    }
    try{
      await call('update_install_and_restart',{fallback:fallback===true});
      if(!fallback){ showStatus({state:'installing',version:U.info?U.info.latest_version:'',step:'opening',copied:0,total:0}); startPoll(); }
    }catch(e){
      const message=errText(e,'The update could not be installed. Nothing was changed.');
      if(message.startsWith(NOT_WRITABLE)){ draw({title:'OfficeKit can’t replace itself here',sub:message,acts:`${CLOSE2}<button class="btn primary" data-ok-upd="openinst">Open installer and quit</button>`}); return; }
      showStatus({state:'failed',message});
    }
  }
  async function openInstaller(reveal){
    try{ await call('update_installer_open',{reveal:reveal===true}); }catch(e){ showStatus({state:'failed',message:errText(e,'OfficeKit could not open the installer.')}); }
  }

  /* ── the ? menu and the notice slot ── */
  const helpMenu0=helpMenu;
  helpMenu=function(){
    UPD.avail=ready(); helpMenu0.apply(this,arguments);
    // A private beta has no licence badge (1.0.190 hid openLicenseBadge): the version row says so and opens nothing.
    const ver=$('#helpmenu.on .ok-ver'); if(ver&&U.profile==='private-beta'){ ver.textContent=`Version ${OKV} · Private beta`; ver.removeAttribute('data-act'); ver.disabled=true; }
    const r=$('#helpmenu.on [data-act="update"]'); if(!r) return;
    if(ready()) r.innerHTML=`<span class="ok-mdot" aria-hidden="true"></span>Update to ${esc(U.info.latest_version)}`;
    else if(st.lic==='active'&&allowsUpdates()) r.textContent='Check for updates…';
    else r.remove();
  };
  // After the licence notice: the install outcome, then an update on offer, then the communications notice.
  const xBtn=label=>`<button class="tbtn ok-nx" data-act="closenotice" aria-label="${label}">${ico('x')}</button>`;
  updateBanner=function(){
    const n=$('#notice'); UPD.avail=ready();
    if(U.outcome){ const ok=U.outcome.installed===true; n.hidden=false; n.className='notice'+(ok?'':' warn'); n.dataset.okKind='outcome';
      noticeHtml(n,`${ico(ok?'check':'info')}<span>${ok?`<b>Updated to OfficeKit ${esc(U.outcome.to)}.</b> Your data and settings stayed. <a class="link acc" data-act="whatsinstalled">What’s new</a>`:`<b>The update didn’t install.</b> Nothing was changed. OfficeKit ${esc(U.outcome.from||OKV)} is still installed.`}</span>${xBtn('Hide')}`); return; }
    const i=U.info;
    if(ready()&&store.get(DISMISSED)!==i.latest_version){ n.hidden=false; n.className='notice'; n.dataset.okKind='update';
      noticeHtml(n,`${ico('download')}<span><b>OfficeKit ${esc(i.latest_version)} is available.</b> You have ${esc(i.current_version)}. Your data and settings stay. <a class="link acc" data-act="whatsnew">What’s new</a></span><span class="ok-nacts"><a class="link acc" data-act="updatedlg">Update…</a>${xBtn('Hide until the next version')}</span>`); return; }
    const c=U.comms;
    if(c&&store.get(COMMS_DISMISSED)!==c.message){ n.hidden=false; n.className='notice'+(c.tone?' '+c.tone:''); n.dataset.okKind='comms';
      noticeHtml(n,`${ico('info')}<span>${esc(c.message)}</span>${xBtn('Hide')}`); return; }
    delete n.dataset.okKind;
  };
  function closeNotice(){
    const n=$('#notice'), k=n.dataset.okKind;
    if(k==='outcome') U.outcome=null;
    else if(k==='update'&&U.info) store.set(DISMISSED,U.info.latest_version);
    else if(k==='comms'&&U.comms) store.set(COMMS_DISMISSED,U.comms.message);
    n.hidden=true; notice();
  }

  /* ── Help & feedback: My reports from the shell, and Send through support_ticket_submit ── */
  FB.reports=[]; FB.empty=true;
  const FBR={list:null,msg:'',req:0};
  const fbOpen=()=>!!$('#sheet.on .ttabs [data-ok-fbtab]');
  function paintMine(){
    if(!fbOpen()) return;
    const tab=$('#sheet .ttabs [data-ok-fbtab="mine"]'), n=FBR.list?FBR.list.length:0;
    if(tab) tab.innerHTML=`My reports${n?` <span class="badge ok-fbn">${n}</span>`:''}`;
    if(FB.tab!=='mine') return;
    const slot=$('#sheet .ok-none, #sheet .rlist, #sheet [data-ok-fbmine]'); if(!slot) return;
    const rows=(FBR.list||[]).map(H.reportRow);
    slot.outerHTML=rows.length?`<div class="rlist" data-ok-fbmine>${rows.map(r=>`<div class="li"><b>${esc(r.title)}<span class="faint ok-fbm">${esc(r.meta)}</span></b><span class="${r.fixed?'chip-ok':'chip-n'}">${esc(r.pill)}</span></div>`).join('')}</div>`
      :FBR.msg?`<p class="faint" role="status" data-ok-fbmine>${esc(FBR.msg)}</p>`
      :`<div class="ok-none" data-ok-fbmine><b>No reports yet</b><p class="muted">Reports you send from this Mac appear here with their status. <a class="link acc" data-ok-fbtab="new">Write a report</a></p></div>`;
  }
  async function loadReports(){
    if(typeof invoke!=='function'){ FBR.list=[]; FBR.msg='Your reports are listed in the OfficeKit desktop app.'; paintMine(); return; }
    const req=++FBR.req; FBR.msg=FBR.list?'':'Checking the status of your reports…'; paintMine();
    try{ const r=await call('support_ticket_list'); if(req!==FBR.req) return; FBR.list=Array.isArray(r)?r.filter(x=>x&&typeof x==='object'):[]; FBR.msg=''; }
    catch(e){ if(req!==FBR.req) return; FBR.msg=String(e||'')||'Your reports could not be read. Try again later.'; }
    paintMine();
  }
  const reportDialog0=reportDialog, fbPaint0=fbPaint;
  reportDialog=function(){ FB.retry=false; reportDialog0.apply(this,arguments); loadReports(); };
  fbPaint=function(){ fbPaint0.apply(this,arguments); paintMine(); };
  async function send(){
    const m=$('#fb-msg'), b=$('#fb-send'); if(!m||!b||b.disabled) return;
    const type=$('#fb-type').value, title=$('#fb-title').value.trim(), description=$('#fb-desc').value.trim(), email=$('#fb-email').value.trim();
    const testimonial=type==='Leave a testimonial', displayName=testimonial?$('#fb-name').value.trim():'', consent=testimonial&&$('#fb-ok').checked;
    const err=H.ticketError({title,description,testimonial,consent,displayName});
    if(err){ m.className='amsg err'; m.textContent=err; (!title?$('#fb-title'):!description?$('#fb-desc'):$('#fb-name')).focus(); return; }
    if(typeof invoke!=='function'){ m.className='amsg err'; m.textContent='Sending reports is available in the OfficeKit desktop app.'; return; }
    b.disabled=true; m.className='amsg pg-work'; m.textContent='Sending your report…';
    try{
      const ref=await call('support_ticket_submit',{draft:H.ticketDraft({type,title,description,email,displayName,consent})});
      ['#fb-title','#fb-desc','#fb-email','#fb-name'].forEach(s=>{ const i=$(s); if(i) i.value=''; }); const ok=$('#fb-ok'); if(ok) ok.checked=false;
      FB.retry=false; b.textContent='Send report'; m.className='amsg ok';
      m.textContent=`Sent. Your reference is ${ref}. We will tell you in the app when a fix ships${email?' and email you':''}.`;
      loadReports();
    }catch(e){
      m.className='amsg err'; m.textContent=String(e||'')||'The report could not be sent. Nothing was sent and your text is still here.';
      FB.retry=true; b.textContent='Try again';
    }finally{ b.disabled=false; }
  }

  /* ── OfficeKit closed unexpectedly: offered once after a run that did not quit normally ── */
  const CR={notice:null,view:null,sending:false,msg:'',err:false,sent:false,ref:''};
  function crashSheet(){
    if(CR.sent){ sheet(`<h2 data-ok-crash>Thank you. Report sent</h2><p class="sub">Your reference is ${esc(CR.ref)}. We tell you here when a fix ships.</p><div class="acts"><button class="btn primary" data-act="close">Done</button></div>`); return; }
    const v=CR.view;
    sheet(`<h2 data-ok-crash>OfficeKit closed unexpectedly</h2><p class="sub">${esc(v.lead)}</p>${v.facts.length?`<dl class="dl">${v.facts.map(([k,x])=>`<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join('')}</dl>`:''}
      <details class="ok-what"><summary>See exactly what is sent</summary><p>Only the lines above and the title “OfficeKit closed unexpectedly”. Never your files, file names or text. It goes through Help &amp; feedback and you get an OK- reference.</p></details>
      ${CR.notice.restartEnabled?'':'<label class="ok-chk"><input type="checkbox" id="ok-crrestart"> Reopen OfficeKit automatically after a crash</label>'}
      ${CR.sending?'<div class="prog"><i class="ok-ind"></i></div>':''}<p class="amsg${CR.err?' err':''}" id="ok-crmsg" role="status">${esc(CR.msg)}</p>
      <div class="acts"><button class="btn" data-ok-crlater>Not now</button><button class="btn primary" data-ok-crsend ${CR.sending?'disabled':''}>${CR.sending?'Sending…':CR.err?'Try again':'Send report'}</button></div>`);
  }
  async function crashSend(){
    if(CR.sending||!CR.notice) return;
    CR.sending=true; CR.err=false; CR.msg='Sending your report…'; crashSheet();
    const draft=CR.view.draft;
    try{
      let ref;
      try{ ref=await call('support_ticket_submit',{draft}); }
      catch(first){ if(!String(first||'').includes('Could not reach')) throw first; await new Promise(r=>setTimeout(r,3000)); ref=await call('support_ticket_submit',{draft}); }
      await call('crash_notice_dismiss').catch(()=>{});
      Object.assign(CR,{sent:true,ref:String(ref),msg:''});
    }catch(e){ CR.err=true; CR.msg=String(e||'')||'The report could not be sent. Nothing was sent.'; }
    finally{ CR.sending=false; if($('#sheet.on [data-ok-crash]')) crashSheet(); }
  }
  async function crashLater(){ closeSheet(); CR.notice=null; await call('crash_notice_dismiss').catch(()=>{}); }
  async function crashRestart(box){
    try{ await call('crash_restart_set',{enabled:!!box.checked}); CR.err=false; CR.msg=''; }
    catch(e){ box.checked=!box.checked; CR.err=true; CR.msg=String(e||'')||'Could not change that setting.'; }
    const m=$('#ok-crmsg'); if(m){ m.className='amsg'+(CR.err?' err':''); m.textContent=CR.msg; }
  }

  /* ── "This operation didn't finish" (1.0.190 showAppleCrashReport): the tools whose failures opened it there call
     OfficeKitOpError (the Bank Statement Extractor's extraction and export, Meeting Notes' notes). Copy diagnostic
     details copies 1.0.190's report text; Report bug opens Help & feedback with it. Nothing is sent by itself. ── */
  const OE={summary:'',trace:''};
  window.OfficeKitOpError=function(summary,details){
    OE.summary=String(summary||'An unexpected internal error occurred.').slice(0,500);
    OE.trace=String(details||'No raw stack trace captured.').slice(0,8000);
    sheet(`<h2 data-ok-operr>This operation didn’t finish</h2><p class="sub">Review the error details and choose whether to copy them.</p>
      <div class="ok-errsum"><b>Error summary</b><p>${esc(OE.summary)}</p></div>
      <details class="ok-what"><summary>Technical details</summary><pre class="mono ok-pre">${esc(OE.trace)}</pre></details>
      <p class="faint ok-hint2" id="ok-cmsg" role="status">Your diagnostic details stay on this Mac unless you choose to copy them into a report.</p>
      <div class="acts"><button class="btn" data-act="close">Close</button><button class="btn" data-ok-copydiag>Copy diagnostic details</button><button class="btn primary" data-ok-bug="crash_modal" data-ctx="${esc(`${OE.summary}\n\nTechnical details:\n${OE.trace}`.slice(0,2000))}">Report bug</button></div>`);
    growFrom($('#sheet'));
  };
  async function copyDiagnostic(){
    const m=$('#ok-cmsg');
    try{ await resultCopy(`OfficeKit diagnostic report\nError: ${OE.summary}\nTechnical details:\n${OE.trace}`); if(m){ m.className='faint ok-hint2'; m.textContent='Copied to clipboard. No report was sent.'; } }
    catch(_){ if(m){ m.className='amsg err'; m.textContent='Clipboard unavailable. Select the technical details above and copy them manually.'; } }
  }

  /* ── the feedback toast's Report bug (1.0.190 showAppFeedbackToast 'error' and reportToastBug): an error toast stays
     9 s and carries Report bug, which opens Help & feedback with the message. A licence refusal is a state, never a
     toast. The link takes clicks though the toast does not, and goes when the toast does. ── */
  window.OfficeKitToastError=function(msg){
    const text=String(msg||'').trim(); if(!text||/license_required/i.test(text)) return;
    toast(text);
    const t=$('#toast'), tt=$('#toastt'); if(!t||!tt) return;
    tt.insertAdjacentHTML('beforeend',` <a class="link ok-rb" style="pointer-events:auto;color:inherit;text-decoration:underline" data-ok-bug="toast" data-ctx="${esc(text.slice(0,300))}">Report bug</a>`);
    clearTimeout(toastT); toastT=setTimeout(()=>{ t.classList.remove('on'); const a=tt.querySelector('[data-ok-bug]'); if(a) a.remove(); },9000);
  };
  document.addEventListener('click',e=>{ const a=e.target.closest&&e.target.closest('#toast [data-ok-bug]'); if(!a) return; $('#toast').classList.remove('on'); setTimeout(()=>a.remove(),0); });

  /* ── clicks on these sheets come here first (capture), so the prototype's sample handlers never run ── */
  document.addEventListener('click',e=>{
    const q=s=>e.target.closest&&e.target.closest(s); let el;
    const stop=()=>{ e.preventDefault(); e.stopPropagation(); };
    if((el=q('#sheet [data-ok-upd]'))){ stop(); const k=el.dataset.okUpd;
      if(k==='dl') download(); else if(k==='cancel'){ call('update_download_cancel').catch(()=>{}).then(startPoll); }
      else if(k==='install') install(false); else if(k==='openinst') install(true); else if(k==='finder') openInstaller(true); return; }
    if((el=q('#sheet [data-ok-fbsend]'))){ stop(); send(); return; }
    if((el=q('#sheet [data-ok-crsend]'))){ stop(); if(CR.sent) closeSheet(); else crashSend(); return; }
    if((el=q('#sheet [data-ok-crlater]'))){ stop(); crashLater(); return; }
    if((el=q('#sheet [data-ok-copydiag]'))&&$('#sheet [data-ok-operr]')){ stop(); copyDiagnostic(); }
  },true);
  document.addEventListener('change',e=>{ if(e.target.id==='ok-crrestart') crashRestart(e.target); });

  setTimeout(()=>Object.assign(ACT,{
    update:()=>{ $('#helpmenu').classList.remove('on'); if(ready()) openFromBanner(); else check(true); },
    updatedlg:()=>openFromBanner(),
    closenotice:closeNotice,
  }),0);

  /* ── at launch (1.0.190's order): fixed reports, the crash notice, the release profile, the install outcome,
     then the update check once the licence is unlocked, every 6 hours, and on return after an hour ── */
  function launchCheck(){ if(U.pending&&U.profile!=='loading'&&unlocked()){ U.pending=false; if(allowsUpdates()) check(false); } }
  const setLic_h=setLic;
  setLic=function(){ const r=setLic_h.apply(this,arguments); launchCheck(); return r; };
  call('support_ticket_updates').then(f=>{ const t=H.fixedToast(f); if(t) toast(t); }).catch(()=>{ /* offline: next launch */ });
  // The crash notice waits for the first-open intro to hand over (Phase J), then shows over Home.
  window.OfficeKitCrashCheck=call('crash_notice_pending').then(async n=>{
    if(!n||typeof n!=='object') return false;
    await OfficeKitIntroDone;
    Object.assign(CR,{notice:n,view:H.crashView(n)}); crashSheet(); return true;
  }).catch(()=>false);
  OfficeKitRelease.then(p=>{
    U.profile=p;
    // A private beta sells nothing: the Buy links go (1.0.190 officekitPurchasesReleaseHidden).
    if(U.profile==='private-beta'){ PG.lic.noBuy=true; notice(); }
  }).finally(()=>{
    launchCheck();
    if(allowsUpdates()) call('update_install_outcome').then(o=>{ if(o&&typeof o.to==='string'&&o.to){ U.outcome=o; notice(); } }).catch(()=>{});
  });
  setInterval(()=>{ if(allowsUpdates()) check(false); },6*60*60*1000);
  window.addEventListener('focus',()=>{ if(allowsUpdates()&&Date.now()-U.last>60*60*1000) check(false); });
  OfficeKitApi.json('/api/communications/banner').then(d=>{ U.comms=H.commsNotice(d); if(U.comms) notice(); }).catch(()=>{ /* nothing to say */ });
}
