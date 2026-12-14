/* Security check (System; approved mock storage-cleaner-parity.html, frame 7). Reads, on open, whether the protection
   built into macOS is on and up to date: Firewall, FileVault, Gatekeeper, System Integrity Protection, XProtect and
   automatic security updates. It changes nothing; "Open Settings" opens the matching System Settings pane for an item
   that needs attention. No counted buttons ("Check again" is a text link). */
const officekitSecurity = { status:null, view:'idle', message:'', loadToken:0 };
const officekitSecurityPageId = 'security-system';
const officekitSecurityTitle = 'Security check';
const officekitSecurityDescription = 'Checks that the protection built into macOS is on and up to date. It doesn’t replace antivirus and changes nothing on its own.';
// The engine's fixed order and names (officekit/engines/engine_security_check.py ITEM_ORDER and ITEM_NAMES).
const officekitSecurityItems = Object.freeze([
  ['firewall','Firewall'],['filevault','FileVault'],['gatekeeper','Gatekeeper'],['sip','System Integrity Protection'],
  ['xprotect','XProtect'],['auto-security-updates','Automatic security updates'],
]);
// The System Settings pane for an item that needs attention (engine ITEM_PANE). SIP has none: only macOS Recovery changes it.
const officekitSecurityPanes = Object.freeze({ firewall:'firewall', filevault:'filevault', gatekeeper:'privacy-security', sip:null, xprotect:'software-update', 'auto-security-updates':'software-update' });
const officekitSecurityStates = Object.freeze({ on:['On','ok'], current:['Current','ok'], off:['Off','att'], outdated:['Out of date','att'], unknown:['Unknown','unknown'] });
const officekitSecurityRecoveryNote = 'Can only be turned on from macOS Recovery';

/* ---- Validation ---- */
function officekitSecurityValidate(status) {
  if(!officekitSysExact(status,['checkedAt','items','onCount','attentionCount'])||!officekitSysTime(status.checkedAt)||!Array.isArray(status.items)||status.items.length!==officekitSecurityItems.length
    ||!Number.isSafeInteger(status.onCount)||!Number.isSafeInteger(status.attentionCount))officekitSysInvalid();
  status.items.forEach((item,index)=>{
    if(!officekitSysExact(item,['id','state','detail','version'])||item.id!==officekitSecurityItems[index][0]||!Object.hasOwn(officekitSecurityStates,item.state)
      ||!officekitSysText(item.detail,200)||!(item.version===null||officekitSysText(item.version,64)))officekitSysInvalid();
  });
  const counts=officekitSecurityCounts(status.items);
  if(status.onCount!==counts.on||status.attentionCount!==counts.attention)officekitSysInvalid();
  return status;
}
function officekitSecurityCounts(items) {
  return {on:items.filter(item=>['on','current'].includes(item.state)).length,attention:items.filter(item=>['off','outdated'].includes(item.state)).length,
    unknown:items.filter(item=>item.state==='unknown').length,total:items.length};
}
// The headline: "5 of 6" and "protections are on. 1 needs attention."
function officekitSecuritySummary(items) {
  const counts=officekitSecurityCounts(items);
  const notes=[];
  if(counts.attention)notes.push(`${counts.attention} ${counts.attention===1?'needs':'need'} attention.`);
  if(counts.unknown)notes.push(`${counts.unknown} couldn’t be read.`);
  return {figure:`${counts.on} of ${counts.total}`,lead:'protections are on.',note:notes.join(' '),text:['protections are on.',...notes].join(' '),attention:counts.attention};
}
function officekitSecurityNeedsAttention(item) { return ['off','outdated'].includes(item.state); }

/* ---- Opening and loading (on open; Check again reads it once more) ---- */
function officekitSecurityShow(on) {
  if(!on&&!document.getElementById(officekitSecurityPageId))return;
  officekitSysPage(officekitSecurityPageId);officekitSysShow(officekitSecurityPageId,on,officekitSecurityTitle,officekitSecurityDescription);
}
function officekitSecurityOpen() {
  officekitSecurityShow(true);
  return officekitSecurityLoad();
}
async function officekitSecurityLoad() {
  const token=++officekitSecurity.loadToken;
  officekitSecurity.view='loading';officekitSecurityRender();
  try{
    const status=officekitSecurityValidate(await officekitSysRequest('/api/security-status'));
    if(token!==officekitSecurity.loadToken)return;
    officekitSecurity.status=status;officekitSecurity.view='results';
  }catch(error){
    if(token!==officekitSecurity.loadToken)return;
    officekitSecurity.view='message';officekitSecurity.message=officekitSysMessage(error,'The security status could not be read. Try again.');
  }
  officekitSecurityRender();
}
async function officekitSecurityOpenSettings(item) {
  const pane=officekitSecurityPanes[item.id],status=document.getElementById(`${officekitSecurityPageId}-status`);
  if(!pane)return;
  try{await officekitSysNative('security_settings_open',{pane});}
  catch(error){officekitSysStatus(status,officekitSysMessage(error,'System Settings could not be opened.'),true);}
}

/* ---- Rendering ---- */
function officekitSecurityRender() {
  const page=document.getElementById(officekitSecurityPageId);if(!page)return;
  const {meta,body,status}=officekitSysParts(page);
  const view=officekitSecurity.view;
  officekitSysStatus(status,'Nothing was changed.');
  if(view==='loading'||view==='idle'){meta.replaceChildren(officekitSysNode('span','Checking…'));if(!officekitSecurity.status)body.replaceChildren(officekitSysNode('p','Reading the protection settings on this Mac. Nothing goes over the network.','ok-storage-hint'));return;}
  const again=officekitSysLink('Check again',()=>officekitSecurityLoad(),'security-check-again');
  if(view==='message'){meta.replaceChildren(again);body.replaceChildren(officekitSysNode('p',officekitSecurity.message,'ok-storage-hint'));return;}
  const result=officekitSecurity.status;
  meta.replaceChildren(officekitSysNode('span',`Checked ${officekitSysAgo(Date.now()/1000-result.checkedAt)} · `),again);
  const summary=officekitSecuritySummary(result.items);
  const big=officekitSysNode('div','','ok-storage-big');big.id='security-summary';
  const text=officekitSysNode('span','','ok-storage-big-text');
  text.append(officekitSysNode('span',summary.lead));
  if(summary.note)text.append(officekitSysNode('span',' '),officekitSysNode('b',summary.note));
  big.append(officekitSysNode('span',summary.figure,`ok-storage-big-n ok-systool-figure${summary.attention?' is-attention':''}`),text);
  const rows=officekitSysNode('div','','ok-storage-rows');rows.id='security-rows';
  const names=new Map(officekitSecurityItems);
  for(const item of result.items){
    const [label,tone]=officekitSecurityStates[item.state];
    const row=officekitSysNode('div','','ok-storage-row');row.id=`security-row-${item.id}`;
    row.append(officekitSysNode('span',label,`ok-systool-pill is-${tone}`),officekitSysRowText(names.get(item.id),item.detail));
    if(officekitSecurityNeedsAttention(item)){
      if(officekitSecurityPanes[item.id]){if(officekitSysHasNative())row.append(officekitSysRowAction('Open Settings',()=>officekitSecurityOpenSettings(item),`security-settings-${item.id}`));}
      else row.append(officekitSysNode('small',officekitSecurityRecoveryNote,'ok-systool-note'));
    }
    rows.append(row);
  }
  body.replaceChildren(big,rows);
}
