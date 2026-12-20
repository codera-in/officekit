/* ── Editors (Phase D2b): the Markdown editor, the Spreadsheet & Data Converter with Clean & explore, and the Clipboard &
   Snippets Studio run on the 1.0.190 code (OfficeKitEditorCode, bundled unchanged; OfficeKitClipboard) and the local API.
   Each keeps the prototype's markup; fixture mode keeps the prototype's samples. Drafts, tables, clips and snippets are
   never logged and never put in History. ── */
if(OfficeKitData.source==='real'){
  const MV=OfficeKitEditorCode.markdown, PDF=OfficeKitEditorCode.pdf, WB=OfficeKitEditorCode.data, DSL=OfficeKitDevCode.slice, DCORE=OfficeKitDevCode.core, CB=window.OfficeKitClipboard;
  const invoke=(...a)=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f(...a):Promise.reject(Error('unavailable')); };
  const errLine=m=>m?`<div class="errline">${ico('info')}<span>${esc(m)}</span></div>`:'';
  const say=(msg,tone)=>{ const s=$('#status'); if(s){ s.className='status '+(tone||''); s.innerHTML=(tone==='ok'?ico('check'):'')+esc(msg); } };
  const edCopy=(text,msg)=>resultCopy(text).then(()=>{ toast('Copied'); say(msg,'ok'); return true; },e=>{ say(e.message,'bad'); return false; });
  const edSave=(blob,name)=>resultSave(blob,name).then(o=>{ if(o.state!=='cancelled'){ const m=o.state==='saved'?`Saved ${o.name}.`:`Download started: ${o.name}.`; toast(m); say(m,'ok'); } return o; },e=>{ say(e.message,'bad'); return null; });
  // 1.0.190's own picker: <input type=file>, the native open panel in the app (free, unlike the paid file_selection_open).
  const pickFile=accept=>new Promise(res=>{ const i=document.createElement('input'); i.type='file'; i.accept=accept; i.onchange=()=>res(i.files&&i.files[0]||null); i.click(); });
  // A tool chosen for files from the intake (Phase C) reads the first chosen file once.
  const takenIntake=new WeakSet();
  async function intakeFile(spec){
    const set=st.intake; if(!set||st.fromIntake!==spec.id||takenIntake.has(set)||typeof set.selection!=='string') return null;
    takenIntake.add(set); const f=set.files.find(x=>x.on&&x.id); if(!f) return null;
    try{ const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${encodeURIComponent(set.selection)}/files/${encodeURIComponent(f.id)}/content`),{cache:'no-store'});
      if(!r.ok) throw Error(); return new File([await r.blob()],f.name); }
    catch(_){ toast('OfficeKit could not open these files.'); return null; }
  }

  /* ── Markdown editor: /api/developer/markdown-renderings, -conversions and -tocs; Documents to PDF ── */
  const MX={data:null,err:'',token:0,timer:0};
  const S=DVM;
  const LEVELS={'Level 2':'2','Levels 2 to 3':'2-3','Levels 2 to 4':'2-4'};
  const MARGIN={'Narrow · 15 mm':15,'Normal · 20 mm':20,'Wide · 30 mm':30};
  const dirty=()=>S.text!==S.saved;
  // The quit question (Phase N, officekitQuitWarning) and a reload ask while the draft has unsaved changes.
  window.OfficeKitMarkdownView=Object.freeze({hasUnsavedChanges:dirty});
  window.addEventListener('beforeunload',e=>{ if(!dirty()) return; e.preventDefault(); e.returnValue=MV.MESSAGES.unsaved; });
  const mdStatus=(m,bad)=>{ S.status=m?{m,bad:!!bad}:null; say(m||'',bad?'bad':m?'ok':''); };
  function mdAsk(what,action){ if(!(S.text&&dirty())) return Promise.resolve(true);
    return new Promise(res=>{ sheet(`<h2>Replace the draft?</h2><p class="sub">${esc(MV.MESSAGES.unsaved)} ${esc(what)} anyway?</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="dvm-yes">${esc(action)}</button></div>`);
      let yes=false; $('#dvm-yes').onclick=()=>{ yes=true; closeSheet(); };
      const off=new MutationObserver(()=>{ if(!$('#sheet').classList.contains('on')){ off.disconnect(); res(yes); } }); off.observe($('#sheet'),{attributes:true,attributeFilter:['class']}); }); }
  async function mdRender(){
    const token=++MX.token, text=S.text;
    if(!text.trim()){ MX.data=null; MX.err=''; mdPaint(); return; }
    if(MV.utf8Length(text)>MV.MAX_TEXT_BYTES){ MX.data=null; MX.err=MV.MESSAGES.tooLong; mdPaint(); return; }
    try{ const r=MV.renderRequest(text,!!S.full), d=MV.expectRender(await DSL.postJson(r.path,r.body,MV.MESSAGES.invalid));
      if(token!==MX.token) return; MX.data=d; MX.err=''; }
    catch(e){ if(token!==MX.token) return; MX.err=e&&e.message||MV.MESSAGES.invalid; }
    mdPaint();
  }
  const mdSchedule=()=>{ mdFileBar(); clearTimeout(MX.timer); MX.timer=setTimeout(mdRender,200); };
  function mdFileBar(){ const b=$('#dvm-fbar'); if(!b) return; const d=MX.data&&S.text.trim()?MX.data:null;
    b.innerHTML=`<b>${esc(S.name)}</b>${dirty()?'<span class="dv-dot warn" title="Unsaved changes" aria-label="Unsaved changes"></span>':''}<span class="faint">${d?esc(MV.readingTime(d.words,d.reading_minutes)):''}</span><a class="link" data-dvm="open">Open file…</a>`; }
  function mdPaint(){ const o=$('#dvm-out'); if(!o) return; mdFileBar();
    if(MX.err){ o.innerHTML=MX.err===MV.MESSAGES.tooLong?`<p class="faint">${esc(MX.err)}</p>`:errLine(MX.err); return; }
    const d=S.text.trim()?MX.data:null;
    if(S.pane==='Preview'){ if(!d){ o.innerHTML='<p class="faint">The preview appears here.</p>'; return; }
      const box=document.createElement('div'); box.className='dv-md'; box.append(...MV.blockNodes(d.blocks));
      box.querySelectorAll('.ok-md-link').forEach(a=>{ a.classList.add('link'); a.title=`⌘-click to open ${a.dataset.href}`; });
      o.replaceChildren(box); }
    else if(S.pane==='HTML'){ o.innerHTML=`<p>${dvCk('full','Full page',S.full)}</p><pre class="out dv-code" id="dvm-html-out"></pre>`; $('#dvm-html-out').textContent=d?d.html:''; hydrate(o); }
    else { const hs=d?d.outline:[];
      o.innerHTML=`${hs.length?`<div class="rlist">${hs.map(h=>`<div class="li dv-hl-row" data-dvm-line="${h.line}" style="padding-left:${(h.level-1)*14}px"><b>${esc(h.text||'(untitled)')}</b><span>H${h.level}</span></div>`).join('')}</div>`:'<p class="faint">No headings yet.</p>'}
        <p class="dv-tocrow">${dvSel('levels',Object.keys(LEVELS),S.levels,'Table of contents levels')}<a class="link acc" data-dvm="toc" id="dvm-toc" tabindex="0">Insert table of contents</a></p>`; hydrate(o); }
  }
  async function mdOpen(file){
    if(!file) return; const name=String(file.name||'');
    if(!['.md','.markdown','.txt'].some(x=>name.toLowerCase().endsWith(x))){ mdStatus(MV.MESSAGES.fileType,true); return; }
    if(file.size>4*1024*1024){ mdStatus(MV.MESSAGES.fileSize,true); return; }
    if(!(await mdAsk(`Open ${name}`,'Open file'))) return;
    let text; try{ text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()); }catch(_){ mdStatus(MV.MESSAGES.fileRead,true); return; }
    S.text=text.replace(/^\uFEFF/,''); S.saved=S.text; S.name=name; S.mode='Write Markdown'; S.status={m:`Opened ${name}.`};
    mdRedraw();
  }
  // A new draft redraws the page (the editor and its empty state) and renders once.
  const mdRedraw=()=>{ MX.data=null; MX.err=''; if(st.view==='tool'&&st.spec&&st.spec.custom==='markdown') BESPOKE.markdown(st.spec,$('#v-tool'),st.tool); else mdRender(); };
  async function mdUseHtml(){
    if(!S.html.trim()) return;
    if(!(await mdAsk('Use the converted HTML','Replace'))) return;
    try{ const r=MV.convertRequest(S.html), d=await DSL.postJson(r.path,r.body,MV.MESSAGES.invalid);
      if(typeof(d&&d.markdown)!=='string'||!d.removed) throw Error(MV.MESSAGES.invalid);
      const removed=Object.entries(d.removed).filter(([,n])=>n>0).map(([k,n])=>`${n} ${n===1?k.replace(/s$/,''):k}`);
      S.text=d.markdown; S.mode='Write Markdown'; S.pane='Preview'; S.status={m:removed.length?`Converted. Removed ${removed.join(', ')}.`:'Converted.'};
      mdRedraw(); }
    catch(e){ mdStatus(e&&e.message||MV.MESSAGES.invalid,true); }
  }
  async function mdToc(){
    const a=$('#dvm-in'); if(!S.text.trim()){ mdStatus(MV.MESSAGES.nothing,true); return; }
    try{ const r=MV.tocRequest(S.text,MV.codePointOffset(S.text,a?a.selectionStart||0:0),LEVELS[S.levels]||'2-3'), d=await DSL.postJson(r.path,r.body,MV.MESSAGES.invalid);
      if(typeof(d&&d.markdown)!=='string') throw Error(MV.MESSAGES.invalid);
      S.text=d.markdown; const i=$('#dvm-in'); if(i) i.value=S.text; mdStatus(d.action==='updated'?'Table of contents updated.':'Table of contents inserted.'); mdRender(); }
    catch(e){ mdStatus(e&&e.message||MV.MESSAGES.invalid,true); }
  }
  async function mdSave(){
    if(!S.text){ mdStatus(MV.MESSAGES.nothing,true); return; }
    const text=S.text, name=`${MV.baseName(S.name)}.md`, o=await edSave(new Blob([text],{type:'text/markdown;charset=utf-8'}),name);
    // Saved only when a file was written or a download started; a cancelled save keeps the draft unsaved.
    if(o&&o.state!=='cancelled'){ S.name=name; S.saved=text; S.status={m:o.state==='saved'?`Saved ${o.name}.`:`Download started: ${o.name}.`}; mdFileBar(); }
  }
  function mdDownload(){
    if(!S.text.trim()){ mdStatus(MV.MESSAGES.nothing,true); return; }
    const D=S.dl; D.name=MV.baseName(S.name);
    const draw=()=>{ sheet(`<h2>Download</h2><div class="seg" role="group" aria-label="Format" style="margin:12px 0">${['HTML page','PDF'].map(x=>`<button aria-pressed="${x===D.fmt}" data-dvdl="${x}">${x}</button>`).join('')}</div>
      ${D.fmt==='PDF'?`<div class="fields two"><div class="fld"><label>Page size</label>${dvSel('page',['A4','US Letter'],D.page,'Page size')}</div><div class="fld"><label>Margins</label>${dvSel('margin',Object.keys(MARGIN),D.margin,'Margins')}</div></div><p style="margin:10px 0">${dvCk('nums','Page numbers',D.nums)} ${dvCk('toc','Table of contents',D.toc)}</p>`:''}
      <div class="fld"><label for="dvdl-name">File name</label><div class="input"><input id="dvdl-name" maxlength="200" value="${esc(D.name)}"><span class="unit">.${D.fmt==='PDF'?'pdf':'html'}</span></div></div>
      <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="dvdl-go">Download</button></div>`);
      const s=$('#sheet'); s.onclick=e=>{ const f=e.target.closest('[data-dvdl]'), c=e.target.closest('[data-dvck]'); if(f){ D.fmt=f.dataset.dvdl; draw(); } else if(c){ D[c.dataset.dvck]=!D[c.dataset.dvck]; c.setAttribute('aria-checked',D[c.dataset.dvck]); } };
      s.onchange=e=>{ const k=e.target.dataset.dvsel; if(k) D[k]=e.target.value; };
      $('#dvdl-name').oninput=e=>{ D.name=e.target.value; };
      $('#dvdl-go').onclick=async()=>{ const name=MV.baseName(D.name), title=name==='Untitled'?'':name; closeSheet(); s.onclick=null; s.onchange=null;
        try{
          if(D.fmt==='PDF'){
            const opts=MV.pdfOptions({page:D.page==='US Letter'?'letter':'a4',marginMm:MARGIN[D.margin]||20,pageNumbers:D.nums,toc:D.toc,title});
            let blob; try{ blob=(await PDF.send(PDF.buildRequest('documents',[],{...opts,text:S.text,sourceFormat:'markdown'}),(...a)=>window.fetch(...a),p=>OfficeKitApi.url(p))).blob; }
            catch(e){ if(!e||e.name!=='PdfSliceError') throw Error(DSL.MESSAGES.network); throw Error(Number(e.status)>=500?MV.MESSAGES.pdf:e.message); }
            await edSave(blob,`${name}.pdf`);
          } else {
            const r=MV.renderRequest(S.text,true,title), d=MV.expectRender(await DSL.postJson(r.path,r.body,MV.MESSAGES.invalid));
            await edSave(new Blob([d.html],{type:'text/html;charset=utf-8'}),`${name}.html`);
          }
        }catch(e){ say(e&&e.message||MV.MESSAGES.pdf,'bad'); } }; };
    draw();
  }
  // 1.0.190's editing keys: ⌘B, ⌘I and ⌘K wrap the selection; ⌘⇧7 and ⌘⇧8 prefix whole lines.
  function mdKeys(e){
    if(!(e.metaKey||e.ctrlKey)) return; const a=e.target, k=String(e.key||'').toLowerCase();
    const set=(v,s0,s1)=>{ a.value=v; a.setSelectionRange(s0,s1); S.text=v; S.status=null; mdSchedule(); };
    const wrap=(b,af,ph)=>{ const s=a.selectionStart??0, en=a.selectionEnd??s, c=a.value.slice(s,en)||ph; set(`${a.value.slice(0,s)}${b}${c}${af}${a.value.slice(en)}`,s+b.length,s+b.length+c.length); };
    const prefix=p=>{ const s=a.value.lastIndexOf('\n',Math.max(0,(a.selectionStart??0)-1))+1, ei=a.value.indexOf('\n',a.selectionEnd??s), en=ei<0?a.value.length:ei;
      const rep=a.value.slice(s,en).split('\n').map((l,i)=>`${typeof p==='function'?p(i):p}${l}`).join('\n'); set(`${a.value.slice(0,s)}${rep}${a.value.slice(en)}`,s,s+rep.length); };
    let done=true;
    if(e.shiftKey&&e.code==='Digit7') prefix(i=>`${i+1}. `); else if(e.shiftKey&&e.code==='Digit8') prefix('- '); else if(e.shiftKey) done=false;
    else if(k==='b') wrap('**','**','bold'); else if(k==='i') wrap('*','*','italic'); else if(k==='k') wrap('[','](https://)','link'); else done=false;
    if(done){ e.preventDefault(); e.stopImmediatePropagation(); }
  }
  BESPOKE.markdown=(spec,v,t)=>{
    if(DV.lastId!==spec.id){ S.mode=spec.id==='html_to_markdown'?'Paste HTML':'Write Markdown'; S.pane=spec.id==='markdown_to_html'?'HTML':spec.id==='markdown_toc'?'Outline':'Preview'; }
    DV.lastId=spec.id; DV.lastView='Markdown'; DV.regen=null; DV.paint=null;
    const bar=()=>ownBar(S.status?esc(S.status.m):'Draft lives in memory only',[{l:'Copy',fn:mdCopy},{l:'Download…',dis:!S.text,fn:mdDownload},{l:'Save .md',p:1,fn:mdSave}],S.status?(S.status.bad?'bad':'ok'):'');
    const draw=()=>{
      const empty=!S.text&&S.mode==='Write Markdown';
      v.innerHTML=`<div class="tool dv-wide">${dvStrip('Markdown')}<div class="dv-panes">
        <div class="card dv-pane"><div class="dv-ph" id="dvm-fbar"></div><div class="dv-ph"><div class="seg" role="group" aria-label="Input">${['Write Markdown','Paste HTML'].map(x=>`<button aria-pressed="${x===S.mode}" data-dvm-mode="${x}">${x}</button>`).join('')}</div></div>
          ${S.mode==='Paste HTML'?`<textarea class="ta dv-code dv-tall" id="dvm-html" placeholder="Paste HTML here" aria-label="HTML to convert" spellcheck="false">${esc(S.html)}</textarea><p class="dv-foot"><a class="link acc" data-dvm="use">Use in editor</a><span class="faint">Scripts, styles, forms, comments and other active content are removed.</span></p>`
          :`<div class="dv-edwrap"><textarea class="ta dv-tall dv-mded" id="dvm-in" aria-label="Markdown" spellcheck="true">${esc(S.text)}</textarea>${empty?`<div class="dv-mdempty"><b>Start typing, or drop a .md or .txt file</b><span><a class="link" data-dvm="open">Open file…</a> · <a class="link" data-dvm="paste">Paste HTML to convert</a></span></div>`:''}</div>`}</div>
        <div class="card dv-pane"><div class="ttabs dv-sub" role="tablist">${['Preview','HTML','Outline'].map(x=>`<button role="tab" aria-selected="${x===S.pane}" data-dvm-pane="${x}">${x}</button>`).join('')}</div><div id="dvm-out" class="dv-mdout"></div></div></div>
        <p class="dv-foot faint">⌘B bold · ⌘I italic · ⌘K link · ⌘⇧7 numbered list · ⌘⇧8 bulleted list · drafts stay in memory; quitting with changes asks first.</p></div>`;
      hydrate(v); mdPaint(); bar();
      const i=$('#dvm-in'); if(i){ i.oninput=()=>{ const was=!S.text; S.text=i.value; S.status=null; if(was!==!S.text){ draw(); const n=$('#dvm-in'); n.focus(); n.setSelectionRange(n.value.length,n.value.length); } mdSchedule(); }; i.onkeydown=mdKeys; }
      const w=$('.dv-edwrap',v); if(w){ w.ondragover=e=>e.preventDefault(); w.ondrop=e=>{ e.preventDefault(); e.stopPropagation(); mdOpen(e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0]); }; }
      const h=$('#dvm-html'); if(h) h.oninput=()=>{ S.html=h.value; };
    };
    function mdCopy(){ const text=S.pane==='HTML'?(MX.data&&S.text.trim()?MX.data.html:''):S.text; if(!text){ mdStatus(MV.MESSAGES.nothing,true); return; } edCopy(text,S.pane==='HTML'?'HTML copied.':'Markdown copied.'); }
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('.ok-md-link'))){ if(!(e.metaKey||e.ctrlKey)) return; const url=MV.safeLink(el.dataset.href); if(!url) return; e.preventDefault(); invoke('external_link_open',{url}).catch(()=>mdStatus('The link could not be opened.',true)); return; }
      if((el=q('[data-dvm-mode]'))){ S.mode=el.dataset.dvmMode; draw(); if(S.mode==='Paste HTML') $('#dvm-html').focus(); return; }
      if((el=q('[data-dvm-pane]'))){ S.pane=el.dataset.dvmPane; draw(); return; }
      if((el=q('[data-dvck="full"]'))){ S.full=!S.full; el.setAttribute('aria-checked',S.full); mdRender(); return; }
      if((el=q('[data-dvm-line]'))){ const line=+el.dataset.dvmLine; S.mode='Write Markdown'; draw(); const a=$('#dvm-in'), p=MV.lineOffset(a.value,line); a.focus(); a.setSelectionRange(p,p); return; }
      if((el=q('[data-dvm]'))){ const k=el.dataset.dvm;
        if(k==='open') pickFile('.md,.markdown,.txt').then(mdOpen);
        else if(k==='paste'){ S.mode='Paste HTML'; draw(); $('#dvm-html').focus(); }
        else if(k==='use') mdUseHtml();
        else if(k==='toc') mdToc();
        return; }
      dvClick(e); };
    v.onchange=e=>{ if(e.target.dataset.dvsel==='levels') S.levels=e.target.value; };
    dvTip('Write with a live preview, outline and table of contents. Save .md, or download a web page or a printable document. Files up to 4 MiB (.md, .markdown or .txt). Links open in the browser only on ⌘-click; images are shown as labels and never loaded.');
    DV.copy=mdCopy;
    draw(); if(S.text.trim()&&!MX.data) mdRender();
    if(spec.id==='markdown_toc'){ const l=$('#dvm-toc'); l&&l.focus(); }
    intakeFile(spec).then(f=>f&&mdOpen(f));
  };
}
