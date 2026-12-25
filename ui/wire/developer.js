/* ── Developer & network (Phase D2): the workbench views, Compare › Text and Network diagnostics run on the 1.0.190
   code (OfficeKitDevCode, bundled unchanged) and the local API. Each view keeps the prototype's markup; fixture mode keeps
   the prototype's own sample answers. Nothing typed here is stored, logged or put in History. ── */
if(OfficeKitData.source==='real'){
  const DSL=OfficeKitDevCode.slice, DCORE=OfficeKitDevCode.core, DVW=OfficeKitDevCode.views, DD=window.OfficeKitDeveloper;
  const DEVX={copy:null,file:null};
  // 1.0.190's views open empty (placeholders only); the prototype's sample texts stay with fixture mode.
  DVS.json.text=''; DVS.url.plain=''; DVS.lines.text=''; DVS.find.text=''; CT.a=''; CT.b='';
  const u8=s=>new TextEncoder().encode(s).length;
  const n0=n=>Number(n).toLocaleString('en-US');
  const errLine=m=>m?`<div class="errline">${ico('info')}<span>${esc(m)}</span></div>`:'';
  // A view's async answer: latest request wins (the 1.0.190 token per view).
  const ask=()=>{ let seq=0; return fn=>{ const mine=++seq; return Promise.resolve().then(fn).then(v=>({ok:mine===seq,v}),e=>({ok:mine===seq,e})); }; };

  /* Copy and Download act on the result on screen (the prototype only said so). */
  const dvCopied_proto=dvCopied;
  dvCopied=function(msg){
    const text=DEVX.copy&&DEVX.copy(msg); if(typeof text!=='string'||!text) return;
    resultCopy(text).then(()=>dvCopied_proto(msg),()=>{ toast(DSL.MESSAGES.copyDenied); const s=$('#status'); if(s) s.textContent=DSL.MESSAGES.copyDenied; });
  };
  dvSaved=function(name){
    const f=DEVX.file&&DEVX.file(name); if(!f||!f.text) return;
    resultSave(new Blob([f.text],{type:f.type||'text/plain;charset=utf-8'}),f.name||name)
      .then(o=>{ if(o.state!=='cancelled') toast(o.state==='saved'?`Saved ${o.name}.`:`Download started: ${o.name}.`); },e=>toast(e.message));
  };
  const copyNow=(text,msg)=>{ const was=DEVX.copy; DEVX.copy=()=>text; dvCopied(msg); DEVX.copy=was; };
  dvPut=copyNow;

  /* ── JSON & YAML: the 1.0.190 parser and formatter; YAML goes to /api/devtools/process ── */
  const JX={key:null,res:null,pending:null,ask:ask(),file:'formatted'};
  const devProcess=async(operation,content)=>{
    const {status,body}=await resultPost('/api/devtools/process',{operation,content});
    if(status<200||status>=300) throw Error(operation==='yaml_to_json'?'Not valid JSON or YAML. Check the indentation and punctuation.':'This input could not be converted.');
    if(!body||typeof body.result!=='string') throw Error(DSL.MESSAGES.invalidResponse);
    return body.result;
  };
  dvJsonFix=kind=>{ DVS.json.text=DCORE.fixJson(DVS.json.text,kind); };
  dvJsonRun=function(){
    const S=DVS.json, src=S.text;
    if(!src.trim()) return {empty:true};
    if(u8(src)>DCORE.MAX_TEXT_BYTES) return {big:true};
    const kind=DCORE.detectStructured(src), indent=S.indent==='Tabs'?'tab':S.indent==='4 spaces'?4:2, minify=S.view==='Minify';
    if(kind==='json'){
      const a=DCORE.analyzeJson(src);
      if(!a.ok) return {kind:'JSON',err:{...a.error,kind:a.error.fix||a.error.kind,fix:a.error.fixLabel}};
      if(S.view!=='To YAML') return {kind:'JSON',out:DCORE.formatJson(src,{indent,minify})};
    }
    const key=JSON.stringify([kind,S.view,indent,src]);
    if(JX.key===key) return JX.res;
    if(JX.pending!==key){ JX.pending=key;
      JX.ask(async()=>{ let j=src; if(kind==='yaml') j=await devProcess('yaml_to_json',src);
        const a=DCORE.analyzeJson(j); if(!a.ok) return {kind:'JSON',err:{...a.error,kind:a.error.fix||a.error.kind,fix:a.error.fixLabel}};
        return {kind:kind==='yaml'?'YAML':'JSON',out:S.view==='To YAML'?await devProcess('json_to_yaml',j):DCORE.formatJson(j,{indent,minify})}; })
      .then(({ok,v,e})=>{ if(!ok) return; JX.key=key; JX.pending=null; JX.res=v||{kind:kind==='yaml'?'YAML':'JSON',yerr:true,msg:e&&e.message};
        if(DV.paint) DV.paint(); const b=$('#dvj-err .dv-ecard b'); if(JX.res.msg&&b) b.textContent=JX.res.msg; });
    }
    return JX.res&&JX.res.out?JX.res:{empty:true};
  };
  dvJsonOpen=function(){
    const i=document.createElement('input'); i.type='file'; i.accept='.json,.yaml,.yml,application/json,text/yaml';
    i.onchange=async()=>{ const f=i.files&&i.files[0]; if(!f) return;
      if(f.size>DCORE.MAX_TEXT_BYTES){ const s=$('#status'); if(s){ s.className='status bad'; s.textContent='That file is larger than 1 MB.'; } return; }
      DVS.json.text=await f.text(); DVS.json.file=f.name; JX.file=f.name.replace(/\.[^.]+$/,'')||'formatted';
      const inp=$('#dvj-in'); if(inp){ inp.value=DVS.json.text; DV.paint&&DV.paint(); } };
    i.click();
  };

  /* ── Base64, Hash and the other operations: /api/devtools/process and /api/crypto/hashes (1.0.190 clients) ── */
  const B64_OP={'Format JSON':'format_json','JSON to YAML':'json_to_yaml','YAML to JSON':'yaml_to_json','Encode Base64':'base64_encode','Decode Base64':'base64_decode','Inspect JWT (unverified)':'decode_jwt','Calculate hashes':'hashes'};
  dvB64Run=async function(){
    const S=DVS.b64, op=B64_OP[S.op];
    if(op==='hashes'){
      try{ return JSON.stringify(await DD.hashes(S.text,S.key||undefined),null,2); }
      catch(e){ throw Object.assign(Error(e.message),{key:e.validationField==='developer-tools-secret'}); }
    }
    const r=await DD.process(op,S.text);
    return typeof r==='string'?r:JSON.stringify(r,null,2);
  };

  /* ── URL and JWT: the 1.0.190 helpers ── */
  dvUrlEnc=(s,whole)=>DCORE.urlEncode(s,whole?'url':'component');
  dvUrlDec=s=>DCORE.urlDecode(s,DVS.url.mode==='Whole URL'?'url':'component');
  dvUrlParts=p=>{ const r=DCORE.urlParts(p); return r&&{head:r.full?'from the full URL':'query parameters',rows:r.rows}; };
  dvJwtDecode=raw=>{ if(!String(raw).trim()) return null; try{ const d=DCORE.decodeJwt(raw); return {h:d.header,p:d.payload,parts:d.parts}; }catch(e){ return {err:e.message}; } };
  dvJwtVerify=async(d,key)=>{ const r=await DCORE.verifyJwt({header:d.h,payload:d.p,parts:d.parts},key); return r.ok?`✓ ${r.message}`:r.message; };
  dvWhen=s=>DCORE.readableTime(s);

  /* ── Timestamp: /api/developer/timestamp-conversions; zones remembered under the 1.0.190 key ── */
  const TSX={ask:ask(),data:null,known:[],local:null,loaded:false,zonesLoaded:false};
  const tsLocal=()=>TSX.local||Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC';
  dvTsView=function(v){
    const S=DVS.ts; if(!TSX.zonesLoaded){ TSX.zonesLoaded=true; S.zones=DVW.loadZones(); }
    if(!S.text) S.text=String(Math.floor(Date.now()/1000));
    if(!TSX.loaded){ TSX.loaded=true; DSL.getJson('/api/developer/time-zones').then(d=>{ if(Array.isArray(d.zones)) TSX.known=d.zones.filter(z=>typeof z==='string'); if(typeof d.local_zone==='string') TSX.local=d.local_zone; if(st.spec&&dvViewOf(st.spec)==='Timestamp') paint(); },()=>{ TSX.loaded=false; }); }
    const rows=()=>{ const ms=Number(TSX.data.unix_milliseconds); return tmRows(ms,tsLocal(),S.zones,DVW.relativeText(ms,Date.now())); };
    const draw=(err)=>{ const out=$('#dvt-out'); if(!out) return; const ok=!!TSX.data&&!err; tmSync(ok?Number(TSX.data.unix_milliseconds):null);
      // The same rows with new values stay where they are: drawing them anew would swallow a click in progress.
      if(ok&&!S.adding&&!$('#dvt-zone')){ const d=document.createElement('template'); d.innerHTML=tmTable(rows());
        const next=$$('tr',d.content), have=$$('.dv-rows tr',out), name=tr=>tr.cells[0].textContent+$$('button',tr).length;
        if(have.length===next.length&&next.every((tr,i)=>name(tr)===name(have[i]))){
          next.forEach((tr,i)=>{ have[i].cells[1].textContent=tr.cells[1].textContent; const c=$('[data-dvt-copy]',tr); if(c) $('[data-dvt-copy]',have[i]).dataset.val=c.dataset.val; });
          return utcBar(ok); } }
      out.innerHTML=err?errLine(err):!ok?'':`<div class="card">${tmTable(rows())}
        <div class="dv-addz">${S.adding?`${tzBox('dvt-zone','City or country')}${S.zerr?`<span class="dv-bad">${esc(S.zerr)}</span>`:''}`:S.zones.length>=DVW.MAX_ZONES?'':`<a class="link" data-dvt="add">+ Add time zone</a>`}</div></div>`;
      if($('#dvt-zone')) tzBoxLive('dvt-zone',{ok:z=>!TSX.known.length||TSX.known.includes(z),close:()=>{ S.adding=false; S.zerr=''; draw(); },take:commit});
      utcBar(ok); };
    const utcBar=ok=>ownBar(ok?'Converted on this Mac':'',[{l:'Copy UTC',p:1,dis:!ok,kc:['⌘','↩'],fn:()=>dvCopied('UTC time copied.')}],ok?'ok':'');
    const commit=raw=>{ const zone=raw.trim(); if(!zone){ S.adding=false; draw(); return; }
      const canon=TSX.known.find(n=>n.toLowerCase()===zone.toLowerCase())||(tzFind(zone).find(p=>!TSX.known.length||TSX.known.includes(p.zone))||{}).zone||zone;
      if(!/^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(canon)||(TSX.known.length&&!TSX.known.includes(canon))){ S.zerr=`No place called “${zone}”. Try the nearest large city.`; draw(); return; }
      if(canon===tsLocal()||canon==='UTC'||S.zones.includes(canon)){ S.adding=false; S.zerr=''; draw(); const s=$('#status'); if(s) s.textContent='That time zone is already shown.'; return; }
      if(S.zones.length>=DVW.MAX_ZONES){ S.zerr=`Up to ${DVW.MAX_ZONES} time zones.`; draw(); return; }
      S.zones.push(canon); DVW.saveZones(S.zones); S.adding=false; S.zerr=''; paint(); };
    const paint=()=>{ const raw=S.text; TSX.data=null; const unit=$('#dvt-unit');
      if(!raw.trim()){ if(unit) unit.textContent=''; draw(); return; }
      const p=DVW.detectTimestamp(raw); if(unit) unit.textContent=p?`· ${p.unit}`:'';
      if(!p){ draw('This is not a time OfficeKit can read. Try seconds like 1733307200, or a date like 2026-12-04 15:00.'); return; }
      const targets=[...new Set([tsLocal(),...S.zones])];
      TSX.ask(async()=>{ const rs=await Promise.all(DVW.zoneChunks(targets).map(chunk=>{ const r=DSL.timestampRequest({value:p.value,inputType:p.inputType,sourceZone:tsLocal(),fold:'earlier',targetZones:chunk}); return DSL.postJson(r.path,r.body,DSL.MESSAGES.timestamp).then(DSL.expectObject); }));
        const d=rs[0]; d.conversions=rs.flatMap(x=>x.conversions); return d; })
      .then(({ok,v,e})=>{ if(!ok) return; TSX.data=v||null; draw(e&&(e.message||DSL.MESSAGES.timestamp)); }); };
    v.innerHTML=`<div class="tool">${dvStrip('Timestamp')}<div class="card">${tmInputs(S)}</div><div id="dvt-out" style="margin-top:12px"></div></div>`;
    hydrate(v);
    let tm; $('#dvt-in').oninput=e=>{ S.text=e.target.value; clearTimeout(tm); tm=setTimeout(paint,150); };
    $('#dvt-when').oninput=e=>{ S.text=tmPicked(e.target.value); $('#dvt-in').value=S.text; clearTimeout(tm); tm=setTimeout(paint,150); };
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-dvt]'))){ if(el.dataset.dvt==='now'){ S.text=String(Math.floor(Date.now()/1000)); $('#dvt-in').value=S.text; paint(); } else { S.adding=true; S.zerr=''; draw(); } return; }
      if((el=q('[data-dvt-copy]'))){ copyNow(el.dataset.val,`${el.dataset.dvtCopy} copied.`); return; }
      if((el=q('[data-dvt-rm]'))){ S.zones=S.zones.filter(z=>z!==el.dataset.dvtRm); DVW.saveZones(S.zones); paint(); return; }
      dvClick(e); };
    dvTip('Any format in, every format out. The time zones you add are remembered on this Mac. What you type is never saved. Numbers with fewer than 12 digits are seconds, 12–14 milliseconds and 15 or more microseconds. Times from year 0001 to 9999; up to 8 time zones.');
    DEVX.copy=()=>TSX.data&&TSX.data.instant_utc; DV.copy=()=>dvCopied('UTC time copied.');
    paint();
  };

  /* ── Text: counts, nine cases and five transformations from /api/developer (1.0.190 runText) ── */
  const TXX={ask:ask(),counts:null,cases:{},transforms:{}};
  const TX_ROWS=[['slug','Slug'],['strip_html','Without HTML tags'],['straight_quotes','Straight quotes'],['smart_quotes','Smart quotes'],['single_spaces','Single spaces']];
  dvTextView=function(v){
    const S=DVS.text, locale={Standard:'root',Turkish:'tr',Azeri:'az'};
    const cut=s=>{ s=String(s).replace(/\s*\n\s*/g,' ↵ '); return s.length>120?s.slice(0,120)+'…':s; };
    const row=(k,val)=>`<tr><td class="faint">${esc(k)}</td><td class="mono dv-wrap">${esc(cut(val))}</td><td class="dv-acts"><button class="row-act" data-dvx-copy="${esc(k)}">Copy</button></td></tr>`;
    const rowsOf=()=>[...DVW.caseRows(TXX.cases).map(([,l,x])=>[l,x,'case']),...TX_ROWS.map(([k,l])=>[l,String(TXX.transforms[k]??''),'tr'])];
    const filler=()=>DVW.PLACEHOLDER_PARAGRAPHS.slice(0,parseInt(S.paras,10)||3).join('\n\n');
    const jobText=()=>S.job==='placeholder'?filler():TXX.counts?(rowsOf().find(r=>r[0]===dvJobRow(S))||[])[1]:'';
    const draw=err=>{ const out=$('#dvx-out'); if(!out) return;
      if(S.job==='placeholder'){ out.innerHTML=dvJobCard(S,filler()); dvJobBar(S,filler()); return; }
      if(!S.text&&S.job){ out.innerHTML=dvJobCard(S,null); dvJobBar(S,''); return; }
      if(!S.text){ out.innerHTML=`<div class="card dv-emptycard"><p class="muted">Counts, every case style and five transformations appear here as you type.</p><div class="dv-tocrow">No text at hand? <a class="link acc" data-dvx="ph" id="dvx-ph">Insert placeholder text</a> ${dvParas(S)}</div></div>`; ownBar('',[{l:'Copy counts',p:1,dis:1,kc:['⌘','↩']}]); return; }
      if(err){ out.innerHTML=errLine(err); ownBar('',[{l:S.job?'Copy result':'Copy counts',p:1,dis:1,kc:['⌘','↩']}],'bad'); return; }
      if(!TXX.counts) return;
      const rs=rowsOf();
      out.innerHTML=(S.job?dvJobCard(S,jobText()):'')+dvJobMore(S,`<div class="card"><h2>Counts</h2><div class="stats dv-stats">${DVW.countRows(TXX.counts).map(x=>`<div><span>${esc(x[0])}</span><b>${esc(x[1])}</b></div>`).join('')}</div></div>
        <div class="card"><div class="dv-ph"><h2 style="margin:0">Case</h2>${S.job==='case'?'':dvLocale(S)}</div><table class="tb"><tbody>${rs.filter(x=>x[2]==='case').map(x=>row(x[0],x[1])).join('')}</tbody></table></div>
        <div class="card"><h2>Transformations</h2><table class="tb"><tbody>${rs.filter(x=>x[2]==='tr').map(x=>row(x[0],x[1])).join('')}</tbody></table></div>`);
      if(S.job) dvJobBar(S,jobText()); else ownBar('Counted on this Mac',[{l:'Copy counts',p:1,kc:['⌘','↩'],fn:()=>dvCopied('Counts copied.')}],'ok'); };
    const paint=()=>{ const text=S.text; TXX.counts=null; if(!text||S.job==='placeholder'){ draw(); return; }
      TXX.ask(async()=>{ const lc=locale[S.locale]||'root', a=DSL.textAnalysisRequest(text);
        const cases=DVW.caseRows({}).map(([style])=>{ const r=DSL.textCaseRequest({text,style,locale:lc}); return DSL.postJson(r.path,r.body,DSL.MESSAGES.textInput).then(d=>[style,String(DSL.expectObject(d).result??'')]); });
        const trs=TX_ROWS.map(([k])=>{ const r=DSL.textTransformRequest({text,transform:k}); return DSL.postJson(r.path,r.body,DSL.MESSAGES.textInput).then(d=>[k,DSL.expectTextTransform(d).result]); });
        const [an,...pairs]=await Promise.all([DSL.postJson(a.path,a.body,DSL.MESSAGES.textInput),...cases,...trs]);
        return {counts:DSL.expectObject(an),cases:Object.fromEntries(pairs.slice(0,cases.length)),transforms:Object.fromEntries(pairs.slice(cases.length))}; })
      .then(({ok,v,e})=>{ if(!ok) return; if(v) Object.assign(TXX,v); draw(e&&(e.message||DSL.MESSAGES.textInput)); }); };
    v.innerHTML=`<div class="tool">${dvStrip('Text')}${dvTextInput(S)}<div id="dvx-out" style="margin-top:12px"></div></div>`;
    hydrate(v);
    let tm; const inp=$('#dvx-in'); if(inp) inp.oninput=e=>{ const was=!S.text; S.text=e.target.value; clearTimeout(tm); tm=setTimeout(paint,was?0:150); };
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if(q('[data-dvx="ph"]')){ S.text=filler(); $('#dvx-in').value=S.text; paint(); return; }
      if((el=q('[data-dvx-q]'))){ S.quotes=el.dataset.dvxQ; draw(); return; }
      if((el=q('[data-dvx-copy]'))){ const x=rowsOf().find(r=>r[0]===el.dataset.dvxCopy); if(x) copyNow(x[1],`${x[0]} copied.`); return; }
      dvClick(e); };
    v.onchange=e=>{ const k=e.target.dataset.dvsel; if(k==='paras'){ S.paras=e.target.value; if(S.job) draw(); } if(k==='style'){ S.style=e.target.value; draw(); } if(k==='locale'){ S.locale=e.target.value; paint(); } };
    dvTip('Counts and every case style update as you type, on this Mac. Text is never saved. Characters are Unicode grapheme clusters; words are runs with a letter or number; a final line break adds no line. Turkish and Azeri change how i and I are cased.');
    DEVX.copy=()=>S.job?jobText():TXX.counts&&DSL.analysisLines(TXX.counts); DV.copy=()=>dvCopied(S.job==='placeholder'?'Text copied.':S.job?'Result copied.':'Counts copied.');
    paint();
  };

  /* ── Lines: /api/developer/line-operations ── */
  const LNX={ask:ask(),data:null};
  const LN_SORT={Off:'none','A to Z':'asc','Z to A':'desc',Natural:'natural','By length':'length'}, LN_THEN={Keep:'keep',Reverse:'reverse',Shuffle:'shuffle'};
  dvLinesView=function(v){
    const S=DVS.lines;
    const opts=()=>({trim:S.trim,removeEmpty:S.removeEmpty,dedupe:S.dedupe,ignoreCase:S.ignoreCase,sort:LN_SORT[S.sort]||'none',then:LN_THEN[S.then]||'keep'});
    const paint=()=>{ const out=$('#dvl-out'); if(!out) return;
      const ig=$('[data-dvck="ignoreCase"]',v); if(ig) ig.setAttribute('aria-disabled',String(!(S.dedupe||S.sort!=='Off')));
      $('#dvl-applied').textContent=DVW.appliedSteps(opts()); LNX.data=null;
      const bar=(msg,ok,cls)=>ownBar(msg,[...(S.then==='Shuffle'?[{l:'Shuffle again',dis:!ok,fn:paint}]:[]),{l:'Download .txt',dis:!ok,fn:()=>dvSaved('lines.txt')},{l:'Copy result',p:1,dis:!ok,kc:['⌘','↩'],fn:()=>dvCopied('Result copied.')}],cls||'');
      if(!S.text){ out.value=''; $('#dvl-err').innerHTML=''; bar('',false); return; }
      LNX.ask(async()=>{ const r=DSL.lineOperationsRequest({text:S.text,...opts()}); return DSL.expectLineOperations(await DSL.postJson(r.path,r.body,DSL.MESSAGES.textInput)); })
      .then(({ok,v:d,e})=>{ if(!ok||!$('#dvl-out')) return;
        if(e){ out.value=''; $('#dvl-err').innerHTML=errLine(e.message||DSL.MESSAGES.textInput); bar('',false,'bad'); return; }
        LNX.data=d; out.value=d.result; $('#dvl-err').innerHTML='';
        // What each option chosen here did, or that it found nothing to do.
        const nothing=[S.trim&&!d.trimmed?'nothing to trim':'',S.removeEmpty&&!d.removed_empty?'no empty lines':'',S.dedupe&&!d.removed_duplicates?'no duplicates':''].filter(Boolean);
        const removed=[d.removed_empty?`${n0(d.removed_empty)} empty`:'',d.removed_duplicates?`${n0(d.removed_duplicates)} duplicate${d.removed_duplicates===1?'':'s'}`:''].filter(Boolean);
        bar(`${n0(d.lines_in)} lines in, ${n0(d.lines_out)} out${d.trimmed?` · trimmed ${n0(d.trimmed)}`:''}${removed.length?` · removed ${removed.join(' and ')}`:''}${nothing.length?` · ${nothing.join(', ')}`:''}`,true); }); };
    v.innerHTML=`<div class="tool dv-wide">${dvStrip('Lines')}
      <div class="card dv-opts">${dvCk('trim','Trim spaces',S.trim)}${dvCk('removeEmpty','Remove empty lines',S.removeEmpty)}${dvCk('dedupe','Remove duplicates',S.dedupe)}${dvCk('ignoreCase','Ignore case',S.ignoreCase,!(S.dedupe||S.sort!=='Off'))}
        <label class="dv-inl">Sort ${dvSel('sort',['Off','A to Z','Z to A','Natural','By length'],S.sort,'Sort')}</label><label class="dv-inl">then ${dvSel('then',['Keep','Reverse','Shuffle'],S.then,'Then').replace('<option selected>Keep<','<option selected value="Keep">Leave in that order<').replace('<option >Keep<','<option value="Keep">Leave in that order<')}</label>
        <p class="faint dv-applied" id="dvl-applied"></p></div>
      <div class="dv-panes"><div class="fld"><label for="dvl-in">Lines</label><textarea class="ta dv-code dv-tall" id="dvl-in" maxlength="1048576" spellcheck="false" placeholder="Type or paste lines">${esc(S.text)}</textarea></div>
      <div class="fld"><label for="dvl-out">Result</label><textarea class="ta dv-code dv-tall" id="dvl-out" readonly></textarea></div></div><div id="dvl-err"></div></div>`;
    hydrate(v);
    let tm; $('#dvl-in').oninput=e=>{ S.text=e.target.value; clearTimeout(tm); tm=setTimeout(paint,150); };
    v.onclick=e=>{ const el=e.target.closest('[data-dvck]'); if(el){ if(el.getAttribute('aria-disabled')==='true') return; const k=el.dataset.dvck; S[k]=!S[k]; el.setAttribute('aria-checked',S[k]); paint(); return; } dvClick(e); };
    v.onchange=e=>{ const k=e.target.dataset.dvsel; if(k){ S[k]=e.target.value; paint(); } };
    dvTip('Trim, remove empty lines and duplicates, sort, then reverse or shuffle, always in that order. Runs on this Mac; nothing is saved. Up to 200,000 lines and 1 MB.');
    DEVX.copy=()=>LNX.data&&LNX.data.result; DEVX.file=()=>LNX.data&&{name:'lines.txt',text:`${LNX.data.result}\n`}; DV.copy=()=>dvCopied('Result copied.');
    paint();
  };

  /* ── Find: /api/developer/text-replacements and text-extractions ── */
  const FDX={ask:ask(),data:null};
  const FD_KIND={Emails:'emails',Links:'links','Phone numbers':'phones',Numbers:'numbers','Hashtags & mentions':'tags','My pattern':'pattern'};
  const FD_NONE={Emails:'No email addresses in this text',Links:'No links in this text','Phone numbers':'No phone numbers in this text',Numbers:'No numbers in this text','Hashtags & mentions':'No hashtags or mentions in this text','My pattern':'Nothing in this text fits the pattern'};
  dvFindView=function(v){
    const S=DVS.find;
    const paint=()=>{ const m=$('#dvf-m'), out=$('#dvf-out'); if(!out) return; FDX.data=null;
      const rep=S.mode==='Replace', bar=(msg,ok,cls)=>ownBar(msg,[{l:'Download .txt',dis:!ok,fn:()=>dvSaved(rep?'replaced.txt':'extracted.txt')},{l:rep?'Copy result':'Copy list',p:1,dis:!ok,kc:['⌘','↩'],fn:()=>dvCopied(rep?'Result copied.':'List copied.')}],cls||'');
      out.placeholder=''; const reset=msg=>{ out.value=''; if(m) m.innerHTML='<span class="faint">Type what to find and it lights up here.</span>'; $('#dvf-msg').innerHTML=''; bar(msg||'',false); };
      if(!S.text) return reset();
      if(rep&&!S.find) return reset(DSL.MESSAGES.findEmpty);
      if(!rep&&S.kind==='My pattern'&&!S.userPattern) return reset(DSL.MESSAGES.patternEmpty);
      FDX.ask(async()=>{ if(rep){ const r=DSL.textReplaceRequest({text:S.text,find:S.find,replace:S.replace,pattern:S.pattern,matchCase:S.matchCase,wholeWords:S.wholeWords}); return DSL.expectTextReplace(await DSL.postJson(r.path,r.body,DSL.MESSAGES.textInput)); }
        const r=DSL.textExtractRequest({text:S.text,kind:FD_KIND[S.kind],pattern:S.userPattern,unique:S.unique,sort:S.sort}); return DSL.expectTextExtract(await DSL.postJson(r.path,r.body,DSL.MESSAGES.textInput)); })
      .then(({ok,v:d,e})=>{ if(!ok||!$('#dvf-out')) return;
        if(e){ out.value=''; $('#dvf-msg').innerHTML=errLine(e.message||DSL.MESSAGES.textInput); bar('',false,'bad'); return; }
        FDX.data=d; $('#dvf-msg').innerHTML='';
        if(rep){ out.value=d.result;
          if(m){ const t=S.text; if(t.length<=200000){ let last=0; const parts=[]; for(const sp of d.spans){ parts.push(esc(t.slice(last,sp.start)),`<mark>${esc(t.slice(sp.start,sp.end))}</mark>`); last=sp.end; } parts.push(esc(t.slice(last))); m.innerHTML=parts.join(''); } else m.innerHTML=''; }
          bar(`${esc(`${n0(d.matches)} match${d.matches===1?'':'es'} on ${n0(d.lines_with_matches)} line${d.lines_with_matches===1?'':'s'}${d.spans_truncated?' · the first 10,000 are highlighted':''}`)} · Done on this Mac`,true); }
        else if(!d.items.length){ out.value=''; const none=FD_NONE[S.kind]; out.placeholder=none; bar(none,false); }
        else { out.value=d.items.join('\n'); bar(`${esc(`${n0(d.total)} found, ${n0(d.unique_count)} unique`)} · Done on this Mac`,true); } }); };
    const draw=()=>{
      v.innerHTML=`<div class="tool dv-wide">${dvStrip('Find')}
        <div class="card"><div class="ttabs dv-sub" role="tablist">${['Replace','Extract'].map(x=>`<button role="tab" aria-selected="${x===S.mode}" data-dvf-mode="${x}">${x}</button>`).join('')}</div>
        ${S.mode==='Replace'?`<div class="fields two"><div class="fld"><label for="dvf-find">Find</label><div class="input"><input id="dvf-find" data-dvf="find" maxlength="4096" value="${esc(S.find)}" spellcheck="false" autocomplete="off"></div></div>
          <div class="fld"><label for="dvf-rep">Replace with</label><div class="input"><input id="dvf-rep" data-dvf="replace" maxlength="4096" value="${esc(S.replace)}" placeholder="${S.pattern?'Replace with ($1 for a group)':'Replace with (empty deletes it)'}" spellcheck="false" autocomplete="off"></div></div></div>
          <div class="dv-opts dv-flat">${dvCk('pattern','Pattern',S.pattern)}${dvCk('matchCase','Match case',S.matchCase)}${dvCk('wholeWords','Whole words',S.wholeWords)}</div>`
        :`<div class="dv-opts dv-flat"><label class="dv-inl">What to extract ${dvSel('kind',Object.keys(FD_KIND),S.kind,'What to extract')}</label>
          ${S.kind==='My pattern'?`<div class="input dv-pat"><input data-dvf="userPattern" value="${esc(S.userPattern)}" placeholder="Pattern, for example \\d{4}" aria-label="Pattern" spellcheck="false" autocomplete="off"></div>`:''}${dvCk('unique','Remove duplicates',S.unique)}${dvCk('sort','Sort',S.sort)}</div>`}
        <div id="dvf-msg"></div></div>
        <div class="dv-panes"><div class="fld"><label for="dvf-in">Text</label><textarea class="ta dv-tall" id="dvf-in" maxlength="1048576" placeholder="Type or paste text">${esc(S.text)}</textarea></div>
        <div class="fld">${S.mode==='Replace'?`<label>What will change</label><div class="dv-matches" id="dvf-m"></div><label for="dvf-out" style="margin-top:10px">Result</label><textarea class="ta dv-short" id="dvf-out" readonly></textarea>`:`<label for="dvf-out">Found</label><textarea class="ta dv-code dv-tall" id="dvf-out" readonly></textarea>`}</div></div></div>`;
      hydrate(v);
      let tm; $('#dvf-in').oninput=e=>{ S.text=e.target.value; clearTimeout(tm); tm=setTimeout(paint,150); };
      $$('[data-dvf]',v).forEach(i=>i.oninput=()=>{ S[i.dataset.dvf]=i.value; clearTimeout(tm); tm=setTimeout(paint,150); });
      paint(); };
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-dvf-mode]'))){ S.mode=el.dataset.dvfMode; draw(); return; }
      if((el=q('[data-dvck]'))){ const k=el.dataset.dvck; S[k]=!S[k]; el.setAttribute('aria-checked',S[k]); paint(); return; }
      dvClick(e); };
    v.onchange=e=>{ if(e.target.dataset.dvsel==='kind'){ S.kind=e.target.value; draw(); } };
    dvTip('Replace text or a pattern with groups, or list every email, link, phone number, number or tag. Done on this Mac; nothing is saved.');
    const txt=()=>FDX.data&&(S.mode==='Replace'?FDX.data.result:FDX.data.items&&FDX.data.items.join('\n'));
    DV.copy=()=>dvCopied(S.mode==='Replace'?'Result copied.':'List copied.'); DEVX.copy=txt; DEVX.file=name=>{ const t=txt(); return t!=null&&t!==''&&{name,text:`${t}\n`}; };
    draw();
    if(S.focusFind){ S.focusFind=false; const f=$('#dvf-find'); if(f) f.focus(); }
  };

  /* ── UUID: /api/developer/uuids; never stored ── */
  const UUX={ask:ask(),list:[]};
  dvUuidView=function(v){
    const S=DVS.uuid, NS={'DNS name':'dns',URL:'url',OID:'oid','X.500 name':'x500'};
    const gen=()=>{ const v5=S.version==='v5 from a name';
      if(v5&&!S.name){ UUX.list=[]; S.err='Type a name to make a v5 UUID.'; show(); return; }
      const o=DVW.uuidOptions({version:v5?5:S.version.startsWith('v7')?7:4,count:parseInt(String(S.count).replace(/,/g,''),10)||1,namespace:NS[S.namespace],name:S.name,letters:S.letters==='UPPERCASE'?'upper':'lower'});
      UUX.ask(async()=>{ const r=DSL.uuidRequest(o); return DSL.parseUuidResponse(await DSL.postJson(r.path,r.body,DSL.MESSAGES.uuid)); })
      .then(({ok,v:d,e})=>{ if(!ok) return; if(e){ S.err=e.message||DSL.MESSAGES.uuid; } else { S.err=''; UUX.list=d.uuids; } show(); }); };
    const show=()=>{ const out=$('#dvq-out'); if(!out) return; out.textContent=S.err?'':UUX.list.join('\n');
      const e=$('#dvq-err'); if(e) e.textContent=S.err||''; const dl=$('#dvq-dl'); if(dl) dl.hidden=S.err||UUX.list.length<=20; bar(); };
    const bar=()=>{ const n=S.err?0:UUX.list.length; ownBar(n?'Made on this Mac':'',[{l:n===1?'Copy UUID':`Copy ${dvFmt(n)} UUIDs`,p:1,dis:!n,kc:['⌘','↩'],fn:()=>dvCopied(n===1?'Copied 1 UUID.':`Copied ${dvFmt(n)} UUIDs.`)}],n?'ok':''); };
    const draw=()=>{ const v5=S.version==='v5 from a name';
      v.innerHTML=`<div class="tool">${dvStrip('UUID')}<div class="card"><div class="dv-opts dv-flat"><div class="seg" role="group" aria-label="UUID version">${['v4 random','v7 time-ordered','v5 from a name'].map(x=>`<button aria-pressed="${x===S.version}" data-dvu5="${x}">${x}</button>`).join('')}</div>
        ${v5?'':`<label class="dv-inl">How many ${dvSel('count',['1','5','10','20','100','1,000'],S.count,'How many')}</label>`}<label class="dv-inl">Letter case ${dvSel('letters',['lowercase','UPPERCASE'],S.letters,'Letter case')}</label></div>
        ${v5?`<div class="fields two" style="margin-top:12px"><div class="fld"><label>Namespace</label>${dvSel('namespace',Object.keys(NS),S.namespace,'Namespace')}</div><div class="fld"><label for="dvq-name">Name</label><div class="input"><input id="dvq-name" maxlength="1024" value="${esc(S.name)}" placeholder="Name, for example example.com" spellcheck="false" autocomplete="off"></div></div></div>`:''}</div>
        <div class="card"><pre class="out dv-code" id="dvq-out"></pre><p class="faint" id="dvq-err" style="margin-top:8px"></p>
        <p class="dv-dl" id="dvq-dl" hidden><a class="link" data-dvq="txt">Download .txt</a> · <a class="link" data-dvq="csv">Download .csv</a></p>
        <p class="faint dv-hint">New ones each time you open this view or press ⌘R. Up to 1,000. Made on this Mac and never saved.</p></div></div>`;
      hydrate(v);
      let tm; const nm=$('#dvq-name'); if(nm) nm.oninput=()=>{ S.name=nm.value; clearTimeout(tm); tm=setTimeout(gen,150); };
      show(); };
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-dvu5]'))){ S.version=el.dataset.dvu5; draw(); gen(); return; }
      if((el=q('[data-dvq]'))){ const k=el.dataset.dvq; resultSave(new Blob([DSL.uuidExport(UUX.list,k)],{type:k==='csv'?'text/csv;charset=utf-8':'text/plain;charset=utf-8'}),`uuids.${k}`).then(o=>{ if(o.state!=='cancelled') toast(o.state==='saved'?`Saved ${o.name}.`:`Download started: ${o.name}.`); },er=>toast(er.message)); return; }
      dvClick(e); };
    v.onchange=e=>{ const k=e.target.dataset.dvsel; if(k){ S[k]=e.target.value; draw(); gen(); } };
    dvTip('UUIDs made on this Mac: random v4, time-ordered v7, or v5 from a name. New ones each time you open this view or press ⌘R. Up to 1,000. Never saved.');
    DEVX.copy=()=>UUX.list.length&&!S.err?`${UUX.list.join('\n')}\n`:null;
    DV.regen=gen; DV.copy=()=>{ const n=UUX.list.length; if(n&&!S.err) dvCopied(n===1?'Copied 1 UUID.':`Copied ${dvFmt(n)} UUIDs.`); };
    UUX.list=[]; draw(); gen();
  };

  /* Each view names what its Copy and Download hold. */
  const devutil_proto=BESPOKE.devutil;
  BESPOKE.devutil=function(spec,v,t){
    DEVX.copy=null; DEVX.file=null;
    const r=devutil_proto.apply(this,arguments), view=dvViewOf(spec);
    if(view==='JSON & YAML'){ DEVX.copy=()=>{ const x=dvJsonRun(); return x.out&&!x.err&&!x.yerr?x.out:null; };
      DEVX.file=name=>{ const x=dvJsonRun(); if(!x.out) return null; const y=DVS.json.view==='To YAML'; return {name:`${JX.file}.${y?'yaml':'json'}`,text:x.out,type:y?'text/yaml;charset=utf-8':'application/json'}; }; }
    else if(view==='Base64'||view==='Hash'){ DEVX.copy=()=>DVS.b64.out; DEVX.file=name=>({name,text:DVS.b64.out}); }
    else if(view==='URL'){ DEVX.copy=()=>{ const S=DVS.url; return S.err?null:S.last==='plain'?S.enc:S.plain; }; }
    else if(view==='JWT'){ DEVX.copy=()=>{ const d=dvJwtDecode(DVS.jwt.token); return d&&!d.err?JSON.stringify(d.p,null,2):null; }; }
    return r;
  };

  /* ── Compare › Text: /api/developer/text-diffs and json-diffs (1.0.190 officekit-compare-text.js) ── */
  const CTX={ask:ask(),json:null,text:null,err:'',jsonMode:false,big:false};
  const ctWhere=c=>c.path===''||c.path===undefined?'(root)':c.path;
  const ctChange=c=>{ const s=x=>x===null||x===undefined?'':String(x); return c.kind==='added'?`added ${s(c.after)}`.trim():c.kind==='removed'?'removed':`${s(c.before)} → ${s(c.after)}`.trim(); };
  const ctIsJson=s=>{ if(typeof s!=='string'||!s.trim()) return false; try{ JSON.parse(s); return true; }catch(_){ return false; } };
  const ctExport=()=>{ if(CTX.jsonMode&&CTX.json&&CT.view==='Changes'){ if(!CTX.json.changes.length) return '';
      if(CT.copyAs==='Markdown'){ const cell=x=>String(x).replaceAll('|','\\|').replaceAll('\n',' '); return `| Where | Change |\n| --- | --- |\n${CTX.json.changes.map(c=>`| ${cell(ctWhere(c))} | ${cell(ctChange(c))} |`).join('\n')}\n`; }
      return `${CTX.json.changes.map(c=>`${ctWhere(c)}: ${ctChange(c)}`).join('\n')}\n`; }
    if(!CTX.text||!CTX.text.patch) return ''; return CT.copyAs==='Markdown'?DSL.markdownFence(CTX.text.patch):CTX.text.patch; };
  const ctCount=()=>CTX.jsonMode&&CTX.json?CTX.json.changes.length:CTX.text&&CTX.text.stats?Number(CTX.text.stats.deleted)+Number(CTX.text.stats.changed)+Number(CTX.text.stats.inserted):0;
  function ctRender(){
    const out=$('#ct-out'); if(!out) return; const a=CT.a, b=CT.b, none=[{l:'Copy changes',p:1,dis:1}];
    $('#ct-view').hidden=!(a||b);
    if(CTX.big){ out.innerHTML=errLine('Each side can be up to 1 MB of text. Shorten it, or compare the files instead.'); ownBar('Too large to compare here',none,'bad'); return; }
    if(!a&&!b){ out.innerHTML='<p class="faint">Paste two texts to see what changed. JSON is noticed and compared by structure.</p>'; ownBar('Updates as you type',none); return; }
    if(CTX.err&&!CTX.json){ out.innerHTML=errLine(CTX.err); ownBar(esc(CTX.err),none,'bad'); return; }
    if(!CTX.json&&!CTX.text) return;
    const n=ctCount(), cb=$('[data-ct-view="Changes"]'); if(cb) cb.textContent=`Changes ${n}`;
    const note=CTX.jsonMode?'Both are JSON · compared by structure, key order ignored':a&&b?'Compared line by line':'Paste the other text to compare';
    let html='';
    if(CTX.jsonMode?CTX.json&&CTX.json.equal:CTX.text&&CTX.text.equal){ html=`<p class="muted">${CTX.jsonMode?'No differences. The two JSON texts are equal; key order is ignored.':'No differences. The two texts are the same.'}</p>`; out.innerHTML=`<p class="faint dv-hint">${esc(note)}</p>${html}`; ownBar('Same',none); return; }
    if(CTX.jsonMode&&CT.view==='Changes'&&CTX.json){
      html=`<p class="faint dv-hint">${n} ${n===1?'change':'changes'}</p><table class="tb"><thead><tr><th>Where</th><th>Change</th></tr></thead><tbody>${CTX.json.changes.map(c=>`<tr><td class="mono">${esc(ctWhere(c))}</td><td class="mono dv-wrap">${esc(ctChange(c))}</td></tr>`).join('')}</tbody></table>${CTX.json.truncated?'<p class="faint dv-hint">Only the first 10,000 changes are shown.</p>':''}<p class="faint dv-hint">Key order can differ without counting as a change.</p>`;
    } else if(CTX.text){ const s=CTX.text.stats, head=`<p class="faint dv-hint">${s.deleted} removed · ${s.changed} changed · ${s.inserted} added</p>`;
      if(!CTX.jsonMode&&CT.view==='As plain text') html=`<pre class="out dv-code">${esc(CTX.text.patch)}</pre>`;
      else if(CT.view==='Side by side'){ // the changed characters of a changed line are marked (1.0.190 spanNodes), each piece escaped
        const cell=(no,t,cls,spans,mark)=>`<td class="faint r">${no??''}</td><td class="${cls}">${OfficeKitDeveloper.diffPieces(t,spans).map(([s,on])=>on?`<mark class="${mark}">${esc(s)}</mark>`:esc(s)).join('')}</td>`;
        html=`${head}<div class="dv-tablewrap"><table class="tb ct-side mono">${CTX.text.rows.map(r=>`<tr>${cell(r.left_no,r.left,r.op==='delete'||r.op==='change'?'ct-d':'ct-s',r.left_spans,'ct-md')}${cell(r.right_no,r.right,r.op==='insert'||r.op==='change'?'ct-a':'ct-s',r.right_spans,'ct-mi')}</tr>`).join('')}</table></div>`; }
      else html=`${head}<div class="diff">${CTX.text.rows.flatMap(r=>[...(r.op==='equal'?[['s',r.left]]:[]),...(r.op==='delete'||r.op==='change'?[['d',r.left]]:[]),...(r.op==='insert'||r.op==='change'?[['a',r.right]]:[])]).map(([c,t])=>`<div class="${c}">${esc(t??'')}</div>`).join('')}</div>`; }
    else html=errLine(CTX.err||DSL.MESSAGES.text);
    out.innerHTML=`<p class="faint dv-hint">${esc(note)}</p>${html}`;
    ownBar(`${n} ${n===1?'change':'changes'} · updates as you type`,[{l:'Copy changes',p:1,dis:!ctExport(),fn:()=>dvCopied(CT.copyAs==='Patch'?'Changes copied as a patch':'Changes copied as Markdown')}]);
  }
  function ctRun(){
    const a=CT.a, b=CT.b; CTX.json=null; CTX.text=null; CTX.err=''; CTX.big=false;
    if(!a&&!b){ CTX.jsonMode=false; CTX.ask(()=>null); ctRender(); return; }
    if(u8(a)>1048576||u8(b)>1048576){ CTX.big=true; CTX.ask(()=>null); ctRender(); return; }
    const jm=ctIsJson(a)&&ctIsJson(b);
    CTX.ask(async()=>{ const res={json:null,text:null,err:''}, rq=[];
      if(jm){ const r=DSL.jsonDiffRequest({original:a,changed:b}); rq.push(DSL.postJson(r.path,r.body,DSL.MESSAGES.json).then(DSL.parseJsonDiffResponse).then(d=>{ res.json=d; })); }
      const t=DSL.textDiffRequest({original:a,changed:b}); rq.push(DSL.postJson(t.path,t.body,DSL.MESSAGES.text).then(DSL.parseTextDiffResponse).then(d=>{ res.text=d; }).catch(e=>{ if(!jm) throw e; res.err=e.message; }));
      await Promise.all(rq); return res; })
    .then(({ok,v,e})=>{ if(!ok) return; CTX.jsonMode=jm; if(v) Object.assign(CTX,v); else { CTX.err=e&&e.message||DSL.MESSAGES.text; } ctRender(); });
  }
  const cmptext_proto=BESPOKE.cmptext;
  BESPOKE.cmptext=function(spec,v,t){
    cmptext_proto.apply(this,arguments);
    let tm; ['a','b'].forEach(k=>{ $('#ct-'+k).oninput=e=>{ CT[k]=e.target.value; clearTimeout(tm); tm=setTimeout(ctRun,150); }; });
    const click=v.onclick;
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-ct-clear]'))){ CT[el.dataset.ctClear]=''; $('#ct-'+el.dataset.ctClear).value=''; ctRun(); return; }
      if((el=q('[data-ct-view]'))){ CT.view=el.dataset.ctView; $$('[data-ct-view]',v).forEach(x=>x.setAttribute('aria-pressed',x===el)); ctRender(); return; }
      return click&&click(e); };
    DEVX.copy=ctExport;
    $('#ct-out').innerHTML=''; ctRun();
  };

  /* ── Network diagnostics: /api/network/dns, ping and interfaces with the 1.0.190 checks and words ── */
  const NWX={seq:0,mac:null,macErr:'',macText:'',sig:null};
  const NW_FIRST='officekit.network.whatLeaves.v1';
  const nwRecordType=label=>label==='All record types'?'ALL':label.split(' ')[0];
  nwValidate=function(h){ const o=NW.o;
    if(!h) return 'Enter a host name such as example.com, or an IP address.';
    const count=Number(o.count), timeout=Number(o.timeout), ns=String(o.server||'').trim();
    if(!Number.isInteger(count)||count<1||count>10) return 'Ping count must be a whole number from 1 to 10.';
    if(!(timeout>=0.2&&timeout<=5)) return 'Timeout must be from 0.2 to 5 seconds.';
    if(ns&&!DD.validIp(ns)) return 'The DNS server must be an IPv4 or IPv6 address.';
    if(nwRecordType(o.type)==='DKIM'&&!o.selector.trim()) return 'Enter the DKIM selector in Options.';
    return ''; };
  nwExplain=function(){ const r=NW.checked; if(!r||!r.items) return [];
    return r.items.filter(i=>i.status==='fulfilled').flatMap(i=>{ const x=DD.explain(i.value.record_type,i.value); return x?[[i.value.record_type,x.intro],...x.points.map(p=>['',p])]:[]; }); };
  nwRun=async function(t,draw){
    NWX.draw=draw;
    const host=DCORE.normalizeHost(NW.host); NW.err=nwValidate(host); if(NW.err){ draw(); return; }
    NW.host=host;
    if(!gate('Network diagnostics','net',()=>openTool(t.id,true))) return;
    let seen=false; try{ seen=localStorage.getItem(NW_FIRST)==='seen'; }catch(_){ /* shown again next time */ }
    if(!seen){ NW.showFirst=true; try{ localStorage.setItem(NW_FIRST,'seen'); }catch(_){ /* shown again next time */ } }
    NW.opt=false; NW.recent=[host,...NW.recent.filter(x=>x!==host)].slice(0,5);
    const o=NW.o, seq=++NWX.seq, type=nwRecordType(o.type), ns=String(o.server||'').trim(), count=Number(o.count), timeout=Number(o.timeout);
    const resolver=ns?`resolver ${ns}`:'system resolver';
    NW.checked=null; NW.busy=`Checking ${host}…`; draw();
    let items=[], stop=null, ms=0; const ip=DCORE.isIpAddress(host);
    if(!ip){
      let outs;
      try{ outs=await DD.queryDns({hostname:host,recordType:type,nameserver:ns,selector:o.selector.trim(),timeoutSeconds:timeout}); }
      catch(e){ if(seq!==NWX.seq) return; NW.busy=''; NW.err=e&&e.message||'The DNS lookup could not start.'; draw(); return; }
      if(seq!==NWX.seq) return;
      const types=type==='ALL'?DD.RECORD_TYPES:[type];
      items=outs.map((x,i)=>({...x,type:types[i]}));
      ms=Math.max(0,...outs.filter(x=>x.status==='fulfilled').map(x=>x.value.duration_ms));
      stop=DCORE.dnsStopReason(host,outs);
    }
    let ping=null, pingCard=null;
    if(!stop){ NW.busy=`Pinging ${host}…`; if(st.spec&&st.spec.custom==='network') draw();
      try{ ping=await DD.request('ping',{target:host,count,timeout_seconds:Math.min(10,count+timeout)}); if(seq!==NWX.seq) return;
        const s=DCORE.pingSummary(ping), L=ping.latency_ms;
        pingCard={head:s.headline,sub:s.detail,...(L?{stats:[['Min',DCORE.ms(L.min)],['Average',DCORE.ms(L.avg)],['Max',DCORE.ms(L.max)],['Jitter',DCORE.ms(L.stddev)]]}:{note:s.note||'—'})}; }
      catch(e){ if(seq!==NWX.seq) return; pingCard={head:'Ping could not run',sub:'',note:e&&e.message||'Ping is available on macOS.'}; } }
    const at=nwClock();
    const dns=items.length?items.map(i=>[i.type,i.status==='fulfilled'?i.value.records.map(x=>typeof x==='string'?x:`${x.preference} ${x.exchange}`):[DD.statusLabel('dns','lookup_failed')]]):null;
    NW.busy=''; NW.explain=false;
    NW.checked={host,at,ip,stop,dns,ms,items,ping:pingCard,report:DCORE.reportText({host,checkedAt:at,dns:items,ping,stopReason:stop,resolver})};
    if(st.spec&&st.spec.custom==='network') draw();
  };
  // This Mac: read on open and every 10 s while shown (1.0.190 MAC_REFRESH_MS), quietly when nothing changed.
  nwReadMac=async function(draw,quiet){
    NWX.draw=draw;
    // Network diagnostics is part of the full version: a Mac that isn't activated looks around without reading anything.
    if(st.spec&&BYID[st.spec.id]&&!canRun(BYID[st.spec.id])){ NWX.mac=null; NWX.macErr=NW.macErr=''; NW.busy=''; if(!quiet) draw(); return; }
    if(!quiet){ NW.busy='read'; draw(); }
    try{ const r=await DD.request('interfaces',{include_addresses:true}), sig=JSON.stringify([r.active,r.interfaces]);
      NWX.macErr=NW.macErr=''; if(quiet&&sig===NWX.sig){ NW.busy=''; return; } NWX.sig=sig; NWX.mac=r; NWX.macText=DCORE.macText(DCORE.macSummary(r),r.interfaces); }
    catch(e){ if(quiet){ NW.busy=''; return; } NWX.mac=null; NW.macErr='1'; NWX.macErr=e&&e.message||"This Mac's network details could not be read."; }
    NW.busy=''; if(st.spec&&st.spec.custom==='network'&&NW.tab==='This Mac') draw();
  };
  const network_proto=BESPOKE.network;
  BESPOKE.network=function(spec,v,t){
    network_proto.apply(this,arguments);
    clearInterval(NW.tick);
    NW.tick=setInterval(()=>{ if(st.spec===spec&&NW.tab==='This Mac'&&!$('#win').classList.contains('away')&&!NW.busy&&NWX.draw) nwReadMac(NWX.draw,true); },10000);
    DEVX.copy=()=>NW.tab==='This Mac'?NWX.macText:NW.checked&&NW.checked.report;
  };
  // The prototype's This Mac card is a sample: the real one is drawn from the interfaces answer over it.
  const nwMacHtml=()=>{
    if(NWX.macErr) return `<div class="card"><p class="muted">${esc(NWX.macErr)}</p></div>`;
    if(!NWX.mac) return '';
    const s=DCORE.macSummary(NWX.mac);
    return `<div class="card"><h2>${s.connection?`Online via ${esc(s.connection)} · ${esc(s.interfaceName)}`:'No active connection · connect to Wi-Fi or Ethernet'}</h2><div class="kv nw-mac">${s.rows.map(x=>`<div class="row"><span>${esc(x[0])}</span><b class="mono">${esc(x[1])}</b><button class="row-act" data-nw-copy="${esc(x[0])}" data-val="${esc(x[1])}">Copy</button></div>`).join('')}</div></div>
      ${s.others.length?`<div class="card"><div class="dv-ph"><h2 style="margin:0">Other interfaces ${esc(s.othersLabel)}</h2><a class="link" data-nw="others">${NW.others?'Hide':'Show'}</a></div>${NW.others?`<table class="tb"><tbody>${s.others.map(x=>`<tr><td class="mono">${esc(x.name)}</td><td>${x.is_up===null?'State unknown':x.is_up?'Up':'Inactive'}</td><td class="mono dv-wrap">${esc(x.addresses.map(a=>a.address).join(', ')||'—')}</td></tr>`).join('')}</tbody></table>`:''}</div>`:''}`;
  };
  new MutationObserver(()=>{ const spec=st.spec; if(!spec||spec.custom!=='network'||st.view!=='tool'||NW.tab!=='This Mac'||NW.busy) return;
    const tool=$('#v-tool .tool'); if(!tool||tool.dataset.real) return;
    $$('#v-tool .tool > .card').forEach(c=>c.remove()); tool.insertAdjacentHTML('beforeend',nwMacHtml()); tool.dataset.real='1'; hydrate(tool);
    if(NWX.macErr){ const s=$('#status'); if(s){ s.className='status bad'; s.textContent="✕ Couldn't read this Mac's network"; } } })
    .observe($('#v-tool'),{childList:true});
  // Row Copy links copy the row's own value (network rows); ⌘↵ and the bar buttons go through dvCopied.
  window.addEventListener('click',e=>{ const el=e.target.closest&&e.target.closest('#v-tool [data-nw-copy]'); if(!el) return;
    const cell=el.closest('tr,.row'), val=el.dataset.val??(cell&&cell.querySelector('.mono')||{}).textContent;
    e.preventDefault(); e.stopImmediatePropagation(); if(val) copyNow(val,`${el.dataset.nwCopy} copied.`); },true);
}
