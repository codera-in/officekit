/* ── Parity fix, slice pdfcalc: PDF tools and calculators ──
   Brings the PDF pages and the calculators in line with today's app: the output preview and scope note,
   split groups, engine previews, Bates ranges, the page grid's blank-page mode, the PDF editor's panels,
   calculator Save result, error prompts, per-row unit copy, the time-zone fold choice and the color
   converter's info and Recent list. Copy and limits come from index.html (PDF_TOOL_COPY ~4672, calculators
   ~2767-3090, #tab-color 1831), officekit-slice-pdf-tools.js, officekit-pdf-editor.js,
   officekit-slice-calculators.js and officekit-color.js. Lines marked "Prototype:" are review helpers. */
let foldSync; // the repeated-hour question; look/zones.js asks it too
let wyg; // "What you get"; wire/pdf.js draws it on the page tools too
(()=>{
const PCX={split:3,saved:new Set()};
const isPdf=s=>!!s&&/^pdf_/.test(s.id)&&!s.custom;
const here=s=>st.view==='tool'&&st.spec===s;

/* Today's output preview and output name per workbench task (index.html PDF_TOOL_COPY). */
const PREVIEW={pdf_merge:['Pages stay in the order above','merged.pdf'],pdf_split:['Your new PDFs, together in one ZIP file','split-pages.zip'],pdf_compress:['Usually smaller. A file that is already compact may not shrink.','compressed.pdf'],pdf_to_images:['One picture for each page, together in one ZIP file','pages.zip'],pdf_table_extractor:['Every table in the PDF, to save for Excel or as CSV. Scanned pages have none to read.',''],pdf_text_extract:['The words of the chosen pages, to copy or save',''],pdf_unlock:['The same PDF, opening without a password. The password you type isn’t saved.','unlocked.pdf'],pdf_protect:['A copy that asks for the password. A lost password can’t be recovered.','protected.pdf'],pdf_rotate_pages:['The same PDF with the chosen pages turned','rotated.pdf'],pdf_from_images:['One page per image, in the order shown','images.pdf'],pdf_watermark:['The preview is rendered by the engine','watermarked.pdf'],pdf_page_numbers:['The preview is rendered by the engine','numbered.pdf'],pdf_resize_pages:['Every page at the new size','resized.pdf'],pdf_grayscale:['The same pages in grays. Text stays sharp where the file allows it.','grayscale.pdf'],pdf_flatten:['Filled-in fields and comments become part of the page and can’t be edited','flattened.pdf'],pdf_n_up:['Several pages on each sheet, in order','n-up.pdf'],pdf_booklet:['Print on both sides and fold. Blank pages are added if the last sheet isn’t full.','booklet.pdf'],pdf_crop_margins:['Margins are trimmed from view. What was there stays in the file.','cropped.pdf'],pdf_interleave:['One page from each file in turn','interleaved.pdf'],pdf_header_footer:['The preview is rendered by the engine','stamped.pdf'],pdf_date_stamp:['The preview is rendered by the engine','stamped.pdf'],pdf_bates:['The numbered PDFs and a list of their numbers, in one ZIP file','bates-numbered.zip'],pdf_metadata_strip:['The same pages, without the title, author, dates and app names','metadata-removed.pdf'],pdf_compare:['The changed text, and a report with the changes marked','comparison-report.pdf'],pdf_from_documents:['The preview is rendered by the engine','document.pdf'],pdf_odd_even_pages:['One PDF with the odd pages, in order','odd-pages.pdf'],pdf_even_pages:['One PDF with the even pages, in order','even-pages.pdf']};
const AGAIN={pdf_merge:'Merge more PDFs',pdf_split:'Split another PDF',pdf_odd_even_pages:'Split another PDF',pdf_even_pages:'Split another PDF',pdf_compress:'Compress another PDF',pdf_to_images:'Convert another PDF',pdf_table_extractor:'Find tables in another PDF',pdf_text_extract:'Extract from another PDF',pdf_unlock:'Unlock another PDF',pdf_protect:'Protect another PDF',pdf_rotate_pages:'Rotate another PDF',pdf_from_images:'Combine more images',pdf_watermark:'Watermark another PDF',pdf_page_numbers:'Number another PDF',pdf_resize_pages:'Resize another PDF',pdf_grayscale:'Convert another PDF',pdf_flatten:'Flatten another PDF',pdf_n_up:'Lay out another PDF',pdf_booklet:'Make another booklet',pdf_crop_margins:'Crop another PDF',pdf_interleave:'Interleave two more PDFs',pdf_header_footer:'Stamp another PDF',pdf_date_stamp:'Stamp another PDF',pdf_bates:'Number more PDFs',pdf_compare:'Compare two more PDFs',pdf_from_documents:'Convert another document'};
/* States that are not errors but only show on some files. */
const MORE={pdf_text_extract:['[Preview shortened. Download the full extracted text.]'],pdf_grayscale:['Rasterize instead (offered with the refusal above; it switches the method)'],pdf_flatten:['This PDF has a signed signature field … no longer verifies. · I understand the signature will no longer be valid'],pdf_unlock:['This PDF already opens without a password, so there’s nothing to unlock. · Protect it instead','This PDF opens without a password. Unlocking saves a copy without its editing and printing restrictions.'],pdf_delete_pages:['No blank pages found. Nothing will be deleted.','Preview unavailable'],pdf_compress:['This PDF was already well compressed.']};

const msgs=spec=>{ if(OfficeKitData.source==='real') return ''; const m=[...new Set([...(spec.errors||[]),...(MORE[spec.id]||[])])]; return m.length?`<details class="pcx-msgs"><summary>Prototype: messages this tool can show (${m.length})</summary><ul>${m.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details>`:''; };
const setHTML=(el,html)=>{ if(el&&el._pcx!==html){ el._pcx=html; el.innerHTML=html; hydrate(el); } };
/* What comes out: the new file as itself, its name (the end is never cut) and one line on it. The bar says the original stays as it is. */
wyg=(name,note)=>{
  if(!name) return note?`<div class="pcx-prev"><span class="lbl">What you get</span><p>${esc(note)}</p></div>`:'';
  const at=Math.max(0,name.length-18), x=name.split('.').pop().toLowerCase();
  return `<div class="pcx-prev"><span class="lbl">What you get</span><div class="wyg"><span class="ftype ${ftype(name)}">${esc(x.toUpperCase())}</span><div><b title="${esc(name)}"><span>${esc(name.slice(0,at))}</span><span>${esc(name.slice(at))}</span></b>${note?`<p>${esc(note)}</p>`:''}</div></div></div>`;
};
const pagesOf=f=>{ const m=/(\d+)\s*pages?/.exec((f&&f.meta)||''); return m?+m[1]:1; };
const stem=f=>((f&&f.name)||'document.pdf').replace(/\.[^.]+$/,'');

/* ── small page previews (engine previews in today's app) ── */
const POS={'Top left':'top:7px;left:8px','Top center':'top:7px;left:50%;transform:translateX(-50%)','Top centre':'top:7px;left:50%;transform:translateX(-50%)','Top right':'top:7px;right:8px','Bottom left':'bottom:7px;left:8px','Bottom center':'bottom:7px;left:50%;transform:translateX(-50%)','Bottom centre':'bottom:7px;left:50%;transform:translateX(-50%)','Bottom right':'bottom:7px;right:8px','Center':'top:50%;left:50%;transform:translate(-50%,-50%)'};
const page=(inner,land)=>`<div class="pg pcx-pg${land?' land':''}">${'<div class="ln"></div>'.repeat(land?4:7)}${inner}</div>`;
const contrastSay=s=>{ const m=/^([\d.]+) · (\w+)/.exec(s||''); return m?`${m[2]==='AA'?'Easy to read':+m[1]>=3?'Only for large text':'Hard to read'} · ${m[1]}`:s||''; };
const roman=(n,up)=>{ let s=''; for(const [v,r] of [[1000,'m'],[900,'cm'],[500,'d'],[400,'cd'],[100,'c'],[90,'xc'],[50,'l'],[40,'xl'],[10,'x'],[9,'ix'],[5,'v'],[4,'iv'],[1,'i']]) while(n>=v){ s+=r; n-=v; } return up?s.toUpperCase():s; };
function previewHTML(spec,ts){
  const v=ts.values, id=spec.id, total=pagesOf(ts.files[0]);
  if(id==='pdf_watermark'){
    const txt=v.kind==='Image'?'<span class="pcx-wimg">IMG</span>':esc(v.text||'');
    const st2=`color:${/^#[0-9a-f]{6}$/i.test(v.color||'')?v.color:'#B91C1C'};opacity:${Math.min(100,Math.max(5,+v.opacity||30))/100};font-size:${Math.max(7,Math.min(20,(+v.fontSize||48)/4))}px`;
    const mark=v.position==='Tile'?`<div class="pcx-tile" style="${st2}">${Array(6).fill(`<span style="transform:rotate(${-(+v.angle||0)}deg)">${txt}</span>`).join('')}</div>`
      :`<span class="pcx-stamp" style="${POS[v.position]||POS.Center};${st2}"><span style="display:inline-block;transform:rotate(${-(+v.angle||0)}deg)">${txt}</span></span>`;
    return `<div class="pcx-sec"><span class="lbl">Preview · page 1 and first landscape page</span><div class="pcx-row">${page(mark)}${page(mark,1)}</div></div>`;
  }
  if(id==='pdf_page_numbers'){
    const lab=n=>{ const k=n+(+v.start||1)-1; return v.format==='Page 1'?`Page ${k}`:v.format==='Page 1 of N'?`Page ${k} of ${total}`:v.format==='i, ii, iii'?roman(k):v.format==='I, II, III'?roman(k,1):v.format==='Custom…'?String(v.template||'').replace('{n}',k).replace('{total}',total):String(k); };
    return `<div class="pcx-sec"><span class="lbl">Preview · pages 1, 2 and the first selected page</span><div class="pcx-row">${[1,2].map(n=>page(`<span class="pcx-stamp mono" style="${POS[v.position]||POS['Bottom center']}">${esc(lab(n))}</span>`)).join('')}</div></div>`;
  }
  if(id==='pdf_header_footer'||id==='pdf_date_stamp'){
    const today=()=>{ const d=new Date(), p=n=>String(n).padStart(2,'0'), mo=d.toLocaleString('en-GB',{month:'short'}); return {'8 Dec 2026':`${d.getDate()} ${mo} ${d.getFullYear()}`,'2026-12-08':`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`,'08/12/2026':`${p(d.getDate())}/${p(d.getMonth()+1)}/${d.getFullYear()}`,'12/08/2026':`${p(d.getMonth()+1)}/${p(d.getDate())}/${d.getFullYear()}`}[v.dateFormat]||''; };
    const fill=s=>esc(String(s||'').replace('{n}','1').replace('{total}',total).replace('{date}',today()).replace('{file}',(ts.files[0]||{}).name||''));
    const band=(t,a,b,c)=>`<div class="pcx-band ${t}"><span>${fill(a)}</span><span>${fill(b)}</span><span>${fill(c)}</span></div>`;
    return `<div class="pcx-sec"><span class="lbl">Preview · the first page in the range</span><div class="pcx-row">${page(band('top',v.hLeft,v.hCentre,v.hRight)+band('bot',v.fLeft,v.fCentre,v.fRight))}</div></div>`;
  }
  if(id==='pdf_from_documents') return `<div class="pcx-sec"><span class="lbl">Preview · page 1</span><div class="pcx-row">${page(`<b class="pcx-doc">Onboarding notes</b>${v.pageNumbers?'<span class="pcx-stamp mono" style="'+POS['Bottom center']+'">1</span>':''}`)}</div></div>`;
  if(id==='pdf_n_up'){
    const [c,r]={2:[2,1],4:[2,2],6:[3,2],9:[3,3]}[v.perSheet]||[2,2], per=c*r, down=v.order==='Down, then across';
    const sheet=s=>`<div class="pcx-sheet" style="grid-template-columns:repeat(${c},1fr);grid-template-rows:repeat(${r},1fr)">${Array.from({length:per},(_,i)=>{ const x=down?(i%c)*r+Math.floor(i/c):i, n=s*per+x+1; return `<span class="${v.borders?'bd':''}">${n<=total?n:''}</span>`; }).join('')}</div>`;
    return `<div class="pcx-sec"><span class="lbl">Preview · the first two sheets</span><div class="pcx-row">${sheet(0)}${sheet(1)}</div></div>`;
  }
  if(id==='pdf_booklet'){
    const n=Math.ceil(total/4)*4, blanks=n-total, two=v.printing!=='Fronts, then backs (two PDFs in a ZIP)', L=v.binding!=='Right', lab=k=>k>total?'blank':k;
    const pair=(a,b)=>`<div class="pcx-sheet" style="grid-template-columns:1fr 1fr;grid-template-rows:1fr"><span>${lab(a)}</span><span>${lab(b)}</span></div>`;
    return `<div class="pcx-sec"><span class="lbl">${total} pages → ${n/4} sheet${n>4?'s':''}, ${two?'printed on both sides':'fronts, then backs'}${blanks?` · ${blanks} blank page${blanks>1?'s':''} added`:''}</span><div class="pcx-row"><div>${L?pair(n,1):pair(1,n)}<p class="faint pcx-cap">Sheet 1 front</p></div><div>${L?pair(2,n-1):pair(n-1,2)}<p class="faint pcx-cap">Sheet 1 back</p></div></div><p class="faint pcx-cap">Fold the printed stack in half and staple along the fold.</p></div>`;
  }
  if(id==='pdf_crop_margins'&&v.mode==='Detect white space') return `<p class="pcx-line">Content found: 168 × 241 mm across the pages read.</p>`;
  if(id==='pdf_bates'){
    const pad=k=>`${v.prefix||''}${String(k).padStart(Math.max(1,+v.digits||6),'0')}${v.suffix||''}`; let k=+v.start||0;
    const rows=ts.files.map((f,i)=>{ const p=pagesOf(f), a=k; k+=p; return `<div class="li"><b>${i+1}. ${esc(f.name)}</b><span class="mono">${esc(pad(a))} – ${esc(pad(k-1))}</span></div>`; }).join('');
    const over=String(k-1).length>(+v.digits||6);
    return `<div class="pcx-sec"><span class="lbl">Numbers per file, in the order above</span><div class="rlist">${rows}</div>${over?'<div class="errline">'+ico('info')+'<span>The last number needs more digits than chosen. Increase the digits.</span></div>':''}<p class="faint pcx-cap">You get a ZIP: each PDF numbered with -bates added to its name, and bates-index.csv listing each file’s first and last number.</p></div>`;
  }
  return '';
}

/* ── split: named page groups that can be added and removed (up to 50) ── */
const groups=spec=>spec.fields.filter(f=>/^g\d+name$/.test(f.id)).map(f=>f.id.slice(0,-4));
const splitHeads=spec=>groups(spec).forEach((g,i)=>{ const f=spec.fields.find(x=>x.id===g+'name'); f.group=`PDF ${i+1}`; f.label='Name'; f.gone=groups(spec).length>2?g:''; });
if(SPECS.pdf_split) splitHeads(SPECS.pdf_split);
function splitSync(spec){
  const ts=tstate(spec), n=groups(spec).length;
  splitHeads(spec);
  spec.action=ts.values.parity===SPLIT_EVERY?(splitEvery(ts).length?`Create ${splitEvery(ts).length} PDFs`:'Split the PDF'):ts.values.parity==='Odd pages'?'Save odd pages':ts.values.parity==='Even pages'?'Save even pages':`Create ${n} PDFs`;
}
function splitAdd(spec){
  const ts=tstate(spec), g=groups(spec); if(g.length>=50) return;
  const k=PCX.split++, show={field:'parity',is:'Page ranges'}, at=spec.fields.findIndex(f=>f.id===g[g.length-1]+'pages')+1;
  spec.fields.splice(at,0,{id:`g${k}name`,label:'Name of the new PDF',type:'text',default:`part-${g.length+1}.pdf`,maxLength:120,showIf:show},{id:`g${k}pages`,label:'Pages',type:'text',placeholder:'For example: 1-3, 5',showIf:show});
  ts.values[`g${k}name`]=`part-${g.length+1}.pdf`; ts.values[`g${k}pages`]='';
  splitHeads(spec); redrawFields(spec); setTimeout(()=>{ const i=$(`#f-g${k}name`); if(i) i.focus(); },0);
}
function splitRemove(spec,g){ if(groups(spec).length<=2) return; spec.fields=spec.fields.filter(f=>f.id!==g+'name'&&f.id!==g+'pages'); splitHeads(spec); redrawFields(spec); }
if(SPECS.pdf_split){ SPECS.pdf_split.fields.forEach(f=>{ if(/name$/.test(f.id)) f.maxLength=120; if(/pages$/.test(f.id)) f.maxLength=4096; });
  SPECS.pdf_split.compute=(v,_,files)=>{ const f=(files||[])[0]||{name:'Annual-report-2026.pdf'}, s=stem(f);
    if(v.parity===SPLIT_EVERY){ const g=splitEvery(tstate(SPECS.pdf_split)); return {kind:'file',title:`${s}_split-pages.zip`,meta:`${g.length} PDFs created · They are saved together in one ZIP file.`,copy:false,download:true,reveal:true}; }
    if(v.parity!=='Page ranges'){ const o=v.parity==='Odd pages'?'odd':'even'; return {kind:'file',title:`${s}_${o}-pages.pdf`,meta:`${o[0].toUpperCase()+o.slice(1)} pages saved · In one new PDF, in page order.`,copy:false,download:true,reveal:true}; }
    const g=groups(SPECS.pdf_split); return {kind:'file',title:`${s}_split-pages.zip`,meta:`${g.length} PDFs created · They are saved together in one ZIP file.`,text:g.map(k=>`${v[k+'name']} (pages ${v[k+'pages']})`).join(', '),copy:false,download:true,reveal:true}; }; }
if(SPECS.pdf_protect) SPECS.pdf_protect.compute=(v,_,files)=>({kind:'file',title:`${stem((files||[])[0])}_protected.pdf`,meta:v.mode==='Restrict only'?'PDF protected · It opens without a password; the restrictions need the owner password to change.':'PDF protected · AES-256 encryption. Remember the password: it can’t be recovered.',note:'The password fields are cleared once the copy exists. Passwords are never stored.',copy:false,download:true,reveal:true});

/* Protect: the run waits for valid passwords, and the byte counter follows the open password. */
function protectCheck(v){
  const pw=v.mode==='Both'?v.passwordBoth:v.password, cf=v.mode==='Both'?v.confirmBoth:v.confirm, ow=v.mode==='Both'?v.ownerBoth:v.owner, oc=v.mode==='Both'?v.ownerConfirmBoth:v.ownerConfirm;
  if(v.mode!=='Restrict only'){ if(!pw) return cf?'Enter a new password above to match this confirmation.':true; if(!cf) return 'Enter the password again to confirm.'; if(cf!==pw) return 'Passwords do not match.'; }
  if(v.mode!=='Password to open'){ if(!ow) return 'Enter an owner password.'; if(oc!==ow) return 'Owner passwords do not match.'; if(v.mode==='Both'&&ow===pw) return 'Use a different owner password from the password to open.'; }
  return '';
}
const bytes=s=>new TextEncoder().encode(String(s||'').normalize('NFKC')).length;

/* ── after every bar paint: status, labels and the extra panel for generic PDF pages ── */
function pdfAfter(spec){
  const ts=tstate(spec), t=BYID[spec.id], v=ts.values, files=ts.files, act=$('#b-act'), s=$('#status'), dl=$('#b-dl');
  const img=spec.id==='pdf_from_images', noun=n=>`${n} ${img?'image':spec.id==='pdf_from_documents'?'file':'PDF'}${n===1?'':'s'}`;
  const need=(spec.input||{}).min||1;
  if(canRun(t)&&!ts.busy&&!ts.done){
    if(!files.length&&!(spec.id==='pdf_from_documents'&&v.text)) s.textContent=img?'Choose images to begin.':spec.id==='pdf_from_documents'?'Choose a document or paste text to begin.':need>1?`Choose ${need} PDFs to begin.`:'Choose a PDF to begin.';
    else if(files.length>=need) s.textContent=`${noun(files.length)} ready. Your originals are unchanged.`;
  }
  if(spec.id==='pdf_from_documents'&&!files.length&&String(v.text||'').trim()&&!ts.done){ act.disabled=false; if(canRun(t)) s.textContent='Pasted text ready.'; }
  let block=''; pageGridSync(ts); plainPreview();
  if(files.length&&!ts.done&&canRun(t)){ const pg=pagesApply(spec,ts); if(pg){ act.disabled=true; s.textContent=pg; } }
  if(spec.id==='pdf_split'&&v.parity==='Page ranges'&&!ts.done){ const empty=groups(spec).some(g=>!String(v[g+'pages']||'').trim()); if(empty&&files.length){ act.disabled=true; if(canRun(t)) s.textContent='Choose the pages for each new PDF to continue.'; } }
  if(spec.id==='pdf_split'&&v.parity===SPLIT_EVERY&&!ts.done&&files.length&&canRun(t)&&splitBlock(ts)){ act.disabled=true; s.textContent=splitBlock(ts); }
  if(spec.id==='pdf_protect'&&!ts.done&&files.length){ block=protectCheck(v); if(block){ act.disabled=true; if(canRun(t)&&block!==true) s.textContent=block; } }
  if(spec.id==='pdf_unlock'){ const c=$('#tfields'); if(c) c.closest('.card').hidden=!!files.length&&(ts.pcState||'locked')!=='locked'&&!ts.done; }
  if(spec.id==='pdf_unlock'&&!ts.done&&files.length&&canRun(t)){ const k=ts.pcState||'locked'; if(k==='open'){ act.hidden=true; s.textContent='Nothing to unlock'; } else if(k==='locked'&&!v.password){ act.disabled=true; s.textContent='Type the password to unlock it'; } else s.textContent=k==='restricted'?'Ready to remove restrictions':'Ready to unlock'; }
  if(ts.done){
    const r=ts.result||{}, title=r.title||'', lab=spec.id==='pdf_compare'?'Download report':spec.id==='pdf_text_extract'?`Download ${/Markdown/.test(v.format)?'.md':'.txt'}`:spec.id==='pdf_table_extractor'?`Download ${ts.pcFmt||'CSV'}`:/\.zip$/i.test(title)?'Download ZIP':'Download PDF';
    if(dl&&!dl.hidden) dl.innerHTML=ico('download')+`<span>${esc(lab)}</span>`;
    { const c=$('#b-copy span'), l={pdf_table_extractor:'Copy table',pdf_compare:'Copy report',pdf_text_extract:'Copy text'}[spec.id]; if(c&&l) c.textContent=l; }
    if(spec.id==='pdf_protect'||spec.id==='pdf_unlock'){ ['password','confirm','passwordBoth','confirmBoth','owner','ownerConfirm','ownerBoth','ownerConfirmBoth'].forEach(k=>{ if(v[k]) v[k]=''; }); $$('#tfields input[type=password]').forEach(i=>{ i.value=''; fxUpdate(i); }); }
    const a=$('#tresult [data-tact=again]'); if(a&&AGAIN[spec.id]) a.textContent=AGAIN[spec.id];
  }
  /* the extra panel */
  const tool=$('#v-tool .tool'), res=$('#tresult'); if(!tool||!res) return;
  let box=$('#pcx'); if(!box){ box=document.createElement('div'); box.id='pcx'; box.className='pcx'; res.before(box); }
  const P=PREVIEW[spec.id], out=P&&P[1]?(spec.id==='pdf_from_documents'?`${stem(files[0]||{name:'document.x'})}.pdf`:['pdf_interleave','pdf_compare'].includes(spec.id)||spec.id==='pdf_bates'||spec.id==='pdf_from_images'?P[1]:`${stem(files[0])}${OfficeKitPdf.SLICE[spec.id]?'-':'_'}${P[1]}`):'';
  let h='';
  if(!ts.done){
    if(spec.id==='pdf_unlock'&&files.length){ const k=ts.pcState||'locked';
      h+=`<p class="pcx-line">${ico('lock')}${esc(files[0].name)} · <b>${k==='open'?'not password protected':k==='restricted'?'restricted':'password protected'}</b></p>`;
      if(k==='open') h+=`<div class="pcx-note">This PDF already opens without a password, so there’s nothing to unlock. <a class="link acc" data-tool="pdf_protect">Protect it instead</a></div>`;
      if(k==='restricted') h+=`<div class="pcx-note">This PDF opens without a password. Unlocking saves a copy without its editing and printing restrictions.</div>`;
      h+=`<p class="faint pcx-cap proto-only">Prototype: try a PDF that is <a class="link" data-pcun="locked">password protected</a> · <a class="link" data-pcun="open">not protected</a> · <a class="link" data-pcun="restricted">restricted</a></p>`; }
    if(spec.id==='pdf_protect'&&files.length&&v.mode!=='Restrict only'){ const raw=v.mode==='Both'?v.passwordBoth:v.password; if(bytes(raw)>127) h+=`<p class="pcx-line" role="alert">This password is too long. Use up to 127 characters.</p>`; }
    if(spec.id==='pdf_split'){ const g=groups(spec);
      if(v.parity==='Page ranges') h+=`<div class="pcx-sec"><div class="pcx-grow"><a class="link acc" data-pcsplit="add" ${g.length>=50?'aria-disabled="true"':''}>+ Add another PDF</a><span class="faint">You get ${g.length} PDFs, together in one ZIP file.</span></div></div>`;
      else if(v.parity===SPLIT_EVERY){ const e=splitEvery(ts); if(e.length) h+=`<div class="pcx-sec"><span class="faint">${e.length} new PDFs, together in one ZIP file</span><div class="rlist">${e.slice(0,6).map(x=>`<div class="li"><b>${esc(x.name)}</b><span>${/-/.test(x.pageRanges)?'pages':'page'} ${esc(x.pageRanges)}</span></div>`).join('')}${e.length>6?`<div class="li"><span>and ${e.length-6} more</span></div>`:''}</div></div>`; }
      else h+=`<p class="pcx-line">Every ${v.parity==='Odd pages'?'odd':'even'} page of the file goes into one new PDF, in page order.</p>`; }
    if(files.length||spec.id==='pdf_merge'){
      const odd=v.parity==='Odd pages', all=/rendered by the engine/.test((P||[''])[0]);
      if(spec.id==='pdf_merge') h+=files.length<2?wyg('','Choose at least two PDF files to merge.'):wyg(out,`${files.length} files in one PDF, in the order shown`);
      else if(spec.id==='pdf_split') h+=v.parity==='Page ranges'||v.parity===SPLIT_EVERY?'':wyg(`${stem(files[0])}_${odd?'odd':'even'}-pages.pdf`,`The ${odd?'odd':'even'} pages in one PDF, in order`);
      else if(P&&!(spec.id==='pdf_unlock'&&ts.pcState==='open')) h+=wyg(out,all?'':P[0]);
      if(OfficeKitData.source!=='real'||spec.id==='pdf_bates') h+=previewHTML(spec,ts); // the app shows the new pages themselves (ui/wire/pdf.js look)
    }
    if(spec.id==='pdf_compare'&&ts.tab==='Visual') h+=visualHTML(ts);
    if(!/inspect|metadata_view|split/.test(spec.id)&&!(spec.id==='pdf_unlock'&&ts.pcState==='open')&&!h.includes('class="wyg"')) h+=`<p class="faint pcx-cap">${/table|text_extract|compare/.test(spec.id)?'You get a new file. Your originals are unchanged.':spec.id==='pdf_to_images'?'The pictures are saved together in one ZIP. Your originals are unchanged.':'You get a new PDF. Your originals are unchanged.'}</p>`;
  } else {
    if(spec.id==='pdf_table_extractor'){ const T=[['Page 2 · Table 1 · 42 rows · 4 columns'],['Page 3 · Table 1 · 18 rows · 3 columns'],['Page 5 · Table 2 · 7 rows · 5 columns']], sel=ts.pcTable||0;
      h+=`<div class="pcx-sec"><span class="lbl">3 tables found · choose one</span>${T.map((x,i)=>`<div class="checkrow" role="radio" aria-checked="${i===sel}" data-pctable="${i}"><span class="ck pcx-radio">${ico('dot')}</span><span class="t">${esc(x[0])}</span></div>`).join('')}<div class="fld pcx-fmt"><span class="lbl">Export as</span><div class="seg" role="group" aria-label="Export as">${['CSV','XLS','XLSX'].map(f=>`<button aria-pressed="${(ts.pcFmt||'CSV')===f}" data-pcfmt="${f}">${f}</button>`).join('')}</div></div><p class="faint pcx-cap">Saved as ${esc(stem(files[0]))}_page_0${[2,3,5][sel]}_table_0${[1,1,2][sel]}.${(ts.pcFmt||'CSV').toLowerCase()} · formula-safe export.</p></div>`; }
    if(spec.id==='pdf_compare'){ h+=ts.tab==='Visual'?visualHTML(ts):`<p class="pcx-line">Changed pages: <a class="link" data-pcpage="3">Page 3</a> · <a class="link" data-pcpage="6">Page 6</a></p>`; }
  }
  if(ts.done&&spec.id==='pdf_bates') h+=previewHTML(spec,ts); // the numbers per file stay
  h+=msgs(spec);
  setHTML(box,h);
  res.hidden=spec.id==='pdf_compare'&&ts.tab==='Visual'&&!ts.error;
}
function visualHTML(ts){
  const o=ts.pcOld||3, n=ts.pcNew||3;
  return `<div class="pcx-sec"><div class="pcx-grow"><div class="fld"><label for="pc-old">Old page</label><div class="input"><input id="pc-old" type="number" min="1" max="2000" value="${o}" data-pcvis="old"></div></div><div class="fld"><label for="pc-new">New page</label><div class="input"><input id="pc-new" type="number" min="1" max="2000" value="${n}" data-pcvis="new"></div></div></div><div class="pcx-row">${page('<i class="pcx-tint" style="top:44%;height:9%"></i>')}${page('<i class="pcx-tint" style="top:44%;height:9%"></i><i class="pcx-tint" style="top:70%;height:7%"></i>')}</div><p class="faint pcx-cap">Old is on the left, new on the right. Changed areas are tinted.</p></div>`;
}

/* ── calculators: prompts, Save result, full schedule, per-row unit copy, the repeated-time choice ── */
const ANSWER_ONLY=new Set(['simple_interest','compound_interest','vat_salestax','freelance_rate','margin_markup','break_even','depreciation','everyday_percentages']);
const PROMPT=[[/^Enter an amount from/,'Correct the amount to calculate a result.'],[/^Enter a rate from/,'Correct the tax rate to calculate a result.'],[/^Enter at least 1 billable/,'Correct billable hours to calculate a new rate.'],[/^Enter fixed costs/,'Update fixed costs to continue.'],[/^Enter a price per unit greater/,'Update the price per unit to continue.','Your fixed costs and variable cost are kept.'],[/^Enter a principal/,'Update the principal to continue.'],[/^Salvage value must/,'Update the salvage value to continue.'],[/^Enter an original value greater/,'Update the original value to continue.'],[/^Initial investment must/,'ROI compares gain with the initial investment. Enter a positive starting amount to continue.'],[/^Enter a number of years greater/,'CAGR needs a positive time period. Update Number of years to continue.'],[/^Choose a date on or after/,'Result appears here after you correct the date. Your dates are kept.'],[/^Shift \d/,'Fix the marked shift row. Your entries are kept.'],[/^Check the expression syntax/,'Your expression could not be evaluated. Correct it and try again.']];
function calcTable(t){ return `<div class="pcx-tcap">${esc(t.caption||'')}</div><div class="pcx-tscroll"><table class="tb"><thead><tr>${t.columns.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${t.rows.map(r=>`<tr>${r.map((c,i)=>`<td class="${i?'r':''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`; }
function calcAfter(spec){
  const ts=tstate(spec), el=$('#tresult'); if(!el) return;
  if(spec.id==='units_convert'){ const s=$('#status'); if(s&&canRun(BYID[spec.id])&&!ts.error){ s.textContent='Click a value to copy it. Converts on this Mac.'; } }
  const dl=$('#b-dl'); if(dl&&!dl.hidden&&!ANSWER_ONLY.has(spec.id)) dl.innerHTML=ico('download')+'<span>Download…</span>';
  const col=$('#v-tool .nl-in'); if(col&&!$('.pcx-msgs',col)) col.insertAdjacentHTML('beforeend',msgs(spec));
}
// Shown with thousands separators; Copy keeps the plain number.
const unitCommas=el=>$$('.rlist .li b',el).forEach(b=>{ b.textContent=b.textContent.replace(/^-?\d+(\.\d+)?(?= )/,n=>plNum(n)??n); });
/* The unit list last shown, taken off the page before it is redrawn, so a refused amount can keep it (1.0.190). */
const unLast=spec=>{ const el=$('#tresult'), card=spec&&spec.id==='units_convert'&&tstate(spec).error&&el&&$('.rcard',el); if(el&&!card) delete el.dataset.stale; return card||null; };
function calcPaint(spec,last){
  const ts=tstate(spec), el=$('#tresult'); if(!el||!canRun(BYID[spec.id])) return;
  if(spec.id==='time_zone_converter') foldSync(spec,ts);
  if(spec.id==='units_convert'){ const x=$('#un-err'), a=$('#un-amt'); if(x){ x.hidden=!/isn't a unit/.test(ts.error||''); x.textContent=x.hidden?'':'OfficeKit does not know this unit. Pick one below.'; }
    if(a){ if(ts.error) a.setAttribute('aria-invalid','true'); else a.removeAttribute('aria-invalid'); } } // marked while it cannot be converted (1.0.190)
  if(ts.error){
    const m=plainError(ts.error);
    // The last good unit list stays on screen, dimmed, under the reason, so a half-typed amount never blanks the page (1.0.190).
    if(last){ el.innerHTML=/^(Type a number|Start with|Add a unit|Fill in every field)/.test(m)?'<p class="help un-wait">Type an amount to convert it.</p>':`<div class="errline">${ico('info')}<span>${esc(m)}</span></div>`;
      last.classList.remove('rise'); el.append(last); el.dataset.stale='true'; hydrate(el); return; }
    if(m==='Fill in every field to see the result.'||m==='Enter an expression to calculate.'||/happens twice/.test(m)){ el.innerHTML=`<div class="answer-empty"><div><b>${esc(m==='Enter an expression to calculate.'?'Type a calculation, or press an example.':m)}</b></div></div>`; return; }
    if(spec.id==='units_convert'){ el.innerHTML=/^(Type a number|Start with|Add a unit)/.test(m)?'<div class="answer-empty"><div><b>Type an amount to convert it.</b></div></div>':`<div class="errline">${ico('info')}<span>${esc(m)}</span></div>`; hydrate(el); return; }
    const p=PROMPT.find(x=>x[0].test(m));
    // Spoken when it appears (1.0.190: an alert; a correctable expression is said politely).
    el.innerHTML=`<div class="errline pcx-err" id="calc-err" role="${/^Check the expression syntax/.test(m)?'status':'alert'}">${ico('info')}<span><b>${esc(p?p[1]:'This calculation could not be completed.')}</b>${esc(m)}${p&&p[2]?`<br>${esc(p[2])}`:''}</span></div>`; hydrate(el); return;
  }
  if(!ts.result) return;
  if(spec.id==='units_convert'){ if(!unPaint(ts,el)) unitCommas(el); return; }
  const r=moneyResult(ts.result,spec,ts.values), pic=calcPicture(spec,{...ts,result:r}), top=$('.kv .hero',el); if(pic&&top) top.insertAdjacentHTML('afterend',pic); plainAnswer(spec,el);
  if(r.table&&r.table.caption){ const tb=$('.rbody > div[style*="overflow"]',el); if(tb) tb.outerHTML=calcTable(r.table); }
  if(!ANSWER_ONLY.has(spec.id)&&r.download&&!$('[data-pcsave]',el)){ const card=$('.rcard',el); if(card) card.insertAdjacentHTML('beforeend',`<div class="pcx-ract"><a class="link" data-pcsave>Save result</a><span class="faint">Saved results are in Activity</span></div>`); }
}
foldSync=function(spec,ts){
  const f=spec.fields.find(x=>x.id==='fold'); if(!f) return;
  let twice=false; try{ spec.compute({...coerce(spec,ts.values),fold:null}); }catch(e){ twice=/happens twice/.test(e.message); }
  if(!twice&&f.hidden) return; if(twice&&!f.hidden&&f.label===`Which ${ts.values.time}`) return;
  f.hidden=!twice; f.label=`Which ${ts.values.time}`; if(!twice) ts.values.fold=null;
  setTimeout(()=>{ if(here(spec)) redrawFields(spec); },0);
};

/* ── wrap the shared painters ── */
const bar0=bar, paint0=paintResult, click0=barClick;
bar=function(spec){
  if(spec&&spec.id==='pdf_split') splitSync(spec);
  bar0(spec);
  if(!spec||!here(spec)) return;
  try{ if(isPdf(spec)) pdfAfter(spec); else if(spec.layout==='calc'&&!spec.custom) calcAfter(spec); }catch(e){ console.error('pdfcalc',e); }
};
paintResult=function(spec){ const last=unLast(spec); paint0(spec); try{ if(spec&&spec.layout==='calc'&&!spec.custom) calcPaint(spec,last); }catch(e){ console.error('pdfcalc',e); } };
barClick=function(id){
  const spec=st.spec;
  if(spec&&spec.layout==='calc'&&!spec.custom&&id==='b-copy'&&!(st.barFns&&st.barFns[id])&&canRun(st.tool)){ toast('Result copied with inputs and units.'); return; }
  const r=click0(id);
  if(isPdf(spec)&&id==='b-dl'&&canRun(st.tool)) setTimeout(()=>{ const s=$('#status'); if(s) s.innerHTML=`${ico('check')}Download started. Your originals are unchanged.`; },0);
  return r;
};

/* ── clicks and keys for the pieces above ── */
document.addEventListener('click',e=>{
  const spec=st.spec; if(!spec||st.view!=='tool') return;
  const q=s=>e.target.closest&&e.target.closest(s); let el;
  if(q('#status [data-pe="cancel"]')&&PCX.ed){ PCX.ed.ts.busy=0; toast('Cancellation requested.'); PCX.ed.draw(); return; }
  if((el=q('[data-pcsplit]'))){ const k=el.dataset.pcsplit; if(el.getAttribute('aria-disabled')==='true'||el.classList.contains('dis')) return; k==='add'?splitAdd(spec):splitRemove(spec,k); return; }
  if((el=q('[data-pcun]'))){ tstate(spec).pcState=el.dataset.pcun; const card=$('#tfields'); if(card) card.closest('.card').hidden=el.dataset.pcun!=='locked'; bar(spec); return; }
  if((el=q('[data-pctable]'))){ const ts=tstate(spec); ts.pcTable=+el.dataset.pctable; const lab=['Page 2 · Table 1 · 42 rows · 4 columns','Page 3 · Table 1 · 18 rows · 3 columns','Page 5 · Table 2 · 7 rows · 5 columns'][ts.pcTable]; ts.result={...spec.result,title:`3 tables found · ${lab}`}; paintResult(spec); bar(spec); return; }
  if((el=q('[data-pcfmt]'))){ tstate(spec).pcFmt=el.dataset.pcfmt; bar(spec); return; }
  if((el=q('[data-pcpage]'))){ const ts=tstate(spec); ts.tab='Visual'; ts.pcOld=ts.pcNew=+el.dataset.pcpage; $$('[data-ttab]').forEach(b=>b.setAttribute('aria-selected',b.dataset.ttab==='Visual')); bar(spec); return; }
  if(q('[data-ttab]')&&spec.id==='pdf_compare') setTimeout(()=>bar(spec),0);
  if((el=q('[data-pccopy]'))){ toast(`Copied ${el.dataset.pccopy}`); const s=$('#status'); if(s) s.textContent=`Copied ${el.dataset.pccopy}`; return; }
  if((el=q('[data-pcsave]'))){ const ts=tstate(spec), key=spec.id+JSON.stringify(ts.values);
    if(!gate(st.tool.n,toolIcon(st.tool),()=>{})) return;
    if(PCX.saved.has(key)){ toast('This exact result is already saved in Activity.'); return; }
    PCX.saved.add(key); toast('Saved on this device. Find it in Activity → Saved results.'); el.textContent='Saved'; return; }
});
document.addEventListener('input',e=>{ const T=e.target; if(!T.dataset||!T.dataset.pcvis) return; const ts=tstate(st.spec); ts[T.dataset.pcvis==='old'?'pcOld':'pcNew']=Math.max(1,Math.min(2000,+T.value||1)); });
document.addEventListener('keydown',e=>{
  const spec=st.spec; if(!spec||st.view!=='tool') return;
  if(spec.id==='pdf_unlock'&&e.key==='Enter'&&e.target.matches&&e.target.matches('input[type=password]')&&!$('#b-act').disabled&&!$('#b-act').hidden){ e.preventDefault(); runAction(); }
});

/* ── Delete / reorder pages: modes, blank-page review, paging, drag and Alt+arrows ── */
if(SPECS.pdf_delete_blank_pages) SPECS.pdf_delete_blank_pages.custom='pdf-pages';
BESPOKE['pdf-pages']=(spec,v,t)=>{
  const ts=tstate(spec), del=/delete/.test(spec.id), f=spec.input.sample[0], N=pagesOf(f);
  ts.mode=ts.mode||(spec.id==='pdf_delete_blank_pages'?'Blank pages':'By number'); ts.level=ts.level||'Almost white (specks and scan noise allowed)'; ts.at=ts.at||0;
  if(!ts.pages){ ts.pages=Array.from({length:N},(_,i)=>({n:i+1,x:false})); if(spec.id==='pdf_reverse_pages') ts.pages.reverse(); }
  const BL=N>=40?[6,14,22,39]:[7,18], blanks=()=>ts.level==='Completely white'?(N>=40?[22,39]:[]):BL;
  const draw=()=>{
    if(!ts.file){ v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}<div class="drop" data-drop><span class="di">${ico('pdf')}</span><div><b>Drop a PDF here</b><span>${esc(spec.input.hint||'')}</span></div><button class="btn" data-pg="choose">${ico('plus')}Choose files…</button></div>${msgs(spec)}</div>`; hydrate(v); ownBar('Choose a PDF to see its pages.',[{l:spec.action,p:1,dis:1}]); return; }
    if(ts.loading){ v.innerHTML=`<div class="tool"><div class="flist"><div class="frow"><span class="ftype pdf">PDF</span><div class="fn"><b>${esc(f.name)}</b><span>${esc(f.meta)}</span></div></div></div><p class="pcx-line">${del&&ts.mode==='Blank pages'?'Looking for blank pages…':'Loading page count and preview…'}</p></div>`; ownBar('Rendering page previews locally…',[{l:spec.action,p:1,dis:1}]); return; }
    if(ts.done){ const left=ts.done.left;
      v.innerHTML=`<div class="tool"><div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${del?(ts.done.n===1?'Page deleted':'Pages deleted'):'Pages reordered'}</b><div class="m">${del?`${ts.done.n} page${ts.done.n>1?'s':''} removed · ${left} pages left.`:`${N} pages in the new order.`}</div></div><a class="link" data-pg="again" style="margin-left:auto">${del?'Delete pages from another PDF':'Reorder another PDF'}</a></div><div class="rbody"><div style="display:flex;gap:14px;align-items:center"><span class="ftype pdf" style="width:44px;height:56px;font-size:10px">PDF</span><div class="muted" style="font-size:13.5px"><b>${esc(stem(f))}_${del?'pages-removed':'reordered'}.pdf</b> · 1 original unchanged</div></div></div><div class="rfoot">${ico('mac')}Made on this Mac · nothing uploaded · your original is unchanged</div></div></div>`;
      hydrate(v); ownBar(`${ico('check')}${del?'Pages deleted':'Pages reordered'}`,[{l:'Download PDF',p:1,ic:'download',fn:()=>{ toast('Saved to Downloads'); $('#status').innerHTML=`${ico('check')}Download started. Your original PDF remains unchanged.`; }}],'ok'); return; }
    const marked=del?(ts.mode==='Blank pages'?(ts.blank||[]).length:ts.pages.filter(p=>p.x).length):0;
    const from=ts.at*24, view=ts.pages.slice(from,from+24);
    const head=`<div class="pcx-fhead"><span class="ftype pdf">PDF</span><b>${esc(f.name)}</b><span class="faint">${N} pages</span><a class="link" data-pg="change">Change</a>${!del?'<a class="link" data-pg="rev" style="margin-left:auto">Reverse order</a><a class="link" data-pg="reset">Reset</a>':''}</div>`;
    const modeSeg=del?`<div class="seg" role="group" aria-label="Delete" style="margin-bottom:12px">${['By number','Blank pages'].map(m=>`<button aria-pressed="${m===ts.mode}" data-pgm="${m}">${m}</button>`).join('')}</div>`:'';
    let body='';
    if(del&&ts.mode==='Blank pages'){ const found=blanks();
      body=`<div class="card"><div class="fields"><div class="fld"><label for="pc-blank">Counts as blank</label><div class="input sel"><select id="pc-blank" data-pglevel>${['Almost white (specks and scan noise allowed)','Completely white'].map(o=>`<option ${o===ts.level?'selected':''}>${o}</option>`).join('')}</select></div></div></div>
        ${found.length?`<p class="pcx-line">${found.length} blank page${found.length>1?'s':''} found. Untick a page to keep it.</p><div class="pcx-chips">${found.map(n=>`<div class="checkrow" role="checkbox" aria-checked="${(ts.blank||[]).includes(n)}" data-pgb="${n}"><span class="ck">${ico('check')}</span><span class="t">Page ${n}</span></div>`).join('')}</div>`:'<p class="pcx-line">No blank pages found. Nothing will be deleted.</p>'}</div>`;
    } else {
      body=`${N>24?`<div class="pcx-grow"><span class="faint">Showing ${from+1}–${Math.min(from+24,N)} of ${N} pages</span><a class="link" data-pg="prev" ${ts.at?'':'aria-disabled="true"'}>Previous pages</a><a class="link" data-pg="next" ${from+24<N?'':'aria-disabled="true"'}>Next pages</a></div>`:`<p class="faint pcx-cap">Showing 1–${N} of ${N} pages</p>`}
      <div class="pcx-grid">${view.map((p,j)=>{ const i=from+j; return `<div class="pcx-card${p.x?' x':''}" ${del?'':`draggable="true" tabindex="0" data-pgi="${i}" aria-label="Page ${p.n}, position ${i+1}"`}><div class="pg">${'<div class="ln"></div>'.repeat(6)}</div><div class="pcx-cl">Page ${p.n}</div>${del?`<a class="link ${p.x?'':'red'}" data-pd="${i}">${p.x?'Keep this page':'Delete this page'}</a>`:`<span class="pcx-mv"><a class="link" data-pm="${i}" data-d="-1" ${i?'':'aria-disabled="true"'} aria-label="Move page earlier">←</a><a class="link" data-pm="${i}" data-d="1" ${i<N-1?'':'aria-disabled="true"'} aria-label="Move page later">→</a></span>`}</div>`; }).join('')}</div>
      <p class="faint pcx-cap">${del?`${marked} pages selected for removal · ${N-marked} will remain${marked===N?' · keep at least one page':''}`:'Use the arrows, Alt + ↑ / Alt + ↓, or drag pages to change order.'}</p>`;
    }
    v.innerHTML=`<div class="tool" style="max-width:980px">${lockLine(t)}${head}${modeSeg}${del?'<div class="pcx-note warn">Deleting pages creates a new PDF. It is not secure redaction; removed information may still exist in other copies or files.</div>':''}${body}${wyg(`${stem(f)}_${del?'pages-removed':'reordered'}.pdf`,del?'A copy without the pages you picked':'The pages in the order above')}${msgs(spec)}</div>`;
    hydrate(v);
    const label=del&&ts.mode==='Blank pages'?(marked?`Delete ${marked} page${marked>1?'s':''}`:'Delete pages'):spec.id==='pdf_reverse_pages'?'Create reordered PDF':spec.action;
    ownBar(del?`${marked} page${marked===1?'':'s'} selected`:'1 PDF ready. Originals remain unchanged.',[{l:label,p:1,dis:del&&(marked===0||marked>=N),fn:paidOr(t,t.n,async()=>{ $('#b-act').innerHTML=`<span class="spin"></span>${del?'Deleting…':'Reordering…'}`; await sleep(900); ts.done={n:marked,left:N-marked}; draw(); })}]);
  };
  const load=()=>{ ts.loading=1; draw(); setTimeout(()=>{ ts.loading=0; if(del&&ts.mode==='Blank pages'){ const b=blanks(); ts.blank=b.length===N?b.slice(0,-1):[...b]; } if(here(spec)) draw(); },600); };
  v.onclick=e=>{ const d=e.target.closest('[data-pd]'), m=e.target.closest('[data-pm]'), g=e.target.closest('[data-pg]'), pm=e.target.closest('[data-pgm]'), pb=e.target.closest('[data-pgb]');
    if(g){ if(g.getAttribute('aria-disabled')==='true') return; const k=g.dataset.pg;
      if(k==='choose'){ ts.file=1; load(); return; } if(k==='change'||k==='again'){ ts.file=0; ts.done=0; ts.pages=null; ts.at=0; BESPOKE['pdf-pages'](spec,v,t); return; }
      if(k==='rev') ts.pages.reverse(); if(k==='reset') ts.pages.sort((a,b)=>a.n-b.n); if(k==='prev') ts.at--; if(k==='next') ts.at++; draw(); }
    else if(pm){ ts.mode=pm.dataset.pgm; if(ts.mode==='Blank pages') load(); else draw(); }
    else if(pb){ const n=+pb.dataset.pgb; ts.blank=(ts.blank||[]).includes(n)?ts.blank.filter(x=>x!==n):[...(ts.blank||[]),n]; draw(); }
    else if(d){ ts.pages[+d.dataset.pd].x=!ts.pages[+d.dataset.pd].x; draw(); }
    else if(m){ if(m.getAttribute('aria-disabled')==='true') return; move(+m.dataset.pm,+m.dataset.d); } };
  const move=(i,dd)=>{ const j=i+dd; if(j<0||j>=ts.pages.length) return; [ts.pages[i],ts.pages[j]]=[ts.pages[j],ts.pages[i]]; draw(); const c=$(`[data-pgi="${j}"]`,v); if(c) c.focus(); };
  v.onchange=e=>{ if(e.target.matches('[data-pglevel]')){ ts.level=e.target.value; load(); } };
  v.onkeydown=e=>{ const c=e.target.closest&&e.target.closest('[data-pgi]'); if(c&&e.altKey&&(e.key==='ArrowUp'||e.key==='ArrowDown')){ e.preventDefault(); move(+c.dataset.pgi,e.key==='ArrowUp'?-1:1); } };
  v.ondragstart=e=>{ const c=e.target.closest('[data-pgi]'); if(c){ ts.drag=+c.dataset.pgi; e.dataTransfer.effectAllowed='move'; } };
  v.ondragover=e=>{ if(e.target.closest('[data-pgi]')) e.preventDefault(); };
  v.ondrop=e=>{ const c=e.target.closest('[data-pgi]'); if(!c||ts.drag==null) return; e.preventDefault(); const to=+c.dataset.pgi, [p]=ts.pages.splice(ts.drag,1); ts.pages.splice(to,0,p); ts.drag=null; draw(); };
  draw();
};

/* ── PDF editor: every panel today's editor has (full editor, exempt from the button limit) ── */
BESPOKE['pdf-editor']=(spec,v,t)=>{
  const ts=tstate(spec); ts.mode=ts.mode||'Annotate'; ts.tool=ts.tool||'Select'; ts.marks=ts.marks||[]; ts.redo=ts.redo||[]; ts.page=ts.page||1; ts.shape=ts.shape||'Rectangle'; ts.zoom=ts.zoom||'Fit width'; ts.objs=ts.objs||8;
  const TOOLS={Annotate:['Select','Pen','Highlight','Text','Shapes','Eraser','Pan'],Edit:['Edit text','Edit images','Add text','Add image','Recognise scanned text'],Sign:['Signature appearance','Sign with certificate']};
  const DEF={Annotate:'Select',Edit:'Edit text',Sign:'Signature appearance'};
  const PARAS=['This agreement is made on 1 March 2026 between the landlord and the tenant named below.','The tenant agrees to pay rent of $2,400 per month, due on the first day of each month.','A deposit of $4,800 is held for the length of the tenancy and returned within 30 days.','The property is let furnished, as described in the inventory schedule in Appendix B.','Either party may end the agreement with two months’ written notice.'];
  const FONTS=['Helvetica','Helvetica Bold','Helvetica Oblique','Helvetica Bold Oblique','Times Roman','Times Bold','Times Italic','Times Bold Italic','Courier','Courier Bold','Courier Oblique','Courier Bold Oblique'];
  const OBJ=['Text: Residential Lease Agreement',...PARAS.map(p=>'Text: '+p.slice(0,38)+'…'),'Image: Company logo','Text: Initials box (form field)','Annotation: Highlight','Annotation: Note','Image: Floor plan','Text: Page footer'];
  const fld=(l,c,id)=>`<div class="fld"><label ${id?`for="${id}"`:''}>${l}</label>${c}</div>`, inp=(v2,a='')=>`<div class="input"><input value="${esc(v2)}" ${a}></div>`, sel=(o,d,a='')=>`<div class="input sel"><select ${a}>${o.map(x=>`<option ${x===d?'selected':''}>${esc(x)}</option>`).join('')}</select></div>`;
  const color=(l,c)=>fld(l,`<div class="input"><input type="color" value="${c}" style="flex:none;width:28px;height:24px"><span class="mono" style="margin-left:8px">${c}</span></div>`);
  const coords=`<details class="pcx-coords"><summary>Place by coordinates</summary><div class="pcx-g4">${['X','Y','Width','Height'].map((k,i)=>fld(k,inp([72,540,180,48][i],'type="number"'))).join('')}</div><a class="link acc" data-pe="place">Place on page</a><p class="faint pcx-cap">PDF points. A keyboard alternative to dragging.</p></details>`;
  const style=(textOnly)=>textOnly?color('Color','#185c89'):`${color('Color','#185c89')}${color('Outline color','#ffffff')}${fld('Line width',inp(2,'type="number" min="1" max="24"'))}${fld('Outline width',inp(0,'type="number" min="0" max="24"'))}`;
  const pos=`<div class="pcx-g4">${['X','Y','Width','Height'].map((k,i)=>fld(k,inp([96,300,404,60][i],'type="number"'))).join('')}</div>`;
  function panel(){
    const T=ts.tool;
    if(ts.selAnn!=null&&T==='Select') return `<h2>Annotation</h2><div class="fields">${fld('Annotation text',`<textarea class="ta" style="min-height:60px" maxlength="10000">Check the deposit clause</textarea>`)}${style()}<div class="fgroup">Position and size</div>${pos}</div><a class="link red" data-pe="delsel">Delete selected</a>`;
    if(T==='Pen'||T==='Highlight') return `<h2>${T}</h2><div class="fields">${style()}</div><p class="faint pcx-cap">Drag on the page to place it.</p>${coords}`;
    if(T==='Shapes') return `<h2>Shapes</h2><div class="seg pcx-shapes">${['Rectangle','Circle','Line','Arrow','Text callout'].map(x=>`<button aria-pressed="${x===ts.shape}" data-pshape="${x}">${x}</button>`).join('')}</div><div class="fields">${ts.shape==='Text callout'?fld('Text',`<textarea class="ta" style="min-height:52px" maxlength="10000">Note</textarea>`)+fld('Text size',inp(14,'type="number" min="6" max="120"')):''}${style()}</div><p class="faint pcx-cap">Drag on the page to place it.</p>${coords}`;
    if(T==='Text'||T==='Add text') return `<h2>${T}</h2><div class="fields">${fld('Text',`<textarea class="ta" style="min-height:52px" maxlength="10000">Note</textarea>`)}${fld('Text size',inp(14,'type="number" min="6" max="120"'))}${style(T==='Add text')}</div><p class="faint pcx-cap">Drag on the page to place it.</p>${coords}`;
    if(T==='Eraser') return `<h2>Eraser</h2><p class="muted">Eraser removes annotations only. Original content is unchanged.</p>`;
    if(T==='Edit text'){ if(ts.selText==null) return `<h2>Edit text</h2><p class="muted">Click text on the page, or choose it in the Object list.</p>`;
      if(ts.selText==='footer') return `<h2>Edit text</h2><div class="pcx-note warn">This object cannot be edited safely. Its text uses a font that cannot be re-encoded.</div>`;
      return `<h2>Edit text</h2><div class="fields">${fld('Text content',`<textarea class="ta" style="min-height:90px" maxlength="10000" data-pe-edit>${esc(PARAS[ts.selText])}</textarea>`)}${fld('Replacement font',sel(FONTS,'Times Roman'))}${fld('Text size',inp(12.5,'type="number" min="6" max="120" data-pe-edit'))}</div><p class="faint pcx-cap">Matched to the original font (Times-Roman). Built-in fonts cover Western European letters and common punctuation. Review the layout after applying.</p>`; }
    if(T==='Edit images'){ if(!ts.selImg) return `<h2>Edit images</h2><p class="muted">Click an image on the page, or choose it in the Object list.</p>`;
      return `<h2>Edit images</h2><div class="fields">${fld('Replacement image','<a class="link acc" data-pe="img">Choose image…</a><span class="faint pcx-cap">PNG or JPEG, up to 8 MB</span>')}${fld('Rotate image',sel(['No rotation','90° clockwise','180°','270° clockwise'],'No rotation','data-pe-edit'))}<div class="fgroup">Crop image · intrinsic pixels</div><div class="pcx-g4">${['Left','Top','Right','Bottom'].map(k=>fld(k,inp(0,'type="number" min="0" data-pe-edit'))).join('')}</div><div class="fgroup">Position and size</div>${pos}</div><a class="link red" data-pe="delsel">Delete selected</a>`; }
    if(T==='Add image') return `<h2>Add image</h2><div class="fields">${fld('Image file','<a class="link acc" data-pe="img">Choose image…</a><span class="faint pcx-cap">PNG or JPEG, up to 8 MB</span>')}</div><p class="faint pcx-cap">Drag on the page to place it.</p>${coords}`;
    if(T==='Recognise scanned text'){ if(ts.ocr==='review') return `<h2>Review recognised text</h2><div class="pcx-ocr"><div class="pcx-scan"></div><textarea class="ta" style="min-height:52px">Inventory schedule · Appendix B</textarea></div><div class="pcx-ocr"><div class="pcx-scan"></div><textarea class="ta" style="min-height:52px">Living room: sofa, two armchairs, oak table</textarea></div><div class="checkrow" role="checkbox" aria-checked="${!!ts.ocrOk}" data-pe="ocrok"><span class="ck">${ico('check')}</span><span class="t">I reviewed the recognised text</span></div>`;
      return `<h2>Recognise scanned text</h2><div class="fields">${fld('Installed OCR language',inp('eng','maxlength="40"'))}${fld('Output',sel(['Editable reconstruction','Searchable text layer'],ts.ocrOut||'Editable reconstruction','data-pe-ocrout'))}</div><p class="faint pcx-cap">Recognition runs on this Mac. Each region is shown for review before it is applied.</p>`; }
    if(T==='Signature appearance') return `<h2>Signature appearance</h2><div class="fields">${fld('Appearance source',sel(['Draw signature on page','Use signature image'],ts.sigSrc||'Draw signature on page','data-pe-sigsrc'))}${ts.sigSrc==='Use signature image'?fld('Image file','<a class="link acc" data-pe="img">Choose image…</a><span class="faint pcx-cap">PNG or JPEG, up to 8 MB</span>'):''}</div><p class="faint pcx-cap">This is a visual signature only. Use Sign with certificate for a cryptographic signature.</p>${coords}`;
    if(T==='Sign with certificate'){ const src=ts.certSrc||'Certificate file (.p12 / .pfx)';
      return `<h2>Sign with certificate</h2><div class="fields">${fld('Certificate source',sel(['Certificate file (.p12 / .pfx)','USB DSC token'],src,'data-pe-certsrc'))}${src==='USB DSC token'?'<p class="faint pcx-cap">Uses the token’s installed middleware on this Mac.</p>':fld('Certificate file',`<a class="link acc" data-pe="cert">${ts.certFile?'Choose another…':'Choose certificate…'}</a><span class="faint pcx-cap">${ts.certFile?'Sam-Patel.p12 · 3 KB':'.p12 or .pfx, up to 2 MB'}</span>`)}${fld('Certificate password / token PIN',inp('','type="password" maxlength="1024" autocomplete="off"'))}${ts.certs?fld('Certificate',sel(['Sam Patel · issued by Example CA · valid to 2027-11-30'],'')):''}<div class="swrow" role="switch" aria-checked="${ts.vis!==false}" tabindex="0" data-pe="vis"><span>Visible signature (drag on the page)</span><span class="sw"></span></div>${fld('Reason (optional)',inp('','maxlength="200"'))}</div>${ts.vis!==false?coords:''}<p class="faint pcx-cap">Integrity is checked on this Mac. No online trust or revocation checks are made. Passwords and PINs are never stored.</p><a class="link" data-pe="verify">Check existing signatures</a>${ts.verify?'<div class="card pcx-verify"><b>Signature verification</b><p class="muted">No digital signatures found.</p></div>':''}`; }
    return '';
  }
  function primary(){
    const T=ts.tool;
    if(T==='Edit text'&&ts.selText!=null&&ts.selText!=='footer') return {l:'Apply edit',fn:()=>{ if(!ts.edited){ $('#status').textContent='Change the text, its font or size first.'; return; } ts.marks.push('e'+ts.selText); ts.edited=0; ts.selText=null; toast('Edit applied'); draw(); }};
    if(T==='Edit images'&&ts.selImg) return {l:'Apply edit',fn:()=>{ if(!ts.edited){ $('#status').textContent='Change the image, its position, rotation or crop first.'; return; } ts.edited=0; ts.selImg=0; ts.marks.push('img'); toast('Edit applied'); draw(); }};
    if(T==='Recognise scanned text') return ts.ocr==='review'?{l:'Apply reviewed text',dis:!ts.ocrOk,fn:()=>{ ts.ocr=0; ts.ocrOk=0; ts.marks.push('ocr'); toast('Reviewed text applied'); draw(); }}:{l:'Recognise this page',fn:()=>job('Recognising page '+ts.page+'…',()=>{ ts.ocr='review'; })};
    if(T==='Sign with certificate'&&!ts.signed) return ts.certs?{l:'Sign PDF',fn:()=>job('Signing…',()=>{ ts.signed=1; })}:{l:'Read certificates',dis:src0()&&!ts.certFile,fn:()=>{ if(src0()&&!ts.certFile){ $('#status').textContent='Read and choose a certificate first.'; return; } ts.certs=1; draw(); }};
    return {l:'Download PDF',ic:'download',fn:()=>{ toast('Saved edited.pdf'); $('#status').textContent='Download started.'; }};
  }
  const tIdx=i=>ts.marks.indexOf(ts.marks.filter(m=>/^t,/.test(m))[i]);
  const src0=()=>(ts.certSrc||'Certificate file (.p12 / .pfx)')!=='USB DSC token';
  async function job(label,then){ ts.busy=label; draw(); await sleep(1400); if(!ts.busy) return; ts.busy=0; then(); if(here(spec)) draw(); }
  const draw=()=>{
    if(!ts.file){ v.innerHTML=`<div><div class="tool"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}<div class="drop" data-drop><span class="di">${ico('pdf')}</span><div><b>Edit, annotate or sign a PDF</b><span>Drop a PDF here. Your originals are unchanged. · up to 64 MB</span></div><button class="btn" data-pe="open">${ico('plus')}Choose PDF…</button></div>${msgs(spec)}</div></div>`; hydrate(v); ownBar('Choose a PDF to begin.',[]); return; }
    const p=panel(), selTool=['Select','Edit text','Edit images'].includes(ts.tool);
    const marks=ts.marks.filter(m=>/^t,/.test(m)).map((m,i)=>{ const [,x,y]=m.split(','); return `<div class="pcx-ann${ts.selAnn===i?' on':''}" data-pann="${i}" style="left:${x}px;top:${y}px">Initialled · SP</div>`; }).join('');
    v.innerHTML=`<div class="pcx-ed">
      <div class="pcx-edhead"><b>Lease-agreement.pdf</b><span class="faint">14 pages</span><a class="link" data-pe="replace">Replace…</a><a class="link" data-pe="close">Close</a>
        <span class="pcx-sp"></span>${selTool?`<div class="input sel pcx-obj"><select aria-label="Object" data-pe-obj><option>Items on this page</option>${OBJ.slice(0,ts.objs).map(o=>`<option>${esc(o)}</option>`).join('')}</select></div>${ts.objs<OBJ.length?'<a class="link" data-pe="more">Show more items</a>':''}`:''}
        <span class="faint">Page</span><div class="input pcx-pgno"><input type="number" min="1" max="14" value="${ts.page}" aria-label="Page" data-pe-page></div><span class="faint">of 14</span>
        <div class="input sel pcx-zoom"><select aria-label="Zoom" data-pe-zoom>${['Fit width','Fit page','50%','75%','100%','125%','150%','200%','300%','400%'].map(z=>`<option ${z===ts.zoom?'selected':''}>${z}</option>`).join('')}</select></div></div>
      <div class="pcx-edbar"><div class="seg">${['Annotate','Edit','Sign'].map(m=>`<button aria-pressed="${m===ts.mode}" data-pm2="${m}">${m}</button>`).join('')}</div><div class="seg">${TOOLS[ts.mode].map(x=>`<button aria-pressed="${x===ts.tool}" data-pt2="${x}">${x}</button>`).join('')}</div><span class="pcx-sp"></span><button class="tbtn" title="Undo (⌘Z)" aria-label="Undo" data-pe="undo" ${ts.marks.length||ts.sig?'':'disabled'}>${ico('undo')}</button><button class="tbtn" title="Redo (⇧⌘Z)" aria-label="Redo" data-pe="redo" ${ts.redo.length?'':'disabled'}>${ico('redo')}</button></div>
      <div class="pcx-edmain" style="grid-template-columns:120px 1fr ${p?'280px':''}">
        <div class="thumbs" role="listbox" aria-label="Pages">${Array.from({length:6},(_,i)=>`<div class="pg ${i+1===ts.page?'on':''}" data-pp="${i+1}" tabindex="${i+1===ts.page?0:-1}" role="option" aria-selected="${i+1===ts.page}" aria-label="Page ${i+1}">${'<div class="ln"></div>'.repeat(7)}</div>`).join('')}</div>
        <div class="pcx-stage"><div class="pg" id="pepage" style="cursor:${ts.tool==='Pan'?'grab':selTool?'default':'crosshair'}"><div class="pcx-h1" data-pl="h">Residential Lease Agreement</div><div class="pcx-sub">Page ${ts.page} of 14</div>${PARAS.map((x,i)=>`<p data-pl="${i}" class="${ts.marks.includes('h'+i)?'hl ':''}${ts.selText===i?'sel ':''}${ts.marks.includes('e'+i)?'ed':''}">${esc(x)}</p>`).join('')}<div class="pcx-img${ts.selImg?' sel':''}" data-pimg>Company logo</div><p class="pcx-foot" data-pl="footer">Lease ref. LA-2026-0142 · initials ______</p>${marks}${ts.sig?'<div class="pcx-sig">Sam Patel</div>':''}</div></div>
        ${p?`<div class="pcx-side">${p}</div>`:''}</div></div>`;
    hydrate(v);
    if(ts.busy) return ownBar(`<span class="spin"></span>${esc(ts.busy)} <a class="link" data-pe="cancel">Cancel</a>`,[{l:primary().l,p:1,dis:1}]);
    const pr=primary(), n=ts.marks.length+(ts.sig?1:0);
    ownBar(ts.signed?`${ico('check')}Signed PDF is ready. Download preserves this verified signature.`:n?`${n} change${n>1?'s':''} · edited.pdf`:'Choose a tool and work on the page',[{l:pr.l,p:1,ic:pr.ic,dis:pr.dis,fn:paidOr(t,'PDF editor',pr.fn)}],ts.signed?'ok':'');
  };
  const pick=(T)=>{ ts.tool=T; ts.selAnn=null; ts.selText=null; ts.selImg=0; ts.edited=0; if(T==='Signature appearance'&&!ts.sig){ ts.sig=1; ts.redo=[]; toast('Signature placed. Drag it to move.'); } draw(); };
  v.onclick=e=>{ const m=e.target.closest('[data-pm2]'), tl=e.target.closest('[data-pt2]'), pp=e.target.closest('[data-pp]'), pe=e.target.closest('[data-pe]'), pl=e.target.closest('[data-pl]'), an=e.target.closest('[data-pann]'), im=e.target.closest('[data-pimg]'), sh=e.target.closest('[data-pshape]'), page=e.target.closest('#pepage');
    if(pe){ const k=pe.dataset.pe;
      if(k==='open') ts.file=1; else if(k==='close'){ ts.file=0; ts.marks=[]; ts.sig=0; ts.signed=0; ts.certs=0; } else if(k==='replace') toast('Choose a PDF to replace this one');
      else if(k==='undo'){ if(ts.sig&&!ts.marks.length){ ts.sig=0; ts.redo.push('sig'); } else if(ts.marks.length) ts.redo.push(ts.marks.pop()); }
      else if(k==='redo'){ const r=ts.redo.pop(); if(r==='sig') ts.sig=1; else if(r) ts.marks.push(r); }
      else if(k==='more') ts.objs=Math.min(OBJ.length,ts.objs+100); else if(k==='place'){ ts.marks.push('t,120,520'); toast('Placed on page '+ts.page); }
      else if(k==='delsel'){ if(ts.selAnn!=null){ ts.marks.splice(tIdx(ts.selAnn),1); ts.selAnn=null; } else { ts.selImg=0; toast('Image deleted'); } }
      else if(k==='img'){ toast('Choose a PNG or JPEG up to 8 MB'); ts.edited=1; } else if(k==='cert'){ ts.certFile=1; } else if(k==='vis'){ ts.vis=ts.vis===false; } else if(k==='verify'){ ts.verify=!ts.verify; }
      else if(k==='ocrok'){ ts.ocrOk=!ts.ocrOk; } else if(k==='cancel'){ ts.busy=0; toast('Cancellation requested.'); }
      draw(); return; }
    if(m){ ts.mode=m.dataset.pm2; pick(DEF[ts.mode]); return; }
    if(tl){ pick(tl.dataset.pt2); return; }
    if(sh){ ts.shape=sh.dataset.pshape; draw(); return; }
    if(pp){ ts.page=+pp.dataset.pp; draw(); return; }
    if(an&&ts.tool==='Select'){ ts.selAnn=+an.dataset.pann; draw(); return; }
    if(im&&ts.tool==='Edit images'){ ts.selImg=1; draw(); return; }
    if(pl&&ts.tool==='Edit text'){ ts.selText=pl.dataset.pl==='footer'?'footer':pl.dataset.pl==='h'?0:+pl.dataset.pl; ts.edited=0; draw(); return; }
    if(pl&&ts.tool==='Highlight'&&/^\d$/.test(pl.dataset.pl)){ const k='h'+pl.dataset.pl; ts.marks=ts.marks.includes(k)?ts.marks.filter(x=>x!==k):[...ts.marks,k]; ts.redo=[]; draw(); return; }
    if(an&&ts.tool==='Eraser'){ ts.marks.splice(tIdx(+an.dataset.pann),1); draw(); return; }
    if(page&&['Text','Add text','Shapes','Pen'].includes(ts.tool)){ const r=page.getBoundingClientRect(); ts.marks.push(`t,${Math.round(e.clientX-r.left)},${Math.round(e.clientY-r.top)}`); ts.redo=[]; draw(); }
  };
  v.onchange=e=>{ const T=e.target;
    if(T.matches('[data-pe-zoom]')){ ts.zoom=T.value; draw(); } else if(T.matches('[data-pe-page]')){ ts.page=Math.max(1,Math.min(14,+T.value||1)); draw(); }
    else if(T.matches('[data-pe-obj]')){ const o=T.value; if(/^Image/.test(o)){ ts.mode='Edit'; ts.tool='Edit images'; ts.selImg=1; } else if(/^Text: /.test(o)){ ts.mode='Edit'; ts.tool='Edit text'; const i=OBJ.indexOf(o); ts.selText=/form field|footer/i.test(o)?'footer':Math.max(0,i-1); } else if(/^Annotation/.test(o)&&ts.marks.length){ ts.selAnn=0; } draw(); }
    else if(T.matches('[data-pe-sigsrc]')){ ts.sigSrc=T.value; draw(); } else if(T.matches('[data-pe-certsrc]')){ ts.certSrc=T.value; ts.certs=0; draw(); } else if(T.matches('[data-pe-ocrout]')){ ts.ocrOut=T.value; }
    else if(T.matches('[data-pe-edit]')) ts.edited=1; };
  v.oninput=e=>{ if(e.target.matches('[data-pe-edit]')) ts.edited=1; };
  v.onkeydown=e=>{ const th=e.target.closest&&e.target.closest('[data-pp]'); if(th&&(e.key==='ArrowUp'||e.key==='ArrowDown')){ e.preventDefault(); ts.page=Math.max(1,Math.min(6,ts.page+(e.key==='ArrowUp'?-1:1))); draw(); const n=$(`[data-pp="${ts.page}"]`,v); if(n) n.focus(); } };
  PCX.ed={spec,ts,draw};
  draw();
};
/* Editor keys: ⌘Z / ⇧⌘Z, Delete, Escape and arrow nudges (ignored while typing in a field). */
document.addEventListener('keydown',e=>{
  const E=PCX.ed; if(!E||st.spec!==E.spec||st.view!=='tool'||!E.ts.file) return;
  if(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable=true]')) return;
  const ts=E.ts, k=e.key.toLowerCase();
  if((e.metaKey||e.ctrlKey)&&k==='z'){ e.preventDefault(); const b=$(`[data-pe="${e.shiftKey?'redo':'undo'}"]`); if(b) b.click(); return; }
  if((e.key==='Delete'||e.key==='Backspace')&&(ts.selAnn!=null||ts.selImg)){ e.preventDefault(); const b=$('[data-pe="delsel"]'); if(b) b.click(); return; }
  if(e.key==='Escape'&&ts.tool!==({Annotate:'Select',Edit:'Edit text',Sign:'Signature appearance'})[ts.mode]){ ts.tool=({Annotate:'Select',Edit:'Edit text',Sign:'Signature appearance'})[ts.mode]; ts.selAnn=null; E.draw(); return; }
  if(ts.selAnn!=null&&/^Arrow/.test(e.key)){ e.preventDefault(); const d=e.shiftKey?10:1, m=ts.marks.filter(x=>/^t,/.test(x))[ts.selAnn]; if(!m) return; let [,x,y]=m.split(',').map(Number); if(e.key==='ArrowLeft') x-=d; if(e.key==='ArrowRight') x+=d; if(e.key==='ArrowUp') y-=d; if(e.key==='ArrowDown') y+=d; ts.marks[ts.marks.indexOf(m)]=`t,${x},${y}`; E.draw(); }
});

/* ── Color converter: info popover with Clear recent, per-row copy, Recent up to 12, picking ── */
BESPOKE['color-picker']=(spec,v,t)=>{
  const ts=tstate(spec); ts.fmt=ts.fmt||'HEX'; ts.alpha=ts.alpha??50; ts.recent=ts.recent||['#4F46E5','#F59E0B','#10B981','#0EA5E9'];
  // Recent keeps a color as it was copied, opacity included (#RRGGBBAA), so a see-through color comes back see-through (1.0.190).
  const addRecent=h=>{ h=h.slice(0,9).toUpperCase(); ts.recent=[h,...ts.recent.filter(x=>x!==h)].slice(0,12); };
  const draw=()=>{
    let r; try{ r=spec.compute({color:ts.values.color}); ts.last=r; ts.err=null }catch(e){ ts.err=e.message; r=ts.last||spec.result; }
    const it=Object.fromEntries(r.items), hex=(it.HEX||'#1F6FEB').slice(0,7), a=Math.round((r.opacity??100)*2.55).toString(16).padStart(2,'0'), op=r.opacity??100;
    setHtml(v,`<div class="tool" style="max-width:900px"><p class="lede">${esc(spec.lede)}</p>
      <div class="split r"><div><div class="swatch" style="background:linear-gradient(${hex}${a},${hex}${a}),repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/14px 14px"></div>
        <p class="faint" style="font-size:12.5px;margin-top:6px">${op>=100?'Opaque':op+'% opaque'}</p>
        <div style="display:flex;gap:14px;margin-top:8px;flex-wrap:wrap"><a class="link acc" data-cp="pick">◉ Pick from screen</a><a class="link" data-cp="panel">Colors…</a><a class="link" data-tool="color_reader">Read an object’s color</a></div>
        <div class="fld" style="margin-top:14px"><label for="cp-alpha">Opacity <span class="mono">${op}%</span></label><input id="cp-alpha" type="range" min="0" max="100" step="1" value="${op}" data-cp="alpha"></div>
        <div class="fld" style="margin-top:12px"><span class="lbl">Recent</span>${ts.recent.length?`<div style="display:flex;gap:6px;flex-wrap:wrap">${ts.recent.map(c=>`<button data-cp="recent" data-c="${c}" title="${c}" aria-label="Use ${c}" style="width:24px;height:24px;border-radius:6px;background:${c};box-shadow:inset 0 0 0 1px var(--line-2)"></button>`).join('')}</div>`:'<p class="faint" style="font-size:12.5px">Colors you copy or pick appear here.</p>'}</div></div>
      <div><div class="card"><div class="fld"><div class="lbl pcx-cplbl"><label for="cpin">Color value</label><a class="link" data-cp="info" role="button" tabindex="0" aria-expanded="${!!ts.info}" aria-label="About the Color converter" title="About the Color converter">ⓘ</a></div>
        ${ts.info?`<div class="card pcx-info"><p>Accepts HEX (#RGB, #RGBA, #RRGGBB, #RRGGBBAA), rgb(), hsl() and hsv(), with an optional opacity from 0–1 or as a percentage. The format is detected as you type.</p><p class="faint">sRGB only: named colors, CMYK and color profiles aren't converted.</p><a class="link red" data-cp="clear" role="button" tabindex="0">Clear recent</a></div>`:''}<div class="input"><input id="cpin" value="${esc(ts.values.color)}" maxlength="128" spellcheck="false" autocomplete="off" aria-describedby="cp-hint"${ts.err?' aria-invalid="true"':''}><span class="${ts.err?'chip-warn':'chip-ok'}" style="margin-left:8px;white-space:nowrap">${ts.err?'Keeps the last color':esc(r.title||'')}</span></div>${ts.err?`<div class="help" id="cp-hint" role="alert" style="color:var(--bad)">${esc(ts.values.color.slice(0,32))}: ${esc(ts.err.replace(/^[^:]*: /,''))} The last valid color stays shown.</div>`:'<div class="help" id="cp-hint">Paste or type any format: HEX, rgb(), hsl() or hsv().</div>'}</div>
        <div class="kv" style="margin-top:14px">${['HEX','RGB','HSL','HSV','Swift'].map(k=>`<div class="row" style="cursor:pointer;${ts.fmt===k?'color:var(--accent-ink)':''}" data-cp="fmt" data-k="${k}"><span style="flex:none;width:60px">${k}</span><b class="mono" style="flex:1;text-align:left;font-size:12.5px">${esc(it[k]||'')}</b><a class="link" data-cp="copyrow" data-k="${k}">Copy</a></div>`).join('')}</div></div>
        <div class="pair" style="margin-top:12px"><div class="card" style="background:${r.shown||hex};color:#fff"><b>Text on this color</b><div class="mono" style="margin-top:4px">${esc(contrastSay(it['Text on this color']))}</div></div><div class="card"><b style="color:${r.shown||hex}">This color on white</b><div class="mono" style="margin-top:4px">${esc(contrastSay(it['This color on white']))}</div></div></div>
        <p class="faint" style="font-size:12.5px;margin-top:6px">How well the text stands out${op<100?', with the color as it looks on a white page':''}. The web standard (AA) asks for 4.5 or more.</p></div></div>${msgs(spec)}</div>`);
    hydrate(v);
    const copy=k=>{ addRecent(it.HEX||hex); const row=lastPress&&lastPress.el.dataset.cp==='copyrow'; draw(); if(row) lastPress.el=$(`[data-cp=copyrow][data-k="${k}"]`,v); toast(`Copied ${k}: ${it[k]}`); const s2=$('#status'); if(s2) s2.textContent=`Copied ${k}: ${it[k]}`; };
    ownBar('Click a format to make it the one Copy uses',[{l:'Copy '+ts.fmt,p:1,fn:()=>copy(ts.fmt)}]);
    const inp=$('#cpin'); inp.oninput=()=>{ ts.values.color=inp.value; clearTimeout(ts.t); ts.t=setTimeout(()=>{ draw(); const n=$('#cpin'); n.focus(); n.setSelectionRange(n.value.length,n.value.length); },150); };
    // Leaving the field keeps the color that is in it now, not the one last drawn (the redraw waits 150 ms after a key).
    inp.onchange=()=>{ let now; try{ now=Object.fromEntries(spec.compute({color:inp.value}).items).HEX; }catch(_){ return; } if(now){ addRecent(now); draw(); } };
    v._copy=copy;
  };
  v.onclick=e=>{ const c=e.target.closest('[data-cp]'); if(!c) return; const k=c.dataset.cp;
    if(k==='copyrow'){ e.stopPropagation(); v._copy(c.dataset.k); return; }
    if(k==='fmt'){ ts.fmt=c.dataset.k; draw(); } else if(k==='recent'){ ts.values.color=c.dataset.c; draw(); }
    else if(k==='info'){ ts.info=!ts.info; draw(); const n=$('[data-cp=info]',v); if(n) n.focus(); } else if(k==='clear'){ ts.recent=[]; draw(); $('#status').textContent='Recent colors cleared.'; }
    else if(k==='pick'){ $('#status').textContent='Click anywhere on screen to pick a color. Esc cancels.'; setTimeout(()=>{ if(!here(spec)) return; ts.values.color='#E5484D'; addRecent('#E5484D'); draw(); $('#status').textContent='Picked #E5484D from the screen.'; },1400); }
    else if(k==='panel'){ toast('Opens the macOS Colors panel'); ts.values.color='#10B981'+Math.round(ts.alpha*2.55).toString(16).padStart(2,'0').toUpperCase(); addRecent('#10B981'); draw(); } };
  v.onkeydown=e=>{ if((e.key==='Enter'||e.key===' ')&&e.target.matches&&e.target.matches('[data-cp=info],[data-cp=clear]')){ e.preventDefault(); e.target.click(); } }; // the ⓘ and Clear recent work from the keyboard
  v.oninput=e=>{ if(e.target.dataset.cp==='alpha'){ ts.alpha=+e.target.value; const h=(ts.values.color.match(/^#?([0-9a-f]{6})/i)||[])[1]; if(h) ts.values.color='#'+h+Math.round(ts.alpha*2.55).toString(16).padStart(2,'0'); draw(); } };
  draw();
};
})();
