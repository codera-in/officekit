/* ── This Mac (Task B3): Start reads the real Mac; fixture mode keeps the prototype's samples ── */
const SINCE=new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hour12:false});
const sinceText=ms=>{ const p=Object.fromEntries(SINCE.formatToParts(new Date(ms)).map(x=>[x.type,x.value])); return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute}`; };
async function quitApp(pid,name){
  try{
    await OfficeKitApi.json('/api/system/processes/terminate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pid,force:false})});
    toast(`${name} quit.`); SYS.procsAt=0; sysSample();
  }catch(e){ toast(e.status===403&&e.message?e.message:`${name} couldn’t be quit.`); }
}
ACT.doquit=el=>{ closeSheet(); const pid=+el.dataset.pid; if(OfficeKitData.source==='real'&&Number.isInteger(pid)&&pid>0) quitApp(pid,el.dataset.app); };
// Old app's cadence (officekit-workspace.js:755): every 2 s while Start is on screen, apps every 5 s, nothing while hidden.
const SYS={raw:null,info:null,procs:null,energy:null,procsAt:0,storage:null,storageAt:0,busy:false};
const sysHist=(arr,v)=>{ if(v==null) return; arr.push(v); if(arr.length>48) arr.shift(); };
async function sysSample(){
  if(SYS.busy||document.visibilityState!=='visible'||st.view!=='start') return;
  SYS.busy=true;
  try{
    const now=Date.now(), get=p=>OfficeKitApi.json(p).catch(()=>null), invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
    const native=cmd=>invoke?Promise.resolve().then(()=>invoke(cmd)).catch(()=>null):null;
    const [metrics,sensors,hardware]=await Promise.all([get('/api/system/metrics'),native('system_sensor_metrics'),native('system_hardware_metrics')]);
    if(metrics) SYS.raw={metrics,sensors,hardware,at:now}; // the menu-bar feed reuses these while Start is open (ui/wire/native.js)
    if(!SYS.info) SYS.info=await get('/api/system/info');
    if(now-SYS.procsAt>=5000){ SYS.procsAt=now; SYS.procs=await get('/api/system/processes?limit=8&sort_by=memory')||SYS.procs;
      if(M.batt!=null||SYS.energy==null) SYS.energy=await get('/api/system/processes?limit=3&sort_by=energy')||SYS.energy; }
    if(now-SYS.storageAt>=60000){ SYS.storageAt=now; SYS.storage=OfficeKitSystem.toStorage(await get('/api/storage-scans/latest')); }
    const r=OfficeKitSystem.toReadings(metrics,SYS.info,SYS.procs,sensors), hw=OfficeKitSystem.toHardware(hardware);
    Object.assign(M,{cpu:r.cpu,cores:r.cores,load:r.load,memUsed:r.memUsed,memTot:r.memTot,app:r.app,wired:r.wired,comp:r.comp,pressure:r.pressure,swap:r.swap,
      down:r.down,up:r.up,batt:r.batt,battMin:r.battMin,battHealth:r.battHealth,cycles:r.cycles,onBattery:r.onBattery,charging:r.charging,battMood:r.battMood,temp:r.temp,gpu:r.gpu,uptime:r.uptime,
      procs:r.procs,model:r.model,chip:r.chip,memGB:r.memGB,os:r.os,volume:r.volume,thermal:hw.thermal,fans:hw.fans,energy:OfficeKitSystem.toEnergy(SYS.energy),since:r.uptime==null?null:sinceText(now-r.uptime*1000)});
    M.disk={...(r.disk||{tot:null,free:null}),...(SYS.storage||{sys:null,apps:null,docs:null,other:null,freeable:null})};
    sysHist(M.cpuH,r.cpu); sysHist(M.downH,r.down); sysHist(M.upH,r.up);
    MB_BT.splice(0,MB_BT.length,...r.bt);
    Object.assign(BATT,r.battDetail,{cycles:r.cycles});
    paintMetrics();
  } finally { SYS.busy=false; }
}
if(OfficeKitData.source==='real'){
  // Nothing from the prototype's sample Mac is shown: every reading starts empty and fills from this Mac.
  Object.assign(M,{cpu:null,cpuH:[],cores:[],load:[],memUsed:null,memTot:null,app:null,wired:null,comp:null,pressure:null,swap:null,
    disk:{tot:null,free:null,sys:null,apps:null,docs:null,other:null,freeable:null},freeable:null,down:null,up:null,downH:[],upH:[],batt:null,battMin:null,
    battHealth:null,cycles:null,onBattery:null,charging:null,battMood:null,temp:{cpu:null,gpu:null,ssd:null,batt:null},gpu:null,uptime:null,procs:[],model:null,chip:null,memGB:null,
    since:null,netLabel:null,volume:null,os:null,thermal:null,fans:null,lastUpdate:null,energy:[]});
  MB_BT.length=0; Object.assign(BATT,{max:null,design:null,cycles:null,temp:null,watts:null,mA:null,volts:null});
  Object.values(BT_DEV).forEach(d=>delete d.parts); // macOS gives one level per device (owner ruling 5)
  if(st.view==='start') render();
  sysSample(); setInterval(sysSample,2000);
  document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible') sysSample(); });
}
