/* AI agents, the after-unlock agent setup, Help menu and dialogs, History, the unlock page, and transitions. */

/* ── transitions ──
   Most page changes are a quiet fade. Only a card that opens its own page (a tool tile, a dashboard tile)
   grows to cover the content area, and Back shrinks the page into that card again. */
const RM=matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT='cubic-bezier(.22,1,.36,1)', EASE_COVER='cubic-bezier(.32,.72,0,1)';
function fadeSwap(update){
  update();
  if(RM.matches) return;
  const v=$('#scroll>.view.on'); if(v) v.animate([{opacity:0,transform:'translateY(4px)'},{opacity:1,transform:'none'}],{duration:220,easing:EASE_OUT});
}
const coverColors=()=>{ const cs=getComputedStyle(document.documentElement); return [cs.getPropertyValue('--card').trim(),cs.getPropertyValue('--bg').trim()]; };
const EASE_EMPH='cubic-bezier(.45,0,.15,1)';
function insetOf(el){ const r=el.getBoundingClientRect(), b=$('#scroll').getBoundingClientRect(); return `inset(${r.top-b.top}px ${b.right-r.right}px ${b.bottom-r.bottom}px ${r.left-b.left}px round 14px)`; }
const onScreen=el=>{ const r=el.getBoundingClientRect(), b=$('#scroll').getBoundingClientRect(); return r.width>0&&r.top>=b.top-4&&r.bottom<=b.bottom+4; };
/* A still copy of the scroll area as it looks now, laid over (or under) the live one while the page changes. */
function freeze(z){
  const sc=$('#scroll'), y=sc.scrollTop, c=sc.cloneNode(true);
  c.removeAttribute('id'); $$('[id]',c).forEach(e=>e.removeAttribute('id'));
  c.classList.add('frozen'); c.style.top=sc.offsetTop+'px'; c.style.height=sc.clientHeight+'px'; c.style.zIndex=z;
  $('.content').appendChild(c); c.scrollTop=y; return c;
}
const drop=el=>el.parentNode&&el.parentNode.removeChild(el);
/* Where a card sits, as a transform of the whole content area: the page scaled down to the card's width,
   moved onto it, and cut to its height with its rounded corners. */
function cardFrame(card){
  const b=$('#scroll').getBoundingClientRect(), r=card.getBoundingClientRect(), k=r.width/b.width;
  return {transform:`translate(${r.left-b.left}px,${r.top-b.top}px) scale(${k})`, clipPath:`inset(0px 0px ${Math.max(0,b.height-r.height/k)}px 0px round ${14/k}px)`};
}
const FULL={transform:'none',clipPath:'inset(0px 0px 0px 0px round 0px)'};
/* Into a page: the new page is drawn at once and scales up out of the card until it fills the content area.
   The old page stays underneath and steps back a little, so there is never a blank frame. */
function growCover(card,update){
  if(RM.matches||!card||!card.animate||!onScreen(card)){ fadeSwap(update); return; }
  const [cardBg,pageBg]=coverColors(), sc=$('#scroll'), from=cardFrame(card), D=560;
  const under=freeze(1);
  update();
  sc.classList.add('morph');
  const a=sc.animate([{...from,backgroundColor:cardBg},{...FULL,backgroundColor:pageBg}],{duration:D,easing:EASE_EMPH});
  const v=$('#scroll>.view.on'); if(v) v.animate([{opacity:0},{opacity:0,offset:.15},{opacity:1,offset:.75},{opacity:1}],{duration:D,easing:'linear'});
  under.style.transformOrigin='50% 40%';
  under.animate([{opacity:1,transform:'none'},{opacity:.35,transform:'scale(.97)'}],{duration:D,easing:EASE_EMPH,fill:'forwards'});
  const end=()=>{ sc.classList.remove('morph'); drop(under); };
  a.finished.then(end,end);
}
/* Back: the page you leave scales down into the card it came from, over the page you return to. */
function shrinkCover(update,sel){
  if(RM.matches){ update(); return; }
  const [cardBg,pageBg]=coverColors(), over=freeze(30);
  over.style.backgroundColor=pageBg;
  update();
  const card=sel&&$(sel,$('#scroll>.view.on'));
  if(!card||!onScreen(card)){ over.animate([{opacity:1},{opacity:0}],{duration:240,easing:'ease-out',fill:'forwards'}).finished.then(()=>drop(over)); return; }
  const to=cardFrame(card), D=480;
  over.classList.add('morphing');
  [...over.children].forEach(k=>k.animate([{opacity:1},{opacity:0,offset:.6},{opacity:0}],{duration:D,easing:'linear',fill:'forwards'}));
  over.animate([{...FULL,backgroundColor:pageBg,opacity:1},{...to,backgroundColor:cardBg,opacity:1,offset:.9},{...to,backgroundColor:cardBg,opacity:0}],{duration:D,easing:EASE_EMPH,fill:'forwards'}).finished.then(()=>drop(over));
}

/* Sheets, menus and panels: a short fade and settle, no zoom. */
/* A section that opens in place grows to its height; closing shrinks it, then the page redraws. */
function openHeight(el){
  if(RM.matches) return;
  const h=el.scrollHeight;
  el.animate([{height:'0px'},{height:h+'px'}],{duration:300,easing:EASE_OUT});
  el.firstElementChild&&el.firstElementChild.animate([{opacity:0,transform:'translateY(-6px)'},{opacity:1,transform:'none'}],{duration:260,delay:40,easing:EASE_OUT,fill:'backwards'});
}
function closeHeight(el,done){
  if(RM.matches) return done();
  const a=el.animate([{height:el.offsetHeight+'px',opacity:1},{height:'0px',opacity:0}],{duration:200,easing:EASE_EMPH,fill:'forwards'});
  a.onfinish=done;
}
function growFrom(el){
  if(RM.matches||!el.animate) return;
  el.animate([{opacity:0,transform:'scale(.97)'},{opacity:1,transform:'none'}],{duration:200,easing:EASE_OUT});
}
function shrinkTo(el,done){
  if(RM.matches||!el.animate){ done(); return; }
  el.animate([{opacity:1,transform:'none'},{opacity:0,transform:'scale(.98)'}],{duration:140,easing:'ease-in'}).finished.then(done,done);
}

/* ── AI agents (Settings) ── */
const AGENTS={tab:'Claude Code',groups:{pdf:1,image:1,calc:1,privacy:1,dev:1,system:1},targets:{'claude-code':1,codex:1},installed:false};
const MCP={'Claude Code':['command','claude mcp add officekit -- "/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media" --agent-mcp','Run this once in a terminal, then restart Claude Code.'],
  'Claude Desktop':['json','{\n  "mcpServers": {\n    "officekit": {\n      "command": "/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media",\n      "args": ["--agent-mcp"]\n    }\n  }\n}','Merge into claude_desktop_config.json, then restart Claude Desktop.'],
  'Cursor':['json','{\n  "mcpServers": {\n    "officekit": {\n      "command": "/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media",\n      "args": ["--agent-mcp"]\n    }\n  }\n}','Add to ~/.cursor/mcp.json, then restart Cursor.'],
  'Codex':['toml','[mcp_servers.officekit]\ncommand = "/Applications/OfficeKit.app/Contents/Resources/binaries/officekit-media"\nargs = ["--agent-mcp"]','Add to ~/.codex/config.toml, then restart Codex.']};
function renderAgents(){
  const free=!unlocked();
  const G=[['pdf','PDF','Text, tables, merge, split, compress, protect'],['image','Images','Convert, resize, remove metadata'],['calc','Calculators and units','Loans, tax, percentages, conversions'],['privacy','Privacy','Find and redact personal information'],['dev','Developer and security','JSON, Base64, JWT, hashes'],['system','System info','Read-only machine details']];
  const m=MCP[AGENTS.tab];
  return `<div class="pagehead"><div><h1>AI agents</h1><p>Let Claude Code, Codex, Cursor and Claude Desktop run OfficeKit tools on this Mac, instead of reading big files into the chat.</p></div></div>
  ${free?`<div class="freeline" style="margin:0 0 14px">${ico('lock')}<span>Agents can use the free tools now: calculators, converters and developer tools. PDF, images and privacy tools come with the full version.</span><a class="link acc" data-act="activate">Activate</a></div>`:''}
  <div class="scard"><h2 style="display:flex;gap:8px;align-items:center">Agent skill <span class="chip-ok">Recommended</span></h2>
    <p class="muted" style="font-size:13px;padding:0 12px 6px">A short guide that tells your AI agent when to use OfficeKit instead of reading large files itself. It costs about 80 tokens until it is used. Pick the agents you use.</p>
    ${[['claude-code','Claude Code','~/.claude/skills/officekit',1],['codex','Codex','~/.agents/skills/officekit',1]].map(a=>`<div class="checkrow" role="checkbox" aria-checked="${!!AGENTS.targets[a[0]]}" data-agt="${a[0]}"><span class="ck">${ico('check')}</span><span class="t"><b style="font-weight:500">${a[1]}</b><span class="mono">${a[2]}</span></span>${AGENTS.installed?'<span class="chip-ok">Installed</span>':'<span class="chip-n">Found on this Mac</span>'}</div>`).join('')}
    <div class="srow"><span class="t"><span>An agent that is not on this Mac is skipped. A skill with another author is never overwritten.</span></span><a class="link acc" data-act="agentsetup">${AGENTS.installed?'Reinstall':'Install skill…'}</a></div></div>
  <div class="scard"><h2>Connect through MCP</h2><p class="muted" style="font-size:13px;padding:0 12px 6px">For apps without skills, or for tasks with many calls. Adds about 770 tokens of tool descriptions per session. Copy the setting for your app, paste it once, then restart that app.</p>
    <div class="ttabs" role="tablist" style="margin:4px 12px 0">${Object.keys(MCP).map(k=>`<button role="tab" aria-selected="${k===AGENTS.tab}" data-mcp="${k}">${k}</button>`).join('')}</div>
    <div class="mcp" style="margin-top:10px">${esc(m[1])}</div><div class="srow"><span class="t"><span>${m[2]}</span></span><span class="chip-ok">Helper ready</span><a class="link acc" data-act="copymcp">Copy</a></div></div>
  <div class="scard"><h2>What agents can use</h2><p class="muted" style="font-size:13px;padding:0 12px 6px">Fewer groups keeps the agent’s context small. These choices apply to the skill and to MCP.</p>
    ${G.map(g=>`<div class="srow swrow" role="switch" aria-checked="${!!AGENTS.groups[g[0]]}" tabindex="0" data-agg="${g[0]}"><span class="t"><b>${g[1]}</b><span>${g[2]}</span></span>${free&&!['calc','dev'].includes(g[0])?`<span class="lockchip">${ico('lock')}Full version</span>`:''}<span class="sw"></span></div>`).join('')}
    <p class="faint" style="font-size:12.5px;padding:8px 12px">Changes apply the next time the agent app starts.</p></div>
  <div class="scard"><h2>Files agents can use</h2><p class="muted" style="font-size:13px;padding:0 12px 6px">Agents read only from these folders. Results are saved as new files; originals are never changed.</p>
    <div class="srow"><span class="t"><b>Read from</b><span class="mono">~/Documents · ~/Downloads · ~/Desktop</span></span><a class="link acc">Change…</a></div>
    <div class="srow"><span class="t"><b>Save results to</b><span class="mono">~/OfficeKit Output</span></span><a class="link">Show output folder</a></div></div>
  <div class="scard"><h2>Try asking your agent</h2>${[['“Merge the three invoices in Downloads and pull out the tables.”','The PDFs stay out of the chat; only the saved file’s path comes back.'],['“Find personal information in contract.pdf and make a redacted copy.”','You approve which findings are redacted.'],['“What is the EMI on 40 lakh at 8.5% over 20 years?”','Exact maths from OfficeKit instead of the model’s estimate.']].map(x=>`<div class="srow"><span class="t"><b>${x[0]}</b><span>${x[1]}</span></span></div>`).join('')}</div>
  <div class="freeline" style="max-width:740px">${ico('shield')}<span><b style="color:var(--ink)">Privacy:</b> OfficeKit works offline, but what an agent receives back (extracted text, numbers, file names) goes to that agent’s AI provider under their terms. Clipboard history, snippets, dictation and transcripts are never shared with agents.</span></div>`;
}

/* ── After unlock: connect your agents in one go (new UX, animated) ── */
async function agentSetup(fromUnlock){
  winAway(false);
  const H=[['claude-code','Claude Code','skill + MCP','found'],['codex','Codex','skill + MCP','found'],['cursor','Cursor','MCP','found'],['claude-desktop','Claude Desktop','MCP','missing']];
  const sel={ 'claude-code':1,codex:1,cursor:1 };
  const paint=(stage)=>{
    sheet(`<div style="display:flex;gap:14px;align-items:center"><span class="okseal">${ico('check')}</span><div><h2>${fromUnlock?'OfficeKit is unlocked':'Connect your AI agents'}</h2><p class="sub">${fromUnlock?'Every tool now runs on this Mac. Want your AI agents to use them too?':'OfficeKit found these agent apps on this Mac.'}</p></div></div>
      <div class="harness" id="harness">${H.map(h=>`<div class="hrow ${h[3]}" data-h="${h[0]}" role="checkbox" aria-checked="${!!sel[h[0]]}" ${h[3]==='missing'?'aria-disabled="true"':''}><span class="ck">${ico('check')}</span><span class="hlogo">${h[1].split(' ').map(w=>w[0]).join('')}</span><span class="t"><b>${h[1]}</b><span>${h[3]==='missing'?'Not on this Mac · skipped':h[2]}</span></span><span class="hstate"></span></div>`).join('')}</div>
      <div class="term" id="term" hidden></div>
      <div class="acts">${stage==='done'?`<a class="link" data-act="openagents">Agent settings</a><button class="btn primary" data-act="close">Done</button>`:`<a class="link" data-act="close">${fromUnlock?'Not now':'Cancel'}</a><button class="btn primary" id="hgo">Connect ${Object.keys(sel).length} agents</button>`}</div>`,true);
    const s=$('#sheet'); s.classList.add('wide');
    $$('.hrow',s).forEach(r=>r.onclick=()=>{ if(r.getAttribute('aria-disabled')) return; sel[r.dataset.h]=!sel[r.dataset.h]; if(!sel[r.dataset.h]) delete sel[r.dataset.h]; r.setAttribute('aria-checked',!!sel[r.dataset.h]); const b=$('#hgo'); if(b){ const n=Object.keys(sel).length; b.textContent=n?`Connect ${n} agent${n>1?'s':''}`:'Choose an agent'; b.disabled=!n; } });
    const go=$('#hgo'); if(go) go.onclick=run;
  };
  const run=async()=>{
    $('#hgo').disabled=true; $('#hgo').innerHTML='<span class="spin"></span>Connecting…';
    for(const r of $$('.hrow')){ if(!sel[r.dataset.h]) continue; const s=$('.hstate',r);
      for(const step of ['Writing the skill','Adding the MCP server','Checking it answers']){ if(r.dataset.h==='cursor'&&step==='Writing the skill') continue; s.innerHTML=`<span class="spin" style="width:12px;height:12px;border:2px solid var(--accent);border-right-color:transparent;border-radius:50%;animation:spin .7s linear infinite;display:inline-block"></span> ${step}`; await sleep(420); }
      s.innerHTML=`<span class="chip-ok">Connected</span>`; r.classList.add('ok'); }
    AGENTS.installed=true;
    const term=$('#term'); term.hidden=false; term.innerHTML='';
    const lines=[['$ ','claude "merge the lease PDFs on my Desktop and give me the tables"'],['⏺ ','officekit · pdf_merge  3 files → Lease-pack.pdf (20 pages)'],['⏺ ','officekit · pdf_table_extractor  2 tables → Lease-pack_tables.xlsx'],['✓ ','Done. The PDFs never entered the chat; only the saved paths came back.']];
    for(const [p,l] of lines){ const d=document.createElement('div'); d.innerHTML=`<span class="pp">${p}</span><span class="tt"></span>`; term.appendChild(d); const tt=$('.tt',d); for(let i=0;i<=l.length;i+=3){ tt.textContent=l.slice(0,i); await sleep(12); } tt.textContent=l; await sleep(180); }
    const acts=$('#sheet .acts'); acts.innerHTML=`<a class="link" data-act="openagents">Agent settings</a><button class="btn primary" data-act="close">Done</button>`; countButtons();
  };
  paint('ask'); growFrom($('#sheet'));
}

/* ── Help (?) menu and its dialogs ── */
function helpMenu(){
  const m=$('#helpmenu');
  if(m.classList.contains('on')){ m.classList.remove('on'); return; }
  m.innerHTML=`${unlocked()?'':''}<button class="mrow" data-act="update">Check for updates…</button><button class="mrow" data-act="tour">Take the tour</button><button class="mrow" data-act="shortcuts">Keyboard shortcuts<span class="kcs"><span class="kc">⌘</span><span class="kc">/</span></span></button><button class="mrow" data-act="report">Report a problem…</button><div class="msep"></div><div class="mrow" style="cursor:default">Appearance<div class="seg" style="margin-left:auto" id="helptheme">${['Light','Dark','Auto'].map(x=>`<button aria-pressed="${(document.documentElement.dataset.theme||'light')===x.toLowerCase()}" data-ht="${x.toLowerCase()}">${x}</button>`).join('')}</div></div><div class="msep"></div><div class="mrow faint" style="cursor:default;font-size:12.5px">OfficeKit 1.0.190 · ${unlocked()?'Activated':'Free tools'}<br>Files stay on this Mac</div>`;
  m.classList.add('on'); growFrom(m);
}
function shortcutsDialog(){
  const S=[['Anywhere on this Mac',[['Launcher','⌃⌥Space'],['Clipboard history','⌘⌥V'],['Snippets','⌘⌥S'],['Screenshot','⌘⇧6'],['Speech to text','Hold Left ⌥']]],['In OfficeKit',[['Search','⌘K'],['Settings','⌘,'],['Run the tool’s action','⌘↩'],['Open files','⌘O'],['Back','⌘[ or Esc'],['Keyboard shortcuts','⌘/']]],['Window layouts',[['Left half','⌃⌥←'],['Right half','⌃⌥→'],['Maximize','⌃⌥↩'],['Center','⌃⌥C']]]];
  sheet(`<h2>Keyboard shortcuts</h2><div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:14px">${S.map(([h,r])=>`<div><div class="faint" style="font-size:12px;font-weight:600;margin-bottom:6px">${h}</div>${r.map(x=>`<div style="display:flex;justify-content:space-between;padding:5px 0;border-top:1px solid var(--line);font-size:13.5px"><span>${x[0]}</span><span class="mono faint">${x[1]}</span></div>`).join('')}</div>`).join('')}</div><div class="acts"><a class="link" data-act="allsettings">Change shortcuts in Settings</a><button class="btn primary" data-act="close">Done</button></div>`,true); growFrom($('#sheet'));
}
function reportDialog(){
  sheet(`<h2>Help &amp; feedback</h2><div class="ttabs" style="margin:10px 0 12px"><button role="tab" aria-selected="true">New report</button><button role="tab" aria-selected="false">My reports</button></div><div class="fields"><div class="fld"><label>What happened?</label><textarea class="ta" style="min-height:100px;font-family:var(--font)" placeholder="What you did, what you expected, what you saw"></textarea></div><div class="swrow" role="switch" aria-checked="true" tabindex="0"><span>Attach app logs (no file contents)</span><span class="sw"></span></div></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="sentreport">Send report</button></div>`); growFrom($('#sheet'));
}
function updateBanner(){
  const n=$('#notice'); n.hidden=false; n.className='notice'; n.innerHTML=`${ico('download')}<span><b>OfficeKit 1.0.191 is ready.</b> Faster PDF previews and two new calculators. <a class="link acc" data-act="whatsnew">What’s new</a></span><span style="margin-left:auto;display:flex;gap:12px;align-items:center"><a class="link acc" data-act="doupdate">Update and restart</a><button class="tbtn" data-act="closenotice" aria-label="Dismiss">${ico('x')}</button></span>`;
}
async function tour(){
  const steps=[['#search','Search finds a tool by what you want to do, like “shrink pdf” or “bank statement to excel”.'],['.side','Every tool, grouped. Paid tools open too, so you can look around first.'],['#mb-ok','The menu-bar icon holds Quick controls: speech, windows, clipboard and live stats.']];
  for(const [sel,txt] of steps){ const el=$(sel); if(!el) continue; const r=el.getBoundingClientRect(), mr=$('#mac').getBoundingClientRect(); const tip=$('#tourtip'); tip.innerHTML=`${esc(txt)}<div style="display:flex;justify-content:space-between;margin-top:8px"><span class="faint">${steps.findIndex(s=>s[0]===sel)+1} of ${steps.length}</span><a class="link acc" data-act="tournext">Next</a></div>`; tip.style.left=Math.min(mr.width-300,Math.max(10,r.left-mr.left))+'px'; tip.style.top=(r.bottom-mr.top+10)+'px'; tip.classList.add('on'); el.classList.add('tourhi'); await new Promise(res=>window.__tourNext=res); el.classList.remove('tourhi'); }
  $('#tourtip').classList.remove('on');
}

/* ── History and the unlock page ── */
function renderHistory(){
  $('#v-history').innerHTML=`<div class="pagehead"><div><h1>History</h1><p>Saved results and tools you used recently. Kept on this Mac.</p></div><a class="link" style="margin-left:auto">Clear history</a></div>
  <div class="card"><h2>Saved results</h2><div class="rlist">${[['Q4 board pack.pdf','Merge PDFs · today 10:12'],['Statement-Mar.xlsx','Bank Statement Extractor · yesterday'],['customer-notes-masked.txt','Find & Mask Personal Information · Mon'],['Team sync notes.md','Meeting Notes · Tue']].map(x=>`<div class="li"><b>${x[0]}</b><span>${x[1]}</span><a class="link">Show in Finder</a></div>`).join('')}</div></div>
  <div class="card"><h2>Recent tools</h2><div class="tools" style="grid-template-columns:1fr 1fr">${st.recent.map(id=>tl(BYID[id])).join('')}</div></div>`;
}
function renderUnlock(){
  const free=TOOLS.filter(isFree).length, all=TOOLS.length;
  $('#v-unlock').innerHTML=`<div class="tool" style="max-width:900px"><div class="unlockhero"><svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#icon"/></svg><div><h1>Unlock every tool</h1><p>One purchase, on up to 3 Macs. Everything keeps running on this Mac, offline.</p></div></div>
  <div class="split" style="grid-template-columns:1fr 1fr;margin-top:20px">
    <div class="card"><h2>Free, always</h2><div class="rlist">${[['Calculators and unit converters','Loans, tax, dates, units, colours'],['Developer and text tools','JSON, Base64, JWT, diff, regex, QR'],['This Mac, live','CPU, memory, storage, network, battery'],['Look inside any tool','Open it, try it with your files, see the result before you unlock'],['Launcher and the last 5 clips','⌃⌥Space and ⌘⌥V from any app']].map(x=>`<div class="li"><b>${x[0]}<span class="faint" style="display:block;font-weight:400;font-size:12.5px;font-family:var(--font)">${x[1]}</span></b></div>`).join('')}</div></div>
    <div class="card" style="box-shadow:var(--shadow),0 0 0 1.5px var(--accent)"><h2 style="color:var(--accent-ink)">Full version</h2><div class="rlist">${[['Every PDF and image tool','Merge, compress, edit, sign, convert, remove backgrounds'],['Free up space','Clean caches, duplicates, old downloads, apps and leftovers'],['Voice','Speech to text, Meeting Notes with action items, Speech Coach'],['Privacy','Find and mask personal information, password generator'],['Finance','Bank statements to Excel, invoices, quotes and receipts'],['Your AI agents','Claude Code, Codex and Cursor run OfficeKit tools'],['Clipboard history and snippets','Everything you copy, searchable; text by keyword']].map(x=>`<div class="li"><b>${x[0]}<span class="faint" style="display:block;font-weight:400;font-size:12.5px;font-family:var(--font)">${x[1]}</span></b></div>`).join('')}</div></div></div>
  <div style="display:flex;gap:12px;align-items:center;margin-top:18px"><span class="faint" style="font-size:13px">Every other tool unlocks, including the ones added in updates. Have a key already?</span><a class="link acc" data-act="activate">Activate</a></div></div>`;
}
