/* Startup items (System; approved mock storage-cleaner-parity.html, frame 6). Launch agents in ~/Library/LaunchAgents
   (Your login) and /Library/LaunchAgents (All users), loaded when the page opens. A switch turns one off or on at once
   through the native `startup_item_set` command; nothing is deleted. The switch moves straight away and goes back if
   macOS refuses. No counted buttons. */
const officekitStartup = { items:[], checkedAt:null, view:'idle', message:'', pending:new Set(), loadToken:0 };
const officekitStartupPageId = 'startup-system';
const officekitStartupTitle = 'Startup items';
const officekitStartupDescription = 'Background helpers that start when you log in. Switching one off doesn’t delete it; you can switch it back on any time.';
const officekitStartupMaxItems = 500;
const officekitStartupKeys = ['id','label','name','publisher','scope','enabled','loaded','broken','switchable','program'];
const officekitStartupSections = Object.freeze([['user','Your login'],['all','All users · asks for your password']]);

/* ---- Validation ---- */
function officekitStartupValidateItem(item) {
  if(!officekitSysExact(item,officekitStartupKeys)||typeof item.id!=='string'||!/^[0-9a-f]{32}$/.test(item.id)||!officekitSysText(item.label,512,1)||!officekitSysText(item.name,512,1)
    ||!(item.publisher===null||officekitSysText(item.publisher,256))||!['user','all'].includes(item.scope)||!['enabled','loaded','broken','switchable'].every(key=>typeof item[key]==='boolean')
    ||!(item.program===null||officekitSysText(item.program,4096)))officekitSysInvalid();
  return item;
}
function officekitStartupValidateList(list) {
  if(!officekitSysExact(list,['items','checkedAt'])||!Array.isArray(list.items)||list.items.length>officekitStartupMaxItems||!officekitSysTime(list.checkedAt))officekitSysInvalid();
  list.items.forEach(officekitStartupValidateItem);
  if(new Set(list.items.map(item=>item.id)).size!==list.items.length)officekitSysInvalid();
  return list;
}
function officekitStartupSummary(items) {
  return `${officekitSysCount(items.length,'item')} · ${items.filter(item=>item.enabled).length} on`;
}

/* ---- Opening and loading (on open; there is no Load or Refresh button) ---- */
function officekitStartupShow(on) {
  if(!on&&!document.getElementById(officekitStartupPageId))return;
  officekitSysPage(officekitStartupPageId);officekitSysShow(officekitStartupPageId,on,officekitStartupTitle,officekitStartupDescription);
}
function officekitStartupOpen() {
  officekitStartupShow(true);
  return officekitStartupLoad();
}
async function officekitStartupLoad() {
  const token=++officekitStartup.loadToken;
  officekitStartup.view=officekitStartup.items.length?officekitStartup.view:'loading';
  officekitSysStatus(document.getElementById(`${officekitStartupPageId}-status`),'Switch changes apply at once.');officekitStartupRender();
  try{
    const list=officekitStartupValidateList(await officekitSysRequest('/api/startup-items'));
    if(token!==officekitStartup.loadToken)return;
    officekitStartup.items=list.items;officekitStartup.checkedAt=list.checkedAt;officekitStartup.pending=new Set();officekitStartup.view='results';
  }catch(error){
    if(token!==officekitStartup.loadToken)return;
    officekitStartup.items=[];officekitStartup.view='message';officekitStartup.message=officekitSysMessage(error,'The startup items could not be read. Try again.');
  }
  officekitStartupRender();
}

/* ---- Switching: the switch moves at once and goes back if macOS refuses ---- */
async function officekitStartupSet(itemId, enabled) {
  const index=officekitStartup.items.findIndex(item=>item.id===itemId);
  const item=officekitStartup.items[index];
  if(!item||!item.switchable||officekitStartup.pending.has(itemId)||item.enabled===enabled)return false;
  const status=document.getElementById(`${officekitStartupPageId}-status`);
  officekitStartup.items[index]={...item,enabled};officekitStartup.pending.add(itemId);officekitStartupRender();
  try{
    const updated=officekitStartupValidateItem(await officekitSysNative('startup_item_set',{itemId,enabled}));
    if(updated.id!==itemId)officekitSysInvalid();
    const now=officekitStartup.items.findIndex(entry=>entry.id===itemId);if(now>=0)officekitStartup.items[now]=updated;
    officekitStartup.pending.delete(itemId);officekitStartupRender();
    officekitSysStatus(status,`${updated.name} is ${updated.enabled?'on':'off'}.`);
    return true;
  }catch(error){
    const now=officekitStartup.items.findIndex(entry=>entry.id===itemId);if(now>=0)officekitStartup.items[now]={...officekitStartup.items[now],enabled:item.enabled};
    officekitStartup.pending.delete(itemId);officekitStartupRender();
    officekitSysStatus(status,officekitSysMessage(error,`${item.name} could not be switched ${enabled?'on':'off'}.`),true);
    return false;
  }
}

async function officekitStartupOpenLoginItems() {
  try{await officekitSysNative('security_settings_open',{pane:'login-items'});}
  catch(error){officekitSysStatus(document.getElementById('startup-system-status'),officekitSysMessage(error,'System Settings could not be opened.'),true);}
}

/* ---- Rendering ---- */
function officekitStartupRender() {
  const page=document.getElementById(officekitStartupPageId);if(!page)return;
  const {meta,body,status}=officekitSysParts(page);
  const view=officekitStartup.view;
  if(view==='loading'||view==='idle'){meta.replaceChildren(officekitSysNode('span','Reading startup items…'));body.replaceChildren();officekitSysStatus(status,'Switch changes apply at once.');return;}
  if(view==='message'){meta.replaceChildren();body.replaceChildren(officekitSysNode('p',officekitStartup.message,'ok-storage-hint'));officekitSysStatus(status,'Nothing was changed.');return;}
  meta.replaceChildren(officekitSysNode('span',officekitStartupSummary(officekitStartup.items)));
  const nodes=[];
  for(const [scope,label]of officekitStartupSections){
    const items=officekitStartup.items.filter(item=>item.scope===scope);if(!items.length)continue;
    const rows=officekitSysNode('div','','ok-storage-rows');rows.id=`startup-${scope}`;
    for(const item of items)rows.append(officekitStartupRow(item));
    nodes.push(officekitSysNode('div',label,'ok-storage-sec'),rows);
  }
  if(!officekitStartup.items.length)nodes.push(officekitSysNode('p','No startup items were found. Nothing starts in the background when you log in, apart from macOS itself.','ok-storage-hint'));
  // Approved frame 6: an in-text link (not counted) to the Login Items pane, from the native fixed pane list.
  const hint=officekitSysNode('p','Apps that add themselves to Login Items are managed by macOS. ','ok-storage-hint');hint.id='startup-login-items';
  if(officekitSysHasNative())hint.append(officekitSysLink('Open Login Items in System Settings',()=>officekitStartupOpenLoginItems(),'startup-open-login-items'));
  else hint.append('They are in System Settings › General › Login Items.');
  nodes.push(hint);
  body.replaceChildren(...nodes);
  if(!status.classList.contains('is-error'))officekitSysStatus(status,'Switch changes apply at once.');
}
function officekitStartupRow(item) {
  const row=officekitSysNode('div','','ok-storage-row');row.id=`startup-row-${item.id}`;
  const icon=officekitSysNode('span',(item.name.match(/[\p{L}\p{N}]/u)?.[0]||'?').toUpperCase(),'ok-systool-ico');icon.setAttribute('aria-hidden','true');
  icon.style.setProperty?.('--c',`hsl(${officekitSysHue(item.label)} 42% 46%)`);
  let sub;
  if(item.broken)sub=['Its program is missing · ',officekitSysNode('span','Broken','ok-storage-tag is-review')];
  else sub=`${item.label}${item.publisher?` · ${item.publisher}`:''}${item.switchable?'':' · can’t be switched here'}`;
  const toggle=officekitSysNode('input','','toggle toggle-sm toggle-success ok-systool-switch');toggle.type='checkbox';toggle.id=`startup-switch-${item.id}`;
  toggle.setAttribute('role','switch');toggle.setAttribute('aria-label',`${item.name} starts at login`);toggle.setAttribute('aria-checked',String(item.enabled));
  toggle.checked=item.enabled;toggle.disabled=!item.switchable||officekitStartup.pending.has(item.id);
  toggle.onchange=()=>{void officekitStartupSet(item.id,toggle.checked);};
  row.append(icon,officekitSysRowText(item.name,sub),toggle);
  return row;
}
