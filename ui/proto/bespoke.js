/* Bespoke tool screens, each drawn from that tool's customNotes (read from the real code). */
const BESPOKE={}, BESPOKE_ACTION={};
const CUSTOM_OVERRIDE={markdown_editor:'markdown',markdown_to_html:'markdown',html_to_markdown:'markdown',markdown_toc:'markdown',pdf_delete_pages:'pdf-pages',pdf_reorder_pages:'pdf-pages',pdf_reverse_pages:'pdf-pages'};
/* The bar for bespoke screens: up to 3 buttons, the last is the primary. */
function ownBar(status,btns,cls){
  const ab=$('#abar'), ids=['b-copy','b-dl','b-act'], s=$('#status');
  st.barFns={}; ab.classList.add('on'); s.className='status '+(cls||''); s.innerHTML=status||'';
  ids.forEach(i=>{ const b=$('#'+i); b.hidden=true; b.disabled=false; b.className='btn'; });
  const use=ids.slice(3-btns.length);
  btns.forEach((x,i)=>{ const b=$('#'+use[i]); b.hidden=false; b.className='btn'+(x.p?' primary':'')+(x.red?' danger':''); b.disabled=!!x.dis; b.innerHTML=(x.ic?ico(x.ic):'')+`<span${i===btns.length-1?' id="b-actl"':''}>${esc(x.l)}</span>`+(x.kc?`<span class="kcs">${x.kc.map(k=>`<span class="kc">${k}</span>`).join('')}</span>`:''); st.barFns[use[i]]=x.fn; });
  if(!btns.length) st.barFns={};
  countButtons();
}
const noBar=()=>{ $('#abar').classList.remove('on'); st.barFns={}; };
const paidOr=(t,label,fn)=>()=>{ if(gate(label||t.n,toolIcon(t),()=>{ openTool(t.id,true); fn(); })) fn(); };

/* ── Colour converter ── */
BESPOKE['color-picker']=(spec,v,t)=>{
  const ts=tstate(spec); ts.fmt=ts.fmt||'HEX'; ts.alpha=ts.alpha??50; ts.recent=ts.recent||['#4f46e5','#f59e0b','#10b981','#0ea5e9'];
  const draw=()=>{
    let r; try{ r=spec.compute({color:ts.values.color}); ts.last=r; ts.err=null }catch(e){ ts.err=e.message; r=ts.last||spec.result; }
    const it=Object.fromEntries(r.items), hex=(it.HEX||'#1F6FEB').slice(0,7);
    v.innerHTML=`<div class="tool" style="max-width:900px"><p class="lede">${esc(spec.lede)}</p><div class="split r">
      <div><div class="swatch" style="background:linear-gradient(${hex}${Math.round(ts.alpha*2.55).toString(16).padStart(2,'0')},${hex}${Math.round(ts.alpha*2.55).toString(16).padStart(2,'0')}),repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/14px 14px"></div>
        <p class="faint" style="font-size:12.5px;margin-top:6px">${ts.alpha>=100?'Opaque':ts.alpha+'% opaque'}</p>
        <div style="display:flex;gap:14px;margin-top:8px"><a class="link acc" data-cp="pick">◉ Pick from screen</a><a class="link" data-cp="panel">Colours…</a><a class="link" data-tool="color_reader">Read an object’s color</a></div>
        <div class="fld" style="margin-top:14px"><label>Opacity <span class="mono">${ts.alpha}%</span></label><input type="range" min="0" max="100" value="${ts.alpha}" data-cp="alpha"></div>
        <div class="fld" style="margin-top:12px"><span class="lbl">Recent</span><div style="display:flex;gap:6px;flex-wrap:wrap">${ts.recent.map(c=>`<button data-cp="recent" data-c="${c}" title="${c}" style="width:24px;height:24px;border-radius:6px;background:${c};box-shadow:inset 0 0 0 1px var(--line-2)"></button>`).join('')}</div></div></div>
      <div><div class="card"><div class="fld"><label for="cpin">Colour value</label><div class="input"><input id="cpin" value="${esc(ts.values.color)}" spellcheck="false" autocomplete="off"><span class="${ts.err?'chip-warn':'chip-ok'}" style="margin-left:8px">${ts.err?'Keeps the last colour':esc((r.title||'').replace('✓ ',''))}</span></div>${ts.err?`<div class="help" style="color:var(--bad)">${esc(ts.err)}</div>`:'<div class="help">Paste or type any format: HEX, rgb(), hsl() or hsv().</div>'}</div>
        <div class="kv" style="margin-top:14px">${['HEX','RGB','HSL','HSV','Swift'].map(k=>`<div class="row" style="cursor:pointer;${ts.fmt===k?'color:var(--accent-ink)':''}" data-cp="fmt" data-k="${k}"><span style="flex:none;width:60px">${k}</span><b class="mono" style="flex:1;text-align:left;font-size:12.5px">${esc(it[k]||'')}</b><a class="link">Copy</a></div>`).join('')}</div></div>
        <div class="pair" style="margin-top:12px"><div class="card" style="background:${hex};color:#fff"><b>Text on this colour</b><div class="mono" style="margin-top:4px">${esc(it['Text on this colour']||'')}</div></div><div class="card"><b style="color:${hex}">This colour on white</b><div class="mono" style="margin-top:4px">${esc(it['This colour on white']||'')}</div></div></div></div></div></div>`;
    ownBar('Click a format to make it the one Copy uses',[{l:'Copy '+ts.fmt,p:1,fn:()=>toast(`Copied ${it[ts.fmt]}`)}]);
    const inp=$('#cpin'); inp.oninput=()=>{ ts.values.color=inp.value; clearTimeout(ts.t); ts.t=setTimeout(()=>{ draw(); const n=$('#cpin'); n.focus(); n.setSelectionRange(n.value.length,n.value.length); },300); };
  };
  v.onclick=e=>{ const c=e.target.closest('[data-cp]'); if(!c) return; const k=c.dataset.cp;
    if(k==='fmt'){ ts.fmt=c.dataset.k; draw(); } else if(k==='recent'){ ts.values.color=c.dataset.c; draw(); } else if(k==='pick'){ toast('Click anywhere on screen to pick a colour · Esc cancels'); } else if(k==='panel') toast('Opens the macOS Colours panel'); };
  v.oninput=e=>{ if(e.target.dataset.cp==='alpha'){ ts.alpha=+e.target.value; const h=(ts.values.color.match(/^#?([0-9a-f]{6})/i)||[])[1]; if(h) ts.values.color='#'+h+Math.round(ts.alpha*2.55).toString(16).padStart(2,'0'); draw(); } };
  draw();
};

/* ── Launcher: opens Settings › Launcher ── */
BESPOKE.launcher=()=>{ renderSettings('launcher'); toast('The launcher lives in Settings. Press ⌃⌥Space in any app to open it.'); };

/* ── Clipboard & Snippets studio ── */
BESPOKE.clipboard=(spec,v,t)=>{
  const ts=tstate(spec); ts.sel=ts.sel??0; ts.board=ts.board||'All Clips';
  const items=[...CLIPS.filter(c=>c[0]!=='dict'),['code','{"order": 1042, "status": "paid"}','Xcode','31 min'],['text','Hi {{name}}, your order {{number}} ships on {{date}}.','Mail','2 h']];
  const draw=()=>{
    const tab=ts.tab||'History';
    const list=tab==='Snippets'?SNIPS.map(s=>['snip',s[3],s[2],s[1]]):tab==='Dictation'?CLIPS.filter(c=>c[0]==='dict'):items.filter(c=>ts.board==='All Clips'||(ts.board==='Pinned Items'&&c[4])||(ts.board==='Code & JSON'&&c[0]==='code')||(ts.board==='Links & URLs'&&c[0]==='link')||(ts.board==='Images'&&c[0]==='img'));
    const cur=list[Math.min(ts.sel,list.length-1)]||list[0];
    const tpl=cur&&/\{\{\w+\}\}/.test(cur[1]);
    v.innerHTML=`<div class="tool wide" style="max-width:none">${tabsHTML(spec,{tab})}${lockLine(t)}<div style="display:grid;grid-template-columns:190px 1fr 1fr;gap:14px;align-items:start">
      <div class="card" style="padding:8px">${['All Clips','Pinned Items','Code & JSON','Links & URLs','Images'].map(b=>`<button class="ni" data-board="${b}" ${b===ts.board?'aria-current="page"':''}>${b}${b==='All Clips'?`<small>${items.length}</small>`:''}</button>`).join('')}<div class="navlabel">Snippet folders</div><button class="ni">Personal<small>2</small></button><button class="ni">Work<small>3</small></button><p class="faint" style="font-size:11.5px;line-height:15px;padding:10px 8px 4px">Copies from 1Password, Bitwarden and Keychain are concealed and ignored.</p></div>
      <div class="card" style="padding:4px"><div class="input" style="margin:6px"><span class="pre">${ico('search')}</span><input placeholder="Search clips"></div>${list.map((c,i)=>`<button class="prow2" style="${i===ts.sel?'background:var(--accent-soft)':''}" data-clip="${i}">${c[0]==='img'?'<span class="thumbimg"></span>':`<span class="well">${ico(c[0]==='link'?'link':c[0]==='code'?'code':c[0]==='snip'?'snip':c[0]==='dict'?'mic':'text')}</span>`}<span class="tx"><b>${esc(c[1].split('\n')[0])}</b><span>${esc(c[2])}${c[3]?' · '+esc(c[3]):''}</span></span></button>`).join('')}</div>
      <div class="card">${cur?`<h2>Preview</h2><pre class="out">${esc(cur[1])}</pre>${tpl?`<div class="unlockfor" style="background:var(--accent-soft)">${ico('spark')}<span><b>Dynamic template detected.</b> Expand &amp; paste fills in name, number and date.</span></div><div style="display:flex;gap:12px;margin-top:8px"><a class="link acc">Expand &amp; paste →</a><a class="link">Save as snippet</a></div>`:''}
        <div class="fld" style="margin-top:12px"><label>Transform</label><div class="input sel"><select>${['None','Trim','UPPER','lower','Title','Slugify','Strip HTML','Format JSON','Minify JSON','Extract URLs','Extract emails'].map(o=>`<option>${o}</option>`).join('')}</select></div></div>
        <div style="display:flex;gap:14px;margin-top:12px"><a class="link">Pin</a><a class="link red">Delete</a><a class="link">More ▾</a></div>`:'<p class="muted">Nothing here yet.</p>'}</div></div>
      <p class="faint" style="font-size:12px;margin-top:10px">Auto-saved to a local database on this Mac.</p></div>`;
    ownBar(cur?`${esc(cur[2])} · ${cur[3]?esc(cur[3])+' ago':''}`:'',[{l:'Copy',fn:paidOr(t,'Clipboard history',()=>toast('Copied'))},{l:'Paste',p:1,kc:['↩'],fn:paidOr(t,'Clipboard history',()=>toast('Pasted into Notes'))}]);
  };
  v.onclick=e=>{ const c=e.target.closest('[data-clip]'),b=e.target.closest('[data-board]'),tb=e.target.closest('[data-ttab]');
    if(c){ts.sel=+c.dataset.clip;draw()} else if(b){ts.board=b.dataset.board;ts.sel=0;draw()} else if(tb){ts.tab=tb.dataset.ttab;ts.sel=0;draw()} };
  draw();
};

/* ── Network diagnostics ── */
BESPOKE.network=(spec,v,t)=>{
  const ts=tstate(spec); ts.mode=ts.mode||(spec.id==='network_interfaces'?'This Mac':'Check a host'); ts.host=ts.host??'';
  const draw=()=>{
    const host=ts.checked;
    const res=host?`<div class="split" style="grid-template-columns:1fr 1fr;margin-top:14px">
      <div class="card"><h2>Ping · ${esc(host)}</h2><div style="font:600 22px var(--display)">Reachable</div><div class="faint" style="font-size:13px">4 of 4 replies · 0% loss</div>
        <div style="position:relative;height:8px;border-radius:4px;background:var(--raised);margin:16px 0 6px"><span style="position:absolute;left:20%;right:30%;top:0;bottom:0;border-radius:4px;background:var(--accent-soft)"></span><span style="position:absolute;left:38%;top:-3px;width:3px;height:14px;border-radius:2px;background:var(--accent)"></span></div>
        <div class="kv">${[['Min','11.2 ms'],['Average','12.6 ms'],['Max','14.9 ms'],['Jitter','1.38 ms']].map(x=>`<div class="row"><span>${x[0]}</span><b>${x[1]}</b></div>`).join('')}</div></div>
      <div class="card"><h2>DNS · system resolver · 38 ms</h2><table class="tb"><thead><tr><th>Type</th><th>Value</th><th></th></tr></thead><tbody>${[['A','93.184.215.14'],['AAAA','2606:2800:21f:cb07:6820:80da:af6b:8b2c'],['NS','a.iana-servers.net'],['MX','0 .'],['TXT','v=spf1 -all']].map(r=>`<tr><td>${r[0]}</td><td class="mono" style="white-space:normal;font-size:12px">${r[1]}</td><td><a class="link">Copy</a></td></tr>`).join('')}</tbody></table><a class="link" style="display:inline-block;margin-top:8px">What these records mean</a></div></div>`:'';
    v.innerHTML=`<div class="tool" style="max-width:940px"><div style="display:flex;gap:12px;align-items:center;margin-bottom:14px"><div class="seg">${['Check a host','This Mac'].map(m=>`<button aria-pressed="${m===ts.mode}" data-nm="${m}">${m}</button>`).join('')}</div><span class="faint" style="font-size:12.5px">DNS and ping send only the host you enter. This Mac is read locally.</span></div>${lockLine(t)}
    ${ts.mode==='Check a host'?`<div class="card"><div class="fld"><label for="nhost">Host name or IP address, then press Enter</label><div class="input"><input id="nhost" value="${esc(ts.host)}" placeholder="example.com" spellcheck="false" autocomplete="off"></div></div>
      <div style="display:flex;gap:12px;margin-top:10px;font-size:13px" class="faint">Recent: <a class="link" data-nh="example.com">example.com</a><a class="link" data-nh="1.1.1.1">1.1.1.1</a><a class="link" data-nh="intranet.local">intranet.local</a><a class="link" style="margin-left:auto" data-nopt>Options ▾</a></div>
      ${ts.opt?`<div class="fields two" style="margin-top:12px"><div class="fld"><label>Record types</label><div class="input sel"><select><option>All</option><option>A</option><option>AAAA</option><option>CNAME</option><option>NS</option><option>MX</option><option>TXT</option><option>SPF</option><option>DKIM</option></select></div></div><div class="fld"><label>Resolver</label><div class="input sel"><select><option>System</option><option>Cloudflare 1.1.1.1</option><option>Google 8.8.8.8</option><option>OpenDNS 208.67.222.222</option><option>Other</option></select></div></div><div class="fld"><label>Ping count</label><div class="input"><input type="number" value="4" min="1" max="10"></div></div><div class="fld"><label>Timeout</label><div class="input"><input type="number" value="3" min=".2" max="5" step=".1"><span class="unit">s</span></div></div></div>`:''}</div>${ts.busy?'<p class="muted" style="margin-top:12px">Looking up and pinging…</p>':res}`
    :`<div class="split" style="grid-template-columns:1fr 1fr"><div class="card"><h2>Online via Wi-Fi · en0</h2><div class="kv">${[['IPv4','192.168.1.24'],['Router','192.168.1.1'],['DNS servers','192.168.1.1 · 1.1.1.1'],['IPv6','fe80::1c2a:4bff:fe19:7a2d']].map(x=>`<div class="row"><span>${x[0]}</span><b class="mono" style="font-size:12.5px">${x[1]}</b><a class="link">Copy</a></div>`).join('')}</div></div><div class="card"><h2>Other interfaces</h2><table class="tb"><tbody>${[['lo0','Up','127.0.0.1'],['utun3','Up','100.82.14.6'],['en1','Inactive','—'],['bridge0','Inactive','—']].map(r=>`<tr><td class="mono">${r[0]}</td><td>${r[1]}</td><td class="mono">${r[2]}</td></tr>`).join('')}</tbody></table></div></div>`}</div>`;
    const status=ts.mode==='This Mac'?'Read from this Mac at 14:35 · nothing sent':host?`${ico('check')}Checked 14:32 · DNS and ping`:'Type a host and press Enter';
    ownBar(status,(ts.mode==='This Mac'||host)?[{l:ts.mode==='This Mac'?'Copy all':'Copy report',p:1,fn:paidOr(t,'Network diagnostics',()=>toast('Copied'))}]:[],host||ts.mode==='This Mac'?'ok':'');
    const h=$('#nhost'); if(h){ h.onkeydown=async e=>{ if(e.key!=='Enter') return; ts.host=h.value.trim().replace(/^https?:\/\//,'').split('/')[0]; if(!ts.host) return; if(!gate('Network diagnostics','net',()=>{openTool(t.id,true)})) return; ts.busy=true; draw(); await sleep(700); ts.busy=false; ts.checked=ts.host; draw(); }; }
  };
  v.onclick=e=>{ const m=e.target.closest('[data-nm]'),r=e.target.closest('[data-nh]'); if(m){ts.mode=m.dataset.nm;draw()} else if(r){ts.host=r.dataset.nh;draw();$('#nhost').focus()} else if(e.target.closest('[data-nopt]')){ts.opt=!ts.opt;draw()} };
  draw();
};

/* ── Storage analyser & cleaner (also Duplicates and Similar photos) ── */
BESPOKE.storage=(spec,v,t)=>{
  const ts=tstate(spec);
  if(!ts.g){ ts.g={
    safe:[['xcode','Xcode','DerivedData, archives and old device support',9.6,1],['browser','Browser caches','Safari, Chrome and Arc',3.1,1],['appc','App caches','Slack, Spotify and 14 more',2.8,1],['pkg','Package caches','npm, pip and Homebrew',2.2,1],['logs','Logs','System and app logs older than 7 days',0.6,1],['ai','AI assistant caches','Model and session caches',1.1,1],['build','Project build files','node_modules and build folders not used in 30 days',0.6,1],['docker','Docker','Cleared by Docker itself · not measured',0,0,'never']],
    dev:[['sim','iOS simulator runtimes','iOS 17.5 · 7.9 GB to download again',7.9,0],['unav','Unavailable simulators','For Xcode versions you removed',1.4,0]],
    yours:[['claude','Claude session history','Conversations kept by Claude Code',0.9,0],['dl','Old downloads','Not opened in 90 days',4.3,0],['dup','Duplicate files','14 sets',1.8,0],['sim2','Similar photos','9 sets',0.0041,0]],
    left:[['inst','Old macOS installers','Install macOS Sonoma.app',12.4,0]] }; ts.open=spec.openOn==='Duplicate files'?'dup':spec.openOn==='Similar photos'?'sim2':null; ts.mode='Clean up'; ts.set=0; ts.photos=[0,1,1,1]; }
  const all=()=>[...ts.g.safe,...ts.g.dev,...ts.g.yours,...ts.g.left];
  const sel=()=>{ const del=[...ts.g.safe,...ts.g.dev,...ts.g.left].filter(r=>r[4]).reduce((a,r)=>a+r[3],0), tr=ts.g.yours.filter(r=>r[4]).reduce((a,r)=>a+r[3],0); return {del,tr,n:all().filter(r=>r[4]).length}; };
  const gb=x=>x<0.01?(x*1024).toFixed(1)+' MB':x.toFixed(1)+' GB';
  const row=r=>`<div class="checkrow" role="checkbox" aria-checked="${!!r[4]}" ${r[5]==='never'?'aria-disabled="true" style="opacity:.6;cursor:default"':''} data-g="${r[0]}"><span class="ck">${ico('check')}</span><span class="sev" style="background:${r[3]>5?'var(--chart)':'var(--chart-2)'}"></span><span class="t"><b style="font-weight:500">${r[1]}</b><span>${r[2]}</span>${r[0]==='claude'&&r[4]?'<span style="color:var(--warn)">Claude can’t resume these conversations after they go.</span>':''}${r[0]==='sim'&&r[4]?'<span style="color:var(--warn)">iOS 17.5 is 7.9 GB to download again to get back (Xcode › Settings › Components).</span>':''}</span><span class="v">${r[3]?gb(r[3]):'Not measured'}</span>${r[5]!=='never'?`<a class="link" data-rev="${r[0]}" style="margin-left:10px">${ts.open===r[0]?'Hide':'Review'}</a>`:''}</div>${ts.open===r[0]?`<div class="xp">${expand(r[0])}</div>`:''}`;
  const expand=id=>{
    if(id==='dup') return `<div style="margin:0 10px 10px 36px;padding:10px;border-radius:10px;background:var(--raised);font-size:13px"><div style="display:flex;gap:10px;align-items:center;margin-bottom:8px"><b style="font-weight:600">14 sets · 1.8 GB</b><span class="faint">Keep</span><select style="border:0;background:var(--card);border-radius:6px;padding:2px 6px"><option>Oldest copy</option><option>Newest copy</option><option>Copy in ~/Documents</option></select></div>${[['Q4 board pack.pdf','3 copies · 2 extra selected',['~/Documents/Board · 12 Dec · KEEP','~/Downloads · 14 Dec','~/Desktop · 15 Dec']],['IMG_2210.MOV','2 copies · 1 extra selected',['~/Movies · 02 Nov · KEEP','~/Downloads · changed in the last 7 days, kept']]].map(s=>`<div style="margin-bottom:8px"><div class="checkrow" role="checkbox" aria-checked="true" style="padding:4px 0"><span class="ck">${ico('check')}</span><span class="t"><b style="font-weight:500">${s[0]}</b><span>${s[1]}</span></span></div>${s[2].map(m=>`<div class="faint" style="padding:2px 0 2px 26px;font-size:12.5px">${m} ${/KEEP/.test(m)?'':'· <a class="link">Keep this</a> · <a class="link">Show</a>'}</div>`).join('')}</div>`).join('')}<a class="link">12 more sets · Show all</a></div>`;
    if(id==='sim2') return `<div style="margin:0 10px 10px 36px;padding:10px;border-radius:10px;background:var(--raised);font-size:13px"><div style="display:flex;gap:12px;align-items:center"><b style="font-weight:600">Set ${ts.set+1} of 9 · 4 photos</b><a class="link" data-ps="-1">‹ Previous</a><a class="link" data-ps="1">Next ›</a></div><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:10px">${ts.photos.map((p,i)=>`<button data-ph="${i}" style="position:relative;height:84px;border-radius:8px;background:linear-gradient(${140+i*12+ts.set*20}deg,oklch(72% .09 ${60+ts.set*30}),oklch(55% .1 ${200+i*10}));box-shadow:${p?'0 0 0 2px var(--accent)':'none'};opacity:${p?.55:1}">${i===0?'<span class="chip-ok" style="position:absolute;left:6px;top:6px">BEST</span>':''}${p?'<span class="chip-n" style="position:absolute;right:6px;top:6px">Remove</span>':''}</button>`).join('')}</div><p class="faint" style="font-size:12px;margin-top:8px">Sharpest · keep. Suggested: keep the sharpest one and remove 3. Click a photo to change it.</p><p class="faint" style="font-size:12px">8 more sets · not reviewed yet · 31 MB · <a class="link" data-ps="1">Next set</a></p></div>`;
    return `<div style="margin:0 10px 10px 36px;padding:8px 10px;border-radius:10px;background:var(--raised);font-size:12.5px">${['~/Library/Developer/Xcode/DerivedData · 6.1 GB','~/Library/Caches/com.apple.Safari · 1.2 GB','~/Library/Caches/Homebrew · 840 MB'].map(x=>`<div style="display:flex;padding:3px 0"><span class="mono" style="flex:1">${x}</span><a class="link">Show in Finder</a></div>`).join('')}<a class="link">6 more items · Show all</a></div>`;
  };
  const sec=(h,rows,lbl)=>{ const n=rows.filter(r=>r[4]).length, sz=rows.filter(r=>r[4]).reduce((a,r)=>a+r[3],0); return `<div class="scard" style="max-width:none"><h2 style="display:flex;gap:8px">${h}<span class="faint" style="font-weight:400">${n?`${n} of ${rows.length} selected · ${gb(sz)} · ${lbl}`:'Off by default · '+lbl}</span></h2>${rows.map(row).join('')}</div>`; };
  const draw=()=>{
    const s=sel(), done=ts.done;
    if(done){ v.innerHTML=`<div class="tool" style="max-width:820px"><div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${done.del?gb(done.del)+' freed':gb(done.tr)+' moved to Trash'}</b><div class="m">Free space 152.4 GB → ${(152.4+done.del).toFixed(1)} GB</div></div></div><div class="rbody"><div class="rlist">${done.rows.map(r=>`<div class="li"><b>${r[1]}</b><span>${gb(r[3])}</span></div>`).join('')}</div>${done.tr?`<p class="muted" style="margin-top:10px;font-size:13px">Items in the Trash can be put back for 30 days. <a class="link" data-tool="trash_restore">Put items back (Restore from Trash)</a></p>`:''}</div></div></div>`; hydrate(v);
      ownBar(`${ico('check')}Done on this Mac`,done.tr?[{l:'Empty Trash…',p:1,fn:()=>sheet(`<h2>Empty the Trash?</h2><p class="sub">This can’t be undone.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" data-act="close">Empty Trash</button></div>`)}]:[],'ok'); return; }
    if(ts.mode==='Space map'){ v.innerHTML=`<div class="tool" style="max-width:none">${head()}<div class="treemap" style="grid-template-rows:180px 110px"><div style="grid-row:span 2;background:oklch(52% .14 277)">Users<span>214 GB</span></div><div style="background:oklch(58% .12 230)">Applications<span>61.5 GB</span></div><div style="background:repeating-linear-gradient(45deg,oklch(62% .12 70),oklch(62% .12 70) 6px,oklch(58% .12 70) 6px,oklch(58% .12 70) 12px)">Library/Developer<span>24.1 GB · freeable</span></div><div style="background:oklch(50% .02 270)">System<span>38.2 GB</span></div><div style="background:oklch(60% .11 180)">Photos Library<span>48.0 GB</span></div><div style="background:oklch(56% .1 320)">Music<span>12.6 GB</span></div><div style="background:oklch(55% .03 270)">6 more<span>21.3 GB</span></div></div><p class="faint" style="font-size:12.5px;margin-top:10px">Click a block to open it. Hatched blocks can be freed. Want to check one folder only, such as an external drive? <a class="link">Choose a folder…</a></p></div>`; hydrate(v); ownBar('Macintosh HD',[]); return; }
    v.innerHTML=`<div class="tool" style="max-width:none">${head()}${lockLine(t)}
      <div class="card"><div style="display:flex;align-items:baseline;gap:10px"><b style="font-weight:600">Macintosh HD</b><span class="muted" style="font-size:13px">342.0 of 494.4 GB used</span><span style="margin-left:auto;font-size:13px">152.4 GB free</span></div>
      <div class="bar" style="height:12px">${[['Apps',61.5,'var(--chart)'],['Documents',96.4,'var(--chart-2)'],['Photos & media',60.6,'oklch(62% .12 320)'],['Developer',27.2,'oklch(68% .13 70)'],['Caches',8.9,'oklch(75% .12 70)'],['System',38.2,'var(--ink-3)'],['Other',49.2,'var(--line-2)']].map(x=>`<i title="${x[0]}" style="width:${x[1]/494.4*100}%;background:${x[2]}"></i>`).join('')}</div>
      <div class="legend">${[['Apps','var(--chart)'],['Documents','var(--chart-2)'],['Photos & media','oklch(62% .12 320)'],['Developer','oklch(68% .13 70)'],['Caches','oklch(75% .12 70)'],['System','var(--ink-3)'],['Other','var(--line-2)']].map(x=>`<span><i style="background:${x[1]}"></i>${x[0]}</span>`).join('')}</div>
      <div style="margin-top:14px"><span style="font:600 30px var(--display);letter-spacing:-.02em">${gb(ts.g.safe.filter(r=>r[5]!=='never').reduce((a,r)=>a+r[3],0))}</span> <span class="muted">of caches can be freed right now</span><div class="faint" style="font-size:13px">…and 7.0 GB more in your files once you’ve checked them.</div></div></div>
      <div style="margin-top:12px">${sec('Safe to free',ts.g.safe,'deleted, apps rebuild them')}${sec('Developer devices',ts.g.dev,'deleted')}${sec('Your files',ts.g.yours,'go to the Trash, so you can put them back')}${sec('Leftovers',ts.g.left,'deleted')}</div></div>`;
    hydrate(v);
    const label=s.del&&s.tr?`Clean up ${gb(s.del+s.tr)}`:s.tr?`Move ${gb(s.tr)} to Trash`:s.del?`Free ${gb(s.del)}`:'Free space';
    ownBar(`${s.n} groups selected${s.del&&s.tr?` · ${gb(s.del)} deleted at once · ${gb(s.tr)} goes to the Trash`:''}`,[{l:label,p:1,dis:!s.n,fn:paidOr(t,'Freeing up space',clean)}]);
    if(ts.open==='dup'||ts.open==='sim2') setTimeout(()=>{ const e=$(`[data-g="${ts.open}"]`,v); e&&e.scrollIntoView({block:'center'}); },60);
  };
  const head=()=>`<div style="display:flex;gap:12px;align-items:center;margin-bottom:14px"><span class="muted" style="font-size:13px">Checked 2 h ago · <a class="link" data-chk>Check now</a></span><div class="seg" style="margin-left:auto">${['Clean up','Space map'].map(m=>`<button aria-pressed="${m===ts.mode}" data-sm="${m}">${m}</button>`).join('')}</div></div>`;
  const clean=()=>{ const s=sel(), rows=all().filter(r=>r[4]);
    const go=()=>{ closeSheet(); ts.done={del:s.del,tr:s.tr,rows}; rows.forEach(r=>r[4]=0); draw(); };
    if(!s.del) return go();
    sheet(`<h2>Delete ${gb(s.del)} of caches?</h2><p class="sub">Xcode data, browser caches, app caches, package caches, logs, AI assistant caches and project build files are deleted now, so the space comes back at once. Apps rebuild what they need; the first launch or build may be slower.${s.tr?` ${gb(s.tr)} of your files move to the Trash, where you can put them back.`:''}</p><div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}Deleted caches can’t be put back.</div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" id="dodel">${s.tr?'Delete and clean up':'Delete'}</button></div>`);
    $('#dodel').onclick=go; };
  v.onclick=e=>{ const g=e.target.closest('[data-g]'), rv=e.target.closest('[data-rev]'), m=e.target.closest('[data-sm]'), ph=e.target.closest('[data-ph]'), ps=e.target.closest('[data-ps]');
    if(rv){ const id=rv.dataset.rev, was=ts.open, old=$('.xp',v);
      const open=()=>{ ts.open=was===id?null:id; draw(); const n=ts.open&&$('.xp',v); if(n) openHeight(n); };
      if(old) closeHeight(old,open); else open(); return; }
    if(ph){ const i=+ph.dataset.ph; if(i) ts.photos[i]=ts.photos[i]?0:1; draw(); return; }
    if(ps){ ts.set=(ts.set+ +ps.dataset.ps+9)%9; draw(); return; }
    if(g&&g.getAttribute('aria-disabled')!=='true'){ const r=all().find(x=>x[0]===g.dataset.g); r[4]=r[4]?0:1; draw(); return; }
    if(m){ ts.mode=m.dataset.sm; draw(); return; }
    if(e.target.closest('[data-chk]')) toast('Checking this Mac — usually about 2 min');
  };
  draw();
};

/* ── Applications ── */
BESPOKE.apps=(spec,v,t)=>{
  const ts=tstate(spec);
  if(!ts.apps) ts.apps=[['Video Forge Pro','VF','Last used 9 months ago · Website',4.8,0],['Meet Lite','ML','Last used 7 months ago · App Store',1.7,0],['Xcode','XC','Last used today · App Store',14.2,0,'Quit it first'],['Safari','SA','Part of macOS',0,0,'Part of macOS · can’t be removed'],['Adobe Acrobat','AA','Last used 2 months ago',2.9,0,'uninstaller'],['Slack','SL','Last used today · Website',0.6,0,'Quit it first'],['Notion','NO','Last used 3 weeks ago · Website',0.5,0]];
  ts.sort=ts.sort||'Size';
  const draw=()=>{
    if(ts.done){ v.innerHTML=`<div class="tool"><div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${ts.done.sz.toFixed(1)} GB moved to Trash</b><div class="m">Nothing was deleted, so you can still put any of it back.</div></div></div><div class="rbody"><div class="rlist">${ts.done.list.map(a=>`<div class="li"><b>${a[0]}</b><span>Moved to the Trash with its leftovers</span></div>`).join('')}</div><p style="margin-top:10px"><a class="link" data-tool="trash_restore">Put items back (Restore from Trash)</a></p></div></div></div>`; hydrate(v); ownBar(`${ico('check')}Done`,[],'ok'); return; }
    const list=[...ts.apps].sort((a,b)=>ts.sort==='Name'?a[0].localeCompare(b[0]):ts.sort==='Size'?b[3]-a[3]:a[2].localeCompare(b[2]));
    v.innerHTML=`<div class="tool" style="max-width:900px"><div style="display:flex;gap:12px;align-items:center;margin-bottom:14px"><span class="muted" style="font-size:13px">87 apps · 38.6 GB · leftovers from removed apps: 1.2 GB · <a class="link">Check again</a></span><div class="seg" style="margin-left:auto">${['Size','Last used','Name'].map(s=>`<button aria-pressed="${s===ts.sort}" data-as="${s}">${s}</button>`).join('')}</div></div>${lockLine(t)}
    <div class="scard" style="max-width:none">${list.map(a=>{const blocked=a[5]&&a[5]!=='uninstaller';return `<div class="checkrow" role="checkbox" aria-checked="${!!a[4]}" ${blocked||a[5]==='uninstaller'?'aria-disabled="true"':''} data-app="${a[0]}"><span class="ck" style="${blocked?'opacity:.35':''}">${ico('check')}</span><span class="well" style="width:30px;height:30px;font:600 11px var(--font)">${a[1]}</span><span class="t"><b style="font-weight:500">${a[0]}</b><span>${a[5]&&a[5]!=='uninstaller'?a[5]:a[2]}</span></span>${a[5]==='uninstaller'?'<span class="chip-n">Use its uninstaller</span><a class="link" style="margin-left:8px">Open uninstaller</a>':''}<span class="v">${a[3]?a[3].toFixed(1)+' GB':'—'}</span>${a[3]?'<a class="link" style="margin-left:10px">Review</a>':''}</div>`}).join('')}
    <div class="checkrow" role="checkbox" aria-checked="${!!ts.left}" data-left><span class="ck">${ico('check')}</span><span class="t"><b style="font-weight:500">Leftovers from removed apps</b><span>Found with Spotlight · Group Containers are never touched</span></span><span class="v">1.2 GB</span><a class="link" style="margin-left:10px">Review</a></div></div></div>`;
    hydrate(v);
    const sel=ts.apps.filter(a=>a[4]); const sz=sel.reduce((x,a)=>x+a[3],0)+(ts.left?1.2:0);
    ownBar(sel.length||ts.left?`${sel.length} apps selected · ${sz.toFixed(1)} GB`:'Nothing selected',[{l:sel.length?`Move ${sel.length} app${sel.length>1?'s':''} to Trash`:ts.left?'Move leftovers to Trash':'Move to Trash',p:1,dis:!(sel.length||ts.left),fn:paidOr(t,'Removing apps',()=>{
      sheet(`<h2>Move ${sel.map(a=>a[0]).join(' and ')||'the leftovers'} to the Trash?</h2><p class="sub">Their settings go too. You can put them back from Restore from Trash.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" id="appgo">Move to Trash</button></div>`);
      $('#appgo').onclick=()=>{ closeSheet(); ts.done={sz,list:sel}; ts.apps=ts.apps.filter(a=>!a[4]); draw(); }; })}]);
  };
  v.onclick=e=>{ const r=e.target.closest('[data-app]'), s=e.target.closest('[data-as]');
    if(s){ ts.sort=s.dataset.as; draw(); } else if(e.target.closest('[data-left]')){ ts.left=!ts.left; draw(); } else if(r&&r.getAttribute('aria-disabled')!=='true'&&!e.target.closest('a')){ const a=ts.apps.find(x=>x[0]===r.dataset.app); a[4]=a[4]?0:1; draw(); } };
  draw();
};

/* ── Startup items ── */
BESPOKE.startup=(spec,v,t)=>{
  const ts=tstate(spec);
  if(!ts.items) ts.items=[['Your login',[['Dropbox','com.dropbox.dropboxmacupdate.agent · Dropbox, Inc.',1],['Zoom updater','us.zoom.updater · Zoom',1],['Spotify helper','com.spotify.webhelper · Spotify AB',0],['Old Backup Tool','com.oldbackup.agent · Broken: its program is missing',0,'broken']]],['All users · asks for your password',[['Google Updater','com.google.keystone.agent · Google LLC',1],['Logitech Options','com.logi.optionsplus · can’t be switched here',1,'locked']]]];
  const draw=()=>{
    const all=ts.items.flatMap(s=>s[1]), on=all.filter(i=>i[2]).length;
    v.innerHTML=`<div class="tool" style="max-width:780px"><p class="muted" style="font-size:13px;margin-bottom:12px">${all.length} items · ${on} on</p>${lockLine(t)}${ts.items.map(([h,rows])=>`<div class="scard" style="max-width:none"><h2>${h}</h2>${rows.map(r=>`<div class="srow ${r[3]==='locked'?'':'swrow'}" ${r[3]==='locked'?'':`role="switch" aria-checked="${!!r[2]}" tabindex="0" data-su="${r[0]}"`} aria-label="${r[0]} starts at login"><span class="well" style="width:30px;height:30px;font:600 12px var(--font)">${r[0][0]}</span><span class="t"><b>${r[0]}</b><span>${r[1]}</span></span>${r[3]==='broken'?'<span class="chip-warn">Broken</span>':''}${r[3]==='locked'?'<span class="faint" style="font-size:12.5px">On</span>':'<span class="sw"></span>'}</div>`).join('')}</div>`).join('')}
    <p class="faint" style="font-size:12.5px">Apps that add themselves to Login Items are managed by macOS. <a class="link">Open Login Items in System Settings</a></p></div>`;
    hydrate(v); ownBar(ts.msg||'Switch changes apply at once.',[]);
  };
  v.onclick=e=>{ const r=e.target.closest('[data-su]'); if(!r) return; if(!gate('Startup items','power',()=>openTool(t.id,true))) return; const it=ts.items.flatMap(s=>s[1]).find(i=>i[0]===r.dataset.su); it[2]=it[2]?0:1; ts.msg=`${it[0]} is ${it[2]?'on':'off'}.`; draw(); };
  draw();
};

/* ── System overview (System info and CPU & memory) ── */
BESPOKE['system-monitor']=(spec,v,t)=>{
  const ts=tstate(spec); ts.sort=ts.sort||'CPU';
  const apps=[['Safari',7,18,2.4],['Xcode',1,11,3.1],['Slack',4,4,0.98],['Music',1,2,0.31],['Figma',3,3,0.81],['Mail',1,1,0.38],['Finder',1,1,0.12],['Notes',1,0,0.09]];
  const draw=()=>{
    const free=st.lic!=='active', list=[...apps].sort((a,b)=>ts.sort==='Memory'?b[3]-a[3]:b[2]-a[2]);
    v.innerHTML=`<div class="tool" style="max-width:none"><div style="display:flex;gap:10px;align-items:center;margin-bottom:14px"><span class="chip-ok">Live</span><span class="faint" style="font-size:12.5px">Updates every 2 s while open · read from this Mac only, nothing is sent or kept</span></div>
    <div class="split" style="grid-template-columns:1fr 300px"><div>
      <div class="dash" style="grid-template-columns:repeat(4,1fr)">
        <div class="tile"><h3>${ico('cpu')}CPU</h3><div class="big"><span id="sm-cpu">${M.cpu==null?'—':Math.round(M.cpu)}</span><small>%</small></div><div class="sub">${[M.temp.cpu!=null?M.temp.cpu+' °C':'',M.load.length?'load '+M.load[0]:''].filter(Boolean).join(' · ')}</div><svg class="spark" id="sm-cpug" viewBox="0 0 200 44" preserveAspectRatio="none">${spark(M.cpuH,100,getComputedStyle(document.documentElement).getPropertyValue('--chart').trim())}</svg></div>
        <div class="tile"><h3>${ico('mem')}Memory</h3><div class="big"><span id="sm-mem">${(M.memUsed==null?'—':M.memUsed.toFixed(1))}</span><small>of 18 GB</small></div><div class="sub">Pressure Normal · swap 0.4 GB</div></div>
        <div class="tile"><h3>${ico('disk')}Disk</h3><div class="big">152<small>GB free</small></div><div class="sub">69% full · <a class="link" data-tool="storage_analyzer">Free up space</a></div></div>
        <div class="tile"><h3>${ico('batt')}Battery</h3><div class="big">${M.batt==null?'—':`${M.batt}<small>%</small>`}</div><div class="sub">On battery · health 91% · 214 cycles</div></div></div>
      <div class="card" style="margin-top:12px"><div style="display:flex;align-items:center;margin-bottom:6px"><h2 style="margin:0">What’s using your Mac</h2><div class="seg" style="margin-left:auto">${['CPU','Memory','Energy'].map(s=>`<button aria-pressed="${s===ts.sort}" data-ss="${s}">${s}</button>`).join('')}</div></div>
        <table class="tb"><thead><tr><th>App</th><th>CPU</th><th class="r">Memory</th><th></th></tr></thead><tbody>${list.map(a=>`<tr><td>${a[0]}${a[1]>1?` <span class="faint">${a[1]}</span>`:''}</td><td><span style="display:inline-block;width:60px;height:5px;border-radius:3px;background:var(--raised);vertical-align:middle;margin-right:8px"><i style="display:block;height:100%;width:${a[2]*3}%;border-radius:3px;background:var(--chart)"></i></span>${a[2]}%</td><td class="r">${a[3]>=1?a[3].toFixed(1)+' GB':Math.round(a[3]*1024)+' MB'}</td><td class="r">${a[0]==='Finder'?'':`<a class="link" data-quit="${a[0]}">Quit</a>`}</td></tr>`).join('')}</tbody></table></div></div>
    <div><div class="card"><h2>For this Mac · 1 suggestion</h2><div class="rlist"><div class="li" style="color:var(--warn)"><b style="color:var(--ink)">Xcode is using 3.1 GB of memory</b></div><div class="li"><b>✓ Disk has room</b></div><div class="li"><b>✓ Ready for on-device dictation</b></div><div class="li"><b>✓ All OfficeKit tools are supported</b></div></div></div>
      <div class="card"><h2>This Mac</h2><div class="kv">${[['Model','MacBook Pro'],['Chip','Apple M3 Pro · 12 CPU · 18 GPU cores'],['Memory','18 GB'],['Storage','494 GB · 152 GB free'],['Up for',M.uptime==null?'—':fmtUp(M.uptime)]].map(x=>`<div class="row"><span>${x[0]}</span><b style="font-size:13px">${x[1]}</b></div>`).join('')}</div><p class="faint" style="font-size:12px;margin-top:8px">No serial number, user name or network details.</p></div></div></div></div>`;
    hydrate(v);
    ownBar('Read from this Mac · nothing sent',[{l:'Copy summary',p:1,fn:()=>toast('Copied: This Mac, CPU, Memory, Disk, Battery')}]);
  };
  window.BESPOKE_TICK=()=>{ if(st.spec!==spec) return; const c=$('#sm-cpu'); if(c){ c.textContent=M.cpu==null?'—':Math.round(M.cpu); $('#sm-mem').textContent=(M.memUsed==null?'—':M.memUsed.toFixed(1)); $('#sm-cpug').innerHTML=spark(M.cpuH,100,getComputedStyle(document.documentElement).getPropertyValue('--chart').trim()); } };
  v.onclick=e=>{ const s=e.target.closest('[data-ss]'), q=e.target.closest('[data-quit]'); if(s){ts.sort=s.dataset.ss;draw()} else if(q){ const a=q.dataset.quit; if(!gate(`Quitting ${a}`,'power',()=>openTool(t.id,true))) return; sheet(`<h2>Quit ${a}?</h2><p class="sub">Any unsaved changes in ${a} may be lost.</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="close">Quit</button></div>`); } };
  draw();
};

/* ── Password generator ── */
BESPOKE.password=(spec,v,t)=>{
  const ts=tstate(spec); ts.tab=ts.tab||'Password';
  const draw=()=>{
    ts.values.mode=ts.tab; const pw=ts.tab==='Password';
    v.innerHTML=`<div class="tool" style="max-width:860px">${lockLine(t)}<div class="split"><div class="card"><h2>Create a secret</h2><div class="ttabs" role="tablist" style="margin:0 0 16px">${['Password','Passphrase'].map(x=>`<button role="tab" aria-selected="${x===ts.tab}" data-pt="${x}">${x}</button>`).join('')}</div>
      ${pw?`<div class="fld"><label>Length <span class="mono">${ts.values.length}</span></label><div style="display:flex;gap:12px;align-items:center"><input type="range" min="12" max="256" value="${ts.values.length}" data-pf="length" style="flex:1"><div class="input" style="width:80px"><input type="number" min="12" max="256" value="${ts.values.length}" data-pf="length"></div></div><div class="help">Choose 12–256 characters. Lowercase, uppercase and digits are always included.</div></div>
        <div class="checkrow" role="checkbox" aria-checked="${!!ts.values.symbols}" data-sym style="padding-left:0;margin-top:8px"><span class="ck">${ico('check')}</span><span class="t">Include symbols<span>!@#$%^&amp;*()-_=+[]{}&lt;&gt;?.</span></span></div>`
      :`<div class="fields two"><div class="fld"><label>Number of words</label><div class="input sel"><select data-pf="words">${['6 words','7 words','8 words','9 words','10 words','11 words','12 words'].map(o=>`<option ${o===ts.values.words?'selected':''}>${o}</option>`).join('')}</select></div></div><div class="fld"><label>Word separator</label><div class="input sel"><select data-pf="separator">${['Space','Period','Underscore'].map(o=>`<option ${o===ts.values.separator?'selected':''}>${o}</option>`).join('')}</select></div></div></div><p class="faint" style="font-size:12.5px;margin-top:10px">Uses the bundled EFF long wordlist (7,776 words). It works offline and never downloads a wordlist.</p>`}
      <div class="fld" style="margin-top:16px"><span class="lbl">Generated ${pw?'password':'passphrase'}</span><div class="pw">${ts.out?esc(ts.out):'<span class="faint" style="font:14px var(--font)">Nothing generated yet</span>'}</div>${ts.out?`<div style="display:flex;gap:14px;margin-top:8px"><a class="link" data-pclear>Clear</a></div>`:''}</div></div>
      <div><div class="card"><h2>Theoretical search space</h2><div style="font:600 28px var(--display)">${ts.bits||'—'}</div><p class="faint" style="font-size:12.5px;margin-top:4px">Estimates possible outputs for these settings. It doesn’t measure reuse or exposure.</p></div><div class="card"><h2>Private by default</h2><p class="muted" style="font-size:13px">Secrets never go to recents, favourites, bookmarks or telemetry. Clearing the screen doesn’t clear the clipboard.</p></div></div></div></div>`;
    hydrate(v);
    const btns=[]; if(ts.out) btns.push({l:'Copy',fn:()=>toast('Copied to clipboard. OfficeKit did not save it.')});
    btns.push({l:pw?'Generate password':'Generate passphrase',p:1,fn:paidOr(t,'Password generator',gen)});
    ownBar(ts.out?'Generated on this Mac':'',btns);
  };
  const gen=()=>{ try{ const r=spec.compute(coerce(spec,ts.values)); ts.out=r.items[0][1]; ts.bits=r.items[1]?r.items[1][1]:''; }catch(e){ toast(e.message); } draw(); };
  v.onclick=e=>{ const tb=e.target.closest('[data-pt]'); if(tb){ts.tab=tb.dataset.pt;ts.out='';ts.bits='';draw()} else if(e.target.closest('[data-sym]')){ts.values.symbols=!ts.values.symbols;draw()} else if(e.target.closest('[data-pclear]')){ts.out='';draw()} };
  v.onchange=v.oninput=e=>{ const f=e.target.dataset.pf; if(!f) return; ts.values[f]=e.target.type==='number'||e.target.type==='range'?+e.target.value:e.target.value; if(e.type==='change'||e.target.type==='range'){ const at=e.target.type; draw(); if(at==='range'){ const r=$('[data-pf=length][type=range]',v); r&&r.focus(); } } };
  draw();
};

/* ── Find & mask personal information ── */
BESPOKE.pii=(spec,v,t)=>{
  const ts=tstate(spec); ts.stage=ts.stage||'import'; ts.how=ts.how||'mask';
  const doc=spec.input.sampleText||'Customer: Jordan Ellis\nEmail: jordan.ellis@northwind.example\nCard: 4539 1488 0323 4821';
  const maskOne=(type,s)=>{
    if(ts.how==='redact') return '[REDACTED]';
    if(/card/i.test(type)) return s.replace(/\d(?=(?:\D*\d){4})/g,'•');
    if(/email/i.test(type)){ const [a,b]=s.split('@'); return a[0]+'•'.repeat(Math.max(3,a.length-1))+'@'+b; }
    if(/phone/i.test(type)) return s.replace(/\d(?=(?:\D*\d){4})/g,'•');
    if(/name/i.test(type)) return s.split(' ').map(w=>w[0]+'•'.repeat(w.length-1)).join(' ');
    if(/date|birth/i.test(type)) return s.replace(/^\d{1,2}([\/.-])\d{1,2}/,'••$1••');
    return s.split(' ').map(w=>w[0]+'•'.repeat(Math.max(0,w.length-1))).join(' ');
  };
  const draw=()=>{
    if(ts.stage==='import'){
      v.innerHTML=`<div class="tool">${lockLine(t)}<p class="lede">${esc(spec.lede)}</p><div class="drop" data-drop><span class="di">${ico('shield')}</span><div><b>Choose a file</b><span>${esc(spec.input.hint)}</span><span style="margin-top:4px">Finds emails, phone numbers, cards, IBANs and more. English only, and it can miss things: review before you share.</span></div><button class="btn" data-pii="choose">${ico('plus')}Choose a file…</button></div></div>`;
      hydrate(v); ownBar('Choose one file to begin.',[{l:'Create masked copy',p:1,dis:1}]); return;
    }
    if(!ts.found){ const r=spec.compute({high:true,possible:false,mode:'Mask · keep a little visible'},doc); ts.found=[...r.detected.map(x=>({...x,on:true})),...r.possible.map(x=>({...x,on:false}))]; }
    if(ts.stage==='done'){
      v.innerHTML=`<div class="tool"><div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>Masked copy created</b><div class="m">customer-notes-${ts.how==='redact'?'redacted':'masked'}.txt · ${ts.found.filter(f=>f.on).length} values ${ts.how==='redact'?'redacted':'masked'}</div></div><a class="link" data-tact="reveal">Show in Finder</a><a class="link" data-pii="again">Choose another file</a></div><div class="rbody"><pre class="out">${esc(ts.out)}</pre></div><div class="rnote">${ico('info')}<span>${esc(spec.result.note)} Need to hide something by hand? <a class="link" data-tool="screenshot_editor">Annotate or mask manually</a></span></div></div></div>`;
      hydrate(v); ownBar(`${ico('check')}Ready`,[{l:'Download',p:1,ic:'download',fn:()=>toast('Saved customer-notes-masked.txt to Downloads')}],'ok'); return;
    }
    let html=esc(doc); ts.found.forEach(f=>{ html=html.split(esc(f.s)).join(`<span class="pii-hit ${f.on?'':'possible'}" style="${f.on?'':'background:none;box-shadow:inset 0 -1.5px 0 var(--ink-3);border-bottom:1px dashed var(--ink-3)'}">${esc(f.on?maskOne(f.t,f.s):f.s)}</span>`); });
    const det=ts.found.filter(f=>f.confidence==='high'), pos=ts.found.filter(f=>f.confidence!=='high');
    const li=(f)=>`<div class="checkrow" role="checkbox" aria-checked="${f.on}" data-pf="${esc(f.s)}"><span class="ck">${ico('check')}</span><span class="t">${esc(f.t)}<span class="mono">${esc(f.s)}</span></span></div>`;
    v.innerHTML=`<div class="tool" style="max-width:none">${lockLine(t)}<div class="split" style="grid-template-columns:1fr 360px"><div class="card"><h2>Selected file · customer-notes.txt <a class="link" data-pii="again" style="float:right">Choose another file</a></h2><pre class="out" style="max-height:none;background:var(--card);padding:0;font-size:13px;line-height:24px">${html}</pre><p class="faint" style="font-size:12px;margin-top:10px">Solid = detected, selected by default · dashed = possible, not selected</p></div>
      <div class="card"><h2>Review detected information · ${ts.found.length}</h2>
        <div style="font-size:12.5px;font-weight:600;margin:4px 0">Detected · high confidence</div>${det.map(li).join('')}
        <div style="font-size:12.5px;font-weight:600;margin:12px 0 4px">Possible matches · review before masking</div>${pos.map(li).join('')}
        <div class="fld" style="margin-top:14px"><span class="lbl">How should selected values be hidden?</span>${[['mask','Mask · keep a little visible','card •••• 4821, name J••••• E••••'],['redact','Redact · remove completely','[REDACTED]']].map(o=>`<div class="model" role="radio" aria-checked="${ts.how===o[0]}" data-how="${o[0]}" style="padding:8px 0"><span class="rd"></span><span class="t"><b>${o[1]}</b><span>${o[2]}</span></span></div>`).join('')}</div></div></div></div>`;
    hydrate(v);
    ownBar(`${ts.found.filter(f=>f.on).length} values selected`,[{l:'Create masked copy',p:1,fn:paidOr(t,'Find & mask personal information',()=>{ let o=doc; ts.found.filter(f=>f.on).forEach(f=>o=o.split(f.s).join(maskOne(f.t,f.s))); ts.out=o; ts.stage='done'; draw(); })}]);
  };
  v.onclick=e=>{ const a=e.target.closest('[data-pii]'), f=e.target.closest('[data-pf]'), h=e.target.closest('[data-how]');
    if(a){ if(a.dataset.pii==='choose'){ ts.stage='review'; ts.found=null; } else { ts.stage='import'; } draw(); }
    else if(f){ const x=ts.found.find(y=>y.s===f.dataset.pf); x.on=!x.on; draw(); } else if(h){ ts.how=h.dataset.how; draw(); } };
  draw();
};

/* ── Bank statement extractor ── */
BESPOKE['bank-statement']=(spec,v,t)=>{
  const ts=tstate(spec);
  const draw=()=>{
    const r=spec.result;
    const top=`<div class="fields two" style="margin-bottom:12px">${fieldsHTML(spec,ts)}</div>`;
    if(!ts.stage){ v.innerHTML=`<div class="tool" style="max-width:980px"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}${top}<div class="drop" data-drop><span class="di">${ico('money')}</span><div><b>${esc(spec.input.zone)}</b><span>${esc(spec.input.hint)}</span></div><button class="btn" data-bs="choose">${ico('plus')}Choose statement file…</button></div></div>`; hydrate(v); noBar(); countButtons(); return; }
    if(ts.stage==='busy'){ v.innerHTML=`<div class="tool" style="max-width:980px">${top}<div class="card"><b>Statement-Nov-2026.pdf</b><p class="muted" style="margin-top:4px">Analyzing tables, extracting rows &amp; verifying balance checksums...</p><div class="prog"><i style="width:${ts.pct}%"></i></div></div></div>`; ownBar('Working on this Mac',[]); return; }
    const pill=s=>s==='Balance matched'?'chip-ok':s==='Starting balance'?'chip-n':'chip-warn';
    v.innerHTML=`<div class="tool" style="max-width:none">${top}<div class="rcard rise"><div class="rhead"><span class="ok">${ico('check')}</span><div><b>${esc(r.title)}</b><div class="m">Review the table, then copy it or download CSV, XLS or XLSX.</div></div><a class="link" data-bs="again">Choose another statement</a></div>
      <div class="rnote" style="background:var(--ok-soft);color:var(--ok)">${ico('check')}<span><b>All balance movements matched</b> · 7 movements checked · 0 rows unchecked · 0 mismatches</span></div>
      <div class="rbody"><div style="overflow:auto"><table class="tb"><thead><tr>${r.columns.map(c=>`<th class="${/Debit|Credit|Balance/.test(c)?'r':''}">${c}</th>`).join('')}</tr></thead><tbody>${r.rows.map((row,ri)=>`<tr style="${!unlocked()&&ri>3?'filter:blur(5px);opacity:.6;user-select:none':''}">${row.map((c,i)=>i===6?`<td><span class="${pill(c)}">${esc(c)}</span></td>`:`<td class="${i>=3&&i<=5?'r':''}">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${unlocked()?'':`<div class="freeline" style="margin-top:10px">${ico('lock')}<span>Read on this Mac: ${r.rows.length} transactions, balance check passed. Activate to see every row and export to Excel.</span><a class="link acc" data-act="activate">Activate</a></div>`}</div><div class="rfoot">${ico('mac')}Read on this Mac · long descriptions expand · exports keep complete values</div></div></div>`;
    hydrate(v);
    ownBar(`${r.rows.length} transactions`,[{l:'Review & correct',fn:paidOr(t,'Bank Statement Extractor',review)},{l:'Copy',fn:paidOr(t,'Bank Statement Extractor',()=>toast('Copied the table'))},{l:'Download',p:1,ic:'download',fn:paidOr(t,'Bank Statement Extractor',()=>sheet(`<h2>Download the table</h2><div class="fields" style="margin-top:12px">${['CSV','XLSX (Excel)','XLS (legacy Excel)'].map((f,i)=>`<div class="model" role="radio" aria-checked="${!i}"><span class="rd"></span><span class="t"><b>${f}</b></span></div>`).join('')}</div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="savedl">Download</button></div>`))}],'ok');
  };
  const review=()=>{ const r=spec.result; sheet(`<h2>Correct extracted transactions</h2><p class="sub">Edit a row, add a missing one, then recheck the balances.</p><div style="max-height:300px;overflow:auto;margin-top:12px"><table class="tb"><tbody>${r.rows.slice(1).map(row=>`<tr><td><div class="input" style="height:28px"><input value="${esc(row[1])}"></div></td><td><div class="input" style="height:28px"><input value="${esc(row[2])}"></div></td><td><div class="input" style="height:28px;width:90px"><input value="${esc(row[3]||row[4])}"></div></td></tr>`).join('')}</tbody></table></div><div style="display:flex;gap:14px;margin-top:10px"><a class="link acc">Add transaction</a><a class="link">Map source columns ▾</a></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="close">Recheck and apply</button></div>`,true); };
  v.onclick=async e=>{ const b=e.target.closest('[data-bs]'); if(!b) return;
    if(b.dataset.bs==='again'){ ts.stage=null; draw(); return; }
    ts.stage='busy'; ts.pct=0; draw(); for(const p of [20,45,70,90,100]){ await sleep(260); ts.pct=p; if(st.spec===spec) draw(); } ts.stage='done'; if(st.spec===spec) draw(); };
  v.onchange=e=>{ if(e.target.dataset.f) ts.values[e.target.dataset.f]=e.target.value; };
  draw();
};

/* ── Invoices ── */
BESPOKE.invoices=(spec,v,t)=>{
  if(spec.id==='invoice_amount_in_words'){ tstate(spec).generic=true; drawTool(spec,v,t); return; }
  const ts=tstate(spec);
  const TYPE={invoice_manager:'Invoice',invoice_proforma:'Proforma invoice',invoice_receipt:'Receipt — cash sale',invoice_credit_note:'Credit note',invoice_purchase_order:'Purchase order',invoice_packing_slip:'Packing slip',invoice_expense_report:'Expense report'}[spec.id]||'Invoice';
  ts.view=ts.view||(spec.id==='invoice_manager'?'home':'edit'); ts.lines=ts.lines||[['Website redesign',1,2400],['Hosting (12 months)',12,25]]; ts.client=ts.client??'Northwind Traders'; ts.tab=ts.tab||'Documents';
  const money=n=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const draw=()=>{
    if(ts.view==='home'){
      v.innerHTML=`<div class="tool" style="max-width:none">${tabsHTML(spec,ts)}${lockLine(t)}<div class="dash" style="grid-template-columns:repeat(4,1fr)">${[['Outstanding','$8,420.00','3 invoices'],['Overdue','$1,250.00','1 · oldest 12 days','var(--bad)'],['Paid in December','$5,300.00','Payments received'],['Drafts to review','2','1 from recurring']].map(x=>`<button class="tile"><h3>${x[0]}</h3><div class="big" style="font-size:24px;${x[3]?'color:'+x[3]:''}">${x[1]}</div><div class="sub">${x[2]}</div></button>`).join('')}</div>
      <div style="display:flex;gap:4px;margin:16px 0 8px;align-items:center"><div class="seg">${['All','Drafts','Unpaid','Overdue','Paid','Quotes','Credits','Purchasing'].map((c,i)=>`<button aria-pressed="${!i}">${c}</button>`).join('')}</div><div class="input" style="margin-left:auto;width:240px"><input placeholder="Number, client or amount"></div></div>
      <div class="card" style="padding:6px"><table class="tb"><thead><tr><th>Number</th><th>Type</th><th>Client</th><th>Issued</th><th>Due</th><th class="r">Amount</th><th class="r">Balance</th><th>Status</th></tr></thead><tbody>${[['INV-0042','Invoice','Northwind Traders','12 Dec','11 Jan','$2,700.00','$2,700.00','chip-n','Issued'],['INV-0041','Invoice','Contoso Ltd','02 Dec','16 Dec','$1,250.00','$1,250.00','chip-warn','Overdue'],['INV-0040','Invoice','Fabrikam','28 Nov','28 Dec','$4,470.00','$4,470.00','chip-n','Partially paid'],['QUO-0007','Quote','Tailspin Toys','25 Nov','—','$980.00','—','chip-ok','Accepted'],['INV-0039','Invoice','Northwind Traders','14 Nov','14 Dec','$5,300.00','$0.00','chip-ok','Paid']].map(r=>`<tr data-inv><td class="mono">${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td><td>${r[4]}</td><td class="r">${r[5]}</td><td class="r">${r[6]}</td><td><span class="${r[7]}">${r[8]}</span></td></tr>`).join('')}</tbody></table></div><p class="faint" style="font-size:12px;margin-top:8px">Saved in the OfficeKit Invoices folder</p></div>`;
      hydrate(v); ownBar('',[{l:'New document ▾',p:1,kc:['⌘','N'],fn:paidOr(t,'Invoices',()=>{ ts.view='edit'; draw(); })}]); return;
    }
    const sub=ts.lines.reduce((a,l)=>a+l[1]*l[2],0), tax=Math.round(sub*0.2*100)/100;
    v.innerHTML=`<div class="tool" style="max-width:none">${lockLine(t)}<div class="split" style="grid-template-columns:1fr 1fr"><div class="card"><div style="display:flex;gap:10px;align-items:center;margin-bottom:12px"><b style="font:600 17px var(--display)">${TYPE}</b><span class="chip-n">Draft</span>${spec.id==='invoice_manager'?'<a class="link" data-iv="home" style="margin-left:auto">All documents</a>':''}</div>
      <div class="fields two"><div class="fld"><label>Bill to</label><div class="input"><input data-ic value="${esc(ts.client)}"></div></div><div class="fld"><label>Due</label><div class="input sel"><select><option>On receipt</option><option>In 7 days</option><option>In 14 days</option><option selected>In 30 days</option><option>On a date…</option></select></div></div></div>
      <table class="tb" style="margin-top:14px"><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amount</th></tr></thead><tbody>${ts.lines.map((l,i)=>`<tr><td><div class="input" style="height:28px"><input data-il="${i}" data-k="0" value="${esc(l[0])}"></div></td><td style="width:70px"><div class="input" style="height:28px"><input type="number" data-il="${i}" data-k="1" value="${l[1]}"></div></td><td style="width:100px"><div class="input" style="height:28px"><input type="number" data-il="${i}" data-k="2" value="${l[2]}"></div></td><td class="r">${money(l[1]*l[2])}</td></tr>`).join('')}</tbody></table>
      <div style="display:flex;gap:14px;margin-top:8px"><a class="link acc" data-iadd>+ Line</a><a class="link">+ Discount</a></div>
      <div class="kv" style="margin-top:12px">${[['Subtotal',money(sub)],['VAT 20%',money(tax)],['Total USD',money(sub+tax)]].map(x=>`<div class="row"><span>${x[0]}</span><b>${x[1]}</b></div>`).join('')}</div>
      <p class="faint" style="font-size:12px;margin-top:10px">Issued 18 Dec · <a class="link">UK VAT 20%</a> · <a class="link">USD</a> · <a class="link">Classic layout</a> · <a class="link">Notes, terms &amp; payment details</a></p></div>
      <div class="wsurface" style="padding:22px;min-height:520px"><div class="faint" style="font-size:11.5px;margin-bottom:8px">● Live</div><div class="pg" style="padding:28px;min-height:470px;font-size:12px"><div style="display:flex;justify-content:space-between"><b style="font-size:18px">${TYPE.split(' —')[0]}</b><span>INV-0043</span></div><p style="margin-top:14px;color:#666">Bill to</p><b>${esc(ts.client)||'—'}</b><table style="width:100%;margin-top:18px;border-collapse:collapse">${ts.lines.map(l=>`<tr><td style="padding:5px 0;border-bottom:1px solid #eee">${esc(l[0])}</td><td style="text-align:right">${l[1]} × ${money(+l[2])}</td><td style="text-align:right">${money(l[1]*l[2])}</td></tr>`).join('')}</table><p style="text-align:right;margin-top:14px">Total <b>${money(sub+tax)}</b></p></div></div></div></div>`;
    hydrate(v);
    ownBar('Draft saved',[{l:'Download PDF',fn:paidOr(t,'Invoices',()=>toast('Saved INV-0043.pdf'))},{l:`Issue ${TYPE.split(' —')[0].toLowerCase()}`,p:1,fn:paidOr(t,'Invoices',()=>toast(`${TYPE} INV-0043 issued`))}]);
  };
  v.onclick=e=>{ const tb=e.target.closest('[data-ttab]'); if(tb){ts.tab=tb.dataset.ttab;draw();return} if(e.target.closest('[data-iv]')){ts.view='home';draw()} else if(e.target.closest('[data-iadd]')){ts.lines.push(['New item',1,0]);draw()} else if(e.target.closest('[data-inv]')){ts.view='edit';draw()} };
  v.oninput=e=>{ const i=e.target.dataset.il; if(e.target.matches('[data-ic]')) ts.client=e.target.value; if(i!==undefined){ const k=+e.target.dataset.k; ts.lines[i][k]=k?+e.target.value:e.target.value; } clearTimeout(ts.tm); ts.tm=setTimeout(()=>{ const a=document.activeElement, id=a&&a.dataset.il, kk=a&&a.dataset.k, ic=a&&a.matches('[data-ic]'); draw(); const n=ic?$('[data-ic]',v):id!==undefined?$(`[data-il="${id}"][data-k="${kk}"]`,v):null; if(n){ n.focus(); } },400); };
  draw();
};

/* ── Speech to text (Voice Transcription) ── */
const WORDS='Okay so the plan for Thursday is to finish the review in the morning then send the summary to the whole team before lunch'.split(' ');
BESPOKE.dictation=(spec,v,t)=>{
  const ts=tstate(spec); ts.tab=ts.tab||'Record';
  const draw=()=>{
    let body='';
    if(ts.tab==='Record'){
      if(ts.text&&!ts.rec) body=`<div class="rcard rise"><div class="ttabs" style="margin:0;padding:0 12px"><button role="tab" aria-selected="true">Transcript</button></div><div class="rbody"><textarea class="ta" style="font-family:var(--font);font-size:14px">${esc(ts.text)}</textarea><p class="faint" style="font-size:12.5px;margin-top:8px">0:${String(ts.sec).padStart(2,'0')} · ${ts.text.split(' ').length} words · Saved to History · <a class="link">Edit</a> · <a class="link" data-dr="new">Start a new recording</a> · <a class="link red">Delete</a></p></div></div>`;
      else body=`<div class="card rec">${ts.rec?`<div class="timer">0:${String(ts.sec).padStart(2,'0')}</div><div class="wave" id="dwave">${'<i></i>'.repeat(40)}</div><p class="muted" style="max-width:52ch;min-height:44px">${esc(ts.live||'Waiting for speech…')}</p>`:`<button class="recbtn" data-dr="start" aria-label="Start recording">${ico('mic')}</button><b style="margin-top:14px;font-weight:600">Start recording</b><p class="faint" style="font-size:13px;margin-top:4px">Or hold Left Option in any app to dictate where you type</p>`}</div>`;
    } else if(ts.tab==='Transcribe a file') body=`<div class="drop" data-drop><span class="di">${ico('wave')}</span><div><b>Transcribe a recording on this Mac</b><span>WAV, MP3 or M4A · up to 64 MB and five minutes · <a class="link" data-dr="file">Choose file…</a></span><span style="margin-top:4px">A recorded meeting? Make meeting notes from it in <a class="link" data-tool="meeting_notes">Meeting Notes</a></span></div></div>`;
    else body=`<div class="card"><div class="rlist">${[['Okay so the plan for Thursday is to finish the review…','Recording · today 10:42 · 0:14'],['Remind the team the review moved to Thursday at two','Dictation in Slack · today 09:15'],['Interview notes, part 2','File · yesterday · 4:51']].map(x=>`<div class="li"><b>${x[0]}</b><span>${x[1]}</span></div>`).join('')}</div><p class="faint" style="font-size:12px;margin-top:10px">3 transcripts · stored on this Mac · kept until you remove them · <a class="link">Change in Settings</a> · <a class="link red">Clear all</a></p></div>`;
    v.innerHTML=`<div class="tool">${tabsHTML(spec,ts)}<p class="muted" style="font-size:13px;margin:-4px 0 14px">${ico('check')} Ready · Parakeet v3 · <a class="link">Dictation settings</a></p>${lockLine(t)}${body}<p class="faint" style="font-size:12.5px;margin-top:16px">Related: <a class="link" data-tool="meeting_notes">Meeting Notes</a> records a call and gets decisions and action items. <a class="link" data-tool="speech_coach">Speech Coach</a> shows how you’re pacing.</p></div>`;
    hydrate(v);
    if(ts.rec) ownBar('Recording on this Mac',[{l:'Stop',red:1,fn:stop}]);
    else if(ts.text&&ts.tab==='Record') ownBar(`${ico('check')}Transcribed on this Mac`,[{l:'Copy',fn:()=>toast('Copied')},{l:'Download .txt',p:1,ic:'download',fn:()=>toast('Saved transcript.txt')}],'ok');
    else if(ts.tab==='Record') ownBar('',[{l:'Start recording',p:1,fn:paidOr(t,'Speech to text',start)}]); else ownBar('',[]);
  };
  let iv;
  const start=async()=>{ ts.rec=true; ts.sec=0; ts.live=''; ts.text=''; draw(); let w=0; iv=setInterval(()=>{ if(st.spec!==spec){ clearInterval(iv); return; } ts.sec++; if(w<WORDS.length){ ts.live=WORDS.slice(0,w+=3).join(' '); } $$('#dwave i').forEach(i=>i.style.height=(4+Math.random()*40)+'px'); const p=$('.rec p',v); if(p) p.textContent=ts.live; const tm=$('.timer',v); if(tm) tm.textContent='0:'+String(ts.sec).padStart(2,'0'); },500); };
  const stop=async()=>{ clearInterval(iv); ts.rec=false; ts.text=WORDS.join(' ')+'.'; draw(); };
  v.onclick=e=>{ const d=e.target.closest('[data-dr]'), tb=e.target.closest('[data-ttab]');
    if(tb){ ts.tab=tb.dataset.ttab; draw(); } else if(d){ const k=d.dataset.dr; if(k==='start') paidOr(t,'Speech to text',start)(); else if(k==='new'){ ts.text=''; draw(); } else if(k==='file') paidOr(t,'Speech to text',async()=>{ ts.tab='Record'; ts.sec=14; ts.text=WORDS.join(' ')+'.'; draw(); })(); } };
  draw();
};

/* ── Meeting notes ── */
BESPOKE['meeting-notes']=(spec,v,t)=>{
  const ts=tstate(spec); ts.tab=ts.tab||'Record'; ts.src=ts.src||'both';
  const notes=`# Team sync · 18 Dec\n\n## Key Discussion Points\n- Q4 board pack is final; numbers checked against the ledger.\n- The design review moves to Thursday at 14:00.\n\n## Action Items & Next Steps\n- [ ] Sam: send the board pack to the directors by Friday\n- [ ] Priya: book the room for Thursday's review\n\n## Key Decisions\n- Ship the redesign behind a setting first.\n\n## Full Transcript\nSam: Okay, so the board pack is final…`;
  const draw=()=>{
    let body='';
    if(ts.phase==='steps') body=`<div class="card"><h2>Team sync</h2>${['Recording saved','Transcript saved (in History)','Writing the notes (about 20 s)'].map((s,i)=>`<div class="checkrow" style="cursor:default" aria-checked="${i<ts.step}" role="checkbox"><span class="ck">${ico('check')}</span><span class="t">${s}</span>${i===ts.step?'<span class="spin" style="width:14px;height:14px;border-radius:50%;border:2px solid var(--accent);border-right-color:transparent;animation:spin .7s linear infinite"></span>':''}</div>`).join('')}</div>`;
    else if(ts.phase==='done') body=`<div class="rcard rise"><div class="ttabs" style="margin:0;padding:0 12px">${['Notes','Transcript'].map(x=>`<button role="tab" aria-selected="${(ts.rt||'Notes')===x}" data-rt="${x}">${x}</button>`).join('')}</div><div class="rbody">${(ts.rt||'Notes')==='Notes'?`<textarea class="ta" style="min-height:300px">${esc(notes)}</textarea>`:`<pre class="out">Sam: Okay, so the board pack is final. I checked the numbers against the ledger this morning.\nPriya: Great. Are we still on for the design review Wednesday?\nSam: Let's move it to Thursday at two…</pre>`}<p class="faint" style="font-size:12.5px;margin-top:8px">24 min · 2 action items · saved to Saved meetings · <a class="link">Edit notes</a> · <a class="link" data-mn="again">Record another</a> · <a class="link red">Delete</a></p></div></div>`;
    else if(ts.tab==='Record') body=`<div class="card"><span class="lbl">What to record</span>${[['both','Microphone + this Mac’s audio','For calls in Zoom, Meet, Teams…'],['mic','Microphone only','For a meeting in the room']].map(o=>`<div class="model" role="radio" aria-checked="${ts.src===o[0]}" data-src="${o[0]}" style="padding:8px 0"><span class="rd"></span><span class="t"><b>${o[1]}</b><span>${o[2]}</span></span></div>`).join('')}</div><div class="card rec" style="margin-top:12px">${ts.rec?`<div class="timer" id="mtimer">0:00</div><div class="wave" id="mwave">${'<i></i>'.repeat(40)}</div><p class="muted">Live transcript · “…so the board pack is final, and the review moves to Thursday…”</p>`:`<button class="recbtn" data-mn="start" aria-label="Start the meeting recording">${ico('mic')}</button><b style="margin-top:14px;font-weight:600">Start the meeting recording</b><p class="faint" style="font-size:13px;margin-top:4px">Your calendar meeting: Team sync at 14:30. Its title is used as the note’s name.</p>`}</div>`;
    else if(ts.tab==='Import a recording') body=`<div class="drop" data-drop><span class="di">${ico('wave')}</span><div><b>Make notes from a recording</b><span>WAV, MP3 or M4A · <a class="link" data-mn="file">Choose file…</a></span></div></div>`;
    else body=`<div class="card"><div class="rlist">${[['Team sync','18 Dec · 24 min · 2 action items'],['Client kickoff · Northwind','12 Dec · 41 min · 5 action items']].map(x=>`<div class="li"><b>${x[0]}</b><span>${x[1]}</span></div>`).join('')}</div></div>`;
    v.innerHTML=`<div class="tool">${ts.phase?'':tabsHTML(spec,ts)}${lockLine(t)}${body}</div>`;
    hydrate(v);
    if(ts.rec) ownBar('Recording · notes are made when you stop',[{l:'Stop',red:1,fn:stop}]);
    else if(ts.phase==='done') ownBar(`${ico('check')}Notes saved`,[{l:'Copy',fn:()=>toast('Copied notes')},{l:(ts.rt||'Notes')==='Notes'?'Download .md':'Download .txt',p:1,ic:'download',fn:()=>toast('Saved Team sync.md')}],'ok');
    else if(ts.tab==='Record'&&!ts.phase) ownBar('Decisions and action items are picked out of the transcript',[{l:'Start recording',p:1,fn:paidOr(t,'Meeting Notes',start)}]); else ownBar('',[]);
  };
  let iv;
  const start=()=>{ ts.rec=true; ts.s=0; draw(); iv=setInterval(()=>{ if(st.spec!==spec){clearInterval(iv);return} ts.s++; const tm=$('#mtimer'); if(tm) tm.textContent=Math.floor(ts.s/60)+':'+String(ts.s%60).padStart(2,'0'); $$('#mwave i').forEach(i=>i.style.height=(4+Math.random()*40)+'px'); },500); };
  const stop=async()=>{ clearInterval(iv); ts.rec=false; ts.phase='steps'; for(ts.step=0;ts.step<3;ts.step++){ draw(); await sleep(700); } ts.phase='done'; draw(); };
  v.onclick=e=>{ const m=e.target.closest('[data-mn]'), s=e.target.closest('[data-src]'), tb=e.target.closest('[data-ttab]'), rt=e.target.closest('[data-rt]');
    if(tb){ts.tab=tb.dataset.ttab;draw()} else if(rt){ts.rt=rt.dataset.rt;draw()} else if(s){ts.src=s.dataset.src;draw()} else if(m){ const k=m.dataset.mn; if(k==='start') paidOr(t,'Meeting Notes',start)(); else if(k==='again'){ ts.phase=null; draw(); } else if(k==='file') paidOr(t,'Meeting Notes',stop)(); } };
  draw();
};

/* ── Speech Coach ── */
BESPOKE['speech-coach']=(spec,v,t)=>{
  const ts=tstate(spec); ts.tab=ts.tab||'Overview';
  const draw=()=>{
    const body=ts.tab==='Overview'?`<div class="dash" style="grid-template-columns:repeat(3,1fr)"><div class="tile"><h3>Pace</h3><div class="big">142<small>words/min</small></div><div class="sub">In range (110–160) · median of last 5</div></div><div class="tile"><h3>Filler words</h3><div class="big">2.4<small>per 100 words</small></div><div class="sub">↓ 0.8 since the sessions before</div></div><div class="tile"><h3>Sessions</h3><div class="big">12</div><div class="sub">Pitch median 168 Hz</div></div></div>
      <div class="card" style="margin-top:12px"><h2>Filler words per 100 words, last 10 sessions</h2><svg viewBox="0 0 200 44" preserveAspectRatio="none" style="width:100%;height:70px">${spark([4.1,3.8,3.9,3.2,3.4,2.9,3.1,2.6,2.5,2.4],5,getComputedStyle(document.documentElement).getPropertyValue('--chart').trim())}</svg></div>
      <div class="card"><h2>Pattern</h2><p class="muted">Filler words (um, uh, erm) appeared 14 times in meetings. Try a short pause when you notice one.</p><div style="display:flex;gap:14px;margin-top:8px"><a class="link">Helpful</a><a class="link">Not for me</a></div></div>`
    :`<div class="card"><div class="rlist">${[['PRACTICE','Pitch practice','18 Dec, 10:42 · 6 min · 138 wpm · 2.4 fillers per 100 words'],['MEETING','Team sync','17 Dec, 14:30 · 24 min · 151 wpm · 3 corrections'],['DICTATION','Slack messages','16 Dec · 3 min · 129 wpm']].map(x=>`<div class="li"><span class="chip-n">${x[0]}</span><b>${x[1]}</b><span>${x[2]}</span></div>`).join('')}</div><p class="faint" style="font-size:12px;margin-top:10px">Kept on this Mac, never the audio · <a class="link red">Clear coach history</a></p></div>`;
    v.innerHTML=`<div class="tool">${tabsHTML(spec,ts)}${lockLine(t)}${body}${ts.live?`<div class="card" style="margin-top:12px;border:1px solid var(--accent-soft)"><h2>Live workspace · listening, speak naturally</h2><div style="display:flex;gap:20px;align-items:baseline"><span style="font:600 26px var(--display)" id="scpace">142</span><span class="muted">WPM</span><span class="muted" style="margin-left:auto">um, uh ×2 · 3.1 per 100 words</span></div><p class="faint" style="font-size:12.5px;margin-top:6px">The coach window shows your cues; it is not saved as a transcript.</p></div>`:''}<p class="faint" style="font-size:12px;margin-top:12px">Grammar and vocabulary suggestions need Apple’s on-device language model (macOS 26). Pace and pitch work without it.</p></div>`;
    hydrate(v);
    ownBar(ts.live?'Practice session started':'',[{l:ts.live?'Stop practice session':'Start a practice session',p:!ts.live,red:ts.live,fn:paidOr(t,'Speech Coach',()=>{ ts.live=!ts.live; draw(); })}]);
  };
  v.onclick=e=>{ const tb=e.target.closest('[data-ttab]'); if(tb){ts.tab=tb.dataset.ttab;draw()} };
  draw();
};

/* ── Ergonomics reminders (opens Settings › Ergonomics with its row highlighted) ── */
BESPOKE['ergonomics-timer']=(spec,v,t)=>{
  const ts=tstate(spec);
  const rows=[['ergonomics_eyes','Rest your eyes','Every','20 min','look 20 feet away for','20 s'],['ergonomics_break','Move & stretch','Every','50 min','a','2 min','break with a stretch to follow'],['ergonomics_water','Drink water','Every','60 min',''],['ergonomics_posture','Head angle','Remind me after','30 s','of looking down'],['meeting_countdown','Meeting countdowns','Show a countdown','5 min','before each calendar meeting']];
  ts.on=ts.on||{ergonomics_eyes:1,ergonomics_break:1};
  const draw=()=>{
    v.innerHTML=`<div class="tool" style="max-width:780px">${lockLine(t)}<div class="card" style="display:flex;gap:12px;align-items:center;margin-bottom:12px"><span class="chip-ok">On</span><span class="muted" style="font-size:13px">Rest your eyes in 12 min · Move &amp; stretch in 37 min · active time only</span><a class="link" style="margin-left:auto">Pause ▾</a><a class="link acc" data-er="try">Try one now</a></div>
    <div class="scard" style="max-width:none"><h2>Reminders</h2>${rows.map(r=>`<div class="srow swrow" role="switch" aria-checked="${!!ts.on[r[0]]}" tabindex="0" data-eo="${r[0]}" style="${r[0]===spec.id?'box-shadow:inset 0 0 0 1.5px var(--accent);background:var(--accent-soft)':''}"><span class="t"><b>${r[1]}</b><span>${r[2]} <select data-stop><option>${r[3]}</option><option>30 min</option><option>45 min</option></select> ${r[4]} ${r[5]&&r[5].length<6?`<select data-stop><option>${r[5]}</option></select>`:''} ${r[6]||''}</span></span><span class="sw"></span></div>`).join('')}</div>
    <div class="scard" style="max-width:none"><h2>Quiet hours and companion</h2><div class="srow swrow" role="switch" aria-checked="true" tabindex="0"><span class="t"><b>Quiet hours</b><span>From 10:00 PM to 8:00 AM</span></span><span class="sw"></span></div><div class="srow"><span class="t"><b>Companion corner</b></span><select><option>Bottom-right</option><option>Bottom-left</option><option>Top-right</option></select></div><div class="srow swrow" role="switch" aria-checked="false" tabindex="0"><span class="t"><b>Reduce motion</b></span><span class="sw"></span></div><div class="srow"><span class="t"><b>When I’m away</b><span>Minutes count only while you use the keyboard, mouse, trackpad or dictation</span></span><span class="val">Always pause</span></div></div></div>`;
    hydrate(v); ownBar('Changes save on their own',[]);
  };
  v.onclick=e=>{ const r=e.target.closest('[data-eo]'); if(r&&!e.target.closest('select')){ if(!gate('Ergonomics reminders','heart',()=>openTool(t.id,true))) return; ts.on[r.dataset.eo]=!ts.on[r.dataset.eo]; draw(); }
    if(e.target.closest('[data-er]')&&gate('Ergonomics reminders','heart',()=>openTool(t.id,true))){ winAway(true); const c=$('#capcard'); c.innerHTML=`<div style="padding:8px"><b style="font:600 15px var(--display)">A little stretch?</b><p class="muted" style="font-size:13px;margin-top:4px">Two minutes. Follow the steps, 20 s each.</p><div style="display:flex;gap:8px;margin-top:10px;align-items:center"><button class="btn primary" data-act="capclose">Start break</button><a class="link" data-act="capclose">Snooze · 5 min</a></div></div>`; c.classList.add('on'); hydrate(c); countButtons(); } };
  draw();
};

/* ── Markdown editor family ── */
BESPOKE.markdown=(spec,v,t)=>{
  const ts=tstate(spec); ts.md=ts.md??`# Project notes\n\n## Goals\n- Ship the redesign behind a setting\n- Keep every tool on this Mac\n\n## Next steps\n1. Review the prototype\n2. Approve the **Start** dashboard\n\nSee [the brief](https://example.com/brief).`;
  ts.pane=ts.pane||'Preview'; ts.src=spec.id==='html_to_markdown'?'Paste HTML':'Write Markdown';
  const md2html=s=>esc(s).replace(/^### (.*)$/gm,'<h4>$1</h4>').replace(/^## (.*)$/gm,'<h3>$1</h3>').replace(/^# (.*)$/gm,'<h2>$1</h2>').replace(/\*\*(.+?)\*\*/g,'<b>$1</b>').replace(/\[(.+?)\]\((.+?)\)/g,'<a class="link">$1</a>').replace(/^(?:- |\d+\. )(.*)$/gm,'<li>$1</li>').replace(/\n\n/g,'<br><br>');
  const draw=()=>{
    const words=ts.md.split(/\s+/).filter(Boolean).length, heads=ts.md.match(/^#{2,4} .*/gm)||[];
    v.innerHTML=`<div class="tool" style="max-width:none"><div class="split" style="grid-template-columns:1fr 1fr"><div class="card" style="padding:12px"><div style="display:flex;gap:10px;align-items:center;margin-bottom:8px"><div class="seg">${['Write Markdown','Paste HTML'].map(x=>`<button aria-pressed="${x===ts.src}">${x}</button>`).join('')}</div><span class="faint" style="font-size:12.5px;margin-left:auto">Untitled.md · ${words} words · ${Math.max(1,Math.round(words/200))} min read · <a class="link">Open file…</a></span></div><textarea class="ta" id="mdin" style="min-height:440px">${esc(ts.md)}</textarea></div>
      <div class="card" style="padding:12px"><div class="ttabs" style="margin:0 0 12px">${['Preview','HTML','Outline'].map(x=>`<button role="tab" aria-selected="${x===ts.pane}" data-mp="${x}">${x}</button>`).join('')}</div><div id="mdout" style="font-size:14px;line-height:22px">${ts.pane==='Preview'?md2html(ts.md):ts.pane==='HTML'?`<pre class="out">${esc(md2html(ts.md))}</pre>`:`<div class="rlist">${heads.map(h=>`<div class="li"><b>${esc(h.replace(/^#+ /,''))}</b><span>${'H'+h.match(/^#+/)[0].length}</span></div>`).join('')}</div><p style="margin-top:10px"><select><option>Level 2</option><option>Levels 2 to 3</option><option>Levels 2 to 4</option></select> <a class="link acc" data-toc>Insert table of contents</a></p>`}</div></div></div></div>`;
    hydrate(v);
    ownBar('Draft lives in memory only',[{l:'Copy',fn:()=>toast(ts.pane==='HTML'?'Copied the HTML':'Copied the Markdown')},{l:'Download…',fn:()=>sheet(`<h2>Download</h2><div class="fields" style="margin-top:12px">${['HTML page','PDF · A4 · Normal margins · page numbers'].map((f,i)=>`<div class="model" role="radio" aria-checked="${!i}"><span class="rd"></span><span class="t"><b>${f}</b></span></div>`).join('')}</div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="savedl">Download</button></div>`)},{l:'Save .md',p:1,fn:()=>toast('Saved Untitled.md')}]);
    const i=$('#mdin'); i.oninput=()=>{ ts.md=i.value; clearTimeout(ts.tm); ts.tm=setTimeout(()=>{ const o=$('#mdout'); if(o&&ts.pane==='Preview') o.innerHTML=md2html(ts.md); },200); };
  };
  v.onclick=e=>{ const p=e.target.closest('[data-mp]'); if(p){ts.pane=p.dataset.mp;draw()} else if(e.target.closest('[data-toc]')){ ts.md=ts.md.replace(/^(# .*\n)/,`$1\n- [Goals](#goals)\n- [Next steps](#next-steps)\n`); ts.pane='Preview'; draw(); toast('Table of contents inserted'); } };
  if(spec.id==='markdown_toc') ts.pane='Outline';
  draw();
};

/* ── Delete / reorder pages grid ── */
BESPOKE['pdf-pages']=(spec,v,t)=>{
  const ts=tstate(spec), del=spec.id==='pdf_delete_pages';
  if(!ts.pages) ts.pages=Array.from({length:12},(_,i)=>({n:i+1,x:false}));
  if(spec.id==='pdf_reverse_pages'&&!ts.rev){ ts.pages.reverse(); ts.rev=1; }
  const draw=()=>{
    if(!ts.file){ v.innerHTML=`<div class="tool"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}<div class="drop" data-drop><span class="di">${ico('pdf')}</span><div><b>Drop a PDF here</b><span>${esc(spec.input.hint||'')}</span></div><button class="btn" data-pg="choose">${ico('plus')}Choose files…</button></div></div>`; hydrate(v); ownBar('Choose a PDF to begin',[{l:spec.action,p:1,dis:1}]); return; }
    const marked=ts.pages.filter(p=>p.x).length;
    v.innerHTML=`<div class="tool" style="max-width:none"><div style="display:flex;gap:12px;align-items:center;margin-bottom:12px"><b>Lease-agreement.pdf</b><span class="faint" style="font-size:13px">Showing 1–12 of 12 pages</span>${del?'':'<a class="link" data-pg="rev" style="margin-left:auto">Reverse order</a><a class="link" data-pg="reset">Reset</a>'}</div>${lockLine(t)}
      <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:14px">${ts.pages.map((p,i)=>`<div style="text-align:center;font-size:12.5px"><div class="pg" style="height:150px;padding:16px 12px;${p.x?'opacity:.4;box-shadow:0 0 0 2px var(--bad)':''}"><div class="ln" style="width:60%;height:8px"></div>${'<div class="ln"></div>'.repeat(5)}<div class="ln" style="width:70%"></div></div><div style="margin-top:6px">Page ${p.n} <span class="faint">· 612×792 pt</span></div>${del?`<a class="link ${p.x?'':'red'}" data-pd="${i}">${p.x?'Keep this page':'Delete this page'}</a>`:`<span><a class="link" data-pm="${i}" data-d="-1">↑</a> <a class="link" data-pm="${i}" data-d="1">↓</a></span>`}</div>`).join('')}</div>
      <p class="faint" style="font-size:12.5px;margin-top:14px">${del?`${marked} pages selected for removal · ${12-marked} will remain`:`12 pages · order preview · output: reordered.pdf · Use the arrows, Alt + ↑ / Alt + ↓, or drag pages`}</p></div>`;
    hydrate(v);
    if(ts.done){ ownBar(`${ico('check')}Done · ${del?12-marked+' pages':'reordered.pdf'}`,[{l:'Download',p:1,ic:'download',fn:()=>toast('Saved to Downloads')}],'ok'); return; }
    ownBar(del?`${marked} pages selected`:'Ready',[{l:spec.action,p:1,dis:del&&(marked===0||marked===12),fn:paidOr(t,t.n,async()=>{ $('#b-act').innerHTML='<span class="spin"></span>Working…'; await sleep(900); ts.done=1; draw(); })}]);
  };
  v.onclick=e=>{ const d=e.target.closest('[data-pd]'), m=e.target.closest('[data-pm]'), g=e.target.closest('[data-pg]');
    if(g){ const k=g.dataset.pg; if(k==='choose') ts.file=1; if(k==='rev') ts.pages.reverse(); if(k==='reset') ts.pages.sort((a,b)=>a.n-b.n); ts.done=0; draw(); }
    else if(d){ ts.pages[+d.dataset.pd].x=!ts.pages[+d.dataset.pd].x; ts.done=0; draw(); }
    else if(m){ const i=+m.dataset.pm, j=i+ +m.dataset.d; if(j>=0&&j<ts.pages.length){ [ts.pages[i],ts.pages[j]]=[ts.pages[j],ts.pages[i]]; ts.done=0; draw(); } } };
  draw();
};

/* ── PDF editor (full editor, exempt from the button limit) ── */
BESPOKE['pdf-editor']=(spec,v,t)=>{
  const ts=tstate(spec); ts.mode=ts.mode||'Annotate'; ts.tool=ts.tool||'Select'; ts.marks=ts.marks||[]; ts.page=ts.page||1;
  const TOOLS={Annotate:['Select','Pen','Highlight','Text','Shapes','Eraser','Pan'],Edit:['Edit text','Edit images','Add text','Add image','Recognise scanned text'],Sign:['Signature appearance','Sign with certificate']};
  const draw=()=>{
    if(!ts.file){ v.innerHTML=`<div style="padding:28px"><div class="tool"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}<div class="drop" data-drop><span class="di">${ico('pdf')}</span><div><b>Drop a PDF to edit</b><span>Annotate, edit text and images, or sign. The original is never changed.</span></div><button class="btn" data-pe="open">${ico('plus')}Choose PDF…</button></div></div></div>`; hydrate(v); ownBar('',[]); return; }
    const panel=['Text','Shapes','Add text','Pen','Highlight'].includes(ts.tool)?`<div class="card" style="padding:14px;font-size:13px"><h2>${ts.tool}</h2>${ts.tool==='Shapes'?`<div class="seg" style="display:flex;margin-bottom:10px">${['Rectangle','Circle','Line','Arrow'].map((x,i)=>`<button aria-pressed="${!i}" style="flex:1;padding:0 6px">${x}</button>`).join('')}</div>`:''}<div class="fields"><div class="fld"><label>Colour</label><div class="input"><input type="color" value="#185c89" style="flex:none;width:28px;height:24px"><span class="mono" style="margin-left:8px">#185c89</span></div></div>${/Text|text/.test(ts.tool)?'<div class="fld"><label>Text size</label><div class="input"><input type="number" value="12" min="6" max="120"><span class="unit">pt</span></div></div>':'<div class="fld"><label>Line width</label><input type="range" min="1" max="24" value="3"></div>'}</div><a class="link" style="display:inline-block;margin-top:10px">Place by coordinates</a></div>`
      :ts.tool==='Sign with certificate'?`<div class="card" style="padding:14px;font-size:13px"><h2>Sign with certificate</h2><div class="fields"><div class="fld"><label>Certificate source</label><div class="input sel"><select><option>Certificate file (.p12 / .pfx)</option><option>USB DSC token</option></select></div></div><div class="fld"><label>Certificate password</label><div class="input"><input type="password"></div></div><div class="fld"><label>Reason (optional)</label><div class="input"><input></div></div></div><p class="faint" style="margin-top:8px">Drag on the page to place the visible signature. <a class="link">Check existing signatures</a></p></div>`
      :ts.tool==='Recognise scanned text'?`<div class="card" style="padding:14px;font-size:13px"><h2>Recognise scanned text</h2><div class="fields"><div class="fld"><label>Installed OCR language</label><div class="input sel"><select><option>English (eng)</option></select></div></div><div class="fld"><label>Output</label><div class="input sel"><select><option>Editable reconstruction</option><option>Searchable text layer</option></select></div></div></div></div>`:'';
    v.innerHTML=`<div style="display:flex;flex-direction:column;height:100%;min-height:700px">
      <div style="display:flex;gap:10px;align-items:center;padding:10px 20px;border-bottom:1px solid var(--line)"><b style="font-size:13.5px">Lease-agreement.pdf</b><span class="faint" style="font-size:12.5px">14 pages</span><a class="link">Replace…</a><a class="link" data-pe="close">Close</a><span style="margin-left:auto" class="faint">Page</span><div class="input" style="width:54px;height:28px"><input value="${ts.page}"></div><span class="faint" style="font-size:12.5px">of 14</span><div class="input sel" style="height:28px;width:110px"><select><option>Fit width</option><option>Fit page</option><option>100%</option><option>150%</option></select></div></div>
      <div style="display:flex;gap:10px;align-items:center;padding:8px 20px;border-bottom:1px solid var(--line)"><div class="seg">${['Annotate','Edit','Sign'].map(m=>`<button aria-pressed="${m===ts.mode}" data-pm2="${m}">${m}</button>`).join('')}</div><div class="seg">${TOOLS[ts.mode].map(x=>`<button aria-pressed="${x===ts.tool}" data-pt2="${x}">${x}</button>`).join('')}</div><span style="margin-left:auto;display:flex;gap:4px"><button class="tbtn" title="Undo ⌘Z" data-pe="undo">↶</button><button class="tbtn" title="Redo ⇧⌘Z">↷</button></span></div>
      <div style="flex:1;display:grid;grid-template-columns:120px 1fr ${panel?'260px':''};min-height:0">
        <div class="thumbs" style="border-right:1px solid var(--line)">${Array.from({length:6},(_,i)=>`<div class="pg ${i+1===ts.page?'on':''}" data-pp="${i+1}">${'<div class="ln"></div>'.repeat(7)}</div>`).join('')}</div>
        <div style="overflow:auto;background:var(--raised);padding:24px;display:grid;justify-items:center"><div class="pg" id="pepage" style="width:520px;height:672px;padding:52px 56px;cursor:${ts.tool==='Select'?'default':'crosshair'}"><div style="font:700 20px var(--display);margin-bottom:6px">Residential Lease Agreement</div><div style="font-size:11px;color:#777;margin-bottom:20px">Page ${ts.page} of 14</div>${['This agreement is made on 1 March 2026 between the landlord and the tenant named below.','The tenant agrees to pay rent of $2,400 per month, due on the first day of each month.','A deposit of $4,800 is held for the length of the tenancy and returned within 30 days.','The property is let furnished, as described in the inventory schedule in Appendix B.','Either party may end the agreement with two months’ written notice.'].map((p,i)=>`<p data-pl="${i}" style="font-size:12.5px;line-height:20px;margin-bottom:12px;${ts.marks.includes('h'+i)?'background:oklch(90% .14 95 / .7)':''}" ${ts.tool==='Edit text'?'contenteditable="true" style="outline:1px dashed var(--accent);font-size:12.5px;line-height:20px;margin-bottom:12px"':''}>${p}</p>`).join('')}${ts.marks.filter(m=>m[0]==='t').map(m=>`<div style="position:absolute;left:${m.split(',')[1]}px;top:${m.split(',')[2]}px;color:#185c89;font-size:13px">Initialled · SP</div>`).join('')}${ts.sig?`<div style="position:absolute;right:60px;bottom:80px;font:italic 26px Georgia,serif;color:#185c89;border-bottom:1px solid #185c89;padding:0 10px">Sam Patel</div>`:''}</div></div>
        ${panel?`<div style="padding:12px;border-left:1px solid var(--line);overflow:auto">${panel}</div>`:''}</div></div>`;
    hydrate(v);
    ownBar(ts.marks.length||ts.sig?`${ts.marks.length+(ts.sig?1:0)} changes · edited.pdf`:'Choose a tool and work on the page',[{l:'Download PDF',p:1,ic:'download',fn:paidOr(t,'PDF editor',()=>toast('Saved edited.pdf'))}]);
  };
  v.onclick=e=>{ const m=e.target.closest('[data-pm2]'), tl=e.target.closest('[data-pt2]'), pp=e.target.closest('[data-pp]'), pe=e.target.closest('[data-pe]'), pl=e.target.closest('[data-pl]'), page=e.target.closest('#pepage');
    if(pe){ const k=pe.dataset.pe; if(k==='open') ts.file=1; if(k==='close') ts.file=0; if(k==='undo'){ if(ts.sig) ts.sig=0; else ts.marks.pop(); } draw(); return; }
    if(m){ ts.mode=m.dataset.pm2; ts.tool=TOOLS[ts.mode][0]; draw(); return; }
    if(tl){ ts.tool=tl.dataset.pt2; if(ts.tool==='Signature appearance'){ ts.sig=1; toast('Signature placed. Drag it to move.'); } draw(); return; }
    if(pp){ ts.page=+pp.dataset.pp; draw(); return; }
    if(pl&&ts.tool==='Highlight'){ const k='h'+pl.dataset.pl; ts.marks=ts.marks.includes(k)?ts.marks.filter(x=>x!==k):[...ts.marks,k]; draw(); return; }
    if(page&&(ts.tool==='Text'||ts.tool==='Add text')){ const r=page.getBoundingClientRect(); ts.marks.push(`t,${Math.round(e.clientX-r.left)},${Math.round(e.clientY-r.top)}`); draw(); }
  };
  draw();
};

/* ── Image editor (Screenshot editor; full editor, exempt from the button limit) ── */
BESPOKE['screenshot-editor']=(spec,v,t)=>{
  const ts=tstate(spec); ts.tool=ts.tool||'Arrow'; ts.marks=ts.marks||[]; ts.frame=ts.frame||'None';
  const RAIL=[['Select','V','dot'],['Pen','P','rename'],['Shapes','R','crop'],['Arrow','A','chev'],['Highlight','H','text'],['Text','T','text'],['Stamps','N','check'],['Eraser','E','x'],['Crop','C','crop'],['Blur','B','eye'],['Mask','M','lock'],['Pixelate','X','grid'],['Remove background','⇧R','img'],['Frame','F','window'],['Copy text','G','scan']];
  const FR={None:'transparent',Sunset:'linear-gradient(135deg,#ff9a8b,#ff6a88 55%,#ff99ac)',Ocean:'linear-gradient(135deg,#2e9cdb,#4f46e5)',Mint:'linear-gradient(135deg,#43e97b,#38f9d7)',Amber:'linear-gradient(135deg,#f6d365,#fda085)',Sky:'linear-gradient(135deg,#a1c4fd,#c2e9fb)',Peach:'linear-gradient(135deg,#ffecd2,#fcb69f)',Graphite:'linear-gradient(135deg,#434343,#000)',Dusk:'linear-gradient(135deg,#5f2c82,#49a09d)'};
  const LINES=['Quarterly review · Q4 2026','Revenue  $1.24M  ▲ 12%','Active customers  8,412','Churn  2.1%','Export to CSV'];
  const strip=()=>{
    if(ts.tool==='Crop') return `<b>Crop</b><a class="link acc" data-se="auto">Auto ⇧C</a><a class="link ${ts.panel?'acc':''}" data-se="panel">Panel ⇧P</a><span class="faint">Ratio</span><div class="seg">${['Free','Original','1:1','16:9','4:3'].map((x,i)=>`<button aria-pressed="${!i}">${x}</button>`).join('')}</div>${ts.crop?'<span class="mono faint">1180 × 640</span>':''}`;
    if(ts.tool==='Frame') return `<b>Frame</b><div style="display:flex;gap:5px">${Object.keys(FR).map(k=>`<button title="${k}" data-fr="${k}" style="width:22px;height:22px;border-radius:6px;background:${k==='None'?'repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/8px 8px':FR[k]};box-shadow:${ts.frame===k?'0 0 0 2px var(--accent)':'inset 0 0 0 1px var(--line-2)'}"></button>`).join('')}</div><span class="faint">Padding</span><div class="seg">${['S','M','L'].map((x,i)=>`<button aria-pressed="${i===1}">${x}</button>`).join('')}</div><span class="faint">Corners</span><div class="seg">${['0','12','24'].map((x,i)=>`<button aria-pressed="${i===1}">${x}</button>`).join('')}</div>`;
    if(ts.tool==='Copy text') return `<b>Copy text</b><span class="chip-n">${LINES.length} lines · English</span><span class="faint">Click lines or drag a box to choose · ⌘C copies</span>`;
    if(ts.tool==='Blur') return `<b>Blur</b><span class="faint">Strong blur · drag over what to hide</span>`;
    if(ts.tool==='Mask') return `<b>Mask</b><span class="faint">Colour</span><span style="width:18px;height:18px;border-radius:4px;background:#111"></span>`;
    return `<b>${ts.tool}</b><span class="faint">Colour</span>${['#e5484d','#f59e0b','#10b981','#4f46e5','#111'].map((c,i)=>`<span style="width:18px;height:18px;border-radius:50%;background:${c};box-shadow:${!i?'0 0 0 2px var(--card),0 0 0 3.5px '+c:'none'}"></span>`).join('')}<span class="faint">Width</span><div class="seg">${['S','M','L','XL'].map((x,i)=>`<button aria-pressed="${i===1}">${x}</button>`).join('')}</div>`;
  };
  const draw=()=>{
    if(!ts.img){ v.innerHTML=`<div style="padding:28px"><div class="tool"><div class="drop" data-drop style="min-height:280px;flex-direction:column;justify-content:center;text-align:center"><span class="di">${ico('img')}</span><div><b>Drop an image or screenshot</b><span>PNG, JPEG, HEIC, WebP · <a class="link" data-se="open">Capture area</a> · <a class="link" data-se="open">Paste from clipboard ⌘V</a></span></div><button class="btn" data-se="open" style="margin:8px auto 0">${ico('plus')}Choose image…</button><a class="link" style="font-size:12px">Capture bar settings</a></div></div></div>`; hydrate(v); ownBar('',[]); return; }
    const mk=ts.marks.map(m=>m.k==='arrow'?`<svg style="position:absolute;left:${m.x-90}px;top:${m.y-50}px;overflow:visible" width="100" height="60"><path d="M0 0 L88 48" stroke="#e5484d" stroke-width="4" stroke-linecap="round"/><path d="M74 46 L90 49 L82 34" fill="none" stroke="#e5484d" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`:m.k==='rect'?`<div style="position:absolute;left:${m.x-60}px;top:${m.y-24}px;width:120px;height:48px;border:3px solid #e5484d;border-radius:6px"></div>`:m.k==='hl'?`<div style="position:absolute;left:${m.x-80}px;top:${m.y-12}px;width:160px;height:24px;background:oklch(90% .16 95 / .55)"></div>`:m.k==='text'?`<div style="position:absolute;left:${m.x}px;top:${m.y-10}px;font:600 15px var(--font);color:#e5484d">Check this</div>`:m.k==='stamp'?`<div style="position:absolute;left:${m.x-14}px;top:${m.y-14}px;width:28px;height:28px;border-radius:50%;background:#10b981;color:#fff;display:grid;place-items:center">✓</div>`:m.k==='blur'||m.k==='mask'||m.k==='pix'?`<div style="position:absolute;left:${m.x-70}px;top:${m.y-14}px;width:140px;height:28px;border-radius:4px;${m.k==='mask'?'background:#111':'backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);background:oklch(90% 0 0 / .3)'}"></div>`:'').join('');
    v.innerHTML=`<div style="display:flex;flex-direction:column;min-height:700px">
      <div style="display:flex;gap:10px;align-items:center;padding:10px 20px;border-bottom:1px solid var(--line)"><b style="font-size:13.5px">Screenshot 2026-12-18 at 10.31.png</b><span class="faint mono" style="font-size:12px">2880 × 1800${ts.frame!=='None'?' · framed 3456 × 2376':''}</span><a class="link">Image ▾</a><span style="margin-left:auto;display:flex;gap:4px;align-items:center"><button class="tbtn" title="Undo ⌘Z" data-se="undo">↶</button><button class="tbtn" title="Redo ⇧⌘Z">↷</button><span class="faint mono" style="font-size:12px;margin:0 6px">64%</span><a class="link">Fit ⌘0</a></span></div>
      <div style="flex:1;display:grid;grid-template-columns:56px 1fr;gap:12px;padding:12px 20px;min-height:0">
        <div class="toolrail">${RAIL.map(r=>`<button aria-pressed="${r[0]===ts.tool}" data-st="${r[0]}" data-k="${r[1]}" title="${r[0]} ${r[1]}" aria-label="${r[0]}">${ico(r[2])}</button>`).join('')}</div>
        <div style="display:grid;grid-template-rows:auto 1fr;gap:10px;min-width:0"><div class="optstrip">${strip()}</div>
          <div class="wsurface" style="display:grid;place-items:center;padding:24px;background:repeating-conic-gradient(var(--raised) 0 25%,var(--card) 0 50%) 0 0/16px 16px">
            <div style="padding:${ts.frame!=='None'?'34px':'0'};background:${FR[ts.frame]};border-radius:14px;transition:padding .25s var(--ease)"><div id="secanvas" style="position:relative;width:620px;height:388px;border-radius:${ts.frame!=='None'?'12px':'4px'};overflow:hidden;background:#fbfbfd;box-shadow:0 10px 30px -10px oklch(0% 0 0 / .35);cursor:crosshair;color:#1d1d24">
              <div style="height:30px;background:#ececf1;display:flex;gap:6px;align-items:center;padding:0 10px"><i style="width:10px;height:10px;border-radius:50%;background:#ff5f57"></i><i style="width:10px;height:10px;border-radius:50%;background:#febc2e"></i><i style="width:10px;height:10px;border-radius:50%;background:#28c840"></i></div>
              <div style="padding:22px 28px">${LINES.map((l,i)=>`<div data-ln="${i}" style="${i===0?'font:700 20px var(--display);margin-bottom:16px':'font-size:14px;margin-bottom:12px'};${ts.tool==='Copy text'?`outline:1.5px solid ${ts.sel&&ts.sel.includes(i)?'var(--accent)':'oklch(51% .22 277 / .35)'};outline-offset:3px;border-radius:2px;cursor:pointer;${ts.sel&&ts.sel.includes(i)?'background:var(--accent-soft)':''}`:''}">${l}</div>`).join('')}<div style="display:flex;gap:6px;align-items:flex-end;height:90px;margin-top:10px">${[40,62,48,75,58,88,70].map(h=>`<i style="flex:1;height:${h}%;background:oklch(70% .12 277);border-radius:3px"></i>`).join('')}</div></div>
              ${mk}${ts.crop?`<div style="position:absolute;left:24px;top:40px;right:24px;bottom:16px;box-shadow:0 0 0 999px oklch(0% 0 0 / .45);border:1.5px solid #fff"></div>`:''}</div></div></div></div></div></div>`;
    hydrate(v);
    if(ts.crop) return ownBar('Crop pending · Enter applies',[{l:'Cancel',fn:()=>{ts.crop=0;draw()}},{l:'Apply crop',p:1,fn:()=>{ts.crop=0;toast('Cropped to 1180 × 640');draw()}}]);
    const btns=[{l:'Copy',fn:paidOr(t,'Image editor',()=>toast('Copied the edited image'))},{l:'Save ▾',p:1,fn:paidOr(t,'Image editor',()=>toast('Saved as PNG · lossless'))}];
    if(ts.tool==='Copy text') btns.unshift({l:'Copy text',fn:()=>toast(`Copied ${ts.sel&&ts.sel.length?ts.sel.length:LINES.length} lines`)});
    ownBar(`${ts.marks.length} marks`,btns);
  };
  v.onclick=e=>{ const s=e.target.closest('[data-se]'), r=e.target.closest('[data-st]'), fr=e.target.closest('[data-fr]'), ln=e.target.closest('[data-ln]'), cv=e.target.closest('#secanvas');
    if(s){ const k=s.dataset.se; if(k==='open') ts.img=1; else if(k==='undo') ts.marks.pop(); else if(k==='auto'){ ts.crop=1; toast('Auto proposes the content box'); } else if(k==='panel'){ ts.panel=!ts.panel; toast(ts.panel?'Panel on: click a card, dialog or window to crop to it':'Panel off'); } draw(); return; }
    if(r){ ts.tool=r.dataset.st; if(ts.tool==='Remove background') toast('This is a UI screenshot, so Crop › Panel is on instead'); if(ts.tool==='Remove background'){ ts.tool='Crop'; ts.panel=1; } draw(); return; }
    if(fr){ ts.frame=fr.dataset.fr; draw(); return; }
    if(ln&&ts.tool==='Copy text'){ const i=+ln.dataset.ln; ts.sel=ts.sel||[]; ts.sel=ts.sel.includes(i)?ts.sel.filter(x=>x!==i):[...ts.sel,i]; draw(); return; }
    if(cv){ if(ts.tool==='Crop'&&ts.panel){ ts.crop=1; draw(); return; } const b=cv.getBoundingClientRect(), x=e.clientX-b.left, y=e.clientY-b.top; const k={Arrow:'arrow',Shapes:'rect',Highlight:'hl',Text:'text',Stamps:'stamp',Blur:'blur',Mask:'mask',Pixelate:'pix',Pen:'hl'}[ts.tool]; if(k){ ts.marks.push({k,x,y}); draw(); } else if(ts.tool==='Eraser'){ ts.marks.pop(); draw(); } }
  };
  draw();
};
