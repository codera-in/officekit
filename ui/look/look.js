/* ── The new look (approved 2026-12-21): the top bar, Home, Files, Tools, the file choice, ⌘K and every tool's heading.
   The drawings, names and groups are ui/look/{pics,scenes,pages,catalog}.mjs. This file loads after the prototype's own
   and draws its pages; ui/wire/*.js still supplies the real tools, files, licence and readings behind the same hooks. ── */
const NL={PRICE:'$9.89',free:['loan_emi','units_convert','qr_generator','text_metrics','data_converter','time_zone_converter']};
const nlArt=id=>`<span class="art" aria-hidden="true">${PICS[id]?`<svg viewBox="0 0 120 76">${PICS[id]}</svg>`:ico(BYID[id]?toolIcon(BYID[id]):'dot')}</span>`;
/* The drawing for a tool: its own page's, or the page its name opens. */
const nlPic=id=>PICS[id]?id:PICS[FOLD[id]]?FOLD[id]:id;
const nlLock=t=>!needsKey(t)?'':`<svg class="i lk" viewBox="0 0 24 24" role="img" aria-label="Needs a key">${I.lock}</svg>`;

/* ── the top bar: the chosen tab's pill slides, and "Get a key" stays in reach while this Mac has none ── */
function tabGlide(){
  const n=$('.tabs'); if(!n) return; const b=$('.ni[aria-current=page]',n); n.classList.toggle('none',!b); if(!b||!b.offsetWidth) return;
  n.style.setProperty('--gx',b.offsetLeft+'px'); n.style.setProperty('--gw',b.offsetWidth+'px');
  if(!n.classList.contains('set')) requestAnimationFrame(()=>requestAnimationFrame(()=>n.classList.add('set')));
}
new ResizeObserver(()=>{ tabGlide(); sideGlide(); }).observe($('.tabs'));
/* Another tab: its page comes in from the side the pill moved towards. */
function pageIn(from,to){
  const all=['start','files','tools','activity','settings'], a=all.indexOf(TAB[from]), b=all.indexOf(TAB[to]), v=$('#v-'+to); if(RM.matches||a<0||b<0||a===b||!v) return;
  v.animate([{opacity:0,transform:`translateX(${a<b?28:-28}px)`},{opacity:1,transform:'none'}],{duration:340,easing:EASE_OUT});
}
function sideGlide(){
  const s=$('#v-tools .side'), m=s&&$('.mk',s), b=s&&$('[aria-current=page]',s); if(!m) return; m.hidden=!b; if(!b||!b.offsetHeight) return;
  const y=b.getBoundingClientRect().top-s.getBoundingClientRect().top+s.scrollTop;
  m.style.height=b.offsetHeight+'px'; m.style.transform=`translateY(${y}px)`;
  if(!m.classList.contains('set')) requestAnimationFrame(()=>requestAnimationFrame(()=>m.classList.add('set')));
}
function nlKey(){ const k=$('#getkey'); if(k) k.hidden=unlocked()||st.lic==='checking'||st.view==='start'||st.view==='activate'; }

/* ── Home ── */
const homeTile=(p,name,sub,cat)=>`<button class="nl-tile" data-home-cat="${esc(cat)}"><span><b>${name}</b>${sub}</span>${p==='disk'?`<span class="fig big" id="hm-disk">${homeDisk()}</span>`:OfficeKitLook.pic[p]}</button>`;
function homeDisk(){
  const d=M.disk, free='free' in d?d.free:d.tot-d.sys-d.apps-d.docs-d.other; if(free==null||!d.tot) return '<b>—</b>reading this Mac';
  return `<b>${Math.round(d.tot)-Math.round(free)} GB</b>used of ${Math.round(d.tot)} GB<i class="meter"><i style="width:${Math.max(0,Math.min(100,(d.tot-free)/d.tot*100)).toFixed(1)}%"></i></i>`;
}
const homeTiles=()=>`<div class="nl-tiles">${homeTile('talk','Speak, get text','Dictate or add a recording','Audio & video')}${homeTile('shot','Mark up a screenshot','Capture, blur, point','Images')}${homeTile('sum','Work something out','Loans, tax, dates','Money & numbers')}${homeTile('text','Tidy text or a table','Clean, sort, convert','Text & tables')}${homeTile('disk','Look after this Mac','Free up space','Files & storage')}</div>`;
const nlRow=(id,star)=>`<div class="ok-tw"><button class="tl nl-fav" data-tool="${id}">${nlArt(nlPic(id))}<b>${esc(callOf(BYID[id]))}${nlLock(BYID[id])}</b></button>${star?nlStar(id):''}</div>`;
const nlStar=id=>{ const on=st.favs.includes(id); return `<span class="ok-star" role="button" tabindex="0" data-ok-star="${id}" aria-pressed="${on}" aria-label="${on?'Remove from':'Add to'} favorites">${ico('star')}</span>`; };
const fan=(...k)=>`<div class="fan" aria-hidden="true">${k.map(OfficeKitLook.page).join('')}</div>`;
/* Without a key: five jobs to try on samples by dragging, then the key, then what is free. */
function homeSell(){
  const S=OfficeKitLook.SCENES, on=st.hmPick||0, buy=!(PG.lic&&PG.lic.noBuy);
  return `<section class="nl-hero"><div class="nl-wrap"><div class="pitch"><h1><span>${TOOLS_SAID}</span><span>Zero uploads.</span></h1><p class="lead">Everything runs on your Mac.</p><div class="picks" role="tablist" aria-label="Try it on a sample">${S.map(([n,d],i)=>`<button role="tab" aria-selected="${i===on}" data-hm-pick="${i}"><b>${n}</b><span>${d}</span></button>`).join('')}</div><a class="link more" data-nav="tools">See all the tools</a>
    <div class="deal">${buy?`<button class="btn buy" data-act="buy">Buy for ${NL.PRICE}</button>`:''}<button class="btn have" data-act="activate">I have a key</button></div>${buy?'<p>Every tool and every update, for one Mac.<br>One payment. Full refund within 14 days.</p>':'<p>Use the email you bought with and your key.</p>'}</div>
    <div class="play" id="play"><div class="ps">${S.map(([n,,a,b],i)=>`<div class="sc" data-sc="${i}"${i===on?'':' hidden'}><div class="ly">${a}<p class="tag">Before (sample)</p></div><div class="ly aft">${b}<p class="tag">After</p></div></div>`).join('')}</div><div class="cut" aria-hidden="true"><span>${ico('chevl')}${ico('chev')}</span><em>Drag to compare</em></div><input type="range" min="0" max="100" value="100" step="0.1" aria-label="Before and after"></div></div></section>`;
}
const homeFree=()=>`<section class="nl-give"><h2>Free, ready now<a class="link" data-nav="tools">More free tools</a></h2><div>${NL.free.filter(id=>BYID[id]&&isFree(BYID[id])).map(id=>`<button class="tl" data-tool="${id}">${nlArt(id)}<b>${esc(callOf(BYID[id]))}</b></button>`).join('')}</div></section>`;
/* Weather for the Home opening (approved mock weather-hero-background, 2026-12-26). The tone comes from the
   Weather widget's SF Symbol name, so the mapping is the widget's own sky(): a fog, a moon or star, rain or snow,
   a sun, and cloud otherwise. */
/* Settings › General › Home background. Off unless the person picked Weather. */
function homeWeatherOn(){ try{ return localStorage.getItem('officekit.home.weather')==='on'; }catch(_){ return false; } }
const HOME_WX={sun:{bg:'oklch(84% .17 95)',ink:'#17171b'},cloud:{bg:'oklch(76% .11 230)',ink:'#17171b'},rain:{bg:'oklch(44% .03 250)',ink:'#fff'},night:{bg:'oklch(30% .08 277)',ink:'#fff'},fog:{bg:'oklch(84% .01 250)',ink:'#17171b'}};
/* The words shown beside the temperature come from the symbol itself, so snow is not called rain and partly cloudy is not called clear. */
function homeWeatherLabel(sky){
  const s=String(sky||'');
  if(s.includes('fog'))return 'Fog';
  if(s.includes('bolt'))return 'Thunder';
  if(s.includes('sleet'))return 'Sleet';
  if(s.includes('snow'))return 'Snow';
  if(s.includes('drizzle'))return 'Light rain';
  if(s.includes('rain'))return 'Rain';
  if(s.includes('stars'))return 'Clear';
  if(s.includes('moon')||s.includes('cloud.sun'))return 'Partly cloudy';
  if(s.includes('sun.max'))return 'Sunny';
  return 'Cloudy';
}
function homeWeatherTone(sky){
  const s=String(sky||'');
  if(s.includes('fog'))return 'fog';
  if(/moon|stars/.test(s))return 'night';
  if(/rain|drizzle|sleet|snow|bolt/.test(s))return 'rain';
  if(s.includes('sun.max'))return 'sun';
  return 'cloud';
}
const HOME_WX_GLYPH={sun:'<circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.3 3.3l1.1 1.1M11.6 11.6l1.1 1.1M3.3 12.7l1.1-1.1M11.6 4.4l1.1-1.1"/>',cloud:'<path d="M4.5 12h7a2.5 2.5 0 0 0 0-5 3.5 3.5 0 0 0-6.7 1A2 2 0 0 0 4.5 12z"/>',rain:'<path d="M4.5 10h7a2.5 2.5 0 0 0 0-5 3.5 3.5 0 0 0-6.7 1A2 2 0 0 0 4.5 10z"/><path d="M5 12.5l-.5 2M8 12.5l-.5 2M11 12.5l-.5 2"/>',fog:'<path d="M3 6h10M3 9h10M3 12h10"/>',night:'<path d="M11 3a5 5 0 1 0 2 9 4 4 0 0 1-2-9z"/>'};
// The one place that decides whether there is weather to show: the banner and the title bar both ask it.
const homeWeatherShown=wx=>!!(wx&&wx.state==='ready'&&Number.isFinite(wx.celsius));
function homeWeatherHTML(wx){
  if(!homeWeatherShown(wx))return {cls:'',style:'',line:''};
  // The unit comes with the reading (Settings › General › Temperature), so Home shows what the widget shows.
  // Halves round away from zero, as the widget's Swift `rounded()` does, so −0.5 °C is −1° on both. A −0 prints as "0".
  const deg=wx.fahrenheit===true?wx.celsius*9/5+32:wx.celsius, temp=Math.sign(deg)*Math.round(Math.abs(deg));
  const tone=homeWeatherTone(wx.sky), t=HOME_WX[tone], label=homeWeatherLabel(wx.sky);
  return {cls:' wx',style:` style="--wx:${t.bg};--wx-ink:${t.ink}"`,line:`<p class="nl-wx" aria-label="${label}, ${temp} degrees"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${HOME_WX_GLYPH[tone]}</svg>${temp}° ${label}</p>`};
}
/* The title bar takes the banner's weather colour on Home, so the top of the window is one colour (owner, 2026-12-29,
   review/weather-title-bar). Without a reading, or with Home background off, Home keeps its indigo bar. */
function homeBarTint(wx){
  const win=$('#win'); if(!win)return;
  const on=homeWeatherShown(wx), t=on?HOME_WX[homeWeatherTone(wx.sky)]:null, key=t?t.bg:'';
  // The banner changes colour at once, so when the reading arrives, changes or goes the bar does too (no fade).
  const bar=win.querySelector&&win.querySelector('.tbar');
  // Only the latest change brings the fade back: an earlier one's frames must not end a newer one's (CodeRabbit on #129).
  if(bar&&(win.dataset.wx||'')!==key&&typeof requestAnimationFrame==='function'){ const turn=bar._wxTurn=(bar._wxTurn||0)+1; bar.style.transition='none';
    requestAnimationFrame(()=>requestAnimationFrame(()=>{ if(bar._wxTurn===turn) bar.style.transition=''; })); }
  win.dataset.wx=key;
  win.classList.toggle('wx-on',on);
  if(t){ win.style.setProperty('--wx',t.bg); win.style.setProperty('--wx-ink',t.ink); }
  else { win.style.removeProperty('--wx'); win.style.removeProperty('--wx-ink'); }
}
const homeHub=(first,wx)=>{ const w=homeWeatherHTML(wx); return `<section class="nl-hub${w.cls}"${w.style}><div class="nl-wrap"><div class="nl-ask">${w.line}<h1>${first?'You’re in. What’s first?':'What do you want to do?'}</h1><button data-ok-pal>${ico('search')}<span>Try “make smaller”, “loan” or “days between”</span><kbd>⌘K</kbd></button></div>
  <div class="nl-put" id="tray">${fan('sign','photo','chart')}<div><h2>Drop a file anywhere</h2><p>PDFs, photos, recordings, spreadsheets</p><button class="btn" data-act="choose">Choose files…</button></div></div></div></section>`; };
const homeBegin=()=>`<section class="nl-begin"><h2>Three things to set up, when you like</h2><div>${[['shield','Allow what you’ll use','Microphone for speech, Screen Recording for screenshots. Skip any of them.','Look at permissions','permissions'],['keyboard','Pick your shortcuts','Open the launcher, clipboard history and window layouts from any app.','Choose shortcuts','launcher'],['mic','Download a speech model','Once. After that, speech to text works offline.','Choose a model','dictation']].map(([i,a,b,c,s])=>`<div>${ico(i)}<b>${a}</b><p>${b}</p><a class="link acc" data-act="gotoset" data-s="${s}">${c}</a></div>`).join('')}</div></section>`;
function homeLow(first){
  const pick=homePick(), favs=st.favs.filter(id=>BYID[id]), sug=HOME_SUGGEST.filter(id=>BYID[id]);
  return `${first&&!st.setupDone?homeBegin():''}<div class="nl-low${pick?'':' one'}">${pick?`<section><h2>Carry on<a class="link" data-nav="history">Saved results</a></h2><div id="home-pick">${pick}</div></section>`:''}
    ${favs.length?`<section class="nl-favs"><h2>Favorites<a class="link" data-nav-fav>All ${favs.length>6?favs.length+' ':''}favorites</a></h2><div>${favs.slice(0,6).map(id=>nlRow(id)).join('')}</div></section>`
    :sug.length?`<section class="nl-favs sug"><h2>Star a few, and they stay here</h2><div>${sug.map(id=>nlRow(id,true)).join('')}</div></section>`:''}</div>`;
}
/* Asks the app for the Weather widget's last reading: at most once a minute, and again every 5 s while it is still
   waiting for its first card (12 tries at most, so a Mac without a forecast stops asking). */
function homeWeatherFetch(){
  const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
  if(!homeWeatherOn()){ st.homeWx=null; return; }
  if(!invoke||st.homeWxBusy||Date.now()-(st.homeWxAt||0)<60000)return;
  st.homeWxBusy=1; st.homeWxAt=Date.now();
  // A reply that was asked for during an earlier visit to Home (the city may have changed since) is dropped.
  const visit=st.homeWxVisit||0;
  Promise.resolve().then(()=>invoke('home_weather',{})).then(w=>{
    if(visit!==(st.homeWxVisit||0))return;
    st.homeWxBusy=0;
    const before=JSON.stringify(st.homeWx||null);
    st.homeWx=w||null;
    if(w&&w.state==='waiting'&&(st.homeWxTries=(st.homeWxTries||0)+1)<12){ st.homeWxAt=0; setTimeout(homeWeatherFetch,5000); }
    // Only Home is redrawn: renderStart clears the Files and tool pages, so a reading that arrives elsewhere is only stored.
    if(JSON.stringify(st.homeWx)!==before&&st.view==='start')renderStart();
  }).catch(()=>{ if(visit===(st.homeWxVisit||0)) st.homeWxBusy=0; });
}
/* Coming back to Home from another page asks for the reading again, and drops the one kept from before: a city
   changed in the meantime must not show its old temperature and tint for the rest of the minute. Until the new
   reading arrives, the hero is drawn without the tint. */
const show_wx=show; show=function(view){ const from=st.view; show_wx(view); if(view==='start'&&from!==view){ st.homeWxVisit=(st.homeWxVisit||0)+1; st.homeWxBusy=0; st.homeWxAt=0; st.homeWx=null; } };
function renderStart(){
  const v=$('#v-start'), free=!unlocked()&&st.lic!=='checking', first=st.homeNew=!!st.homeNew||homeNew();
  if(!free)homeWeatherFetch();
  const top=free?homeSell():homeHub(first,st.homeWx), low=`${free?homeFree():homeTiles()+homeLow(first)}${macDash()}`;
  homeBarTint(free?null:st.homeWx);
  /* The opening stays as it is while only the lists under it change, so the sample keeps its place under the hand. */
  let a=$('.nl-top',v), b=$('.nl-body',v);
  if(!a){ v.innerHTML='<div class="nl-top"></div><div class="nl-body"></div>'; [a,b]=v.children; }
  $('#v-files').innerHTML='';
  if(a._html!==top){ a.innerHTML=top; a._html=top; if(free){ play.start(); jobsTour.start(); } }
  b.innerHTML=low; homeK=homeKey(); paintDash();
}
const paintDash_nl=paintDash; paintDash=function(){ paintDash_nl(); const e=$('#hm-disk'), h=e&&homeDisk(); if(e&&e._h!==h){ e.innerHTML=h; e._h=h; } };
/* Before and after: the line follows the hand on a damped spring, and picking a job sweeps it across once. */
const play=(()=>{
  let box=null,v=100,goal=100,vel=0,last=0,loop=0,held=false,t=0,lx=0,lt=0,speed=0;
  const at=n=>{ if(!box) return; $('.cut',box).style.transform=`translate3d(${box.clientWidth*n/100}px,0,0)`; $$('.aft',box).forEach(a=>{ if(!a.parentNode.hidden) a.style.clipPath=`inset(0 0 0 ${n}%)`; }); };
  const step=now=>{ const dt=Math.min(.032,(now-last)/1000||.016), k=held?900:box.classList.contains('used')?170:34, c=2*Math.sqrt(k); last=now;
    for(let i=0;i<4;i++){ vel+=(k*(goal-v)-c*vel)*dt/4; v+=vel*dt/4; } v=Math.max(0,Math.min(100,v));
    if(Math.abs(goal-v)<.02&&Math.abs(vel)<.05){ v=goal; vel=0; loop=0; at(v); return; } at(v); loop=requestAnimationFrame(step); };
  const run=()=>{ if(RM.matches){ v=goal; vel=0; at(v); return; } if(!loop){ last=performance.now(); loop=requestAnimationFrame(step); } };
  const sweep=()=>{ if(!box) return; box.classList.remove('used'); held=false; v=100; vel=0; at(100); goal=+OfficeKitLook.SCENES[st.hmPick||0][4]; $('input',box).value=goal; clearTimeout(t); t=setTimeout(run,RM.matches?0:260); };
  const fit=()=>{ if(!box) return; box.style.setProperty('--z',box.clientWidth/752); at(v); };
  const ro=new ResizeObserver(fit), where=e=>{ const r=box.getBoundingClientRect(); return Math.max(0,Math.min(100,(e.clientX-r.left)/r.width*100)); };
  function start(){
    box=$('#play'); if(!box) return; const line=$('input',box);
    ro.disconnect(); ro.observe(box); fit(); sweep();
    box.addEventListener('pointerdown',e=>{ if(e.button) return; clearTimeout(t); box.setPointerCapture(e.pointerId); box.classList.add('used','held'); held=true; goal=lx=where(e); lt=e.timeStamp; speed=0; run(); line.focus({preventScroll:true}); e.preventDefault(); });
    box.addEventListener('pointermove',e=>{ if(!held) return; const x=where(e), dt=e.timeStamp-lt; if(dt>0){ speed=.6*speed+.4*(x-lx)/dt; lx=x; lt=e.timeStamp; } goal=x; run(); });
    const go=e=>{ if(!held) return; held=false; box.classList.remove('held'); if(e.timeStamp-lt<60) goal=Math.max(0,Math.min(100,goal+speed*45)); line.value=goal; run(); };
    box.addEventListener('pointerup',go); box.addEventListener('pointercancel',go);
    line.addEventListener('input',()=>{ box.classList.add('used'); goal=+line.value; run(); });
  }
  return {start,sweep};
})();
/* Left alone, Home shows each of the five jobs once. It waits while the pointer is over it, and the first press ends it. */
const jobsTour=(()=>{
  let left=0;
  const end=()=>{ left=0; const h=$('.nl-hero'); if(h) h.classList.remove('tour'); };
  document.addEventListener('animationend',e=>{ if(e.animationName!=='hm-tour'||!left) return; if(!--left) end(); homePickJob(((st.hmPick||0)+1)%OfficeKitLook.SCENES.length); });
  for(const ev of ['pointerdown','keydown']) document.addEventListener(ev,e=>{ if(e.target.closest&&e.target.closest('.nl-hero')) end(); },true);
  return {start(){ const h=$('.nl-hero'); if(!h||RM.matches||st.hmTour) return; st.hmTour=true; left=OfficeKitLook.SCENES.length; h.classList.add('tour'); }};
})();
function homePickJob(i){ st.hmPick=i; $$('[data-hm-pick]').forEach(b=>b.setAttribute('aria-selected',+b.dataset.hmPick===i)); $$('#play .sc').forEach(x=>{ x.hidden=+x.dataset.sc!==i; });
  const a=$('#v-start .nl-top'); if(a) a._html=homeSell(); play.sweep(); }
document.addEventListener('click',e=>{ const q=s=>e.target.closest&&e.target.closest(s); let el;
  if((el=q('[data-hm-pick]'))){ homePickJob(+el.dataset.hmPick); return; }
  if((el=q('[data-home-cat]'))){ openCat(el.dataset.homeCat); return; } });
document.addEventListener('keydown',e=>{ const b=e.target.closest&&e.target.closest('[data-hm-pick]'); if(!b||!['ArrowDown','ArrowUp'].includes(e.key)) return; e.preventDefault();
  const all=$$('[data-hm-pick]'), n=all[(all.indexOf(b)+(e.key==='ArrowDown'?1:all.length-1))%all.length]; n.focus(); homePickJob(+n.dataset.hmPick); });

/* ── Files: drop first, or start with a task ── */
function renderFiles(){
  const free=!unlocked(), tasks=TASKS.filter(t=>BYID[t[0]]), recent=homeDone().filter(x=>!x.hist).slice(0,3);
  $('#v-start').innerHTML='';
  $('#v-files').innerHTML=`<div class="nl-two"><section class="stage nl-drop" id="tray">${`<div class="fan big" aria-hidden="true">${['sign','photo','chart','cover'].map(OfficeKitLook.page).join('')}</div>`}<h1>Drop a file here</h1><p>You’ll see what you can do with it. Nothing is uploaded.</p><button class="btn primary" data-act="choose">Choose files…</button>${free?'<p class="small">Working on files needs a key. Open any task to look first.</p>':'<p class="small">Or press <span class="kc">⌘</span> <span class="kc">O</span></p>'}</section>
    <aside class="nl-do"><h3>Or start with a task</h3><p>Then add your file</p>${tasks.map(([id,,label,sub])=>`<button class="tl" data-tool="${id}">${nlArt(id)}<span><b>${esc(label)}${nlLock(BYID[id])}</b>${esc(sub)}</span></button>`).join('')}<a class="link acc" data-nav="tools">All tools</a>${recent.length?`<div class="again"><h4>Recent</h4>${recent.map(x=>`<button class="t" data-tool="${x.id}"><b>${esc(x.t)}</b><span>${esc(x.m||x.w||'')}</span></button>`).join('')}</div>`:''}</aside></div>`;
}

/* ── Tools: one group at a time, a drawing for each tool ── */
const curCat=()=>{ const g=$$('#nav [data-cat]').map(b=>b.dataset.cat), all=g.length?g:catGroups(); return all.includes(st.cat)?st.cat:(!unlocked()&&all.includes('Text & tables')?'Text & tables':all[0]); };
/* A group's jobs. A tool the catalogue has and the lists don't falls into "More"; one that only opens another page is
   left to search, unless this build doesn't have that page. */
function groupJobs(c){
  const jobs=new Map();
  PAGES.filter(p=>p.group===c&&BYID[p.id]).forEach(p=>jobs.set(p.job,[...(jobs.get(p.job)||[]),p.id]));
  const rest=TOOLS.filter(t=>!PAGE[t.id]&&groupOf(t)===c&&!(FOLD[t.id]&&BYID[FOLD[t.id]])).map(t=>t.id);
  if(rest.length) jobs.set(jobs.size?'More':'',rest);
  return [...jobs];
}
const whatOf=t=>OfficeKitLook.WHAT[t.id]||t.d;
// A tool with no page of its own, whose press opens a Settings page (the launcher), says so on its tile, as 1.0.190's
// catalogue did: the press leaves Tools.
const toSettings=id=>{ const s=SPECS[id]; return !!s&&s.custom==='launcher'; };
function toolCard(id,o={}){
  const t=BYID[id]; if(!t) return ''; const name=o.full?callOf(t):nameOf(t);
  return `<div class="ok-tw nl-tw"${o.fav?` data-ok-fav="${id}"`:''} style="--i:${Math.min(o.i||0,16)}"><button class="tl nl-tc" data-tool="${id}">${nlArt(nlPic(id))}<span class="nm"><b>${esc(name)}${o.plain?'':nlLock(t)}</b><span>${toSettings(id)?'Mac feature · opens in Settings':esc(whatOf(t))}</span></span></button>${nlStar(id)}</div>`;
}
/* The groups share rows so that every row is full from edge to edge, whatever the window's width: groups keep their order,
   and of all the splits the one whose cards are most alike, and near 270 px, wins. A group too long for one row takes as many as it needs. */
function jobsLay(){
  const box=$('#wall .nl-jobs:not(.list)'); if(!box) return; const all=$$('.nl-job',box), W=box.clientWidth, G=18; if(!all.length||!W) return;
  const n=all.map(j=>$$('.nl-tc',j).length), max=Math.max(1,Math.floor((W+G)/(170+G))), wide=c=>(W-(c-1)*G)/c, off=(a,b)=>Math.log(a/b)**2;
  const split=aim=>{ const best=[{cost:0,rows:[]}];
    for(let i=1;i<=n.length;i++) for(let j=i-1,sum=0;j>=0;j--){
      sum+=n[j]; const solo=j===i-1; if(!solo&&sum>max) break;
      for(const c of solo&&sum>max?Array.from({length:max},(_,k)=>k+1):[sum]){
        const cost=best[j].cost+off(wide(c),aim)+(Math.ceil(sum/c)*c-sum)/c;
        if(!best[i]||cost<best[i].cost) best[i]={cost,rows:[...best[j].rows,[j,i,c]]}; } }
    return {rows:best[n.length].rows,cost:best[n.length].cost/best[n.length].rows.length+.5*off(aim,270)}; };
  const rows=[180,200,220,240,260,280,300,330,360,400,440].map(split).sort((a,b)=>a.cost-b.cost)[0].rows, key=rows.join('|'); if(box._rows===key) return; box._rows=key;
  box.replaceChildren(...rows.map(([a,b,c])=>{ const r=document.createElement('div'); r.className=rows.length>1&&c<3&&wide(c)>340?'nl-row flat':'nl-row'; if(rows.length<2&&c<3) r.style.maxWidth=`${c*560}px`;
    all.slice(a,b).forEach((s,i)=>{ const k=b-a>1?n[a+i]:c; s.style.flex=`${k} 1 ${(k-1)*G}px`; $('.tcs',s).style.gridTemplateColumns=`repeat(${k},minmax(0,1fr))`; }); r.append(...all.slice(a,b)); return r; }));
}
new ResizeObserver(jobsLay).observe($('#wall'));
function renderAll(){
  const w=$('#wall'), list=(st.tview||'Grid')==='List', q=(st.tq||'').trim(), favs=st.favs.filter(id=>BYID[id]);
  let mode=st.tchip||'All'; if(!['All','Favorites','Recent'].includes(mode)) mode='All';
  const c=curCat(), grid=(ids,o={})=>`<div class="tcs${list?' list':''}"${o.fav?' data-ok-favs':''}>${ids.map((id,i)=>toolCard(id,{...o,i})).join('')}</div>`;
  // The filter narrows what this page shows; the search in the top bar (⌘K) is the one that looks everywhere.
  const words=norm(q).split(/\s+/).filter(Boolean), hit=id=>{ const t=BYID[id], hay=norm(`${nameOf(t)} ${callOf(t)} ${t.full||t.n} ${t.d} ${whatOf(t)} ${OfficeKitLook.SAY[id]||''}`); return words.every(x=>hay.includes(x)); };
  const title=mode==='All'?c:mode, everywhere=text=>`<a class="link acc" data-ok-pal="${esc(q)}">${text}</a>`;
  let sub='', body='', all=0, shown=0; const keep=ids=>{ const on=ids.filter(hit); all+=ids.length; shown+=on.length; return on; };
  if(mode==='Favorites'){ const on=keep(favs); sub=favs.length?'Drag a tool, or press ⌥← ⌥→, to change the order':'';
    body=favs.length?grid(on,{fav:!q,full:1}):'<p class="muted ok-empty">Star a tool to keep it here and on Home.</p>';
  } else if(mode==='Recent'){ const ids=st.recent.filter(id=>BYID[id]).slice(0,12); body=ids.length?grid(keep(ids),{full:1}):'<p class="muted ok-empty">Tools you open show up here.</p>';
  } else {
    const jobs=groupJobs(c), ids=jobs.flatMap(j=>j[1]), paid=ids.length&&ids.every(id=>needsKey(BYID[id]));
    sub=paid?'These need a key. Open any to look.':'';
    body=`<div class="nl-jobs${list?' list':''}">${jobs.map(([n,xs])=>[n,keep(xs)]).filter(j=>j[1].length).map(([n,xs])=>`<section class="nl-job" data-ok-cat="${esc(n)}">${n?`<h2>${esc(n)}</h2>`:''}${grid(xs,{plain:paid})}</section>`).join('')}</div>`;
  }
  if(q&&all){ sub=shown?`${shown} of ${all} here · ${everywhere('Search all tools')}`:''; if(!shown) body=`<p class="muted ok-empty">Nothing in ${esc(title)} matches “${esc(q)}”. ${everywhere('Search all tools')}</p>`; }
  const key=mode+c+list; w.classList.toggle('still',w._key===key); w._key=key;
  w.innerHTML=`<div class="nl-wh"><div><h1>${esc(title)}</h1>${sub?`<p>${sub}</p>`:''}</div>
    ${all?`<div class="input ok-filter"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M7.500 12h9M10.500 17h3"/></svg><input id="ok-tq" type="search" placeholder="Filter this page" aria-label="Filter ${esc(title)}" value="${esc(st.tq||'')}" autocomplete="off" spellcheck="false"></div>`:''}
    <span class="seg ok-view" role="group" aria-label="Layout">${[['Grid','grid'],['List','text']].map(([x,ic])=>`<button type="button" data-ok-view="${x}" aria-pressed="${x===(list?'List':'Grid')}" aria-label="${x}" title="${x}">${ico(ic)}</button>`).join('')}</span></div>${body}`;
  jobsLay(); sideFavs();
}
/* The side list: which of Favorites, Recent and the groups is open, with the marker sliding to it. */
function sideMark(){
  const s=$('#v-tools .side'); if(!s) return; const n=st.favs.filter(id=>BYID[id]).length, m=['Favorites','Recent'].includes(st.tchip)?st.tchip:'All', c=curCat();
  $('#favcount').textContent=n||'';
  $$('.ni',s).forEach(b=>{ const on=m==='All'?b.dataset.cat===c:b.dataset.okChip===m; on?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'); });
  sideGlide();
}
/* Favorites move under the hand and the others make room, on one spring-like curve; the order is kept on release. */
(()=>{
  const EASE='transform .34s cubic-bezier(.22,1,.36,1)'; let d=null, ate=false;
  document.addEventListener('pointerdown',e=>{ const el=e.target.closest&&e.target.closest('[data-ok-favs] [data-ok-fav]'); if(!el||e.button||e.target.closest('.ok-star')) return;
    const all=$$('[data-ok-fav]',el.parentNode); d={el,all,from:all.indexOf(el),to:all.indexOf(el),x:e.clientX,y:e.clientY,on:false,id:e.pointerId,at:all.map(x=>({x:x.offsetLeft,y:x.offsetTop,w:x.offsetWidth,h:x.offsetHeight}))}; });
  document.addEventListener('pointermove',e=>{ if(!d||e.pointerId!==d.id) return; const dx=e.clientX-d.x, dy=e.clientY-d.y;
    if(!d.on){ if(Math.hypot(dx,dy)<5) return; d.on=true; d.el.classList.add('lift'); d.el.parentNode.classList.add('busy'); d.all.forEach(x=>{ if(x!==d.el) x.style.transition=RM.matches?'none':EASE; }); try{ d.el.setPointerCapture(d.id); }catch(_){ /* gone */ } }
    e.preventDefault(); d.el.style.transform=`translate(${dx}px,${dy}px)`;
    const a=d.at[d.from], cx=a.x+a.w/2+dx, cy=a.y+a.h/2+dy; let to=0, best=1e9; d.at.forEach((r,i)=>{ const q=Math.hypot(cx-r.x-r.w/2,cy-r.y-r.h/2); if(q<best){ best=q; to=i; } });
    if(to===d.to) return; d.to=to; const order=d.all.filter(x=>x!==d.el); order.splice(to,0,d.el);
    order.forEach((x,i)=>{ if(x===d.el) return; const was=d.at[d.all.indexOf(x)]; x.style.transform=`translate(${d.at[i].x-was.x}px,${d.at[i].y-was.y}px)`; }); });
  const end=()=>{ if(!d) return; const g=d; d=null; if(!g.on) return; ate=true; setTimeout(()=>{ ate=false; },0);
    const a=g.at[g.from], b=g.at[g.to]; g.el.style.transition=RM.matches?'none':'transform .3s cubic-bezier(.2,1.12,.32,1)'; g.el.style.transform=`translate(${b.x-a.x}px,${b.y-a.y}px)`; g.el.classList.remove('lift');
    const done=()=>{ if(g.to!==g.from){ const ids=g.all.map(x=>x.dataset.okFav), hide=st.favs.filter(id=>!ids.includes(id)); ids.splice(g.to,0,ids.splice(g.from,1)[0]); st.favs=[...ids,...hide]; favPersist(); }
      if(st.view==='tools') renderAll(); };
    RM.matches?done():setTimeout(done,300); };
  document.addEventListener('pointerup',end); document.addEventListener('pointercancel',end);
  document.addEventListener('dragstart',e=>{ if(e.target.closest&&e.target.closest('[data-ok-favs]')) e.preventDefault(); });
  window.addEventListener('click',e=>{ if(ate){ e.preventDefault(); e.stopImmediatePropagation(); } },true);
})();

/* ── the file choice: your files, what they look like, and what can be done with them ── */
const IT={open:false,urls:[],key:''};
const intakeKind=on=>{ const e=[...new Set(on.map(x=>extOf(x.name)))], is=l=>e.length&&e.every(x=>l.includes(x));
  return is(['pdf'])?'pdf':is(['png','jpg','jpeg','webp','tif','tiff','bmp','gif','heic','heif','svg'])?'img':is(['m4a','mp3','wav','aac','flac','mov','mp4','m4v'])?'aud':is(['csv','tsv','tab','xlsx','xls','json','yaml','yml'])?'data':''; };
const KIND_IC={pdf:'pdf',img:'img',aud:'wave',data:'table'};
const TOPS={pdf:['pdf_merge','pdf_compress','pdf_editor','pdf_split','pdf_table_extractor','pdf_protect','pii_redaction'],img:['image_batch','screenshot_editor','pdf_from_images','pii_redaction','image_converter'],aud:['voice_transcription','meeting_notes','media_toolkit'],data:['data_converter','pii_redaction','zip_create','file_inspector'],'':['zip_create','file_inspector','batch_rename','file_split_join']};
function intakeRender(){
  const set=st.intake, on=set.files.filter(x=>x.on), q=norm(st.iq||'').trim(), kind=intakeKind(on);
  const groups={}, flat=[]; CATALOGUE.forEach(g=>{ const why=on.length?unmet(g,on):null; if(why===null) return;
    g[4].forEach(([id,said,desc])=>{ const label=id==='media_toolkit'||!BYID[id]?said:callOf(BYID[id]); if(q&&!q.split(/\s+/).every(w=>norm(`${label} ${said} ${desc} ${g[0]} ${ALIAS[id]||''} ${OfficeKitLook.SAY[id]||''}`).includes(w))) return;
      const x={id,label,desc,why,hint:countHint(g[1],g[2]),g:g[0]}; (groups[g[0]]=groups[g[0]]||[]).push(x); flat.push(x); }); });
  const tops=q?[]:TOPS[kind].map(id=>flat.find(x=>x.id===id&&!x.why)).filter(Boolean).slice(0,6);
  const row=(t,big)=>`<button class="tl ok-itile${big?' big':''}" role="radio" aria-checked="false" data-ok-pick="${t.id}" data-g="${esc(t.g)}" ${t.why?`aria-disabled="true" title="${esc(t.why)}"`:''}>${nlArt(nlPic(t.id))}<span><b>${esc(t.label)}${BYID[t.id]?nlLock(BYID[t.id]):''}</b>${esc(t.why||t.desc)}</span></button>`;
  const rest=Object.entries(groups).map(([g,ts])=>[g,ts.filter(t=>!tops.includes(t))]).filter(x=>x[1].length);
  const more=rest.map(([g,ts])=>`<div class="gh">${esc(g)}</div><div class="ok-itiles" role="radiogroup" aria-label="${esc(g)}">${ts.map(t=>row(t)).join('')}</div>`).join('');
  const all=on.reduce((s,x)=>s+x.bytes,0);
  const v=$('#v-intake'), keep=$('.stage',v), key=(set.selection||set.origin)+on.map(x=>x.name).join('|');
  v.innerHTML=`<div class="nl-desk"><aside class="nl-files"><h4>${esc(set.origin)}</h4>${set.files.map((x,i)=>`<label class="ok-ifile"><input type="checkbox" data-ok-ifile="${i}" ${x.on?'checked':''}><i class="fi">${ico(KIND_IC[intakeKind([x])]||'file')}</i><span><b title="${esc(x.name)}">${esc(x.name)}</b>${[fmtBytes(x.bytes),x.meta&&esc(x.meta)].filter(Boolean).join(', ')}</span></label>`).join('')}<a class="link" data-act="choose">Choose other files</a></aside>
    <section class="stage"></section>
    <aside class="nl-do"><h1>What do you want to do?</h1><p class="ok-isum" role="status">${on.length?`${on.length===1?esc(on[0].name):on.length+' files'}, ${fmtBytes(all)}`:'Tick a file to start'}</p>
    <div class="input ok-filter">${ico('search')}<input id="ok-iq" type="search" placeholder="Search tools for this file…" aria-label="Search tools for this file" value="${esc(st.iq||'')}" autocomplete="off" spellcheck="false"></div>
    ${tops.length?`<div class="ok-itiles" role="radiogroup" aria-label="Most used">${tops.map(t=>row(t,1)).join('')}</div>`:''}
    ${more?tops.length?`<details class="nl-more"${IT.open?' open':''}><summary>More for ${on.length>1?'these files':'this file'}</summary>${more}</details>`:more:tops.length?'':`<p class="muted ok-empty">${!on.length?'':q?'No supported tools match this search.':'No tools in the current release support this file selection.'}</p>`}</aside></div>`;
  const s=$('.stage',v); if(keep&&IT.key===key) s.replaceWith(keep); else { IT.key=key; intakeStage(s,set,on,kind); }
}
document.addEventListener('toggle',e=>{ if(e.target.classList&&e.target.classList.contains('nl-more')) IT.open=e.target.open; },true);
/* The stage shows the file itself, read on this Mac: a photo, or a PDF's first two pages. Anything else shows its kind. */
async function intakeStage(s,set,on,kind){
  IT.urls.splice(0).forEach(u=>URL.revokeObjectURL(u));
  const note=t=>`<p class="pages">${esc(t)}</p>`, f=on[0], names=on.length>1?`${on.length} files`:f?f.name:'';
  const plain=()=>{ s.className='stage kind'; s.innerHTML=f?`<div class="nl-kind">${ico(KIND_IC[kind]||'file')}<b>${esc(extOf(f.name).toUpperCase()||'FILE')}</b></div>${note(names)}`:'<p class="pages">No file ticked</p>'; };
  if(!f) return plain();
  if(!set.selection){ if(kind==='pdf'){ s.className='stage two'; s.innerHTML=OfficeKitLook.page('cover')+OfficeKitLook.page('chart')+note(on.length>1?`${f.name} and ${on.length-1} more`:f.name); } else plain(); return; }
  plain(); if(!['pdf','img'].includes(kind)||!unlocked()) return;
  const mine=IT.key, live=()=>IT.key===mine&&s.isConnected;
  const read=async x=>{ if(x.bytes>LIMIT) throw Error(); const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${encodeURIComponent(set.selection)}/files/${encodeURIComponent(x.id)}/content`),{cache:'no-store'}); if(!r.ok) throw Error(); return r.blob(); };
  try{
    if(kind==='pdf'){ const b=await read(f), r=await OfficeKitPdfCode.thumbnails(new File([b],f.name,{type:'application/pdf'}),[1]); if(!live()) return;
      let pages=r.pages; if(r.page_count>1){ try{ pages=(await OfficeKitPdfCode.thumbnails(new File([b],f.name,{type:'application/pdf'}),[1,2])).pages; }catch(_){ /* the first page is enough */ } if(!live()) return; }
      s.className='stage '+(pages.length>1?'two':'one'); s.innerHTML=pages.map(p=>`<img class="pg" src="${esc(p.data_uri)}" alt="Page ${p.page_number} of ${esc(f.name)}">`).join('')+note(`${pages.length>1?'Pages 1 and 2':'Page 1'} of ${r.page_count}${on.length>1?`, ${f.name}`:''}`);
    } else { const some=on.slice(0,4), blobs=await Promise.all(some.map(read)); if(!live()) return;
      const imgs=blobs.map((b,i)=>{ const u=URL.createObjectURL(b); IT.urls.push(u); return `<img src="${u}" alt="${esc(some[i].name)}">`; });
      const box=document.createElement('div'); box.innerHTML=imgs.join(''); await Promise.all([...box.children].map(i=>i.decode())); if(!live()) return;
      s.className='stage photos n'+some.length; s.replaceChildren(...box.children); s.insertAdjacentHTML('beforeend',note(on.length>4?`First 4 of ${on.length}`:names)); }
  }catch(_){ if(live()) plain(); }
}

/* ── ⌘K: the tool's drawing in each row, and one highlight that slides ── */
function palRow(it,i){
  const r=(pic,b,sub,g='')=>`<button class="res" role="option" data-pi="${i}">${pic}<span class="tx"><b>${b}</b>${sub?`<span>${sub}</span>`:''}</span>${g?`<span class="g">${g}</span>`:''}</button>`, w=n=>`<span class="art">${ico(n)}</span>`;
  if(it.k==='mac') return r(w('keyboard'),esc(it.m[0]),esc(it.m[1]),esc(it.m[2]));
  if(it.k==='set') return r(w('gear'),esc(it.s.label),`Settings › ${esc(SET[it.s.sec].t)}`,it.s.on===null?'':it.s.on?'On':'Off');
  if(it.k==='more') return r(w('gear'),`Show all ${it.n} settings`,'');
  const t=it.t, into=!PAGE[t.id]&&PAGE[FOLD[t.id]]; return r(nlArt(nlPic(t.id)),esc(callOf(t)),into?`In ${esc(into.name)}`:esc(whatOf(t)),needsKey(t)?'Needs a key':esc(groupOf(t)));
}
function palMark(){
  const box=$('#presults'); let h=$('.hl',box); if(!h){ h=document.createElement('i'); h.className='hl'; box.prepend(h); }
  $$('.res',box).forEach((b,i)=>b.setAttribute('aria-selected',i===palSel)); const s=$(`.res[data-pi="${palSel}"]`,box); h.hidden=!s; if(!s) return;
  const first=!h.style.height; if(first) h.style.transition='none';
  h.style.height=s.offsetHeight+'px'; h.style.transform=`translateY(${s.offsetTop}px)`; if(first){ h.offsetHeight; h.style.transition=''; }
  s.scrollIntoView({block:'nearest'});
}
$('#presults').addEventListener('pointermove',e=>{ const b=e.target.closest('.res'), i=b?+b.dataset.pi:-1; if(i>=0&&i!==palSel){ palSel=i; palMark(); } });

/* ── every tool's heading: its drawing, its plain name and what it does. The two full editors keep their own bar. ── */
const EDITORS=['pdf-editor','screenshot-editor'];
function toolHead(){
  const h=$('#toolhead'), t=st.tool, spec=st.spec, on=st.view==='tool'&&t&&spec&&(!EDITORS.includes(spec.custom)||spec.custom==='pdf-editor'&&!$('#v-tool .pcx-ed')||spec.custom==='screenshot-editor'&&!!$('#v-tool #screenshot-editor-shell[hidden]')), sum=on&&spec.layout==='calc'&&(!spec.custom||tstate(spec).generic);
  h.hidden=!on||sum; const w=$('#win').classList; w.toggle('editing',st.view==='tool'&&!on); w.toggle('summing',!!sum); w.toggle('hug',!!on&&!sum&&(spec.layout!=='work'||spec.custom==='pdf-editor')); if(!on||sum) return;
  const html=`${nlArt(nlPic(t.id))}<div><h1>${esc(callOf(t))}</h1><p>${esc(spec.lede||t.d)}</p></div>${nlStar(t.id)}`; if(h._html!==html){ h.innerHTML=html; h._html=html; }
}
/* The heading is as wide as the tool under it, so the two share their edges whatever width the tool takes. */
{ const ro=new ResizeObserver(([e])=>{ const h=$('#toolhead'), w=e.target.offsetWidth; if(w) { h.style.maxWidth=w+'px'; $('#win').style.setProperty('--tw',w+'px'); }; }), v=$('#v-tool'); let was=null;
  new MutationObserver(()=>{ const t=$('.tool',v); if(t===was) return; if(was) ro.unobserve(was); was=t; if(t) ro.observe(t); toolHead(); }).observe(v,{childList:true,subtree:true}); }

/* ── What goes in, drawn: a tool's empty drop area shows the kind of thing it takes, fanned out like Home's papers. Every
   tool draws its own drop area, so they are dressed here in one place. ── */
{
  const KIND={PDF:['sign','table','chart'],Images:['photo2','chart','photo'],'Audio & video':['text','photo','sound'],'Files & storage':['table','photo','cover'],'Text & tables':['text','code','table'],'Money & numbers':['text','sign','table'],Privacy:['text','sign','masked'],Developer:['text','table','code']};
  const dress=()=>{ const t=st.spec&&BYID[st.spec.id]; if(!t) return;
    $$('#v-tool .drop:not(.mf-chosen)>.di').forEach(d=>{ if(d._art||d.closest('.pair,.card')) return; d._art=1; const k=KIND[groupOf(t)]; if(!k) return; d.classList.add('nl-in3'); d.innerHTML=fan(...k); }); };
  new MutationObserver(dress).observe($('#v-tool'),{childList:true,subtree:true});
}
/* A finished file is shown as itself, not as a colored tag. */
const filePic=name=>/\.(png|jpe?g|webp|heic|gif|tiff?|bmp)$/i.test(name)?'photo':/\.(xlsx?|csv|tsv|numbers)$/i.test(name)?'table':/\.(m4a|mp3|wav|mp4|mov|aac)$/i.test(name)?'sound':/\.(json|ya?ml|xml|sql|html?)$/i.test(name)?'code':/\.pdf$/i.test(name)?'chart':'text';

/* ── A Mac window, not a web page: a drag that does not begin on text selects nothing, and labels and bars are not text to
   select (look.css). Fields, results and documents keep normal selection. ── */
{
  const onText=e=>{ if(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable]')) return true;
    const r=document.caretRangeFromPoint&&document.caretRangeFromPoint(e.clientX,e.clientY); if(!r||r.startContainer.nodeType!==3) return !document.caretRangeFromPoint;
    const box=document.createRange(); box.selectNodeContents(r.startContainer);
    return [...box.getClientRects()].some(b=>e.clientX>=b.left-6&&e.clientX<=b.right+6&&e.clientY>=b.top-4&&e.clientY<=b.bottom+4); };
  let text=true;
  document.addEventListener('mousedown',e=>{ text=e.target instanceof Element?onText(e):true; },true);
  document.addEventListener('selectstart',e=>{ if(!text) e.preventDefault(); },true);
}
/* With a mouse attached macOS keeps scroll bars on screen, as wide white strips in a web view. Those get the app's own thin
   bar; the ones that fade away on their own stay as they are. */
{
  const measure=()=>{ const d=document.createElement('div'); d.style.cssText='position:fixed;left:-99px;width:50px;height:50px;overflow:scroll'; document.documentElement.append(d);
    const root=document.documentElement, on=root.classList.contains('bars'); root.classList.remove('bars'); const wide=d.offsetWidth>d.clientWidth; d.remove(); if(wide!==on||wide) root.classList.toggle('bars',wide); };
  measure(); addEventListener('focus',measure);
  // The strip beside Home's indigo top is indigo too. A `local` background never reaches under a scroll bar, so it is moved here.
  const hero=()=>$('#scroll').style.setProperty('--hero-h',($('#v-start>.nl-top')||{offsetHeight:0}).offsetHeight+'px'); new ResizeObserver(hero).observe($('#v-start')); hero();
  $('#scroll').addEventListener('scroll',e=>e.target.style.setProperty('--hero-y',-e.target.scrollTop+'px'),{passive:true});
}
