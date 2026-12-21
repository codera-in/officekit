/* ── Privacy & security (Phase D5): the Password & Passphrase Generator and Find & mask personal information run on
   1.0.190's own client and routes, in the prototype's markup. A generated secret lives only in this page's memory: it is
   never toasted, notified, recorded, stored or logged, and leaving the page forgets it. The PII file stays in page
   memory as 1.0.190 kept it; nothing about it is recorded. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const PV=OfficeKitPrivacyCode;
  const here=s=>st.view==='tool'&&st.spec===s;

  /* ══ Password & Passphrase Generator (legacy/index.html generatePasswordSecret, copyPasswordSecret) ══ */
  const PW={tab:'Password',length:'20',range:20,symbols:true,words:6,separator:' ',out:'',bits:NaN,msg:'',tone:'',req:0,busy:false};
  const SEPARATORS=[[' ','Space'],['.','Period'],['_','Underscore']];
  // Forget every secret and the line about it (1.0.190 clearPasswordSecret); a pending answer is dropped.
  const pwForget=(msg='')=>{ PW.req+=1; PW.out=''; PW.bits=NaN; PW.msg=msg; PW.tone=''; PW.busy=false; };
  // The estimate 1.0.190 showed before generating: exact for the password settings, words × log2(7776) for a passphrase.
  const pwEstimate=()=>{ if(PW.out) return PW.bits; if(PW.tab!=='Password') return PW.words*Math.log2(7776);
    const n=Number(PW.length); return Number.isInteger(n)&&n>=12&&n<=256?PV.bits(n,PW.symbols):PV.bits(PW.range,PW.symbols); };
  BESPOKE.password=(spec,v,t)=>{
    const draw=keep=>{ if(!here(spec)) return;
      const pw=PW.tab==='Password', bits=pwEstimate(), word=pw?'password':'passphrase';
      const focus=document.activeElement&&v.contains(document.activeElement)&&document.activeElement.dataset.pf, type=focus&&document.activeElement.type;
      v.innerHTML=`<div class="tool" style="max-width:880px"><p class="lede">Create a random password or an easier-to-remember passphrase. Nothing is generated until you ask. <span class="chip-ok">Runs locally, no account needed.</span></p>${lockLine(t)}<div class="split mf-sp"><div class="card"><h2>Create a secret</h2><div class="ttabs" role="tablist" style="margin:0 0 16px">${['Password','Passphrase'].map(x=>`<button role="tab" aria-selected="${x===PW.tab}" data-pt="${x}">${x}</button>`).join('')}</div>
        ${pw?`<div class="fld"><label>Length</label><div style="display:flex;gap:12px;align-items:center"><input type="range" min="12" max="256" value="${PW.range}" data-pf="range" style="flex:1" aria-label="Length"><div class="input" style="width:80px"><input type="number" min="12" max="256" step="1" value="${esc(PW.length)}" data-pf="length" aria-label="Length in characters"></div></div><div class="help">Choose 12–256 characters. Lowercase, uppercase and digits are always included.</div></div>
          <div class="checkrow" role="checkbox" aria-checked="${PW.symbols}" data-sym style="padding-left:0;margin-top:8px"><span class="ck">${ico('check')}</span><span class="t">Include symbols<span>Adds common special characters such as ! @ # and %.</span></span></div>`
        :`<div class="fields two"><div class="fld"><label>Number of words</label><div class="input sel"><select data-pf="words">${[6,7,8,9,10,11,12].map(n=>`<option value="${n}" ${n===PW.words?'selected':''}>${n} words</option>`).join('')}</select></div></div><div class="fld"><label>Word separator</label><div class="input sel"><select data-pf="separator">${SEPARATORS.map(([k,l])=>`<option value="${k}" ${k===PW.separator?'selected':''}>${l}</option>`).join('')}</select></div></div></div><p class="faint" style="font-size:12.5px;margin-top:10px">Uses the bundled EFF long wordlist (7,776 words). It works offline and never downloads a wordlist.</p>`}
        <div class="fld" style="margin-top:16px"><span class="lbl">Generated ${word}</span><div class="pw" aria-live="polite">${PW.out?esc(PW.out):`<span class="faint" style="font:14px var(--font)">Generate to show your ${word} here.</span>`}</div>${PW.out?`<div style="display:flex;gap:14px;margin-top:8px"><a class="link" data-pclear>Clear</a></div>`:''}</div></div>
        <div><div class="card"><h2>Theoretical search space</h2><div style="font:600 28px var(--display)">${Number.isFinite(bits)?`${bits.toFixed(1)} bits`:'—'}</div><div class="bar"><i style="width:${Number.isFinite(bits)?Math.min(100,bits/2.56):0}%;background:var(--chart)"></i></div><p class="faint" style="font-size:12.5px;margin-top:6px">Estimates possible outputs for these settings. It does not measure reuse, exposure or website rules.</p></div><div class="card"><h2>Private by default</h2><p class="muted" style="font-size:13px">Generated secrets are never saved to recents, favorites, bookmarks or telemetry. Leaving this screen clears them. Copy happens only when you press Copy. Clearing this screen does not clear your clipboard.</p></div></div></div></div>`;
      hydrate(v); if(keep&&focus){ const n=$(`[data-pf="${focus}"][type="${type}"]`,v)||$(`[data-pf="${focus}"]`,v); if(n){ n.focus(); if(n.type==='number') try{ n.setSelectionRange(n.value.length,n.value.length); }catch(_){ /* number fields */ } } }
      bar(); };
    const bar=()=>{ if(!here(spec)) return; const pw=PW.tab==='Password', btns=[];
      if(PW.out) btns.push({l:pw?'Copy password':'Copy passphrase',fn:copy});
      btns.push({l:pw?'Generate password':'Generate passphrase',p:1,dis:PW.busy,fn:paidOr(t,t.n,gen)});
      ownBar(PW.busy?'<span class="spin"></span>Generating locally…':esc(PW.msg||(PW.out?'Generated on this device. It has not been saved.':'')),btns,PW.tone); };
    const gen=async()=>{ if(PW.busy) return; const tab=PW.tab; pwForget(); const req=PW.req; PW.busy=true; draw();
      try{ const r=tab==='Password'?await PV.passwords.generatePassword({length:Number(PW.length),includeSymbols:PW.symbols})
          :await PV.passwords.generatePassphrase({wordCount:PW.words,separator:PW.separator});
        if(req!==PW.req||tab!==PW.tab) return; PW.out=r.value; PW.bits=r.bits; PW.msg='Generated on this device. It has not been saved.'; }
      catch(e){ if(req!==PW.req||tab!==PW.tab) return; PW.msg=(e&&e.message)||'Generation failed. Try again.'; PW.tone='bad'; }
      finally{ if(req===PW.req){ PW.busy=false; draw(); } } };
    const copy=async()=>{ if(!PW.out) return;
      try{ await resultCopy(PW.out); PW.msg='Copied to clipboard. OfficeKit did not save it.'; PW.tone='ok'; }
      catch(_){ PW.msg='Could not access the clipboard. Check clipboard permission and try again.'; PW.tone='bad'; }
      bar(); };
    // 1.0.190 syncPasswordLength / officekitInvalidatePasswordSettings: a password setting change forgets the password.
    const invalidate=()=>{ if(PW.out||PW.busy) pwForget('Settings changed. Generate again to use the selected options.'); };
    v.onclick=e=>{ const tb=e.target.closest('[data-pt]');
      if(tb){ if(tb.dataset.pt!==PW.tab){ PW.tab=tb.dataset.pt; pwForget(); } draw(); return; }
      if(e.target.closest('[data-sym]')){ PW.symbols=!PW.symbols; invalidate(); draw(); return; }
      if(e.target.closest('[data-pclear]')){ pwForget('Cleared from this screen. The clipboard is unchanged.'); draw(); } };
    v.oninput=v.onchange=e=>{ const f=e.target.dataset&&e.target.dataset.pf; if(!f) return; const val=e.target.value;
      if(f==='range'){ if(e.type!=='input') return; invalidate(); PW.range=Number(val); PW.length=String(PW.range); draw(true); return; }
      if(f==='length'){ if(e.type!=='change') return; invalidate(); PW.length=val; const n=Number(val); if(Number.isInteger(n)&&n>=12&&n<=256) PW.range=n; draw(true); return; }
      if(e.type!=='change') return;
      if(f==='words') PW.words=Number(val); if(f==='separator') PW.separator=val; draw(true); };
    draw();
  };

  /* ══ Find & mask personal information (legacy/index.html PII REDACTION REVIEW FLOW) ══ */
  const PII_ACCEPT=['.txt','.md','.csv','.pdf','.png','.jpg','.jpeg','.webp','.tif','.tiff','.bmp','.gif','.docx','.xlsx','.pptx'];
  const PI={file:null,report:null,chosen:new Set(),how:'mask',preview:'',previewUrl:'',out:null,outText:'',outUrl:'',stage:'import',busy:'',msg:'Choose one file to begin.',bad:false,seq:0,saved:null};
  const piiForget=()=>{ PI.seq+=1; for(const k of ['previewUrl','outUrl']) if(PI[k]){ URL.revokeObjectURL(PI[k]); PI[k]=''; } Object.assign(PI,{report:null,chosen:new Set(),preview:'',out:null,outText:'',stage:'import',busy:'',saved:null,how:'mask'}); };
  const piiReset=()=>{ piiForget(); PI.file=null; PI.msg='Choose one file to begin.'; PI.bad=false; };
  const piiAccept=file=>{ piiForget(); PI.file=null;
    if(!file||!/\.(txt|md|csv|pdf|png|jpe?g|webp|tiff?|bmp|gif|docx|xlsx|pptx)$/i.test(file.name||'')||!Number.isSafeInteger(file.size)||file.size<=0||file.size>64*1024*1024){ PI.msg='Choose a supported file no larger than 64 MiB.'; PI.bad=true; return; }
    PI.file=file; PI.msg='Ready to scan locally. Your original file stays unchanged.'; PI.bad=false; };
  const pickOne=()=>new Promise(res=>{ const i=document.createElement('input'); i.type='file'; i.accept=PII_ACCEPT.join(','); i.onchange=()=>res((i.files||[])[0]||null); i.click(); });
  const summary=f=>`${f.name} · ${PV.fileType(f)} · ${(f.size/(1024*1024)).toFixed(2)} MiB`;
  const CONTEXT=' · Context match';
  // The text preview marks each found value where it appears (solid: detected, dashed: possible), from the scan's own values.
  function marked(text){
    let html=esc(text); const seen=new Set();
    for(const m of PI.report.matches.slice().sort((a,b)=>b.value.length-a.value.length)){ const k=esc(m.value); if(seen.has(k)) continue; seen.add(k);
      html=html.split(k).join(`<span class="pii-hit ${PI.chosen.has(m.id)?'masked':''}" style="${m.confidence==='high'?'':'background:none;box-shadow:none;border-bottom:1px dashed var(--ink-3)'}">${k}</span>`); }
    return html;
  }
  async function piiPreview(file,report,seq){
    const ext=PV.fileType(file).toLowerCase();
    if(['png','jpg','jpeg','webp','tif','tiff','bmp','gif'].includes(ext)){ PI.previewUrl=URL.createObjectURL(file); PI.preview={img:PI.previewUrl,alt:`Preview of ${file.name}`}; return; }
    if(ext==='pdf'){ try{ const r=await OfficeKitPdfCode.thumbnails(file,[1]); if(seq!==PI.seq) return; PI.preview={img:r.pages[0].data_uri,alt:`Preview of ${file.name}, page 1 of ${r.page_count}`}; }
      catch(_){ PI.preview={err:'This PDF could not be previewed. Review the detected locations and values before creating a copy.'}; } return; }
    if(['txt','md','csv'].includes(ext)&&file.size<=8*1024*1024){ try{ const text=await file.text(); if(seq===PI.seq) PI.preview={text:text.slice(0,30000)}; }catch(_){ PI.preview={note:report.format}; } return; }
    PI.preview={note:report.format};
  }
  BESPOKE.pii=(spec,v,t)=>{
    const steps=()=>`<div class="mf-steps">${['Choose a file','Review matches','Create a copy'].map((s,i)=>`<span class="${['import','review','done'].indexOf(PI.stage)>=i?'on':''}">${i+1} ${s}</span>`).join('')}</div>`;
    const head=()=>`<p class="mf-eyebrow">Prepare a file for sharing</p><p class="lede">Review likely matches, choose what to hide, then create a separate copy. Your original file stays unchanged.</p>${steps()}`;
    const word=()=>PI.how==='redact'?'redacted':'masked';
    const previewHTML=()=>{ const p=PI.preview||{};
      if(p.img) return `<div class="mf-imgprev" style="background:none"><img src="${esc(p.img)}" alt="${esc(p.alt)}" style="max-width:100%;max-height:600px;object-fit:contain;display:block;margin:auto"></div>`;
      if(p.text!==undefined) return `<pre class="out" style="max-height:540px;background:var(--card);padding:0;font-size:13px;line-height:24px">${marked(p.text)}</pre>`;
      if(p.err) return `<div class="errline">${ico('info')}<span>${esc(p.err)}</span></div>`;
      if(p.note) return `<div class="mf-imgprev"><span>${esc(p.note)} preview · Review each detected value and its location in the list. OfficeKit will preserve this file format in the redacted copy.</span></div>`;
      return '<p class="faint mf-empty">Building the preview…</p>'; };
    const draw=()=>{ if(!here(spec)) return;
      if(PI.stage==='import'){
        v.innerHTML=`<div class="tool" style="max-width:860px">${head()}${lockLine(t)}${PI.file?mfChosen('shield',summary(PI.file),'',[['file','Choose another file']]):mfZone('shield','Choose a file','TXT, MD, CSV, PDF, PNG, JPG/JPEG, WebP, TIFF/TIF, BMP, GIF, DOCX, XLSX, PPTX · up to 64 MiB',[['file','Choose a file…']])}
          <p class="muted mf-hint"><b style="font-weight:600;color:var(--ink)">Language support: English only for now.</b> Scans are heuristic and can miss sensitive information; review the file before sharing. The selected file is processed only by OfficeKit on this computer.</p>${PI.file?'':'<p class="faint mf-hint">No file selected</p>'}</div>`;
        hydrate(v); return bar(); }
      if(PI.stage==='done'){ const img=PI.out.blob.type.startsWith('image/');
        v.innerHTML=`<div class="tool" style="max-width:860px">${head()}<div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${PI.out.how==='redact'?'Redacted':'Masked'} copy created</b><div class="m">${esc(PI.out.name)} · The original file is unchanged.</div></div><span class="chip-ok" style="margin-left:auto">Ready</span><a class="link" data-pback>Review matches</a><a class="link" data-mfpick="file">Choose another file</a></div><div class="rbody">${img?`<div class="mf-imgprev" style="background:none"><img src="${esc(PI.outUrl)}" alt="Preview of ${esc(PI.out.name)}" style="max-width:100%;max-height:600px;object-fit:contain;display:block;margin:auto"></div>`:PI.outText?`<pre class="out">${esc(PI.outText)}</pre>`:''}</div><div class="rnote">${ico('info')}<span>PDFs are flattened to remove hidden text. Images are saved as PNG. The new file does not change the original. ${img?'<a class="link" data-pmanual>Annotate or mask manually</a>':'<span class="faint">Annotate or mask manually is for image copies only.</span>'}</span></div></div></div>`;
        hydrate(v); return bar(); }
      const M=PI.report.matches, det=M.filter(m=>m.confidence==='high'), pos=M.filter(m=>m.confidence!=='high');
      const li=m=>{ const ctx=m.label.endsWith(CONTEXT); return `<div class="checkrow" role="checkbox" aria-checked="${PI.chosen.has(m.id)}" data-pid="${esc(m.id)}"><span class="ck">${ico('check')}</span><span class="t">${esc(ctx?m.label.slice(0,-CONTEXT.length):m.label)}${ctx?' <span class="chip-warn">Context match · not selected</span>':''}<span class="mono">${esc(m.value)} · ${esc(m.location)}</span></span><span class="${m.confidence==='high'?'chip-ok':'chip-warn'}">${m.confidence==='high'?'High':'Review'}</span></div>`; };
      const all=(list,key,lbl)=>list.length?`<div class="checkrow" role="checkbox" aria-checked="${list.every(m=>PI.chosen.has(m.id))}" data-pall="${key}"><span class="ck">${ico('check')}</span><span class="t"><b style="font-weight:600">${lbl}</b></span><span class="v">${list.filter(m=>PI.chosen.has(m.id)).length} selected</span></div>`:'';
      v.innerHTML=`<div class="tool" style="max-width:none">${head()}${lockLine(t)}<div class="split mf-sp" style="grid-template-columns:minmax(0,1fr) 380px"><div class="card"><h2>Selected file · ${esc(PI.file.name)} <span class="faint" style="font-weight:400">${esc(PI.report.format)}${PI.report.page_count?` · ${PI.report.page_count} pages`:''}</span> <a class="link" data-mfpick="file" style="float:right">Choose another file</a></h2>${previewHTML()}<p class="faint" style="font-size:12px;margin-top:10px"><span class="pii-hit masked">Detected</span> · selected by default &nbsp; <span style="border-bottom:1px dashed var(--ink-3)">Possible</span> · not selected</p></div>
        <div class="card"><h2>Review detected information · ${M.length} matches</h2><p class="faint" style="font-size:12.5px;margin:-4px 0 8px">${det.length} detected · ${pos.length} possible</p>${all(det,'high','Select all detected items')}
          <div class="mf-sub">Detected — High confidence · selected by default</div>${det.map(li).join('')}
          ${all(pos,'possible','Select all possible values')}<div class="mf-sub">Possible matches — Not selected · review before masking</div>${pos.length?pos.map(li).join(''):'<p class="faint mf-hint">No possible matches were found. This does not guarantee the file is free of personal information.</p>'}
          <div class="fld" style="margin-top:14px"><span class="lbl">How should selected values be hidden?</span>${[['mask','Mask · keep a little visible','m••••@example.com · default'],['redact','Redact · remove completely','Replace the selected value with [REDACTED].']].map(o=>`<div class="model" role="radio" aria-checked="${PI.how===o[0]}" data-how="${o[0]}" style="padding:8px 0"><span class="rd"></span><span class="t"><b>${o[1]}</b><span>${esc(o[2])}</span></span></div>`).join('')}</div>
          <p class="faint mf-hint">PDFs are flattened to remove hidden text. Images are saved as PNG. The new file does not change the original.</p></div></div></div>`;
      hydrate(v); bar(); };
    const bar=()=>{ if(!here(spec)) return; const w=word();
      if(PI.stage==='import') return ownBar(PI.busy?'<span class="spin"></span>Scanning this file locally…':esc(PI.msg),[{l:'Scan for personal information',p:1,dis:!PI.file||!!PI.busy,fn:paidOr(t,t.n,scan)}],PI.bad?'bad':'');
      if(PI.stage==='done'){ const img=PI.out.blob.type.startsWith('image/');
        const line=PI.saved&&PI.saved.state==='saved'?`${ico('check')}${esc(`Saved ${PI.saved.name}.`)} <a class="link acc" data-preveal>Show in Finder</a>`:esc(PI.msg);
        return ownBar(line,[{l:img?'Copy image':'Copy summary',fn:copy},{l:'Download',ic:'download',fn:download},{l:`Update ${w} copy`,p:1,fn:()=>{ PI.stage='review'; PI.msg=''; draw(); }}],PI.bad?'bad':'ok'); }
      ownBar(PI.busy?`<span class="spin"></span>Creating a separate ${w} copy…`:esc(PI.msg),[{l:PI.out?`Update ${w} copy`:`Create ${w} copy`,p:1,dis:!!PI.busy,fn:paidOr(t,t.n,create)}],PI.bad?'bad':''); };
    const scan=async()=>{ const file=PI.file; if(!file||PI.busy) return; const seq=++PI.seq; PI.busy='scan'; PI.msg=''; PI.bad=false; bar();
      try{ const body=new FormData(); body.append('file',file,file.name);
        const report=await PV.readResponse(await window.fetch(OfficeKitApi.url('/api/privacy/pii/scan'),{method:'POST',body,cache:'no-store'}));
        if(seq!==PI.seq||file!==PI.file) return;
        PI.report=PV.validateScan(report,file); PI.chosen=new Set(report.matches.filter(m=>m.confidence==='high').map(m=>m.id)); PI.preview=''; PI.stage='review';
        PI.msg=report.matches.length?`Found ${report.matches.length} possible personal-information item(s). Review every match before creating the copy.`:'No likely personal information was found. Review the entire file before sharing.';
        PI.busy=''; draw(); await piiPreview(file,report,seq); if(seq===PI.seq) draw(); }
      catch(e){ if(seq!==PI.seq) return; PI.busy=''; PI.msg=(e&&e.message)||'The file could not be scanned. Check its format and try again.'; PI.bad=true; draw(); } };
    const create=async()=>{ const file=PI.file; if(!file||!PI.report||PI.busy) return; const how=PI.how, w=how==='redact'?'redacted':'masked', seq=PI.seq;
      PI.busy='create'; PI.msg=''; PI.bad=false; bar();
      try{ const body=new FormData(); body.append('file',file,file.name); body.append('selected_ids',JSON.stringify(PI.report.matches.filter(m=>PI.chosen.has(m.id)).map(m=>m.id))); body.append('mode',how);
        const r=await window.fetch(OfficeKitApi.url('/api/privacy/pii/redact'),{method:'POST',body,cache:'no-store'});
        if(!r.ok){ const d=await PV.readResponse(r); throw Error(typeof d==='string'?d:`The ${w} copy could not be created.`); }
        const blob=await r.blob(); if(!blob.size||blob.size>128*1024*1024) throw Error('The output file exceeds OfficeKit’s safe download limit.');
        const disp=r.headers.get('Content-Disposition')||'', utf8=/filename\*=UTF-8''([^;]+)/i.exec(disp), plain=/filename="?([^";]+)"?/i.exec(disp);
        let given=''; try{ given=decodeURIComponent((utf8&&utf8[1])||(plain&&plain[1])||''); }catch(_){ given=''; }
        if(seq!==PI.seq) return;
        const name=PV.outputName(file,given,how,blob.type);
        if(PI.outUrl) URL.revokeObjectURL(PI.outUrl); PI.outUrl=blob.type.startsWith('image/')?URL.createObjectURL(blob):'';
        PI.outText=/^text\//.test(blob.type)||/\.(txt|md|csv)$/i.test(name)?(await blob.text()).slice(0,30000):'';
        PI.out={blob,name,how}; PI.saved=null; PI.stage='done'; PI.msg=`Created ${name}. Review the copy before sharing; the source file was not changed.`; }
      catch(e){ if(seq!==PI.seq) return; PI.msg=(e&&e.message)||`The ${w} copy could not be created. Scan the file again.`; PI.bad=true; }
      finally{ if(seq===PI.seq){ PI.busy=''; draw(); } } };
    // 1.0.190 officekitPublishBinaryResult: Copy image for a PNG copy, otherwise a summary of the output (no contents).
    const copy=async()=>{ const o=PI.out; if(!o) return;
      try{ if(o.blob.type.startsWith('image/')) await PV.copyImage(o.blob); else await resultCopy(`Find & Mask Personal Information\nOutput: ${o.name}\nSize: ${o.blob.size.toLocaleString()} bytes`);
        PI.msg=o.blob.type.startsWith('image/')?'Image copied.':'Summary copied.'; PI.bad=false; PI.saved=null; }
      catch(e){ PI.msg=(e&&e.message)||'Clipboard access failed. Download the result instead.'; PI.bad=true; }
      bar(); };
    const download=async()=>{ const o=PI.out; if(!o) return;
      try{ const r=await resultSave(o.blob,o.name); PI.saved=r.state==='cancelled'?null:r; PI.msg=r.state==='cancelled'?'Save cancelled.':r.state==='saved'?`Saved ${r.name}.`:'Download started.'; PI.bad=false; if(r.state==='saved') toast(`Saved ${r.name}.`); }
      catch(e){ PI.msg=e.message; PI.bad=true; }
      bar(); };
    const choose=async()=>{ const f=await pickOne(); if(!f||!here(spec)) return; piiAccept(f); draw(); };
    PI.drop=(s,list)=>{ if(s===spec&&list.length){ piiAccept(list[0]); draw(); } };
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if(q('[data-mfpick]')){ choose(); return; }
      // 1.0.190 officekitPiiOpenManualEditor: the image copy opens in the Image editor; the original and the copy stay unchanged.
      if(q('[data-pmanual]')&&PI.out&&PI.out.blob.type.startsWith('image/')){ NB.editFile={file:new File([PI.out.blob],PI.out.name,{type:PI.out.blob.type}),note:'Editing the masked copy. Export creates another separate image; the original and masked copy stay unchanged.'}; openToolNav('screenshot_editor'); return; }
      if(q('[data-pback]')){ PI.stage='review'; PI.msg=''; PI.saved=null; draw(); return; }
      if(PI.busy) return;
      if((el=q('[data-pall]'))){ const list=PI.report.matches.filter(m=>(m.confidence==='high')===(el.dataset.pall==='high')), on=!list.every(m=>PI.chosen.has(m.id)); list.forEach(m=>on?PI.chosen.add(m.id):PI.chosen.delete(m.id)); draw(); return; }
      if((el=q('[data-pid]'))){ const id=el.dataset.pid; PI.chosen.has(id)?PI.chosen.delete(id):PI.chosen.add(id); draw(); return; }
      if((el=q('[data-how]'))){ PI.how=el.dataset.how; draw(); } };
    draw();
  };
  // The bar's Show in Finder (after a native save) and drops on PII's own zone, only while its page is on screen.
  document.addEventListener('click',e=>{ if(st.view==='tool'&&st.spec&&st.spec.custom==='pii'&&e.target.closest&&e.target.closest('#abar [data-preveal]')){
    const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; if(typeof f==='function') f('result_reveal').catch(()=>toast('Finder could not show the saved file.')); } });
  document.addEventListener('dragover',e=>{ if(st.view==='tool'&&st.spec&&st.spec.custom==='pii'&&PI.stage==='import'&&e.target.closest&&e.target.closest('#v-tool [data-drop]')) e.preventDefault(); },true);
  document.addEventListener('drop',e=>{ const s=st.spec; if(!(st.view==='tool'&&s&&s.custom==='pii'&&PI.stage==='import'&&e.target.closest&&e.target.closest('#v-tool [data-drop]'))) return;
    e.preventDefault(); e.stopImmediatePropagation(); if(PI.drop) PI.drop(s,Array.from(e.dataTransfer&&e.dataTransfer.files||[])); },true);

  /* ── open and leaving: the generator forgets its secret whenever its page opens or another page does ── */
  const openTool_pv=openTool;
  openTool=function(id){ const spec=SPECS[id], cur=st.spec;
    if(cur&&cur.custom==='password'&&(!spec||spec!==cur)) pwForget();
    if(spec&&spec.custom==='password'&&spec!==cur) pwForget();
    return openTool_pv.apply(this,arguments); };
  const show_pv=show;
  show=function(view){ if(view!=='tool'&&st.spec&&st.spec.custom==='password') pwForget(); return show_pv.apply(this,arguments); };
}
