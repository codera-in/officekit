/* ── What is already there, offered under a box you can also type in: data-sug holds the list as JSON. ── */
{
  let box=null, inp=null, at=-1;
  const shut=()=>{ if(box) box.hidden=true; if(inp) inp.setAttribute('aria-expanded','false'); at=-1; }, up=()=>box&&!box.hidden;
  const open=el=>{ inp=el; at=-1; const q=el.value.trim().toLowerCase(), xs=JSON.parse(el.dataset.sug||'[]').filter(x=>x.toLowerCase().includes(q)&&x.toLowerCase()!==q).slice(0,8);
    if(!xs.length) return shut();
    if(!box){ box=document.createElement('div'); box.id='sug'; box.className='sugbox tzhits'; box.setAttribute('role','listbox'); document.body.append(box); }
    box.innerHTML=xs.map(x=>`<button type="button" role="option" tabindex="-1" aria-selected="false"><b>${esc(x)}</b></button>`).join('');
    el.setAttribute('role','combobox'); el.setAttribute('aria-controls','sug'); el.setAttribute('aria-expanded','true');
    const r=el.closest('.input').getBoundingClientRect(), above=innerHeight-r.bottom<260&&r.top>innerHeight-r.bottom;
    box.style.cssText=`left:${r.left}px;min-width:${r.width}px;${above?`bottom:${innerHeight-r.top+4}px`:`top:${r.bottom+4}px`}`; box.hidden=false; };
  const take=b=>{ const el=inp; el.value=b.textContent; shut(); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true})); };
  document.addEventListener('focusin',e=>{ if(e.target.matches('input[data-sug]')) open(e.target); });
  document.addEventListener('focusout',e=>{ if(e.target===inp) shut(); });
  document.addEventListener('input',e=>{ if(e.isTrusted&&e.target.matches('input[data-sug]')) open(e.target); },true);
  document.addEventListener('pointerdown',e=>{ const b=up()&&e.target.closest&&e.target.closest('.sugbox button'); if(b){ e.preventDefault(); take(b); } },true);
  document.addEventListener('scroll',shut,true);
  window.addEventListener('keydown',e=>{ if(!up()||e.target!==inp) return; const bs=[...box.children];
    if(e.key==='Escape'){ e.preventDefault(); e.stopImmediatePropagation(); shut(); }
    else if(e.key==='Enter'&&at>=0){ e.preventDefault(); e.stopImmediatePropagation(); take(bs[at]); }
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'){ e.preventDefault(); at=(at+(e.key==='ArrowDown'?1:at<0?0:-1)+bs.length)%bs.length; bs.forEach((b,i)=>b.setAttribute('aria-selected',i===at)); } },true);
}
