/* ── Hide personal details: the page is the control ──
   The file is on the stage as it will be shared: what is hidden is already black, exactly where and how the copy will
   have it. A click on a detail hides or shows it; dragging over a page, or selecting words, hides something the search
   missed. The panel says the same in words. One button saves the copy, and then the real copy is what is shown.
   HIDE.source reads and makes files: the engine (ui/wire/privacy.js), or in the fixture build only the sample's own
   (ui/look/hide-sample.js, which the shipped build leaves out, so there the page has no source until it is wired):
     review(file,signal) → {format,matches,pages,blocks,sheets,more}   page(file,n,edge) → image address
     make(file,{ids,extra,mode}) → {blob,name}   save(blob,name) → {state,name}   copy({blob,name}) */
const HIDE={source:null,accept:['.txt','.md','.csv','.pdf','.png','.jpg','.jpeg','.webp','.tif','.tiff','.bmp','.gif','.docx','.xlsx','.pptx'],
  file:null,rep:null,items:[],on:new Set(),own:[],how:'mask',stage:'start',err:'',busy:'',out:null,saved:null,seq:0,abort:null,undo:[],pics:new Map(),seen:null,first:false};
const HD_PIC=/\.(png|jpe?g|webp|tiff?|bmp|gif)$/i, HD_WORDS=/\.(txt|md|csv)$/i, HD_KEEP=24; // page pictures held at once
const HD_KINDS=[['People',['person']],['Addresses',['address']],['Email addresses',['email']],['Phone numbers',['phone']],['Bank and card numbers',['card','iban']],['ID numbers',['ssn','passport','tax_id']],['Dates',['dob','date']],['Online names',['username','ip_address']],['Organizations',['organization']]];
const HD_WHAT={person:'Name',address:'Address',email:'Email address',phone:'Phone number',card:'Card number',iban:'Bank account',ssn:'Social Security number',passport:'Passport number',tax_id:'Tax number',dob:'Date of birth',date:'Date',username:'Username',ip_address:'IP address',organization:'Organization'};
const hdHere=()=>st.view==='tool'&&st.spec&&st.spec.custom==='pii';
const hdPlural=(n,one,many=one+'s')=>`${n.toLocaleString()} ${n===1?one:many}`;

function hdForget(){
  HIDE.seq+=1; if(HIDE.abort) HIDE.abort.abort(); if(HIDE.seen) HIDE.seen.disconnect();
  for(const u of HIDE.pics.values()) if(/^blob:/.test(u)) URL.revokeObjectURL(u);
  Object.assign(HIDE,{file:null,rep:null,items:[],on:new Set(),own:[],stage:'start',err:'',busy:'',out:null,saved:null,abort:null,undo:[],pics:new Map(),seen:null});
}
function hdTake(file){
  hdForget();
  if(!file||!HIDE.accept.some(x=>String(file.name||'').toLowerCase().endsWith(x))) HIDE.err='OfficeKit can’t read this kind of file here. Use a PDF, Word, Excel or PowerPoint file, a picture or plain text.';
  else if(!Number.isSafeInteger(file.size)||file.size<=0) HIDE.err='This file is empty.';
  else if(file.size>64*1024*1024) HIDE.err='This file is over 64 MB. Choose a smaller one.';
  else HIDE.file=file;
}
/* One row per detail, however often the file says it. */
function hdRows(rep){
  const by=new Map();
  for(const m of rep.matches){ const key=m.type+'\n'+m.value; if(!by.has(key)) by.set(key,{type:m.type,value:m.value,hidden:m.hidden,hits:[]}); by.get(key).hits.push(m); }
  const rows=[...by.values()]; rows.forEach((r,i)=>{ r.i=i; r.maybe=!r.hits.some(m=>m.suggested); r.hits.forEach(m=>m.row=r); });
  return rows;
}
const hdOn=x=>x.own||HIDE.on.has(x.id);
const hdCount=()=>HIDE.on.size+HIDE.own.length;
/* Masked, a find keeps the hint the scan gave it. Words marked by hand are replaced whole in the copy, masked or blacked
   out (the scan knows no part of them that is safe to keep), so the page says so; a marked part of a page is covered. */
const hdSaid=x=>x.own?(x.value?'[REDACTED]':''):x.hidden;
/* What the copy will read in that place. */
const hdLeft=(x,text)=>HIDE.how==='redact'?(text?'[REDACTED]':''):hdSaid(x);

/* ── the file on the stage ── */
const hdTip=x=>x.own?'You hid this. Click to show it.':`${HD_WHAT[x.type]||'Detail'}. Click to ${hdOn(x)?'show':'hide'} it.`;
const hdSay=x=>x.own?'Hidden by you':`${HD_WHAT[x.type]||'Detail'}, ${x.value}`;
function hdMarks(p){
  const pg=HIDE.rep.pages[p-1], pad=(/pdf/i.test(HIDE.rep.format)?1.5:2), px=pad/pg.width, py=pad/pg.height, here=[...HIDE.rep.matches,...HIDE.own].filter(x=>x.page===p);
  return here.map((x,i)=>{ const g=x.own?0:1, x0=Math.max(0,x.box[0]-px*g), y0=Math.max(0,x.box[1]-py*g), x1=Math.min(1,x.box[2]+px*g), y1=Math.min(1,x.box[3]+py*g), said=hdLeft(x,false), at=n=>(n*100).toFixed(3)+'%';
    return `<button type="button" class="hd-m" data-hd="${esc(x.id)}" aria-pressed="${!!hdOn(x)}" aria-label="${esc(hdSay(x))}" title="${esc(hdTip(x))}" style="left:${at(x0)};top:${at(y0)};width:${at(x1-x0)};height:${at(y1-y0)};--n:${Math.max(1,[...said].length)};--i:${i}"><span>${esc(said)}</span></button>`; }).join('');
}
function hdWords(b){
  const cp=[...b.text], hits=[...(HIDE.rep.in.get(b.id)||[]),...HIDE.own.filter(x=>x.block===b.id)].sort((a,c)=>a.start-c.start); let at=0, out='';
  const plain=(s,e)=>e>s?`<span data-s="${s}">${esc(cp.slice(s,e).join(''))}</span>`:'';
  hits.forEach((x,i)=>{ out+=plain(at,x.start)+`<span class="hd-t" role="button" tabindex="0" data-hd="${esc(x.id)}" data-s="${x.start}" data-e="${x.end}" aria-pressed="${!!hdOn(x)}" aria-label="${esc(hdSay(x))}" title="${esc(hdTip(x))}" style="--i:${i}">${esc(hdOn(x)?hdLeft(x,true):cp.slice(x.start,x.end).join(''))}</span>`; at=x.end; });
  return out+plain(at,cp.length);
}
const hdBlock=(b,tag='p')=>`<${tag} data-hb="${esc(b.id)}">${hdWords(b)}</${tag}>`;
const hdCol=n=>{ let s=''; for(n+=1;n>0;n=Math.floor((n-1)/26)) s=String.fromCharCode(65+(n-1)%26)+s; return s; };
function hdSheets(){
  const at=HIDE.rep.byId, used=new Set();
  const html=HIDE.rep.sheets.filter(s=>s.rows.length).map(s=>{ const wide=Math.max(...s.rows.map(r=>r.cells.length));
    return `<section class="hd-paper hd-sheet"><h3>${esc(s.name)}</h3><div class="hd-grid"><table><thead><tr><th></th>${Array.from({length:wide},(_,i)=>`<th scope="col">${hdCol(i)}</th>`).join('')}</tr></thead><tbody>${s.rows.map(r=>`<tr><th scope="row">${r.row}</th>${Array.from({length:wide},(_,i)=>{ const c=r.cells[i], b=c&&c.block&&at.get(c.block); if(b){ used.add(b.id); return `<td data-hb="${esc(b.id)}">${hdWords(b)}</td>`; } return `<td>${c&&c.text?esc(c.text):''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></section>`; }).join('');
  const rest=HIDE.rep.blocks.filter(b=>!used.has(b.id)&&(HIDE.rep.in.has(b.id)));
  return html+(rest.length?`<section class="hd-paper"><h3>Also in this file</h3>${rest.map(b=>hdBlock(b)).join('')}</section>`:'');
}
function hdFile(){
  const r=HIDE.rep;
  if(r.pages) return r.pages.map((p,i)=>`<figure class="hd-pg" data-p="${i+1}" style="aspect-ratio:${p.width}/${p.height}"><img alt="${r.pages.length>1?`Page ${i+1}`:esc(HIDE.file.name)}" draggable="false">${HIDE.stage==='saved'?'':hdMarks(i+1)}</figure>${r.pages.length>1?`<figcaption>${i+1} of ${r.pages.length}</figcaption>`:''}`).map(x=>`<div class="hd-leaf">${x}</div>`).join('');
  if(!r.blocks.length) return '<section class="hd-paper"><p class="faint">There are no words in this file.</p></section>';
  if(r.sheets&&r.sheets.some(s=>s.rows.length)) return hdSheets();
  const groups=[]; for(const b of r.blocks){ const g=groups[groups.length-1]; if(g&&g[0]===b.where) g[1].push(b); else groups.push([b.where,[b]]); }
  return groups.map(([where,bs])=>`<section class="hd-paper${/csv/i.test(r.format)?' mono':''}">${where==='Text'?'':`<h3>${esc(where)}</h3>`}${bs.map(b=>hdBlock(b,'p')).join('')}</section>`).join('');
}
/* Pages come in as they are scrolled to, as sharp as they are shown; the ones far behind are let go. */
function hdPictures(){
  if(HIDE.seen) HIDE.seen.disconnect(); if(!HIDE.rep||!HIDE.rep.pages) return;
  const file=HIDE.stage==='saved'?HIDE.out.file:HIDE.file, tag=HIDE.stage==='saved'?'copy':'own', seq=HIDE.seq, near=new Set(), wait=[]; let busy=false;
  const put=(fig,url)=>{ const im=$('img',fig); im.onload=()=>fig.classList.add('in'); im.src=url; };
  const next=async()=>{ if(busy) return; const fig=wait.shift(); if(!fig) return; if(!near.has(fig)||!fig.isConnected) return next(); busy=true;
    const n=+fig.dataset.p, key=tag+n, r=fig.getBoundingClientRect();
    try{ let url=HIDE.pics.get(key); if(!url) url=await HIDE.source.page(file,n,Math.round(Math.max(160,Math.min(2400,Math.max(r.width,r.height)*(devicePixelRatio||1)))));
      if(seq!==HIDE.seq){ if(/^blob:/.test(url)) URL.revokeObjectURL(url); return; }
      HIDE.pics.delete(key); HIDE.pics.set(key,url); if(fig.isConnected) put(fig,url);
      for(const [k,u] of HIDE.pics){ if(HIDE.pics.size<=HD_KEEP) break; const f=k.startsWith(tag)&&$(`#v-tool .hd-pg[data-p="${k.slice(tag.length)}"]`); if(f&&near.has(f)) continue;
        HIDE.pics.delete(k); if(/^blob:/.test(u)) URL.revokeObjectURL(u); if(f){ f.classList.remove('in'); $('img',f).removeAttribute('src'); } } }
    catch(_){ if(fig.isConnected) fig.classList.add('miss'); }
    busy=false; next(); };
  HIDE.seen=new IntersectionObserver(es=>{ for(const e of es){ if(e.isIntersecting){ near.add(e.target); if(!e.target.classList.contains('in')) wait.push(e.target); } else near.delete(e.target); } next(); },{root:$('#scroll'),rootMargin:'900px 0px'});
  $$('#v-tool .hd-pg').forEach(f=>HIDE.seen.observe(f));
}

/* ── the panel ── */
const hdOwnWhere=x=>x.page&&HIDE.rep.pages.length>1?`Page ${x.page}`:'Show';
const hdPlace=r=>r.hits.length>1?hdPlural(r.hits.length,'place'):HIDE.rep.pages&&HIDE.rep.pages.length>1?`Page ${r.hits[0].page}`:'Find';
function hdRowSync(n,r){
  const on=r.hits.filter(hdOn).length, all=r.hits.length, b=$('.hd-i',n); b.setAttribute('aria-checked',on===all?'true':on?'mixed':'false');
  const s=$('.hd-v',n), text=on?(HIDE.how==='redact'?(HIDE.rep.pages?'Blacked out':'[REDACTED]'):r.hidden):'Stays visible'; s.classList.toggle('no',!on); s.textContent=text; $('.hd-some',n).textContent=on&&on<all?`${on} of ${all} places`:'';
}
const hdRow=r=>`<div class="hd-row" data-hr="${r.i}"><button type="button" class="hd-i" role="checkbox" aria-checked="true"><span class="ck">${ico('check')}</span><span class="t"><b>${esc(r.value)}</b><span><i class="hd-v"></i> <em class="hd-some"></em></span></span></button><button type="button" class="hd-go" aria-label="Go to ${esc(r.value)}">${esc(hdPlace(r))}</button></div>`;
const hdGroup=(name,rows,note='')=>`<section class="hd-g" data-hg="${esc(rows.map(r=>r.i).join())}"><h3>${esc(name)}${rows.length>1?'<button type="button" class="link" data-hgall></button>':''}</h3>${note?`<p>${note}</p>`:''}${rows.map(hdRow).join('')}</section>`;
const hdOwnHTML=()=>HIDE.own.length?`<section class="hd-g"><h3>Hidden by you</h3>${HIDE.own.map(x=>`<div class="hd-row" data-ho="${esc(x.id)}"><span class="hd-i still"><span class="t"><b>${esc(x.value||'Part of the page')}</b></span></span><button type="button" class="hd-go" aria-label="Go to it">${hdOwnWhere(x)}</button><button type="button" class="hd-x" aria-label="Show it again" title="Show it again">${ico('x')}</button></div>`).join('')}</section>`:'';
function hdSide(){
  if(HIDE.stage==='saved'){ const s=HIDE.saved||{}, pic=HIDE.out.blob.type.startsWith('image/');
    return `<div class="hd-done"><span class="ok">${ico('check')}</span><h2 tabindex="-1">${s.state==='saved'?'Copy saved':'Copy ready'}</h2><p><b>${esc(s.name||HIDE.out.name)}</b></p><p>${hdPlural(hdCount(),'detail')} hidden. This is the copy itself; what is black is gone from it and can’t be brought back. Your original has not changed.</p>
      <p class="hd-links"><a class="link" data-hdo="back">Change what is hidden</a>${pic&&HIDE.source.edit?'<a class="link" data-hdo="edit">Open it in the Image editor</a>':''}<a class="link" data-hdo="another">Hide details in another file</a></p></div>`; }
  const top=`<header><h2 title="${esc(HIDE.file.name)}">${esc(HIDE.file.name)}</h2><a class="link" data-hdo="another">Another file</a></header>`;
  if(HIDE.stage==='scan'||HIDE.busy) return top+'<div class="fi-loading"></div>';
  const rows=HIDE.items, sure=rows.filter(r=>!r.maybe), maybe=rows.filter(r=>r.maybe);
  return `${top}<div class="hd-sum" aria-live="polite"><b></b><button type="button" class="link" data-hdo="look"></button></div>
    <div class="hd-ways"><div class="seg" role="group" aria-label="How to hide">${[['mask','Keep a hint'],['redact','Black out']].map(([k,l])=>`<button type="button" aria-pressed="${HIDE.how===k}" data-hhow="${k}">${l}</button>`).join('')}</div><p class="hd-how"></p></div>
    <div class="hd-own">${hdOwnHTML()}</div>
    ${HD_KINDS.map(([name,types])=>[name,sure.filter(r=>types.includes(r.type))]).filter(([,l])=>l.length).map(([n,l])=>hdGroup(n,l)).join('')}
    ${maybe.length?hdGroup('Have a look at these',maybe,'They could be private, or not. Click the ones to hide.').replace('hd-g','hd-g look'):''}
    <p class="hd-tail">The search can miss things, so read the page once. ${HIDE.rep.pages?`Drag over anything ${rows.length?'else ':''}you want to hide.`:`Select any ${rows.length?'other ':''}words to hide them.`}${HIDE.rep.more?' Only the start of this long file is shown here; all of it was searched.':''}${HIDE.rep.skipped?' Names in columns were not searched in a file this large.':''}</p>`;
}
/* Everything that follows from what is hidden, in place: nothing is drawn again, so focus and scroll stay. */
function hdSync(){
  if(!hdHere()||HIDE.stage!=='review'||HIDE.busy) return; const v=$('#v-tool'), by=new Map([...HIDE.rep.matches,...HIDE.own].map(x=>[x.id,x]));
  $$('.hd-m,.hd-t',v).forEach(n=>{ const x=by.get(n.dataset.hd); if(!x) return; const on=!!hdOn(x); n.setAttribute('aria-pressed',on); n.title=hdTip(x);
    if(n.matches('.hd-m')){ const said=hdLeft(x,false); $('span',n).textContent=said; n.style.setProperty('--n',Math.max(1,[...said].length)); }
    else { const text=on?hdLeft(x,true):[...HIDE.rep.byId.get(x.block).text].slice(x.start,x.end).join(''); if(n.textContent!==text) n.textContent=text; } });
  $$('.hd-row[data-hr]',v).forEach(n=>hdRowSync(n,HIDE.items[+n.dataset.hr]));
  $$('[data-hgall]',v).forEach(b=>{ const all=b.closest('.hd-g').dataset.hg.split(',').every(i=>HIDE.items[+i].hits.every(hdOn)); b.textContent=all?'Show all':'Hide all'; });
  const n=hdCount(), left=HIDE.items.filter(r=>r.maybe&&!r.hits.some(hdOn)).length, sum=$('.hd-sum',v), eg=[...HIDE.rep.matches].find(x=>hdOn(x)&&['card','phone','email'].includes(x.type))||HIDE.rep.matches.find(hdOn);
  $('b',sum).textContent=n?`${hdPlural(n,'detail')} hidden`:HIDE.items.length?'Nothing hidden yet':'Nothing personal was found'; $('.hd-ways',v).hidden=!n&&!HIDE.items.length; $('.link',sum).textContent=left?`${left} more to look at`:'';
  $('.hd-how',v).textContent=HIDE.how==='redact'?'Nothing of it can be read in the copy.':eg?`A little stays, so people can tell which one it is: ${eg.hidden}`:'A little stays, so people can tell which one it is.';
  $$('[data-hhow]',v).forEach(b=>b.setAttribute('aria-pressed',b.dataset.hhow===HIDE.how));
  hdBar();
}
function hdBar(){
  if(!hdHere()) return; const t=BYID[st.spec.id];
  if(HIDE.stage==='start') return HIDE.file&&!unlocked()?ownBar('Your file has not been read yet.',[{l:'Find personal details',p:1,fn:paidOr(t,t.n,hdScan)}]):HIDE.file&&HIDE.err?ownBar('',[{l:'Try again',p:1,fn:hdScan}]):noBar();
  if(HIDE.stage==='scan') return ownBar(`<span class="spin"></span>Looking for personal details…`,[{l:'Stop',fn:()=>{ hdForget(); hdDraw(); }}]);
  if(HIDE.busy) return ownBar(`<span class="spin"></span>${esc(HIDE.busy)}`,[]);
  const kind=HD_PIC.test(HIDE.file.name)?'Copy picture':HD_WORDS.test(HIDE.file.name)?'Copy text':'';
  if(HIDE.stage==='saved') return ownBar(esc(HIDE.note||'Your original stays as it is.'),[kind&&{l:kind,fn:hdCopy},HIDE.saved&&HIDE.saved.state==='saved'&&HIDE.source.reveal?{l:'Show in Finder',p:1,fn:()=>HIDE.source.reveal()}:{l:'Save the copy',p:1,fn:hdSave}].filter(Boolean),'ok');
  const n=hdCount(); ownBar(HIDE.err?esc(HIDE.err):HIDE.note?esc(HIDE.note):n||!HIDE.items.length?'Your original stays as it is.':'Hide at least one detail to make a copy.',[kind&&{l:kind,dis:!n,fn:paidOr(t,t.n,hdCopy)},{l:'Save the copy',p:1,dis:!n,fn:paidOr(t,t.n,hdSave)}].filter(Boolean),HIDE.err?'bad':'');
}

/* ── doing ── */
const hdChanged=fn=>{ HIDE.undo.push({on:[...HIDE.on],own:[...HIDE.own]}); if(HIDE.undo.length>200) HIDE.undo.shift(); HIDE.first=false; HIDE.err=HIDE.note=''; fn(); };
function hdRedraw(){ const v=$('#v-tool'); $('.hd-own',v).innerHTML=hdOwnHTML();
  if(HIDE.rep.pages) $$('.hd-pg',v).forEach(f=>{ $$('.hd-m',f).forEach(m=>m.remove()); f.insertAdjacentHTML('beforeend',hdMarks(+f.dataset.p)); });
  else $$('[data-hb]',v).forEach(n=>{ const b=HIDE.rep.byId.get(n.dataset.hb); n.innerHTML=hdWords(b); }); hdSync(); }
function hdFlip(id){ const own=HIDE.own.findIndex(x=>x.id===id);
  if(own>=0){ hdChanged(()=>HIDE.own.splice(own,1)); hdRedraw(); return; }
  hdChanged(()=>HIDE.on.has(id)?HIDE.on.delete(id):HIDE.on.add(id)); hdSync(); }
const hdSet=(rows,on)=>{ hdChanged(()=>rows.forEach(r=>r.hits.forEach(m=>on?HIDE.on.add(m.id):HIDE.on.delete(m.id)))); hdSync(); };
let hdNo=0;
function hdAdd(list){ if(!list.length) return; hdChanged(()=>HIDE.own.push(...list.slice(0,500-HIDE.own.length).map(x=>({...x,id:`own${++hdNo}`,own:true})))); hdRedraw(); }
/* The words selected in each part of the text, but not what is hidden already: a find inside is hidden as itself. */
function hdSelected(){
  const sel=getSelection(); if(!sel||sel.isCollapsed||!sel.rangeCount) return; const range=sel.getRangeAt(0), doc=$('#v-tool .hd-doc'); if(!doc||!range.intersectsNode(doc)) return;
  const len=s=>[...s].length, list=[], turn=[], done=new Set();
  for(const n of $$('[data-hb]',doc)){ if(done.has(n.dataset.hb)||!range.intersectsNode(n)) continue; const b=HIDE.rep.byId.get(n.dataset.hb), cp=[...b.text]; let s=null, e=null;
    for(const k of n.children){ if(!range.intersectsNode(k)||!k.firstChild) continue; const from=+k.dataset.s, to=k.dataset.e?+k.dataset.e:from+len(k.textContent);
      const a=!k.dataset.e&&range.startContainer===k.firstChild?from+len(k.textContent.slice(0,range.startOffset)):from, z=!k.dataset.e&&range.endContainer===k.firstChild?from+len(k.textContent.slice(0,range.endOffset)):to;
      if(z>a){ s=s===null?a:Math.min(s,a); e=e===null?z:Math.max(e,z); } }
    if(s===null) continue; done.add(b.id); let at=s;
    const taken=[...(HIDE.rep.in.get(b.id)||[]),...HIDE.own.filter(x=>x.block===b.id)].filter(x=>x.start<e&&x.end>s).sort((x,y)=>x.start-y.start);
    const piece=(p,q)=>{ while(p<q&&/\s/.test(cp[p])) p++; while(q>p&&/\s/.test(cp[q-1])) q--; if(q>p&&/[\p{L}\p{N}]/u.test(cp.slice(p,q).join(''))) list.push({block:b.id,start:p,end:q,value:cp.slice(p,q).join('')}); };
    for(const x of taken){ piece(at,x.start); at=Math.max(at,x.end); if(!x.own&&!HIDE.on.has(x.id)) turn.push(x.id); } piece(at,e); }
  sel.removeAllRanges(); if(!list.length&&!turn.length) return;
  hdChanged(()=>{ turn.forEach(id=>HIDE.on.add(id)); HIDE.own.push(...list.slice(0,500-HIDE.own.length).map(x=>({...x,id:`own${++hdNo}`,own:true}))); }); hdRedraw();
}
/* Go to a detail; pressing again goes to its next place. */
function hdGo(ids){ const all=ids.flatMap(id=>$$(`#v-tool .hd-doc [data-hd="${CSS.escape(id)}"]`)); if(!all.length) return; const k=ids.join(); HIDE.goAt=HIDE.goKey===k?(HIDE.goAt+1)%all.length:0; HIDE.goKey=k;
  const n=all[HIDE.goAt]; n.scrollIntoView({block:'center',inline:'center',behavior:RM.matches?'auto':'smooth'}); $$('.hd-doc .here').forEach(x=>x.classList.remove('here')); void n.offsetWidth; n.classList.add('here'); setTimeout(()=>n.classList.remove('here'),1600); }
async function hdScan(){
  const file=HIDE.file; if(!file||HIDE.stage==='scan') return; const seq=++HIDE.seq, stop=HIDE.abort=new AbortController(); HIDE.stage='scan'; HIDE.err=HIDE.note=''; hdDraw();
  try{ const rep=await HIDE.source.review(file,stop.signal); if(seq!==HIDE.seq) return;
    rep.in=new Map(); rep.byId=new Map((rep.blocks||[]).map(b=>[b.id,b])); for(const m of rep.matches) if(m.block){ if(!rep.in.has(m.block)) rep.in.set(m.block,[]); rep.in.get(m.block).push(m); }
    Object.assign(HIDE,{rep,items:hdRows(rep),on:new Set(rep.matches.filter(m=>m.suggested).map(m=>m.id)),own:[],undo:[],stage:'review',first:true}); hdDraw(); }
  catch(e){ if(seq!==HIDE.seq) return; HIDE.stage='start'; HIDE.err=(e&&e.message)||'This file could not be read.'; hdDraw(); }
}
/* The copy for what is hidden now; made once, however often it is saved or copied. */
async function hdMake(){
  const own=HIDE.own.map(x=>x.page?{page:x.page,box:x.box}:{block:x.block,start:x.start,end:x.end}), ids=HIDE.rep.matches.filter(m=>HIDE.on.has(m.id)).map(m=>m.id), key=JSON.stringify([HIDE.how,ids,own]);
  if(HIDE.out&&HIDE.out.key===key) return HIDE.out;
  const seq=HIDE.seq; HIDE.busy='Making the copy…'; hdPanel();
  try{ const made=await HIDE.source.make(HIDE.file,{ids,extra:own,mode:HIDE.how}); if(seq!==HIDE.seq) return null;
    for(const [k,u] of [...HIDE.pics]) if(k.startsWith('copy')){ HIDE.pics.delete(k); if(/^blob:/.test(u)) URL.revokeObjectURL(u); }
    return HIDE.out={...made,key,file:new File([made.blob],made.name,{type:made.blob.type})}; }
  finally{ if(seq===HIDE.seq){ HIDE.busy=''; hdPanel(); } }
}
async function hdSave(){ if(HIDE.busy) return; const seq=HIDE.seq; HIDE.err=HIDE.note='';
  try{ const out=await hdMake(); if(!out) return; const r=await HIDE.source.save(out.blob,out.name); if(seq!==HIDE.seq) return;
    if(r.state==='cancelled'){ HIDE.note='Not saved.'; hdBar(); return; }
    HIDE.saved=r; HIDE.stage='saved'; hdDraw(); $('#scroll').scrollTop=0; const h=$('.hd-done h2'); if(h) h.focus({preventScroll:true}); }
  catch(e){ if(seq!==HIDE.seq) return; HIDE.err=(e&&e.message)||'The copy could not be made. Try again.'; hdBar(); } }
async function hdCopy(){ if(HIDE.busy) return; const seq=HIDE.seq; HIDE.err=HIDE.note='';
  try{ const out=await hdMake(); if(!out) return; await HIDE.source.copy(out); if(seq!==HIDE.seq) return; HIDE.note=`Copied with ${hdPlural(hdCount(),'detail')} hidden.`; toast('Copied'); }
  catch(e){ if(seq!==HIDE.seq) return; HIDE.err=(e&&e.message)||'It could not be copied. Save the copy instead.'; } hdBar(); }
const hdPick=()=>new Promise(res=>{ const i=document.createElement('input'); i.type='file'; i.accept=HIDE.accept.join(','); i.onchange=()=>res((i.files||[])[0]||null); i.click(); });
/* A new file is read at once; a Mac without a licence is asked first and nothing is read. */
function hdOpen(file){ hdTake(file); if(HIDE.file&&unlocked()) hdScan(); else hdDraw(); }

/* ── drawing the page ── */
function hdPanel(){ const p=hdHere()&&$('#v-tool .hd-side'); if(!p) return; p.innerHTML=hdSide(); hydrate(p); $('#v-tool .hd-doc').inert=!!HIDE.busy; if(HIDE.busy||HIDE.stage!=='review') hdBar(); else hdSync(); }
function hdDraw(){
  if(!hdHere()) return; const v=$('#v-tool'), t=BYID[st.spec.id];
  if(HIDE.stage==='start'){
    v.innerHTML=`<div class="tool" style="max-width:860px"><p class="lede">${esc(st.spec.lede)}</p>${lockLine(t)}${HIDE.file?mfChosen('shield',HIDE.file.name,fmtBytes(HIDE.file.size),[['file','Another file']]):mfZone('shield','Drop a file here','PDF, Word, Excel, PowerPoint, a picture or plain text · up to 64 MB',[['file','Choose a file…']])}${HIDE.err?`<div class="errline" role="alert">${ico('info')}<span>${esc(HIDE.err)}</span></div>`:''}
      <p class="muted mf-hint">Names, addresses, phone numbers, card numbers and other details are found for you. You see each one on the page before anything is saved. The file stays on this Mac. The search works best in English.</p></div>`;
    hydrate(v); hdBar(); countButtons(); return; }
  const scan=HIDE.stage==='scan', page=scan&&(HD_PIC.test(HIDE.file.name)||/\.pdf$/i.test(HIDE.file.name));
  v.innerHTML=`<div class="tool hd${HIDE.stage==='saved'?' saved':''}">${HIDE.stage==='review'?lockLine(t):''}<div class="hd-doc${HIDE.first?' first':''}${scan?' scan':''}">${scan?(page?'<div class="hd-leaf"><figure class="hd-pg"><img alt="" draggable="false"></figure></div>':`<section class="hd-paper wait" aria-hidden="true">${'<i></i>'.repeat(9)}</section>`):hdFile()}</div><aside class="hd-side" aria-label="What is hidden">${hdSide()}</aside></div>`;
  hydrate(v); hdFit();
  if(scan){ hdBar(); if(page){ const seq=HIDE.seq, fig=$('.hd-pg',v); HIDE.source.page(HIDE.file,1,1600).then(url=>{ if(seq!==HIDE.seq){ if(/^blob:/.test(url)) URL.revokeObjectURL(url); return; } HIDE.pics.set('own1',url); if(fig.isConnected){ $('img',fig).onload=()=>fig.classList.add('in'); $('img',fig).src=url; } }).catch(()=>{}); } return; }
  hdPictures(); if(HIDE.stage==='review') hdSync(); else { $$('.hd-t',v).forEach(n=>{ if(n.getAttribute('aria-pressed')!=='true') n.replaceWith(document.createTextNode(n.textContent)); }); $('.hd-doc',v).inert=true; hdBar(); }
}
/* The panel is as tall as what is in view, between the top and the bar. */
const hdFit=()=>{ const s=$('#scroll'), h=$('#v-tool .hd'); if(h) h.style.setProperty('--hd-h',`${s.clientHeight-24}px`); };
new ResizeObserver(hdFit).observe($('#scroll'));

BESPOKE.pii=(spec,v)=>{
  v.onclick=e=>{ if(!hdHere()) return; const q=s=>e.target.closest(s); let el;
    if(q('[data-mfpick]')||q('[data-hdo="another"]')){ hdPick().then(f=>{ if(f&&hdHere()) hdOpen(f); }); return; }
    if(HIDE.stage==='saved'){ if(q('[data-hdo="back"]')){ HIDE.stage='review'; HIDE.note=''; hdDraw(); } else if(q('[data-hdo="edit"]')) HIDE.source.edit(HIDE.out); return; }
    if(HIDE.stage!=='review'||HIDE.busy) return;
    if((el=q('[data-hhow]'))){ HIDE.how=el.dataset.hhow; HIDE.first=false; HIDE.err=HIDE.note=''; hdSync(); return; }
    if(q('[data-hdo="look"]')){ $('.hd-g.look',v).scrollIntoView({block:'center',behavior:RM.matches?'auto':'smooth'}); hdGo(HIDE.items.filter(r=>r.maybe&&!r.hits.some(hdOn)).flatMap(r=>r.hits.map(m=>m.id))); return; }
    if((el=q('[data-hgall]'))){ const rows=el.closest('.hd-g').dataset.hg.split(',').map(i=>HIDE.items[+i]); hdSet(rows,!rows.every(r=>r.hits.every(hdOn))); return; }
    if((el=q('.hd-row[data-ho]'))){ if(q('.hd-x')) hdFlip(el.dataset.ho); else hdGo([el.dataset.ho]); return; }
    if((el=q('.hd-row[data-hr]'))){ const r=HIDE.items[+el.dataset.hr]; if(q('.hd-go')) hdGo(r.hits.map(m=>m.id)); else hdSet([r],!r.hits.every(hdOn)); return; }
    if((el=q('.hd-m,.hd-t'))&&!(getSelection()&&!getSelection().isCollapsed)) hdFlip(el.dataset.hd); };
  v.onkeydown=e=>{ if(!hdHere()||HIDE.stage!=='review') return; const el=e.target.closest&&e.target.closest('.hd-t');
    if(el&&(e.key===' '||e.key==='Enter')){ e.preventDefault(); const id=el.dataset.hd; hdFlip(id); const n=$(`#v-tool .hd-doc [data-hd="${CSS.escape(id)}"]`); if(n) n.focus(); } };
  // A detail and its line light up together, whichever is pointed at.
  v.onpointerover=v.onfocusin=e=>{ if(!hdHere()||HIDE.stage!=='review') return; $$('.lit',v).forEach(n=>n.classList.remove('lit')); const m=e.target.closest('.hd-m,.hd-t'), row=e.target.closest('.hd-row');
    if(row){ const ids=row.dataset.ho?[row.dataset.ho]:HIDE.items[+row.dataset.hr].hits.map(x=>x.id); $$('.hd-m,.hd-t',v).forEach(n=>{ if(ids.includes(n.dataset.hd)) n.classList.add('lit'); }); }
    else if(m){ const x=HIDE.rep.matches.find(y=>y.id===m.dataset.hd), n=x?$(`.hd-row[data-hr="${x.row.i}"]`,v):$(`.hd-row[data-ho="${CSS.escape(m.dataset.hd)}"]`,v), side=$('.hd-side',v); if(!n) return; n.classList.add('lit');
      const a=n.getBoundingClientRect(), b=side.getBoundingClientRect(); if(a.top<b.top+8||a.bottom>b.bottom-8) side.scrollTo({top:side.scrollTop+a.top-b.top-b.height/2,behavior:RM.matches?'auto':'smooth'}); } };
  v.onpointerdown=e=>{ if(!hdHere()||HIDE.stage!=='review'||HIDE.busy||e.button) return; const fig=e.target.closest('.hd-pg');
    if(!fig){ if(e.target.closest('.hd-doc')) addEventListener('pointerup',()=>setTimeout(()=>{ if(hdHere()&&HIDE.stage==='review'&&!HIDE.rep.pages) hdSelected(); }),{once:true}); return; }
    if(e.target.closest('.hd-m')) return; e.preventDefault();
    const box=document.createElement('i'), r=fig.getBoundingClientRect(), at=p=>[Math.max(0,Math.min(1,(p.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(p.clientY-r.top)/r.height))], [ax,ay]=at(e); let b=null;
    box.className='hd-new'; fig.append(box); fig.setPointerCapture(e.pointerId);
    const move=p=>{ const [x,y]=at(p); b=[Math.min(ax,x),Math.min(ay,y),Math.max(ax,x),Math.max(ay,y)]; Object.assign(box.style,{left:b[0]*100+'%',top:b[1]*100+'%',width:(b[2]-b[0])*100+'%',height:(b[3]-b[1])*100+'%'}); };
    const end=ok=>{ fig.removeEventListener('pointermove',move); fig.onpointerup=fig.onpointercancel=null; removeEventListener('keydown',esc_,true); box.remove(); if(ok&&b&&(b[2]-b[0])*r.width>=5&&(b[3]-b[1])*r.height>=5) hdAdd([{page:+fig.dataset.p,box:b.map(n=>+n.toFixed(5))}]); };
    const esc_=k=>{ if(k.key==='Escape'){ k.preventDefault(); k.stopImmediatePropagation(); end(false); } };
    fig.addEventListener('pointermove',move); fig.onpointerup=()=>end(true); fig.onpointercancel=()=>end(false); addEventListener('keydown',esc_,true); };
  hdDraw(); if(HIDE.source.waiting) HIDE.source.waiting();
};
document.addEventListener('keydown',e=>{ if(!hdHere()||HIDE.stage!=='review'||HIDE.busy||!(e.metaKey||e.ctrlKey)||e.shiftKey||e.key.toLowerCase()!=='z'||/INPUT|TEXTAREA/.test(e.target.tagName)) return; const u=HIDE.undo.pop(); if(!u) return; e.preventDefault(); HIDE.on=new Set(u.on); HIDE.own=u.own; HIDE.err=HIDE.note=''; hdRedraw(); });
/* A file dropped anywhere on the page takes the place of the one shown. */
document.addEventListener('dragover',e=>{ if(hdHere()&&e.target.closest&&e.target.closest('#v-tool')) e.preventDefault(); },true);
document.addEventListener('drop',e=>{ const f=hdHere()&&e.target.closest&&e.target.closest('#v-tool')&&e.dataTransfer&&e.dataTransfer.files; if(!f||!f.length) return; e.preventDefault(); e.stopImmediatePropagation(); hdOpen(f[0]); },true);
