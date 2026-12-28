/* ── Parity: menu bar and Mac-wide panels ──
   Quick controls, the menu-bar stats and their drawers (all 8 kinds), Desktops, the launcher,
   clipboard history and snippets, matched to today's app (quick-controls.html, officekit-workspace.js,
   macos-drawers*.swift, macos-desktops.swift, global_clipboard.rs, macos-global*.swift). */

const MB={
  /* Show in the menu bar: CPU and RAM on, the rest off, as today's defaults. */
  on:{cpu:true,ram:true,gpu:false,sensors:false,ssd:false,net:false,battery:false,bluetooth:false},
  qs:{stt:true,coach:false,listen:false,win:true,clip:true,erg:true,desk:false},
  rec:false, paused:null, saved:null, hud:'top_center', status:'',
  access:{microphone:false,accessibility:true},
  tab:{cpu:0,ram:0}, sel:null, confirm:null, closing:null, gone:new Set(),
  net:null, netBusy:false, netAt:0,
  desks:[{n:'Mail & calendar',c:'blue'},{n:'Design',c:'violet',cur:true},{n:'Code',c:'teal'},{n:'Desktop 4',c:'green',off:true},{n:'Keynote',fs:true}],
  banner:true, editing:null, newDesk:null, adding:false, deskErr:'',
  drop:false, recentL:['tool:loan_emi','cmd:left-half'], clipStart:'Text', large:false, pins:new Set([3]),
  /* Review-only outcomes (chosen in the frame caption, never on the mock screen). */
  qcFail:'ok', paste:'ok', store:'ready', clipPaused:false, prep:'ok', netFail:false, quitFail:false, quitErr:null,
  deskOS:true, deskFail:'none', notice:{}
};
const MB_STATS=[['cpu','CPU','cpu'],['gpu','GPU','gpu'],['sensors','Temp','temp'],['ram','RAM','mem'],['ssd','Disk','disk'],['net','Network','net'],['bluetooth','Bluetooth','wifi'],['battery','Battery','batt']];
const MB_QNAME={stt:'Speech to text',coach:'Speech Coach',listen:'Listen In',win:'Window Manager',clip:'Clipboard history',erg:'Ergonomics',desk:'Desktops',rec:'Meeting Recorder'};
const MB_NEEDS={stt:'microphone',coach:'microphone',listen:'microphone',rec:'microphone',win:'accessibility',clip:'accessibility'};
const MB_TONE={blue:'oklch(62% .15 250)',teal:'oklch(68% .11 195)',green:'oklch(66% .15 150)',yellow:'oklch(80% .15 90)',orange:'oklch(72% .16 55)',red:'oklch(62% .2 25)',pink:'oklch(70% .16 350)',violet:'oklch(58% .18 295)',grey:'oklch(65% .01 270)'};
const MB_COLOURS=['blue','teal','green','yellow','orange','red','pink','violet'];
const MB_COUNT={Safari:7,Xcode:3,Slack:4};
const MB_BT=[['AirPods Pro',64],['Magic Mouse',18],['Magic Keyboard',72]];
// The lowest battery among the connected devices that report one, or null when none does (MB_BT rows may have null).
const mbBtLow=()=>{ const known=MB_BT.flatMap(b=>[b[1],...(b[2]||[]).filter(([l])=>l!=='Case').map(([,v])=>v)]).filter(v=>v!=null); return known.length?Math.min(...known):null; };
const BATT={max:5687,design:6249,cycles:212,temp:30.4,watts:6.8,mA:-548,volts:12.41};
/* macOS's own figure first (Maximum Capacity in System Settings), so the tile and the panel agree. */
const battHealth=()=>M.battHealth!=null?M.battHealth:BATT.max!=null&&BATT.design!=null?Math.round(BATT.max/BATT.design*100):null;
/* Energy impact, as Activity Monitor's Energy tab shows it. */
function battView(){
  /* Tiles this Mac has no reading for are left out. */
  const hp=battHealth(), known=hp!=null, now=known?M.batt*hp/100:M.batt, warm=BATT.temp>=40;
  const T=[known&&['bheart','Health',hp+'%',hp>=80?'Normal':'Service suggested'],BATT.cycles!=null&&['cycle','Cycles',String(BATT.cycles),'of about 1,000'],
    BATT.temp!=null&&['temp','Temperature',BATT.temp+' °C',warm?'Warm':'Cool'],BATT.watts!=null&&['power','Power',BATT.watts+' W',[BATT.volts!=null?`${BATT.volts} V`:'',BATT.mA!=null?`${Math.abs(BATT.mA)} mA`:''].filter(Boolean).join(' · ')]].filter(Boolean);
  return `<div class="bview"><div class="bcap" role="img" aria-label="Charge ${M.batt}%.${known?` The battery holds ${hp}% of its charge when new.`:''}"><i class="now" style="width:${now}%"></i>${known?`<i class="worn" style="width:${100-hp}%"></i>`:''}</div>
    <div class="bcap-leg"><span><i class="now"></i>Charge ${M.batt}%</span>${known?`<span><i class="worn"></i>Lost to wear ${100-hp}%</span>`:''}</div>
    <div class="btiles">${T.map(([ic,l,v,s])=>`<div class="btile">${ico(ic)}<span class="l">${l}</span><b>${v}</b><span class="s">${s}</span></div>`).join('')}</div></div>`;
}
function battEnergy(){ if(M.energy) return M.energy.map(([n,c])=>({n,c})); return M.procs.filter(p=>!MB.gone.has(p[0])).map(p=>({n:p[0],c:p[2],raw:p[1]*7.6})).sort((a,b)=>b.raw-a.raw).map((r,i,a)=>({...r,v:r.raw.toFixed(1),f:r.raw/a[0].raw})); }
const mbTime=(d=new Date())=>d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});
const mbPct=v=>Math.round(v)+'%';
const mbDiskUsed=()=>M.disk.sys+M.disk.apps+M.disk.docs+M.disk.other;
const mbCompact=k=>k>=1000?(k/1000).toFixed(1)+'M':Math.round(k)+'K';

/* ── menu bar ── */
function mbBarItems(){
  const r=$('#menubar .r'); if(!r) return;
  let host=$('#mb-stats');
  if(!host){ ['#mb-cpu','#mb-ram'].forEach(s=>$(s)&&$(s).remove()); host=document.createElement('span'); host.id='mb-stats'; r.insertBefore(host,$('#mb-ok')); }
  const open=$('#drawer').classList.contains('on')?drawerKind:null;
  const bar={cpu:['cpu','CPU '+mbPct(M.cpu)],gpu:['gpu','GPU '+mbPct(M.gpu)],sensors:['temp',M.temp.cpu+'°'],ram:['mem','RAM '+mbPct(M.memUsed/M.memTot*100)],
    ssd:['disk','SSD '+Math.round(mbDiskUsed()/M.disk.tot*100)+'%'],net:['net','↑'+mbCompact(M.up)+' ↓'+mbCompact(M.down)],battery:['batt','Battery '+M.batt+'%'],bluetooth:['wifi',mbBtLow()==null?'BT':'BT '+mbBtLow()+'%']};
  const cur=MB.deskOS?MB.desks.find(d=>d.cur):{n:'Desktops',fs:true};
  // Past four items the icons go, so a full set still fits beside the app's own menus.
  host.classList.toggle('dense',MB_STATS.filter(([k])=>MB.on[k]).length+(MB.qs.desk?1:0)>4);
  host.innerHTML=(MB.qs.desk&&cur?`<button class="mi mb-desk" data-drawer="desk" aria-expanded="${open==='desk'}" title="Desktops"><span class="ddot" style="${cur.fs?'':'background:'+MB_TONE[cur.c]}"></span><span>${esc(cur.n)}</span></button>`:'')+
    MB_STATS.filter(([k])=>MB.on[k]).map(([k,l])=>`<button class="mi" data-drawer="${k}" aria-expanded="${open===k}" title="${l}">${ico(bar[k][0])}<span>${bar[k][1]}</span></button>`).join('');
}
function paintMetrics(){
  mbBarItems();
  if(st.view==='start') paintDash();
  const d=$('#drawer');
  if(d.classList.contains('on')&&drawerKind!=='desk'&&!d.contains(document.activeElement)) drawer(drawerKind,true);
  if(window.BESPOKE_TICK) window.BESPOKE_TICK();
}

/* ── Quick controls ── */
const mbPausedUntil=()=>MB.paused&&MB.paused>Date.now()?MB.paused:null;
function mbSub(k,on,blocked){
  if(blocked) return `Needs ${MB_NEEDS[k]==='microphone'?'Microphone':'App control'} · tap to allow`;
  if(k==='stt') return 'hold Left ⌥';
  if(k==='listen') return on?'solo practice · listening':'solo practice';
  if(k==='desk') return on?(MB.desks.find(d=>d.cur)||{}).n||'':'';
  if(k==='rec') return MB.rec?'Recording':'';
  return '';
}
function qc(){
  const free=!canRun(BYID.clipboard_manager), q=$('#qc'), paused=mbPausedUntil();
  mbQcReview();
  if(MB.qcFail==='load'){ q.innerHTML=`<header><svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#icon"/></svg><b>Quick controls</b></header><p class="mb-status" role="status">Tool states could not be loaded.</p><div class="qfoot mb-qfoot"><span></span><a class="link" data-act="allsettings">All settings ↗</a></div>`; q.classList.add('on'); $('#mb-ok').setAttribute('aria-expanded','true'); setScene('qc'); return; }
  const lockOr=sw=>free?`<span class="lockchip">${ico('lock')}</span>`:sw;
  const row=(k,ic)=>{ const on=!!MB.qs[k]&&!paused, blocked=!!(MB_NEEDS[k]&&!MB.access[MB_NEEDS[k]]&&!on);
    return `<div class="qrow" role="switch" aria-checked="${on}" tabindex="0" data-mq="${k}" data-needs="${blocked}">${ico(ic)}<span class="t">${MB_QNAME[k]}${mbSub(k,on,blocked)?`<small>${mbSub(k,on,blocked)}</small>`:''}</span>${lockOr('<span class="sw"></span>')}</div>`; };
  const recBlocked=!MB.access.microphone&&!MB.rec;
  q.innerHTML=`<header><svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#icon"/></svg><b>Quick controls</b><a class="link" data-mq-pause title="Turn every tool off for an hour; they come back on by themselves.">${paused?'Resume now':'Pause all for 1 hour'}</a></header>
  ${paused?`<p class="mb-note">Paused until ${mbTime(new Date(paused))} · back on by itself</p>`:''}
  <div class="mb-update"><span>OfficeKit 1.0.191 is available</span><a class="link" data-act="whatsnew">What’s new</a></div>
  <h3>Speech</h3>${row('stt','mic')}${row('coach','wave')}${row('listen','user')}
  <div class="qrow" data-mq-rec>${ico("mic")}<span class="t">Meeting Recorder${(recBlocked&&!free)?'<small>Needs Microphone · tap to allow</small>':mbSub('rec')?`<small class="mb-recst">${mbSub('rec')}</small>`:''}</span>${free?lockOr(''):`<a class="row-act" data-mq-recl aria-label="${MB.rec?'Stop the meeting recording':'Start a meeting recording'}">${MB.rec?'Stop':'Record'}</a>`}</div>
  <h3>Desktop</h3>
  <div class="qrow mb-split" role="switch" aria-checked="${!!MB.qs.win&&!paused}" tabindex="0" data-mq="win"><a class="mb-open" data-mq-open="windows" title="Change the window shortcuts in Settings">${ico('window')}<span class="t">Window Manager${(()=>{const s=mbSub('win',MB.qs.win,!MB.access.accessibility&&!MB.qs.win);return s?`<small>${s}</small>`:''})()}</span>${ico('chev')}</a>${lockOr('<span class="sw"></span>')}</div>
  ${row('clip','clip')}${row('erg','heart')}${row('desk','apps')}
  <h3>Show in the menu bar${unlocked()?'':` <span class="lockchip">${ico('lock')}Full version</span>`}</h3><div class="meters">${MB_STATS.filter(([k])=>k!=='battery'||M.batt!=null).map(([k,l,ic])=>`<button class="mchip" aria-pressed="${MB.on[k]}" data-mstat="${k}" aria-label="Show ${l} in the menu bar">${ico(ic)}${l}</button>`).join('')}</div>
  <div class="qfoot mb-qfoot"><label>HUD position <select data-mq-hud aria-label="HUD position">${[['top_center','Top center'],['top_left','Top left'],['top_right','Top right'],['bottom_center','Bottom center'],['bottom_left','Bottom left'],['bottom_right','Bottom right']].map(([v,l])=>`<option value="${v}"${v===MB.hud?' selected':''}>${l}</option>`).join('')}</select></label><a class="link" data-act="allsettings">All settings ↗</a></div>
  <p class="mb-status" role="status" aria-live="polite">${esc(MB.status)}</p>`;
  q.classList.add('on'); const ok=$('#mb-ok'); if(ok) ok.setAttribute('aria-expanded','true'); setScene('qc');
}
function mbSay(t){ MB.status=t; const s=$('#qc .mb-status'); if(s) s.textContent=t; }
async function mbAllow(need){ if(MB.access[need]) return; mbSay(`Asking for ${need==='microphone'?'Microphone':'App control'} access…`); await sleep(500); MB.access[need]=true; }
async function mbToggle(k){
  if(!canRun(BYID.clipboard_manager)){ activate({label:MB_QNAME[k],icon:'lock'}); return; }
  if(mbPausedUntil()){ mbResume(); }
  const turnOn=!MB.qs[k];
  mbSay((turnOn?'Enabling ':'Disabling ')+MB_QNAME[k]+'…');
  if(turnOn&&MB_NEEDS[k]) await mbAllow(MB_NEEDS[k]);
  if(MB.qcFail==='fail'){ await sleep(400); MB.status=MB_QNAME[k]+' could not be changed.'; qc(); return; } // the switch flips back
  MB.qs[k]=turnOn;
  MB.status=k==='listen'&&turnOn?'Listen In is on. Speak naturally; coaching stays on this Mac.':MB_QNAME[k]+(turnOn?' enabled.':' disabled.');
  if(k==='desk') mbBarItems();
  qc();
}
/* Meeting Recorder and Listen In never come back on by themselves; the menu-bar stats do. */
function mbResume(){ if(MB.saved) MB.qs={...MB.saved,listen:false}; if(MB.savedOn) MB.on={...MB.savedOn}; MB.paused=null; MB.saved=null; MB.savedOn=null; }
async function mbPause(){
  mbSay('Pausing tools and safely finalizing active work…'); await sleep(600);
  if(MB.qcFail==='fail'){ MB.status='Some tools could not be changed. Check each state below.'; qc(); return; }
  if(!MB.saved){ MB.saved={...MB.qs}; MB.savedOn={...MB.on}; } // a repeat pause keeps the first pause's list
  Object.keys(MB.on).forEach(k=>MB.on[k]=false); MB.rec=false; poRecTitle(false);
  MB.paused=Date.now()+3600e3; MB.status=''; $('#drawer').classList.remove('on'); mbBarItems(); qc();
}
function mbQcReview(){
  poReview([
    {l:'Switches',v:MB.qcFail,o:[['ok','Change'],['fail','Can’t be changed'],['load','States can’t load']],f:v=>{ MB.qcFail=v; MB.status=''; qc(); }},
    {l:'Microphone',v:MB.access.microphone?'y':'n',o:[['y','Allowed'],['n','Not allowed']],f:v=>{ MB.access.microphone=v==='y'; qc(); }},
    {l:'App control',v:MB.access.accessibility?'y':'n',o:[['y','Allowed'],['n','Not allowed']],f:v=>{ MB.access.accessibility=v==='y'; qc(); }}
  ],SCENE_DESC.qc[0]);
}

/* ── drawers: the eight menu-bar stats ── */
function mbProcRows(by){
  const procs=M.procs.filter(p=>!MB.gone.has(p[0]));
  const vals=procs.map(p=>by==='cpu'?p[1]*6:p[1]), top=Math.max(...vals,0.01);
  return procs.map((p,i)=>({n:p[0],c:p[2],v:by==='cpu'?(p[1]*6).toFixed(0)+'%':p[1]>=1?p[1].toFixed(1)+' GB':Math.round(p[1]*1024)+' MB',f:vals[i]/top,raw:vals[i]})).sort((a,b)=>b.raw-a.raw);
}
function mbModel(kind){
  const t=mbTime(), cores=M.cores, perf=cores.slice(0,8), eff=cores.slice(8), avg=a=>a.reduce((x,y)=>x+y,0)/a.length;
  const user=Math.round(M.cpu*.64), sys=Math.round(M.cpu*.36);
  if(kind==='cpu') return {h:'CPU',head:{v:mbPct(M.cpu),aside:t},
    meters:[['User / System',`${user}% / ${sys}%`,user+sys,'blue'],['Temperature',M.temp.cpu+' °C',M.temp.cpu,'orange'],['Load (1 min)',M.load[0].toFixed(1),M.load[0]/12*100,'teal']],
    hist:['Usage history',[M.cpuH]],tabs:['Apps','Cores'],rowsTitle:'Top applications',rows:mbProcRows('cpu'),
    cores:cores, details:[['Efficiency cores',mbPct(avg(eff)),'teal'],['Performance cores',mbPct(avg(perf)),'violet'],['Uptime',fmtUp(M.uptime)],{h:'Chip'},['Model','Apple M3 Pro'],['Cores','8 performance · 4 efficiency'],['Thermal state','Nominal','teal'],{h:'Average load'},['1 · 5 · 15 min',M.load.map(x=>x.toFixed(2)).join(' · ')]]};
  if(kind==='gpu') return {h:'GPU',head:{v:mbPct(M.gpu),aside:'Apple M3 Pro · 18 cores'},
    meters:[['Device',mbPct(M.gpu),M.gpu,'blue'],['Renderer',mbPct(M.gpu*.8),M.gpu*.8,'teal'],['Tiler',mbPct(M.gpu*.5),M.gpu*.5,'orange']],
    facts:[['Power','1.2 W']],hist:['Usage history',[M.cpuH.map(v=>v*.6)]],details:[['Model','Apple M3 Pro'],['Cores','18'],['Power','1.2 W']]};
  if(kind==='sensors') return {h:'Sensors',head:{v:M.temp.cpu+'°',aside:t},
    details:[{h:'Temperatures'},['CPU',M.temp.cpu+'°C'],['GPU',M.temp.gpu+'°C'],['Storage',M.temp.ssd+'°C'],['Battery','31°C'],{h:'Fans'},['Left fan','1,850 RPM'],['Right fan','1,920 RPM'],{h:'Power'},['System','8.4 W'],['CPU','3.1 W'],['GPU','1.2 W']]};
  if(kind==='ram'){ const used=M.memUsed/M.memTot*100;
    return {h:'Memory',head:{v:M.memUsed.toFixed(1),unit:`of ${M.memTot} GB used`,aside:t},
    meters:[['Pressure',M.pressure,35,'green',true],['Used',mbPct(used),used,'blue'],['Swap',M.swap.toFixed(1)+' GB',M.swap/2*100,'orange']],
    tabs:['Apps','Breakdown'],rowsTitle:'Top applications',rows:mbProcRows('ram'),
    bar:[[M.app/M.memTot*100,'blue'],[M.wired/M.memTot*100,'orange'],[M.comp/M.memTot*100,'violet']],
    details:[['Used',M.memUsed.toFixed(1)+' GB'],['App',M.app.toFixed(1)+' GB','blue'],['Wired',M.wired.toFixed(1)+' GB','orange'],['Compressed',M.comp.toFixed(1)+' GB','violet'],['Free',(M.memTot-M.memUsed).toFixed(1)+' GB'],['Swap used',M.swap.toFixed(1)+' GB']]}; }
  if(kind==='ssd'){ const u=mbDiskUsed(), p=u/M.disk.tot*100;
    return {h:'Disk',head:{v:mbPct(p),aside:(M.disk.tot-u).toFixed(1)+' GB free'},meters:[['Used',`${u.toFixed(1)} GB of ${M.disk.tot} GB`,p,'blue']],
    hist:['Activity history',[M.upH.map(v=>v*.4)]],details:[['Read','8.4 MB/s','blue'],['Write','1.2 MB/s','red'],{h:'Since start-up'},['Read','41.8 GB'],['Written','12.6 GB'],{h:'Volumes'},['Macintosh HD',`${u.toFixed(1)} GB of ${M.disk.tot} GB`],['Backup','612 GB of 2 TB']],storage:true}; }
  if(kind==='net') return {h:'Network',head:{v:'↓ '+fmtRate(M.down),second:'↑ '+fmtRate(M.up)},note:'Wi-Fi · 192.168.1.24',
    facts:[['Since start-up','↓ 4.2 GB · ↑ 610 MB']],hist:['Traffic history',[M.downH,M.upH]],health:true,settings:'Network',
    details:[['Interface','en0'],['Local address','192.168.1.24'],{h:'Since start-up'},['Received','4.2 GB'],['Sent','610 MB']]};
  if(kind==='battery') return {h:'Battery',head:{v:M.batt+'%',buddy:1,aside:`${Math.floor(M.battMin/60)} h ${M.battMin%60} min left`},
    custom:battView(),settings:'Battery',rowsTitle:'Using the most energy',rows:battEnergy()};
  if(kind==='bluetooth') return {h:'Bluetooth',head:{v:'',aside:'Connected devices'},settings:'Bluetooth',
    details:MB_BT.map(([n,p,parts])=>parts&&parts.length?[n,parts.map(([l,v])=>`${l} ${v}%`).join(' · '),'']:[n,p==null?'Connected':p+'%',p==null?'':p<=20?'red':p<=40?'orange':'teal'])};
  return null;
}
function mbMeter([l,v,p,tone,tint]){ return `<div class="mb-meter"><span class="l">${l}</span><span class="v"${tint?` style="color:${MB_TONE[tone]}"`:''}>${esc(v)}</span><i><b style="width:${Math.max(0,Math.min(100,p))}%;background:${MB_TONE[tone]||'var(--ink-3)'}"></b></i></div>`; }
function mbLines(details){ return details.map(d=>d.h?`<div class="mb-dh">${d.h}</div>`:`<div class="mb-line"><span>${esc(d[0])}</span><b${d[2]?` style="color:${MB_TONE[d[2]]}"`:''}>${esc(d[1])}</b></div>`).join(''); }
function mbHealth(){
  const h=MB.net, busy=MB.netBusy;
  const head=busy?['Network check in progress','Measuring the gateway and internet response times.','grey']:h?[h.headline,h.detail,h.tone]:['Not checked yet','Check now measures your router and the internet.','grey'];
  return `<div class="mb-health"><div class="hh"><span class="ddot" style="background:${MB_TONE[head[2]]}"></span><b>${head[0]}</b>${h&&!busy?`<span class="faint">checked ${h.at}</span>`:''}</div><p>${head[1]}</p>
  ${mbLines([['Router',busy?'Checking…':h?h.router:'Not measured',busy||!h?null:'teal'],['Internet',busy?'Checking…':h?h.internet:'Not measured',busy||!h?null:'teal']])}</div>`;
}
async function mbNetCheck(){
  if(MB.netBusy) return; MB.netBusy=true; if(drawerKind==='net') drawer('net',true);
  await sleep(1400);
  MB.net=MB.netFail?{headline:'Network check unavailable',detail:'OfficeKit could not measure the router or the internet just now.',tone:'grey',router:'Not measured',internet:'Not measured',at:mbTime()}
    :{headline:'Connection looks healthy',detail:'The gateway and internet responded normally.',tone:'teal',router:'Fast · 3 ms · 0% loss',internet:'Fast · 18 ms · 0% loss',at:mbTime()};
  MB.netBusy=false; MB.netAt=Date.now(); if($('#drawer').classList.contains('on')&&drawerKind==='net') drawer('net',true);
}
/* Under its menu-bar item, kept inside the screen. The review page may scale the Mac, so rects are unscaled. */
function mbPlace(d,kind){
  const b=$(`#menubar [data-drawer="${kind}"]`), macEl=$('#mac'), mac=macEl.getBoundingClientRect(), k=mac.width/macEl.offsetWidth||1;
  const w=kind==='desk'?320:300;
  if(!b){ d.style.right='190px'; return; }
  const r=b.getBoundingClientRect(); d.style.right=Math.max(8,Math.min(macEl.offsetWidth-w-8,(mac.right-r.right)/k-8))+'px';
}
/* Switching tabs eases the drawer to its new height while the part under the tabs fades in. */
function mbTab(i){
  const d=$('#drawer'), h0=d.offsetHeight;
  MB.tab[drawerKind]=i; MB.confirm=null; MB.sel=null; drawer(drawerKind,true);
  if(RM.matches||!d.animate) return;
  const h1=d.offsetHeight;
  d.animate([{height:h0+'px'},{height:h1+'px'}],{duration:220,easing:EASE_OUT});
  $$('#drawer .mb-tabs ~ *:not(.foot)').forEach(x=>x.animate([{opacity:0},{opacity:1}],{duration:180,easing:EASE_OUT}));
}
function drawer(kind,repaint){
  drawerKind=kind; const d=$('#drawer');
  if(kind==='desk'){ d.innerHTML=mbDeskHTML(); d.classList.add('mb-dk'); }
  else {
    d.classList.remove('mb-dk');
    const m=mbModel(kind); if(!m){ return; }
    const css=getComputedStyle(document.documentElement), c1=css.getPropertyValue('--chart').trim(), c2=css.getPropertyValue('--chart-2').trim();
    const tab=m.tabs?MB.tab[kind]||0:0;
    let body='';
    if(m.tabs) body+=`<div class="mb-tabs" role="tablist" aria-label="${m.h} view">${m.tabs.map((t,i)=>`<button role="tab" aria-selected="${i===tab}" data-mtab="${i}">${t}</button>`).join('')}</div>`;
    if(m.rows&&tab===0){
      body+=`<div class="mb-dh">${m.rowsTitle}</div><div class="mb-rows">${m.rows.slice(0,6).map((r,i)=>{
        if(MB.confirm===r.n) return `<div class="mb-confirm" role="group" aria-label="Quit confirmation for ${esc(r.n)}"><b>Quit ${esc(r.n)}?</b><p>Unsaved work may be lost. OfficeKit stays in the background.</p>${MB.quitErr===r.n?`<p class="mb-err" role="alert">Could not quit ${esc(r.n)}.</p>`:''}<div class="acts"><button class="btn sm" data-mquit-no>Cancel</button><button class="btn sm danger" data-mquit-yes="${esc(r.n)}">${MB.quitErr===r.n?'Try again':'Quit '+esc(r.n)}</button></div></div>`;
        if(MB.closing===r.n) return `<div class="mb-prow"><span class="ap" style="background:${r.c}"></span><b>${esc(r.n)}<small class="mb-closing">Closing this application. The menu stays open.</small></b><span class="faint">Closing…</span></div>`;
        return `<div class="mb-prow" aria-selected="${MB.sel===i}" data-mrow="${i}"><i class="fr" style="width:${(r.f*100).toFixed(1)}%"></i><span class="ap" style="background:${r.c}"></span><b>${esc(r.n)}${MB_COUNT[r.n]?`<small>${MB_COUNT[r.n]}</small>`:''}</b><span class="v">${r.v}</span><a class="row-act" data-mquit="${esc(r.n)}" aria-label="Quit ${esc(r.n)}">Quit</a></div>`; }).join('')}</div>`;
    } else if(m.tabs&&kind==='cpu'){
      body+=`<div class="mb-cores">${m.cores.map((c,i)=>`<i title="Core ${i+1} · ${Math.round(c)}%"><b style="height:${Math.max(4,c)}%;background:${MB_TONE[i<8?'violet':'teal']}"></b></i>`).join('')}</div><div class="mb-legend"><span><i style="background:${MB_TONE.violet}"></i>Performance</span><span><i style="background:${MB_TONE.teal}"></i>Efficiency</span></div>${mbLines(m.details)}`;
    } else if(m.tabs&&kind==='ram'){
      body+=`<div class="mb-seg">${m.bar.map(([p,t])=>`<i style="width:${p}%;background:${MB_TONE[t]}"></i>`).join('')}</div>${mbLines(m.details)}`;
    }
    if(!m.tabs) { if(m.health) body+=mbHealth(); if(m.details) body+=mbLines(m.details); }
    const links=[];
    if(m.health) links.push(`<a class="link" data-mnet aria-label="Check the network again">${MB.netBusy?'Checking…':MB.net?'Check again':'Check now'}</a>`);
    if(m.settings) links.push(`<a class="link" data-msys="${m.settings}" aria-label="Open settings">Settings ↗</a>`);
    if(m.storage) links.push(`<a class="link" data-tool="storage_analyzer" aria-label="Open Storage analyser">Storage analyser ↗</a>`);
    links.push(`<a class="link" data-msys="Activity Monitor" aria-label="Open Activity Monitor">Activity Monitor ↗</a>`);
    if(kind==='cpu') links.push(`<span class="faint mb-cad">Updates every ${st.view==='tool'&&st.spec&&st.spec.id==='system_stats'?2:5} s</span>`);
    d.innerHTML=`<header class="mb-dhead"><b>${m.h}</b>${m.head.buddy?mbBuddy(M.batt,M.battMood):OfficeKitMenuBar.face(kind,mbwRead(kind),'load')}${m.head.v?`<span class="big">${esc(m.head.v)}${m.head.unit?`<small>${m.head.unit}</small>`:''}</span>`:''}${m.head.second?`<span class="big sec">${esc(m.head.second)}</span>`:''}${m.head.aside?`<span class="aside">${esc(m.head.aside)}</span>`:''}</header>
    ${m.note?`<p class="mb-dnote">${esc(m.note)}</p>`:''}
    ${m.meters?`<div class="mb-meters">${m.meters.map(mbMeter).join('')}</div>`:''}
    ${m.facts?mbLines(m.facts):''}
    ${m.custom||''}
    ${m.hist?`<div class="mb-strip" aria-label="${m.hist[0]}"><svg viewBox="0 0 200 44" preserveAspectRatio="none">${m.hist[1].map((h,i)=>spark(h,Math.max(...m.hist[1].flat())*1.15||1,i?c2:c1,!i)).join('')}</svg><span>${m.hist[0]}</span></div>`:''}
    ${body}
    ${MB.confirm?'':`<div class="foot">${links.join('')}</div>`}`;
  }
  mbPlace(d,kind);
  if(!repaint){ d.classList.add('on'); closeQC(); setScene('drawer'); MB.confirm=null; MB.sel=null; MB.quitErr=null; mbDrawerReview(kind);
    if(kind==='net'&&!MB.netBusy&&Date.now()-MB.netAt>60000) mbNetCheck(); }
  mbBarItems(); countButtons();
}

/* ── Desktops drawer ── */
const MB_FS_HINT='Turn on Move left/right a space (⌃← ⌃→) in Keyboard Shortcuts › Mission Control to reach this app.';
function mbDeskHTML(){
  if(!MB.deskOS) return `<header class="mb-dhead"><b>Desktops</b><span class="aside">Not available</span></header>
    <div class="mb-dcard"><b>Not available</b><p>This version of macOS is not sharing its desktop list with OfficeKit, so naming and Go to are off.</p><a class="link" data-mdreport>Report this</a></div>
    <div class="qrow mb-banner" role="switch" aria-checked="false" aria-disabled="true" tabindex="-1"><span class="t">Name banner when switching<small>Off while desktops cannot be read</small></span><span class="sw"></span></div>`;
  const users=MB.desks.filter(d=>!d.fs), cur=MB.desks.find(d=>d.cur), ui=users.indexOf(cur), ax=MB.access.accessibility;
  const rows=MB.desks.map((d,i)=>{
    const num=d.fs?0:users.indexOf(d)+1, numbered=num>0&&num<=9;
    if(MB.editing===i) return `<div class="mb-desk editing"><div class="mb-dedit"><input data-mdname value="${esc(d.n)}" maxlength="32" placeholder="Name" aria-label="Name for ${esc(d.n)}"><div class="mb-cols" role="radiogroup" aria-label="Color">${MB_COLOURS.map(c=>`<button role="radio" aria-checked="${d.c===c}" aria-label="${c[0].toUpperCase()+c.slice(1)}" data-mdcol="${c}" style="background:${MB_TONE[c]}"></button>`).join('')}</div><p class="faint">${MB.deskErr?`<span class="err">${MB.deskErr}</span>`:'Return saves · Esc cancels'}</p></div></div>`;
    const sub=d.fs?(MB.deskFail==='fsmove'?MB_FS_HINT:'Full-screen app'):MB.newDesk===i&&!d.cur?'New · double-click to name it':d.cur?'Current desktop':'';
    const can=d.fs||(numbered&&!d.off&&!d.chg);
    const trail=d.cur?'<span class="here">✓ Here</span>':can?`<a class="row-act${ax?'':' mb-dim'}" data-mdgo="${i}" aria-label="Go to ${esc(d.n)}"${ax?'':' title="Needs App control"'}>Go to</a>`:numbered?`<span class="faint">${d.chg?'Shortcut changed':'Shortcut off'}</span>`:'';
    return `<div class="mb-desk${d.cur?' cur':''}${MB.newDesk===i?' new':''}"><span class="ddot${d.fs?' fs':''}" style="${d.fs?'':'background:'+MB_TONE[d.c]}"></span><span class="nm"><button class="dn" data-mdn="${i}" title="${d.fs?'':'Double-click to rename'}">${esc(d.n)}</button>${sub?`<small>${sub}</small>`:''}</span>${numbered&&!d.chg&&!d.off?`<span class="faint mono">⌃${num}</span>`:''}${trail}</div>`; }).join('');
  const off=users.map((d,i)=>d.off?i+1:0).filter(n=>n&&n<=9), chg=users.map((d,i)=>d.chg?i+1:0).filter(n=>n&&n<=9);
  const list=a=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a[a.length-1];
  const notice=!ax?`<div class="mb-dcard"><b>Allow App control to use Go to</b><p>OfficeKit goes to a desktop by pressing ⌃1–⌃9 for you. macOS allows that only with App control.</p><p class="faint">Naming, colors and the banner work without it. OfficeKit checks again when you come back.</p><a class="link" data-msys="App control">Open System Settings</a></div>`
    :off.length||chg.length?`<div class="mb-dcard">${off.length?`<b>Turn on the Switch to Desktop shortcuts</b><p>1. Open Keyboard settings, then Keyboard Shortcuts…<br>2. Choose Mission Control.<br>3. Tick ${list(off.map(n=>'Switch to Desktop '+n))}.</p>`:''}${chg.length?`<p class="faint">Set ${list(chg.map(n=>`Desktop ${n} to ⌃${n}`))} back in Keyboard settings. Go to cannot use a changed shortcut.</p>`:''}<a class="link" data-msys="Keyboard">Open Keyboard settings</a></div>`:'';
  return `<header class="mb-dhead"><b>Desktops</b><span class="aside">Desktop ${ui+1} of ${users.length}</span></header>
  ${notice}
  <div class="mb-desks">${rows}</div>
  ${MB.deskErr&&MB.editing==null?`<p class="mb-err" role="alert">${MB.deskErr}</p>`:''}
  <a class="link mb-newdesk" data-mdnew title="Adds a desktop through Mission Control">${ico('plus')}${MB.adding?'Adding a desktop…':'New desktop'}</a>
  <div class="qrow mb-banner" role="switch" aria-checked="${MB.banner}" tabindex="0" data-mdbanner><span class="t">Name banner when switching<small>Shows the name for half a second</small></span><span class="sw"></span></div>
  <p class="mb-dfoot">Names and colors stay on this Mac. Double-click a name to rename it.</p>
  <p class="mb-vh" role="status" aria-live="polite" id="mb-deskann"></p>`;
}
function mbDrawerReview(kind){
  if(kind==='desk') return poReview([
    {l:'App control',v:MB.access.accessibility?'y':'n',o:[['y','Allowed'],['n','Not allowed']],f:v=>{ MB.access.accessibility=v==='y'; drawer('desk',true); }},
    {l:'Switch shortcuts',v:MB.desks.some(d=>d.chg)?'chg':MB.desks.some(d=>d.off)?'off':'on',o:[['on','All on'],['off','Desktop 4 off'],['chg','Desktop 3 changed']],f:v=>{ const u=MB.desks.filter(d=>!d.fs); u.forEach(d=>{ d.off=false; d.chg=false; }); if(v==='off'&&u[3]) u[3].off=true; if(v==='chg'&&u[2]) u[2].chg=true; drawer('desk',true); }},
    {l:'macOS',v:MB.deskOS?'y':'n',o:[['y','Shares its desktops'],['n','Not available']],f:v=>{ MB.deskOS=v==='y'; drawer('desk',true); }},
    {l:'Fails',v:MB.deskFail,o:[['none','Nothing'],['goto','Go to'],['fsmove','Full-screen app'],['color','Saving a color'],['new','New desktop']],f:v=>{ MB.deskFail=v; MB.deskErr=''; drawer('desk',true); }}
  ],SCENE_DESC.drawer[0]);
  poReview([
    {l:'Quit an app',v:MB.quitFail?'fail':'ok',o:[['ok','Quits'],['fail','Can’t quit']],f:v=>{ MB.quitFail=v==='fail'; }},
    {l:'Network check',v:MB.netFail?'fail':'ok',o:[['ok','Works'],['fail','Unavailable']],f:v=>{ MB.netFail=v==='fail'; MB.netAt=0; MB.net=null; if(drawerKind==='net') drawer('net',true); }}
  ],SCENE_DESC.drawer[0]);
}
let mbDeskClick=null;
function mbGoDesk(i){
  const d=MB.desks[i]; if(!d||d.cur||!MB.deskOS) return;
  if(!MB.access.accessibility){ toast('Allow App control so OfficeKit can go to a desktop. System Settings is opening.'); return; }
  if(MB.deskFail==='goto'){ toast('OfficeKit could not go to that desktop.'); return; }
  if(d.fs&&MB.deskFail==='fsmove'){ toast('Reaching this full-screen app needs the Move left a space and Move right a space shortcuts (Control with an arrow). Turn them on in Keyboard settings, which is opening.'); return; }
  if(d.chg){ toast('This desktop’s shortcut is not Control with its number. Set it back in Keyboard settings, which is opening.'); return; }
  MB.desks.forEach(x=>x.cur=false); d.cur=true; MB.newDesk=null; drawer('desk',true); mbBarItems();
  if(MB.banner){ let b=$('#mb-banner'); if(!b){ b=document.createElement('div'); b.id='mb-banner'; $('#mac').appendChild(b); }
    const us=MB.desks.filter(x=>!x.fs); b.innerHTML=`<span class="ddot" style="${d.fs?'':'background:'+MB_TONE[d.c]}"></span><span><b>${esc(d.n)}</b>${d.fs?'':`<small>Desktop ${us.indexOf(d)+1} of ${us.length}</small>`}</span>`; b.classList.remove('on'); void b.offsetWidth; b.classList.add('on');
    clearTimeout(b._t); b._t=setTimeout(()=>b.classList.remove('on'),RM.matches?500:650); }
  const ann=$('#mb-deskann'); if(ann) ann.textContent='Switched to '+d.n;
}
function mbRenameSave(){
  const i=MB.editing, inp=$('[data-mdname]'); if(i==null||!inp) return;
  const v=inp.value.trim();
  if(!v||v.length>32||/[\u0000-\u001f]/.test(v)){ MB.deskErr='Use 1 to 32 characters with no control characters'; drawer('desk',true); setTimeout(()=>$('[data-mdname]')&&$('[data-mdname]').focus(),0); return; }
  MB.desks[i].n=v; MB.editing=null; MB.deskErr=''; if(MB.newDesk===i) MB.newDesk=null; drawer('desk',true);
}

/* ── launcher, clipboard history, snippets ── */
const MB_SNIPS=[['Home address',';addr','Personal','14 Orchard Lane, Bristol BS1 4DJ'],['Email sign-off',';sig','Work','Best wishes,\nSam Patel'],['Meeting link',';zoom','Work','https://meet.example.com/sam-patel'],['Invoice reminder',';inv','Work','Hi {{name}}, a quick reminder that invoice {{number}} is due on {{due}}.'],['Today’s date',';date','Personal','{{date}}'],['Quote reply',';qr','Work','> {{Clipboard}}\n\nThanks, '],['Bank details',';bank','Personal','Sort code 04-00-04 · Account 12345678']];
const MB_BUILTIN=['date','time','Clipboard','uuid'];
const MB_WIN=[['left-half','Left half','Move the front window to the left half of this screen','snap tile window'],['right-half','Right half','Move the front window to the right half','snap tile window'],['top-half','Top half','Move the front window to the top half','snap tile window'],['bottom-half','Bottom half','Move the front window to the bottom half','snap tile window'],['top-left','Top left','Move the front window to the top-left corner','snap tile window quarter'],['top-right','Top right','Move the front window to the top-right corner','snap tile window quarter'],['bottom-left','Bottom left','Move the front window to the bottom-left corner','snap tile window quarter'],['bottom-right','Bottom right','Move the front window to the bottom-right corner','snap tile window quarter'],['center','Center','Center the front window on this screen','window middle'],['maximize','Maximize','Fill this screen with the front window','window full bigger'],['next-display','Next screen','Send the front window to the next display','window monitor move'],['previous-display','Previous screen','Send the front window to the previous display','window monitor move']];
const MB_SETTINGS=[['Trim copied text','Clipboard & snippets','clipboard','whitespace spaces'],['Panel opens on','Clipboard & snippets','clipboard','clipboard default filter'],['Open at login','General','general','startup'],['Hold this key','Dictation','dictation','speech to text option key'],['Window gap','Windows & desktops','windows','spacing pixels'],['Quick answers','Launcher','launcher','calculator uuid password']];
const MB_DROP=[['pdf_merge','Combine PDFs','Join the PDFs into one, in the order you choose'],['pdf_compress','Compress PDF','Smaller files for email'],['pdf_page_numbers','Add PDF Page Numbers','Numbers on every page'],['pdf_watermark','Watermark PDF','Text or an image on each page'],['pdf_protect','PDF AES-256 Protector','Lock with a password'],['pdf_text_extract','Extract PDF Text','Plain text from each file'],['pdf_compare','Compare PDFs','Show what changed between two versions'],['pdf_split','Extract PDF Pages','Takes 1 file · drop just one to use it',true],['pdf_editor','Edit, Annotate & Sign PDF','Takes 1 file · drop just one to use it',true]].filter(d=>BYID[d[0]]);
const mbHas=(hay,nq)=>nq.split(/\s+/).every(w=>norm(hay).includes(w));
const mbMoney=v=>v.toLocaleString('en-GB',{maximumFractionDigits:2,minimumFractionDigits:2});
function mbQuick(q){
  const lo=q.toLowerCase(), kw=(t,f)=>t.length>=3&&f.startsWith(t);
  if(lo==='guid'||kw(lo,'uuid')){ const u=uuid(); return [{k:'quick',v:u,t:u,s:'New UUID (v4) · Enter pastes, ⇧Enter copies',b:'Generated'},{k:'quick',v:u.replace(/-/g,''),t:u.replace(/-/g,''),s:'UUID without dashes',b:'Generated'}]; }
  const pm=/^([a-z]{2,8})(\s+(\d{1,3}))?$/.exec(lo);
  if(pm&&(pm[1]==='pw'||kw(pm[1],'password'))){ const n=pm[3]?+pm[3]:20; if(n<8||n>128) return []; const p=genPw(n); return [{k:'quick',v:p,t:p,s:`Strong password · ${n} characters · Enter pastes, ⇧Enter copies`,b:'Generated'}]; }
  const w=lo.split(/\s+/);
  if(['emi','loan','compound','invest'].includes(w[0])&&w.length>=4&&w.length<=5){
    const [P,r,y,mo=0]=w.slice(1).map(x=>parseFloat(x.replace(/[,y]/g,''))); if([P,r,y,mo].some(x=>!Number.isFinite(x))||P<=0||y<=0) return [];
    if(w[0]==='emi'||w[0]==='loan'){ if(w.length!==4) return []; const i=r/1200,n=y*12, e=i?P*i*Math.pow(1+i,n)/(Math.pow(1+i,n)-1):P/n, tot=e*n;
      return [{k:'quick',v:mbMoney(e),t:mbMoney(e),s:`Monthly EMI · total ${mbMoney(tot)}, interest ${mbMoney(tot-P)} · Enter pastes, ⇧Enter copies`,b:'Calculation'},{k:'quick',v:mbMoney(tot),t:mbMoney(tot),s:'Total repaid · Enter pastes, ⇧Enter copies',b:'Calculation'}]; }
    const i=r/1200,n=y*12; let bal=P; for(let k=0;k<n;k++) bal=bal*(1+i)+mo; const put=P+mo*n;
    return [{k:'quick',v:mbMoney(bal),t:mbMoney(bal),s:`Balance · put in ${mbMoney(put)}, earned ${mbMoney(bal-put)} · Enter pastes, ⇧Enter copies`,b:'Calculation'}];
  }
  const c=calcExpr(q); if(c!==null){ const v=c.toLocaleString('en-GB',{maximumFractionDigits:8}); return [{k:'quick',v,t:v,s:`${q} · Enter pastes, ⇧Enter copies`,b:'Calculation',calc:true}]; }
  return [];
}
function mbLauncherItems(q){
  const nq=norm(q), recent=id=>MB.recentL.indexOf(id);
  const apps=APPS.filter(a=>!q||mbHas(a[0],nq)).map(a=>({k:'app',id:'app:'+a[0],t:a[0],s:'Application',a}));
  const trash=[['open-trash','Open Trash','Show the Trash in Finder','bin deleted files'],['empty-trash','Empty Trash','Finder asks before erasing','bin delete erase permanently']].filter(c=>q&&mbHas(c.join(' '),nq)).map(c=>({k:'trash',id:'cmd:'+c[0],t:c[1],s:c[2],ic:'trash'}));
  const tools=(q?searchTools(q):st.recent.map(i=>BYID[i]).filter(Boolean)).slice(0,8).map(t=>({k:'tool',id:'tool:'+t.id,t:callOf(t),s:t.c+' · OfficeKit',tool:t}));
  const cmds=q?[
    ...MB_WIN.filter(w=>mbHas(w.slice(1).join(' '),nq)).map(w=>({k:'win',id:'cmd:'+w[0],t:w[1],s:w[2],ic:'window'})),
    ...MB_SETTINGS.filter(s=>mbHas(s.join(' ')+' setting',nq)).map(s=>({k:'set',id:'set:'+s[0],t:s[0],s:'Setting · '+s[1],ic:'gear',set:s[2]})),
    ...(mbHas('Start or stop meeting recording record meeting notes transcript toggle',nq)?[{k:'rec',id:'native:rec',t:'Start or stop meeting recording',s:'Records the microphone for meeting notes, or stops the recording in progress',ic:'dot'}]:[]),
    ...(mbHas('OfficeKit Quick controls control center switches settings toggle',nq)?[{k:'qc',id:'native:qc',t:'OfficeKit Quick controls',s:'Switch Speech, Desktop and menu bar tools on or off',ic:'sliders'}]:[]),
    ...(MB.qs.desk?MB.desks.map((d,i)=>({d,i})).filter(({d})=>!d.fs&&mbHas('go to desktop switch space '+d.n,nq)).map(({d,i})=>{const n=MB.desks.filter(x=>!x.fs).indexOf(d)+1; return {k:'desk',id:'desk:'+i,t:'Go to desktop: '+d.n,s:d.cur?'Current desktop':d.off?`Desktop ${n} · Shortcut off · Return opens Keyboard settings`:`Desktop ${n} · ⌃${n}`,ic:'apps',i};}):[])
  ]:[];
  const snips=MB_SNIPS.filter(s=>!q||mbHas(s[0]+' '+s[1],nq)).map(s=>({k:'snip',id:'snip:'+s[1],t:s[0],s:[s[1],s[2]].join(' · '),sn:s}));
  let list;
  if(lfilter==='Apps') list=[...apps,...trash];
  else if(lfilter==='Tools') list=[...tools,...cmds];
  else if(lfilter==='Snippets') list=snips;
  else list=q?[...apps.slice(0,4),...trash,...tools.slice(0,6),...cmds.slice(0,6),...snips.slice(0,3)]:[...apps.slice(0,3),...tools.slice(0,3),...snips.slice(0,2)];
  // Recent rows first, newest first; their subtitle says why they are up there.
  if(!q){ const extra=MB.recentL.map(id=>id.startsWith('cmd:')?MB_WIN.find(w=>'cmd:'+w[0]===id):null).filter(Boolean).map(w=>({k:'win',id:'cmd:'+w[0],t:w[1],s:w[2],ic:'window'}));
    if(lfilter==='All'||lfilter==='Tools') list=[...extra,...list.filter(it=>!extra.some(e=>e.id===it.id))]; }
  list.sort((a,b)=>{ const ra=recent(a.id), rb=recent(b.id); return (ra<0?99:ra)-(rb<0?99:rb); });
  list.forEach(it=>{ if(recent(it.id)>=0) it.recent=true; });
  return list;
}
function mbRow(it,n,q){
  const nk=n<=9?`⌘${n}`:'', sub=(it.recent?'Recent · ':'')+it.s;
  let well;
  if(it.k==='app') well=`<span class="well app" style="background:${it.a[1]}">${ico(it.a[2])}</span>`;
  else if(it.k==='tool'||it.k==='drop') well=`<span class="well">${ico(toolIcon(it.tool))}</span>`;
  else if(it.k==='snip') well=`<span class="well">${ico('snip')}</span>`;
  else if(it.k==='quick') well=`<span class="well">${ico(it.b==='Generated'?'key':'calc')}</span>`;
  else well=`<span class="well">${ico(it.ic||'apps')}</span>`;
  return `<button class="prow2${it.un?' mb-un':''}" data-pi="${n-1}">${well}<span class="tx"><b${it.k==='quick'?' class="mono"':''}>${esc(it.t)}</b><span>${esc(sub)}</span></span>${it.b?`<span class="g">${it.b}</span>`:''}<span class="nk">${nk}</span></button>`;
}
/* The launcher as the app draws it (src-tauri/macos-launcher.swift, macos-launcher-widgets.swift): two widgets, recents as
   tiles, results in groups, and what Return does in the footer. */
const LC={shown:['mac','next'],page:'',sel:-1,city:'',play:true,back:''};
const LC_NAME={mac:'This Mac',next:'Next event',play:'Now playing',weather:'Weather',clip:'Last copied',break:'Next break',disk:'Free space',record:'Meeting notes',memory:'Using the most memory'};
const LC_VERB={mac:'Open System stats',next:'Join the call',clip:'Paste it',break:'Open Ergonomics',disk:'Open Storage analyser',record:'Record a meeting',memory:'Open System stats'};
const lcFace=(k,big)=>`<span class="lc-m${big?' big':''}">${k==='battery'?mbBuddy(M.batt,M.battMood):OfficeKitMenuBar.face(k,mbwRead(k),'load')}${big?'':`<b>${k==='battery'?M.batt:Math.round(mbwRead(k).value||0)}%</b>`}</span>`;
const lcTwo=(b,s,act='')=>`<span class="lc-t"><b>${esc(b)}</b><small>${esc(s)}</small></span>${act?`<span class="lc-a">${act}</span>`:''}`;
const lcSky=(k,x=20)=>`<svg class="lc-sky" width="${x}" height="${x}" viewBox="0 0 24 24" aria-hidden="true">${k==='moon'?'<path d="M19.5 14.5A8 8 0 1 1 9.5 4.500a6.5 6.5 0 0 0 10 10z" fill="var(--accent)"/>':(k==='sun'?'<circle cx="16.5" cy="8" r="4.5" fill="#f59a23"/>':'')+`<path d="M7 18.500a4 4 0 1 1 .7-7.9 5.5 5.5 0 0 1 10.4 1.300A3.4 3.4 0 0 1 17.6 18.500z" fill="var(--lc-cloud)" transform="${k==='rain'?'translate(0 -3)':''}"/>${k==='rain'?'<path d="M8.5 18l-1 3M12.5 18l-1 3M16.5 18l-1 3" stroke="#59a8ff" stroke-width="1.8" stroke-linecap="round"/>':''}`}</svg>`;
function lcCard(k){
  if(k==='mac') return ['cpu','ram','ssd',...(M.batt!=null?['battery']:[])].map(x=>lcFace(x)).join('');
  if(k==='next') return `<span class="lc-day"><small>DEC</small>24</span>${lcTwo('Design review','in 12 min · 45 min','Join')}`;
  if(k==='play') return `<span class="lc-play">${ico(LC.play?'pause':'play')}</span>${lcTwo('Clair de Lune',LC.play?'Debussy · Music':'Paused · Music')}`;
  if(k==='weather') return LC.city?`<span class="lc-t"><span class="lc-big">11°${lcSky('cloud',24)}</span><small>${esc(LC.city)} · Cloudy</small></span>${[['5 PM','sun',12],['7 PM','rain',10],['9 PM','moon',8]].map(h=>`<span class="lc-h">${h[0]}${lcSky(h[1])}<b>${h[2]}°</b></span>`).join('')}`:lcTwo('Weather is off','Choose a city to turn it on','Choose');
  if(k==='clip') return lcTwo('Invoice 2041 total 1,240.5','From Safari, 2 min ago','Paste');
  if(k==='break') return `${lcTwo('Stand up in 18 min','Every 50 min')}<svg class="lc-ring" viewBox="0 0 34 34" aria-hidden="true"><circle cx="17" cy="17" r="14"/><circle cx="17" cy="17" r="14" pathLength="100" stroke-dasharray="36 100"/></svg>`;
  if(k==='disk') return lcTwo('281 GB free','20 GB to clean up')+lcFace('ssd',true);
  if(k==='record') return MB.rec?lcTwo('Recording a meeting','Notes follow when you stop','Stop'):lcTwo('Record a meeting','Notes are written on this Mac','Record');
  return lcTwo('Safari','2.4 GB of 18 GB')+lcFace('ram',true);
}
const lcShown=()=>LC.page==='pick'?Object.keys(LC_NAME):LC.page?[]:LC.shown;
function lcDraw(q){
  const L=$('#launcher'), on=LC.page||(!q&&lfilter==='All'&&LC.shown.length); let box=$('.lc-w',L);
  if(!on){ if(box) box.remove(); return; }
  if(!box){ $('#lrows').insertAdjacentHTML('beforebegin','<div class="lc-w"></div>'); box=$('.lc-w',L); }
  box.className='lc-w '+(LC.page||'show'); box.dataset.n=LC.shown.length;
  box.innerHTML=LC.page==='city'?'<div class="lc-ask"><b>Weather for which city?</b><span>macOS looks it up, and MET Norway gets its rough position for the forecast.</span></div>'
    :lcShown().map((k,i)=>`<div class="lc-z">${LC.page?`<span class="lc-cap">${k==='weather'?'Weather by MET Norway':LC_NAME[k]}${LC.shown.includes(k)?'<em>Showing</em>':''}</span>`:''}<button class="lc-k" data-lcw="${k}" aria-label="${LC_NAME[k]}"${LC.page?` aria-pressed="${LC.shown.includes(k)}"`:''} aria-selected="${i===LC.sel}">${lcCard(k)}</button></div>`).join('');
}
const lcVerb=it=>!it?'':it.k==='quick'?'Paste the answer':it.k==='snip'?`Paste ${it.t}`:it.k==='finder'?it.t:['win','rec','qc','desk'].includes(it.k)||it.k==='trash'?it.t:`Open ${it.t}`;
function lcFoot(){
  const k=lcShown()[LC.sel], key=(a,b)=>`<span><b>${a}</b>${b}</span>`;
  const left=LC.page==='city'?'Find the city':LC.page?(LC.shown.includes(k)?'Take out':'Show it'):k?(k==='play'?(LC.play?'Pause':'Play'):k==='weather'?(LC.city?'Change the city':'Choose a city'):LC_VERB[k]):lcVerb(panelItems[panelSel]);
  $('#launcher .foot').innerHTML=`<span class="lc-v">${left?`<b>↩</b>${esc(left)}`:''}</span>`+(LC.page==='city'?key('esc','Back'):LC.page?`<span>Two show at a time</span><span><b>⌘,</b><a class="link" data-lcpage="">Done</a></span>`
    :key('⇥','Next tab')+key('⌘1–9','Open')+(!$('#lq').value.trim()&&lfilter==='All'?'<span><b>⌘,</b><a class="link" data-lcpage="pick">Change widgets</a></span>':'')+key('esc','Close'));
}
function lcPage(p){ LC.page=p; LC.sel=p==='pick'?0:-1; $('#lq').value=''; panelRender('launcher'); $('#lq').focus(); }
function lcPress(k){
  if(LC.page==='pick'){ LC.shown=LC.shown.includes(k)?LC.shown.filter(x=>x!==k):[...LC.shown,k].slice(-2);
    if(k==='weather'&&!LC.city&&LC.shown.includes(k)){ LC.back='pick'; lcPage('city'); return; } lcDraw(''); lcFoot(); return; }
  if(k==='weather'){ LC.back=''; lcPage('city'); return; }
  if(k==='play'){ LC.play=!LC.play; lcDraw(''); lcFoot(); return; }
  closePanels();
  if(k==='next') toast('Joining Design review'); else if(k==='clip') toast('Pasted into Notes'); else if(k==='record'){ if(!canRun(BYID.clipboard_manager)){ activate({label:'Meeting Recorder',icon:'mic'}); return; } MB.rec=!MB.rec; toast(MB.rec?'Meeting recording has started on this Mac.':'Meeting recording stopped and saved.'); }
  else { winAway(false); openToolNav(k==='break'?'ergonomics':k==='disk'?'storage_analyzer':'system_resources'); }
}
function lcTile(it,i,row,q){
  const pic=it.k==='app'?`<span class="lc-app" style="background:${it.a[1]}">${ico(it.a[2])}</span>`:it.k==='tool'?nlArt(nlPic(it.tool.id)):it.k==='snip'?'<span class="art lc-aa">Aa</span>':`<span class="art">${ico(it.ic||'apps')}</span>`;
  const note=it.k==='app'?'App':it.k==='tool'?groupOf(it.tool):it.k==='snip'?(row?it.sn[1]:'Snippet'):row?it.s:'Command';
  const w=q?q.trim().split(/\s+/).filter(Boolean).map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')):[], name=w.length?it.t.split(new RegExp(`(${w.join('|')})`,'ig')).map((x,n)=>n%2?`<mark>${esc(x)}</mark>`:esc(x)).join(''):esc(it.t);
  return `<button class="${row?'lc-r':'lc-c'}" data-pi="${i}" role="option"><span class="lc-p">${pic}</span><b>${name}</b><small>${esc(note)}</small></button>`;
}
function lcRender(q){
  if(q&&LC.page==='pick') LC.page='';
  const L=$('#launcher'); $('#lq').placeholder=LC.page==='pick'?'Choose two widgets':LC.page?'Type your city':'What do you want to do?';
  L.classList.toggle('lc-paged',!!LC.page); if(!LC.page) LC.sel=-1;
  $('#lchips').innerHTML=LC.page?'':['All','Apps','Tools','Snippets'].map(f=>`<button aria-pressed="${f===lfilter}" data-lf="${f}">${f}</button>`).join('');
  lcDraw(q); panelItems=[]; panelSel=0;
  if(LC.page){ $('#lrows').innerHTML=''; lcFoot(); return; }
  const quick=q?mbQuick(q):[], items=mbLauncherItems(q), finder=!q&&lfilter==='All'?[{k:'finder',t:'Use 2 files selected in Finder',s:'PDF · 3.4 MB',ic:'folder'}]:[];
  let html='', n=0; const head=t=>`<div class="lc-g">${t}</div>`;
  const put=(list,draw)=>list.map(it=>{ panelItems.push(it); return draw(it,n++); }).join('');
  html+=put(quick,(it,i)=>i===0?`<button class="calcrow mb-calc" data-pi="0"><span class="ex${it.calc?'':' mb-sum'}">${it.calc?esc(q)+' =':esc(it.s.split(' · Enter')[0])}</span><span class="eq${it.calc?'':' mono'}">${esc(it.t)}</span></button>`:`<button class="lc-r" data-pi="${i}"><span class="lc-p"><span class="art">${ico('calc')}</span></span><b>${esc(it.t)}</b><small>${esc(it.s.split(' · Enter')[0])}</small></button>`);
  html+=put(finder,(it,i)=>`<button class="lc-r" data-pi="${i}"><span class="lc-p"><span class="art">${ico('folder')}</span></span><b>${it.t}</b><small>${it.s}</small></button>`);
  if(q) for(const [t,has] of [['Apps',it=>it.k==='app'],['Tools',it=>it.k==='tool'],['Mac',it=>!['app','tool','snip'].includes(it.k)],['Snippets',it=>it.k==='snip']]){ const list=items.filter(has); if(list.length) html+=head(t)+put(list,(it,i)=>lcTile(it,i,true,q)); }
  else if(items.length) html+=head(lfilter==='All'?'Recent':lfilter)+`<div class="lc-grid">${put(items.slice(0,lfilter==='All'?8:12),(it,i)=>lcTile(it,i))}</div>`;
  $('#lrows').innerHTML=html||`<div class="pnone">Nothing called “${esc(q)}”.</div>`;
  mbPutNotice('launcher'); panelMark();
}
/* Arrow keys go to the nearest item in that direction; up from the first row reaches the widgets. */
function lcMove(key){
  const cards=$$('.lc-k',$('#launcher')), rows=$$('[data-pi]',$('#lrows')), dx=key==='ArrowRight'?1:key==='ArrowLeft'?-1:0, dy=key==='ArrowDown'?1:key==='ArrowUp'?-1:0;
  const go=(list,i)=>{ if(dx) return Math.max(0,Math.min(list.length-1,i+dx)); const a=list[i].getBoundingClientRect(), far=list.map((b,j)=>[b.getBoundingClientRect(),j]).filter(([r])=>dy*(r.top-a.top)>4); if(!far.length) return -1;
    return far.sort(([p],[r])=>Math.abs(p.top-a.top)-Math.abs(r.top-a.top)||Math.abs(p.left-a.left)-Math.abs(r.left-a.left))[0][1]; };
  if(LC.sel>=0&&cards.length){ const to=go(cards,LC.sel); if(to<0){ if(LC.page||dy<0) return; LC.sel=-1; panelSel=0; } else LC.sel=to; cards.forEach((b,i)=>b.setAttribute('aria-selected',i===LC.sel)); panelMark(); return; }
  if(!rows.length) return; const to=go(rows,panelSel);
  if(to<0){ if(dy<0&&cards.length&&!LC.page){ LC.sel=panelSel>=2?1:0; LC.sel=Math.min(LC.sel,cards.length-1); cards[LC.sel].setAttribute('aria-selected','true'); panelMark(); } return; }
  panelSel=to; panelMark(); rows[to].scrollIntoView({block:'nearest'});
}
function panelRender(id){
  if(id==='launcher'){
    const q=$('#lq').value.trim(), L=$('#launcher');
    L.classList.toggle('mb-dropview',MB.drop); if(MB.drop) $('.lc-w',L)&&$('.lc-w',L).remove();
    if(MB.drop){
      $('#lq').placeholder='Filter tools'; $('#lchips').innerHTML=`<div class="mb-drophead"><a class="link" data-mback title="Back to the launcher (Esc)">Clear</a><span class="fic">${ico('pdf')}</span><span><b>Tools for these files</b><small>Q4 board pack.pdf, Appendix.pdf · PDF · 2 files · 3.4 MB</small></span></div>`;
      const nq=norm(q); panelItems=MB_DROP.filter(d=>!q||mbHas(d[1]+' '+d[2],nq)).map(d=>({k:'drop',id:d[0],t:d[1],s:d[2],tool:BYID[d[0]],un:!!d[3],b:'PDF & Documents'}));
      $('#lrows').innerHTML=panelItems.map((it,i)=>mbRow(it,i+1)).join('')||`<div class="pnone">No tool here takes these files.</div>`;
      $('#launcher .foot').innerHTML='<span><span class="kc">↩</span>open with these files</span><span><span class="kc">esc</span>back to the launcher</span>';
      panelSel=Math.max(0,panelItems.findIndex(x=>!x.un)); mbPutNotice('launcher'); panelMark(); return;
    }
    lcRender(q); return;
  } else if(id==='clip'){
    const F=['All','Text','Images','Links','Pinned','Dictation'], q=norm($('#cq').value.trim()), dict=cfilter==='Dictation';
    $('#cq').placeholder=dict?'Search dictation':'Search clipboard history';
    $('#cchips').innerHTML=F.map(f=>`<button aria-pressed="${f===cfilter}" data-cf="${f}">${f}</button>`).join('');
    const map={Text:'text',Images:'img',Links:'link',Dictation:'dict'};
    panelItems=CLIPS.map((c,i)=>({c,i})).filter(({c,i})=>!MB.gone.has('clip'+i)&&(cfilter==='All'?c[0]!=='dict':cfilter==='Pinned'?MB.pins.has(i):c[0]===map[cfilter])&&(!q||norm(c[1]).includes(q))).map(({c,i})=>({k:'clip',c,i}));
    const freeClip=!canRun(BYID.clipboard_manager); if(freeClip) panelItems=panelItems.slice(0,5);
    const paused=mbPausedUntil()&&MB.saved&&MB.saved.clip;
    if(MB.store!=='ready'){ panelItems=[]; $('#crows').innerHTML=`<div class="pnone">${MB.store==='notready'?'The local clipboard store is not ready yet.':'Clipboard history is starting. Try again in a moment.'}</div>`; $('#clip .foot').innerHTML='<span><span class="kc">esc</span>close</span>'; MB.large=false; panelSel=0; panelMark(); return; }
    $('#crows').innerHTML=(MB.clipPaused&&!paused?`<div class="mb-paused">${ico('pause')}Capture paused until you resume · saved clips stay</div>`:'')+(paused?`<div class="mb-paused">${ico('pause')}Capture paused until ${mbTime(new Date(mbPausedUntil()))}</div>`:'')+(panelItems.map((it,i)=>{const c=it.c, img=c[0]==='img';return `<button class="prow2" data-pi="${i}">${img?'<span class="thumbimg"></span>':`<span class="well">${ico(c[0]==='link'?'link':c[0]==='dict'?'mic':'text')}</span>`}<span class="tx"><b>${esc(img?'Image':c[1])}</b><span>${img?'1226 × 818 · ':''}${esc(c[2])}</span></span>${MB.pins.has(it.i)?`<span class="pin" aria-label="Pinned">${ico('star')}</span>`:''}<span class="g">${esc(c[3])}</span><span class="nk">${i<9?'⌘'+(i+1):''}</span></button>`}).join('')+(freeClip?`<div class="lockcard">${ico('lock')}<span>The free version keeps your last 5 clips. Full history, pins, search and snippets come with the full version.</span><a class="link acc" data-act="activate-clip">Activate</a></div>`:'')||'<div class="pnone">Nothing here yet.</div>');
    const imgs=panelItems.some(it=>it.c[0]==='img');
    $('#clip .foot').innerHTML=dict?'<span><span class="kc">↩</span>paste</span><span><span class="kc">⌘</span><span class="kc">1–9</span>paste row</span><span><span class="kc">⇥</span>filter</span><span><span class="kc">esc</span>close</span>'
      :`<span><span class="kc">↩</span>paste</span>${imgs?'<span><span class="kc">space</span>larger view</span>':''}<span><span class="kc">⌘</span><span class="kc">1–9</span>paste row</span><span><span class="kc">⇥</span>filter</span><span><span class="kc">⌘</span><span class="kc">P</span>pin</span><span><span class="kc">⌘</span><span class="kc">⌫</span>delete</span><span><span class="kc">esc</span>close</span>`;
    MB.large=false; $('#clip .mb-large')&&$('#clip .mb-large').remove();
  } else {
    const folders=['All',...new Set(MB_SNIPS.map(s=>s[2]))], q=norm($('#sq').value.trim());
    $('#sq').placeholder='Search snippets by name or keyword';
    $('#schips').innerHTML=folders.map(f=>`<button aria-pressed="${f===sfilter}" data-sf="${f}">${f}</button>`).join('');
    if(!canRun(BYID.clipboard_manager)){ $('#srows').innerHTML=`<div class="lockcard">${ico('lock')}<span>Snippets are part of the full version. Activate to insert your saved text by keyword in any app.</span><a class="link acc" data-act="activate-clip">Activate</a></div>`; panelItems=[]; return; }
    panelItems=MB_SNIPS.filter(s=>(sfilter==='All'||s[2]===sfilter)&&(!q||norm(s[0]+s[1]+s[3]).includes(q))).map(s=>({k:'snip',s}));
    $('#srows').innerHTML=(MB.access.accessibility?'':`<div class="mb-paused">${ico('info')}Allow App control so snippet keywords can expand in other apps.</div>`)+panelItems.map((it,i)=>`<button class="prow2" data-pi="${i}"><span class="well">${ico('snip')}</span><span class="tx"><b>${esc(it.s[0])}</b><span>${esc(it.s[3].split('\n')[0]).replace(/\{\{(\w+)\}\}/g,'<span class="mb-ph">$1</span>')}</span></span><span class="g mono">${esc(it.s[1])}</span><span class="g">${esc(it.s[2])}</span><span class="nk">${i<9?'⌘'+(i+1):''}</span></button>`).join('')||'<div class="pnone">No snippets match.</div>';
    $('#snip .foot').innerHTML='<span><span class="kc">↩</span>insert</span><span><span class="kc">⌘</span><span class="kc">1–9</span>insert row</span><span><span class="kc">⇥</span>folder</span><span><span class="kc">esc</span>close</span>';
  }
  panelSel=0; mbPutNotice(id); panelMark();
}
/* A paste that could not happen says why inside the panel, which stays open. */
function mbNotice(id,msg){ MB.notice[id]=msg; mbPutNotice(id); }
function mbPutNotice(id){ const P=$('#'+id); if(!P) return; const old=$('.mb-notice',P); if(old) old.remove(); const m=MB.notice[id]; if(!m) return;
  $('.rows',P).insertAdjacentHTML('afterbegin',`<div class="mb-paused mb-notice" role="alert">${ico('info')}<span>${esc(m)}</span></div>`); }
function mbPanelReview(id){
  const g=[{l:'App control',v:MB.access.accessibility?'y':'n',o:[['y','Allowed'],['n','Not allowed']],f:v=>{ MB.access.accessibility=v==='y'; MB.notice={}; panelRender(id); }},
    {l:'Paste',v:MB.paste,o:[['ok','Pastes'],['none','Nothing accepts it'],['fail','Can’t paste']],f:v=>{ MB.paste=v; MB.notice={}; panelRender(id); }}];
  if(id==='launcher') g.push({l:'OfficeKit',v:MB.starting?'start':'ready',o:[['ready','Ready'],['start','Still starting']],f:v=>{ MB.starting=v==='start'; }});
  if(id==='clip') g.push({l:'Store',v:MB.store,o:[['ready','Ready'],['notready','Not ready'],['starting','Starting']],f:v=>{ MB.store=v; panelRender('clip'); }},
    {l:'Capture',v:MB.clipPaused?'p':'on',o:[['on','On'],['p','Paused']],f:v=>{ MB.clipPaused=v==='p'; panelRender('clip'); }});
  if(id==='snip') g.push({l:'Snippet',v:MB.prep,o:[['ok','Inserts'],['fail','Can’t be prepared']],f:v=>{ MB.prep=v; }});
  poReview(g,SCENE_DESC[id==='launcher'?'launcher':id==='clip'?'clipboard':'snippets'][0]);
}
function openPanel(id){
  ['launcher','clip','snip'].forEach(p=>$('#'+p).classList.toggle('on',p===id)); closeQC(); $('#drawer').classList.remove('on');
  if(id==='clip') cfilter=MB.clipStart;
  if(id==='launcher'){ MB.drop=false; LC.page=''; }
  const q=$('#'+(id==='launcher'?'lq':id==='clip'?'cq':'sq')); q.value=''; MB.notice={}; panelRender(id); setTimeout(()=>q.focus(),30);
  setScene(id==='launcher'?'launcher':id==='clip'?'clipboard':'snippets'); mbPanelReview(id); countButtons();
}
function panelMark(){ const id=openPanelId(); if(!id) return; $$('[data-pi]',$('#'+id)).forEach(b=>b.setAttribute('aria-selected',+b.dataset.pi===panelSel&&!(id==='launcher'&&LC.sel>=0)));
  if(id==='clip') mbPreview(); if(id==='launcher'&&!MB.drop) lcFoot(); }
/* Clipboard: an image row shows its preview pane beside the list (list 58%). */
function mbPreview(){
  const P=$('#clip'), it=panelItems[panelSel], img=!!(it&&it.c&&it.c[0]==='img'); let pv=$('.mb-prev',P);
  P.classList.toggle('mb-prevon',img); if(!img){ if(pv) pv.remove(); return; }
  if(!pv){ P.insertAdjacentHTML('beforeend','<div class="mb-prev" aria-label="Preview"></div>'); pv=$('.mb-prev',P); }
  pv.innerHTML=`<span class="thumbimg"></span><p>1226 × 818 · PNG · 412 KB · copied in ${esc(it.c[2])}, ${esc(it.c[3])}</p>`;
}
function mbRecent(id){ MB.recentL=[id,...MB.recentL.filter(x=>x!==id)].slice(0,20); }
function panelGo(i,copy){
  const it=panelItems[i]; if(!it) return;
  const done=msg=>{ closePanels(); if(msg) toast(msg); }, pid=openPanelId();
  const paste=(msg,cp)=>{ if(cp) return done('Copied'); const n=mbPasteFail(); if(n) return mbNotice(pid,n); done(msg); };
  if(it.k==='quick'||it.k==='copy') return paste('Pasted into Notes',copy);
  if(MB.starting&&(it.k==='tool'||it.k==='drop'||it.k==='finder')) return mbNotice(pid,'OfficeKit is still starting. Try again in a moment.');
  if(it.k==='finder'){ MB.drop=true; $('#lq').value=''; panelRender('launcher'); return; }
  if(it.k==='drop'){ if(it.un){ toast(it.s); return; } done(); openToolNav(it.id); return; }
  if(it.id) mbRecent(it.id);
  if(it.k==='app') return done(`Opened ${it.a[0]}`);
  if(it.k==='trash') return done(it.id==='cmd:empty-trash'?'Finder is asking before erasing the Trash':'Opened the Trash in Finder');
  if(it.k==='win') return done(MB.qs.win?`Safari: ${it.t}`:'Turn on Window Manager in Quick controls to use window layouts.');
  if(it.k==='set'){ closePanels(); winAway(false); st.sset=it.set; navTo('settings'); return; }
  if(it.k==='rec'){ if(!canRun(BYID.clipboard_manager)){ closePanels(); activate({label:'Meeting Recorder',icon:'mic'}); return; } MB.rec=!MB.rec; return done(MB.rec?'Meeting recording has started on this Mac.':'Meeting recording stopped and saved.'); }
  if(it.k==='qc'){ closePanels(); qc(); growFrom($('#qc')); return; }
  if(it.k==='desk'){ const d=MB.desks[it.i]; if(d.off) return done('This desktop’s Switch to Desktop shortcut is off. Turn it on in Keyboard settings, which is opening.'); closePanels(); mbGoDesk(it.i); return; }
  if(it.k==='tool'){ done(); openToolNav(it.tool.id); return; }
  if(it.k==='clip') return paste('Pasted into Notes',copy);
  if(it.k==='snip'){
    if(MB.prep==='fail') return mbNotice(pid,'OfficeKit could not prepare that snippet.');
    const names=[...new Set((it.sn||it.s)[3].match(/\{\{(\w+)\}\}/g)||[])].map(x=>x.slice(2,-2)).filter(n=>!MB_BUILTIN.includes(n));
    const sn=it.sn||it.s;
    if(names.length){
      if(!openPanelId()||openPanelId()==='launcher'){ $('#launcher').classList.remove('on'); $('#snip').classList.add('on'); }
      $('#srows').innerHTML=`<div class="fillin" data-msnip="${esc(sn[1])}"><h3>Fill in snippet values</h3><p class="faint" style="font-size:12.5px;margin:2px 0 10px">${esc(sn[0])} · ${esc(sn[1])}</p><div class="fields two">${names.map(n=>`<div class="fld"><label>${n}</label><div class="input"><input data-fill="${n}"></div></div>`).join('')}</div><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn" data-act="snipcancel">Cancel</button><button class="btn primary" data-act="snipinsert">Insert</button></div></div>`;
      $('[data-fill]',$('#srows')).focus(); countButtons(); return;
    }
    paste(`Inserted “${sn[0]}”`);
  }
}
function mbPasteFail(){ return !MB.access.accessibility?'Allow App control so OfficeKit can paste into other apps. The item is on your clipboard.':MB.paste==='none'?'Nothing here accepts a paste. The item is on your clipboard.':MB.paste==='fail'?'OfficeKit could not paste. Try copying the item again.':''; }
// ACT is declared in main.js, after this file, so the override waits until the script has run.
setTimeout(()=>{ ACT.snipinsert=()=>{ const f=$('#srows [data-msnip]'), s=f&&MB_SNIPS.find(x=>x[1]===f.dataset.msnip), n=mbPasteFail(); if(n){ MB.notice.snip=n; mbPutNotice('snip'); return; } closePanels(); toast(`Inserted “${s?s[0]:'snippet'}”`); }; },0);

/* ── events: handled here first, so the shared handler in main.js does not also act ── */
document.addEventListener('click',e=>{
  const T=e.target, q=s=>T.closest(s); let el;
  const stop=()=>{ e.stopPropagation(); e.preventDefault(); };
  if(q('#qc')){
    if((el=q('[data-mq-pause]'))){ stop(); if(mbPausedUntil()){ mbResume(); MB.status='Your tools are back on.'; mbBarItems(); qc(); } else mbPause(); return; }
    if((el=q('[data-mq-open]'))){ stop(); closeQC(); winAway(false); st.sset=el.dataset.mqOpen; navTo('settings'); return; }
    if(q('[data-mq-rec]')&&!q('[data-mq-recl]')&&canRun(BYID.clipboard_manager)){ stop(); return; }
    if((el=q('[data-mq-recl]'))||(el=q('[data-mq-rec]'))){ stop(); if(!canRun(BYID.clipboard_manager)){ activate({label:'Meeting Recorder',icon:'mic'}); return; }
      (async()=>{ const start=!MB.rec; mbSay(start?'Starting the meeting recording…':'Stopping the meeting recording…'); if(start) await mbAllow('microphone'); await sleep(300); MB.rec=start; MB.status=start?'Meeting recording has started on this Mac.':'Meeting recording stopped and saved.'; qc(); })(); return; }
    if((el=q('[data-mq]'))){ stop(); mbToggle(el.dataset.mq); return; }
    if((el=q('[data-mstat]'))){ stop(); const k=el.dataset.mstat; MB.on[k]=!MB.on[k]; el.setAttribute('aria-pressed',MB.on[k]); const l=MB_STATS.find(s=>s[0]===k)[1]; mbSay(`${k==='sensors'?'Temperature':k==='ssd'?'Storage':l} in the menu bar is ${MB.on[k]?'on':'off'}.`); mbBarItems(); return; }
    if(q('[data-mq-hud]')){ e.stopPropagation(); return; }
  }
  if(q('#drawer')){
    if((el=q('[data-mtab]'))){ stop(); mbTab(+el.dataset.mtab); return; }
    if((el=q('[data-mquit]'))){ stop(); const a=el.dataset.mquit; if(!gate(`Quitting ${a}`,'power',()=>{})) { $('#drawer').classList.remove('on'); return; } MB.confirm=a; drawer(drawerKind,true); $('#drawer [data-mquit-yes]').focus(); return; }
    if(q('[data-mquit-no]')){ stop(); MB.confirm=null; MB.quitErr=null; drawer(drawerKind,true); return; }
    if((el=q('[data-mquit-yes]'))){ stop(); const a=el.dataset.mquitYes; MB.confirm=null; MB.closing=a; drawer(drawerKind,true);
      setTimeout(()=>{ MB.closing=null; if(MB.quitFail){ MB.confirm=a; MB.quitErr=a; if($('#drawer').classList.contains('on')) drawer(drawerKind,true); return; } MB.quitErr=null; MB.gone.add(a); if($('#drawer').classList.contains('on')) drawer(drawerKind,true); toast(`${a} quit`); setTimeout(()=>{ MB.gone.delete(a); },30000); },700); return; }
    if((el=q('[data-mrow]'))&&!q('.row-act')){ stop(); MB.sel=+el.dataset.mrow; drawer(drawerKind,true); return; }
    if(q('[data-mnet]')){ stop(); mbNetCheck(); return; }
    if((el=q('[data-msys]'))){ stop(); $('#drawer').classList.remove('on'); toast(el.dataset.msys==='Activity Monitor'?'Opened Activity Monitor':`Opened ${el.dataset.msys} settings`); return; }
    if((el=q('[data-mdcol]'))){ stop(); if(MB.deskFail==='color'){ const v=$('[data-mdname]').value; MB.deskErr='Could not save that color. Try again.'; drawer('desk',true); const inp=$('[data-mdname]'); inp.value=v; inp.focus(); return; } MB.deskErr=''; MB.desks[MB.editing].c=el.dataset.mdcol; const v=$('[data-mdname]').value; drawer('desk',true); const inp=$('[data-mdname]'); inp.value=v; inp.focus(); return; }
    if(q('.mb-dedit')){ e.stopPropagation(); return; }
    if((el=q('[data-mdgo]'))){ stop(); const i=+el.dataset.mdgo; if(!canRun(BYID.clipboard_manager)) return; mbGoDesk(i); return; }
    if((el=q('[data-mdn]'))){ stop(); const i=+el.dataset.mdn; clearTimeout(mbDeskClick); mbDeskClick=setTimeout(()=>{ const d=MB.desks[i]; if(!d.off) mbGoDesk(i); },260); return; }
    if(q('[data-mdreport]')){ stop(); $('#drawer').classList.remove('on'); toast('Help & feedback is opening with “Desktops unavailable on macOS 26.2” filled in'); return; }
    if(q('[data-mdnew]')){ stop(); if(MB.adding) return; if(!MB.access.accessibility){ toast('Allow App control so OfficeKit can add a desktop.'); return; } MB.adding=true; MB.deskErr=''; drawer('desk',true); setTimeout(()=>{ MB.adding=false; if(MB.deskFail==='new'){ MB.deskErr='Couldn’t add a desktop. Open Mission Control and press + at the top right.'; drawer('desk',true); return; } const n=MB.desks.filter(d=>!d.fs).length+1; const at=MB.desks.findIndex(d=>d.fs); const idx=at<0?MB.desks.length:at; MB.desks.splice(idx,0,{n:'Desktop '+n,c:MB_COLOURS[n%8]}); MB.newDesk=idx; drawer('desk',true); },700); return; }
    if(q('[data-mdbanner]')){ stop(); MB.banner=!MB.banner; drawer('desk',true); return; }
    if(q('[data-tool]')){ $('#drawer').classList.remove('on'); winAway(false); return; }
    e.stopPropagation(); return;
  }
  if((el=q('#launcher [data-lcpage]'))){ stop(); lcPage(el.dataset.lcpage); return; }
  if((el=q('#launcher [data-lcw]'))){ stop(); LC.sel=lcShown().indexOf(el.dataset.lcw); lcPress(el.dataset.lcw); return; }
  if(q('#launcher')&&q('[data-mback]')){ stop(); MB.drop=false; $('#lq').value=''; panelRender('launcher'); $('#lq').focus(); return; }
},true);
document.addEventListener('dblclick',e=>{
  const el=e.target.closest('#drawer [data-mdn]'); if(!el) return;
  clearTimeout(mbDeskClick); const i=+el.dataset.mdn; if(MB.desks[i].fs) return;
  MB.editing=i; MB.deskErr=''; drawer('desk',true); const inp=$('[data-mdname]'); inp.focus(); inp.select();
});
document.addEventListener('change',e=>{
  if(e.target.matches('[data-mq-hud]')){ MB.hud=e.target.value; mbSay('Speech Coach HUD position saved.'); }
});
document.addEventListener('keydown',e=>{
  const pid=openPanelId(), d=$('#drawer');
  if(d.classList.contains('on')){
    if(e.target.matches&&e.target.matches('[data-mdname]')){
      if(e.key==='Enter'){ e.preventDefault(); e.stopPropagation(); mbRenameSave(); return; }
      if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); MB.editing=null; MB.deskErr=''; drawer('desk',true); return; }
      return;
    }
    if(drawerKind!=='desk'){
      const m=mbModel(drawerKind), rows=(m&&m.rows&&!(MB.tab[drawerKind]||0))?m.rows.slice(0,6):[];
      if(e.key==='Escape'&&MB.confirm){ e.preventDefault(); e.stopPropagation(); MB.confirm=null; drawer(drawerKind,true); return; }
      if((e.key==='ArrowDown'||e.key==='ArrowUp')&&rows.length){ e.preventDefault(); e.stopPropagation(); MB.sel=MB.sel==null?(e.key==='ArrowDown'?0:rows.length-1):Math.max(0,Math.min(rows.length-1,MB.sel+(e.key==='ArrowDown'?1:-1))); drawer(drawerKind,true); return; }
      if((e.key==='Enter'||(e.metaKey&&e.key==='q'))&&MB.sel!=null&&rows[MB.sel]&&!MB.confirm){ e.preventDefault(); e.stopPropagation(); const a=rows[MB.sel].n; if(!gate(`Quitting ${a}`,'power',()=>{})){ d.classList.remove('on'); return; } MB.confirm=a; drawer(drawerKind,true); return; }
    }
  }
  if(pid==='launcher'){
    if(e.key==='Escape'&&MB.drop){ e.preventDefault(); e.stopPropagation(); MB.drop=false; $('#lq').value=''; panelRender('launcher'); return; }
    if(e.key==='Enter'&&e.shiftKey){ e.preventDefault(); e.stopPropagation(); panelGo(panelSel,true); return; }
    if(!MB.drop){ const own=()=>{ e.preventDefault(); e.stopPropagation(); }, typed=$('#lq').value;
      if(e.metaKey&&e.key===','){ own(); lcPage(LC.page?'':'pick'); return; }
      if(e.key==='Escape'&&LC.page){ own(); lcPage(LC.page==='city'?LC.back:''); return; }
      if(LC.page==='city'){ if(e.key==='Enter'){ own(); const c=typed.trim(); if(!c) return; LC.city=c[0].toUpperCase()+c.slice(1); lcPage(LC.back); } return; }
      if(e.key==='Enter'&&LC.sel>=0){ own(); lcPress(lcShown()[LC.sel]); return; }
      if(e.key==='ArrowDown'||e.key==='ArrowUp'||((e.key==='ArrowLeft'||e.key==='ArrowRight')&&!typed)){ own(); lcMove(e.key); return; }
      if(e.key==='Tab'){ own(); if(LC.page) return; const F=['All','Apps','Tools','Snippets']; lfilter=F[(F.indexOf(lfilter)+(e.shiftKey?3:1))%4]; panelRender('launcher'); return; } }
  }
  if(pid==='clip'&&!/INPUT/.test(document.activeElement.tagName)||pid==='clip'&&document.activeElement.id==='cq'){
    const it=panelItems[panelSel];
    if(e.code==='Space'&&(MB.large||(!$('#cq').value&&it&&it.c[0]==='img'))){ e.preventDefault(); e.stopPropagation();
      const P=$('#clip'); let L=$('.mb-large',P); if(L){ L.remove(); MB.large=false; return; }
      P.insertAdjacentHTML('beforeend',`<div class="mb-large" role="img" aria-label="Larger view of the selected image"><span class="thumbimg"></span><p>Image   1226 × 818   ${esc(it.c[2])}   ${esc(it.c[3])} ago</p></div>`); MB.large=true; return; }
    if(e.key==='Escape'&&MB.large){ e.preventDefault(); e.stopPropagation(); $('#clip .mb-large').remove(); MB.large=false; return; }
    if(e.metaKey&&e.key==='p'&&it&&it.c[0]==='img'){ e.preventDefault(); e.stopPropagation(); return; } // images and transcripts cannot be pinned
    if(e.metaKey&&e.key==='p'&&it&&cfilter!=='Dictation'){ e.preventDefault(); e.stopPropagation(); MB.pins.has(it.i)?MB.pins.delete(it.i):MB.pins.add(it.i); const s=panelSel; panelRender('clip'); panelSel=Math.min(s,panelItems.length-1); panelMark(); toast(MB.pins.has(it.i)?'Pinned':'Unpinned'); return; }
    if(e.metaKey&&e.key==='Backspace'&&it&&cfilter!=='Dictation'){ e.preventDefault(); e.stopPropagation(); MB.gone.add('clip'+it.i); const s=panelSel; panelRender('clip'); panelSel=Math.min(s,Math.max(0,panelItems.length-1)); panelMark(); toast('Deleted from history'); return; }
  }
},true);

mbBarItems();
/* Files dropped on the launcher list the tools that fit them (up to 30 regular files). */
(()=>{ const L=$('#launcher');
  L.addEventListener('dragover',e=>{ if(e.dataTransfer&&[...e.dataTransfer.types].includes('Files')){ e.preventDefault(); L.classList.add('mb-dropping'); } });
  L.addEventListener('dragleave',e=>{ if(!L.contains(e.relatedTarget)) L.classList.remove('mb-dropping'); });
  L.addEventListener('drop',e=>{ e.preventDefault(); L.classList.remove('mb-dropping');
    const items=[...(e.dataTransfer.items||[])], files=[...(e.dataTransfer.files||[])], names=files.map(f=>f.name);
    const msg=!files.length?'Drop at least one media file':files.length>30?'Drop at most 30 files at a time'
      :items.some(i=>i.webkitGetAsEntry&&i.webkitGetAsEntry()&&i.webkitGetAsEntry().isDirectory)?'Drop files only; folders and symbolic links are not supported'
      :new Set(names).size<names.length?'The same file was dropped more than once':'';
    if(msg){ mbNotice('launcher',msg); return; }
    MB.notice={}; MB.drop=true; $('#lq').value=''; panelRender('launcher'); $('#lq').focus(); });
})();

