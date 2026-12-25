/* ── Invoices (Phase D6b): the 8 Invoices entries run 1.0.190's invoice workbench (assets/officekit-slice-invoices.js,
   whole, in OfficeKitInvoiceCode) on its /api/invoice-libraries* routes, so a folder made by 1.0.190 opens as it did.
   The workbench draws its own page into the tool page (its stylesheet mapped onto the prototype's tokens, ui/invoices.css)
   with its own bottom bar; the prototype's bar is hidden here. It is opened when the page is entered (1.0.190 opened it
   on every visit to the tab), never on a re-render, so a theme change keeps an open draft. Each entry's launcher preset
   follows (ui/data/invoices.js). Every entry is paid: a locked or checking Mac sends nothing (no invoice route, no
   folder picker, no reconnect) and Choose a folder… asks to activate first. Invoice records are never logged, toasted
   or listed on Home. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const D=OfficeKitInvoiceData, C=OfficeKitInvoiceCode;
  const IV={bench:null,wrap:null,host:null,fresh:true};
  const isInv=spec=>!!spec&&spec.custom==='invoices';
  const native=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const store=()=>{ try{ return window.localStorage; }catch(_){ return null; } };
  function bench(){
    if(IV.bench) return IV.bench;
    IV.wrap=document.createElement('div'); IV.wrap.className='tool ok-app ok-inv-page'; IV.wrap.style.maxWidth='none';
    IV.host=document.createElement('div'); IV.host.id='app-main'; IV.wrap.append(IV.host);
    // The workbench appends its screen to #app-main once; the rest of the document is the window's.
    const doc={createElement:t=>document.createElement(t),get activeElement(){ return document.activeElement; },get body(){ return document.body; },
      addEventListener:(...a)=>document.addEventListener(...a),getElementById:id=>id==='app-main'?IV.host:document.getElementById(id)};
    IV.bench=C.create(D.deps({document:doc,fetch:(...a)=>window.fetch(...a),apiUrl:p=>OfficeKitApi.url(p),invoke:native(),save:resultSave,storage:store(),
      goToTools:()=>navTo('tools'),openEmail:url=>{ window.location.href=url; }}));
    return IV.bench;
  }
  function enter(spec){
    const b=IV.bench, preset=D.presetFor(IV.words?'invoice_amount_in_words':spec.id,C.destinations), opened=b.open('documents');
    IV.words=false;
    // As the 1.0.190 shell did: the preset arrives while the opening load runs and is applied when it ends.
    if(preset) b.applyPreset(preset);
    return opened;
  }
  /* Amount in words stands on its own: type an amount, copy the words. The invoice setting is one link away. */
  const WORDS='invoice_amount_in_words', barClick_inv=barClick;
  barClick=function(id){ const s=st.spec;
    if(id!=='b-copy'||!s||s.id!==WORDS||!canRun(st.tool)) return barClick_inv.apply(this,arguments);
    const r=tstate(s).result; if(r) resultCopy(r.items[0][1]).then(()=>toast('Copied'),e=>toast(e.message)); };
  const START='Invoices, clients and PDFs are kept in one folder on this Mac. Put it in iCloud Drive or Dropbox if you want a copy elsewhere.';
  function locked(spec,v,t){
    v.innerHTML=`<div class="tool" style="max-width:720px">${lockLine(t)}<div class="card"><h2 style="font:600 19px var(--display);color:var(--ink)">${esc(D.startTitle(spec.id,C.destinations))}</h2><p class="muted" style="font-size:13.5px;margin-top:6px">${esc(START)}</p>
      <div style="margin-top:16px"><button class="btn primary" type="button" data-ivlock>Choose a folder…</button></div></div></div>`;
    noBar();
    v.onclick=e=>{ if(e.target.closest('[data-ivlock]')) gate(t.n,toolIcon(t),()=>openTool(t.id,true)); };
  }
  BESPOKE.invoices=(spec,v,t)=>{
    ['onclick','onchange','oninput','onkeydown','ondrop','ondragover','ondragstart','ondblclick','onpointerdown','onfocusin','onmouseover'].forEach(k=>{ v[k]=null; });
    if(spec.id===WORDS){ tstate(spec).generic=true; drawTool(spec,v,t);
      $('.nl-in',v).insertAdjacentHTML('beforeend','<p class="faint" style="margin-top:16px"><a class="link" data-ivwords tabindex="0" role="button">Print it on my invoices…</a></p>');
      $('[data-ivwords]',v).onclick=()=>{ IV.words=true; openTool('invoice_manager'); }; return; }
    if(!canRun(t)){ locked(spec,v,t); return; }
    const b=bench(); noBar();
    v.append(IV.wrap);
    if(IV.fresh){ IV.fresh=false; enter(spec); } else b.render();
  };
  // A visit is a new entry when another page was open; a re-render of this page (theme, licence) is not.
  const openTool_inv=openTool;
  openTool=function(id,rerender){
    const spec=SPECS[id];
    if(isInv(spec)&&(st.view!=='tool'||st.spec!==spec)) IV.fresh=true;
    return openTool_inv.apply(this,arguments);
  };
}
