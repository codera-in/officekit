/* ── Editors (Phase D2b): the Markdown editor, the Spreadsheet & Data Converter with Clean & explore, and the Clipboard &
   Snippets Studio run on the 1.0.190 code (OfficeKitEditorCode, bundled unchanged; OfficeKitClipboard) and the local API.
   Each keeps the prototype's markup; fixture mode keeps the prototype's samples. Drafts, tables, clips and snippets are
   never logged and never put in History. ── */
if(OfficeKitData.source==='real'){
  const MV=OfficeKitEditorCode.markdown, PDF=OfficeKitEditorCode.pdf, WB=OfficeKitEditorCode.data, DSL=OfficeKitDevCode.slice, DCORE=OfficeKitDevCode.core, CB=window.OfficeKitClipboard;
  const invoke=(...a)=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f(...a):Promise.reject(Error('unavailable')); };
  // #v-tool keeps its on* handlers when another tool opens; each editor's handlers act only while its own page is shown.
  const mine=(spec,fn)=>e=>st.view==='tool'&&st.spec===spec?fn(e):undefined;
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
  const MX={data:null,err:'',token:0,timer:0,conv:null,convErr:'',convSeq:0,bar:()=>{},toc:null};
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
  function mdPaint(){ MX.bar(); const o=$('#dvm-out'); if(!o) return; mdFileBar();
    if(MX.err){ o.innerHTML=MX.err===MV.MESSAGES.tooLong?`<p class="faint">${esc(MX.err)}</p>`:errLine(MX.err); return; }
    const d=S.text.trim()?MX.data:null;
    if(S.pane==='Preview'){ if(!d){ o.innerHTML='<p class="faint">The preview appears here.</p>'; return; }
      const box=document.createElement('div'); box.className='dv-md'; box.append(...MV.blockNodes(d.blocks));
      box.querySelectorAll('.ok-md-link').forEach(a=>{ a.classList.add('link'); a.title=`⌘-click to open ${a.dataset.href}`; });
      o.replaceChildren(box); }
    else if(S.pane==='HTML'){ o.innerHTML=`<p>${dvCk('full','Full page',S.full)}</p><pre class="out dv-code" id="dvm-html-out"></pre>`; $('#dvm-html-out').textContent=d?d.html:''; hydrate(o); }
    else if(st.spec&&st.spec.id==='markdown_toc'){ o.innerHTML=dvTocPane(mdHeads(),S); hydrate(o); }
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
  const mdHeads=()=>(MX.data&&S.text.trim()?MX.data.outline:[]).map(h=>({lv:h.level,t:h.text||'(untitled)',line:h.line}));
  async function mdFromHtml(){
    const r=MV.convertRequest(S.html), d=await DSL.postJson(r.path,r.body,MV.MESSAGES.invalid);
    if(typeof(d&&d.markdown)!=='string'||!d.removed) throw Error(MV.MESSAGES.invalid);
    const removed=Object.entries(d.removed).filter(([,n])=>n>0).map(([k,n])=>`${n} ${n===1?k.replace(/s$/,''):k}`);
    return {md:d.markdown,m:removed.length?`Converted. Removed ${removed.join(', ')}.`:'Converted.'};
  }
  // Pasted HTML is Markdown at once, beside it; the draft stays as it is until "Use in editor".
  async function mdConvert(){
    const seq=++MX.convSeq; MX.convErr='';
    if(!S.html.trim()){ MX.conv=null; mdConvPaint(); return; }
    try{ const c=await mdFromHtml(); if(seq!==MX.convSeq) return; MX.conv=c; }
    catch(e){ if(seq!==MX.convSeq) return; MX.conv=null; MX.convErr=e&&e.message||MV.MESSAGES.invalid; }
    mdConvPaint();
  }
  function mdConvPaint(){ const o=$('#dvm-md'); if(o) o.innerHTML=MX.convErr?errLine(MX.convErr):dvmConvOut(MX.conv); if(S.mode==='Paste HTML') MX.bar(); }
  async function mdUseHtml(){
    if(!S.html.trim()) return;
    if(!(await mdAsk('Use the converted HTML','Replace'))) return;
    try{ const c=await mdFromHtml();
      S.text=c.md; S.mode='Write Markdown'; S.pane='Preview'; S.status={m:c.m};
      mdRedraw(); }
    catch(e){ mdStatus(e&&e.message||MV.MESSAGES.invalid,true); }
  }
  async function mdToc(){
    const a=$('#dvm-in'); if(!S.text.trim()){ mdStatus(MV.MESSAGES.nothing,true); return; }
    // On its own page the list goes where the cursor was put; left at the very end, as after a paste, it goes under the title.
    const title=mdHeads().find(h=>h.lv===1), at=a?a.selectionStart||0:0, end=st.spec&&st.spec.id==='markdown_toc'&&(!a||at>=S.text.length||!at);
    try{ const r=MV.tocRequest(S.text,MV.codePointOffset(S.text,end?title?MV.lineOffset(S.text,title.line+1):0:at),LEVELS[S.levels]||'2-3'), d=await DSL.postJson(r.path,r.body,MV.MESSAGES.invalid);
      if(typeof(d&&d.markdown)!=='string') throw Error(MV.MESSAGES.invalid);
      S.text=d.markdown; const i=$('#dvm-in'); if(i) i.value=S.text; mdStatus(d.action==='updated'?'Table of contents updated.':'Table of contents inserted.'); MX.toc=[S.text,S.levels].join('\u0000'); mdRender(); }
    catch(e){ mdStatus(e&&e.message||MV.MESSAGES.invalid,true); }
  }
  const mdSaveConv=()=>MX.conv&&edSave(new Blob([MX.conv.md],{type:'text/markdown;charset=utf-8'}),'converted.md');
  async function mdSave(){
    if(!S.text){ mdStatus(MV.MESSAGES.nothing,true); return; }
    const text=S.text, name=`${MV.baseName(S.name)}.md`, o=await edSave(new Blob([text],{type:'text/markdown;charset=utf-8'}),name);
    // Saved only when a file was written or a download started; a cancelled save keeps the draft unsaved.
    if(o&&o.state!=='cancelled'){ S.name=name; S.saved=text; S.status={m:o.state==='saved'?`Saved ${o.name}.`:`Download started: ${o.name}.`}; mdFileBar(); }
  }
  function mdDownload(){
    if(!S.text.trim()){ mdStatus(MV.MESSAGES.nothing,true); return; }
    const D=S.dl; D.name=MV.baseName(S.name);
    const draw=()=>{ sheet(`<h2>Export</h2><div class="seg" role="group" aria-label="Format" style="margin:12px 0">${['HTML page','PDF'].map(x=>`<button aria-pressed="${x===D.fmt}" data-dvdl="${x}">${x}</button>`).join('')}</div>
      ${D.fmt==='PDF'?`<div class="fields two"><div class="fld"><label>Page size</label>${dvSel('page',['A4','US Letter'],D.page,'Page size')}</div><div class="fld"><label>Margins</label>${dvSel('margin',Object.keys(MARGIN),D.margin,'Margins')}</div></div><p style="margin:10px 0">${dvCk('nums','Page numbers',D.nums)} ${dvCk('toc','Table of contents',D.toc)}</p>`:''}
      <div class="fld"><label for="dvdl-name">File name</label><div class="input"><input id="dvdl-name" maxlength="200" value="${esc(D.name)}"><span class="unit">.${D.fmt==='PDF'?'pdf':'html'}</span></div></div>
      <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="dvdl-go">Download</button></div>`);
      const s=$('#sheet'); s.onclick=e=>{ const f=e.target.closest('[data-dvdl]'), c=e.target.closest('[data-dvck]'); if(f){ D.fmt=f.dataset.dvdl; draw(); } else if(c){ D[c.dataset.dvck]=!D[c.dataset.dvck]; c.setAttribute('aria-checked',D[c.dataset.dvck]); } };
      s.onchange=e=>{ const k=e.target.dataset.dvsel; if(k) D[k]=e.target.value; };
      $('#dvdl-name').oninput=e=>{ D.name=e.target.value; };
      $('#dvdl-go').onclick=async()=>{ const name=MV.baseName(D.name), title=name==='Untitled'?'':name; closeSheet(); s.onclick=null; s.onchange=null;
        // The editor is free; its PDF goes through the paid Documents to PDF route. The draft stays while they activate.
        if(D.fmt==='PDF'&&!gate('Markdown to PDF','pdf',()=>openTool('markdown_editor',true))) return;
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
    const bar=()=>{ if(!(st.view==='tool'&&st.spec===spec)) return;
      if(S.mode==='Paste HTML'){ const c=MX.conv; ownBar(MX.convErr?esc(MX.convErr):c?`${ico('check')}${esc(c.m)}`:'',[{l:'Copy Markdown',dis:!c,fn:mdCopy},{l:'Save .md',p:1,dis:!c,fn:mdSaveConv}],MX.convErr?'bad':c?'ok':''); return; }
      const b=dvmButtons(spec,S,mdHeads(),MX.toc===[S.text,S.levels].join('\u0000'),{copy:mdCopy,download:mdDownload,save:mdSave,toc:mdToc});
      ownBar(S.status?esc(S.status.m):'Not saved yet',b,S.status?(S.status.bad?'bad':'ok'):''); };
    MX.bar=bar;
    const draw=()=>{
      const empty=!S.text&&S.mode==='Write Markdown';
      v.innerHTML=`<div class="tool dv-wide">${dvStrip('Markdown')}<div class="dv-panes">
        <div class="card dv-pane"><div class="dv-ph" ${S.mode==='Paste HTML'?'hidden':'id="dvm-fbar"'}></div><div class="dv-ph"><div class="seg" role="group" aria-label="Input">${['Write Markdown','Paste HTML'].map(x=>`<button aria-pressed="${x===S.mode}" data-dvm-mode="${x}">${x}</button>`).join('')}</div></div>
          ${S.mode==='Paste HTML'?`<textarea class="ta dv-code dv-tall" id="dvm-html" placeholder="Paste HTML here" aria-label="HTML to convert" spellcheck="false">${esc(S.html)}</textarea><p class="dv-foot"><a class="link acc" data-dvm="use">Use in editor</a><span class="faint">Scripts, styles, forms, comments and other active content are removed.</span></p>`
          :`<div class="dv-edwrap"><textarea class="ta dv-tall dv-mded" id="dvm-in" aria-label="Markdown" spellcheck="true">${esc(S.text)}</textarea>${empty?`<div class="dv-mdempty"><b>Start typing, or drop a .md or .txt file</b><span><a class="link" data-dvm="open">Open file…</a> · <a class="link" data-dvm="paste">Paste HTML to convert</a></span></div>`:''}</div>`}</div>
        ${S.mode==='Paste HTML'?dvmConvPane:`<div class="card dv-pane"><div class="ttabs dv-sub" role="tablist">${['Preview','HTML','Outline'].map(x=>`<button role="tab" aria-selected="${x===S.pane}" data-dvm-pane="${x}">${x}</button>`).join('')}</div><div id="dvm-out" class="dv-mdout"></div></div>`}</div>
        ${S.mode==='Paste HTML'?'':'<p class="dv-foot faint">⌘B bold · ⌘I italic · ⌘K link · ⌘⇧7 numbered list · ⌘⇧8 bulleted list · drafts stay in memory; quitting with changes asks first.</p>'}</div>`;
      hydrate(v); if(S.mode==='Paste HTML') mdConvPaint(); else mdPaint(); bar();
      const i=$('#dvm-in'); if(i){ i.oninput=()=>{ const was=!S.text; S.text=i.value; S.status=null; if(was!==!S.text){ draw(); const n=$('#dvm-in'); n.focus(); n.setSelectionRange(n.value.length,n.value.length); } mdSchedule(); }; i.onkeydown=mdKeys; }
      const w=$('.dv-edwrap',v); if(w){ w.ondragover=e=>e.preventDefault(); w.ondrop=e=>{ e.preventDefault(); e.stopPropagation(); mdOpen(e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0]); }; }
      const h=$('#dvm-html'); if(h){ h.oninput=()=>{ S.html=h.value; clearTimeout(MX.convTimer); MX.convTimer=setTimeout(mdConvert,250); }; if(S.html.trim()&&!MX.conv) mdConvert(); }
    };
    function mdCopy(){ if(S.mode==='Paste HTML'){ if(MX.conv) edCopy(MX.conv.md,'Markdown copied.'); return; } const text=S.pane==='HTML'?(MX.data&&S.text.trim()?MX.data.html:''):S.text; if(!text){ mdStatus(MV.MESSAGES.nothing,true); return; } edCopy(text,S.pane==='HTML'?'HTML copied.':'Markdown copied.'); }
    v.onclick=mine(spec,e=>{ const q=s=>e.target.closest(s); let el;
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
      dvClick(e); });
    v.onchange=mine(spec,e=>{ if(e.target.dataset.dvsel==='levels'){ S.levels=e.target.value; mdPaint(); } });
    dvTip('Write with a live preview, outline and table of contents. Save .md, or download a web page or a printable document. Files up to 4 MB (.md, .markdown or .txt). Links open in the browser only on ⌘-click; images are shown as labels and never loaded.');
    DV.copy=mdCopy;
    draw(); if(S.text.trim()&&!MX.data) mdRender();
    intakeFile(spec).then(f=>f&&mdOpen(f));
  };

  /* ── Spreadsheet & Data Converter: /api/convert/data (+ /sheets); Clean & explore: /api/data-tables ── */
  const FROM=[['auto','Detect'],['csv','CSV'],['tsv','TSV'],['json','JSON'],['yaml','YAML'],['xlsx','Excel'],['xls','Excel 97–2004']];
  const TO=[['json','JSON'],['csv','CSV'],['tsv','TSV'],['xlsx','Excel'],['yaml','YAML'],['html','HTML'],['sql','SQL']];
  const label=(list,k)=>(list.find(x=>x[0]===k)||[k,k])[1], key=(list,l)=>(list.find(x=>x[1]===l)||[l])[0];
  const DX={mode:'Convert',file:null,sheets:[],sheet:'',from:'auto',to:'json',text:'',seq:0,blob:null,out:'',preview:null,err:'',busy:false,detected:'',nulls:false,marker:'\\N'};
  const EX={source:null,srcKey:null,table:null,steps:[],filter:[],sort:null,highlight:'none',duplicateKeys:null,rules:[],view:null,profile:null,ruleResult:null,
    chart:{kind:'bar',groupBy:'',agg:'count',column:'',format:'png'},chartResult:null,form:null,menu:null,error:'',seq:0,uploading:null,savedRules:false,tab:'table',status:'',ruleForm:null,rerr:'',to:'csv'};
  const dcLive=()=>st.view==='tool'&&st.spec&&st.spec.custom==='dataconv';
  const extOf=name=>{ const e=String(name).split('.').pop().toLowerCase(); return e==='yml'?'yaml':e==='tab'?'tsv':e==='txt'?'csv':e; };
  function dataSource(){
    if(DX.file) return {blob:DX.file,name:DX.file.name,ext:extOf(DX.file.name),key:DX.file};
    if(!DX.text.trim()) return null;
    const ext=DX.from==='auto'?DCORE.detectDataFormat(DX.text):DX.from;
    return {blob:new Blob([DX.text],{type:'text/plain'}),name:`pasted.${ext}`,ext,key:`${ext}\u0000${DX.text}`};
  }
  // The target cannot be the source's own format (syncDataMenus).
  const targetFor=src=>{ if(DX.mode==='Convert'&&src&&DX.to===src.ext) DX.to=TO.find(x=>x[0]!==src.ext)[0]; return DX.to; };
  // 1.0.190's null marker (legacy/index.html 13089–13116): with the box ticked, nulls are written as the marker while
  // empty text stays empty. It is sent for a CSV or TSV source or output; a marker the old page refused is refused in
  // its words before any request. {token} ('' sends none) or {error}.
  const nullToken=(on,marker,ext,target)=>{ if(!on) return {token:''}; const lead=String(marker).trimStart().replace(/^\p{Cf}+/u,'');
    if(!marker||marker.length>64||/[\u0000-\u001f\u007f]/.test(marker)) return {error:'Enter a non-empty null marker of at most 64 characters, without line breaks or control characters.'};
    if(/^[=+\-@]/u.test(lead)&&lead!=='-') return {error:'Choose a null marker that does not begin with =, +, -, or @, even after whitespace.'};
    return {token:['csv','tsv'].includes(ext)||['csv','tsv'].includes(target)?marker:''}; };
  async function convertBlob(src,target){
    const body=new FormData(), nulls=nullToken(DX.nulls,DX.marker,src.ext,target); if(nulls.error) throw Error(nulls.error);
    body.append('target_format',target);
    if(src.ext==='xlsx') body.append('sheet_name',DX.sheet);
    if(nulls.token) body.append('null_token',nulls.token);
    body.append('file',src.blob,src.name);
    let r; try{ r=await window.fetch(OfficeKitApi.url('/api/convert/data'),{method:'POST',body}); }catch(_){ throw Error(WB.MESSAGES.network); }
    if(!r.ok){ let d=''; try{ d=(await r.json()).detail; }catch(_){ } throw Error(typeof d==='string'&&d?d:'This data could not be converted.'); }
    return r.blob();
  }
  // 1.0.190 loadXlsxSheetNames: a list is used only when every name is usable; a lookup that fails is said on the page
  // with Retry, and the workbook is not converted meanwhile (it would be the first worksheet, without a word).
  const SHEET_FAIL='Could not read worksheet names. Retry or select the workbook again.';
  const sheetNames=d=>{ const s=d&&d.sheets; return Array.isArray(s)&&s.length>=1&&s.length<=256&&new Set(s).size===s.length
    &&s.every(n=>typeof n==='string'&&n&&n.length<=128&&!/[\u0000-\u001f\u007f]/.test(n))?[...s]:null; };
  async function loadSheets(file){
    DX.sheets=[]; DX.sheet=''; DX.sheetErr=''; DX.sheetBug=false;
    if(!/\.xlsx$/i.test(file.name)) return;
    let status=-1, names=null;
    try{ const body=new FormData(); body.append('file',file,file.name);
      const r=await window.fetch(OfficeKitApi.url('/api/convert/data/sheets'),{method:'POST',body}); status=r.status;
      names=r.ok?sheetNames(await r.json().catch(()=>null)):null; }catch(_){ /* said below */ }
    if(DX.file!==file) return;
    if(names){ DX.sheets=names; DX.sheet=names[0]; }
    // A workbook the local API refuses (4xx) is the person's to replace; any other failure is the app's and can be reported.
    else{ DX.sheetErr=SHEET_FAIL; DX.sheetBug=!(status>=400&&status<500); }
  }
  const previewOf=(target,output,note='')=>{
    if(['csv','tsv'].includes(target)){ const p=DCORE.parseDelimited(output,target==='tsv'?'\t':','); return {kind:'table',rows:p.rows,truncated:p.truncated,note}; }
    return {kind:'text',text:output.length>DCORE.PREVIEW_LIMIT_CHARS?`${output.slice(0,DCORE.PREVIEW_LIMIT_CHARS)}\n…`:output,note};
  };
  async function runConvert(){
    const seq=++DX.seq, src=dataSource(); DX.blob=null; DX.out=''; DX.preview=null; DX.err='';
    if(!src){ DX.detected=''; DX.busy=false; dcPaint(); return; }
    const target=targetFor(src);
    DX.detected=DX.file?`${src.ext.toUpperCase()} file`:`${src.ext.toUpperCase()}${DX.from==='auto'?' detected':''}`;
    if(DX.file&&DX.sheetErr){ DX.busy=false; dcPaint(); return; }
    if(src.blob.size>DCORE.MAX_TEXT_BYTES*64){ DX.err='That file is larger than 64 MB.'; DX.busy=false; dcPaint(); return; }
    DX.busy=true; dcPaint();
    try{
      const blob=await convertBlob(src,target); if(seq!==DX.seq) return;
      if(target==='xlsx'){ const csv=await (await convertBlob(src,'csv')).text(); if(seq!==DX.seq) return; DX.preview=previewOf('csv',csv,`Excel workbook · ${blob.size.toLocaleString()} bytes. The table it holds:`); }
      else { DX.out=await blob.text(); if(seq!==DX.seq) return; DX.preview=previewOf(target,DX.out); }
      DX.blob=blob;
    }catch(e){ if(seq!==DX.seq) return; DX.err=e&&e.message||'This data could not be converted.'; }
    DX.busy=false; dcPaint();
  }
  const dcBase=()=>DX.file?(DX.file.name.replace(/\.[^.]+$/,'')||'converted'):'converted';
  async function useDataFile(file){
    if(!file) return;
    DX.file=file; DX.sheetErr=''; const ext=extOf(file.name); DX.from=FROM.some(x=>x[0]===ext)?ext:'auto';
    await loadSheets(file); dcChanged();
  }
  const dcPick=()=>pickFile('.csv,.tsv,.tab,.txt,.xlsx,.xls,.json,.yaml,.yml').then(useDataFile);
  // Convert runs on every change; Clean & explore opens the same source as a table.
  const dcChanged=()=>{ if(DX.mode==='Clean & explore') exSourceChanged(dataSource()); else runConvert(); if(dcLive()) dcDraw(); };
  const tableHtml=(rows,head)=>`<div class="dv-tablewrap"><table class="tb">${head?`<thead><tr>${rows[0].map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead>`:''}<tbody>${rows.slice(head?1:0).map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  function dcPaint(){
    if(!dcLive()||DX.mode!=='Convert') return;
    const p=$('#dc-prev'), d=$('#dc-det'), b=$('#dc-badge'), ok=!!DX.blob, has=DX.text.trim()||DX.file;
    if(d) d.textContent=DX.detected;
    if(b) b.innerHTML=!has?'':DX.busy?'<span class="faint">Converting…</span>':ok?`<span class="chip-ok">${esc(label(TO,DX.to))}</span>`:DX.err?'<span class="dv-bad">✕ Not converted</span>':'';
    if(p){ const v=DX.preview;
      p.innerHTML=DX.err?errLine(DX.err):!v?'<p class="faint">The converted result appears here.</p>':`${v.note?`<p class="muted dv-hint">${esc(v.note)}</p>`:''}${v.kind==='table'?`${v.rows.length?tableHtml(v.rows,true):''}${v.truncated?`<p class="faint dv-hint">Showing the first ${DCORE.PREVIEW_ROWS} rows. Download for the rest.</p>`:''}`:'<pre class="out dv-code dv-out"></pre>'}`;
      const pre=$('pre',p); if(pre&&v&&v.kind==='text') pre.textContent=v.text; }
    const sel=$('[data-dcsel="to"]'), src=dataSource(); if(sel){ [...sel.options].forEach((o,i)=>{ o.disabled=!!src&&TO[i][0]===src.ext; }); sel.value=label(TO,DX.to); }
    ownBar(!has?'Paste a table or choose a file':DX.busy?'':ok?`${ico('check')}Converted as you type`:DX.err?'✕ Check the input and the From menu':DX.file&&DX.sheetErr?'✕ The worksheet names could not be read':'',
      [{l:'Copy',dis:!DX.out||DX.to==='xlsx',kc:['⌘','↩'],fn:dcCopy},{l:`Download .${DX.to}`,p:1,dis:!ok,fn:()=>edSave(DX.blob,`${dcBase()}.${DX.to}`)}],ok?'ok':DX.err||(DX.file&&DX.sheetErr)?'bad':'');
  }
  function dcCopy(){ if(DX.mode==='Clean & explore') return exCopy(); if(DX.out&&DX.to!=='xlsx') edCopy(DX.out,'Copied.'); }
  function dcTop(){
    const src=dataSource(), CE=DX.mode==='Clean & explore';
    return `<div class="dv-ph dc-top"><div class="seg" role="group" aria-label="Mode">${['Convert','Clean & explore'].map(x=>`<button aria-pressed="${x===DX.mode}" data-dc-mode="${x}">${x}</button>`).join('')}</div>${CE?'':`
      <label class="dv-inl">From <div class="input sel dv-sel"><select data-dcsel="from" aria-label="From">${FROM.map(([k,l])=>`<option ${k===DX.from?'selected':''} ${(k==='xlsx'||k==='xls')&&!DX.file?'disabled':''}>${l}</option>`).join('')}</select></div></label>
      <label class="dv-inl">To <div class="input sel dv-sel"><select data-dcsel="to" aria-label="To">${TO.map(([k,l])=>`<option ${k===DX.to?'selected':''} ${src&&k===src.ext?'disabled':''}>${l}</option>`).join('')}</select></div></label>
      ${dvCk('nulls','Keep null values distinct from empty text',DX.nulls)}${DX.nulls?`<label class="dv-inl">Null marker for CSV/TSV <div class="input dv-sel"><input id="dc-null" class="mono" value="${esc(DX.marker)}" maxlength="64" autocomplete="off" spellcheck="false"></div></label>`:''}`}</div>`;
  }
  let dcView=null;
  function dcDraw(){
    const v=dcView; if(!v||!dcLive()) return;
    if(DX.mode==='Clean & explore'){ exDraw(v); return; }
    const src=dataSource(); if(src) targetFor(src);
    const input=DX.file?`<div class="frow dc-file"><span class="ftype xls">${esc(extOf(DX.file.name).toUpperCase())}</span><div class="fn"><b>${esc(DX.file.name)}</b><span>${dvFmt(DX.file.size)} bytes</span></div><a class="link" data-dc="paste">Paste text instead</a></div>
        ${DX.sheetErr?`<div class="errline dc-sheeterr" role="${DX.sheetBug?'alert':'status'}">${ico('info')}<span>${esc(DX.sheetErr)} <a class="link acc" data-dc="sheets">Retry</a></span></div>`:''}
        ${DX.sheets.length>1?`<div class="fld" style="margin-top:10px"><label>Worksheet</label>${dvSel('sheet',DX.sheets,DX.sheet,'Worksheet','data-dcsel="sheet"')}</div>`:''}`
      :`<textarea class="ta dv-code dv-tall" id="dc-in" wrap="off" maxlength="1048576" spellcheck="false" placeholder="Paste CSV, TSV, JSON or YAML, or drop a file here">${esc(DX.text)}</textarea>`;
    v.innerHTML=`<div class="tool dv-wide">${dcTop()}<div class="dv-panes"><div class="card dv-pane" id="dc-inpane"><div class="dv-ph"><b>Input</b><span class="faint" id="dc-det">${esc(DX.detected)}</span><a class="link" data-dc="choose">Choose file…</a></div>${input}</div>
      <div class="card dv-pane"><div class="dv-ph"><b>Preview</b><span class="dv-badge" id="dc-badge"></span></div><div id="dc-prev"></div></div></div></div>`;
    hydrate(v); dcPaint(); DV.copy=dcCopy;
    const i=$('#dc-in'); if(i){ let tm; i.oninput=()=>{ DX.text=i.value; clearTimeout(tm); tm=setTimeout(runConvert,DCORE.LIVE_DEBOUNCE_MS); }; }
    const nm=$('#dc-null'); if(nm){ let tm; nm.oninput=()=>{ DX.marker=nm.value; clearTimeout(tm); tm=setTimeout(runConvert,DCORE.LIVE_DEBOUNCE_MS); }; }
    dcTipFor();
  }
  const dcTipFor=()=>dvTip(DX.mode==='Convert'?'Converts on this Mac as you paste or choose a file. Your original file is unchanged and nothing is saved until you download. Reads CSV, TSV, Excel, JSON and YAML. Writes CSV, TSV, Excel, JSON, YAML, HTML and SQL. ⌘↵ copies, ⌘O opens a file. Files up to 64 MB, pasted text up to 1 MB; tables up to 50,000 rows, 256 columns and 250,000 cells. Clean & explore keeps the table in memory only while OfficeKit is open.'
    :'Clean & explore: see every row, fix columns with steps you can undo, then export. The original file never changes. At most 3 open tables are kept in memory, each dropped after 30 minutes idle; nothing is written to disk.');

  /* Clean & explore: the file is uploaded once; every view, profile, rule check, chart and export sends the steps. */
  async function exSend(path,init,binary){
    let r; try{ r=await window.fetch(OfficeKitApi.url(path),init); }catch(_){ return {ok:false,status:0,detail:WB.MESSAGES.network,code:'network'}; }
    if(!r.ok){ let b=null; try{ b=await r.json(); }catch(_){ } return {ok:false,status:r.status,detail:b&&typeof b.detail==='string'?b.detail:'',code:b&&typeof b.code==='string'?b.code:''}; }
    if(r.status===204) return {ok:true,status:204};
    try{ return binary?{ok:true,status:r.status,blob:await r.blob()}:{ok:true,status:r.status,data:await r.json()}; }
    catch(_){ return {ok:false,status:r.status,detail:WB.MESSAGES.invalidResponse,code:'invalid_response'}; }
  }
  const exError=m=>{ EX.error=m||''; if(m) EX.status=''; };
  async function exUpload(){
    const src=EX.source; if(!src) return false; if(EX.uploading) return EX.uploading;
    const run=(async()=>{ const body=new FormData(); body.append('file',src.blob,src.name); if(src.ext==='xlsx'&&DX.sheet) body.append('sheet_name',DX.sheet);
      const r=await exSend(WB.PATHS.tables,{method:'POST',body}); if(EX.source!==src) return false;
      if(!r.ok){ exError(r.detail||'This file could not be opened as a table.'); return false; }
      const t=r.data; if(!t||typeof t.id!=='string'||!Array.isArray(t.columns)){ exError(WB.MESSAGES.invalidResponse); return false; }
      EX.table=t; return true; })();
    EX.uploading=run; try{ return await run; }finally{ EX.uploading=null; }
  }
  const exCall=(suffix,body,binary)=>WB.withReupload(()=>EX.table?exSend(`${WB.PATHS.tables}/${EX.table.id}${suffix}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)},binary):Promise.resolve({ok:false,status:404,code:'table_expired'}),exUpload);
  function exForget(){ const old=EX.table; EX.table=null; if(old) exSend(`${WB.PATHS.tables}/${old.id}`,{method:'DELETE'}).catch(()=>{}); }
  const exRedraw=()=>{ if(dcLive()&&DX.mode==='Clean & explore') exDraw(dcView); };
  async function exSourceChanged(src){
    const k=src?[src.key,DX.sheet]:null;
    if(EX.table&&src&&EX.srcKey&&EX.srcKey[0]===k[0]&&EX.srcKey[1]===k[1]){ exRefresh(); return; }
    exForget(); Object.assign(EX,{source:src,srcKey:k,steps:[],filter:[],sort:null,duplicateKeys:null,view:null,profile:null,ruleResult:null,chartResult:null,form:null,menu:null,error:''});
    if(src) EX.to=src.ext==='xls'?'xlsx':TO.some(x=>x[0]===src.ext)?src.ext:'csv'; // a cleaned table goes back into the kind of file it came from
    if(!src){ EX.status='Choose or drop a file to clean and explore it.'; exRedraw(); return; }
    EX.status='Opening the table…'; exRedraw();
    const ok=await exUpload(); if(!ok||EX.source!==src){ exRedraw(); return; }
    let store=null; try{ store=window.localStorage; }catch(_){ }
    EX.rules=WB.loadSavedRules(store,EX.table.columns); EX.savedRules=EX.rules.length>0;
    const num=EX.table.columns.find(c=>c.type==='number');
    const by=['text','date'].map(k=>EX.table.columns.find(c=>c.type===k)).find(Boolean)||EX.table.columns[0]||{}; // a name to compare and a number to add up, when the table has them
    EX.chart={...EX.chart,groupBy:by.name||'',column:num?num.name:'',agg:num?'sum':'count'};
    EX.status=EX.savedRules?'Opened. Your saved rules for these columns are applied.':'Opened. The original file is never changed.';
    exRedraw(); exRefresh();
  }
  function exRefresh(){ if(!EX.table||DX.mode!=='Clean & explore') return;
    if(EX.tab==='table') return exLoadView(EX.view?EX.view.offset:0);
    if(EX.tab==='profile') return exLoad('/profiles',{steps:EX.steps},d=>{ EX.profile=d; });
    if(EX.tab==='rules'){ if(!EX.rules.length){ EX.ruleResult=null; exRedraw(); return; } return exLoad('/rule-checks',{steps:EX.steps,rules:EX.rules},d=>{ EX.ruleResult=d; }); }
    if(!EX.chart.groupBy||(EX.chart.agg!=='count'&&!EX.chart.column)){ EX.chartResult=null; exRedraw(); return; }
    return exLoad('/charts',WB.chartRequest(EX),d=>{ EX.chartResult=d; },true);
  }
  // One tab's request; only the latest answer is kept; a failure shows the API's message.
  async function exLoad(path,body,apply,clearOnError){
    const seq=++EX.seq, r=await exCall(path,body); if(seq!==EX.seq) return;
    if(!r.ok){ if(clearOnError) apply(null); exError(r.detail||WB.MESSAGES.invalidResponse); exRedraw(); return; }
    exError(''); apply(r.data); exRedraw();
  }
  const exLoadView=(offset=0)=>exLoad('/views',WB.viewRequest(EX,offset),d=>{ EX.view=d; });
  const exColumns=()=>EX.view&&EX.view.columns||EX.table&&EX.table.columns||[];
  function exAddStep(step){
    if(EX.steps.length>=WB.LIMITS.maxSteps){ exError(WB.MESSAGES.tooManySteps); exRedraw(); return; }
    EX.steps=[...EX.steps,step]; EX.form=null; EX.menu=null; EX.view=null; exRefresh();
  }
  function exDedupe(n){ const keys=EX.duplicateKeys; EX.highlight='none'; EX.status=`Removed ${dvFmt(n)} duplicate row${n===1?'':'s'}. The original file is unchanged.`; exAddStep(Array.isArray(keys)?{op:'dedupe',keys:[...keys]}:{op:'dedupe'}); }
  const exBase=()=>((EX.table&&EX.table.name)||'table').replace(/\.[^.]+$/,'')||'table';
  async function exExport(){ const r=await exCall('/exports',WB.exportRequest(EX,EX.to),true); if(!r.ok){ exError(r.detail||WB.MESSAGES.invalidResponse); exRedraw(); return null; } return r.blob; }
  const totalRows=()=>EX.view?EX.view.total_rows:EX.table?EX.table.row_count:0;
  async function exCopy(){
    if(EX.tab==='table'){ if(!WB.TEXT_TARGETS.includes(EX.to)) return; const b=await exExport(); if(b) edCopy(await b.text(),'Table copied.'); }
    else if(EX.tab==='profile'&&EX.profile) edCopy(WB.toDelimited(WB.profileRows(EX.profile,totalRows()),'\t'),'Profile copied.');
    else if(EX.tab==='rules'&&EX.ruleResult) edCopy(WB.toDelimited(WB.rulesReportRows(EX.rules,EX.ruleResult),'\t'),'Report copied.');
    else if(EX.tab==='chart'&&EX.chartResult){ try{ if(!window.ClipboardItem||!navigator.clipboard||!navigator.clipboard.write) throw Error('Copying images is not available here. Use Download chart.');
      await navigator.clipboard.write([new ClipboardItem({'image/png':chartPng()})]); toast('Copied'); say('Chart copied as an image.','ok'); }catch(e){ say(e&&e.message||'Copy failed.','bad'); } }
  }
  async function exDownload(){
    if(EX.tab==='table'){ const b=await exExport(); if(b) edSave(b,`${exBase()}.${EX.to}`); }
    else if(EX.tab==='profile'&&EX.profile) edSave(new Blob([WB.toDelimited(WB.profileRows(EX.profile,totalRows()))],{type:'text/csv'}),`${exBase()}-profile.csv`);
    else if(EX.tab==='rules'&&EX.ruleResult) edSave(new Blob([WB.toDelimited(WB.rulesReportRows(EX.rules,EX.ruleResult))],{type:'text/csv'}),`${exBase()}-rules.csv`);
    else if(EX.tab==='chart'&&EX.chartResult){ try{ edSave(EX.chart.format==='svg'?new Blob([chartSvg(true)],{type:'image/svg+xml'}):await chartPng(),`${exBase()}-chart.${EX.chart.format}`); }catch(e){ say(e&&e.message||'The chart could not be saved.','bad'); } }
  }
  // The chart (1.0.190 geometry); the saved file uses its fixed colors on a white background.
  const chartNum=n=>n.toLocaleString('en-US',Math.abs(n)>=1e6?{notation:'compact',maximumFractionDigits:2}:{maximumFractionDigits:Math.abs(n)<1?6:2});
  const CHART_COLORS={bar:'#2563eb',text:'#475569',axis:'#cbd5e1',background:'#ffffff'};
  function chartSvg(forFile){
    const r=EX.chartResult, g=WB.chartGeometry(r.series,EX.chart.kind), c=forFile?CHART_COLORS:{bar:'var(--chart)',text:'var(--ink-3)',axis:'var(--line)'}, f=n=>n.toFixed(1);
    const text=(x,y,s,anchor,extra='')=>`<text x="${f(x)}" y="${f(y)}" text-anchor="${anchor}" fill="${c.text}" font-size="12" font-family="sans-serif"${extra}>${esc(s)}</text>`;
    const tip=it=>`<title>${esc(`${it.label}: ${chartNum(it.value)}`)}</title>`;
    const marks=EX.chart.kind==='bar'?g.items.map(it=>`<rect x="${f(it.x)}" y="${f(it.y)}" width="${f(it.w)}" height="${f(Math.max(.5,it.h))}" fill="${c.bar}" rx="${forFile?0:3}">${tip(it)}</rect>`).join('')
      :`<polyline points="${g.line}" fill="none" stroke="${c.bar}" stroke-width="2"/>${g.items.map(it=>`<circle cx="${f(it.cx)}" cy="${f(it.value>=0?it.y:it.y+it.h)}" r="3" fill="${c.bar}">${tip(it)}</circle>`).join('')}`;
    const y0=g.height-g.pad.bottom+16, name=it=>it.label.length>14?`${it.label.slice(0,13)}…`:it.label;
    const flat=Math.max(0,...g.items.map(it=>name(it).length))*7+8<=(g.width-g.pad.left-g.pad.right)/(g.items.length||1); // names slant only when they would touch
    return `<svg ${forFile?`xmlns="http://www.w3.org/2000/svg" width="${g.width}" height="${g.height}"`:'class="dv-chart" id="dc-chart"'} viewBox="0 0 ${g.width} ${g.height}" role="img" aria-label="${EX.chart.kind==='bar'?'Bar':'Line'} chart of ${r.series.length} groups">${forFile?`<rect width="${g.width}" height="${g.height}" fill="${c.background}"/>`:''}
      ${g.ticks.map(t=>`<line x1="${g.pad.left}" x2="${g.width-g.pad.right}" y1="${f(t.y)}" y2="${f(t.y)}" stroke="${c.axis}"/>${text(g.pad.left-6,t.y+4,chartNum(t.value),'end')}`).join('')}${marks}
      ${g.items.map(it=>flat?text(it.cx,y0+4,name(it),'middle'):text(it.cx,y0,name(it),'end',` transform="rotate(-30 ${f(it.cx)} ${f(y0)})"`)).join('')}</svg>`;
  }
  function chartPng(){
    const url=URL.createObjectURL(new Blob([chartSvg(true)],{type:'image/svg+xml'}));
    return new Promise((res,rej)=>{ const img=new Image();
      img.onload=()=>{ const cv=document.createElement('canvas'); cv.width=img.width*2; cv.height=img.height*2; const cx=cv.getContext('2d'); cx.scale(2,2); cx.drawImage(img,0,0); URL.revokeObjectURL(url);
        cv.toBlob(b=>b?res(b):rej(Error('The chart could not be drawn.')),'image/png'); };
      img.onerror=()=>{ URL.revokeObjectURL(url); rej(Error('The chart could not be drawn.')); }; img.src=url; });
  }
  const MENU=[['sortA','Sort A→Z'],['sortZ','Sort Z→A'],['split','Split…'],['merge','Merge with…'],['trim','Trim spaces'],['case','Change case…'],['fill_blanks','Fill blanks…'],['replace','Find & replace…'],['change_type','Change type…'],['rename','Rename…'],['delete','Delete column']];
  const AT=[['first_space','At the first space'],['every_space','At every space'],['comma','At commas'],['text','At this text…']], CASES=[['upper','UPPER CASE'],['lower','lower case'],['title','Title Case']];
  const FILL=[['value','With a value'],['previous','From the row above'],['next','From the row below']], TYPES=[['number','Number'],['date','Date'],['text','Text']], ORDER=[['auto','Dates read as day/month'],['mdy','Dates read as month/day'],['ymd','Only year-month-day dates']];
  const RULES=Object.entries(WB.RULE_KINDS), AGG=[['count','Count of rows'],['sum','Sum of'],['mean','Average of']];
  function exForm(){
    const F=EX.form, c=F.column, inp=(id,ph,max)=>`<div class="input"><input data-dcf="${id}" value="${esc(F[id]??'')}" ${max?`maxlength="${max}"`:''} placeholder="${esc(ph||'')}" spellcheck="false" autocomplete="off"></div>`;
    const titles={split:'Split',merge:'Merge',case:'Change case of',fill_blanks:'Fill blanks in',replace:'Find & replace in',change_type:'Change type of',rename:'Rename'};
    let body='';
    if(F.kind==='split'){ const parts=String(F.into).split(',').map(x=>x.trim()).filter(Boolean).length||2, ci=exColumns().findIndex(x=>x.name===c);
      const samples=EX.view&&ci>=0?EX.view.rows.map(r=>r[ci]).filter(x=>x!==null&&String(x).trim()!=='').slice(0,3):[];
      body=`<div class="fields two"><div class="fld"><label>Split at</label>${dvSel('at',AT.map(x=>x[1]),label(AT,F.at),'Split at','data-dcs="at"')}</div>${F.at==='text'?`<div class="fld"><label>Text</label>${inp('text','',64)}</div>`:''}<div class="fld"><label>New columns (comma-separated)</label>${inp('into','')}</div></div>
        <p class="faint dv-hint">Preview: ${esc(samples.map(x=>WB.splitPreview(x,F.at,F.text,parts).map(p=>`“${p}”`).join(' | ')).join('   ·   ')||'No sample values on this page.')}</p>`; }
    else if(F.kind==='merge') body=`<p class="faint dv-hint">Choose 1 to 4 columns to merge with this one.</p><div class="dv-opts dv-flat">${exColumns().filter(x=>x.name!==c).map(x=>dvCk('m:'+x.name,x.name,F.with.includes(x.name))).join('')}</div><div class="fields two"><div class="fld"><label>Separator</label>${inp('separator','',8)}</div><div class="fld"><label>New column</label>${inp('into','',256)}</div></div>`;
    else if(F.kind==='case') body=`<div class="fld"><label>Case</label>${dvSel('style',CASES.map(x=>x[1]),label(CASES,F.style),'Case','data-dcs="style"')}</div>`;
    else if(F.kind==='fill_blanks') body=`<div class="fields two"><div class="fld"><label>Fill with</label>${dvSel('with',FILL.map(x=>x[1]),label(FILL,F.with),'Fill with','data-dcs="with"')}</div>${F.with==='value'?`<div class="fld"><label>Value</label>${inp('value','',4096)}</div>`:''}</div>`;
    else if(F.kind==='replace') body=`<div class="fields two"><div class="fld"><label>Find</label>${inp('find','',4096)}</div><div class="fld"><label>Replace with ($1 for groups)</label>${inp('replace','',4096)}</div></div><p>${dvCk('pattern','Pattern',F.pattern)}</p>`;
    else if(F.kind==='change_type') body=`<div class="fields two"><div class="fld"><label>Type</label>${dvSel('to',TYPES.map(x=>x[1]),label(TYPES,F.to),'Type','data-dcs="to"')}</div>${F.to==='date'?`<div class="fld"><label>Order</label>${dvSel('date_format',ORDER.map(x=>x[1]),label(ORDER,F.date_format),'Date order','data-dcs="date_format"')}</div>`:''}</div><p class="faint dv-hint">Cells that cannot be read keep their text and are counted.</p>`;
    else body=`<div class="fld"><label>New name</label>${inp('to','',256)}</div>`;
    return `<div class="card dv-cform"><h2>${esc(`${titles[F.kind]} “${c}”`)}</h2>${body}${errLine(F.err)}<p class="dv-foot"><a class="link acc" data-dc="addstep">Add step</a><a class="link" data-dc="cancel">Cancel</a></p></div>`;
  }
  // The form's step, in 1.0.190's shape, or its message.
  function exFormStep(){
    const F=EX.form, column=F.column, names=exColumns().map(x=>x.name);
    if(F.kind==='split'){ const parts=String(F.into).split(',').map(x=>x.trim()).filter(Boolean);
      if(parts.length<2||parts.length>10) return 'Name 2 to 10 new columns.'; if(F.at==='first_space'&&parts.length!==2) return 'Splitting at the first space makes 2 columns.'; if(F.at==='text'&&!F.text) return 'Enter the text to split at.';
      return {op:'split',column,at:F.at,...(F.at==='text'?{text:F.text}:{}),into:parts}; }
    if(F.kind==='merge'){ if(F.with.length<1||F.with.length>4) return 'Choose 1 to 4 columns to merge with this one.'; if(!String(F.into).trim()) return 'Name the merged column.';
      return {op:'merge',columns:[column,...F.with],separator:F.separator,into:String(F.into).trim()}; }
    if(F.kind==='case') return {op:'case',column,style:F.style};
    if(F.kind==='fill_blanks') return F.with==='value'?{op:'fill_blanks',column,with:'value',value:F.value}:{op:'fill_blanks',column,with:F.with};
    if(F.kind==='replace'){ if(!F.find) return 'Enter the text to find.'; return {op:'replace',column,find:F.find,replace:F.replace,pattern:!!F.pattern}; }
    if(F.kind==='change_type') return F.to==='date'?{op:'change_type',column,to:'date',date_format:F.date_format}:{op:'change_type',column,to:F.to};
    const name=String(F.to).trim(); if(!name) return 'Enter a name.'; if(name!==column&&names.includes(name)) return 'Another column already has that name.';
    return {op:'rename',column,to:name};
  }
  function exDraw(v){
    if(!v) return;
    const top=dcTop(); dcTipFor(); DV.copy=dcCopy;
    if(!EX.table){
      v.innerHTML=`<div class="tool dv-wide">${top}<div class="drop" data-dc="choose"><span class="di">${ico('drop')}</span><div><b>Choose or drop a file to clean and explore it.</b><span>CSV, TSV, Excel, JSON or YAML · the original file is never changed</span></div><button class="btn" data-dc="choose">${ico('plus')}Choose file…</button></div>${errLine(EX.error)}</div>`;
      hydrate(v); ownBar(esc(EX.error||EX.status||'Choose or drop a file to clean and explore it.'),[],EX.error?'bad':''); return; }
    const V=EX.view, cols=exColumns(), total=totalRows(), shown=V?V.matching_rows:total, ext=EX.to;
    const head=`<div class="dv-ph dc-wbhead"><b>${esc(EX.table.name||'Pasted table')}</b><span class="faint">${dvFmt(total)} rows · ${cols.length} columns${V&&shown!==total?` · ${dvFmt(shown)} shown`:''}</span><a class="link" data-dc="choose">Choose another file…</a></div>
      <div class="ttabs dv-sub" role="tablist">${WB.TABS.map(x=>`<button role="tab" aria-selected="${x===EX.tab}" data-dc-tab="${x}">${x[0].toUpperCase()+x.slice(1)}</button>`).join('')}</div>${errLine(EX.error)}`;
    let body='', btns=[];
    if(EX.tab==='table'){
      const counts=V?V.step_counts:[], fails=V?V.step_failures:[], marks=V?V.marks:{}, chosen=Array.isArray(EX.duplicateKeys);
      const chip=(k,l,n)=>`<button class="dc-chip" aria-pressed="${EX.highlight===k}" data-dc-show="${k}">${l}${n===undefined||n===null?'':` <span class="chip-n">${dvFmt(n)}</span>`}</button>`;
      const dupes=EX.highlight==='duplicates', goes=new Set(V&&V.duplicate_rows||[]), wide=cols.length+(dupes?2:1);
      const dupN=marks.duplicates||0, canDrop=dupes&&dupN>0&&(!chosen||EX.duplicateKeys.length>0), rowsHtml=V?V.rows.map((r,i)=>`<tr${dupes&&goes.has(V.row_numbers[i])?' class="dc-goes"':''}><td class="r faint">${V.row_numbers[i]}</td>${dupes?`<td>${goes.has(V.row_numbers[i])?'<span class="chip-warn">Goes</span>':'<span class="chip-n">Stays</span>'}</td>`:''}${r.map(c=>c===null||String(c).trim()===''?'<td class="dc-blank">blank</td>':`<td>${esc(c)}</td>`).join('')}</tr>`).join(''):'';
      const spacer=n=>n>0?`<tr class="dc-spacer" aria-hidden="true"><td colspan="${wide}" style="height:${n*WB.LIMITS.rowHeight}px;padding:0"></td></tr>`:'';
      body=`${EX.steps.length?`<div class="dc-side"><div class="card"><h2>Steps</h2><ol class="dc-steps">${EX.steps.map((s,i)=>`<li><span>${i+1}. ${esc(WB.describeStep(s))}${counts[i]!==undefined?` · ${dvFmt(counts[i])} row${counts[i]===1?'':'s'}`:''}${fails[i]?` · ${dvFmt(fails[i])} not converted`:''}</span><button class="row-act" data-dc-rmstep="${i}" aria-label="Remove step ${i+1}">×</button></li>`).join('')}</ol></div></div>`:''}
        <div class="dc-main">${EX.form?exForm():''}${filterHTML(cols.map(c=>c.name),c=>V?V.rows.map(r=>r[cols.findIndex(x=>x.name===c)]):[],EX.filter)}<div class="dv-ph dc-tools">
          <span class="faint">Show only</span>${chip('duplicates','Duplicates',marks.duplicates)}${chip('blanks','Blanks',marks.blanks)}${EX.rules.length?chip('rule_failures','Rule failures',marks.rule_failures):''}${dvSel('file',TO.filter(x=>x[0]!=='html'&&x[0]!=='sql').map(x=>`Save as ${x[1]}`),`Save as ${label(TO,ext)}`,'File type to save','data-dcsave')}</div>
          ${dupes?`<div class="card dc-dup"><div class="seg" role="group" aria-label="Which columns must match">${['Every column matches','Chosen columns match'].map((x,i)=>`<button aria-pressed="${i===(chosen?1:0)}" data-dc-match="${i}">${x}</button>`).join('')}</div>${chosen?`<div class="dv-opts dv-flat">${cols.map(c=>dvCk('k:'+c.name,c.name,EX.duplicateKeys.includes(c.name))).join('')}</div>`:''}${canDrop?'<p class="faint dv-hint">Rows that are the same are shown together. The first one stays.</p>':chosen&&!EX.duplicateKeys.length?'<p class="faint dv-hint">Tick the columns that must match.</p>':''}</div>`:''}
          <div class="dv-tablewrap dc-grid" id="dc-grid"${EX.menu?' style="min-height:400px"':''}><table class="tb"><thead><tr><th class="r">#</th>${dupes?'<th></th>':''}${cols.map(c=>{ const so=EX.sort&&EX.sort.column===c.name?EX.sort.direction:null;
            return `<th aria-sort="${so==='asc'?'ascending':so==='desc'?'descending':'none'}"><div class="dc-colh"><a class="dc-sort" data-dc-sort="${esc(c.name)}" title="Sort this view">${esc(c.name)}${so==='asc'?' ↑':so==='desc'?' ↓':''}</a><button class="row-act dc-menu" data-dc-menu="${esc(c.name)}" aria-haspopup="menu" aria-label="Column options for ${esc(c.name)}">▾</button></div><span class="dc-meta">${esc(`${c.type} · ${dvFmt(c.blank)} blank · ${dvFmt(c.distinct)} different`)}</span>${EX.menu===c.name?`<div class="dc-pop" role="menu">${MENU.map(([k,l])=>`<button role="menuitem" data-dc-op="${k}">${l}</button>`).join('')}</div>`:''}</th>`; }).join('')}</tr></thead>
          <tbody>${V?spacer(V.offset)+rowsHtml+spacer(V.matching_rows-V.offset-V.rows.length):''}</tbody></table>
          ${V&&!V.rows.length?`<p class="faint dv-hint">${!V.total_rows?'This table has no rows.':dupes&&!dupN?'No duplicate rows. Every row is different.':'No rows match.'}</p>`:''}</div></div>`;
      btns=[{l:'Copy',dis:!V||!WB.TEXT_TARGETS.includes(ext),kc:['⌘','↩'],fn:exCopy},{l:`Download .${ext}`,p:!canDrop,dis:!V,fn:exDownload},...(canDrop?[{l:`Remove ${dvFmt(dupN)} duplicate row${dupN===1?'':'s'}`,p:1,fn:()=>exDedupe(dupN)}]:[])];
    } else if(EX.tab==='profile'){
      const rows=EX.profile?WB.profileRows(EX.profile,totalRows()):null;
      body=`<div class="card">${rows?`<div class="dv-tablewrap"><table class="tb"><thead><tr>${rows[0].map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div><p class="faint dv-hint">Uses the rows after steps.</p>`:'<p class="faint dv-hint">Reading the columns…</p>'}</div>`;
      btns=[{l:'Copy profile',dis:!EX.profile,kc:['⌘','↩'],fn:exCopy},{l:'Download profile',p:1,dis:!EX.profile,fn:exDownload}];
    } else if(EX.tab==='rules'){
      const R=EX.ruleForm, RR=EX.ruleResult;
      body=`<div class="card"><h2>Rules</h2>${EX.rules.length?`<table class="tb"><thead><tr><th>Rule</th><th class="r">Failing rows</th><th></th></tr></thead><tbody>${EX.rules.map((r,i)=>{ const n=RR&&RR.rules&&RR.rules[i]?RR.rules[i].failing:undefined; return `<tr><td>${esc(WB.describeRule(r))}</td><td class="r">${n===undefined?'…':dvFmt(n)}</td><td class="dv-acts"><button class="row-act" data-dc-rmrule="${i}" aria-label="Remove rule ${i+1}">×</button></td></tr>`; }).join('')}</tbody></table>
        ${RR?`<p class="dv-foot"><span>${dvFmt(RR.total_failing)} row${RR.total_failing===1?'':'s'} fail at least one rule.</span>${RR.total_failing?'<a class="link acc" data-dc="failing">Show failing rows</a>':''}</p>`:''}`:'<p class="faint dv-hint">No rules yet. Add a rule to check every row.</p>'}
        ${R?`<div class="dv-rform"><div class="fields two"><div class="fld"><label>Column</label>${dvSel('col',cols.map(c=>c.name),R.column,'Column','data-dcr="column"')}</div><div class="fld"><label>Rule</label>${dvSel('rule',RULES.map(x=>x[1]),label(RULES,R.kind),'Rule','data-dcr="kind"')}</div>
          ${['number_range','length','date_range'].includes(R.kind)?`<div class="fld"><label>${R.kind==='date_range'?'From':'Minimum'}</label><div class="input"><input ${R.kind==='date_range'?'type="date"':''} data-dcri="min" value="${esc(R.min)}"></div></div><div class="fld"><label>${R.kind==='date_range'?'To':'Maximum'}</label><div class="input"><input ${R.kind==='date_range'?'type="date"':''} data-dcri="max" value="${esc(R.max)}"></div></div>`:''}
          ${R.kind==='one_of'?`<div class="fld" style="grid-column:1/-1"><label>Allowed values, comma-separated</label><div class="input"><input data-dcri="values" maxlength="20000" value="${esc(R.values)}"></div></div>`:''}
          ${R.kind==='pattern'?`<div class="fld" style="grid-column:1/-1"><label>Pattern</label><div class="input"><input data-dcri="pattern" maxlength="4096" value="${esc(R.pattern)}"></div></div>`:''}</div>
          ${errLine(EX.rerr)}<p class="dv-foot"><a class="link acc" data-dc="addrule">Add rule</a><a class="link" data-dc="cancelrule">Cancel</a></p></div>`
        :`<p class="dv-foot"><a class="link acc" data-dc="newrule">Add rule…</a>${EX.rules.length||EX.savedRules?`<a class="link" data-dc="saverules" title="Kept on this Mac">${EX.savedRules?'Forget saved rules':'Save rules for next time'}</a>`:''}</p>`}</div>`;
      btns=[{l:'Copy report',dis:!RR,kc:['⌘','↩'],fn:exCopy},{l:'Download report',p:1,dis:!RR,fn:exDownload}];
    } else {
      const C=EX.chart, R=EX.chartResult, names=cols.map(c=>c.name);
      body=`<div class="card"><div class="dv-opts dv-flat"><div class="seg" role="group" aria-label="Chart type">${[['bar','Bar'],['line','Line']].map(([k,l])=>`<button aria-pressed="${k===C.kind}" data-dc-kind="${k}">${l}</button>`).join('')}</div>
        <label class="dv-inl">Group by ${dvSel('group',names,C.groupBy,'Group by','data-dcc="groupBy"')}</label><label class="dv-inl">Value ${dvSel('agg',AGG.map(x=>x[1]),label(AGG,C.agg),'Value','data-dcc="agg"')}</label>${C.agg==='count'?'':dvSel('col',names,C.column||names[0],'Value column','data-dcc="column"')}
        <label class="dv-inl">${dvSel('file',['Save as PNG','Save as SVG'],C.format==='svg'?'Save as SVG':'Save as PNG','Chart file type','data-dcc="format"')}</label></div>
        ${!R?'<p class="faint dv-hint">Choose what to group by and the value to show.</p>':!R.series.length?'<p class="faint dv-hint">No rows to chart.</p>':`${chartSvg(false)}<p class="faint dv-hint">${esc(R.other?`Showing the ${R.series.length} largest groups; ${R.other.groups.toLocaleString()} more are grouped as Other (${WB.formatNumber(R.other.value)}). Uses the rows after steps and filter.`:'Uses the rows after steps and filter.')}</p>`}</div>`;
      const ready=!!(R&&R.series&&R.series.length);
      btns=[{l:'Copy image',dis:!ready,kc:['⌘','↩'],fn:exCopy},{l:'Download chart',p:1,dis:!ready,fn:exDownload}];
    }
    v.innerHTML=`<div class="tool dv-wide">${top}<div class="card dc-wb">${head}<div class="${EX.tab==='table'?'dc-tablelayout':''}">${body}</div></div></div>`;
    hydrate(v); ownBar(esc(EX.error||EX.status||''),btns,EX.error?'bad':'ok');
    filterBind(v,()=>EX.filter,list=>{ EX.filter=list; exRedraw(); exLoadView(0); },exRedraw);
    $$('[data-dcf]',v).forEach(i=>i.oninput=()=>{ EX.form[i.dataset.dcf]=i.value; });
    $$('[data-dcri]',v).forEach(i=>i.oninput=()=>{ EX.ruleForm[i.dataset.dcri]=i.value; });
    const grid=$('#dc-grid'); if(grid&&V) grid.onscroll=()=>{ const first=Math.floor(grid.scrollTop/WB.LIMITS.rowHeight), vis=Math.ceil((grid.clientHeight||420)/WB.LIMITS.rowHeight), o=WB.windowOffset(first,vis,V.offset,V.rows.length,V.matching_rows); if(o!==null&&!EX.paging){ EX.paging=true; exLoadView(o).finally(()=>{ EX.paging=false; }); } };
  }
  BESPOKE.dataconv=(spec,v,t)=>{
    if(DV.lastId!==spec.id){ EX.status=''; if(spec.id==='data_converter') DX.mode='Convert'; else { DX.mode='Clean & explore'; EX.tab={data_profile:'profile',data_validate:'rules',data_chart:'chart'}[spec.id]||'table'; if(spec.id==='data_duplicates') EX.highlight='duplicates'; } }
    DV.lastId=spec.id; DV.lastView=null; DV.regen=null; dcView=v;
    v.onclick=mine(spec,e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-dc-mode]'))){ if(DX.mode!==el.dataset.dcMode){ DX.mode=el.dataset.dcMode; dcChanged(); } return; }
      if((el=q('[data-dc-tab]'))){ EX.tab=el.dataset.dcTab; EX.menu=null; EX.status=''; exRedraw(); exRefresh(); return; }
      if((el=q('[data-dc-show]'))){ const k=el.dataset.dcShow; EX.highlight=EX.highlight===k?'none':k; EX.view=null; exLoadView(0); exRedraw(); return; }
      if((el=q('[data-dc-match]'))){ EX.duplicateKeys=el.dataset.dcMatch==='1'?[]:null; if(!EX.duplicateKeys) exLoadView(0); exRedraw(); return; }
      if((el=q('[data-dc-sort]'))){ const c=el.dataset.dcSort, cur=EX.sort&&EX.sort.column===c?EX.sort.direction:null; EX.sort=cur==='asc'?{column:c,direction:'desc'}:cur==='desc'?null:{column:c,direction:'asc'}; exLoadView(0); return; }
      if((el=q('[data-dc-menu]'))){ EX.menu=EX.menu===el.dataset.dcMenu?null:el.dataset.dcMenu; exRedraw(); return; }
      if((el=q('[data-dc-op]'))){ const op=el.dataset.dcOp, column=EX.menu; EX.menu=null;
        if(op==='sortA'||op==='sortZ') exAddStep({op:'sort',column,direction:op==='sortA'?'asc':'desc'});
        else if(op==='trim') exAddStep({op:'trim',columns:[column]}); else if(op==='delete') exAddStep({op:'delete',column});
        else { EX.form={kind:op,column,at:'first_space',text:'',into:op==='split'?`${column}_1, ${column}_2`:column,with:op==='fill_blanks'?'value':[],separator:' ',style:'upper',value:'',find:'',replace:'',pattern:false,to:op==='rename'?column:'number',date_format:'auto',err:''}; exRedraw(); }
        return; }
      if((el=q('[data-dc-rmstep]'))){ EX.steps=EX.steps.filter((_,i)=>i!==+el.dataset.dcRmstep); EX.view=null; exRefresh(); return; }
      if((el=q('[data-dc-rmrule]'))){ EX.rules=EX.rules.filter((_,i)=>i!==+el.dataset.dcRmrule); EX.ruleResult=null; exRefresh(); return; }
      if((el=q('[data-dc-kind]'))){ EX.chart.kind=el.dataset.dcKind; exRefresh(); return; }
      if((el=q('[data-dvck]'))){ const k=el.dataset.dvck;
        if(k==='nulls'){ DX.nulls=!DX.nulls; dcDraw(); runConvert(); const b=$('[data-dvck="nulls"]',v); if(b) b.focus(); return; }
        if(k.startsWith('k:')){ const c=k.slice(2); EX.duplicateKeys=EX.duplicateKeys.includes(c)?EX.duplicateKeys.filter(x=>x!==c):[...EX.duplicateKeys,c]; exLoadView(0); return; }
        if(k.startsWith('m:')&&EX.form){ const c=k.slice(2), w=EX.form.with; EX.form.with=w.includes(c)?w.filter(x=>x!==c):[...w,c]; el.setAttribute('aria-checked',EX.form.with.includes(c)); return; }
        if(k==='pattern'&&EX.form){ EX.form.pattern=!EX.form.pattern; el.setAttribute('aria-checked',EX.form.pattern); } return; }
      if((el=q('[data-dc]'))){ const k=el.dataset.dc;
        if(k==='choose') dcPick();
        else if(k==='sheets'){ if(DX.file) useDataFile(DX.file); }
        else if(k==='paste'){ DX.file=null; DX.sheets=[]; DX.sheet=''; DX.sheetErr=''; DX.from='auto'; dcChanged(); setTimeout(()=>{ const i=$('#dc-in'); i&&i.focus(); }); }
        else if(k==='cancel'){ EX.form=null; exRedraw(); }
        else if(k==='addstep'){ const s=exFormStep(); if(typeof s==='string'){ EX.form.err=s; exRedraw(); } else exAddStep(s); }
        else if(k==='newrule'){ EX.ruleForm={column:(exColumns()[0]||{}).name||'',kind:'required',min:'',max:'',values:'',pattern:''}; EX.rerr=''; exRedraw(); }
        else if(k==='cancelrule'){ EX.ruleForm=null; EX.rerr=''; exRedraw(); }
        else if(k==='addrule'){ if(EX.rules.length>=WB.LIMITS.maxRules){ EX.rerr=WB.MESSAGES.tooManyRules; exRedraw(); return; }
          const b=WB.buildRule(EX.ruleForm); if(b.error){ EX.rerr=b.error; exRedraw(); return; }
          EX.rules=[...EX.rules,b.rule]; EX.ruleForm=null; EX.rerr=''; if(EX.savedRules) WB.saveRules(window.localStorage,EX.table.columns,EX.rules); exRefresh(); }
        else if(k==='failing'){ EX.tab='table'; EX.highlight='rule_failures'; EX.view=null; exRedraw(); exLoadView(0); }
        else if(k==='saverules'){ let store=null; try{ store=window.localStorage; }catch(_){ }
          if(!WB.saveRules(store,EX.table.columns,EX.savedRules?[]:EX.rules)){ EX.status=''; say('Rules could not be saved on this Mac.','bad'); return; }
          EX.savedRules=!EX.savedRules; EX.status=EX.savedRules?'Rules saved on this Mac for files with these columns.':'Saved rules removed.'; exRedraw(); }
        return; }
      if(EX.menu&&!q('.dc-pop')){ EX.menu=null; exRedraw(); }
    });
    v.onchange=mine(spec,e=>{ const T=e.target, d=T.dataset;
      if(d.dcsel==='from'){ DX.from=key(FROM,T.value); dcChanged(); }
      else if(d.dcsel==='to'){ DX.to=key(TO,T.value); runConvert(); }
      else if(d.dcsel==='sheet'){ DX.sheet=T.value; dcChanged(); }
      else if('dcsave' in d){ EX.to=key(TO,T.value.slice(8)); exRedraw(); }
      else if(d.dcs&&EX.form){ const lists={at:AT,style:CASES,with:FILL,to:TYPES,date_format:ORDER}; EX.form[d.dcs]=key(lists[d.dcs],T.value); exRedraw(); }
      else if(d.dcr&&EX.ruleForm){ EX.ruleForm[d.dcr]=d.dcr==='kind'?key(RULES,T.value):T.value; exRedraw(); }
      else if(d.dcc){ const val=d.dcc==='agg'?key(AGG,T.value):d.dcc==='format'?(T.value==='Save as SVG'?'svg':'png'):T.value;
        EX.chart[d.dcc]=val; if(d.dcc==='agg'&&val!=='count'&&!EX.chart.column) EX.chart.column=(exColumns()[0]||{}).name||'';
        if(d.dcc==='format') exRedraw(); else exRefresh(); } });
    v.ondragover=mine(spec,e=>{ if(e.target.closest('#dc-inpane,.drop')) e.preventDefault(); });
    v.ondrop=mine(spec,e=>{ if(!e.target.closest('#dc-inpane,.drop')) return; e.preventDefault(); e.stopPropagation(); const f=e.dataTransfer&&e.dataTransfer.files&&e.dataTransfer.files[0]; if(f) useDataFile(f); });
    dcDraw(); if(DX.mode==='Clean & explore'){ if(EX.table) exRefresh(); else if(dataSource()) exSourceChanged(dataSource()); }
    dvOpenFocus('#dc-in'); // ready for a paste when the page opens (1.0.190); there is no such field once a file is chosen
    intakeFile(spec).then(useDataFile);
  };
  // ⌘O in the converter opens the real picker, never the prototype's sample workbook.
  dcChoose=dcPick;

  /* ── Clipboard & Snippets Studio: /api/clipboard/* as in 1.0.190 (officekit-clipboard.js). Clips and snippets are
     secrets: never logged, never in History, and the page never reads the system clipboard. A locked Mac reads nothing. ── */
  const CK={clips:[],total:0,snips:[],folders:[],seq:0,err:'',lastCopied:'',pal:null,tplSeq:0,qt:0,draft:null};
  const ckSpec=()=>SPECS.clipboard_manager, ckFree=()=>!canRun(BYID.clipboard_manager);
  const ckTab=()=>tstate(ckSpec()).tab||'History';
  const ckFolder=id=>(CK.folders.find(f=>f.id===id)||{}).name||'General';
  const ckText=x=>x?(x.content!==undefined?x.content:x.text_content!==undefined?String(x.text_content||''):String(x.text||'')):'';
  /* The Dictation tab (1.0.190 officekitDictationEntries and loadDictations): the transcripts of this window's own
     History, never the clipboard database, in History's order, filtered by the search box. They are read-only here;
     History in Voice Transcription is where one is edited or removed. */
  const CK_SAID={'push-to-talk':'push-to-talk',meeting:'meeting','audio-file':'audio file'};
  function ckDictations(q){
    if(ckFree()) return [];
    const H=window.OfficeKitAudioHistory; let all=[]; try{ all=H?H.list():[]; }catch(_){ all=[]; }
    const find=String(q||'').trim().toLowerCase();
    return Array.from(Array.isArray(all)?all:[]).filter(x=>x&&typeof x.text==='string'&&x.text.trim()&&(!find||x.text.toLowerCase().includes(find)));
  }
  const ckSaidMeta=x=>{ const d=new Date(x.createdAt); return [Number.isNaN(d.getTime())?'':d.toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}),CK_SAID[x.source]||''].filter(Boolean).join(' · '); };
  const ckImg=c=>c&&c.content_type==='image'&&typeof c.image_data==='string'&&/^[A-Za-z0-9+/=]+$/.test(c.image_data)?`data:image/png;base64,${c.image_data}`:'';
  const ckPasteDone=async text=>{ try{ await invoke('dictation_paste_text',{text}); toast('Pasted into active app!'); }catch(_){ (typeof toast0==='function'?toast0:toast)('Copied! Press Cmd+V (or Ctrl+V) to paste.'); } };
  // ↑ The plain toast: the polish layer would turn a "Copied…" message into a tick on the button and drop the Cmd+V hint.
  async function ckCopy(text,notify=true){ try{ await resultCopy(text); CK.lastCopied=text; if(notify) toast('Copied'); return true; }catch(e){ toast('Could not copy to clipboard: '+e.message); return false; } }
  // pasteActiveText: copy, then paste into the app in front; without Accessibility access the text stays copied.
  async function ckPaste(text){ if(!text) return; await ckCopy(text,false); await ckPasteDone(text); }
  async function ckLoad(){
    const seq=++CK.seq, ts=tstate(ckSpec());
    if(ckFree()){ CK.clips=[]; CK.snips=[]; CK.folders=[]; CK.total=0; CK.err=''; return; }
    const snip=ckTab()==='Snippets', q=ckTab()==='Dictation'?'':ts.q||'';
    const [h,f,s]=await Promise.all([CB.call('GET',CB.historyPath({board:ts.board,search:snip?'':q})),CB.call('GET','/api/clipboard/folders'),CB.call('GET',CB.snippetsPath({search:snip?q:''}))]);
    if(seq!==CK.seq) return;
    const clips=h.ok&&CB.list(h.data,'clips'), folders=f.ok&&CB.list(f.data,'folders'), snips=s.ok&&CB.list(s.data,'snippets');
    CK.err=clips&&folders&&snips?'':'The clipboard store could not be read. Try again in a moment.';
    CK.clips=clips||[]; CK.total=clips?Number(h.data.total)||clips.length:0; CK.folders=folders||[]; CK.snips=snips||[];
  }
  BESPOKE.clipboard=(spec,v,t)=>{
    const ts=tstate(spec); ts.sel=ts.sel??0; ts.board=ts.board||'All Clips'; ts.folder=ts.folder&&ts.folder!=='All Folders'?ts.folder:'all'; ts.q=ts.q||'';
    const tab=ckTab;
    const g=fn=>(...a)=>{ if(gate('Clipboard history','clip',()=>openTool(t.id,true))) fn(...a); };
    const list=()=>tab()==='Snippets'?CK.snips.filter(s=>ts.folder==='all'||s.folder_id===ts.folder):tab()==='Dictation'?ckDictations(ts.q):CK.clips;
    const cur=()=>{ const l=list(); return l[Math.min(ts.sel,l.length-1)]||null; };
    const icon=c=>c.content===undefined?(c.content_type==='link'?'link':c.content_type==='code'?'code':'text'):'snip';
    const listHTML=()=>{ const l=list(), snip=tab()==='Snippets', said=tab()==='Dictation';
      if(CK.err) return errLine(CK.err);
      if(!l.length) return `<p class="muted pg-empty">${ts.q?(snip?'No snippets found':said?'No dictation transcripts found':'No clipboard items found'):snip?'No snippets in this folder':tab()==='Dictation'?'No dictation transcripts yet. Dictate with your shortcut and they appear here.':'No clipboard items found'}</p>`;
      return l.map((c,i)=>{ const on=i===Math.min(ts.sel,l.length-1), s=ckText(c), img=ckImg(c);
        const meta=said?esc(ckSaidMeta(c)):snip?`${esc(c.trigger_key||'No keyword')} · ${esc(ckFolder(c.folder_id))} · ${s.length} chars`
          :[c.source_app&&esc(c.source_app),esc(CB.relativeTime(c.created_at)),c.content_type==='image'?'':`${s.length} char${s.length===1?'':'s'} · ${pgWords(s)} word${pgWords(s)===1?'':'s'}`].filter(Boolean).join(' · ');
        return `<div class="pg-crow${on?' on':''}" role="option" aria-selected="${on}" tabindex="${on?0:-1}" data-pgclip="${i}">${img?`<img class="thumbimg" alt="" src="${img}" style="object-fit:cover">`:`<span class="well">${ico(said?'mic':snip?'snip':c.content_type==='image'?'img':icon(c))}</span>`}<span class="tx"><b>${esc((snip?c.title:s||'Image').split('\n')[0])}</b><span>${meta}</span></span>${c.pinned?`<span class="pg-pin" aria-label="Pinned">${ico('star')}</span>`:''}<span class="pg-racts">${said?'':snip?`<button class="row-act" data-pgsedit="${esc(c.id)}">Edit</button><button class="row-act pg-red" data-pgsrm="${esc(c.id)}">Remove</button>`:`<button class="row-act" data-pgpin="${esc(c.id)}">${c.pinned?'Unpin':'Pin'}</button><button class="row-act pg-red" data-pgcdel="${esc(c.id)}">Delete</button>`}</span></div>`; }).join(''); };
    const inspHTML=()=>{ const c=cur(); if(!c) return `<div class="pg-iempty">${ico('clip')}<b>Select an item to preview &amp; transform</b><span>Transform text, format JSON, or expand dynamic templates</span></div>`;
      const snip=tab()==='Snippets', said=tab()==='Dictation', img=c.content_type==='image', s=CK.draft&&CK.draft.id===c.id?CK.draft.text:ckText(c);
      if(said) return `<div class="pg-ihead"><h3>Dictation</h3><p class="faint" id="pg-istats">${CB.stats(s)}</p></div><textarea class="ta pg-ita" data-pgiedit readonly aria-label="Transcript, read-only" spellcheck="false">${esc(s)}</textarea>`;
      return `<div class="pg-ihead"><h3>${esc(snip?c.title:c.source_app?'Clip from '+c.source_app:'Clip')}</h3><p class="faint" id="pg-istats">${img?'Image':CB.stats(s)}</p></div>
        ${img?(ckImg(c)?`<img class="thumbimg pg-bigimg" alt="Copied image" src="${ckImg(c)}" style="object-fit:contain">`:'<span class="thumbimg pg-bigimg"></span>'):`<textarea class="ta pg-ita" data-pgiedit aria-label="Preview, editable" spellcheck="false">${esc(s)}</textarea>`}
        ${!img&&CB.hasTemplate(s)?`<div class="unlockfor pg-tplbox">${ico('star')}<span><b>Dynamic Template Detected</b> ${CB.templateVars(s).length?`Fill in ${esc(CB.templateVars(s).join(', '))} and paste.`:'Expand and paste.'} <a class="link acc" data-pgtpl>Expand &amp; paste →</a></span></div>`:''}
        ${img?'':`<div class="fld" style="margin-top:12px"><label for="pg-tf">Transform</label><div class="input sel"><select id="pg-tf" data-pgtf aria-label="Transform the selected clip"><option value="">Choose…</option>${PG_TF.map(x=>`<option value="${x[0]}">${x[1]}</option>`).join('')}</select></div></div>`}
        <div class="pg-ilinks">${snip?`<a class="link" data-pgsedit="${esc(c.id)}">Edit</a><a class="link red" data-pgsrm="${esc(c.id)}">Remove</a>`:`<a class="link" data-pgpin="${esc(c.id)}">${c.pinned?'Unpin':'Pin'}</a>${img?'':`<a class="link" data-pgsas="${esc(c.id)}">Save as Snippet</a>`}<a class="link red" data-pgcdel="${esc(c.id)}">Delete</a>`}</div>`; };
    const preview=()=>{ const ta=$('[data-pgiedit]',v); return ta?ta.value:''; };
    const bar=()=>{ const c=cur(), has=!!(c&&c.content_type!=='image'&&ckText(c));
      ownBar(c?esc(tab()==='Snippets'?ckFolder(c.folder_id):tab()==='Dictation'?ckSaidMeta(c):[c.source_app,CB.relativeTime(c.created_at)].filter(Boolean).join(' · ')):'',
        [{l:'Copy',dis:!has,fn:paidOr(t,'Clipboard history',()=>{ const s=preview(); if(s) ckCopy(s); })},{l:'Paste',p:1,kc:['↩'],dis:!has,fn:paidOr(t,'Clipboard history',()=>ckPaste(preview()))}]); };
    const paintList=()=>{ if(st.spec!==spec) return; const l=$('#pg-clist',v); if(l){ l.innerHTML=listHTML(); hydrate(l); } const i=$('#pg-insp',v); if(i){ i.innerHTML=inspHTML(); hydrate(i); } bar(); };
    const counts=f=>f==='all'?CK.snips.length:CK.snips.filter(s=>s.folder_id===f).length;
    const draw=()=>{
      pgPage(spec,draw);
      const more=ts.more?`<div class="pg-menu" role="menu" aria-label="More clipboard actions"><a role="menuitem" class="link" data-pgm2="new">New snippet</a><a role="menuitem" class="link" data-pgm2="import">Import Snippets (JSON)</a><a role="menuitem" class="link" data-pgm2="export">Export Snippets (JSON)</a><hr><a role="menuitem" class="link red" data-pgm2="unpinned">Clear Unpinned History</a><a role="menuitem" class="link red" data-pgm2="all">Clear Everything</a></div>`:'';
      v.innerHTML=`<div class="tool wide" style="max-width:none">
        <div class="pg-chead"><h2 class="pg-ctitle">All clips and snippets</h2><span class="pg-sp"></span><a class="link" data-pgqp>Quick paste <span class="kc">⌥</span><span class="kc">V</span></a><a class="link acc" data-pgm2="new">New snippet</a><span class="pg-mwrap"><a class="link" data-pgmore aria-haspopup="menu" aria-expanded="${!!ts.more}">More ▾</a>${more}</span></div>
        ${tabsHTML(spec,{tab:tab()})}${lockLine(t)}
        <div class="pg-cgrid">
        <div class="card" style="padding:8px">${Object.keys(CB.BOARDS).map(b=>`<button class="ni" data-board="${b}" ${tab()==='History'&&b===ts.board?'aria-current="page"':''}>${b}${tab()==='History'&&b===ts.board?`<small>${CK.total}</small>`:''}</button>`).join('')}
          <div class="navlabel pg-fh">Snippet folders<a class="link" data-pgfolder title="New folder" aria-label="New folder">+</a></div>${[{id:'all',name:'All Folders'},...CK.folders].map(f=>`<button class="ni" data-pgfold="${esc(f.id)}" ${tab()==='Snippets'&&ts.folder===f.id?'aria-current="page"':''}>${esc(f.name)}<small>${counts(f.id)}</small></button>`).join('')}
          <p class="faint" style="font-size:11.5px;line-height:15px;padding:10px 8px 4px">Password managers (1Password, Bitwarden, Keychain) automatically concealed &amp; ignored.</p></div>
        <div class="card" style="padding:4px"><div class="input" style="margin:6px"><span class="pre">${ico('search')}</span><input id="pg-cq" placeholder="${tab()==='Snippets'?'Search snippets':tab()==='Dictation'?'Search dictation':'Search clips'}" value="${esc(ts.q)}" aria-label="Search" autocomplete="off" maxlength="256"></div><div id="pg-clist" role="listbox" aria-label="${tab()}">${listHTML()}</div></div>
        <div class="card pg-insp" id="pg-insp">${inspHTML()}</div></div>
        <p class="faint" style="font-size:12px;margin-top:10px">${tab()==='Dictation'?'Transcripts are kept in Voice Transcription › History on this Mac. They are read-only here.':'Auto-saved to a local database on this Mac. Backspace or Delete removes the selected item.'}</p></div>`;
      hydrate(v); bar();
    };
    const reload=async(redraw=true)=>{ await ckLoad(); if(st.spec===spec) (redraw?draw:paintList)(); };
    const editor=s=>{ const isNew=!s||!s.id; s=s||{};
      CK.edit={id:isNew?null:s.id};
      const folder=s.folder_id||(ts.folder!=='all'?ts.folder:'default');
      const folders=CK.folders.length?CK.folders:[{id:'default',name:'General'}];
      sheet(`<h2>${isNew?'New snippet':'Edit snippet'}</h2><div class="fields" style="margin-top:12px">
        <div class="fld"><label for="sf-title">Snippet Title</label><div class="input"><input id="sf-title" value="${esc(s.title||'')}" placeholder="e.g. Standard Email Signature, SQL User Query" maxlength="200"></div></div>
        <div class="pg-2col"><div class="fld"><label for="sf-folder">Folder</label><div class="input sel"><select id="sf-folder">${folders.map(f=>`<option value="${esc(f.id)}" ${f.id===folder?'selected':''}>${esc(f.name)}</option>`).join('')}</select></div></div>
        <div class="fld"><label for="sf-trig">Trigger keyword (optional)</label><div class="input"><input id="sf-trig" class="mono" value="${esc(s.trigger_key||'')}" placeholder="e.g. :sig or ;email" maxlength="32"></div></div></div>
        <div class="fld"><label for="sf-num">Quick number (optional)</label><div class="input sel"><select id="sf-num"><option value="">None</option>${[1,2,3,4,5,6,7,8,9].map(n=>`<option ${n===s.shortcut_number?'selected':''}>${n}</option>`).join('')}</select></div></div>
        <div class="fld"><label for="sf-body">Content</label><textarea class="ta" id="sf-body" rows="6" placeholder="Enter snippet body or template…" style="min-height:120px">${esc(s.content||'')}</textarea><div class="help">Supports <code>{{date}}</code>, <code>{{time}}</code>, <code>{{clipboard}}</code>, <code>{{name}}</code></div></div></div>
        <p class="amsg" id="sf-msg" role="alert"></p>
        <div class="acts">${isNew?'':'<a class="link red pg-left" data-cksrm>Remove snippet</a>'}<button class="btn" data-act="close">Cancel</button><button class="btn primary" data-cksave>Save snippet</button></div>`);
      setTimeout(()=>{ const i=$('#sf-title'); i&&i.focus(); },60); };
    const save=async()=>{ const m=$('#sf-msg'); let body;
      try{ body=CB.snippetBody({title:$('#sf-title').value,content:$('#sf-body').value,folderId:$('#sf-folder').value,trigger:$('#sf-trig').value,shortcut:$('#sf-num').value,id:CK.edit&&CK.edit.id}); }
      catch(e){ m.className='amsg err'; m.textContent='Title and content are required.'; ($('#sf-title').value.trim()?$('#sf-body'):$('#sf-title')).focus(); return; }
      const r=await CB.call('POST','/api/clipboard/snippets',body);
      if(!r.ok){ m.className='amsg err'; m.textContent=r.detail||'Failed to save snippet.'; return; }
      const wasNew=!body.snippet_id; closeSheet(); ts.tab='Snippets'; ts.sel=0; toast(wasNew?'Snippet added':'Snippet saved'); reload(); };
    const dropSnip=async id=>{ const r=await CB.call('DELETE',`/api/clipboard/snippets/${encodeURIComponent(id)}`); if(!r.ok){ toast('Failed to remove snippet'); return false; } return true; };
    const removeSnip=id=>{ const s=CK.snips.find(x=>x.id===id); if(!s) return; pgConfirm(`Remove “${s.title}”?`,'The snippet and its keyword are removed from this Mac.','Remove',async()=>{ if(await dropSnip(id)){ ts.sel=0; toast('Snippet removed'); reload(); } }); };
    const dropClip=async id=>{ const r=await CB.call('DELETE',`/api/clipboard/clips/${encodeURIComponent(id)}`); if(!r.ok){ toast('Failed to delete clip'); return false; } return true; };
    const deleteClip=async id=>{ if(await dropClip(id)){ toast('Clip deleted'); reload(false); } };
    const pin=async id=>{ const c=CK.clips.find(x=>x.id===id), r=await CB.call('POST',`/api/clipboard/clips/${encodeURIComponent(id)}/pin`,{});
      if(!r.ok){ toast('Failed to toggle pin'); return; } toast(c&&!c.pinned?'Pinned':'Unpinned'); reload(false); };
    const clear=keep=>pgConfirm(keep?'Clear unpinned clipboard history?':'Clear all clipboard history, including pinned items?',keep?'Pinned clips are kept.':'Every clip is removed from this Mac. Snippets are kept.',keep?'Clear':'Clear everything',async()=>{
      const r=await CB.call('POST','/api/clipboard/clear',{keep_pinned:keep}); if(!r.ok){ toast('Failed to clear history'); return; }
      ts.sel=0; toast(`Cleared ${Number(r.data&&r.data.deleted_count)||0} items`); reload(); });
    const folderSheet=()=>{ sheet(`<h2>New folder</h2><div class="fld" style="margin-top:12px"><label for="pg-fname">Folder name</label><div class="input"><input id="pg-fname" maxlength="100" placeholder="e.g. Support replies"></div></div><p class="amsg" id="pg-fmsg" role="alert"></p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-ckfold>Create folder</button></div>`); setTimeout(()=>$('#pg-fname')?.focus(),60); };
    const mkFolder=async()=>{ const n=$('#pg-fname').value.trim(), m=$('#pg-fmsg'); if(!n){ m.className='amsg err'; m.textContent='Enter a folder name.'; return; }
      const r=await CB.call('POST','/api/clipboard/folders',{name:n,icon:'fa-folder'}); if(!r.ok){ m.className='amsg err'; m.textContent=r.detail||'Failed to create folder.'; return; }
      closeSheet(); ts.tab='Snippets'; ts.folder=r.data&&r.data.folder&&r.data.folder.id||r.data&&r.data.id||'all'; ts.sel=0; toast('Folder created'); reload(); };
    const doImport=async()=>{ const f=await pickFile('.json'); if(!f) return;
      try{ let data; try{ data=JSON.parse(await f.text()); }catch(_){ throw Error('Invalid snippets file format'); }
        const r=await CB.call('POST','/api/clipboard/snippets/import',{data,merge:true}); if(!r.ok) throw Error('Invalid snippets file format');
        toast(`Imported ${Number(r.data.imported_snippets)||0} snippets & ${Number(r.data.imported_folders)||0} folders!`); ts.tab='Snippets'; reload(); }
      catch(e){ toast('Import error: '+e.message); } };
    const doExport=async()=>{ const r=await CB.call('GET','/api/clipboard/snippets/export'); if(!r.ok||!r.data){ toast('Export failed: Export failed'); return; }
      edSave(new Blob([JSON.stringify(r.data,null,2)],{type:'application/json'}),CB.exportName()); };
    const transform=async name=>{ const c=cur(), text=ckText(c); if(!text) return; const label=(PG_TF.find(x=>x[0]===name)||[,name])[1];
      const r=await CB.call('POST','/api/clipboard/transform',{text,transform:name});
      if(!r.ok||typeof(r.data&&r.data.result)!=='string'){ toast('Transformation error: '+(r.detail||'Transform failed')); return; }
      await ckCopy(r.data.result,false); toast(`Applied ${label} & copied to clipboard`);
      CK.draft={id:c.id,text:r.data.result}; const ta=$('[data-pgiedit]',v); if(ta){ ta.value=r.data.result; $('#pg-istats',v).textContent=CB.stats(ta.value); } };
    PG.clipApi={editor,removeSnip,deleteClip,draw,paintList,cur,list,ts,template:()=>ckTemplate(cur()),g};
    v.onclick=mine(spec,e=>{
      const q=s=>e.target.closest(s); let el;
      if(!q('.pg-mwrap')&&ts.more){ ts.more=false; draw(); }
      if((el=q('[data-ttab]'))){ ts.tab=el.dataset.ttab; ts.sel=0; CK.draft=null; draw(); reload(); return; }
      if((el=q('[data-board]'))){ ts.tab='History'; ts.board=el.dataset.board; ts.sel=0; CK.draft=null; reload(); return; }
      if((el=q('[data-pgfold]'))){ const was=ts.tab; ts.tab='Snippets'; ts.folder=el.dataset.pgfold; ts.sel=0; CK.draft=null; if(was==='Snippets') draw(); else reload(); return; }
      if(q('[data-pgfolder]')){ g(folderSheet)(); return; }
      if(q('[data-pgmore]')){ ts.more=!ts.more; draw(); return; }
      if(q('[data-pgqp]')){ pgPalette(); return; }
      if((el=q('[data-pgm2]'))){ const k=el.dataset.pgm2; ts.more=false; draw();
        if(k==='new') g(()=>editor(null))(); else if(k==='import') g(doImport)(); else if(k==='export') g(doExport)();
        else if(k==='unpinned') g(()=>clear(true))(); else if(k==='all') g(()=>clear(false))();
        return; }
      if((el=q('[data-pgpin]'))){ g(pin)(el.dataset.pgpin); return; }
      if((el=q('[data-pgcdel]'))){ g(deleteClip)(el.dataset.pgcdel); return; }
      if((el=q('[data-pgsas]'))){ g(()=>{ const c=CK.clips.find(x=>x.id===el.dataset.pgsas); editor({content:ckText(c)}); })(); return; }
      if((el=q('[data-pgsedit]'))){ g(()=>editor(CK.snips.find(x=>x.id===el.dataset.pgsedit)))(); return; }
      if((el=q('[data-pgsrm]'))){ g(removeSnip)(el.dataset.pgsrm); return; }
      if(q('[data-pgtpl]')){ g(()=>ckTemplate(cur(),preview()))(); return; }
      if((el=q('[data-pgclip]'))){ ts.sel=+el.dataset.pgclip; CK.draft=null; paintList(); $(`[data-pgclip="${ts.sel}"]`,v)?.focus({preventScroll:true}); return; }
    });
    v.oninput=mine(spec,e=>{
      if(e.target.id==='pg-cq'){ ts.q=e.target.value; ts.sel=0; clearTimeout(CK.qt); CK.qt=setTimeout(()=>reload(false),200); return; }
      if(e.target.matches('[data-pgiedit]')){ const c=cur(); if(!c) return; CK.draft={id:c.id,text:e.target.value}; $('#pg-istats',v).textContent=CB.stats(e.target.value); }
    });
    v.onchange=mine(spec,e=>{ if(!e.target.matches('[data-pgtf]')||!e.target.value) return; const val=e.target.value; e.target.value=''; g(transform)(val); });
    v.onkeydown=mine(spec,e=>{ const r=e.target.closest('[data-pgclip]'); if(!r) return; const l=list();
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); ts.sel=Math.max(0,Math.min(l.length-1,ts.sel+(e.key==='ArrowDown'?1:-1))); CK.draft=null; paintList(); $(`[data-pgclip="${ts.sel}"]`,v)?.focus(); } });
    CK.save=save; CK.removeSnip=()=>{ const id=CK.edit&&CK.edit.id; closeSheet(); if(id) removeSnip(id); }; CK.mkFolder=mkFolder; CK.reload=reload; CK.dropClip=dropClip; CK.dropSnip=dropSnip;
    draw(); reload();
  };
  // Expand a template: the person fills its own variables; the API fills date, time, uuid and {{clipboard}} (the text this
  // page last copied, never a read of the system clipboard). Insert pastes the rendered text.
  function ckTemplate(item,text){
    const s=text!==undefined?text:ckText(item); if(!s) return; const vars=CB.templateVars(s), values={};
    sheet(`<h2>Expand Dynamic Template</h2><p class="sub">Fill in the prompt variables below to generate your customized snippet:</p><div class="fields" style="margin-top:12px">${vars.map((k,i)=>`<div class="fld"><label for="tv-${i}">${esc(k.replace(/_/g,' '))}</label><div class="input"><input id="tv-${i}" data-cktv="${esc(k)}" placeholder="Enter ${esc(k)}…"></div></div>`).join('')}</div>
      <div class="pg-prev"><span class="lbl">Preview</span><pre class="out" id="pg-tprev"></pre></div>
      <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-ckins>Insert / Paste</button></div>`);
    const render=async()=>{ const seq=++CK.tplSeq; $('#sheet').querySelectorAll('[data-cktv]').forEach(i=>{ values[i.dataset.cktv]=i.value; });
      const r=await CB.call('POST','/api/clipboard/snippets/render',CB.renderBody(s,values,CK.lastCopied));
      if(seq===CK.tplSeq&&r.ok&&r.data&&typeof r.data.rendered==='string'&&$('#pg-tprev')) $('#pg-tprev').textContent=r.data.rendered; };
    $('#sheet').oninput=e=>{ if(e.target.matches('[data-cktv]')) render(); };
    render(); setTimeout(()=>{ const i=$('[data-cktv]'); i&&i.focus(); },60);
  }
  // The sheets' own buttons (the prototype's data-pgsave and kin stay with fixture mode).
  document.addEventListener('click',e=>{ const q=s=>e.target.closest(s); let el;
    if(q('[data-cksave]')){ CK.save&&CK.save(); return; }
    if(q('[data-cksrm]')){ CK.removeSnip&&CK.removeSnip(); return; }
    if(q('[data-ckfold]')){ CK.mkFolder&&CK.mkFolder(); return; }
    if(q('[data-ckins]')){ const txt=$('#pg-tprev')?$('#pg-tprev').textContent:''; closeSheet(); ckPaste(txt); return; }
    if((el=q('[data-ckpal]'))){ pgPalPick(+el.dataset.ckpal); return; }
  });
  /* Quick paste (⌥V or ⌘⇧V in the studio): the clips or snippets the studio shows; 1–9 paste, ↑↓ move, ↵ picks, ⌫ removes. */
  const ckPalItems=()=>{ const ts=tstate(ckSpec()); return CB.paletteItems(CK.pal.snip,CK.clips,CK.pal.snip?CK.snips.filter(s=>ts.folder==='all'||s.folder_id===ts.folder):[],CK.pal.q); };
  pgPalette=function(){
    const snip=ckTab()==='Snippets'; CK.pal={i:0,q:'',snip};
    sheet(`<div class="pg-pal"><div class="input pg-palq"><span class="pre">${ico('search')}</span><input id="pg-palq" type="search" placeholder="Type to search clips, or press 1–9 to paste…" autocomplete="off" aria-label="Search clips" aria-controls="pg-pallist"><span class="kc">esc</span></div>
      <div id="pg-pallist" role="listbox" aria-label="${snip?'Snippets':'Clips'}"></div>
      <div class="pg-palfoot"><span><span class="kc">1</span>–<span class="kc">9</span> Paste</span><span><span class="kc">↑↓</span> Navigate</span><span><span class="kc">↵</span> Select</span><span><span class="kc">⌫</span> Delete</span><span class="pg-conc">${ico('shield')}Concealed Data Filtered</span></div></div>`,true);
    $('#sheet').classList.add('pg-palsheet');
    pgPalPaint(); setTimeout(()=>$('#pg-palq')?.focus(),60);
    $('#pg-palq').oninput=e=>{ CK.pal.q=e.target.value; CK.pal.i=0; pgPalPaint(); };
  };
  pgPalPaint=function(){ const l=$('#pg-pallist'); if(!l||!CK.pal) return; const it=ckPalItems();
    l.innerHTML=it.length?it.slice(0,25).map((x,i)=>`<div class="pg-palrow" role="option" aria-selected="${i===CK.pal.i}" data-ckpal="${i}">${i<9?`<span class="kc">${i+1}</span>`:'<span class="kc pg-blank"></span>'}<span class="well">${ico(x.type==='snippet'?'snip':x.kind==='link'?'link':x.kind==='code'?'code':x.kind==='image'?'img':'text')}</span><span class="tx">${esc(x.title)}</span>${x.pinned?`<span class="pg-pin">${ico('star')}</span>`:''}</div>`).join(''):'<p class="muted pg-empty">No items found matching your search</p>';
    hydrate(l); $('.pg-palrow[aria-selected="true"]',l)?.scrollIntoView({block:'nearest'}); };
  pgPalPick=function(i){ if(!CK.pal) return; const x=ckPalItems()[i]; if(!x) return; closeSheet(); CK.pal=null;
    if(ckFree()){ activate({label:'Clipboard history',icon:'clip'}); return; }
    if(x.type==='snippet'&&CB.hasTemplate(x.text)){ ckTemplate(x.raw); return; }
    ckPaste(x.text); };
  async function ckPalDelete(){ const it=ckPalItems(), x=it[CK.pal.i]; if(!x||ckFree()) return;
    if(!(x.type==='clip'?await CK.dropClip(x.id):await CK.dropSnip(x.id))) return;
    if(x.type==='clip') toast('Clip deleted'); else toast('Snippet removed');
    await ckLoad(); if(!CK.pal) return; CK.pal.i=Math.max(0,Math.min(CK.pal.i,ckPalItems().length-1)); pgPalPaint(); PG.clipApi&&st.spec===ckSpec()&&PG.clipApi.paintList(); }
  window.addEventListener('keydown',e=>{
    if(!CK.pal||!$('#sheet').classList.contains('on')||!$('#pg-pallist')) return;
    const it=ckPalItems(), qi=$('#pg-palq'), emptyQ=!qi||qi.value==='', stop=()=>{ e.preventDefault(); e.stopImmediatePropagation(); };
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){ stop(); CK.pal.i=Math.max(0,Math.min(Math.min(it.length,25)-1,CK.pal.i+(e.key==='ArrowDown'?1:-1))); pgPalPaint(); return; }
    if(e.key==='Enter'){ stop(); pgPalPick(CK.pal.i); return; }
    if(/^[1-9]$/.test(e.key)&&!e.metaKey&&!e.ctrlKey&&emptyQ){ stop(); pgPalPick(+e.key-1); return; }
    if((e.key==='Backspace'||e.key==='Delete')&&(e.metaKey||e.altKey||emptyQ)){ stop(); ckPalDelete(); return; }
    if(e.key==='Escape') CK.pal=null;
  },true);
}
