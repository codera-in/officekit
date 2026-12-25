/* ── Edit, Annotate & Sign PDF (Phase D3b): 1.0.190's editor (assets/officekit-pdf-editor.js mount) in the prototype's
   editor markup. The document lives in the local PDF workspace (/api/pdf-documents*); each change is a revision, so
   ⌘Z / ⇧⌘Z restore earlier revisions. 1.0.190's pure helpers (page geometry, annotation moves, drag previews, text-edit
   defaults) come from that file unchanged (OfficeKitPdfEditorCode). Certificate passwords and PINs are read once from
   their field and cleared; nothing about the document is logged or kept after Close. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'&&SPECS.pdf_editor){
  const H=OfficeKitPdfEditorCode, SPEC=SPECS.pdf_editor, NS='http://www.w3.org/2000/svg';
  const here=()=>st.view==='tool'&&st.spec===SPEC;
  const native=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const limit=(value,min,max)=>Math.min(max,Math.max(min,Number(value)||min));
  const MODES=[['annotate','Annotate'],['edit','Edit'],['sign','Sign']];
  const TOOLS={
    annotate:[['select','Select'],['freehand','Pen'],['highlight','Highlight'],['text','Text'],['shapes','Shapes'],['eraser','Eraser'],['pan','Pan']],
    edit:[['edit_text','Edit text'],['edit_image','Edit images'],['add_text','Add text'],['add_image','Add image'],['ocr','Recognise scanned text']],
    sign:[['signature','Signature appearance'],['certificate','Sign with certificate']],
  };
  const SHAPES=[['rectangle','Rectangle'],['circle','Circle'],['line','Line'],['arrow','Arrow'],['callout','Text callout']];
  const SHAPE_KEYS=SHAPES.map(([k])=>k);
  const TOOL_TITLES={text:'Text',freehand:'Pen',highlight:'Highlight',add_text:'Add text',add_image:'Add image',signature:'Signature appearance',...Object.fromEntries(SHAPES)};
  const STYLE_TOOLS=['text','add_text','freehand','circle','rectangle','line','highlight','arrow','callout','signature'];
  const TEXT_TOOLS=['text','callout','add_text'];
  const SELECT_TOOLS=['select','edit_text','edit_image','eraser'];
  const ZOOMS=[['width','Fit width'],['page','Fit page'],['0.5','50%'],['0.75','75%'],['1','100%'],['1.25','125%'],['1.5','150%'],['2','200%'],['3','300%'],['4','400%']];
  const modeOf=tool=>TOOLS.edit.some(([k])=>k===tool)?'edit':TOOLS.sign.some(([k])=>k===tool)?'sign':'annotate';

  // One document at a time, kept while the page is away (as 1.0.190 kept its tab) and released on Close or Replace.
  const S={document:null,name:'',page:1,revision:0,history:[0],cursor:0,tool:'select',mode:'annotate',lastShape:'rectangle',objects:[],selected:null,fit:'width',scale:1,previewScale:0,previewUrl:null,previewGeneration:0,
    busy:false,provider:null,placement:null,artifact:null,signedVerification:null,pendingEdit:null,dirty:false,ocrApply:null,railRevision:null,urls:new Set(),thumbnailUrls:new Set(),epoch:0,job:null,msg:'Choose a PDF to begin.',err:false,saved:''};
  let ui={}, railObserver=null, resizeObserver=null, uid=0;

  /* ── small builders in the prototype's markup ── */
  const node=(tag,text,cls)=>{ const el=document.createElement(tag); if(text!==undefined) el.textContent=text; if(cls) el.className=cls; return el; };
  const link=(label,action,parent,cls='')=>{ const a=node('a',label,`link ${cls}`.trim()); a.href='#'; a.setAttribute('role','button'); a.onclick=e=>{ e.preventDefault(); if(a.getAttribute('aria-disabled')!=='true') run(action); }; if(parent) parent.append(a); return a; };
  const field=(label,control,parent,sel)=>{ const f=node('div',undefined,'fld'), l=node('label',label), box=node('div',undefined,sel?'input sel':'input'); control.id=control.id||`pe-f${++uid}`; l.htmlFor=control.id; box.append(control); f.append(l,box); parent.append(f); return control; };
  const input=(label,type,value,parent)=>{
    const el=node('input'); el.type=type; if(value!==undefined) el.value=value;
    if(type==='checkbox'){ const l=node('label',undefined,'pe-check'); el.id=`pe-f${++uid}`; l.htmlFor=el.id; l.append(el,node('span',label)); parent.append(l); return el; }
    return field(label,el,parent); };
  const select=(label,items,parent)=>{ const el=node('select'); for(const [v,t] of items){ const o=node('option',t); o.value=v; el.append(o); } return field(label,el,parent,true); };
  const segment=(label,parent,cls='')=>{ const el=node('div',undefined,`seg ${cls}`.trim()); el.setAttribute('role','group'); el.setAttribute('aria-label',label); parent.append(el); return el; };
  const toggle=(label,parent)=>{ const b=node('button',label); b.type='button'; b.setAttribute('aria-pressed','false'); parent.append(b); return b; };
  const muted=text=>node('p',text,'faint pcx-cap');
  const disclosure=(parent,summary,open=false)=>{ const d=node('details',undefined,'pcx-coords'); d.append(node('summary',summary)); d.open=open; parent.append(d); return d; };
  const wrap=el=>el.closest('.fld,.pe-check')||el;

  /* ── status, requests, the busy guard ── */
  function status(message,error=false){ S.msg=message; S.err=error; if(error&&S.document) toast(message); paintBar(); }
  async function request(path,body,method='POST'){
    const init={method,cache:'no-store'}; if(body instanceof FormData) init.body=body; else if(body!==undefined){ init.headers={'Content-Type':'application/json'}; init.body=JSON.stringify(body); }
    const response=await window.fetch(OfficeKitApi.url(path),init);
    if(!response.ok){ let data; try{ data=await response.json(); }catch(_){ /* none */ } const detail=data&&data.detail;
      const message=typeof detail==='string'?detail:(detail&&detail.message||data&&data.error&&data.error.message||'The PDF operation failed. Review the selection and try again.');
      throw Error(response.status===409?`${message} Reopen the document if its revision changed.`:message); }
    return response;
  }
  const json=async(path,body,method)=>(await request(path,body,method)).json();
  async function run(action){ if(S.busy) return; S.busy=true; update(); try{ await action(); }catch(e){ status(e&&e.message||'The PDF operation failed. Review the selection and try again.',true); }finally{ S.busy=false; update(); } }
  const gated=fn=>()=>{ const t=BYID.pdf_editor; if(canRun(t)) return fn(); gate('PDF editor',toolIcon(t),()=>{ openTool(t.id,true); fn(); }); };

  /* ── the page: the drop zone, or head, toolbar, page list, page and settings ── */
  function build(v){
    railObserver&&railObserver.disconnect(); resizeObserver&&resizeObserver.disconnect(); railObserver=null; S.railRevision=null;
    ui={}; v.innerHTML='';
    if(!S.document){
      const t=BYID.pdf_editor, pad=node('div');
      pad.innerHTML=`<div class="tool"><p class="lede">${esc(SPEC.lede)}</p>${lockLine(t)}<div class="drop" data-drop><span class="di">${ico('pdf')}</span><div><b>Edit, annotate or sign a PDF</b><span>Drop a PDF here. Your originals are unchanged. · up to 64 MB</span></div><button class="btn" data-pe="open">${ico('plus')}Choose PDF…</button></div></div>`;
      v.append(pad); hydrate(v); paintBar(); return; }
    const root=node('div',undefined,'pcx-ed'); root.tabIndex=-1; ui.root=root; v.append(root);
    // Head: file name, pages, Replace… and Close; object list, page number and zoom at the right.
    const head=node('div',undefined,'pcx-edhead'); root.append(head);
    ui.name=node('b',S.name); ui.meta=node('span',`${S.document.page_count} ${S.document.page_count===1?'page':'pages'}`,'faint'); head.append(ui.name,ui.meta);
    ui.replace=link('Replace…',choose,head); ui.close=link('Close',clear,head);
    head.append(node('span',undefined,'pcx-sp'));
    ui.selected=node('select'); ui.selected.setAttribute('aria-label','Object'); ui.selected.dataset.pdfSelection=''; ui.objects=node('div',undefined,'input sel pcx-obj'); ui.objects.append(ui.selected); head.append(ui.objects);
    ui.selected.onchange=()=>{ S.selected=S.objects.find(o=>o.id===ui.selected.value)||null; showObject(); draw(); update(); };
    ui.more=link('Show more items',async()=>{ const r=await json(`${base()}/objects?page=${S.page}&revision=${S.revision}&offset=${S.objects.length}&limit=100`,undefined,'GET'); S.objects.push(...r.objects); fillObjects(r.objects); ui.more.hidden=r.objects.length<100; draw(); status(`${S.objects.length} selectable objects loaded.`); },head); ui.more.hidden=true;
    head.append(node('span','Page','faint'));
    ui.page=node('input'); ui.page.type='number'; ui.page.min=1; ui.page.setAttribute('aria-label','Page'); const pg=node('div',undefined,'input pcx-pgno'); pg.append(ui.page); head.append(pg);
    ui.page.onchange=()=>run(()=>changePage(Number(ui.page.value)));
    ui.count=node('span','','faint'); head.append(ui.count);
    ui.zoom=node('select'); ui.zoom.setAttribute('aria-label','Zoom'); for(const [v2,t2] of ZOOMS){ const o=node('option',t2); o.value=v2; ui.zoom.append(o); } const zm=node('div',undefined,'input sel pcx-zoom'); zm.append(ui.zoom); head.append(zm);
    ui.zoom.onchange=()=>{ const z=ui.zoom.value; if(z==='width'||z==='page'){ S.fit=z; layout(); refreshPreview(); } else setZoom(Number(z)); update(); };
    // Toolbar: modes, the mode's tools, undo and redo.
    const bar=node('div',undefined,'pcx-edbar'); root.append(bar);
    const modes=segment('Mode',bar); ui.modes={};
    for(const [k,l] of MODES){ const b=toggle(l,modes); b.onclick=()=>setMode(k); ui.modes[k]=b; }
    ui.tools={}; ui.groups={};
    for(const [mode,items] of Object.entries(TOOLS)){ const g=segment(`${MODES.find(([k])=>k===mode)[1]} tools`,bar); ui.groups[mode]=g;
      for(const [k,l] of items){ const b=toggle(l,g); b.onclick=()=>setTool(k==='shapes'?S.lastShape:k); ui.tools[k]=b; } }
    bar.append(node('span',undefined,'pcx-sp'));
    const hist=(label,glyph,title,dir)=>{ const b=node('button',glyph,'tbtn'); b.type='button'; b.title=title; b.setAttribute('aria-label',label); b.onclick=()=>run(()=>history(dir)); bar.append(b); return b; };
    ui.undo=hist('Undo','↶','Undo (⌘Z)',-1); ui.redo=hist('Redo','↷','Redo (⇧⌘Z)',1);
    // Work area.
    const main=node('div',undefined,'pcx-edmain'); root.append(main); ui.work=main;
    ui.thumbs=node('nav',undefined,'thumbs'); ui.thumbs.setAttribute('aria-label','Pages'); main.append(ui.thumbs);
    ui.thumbs.addEventListener('keydown',e=>{ if(!['ArrowUp','ArrowDown'].includes(e.key)||!S.document) return; e.preventDefault(); const p=S.page+(e.key==='ArrowDown'?1:-1); if(p>=1&&p<=S.document.page_count) run(async()=>{ await changePage(p); const b=ui.thumbs.querySelector(`[data-page="${p}"]`); if(b) b.focus(); }); });
    ui.stage=node('div',undefined,'pcx-stage'); main.append(ui.stage);
    ui.paper=node('div',undefined,'pg pcx-paper'); ui.image=node('img'); ui.image.alt='PDF page preview';
    ui.svg=document.createElementNS(NS,'svg'); ui.svg.setAttribute('tabindex','0'); ui.svg.setAttribute('role','application'); ui.svg.setAttribute('aria-label','PDF editing canvas. Use Place by coordinates for keyboard drawing.');
    ui.paper.append(ui.image,ui.svg); ui.stage.append(ui.paper);
    ui.side=node('aside',undefined,'pcx-side'); ui.side.setAttribute('aria-label','Selected tool settings'); ui.side.hidden=true; main.append(ui.side);
    const markDirty=()=>{ if(S.pendingEdit&&!S.dirty){ S.dirty=true; update(); } };
    ui.side.addEventListener('input',markDirty); ui.side.addEventListener('change',markDirty);
    // The style controls are re-attached for every tool that draws.
    ui.style=node('div',undefined,'pcx-g4');
    ui.main=input('Color','color','#185c89',ui.style); ui.outer=input('Outline color','color','#ffffff',ui.style);
    ui.stroke=input('Line width','number',2,ui.style); ui.stroke.min=1; ui.stroke.max=24;
    ui.outerWidth=input('Outline width','number',0,ui.style); ui.outerWidth.min=0; ui.outerWidth.max=24;
    pointer();
    resizeObserver=typeof ResizeObserver==='undefined'?null:new ResizeObserver(()=>requestAnimationFrame(()=>{ if(!ui.stage||!ui.stage.isConnected) return; layout(); refreshPreview(); })); resizeObserver&&resizeObserver.observe(ui.stage);
    if(S.previewUrl) ui.image.src=S.previewUrl;
    setTool(S.tool); layout(); draw(); update(); thumbnails();
  }
  function fillObjects(list){ for(const obj of list){ const o=node('option',`${obj.kind}: ${(obj.text||obj.id).slice(0,45)}`); o.value=obj.id; ui.selected.append(o); } }
  function primaryAction(){
    if(!S.document) return null;
    if(S.tool==='certificate'){
      if(S.artifact&&S.signedVerification) return {label:'Download PDF',action:exportPdf,ic:'download'};
      return S.provider?{label:'Sign PDF',action:()=>ui.performSign(),disabled:S.document.permissions&&S.document.permissions.can_sign===false}:{label:'Read certificates',action:()=>ui.readCertificates()};
    }
    if(S.tool==='ocr') return S.ocrApply?{label:'Apply reviewed text',action:S.ocrApply}:{label:'Recognise this page',action:()=>ui.recognise()};
    if(S.pendingEdit&&S.dirty) return {label:'Apply edit',action:S.pendingEdit};
    return {label:'Download PDF',action:exportPdf,ic:'download'};
  }
  // The bottom bar: the status (with Cancel while a job runs) and exactly one primary action.
  function paintBar(){
    if(!here()) return;
    const a=primaryAction(), m=S.msg?`<span ${S.err?'role="alert"':''}>${esc(S.msg)}</span>`:'';
    const cancel=S.job?' <a class="link" href="#" role="button" data-pe-cancel aria-label="Cancel operation">Cancel</a>':'';
    ownBar((S.busy&&!S.err?'<span class="spin"></span>':'')+m+cancel,a?[{l:a.label,p:1,ic:a.ic,dis:S.busy||!!a.disabled,fn:gated(()=>run(a.action))}]:[],S.err&&S.document?'bad':'');
  }
  function update(){
    if(!here()) return;
    if(!S.document||!ui.root){ paintBar(); return; }
    ui.replace.setAttribute('aria-disabled',String(S.busy)); ui.close.setAttribute('aria-disabled',String(S.busy));
    for(const [k,b] of Object.entries(ui.modes)) b.setAttribute('aria-pressed',String(S.mode===k));
    for(const [m,g] of Object.entries(ui.groups)) g.hidden=S.mode!==m;
    ui.undo.disabled=S.busy||S.cursor===0; ui.redo.disabled=S.busy||S.cursor===S.history.length-1;
    ui.objects.hidden=!SELECT_TOOLS.includes(S.tool); ui.more.hidden=ui.objects.hidden||S.objects.length<100;
    ui.page.disabled=S.busy; ui.page.max=S.document.page_count; ui.page.value=S.page; ui.count.textContent=`of ${S.document.page_count}`;
    ui.zoom.value=S.fit||String(S.scale); if(ui.zoom.selectedIndex<0) ui.zoom.value='width';
    const canEdit=!(S.document.permissions&&S.document.permissions.can_edit===false), canSign=!(S.document.permissions&&S.document.permissions.can_sign===false);
    for(const [k,b] of Object.entries(ui.tools)){ b.setAttribute('aria-pressed',String(k==='shapes'?SHAPE_KEYS.includes(S.tool):S.tool===k)); b.disabled=S.busy||(k==='certificate'&&!canSign)||(!['certificate','pan','select'].includes(k)&&!canEdit); }
    if(ui.remove) ui.remove.hidden=!S.selected;
    ui.work.style.gridTemplateColumns=`120px minmax(0,1fr)${ui.side.hidden?'':' 280px'}`;
    ui.paper.style.cursor=S.tool==='pan'?'grab':SELECT_TOOLS.includes(S.tool)?'default':'crosshair';
    ui.root.setAttribute('aria-busy',String(S.busy));
    paintBar();
  }

  /* ── open, release, render ── */
  const pickPdf=()=>new Promise(res=>{ const i=document.createElement('input'); i.type='file'; i.accept='.pdf,application/pdf'; i.onchange=()=>res(i.files&&i.files[0]||null); i.click(); });
  // 1.0.190 chose the original through the native panel in the app (a read selection) and the page's picker elsewhere.
  async function choose(){
    const inv=native();
    if(inv){ const sel=await inv('file_selection_open',{mode:'files',access:'read'}); if(!sel) return; const body=new FormData(); body.append('selection_id',sel.id); await load(body,(sel.displayNames&&sel.displayNames[0])||'Selected PDF'); return; }
    const f=await pickPdf(); if(f) await openFile(f);
  }
  async function openFile(f){ if(f.size>64*1024*1024) throw Error('Choose a PDF smaller than 64 MB.'); const body=new FormData(); body.append('file',f); await load(body,f.name); }
  async function load(body,name){
    status('Opening PDF…'); const doc=await json('/api/pdf-documents',body); await release();
    Object.assign(S,{document:doc,name,revision:doc.revision,history:[doc.revision],cursor:0,page:1,fit:'width',scale:1,previewScale:0,mode:'annotate',tool:'select',saved:''}); S.epoch++;
    if(here()) build($('#v-tool'));
    await render();
    status(doc.permissions&&doc.permissions.can_edit===false?'This signed document is read-only for editing. Permitted additional signing remains available.':'PDF ready. Choose a tool to begin.');
  }
  async function release(tell=true){
    S.epoch++; S.previewGeneration++; for(const u of S.urls) URL.revokeObjectURL(u); S.urls.clear(); S.thumbnailUrls.clear();
    const doc=S.document;
    Object.assign(S,{previewUrl:null,previewScale:0,railRevision:null,document:null,provider:null,selected:null,artifact:null,placement:null,signedVerification:null,pendingEdit:null,dirty:false,ocrApply:null,tool:'select',mode:'annotate',objects:[],job:null});
    if(doc&&tell) try{ await request(`/api/pdf-documents/${encodeURIComponent(doc.id)}`,undefined,'DELETE'); }catch(_){ /* already gone */ }
  }
  async function clear(tell){ await release(tell); S.name=''; if(here()) build($('#v-tool')); status('Choose a PDF to begin.'); }
  // The engine that held the open PDF ended (ui/wire/helper.js): close it here without asking the engine.
  window.OfficeKitPdfOpen=Object.freeze({open:()=>!!S.document,forget:()=>{ S.busy=false; return clear(false); }});
  const base=()=>`/api/pdf-documents/${encodeURIComponent(S.document.id)}`;
  const geometry=()=>S.document.pages.find(p=>p.page===S.page)||S.document.pages[S.page-1];
  async function render(){
    const epoch=S.epoch, objects=await json(`${base()}/objects?page=${S.page}&revision=${S.revision}`,undefined,'GET'); if(epoch!==S.epoch) return;
    S.previewScale=0; if(S.previewUrl){ URL.revokeObjectURL(S.previewUrl); S.urls.delete(S.previewUrl); S.previewUrl=null; if(ui.image) ui.image.removeAttribute('src'); }
    S.objects=objects.objects||[]; S.selected=null; S.pendingEdit=null; S.dirty=false;
    if(here()&&ui.root){ ui.selected.replaceChildren(); const ph=node('option','Items on this page'); ph.value=''; ui.selected.append(ph); fillObjects(S.objects);
      if(SELECT_TOOLS.includes(S.tool)) setTool(S.tool); layout(); draw(); update(); }
    await refreshPreview(true);
    thumbnails();
  }
  // Every page is listed; page images load as they scroll into view.
  async function loadThumbnail(b){
    if(b.dataset.loaded||!S.document) return; b.dataset.loaded='true'; const page=Number(b.dataset.page), epoch=S.epoch;
    try{ const blob=await (await request(`${base()}/previews/${page}?revision=${S.revision}&scale=.15`,undefined,'GET')).blob(); if(epoch!==S.epoch||!b.isConnected) return;
      const url=URL.createObjectURL(blob); S.urls.add(url); S.thumbnailUrls.add(url); const img=node('img'); img.alt=''; img.src=url; b.querySelector('.pe-thumb').replaceChildren(img); }
    catch(_){ delete b.dataset.loaded; }
  }
  function thumbnails(){
    if(!S.document||!here()||!ui.thumbs) return;
    if(S.railRevision!==S.revision||!ui.thumbs.childElementCount){
      S.railRevision=S.revision; railObserver&&railObserver.disconnect();
      for(const u of S.thumbnailUrls){ URL.revokeObjectURL(u); S.urls.delete(u); } S.thumbnailUrls.clear(); ui.thumbs.replaceChildren();
      railObserver=typeof IntersectionObserver==='undefined'?null:new IntersectionObserver(es=>{ for(const e of es) if(e.isIntersecting){ railObserver&&railObserver.unobserve(e.target); loadThumbnail(e.target); } },{root:ui.thumbs,rootMargin:'200px 0px'});
      for(let p=1;p<=S.document.page_count;p++){ const b=node('button',undefined,'pg pe-pg'); b.type='button'; b.dataset.page=p; b.setAttribute('aria-label',`Page ${p}`); b.append(node('span',undefined,'pe-thumb'),node('span',String(p),'pe-num'));
        b.onclick=()=>run(async()=>{ await changePage(p); b.focus(); }); ui.thumbs.append(b); if(railObserver) railObserver.observe(b); else if(Math.abs(p-S.page)<=2) loadThumbnail(b); }
    }
    for(const b of ui.thumbs.children){ const cur=Number(b.dataset.page)===S.page; b.setAttribute('aria-current',cur?'page':'false'); if(cur&&b.scrollIntoView) b.scrollIntoView({block:'nearest'}); }
  }
  function pageSize(){ const g=geometry(), c=g.crop_box||[0,0,g.width,g.height], w=c[2]-c[0], h=c[3]-c[1]; return (g.rotation||0)%180!==0?{width:h,height:w}:{width:w,height:h}; }
  function stageArea(){ const s=getComputedStyle(ui.stage), px=(parseFloat(s.paddingLeft)||0)+(parseFloat(s.paddingRight)||0), py=(parseFloat(s.paddingTop)||0)+(parseFloat(s.paddingBottom)||0); return {width:Math.max(1,ui.stage.clientWidth-px),height:Math.max(1,ui.stage.clientHeight-py)}; }
  const currentScale=()=>{ const size=pageSize(), a=stageArea(); return S.fit==='width'?a.width/size.width:S.fit==='page'?Math.min(a.width/size.width,a.height/size.height):S.scale; };
  const previewResolution=()=>Math.min(4,Math.max(1,Math.ceil(currentScale()*(window.devicePixelRatio||1)*4)/4));
  async function refreshPreview(force=false){
    if(!S.document||!here()||!ui.root) return; const scale=previewResolution(); if(!force&&scale===S.previewScale) return;
    const gen=++S.previewGeneration, epoch=S.epoch; S.previewScale=scale;
    try{ const blob=await (await request(`${base()}/previews/${S.page}?revision=${S.revision}&scale=${scale.toFixed(2)}`,undefined,'GET')).blob();
      if(epoch!==S.epoch||gen!==S.previewGeneration) return; const url=URL.createObjectURL(blob);
      if(S.previewUrl){ URL.revokeObjectURL(S.previewUrl); S.urls.delete(S.previewUrl); } S.previewUrl=url; S.urls.add(url); if(ui.image) ui.image.src=url; }
    catch(e){ if(epoch===S.epoch&&gen===S.previewGeneration){ S.previewScale=0; if(!S.previewUrl) status(`Page preview failed: ${e.message}`,true); } }
  }
  function layout(){ if(!S.document||!ui.root) return; const size=pageSize(); ui.svg.setAttribute('viewBox',`0 0 ${size.width} ${size.height}`); ui.paper.style.width=`${size.width*currentScale()}px`; }
  function setZoom(value){ S.fit=null; S.scale=limit(value,.25,4); layout(); refreshPreview(); }
  async function changePage(page){ if(!Number.isInteger(page)||page<1||page>S.document.page_count) throw Error('Choose a page within this document.'); S.page=page; await render(); if(['certificate','ocr'].includes(S.tool)) setTool(S.tool); }

  /* ── revisions: every change is one; undo and redo restore earlier ones ── */
  async function history(dir){ const cursor=S.cursor+dir; const r=await json(`${base()}/revisions`,{base_revision:S.revision,restore_revision:S.history[cursor]}); S.cursor=cursor; S.revision=r.revision; S.artifact=null; S.signedVerification=null; await render(); status('Revision restored. New edits and signing use this restored document.'); }
  function encodeOperation(op){
    if(op.kind) return op;
    const source=op.annotation||op, rect=[source.x,source.y,source.x+source.width,source.y+source.height];
    const common={kind:op.type==='annotation_add'?'annotation':op.type,page:source.page};
    if(rect.every(Number.isFinite)) common.rect=rect;
    for(const k of ['object_id','text','font_size','color','outer_color','outer_width','stroke_width']) if(source[k]!==undefined) common[k]=source[k];
    if(source.image_data) common.image_base64=source.image_data.split(',')[1];
    if(op.annotation&&op.annotation.kind==='image') common.kind='add_image';
    if(op.font_fallback) common.font=op.font_fallback;
    if(op.type==='image_change') common.action=op.delete?'delete':source.image_data?'replace':'move';
    if(op.annotation&&source.kind!=='image'){ common.annotation_type=source.kind; common.points=(source.points||[]).map(p=>[p.x,p.y]); if(['arrow','line'].includes(source.kind)&&common.points.length<2) common.points=[[rect[0],rect[1]],[rect[2],rect[3]]]; }
    if(op.type==='annotation_delete'){ common.kind='annotation'; common.action='delete'; }
    return common;
  }
  async function mutate(ops){ const r=await json(`${base()}/revisions`,{base_revision:S.revision,operations:ops.map(encodeOperation)}); S.revision=r.revision??r.id; S.history.splice(S.cursor+1); S.history.push(S.revision); S.cursor=S.history.length-1; S.artifact=null; S.saved=''; await render(); status('Changes applied. The original PDF is unchanged.'); }

  /* ── tools and their settings ── */
  function setMode(mode){ if(S.mode===mode&&modeOf(S.tool)===mode) return; setTool(mode==='edit'?'edit_text':mode==='sign'?'signature':'select'); }
  function setTool(tool){
    S.tool=tool; S.mode=modeOf(tool); if(SHAPE_KEYS.includes(tool)) S.lastShape=tool; S.selected=null; S.pendingEdit=null; S.dirty=false; S.ocrApply=null;
    if(!ui.root) return; ui.remove=null; ui.side.replaceChildren(); ui.side.hidden=['select','pan','eraser'].includes(tool);
    if(tool==='certificate') signPanel(); else if(tool==='ocr') ocrPanel();
    else if(tool==='edit_text'||tool==='edit_image') ui.side.append(node('h2',tool==='edit_text'?'Edit text':'Edit images'),node('p',tool==='edit_text'?'Click text on the page, or choose it in the Object list.':'Click an image on the page, or choose it in the Object list. Unsupported objects show a reason.','muted'));
    else if(!ui.side.hidden) placementPanel(tool);
    if(ui.selected) ui.selected.value='';
    draw(); update();
  }
  function precise(parent,values={}){
    const group=node('div',undefined,'pcx-g4'); parent.append(group); const g=geometry(), c=g.crop_box||[0,0,g.width,g.height], f={};
    for(const [k,v] of [['x',c[0]+Math.min(36,g.width/4)],['y',c[1]+Math.min(36,g.height/4)],['width',Math.min(160,g.width/2)],['height',Math.min(40,g.height/4)]]){
      f[k]=input(k[0].toUpperCase()+k.slice(1),'number',values[k]??v,group); f[k].min=0; f[k].max=k==='x'||k==='width'?c[2]:c[3]; f[k].step='.5'; }
    const get=()=>Object.fromEntries(Object.entries(f).map(([k,v])=>[k,Number(v.value)]));
    get.set=value=>{ for(const k of Object.keys(f)) f[k].value=value[k]; }; get.onchange=cb=>{ for(const x of Object.values(f)) x.oninput=cb; };
    return get;
  }
  const verifyLink=parent=>{ const p=node('p','','faint pcx-cap'); link('Check existing signatures',verify,p); parent.append(p); };
  function placementPanel(tool){
    ui.text=ui.font=ui.imageFile=ui.signatureKind=null;
    ui.side.append(node('h2',TOOL_TITLES[tool]||'Precise placement'));
    if(SHAPE_KEYS.includes(tool)){ const sh=segment('Shape',ui.side,'pcx-shapes'); for(const [k,l] of SHAPES){ const b=toggle(l,sh); b.setAttribute('aria-pressed',String(k===tool)); b.onclick=()=>setTool(k); } }
    ui.side.append(muted(tool==='signature'?'Draw your signature on the page, or use an image.':'Drag on the page to place it.'));
    if(TEXT_TOOLS.includes(tool)){ ui.text=input('Text','text','Note',ui.side); ui.text.maxLength=10000; ui.font=input('Text size','number',14,ui.side); ui.font.min=6; ui.font.max=120; }
    if(tool==='signature') ui.signatureKind=select('Appearance source',[['draw','Draw signature on page'],['image','Use signature image']],ui.side);
    if(['add_image','signature'].includes(tool)){ ui.imageFile=input('Image file','file',undefined,ui.side); ui.imageFile.accept='image/png,image/jpeg';
      if(tool==='signature'){ wrap(ui.imageFile).hidden=true; ui.signatureKind.onchange=()=>{ wrap(ui.imageFile).hidden=ui.signatureKind.value!=='image'; }; } }
    if(STYLE_TOOLS.includes(tool)){ for(const el of [ui.outer,ui.stroke,ui.outerWidth]) wrap(el).hidden=tool==='add_text'; ui.side.append(ui.style); }
    const coords=disclosure(ui.side,'Place by coordinates'); coords.append(muted('X, Y, Width and Height in PDF points.')); const get=precise(coords); link('Place on page',()=>place(get()),coords,'acc');
    if(tool==='signature'){ ui.side.append(muted('This is a visual signature only. Use Sign with certificate for a cryptographic signature.')); verifyLink(ui.side); }
  }
  function imageData(file){ if(!file) throw Error('Choose an image file first.'); if(file.size>8*1024*1024) throw Error('Choose an image smaller than 8 MB.');
    return new Promise((res,rej)=>{ const r=new FileReader(); r.onload=()=>res(r.result); r.onerror=()=>rej(Error('The image could not be read.')); r.readAsDataURL(file); }); }
  async function place(rect,points){
    const tool=S.tool; let op;
    if(tool==='certificate'){ S.placement={page:S.page,...rect}; ui.signaturePlacement&&ui.signaturePlacement.set(rect); draw(); status('Certificate signature position selected.'); return; }
    const drawn=tool==='signature'&&ui.signatureKind&&ui.signatureKind.value==='draw';
    if(drawn&&(!points||points.length<2)) throw Error('Draw the signature on the page, or choose a signature image.');
    const common={page:S.page,...rect}, file=ui.imageFile&&ui.imageFile.files[0];
    if(tool==='add_text') op={type:'add_text',...common,text:ui.text.value,font_size:Number(ui.font.value),color:ui.main.value};
    else if(tool==='add_image') op={type:'add_image',...common,image_data:await imageData(file)};
    else op={type:'annotation_add',annotation:{...common,kind:drawn?'freehand':tool==='signature'?'image':tool,text:ui.text&&ui.text.value||'',font_size:Number(ui.font&&ui.font.value||14),color:ui.main.value,outer_color:ui.outer.value,stroke_width:Number(ui.stroke.value),outer_width:Number(ui.outerWidth.value),...(points?{points}:{}),...(tool==='signature'&&!drawn?{image_data:await imageData(file)}:{})}};
    await mutate([op]); setTool(modeOf(tool)==='annotate'?'select':tool);
  }
  function draw(){
    if(!ui.svg) return; ui.svg.replaceChildren(); if(!S.document) return;
    for(const obj of S.objects){ const a=H.displayPoint(obj.x,obj.y+obj.height,geometry()), b=H.displayPoint(obj.x+obj.width,obj.y,geometry()), r=document.createElementNS(NS,'rect');
      for(const [k,v] of Object.entries({x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(b.x-a.x),height:Math.abs(b.y-a.y),fill:'transparent',stroke:S.selected&&S.selected.id===obj.id?'var(--accent)':'transparent','stroke-width':2,'vector-effect':'non-scaling-stroke'})) r.setAttribute(k,v);
      r.dataset.objectId=obj.id; ui.svg.append(r); }
    if(S.tool==='certificate'&&S.placement&&S.placement.page===S.page){ const p=S.placement, d=H.previewDescriptor('certificate',[{x:p.x,y:p.y},{x:p.x+p.width,y:p.y+p.height}],geometry()), r=document.createElementNS(NS,d.tag);
      for(const [k,v] of Object.entries({...d.attrs,stroke:'var(--accent)','stroke-dasharray':'6 3','stroke-width':2,'pointer-events':'none'})) r.setAttribute(k,v); r.dataset.signaturePlacement=''; ui.svg.append(r); }
  }
  const rectOf=r=>[r.x,r.y,r.x+r.width,r.y+r.height];
  function showObject(){
    ui.side.replaceChildren(); ui.remove=null; S.pendingEdit=null; S.dirty=false; ui.side.hidden=!S.selected;
    if(!S.selected){ if(['edit_text','edit_image'].includes(S.tool)) setTool(S.tool); return; }
    const obj=S.selected; ui.side.append(node('h2',`Selected ${obj.kind}`));
    if(S.document.permissions&&S.document.permissions.can_edit===false){ ui.side.append(node('p','This signed document is read-only for editing.','muted')); return; }
    if(!obj.editable){ ui.side.append(node('div',obj.reason||'This object cannot be edited safely.','pcx-note warn')); return; }
    let get; const position=()=>{ const d=disclosure(ui.side,'Position and size'); d.append(muted('PDF points. Arrow keys nudge a selected image or annotation.')); get=precise(d,obj); };
    if(obj.kind==='text'){
      const text=node('textarea',undefined,'ta'); text.value=obj.text||''; text.maxLength=10000; text.setAttribute('aria-label','Text content'); ui.side.append(text);
      const d=H.textEditDefaults(obj), fb=select('Replacement font',H.REPLACEMENT_FONTS,ui.side); fb.value=d.font; const size=input('Text size','number',d.fontSize,ui.side);
      ui.side.append(muted(d.note)); position();
      S.pendingEdit=()=>{ if(!fb.value) throw Error('Choose a replacement font before editing existing text.'); return mutate([{type:'replace_text',object_id:obj.id,page:S.page,...get(),text:text.value,font_size:Number(size.value),color:d.color,font_fallback:fb.value}]); };
    }else if(obj.kind==='image'){
      const image=input('Replacement image','file',undefined,ui.side); image.accept='image/png,image/jpeg';
      const rot=select('Rotate image',[['','No rotation'],['90','90° clockwise'],['180','180°'],['270','270° clockwise']],ui.side);
      const crop=disclosure(ui.side,'Crop image · intrinsic pixels'), cg=node('div',undefined,'pcx-g4'); crop.append(cg); const f={}; for(const k of ['left','top','right','bottom']) f[k]=input(k[0].toUpperCase()+k.slice(1),'number',0,cg);
      position();
      // One Apply edit sends what changed, in order: replace or move, then rotate, then crop.
      S.pendingEdit=async()=>{ const r=get(), rect=rectOf(r), ops=[], moved=['x','y','width','height'].some(k=>Math.abs(r[k]-obj[k])>1e-6);
        if(image.files[0]) ops.push({type:'image_change',object_id:obj.id,page:S.page,...r,image_data:await imageData(image.files[0])}); else if(moved) ops.push({type:'image_change',object_id:obj.id,page:S.page,...r});
        if(rot.value) ops.push({kind:'image_change',object_id:obj.id,page:S.page,action:'rotate',rotation_delta:Number(rot.value),rect});
        const cv=['left','top','right','bottom'].map(k=>Number(f[k].value)); if(cv.some(Boolean)) ops.push({kind:'image_change',object_id:obj.id,page:S.page,action:'crop',image_crop:cv,rect});
        if(!ops.length) throw Error('Change the image, its position, rotation or crop first.'); return mutate(ops); };
    }else if(obj.kind==='annotation'){
      const text=input('Annotation text','text',obj.text||'',ui.side); text.maxLength=10000;
      const style=node('div',undefined,'pcx-g4'); ui.side.append(style);
      const color=input('Color','color',obj.color||ui.main.value,style), outer=input('Outline color','color',obj.outer_color||ui.outer.value,style), stroke=input('Line width','number',obj.stroke_width||2,style), ow=input('Outline width','number',obj.outer_width||0,style);
      position();
      S.pendingEdit=()=>mutate([H.annotationChange(obj,rectOf(get()),{text:text.value,color:color.value,outer_color:outer.value,stroke_width:Number(stroke.value),outer_width:Number(ow.value)})]);
    }
    if(['image','annotation'].includes(obj.kind)){ ui.remove=link('Delete selected',remove,ui.side,'red'); }
  }
  async function remove(){
    if(!S.selected) return; if(!['image','annotation'].includes(S.selected.kind)) throw Error('Use Edit text to change original text. Eraser removes annotations only.');
    await mutate([{type:S.selected.kind==='image'?'image_change':'annotation_delete',page:S.page,object_id:S.selected.id,...(S.selected.kind==='image'?{delete:true}:{})}]);
    setTool(S.tool==='eraser'?'eraser':'select');
  }
  // Drawing on the page: drag places a shape, a pen line or a signature; the select tools pick objects.
  function pointer(){
    let drag=null; const svg=ui.svg, ink=()=>S.tool==='freehand'||S.tool==='signature'&&ui.signatureKind&&ui.signatureKind.value==='draw';
    svg.addEventListener('pointerdown',e=>{
      if(S.busy||!S.document||e.button!==0) return; const id=e.target.dataset&&e.target.dataset.objectId;
      if(id&&SELECT_TOOLS.includes(S.tool)){ S.selected=S.objects.find(o=>o.id===id); ui.selected.value=id;
        if(S.tool==='eraser'){ if(S.selected.kind==='annotation') run(remove); else status('Eraser removes annotations only. Original content is unchanged.'); }
        else{ showObject(); draw(); update(); } return; }
      if(['select','edit_text','edit_image','ocr','eraser'].includes(S.tool)) return;
      const p=H.pointInPage(e.clientX,e.clientY,svg.getBoundingClientRect(),geometry()); drag={p,points:[p],cx:e.clientX,cy:e.clientY,left:ui.stage.scrollLeft,top:ui.stage.scrollTop}; svg.setPointerCapture(e.pointerId); });
    svg.addEventListener('pointermove',e=>{
      if(!drag) return;
      if(S.tool==='pan'){ ui.stage.scrollLeft=drag.left-(e.clientX-drag.cx); ui.stage.scrollTop=drag.top-(e.clientY-drag.cy); return; }
      if(ink()&&drag.points.length<1000) drag.points.push(H.pointInPage(e.clientX,e.clientY,svg.getBoundingClientRect(),geometry()));
      draw(); const end=H.pointInPage(e.clientX,e.clientY,svg.getBoundingClientRect(),geometry()), d=H.previewDescriptor(S.tool,ink()?[...drag.points,end]:[drag.p,end],geometry());
      for(const [color,width] of [[ui.outer.value,Number(ui.stroke.value)+2*Number(ui.outerWidth.value)],[ui.main.value,Number(ui.stroke.value)]]){ const s=document.createElementNS(NS,d.tag);
        for(const [k,v] of Object.entries({...d.attrs,stroke:color,color,'stroke-width':width,'pointer-events':'none'})) s.setAttribute(k,v); s.dataset.dragPreview=S.tool; svg.append(s); } });
    svg.addEventListener('pointerup',e=>{
      if(!drag) return; const start=drag; drag=null; if(S.tool==='pan') return;
      const end=H.pointInPage(e.clientX,e.clientY,svg.getBoundingClientRect(),geometry()), points=ink()?[...start.points,end]:[start.p,end], c=geometry().crop_box||[0,0,geometry().width,geometry().height];
      const x=Math.min(...points.map(p=>p.x)), y=Math.min(...points.map(p=>p.y));
      const rect={x,y,width:Math.min(c[2]-x,Math.max(1,Math.max(...points.map(p=>p.x))-x)),height:Math.min(c[3]-y,Math.max(1,Math.max(...points.map(p=>p.y))-y))};
      if(rect.width<=0||rect.height<=0) return; run(()=>place(rect,points)); });
    svg.addEventListener('pointercancel',()=>{ drag=null; });
  }

  /* ── jobs (export, signing, verification, OCR): polled, with Cancel ── */
  // For Activity (Phase E), as 1.0.190 started one per job: "PDF operation", its state and times; never the document.
  const RUNS=OfficeKitTasks.recorder();
  window.OfficeKitPdfEditorRuns=Object.freeze({list:RUNS.list});
  async function poll(job){
    S.job=job.id; update();
    const run=RUNS.start('pdf_editor','PDF operation',{cancel});
    try{
      while(!['ready','completed','failed','cancelled'].includes(job.state)){ status(job.phase||'Processing PDF…'); await new Promise(r=>setTimeout(r,500)); if(!S.document) throw Error('Workspace closed.'); job=await json(`/api/pdf-workspace-jobs/${encodeURIComponent(job.id)}`,undefined,'GET'); }
      if(job.state==='failed') throw Error(typeof job.error==='string'?job.error:'The operation failed. Review the document and try again.');
      if(job.state==='cancelled'){ RUNS.end(run,'cancelled'); throw Error('Operation cancelled.'); }
      RUNS.end(run,'done');
      return job;
    }catch(e){ if(run.state==='running') RUNS.end(run,'failed',{error:e&&e.message||'PDF operation failed.'}); throw e; }
    finally{ S.job=null; update(); }
  }
  async function cancel(){ if(!S.job) return; await json(`/api/pdf-workspace-jobs/${encodeURIComponent(S.job)}/cancellations`,{}); status('Cancellation requested.'); }
  async function download(ref){
    const blob=await (await request(`/api/pdf-workspace-artifacts/${encodeURIComponent(ref)}`,undefined,'GET')).blob();
    const o=await resultSave(blob,'edited.pdf');
    if(o.state==='cancelled'){ status('Save cancelled.'); return; }
    S.saved=o.name; status(o.state==='saved'?`Saved ${o.name}.`:'Download started.');
  }
  async function exportPdf(){ if(S.artifact){ await download(S.artifact); return; } status('Preparing PDF…'); const job=await poll(await json(`${base()}/exports`,{revision:S.revision})); if(!job.result_ref) throw Error('No completed PDF was returned.'); S.artifact=job.result_ref; S.signedVerification=null; await download(job.result_ref); }
  function signPanel(){
    S.provider=null; ui.side.append(node('h2','Sign with certificate'));
    const inv=native();
    const kind=select('Certificate source',[['pkcs12','Certificate file (.p12 / .pfx)'],['pkcs11','USB DSC token']],ui.side);
    const certFile=input('Certificate file','file',undefined,ui.side); certFile.accept='.p12,.pfx'; let certSel=null;
    const chosen=node('p','','faint pcx-cap'); const certLink=link('Choose certificate…',async()=>{ certSel=await chooseCertificate(); if(certSel){ chosen.textContent=`${certSel.name||'Certificate selected'} · `; chosen.append(certLink); certLink.textContent='Choose another…'; } },chosen);
    ui.side.append(chosen); chosen.hidden=!inv; wrap(certFile).hidden=!!inv;
    const secret=input('Certificate password / token PIN','password','',ui.side); secret.autocomplete='off'; secret.maxLength=1024;
    const certs=select('Certificate',[['','Read certificates first']],ui.side); const detail=node('p',undefined,'faint pcx-cap'); detail.style.whiteSpace='pre-line'; ui.side.append(detail);
    kind.onchange=()=>{ wrap(certFile).hidden=kind.value==='pkcs11'||!!inv; chosen.hidden=kind.value==='pkcs11'||!inv; S.provider=null; secret.value=''; detail.textContent=kind.value==='pkcs11'?'Select installed compatible token middleware through the native picker. Your private key stays on the token.':''; update(); };
    ui.readCertificates=async()=>{
      S.provider=null; let provider;
      if(kind.value==='pkcs11'){ secret.value=''; if(!inv) throw Error('USB token signing requires the desktop app and compatible installed middleware.'); provider=await inv('pdf_signing_provider_open'); if(!provider) return; }
      else{ if(!certSel&&!certFile.files[0]){ secret.value=''; throw Error('Choose a .p12 or .pfx certificate.'); } const body=new FormData(); body.append('kind','pkcs12');
        if(certSel) body.append('selection_id',certSel.selection_id); else{ if(certFile.files[0].size>2*1024*1024){ secret.value=''; throw Error('Choose a certificate smaller than 2 MB.'); } body.append('file',certFile.files[0]); }
        body.append('password',secret.value); secret.value=''; provider=await json('/api/pdf-signing-providers',body); }
      S.provider=provider; certs.replaceChildren(); for(const c of provider.certificates||[]){ const o=node('option',c.subject||c.id); o.value=c.id; certs.append(o); }
      detail.textContent=(provider.certificates||[]).map(c=>`${c.subject||''} · Issuer: ${c.issuer||'Unavailable'} · Valid: ${c.valid_from||'Unavailable'} — ${c.valid_until||'Unavailable'}`).join('\n');
      status('Review the certificate, then enter the password or PIN again to sign.');
    };
    const visible=input('Visible signature (drag on the page)','checkbox',undefined,ui.side); visible.checked=true;
    const coords=disclosure(ui.side,'Place by coordinates'); const get=precise(coords,S.placement&&S.placement.page===S.page?S.placement:{}); ui.signaturePlacement=get;
    const sync=()=>{ S.placement=visible.checked?{page:S.page,...get()}:null; draw(); }; get.onchange(sync); visible.onchange=()=>{ coords.hidden=!visible.checked; sync(); }; sync();
    const reason=input('Reason (optional)','text','',ui.side); reason.maxLength=200;
    const note=muted('Signing checks integrity on this Mac. Trust, revocation and timestamp results are reported separately; no online checks are requested. '); link('Check existing signatures',verify,note); ui.side.append(note);
    ui.performSign=async()=>{
      if(!S.provider||!certs.value) throw Error('Read and choose a certificate first.');
      const body={revision:S.revision,provider_id:S.provider.id,certificate_id:certs.value,secret:secret.value,placement:visible.checked?{page:S.page,...get()}:null,reason:reason.value}; secret.value='';
      status('Signing PDF. A token PIN is attempted once for this action.'); let initial; try{ initial=await json(`${base()}/signatures`,body); }finally{ body.secret=''; }
      const job=await poll(initial); if(!job.result_ref) throw Error('Signing returned no verified PDF.');
      S.artifact=job.result_ref; S.signedVerification=job.result; verificationPanel(job.result); status('Signed PDF is ready. Download preserves this verified signature.');
    };
  }
  async function chooseCertificate(){ const inv=native(); if(!inv) return null; const sel=await inv('file_selection_open',{mode:'files',access:'read'}); return sel?{selection_id:sel.id,name:(sel.displayNames&&sel.displayNames[0])||'Selected file'}:null; }
  function verificationPanel(summary){
    if(!summary) return; const old=ui.side.querySelector('[data-pdf-verification]'); if(old) old.remove();
    const sec=node('section',undefined,'card pcx-verify'); sec.dataset.pdfVerification=''; sec.append(node('b','Signature verification'));
    const checks=Array.isArray(summary)?summary:[summary]; if(!checks.length) sec.append(node('p','No digital signatures found.','muted'));
    for(const [i,c] of checks.entries()){ sec.append(node('h3',`Signature ${i+1}`)); for(const k of ['integrity','trust','revocation','timestamp','modification_permissions']) sec.append(node('p',`${k.replaceAll('_',' ')}: ${typeof c[k]==='string'?c[k]:JSON.stringify(c[k]??'Not checked')}`,'muted')); }
    ui.side.append(sec); ui.side.hidden=false; update(); if(sec.scrollIntoView) sec.scrollIntoView({block:'nearest'});
  }
  async function verify(){
    if(S.artifact&&S.signedVerification){ verificationPanel(S.signedVerification); status('Verification of the completed signed PDF. Offline checks do not establish current revocation status.'); return; }
    status('Checking signatures locally…'); const job=await poll(await json(`${base()}/verifications`,{revision:S.revision,network_consent:false})); verificationPanel(job.result); status('Signature check completed. Offline checks do not establish current revocation status.');
  }
  function ocrPanel(){
    ui.side.append(node('h2','Recognise scanned text'));
    const language=input('Installed OCR language','text','eng',ui.side); language.maxLength=40;
    const mode=select('Output',[['reconstruction','Editable reconstruction'],['searchable','Searchable text layer']],ui.side);
    ui.side.append(muted('Reconstruction turns the rest of the affected page into an image and replaces reviewed regions with editable text. Fonts and layout may differ. Only unrotated pages with an unshifted crop box support reconstruction. Original scans remain in the source PDF.'));
    ui.recognise=async()=>{
      const old=ui.side.querySelector('[data-pdf-ocr-review]'); if(old) old.remove(); S.ocrApply=null; const sel=mode.value;
      const initial=await json(`${base()}/ocr-reviews`,{base_revision:S.revision,pages:[S.page],language:language.value,mode:sel});
      const job=await poll(initial), review=job.result||job, box=node('div',undefined,'pcx-ocr'), regions=review.regions||[]; box.dataset.pdfOcrReview='';
      for(const region of regions){
        const group=node('div',undefined,'pcx-ocr'), text=node('textarea',undefined,'ta'); text.value=region.text||''; text.maxLength=10000;
        await ui.image.decode(); const g=geometry(), a=H.displayPoint(region.rect[0],region.rect[3],g), b=H.displayPoint(region.rect[2],region.rect[1],g), c=g.crop_box||[0,0,g.width,g.height];
        const canvas=document.createElement('canvas'), w=Math.abs(b.x-a.x), h=Math.abs(b.y-a.y), ratio=Math.min(1,800/Math.max(w,h)); canvas.width=Math.max(1,Math.ceil(w*ratio)); canvas.height=Math.max(1,Math.ceil(h*ratio));
        canvas.getContext('2d').drawImage(ui.image,Math.min(a.x,b.x)*ui.image.naturalWidth/(c[2]-c[0]),Math.min(a.y,b.y)*ui.image.naturalHeight/(c[3]-c[1]),w*ui.image.naturalWidth/(c[2]-c[0]),h*ui.image.naturalHeight/(c[3]-c[1]),0,0,canvas.width,canvas.height);
        const orig=node('img'); orig.src=canvas.toDataURL('image/png'); orig.alt=`Original scan region on page ${region.page}, ${region.rect.join(', ')} PDF points`; orig.style.maxWidth='100%'; group.append(muted('Original scan region'),orig);
        text.setAttribute('aria-label',`Recognised region ${region.id||region.region_id}`);
        group.append(muted(`Region ${region.id||region.region_id}${Number.isFinite(region.confidence)?` · Confidence ${region.confidence}`:''}`),text); box.append(group); region.correctedText=text;
      }
      ui.side.append(box); if(!regions.length){ status('No text regions were recognised.'); return; }
      const consent=input(sel==='reconstruction'?'I reviewed the text and accept page rasterisation and font/layout changes':'I reviewed the recognised text','checkbox',undefined,box);
      S.ocrApply=async()=>{ if(!consent.checked) throw Error('Review the recognised text and acknowledge the output changes first.'); const applying=S.ocrApply;
        await mutate(regions.map(r=>({kind:'apply_ocr',page:r.page,rect:r.rect,review_id:review.review_id||initial.id,region_id:r.id||r.region_id,text:r.correctedText.value,ocr_mode:sel}))); if(S.ocrApply===applying) S.ocrApply=null; };
      status('Review every recognised region before applying.');
    };
  }

  /* ── this page only: opening, the drop, the bar's Cancel and the editor keys ── */
  const takenIntake=new WeakSet();
  async function takeIntake(){
    const set=st.intake; if(!set||st.fromIntake!==SPEC.id||takenIntake.has(set)||typeof set.selection!=='string') return;
    takenIntake.add(set); const f=set.files.find(x=>x.on&&x.id); if(!f) return;
    // As in 1.0.190 the PDF goes to the workspace by selection, never as an upload (the packaged API refuses uploads).
    // A selection reads its first file, so a several-file intake is narrowed to the PDF first.
    run(async()=>{ let id=set.selection;
      if(set.files.length>1){ const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${encodeURIComponent(id)}/subsets`),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({fileIds:[f.id]})});
        if(!r.ok) throw Error('OfficeKit could not open these files.'); id=(await r.json()).id; }
      const body=new FormData(); body.append('selection_id',id); await load(body,f.name); });
  }
  BESPOKE['pdf-editor']=(spec,v)=>{
    ['onclick','oninput','onchange','onkeydown','ondragstart','ondragover','ondrop'].forEach(h=>{ v[h]=null; });
    v.onclick=e=>{ if(!here()) return; if(e.target.closest('[data-pe="open"]')){ e.preventDefault(); gated(()=>run(choose))(); } };
    build(v); takeIntake(); if(S.document&&!S.previewUrl) refreshPreview(true);
  };
  const leave_pe=show;
  show=function(view){ if(view!=='tool'||st.spec!==SPEC){ railObserver&&railObserver.disconnect(); resizeObserver&&resizeObserver.disconnect(); } return leave_pe.apply(this,arguments); };
  document.addEventListener('click',e=>{ if(!here()||!(e.target.closest&&e.target.closest('[data-pe-cancel]'))) return; e.preventDefault(); cancel().catch(err=>status(err.message,true)); },true);
  // Dropping a PDF anywhere on the editor opens it.
  const hasFiles=e=>[...(e.dataTransfer&&e.dataTransfer.types||[])].includes('Files');
  document.addEventListener('dragover',e=>{ if(here()&&hasFiles(e)&&e.target.closest&&e.target.closest('#v-tool')) e.preventDefault(); },true);
  document.addEventListener('drop',e=>{
    if(!here()||!hasFiles(e)||!(e.target.closest&&e.target.closest('#v-tool'))) return; e.preventDefault(); e.stopImmediatePropagation();
    const z=e.target.closest('[data-drop]'); if(z) z.classList.remove('hot');
    const f=[...e.dataTransfer.files].find(x=>x.type==='application/pdf'||/\.pdf$/i.test(x.name));
    if(f) gated(()=>run(()=>openFile(f)))(); else status('Drop a PDF file.',true);
  },true);
  // ⌘Z / ⇧⌘Z, Delete, Esc and arrow nudges (not while typing in a field). The prototype's editor keys stand down here.
  // As in 1.0.190 they act while focus is in the editor, its bottom bar (1.0.190's actions sat in its root) or nowhere in
  // particular; other keys go on to the app. Without the bar, ⌘Z there was the intake's Back and left the editor.
  document.addEventListener('keydown',e=>{
    if(!here()||!S.document||!ui.root||$('#sheet').classList.contains('on')) return;
    if(!(ui.root.contains(e.target)||e.target===document.body||(e.target.closest&&e.target.closest('#abar')))||/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)||e.isComposing) return;
    const stop=()=>{ e.preventDefault(); e.stopImmediatePropagation(); };
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){ stop(); if(!S.busy&&((e.shiftKey&&S.cursor<S.history.length-1)||(!e.shiftKey&&S.cursor>0))) run(()=>history(e.shiftKey?1:-1)); }
    else if((e.key==='Delete'||e.key==='Backspace')&&S.selected){ stop(); run(remove); }
    else if(e.key==='Escape'&&ui.root.contains(e.target)){ stop(); setTool(modeOf(S.tool)==='annotate'?'select':S.tool); }
    else if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)&&S.selected&&['image','annotation'].includes(S.selected.kind)){
      stop(); const o=S.selected, step=e.shiftKey?10:1, dx=e.key==='ArrowLeft'?-step:e.key==='ArrowRight'?step:0, dy=e.key==='ArrowDown'?-step:e.key==='ArrowUp'?step:0, rect=[o.x+dx,o.y+dy,o.x+o.width+dx,o.y+o.height+dy];
      run(()=>mutate([o.kind==='annotation'?H.annotationChange(o,rect):{kind:'image_change',page:S.page,object_id:o.id,action:'move',rect}])); }
  },true);
}
