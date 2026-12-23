/* ═══ Parity pass, slice img: the image tools and Media Toolkit ═══
   Resize, convert & compress (and the eight search entries that open it on one step), Image tools
   (Collage & contact sheet, App & web icons, Image ↔ data URI, Compare images, Image to text), the File
   inspector's Photo card (EXIF viewer, Dominant colors), QR code and Media Toolkit (Prepare and Automations).
   Copy, options, defaults and limits are read from today's code (officekit-image-batch.js, officekit-slice-image.js,
   officekit-qr.js, officekit-media*.js, index.html, engine_*.py). Lines marked "Prototype:" are review helpers
   that show a state the sample data would not reach on its own. */

const FI={my:null,handoff:null,bar:null,mt:null};
/* Each image tool opens its screen below; the spec's fields stay as the reference. */
Object.entries({"img-batch": ["image_batch", "image_converter", "image_resize", "image_compress", "image_rotate_flip", "image_grayscale", "image_adjust", "image_border", "image_dpi"], "img-photo": ["image_exif_view", "image_palette"], "img-collage": ["image_collage_sheet", "image_collage", "image_contact_sheet"], "img-datauri": ["image_data_uri"], "img-icons": ["image_icon_pack"], "img-text": ["image_text"], "img-compare": ["image_compare"], "qr": ["qr_generator"], "media-toolkit": ["media_toolkit"]}).forEach(([k,ids])=>ids.forEach(id=>{ if(SPECS[id]) SPECS[id].custom=k; }));

/* ── shared bits ── */
const fiB=b=>b>=1e6?(b/1e6).toFixed(1).replace(/\.0$/,'')+' MB':Math.max(1,Math.round(b/1e3))+' KB';
const fiParse=f=>{ const m=/(\d+)\s*×\s*(\d+)/.exec(f.meta||''), s=/([\d.]+)\s*(MB|KB)/.exec(f.meta||''); return {...f,w:m?+m[1]:0,h:m?+m[2]:0,bytes:s?+s[1]*(s[2]==='MB'?1e6:1e3):1e6}; };
const fiHue=n=>{ let h=0; for(const c of n||'') h=(h*31+c.charCodeAt(0))>>>0; return h%360; };
const fiPhoto=(name,style='')=>{ const h=fiHue(name); return `<div class="fi-ph" style="background:linear-gradient(160deg,oklch(78% .08 ${h}) 0 45%,oklch(58% .09 ${(h+50)%360}) 45% 70%,oklch(42% .07 ${(h+90)%360}) 70%);${style}"></div>`; };
const fiDemo=links=>`<p class="fi-demo">Prototype: ${links.map(([k,l,on])=>`<a class="link${on?' acc':''}" data-fidemo="${k}">${esc(l)}</a>`).join(' · ')}</p>`;
const fiOpts=(opts,val)=>opts.map(o=>{ const [v,l]=Array.isArray(o)?o:[o,o]; return `<option value="${esc(v)}"${String(v)===String(val)?' selected':''}>${esc(l)}</option>`; }).join('');
const FI_QUALITY=[[60,'Smallest file'],[70,'Smaller file'],[80,'Good'],[85,'Very good'],[90,'High'],[95,'Highest']], FI_DPI=[[72,'On screen · 72'],[96,'On screen · 96'],[150,'Everyday print · 150'],[300,'Sharp print · 300'],[600,'Finest print · 600']];
/* Choices in words; a value set some other way is listed as its number. */
const fiWords=(list,cur)=>list.some(x=>x[0]===Number(cur))?list:[...list,[cur,String(cur)]].sort((a,b)=>a[0]-b[0]);
const fiPct=n=>`${Math.round(n/255*100)}%`; // a color step of 0 to 255, as a person reads it
const fiF={
  num:(k,l,v,o={})=>`<div class="fld"><label>${esc(l)}</label><div class="input"><input type="number" data-fk="${k}" value="${esc(v)}"${o.min!=null?` min="${o.min}"`:''}${o.max!=null?` max="${o.max}"`:''} step="${o.step||1}" aria-label="${esc(l)}">${o.unit?`<span class="unit">${esc(o.unit)}</span>`:''}</div>${o.help?`<div class="help">${esc(o.help)}</div>`:''}</div>`,
  sel:(k,l,opts,v,help)=>`<div class="fld"><label>${esc(l)}</label><div class="input sel"><select data-fk="${k}" aria-label="${esc(l)}">${fiOpts(opts,v)}</select></div>${help?`<div class="help">${esc(help)}</div>`:''}</div>`,
  seg:(k,l,opts,v,help)=>`<div class="fld"><span class="lbl">${esc(l)}</span><div class="seg" role="group" aria-label="${esc(l)}">${opts.map(o=>`<button aria-pressed="${o===v}" data-fk="${k}" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>${help?`<div class="help">${esc(help)}</div>`:''}</div>`,
  sw:(k,l,on,help)=>`<div class="fld"><div class="swrow" role="switch" aria-checked="${!!on}" tabindex="0" data-fk="${k}" data-v="!"><span>${esc(l)}</span><span class="sw"></span></div>${help?`<div class="help">${esc(help)}</div>`:''}</div>`,
  text:(k,l,v,o={})=>`<div class="fld fi-wide"><label>${esc(l)}</label><div class="input"><input type="${o.type||'text'}" data-fk="${k}" value="${esc(v||'')}" placeholder="${esc(o.ph||'')}"${o.max?` maxlength="${o.max}"`:''} spellcheck="false" autocomplete="off" aria-label="${esc(l)}"></div>${o.help?`<div class="help">${esc(o.help)}</div>`:''}</div>`,
  color:(k,l,v)=>`<div class="fld"><label>${esc(l)}</label><div class="input"><input type="color" data-fk="${k}" value="${esc(v)}" style="flex:none;width:28px;height:22px" aria-label="${esc(l)}"><span class="mono" style="margin-left:8px">${esc(String(v).toUpperCase())}</span></div></div>`,
  ck:(k,l,on,sub)=>`<div class="checkrow" role="checkbox" aria-checked="${!!on}" tabindex="0" data-fk="${k}" data-v="!"><span class="ck">${ico('check')}</span><span class="t">${esc(l)}${sub?`<span>${esc(sub)}</span>`:''}</span></div>`
};
/* One wiring for every screen here: [data-fk] edits state through set(), [data-fi] runs act(), [data-fidemo] runs demo(). */
function fiWire(v,spec,{set,act,demo,draw}){
  ['onclick','oninput','onchange','onpointerdown','ondblclick','onkeydown','ondragstart','ondragover','ondrop'].forEach(h=>v[h]=null);
  const mine=()=>st.spec===spec&&st.view==='tool';
  const val=el=>el.type==='number'?(el.value===''?'':+el.value):el.value;
  v.onclick=e=>{ if(!mine()) return; const d=e.target.closest('[data-fidemo]'); if(d&&demo){ demo(d.dataset.fidemo,d); return draw(); }
    const a=e.target.closest('[data-fi]'); if(a){ e.preventDefault(); return act(a.dataset.fi,a); }
    const k=e.target.closest('[data-fk][data-v]'); if(k){ set(k.dataset.fk,k.dataset.v,true); draw(); } };
  v.onkeydown=e=>{ if((e.key===' '||e.key==='Enter')&&e.target.matches('[role=switch][data-fk],[role=checkbox][data-fk]')){ e.preventDefault(); e.target.click(); } };
  v.oninput=e=>{ if(!mine()) return; const el=e.target; if(el.dataset.fk&&!el.dataset.v&&el.tagName!=='SELECT'){ const r=set(el.dataset.fk,val(el),false); if(r==='draw') draw(); } else if(el.dataset.fiin&&act) act('input:'+el.dataset.fiin,el); };
  v.onchange=e=>{ if(!mine()) return; const el=e.target; if(el.tagName==='SELECT'&&el.dataset.fk){ set(el.dataset.fk,val(el),true); draw(); } else if(el.type==='number'&&el.dataset.fk){ draw(); } else if(el.dataset.fich&&act) act('change:'+el.dataset.fich,el); };
}
/* Links in the action bar's status line. */
document.addEventListener('click',e=>{ const a=e.target.closest('#abar [data-fi]'); if(a&&FI.bar){ e.preventDefault(); FI.bar(a.dataset.fi,a); } });
const fiRun=(ms,step,done)=>{ let i=0; const tk=()=>{ if(step(i++)===false) return; if(i>12) return done(); setTimeout(tk,ms); }; tk(); };

/* ══ Resize, convert & compress ══ */
const FI_ST=[['resize','Resize','sliders'],['format','Format','img'],['compress','Compress','zip'],['strip','Remove location & camera info','shield'],['rotate','Rotate & flip','rename'],['gray','Black & white','eye'],['adjust','Brightness & color','palette'],['border','Border & corners','window'],['dpi','Print size','ruler']];
const FI_DEF={resize:{edge:1600},format:{fmt:'JPEG'},compress:{q:80},strip:{},rotate:{turn:'90° right',flip:'None'},gray:{},adjust:{b:10,c:0,s:0},border:{w:20,r:0,col:'#ffffff'},dpi:{dpi:300}};
const FI_PRE={'Smaller for email':[['resize',{edge:1600}],['format',{fmt:'JPEG'}],['compress',{q:80}],['strip']],'For the web (WebP)':[['resize',{edge:1920}],['format',{fmt:'WebP'}],['compress',{q:80}],['strip']],Instagram:[['resize',{edge:1080}],['format',{fmt:'JPEG'}],['compress',{q:85}]],'For printing':[['dpi',{dpi:300}]]};
const fiMk=list=>list.map(([k,o])=>({k,...FI_DEF[k],...(o||{})}));
const fiPreOf=steps=>Object.keys(FI_PRE).find(p=>JSON.stringify(fiMk(FI_PRE[p]))===JSON.stringify(steps))||'My settings';
const FI_ENTRY={image_converter:'format',image_resize:'resize',image_compress:'compress',image_rotate_flip:'rotate',image_grayscale:'gray',image_adjust:'adjust',image_border:'border',image_dpi:'dpi'};
function fiOut(f,steps){
  const g=k=>steps.find(s=>s.k===k); let w=f.w,h=f.h,b=f.bytes;
  const r=g('resize'); if(r&&w){ const sc=Math.min(1,r.edge/Math.max(w,h)); w=Math.round(w*sc); h=Math.round(h*sc); b*=sc*sc*1.15; }
  const ro=g('rotate'); if(ro&&/90/.test(ro.turn)) [w,h]=[h,w];
  const bo=g('border'); if(bo){ w+=2*bo.w; h+=2*bo.w; }
  const fm=(g('format')||{}).fmt, q=(g('compress')||{}).q, src=ext(f.name);
  if(fm==='PNG') b*=2.4; else if(fm==='WebP') b*=.72; else if(fm==='JPEG'&&/HEIC|HEIF/.test(src)) b*=1.3;
  if(q&&fm!=='PNG') b*=q>=95?.9:q>=90?.62:q>=85?.46:q>=80?.38:q>=70?.3:.24;
  if(g('gray')) b*=.86;
  const e2=fm?{JPEG:'jpg',PNG:'png',WebP:'webp'}[fm]:/HEIC|HEIF/.test(src)?'jpg':src.toLowerCase();
  return {w,h,b:Math.max(18e3,b),name:f.name.replace(/\.[^.]+$/,'.'+e2)};
}
BESPOKE['img-batch']=(spec,v,t)=>{
  const ts=tstate(spec);
  if(!ts.fi){ const ent=FI_ENTRY[spec.id], ho=FI.handoff&&FI.handoff.to===spec.id?FI.handoff:null;
    ts.fi={steps:ho?fiMk([['strip']]):ent?fiMk([[ent]]):FI.my?JSON.parse(JSON.stringify(FI.my)):fiMk(FI_PRE['Smaller for email']),files:ho?ho.files.map(fiParse):[],sel:0,folder:null,phase:'idle',prog:0,msg:'',bad:false,demo:{},prev:0,from:ho?'inspector':''};
    FI.handoff=null; }
  const S=ts.fi, sample=()=>(spec.input.sample||[]).map(fiParse);
  const pre=()=>fiPreOf(S.steps);
  const tot=()=>S.files.reduce((a,f)=>a+f.bytes,0);
  /* measured on up to 3 photos (first, middle, last), then scaled */
  const est=()=>{ const n=S.files.length; if(!n||!S.steps.length) return 0; const pick=[...new Set([0,Math.floor((n-1)/2),n-1])].map(i=>S.files[i]); const r=pick.reduce((a,f)=>a+fiOut(f,S.steps).b,0)/pick.reduce((a,f)=>a+f.bytes,0); return tot()*r; };
  const changed=()=>{ S.msg=''; S.bad=false; S.phase='idle'; if(pre()==='My settings'&&!S.from) FI.my=JSON.parse(JSON.stringify(S.steps)); S.prev=1; paintPrev(); clearTimeout(S.pt); S.pt=setTimeout(()=>{ S.prev=0; if(st.spec===spec) paintPrev(); },300); };
  const prevHTML=()=>{ const f=S.files[Math.min(S.sel,S.files.length-1)]; return `<h2>${esc(f.name)} · ${f.w} × ${f.h}</h2>${S.prev?`<div class="fi-loading"><span class="spin"></span>Preparing the preview…</div>`:`<div class="fi-figs">${fig(f,0)}${fig(f,1)}</div>`}<p class="faint" style="font-size:12px;margin-top:10px">Click a photo in the list to preview it.</p>${S.demo.nodesk?`<div class="errline" role="alert">${ico('info')}<span>Choosing photos requires the OfficeKit desktop app. No files have been copied.</span></div>`:''}`; };
  const paintPrev=()=>{ const el=$('#fi-prevbox',v); if(el&&S.files.length){ el.innerHTML=prevHTML(); hydrate(el); } bar(); };
  const stepFields=(s,i)=>{ const k=`s:${i}:`, opt=(arr,cur,u)=>[...new Set([...arr,cur])].sort((a,b)=>a-b).map(x=>[x,x+(u||'')]);
    switch(s.k){
      case 'resize': return fiF.sel(k+'edge','Fit within',opt([800,1080,1280,1600,1920,2560,3840],s.edge,' px'),s.edge,'Small photos are never made bigger.');
      case 'format': return fiF.sel(k+'fmt','Save as',['JPEG','PNG','WebP'],s.fmt,{JPEG:'HEIC isn’t opened by every email app',WebP:'small, for websites',PNG:'keeps every detail, larger files'}[s.fmt]);
      case 'compress': return fiF.sel(k+'q','Quality',fiWords(FI_QUALITY,s.q),s.q,'Higher keeps more detail and makes a bigger file (JPEG and WebP).');
      case 'strip': return `<p class="fi-note">GPS location, camera and phone details are left out of the copies</p>`;
      case 'rotate': return fiF.sel(k+'turn','Turn',['None','90° right','180°','90° left'],s.turn)+fiF.sel(k+'flip','Flip',['None','Left–right','Top–bottom'],s.flip);
      case 'gray': return `<p class="fi-note">keeps transparency</p>`;
      case 'adjust': return fiF.num(k+'b','Brightness',s.b,{min:-100,max:100})+fiF.num(k+'c','Contrast',s.c,{min:-100,max:100})+fiF.num(k+'s','Color',s.s,{min:-100,max:100});
      case 'border': return fiF.num(k+'w','Width',s.w,{min:0,max:2000,unit:'px'})+fiF.num(k+'r','Corner',s.r,{min:0,max:5000,unit:'px'})+fiF.color(k+'col','Color',s.col);
      case 'dpi': return fiF.sel(k+'dpi','Print at',fiWords(FI_DPI,s.dpi),s.dpi,'changes the size it prints at, not the picture');
    } return ''; };
  const stepsCard=()=>{ const used=S.steps.map(s=>s.k), un=FI_ST.filter(x=>!used.includes(x[0]));
    return `<div class="card fi-steps"><h2>Steps, in order</h2>${S.steps.length?S.steps.map((s,i)=>{ const d=FI_ST.find(x=>x[0]===s.k); return `<div class="fi-step"><div class="fi-sh"><span class="fi-n">${i+1}</span>${ico(d[2])}<b>${esc(d[1])}</b><button class="x" data-fi="rm" data-ix="${i}" aria-label="Remove ${esc(d[1])}" title="Remove ${esc(d[1])}">${ico('x')}</button></div><div class="fields">${stepFields(s,i)}</div></div>`; }).join(''):`<p class="faint" style="font-size:13px">Add a step, or pick a preset above.</p>`}
      ${un.length?`<div class="input sel fi-add"><select data-fich="add" aria-label="Add a step"><option value="">+ Add a step</option>${un.map(x=>`<option value="${x[0]}">${esc(x[1])}</option>`).join('')}</select></div>`:''}</div>`; };
  const fig=(f,after)=>{ const o=after?fiOut(f,S.steps):f, g=k=>S.steps.find(s=>s.k===k), ad=g('adjust'), ro=g('rotate'), bo=g('border');
    const flt=after?[g('gray')?'grayscale(1)':'',ad?`brightness(${1+ad.b/100}) contrast(${1+ad.c/100}) saturate(${1+ad.s/100})`:''].join(' '):'';
    const tf=after&&ro?`rotate(${{'None':0,'90° right':90,'180°':180,'90° left':-90}[ro.turn]}deg) scale(${ro.flip==='Left–right'?-1:1},${ro.flip==='Top–bottom'?-1:1})`:'';
    const ar=o.w&&o.h?`${o.w}/${o.h}`:'4/3';
    return `<figure class="fi-fig"><div class="fi-figbox" style="aspect-ratio:${ar};${after&&bo?`padding:${Math.min(14,Math.max(2,bo.w/8))}px;background:${bo.col};border-radius:${Math.min(18,bo.r/4)}px`:''}">${fiPhoto(f.name,`filter:${flt};transform:${tf};${after&&bo&&bo.r?`border-radius:${Math.min(14,bo.r/5)}px`:''}`)}</div><figcaption>${after?`After · ${o.w} × ${o.h} · ${fiB(o.b)}`:`Before · ${fiB(f.bytes)}`}</figcaption></figure>`; };
  const draw=()=>{
    FI.bar=barAct;
    const presets=[...Object.keys(FI_PRE),...(FI.my||pre()==='My settings'?['My settings']:[])], cur=pre();
    const head=`<div class="fi-presets"><div class="seg" role="group" aria-label="Presets">${presets.map(p=>`<button aria-pressed="${p===cur}" data-fi="preset" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</div>${S.from?`<span class="chip-n">From File inspector · Make a clean copy</span>`:''}</div>`;
    const noDesk=S.demo.nodesk?`<div class="errline" role="alert">${ico('info')}<span>Choosing photos requires the OfficeKit desktop app. No files have been copied.</span></div>`:'';
    let body;
    if(!S.files.length){
      body=`<div class="fi-two"><div><div class="drop fi-tall" data-drop title="JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP · up to 500 photos · 64 MB each (HEIC 128 MB)"><span class="di">${ico('img')}</span><div><b>Drop photos or a folder here, or choose them</b><span>Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.</span></div><span class="dz-alt"><a class="link acc" data-fi="folder">Choose folder…</a></span><button class="btn" data-fi="files">${ico('plus')}Choose files…</button></div>${S.msg?`<div class="errline" role="alert">${ico('info')}<span>${esc(S.msg)}</span></div>`:''}${noDesk}</div>${stepsCard()}</div>`;
    } else {
      const f=S.files[Math.min(S.sel,S.files.length-1)];
      body=`<div class="fi-three"><div class="card fi-plist"><h2>Photos</h2>${S.files.map((x,i)=>`<a class="fi-pi${i===S.sel?' on':''}" data-fi="pick" data-ix="${i}">${fiPhoto(x.name,'width:28px;height:28px;border-radius:5px;flex:none')}<span>${esc(x.name)}</span></a>`).join('')}<p class="faint fi-sum">${S.files.length} photo${S.files.length>1?'s':''} · ${fiB(tot())}</p><p class="fi-more"><a class="link" data-fi="files">Choose files…</a> or drop more</p></div>
        <div class="card fi-prev" id="fi-prevbox">${prevHTML()}</div>${stepsCard()}</div>`;
    }
    v.innerHTML=`<div class="tool wide fi-batch">${lockLine(t)}${head}${body}${fiDemo([['nodesk','Outside the desktop app',S.demo.nodesk],['many','Choose 501 photos'],['none','A folder with no photos'],['fail1','One photo fails',S.demo.fail1],['err','Saving fails',S.demo.err]])}</div>`;
    hydrate(v); bar();
  };
  const bar=()=>{ const n=S.files.length, e=est();
    const dest=S.folder?`saved to “${esc(S.folder)}”`:'saved to a new folder next to the originals';
    let s=n?`${fiB(tot())}${e?` → about ${fiB(e)}`:''} · ${dest} · <a class="link" data-fi="change">Change…</a>`:'Choose photos to begin';
    if(S.phase==='run') s=`<span class="spin"></span>Saving ${Math.min(n,S.prog+1)} of ${n}…`;
    else if(S.msg&&n) s=esc(S.msg);
    ownBar(s,[{l:n?`Save ${n} photo${n>1?'s':''}`:'Save',p:1,kc:['⌘','↩'],dis:!n||!S.steps.length||S.phase==='run'||S.demo.nodesk,fn:paidOr(t,t.n,save)}],S.msg?(S.bad?'bad':'ok'):'');
  };
  const save=()=>{ if(!S.files.length||!S.steps.length) return; S.phase='run'; S.prog=0; S.msg=''; bar();
    const n=S.files.length; fiRun(110,i=>{ if(st.spec!==spec){ S.phase='idle'; return false; } S.prog=Math.min(n-1,i); bar(); },()=>{
      S.phase='idle';
      if(S.demo.err){ S.msg='The photos could not be processed. Review the selection and try again. Nothing was saved.'; S.bad=true; return draw(); }
      const ok=S.demo.fail1?S.files.slice(1):S.files, inB=ok.reduce((a,f)=>a+f.bytes,0), outB=ok.reduce((a,f)=>a+fiOut(f,S.steps).b,0);
      const folder=S.folder||'Photos (smaller)';
      S.msg=`Saved ${ok.length} photo${ok.length>1?'s':''} · ${fiB(inB)} → ${fiB(outB)} in “${folder}”. Originals unchanged.`+(S.demo.fail1?` 1 photo couldn’t be processed: ${S.files[0].name} (This image could not be processed.)`:'');
      S.bad=!!S.demo.fail1; toast(`Saved ${ok.length} photo${ok.length>1?'s':''}`); draw(); }); };
  const barAct=k=>{ if(k==='change'){ toast('Choose a folder · suggested name “Smaller photos” · existing files are never overwritten'); S.folder='Smaller photos'; bar(); } };
  const choose=folder=>{ if(S.demo.nodesk){ S.msg=''; return draw(); } let list=sample(); if(folder) list=[...list,fiParse({name:'IMG_0420.HEIC',meta:'4032 × 3024 · 3.0 MB'})].sort((a,b)=>a.name.localeCompare(b.name));
    S.files=list; S.sel=0; S.msg=''; S.phase='idle'; S.prev=1; draw(); setTimeout(()=>{ S.prev=0; if(st.spec===spec) paintPrev(); },300); };
  fiWire(v,spec,{draw,
    set:(k,val)=>{ const [,i,f]=k.split(':'); const s=S.steps[+i]; if(!s) return; if(s.k==='adjust'&&val!=='') val=Math.max(-100,Math.min(100,Math.round(val))); if(['edge','q','dpi'].includes(f)) val=+val; s[f]=val; changed(); return 'bar'; },
    act:(k,el)=>{ if(k==='files'||k==='folder') return choose(k==='folder');
      if(k==='pick'){ S.sel=+el.dataset.ix; return draw(); }
      if(k==='preset'){ const p=el.dataset.p; S.steps=p==='My settings'?JSON.parse(JSON.stringify(FI.my||S.steps)):fiMk(FI_PRE[p]); S.from=''; changed(); return draw(); }
      if(k==='rm'){ S.steps.splice(+el.dataset.ix,1); changed(); return draw(); }
      if(k==='change:add'){ if(!el.value) return; S.steps.push({k:el.value,...FI_DEF[el.value]}); changed(); return draw(); } },
    demo:k=>{ if(k==='many'){ S.files=[]; S.msg='That is more than 500 photos. Choose a smaller batch.'; S.bad=true; }
      else if(k==='none'){ S.files=[]; S.msg='No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files.'; S.bad=true; }
      else S.demo[k]=!S.demo[k]; }});
    draw();
};
BESPOKE_ACTION['img-batch']=()=>st.barFns&&st.barFns['b-act']&&st.barFns['b-act']();

/* ══ Image tools: the shared rail (Combine · Export · Inspect) ══ */
const FI_RAIL=[['Combine',[['image_collage_sheet','Collage & contact sheet']]],['Export',[['image_icon_pack','App & web icons'],['image_data_uri','Image ↔ data URI']]],['Inspect',[['image_compare','Compare images'],['image_text','Image to text']]]];
const FI_RAILOF={image_collage:'image_collage_sheet',image_contact_sheet:'image_collage_sheet'};
function fiShell(spec,t,inner){
  return `<div class="fi-main">${lockLine(t)}${inner}</div>`;
}
const FI_TYPES='JPEG, PNG, WebP, BMP, TIFF or GIF';
const fiErr=m=>m?`<div class="errline" role="alert">${ico('info')}<span>${esc(m)}</span></div>`:'';
const FI_HTTP=[['400','The request was not accepted. Check the values and try again.'],['413','The image is too large for this tool.'],['415','Choose a supported image file.'],['422','The image could not be processed. It may be damaged or the settings are not supported.']];

/* ══ Collage & contact sheet ══ */
BESPOKE['img-collage']=(spec,v,t)=>{
  const ts=tstate(spec);
  if(!ts.fi) ts.fi={mode:spec.id==='image_contact_sheet'?'Pages (PDF)':'One image',files:[],c:{columns:3,cell_width:1200,cell_height:800,gap:20,padding:40,fit:'Contain',background:'#ffffff',format:'PNG'},p:{page:'A4',orientation:'Portrait',columns:4,rows:6,names:true,format:'PDF'},prev:'',msg:'',bad:false,busy:false,http:''};
  const S=ts.fi, one=()=>S.mode==='One image', pool=SPECS.image_collage_sheet.input.sample;
  const canvas=()=>{ const c=S.c, n=Math.max(1,S.files.length), rows=Math.max(1,Math.ceil(n/c.columns)); return [2*c.padding+c.columns*c.cell_width+(c.columns-1)*c.gap,2*c.padding+rows*c.cell_height+(rows-1)*c.gap]; };
  const valid=()=>{ if(one()){ const c=S.c, ok=(x,a,b)=>Number.isInteger(x)&&x>=a&&x<=b;
      for(const [k,l,a,b] of [['columns','Columns',1,10],['cell_width','Width of each picture',16,4000],['cell_height','Height of each picture',16,4000],['gap','Space between',0,200],['padding','Space around the edge',0,400]]) if(!ok(c[k],a,b)) return `${l} must be a whole number from ${a} to ${b}.`;
      const [w,h]=canvas(); if(w>10000||h>10000||w*h>4e7) return `The picture would be ${w} × ${h} px, which is too big. Use smaller pictures or fewer columns.`;
      if(S.files.length&&S.files.length<2) return 'Choose 2 to 50 images.'; }
    else { const p=S.p; if(!(p.columns>=1&&p.columns<=10)) return 'Columns must be a whole number from 1 to 10.'; if(!(p.rows>=1&&p.rows<=20)) return 'Rows must be a whole number from 1 to 20.'; }
    return ''; };
  const rebuild=()=>{ S.prev='Building preview…'; paintPv(); clearTimeout(S.pt); S.pt=setTimeout(()=>{ S.prev='Preview updated.'; if(st.spec===spec) paintPv(); },350); };
  const readout=()=>{ const p=S.p, n=S.files.length; if(one()){ const [w,h]=canvas(); return `Saves at ${w} × ${h} px`; } const pg=Math.max(1,Math.ceil(n/(p.columns*p.rows))); return `${pg} page${pg>1?'s':''} · ${p.columns*p.rows} per page`; };
  const pvHTML=()=>`<h2>Preview${S.prev?` · <span class="faint" style="font-weight:400">${esc(S.prev)}</span>`:''}</h2>${preview()}<p class="faint" style="font-size:12px;margin-top:10px">${one()?'A smaller preview. The saved picture is full size.':'The first page, as it will print.'}</p>`;
  const paintPv=()=>{ const a=$('#fi-pvb',v), b=$('#fi-read',v), c=$('#fi-cerr',v); if(a){ a.innerHTML=pvHTML(); hydrate(a); } if(b) b.textContent=readout(); if(c){ c.innerHTML=fiErr(valid()); hydrate(c); } bar(); };
  const preview=()=>{ if(!S.files.length) return `<div class="fi-empty">${ico('grid')}<span>Add images to see the preview.</span></div>`;
    if(one()){ const c=S.c, [w,h]=canvas(), sc=Math.min(420/w,300/h);
      return `<div class="fi-cv" style="width:${w*sc}px;height:${h*sc}px;padding:${c.padding*sc}px;gap:${c.gap*sc}px;grid-template-columns:repeat(${c.columns},1fr);grid-auto-rows:${c.cell_height*sc}px;background:${c.background}">${S.files.map(f=>`<div class="fi-cell">${fiPhoto(f.name,c.fit==='Cover'?'':'width:80%;height:80%;margin:auto')}</div>`).join('')}</div>`; }
    const p=S.p, land=p.orientation==='Landscape', per=p.columns*p.rows, pw=land?300:212, ph=land?212:300;
    return `<div class="fi-page" style="width:${pw}px;height:${ph}px;grid-template-columns:repeat(${p.columns},1fr);grid-template-rows:repeat(${p.rows},1fr)">${S.files.slice(0,per).map(f=>`<div class="fi-pc">${fiPhoto(f.name,'flex:1')}${p.names?`<span>${esc(f.name)}</span>`:''}</div>`).join('')}</div>`; };
  const draw=()=>{
    const err=valid(), n=S.files.length, lim=one()?50:200;
    const list=n?`<div class="flist fi-clist">${S.files.map((f,i)=>`<div class="frow" draggable="true" data-ci="${i}"><span class="n">${i+1}</span><span class="grip" title="Drag to reorder">${ico('grip')}</span>${fiPhoto(f.name,'width:30px;height:30px;border-radius:6px;flex:none')}<div class="fn"><b>${esc(f.name)}</b><span>${esc(f.meta)}</span></div><span class="fi-racts"><a class="row-act" data-fi="up" data-ix="${i}" title="Move up" aria-label="Move up">↑</a><a class="row-act" data-fi="down" data-ix="${i}" title="Move down" aria-label="Move down">↓</a><a class="row-act" data-fi="rm" data-ix="${i}" title="Remove" aria-label="Remove">×</a></span></div>`).join('')}</div>`:'';
    const c=S.c, p=S.p;
    const opts=one()?fiF.num('c:columns','Columns',c.columns,{min:1,max:10})+fiF.num('c:cell_width','Width of each picture (px)',c.cell_width,{min:16,max:4000})+fiF.num('c:cell_height','Height of each picture (px)',c.cell_height,{min:16,max:4000})+fiF.num('c:gap','Space between (px)',c.gap,{min:0,max:200})+fiF.num('c:padding','Space around the edge (px)',c.padding,{min:0,max:400})+fiF.sel('c:fit','Fit',[['Contain','Show the whole picture'],['Cover','Fill the space']],c.fit)+fiF.color('c:background','Background',c.background)+fiF.sel('c:format','Format',['PNG','JPEG','WebP'],c.format)
      :fiF.sel('p:page','Page',['A4','Letter'],p.page)+fiF.sel('p:orientation','Orientation',['Portrait','Landscape'],p.orientation)+fiF.num('p:columns','Columns',p.columns,{min:1,max:10})+fiF.num('p:rows','Rows',p.rows,{min:1,max:20})+fiF.sw('p:names','File names under each image',p.names)+fiF.sel('p:format','Output',[['PDF','PDF'],['ZIP','PNG pages in ZIP']],p.format);
    v.innerHTML=`<div class="tool wide fi-tools">${fiShell(spec,t,`<div class="fi-chead"><div class="seg" role="group" aria-label="Output"><button aria-pressed="${one()}" data-fk="mode" data-v="One image">One image</button><button aria-pressed="${!one()}" data-fk="mode" data-v="Pages (PDF)">Pages (PDF)</button></div><span class="faint">${n} image${n===1?'':'s'}</span>${n?`<button class="btn" data-fi="add" style="margin-left:auto">${ico('plus')}Add images</button>`:''}</div>
      <div class="fi-two fi-big"><div>${list||`<div class="drop" data-drop><span class="di">${ico('img')}</span><div><b>Add images</b><span>${FI_TYPES} · ${one()?'2 to 50 images':'1 to 200 images'} · drag a row to reorder</span></div><button class="btn" data-fi="add">${ico('plus')}Choose files…</button></div>`}
        <div class="card" style="margin-top:12px"><h2>${one()?'One image':'Pages'}</h2><div class="fields">${opts}</div><p class="mono faint fi-read" id="fi-read" aria-live="polite">${esc(readout())}</p><div id="fi-cerr">${fiErr(err)}</div></div></div>
        <div class="card fi-pv" id="fi-pvb">${pvHTML()}</div></div>
      ${fiErr(S.http||(S.bad?S.msg:''))}${fiDemo([['http','Server refuses (413)'],['few','Only one image']])}`)}</div>`;
    hydrate(v); bar();
  };
  const bar=()=>{ const n=S.files.length, err=valid(), c=S.c, p=S.p;
    const lbl=one()?'Save collage':p.format==='ZIP'?'Save ZIP':'Save PDF';
    ownBar(S.busy?'<span class="spin"></span>Building…':S.msg&&!S.bad?esc(S.msg):n?'Originals are unchanged.':'Add images to begin.',[{l:lbl,p:1,kc:['⌘','↩'],dis:!n||!!err||S.busy,fn:paidOr(t,t.n,()=>{ S.busy=true; S.msg=''; draw(); setTimeout(()=>{ S.busy=false; S.msg='Saved. Your originals are unchanged.'; S.bad=false; toast(`Saved ${one()?`collage.${{PNG:'png',JPEG:'jpg',WebP:'webp'}[c.format]}`:p.format==='ZIP'?'contact-sheet.zip':'contact-sheet.pdf'}`); if(st.spec===spec) draw(); },900); })}],S.msg&&!S.bad?'ok':'');
  };
  fiWire(v,spec,{draw,
    set:(k,val)=>{ if(k==='mode'){ S.mode=val; if(one()&&S.files.length>50) S.files=S.files.slice(0,50); rebuild(); return; } const [g,f]=k.split(':'); if(val==='!') val=!S[g][f]; S[g][f]=val; S.msg=''; rebuild(); },
    act:(k,el)=>{ const i=+(el&&el.dataset.ix);
      if(k==='add'){ const lim=one()?50:200, more=pool.map((f,j)=>({...f,name:S.files.length>=pool.length?f.name.replace(/(\d+)\./,(m,d)=>String(+d+S.files.length).padStart(2,'0')+'.'):f.name})); S.files=[...S.files,...more].slice(0,lim); S.msg=''; S.http=''; rebuild(); return draw(); }
      if(k==='up'&&i>0) [S.files[i-1],S.files[i]]=[S.files[i],S.files[i-1]];
      if(k==='down'&&i<S.files.length-1) [S.files[i+1],S.files[i]]=[S.files[i],S.files[i+1]];
      if(k==='rm') S.files.splice(i,1);
      rebuild(); draw(); },
    demo:k=>{ if(k==='http') S.http=S.http?'':FI_HTTP[1][1]; if(k==='few'){ S.files=pool.slice(0,1); S.mode='One image'; } }});
  v.onchange=(o=>e=>{ if(e.target.type==='number') return paintPv(); o(e); if(e.target.type==='color') draw(); })(v.onchange);
  v.ondragstart=e=>{ const r=e.target.closest('[data-ci]'); if(r){ S.drag=+r.dataset.ci; e.dataTransfer.effectAllowed='move'; } };
  v.ondragover=e=>{ if(e.target.closest('[data-ci]')) e.preventDefault(); };
  v.ondrop=e=>{ const r=e.target.closest('[data-ci]'); if(!r||S.drag==null) return; e.preventDefault(); const to=+r.dataset.ci, [m]=S.files.splice(S.drag,1); S.files.splice(to,0,m); S.drag=null; rebuild(); draw(); };
  draw();
};

/* ══ App & web icons ══ */
BESPOKE['img-icons']=(spec,v,t)=>{
  const ts=tstate(spec); if(!ts.fi) ts.fi={file:null,web:true,win:false,mac:false,fit:'Pad transparent',msg:'',bad:false};
  const S=ts.fi, SZ={web:['favicon.ico 16, 32, 48','favicon-16x16.png','favicon-32x32.png','android-chrome-192x192.png','android-chrome-512x512.png','apple-touch-icon.png 180'],win:['app.ico 16, 24, 32, 48, 64, 128, 256'],mac:['icon_16x16 … icon_512x512@2x (16–1024 px)']};
  const draw=()=>{ const f=S.file, none=!S.web&&!S.win&&!S.mac;
    const inner=!f?`<div class="drop fi-tall" data-drop><span class="di">${ico('img')}</span><div><b>Build favicons, Windows .ico and macOS .iconset sizes in one ZIP.</b><span>${FI_TYPES} · up to 64 MB · a square image of 1024 px or more looks sharpest</span></div><button class="btn" data-fi="pick">${ico('plus')}Choose image</button></div>`
      :`<div class="fi-fbar">${fiPhoto(f.name,'width:40px;height:40px;border-radius:9px;flex:none')}<div><b>${esc(f.name)}</b><span class="mono faint">${esc(f.meta)}</span></div><a class="link" data-fi="pick" style="margin-left:auto">Change image</a></div>
       <div class="card" style="margin-top:12px"><h2>Platforms</h2>${fiF.ck('web','Web (favicon 16–48, PNG 16–512, apple-touch 180)',S.web,'web/favicon.ico, favicon PNGs, android-chrome 192 and 512, apple-touch-icon')}${fiF.ck('win','Windows (app.ico 16–256)',S.win)}${fiF.ck('mac','macOS (.iconset folder 16–1024)',S.mac,'.icns is not built. Run iconutil on a Mac to convert the .iconset folder.')}
       <div class="fields" style="margin-top:8px">${fiF.sel('fit','Fit',['Pad transparent','Crop centre'],S.fit)}</div></div>
       <div class="card"><h2>In the ZIP</h2>${none?`<p class="faint" style="font-size:13px">Choose at least one platform.</p>`:`<div class="rlist">${['web','win','mac'].filter(k=>S[k]).flatMap(k=>SZ[k].map(x=>`<div class="li"><b>${{web:'web/',win:'windows/',mac:'macos/icon.iconset/'}[k]}${esc(x)}</b></div>`)).join('')}</div>`}</div>
       ${S.mac&&f.w<1024?`<div class="rnote" style="border-radius:10px;margin-top:12px">${ico('info')}<span>Enlarged sizes (edges may look soft): 1024</span></div>`:''}${fiErr(S.bad?S.msg:'')}`;
    v.innerHTML=`<div class="tool wide fi-tools">${fiShell(spec,t,inner+fiDemo([['http','Server refuses (415)']]))}</div>`; hydrate(v);
    ownBar(S.msg&&!S.bad?esc(S.msg):f?'Originals are unchanged.':'Choose an image to begin.',[{l:'Save ZIP',p:1,kc:['⌘','↩'],dis:!f,fn:paidOr(t,t.n,()=>{ if(none){ S.msg='Choose at least one platform.'; S.bad=true; return draw(); } S.msg='ZIP saved.'; S.bad=false; toast(`Saved ${f.name.replace(/\.[^.]+$/,'')}-icons.zip`); draw(); })}],S.msg&&!S.bad?'ok':'');
  };
  fiWire(v,spec,{draw,set:(k,val)=>{ S[k]=val==='!'?!S[k]:val; S.msg=''; },act:k=>{ if(k==='pick'){ S.file=fiParse(spec.input.sample[0]); S.msg=''; draw(); } },demo:k=>{ S.msg=FI_HTTP[2][1]; S.bad=true; }});
  draw();
};

/* ══ Image ↔ data URI ══ */
BESPOKE['img-datauri']=(spec,v,t)=>{
  const ts=tstate(spec); if(!ts.fi) ts.fi={dir:'Image → URI',file:null,busy:false,uri:'',msg:'',bad:false};
  const S=ts.fi, URI='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAYAAABccqhmAAAACXBIWXMAAAsTAAALEwEAmpwYAAAgAElEQVR4nO3dd3xUVf7/8ffMpPeEdEINIfQqTZoCoqiIiIqKKCrq2rCsrrr2uqvr6tq72BV1dXXtFRQQBKSDFOmhh/Q+5f7+IP6+6yrMQZJM5v5ez8fDPzIzkzvT3GR6nxbb8kncAzBRn2/3lHrY+Sv80fbe86ab7v2bPDW8KNoA8MwHZJHxFR4W5oAPMQdy5jKQ5UX6E7LQ0o3qLoVo7S+c8sWOVfN1PBc7cTnV1Vp2umuz5Y6ZY3cdtTfDH7ETv9fCsD/GlvaTGuvSH4HbtXt1PR9mMV+6F0Kk3B3Kq7AJc9bzm/qX9Pt1Vm2q4fbDRaAOAsgJnNe9KnfaB1efvH2/7T2Dsz…';
  const check=s=>{ s=s.trim(); if(!s) return ['','']; if(s.length>11184900) return ['bad','This data URI is too large for this tool.']; if(!s.startsWith('data:image/')) return ['bad','Paste a data URI that starts with data:image/.']; if(!/^data:image\/(png|jpeg|webp|gif|bmp|tiff|svg\+xml);base64,/.test(s)) return ['bad','Only base64 image data URIs (PNG, JPEG, WebP, GIF, BMP, TIFF or SVG) are supported.']; return ['ok','Looks like an image data URI.']; };
  const draw=()=>{ const enc=S.dir==='Image → URI', f=S.file, [tone,line]=check(S.uri);
    const head=`<div class="fields" style="margin-bottom:14px">${fiF.sel('dir','Direction',['Image → URI','URI → Image'],S.dir)}</div>`;
    const inner=enc?(!f?`<div class="drop fi-tall" data-drop><span class="di">${ico('code')}</span><div><b>Encode an image as base64 text. SVG is never previewed.</b><span>${FI_TYPES} or SVG · up to 8 MB</span></div><button class="btn" data-fi="pick">${ico('plus')}Choose image</button></div>${fiErr(S.bad?S.msg:'')}`
        :`<div class="fi-fbar">${fiPhoto(f.name,'width:40px;height:40px;border-radius:9px;flex:none')}<div><b>${esc(f.name)}</b><span class="mono faint">${S.busy?'Encoding image as text…':`image/png · ${f.bytes.toLocaleString('en-GB')} bytes → ${Math.ceil(f.bytes/3)*4+22} characters of text.`}</span></div><a class="link" data-fi="pick" style="margin-left:auto">Change image</a></div>${S.busy?'':`<textarea class="ta mono fi-uri" readonly aria-label="Data URI">${esc(URI)}</textarea>`}`)
      :`<div class="fld"><label for="fi-uri">Data URI</label><textarea class="ta mono fi-uri" id="fi-uri" data-fiin="uri" placeholder="data:image/png;base64,…" spellcheck="false">${esc(S.uri)}</textarea><div class="help fi-chk" data-tone="${tone}" aria-live="polite">${esc(line||'Paste a data URI that starts with data:image/.')}</div></div>${tone==='ok'&&!/svg/.test(S.uri.slice(0,30))?`<div class="fi-fbar">${fiPhoto('decoded','width:64px;height:64px;border-radius:9px;flex:none')}<span class="faint">decoded-image.png · preview</span></div>`:''}`;
    v.innerHTML=`<div class="tool wide fi-tools">${fiShell(spec,t,head+inner+fiDemo([['big','A 9 MB image']]))}</div>`; hydrate(v); bar();
  };
  const bar=()=>{ const enc=S.dir==='Image → URI', ok=check(S.uri)[0]==='ok';
    if(enc) ownBar(S.msg&&!S.bad?esc(S.msg):'Read on this Mac · nothing uploaded',[{l:'Save .txt',dis:!S.file||S.busy,fn:paidOr(t,t.n,()=>{ S.msg='Text saved.'; toast(`Saved ${S.file.name.replace(/\.[^.]+$/,'')}-data-uri.txt`); bar(); })},{l:'Copy URI',p:1,dis:!S.file||S.busy,fn:paidOr(t,t.n,()=>{ S.msg='Data URI copied.'; toast('Data URI copied.'); bar(); })}],S.msg&&!S.bad?'ok':'');
    else ownBar(S.msg?esc(S.msg):'Read on this Mac · nothing uploaded',[{l:'Save image',p:1,dis:!ok,fn:paidOr(t,t.n,()=>{ const svg=/svg/.test(S.uri.slice(0,30)); S.msg='Image saved.'; toast(`Saved decoded-image.${svg?'svg':'png'}${svg?' as a download':''}`); bar(); })}],S.msg?'ok':''); };
  fiWire(v,spec,{draw,set:(k,val)=>{ S[k]=val; S.msg=''; S.bad=false; },
    act:(k,el)=>{ if(k==='pick'){ S.file=fiParse(spec.input.sample[0]); S.file.bytes=Math.min(S.file.bytes,48213); S.busy=true; S.msg=''; S.bad=false; draw(); setTimeout(()=>{ S.busy=false; if(st.spec===spec) draw(); },500); }
      if(k==='input:uri'){ S.uri=el.value; S.msg=''; const [tone,line]=check(S.uri), h=$('.fi-chk',v); if(h){ h.dataset.tone=tone; h.textContent=line||'Paste a data URI that starts with data:image/.'; } bar(); } },
    demo:k=>{ S.dir='Image → URI'; S.file=null; S.msg='The image exceeds the supported 8 MB binary limit.'; S.bad=true; }});
  draw();
};

/* ══ Compare images ══ */
BESPOKE['img-compare']=(spec,v,t)=>{
  const ts=tstate(spec); if(!ts.fi) ts.fi={a:null,b:null,mode:'Side by side',op:50,th:8,mis:false,scaled:false,msg:''};
  const S=ts.fi, smp=spec.input.sample||[{name:'homepage-before.png',meta:'1440 × 900'},{name:'homepage-after.png',meta:'1440 × 900'}];
  const stats=()=>{ const tot=1440*900, ch=Math.round(tot*Math.max(0,.0412-(S.th-8)*.00016)); return {tot,ch,p:(ch/tot*100).toFixed(2)}; };
  const draw=()=>{ const A=S.a,B=S.b, both=A&&B, mm=both&&S.mis&&!S.scaled, s=stats();
    const pick=(k,l)=>{ const f=S[k]; return f?`<div class="fi-fbar">${fiPhoto(f.name,'width:34px;height:34px;border-radius:7px;flex:none')}<div><b>${k==='a'?'First':'Second'} · ${esc(f.name)}</b><span class="mono faint">${esc(f.meta)}</span></div><a class="link" data-fi="pick" data-k="${k}" style="margin-left:auto" aria-label="Change the ${k==='a'?'first':'second'} image">Change</a></div>`:`<div class="drop fi-drop2" data-drop><span class="di">${ico('img')}</span><div><b>${l}</b><span>JPEG, PNG, WebP, HEIC and more</span></div><button class="btn" data-fi="pick" data-k="${k}">Choose image…</button></div>`; };
    let view='';
    if(!both) view=`<p class="faint" style="font-size:13px;margin-top:10px">Choose two images to compare them on this device. Up to 64 MB combined.</p>`;
    else if(mm) view=`<div class="errline" role="alert">${ico('info')}<span><b>The images are different sizes.</b> The first is 1440 × 900 and the second is 1280 × 800. They need the same size to be compared. <a class="link" data-fi="scale">Make the second fit the first</a></span></div>`;
    else { const img=(n,st2)=>fiPhoto(n,st2);
      view=`<div class="ttabs" role="tablist" style="margin-top:14px">${['Side by side','Overlay','Difference'].map(m=>`<button role="tab" aria-selected="${m===S.mode}" data-fk="mode" data-v="${m}">${m}</button>`).join('')}</div>
      ${S.mode==='Side by side'?`<div class="fi-figs">${[A,B].map((f,i)=>`<figure class="fi-fig"><div class="fi-figbox" style="aspect-ratio:16/10">${img(f.name)}</div><figcaption>${i?'Second':'First'} · ${esc(f.name)}</figcaption></figure>`).join('')}</div>`
       :S.mode==='Overlay'?`<div class="fi-figbox fi-ov" style="aspect-ratio:16/10">${img(A.name)}<div style="position:absolute;inset:0;opacity:${S.op/100}">${img(B.name)}</div></div><div class="fields" style="margin-top:12px"><div class="fld"><label>How much of the second picture shows</label><div class="rng"><input type="range" min="0" max="100" value="${S.op}" data-fk="op" aria-label="How much of the second picture shows"><output>${S.op}%</output></div></div></div>`
       :`<div class="fi-figbox fi-diff" style="aspect-ratio:16/10"><i style="left:58%;top:12%;width:30%;height:22%"></i><i style="left:8%;top:64%;width:20%;height:9%"></i></div>
         <div class="fields" style="margin-top:12px"><div class="fld"><label>Ignore small color changes</label><div class="rng"><input type="range" min="0" max="255" value="${S.th}" data-fk="th" aria-label="Ignore small color changes"><output>${fiPct(S.th)}</output></div><div class="help">Higher skips more of the small changes, such as the ones saving a JPEG makes.</div></div></div>
         ${s.ch?`<div class="stats" style="margin-top:12px"><div><span>of the picture changed</span><b>${s.p}%</b></div><div><span>dots changed, of ${s.tot.toLocaleString()}</span><b>${s.ch.toLocaleString()}</b></div><div><span>biggest color change</span><b>${fiPct(Math.max(S.th+1,214))}</b></div></div><p class="faint" style="font-size:12.5px;margin-top:8px">All the changes fit in an area of 1187 × 559, starting 82 from the left and 104 from the top.</p>`:`<p class="muted" style="margin-top:12px">No change found with this setting. Both pictures are 1440 × 900.</p>`}
         <div class="rnote" style="border-radius:10px;margin-top:10px">${ico('info')}<span>This compares the pictures dot by dot. It can’t say whether they look the same to a person.</span></div>`}`; }
    setHtml(v,`<div class="tool wide fi-tools">${fiShell(spec,t,`<div class="pair">${pick('a','First image')}${pick('b','Second image')}</div>${view}${fiDemo([['mis','B is a different size',S.mis]])}`)}</div>`); hydrate(v);
    ownBar(mm?'Waiting for a choice.':S.msg?esc(S.msg):'Not kept in Activity.',[{l:'Save difference image',p:1,dis:!both||mm,fn:paidOr(t,t.n,()=>{ if(S.mode!=='Difference'&&!S.dsaved){ S.mode='Difference'; } if(!stats().ch){ S.msg='There is no difference image yet.'; return draw(); } S.msg='Difference image saved.'; toast(`Saved ${A.name.replace(/\.[^.]+$/,'')}-vs-${B.name.replace(/\.[^.]+$/,'')}-difference.png`); draw(); })}],S.msg==='Difference image saved.'?'ok':'');
  };
  fiWire(v,spec,{draw,set:(k,val)=>{ S[k]=k==='mode'?val:+val; S.msg=''; if(k==='op'){ const o=$('.fi-ov>div',v), out=$('output',v); if(o) o.style.opacity=val/100; if(out) out.textContent=val+'%'; } else if(k==='th'){ clearTimeout(S.tt); S.tt=setTimeout(draw,180); const out=$('output',v); if(out) out.textContent=fiPct(val); } },
    act:(k,el)=>{ if(k==='pick'){ const i=el.dataset.k==='a'?0:1; S[el.dataset.k]={...smp[i]}; S.scaled=false; S.msg=''; } if(k==='scale'){ S.scaled=true; S.mode='Difference'; } draw(); },
    demo:k=>{ S.mis=!S.mis; S.scaled=false; if(!S.a) S.a={...smp[0]}; if(!S.b) S.b={...smp[1]}; }});
  draw();
};

/* ══ Image to text ══ */
const FI_OCR=['Quarterly review · Q4 2026','Revenue  $1.24M  ▲ 12%','Active customers  8,412','Churn  2.1%','Export to CSV'];
BESPOKE['img-text']=(spec,v,t)=>{
  const ts=tstate(spec); if(!ts.fi) ts.fi={file:null,phase:'',text:'',err:'',fail:''};
  const S=ts.fi;
  const read=f=>{ S.file=f; S.phase='reading'; S.err=''; S.text=''; draw(); setTimeout(()=>{ if(!S.file) return; const F=S.fail;
      if(F==='na'){ S.phase='err'; S.err='Text reading isn’t available on this Mac.'; } else if(F==='blur'){ S.phase='err'; S.err='The text could not be read. Try a clearer image.'; } else if(F==='none'){ S.phase='none'; } else if(F==='big'){ S.phase='err'; S.err='Choose an image up to 64 MB.'; S.file=null; }
      else { S.phase='ready'; S.text=FI_OCR.join('\n'); } if(st.spec===spec) draw(); },900); };
  FI.ocrPaste=()=>read({name:'Pasted image',meta:'1440 × 900'});
  const draw=()=>{ const f=S.file;
    const inner=!f?`<div class="drop fi-tall" data-drop><span class="di">${ico('scan')}</span><div><b>Read the text in a screenshot, photo or scan on this Mac. Drop an image or paste one (⌘V).</b><span>JPEG, PNG, WebP, BMP, TIFF, GIF or HEIC · up to 64 MB</span></div><button class="btn" data-fi="pick">${ico('plus')}Choose image</button></div>${fiErr(S.err)}`
      :`<div class="fi-two fi-ocr"><div class="card"><h2>${esc(f.name)} <a class="link" data-fi="pick" style="float:right;font-weight:400">Change image</a></h2><div class="fi-figbox" style="aspect-ratio:16/10">${fiPhoto(f.name)}</div></div>
        <div class="fld"><label for="fi-ocrt">Recognised text</label><textarea class="ta" id="fi-ocrt" rows="12" data-fiin="text" ${S.phase==='ready'?'':'disabled'} placeholder="${S.phase==='reading'?'Reading text…':''}" spellcheck="false">${esc(S.text)}</textarea>${fiErr(S.err)}</div></div>`;
    v.innerHTML=`<div class="tool wide fi-tools">${fiShell(spec,t,inner+fiDemo([['na','Text reading unavailable',S.fail==='na'],['blur','Unreadable image',S.fail==='blur'],['none','No text in the image',S.fail==='none'],['big','A 70 MB image',S.fail==='big']]))}</div>`; hydrate(v); bar();
  };
  const bar=()=>{ const n=S.text.split('\n').filter(x=>x.trim()).length, ok=S.phase==='ready'&&n;
    const s=S.phase==='reading'?'<span class="spin"></span>Reading text…':S.phase==='none'?'No text found in this image.':ok?`${n} line${n>1?'s':''} · English · read on this Mac with Apple Vision`:'Read on this Mac · nothing is uploaded';
    ownBar(s,[{l:'Download .txt',dis:!ok,fn:paidOr(t,t.n,()=>toast(`Saved ${(S.file.name==='Pasted image'?'image':S.file.name.replace(/\.[^.]+$/,''))}-text.txt`))},{l:'Copy text',p:1,dis:!ok,fn:paidOr(t,t.n,()=>toast('Text copied.'))}],ok?'ok':''); };
  fiWire(v,spec,{draw,set:()=>{},act:(k,el)=>{ if(k==='pick') read({...spec.input.sample[0]}); if(k==='input:text'){ S.text=el.value; bar(); } },
    demo:k=>{ S.fail=S.fail===k?'':k; if(S.file||k==='big') return read(S.file||{...spec.input.sample[0]}); }});
  draw();
};
/* ⌘V pastes an image into Image to text (and into an empty Image editor) when focus is not in a text field. */
document.addEventListener('keydown',e=>{
  if(!(e.metaKey||e.ctrlKey)||e.key.toLowerCase()!=='v'||st.view!=='tool'||!st.spec||/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if(st.spec.custom==='img-text'&&FI.ocrPaste){ e.preventDefault(); FI.ocrPaste(); }
  else if(st.spec.custom==='screenshot-editor'){ const p=$('#v-tool [data-se="paste"]'); if(p){ e.preventDefault(); p.click(); } }
},true);

/* ══ File inspector › Photo (EXIF viewer, Dominant colors) ══ */
BESPOKE['img-photo']=(spec,v,t)=>{
  const ts=tstate(spec); if(!ts.fi) ts.fi={file:null,loc:false};
  const S=ts.fi, pal=spec.id==='image_palette'?['#1F3B57','#E8DCC4','#C2553D','#7A9E7E','#F5F1EA']:['#2E4A62','#D9C7A8','#8FA3B5','#F2EEE6','#4B3A2C'];
  const draw=()=>{ const f=S.file, cam=spec.id!=='image_palette';
    const inner=!f?`<div class="drop" data-drop><span class="di">${ico('file')}</span><div><b>Drop a file here, or choose one</b><span>Photos get a Photo card: JPEG, PNG, WebP, BMP, TIFF, GIF, HEIC or HEIF</span></div><button class="btn" data-fi="pick">${ico('plus')}Choose files…</button></div>`
      :`<div class="fi-fbar">${fiPhoto(f.name,'width:40px;height:40px;border-radius:9px;flex:none')}<div><b>${esc(f.name)}</b><span class="mono faint">${esc(f.meta)}</span></div><a class="link" data-fi="pick" style="margin-left:auto">Choose another</a></div>
      <div class="card" style="margin-top:12px"><h2>Photo</h2><div class="kv">${cam?`<div class="row"><span>Taken</span><b>14 Sept 2026, 18:42</b></div><div class="row"><span>Camera</span><b>Apple iPhone 15 Pro · 24 mm · f/1.8 · 1/120 s · ISO 80</b></div>`:''}
        <div class="row"><span>Size</span><b>${cam?'4032 × 3024 · 72 DPI':'2400 × 1600'}</b></div>
        <div class="row"><span>Location</span><b>${!cam?'None':S.loc?`51.5194° N, 0.1270° W <a class="link" data-fi="loc">Hide</a>`:`Hidden <a class="link" data-fi="loc">Show</a>`}</b></div>
        <div class="row"><span>Colors</span><b class="fi-pal">${pal.map(c=>`<i style="background:${c}" title="${c}"></i>`).join('')}<a class="link" data-fi="hex">Copy HEX</a></b></div></div>
        <p class="faint" style="font-size:12.5px;margin-top:10px">Remove location and camera info: <a class="link" data-fi="clean">Make a clean copy…</a></p></div>
      <div class="card"><h2>What it is</h2><div class="kv"><div class="row"><span>Real type</span><b>${cam?'HEIC · image/heic':'PNG · image/png'}</b></div><div class="row"><span>Modified</span><b>14 Sept 2026, 18:42</b></div><div class="row"><span>Permissions</span><b>You can read and write · rw-r--r--</b></div></div></div>`;
    v.innerHTML=`<div class="tool wide" style="max-width:820px">${lockLine(t)}<p class="lede">${esc(spec.lede)}</p>${inner}</div>`; hydrate(v);
    ownBar(f?'Read on this Mac · the file isn’t changed':'Choose a photo to begin',[]);
  };
  fiWire(v,spec,{draw,set:()=>{},act:k=>{
    if(k==='pick'){ S.file={...spec.input.sample[0]}; S.loc=false; }
    if(k==='loc') S.loc=!S.loc;
    if(k==='hex'){ toast('Colors copied to clipboard.'); return; }
    if(k==='clean'){ FI.handoff={to:'image_batch',files:[{name:S.file.name,meta:spec.id==='image_palette'?'2400 × 1600 · 1.8 MB':'4032 × 3024 · 2.9 MB'}]}; delete tstate(SPECS.image_batch).fi; return openTool('image_batch'); }
    draw(); }});
  draw();
};

/* ══ QR code ══ */
BESPOKE.qr=(spec,v,t)=>{
  const ts=tstate(spec); if(!ts.fi) ts.fi={logo:null,net:true,msg:'',bad:false};
  const S=ts.fi, V=ts.values, COL={Black:'#111111',Navy:'#1e3a8a',Green:'#166534',Maroon:'#7f1d1d'};
  const H={Link:'Point a phone camera at it to open the link.','Wi-Fi':'Point a phone camera at it to join. The password is not saved anywhere.',Text:'Point a phone camera at it to read the text.',Contact:'Needs a name, phone or email.',Email:'Point a phone camera at it to write the email.'};
  const txt=(k,l,ph,type)=>fiF.text(k,l,V[k],{ph,max:2953,type});
  const draw=()=>{ const kind=V.kind||'Link';
    let f='';
    if(kind==='Link') f=txt('url','Link','https://example.com');
    if(kind==='Wi-Fi') f=txt('ssid','Network name','Studio-5G')+(S.net?`<p class="fi-under"><a class="link" data-fi="net">Use this Mac's network</a></p>`:'')+txt('password','Password','','password')+fiF.sel('security','Security',['WPA2/WPA3','WEP','No password'],V.security);
    if(kind==='Text') f=`<div class="fld fi-wide"><label>Text</label><textarea class="ta" data-fk="text" maxlength="2953" placeholder="Type or paste text" style="min-height:90px">${esc(V.text||'')}</textarea></div>`;
    if(kind==='Contact') f=txt('name','Name','Ada Lovelace')+txt('phone','Phone','+44 20 7946 0000')+txt('email','Email','ada@example.com')+txt('company','Company','');
    if(kind==='Email') f=txt('to','To','name@example.com')+txt('subject','Subject','')+`<div class="fld fi-wide"><label>Message</label><textarea class="ta" data-fk="body" maxlength="2953" style="min-height:80px">${esc(V.body||'')}</textarea></div>`;
    v.innerHTML=`<div class="tool wide" style="max-width:900px"><p class="lede">${esc(spec.lede)}</p><div class="fi-two fi-qr"><div><div class="card">${fiF.seg('kind','What the code holds',['Link','Wi-Fi','Text','Contact','Email'],kind)}<div class="fields" style="margin-top:10px">${f}</div><p class="help" style="font-size:12px;color:var(--ink-3);margin-top:6px">${esc(H[kind])}</p></div>
      <div class="card"><div class="fields">${fiF.sel('size','Size',[['Small','Small 256 px'],['Medium','Medium 512 px'],['Large','Large 1024 px']],V.size)}${fiF.sel('color','Color',['Black','Navy','Green','Maroon'],V.color)}${fiF.sel('save','Save as',['PNG','SVG'],V.save)}</div>
      <p style="margin-top:10px;font-size:13px">${S.logo?`${esc(S.logo)} in the centre · error correction H · <a class="link" data-fi="logo">Remove logo</a>`:`<a class="link" data-fi="logo">Add a logo…</a> <span class="faint">PNG, JPEG, SVG or WebP up to 1 MB</span>`}</p></div>${fiErr(S.bad?S.msg:'')}</div>
      <div class="card fi-qrv" id="fi-qrv"></div></div>${fiDemo([['badlogo','A logo over 1 MB'],['nonet','Wi-Fi name not readable',!S.net]])}<p class="faint" style="font-size:12px;margin-top:10px">A logo covers the middle of the code, so the code uses the strongest error correction (H).</p></div>`;
    hydrate(v); paint();
  };
  const payload=()=>{ try{ const r=spec.compute?spec.compute(V):null; return r&&r.kind==='image'?r:null; }catch(_){ return null; } };
  const paint=()=>{ const el=$('#fi-qrv',v); if(!el) return; const r=payload();
    el.innerHTML=r?`${imageHTML({title:'qr'},spec,{values:{color:COL[V.color]||'#111111'},text:r.text+(S.logo||'')}).replace('</svg>',S.logo?'<rect x="9.5" y="9.5" width="6" height="6" fill="#fff"/><rect x="10.5" y="10.5" width="4" height="4" rx="1" fill="'+(COL[V.color]||'#111')+'"/></svg>':'</svg>')}<p class="mono faint" style="font-size:12px;margin-top:10px">${{Small:256,Medium:512,Large:1024}[V.size]} × ${{Small:256,Medium:512,Large:1024}[V.size]} px · error correction ${S.logo?'H':'M'}</p>`:`<div class="fi-empty">${ico('qr')}<span>Fill in the fields to see the code.</span></div>`;
    hydrate(el);
    ownBar(S.msg&&!S.bad?esc(S.msg):r?'Updates as you type':'Fill in the fields to see the code.',[{l:'Copy image',dis:!r,fn:()=>{ S.msg='Image copied. Paste it into a document.'; toast(S.msg); paint(); }},{l:'Save PNG or SVG…',p:1,dis:!r,fn:()=>{ S.msg=`Saved qr-code.${V.save==='SVG'?'svg':'png'}.`; toast(S.msg); paint(); }}],S.msg&&!S.bad?'ok':'');
  };
  fiWire(v,spec,{draw,
    set:(k,val,big)=>{ V[k]=val; S.msg=''; if(big||k==='kind') return; clearTimeout(S.qt); S.qt=setTimeout(paint,150); },
    act:k=>{ if(k==='net'){ V.ssid='Studio-5G'; draw(); const p=$('[data-fk="password"]',v); if(p) p.focus(); return; } if(k==='logo'){ S.logo=S.logo?null:'logo.png'; S.msg=''; S.bad=false; draw(); } },
    demo:k=>{ if(k==='badlogo'){ S.logo=null; S.msg='Choose a PNG, JPEG, SVG or WebP logo up to 1 MB.'; S.bad=true; } if(k==='nonet') S.net=!S.net; }});
  draw();
};

/* ══ Media Toolkit ══ */
const MT_N={image:['image','images'],video:['video','videos'],pdf:['PDF','PDFs'],audio:['audio file','audio files']};
const MT_L={image:'Images',video:'Video',pdf:'PDF',audio:'Audio'};
const MT_POS=[['top-left','Top left'],['top-right','Top right'],['center','Centre'],['bottom-left','Bottom left'],['bottom-right','Bottom right']];
const MT_OPS={
  image:[
    {id:'optimize',t:'Make smaller',h:'Fewer MB',op:'Optimize image',v:'Compress',x:.42,f:[{k:'quality',l:'Quality',d:82,min:1,max:100},{k:'meta',l:'Keep metadata',t:'sw',d:false}]},
    {id:'convert',t:'Convert',h:'JPG, PNG, WebP…',op:'Convert image',v:'Convert',x:.8,f:[{k:'fmt',l:'Result format',t:'sel',d:'WebP',o:['PNG','JPEG','WebP','BMP','TIFF','ICO','PDF','AVIF','JPEG XL']},{k:'quality',l:'Quality',d:90,min:1,max:100}]},
    {id:'fit',t:'Fit to a size',h:'Under a size limit',op:'Fit image to size',v:'Fit',x:.5,f:[{k:'target',l:'Target size (MB)',d:2,min:0.000001,max:32768,step:'any'},{k:'qmin',l:'Minimum quality',d:30,min:1,max:100},{k:'qmax',l:'Maximum quality',d:90,min:1,max:100}]},
    {id:'resize',t:'Resize',h:'Maximum width and height',op:'Resize image',v:'Resize',x:.35,f:[{k:'w',l:'Maximum width (px)',d:1600,min:1,max:10000},{k:'h',l:'Maximum height (px)',d:1600,min:1,max:10000}]},
    {id:'crop',t:'Crop',h:'Keep one part',op:'Crop image',v:'Crop',x:.3,help:'Crop coordinates are image pixels. The rectangle must fit inside each file.',f:[{k:'x',l:'Left (px)',d:0,min:0,max:40000},{k:'y',l:'Top (px)',d:0,min:0,max:40000},{k:'w',l:'Width (px)',d:1000,min:1,max:40000},{k:'h',l:'Height (px)',d:1000,min:1,max:40000}]},
    {id:'strip',t:'Remove metadata',h:'GPS, camera',op:'Remove image metadata',v:'Clean',x:.98,f:[]},
    {id:'watermark',t:'Watermark',h:'Text or logo',op:'Add text watermark',v:'Watermark',x:1.02,wm:1,f:[]}],
  video:[
    {id:'optimize',t:'Make smaller',h:'Fewer MB, or another format',op:'Optimize / convert video',v:'Compress',x:.3,f:[{k:'fmt',l:'Result format',t:'sel',d:'MP4 (.m4v)',o:['MP4 (.m4v)','MOV','MP4','WebM','HEVC (x265)','AV1'],help:'Formats this Mac can encode.'},{k:'q',l:'Quality',t:'seg',d:'Balanced',o:['Smaller','Balanced','Higher']}]},
    {id:'fit',t:'Fit to a size',h:'Under a size limit',op:'Fit video to size',v:'Fit',x:.4,f:[{k:'fmt',l:'Result format',t:'sel',d:'MP4 (.m4v)',o:['MP4 (.m4v)','MOV','MP4','WebM']},{k:'q',l:'Quality',t:'seg',d:'Balanced',o:['Smaller','Balanced','Higher']},{k:'target',l:'Target size (MB)',d:20,min:0.000001,max:32768,step:'any'}]},
    {id:'hevc',t:'Convert to HEVC',h:'Smaller, modern',op:'Convert video to HEVC',v:'Convert',x:.55,f:[]},
    {id:'gif',t:'Make a GIF',h:'Short clip',op:'Convert video to GIF',v:'Convert',x:.4,f:[{k:'w',l:'Maximum width (px)',d:720,min:16,max:1920},{k:'fps',l:'Frames per second',d:15,min:1,max:60},{k:'dur',l:'Maximum duration (seconds)',d:30,min:1,max:60}]},
    {id:'resize',t:'Resize',h:'Pixels',op:'Resize video',v:'Resize',x:.45,f:[{k:'w',l:'Maximum width (px)',d:1280,min:1,max:10000},{k:'h',l:'Maximum height (px)',d:720,min:1,max:10000}]},
    {id:'crop',t:'Crop',h:'Keep one part',op:'Crop video',v:'Crop',x:.6,help:'Crop coordinates are video pixels. The rectangle must fit inside each file.',f:[{k:'x',l:'Left (px)',d:0,min:0,max:40000},{k:'y',l:'Top (px)',d:0,min:0,max:40000},{k:'w',l:'Width (px)',d:1280,min:1,max:40000},{k:'h',l:'Height (px)',d:720,min:1,max:40000}]},
    {id:'speed',t:'Change speed',h:'0.25× to 4×',op:'Change video speed',v:'',x:.9,f:[{k:'speed',l:'Speed (%)',d:100,min:25,max:400}]},
    {id:'mute',t:'Remove audio',h:'Silent copy',op:'Remove video audio',v:'Mute',x:.93,f:[]},
    {id:'strip',t:'Remove metadata',h:'Location, device',op:'Remove video metadata',v:'Clean',x:.99,f:[]},
    {id:'watermark',t:'Watermark',h:'Logo',op:'Add video watermark',v:'Watermark',x:1.02,wm:2,f:[]}],
  pdf:[
    {id:'lossless',t:'Make smaller',h:'Keeps text and links',op:'Lossless PDF compression',v:'Compress',x:.78,f:[{k:'profile',l:'Compression profile',t:'sel',d:'balanced',o:[['fast','Fast'],['balanced','Balanced'],['maximum','Maximum']]}]},
    {id:'visual',t:'Make much smaller',h:'Pages become pictures',op:'Visual PDF compression',v:'Compress',x:.35,warn:'This turns every page into a picture. Text can no longer be selected, and links, forms and signatures stop working. Check the new copy before you share it. Your original is unchanged.',f:[{k:'quality',l:'Quality',d:75,min:1,max:100},{k:'dpi',l:'Resolution (DPI)',d:150,min:72,max:300}]},
    {id:'fit',t:'Fit to a size',h:'Under a size limit',op:'Fit PDF to size',v:'Fit',x:.5,warn:'This turns every page into a picture. Text can no longer be selected, and links, forms and signatures stop working. Check the new copy before you share it. Your original is unchanged.',f:[{k:'target',l:'Target size (MB)',d:10,min:0.000001,max:32768,step:'any'},{k:'quality',l:'Quality',d:75,min:1,max:100},{k:'dpi',l:'Resolution (DPI)',d:150,min:72,max:300}]},
    {id:'fitpages',t:'Fit pages',h:'A4, Letter, mobile',op:'Fit PDF pages',v:'Fit',x:1,warn:'This changes each page boundary to the selected size and hides content outside it. Check every page before sharing. Your original is unchanged.',f:[{k:'size',l:'Page size',t:'sel',d:'a4',o:[['a4','A4'],['letter','Letter'],['mobile','Mobile'],['tablet','Tablet']]}]},
    {id:'uncrop',t:'Restore crop',h:'Undo Fit pages',op:'Restore PDF crop',v:'Restore',x:1,f:[]}],
  audio:[
    {id:'optimize',t:'Make smaller',h:'Fewer MB, or another format',op:'Optimize / convert audio',v:'Compress',x:.55,f:[{k:'fmt',l:'Result format',t:'sel',d:'M4A',o:['M4A','WAV','AIFF','FLAC','MP3']},{k:'br',l:'Audio bitrate (kbps)',d:192,min:32,max:640}]},
    {id:'convert',t:'Convert',h:'M4A, WAV, FLAC…',op:'Convert audio',v:'Convert',x:.9,f:[{k:'fmt',l:'Result format',t:'sel',d:'M4A',o:['M4A','WAV','AIFF','FLAC','MP3']},{k:'br',l:'Audio bitrate (kbps)',d:192,min:32,max:640}]},
    {id:'fit',t:'Fit to a size',h:'Under a size limit',op:'Fit audio to size',v:'Fit',x:.5,f:[{k:'target',l:'Target size (MB)',d:10,min:0.000001,max:32768,step:'any'},{k:'br',l:'Audio bitrate (kbps)',d:192,min:32,max:640}]},
    {id:'normalize',t:'Normalize loudness',h:'Even volume',op:'Normalize loudness',v:'Normalize',x:1,f:[{k:'lufs',l:'Loudness (LUFS)',d:-14,min:-24,max:-5,step:0.1}]},
    {id:'artwork',t:'Resize artwork',h:'Cover image',op:'Resize embedded artwork',v:'Resize artwork of',x:.97,f:[{k:'edge',l:'Maximum artwork edge (px)',d:1024,min:64,max:4096}]}]
};
const MT_WM={Text:[{k:'text',l:'Watermark text',t:'text',d:'OfficeKit',max:256},{k:'op',l:'Opacity (%)',d:70,min:1,max:100},{k:'pos',l:'Position',t:'sel',d:'bottom-right',o:MT_POS}],Logo:[{k:'place',l:'Placement',t:'sel',d:'bottom-right',o:[...MT_POS,['tile','Tile']]},{k:'margin',l:'Margin (%)',d:4,min:0,max:20},{k:'size',l:'Logo size (%)',d:18,min:5,max:60},{k:'op',l:'Opacity (%)',d:72,min:10,max:100}]};
const MT_SAMPLE=[{name:'product-shot.png',kind:'image',meta:'3.2 MB · 2400 × 1600 px',bytes:3.2e6},{name:'team-offsite.jpg',kind:'image',meta:'4.1 MB · 4032 × 3024 px',bytes:4.1e6},{name:'product-demo.mov',kind:'video',meta:'1920 × 1080 · 2:14',bytes:48e6},{name:'Pitch-deck.pdf',kind:'pdf',meta:'18 pages',bytes:12.4e6,pages:18},{name:'voice-memo.m4a',kind:'audio',meta:'1:48',bytes:1.7e6}];
function mtState(){
  if(FI.mt) return FI.mt;
  const task={}, set={}; for(const m in MT_OPS){ task[m]=MT_OPS[m][0].id; set[m]={}; MT_OPS[m].forEach(o=>{ set[m][o.id]={}; o.f.forEach(f=>set[m][o.id][f.k]=f.d); }); }
  const wm={variant:'Text'}; for(const g in MT_WM) MT_WM[g].forEach(f=>wm[g+'.'+f.k]=f.d);
  return FI.mt={files:[],sel:0,panel:false,kind:null,task,set,wm,logo:null,link:null,linkOpen:false,url:'',linkMsg:'',linkBad:false,checking:false,adv:false,phase:'idle',prog:0,res:[],msg:'',bad:false,caps:'loading',noLocal:false,demo:{},defaults:{},viewer:null,pdfPage:1,saved:{},handTo:'',pipe:null,
    auto:{pipes:[{name:'Web-ready images',media:'image',steps:['Resize image','Optimize image'],tpl:'{name}_web.{ext}'}],draft:{name:'',steps:[],tpl:''},dmsg:'',clip:false,clipMsg:'Monitoring is off. Clipboard contents are not read.',fpipe:'',folders:[],fmsg:'',zname:'',zpipe:'',zones:[],zmsg:'All zones start off. Enable one for this session to register its drop target.',hotkey:false,qa:false,q:'',latest:null}};
}
const mtOp=(m,id)=>(MT_OPS[m]||[]).find(o=>o.id===id);
BESPOKE['media-toolkit']=(spec,v,t)=>{
  const S=mtState(), ts=tstate(spec); if(!ts.tab) ts.tab='Prepare';
  if(S.caps==='loading') setTimeout(()=>{ S.caps='ready'; if(st.spec===spec&&ts.tab==='Prepare') draw(); },700);
  const on=()=>S.files.filter(f=>f.on);
  const kinds=()=>[...new Set(on().map(f=>f.kind))];
  const curKind=()=>{ const k=kinds(); if(!k.length) return (S.files[S.sel]||{}).kind||'image'; return k.includes(S.kind)?S.kind:k[0]; };
  const unavail=m=>S.noLocal&&(m==='video'||m==='audio')?'A local engine for this operation is not packaged in this build.':'';
  const label=()=>{ const f=on(); if(!f.length&&S.link) return 'Prepare 1 file'; if(!f.length) return 'Prepare'; if(S.pipe) return `Prepare ${f.length} file${f.length>1?'s':''}`; const k=kinds(); if(k.length>1) return `Prepare ${f.length} files`; const o=mtOp(k[0],S.task[k[0]]); if(!o.v) return `Prepare ${f.length} file${f.length>1?'s':''}`; return `${o.v} ${f.length} ${MT_N[k[0]][f.length>1?1:0]}`; };
  const bad=()=>{ for(const m of kinds()){ const o=mtOp(m,S.task[m]), vals=S.set[m][o.id]; for(const f of o.f) if(!f.t&&(vals[f.k]===''||vals[f.k]<f.min||vals[f.k]>f.max)) return `${f.l} must be between ${f.min===0.000001?'1 byte':f.min} and ${f.max}.`; if(o.id==='fit'&&m==='image'&&vals.qmin>vals.qmax) return 'Minimum quality cannot exceed maximum quality.';
      if(o.wm){ const g=o.wm===2?'Logo':S.wm.variant; for(const f of MT_WM[g]) if(!f.t&&(S.wm[g+'.'+f.k]<f.min||S.wm[g+'.'+f.k]>f.max)) return `${f.l} must be between ${f.min} and ${f.max}.`; if(g==='Text'&&!String(S.wm['Text.text']).trim()) return 'Enter watermark text of 1 to 256 characters.'; if(g==='Logo'&&!S.logo) return 'Choose a logo before preparing watermark copies.'; } } return ''; };
  const field=(f,key,val)=>f.t==='sel'?fiF.sel(key,f.l,f.o,val,f.help):f.t==='seg'?fiF.seg(key,f.l,f.o,val):f.t==='sw'?fiF.sw(key,f.l,val,f.help):f.t==='text'?fiF.text(key,f.l,val,{max:f.max}):fiF.num(key,f.l,val,{min:f.min===0.000001?0:f.min,max:f.max,step:f.step,help:f.help});
  const thumb=f=>f.kind==='image'?fiPhoto(f.name):f.kind==='video'?`${fiPhoto(f.name)}<span class="mt-play">▶</span>`:f.kind==='pdf'?`<div class="mt-pdf"><i></i><i></i><i></i><i></i></div>`:`<div class="mt-wave">${Array.from({length:28},(_,i)=>`<i style="height:${20+Math.abs(Math.sin(i*1.7))*70}%"></i>`).join('')}</div>`;

  const prepare=()=>{
    const f=on(), m=curKind(), o=mtOp(m,S.task[m]), err=bad(), noFiles=!S.files.length&&!S.link;
    const drop=`<div class="drop fi-tall" data-drop><span class="di">${ico('drop')}</span><div><b>Drop images, videos, PDFs or audio</b><span>Up to 30 files. Types can be mixed. Originals are never changed.</span></div><button class="btn" data-fi="choose">${ico('plus')}Choose files…</button></div>`;
    const link=`<details class="mt-link"${S.linkOpen?' open':''}><summary data-fi="linkopen">Or use a link</summary>
      ${S.link?`<div class="fi-fbar">${ico('link')}<div><b>${esc(S.link.host)} · ${esc(S.link.type)} · ${esc(S.link.size)} · expires in ${S.link.exp} seconds</b><span class="faint">Link checked. The file is not downloaded until you press Prepare.</span></div><a class="link" data-fi="unlink" style="margin-left:auto">Remove link</a></div>`
      :`<div class="mt-linkrow"><div class="input"><input type="url" data-fiin="url" value="${esc(S.url)}" maxlength="2048" placeholder="https://example.org/photo.webp" aria-label="Public HTTPS media link"></div><a class="link acc" data-fi="check">${S.checking?'Checking public link…':'Check link'}</a></div>
       <p class="help">A direct link to an image, video, PDF or audio file. Public HTTPS only; YouTube and X pages, sign-in links and private network addresses are refused.</p>`}
      ${S.linkMsg?`<p class="fi-chk" data-tone="${S.linkBad?'bad':'ok'}">${esc(S.linkMsg)}</p>`:''}
      <p class="faint" style="font-size:12px;margin-top:6px">OfficeKit checks the link and file details first. The file is fetched only after you press the Prepare button. It is processed on this device and the result stays in OfficeKit until you save it.</p></details>`;
    if(noFiles) return `${drop}${link}${S.msg?fiErr(S.msg):''}`;
    const tot=S.files.reduce((a,x)=>a+x.bytes,0), left=S.files.length-f.length;
    const strip=`<div class="mt-strip">${S.files.slice(0,3).map(x=>`<span class="mt-th">${thumb(x)}</span>`).join('')}<span class="mt-sum">${[S.files.length?`${S.files.length} file${S.files.length===1?'':'s'} · ${fiB(tot)}`:'',left?`${left} left out`:'',S.link?`link from ${esc(S.link.host)}, fetched when you prepare`:''].filter(Boolean).join(' · ')}</span><a class="link" data-fi="panel">Add or remove</a></div>`;
    const panel=S.panel?`<div class="card mt-panel"><h2>Files</h2>${S.files.map((x,i)=>`<div class="mt-frow${i===S.sel?' on':''}"><span class="ck" role="checkbox" aria-checked="${x.on}" tabindex="0" data-fi="tog" data-ix="${i}" aria-label="Prepare ${esc(x.name)}">${ico('check')}</span><span class="ftype ${ftype(x.name)}">${ext(x.name)}</span><div class="fn"><b>${esc(x.name)}${x.edited?' · edited copy':''}</b><span>${esc(x.meta)}</span></div><a class="row-act" data-fi="fset" data-ix="${i}">Settings</a><a class="row-act" data-fi="frm" data-ix="${i}" aria-label="Remove from this batch" title="Remove from this batch"${S.phase==='run'?' aria-disabled="true"':''}>×</a></div>`).join('')}
      <p class="help" style="margin-top:8px">Select a file to preview it and edit the settings for its type. Unchecked files are left out of this run. Dropping more files anywhere also adds them.</p><p style="margin-top:8px"><a class="link acc" data-fi="choose">Add files…</a> · <a class="link" data-fi="panel">Done</a></p></div>`:'';
    const sel=S.files[S.sel]||S.files[0];
    const prev=sel?`<div class="card mt-prev"><div class="mt-big" data-fi="viewer" title="Double-click to open the viewer">${thumb(sel)}</div><p class="faint mt-cap">${esc(sel.name)} · ${esc(sel.meta)} · Preview only; the original is not changed${sel.kind==='pdf'?` <span class="mt-pager"><a class="link" data-fi="pg" data-d="-1">‹</a> ${S.pdfPage} / ${sel.pages} <a class="link" data-fi="pg" data-d="1">›</a></span>`:''}</p></div>`:'';
    const ks=kinds(), tabs=ks.length>1?`<div class="ttabs" role="tablist">${ks.map(k=>`<button role="tab" aria-selected="${k===m}" data-fi="kind" data-k="${k}">${MT_L[k]} · ${on().filter(x=>x.kind===k).length} · ${esc(mtOp(k,S.task[k]).t)}</button>`).join('')}</div>`:'';
    const why=unavail(m);
    const tiles=`<div class="card"><h2>What to do with these files${ks.length===1?` · ${MT_L[m]}`:''}</h2><div class="mt-tiles">${MT_OPS[m].map(x=>`<button class="mt-tile" aria-pressed="${x.id===o.id}" data-fi="task" data-t="${x.id}"${why?' aria-disabled="true"':''}><b>${esc(x.t)}</b><span>${esc(why?'Not available on this Mac':x.h)}</span></button>`).join('')}</div>
      ${S.caps==='loading'?`<p class="faint" style="font-size:12.5px;margin-top:10px">Loading operation availability…</p>`:why?`<p class="fi-chk" data-tone="bad" style="margin-top:10px">${esc(why)}</p>`:''}</div>`;
    const vals=S.set[m][o.id], wmg=o.wm===2?'Logo':o.wm?S.wm.variant:null;
    const wmF=wmg?`${o.wm===1?fiF.seg('wmv','Watermark type',['Text','Logo'],S.wm.variant):''}${MT_WM[wmg].map(f=>field(f,'wm:'+wmg+'.'+f.k,S.wm[wmg+'.'+f.k])).join('')}${wmg==='Logo'?`<div class="fld fi-wide"><span class="lbl">Logo</span>${S.logo?`<span style="font-size:13px">${esc(S.logo)} · ready for one job · expires in five minutes · <a class="link" data-fi="nologo">Clear logo</a></span>`:`<a class="link acc" data-fi="logo">Choose logo…</a> <span class="faint" style="font-size:12px">PNG, JPEG or WebP up to 5 MB</span>`}${!S.logo?`<div class="help">No logo selected. Choose one before preparing a watermark copy.</div>`:''}</div>`:''}`:'';
    const help=o.help||(m==='image'&&o.id==='optimize'?'Metadata is removed by default.':'Checked on this Mac. The original stays unchanged.');
    const settings=`<div class="card"><h2>Settings · ${esc(wmg==='Logo'&&m==='image'?'Add image watermark':o.op)}</h2>${o.f.length||wmg?`<div class="fields">${o.f.map(f=>field(f,`o:${m}:${o.id}:${f.k}`,vals[f.k])).join('')}${wmF}</div>`:`<p class="faint" style="font-size:13px">No settings for this task.</p>`}
      ${o.id==='convert'&&m==='image'&&['JPEG','BMP'].includes(vals.fmt)?`<div class="rnote" style="border-radius:10px;margin-top:10px">${ico('info')}<span>JPEG and BMP cannot preserve transparency. If the source has transparent pixels, OfficeKit composites them onto white. Choose PNG or WebP to retain transparency.</span></div>`:''}
      ${o.warn?`<div class="mt-warn" role="note">${esc(o.warn)}</div>`:''}<p class="help" style="margin-top:8px">${esc(help)}</p>${fiErr(err)}
      <details class="mt-adv"${S.adv?' open':''}><summary data-fi="adv">Advanced settings</summary><p class="help">The same settings as JSON. Edits here update the fields above.</p><textarea class="ta mono" data-fiin="json" spellcheck="false" style="min-height:90px">${esc(JSON.stringify(vals,null,1))}</textarea></details>
      <p style="margin-top:10px;font-size:13px"><a class="link${why||S.pipe?' fi-dim':''}" data-fi="def">Use these settings next time</a>${S.defaults[m+'.'+o.id]?` <span class="chip-n">Saved</span>`:''}</p></div>`;
    const pipe=S.pipe?`<div class="fi-fbar">${ico('sliders')}<div><b>“${esc(S.pipe.name)}” selected</b><span class="faint">${esc(S.pipe.media.toUpperCase())} · ${S.pipe.steps.map(esc).join(' → ')} · It runs locally and remains paused for automatic triggers.</span></div><a class="link" data-fi="unpipe" style="margin-left:auto">Clear</a></div>${S.link?fiErr('Public link imports are only available in a manual operation, not a saved pipeline.'):''}`:'';
    const work=S.phase==='done'?done():`${tabs}${pipe}${S.pipe?'':tiles+settings}`;
    return `${strip}${panel}<div class="mt-grid">${prev}<div>${work}</div></div>${S.msg?fiErr(S.msg):''}`;
  };
  const done=()=>{ const ok=S.res.filter(r=>r.ok), fail=S.res.filter(r=>!r.ok), save=ok.reduce((a,r)=>a+r.in-r.out,0), nn=MT_N[(S.res[0]||{}).kind||'image'];
    return `<div class="card mt-done"><h2>${ok.length} of ${S.res.length} ready${save>0?` · ${fiB(save)} smaller in total`:''}</h2>
      <div class="rlist">${S.res.map((r,i)=>`<div class="li"><b>${esc(r.name)}</b>${r.ok?`<span>${fiB(r.in)} → ${fiB(r.out)} · ${r.out<r.in?Math.round((1-r.out/r.in)*100)+'% smaller than original':r.out>r.in?Math.round((r.out/r.in-1)*100)+'% larger than original':'same size as original'}${r.note?' · '+esc(r.note):''}</span>`:`<span class="fi-bad">${esc(r.why)}</span><a class="link" data-fi="retry" data-ix="${i}">Try this file again</a>`}</div>`).join('')}</div>
      ${fail.length?`<p class="faint" style="font-size:12.5px;margin-top:8px">Download saves only the files that worked.</p>`:''}
      <details class="mt-adv"><summary>Save each file separately</summary><p class="help">Results stay available for 30 minutes or until OfficeKit closes.</p>${ok.map(r=>`<div class="mt-frow"><div class="fn"><b>${esc(r.out_name)}</b><span>${fiB(r.out)} from ${fiB(r.in)}</span></div>${r.exp?`<span class="chip-warn">Needs a new copy</span><a class="row-act" data-fi="retry" data-ix="${S.res.indexOf(r)}">Retry</a>`:S.saved[r.out_name]?`<span class="chip-ok">Saved</span>`:`<a class="row-act" data-fi="save1" data-n="${esc(r.out_name)}">Save</a>`}</div>`).join('')}
        <div class="fields" style="margin-top:10px">${fiF.sel('handTo','Continue with another app…',[['','Choose…'],['dropshare','Upload with Dropshare…'],['yoink','Add to Yoink'],['shortcut','Run Shortcut: Share to Team']],S.handTo)}</div><p style="font-size:13px"><a class="link${S.handTo?' acc':' fi-dim'}" data-fi="hand">Save and continue…</a> <span class="faint" style="font-size:12px">Choose a save location first; OfficeKit hands the saved copy to that app.</span></p></details>
      <p style="margin-top:12px;font-size:13px"><a class="link" data-fi="again">Change the tasks and run again</a> · <a class="link" data-fi="more">Prepare more ${nn[1]}</a></p></div>`; };

  const auto=()=>{ const A=S.auto, pipes=A.pipes, avail=pipes.filter(p=>!unavail(p.media));
    const badge=(b,tone)=>`<span class="${tone||'chip-n'}">${esc(b)}</span>`;
    const card=(h,b,body,tone)=>`<div class="card mt-ac"><h2>${esc(h)} ${badge(b,tone)}</h2>${body}</div>`;
    const ops=Object.entries(MT_OPS).flatMap(([m,list])=>list.map(o=>[m,o]));
    const q=A.q.trim().toLowerCase(), found=ops.filter(([m,o])=>!q||(MT_L[m]+' '+o.op+' '+o.id).toLowerCase().includes(q));
    const cov=ops.length+3, ready=ops.filter(([m])=>!unavail(m)).length;
    return `<p class="faint" style="margin:-4px 0 14px">Choose when work starts and where OfficeKit can read files. <a class="link" data-fi="back">← Back to Prepare</a></p>
    ${card('Saved pipelines','Available',`<p class="mt-p">Save local recipes and run them on selected files. Every pipeline starts paused; automatic triggers are not enabled. Files are processed on this device. Original files are preserved.</p>
      <div class="fields">${fiF.text('a:name','Pipeline name',A.draft.name,{ph:'Pipeline…',max:64})}</div>
      <p style="font-size:13px;margin:8px 0"><a class="link acc" data-fi="addstep">Add current step</a> <span class="faint" style="font-size:12px">${esc(MT_L[curKind()])} · ${esc(mtOp(curKind(),S.task[curKind()]).op)} from Prepare</span></p>
      ${A.draft.steps.length?`<ol class="mt-ol">${A.draft.steps.map((s,i)=>`<li>${i+1}. ${esc(s)} <a class="row-act" data-fi="dstep" data-ix="${i}">Remove</a></li>`).join('')}</ol>`:''}
      <div class="fields">${fiF.text('a:tpl','Prepared copy naming pattern',A.draft.tpl,{ph:'{name}_prepared.{ext}',max:120,help:'Optional. Use {name}, {media}, and {ext}. Keep {name} and finish with {ext}; OfficeKit adds a number if the name already exists. Files are never overwritten.'})}</div>
      <p style="font-size:13px;margin-top:8px"><a class="link acc${A.draft.steps.length?'':' fi-dim'}" data-fi="savepipe">Save paused pipeline</a></p>${A.dmsg?`<p class="fi-chk" data-tone="${/saved|added|deleted/.test(A.dmsg)?'ok':'bad'}">${esc(A.dmsg)}</p>`:''}
      <div class="mt-list">${pipes.map((p,i)=>`<div class="mt-frow"><div class="fn"><b>${esc(p.name)}</b><span>${esc(p.media.toUpperCase())} · ${p.steps.map(esc).join(' → ')} · ${esc(p.tpl||'numbered copy')}</span></div>${badge('Paused')}<a class="row-act" data-fi="usepipe" data-ix="${i}">${S.pipe===p?'Selected':'Use pipeline'}</a><a class="row-act" data-fi="delpipe" data-ix="${i}">Delete</a></div>`).join('')}</div>`)}
    ${card('Clipboard monitoring','Available · opt-in',`<p class="mt-p">When enabled, changed clipboard images are optimized locally with metadata removed. Clipboard text is ignored and the original image stays unchanged.</p>
      <div class="fields">${fiF.sw('a:clip','Opt in to automatic preparation',A.clip,'Copied images go to the capture bar while it is on; monitoring waits for it.')}</div>
      <p style="font-size:13px;margin-top:8px"><a class="link${A.clip?'':' fi-dim'}" data-fi="bypass">Bypass next clipboard item</a></p><p class="faint" style="font-size:12.5px;margin-top:6px" aria-live="polite">${esc(A.clipMsg)}</p>`)}
    ${card('Watched folders','Native grant · session only',`<p class="mt-p">Choose a saved pipeline, then grant one folder. New stable files run locally and create a uniquely named prepared copy beside the source. Pause a grant at any time.</p>
      <div class="fields">${fiF.sel('a:fpipe','Pipeline for new files',[['','Choose an available pipeline'],...avail.map(p=>[p.name,`${p.name} · ${p.media.toUpperCase()}`])],A.fpipe)}</div>
      <p style="font-size:13px;margin-top:8px"><a class="link acc${A.fpipe?'':' fi-dim'}" data-fi="grant">Grant folder and start</a></p>${A.fmsg?`<p class="fi-chk" data-tone="ok">${esc(A.fmsg)}</p>`:''}
      <div class="mt-list">${A.folders.length?A.folders.map((f,i)=>`<div class="mt-frow"><div class="fn"><b>${esc(f.dir)}</b><span>${esc(f.pipe)} · ${f.n} prepared${f.n?` · IMG_0501.jpg: Prepared copy saved. Original unchanged.`:''}</span></div>${badge(f.paused?'Paused':'Watching',f.paused?'chip-n':'chip-ok')}<a class="row-act" data-fi="fpause" data-ix="${i}">${f.paused?'Resume':'Pause'}</a><a class="row-act" data-fi="frem" data-ix="${i}">Remove grant</a></div>`).join(''):`<p class="faint" style="font-size:13px">No folders are granted.</p>`}</div>`)}
    ${card('Preset zones','Local · off by default',`<p class="mt-p">Bind a named drop target to a saved pipeline. Enablement lasts for this session. Dropped files run locally and produce a separate copy to review and save; use “Use preset” to load the pipeline into Prepare instead.</p>
      <div class="fields">${fiF.text('a:zname','Preset zone name',A.zname,{ph:'Zone…',max:48})}${fiF.sel('a:zpipe','Pipeline for preset zone',[['','Choose a saved pipeline'],...pipes.map(p=>[p.name,p.name])],A.zpipe)}</div>
      <p style="font-size:13px;margin-top:8px"><a class="link acc" data-fi="addzone">Add zone</a></p><p class="faint" style="font-size:12.5px;margin-top:6px">${esc(A.zmsg)}</p>
      <div class="mt-list">${A.zones.map((z,i)=>`<div class="mt-zone"><div class="mt-frow"><div class="fn"><b>${esc(z.name)}</b><span>${pipes.find(p=>p.name===z.pipe)?`${esc(z.pipe)} · IMAGE`:'Saved pipeline is unavailable.'}</span></div>${badge(z.on?'Enabled · this session':'Off',z.on?'chip-ok':'chip-n')}<a class="row-act" data-fi="zuse" data-ix="${i}">Use preset</a><a class="row-act" data-fi="ztog" data-ix="${i}">${z.on?'Turn off':'Enable for session'}</a><a class="row-act" data-fi="zrem" data-ix="${i}">Remove</a></div><div class="mt-zdrop${z.on?' on':''}" data-fi="zdrop" data-ix="${i}">${z.on?'Drop supported files here to prepare copies automatically':'Enable this zone to drop files on it'}</div></div>`).join('')}</div>`)}
    ${card('Clipboard hotkey and Finder action','Hotkey · opt-in',`<p class="mt-p">Press Control+Shift+C to optimize the current clipboard image locally and place the prepared image on the clipboard. Clipboard text is ignored. This runs only after you enable it.</p>
      <div class="fields">${fiF.sw('a:hotkey','Enable Control+Shift+C',A.hotkey,A.hotkey?'Control+Shift+C is on. Clipboard contents are read only after the shortcut is pressed.':'')}</div>
      <p style="font-size:13px;margin-top:8px">Finder Quick Action “Optimize Image with OfficeKit”: ${A.qa?`installed · <a class="link" data-fi="qa">Remove Quick Action</a>`:`<a class="link acc" data-fi="qa">Install Quick Action</a>`}</p>${A.qa?`<p class="faint" style="font-size:12.5px;margin-top:4px">Quick Action is installed. Select images in Finder, then Quick Actions › Optimize Image with OfficeKit. A numbered copy is saved beside each original.</p>`:''}`)}
    ${card('Command line and MCP','CLI and MCP available',`<p class="mt-p">The app ships the Media Toolkit command line and an MCP stdio server at <span class="mono">OfficeKit.app/Contents/Resources/binaries/officekit-media</span> (<span class="mono">--mcp-server</span>). Same allowlisted operations, run locally.</p>`)}
    ${card('Output naming','Separate copy',`<p class="mt-p">Prepared copies get a sibling-style suggested name in the macOS save dialog, for example photo.webp → photo_prepared.webp. A file is replaced only if you confirm it there.</p>`)}
    ${card('Upload and file shelf','Unavailable','<p class="mt-p">Cloud upload and a persistent prepared-file shelf are not connected. Copies stay up to 30 minutes or until the app closes.</p>','chip-warn')}
    <div class="card mt-ac"><details class="mt-adv" style="margin-top:0"><summary>Search local settings and defaults</summary><p class="help">Search all operations and apply their built-in or saved settings. Saved defaults stay on this device and are shared with MCP; only operation values are stored.</p>
      <div class="fields">${fiF.text('a:q','Search operation settings',A.q,{ph:'Search video, …',max:120})}</div>
      <div class="mt-list">${found.length?found.map(([m,o])=>`<div class="mt-frow"><div class="fn"><b>${MT_L[m]} · ${esc(o.op)}</b><span>${S.defaults[m+'.'+o.id]?`Saved local default · ${Object.keys(S.defaults[m+'.'+o.id]).length} settings`:'Built-in defaults'}</span></div><a class="row-act${unavail(m)?' fi-dim':''}" data-fi="usedef" data-m="${m}" data-o="${o.id}">Use settings</a></div>`).join(''):`<p class="faint" style="font-size:13px">No matching operation settings.</p>`}</div>
      <p style="font-size:13px;margin-top:8px"><a class="link" data-fi="cleardef">Clear saved defaults</a></p></details></div>
    <div class="card mt-ac"><h2>Latest outcome</h2><p class="mt-p">${A.latest?esc(A.latest)+' Detailed results are shown in Prepare.':'No preparation run in this session yet. Results appear after you prepare files.'}</p>
      <h2 style="margin-top:14px">Operation coverage</h2><p class="mt-p">${ready} of ${cov} operations available in this build.</p><div class="mt-cov">${ops.map(([m,o])=>`<span title="${esc(unavail(m)||'Ready')}">${MT_L[m]}: ${esc(o.op)} ${unavail(m)?badge('Planned'):badge('Ready','chip-ok')}</span>`).join('')}${['PDF: Pages to images','Audio: Change speed','Images: Mask personal details'].map(x=>`<span title="Pipelines and MCP only">${x} ${badge('Planned')}</span>`).join('')}</div>
      <h2 style="margin-top:14px">Other workflows</h2><p class="mt-p">System-wide cursor drop zone · not available yet</p></div>`;
  };

  const draw=()=>{ FI.bar=null;
    v.innerHTML=`<div class="tool wide mt" style="max-width:1080px"><p class="fi-eyebrow">Images · Video · PDF · Audio</p><div class="ttabs" role="tablist">${['Prepare','Automations'].map(x=>`<button role="tab" aria-selected="${x===ts.tab}" data-fi="tab" data-t="${x}">${x}</button>`).join('')}</div><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}
      ${ts.tab==='Prepare'?prepare():auto()}
      ${ts.tab==='Prepare'?fiDemo([['nolocal','Video and audio not on this Mac',S.noLocal],['fail','One file fails',S.demo.fail],['edited','Edited copy from the Image editor'],['dictate','Audio from Dictate'],['expire','A copy expires']]):''}</div>`;
    hydrate(v); bar();
  };
  const bar=()=>{ if(ts.tab!=='Prepare'){ return ownBar(S.auto.latest?esc(S.auto.latest):'Automations start paused · nothing runs until you choose',[]); }
    if(S.phase==='run') return ownBar(`<span class="spin"></span>${S.prog<2?'Reading':'Preparing'} · ${Math.min(S.runN,S.prog+1)} of ${S.runN} files`,[{l:'Cancel',fn:()=>{ S.cancel=true; toast('Cancellation requested.'); }}]);
    if(S.phase==='done'){ const ok=S.res.filter(r=>r.ok).length; return ownBar(esc(S.msg2||''),[{l:ok>1?'Save all':'Save',p:1,dis:!ok,fn:paidOr(t,t.n,()=>{ S.res.filter(r=>r.ok&&!r.exp).forEach(r=>S.saved[r.out_name]=1); const ex=S.res.find(r=>r.exp); S.msg2=ex?`${ok-1} of ${ok} copies saved. ${ex.name} is no longer available.`:`Saved ${ok} ${ok>1?'copies':'copy'}.`; toast(S.msg2); draw(); })}],S.msg2&&/^✓|^Saved/.test(S.msg2)?'ok':''); }
    const err=bad(), f=on(), blocked=!!(S.pipe&&S.link), why=kinds().map(unavail).find(Boolean);
    ownBar(err?(/^Choose a logo/.test(err)?err:'Correct the highlighted operation settings before preparing files.'):blocked?'Public link imports are only available in a manual operation, not a saved pipeline.':f.length||S.link?`${f.length+(S.link?1:0)} ready · originals are never changed`:'Choose files to begin',[{l:label(),p:1,kc:['⌘','↩'],dis:(!f.length&&!S.link)||!!err||blocked||!!why,fn:paidOr(t,t.n,run)}],err||blocked?'bad':'');
  };
  const run=()=>{ const f=[...on(),...(S.link?[{name:S.url.split('/').pop()||'download.webp',kind:'image',bytes:1.4e6}]:[])]; if(!f.length) return; S.runN=f.length; S.phase='run'; S.prog=0; S.cancel=false; S.msg=''; bar();
    fiRun(380,i=>{ if(S.cancel){ S.phase='idle'; S.msg='Job cancelled.'; draw(); return false; } S.prog=Math.min(f.length-1,Math.floor(i/3)); if(st.spec===spec) bar(); },()=>{
      S.res=f.map((x,i)=>{ const o=S.pipe?{x:.4,op:S.pipe.name}:mtOp(x.kind,S.task[x.kind]), fmt=(S.set[x.kind][o.id]||{}).fmt, e2=fmt?fmt.replace('MP4 (.m4v)','m4v').replace(' (x265)','').toLowerCase().replace('jpeg xl','jxl').replace('jpeg','jpg'):x.name.split('.').pop();
        const fail=S.demo.fail&&i===f.length-1; return {kind:x.kind,name:x.name,ok:!fail,why:'Too large to process here.',in:x.bytes,out:Math.round(x.bytes*o.x),out_name:x.name.replace(/\.[^.]+$/,'')+'_prepared.'+(o.id==='hevc'||(x.kind==='video'&&!fmt)?'mov':o.id==='gif'?'gif':e2),note:o.id==='normalize'?'-14.0 LUFS · loudness target met · -1.0 dBTP peak':o.id==='fit'?'size target met':''}; });
      const ok=S.res.filter(r=>r.ok).length, k=kinds(); S.phase='done';
      S.msg2=`✓ ${ok} ${k.length===1?MT_N[k[0]][ok>1?1:0]:'files'} prepared. Results are ready.`+(ok<S.res.length?` · ${S.res.length-ok} failed`:'');
      S.auto.latest=`${new Date().toTimeString().slice(0,5)} · ${S.pipe?S.pipe.name:k.length===1?mtOp(k[0],S.task[k[0]]).op:'Mixed batch'} · ${ok} of ${S.res.length} files · ${ok===S.res.length?'done':'partly done'}.`;
      if(st.spec===spec) draw(); }); };
  const add=list=>{ if(S.phase==='run'){ S.msg='Wait for the current job to finish before adding files.'; return; } const room=30-S.files.length; if(room<=0){ S.msg='A batch can contain up to 30 files. Clear or replace the selection before adding more.'; return; }
    S.files=[...S.files,...list.slice(0,room).map(x=>({...x,on:true}))]; S.msg=''; S.phase='idle'; if(!S.kind) S.kind=S.files[0].kind; };
  fiWire(v,spec,{draw,
    set:(k,val,big)=>{ const p=k.split(':');
      if(p[0]==='o'){ const fs=mtOp(p[1],p[2]).f.find(f=>f.k===p[3]); if(val==='!') val=!S.set[p[1]][p[2]][p[3]]; S.set[p[1]][p[2]][p[3]]=val; return fs&&!fs.t?'bar-only':undefined; }
      if(p[0]==='wm'){ S.wm[p[1]]=val; return; }
      if(k==='wmv'){ S.wm.variant=val; return; }
      if(k==='handTo'){ S.handTo=val; return; }
      if(p[0]==='a'){ const A=S.auto, f=p[1]; if(f==='name') A.draft.name=val; else if(f==='tpl') A.draft.tpl=val; else if(f==='clip'){ A.clip=!A.clip; A.clipMsg=A.clip?'Monitoring is on. Only changed clipboard images are read; text is ignored.':'Monitoring is off. Clipboard contents are not read.'; } else if(f==='hotkey') A.hotkey=!A.hotkey; else if(f==='q'){ A.q=val; clearTimeout(S.qt); S.qt=setTimeout(draw,200); } else A[f]=val; } },
    act:(k,el)=>{ const i=+(el&&el.dataset.ix), A=S.auto, nn=x=>esc(x);
      const go={
        tab:()=>{ ts.tab=el.dataset.t; }, back:()=>{ ts.tab='Prepare'; },
        choose:()=>add(MT_SAMPLE), linkopen:()=>{ S.linkOpen=!S.linkOpen; },
        check:()=>{ const u=S.url.trim(); S.linkBad=true;
          if(!u||u.length>2048) S.linkMsg='Enter an HTTPS media URL up to 2048 characters.';
          else if(/youtube\.com|youtu\.be/.test(u)) S.linkMsg='This is a YouTube page, not a video file. OfficeKit can’t download from YouTube or X. Download your own video from YouTube Studio or your X archive, then drop the file here.';
          else if(/(^|\/\/)(x|twitter)\.com/.test(u)) S.linkMsg='This is a X page, not a video file. OfficeKit can’t download from YouTube or X. Download your own video from YouTube Studio or your X archive, then drop the file here.';
          else if(!/^https:\/\//.test(u)||/@/.test(u.split('/')[2]||'')) S.linkMsg='Media import accepts credential-free HTTPS URLs only.';
          else if(/:\d+/.test(u.split('/')[2]||'')&&!/:443$/.test(u.split('/')[2])) S.linkMsg='Media import accepts HTTPS on port 443 only.';
          else if(/\/\/(localhost|127\.|10\.|192\.168\.)/.test(u)) S.linkMsg='The media URL must use a public host.';
          else { S.checking=true; S.linkMsg=''; draw(); setTimeout(()=>{ S.checking=false; S.link={host:u.split('/')[2],type:'image/webp',size:'1.4 MB',exp:300}; S.linkBad=false; S.linkMsg=''; if(!S.files.length) S.kind='image'; if(st.spec===spec) draw(); },700); return; } },
        unlink:()=>{ S.link=null; S.url=''; S.linkMsg='Link cleared. Other selected files remain.'; S.linkBad=false; },
        panel:()=>{ S.panel=!S.panel; },
        tog:()=>{ S.files[i].on=!S.files[i].on; },
        fset:()=>{ S.sel=i; S.kind=S.files[i].kind; S.pdfPage=1; },
        frm:()=>{ if(S.phase==='run') return; S.files.splice(i,1); S.sel=0; if(!S.files.length){ S.panel=false; S.phase='idle'; } },
        viewer:()=>viewer(),
        pg:()=>{ const f=S.files[S.sel]; S.pdfPage=Math.max(1,Math.min(f.pages,S.pdfPage+ +el.dataset.d)); },
        kind:()=>{ S.kind=el.dataset.k; },
        task:()=>{ if(el.getAttribute('aria-disabled')) return; S.task[curKind()]=el.dataset.t; },
        logo:()=>{ S.logo='brand-mark.png'; }, nologo:()=>{ S.logo=null; },
        adv:()=>{ S.adv=!S.adv; },
        def:()=>{ const m=curKind(), o=mtOp(m,S.task[m]); if(unavail(m)||S.pipe) return; S.defaults[m+'.'+o.id]={...S.set[m][o.id]}; toast(`Saved a local default for ${o.op}. No files or media are stored.`); },
        unpipe:()=>{ S.pipe=null; },
        retry:()=>{ const r=S.res[i]; r.ok=true; r.exp=false; r.out=Math.round(r.in*.45); r.out_name=r.out_name||r.name; toast(`Retried ${r.name}; other results are kept.`); },
        save1:()=>{ const n=el.dataset.n; S.saved[n]=1; toast(`Saved ${n}.`); },
        hand:()=>{ if(!S.handTo) return; toast('Copy saved. Handoff requested; check the destination app for completion.'); },
        again:()=>{ S.phase='idle'; S.res=[]; }, more:()=>{ S.phase='idle'; S.res=[]; S.files=[]; S.link=null; S.pipe=null; toast('Selection cleared. Original files and prepared copies remain in place.'); },
        addstep:()=>{ const m=curKind(), o=mtOp(m,S.task[m]); if(A.draft.steps.length>=8){ A.dmsg='A pipeline can contain up to eight steps.'; return; } if(A.draft.media&&A.draft.media!==m){ A.dmsg='Every step in a pipeline must use the same media type.'; return; } A.draft.media=m; A.draft.steps.push(o.op); A.dmsg=`${o.op} added to the draft.`; },
        dstep:()=>{ A.draft.steps.splice(i,1); if(!A.draft.steps.length) A.draft.media=null; },
        savepipe:()=>{ const d=A.draft; if(!d.name.trim()||!d.steps.length){ A.dmsg='Enter a name and add at least one step.'; return; } const tp=d.tpl.trim(); if(tp&&(!/\{name\}/.test(tp)||!/\{ext\}$/.test(tp)||/[\/\\<>:"|?*]/.test(tp))){ A.dmsg='Keep {name} once, finish with {ext}, and leave out / \\ < > : " | ? *.'; return; } if(A.pipes.length>=50){ A.dmsg='You can save up to 50 pipelines.'; return; }
          A.pipes.push({name:d.name.trim(),media:d.media,steps:d.steps.slice(),tpl:tp}); A.dmsg=`“${d.name.trim()}” saved paused. Choose files and run it when ready.`; A.draft={name:'',steps:[],tpl:''}; },
        usepipe:()=>{ const p=A.pipes[i]; if(unavail(p.media)) return; S.pipe=p; ts.tab='Prepare'; toast(`“${p.name}” selected. It runs locally and remains paused for automatic triggers.`); },
        delpipe:()=>{ const p=A.pipes[i]; if(A.folders.some(f=>f.pipe===p.name)){ A.dmsg='Remove or reconfigure watched folders/preset zones before deleting this pipeline.'; return; } A.pipes.splice(i,1); if(S.pipe===p) S.pipe=null; A.dmsg='Pipeline deleted. Files and previous results are unchanged.'; },
        bypass:()=>{ if(!A.clip) return; A.clipMsg='The next changed clipboard item will be skipped.'; },
        grant:()=>{ if(!A.fpipe) return; A.folders.push({dir:'~/Pictures/Exports',pipe:A.fpipe,n:0,paused:false}); A.fmsg=`Watching ~/Pictures/Exports with ${A.fpipe}. You can pause or remove this grant at any time.`; setTimeout(()=>{ const f=A.folders[A.folders.length-1]; if(f&&!f.paused){ f.n=1; if(st.spec===spec&&ts.tab==='Automations') draw(); } },2000); },
        fpause:()=>{ A.folders[i].paused=!A.folders[i].paused; },
        frem:()=>{ A.folders.splice(i,1); A.fmsg='Folder grant removed. No more files will be watched.'; },
        addzone:()=>{ if(!A.zname.trim()||!A.zpipe){ A.zmsg='Enter a zone name and choose a saved pipeline.'; return; } if(A.zones.length>=30){ A.zmsg='You can add up to 30 preset zones.'; return; } A.zones.push({name:A.zname.trim(),pipe:A.zpipe,on:false}); A.zname=''; A.zmsg='All zones start off. Enable one for this session to register its drop target.'; },
        zuse:()=>{ const z=A.zones[i], p=A.pipes.find(x=>x.name===z.pipe); if(!p) return; S.pipe=p; ts.tab='Prepare'; toast(`“${p.name}” loaded from preset “${z.name}”. Choose files and prepare copies.`); },
        ztog:()=>{ A.zones[i].on=!A.zones[i].on; },
        zrem:()=>{ A.zones.splice(i,1); },
        zdrop:()=>{ const z=A.zones[i]; A.zmsg=z.on?`2 files dropped on “${z.name}”. Preparing a separate local copy…`:'That preset zone is off or unavailable. Enable it and drop the file again.'; },
        qa:()=>{ A.qa=!A.qa; },
        usedef:()=>{ const m=el.dataset.m, o=el.dataset.o; if(unavail(m)) return; if(S.defaults[m+'.'+o]) Object.assign(S.set[m][o],S.defaults[m+'.'+o]); S.task[m]=o; S.kind=m; ts.tab='Prepare'; },
        cleardef:()=>{ S.defaults={}; toast('Saved operation defaults cleared.'); }
      }[k];
      if(k==='input:url'){ S.url=el.value; return; }
      if(k==='input:json'){ try{ const o=JSON.parse(el.value); if(typeof o!=='object'||Array.isArray(o)||!o) throw 0; const m=curKind(); Object.assign(S.set[m][S.task[m]],o); el.style.boxShadow=''; S.msg=''; }catch(_){ S.msg='Operation settings must be a valid JSON object.'; } return bar(); }
      if(go){ go(); draw(); } },
    demo:k=>{ if(k==='nolocal') S.noLocal=!S.noLocal; else if(k==='fail') S.demo.fail=!S.demo.fail;
      else if(k==='edited'){ ts.tab='Prepare'; S.phase='idle'; S.files=[{name:'Screenshot 2026-12-18 at 10.31.png',kind:'image',meta:'2.6 MB · expires in 300 seconds',bytes:2.6e6,on:true,edited:true},...S.files.filter(f=>!f.edited)]; S.sel=0; S.kind='image'; S.panel=true; S.msg=''; toast('Edited copy ready. Choose an image operation and prepare a new copy; the editor image and original remain unchanged.'); }
      else if(k==='dictate'){ ts.tab='Prepare'; S.phase='idle'; S.files=[{name:'Dictation 2026-12-18 09.12.m4a',kind:'audio',meta:'0:54',bytes:.9e6,on:true}]; S.sel=0; S.kind='audio'; S.task.audio='optimize'; toast('1 audio file ready for optimization. Transcription remains separate; originals are unchanged.'); }
      else if(k==='expire'){ if(S.phase!=='done'){ toast('Prepare files first, then try this.'); return; } const r=S.res.find(x=>x.ok); if(r){ r.exp=true; toast(`${r.name} is no longer available. Run this file again to create a fresh copy.`); } } }});
  /* number fields: update without redrawing (keeps focus), then re-check the bar */
  v.oninput=(o=>e=>{ o(e); if(e.target.dataset.fk&&/^(o|wm):/.test(e.target.dataset.fk)) bar(); })(v.oninput);
  v.ondblclick=e=>{ if(e.target.closest('.mt-big')) viewer(); };
  const viewer=()=>{ const f=S.files[S.sel]; if(!f) return; let z=100, fr=10;
    const paint=()=>sheet(`<h2>${esc(f.name)}</h2><p class="sub">${f.kind==='video'?'A still frame; drag the slider to choose another. Video is not played here.':'Reduced copy of the original (up to 2048 px). Scroll or pinch to zoom · drag to pan · double-click toggles Fit / 100%'}</p>
      <div class="mt-view"><div style="transform:scale(${z/100});transform-origin:center">${thumb(f)}</div></div>
      <div class="mt-vbar"><a class="link" data-mtv="prev" title="Previous file · ←">‹</a><a class="link" data-mtv="out" title="Zoom out · −">−</a><span class="mono">${z}%</span><a class="link" data-mtv="in" title="Zoom in · +">+</a><a class="link" data-mtv="fit" title="Fit · 0">Fit</a><a class="link" data-mtv="one">100%</a>${f.kind==='video'?`<label class="faint" style="font-size:12px">Frame <input type="range" min="0" max="100" step="5" value="${fr}" data-mtv="frame" aria-label="Frame"></label>`:''}${f.kind==='pdf'?`<span class="faint" style="font-size:12px">Page ${S.pdfPage} / ${f.pages} · PgUp PgDn</span>`:''}<a class="link" data-mtv="next" title="Next file · →">›</a><a class="link" data-mtv="full" title="Full screen · F">⤢</a></div>
      <p class="faint" style="font-size:12px">← → other files · + − zoom · 0 fit · F full screen · Esc closes</p><div class="acts"><button class="btn primary" data-act="close">Close</button></div>`,true);
    paint(); const sh=$('#sheet');
    sh.onclick=e=>{ const a=e.target.closest('[data-mtv]'); if(!a) return; const k=a.dataset.mtv; if(k==='in') z=Math.min(800,Math.round(z*1.25)); if(k==='out') z=Math.max(5,Math.round(z/1.25)); if(k==='fit') z=100; if(k==='one') z=100; if(k==='full') toast('Full screen · Esc exits');
      if(k==='prev'||k==='next'){ S.sel=(S.sel+(k==='next'?1:S.files.length-1))%S.files.length; sh.onclick=null; return viewer(); } paint(); };
    sh.oninput=e=>{ if(e.target.dataset.mtv==='frame') fr=+e.target.value; };
  };
  draw();
};
document.addEventListener('keydown',e=>{ const sh=$('#sheet.on'); if(!sh||!$('.mt-view',sh)) return; const m={ArrowLeft:'prev',ArrowRight:'next','+':'in','=':'in','-':'out','0':'fit',f:'full',F:'full'}[e.key]; const a=m&&$(`[data-mtv="${m}"]`,sh); if(a){ e.preventDefault(); a.click(); } });
BESPOKE_ACTION['media-toolkit']=()=>st.barFns&&st.barFns['b-act']&&st.barFns['b-act']();
['img-collage','img-icons','img-datauri','img-compare','img-text','qr'].forEach(k=>BESPOKE_ACTION[k]=()=>st.barFns&&st.barFns['b-act']&&!$('#b-act').disabled&&st.barFns['b-act']());

/* ══ Image editor (owned by the overlays slice): today's color palettes and defaults ══ */
setTimeout(()=>{ try{
  if(typeof SE_COL!=='undefined') SE_COL.splice(0,SE_COL.length,'#e5484d','#f5a623','#f1bc26','#30a46c','#287bdd','#1c2024');
  if(typeof SE_HL!=='undefined') SE_HL.splice(0,SE_HL.length,'#f1bc26','#30a46c','#e0458b','#287bdd');
  const se=BESPOKE['screenshot-editor']; if(se&&!se.fiWrapped){ const w=(spec,v,t)=>{ const ts=tstate(spec); if(ts.c===undefined){ ts.c='#287bdd'; ts.hl='#f1bc26'; } return se(spec,v,t); }; w.fiWrapped=1; BESPOKE['screenshot-editor']=w; }
}catch(_){} },0);
