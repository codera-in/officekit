/* Shared shell for three direct pages in the Files workspace: Applications, Startup items and Security check
   (approved mock storage-cleaner-parity, frames 5–7; decisions in DESIGN_SYSTEM.md). Each page is a meta line, a body of rows and
   one bottom bar. Nodes are built with textContent only, never from markup strings. Responses are validated
   against their exact keys before anything is drawn (the storage module's rule). */
function officekitSysNode(tag, text='', className='') {
  const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node;
}
// An in-text link (not counted toward the three-button limit, never docked).
function officekitSysLink(text, action, id='') {
  const link=officekitSysNode('button',text,'ok-text-link ok-systool-link');link.type='button';link.onclick=action;if(id)link.id=id;return link;
}
// A list-row action (AGENTS.md Button Limit): link-styled and never counted or docked.
function officekitSysRowAction(text, action, id='') {
  const button=officekitSysNode('button',text,'link row-act ok-storage-row-act ok-row-action');button.type='button';button.dataset.inlineAction='true';button.onclick=action;if(id)button.id=id;return button;
}
function officekitSysRowText(title, sub) {
  const wrap=officekitSysNode('div','','ok-storage-row-text');wrap.append(officekitSysNode('b',title));
  if(sub){const small=officekitSysNode('small');small.append(...(Array.isArray(sub)?sub:[sub]));wrap.append(small);}
  return wrap;
}
function officekitSysBytes(value) {
  if(!Number.isSafeInteger(value)||value<0)return 'Unavailable';
  const units=['B','KB','MB','GB','TB'];let amount=value,index=0;
  while(amount>=1000&&index<units.length-1){amount/=1000;index++;}
  return `${new Intl.NumberFormat(undefined,{maximumFractionDigits:index?1:0}).format(amount)} ${units[index]}`;
}
function officekitSysCount(count, noun, plural=`${noun}s`) { return `${count.toLocaleString()} ${count===1?noun:plural}`; }
function officekitSysAgo(seconds) {
  if(!Number.isFinite(seconds)||seconds<60)return 'just now';
  if(seconds<3600)return `${Math.floor(seconds/60)} min ago`;
  if(seconds<86400)return `${Math.floor(seconds/3600)} h ago`;
  const days=Math.floor(seconds/86400);
  if(days<31)return `${days} day${days===1?'':'s'} ago`;
  const months=Math.floor(days/30.4);if(months<12)return `${months} month${months===1?'':'s'} ago`;
  const years=Math.floor(days/365);return `${years} year${years===1?'':'s'} ago`;
}

// A steady icon colour for a name (the same name always gets the same hue).
function officekitSysHue(text) { let hash=0;for(const char of text)hash=(hash*31+char.codePointAt(0))%360;return hash; }

/* ---- Validation: exact keys, bounded values ---- */
function officekitSysExact(value, keys) { return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key)); }
function officekitSysText(value, max=4096, min=0) { return typeof value==='string'&&value.length>=min&&value.length<=max; }
function officekitSysNumber(value) { return Number.isSafeInteger(value)&&value>=0; }
function officekitSysTime(value) { return typeof value==='number'&&Number.isFinite(value); }
function officekitSysInvalid() { throw Error('OfficeKit returned an unexpected answer. Try again.'); }

/* ---- Local API and native commands ---- */
function officekitSysHasNative() { return typeof window.__TAURI__?.core?.invoke==='function'; }
function officekitSysNative(command, args) {
  if(!officekitSysHasNative())return Promise.reject(Error('This needs the OfficeKit desktop app.'));
  return tauriInvoke()(command,args);
}
async function officekitSysRequest(path, options) {
  const response=await fetch(officekitApiUrl(path),options);
  if(!response.ok){let detail;try{detail=(await response.json()).detail;}catch{}
    // The routes answer with fixed messages (API-CONTRACT.md); a missing one falls back to fixed copy here.
    const messages={401:'The app connection expired. Reopen OfficeKit.',403:'This needs the OfficeKit desktop app.',404:'This check is no longer available. Check again.',409:'Something changed. Try again.',422:'This item cannot be changed here. Check again.'};
    const error=Error(typeof detail==='string'&&detail.length<=300?detail:messages[response.status]||'The request failed. Try again.');error.status=response.status;throw error;}
  return response.json();
}
// The text shown for a failed call: the API's fixed message, a native error string, or the page's fallback.
function officekitSysMessage(error, fallback) {
  if(typeof error==='string'&&error&&error.length<=300)return error;
  if(typeof error?.message==='string'&&error.message&&error.message.length<=300)return error.message;
  return fallback;
}

/* ---- Page shell: meta line, body and bottom bar ---- */
function officekitSysPage(id) {
  const existing=document.getElementById(id);if(existing)return officekitSysParts(existing);
  const root=officekitSysNode('section','','ok-storage ok-systool');root.id=id;root.hidden=true;
  const meta=officekitSysNode('div','','ok-systool-meta');meta.id=`${id}-meta`;
  const body=officekitSysNode('div','','ok-systool-body');body.id=`${id}-body`;
  const dock=officekitSysNode('div','','ok-action-dock ok-systool-dock');dock.id=`${id}-dock`;
  const status=officekitSysNode('p','','ok-action-dock__status');status.id=`${id}-status`;status.setAttribute('role','status');status.setAttribute('aria-live','polite');
  dock.append(status);root.append(meta,body,dock);
  document.getElementById('tab-workspace').append(root);
  return officekitSysParts(root);
}
function officekitSysParts(root) {
  const id=root.id;
  return {root,meta:document.getElementById(`${id}-meta`),body:document.getElementById(`${id}-body`),dock:document.getElementById(`${id}-dock`),status:document.getElementById(`${id}-status`)};
}
function officekitSysShow(id, on, title, description) {
  const root=document.getElementById(id);if(!root)return;
  root.hidden=!on;if(!on)return;
  const heading=document.getElementById('direct-file-title'),text=document.getElementById('direct-file-description');
  if(heading){heading.textContent=title;heading.hidden=false;}
  if(text){text.textContent=description;text.hidden=false;}
  const picker=document.getElementById('direct-selections');if(picker)picker.hidden=true;
}
function officekitSysStatus(node, text, error=false) {
  if(!node)return;node.textContent=text;node.classList.toggle('is-error',!!error);node.setAttribute('role',error?'alert':'status');
}
// An in-page confirmation: Cancel and one action (two buttons, inside the dialog).
function officekitSysDialog(id, confirmText, confirm) {
  const existing=document.getElementById(id);if(existing)return existing;
  const dialog=officekitSysNode('dialog','','modal ok-storage-dialog');dialog.id=id;dialog.setAttribute('aria-labelledby',`${id}-title`);
  const box=officekitSysNode('div','','modal-box');const heading=officekitSysNode('h2','');heading.id=`${id}-title`;
  const text=officekitSysNode('div','','ok-storage-dialog-text');text.id=`${id}-text`;
  const cancel=officekitSysNode('button','Cancel','btn btn-outline');cancel.type='button';cancel.id=`${id}-cancel`;cancel.onclick=()=>dialog.close();
  const ok=officekitSysNode('button',confirmText,'btn btn-primary');ok.type='button';ok.id=`${id}-apply`;ok.onclick=()=>{dialog.close();confirm();};
  const actions=officekitSysNode('div','','modal-action');actions.append(cancel,ok);box.append(heading,text,actions);dialog.append(box);
  document.getElementById('tab-workspace').append(dialog);return dialog;
}
