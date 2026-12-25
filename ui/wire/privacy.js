/* ── Privacy & security (Phase D5): the Password & Passphrase Generator and Find & mask personal information run on
   1.0.190's own client and routes. A generated secret lives only in this page's memory: it is
   never toasted, notified, recorded, stored or logged, and leaving the page forgets it. The PII file stays in page
   memory as 1.0.190 kept it; nothing about it is recorded. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const PV=OfficeKitPrivacyCode;
  const here=s=>st.view==='tool'&&st.spec===s;

  /* ══ Password & Passphrase Generator (legacy/index.html generatePasswordSecret, copyPasswordSecret) ══ */
  const PW={tab:'Password',length:'20',range:20,symbols:true,words:6,separator:' ',out:'',bits:NaN,msg:'',tone:'',req:0,busy:false,old:false,wait:0};
  const SEPARATORS=[[' ','Space'],['.','Period'],['_','Underscore']];
  // Forget every secret and the line about it (1.0.190 clearPasswordSecret); a pending answer is dropped.
  const pwForget=(msg='')=>{ clearTimeout(PW.wait); PW.req+=1; PW.old=false; PW.out=''; PW.bits=NaN; PW.msg=msg; PW.tone=''; PW.busy=false; };
  // The estimate 1.0.190 showed before generating: exact for the password settings, words × log2(7776) for a passphrase.
  const pwEstimate=()=>{ if(PW.out) return PW.bits; if(PW.tab!=='Password') return PW.words*Math.log2(7776);
    const n=Number(PW.length); return Number.isInteger(n)&&n>=12&&n<=256?PV.bits(n,PW.symbols):PV.bits(PW.range,PW.symbols); };
  BESPOKE.password=(spec,v,t)=>{
    const draw=keep=>{ if(!here(spec)) return;
      const pw=PW.tab==='Password', bits=pwEstimate(), word=pw?'password':'passphrase';
      const focus=document.activeElement&&v.contains(document.activeElement)&&document.activeElement.dataset.pf, type=focus&&document.activeElement.type;
      setHtml(v,`<div class="tool" style="max-width:880px"><p class="lede">Create a random password or an easier-to-remember passphrase. <span class="chip-ok">Runs locally, no account needed.</span></p>${lockLine(t)}<div class="split mf-sp"><div class="card"><h2>Create a secret</h2><div class="ttabs" role="tablist" style="margin:0 0 16px">${['Password','Passphrase'].map(x=>`<button role="tab" aria-selected="${x===PW.tab}" data-pt="${x}">${x}</button>`).join('')}</div>
        ${pw?`<div class="fld"><label>Length</label><div style="display:flex;gap:12px;align-items:center"><input type="range" min="12" max="256" value="${PW.range}" data-pf="range" style="flex:1" aria-label="Length"><div class="input" style="width:80px"><input type="number" min="12" max="256" step="1" value="${esc(PW.length)}" data-pf="length" aria-label="Length in characters"></div></div><div class="help">Choose 12–256 characters. Lowercase, uppercase and digits are always included.</div></div>
          <div class="checkrow" role="checkbox" aria-checked="${PW.symbols}" data-sym style="padding-left:0;margin-top:8px"><span class="ck">${ico('check')}</span><span class="t">Include symbols<span>Adds common special characters such as ! @ # and %.</span></span></div>`
        :`<div class="fields two"><div class="fld"><label>Number of words</label><div class="input sel"><select data-pf="words">${[6,7,8,9,10,11,12].map(n=>`<option value="${n}" ${n===PW.words?'selected':''}>${n} words</option>`).join('')}</select></div></div><div class="fld"><label>Word separator</label><div class="input sel"><select data-pf="separator">${SEPARATORS.map(([k,l])=>`<option value="${k}" ${k===PW.separator?'selected':''}>${l}</option>`).join('')}</select></div></div></div><p class="faint" style="font-size:12.5px;margin-top:10px">Uses the bundled EFF long wordlist (7,776 words). It works offline and never downloads a wordlist.</p>`}
        <div class="fld" style="margin-top:16px"><span class="lbl">Generated ${word}</span><div class="pw${PW.old?' old':''}" aria-live="polite">${PW.out?esc(PW.out):`<span class="faint" style="font:14px var(--font)">Your ${word} appears here.</span>`}</div></div></div>
        <div><div class="card"><h2>Strength</h2><div style="font:600 28px var(--display)">${plStrength(bits)}</div><div class="bar"><i style="width:${Number.isFinite(bits)?Math.min(100,bits/1.1):0}%;background:var(--chart)"></i></div><p class="faint" style="font-size:12.5px;margin-top:6px">${Number.isFinite(bits)?`About ${bits.toFixed(0)} bits: how hard it is to guess.`:'How hard it is to guess.'} Use it in one place only.</p></div><div class="card"><h2>Private by default</h2><p class="muted" style="font-size:13px">Generated secrets are never saved to recents, favorites, bookmarks or telemetry. Leaving this screen clears them. Copy happens only when you press Copy. Clearing this screen does not clear your clipboard.</p></div></div></div></div>`);
      hydrate(v); if(keep&&focus){ const n=$(`[data-pf="${focus}"][type="${type}"]`,v)||$(`[data-pf="${focus}"]`,v); if(n){ n.focus(); if(n.type==='number') try{ n.setSelectionRange(n.value.length,n.value.length); }catch(_){ /* number fields */ } } }
      bar(); };
    const bar=()=>{ if(!here(spec)) return; const pw=PW.tab==='Password', btns=[];
      if(PW.out) btns.push({l:pw?'Copy password':'Copy passphrase',dis:PW.old,fn:copy});
      btns.push({l:pw?'New password':'New passphrase',p:1,fn:paidOr(t,t.n,gen)});
      ownBar(PW.busy&&!PW.out?'<span class="spin"></span>Generating locally…':esc(PW.msg||(PW.out?'Generated on this device. It has not been saved.':'')),btns,PW.tone); };
    const gen=async()=>{ clearTimeout(PW.wait); const tab=PW.tab, req=PW.req+=1; PW.busy=true; PW.old=!!PW.out; PW.tone=''; PW.msg=''; draw(true);
      try{ const r=tab==='Password'?await PV.passwords.generatePassword({length:Number(PW.length),includeSymbols:PW.symbols})
          :await PV.passwords.generatePassphrase({wordCount:PW.words,separator:PW.separator});
        if(req!==PW.req) return; PW.out=r.value; PW.bits=r.bits; PW.msg='Generated on this device. It has not been saved.'; }
      catch(e){ if(req!==PW.req) return; PW.out=''; PW.bits=NaN; PW.msg=(e&&e.message)||'Generation failed. Try again.'; PW.tone='bad'; }
      finally{ if(req===PW.req){ PW.busy=false; PW.old=false; draw(true); } } };
    // A changed setting makes a new one; until it is there the old one is dimmed and cannot be copied.
    const again=(wait=0)=>{ clearTimeout(PW.wait); if(!canRun(t)){ draw(true); return; } PW.req+=1; PW.old=!!PW.out; draw(true); PW.wait=setTimeout(()=>{ if(here(spec)) gen(); },wait); };
    const copy=async()=>{ if(!PW.out) return;
      try{ await resultCopy(PW.out); PW.msg='Copied to clipboard. OfficeKit did not save it.'; PW.tone='ok'; }
      catch(_){ PW.msg='Could not access the clipboard. Check clipboard permission and try again.'; PW.tone='bad'; }
      bar(); };
    v.onclick=e=>{ const tb=e.target.closest('[data-pt]');
      if(tb){ if(tb.dataset.pt!==PW.tab){ PW.tab=tb.dataset.pt; pwForget(); again(); } return; }
      if(e.target.closest('[data-sym]')){ PW.symbols=!PW.symbols; again(); } };
    v.oninput=v.onchange=e=>{ const f=e.target.dataset&&e.target.dataset.pf; if(!f) return; const val=e.target.value;
      if(f==='range'){ if(e.type!=='input') return; PW.range=Number(val); PW.length=String(PW.range); again(160); return; }
      if(f==='length'){ if(e.type!=='change') return; PW.length=val; const n=Number(val); if(Number.isInteger(n)&&n>=12&&n<=256) PW.range=n; again(); return; }
      if(e.type!=='change') return;
      if(f==='words') PW.words=Number(val); if(f==='separator') PW.separator=val; again(); };
    draw(); if(!PW.out&&!PW.busy&&canRun(t)) gen();
  };

  /* ══ Hide personal details: ui/look/hide.js draws it; the engine reads the file and makes the copy ══ */
  const PII_TYPES=new Set(Object.keys(HD_WHAT)), num=x=>typeof x==='number'&&Number.isFinite(x), whole=x=>Number.isSafeInteger(x)&&x>=0, words=(x,n)=>typeof x==='string'&&x.length>0&&x.length<=n;
  // The engine's answer is checked before anything of it is drawn: every find has to sit inside the file it came with.
  // The answer names the file it is for (the engine's display name: what follows the last slash); an answer for another
  // file is never drawn over this one (1.0.190 officekitPiiValidateScan: value.filename !== file.name).
  const shownName=name=>String(name).replace(/\\/g,'/').split('/').pop();
  function reviewOf(r,name){
    const wrong=()=>{ throw Error('OfficeKit could not read its own answer. Try the file again.'); }, list=x=>Array.isArray(x)?x:wrong();
    if(!r||typeof r!=='object'||r.filename!==shownName(name)||!words(r.format,8)||(r.pages===null)===(r.blocks===null)) wrong();
    const pages=r.pages&&list(r.pages), blocks=r.blocks&&list(r.blocks), long=new Map(), ids=new Set();
    if(pages&&(!pages.length||pages.length>100||pages.some(p=>!p||!(num(p.width)&&p.width>0&&num(p.height)&&p.height>0)))) wrong();
    for(const b of blocks||[]){ if(!b||!words(b.id,400)||long.has(b.id)||!words(b.where,80)||typeof b.text!=='string') wrong(); long.set(b.id,b.text.length); }
    if(list(r.matches).length>2000) wrong();
    for(const m of r.matches){ if(!m||!/^[a-f0-9]{24}$/.test(m.id)||ids.has(m.id)||!PII_TYPES.has(m.type)||!words(m.value,400)||typeof m.hidden!=='string'||typeof m.suggested!=='boolean') wrong(); ids.add(m.id);
      if(pages?!(whole(m.page)&&m.page>=1&&m.page<=pages.length&&Array.isArray(m.box)&&m.box.length===4&&m.box.every(n=>num(n)&&n>=0&&n<=1)&&m.box[0]<m.box[2]&&m.box[1]<m.box[3])
        :!(long.has(m.block)&&whole(m.start)&&whole(m.end)&&m.start<m.end&&m.end<=long.get(m.block))) wrong(); }
    if(r.sheets!==null&&list(r.sheets).some(s=>!s||typeof s.name!=='string'||list(s.rows).some(w=>!w||!whole(w.row)||list(w.cells).length>40))) wrong();
    return {format:r.format,pages,blocks,sheets:r.sheets,more:r.more===true,skipped:r.column_values_skipped===true,matches:r.matches.map(m=>({...m}))};
  }
  const piiForm=(file,rest={})=>{ const body=new FormData(); body.append('file',file,file.name); for(const k in rest) body.append(k,rest[k]); return body; };
  const isPic=file=>/^image\//.test(file.type)||/\.(png|jpe?g|webp|tiff?|bmp|gif)$/i.test(file.name);
  HIDE.source={
    async review(file,signal){ return reviewOf(await PV.readResponse(await window.fetch(OfficeKitApi.url('/api/privacy/pii/review'),{method:'POST',body:piiForm(file),cache:'no-store',signal})),file.name); },
    async page(file,n,edge){
      if(isPic(file)) return URL.createObjectURL(file);
      const r=await PV.readResponse(await window.fetch(OfficeKitApi.url('/api/pdf/page-thumbnails'),{method:'POST',body:piiForm(file,{page_numbers:String(n),max_edge:String(edge)}),cache:'no-store'})), p=r&&Array.isArray(r.pages)&&r.pages[0];
      if(!p||p.page_number!==n||typeof p.data_base64!=='string') throw Error('This page could not be shown.');
      return URL.createObjectURL(new Blob([Uint8Array.from(atob(p.data_base64),c=>c.charCodeAt(0))],{type:'image/png'})); },
    async make(file,{ids,extra,mode}){
      const r=await window.fetch(OfficeKitApi.url('/api/privacy/pii/redact'),{method:'POST',body:piiForm(file,{selected_ids:JSON.stringify(ids),mode,...(extra.length?{extra:JSON.stringify(extra)}:{})}),cache:'no-store'});
      if(!r.ok){ const d=await PV.readResponse(r); throw Error(typeof d==='string'?d:'The copy could not be made. Try again.'); }
      const blob=await r.blob(); if(!blob.size||blob.size>128*1024*1024) throw Error('The copy is too large to save safely.');
      const said=/filename\*=UTF-8''([^;]+)/i.exec(r.headers.get('Content-Disposition')||'')||/filename="?([^";]+)"?/i.exec(r.headers.get('Content-Disposition')||''); let given=''; try{ given=decodeURIComponent(said?said[1]:''); }catch(_){ given=''; }
      return {blob,name:PV.outputName(file,given,mode,blob.type)}; },
    save:(blob,name)=>resultSave(blob,name),
    copy:async out=>out.blob.type.startsWith('image/')?PV.copyImage(out.blob):resultCopy(await out.blob.text()),
    reveal(){ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; if(typeof f==='function') f('result_reveal').catch(()=>toast('Finder could not show the saved file.')); },
    // The copy opens in the Image editor; the original and the copy stay as they are.
    edit(out){ NB.editFile={file:new File([out.blob],out.name,{type:out.blob.type}),note:'This is the copy with details hidden. Saving makes another picture.'}; openToolNav('screenshot_editor'); },
    // A file handed over from Home, ⌘O or Finder is read from the selection, once.
    async waiting(){ const set=st.intake; if(!set||st.fromIntake!=='pii_redaction'||typeof set.selection!=='string'||set._takenBy) return; set._takenBy='pii_redaction'; const f=set.files.find(x=>x.on&&x.id); if(!f) return;
      try{ const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${encodeURIComponent(set.selection)}/files/${encodeURIComponent(f.id)}/content`),{cache:'no-store'}); if(!r.ok) throw Error(); const b=await r.blob(); if(hdHere()) hdOpen(new File([b],f.name,{type:b.type})); }
      catch(_){ toast('OfficeKit could not open this file.'); } },
  };

  /* ── open and leaving: the generator forgets its secret whenever its page opens or another page does ── */
  const openTool_pv=openTool;
  openTool=function(id){ const spec=SPECS[id], cur=st.spec;
    if(cur&&cur.custom==='password'&&(!spec||spec!==cur)) pwForget();
    if(spec&&spec.custom==='password'&&spec!==cur) pwForget();
    return openTool_pv.apply(this,arguments); };
  const show_pv=show;
  show=function(view){ if(view!=='tool'&&st.spec&&st.spec.custom==='password') pwForget(); return show_pv.apply(this,arguments); };
}
