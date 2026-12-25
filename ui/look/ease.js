/* ── Easier everywhere (owner, 2026-12-21): the same readout the charts use also names icon buttons, shows text that is cut
   off and says what a greyed-out button waits for; an answer copies when it is clicked; answers are named in plain words. ── */
const PLAIN={'Monthly EMI':'You pay each month','Total interest':'Interest you pay in total','Total payment':'You pay in total','Future balance':'You will have','Total invested':'You put in','Simple interest':'Interest',
  'Whole units required':'Units to sell before you make a profit','Contribution per unit':'Each sale adds','Revenue required':'Money those sales bring in','Annual depreciation':'Value lost each year','Total depreciable':'Value lost in total','Final book value':'Worth at the end',
  'Net amount':'Before tax','Gross amount':'With tax','Recommended hourly rate':'Charge per hour','Recommended day rate':'Charge per day','Gross annual revenue needed':'Bill this much a year',
  'Gross margin (profit ÷ revenue)':'Margin: profit as a share of the price','Markup (profit ÷ cost)':'Markup: profit as a share of the cost',
  'Mean':'Average','Median':'Middle value','Mode':'Most common value','Range':'Highest minus lowest','Minimum':'Lowest','Maximum':'Highest','Count':'How many','Standard deviation':'Typical distance from the average','Greatest common divisor':'Largest number that divides them all','Least common multiple':'Smallest number they all divide into','Simplified fraction':'Answer',
  'Principal':'Loan paid back','Remaining balance':'Still to pay','Depreciation':'Written off','Book value':'Still worth'};
/* The calculator's own words stay in the title, in the copy, and in saved and downloaded results. A loan costs interest; savings earn it. */
function plainAnswer(spec,el){
  $$('.kv .hero>span,.kv .row>span',el).forEach(x=>{ const t=x.textContent, p=spec.id==='compound_interest'&&t==='Total interest'?'Interest earned':PLAIN[t]; if(p){ x.textContent=p; x.dataset.tip=`Also called\n\t${t}`; } });
  if(/^(loan_emi|depreciation)$/.test(spec.id)) $$('th',el).forEach(x=>{ const p=PLAIN[x.textContent.trim()]; if(p){ x.dataset.tip=`Also called\n\t${x.textContent.trim()}`; x.textContent=p; } });
  $$('.kv .hero>b,.kv .row>b',el).forEach(x=>{ if(!x.textContent.trim()||x.textContent==='—') return; x.classList.add('nl-copy'); x.tabIndex=0; x.setAttribute('role','button'); x.setAttribute('aria-label',`Copy ${x.textContent}`); });
}
/* Five tools share the reminders page: each opens with its own reminder in view, once. */
let remShown='';
function showReminder(v,id){ const at=`${st.tool} ${id}`, r=id&&$('.pg-erow.hi',v); if(!r||remShown===at) return; remShown=at; r.scrollIntoView({block:'nearest'}); }
async function copyAnswer(b){
  if(b._t) return; const was=b.dataset.full||b.textContent;
  try{ if(typeof resultCopy==='function'&&OfficeKitData.source==='real') await resultCopy(was); else if(OfficeKitData.source==='real') await navigator.clipboard.writeText(was); else sampleClip(was); }
  catch(_){ toast('Could not copy. Try again.'); return; }
  b.classList.add('done'); b.setAttribute('aria-label','Copied'); // settings.css writes Copied beside the answer
  b._t=setTimeout(()=>{ b.classList.remove('done'); b.setAttribute('aria-label',`Copy ${b.textContent}`); b._t=0; },1400);
}
{
  const ICON='button,[role=button],a', words=b=>[...b.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())||[...b.children].some(c=>c.tagName!=='svg'&&!c.matches('.sr,.badge,.bdot,.kcs')&&c.textContent.trim());
  const cut=e=>{ const c=getComputedStyle(e); return e.scrollWidth>e.clientWidth+1&&c.overflowX!=='visible'&&c.textOverflow==='ellipsis'&&e.textContent.trim(); };
  let t=0, over=null;
  const say=el=>{
    if(el.closest('.nl-copy')) return null; // it says Copy, then Copied, beside itself
    const b=el.closest(ICON);
    if(b&&b.disabled&&b.closest('#abar')){ const s=($('#status')||{textContent:''}).textContent.trim(); return s?[b,s]:null; }
    if(b&&!words(b)){ const n=b.getAttribute('aria-label')||b.getAttribute('title'); if(b.hasAttribute('title')){ if(!b.hasAttribute('aria-label')) b.setAttribute('aria-label',b.title); b.dataset.name=b.title; b.removeAttribute('title'); } return n||b.dataset.name?[b,b.dataset.name||n]:null; }
    for(let e=el,i=0;e&&i<3;e=e.parentElement,i++) if(e.nodeType===1&&!e.matches('input,textarea,select,svg,.res *')&&cut(e)){ e.removeAttribute('title'); return [e,e.textContent.trim()]; }
    return null;
  };
  /* A disabled button gets no pointer events of its own, so the bar is asked what lies under the hand. */
  document.addEventListener('pointermove',e=>{
    if(e.pointerType==='touch'||e.buttons||!e.target.closest||e.target.closest('.nl-chart,.chart,.bar,.dv-chart,.treemap,#intro,[data-tip]')){ over=null; clearTimeout(t); return; }
    const off=e.target.closest('#abar')&&$$('#abar button:disabled').find(b=>{ const r=b.getBoundingClientRect(); return e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom; });
    const hit=say(off||e.target); if(!hit){ over=null; clearTimeout(t); return; }
    if(over===hit[0]){ if(over._up){ const r=over.getBoundingClientRect(); nlTip.show(hit[1],r.left+Math.min(r.width,innerWidth)/2,r.top); } return; }
    if(over) over._up=false; over=hit[0]; over._up=false; clearTimeout(t); const el=over;
    t=setTimeout(()=>{ if(over!==el||!el.isConnected) return; el._up=true; const r=el.getBoundingClientRect(); nlTip.show(hit[1],r.left+r.width/2,r.top); },350);
  });
  document.addEventListener('click',e=>{ clearTimeout(t); if(over) over._up=false; const b=e.target.closest&&e.target.closest('.nl-copy'); if(b&&!String(getSelection())) copyAnswer(b); });
  document.addEventListener('keydown',e=>{ if((e.key==='Enter'||e.key===' ')&&e.target.matches&&e.target.matches('.nl-copy')){ e.preventDefault(); copyAnswer(e.target); } });
}
