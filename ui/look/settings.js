/* ── Settings in the new look: an icon for every page in the list, a drawing at the top, the disk's live meter on Storage,
   and icons for what macOS allows. Called by the last renderSettings wrapper (ui/proto/polish.js). ── */
const SET_LOOK={general:['system_resources','gear'],storage:['storage_analyzer','disk'],permissions:['security_check','shield'],agents:['developer_utilities','code'],clipboard:['clipboard_manager','clip'],launcher:['find_files','search'],screenshots:['screenshot_editor','crop'],dictation:['voice_transcription','mic'],windows:['window_layouts','window'],ergonomics:['ergonomics_eyes','heart'],menubar:['system_resources','cpu']};
const PERM_IC={microphone:'mic',accessibility:'keyboard',screen:'mac',calendar:'cal'};
function setDisk(){
  const d=M.disk, free='free' in d?d.free:d.tot-d.sys-d.apps-d.docs-d.other; if(free==null||!d.tot) return '';
  const part=[['macOS',d.sys,'var(--ink-3)'],['Apps',d.apps,'var(--accent)'],['Documents',d.docs,'var(--chart-2)'],['Other',d.other,'var(--warn)']];
  const all=part.every(p=>p[1]!=null)?part:[['Used',d.tot-free,'var(--accent)']];
  return `<section class="nl-disk"><p><b>${Math.round(free)} GB</b> free of ${Math.round(d.tot)} GB</p><div class="bar nl-keys" tabindex="0" role="group" aria-label="What uses this disk. Use the arrow keys to read each part.">${all.map(([n,v,c])=>`<i data-tip="${esc(`${n}\nUses\t${gb(v,d.tot)}`)}" style="width:${(v/d.tot*100).toFixed(2)}%;background:${c}"></i>`).join('')}</div>
    <div class="nl-leg">${all.map(([n,v,c])=>`<span><i style="background:${c}"></i>${n} <b>${Math.round(v)} GB</b></span>`).join('')}</div></section>`;
}
function setDress(){
  const v=$('#v-settings'), sec=st.sset, L=SET_LOOK[sec], nav=$('.snav',v), head=$('.pagehead',v); if(!nav) return;
  const mk=document.createElement('i'); mk.className='mk'; mk.setAttribute('aria-hidden','true'); nav.prepend(mk);
  $$('.ni[data-set]',nav).forEach(b=>b.insertAdjacentHTML('afterbegin',ico((SET_LOOK[b.dataset.set]||[])[1]||'dot')));
  if(head&&L&&!$('.art',head)){ head.classList.add('nl-shead'); head.insertAdjacentHTML('afterbegin',nlArt(L[0])); if(sec==='storage') head.insertAdjacentHTML('afterend',setDisk()); }
  $$('[data-perm]',v).forEach(r=>r.insertAdjacentHTML('afterbegin',`<span class="well">${ico(PERM_IC[r.dataset.perm]||'shield')}</span>`));
  /* The marker starts where the last page's was, so it slides although the list is drawn again. */
  const b=$('[aria-current=page]',nav); if(!b) return;
  const put=el=>{ mk.style.height=el.offsetHeight+'px'; mk.style.transform=`translateY(${el.offsetTop}px)`; }, was=setDress.was&&$(`[data-set="${setDress.was}"]`,nav);
  put(was||b); if(was&&was!==b&&!RM.matches){ mk.offsetHeight; mk.classList.add('set'); } put(b); setDress.was=sec;
}

/* ── Activity: what is running, what finished, and the results you kept, beside each other ── */
function actPage(run,done){
  const kept=homeDone().filter(x=>x.hist).slice(0,6);
  return `<div class="pagehead"><div><h1>Activity</h1></div></div><div class="nl-act"><div>
  <div class="sechead"><h2>Running${run.length?` · ${run.length}`:''}</h2></div>
  ${run.join('')||'<div class="ok-none"><b>Nothing is running</b><p>Long jobs show here with their progress. You can keep using the app while they work.</p></div>'}
  <div class="sechead"><h2>Finished</h2><span>Listed for 30 minutes</span></div>
  <div class="nl-done">${done.join('')||'<div class="ok-none"><p>Results show here as jobs finish.</p></div>'}</div></div>
  <aside><h2>Saved results</h2><p>Kept on this Mac until you delete them.</p>${kept.map(x=>`<button class="tl" data-home-hist="${x.hist}">${nlArt(nlPic(x.id))}<span><b>${esc(x.t)}</b>${esc([x.m,x.w].filter(Boolean).join(', '))}</span></button>`).join('')||'<p>Press “Save result” under a calculator’s answer to keep it here.</p>'}<a class="link acc" data-nav="history">All saved results and recent tools</a></aside></div>`;
}
