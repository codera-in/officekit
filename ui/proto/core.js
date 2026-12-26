/* OfficeKit prototype: shell, navigation, Start, search, licence, settings, setup and the desktop surfaces.
   TOOLS (registry export), SEARCH (search tables) and SPECS (per-tool specs) are injected above this script. */
'use strict';
/* Free-version guard (roHit, in polish.js) is registered first so it runs before every other window listener. */
function roStop(e){ e.preventDefault(); e.stopImmediatePropagation(); }
window.addEventListener('click',e=>{ const h=roHit(e.target); if(!h) return; roStop(e); gate(h.label,h.icon); },true);
['mousedown','pointerdown','dragstart','beforeinput','paste','drop'].forEach(ev=>window.addEventListener(ev,e=>{ if(roHit(e.target)) roStop(e); },true));
window.addEventListener('keydown',e=>{
  if(e.metaKey||e.ctrlKey||['Tab','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(e.key)&&!e.altKey) return;
  const h=roHit(e.target); if(!h) return; roStop(e); if(e.key==='Enter'||e.key===' ') gate(h.label,h.icon);
},true);
window.addEventListener('change',e=>{ if(roHit(e.target)) roStop(e); },true);
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

/* ── icons ── */
const I={
  home:'<path d="M3 11 12 4l9 7M5 10v10h14V10"/>',
  grid:'<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  activity:'<path d="M3 12h4l3-7 4 14 3-7h4"/>',
  gear:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  search:'<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.4M12 17h0"/>',
  cpu:'<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  mem:'<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 7v10M11 7v10M15 7v10M6 20v-3M18 20v-3"/>',
  disk:'<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 14h18"/><circle cx="17" cy="16.5" r=".8"/>',
  net:'<path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3"/>',
  batt:'<rect x="2" y="7" width="18" height="10" rx="2.5"/><path d="M22 11v2"/><rect x="4" y="9" width="11" height="6" rx="1" fill="currentColor" stroke="none"/>',
  wifi:'<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r=".8"/>',
  temp:'<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z"/><path d="M12 9v7"/>',
  gpu:'<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="9" cy="12" r="3"/><path d="M15 10h4M15 14h4"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  mac:'<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  pdf:'<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M10 13h6M10 17h4"/>',
  img:'<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/>',
  mic:'<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M6 11a6 6 0 0 0 12 0M12 17v4"/>',
  folder:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  shield:'<path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z"/><path d="m9 12 2 2 4-4"/>',
  calc:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01"/>',
  ruler:'<path d="m3 17 14-14 4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
  code:'<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  money:'<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 9v.01M18 15v.01"/>',
  heart:'<circle cx="12" cy="5" r="2"/><path d="M12 7v7M8 10h8M9 21l3-7 3 7"/>',
  video:'<rect x="3" y="6" width="13" height="12" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  file:'<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>',
  copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  download:'<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  check:'<path d="m5 12 5 5 9-10"/>',
  x:'<path d="M6 6l12 12M18 6 6 18"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  water:'<path d="M12 3.5c3.2 3.8 5.5 6.7 5.5 10a5.5 5.5 0 0 1-11 0c0-3.3 2.3-6.2 5.5-10Z"/>',
  drop:'<path d="M12 4v10M8 10l4 4 4-4"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  grip:'<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  chev:'<path d="m9 6 6 6-6 6"/>',
  chevl:'<path d="m15 6-6 6 6 6"/>',
  link:'<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  key:'<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>',
  clip:'<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h4"/>',
  snip:'<path d="M5 5h14v14H5z"/><path d="M9 9h6M9 13h3"/><path d="m15 15 4 4"/>',
  star:'<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>',
  play:'<path d="M7 5v14l11-7z"/>',
  stop:'<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
  pause:'<path d="M8 5v14M16 5v14"/>',
  sliders:'<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  window:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M12 9v11"/>',
  keyboard:'<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  scan:'<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 10h8M8 14h5"/>',
  text:'<path d="M5 6h14M5 10h14M5 14h9M5 18h6"/>',
  table:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
  chart:'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  wave:'<path d="M3 12h2M7 8v8M11 5v14M15 9v6M19 7v10M21 12h0"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  cal:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  power:'<path d="M12 3v9M6.3 6.3a8 8 0 1 0 11.4 0"/>',
  ext:'<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  broom:'<path d="M19 3 11 11M7 13l4-2 2 2-2 4zM3 21l4-8 4 4z"/>',
  zip:'<path d="M7 3h7l5 5v13H7z"/><path d="M11 6h1M11 9h1M11 12h1M10 15h3v3h-3z"/>',
  rename:'<path d="M4 7h10M4 12h6M4 17h8"/><path d="m14 17 6-6-2-2-6 6v2z"/>',
  split:'<path d="M6 3v6a6 6 0 0 0 6 6 6 6 0 0 1 6 6M18 3v6a6 6 0 0 1-3 5.2"/>',
  dup:'<rect x="4" y="4" width="11" height="11" rx="2"/><rect x="9" y="9" width="11" height="11" rx="2"/>',
  eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  palette:'<path d="M12 3a9 9 0 1 0 0 18c1 0 1.5-.8 1.5-1.5 0-1-1-1.3-1-2.3 0-.8.7-1.2 1.5-1.2H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  qr:'<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>',
  shapes:'<rect x="3" y="9" width="12" height="12" rx="2"/><path d="M9.500 6A6 6 0 1 1 18 14.500"/>', arrow:'<path d="M5 19 19 5M9 5h10v10"/>', pointer:'<path d="m5 3 14 8-6 2-3 6z"/>', pen:'<path d="m4 20 1-5L16 4l4 4L9 19z"/>', marker:'<path d="m9 13 7-9 5 4-8 8zM9 13l4 3-2 2H6zM3 21h18"/>', type:'<path d="M5 7V4h14v3M12 4v16M9 20h6"/>',
  stamp:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>', eraser:'<path d="m4 14 9-9 7 7-8 8H9zM8.500 9.500l7 7M9 20h11"/>', drop2:'<path d="M12 3s6 6.500 6 11a6 6 0 0 1-12 0c0-4.500 6-11 6-11z"/>', maskbox:'<rect x="3" y="7" width="18" height="10" rx="2" fill="currentColor"/>', pixels:'<path d="M4 4h16v16H4z"/><path d="M4 4h5.3v5.3H4zM14.7 4H20v5.3h-5.3zM9.3 9.3h5.4v5.4H9.3zM4 14.7h5.3V20H4zM14.7 14.7H20V20h-5.3z" fill="currentColor" stroke="none"/>', frame:'<rect x="3" y="3" width="18" height="18" rx="3"/><rect x="7" y="7" width="10" height="10" rx="1"/>',
  undo:'<path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12h-3"/>', redo:'<path d="m15 5 5 5-5 5M20 10H10a6 6 0 0 0 0 12h3"/>',
  crop:'<path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14"/>',
  sign:'<path d="M3 17c3-4 5-9 7-9s-1 9 1 9 3-4 4-4 1 3 3 3h3M3 21h18"/>',
  apps:'<rect x="4" y="4" width="6" height="6" rx="2"/><rect x="14" y="4" width="6" height="6" rx="2"/><rect x="4" y="14" width="6" height="6" rx="2"/><rect x="14" y="14" width="6" height="6" rx="2"/>',
  bell:'<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/>',
  hash:'<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/>',
  percent:'<path d="M19 5 5 19"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/>',
  dot:'<circle cx="12" cy="12" r="3"/>'
};
const ico=(n,cls='i')=>`<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${I[n]||I.dot}</svg>`;
/* New markup for a screen. A slider that is held (or has the keys) stays the same element: everything around it is
   replaced, so a drag never breaks off half way. */
let heldRange=null;
document.addEventListener('pointerdown',e=>{ heldRange=e.target.matches&&e.target.matches('input[type=range]')?e.target:null; },true);
['pointerup','pointercancel'].forEach(k=>window.addEventListener(k,()=>{ heldRange=null; },true));
function setHtml(root,html){
  const a=document.activeElement, keep=[heldRange,a&&a.matches('input[type=range]')?a:null].find(e=>e&&root.contains(e)); if(!keep){ root.innerHTML=html; return; }
  const t=document.createElement('template'); t.innerHTML=html;
  const sync=(o,n)=>{ if(o===keep) return true; const mine=[...o.childNodes].find(x=>x.contains(keep)), name=x=>x.nodeName+(x.className||''), its=[...n.childNodes].filter(x=>name(x)===name(mine)), B=its[[...o.childNodes].filter(x=>name(x)===name(mine)).indexOf(mine)]; if(!B||!sync(mine,B)) return false;
    if(mine!==keep) [...B.attributes].forEach(x=>mine.setAttribute(x.name,x.value));
    const all=[...n.childNodes], at=all.indexOf(B); [...o.childNodes].forEach(x=>{ if(x!==mine) x.remove(); }); mine.before(...all.slice(0,at)); mine.after(...all.slice(at+1)); return true; };
  if(!sync(root,t.content)) root.innerHTML=html;
}
const hydrate=root=>{ $$('[data-i]',root).forEach(e=>{ if(isNaN(e.dataset.i)) e.outerHTML=ico(e.dataset.i); }); /* a number is a row's place in its list, not an icon */
  // A result animates in once. A redraw of the same tool (Copy, a tab, a message) must not replay it: that reads as a flicker.
  if(root.id==='v-tool'){ const r=$$('.rise',root); if(r.length&&root._rose===st.spec) r.forEach(e=>e.classList.toggle('rise',false)); root._rose=r.length?st.spec:null; } };

/* The nine groups people see (approved 2026-12-21) and every tool's plain name come from ui/look/catalog.mjs. Registry
   ids, names and categories stay as they are; a tool that list doesn't know yet falls into a group by its category, so
   nothing the catalogue has can go missing. */
const {LIST,FOLD,GROUP,CALLED,SAME,PAGES,TASKS,PICS}=OfficeKitLook;
const PAGE=Object.fromEntries(PAGES.map(x=>[x.id,x]));
const CAT_ICON={PDF:'pdf',Images:'img','Audio & video':'mic','Files & storage':'folder','Text & tables':'text','Money & numbers':'calc',Privacy:'shield','This Mac':'mac',Developer:'code'};
const CAT_OF={'PDF & Documents':'PDF','Audio & Dictation':'Audio & video','Video & audio':'Audio & video','File Utilities':'Files & storage','Storage & Cleanup':'Files & storage','Privacy & Security':'Privacy','Finance & Documents':'Money & numbers',Calculators:'Money & numbers','Unit Converters':'Money & numbers','Developer & network':'Developer',Ergonomics:'This Mac',System:'This Mac'};
const pageOf=id=>PAGE[id]||PAGE[FOLD[id]];
const groupOf=t=>GROUP[t.id]||(pageOf(t.id)||{}).group||CAT_OF[t.c]||t.c;
/* A name that opens part of another tool's page and is a term gets a plain one everywhere; search keeps the term (full). */
const plainly=t=>{ if(CALLED[t.id]&&!t.full){ t.full=t.n; t.n=CALLED[t.id]; } return t; };
TOOLS.forEach(plainly);
/* A tool's plain name on its own page; the names that only open another tool's page keep their own. */
const nameOf=t=>PAGE[t.id]?PAGE[t.id].name:t.n;
/* …and the name that says what it does away from its group ("Merge PDFs", not "Merge"). */
const callOf=t=>{ const k=TASKS.find(x=>x[0]===t.id&&x[0]!=='voice_transcription'); return k?k[2]:nameOf(t); };
const FA={'fa-file-invoice-dollar':'money','fa-scissors':'split','fa-file-zipper':'zip','fa-code-compare':'code','fa-clone':'dup','fa-circle-info':'info','fa-magnifying-glass':'search','fa-shield-halved':'shield','fa-table':'table','fa-file-lines':'text','fa-table-cells-large':'table','fa-code':'code','fa-link':'link','fa-table-cells':'table','fa-images':'img','fa-trash-can':'trash','fa-crop-simple':'crop','fa-gauge-high':'cpu','fa-percent':'percent','fa-chart-pie':'chart','fa-calculator':'calc','fa-pen-to-square':'rename','fa-fingerprint':'key','fa-compress':'img','fa-key':'key','fa-palette':'palette','fa-ethernet':'net','fa-calendar-days':'cal','fa-clock':'clock','fa-chart-column':'chart','fa-hashtag':'hash','fa-ruler-combined':'ruler','fa-arrow-down-a-z':'text','fa-shuffle':'text','fa-lock-open':'lock','fa-user-secret':'shield','fa-file-signature':'sign','fa-image':'img','fa-photo-film':'video','fa-location-dot':'globe','fa-file-shield':'shield','fa-microphone-lines':'mic','fa-clipboard-list':'clip','fa-landmark':'money','fa-chart-line':'chart','fa-user-tie':'user','fa-coins':'money','fa-hard-drive':'disk','fa-satellite-dish':'globe','fa-power-off':'power','fa-clipboard-check':'clip','fa-qrcode':'qr','fa-file-pdf':'pdf','fa-microphone':'mic','fa-broom':'broom','fa-window-restore':'window','fa-keyboard':'keyboard','fa-eye':'eye','fa-rocket':'apps','fa-display':'mac','fa-memory':'mem','fa-network-wired':'net','fa-wifi':'wifi'};
const toolIcon=t=>t.ic||FA[SEARCH.icon[t.id]]||CAT_ICON[groupOf(t)]||'dot';
function catGroups(){ const g=Object.keys(LIST); TOOLS.forEach(t=>{ const c=groupOf(t); if(!g.includes(c)) g.push(c); }); return g.filter(c=>TOOLS.some(t=>groupOf(t)===c)); }
const BYID=Object.fromEntries(TOOLS.map(t=>[t.id,t]));
/* A tool is in a group through its category, or a second one (the catalogue's also_in). */
const st={lic:'locked',view:'start',tool:null,cat:null,recent:['image_batch','pdf_compress','loan_emi','pdf_merge'].filter(id=>BYID[id]),
  favs:['loan_emi','pdf_editor','screenshot_editor','voice_transcription','storage_analyzer','system_resources','clipboard_manager'].filter(id=>BYID[id]),pending:null,devices:1,setupDone:false};
// 'none': no native licence check to follow (a build without licensing); nothing is gated in the window.
const unlocked=()=>st.lic==='active'||st.lic==='none';
const isFree=t=>t&&t.free;
const canRun=t=>unlocked()||isFree(t);
// What a paid tool shows is not what it may do. While the launch check runs it is held (canRun is false) but carries no
// lock mark, so a paying user is not told at every launch that it needs a key (1.0.190 officekitLicenseShowsLocks).
const needsKey=t=>!canRun(t)&&st.lic!=='checking';

/* ── sound-free feedback: toast ── */
let toastT;
function toast(msg){ $('#toastt').textContent=msg; const t=$('#toast'); t.classList.add('on'); clearTimeout(toastT); toastT=setTimeout(()=>t.classList.remove('on'),2200); }

/* ── live metrics (sample readings; the app reads /api/system/metrics) ── */
const M={cpu:14,cpuH:[],cores:Array.from({length:12},(_,i)=>i<8?18:9),load:[2.1,2.4,2.6],memUsed:11.4,memTot:18,app:6.9,wired:2.6,comp:1.9,pressure:'Normal',swap:.4,
  disk:{tot:494.4,sys:38.2,apps:61.5,docs:142.7,other:99.6},freeable:20.0,down:420,up:36,downH:[],upH:[],batt:82,battMin:312,temp:{cpu:48,gpu:44,ssd:39,batt:31},gpu:9,uptime:3*86400+4*3600+12*60,
  battHealth:91,onBattery:true,charging:false,battMood:'battery',thermal:'Normal',fans:'Off, too cool to need them',os:'26.2',lastUpdate:'Fri 12 Dec',model:'MacBook Pro',chip:'Apple M3 Pro',memGB:18,since:'Tue 16 Dec, 10:29',netLabel:'Wi-Fi',volume:'Macintosh HD',
  procs:[['Safari',2.41,'oklch(62% .15 240)'],['Xcode',1.88,'oklch(60% .15 250)'],['Slack',0.92,'oklch(52% .18 320)'],['Figma',0.81,'oklch(58% .2 20)'],['Mail',0.38,'oklch(62% .15 240)']]};
for(let i=0;i<48;i++){M.cpuH.push(10+Math.random()*12);M.downH.push(200+Math.random()*500);M.upH.push(20+Math.random()*40)}
const walk=(v,lo,hi,step)=>Math.min(hi,Math.max(lo,v+(Math.random()-.5)*step));
function tick(){
  if(OfficeKitData.source==='real') return; // the app fills M from this Mac (ui/wire/system.js)
  M.cpu=walk(M.cpu,4,46,9); M.cpuH.push(M.cpu); M.cpuH.shift();
  M.cores=M.cores.map((c,i)=>walk(c,2,i<8?80:40,22));
  M.memUsed=walk(M.memUsed,10.6,12.6,.2); M.app=+(M.memUsed-M.wired-M.comp).toFixed(1);
  M.down=walk(M.down,40,2400,600); M.up=walk(M.up,4,300,60); M.downH.push(M.down);M.downH.shift(); M.upH.push(M.up);M.upH.shift();
  M.gpu=walk(M.gpu,2,40,6); M.temp.cpu=Math.round(walk(M.temp.cpu,42,64,3)); M.uptime+=1;
  if(Math.random()<.02){M.batt=Math.max(5,M.batt-1);M.battMin-=3}
  M.procs.forEach(p=>p[1]=+walk(p[1],.2,3.2,.08).toFixed(2));
  paintMetrics();
}
const fmtRate=k=>k>=1000?(k/1000).toFixed(1)+' MB/s':Math.round(k)+' KB/s';
const fmtUp=s=>{const d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);return (d?d+' d ':'')+h+' h '+m+' min'};
function spark(arr,max,color,fill=true){
  if(arr.length<2) return '';
  const w=200,h=44,n=arr.length,pts=arr.map((v,i)=>[(i/(n-1))*w,h-(Math.min(v,max)/max)*(h-4)-2]);
  const d=pts.map((p,i)=>(i?'L':'M')+p[0].toFixed(1)+' '+p[1].toFixed(1)).join('');
  return `${fill?`<path d="${d}L${w} ${h}L0 ${h}Z" fill="${color}" opacity=".12"/>`:''}<path d="${d}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/>`;
}
/* The smallest step that clears the recent peak by 15%, so a quiet Mac still shows its shape. */
const niceCap=(peak,steps)=>steps.find(x=>x>=peak*1.15)||steps[steps.length-1];
/* When the scale changes (a spike past 43%, or it leaving the history), the line eases to the new scale. */
const CAPS={};
function capNow(k,target,redraw){
  const c=CAPS[k]||(CAPS[k]={v:target,to:target});
  if(target!==c.to){ c.from=c.v; c.to=target; c.t0=performance.now();
    if(matchMedia('(prefers-reduced-motion: reduce)').matches) c.v=target;
    else { const step=()=>{ const p=Math.min(1,(performance.now()-c.t0)/450), e=1-Math.pow(1-p,3); c.v=c.from+(c.to-c.from)*e; redraw(c.v); if(p<1&&c.to===target) requestAnimationFrame(step); }; requestAnimationFrame(step); } }
  return c.v;
}
const grid=()=>`<path d="M0 2H200M0 23H200" stroke="var(--line)" stroke-width="1" stroke-dasharray="2 3" vector-effect="non-scaling-stroke" fill="none"/>`;
function paintMetrics(){
  const mbc=$('#mb-cpu-v'), mbr=$('#mb-ram-v'); if(mbc) mbc.textContent=Math.round(M.cpu)+'%'; if(mbr) mbr.textContent=Math.round(M.memUsed/M.memTot*100)+'%';
  if(st.view==='start') paintDash();
  if($('#drawer').classList.contains('on')) drawer(drawerKind,true);
  if(window.BESPOKE_TICK) window.BESPOKE_TICK();
}
function paintDash(){
  /* Only what changed is rewritten, so a row under the pointer (Quit) is not replaced mid-click. */
  const set=(id,h)=>{const e=document.getElementById(id); if(e&&e._h!==h){ e.innerHTML=h; e._h=h; }};
  /* A reading this Mac doesn't give is a dash; a fact it doesn't have is hidden. */
  const NA='—', has=v=>v!=null, show=(k,on)=>{ const e=document.querySelector(`#v-start [data-fact="${k}"]`); if(e) e.hidden=!on; };
  const css=getComputedStyle(document.documentElement), c1=css.getPropertyValue('--chart').trim(), c2=css.getPropertyValue('--chart-2').trim();
  set('d-cores',M.cores.length?M.cores.length+' cores':'');
  set('d-cpu',has(M.cpu)?`${Math.round(M.cpu)}<small>%</small>`:NA);
  const busy=M.cpuH.slice(-10), avg=busy.reduce((s,x)=>s+x,0)/(busy.length||1); set('d-cpus',has(M.cpu)?avg<40?'Plenty to spare':avg<80?'Working':'Very busy':'');
  const cpuCap=niceCap(Math.max(...M.cpuH),[25,50,100]); const drawCpu=v=>set('d-cpug',grid()+spark(M.cpuH,v,c1)); drawCpu(capNow('cpu',cpuCap,drawCpu)); set('d-cpucap',cpuCap+'%');
  set('d-mem',has(M.memUsed)&&has(M.memTot)?`${M.memUsed.toFixed(1)}<small>of ${M.memTot} GB</small>`:NA);
  set('d-mems',{Normal:'Enough memory',Warning:'Running low',Critical:'Almost full'}[M.pressure]||'');
  set('d-memb',has(M.memTot)&&has(M.app)&&has(M.wired)&&has(M.comp)?`<i style="width:${M.app/M.memTot*100}%;background:var(--chart)"></i><i style="width:${M.wired/M.memTot*100}%;background:var(--chart-2)"></i><i style="width:${M.comp/M.memTot*100}%;background:var(--warn)"></i>`:'');
  set('d-net',has(M.down)?`${fmtRate(M.down)}<small>down</small>`:NA);
  set('d-nets',has(M.up)?`${fmtRate(M.up)} up${M.netLabel?' · '+M.netLabel:''}`:'');
  const netCap=niceCap(Math.max(...M.downH,...M.upH),[250,500,1000,2000,5000,10000]); const drawNet=v=>set('d-netg',grid()+spark(M.downH,v,c1)+spark(M.upH,v,c2,false)); drawNet(capNow('net',netCap,drawNet)); set('d-netcap',netCap>=1000?netCap/1000+' MB/s':netCap+' KB/s');
  show('batt',has(M.batt)); set('d-buddy',has(M.batt)?mbBuddy(M.batt,M.battMood):''); set('d-batt',has(M.batt)?`${M.batt}<small>%</small>`:NA);
  set('d-batts',[has(M.battMin)?`${Math.floor(M.battMin/60)} h ${M.battMin%60} min ${M.charging?'to full':'left'}`:M.onBattery===false?'On power':'',has(M.battHealth)?`Health ${M.battHealth}%`:''].filter(Boolean).join(' · '));
  show('temp',has(M.temp.cpu)); set('d-temp',has(M.temp.cpu)?`${M.temp.cpu}<small>°C</small>`:NA);
  set('d-temps',has(M.temp.cpu)?`CPU · ${M.temp.cpu>=95?'hot, macOS is slowing it':M.temp.cpu>=80?'warm':'normal'}`:'');
  set('d-up',has(M.uptime)?fmtUp(M.uptime):NA); set('d-since',M.since?'Since '+M.since:'');
  set('d-gpu',has(M.gpu)?Math.round(M.gpu)+'%':NA);
  set('d-model',esc(M.model||'')); set('d-chip',esc([M.chip,has(M.memGB)?M.memGB+' GB':''].filter(Boolean).join(' · ')));
  show('bt',MB_BT.length>0); set('d-bt',`${MB_BT.length} devices`);
  // A device is low when its overall level or any component level (not the case) is at 20% or below. With no level known at all, say so.
  set('d-bts',(()=>{ const low=MB_BT.map(d=>({name:d[0],v:Math.min(...[d[1],...(d[2]||[]).filter(([l])=>l!=='Case').map(([,x])=>x)].filter(x=>x!=null))})).filter(x=>Number.isFinite(x.v)&&x.v<=20);
    return low.length?`<span class="f-low">${esc(low[0].name)} at ${low[0].v}%</span>`:(mbBtLow()!=null?'All charged':'Connected'); })());
  if('free' in M.disk) paintDisk(set);
  const procs=[...M.procs].sort((a,b)=>b[1]-a[1]).slice(0,4);
  set('d-procs',procs.map(p=>`<div class="prow"><span class="ap" style="background:${p[2]}"></span><b>${esc(p[0])}</b><span class="v">${p[1].toFixed(2)} GB</span>${p[4]===false?'<span class="row-act"></span>':`<button class="row-act" data-paid="quit" data-app="${esc(p[0])}"${p[3]?` data-pid="${p[3]}"`:''}>Quit</button>`}</div>`).join(''));
  show('apps',procs.length>0); set('d-top',procs.length?esc(procs[0][0]):NA); set('d-tops',procs.length?procs[0][1].toFixed(2)+' GB':'');
}
/* The storage tile from this Mac: free of total, and the split once a storage check has run (owner ruling 1). */
function paintDisk(set){
  const d=M.disk;
  set('d-diskv',esc(M.volume||''));
  set('d-disk',d.free!=null&&d.tot!=null?`${d.free.toFixed(1)}<small>GB free of ${Math.round(d.tot)}</small>`:'—');
  const w=v=>`${Math.max(0,v/d.tot*100)}%`;
  set('d-diskb',d.tot==null||d.free==null?'':d.sys!=null?`<i style="width:${w(d.sys)};background:var(--ink-3)"></i><i style="width:${w(d.apps)};background:var(--chart)"></i><i style="width:${w(d.docs)};background:var(--chart-2)"></i><i style="width:${w(d.other)};background:var(--warn)"></i>`:`<i style="width:${w(d.tot-d.free)};background:var(--chart)"></i>`);
  set('d-disks',d.freeable!=null?`<b style="color:var(--ink);font-weight:600">${d.freeable.toFixed(1)} GB</b> can be freed now`:'');
}

/* ── shell ── */
function navHTML(){
  return catGroups().map(c=>`<button class="ni" data-cat="${esc(c)}">${ico(CAT_ICON[c]||'grid')}${esc(c)}</button>`).join('');
}
/* A licence is for one Mac (owner, 2026-12-21). The licence service still says how many a key has, so an older key that
   covers more keeps showing its real count. */
const LIC={used:1,allowed:1};
const licMacs=()=>LIC.allowed>1?`${LIC.used} of ${LIC.allowed} Macs on your license`:'Your license is for this Mac';
function sig(){} // the window has no licence line of its own: the top bar offers a key, Settings › General shows the licence
const NOTICE={
  expired:['warn','Connect to the internet to keep using OfficeKit',"OfficeKit couldn’t check your license for 60 days. It checks again by itself as soon as this Mac is online.",'<a class="link acc" data-act="checknow">Check now</a>'],
  revoked:['err','This license is no longer active','It was refunded or revoked. If that looks wrong, contact us from Help and we will sort it out.','<a class="link acc" data-act="activate">Activate</a>'],
  removed:['','This Mac was removed from your license','It was deactivated from another place, or the license was reset. To use OfficeKit here, activate again.','<a class="link acc" data-act="activate">Activate</a>']
};
function notice(){
  const n=NOTICE[st.lic], el=$('#notice');
  if(!n){el.hidden=true;return}
  el.hidden=false; el.className='notice '+n[0];
  el.innerHTML=`${ico('lock')}<span><b>${n[1]}.</b> ${n[2]} Calculators, converters and developer tools stay free.</span><span style="margin-left:auto;white-space:nowrap">${n[3]}</span>`;
}
function setLic(v,quiet){
  st.lic=v; const ls=$('#lic'); if(ls) ls.value=v; sig(); notice(); render();
  if(!quiet && v==='active') toast('Activated. Every tool is open on this Mac.');
}
function crumbs(parts){
  $('#crumbs').innerHTML=parts.map((p,i)=>i<parts.length-1?`<a data-crumb="${p[1]}">${esc(p[0])}</a>${ico('chev')}`:`<b>${esc(p[0])}</b>`).join('')+(parts.tip?`<span class="info" tabindex="0" aria-label="About this tool">${ico('info')}<span class="tip">${esc(parts.tip)}</span></span>`:'')+(parts.set?`<a class="tset" data-act="gotoset" data-s="${parts.set[0]}">${ico('sliders')}${esc(parts.set[1])}</a>`:'');
}
/* The tab each page belongs to, and the pages with a line under the top bar: Back and where you are. */
const TAB={start:'start',files:'files',intake:'files',tools:'tools',tool:'tools',unlock:'tools',activity:'activity',history:'activity',settings:'settings'};
const PATHED=['tool','intake','history','unlock','activate'];
function show(view){
  const from=st.view; st.view=view; $$('#scroll>.view').forEach(v=>v.classList.toggle('on',v.id==='v-'+view));
  $('#win').dataset.view=view; $('#path').hidden=!PATHED.includes(view);
  $$('.tbar [data-nav]').forEach(n=>TAB[view]===n.dataset.nav?n.setAttribute('aria-current','page'):n.removeAttribute('aria-current')); tabGlide(); sideMark(); nlKey(); toolHead(); pageIn(from,view);
  if(view!=='start') st.homeNew=false;
  $('#scroll').scrollTop=0; $('#scroll').classList.toggle('flush',view==='tool'&&st.spec&&st.spec.layout==='work');
  if(view!=='tool'){ bar(null); }
  setScene(view==='settings'?'settings':view==='tools'?'tools':view==='activity'?'activity':view==='start'?(st.homeFirst?'homefirst':'start'):null);
  countButtons();
}
function render(){
  if(st.view==='start') renderStart();
  else if(st.view==='tools') renderAll();
  else if(st.view==='files') renderFiles();
  else if(st.view==='tool') openTool(st.tool.id,true);
  else if(st.view==='settings') renderSettings(st.sset);
  else if(st.view==='activity') renderActivity();
}

/* ── Start ── */
function tl(t){
  return `<button class="tl" data-tool="${t.id}"><span class="well">${ico(toolIcon(t))}</span><div><b>${esc(t.n)}</b><span>${esc(t.d)}</span></div></button>`;
}
/* Home (was Start; owner, 2026-12-20). Someone using the app sees their favourites, where they left off, a slim drop
   bar, recent tools and this Mac. A new user (nothing starred, opened or run yet) gets a welcome, the big drop area and
   tools to star. */
const HOME_SUGGEST=['pdf_merge','pdf_compress','pdf_editor','image_batch','voice_transcription','storage_analyzer'];
/* The last results, from the same records Activity and History show. The app replaces these two with its own (ui/wire/home.js). */
const HOME_DONE=[
  {id:'pdf_compress',ic:'pdf',t:'Compressed Q4 board pack.pdf',m:'18.2 MB → 6.1 MB, 66% smaller',w:'Today 10:40',file:1},
  {id:'loan_emi',ic:'calc',t:'Loan of 40,00,000 at 8.5% for 20 years',m:'₹34,713 a month',w:'Today 10:12',hist:'r1'},
  {id:'image_batch',ic:'img',t:'Resized 11 of 12 photos',m:'IMG_0420.HEIC could not be read',w:'Today 09:31',file:1,warn:1},
  {id:'meeting_notes',ic:'text',t:'Team sync notes.md',m:'2 action items · 1 decision',w:'Yesterday 15:40',file:1}].filter(x=>BYID[x.id]);
function homeDone(){ return st.homeFirst?[]:HOME_DONE; }
function homeNew(){ return !st.favs.length&&!st.recent.length&&!homeDone().length&&!homeRunning().length; }
/* Review only: the new-user case empties the sample lists; Home puts them back. */
const HOME_SAMPLE={favs:st.favs.slice(),recent:st.recent.slice(),run:null};
function homeState(first){
  if(first===!!st.homeFirst) return;
  st.homeFirst=first; st.homeNew=false;
  if(first){ st.favs=[]; st.recent=[]; HOME_SAMPLE.run=ACTV.run; ACTV.run=[]; } else { st.favs=HOME_SAMPLE.favs.slice(); st.recent=HOME_SAMPLE.recent.slice(); if(HOME_SAMPLE.run) ACTV.run=HOME_SAMPLE.run; }
  actBadge();
}
function homeRunning(){ return ACTV.run.filter(x=>x.phase==='Working'||x.phase==='Stopping…'); }
const homeCount=x=>`${Math.round(x.total*x.pct/100)} of ${x.total} ${x.unit}`;
function homePick(){
  const run=homeRunning();
  return run.map(x=>{ const i=ACTV.run.indexOf(x); return `<div class="hp-row hp-run">${nlArt(nlPic(x.id))}<span class="hp-tx"><b>${esc(callOf(BYID[x.id]))} · ${esc(x.title)}</b><span><span data-hp-count="${i}">${homeCount(x)}</span> · ${x.phase==='Working'?'running':x.phase}</span><span class="prog" role="progressbar" aria-label="${esc(x.title)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(x.pct)}"><i data-hp-bar="${i}" style="width:${x.pct}%"></i></span></span><span class="hp-acts"><a class="link acc" data-ok-task="open" data-i="${i}">Open</a><a class="link" data-ok-task="cancel" data-i="${i}">Cancel</a></span></div>`; }).join('')
   +homeDone().slice(0,run.length?3:4).map(x=>`<div class="hp-row">${nlArt(nlPic(x.id))}<span class="hp-tx"><b>${esc(x.t)}</b><span>${x.warn?'<span class="hp-warn">Needs a look</span> · ':''}${[x.m,[BYID[x.id].n,callOf(BYID[x.id])].includes(x.t)?'':callOf(BYID[x.id]),x.w].filter(Boolean).map(esc).join(' · ')}</span></span><span class="hp-acts"><a class="link acc" ${x.hist?`data-home-hist="${x.hist}"`:`data-tool="${x.id}"`}>Open</a>${x.file?'<a class="link" data-home-finder>Show in Finder</a>':''}</span></div>`).join('');
}
/* The favourites row fades at the edge only while there is more to scroll to. */
const homeFade=f=>f.classList.toggle('at-end',f.scrollLeft+f.clientWidth>=f.scrollWidth-2);
function homeKey(){ return homeRunning().map(x=>x.title+x.phase).join('|'); }
let homeK='', homeT=0;
function renderStart(){
  /* The new-user page stays while it is open, so starring several tools doesn't move it; it is gone on the next visit. */
  const free=!unlocked(), first=st.homeNew=!!st.homeNew||homeNew(), favs=st.favs.filter(id=>BYID[id]), pick=homePick(), sug=HOME_SUGGEST.filter(id=>BYID[id]);
  const v=$('#v-start'), at=$('.home-favs',v), left=at?at.scrollLeft:0;
  const top=first
    ?`<div class="home-hi"><h1>Welcome to OfficeKit</h1><p>Everyday tools for PDFs, images, audio, numbers and your Mac. Everything runs on this Mac, and your files never leave it.</p></div>
  <div class="tray" id="tray"><div class="tray-in"><div class="stack"><i></i><i></i><i></i></div><div><h2>Drop files here</h2><p>PDFs, photos, recordings, spreadsheets or a folder. OfficeKit shows what it can do with them.</p></div><div class="acts"><button class="btn" data-act="choose">${ico('plus')}Choose files…</button><span class="faint" style="font-size:13px">or <span class="kc">⌘</span><span class="kc">O</span></span></div></div></div>
  ${sug.length?`<div class="sechead"><h2>Suggested tools to star</h2><span>Starred tools stay at the top of Home</span><a class="link" data-nav="tools">All tools</a></div>
  <div class="tools home-suggest">${sug.map(id=>tile(BYID[id])).join('')}</div>`:''}`
    :`${favs.length?`<div class="sechead"><h2>Favorites</h2><span>${favs.length}</span><a class="link" data-nav-fav>View all</a></div>
  <div class="home-favs" role="list" aria-label="Favorites">${favs.slice(0,12).map(id=>`<div role="listitem">${tile(BYID[id])}</div>`).join('')}</div>`:''}
  ${pick?`<div class="sechead"><h2>Pick up where you left off</h2><a class="link" data-nav="history">View all</a></div>
  <div class="card home-pick" id="home-pick">${pick}</div>`:''}
  <div class="home-drop" id="tray"><span class="hd-ic">${ico('drop')}</span><span class="hd-t">Drop files or <a class="link" data-act="choose">choose…</a></span><span class="hd-s">PDFs, photos, recordings, spreadsheets or a folder</span><span class="kcs"><span class="kc">⌘</span><span class="kc">O</span></span></div>
  ${st.recent.length?`<div class="sechead"><h2>Recent tools</h2></div>
  <div class="tools home-recent">${st.recent.slice(0,3).map(id=>tile(BYID[id])).join('')}</div>`:''}`;
  v.innerHTML=top+macDash();
  const f=$('.home-favs',v); if(f){ f.scrollLeft=left; homeFade(f); } homeK=homeKey();
  paintDash();
}
/* This Mac, live: the readings under Home (ui/look/look.js draws the page above them). */
function macDash(){ const free=!unlocked();
  return `<div class="sechead"><h2>This Mac</h2><span class="mline"><b id="d-model"></b><span id="d-chip"></span><span>Live, read on this Mac</span></span>${free?'':'<a class="link" data-tool="system_resources">Open System overview</a>'}</div>
  <div class="dash slim">
    <button class="tile" data-paid="tool" data-tool="system_resources"><h3>${ico('cpu')}CPU<span class="r" id="d-cores">${M.cores.length?M.cores.length+' cores':''}</span></h3><div class="big" id="d-cpu"></div><div class="sub" id="d-cpus"></div><div class="chart"><svg class="spark" id="d-cpug" viewBox="0 0 200 44" preserveAspectRatio="none"></svg><span class="cap" id="d-cpucap"></span></div></button>
    <button class="tile" data-paid="tool" data-tool="system_resources"><h3>${ico('mem')}Memory<span class="r">GPU <span id="d-gpu"></span></span></h3><div class="big" id="d-mem"></div><div class="sub" id="d-mems"></div><div class="bar" id="d-memb"></div><div class="legend"><span><i style="background:var(--chart)"></i>Apps</span><span><i style="background:var(--chart-2)"></i>Wired</span><span><i style="background:var(--warn)"></i>Compressed</span></div></button>
    <button class="tile" data-paid="tool" data-tool="storage_analyzer"><h3>${ico('disk')}Storage<span class="r" id="d-diskv">${esc(M.volume||'')}</span></h3><div class="big" id="d-disk">${(M.disk.tot-M.disk.sys-M.disk.apps-M.disk.docs-M.disk.other).toFixed(1)}<small>GB free of ${Math.round(M.disk.tot)}</small></div><div class="bar" id="d-diskb"><i style="width:${M.disk.sys/M.disk.tot*100}%;background:var(--ink-3)"></i><i style="width:${M.disk.apps/M.disk.tot*100}%;background:var(--chart)"></i><i style="width:${M.disk.docs/M.disk.tot*100}%;background:var(--chart-2)"></i><i style="width:${M.disk.other/M.disk.tot*100}%;background:var(--warn)"></i></div><div class="sub" style="margin-top:8px" id="d-disks">${M.freeable!=null?`<b style="color:var(--ink);font-weight:600">${M.freeable.toFixed(1)} GB</b> can be freed now`:''}</div></button>
    <button class="tile" data-paid="tool" data-tool="network_diagnostics"><h3>${ico('net')}Network<span class="r">${M.netLabel||''}</span></h3><div class="big" id="d-net"></div><div class="sub" id="d-nets"></div><div class="chart"><svg class="spark" id="d-netg" viewBox="0 0 200 44" preserveAspectRatio="none"></svg><span class="cap" id="d-netcap"></span></div></button>
    <div class="mfacts" role="group" aria-label="More about this Mac">
      <button type="button" class="fact" data-fact="batt" aria-haspopup="dialog"><span class="fl"><span id="d-buddy"></span>Battery</span><b id="d-batt"></b><span class="fs" id="d-batts"></span>${ico('chev','i fc')}</button>
      <button type="button" class="fact" data-fact="temp" aria-haspopup="dialog"><span class="fl">${ico('temp')}Temperature</span><b id="d-temp"></b><span class="fs" id="d-temps"></span>${ico('chev','i fc')}</button>
      <button type="button" class="fact" data-fact="up" aria-haspopup="dialog"><span class="fl">${ico('clock')}Up for</span><b id="d-up"></b><span class="fs" id="d-since"></span>${ico('chev','i fc')}</button>
      <button type="button" class="fact" data-fact="bt" aria-haspopup="dialog"><span class="fl">${ico('bt')}Bluetooth</span><b id="d-bt"></b><span class="fs" id="d-bts"></span>${ico('chev','i fc')}</button>
      <button type="button" class="fact" data-fact="apps" aria-haspopup="dialog"><span class="fl">${ico('apps')}Using the most memory</span><b id="d-top"></b><span class="fs" id="d-tops"></span>${ico('chev','i fc')}</button>
    </div>
  </div>`;
}
document.addEventListener('scroll',e=>{ const f=e.target; if(f.classList&&f.classList.contains('home-favs')) homeFade(f); },true);
addEventListener('resize',()=>{ const f=$('.home-favs'); if(f) homeFade(f); });
/* Home's sections rise in; count the buttons again once they have (the count skips what is still transparent). */
document.addEventListener('animationend',e=>{ if(e.target.parentElement&&e.target.parentElement.id==='v-start') countButtons(); });
/* Running jobs on Home move in place; the list redraws only when a job starts or ends. */
setInterval(()=>{ if(st.view!=='start') return;
  if(homeKey()!==homeK){ const p=$('#home-pick'), h=homePick(); homeK=homeKey(); if(p&&h) p.innerHTML=h; else if(!st.homeNew) renderStart(); }
  const p=$('#home-pick'); if(p) ACTV.run.forEach((x,i)=>{ const b=p.querySelector(`[data-hp-bar="${i}"]`), c=p.querySelector(`[data-hp-count="${i}"]`); if(b) b.style.width=x.pct+'%'; if(c) c.textContent=homeCount(x); }); },1000);
document.addEventListener('click',e=>{ const q=s=>e.target.closest&&e.target.closest(s); let el;
  if(q('[data-home-finder]')){ toast('Shown in Finder'); return; }
  if((el=q('[data-home-hist]'))){ HX.open=el.dataset.homeHist; navTo('history'); } });
function renderAll(){
  /* One row of controls (filter · All / Favorites / Recent · grid or list), favourites as quiet cards,
     then each category showing two rows with "Show all" to open the rest. Category chips were dropped:
     the sidebar already lists every category. */
  const v=$('#v-tools'), T=st.tview||'Grid', q=(st.tq||'').trim();
  let mode=st.tchip||'All'; if(mode==='★ Favorites') mode='Favorites'; if(!['All','Favorites','Recent'].includes(mode)) mode='All';
  const cats=catGroups(), favs=st.favs.filter(id=>BYID[id]), open=st.topen||(st.topen={});
  const peek=T==='Grid'?6:5; /* grid: two rows of 3; list: five rows */
  const grid=(ids,attr='')=>`<div class="tools ${T==='Grid'?'ok-grid':''}"${attr}>${ids.map(id=>tile(BYID[id],attr.includes('data-ok-favs'))).join('')}</div>`;
  let body='';
  if(q){ const se=setSearch(q).slice(0,4), ts=searchTools(q);
    body=(se.length?`<div class="gh">${ico('gear')}Settings</div><div class="rlist">${se.map(s=>`<div class="li"><b>${esc(s.label)}</b><span>${esc(SET[s.sec].t)}</span><a class="link acc" data-ok-set="${s.sec}" data-ok-label="${esc(s.label)}">Open</a></div>`).join('')}</div>`:'')+
      (ts.length?`<div class="gh">${ico('grid')}${ts.length} tool${ts.length>1?'s':''}</div>${grid(ts.map(t=>t.id))}`:`<p class="muted ok-empty">No tools match “${esc(q)}”. Try fewer words, or search everything with <a class="link" data-ok-pal><span class="kc">⌘</span><span class="kc">K</span></a>.</p>`);
  } else if(mode==='Favorites'){
    body=favs.length?`<p class="faint ok-hint2">Drag, or ⌥← ⌥→, to reorder.</p>${grid(favs,' data-ok-favs')}`:'<p class="muted ok-empty">Star a tool to keep it here.</p>';
  } else if(mode==='Recent'){
    body=st.recent.length?grid(st.recent.slice(0,12)):'<p class="muted ok-empty">Tools you open show up here.</p>';
  } else {
    if(!st.recent.length&&!favs.length) body+=`<div class="card ok-welcome"><h2>Welcome to OfficeKit</h2><p>Everyday tools for PDFs, images, audio, numbers and your Mac. Everything runs on this Mac, and your files never leave it.</p><p class="faint">Star a tool to keep it at the top of this page.</p></div>`;
    if(favs.length) body+=`<section class="ok-sec ok-favsec"><div class="gh">${ico('star')}Favorites<span class="faint ok-hint">Drag to reorder</span></div><div class="ok-grp">${grid(favs,' data-ok-favs')}</div></section>`;
    body+=cats.map(c=>{
      const ids=TOOLS.filter(t=>inCat(t,c)).map(t=>t.id), more=ids.length-peek, isOpen=!!open[c];
      return `<section class="ok-sec${isOpen?' open':''}" data-ok-cat="${esc(c)}"><div class="gh">${ico(CAT_ICON[c]||'grid')}${esc(catName(c))}<span class="faint ok-hint">${ids.length}</span></div><div class="ok-grp">${grid(ids.slice(0,peek))}${more>0?`<div class="ok-extra"><div>${grid(ids.slice(peek))}</div></div><button type="button" class="ok-showall" data-ok-open="${esc(c)}" aria-expanded="${isOpen}">${isOpen?'Show fewer':`Show all ${ids.length}`}${ico('chev')}</button>`:''}</div></section>`;
    }).join('');
    body+=`<p class="faint ok-end">That’s everything · Can’t find a tool? <a class="link" data-ok-pal>Search <span class="kc">⌘</span><span class="kc">K</span></a></p>`;
  }
  v.innerHTML=`<div class="pagehead"><div>${mode==='Favorites'&&!q?`<h1>Favorites</h1><p>${favs.length?`${favs.length} tool${favs.length>1?'s':''} you starred · drag to reorder`:'Tools you star show up here'}</p>`:`<h1>All tools</h1><p>${TOOLS.length} tools · everything runs on this Mac</p>`}</div></div>
    <div class="ok-tbar"><div class="input ok-filter">${ico('search')}<input id="ok-tq" type="search" placeholder="Filter tools" aria-label="Filter tools" value="${esc(st.tq||'')}" autocomplete="off"></div>
      <span class="seg ok-mode" role="group" aria-label="Show">${[['All','All'],['Favorites','Favorites ⌥F'],['Recent','Recent ⌥R']].map(([m,tip])=>`<button type="button" data-ok-chip="${m}" aria-pressed="${!q&&m===mode}" title="${tip}">${m}</button>`).join('')}</span>
      <span class="seg ok-view" role="group" aria-label="Layout">${[['Grid','grid'],['List','text']].map(([x,ic])=>`<button type="button" data-ok-view="${x}" aria-pressed="${x===T}" aria-label="${x}" title="${x}">${ico(ic)}</button>`).join('')}</span></div>
    ${body}`;
}
/* A tool tile with its star. The star sits beside the tile button so the two never nest. */
function tile(t,fav){ if(!t) return ''; const on=st.favs.includes(t.id);
  return `<div class="ok-tw"${fav?` draggable="true" data-ok-fav="${t.id}"`:''}>${tl(t)}<span class="ok-star" role="button" tabindex="0" data-ok-star="${t.id}" aria-pressed="${on}" aria-label="${on?'Remove from':'Add to'} favorites">${ico('star')}</span></div>`; }
function moveFav(id,d){ const a=st.favs, i=a.indexOf(id), j=i+d; if(i<0||j<0||j>=a.length) return; [a[i],a[j]]=[a[j],a[i]]; renderAll(); const b=$(`[data-ok-fav="${id}"] .tl`); b&&b.focus(); }
document.addEventListener('click',e=>{
  const q=s=>e.target.closest(s); let el;
  if((el=q('[data-ok-star]'))){ e.stopPropagation(); const id=el.dataset.okStar; st.favs=st.favs.includes(id)?st.favs.filter(x=>x!==id):[...st.favs,id]; render(); return; }
  if((el=q('[data-ok-view]'))){ st.tview=el.dataset.okView; renderAll(); return; }
  if((el=q('[data-ok-chip]'))){ st.tchip=el.dataset.okChip; st.tq=''; renderAll(); return; }
  if((el=q('[data-ok-open]'))){ const c=el.dataset.okOpen, s=el.closest('.ok-sec'), on=!(st.topen||(st.topen={}))[c]; st.topen[c]=on; s.classList.toggle('open',on); el.setAttribute('aria-expanded',on); el.firstChild.textContent=on?'Show fewer':`Show all ${s.querySelectorAll('.tl').length}`; return; }
  if((el=q('[data-ok-pal]'))){ openPal(); if(el.dataset.okPal){ $('#pin').value=el.dataset.okPal; palRender(); } return; }
  if((el=q('[data-ok-set]'))){ settingsAt(el.dataset.okSet,el.dataset.okLabel); return; }
});
/* Return or Space on a star is a click on it (1.0.190). The page is drawn again by the click, so the focus goes to the
   star that now stands where this one stood. */
document.addEventListener('keydown',e=>{ const s=e.target.closest&&e.target.closest('[data-ok-star]');
  if(!s||(e.key!=='Enter'&&e.key!==' ')||e.metaKey||e.ctrlKey||e.altKey||e.isComposing) return;
  e.preventDefault(); e.stopPropagation(); if(e.repeat) return;
  const like=`[data-ok-star="${s.dataset.okStar}"]`, at=$$(like).indexOf(s); s.click();
  const now=$$(like), to=s.isConnected?s:now[at]||now[0]; if(to&&to!==document.activeElement) to.focus({preventScroll:true}); },true);
let tqT;
document.addEventListener('input',e=>{ if(e.target.id!=='ok-tq') return; clearTimeout(tqT); tqT=setTimeout(()=>{ st.tq=e.target.value; renderAll(); const i=$('#ok-tq'); i.focus(); i.setSelectionRange(i.value.length,i.value.length); },180); });
document.addEventListener('keydown',e=>{ const w=e.target.closest&&e.target.closest('[data-ok-fav]');
  if(w&&e.altKey&&(e.key==='ArrowLeft'||e.key==='ArrowRight')){ e.preventDefault(); e.stopPropagation(); moveFav(w.dataset.okFav,e.key==='ArrowLeft'?-1:1); } },true);
let dragFav=null;
document.addEventListener('dragstart',e=>{ const w=e.target.closest&&e.target.closest('[data-ok-fav]'); if(w){ dragFav=w.dataset.okFav; e.dataTransfer.effectAllowed='move'; } });
document.addEventListener('dragover',e=>{ if(dragFav&&e.target.closest('[data-ok-fav]')) e.preventDefault(); });
document.addEventListener('drop',e=>{ const w=dragFav&&e.target.closest('[data-ok-fav]'); if(!w) return; e.preventDefault(); e.stopImmediatePropagation(); const a=st.favs.filter(x=>x!==dragFav); a.splice(a.indexOf(w.dataset.okFav)+(st.favs.indexOf(dragFav)<st.favs.indexOf(w.dataset.okFav)?1:0),0,dragFav); st.favs=a; dragFav=null; renderAll(); },true);
document.addEventListener('dragend',()=>{ dragFav=null; });
function renderGroup(c){
  const ts=TOOLS.filter(t=>inCat(t,c)), free=ts.every(isFree);
  $('#v-group').innerHTML=`<div class="pagehead"><div><h1>${esc(catName(c))}</h1><p>${free?'Free in every version.':unlocked()?'Runs on this Mac.':'Part of the full version. Open any tool to look around.'}</p></div></div><div class="tools">${ts.map(t=>tile(t)).join('')}</div>`;
}
/* ── Activity: running tasks and recent results (session only: finished tasks stay 30 min, at most 20) ── */
const ACTV={run:[],done:[
  {tool:'Compress PDF',title:'Q4 board pack',phase:'Complete',sum:'The result is ready in this tool.',meta:'18.2 MB → 6.1 MB, 66% smaller.',id:'pdf_compress'},
  {tool:'Storage Analyzer',title:'Home folder',phase:'Needs attention',sum:'2 folders could not be read. Allow access in System Settings, then scan again.',meta:'412,880 files read',id:'storage_analyzer'},
  {tool:'Batch Image Processor',title:'Beach photos',phase:'Could not complete',sum:'The folder is on a disk that was disconnected.',meta:'',id:'image_batch'},
  {tool:'PDF to Images',title:'Lease-agreement.pdf',phase:'Cancelled',sum:'Stopped at page 4 of 12. Nothing was saved.',meta:'',id:'pdf_to_images'}]};
ACTV.done.forEach(x=>{ if(BYID[x.id]) x.tool=BYID[x.id].n; });
if(BYID.image_batch) ACTV.run.push({tool:BYID.image_batch.n,id:'image_batch',title:'Holiday photos',phase:'Working',pct:38,total:48,unit:'photos',rate:.25,bg:1});
const PHASE={Working:'chip-n','Stopping…':'chip-n',Complete:'chip-ok',Cancelled:'chip-n','Could not complete':'chip-warn','Needs attention':'chip-warn'};
function taskCard(x,i,live){
  const prog=live?`<div class="prog" role="progressbar" aria-label="${esc(x.title)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${x.pct}"><i style="width:${x.pct}%"></i></div><p class="faint ok-tmeta">${Math.round(x.total*x.pct/100).toLocaleString()} of ${x.total.toLocaleString()} ${x.unit} · ${Math.round(x.total*(100-x.pct)/100).toLocaleString()} remaining</p>`:x.meta?`<p class="faint ok-tmeta">${esc(x.meta)}</p>`:'';
  const acts=live?[`<a class="link acc" data-ok-task="open" data-i="${i}">${x.bg?'Return to tool':'Open tool'}</a>`,x.phase==='Working'?`<a class="link" data-ok-task="cancel" data-i="${i}">Cancel</a>`:'',x.bg?'':`<a class="link" data-ok-task="bg" data-i="${i}">Continue in background</a>`]:[x.phase==='Complete'?`<a class="link acc" data-tool="${x.id}">Open result</a>`:''];
  return `<div class="card ok-task">${nlArt(nlPic(x.id))}<div class="ok-thead"><b>${esc(callOf(BYID[x.id]))} · ${esc(x.title)}</b><span class="${PHASE[x.phase]}">${x.phase}</span></div>${prog}${x.sum?`<p class="ok-tsum">${esc(x.sum)}</p>`:''}<div class="ok-tacts">${acts.filter(Boolean).join('<span class="faint">·</span>')}</div></div>`;
}
function renderActivity(){
  const run=[...(st.running?[{tool:st.running,title:'Working on your files',phase:'Working',pct:50,total:1,unit:'job',live:1,sys:1}]:[]),...ACTV.run];
  $('#v-activity').innerHTML=`${actPage(run.map((x,i)=>taskCard(x,x.sys?-1:i-(st.running?1:0),true)),ACTV.done.slice(0,20).map((x,i)=>taskCard(x,i,false)))}
  ${pgDemo([['oktask','start a long task'],['okerr','show an operation error'],['okcrash','show “closed unexpectedly”'],['oksearch',st.searchDown?'tool search works again':'tool search unavailable'],['okupd','an update is ready']])}`;
}
function actBadge(){ const n=ACTV.run.length+(st.running?1:0), b=$('#actbadge'); if(!b) return; b.hidden=!n; b.textContent=n; b.setAttribute('aria-label',`${n} active task${n===1?'':'s'}`); }
setInterval(()=>{ ACTV.run.forEach(x=>{ if(x.phase==='Working'&&x.pct<100) x.pct=Math.min(100,x.pct+(x.rate||2)); });
  const fin=ACTV.run.filter(x=>x.pct>=100||x.phase==='Cancelled');
  fin.forEach(x=>{ ACTV.done.unshift({...x,phase:x.phase==='Cancelled'?'Cancelled':'Complete',sum:x.phase==='Cancelled'?'Stopped. Nothing was removed.':'The result is ready in this tool.',meta:x.phase==='Cancelled'?'':`${x.total.toLocaleString()} ${x.unit} processed`}); });
  if(fin.length){ ACTV.run=ACTV.run.filter(x=>!fin.includes(x)); ACTV.done=ACTV.done.slice(0,20); }
  if(st.view==='activity'&&(ACTV.run.length||fin.length)&&!document.activeElement.closest('#v-activity')) renderActivity();
  actBadge(); okStrip(); },1000);
/* The floating strip: up to 2 running tasks while you are on another page. */
function okStrip(){
  let s=$('#ok-strip'); if(!s){ s=document.createElement('div'); s.id='ok-strip'; s.className='ok-strip'; s.setAttribute('role','status'); $('.content').appendChild(s); }
  const run=ACTV.run.filter(x=>!x.bg).slice(0,2), show=run.length&&st.view!=='activity'&&st.view!=='start'&&!$('#win').classList.contains('away');
  s.hidden=!show; if(!show) return;
  s.innerHTML=run.map(x=>`<div><b>${esc(x.tool)} · ${esc(x.title)}</b><span class="faint">${x.phase} · ${x.pct}%</span><div class="prog"><i style="width:${x.pct}%"></i></div><span class="ok-tacts"><a class="link acc" data-nav="activity">Open Activity</a><span class="faint">·</span><a class="link" data-ok-task="cancel" data-i="${ACTV.run.indexOf(x)}">Cancel</a><span class="faint">·</span><a class="link" data-ok-task="bg" data-i="${ACTV.run.indexOf(x)}">Continue in background</a></span></div>`).join('');
}
document.addEventListener('click',e=>{ const el=e.target.closest('[data-ok-task]'); if(!el) return; e.stopPropagation(); const x=ACTV.run[+el.dataset.i], k=el.dataset.okTask;
  if(!x){ if(k==='open'&&st.tool) openToolNav(st.tool.id); return; }
  if(k==='cancel'){ x.phase='Stopping…'; renderActivity(); okStrip(); setTimeout(()=>{ x.phase='Cancelled'; },1200); }
  else if(k==='bg'){ x.bg=true; navTo('tools'); }
  else if(k==='open'){ x.bg=false; openToolNav(x.id); } });

/* ── file intake: "Choose a tool for your file" (today's catalogue, file-intake-catalogue.js) ── */
const CATALOGUE=[
  ['PDF',1,1,['pdf'],[['pdf_editor','Edit, annotate & sign PDF','Edit supported text and images, annotate, or sign.'],['pdf_protect','Protect PDF','Add password protection to a PDF.'],['pdf_unlock','Unlock PDF','Create an unlocked copy of a password protected PDF.'],['pdf_split','Split PDF','Export selected pages or split into separate PDFs.'],['pdf_compress','Compress PDF','Reduce PDF size and compare the result.'],['pdf_metadata_strip','Remove PDF metadata','Create a copy without document metadata.'],['pdf_to_images','Convert PDF to images','Export PDF pages as image files.'],['pdf_table_extractor','Extract tables','Find tables and export them to a spreadsheet.'],['pdf_text_extract','Extract text','Read selectable text from the PDF.'],['pdf_delete_pages','Delete PDF pages','Create a copy with selected pages removed.'],['pdf_reorder_pages','Reorder PDF pages','Create a copy with pages in a new order.'],['pdf_rotate_pages','Rotate pages','Rotate selected pages and save a separate PDF.'],['pdf_metadata_view','View PDF details','Inspect metadata and page information.'],['pdf_watermark','Add watermark','Add a text or image watermark.'],['pdf_page_numbers','Add page numbers','Number pages with a chosen format.'],['pdf_resize_pages','Resize pages','Change page dimensions while preserving content.'],['pdf_grayscale','Convert to grayscale','Create a grayscale PDF copy.'],['pdf_flatten','Flatten PDF','Flatten supported annotations and form elements.'],['pdf_n_up','Pages per sheet (N-up)','Print 2, 4, 6 or 9 pages on each sheet.'],['pdf_booklet','Make a booklet','Reorder pages to fold and staple into a booklet.'],['pdf_crop_margins','Crop margins','Trim empty margins from every page.'],['pdf_header_footer','Header & footer','Add page numbers, a date or text to the top and bottom.']]],
  ['PDF',1,50,['pdf'],[['pdf_bates','Bates numbering','Number every page across the selected PDFs.']]],
  ['PDF',2,2,['pdf'],[['pdf_compare','Compare PDFs','See what changed between two versions of a PDF.'],['pdf_interleave','Interleave PDFs','Merge front and back scans page by page.']]],
  ['PDF',1,1,['md','markdown','txt','html','htm'],[['pdf_from_documents','Text or web page to PDF','Turn Markdown, text or HTML into a PDF.']]],
  ['Statements',1,1,['pdf','png','jpg','jpeg','webp','csv','tsv'],[['bank_statement','Extract statement data','Extract transactions to a spreadsheet with balance checks.']]],
  ['PDF',2,30,['pdf'],[['pdf_merge','Merge PDFs','Combine the selected PDFs in the chosen order.']],'lead'],
  ['Images',1,1,['svg'],[['image_converter','Convert SVG image','Convert SVG to a supported image format or PDF.']]],
  ['Images',1,500,['png','jpg','jpeg','webp','tif','tiff','bmp','gif','heic','heif'],[['image_batch','Resize, convert & compress','Make photos smaller, change their format or add steps, and save copies in a new folder.']],'native'],
  ['Images',1,1,['png','jpg','jpeg','webp','tif','tiff'],[['screenshot_editor','Annotate image','Crop, blur, highlight, or mask an image.']]],
  ['Data',1,1,['csv','tsv','tab','txt','xlsx','xls','json','yaml','yml'],[['data_converter','Convert spreadsheet or data','Convert CSV, TSV, Excel, JSON, or YAML.']]],
  ['File utilities',1,30,['*'],[['zip_create','Create ZIP archive','Package the selected files into a ZIP archive.'],['file_inspector','Inspect files','See each file’s real type, size, dates, permissions and checksums.'],['batch_rename','Rename files','Preview a consistent naming change for selected files.'],['file_split_join','Split or join files','Split a large file or join its parts again.']],'native'],
  ['File utilities',2,2,['*'],[['file_compare','Compare two files','Check whether two selected files are identical and see where they differ.']],'native'],
  ['Archives',1,1,['zip'],[['zip_extract','Extract ZIP archive','Review the archive contents and extract selected files.'],['archive_inspector','Inspect ZIP archive','Browse archive contents and inspect supported files.']],'native'],
  ['Privacy',1,1,['txt','md','csv','pdf','png','jpg','jpeg','webp','tif','tiff','bmp','gif','docx','xlsx','pptx'],[['pii_redaction','Find & mask personal information','Review detected sensitive values before creating a masked copy.']]],
  /* From /api/media-capabilities: each media operation is a tile. The two speech tools are the redesign's addition. */
  ['Audio / Video operations',1,30,['m4a','mp3','wav','aac','flac','mov','mp4','m4v'],[['media_toolkit','Convert audio or video','Open Media Toolkit settings for this operation.'],['media_toolkit','Trim or cut','Open Media Toolkit settings for this operation.'],['media_toolkit','Extract audio','Open Media Toolkit settings for this operation.']],'native'],
  ['Speech',1,1,['m4a','mp3','wav'],[['voice_transcription','Transcribe on this Mac','Speech to text, with an optional English translation.'],['meeting_notes','Make meeting notes','A summary, action items and the full transcript.']]]];
const GROUP_IC={PDF:'pdf',Statements:'money',Images:'img',Data:'table','File utilities':'folder',Archives:'zip',Privacy:'shield','Audio / Video operations':'video',Speech:'mic'};
const ALIAS={pdf_unlock:'remove password decrypt unprotect',pdf_protect:'add password encrypt lock',pdf_delete_pages:'remove pages',pdf_merge:'combine join',pdf_compress:'reduce size shrink smaller'};
const MiB=1048576, LIMIT=64*MiB;
const ifile=(name,bytes,meta)=>({name,bytes,meta:meta||'',on:true});
const SAMPLE_SETS=[
  {origin:'Opened from Finder',files:[ifile('Lease-agreement.pdf',2.4*MiB,'12 pages'),ifile('Appendix-B.pdf',640*1024,'3 pages'),ifile('Signed-cover.pdf',210*1024,'1 page')]},
  {origin:'Dropped into OfficeKit',files:[ifile('IMG_0412.HEIC',2.1*MiB),ifile('IMG_0413.HEIC',2.3*MiB),ifile('IMG_0414.HEIC',2.2*MiB),ifile('IMG_0415.HEIC',1.9*MiB)]},
  {origin:'Selected in Finder',files:[ifile('Team sync.m4a',4.2*MiB,'4 min')]},
  {origin:'Opened from Finder',files:[ifile('Statement-Mar-2026.pdf',380*1024,'4 pages')]},
  {origin:'Dropped into OfficeKit',files:[ifile('Scanned archive 1998.pdf',96*MiB,'412 pages')]}];
let sampleIx=0;
const extOf=n=>(n.match(/\.([a-z0-9]+)$/i)||[,''])[1].toLowerCase();
const fmtBytes=b=>b>=1e6?(b/1e6).toFixed(1)+' MB':b>=1000?Math.round(b/1000)+' KB':`${Math.round(b)||0} byte${Math.round(b)===1?'':'s'}`; // under 1 KB the size is said as it is (1.0.190: "3 bytes")
/* Why a catalogue entry cannot take the ticked files, or '' when it can. */
function unmet(g,files){
  const [,min,max,exts,,mode]=g, fit=files.filter(x=>exts[0]==='*'||exts.includes(extOf(x.name)));
  if(fit.length<files.length) return null;
  if(files.length<min) return `Needs ${min} compatible files`;
  if(files.length>max) return `Choose at most ${max} file${max>1?'s':''}`;
  if(mode!=='native'&&files.some(x=>x.bytes>LIMIT)) return 'A file exceeds this tool’s 64 MB limit';
  if(mode!=='native'&&files.reduce((s,x)=>s+x.bytes,0)>LIMIT) return 'Selected files exceed this tool’s 64 MB total limit';
  return '';
}
const countHint=(min,max)=>min===max?`${min} file${min>1?'s':''}`:`${min}–${max} files`;
function intake(set){
  if(st.view==='intake'&&st.intake&&!set){ // a new batch while one is on screen
    const next=SAMPLE_SETS[sampleIx%SAMPLE_SETS.length], cur=st.intake.files[0].name, more=next.files.length-1;
    PG.confirmFn=()=>{ sampleIx++; intakeShow(next); };
    sheet(`<h2>Replace this file?</h2><p class="sub">You also opened ${esc(next.files[0].name)}${more?` and ${more} more`:''}.</p><p class="sub">Replace ${esc(cur)} with it, or finish this one first.</p><div class="acts"><button class="btn" data-act="close" data-ok-keep>Keep current</button><button class="btn primary" data-pgdo>Replace</button></div>`); return; }
  intakeShow(set||SAMPLE_SETS[sampleIx++%SAMPLE_SETS.length]);
}
function intakeShow(set){
  set={...set,files:set.files.map(x=>({...x,on:true}))};
  if(set.files.length>30){ toast('Choose at most 30 regular files in one batch.'); return; }
  st.intake=set; st.iq=''; intakeRender();
  if(st.view==='intake') return; nav({view:'intake'}); setTimeout(()=>{ const i=$('#ok-iq'); i&&i.focus({preventScroll:true}); },250);
}
function intakeRender(){
  const set=st.intake, on=set.files.filter(x=>x.on), q=norm(st.iq||'').trim();
  const groups={}; CATALOGUE.forEach(g=>{ const why=on.length?unmet(g,on):null; if(why===null) return;
    g[4].forEach(([id,label,desc])=>{ if(q&&!q.split(/\s+/).every(w=>norm(`${label} ${desc} ${g[0]} ${ALIAS[id]||''}`).includes(w))) return;
      (groups[g[0]]=groups[g[0]]||[]).push({id,label,desc,why,hint:countHint(g[1],g[2]),lead:g[5]==='lead'}); }); });
  Object.values(groups).forEach(a=>a.sort((x,y)=>(y.lead&&!y.why)-(x.lead&&!x.why)));
  const tiles=Object.entries(groups).map(([g,ts])=>`<div class="gh">${ico(GROUP_IC[g]||'dot')}${esc(g)}</div><div class="ok-itiles" role="radiogroup" aria-label="${esc(g)}">${ts.map(t=>`<button class="tl ok-itile" role="radio" aria-checked="false" data-ok-pick="${t.id}" ${t.why?`aria-disabled="true" title="${esc(t.why)}"`:''}><span class="well">${ico(GROUP_IC[g]||'dot')}</span><div><b>${esc(t.label)}<span class="faint ok-hint">${t.hint}</span></b><span>${esc(t.why||t.desc)}</span></div></button>`).join('')}</div>`).join('');
  $('#v-intake').innerHTML=`<div class="tool"><div class="pagehead"><div><h1>Choose a tool for your file</h1><p>OfficeKit found tools that can work with this file. Choose one to review its settings before processing.</p></div></div>
    <p class="ok-isum" role="status">${esc(set.origin)} · ${on.length} file${on.length===1?'':'s'} selected. Choose a compatible tool; the tool will open for its normal review step.</p>
    <div class="flist">${set.files.map((x,i)=>`<label class="frow ok-ifile"><input type="checkbox" data-ok-ifile="${i}" ${x.on?'checked':''}><span class="ftype">${esc(extOf(x.name).toUpperCase()||'FILE')}</span><div class="fn"><b>${esc(x.name)}</b><span>${esc(extOf(x.name).toUpperCase()||'FILE')} · ${fmtBytes(x.bytes)}${x.meta?' · '+esc(x.meta):''}</span></div></label>`).join('')}</div>
    <div class="sechead"><h2>What do you want to do?</h2><a class="link" data-act="choose">Choose other files</a></div>
    <div class="input ok-filter">${ico('search')}<input id="ok-iq" type="search" placeholder="Search tools for this file…" aria-label="Search tools for this file" value="${esc(st.iq||'')}" autocomplete="off"></div>
    ${tiles||`<p class="muted ok-empty">${q?'No supported tools match this search.':'No tools in the current release support this file selection.'}</p>`}</div>`;
}
document.addEventListener('change',e=>{ const c=e.target.closest&&e.target.closest('[data-ok-ifile]'); if(!c) return; st.intake.files[+c.dataset.okIfile].on=c.checked; intakeRender(); });
document.addEventListener('input',e=>{ if(e.target.id!=='ok-iq') return; st.iq=e.target.value; intakeRender(); const i=$('#ok-iq'); i.focus(); i.setSelectionRange(i.value.length,i.value.length); });
document.addEventListener('click',e=>{ const el=e.target.closest('[data-ok-pick]'); if(!el) return; e.stopPropagation();
  if(el.getAttribute('aria-disabled')==='true'){ toast(el.title); return; }
  const id=el.dataset.okPick; if(!BYID[id]||!SPECS[id]){ toast('This tool is not available in the current release.'); return; }
  const files=st.intake.files.filter(x=>x.on).map(x=>({name:x.name,meta:`${fmtBytes(x.bytes)}${x.meta?' · '+x.meta:''}`}));
  st.intake={...st.intake,_takenBy:undefined}; // each pick hands the files over again: a tool takes one hand-over once
  const ts=tstate(SPECS[id]); ts.files=files; ts.done=false; ts.result=null; st.fromIntake=id; openToolNav(id); },true);
document.addEventListener('keydown',e=>{ const el=e.target.closest&&e.target.closest('.ok-itile'); if(!el||!['ArrowDown','ArrowUp'].includes(e.key)) return; e.preventDefault(); const all=$$('.ok-itile'), i=all.indexOf(el); const n=all[Math.max(0,Math.min(all.length-1,i+(e.key==='ArrowDown'?1:-1)))]; n&&n.focus(); });
/* Files dropped on the in-tray from Finder use the same choice. Registered before main.js, so it runs first. */
document.addEventListener('drop',e=>{ const z=e.target.closest('#tray'); if(!z||!e.dataTransfer.files.length) return; e.preventDefault(); e.stopImmediatePropagation(); z.classList.remove('hot');
  intakeShow({origin:'Dropped into OfficeKit',files:[...e.dataTransfer.files].map(x=>ifile(x.name,x.size))}); });
const INTAKE={pdf:['pdf_merge','pdf_compress','pdf_editor','pdf_split','pdf_to_images','pdf_text_extract','bank_statement','pii_redaction'],img:['image_batch','screenshot_editor','image_converter','pii_redaction','pdf_from_images','image_exif_view'],aud:['voice_transcription','meeting_notes','media_toolkit']};

/* ── search (port of CommsEngine.search_tools) ── */
const INFL=SEARCH.infl, STOP=new Set(SEARCH.stop), SYN=SEARCH.syn.map(g=>new Set(g));
const norm=s=>s.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const toks=s=>new Set((norm(s).match(/[a-z0-9]+/g)||[]).map(t=>INFL[t]||t));
const group=t=>SYN.find(g=>g.has(t))||new Set([t]);
const pref=(t,set,min)=>t.length>=min&&[...set].some(x=>x.startsWith(t));
const idxOf=t=>({t,name:toks(`${t.full||''} ${t.n}`),cat:toks(t.c),desc:toks(t.d.replace(/\b(?:without|no)\s+OCR\b/ig,'')),kw:toks(`${(SEARCH.kw[t.id]||[]).join(' ')} ${OfficeKitLook.SAY[t.id]||''}`),id:toks(t.id)});
const IDX=TOOLS.map(idxOf);
/* Fuzzy matching, tried only when a word has no exact, synonym or prefix match, so typed words still rank first.
   Typos: Damerau (optimal string alignment) distance with a cutoff, against the whole word and against its
   start (a word still being typed): 1 edit for 4–6 letters, 2 for 7+. Skipped letters: an in-order subsequence
   that starts on the word's first letter ("cmprs" → compress). Initials: "pti" → PDF to images. */
const fzBudget=n=>n>=7?2:n>=4?1:0;
function osa(a,b,max){
  if(Math.abs(a.length-b.length)>max) return max+1;
  let p2=null, p=Array.from({length:b.length+1},(_,j)=>j);
  for(let i=1;i<=a.length;i++){
    const c=[i]; let lo=i;
    for(let j=1;j<=b.length;j++){
      let v=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));
      if(i>1&&j>1&&a[i-1]===b[j-2]&&a[i-2]===b[j-1]) v=Math.min(v,p2[j-2]+1);
      c[j]=v; if(v<lo) lo=v;
    }
    if(lo>max) return max+1; p2=p; p=c;
  }
  return p[b.length];
}
const subseq=(t,w)=>{ if(t[0]!==w[0]) return false; let j=0; for(const ch of w){ if(ch===t[j]&&++j===t.length) return true; } return false; };
/* 0 = no match; 5 = one typo, 3 = two typos, 2 = skipped letters. */
function fuzzyTok(tk,words){
  const b=fzBudget(tk.length); let best=0;
  for(const w of words){
    if(b){ const d=Math.min(osa(tk,w,b), w.length>tk.length+b?osa(tk,w.slice(0,tk.length),b):b+1); if(d<=b) best=Math.max(best,d===1?5:3); }
    if(best<2&&(tk.length>=4||tk.length===3&&w.length<=7)&&w.length>tk.length&&subseq(tk,w)) best=2;
    if(best===5) break;
  }
  return best;
}
const initials=n=>(norm(n).match(/[a-z0-9]+/g)||[]).map(w=>w[0]).join('');
function searchTools(q){
  q=q.trim(); if(!q) return [];
  const tokens=(norm(q).match(/[a-z0-9]+/g)||[]).map(t=>INFL[t]||t).filter(t=>!STOP.has(t)); if(!tokens.length) return [];
  const mins=tokens.map((_,i)=>i<tokens.length-1?2:1);
  const out=[];
  for(const x of IDX){
    const ctx=SEARCH.ctx[x.t.id];
    if(ctx && !tokens.some(tk=>ctx.some(c=>c.startsWith(tk))) && !ctx.every(c=>tokens.includes(c))) continue;
    if((x.t.id==='pdf_delete_pages'||x.t.id==='pdf_reorder_pages') && !((tokens.length===1&&'pdf'.startsWith(tokens[0]))||tokens.includes('page')||tokens.includes('pages'))) continue;
    const all=new Set([...x.name,...x.cat,...x.desc,...x.kw,...x.id]);
    const acr=tokens.length===1&&tokens[0].length>=3&&initials(x.t.n)===tokens[0];
    if(!acr&&!tokens.every((tk,i)=>[...group(tk)].some(g=>all.has(g))||pref(tk,all,mins[i])||fuzzyTok(tk,all))) continue;
    let s=0;
    tokens.forEach((tk,i)=>{const g=group(tk),has=set=>[...g].some(v=>set.has(v));
      s+=x.name.has(tk)?20:x.cat.has(tk)?16:x.desc.has(tk)?13:x.kw.has(tk)?11:has(x.name)?6:has(x.cat)?4:has(x.desc)?3:has(x.kw)?2:pref(tk,x.name,mins[i])?10:pref(tk,x.cat,mins[i])?8:acr?0:fuzzyTok(tk,x.name)?fuzzyTok(tk,x.name)+2:fuzzyTok(tk,all)||1;});
    if(acr) s+=30;
    if((SEARCH.kw[x.t.id]||[]).some(k=>norm(k)===norm(q))) s+=15;
    if(norm(x.t.n)===norm(q)) s+=40;
    if(tokens.every(tk=>[...group(tk)].some(g=>x.name.has(g)))) s+=10; /* proposed: a tool whose name matches beats keyword-only hits ("pdf" no longer leads with the image converter) */
    out.push([s,x.t]);
  }
  return onePage(out.sort((a,b)=>b[0]-a[0]).map(r=>r[1]));
}
/* Two names for the same page are one result. */
const onePage=list=>[...new Set(list.map(t=>BYID[SAME[t.id]]||t))];
const SETTINGS_INDEX=[['Launcher shortcut','launcher'],['Clipboard history','clipboard'],['Snippets','clipboard'],['Theme and glass','general'],['Open at login','general'],['Permissions','permissions'],['Speech model','dictation'],['Screenshot shortcut','screenshots'],['Window layouts','windows'],['Eye rest reminders','ergonomics'],['Storage checks','storage'],['AI agents and MCP','agents'],['License','general']];
/* Settings search, as today: every typed word must match; label exact 6, label prefix 4, section exact 3,
   section prefix 2, help prefix (3+ letters) 1. Switch settings show whether they are on. */
function setRow(sec,label){
  const want=norm(label).replace(/\s*\(.*\)$/,''), all=[];
  const walk=rows=>rows.forEach(r=>{ if(r[0]==='expand') walk(r[3]); else all.push(r); });
  (SET[sec]&&SET[sec].cards||[]).forEach(c=>walk(c[1]));
  return all.find(r=>typeof r[1]==='string'&&norm(r[1].replace(/<[^>]+>/g,'')).startsWith(want.slice(0,Math.max(5,want.length-3))));
}
function setSearch(q){
  const words=norm(q).slice(0,120).split(/\s+/).filter(Boolean); if(!words.length) return [];
  const out=[];
  SETTINGS_INDEX.forEach(([label,sec])=>{ if(!SET[sec]) return; const r=setRow(sec,label), L=norm(label).match(/[a-z0-9&]+/g)||[], K=norm(SET[sec].t).match(/[a-z0-9&]+/g)||[], H=norm(r&&typeof r[2]==='string'?r[2].replace(/<[^>]+>/g,''):'').match(/[a-z0-9]+/g)||[];
    let s=0; for(const w of words){ const v=L.includes(w)?6:L.some(x=>x.startsWith(w))?4:K.includes(w)?3:K.some(x=>x.startsWith(w))?2:w.length>=3&&H.some(x=>x.startsWith(w))?1:fuzzyTok(w,L)?2:fuzzyTok(w,K)?1:0; if(!v) return; s+=v; }
    out.push({label,sec,s,on:r&&r[0]==='tg'?(!!r[3]&&!(r[5]&&!pgOk(r[5]))):null}); });
  return out.sort((a,b)=>b.s-a.s);
}
const MAC_FEATURES=[['Clipboard & snippets','History of what you copy, and ;keyword snippets, from any app','⌘⌥V','clipboard'],['Launcher','Find apps, tools, snippets and settings from any app','⌃⌥Space','launcher'],['Screenshots','The screenshot shortcut and the capture bar','⌘⇧6','screenshots'],['Dictation','Hold a key and talk to type in any app','Hold ⌥','dictation'],['Windows & desktops','Snap windows to halves and corners; name and switch desktops','⌃⌥←','windows'],['Ergonomics','Reminders to rest your eyes, move and drink water while you work','','ergonomics']];
let palSel=0,palItems=[],palAll=false;
/* The field takes the focus a moment after the panel opens. Closed before that (Esc right behind ⌘K), it must not take
   it afterwards: the panel is only faded out, so its field would hold the focus unseen and every key would count as
   typing. Closing gives the focus back to what had it, or lets go of the field when that is gone. */
let palFocus=0, palFrom=null;
function openPal(){
  const a=document.activeElement; if(!$('#pal').classList.contains('on')) palFrom=a&&a!==document.body&&a.id!=='pin'?a:null;
  $('#pal').classList.add('on'); $('#scrim').classList.add('on'); $('#pin').value=''; palAll=false; palRender();
  clearTimeout(palFocus); palFocus=setTimeout(()=>{ if($('#pal').classList.contains('on')) $('#pin').focus(); },30); countButtons(); }
function closePal(){
  clearTimeout(palFocus); const from=palFrom, pin=$('#pin'); palFrom=null;
  $('#pal').classList.remove('on'); if(!$('#sheet').classList.contains('on')&&!$('#setup').classList.contains('on')) $('#scrim').classList.remove('on');
  if(pin&&document.activeElement===pin){ if(from&&from.isConnected&&from.getClientRects().length) from.focus({preventScroll:true}); else pin.blur(); } }
/* A tool is asked for by its shown name: every typed word is a word of it, or the letters run through it ("cleanup" is
   "Clean up storage"). */
function namedBy(q){ const words=norm(q).split(/\s+/).filter(Boolean), run=norm(q).replace(/[^a-z0-9]+/g,'');
  return t=>{ const name=norm(callOf(t)), own=name.split(/[^a-z0-9]+/); return words.every(w=>own.includes(w))||run.length>2&&name.replace(/[^a-z0-9]+/g,'').includes(run); }; }
function palRender(){
  const q=$('#pin').value, r=$('#presults'); palItems=[];
  if(!q.trim()){
    palItems=st.recent.slice(0,8).map(id=>({k:'tool',t:BYID[id]}));
    r.innerHTML=`<div class="rlabel">Recent</div>`+palItems.map((it,i)=>palRow(it,i)).join('');
  } else {
    const words=norm(q).split(/\s+/).filter(Boolean);
    const mf=MAC_FEATURES.filter(m=>words.every(w=>{ const ws=norm(m[0]+' '+m[1]).match(/[a-z0-9&]+/g)||[]; return ws.some(x=>x.startsWith(w))||fuzzyTok(w,ws); })).slice(0,3);
    const allSe=setSearch(q), se=palAll?allSe:allSe.slice(0,4);
    const tools=st.searchDown?[]:searchTools(q);
    // A tool with that name comes before the settings that mention it.
    const first=tools.some(namedBy(q)), found=tools.map(t=>({k:'tool',t})), rest=[...mf.map(m=>({k:'mac',m})),...se.map(s=>({k:'set',s})),...(allSe.length>se.length?[{k:'more',n:allSe.length}]:[])];
    palItems=first?[...found,...rest]:[...rest,...found];
    const toolRows=()=>{ h+=`<div class="rlabel">${mf.length||se.length?'Tools':`${tools.length} result${tools.length===1?'':'s'}`}</div>`+tools.map(()=>palRow(palItems[i],i++)).join(''); };
    let i=0, h='';
    if(first) toolRows();
    if(mf.length) h+=`<div class="rlabel">Mac features</div>`+mf.map(()=>palRow(palItems[i],i++)).join('');
    if(se.length) h+=`<div class="rlabel">Settings</div>`+se.map(()=>palRow(palItems[i],i++)).join('')+(allSe.length>se.length?palRow(palItems[i],i++):'');
    if(st.searchDown) h+=`<div class="pnone">Tool search is unavailable right now. Check that OfficeKit is ready, then try again. <a class="link acc" data-ok-retry>Retry</a></div>`;
    else if(tools.length){ if(!first) toolRows(); }
    else h+=`<div class="pnone"><b>No matching tools found</b><br>Can’t find what you need? Tell us what tool would help. <a class="link acc" data-act="psrequest" data-q="${esc(q.trim())}">Request this tool</a></div>`;
    r.innerHTML=h;
  }
  palSel=0; palMark();
}
function palRow(it,i){
  if(it.k==='mac') return `<button class="res" data-pi="${i}"><span class="well">${ico('keyboard')}</span><span class="tx"><b>${esc(it.m[0])}</b><span>${esc(it.m[1])}</span></span><span class="g">${esc(it.m[2])}</span></button>`;
  if(it.k==='set') return `<button class="res" data-pi="${i}"><span class="well">${ico('gear')}</span><span class="tx"><b>${esc(it.s.label)}</b><span>Settings › ${esc(SET[it.s.sec].t)}</span></span>${it.s.on===null?'':`<span class="g">${it.s.on?'On':'Off'}</span>`}</button>`;
  if(it.k==='more') return `<button class="res" data-pi="${i}"><span class="well">${ico('gear')}</span><span class="tx"><b>Show all ${it.n} settings</b></span></button>`;
  const t=it.t;
  return `<button class="res" data-pi="${i}"><span class="well">${ico(toolIcon(t))}</span><span class="tx"><b>${esc(t.n)}</b><span>${esc(t.d)}</span></span><span class="g">${esc(groupOf(t))}</span></button>`;
}
function palMark(){ $$('.res',$('#presults')).forEach((b,i)=>b.setAttribute('aria-selected',i===palSel)); const s=$(`.res[data-pi="${palSel}"]`); s&&s.scrollIntoView({block:'nearest'}); }
function palGo(i){
  const it=palItems[i]; if(!it) return;
  if(it.k==='more'){ palAll=true; palRender(); return; }
  closePal();
  if(it.k==='tool') openToolNav(it.t.id);
  else if(it.k==='set'){ const go=()=>settingsAt(it.s.sec,it.s.label); if(st.view==='settings') go(); else { st.sset=it.s.sec; navTo('settings'); setTimeout(go,260); } }
  else { st.sset=it.m[3]; if(st.view==='settings') renderSettings(it.m[3]); else navTo('settings'); }
}
document.addEventListener('click',e=>{ if(e.target.closest('[data-ok-retry]')){ st.searchDown=false; palRender(); } });

/* ── activation (the unlock flow) ── */
function sheet(html,wide){ const s=$('#sheet'); s.className='sheet on'+(wide?' wide':''); s.innerHTML=html; hydrate(s); $('#scrim').classList.add('on'); countButtons(); }
function closeSheet(){ $('#sheet').classList.remove('on'); $('#scrim').classList.remove('on'); countButtons(); }
function activate(forWhat){
  st.pending=forWhat||null;
  // While the launch check runs the action waits; settleLic() carries it on, or opens this page, once it is known.
  if(st.lic==='checking'){ st.awaitLic=true; return; }
  if(st.view==='activate'){ renderActivate(); return; }
  nav({view:'activate'});
}
function renderActivate(){
  const p=st.pending;
  crumbs([['Activate OfficeKit']]);
  const why=p&&p.label?`<div class="unlockfor"><span class="well">${ico(p.icon||'lock')}</span><span>${esc(p.label)} opens as soon as you’re done.</span></div>`:'';
  $('#v-activate').innerHTML=`<div class="actpage"><div class="acard" id="acard">
    <div class="amark"><svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#icon"/></svg><span class="aseal" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6.5 12.5l3.5 3.5 7.5-8"/></svg></span></div>
    <div class="ahead"><h1>Activate OfficeKit</h1><p>Use the email you bought with and the license key we sent you.</p></div>
    <div class="aform">${why}
      <div class="fields">
        <div class="fld"><label for="a-email">Purchase email</label><div class="input"><input id="a-email" type="email" placeholder="you@example.com" autocomplete="off" value=""></div></div>
        <div class="fld"><label for="a-key">License key</label><div class="input"><input id="a-key" class="mono" placeholder="OKIT-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false"></div><div class="help">Try any key to activate. A key with FULL shows the device limit, OFF shows offline.</div></div>
      </div>
      <p class="amsg" id="amsg" role="status" aria-live="polite"></p>
      <button class="btn primary awide" id="a-go">Activate license</button>
      <p class="afoot">No license key yet? <a class="link" data-act="buy">Buy now ↗</a><br>Calculators, converters and developer tools stay free either way.</p>
    </div></div></div>`;
  hydrate($('#v-activate'));
  setScene('activate'); countButtons();
  setTimeout(()=>{ const e=$('#a-email'); e&&!$('#v-activate').contains(document.activeElement)&&e.focus({preventScroll:true}); },60); // never out of a field already in use
}
const UNLOCKED=[['PDF','pdf'],['Images','img'],['Audio','mic'],['Storage','disk'],['Privacy','shield'],['Finance','money']];
async function doActivate(){
  const e=$('#a-email').value.trim(), k=$('#a-key').value.trim().toUpperCase(), m=$('#amsg'), b=$('#a-go');
  m.className='amsg';
  if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)){ m.className='amsg err'; m.textContent='Enter the email you bought OfficeKit with.'; return; }
  if(k.length<8){ m.className='amsg err'; m.textContent='Enter your license key. It is in the email we sent after you bought OfficeKit.'; return; }
  b.innerHTML='<span class="spin"></span>Checking…'; b.classList.add('busy');
  await sleep(900);
  b.classList.remove('busy'); b.textContent='Activate license';
  if(k.includes('FULL')){ m.className='amsg err'; m.innerHTML='All device slots for this license are in use. Deactivate OfficeKit on another Mac, then try again. <a class="link">Manage devices ↗</a>'; return; }
  if(k.includes('OFF')){ m.className='amsg err'; m.textContent='OfficeKit could not reach the license server. Check the internet connection and try again.'; return; }
  setLic('active',true); activated();
}
/* The success moment: the form folds away, a seal lands on the logo, and what just opened rises in. */
function activated(){
  const c=$('#acard'), p=st.pending, paid=TOOLS.filter(t=>!t.free).length;
  const form=$('.aform',c), head=$('.ahead',c), rm=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const after=`<div class="aopen">${UNLOCKED.map((u,i)=>`<span class="achip" style="--i:${i}"><span class="well">${ico(u[1])}</span>${u[0]}</span>`).join('')}</div>
    <button class="btn primary awide" id="a-cont" data-act="actcontinue">${p&&p.label?'Continue to '+esc(p.label):'Continue'}</button>
    ${p?'':'<p class="afoot"><a class="link" data-act="actagents">Let your AI agents use OfficeKit</a></p>'}`;
  let fade=null;
  const finish=()=>{
    form.outerHTML=`<div class="adone">${after}</div>`;
    head.innerHTML=`<h1>OfficeKit is activated</h1><p>${LIC.used} of ${LIC.allowed} Macs on your license are in use. ${paid} more tools are open now.</p>`;
    if(fade) fade.cancel();
    c.classList.add('done'); hydrate(c); countButtons();
    if(!rm) head.animate([{opacity:0,transform:'translateY(6px)',filter:'blur(4px)'},{opacity:1,transform:'none',filter:'blur(0)'}],{duration:420,easing:'cubic-bezier(.22,1,.36,1)'});
    setTimeout(()=>{ const b=$('#a-cont'); b&&b.focus({preventScroll:true}); },rm?0:700);
  };
  if(rm) return finish();
  fade=head.animate([{opacity:1},{opacity:0}],{duration:160,fill:'forwards'});
  form.style.overflow='hidden';
  form.animate([{height:form.offsetHeight+'px',opacity:1},{height:'0px',opacity:0}],{duration:320,easing:'cubic-bezier(.45,0,.15,1)',fill:'forwards'}).onfinish=finish;
}
function actContinue(){
  const p=st.pending; st.pending=null;
  back();
  if(p&&p.then) setTimeout(p.then,380);
}
function licenceDetails(){
  winAway(false);
  const a=unlocked();
  sheet(`<h2>License</h2><p class="sub">${a?'OfficeKit is activated on this Mac.':'OfficeKit is not activated on this Mac.'}</p>
  <dl class="dl"><dt>Status</dt><dd>${a?'<span class="chip-ok">Active</span>':'<span class="chip-n">Not activated</span>'}</dd><dt>Edition</dt><dd>${a?'Personal':'Free tools'}</dd><dt>Devices</dt><dd>${a?`${LIC.used} of ${LIC.allowed} in use`:'—'}</dd><dt>Last checked</dt><dd>${a?'Today 09:41':'—'}</dd><dt>Works offline</dt><dd>${a?'Until 16 Feb 2027':'—'}</dd><dt>Activation ID</dt><dd class="mono">${a?'act_7Q2K…9F1':'—'}</dd></dl>
  <div class="acts">${a?'<a class="link red" data-act="deactivate">Deactivate this Mac…</a><button class="btn" data-act="copydetails">Copy details</button>':'<a class="link" data-act="buy">Buy now ↗</a><button class="btn" data-act="activate">Activate…</button>'}<button class="btn primary" data-act="close">Close</button></div>`);
  setScene('licence');
}
function deactivate(){
  sheet(`<h2>Deactivate this Mac?</h2><p class="sub">This frees one device slot on your license. OfficeKit stays installed and the free tools keep working. You can activate again with the same key.</p>
  <div class="acts"><button class="btn" data-act="close">Cancel</button><button class="btn danger" data-act="dodeactivate">Deactivate</button></div>`);
}
/* The paid gate: free version may look, any further action asks to activate. */
function gate(label,icon,then){ if(unlocked()) return true; activate({label,icon,then}); return false; }

/* ── settings ── */
const SET={
  general:{t:'General',g:'OfficeKit',cards:[
    ['Startup',[['tg','Open at login','',true],['tg','Restart after a crash','Reopens OfficeKit if it quits unexpectedly',true]]],
    ['Appearance',[['sel','Theme','',['Follow macOS','Light','Dark']],['sel','Glass','How see-through panels are',['Clear','Tinted','Solid'],1]]],
    ['Finder',[['tg','Open in OfficeKit','Adds “Open in OfficeKit” to the Finder menu for files',true]]],
    ['License',[['lic']]],
    ['Setup',[['setup']]]]},
  storage:{t:'Storage',g:'OfficeKit',cards:[['Checks',[['tg','Check automatically','Looks for space you can free up',true],['sel','How often','',['Daily','Weekly','Monthly'],1],['sel','Tell me when free space is below','',['10 GB','20 GB','50 GB'],1],['sel','Tell me when I can free more than','',['5 GB','10 GB','20 GB'],1],['sel','Downloads count as old after','',['30 days','90 days','1 year'],1]]],['Free up space',[['open','What’s using space, and what you can free now','storage_analyzer']]]]},
  permissions:{t:'Permissions',g:'OfficeKit',cards:[['What OfficeKit can use',[['perm','Microphone','Speech to text, Meeting Notes, Speech Coach',true],['perm','App control','Window layouts, snippets, pasting from the launcher',true],['perm','Screen Recording','Screenshots and Copy text',false],['perm','Calendar (optional)','Meeting countdowns',false]]]]},
  agents:{t:'AI agents',g:'OfficeKit',cards:[['Agent skill',[['tg','Claude Code','Install the OfficeKit skill so agents run tools on this Mac',true],['tg','Codex','',false]]],['Connect through MCP',[['mcp']]],['What agents can use',[['tg','PDF and documents','',true],['tg','Images','',true],['tg','Text and data','',true],['tg','Calculators and converters','',true],['tg','Network','',false],['tg','Privacy','',true]]]]},
  clipboard:{t:'Clipboard & snippets',g:'Mac features',cards:[['Clipboard history',[['tg','Capture history','Keeps text, images and links you copy',true],['keys','Open clipboard history',['⌘','⌥','V']],['sel','Pause','',['Off','15 minutes','1 hour','Until I resume']],['sel','Keep','',['200 clips','500 clips','1,000 clips'],1],['val','Skip these apps','1Password, Keychain Access']]],['Snippets',[['tg','Expand keywords','Type ;addr in any app to insert your address',true],['keys','Open snippets',['⌘','⌥','S']]]],['Browse',[['open','Your clips, boards and snippets','clipboard_manager']]]]},
  launcher:{t:'Launcher',g:'Mac features',cards:[['Launcher',[['tg','Use the launcher','',true],['keys','Shortcut',['⌃','⌥','Space']],['val','Show in results','Apps · Tools · Snippets']]],['Quick answers',[['tg','Calculator','Type 24*7+12',true],['tg','UUID','Type uuid',true],['tg','Password','Type pw 32',true]]],['Filter keys',[['val','All · Apps · Tools · Snippets','⌃1 · ⌃2 · ⌃3 · ⌃4']]]]},
  screenshots:{t:'Screenshots',g:'Mac features',cards:[['Shortcut',[['sel','Capture a screenshot','',['⌘⇧6','⌃⇧S','Off']]]],['Capture bar',[['tg','Show the capture card','A small card in the corner after each screenshot',true],['tg','Compress automatically','',false],['sel','Close after','',['5 seconds','10 seconds','Never'],1],['tg','Keep originals','Restore or compare any time',true],['tg','Mask personal information in every new screenshot','',false],['sel','Corner','',['Bottom right','Bottom left','Top right']]]],['Edit',[['open','Annotate, crop, blur and copy text from an image','screenshot_editor']]]]},
  dictation:{t:'Dictation',g:'Mac features',cards:[['Speech to text',[['tg','Speech to text','Hold the key, speak, let go: the text is typed where you are',true],['sel','Hold this key','',['Left Option','Right Option','Fn']],['sel','Spoken language','',['English','Auto-detect']],['val','Speech model','Parakeet v3 · 560 MB · downloaded']]],['Smart dictation',[['tg','Remove filler words','',true],['tg','Fix punctuation','',true],['tg','Use my dictionary','',true]]],['Transcript history',[['sel','Auto-clear after','',['7 days','30 days','90 days'],1]]],['Tools that use speech',[['open','Speech to text history, dictionary and models','voice_transcription'],['open','Meeting notes','meeting_notes','Records a call and writes notes with action items'],['open','Speech Coach','speech_coach','Pace, filler words and Listen In practice']]]]},
  windows:{t:'Windows & desktops',g:'Mac features',cards:[['Window layouts',[['tg','Window layouts','Move and resize windows with shortcuts',true],['tg','Snap while dragging','Drag a window to an edge',true],['tg','Desktops in the menu bar','',false],['sel','Gap between windows','',['0 px','4 px','8 px'],2]]],['Everything about windows',[['open','Every layout and its shortcut, snapping, workspaces and ignored apps','window_layouts']]]]},
  ergonomics:{t:'Ergonomics',g:'Mac features',cards:[['Reminders',[['tg','Eye rest','Look away for 20 seconds every 20 minutes',true],['tg','Move','Stand up every hour',true],['tg','Water','',false],['tg','Meeting countdowns','Needs Calendar',false],['sel','Quiet hours','',['Off','After 18:00','After 20:00'],1]]]]}
};
function srow(r){
  const [k,a,b,c,d]=r;
  if(k==='tg') return `<div class="srow swrow" role="switch" aria-checked="${!!c}" tabindex="0"><span class="t"><b>${a}</b>${b?`<span>${b}</span>`:''}</span><span class="sw"></span></div>`;
  if(k==='sel') return `<div class="srow"><span class="t"><b>${a}</b>${b?`<span>${b}</span>`:''}</span><select aria-label="${esc(a)}">${c.map((o,i)=>`<option ${i===(d||0)?'selected':''}>${esc(o)}</option>`).join('')}</select></div>`;
  if(k==='keys') return `<div class="srow"><span class="t"><b>${a}</b><span>Click to record a new shortcut</span></span><span class="keys" tabindex="0" data-keys><span>${b.map(x=>`<span class="kc">${x}</span>`).join('')}</span></span></div>`;
  if(k==='open') return BYID[b]?`<div class="srow"><span class="t"><b>${a}</b>${c?`<span>${c}</span>`:''}</span><a class="link acc" data-tool="${b}">Open ${esc(BYID[b].n)}</a></div>`:'';
  if(k==='val') return `<div class="srow"><span class="t"><b>${a}</b></span><span class="val">${b}</span></div>`;
  if(k==='perm') return `<div class="srow"><span class="t"><b>${a}</b><span>${b}</span></span>${c?'<span class="chip-ok">Allowed</span>':'<a class="link acc">Allow…</a>'}</div>`;
  if(k==='lic') return `<div class="srow"><span class="t"><b>${unlocked()?'Activated':'Not activated'}</b><span>${unlocked()?licMacs():'Calculators, converters and developer tools are free'}</span></span><a class="link acc" data-act="licence">License details</a></div>`;
  if(k==='setup') return `<div class="srow"><span class="t"><b>Run setup again</b><span>Permissions, background features and the speech model</span></span>${st.setupDone?'<span class="chip-ok">Done</span>':'<span class="chip-warn">Not finished</span>'}<a class="link acc" data-act="setup">Run setup</a></div>`;
  if(k==='mcp') return `<div class="mcp">{\n  "mcpServers": {\n    "officekit": { "command": "/Applications/OfficeKit.app/Contents/MacOS/officekit-mcp" }\n  }\n}</div><div class="srow"><span class="t"><span>Paste this into Claude Code, Claude Desktop, Cursor or Codex.</span></span><a class="link acc" data-act="copymcp">Copy</a></div>`;
  return '';
}
function renderSettings(sec){
  sec=sec||'general'; st.sset=sec; const s=SET[sec];
  const nav=g=>Object.entries(SET).filter(([,v])=>v.g===g).map(([k,v])=>`<button class="ni" data-set="${k}" ${k===sec?'aria-current="page"':''}>${v.t}${k==='permissions'?'<span class="badge">2</span>':''}</button>`).join('');
  $('#v-settings').innerHTML=`<div class="settings"><nav class="snav"><div class="navlabel">OfficeKit</div>${nav('OfficeKit')}<div class="navlabel">Mac features</div>${nav('Mac features')}</nav>
  <div>${sec==='agents'?renderAgents():`<div class="pagehead"><div><h1>${s.t}</h1></div></div>${s.cards.map(([h,rows])=>`<div class="scard"><h2>${h}</h2>${rows.map(srow).join('')}</div>`).join('')}`}</div></div>`;
  crumbs([['Settings']]);
  if(st.view!=='settings') show('settings');
}

/* ── setup wizard (3 steps) ── */
let setupStep=1;
function setup(step){
  setupStep=step||1; winAway(false); const s=$('#setup');
  const dots=`<div class="dots">${[1,2,3].map(i=>`<i class="${i===setupStep?'on':''}"></i>`).join('')}</div>`;
  let body='',foot='';
  if(setupStep===1){
    body=`<h2>What OfficeKit needs, and why</h2><p class="sub">Each permission turns on a few features. You can skip any and allow it later in Settings.</p><div class="rows">
    ${[['Microphone','Speech to text','Meeting Notes','Speech Coach'],['App control','Window layouts','Snippets','Paste from the launcher'],['Screen Recording','Screenshots','Copy text'],['Calendar (optional)','Meeting countdowns']].map((p,i)=>`<div class="srow"><span class="t"><b>${p[0]}</b><span class="need">${p.slice(1).map(n=>`<span>${n}</span>`).join('')}</span></span>${i<1?'<span class="chip-ok">Allowed</span>':'<a class="link acc" data-allow>Allow…</a>'}</div>`).join('')}</div>`;
    foot=`${dots}<a class="link" data-setup="2">Skip for now</a><button class="btn primary" data-setup="2">Continue</button>`;
  } else if(setupStep===2){
    body=`<h2>Choose what runs in the background</h2><p class="sub">These work in every app. Click a shortcut to change it.</p><div class="rows">
    ${[['Launcher',['⌃','⌥','Space']],['Clipboard history',['⌘','⌥','V']],['Window layouts',['⌃','⌥','←']],['Speech to text',['Hold','Left ⌥']]].map(r=>`<div class="srow swrow" role="switch" aria-checked="true" tabindex="0"><span class="t"><b>${r[0]}</b></span><span class="keys" data-keys><span>${r[1].map(x=>`<span class="kc">${x}</span>`).join('')}</span></span><span class="sw"></span></div>`).join('')}</div>
    <div class="swrow" role="switch" aria-checked="true" tabindex="0" style="margin-top:14px"><span>Open OfficeKit at login</span><span class="sw"></span></div>`;
    foot=`${dots}<button class="btn primary" data-setup="3">Continue</button>`;
  } else {
    body=`<h2>Download a speech model</h2><p class="sub">Speech to text and Meeting Notes run on this Mac with this model. Nothing is sent anywhere.</p><div class="rows" id="models">
    ${[['Parakeet v3','Recommended · fast and accurate in 25 languages','560 MB',1],['Whisper Large v3 Turbo','Best for accents and noisy rooms','1.6 GB'],['Whisper Small','Smaller and quicker, less accurate','466 MB'],['Whisper Base (English)','Smallest','142 MB']].map((m,i)=>`<div class="model" role="radio" aria-checked="${!!m[3]}" tabindex="0"><span class="rd"></span><span class="t"><b>${m[0]}</b><span>${m[1]}</span></span><span class="faint mono" style="font-size:12px">${m[2]}</span></div>`).join('')}</div>
    <div class="prog" id="mprog" hidden><i></i></div><p class="faint" id="mprogt" style="font-size:12.5px;margin-top:6px"></p>`;
    foot=`${dots}<a class="link" data-setup="done">Skip for now</a><button class="btn primary" id="mdl">Download</button>`;
  }
  s.innerHTML=`<div class="body">${body}</div><div class="foot">${foot}</div>`; s.classList.add('on'); $('#scrim').classList.add('on');
  setScene('setup'); countButtons();
}
function closeSetup(){ $('#setup').classList.remove('on'); $('#scrim').classList.remove('on'); countButtons(); }

/* ── desktop: window away / back, panels, quick controls, drawers, capture, HUD ── */
const DEMO=OfficeKitData.source!=='real';
/* Only the sample can put its window away; the app's window is never emptied. */
function winAway(away){ $('#win').classList.toggle('away',DEMO&&away); }
const APPS=[['Safari','oklch(62% .15 240)','globe'],['Mail','oklch(62% .15 240)','bell'],['Notes','oklch(80% .14 90)','text'],['Calendar','oklch(60% .2 25)','cal'],['Finder','oklch(65% .13 230)','folder'],['System Settings','oklch(55% .01 270)','gear'],['Messages','oklch(65% .17 150)','bell'],['Preview','oklch(62% .12 230)','img'],['Slack','oklch(52% .18 320)','apps'],['Xcode','oklch(60% .15 250)','code']];
const SNIPS=[['Home address',';addr','Personal','14 Orchard Lane, Bristol BS1 4DJ'],['Email sign-off',';sig','Work','Best wishes,\nSam Patel'],['Meeting link',';zoom','Work','https://meet.example.com/sam-patel'],['Invoice reminder',';inv','Work','Hi {name}, a quick reminder that invoice {number} is due on {date}.'],['Bank details',';bank','Personal','Sort code 04-00-04 · Account 12345678']];
const CLIPS=[['text','Q4 board pack — final numbers attached','Mail','2 min'],['link','https://docs.example.com/roadmap-2027','Safari','6 min'],['img','Screenshot 2026-12-18 at 10.31','Screenshot','9 min'],['text','SELECT id, name FROM accounts WHERE active = 1;','Xcode','24 min',true],['text','Thanks, that works for me. Talk Thursday.','Messages','1 h'],['dict','Remind the team the review moved to Thursday at two','Dictation','2 h'],['link','https://maps.example.com/?q=Bristol+Temple+Meads','Safari','3 h']];
let panelSel=0,lfilter='All',cfilter='All',sfilter='All',panelItems=[];
function openPanel(id){
  ['launcher','clip','snip'].forEach(p=>$('#'+p).classList.toggle('on',p===id)); closeQC();
  const q=$('#'+(id==='launcher'?'lq':id==='clip'?'cq':'sq')); q.value=''; panelRender(id); setTimeout(()=>q.focus(),30);
  setScene(id==='launcher'?'launcher':id==='clip'?'clipboard':'snippets'); countButtons();
}
function closePanels(){ ['launcher','clip','snip'].forEach(p=>$('#'+p).classList.remove('on')); }
const openPanelId=()=>['launcher','clip','snip'].find(p=>$('#'+p).classList.contains('on'));
/* calc:start */
// Arithmetic for the quick answer, parsed here: the app's CSP allows no code from strings.
function calcExpr(q){
  if(!/^[\d\s.+\-*/()%^]+$/.test(q)||!/[+\-*/^%]/.test(q)) return null;
  const tk=q.match(/\d*\.?\d+|[-+*/%^()]/g)||[]; let i=0;
  const num=()=>{ const t=tk[i]; if(t==='-'||t==='+'){ i++; const v=num(); return t==='-'?-v:v; } if(t==='('){ i++; const v=sum(); if(tk[i++]!==')') throw 0; return v; } if(!/^[\d.]/.test(t||'')) throw 0; i++; return +t; };
  const pow=()=>{ const b=num(); if(tk[i]==='^'){ i++; return b**pow(); } return b; };
  const prod=()=>{ let v=pow(); while(['*','/','%'].includes(tk[i])){ const o=tk[i++], r=pow(); v=o==='*'?v*r:o==='/'?v/r:v%r; } return v; };
  const sum=()=>{ let v=prod(); while(tk[i]==='+'||tk[i]==='-'){ const o=tk[i++], r=prod(); v=o==='+'?v+r:v-r; } return v; };
  try{ const v=sum(); return i===tk.length&&Number.isFinite(v)?+v.toFixed(10):null; }catch{ return null; }
}
/* calc:end */
const uuid=()=>crypto.randomUUID?crypto.randomUUID():'6f1c2a8e-4b7d-4e19-9a3c-2d5e8f0b7a61';
function genPw(n,sym=true){ const a='abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'+(sym?'!@#$%^&*-_=+':''), r=new Uint32Array(n); crypto.getRandomValues(r); return [...r].map(x=>a[x%a.length]).join(''); }
function panelRender(id){
  if(id==='launcher'){
    const q=$('#lq').value.trim(), F=['All','Apps','Tools','Snippets'];
    $('#lchips').innerHTML=F.map((f,i)=>`<button aria-pressed="${f===lfilter}" data-lf="${f}">${f}<small>⌃${i+1}</small></button>`).join('');
    let items=[];
    const nq=norm(q);
    const apps=APPS.filter(a=>!q||norm(a[0]).includes(nq)).map(a=>({k:'app',a}));
    const tools=(q?searchTools(q):st.recent.map(i=>BYID[i])).slice(0,8).map(t=>({k:'tool',t}));
    const snips=SNIPS.filter(s=>!q||norm(s[0]+s[1]).includes(nq)).map(s=>({k:'snip',s}));
    const lay=q&&/left|right|half|max|center|centre/.test(nq)?[{k:'lay',n:/left/.test(nq)?'Left half':/right/.test(nq)?'Right half':/max/.test(nq)?'Maximize':'Center'}]:[];
    if(lfilter==='All') items=[...(q?[]:[]),...lay,...apps.slice(0,q?4:3),...tools.slice(0,q?6:3),...snips.slice(0,q?3:2)];
    else if(lfilter==='Apps') items=apps; else if(lfilter==='Tools') items=tools; else items=snips;
    let quick='';
    const c=calcExpr(q), m=/^pw\s*(\d{1,3})?$/i.exec(q);
    if(c!==null){ quick=`<div class="calcrow"><span class="ex">${esc(q)} =</span><span class="eq">${c.toLocaleString('en-GB',{maximumFractionDigits:8})}</span><span class="faint" style="font-size:12px">↩ copy</span></div>`; panelItems=[{k:'copy',v:String(c)},...items]; }
    else if(/^uuid$/i.test(q)){ const u=uuid(); quick=`<div class="calcrow"><span class="ex">UUID</span><span class="eq mono" style="font-size:16px">${u}</span></div>`; panelItems=[{k:'copy',v:u},...items]; }
    else if(m){ const p=genPw(Math.min(128,Math.max(8,+(m[1]||20)))); quick=`<div class="calcrow"><span class="ex">Password · ${p.length}</span><span class="eq mono" style="font-size:15px">${esc(p)}</span></div>`; panelItems=[{k:'copy',v:p},...items]; }
    else panelItems=items;
    const rows=items.map((it,i)=>{ const n=i+(quick?1:0)+1, nk=n<=9?`⌘${n}`:'';
      if(it.k==='app') return `<button class="prow2" data-pi="${n-1}"><span class="well app" style="background:${it.a[1]}">${ico(it.a[2])}</span><span class="tx"><b>${it.a[0]}</b><span>${q?'Application':'Recent · Application'}</span></span><span class="nk">${nk}</span></button>`;
      if(it.k==='tool'){ return `<button class="prow2" data-pi="${n-1}"><span class="well">${ico(toolIcon(it.t))}</span><span class="tx"><b>${esc(it.t.n)}</b><span>${esc(it.t.c)} · OfficeKit</span></span><span class="nk">${nk}</span></button>`; }
      if(it.k==='lay') return `<button class="prow2" data-pi="${n-1}"><span class="well">${ico('window')}</span><span class="tx"><b>${it.n}</b><span>Window layout · Safari</span></span><span class="nk">${nk}</span></button>`;
      return `<button class="prow2" data-pi="${n-1}"><span class="well">${ico('snip')}</span><span class="tx"><b>${esc(it.s[0])}</b><span>${esc(it.s[1])} · ${esc(it.s[2])}</span></span><span class="nk">${nk}</span></button>`; }).join('');
    $('#lrows').innerHTML=quick+(rows||(quick?"":`<div class="pnone">Nothing matches “${esc(q)}”.</div>`));
  } else if(id==='clip'){
    const F=['All','Text','Images','Links','Pinned','Dictation'], q=norm($('#cq').value.trim());
    $('#cchips').innerHTML=F.map(f=>`<button aria-pressed="${f===cfilter}" data-cf="${f}">${f}</button>`).join('');
    const map={Text:'text',Images:'img',Links:'link',Dictation:'dict'};
    panelItems=CLIPS.filter(c=>(cfilter==='All'?c[0]!=='dict':cfilter==='Pinned'?c[4]:c[0]===map[cfilter])&&(!q||norm(c[1]).includes(q))).map(c=>({k:'clip',c}));
    const freeClip=!canRun(BYID.clipboard_manager); if(freeClip) panelItems=panelItems.slice(0,5);
    $('#crows').innerHTML=panelItems.map((it,i)=>{const c=it.c;return `<button class="prow2" data-pi="${i}">${c[0]==='img'?'<span class="thumbimg"></span>':`<span class="well">${ico(c[0]==='link'?'link':c[0]==='dict'?'mic':'text')}</span>`}<span class="tx"><b>${esc(c[1])}</b><span>${esc(c[2])} · ${esc(c[3])} ago</span></span>${c[4]?`<span class="pin">${ico('star')}</span>`:''}<span class="nk">${i<9?'⌘'+(i+1):''}</span></button>`}).join('')+(freeClip?`<div class="lockcard">${ico('lock')}<span>The free version keeps your last 5 clips. Full history, pins, search and snippets come with the full version.</span><a class="link acc" data-act="activate-clip">Activate</a></div>`:'')||'<div class="pnone">Nothing here yet.</div>';
  } else {
    const folders=['All',...new Set(SNIPS.map(s=>s[2]))], q=norm($('#sq').value.trim());
    $('#schips').innerHTML=folders.map(f=>`<button aria-pressed="${f===sfilter}" data-sf="${f}">${f}</button>`).join('');
    if(!canRun(BYID.clipboard_manager)){ $('#srows').innerHTML=`<div class="lockcard">${ico('lock')}<span>Snippets are part of the full version. Activate to insert your saved text by keyword in any app.</span><a class="link acc" data-act="activate-clip">Activate</a></div>`; panelItems=[]; return; }
    panelItems=SNIPS.filter(s=>(sfilter==='All'||s[2]===sfilter)&&(!q||norm(s[0]+s[1]+s[3]).includes(q))).map(s=>({k:'snip',s}));
    $('#srows').innerHTML=panelItems.map((it,i)=>`<button class="prow2" data-pi="${i}"><span class="well">${ico('snip')}</span><span class="tx"><b>${esc(it.s[0])}</b><span>${esc(it.s[3].split('\n')[0])}</span></span><span class="g mono">${esc(it.s[1])}</span><span class="g">${esc(it.s[2])}</span></button>`).join('')||'<div class="pnone">No snippets match.</div>';
  }
  panelSel=0; panelMark();
}
function panelMark(){ const id=openPanelId(); if(!id) return; $$('.prow2',$('#'+id)).forEach(b=>b.setAttribute('aria-selected',+b.dataset.pi===panelSel)); }
function panelGo(i){
  const id=openPanelId(), it=panelItems[i]; if(!it) return;
  if(it.k==='copy'){ closePanels(); toast('Copied'); return; }
  if(it.k==='app'){ closePanels(); toast(`Opened ${it.a[0]}`); return; }
  if(it.k==='lay'){ closePanels(); toast(`Safari: ${it.n}`); return; }
  if(it.k==='tool'){ closePanels(); openToolNav(it.t.id); return; }
  if(it.k==='clip'){ closePanels(); toast('Pasted into Notes'); return; }
  if(it.k==='snip'){
    if(/\{\w+\}/.test(it.s[3])){
      const names=[...new Set(it.s[3].match(/\{(\w+)\}/g).map(x=>x.slice(1,-1)))];
      $('#srows').innerHTML=`<div class="fillin"><h3>Fill in snippet values</h3><p class="faint" style="font-size:12.5px;margin:2px 0 10px">${esc(it.s[0])}</p><div class="fields two">${names.map(n=>`<div class="fld"><label>${n}</label><div class="input"><input data-fill="${n}"></div></div>`).join('')}</div><div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px"><button class="btn" data-act="snipcancel">Cancel</button><button class="btn primary" data-act="snipinsert">Insert</button></div></div>`;
      $('[data-fill]',$('#srows')).focus(); countButtons(); return;
    }
    closePanels(); toast(`Inserted “${it.s[0]}”`);
  }
}
function qc(){
  const free=!canRun(BYID.clipboard_manager), q=$('#qc');
  const row=(ic,t,sub,on,k)=>`<div class="qrow" role="switch" aria-checked="${on}" tabindex="0" ${k?`data-qk="${k}"`:''}>${ico(ic)}<span class="t">${t}${sub?`<small>${sub}</small>`:''}</span>${free&&k!=='free'?`<span class="lockchip">${ico('lock')}</span>`:'<span class="sw"></span>'}</div>`;
  q.innerHTML=`<header><svg viewBox="0 0 1024 1024" aria-hidden="true"><use href="#icon"/></svg><b>OfficeKit</b><a class="link" data-act="pauseall">Pause all for 1 hour</a></header>
  <h3>Speech</h3>${row('mic','Speech to text','Hold Left Option',true,'stt')}${row('wave','Speech Coach','Your pace while you talk',false,'coach')}${row('user','Listen In','Solo practice: the coach listens, nothing is typed',false,'listen')}<div class="qrow" data-qk="rec">${ico('mic')}<span class="t">Meeting Recorder<small>Notes and action items after the call</small></span><a class="row-act" data-act="${free?'activate-rec':'record'}">Record</a></div>
  <h3>Desktop</h3>${row('window','Window layouts','⌃⌥← → and drag to an edge',true,'win')}${row('clip','Clipboard history','⌘⌥V',true,'clip')}${row('heart','Ergonomics','Eye rest in 12 min',true,'erg')}${row('apps','Desktops','',false,'desk')}
  <h3>Show in the menu bar</h3><div class="meters">${[['cpu','CPU',1],['gpu','GPU'],['temp','Temp'],['mem','RAM',1],['disk','Disk'],['net','Network'],['wifi','Bluetooth'],['batt','Battery']].map(m=>`<button class="mchip" aria-pressed="${!!m[2]}" data-meter="${m[0]}">${ico(m[0])}${m[1]}</button>`).join('')}</div>
  <div class="qfoot"><select aria-label="HUD position"><option>HUD at the bottom</option><option>HUD at the top</option></select><a class="link" data-act="allsettings">All settings ↗</a></div>`;
  q.classList.add('on'); const ok=$('#mb-ok'); if(ok) ok.setAttribute('aria-expanded','true'); setScene('qc');
}
function closeQC(){ $('#qc').classList.remove('on'); const ok=$('#mb-ok'); if(ok) ok.setAttribute('aria-expanded','false'); }
let drawerKind='cpu';
function drawer(kind,repaint){
  drawerKind=kind; const d=$('#drawer'), css=getComputedStyle(document.documentElement).getPropertyValue('--chart').trim();
  const cpu=kind==='cpu';
  d.style.right=cpu?'250px':'190px';
  const procs=[...M.procs].sort((a,b)=>b[1]-a[1]).slice(0,5);
  d.innerHTML=`<h3>${cpu?'CPU':'Memory'}<span class="num">${cpu?Math.round(M.cpu)+'%':Math.round(M.memUsed/M.memTot*100)+'%'}</span></h3>
  <svg viewBox="0 0 200 44" preserveAspectRatio="none" style="width:100%;height:56px;margin-top:6px">${spark(cpu?M.cpuH:M.cpuH.map(v=>55+v/4),100,css)}</svg>
  <div class="plist">${procs.map(p=>`<div class="prow"><span class="ap" style="background:${p[2]}"></span><b>${p[0]}</b><span class="v">${cpu?(p[1]*6).toFixed(1)+'%':p[1].toFixed(2)+' GB'}</span><button class="row-act" data-paid="quit" data-app="${p[0]}">Quit</button></div>`).join('')}</div>
  <div class="foot"><a class="link" data-act="checkagain">Check again</a><a class="link" data-act="allsettings">Settings ↗</a><a class="link">Activity Monitor ↗</a><a class="link" data-tool="storage_analyzer">Storage analyser ↗</a></div>`;
  if(!repaint){ d.classList.add('on'); closeQC(); setScene('drawer'); }
}
function capture(){
  const c=$('#capcard');
  c.innerHTML=`<div class="shot"><i style="left:12px;top:12px;width:60%;height:10px"></i><i style="left:12px;top:30px;width:80%;height:6px;opacity:.6"></i><i style="left:12px;top:42px;width:70%;height:6px;opacity:.6"></i><i style="left:12px;top:62px;width:40%;height:40px;background:oklch(70% .12 277 / .5)"></i><span class="size">1440×900 · 412 KB</span></div>
  <button class="x" data-act="capclose" aria-label="Close">${ico('x')}</button>
  <div class="ca"><button class="btn primary" data-act="capcopy">Copy</button><button class="btn" data-act="capedit">Edit</button></div>
  <div class="legend" style="margin-top:6px;justify-content:center"><span>⌘C copy</span><span>E edit</span><span>Right-click for more</span></div>`;
  c.classList.add('on'); setScene('capture');
}
let hudTimer=null;
async function hud(){
  const h=$('#hud'); if(h.classList.contains('on')) return;
  if(!gate('Speech to text','mic',()=>hud())) return;
  $('#hudlv').innerHTML='<i></i>'.repeat(14); $('#hudt').textContent='Getting mic ready…'; h.classList.add('on'); setScene('hud');
  await sleep(500); $('#hudt').textContent='Listening… let go of Option to stop';
  hudTimer=setInterval(()=>$$('#hudlv i').forEach(i=>i.style.height=(4+Math.random()*16)+'px'),110);
}
async function hudStop(cancel){
  const h=$('#hud'); if(!h.classList.contains('on')) return; clearInterval(hudTimer);
  if(cancel){ h.classList.remove('on'); return; }
  $('#hudt').textContent='Transcribing…'; $$('#hudlv i').forEach(i=>i.style.height='4px');
  await sleep(800); h.classList.remove('on'); toast('Typed: “Remind the team the review moved to Thursday at two.”');
}

/* ── scenes (review chrome) ── */
const SCENE_DESC={start:['Home','Returning user: favourites, where you left off, a slim drop bar, recent tools and this Mac'],homefirst:['Home (new user)','Just installed, not activated, nothing starred or run yet: a welcome, the big drop area and tools to star'],tools:['All tools','Every tool, grouped; paid ones open so you can look around first'],activity:['Activity','Long jobs and saved results'],settings:['Settings','OfficeKit and Mac features'],setup:['Setup','Runs once after the intro, and again from Settings › General'],activate:['Activate','A page in the window, opened from any paid action; Continue carries on with that action'],licence:['License details','From Settings › General, or the ? menu'],launcher:['Launcher','⌃⌥Space in any app: apps, tools, snippets, quick answers'],clipboard:['Clipboard history','⌘⌥V in any app'],snippets:['Snippets','⌘⌥S in any app; placeholders ask for values'],qc:['Quick controls','Click the OfficeKit icon in the menu bar'],drawer:['Menu-bar stats','Click a meter in the menu bar'],capture:['Capture bar','Appears after ⌘⇧6; hover for Copy and Edit'],hud:['Speech to text','Hold Left Option, speak, let go'],desktop:['Desktop','OfficeKit in the background'],intro:['First open','The approved intro; plays once after install'],tool:['Tool','']};
function setScene(k){
  if(!k) return;
  $$('#scenes button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.go===k));
  const d=SCENE_DESC[k]; if(d&&$('#caplbl')){ $('#caplbl').textContent=d[0]; $('#capdesc').textContent=d[1]; }
}
function go(k){
  if(k==='start'||k==='homefirst'){ const was=!!st.homeFirst, now=k==='homefirst'; homeState(now); k='start';
    /* A new user has not activated yet; Home puts back the licence that was chosen. */
    if(now&&!was){ HOME_SAMPLE.lic=($('#lic')||{value:st.lic}).value; setLic('locked',true); } else if(was&&!now&&HOME_SAMPLE.lic) setLic(HOME_SAMPLE.lic,true); }
  closeAll(); hist.length=0; backBtn();
  $('#intro').hidden=k!=='intro';
  if(['start','tools','activity','settings'].includes(k)){ winAway(false); if(k==='settings') renderSettings(st.sset); else { crumbs([[k==='start'?'Home':k==='tools'?'All tools':'Activity']]); show(k); render(); } return; }
  if(k==='intro'){ const f=$('#intro'); f.src='assets/officekit-intro.html'; setScene('intro'); return; }
  if(k==='setup') return setup(1);
  if(k==='activate'){ if(unlocked()) setLic('locked',true); return activate(null); }
  if(k==='licence') return licenceDetails();
  winAway(true);
  if(k==='launcher') openPanel('launcher'); else if(k==='clipboard') openPanel('clip'); else if(k==='snippets') openPanel('snip');
  else if(k==='qc') qc(); else if(k==='drawer') drawer('cpu'); else if(k==='capture') capture(); else if(k==='hud'){ setScene('hud'); hud(); setTimeout(()=>hudStop(),2600); }
  else setScene('desktop');
  countButtons();
}
function closeAll(){ closePanels(); closeQC(); $('#drawer').classList.remove('on'); closePal(); closeSheet(); closeSetup(); $('#capcard').classList.remove('on'); }

/* ── button count: every screen ≤ 3 (AGENTS.md) ── */
function visible(el){ if(!el||el.hidden||(el.closest('.abar')&&!el.closest('.abar.on'))) return false; const r=el.getBoundingClientRect(); if(!r.width||!r.height) return false; for(let e=el;e&&e!==document.body;e=e.parentElement){ const cs=getComputedStyle(e); if(cs.display==='none'||cs.visibility==='hidden'||+cs.opacity===0) return false; if(e.classList.contains('away')) return false; } return true; }
function countButtons(){
  if(!$('#count')) return; // the review caption is in the parity tests' fixture build only
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    let root;
    const overlay=['#sheet','#setup','#pal','#launcher','#clip','#snip','#qc','#drawer','#capcard'].map(s=>$(s)).find(e=>e.classList.contains('on'));
    if(overlay) root=overlay; else if(!$('#win').classList.contains('away')) root=$('#win'); else root=null;
    const n=root?$$('.btn',root).filter(b=>!b.closest('[aria-pressed]')&&b.getAttribute('role')!=='tab'&&visible(b)).length:0;
    const exempt=st.view==='tool'&&st.spec&&['pdf-editor','screenshot-editor'].includes(st.spec.custom)&&root===$('#win');
    const c=$('#count'); c.textContent=`Buttons: ${n}/3${exempt?' (editor, exempt)':''}`; c.classList.toggle('over',n>3&&!exempt);
    window.__buttons=n;
  }));
}
