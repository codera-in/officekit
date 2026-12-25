/* Tool pages: one renderer that draws each tool from its own spec (real fields, limits, action and result),
   plus the bespoke screens in bespoke.js for editors and scan-review-act tools. */
const TS={}; // per-tool state, kept while the prototype is open
function tstate(spec){
  if(TS[spec.id]) return TS[spec.id];
  const v={}; (spec.fields||[]).forEach(f=>v[f.id]=f.default!==undefined?f.default:f.type==='toggle'?false:f.type==='seg'||f.type==='select'?(f.options||[])[0]:'');
  const inp=spec.input||{}; let text='',text2='';
  if(inp.kind==='text'){ text=typeof inp.sample==='string'?inp.sample:(inp.sampleText||''); }
  if(inp.kind==='two-texts'){ const sm=inp.sample; if(Array.isArray(sm)){text=sm[0]||'';text2=sm[1]||''} else if(sm&&sm.a!==undefined){text=sm.a;text2=sm.b} else if(spec.result&&spec.result.lines){ text=spec.result.lines.filter(l=>l[0]!=='+').map(l=>l[1]).join('\n'); text2=spec.result.lines.filter(l=>l[0]!=='-').map(l=>l[1]).join('\n'); } }
  let tab=spec.tabs?spec.tabs[0]:null; if(spec.tabs&&spec.openOn&&spec.tabs.includes(spec.openOn)) tab=spec.openOn;
  return TS[spec.id]={values:v,text,text2,files:[],files2:[],result:null,error:null,busy:false,tab,stale:false};
}
function fallbackSpec(t){ return {id:t.id,lede:t.d,layout:'form',input:{kind:'files',zone:'Drop files here',sample:[{name:'Sample file',meta:'1 file'}]},fields:[],action:'Run',result:{kind:'file',title:'Result',download:true}}; }

function openTool(id,rerender){
  if(BYID[SAME[id]]) id=SAME[id];
  const t=BYID[id]; if(!t) return;
  const spec=SPECS[id]||fallbackSpec(t);
  st.tool=t; st.spec=spec; winAway(false); closePal();
  if(!rerender){ st.recent=[id,...st.recent.filter(x=>x!==id)].slice(0,8); }
  const parts=[[groupOf(t),'cat:'+groupOf(t)],[nameOf(t)]]; parts.tip=spec.lede||t.d; parts.set=TOOL_SET[t.id]||CAT_SET[t.c]; crumbs(parts);
  if($('#caplbl')) $('#caplbl').textContent=t.n, $('#capdesc').textContent=(isFree(t)?'Free · ':'')+'From the code: '+(spec.src||'registry').slice(0,140);
  $$('#scenes button').forEach(b=>b.setAttribute('aria-pressed','false'));
  const v=$('#v-tool'); v.innerHTML='';
  show('tool');
  if(spec.custom&&BESPOKE[spec.custom]){ BESPOKE[spec.custom](spec,v,t); }
  else drawTool(spec,v,t);
  hydrate(v); countButtons(); addRelated(v,t);
}

/* ── links between places: each tool names its settings, and the tools people use next ── */
const CAT_SET={'Audio & Dictation':['dictation','Dictation settings'],'Ergonomics':['ergonomics','Ergonomics settings']};
const TOOL_SET={clipboard_manager:['clipboard','Clipboard settings'],screenshot_editor:['screenshots','Screenshot settings'],window_layouts:['windows','Window settings'],storage_analyzer:['storage','Storage settings'],dup_finder:['storage','Storage settings'],global_launcher:['launcher','Launcher settings'],image_text:['screenshots','Screenshot settings']};
const RELATED=(()=>{ const groups=[['voice_transcription','meeting_notes','speech_coach'],['color_converter','color_reader','image_palette'],['storage_analyzer','dup_finder','applications'],['system_resources','startup_items','security_check'],['pdf_merge','pdf_split','pdf_compress'],['image_compress','image_resize','image_converter'],['clipboard_manager','global_launcher'],['screenshot_editor','image_text','image_compress'],['window_layouts','system_resources']], m={};
  groups.forEach(g=>g.forEach(id=>{ m[id]=[...new Set([...(m[id]||[]),...g.filter(x=>x!==id)])]; })); return m; })();
function addRelated(v,t){
  if(v._mo) v._mo.disconnect();
  const rel=(RELATED[t.id]||[]).filter(id=>BYID[id]).slice(0,4);
  if(!rel.length) return;
  const html=`<div class="related"><span class="lbl">Often used with</span>${rel.map(id=>`<a class="link" data-tool="${id}">${esc(callOf(BYID[id]))}</a>`).join('')}</div>`;
  const put=()=>{ const host=$('.tool',v); if(host&&!$('.related',host)) host.insertAdjacentHTML('beforeend',html); };
  put(); v._mo=new MutationObserver(put); v._mo.observe(v,{childList:true});
}

/* ── generic drawing ── */
function lockLine(t){ return !needsKey(t)?'':`<div class="freeline" style="margin:0 0 16px">${ico('lock')}<span><b style="color:var(--ink);font-weight:600">${esc(callOf(t))}</b> is part of the full version. Look around freely; running it asks you to activate.</span><a class="link acc" data-act="activate">Activate</a></div>`; }
function tabsHTML(spec,ts){ return spec.tabs?`<div class="ttabs" role="tablist">${spec.tabs.map(x=>`<button role="tab" aria-selected="${x===ts.tab}" data-ttab="${esc(x)}">${esc(x)}</button>`).join('')}</div>`:''; }
function drawTool(spec,v,t){
  const ts=tstate(spec), L=spec.layout||'form', kind=(spec.input||{}).kind;
  const lede=`<p class="lede">${esc(spec.lede||t.d)}</p>`;
  if(L==='calc'){
    v.innerHTML=`${lockLine(t)}<div class="tool calc"><div class="nl-sum" id="tresult"></div><div class="nl-in"><header>${nlArt(nlPic(t.id))}<h1>${esc(callOf(t))}${nlStar(t.id)}</h1><p>${esc(spec.lede||t.d)}</p></header><div class="fields" id="tfields">${fieldsHTML(spec,ts)}</div></div></div>`;
  } else {
    v.innerHTML=`<div class="tool ${L==='wide'?'wide':''}" style="${L==='wide'?'max-width:980px':''}">${tabsHTML(spec,ts)}${lede}${lockLine(t)}<div id="tinput">${inputHTML(spec,ts)}</div>${(spec.fields||[]).filter(f=>!f.hidden).length?`<div class="card" style="margin-top:12px"><h2>Options</h2><div class="fields ${(spec.fields||[]).length>3?'two':''}" id="tfields">${fieldsHTML(spec,ts)}</div></div>`:''}<div class="result" id="tresult"></div></div>`;
  }
  if(spec.live||(kind==='none'&&spec.compute)) recompute(spec,true);
  else{ if(kind==='none'&&!ts.result&&spec.result) ts.result=spec.result; /* loads on open, as the app does */ if(ts.result) paintResult(spec); }
  bar(spec);
}
function inputHTML(spec,ts){
  const inp=spec.input||{}, k=inp.kind;
  if(k==='files'||k==='folder'){
    const btnLabel=(inp.links&&inp.links[0])||(k==='folder'?'Choose folder…':'Choose files…');
    const extra=(inp.links||[]).slice(1).map(l=>`<a class="link" data-tact="choose">${esc(l)}</a>`).join(' ');
    if(!ts.files.length) return `<div class="drop" data-drop>${'<span class="di">'+ico(k==='folder'?'folder':'drop')+'</span>'}<div><b>${esc(inp.zone||(k==='folder'?'Drop a folder here':'Drop files here'))}</b><span>${esc(inp.hint||(inp.accept||[]).join(', '))}</span>${extra?`<span style="margin-top:6px">${extra}</span>`:''}</div><button class="btn" data-tact="choose">${ico('plus')}${esc(btnLabel)}</button></div>`;
    return `<div class="flist">${ts.files.map((f,i)=>`<div class="frow"><span class="n">${i+1}</span>${inp.reorder?`<span class="grip" title="Drag to reorder">${ico('grip')}</span>`:''}<span class="ftype ${ftype(f.name)}">${ext(f.name)}</span><div class="fn"><b>${esc(f.name)}</b><span>${esc(f.meta||'')}</span></div><button class="x" data-rm="${i}" aria-label="Remove ${esc(f.name)}">${ico('x')}</button></div>`).join('')}
      ${inp.multiple?`<div class="addmore">${ico('plus')}<a class="link" data-tact="choose">Add more</a><span>${esc(inp.hint||'')}</span></div>`:''}</div>`;
  }
  if(k==='two-files'){
    const L=inp.labels||['File A','File B'];
    return `<div class="pair">${[0,1].map(i=>{const f=(i?ts.files2:ts.files)[0];return f?`<div class="flist"><div class="frow"><span class="ftype ${ftype(f.name)}">${ext(f.name)}</span><div class="fn"><b>${esc(f.name)}</b><span>${esc(L[i])} · ${esc(f.meta||'')}</span></div><button class="x" data-rm2="${i}" aria-label="Remove">${ico('x')}</button></div></div>`:`<div class="drop" data-drop style="min-height:96px"><span class="di">${ico('drop')}</span><div><b>${esc(L[i])}</b><span><a class="link" data-tact="choose2" data-slot="${i}">${esc((inp.links||[])[i]||'Choose file…')}</a></span></div></div>`}).join('')}</div>${inp.zone?`<p class="faint" style="font-size:12.5px;margin-top:8px">${esc(inp.zone)}</p>`:''}`;
  }
  if(k==='text') return `<div class="fld">${inp.label?`<label>${esc(inp.label)}</label>`:''}<textarea class="ta" id="ttext" placeholder="${esc(inp.placeholder||'Paste text…')}" spellcheck="false">${esc(ts.text)}</textarea>${inp.hint?`<div class="help">${esc(inp.hint)}</div>`:''}</div>`;
  if(k==='two-texts'){ const L=inp.labels||['Original','Changed'],P=inp.placeholders||['','']; return `<div class="pair"><div class="fld"><label>${esc(L[0])}</label><textarea class="ta" id="ttext" placeholder="${esc(P[0])}" spellcheck="false">${esc(ts.text)}</textarea></div><div class="fld"><label>${esc(L[1])}</label><textarea class="ta" id="ttext2" placeholder="${esc(P[1])}" spellcheck="false">${esc(ts.text2)}</textarea></div></div>${inp.hint?`<p class="faint" style="font-size:12.5px;margin-top:6px">${esc(inp.hint)}</p>`:''}`; }
  return '';
}
const ext=n=>{const m=/\.([a-z0-9]+)$/i.exec(n||'');return m?m[1].toUpperCase().slice(0,4):'FILE'};
const ftype=n=>{const e=ext(n).toLowerCase();return e==='pdf'?'pdf':/^(jpe?g|png|heic|webp|gif|tiff?|bmp|avif|svg)$/.test(e)?'img':/^(docx?|pages|rtf|md|html?)$/.test(e)?'doc':/^(xlsx?|csv|tsv|numbers)$/.test(e)?'xls':/^(m4a|mp3|wav|aac|mov|mp4)$/.test(e)?'aud':/^(zip|tar|gz|tgz|7z|rar|zipx)$/.test(e)?'zip':e==='file'?'dir':'txt'};
function shown(f,vals){ if(f.hidden) return false; const s=f.showIf; if(!s) return true; const v=vals[s.field]; return Array.isArray(s.is)?s.is.includes(v):v===s.is; }
function flabel(f,vals){ if(f.labelBy){ const m=f.labelBy.map||{}; return m[vals[f.labelBy.field]]||f.label; } return f.label; }
function fieldsHTML(spec,ts){
  const vals=ts.values; let lastGroup=null;
  return (spec.fields||[]).filter(f=>shown(f,vals)).map(f=>{
    const id='f-'+f.id, val=vals[f.id], lbl=esc(flabel(f,vals)), help=f.help&&f.help!=='In the ⓘ note'?`<div class="help">${esc(f.help)}</div>`:'';
    let head=''; if(f.group&&f.group!==lastGroup){ head=`<div class="fgroup">${esc(f.group)}${f.gone?`<a class="link" data-pcsplit="${f.gone}">Remove</a>`:''}</div>`; lastGroup=f.group; }
    let c=plainField(f,val,vals,id,lbl,help);
    if(c!==null) return c&&head+c;
    const popup=f.type==='seg'&&(f.options.length>4||f.options.join('').length>30);
    if(popup) c=`<div class="fld"><label for="${id}">${lbl}</label><div class="input sel"><select id="${id}" data-f="${f.id}">${f.options.map(o=>`<option value="${esc(o)}" ${o===val?'selected':''}>${esc(f.say&&f.say[o]||o)}</option>`).join('')}</select></div>${help}</div>`;
    else if(f.type==='seg') c=`<div class="fld"><span class="lbl">${lbl}</span><div class="seg" role="group" aria-label="${lbl}">${f.options.map(o=>`<button aria-pressed="${o===val}" data-seg="${f.id}" data-v="${esc(o)}">${esc(f.say&&f.say[o]||o)}</button>`).join('')}</div>${help}</div>`;
    else if(f.type==='select') c=`<div class="fld"><label for="${id}">${lbl}</label><div class="input sel"><select id="${id}" data-f="${f.id}">${f.options.map(o=>`<option value="${esc(o)}" ${o===val?'selected':''}>${esc(f.say&&f.say[o]||o)}</option>`).join('')}</select></div>${help}</div>`;
    else if(f.type==='toggle') c=`<div class="fld"><div class="swrow" role="switch" aria-checked="${!!val}" tabindex="0" data-tog="${f.id}"><span>${lbl}</span><span class="sw"></span></div>${help}</div>`;
    else if(f.type==='textarea') c=`<div class="fld" style="grid-column:1/-1"><label for="${id}">${lbl}</label><textarea class="ta" style="min-height:90px" id="${id}" data-f="${f.id}" placeholder="${esc(f.placeholder||'')}">${esc(val)}</textarea>${help}</div>`;
    else if(f.type==='range') c=`<div class="fld"><label for="${id}">${lbl}</label><div class="rng"><input type="range" id="${id}" data-f="${f.id}" min="${f.min??0}" max="${f.max??100}" step="${f.step??1}" value="${esc(val)}"><output id="${id}-v" for="${id}">${esc(val)}</output></div>${help}</div>`;
    else if(f.type==='color') c=`<div class="fld"><label for="${id}">${lbl}</label><div class="input"><input type="color" id="${id}" data-f="${f.id}" value="${esc(val||'#4f46e5')}" style="flex:none;width:28px;height:24px"><span class="mono" style="margin-left:8px">${esc(val)}</span></div>${help}</div>`;
    else { const type=f.type==='number'?'number':f.type==='date'||f.type==='time'?f.type:f.type==='password'?'password':'text';
      const pre=f.type==='money'?curPick():'', unit=f.type!=='money'&&f.unit?`<span class="unit">${esc(f.unit)}</span>`:'';
      c=fxField(f,spec,val,id,lbl,help,type,pre,unit)||`<div class="fld"><label for="${id}">${lbl}</label><div class="input">${pre}<input id="${id}" data-f="${f.id}" ${f.type==='money'?`type="text" inputmode="decimal" data-money value="${esc(moneyShow(val))}"`:`type="${type}" value="${esc(val)}" ${f.min!==undefined?`min="${f.min}"`:''} ${f.max!==undefined?`max="${f.max}"`:''} ${f.step!==undefined?`step="${f.step}"`:type==='number'?'step="any"':''}`} ${f.maxLength?`maxlength="${f.maxLength}"`:''} placeholder="${esc(f.placeholder||'')}" spellcheck="false" autocomplete="off">${unit}</div>${help}</div>`; }
    const more=plainExtra(f,id);
    return head+(more?c.replace(/(<div class="help">[^]*?<\/div>)?<\/div>$/,(m,h)=>`${more}${h||''}</div>`):c);
  }).join('');
}

/* ── computing ── */
let rcT;
function recompute(spec,now){
  clearTimeout(rcT);
  const run=()=>{
    const ts=tstate(spec), t=BYID[spec.id];
    if(!canRun(t)){ ts.result=null; ts.error=null; paintResult(spec); bar(spec); return; }
    if(spec.compute){
      try{
        const text=spec.input&&spec.input.kind==='two-texts'?[ts.text,ts.text2]:ts.text;
        const r=spec.compute(coerce(spec,ts.values),text,ts.files.length?ts.files:(spec.input||{}).sample);
        ts.result=r||spec.result; ts.error=null;
      }catch(e){ ts.error=e.message||String(e); ts.result=null; }
    } else ts.result=spec.result;
    if(spec.input&&spec.input.kind==='text'&&!ts.text.trim()&&spec.compute){ ts.result=null; ts.error=null; }
    paintResult(spec); bar(spec);
  };
  now?run():(rcT=setTimeout(run,220));
}
function coerce(spec,vals){ const o={...vals}; (spec.fields||[]).forEach(f=>{ if((f.type==='number'||f.type==='money'||f.type==='range')&&o[f.id]!==''&&o[f.id]!==undefined&&o[f.id]!==null) o[f.id]=Number(o[f.id]); }); return o; }
function paintResult(spec){
  const ts=tstate(spec), el=$('#tresult'), t=BYID[spec.id]; if(!el) return;
  if(needsKey(t)&&spec.live){ el.innerHTML=`<div class="answer-empty"><div>${ico('lock')}<b>Activate OfficeKit to see the answer here</b><span style="font-size:13px">Calculators, converters and developer tools stay free.</span></div></div>`; hydrate(el); return; }
  if(ts.error){ el.innerHTML=`<div class="errline">${ico('info')}<span>${esc(ts.error)}</span></div>`; return; }
  if(!ts.result){ el.innerHTML=spec.layout==='calc'?`<div class="answer-empty"><div><b>Your answer appears here</b><span style="font-size:13px">Fill in the fields on the right.</span></div></div>`:''; return; }
  el.innerHTML=resultHTML(ts.result,spec,ts);
  countButtons();
}
const fmtCell=v=>v===null||v===undefined?'—':typeof v==='object'?JSON.stringify(v):String(v);
function resultHTML(r,spec,ts){
  r=plainResult(r,spec);
  const k=r.kind||'text', live=spec.live||(spec.input||{}).kind==='none';
  const head=(r.title||r.meta)&&k!=='kv'?`<div class="rhead">${live?'':`<span class="ok">${ico('check')}</span>`}<div><b>${esc(r.title||'')}</b>${r.meta?`<div class="m">${esc(r.meta)}</div>`:''}</div>${r.reveal?'<a class="link" data-tact="reveal">Show in Finder</a>':''}${!live&&spec.action?'<a class="link" data-tact="again" style="margin-left:'+(r.reveal?'0':'auto')+'">Do another</a>':''}</div>`:'';
  let b='';
  if(k==='kv'){ const it=r.items||[]; b=`<div class="kv">${r.title?`<div class="faint" style="font-size:12.5px;margin-bottom:6px">${esc(r.title)}</div>`:''}${it.length?`<div class="hero"><span>${plLabel(it[0])}</span><b class="${String(fmtCell(it[0][1])).length>22?'long':''}"${plFull(it[0])}>${esc(fmtCell(it[0][1]))}</b></div>`:''}${it.slice(1).map(x=>`<div class="row"><span>${plLabel(x)}</span><b${plFull(x)}>${esc(fmtCell(x[1]))}</b></div>`).join('')}</div>${r.formula?`<p class="mono faint" style="font-size:12px;margin-top:10px">${esc(r.formula)}</p>`:''}${r.table?tableHTML(r.table.columns||r.table.cols,r.table.rows):''}`; }
  else if(k==='text') b=`<pre class="out">${esc(r.text||'')}</pre>`;
  else if(k==='table') b=tableHTML(r.columns,r.rows);
  else if(k==='stats') b=`<div class="stats">${(r.items||[]).map(x=>`<div><span>${esc(x[0])}</span><b>${esc(fmtCell(x[1]))}</b></div>`).join('')}</div>`;
  else if(k==='list') b=`<div class="rlist">${(r.items||[]).map(x=>Array.isArray(x)?`<div class="li"><b>${esc(x[0])}</b><span>${esc(fmtCell(x[1]))}</span></div>`:typeof x==='string'?`<div class="li"><b>${esc(x)}</b></div>`:`<div class="li"><b>${esc(x.t||x.name||'')}</b><span>${esc(x.s||x.meta||'')}</span></div>`).join('')}</div>`;
  else if(k==='files') b=`<div class="rlist">${(r.items||[]).map(x=>`<div class="li"><span class="ftype ${ftype(x.name)}" style="width:22px;height:28px;font-size:7px">${ext(x.name)}</span><b>${esc(x.name)}</b><span>${esc(x.meta||'')}</span></div>`).join('')}</div>`;
  else if(k==='diff') b=`<div class="diff">${(r.lines||[]).map(l=>`<div class="${l[0]==='+'?'a':l[0]==='-'?'d':'s'}">${esc(l[1])}</div>`).join('')}</div>`;
  else if(k==='report') b=(r.sections||[]).map(s=>`<div style="margin-bottom:14px"><div style="font-weight:600;font-size:13px;margin-bottom:6px">${esc(s.h||s.title||'')}</div>${Array.isArray(s.items)?`<div class="kv">${s.items.map(x=>Array.isArray(x)?x[0]===''?`<div class="row"><span>${esc(fmtCell(x[1]))}</span></div>`:`<div class="row"><span>${esc(x[0])}</span><b>${esc(fmtCell(x[1]))}</b></div>`:`<div class="row"><span>${esc(typeof x==='object'?(x.t||JSON.stringify(x)):x)}</span></div>`).join('')}</div>`:s.text?`<p class="muted">${esc(s.text)}</p>`:''}${s.rows?tableHTML(s.columns,s.rows):''}</div>`).join('');
  else if(k==='chart'){ const it=r.items||[], mx=Math.max(...it.map(x=>+x[1]||0),1); b=`<div style="display:grid;gap:6px">${it.map(x=>`<div style="display:grid;grid-template-columns:140px 1fr 70px;gap:10px;align-items:center;font-size:13px"><span class="muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x[0])}</span><span style="height:14px;border-radius:4px;background:var(--chart);width:${(+x[1]/mx*100).toFixed(1)}%"></span><span class="mono faint" style="font-size:12px;text-align:right">${esc(fmtCell(x[1]))}</span></div>`).join('')}</div>`; }
  else if(k==='image') b=imageHTML(r,spec,ts);
  else if(k==='file') b=`<div style="display:flex;gap:14px;align-items:center"><span class="nl-file" aria-hidden="true">${OfficeKitLook.page(filePic(r.title||''))}</span><div class="muted" style="font-size:13.5px">${spec.action?(r.reveal?'Saved on this Mac.':'Ready to save.'):''} ${r.text?esc(r.text):''}</div></div>`;
  const note=r.note?`<div class="rnote">${ico('info')}<span>${esc(r.note)}</span></div>`:'';
  const receipt=live?'':`<div class="rfoot">${ico('mac')}Made on this Mac in 3.4 s · nothing uploaded · your original is unchanged</div>`;
  return `<div class="rcard rise">${head}<div class="rbody">${b}</div>${note}${receipt}</div>`;
}
function tableHTML(cols,rows){ if(!rows) return ''; const num=v=>/^[-+−]?[£$€₹]?[\d,.]+%?$/.test(String(v).trim()); return `<div style="overflow:auto;max-height:340px;margin-top:4px"><table class="tb"><thead><tr>${(cols||[]).map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0,12).map(r=>`<tr>${r.map(c=>`<td class="${num(c)?'r':''}">${esc(fmtCell(c))}</td>`).join('')}</tr>`).join('')}</tbody></table>${rows.length>12?`<p class="faint" style="font-size:12px;padding:6px 10px">${rows.length-12} more rows in the download</p>`:''}</div>`; }
function imageHTML(r,spec,ts){
  if(spec.id==='qr_generator'||/qr/i.test(r.title||'')){
    let h=0; const s=JSON.stringify(ts.values)+ts.text; for(const c of s) h=(h*31+c.charCodeAt(0))>>>0;
    const n=25, cells=[];
    const finder=(x,y)=>{ for(const [ox,oy] of [[0,0],[n-7,0],[0,n-7]]){ const dx=x-ox, dy=y-oy; if(dx>=0&&dx<7&&dy>=0&&dy<7) return (dx===0||dx===6||dy===0||dy===6||(dx>=2&&dx<=4&&dy>=2&&dy<=4))?1:0; } return -1; };
    for(let y=0;y<n;y++) for(let x=0;x<n;x++){ h=(h*1103515245+12345)>>>0; const f=finder(x,y); const on=f>=0?f:((h>>>16)&1); if(on) cells.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`); }
    const col=(ts.values.color||'#111');
    return `<div style="display:flex;gap:20px;align-items:center"><svg viewBox="-2 -2 29 29" width="180" height="180" style="background:#fff;border-radius:10px;box-shadow:0 0 0 .5px var(--line-2)" fill="${/^#/.test(col)?col:'#111'}" shape-rendering="crispEdges">${cells.join('')}</svg><div class="muted" style="font-size:13px">${esc(r.text||'')}</div></div>`;
  }
  return `<div style="height:220px;border-radius:10px;background:repeating-conic-gradient(var(--raised) 0 25%,var(--card) 0 50%) 0 0/16px 16px;display:grid;grid-template-columns:repeat(4,1fr);gap:6px;padding:10px">${Array.from({length:8},(_,i)=>`<span style="border-radius:6px;background:oklch(${68+i%3*6}% .09 ${200+i*20})"></span>`).join('')}</div>`;
}

/* ── the action bar ── */
function bar(spec){
  const ab=$('#abar'), act=$('#b-act'), cp=$('#b-copy'), dl=$('#b-dl'), s=$('#status');
  if(!spec){ ab.classList.remove('on'); return; }
  const ts=tstate(spec), t=BYID[spec.id], r=ts.result, live=spec.live||(spec.input||{}).kind==='none'&&spec.compute;
  if(spec.custom&&BESPOKE[spec.custom]&&!ts.generic){ return; }
  st.barFns={}; /* a generic bar owns its buttons: drop handlers a custom screen (ownBar) left behind */
  ab.classList.add('on'); s.className='status';
  cp.hidden=dl.hidden=true; act.hidden=false; act.disabled=false; act.className='btn primary';
  const kind=(spec.input||{}).kind;
  if((live||(!spec.action&&r))&&!ts.done){
    const isFiles=kind==='files'||kind==='folder'||kind==='two-files', noFiles=isFiles&&!ts.files.length;
    /* A live preview can still have its own action (Rename 6 files, Copy details): it then replaces Copy. */
    act.hidden=!spec.action;
    if(spec.action){ act.disabled=noFiles||!!ts.error; if(!ts.busy) act.innerHTML=`<span id="b-actl">${esc(spec.action)}</span><span class="kcs"><span class="kc">⌘</span><span class="kc">↩</span></span>`; }
    else if(r&&r.copy!==false&&(r.copy||spec.result&&spec.result.copy)) cp.hidden=false;
    if(r&&(r.download||spec.result&&spec.result.download)) dl.hidden=false;
    const how=kind==='none'?'Read from this Mac · nothing sent':isFiles?'Read on this Mac · nothing uploaded':'Updates as you type · on this Mac';
    s.innerHTML=needsKey(t)?`${ico('lock')}Part of the full version`:ts.error?'':noFiles&&r?`Showing a sample · ${kind==='folder'?'choose a folder':'choose files'} to see yours`:r?`${ico('check')}${how}`:kind==='text'||kind==='two-texts'?'Paste text to see the result':'Fill in the fields to see the result';
    if(r&&!ts.error&&!noFiles) s.classList.add('ok');
  } else if(ts.done){
    act.hidden=true;
    if(r&&r.copy) cp.hidden=false;
    if(r&&r.download){ dl.hidden=false; dl.className='btn primary'; } else if(r&&r.copy){ cp.className='btn primary'; }
    s.innerHTML=`${ico('check')}<b>Done</b> · on this Mac in ${ts.took||'1.4'} s`; s.classList.add('ok');
  } else {
    dl.className='btn'; cp.className='btn';
    const label=(r&&r.actionLabel)||spec.action||(spec.enter?'':'Run');
    if(!label){ act.hidden=true; s.textContent='Press Enter to check'; }
    if($('#b-actl')) $('#b-actl').textContent=label;
    const need=(spec.input||{}).min||1;
    if(kind==='files'||kind==='folder'){ act.disabled=ts.files.length<Math.min(need,1); s.textContent=ts.files.length?`${ts.files.length} ${kind==='folder'?'folder':ts.files.length===1?'file':'files'} ready${ts.files.length<need?` · add ${need-ts.files.length===1?'one':need-ts.files.length} more`:''}`:`${kind==='folder'?'Choose a folder':'Choose files'} to begin`; if(ts.files.length<need) act.disabled=true; }
    else if(kind==='two-files'){ act.disabled=!(ts.files.length&&ts.files2.length); s.textContent=act.disabled?'Choose both files to begin':'Both files ready'; }
    else if(kind==='text'&&label){ act.disabled=!ts.text.trim(); s.textContent=act.disabled?'Paste text to begin':'Ready'; }
    else if(label) s.textContent='Ready';
    if(r&&r.actionDisabled) act.disabled=true;
    if(needsKey(t)){ s.innerHTML=`${ico('lock')}Activate to ${esc((l=>l[0].toLowerCase()+l.slice(1))(label||'run it'))}`; }
    if(ts.busy){ act.innerHTML=`<span class="spin"></span>${esc(busyLabel(label))}`; act.classList.add('busy'); s.textContent='Working on this Mac'; }
    else if(!act._cm) act.innerHTML=`<span id="b-actl">${esc(label)}</span><span class="kcs"><span class="kc">⌘</span><span class="kc">↩</span></span>`;
  }
  hydrate(ab); countButtons();
}
/* Run label while busy: "Merge PDFs" → "Merging PDFs…", "Split" → "Splitting…". */
function busyLabel(label){
  const w=String(label||'').trim().split(/\s+/)[0], lc=w.toLowerCase();
  const IRR={run:'Running',split:'Splitting',crop:'Cropping',cut:'Cutting',strip:'Stripping',trim:'Trimming',zip:'Zipping',stop:'Stopping',scan:'Scanning',set:'Setting',get:'Getting',plan:'Planning',map:'Mapping',tag:'Tagging',ocr:'Reading text'};
  if(!w) return 'Working…';
  let g=IRR[lc]||(/[^e]e$/.test(lc)?lc.slice(0,-1)+'ing':/ing$/.test(lc)?lc:lc+'ing');
  const rest=String(label).trim().slice(w.length);
  return g[0].toUpperCase()+g.slice(1)+rest+'…';
}
async function runAction(){
  const spec=st.spec, t=st.tool; if(!spec) return;
  if(BESPOKE_ACTION[spec.custom]&&!tstate(spec).generic) return BESPOKE_ACTION[spec.custom](spec);
  const ts=tstate(spec);
  if($('#b-act').disabled||ts.busy) return;
  if(!isFree(t)&&!gate(t.n,toolIcon(t),()=>{ openTool(t.id,true); runAction(); })) return;
  ts.busy=true; ts.pct=0; st.running=t.n; $('#actbadge').hidden=false; bar(spec);
  for(const p of [18,41,66,88,100]){ await sleep(230); ts.pct=p; if(st.spec===spec) bar(spec); }
  ts.busy=false; st.running=null; $('#actbadge').hidden=true;
  if(spec.compute){ try{ const text=spec.input.kind==='two-texts'?[ts.text,ts.text2]:ts.text; ts.result=spec.compute(coerce(spec,ts.values),text,ts.files.length?ts.files:spec.input.sample)||spec.result; ts.error=null; }catch(e){ ts.error=e.message; ts.result=null; } }
  else ts.result=spec.result;
  ts.done=!ts.error;
  if(st.spec===spec){ paintResult(spec); bar(spec); hydrate($('#v-tool')); }
}
function resetTool(spec){ const ts=tstate(spec); ts.done=false; ts.result=null; ts.files=[]; ts.files2=[]; ts.error=null; openTool(spec.id,true); }
