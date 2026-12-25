/* Result actions shared by the tool pages (Phase D1, generalised in D2): one POST, Copy and the file save. */
// One POST with a bounded wait, as the page's fetch: {status, body}; status 0 when the API could not be reached.
async function resultPost(path,body){
  const ctl=new AbortController(), stop=OfficeKitHelper.limit(15000,()=>ctl.abort());
  try{
    const r=await window.fetch(OfficeKitApi.url(path),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:ctl.signal});
    let data=null; try{ data=await r.json(); }catch(_){ data=null; }
    return {status:r.status,body:data};
  }catch(_){ return {status:0,body:null}; }
  finally{ stop(); }
}
/* Copy (assets/officekit-results.js copyText) and the file save (downloadBlob): native in the app, the browser's otherwise. */
async function resultCopy(text){
  if(typeof text!=='string'||!text.length) throw Error('There is no result to copy.');
  if(new TextEncoder().encode(text).byteLength>8*1024*1024) throw Error('Too large to copy—download the complete result.');
  const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
  try{ if(typeof invoke==='function') await invoke('result_copy_text',{text}); else await navigator.clipboard.writeText(text); }
  catch(_){ throw Error('Clipboard access failed. Download the result instead.'); }
  const p=lastPress; if(p&&performance.now()-p.t<900&&p.el.isConnected&&!p.el._cm&&isCopyEl(p.el)) copyMorph(p.el);
}
async function resultSaveFile(blob,fileName){
  if(!(blob instanceof Blob)||blob.size>64*1024*1024) throw Error('Result exceeds the 64 MB save limit.');
  const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
  if(typeof invoke==='function'){
    try{
      const bytes=new Uint8Array(await blob.arrayBuffer()), chunks=[];
      for(let i=0;i<bytes.length;i+=32768) chunks.push(String.fromCharCode(...bytes.subarray(i,i+32768)));
      const outcome=await invoke('result_save',{suggestedName:fileName,base64Data:btoa(chunks.join(''))});
      if(outcome===null) return {state:'cancelled',name:fileName};
      if(!outcome||outcome.state!=='saved') throw Error('Invalid outcome');
      return {state:'saved',name:outcome.name||fileName};
    }catch(_){ throw Error('The result could not be saved. Try another destination.'); }
  }
  const href=URL.createObjectURL(blob);
  try{ const a=document.createElement('a'); a.href=href; a.download=fileName; document.body.append(a); a.click(); a.remove(); }
  catch(_){ throw Error('The download could not be started. Try again.'); }
  finally{ setTimeout(()=>URL.revokeObjectURL(href),1000); }
  return {state:'download-started',name:fileName};
}
/* A saved file is saved: the page's filled Download or Save button becomes Show in Finder until something on the page
   changes (not after a save from a dialog or a second button: the main one still has its own work to do), and the file's name is said once (in the status line; the floating note only where there is no such line). */
const SAVED={spec:null,html:'',btn:null,main:false}, SAVED_SAYS='Show in Finder';
const savedShown=()=>SAVED.btn&&SAVED.btn.textContent===SAVED_SAYS;
function savedBar(){
  if(savedShown()&&SAVED.spec&&st.spec===SAVED.spec) return;
  SAVED.btn=null;
  const b=SAVED.spec&&st.view==='tool'&&st.spec===SAVED.spec&&$('#abar').classList.contains('on')
    &&$$('#abar .btn.primary').find(x=>!x.hidden&&!x.disabled&&/^(Download|Save)\b/.test(x.textContent.trim()));
  if(b){ SAVED.btn=b; SAVED.html=b.innerHTML; b.innerHTML=`${ico('folder')}<span>${SAVED_SAYS}</span>`; }
  $('#win').classList.toggle('is-saved',!!b);
}
function savedEnd(){ if(savedShown()) SAVED.btn.innerHTML=SAVED.html; SAVED.spec=null; savedBar(); }
async function resultSave(blob,fileName){
  const spec=st.view==='tool'?st.spec:null, main=SAVED.main, r=await resultSaveFile(blob,fileName);
  if(r.state==='saved'){ savedEnd(); if(main){ SAVED.spec=spec; setTimeout(savedBar,0); } }
  return r;
}
{
  const wrap=fn=>function(){ if(savedShown()) SAVED.btn.innerHTML=SAVED.html; const r=fn.apply(this,arguments); queueMicrotask(savedBar); return r; }; // after the tools' own changes to the bar
  ownBar=wrap(ownBar); bar=wrap(bar);
  // Whatever may change the result ends it: a press on a control or a drawing, a key, typing, a drop, another page.
  const CHANGES='button,a,label,svg,canvas,[role],[tabindex],[draggable]', KEEPS='summary,[data-copy],[data-cp],[data-tact="copy"]';
  const inTool=e=>SAVED.spec&&e.target.closest&&e.target.closest('#v-tool');
  document.addEventListener('pointerdown',e=>{ const t=inTool(e)&&e.target.closest(CHANGES); if(t&&t.id!=='v-tool'&&!t.closest(KEEPS)) savedEnd(); },true);
  document.addEventListener('keydown',e=>{ if(SAVED.spec&&!/^(Tab|Enter|Shift|Meta|Alt|Control|Escape)$/.test(e.key)&&!((e.metaKey||e.ctrlKey)&&/^[ck]$/i.test(e.key))) savedEnd(); },true);
  ['input','change'].forEach(k=>document.addEventListener(k,e=>{ if(inTool(e)) savedEnd(); },true));
  document.addEventListener('drop',savedEnd,true);
  const show_rs=show; show=function(view){ if(st.view!=='tool'||view!=='tool') savedEnd(); return show_rs.apply(this,arguments); };
  document.addEventListener('click',e=>{
    const pressed=e.target.closest&&e.target.closest('button,a'); if(pressed) SAVED.main=!!pressed.closest('#abar')&&pressed.classList.contains('primary');
    const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
    if(savedShown()&&SAVED.btn.contains(e.target)){ e.preventDefault(); e.stopImmediatePropagation();
      if(typeof f==='function') Promise.resolve(f('result_reveal')).catch(()=>toast('Finder could not show the saved file.')); return; }
    // Another button of the bar (Retry, Start over; not Copy) starts something new: what it leaves in the bar is not the saved file.
    if(SAVED.spec&&pressed&&pressed.matches('#abar .btn')&&!isCopyEl(pressed)) savedEnd();
  },true);
  const toast_rs=toast;
  toast=function(m){ if(!/^Saved .+\.$/.test(m)||st.view!=='tool') return toast_rs(m);
    setTimeout(()=>{ if(savedShown()){ const s=$('#status'); if(!s.textContent.includes(m.slice(0,-1))){ s.className='status ok'; s.innerHTML=`${ico('check')}${esc(m)}`; } return; }
      if(!($('#abar').classList.contains('on')&&$('#status').textContent.includes(m.slice(0,-1)))) toast_rs(m); },0); };
}

