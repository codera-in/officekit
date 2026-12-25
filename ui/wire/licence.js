/* ── the real licence (Task A5, Phase G): the window follows the native state and activates, checks, shows and removes
   the licence through 1.0.190's native commands (legacy/index.html submitLicenseActivation, officekitCheckNow,
   openLicenseDetails, submitLicenseDeactivate), with their messages. The email and key are never kept: both fields
   are cleared on success and whenever their page or sheet closes. Fixture mode keeps the prototype's. ── */
function settleLic(){
  if(st.lic==='checking'||!st.awaitLic) return;
  st.awaitLic=false; const p=st.pending;
  if(unlocked()){ st.pending=null; if(p&&p.then) p.then(); } else activate(p);
}
let licRead=async()=>st.lic;
// The build's release profile (GET /api/release, as 1.0.190 initializeReleaseProfile checked it): 'development',
// 'private-beta', or 'unavailable' when it can't be read. The licence lock and the update checks (help.js) wait for it.
const OfficeKitRelease=OfficeKitData.source==='real'?OfficeKitApi.json('/api/release').then(r=>{
  const ok=r&&['development','private-beta'].includes(r.profile)&&Array.isArray(r.tool_ids)&&(r.profile==='private-beta'?r.tool_ids.length>0:r.tool_ids.length===0);
  return ok?r.profile:'unavailable';
},()=>'unavailable'):Promise.resolve('development');
if(OfficeKitData.source==='real'){
  const T=window.__TAURI__||{}, invoke=T.core&&T.core.invoke, listen=T.event&&T.event.listen, H=OfficeKitHelp;
  const call=(cmd,args)=>Promise.resolve().then(()=>invoke(cmd,args));
  const errText=(e,fallback)=>typeof e==='string'&&e?e:(e&&e.message)||fallback;
  const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const LS={status:null};
  const counts=s=>{ const u=s&&s.device_slots_used, a=s&&s.device_slots_allowed; if(Number.isInteger(u)&&Number.isInteger(a)&&u>=0&&a>0){ LIC.used=u; LIC.allowed=a; } };
  const detailsOpen=()=>!!$('#sheet.on [data-ok-lic]');
  // The licence record while active: the Macs count, the overdue strip and the details (1.0.190 officekitRefreshLicenseStatus).
  async function refresh(){
    if(typeof invoke!=='function'||st.lic!=='active') return;
    let s=null; try{ s=await call('license_status'); }catch(_){ s=null; }
    if(st.lic!=='active') return;
    LS.status=s&&typeof s==='object'?s:null; counts(LS.status); sig(); notice();
  }
  const apply=v=>{
    if(v!=='active') LS.status=null;
    setLic(v,true); settleLic();
    if(v==='active') refresh();
    if(detailsOpen()) licenceDetails(); // details open while the state moves (revoked, removed…) show the new state
  };
  // 1.0.190 started the licence lock only once /api/release answered, and never in a private beta (DOMContentLoaded:
  // `if (!officekitIsPrivateBeta()) officekitInitLicenseLock()`); a private beta keeps no gate ('none'). Until the
  // profile is known the state is 'checking', so nothing paid starts. An unreadable profile still follows the licence.
  if(typeof invoke==='function') apply('checking');
  const following=OfficeKitRelease.then(p=>p==='private-beta'?(apply('none'),{read:async()=>st.lic}):OfficeKitLicence.follow({invoke,listen,stayed:refresh,apply}));
  licRead=()=>following.then(f=>f.read());
  const follower={read:licRead};
  // A paid request the API or the shell refuses for want of a licence: the state is read again at once (1.0.190).
  OfficeKitLicence.watchRefusals(()=>{ licRead().catch(()=>{}); });
  /* A press made while the check runs waits for the answer (activate() in core.js, settleLic above), but not for ever:
     as 1.0.190 did (officekitSettleLicenseState), the state is read again every 250 ms for 5 s, and a check that still
     has not answered ends at the Activate page. That fails closed: nothing paid starts, the state stays 'checking',
     and the user gets an answer and a way to activate. */
  const LIC_WAIT_MS=5000, LIC_RETRY_MS=250;
  let licWaiting=false;
  const activate_wait=activate;
  activate=function(){
    activate_wait.apply(this,arguments);
    if(!st.awaitLic||licWaiting) return;
    licWaiting=true; let left=LIC_WAIT_MS/LIC_RETRY_MS;
    (function again(){ setTimeout(()=>{
      if(st.lic!=='checking'||!st.awaitLic){ licWaiting=false; return; } // the answer came: settleLic carried the press on
      if(--left>0){ licRead().catch(()=>{}); return again(); }
      licWaiting=false; st.awaitLic=false;
      if(st.view!=='activate') nav({view:'activate'}); // never over a form already being filled in
    },LIC_RETRY_MS); })();
  };

  /* The notice: 1.0.190's amber strip in an active licence's last week, from the licence record; else the prototype's. */
  const notice0=notice;
  notice=function(){
    const n=st.lic==='active'&&H.overdueNotice(LS.status), el=$('#notice');
    if(!n){ PG.lic.overdue=false; return notice0(); }
    el.hidden=false; el.className='notice pg-notice warn';
    noticeHtml(el,`${ico('clock')}<span><b>${esc(n.title)}</b> ${esc(n.text)}</span>`);
  };

  /* Activate: the email and key go to license_activate; its error text is shown as the shell words it. */
  const renderActivate0=renderActivate;
  renderActivate=function(){ renderActivate0.apply(this,arguments); $$('#v-activate .fld .help').forEach(x=>x.remove()); };
  doActivate=async function(){
    const ei=$('#a-email'), ki=$('#a-key'), m=$('#amsg'), b=$('#a-go'); if(!b||b.disabled) return;
    const email=ei.value.trim(), key=ki.value.trim();
    m.className='amsg'; m.textContent=''; ei.removeAttribute('aria-invalid');
    if(!EMAIL.test(email)||email.length>254){ m.className='amsg err'; m.textContent='Enter the email you purchased with to continue.'; ei.setAttribute('aria-invalid','true'); ei.focus(); return; }
    if(!key){ m.className='amsg err'; m.textContent='Enter your license key to continue.'; ki.focus(); return; }
    if(typeof invoke!=='function'){ m.textContent='License activation is available in the OfficeKit desktop app.'; return; }
    b.disabled=true; b.innerHTML='<span class="spin"></span>Activating…';
    m.className='amsg pg-work'; m.textContent='Verifying your email and key, and binding this device securely…';
    let data;
    try{ data=await call('license_activate',{email,licenseKey:key}); }
    catch(e){ b.disabled=false; b.textContent='Activate license'; m.className='amsg err'; m.textContent=errText(e,'Activation could not be completed. Try again.'); return; }
    ei.value=''; ki.value='';
    counts(data);
    await follower.read();
    if(b.isConnected&&st.view==='activate') activated();
  };
  // Typing in the purchase email clears its invalid mark, so the field is not announced as invalid while it is being
  // corrected (1.0.190 clearLicenseEmailInvalid). The message stays until the next submit.
  document.addEventListener('input',e=>{ const t=e.target; if(t&&t.id==='a-email') t.removeAttribute('aria-invalid'); });
  // Leaving the Activate page drops what was typed there ("Neither is saved").
  const show0=show;
  show=function(view){ if(view!=='activate') ['#a-email','#a-key'].forEach(s=>{ const i=$(s); if(i) i.value=''; }); return show0.apply(this,arguments); };
  const closeSheet0=closeSheet;
  closeSheet=function(){ ['#d-email','#d-key'].forEach(s=>{ const i=$(s); if(i) i.value=''; }); return closeSheet0.apply(this,arguments); };

  /* License details: license_status's record, counts only (the service gives no Mac names). */
  const details0=licenceDetails;
  licenceDetails=async function(){
    if(!unlocked()){ details0(); const d=$('#sheet .dl'); if(d) d.setAttribute('data-ok-lic',''); return; }
    winAway(false);
    let s=null; if(typeof invoke==='function'){ try{ s=await call('license_status'); }catch(_){ s=null; } }
    if(!unlocked()) return licenceDetails();
    const r=s&&typeof s==='object'?H.licenceRows(s):null; LS.copy=r?r.copy:'';
    if(r) counts(s);
    const rows=r?[['Status','<span class="chip-ok">Activated</span>'],['Edition',r.edition],['Macs',esc(s.device_slots_allowed>1?`${s.device_slots_used} of ${s.device_slots_allowed} in use`:'This Mac')],['Last checked',esc(r.checked)],...(r.overdue?[['Works offline',esc(r.offline)]]:[]),['Activation ID',`<span class="mono">${esc(r.activation)}</span>`]]
      :[['Status','Activated'],['Edition','Paid'],['Devices','—'],['Last checked','—'],['Activation ID','—']];
    const free=r?Math.max(0,s.device_slots_allowed-s.device_slots_used):0;
    sheet(`<h2>OfficeKit is activated</h2><p class="sub">This Mac is licensed. OfficeKit checks your license once a week when you’re online, and keeps working offline for up to 60 days between checks.</p>
    <dl class="dl" data-ok-lic>${rows.map(x=>`<dt>${x[0]}</dt><dd>${x[1]}</dd>`).join('')}</dl>
    ${r?`<div class="licmacs">${s.device_slots_allowed>1?`<h3>Macs on this license</h3><p class="faint">${free} of ${esc(String(s.device_slots_allowed))} free. To free one, open OfficeKit on that Mac and choose Deactivate.</p>`:'<h3>Moving to another Mac?</h3><p class="faint">A license works on one Mac at a time. Deactivate this one first, then activate the other with the same key.</p>'}</div>`:''}
    <p class="amsg" id="ok-ldmsg" role="status" aria-live="polite">${r?'':'License details are unavailable right now.'}</p>
    <div class="acts"><a class="link red pg-left" data-act="deactivate">Deactivate this Mac…</a>${r?'<button class="btn" data-act="copydetails">Copy details</button>':''}<button class="btn primary" data-act="close">Close</button></div>`);
    setScene('licence');
  };
  async function copyDetails(){
    const m=$('#ok-ldmsg');
    try{ if(!LS.copy||!navigator.clipboard||typeof navigator.clipboard.writeText!=='function') throw new Error('no copy'); await navigator.clipboard.writeText(LS.copy); if(m) m.textContent='License details copied.'; }
    catch(_){ if(m) m.textContent='Could not copy the license details.'; }
  }

  /* Remove this Mac: the email and key are typed again; the server is told first, so a failure changes nothing. */
  const deactivate0=deactivate;
  deactivate=function(){ deactivate0.apply(this,arguments); $$('#sheet .fld .help').forEach(x=>x.remove()); };
  async function doDeactivate(){
    const ei=$('#d-email'), ki=$('#d-key'), m=$('#dmsg'), b=$('#d-go'); if(!b||b.disabled) return;
    const email=ei.value.trim(), key=ki.value.trim(); m.className='amsg';
    if(!EMAIL.test(email)||email.length>254){ m.className='amsg err'; m.textContent='Enter the email you purchased with to continue.'; ei.focus(); return; }
    if(!key){ m.className='amsg err'; m.textContent='Enter your license key to continue.'; ki.focus(); return; }
    if(typeof invoke!=='function'){ m.textContent='Deactivation is available in the OfficeKit desktop app.'; return; }
    b.disabled=true; m.className='amsg pg-work'; m.textContent='Freeing this Mac’s seat…';
    try{
      await call('license_deactivate',{email,licenseKey:key});
      ei.value=''; ki.value=''; closeSheet(); await follower.read();
      toast('This Mac was deactivated. The free tools keep working.');
    }catch(e){
      const text=errText(e,'Deactivation could not be completed.'), offline=/unavailable|online/i.test(text);
      m.className='amsg err'; m.textContent=offline?'Could not reach the licensing service. Nothing was changed and this Mac is still activated. Try again when you are online.':text;
      b.textContent=offline?'Try again':'Deactivate';
    }finally{ b.disabled=false; }
  }

  /* Check now (expired): one check at once; its answer is applied natively and read back here. */
  async function checkNow(){
    if(PG.lic.busy||typeof invoke!=='function') return;
    PG.lic.busy=true; pgPill();
    try{ await call('license_check_now'); await follower.read(); }
    catch(e){ toast(errText(e,'The license check could not be completed.')); }
    finally{ PG.lic.busy=false; pgPill(); }
  }
  // Buy and the reset page open fixed URLs from the shell (both licence-exempt).
  const openPage=(cmd,url,where)=>{ if(typeof invoke!=='function'){ window.open(url,'_blank','noopener'); return; } call(cmd).catch(()=>window.OfficeKitToastError(`Couldn’t open your browser. Go to ${where}.`)); };
  // After the prototype's own handlers are installed (main.js, parity-pages.js), these replace them.
  setTimeout(()=>Object.assign(ACT,{
    buy:()=>openPage('open_checkout_page','https://officekit.app/buy','officekit.app/buy'),
    pgreset:()=>openPage('open_license_reset_page','https://officekit.app/reset','officekit.app/reset'),
    checknow:checkNow, dodeactivate:doDeactivate, copydetails:copyDetails,
  }),0);
}
