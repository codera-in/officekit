/* ── Storage & cleanup (Phase D5b): Storage analyser & cleaner (Find duplicate files and Find similar photos open it on
   their group), Applications and Restore from Trash run on 1.0.190's own code, flows included (OfficeKitStorageCode,
   OfficeKitAppsCode, OfficeKitTrashCode: assets/officekit-storage.js, -storage-map.js, -applications.js, -files.js), in
   the prototype's markup. Cache folders are deleted only after 1.0.190's one confirmation; everything else goes to the
   Trash; scans, plans and removals address opaque ids only, and the engine re-checks every item. A locked Mac reads only
   the free last check and asks to activate before any paid route or native command. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'){
  const S=OfficeKitStorageCode, SS=S.state, A=OfficeKitAppsCode, AS=A.state, T=OfficeKitTrashCode, TS=T.state;
  const PAGES=new Set(['storage','apps','mf-trash']);
  const GROUP={'Duplicate files':'duplicates','Similar photos':'similar'};
  const BUSY='Wait for this operation or cancel it before switching file tools.';
  const onPage=c=>st.view==='tool'&&st.spec&&st.spec.custom===c;
  const paint=c=>{ if(onPage(c)) BESPOKE[c](st.spec,$('#v-tool'),BYID[st.spec.id]); };
  const desk=()=>S.hasNative();
  const ask=(t,fn)=>{ if(gate(t.n,toolIcon(t),()=>{ openTool(t.id,true); fn(); })) fn(); };
  const CAT={applications:'var(--chart)',documents:'var(--chart-2)',media:'oklch(62% .12 320)',developer:'oklch(68% .13 70)',caches:'oklch(75% .12 70)',system:'var(--ink-3)',other:'var(--line-2)'};
  const HATCH=';background-image:repeating-linear-gradient(45deg,transparent 0 5px,rgba(255,255,255,.3) 5px 10px)';
  const MIXED='style="background:var(--accent);box-shadow:none"';
  const ck=cs=>`<span class="ck" ${cs.mixed?MIXED:cs.disabled?'style="opacity:.35"':''}>${cs.mixed?'<span class="mf-dash"></span>':ico('check')}</span>`;
  const cb=(key,cs,label,busy)=>`<span class="mf-cb" role="checkbox" tabindex="0" aria-checked="${cs.mixed?'mixed':!!cs.checked}" ${cs.mixed?MIXED:''} ${cs.disabled||busy?'aria-disabled="true"':''} data-stocb="${esc(key)}" aria-label="${esc(label)}"></span>`;
  // A row that holds its own buttons (Review, Open uninstaller) is a checkbox only while it can be ticked: aria-disabled
  // on the row would also disable the buttons inside it.
  const rowBox=(cs,off)=>off?'data-off="1" style="cursor:default"':`role="checkbox" tabindex="0" aria-checked="${cs.mixed?'mixed':!!cs.checked}"`;
  const setLine=(text,tone)=>{ const s=$('#status'); if(s){ s.textContent=text||''; s.className='status '+(tone||''); } };
  const restoreLink=()=>BYID.trash_restore?'<a class="link" data-tool="trash_restore">Put items back (Restore from Trash)</a>':'To put items back, open the Trash in Finder and choose Put Back.';
  const disclosure=()=>`<details class="mf-disc"><summary>${esc(T.copy.disclosureTitle)}</summary><p>${esc(T.copy.disclosureShort)}</p><p>${esc(T.copy.disclosureKept)}</p></details>`;
  // Space and Enter tick a focused checkbox row, as a native checkbox would.
  const keys=v=>{ v.onkeydown=e=>{ if((e.key===' '||e.key==='Enter')&&e.target.matches&&e.target.matches('[role=checkbox]')){ e.preventDefault(); e.target.click(); } }; };

  // Storage checks for Activity (Phase E), through 1.0.190's own OfficeKitActivity calls: title, state and times only.
  const RUNS=[];
  window.OfficeKitStorageRuns=Object.freeze({list:()=>RUNS.map(r=>({...r}))});
  // Its Stop is 1.0.190's own (officekitStorageStop); the count is the files read so far.
  const stoCount=(run,p)=>{ if(p&&Number.isFinite(p.progress)) run.done=p.progress; if(p&&Number.isFinite(p.total)) run.total=p.total; else if(p&&p.total===null) delete run.total; if(p&&Number.isFinite(p.percent)) run.percent=p.percent; };
  S.hooks.activity={start:o=>{ const run={id:(crypto.randomUUID&&crypto.randomUUID())||String(Date.now()),tool:'storage_analyzer',title:String(o&&o.title||'Storage check'),state:'running',started:new Date().toISOString(),finished:null,unit:'files'};
    if(o&&typeof o.cancel==='function') run.cancel=o.cancel; stoCount(run,o);
    RUNS.unshift(run); RUNS.splice(50);
    return {update(p){ stoCount(run,p); },finish(f){ run.state=f&&f.state==='complete'?'done':String(f&&f.state||'done'); if(run.state==='failed') run.error=String(f&&f.summary||''); if(run.state==='done') run.output=String(f&&f.summary||''); run.finished=new Date().toISOString(); delete run.cancel; }}; }};

  /* ══ Storage analyser & cleaner ══ */
  // The bar's status line: 1.0.190's footer text, until its flows set a message (officekitStorageSetStatus).
  const SL={text:'',tone:''};
  const STO={group:null,openedFor:-1,paid:false};
  S.hooks.render=()=>paint('storage');
  S.hooks.status=(text,error)=>{ if(SS.moving) return; SL.text=text||''; SL.tone=error?'bad':''; if(onPage('storage')) setLine(SL.text,SL.tone); };
  S.hooks.tick=()=>{ const n=$('#sto-elapsed'); if(n&&onPage('storage')) n.textContent=S.earlyText(); };

  // 1.0.190 officekitStorageOpen, without its page mount: the group to show, the badge, then the last check or a new one.
  function stoOpen(group,t){
    SS.focusGroup=group; if(group) SS.expanded.add(group);
    const paid=canRun(t);
    if(paid&&desk()) S.native()('storage_auto_badge_clear').catch(()=>{});
    if(SS.view==='loading'&&SS.loading) return;
    if(SS.view==='checking'||SS.busy){ paint('storage'); return; }
    if(SS.report&&['results','done'].includes(SS.view)){ paint('storage'); S.focus(); return; }
    if(paid) S.load(); else lockedLoad();
  }
  // A locked Mac reads the free last check only: no settings, no new check, no running check's progress (all paid).
  async function lockedLoad(){
    SS.view='loading'; SS.loading=true; paint('storage');
    try{ const scan=S.validateScan(await S.request('/api/storage-scans/latest'));
      if(['queued','running'].includes(scan.state)){ SS.view='message'; SS.message=''; } else S.showResult(scan); }
    catch(e){ SS.view='message'; SS.message=e&&e.status===404?'':(e&&e.message)||'The last check could not be loaded.'; }
    finally{ SS.loading=false; paint('storage'); }
  }
  function stoPrimary(){
    const items=S.selected(); if(!items.length) return;
    const copy=S.confirmCopy(items);
    if(!copy){ S.move(); return; }
    // The sheet runs exactly what it names, even if the finished check changes the selection while it is open.
    SS.confirmed={scanId:SS.scan,ids:items.map(i=>i.id)};
    sheet(`<h2>${esc(copy.title)}</h2>${copy.lines.map(l=>`<p class="sub">${esc(l)}</p>`).join('')}<div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>${esc(copy.warning)}</span></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" data-work id="sto-go">${esc(copy.confirm)}</button></div>`);
    $('#sto-go').onclick=()=>{ closeSheet(); S.move(SS.confirmed); };
  }
  function stoEmptyAsk(){
    const d=SS.done; if(!d) return;
    sheet(`<h2>Empty the Trash?</h2><p class="sub">This permanently deletes everything in the Trash, including the ${esc(S.bytes(d.trashBytes))} moved just now.</p><div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>This can’t be undone.</span></div><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" data-work id="sto-et">Empty Trash</button></div>`);
    $('#sto-et').onclick=()=>{ closeSheet(); S.emptyTrash(); };
  }
  // 1.0.190 officekitStorageFooter: the one button and the status line follow the selection.
  function stoFooter(t){
    if(SS.moving) return [{l:SS.work.stopping?'Stopping…':'Cancel',dis:SS.work.stopping,fn:()=>S.stopMove()}];
    if(SS.view==='done'){ const d=SS.done; SL.text=d&&!d.emptied&&d.trashBytes?`The Trash still holds ${S.bytes(d.trashBytes)}`:''; SL.tone='';
      return d&&!d.emptied&&d.trashBytes&&desk()?[{l:'Empty Trash…',p:1,dis:SS.busy,fn:()=>ask(t,stoEmptyAsk)}]:[]; }
    const items=S.selected(), bytes=S.sum(items);
    const btn={l:S.actionLabel(items),p:1,dis:!desk()||!S.canClean(items),fn:()=>ask(t,stoPrimary)};
    const perm=S.sum(items.filter(S.isPermanent)), trash=bytes-perm, groups=new Set(items.map(i=>i.group)).size;
    SL.text=!items.length?'Nothing selected':perm&&trash?`${S.bytes(perm)} deleted at once · ${S.bytes(trash)} goes to the Trash`:SS.expanded.size?`${S.bytes(bytes)} selected`:`${S.count(groups,'group')} selected`; SL.tone='';
    return [btn];
  }
  const stoMeta=()=>{
    const view=SS.view, early=view==='checking'&&!!SS.early, link=desk()&&view!=='loading'&&!SS.moving;
    let text; if(view==='checking') text=early?'Checking the rest of the disk… · ':'Checking… · ';
    else if(view==='done') text=''; else { const c=SS.status&&SS.status.checkedAt; text=c?`Checked ${SS.folderName?`${SS.folderName} `:''}${S.ago(Date.now()/1000-c)} · `:''; }
    const mapReady=view==='results'&&!!(SS.report&&SS.report.tree&&SS.report.tree.length); if(!mapReady&&view!=='done') SS.mode='clean';
    return `<div class="mf-headrow"><span class="muted" style="font-size:13px" id="storage-meta">${esc(text)}${link?`<a class="link" data-sto="${view==='checking'?'stop':'check'}" id="storage-check-now">${view==='checking'?'Stop':view==='done'?'Check again':'Check now'}</a>`:''}</span>${mapReady?`<div class="seg" style="margin-left:auto" role="group" aria-label="View">${[['clean','Clean up'],['map','Space map']].map(([m,l])=>`<button aria-pressed="${m===SS.mode}" data-stomode="${m}" id="storage-mode-${m}">${l}</button>`).join('')}</div>`:''}</div>`;
  };
  function stoDisk(report,totals,deletes){
    const vol=report.volumes[0];
    const head=`<div style="margin-top:${vol?14:0}px" id="storage-headline"><span style="font:600 30px var(--display);letter-spacing:-.02em">${esc(S.bytes(totals.safe||totals.yours))}</span> <span class="muted">${!totals.safe&&totals.yours>0?'of your files may be ready to go. Check them first.':(deletes?'can be freed right now':'can be freed safely')+(totals.yours>0?`, and <b>${esc(S.bytes(totals.yours))}</b> more in your files once you’ve checked them.`:'.')}</span><div class="faint" style="font-size:13px">${deletes?'Safe caches are deleted, so the space comes back at once; apps rebuild them. Your files go to the Trash.':totals.safe?'Hatched in the bar above. Nothing is removed until you confirm.':'Nothing is removed until you confirm.'}</div></div>`;
    if(!vol) return `<div class="card">${head}</div>`;
    const low=vol.availableBytes*10<vol.capacityBytes||vol.availableBytes<20e9, sizes=new Map(vol.categories.map(i=>[i.id,i.sizeBytes]));
    const value=id=>id==='system'?(sizes.get('system')||0)+(sizes.get('unclassified')||0):sizes.get(id)||0;
    const shown=S.legend.filter(([id])=>value(id));
    return `<div class="card" id="storage-disk"><div style="display:flex;align-items:baseline;gap:10px"><b style="font-weight:600">${esc(S.volumeName(vol))}</b><span class="muted" style="font-size:13px">${esc(S.bytes(vol.usedBytes))} of ${esc(S.bytes(vol.capacityBytes))} used</span><span style="margin-left:auto;font-size:13px${low?';color:var(--bad)':''}">${esc(S.bytes(vol.availableBytes))} free</span></div>
      <div class="bar" style="height:12px" role="img" aria-label="${esc(`${S.legend.map(([id,n])=>`${n} ${S.bytes(value(id))}`).join('; ')}; ${S.bytes(vol.availableBytes)} free`)}">${shown.map(([id,n])=>`<i title="${esc(`${n} · ${S.bytes(value(id))}`)}" style="width:${(value(id)/Math.max(1,vol.capacityBytes)*100).toFixed(2)}%;background:${CAT[id]}${totals.safe>0&&['developer','caches'].includes(id)?HATCH:''}"></i>`).join('')}</div>
      <div class="legend">${shown.map(([id,n])=>`<span><i style="background:${CAT[id]}"></i>${esc(`${n} ${S.bytes(value(id))}`)}</span>`).join('')}</div>${head}</div>`;
  }
  // One review row inside a group: a project, an app, a package manager (1.0.190 officekitStorageUnitRows).
  function stoUnits(g){
    const all=SS.showAll.has(g.id), shown=all?g.units:g.units.slice(0,3), now=Date.now()/1000, tool=g.items.some(i=>i.method==='tool');
    let h=shown.map((u,k)=>{ const elig=u.items.some(i=>i.eligible), toolUnit=u.items.every(i=>i.method==='tool'&&!S.isSimulator(i));
      const detail=toolUnit?`${S.toolName(u.label)} clears its own cache; this can’t be put back`:S.unitDetail(g,u,elig,now), first=u.items.find(i=>i.method!=='tool');
      return `<div class="mf-unit">${cb(`u:${g.id}:${k}`,S.checkState(u.items),u.label,SS.moving)}<span class="mono" title="${esc(u.label)}">${esc(toolUnit?`${S.toolName(u.label)} cache`:u.label)}</span><span class="faint">${esc(detail)}</span><span class="v">${esc(toolUnit?'Not measured':S.bytes(u.size))}</span>${first&&desk()?`<button class="row-act" data-storeveal="${esc(first.id)}">Show in Finder</button>`:''}</div>`; }).join('');
    if(!all&&g.units.length>shown.length){ const rest=g.units.slice(shown.length), items=rest.flatMap(u=>u.items);
      h+=`<div class="mf-unit">${cb(`r:${g.id}`,S.checkState(items),`${rest.length} more`,SS.moving)}<span>${esc(S.count(rest.length,'more item','more items'))}</span><span class="faint">${esc(S.names(rest))}</span><span class="v">${esc(S.bytes(S.sum(items)))}</span><a class="link" data-stoall="${g.id}">Show all</a></div>`; }
    const own=S.groupHint(g.id), folders=g.items.some(i=>i.method==='delete');
    return `<div class="mf-xp">${h}<p class="faint mf-hint">${esc(own||(folders?'Each folder is emptied for good. Files an app has open or changed in the last 24 hours are kept.':tool?'Things used in the last 7 days are unticked, because they’d only be rebuilt straight away. Package tool caches are cleared for good, so they are never ticked for you.':'Things used in the last 7 days are unticked, because they’d only be rebuilt straight away.'))}</p></div>`;
  }
  // Duplicate files: the keep rule, each set with its kept copy (1.0.190 officekitStorageDuplicateRows).
  function stoDuplicates(g){
    const keepers=S.keepers(SS.report,'duplicates');
    const folders=[...new Set(g.items.map(i=>S.folderOf(i.path).split('/').slice(0,2).join('/')).filter(f=>f.length>2))].slice(0,6);
    const value=SS.keepRule==='folder'?`folder:${SS.keepFolderLabel||''}`:SS.keepRule;
    const opts=[['oldest','Oldest copy'],['newest','Newest copy'],...folders.map(f=>[`folder:${f}`,`Copy in ${f}`])].map(([k,l])=>`<option value="${esc(k)}" ${k===value?'selected':''}>${esc(l)}</option>`).join('');
    const all=SS.showAll.has('duplicates'), units=all?g.units:g.units.slice(0,3);
    let h=`<div class="mf-xph"><b>${esc(`${S.count(g.units.length,'set')} · ${S.bytes(g.size)}`)}</b><label class="faint" for="storage-keep-rule">Keep</label><div class="input sel mf-inl"><select id="storage-keep-rule" data-stokeep>${opts}</select></div></div>`;
    for(const u of units){ const chosen=u.items.filter(i=>SS.selected.has(i.id)).length, cs=S.checkState(u.items);
      h+=`<div class="checkrow" role="checkbox" tabindex="0" aria-checked="${cs.mixed?'mixed':cs.checked}" ${cs.disabled||SS.moving?'aria-disabled="true"':''} data-stocb="s:${esc(u.key)}" aria-label="${esc(u.label)}">${ck(cs)}<span class="t"><b style="font-weight:500">${esc(u.label)}</b><span>${esc(`${S.count(u.items.length,'copy','copies')} · ${chosen} extra selected`)}</span></span><span class="v">${esc(S.bytes(u.size))}</span></div>`;
      for(const i of u.items.slice().sort((a,b)=>S.created(a)-S.created(b))){ const kept=keepers.get(i.setId)===i.id, date=new Date(S.created(i)*1000).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'});
        h+=`<div class="mf-unit">${kept?'<span class="chip-ok">KEEP</span>':cb(`i:${i.id}`,{checked:SS.selected.has(i.id),disabled:!i.eligible},i.path,SS.moving)}<span class="mono" title="${esc(S.folderOf(i.path))}">${esc(S.folderOf(i.path))}</span><span class="faint">${esc(kept?`Kept · ${date}`:i.eligible?date:`${date} · changed in the last 7 days, kept`)}</span><span class="v">${esc(S.bytes(i.sizeBytes))}</span>${kept?'':`<button class="row-act" data-stokeepthis="${esc(i.id)}">Keep this</button>`}${desk()?`<button class="row-act" data-storeveal="${esc(i.id)}">Show</button>`:''}</div>`; } }
    if(!all&&g.units.length>units.length) h+=`<div class="mf-unit"><span>${esc(S.count(g.units.length-units.length,'more set','more sets'))}</span><span class="faint"></span><span class="v">${esc(S.bytes(S.sum(g.units.slice(units.length).map(u=>({sizeBytes:u.size})))))}</span><a class="link" data-stoall="duplicates">Show all</a></div>`;
    return `<div class="mf-xp">${h}<p class="faint mf-hint">Every copy is exactly the same inside; the names may differ. One copy of each set is always kept; choose “Keep this” to keep another one instead.</p></div>`;
  }
  // Similar photos: one set at a time; opening a set ticks all but the sharpest (1.0.190 officekitStorageSimilarRows).
  function stoSimilar(g){
    const units=g.units; if(!units.length) return '';
    const index=Math.min(SS.similarIndex,units.length-1), unit=units[index], keepers=S.keepers(SS.report,'similar');
    if(!SS.seenSets.has(unit.key)){ SS.seenSets.add(unit.key); S.setSelection(unit.items,true); }
    const photos=unit.items.map(i=>{ const kept=keepers.get(i.setId)===i.id, on=SS.selected.has(i.id);
      return `<button data-stoph="${esc(i.id)}" aria-pressed="${on}" class="${on?'on':''}" title="${esc(kept?'Sharpest · keep':i.name)}" aria-label="${esc(`${i.name}${kept?', best, kept':on?', selected to move to Trash':''}`)}" style="padding:0;overflow:hidden;background:var(--raised)"><img alt="" data-stothumb="${esc(i.id)}" style="width:100%;height:100%;object-fit:cover;display:block">${kept?'<span class="chip-ok">BEST</span>':''}${on?'<span class="chip-n">Trash</span>':''}</button>`; }).join('');
    const picked=unit.items.filter(i=>SS.selected.has(i.id)).length, rest=units.filter(u=>!SS.seenSets.has(u.key));
    return `<div class="mf-xp"><div class="mf-xph"><b>${esc(`Set ${index+1} of ${units.length} · ${S.count(unit.items.length,'photo')}`)}</b>${index>0?'<a class="link" data-stosim="-1" id="storage-similar-previous">‹ Previous</a>':''}${index<units.length-1?'<a class="link" data-stosim="1" id="storage-similar-next">Next ›</a>':''}</div><div class="mf-photos" id="storage-similar-set">${photos}</div>
      <p class="faint mf-hint">We suggest keeping the sharpest one and removing ${picked}. Click a photo to keep it or remove it.</p>${rest.length?`<p class="faint mf-hint">${esc(`${S.count(rest.length,'more set','more sets')} · not reviewed yet · ${S.bytes(S.sum(rest.map(u=>({sizeBytes:u.size}))))}`)}${index<units.length-1?' · <a class="link" data-stosim="1">Next set</a>':''}</p>`:''}</div>`;
  }
  function stoGroup(g){
    const open=SS.expanded.has(g.id);
    // Rows can tick items as they open (a Similar photos set), so the expansion is drawn before the row's own state.
    const body=open?(g.id==='duplicates'?stoDuplicates(g):g.id==='similar'?stoSimilar(g):stoUnits(g)):'';
    const now=S.checkState(g.items), mine=g.items.filter(i=>SS.selected.has(i.id));
    const sub=open&&g.section==='safe'&&mine.length?`${S.count(new Set(mine.map(i=>i.unit)).size,'item')} of ${g.units.length} selected`:g.sub;
    // Files changed in the last 7 days, and caches used today, are never offered: say so instead of a bare "0 B".
    const tooNew=['yours','safe'].includes(g.section)&&!g.items.some(i=>i.eligible), why=g.section==='yours'?'changed in the last 7 days, so all are kept for now':'used today, so kept for now';
    const warn=S.warnings(mine).map(w=>`<span class="mf-warnline" id="storage-warning-${esc(w.group)}" role="note">${esc(w.text)}</span>`).join('');
    return `<div class="checkrow" id="storage-group-${esc(g.id)}" ${rowBox(now,now.disabled||SS.moving)} data-stog="${esc(g.id)}" aria-label="${esc(g.label)}">${ck(now)}<span class="sev" style="background:${CAT[g.color]||CAT.other}"></span><span class="t"><b style="font-weight:500">${esc(g.label)}</b><span>${esc(tooNew?`${sub} · ${why}`:sub)}</span>${warn}</span><span class="v">${esc(tooNew?'Kept':S.bytes(g.size))}</span><button class="row-act" data-storev="${esc(g.id)}" id="storage-review-${esc(g.id)}">${open?'Hide':'Review'}</button></div>${open?`<div class="xp">${body}</div>`:''}`;
  }
  function stoSection(groups,section,title,deletes,hint){
    const list=groups.filter(g=>g.section===section); if(!list.length) return '';
    const rows=list.map(stoGroup).join('');
    return `<div class="scard" style="max-width:none" id="storage-sec-${section}"><h2 style="display:flex;gap:8px;flex-wrap:wrap">${title}<span class="faint" style="font-weight:400">${esc(hint||S.sectionHint(section,groups,deletes))}</span></h2>${rows}</div>`;
  }
  function stoResults(){
    const report=SS.report; if(!report) return '';
    const groups=S.groups(report), totals=S.totals(report,groups), deletes=report.candidates.some(i=>i.method==='delete');
    let h=stoDisk(report,totals,deletes)+'<div style="margin-top:12px">';
    h+=stoSection(groups,'safe','Safe',deletes)+stoSection(groups,'devices','Developer devices',deletes)+stoSection(groups,'yours','Your files',deletes);
    const sys=report.systemData||[];
    if(sys.length){ const open=SS.expanded.has('system-data'), total=sys.reduce((a,i)=>a+(i.sizeBytes||0),0);
      h+=`<div class="scard" style="max-width:none" id="storage-system-data"><h2>Other system data <span class="faint" style="font-weight:400">${esc(`About ${S.bytes(total)} · macOS manages this, it can’t be cleaned here`)}</span></h2>${open?sys.map(i=>`<div class="srow" id="storage-system-${esc(i.id)}"><span class="t"><b>${esc(i.label)}</b><span>${esc(i.note)}</span></span><span class="faint" style="font-size:12.5px">${esc(S.systemLabel(i))}</span></div>`).join(''):''}<div class="srow"><span class="t"><span>${esc(open?S.count(sys.length,'item'):S.systemSummary(sys))}</span></span><button class="row-act" data-stosys id="storage-system-toggle">${open?'Hide':'Show'}</button></div></div>`; }
    h+=stoSection(groups,'leftovers','Leftovers',deletes)+'</div>';
    if(!groups.length) h+='<div class="card"><b>Nothing to clean up was found. Your caches, downloads and files look tidy.</b></div>';
    if(desk()) h+='<p class="faint mf-hint">Want to check one folder only, such as an external drive? <a class="link" data-stofolder id="storage-choose-folder">Choose a folder…</a></p>';
    if(report.coverage.some(i=>i.state==='inaccessible'||i.inaccessibleCount)&&report.mutationSupported&&desk()) h+='<p class="faint mf-hint" id="storage-left-out">Private folders, such as your Photos and Music libraries, may be left out. <a class="link" data-stoaccess id="storage-access">Allow full access to count them too…</a></p>';
    return h;
  }
  function stoEarly(){
    const groups=S.groups(SS.report);
    return `<div class="card" id="storage-early"><span style="font:600 30px var(--display);letter-spacing:-.02em">${esc(S.bytes(S.totals(SS.report,groups).safe))}</span> <span class="muted">of caches can be freed right now.</span>${SS.early.freedBytes?`<div class="mf-good" style="font-size:13px">✓ ${esc(S.bytes(SS.early.freedBytes))} freed so far.</div>`:''}<div class="faint" style="font-size:13px" id="sto-elapsed">${esc(S.earlyText())}</div></div>
      <div style="margin-top:12px">${stoSection(groups,'safe','Safe',true,'Deleted now · rebuilt automatically when needed')}<div class="scard" style="max-width:none"><h2>Your files <span class="faint" style="font-weight:400">Appear when the check finishes</span></h2></div></div>`;
  }
  // While a cleanup runs the page is that cleanup: what goes now, each group's own count and size, and nothing to tick.
  function stoWork(){
    const w=SS.work, trash=!w.items.some(S.isPermanent), item=w.byId.get(w.currentId), name=item&&(item.unit||item.name);
    const group=item&&S.copy[item.group].label;
    return {key:st.spec.id,since:w.startedAt,pct:w.percent,count:`${w.done.toLocaleString()} of ${w.total.toLocaleString()}`,
      title:w.stopping?'Stopping after this file…':w.phase==='checking'&&!w.done?'Checking which files are in use…':group?`${S.isPermanent(item)?'Deleting':'Moving'} ${group}`:trash?'Moving to the Trash…':'Cleaning up…',
      step:name&&name!==group?name:'',big:{value:w.freed,text:S.bytes,label:trash?'moved so far':'freed so far'},
      rows:S.workGroups(w).map(g=>({id:g.id,label:S.copy[g.id].label,state:g.state,value:g.state==='wait'?S.bytes(g.bytes):g.state==='kept'?'Kept':S.bytes(g.freed),
        sub:g.state==='wait'?'Waiting':g.state==='run'?`${g.done.toLocaleString()} of ${S.count(g.total,'item')}`:g.cleaned<g.total?`${(g.total-g.cleaned).toLocaleString()} of ${S.count(g.total,'item')} left: in use, changed or empty`:S.count(g.total,'item')}))};
  }
  S.hooks.progress=()=>{ if(!SS.moving||!onPage('storage')) return; const n=$('#storage-working .wkv'); if(!n){ paint('storage'); return; } workViewSet(n,stoWork()); if(SS.work.stopping) ownBar('',stoFooter()); };
  function stoChecking(){
    const scan=SS.status;
    const rows=(scan&&scan.groups||[]).slice().sort((a,b)=>b.sizeBytes-a.sizeBytes).map(g=>`<div class="srow"><span class="sev" style="background:${CAT[S.copy[g.id].color]||CAT.other}"></span><span class="t"><b>${esc(S.copy[g.id].label)}</b></span><span class="faint" style="font-size:12.5px">${esc(S.bytes(g.sizeBytes))}</span></div>`).join('');
    return `${workCard({key:st.spec.id,since:scan&&scan.startedAt*1000,title:'Checking this Mac',step:'Usually about 2 min'})}<div><p class="faint mf-hint">${esc(`Found so far: ${S.bytes(S.foundSafe(scan))} that can be freed safely. You can leave this page; OfficeKit keeps checking and shows the result here.`)}</p></div>${rows?`<div class="scard" style="max-width:none;margin-top:12px">${rows}</div>`:''}`;
  }
  function stoDone(){
    const d=SS.done; if(!d) return '';
    const {ok,title}=S.doneTitle(d);
    const text=!ok?'Everything is still where it was.':d.emptied?`${S.bytes(d.trashBytes)} is free again.`
      :d.freedBytes?`${d.freeBefore===null?`${S.count(d.count,'item')} cleaned up.`:S.bytes(d.freeBefore)===S.bytes(d.freeBefore+d.freedBytes)?`${S.count(d.count,'item')} cleaned up.`:`Free space ${S.bytes(d.freeBefore)} → ${S.bytes(d.freeBefore+d.freedBytes)}.`}${d.trashBytes?` ${S.bytes(d.trashBytes)} of your files are in the Trash.`:''}`
      :d.trashBytes?`${S.count(d.count,'item')} from ${S.count(d.groups.size,'group')}. Nothing was deleted, so you can still put any of them back.`:`${S.count(d.count,'item')} cleaned up.`;
    const note=!d.emptied&&d.trashBytes&&!d.freedBytes?`<p class="muted" style="font-size:13px;margin-bottom:8px"><b style="color:var(--ink);font-weight:600">The space comes back when the Trash is emptied.</b>${d.freeBefore!==null&&S.bytes(d.freeBefore)!==S.bytes(d.freeBefore+d.trashBytes)?esc(` Free space now: ${S.bytes(d.freeBefore)} → ${S.bytes(d.freeBefore+d.trashBytes)} after emptying.`):''}</p>`:'';
    const rows=[...d.groups].map(([g,e])=>`<div class="li"><b>${esc(S.copy[g].label)}</b><span>${esc(`${S.doneRowText(e,g)} · ${e.tool&&!e.bytes?'Cleared':S.bytes(e.bytes)}`)}</span></div>`).join('');
    const warn=x=>`<div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>${esc(x)}</span></div>`;
    return `<div class="rcard rise" id="storage-done" role="status"><div class="rhead">${ok?`<span class="ok">${ico('check')}</span>`:`<span class="warn">${ico('info')}</span>`}<div><b>${esc(title)}</b><div class="m">${esc(text)}</div></div></div><div class="rbody">${note}${rows?`<div class="rlist">${rows}</div>`:''}
      ${d.skipped?warn(`${S.count(d.skipped,'item was','items were')} left where ${d.skipped===1?'it was':'they were'}.`)+`<div class="rlist wk-why" id="storage-stayed">${d.stayed.map(i=>`<div class="li"><b>${esc(i.name)}</b><span>${esc(i.message)}</span></div>`).join('')}${d.skipped>d.stayed.length?`<div class="li"><b>${esc(`${d.skipped-d.stayed.length} more`)}</b><span></span></div>`:''}</div>`:''}${d.stopped?`<p class="muted wk-kept">${esc(`Kept, because you stopped before ${d.stopped===1?'it':'them'}`)}</p><div class="rlist" id="storage-kept">${[...d.keptGroups].map(([g,e])=>`<div class="li"><b>${esc(S.copy[g].label)}</b><span>${esc(`${S.count(e.count,'item')} · ${S.bytes(e.bytes)}`)}</span></div>`).join('')}</div>`:''}${d.error?warn(d.error):''}
      ${!d.emptied&&d.moved?`<p class="muted" style="margin-top:10px;font-size:13px" id="storage-restore">${restoreLink()}</p>${disclosure()}`:''}</div></div>`;
  }
  const mapDetail=(node,index)=>`<div class="mf-detail" id="storage-map-detail"><b>${esc(node.name)}</b><span class="faint">${esc(S.mapLabel(node))}</span>${node.path&&desk()?`<button class="row-act" data-stomapreveal="${esc(index===null?'':String(index))}" id="storage-map-reveal">Show in Finder</button>`:''}${index!==null&&node.children&&node.children.length?`<button class="row-act" data-stomapopen="${index}" id="storage-map-open">Open</button>`:''}</div>`;
  function stoMap(){
    const trail=S.mapTrail(); if(!trail.length) return '<p class="faint mf-empty">The Space map appears after the next check.</p>';
    const folder=trail[trail.length-1], kids=folder.children.map((n,i)=>[n,i]).filter(([n])=>n.sizeBytes>0);
    const crumbs=trail.map((n,d)=>d<trail.length-1?`<a class="link" data-stoup="${d}">${esc(S.mapName(n,d===0))}</a>`:`<b aria-current="location">${esc(S.mapName(n,d===0))}</b>`).join(' › ');
    const blocks=kids.map(([n,i])=>`<button data-stoblk="${i}" style="flex:${(n.sizeBytes/Math.max(1,folder.sizeBytes)*100).toFixed(3)} 1 0;background:${CAT[n.category]||CAT.other}${n.cleanableBytes?HATCH:''}" aria-label="${esc(`${n.name}, ${S.mapLabel(n)}${n.children.length?', press Enter to open':''}`)}">${esc(n.name)}<span>${esc(S.bytes(n.sizeBytes))}${n.cleanableBytes?esc(` · −${S.bytes(n.cleanableBytes)}`):''}</span></button>`).join('');
    const focused=SS.mapFocus!==null?folder.children[SS.mapFocus]:null;
    return `<nav class="mf-crumbs" aria-label="Folder path">${crumbs} <span class="faint">${esc(` · ${S.bytes(folder.sizeBytes)} · hatched = can be freed`)}</span></nav>${kids.length?`<div class="mf-map" id="storage-map" role="group" aria-label="${esc(`Folders in ${S.mapName(folder,trail.length===1)}`)}">${blocks}</div>`:'<p class="faint mf-empty">Nothing larger to show inside this folder.</p>'}
      ${mapDetail(focused||folder,focused?SS.mapFocus:null)}<p class="faint mf-hint">Click a block to open it, the path to go back. Up to 12 folders per level, the rest grouped as “N more”. Sizes come from the last check.</p>`;
  }
  const mapGo=depth=>{ SS.mapPath=SS.mapPath.slice(0,Math.max(0,depth)); SS.mapFocus=null; paint('storage'); const b=$('#storage-map [data-stoblk]'); b&&b.focus(); };
  const mapOpen=index=>{ const trail=S.mapTrail(), node=trail[trail.length-1]&&trail[trail.length-1].children[index]; if(!node||!node.children||!node.children.length) return;
    SS.mapPath=[...SS.mapPath.slice(0,trail.length-1),index]; SS.mapFocus=null; paint('storage'); const b=$('#storage-map [data-stoblk]'); b&&b.focus(); };
  const mapShow=index=>{ const trail=S.mapTrail(), node=trail[trail.length-1].children[index], d=$('#storage-map-detail'); if(!node||!d) return; SS.mapFocus=index; d.outerHTML=mapDetail(node,index); };
  // Groups and units as the click handler finds them: the same lists the page drew.
  function stoItems(key){
    const groups=S.groups(SS.report), [kind,a,b]=key.split(':'), g=groups.find(x=>x.id===a);
    if(kind==='u') return g&&g.units[+b]?g.units[+b].items:[];
    if(kind==='r') return g?g.units.slice(3).flatMap(u=>u.items):[];
    if(kind==='s'){ const dup=groups.find(x=>x.id==='duplicates'), u=dup&&dup.units.find(x=>x.key===key.slice(2)); return u?u.items:[]; }
    return [];
  }

  BESPOKE.storage=(spec,v,t)=>{
    if(STO.openedFor!==st.openSeq){ STO.openedFor=st.openSeq; STO.paid=canRun(t); SL.text=''; SL.tone=''; stoDraw(v,t); stoOpen(STO.group,t); return; }
    if(!STO.paid&&canRun(t)){ STO.paid=true; stoDraw(v,t); stoOpen(null,t); return; }
    stoDraw(v,t);
  };
  function stoDraw(v,t){
    const view=SS.view, early=view==='checking'&&!!SS.early, lock=lockLine(t);
    let body, bar=null;
    if(SS.moving&&SS.work){ const n=$('#storage-working .wkv',v); if(n){ workViewSet(n,stoWork()); return; } body=`<div id="storage-working">${workView(stoWork())}</div>`; bar=true; }
    else if(view==='loading'||view==='idle'&&!SS.report) body=workCard({key:st.spec.id,title:'Opening the last check…'});
    else if(view==='message') body=SS.message?`<div class="card"><b>${esc(SS.message)}</b></div>`:'';
    else if(early){ body=stoEarly(); bar=true; }
    else if(view==='checking') body=stoChecking();
    else if(view==='done'){ body=stoDone(); bar=true; }
    else if(SS.mode==='map'){ body=stoMap(); bar=true; }
    else { body=stoResults(); bar=true; }
    const btns=bar?stoFooter(t):[];
    v.innerHTML=`<div class="tool" style="max-width:${view==='done'||SS.moving?'820px':'none'}">${SS.moving?'':stoMeta()}${lock}${body}</div>`;
    hydrate(v);
    if(SS.moving) ownBar('You can leave this page; it keeps going.',btns);
    else if(bar&&(SL.text||btns.length)) ownBar(esc(SL.text),btns,SL.tone); else if(bar) noBar(); else if(view==='loading') noBar(); else ownBar('',[]);
    if(canRun(t)) for(const img of v.querySelectorAll('img[data-stothumb]')) S.thumbnail(img,img.dataset.stothumb);
    keys(v);
    const k0=v.onkeydown;
    v.onkeydown=e=>{ if(SS.mode==='map'&&e.key==='Backspace'&&e.target.closest&&e.target.closest('#storage-map')){ const trail=S.mapTrail(); if(trail.length>1){ e.preventDefault(); mapGo(trail.length-2); } return; } k0(e); };
    v.onmouseover=v.onfocusin=e=>{ const b=e.target.closest&&e.target.closest('#storage-map [data-stoblk]'); if(b&&SS.mapFocus!==+b.dataset.stoblk) mapShow(+b.dataset.stoblk); };
    v.onchange=e=>{ if(!e.target.matches('[data-stokeep]')) return;
      const value=e.target.value, g=S.groups(SS.report).find(x=>x.id==='duplicates'); SS.keepOverride=new Map();
      if(value.startsWith('folder:')){ SS.keepRule='folder'; SS.keepFolderLabel=value.slice(7); SS.keepFolder=value.slice(7).replace(/^~/,((g&&g.items[0].path.match(/^\/Users\/[^/]+/))||['~'])[0]); }
      else { SS.keepRule=value; SS.keepFolder=''; }
      S.dropKept('duplicates'); paint('storage'); };
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-sto]'))){ if(el.dataset.sto==='stop') ask(t,()=>S.stop()); else ask(t,()=>S.check(false)); return; }
      if(q('[data-stofolder]')){ ask(t,()=>S.check(true)); return; }
      if(q('[data-stoaccess]')){ ask(t,()=>S.native()('storage_permissions_open').catch(()=>{})); return; }
      if((el=q('[data-stomode]'))){ if(SS.mode!==el.dataset.stomode){ SS.mode=el.dataset.stomode; SS.mapFocus=null; paint('storage'); } return; }
      if((el=q('[data-storev]'))){ const id=el.dataset.storev; if(SS.expanded.has(id)) SS.expanded.delete(id); else SS.expanded.add(id); paint('storage'); return; }
      if((el=q('[data-storeveal]'))){ const id=el.dataset.storeveal; ask(t,()=>S.reveal(id)); return; }
      if((el=q('[data-stoall]'))){ SS.showAll.add(el.dataset.stoall); paint('storage'); return; }
      if((el=q('[data-stokeepthis]'))){ const i=(SS.report.candidates||[]).find(x=>x.id===el.dataset.stokeepthis); if(i){ SS.keepOverride.set(i.setId,i.id); SS.selected.delete(i.id); paint('storage'); } return; }
      if((el=q('[data-stosim]'))){ SS.similarIndex=Math.max(0,Math.min(SS.similarIndex,(S.groups(SS.report).find(x=>x.id==='similar')||{units:[]}).units.length-1)+ +el.dataset.stosim); paint('storage'); return; }
      if((el=q('[data-stoph]'))){ if(SS.moving) return; const keep=S.keepers(SS.report,'similar'), i=(SS.report.candidates||[]).find(x=>x.id===el.dataset.stoph);
        if(!i||keep.get(i.setId)===i.id||!i.eligible) return; if(SS.selected.has(i.id)) SS.selected.delete(i.id); else SS.selected.add(i.id); paint('storage'); return; }
      if(q('[data-stosys]')){ if(SS.expanded.has('system-data')) SS.expanded.delete('system-data'); else SS.expanded.add('system-data'); paint('storage'); return; }
      if((el=q('[data-stoup]'))){ mapGo(+el.dataset.stoup); return; }
      if((el=q('[data-stomapopen]'))){ mapOpen(+el.dataset.stomapopen); return; }
      if((el=q('[data-stomapreveal]'))){ const trail=S.mapTrail(), folder=trail[trail.length-1], node=el.dataset.stomapreveal===''?folder:folder.children[+el.dataset.stomapreveal]; if(node&&node.path){ const p=node.path; ask(t,()=>S.revealFolder(p)); } return; }
      if((el=q('[data-stoblk]'))){ const i=+el.dataset.stoblk, trail=S.mapTrail(), node=trail[trail.length-1].children[i]; if(node&&node.children.length) mapOpen(i); else mapShow(i); return; }
      if((el=q('[data-stocb]'))){ if(SS.moving||el.getAttribute('aria-disabled')==='true') return; const key=el.dataset.stocb;
        if(key.startsWith('i:')){ const id=key.slice(2); if(SS.selected.has(id)) SS.selected.delete(id); else SS.selected.add(id); }
        else { const items=stoItems(key); S.setSelection(items,!S.checkState(items).checked); }
        paint('storage'); return; }
      if((el=q('[data-stog]'))){ if(SS.moving||el.dataset.off) return; const g=S.groups(SS.report).find(x=>x.id===el.dataset.stog); if(!g) return;
        const on=!S.checkState(g.items).checked; S.setSelection(g.items,on);
        if(on&&g.id==='similar') for(const set of S.sets(SS.report,'similar').keys()) SS.seenSets.add(set);
        paint('storage'); }
    };
  }

  /* ══ Applications ══ */
  const AL={text:'',tone:''};
  const APP={openedFor:-1,paid:false,icons:new Map()};
  // Each app's own icon, asked for once; until it comes (or when macOS has none) the row shows its letters.
  function appIcons(apps){
    const paths=apps.map(a=>a.path).filter(p=>!APP.icons.has(p)).slice(0,500); if(!paths.length||!desk()) return;
    for(const p of paths) APP.icons.set(p,null);
    S.native()('application_icons',{paths}).then(list=>{ if(!Array.isArray(list)) return;
      paths.forEach((p,i)=>{ if(/^data:image\/png;base64,/.test(list[i]||'')) APP.icons.set(p,list[i]); }); if(onPage('apps')&&!AS.busy) paint('apps'); }).catch(()=>{});
  }
  A.hooks.render=()=>paint('apps');
  A.hooks.status=(text,error)=>{ if(AS.busy) return; AL.text=text||''; AL.tone=error?'bad':''; if(onPage('apps')) setLine(AL.text,AL.tone); };
  // 1.0.190 officekitApplicationsOpen: a check still running or newer than 25 minutes is shown, else apps are checked again.
  function appsOpen(){
    if(AS.busy||AS.view==='checking'){ paint('apps'); return; }
    const c=AS.status&&AS.status.checkedAt;
    if(AS.report&&c&&Date.now()/1000-c<A.staleSeconds){ paint('apps'); return; }
    A.check();
  }
  const appSub=a=>{ if(a.apple) return 'Part of macOS · can’t be removed'; const used=a.lastUsedAt===null?'Last use unknown':`Last used ${A.ago(Date.now()/1000-a.lastUsedAt)}`;
    return a.uninstaller?`${used} · `:`${used}${a.source==='app-store'?' · App Store':''}${a.removable?'':` · ${a.reason}`}`; };
  function appRows(a){
    const open=AS.expanded.has(a.id), ok=A.selectable(a), cs={checked:AS.selected.has(a.id),disabled:!ok};
    let h=`<div class="checkrow" id="apps-row-${esc(a.id)}" ${rowBox(cs,!ok||AS.busy)} data-app="${esc(a.id)}" aria-label="${esc(a.name)}">${ck(cs)}${APP.icons.get(a.path)?`<img class="app-ic" alt="" width="30" height="30" src="${esc(APP.icons.get(a.path))}">`:`<span class="well" style="width:30px;height:30px;font:600 11px var(--font);color:hsl(${A.hue(a.bundleId)} 42% 46%)">${esc(A.initials(a.name))}</span>`}<span class="t"><b style="font-weight:500">${esc(a.name)}</b><span>${esc(appSub(a))}${a.uninstaller&&!a.apple?'<span class="chip-n" style="display:inline-flex">Use its uninstaller</span>':''}</span></span>`;
    if(a.uninstaller&&!a.apple){ if(desk()) h+=`<button class="row-act" data-appun="${esc(a.id)}" id="apps-uninstaller-${esc(a.id)}">Open uninstaller</button>`; }
    h+=`<span class="v">${a.apple?'—':esc(A.bytes(a.sizeBytes))}</span>`;
    if(!a.uninstaller&&!a.apple) h+=`<button class="row-act" data-apprev="${esc(a.id)}" id="apps-review-${esc(a.id)}">${open?'Hide':'Review'}</button>`;
    h+='</div>';
    if(!open||a.apple) return h;
    const parts=a.path.split('/'), name=parts.pop();
    const left=a.leftovers.length?`<span>Leftovers</span><span class="faint">${esc(`${A.kinds(a.leftovers)} · ${A.count(a.leftovers.length,'item')}`)}</span><span class="v">${esc(A.bytes(a.leftoverBytes))}</span>${desk()?`<button class="row-act" data-appreveal="${esc(a.leftovers[0].id)}">Show in Finder</button>`:''}`
      :`<span>Leftovers</span><span class="faint">None found in your Library</span><span class="v">${esc(A.bytes(0))}</span>`;
    return `${h}<div class="mf-xp"><div class="mf-unit"><span class="mono">${esc(name)}</span><span class="faint">${esc(A.home(parts.join('/')||'/'))}</span><span class="v">${esc(A.bytes(a.appBytes))}</span></div><div class="mf-unit">${left}</div></div>`;
  }
  function orphanRows(r){
    const open=AS.expanded.has('orphans'), chosen=r.orphans.filter(o=>AS.orphans.has(o.id)).length;
    const cs={checked:chosen===r.orphans.length,mixed:chosen>0&&chosen<r.orphans.length}, names=r.orphans.map(o=>A.orphanName(o.bundleId));
    const listed=names.length>3?`${names.slice(0,3).join(', ')} and ${names.length-3} more`:names.join(', ');
    let h=`<div class="checkrow" id="apps-row-orphans" ${rowBox(cs,AS.busy)} data-apporphs aria-label="Leftovers from removed apps">${ck(cs)}<span class="well" style="width:30px;height:30px;font:600 11px var(--font)">?</span><span class="t"><b style="font-weight:500">Leftovers from removed apps</b><span>${esc(`${listed} · app no longer installed`)}</span></span><span class="v">${esc(A.bytes(r.orphanBytes))}</span><button class="row-act" data-apprev="orphans" id="apps-review-orphans">${open?'Hide':'Review'}</button></div>`;
    if(open) h+=`<div class="mf-xp">${r.orphans.map(o=>`<div class="checkrow" role="checkbox" tabindex="0" aria-checked="${AS.orphans.has(o.id)}" ${AS.busy?'aria-disabled="true"':''} data-apporph="${esc(o.id)}" aria-label="${esc(o.bundleId)}">${ck({checked:AS.orphans.has(o.id)})}<span class="t"><span class="mono" style="color:var(--ink)">${esc(o.bundleId)}</span><span>${esc(`${A.kinds(o.items)} · ${A.count(o.items.length,'item')}`)}</span></span><span class="v">${esc(A.bytes(o.sizeBytes))}</span>${desk()&&o.items.length?`<button class="row-act" data-appreveal="${esc(o.id)}">Show in Finder</button>`:''}</div>`).join('')}</div>`;
    return h;
  }
  function appsConfirm(){
    const sel=A.selection(); if(AS.busy||!sel.apps.length&&!sel.orphans.length) return;
    if(sel.apps.length>A.planApps||sel.orphans.length>A.planOrphans){ A.hooks.status(`Choose at most ${A.planApps} apps and ${A.planOrphans} leftover groups at a time.`,true); return; }
    const copy=A.confirmCopy(sel);
    sheet(`<h2>${esc(copy.title)}</h2><p class="sub">${esc(copy.text)}</p><div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-work id="apps-go">Move to Trash</button></div>`);
    $('#apps-go').onclick=()=>{ closeSheet(); A.move(); };
  }
  function appsWork(){
    const w=AS.work, {apps,orphans}=w.selection, now=[...apps,...orphans].find(x=>x.id===w.currentId);
    const row=(x,label,ids)=>{ const own=ids.map(id=>w.results.get(id)).filter(Boolean), first=own[0], kept=first&&first.status!=='moved';
      const state=kept?'kept':x.id===w.currentId?'run':own.length===ids.length?'done':first?'run':'wait';
      return {id:x.id,label,state,sub:kept?'Stayed where it is':state==='done'?'In the Trash':state==='run'?'Moving…':'Waiting',value:kept?'':A.bytes(state==='wait'?x.sizeBytes:own.reduce((a,o)=>a+o.sizeBytes,0))}; };
    return {key:st.spec.id,since:w.startedAt,pct:w.total?w.done/w.total*100:null,count:w.total>1?`${w.done} of ${w.total}`:'',
      title:w.stopping?'Stopping…':w.phase==='checking'?'Checking that nothing is open…':now?`Moving ${now.name||A.orphanName(now.bundleId)} to the Trash`:'Moving to the Trash…',step:w.stopping?'Finishing the one being moved. The rest stay where they are.':'',
      rows:[...apps.map(a=>row(a,a.name,[a.id,...a.leftovers.map(l=>l.id)])),...orphans.map(o=>row(o,`${A.orphanName(o.bundleId)} leftovers`,o.items.map(i=>i.id)))]};
  }
  A.hooks.progress=()=>{ if(!AS.busy||!onPage('apps')) return; const n=$('#apps-working .wkv'); if(n) workViewSet(n,appsWork()); };
  function appsDone(){
    const d=AS.done, warn=x=>`<div class="errline" style="background:var(--warn-soft);color:var(--warn)">${ico('info')}<span>${esc(x)}</span></div>`;
    const {tone,title}=A.doneTitle(d), any=d.movedBytes>0||d.orphansMoved>0||d.apps.some(a=>a.moved);
    // What helps with an app that stayed. macOS keeps installed apps from being moved by another app until it is allowed.
    const help=a=>{ const next=A.nextStep(a.reason), link=(act,l)=>`<a class="link acc" data-appnext="${act}" data-id="${esc(a.id)}">${l}</a>`; return !next||!desk()?'':`<span class="wk-next">${next==='settings'?`${link('settings','Open App Management')} · `:''}${link('finder','Show in Finder')}</span>`; };
    const rows=d.apps.map(a=>`<div class="li"><b>${esc(a.name)}</b><span>${esc(a.moved?`${a.text} · ${A.bytes(a.movedBytes)}`:a.text)}${a.moved?'':help(a)}</span></div>`).join('')+(d.orphanCount?`<div class="li"><b>Leftovers from removed apps</b><span>${esc(`${d.orphansMoved} of ${d.orphanCount} moved to the Trash${d.orphansStopped?` · ${d.orphansStopped} kept because you stopped`:''}`)}</span></div>`:'');
    return `<div class="rcard rise" id="apps-done" role="status"><div class="rhead">${tone==='ok'?`<span class="ok">${ico('check')}</span>`:`<span class="warn">${ico('info')}</span>`}<div><b>${esc(title)}</b><div class="m">${any?'Nothing was deleted, so you can still put it back.':`${d.apps.length===1?'The app and its settings are':'Everything is'} still where ${d.apps.length===1?'they were':'it was'}.`}</div></div></div><div class="rbody">${rows?`<div class="rlist wk-why">${rows}</div>`:''}
      ${d.skipped?warn(`${A.count(d.skipped,'item was','items were')} left where they were: they changed, were in use or could not be moved.`):''}
      ${d.unrecorded?warn(`${A.count(d.unrecorded,'item has','items have')} no restore record, so Restore from Trash can’t put ${d.unrecorded===1?'it':'them'} back. ${d.unrecorded===1?'It is':'They are'} in the Trash: drag ${d.unrecorded===1?'it':'them'} out in Finder.`):''}
      ${any?`<p class="muted" style="margin-top:10px;font-size:13px" id="apps-restore">${restoreLink()}</p>`:''}</div></div>`;
  }
  BESPOKE.apps=(spec,v,t)=>{
    const fresh=APP.openedFor!==st.openSeq, nowPaid=canRun(t);
    if(fresh){ APP.openedFor=st.openSeq; APP.paid=nowPaid; AL.text=''; AL.tone=''; }
    appsDraw(spec,v,t);
    if(nowPaid&&(fresh||!APP.paid)){ APP.paid=true; appsOpen(); }
  };
  function appsDraw(spec,v,t){
    const view=AS.view, locked=!canRun(t), again=desk()?'<a class="link" data-appagain id="apps-check-again">Check again</a>':'';
    let meta='', body='', btns=[], line=AL.text, tone=AL.tone;
    if(locked){ body=''; line=''; }
    else if(view==='checking'||view==='idle'){ meta=''; body=workCard({key:st.spec.id,title:'Checking apps…',step:'Reading each app’s size, last use and leftovers. Nothing is changed.'}); line=''; tone=''; }
    else if(view==='message'){ meta=again; body=`<div class="card"><b>${esc(AS.message)}</b></div>`; line='Nothing was changed.'; tone=''; }
    else if(view==='done'){ meta=again; body=appsDone(); line=AL.tone==='bad'?AL.text:''; tone='bad'; }
    else if(AS.busy&&AS.work){ meta=''; body=`<div id="apps-working">${workView(appsWork())}</div>`; line='What has moved can be put back from the Trash.'; tone='';
      btns=[AS.work.stopping?{l:'Stopping…',dis:true}:{l:'Cancel',fn:()=>A.stopMove()}]; }
    else { const r=AS.report; appIcons(r.apps);
      meta=`<span>${esc(`${A.count(r.apps.length,'app')} · ${A.bytes(r.totalBytes)}${r.orphans.length?` · leftovers from removed apps: ${A.bytes(r.orphanBytes)}`:''}`)}</span>${again?` · ${again}`:''}`;
      body=!r.apps.length&&!r.orphans.length?'<div class="card"><b>No apps were found in /Applications or ~/Applications.</b></div>'
        :`<div class="scard" style="max-width:none" id="apps-rows">${A.sorted(r.apps,AS.sort).map(appRows).join('')}${r.orphans.length?orphanRows(r):''}</div>${r.spotlight?'':'<p class="faint mf-hint">Leftovers of removed apps are found with Spotlight, which didn’t answer this time.</p>'}`;
      const sel=A.selection(); if(!AS.busy){ line=AL.text||A.statusText(sel); tone=AL.text?AL.tone:''; }
      btns=[{l:A.primaryLabel(sel),p:1,dis:AS.busy||!desk()||!sel.apps.length&&!sel.orphans.length,fn:()=>ask(t,appsConfirm)}]; }
    const seg=!locked&&view==='results'&&!AS.busy?`<div class="seg" style="margin-left:auto" role="group" aria-label="Sort apps">${A.sorts.map(([k,l])=>`<button aria-pressed="${k===AS.sort}" data-appsort="${k}" id="apps-sort-${k}">${l}</button>`).join('')}</div>`:'';
    v.innerHTML=`<div class="tool" style="max-width:900px">${locked?`<p class="lede">${esc(A.description)}</p>`:`<div class="mf-headrow"><span class="muted" style="font-size:13px">${meta}</span>${seg}</div>`}${lockLine(t)}${body}</div>`;
    hydrate(v); if(line||btns.length) ownBar(esc(line),btns,tone); else noBar(); keys(v);
    v.onchange=null;
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-appnext]'))){ const id=el.dataset.id; if(el.dataset.appnext==='finder') ask(t,()=>A.reveal(id)); else S.native()('security_settings_open',{pane:'app-management'}).catch(()=>toast('System Settings could not be opened.')); return; }
      if(q('[data-appagain]')){ ask(t,()=>{ AL.text=''; A.check(); }); return; }
      if((el=q('[data-appsort]'))){ AS.sort=el.dataset.appsort; paint('apps'); return; }
      if((el=q('[data-apprev]'))){ const id=el.dataset.apprev; if(AS.expanded.has(id)) AS.expanded.delete(id); else AS.expanded.add(id); paint('apps'); return; }
      if((el=q('[data-appreveal]'))){ const id=el.dataset.appreveal; ask(t,()=>A.reveal(id)); return; }
      if((el=q('[data-appun]'))){ const a=AS.report.apps.find(x=>x.id===el.dataset.appun); if(a) ask(t,()=>A.uninstaller(a)); return; }
      if(AS.busy) return;
      if((el=q('[data-apporph]'))){ const id=el.dataset.apporph; if(AS.orphans.has(id)) AS.orphans.delete(id); else AS.orphans.add(id); AL.text=''; paint('apps'); return; }
      if(q('[data-apporphs]')){ const r=AS.report, on=!r.orphans.every(o=>AS.orphans.has(o.id)); for(const o of r.orphans){ if(on) AS.orphans.add(o.id); else AS.orphans.delete(o.id); } AL.text=''; paint('apps'); return; }
      if((el=q('[data-app]'))){ const a=AS.report.apps.find(x=>x.id===el.dataset.app); if(a&&A.toggle(a,!AS.selected.has(a.id))){ AL.text=''; paint('apps'); } }
    };
  }

  /* ══ Restore from Trash ══ */
  const TR={openedFor:-1,paid:false}, tilde=p=>String(p||'').replace(/^\/Users\/[^/]+(?=\/|$)/,'~');
  T.hooks.render=()=>paint('mf-trash');
  BESPOKE['mf-trash']=(spec,v,t)=>{
    const fresh=TR.openedFor!==st.openSeq, nowPaid=canRun(t);
    if(fresh){ TR.openedFor=st.openSeq; TR.paid=nowPaid; }
    if(nowPaid&&(fresh||!TR.paid)){ TR.paid=true; TS.result=null; TS.message=''; T.load(); return; }
    trashDraw(spec,v,t);
  };
  const BADGE={restorable:'chip-ok','name-taken':'chip-warn',changed:'chip-warn',missing:'chip-bad'};
  function trashDraw(spec,v,t){
    const locked=!canRun(t), recs=TS.records, chosen=recs.filter(r=>TS.selected.has(r.id));
    let body='', line='', tone='', btn={l:'Restore selected',p:1,dis:true};
    if(locked){ body=''; }
    else if(TS.result){ const rows=TS.result.rows, restored=rows.filter(r=>r.restored);
      body=`<div class="rcard rise" id="trash-result"><div class="rhead">${restored.length?`<span class="ok">${ico('check')}</span>`:`<span class="warn">${ico('info')}</span>`}<div><b>${esc(restored.length?`${restored.length.toLocaleString()} restored to their original folders · ${T.bytes(TS.result.restoredBytes)}`:'Nothing was restored')}</b></div></div><div class="rbody"><table class="tb"><thead><tr><th>Item</th><th>Restored to</th><th>Result</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td>${esc(r.name)}</td><td class="mono" title="${esc(r.folder)}">${esc(tilde(r.folder))}</td><td>${r.restored?`<span class="chip-ok">Restored</span>${r.path?` <button class="row-act" data-trreveal="${i}">Show in Finder</button>`:''}`:`<span class="chip-warn">Skipped</span> ${esc(r.reason)}`}</td></tr>`).join('')}</tbody></table>${rows.length>restored.length?'<p class="faint mf-hint">Skipped items stay in the list, where you can use Restore to…</p>':''}</div></div>`;
      line=restored.length?`Done · ${restored.length.toLocaleString()} restored`:''; tone='ok'; btn={l:'Done',p:1,dis:TS.busy,fn:()=>T.done()}; }
    else if(TS.loading){ body=workCard({key:spec.id,title:'Reading what can be put back…'}); }
    else if(TS.loadError){ body=`<div class="errline">${ico('info')}<span>${esc(TS.loadError)}</span></div>`; line=TS.loadError; tone='bad'; }
    else if(!recs.length){ body=`<div class="card"><b>Nothing to restore.</b><p class="muted" style="margin-top:4px;font-size:13px">Items OfficeKit moves to Trash from Duplicate finder or Storage cleanup appear here for 30 days.</p>${disclosure()}</div>`; line=TS.message||'No items'; tone=TS.message?'bad':''; }
    else {
      body=`<p class="muted" style="font-size:13px;margin-bottom:10px" id="trash-summary">${esc(`${T.count(recs.length)} moved by OfficeKit in the last 30 days · ${chosen.length} selected`)}</p>
        <div class="card" style="padding:6px 8px"><table class="tb"><thead><tr><th style="width:28px"></th><th>Item</th><th>Original folder</th><th>Moved</th><th class="r">Size</th><th>State</th><th></th></tr></thead><tbody>${recs.map((r,i)=>{ const [label]=T.states[r.state]||T.states.missing, can=r.state==='restorable';
          return `<tr><td>${r.state!=='missing'?`<span class="mf-cb" role="checkbox" tabindex="0" aria-checked="${TS.selected.has(r.id)}" ${can&&!TS.busy?'':'aria-disabled="true"'} ${can?'':'title="Use Restore to… for this item"'} data-trrec="${i}" aria-label="${esc(`Select ${r.name}`)}"></span>`:''}</td><td>${esc(r.name)}</td><td class="mono" title="${esc(r.original_folder_display)}">${esc(tilde(r.original_folder_display))}</td><td>${esc(T.when(r.moved_at))}</td><td class="r">${esc(T.bytes(r.size_bytes))}</td><td><span class="${BADGE[r.state]||'chip-bad'}">${esc(label)}</span></td><td class="r">${r.state==='name-taken'||r.state==='changed'?`<button class="row-act" data-trto="${i}">Restore to…</button>`:''}<button class="row-act" data-trforget="${i}">Forget</button></td></tr>`; }).join('')}</tbody></table></div>${disclosure()}`;
      line=TS.asking?'Answer the question to go on':TS.busy?`Restoring ${chosen.length===1?chosen[0].name:T.count(chosen.length)}…`:TS.message||`${chosen.length} selected · ${T.bytes(chosen.reduce((a,r)=>a+r.size_bytes,0))}`; tone=!TS.busy&&TS.message?'bad':'';
      btn={l:'Restore selected',p:1,dis:TS.busy||!chosen.length,fn:()=>ask(t,()=>T.restoreSelected())}; }
    v.innerHTML=`<div class="tool" style="max-width:none"><p class="lede">${esc(spec.lede)}</p>${lockLine(t)}${body}</div>`;
    hydrate(v); ownBar((TS.busy&&!TS.asking&&!TS.result?'<span class="spin"></span>':'')+esc(line),[btn],tone); keys(v);
    v.onchange=null;
    v.onclick=e=>{ const q=s=>e.target.closest(s); let el;
      if((el=q('[data-trrec]'))){ if(TS.busy||el.getAttribute('aria-disabled')==='true') return; const r=TS.records[+el.dataset.trrec]; if(!r) return;
        if(TS.selected.has(r.id)) TS.selected.delete(r.id); else TS.selected.add(r.id); paint('mf-trash'); return; }
      if((el=q('[data-trto]'))){ const r=TS.records[+el.dataset.trto]; if(r) ask(t,()=>T.restoreTo(r)); return; }
      if((el=q('[data-trforget]'))){ const r=TS.records[+el.dataset.trforget]; if(r) ask(t,()=>T.forget(r)); return; }
      if((el=q('[data-trreveal]'))){ const r=TS.result&&TS.result.rows[+el.dataset.trreveal]; if(r&&r.path) ask(t,()=>T.reveal(r.path)); }
    };
  }

  /* ── opening: a storage page waits while a file job or an app removal runs (1.0.190 officekitOpenDirectFileTool) ── */
  const openTool_sto=openTool;
  openTool=function(id,rerender){
    const spec=SPECS[id], fresh=spec&&st.spec!==spec;
    if(spec&&PAGES.has(spec.custom)&&fresh&&window.OfficeKitFilesBusy()){ toast(BUSY); return; }
    if(spec&&spec.custom==='storage'&&fresh) STO.group=GROUP[spec.openOn]||null;
    return openTool_sto.apply(this,arguments);
  };
}
