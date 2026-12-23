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
  const files=deskFiles(ts), show=(tool.classList.contains('desk')&&files.length||ts.look)&&!ts.done&&!sideBySide()&&!$('#sb',tool)&&!$('#tresult>:not(.wk)',tool), key=show?st.spec.id+'|'+files.map(f=>f.name+(f.file?`${f.file.size}.${f.file.lastModified}`:'')).join('|'):'';
  let box=$('#dk',tool);
  if(!show){ if(box) box.remove(); return; }
  if(!box){ box=document.createElement('section'); box.id='dk'; box.setAttribute('aria-label','Preview'); tool.classList.contains('desk')?$('#tresult',tool).before(box):$('#tinput',tool).after(box); }
  if(DK.key!==key){ DK.key=key; if(DK.got&&DK.got.urls) DK.got.urls.forEach(u=>URL.revokeObjectURL(u)); DK.got=null;
    const mine=deskRead(files); mine.catch(()=>null).then(got=>{ if(DK.key!==key){ if(got&&got.urls) got.urls.forEach(u=>URL.revokeObjectURL(u)); return; } DK.got=got||{html:[]}; deskPaint($('#dk')); }); }
  deskPaint(box);
}
const deskNow=()=>{ const t=$('#v-tool .tool'); if(t&&st.spec) deskPages(t,tstate(st.spec)); };
/* With the new pages made ahead (ui/wire/pdf.js look) they are what is shown; Before brings the originals back. */
function deskPaint(box){
  const ts=st.spec?tstate(st.spec):{}, l=ts.look, after=l&&l.pages&&!l.before, has=!!(DK.got&&DK.got.html.length);
  const img=p=>[`<img src="${esc(p.data_uri)}" alt="${p.name?`Page 1 of ${esc(p.name)}`:`New page ${p.page_number}`}">`,p.name||`Page ${p.page_number}`,p.of];
  const g=after?(l.pages._g=l.pages._g||{total:l.pages.total,each:!!(l.pages.list[0]||{}).name,html:l.pages.list.map(img)}):DK.got; if(!box) return;
  const head=l?`<header class="dk-h">${l.pages&&has?`<div class="seg" role="group" aria-label="Show">${[['before','Before'],['after','After']].map(([k,x])=>`<button data-dk="${k}" aria-pressed="${(k==='before')===!!l.before}">${x}</button>`).join('')}</div>`:''}<span role="status">${l.busy?`<span class="spin"></span>${l.note?'Updating…':'Making the new pages…'}`:l.stop?`<b>${esc(l.bad)}</b>${esc(l.more)}${BYID[l.tool]?` <a class="link" data-tool="${l.tool}">${esc(callOf(BYID[l.tool]))}</a>`:''}`:l.bad?esc(l.bad):`<b>${esc(l.out.name)}</b> ${esc(l.note)}`}</span></header>`:'';
  box.classList.toggle('busy',!!(after&&(l.busy||l.bad)));
  if(box._h!==head){ box._h=head; let h=$('.dk-h',box); if(h) h.remove(); box.insertAdjacentHTML('afterbegin',head); }
  if(box._dk===g&&g) return; const swap=!!box._dk&&after; box._dk=g; [...box.children].forEach(x=>{ if(!x.matches('.dk-h')) x.remove(); }); if(!g||!g.html.length) return;
  const n=g.html.length; box.insertAdjacentHTML('beforeend',`<div class="dk-g n${Math.min(n,4)}${swap?' swap':''}">${g.html.map(([p,c,of])=>`<figure>${p}<figcaption title="${esc(of||c)}">${esc(c)}${of?`<small>${esc(of)}</small>`:''}</figcaption></figure>`).join('')}</div>${g.total>n?`<p class="faint">${g.each?`The first ${n} of ${g.total} files`:`The first ${n} of ${g.total} pages`}</p>`:''}`);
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
  if(!fits&&(tstate(spec).look||$('#dk',tool))) deskPages(tool,tstate(spec)); // one column: only the new pages, under the file
  if(held&&held!==document.activeElement&&tool.contains(held)) held.focus({preventScroll:true}); // moving a field drops its focus
}
{ const v=$('#v-tool'); new MutationObserver(desk).observe(v,{childList:true,subtree:true});
  new ResizeObserver(()=>requestAnimationFrame(desk)).observe(v); }
