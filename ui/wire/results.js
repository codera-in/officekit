/* Result actions shared by the tool pages (Phase D1, generalised in D2): one POST, Copy and the file save. */
// One POST with a bounded wait, as the page's fetch: {status, body}; status 0 when the API could not be reached.
async function resultPost(path,body){
  const ctl=new AbortController(), timer=setTimeout(()=>ctl.abort(),15000);
  try{
    const r=await window.fetch(OfficeKitApi.url(path),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:ctl.signal});
    let data=null; try{ data=await r.json(); }catch(_){ data=null; }
    return {status:r.status,body:data};
  }catch(_){ return {status:0,body:null}; }
  finally{ clearTimeout(timer); }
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
async function resultSave(blob,fileName){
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

