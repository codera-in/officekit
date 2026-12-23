/* ── Time zones: the places are on the stage, not codes in a box. Every place has its own day laid along the same line of
   time: drag the line and all the clocks move. A place is changed by pressing its name and added by typing a city, a
   country or a zone. The date and time stay in the panel; the engine's own request (from, to, date, time) is unchanged
   and its offsets are the ones shown, so clock changes are right for that day. ── */
const TZ='time_zone_converter';
// Places people type that are not a zone's own name: [name shown, zone, more words].
const TZ_PLACES=[['San Francisco','America/Los_Angeles','california usa bay area silicon valley'],['Seattle','America/Los_Angeles','washington usa'],['Las Vegas','America/Los_Angeles','nevada usa'],['Boston','America/New_York','usa massachusetts'],['Washington DC','America/New_York','usa'],['Miami','America/New_York','florida usa'],['Atlanta','America/New_York','georgia usa'],['Austin','America/Chicago','texas usa'],['Dallas','America/Chicago','texas usa'],['Houston','America/Chicago','texas usa'],['Montreal','America/Toronto','canada quebec'],['Ottawa','America/Toronto','canada'],['Calgary','America/Edmonton','canada alberta'],['Rio de Janeiro','America/Sao_Paulo','brazil'],
  ['Mumbai','Asia/Kolkata','india bombay'],['Delhi','Asia/Kolkata','india new delhi'],['Bengaluru','Asia/Kolkata','india bangalore'],['Hyderabad','Asia/Kolkata','india telangana'],['Chennai','Asia/Kolkata','india madras'],['Pune','Asia/Kolkata','india'],['Abu Dhabi','Asia/Dubai','uae emirates'],['Beijing','Asia/Shanghai','china'],['Shenzhen','Asia/Shanghai','china'],['Osaka','Asia/Tokyo','japan'],['Hanoi','Asia/Ho_Chi_Minh','vietnam'],['Islamabad','Asia/Karachi','pakistan'],['Tel Aviv','Asia/Jerusalem','israel'],
  ['Edinburgh','Europe/London','uk scotland britain'],['Manchester','Europe/London','uk england britain'],['Barcelona','Europe/Madrid','spain'],['Milan','Europe/Rome','italy'],['Munich','Europe/Berlin','germany'],['Frankfurt','Europe/Berlin','germany'],['Hamburg','Europe/Berlin','germany'],['Geneva','Europe/Zurich','switzerland'],['Krakow','Europe/Warsaw','poland'],['Cape Town','Africa/Johannesburg','south africa'],['Abuja','Africa/Lagos','nigeria'],['Canberra','Australia/Sydney','australia'],['Wellington','Pacific/Auckland','new zealand']];
// Countries for the zones people ask for most; every other zone is found by its city and its time's name.
const TZ_WORDS={'America/New_York':'usa united states eastern est edt','America/Chicago':'usa united states central cst cdt illinois','America/Denver':'usa united states mountain mst mdt colorado','America/Los_Angeles':'usa united states pacific pst pdt california','America/Phoenix':'usa arizona','America/Anchorage':'usa alaska','Pacific/Honolulu':'usa hawaii','America/Toronto':'canada ontario','America/Vancouver':'canada','America/Edmonton':'canada','America/Halifax':'canada','America/Mexico_City':'mexico','America/Sao_Paulo':'brazil','America/Argentina/Buenos_Aires':'argentina','America/Bogota':'colombia','America/Lima':'peru','America/Santiago':'chile',
  'Europe/London':'uk united kingdom england britain gmt bst','Europe/Dublin':'ireland','Europe/Paris':'france','Europe/Berlin':'germany','Europe/Madrid':'spain','Europe/Rome':'italy','Europe/Amsterdam':'netherlands holland','Europe/Brussels':'belgium','Europe/Zurich':'switzerland','Europe/Vienna':'austria','Europe/Stockholm':'sweden','Europe/Oslo':'norway','Europe/Copenhagen':'denmark','Europe/Helsinki':'finland','Europe/Warsaw':'poland','Europe/Prague':'czech czechia','Europe/Budapest':'hungary','Europe/Athens':'greece','Europe/Istanbul':'turkey','Europe/Kiev':'ukraine','Europe/Kyiv':'ukraine','Europe/Moscow':'russia','Europe/Lisbon':'portugal','Europe/Bucharest':'romania',
  'Asia/Kolkata':'india ist','Asia/Calcutta':'india ist','Asia/Dubai':'uae united arab emirates','Asia/Riyadh':'saudi arabia','Asia/Jerusalem':'israel','Asia/Karachi':'pakistan','Asia/Dhaka':'bangladesh','Asia/Colombo':'sri lanka','Asia/Kathmandu':'nepal','Asia/Singapore':'singapore','Asia/Kuala_Lumpur':'malaysia','Asia/Bangkok':'thailand','Asia/Jakarta':'indonesia','Asia/Manila':'philippines','Asia/Ho_Chi_Minh':'vietnam','Asia/Hong_Kong':'china hkt','Asia/Shanghai':'china','Asia/Taipei':'taiwan','Asia/Seoul':'south korea kst','Asia/Tokyo':'japan jst','Australia/Sydney':'australia','Australia/Melbourne':'australia','Australia/Brisbane':'australia','Australia/Perth':'australia','Pacific/Auckland':'new zealand','Africa/Cairo':'egypt','Africa/Johannesburg':'south africa','Africa/Lagos':'nigeria','Africa/Nairobi':'kenya',UTC:'gmt universal zulu'};
const TZ_NAME={'Asia/Calcutta':'Kolkata','Asia/Saigon':'Ho Chi Minh City','Asia/Ho_Chi_Minh':'Ho Chi Minh City','Asia/Katmandu':'Kathmandu','Asia/Rangoon':'Yangon','Europe/Kiev':'Kyiv'};
const tzCity=z=>TZ_NAME[z]||z.split('/').pop().replace(/_/g,' ');
const tzHere=()=>{ try{ return Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'; }catch(_){ return 'UTC'; } };
const tzPad=n=>String(n).padStart(2,'0'), tzClock=m=>`${tzPad(Math.floor(m/60))}:${tzPad(m%60)}`;
const tzMins=t=>{ const m=/^(\d{2}):(\d{2})$/.exec(String(t||'').trim()); return m&&m[1]<24&&m[2]<60?+m[1]*60+ +m[2]:null; };
const tzTo=v=>String(v.to||'').split(/\r?\n|,/).map(s=>s.trim()).filter(Boolean);
/* A zone's time right now, as its own date and clock. */
const tzNow=zone=>{ const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value])); return {date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`}; };
/* Until the engine answers (a place just added), this Mac's own table gives the offset at noon that day. */
const tzGuess=(zone,date)=>{ try{ const at=new Date(`${date}T12:00Z`), p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(at).map(x=>[x.type,+x.value])); return Math.round((Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute)-at)/6e4); }catch(_){ return null; } };
/* What the page shows: each place with its offset, own clock and own day. */
function tzRows(ts){
  const v=ts.values, date=/^\d{4}-\d{2}-\d{2}$/.test(v.date||'')?v.date:null, mins=tzMins(v.time), from=String(v.from||'').trim(), zones=[from,...tzTo(v)], names=ts.tzNames||{}, key=date+'|'+(v.fold||'');
  if(!date||mins===null) return null;
  // The engine's answer, when it is for this day.
  const seen={}; if(ts.result&&!ts.error&&Array.isArray(ts.result.items)){ const off=t=>{ const m=/\(UTC([+-])(\d\d):(\d\d)\)/.exec(String(t)); return m?(m[1]==='-'?-1:1)*(+m[2]*60+ +m[3]):null; };
    ts.result.items.forEach(([label,text],i)=>{ if(i===1) return; const o=off(text); if(o!==null) seen[i?label:from]=o; }); if(!ts.calcPending) ts.tzSeen={key,at:seen}; }
  const known=ts.tzSeen&&ts.tzSeen.key===key?ts.tzSeen.at:{}, offs=zones.map(z=>known[z]??tzGuess(z,date)), day0=Date.parse(date+'T00:00Z');
  return zones.map((zone,i)=>{ const ahead=offs[i]===null||offs[0]===null?null:offs[i]-offs[0]; return {zone,city:names[zone]||tzCity(zone),ahead,at:ahead===null?null:new Date(day0+(mins+ahead)*6e4)}; });
}
const tzTime=d=>d.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit',timeZone:'UTC'}), tzDay=(d,o={weekday:'short',day:'numeric',month:'short'})=>d.toLocaleDateString(undefined,{...o,timeZone:'UTC'});
const tzAhead=m=>{ if(!m) return 'Same time'; const a=Math.abs(m), h=Math.floor(a/60), r=a%60; return `${[h&&h+' h',r&&r+' min'].filter(Boolean).join(' ')} ${m>0?'ahead':'behind'}`; };
/* Copy: what you would write in a message. */
function tzText(ts){ const rows=tzRows(ts)||[]; return rows.filter(r=>r.at).map(r=>`${r.city}: ${tzTime(r.at)}, ${tzDay(r.at,{weekday:'long',day:'numeric',month:'long'})}`).join('\n'); }

/* ── finding a place ── */
let tzAll=null;
function tzFind(q){
  if(!tzAll){ const listed=typeof CALC!=='undefined'&&Array.isArray(CALC.zones)?CALC.zones:(Intl.supportedValuesOf?Intl.supportedValuesOf('timeZone'):[]), ok=new Set(listed);
    const long=z=>{ try{ return new Intl.DateTimeFormat('en-US',{timeZone:z,timeZoneName:'longGeneric'}).formatToParts(new Date()).find(x=>x.type==='timeZoneName').value; }catch(_){ return ''; } };
    const all=[...new Set([...Object.keys(TZ_WORDS).filter(z=>ok.has(z)),...listed.filter(z=>/^(Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific)\//.test(z)),'UTC'])];
    const spoken={}, say=z=>spoken[z]??=long(z);
    tzAll=[...all.map((z,i)=>({zone:z,city:tzCity(z),say:say(z),own:norm(`${tzCity(z)} ${TZ_WORDS[z]||''}`),words:norm(`${tzCity(z)} ${z} ${TZ_WORDS[z]||''} ${say(z)}`),rank:TZ_WORDS[z]?1:3})),...TZ_PLACES.filter(p=>!ok.size||ok.has(p[1])).map(([city,z,w])=>({zone:z,city,say:say(z),own:norm(`${city} ${w}`),words:norm(`${city} ${w} ${say(z)}`),rank:2}))]; }
  // A whole word of the place or its country first (“india” is Kolkata, not Indianapolis), then a city being typed.
  const ws=norm(q).split(/\s+/).filter(Boolean); if(!ws.length) return [];
  return tzAll.filter(p=>ws.every(w=>(' '+p.words).includes(' '+w))).map(p=>[(ws.every(w=>(' '+p.own+' ').includes(' '+w+' '))?0:4)+(norm(p.city).startsWith(ws[0])?(p.rank<3?0:1.5):p.rank-((' '+p.own).includes(' '+ws[0])?.5:0)),p]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]).filter((p,i,all)=>all.findIndex(o=>o.city===p.city&&o.say===p.say)===i).slice(0,6);
}
const tzHits=ts=>{ const hits=tzFind(ts.tzQ||''); ts.tzPick=Math.max(0,Math.min(ts.tzPick||0,hits.length-1)); ts.tzHits=hits;
  return hits.length?hits.map((p,i)=>`<button type="button" role="option" aria-selected="${i===ts.tzPick}" data-tzhit="${i}"><b>${esc(p.city)}</b><span>${esc(p.say||p.zone)}</span></button>`).join(''):(ts.tzQ||'').trim()?`<p>No place called “${esc(ts.tzQ.trim())}”. Try the nearest large city.</p>`:''; };
/* The same finder in a box of its own: places as you type, arrows and Return, or a click. `ok` leaves out zones the
   screen can't use, `take` gets the place (or the words, when nothing is found), `close` is Esc. */
const TZ_FIRST=['America/New_York','America/Los_Angeles','Europe/London','Asia/Dubai','Asia/Kolkata','Asia/Tokyo'], TZ_SHOWN={};
const tzBox=(id,label)=>`<div class="tzf"><div class="input">${ico('search')}<input id="${id}" type="search" role="combobox" aria-expanded="true" aria-controls="${id}-hits" placeholder="${esc(label)}" aria-label="${esc(label)}" autocomplete="off" spellcheck="false"></div><div id="${id}-hits" class="tzhits" role="listbox"></div></div>`;
function tzBoxLive(id,{ok=()=>true,take,close}){
  const inp=$('#'+id), box=$(`#${id}-hits`); let hits=[], at=0;
  const paint=()=>{ const q=inp.value.trim(); hits=(q?tzFind(q):TZ_FIRST.map(z=>tzFind(tzCity(z))[0])).filter(p=>p&&ok(p.zone)); at=Math.max(0,Math.min(at,hits.length-1));
    box.innerHTML=hits.length?hits.map((p,i)=>`<button type="button" role="option" tabindex="-1" aria-selected="${i===at}" data-k="${i}"><b>${esc(p.city)}</b><span>${esc(p.say||p.zone)}</span></button>`).join(''):`<p>No place called “${esc(q)}”. Try the nearest large city.</p>`; };
  const pick=p=>{ if(typeof p==='object') TZ_SHOWN[p.zone]=p.city; take(typeof p==='object'?p.zone:p); };
  inp.oninput=()=>{ at=0; paint(); };
  inp.onkeydown=e=>{ if(e.isComposing) return;
    if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); close(); }
    else if(e.key==='Enter'){ e.preventDefault(); e.stopPropagation(); if(!inp.value.trim()&&!at) return close(); pick(hits[at]||inp.value.trim()); }
    else if((e.key==='ArrowDown'||e.key==='ArrowUp')&&hits.length){ e.preventDefault(); at=(at+(e.key==='ArrowDown'?1:hits.length-1))%hits.length; paint(); } };
  box.onclick=e=>{ const b=e.target.closest('[data-k]'); if(b){ e.stopPropagation(); pick(hits[+b.dataset.k]); } };
  paint(); inp.focus({preventScroll:true}); setTimeout(()=>{ if(box.isConnected) $('#scroll').scrollTop+=Math.max(0,box.getBoundingClientRect().bottom+10-$('#abar').getBoundingClientRect().top); },60); // clear of the bar
}

/* ── the stage ── */
function tzPaint(spec){
  const el=$('#tresult'), ts=tstate(spec); if(!el) return;
  const rows=tzRows(ts); if(!rows){ el._tz=null; el.innerHTML=`<div class="answer-empty"><div><b>${ts.values.date?'Set a time such as 14:30':'Choose a date'}</b></div></div>`; return; }
  const edit=ts.tzEdit??null, key=rows.map(r=>r.zone+r.city).join('|')+'#'+edit, find=(label,where)=>`<div class="tzf"><div class="input">${ico('search')}<input id="tzq" type="search" role="combobox" aria-expanded="true" aria-controls="tzhits" placeholder="${esc(label)}" aria-label="${esc(label)}" autocomplete="off" spellcheck="false" value="${esc(ts.tzQ||'')}"></div><div id="tzhits" class="tzhits" role="listbox" aria-label="Places">${tzHits(ts)}</div></div>`;
  if(el._tz!==key||!$('.tz',el)){
    el._tz=key;
    el.innerHTML=`<div class="tz${edit===null||edit==='add'?'':' finding'}"><header><h2></h2><p>Click a place to change it. Drag across the hours to change the time; the colored ones are 9 to 5.</p><a class="link acc" data-tznow>Now</a></header>
      <div class="tzw"><ol>${rows.map((r,i)=>edit===i?`<li class="on">${find(`Change ${r.city} to…`)}</li>`:`<li><button type="button" class="tzc" data-tzedit="${i}" aria-label="${esc(r.city)}, change this place" title="Change this place"><b>${esc(r.city)}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 9 4-4 4 4M8 15l4 4 4-4"/></svg></b><span></span></button><div class="tzs" aria-hidden="true"><div></div></div><div class="tzt"><b></b><span></span></div>${i&&rows.length>2?`<button type="button" class="tzx" data-tzx="${i}" aria-label="Remove ${esc(r.city)}" title="Remove">${ico('x')}</button>`:'<i></i>'}</li>`).join('')}</ol>
      <div class="tzl"><input id="tzr" type="range" min="0" max="1425" step="15" aria-label="Time in ${esc(rows[0].city)}"><i aria-hidden="true"></i></div></div>
      ${edit==='add'?find('City, country or time zone'):rows.length<11?`<a class="link acc tza" data-tzedit="add">${ico('plus')}Add a place</a>`:''}<p class="tzm" role="alert" hidden></p></div>`;
    hydrate(el);
  }
  tzTick(ts,rows);
}
/* Only the words and the line move, so a drag is never interrupted. */
function tzTick(ts,rows=tzRows(ts)){
  const el=$('#tresult .tz'); if(!el||!rows) return; const mins=tzMins(ts.values.time), edit=ts.tzEdit??null;
  $('h2',el).textContent=tzDay(rows[0].at||new Date(),{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  $$('.tzw li',el).forEach((li,i)=>{ if(i===edit) return; const r=rows[i], s=$('.tzs>div',li);
    $('.tzc span',li).textContent=r.ahead===null?'Unknown time zone':i?tzAhead(r.ahead):r.zone===tzHere()?'Your time':'Starting place';
    $('.tzt b',li).textContent=r.at?tzTime(r.at):'–'; $('.tzt span',li).textContent=r.at?tzDay(r.at):'';
    if(r.ahead===null||s._a===r.ahead) return; s._a=r.ahead; const first=Math.floor(r.ahead/60), part=r.ahead/60-first; s.style.marginLeft=`${-part/24*100}%`;
    s.innerHTML=Array.from({length:25},(_,k)=>{ const h=((first+k)%24+24)%24; return `<i class="${h>=9&&h<17?'w':h<7||h>=22?'n':''}${h?'':' z'}">${h%3?'':`<s${h%6?'':' class="six"'}>${h%12||12}</s>`}</i>`; }).join(''); });
  const line=$('.tzl',el), range=$('#tzr'); line.style.setProperty('--at',mins/1440); if(document.activeElement!==range||+range.value!==mins) range.value=mins; range.setAttribute('aria-valuetext',rows[0].at?tzTime(rows[0].at):'');
  const lab=$('label[for="f-time"]'); if(lab) lab.textContent=`Time in ${rows[0].city}`;
  const m=$('.tzm',el); m.hidden=!ts.error; m.textContent=ts.error||'';
}
function tzSet(spec,values,redraw){ const ts=tstate(spec); Object.assign(ts.values,values); for(const k of ['date','time']){ const i=$('#f-'+k); if(i&&k in values) i.value=values[k]; } tzPaint(spec); recompute(spec,redraw); }
const tzSeen=()=>$('#tresult .tzf').scrollIntoView({block:'nearest'}); // the results stay in view
function tzOpen(spec,where){ const ts=tstate(spec); ts.tzEdit=where; ts.tzQ=''; ts.tzPick=0; tzPaint(spec); const i=$('#tzq'); if(i){ i.focus(); tzSeen(); } else { const b=$('#tresult [data-tzedit="add"]'); if(b) b.focus(); } }
function tzTake(spec,p){ const ts=tstate(spec), at=ts.tzEdit, to=tzTo(ts.values), all=[String(ts.values.from||''),...to]; if(!p) return;
  if(all.some((z,i)=>z===p.zone&&i!==at)&&at!==0){ (ts.tzNames||={})[p.zone]=p.city; return tzOpen(spec,null); } // already here: it takes the new name
  (ts.tzNames||={})[p.zone]=p.city; ts.tzEdit=null; if(at==='add') to.push(p.zone); else if(at>0) to[at-1]=p.zone;
  tzSet(spec,at===0?{from:p.zone}:{to:to.join('\n')},true); }

if(SPECS[TZ]){
  const f=k=>SPECS[TZ].fields.find(x=>x.id===k), first={...Object.fromEntries(SPECS[TZ].fields.map(x=>[x.id,x.default]))};
  for(const k of ['from','to']) f(k).hidden=true; f('time').label='Time'; f('time').type='time'; /* the Mac's own field, in its own 12 or 24 hours */ SPECS[TZ].lede='What time it is there, on any day.';
  const paint_tz=paintResult;
  paintResult=function(spec){ if(!spec||spec.id!==TZ||!canRun(BYID[TZ])) return paint_tz.apply(this,arguments); foldSync(spec,tstate(spec)); tzPaint(spec); };
  // It starts from where this Mac is, now; a saved result keeps its own places and time.
  const open_tz=openTool;
  openTool=function(id){ if(id===TZ){ const ts=tstate(SPECS[TZ]), v=ts.values; if(!ts.tzSet&&['date','time','from','to'].every(k=>v[k]===undefined||v[k]===first[k])){ const here=tzHere(), n=tzNow(here); Object.assign(v,{date:n.date,time:n.time.slice(0,2)+':00',from:here,to:['America/New_York','Europe/London','Asia/Tokyo'].filter(z=>z!==here).join('\n')}); } ts.tzSet=true; ts.tzEdit=null; } return open_tz.apply(this,arguments); };
  const here=()=>st.view==='tool'&&st.spec&&st.spec.id===TZ&&st.spec;
  document.addEventListener('click',e=>{ const spec=here(); if(!spec||!e.target.closest) return; const q=s=>e.target.closest('#tresult '+s), ts=tstate(spec); let b;
    if((b=q('[data-tzhit]'))) return tzTake(spec,ts.tzHits[+b.dataset.tzhit]);
    if((b=q('[data-tzedit]'))) return tzOpen(spec,b.dataset.tzedit==='add'?'add':+b.dataset.tzedit);
    if((b=q('[data-tzx]'))){ const to=tzTo(ts.values); to.splice(+b.dataset.tzx-1,1); return tzSet(spec,{to:to.join('\n')},true); }
    if(q('[data-tznow]')) try{ tzSet(spec,tzNow(ts.values.from),true); }catch(_){ /* a zone this Mac doesn't know */ } });
  document.addEventListener('input',e=>{ const spec=here(); if(!spec) return; const ts=tstate(spec);
    if(e.target.id==='tzr'){ tzSet(spec,{time:tzClock(+e.target.value)}); return; }
    if(e.target.id==='tzq'){ ts.tzQ=e.target.value; ts.tzPick=0; $('#tzhits').innerHTML=tzHits(ts); tzSeen(); } });
  // One highlight, moved by the arrow keys and by a pointer that really moves (a list opening under it doesn't count).
  let tzAt=''; document.addEventListener('mousemove',e=>{ const at=e.screenX+','+e.screenY, moved=tzAt&&at!==tzAt; tzAt=at; const b=moved&&here()&&e.target.closest&&e.target.closest('#tzhits [data-tzhit]'); if(!b||b.getAttribute('aria-selected')==='true') return; tstate(st.spec).tzPick=+b.dataset.tzhit; $$('#tzhits [data-tzhit]').forEach(x=>x.setAttribute('aria-selected',String(x===b))); });
  window.addEventListener('keydown',e=>{ const spec=here(); if(!spec||e.target.id!=='tzq'||e.isComposing) return; const ts=tstate(spec), n=(ts.tzHits||[]).length;
    if(e.key==='Escape'){ e.preventDefault(); e.stopImmediatePropagation(); return tzOpen(spec,null); }
    if(e.key==='Enter'){ e.preventDefault(); e.stopImmediatePropagation(); return tzTake(spec,ts.tzHits&&ts.tzHits[ts.tzPick]); }
    if((e.key==='ArrowDown'||e.key==='ArrowUp')&&n){ e.preventDefault(); ts.tzPick=(ts.tzPick+(e.key==='ArrowDown'?1:n-1))%n; $('#tzhits').innerHTML=tzHits(ts); } },true);
}
