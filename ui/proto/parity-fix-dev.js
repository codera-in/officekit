/* ── Parity slice dev: Developer utilities (11 views), Markdown, Spreadsheet & Data Converter, Network diagnostics, Compare › Text ──
   Brought in line with today's app: one page per merged tool, its real controls, wording, limits and errors.
   Every search alias (Sort lines, Extract emails, Chart a table…) opens its merged page with the real preset.
   Lines marked "Prototype:" are review helpers that fill a sample the real app would leave empty. */

const DVT=['JSON & YAML','Base64','URL','JWT','Hash','Timestamp','Text','Lines','Find','Markdown','UUID'];
/* Text tools and code tools are two sets: Count words does not offer JWT, and Hash does not offer Markdown. */
const DV_TEXT=['Text','Lines','Find','Markdown'], dvSet=view=>DV_TEXT.includes(view)?DV_TEXT:DVT.filter(x=>!DV_TEXT.includes(x));
const DV_HOME={'JSON & YAML':'devtools_format',Base64:'developer_utilities',URL:'url_codec',JWT:'jwt_inspector',Hash:'developer_utilities',Timestamp:'timestamp_converter',Text:'text_metrics',Lines:'text_lines',Find:'text_find',Markdown:'markdown_editor',UUID:'uuid_generator'};
const DV_OF={devtools_format:'JSON & YAML',url_codec:'URL',jwt_inspector:'JWT',timestamp_converter:'Timestamp',uuid_generator:'UUID',
  text_metrics:'Text',text_case:'Text',text_slug:'Text',text_strip_html:'Text',text_smart_quotes:'Text',text_placeholder:'Text',
  text_lines:'Lines',text_dedupe_lines:'Lines',text_sort_lines:'Lines',text_reverse_lines:'Lines',text_shuffle_lines:'Lines',text_trim_lines:'Lines',text_remove_empty_lines:'Lines',
  text_find:'Find',text_find_replace:'Find',text_extract_emails:'Find',text_extract_links:'Find',text_extract_phones:'Find',
  markdown_editor:'Markdown',markdown_to_html:'Markdown',html_to_markdown:'Markdown',markdown_toc:'Markdown'};
const DV={last:null,jwtSeen:false};
const DVS={
  json:{text:'{"id": 1042, "name": "Quarterly report", "tags": ["finance", "q3"], "total": 1250.50, "draft": false}',view:'Pretty',indent:'2 spaces',file:null,err:null},
  b64:{op:'Encode Base64',text:'',key:'',out:'',status:'',err:''},
  url:{mode:'Component',plain:'name=Ada Lovelace&city=London, UK',enc:'',last:'plain'},
  jwt:{token:'',key:'',check:false,sig:''},
  ts:{text:'',zones:['Asia/Tokyo'],adding:false,zerr:''},
  text:{text:'',locale:'Standard',paras:'3 paragraphs',job:'',style:'Sentence case',quotes:'Curly',more:false},
  lines:{text:'  banana\napple\nCherry\n\nbanana\nitem 10\nitem 2\n   \napple\nitem 1  ',trim:false,removeEmpty:false,dedupe:false,ignoreCase:false,sort:'Off',then:'Keep'},
  find:{text:'Hi team, the Q3 review moved to 14 Oct. Send notes to dana.reyes@example.com or ops@example.org.\nAgenda: https://intranet.example.com/q3-review, and the deck at www.example.net/decks/q3.\nCall +44 20 7946 0958 or (415) 555-0132 if you cannot join. Budget is 12,500 for #q3review; cc @sam.\nReminder: dana.reyes@example.com owns the follow-ups.',mode:'Replace',find:'',replace:'',pattern:false,matchCase:false,wholeWords:false,kind:'Emails',userPattern:'',unique:true,sort:false},
  uuid:{version:'v4 random',count:'5',letters:'lowercase',namespace:'DNS name',name:'',list:null}
};
const dvFmt=n=>Number(n).toLocaleString('en-US');
const dvBytes=s=>new TextEncoder().encode(s).length;
const dvSize=b=>b<10240?`${dvFmt(b)} B`:`${(b/1024).toFixed(1)} KB`;
function dvTip(text){ const tip=$('#crumbs .tip'); if(tip) tip.textContent=text; }
function dvCopied(msg){ toast('Copied'); const s=$('#status'); if(s){ s.className='status ok'; s.innerHTML=ico('check')+esc(msg); } }
function dvSaved(name){ toast(`Saved ${name}.`); }
function dvStrip(view){ return `<div class="ttabs dv-strip" role="tablist" aria-label="${DV_TEXT.includes(view)?'Text tools':'Developer tools'}">${dvSet(view).map(x=>`<button role="tab" aria-selected="${x===view}" tabindex="${x===view?0:-1}" data-dvtab="${esc(x)}">${esc(x)}</button>`).join('')}</div>`; }
/* A field whose value is refused is marked and tied to the message beside it; both go when it is corrected (1.0.190). */
function dvBad(el,bad,msgId){ if(!el) return; if(bad){ el.setAttribute('aria-invalid','true'); el.setAttribute('aria-describedby',msgId); } else if(el.getAttribute('aria-describedby')===msgId){ el.removeAttribute('aria-invalid'); el.removeAttribute('aria-describedby'); } }
/* A page puts the caret in its main field when it opens (1.0.190: the JSON input, the data converter's input, the
   tool-choice search), so a paste needs no click first. The page settles for a moment after it opens (the view comes
   in, a list is drawn again, a sheet finishes closing), so the field is looked at for about a second: it gets the
   caret while nothing else has it. Never from under a sheet, the finder, setup or the tour, never from anything else
   on the page that has the keyboard, and not after a key or a press. */
function dvOpenFocus(sel,wait){
  let tries=0, user=false; const stop=()=>{ user=true; }, EV=['keydown','pointerdown'], end=()=>EV.forEach(k=>document.removeEventListener(k,stop,true));
  const step=()=>{ const i=$(sel), a=document.activeElement; if(user||tries++>=14||!i) return end();
    const held=['#sheet','#pal','#setup','#tourtip'].some(s=>{ const e=$(s); return e&&e.classList.contains('on'); });
    const free=!a||a===document.body||!a.getClientRects().length||!!a.closest('#sheet,#pal,#setup'); // nothing, something hidden, or what a sheet left behind
    if(a!==i&&!free) return end();
    if(a!==i&&!held&&i.getClientRects().length) i.focus({preventScroll:true});
    setTimeout(step,80); };
  EV.forEach(k=>document.addEventListener(k,stop,true)); setTimeout(step,wait||0);
}
function dvGo(view){
  if(view==='Base64'||view==='Hash'){ const ts=tstate(SPECS.developer_utilities); ts.view=view; DVS.b64.op=view==='Hash'?'Calculate hashes':'Encode Base64'; DVS.b64.out=''; DVS.b64.err=''; }
  openTool(DV_HOME[view],true);
}
function dvViewOf(spec){ if(spec.id==='developer_utilities') return tstate(spec).view||'Base64'; return DV_OF[spec.id]; }
const dvCk=(id,label,on,dis)=>`<span class="checkrow dv-ck" role="checkbox" aria-checked="${!!on}" ${dis?'aria-disabled="true"':''} tabindex="0" data-dvck="${id}"><span class="ck">${ico('check')}</span>${esc(label)}</span>`;
const dvSel=(id,opts,val,lbl,extra)=>`<div class="input sel dv-sel"><select data-dvsel="${id}" aria-label="${esc(lbl||id)}" ${extra||''}>${opts.map(o=>Array.isArray(o)?`<optgroup label="${esc(o[0])}">${o[1].map(x=>`<option ${x===val?'selected':''}>${esc(x)}</option>`).join('')}</optgroup>`:`<option ${o===val?'selected':''}>${esc(o)}</option>`).join('')}</select></div>`;

/* ── JSON: a port of the app's strict parser (keeps key order and number text, plain-language errors) ── */
const DV_JERR={trailing_comma:d=>['trailing comma',`JSON doesn't allow a comma before a closing ${d.closer===']'?'bracket':'brace'}.`],single_quotes:()=>['single quotes','JSON strings and keys need double quotes.'],
  unquoted_key:d=>[`unquoted key${d.word?` ${d.word}`:''}`,'JSON keys must be in double quotes.'],missing_comma:()=>['missing comma','Put a comma between two items.'],missing_colon:()=>['missing colon','A key needs a colon before its value.'],
  unexpected_end:()=>['the text ends too early','Something is not closed. Check for a missing }, ] or ".'],unexpected:d=>[`unexpected ${d.char?`"${d.char}"`:'character'}`,'This character cannot appear here in JSON.'],
  comment:()=>['comment',"JSON doesn't allow comments. Remove the // or /* */ text."],bad_string:()=>['line break or control character in a string','Write line breaks as \\n inside a string.'],
  bad_escape:()=>['invalid escape','Only \\" \\\\ \\/ \\b \\f \\n \\r \\t and \\uXXXX are allowed in a string.'],bad_number:()=>['invalid number','Numbers cannot have leading zeros, a trailing dot, or NaN and Infinity.'],
  bad_word:d=>[`"${d.word}" is not a JSON value`,'Use true, false, null, a number, or a string in double quotes.'],duplicate_key:d=>[`key "${d.key}" appears twice`,'Each key may appear only once in an object.'],
  trailing_text:()=>['extra text after the JSON','Only one JSON value is allowed. Wrap several values in [ ].'],too_deep:()=>['nested too deeply','More than 128 levels of nesting are not supported.'],too_many_nodes:()=>['too many values','More than 100,000 values are not supported.']};
const DV_JFIX={trailing_comma:'Remove it',single_quotes:'Use double quotes',unquoted_key:'Quote the keys'};
function dvJson(text){
  let i=0,nodes=0; const L=text.length, P=(kind,at,d)=>Object.assign(new Error(kind),{kind,at,d:d||{}});
  const ws=()=>{ while(i<L){ const c=text[i]; if(c===' '||c==='\t'||c==='\n'||c==='\r') i++; else if(c==='/'&&(text[i+1]==='/'||text[i+1]==='*')) throw P('comment',i); else break; } };
  const str=()=>{ const s=i; i++; while(i<L){ const c=text[i]; if(c==='"'){ i++; return text.slice(s,i); } if(c==='\\'){ const n=text[i+1]; if(n==='u'){ if(!/^[0-9a-fA-F]{4}$/.test(text.slice(i+2,i+6))) throw P('bad_escape',i); i+=6; continue; } if(n===undefined) throw P('unexpected_end',L); if(!'"\\/bfnrt'.includes(n)) throw P('bad_escape',i); i+=2; continue; } if(text.charCodeAt(i)<32) throw P('bad_string',i); i++; } throw P('unexpected_end',L); };
  const word=()=>{ const s=i; while(i<L&&/[A-Za-z0-9_$+\-.]/.test(text[i])) i++; return text.slice(s,i)||text[s]; };
  const num=()=>{ const s=i, m=/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i,i+400)); if(!m){ word(); throw P('bad_number',s); } i+=m[0].length; if(i<L&&/[0-9.A-Za-z_]/.test(text[i])) throw P('bad_number',s); return m[0]; };
  const val=depth=>{ ws(); if(i>=L) throw P('unexpected_end',L); const c=text[i]; if(++nodes>100000) throw P('too_many_nodes',i);
    if((c==='{'||c==='[')&&depth>=128) throw P('too_deep',i);
    if(c==='{') return obj(depth+1); if(c==='[') return arr(depth+1); if(c==='"') return {t:'s',raw:str()}; if(c==="'") throw P('single_quotes',i);
    if(c==='-'||(c>='0'&&c<='9')) return {t:'n',raw:num()};
    const s=i, w=word(); if(w==='true'||w==='false') return {t:'b',raw:w}; if(w==='null') return {t:'z',raw:w};
    if(/^(?:NaN|Infinity)$/.test(w)) throw P('bad_number',s); if(/^[A-Za-z_$][\w$]*$/.test(w)) throw P('bad_word',s,{word:w}); throw P('unexpected',s,{char:text[s]}); };
  const obj=depth=>{ i++; const e=[], seen=new Set(); ws(); if(text[i]==='}'){ i++; return {t:'o',e}; }
    for(;;){ ws(); if(i>=L) throw P('unexpected_end',L); const c=text[i]; if(c==="'") throw P('single_quotes',i); if(c==='}'&&e.length) throw P('trailing_comma',i-1,{closer:'}'});
      if(c!=='"'){ if(/[A-Za-z_$]/.test(c)){ const s=i; throw P('unquoted_key',s,{word:word()}); } throw P('unexpected',i,{char:c}); }
      const ks=i, k=str(); let dk; try{ dk=JSON.parse(k); }catch(_){ dk=k; } if(seen.has(dk)) throw P('duplicate_key',ks,{key:dk.length>40?dk.slice(0,40)+'…':dk}); seen.add(dk);
      ws(); if(text[i]!==':') throw P(i>=L?'unexpected_end':'missing_colon',i); i++; e.push({k,v:val(depth)}); ws();
      if(text[i]===','){ const cm=i; i++; ws(); if(text[i]==='}') throw P('trailing_comma',cm,{closer:'}'}); continue; }
      if(text[i]==='}'){ i++; return {t:'o',e}; } if(i>=L) throw P('unexpected_end',L); throw P(text[i]==='"'?'missing_comma':'unexpected',i,{char:text[i]}); } };
  const arr=depth=>{ i++; const e=[]; ws(); if(text[i]===']'){ i++; return {t:'a',e}; }
    for(;;){ e.push(val(depth)); ws(); if(text[i]===','){ const cm=i; i++; ws(); if(text[i]===']') throw P('trailing_comma',cm,{closer:']'}); continue; }
      if(text[i]===']'){ i++; return {t:'a',e}; } if(i>=L) throw P('unexpected_end',L); throw P(/["{[0-9tfn-]/.test(text[i])?'missing_comma':'unexpected',i,{char:text[i]}); } };
  try{ const root=val(0); ws(); if(i<L) throw P('trailing_text',i); return {ok:true,root}; }
  catch(p){ if(!p.kind) throw p; const at=Math.max(0,Math.min(p.at,L)), before=text.slice(0,at), line=before.split('\n').length, column=at-before.lastIndexOf('\n'); const [title,explain]=(DV_JERR[p.kind]||DV_JERR.unexpected)(p.d); return {ok:false,error:{kind:p.kind,line,column,title,explain,fix:DV_JFIX[p.kind]||null}}; }
}
function dvJsonFmt(n,unit,minify,depth=0){
  if(n.t!=='o'&&n.t!=='a') return n.raw;
  if(!n.e.length) return n.t==='o'?'{}':'[]';
  const nl=minify?'':'\n', pad=minify?'':unit.repeat(depth+1), end=minify?'':unit.repeat(depth);
  const items=n.e.map(x=>n.t==='o'?`${pad}${x.k}${minify?':':': '}${dvJsonFmt(x.v,unit,minify,depth+1)}`:`${pad}${dvJsonFmt(x,unit,minify,depth+1)}`);
  return (n.t==='o'?'{':'[')+nl+items.join(','+nl)+nl+end+(n.t==='o'?'}':']');
}
// ponytail: a small block-YAML reader (maps, lists, scalars, flow JSON); the app hands YAML to PyYAML on the local API.
function dvYaml(src){
  const lines=src.split(/\r?\n/).map(l=>l.replace(/(^|\s)#.*$/,'')).filter(l=>l.trim()&&!/^(---|\.\.\.)\s*$/.test(l));
  if(!lines.length) throw Error('empty');
  let i=0; const ind=l=>l.match(/^ */)[0].length;
  const sc=s=>{ s=s.trim(); if(/^".*"$/.test(s)) return JSON.parse(s); if(/^'.*'$/.test(s)) return s.slice(1,-1).replace(/''/g,"'"); if(/^(null|~|)$/i.test(s)) return null; if(/^(true|false)$/i.test(s)) return /^t/i.test(s);
    if(/^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s)) return Number(s); if(/^[[{]/.test(s)) return JSON.parse(s); if(/: |^[-?:,\]}&*!|>%@`]/.test(s)) throw Error('bad'); return s; };
  const block=n=>{
    if(/^-( |$)/.test(lines[i].trim())){ const a=[]; while(i<lines.length&&ind(lines[i])===n&&/^-( |$)/.test(lines[i].trim())){ const rest=lines[i].trim().slice(1).trim();
        if(!rest){ i++; a.push(i<lines.length&&ind(lines[i])>n?block(ind(lines[i])):null); } else if(/^[^"'[{][^:]*:( |$)/.test(rest)){ lines[i]=' '.repeat(n+2)+rest; a.push(block(n+2)); } else { a.push(sc(rest)); i++; } } return a; }
    const o={}; while(i<lines.length&&ind(lines[i])===n){ const m=lines[i].trim().match(/^("[^"]*"|'[^']*'|[^:]+?):(?: (.*))?$/); if(!m||/^-( |$)/.test(lines[i].trim())) throw Error('bad'); const k=String(sc(m[1])); i++;
      if(m[2]!==undefined&&m[2].trim()!=='') o[k]=sc(m[2]); else o[k]=i<lines.length&&(ind(lines[i])>n||(ind(lines[i])===n&&/^- /.test(lines[i].trim())))?block(ind(lines[i])):null; }
    return o; };
  if(lines.length===1&&!/:( |$)/.test(lines[0])&&!/^-( |$)/.test(lines[0].trim())) return sc(lines[0]);
  const r=block(ind(lines[0])); if(i<lines.length) throw Error('bad'); return r;
}
function dvToYaml(v,n=0){
  const p=' '.repeat(n), deep=x=>x&&typeof x==='object'&&Object.keys(x).length>0;
  const sc=x=>Array.isArray(x)?'[]':x&&typeof x==='object'?'{}':x===null?'null':typeof x!=='string'?String(x):/^[A-Za-z_./@][\w ./@-]*$/.test(x)&&!/ $/.test(x)&&!/^(true|false|null|yes|no|on|off|y|n)$/i.test(x)?x:JSON.stringify(x);
  if(Array.isArray(v)) return v.map(x=>deep(x)?(Array.isArray(x)?`${p}-\n${dvToYaml(x,n+2)}`:`${p}- ${dvToYaml(x,n+2).slice(n+2)}`):`${p}- ${sc(x)}`).join('\n');
  if(deep(v)) return Object.keys(v).sort().map(k=>deep(v[k])?`${p}${sc(k)}:\n${dvToYaml(v[k],Array.isArray(v[k])?n:n+2)}`:`${p}${sc(k)}: ${sc(v[k])}`).join('\n');
  return p+sc(v);
}
const dvSortKeys=v=>Array.isArray(v)?v.map(dvSortKeys):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,dvSortKeys(v[k])])):v;
const dvPy=v=>JSON.stringify(dvSortKeys(v),null,2).replace(/[\u007f-￿]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
/* Color the output like the app: keys, strings, numbers and literals. An escaped ' (&#39;) is passed over whole: its 39 is not a number. */
const dvPaint=s=>esc(s).replace(/&#39;|(&quot;(?:[^&\\]|\\.|&(?!quot;))*?&quot;)(\s*:)?|\b(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b|\b(true|false|null)\b/g,(m,str,colon,n,lit)=>m==='&#39;'?m:str?`<span class="${colon?'dv-k':'dv-s'}">${str}</span>${colon||''}`:n?`<span class="dv-n">${n}</span>`:`<span class="dv-l">${lit}</span>`);

/* ── JSON & YAML Formatter ── */
function dvJsonRun(){
  const S=DVS.json, src=S.text, r={};
  if(!src.trim()){ return {empty:true}; }
  if(dvBytes(src)>1048576) return {big:true};
  const unit=S.indent==='Tabs'?'\t':S.indent==='4 spaces'?'    ':'  ', isJson=/^\s*[{[]/.test(src);
  let a=dvJson(src);
  if(a.ok){ r.kind='JSON';
    if(S.view==='To YAML'){ r.out=dvToYaml(JSON.parse(src)); } else r.out=dvJsonFmt(a.root,unit,S.view==='Minify');
    return r; }
  if(isJson){ r.kind='JSON'; r.err=a.error; return r; }
  try{ const y=dvYaml(src); r.kind='YAML'; const sorted=dvSortKeys(y); r.out=S.view==='To YAML'?dvToYaml(y):S.view==='Minify'?JSON.stringify(sorted):JSON.stringify(sorted,null,unit); }
  catch(_){ r.kind='YAML'; r.yerr=true; }
  return r;
}
function dvJsonFix(kind){
  const S=DVS.json; let s=S.text;
  if(kind==='trailing_comma') s=s.replace(/,(\s*[}\]])/g,'$1');
  else if(kind==='single_quotes') s=s.replace(/'((?:[^'\\\n]|\\.)*)'/g,(m,b)=>'"'+b.replace(/\\'/g,"'").replace(/"/g,'\\"')+'"');
  else if(kind==='unquoted_key') s=s.replace(/([{,]\s*)([A-Za-z_$][\w$-]*)(\s*:)/g,'$1"$2"$3');
  S.text=s;
}
function dvJsonView(v,spec){
  const S=DVS.json;
  const paint=()=>{
    const r=dvJsonRun(), inp=$('#dvj-in'); if(!inp) return;
    const lines=S.text.split('\n').length, bad=r.err?r.err.line:0;
    $('#dvj-gut').innerHTML=Array.from({length:Math.min(lines,5000)},(_,k)=>`<span class="${k+1===bad?'bad':''}">${k+1}</span>`).join('');
    $('#dvj-det').textContent=r.empty?'':r.big?'':`${r.kind} detected · ${dvSize(dvBytes(S.text))}`;
    const ok=!!r.out&&!r.err&&!r.yerr;
    $('#dvj-badge').innerHTML=r.empty?'':r.big?`<span class="dv-bad">✕ Too large</span>`:ok?`<span class="chip-ok">Valid ${r.kind}</span>`:`<span class="dv-bad">✕ Not valid${r.kind==='JSON'?' JSON':''}</span>`;
    $('#dvj-out').innerHTML=ok?dvPaint(r.out):`<span class="faint">${r.empty?'Formatted JSON or YAML appears here.':''}</span>`;
    $('#dvj-err').innerHTML=r.big?`<div class="dv-ecard"><b>Input is larger than 1 MB</b><span>Paste or open a smaller document.</span></div>`
      :r.err?`<div class="dv-ecard"><b>Line ${r.err.line}, column ${r.err.column}: ${esc(r.err.title)}</b><span>${esc(r.err.explain)}</span><span class="dv-elinks">${r.err.fix?`<a class="link acc" data-dvj="fix" data-k="${r.err.kind}">${esc(r.err.fix)}</a>`:''}<a class="link" data-dvj="goto" data-l="${r.err.line}">Go to line ${r.err.line}</a></span></div>`
      :r.yerr?`<div class="dv-ecard"><b>Not valid JSON or YAML. Check the indentation and punctuation.</b><span>JSON starts with { or [. Anything else is read as YAML.</span></div>`:'';
    dvBad(inp,!!(r.big||r.err||r.yerr),'dvj-err'); // the input is marked while it is refused (1.0.190)
    $('#dvj-indent').disabled=S.view!=='Pretty';
    const ext=S.view==='To YAML'?'yaml':'json', name=`${S.file?S.file.replace(/\.[^.]+$/,''):'formatted'}.${ext}`;
    ownBar(r.empty?'Paste JSON or YAML':r.big?'✕ Too large':ok?`${ico('check')}Formatted as you type`:'✕ 1 error',[{l:`Download .${ext}`,dis:!ok,fn:()=>dvSaved(name)},{l:'Copy',p:1,dis:!ok,kc:['⌘','↩'],fn:()=>dvCopied('Copied.')}],ok?'ok':r.empty?'':'bad');
  };
  v.innerHTML=`<div class="tool dv-wide">${dvStrip('JSON & YAML')}
    <div class="dv-panes"><div class="card dv-pane"><div class="dv-ph"><b>Input</b><span class="faint" id="dvj-det"></span><a class="link" data-dvj="open">Open file…</a></div>
      <div class="dv-ed"><pre class="dv-gut" id="dvj-gut" aria-hidden="true"></pre><textarea class="ta dv-code" id="dvj-in" wrap="off" maxlength="1048576" spellcheck="false" placeholder="Paste JSON or YAML">${esc(S.text)}</textarea></div><div id="dvj-err" role="alert" data-ok-norb></div></div>
    <div class="card dv-pane"><div class="dv-ph"><b>Output</b><div class="seg" role="group" aria-label="Output">${['Pretty','Minify','To YAML'].map(x=>`<button aria-pressed="${x===S.view}" data-dvj-view="${x}">${x}</button>`).join('')}</div>
      <label class="dv-inl">Indent ${dvSel('indent',['2 spaces','4 spaces','Tabs'],S.indent,'Indent','id="dvj-indent"')}</label><span id="dvj-badge" class="dv-badge"></span></div>
      <pre class="out dv-code dv-out" id="dvj-out"></pre></div></div>
    </div>`;
  hydrate(v);
  const inp=$('#dvj-in'); let tm; inp.oninput=()=>{ S.text=inp.value; clearTimeout(tm); tm=setTimeout(paint,150); };
  dvOpenFocus('#dvj-in'); // ready for a paste when the page opens (1.0.190)
  inp.onscroll=()=>{ $('#dvj-gut').scrollTop=inp.scrollTop; };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-dvj-view]'))){ S.view=el.dataset.dvjView; $$('[data-dvj-view]',v).forEach(b=>b.setAttribute('aria-pressed',b===el)); paint(); return; }
    if((el=q('[data-dvj]'))){ const a=el.dataset.dvj;
      if(a==='open') dvJsonOpen();
      else if(a==='fix'){ dvJsonFix(el.dataset.k); inp.value=S.text; paint(); }
      else if(a==='goto'){ const n=+el.dataset.l, ls=S.text.split('\n'), st0=ls.slice(0,n-1).join('\n').length+(n>1?1:0); inp.focus(); inp.setSelectionRange(st0,st0+ls[n-1].length); }
      return; }
    dvClick(e);
  };
  v.onchange=e=>{ if(e.target.dataset.dvsel==='indent'){ S.indent=e.target.value; paint(); } };
  dvTip('Formats on this Mac as you type. Nothing is saved or sent anywhere. JSON or YAML is detected for you. Key order and numbers are kept exactly as you wrote them. ⌘↵ copies, ⌘O opens a file, ⌘L puts the cursor in the input.');
  paint();
  DV.paint=paint;
}
function dvJsonOpen(){
  // Prototype: the picker accepts .json, .yaml and .yml up to 1 MB; a sample file stands in for yours.
  const S=DVS.json; S.file='order-1042.json'; S.text='{\n  "order": 1042,\n  "customer": {"name": "Sam Rivera", "city": "Leeds"},\n  "items": [\n    {"sku": "DESK-02", "qty": 1, "price": 420.00},\n    {"sku": "LAMP-07", "qty": 2, "price": 48.50},\n  ],\n  "paid": true\n}';
  const inp=$('#dvj-in'); if(inp){ inp.value=S.text; DV.paint&&DV.paint(); }
  toast('Opened order-1042.json');
}

/* ── Base64 / Hash (the Developer utilities operation panel) ── */
const DV_OPS=[['JSON & YAML',['Format JSON','JSON to YAML','YAML to JSON']],['Base64',['Encode Base64','Decode Base64']],['Security inspection',['Inspect JWT (unverified)']],['Text hashes',['Calculate hashes']]];
function dvMd5(bytes){
  const K=[],S=[7,12,17,22,5,9,14,20,4,11,16,23,6,10,15,21]; for(let i=0;i<64;i++) K[i]=Math.floor(Math.abs(Math.sin(i+1))*2**32)>>>0;
  const len=bytes.length, n=(((len+8)>>6)+1)*16, w=new Uint32Array(n); for(let i=0;i<len;i++) w[i>>2]|=bytes[i]<<(i%4*8); w[len>>2]|=0x80<<(len%4*8); w[n-2]=(len*8)>>>0; w[n-1]=Math.floor(len/0x20000000);
  let a0=0x67452301,b0=0xefcdab89,c0=0x98badcfe,d0=0x10325476;
  for(let o=0;o<n;o+=16){ let A=a0,B=b0,C=c0,D=d0; for(let i=0;i<64;i++){ let F,g; if(i<16){F=(B&C)|(~B&D);g=i;}else if(i<32){F=(D&B)|(~D&C);g=(5*i+1)%16;}else if(i<48){F=B^C^D;g=(3*i+5)%16;}else{F=C^(B|~D);g=7*i%16;} const s=S[(i>>4)*4+i%4]; F=(F+A+K[i]+w[o+g])>>>0; A=D;D=C;C=B;B=(B+((F<<s)|(F>>>(32-s))))>>>0; } a0=(a0+A)>>>0;b0=(b0+B)>>>0;c0=(c0+C)>>>0;d0=(d0+D)>>>0; }
  return [a0,b0,c0,d0].map(x=>[0,8,16,24].map(s=>((x>>>s)&255).toString(16).padStart(2,'0')).join('')).join('');
}
function dvCrc32(bytes){ let c,crc=0xffffffff; for(const b of bytes){ c=(crc^b)&255; for(let k=0;k<8;k++) c=c&1?0xedb88320^(c>>>1):c>>>1; crc=(crc>>>8)^c; } return ((crc^0xffffffff)>>>0).toString(16).padStart(8,'0'); }
const dvHex=buf=>[...new Uint8Array(buf)].map(b=>b.toString(16).padStart(2,'0')).join('');
function dvB64url(s){ if(!s||s.length%4===1||/[^A-Za-z0-9_-]/.test(s)) return null; try{ const bin=atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)); return Uint8Array.from(bin,c=>c.charCodeAt(0)); }catch(_){ return null; } }
async function dvB64Run(){
  const S=DVS.b64, src=S.text, op=S.op;
  if(dvBytes(src)>1048576) throw Error('Input must not exceed 1 MB UTF-8.');
  if(op==='Encode Base64'){ let bin=''; for(const b of new TextEncoder().encode(src)) bin+=String.fromCharCode(b); return btoa(bin); }
  if(op==='Decode Base64'){ const t=src.trim(); if(!/^[A-Za-z0-9+/]*={0,2}$/.test(t)||t.length%4) throw Error('Use valid Base64 that decodes to UTF-8 text. Check the characters and padding, then try again.');
    try{ return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(t),c=>c.charCodeAt(0))); }catch(_){ throw Error('Use valid Base64 that decodes to UTF-8 text. Check the characters and padding, then try again.'); } }
  if(op==='Format JSON'){ const a=dvJson(src); if(!a.ok) throw Error('This JSON is not valid. Check commas, brackets and quoted property names, then format again.'); return dvPy(JSON.parse(src)); }
  if(op==='JSON to YAML'){ const a=dvJson(src); if(!a.ok) throw Error('This JSON is not valid. Check commas, brackets and quoted property names, then format again.'); return dvToYaml(JSON.parse(src))+'\n'; }
  if(op==='YAML to JSON'){ let y; try{ y=dvYaml(src); }catch(_){ throw Error('This YAML is not valid. Check indentation and punctuation, then try again.'); } return dvPy(y); }
  if(op==='Inspect JWT (unverified)'){ const p=src.trim().split('.'), bad='Enter a three-part JWT in header.payload.signature form, then try again.'; if(p.length!==3) throw Error(bad);
    const dec=s=>{ const b=dvB64url(s); if(!b) throw Error(bad); try{ return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b)); }catch(_){ throw Error(bad); } };
    return JSON.stringify({header:dec(p[0]),payload:dec(p[1]),is_verified:false,notice:'Signature not verified. Do not trust these claims without verifying the token.'},null,2); }
  if(op==='Calculate hashes'){ const kb=dvBytes(S.key); if(kb>4096) throw Object.assign(Error(`Shorten the HMAC key to 4,096 UTF-8 bytes or fewer, then try again. Current key: ${dvFmt(kb)} bytes.`),{key:true});
    try{ const b=new TextEncoder().encode(src), d=a=>crypto.subtle.digest(a,b).then(dvHex);
      const o={md5:dvMd5(b),sha1:await d('SHA-1'),sha256:await d('SHA-256'),sha512:await d('SHA-512'),crc32:dvCrc32(b)};
      if(S.key){ const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(S.key),{name:'HMAC',hash:'SHA-256'},false,['sign']); o.hmac_sha256=dvHex(await crypto.subtle.sign('HMAC',k,b)); }
      return JSON.stringify(o,null,2); }catch(_){ throw Error('Hash calculation failed. Check the text and HMAC key length.'); } }
  return '';
}
/* The answer follows what is typed: there is nothing to press but Copy and Download. */
const DV_HASHES=[['sha256','SHA-256',''],['sha512','SHA-512',''],['sha1','SHA-1','older, not for security'],['md5','MD5','older, not for security'],['crc32','CRC32','a checksum, not for security'],['hmac_sha256','HMAC-SHA256','made with your key']];
function dvB64View(v,spec,view){
  const S=DVS.b64, hash=S.op==='Calculate hashes', jwt=/JWT/.test(S.op), open=canRun(BYID[spec.id]);
  const ph=jwt?'Paste a three-part JWT':hash?'Text to hash (UTF-8)':S.op==='YAML to JSON'?'Paste YAML here':S.op==='Decode Base64'?'Paste Base64 text here':'Paste text or structured data';
  const hint=jwt?'This shows what is inside the token. It does not check the signature.':hash?'The text and the key are never saved.':'Up to 1 MB of text. Nothing is saved or sent.';
  const ext=['Format JSON','YAML to JSON'].includes(S.op)?'json':S.op==='JSON to YAML'?'yaml':'txt';
  const result=()=>{ const n=$('#dvb-res'); if(!n) return; let o=null; if(hash&&S.out) try{ o=JSON.parse(S.out); }catch(_){ o=null; }
    n.innerHTML=hash?`<div class="kv dv-hashes">${DV_HASHES.filter(([k])=>k!=='hmac_sha256'||S.key).map(([k,l,note])=>`<div class="row"><span>${l}${note?`<small>${note}</small>`:''}</span><b class="mono">${o&&o[k]?esc(o[k]):'<span class="faint">—</span>'}</b>${o&&o[k]?`<button class="row-act" data-dvb-hash="${k}">Copy</button>`:''}</div>`).join('')}</div>`
      :`<div class="fld"><label for="dvb-out">Result</label><textarea class="ta dv-code" id="dvb-out" readonly placeholder="Your result appears here as you type">${esc(S.out)}</textarea></div>`;
    $('#dvb-err').innerHTML=S.err?`<div class="errline">${ico('info')}<span>${esc(S.err)}</span></div>`:''; dvBad($('#dvb-key'),!!(S.err&&S.errKey),'dvb-err'); hydrate(n); };
  const bar=()=>ownBar(!open?`${ico('lock')}Part of the full version`:S.busy?'<span class="spin"></span>Working…':S.out?`${ico('check')}Made on this Mac. Nothing is kept.`:'',[{l:'Copy result',dis:!S.out,kc:['⌘','↩'],fn:()=>dvCopied('Copied. OfficeKit did not retain the result.')},{l:'Download result',p:1,dis:!S.out,fn:()=>dvSaved(`officekit-result.${ext}`)}],S.out?'ok':'');
  let tm=0;
  const run=async()=>{ clearTimeout(tm); const n=S.ask=(S.ask||0)+1; if(!open) return;
    if(!S.text){ S.out=''; S.err=''; S.busy=false; result(); bar(); return; }
    S.busy=true; if(!S.out) bar(); let out='', err='';
    let key=false; try{ out=await dvB64Run(); }catch(e){ err=e.message; key=!!e.key; }
    if(n!==S.ask) return; S.busy=false; S.out=out; S.err=err; S.errKey=key; if(!v.isConnected||!$('#dvb-res')) return; result(); bar(); };
  const later=()=>{ clearTimeout(tm); tm=setTimeout(run,220); };
  v.innerHTML=`<div class="tool">${dvStrip(view)}
      <p class="lede">Format structured data, encode Base64, inspect a JWT, or calculate text hashes. Input and results stay out of Activity, Favorites, bookmarks and telemetry.</p>
      <div class="card"><div class="fields">
        <div class="fld"><label for="dvb-op">What to do</label>${dvSel('op',DV_OPS,S.op,'What to do','id="dvb-op"')}</div>
        <div class="fld"><div class="dv-lrow"><label for="dvb-in">Input</label><a class="link" data-dvb="clear">Clear</a></div><textarea class="ta dv-code" id="dvb-in" maxlength="1048576" spellcheck="false" placeholder="${esc(ph)}">${esc(S.text)}</textarea></div>
        ${hash?`<div class="fld"><label for="dvb-key">HMAC key (optional)</label><div class="input"><input id="dvb-key" type="password" maxlength="4096" autocomplete="off" placeholder="Used once, never saved" value="${esc(S.key)}"></div></div>`:''}
        <p class="faint dv-hint">${esc(hint)}</p><div id="dvb-err" role="alert"></div>
      </div></div><div class="card" style="margin-top:12px" id="dvb-res" aria-live="polite"></div></div>`;
  hydrate(v); result(); bar(); if(S.text&&!S.out) run();
  $('#dvb-in').oninput=e=>{ S.text=e.target.value; later(); };
  const key=$('#dvb-key'); if(key) key.oninput=()=>{ S.key=key.value; later(); };
  v.onclick=e=>{ const h=e.target.closest('[data-dvb-hash]'); if(h){ const l=DV_HASHES.find(x=>x[0]===h.dataset.dvbHash)[1]; dvPut(JSON.parse(S.out)[h.dataset.dvbHash],`${l} copied.`); return; }
    if(e.target.closest('[data-dvb="clear"]')){ S.text=''; S.key=''; $('#dvb-in').value=''; if(key) key.value=''; run(); return; } dvClick(e); };
  v.onchange=e=>{ if(e.target.dataset.dvsel==='op'){ S.op=e.target.value; S.out=''; S.err=''; tstate(SPECS.developer_utilities).view=S.op==='Calculate hashes'?'Hash':'Base64'; openTool('developer_utilities',true); } };
  dvTip('Format structured data, encode Base64, inspect a JWT, or calculate text hashes. Input and results stay out of Activity, Favorites, bookmarks and telemetry.');
  DV.copy=()=>S.out&&dvCopied('Copied. OfficeKit did not retain the result.');
}
/* Copies one value; the app puts the real clipboard behind it. */
let dvPut=(text,msg)=>dvCopied(msg);

/* ── URL Encoder & Decoder ── */
function dvUrlEnc(s,whole){ return whole?encodeURI(s):encodeURIComponent(s).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase()); }
function dvUrlDec(s){ const m=/%(?![0-9A-Fa-f]{2})/.exec(s); if(m) throw Error(`"${s.slice(m.index,m.index+3)}" at character ${m.index+1} is not a valid escape. A % must be followed by two hex digits.`); try{ return decodeURIComponent(s); }catch(_){ throw Error("These escapes don't spell valid UTF-8 text. Check the %XX bytes."); } }
function dvUrlParts(plain){
  const t=plain.trim(); if(!t||t.length>65536) return null; let rows=[], q='', head;
  if(/^[a-z][a-z0-9+.-]*:\/\//i.test(t)){ try{ const u=new URL(t), d=x=>{ try{ return decodeURIComponent(x); }catch(_){ return x; } }; head='from the full URL';
      rows.push(['Scheme',u.protocol.replace(/:$/,'')],['Host',u.host]); if(u.pathname&&u.pathname!=='/') rows.push(['Path',d(u.pathname)]); if(u.hash) rows.push(['Fragment',d(u.hash.slice(1))]); q=u.search; }catch(_){ return null; } }
  else if(/^\??[^=&\s]+=/.test(t)){ q=t; head='query parameters'; } else return null;
  let n=0; for(const [k,v] of new URLSearchParams(q.replace(/^\?/,''))){ if(n++>=100) break; rows.push([k,v]); }
  return {head,rows};
}
function dvUrlView(v){
  const S=DVS.url;
  const sync=()=>{ S.err=''; try{ if(dvBytes(S.last==='plain'?S.plain:S.enc)>1048576) throw Error('Text must not exceed 1 MB.'); if(S.last==='plain') S.enc=dvUrlEnc(S.plain,S.mode==='Whole URL'); else S.plain=dvUrlDec(S.enc); }catch(e){ S.err=e.message.includes('URI malformed')?'Text must contain valid Unicode.':e.message; } };
  const paint=()=>{ sync(); const other=S.last==='plain'?$('#dvu-enc'):$('#dvu-plain'); if(other&&!S.err) other.value=S.last==='plain'?S.enc:S.plain;
    $('#dvu-err').innerHTML=S.err?`<div class="errline">${ico('info')}<span>${esc(S.err)}</span></div>`:'';
    dvBad($('#dvu-enc'),!!S.err&&S.last!=='plain','dvu-err'); dvBad($('#dvu-plain'),!!S.err&&S.last==='plain','dvu-err'); // the side that was typed in
    const p=S.err?null:dvUrlParts(S.plain);
    $('#dvu-parts').innerHTML=p?`<div class="card"><h2>Parts · ${p.head}</h2><table class="tb"><tbody>${p.rows.map(r=>`<tr><td class="faint">${esc(r[0])}</td><td class="mono dv-wrap">${esc(r[1])}</td></tr>`).join('')}</tbody></table></div>`:'';
    const lbl=S.last==='plain'?'Copy encoded':'Copy plain text', none=S.err||!(S.plain||S.enc);
    ownBar("Copies the side you didn't type in",[{l:lbl,p:1,dis:!!none,kc:['⌘','↩'],fn:()=>dvCopied(S.last==='plain'?'Encoded text copied.':'Plain text copied.')}],S.err?'bad':''); };
  v.innerHTML=`<div class="tool">${dvStrip('URL')}
    <div class="card"><div class="dv-ph"><span class="lbl faint">What you are encoding</span><div class="seg" role="group" aria-label="What you are encoding">${['Component','Whole URL'].map(x=>`<button aria-pressed="${x===S.mode}" data-dvu-mode="${x}">${x}</button>`).join('')}</div></div>
      <div class="fld"><label for="dvu-plain">Plain text</label><textarea class="ta dv-code dv-short" id="dvu-plain" maxlength="1048576" spellcheck="false" placeholder="For example: name=Ada Lovelace&amp;city=London, UK">${esc(S.plain)}</textarea></div>
      <p class="dv-swap faint">⇅ edit either side</p>
      <div class="fld"><label for="dvu-enc">Encoded</label><textarea class="ta dv-code dv-short" id="dvu-enc" maxlength="1048576" spellcheck="false" placeholder="For example: name%3DAda%20Lovelace%26city%3DLondon%2C%20UK">${esc(S.enc)}</textarea><div id="dvu-err" role="alert"></div></div></div>
    <div id="dvu-parts" style="margin-top:12px"></div></div>`;
  hydrate(v);
  let tm; const on=(id,side)=>{ $(id).oninput=e=>{ S[side]=e.target.value; S.last=side; clearTimeout(tm); tm=setTimeout(paint,150); }; };
  on('#dvu-plain','plain'); on('#dvu-enc','enc');
  v.onclick=e=>{ const el=e.target.closest('[data-dvu-mode]'); if(el){ S.mode=el.dataset.dvuMode; S.last='plain'; $$('[data-dvu-mode]',v).forEach(b=>b.setAttribute('aria-pressed',b===el)); paint(); return; } dvClick(e); };
  dvTip("Type in either field and the other updates. Everything happens on this Mac and nothing is saved. Component escapes every reserved character, including ! ' ( ) *. Whole URL keeps the : / ? & = structure and escapes the rest. ⌘↵ copies, ⌘L puts the cursor in the plain text.");
  DV.copy=()=>{ if(!S.err&&(S.plain||S.enc)) dvCopied(S.last==='plain'?'Encoded text copied.':'Plain text copied.'); };
  paint();
}

/* ── Offline JWT Inspector ── */
const DV_JWT_SAMPLE=(()=>{ const e=o=>btoa(JSON.stringify(o)).replace(/=+$/,'').replace(/\+/g,'-').replace(/\//g,'_'); const now=Math.floor(Date.now()/1000);
  return `${e({alg:'HS256',typ:'JWT'})}.${e({sub:'user-2841',name:'Sam Rivera',iat:now-4*3600,exp:now+6*3600})}.c2lnbmF0dXJlLW5vdC1jaGVja2Vk`; })();
function dvJwtDecode(raw){
  const t=raw.trim().replace(/^Bearer\s+/i,''); if(!t) return null;
  if(dvBytes(t)>1048576) return {err:'The token must not exceed 1 MB.'};
  const p=t.split('.'); if(p.length!==3) return {err:`A JWT has three parts separated by dots (header.payload.signature); this has ${p.length}.`};
  const part=(s,l)=>{ const b=dvB64url(s); if(!b) throw Error(`The ${l} is not valid Base64URL.`); let x; try{ x=new TextDecoder('utf-8',{fatal:true}).decode(b); }catch(_){ throw Error(`The ${l} is not UTF-8 text.`); }
    let o; try{ o=JSON.parse(x); }catch(_){ throw Error(`The ${l} is not JSON.`); } if(!o||typeof o!=='object'||Array.isArray(o)) throw Error(`The ${l} must be a JSON object.`); return o; };
  try{ const h=part(p[0],'header'), pl=part(p[1],'payload'); if(!dvB64url(p[2])&&p[2]!=='') throw Error('The signature is not valid Base64URL.'); return {h,p:pl,parts:p}; }catch(e){ return {err:e.message}; }
}
function dvWhen(s){ const d=new Date(s*1000), n=new Date(), t=d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}), dd=Math.round((new Date(d.getFullYear(),d.getMonth(),d.getDate())-new Date(n.getFullYear(),n.getMonth(),n.getDate()))/86400000);
  return dd===0?`${t} today`:dd===1?`${t} tomorrow`:dd===-1?`${t} yesterday`:d.toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}); }
function dvRel(s){ const t=Math.round(Math.abs(s)); if(t<60) return `${t} s`; const m=Math.floor(t/60); if(m<60) return `${m} min`; const h=Math.floor(m/60); if(h<48) return `${h} h${m%60?` ${m%60} min`:''}`; return `${Math.floor(h/24)} days${h%24?` ${h%24} h`:''}`; }
async function dvJwtVerify(d,key){
  const alg=String(d.h.alg||''), m=/^(HS|RS|PS|ES)(256|384|512)$/.exec(alg);
  if(!m||alg==='ES512') return `${alg||'This algorithm'} can't be checked here.`;
  if(!key.trim()) return 'Enter the secret or public key.';
  const hash='SHA-'+m[2], data=new TextEncoder().encode(d.parts[0]+'.'+d.parts[1]), sig=dvB64url(d.parts[2])||new Uint8Array();
  try{ let k, algo;
    if(m[1]==='HS'){ algo={name:'HMAC'}; k=await crypto.subtle.importKey('raw',new TextEncoder().encode(key),{name:'HMAC',hash},false,['verify']); }
    else { const pem=/-----BEGIN PUBLIC KEY-----([\s\S]+?)-----END PUBLIC KEY-----/.exec(key); if(!pem) return 'Paste the public key in PEM form (-----BEGIN PUBLIC KEY-----).';
      const der=Uint8Array.from(atob(pem[1].replace(/\s+/g,'')),c=>c.charCodeAt(0));
      const imp=m[1]==='RS'?{name:'RSASSA-PKCS1-v1_5',hash}:m[1]==='PS'?{name:'RSA-PSS',hash}:{name:'ECDSA',namedCurve:m[2]==='256'?'P-256':'P-384'};
      try{ k=await crypto.subtle.importKey('spki',der,imp,false,['verify']); }catch(_){ return "This key can't be used for that algorithm."; }
      algo=m[1]==='RS'?{name:'RSASSA-PKCS1-v1_5'}:m[1]==='PS'?{name:'RSA-PSS',saltLength:+m[2]/8}:{name:'ECDSA',hash}; }
    return await crypto.subtle.verify(algo,k,sig,data)?`✓ Signature verified with this key (${alg}).`:"Signature doesn't match this key.";
  }catch(_){ return "This key can't be used for that algorithm."; }
}
function dvJwtView(v){
  const S=DVS.jwt;
  const paint=async()=>{
    const d=dvJwtDecode(S.token), out=$('#dvw-out'); if(!out) return;
    dvBad($('#dvw-in'),!!(d&&d.err),'dvw-err');
    if(!d){ out.innerHTML=`<p class="faint dv-empty">Paste a token to see its parts, when it expires and readable dates. <a class="link proto-only" data-dvw="sample">Prototype: paste a sample token</a></p>`; ownBar('',[{l:'Copy payload',p:1,dis:1,kc:['⌘','↩']}]); return; }
    if(d.err){ out.innerHTML=`<div class="errline" id="dvw-err" role="alert" data-ok-norb>${ico('info')}<span>${esc(d.err)}</span></div>`; ownBar("✕ Can't decode this token",[{l:'Copy payload',p:1,dis:1,kc:['⌘','↩']}],'bad'); return; }
    const now=Date.now()/1000, P=d.p, isT=x=>typeof x==='number'&&isFinite(x)&&x>=0&&x<1e11; let head;
    if(isT(P.nbf)&&P.nbf>now) head=['warn','Not valid yet',`valid from ${dvWhen(P.nbf)}`];
    else if(!('exp' in P)) head=['','No expiry date',"this token has no exp claim, so it doesn't expire on its own"];
    else if(!isT(P.exp)) head=['bad','Expiry date is not a valid time','exp must be seconds since 1970'];
    else if(P.exp<=now) head=['bad',`Expired ${dvWhen(P.exp)}`,`${dvRel(now-P.exp)} ago`];
    else head=['ok',`Valid until ${dvWhen(P.exp)}`,`expires in ${dvRel(P.exp-now)}`];
    const rows=[]; if(typeof d.h.alg==='string') rows.push(['Algorithm',d.h.alg]); ['typ','kid'].forEach(k=>{ if(k in d.h) rows.push([`Header ${k}`,JSON.stringify(d.h[k])]); });
    Object.entries(P).forEach(([k,x])=>{ let s=JSON.stringify(x); if(s.length>400) s=s.slice(0,400)+'…'; rows.push([k,s,['exp','nbf','iat','auth_time','updated_at'].includes(k)&&isT(x)?dvWhen(x):'']); });
    out.innerHTML=`<p class="dv-tok mono"><span class="h">${esc(d.parts[0])}</span>.<span class="p">${esc(d.parts[1])}</span>.<span class="s">${esc(d.parts[2])}</span></p>
      <div class="card"><div class="dv-time"><span class="dv-dot ${head[0]}"></span><b>${esc(head[1])}</b><span class="faint">· ${esc(head[2])}</span></div>
      <table class="tb"><tbody>${rows.map(r=>`<tr><td class="faint">${esc(r[0])}</td><td class="mono dv-wrap">${esc(r[1])}</td><td class="faint">${esc(r[2]||'')}</td></tr>`).join('')}</tbody></table></div>
      <div class="card"><h2>Signature</h2><p class="muted dv-sigline">${S.check&&S.sig?esc(S.sig):'Signature not checked.'} ${S.check?'':'<a class="link acc" data-dvw="check">Check with a secret or public key…</a>'}</p>
      ${S.check?`<div class="fld"><label for="dvw-key">Secret (HS256/384/512) or public key in PEM (RS, PS, ES). Used once on this Mac, never saved.</label><textarea class="ta dv-code dv-short" id="dvw-key" maxlength="16384" spellcheck="false">${esc(S.key)}</textarea></div>`:''}</div>`;
    const kk=$('#dvw-key'); if(kk) kk.oninput=async()=>{ S.key=kk.value; S.sig=await dvJwtVerify(d,S.key); const l=$('.dv-sigline',v); if(l) l.textContent=S.sig; };
    ownBar('Decoded on this Mac',[{l:'Copy payload',p:1,kc:['⌘','↩'],fn:()=>dvCopied('Payload copied.')}],'ok');
  };
  v.innerHTML=`<div class="tool">${dvStrip('JWT')}<div class="fld"><label for="dvw-in">Token</label><textarea class="ta dv-code dv-short" id="dvw-in" maxlength="1048576" spellcheck="false" placeholder="Paste a token: header.payload.signature">${esc(S.token)}</textarea></div><div id="dvw-out" style="margin-top:12px"></div></div>`;
  hydrate(v);
  let tm; $('#dvw-in').oninput=e=>{ S.token=e.target.value; S.sig=''; clearTimeout(tm); tm=setTimeout(paint,150); };
  v.onclick=async e=>{ const el=e.target.closest('[data-dvw]'); if(el){ if(el.dataset.dvw==='sample'){ S.token=DV_JWT_SAMPLE; $('#dvw-in').value=S.token; } else { S.check=true; const d=dvJwtDecode(S.token); S.sig=d&&!d.err?await dvJwtVerify(d,S.key):''; } await paint(); const k=$('#dvw-key'); if(el.dataset.dvw==='check'&&k) k.focus(); return; } dvClick(e); };
  dvTip('Decoded on this Mac. The token is never sent anywhere or saved, and it is cleared when you leave this page. Decoding does not prove a token is genuine: check the signature with the secret or public key. ⌘↵ copies the payload, ⌘L puts the cursor in the token field.');
  DV.copy=()=>{ const d=dvJwtDecode(S.token); if(d&&!d.err) dvCopied('Payload copied.'); };
  paint();
}
/* ── Timestamp ── */
function dvTsView(v){
  const S=DVS.ts; if(!S.text) S.text=String(Math.floor(Date.now()/1000));
  const zoneErr=z=>{ if(S.zones.length>=8) return 'Up to 8 time zones.'; if(S.zones.includes(z)) return 'That time zone is already shown.'; try{ new Intl.DateTimeFormat('en',{timeZone:z}); return ''; }catch(_){ return `"${z}" is not a place OfficeKit knows. Try the nearest large city.`; } };
  const paint=()=>{
    const r=SPECS.timestamp_converter.compute({zones:S.zones.join(',')},S.text.slice(0,64)), out=$('#dvt-out'); if(!out) return;
    const ok=r&&r.kind==='kv';
    $('#dvt-unit').textContent=ok?r.meta:''; const ms=ok?Number((r.items.find(x=>x[0]==='Milliseconds')||[])[1]):null, ago=ok?(r.items.find(x=>x[0]==='Relative')||[])[1]:''; tmSync(ms);
    out.innerHTML=!r?'':!ok?`<div class="errline">${ico('info')}<span>This is not a time OfficeKit can read. Try seconds like 1733307200, or a date like 2026-12-04 15:00.</span></div>`
      :`<div class="card">${tmTable(tmRows(ms,tzHere(),S.zones,ago))}
        <div class="dv-addz">${S.adding?`${tzBox('dvt-zone','City or country')}${S.zerr?`<span class="dv-bad">${esc(S.zerr)}</span>`:''}`:`<a class="link" data-dvt="add">+ Add time zone</a>`}</div></div>`;
    if($('#dvt-zone')) tzBoxLive('dvt-zone',{close:()=>{ S.adding=false; S.zerr=''; paint(); },take:z=>{ const er=zoneErr(z); if(er) S.zerr=er; else { S.zones.push(z); S.adding=false; S.zerr=''; } paint(); }});
    ownBar(ok?'Converted on this Mac':'',[{l:'Copy UTC',p:1,dis:!ok,kc:['⌘','↩'],fn:()=>dvCopied('UTC time copied.')}],ok?'ok':'');
  };
  v.innerHTML=`<div class="tool">${dvStrip('Timestamp')}<div class="card">${tmInputs(S)}</div><div id="dvt-out" style="margin-top:12px"></div></div>`;
  hydrate(v);
  let tm; $('#dvt-in').oninput=e=>{ S.text=e.target.value; clearTimeout(tm); tm=setTimeout(paint,150); };
  $('#dvt-when').oninput=e=>{ S.text=tmPicked(e.target.value); $('#dvt-in').value=S.text; clearTimeout(tm); tm=setTimeout(paint,150); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-dvt]'))){ if(el.dataset.dvt==='now'){ S.text=String(Math.floor(Date.now()/1000)); $('#dvt-in').value=S.text; } else { S.adding=true; S.zerr=''; } paint(); return; }
    if((el=q('[data-dvt-copy]'))){ dvCopied(`${el.dataset.dvtCopy} copied.`); return; }
    if((el=q('[data-dvt-rm]'))){ S.zones=S.zones.filter(z=>z!==el.dataset.dvtRm); paint(); return; }
    dvClick(e); };
  dvTip('Any format in, every format out. The time zones you add are remembered on this Mac. What you type is never saved. Numbers with fewer than 12 digits are seconds, 12–14 milliseconds and 15 or more microseconds. Times from year 0001 to 9999; up to 8 time zones.');
  DV.copy=()=>dvCopied('UTC time copied.');
  paint();
}

/* ── Text: counts, every case and five transformations ── */
/* A tool opened by its own name (S.job) shows its own result first, under the text, and the main button copies that;
   the rest of the page waits behind a line that opens. Shared with ui/wire/developer.js. */
const DV_CASES=['lowercase','UPPERCASE','Title Case','Sentence case','camelCase','PascalCase','snake_case','kebab-case','CONSTANT_CASE'];
const dvJobRow=S=>({case:S.style,slug:'Slug',html:'Without HTML tags',quotes:S.quotes==='Straight'?'Straight quotes':'Smart quotes'})[S.job];
const dvLocale=S=>`<label class="dv-inl faint">Language for casing ${dvSel('locale',['Standard','Turkish','Azeri'],S.locale,'Language for casing')}</label>`;
const dvParas=S=>dvSel('paras',['1 paragraph','3 paragraphs','5 paragraphs','10 paragraphs'],S.paras,'How many paragraphs');
const dvJobCtl=S=>({case:()=>`<label class="dv-inl">Change to ${dvSel('style',DV_CASES,S.style,'Change to')}</label>${dvLocale(S)}`,
  quotes:()=>`<div class="seg" role="group" aria-label="Quotes">${['Curly','Straight'].map(x=>`<button aria-pressed="${x===S.quotes}" data-dvx-q="${x}">${x==='Curly'?'“Curly”':'"Straight"'}</button>`).join('')}</div>`,
  placeholder:()=>`<label class="dv-inl">How much ${dvParas(S)}</label>`}[S.job]||(()=>''))();
const dvJobCard=(S,text)=>`<div class="card dv-jobcard"><div class="dv-ph"><h2>${S.job==='placeholder'?'Placeholder text':'Result'}</h2>${dvJobCtl(S)}</div>${text===null?'<p class="faint">The result appears here as you type.</p>':`<pre class="out dv-job" id="dvx-job" tabindex="0" aria-label="Result">${esc(text)}</pre>`}</div>`;
const dvJobBar=(S,text)=>{ const P=S.job==='placeholder', ok=!!text;
  ownBar(!ok?'':P?'Made on this Mac':text===S.text?({html:'No HTML tags in this text',case:'The capitals are already like this',quotes:'The quotes are already like this'}[S.job]||'Nothing to change'):'Changed on this Mac',[{l:P?'Copy text':'Copy result',p:1,dis:!ok,kc:['⌘','↩'],fn:()=>dvCopied(P?'Text copied.':'Result copied.')}],ok?'ok':''); };
const dvJobMore=(S,html)=>S.job?`<details class="dv-more"${S.more?' open':''}><summary>Counts and other changes</summary>${html}</details>`:html;
document.addEventListener('toggle',e=>{ if(e.target.classList&&e.target.classList.contains('dv-more')) DVS.text.more=e.target.open; },true);
const dvTextInput=S=>S.job==='placeholder'?'':`<div class="fld"><label for="dvx-in">${S.job==='html'?'Text with HTML tags':'Text'}</label><textarea class="ta" id="dvx-in" maxlength="1048576" placeholder="Type or paste text">${esc(S.text)}</textarea></div>`;
function dvTextView(v){
  const S=DVS.text;
  const cut=s=>{ s=String(s).replace(/\r?\n/g,'↵'); return s.length>120?s.slice(0,120)+'…':s; };
  const row=(k,val)=>`<tr><td class="faint">${esc(k)}</td><td class="mono dv-wrap">${esc(cut(val))}</td><td class="dv-acts"><button class="row-act" data-dvx-copy="${esc(k)}">Copy</button></td></tr>`;
  const paint=()=>{
    const out=$('#dvx-out'); if(!out) return;
    if(S.job==='placeholder'){ const t=SPECS.text_placeholder.compute({paragraphs:S.paras}).text; out.innerHTML=dvJobCard(S,t); dvJobBar(S,t); return; }
    if(!S.text&&S.job){ out.innerHTML=dvJobCard(S,null); dvJobBar(S,''); return; }
    if(!S.text){ out.innerHTML=`<div class="card dv-emptycard"><p class="muted">Counts, every case style and five transformations appear here as you type.</p><div class="dv-tocrow">No text at hand? <a class="link acc" data-dvx="ph" id="dvx-ph">Insert placeholder text</a> ${dvParas(S)}</div></div>`;
      ownBar('',[{l:'Copy counts',p:1,dis:1,kc:['⌘','↩']}]); return; }
    if(dvBytes(S.text)>1048576){ out.innerHTML=`<div class="errline">${ico('info')}<span>Text input is invalid or exceeds supported limits.</span></div>`; return; }
    const m=SPECS.text_metrics.compute({locale:S.locale},S.text), counts=m.sections[0].items, cases=m.sections[1].items;
    const slug=SPECS.text_slug.compute({},S.text).items[0][1], plain=SPECS.text_strip_html.compute({},S.text).text, q=SPECS.text_smart_quotes.compute({},S.text).items;
    const tr=[['Slug',slug],['Without HTML tags',plain],['Straight quotes',q[1][1]],['Smart quotes',q[0][1]],['Single spaces',q[2][1]]];
    const t=S.job?String((cases.concat(tr).find(x=>x[0]===dvJobRow(S))||[])[1]??''):'';
    out.innerHTML=(S.job?dvJobCard(S,t):'')+dvJobMore(S,`<div class="card"><h2>Counts</h2><div class="stats dv-stats">${counts.map(x=>`<div><span>${esc(x[0])}</span><b>${esc(x[1])}</b></div>`).join('')}</div></div>
      <div class="card"><div class="dv-ph"><h2 style="margin:0">Case</h2>${S.job==='case'?'':dvLocale(S)}</div><table class="tb"><tbody>${cases.map(x=>row(x[0],x[1])).join('')}</tbody></table></div>
      <div class="card"><h2>Transformations</h2><table class="tb"><tbody>${tr.map(x=>row(x[0],x[1])).join('')}</tbody></table></div>`);
    if(S.job) dvJobBar(S,t); else ownBar('Counted on this Mac',[{l:'Copy counts',p:1,kc:['⌘','↩'],fn:()=>dvCopied('Counts copied.')}],'ok');
  };
  v.innerHTML=`<div class="tool">${dvStrip('Text')}${dvTextInput(S)}<div id="dvx-out" style="margin-top:12px"></div></div>`;
  hydrate(v);
  let tm; const inp=$('#dvx-in'); if(inp) inp.oninput=e=>{ const was=!S.text; S.text=e.target.value; clearTimeout(tm); tm=setTimeout(paint,was?0:150); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if(q('[data-dvx="ph"]')){ S.text=SPECS.text_placeholder.compute({paragraphs:S.paras}).text; $('#dvx-in').value=S.text; paint(); return; }
    if((el=q('[data-dvx-q]'))){ S.quotes=el.dataset.dvxQ; paint(); return; }
    if((el=q('[data-dvx-copy]'))){ dvCopied(`${el.dataset.dvxCopy} copied.`); return; }
    dvClick(e); };
  v.onchange=e=>{ const k=e.target.dataset.dvsel; if(k==='paras') S.paras=e.target.value; if(k==='locale'||k==='style') S[k]=e.target.value; if(k!=='paras'||S.job) paint(); };
  dvTip('Counts and every case style update as you type, on this Mac. Text is never saved. Characters are Unicode grapheme clusters; words are runs with a letter or number; a final line break adds no line. Turkish and Azeri change how i and I are cased.');
  DV.copy=()=>{ if(!$('#b-act').disabled) dvCopied(S.job==='placeholder'?'Text copied.':S.job?'Result copied.':'Counts copied.'); };
  paint();
}

/* ── Lines ── */
function dvLinesView(v){
  const S=DVS.lines;
  const paint=()=>{
    const out=$('#dvl-out'); if(!out) return;
    const r=SPECS.text_lines.compute(S,S.text), ignOk=S.dedupe||S.sort!=='Off';
    const ig=$('[data-dvck="ignoreCase"]',v); if(ig) ig.setAttribute('aria-disabled',String(!ignOk));
    out.value=r.text; $('#dvl-applied').textContent=r.note; const n=S.text.split(/\r\n|\r|\n/).length;
    const big=dvBytes(S.text)>1048576||n>200000;
    ownBar(big?'Up to 200,000 lines and 1 MB.':S.text?r.meta:'',[...(S.then==='Shuffle'?[{l:'Shuffle again',dis:!S.text||big,fn:paint}]:[]),{l:'Download .txt',dis:!S.text||big,fn:()=>dvSaved('lines.txt')},{l:'Copy result',p:1,dis:!S.text||big,kc:['⌘','↩'],fn:()=>dvCopied('Result copied.')}],big?'bad':'');
  };
  v.innerHTML=`<div class="tool dv-wide">${dvStrip('Lines')}
    <div class="card dv-opts">${dvCk('trim','Trim spaces',S.trim)}${dvCk('removeEmpty','Remove empty lines',S.removeEmpty)}${dvCk('dedupe','Remove duplicates',S.dedupe)}${dvCk('ignoreCase','Ignore case',S.ignoreCase,!(S.dedupe||S.sort!=='Off'))}
      <label class="dv-inl">Sort ${dvSel('sort',['Off','A to Z','Z to A','Natural','By length'],S.sort,'Sort')}</label><label class="dv-inl">then ${dvSel('then',['Keep','Reverse','Shuffle'],S.then,'Then').replace('<option selected>Keep<','<option selected value="Keep">Leave in that order<').replace('<option >Keep<','<option value="Keep">Leave in that order<')}</label>
      <p class="faint dv-applied" id="dvl-applied"></p></div>
    <div class="dv-panes"><div class="fld"><label for="dvl-in">Lines</label><textarea class="ta dv-code dv-tall" id="dvl-in" maxlength="1048576" spellcheck="false" placeholder="Type or paste lines">${esc(S.text)}</textarea></div>
    <div class="fld"><label for="dvl-out">Result</label><textarea class="ta dv-code dv-tall" id="dvl-out" readonly></textarea></div></div></div>`;
  hydrate(v);
  let tm; $('#dvl-in').oninput=e=>{ S.text=e.target.value; clearTimeout(tm); tm=setTimeout(paint,150); };
  v.onclick=e=>{ const el=e.target.closest('[data-dvck]'); if(el){ if(el.getAttribute('aria-disabled')==='true') return; const k=el.dataset.dvck; S[k]=!S[k]; el.setAttribute('aria-checked',S[k]); paint(); return; } dvClick(e); };
  v.onchange=e=>{ const k=e.target.dataset.dvsel; if(k){ S[k]=e.target.value; paint(); } };
  dvTip('Trim, remove empty lines and duplicates, sort, then reverse or shuffle, always in that order. Runs on this Mac; nothing is saved. Up to 200,000 lines and 1 MB.');
  DV.copy=()=>S.text&&dvCopied('Result copied.');
  paint();
}

/* ── Find: replace or extract ── */
function dvFindRe(S){
  let src=S.pattern?S.find:S.find.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'); if(S.wholeWords) src=`(?<!\\w)(?:${src})(?!\\w)`;
  try{ return new RegExp(src,S.matchCase?'gu':'giu'); }catch(_){ let k=0; for(let j=1;j<S.find.length;j++){ try{ new RegExp(S.find.slice(0,j),'u'); k=j; }catch(_){ } } throw Error(`The pattern is not valid near character ${k+1}.`); }
}
function dvFindView(v){
  const S=DVS.find;
  const paint=()=>{
    const m=$('#dvf-m'), out=$('#dvf-out'); if(!out) return;
    let err='', r=null, msg='';
    if(S.mode==='Replace'&&!S.find) msg='Type what to find.';
    else if(S.mode==='Extract'&&S.kind==='My pattern'&&!S.userPattern) msg='Type a pattern to extract.';
    else { try{ if(S.mode==='Replace') dvFindRe(S); else if(S.kind==='My pattern'){ try{ new RegExp(S.userPattern,'u'); }catch(_){ throw Error('The pattern is not valid near character 1.'); } } r=SPECS.text_find.compute(S,S.text); if(r.error) throw Error(r.error); }catch(e){ err=e.message; } }
    if(S.mode==='Replace'&&m&&!S.find){ m.innerHTML='<span class="faint">Type what to find and it lights up here.</span>'; }
    else if(S.mode==='Replace'&&m){
      let html=esc(S.text.slice(0,200000));
      if(r&&!err){ const re=dvFindRe(S), t=S.text.slice(0,200000); let n=0, last=0, parts=[]; for(const x of t.matchAll(re)){ if(n++>=10000) break; parts.push(esc(t.slice(last,x.index)),`<mark>${esc(x[0])}</mark>`); last=x.index+x[0].length; if(!x[0].length) break; } parts.push(esc(t.slice(last))); html=parts.join(''); }
      m.innerHTML=html||'<span class="faint">Matches are highlighted here.</span>';
    }
    out.value=r&&!err?r.text:'';
    $('#dvf-msg').innerHTML=err?`<div class="errline">${ico('info')}<span>${esc(err)}</span></div>`:'';
    const cnt=r&&!err?(S.mode==='Replace'?r.meta+(parseInt(r.meta,10)>10000?' · the first 10,000 are highlighted':''):r.meta):msg;
    const lbl=S.mode==='Replace'?'Copy result':'Copy list', none=S.mode==='Extract'&&r&&!err&&!r.text, ok=!!(r&&!err&&!none);
    ownBar(ok?`${esc(cnt)} · Done on this Mac`:none?'Nothing like this in the text':esc(cnt||''),[{l:'Download .txt',dis:!ok,fn:()=>dvSaved(S.mode==='Replace'?'replaced.txt':'extracted.txt')},{l:lbl,p:1,dis:!ok,kc:['⌘','↩'],fn:()=>dvCopied(S.mode==='Replace'?'Result copied.':'List copied.')}],err?'bad':'');
  };
  const draw=()=>{
    v.innerHTML=`<div class="tool dv-wide">${dvStrip('Find')}
      <div class="card"><div class="ttabs dv-sub" role="tablist">${['Replace','Extract'].map(x=>`<button role="tab" aria-selected="${x===S.mode}" data-dvf-mode="${x}">${x}</button>`).join('')}</div>
      ${S.mode==='Replace'?`<div class="fields two"><div class="fld"><label for="dvf-find">Find</label><div class="input"><input id="dvf-find" data-dvf="find" maxlength="4096" value="${esc(S.find)}" spellcheck="false" autocomplete="off"></div></div>
        <div class="fld"><label for="dvf-rep">Replace with</label><div class="input"><input id="dvf-rep" data-dvf="replace" maxlength="4096" value="${esc(S.replace)}" placeholder="${S.pattern?'Replace with ($1 for a group)':'Replace with (empty deletes it)'}" spellcheck="false" autocomplete="off"></div></div></div>
        <div class="dv-opts dv-flat">${dvCk('pattern','Pattern',S.pattern)}${dvCk('matchCase','Match case',S.matchCase)}${dvCk('wholeWords','Whole words',S.wholeWords)}</div>`
      :`<div class="dv-opts dv-flat"><label class="dv-inl">What to extract ${dvSel('kind',['Emails','Links','Phone numbers','Numbers','Hashtags & mentions','My pattern'],S.kind,'What to extract')}</label>
        ${S.kind==='My pattern'?`<div class="input dv-pat"><input data-dvf="userPattern" value="${esc(S.userPattern)}" placeholder="Pattern, for example \\d{4}" aria-label="Pattern" spellcheck="false" autocomplete="off"></div>`:''}${dvCk('unique','Remove duplicates',S.unique)}${dvCk('sort','Sort',S.sort)}</div>`}
      <div id="dvf-msg"></div></div>
      <div class="dv-panes"><div class="fld"><label for="dvf-in">Text</label><textarea class="ta dv-tall" id="dvf-in" maxlength="1048576" placeholder="Type or paste text">${esc(S.text)}</textarea></div>
      <div class="fld">${S.mode==='Replace'?`<label>What will change</label><div class="dv-matches" id="dvf-m"></div><label for="dvf-out" style="margin-top:10px">Result</label><textarea class="ta dv-short" id="dvf-out" readonly></textarea>`:`<label for="dvf-out">Found</label><textarea class="ta dv-code dv-tall" id="dvf-out" readonly></textarea>`}</div></div></div>`;
    hydrate(v);
    let tm; $('#dvf-in').oninput=e=>{ S.text=e.target.value; clearTimeout(tm); tm=setTimeout(paint,150); };
    $$('[data-dvf]',v).forEach(i=>i.oninput=()=>{ S[i.dataset.dvf]=i.value; clearTimeout(tm); tm=setTimeout(paint,150); });
    paint();
  };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-dvf-mode]'))){ S.mode=el.dataset.dvfMode; draw(); return; }
    if((el=q('[data-dvck]'))){ const k=el.dataset.dvck; S[k]=!S[k]; el.setAttribute('aria-checked',S[k]); paint(); return; }
    dvClick(e); };
  v.onchange=e=>{ if(e.target.dataset.dvsel==='kind'){ S.kind=e.target.value; draw(); } };
  dvTip('Replace text or a pattern with groups, or list every email, link, phone number, number or tag. Done on this Mac; nothing is saved.');
  DV.copy=()=>{ const r=SPECS.text_find.compute(S,S.text); if(r&&r.text) dvCopied(S.mode==='Replace'?'Result copied.':'List copied.'); };
  draw();
  if(S.focusFind){ S.focusFind=false; const f=$('#dvf-find'); if(f) f.focus(); }
}

/* ── UUID ── */
function dvUuidView(v){
  const S=DVS.uuid;
  const gen=()=>{ const r=SPECS.uuid_generator.compute(S); S.list=r.text?r.text.split('\n'):[]; S.err=r.title==='No name'?r.text:''; };
  const draw=()=>{
    const v5=S.version==='v5 from a name', n=S.list.length;
    v.innerHTML=`<div class="tool">${dvStrip('UUID')}<div class="card"><div class="dv-opts dv-flat"><div class="seg" role="group" aria-label="UUID version">${['v4 random','v7 time-ordered','v5 from a name'].map(x=>`<button aria-pressed="${x===S.version}" data-dvu5="${x}">${x}</button>`).join('')}</div>
      ${v5?'':`<label class="dv-inl">How many ${dvSel('count',['1','5','10','20','100','1,000'],S.count,'How many')}</label>`}<label class="dv-inl">Letter case ${dvSel('letters',['lowercase','UPPERCASE'],S.letters,'Letter case')}</label></div>
      ${v5?`<div class="fields two" style="margin-top:12px"><div class="fld"><label>Namespace</label>${dvSel('namespace',['DNS name','URL','OID','X.500 name'],S.namespace,'Namespace')}</div><div class="fld"><label for="dvq-name">Name</label><div class="input"><input id="dvq-name" maxlength="1024" value="${esc(S.name)}" placeholder="Name, for example example.com" spellcheck="false" autocomplete="off"></div></div></div>`:''}</div>
      <div class="card"><pre class="out dv-code" id="dvq-out">${esc(S.err?'':S.list.join('\n'))}</pre>${S.err?`<p class="faint" style="margin-top:8px">${esc(S.err)}</p>`:''}
      ${n>20?`<p class="dv-dl"><a class="link" data-dvq="txt">Download .txt</a> · <a class="link" data-dvq="csv">Download .csv</a></p>`:''}
      <p class="faint dv-hint">New ones each time you open this view or press ⌘R. Up to 1,000. Made on this Mac and never saved.</p></div></div>`;
    hydrate(v);
    const nm=$('#dvq-name'); if(nm) nm.oninput=()=>{ S.name=nm.value; gen(); $('#dvq-out').textContent=S.err?'':S.list.join('\n'); bar(); };
    bar();
  };
  const bar=()=>{ const n=S.err?0:S.list.length; ownBar(n?'Made on this Mac':'',[{l:n===1?'Copy UUID':`Copy ${dvFmt(n)} UUIDs`,p:1,dis:!n,kc:['⌘','↩'],fn:()=>dvCopied(`Copied ${dvFmt(n)} UUIDs.`)}],n?'ok':''); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-dvu5]'))){ S.version=el.dataset.dvu5; gen(); draw(); return; }
    if((el=q('[data-dvq]'))){ dvSaved(el.dataset.dvq==='txt'?'uuids.txt':'uuids.csv'); return; }
    dvClick(e); };
  v.onchange=e=>{ const k=e.target.dataset.dvsel; if(k){ S[k]=e.target.value; gen(); draw(); } };
  dvTip('UUIDs made on this Mac: random v4, time-ordered v7, or v5 from a name. New ones each time you open this view or press ⌘R. Up to 1,000. Never saved.');
  DV.copy=()=>{ const n=S.err?0:S.list.length; if(n) dvCopied(`Copied ${dvFmt(n)} UUIDs.`); };
  DV.regen=()=>{ gen(); draw(); };
  gen(); draw();
}

/* ── The Developer utilities page: one strip, eleven views ── */
const DV_PRESET={
  text_lines:{}, text_dedupe_lines:{dedupe:true}, text_sort_lines:{sort:'A to Z'}, text_reverse_lines:{then:'Reverse'}, text_shuffle_lines:{then:'Shuffle'}, text_trim_lines:{trim:true}, text_remove_empty_lines:{removeEmpty:true},
  text_find:{mode:'Replace'}, text_find_replace:{mode:'Replace',focusFind:true}, text_extract_emails:{mode:'Extract',kind:'Emails'}, text_extract_links:{mode:'Extract',kind:'Links'}, text_extract_phones:{mode:'Extract',kind:'Phone numbers'},
  text_metrics:{job:''}, text_case:{job:'case'}, text_slug:{job:'slug'}, text_strip_html:{job:'html'}, text_smart_quotes:{job:'quotes'}, text_placeholder:{job:'placeholder'}
};
BESPOKE.devutil=(spec,v,t)=>{
  const view=dvViewOf(spec);
  if(DV.lastView==='JWT'&&view!=='JWT'){ DVS.jwt.token=''; DVS.jwt.key=''; DVS.jwt.check=false; DVS.jwt.sig=''; }
  if(DV.lastId!==spec.id){ const p=DV_PRESET[spec.id];
    if(p&&view==='Lines') Object.assign(DVS.lines,{trim:false,removeEmpty:false,dedupe:false,ignoreCase:false,sort:'Off',then:'Keep'},p);
    if(p&&view==='Find') Object.assign(DVS.find,p);
    if(p&&view==='Text') Object.assign(DVS.text,p);
    if(view==='UUID') DVS.uuid.list=null; }
  DV.lastId=spec.id; DV.lastView=view; DV.copy=null; DV.regen=null; DV.paint=null;
  v.onclick=null; v.onchange=null;
  ({'JSON & YAML':dvJsonView,Base64:dvB64View,Hash:dvB64View,URL:dvUrlView,JWT:dvJwtView,Timestamp:dvTsView,Text:dvTextView,Lines:dvLinesView,Find:dvFindView,UUID:dvUuidView}[view]||dvJsonView)(v,spec,view);
  if(view==='JSON & YAML') DV.copy=()=>{ const r=dvJsonRun(); if(r.out&&!r.err&&!r.yerr) dvCopied('Copied.'); };
};
function dvClick(e){ const el=e.target.closest('[data-dvtab]'); if(el){ dvGo(el.dataset.dvtab); return true; } return false; }
/* JWT: the token and key are cleared when you leave the view or the page. */
const dvLeave=()=>setTimeout(()=>{ if(DVS.jwt.token&&!(st.view==='tool'&&st.spec&&dvViewOf(st.spec)==='JWT')){ DVS.jwt.token=''; DVS.jwt.key=''; DVS.jwt.check=false; DVS.jwt.sig=''; DV.lastView=null; } },0);
document.addEventListener('click',dvLeave,true); document.addEventListener('keydown',dvLeave,true);
/* Keys: ⌘↵ copies, ⌘L focuses the input, ⌘O opens a file, ⌘R makes new UUIDs, ←/→ move along the view tabs. */
document.addEventListener('keydown',e=>{
  if(st.view!=='tool'||!st.spec||$('#sheet').classList.contains('on')||$('#pal').classList.contains('on')||$('#win').classList.contains('away')) return;
  const c=st.spec.custom, mod=e.metaKey||e.ctrlKey;
  if(e.target.closest&&e.target.closest('[data-dvtab]')&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){ e.preventDefault(); e.stopImmediatePropagation(); const set=dvSet(e.target.dataset.dvtab), i=set.indexOf(e.target.dataset.dvtab), n=set[(i+(e.key==='ArrowLeft'?-1:1)+set.length)%set.length]; dvGo(n); setTimeout(()=>{ const b=$(`[data-dvtab="${n}"]`); b&&b.focus(); },60); return; }
  if(c!=='devutil'&&c!=='markdown'&&c!=='dataconv') return;
  if(mod&&e.key==='Enter'&&DV.copy){ e.preventDefault(); e.stopImmediatePropagation(); DV.copy(); return; }
  if(mod&&(e.key==='l'||e.key==='L')){ e.preventDefault(); e.stopImmediatePropagation(); const f=$('#v-tool textarea:not([readonly]),#v-tool input:not([type=checkbox])'); f&&f.focus(); return; }
  if(mod&&(e.key==='o'||e.key==='O')&&(dvViewOf(st.spec)==='JSON & YAML'||c==='dataconv')){ e.preventDefault(); e.stopImmediatePropagation(); if(c==='dataconv') dcChoose(); else dvJsonOpen(); return; }
  if(mod&&(e.key==='r'||e.key==='R')&&DV.regen){ e.preventDefault(); e.stopImmediatePropagation(); DV.regen(); return; }
},true);
/* ── Markdown editor (the Markdown view of Developer utilities) ── */
const DVM={name:'Untitled.md',text:'',saved:'',mode:'Write Markdown',pane:'Preview',full:false,levels:'Levels 2 to 3',html:'',dl:{fmt:'HTML page',page:'A4',margin:'Normal · 20 mm',nums:true,toc:false,name:''}};
const DVM_SAMPLE='# Release notes\n\nVersion **2.4** adds offline export and fixes *three* bugs.\n\n## What is new\n\n- [x] Export to PDF\n- [ ] Faster search, see [the docs](https://docs.example.com/search)\n\n![Search panel](search.png)\n\n## Fixes\n\n### Sync\n\nThe `retry` timer no longer resets.\n\n```js\nretry({ delay: 500 });\n```\n\n> Thanks to everyone who reported it.\n';
function dvmHtml(md){ return SPECS.markdown_to_html.compute({},md.replace(/!\[([^\]]*)\]\([^)]*\)/g,'[Image: $1]')).text; }
function dvmPage(frag){ const title=esc((DVM.text.match(/^# (.+)$/m)||[,DVM.name.replace(/\.[^.]+$/,'')])[1]);
  return `<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>${title}</title>\n<style>body{font:16px/1.6 -apple-system,system-ui,sans-serif;max-width:720px;margin:2rem auto;padding:0 1rem}pre{overflow:auto}</style>\n</head>\n<body>\n${frag}\n</body>\n</html>`; }
function dvmFromHtml(h){
  const removed=[], count=(re,label)=>{ const n=(h.match(re)||[]).length; if(n){ removed.push(`${n} ${label}${n===1?'':'s'}`); h=h.replace(re,''); } };
  count(/<script\b[\s\S]*?<\/script\s*>/gi,'script'); count(/<style\b[\s\S]*?<\/style\s*>/gi,'style'); count(/<form\b[\s\S]*?<\/form\s*>/gi,'form'); count(/<!--[\s\S]*?-->/g,'comment');
  h=h.replace(/<(iframe|object|embed|template|noscript)\b[\s\S]*?<\/\1\s*>/gi,'');
  let md=h.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi,(m,n,t)=>`\n\n${'#'.repeat(+n)} ${t.trim()}\n\n`)
    .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi,'**$2**').replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi,'*$2*').replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi,'`$1`')
    .replace(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,(m,u,t)=>/^(https?:|mailto:)/i.test(u)?`[${t}](${u})`:t)
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi,'\n- $1').replace(/<\/?(ul|ol)\b[^>]*>/gi,'\n').replace(/<br\s*\/?>/gi,'\n').replace(/<\/?p\b[^>]*>/gi,'\n\n')
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi,(m,t)=>'\n\n> '+t.trim()+'\n\n').replace(/<[^>]+>/g,'')
    .replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&nbsp;/g,' ').replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim()+'\n';
  return {md,msg:removed.length?`Converted. Removed ${removed.join(', ')}.`:'Converted.'};
}
function dvmAsk(what,action,then){ if(DVM.text&&DVM.text!==DVM.saved){ sheet(`<h2>Replace the draft?</h2><p class="sub">The Markdown draft has changes that are not saved. ${esc(what)} anyway?</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="dvm-yes">${esc(action)}</button></div>`); $('#dvm-yes').onclick=()=>{ closeSheet(); then(); }; } else then(); }
/* The contents list as it will read, the converted Markdown, and each Markdown tool's own buttons. Shared with ui/wire/editors.js. */
const dvTocFit=(hs,levels)=>{ const [,a,b]=/(\d)(?: to (\d))?/.exec(levels); return hs.filter(h=>h.lv>=+a&&h.lv<=+(b||a)); };
const dvTocPane=(hs,S)=>{ const fit=dvTocFit(hs,S.levels), top=Math.min(...fit.map(h=>h.lv));
  return `<div class="dv-tocrow dv-toctop"><b>Contents list</b>${dvSel('levels',['Level 2','Levels 2 to 3','Levels 2 to 4'],S.levels,'Table of contents levels')}</div>
    ${fit.length?`<ul class="dv-toc">${fit.map(h=>`<li class="dv-hl-row" data-dvm-line="${h.line}" style="margin-left:${(h.lv-top)*18}px">${esc(h.t)}</li>`).join('')}</ul><p class="faint dv-hint">Goes where the cursor is, or under the title.</p>`
    :`<p class="faint">${hs.length?'No headings at these levels yet.':'Write headings, such as “## Getting started”, and the list appears here.'}</p>`}`; };
const dvmConvPane='<div class="card dv-pane"><div class="dv-ph"><b>Markdown</b></div><div id="dvm-md"></div></div>';
const dvmConvOut=c=>c?`<pre class="out dv-code dv-out" id="dvm-md-out">${esc(c.md)}</pre>`:'<p class="faint">The Markdown appears here as you paste.</p>';
const dvmButtons=(spec,S,hs,tocIn,on)=>{ const no=!S.text, copy={l:S.pane==='HTML'?'Copy HTML':'Copy',dis:no,fn:on.copy}, down={l:'Export HTML or PDF…',dis:no,fn:on.download}, save={l:'Save .md',dis:no,fn:on.save};
  if(spec.id==='markdown_to_html') return [save,copy,{...down,p:1}];
  if(spec.id==='markdown_toc'&&!tocIn) return [copy,save,{l:/<!-- toc -->/.test(S.text)?'Update table of contents':'Insert table of contents',p:1,dis:!dvTocFit(hs,S.levels).length,fn:on.toc}];
  return [copy,down,{...save,p:1}]; };
BESPOKE.markdown=(spec,v,t)=>{
  const S=DVM;
  if(DV.lastId!==spec.id){ if(spec.id==='html_to_markdown') S.mode='Paste HTML'; else S.mode='Write Markdown'; S.pane=spec.id==='markdown_to_html'?'HTML':spec.id==='markdown_toc'?'Outline':'Preview'; }
  DV.lastId=spec.id; DV.lastView='Markdown'; DV.regen=null; DV.paint=null; v.onchange=null;
  const words=()=>S.text.split(/\s+/).filter(x=>/[\p{L}\p{N}]/u.test(x)).length;
  const heads=()=>S.text.split('\n').map((l,i)=>[l.match(/^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/),i]).filter(x=>x[0]).map(([m,i])=>({lv:m[1].length,t:m[2].replace(/[*`_]/g,''),line:i}));
  const fileBar=()=>{ const w=words(); $('#dvm-fbar').innerHTML=`<b>${esc(S.name)}</b>${S.text!==S.saved?'<span class="dv-dot warn" title="Unsaved changes"></span>':''}<span class="faint">${dvFmt(w)} words · ${Math.max(w?1:0,Math.ceil(w/200))} min read</span><a class="link" data-dvm="open">Open file…</a>`; };
  const paintOut=()=>{ const o=$('#dvm-out'); if(!o) return;
    if(dvBytes(S.text)>1048576){ o.innerHTML='<p class="faint">The preview stops at 1 MB of text. Shorten the document to see it.</p>'; return; }
    if(S.pane==='Preview') o.innerHTML=S.text?`<div class="dv-md">${dvmHtml(S.text).replace(/<a href="([^"]*)">/g,'<a class="link" title="⌘-click to open $1">')}</div>`:'<p class="faint">The preview appears here.</p>';
    else if(S.pane==='HTML'){ const f=dvmHtml(S.text); o.innerHTML=`<p>${dvCk('full','Full page',S.full)}</p><pre class="out dv-code">${esc(S.full?dvmPage(f):f)}</pre>`; }
    else if(spec.id==='markdown_toc') o.innerHTML=dvTocPane(heads(),S);
    else { const hs=heads(); o.innerHTML=`${hs.length?`<div class="rlist">${hs.map(h=>`<div class="li dv-hl-row" data-dvm-line="${h.line}" style="padding-left:${(h.lv-1)*14}px"><b>${esc(h.t)}</b><span>H${h.lv}</span></div>`).join('')}</div>`:'<p class="faint">No headings yet.</p>'}
      <p class="dv-tocrow">${dvSel('levels',['Level 2','Levels 2 to 3','Levels 2 to 4'],S.levels,'Table of contents levels')}<a class="link acc" data-dvm="toc" id="dvm-toc" tabindex="0">Insert table of contents</a></p>`; }
    fileBar(); bar(); };
  const toc=()=>{ const r=SPECS.markdown_toc.compute({levels:S.levels},S.text); S.text=r.text; S.status=r.meta; S.toc=S.text+S.levels; draw(); };
  const conv=()=>S.html.trim()?dvmFromHtml(S.html):null, convPaint=()=>{ const c=conv(); $('#dvm-md').innerHTML=dvmConvOut(c); bar(); };
  const bar=()=>{ if(S.mode==='Paste HTML'){ const c=conv(); ownBar(c?`${ico('check')}${esc(c.msg)}`:'',[{l:'Copy Markdown',dis:!c,fn:()=>dvCopied('Markdown copied.')},{l:'Save .md',p:1,dis:!c,fn:()=>dvSaved('converted.md')}],c?'ok':''); return; }
    ownBar(S.status||'Not saved yet',dvmButtons(spec,S,heads(),S.toc===S.text+S.levels,{toc,download:dvmDownload,copy:()=>dvCopied(S.pane==='HTML'?'HTML copied.':'Markdown copied.'),save:()=>{ S.saved=S.text; S.status=`${ico('check')}Saved ${esc(S.name)}`; dvSaved(S.name); draw(); }})); };
  const draw=()=>{
    const empty=!S.text&&S.mode==='Write Markdown';
    v.innerHTML=`<div class="tool dv-wide">${dvStrip('Markdown')}<div class="dv-panes">
      <div class="card dv-pane"><div class="dv-ph" ${S.mode==='Paste HTML'?'hidden':'id="dvm-fbar"'}></div><div class="dv-ph"><div class="seg" role="group" aria-label="Input">${['Write Markdown','Paste HTML'].map(x=>`<button aria-pressed="${x===S.mode}" data-dvm-mode="${x}">${x}</button>`).join('')}</div></div>
        ${S.mode==='Paste HTML'?`<textarea class="ta dv-code dv-tall" id="dvm-html" placeholder="Paste HTML here" spellcheck="false">${esc(S.html)}</textarea><p class="dv-foot"><a class="link acc" data-dvm="use">Use in editor</a><span class="faint">Scripts, styles, forms, comments and other active content are removed.</span></p>`
        :`<div class="dv-edwrap"><textarea class="ta dv-tall dv-mded" id="dvm-in" spellcheck="true">${esc(S.text)}</textarea>${empty?`<div class="dv-mdempty"><b>Start typing, or drop a .md or .txt file</b><span><a class="link" data-dvm="open">Open file…</a> · <a class="link" data-dvm="paste">Paste HTML to convert</a></span></div>`:''}</div>`}</div>
      ${S.mode==='Paste HTML'?dvmConvPane:`<div class="card dv-pane"><div class="ttabs dv-sub" role="tablist">${['Preview','HTML','Outline'].map(x=>`<button role="tab" aria-selected="${x===S.pane}" data-dvm-pane="${x}">${x}</button>`).join('')}</div><div id="dvm-out" class="dv-mdout"></div></div>`}</div>
      ${S.mode==='Paste HTML'?'':'<p class="dv-foot faint">⌘B bold · ⌘I italic · ⌘K link · ⌘⇧7 numbered list · ⌘⇧8 bulleted list · drafts stay in memory; quitting with changes asks first.</p>'}</div>`;
    hydrate(v); if(S.mode==='Paste HTML') convPaint(); else paintOut();
    const i=$('#dvm-in'); if(i){ let tm; i.oninput=()=>{ const was=!S.text; S.text=i.value; S.status=''; if(was!==!S.text){ draw(); const n=$('#dvm-in'); n.focus(); n.setSelectionRange(n.value.length,n.value.length); return; } fileBar(); clearTimeout(tm); tm=setTimeout(paintOut,200); }; i.onkeydown=dvmKeys; }
    const h=$('#dvm-html'); if(h) h.oninput=()=>{ S.html=h.value; convPaint(); };
  };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-dvm-mode]'))){ S.mode=el.dataset.dvmMode; draw(); return; }
    if((el=q('[data-dvm-pane]'))){ S.pane=el.dataset.dvmPane; draw(); return; }
    if((el=q('[data-dvck="full"]'))){ S.full=!S.full; paintOut(); return; }
    if((el=q('[data-dvm-line]'))){ S.pane='Outline'; const n=+el.dataset.dvmLine; S.mode='Write Markdown'; draw(); const a=$('#dvm-in'), p=S.text.split('\n').slice(0,n).join('\n').length+(n?1:0); a.focus(); a.setSelectionRange(p,p); return; }
    if((el=q('[data-dvm]'))){ const k=el.dataset.dvm;
      if(k==='open') dvmAsk('Open release-notes.md','Open file',()=>{ S.name='release-notes.md'; S.text=DVM_SAMPLE; S.saved=DVM_SAMPLE; S.mode='Write Markdown'; S.status='Opened release-notes.md.'; draw(); });
      else if(k==='paste'){ S.mode='Paste HTML'; draw(); }
      else if(k==='use'){ if(!S.html.trim()) return; dvmAsk('Use the converted HTML','Replace',()=>{ const r=dvmFromHtml(S.html); S.text=r.md; S.mode='Write Markdown'; S.status=r.msg; S.pane='Preview'; draw(); }); }
      else if(k==='toc'){ if(!S.text.trim()){ toast('Write or open some Markdown first.'); return; } toc(); }
      return; }
    dvClick(e); };
  v.onchange=e=>{ if(e.target.dataset.dvsel==='levels'){ S.levels=e.target.value; paintOut(); } };
  dvTip('Write with a live preview, outline and table of contents. Save .md, or download a web page or a printable document. Files up to 4 MB (.md, .markdown or .txt). Links open in the browser only on ⌘-click; images are shown as labels and never loaded.');
  DV.copy=null;
  if(spec.id==='html_to_markdown'&&!S.html) S.html='<h1>Team handbook</h1>\n<p>Read this <strong>before</strong> your first day. See <a href="https://intranet.example.com/it">IT setup</a>.</p>\n<ul><li>Laptop</li><li>Badge</li></ul>\n<script>analytics()<\/script><style>p{color:red}</style>';
  draw();
};
function dvmKeys(e){
  if(!e.metaKey&&!e.ctrlKey) return; const a=e.target, s=a.selectionStart, en=a.selectionEnd, sel=a.value.slice(s,en);
  const put=(txt,c0,c1)=>{ e.preventDefault(); e.stopImmediatePropagation(); a.setRangeText(txt,s,en,'end'); if(c0!==undefined) a.setSelectionRange(s+c0,s+c1); a.dispatchEvent(new Event('input')); };
  const k=e.key.toLowerCase();
  if(k==='b') put(`**${sel||'bold'}**`,2,2+(sel||'bold').length); else if(k==='i') put(`*${sel||'italic'}*`,1,1+(sel||'italic').length); else if(k==='k') put(`[${sel||'text'}](https://)`,(sel||'text').length+3,(sel||'text').length+11);
  else if(e.shiftKey&&(e.code==='Digit7'||e.code==='Digit8')) put((sel||'item').split('\n').map((l,i)=>(e.code==='Digit7'?`${i+1}. `:'- ')+l).join('\n'));
}
function dvmDownload(){
  const D=DVM.dl; if(!D.name) D.name=DVM.name.replace(/\.[^.]+$/,'');
  const draw=()=>{ sheet(`<h2>Export</h2><div class="seg" role="group" aria-label="Format" style="margin:12px 0">${['HTML page','PDF'].map(x=>`<button aria-pressed="${x===D.fmt}" data-dvdl="${x}">${x}</button>`).join('')}</div>
    ${D.fmt==='PDF'?`<div class="fields two"><div class="fld"><label>Page size</label>${dvSel('page',['A4','US Letter'],D.page,'Page size')}</div><div class="fld"><label>Margins</label>${dvSel('margin',['Narrow · 15 mm','Normal · 20 mm','Wide · 30 mm'],D.margin,'Margins')}</div></div><p style="margin:10px 0">${dvCk('nums','Page numbers',D.nums)} ${dvCk('toc','Table of contents',D.toc)}</p>`:''}
    <div class="fld"><label for="dvdl-name">File name</label><div class="input"><input id="dvdl-name" maxlength="200" value="${esc(D.name)}"><span class="unit">.${D.fmt==='PDF'?'pdf':'html'}</span></div></div>
    <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="dvdl-go">Download</button></div>`);
    const s=$('#sheet'); s.onclick=e=>{ const f=e.target.closest('[data-dvdl]'), c=e.target.closest('[data-dvck]'); if(f){ D.fmt=f.dataset.dvdl; draw(); } else if(c){ D[c.dataset.dvck]=!D[c.dataset.dvck]; c.setAttribute('aria-checked',D[c.dataset.dvck]); } };
    s.onchange=e=>{ const k=e.target.dataset.dvsel; if(k) D[k]=e.target.value; };
    $('#dvdl-name').oninput=e=>{ D.name=e.target.value; };
    $('#dvdl-go').onclick=()=>{ closeSheet(); dvSaved(`${(D.name||'Untitled').trim()}.${D.fmt==='PDF'?'pdf':'html'}`); };
  };
  draw();
}

/* ── Spreadsheet & Data Converter, with Clean & explore ── */
const DC={mode:'Convert',from:'Detect',to:'JSON',text:'order_id,order_date,customer,city,amount,status\nA-1001,2026-01-03,Harbour Tea Co,Leeds,182.40,paid\nA-1002,2026-01-03,Nova Prints,London,96.00,paid\nA-1003,2026-01-04,Greenfield Ltd,,412.75,pending\nA-1002,2026-01-03,Nova Prints,London,96.00,paid\nA-1005,2026-01-06,Kite & Co,Bristol,58.20,refunded\nA-1006,2026-01-07, Orchard Bakery ,London,=SUM(A1),paid\nA-1007,2026-01-09,Harbour Tea Co,Leeds,,paid\nA-1008,2026-01-11,Nova Prints,london,120.00,paid\n',
  file:null,sheet:'Budget',wb:null,tab:'Table',steps:[],filter:[],show:null,match:'Every column matches',keys:[],sort:null,menu:null,form:null,ferr:'',rules:[],ruleForm:null,rerr:'',saved:false,
  chart:{kind:'Bar',group:null,agg:'Count of rows',col:null,file:'Save as PNG'},status:''};
const DC_BOOK={name:'team-budget.xlsx',bytes:49152,sheets:{Budget:'team,quarter,budget,spent\nFinance,Q1,12000,11240\nDesign,Q1,8000,8420\nSales,Q1,15000,13910\nFinance,Q2,12000,9875\nDesign,Q2,8000,6310\n',Notes:'note,owner\nQ2 design spend includes the rebrand,Priya Shah\nSales travel moved to Q3,Tom Okafor\n'}};
function dcCsv(src,d){ const rows=[]; let row=[],f='',q=false; for(let i=0;i<src.length;i++){ const c=src[i]; if(q){ if(c==='"'&&src[i+1]==='"'){ f+='"'; i++; } else if(c==='"') q=false; else f+=c; } else if(c==='"'&&f==='') q=true; else if(c===d){ row.push(f); f=''; } else if(c==='\n'||c==='\r'){ if(c==='\r'&&src[i+1]==='\n') i++; row.push(f); rows.push(row); row=[]; f=''; } else f+=c; }
  if(f!==''||row.length){ row.push(f); rows.push(row); } return rows.filter(r=>r.length>1||r[0]!==''); }
function dcDetect(t){ t=t.trimStart(); const first=t.split(/\r?\n/,1)[0]; return /^[{[]/.test(t)?'JSON':first.includes('\t')?'TSV':(/^(?:---\s*$|- |[\w"' -]+:\s)/m.test(t)&&!first.includes(','))?'YAML':'CSV'; }
function dcSource(){ if(DC.file) return {fmt:DC.file.fmt,text:DC.file.fmt==='Excel'?DC_BOOK.sheets[DC.sheet]:DC.file.text}; return {fmt:DC.from==='Detect'?dcDetect(DC.text):DC.from,text:DC.text}; }
function dcTable(){ const s=dcSource(); if(!s.text.trim()) return null;
  if(s.fmt==='JSON'||s.fmt==='YAML'){ let d; if(s.fmt==='JSON'){ const a=dvJson(s.text); if(!a.ok) throw Error('bad'); d=JSON.parse(s.text); } else d=dvYaml(s.text); if(!Array.isArray(d)) d=[d]; if(!d.every(x=>x&&typeof x==='object'&&!Array.isArray(x))) throw Error('bad');
    const cols=[...new Set(d.flatMap(Object.keys))]; return {cols,rows:d.map(o=>cols.map(c=>o[c]===undefined||o[c]===null?'':typeof o[c]==='object'?JSON.stringify(o[c]):String(o[c])))}; }
  const r=dcCsv(s.text,s.fmt==='TSV'||s.fmt==='Excel'&&false?'\t':','); if(!r.length) throw Error('bad'); const w=Math.max(...r.map(x=>x.length)); return {cols:r[0].map((c,i)=>c||`column_${i+1}`),rows:r.slice(1).map(x=>Array.from({length:w>r[0].length?r[0].length:r[0].length},(_,i)=>x[i]??''))}; }
const dcNum=v=>v!==''&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(String(v).trim())&&!/^[+-]?0\d/.test(String(v).trim());
const dcDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(String(v).trim());
function dcType(vals){ const f=vals.filter(v=>String(v).trim()!==''); if(!f.length) return 'text'; if(f.every(dcNum)) return 'number'; if(f.every(dcDate)) return 'date'; return 'text'; }
const dcGuard=v=>/^[=+\-@\t\r]/.test(String(v))&&!dcNum(v)?"'"+v:v;
function dcWrite(T,to){
  const {cols,rows}=T, types=cols.map((_,i)=>dcType(rows.map(r=>r[i]))), val=(v,i)=>v===''?null:types[i]==='number'?Number(v):v;
  if(to==='CSV'||to==='TSV'||to==='Excel'){ const d=to==='TSV'?'\t':',', q=s=>{ s=String(dcGuard(s)); return /["\n\r]/.test(s)||s.includes(d)?`"${s.replace(/"/g,'""')}"`:s; }; return [cols.map(q).join(d),...rows.map(r=>r.map(q).join(d))].join('\n')+'\n'; }
  if(to==='JSON') return JSON.stringify(rows.map(r=>Object.fromEntries(cols.map((c,i)=>[c,val(r[i],i)]))),null,2).replace(/^(\s*"(?:[^"\\]|\\.)*"): /gm,'$1:');
  if(to==='YAML') return rows.map(r=>dvToYaml([Object.fromEntries(cols.map((c,i)=>[c,val(r[i],i)]))])).join('\n')+'\n';
  if(to==='HTML') return `<table>\n  <thead>\n    <tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr>\n  </thead>\n  <tbody>\n${rows.map(r=>`    <tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('\n')}\n  </tbody>\n</table>\n`;
  if(to==='SQL'){ if(new Set(cols).size!==cols.length) throw Error('SQL export requires unique column names'); const id=s=>`"${String(s).replace(/"/g,'""')}"`, lit=(v,i)=>v===''?'NULL':types[i]==='number'?String(Number(v)):/^(true|false)$/i.test(v)?v.toUpperCase():`'${String(v).replace(/'/g,"''")}'`;
    return rows.map(r=>`INSERT INTO "exported_table" (${cols.map(id).join(', ')}) VALUES (${r.map(lit).join(', ')});`).join('\n')+'\n'; }
  return '';
}
const DC_EXT={JSON:'json',CSV:'csv',TSV:'tsv',Excel:'xlsx',YAML:'yaml',HTML:'html',SQL:'sql'};
function dcBase(){ return DC.file?DC.file.name.replace(/\.[^.]+$/,''):'converted'; }
function dcChoose(){ DC.file={name:DC_BOOK.name,bytes:DC_BOOK.bytes,fmt:'Excel'}; DC.from='Excel'; DC.sheet='Budget'; DC.steps=[]; DC.rules=[]; DC.show=null; DC.filter=[]; DC.sort=null; DC.chart.group=null; DC.chart.col=null; if(DC.to==='Excel'&&DC.mode==='Convert') DC.to='JSON'; DC.status=DC.mode==='Clean & explore'?'Opened. The original file is never changed.':''; if(st.spec&&st.spec.custom==='dataconv') DC.redraw&&DC.redraw(); toast(`Opened ${DC_BOOK.name}`); }
/* Clean & explore: steps replay from the original on every change, like the app's in-memory table. */
function dcApply(T){ let cols=[...T.cols], rows=T.rows.map(r=>[...r]); const counts=[];
  for(const s of DC.steps){ const ci=cols.indexOf(s.col); let bad=0;
    if(s.op==='sort') rows.sort((a,b)=>{ const x=a[ci],y=b[ci], n=dcNum(x)&&dcNum(y)?Number(x)-Number(y):String(x).localeCompare(String(y)); return s.dir==='Z→A'?-n:n; });
    else if(s.op==='trim') rows.forEach(r=>{ if(ci>=0) r[ci]=String(r[ci]).trim(); else r.forEach((c,i)=>r[i]=String(c).trim()); });
    else if(s.op==='case') rows.forEach(r=>{ const v=String(r[ci]); r[ci]=s.v==='UPPER CASE'?v.toUpperCase():s.v==='lower case'?v.toLowerCase():v.replace(/\S+/g,w=>w[0].toUpperCase()+w.slice(1).toLowerCase()); });
    else if(s.op==='fill'){ rows.forEach((r,i)=>{ if(String(r[ci]).trim()==='') r[ci]=s.how==='With a value'?s.v:s.how==='From the row above'?(rows[i-1]||[])[ci]??'':(rows[i+1]||[])[ci]??''; }); }
    else if(s.op==='replace'){ const re=s.pattern?new RegExp(s.find,'g'):new RegExp(s.find.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'g'); rows.forEach(r=>{ r[ci]=String(r[ci]).replace(re,s.pattern?s.rep:s.rep.replace(/\$/g,'$$$$')); }); }
    else if(s.op==='type'){ rows.forEach(r=>{ const v=String(r[ci]).trim(); if(v==='') return; if(s.v==='Number'){ const n=Number(v.replace(/,/g,'')); if(isFinite(n)) r[ci]=String(n); else bad++; } else if(s.v.startsWith('Date')){ let m; if((m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(v))) return; if(s.order!=='Only year-month-day dates'&&(m=/^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(v))){ const [d,mo]=s.order==='Dates read as month/day'?[m[2],m[1]]:[m[1],m[2]]; r[ci]=`${m[3]}-${mo.padStart(2,'0')}-${d.padStart(2,'0')}`; } else bad++; } }); }
    else if(s.op==='rename') cols[ci]=s.v;
    else if(s.op==='delete'){ cols.splice(ci,1); rows.forEach(r=>r.splice(ci,1)); }
    else if(s.op==='split'){ const names=s.names; rows.forEach(r=>{ const v=String(r[ci]); let parts=s.at==='At the first space'?(v.includes(' ')?[v.slice(0,v.indexOf(' ')),v.slice(v.indexOf(' ')+1)]:[v,'']):v.split(s.at==='At every space'?/ +/:s.at==='At commas'?/,/:s.text); parts=names.map((_,k)=>k<names.length-1?parts[k]??'':parts.slice(k).join(s.at==='At commas'?',':s.at==='At this text…'?s.text:' ')); r.splice(ci+1,0,...parts); }); cols.splice(ci+1,0,...names); }
    else if(s.op==='merge'){ const idx=s.with.map(c=>cols.indexOf(c)); rows.forEach(r=>{ r[ci]=[r[ci],...idx.map(i=>r[i])].filter(x=>String(x)!=='').join(s.sep); }); if(s.name!==s.col) cols[ci]=s.name; }
    else if(s.op==='dedupe'){ const seen=new Set(), ks=s.keys.length?s.keys.map(k=>cols.indexOf(k)):cols.map((_,i)=>i); rows=rows.filter(r=>{ const k=JSON.stringify(ks.map(i=>r[i])); if(seen.has(k)) return false; seen.add(k); return true; }); }
    counts.push([rows.length,bad]); }
  return {cols,rows,counts};
}
function dcFilter(T){ const tests=DC.filter.map(c=>{ const ci=T.cols.indexOf(c.column); if(ci<0) throw Error(`The column “${c.column}” is not in the table any more. Remove its filter.`);
    return r=>{ const v=String(r[ci]), want=String(c.value??''); if(c.op==='blank') return v.trim()===''; if(c.op==='not_blank') return v.trim()!==''; if(c.op==='contains') return v.toLowerCase().includes(want.toLowerCase());
      const n=dcNum(v)&&dcNum(want), x=n?Number(v):v.toLowerCase(), y=n?Number(want):want.toLowerCase(); return {eq:x===y,ne:x!==y,gt:x>y,ge:x>=y,lt:x<y,le:x<=y}[c.op]; }; });
  return {rows:T.rows.map((r,i)=>[r,i]).filter(([r])=>tests.every(t=>t(r)))}; }
function dcDupes(T){ const ks=DC.match==='Chosen columns match'&&DC.keys.length?DC.keys.map(k=>T.cols.indexOf(k)).filter(i=>i>=0):T.cols.map((_,i)=>i), seen=new Map(), dup=new Set();
  T.rows.forEach((r,i)=>{ const k=JSON.stringify(ks.map(j=>String(r[j]))); if(seen.has(k)) dup.add(i); else seen.set(k,i); }); return dup; }
function dcRuleFails(T,rule){ const ci=T.cols.indexOf(rule.col), out=[]; if(ci<0) return out; const seen=new Map();
  T.rows.forEach((r,i)=>{ const v=String(r[ci]).trim(); let ok=true; const blank=v==='';
    switch(rule.rule){ case 'Required': ok=!blank; break; case 'Unique': if(!blank){ ok=!seen.has(v); seen.set(v,1); } break;
      case 'Number range': ok=blank||(dcNum(v)&&(rule.min===''||+v>=+rule.min)&&(rule.max===''||+v<=+rule.max)); break;
      case 'Date range': ok=blank||(dcDate(v)&&(!rule.min||v>=rule.min)&&(!rule.max||v<=rule.max)); break;
      case 'Length': ok=blank||((rule.min===''||v.length>=+rule.min)&&(rule.max===''||v.length<=+rule.max)); break;
      case 'One of a list': ok=blank||rule.values.includes(v); break; case 'Looks like an email': ok=blank||/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(v); break;
      case 'Looks like a URL': ok=blank||/^https?:\/\/[^\s]+\.[^\s]+/.test(v); break; case 'Looks like a phone number': ok=blank||((v.match(/\d/g)||[]).length>=7&&(v.match(/\d/g)||[]).length<=15&&/^[\d\s()+.-]+$/.test(v)); break;
      case 'Matches a pattern': try{ ok=blank||new RegExp(`^(?:${rule.pattern})$`).test(v); }catch(_){ ok=true; } break; }
    if(!ok) out.push(i); });
  return out; }
const dcRuleText=r=>`${r.col}: ${r.rule}${r.rule==='Number range'||r.rule==='Length'?` ${r.min===''?'…':r.min} to ${r.max===''?'…':r.max}`:r.rule==='Date range'?` ${r.min||'…'} to ${r.max||'…'}`:r.rule==='One of a list'?` (${r.values.length})`:''}`;
const DC_MENU=[['sortA','Sort A→Z'],['sortZ','Sort Z→A'],['split','Split…'],['merge','Merge with…'],['trim','Trim spaces'],['case','Change case…'],['fill','Fill blanks…'],['replace','Find & replace…'],['type','Change type…'],['rename','Rename…'],['delete','Delete column']];
const DC_STEPNAME={sort:s=>`Sort ${s.col} ${s.dir}`,trim:s=>`Trim spaces · ${s.col}`,case:s=>`Change case · ${s.col} · ${s.v}`,fill:s=>`Fill blanks · ${s.col}`,replace:s=>`Find & replace · ${s.col}`,type:s=>`Change type · ${s.col} · ${s.v}`,rename:s=>`Rename ${s.col} → ${s.v}`,delete:s=>`Delete column ${s.col}`,split:s=>`Split ${s.col}`,merge:s=>`Merge ${s.col} with ${s.with.join(', ')}`,dedupe:s=>`Remove duplicates${s.keys.length?` · ${s.keys.join(', ')}`:''}`};
function dcForm(T,f){
  const c=f.col, inp=(id,val,ph,max)=>`<div class="input"><input data-dcf="${id}" value="${esc(val??'')}" ${max?`maxlength="${max}"`:''} placeholder="${esc(ph||'')}" spellcheck="false" autocomplete="off"></div>`;
  let body='', title='';
  if(f.op==='split'){ title=`Split “${c}”`; const vals=T.rows.slice(0,3).map(r=>String(r[T.cols.indexOf(c)]));
    body=`<div class="fields two"><div class="fld"><label>Split at</label>${dvSel('at',['At the first space','At every space','At commas','At this text…'],f.at,'Split at','data-dcs="at"')}</div>${f.at==='At this text…'?`<div class="fld"><label>Text</label>${inp('text',f.text,'',64)}</div>`:''}<div class="fld"><label>New columns (comma-separated)</label>${inp('names',f.names,'',0)}</div></div><p class="faint dv-hint">Preview: ${vals.map(x=>esc(x)).join(' · ')}</p>`; }
  else if(f.op==='merge'){ title=`Merge “${c}”`; body=`<p class="faint dv-hint">Choose 1 to 4 columns to merge with this one.</p><div class="dv-opts dv-flat">${T.cols.filter(x=>x!==c).map(x=>dvCk('m:'+x,x,f.with.includes(x))).join('')}</div><div class="fields two"><div class="fld"><label>Separator</label>${inp('sep',f.sep,'',8)}</div><div class="fld"><label>New column</label>${inp('name',f.name,'',256)}</div></div>`; }
  else if(f.op==='case'){ title=`Change case of “${c}”`; body=`<div class="fld"><label>Case</label>${dvSel('v',['UPPER CASE','lower case','Title Case'],f.v,'Case','data-dcs="v"')}</div>`; }
  else if(f.op==='fill'){ title=`Fill blanks in “${c}”`; body=`<div class="fields two"><div class="fld"><label>Fill with</label>${dvSel('how',['With a value','From the row above','From the row below'],f.how,'Fill with','data-dcs="how"')}</div>${f.how==='With a value'?`<div class="fld"><label>Value</label>${inp('v',f.v,'',4096)}</div>`:''}</div>`; }
  else if(f.op==='replace'){ title=`Find & replace in “${c}”`; body=`<div class="fields two"><div class="fld"><label>Find</label>${inp('find',f.find,'',4096)}</div><div class="fld"><label>Replace with ($1 for groups)</label>${inp('rep',f.rep,'',4096)}</div></div><p>${dvCk('pattern','Pattern',f.pattern)}</p>`; }
  else if(f.op==='type'){ title=`Change type of “${c}”`; body=`<div class="fields two"><div class="fld"><label>Type</label>${dvSel('v',['Number','Date (YYYY-MM-DD)','Text'],f.v,'Type','data-dcs="v"')}</div>${f.v.startsWith('Date')?`<div class="fld"><label>Order</label>${dvSel('order',['Dates read as day/month','Dates read as month/day','Only year-month-day dates'],f.order,'Order','data-dcs="order"')}</div>`:''}</div><p class="faint dv-hint">Cells that cannot be read keep their text and are counted.</p>`; }
  else if(f.op==='rename'){ title=`Rename “${c}”`; body=`<div class="fld"><label>New name</label>${inp('v',f.v,'',256)}</div>`; }
  return `<div class="card dv-cform"><h2>${esc(title)}</h2>${body}${DC.ferr?`<div class="errline">${ico('info')}<span>${esc(DC.ferr)}</span></div>`:''}<p class="dv-foot"><a class="link acc" data-dc="addstep">Add step</a><a class="link" data-dc="cancel">Cancel</a></p></div>`;
}
function dcCheckForm(T,f){
  if(DC.steps.length>=50) return 'A table can have up to 50 steps. Remove one to add another.';
  if(f.op==='split'){ const n=f.names.split(',').map(x=>x.trim()).filter(Boolean); if(n.length<2||n.length>10) return 'Name 2 to 10 new columns.'; if(f.at==='At the first space'&&n.length!==2) return 'Splitting at the first space makes 2 columns.'; if(f.at==='At this text…'&&!f.text) return 'Enter the text to split at.'; if(n.some(x=>T.cols.includes(x))) return 'Another column already has that name.'; f.namesArr=n; }
  if(f.op==='merge'){ if(f.with.length<1||f.with.length>4) return 'Choose 1 to 4 columns to merge with this one.'; if(!f.name.trim()) return 'Name the merged column.'; }
  if(f.op==='replace'){ if(!f.find) return 'Enter the text to find.'; if(f.pattern){ try{ new RegExp(f.find); }catch(_){ return 'The pattern is not valid.'; } } }
  if(f.op==='rename'){ if(!f.v.trim()) return 'Enter a name.'; if(T.cols.includes(f.v.trim())&&f.v.trim()!==f.col) return 'Another column already has that name.'; }
  return '';
}
function dcChartSvg(items,kind){
  if(!items.length) return '<p class="faint">No rows to chart.</p>';
  const W=720,H=300,L=48,B=70,mx=Math.max(...items.map(x=>x[1]),1), bw=(W-L-10)/items.length, y=v=>H-B-(v/mx)*(H-B-14);
  const ticks=[0,mx/2,mx].map(t=>`<line x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="${L-6}" y="${y(t)+4}" text-anchor="end">${+t.toFixed(2)}</text>`).join('');
  const marks=kind==='Line'?`<polyline fill="none" stroke="var(--chart)" stroke-width="2.5" points="${items.map((x,i)=>`${L+bw*i+bw/2},${y(x[1])}`).join(' ')}"/>${items.map((x,i)=>`<circle cx="${L+bw*i+bw/2}" cy="${y(x[1])}" r="3.5" fill="var(--chart)"><title>${esc(x[0])}: ${x[1]}</title></circle>`).join('')}`
    :items.map((x,i)=>`<rect x="${L+bw*i+bw*.15}" y="${y(x[1])}" width="${bw*.7}" height="${H-B-y(x[1])}" rx="3" fill="var(--chart)"><title>${esc(x[0])}: ${x[1]}</title></rect>`).join('');
  const labels=items.map((x,i)=>{ const s=String(x[0]); return `<text transform="translate(${L+bw*i+bw/2},${H-B+14}) rotate(-35)" text-anchor="end">${esc(s.length>14?s.slice(0,14)+'…':s)}</text>`; }).join('');
  return `<svg class="dv-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Chart">${ticks}${marks}${labels}</svg>`;
}
function dcChartData(T){ const C=DC.chart, g=T.cols.indexOf(C.group), c=T.cols.indexOf(C.col), agg=C.agg;
  if(g<0) return {err:'Choose what to group by and the value to show.'}; const groups=new Map();
  for(const r of T.rows){ const k=String(r[g]).trim()||'(blank)'; if(!groups.has(k)) groups.set(k,[]); if(agg==='Count of rows'){ groups.get(k).push(1); continue; } const v=String(r[c]).trim(); if(v==='') continue; if(!dcNum(v)) return {err:'The value column must hold numbers for this summary.'}; groups.get(k).push(Number(v)); }
  const tot=a=>agg==='Average of'?(a.length?a.reduce((x,y)=>x+y,0)/a.length:0):a.reduce((x,y)=>x+y,0);
  const ranked=[...groups].sort((a,b)=>tot(b[1])-tot(a[1])), kept=ranked.slice(0,12).map(([k,a])=>[k,Math.round(tot(a)*100)/100]), rest=ranked.slice(12);
  return {items:kept,note:rest.length?`Showing the 12 largest groups; ${rest.length} more are grouped as Other (${tot(rest.flatMap(x=>x[1]))}). Uses the rows after steps and filter.`:'Uses the rows after steps and filter.'}; }
const DC_TAB_OF={data_clean_explore:'Table',data_profile:'Profile',data_duplicates:'Table',data_validate:'Rules',data_chart:'Chart'};
BESPOKE.dataconv=(spec,v,t)=>{
  if(DV.lastId!==spec.id){ if(spec.id==='data_converter') DC.mode='Convert'; else { DC.mode='Clean & explore'; DC.tab=DC_TAB_OF[spec.id]; DC.show=spec.id==='data_duplicates'?'dup':null; } }
  DV.lastId=spec.id; DV.lastView=null; DV.regen=null;
  const draw=()=>{
    const src=dcSource(), CE=DC.mode==='Clean & explore'; let T=null, err='';
    try{ T=dcTable(); }catch(_){ err='The file or requested format cannot be converted. Check the input and try again.'; }
    const fromOpts=['Detect','CSV','TSV','JSON','YAML','Excel','Excel 97–2004'];
    const top=`<div class="dv-ph dc-top"><div class="seg" role="group" aria-label="Mode">${['Convert','Clean & explore'].map(x=>`<button aria-pressed="${x===DC.mode}" data-dc-mode="${x}">${x}</button>`).join('')}</div>
      <label class="dv-inl">From <div class="input sel dv-sel"><select data-dcsel="from" aria-label="From">${fromOpts.map(o=>`<option ${o===DC.from?'selected':''} ${/^Excel/.test(o)&&!DC.file?'disabled':''}>${o}</option>`).join('')}</select></div></label>
      <label class="dv-inl">To <div class="input sel dv-sel"><select data-dcsel="to" aria-label="To">${['JSON','CSV','TSV','Excel','YAML','HTML','SQL'].map(o=>`<option ${o===DC.to?'selected':''} ${!CE&&o===src.fmt?'disabled':''}>${o}</option>`).join('')}</select></div></label></div>`;
    if(!CE){
      let out='', ok=false, text='';
      if(!err&&T){ try{ text=dcWrite(T,DC.to); ok=true; }catch(e){ err=e.message; } }
      if(ok){ const ext=DC.to; if(ext==='CSV'||ext==='TSV'){ const r=dcCsv(text,ext==='TSV'?'\t':','); out=`<div class="dv-tablewrap"><table class="tb"><thead><tr>${r[0].map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${r.slice(1,201).map(x=>`<tr>${x.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${r.length>201?'<p class="faint dv-hint">Showing the first 200 rows. Download for the rest.</p>':''}`; }
        else if(ext==='Excel'){ const r=dcCsv(text,','); out=`<p class="muted dv-hint">Excel workbook · ${dvFmt(2600+text.length*2)} bytes. The table it holds:</p><div class="dv-tablewrap"><table class="tb"><thead><tr>${r[0].map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${r.slice(1,201).map(x=>`<tr>${x.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; }
        else out=`<pre class="out dv-code dv-out">${esc(text.slice(0,200000))}</pre>`; }
      const input=DC.file?`<div class="frow dc-file"><span class="ftype xls">XLSX</span><div class="fn"><b>${esc(DC.file.name)}</b><span>${dvFmt(DC.file.bytes)} bytes</span></div><a class="link" data-dc="paste">Paste text instead</a></div>
          ${Object.keys(DC_BOOK.sheets).length>1?`<div class="fld" style="margin-top:10px"><label>Worksheet</label><div class="input sel dv-sel"><select data-dcsel="sheet" aria-label="Worksheet">${Object.keys(DC_BOOK.sheets).map(s=>`<option ${s===DC.sheet?'selected':''}>${s}</option>`).join('')}</select></div></div>`:''}`
        :`<textarea class="ta dv-code dv-tall" id="dc-in" wrap="off" maxlength="1048576" spellcheck="false" placeholder="Paste CSV, TSV, JSON or YAML, or drop a file here">${esc(DC.text)}</textarea>`;
      v.innerHTML=`<div class="tool dv-wide">${top}<div class="dv-panes"><div class="card dv-pane"><div class="dv-ph"><b>Input</b><span class="faint">${DC.file?'XLSX file':DC.text.trim()?`${src.fmt} detected`:''}</span><a class="link" data-dc="choose">Choose file…</a></div>${input}</div>
        <div class="card dv-pane"><div class="dv-ph"><b>Preview</b><span class="dv-badge">${!T&&!err?'':ok?`<span class="chip-ok">${esc(DC.to)}</span>`:'<span class="dv-bad">✕ Not converted</span>'}</span></div>${err?`<div class="errline">${ico('info')}<span>${esc(err)}</span></div>`:out||'<p class="faint">The converted result appears here.</p>'}</div></div></div>`;
      hydrate(v);
      const name=`${dcBase()}.${DC_EXT[DC.to]}`;
      ownBar(!T&&!err?'Paste a table or choose a file':ok?`${ico('check')}Converted as you type`:'✕ Check the input and the From menu',[{l:'Copy',dis:!ok||DC.to==='Excel',kc:['⌘','↩'],fn:()=>dvCopied('Copied.')},{l:`Download .${DC_EXT[DC.to]}`,p:1,dis:!ok,fn:()=>dvSaved(name)}],ok?'ok':err?'bad':'');
      DV.copy=()=>{ if(ok&&DC.to!=='Excel') dvCopied('Copied.'); };
      const i=$('#dc-in'); if(i){ let tm; i.oninput=()=>{ DC.text=i.value; clearTimeout(tm); tm=setTimeout(()=>{ draw(); const n=$('#dc-in'); n.focus(); n.setSelectionRange(n.value.length,n.value.length); },250); }; }
      dvTip('Converts on this Mac as you paste or choose a file. Your original file is unchanged and nothing is saved until you download. Reads CSV, TSV, Excel, JSON and YAML. Writes CSV, TSV, Excel, JSON, YAML, HTML and SQL. ⌘↵ copies, ⌘O opens a file. Files up to 64 MB, pasted text up to 1 MB; tables up to 50,000 rows, 256 columns and 250,000 cells. Clean & explore keeps the table in memory only while OfficeKit is open.');
      return;
    }
    /* Clean & explore */
    if(!T||err){ v.innerHTML=`<div class="tool dv-wide">${top}<div class="drop" data-dc="choose"><span class="di">${ico('drop')}</span><div><b>Choose or drop a file to clean and explore it.</b><span>CSV, TSV, Excel, JSON or YAML · the original file is never changed</span></div><button class="btn" data-dc="choose">${ico('plus')}Choose file…</button></div>${err?`<div class="errline">${ico('info')}<span>Choose a CSV, TSV, Excel, JSON or YAML file.</span></div>`:''}</div>`; hydrate(v); ownBar('Choose or drop a file to clean and explore it.',[]); return; }
    const A=dcApply(T); let shownRows, ferr='';
    try{ shownRows=dcFilter(A).rows; }catch(e){ ferr=e.message; shownRows=A.rows.map((r,i)=>[r,i]); }
    if(DC.sort){ const ci=A.cols.indexOf(DC.sort.col); if(ci>=0) shownRows=[...shownRows].sort((a,b)=>{ const x=a[0][ci],y=b[0][ci], n=dcNum(x)&&dcNum(y)?x-y:String(x).localeCompare(String(y)); return DC.sort.dir==='Z→A'?-n:n; }); }
    const dup=dcDupes(A), blanks=new Set(A.rows.map((r,i)=>r.some(c=>String(c).trim()==='')?i:-1).filter(i=>i>=0)), fails=new Set(DC.rules.flatMap(r=>dcRuleFails(A,r)));
    if(DC.show==='dup') shownRows=shownRows.filter(([,i])=>dup.has(i)); else if(DC.show==='blank') shownRows=shownRows.filter(([,i])=>blanks.has(i)); else if(DC.show==='fail') shownRows=shownRows.filter(([,i])=>fails.has(i));
    const fname=DC.file?DC.file.name:'Pasted table', base=DC.file?dcBase():'table', ext=DC_EXT[DC.to];
    const head=`<div class="dv-ph dc-wbhead"><b>${esc(fname)}</b><span class="faint">${dvFmt(A.rows.length)} rows · ${A.cols.length} columns${shownRows.length!==A.rows.length?` · ${dvFmt(shownRows.length)} shown`:''}</span><a class="link" data-dc="choose">Choose another file…</a></div>
      <div class="ttabs dv-sub" role="tablist">${['Table','Profile','Rules','Chart'].map(x=>`<button role="tab" aria-selected="${x===DC.tab}" data-dc-tab="${x}">${x}</button>`).join('')}</div>`;
    let body='', btns=[], status=DC.status||'Opened. The original file is never changed.';
    if(DC.tab==='Table'){
      const colMeta=A.cols.map((c,i)=>{ const vals=A.rows.map(r=>r[i]); return `${dcType(vals)} · ${vals.filter(x=>String(x).trim()==='').length} blank · ${new Set(vals).size} different`; });
      body=`<div class="dc-side"><div class="card"><h2>Steps</h2>${DC.steps.length?`<ol class="dc-steps">${DC.steps.map((s,i)=>`<li><span>${i+1}. ${esc(DC_STEPNAME[s.op](s))} · ${dvFmt(A.counts[i][0])} rows${A.counts[i][1]?` · ${A.counts[i][1]} not converted`:''}</span><button class="row-act" data-dc-rmstep="${i}" aria-label="Remove step">×</button></li>`).join('')}</ol>`:'<p class="faint dv-hint">None yet. Use a column’s ▾ menu.</p>'}</div></div>
        <div class="dc-main">${DC.form?dcForm(A,DC.form):''}${filterHTML(A.cols,c=>A.rows.map(r=>r[A.cols.indexOf(c)]),DC.filter)}<div class="dv-ph dc-tools">
          <span class="faint">Show only</span><button class="dc-chip" aria-pressed="${DC.show==='dup'}" data-dc-show="dup">Duplicates <span class="chip-n">${dup.size}</span></button><button class="dc-chip" aria-pressed="${DC.show==='blank'}" data-dc-show="blank">Blanks <span class="chip-n">${blanks.size}</span></button>${DC.rules.length?`<button class="dc-chip" aria-pressed="${DC.show==='fail'}" data-dc-show="fail">Rule failures <span class="chip-n">${fails.size}</span></button>`:''}</div>
          ${ferr?`<div class="errline">${ico('info')}<span>${esc(ferr)}</span></div>`:''}
          ${DC.show==='dup'?`<div class="card dc-dup"><div class="seg" role="group" aria-label="Which columns must match">${['Every column matches','Chosen columns match'].map(x=>`<button aria-pressed="${x===DC.match}" data-dc-match="${x}">${x}</button>`).join('')}</div>${DC.match==='Chosen columns match'?`<div class="dv-opts dv-flat">${A.cols.map(c=>dvCk('k:'+c,c,DC.keys.includes(c))).join('')}</div>`:''}<p class="faint dv-hint">The first row of each group is kept.${dup.size?` <a class="link acc" data-dc="dedupe">Remove ${dup.size} duplicate row${dup.size===1?'':'s'}</a>`:''}</p></div>`:''}
          <div class="dv-tablewrap dc-grid"><table class="tb"><thead><tr><th class="r">#</th>${A.cols.map((c,i)=>`<th><div class="dc-colh"><a class="dc-sort" data-dc-sort="${esc(c)}">${esc(c)}${DC.sort&&DC.sort.col===c?(DC.sort.dir==='A→Z'?' ↑':' ↓'):''}</a><button class="row-act dc-menu" data-dc-menu="${esc(c)}" aria-label="Column options for ${esc(c)}">▾</button></div><span class="dc-meta">${esc(colMeta[i])}</span>${DC.menu===c?`<div class="dc-pop" role="menu">${DC_MENU.map(([k,l])=>`<button role="menuitem" data-dc-op="${k}">${l}</button>`).join('')}</div>`:''}</th>`).join('')}</tr></thead>
          <tbody>${shownRows.slice(0,500).map(([r,i])=>`<tr class="${DC.show==='dup'&&dup.has(i)||DC.show==='fail'&&fails.has(i)?'dv-hl':''}"><td class="r faint">${i+1}</td>${r.map(c=>String(c).trim()===''?'<td class="dc-blank">blank</td>':`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>
          ${!A.rows.length?'<p class="faint dv-hint">This table has no rows.</p>':!shownRows.length?'<p class="faint dv-hint">No rows match.</p>':''}</div></div>`;
      btns=[{l:'Copy',dis:DC.to==='Excel',kc:['⌘','↩'],fn:()=>dvCopied('Table copied.')},{l:`Download .${ext}`,p:1,fn:()=>dvSaved(`${base}.${ext}`)}];
      DV.copy=()=>{ if(DC.to!=='Excel') dvCopied('Table copied.'); };
    } else if(DC.tab==='Profile'){
      const prof=A.cols.map((c,i)=>{ const vals=A.rows.map(r=>String(r[i])), f=vals.filter(x=>x.trim()!==''), ty=dcType(vals), d=new Set(f); let mn='',mx='',note='';
        if(ty==='number'){ const n=f.map(Number); mn=Math.min(...n); mx=Math.max(...n); note=`average ${+(n.reduce((a,b)=>a+b,0)/n.length).toFixed(2)}`; } else if(ty==='date'){ mn=[...f].sort()[0]; mx=[...f].sort().pop(); }
        if(!f.length) note='empty'; else if(ty!=='number'){ if(d.size===f.length) note='every value is different'; else { const cnt={}; f.forEach(x=>cnt[x]=(cnt[x]||0)+1); const top=Object.entries(cnt).sort((a,b)=>b[1]-a[1])[0]; note=`most common: ${top[0]} (${top[1]})`; } }
        return [c,ty,vals.length-f.length,d.size,mn,mx,note]; });
      body=`<div class="card"><div class="dv-tablewrap"><table class="tb"><thead><tr>${['Column','Type','Blank','Distinct','Min','Max','Notes'].map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${prof.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="faint dv-hint">Uses the rows after steps.</p></div>`;
      btns=[{l:'Copy profile',kc:['⌘','↩'],fn:()=>dvCopied('Profile copied.')},{l:'Download profile',p:1,fn:()=>dvSaved(`${base}-profile.csv`)}];
      DV.copy=()=>dvCopied('Profile copied.');
    } else if(DC.tab==='Rules'){
      const R=DC.ruleForm, any=new Set(DC.rules.flatMap(r=>dcRuleFails(A,r)));
      body=`<div class="card"><h2>Rules</h2>${DC.rules.length?`<table class="tb"><thead><tr><th>Rule</th><th class="r">Failing rows</th><th></th></tr></thead><tbody>${DC.rules.map((r,i)=>`<tr><td>${esc(dcRuleText(r))}</td><td class="r">${dcRuleFails(A,r).length}</td><td class="dv-acts"><button class="row-act" data-dc-rmrule="${i}" aria-label="Remove rule">×</button></td></tr>`).join('')}</tbody></table>
        <p class="dv-foot"><span>${any.size} row${any.size===1?'':'s'} fail at least one rule.</span>${any.size?'<a class="link acc" data-dc="failing">Show failing rows</a>':''}</p>`:'<p class="faint dv-hint">No rules yet. Add a rule to check every row.</p>'}
        ${R?`<div class="dv-rform"><div class="fields two"><div class="fld"><label>Column</label>${dvSel('col',['',...A.cols],R.col,'Column','data-dcr="col"')}</div><div class="fld"><label>Rule</label>${dvSel('rule',['','Required','Unique','Number range','Date range','Length','One of a list','Looks like an email','Looks like a URL','Looks like a phone number','Matches a pattern'],R.rule,'Rule','data-dcr="rule"')}</div>
          ${['Number range','Length'].includes(R.rule)?`<div class="fld"><label>Minimum</label><div class="input"><input data-dcri="min" value="${esc(R.min)}" inputmode="decimal"></div></div><div class="fld"><label>Maximum</label><div class="input"><input data-dcri="max" value="${esc(R.max)}" inputmode="decimal"></div></div>`:''}
          ${R.rule==='Date range'?`<div class="fld"><label>From</label><div class="input"><input type="date" data-dcri="min" value="${esc(R.min)}"></div></div><div class="fld"><label>To</label><div class="input"><input type="date" data-dcri="max" value="${esc(R.max)}"></div></div>`:''}
          ${R.rule==='One of a list'?`<div class="fld" style="grid-column:1/-1"><label>Allowed values, comma-separated</label><div class="input"><input data-dcri="vals" maxlength="20000" value="${esc(R.vals)}"></div></div>`:''}
          ${R.rule==='Matches a pattern'?`<div class="fld" style="grid-column:1/-1"><label>Pattern</label><div class="input"><input data-dcri="pattern" maxlength="4096" value="${esc(R.pattern)}"></div></div>`:''}</div>
          ${DC.rerr?`<div class="errline">${ico('info')}<span>${esc(DC.rerr)}</span></div>`:''}<p class="dv-foot"><a class="link acc" data-dc="addrule">Add rule</a><a class="link" data-dc="cancelrule">Cancel</a></p></div>`:`<p class="dv-foot"><a class="link acc" data-dc="newrule">Add rule…</a>${DC.rules.length?(DC.saved?'<a class="link" data-dc="forget">Forget saved rules</a>':'<a class="link" data-dc="saverules">Save rules for next time</a>'):''}</p>`}</div>`;
      btns=[{l:'Copy report',dis:!DC.rules.length,kc:['⌘','↩'],fn:()=>dvCopied('Report copied.')},{l:'Download report',p:1,dis:!DC.rules.length,fn:()=>dvSaved(`${base}-rules.csv`)}];
      DV.copy=()=>DC.rules.length&&dvCopied('Report copied.');
    } else {
      const C=DC.chart; if(!C.group||!A.cols.includes(C.group)) C.group=A.cols[0]; const numCols=A.cols.filter((c,i)=>dcType(A.rows.map(r=>r[i]))==='number'); if(!C.col||!A.cols.includes(C.col)) C.col=numCols[0]||A.cols[0];
      const filtered={cols:A.cols,rows:shownRows.map(x=>x[0])}, cd=dcChartData(filtered);
      body=`<div class="card"><div class="dv-opts dv-flat"><div class="seg" role="group" aria-label="Chart type">${['Bar','Line'].map(x=>`<button aria-pressed="${x===C.kind}" data-dc-kind="${x}">${x}</button>`).join('')}</div>
        <label class="dv-inl">Group by ${dvSel('group',A.cols,C.group,'Group by','data-dcc="group"')}</label><label class="dv-inl">Value ${dvSel('agg',['Count of rows','Sum of','Average of'],C.agg,'Value','data-dcc="agg"')}</label>${C.agg==='Count of rows'?'':dvSel('col',A.cols,C.col,'Value column','data-dcc="col"')}
        <label class="dv-inl">${dvSel('file',['Save as PNG','Save as SVG'],C.file,'Chart file type','data-dcc="file"')}</label></div>
        ${cd.err?`<div class="errline">${ico('info')}<span>${esc(cd.err)}</span></div>`:`${dcChartSvg(cd.items,C.kind)}<p class="faint dv-hint">${esc(cd.note)}</p>`}</div>`;
      btns=[{l:'Copy image',dis:!!cd.err,kc:['⌘','↩'],fn:()=>dvCopied('Chart copied as an image.')},{l:'Download chart',p:1,dis:!!cd.err,fn:()=>dvSaved(`${base}-chart.${C.file==='Save as SVG'?'svg':'png'}`)}];
      DV.copy=()=>!cd.err&&dvCopied('Chart copied as an image.');
    }
    v.innerHTML=`<div class="tool dv-wide">${top}<div class="card dc-wb">${head}<div class="${DC.tab==='Table'?'dc-tablelayout':''}">${body}</div></div></div>`;
    hydrate(v); ownBar(status,btns,'ok');
    filterBind(v,()=>DC.filter,list=>{ DC.filter=list; draw(); },draw);
    $$('[data-dcf]',v).forEach(i=>i.oninput=()=>{ DC.form[i.dataset.dcf]=i.value; });
    $$('[data-dcri]',v).forEach(i=>i.oninput=()=>{ DC.ruleForm[i.dataset.dcri]=i.value; });
    dvTip('Clean & explore: see every row, fix columns with steps you can undo, then export. The original file never changes. At most 3 open tables are kept in memory, each dropped after 30 minutes idle; nothing is written to disk.');
  };
  DC.redraw=draw;
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-dc-mode]'))){ DC.mode=el.dataset.dcMode; if(DC.mode==='Clean & explore'){ DC.status=dcSource().text.trim()?'Opened. The original file is never changed.':''; } draw(); return; }
    if((el=q('[data-dc-tab]'))){ DC.tab=el.dataset.dcTab; DC.menu=null; draw(); return; }
    if((el=q('[data-dc-show]'))){ DC.show=DC.show===el.dataset.dcShow?null:el.dataset.dcShow; draw(); return; }
    if((el=q('[data-dc-match]'))){ DC.match=el.dataset.dcMatch; draw(); return; }
    if((el=q('[data-dc-sort]'))){ const c=el.dataset.dcSort; DC.sort=!DC.sort||DC.sort.col!==c?{col:c,dir:'A→Z'}:DC.sort.dir==='A→Z'?{col:c,dir:'Z→A'}:null; draw(); return; }
    if((el=q('[data-dc-menu]'))){ DC.menu=DC.menu===el.dataset.dcMenu?null:el.dataset.dcMenu; draw(); return; }
    if((el=q('[data-dc-op]'))){ const op=el.dataset.dcOp, c=DC.menu; DC.menu=null; DC.ferr='';
      if(DC.steps.length>=50){ DC.status='A table can have up to 50 steps. Remove one to add another.'; draw(); return; }
      if(op==='sortA'||op==='sortZ') DC.steps.push({op:'sort',col:c,dir:op==='sortA'?'A→Z':'Z→A'}); else if(op==='trim') DC.steps.push({op:'trim',col:c}); else if(op==='delete') DC.steps.push({op:'delete',col:c});
      else DC.form={op,col:c,at:'At the first space',text:'',names:`${c}_1, ${c}_2`,with:[],sep:' ',name:c,v:op==='case'?'UPPER CASE':op==='type'?'Number':op==='rename'?c:'',how:'With a value',find:'',rep:'',pattern:false,order:'Dates read as day/month'};
      draw(); return; }
    if((el=q('[data-dc-rmstep]'))){ DC.steps.splice(+el.dataset.dcRmstep,1); draw(); return; }
    if((el=q('[data-dc-rmrule]'))){ DC.rules.splice(+el.dataset.dcRmrule,1); draw(); return; }
    if((el=q('[data-dc-kind]'))){ DC.chart.kind=el.dataset.dcKind; draw(); return; }
    if((el=q('[data-dvck]'))){ const k=el.dataset.dvck;
      if(k.startsWith('k:')){ const c=k.slice(2); DC.keys=DC.keys.includes(c)?DC.keys.filter(x=>x!==c):[...DC.keys,c]; draw(); return; }
      if(k.startsWith('m:')){ const c=k.slice(2), w=DC.form.with; DC.form.with=w.includes(c)?w.filter(x=>x!==c):[...w,c]; el.setAttribute('aria-checked',DC.form.with.includes(c)); return; }
      if(k==='pattern'&&DC.form){ DC.form.pattern=!DC.form.pattern; el.setAttribute('aria-checked',DC.form.pattern); } return; }
    if((el=q('[data-dc]'))){ const k=el.dataset.dc, T=dcTable(), A=T&&dcApply(T);
      if(k==='choose') dcChoose();
      else if(k==='paste'){ DC.file=null; DC.from='Detect'; draw(); }
      else if(k==='cancel'){ DC.form=null; DC.ferr=''; draw(); }
      else if(k==='addstep'){ const f=DC.form, er=dcCheckForm(A,f); if(er){ DC.ferr=er; draw(); return; }
        DC.steps.push(f.op==='split'?{op:'split',col:f.col,at:f.at,text:f.text,names:f.namesArr}:f.op==='merge'?{op:'merge',col:f.col,with:f.with,sep:f.sep,name:f.name.trim()}:f.op==='fill'?{op:'fill',col:f.col,how:f.how,v:f.v}:f.op==='replace'?{op:'replace',col:f.col,find:f.find,rep:f.rep,pattern:f.pattern}:f.op==='type'?{op:'type',col:f.col,v:f.v,order:f.order}:{op:f.op,col:f.col,v:f.v.trim?f.v.trim():f.v});
        DC.form=null; DC.ferr=''; draw(); }
      else if(k==='dedupe'){ DC.steps.push({op:'dedupe',col:'',keys:DC.match==='Chosen columns match'?[...DC.keys]:[]}); DC.show=null; draw(); }
      else if(k==='newrule'){ DC.ruleForm={col:'',rule:'',min:'',max:'',vals:'',pattern:''}; DC.rerr=''; draw(); }
      else if(k==='cancelrule'){ DC.ruleForm=null; DC.rerr=''; draw(); }
      else if(k==='addrule'){ const R=DC.ruleForm; let er='';
        if(!R.col||!R.rule) er='Choose a column and a rule.'; else if(DC.rules.length>=50) er='Up to 50 rules can be checked at once.';
        else if(R.rule==='Number range'&&((R.min===''&&R.max==='')||[R.min,R.max].some(x=>x!==''&&!dcNum(x)))) er='Enter a minimum, a maximum or both as numbers.';
        else if(R.rule==='Length'&&((R.min===''&&R.max==='')||[R.min,R.max].some(x=>x!==''&&!/^\d+$/.test(x)))) er='Lengths are whole numbers.';
        else if(['Number range','Length'].includes(R.rule)&&R.min!==''&&R.max!==''&&+R.min>+R.max) er='The minimum is larger than the maximum.';
        else if(R.rule==='Date range'&&((!R.min&&!R.max)||[R.min,R.max].some(x=>x&&!dcDate(x)))) er='Enter dates as YYYY-MM-DD.';
        else if(R.rule==='Date range'&&R.min&&R.max&&R.min>R.max) er='The first date is after the second.';
        else if(R.rule==='One of a list'&&(!R.vals.trim()||R.vals.split(',').length>200)) er='List up to 200 allowed values, separated by commas.';
        else if(R.rule==='Matches a pattern'&&!R.pattern) er='Enter a pattern.';
        if(er){ DC.rerr=er; draw(); return; }
        DC.rules.push({col:R.col,rule:R.rule,min:R.min,max:R.max,values:R.vals.split(',').map(x=>x.trim()).filter(Boolean),pattern:R.pattern}); DC.ruleForm=null; DC.rerr=''; draw(); }
      else if(k==='failing'){ DC.tab='Table'; DC.show='fail'; draw(); }
      else if(k==='saverules'){ DC.saved=true; DC.status='Rules saved on this Mac for files with these columns.'; draw(); }
      else if(k==='forget'){ DC.saved=false; DC.status='Saved rules removed.'; draw(); }
      return; }
    if(DC.menu&&!q('.dc-pop')){ DC.menu=null; draw(); }
  };
  v.onchange=e=>{ const T=e.target, d=T.dataset;
    if(d.dcsel==='from'){ DC.from=T.value; draw(); } else if(d.dcsel==='to'){ DC.to=T.value; draw(); } else if(d.dcsel==='sheet'){ DC.sheet=T.value; DC.steps=[]; draw(); }
    else if(d.dcs){ DC.form[d.dcs]=T.value; draw(); } else if(d.dcr){ DC.ruleForm[d.dcr]=T.value; draw(); } else if(d.dcc){ DC.chart[d.dcc]=T.value; draw(); } };
  draw();
};
/* ── Network diagnostics: Check a host / This Mac ── */
const NW={tab:'Check a host',host:'',checked:null,busy:'',opt:false,recent:[],firstDone:false,showFirst:false,err:'',explain:false,others:false,
  o:{type:'All record types',selector:'',resolver:'System resolver',server:'',count:'4',timeout:'3'}};
const NW_RES={'System resolver':'','Cloudflare · 1.1.1.1':'1.1.1.1','Google · 8.8.8.8':'8.8.8.8','OpenDNS · 208.67.222.222':'208.67.222.222','Other · enter an IP below':''};
const nwClock=()=>{ const d=new Date(); return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`; };
const nwIsIp=h=>/^(\d{1,3}\.){3}\d{1,3}$/.test(h)||/^[0-9a-f:]+:[0-9a-f:]*$/i.test(h);
// Prototype: sample answers. A host ending in .invalid does not exist; mail.example.org blocks ping.
function nwLookup(host){
  const o=NW.o, all=o.type==='All record types', want=all?['A','AAAA','CNAME','NS','MX','TXT']:[o.type.split(' ')[0]];
  if(/\.invalid$/i.test(host)) return {stop:`${host} doesn't exist. Check the spelling.`};
  const ip=nwIsIp(host), base={A:['93.184.215.14'],AAAA:['2606:2800:21f:cb07:6820:80da:af6b:8b2c'],CNAME:[],NS:['a.iana-servers.net','b.iana-servers.net'],MX:['10 mx1.example.org'],TXT:['v=spf1 include:_spf.example.net ip4:192.0.2.0/24 -all','google-site-verification=Xa91kd2…'],SPF:['v=spf1 include:_spf.example.net ip4:192.0.2.0/24 -all'],DKIM:['v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKC…']};
  const dns=ip?null:want.map(t=>[t,base[t]||[]]);
  const noping=/^mail\./.test(host);
  return {dns,ip,ms:ip?0:38,ping:noping?{head:'No replies',sub:`0 of ${o.count} replies · 100% loss`,note:'The host may be down, or it may block ping while still working.'}:{head:'Reachable',sub:`${o.count} of ${o.count} replies · 0% loss`,stats:[['Min','11.2 ms'],['Average','12.6 ms'],['Max','14.9 ms'],['Jitter','1.38 ms']]}};
}
function nwExplain(dns){
  const out=[]; const txt=(dns||[]).flatMap(([t,v])=>t==='TXT'||t==='SPF'?v:[]), dk=(dns||[]).find(([t])=>t==='DKIM');
  txt.forEach(v=>{ if(/^v=spf1/i.test(v)){ out.push(['SPF','Says which servers may send email for this domain.']); v.split(/\s+/).slice(1).forEach(term=>{ const m=/^([-~+?]?)(include|ip4|ip6|a|mx|redirect|all)[:=]?(.*)$/i.exec(term); if(!m) return;
      const q={'-':'fail','~':'soft fail','?':'neutral','':'pass','+':'pass'}[m[1]];
      out.push([term,m[2]==='include'?`Also allow the servers listed by ${m[3]}.`:m[2]==='ip4'||m[2]==='ip6'?`Allow mail from ${m[3]}.`:m[2]==='all'?`Everything else: ${q}${q==='fail'?' (reject it)':''}.`:m[2]==='redirect'?`Use the SPF record of ${m[3]} instead.`:`Allow the domain's ${m[2].toUpperCase()} servers.`]); }); }
    else if(/verification=/i.test(v)) out.push(['Verification',`${v.split(/[-=]/)[0].replace(/^./,c=>c.toUpperCase())} uses this to confirm who owns the domain.`]);
    else out.push(['Text',"Free text. It doesn't change how the domain works."]); });
  if(dk) dk[1].forEach(v=>{ const p=/p=([^;]*)/.exec(v); out.push(['DKIM',!p?'No key (p=) is published.':!p[1].trim()?'The key is empty: this selector is revoked.':`Signs outgoing mail with a ${(/k=(\w+)/.exec(v)||[,'rsa'])[1].toUpperCase()} key.${/t=y/.test(v)?' Testing mode (t=y).':''}`]); });
  return out;
}
function nwValidate(h){ const o=NW.o;
  if(!h||h.length>253||!(/^[a-z0-9.-]+$/i.test(h)||nwIsIp(h))||/^[.-]|\.\.|[.-]$/.test(h)) return 'Enter a host name such as example.com, or an IP address.';
  if(!/^\d+$/.test(o.count)||+o.count<1||+o.count>10) return 'Ping count must be a whole number from 1 to 10.';
  if(!(+o.timeout>=0.2&&+o.timeout<=5)) return 'Timeout must be from 0.2 to 5 seconds.';
  if(o.server&&!nwIsIp(o.server)) return 'The DNS server must be an IPv4 or IPv6 address.';
  if(o.type.startsWith('DKIM')&&!o.selector.trim()) return 'Enter the DKIM selector in Options.';
  return ''; }
BESPOKE.network=(spec,v,t)=>{
  if(DV.lastId!==spec.id) NW.tab=spec.id==='network_interfaces'?'This Mac':'Check a host';
  DV.lastId=spec.id; DV.lastView=null;
  const draw=()=>{
    const o=NW.o, r=NW.checked;
    const tabs=`<div class="ttabs" role="tablist" aria-label="Diagnostics">${['Check a host','This Mac'].map(x=>`<button role="tab" aria-selected="${x===NW.tab}" tabindex="${x===NW.tab?0:-1}" data-nw-tab="${x}">${x}</button>`).join('')}</div>`;
    let body='';
    if(NW.tab==='Check a host'){
      const opts=NW.opt?`<div class="fields two nw-opts"><div class="fld"><label>Record types</label>${dvSel('type',['All record types','A · IPv4 address','AAAA · IPv6 address','CNAME · alias','NS · name servers','MX · mail server','TXT · text record','SPF · who may send email','DKIM · email signing key'],o.type,'Record types','data-nwo="type"')}</div>
        ${o.type.startsWith('DKIM')?`<div class="fld"><label for="nw-sel">DKIM selector</label><div class="input"><input id="nw-sel" data-nwi="selector" maxlength="63" value="${esc(o.selector)}" placeholder="For example google or selector1"></div><div class="help">Your mail provider names it: the part before ._domainkey.</div></div>`:''}
        <div class="fld"><label>Resolver</label>${dvSel('resolver',Object.keys(NW_RES),o.resolver,'Resolver','data-nwo="resolver"')}</div>
        <div class="fld"><label for="nw-srv">DNS server IP</label><div class="input"><input id="nw-srv" data-nwi="server" maxlength="45" value="${esc(o.server)}" placeholder="Use system resolver"></div></div>
        <div class="fld"><label for="nw-cnt">Ping count · 1–10</label><div class="input"><input id="nw-cnt" data-nwi="count" type="number" min="1" max="10" step="1" value="${esc(o.count)}"></div></div>
        <div class="fld"><label for="nw-to">Timeout · seconds</label><div class="input"><input id="nw-to" data-nwi="timeout" type="number" min="0.2" max="5" step="0.1" value="${esc(o.timeout)}"><span class="unit">s</span></div></div></div>`:'';
      let res='';
      if(NW.busy) res=workCard({key:spec.id,title:NW.busy});
      else if(r&&r.stop) res=`<div class="card nw-stop"><h2>Can't reach ${esc(r.host)} · ping skipped</h2><p class="muted">${esc(r.stop)}</p></div>`;
      else if(r){ const ex=nwExplain(r.dns), resolver=o.server||'system resolver';
        res=`<div class="dv-panes nw-res"><div class="card"><h2>Ping · ${esc(r.host)}</h2><div class="nw-head">${esc(r.ping.head)}</div><div class="faint">${esc(r.ping.sub)}</div>
          ${r.ping.stats?`<div class="nw-range"><span class="band"></span><span class="avg"></span></div><div class="kv">${r.ping.stats.map(x=>`<div class="row"><span>${x[0]}</span><b>${x[1]}</b></div>`).join('')}</div>`:`<p class="muted" style="margin-top:10px">${esc(r.ping.note)}</p>`}</div>
          <div class="card"><h2>${r.ip?'DNS · an IP address needs no lookup':`DNS · ${esc(resolver)} · ${r.ms} ms`}</h2>${r.dns?`<table class="tb"><thead><tr><th>Type</th><th>Value</th><th></th></tr></thead><tbody>${r.dns.flatMap(([ty,vals])=>vals.length?vals.map(x=>`<tr><td>${ty}</td><td class="mono dv-wrap">${esc(x)}</td><td class="dv-acts"><button class="row-act" data-nw-copy="${ty}">Copy</button></td></tr>`):[`<tr><td>${ty}</td><td class="faint">—</td><td></td></tr>`]).join('')}</tbody></table>
            ${ex.length?`<a class="link" data-nw="explain">What these records mean ${NW.explain?'▴':'▾'}</a>${NW.explain?`<div class="kv nw-ex">${ex.map(x=>`<div class="row"><span class="mono">${esc(x[0])}</span><b>${esc(x[1])}</b></div>`).join('')}</div>`:''}`:''}`:''}</div></div>`; }
      else res=`<p class="faint nw-empty">You’ll see whether it answers, how fast, and what its DNS records say.</p>`;
      body=`<div class="card"><div class="fld"><label for="nw-host">Host name or IP address</label><div class="input"><input id="nw-host" maxlength="253" value="${esc(NW.host)}" placeholder="For example example.com or 1.1.1.1" spellcheck="false" autocomplete="off"></div>${NW.err?`<div class="errline">${ico('info')}<span>${esc(NW.err)}</span></div>`:''}</div>
        <div class="nw-recent faint">${NW.recent.length?`Recent: ${NW.recent.map(h=>`<a class="link" data-nw-h="${esc(h)}">${esc(h)}</a>`).join('')}`:`<span class="proto-only">Prototype: try <a class="link" data-nw-h="example.com">example.com</a><a class="link" data-nw-h="1.1.1.1">1.1.1.1</a><a class="link" data-nw-h="mail.example.org">mail.example.org</a><a class="link" data-nw-h="typo.invalid">typo.invalid</a></span>`}<a class="link nw-optl" data-nw="opt">Options ${NW.opt?'▴':'▾'}</a></div>${opts}
        ${NW.showFirst?'<p class="dv-notice">DNS and ping send only the host you enter to your resolver and that host. Nothing else leaves this Mac.</p>':''}</div>${res}`;
    } else {
      const others=[['en1','Inactive','—'],['bridge0','Inactive','—'],['utun3','Up','100.82.14.6, fd7a:115c:a1e0::6'],['awdl0','Inactive','—'],['llw0','State unknown','—']], inactive=others.filter(x=>x[1]==='Inactive');
      body=NW.busy?workCard({key:spec.id,title:'Reading this Mac’s network…'}):`<div class="card"><h2>Online via Wi-Fi · en0</h2><div class="kv nw-mac">${[['IPv4','192.168.1.42'],['Router','192.168.1.1'],['DNS servers','192.168.1.1, 1.1.1.1'],['IPv6','2a02:c7c:5d2e:9a00:1c4f:8e2b:9d10:4a61']].map(x=>`<div class="row"><span>${x[0]}</span><b class="mono">${x[1]}</b><button class="row-act" data-nw-copy="${x[0]}">Copy</button></div>`).join('')}</div></div>
        <div class="card"><div class="dv-ph"><h2 style="margin:0">Other interfaces · ${others.length} (${inactive.length} inactive)</h2><a class="link" data-nw="others">${NW.others?'Hide':'Show'}</a></div>${NW.others?`<table class="tb"><tbody>${others.map(x=>`<tr><td class="mono">${x[0]}</td><td>${x[1]}</td><td class="mono dv-wrap">${x[2]}</td></tr>`).join('')}</tbody></table>`:''}</div>`;
    }
    v.innerHTML=`<div class="tool">${tabs}${lockLine(t)}${body}</div>`; hydrate(v);
    const status=NW.tab==='This Mac'?(NW.busy?'':`Read from this Mac at ${nwClock()} · nothing sent`):NW.busy?'':r?(r.stop?`✕ Checked ${r.at} · ping skipped`:`${ico('check')}Checked ${r.at} · DNS and ping`):'';
    ownBar(status,NW.tab==='This Mac'?[{l:'Copy all',dis:!!NW.busy||!!NW.macErr,fn:paidOr(t,'Network diagnostics',()=>dvCopied('Network details copied.'))}]:[r&&!NW.busy&&{l:'Copy report',fn:paidOr(t,'Network diagnostics',()=>dvCopied('Report copied.'))},{l:r?'Check again':'Check',p:1,dis:!!NW.busy,fn:()=>nwRun(t,draw)}].filter(Boolean),r&&r.stop&&NW.tab!=='This Mac'?'bad':'ok');
    const h=$('#nw-host'); if(h){ h.oninput=()=>{ NW.host=h.value; }; h.onkeydown=e=>{ if(e.key==='Enter') nwRun(t,draw); }; }
    $$('[data-nwi]',v).forEach(i=>i.oninput=()=>{ o[i.dataset.nwi]=i.value; if(i.dataset.nwi==='server'&&NW_RES[o.resolver]!==i.value){ o.resolver=i.value?'Other · enter an IP below':'System resolver'; } });
  };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-nw-tab]'))){ NW.tab=el.dataset.nwTab; if(NW.tab==='This Mac') nwReadMac(draw); else draw(); return; }
    if((el=q('[data-nw-h]'))){ NW.host=el.dataset.nwH; nwRun(t,draw); return; }
    if((el=q('[data-nw-copy]'))){ dvCopied(`${el.dataset.nwCopy} copied.`); return; }
    if((el=q('[data-nw]'))){ const k=el.dataset.nw; if(k==='opt') NW.opt=!NW.opt; else if(k==='explain') NW.explain=!NW.explain; else if(k==='others') NW.others=!NW.others; draw(); return; } };
  v.onchange=e=>{ const k=e.target.dataset.nwo; if(!k) return; NW.o[k]=e.target.value; if(k==='resolver') NW.o.server=NW_RES[e.target.value]||(e.target.value.startsWith('Other')?NW.o.server:''); draw(); };
  v.onkeydown=e=>{ const tb=e.target.closest&&e.target.closest('[data-nw-tab]'); if(tb&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){ e.preventDefault(); NW.tab=NW.tab==='This Mac'?'Check a host':'This Mac'; if(NW.tab==='This Mac') nwReadMac(draw); else draw(); $(`[data-nw-tab="${NW.tab}"]`).focus(); } };
  dvTip('What leaves this Mac: DNS and ping send only the host you enter, to your resolver and to that host. This Mac is read from this Mac. Nothing runs in the background and results are not uploaded or saved; checked hosts stay out of Activity. Ping works on macOS and needs permission to run; DNS shows up to 100 records per type.');
  if(NW.tab==='This Mac') nwReadMac(draw); else draw();
  clearInterval(NW.tick); NW.tick=setInterval(()=>{ if(st.spec===spec&&NW.tab==='This Mac'&&!$('#win').classList.contains('away')&&!NW.busy){ const s=$('#status'); if(s) s.textContent=`Read from this Mac at ${nwClock()} · nothing sent`; } },10000);
};
async function nwReadMac(draw){ NW.busy='read'; draw(); await sleep(450); NW.busy=''; draw(); }
async function nwRun(t,draw){
  const h=NW.host.trim().replace(/^[a-z]+:\/\//i,'').split(/[/?#]/)[0].replace(/:\d+$/,''); NW.host=h; NW.err=nwValidate(h); if(NW.err){ draw(); return; }
  if(!gate('Network diagnostics','net',()=>openTool(t.id,true))) return;
  if(!NW.firstDone){ NW.firstDone=true; NW.showFirst=true; }
  NW.recent=[h,...NW.recent.filter(x=>x!==h)].slice(0,5);
  const r=nwLookup(h); NW.busy=`Checking ${h}…`; NW.checked=null; draw(); await sleep(450);
  if(!r.stop){ NW.busy=`Pinging ${h}…`; draw(); await sleep(450); }
  NW.busy=''; NW.checked={...r,host:h,at:nwClock()}; NW.explain=false; draw();
}

/* ── Compare › Text (Text Diff and JSON Compare open here) ── */
const CT={a:'Meeting moved to Thursday.\nBring the Q3 figures.\nRoom 4B, 10:00.\n',b:'Meeting moved to Thursday.\nBring the Q3 and Q4 figures.\nRoom 4B, 10:00.\nVideo link to follow.\n',view:'Changes',copyAs:'Patch'};
function ctHunks(x,y,ops){ // unified patch with 3 lines of context
  const lines=[]; let i=0,j=0; const rows=ops.map(([k,s])=>{ const r={k,s,a:k==='+'?null:++i,b:k==='-'?null:++j}; return r; });
  const ch=rows.map((r,n)=>r.k!=='='?n:-1).filter(n=>n>=0); if(!ch.length) return '';
  let groups=[], g=[ch[0],ch[0]]; ch.slice(1).forEach(n=>{ if(n-g[1]<=6) g[1]=n; else { groups.push(g); g=[n,n]; } }); groups.push(g);
  lines.push('--- Original','+++ Changed');
  groups.forEach(([s,e])=>{ const from=Math.max(0,s-3), to=Math.min(rows.length-1,e+3), seg=rows.slice(from,to+1), a0=(seg.find(r=>r.a)||{a:0}).a, b0=(seg.find(r=>r.b)||{b:0}).b;
    lines.push(`@@ -${a0},${seg.filter(r=>r.k!=='+').length} +${b0},${seg.filter(r=>r.k!=='-').length} @@`, ...seg.map(r=>(r.k==='='?' ':r.k)+r.s)); });
  return lines.join('\n');
}
BESPOKE.cmptext=(spec,v,t)=>{
  DV.lastId=spec.id; DV.lastView=null;
  const tabs=spec.tabs||['Text','Files & folders','Images'];
  const paint=()=>{
    const out=$('#ct-out'); if(!out) return; const a=CT.a, b=CT.b; let html='', copy=false, note='';
    $('#ct-view').hidden=!(a||b);
    if(dvBytes(a)>1048576||dvBytes(b)>1048576){ out.innerHTML=`<div class="errline">${ico('info')}<span>Each side can be up to 1 MB of text. Shorten it, or compare the files instead.</span></div>`; ownBar('Too large to compare here',[{l:'Copy changes',p:1,dis:1}],'bad'); return; }
    if(!a&&!b){ out.innerHTML=''; ownBar('',[{l:'Copy changes',p:1,dis:1}]); return; }
    if(!a||!b){ note='Paste the other text to compare'; }
    else { const isJ=s=>{ try{ JSON.parse(s); return /^\s*[{[]/.test(s); }catch(_){ return false; } };
      if(isJ(a)&&isJ(b)){ const r=SPECS.json_compare.compute({},[a,b]); note='Both are JSON · compared by structure, key order ignored';
        html=r.kind==='table'?`<table class="tb"><thead><tr><th>Where</th><th>Change</th></tr></thead><tbody>${r.rows.slice(0,10000).map(x=>`<tr><td class="mono">${esc(x[0])}</td><td class="mono dv-wrap">${esc(x[1])}</td></tr>`).join('')}</tbody></table>${r.rows.length>10000?'<p class="faint dv-hint">Only the first 10,000 changes are shown.</p>':''}`:`<p class="muted">${esc(r.text)}</p>`; copy=r.kind==='table'; }
      else { const r=SPECS.text_diff.compute({},[a,b]); note='Compared line by line';
        if(r.kind!=='diff'){ html=`<p class="muted">${esc(r.text)}</p>`; }
        else { copy=true; const n=r.meta;
          if(CT.view==='Changes') html=`<p class="faint dv-hint">${esc(n)}</p><div class="diff">${r.lines.map(l=>`<div class="${l[0]==='+'?'a':l[0]==='-'?'d':'s'}">${esc(l[1])}</div>`).join('')}</div>`;
          else if(CT.view==='Side by side'){ let ia=0, ib=0; const rows=[]; let del=[], ins=[];
            const flush=()=>{ for(let k=0;k<Math.max(del.length,ins.length);k++) rows.push([del[k],ins[k]]); del=[]; ins=[]; };
            r.lines.forEach(l=>{ if(l[0]==='=') { flush(); rows.push([[++ia,l[1],'s'],[++ib,l[1],'s']]); } else if(l[0]==='-') del.push([++ia,l[1],'d']); else ins.push([++ib,l[1],'a']); }); flush();
            const cell=c=>c?`<td class="faint r">${c[0]}</td><td class="ct-${c[2]}">${esc(c[1])}</td>`:'<td></td><td></td>';
            html=`<p class="faint dv-hint">${esc(n)}</p><div class="dv-tablewrap"><table class="tb ct-side mono">${rows.map(([x,y])=>`<tr>${cell(x)}${cell(y)}</tr>`).join('')}</table></div>`; }
          else html=`<pre class="out dv-code">${esc(ctHunks(a,b,r.lines))}</pre>`; } } }
    const cnt=(()=>{ try{ const r=SPECS.text_diff.compute({},[a,b]); return r&&r.kind==='diff'?r.lines.filter(l=>l[0]!=='=').length:0; }catch(_){ return 0; } })();
    const cb=$('[data-ct-view="Changes"]'); if(cb) cb.textContent=`Changes ${cnt}`;
    out.innerHTML=`${note?`<p class="faint dv-hint">${esc(note)}</p>`:''}${html}`;
    ownBar('',[{l:'Copy changes',p:1,dis:!copy,fn:()=>dvCopied(CT.copyAs==='Patch'?'Changes copied as a patch':'Changes copied as Markdown')}]);
  };
  v.innerHTML=`<div class="tool dv-wide"><div class="ttabs" role="tablist">${tabs.map(x=>`<button role="tab" aria-selected="${x==='Text'}" data-ct-tab="${esc(x)}">${esc(x)}</button>`).join('')}</div>${lockLine(t)}
    <div class="dv-panes">${[['a','Original','Paste the original text'],['b','Changed','Paste the changed text']].map(([k,l,p])=>`<div class="fld"><div class="dv-lrow"><label for="ct-${k}">${l}</label><a class="link" data-ct-clear="${k}">Clear</a></div><textarea class="ta dv-code dv-short" id="ct-${k}" spellcheck="false" placeholder="${p}">${esc(CT[k])}</textarea></div>`).join('')}</div>
    <div class="dv-ph" id="ct-view" style="margin-top:12px"><div class="seg" role="group" aria-label="View">${['Changes','Side by side','As plain text'].map(x=>`<button aria-pressed="${x===CT.view}" data-ct-view="${x}">${x}</button>`).join('')}</div><label class="dv-inl faint">Copy changes as a ${dvSel('copyAs',['Patch','Markdown'],CT.copyAs,'Copy changes as')}</label></div>
    <div class="card" style="margin-top:12px"><div id="ct-out"></div></div></div>`;
  hydrate(v);
  let tm; ['a','b'].forEach(k=>{ $('#ct-'+k).oninput=e=>{ CT[k]=e.target.value; clearTimeout(tm); tm=setTimeout(paint,150); }; });
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-ct-tab]'))){ const tab=el.dataset.ctTab; if(tab==='Text') return; const to=tab==='Images'?'image_compare':'folder_compare'; if(BYID[to]) openTool(to); return; }
    if((el=q('[data-ct-clear]'))){ CT[el.dataset.ctClear]=''; $('#ct-'+el.dataset.ctClear).value=''; paint(); return; }
    if((el=q('[data-ct-view]'))){ CT.view=el.dataset.ctView; $$('[data-ct-view]',v).forEach(b=>b.setAttribute('aria-pressed',b===el)); paint(); return; } };
  v.onchange=e=>{ if(e.target.dataset.dvsel==='copyAs') CT.copyAs=e.target.value; };
  dvTip('Compares two texts line by line, side by side or as a patch; when both are JSON they are compared by structure and key order is ignored. Exact whitespace, line endings normalised, 3 context lines. Typed text is forgotten when you leave Compare; nothing is saved.');
  paint();
};
/* Typed Compare text is forgotten when Compare is left for another tool. */
document.addEventListener('click',()=>setTimeout(()=>{ if(st.view==='tool'&&st.spec&&!['cmptext'].includes(st.spec.custom)&&!/compare/.test(st.spec.id)&&(CT.a||CT.b)&&CT.left!==st.spec.id){ CT.left=st.spec.id; CT.a=''; CT.b=''; } },0),true);
/* Hashes is a view of the workbench, not a page of its own. */
const openTool_hash=openTool; openTool=function(id,rerender){ return id==='crypto_hashes'?dvGo('Hash'):openTool_hash.apply(this,arguments); };
