/* ── Plain tools (owner, 2026-12-22: "check every tool for such findings"): nothing asks for a code or a typed format when a
   control can ask for the thing itself, and an answer reads the way a person would say it. The controls write the same field
   values as before, so requests, saved results, copies and downloads do not change. ── */
const plDate=(iso,o)=>new Date(iso+'T00:00Z').toLocaleDateString(undefined,{...(o||{day:'numeric',month:'long',year:'numeric'}),timeZone:'UTC'});
const plHours=m=>{ const h=Math.floor(m/60), r=Math.round(m%60); return [h&&`${h.toLocaleString()} h`,(r||!h)&&`${r} min`].filter(Boolean).join(' '); };

/* ── fields ── */
const plLink=(attr,label)=>`<a class="link" role="button" tabindex="0" ${attr}>${esc(label)}</a>`;
const plShifts=raw=>String(raw??'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean).map(line=>{ const p=line.split(/\s+/), date=/^\d{4}-\d{2}-\d{2}$/.test(p[0])?p.shift():''; return {date,start:p[0]==='?'?'':p[0]||'',end:p[1]==='?'?'':p[1]||'',rest:p[2]||'0'}; });
const plShiftText=rows=>rows.map(r=>[r.date,r.start||'?',r.end||'?',r.rest||'0'].filter(Boolean).join(' ')).join('\n');
const PL_KEYS=[['√','√('],['xʸ','^'],['π','π'],['(','('],[')',')'],['sin','sin('],['cos','cos('],['tan','tan('],['log','log10('],['ln','ln('],['|x|','abs('],['n!','factorial(']];
const PL_TOKENS=[['Page number','{n}'],['Total pages','{total}'],['Date','{date}'],['File name','{file}']];
const plZones=val=>{ const here=tzHere(), all=[...new Set([here,...Object.keys(TZ_WORDS),val].filter(Boolean))], name=z=>tzCity(z);
  return `<option value="">Don’t adjust</option><option value="${esc(here)}" ${val===here?'selected':''}>${esc(name(here))} (your time)</option>${all.filter(z=>z!==here).sort((a,b)=>name(a).localeCompare(name(b))).map(z=>`<option value="${esc(z)}" ${z===val?'selected':''}>${esc(name(z))}</option>`).join('')}`; };
/* Called from fieldsHTML with the field; null when the field is an ordinary one. */
function plainField(f,val,vals,id,lbl,help){
  const keep=`<input type="hidden" id="${id}" data-f="${f.id}" value="${esc(val??'')}">`;
  if(f.look==='shifts') return `<div class="fld pl-shifts" data-pl="shifts"><span class="lbl">${lbl}</span>${keep}${plShifts(val).map((r,i)=>`<div class="pl-shift" role="group" aria-label="Shift ${i+1}"><div><input class="pl-in" type="date" data-plk="date" value="${esc(r.date)}" aria-label="Shift ${i+1} date"><button type="button" class="row-act" data-plx="${i}" aria-label="Remove shift ${i+1}">×</button></div><div><label>Start<input class="pl-in" type="time" data-plk="start" value="${esc(r.start)}"></label><label>End<input class="pl-in" type="time" data-plk="end" value="${esc(r.end)}"></label><label>Break (min)<input class="pl-in" type="number" min="0" max="1440" step="1" data-plk="rest" value="${esc(r.rest)}"></label></div></div>`).join('')}${plLink('data-pladd="shift"','Add a shift')}${help}</div>`;
  if(f.look==='dates'){ const days=String(val??'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
    return `<div class="fld pl-dates" data-pl="dates"><label for="pl-day">${lbl}</label>${keep}<div class="pl-row"><input class="pl-in" type="date" id="pl-day">${plLink('data-pladd="day"','Add')}</div>${days.length?`<ul>${days.map((d,i)=>`<li>${esc(/^\d{4}-\d{2}-\d{2}$/.test(d)?plDate(d,{weekday:'short',day:'numeric',month:'short',year:'numeric'}):d)}<button type="button" class="row-act" data-plx="${i}" aria-label="Remove ${esc(d)}">×</button></li>`).join('')}</ul>`:''}${help}</div>`; }
  if(f.look==='zone') return `<div class="fld"><label for="${id}">${lbl}</label><div class="input sel"><select id="${id}" data-f="${f.id}">${plZones(String(val??''))}</select></div>${help}</div>`;
  if(f.look==='over') return ''; // drawn beside its first half
  if(f.over) return `<div class="fld pl-frac" role="group" aria-label="${lbl}"><span class="lbl">${lbl}</span><div><input class="pl-in" type="number" step="1" id="${id}" data-f="${f.id}" value="${esc(val??'')}" aria-label="${lbl}, top number"><span aria-hidden="true">/</span><input class="pl-in" type="number" step="1" id="f-${f.over}" data-f="${f.over}" value="${esc(vals[f.over]??'')}" aria-label="${lbl}, bottom number"></div>${help}</div>`;
  return null;
}
/* Under a field: things to try, keys that write a function, or parts to add to the text. */
const plainExtra=(f,id)=>(f.keys?`<div class="pl-keys" role="group" aria-label="Add to the calculation">${PL_KEYS.map(([k,t])=>`<button type="button" data-plput="${esc(t)}" data-plto="${id}">${k}</button>`).join('')}</div>`:'')
  +(f.tryit?`<div class="pl-try"><span>Try</span>${f.tryit.map(t=>plLink(`data-plset="${esc(t)}" data-plto="${id}"`,t)).join('')}</div>`:'')
  +(f.parts?(setTimeout(plainPreview,0),`<div class="pl-try"><span data-plwhere>${/Right$/.test(id)?'Add to center':'Add'}</span>${PL_TOKENS.slice(0,f.parts).map(([n,t])=>plLink(`data-plput="${t}" data-plto="${id.replace(/Right$/,'Centre')}"`,n)).join('')}</div><p class="help" data-plprev></p>`):'');
{
  const tell=i=>i.dispatchEvent(new Event('input',{bubbles:true}));
  const redraw=(box,focus)=>{ const spec=st.spec, f=spec.fields.find(x=>x.look===box.dataset.pl), ts=tstate(spec); if(!f) return; const id='f-'+f.id, help=f.help?`<div class="help">${esc(f.help)}</div>`:'';
    box.outerHTML=plainField(f,ts.values[f.id],ts.values,id,esc(f.label),help); const n=focus&&$(focus); if(n) n.focus(); };
  const rowsOf=box=>$$('.pl-shift',box).map(r=>Object.fromEntries($$('[data-plk]',r).map(i=>[i.dataset.plk,i.value])));
  const write=(box,text)=>{ const i=$('[data-f]',box); i.value=text; tell(i); };
  const press=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-pladd="shift"]'))){ const box=q('[data-pl]'), rows=rowsOf(box), last=rows.at(-1), d=last&&last.date?new Date(Date.parse(last.date+'T00:00Z')+864e5).toISOString().slice(0,10):tzNow(tzHere()).date;
      rows.push(last?{...last,date:d}:{date:d,start:'09:00',end:'17:00',rest:'30'}); write(box,plShiftText(rows)); redraw(box,'.pl-shift:nth-last-child(1 of .pl-shift) [data-plk="date"]'); }
    else if((el=q('[data-pladd="day"]'))){ const box=q('[data-pl]'), i=$('#pl-day'), h=$('[data-f]',box), days=h.value.split('\n').filter(Boolean); if(!i.value) return i.focus();
      if(!days.includes(i.value)) write(box,[...days,i.value].sort().join('\n')); redraw(box,'#pl-day'); }
    else if((el=q('[data-plx]'))){ const box=q('[data-pl]'), n=+el.dataset.plx, h=$('[data-f]',box); write(box,box.dataset.pl==='shifts'?plShiftText(rowsOf(box).filter((_,i)=>i!==n)):h.value.split('\n').filter((_,i)=>i!==n).join('\n')); redraw(box,'[data-pladd]'); }
    else if((el=q('[data-plset]'))){ const i=$('#'+el.dataset.plto); i.value=el.dataset.plset; tell(i); i.focus(); }
    else if((el=q('[data-plput]'))){ let i=$('#'+el.dataset.plto); const near=plLast&&plLast.isConnected&&plLast.closest('.fields')===i.closest('.fields')&&el.closest('.pl-try')&&/^f-[hf](Left|Centre|Right)$/.test(plLast.id)?plLast:i; i=near;
      const a=i.selectionStart??i.value.length, b=i.selectionEnd??a; i.setRangeText(el.dataset.plput,a,b,'end'); tell(i); i.focus(); }
    else return; e.preventDefault(); };
  let plLast=null;
  document.addEventListener('focusin',e=>{ const t=e.target; if(t.matches&&t.matches('input[data-f]')){ plLast=t; const m=/^f-[hf](Left|Centre|Right)$/.exec(t.id), w=m&&$('[data-plwhere]',t.closest('.fields')); if(w) w.textContent=`Add to ${m[1].toLowerCase().replace('centre','center')}`; } });
  document.addEventListener('click',press);
  document.addEventListener('keydown',e=>{ if((e.key==='Enter'||e.key===' ')&&e.target.matches&&e.target.matches('a.link[role=button][data-pladd],a.link[role=button][data-plset],a.link[role=button][data-plput]')) press(e); else if(e.key==='Enter'&&e.target.id==='pl-day') $('[data-pladd="day"]').click(); });
  document.addEventListener('input',e=>{ const t=e.target; if(t.dataset&&t.dataset.plk){ const box=t.closest('[data-pl]'); write(box,plShiftText(rowsOf(box))); } });
  // The well beside a color opens the Mac's own color picker.
  document.addEventListener('input',e=>{ const t=e.target; if(t.dataset&&'plwell' in t.dataset){ const i=$('[data-fk="hex"][data-f]',t.closest('.fld')); i.value=t.value.toUpperCase(); tell(i); } else if(t.dataset&&t.dataset.fk==='hex'&&/^#[0-9a-f]{6}$/i.test(t.value)){ const w=$('[data-plwell]',t.closest('.fld')); if(w) w.value=t.value; } });
}

/* ── answers ── */
const plNum=v=>{ const s=String(v); if(!/^-?\d+(\.\d+)?$/.test(s)) return null; const n=Number(s), a=Math.abs(n); if(!Number.isFinite(n)||a>=1e15) return null;
  return n.toLocaleString(undefined,/\./.test(s)&&/\.\d{5,}$|\d{4,}\./.test(s)?{maximumFractionDigits:a>=1?3:6,...(a&&a<1e-4?{maximumSignificantDigits:4}:{})}:{maximumFractionDigits:20}); };
const plSpan=s=>{ const parts=String(s).split(/,\s*/), some=parts.filter(p=>!/^0 /.test(p)); return (some.length?some:parts.slice(-1)).map(p=>p.replace(/^1 (year|month|week|day)s$/,'1 $1')).join(', '); };
const plSum=s=>s.replace(/_/g,' ').replace(/\bpi\b/g,'π').replace(/\s*\*\s*/g,' × ').replace(/\^2/g,'²').replace(/\^3/g,'³').replace(/sqrt\(([\d.]+|π)\)/g,'√$1').replace(/sqrt/g,'√').replace(/ \/ /g,' ÷ ');
const plCap=s=>s.replace(/_/g,' ').replace(/^./,c=>c.toUpperCase());
/* Each row on screen: [label, value, value to copy when it differs, small text]. */
function plainItems(spec,items){
  const id=spec.id, get=l=>{ const x=items.find(i=>i[0]===l); return x&&x[1]; }; let out=items;
  if(id==='geometry') out=items.map(([n,v])=>{ const m=/^(\S+) (\w+)(?:\^(\d))?(?: \((.*)\))?$/.exec(v); return m?[plCap(n),`${plNum(m[1])??m[1]} ${m[2]}${m[3]==='2'?'²':m[3]==='3'?'³':''}`,m[1],m[4]?plSum(m[4]):'']:[plCap(n),v]; });
  else if(id==='age_calculator') out=items.map(([n,v])=>n==='Age'?[n,plSpan(v)]:/^\d{4}-\d\d-\d\d$/.test(v)?[n,plDate(v)]:[n,v]);
  else if(id==='date_difference') out=[...items.filter(i=>i[0]!=='Direction').map(([n,v])=>/ and /.test(n)?[n,plSpan(v)]:[n,v]),.../back|before|past|negative/i.test(get('Direction')||'')?[['Order','The end date comes first']]:[]];
  else if(id==='work_hours') out=[...items.slice(0,1).map(([n])=>[n,plHours(+get('Total minutes'))]),...items.slice(0,1).filter(([,v])=>/\./.test(v)).map(([,v])=>['As a decimal',v]),...items.slice(2).map(([n,v])=>{ const m=/(\d{4})-W(\d\d)$/.exec(n); if(!m) return [n,v];
    const j4=Date.UTC(+m[1],0,4), mon=j4-((new Date(j4).getUTCDay()+6)%7)*864e5+(+m[2]-1)*6048e5; return [`Week of ${plDate(new Date(mon).toISOString().slice(0,10),{day:'numeric',month:'long'})}`,plHours(parseInt(v,10))]; })];
  else if(id==='business_days') out=items.filter(([n,v])=>!/holiday/i.test(n)||+v);
  else if(id==='quadratic_solver') out=[...items.filter(i=>i[0]==='Roots').map(([,v])=>v==='None'?['Solution',get('Type')]:[/ and /.test(v)?'x is either':'x is',v.split(' and ').map(r=>plNum(r)??r).join(' or '),v]),...items.filter(([n])=>n==='Discriminant'||n==='Type'&&get('Roots')!=='None')];
  else if(id==='descriptive_statistics') out=[...items.filter(i=>i[0]==='Mean'),...items.filter(i=>i[0]!=='Mean')];
  else if(id==='weighted_average') out=items.filter(([n,v])=>n!=='Blank values skipped'||+v);
  else if(id==='fractions_ratios') out=items.filter(([n,v])=>n!=='Whole number'&&!(n==='Mixed number'&&v===get('Simplified fraction'))).map(([n,v])=>n==='Simplified fraction'?[n,v.replace(/\/1$/,''),v]:[n,v]).filter(([n,v],i,a)=>!i||v!==a[0][1]);
  else if(id==='cagr') out=items.map(([n,v])=>n==='Growth multiple'?['Grew to',`${plNum(Number(v).toFixed(2))}× the start`,v]:[n,v]);
  else if(id==='math_eval') out=items.map(([n,v])=>[plSum(n),v]);
  if(!/^(age_|date_|work_|business|geometry|quadratic|descriptive|weighted|fractions|cagr|roi|math_|gcd)/.test(id)) return out;
  return out.map(([n,v,full,sub])=>{ const s=full===undefined?plNum(v):null; return s!==null&&s!==String(v)?[n,s,String(v),sub]:[n,v,full,sub]; });
}
const plLabel=x=>esc(x[0])+(x[3]?`<small>${esc(x[3])}</small>`:''), plFull=x=>x[2]!==undefined&&x[2]!==x[1]?` data-full="${esc(x[2])}"`:'';
/* What is drawn for a result: the saved, copied and downloaded result is never changed. */
function plainResult(r,spec){
  if(spec.id==='math_eval'&&r.kind==='text'){ const i=String(r.text).lastIndexOf(' = '); if(i>0) r={...r,kind:'kv',items:[[r.text.slice(0,i),r.text.slice(i+3)]]}; }
  if(r.kind!=='kv'||!Array.isArray(r.items)) return r;
  return {...r,title:/^(Latest result|Difference)$/.test(r.title||'')?'':r.title,items:plainItems(spec,r.items)};
}
const plainError=m=>m.replace(/ times use the form HH:MM\.| needs a start time, an end time and optional break minutes\./,' needs a start and an end time.').replace('A time zone needs a date on every row','Add a date to every shift.');
/* Strength in words; the number of bits is for those who want it. */
const plStrength=b=>!Number.isFinite(b)?'—':b<50?'Weak':b<70?'Fair':b<100?'Strong':'Very strong';
/* Header, footer and page numbers: what the text prints as, and which box a part goes into. */
function plainPreview(){ const box=$('#tfields [data-plprev]'); if(!box) return; const spec=st.spec, v=tstate(spec).values, say=t=>String(t||'').replaceAll('{n}','3').replaceAll('{total}','20').replaceAll('{date}',v.dateFormat||'').replaceAll('{file}','Report').trim();
  const ids=v.band?['Left','Centre','Right'].map(x=>v.band[0].toLowerCase()+x):['template'], out=ids.map(k=>say(v[k])).filter(Boolean); const text=out.length?`Prints as: ${out.join('  ·  ')}`:'Nothing to print yet.'; if(box.textContent!==text) box.textContent=text; }
document.addEventListener('input',()=>setTimeout(plainPreview,0));
