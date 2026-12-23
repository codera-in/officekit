/* ── Parity fix: misc & files slice ──
   File tools (File inspector, Find files, Compare files & folders, ZIP & archives, Rename, Split & join, Restore from Trash),
   Storage, Applications, PII, Bank statement, Password, Invoices and PDF inspect, brought in line with today's app.
   Copy, states and limits come from the old-app inventory (parity/part-miscfiles.json, each row names its source line).
   "Prototype:" lines are review helpers that show a state the sample data would not reach on its own. */

const MF={desktop:true};
const mfSleep=ms=>new Promise(r=>setTimeout(r,ms));
const mfDemo=items=>`<div class="mf-demo">Prototype: ${items.map(([k,l])=>`<a class="link" data-mfdemo="${k}">${esc(l)}</a>`).join(' · ')}</div>`;
const mfLinks=links=>links.map(l=>`<a class="link acc" data-mfpick="${l[0]}">${esc(l[1])}</a>`).join('<span class="faint" style="display:inline"> · </span>');
const mfZone=(icon,title,hint,links,extra='')=>`<div class="drop" data-drop><span class="di">${ico(icon)}</span><div style="flex:1;min-width:0"><b>${esc(title)}</b>${hint?`<span>${esc(hint)}</span>`:''}${extra}</div>${links.slice(1).length?`<span class="dz-alt">${mfLinks(links.slice(1))}</span>`:''}<button class="btn" data-mfpick="${links[0][0]}">${ico('plus')}${esc(links[0][1])}</button></div>`;
const mfChosen=(icon,title,sub,links)=>`<div class="drop mf-chosen"><span class="di">${ico(icon)}</span><div style="flex:1;min-width:0"><b>${esc(title)}</b>${sub?`<span>${esc(sub)}</span>`:''}</div><span class="mf-zl">${mfLinks(links)}</span></div>`;
const mfNoDesk=`<div class="errline">${ico('info')}<span>Direct file access requires the OfficeKit desktop app. No files have been copied.</span></div>`;
const mfHex=(s,n)=>{ let h=2166136261>>>0, o=''; while(o.length<n){ for(const c of s+o.length) h=Math.imul(h^c.charCodeAt(0),16777619)>>>0; o+=h.toString(16).padStart(8,'0'); } return o.slice(0,n); };
/* Render a spec's own fields with private attributes, so main.js's generic handlers leave them alone. */
const mfFields=(spec,ts)=>fieldsHTML(spec,ts).replace(/data-(seg|f|tog)=/g,'data-mf$1=');
function mfFieldEvents(v,ts,redraw){
  v.oninput=v.onchange=e=>{ const f=e.target.dataset&&e.target.dataset.mff; if(!f) return; ts.values[f]=e.target.value; if(e.type==='change'||e.target.tagName==='SELECT') redraw(true); else { clearTimeout(ts.mfT); ts.mfT=setTimeout(()=>redraw(true),220); } };
  /* The click part: call it first from the screen's own v.onclick (listeners on #v-tool would pile up across tools). */
  return e=>{ const s=e.target.closest('[data-mfseg]'), g=e.target.closest('[data-mftog]');
    if(s){ ts.values[s.dataset.mfseg]=s.dataset.v; redraw(); return true; } if(g){ ts.values[g.dataset.mftog]=!ts.values[g.dataset.mftog]; redraw(); return true; } return false; };
}
/* Redraw without losing the caret in the field being typed into. */
function mfKeepFocus(v,fn){ const a=document.activeElement, k=a&&v.contains(a)&&(a.dataset.mff||a.dataset.mfin), pos=a&&a.selectionStart; fn(); if(!k) return; const n=$(`[data-mff="${k}"],[data-mfin="${k}"]`,v); if(n){ n.focus(); try{ n.setSelectionRange(pos,pos); }catch(e){} } }
/* A long file job: the status line shows its progress count and a Cancel link (shell rule for ZIP, extract, split, join, rename, undo). */
async function mfJob(ts,verb,steps,draw){
  ts.job={verb,n:0,cancel:false}; draw();
  for(let i=1;i<=steps;i++){ await mfSleep(260); if(!ts.job||ts.job.cancel) break; ts.job.n=i; if(st.spec&&tstate(st.spec)===ts) draw(); }
  const ok=ts.job&&!ts.job.cancel; ts.job=null; return ok;
}
const mfJobLine=ts=>ts.job?`${esc(ts.job.verb)}${ts.job.n?` ${ts.job.n} done`:''} · <a class="link" data-mfcancel>Cancel</a>`:'';
function mfBusySwitch(){ return Object.values(TS).some(x=>x.job); }

/* ── File inspector (File Checksum Generator, File Type Detector and File info open it too) ── */
const MF_FILES={
  'IMG_5120.HEIC':{type:'HEIC image · image/heic',size:'2,936,012 bytes · 2.8 MB',created:'14 Nov 2026, 10:32',mod:'14 Nov 2026, 10:32',perm:'You can read and write · rw-r--r--',photo:{taken:'14 Nov 2026, 10:32',camera:'Apple iPhone 15',size:'4032 × 3024 · 72 DPI',loc:'51.45123, -2.59876',cols:['#3b5b7a','#c9b79c','#e8e2d6','#6f7f52','#2c2a26']}},
  'invoice-0412.pdf':{type:'PNG image · image/png',size:'190,668 bytes · 186.2 KB',created:'3 Dec 2026, 14:08',mod:'3 Dec 2026, 14:08',perm:'You can read and write · rw-r--r--',fix:'.png',photo:{taken:'None',camera:'None',size:'1240 × 1754 · 144 DPI',loc:null,cols:['#ffffff','#1f2937','#4f46e5']}},
  'logo.png':{type:'PNG image · image/png',size:'24,678 bytes · 24.1 KB',created:'1 Dec 2026, 11:20',mod:'1 Dec 2026, 11:20',perm:'You can read and write · rw-r--r--',photo:{taken:'None',camera:'None',size:'512 × 512 · 72 DPI',loc:null,cols:['#4f46e5','#ffffff']}},
  'minutes.docx':{type:'Word document · application/vnd.openxmlformats-officedocument.wordprocessingml.document',size:'39,629 bytes · 38.7 KB',created:'28 Nov 2026, 16:02',mod:'2 Dec 2026, 09:15',perm:'You can read and write · rw-r--r--'},
  'Setup-Installer.dmg':{type:'Apple disk image · application/x-apple-diskimage',size:'222,931,149 bytes · 212.6 MB',created:'Unavailable on this system',mod:'9 Dec 2026, 08:41',perm:'You can read · r--r--r--'},
  'meeting-notes.txt':{type:'Plain text · text/plain',size:'6,451 bytes · 6.3 KB',created:'2 Dec 2026, 09:05',mod:'16 Dec 2026, 17:42',perm:'You can read · r--r--r--'},
  'budget-2027.xlsx':{type:'Excel workbook · application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',size:'217,498 bytes · 212.4 KB',created:'10 Nov 2026, 13:30',mod:'15 Dec 2026, 10:12',perm:'You can read and write · rw-r--r--'}
};
const mfSums=n=>({sha256:mfHex(n+'256',64),sha512:mfHex(n+'512',128),md5:mfHex(n+'md5',32)});
BESPOKE['mf-inspect']=(spec,v,t)=>{
  const ts=tstate(spec); ts.check=ts.check||''; ts.sel=ts.sel||0;
  const draw=()=>{
    const files=ts.mfFiles||[];
    if(!files.length||ts.reading){
      v.innerHTML=`<div class="tool">${lockLine(t)}${ts.reading?mfChosen('file','Reading…','',[]):mfZone('file','Drop a file here, or choose one','',[['files','Choose files…'],['folder','Choose folder…']])}${ts.mfNoDesk?mfNoDesk:''}<p class="faint mf-hint">It shows the real type, size, dates, permissions and checksums at once. Drop several files to get a list.</p>${mfDemo([['nodesk','Outside the desktop app'],['none','A folder with no files']])}</div>`;
      hydrate(v); ownBar(ts.reading?'Reading…':ts.mfEmpty?'No files found in this selection.':'',[{l:'Copy details',p:1,dis:1}]); return; }
    const name=files[Math.min(ts.sel,files.length-1)], f=MF_FILES[name]||MF_FILES['meeting-notes.txt'], s=mfSums(name), shown=ts.renamed&&ts.renamed[name]||name;
    const want=ts.check.replace(/[\s:]/g,'').toLowerCase();
    let verdict='';
    if(want){ if(![32,64,128].includes(want.length)||/[^0-9a-f]/.test(want)) verdict=`<span class="mf-bad">That doesn’t look like a checksum. Expected 32, 64 or 128 hex characters.</span>`;
      else { const hit=[['sha256','SHA-256'],['sha512','SHA-512'],['md5','MD5']].find(p=>s[p[0]]===want); verdict=hit?`<span class="mf-good">✓ matches ${hit[1]}${hit[0]==='md5'?' (not for security)':''}</span>`:`<span class="mf-bad">✗ doesn’t match this file’s SHA-256, SHA-512 or MD5</span>`; } }
    const row=(k,val,extra='')=>`<div class="row"><span>${k}</span><b class="mf-v">${val}</b>${extra}</div>`;
    const ext=(/\.[^.]+$/.exec(shown)||[''])[0];
    const mismatch=f.fix&&!(ts.renamed&&ts.renamed[name]);
    const sum=(lbl,key)=>row(lbl,`<span class="mono mf-hash">${s[key]}</span>`,`<button class="row-act" data-mfcopy="${lbl.split(' ')[0]}">Copy</button>`);
    const ph=f.photo&&/\.(jpe?g|png|webp|bmp|tiff?|gif|heic|heif)$/i.test(shown)?f.photo:null;
    const photo=ph?`<div class="card"><h2>Photo</h2><div class="kv">${row('Taken',ph.taken)}${row('Camera',ph.camera)}${row('Size',ph.size)}${row('Location',ph.loc?(ts.loc?`${ph.loc} · <a class="link" data-mfloc>Hide</a>`:`Hidden · <a class="link" data-mfloc>Show</a>`):'None')}${row('Colors',`<span class="mf-sw">${ph.cols.map(c=>`<i style="background:${c}" title="${c}"></i>`).join('')}</span> <a class="link" data-mfhex>Copy HEX</a>`)}</div><p class="faint mf-hint">Remove location and camera info: <a class="link" data-tool="image_exif_strip">Make a clean copy…</a></p></div>`:'';
    const details=`<div class="card"><h2>${esc(shown)}</h2><div class="kv">${row('Real type',esc(f.type))}${mismatch?`<div class="row mf-warnrow"><span></span><b class="mf-v"><span class="chip-warn">Name says ${esc(ext)} · doesn’t match</span> <a class="link" data-mfren>Rename to ${f.fix}…</a></b></div>`:''}${row('Size',f.size)}${row('Created',f.created)}${row('Modified',f.mod)}${row('Permissions',f.perm)}${row('Location',MF.desktop?'In the folder you chose · <a class="link" data-mfreveal>Show in Finder</a>':'In the folder you chose · Not available outside the desktop app')}</div>
      <h2 style="margin-top:14px">Checksums</h2><div class="kv">${sum('SHA-256','sha256')}${sum('SHA-512','sha512')}${sum('MD5 · not for security','md5')}</div>
      <div class="fld" style="margin-top:12px"><label for="mf-check">Check against</label><div class="input"><input id="mf-check" data-mfin="check" value="${esc(ts.check)}" placeholder="Paste the expected checksum" spellcheck="false" autocomplete="off"></div><div class="help">${verdict||'Spaces and colons are ignored; upper or lower case both work.'}</div></div>
      ${ts.mfMsg?`<p class="mf-msg">${esc(ts.mfMsg)}</p>`:''}${f.created==='Unavailable on this system'?'<p class="faint mf-hint">Created dates are unavailable where the platform does not report birth time.</p>':''}${ts.folder?'<p class="faint mf-hint">1 link not followed. 1 folder could not be opened (permission denied).</p>':''}</div>`;
    const list=files.length>1?`<div class="card mf-list">${[...files].map((n,i)=>[n,i]).sort((a,b)=>a[0].localeCompare(b[0])).map(([n,i])=>`<button class="mf-li" aria-pressed="${i===ts.sel}" data-mfsel="${i}"><b>${esc(ts.renamed&&ts.renamed[n]||n)}</b><span>${esc((MF_FILES[n]||{}).size||'')}${MF_FILES[n]&&MF_FILES[n].fix&&!(ts.renamed&&ts.renamed[n])?' · doesn’t match':''}</span></button>`).join('')}</div>`:'';
    v.innerHTML=`<div class="tool" style="max-width:${files.length>1?'1040px':'820px'}">${lockLine(t)}${mfChosen('file',files.length>1?`${shown} · ${f.size.split(' · ')[1]} · ${files.length} files`:shown,'Read on this Mac · the file isn’t changed',[['files','Choose files…'],['folder','Choose folder…']])}
      <div class="${files.length>1?'mf-two':''}" style="margin-top:12px">${list}<div>${photo}${details}</div></div></div>`;
    hydrate(v); ownBar('Read on this Mac · the file isn’t changed',[{l:'Copy details',p:1,fn:paidOr(t,t.n,()=>toast('Details copied to clipboard.'))}],'ok');
  };
  const pick=async folder=>{ if(!MF.desktop){ ts.mfNoDesk=1; draw(); return; } ts.mfNoDesk=0; ts.mfEmpty=0; ts.reading=1; ts.folder=folder; draw(); await mfSleep(500); ts.reading=0;
    ts.mfFiles=folder?['IMG_5120.HEIC','invoice-0412.pdf','meeting-notes.txt']:spec.input.sample.map(x=>x.name); ts.sel=0; ts.mfMsg=''; if(st.spec===spec) draw(); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-mfpick]'))) return pick(el.dataset.mfpick==='folder');
    if((el=q('[data-mfdemo]'))){ const k=el.dataset.mfdemo; if(k==='nodesk'){ ts.mfFiles=[]; ts.mfNoDesk=1; } else { ts.mfFiles=[]; ts.mfEmpty=1; ts.mfNoDesk=0; } draw(); return; }
    if((el=q('[data-mfsel]'))){ ts.sel=+el.dataset.mfsel; ts.loc=0; draw(); return; }
    if(q('[data-mfloc]')){ ts.loc=!ts.loc; draw(); return; }
    if(q('[data-mfhex]')){ toast('Colors copied to clipboard.'); return; }
    if((el=q('[data-mfcopy]'))){ toast(`${el.dataset.mfcopy} copied to clipboard.`); return; }
    if(q('[data-mfreveal]')){ toast('Revealed in Finder.'); return; }
    if(q('[data-mfren]')){ const name=ts.mfFiles[ts.sel], f=MF_FILES[name], to=name.replace(/\.[^.]+$/,f.fix);
      sheet(`<h2>Rename to ${f.fix}?</h2><p class="sub">Choose ${esc(name)} again to rename it. OfficeKit asks for write access to this one file only.</p><div class="kv" style="margin-top:12px"><div class="row"><span>Now</span><b>${esc(name)}</b></div><div class="row"><span>After</span><b>${esc(to)}</b></div></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="mf-doren">Choose and rename</button></div>`);
      $('#mf-doren').onclick=()=>{ closeSheet(); ts.renamed={...(ts.renamed||{}),[name]:to}; ts.mfMsg=`Renamed to ${to}.`; draw(); }; return; }
  };
  v.oninput=e=>{ if(e.target.dataset.mfin==='check'){ ts.check=e.target.value; mfKeepFocus(v,draw); } };
  draw();
};

/* ── Find files (File age, Empty file, Empty folder finders and Symlink inspector open it on a chip) ── */
const MF_FIND={
  'Not opened in':{cols:['Name','Folder','Last opened'],n:412,rows:[['kickoff-deck-2023.key','Projects/Archive','9 Feb 2024'],['site-photos-raw.zip','Projects/Harbour','21 Jun 2024'],['draft-v1.docx','Projects/Harbour/Docs','2 Aug 2024'],['vendor-quotes.xlsx','Projects/Old bids','15 Oct 2024'],['notes.md','—','28 Nov 2024']]},
  'Empty files':{cols:['Name','Folder','Modified'],n:12,rows:[['.gitkeep','Projects/Harbour/assets','4 Apr 2025'],['output.log','Projects/Harbour/build','18 Nov 2026'],['TODO.txt','Projects/Archive','9 Jan 2024'],['placeholder.md','Projects/Site/docs','30 Jul 2025']]},
  'Empty folders':{cols:['Name','Folder'],n:9,rows:[['2023','Projects/Archive/invoices'],['old-renders','Projects/Harbour/media'],['exports','Projects/Harbour'],['tmp','Projects/Site'],['New Folder','Projects/Archive']]},
  'Broken links':{cols:['Name','Points to'],n:3,link:1,rows:[['Projects/Harbour/latest-build','../build/2025-06-02 · broken'],['Projects/Site/node','/usr/local/bin/node18 · broken'],['Projects/Archive/loop','Projects/Archive/loop · circular']]},
  'Wrong extension':{cols:['Name','Folder','Modified'],n:0,rows:[]},
  'Modified between…':{cols:['Name','Folder','Modified'],n:4,rows:[['Q1-report.pdf','Projects/Reports','14 Jan 2025'],['receipts-feb.zip','Projects/Finance','3 Mar 2025'],['team-offsite.pptx','Projects/Events','20 Mar 2025'],['lease-renewal.docx','Projects/Home','28 Mar 2025']]}
};
const MF_AGES=['1 month','3 months','6 months','1 year','2 years'];
BESPOKE['mf-find']=(spec,v,t)=>{
  const ts=tstate(spec); ts.chip=ts.chip||spec.openOn||'Not opened in'; ts.age=ts.age||'1 year'; ts.from=ts.from??''; ts.to=ts.to??'';
  const draw=()=>{
    if(!ts.folder||ts.searching){
      v.innerHTML=`<div class="tool">${lockLine(t)}${ts.searching?mfChosen('folder','Searching this folder…','',[]):mfZone('folder','Drop a folder here, or choose one','',[['folder','Choose folder…']])}${ts.mfNoDesk?mfNoDesk:''}<p class="faint mf-hint">Choose a folder once. OfficeKit looks for every kind of file here at the same time.</p>${mfDemo([['nodesk','Outside the desktop app']])}</div>`;
      hydrate(v); ownBar(ts.searching?'Searching this folder…':'',[{l:'Copy list',p:1,dis:1}]); return; }
    const D=MF_FIND[ts.chip], range=ts.chip==='Modified between…';
    let err='', rows=D.rows, n=D.n;
    if(range){ if(!ts.from&&!ts.to){ err='Choose a start or end date.'; rows=[]; n=0; } else if(ts.from&&ts.to&&ts.from>ts.to){ err='The start date is after the end date.'; rows=[]; n=0; } }
    const chips=Object.keys(MF_FIND).map(c=>`<button aria-pressed="${c===ts.chip}" data-mfchip="${esc(c)}">${esc(c==='Not opened in'?`${c} ${ts.age}`:c)}${c==='Modified between…'?'':` <span class="mf-count">${MF_FIND[c].n}</span>`}</button>`).join('');
    const extra=ts.chip==='Not opened in'?`<label class="mf-age">Not opened in <span class="input sel mf-inl"><select data-mfin="age" aria-label="Not opened in">${MF_AGES.map(a=>`<option ${a===ts.age?'selected':''}>${a}</option>`).join('')}</select></span></label>`:range?`<div class="mf-range"><label>From <span class="input"><input type="date" data-mfin="from" value="${ts.from}"></span></label><label>To <span class="input"><input type="date" data-mfin="to" value="${ts.to}"></span></label><span class="faint">Uses this Mac’s time zone, both days included.</span></div>`:'';
    const table=rows.length?`<table class="tb"><thead><tr>${D.cols.map(c=>`<th>${c}</th>`).join('')}<th></th></tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}<td class="r">${D.link?'':'<button class="row-act" data-mfreveal>Show in Finder</button>'}</td></tr>`).join('')}</tbody></table>${n>200?`<p class="faint mf-hint">Showing 200 of ${n}. Copy list includes all of them.</p>`:''}`:`<p class="${err?'mf-bad':'faint'} mf-empty">${err||'Nothing found.'}</p>`;
    v.innerHTML=`<div class="tool" style="max-width:980px">${lockLine(t)}${mfChosen('folder','Projects · 4,812 files','Review only · nothing is moved or deleted',[['folder','Change folder…']])}
      <div class="mf-chips">${chips}</div>${extra}<div class="card" style="margin-top:10px;padding:6px 8px">${table}</div>
      <p class="faint mf-hint">App packages are skipped and links are not followed. 2 folders could not be opened (permission denied).${ts.chip==='Empty folders'?' Protected folders cannot be checked.':''} Each list is limited to 2,000 rows; the counts are complete.</p></div>`;
    hydrate(v); ownBar(ts.mfMsg||'Review only · nothing is moved or deleted',[{l:'Copy list',p:1,dis:!rows.length,fn:paidOr(t,t.n,()=>{ ts.mfMsg=`${n} names copied to clipboard.`; toast('Copied'); draw(); })}]);
  };
  const search=async()=>{ ts.searching=1; draw(); await mfSleep(600); ts.searching=0; ts.folder=1; if(st.spec===spec) draw(); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if(q('[data-mfpick]')){ if(!MF.desktop){ ts.mfNoDesk=1; draw(); return; } ts.mfNoDesk=0; return search(); }
    if(q('[data-mfdemo]')){ ts.folder=0; ts.mfNoDesk=1; draw(); return; }
    if((el=q('[data-mfchip]'))){ ts.chip=el.dataset.mfchip; ts.mfMsg=''; draw(); return; }
    if(q('[data-mfreveal]')) toast(MF.desktop?'Revealed in Finder.':'This item could not be revealed. Run a fresh search.');
  };
  v.oninput=v.onchange=e=>{ const k=e.target.dataset.mfin; if(!k) return; ts[k]=e.target.value; if(k==='age') toast('Searching this folder again…'); draw(); };
  draw();
};

/* ── Compare › Files & folders ── */
BESPOKE['mf-compare']=(spec,v,t)=>{
  const ts=tstate(spec); ts.mode=ts.mode||(spec.id==='file_compare'?'Files':'Folders'); ts.sides=ts.sides||[null,null]; ts.chip=ts.chip||null;
  const F={Folders:[['Client-photos','folder · 423 files'],['Client-photos (backup)','folder · 416 files']],Files:[['contract-v3.txt','18.4 KB'],['contract-v3-signed.txt','18.6 KB']]};
  const CH={Different:[['Invoices/INV-1043.pdf','98.1 KB · 3 Dec 2026','98.4 KB · 9 Dec 2026'],['Shoot/IMG_0412.jpg','4.1 MB · 2 Nov 2026','3.9 MB · 4 Nov 2026'],['notes.txt','2.1 KB · 1 Dec 2026','2.4 KB · 12 Dec 2026']],'Only left':[['Shoot/IMG_0420.jpg','4.0 MB · 2 Nov 2026','—'],['Shoot/IMG_0421.jpg','3.8 MB · 2 Nov 2026','—'],['brief-v1.docx','42 KB · 10 Oct 2026','—']],'Only right':[['Shoot/edited/cover.jpg','—','2.2 MB · 5 Nov 2026']],Same:[['Shoot/IMG_0401.jpg','3.7 MB · 2 Nov 2026','3.7 MB · 2 Nov 2026'],['Shoot/IMG_0402.jpg','3.9 MB · 2 Nov 2026','3.9 MB · 2 Nov 2026']]};
  const CN={Different:7,'Only left':3,'Only right':1,Same:412};
  const tabs=`<div class="ttabs" role="tablist">${['Text','Files & folders','Images'].map(x=>`<button role="tab" aria-selected="${x==='Files & folders'}" data-mftab="${x}">${x}</button>`).join('')}<span class="pg-sp"></span><div class="seg mf-headseg">${['Folders','Files'].map(m=>`<button aria-pressed="${m===ts.mode}" data-mfmode="${m}">${m}</button>`).join('')}</div></div>`;
  const draw=()=>{
    const both=ts.sides[0]&&ts.sides[1], fold=ts.mode==='Folders', L=fold?['A','B'].map(x=>`Folder ${x}`):['File A','File B'];
    const side=i=>{ const s=ts.sides[i]; return s?mfChosen(fold?'folder':'file',s[0],`${L[i]} · ${s[1]}`,[[`side${i}`,'Change…']]):mfZone(fold?'folder':'file',L[i],'',[[`side${i}`,fold?`Choose folder ${'AB'[i]}…`:`Choose file ${'AB'[i]}…`]]); };
    let res='', btn, status='';
    if(ts.mfErr){ res=`<div class="errline">${ico('info')}<span>${esc(ts.mfErr)}</span></div>`; }
    else if(both&&ts.comparing){ status='Comparing…'; }
    else if(both&&fold){
      const chip=ts.chip||'Different', rows=CH[chip];
      res=`<div class="mf-chips">${Object.keys(CH).map(c=>`<button aria-pressed="${c===chip}" data-mfchip="${c}">${c} <span class="mf-count">${CN[c]}</span></button>`).join('')}</div><div class="card" style="padding:6px 8px">${rows.length?`<table class="tb"><thead><tr><th>File</th><th>Left</th><th>Right</th></tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`:'<p class="faint mf-empty">Nothing here.</p>'}${CN[chip]>200?`<p class="faint mf-hint">Showing 200 of ${CN[chip]}. Download CSV has every row.</p>`:''}</div>`;
      status='Compared by content (SHA-256)'; btn={l:'Download CSV',p:1,ic:'download',fn:paidOr(t,t.n,()=>toast('Saved compare-folders.csv to Downloads'))};
    } else if(both){
      const same=ts.sides[0][0]===ts.sides[1][0], v2=ts.verdict||'differ';
      const head=same?'Same file chosen twice.':v2==='identical'?'Identical':'Differ from byte 1,204';
      res=`<div class="card"><h2 style="font:600 17px var(--display);color:var(--ink)">${head}</h2><table class="tb"><thead><tr><th></th><th>File A</th><th>File B</th></tr></thead><tbody>${[['Size','18.4 KB','18.6 KB'],['SHA-256',v2==='identical'?'Match':'Differ',v2==='identical'?'Match':'Differ'],['Text encoding','utf-8','utf-8'],['Line endings','lf','crlf']].map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>
        ${v2==='binary'?`<h2 style="margin-top:12px">Bytes from the first difference</h2><div class="mono mf-hex">A  25 50 44 46 2d 31 2e 37 0a 25 e2 e3 cf d3 0a 31<br>B  25 50 44 46 2d 31 2e 36 0a 25 b5 b5 b5 b5 0a 31</div>`:v2==='identical'?'':`<h2 style="margin-top:12px">Differences</h2><div class="mf-sbs"><div class="diff"><div class="d">Payment is due within 30 days.</div><div class="d">Signed: ____________</div></div><div class="diff"><div class="a">Payment is due within 14 days.</div><div class="a">Signed: A. Morgan, 12 Dec 2026</div></div></div><p class="faint mf-hint">The text view is limited to 2 MB per file. The byte comparison above is complete.</p>`}</div>`;
      status='Compared by content · nothing is changed'; btn={l:'Copy result',p:1,fn:paidOr(t,t.n,()=>toast('Result copied to clipboard.'))};
    }
    v.innerHTML=`<div class="tool" style="max-width:980px">${tabs}${lockLine(t)}<div class="pair">${side(0)}${side(1)}</div>${both?'':`<p class="faint mf-hint">${fold?'Drop two folders to see what differs, what is only on one side and what is the same.':'Drop two files to see if they are identical, or where they first differ.'}</p>`}<div style="margin-top:12px">${res}</div>
      ${mfDemo(fold?[['changed','A folder changes during the check']]:[['identical','Identical files'],['binary','Binary files'],['twice','Same file twice'],['notone','A folder as one side']])}</div>`;
    hydrate(v); ownBar(status,btn?[btn]:[]);
  };
  const run=async()=>{ ts.comparing=1; draw(); await mfSleep(450); ts.comparing=0; if(st.spec===spec) draw(); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-mftab]'))){ const x=el.dataset.mftab; if(x==='Text') openTool('folder_compare'); else if(x==='Images'&&BYID.image_compare) openTool('image_compare'); return; }
    if((el=q('[data-mfmode]'))){ ts.mode=el.dataset.mfmode; ts.sides=[null,null]; ts.chip=null; ts.mfErr=''; ts.verdict=''; draw(); return; }
    if((el=q('[data-mfpick]'))){ const i=+el.dataset.mfpick.slice(4); ts.sides[i]=F[ts.mode][i]; ts.mfErr=''; if(ts.sides[0]&&ts.sides[1]) return run(); draw(); return; }
    if((el=q('[data-mfchip]'))){ ts.chip=el.dataset.mfchip; draw(); return; }
    if((el=q('[data-mfdemo]'))){ const k=el.dataset.mfdemo; ts.sides=[...F[ts.mode]]; ts.mfErr=''; ts.verdict='';
      if(k==='changed') ts.mfErr='Choose unchanged folders for folder matching. Folder changed during scan.';
      else if(k==='notone') ts.mfErr='Choose two single files to compare';
      else if(k==='twice') ts.sides=[F.Files[0],F.Files[0]]; else ts.verdict=k; draw(); }
  };
  draw();
};

/* ── ZIP & archives (Create ZIP, Extract ZIP and Archive inspector open it in a mode) ── */
BESPOKE['mf-zip']=(spec,v,t)=>{
  const ts=tstate(spec); ts.mode=ts.mode||(spec.openOn==='Open an archive'?'open':'make');
  const ENT=[['📁 Client-handover','—',1],['Client-handover/Contract.pdf','1.2 MB',1],['Client-handover/Floor-plan.png','3.8 MB',1],['Client-handover/Invoices/INV-1042.pdf','96.4 KB',1],['Client-handover/Invoices/INV-1043.pdf','98.1 KB',1],['Client-handover/Keys.txt','412 bytes',1],['Client-handover/Private/bank.pdf','Encrypted · can’t be extracted',0,'locked']];
  const draw=()=>{
    const make=ts.mode==='make', head=`<div class="mf-headrow"><div class="seg">${[['make','Make a ZIP'],['open','Open an archive']].map(m=>`<button aria-pressed="${m[0]===ts.mode}" data-mfmode="${m[0]}">${m[1]}</button>`).join('')}</div></div>`;
    let body='', btn, status=ts.job?mfJobLine(ts):ts.mfMsg||'';
    if(make){
      const items=ts.items||[];
      body=items.length?`${mfChosen('zip',items.length===1?items[0][0]:`${items.length} items`,items.map(i=>i[0]).join(', '),[['files','Change files…']])}<div class="fld" style="margin-top:12px;max-width:420px"><label for="mf-zn">Make ZIP of ${items.length} item${items.length>1?'s':''}</label><div class="input"><input id="mf-zn" data-mfin="zn" maxlength="100" value="${esc(ts.zn)}"><span class="unit">.zip</span></div><div class="help">Slashes, colons and control characters become “-”. Saved wherever you choose next. The files you picked are not changed.</div></div>`
        :mfZone('zip','Drop files or folders here, or choose them','',[['files','Choose files…'],['folder','Choose folder…']]);
      btn={l:'Make ZIP',p:1,dis:!items.length||!!ts.job,fn:paidOr(t,t.n,async()=>{ if(!await mfJob(ts,'Making the ZIP…',3,draw)){ ts.mfMsg='Cancelled. Nothing was changed.'; draw(); return; } ts.mfMsg=`Saved ${(ts.zn||'archive').replace(/[\/\\:]/g,'-')}.zip · 48.2 MB. Originals unchanged.`; draw(); })};
    } else {
      const a=ts.arc;
      if(!a){ btn={l:'Extract files',p:1,dis:1}; body=mfZone('zip','Drop an archive here, or choose one','',[['arc','Choose archive…']]); }
      else if(a==='unsupported'||a==='notarc'||a==='password'||a==='damaged'||a==='unsafe') body=`${mfChosen('zip',a==='unsupported'?'old-backup.sitx':a==='password'?'secure.zip':a==='damaged'?'broken.7z':a==='unsafe'?'links.tar':'photo.jpg','',[['arc','Choose another…']])}<div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>${a==='unsupported'?'SITX files aren’t supported yet. OfficeKit can’t open or extract this format. Choose a supported archive such as ZIP, 7z, or TAR.':a==='password'?'Password-protected archives are not supported.':a==='damaged'?'The archive could not be read. It may be damaged, encrypted or unsupported.':a==='unsafe'?'The archive produced an unsafe link or reparse point. Nothing was extracted.':'This file couldn’t be opened as an archive.'}</span></div>`;
      else { const ent=ts.ent||(ts.ent=ENT.map(e=>[...e])), on=ent.filter(e=>e[2]&&e[3]!=='locked').length, browse=a==='browse';
        body=`${mfChosen('zip',browse?'site-backup.tar.gz':'Client-handover.zip',browse?'9 entries · TAR-GZ':`${ent.length} entries · ZIP`,[['arc','Change…']])}${browse?`<div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>Browsing TAR-GZ is available, but extraction is not currently supported for this format.</span></div>`:''}
          <div class="card" style="margin-top:12px;padding:6px 8px"><table class="tb"><thead><tr><th style="width:28px"><span class="mf-cb" role="checkbox" aria-checked="${on===ent.filter(e=>e[3]!=='locked').length}" data-mfall aria-label="Select all"></span></th><th>Name</th><th class="r">Size</th></tr></thead><tbody>${ent.map((e,i)=>`<tr${e[3]==='locked'?' class="mf-dim"':''}><td><span class="mf-cb" role="checkbox" aria-checked="${!!e[2]&&e[3]!=='locked'}" ${e[3]==='locked'||browse?'aria-disabled="true"':''} data-mfent="${i}"></span></td><td>${esc(e[0])}</td><td class="r">${esc(e[1])}</td></tr>`).join('')}</tbody></table></div>
          <p class="faint mf-hint">Archives with more than 500 entries list the first 500 and extract everything. Extracts into a new folder you choose; the archive isn’t changed.</p>`;
        btn={l:!on?'Extract files':`Extract ${on} file${on===1?'':'s'}`,p:1,dis:browse||!on||!!ts.job,fn:paidOr(t,t.n,async()=>{ if(!await mfJob(ts,'Extracting…',3,draw)){ ts.mfMsg='Cancelled. Nothing was changed.'; draw(); return; } ts.mfMsg='Extracted into Client-handover. The archive wasn’t changed.'; draw(); })}; }
    }
    v.innerHTML=`<div class="tool" style="max-width:900px">${head}${lockLine(t)}${body}${!make||!(ts.items||[]).length?`<p class="faint mf-hint">What you drop picks the mode: an archive opens so you can browse, pick and extract; files or folders make a ZIP. The toggle switches by hand.</p>`:''}${make?'':mfDemo([['browse','A browse-only format'],['unsupported','An unsupported format'],['password','A password-protected ZIP'],['damaged','A damaged archive'],['notarc','Not an archive'],['unsafe','An entry links outside the folder']])}</div>`;
    hydrate(v); ownBar(status,btn?[btn]:[]);
  };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if(q('[data-mfcancel]')){ if(ts.job) ts.job.cancel=true; return; }
    if((el=q('[data-mfmode]'))){ ts.mode=el.dataset.mfmode; ts.mfMsg=''; draw(); return; }
    if((el=q('[data-mfpick]'))){ const k=el.dataset.mfpick; ts.mfMsg='';
      if(k==='arc'){ ts.mode='open'; ts.arc='zip'; ts.ent=null; }
      else if(ts.mode==='open'&&k==='folder'){ ts.mode='make'; ts.items=[['Site-photos','folder · 46 files']]; ts.zn='Site-photos'; }
      else { ts.mode='make'; ts.items=spec.id==='zip_create'?[['Quarterly-report.pdf','3.6 MB']]:[['Brief.docx','84.0 KB'],['Site-photos','folder · 46 files'],['Budget-2027.xlsx','212.4 KB']]; ts.zn=ts.items.length===1?ts.items[0][0].replace(/\.[^.]+$/,''):'archive'; }
      draw(); return; }
    if((el=q('[data-mfdemo]'))){ ts.mode='open'; ts.arc=el.dataset.mfdemo; ts.ent=null; ts.mfMsg=''; draw(); return; }
    if(q('[data-mfall]')){ const all=ts.ent.filter(e=>e[3]!=='locked'), on=all.every(e=>e[2]); all.forEach(e=>e[2]=on?0:1); draw(); return; }
    if((el=q('[data-mfent]'))&&el.getAttribute('aria-disabled')!=='true'){ const e2=ts.ent[+el.dataset.mfent]; e2[2]=e2[2]?0:1; draw(); }
  };
  v.oninput=e=>{ if(e.target.dataset.mfin==='zn'){ ts.zn=e.target.value.replace(/[\/\\:\u0000-\u001f]/g,'-'); if(e.target.value!==ts.zn) e.target.value=ts.zn; } };
  draw();
};

/* ── Rename files: live preview, clash flags, then Rename N files with Undo (⌘Z) ── */
BESPOKE['mf-rename']=(spec,v,t)=>{
  const ts=tstate(spec);
  const draw=quiet=>mfKeepFocus(v,()=>{
    const files=ts.mfFiles||[];
    const head=`<div class="mf-headrow"><div class="seg">${spec.fields[0].options.map(o=>`<button aria-pressed="${o===ts.values.mode}" data-mfseg="mode" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div></div>`;
    if(!files.length){ v.innerHTML=`<div class="tool" style="max-width:900px">${head}${lockLine(t)}${mfZone('rename','Drop files here, or choose them','',[['files','Choose files…'],['folder','Choose folder…']])}<p class="faint mf-hint">Choose files to see each old name and its new name before anything changes.</p></div>`; hydrate(v); ownBar(ts.mfMsg||'',[{l:'Rename files',p:1,dis:1}]); return; }
    const r=spec.compute(coerce(spec,ts.values),'',files), taken=ts.mfTaken?1:0;
    const rows=r.rows.map((x,i)=>taken&&i===1?[x[0],x[1]+' · name already taken']:x), clashes=rows.filter(x=>/ · (name already taken|same as another new name|not a valid name)$/.test(x[1])).length;
    const done=ts.renamedN;
    const fields=mfFields({...spec,fields:spec.fields.slice(1)},ts);
    v.innerHTML=`<div class="tool" style="max-width:900px">${head}${lockLine(t)}${mfChosen('rename',`${files.length} files`,'Renames the originals in their own folder',[['files','Change files…']])}
      <div class="card" style="margin-top:12px"><div class="fields two">${fields}</div></div>
      <div class="card" style="margin-top:12px;padding:6px 8px">${ts.building?'<p class="faint mf-empty">Building the preview…</p>':`<table class="tb"><thead><tr><th>${done?'Before':'Now'}</th><th>${done?'Now':'After'}</th></tr></thead><tbody>${rows.map(x=>{ const c=/ · (name already taken|same as another new name|not a valid name)$/.exec(x[1]); return `<tr><td>${esc(x[0])}</td><td>${c?`${esc(x[1].slice(0,c.index))} <span class="chip-warn">${c[1]}</span>`:esc(x[1])}</td></tr>`; }).join('')}</tbody></table>`}</div>
      ${done?'':mfDemo([['taken','A new name is already taken in the folder'],['stale','The preview is more than 5 minutes old']])}</div>`;
    hydrate(v);
    const n=r.actionLabel.replace(/^Rename /,'');
    const status=ts.job?mfJobLine(ts):ts.mfMsg?ts.mfMsg:`${files.length} files · ${clashes?`${clashes} clash${clashes>1?'es':''}: fix before renaming`:'no clashes'}`;
    ownBar(status,[{l:`Rename ${n}`,p:1,dis:!!clashes||r.actionDisabled||!!ts.job||!!done,fn:paidOr(t,t.n,rename)}],ts.mfOk?'ok':'');
  });
  const rename=async()=>{ ts.mfMsg=''; if(!await mfJob(ts,'Renaming…',3,draw)){ ts.mfMsg='Cancelled. Nothing was changed.'; draw(); return; }
    const n=ts.mfFiles.length; ts.renamedN=n; ts.mfOk=1; ts.mfMsg=`Renamed ${n} files. <a class="link" data-mfundo>Undo</a> · undo with ⌘Z · Choose files again to rename more.`; draw(); };
  const undo=async()=>{ if(!ts.renamedN) return; if(!await mfJob(ts,'Undoing…',2,draw)){ ts.mfMsg='Cancelled. Nothing was changed.'; draw(); return; } ts.mfMsg=`Undone: ${ts.renamedN} files have their old names back.`; ts.renamedN=0; ts.mfOk=0; draw(); };
  MF.renameUndo=()=>st.spec===spec&&undo();
  const fc=mfFieldEvents(v,ts,quiet=>{ ts.mfMsg=''; ts.renamedN=0; ts.mfOk=0; if(quiet&&ts.mfFiles){ ts.building=1; draw(); setTimeout(()=>{ ts.building=0; if(st.spec===spec) draw(); },220); } else draw(); });
  v.onclick=e=>{ if(fc(e)) return; const q=s=>e.target.closest(s); let el;
    if(q('[data-mfcancel]')){ if(ts.job) ts.job.cancel=true; return; }
    if(q('[data-mfundo]')) return undo();
    if(q('[data-mfpick]')){ ts.mfFiles=spec.input.sample.map(f=>({...f})); ts.mfMsg=''; ts.renamedN=0; ts.mfTaken=0; draw(); return; }
    if((el=q('[data-mfdemo]'))){ if(el.dataset.mfdemo==='taken'){ ts.mfTaken=!ts.mfTaken; draw(); } else { ts.mfMsg='Rename preview is stale. The preview is rebuilt; check it, then rename.'; draw(); } }
  };
  draw();
};
document.addEventListener('keydown',e=>{ if(e.metaKey&&!e.shiftKey&&e.key.toLowerCase()==='z'&&st.view==='tool'&&st.spec&&st.spec.custom==='mf-rename'&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)&&MF.renameUndo){ e.preventDefault(); MF.renameUndo(); } });

/* ── Split & join ── */
BESPOKE['mf-split']=(spec,v,t)=>{
  const ts=tstate(spec); ts.mode=ts.mode||'Split';
  const SIZES={'4 GB (USB drive, FAT32)':4095,'2 GB (email services)':2048,'100 MB':100,'25 MB (Gmail attachment)':25};
  const draw=()=>mfKeepFocus(v,()=>{
    const split=ts.mode==='Split', f=ts.file;
    const head=`<div class="mf-headrow"><div class="seg">${['Split','Join'].map(m=>`<button aria-pressed="${m===ts.mode}" data-mfmode="${m}">${m}</button>`).join('')}</div></div>`;
    const mb=ts.values.partSize==='Custom size…'?Number(ts.values.customMb):SIZES[ts.values.partSize];
    const bad=split&&(!(mb>=1/1024)||mb>4096), parts=bad?0:Math.ceil(9830/mb);
    let body;
    if(!f) body=mfZone('split',split?'Drop a file here, or choose one':'Drop a split archive here, or choose it','',[['file','Choose files…']]);
    else body=mfChosen('split',f[0],f[1],[['file','Change file…']]);
    const opts=split&&f?`<div class="card" style="margin-top:12px"><div class="fields two">${mfFields({...spec,fields:spec.fields.slice(1)},ts)}</div><p class="${bad?'mf-bad':'faint'} mf-hint">${bad?'Choose a size between 1 KB and 4 GB.':`9.6 GB → ${parts} parts + a checksum for each`}</p><p class="faint mf-hint">Part sizes say what they are for. The parts and their SHA-256 checksums are saved together in one split archive (.zip).</p></div>`:'';
    v.innerHTML=`<div class="tool" style="max-width:820px">${head}${lockLine(t)}${body}${opts}${split?'':'<p class="faint mf-hint">Choose the split archive. OfficeKit checks every part against its SHA-256 and rebuilds the file only if all of them match.</p>'}${ts.mfErr?`<div class="errline">${ico('info')}<span>${esc(ts.mfErr)}</span></div>`:''}${split?'':mfDemo([['bad','A part that fails its check'],['none','A ZIP without a split manifest']])}</div>`;
    hydrate(v);
    const status=ts.job?mfJobLine(ts):ts.mfMsg||(f?'Saved wherever you choose next. The original is not changed.':split?'Choose one file to split.':'Choose one split archive to join.');
    ownBar(status,[{l:split?`Split into ${parts||'…'} parts`:'Join',p:1,dis:!f||bad||!!ts.job,fn:paidOr(t,t.n,async()=>{ ts.mfErr=''; ts.mfMsg='';
      if(!await mfJob(ts,split?'Splitting…':'Joining and checking every part…',split?parts:3,draw)){ ts.mfMsg='Cancelled. Nothing was changed.'; draw(); return; }
      ts.mfMsg=split?`Saved Family-video-2025.mov.split.zip · 9.6 GB.`:'Joined and verified · saved Family-video-2025.mov (9.6 GB).'; draw(); })}],ts.mfMsg&&!ts.job?'ok':'');
  });
  const fc=mfFieldEvents(v,ts,()=>{ ts.mfMsg=''; draw(); });
  v.onclick=e=>{ if(fc(e)) return; const q=s=>e.target.closest(s); let el;
    if(q('[data-mfcancel]')){ if(ts.job) ts.job.cancel=true; return; }
    if((el=q('[data-mfmode]'))){ ts.mode=el.dataset.mfmode; ts.file=null; ts.mfMsg=''; ts.mfErr=''; draw(); return; }
    if(q('[data-mfpick]')){ ts.file=ts.mode==='Split'?['Family-video-2025.mov','9.6 GB']:['Family-video-2025.mov.split.zip','9.6 GB · 3 parts']; ts.mfMsg=''; ts.mfErr=''; draw(); return; }
    if((el=q('[data-mfdemo]'))){ ts.file=['Family-video-2025.mov.split.zip','9.6 GB · 3 parts']; ts.mfErr=el.dataset.mfdemo==='bad'?'Split part failed integrity verification. Nothing was saved.':'No split archive found in the selection. Choose the split ZIP archive.'; draw(); }
  };
  draw();
};

/* ── Restore from Trash ── */
BESPOKE['mf-trash']=(spec,v,t)=>{
  const ts=tstate(spec);
  if(!ts.recs) ts.recs=[['Holiday-2025.mov','~/Downloads','16 Dec 2026, 14:02',1.2*1024,'Restorable',1],['Brochure-final.pptx','~/Desktop','16 Dec 2026, 14:02',18.6,'Restorable',1],['Meet Lite.app','/Applications','15 Dec 2026, 09:47',398.3,'Restorable',1],['Site-plans','~/Documents/Work','11 Dec 2026, 18:20',64,'Name taken',0],['notes-old.txt','~/Projects/Archive','2 Dec 2026, 11:05',0.0063,'Folder changed',0],['IMG_5121.HEIC','~/Pictures','28 Nov 2026, 20:31',1.4,'Not in Trash',0]];
  const sz=mb=>mb>=1024?(mb/1024).toFixed(1)+' GB':mb>=1?mb.toFixed(1)+' MB':(mb*1024).toFixed(1)+' KB';
  const badge={Restorable:'chip-ok','Name taken':'chip-warn','Folder changed':'chip-warn','Not in Trash':'chip-bad'};
  const disclose=`<details class="mf-disc"><summary>You can put these back for 30 days</summary><p>OfficeKit keeps a private list of what it moves to Trash, so you can put items back for 30 days. The list stays on this Mac. What is kept: each item’s name, original folder, size and when it was moved. Entries older than 30 days, or beyond 10,000, are dropped.</p></details>`;
  const draw=()=>{
    if(ts.loading){ v.innerHTML=`<div class="tool"><p class="muted">Loading…</p></div>`; ownBar('Loading…',[{l:'Restore selected',p:1,dis:1}]); return; }
    if(ts.mfErr){ v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p><div class="errline">${ico('info')}<span>The Trash list could not be loaded. Try again.</span></div>${mfDemo([['list','Show the list']])}</div>`; hydrate(v); ownBar('',[{l:'Restore selected',p:1,dis:1}]); return; }
    if(ts.result){ v.innerHTML=`<div class="tool" style="max-width:none"><div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${ts.result.length} restored to their original folders · ${sz(ts.result.reduce((a,r)=>a+r[3],0))}</b></div></div><div class="rbody"><table class="tb"><thead><tr><th>Item</th><th>Restored to</th><th>Result</th></tr></thead><tbody>${ts.result.map(r=>`<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td><span class="chip-ok">Restored</span> <button class="row-act" data-mfreveal>Show in Finder</button></td></tr>`).join('')}${ts.skipped?`<tr><td>Site-plans</td><td>—</td><td><span class="chip-warn">Skipped</span> Name taken. Nothing was replaced.</td></tr>`:''}</tbody></table></div></div></div>`;
      hydrate(v); ownBar(`${ico('check')}Done`,[{l:'Done',p:1,fn:()=>{ ts.result=null; draw(); }}],'ok'); return; }
    const recs=ts.recs, sel=recs.filter(r=>r[5]);
    if(!recs.length){ v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p><div class="card"><b>Nothing to restore.</b><p class="muted" style="margin-top:4px;font-size:13px">Items OfficeKit moves to Trash from Duplicate finder or Storage cleanup appear here for 30 days.</p>${disclose}</div>${mfDemo([['list','Show the list']])}</div>`; hydrate(v); ownBar('No items',[{l:'Restore selected',p:1,dis:1}]); return; }
    v.innerHTML=`<div class="tool" style="max-width:none"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}<p class="muted" style="font-size:13px;margin-bottom:10px">${recs.length} items moved by OfficeKit in the last 30 days · ${sel.length} selected</p>
      <div class="card" style="padding:6px 8px"><table class="tb"><thead><tr><th style="width:28px"></th><th>Item</th><th>Original folder</th><th>Moved</th><th class="r">Size</th><th>State</th><th></th></tr></thead><tbody>${recs.map((r,i)=>{ const can=r[4]==='Restorable', any=r[4]!=='Not in Trash'; return `<tr><td>${any?`<span class="mf-cb" role="checkbox" aria-checked="${!!r[5]}" ${can?'':'aria-disabled="true" title="Use Restore to… for this item"'} data-mfrec="${i}"></span>`:''}</td><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td class="r">${sz(r[3])}</td><td><span class="${badge[r[4]]}">${r[4]}</span></td><td class="r">${/taken|changed/.test(r[4])?`<button class="row-act" data-mfto="${i}">Restore to…</button>`:''}<button class="row-act" data-mfforget="${i}">Forget</button></td></tr>`; }).join('')}</tbody></table></div>
      ${disclose}${mfDemo([['empty','Nothing to restore'],['error','The list can’t load'],['rfail','Restoring fails']])}${ts.rfail?`<div class="errline">${ico('info')}<span>The items could not be restored. Try again.</span></div>`:''}</div>`;
    hydrate(v);
    ownBar(sel.length?`${sel.length} selected · ${sz(sel.reduce((a,r)=>a+r[3],0))}`:'Nothing selected',[{l:'Restore selected',p:1,dis:!sel.length,fn:paidOr(t,t.n,()=>confirm(sel))}]);
  };
  const confirm=(items,to)=>{ sheet(`<h2>Restore ${items.length} item${items.length>1?'s':''}?</h2><p class="sub">They go back to their original folders. Nothing is replaced: if a name is taken, that item is skipped.</p><div class="mf-lines">${items.slice(0,20).map(r=>`<div>${esc(r[0])} → ${esc(to||r[1])}</div>`).join('')}${items.length>20?`<div>and ${items.length-20} more.</div>`:''}</div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="mf-rest">Restore</button></div>`);
    $('#mf-rest').onclick=()=>{ closeSheet(); ts.result=items.map(r=>[r[0],to||r[1],0,r[3]]); ts.recs=ts.recs.filter(r=>!items.includes(r)); draw(); }; };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-mfrec]'))&&el.getAttribute('aria-disabled')!=='true'){ const r=ts.recs[+el.dataset.mfrec]; r[5]=r[5]?0:1; draw(); return; }
    if((el=q('[data-mfto]'))){ const r=ts.recs[+el.dataset.mfto]; if(!gate(t.n,'trash',()=>openTool(t.id,true))) return; confirm([r],'~/Documents/Restored'); return; }
    if((el=q('[data-mfforget]'))){ const r=ts.recs[+el.dataset.mfforget]; sheet(`<h2>Forget “${esc(r[0])}”?</h2><p class="sub">OfficeKit removes it from this list. The item stays in Trash, and you can still drag it out yourself in Finder.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="mf-fg">Forget</button></div>`); $('#mf-fg').onclick=()=>{ closeSheet(); ts.recs=ts.recs.filter(x=>x!==r); draw(); }; return; }
    if(q('[data-mfreveal]')){ toast('Revealed in Finder.'); return; }
    if((el=q('[data-mfdemo]'))){ const k=el.dataset.mfdemo; ts.mfErr=k==='error'; ts.rfail=k==='rfail'; if(k==='empty'){ ts.keep=ts.recs; ts.recs=[]; } if(k==='list'){ ts.mfErr=false; if(ts.keep&&!ts.recs.length) ts.recs=ts.keep; } draw(); }
  };
  if(!ts.seen){ ts.seen=1; ts.loading=1; draw(); setTimeout(()=>{ ts.loading=0; if(st.spec===spec) draw(); },350); } else draw();
};

/* ── Storage analyser & cleaner (Find duplicate files and Find similar photos open it on their group) ── */
BESPOKE.storage=(spec,v,t)=>{
  const ts=tstate(spec);
  /* [id, label, detail, GB, ticked, flag]  flag: never = tool-managed, kept = used in the last 7 days */
  if(!ts.g){ ts.g={
    safe:[['xcode','Xcode','DerivedData (6 projects, oldest 5 months), device support (3 versions), simulator caches',9.8,1],['browser','Browser caches','Safari, Firefox · logins, history and cookies stay',2.1,1],['appc','App caches','Chat Desk, Music Studio, Notes Plus and 14 more',3.4,1],['pkg','Package caches','npm, pip, Homebrew',2.6,1],['logs','Logs','App and diagnostic logs in your Library · nothing needs them to run',0.4,1],['ai','AI assistant caches','Claude, VS Code extensions · past sessions stay',0.3,1],['build','Project build files','node_modules, target and caches in 4 projects',1.4,1],['docker','Docker','Cleared by Docker itself · not measured',0,0,'never']],
    dev:[['aemu','Android emulators','2 emulators · not started in 60 days',6.2,0],['aimg','Android system images','Go to Android Studio › SDK Manager to get them back',3.1,0],['sim','iOS simulator runtimes','iOS 17.5 · Xcode deletes them for good',7.9,0],['unav','Unavailable simulators','Simulators for runtimes you no longer have',1.4,0]],
    yours:[['claude','Claude session history','Transcripts of past Claude Code sessions · memory notes stay',0.9,0],['dl','Old downloads','Not opened or changed in 90+ days · 214 items (folders count as one)',6.2,0],['dup','Duplicate files','Exact copies · 14 sets · one copy of each is always kept',1.8,0],['sim2','Similar photos','Bursts and near-copies · 9 sets in Pictures, Desktop, Downloads',0.64,0]],
    left:[['inst','Old macOS installers','Installers left in Applications · go to the Trash',13.4,0]] };
    ts.open=spec.openOn==='Duplicate files'?'dup':spec.openOn==='Similar photos'?'sim2':null; ts.mode='Clean up'; ts.set=0; ts.seen={}; ts.photos=[0,0,0,0]; ts.keep='Oldest copy'; ts.map=[]; ts.phase=ts.phase||'done'; if(ts.open) Object.values(ts.g).flat().forEach(r=>r[4]=0); }
  const all=()=>[...ts.g.safe,...ts.g.dev,...ts.g.yours,...ts.g.left];
  const gb=x=>x<1?Math.round(x*1024)+' MB':x.toFixed(1)+' GB';
  const sel=()=>{ const del=[...ts.g.safe,...ts.g.dev].filter(r=>r[4]).reduce((a,r)=>a+r[3],0), tr=[...ts.g.yours,...ts.g.left].filter(r=>r[4]).reduce((a,r)=>a+r[3],0); return {del,tr,n:all().filter(r=>r[4]).length}; };
  const warn={claude:'Past Claude sessions can’t be resumed or searched after this. Memory notes stay. The session running now is kept.',sim:'iOS 17.5 is 7.9 GB to download again to get back (Xcode › Settings › Components).'};
  const UNITS={xcode:[['DerivedData · Harbour','1,204 files · last built 5 months ago','4.1 GB'],['DerivedData · Site','812 files · last built 2 months ago','1.9 GB'],['iOS DeviceSupport 16.4','Used in the last 7 days · kept, it would only be rebuilt','—','kept']],dl:[['Install-Zoom.pkg','Not opened in 14 months','212 MB'],['Holiday-raw','Folder · 2 changed today, kept · last changed 8 months ago','1.9 GB'],['dataset-2024.zip','In use — kept','1.1 GB','kept']],aemu:[['Pixel_7_API_34','Not started in 74 days','4.0 GB'],['Tablet_API_33','Not started in 120 days','2.2 GB']]};
  const unitsOf=id=>UNITS[id]||[[`${id==='browser'?'Safari':'Library/Caches/com.example.app'}`,'318 files · last changed 3 days ago',id==='browser'?'1.2 GB':'840 MB'],['Library/Caches/Homebrew','1,904 files · 3 changed today, kept','620 MB'],['Library/Caches/pip','412 files · last changed 2 weeks ago','300 MB']];
  const isCache=id=>ts.g.safe.some(r=>r[0]===id);
  const expand=id=>{
    if(id==='dup'){ const sets=[['Holiday-2025.mov','2 copies',[['KEEP','~/Movies/','14 Aug 2025','1.2 GB'],['','~/Downloads/','2 Sep 2025','1.2 GB']]],['Brochure-final.pptx','3 copies',[['KEEP','~/Documents/Work/','3 Feb 2026','18.6 MB'],['','~/Desktop/','11 Mar 2026','18.6 MB'],['','~/Downloads/','12 Mar 2026','18.6 MB']]],['Tax-return-2024.pdf','2 copies',[['KEEP','~/Documents/','20 Jan 2025','4.8 MB'],['new','~/Downloads/','16 Dec 2026','4.8 MB']]]];
      return `<div class="mf-xp"><div class="mf-xph"><b>14 sets · 1.8 GB</b><span class="faint">Keep</span><div class="input sel mf-inl"><select data-mfkeep>${['Oldest copy','Newest copy','Copy in ~/Documents','Copy in ~/Downloads','Copy in ~/Desktop','Copy in ~/Movies'].map(o=>`<option ${o===ts.keep?'selected':''}>${o}</option>`).join('')}</select></div></div>${sets.map((s,si)=>{ const extra=s[2].filter(m=>!m[0]).length; return `<div class="checkrow" role="checkbox" aria-checked="${!!ts.g.yours[2][4]}" data-g="dup"><span class="ck">${ico('check')}</span><span class="t"><b style="font-weight:500">${s[0]}</b><span>${s[1]} · ${ts.g.yours[2][4]?extra:0} extra selected</span></span><span class="v">${s[2][0][3]}</span></div>${s[2].map(m=>`<div class="mf-unit">${m[0]==='KEEP'?'<span class="chip-ok">KEEP</span>':`<span class="ck mf-ck" style="${m[0]==='new'?'opacity:.35':''}"></span>`}<span class="mono">${m[1]}</span><span class="faint">${m[2]}${m[0]==='new'?' · changed in the last 7 days, kept':''}</span><span class="v">${m[3]}</span>${m[0]?'':`<button class="row-act" data-mfkeepthis>Keep this</button>`}<button class="row-act" data-mfshow>Show</button></div>`).join('')}`; }).join('')}<a class="link" data-mfmore>11 more sets · Show all</a><p class="faint mf-hint">Every copy is exactly the same inside; the names may differ. One copy of each set is always kept; choose “Keep this” to keep another one instead.</p></div>`; }
    if(id==='sim2'){ if(!ts.seen[ts.set]){ ts.seen[ts.set]=1; ts.photos=[0,1,1,1]; }
      return `<div class="mf-xp"><div class="mf-xph"><b>Set ${ts.set+1} of 9 · 4 photos</b><a class="link" data-ps="-1">‹ Previous</a><a class="link" data-ps="1">Next ›</a></div><div class="mf-photos">${ts.photos.map((p,i)=>`<button data-ph="${i}" aria-label="${i?`Photo ${i+1}${p?' selected to move to Trash':''}`:'Sharpest · keep'}" class="${p?'on':''}" style="background:linear-gradient(${140+i*12+ts.set*20}deg,oklch(72% .09 ${60+ts.set*30}),oklch(55% .1 ${200+i*10}))">${i===0?'<span class="chip-ok">BEST</span>':''}${p?'<span class="chip-n">Trash</span>':''}</button>`).join('')}</div><p class="faint mf-hint">Sharpest · keep. We suggest keeping the sharpest one and removing 3. Click a photo to keep it or remove it.</p><p class="faint mf-hint">8 more sets · not reviewed yet · 636 MB · <a class="link" data-ps="1">Next set</a></p></div>`; }
    const u=unitsOf(id);
    return `<div class="mf-xp">${u.map(x=>`<div class="mf-unit"><span class="ck mf-ck" style="${x[3]?'opacity:.35':''}"></span><span class="mono">${x[0]}</span><span class="faint">${x[1]}</span><span class="v">${x[2]}</span><button class="row-act" data-mfshow>Show in Finder</button></div>`).join('')}<div class="mf-unit"><span class="ck mf-ck"></span><span>6 more items</span><span class="v">1.2 GB</span><a class="link" data-mfmore>Show all</a></div><p class="faint mf-hint">${isCache(id)?'Each folder is emptied for good. Files an app has open or changed in the last 24 hours are kept.':'Things used in the last 7 days are untouched. Your files go to the Trash, so you can put them back.'}</p></div>`;
  };
  const row=r=>`<div class="checkrow" role="checkbox" aria-checked="${!!r[4]}" ${r[5]==='never'?'aria-disabled="true" style="opacity:.6;cursor:default"':''} data-g="${r[0]}"><span class="ck">${ico('check')}</span><span class="sev" style="background:${r[3]>5?'var(--chart)':'var(--chart-2)'}"></span><span class="t"><b style="font-weight:500">${r[1]}</b><span>${r[2]}</span>${r[4]&&warn[r[0]]?`<span class="mf-warnline">${warn[r[0]]}</span>`:''}</span><span class="v">${r[3]?gb(r[3]):'Not measured'}</span>${r[5]!=='never'?`<button class="row-act" data-rev="${r[0]}">${ts.open===r[0]?'Hide':'Review'}</button>`:''}</div>${ts.open===r[0]?`<div class="xp">${expand(r[0])}</div>`:''}`;
  const sec=(h,rows,what,off)=>{ const on=rows.filter(r=>r[4]), sz=on.reduce((a,r)=>a+r[3],0); return `<div class="scard" style="max-width:none"><h2 style="display:flex;gap:8px;flex-wrap:wrap">${h}<span class="faint" style="font-weight:400">${on.length?`${on.length===rows.filter(r=>r[5]!=='never').length?'All '+on.length:on.length+' of '+rows.length} selected · ${gb(sz)} · ${what}`:`Off by default · ${off||what}`}</span></h2>${rows.map(row).join('')}</div>`; };
  const meta=()=>{ const busy=ts.phase==='checking'||ts.phase==='early';
    return `<div class="mf-headrow"><span class="muted" style="font-size:13px">${busy?`Checking… · <a class="link" data-mfstop>Stop</a>`:`Checked ${ts.folder?'Projects-Drive ':''}${ts.phase==='done'&&ts.fresh?'just now':'2 h ago'}${MF.desktop?' · <a class="link" data-chk>Check now</a>':''}`}</span>${ts.phase==='done'?`<div class="seg" style="margin-left:auto">${['Clean up','Space map'].map(m=>`<button aria-pressed="${m===ts.mode}" data-sm="${m}">${m}</button>`).join('')}</div>`:''}</div>`; };
  const disk=()=>`<div class="card"><div style="display:flex;align-items:baseline;gap:10px"><b style="font-weight:600">Macintosh HD</b><span class="muted" style="font-size:13px">431.2 of 494.4 GB used</span><span style="margin-left:auto;font-size:13px">63.2 GB free</span></div>
    <div class="bar" style="height:12px">${[['Apps',62.8,'var(--chart)'],['Documents',48.1,'var(--chart-2)'],['Photos & media',96.4,'oklch(62% .12 320)'],['Developer',71.5,'oklch(68% .13 70)'],['Caches',18.9,'oklch(75% .12 70)'],['System',121.6,'var(--ink-3)'],['Other',11.9,'var(--line-2)']].map(x=>`<i title="${x[0]} · ${x[1]} GB" style="width:${x[1]/494.4*100}%;background:${x[2]}"></i>`).join('')}</div>
    <div class="legend">${[['Apps','var(--chart)'],['Documents','var(--chart-2)'],['Photos & media','oklch(62% .12 320)'],['Developer','oklch(68% .13 70)'],['Caches','oklch(75% .12 70)'],['System (incl. unclassified)','var(--ink-3)'],['Other','var(--line-2)']].map(x=>`<span><i style="background:${x[1]}"></i>${x[0]}</span>`).join('')}</div>`;
  const safeSize=()=>ts.g.safe.filter(r=>r[5]!=='never').reduce((a,r)=>a+r[3],0);
  const MAP={'This Mac':[['Users',214,1.9],['Library',96,24.1],['Applications',61.5,0],['System',38.2,0],['opt',12.6,0],['6 more',21.3,0]],Users:[['Documents',48.1,0],['Library',74.2,19.6],['Pictures',52.0,0.6],['Downloads',22.4,6.2],['Movies',12.1,1.2],['3 more',5.2,0]],Library:[['Developer',71.5,17.7],['Caches',18.9,6.4],['Containers',4.2,0],['2 more',1.4,0]]};
  const draw=()=>{
    const s=sel();
    if(!MF.desktop||ts.phase==='nodesk'){ v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p><div class="card"><b>Storage checks need the OfficeKit desktop app.</b></div>${mfDemo([['done','Back to the last check']])}</div>`; hydrate(v); ownBar('',[]); return; }
    if(ts.phase==='loading'){ v.innerHTML=`<div class="tool">${workCard({key:spec.id,title:'Opening the last check…'})}</div>`; noBar(); return; }
    if(ts.work){ const w=ts.work, o={key:spec.id,since:w.at,pct:w.p,count:`${Math.round(w.p/100*w.n)} of ${w.n}`,title:w.stop?'Stopping after this file…':w.p===0?'Checking which files are in use…':`${isCache(w.rows[w.i][0])?'Deleting':'Moving'} ${w.rows[w.i][1]}`,step:w.p===0?'':(unitsOf(w.rows[w.i][0])[w.u]||[''])[0],
        big:{value:Math.round(w.freed*1024),text:x=>gb(x/1024),label:w.trash?'moved so far':'freed so far'},rows:w.rows.map((r,i)=>({id:r[0],label:r[1],state:i<w.i||w.p===100?'done':i===w.i?'run':'wait',sub:i<w.i||w.p===100?(isCache(r[0])?'Deleted':'In the Trash'):i===w.i?`${w.u+1} of 3 folders`:'Waiting',value:gb(i===w.i?w.part:r[3])}))};
      const live=$('.wkv',v); if(live) workViewSet(live,o); else { v.innerHTML=`<div class="tool" style="max-width:820px">${workView(o)}</div>`; hydrate(v); }
      ownBar('You can leave this page; it keeps going.',[{l:w.stop?'Stopping…':'Cancel',dis:w.stop,fn:()=>{ w.stop=1; draw(); }}]); return; }
    if(ts.phase==='failed'||ts.phase==='lastfail'||ts.phase==='stopped'){ v.innerHTML=`<div class="tool" style="max-width:none">${meta()}<div class="card"><b>${ts.phase==='failed'?'The check could not finish. No files were changed.':ts.phase==='stopped'?'Check stopped. Nothing was changed.':'The last check could not be loaded.'}</b></div>${mfDemo([['done','Back to the last check']])}</div>`; hydrate(v); ownBar(ts.phase==='stopped'?'Check stopped.':'',[]); return; }
    if(ts.phase==='checking'||ts.phase==='early'){ const el=ts.el||42;
      v.innerHTML=`<div class="tool" style="max-width:none">${meta()}${workCard({key:spec.id,since:Date.now()-el*1000,title:'Checking this Mac',step:'Usually about 2 min'})}<div><p class="faint mf-hint">Found so far: ${gb(ts.phase==='early'?safeSize():4.2)} that can be freed safely. You can leave this page; the check keeps going.</p></div>
        ${ts.phase==='early'?`<div class="card" style="margin-top:12px"><span style="font:600 30px var(--display);letter-spacing:-.02em">${gb(safeSize())}</span> <span class="muted">of caches can be freed right now.</span>${ts.earlyFreed?`<div class="mf-good" style="font-size:13px">✓ ${gb(ts.earlyFreed)} freed so far.</div>`:''}<div class="faint" style="font-size:13px">Still checking your files, duplicates and the space map (${Math.floor(el/60)} min ${el%60} s so far).</div></div>${sec('Safe to free',ts.g.safe,'deleted now, rebuilt automatically when needed')}<div class="scard" style="max-width:none"><h2>Your files <span class="faint" style="font-weight:400">Appear when the check finishes</span></h2></div>`:''}</div>`;
      hydrate(v); ownBar(ts.phase!=='early'?'':s.n?`${s.n} groups selected`:'Nothing selected',ts.phase==='early'?[{l:s.del?`Free ${gb(s.del)}`:'Clean up',p:1,dis:!s.n,fn:paidOr(t,'Freeing up space',clean)}]:[]); return; }
    if(ts.done){ const d=ts.done;
      v.innerHTML=`<div class="tool" style="max-width:820px"><div class="rcard rise"><div class="rhead"><span class="${d.rows.length?'ok':'warn'}">${ico(d.rows.length?'check':'info')}</span><div><b>${d.stop?'Stopped. ':''}${!d.rows.length?'Nothing was cleaned up':d.del&&d.tr?'Cleaned up':d.del?gb(d.del)+' freed':gb(d.tr)+' moved to Trash'}</b><div class="m">${d.del?`Free space 63.2 GB → ${(63.2+d.del).toFixed(1)} GB.`:'The space comes back when the Trash is emptied.'}${d.tr&&d.del?` ${gb(d.tr)} of your files are in the Trash.`:''}</div></div></div><div class="rbody"><div class="rlist">${d.rows.map(r=>`<div class="li"><b>${r[1]}</b><span>${r[3]?gb(r[3]):''}</span></div>`).join('')}</div>
        ${d.rows.length>2?`<div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>3 items were left where they were (1 kept because no other copy was left): they changed, were in use or could not be removed.</span></div>`:''}
        ${d.tr?`<p class="muted" style="margin-top:10px;font-size:13px">${d.del?'':`${d.rows.length} items from ${d.rows.length} groups. Nothing was deleted, so you can still put any of them back. `}<a class="link" data-tool="trash_restore">Put items back (Restore from Trash)</a></p>`:''}${ts.mfErr?`<div class="errline">${ico('info')}<span>${esc(ts.mfErr)}</span></div>`:''}</div></div>${ts.mfDone?`<div class="errline" style="margin-top:10px">${ico('info')}<span>${ts.mfDone==='none'?'Nothing was cleaned up. Check again.':'Moved to Trash. OfficeKit could not keep a restore record for 1 item, so put it back from the Trash in Finder.'}</span></div>`:''}${mfDemo([...(d.tr?[['auto','Finder isn’t allowed to empty the Trash']]:[]),['none','Nothing could be cleaned'],['norec','No restore record']])}</div>`; hydrate(v);
      ownBar(d.tr?`The Trash still holds ${gb(d.tr)}`:'',d.tr?[{l:'Empty Trash…',p:1,fn:()=>{ sheet(`<h2>Empty the Trash?</h2><p class="sub">This permanently deletes everything in the Trash, including the ${gb(d.tr)} moved just now. This can’t be undone.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" data-work id="mf-et">Empty Trash</button></div>`); $('#mf-et').onclick=()=>{ closeSheet(); if(ts.autoErr){ ts.mfErr='Finder could not empty the Trash. Allow OfficeKit to control Finder in System Settings › Privacy & Security › Automation.'; draw(); } else { toast('Trash emptied'); ts.done=null; draw(); } }; }}]:[],'ok'); return; }
    if(ts.mode==='Space map'){ const path=ts.map, here=path[path.length-1]||'This Mac', blocks=MAP[here]||[], tot=blocks.reduce((a,b)=>a+b[1],0), hov=ts.hov!=null?blocks[ts.hov]:null;
      v.innerHTML=`<div class="tool" style="max-width:none">${meta()}<div class="mf-crumbs">${['This Mac',...path].map((p,i,a)=>i<a.length-1?`<a class="link" data-mfup="${i}">${esc(p)}</a> ›`:`<b>${esc(p)}</b>`).join(' ')}</div>
        ${blocks.length?`<div class="mf-map">${blocks.map((b,i)=>`<button data-mfblk="${i}" style="flex:${b[1]} 1 0;background:${b[2]?`repeating-linear-gradient(45deg,oklch(60% .12 ${200+i*30}),oklch(60% .12 ${200+i*30}) 6px,oklch(55% .12 ${200+i*30}) 6px,oklch(55% .12 ${200+i*30}) 12px)`:`oklch(${56+i*3}% .11 ${200+i*30})`}">${esc(b[0])}<span>${b[1]} GB${b[2]?` · −${gb(b[2])}`:''}</span></button>`).join('')}</div>`:'<p class="faint mf-empty">Nothing larger to show inside this folder.</p>'}
        <div class="mf-detail">${hov?`<b>${esc(hov[0])}</b><span class="faint">${hov[1]} GB${hov[2]?` · ${gb(hov[2])} can be freed (xcode, browser caches…)`:''}</span><button class="row-act" data-mfshow>Show in Finder</button>${MAP[hov[0]]?`<button class="row-act" data-mfblk="${ts.hov}">Open</button>`:''}`:`<b>${esc(here)}</b><span class="faint">${tot.toFixed(1)} GB</span>`}</div>
        <p class="faint mf-hint">Click a block to open it, the path to go back. Up to 12 folders per level, the rest grouped as “N more”. Sizes come from the last check.</p><p class="faint mf-hint">Want to check one folder only, such as an external drive? <a class="link" data-mffolder>Choose a folder…</a></p></div>`;
      hydrate(v); ownBar('Macintosh HD',[]); return; }
    if(spec.openOn){ const g=ts.g.yours.find(r=>r[0]===(spec.openOn==='Duplicate files'?'dup':'sim2')), dup=g[0]==='dup'; ts.open=g[0]; if(!dup) expand('sim2'); const pics=dup?0:ts.photos.filter(Boolean).length;
      v.innerHTML=`<div class="tool" style="max-width:none">${meta().replace(/<div class="seg"[\s\S]*?<\/div>/,'')}${lockLine(t)}${ts.empty?`<div class="card"><b>${dup?'No duplicate files were found.':'No similar photos were found.'}</b><p class="muted" style="font-size:13px;margin-top:4px">${dup?'Every file OfficeKit checked is the only copy.':'No bursts or near-copies in Pictures, Desktop or Downloads.'}</p></div>`:`<div class="card st-sum"><div><b class="st-big">${gb(g[3])}</b> <span class="muted">${dup?'in 14 sets of identical files':'in 9 sets of near-identical photos'}</span></div><p class="faint">${dup?'One copy of each is always kept. The others go to the Trash, so you can put them back.':'The sharpest photo of each set is kept. The others go to the Trash, so you can put them back.'}</p></div><div class="scard st-only" style="max-width:none">${row(g)}</div>`}
        <p class="faint mf-hint">Looking for more space? <a class="link" data-tool="storage_analyzer">See everything that can be cleaned up</a></p>${mfDemo([['empty','Nothing found']])}</div>`;
      hydrate(v); ownBar(ts.cleaning||(!dup&&pics?`Set ${ts.set+1} of 9 · ${pics} of 4 photos chosen`:s.n?`${gb(s.tr)} goes to the Trash`:'Choose what to remove'),ts.empty?[]:dup?[{l:s.tr?`Move ${gb(s.tr)} to Trash`:'Move to Trash',p:1,dis:!s.n||!!ts.cleaning,fn:paidOr(t,'Freeing up space',clean)}]:[{l:pics?`Move ${pics} photo${pics>1?'s':''} to Trash`:'Move to Trash',p:1,dis:!pics||!!ts.cleaning,fn:paidOr(t,'Freeing up space',()=>{ g[3]=.0062*pics; g[4]=1; clean(); })}]); return; }
    const freeable=safeSize();
    v.innerHTML=`<div class="tool" style="max-width:none">${meta()}${lockLine(t)}${ts.empty?`<div class="card"><b>Nothing to clean up was found. Your caches, downloads and files look tidy.</b></div>`:`${disk()}
      <div style="margin-top:14px"><span style="font:600 30px var(--display);letter-spacing:-.02em">${gb(freeable)}</span> <span class="muted">can be freed right now</span><div class="faint" style="font-size:13px">…and 8.6 GB more in your files once you’ve checked them. Safe caches are deleted, so the space comes back at once; apps rebuild them.</div></div></div>
      ${ts.fda?`<div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>Some folders could not be read. <a class="link" data-mffda>Review access…</a></span></div>`:''}
      <div style="margin-top:12px">${sec('Safe',ts.g.safe,'deleted now, rebuilt automatically when needed')}${sec('Developer devices',ts.g.dev,'deleted for good','slow to get back if you need it again')}${sec('Your files',ts.g.yours,'go to the Trash, so you can put them back')}
      <div class="scard" style="max-width:none"><h2>Other system data <span class="faint" style="font-weight:400">About 18.3 GB · macOS manages this, it can’t be cleaned here</span></h2><div class="srow"><span class="t"><span>${ts.sys?'Swap and sleep image · 6.0 GB<br>App data in containers · 5.2 GB<br>System temporary files · 3.1 GB<br>Developer toolchains · 2.4 GB<br>Time Machine local snapshots · 0.9 GB<br>Spotlight index · 0.4 GB<br>Fonts and dictionaries · 0.3 GB':'Swap and sleep image, App data in containers, System temporary files, Developer toolchains and 3 more'}</span></span><button class="row-act" data-mfsys>${ts.sys?'Hide':'Show'}</button></div></div>
      ${sec('Leftovers',ts.g.left,'go to the Trash')}</div>`}
      <p class="faint mf-hint">Want to check one folder only, such as an external drive? <a class="link" data-mffolder>Choose a folder…</a></p>
      ${mfDemo([['checking','Checking'],['early','Caches found early'],['fda','Some folders unreadable'],['empty','Nothing found'],['failed','Check failed'],['lastfail','Last check can’t load'],['nodesk','Outside the desktop app']])}</div>`;
    hydrate(v);
    const label=s.del&&s.tr?`Clean up ${gb(s.del+s.tr)}`:s.tr?`Move ${gb(s.tr)} to Trash`:s.del?`Free ${gb(s.del)}`:'Clean up';
    const status=ts.cleaning?`${ts.cleaning}`:!s.n?'Nothing selected':s.del&&s.tr?`${gb(s.del)} deleted at once · ${gb(s.tr)} goes to the Trash`:`${s.n} groups selected`;
    ownBar(status,ts.empty?[]:[{l:label,p:1,dis:!s.n||!!ts.cleaning,fn:paidOr(t,'Freeing up space',clean)}]);
    if((ts.open==='dup'||ts.open==='sim2')&&!ts.scrolled){ ts.scrolled=1; setTimeout(()=>{ const e=$(`[data-g="${ts.open}"]`,v); e&&e.scrollIntoView({block:'center'}); },60); }
  };
  const tick=async()=>{ ts.el=42; while((ts.phase==='checking'||ts.phase==='early')&&st.spec===spec){ await mfSleep(1000); ts.el++; if(ts.el>=120){ ts.phase='done'; ts.fresh=1; } if(st.spec===spec) draw(); } };
  const clean=()=>{ const s=sel(), rows=all().filter(r=>r[4]), early=ts.phase==='early';
    const go=async()=>{ closeSheet(); if(ts.mfChanged){ ts.mfChanged=0; toast('Something changed since you confirmed. Nothing was deleted.'); return; }
      const w=ts.work={rows,i:0,u:0,p:0,n:rows.length*24,freed:0,part:0,trash:!s.del,at:Date.now()}; draw(); await mfSleep(500);
      for(w.i=0;w.i<rows.length&&!w.stop;w.i++){ const was=w.freed, size=rows[w.i][3]; for(let k=1;k<=6&&!w.stop;k++){ w.u=Math.min(2,k>>1); w.part=size*k/6; w.freed=was+w.part; w.p=(w.i+k/6)/rows.length*100; draw(); await mfSleep(190); } }
      ts.work=null; const cut=w.stop?w.i:rows.length; if(cut<rows.length){ rows.splice(cut); s.del=rows.filter(r=>isCache(r[0])||ts.g.dev.includes(r)).reduce((a,r)=>a+r[3],0); s.tr=rows.reduce((a,r)=>a+r[3],0)-s.del; }
      rows.forEach(r=>r[4]=0); if(early){ ts.earlyFreed=(ts.earlyFreed||0)+s.del; ts.g.safe=ts.g.safe.filter(r=>!rows.includes(r)); draw(); return; }
      ts.done={del:s.del,tr:s.tr,rows,stop:cut<w.n/24}; draw(); };
    if(!s.del) return go();
    const xc=rows.some(r=>r[0]==='sim'||r[0]==='unav');
    const names=rows.filter(r=>isCache(r[0])).map(r=>r[0]==='xcode'?'Xcode data':r[1].toLowerCase().replace(/^ai /,'AI ')), list=names.length>1?names.slice(0,-1).join(', ')+' and '+names[names.length-1]:names[0]||'';
    sheet(`<h2>${xc?`Delete ${gb(s.del)}?`:`Delete ${gb(s.del)} of caches?`}</h2><p class="sub">${names.length?`${list.replace(/^./,c=>c.toUpperCase())} are deleted now, so the space comes back at once. Apps rebuild what they need; the first launch or build may be slower.`:''}${xc?' Xcode removes the iOS runtimes and the unavailable simulators for good.':''}${s.tr?` ${gb(s.tr)} of your files move to the Trash, where you can put them back.`:''}</p><div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>${xc?'What Xcode removes can’t be put back. Trash items can be put back.':'Deleted caches can’t be put back.'}</span></div><p class="mf-demo" style="margin-top:12px">Prototype: <a class="link" data-mfchg>Something changes before you confirm</a></p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" data-work id="mf-dodel">${s.tr?'Delete and clean up':'Delete'}</button></div>`);
    $('#mf-dodel').onclick=go; $('[data-mfchg]').onclick=()=>{ ts.mfChanged=1; toast('The next confirm will find a change'); }; };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-rev]'))){ const id=el.dataset.rev, was=ts.open, old=$('.xp',v); const open=()=>{ ts.open=was===id?null:id; draw(); const n=ts.open&&$('.xp',v); if(n) openHeight(n); }; if(old) closeHeight(old,open); else open(); return; }
    if((el=q('[data-ph]'))){ const i=+el.dataset.ph; if(i) ts.photos[i]=ts.photos[i]?0:1; draw(); return; }
    if((el=q('[data-ps]'))){ ts.set=(ts.set+ +el.dataset.ps+9)%9; ts.photos=ts.seen[ts.set]?ts.photos:[0,0,0,0]; draw(); return; }
    if(q('[data-mfkeepthis]')){ toast('That copy is kept instead'); return; }
    if(q('[data-mfshow]')){ toast('Shown in Finder'); return; }
    if(q('[data-mfmore]')){ toast('Every item in this group is listed'); return; }
    if(q('[data-mfsys]')){ ts.sys=!ts.sys; draw(); return; }
    if(q('[data-mffda]')){ toast('Opening System Settings › Privacy & Security › Full Disk Access'); return; }
    if(q('[data-mffolder]')){ sheet(`<h2>Choose a folder or drive to check</h2><p class="sub">The macOS folder dialog opens. Only folders on this Mac can be checked.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="mf-fold">Choose Projects-Drive</button></div>`); $('#mf-fold').onclick=()=>{ closeSheet(); ts.folder=1; ts.fresh=1; ts.mode='Clean up'; draw(); }; return; }
    if(q('[data-chk]')){ ts.phase='checking'; ts.done=null; draw(); tick(); return; }
    if(q('[data-mfstop]')){ ts.phase='stopped'; draw(); return; }
    if((el=q('[data-mfup]'))){ ts.map=ts.map.slice(0,+el.dataset.mfup); ts.hov=null; draw(); return; }
    if((el=q('[data-mfblk]'))){ const here=ts.map[ts.map.length-1]||'This Mac', b=MAP[here][+el.dataset.mfblk]; if(MAP[b[0]]&&ts.hov===+el.dataset.mfblk){ ts.map=[...ts.map,b[0]]; ts.hov=null; } else ts.hov=+el.dataset.mfblk; draw(); return; }
    if((el=q('[data-mfdemo]'))){ const k=el.dataset.mfdemo; if(ts.done&&(k==='none'||k==='norec'||k==='auto')){ if(k==='auto') ts.autoErr=1; else ts.mfDone=k; if(k==='auto') toast('Empty the Trash to see the Automation message'); else draw(); return; } ts.mfDone=null; ts.fda=k==='fda'; ts.empty=k==='empty'; ts.done=null; ts.mode='Clean up';
      if(k==='auto'){ ts.autoErr=1; toast('Empty the Trash to see the Automation message'); return; }
      ts.phase=['checking','early','failed','lastfail','nodesk'].includes(k)?k:'done'; draw(); if(k==='checking'||k==='early') tick(); return; }
    const g=q('[data-g]'); if(g&&g.getAttribute('aria-disabled')!=='true'){ const r=all().find(x=>x[0]===g.dataset.g); r[4]=r[4]?0:1; if(r[0]==='sim2'&&r[4]) for(let i=0;i<9;i++) ts.seen[i]=1; draw(); return; }
    if((el=q('[data-sm]'))){ ts.mode=el.dataset.sm; draw(); }
  };
  v.onchange=e=>{ if(e.target.matches('[data-mfkeep]')){ ts.keep=e.target.value; draw(); } };
  v.onkeydown=e=>{ if(ts.mode==='Space map'&&e.key==='Backspace'&&ts.map.length&&!/INPUT|SELECT/.test(e.target.tagName)){ ts.map=ts.map.slice(0,-1); draw(); } };
  if(!ts.opened){ ts.opened=1; ts.phase='loading'; draw(); setTimeout(()=>{ ts.phase='done'; if(st.spec===spec) draw(); },400); } else draw();
};

/* ── Applications ── */
BESPOKE.apps=(spec,v,t)=>{
  const ts=tstate(spec);
  /* [name, initials, sub, GB, ticked, reason] reason: macos | running | unknown | admin | uninstaller */
  if(!ts.apps) ts.apps=[['Xcode','XC','Last used 2 days ago · App Store',14.2,0,'running'],['Video Forge Pro','VF','Last used 9 months ago · App Store',6.1,0],['Design Suite','DS','Last used 3 weeks ago',4.8,0,'uninstaller'],['Meet Lite','ML','Last used 1 year ago',0.41,0],['Print Helper','PH','Last used 4 months ago',0.096,0,'admin'],['Sync Agent','SA','Last use unknown',0.31,0,'unknown'],['Notion','NO','Last used 3 weeks ago',0.5,0],['Safari','SA','Part of macOS',0,0,'macos']];
  ts.sort=ts.sort||'Size'; ts.orph=ts.orph||[['com.pixelate.app','Application Support, Caches · 4 items',0.62,0],['com.tasklist.mac','Preferences, Saved State · 2 items',0.21,0],['com.mailer.desktop','Containers, Caches · 6 items',0.37,0]];
  const R={macos:'Part of macOS · can’t be removed',running:'Quit it first',unknown:'Could not check whether it is running',admin:'Needs an administrator; drag it to the Trash in Finder'};
  const gb=x=>x<1?Math.round(x*1024)+' MB':x.toFixed(1)+' GB';
  const draw=()=>{
    if(!MF.desktop||ts.ph==='nodesk'){ v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p><div class="card"><b>Applications needs the OfficeKit desktop app.</b></div>${mfDemo([['list','Back to the list']])}</div>`; hydrate(v); ownBar('',[]); return; }
    if(ts.ph==='checking'){ v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p>${workCard({key:spec.id,title:'Checking apps…',step:'Reading each app’s size, last use and leftovers. Nothing is changed.'})}</div>`; noBar(); return; }
    if(ts.moving){ const m=ts.moving, o={key:spec.id,pct:m.i/m.rows.length*100,count:m.rows.length>1?`${m.i} of ${m.rows.length}`:'',title:m.i<m.rows.length?`Moving ${m.rows[m.i][0]} to the Trash`:'Moving to the Trash…',rows:m.rows.map(([n,g],i)=>({id:n,label:n,state:i<m.i?'done':i===m.i?'run':'wait',sub:i<m.i?'In the Trash':i===m.i?'Moving…':'Waiting',value:gb(g)}))};
      const live=$('.wkv',v); if(live) workViewSet(live,o); else { v.innerHTML=`<div class="tool" style="max-width:900px">${workView(o)}</div>`; hydrate(v); } noBar(); return; }
    if(ts.done&&ts.blocked){ const a=ts.done.list[0]||['Notion']; v.innerHTML=`<div class="tool" style="max-width:900px"><div class="rcard rise"><div class="rhead"><span class="warn">${ico('info')}</span><div><b>${esc(a[0])} was not moved</b><div class="m">The app and its settings are still where they were.</div></div></div><div class="rbody"><div class="rlist wk-why"><div class="li"><b>${esc(a[0])}</b><span>macOS did not let OfficeKit move this app. Allow OfficeKit in App Management, then try again.<span class="wk-next"><a class="link acc">Open App Management</a> · <a class="link acc" data-mfshow>Show in Finder</a></span></span></div></div></div></div></div>`; hydrate(v); noBar(); return; }
    if(ts.ph==='failed'||ts.ph==='empty'){ v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p><div class="card"><b>${ts.ph==='failed'?'The apps could not be checked. Try again.':'No apps were found in /Applications or ~/Applications.'}</b> <a class="link" data-mfagain>Check again</a></div>${mfDemo([['list','Back to the list']])}</div>`; hydrate(v); ownBar('Nothing was changed.',[]); return; }
    if(ts.done){ v.innerHTML=`<div class="tool"><div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${gb(ts.done.sz)} moved to Trash</b><div class="m">Nothing was deleted, so you can still put any of it back.</div></div></div><div class="rbody"><div class="rlist">${ts.done.list.map((a,i)=>`<div class="li"><b>${a[0]}</b><span>${i===1?'Moved to the Trash; 1 leftover stayed where it was':'Moved to the Trash with its leftovers'}</span></div>`).join('')}${ts.done.orph?`<div class="li"><b>Leftovers of ${ts.done.orph} removed apps</b><span>Moved to Trash.</span></div>`:''}</div>${ts.done.list.length>1?`<div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>1 item was left where it was: it changed, was in use or could not be moved.</span></div>`:''}<p style="margin-top:10px"><a class="link" data-tool="trash_restore">Put items back (Restore from Trash)</a></p></div></div></div>`; hydrate(v); noBar(); return; }
    const list=[...ts.apps].sort((a,b)=>ts.sort==='Name'?a[0].localeCompare(b[0],undefined,{sensitivity:'base'}):ts.sort==='Size'?b[3]-a[3]:(/unknown/.test(b[2])-/unknown/.test(a[2]))||0);
    const orphOn=ts.orph.filter(o=>o[3]).length, orphState=orphOn===0?'false':orphOn===ts.orph.length?'true':'mixed', orphSz=ts.orph.reduce((a,o)=>a+o[2],0);
    const review=a=>`<div class="mf-xp"><div class="mf-unit"><span class="mono">${esc(a[0])}.app</span><span class="faint">~/Applications</span><span class="v">${gb(a[3])}</span><button class="row-act" data-mfshow>Show in Finder</button></div><div class="mf-unit"><span>Leftovers</span><span class="faint">${a[0]==='Meet Lite'?'None found in your Library':'Application Support, Caches, Preferences, Saved State · 4 items'}</span><span class="v">${a[0]==='Meet Lite'?'':'212 MB'}</span>${a[0]==='Meet Lite'?'':'<button class="row-act" data-mfshow>Show in Finder</button>'}</div></div>`;
    v.innerHTML=`<div class="tool" style="max-width:900px"><div class="mf-headrow"><span class="muted" style="font-size:13px">87 apps · 38.6 GB · leftovers from removed apps: ${gb(orphSz)} · <a class="link" data-mfagain>Check again</a></span><div class="seg" style="margin-left:auto">${['Size','Last used','Name'].map(s=>`<button aria-pressed="${s===ts.sort}" data-as="${s}">${s}</button>`).join('')}</div></div>${lockLine(t)}${ts.msg?`<p class="mf-msg">${esc(ts.msg)}</p>`:''}
    <div class="scard" style="max-width:none">${list.map(a=>{ const blocked=!!a[5]; return `<div class="checkrow" role="checkbox" aria-checked="${!!a[4]}" ${blocked?'aria-disabled="true"':''} data-app="${esc(a[0])}"><span class="ck" style="${blocked?'opacity:.35':''}">${ico('check')}</span><span class="well" style="width:30px;height:30px;font:600 11px var(--font)">${a[1]}</span><span class="t"><b style="font-weight:500">${esc(a[0])}</b><span>${a[5]==='macos'?R.macos:esc(a[2])+(R[a[5]]&&a[5]!=='macos'?' · '+R[a[5]]:'')}</span></span>${a[5]==='uninstaller'?'<span class="chip-n">Use its uninstaller</span><button class="row-act" data-mfun="'+esc(a[0])+'">Open uninstaller</button>':''}<span class="v">${a[3]?gb(a[3]):'—'}</span>${a[3]?`<button class="row-act" data-mfrev="${esc(a[0])}">${ts.open===a[0]?'Hide':'Review'}</button>`:''}</div>${ts.open===a[0]?review(a):''}`; }).join('')}
    <div class="checkrow" role="checkbox" aria-checked="${orphState}" data-left><span class="ck">${orphState==='mixed'?'<span class="mf-dash"></span>':ico('check')}</span><span class="t"><b style="font-weight:500">Leftovers from removed apps</b><span>Pixelate, Tasklist, Mailer and 4 more · app no longer installed</span></span><span class="v">${gb(orphSz)}</span><button class="row-act" data-mfrev="__orph">${ts.open==='__orph'?'Hide':'Review'}</button></div>
    ${ts.open==='__orph'?`<div class="mf-xp">${ts.orph.map((o,i)=>`<div class="checkrow" role="checkbox" aria-checked="${!!o[3]}" data-mforph="${i}"><span class="ck">${ico('check')}</span><span class="t"><span class="mono" style="color:var(--ink)">${o[0]}</span><span>${o[1]}</span></span><span class="v">${gb(o[2])}</span><button class="row-act" data-mfshow>Show in Finder</button></div>`).join('')}<p class="faint mf-hint">Found with Spotlight. Group Containers are never touched.</p></div>`:''}</div>
    ${ts.nospot?'<p class="faint mf-hint">Leftovers of removed apps are found with Spotlight, which didn’t answer this time.</p>':''}${mfDemo([['checking','Checking'],['nospot','Spotlight didn’t answer'],['empty','No apps'],['failed','Check failed'],['blocked','macOS kept the app'],['nodesk','Outside the desktop app']])}</div>`;
    hydrate(v);
    const sel=ts.apps.filter(a=>a[4]), osel=ts.orph.filter(o=>o[3]), sz=sel.reduce((x,a)=>x+a[3],0)+osel.reduce((x,o)=>x+o[2],0);
    const status=ts.moving?'Moving to Trash…':sel.length||osel.length?`${sel.length?`${sel.length} app${sel.length>1?'s':''} selected`:''}${sel.length&&osel.length?' and ':''}${osel.length?`leftovers of ${osel.length} removed apps`:''} · ${gb(sz)}`:'Nothing selected';
    const names=sel.map(a=>a[0]), nm=names.length>3?names.slice(0,3).join(', ')+` and ${names.length-3} more apps`:names.length>1?names.slice(0,-1).join(', ')+' and '+names[names.length-1]:names[0];
    ownBar(status,[{l:sel.length?`Move ${sel.length} app${sel.length>1?'s':''} to Trash`:osel.length?'Move leftovers to Trash':'Move to Trash',p:1,dis:!(sel.length||osel.length)||ts.moving,fn:paidOr(t,'Removing apps',()=>{
      if(sel.length>50) return toast('Choose at most 50 apps and 200 leftover groups at a time.');
      sheet(`<h2>${sel.length?`Move ${esc(nm)} to the Trash?`:'Move leftovers to the Trash?'}</h2><p class="sub">${sel.length?'Their settings go too. ':''}${osel.length?`Leftovers of ${osel.length} removed apps go too. `:''}You can put them back from Restore from Trash.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-work id="mf-appgo">Move to Trash</button></div>`);
      $('#mf-appgo').onclick=async()=>{ closeSheet(); ts.moving={i:0,rows:[...sel.map(a=>[a[0],a[3]]),...osel.map(o=>[o[0],o[2]])]}; draw(); for(const n=ts.moving.rows.length;ts.moving.i<n;){ await mfSleep(650); ts.moving.i++; if(st.spec===spec) draw(); } await mfSleep(300); ts.moving=0; ts.done={sz,list:sel,orph:osel.length}; ts.apps=ts.apps.filter(a=>!a[4]); ts.orph=ts.orph.filter(o=>!o[3]); if(st.spec===spec) draw(); }; })}]);
  };
  const check=async()=>{ ts.ph='checking'; ts.done=null; draw(); await mfSleep(900); ts.ph=''; if(st.spec===spec) draw(); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-as]'))){ ts.sort=el.dataset.as; draw(); return; }
    if((el=q('[data-mfrev]'))){ ts.open=ts.open===el.dataset.mfrev?null:el.dataset.mfrev; draw(); return; }
    if((el=q('[data-mfun]'))){ ts.msg=`${el.dataset.mfun}’s uninstaller is open. Check again when it has finished.`; draw(); return; }
    if(q('[data-mfshow]')){ toast('Shown in Finder'); return; }
    if(q('[data-mfagain]')) return check();
    if((el=q('[data-mforph]'))){ const o=ts.orph[+el.dataset.mforph]; o[3]=o[3]?0:1; draw(); return; }
    if(q('[data-left]')){ const on=ts.orph.every(o=>o[3]); ts.orph.forEach(o=>o[3]=on?0:1); draw(); return; }
    if((el=q('[data-mfdemo]'))){ const k=el.dataset.mfdemo; ts.done=null; ts.blocked=k==='blocked'; if(ts.blocked){ ts.done={sz:0,list:[],orph:0}; draw(); return; } if(k==='checking') return check(); ts.nospot=k==='nospot'; ts.ph=['empty','failed','nodesk'].includes(k)?k:''; draw(); return; }
    const r=q('[data-app]'); if(r&&r.getAttribute('aria-disabled')!=='true'){ const a=ts.apps.find(x=>x[0]===r.dataset.app); a[4]=a[4]?0:1; draw(); }
  };
  if(!ts.seen){ ts.seen=1; check(); } else draw();
};

/* ── Find & mask personal information: choose → scan → review → create a separate copy ── */
BESPOKE.pii=(spec,v,t)=>{
  const ts=tstate(spec); ts.stage=ts.stage||'import'; ts.how=ts.how||'mask';
  const doc=spec.input.sampleText, img=()=>ts.file&&/\.png$/.test(ts.file[0]);
  const steps=()=>`<div class="mf-steps">${['Choose a file','Review matches','Create a copy'].map((s,i)=>`<span class="${['import','review','done'].indexOf(ts.stage)>=i?'on':''}">${i+1} ${s}</span>`).join('')}</div>`;
  const head=()=>`<p class="mf-eyebrow">Prepare a file for sharing</p><p class="lede">Review likely matches, choose what to hide, then create a separate copy. Your original file stays unchanged.</p>${steps()}`;
  const lineOf=s=>{ const i=doc.indexOf(s); return i<0?'Page 1':'Line '+(doc.slice(0,i).split('\n').length); };
  const draw=()=>{
    const redact=ts.how==='redact', word=redact?'redacted':'masked';
    if(ts.stage==='import'){
      v.innerHTML=`<div class="tool" style="max-width:860px">${head()}${lockLine(t)}${ts.file?mfChosen('shield',`${ts.file[0]} · ${ts.file[1]}`,'',[['file','Choose another file']]):mfZone('shield','Drop a file here','PDF, Word, Excel, PowerPoint, a picture or plain text · up to 64 MB',[['file','Choose a file…']])}${ts.mfErr?`<div class="errline">${ico('info')}<span>${esc(ts.mfErr)}</span></div>`:''}
        <p class="muted mf-hint"><b style="font-weight:600;color:var(--ink)">It can miss things, so check the copy before you share it.</b> It reads English for now. The file stays on this Mac.</p>${mfDemo([['image','An image file'],['big','A file over 64 MB']])}</div>`;
      hydrate(v); ownBar(ts.scanning?'<span class="spin"></span>Scanning this file locally…':ts.file?'Ready to scan':'Choose one file to begin.',[{l:'Scan for personal information',p:1,dis:!ts.file||ts.scanning,fn:paidOr(t,t.n,scan)}]); return; }
    const det=ts.found.filter(f=>f.confidence==='high'), pos=ts.found.filter(f=>f.confidence!=='high'), on=ts.found.filter(f=>f.on);
    if(ts.stage==='done'){ let o=doc; on.forEach(f=>o=o.split(f.s).join(redact?'[REDACTED]':f.m)); const out=ts.file[0].replace(/\.[^.]+$/,'')+'-'+word+(img()?'.png':ts.file[0].match(/\.[^.]+$/)[0]);
      v.innerHTML=`<div class="tool" style="max-width:860px">${head()}<div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${redact?'Redacted':'Masked'} copy created</b><div class="m">${esc(out)} · The original file is unchanged.</div></div><span class="chip-ok" style="margin-left:auto">Ready</span><a class="link" data-mfback>Review matches</a><a class="link" data-mfpick="file">Choose another file</a></div><div class="rbody">${img()?'<div class="mf-imgprev"><span>receipt-photo-masked.png</span></div>':`<pre class="out">${esc(o)}</pre>`}</div><div class="rnote">${ico('info')}<span>PDFs are flattened to remove hidden text. Images are saved as PNG. The new file does not change the original. ${img()?'<a class="link" data-tool="screenshot_editor">Annotate or mask manually</a> opens this image in Image editor. Add a mask, blur, text, highlight, circle, or rectangle.':'<span class="faint">Annotate or mask manually is for image copies only.</span>'}</span></div></div></div>`;
      hydrate(v); ownBar(`Created ${esc(out)}. Review the copy before sharing; the source file was not changed.`,[{l:'Copy',fn:()=>toast('Copied the masked text')},{l:'Download',ic:'download',fn:()=>toast(`Saved ${out} to Downloads`)},{l:`Update ${word} copy`,p:1,fn:()=>{ ts.stage='review'; draw(); }}],'ok'); return; }
    let html=esc(doc); ts.found.forEach(f=>{ html=html.split(esc(f.s)).join(`<span class="pii-hit ${f.on?'masked':''}" style="${f.confidence==='high'?'':'background:none;box-shadow:none;border-bottom:1px dashed var(--ink-3)'}">${esc(f.on?(redact?'[REDACTED]':f.m):f.s)}</span>`); });
    const li=f=>`<div class="checkrow" role="checkbox" aria-checked="${f.on}" data-mfpf="${esc(f.s)}"><span class="ck">${ico('check')}</span><span class="t">${esc(f.t)}<span class="mono">${esc(f.s)} · ${lineOf(f.s)}</span></span><span class="${f.confidence==='high'?'chip-ok':'chip-warn'}">${f.confidence==='high'?'High':'Review'}</span></div>`;
    const all=(list,key,lbl)=>list.length?`<div class="checkrow" role="checkbox" aria-checked="${list.every(f=>f.on)}" data-mfall="${key}"><span class="ck">${ico('check')}</span><span class="t"><b style="font-weight:600">${lbl}</b></span><span class="v">${list.filter(f=>f.on).length} selected</span></div>`:'';
    v.innerHTML=`<div class="tool" style="max-width:none">${head()}${lockLine(t)}<div class="split mf-sp" style="grid-template-columns:minmax(0,1fr) 380px"><div class="card"><h2>Selected file · ${esc(ts.file[0])} <a class="link" data-mfpick="file" style="float:right">Choose another file</a></h2>${img()?'<div class="mf-imgprev"><span>PNG preview · receipt-photo.png</span></div>':`<pre class="out" style="max-height:none;background:var(--card);padding:0;font-size:13px;line-height:24px">${html}</pre>`}<p class="faint" style="font-size:12px;margin-top:10px"><span class="pii-hit masked">Detected</span> · selected by default &nbsp; <span style="border-bottom:1px dashed var(--ink-3)">Possible</span> · not selected</p></div>
      <div class="card"><h2>Review detected information · ${ts.found.length}</h2>
        <div class="mf-sub">Detected — High confidence · selected by default</div>${all(det,'high','Select all detected items')}${det.map(li).join('')}
        <div class="mf-sub">Possible matches — Not selected · review before masking</div>${all(pos,'pos','Select all possible values')}${pos.length?pos.map(li).join(''):'<p class="faint mf-hint">No possible matches were found. This does not guarantee the file is free of personal information.</p>'}
        <div class="fld" style="margin-top:14px"><span class="lbl">How should selected values be hidden?</span>${[['mask','Mask · keep a little visible','m••••@example.com'],['redact','Redact · remove completely','Replace the selected value with [REDACTED].']].map(o=>`<div class="model" role="radio" aria-checked="${ts.how===o[0]}" data-how="${o[0]}" style="padding:8px 0"><span class="rd"></span><span class="t"><b>${o[1]}</b><span>${esc(o[2])}</span></span></div>`).join('')}</div>
        <p class="faint mf-hint">PDFs are flattened to remove hidden text. Images are saved as PNG.</p></div></div></div>`;
    hydrate(v);
    ownBar(ts.making?`<span class="spin"></span>Creating a separate ${word} copy…`:`Found ${ts.found.length} possible personal-information items. Review every match before creating the copy.`,[{l:`Create ${word} copy`,p:1,dis:!on.length||ts.making,fn:paidOr(t,t.n,async()=>{ ts.making=1; draw(); await mfSleep(500); ts.making=0; ts.stage='done'; if(st.spec===spec) draw(); })}]);
  };
  const scan=async()=>{ ts.scanning=1; draw(); await mfSleep(500); ts.scanning=0;
    const r=spec.compute({high:true,possible:true,mode:'Mask'},doc), rm=spec.compute({high:true,possible:true,mode:'Mask'},doc).text;
    ts.found=[...r.detected,...r.possible].map(x=>{ const i=doc.indexOf(x.s), lines=doc.split('\n'), ln=doc.slice(0,i).split('\n').length-1, col=lines[ln].indexOf(x.s); const ml=rm.split('\n')[ln]||''; return {...x,on:x.confidence==='high',m:ml.slice(col,col+x.s.length)||x.s}; });
    ts.stage='review'; if(st.spec===spec) draw(); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if(q('[data-mfpick]')){ ts.stage='import'; ts.file=['customer-notes.txt','TXT · 0.1 MB']; ts.mfErr=''; draw(); return; }
    if((el=q('[data-mfdemo]'))){ ts.stage='import'; if(el.dataset.mfdemo==='big'){ ts.file=null; ts.mfErr='Choose a supported file no larger than 64 MB.'; } else { ts.file=['receipt-photo.png','PNG · 2.4 MB']; ts.mfErr=''; } draw(); return; }
    if(q('[data-mfback]')){ ts.stage='review'; draw(); return; }
    if((el=q('[data-mfall]'))){ const list=ts.found.filter(f=>(f.confidence==='high')===(el.dataset.mfall==='high')), to=!list.every(f=>f.on); list.forEach(f=>f.on=to); draw(); return; }
    if((el=q('[data-mfpf]'))){ const x=ts.found.find(y=>y.s===el.dataset.mfpf); x.on=!x.on; draw(); return; }
    if((el=q('[data-how]'))){ ts.how=el.dataset.how; draw(); }
  };
  draw();
};

/* ── Bank statement extractor ── */
BESPOKE['bank-statement']=(spec,v,t)=>{
  const ts=tstate(spec); ts.rec=ts.rec||'ok';
  const REC={ok:['chip-ok','All balance movements matched','7 movements checked · 0 rows unchecked · 0 mismatches','balance check passed'],partial:['chip-warn','Some balance rows could not be checked','5 movements checked · 2 rows unchecked · 0 mismatches','balance partly checked'],bad:['chip-bad','A balance mismatch needs review','6 movements checked · 0 rows unchecked · 1 mismatch','balance check found differences'],none:['chip-n','Balance math could not be verified','0 movements checked · 8 rows unchecked · 0 mismatches','balance not checked']};
  const guidance=`<p class="faint mf-hint">Leave these on Automatic unless amounts or dates come out wrong. Check the rows before you save.</p>`;
  const top=()=>`<div class="fields two" style="margin-bottom:4px">${mfFields({...spec,fields:spec.fields.map(f=>({...f,help:''}))},ts)}</div>${guidance}`;
  const draw=()=>{
    const r=spec.result;
    if(!ts.stage||ts.stage==='err'){ v.innerHTML=`<div class="tool" style="max-width:980px"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}${mfZone('money','Drop a statement here',spec.input.hint,[['file','Choose file…']])}<div class="card" style="margin-top:12px"><h2>Options</h2>${top()}</div>${ts.stage==='err'?`<div class="errline">${ico('info')}<span>${esc(ts.mfErr)}</span></div>`:''}${mfDemo([['type','An unsupported file'],['pdf','An unreadable PDF'],['rows','No transaction rows']])}</div>`; hydrate(v); noBar(); countButtons(); return; }
    if(ts.stage==='busy'){ v.innerHTML=`<div class="tool" style="max-width:980px">${workCard({key:spec.id,title:'Reading Statement-Nov-2026.pdf',step:'Finding the rows and checking the balances'})}</div>`; hydrate(v); noBar(); return; }
    const R=REC[ts.rec], rows=r.rows.map((row,i)=>{ const x=[...row]; if(ts.rec==='bad'&&i===5) x[6]='Mismatch'; if(ts.rec==='partial'&&(i===3||i===6)) x[6]=i===3?'Not checked':'Amount not detected'; if(ts.rec==='none'&&i) x[6]='Not checked'; return x; });
    const pill=s=>s==='Balance matched'?'chip-ok':s==='Starting balance'?'chip-n':s==='Mismatch'?'chip-bad':'chip-warn';
    v.innerHTML=`<div class="tool" style="max-width:none">${top()}<div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${rows.length} transactions · ${R[3]}</b><div class="m">Review the table, then copy it or download CSV, XLS or XLSX.</div></div><a class="link" data-mfpick="again">Choose another statement</a></div>
      <div class="rnote"><span class="${R[0]}">${R[1]}</span><span>${R[2]}</span></div>
      ${ts.excl?`<div class="rnote" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>2 source rows were left out because their Date cell holds more than one date. These source rows were not counted as transactions. <details class="mf-disc" style="margin-top:6px"><summary>Review excluded rows</summary><p>Dates: 12/11/2026 13/11/2026 · Description: Card payment CAFE NERO / Refund CAFE NERO<br>Dates: 20/11/2026 21/11/2026 · Description: Transfer in / Transfer out<br>Showing 2 of 2 excluded rows.</p></details></span></div>`:''}
      <div class="rbody"><div style="overflow:auto"><table class="tb"><thead><tr>${r.columns.map(c=>`<th class="${/Debit|Credit|Balance/.test(c)?'r':''}">${c}</th>`).join('')}</tr></thead><tbody>${rows.map((row,ri)=>`<tr class="${row[6]==='Mismatch'?'mf-badrow':/Not checked|not detected/.test(row[6])?'mf-warnrow':''}" style="${!unlocked()&&ri>3?'filter:blur(5px);opacity:.6;user-select:none':''}">${row.map((c,i)=>i===6?`<td><span class="${pill(c)}">${esc(c)}</span></td>`:`<td class="${i>=3&&i<=5?'r':''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${unlocked()?'':`<div class="freeline" style="margin-top:10px">${ico('lock')}<span>Read on this Mac: ${rows.length} transactions. Activate to see every row and export to Excel.</span><a class="link acc" data-act="activate">Activate</a></div>`}</div>
      <div class="rfoot">${ico('mac')}Amounts have no currency symbol because the source currency is not inferred or converted. A balance check confirms arithmetic only. It does not verify the statement’s authenticity. Missing amounts stay unverified. Long values show two lines and expand; exports keep full values.</div></div>
      ${mfDemo([['ok','All matched'],['partial','Some rows unchecked'],['bad','A mismatch'],['none','Not verified'],['excl','Rows left out']])}</div>`;
    hydrate(v);
    ownBar(`${rows.length} transactions`,[{l:'Review & correct',fn:paidOr(t,t.n,review)},{l:'Copy',fn:paidOr(t,t.n,()=>toast('Copied the table'))},{l:'Download',p:1,ic:'download',fn:paidOr(t,t.n,()=>sheet(`<h2>Download the table</h2><p class="sub">The file is named statement_export.</p><div class="fields" style="margin-top:12px">${['Export CSV','Export Excel (XLSX)','Legacy Excel (XLS)'].map((f,i)=>`<div class="model" role="radio" aria-checked="${!i}"><span class="rd"></span><span class="t"><b>${f}</b></span></div>`).join('')}</div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="savedl">Download</button></div>`))}],'ok');
  };
  const review=()=>{ const r=spec.result, cols=['Not mapped','1. Date','2. Details','3. Paid out','4. Paid in','5. Balance'];
    sheet(`<h2>Correct extracted transactions</h2><p class="sub">Edit values and recheck them locally before export. The source file stays unchanged. ${ts.excl?'<span class="chip-warn">2 source rows still unresolved</span>':''}</p>
      <details class="mf-disc"><summary>Map source columns</summary><div class="fields two" style="margin-top:8px">${[['Date *',1],['Description *',2],['Debit',3],['Credit',4],['Combined amount',0],['Balance',5]].map(f=>`<div class="fld"><label>${f[0]}</label><div class="input sel"><select>${cols.map((c,i)=>`<option ${i===f[1]?'selected':''}>${c}</option>`).join('')}</select></div></div>`).join('')}</div><p class="faint mf-hint">Use separate Debit and Credit columns or one Combined amount column. Each source column can map once. Re-reading clears unsaved row edits.</p><a class="link acc" id="mf-reread">Re-read &amp; recalculate</a> <span class="faint" id="mf-rmsg"></span></details>
      <div style="max-height:260px;overflow:auto;margin-top:10px">${r.rows.slice(1,4).map((row,i)=>`<div class="mf-txn"><b>Transaction ${i+2}</b><div class="fields two">${[['Date',row[1]],['Description',row[2]],['Debit',row[3]],['Credit',row[4]],['Balance',row[5]]].map(f=>`<div class="fld"><label>${f[0]}</label><div class="input"><input value="${esc(f[1])}" ${/Debit|Credit/.test(f[0])?'type="number" min="0" step="0.01"':''}></div></div>`).join('')}</div><a class="link red" data-mfrm>Remove transaction</a></div>`).join('')}
      ${ts.excl?`<div class="mf-txn"><b>Excluded source row 1 · still excluded</b><p class="faint" style="font-size:12.5px">Dates: 12/11/2026 13/11/2026 · Description: Card payment CAFE NERO</p><a class="link acc">Add corrected transaction</a> · <a class="link" data-mfnot>Confirm not a transaction</a></div>`:''}</div>
      <p class="faint mf-hint">Enter a debit or a credit for a transaction, not both. Enter a date or description for each transaction.</p><a class="link acc">Add transaction</a>
      <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="mf-recheck">Recheck and apply</button></div>`,true);
    $('#mf-recheck').onclick=async()=>{ $('#mf-recheck').textContent='Rechecking corrected transactions…'; await mfSleep(500); closeSheet(); toast('Corrections applied. Review the recalculated balance checks below.'); };
    $('#mf-reread').onclick=async()=>{ $('#mf-rmsg').textContent='Re-reading the selected file with these column choices…'; await mfSleep(500); $('#mf-rmsg').textContent='Column mapping updated. Review the recalculated rows before exporting.'; };
    $$('[data-mfnot]').forEach(a=>a.onclick=()=>{ a.textContent=a.textContent.startsWith('Undo')?'Confirm not a transaction':'Undo “not a transaction”'; a.parentNode.querySelector('b').textContent='Excluded source row 1 · '+(a.textContent.startsWith('Undo')?'reviewed':'still excluded'); });
    $$('[data-mfrm]').forEach(a=>a.onclick=()=>a.closest('.mf-txn').remove()); };
  const run=async()=>{ ts.stage='busy'; ts.pct=0; draw(); for(const p of [20,45,70,90,100]){ await mfSleep(240); ts.pct=p; if(st.spec===spec) draw(); } ts.stage='done'; if(st.spec===spec) draw(); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-mfpick]'))){ if(el.dataset.mfpick==='again'){ ts.stage=null; draw(); return; } return run(); }
    if((el=q('[data-mfdemo]'))){ const k=el.dataset.mfdemo;
      if(['type','pdf','rows'].includes(k)){ ts.stage='err'; ts.mfErr={type:'This file type is not supported. Choose a PDF, image, CSV, or TSV statement.',pdf:'Couldn’t read Statement-Nov-2026.pdf. Choose a readable PDF. If it is password-protected, unlock it first.',rows:'Couldn’t find transaction rows in Statement-Nov-2026.pdf. Choose a statement with readable rows.'}[k]; }
      else if(k==='excl') ts.excl=!ts.excl; else ts.rec=k; draw(); }
  };
  v.onchange=e=>{ const f=e.target.dataset.mff; if(f) ts.values[f]=e.target.value; };
  draw();
};

/* ── Password & passphrase generator ── */
BESPOKE.password=(spec,v,t)=>{
  const ts=tstate(spec); ts.tab=ts.tab||'Password';
  const draw=keep=>{
    ts.values.mode=ts.tab; const pw=ts.tab==='Password', bits=parseFloat(ts.bits)||0;
    const prev=document.activeElement&&document.activeElement.dataset.pf&&document.activeElement.type;
    setHtml(v,`<div class="tool" style="max-width:880px"><p class="lede">Create a random password or an easier-to-remember passphrase. Nothing is generated until you ask. <span class="chip-ok">Runs locally, no account needed.</span></p>${lockLine(t)}<div class="split mf-sp"><div class="card"><h2>Create a secret</h2><div class="ttabs" role="tablist" style="margin:0 0 16px">${['Password','Passphrase'].map(x=>`<button role="tab" aria-selected="${x===ts.tab}" data-pt="${x}">${x}</button>`).join('')}</div>
      ${pw?`<div class="fld"><label>Length</label><div style="display:flex;gap:12px;align-items:center"><input type="range" min="12" max="256" value="${ts.values.length}" data-pf="length" style="flex:1" aria-label="Length"><div class="input" style="width:80px"><input type="number" min="12" max="256" value="${ts.values.length}" data-pf="length" aria-label="Length in characters"></div></div><div class="help">Choose 12–256 characters. Lowercase, uppercase and digits are always included.</div></div>
        <div class="checkrow" role="checkbox" aria-checked="${!!ts.values.symbols}" data-sym style="padding-left:0;margin-top:8px"><span class="ck">${ico('check')}</span><span class="t">Include symbols<span>Adds common special characters such as ! @ # and %.</span></span></div>`
      :`<div class="fields two"><div class="fld"><label>Number of words</label><div class="input sel"><select data-pf="words">${spec.fields[3].options.map(o=>`<option ${o===ts.values.words?'selected':''}>${o}</option>`).join('')}</select></div></div><div class="fld"><label>Word separator</label><div class="input sel"><select data-pf="separator">${['Space','Period','Underscore'].map(o=>`<option ${o===ts.values.separator?'selected':''}>${o}</option>`).join('')}</select></div></div></div><p class="faint" style="font-size:12.5px;margin-top:10px">Uses the bundled EFF long wordlist (7,776 words). It works offline and never downloads a wordlist.</p>`}
      <div class="fld" style="margin-top:16px"><span class="lbl">Generated ${pw?'password':'passphrase'}</span><div class="pw">${ts.out?esc(ts.out):`<span class="faint" style="font:14px var(--font)">Generate to show your ${pw?'password':'passphrase'} here.</span>`}</div>${ts.out?`<div style="display:flex;gap:14px;margin-top:8px"><a class="link" data-pclear>Clear</a></div>`:''}</div></div>
      <div><div class="card"><h2>Strength</h2><div style="font:600 28px var(--display)">${plStrength(parseFloat(ts.bits))}</div><div class="bar"><i style="width:${Math.min(100,bits/110*100)}%;background:var(--chart)"></i></div><p class="faint" style="font-size:12.5px;margin-top:6px">${ts.bits?`About ${Math.round(parseFloat(ts.bits))} bits: how hard it is to guess.`:'How hard it is to guess.'} Use it in one place only.</p></div><div class="card"><h2>Private by default</h2><p class="muted" style="font-size:13px">Generated secrets are never saved to recents, favorites, bookmarks or telemetry. Leaving this screen clears them. Copy happens only when you press Copy. Clearing this screen does not clear your clipboard.</p></div></div></div></div>`);
    hydrate(v); if(keep&&prev){ const n=$(`[data-pf=length][type=${prev}]`,v); n&&n.focus(); }
    const btns=[]; if(ts.out) btns.push({l:pw?'Copy password':'Copy passphrase',fn:()=>{ ts.msg='Copied to clipboard. OfficeKit did not save it.'; toast('Copied to clipboard'); draw(); }});
    btns.push({l:pw?'Generate password':'Generate passphrase',p:1,fn:paidOr(t,t.n,gen)});
    ownBar(ts.msg||(ts.out?'Generated on this device. It has not been saved.':''),btns);
  };
  const gen=async()=>{ ts.msg='Generating locally…'; draw(); await mfSleep(150); try{ const r=spec.compute(coerce(spec,ts.values)); ts.out=r.items[0][1]; ts.bits=r.items[1]?r.items[1][1]:''; ts.msg=''; }catch(e){ toast(e.message); } if(st.spec===spec) draw(); };
  const changed=()=>{ if(ts.out){ ts.out=''; ts.bits=''; ts.msg='Settings changed. Generate again to use the selected options.'; } };
  v.onclick=e=>{ const tb=e.target.closest('[data-pt]'); if(tb){ ts.tab=tb.dataset.pt; ts.out=''; ts.bits=''; ts.msg=''; draw(); } else if(e.target.closest('[data-sym]')){ ts.values.symbols=!ts.values.symbols; changed(); draw(); } else if(e.target.closest('[data-pclear]')){ ts.out=''; ts.bits=''; ts.msg='Cleared from this screen. The clipboard is unchanged.'; draw(); } };
  v.onchange=v.oninput=e=>{ const f=e.target.dataset.pf; if(!f) return; ts.values[f]=e.target.type==='number'||e.target.type==='range'?Math.min(256,Math.max(12,+e.target.value||12)):e.target.value; if(e.type==='change'||e.target.type==='range'){ changed(); draw(true); } };
  /* Leaving the screen clears generated secrets. */
  ts.out=''; ts.bits=''; ts.msg='';
  draw();
};

/* ── Invoices: workspace start, documents, contacts, items, recurring, reports, settings and the editor ── */
const MF_KIND={invoice:['Invoice','INV-','Bill to','Due'],quote:['Quote','QUO-','Bill to','Valid until'],proforma:['Proforma invoice','PRO-','Bill to','Valid until'],receipt:['Receipt — cash sale','REC-','Received from','Paid on'],credit:['Credit note','CN-','For invoice','Issued'],po:['Purchase order','PO-','Supplier','Deliver by'],ps:['Packing slip','PS-','Customer','Ship date'],exp:['Expense report','EXP-','Submitted to','Period']};
const MF_KIND_OF={invoice_manager:'invoice',invoice_proforma:'proforma',invoice_receipt:'receipt',invoice_credit_note:'credit',invoice_purchase_order:'po',invoice_packing_slip:'ps',invoice_expense_report:'exp'};
const MF_INV=[['INV-0042','Invoice','Northwind Traders','12 Dec','11 Jan','$2,700.00','$2,700.00','chip-n','Issued'],['INV-0041','Invoice','Contoso Ltd','02 Dec','16 Dec','$1,250.00','$1,250.00','chip-warn','Overdue'],['INV-0040','Invoice','Fabrikam','28 Nov','28 Dec','$4,470.00','$2,000.00','chip-n','Partially paid'],['QUO-0007','Quote','Tailspin Toys','25 Nov','25 Dec','$980.00','—','chip-ok','Accepted'],['INV-0039','Invoice','Northwind Traders','14 Nov','14 Dec','$5,300.00','$0.00','chip-ok','Paid'],['—','Invoice','Contoso Ltd','—','—','$640.00','$640.00','chip-n','Draft'],['CN-0003','Credit note','Fabrikam','20 Nov','—','$120.00','—','chip-n','Credited'],['PO-0012','Purchase order','Paper & Co','18 Nov','02 Dec','$310.00','—','chip-n','Issued'],['INV-0036','Invoice','Wide World','01 Oct','31 Oct','$400.00','—','chip-n','Void']];
const MF_FILTER={All:()=>1,Drafts:r=>r[8]==='Draft',Unpaid:r=>['Issued','Overdue','Partially paid'].includes(r[8])&&r[1]==='Invoice',Overdue:r=>r[8]==='Overdue',Paid:r=>r[8]==='Paid',Quotes:r=>r[1]==='Quote',Credits:r=>r[1]==='Credit note',Purchasing:r=>r[1]==='Purchase order'};
BESPOKE.invoices=(spec,v,t)=>{
  if(spec.id==='invoice_amount_in_words'){ tstate(spec).generic=true; drawTool(spec,v,t); return; }
  const ts=tstate(spec), W=MF.inv||(MF.inv={ws:true,profile:true,backup:34,payments:[],issued:{}});
  ts.view=ts.view||(spec.id==='invoice_manager'?'home':'edit'); ts.tab=ts.tab||'Documents'; ts.kind=ts.kind||MF_KIND_OF[spec.id]||'invoice'; ts.filter=ts.filter||'All'; ts.q=ts.q||'';
  ts.lines=ts.lines||(ts.kind==='exp'?[['Train to Leeds','02 Dec','Travel',86.4],['Client lunch','03 Dec','Meals',42.0]]:ts.kind==='ps'?[['Oak desk',2,2],['Desk lamp',4,3]]:[['Website redesign',1,2400],['Hosting (12 months)',12,25]]);
  ts.client=ts.client??(ts.kind==='po'?'Paper & Co':ts.kind==='credit'?'INV-0042':'Northwind Traders'); ts.disc=ts.disc||'No discount'; ts.save=ts.save||'Draft saved · just now';
  const money=n=>'$'+(+n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const K=()=>MF_KIND[ts.kind], num=()=>W.issued[spec.id+ts.kind]||null;
  const head=()=>`<div class="mf-headrow"><div class="ttabs" role="tablist" style="margin:0;border:0;flex:1">${['Documents','Contacts','Items','Recurring','Reports'].map(x=>`<button role="tab" aria-selected="${ts.view==='home'&&x===ts.tab}" data-mfitab="${x}">${x}</button>`).join('')}<button role="tab" aria-selected="${ts.view==='settings'}" data-mfiset>Settings</button></div><div class="input sel mf-inl"><select aria-label="Business profile"><option>Harbour Studio</option><option>Harbour Studio (EU)</option></select></div></div>`;
  const draw=()=>mfKeepFocus(v,()=>{
    if(!W.ws){ v.innerHTML=`<div class="tool" style="max-width:720px">${lockLine(t)}<div class="card"><h2 style="font:600 19px var(--display);color:var(--ink)">Start invoicing</h2><p class="muted" style="font-size:13.5px">Invoices, clients and PDFs are kept in one folder on this Mac. Put it in iCloud Drive or Dropbox if you want a copy elsewhere.</p><ol class="mf-ol"><li>Pick a folder</li><li>Add your business name, currency and tax (1 minute)</li><li>Create your first invoice</li></ol><p style="margin-top:12px">${MF.desktop?'<a class="link acc" data-mfws>Choose a folder…</a> · <a class="link" data-mfrestore>Restore from a backup…</a>':'<span class="mf-bad">Folder access requires the OfficeKit desktop app.</span>'}</p>
      <div class="mf-sub" style="margin-top:14px">Workspaces on this Mac</div><div class="mf-unit"><span>Harbour Studio</span><span class="faint mono">~/Documents/Invoices</span><button class="row-act" data-mfws>Open</button><button class="row-act" data-mfws>Locate…</button></div></div>${mfDemo([['nodesk','Outside the desktop app'],['ws','Back to the workspace']])}</div>`; hydrate(v); ownBar('',[]); return; }
    if(!W.profile){ const s=ts.wiz||1; v.innerHTML=`<div class="tool" style="max-width:640px"><div class="card"><h2>${s===1?'Your business · step 1 of 2':'Invoice defaults · step 2 of 2'}</h2><div class="fields">${s===1?`<div class="fld"><label>Business name *</label><div class="input"><input value="Harbour Studio" maxlength="160"></div></div><div class="fld"><label>Business address</label><textarea class="ta" style="min-height:60px">12 Quay Street, Bristol BS1 4DJ</textarea></div><div class="fld"><label>Contact details</label><div class="input"><input value="hello@harbour.example"></div></div>`:`<div class="fields two"><div class="fld"><label>Currency</label><div class="input sel"><select><option>USD</option><option>GBP</option><option>EUR</option><option>INR</option></select></div></div><div class="fld"><label>Tax name (optional)</label><div class="input"><input placeholder="GST, VAT…" value="VAT"></div></div><div class="fld"><label>Tax rate</label><div class="input"><input type="number" value="20"><span class="unit">%</span></div></div><div class="fld"><label>Invoice design</label><div class="input sel"><select><option>Classic</option><option>Compact</option><option>Bold</option></select></div></div></div>`}</div></div></div>`; hydrate(v);
      ownBar('',s===1?[{l:'Cancel',fn:()=>{ W.profile=true; draw(); }},{l:'Continue',p:1,fn:()=>{ ts.wiz=2; draw(); }}]:[{l:'Back',fn:()=>{ ts.wiz=1; draw(); }},{l:'Finish',p:1,fn:()=>{ W.profile=true; ts.wiz=1; ts.msg='Business profile saved. Create your first invoice with New document.'; draw(); }}]); return; }
    if(ts.view==='settings') return drawSettings();
    if(ts.view==='home') return drawHome();
    drawEdit();
  });
  const drawHome=()=>{
    let body='', btns=[];
    if(ts.tab==='Documents'){
      const rows=MF_INV.filter(MF_FILTER[ts.filter]).filter(r=>!ts.q||r.join(' ').toLowerCase().includes(ts.q.toLowerCase()));
      body=`${W.backup!=null?`<div class="freeline" style="margin:0 0 12px">${ico('info')}<span>${W.backup?`Last backup was ${W.backup} days ago.`:'This workspace has not been backed up yet.'}</span><a class="link acc" data-mfbk>Back up now</a></div>`:''}
        <div class="dash" style="grid-template-columns:repeat(3,1fr)">${[['Outstanding','$8,420.00','Overdue: $1,250.00 · 1 invoice','var(--bad)'],['Paid in December','$5,300.00','Payments received this month'],['Drafts to review','1','Not issued yet']].map(x=>`<div class="tile"><h3>${x[0]}</h3><div class="big" style="font-size:24px">${x[1]}</div><div class="sub" style="${x[3]?'color:'+x[3]:''}">${x[2]}</div></div>`).join('')}</div>
        <div class="mf-headrow" style="margin-top:14px"><div class="mf-chips" style="margin:0">${Object.keys(MF_FILTER).map(c=>`<button aria-pressed="${c===ts.filter}" data-mfflt="${c}">${c}</button>`).join('')}</div><div class="input" style="margin-left:auto;width:220px"><input data-mfin="q" value="${esc(ts.q)}" placeholder="Number, client or amount" aria-label="Find documents"></div></div>
        <div class="card" style="padding:6px">${rows.length?`<table class="tb"><thead><tr><th>Number</th><th>Type</th><th>Client</th><th>Issued</th><th>Due</th><th class="r">Amount</th><th class="r">Balance</th><th>Status</th></tr></thead><tbody>${rows.map(r=>`<tr data-mfrow tabindex="0"><td class="mono">${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td><td>${r[4]}</td><td class="r">${r[5]}</td><td class="r">${r[6]}</td><td><span class="${r[7]}">${r[8]}</span></td></tr>`).join('')}</tbody></table>`:`<p class="faint mf-empty">${ts.q||ts.filter!=='All'?'No matching documents.':'No documents yet. New document starts one.'}</p>`}</div>`;
      btns=[{l:'New document ▾',p:1,kc:['⌘','N'],fn:paidOr(t,'Invoices',newMenu)}];
    } else if(ts.tab==='Contacts'||ts.tab==='Items'){
      const c=ts.tab==='Contacts', list=c?['Northwind Traders','Contoso Ltd','Fabrikam','Tailspin Toys','Paper & Co']:['Website redesign','Hosting (12 months)','Design hour','Oak desk'];
      body=`<div class="split mf-sp" style="grid-template-columns:260px minmax(0,1fr)"><div class="card" style="padding:8px"><div class="input" style="margin-bottom:8px"><input placeholder="${c?'Find a contact':'Find an item'}"></div>${list.map((n,i)=>`<button class="mf-li" aria-pressed="${!i}"><b>${n}</b><span>${c?(n==='Paper & Co'?'Supplier':'Client'):i===2?'hour · $95.00':'$'+(i?25:2400)+'.00'}</span></button>`).join('')}</div>
        <div class="card"><div class="fields two">${c?`<div class="fld"><label>Name</label><div class="input"><input value="Northwind Traders" maxlength="160"></div></div><div class="fld"><label>Email for invoices</label><div class="input"><input value="accounts@northwind.example"></div></div><div class="fld" style="grid-column:1/-1"><label>Address</label><textarea class="ta" style="min-height:56px">4 Mill Road, Leeds LS1 2AB</textarea></div><div class="fld"><label>Role</label><div class="input sel"><select><option>Client</option><option>Supplier</option><option>Client and supplier</option></select></div></div></div><details class="mf-disc"><summary>More details</summary><div class="fields two" style="margin-top:8px"><div class="fld"><label>Contact person</label><div class="input"><input value="Sam Okafor"></div></div><div class="fld"><label>Customer reference</label><div class="input"><input value="NW-118"></div></div><div class="fld"><label>Payment terms (days)</label><div class="input"><input type="number" min="0" max="3650" value="14"></div></div><div class="fld"><label>Tax</label><div class="input sel"><select><option>Profile default</option><option>No tax</option></select></div></div></div></details>`
          :`<div class="fld"><label>Name (only you see this)</label><div class="input"><input value="Website redesign"></div></div><div class="fld"><label>Printed on invoices</label><div class="input"><input value="Website redesign, 5 pages"></div></div><div class="fld"><label>Unit</label><div class="input"><input value="project"></div></div><div class="fld"><label>Rate</label><div class="input"><span class="pre">$</span><input type="number" value="2400"></div></div><div class="fld"><label>Default quantity</label><div class="input"><input type="number" value="1"></div></div><div class="fld"><label>Tax</label><div class="input sel"><select><option>Profile default</option><option>No tax</option></select></div></div></div>`}<p class="faint mf-hint">Changes save as you type</p></div></div>`;
      btns=[{l:c?'New contact':'New item',p:1,fn:()=>toast(c?'New contact added':'New item added')}];
    } else if(ts.tab==='Recurring'){
      const rec=W.recEmpty?[]:[['Northwind Traders','Hosting (12 months)','Every month','1 Jan 2027',W.paused?'Paused':''],['Contoso Ltd','Retainer','Every quarter','1 Feb 2027',''],['Fabrikam','Support plan','Every year','—','Ended']];
      body=rec.length?`<div class="card" style="padding:6px"><table class="tb"><thead><tr><th>Client</th><th>Invoice</th><th>Repeats</th><th>Next</th><th></th></tr></thead><tbody>${rec.map((r,i)=>`<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}${r[4]?` <span class="chip-n">${r[4]}</span>`:''}</td><td class="r">${r[4]==='Ended'?'':`<button class="row-act" data-mfpause>${r[4]==='Paused'?'Resume':'Pause'}</button>`}</td></tr>`).join('')}</tbody></table></div><p class="mf-hint"><a class="link acc" data-mfmissed>Create missed drafts (2 waiting)</a></p><p class="faint mf-hint">Drafts are saved on their dates; nothing is sent.</p>`:`<div class="card"><p class="faint mf-empty">No recurring invoices yet.</p></div>`;
      body+=mfDemo([['recempty','No recurring invoices']]);
    } else {
      body=`<div class="fields two" style="max-width:520px"><div class="fld"><label>Report period</label><div class="input sel"><select data-mfin="per">${['This month','This quarter','This year','Last year','Custom…'].map(o=>`<option ${o===(ts.per||'This quarter')?'selected':''}>${o}</option>`).join('')}</select></div></div><div class="fld"><label>Report currency</label><div class="input sel"><select><option>USD</option><option>GBP</option><option>EUR</option></select></div></div>${ts.per==='Custom…'?'<div class="fld"><label>From</label><div class="input"><input type="date" value="2026-10-01"></div></div><div class="fld"><label>To</label><div class="input"><input type="date" value="2026-12-31"></div></div>':''}</div>
        <div class="dash" style="grid-template-columns:repeat(4,1fr);margin-top:12px">${[['Invoiced','$14,720.00'],['Received','$7,300.00'],['Outstanding','$8,420.00'],['Overdue','$1,250.00']].map(x=>`<div class="tile"><h3>${x[0]}</h3><div class="big" style="font-size:22px">${x[1]}</div></div>`).join('')}</div>
        <div class="card" style="padding:6px;margin-top:12px"><table class="tb"><thead><tr><th>Client</th><th class="r">Invoiced</th><th class="r">Received</th><th class="r">Outstanding</th></tr></thead><tbody>${[['Northwind Traders','$8,000.00','$5,300.00','$2,700.00'],['Fabrikam','$4,470.00','$2,000.00','$2,470.00'],['Contoso Ltd','$2,250.00','$0.00','$1,250.00']].map(r=>`<tr>${r.map((c,i)=>`<td class="${i?'r':''}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
      btns=[{l:'Download CSV',p:1,ic:'download',fn:()=>toast('Saved invoices-report.csv to Downloads')}];
    }
    v.innerHTML=`<div class="tool" style="max-width:none">${head()}${lockLine(t)}${ts.msg?`<p class="mf-msg">${esc(ts.msg)}</p>`:''}${body}${ts.tab==='Documents'?mfDemo([['first','First run'],['wizard','Business profile wizard'],['nobk','Never backed up']]):''}<p class="faint" style="font-size:12px;margin-top:8px">Saved in the OfficeKit Invoices folder</p></div>`;
    hydrate(v); ownBar('',btns);
  };
  const SETS={'Business details':`<div class="fld"><label>Business name</label><div class="input"><input value="Harbour Studio" maxlength="160"></div></div><div class="fld"><label>Contact details</label><div class="input"><input value="hello@harbour.example"></div></div><div class="fld" style="grid-column:1/-1"><label>Business address</label><textarea class="ta" style="min-height:56px">12 Quay Street, Bristol BS1 4DJ</textarea></div>`,
    'Invoice design':`<div class="fld"><span class="lbl">Layout</span><div class="seg">${['Classic','Compact','Bold'].map((x,i)=>`<button aria-pressed="${!i}">${x}</button>`).join('')}</div></div><div class="fld"><span class="lbl">Logo</span><p style="font-size:13px"><a class="link acc">Add a logo…</a> · size S / M / L · placement Left / Centre / Right</p></div><div class="fld"><span class="lbl">Accent color</span><span class="mf-sw">${['#4f46e5','#0f766e','#b45309','#be123c','#334155'].map(c=>`<i style="background:${c}"></i>`).join('')}</span> <a class="link">Custom…</a></div><div class="fld"><label>Paper</label><div class="input sel"><select><option>A4</option><option>US Letter</option></select></div></div><div class="fld"><span class="lbl">Columns</span><p style="font-size:13px">Item · Qty · Unit · Rate · Date · Amount</p></div><div class="fld"><label>Footer</label><div class="input"><input value="Thank you for your business."></div></div><div class="fld" id="mf-aiw"><label>Amount in words</label><div class="input sel"><select>${['Off','Follow the currency','Million and billion','Lakh and crore'].map(o=>`<option>${o}</option>`).join('')}</select></div><div class="help">Prints the total in English words after the totals.</div></div><div class="fld"><a class="link">Save as a new design</a><div class="help">Up to 20 designs.</div></div>`,
    Taxes:`<div class="fld"><label>Name</label><div class="input"><input value="UK VAT"></div></div><div class="fld"><label>Prices</label><div class="input sel"><select><option>Tax is added on top</option><option>Prices include tax</option></select></div></div><div class="fld"><label>Label</label><div class="input"><input value="VAT"></div></div><div class="fld"><label>Rate</label><div class="input"><input type="number" value="20"><span class="unit">%</span></div></div><div class="fld"><label>Applies to</label><div class="input sel"><select><option>The net amount</option><option>Net plus earlier taxes</option></select></div></div><div class="fld"><label>Registration number</label><div class="input"><input value="GB 123 4567 89"></div></div><div class="fld"><a class="link">Default for new invoices</a> · <a class="link acc">New tax</a><div class="help">Up to 50 tax profiles, 6 rows each.</div></div>`,
    Currencies:`<div class="fld"><label>Default currency</label><div class="input sel"><select><option>USD</option><option>GBP</option></select></div></div><div class="fld"><label>Add a currency</label><div class="input sel"><select>${'USD EUR GBP JPY INR CAD AUD CHF AED SGD CNY KWD'.split(' ').map(c=>`<option>${c}</option>`).join('')}</select></div></div><div class="fld"><label>Symbol</label><div class="input"><input value="$"></div></div><div class="fld"><label>Decimal places</label><div class="input"><input type="number" min="0" max="8" value="2"></div></div><div class="fld"><label>Symbol placement</label><div class="input sel"><select><option>Before</option><option>After amount</option><option>Show code</option></select></div></div><div class="fld"><label>Grouping</label><div class="input sel"><select><option>1,234,567.89</option><option>12,34,567.89</option></select></div></div>`,
    Numbering:`<div class="fld" style="grid-column:1/-1"><b>Next invoice: INV-001</b></div><div class="fld"><label>Invoice prefix</label><div class="input"><input value="INV-"></div></div><div class="fld"><label>Quote prefix</label><div class="input"><input value="QUO-"></div></div><div class="fld"><label>Next number</label><div class="input"><input type="number" min="1" max="999999999" value="1"></div></div><div class="fld"><label>Digits</label><div class="input"><input type="number" min="1" max="9" value="3"></div></div><div class="fld"><label>Start again</label><div class="input sel"><select><option>Never</option><option>Every year</option></select></div></div><div class="fld"><span class="lbl">Other prefixes</span><p style="font-size:13px" class="mono">PRO- REC- CN- PO- PS- EXP-</p></div>`,
    'Payment details':`<div class="fld"><label>Label</label><div class="input"><input value="Bank transfer" maxlength="80"></div></div><div class="fld"><label>Kind</label><div class="input sel"><select>${['Bank transfer','Payment link','Local payment','QR','Cash / cheque','Custom'].map(o=>`<option>${o}</option>`).join('')}</select></div></div><div class="fld"><label>Account holder</label><div class="input"><input value="Harbour Studio Ltd"></div></div><div class="fld"><label>Bank name</label><div class="input"><input value="Example Bank"></div></div><div class="fld"><label>Account number</label><div class="input"><input value="12345678"></div></div><div class="fld"><label>SWIFT / BIC</label><div class="input"><input value="EXBKGB2L"></div></div><div class="fld"><label>Routing / sort / branch code</label><div class="input"><input value="20-00-00"></div></div><div class="fld"><label>Instructions</label><div class="input"><input value="Use the invoice number as the reference"></div></div><div class="fld"><span class="lbl">Print on invoices</span><span class="chip-ok">On</span><div class="help">Up to 20 methods.</div></div>`,
    'Workspace & backup':`<div class="fld" style="grid-column:1/-1"><div class="kv"><div class="row"><span>Folder</span><b class="mono">~/Documents/Invoices</b></div><div class="row"><span>Last backup</span><b>${W.backup==null?'Today':W.backup?W.backup+' days ago':'Never'}</b></div><div class="row"><span>Profiles</span><b>2</b></div></div><p class="mf-hint"><a class="link acc" data-mfbk>Back up now</a> · <a class="link" data-mfrestore>Restore…</a> · <a class="link" data-mfswitch>Switch workspace…</a> · <a class="link" data-mfreload>Reload from folder</a> · <a class="link">History</a></p></div>`};
  const drawSettings=()=>{ const s=ts.set||'Business details';
    v.innerHTML=`<div class="tool" style="max-width:none">${head()}<div class="split mf-sp" style="grid-template-columns:220px minmax(0,1fr)"><div class="card" style="padding:8px">${Object.keys(SETS).map(k=>`<button class="mf-li" aria-pressed="${k===s}" data-mfset="${k}"><b>${k}</b></button>`).join('')}</div><div class="card"><h2>${s}</h2><div class="fields two">${SETS[s]}</div><p class="faint mf-hint">Changes save as you go</p></div></div></div>`;
    hydrate(v); ownBar(ts.msg||'Changes save as you go',[]); if(ts.focusAiw){ ts.focusAiw=0; const e=$('#mf-aiw select',v); e&&e.focus(); } };
  const drawEdit=()=>{
    const k=K(), issued=num(), lock=!!issued, ps=ts.kind==='ps', exp=ts.kind==='exp', credit=ts.kind==='credit';
    const sub=ps?0:ts.lines.reduce((a,l)=>a+(exp?+l[3]:l[1]*l[2]),0), dv=+ts.dval||0, disc=ts.disc==='Percent'?sub*dv/100:ts.disc==='Fixed amount'?dv:0, discBad=disc<0||disc>sub, tax=exp||credit?0:Math.round((sub-disc)*0.2*100)/100, total=sub-disc+tax;
    const due={invoice:['Today','On receipt','In 7 days','In 14 days','In 30 days','On a date…'],quote:['In 30 days','In 14 days','On a date…'],proforma:['In 30 days','In 14 days','On a date…'],po:['In 14 days','In 7 days','In 30 days','On a date…']}[ts.kind];
    const party=credit?`<div class="fld"><label>For invoice</label><div class="input sel"><select ${lock?'disabled':''}><option>INV-0042 · Northwind Traders</option><option>INV-0040 · Fabrikam</option><option>Choose an issued invoice…</option></select></div><div class="help">Up to $2,700.00, the balance of INV-0042.</div></div>`
      :`<div class="fld"><label>${k[2]}</label><div class="input"><input data-mfin="client" data-sug="[&quot;Northwind Traders&quot;, &quot;Contoso Ltd&quot;, &quot;Fabrikam&quot;, &quot;Paper & Co&quot;]" value="${esc(ts.client)}" placeholder="Type a client name" ${lock?'disabled':''}></div>${!ts.client?`<div class="help mf-bad">${ts.kind==='po'?'Choose a supplier to save this draft.':'Choose who to bill to save this draft.'}</div>`:''}</div>`;
    const when=exp?`<div class="fld"><label>Period from</label><div class="input"><input type="date" value="2026-12-01"></div></div><div class="fld"><label>Period to</label><div class="input"><input type="date" value="2026-12-31"></div><div class="help">Up to 366 days.</div></div>`:due?`<div class="fld"><label>${k[3]}</label><div class="input sel"><select ${lock?'disabled':''}>${due.map((o,i)=>`<option ${i===(ts.kind==='invoice'?4:0)?'selected':''}>${o}</option>`).join('')}</select></div></div>`:`<div class="fld"><label>${k[3]}</label><div class="input"><input type="date" value="2026-12-18" ${lock?'disabled':''}></div></div>`;
    const extra=ts.kind==='receipt'?`<div class="fld"><label>Payment method</label><div class="input"><input maxlength="80" placeholder="Not stated"></div></div>`:credit?`<div class="fld" style="grid-column:1/-1"><label>Reason (printed)</label><div class="input"><input maxlength="280" placeholder="Returned goods, price correction…"></div></div>`:ps?`<div class="fld" style="grid-column:1/-1"><label>Ship to</label><textarea class="ta" style="min-height:52px" maxlength="500">4 Mill Road, Leeds LS1 2AB</textarea></div>`:'';
    const cols=ps?['Item','Ordered','In this box']:exp?['Description','Date','Category','Amount']:['Item','Details','Qty','Rate','Amount'];
    const line=(l,i)=>`<tr><td><div class="input" style="height:28px"><input data-il="${i}" data-k="0" value="${esc(l[0])}" placeholder="Type to search saved items" ${lock?'disabled':''}></div></td>${ps?`<td style="width:80px"><div class="input" style="height:28px"><input type="number" data-il="${i}" data-k="1" value="${l[1]}" ${lock?'disabled':''}></div></td><td style="width:90px"><div class="input" style="height:28px"><input type="number" data-il="${i}" data-k="2" value="${l[2]}" ${lock?'disabled':''}></div></td>`:exp?`<td style="width:80px">${esc(l[1])}</td><td style="width:90px"><div class="input" style="height:28px"><input maxlength="40" value="${esc(l[2])}" ${lock?'disabled':''}></div></td><td class="r">${money(l[3])}</td>`:`<td><div class="input" style="height:28px"><input placeholder="Optional" ${lock?'disabled':''}></div></td><td style="width:64px"><div class="input" style="height:28px"><input type="number" data-il="${i}" data-k="1" value="${l[1]}" ${lock?'disabled':''}></div></td><td style="width:96px"><div class="input" style="height:28px"><input type="number" data-il="${i}" data-k="2" value="${l[2]}" ${lock?'disabled':''}></div></td><td class="r">${money(l[1]*l[2])}</td>`}<td style="width:24px">${lock?'':`<button class="row-act" data-mfrml="${i}" aria-label="Remove line">×</button>`}</td></tr>`;
    const pays=W.payments.filter(p=>p.n===issued);
    const left=`<div class="card"><div class="mf-headrow" style="margin-bottom:10px"><div class="input sel mf-inl"><select data-mfin="kind" aria-label="Document type" ${lock?'disabled':''}>${Object.entries(MF_KIND).map(([id,x])=>`<option value="${id}" ${id===ts.kind?'selected':''}>${x[0]}</option>`).join('')}</select></div>${lock?`<span class="chip-ok">${issued} · Issued</span><button class="row-act" data-mfmore style="margin-left:auto">More ▾</button>`:'<span class="chip-n">Draft · numbered when issued</span>'}${spec.id==='invoice_manager'?`<a class="link" data-mfhome style="margin-left:${lock?'8px':'auto'}">All documents</a>`:''}</div>
      ${lock?`<p class="faint mf-hint" style="margin-top:0">Issued ${k[0].toLowerCase()}s can’t be edited; void and duplicate to change them.</p>`:''}
      <div class="fields two">${party}${when}${extra}</div>
      <table class="tb" style="margin-top:14px"><thead><tr>${cols.map((c,i)=>`<th class="${i>1&&!ps?'r':''}">${c}</th>`).join('')}<th></th></tr></thead><tbody>${ts.lines.map(line).join('')}</tbody></table>
      ${lock?'':`<div style="display:flex;gap:14px;margin-top:8px">${ps?'<a class="link acc" data-iadd>+ Line</a><a class="link">Copy lines from an invoice or purchase order…</a>':'<a class="link acc" data-iadd>+ Line</a>'}</div><p class="faint mf-hint">Type to search saved items. Tab moves across, Return adds a row, right-click a row for date, section and tax. Up to 200 lines.</p>`}
      ${ps?'':`${exp||lock?'':`<div class="fields two" style="margin-top:10px"><div class="fld"><label>Discount</label><div class="input sel"><select data-mfin="disc">${['No discount','Percent','Fixed amount'].map(o=>`<option ${o===ts.disc?'selected':''}>${o}</option>`).join('')}</select></div></div>${ts.disc!=='No discount'?`<div class="fld"><label>${ts.disc==='Percent'?'Percent':'Amount'}</label><div class="input"><input type="number" data-mfin="dval" value="${esc(ts.dval||'')}">${ts.disc==='Percent'?'<span class="unit">%</span>':''}</div>${discBad?'<div class="help mf-bad">Check the discount amount.</div>':''}</div>`:''}</div>`}
      <div class="kv" style="margin-top:12px">${[['Subtotal',money(sub)],...(disc&&!discBad?[['Discount','−'+money(disc)]]:[]),...(tax?[['VAT 20%',money(tax)]]:[]),[`Total USD`,money(discBad?sub+tax:total)]].map(x=>`<div class="row"><span>${x[0]}</span><b>${x[1]}</b></div>`).join('')}</div>`}
      ${exp?'<div class="checkrow" role="checkbox" aria-checked="false" data-mfreimb style="padding-left:0;margin-top:8px"><span class="ck">'+ico('check')+'</span><span class="t">Reimbursed</span></div>':''}
      ${lock?'':`<details class="mf-disc"><summary>Notes, terms &amp; payment details</summary><div class="fields two" style="margin-top:8px"><div class="fld"><label>Issue date</label><div class="input"><input type="date" value="2026-12-18"></div></div><div class="fld"><label>Tax</label><div class="input sel"><select><option>Client default</option><option>Profile default · UK VAT 20%</option><option>No tax</option></select></div></div><div class="fld"><label>Currency</label><div class="input sel"><select><option>USD</option><option>GBP</option></select></div></div><div class="fld"><label>Design</label><div class="input sel"><select><option>Profile default</option><option>Classic</option><option>Compact</option><option>Bold</option></select></div></div><div class="fld" style="grid-column:1/-1"><label>Notes</label><textarea class="ta" style="min-height:52px" maxlength="8000"></textarea></div><div class="fld" style="grid-column:1/-1"><label>Payment terms</label><div class="input"><input value="Payment within 30 days"></div></div></div><p class="faint mf-hint">Payment details come from Settings › Payment details.</p></details>`}
      ${pays.length?`<div class="mf-sub">Payments</div>${pays.map(p=>`<div class="mf-unit"><span>${p.amt}</span><span class="faint">${p.method} · 18 Dec 2026${p.rev?' · reversed':''}</span>${p.rev?'':'<button class="row-act" data-mfcorr>Correct…</button><button class="row-act" data-mfrcpt>Receipt</button>'}</div>`).join('')}`:''}</div>`;
    const prev=!ts.client||!ts.lines.length?`<div class="pg mf-pdfempty">The PDF preview appears here once the draft has a client and a line.</div>`:`<div class="pg" style="padding:28px;min-height:470px;font-size:12px;color:#1f2937"><div style="display:flex;justify-content:space-between"><b style="font-size:18px">${k[0].split(' —')[0]}</b><span>${issued||'Draft'}</span></div><p style="margin-top:14px;color:#666">${k[2]}</p><b>${esc(ts.client)}</b><table style="width:100%;margin-top:18px;border-collapse:collapse">${ts.lines.map(l=>`<tr><td style="padding:5px 0;border-bottom:1px solid #eee">${esc(l[0])}</td><td style="text-align:right">${ps?l[2]+' of '+l[1]:exp?esc(l[2]):l[1]+' × '+money(+l[2])}</td><td style="text-align:right">${ps?'':money(exp?l[3]:l[1]*l[2])}</td></tr>`).join('')}</table>${ps?'':`<p style="text-align:right;margin-top:14px">Total <b>${money(total)}</b></p>`}<p style="margin-top:30px;color:#666">Thank you for your business.</p></div>`;
    v.innerHTML=`<div class="tool" style="max-width:none">${lockLine(t)}${ts.recover?`<div class="freeline" style="margin:0 0 12px">${ico('info')}<span>Review a draft kept on this Mac. It has changes that were not saved to the folder.</span><a class="link acc" data-mfrecover>Use this draft</a></div>`:''}<div class="split mf-sp" style="grid-template-columns:minmax(0,1fr) minmax(0,1fr)">${left}<div class="wsurface" style="padding:22px;min-height:520px"><div class="faint" style="font-size:11.5px;margin-bottom:8px">${lock?'Issued copy · locked':ts.upd?'Updating…':'● Live'}</div>${prev}</div></div>${lock?'':mfDemo([['recover','A draft kept on this Mac'],['other','Changed in another window'],['fail','Saving fails']])}</div>`;
    hydrate(v);
    const pdfName=issued?`${issued}.pdf`:`${k[0].split(' —')[0].toLowerCase().replace(/ /g,'-')}-draft.pdf`;
    if(lock) ownBar(ts.msg||`${issued} issued.`,[{l:'Download PDF',fn:()=>toast(`Saved ${pdfName}`)},{l:'Email…',fn:()=>{ ts.msg=`${issued}.pdf is saved. Attach it to the email that just opened.`; drawEdit(); }},...(ts.kind==='invoice'&&paidOn(num())<3240?[{l:'Record payment',p:1,fn:recordPay}]:[])],'ok');
    else ownBar(ts.save,[{l:'Download PDF',fn:paidOr(t,'Invoices',()=>toast(`Saved ${pdfName}`))},{l:`Issue ${k[0].split(' —')[0].toLowerCase()}`,p:1,dis:!ts.client||discBad,fn:paidOr(t,'Invoices',()=>{ const n=k[1]+(ts.kind==='invoice'?'0043':'0001'); W.issued[spec.id+ts.kind]=n; ts.msg=`${n} issued.`; drawEdit(); })}]);
  };
  /* Once the $3,240.00 total is covered, Record payment leaves the bar. */
  const paidOn=n=>W.payments.filter(p=>p.n===n).reduce((t,p)=>t+(+p.a||0),0);
  const recordPay=()=>{ const n=num(); sheet(`<h2>Record a payment</h2><p class="sub">For ${n}.</p><div class="fields two"><div class="fld"><label>Amount</label><div class="input"><span class="pre">$</span><input id="mf-pa" type="number" value="3240.00"></div><div class="help" id="mf-pe"></div></div><div class="fld"><label>Date</label><div class="input"><input type="date" value="2026-12-18"></div></div><div class="fld"><label>Method</label><div class="input sel"><select id="mf-pm">${['Bank transfer','Card','Cash','Cheque','UPI','Other'].map(o=>`<option>${o}</option>`).join('')}</select></div></div><div class="fld"><label>Reference (optional)</label><div class="input"><input></div></div></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="mf-rp">Record $3,240.00</button></div>`);
    $('#mf-pa').oninput=e=>{ $('#mf-rp').textContent='Record '+money(+e.target.value||0); };
    $('#mf-rp').onclick=()=>{ const a=+$('#mf-pa').value; if(!(a>0)){ $('#mf-pe').textContent='Enter the amount received, like 250.00.'; return; } closeSheet(); W.payments.push({n,a,amt:money(a),method:$('#mf-pm')?$('#mf-pm').value:'Bank transfer'}); ts.msg=paidOn(n)>=3240?`${money(a)} recorded. ${n} is paid in full.`:`${money(a)} recorded.`; drawEdit(); }; };
  const newMenu=()=>{ const g=[['Sell',['invoice','quote','proforma','receipt','credit']],['Buy & ship',['po','ps']],['Spend',['exp']]];
    sheet(`<h2>New document</h2><div class="mf-menu" role="menu">${g.map(([h,ids])=>`<div class="mf-sub">${h}</div>${ids.map(id=>`<button role="menuitem" class="mf-li" data-mfnew="${id}"><b>${MF_KIND[id][0]}</b><span class="mono">${MF_KIND[id][1]}</span></button>`).join('')}`).join('')}</div><p class="faint mf-hint">↑ ↓ move · Return opens · Esc closes</p><div class="acts"><button class="btn" data-act="close">Cancel</button></div>`);
    const items=$$('#sheet [data-mfnew]'); items[0]&&items[0].focus();
    $('#sheet').onkeydown=e=>{ const i=items.indexOf(document.activeElement); if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus(); } };
    items.forEach(b=>b.onclick=()=>{ closeSheet(); $('#sheet').onkeydown=null; ts.kind=b.dataset.mfnew; ts.view='edit'; ts.msg=''; ts.lines=null; ts.client=null; tstate(spec); openTool(spec.id,true); }); };
  const moreMenu=()=>{ const n=num(), quote=ts.kind==='quote';
    const acts=[['Repeat monthly…','repeat'],['Credit note…','credit'],...(quote?[['Accept','x'],['Decline','x'],['Convert to invoice','conv']]:[['Deposit invoice…','x'],['Proforma invoice','x']]),...(ts.kind==='proforma'?[['Convert to invoice','conv']]:[]),['Create packing slip','ps'],['Duplicate','dup'],['Void…','void']];
    sheet(`<h2>${n}</h2><div class="mf-menu" role="menu">${acts.map(a=>`<button role="menuitem" class="mf-li" data-mfdo="${a[1]}"><b>${a[0]}</b></button>`).join('')}</div><div class="acts"><button class="btn" data-act="close">Close</button></div>`);
    $$('#sheet [data-mfdo]').forEach(b=>b.onclick=()=>{ const d=b.dataset.mfdo;
      if(d==='repeat'){ sheet(`<h2>Repeat this invoice</h2><div class="fields two"><div class="fld"><label>Frequency</label><div class="input sel"><select>${['Every week','Every month','Every quarter','Every year'].map((o,i)=>`<option ${i===1?'selected':''}>${o}</option>`).join('')}</select></div></div><div class="fld"><label>First repeat date</label><div class="input"><input type="date" value="2027-01-18"></div></div></div><p class="faint mf-hint">Drafts are saved on their dates; nothing is sent.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="close" id="mf-sch">Create schedule</button></div>`); $('#mf-sch').addEventListener('click',()=>toast('Schedule created · next draft 18 Jan 2027')); return; }
      if(d==='void'){ sheet(`<h2>Void ${n}?</h2><p class="sub">The number stays used.</p><div class="fld" style="margin-top:12px"><label>Reason (optional)</label><div class="input"><input maxlength="280"></div></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" data-act="close">Void</button></div>`); return; }
      closeSheet(); toast(d==='dup'?`Copy of ${n}. It saves as a new draft.`:d==='conv'?'Invoice drafted from the proforma invoice.':d==='credit'?'Credit note drafted for '+n:d==='ps'?'Packing slip drafted from '+n:'Done'); }); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-mfitab]'))){ ts.view='home'; ts.tab=el.dataset.mfitab; ts.msg=''; draw(); return; }
    if(q('[data-mfiset]')){ ts.view='settings'; ts.msg=''; draw(); return; }
    if((el=q('[data-mfset]'))){ ts.set=el.dataset.mfset; draw(); return; }
    if((el=q('[data-mfflt]'))){ ts.filter=el.dataset.mfflt; draw(); return; }
    if(q('[data-mfrow]')){ ts.view='edit'; ts.kind='invoice'; draw(); return; }
    if(q('[data-mfhome]')){ ts.view='home'; ts.msg=''; draw(); return; }
    if(q('[data-mfbk]')){ W.backup=null; ts.msg='Backup saved. Keep it somewhere other than this Mac.'; draw(); return; }
    if(q('[data-mfws]')){ W.ws=true; draw(); return; }
    if(q('[data-mfrestore]')){ sheet(`<h2>Restore from a backup</h2><p class="sub">The backup becomes a new workspace in a folder you choose. Existing workspaces are never changed. It includes profiles, clients, items, invoices, payments, logos and history.</p><div class="kv" style="margin-top:12px"><div class="row"><span>Backup file</span><b><a class="link acc">Choose…</a> Harbour-backup-2026-11.zip</b></div><div class="row"><span>Put the new workspace in</span><b><a class="link acc">Choose…</a> ~/Documents</b></div></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="close" id="mf-ro">Restore &amp; open</button></div>`); $('#mf-ro').addEventListener('click',()=>{ W.ws=true; W.backup=0; draw(); }); return; }
    if(q('[data-mfswitch]')){ W.ws=false; draw(); return; }
    if(q('[data-mfreload]')){ ts.msg='Reloaded the saved version from the folder.'; draw(); return; }
    if(q('[data-mfpause]')){ W.paused=!W.paused; draw(); return; }
    if(q('[data-mfmissed]')){ toast('2 drafts created from recurring invoices'); return; }
    if(q('[data-mfmore]')) return moreMenu();
    if(q('[data-mfcorr]')){ sheet(`<h2>Correct this payment</h2><div class="fld" style="margin-top:12px"><label>Why is it wrong?</label><div class="input"><input placeholder="Wrong amount, wrong invoice…"></div></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" id="mf-rev">Reverse this payment</button></div>`); $('#mf-rev').onclick=()=>{ closeSheet(); const p=W.payments.filter(x=>x.n===num()).pop(); if(p) p.rev=1; ts.msg='Payment reversed. Record the right amount if one was received.'; drawEdit(); }; return; }
    if(q('[data-mfrcpt]')){ toast('Receipt REC-0001 drafted from this payment'); return; }
    if(q('[data-mfrecover]')){ ts.recover=0; ts.save='Draft saved · just now'; draw(); return; }
    if((el=q('[data-mfrml]'))){ ts.lines.splice(+el.dataset.mfrml,1); draw(); return; }
    if(q('[data-iadd]')){ if(ts.lines.length<200) ts.lines.push(ts.kind==='exp'?['New expense','18 Dec','Other',0]:ts.kind==='ps'?['New item',1,1]:['New item',1,0]); draw(); return; }
    if((el=q('[data-mfreimb]'))){ el.setAttribute('aria-checked',el.getAttribute('aria-checked')!=='true'); return; }
    if((el=q('[data-mfdemo]'))){ const k=el.dataset.mfdemo; if(k==='first'){ W.ws=false; } else if(k==='nodesk'){ MF.desktop=false; draw(); MF.desktop=true; return; } else if(k==='ws') W.ws=true; else if(k==='wizard') W.profile=false; else if(k==='nobk') W.backup=0;
      else if(k==='recempty') W.recEmpty=!W.recEmpty; else if(k==='recover') ts.recover=1; else if(k==='other') ts.save='Changed in another window · <a class="link" data-mfreload>Reload</a>'; else if(k==='fail') ts.save='Not saved: the folder is not available. Your draft is kept on this Mac.'; draw(); }
  };
  v.oninput=v.onchange=e=>{ const T=e.target, i=T.dataset.il, k=T.dataset.mfin;
    if(k==='q'){ ts.q=T.value; draw(); return; }
    if(k==='per'){ ts.per=T.value; draw(); return; }
    if(k==='kind'){ ts.kind=T.value; ts.lines=null; ts.client=null; openTool(spec.id,true); return; }
    if(k==='disc'){ ts.disc=T.value; draw(); return; }
    if(k==='dval'){ ts.dval=T.value; } if(k==='client') ts.client=T.value;
    if(i!==undefined){ const kk=+T.dataset.k; ts.lines[i][kk]=kk?+T.value:T.value; }
    if(k||i!==undefined){ ts.save='Editing…'; ts.upd=1; clearTimeout(ts.tm); ts.tm=setTimeout(()=>{ ts.save='Draft saved · just now'; ts.upd=0; const a=document.activeElement, id=a&&a.dataset.il, kk=a&&a.dataset.k; draw(); if(id!==undefined){ const n=$(`[data-il="${id}"][data-k="${kk}"]`,v); n&&n.focus(); } },400); $('#status')&&($('#status').textContent='Saving…'); }
  };
  draw();
};
document.addEventListener('keydown',e=>{ if(e.metaKey&&e.key.toLowerCase()==='n'&&st.view==='tool'&&st.spec&&st.spec.id==='invoice_manager'&&!$('#sheet').classList.contains('on')){ const ts=tstate(st.spec); if(ts.view==='home'&&ts.tab==='Documents'&&MF.inv&&MF.inv.profile){ e.preventDefault(); e.stopPropagation(); ts.kind='invoice'; ts.view='edit'; ts.lines=null; ts.client=null; openTool('invoice_manager',true); } } },true);

/* ── Startup items: two sections, switches that apply at once, and the load states ── */
BESPOKE.startup=(spec,v,t)=>{
  const ts=tstate(spec);
  if(!ts.items) ts.items=[['Your login',[['Dropbox','Dropbox, Inc.',1],['Zoom updater','Zoom Video Communications',1],['Spotify helper','Spotify AB',0],['Old Backup Tool','Its program is missing',0,'broken']]],['All users · asks for your password',[['Google Updater','Google LLC',1,'admin'],['Logitech Options','Logitech Inc. · can’t be switched here',1,'locked']]]];
  const hue=s=>[...s].reduce((a,c)=>a+c.charCodeAt(0),0)%360;
  const draw=()=>{
    const S=ts.mfState, all=ts.items.flatMap(s=>s[1]), on=all.filter(i=>i[2]).length;
    const foot=`<p class="faint" style="font-size:12.5px">Apps that add themselves to Login Items are managed by macOS. ${MF.desktop&&S!=='nodesk'?'<a class="link" data-mfli>Open Login Items in System Settings</a>':'They are in System Settings › General › Login Items.'}</p>`;
    let body;
    if(S==='loading') body=`<p class="muted" style="font-size:13px">Reading startup items…</p>`;
    else if(S==='empty') body=`<div class="card"><b>No startup items were found.</b><p class="muted" style="font-size:13px;margin-top:4px">Nothing starts in the background when you log in, apart from macOS itself.</p></div>`;
    else if(S==='error') body=`<div class="card"><b>The startup items could not be read. Try again.</b></div>`;
    else body=`<p class="muted" style="font-size:13px;margin-bottom:12px">${all.length} items · ${on} on</p>${ts.items.map(([h,rows])=>`<div class="scard" style="max-width:none"><h2>${h}</h2>${rows.map(r=>{ const sw=r[3]!=='locked'&&r[3]!=='broken'&&S!=='nodesk'; return `<div class="srow ${sw?'swrow':''}" ${sw?`role="switch" aria-checked="${!!r[2]}" tabindex="0" data-su="${r[0]}"`:''} aria-label="${r[0]} starts at login"><span class="well" style="width:30px;height:30px;font:600 12px var(--font);color:oklch(55% .12 ${hue(r[0])})">${r[0][0]}</span><span class="t"><b>${r[0]}</b><span>${r[1]}</span></span>${r[3]==='broken'?'<span class="chip-warn">Broken</span>':''}${sw?'<span class="sw"></span>':`<span class="faint" style="font-size:12.5px">${r[2]?'On':'Off'}</span>`}</div>`; }).join('')}</div>`).join('')}`;
    v.innerHTML=`<div class="tool" style="max-width:780px"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}${body}${foot}${mfDemo([['loading','Loading'],['empty','Nothing found'],['error','Can’t read'],['nodesk','Outside the desktop app'],['deny','macOS refuses a switch'],['list','The list']])}</div>`;
    hydrate(v); ownBar(S==='error'?'Nothing was changed.':S==='nodesk'?'This needs the OfficeKit desktop app.':ts.msg||'Switch changes apply at once.',[]);
  };
  v.onclick=async e=>{ const q=s=>e.target.closest(s); let el;
    if((el=q('[data-mfdemo]'))){ const k=el.dataset.mfdemo; if(k==='deny'){ ts.deny=1; ts.mfState=null; toast('The next switch will be refused'); } else ts.mfState=k==='list'?null:k; ts.msg=''; draw(); return; }
    if(q('[data-mfli]')){ toast('Opening System Settings › General › Login Items'); return; }
    const r=q('[data-su]'); if(!r) return; if(!gate('Startup items','power',()=>openTool(t.id,true))) return;
    const it=ts.items.flatMap(s=>s[1]).find(i=>i[0]===r.dataset.su); it[2]=it[2]?0:1;
    if(it[3]==='admin'){ ts.msg='macOS asks for an administrator password…'; draw(); await mfSleep(500); }
    if(ts.deny){ ts.deny=0; it[2]=it[2]?0:1; ts.msg='macOS did not allow this change.'; } else ts.msg=`${it[0]} is ${it[2]?'on':'off'}.`; draw(); };
  draw();
};

/* ── Security check ── */
BESPOKE['mf-security']=(spec,v,t)=>{
  const ts=tstate(spec);
  const ITEMS=[['Firewall','Off','Incoming connections aren’t filtered.','Firewall'],['FileVault','On','The startup disk is encrypted.'],['Gatekeeper','On','Only apps from trusted developers open without a warning.'],['System Integrity Protection','On','Protected system files can’t be changed.'],['XProtect','Current','Malware definitions 5287, updated 3 days ago.'],['Automatic security updates','On','Security responses and system files install automatically.']];
  const draw=()=>{
    const S=ts.mfState; let body;
    if(S==='loading') body=`<div class="card"><b>Checking…</b><p class="muted" style="font-size:13px;margin-top:4px">Reading the protection settings on this Mac. Nothing goes over the network.</p></div>`;
    else if(S==='error') body=`<div class="card"><b>The security status could not be read. Try again.</b> <a class="link" data-mfagain>Check again</a></div>`;
    else { const items=ITEMS.map(x=>S==='other'?[x[0],'Unknown','Available on macOS only.']:S==='unknown'&&x[0]==='XProtect'?[x[0],'Unknown','XProtect status could not be read.']:x);
      const att=items.filter(x=>/Off|Out of date/.test(x[1])).length, unk=items.filter(x=>x[1]==='Unknown').length, onN=items.length-att-unk;
      body=`<div class="card"><div style="display:flex;align-items:baseline;gap:10px"><span style="font:600 30px var(--display);${att?'color:var(--warn)':''}">${onN} of 6</span><span class="muted">protections are on.${att?` ${att} needs attention.`:''}${unk?` ${unk} couldn’t be read.`:''}</span></div><p class="faint" style="font-size:12.5px">Checked just now · <a class="link" data-mfagain>Check again</a></p></div>
        <div class="scard" style="max-width:none;margin-top:12px"><h2>Protections</h2>${items.map(x=>`<div class="srow"><span class="t"><b>${x[0]}</b><span>${x[2]}</span></span><span class="${/On|Current/.test(x[1])?'chip-ok':x[1]==='Unknown'?'chip-n':'chip-warn'}">${x[1]}</span>${x[3]&&MF.desktop?`<button class="row-act" data-mfset="${x[3]}">Open Settings</button>`:''}</div>`).join('')}</div>`; }
    v.innerHTML=`<div class="tool" style="max-width:820px"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}${body}${mfDemo([['loading','Checking'],['unknown','One item unreadable'],['error','Can’t read'],['other','Not a Mac'],['list','The result']])}</div>`;
    hydrate(v); ownBar(S==='error'?'':'Read from this Mac · nothing sent',[]);
  };
  const again=async()=>{ ts.mfState='loading'; draw(); await mfSleep(600); ts.mfState=null; if(st.spec===spec) draw(); };
  v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
    if(q('[data-mfagain]')) return again();
    if((el=q('[data-mfset]'))){ toast(`Opening System Settings › ${el.dataset.mfset}`); return; }
    if((el=q('[data-mfdemo]'))){ ts.mfState=el.dataset.mfdemo==='list'?null:el.dataset.mfdemo; draw(); } };
  if(!ts.seen){ ts.seen=1; again(); } else draw();
};

/* Links in the bar's status line (Cancel, Undo, Reload) belong to the open screen: hand the click to it. */
document.addEventListener('click',e=>{ const a=e.target.closest('#abar #status [data-mfcancel],#abar #status [data-mfundo],#abar #status [data-mfreload]'); if(!a) return; const v=$('#v-tool'); if(v&&v.onclick) v.onclick(e); });

/* ── Wiring: the file tools, Restore from Trash and Security check use the screens above ── */
[['mf-inspect',['file_inspector','file_hash','file_type','file_info']],['mf-find',['find_files','file_age_finder','empty_file_finder','empty_folder_finder','symlink_inspector']],
 ['mf-compare',['file_compare']],['mf-zip',['archive_manager','zip_create','zip_extract','archive_inspector']],['mf-rename',['batch_rename']],['mf-split',['file_split_join']],
 ['mf-trash',['trash_restore']],['mf-security',['security_check']]].forEach(([c,ids])=>ids.forEach(id=>{ if(SPECS[id]) SPECS[id].custom=c; }));
/* Compare: Text tab copies changes as Patch or Markdown (in the app this select sits inside the ⓘ note). */
if(SPECS.folder_compare&&!SPECS.folder_compare.fields.some(f=>f.id==='copyAs')) SPECS.folder_compare.fields.push({id:'copyAs',label:'Copy changes as',type:'seg',options:['Patch','Markdown'],default:'Patch'});
/* Switching file tools while a long job runs is refused, as in the app. */
const mfOpen0=openTool;
openTool=function(id,re){ if(!re&&mfBusySwitch()&&st.spec&&id!==st.spec.id){ toast('Wait for this operation or cancel it before switching file tools.'); return; } return mfOpen0.apply(this,arguments); };

/* ── Inspect PDF: the tabs pick the report section; Copy report and a Remove metadata… link ── */
(()=>{
  const MAP={Document:[0,5],Pages:[1],Fonts:[2],Attachments:[3],Security:[4]};
  ['pdf_metadata_view','pdf_inspect'].forEach(id=>{ const s=SPECS[id]; if(!s||!s.result||!s.result.sections) return;
    const secs=[...s.result.sections]; if(secs.length===5) secs.push({h:'XMP metadata',items:[['','No XMP metadata packet.']]});
    if(secs[2]) secs[2]={...secs[2],items:[...secs[2].items,['','Only the first 500 fonts are listed.']]};
    s.compute=()=>{ const tab=tstate(s).tab||'Document'; return {...s.result,title:'PDF inspected',sections:secs.filter((x,i)=>(MAP[tab]||[0]).includes(i))}; };
  });
  tstate(SPECS.pdf_inspect||{id:'_'}).tab='Fonts';
  document.addEventListener('click',e=>{ const tb=e.target.closest('[data-ttab]'); if(!tb||!st.spec||!['pdf_metadata_view','pdf_inspect'].includes(st.spec.id)) return; const s=st.spec;
    setTimeout(()=>{ const ts=tstate(s); ts.tab=tb.dataset.ttab; if(ts.done){ ts.result=s.compute(); paintResult(s); } },0); },true);
  const paint0=paintResult;
  paintResult=function(spec){ const r=paint0.apply(this,arguments); if(spec&&['pdf_metadata_view','pdf_inspect'].includes(spec.id)&&tstate(spec).done){ const n=$('#tresult .rnote span'); if(n&&!n.querySelector('[data-tool]')) n.insertAdjacentHTML('beforeend',' <a class="link" data-tool="pdf_metadata_strip">Remove these details…</a>'); const c=$('#b-copy'); if(c&&!c.hidden) c.title='Copy report'; } return r; };
})();
