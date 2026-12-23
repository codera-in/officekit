/* ── A wide window: the file and its pages on the left, the choices and what comes out on the right ──
   Every tool that takes files draws one column (render.js). From DESK_MIN up its parts sit side by side instead; under
   that they go back in their first order. The parts keep their ids and are moved, never drawn twice. */
const DESK_MIN=1120, DESK_PAGES=8, DK={key:'',got:null};
const deskFiles=ts=>(ts.files||[]).filter(Boolean);
/* The pages themselves: one PDF shows its first pages, several show the first page of each. Pictures show as they are. */
const deskRead1=f=>OfficeKitPdfCode.thumbnails(f,[1],deskSharp).catch(()=>OfficeKitPdfCode.thumbnails(f,[1],deskSharp)); // asked again once: WebKit can send a just-picked file empty
const deskSharp=(u,i)=>{ i.body.append('max_edge','640'); return window.fetch(u,i); }; // these pictures are shown large
async function deskRead(files){
  if(OfficeKitData.source!=='real'){ const f=files[0], n=files.length>1?files.length:+(/(\d+)\s*pages?/.exec(f.meta||'')||[0,1])[1], art=['cover','chart','text','table','sign','chart','text','table'];
    return {total:n,each:files.length>1,html:Array.from({length:Math.min(n,DESK_PAGES)},(_,i)=>[OfficeKitLook.page(/\.pdf$/i.test((files[i]||f).name)?art[i%art.length]:'photo'),files.length>1?files[i].name:`Page ${i+1}`])}; }
  const real=files.map(f=>f.file).filter(Boolean); if(!real.length||!unlocked()) return null;
  const pdf=f=>/\.pdf$/i.test(f.name), pic=f=>/\.(png|jpe?g|webp|gif)$/i.test(f.name), img=(src,alt)=>`<img src="${esc(src)}" alt="${esc(alt)}">`;
  if(real.length===1&&pdf(real[0])){ const f=real[0], one=await deskRead1(f), n=Math.min(one.page_count,DESK_PAGES);
    const r=n>1?await OfficeKitPdfCode.thumbnails(f,Array.from({length:n},(_,i)=>i+1),deskSharp):one;
    return {total:one.page_count,html:r.pages.map(p=>[img(p.data_uri,`Page ${p.page_number}`),`Page ${p.page_number}`])}; }
  const some=real.filter(f=>pdf(f)||pic(f)).slice(0,DESK_PAGES), urls=[];
  const html=(await Promise.all(some.map(async f=>{ try{ if(pic(f)){ const u=URL.createObjectURL(f); urls.push(u); return [img(u,f.name),f.name]; } return [img((await deskRead1(f)).pages[0].data_uri,`Page 1 of ${f.name}`),f.name]; }catch(_){ return null; } }))).filter(Boolean);
  return html.length?{total:real.length,each:true,html,urls}:null;
}
/* Compare › Visual shows both pages itself: that is the work, so it goes on the left. */
const sideBySide=()=>st.spec.id==='pdf_compare'&&tstate(st.spec).tab==='Visual';
function deskPages(tool,ts){
  const files=deskFiles(ts), show=files.length&&!ts.done&&!sideBySide()&&!$('#sb',tool)&&!$('#tresult>:not(.wk)',tool), key=show?st.spec.id+'|'+files.map(f=>f.name+(f.file?`${f.file.size}.${f.file.lastModified}`:'')).join('|'):'';
  let box=$('#dk',tool);
  if(!show){ if(box) box.remove(); return; }
  if(!box){ box=document.createElement('section'); box.id='dk'; box.setAttribute('aria-label','Preview'); $('#tresult',tool).before(box); }
  if(DK.key!==key){ DK.key=key; if(DK.got&&DK.got.urls) DK.got.urls.forEach(u=>URL.revokeObjectURL(u)); DK.got=null;
    const mine=deskRead(files); mine.catch(()=>null).then(got=>{ if(DK.key!==key){ if(got&&got.urls) got.urls.forEach(u=>URL.revokeObjectURL(u)); return; } DK.got=got||{html:[]}; deskPaint($('#dk')); }); }
  deskPaint(box);
}
function deskPaint(box){
  const g=DK.got; if(!box||box._dk===g&&g) return; box._dk=g; if(!g||!g.html.length){ box.innerHTML=''; return; }
  const n=g.html.length; box.innerHTML=`<div class="dk-g n${Math.min(n,4)}">${g.html.map(([p,c])=>`<figure>${p}<figcaption title="${esc(c)}">${esc(c)}</figcaption></figure>`).join('')}</div>${g.total>n?`<p class="faint">${g.each?`The first ${n} of ${g.total} files`:`The first ${n} of ${g.total} pages`}</p>`:''}`;
}
function desk(){
  const v=$('#v-tool'), tool=$('.tool',v), inp=tool&&$('#tinput',tool), res=tool&&$('#tresult',tool), spec=st.spec; if(!inp||!res||!spec) return;
  const fits=v.clientWidth>=DESK_MIN&&st.view==='tool'&&['files','folder'].includes((spec.input||{}).kind), on=tool.classList.contains('desk');
  const opts=$('#tfields',tool), card=opts&&opts.closest('.card'), pcx=$('#pcx',tool), held=document.activeElement;
  if(fits){
    if(!on){ tool.classList.add('desk'); inp.insertAdjacentHTML('beforebegin','<div class="dk-l"></div><aside class="dk-r"></aside>'); $('.dk-l',tool).append(...[inp,$('#sb',tool),res].filter(Boolean)); }
    const r=$('.dk-r',tool); if(card&&card.parentElement!==r) r.prepend(card); const home=sideBySide()?$('.dk-l',tool):r; if(pcx&&pcx.parentElement!==home) home.append(pcx);
    deskPages(tool,tstate(spec));
  } else if(on){
    const l=$('.dk-l',tool), r=$('.dk-r',tool), d=$('#dk',tool); if(d) d.remove(); l.before(inp,...[card,pcx,$('#sb',tool)].filter(Boolean),res); l.remove(); r.remove(); tool.classList.remove('desk');
  }
  if(held&&held!==document.activeElement&&tool.contains(held)) held.focus({preventScroll:true}); // moving a field drops its focus
}
{ const v=$('#v-tool'); new MutationObserver(desk).observe(v,{childList:true,subtree:true});
  new ResizeObserver(()=>requestAnimationFrame(desk)).observe(v); }
