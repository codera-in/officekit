/* ── the real licence (Task A5): the window follows the native state; fixture mode keeps the prototype's ── */
function settleLic(){
  if(st.lic==='checking'||!st.awaitLic) return;
  st.awaitLic=false; const p=st.pending;
  if(unlocked()){ st.pending=null; if(p&&p.then) p.then(); } else activate(p);
}
if(OfficeKitData.source==='real'){
  const T=window.__TAURI__||{}, invoke=T.core&&T.core.invoke, listen=T.event&&T.event.listen;
  OfficeKitLicence.follow({invoke,listen,apply:v=>{
    setLic(v,true); settleLic();
    if(v==='active') Promise.resolve(invoke('license_status')).then(s=>{
      const u=s&&s.device_slots_used, a=s&&s.device_slots_allowed;
      if(st.lic==='active'&&Number.isInteger(u)&&Number.isInteger(a)&&u>=0&&a>0){ LIC.used=u; LIC.allowed=a; setLic('active',true); }
    }).catch(()=>{ /* the details stay as last known */ });
  }});
}
