/* ── Pick, don't type (owner, 2026-12-22: "why not give what we support as options"): units, money, page choices, header and
   footer parts, table filters and moments in time are chosen from what OfficeKit supports. Each control writes the same field
   value as the typed box it replaces, so requests, History and downloads keep their shape. ── */

/* ── units: [id in the API, name, how it is written in the request, words people type] ── */
const UNITS={
  length:['Length',[['kilometer','kilometers','km'],['meter','meters','m'],['centimeter','centimeters','cm'],['millimeter','millimeters','mm'],['mile','miles','mi'],['yard','yards','yd'],['foot','feet','ft',"'"],['inch','inches','in','"'],['nautical_mile','nautical miles','nautical mile','nmi']]],
  mass:['Weight',[['kilogram','kilograms','kg','kilo kilos'],['gram','grams','g'],['milligram','milligrams','mg'],['tonne','metric tons','tonne','ton tons tonnes'],['pound','pounds','lb','lbs'],['ounce','ounces','oz']]],
  temperature:['Temperature',[['celsius','degrees Celsius','°C','c celsius'],['fahrenheit','degrees Fahrenheit','°F','f fahrenheit'],['kelvin','kelvin','K']]],
  volume:['Volume and cooking',[['liter','liters','l','litre litres'],['milliliter','milliliters','ml','cc'],['cup_us','cups','cup US','cup'],['tablespoon_us','tablespoons','tbsp US','tbsp tbsps tablespoon'],['teaspoon_us','teaspoons','tsp US','tsp tsps teaspoon'],['fluid_ounce_us','fluid ounces','floz US','floz fl_oz fl._oz fluid_ounce'],['pint_us','pints','pt US','pint'],['quart_us','quarts','qt US','qt quart'],['gallon_us','gallons','gal US','gal gals gallon'],['cubic_meter','cubic meters','m3','m³'],['fluid_ounce_imperial','UK fluid ounces','floz imperial'],['pint_imperial','UK pints','pt imperial'],['quart_imperial','UK quarts','qt imperial'],['gallon_imperial','UK gallons','gal imperial']]],
  area:['Area',[['square_meter','square meters','m2','m² sqm'],['square_foot','square feet','ft2','ft² sqft sq_ft sq_feet'],['acre','acres','acre'],['hectare','hectares','ha'],['square_kilometer','square kilometers','km2','km²'],['square_mile','square miles','mi2','mi²'],['square_yard','square yards','yd2','yd²'],['square_centimeter','square centimeters','cm2','cm²'],['square_millimeter','square millimeters','mm2','mm²']]],
  speed:['Speed',[['kilometer_per_hour','kilometers per hour','km/h','kph kmh kmph'],['mile_per_hour','miles per hour','mph'],['meter_per_second','meters per second','m/s'],['foot_per_second','feet per second','foot per second','ft/s'],['knot','knots','kt']]],
  time:['Time',[['second','seconds','s','sec secs'],['minute','minutes','min','mins'],['hour','hours','h','hr hrs'],['day','days','d'],['week','weeks','wk'],['year_365d','years (365 days)','yr365','yr yrs year years'],['millisecond','milliseconds','ms'],['microsecond','microseconds','us','µs'],['nanosecond','nanoseconds','ns']]],
  digital_storage:['Data size',[['MB','megabytes (MB)','MB','megabyte'],['GB','gigabytes (GB)','GB','gigabyte'],['TB','terabytes (TB)','TB','terabyte'],['kB','kilobytes (KB)','kB','KB kilobyte'],['byte','bytes','B'],['bit','bits','b'],['Mb','megabits (Mb)','Mb','megabit'],['Gb','gigabits (Gb)','Gb','gigabit'],['Tb','terabits (Tb)','Tb','terabit'],['kb','kilobits (Kb)','kb','kilobit'],['MiB','mebibytes (MiB)','MiB','mebibyte'],['GiB','gibibytes (GiB)','GiB','gibibyte'],['TiB','tebibytes (TiB)','TiB','tebibyte'],['KiB','kibibytes (KiB)','KiB','kibibyte'],['Mib','mebibits (Mib)','Mib','mebibit'],['Gib','gibibits (Gib)','Gib','gibibit'],['Tib','tebibits (Tib)','Tib','tebibit'],['Kib','kibibits (Kib)','Kib','kibibit']]],
  energy:['Energy',[['kilocalorie','kilocalories (food calories)','kcal'],['kilojoule','kilojoules','kj'],['joule','joules','j'],['calorie','calories','cal'],['kilowatt_hour','kilowatt hours','kWh'],['watt_hour','watt hours','Wh'],['megawatt_hour','megawatt hours','MWh'],['megajoule','megajoules','MJ'],['mJ','millijoules','mJ'],['btu_it','BTU','btu'],['btu_thermochemical','BTU, thermochemical','btu th'],['calorie_15c','calories at 15 °C','cal15'],['calorie_it','calories, steam table','cal it'],['electronvolt','electronvolts','ev']]],
  power:['Power',[['kilowatt','kilowatts','kW'],['watt','watts','w'],['mechanical_horsepower','horsepower','hp'],['metric_horsepower','metric horsepower','ps'],['btu_per_hour','BTU per hour','btu/h'],['megawatt','megawatts','MW'],['gigawatt','gigawatts','GW'],['milliwatt','milliwatts','mW']]],
  pressure:['Pressure',[['psi','pounds per square inch (psi)','psi'],['bar','bar','bar','bars'],['kilopascal','kilopascals','kPa'],['pascal','pascals','Pa'],['megapascal','megapascals','MPa'],['mPa','millipascals','mPa'],['atmosphere','atmospheres','atm'],['mmhg','millimeters of mercury','mmhg'],['inch_of_mercury','inches of mercury','inhg'],['millibar','millibars','mbar'],['torr','torr','torr']]],
  force:['Force',[['newton','newtons','N'],['kilonewton','kilonewtons','kN'],['pound_force','pounds of force','lbf'],['kilogram_force','kilograms of force','kgf'],['MN','meganewtons','MN'],['millinewton','millinewtons','mN'],['dyne','dynes','dyn']]],
  frequency:['Frequency',[['hertz','hertz','Hz'],['kilohertz','kilohertz','kHz'],['megahertz','megahertz','MHz'],['gigahertz','gigahertz','GHz'],['terahertz','terahertz','thz'],['millihertz','millihertz','mHz'],['revolutions_per_minute','revolutions per minute (rpm)','rpm']]],
  angle:['Angle',[['degree','degrees','deg','°'],['radian','radians','rad'],['arcminute','arcminutes','arcmin'],['arcsecond','arcseconds','arcsec'],['gradian','gradians','gon'],['turn','full turns','turn','turns']]],
  typography:['Type size',[['pixel','pixels','px'],['point','points','pt'],['rem','rem (16 pixels)','rem']]]
};
const UNIT_TO={kilometer:'mile',mile:'kilometer',meter:'foot',foot:'meter',centimeter:'inch',inch:'centimeter',yard:'meter',kilogram:'pound',pound:'kilogram',gram:'ounce',ounce:'gram',celsius:'fahrenheit',fahrenheit:'celsius',kelvin:'celsius',cup_us:'milliliter',tablespoon_us:'milliliter',teaspoon_us:'milliliter',fluid_ounce_us:'milliliter',milliliter:'cup_us',liter:'gallon_us',gallon_us:'liter',pint_us:'liter',quart_us:'liter',GB:'MB',TB:'GB',hour:'minute',day:'hour',week:'day',watt:'mechanical_horsepower',degree:'radian'};
const unCat=id=>UNITS[id]?UNITS[id][1]:[], unOf=(cat,id)=>unCat(cat).find(u=>u[0]===id);
const unOne=n=>n.replace(/^feet\b/,'foot').replace(/\bfeet$/,'foot').replace(/^inches\b/,'inch').replace(/^(square |UK |full |metric |nautical |fluid )?(\w+?)s\b/,(m,a,b)=>/^(cel|torr|hz)/.test(b)?m:(a||'')+b).replace('UK fluid ounces','UK fluid ounce').replace('square feet','square foot').replace('degree Celsiu$','degree Celsius');
const unSay=(n,name)=>Math.abs(Number(n))===1?unOne(name):name;
const UN_WORD=(()=>{ const m=new Map(), put=(k,v)=>{ if(k&&!m.has(k)) m.set(k,v); };
  // The exact spelling first (Mb and MB differ), then the same words in any case.
  for(const low of [0,1]) for(const [cat,[,us]] of Object.entries(UNITS)) for(const [id,name,token,words] of us) for(const w of [token,id,name.replace(/ \(.*\)$/,''),unOne(name).replace(/ \(.*\)$/,''),...(words||'').split(' ')]) put(low?w.toLowerCase().replace(/_/g,' '):w,[cat,id]);
  return m; })();
/* "2 cups" → {n:'2', cat:'volume', unit:'cup_us'}; the unit is missing when it is not one of ours. */
function unRead(q){ const m=/^\s*([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(.*?)\s*$/.exec(String(q??'')); if(!m) return null;
  const w=m[2].replace(/\.$/,'').replace(/metre/g,'meter'), hit=UN_WORD.get(w)||UN_WORD.get(w.toLowerCase().replace(/[_\s]+/g,' ')); return {n:m[1],text:m[2],cat:hit&&hit[0],unit:hit&&hit[1]}; }
const unTo=(cat,from,to)=>to&&to!==from&&unOf(cat,to)?to:UNIT_TO[from]&&unOf(cat,UNIT_TO[from])?UNIT_TO[from]:(unCat(cat).find(u=>u[0]!==from)||[])[0];
const unCap=s=>s.replace(/^./,c=>c.toUpperCase());
const unOpts=(cat,on)=>unCat(cat).map(([id,n])=>`<option value="${id}" ${id===on?'selected':''}>${esc(unCap(n.replace(/^degrees /,'')))}</option>`).join('');
const chSel=(id,opts,label,row)=>`<div class="fld${row?' ch-row':''}"><label for="${id}">${label}</label><div class="input sel"><select id="${id}">${opts}</select></div></div>`;
function unFields(f,val,vals){
  const r=unRead(val)||{n:'',cat:'length',unit:'kilometer'}, cat=r.cat||vals.unCat||'length', unit=r.unit||vals.unFrom||unCat(cat)[0][0], to=unTo(cat,unit,vals.unTo);
  Object.assign(vals,{unCat:cat,unFrom:unit,unTo:to});
  return `<div class="ch-units"><input type="hidden" id="f-query" data-f="query" value="${esc(val??'')}">
    ${chSel('un-cat',Object.entries(UNITS).map(([id,[n]])=>`<option value="${id}" ${id===cat?'selected':''}>${esc(n)}</option>`).join(''),'What to convert')}
    <div class="fld"><label for="un-amt">Amount</label><div class="input"><input id="un-amt" inputmode="decimal" maxlength="64" value="${esc(r.unit||!r.text?r.n:val)}" spellcheck="false" autocomplete="off" aria-describedby="un-err"></div><p class="help" id="un-err" role="alert" hidden></p><div class="pl-try ch-typed"><span>Or type</span>${f.tryit.map(t=>plLink(`data-unset="${esc(t)}"`,t)).join('')}</div></div>
    ${chSel('un-from',unOpts(cat,unit),'From')}${chSel('un-to',unOpts(cat,to),'To')}
    <div class="pl-try">${plLink('data-unswap','Swap them')}</div></div>`;
}
/* The answer first, then the same amount in every other unit. */
function unPaint(ts,el){
  const r=ts.result, q=unRead(ts.values.query); if(!r||!q||!q.unit) return false;
  const rows=(r.items||[]).map(it=>{ const x=String(it.s||'').toLowerCase(), sym=String(it.t).replace(/^\S+ /,''), u=unCat(q.cat).find(u=>u[0]===it.u)||unCat(q.cat).find(u=>u[0]===it.s||u[0]===sym||u[2]===sym)||unCat(q.cat).find(u=>u[0].toLowerCase()===x.replace(/ /g,'_')||u[0].toLowerCase()===sym.toLowerCase().replace(/ /g,'_')); return u&&{id:u[0],name:u[1],n:String(it.t).split(' ')[0],copy:it.t}; }).filter(Boolean);
  const order=unCat(q.cat).map(u=>u[0]), to=unTo(q.cat,q.unit,ts.values.unTo), top=rows.find(x=>x.id===to)||rows[0]; if(!top) return false;
  const say=x=>`${plNum(x.n)??x.n} ${unSay(x.n,x.name)}`, rest=rows.filter(x=>x!==top).sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id));
  el.innerHTML=`<div class="rcard rise"><div class="rbody"><div class="kv"><div class="hero"><span>${esc(`${plNum(q.n.replace(/,/g,''))??q.n} ${unSay(q.n,unOf(q.cat,q.unit)[1])} is`)}</span><b class="${say(top).length>22?'long':''}" data-full="${esc(top.copy)}">${esc(say(top))}</b><a class="link ch-copy" data-pccopy="${esc(top.copy)}">Copy</a></div></div>
    ${rest.length?`<div class="pcx-tcap">In other units</div><div class="ug">${rest.map(x=>`<button type="button" data-pccopy="${esc(x.copy)}" aria-label="Copy ${esc(say(x))}"><b>${esc(plNum(x.n)??x.n)}</b><span>${esc(unSay(x.n,x.name))}</span>${ico('copy')}</button>`).join('')}</div>`:''}</div></div>`;
  return true;
}

/* ── money: the sign in front of an amount picks the currency for every calculator ── */
const CURRENCIES=[['USD','US dollar'],['EUR','Euro'],['GBP','British pound'],['INR','Indian rupee'],['CAD','Canadian dollar'],['AUD','Australian dollar'],['NZD','New Zealand dollar'],['JPY','Japanese yen'],['CNY','Chinese yuan'],['KRW','South Korean won'],['SGD','Singapore dollar'],['HKD','Hong Kong dollar'],['CHF','Swiss franc'],['SEK','Swedish krona'],['NOK','Norwegian krone'],['DKK','Danish krone'],['PLN','Polish zloty'],['AED','UAE dirham'],['SAR','Saudi riyal'],['ZAR','South African rand'],['BRL','Brazilian real'],['MXN','Mexican peso'],['TRY','Turkish lira'],['IDR','Indonesian rupiah'],['PHP','Philippine peso'],['THB','Thai baht'],['MYR','Malaysian ringgit'],['NGN','Nigerian naira']];
const money=n=>OfficeKitResults.usd(n);
/* 80000 is shown as 80,000. Typed or pasted text may be grouped either way: 1,234.56 and 1.234,56 are the same amount. */
const moneyShow=v=>{ const m=/^(-?)(\d+)(\.\d*)?$/.exec(String(v??'')); return m?m[1]+m[2].replace(/\B(?=(\d{3})+$)/g,',')+(m[3]||''):String(v??''); };
const moneyRead=s=>{ const t=String(s).replace(/[\s\u00a0'’]|\p{Sc}/gu,''), c=t.lastIndexOf(','), d=t.lastIndexOf('.');
  return c>d&&(d>=0||/^-?\d+,\d{1,2}$/.test(t)&&!/^-?\d{1,3}(,\d{3})+$/.test(t))?t.replace(/\./g,'').replace(',','.'):(t.match(/\./g)||[]).length>1&&c<0?t.replace(/\./g,''):t.replace(/,/g,''); };
const curPick=()=>`<span class="pre ch-cur"><span aria-hidden="true">${esc(OfficeKitResults.sign())}</span><select data-cur aria-label="Currency">${CURRENCIES.map(([c,n])=>`<option value="${c}" ${c===OfficeKitResults.currency()?'selected':''}>${esc(n)} (${c})</option>`).join('')}</select></span>`;
/* Which answers of the calculators without a sign of their own are money. */
const MONEY={vat_salestax:/./,simple_interest:/./,margin_markup:/^Profit$/,break_even:/^(Contribution|Revenue)/,depreciation:/./,roi:/^(Net gain|Total cost)/,everyday_percentages:/sale price|after discount|sav/i};
function moneyResult(r,spec,vals){
  const re=MONEY[spec.id]; if(!re||r.kind!=='kv'||spec.id==='everyday_percentages'&&!/^Discount/.test(vals.mode||'')) return r;
  const on=v=>{ const s=String(v), n=nlNum(s); return /\d/.test(s)&&!/[%$€£₹]/.test(s)&&Number.isFinite(n)?money(n):v; };
  return {...r,items:r.items.map(x=>re.test(x[0])&&on(x[1])!==x[1]?[x[0],on(x[1]),String(x[1]),x[3]]:x),...(r.table&&spec.id==='depreciation'?{table:{...r.table,caption:'Year by year',rows:r.table.rows.map(w=>w.map((c,i)=>i?on(c):c))}}:{})};
}

/* ── pages ── */
const PAGE_WAYS=[['all','All pages'],['first','First page'],['rest','All but the first page'],['last','Last page'],['odd','Odd pages'],['even','Even pages'],['pick','Pages I choose…']];
const PAGE_WAY=new WeakMap(), pageWay=v=>PAGE_WAY.get(v)||(String(v.pages||'').trim()?'pick':'all');
const pageCount=ts=>{ const m=/([\d,]+) pages?\b/.exec((ts.files[0]&&ts.files[0].meta)||''); return m?+m[1].replace(/,/g,''):0; };
const pageList=s=>{ const out=new Set(); for(const t of String(s||'').split(',')){ const m=/^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(t); if(m) for(let i=+m[1];i<=Math.min(+(m[2]||m[1]),+m[1]+2000);i++) out.add(i); } return out; };
const pageText=set=>{ const out=[]; for(const n of [...set].sort((a,b)=>a-b)){ const l=out.at(-1); if(l&&l[1]===n-1) l[1]=n; else out.push([n,n]); } return out.map(([a,b])=>a===b?a:`${a}-${b}`).join(', '); };
/* Writes the chosen way as page numbers. Returns what to say when it cannot be done yet, so a run never falls back to all pages. */
function pagesApply(spec,ts){
  const f=(spec.fields||[]).find(x=>x.id==='pages'); if(!f||f.showIf) return '';
  const v=ts.values, way=pageWay(v), n=pageCount(ts);
  if(way==='all'){ v.pages=''; return ''; }
  if(way==='pick') return String(v.pages||'').trim()?'':'Choose at least one page.';
  if(way==='first'){ v.pages='1'; return ''; }
  if(!n){ v.pages=''; return ts.countBad?'OfficeKit could not count the pages of this PDF. Choose the pages yourself instead.':'Counting the pages…'; }
  if((way==='rest'||way==='even')&&n<2){ v.pages=''; return 'This PDF has only one page.'; }
  v.pages=way==='rest'?pageText(Array.from({length:n-1},(_,i)=>i+2)):way==='last'?String(n):Array.from({length:n},(_,i)=>i+1).filter(i=>i%2===(way==='odd'?1:0)).join(',');
  return v.pages.length>4096?`${way==='odd'?'Odd':'Even'} pages work for PDFs up to about 1,700 pages. Choose a range instead.`:'';
}
/* The boxes write to their own field, so every part of a split has them too. */
const pageUsed=(ts,to)=>/^g\d/.test(to)?new Set(Object.keys(ts.values).filter(k=>/^g\d+pages$/.test(k)&&k!==to&&(st.spec.fields||[]).some(f=>f.id===k)).flatMap(k=>[...pageList(ts.values[k])])):new Set();
const pageGrid=(ts,val,to)=>{ const n=pageCount(ts), on=pageList(val), used=pageUsed(ts,to); return n>1&&n<=200&&!(/^g\d/.test(to)&&OfficeKitData.source==='real')?`<div class="ch-pages" role="group" aria-label="Pages">${Array.from({length:n},(_,i)=>`<label><input type="checkbox" data-pgpick="${i+1}" data-pgto="${to}" ${on.has(i+1)?'checked':used.has(i+1)?'disabled title="Already in another part"':''}><span>${i+1}</span></label>`).join('')}</div>`:''; };
/* The count arrives with the file, after the fields are drawn. */
const pageGridSync=ts=>$$('#tfields input[data-f$="pages"]:not([type=hidden])').forEach(i=>{ const used=pageUsed(ts,i.dataset.f); $$('[data-pgpick]',i.closest('.fld')).forEach(c=>{ c.disabled=!c.checked&&used.has(+c.dataset.pgpick); c.title=c.disabled?'Already in another part':''; }); const at=i.closest('.input'), old=$('.ch-pages',i.closest('.fld')), n=pageCount(ts), html=pageGrid(ts,i.value,i.dataset.f);
  if((old?old.children.length:0)===(html?n:0)) return; if(old) old.outerHTML=html; else at.insertAdjacentHTML('afterend',html); });
function pagesField(f,val,vals,id,help){
  const own=f.id!=='pages'||!!f.showIf, way=own?'pick':pageWay(vals), name=esc(f.label.replace(/ \(.*\)$/,'')), ts=tstate(st.spec);
  const pick=way==='pick'?fxField({...f,placeholder:'1-3, 5'},st.spec,val??'',id,own?name:'Page numbers','','text','','').replace(/<\/div>$/,()=>`${pageGrid(ts,val,f.id)}${own?help:''}</div>`):'';
  return own?pick:`<div class="ch-pgs">${chSel('pg-way',PAGE_WAYS.map(([k,l])=>`<option value="${k}" ${k===way?'selected':''}>${l}</option>`).join(''),name,1)}${pick||`<input type="hidden" id="${id}" data-f="pages" value="${esc(val??'')}">`}${help}</div>`;
}

/* ── header and footer: what goes in each corner ── */
const SLOTS=[['','Nothing'],['{n}','Page number'],['Page {n} of {total}','Page 3 of 20'],['{date}','Today’s date'],['{file}','File name']];
const usesDate=v=>['Left','Centre','Right'].some(x=>String(v[(v.band==='Header'?'h':'f')+x]||'').includes('{date}'));
/* The four ways the date can print, shown with today's own date. */
const dateSays=()=>{ const d=new Date(), p=n=>String(n).padStart(2,'0'), y=d.getFullYear(), m=p(d.getMonth()+1), a=p(d.getDate()); return {'8 Dec 2026':`${d.getDate()} ${d.toLocaleDateString('en-US',{month:'short'})} ${y}`,'2026-12-08':`${y}-${m}-${a}`,'08/12/2026':`${a}/${m}/${y} (day first)`,'12/08/2026':`${m}/${a}/${y} (month first)`}; };
const SLOT_OWN=new WeakMap(), slotOwn=(v,id)=>(SLOT_OWN.get(v)||new Set()).has(id)||!SLOTS.some(s=>s[0]===String(v[id]??''));
/* In a person's own text the parts read as [Date]; what is sent keeps {date}. */
const partsIn=s=>PL_TOKENS.reduce((t,[n,k])=>t.replaceAll(k,`[${n}]`),String(s??'')), partsOut=s=>PL_TOKENS.reduce((t,[n,k])=>t.replaceAll(`[${n}]`,k),String(s));
const ownBox=(f,val,id,say,head='')=>`<div class="fld">${head}<input type="hidden" id="${id}" data-f="${f.id}" value="${esc(val??'')}"><div class="input"><input id="own-${f.id}" data-own="${id}" maxlength="128" value="${esc(partsIn(val))}" placeholder="Type the text" aria-label="${say}" spellcheck="false" autocomplete="off"></div><div class="pl-try"><span>Add</span>${PL_TOKENS.slice(0,f.parts||4).map(([n])=>plLink(`data-plput="[${n}]" data-plto="own-${f.id}"`,n)).join('')}</div></div>`;
function slotField(f,val,vals,id){
  const own=slotOwn(vals,f.id);
  return `<div class="ch-slot">${chSel('sl-'+f.id,SLOTS.map(([t,l])=>`<option value="${esc(t)}" ${!own&&t===String(val??'')?'selected':''}>${esc(l)}</option>`).join('')+`<option value="*" ${own?'selected':''}>My own text…</option>`,esc(f.label),1)}${own
    ?ownBox(f,val,id,`${esc(f.label)}, my own text`)
    :`<input type="hidden" id="${id}" data-f="${f.id}" value="${esc(val??'')}">`}${/Right$/.test(f.id)?(setTimeout(plainPreview,0),'<p class="help" data-plprev></p>'):''}</div>`;
}

/* ── table filters: a column, a test and a value; each one added is a chip ── */
const FILTER_WAYS=[['eq','is','='],['ne','is not','!='],['contains','contains','contains'],['gt','is more than','>'],['lt','is less than','<'],['ge','is at least','>='],['le','is at most','<='],['blank','is blank'],['not_blank','is not blank']];
const FILT={column:'',op:'eq',value:''}, fbBlank=op=>/blank/.test(op);
/* cols: names; seen(column): values in it; conds: [{column, op, value}]. */
function filterHTML(cols,seen,conds){
  if(!cols.includes(FILT.column)) Object.assign(FILT,{column:cols[0]||'',value:''});
  const all=[...new Set(seen(FILT.column).map(x=>String(x??'')).filter(x=>x.trim()))], vals=[...all].sort().slice(0,50), sizes=all.length>0&&all.every(x=>/^[^\w\s]?\s*[+-]?[\d.,]+%?$|^\d{4}-\d\d-\d\d/.test(x.trim())), ways=FILTER_WAYS.filter(w=>sizes||!/^[gl][te]$/.test(w[0]));
  if(!ways.some(w=>w[0]===FILT.op)) FILT.op='eq'; const blank=fbBlank(FILT.op);
  return `<div class="fb"><span class="faint">Show rows where</span><div class="input sel"><select data-fb="column" aria-label="Column">${cols.map(c=>`<option ${c===FILT.column?'selected':''}>${esc(c)}</option>`).join('')}</select></div><div class="input sel"><select data-fb="op" aria-label="Test">${ways.map(([k,l])=>`<option value="${k}" ${k===FILT.op?'selected':''}>${l}</option>`).join('')}</select></div>${blank?'':`<div class="input fb-v"><input data-fb="value" data-sug="${esc(JSON.stringify(vals))}" aria-label="Value" placeholder="Value" value="${esc(FILT.value)}" spellcheck="false" autocomplete="off"></div>`}<a class="link acc" role="button" tabindex="0" data-fbadd>Add filter</a></div>
    ${conds.length?`<div class="fb-on">${conds.map((c,i)=>`<span class="fb-chip">${esc(`${c.column} ${(FILTER_WAYS.find(w=>w[0]===c.op)||['',c.op])[1]}${fbBlank(c.op)?'':` ${c.value}`}`)}<button type="button" class="row-act" data-fbrm="${i}" aria-label="Remove this filter">×</button></span>`).join('')}</div>`:''}`;
}
/* conds() reads the list, set(list) keeps it and redraws; redraw() only draws. */
function filterBind(root,conds,set,redraw){
  const box=$('.fb',root); if(!box) return;
  const add=()=>{ const v=FILT.value.trim(), i=$('[data-fb="value"]',box); if(!fbBlank(FILT.op)&&!v){ i.focus(); return; } if(conds().length>=10){ toast('Up to 10 filters at once.'); return; }
    const c={column:FILT.column,op:FILT.op}; if(!fbBlank(FILT.op)) c.value=v; FILT.value=''; set([...conds(),c]); };
  box.addEventListener('input',e=>{ const k=e.target.dataset.fb; if(!k) return; e.stopPropagation(); FILT[k]=e.target.value; if(k!=='value'){ if(k==='column') FILT.value=''; redraw(); const n=$(`[data-fb="${k}"]`); if(n) n.focus(); } });
  box.addEventListener('keydown',e=>{ if(e.key==='Enter'&&e.target.closest('[data-fb="value"],[data-fbadd]')){ e.preventDefault(); add(); } });
  $('[data-fbadd]',box).addEventListener('click',e=>{ e.stopPropagation(); add(); });
  $$('[data-fbrm]',root).forEach(b=>b.addEventListener('click',e=>{ e.stopPropagation(); set(conds().filter((_,i)=>i!==+b.dataset.fbrm)); }));
}

/* ── a moment in time: a calendar and a clock, or the number computers use ── */
const tmLocal=ms=>{ const d=new Date(ms), p=(n,w=2)=>String(n).padStart(w,'0'), y=d.getFullYear(); return y>=1&&y<=9999?`${p(y,4)}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`:''; };
const tmSay=(ms,zone)=>new Intl.DateTimeFormat(undefined,{dateStyle:'full',timeStyle:'medium',timeZone:zone}).format(ms);
const tmInputs=S=>`<div class="fields two"><div class="fld"><div class="dv-lrow"><label for="dvt-when">Date and time</label><a class="link" data-dvt="now">Now</a></div><div class="input"><input type="datetime-local" step="1" id="dvt-when"></div></div><div class="fld"><div class="dv-lrow"><label for="dvt-in">Or a timestamp <span class="faint" id="dvt-unit"></span></label></div><div class="input"><input id="dvt-in" maxlength="64" value="${esc(S.text)}" placeholder="Paste a number or a date" spellcheck="false" autocomplete="off"></div></div></div>`;
/* [name, text, what Copy copies, zone when it can be removed] */
const tmRows=(ms,here,zones,ago)=>[['Your time',tmSay(ms,here),tmSay(ms,here)],...zones.map(z=>[TZ_SHOWN[z]||tzCity(z),tmSay(ms,z),tmSay(ms,z),z]),['UTC',tmSay(ms,'UTC'),tmSay(ms,'UTC')],['From now',ago],['For code',new Date(ms).toISOString().replace('.000Z','Z'),new Date(ms).toISOString().replace('.000Z','Z')],['Seconds',String(Math.floor(ms/1000)),String(Math.floor(ms/1000))],['Milliseconds',String(ms),String(ms)]];
const tmTable=rows=>`<table class="tb dv-rows"><tbody>${rows.map(x=>`<tr><td class="faint">${esc(x[0])}</td><td class="dv-wrap">${esc(x[1])}</td><td class="dv-acts">${x[3]?`<button class="row-act" data-dvt-rm="${esc(x[3])}">Remove</button>`:''}${x[2]?`<button class="row-act" data-dvt-copy="${esc(x[0])}" data-val="${esc(x[2])}">Copy</button>`:''}</td></tr>`).join('')}</tbody></table>`;
const tmSync=ms=>{ const w=$('#dvt-when'); if(w&&document.activeElement!==w) w.value=ms===null?'':tmLocal(ms); };
const tmPicked=v=>{ const ms=new Date(v).getTime(); return Number.isFinite(ms)?String(Math.floor(ms/1000)):''; };

/* ── one place for the controls above ── */
function chooseField(f,val,vals,id,lbl,help){
  if(f.look==='units') return unFields(f,val,vals);
  if(/^(g\d+)?pages$/.test(f.id)&&f.type==='text') return pagesField(f,val,vals,id,help);
  if(/^[hf](Left|Centre|Right)$/.test(f.id)) return slotField(f,val,vals,id);
  if(f.parts){ setTimeout(plainPreview,0); return ownBox(f,val,id,lbl,`<label for="own-${f.id}">${lbl}</label>`).replace(/<\/div>$/,()=>'<p class="help" data-plprev></p></div>'); }
  if(f.id==='dateFormat'){ if(!usesDate(vals)) return ''; f.say=dateSays(); }
  return null;
}
{
  const tell=(i,v)=>{ i.value=v; i.dispatchEvent(new Event('input',{bubbles:true})); }, vals=()=>tstate(st.spec).values;
  const unWrite=()=>{ const v=vals(), a=$('#un-amt').value.trim(), typed=/[^\d.,+\-\s]/.test(a.replace(/^([\d.,+-]+)[eE][+-]?\d+$/,'$1'));
    if(typed){ const r=unRead(a); if(r&&r.unit&&(r.unit!==v.unFrom||r.cat!==v.unCat)){ Object.assign(v,{unCat:r.cat,unFrom:r.unit,unTo:unTo(r.cat,r.unit,v.unTo)}); $('#un-cat').value=r.cat; $('#un-from').innerHTML=unOpts(r.cat,r.unit); $('#un-to').innerHTML=unOpts(r.cat,v.unTo); }
      tell($('#f-query'),r&&r.unit?`${r.n} ${unOf(r.cat,r.unit)[2]}`:a); return; }
    tell($('#f-query'),a?`${a} ${unOf(v.unCat,v.unFrom)[2]}`:''); };
  const unDraw=(q,focus)=>{ const v=vals(), r=unRead(q); v.query=r&&r.unit?`${r.n} ${unOf(r.cat,r.unit)[2]}`:q; redrawFields(st.spec); const n=focus&&$(focus); if(n) n.focus(); };
  const press=e=>{ const q=s=>e.target.closest&&e.target.closest(s); let el;
    if((el=q('[data-unset]'))) unDraw(el.dataset.unset,'#un-amt');
    else if(q('[data-unswap]')){ const v=vals(), was=v.unFrom, n=$('#un-amt').value.trim(); v.unFrom=v.unTo; v.unTo=was; unDraw(`${n||1} ${unOf(v.unCat,v.unFrom)[2]}`); }
    else return; e.preventDefault(); };
  document.addEventListener('click',press);
  document.addEventListener('keydown',e=>{ if((e.key==='Enter'||e.key===' ')&&e.target.matches&&e.target.matches('[data-unset],[data-unswap]')) press(e); });
  document.addEventListener('input',e=>{ const t=e.target; if(!t.id&&!t.dataset) return;
    if(t.id==='un-amt') unWrite();
    else if(t.dataset.pgpick){ const to=t.dataset.pgto, on=pageList(vals()[to]), n=+t.dataset.pgpick; t.checked?on.add(n):on.delete(n); tell($('#f-'+to),pageText(on)); }
    else if(t.dataset.own) tell($('#'+t.dataset.own),partsOut(t.value));
    else if(/^f-[hf](Left|Centre|Right)$/.test(t.id)){ if(usesDate({...vals(),[t.id.slice(2)]:t.value})!==!!$('#f-dateFormat')) setTimeout(()=>{ const box='#own-'+t.id.slice(2), was=$(box), at=was&&was.selectionStart; redrawFields(st.spec); const n=$(box); if(n&&at!=null){ n.focus(); n.setSelectionRange(at,at); } },0); }
    else if(/^f-(g\d+)?pages$/.test(t.id)&&e.isTrusted){ const on=pageList(t.value); $$(`[data-pgto="${t.id.slice(2)}"]`).forEach(c=>{ c.checked=on.has(+c.dataset.pgpick); }); } });
  document.addEventListener('change',e=>{ if(e.target.dataset&&'money' in e.target.dataset) e.target.value=moneyShow(moneyRead(e.target.value)); });
  document.addEventListener('change',e=>{ const t=e.target, v=st.spec&&st.view==='tool'?vals():null; if(!v||!t.dataset) return;
    if(t.id==='un-amt'){ const r=unRead(v.query); if(r&&r.unit&&t.value.trim()!==r.n) t.value=r.n; }
    else if(t.id==='un-cat'){ const id=unCat(t.value)[0][0]; v.unTo=''; unDraw(`${(unRead(v.query)||{n:'1'}).n} ${unOf(t.value,id)[2]}`,'#un-cat'); }
    else if(t.id==='un-from'){ if(t.value===v.unTo) v.unTo=v.unFrom; unDraw(`${(unRead(v.query)||{n:'1'}).n} ${unOf(v.unCat,t.value)[2]}`,'#un-from'); }
    else if(t.id==='un-to'){ const was=v.unTo; v.unTo=t.value; if(t.value===v.unFrom) unDraw(`${(unRead(v.query)||{n:'1'}).n} ${unOf(v.unCat,was)[2]}`,'#un-to'); else paintResult(st.spec); }
    else if('cur' in t.dataset){ OfficeKitResults.setCurrency(t.value); redrawFields(st.spec); recompute(st.spec,true); }
    else if(t.id==='pg-way'){ const pick=t.value==='pick'; if(pick) pagesApply(st.spec,tstate(st.spec)); PAGE_WAY.set(v,t.value); if(!pick) pagesApply(st.spec,tstate(st.spec)); redrawFields(st.spec); const n=$(pick?'#f-pages':'#pg-way'); if(n) n.focus(); }
    else if(/^sl-[hf]/.test(t.id)){ const id=t.id.slice(3), own=SLOT_OWN.get(v)||new Set(); SLOT_OWN.set(v,own); if(t.value==='*') own.add(id); else { own.delete(id); v[id]=t.value; } redrawFields(st.spec); const n=$(t.value==='*'?`#own-${id}`:`#sl-${id}`); if(n) n.focus(); }
  });
}

/* ── split: the same number of pages in each new PDF, 2 to 50 of them ── */
const SPLIT_EVERY='Every few pages';
const splitEvery=ts=>{ const n=pageCount(ts), k=Math.floor(+ts.values.every), parts=Math.ceil(n/k); return k>0&&parts>=2&&parts<=50?Array.from({length:parts},(_,i)=>{ const a=i*k+1, b=Math.min(n,a+k-1), p=a===b?`${a}`:`${a}-${b}`; return {name:`pages-${p}.pdf`,pageRanges:p}; }):[]; };
const splitBlock=ts=>{ const n=pageCount(ts), k=Math.floor(+ts.values.every); return ts.countBad?'OfficeKit could not count the pages of this PDF. Choose the pages yourself instead.':!n?'Counting the pages…':!(k>0)?'Type how many pages each PDF gets.':n<2?'This PDF has only one page.':Math.ceil(n/k)<2?`This PDF has ${n} pages. Use a smaller number to get at least 2 PDFs.`:Math.ceil(n/k)>50?`That makes ${Math.ceil(n/k)} PDFs. Use ${Math.ceil(n/50)} or more pages in each.`:''; };
