/* ── Window Layouts (the Rectangle replacement), and color helpers Color Reader shares. ── */
if(BYID.window_layouts) BYID.window_layouts.ic='window';

SPEC({
  id:'window_layouts',
  src:'src-tauri/src/window_manager.rs (27 layouts, Rectangle default shortcuts, gap, skip apps, restore, displays), src-tauri/src/global_desktop.rs (global shortcuts, edge drag)',
  lede:'Move and resize any app’s window with a shortcut, or drag it to an edge of the screen. Works in every app, on every display.',
  custom:'windows', layout:'form', tabs:['Layouts','Snapping','Workspaces','Ignored apps'], input:{kind:'live'}, fields:[], live:false,
  result:{kind:'stats',items:[]}
});

/* sRGB hex → OKLCH, for the third format line. */
function hexToOklch(hex){
  const n=parseInt(hex.slice(1),16), c=[(n>>16)&255,(n>>8)&255,n&255].map(v=>{ v/=255; return v<=.04045?v/12.92:Math.pow((v+.055)/1.055,2.4); });
  const l=.4122214708*c[0]+.5363325363*c[1]+.0514459929*c[2], m=.2119034982*c[0]+.6806995451*c[1]+.1073969566*c[2], s=.0883024619*c[0]+.2817188376*c[1]+.6299787005*c[2];
  const l_=Math.cbrt(l), m_=Math.cbrt(m), s_=Math.cbrt(s);
  const L=.2104542553*l_+.793617785*m_-.0040720468*s_, a=1.9779984951*l_-2.428592205*m_+.4505937099*s_, b=.0259040371*l_+.7827717662*m_-.808675766*s_;
  const C=Math.hypot(a,b), H=(Math.atan2(b,a)*180/Math.PI+360)%360;
  return `oklch(${(L*100).toFixed(1)}% ${C.toFixed(3)} ${Math.round(H)})`;
}
const lum=h=>{ const n=parseInt(h.slice(1),16); return (.299*((n>>16)&255)+.587*((n>>8)&255)+.114*(n&255))/255; };
const hexRgb=h=>{ const n=parseInt(h.slice(1),16); return `rgb(${(n>>16)&255}, ${(n>>8)&255}, ${n&255})`; };

/* ── Window Layouts ── */
const WL=[
  ['Halves',[['left-half','Left half',[0,0,.5,1],['⌃','⌥','←']],['right-half','Right half',[.5,0,.5,1],['⌃','⌥','→']],['top-half','Top half',[0,0,1,.5],['⌃','⌥','↑']],['bottom-half','Bottom half',[0,.5,1,.5],['⌃','⌥','↓']],['center-half','Center half',[.25,0,.5,1],null]]],
  ['Corners',[['top-left','Top left',[0,0,.5,.5],['⌃','⌥','U']],['top-right','Top right',[.5,0,.5,.5],['⌃','⌥','I']],['bottom-left','Bottom left',[0,.5,.5,.5],['⌃','⌥','J']],['bottom-right','Bottom right',[.5,.5,.5,.5],['⌃','⌥','K']]]],
  ['Thirds',[['first-third','First third',[0,0,1/3,1],['⌃','⌥','D']],['center-third','Center third',[1/3,0,1/3,1],['⌃','⌥','F']],['last-third','Last third',[2/3,0,1/3,1],['⌃','⌥','G']],['first-two-thirds','First two thirds',[0,0,2/3,1],['⌃','⌥','E']],['last-two-thirds','Last two thirds',[1/3,0,2/3,1],['⌃','⌥','T']]]],
  ['Fourths · new',[['first-fourth','First fourth',[0,0,.25,1],null],['second-fourth','Second fourth',[.25,0,.25,1],null],['third-fourth','Third fourth',[.5,0,.25,1],null],['last-fourth','Last fourth',[.75,0,.25,1],null],['first-three-fourths','First three fourths',[0,0,.75,1],null],['last-three-fourths','Last three fourths',[.25,0,.75,1],null]]],
  ['Sixths · new',[['top-left-sixth','Top left sixth',[0,0,1/3,.5],null],['top-center-sixth','Top center sixth',[1/3,0,1/3,.5],null],['top-right-sixth','Top right sixth',[2/3,0,1/3,.5],null],['bottom-left-sixth','Bottom left sixth',[0,.5,1/3,.5],null],['bottom-center-sixth','Bottom center sixth',[1/3,.5,1/3,.5],null],['bottom-right-sixth','Bottom right sixth',[2/3,.5,1/3,.5],null]]],
  ['Size',[['maximize','Maximize',[0,0,1,1],['⌃','⌥','↩']],['almost-maximize','Almost maximize',[.05,.05,.9,.9],null],['maximize-height','Maximize height',[.35,0,.3,1],['⌃','⌥','⇧','↑']],['center','Center',[.25,.2,.5,.6],['⌃','⌥','C']],['larger','Larger',[.12,.12,.76,.76],['⌃','⌥','=']],['smaller','Smaller',[.3,.3,.4,.4],['⌃','⌥','−']],['restore','Restore',[.2,.18,.46,.52],['⌃','⌥','⌫']]]],
  ['Move',[['move-left','Move left',[0,.25,.42,.5],null],['move-right','Move right',[.58,.25,.42,.5],null],['move-up','Move up',[.29,0,.42,.5],null],['move-down','Move down',[.29,.5,.42,.5],null]]],
  ['Displays',[['next-display','Next display',null,['⌃','⌥','⌘','→']],['previous-display','Previous display',null,['⌃','⌥','⌘','←']]]]
];
const WLBY=Object.fromEntries(WL.flatMap(g=>g[1]).map(x=>[x[0],x]));
const wlIcon=f=>f?`<svg viewBox="0 0 44 28" aria-hidden="true"><rect x=".75" y=".75" width="42.5" height="26.5" rx="3.5" class="o"/><rect x="${2.5+f[0]*39}" y="${2.5+f[1]*23}" width="${Math.max(2,f[2]*39)}" height="${Math.max(2,f[3]*23)}" rx="1.8" class="f"/></svg>`
  :`<svg viewBox="0 0 44 28" aria-hidden="true"><rect x=".75" y="3.75" width="24" height="17" rx="3" class="o"/><rect x="19.25" y="7.75" width="24" height="17" rx="3" class="o f2"/></svg>`;

BESPOKE.windows=(spec,v,t)=>{
  const ts=tstate(spec);
  ts.tab=ts.tab||'Layouts'; ts.gap=ts.gap??0; ts.front=ts.front||'normal'; ts.displays=ts.displays||2; ts.cycle=ts.cycle??true; ts.keys=ts.keys||{}; ts.win=ts.win||[.18,.12,.5,.62]; ts.home=[.18,.12,.5,.62];
  ts.rect=ts.rect||'running';
  ts.ws=ts.ws||[
    ['Coding',['⌃','⌥','1'],[['Xcode',[0,0,2/3,1]],['Safari',[2/3,0,1/3,.5]],['Terminal',[2/3,.5,1/3,.5]]],'With the Studio Display'],
    ['Writing',['⌃','⌥','2'],[['Pages',[.25,0,.5,1]],['Safari',[0,0,.25,1]],['Notes',[.75,0,.25,1]]],''],
    ['Calls',['⌃','⌥','3'],[['Zoom',[0,0,.5,1]],['Notes',[.5,0,.5,1]]],'']];
  const keysOf=id=>ts.keys[id]!==undefined?ts.keys[id]:WLBY[id][3];
  const kc=k=>k?`<span class="kcs">${k.map(x=>`<span class="kc">${x}</span>`).join('')}</span>`:'<span class="faint wl-none">Record shortcut</span>';
  const banner=()=>ts.rect==='running'
    ?`<div class="freeline" style="margin:0 0 16px">${ico('window')}<span><b style="color:var(--ink);font-weight:600">Rectangle is running.</b> Two apps on the same shortcuts fight over them. OfficeKit can bring over your Rectangle shortcuts, gap and ignored apps, then quit Rectangle and remove it from login items.</span><a class="link acc" data-wr="import">Switch from Rectangle</a></div>`
    :ts.rect==='done'?`<div class="freeline ok" style="margin:0 0 16px">${ico('check')}<span>Brought over 21 shortcuts, an 8 px gap and 2 ignored apps from Rectangle. Rectangle has quit and won’t open at login.</span><a class="link" data-wr="hide">Done</a></div>`:'';
  const demo=()=>`<div class="wdemo"><div class="wmenu"><b>Safari</b><span>File</span><span>Edit</span><span>View</span><span class="r">${ts.last?esc(WLBY[ts.last]?WLBY[ts.last][1]:ts.last):'Click a layout to try it'}</span></div><div class="warea" id="warea"><div class="wwin back" style="left:58%;top:30%;width:36%;height:56%"><i></i><i></i><i></i><span>Notes</span></div><div class="wwin front" id="wfront"><i></i><i></i><i></i><span>Safari</span></div></div></div>`;
  const placeDemo=(anim)=>{
    const a=$('#warea',v), w=$('#wfront',v); if(!a||!w) return;
    const W=a.clientWidth, H=a.clientHeight, g=ts.gap, f=ts.win, tiled=ts.tiled;
    let x=f[0]*W, y=f[1]*H, ww=f[2]*W, hh=f[3]*H;
    if(tiled&&g>0){ const L=f[0]<=.001?g:g/2, T=f[1]<=.001?g:g/2, R=f[0]+f[2]>=.999?g:g/2, B=f[1]+f[3]>=.999?g:g/2; x+=L; y+=T; ww-=L+R; hh-=T+B; }
    const to={left:x+'px',top:y+'px',width:ww+'px',height:hh+'px'};
    if(anim&&!RM.matches){ const r=w.getBoundingClientRect(), ar=a.getBoundingClientRect(); w.animate([{left:(r.left-ar.left)+'px',top:(r.top-ar.top)+'px',width:r.width+'px',height:r.height+'px'},to],{duration:320,easing:EASE_OUT}); }
    Object.assign(w.style,to);
  };
  const apply=id=>{
    const L=WLBY[id]; if(!L) return; const f=ts.win.slice();
    if(ts.front==='full'){ toast('Full-screen windows can’t be moved. Exit full screen first.'); return; }
    if(ts.front==='fixed'&&!['center','restore','move-left','move-right','move-up','move-down','next-display','previous-display'].includes(id)){ toast('This window can’t be resized, so it was left alone.'); return; }
    if((id==='next-display'||id==='previous-display')&&ts.displays===1){ toast('There is only one display.'); return; }
    if(id==='next-display'||id==='previous-display'){ toast(id==='next-display'?'Moved Safari to the Studio Display, same layout':'Moved Safari to the built-in display'); return; }
    let nf=L[2], tiled=!['center','larger','smaller','restore','almost-maximize','move-left','move-right','move-up','move-down','maximize-height'].includes(id);
    if(id==='center') nf=[(1-f[2])/2,(1-f[3])/2,f[2],f[3]];
    if(id==='larger') nf=[Math.max(0,f[0]-.05),Math.max(0,f[1]-.05),Math.min(1,f[2]+.1),Math.min(1,f[3]+.1)];
    if(id==='smaller') nf=[f[0]+.05,f[1]+.05,Math.max(.25,f[2]-.1),Math.max(.25,f[3]-.1)];
    if(id==='restore') nf=ts.home;
    if(id==='maximize-height') nf=[f[0],0,f[2],1];
    if(id==='move-left') nf=[0,f[1],f[2],f[3]]; if(id==='move-right') nf=[1-f[2],f[1],f[2],f[3]];
    if(id==='move-up') nf=[f[0],0,f[2],f[3]]; if(id==='move-down') nf=[f[0],1-f[3],f[2],f[3]];
    let label=L[1];
    if(ts.cycle&&(id==='left-half'||id==='right-half')&&ts.last===id){ const seq=[.5,2/3,1/3], i=(ts.cyc=((ts.cyc||0)+1)%3), w=seq[i]; nf=id==='left-half'?[0,0,w,1]:[1-w,0,w,1]; label=L[1]+' · '+['half','two thirds','one third'][i]; } else if(ts.last!==id) ts.cyc=0;
    ts.win=nf; ts.tiled=tiled; ts.last=id; ts.lastLabel=label;
    const r=$('.wmenu .r',v); if(r) r.textContent=label;
    placeDemo(true);
  };
  const sw=(on,b,s,k)=>`<div class="srow swrow" role="switch" aria-checked="${on}" tabindex="0"${k?` data-wk="${k}"`:''}><span class="t"><b>${b}</b>${s?`<span>${s}</span>`:''}</span><span class="sw"></span></div>`;
  const draw=()=>{
    let body='';
    if(ts.tab==='Layouts') body=`${demo()}${WL.map(g=>`<div class="sechead"><h2>${g[0].replace(' · new','')}${/new/.test(g[0])?' <span class="chip-n">New</span>':''}</h2></div><div class="wlgrid">${g[1].map(x=>`<div class="wl${ts.last===x[0]?' on':''}"><button class="wl-try" data-wl="${x[0]}">${wlIcon(x[2])}<b>${x[1]}</b></button><button class="wl-keys${ts.rec===x[0]?' rec':''}" data-wrec="${x[0]}" aria-label="Shortcut for ${x[1]}">${ts.rec===x[0]?'<span class="acc">Type a shortcut…</span>':kc(keysOf(x[0]))}</button></div>`).join('')}</div>`).join('')}
      <p class="faint" style="font-size:12.5px;margin-top:14px">Click a layout to try it on the window above. Click a shortcut to change it; Delete clears it. <a class="link" data-wr="reset">Reset to the standard shortcuts</a></p>`;
    else if(ts.tab==='Snapping') body=`${demo()}<div class="scard" style="max-width:none;margin-top:14px"><h2>While dragging</h2>
      ${sw(true,'Snap while dragging','Drag a window to an edge or corner; a preview shows where it will go')}
      ${sw(true,'Snap areas','Top edge maximizes · left and right edges take halves · corners take quarters · the bottom edge takes thirds, by where you let go')}
      ${sw(true,'Restore the size when dragged out','A tiled window goes back to its own size when you pull it away')}
      ${sw(false,'Hold ⌥ to snap','Snap only while Option is held, so ordinary drags stay ordinary')}</div>
      <div class="scard" style="max-width:none"><h2>Shortcuts</h2>
      ${sw(ts.cycle,'Repeat to cycle sizes','Press Left half again for two thirds, then one third','cycle')}
      ${sw(true,'Move to the next display at the edge','Right half on the right edge moves the window to the next display')}
      ${sw(false,'Move the pointer with the window','The pointer follows a window to another display')}</div>
      <div class="scard" style="max-width:none"><h2>Gaps</h2><div class="srow"><span class="t"><b>Gap between windows</b><span>Also kept from the screen edges</span></span><div class="rng"><input type="range" min="0" max="64" step="1" value="${ts.gap}" data-wgap aria-label="Gap between windows, 0 to 64 pixels"><output>${ts.gap} px</output></div></div></div>`;
    else if(ts.tab==='Workspaces') body=`<p class="muted" style="font-size:13.5px;margin:0 0 12px">A workspace puts several apps in their places with one shortcut, and opens any that are closed.</p><div class="wsgrid">${ts.ws.map((w,i)=>`<div class="card ws"><div class="wsmap">${w[2].map(a=>`<span style="left:${a[1][0]*100}%;top:${a[1][1]*100}%;width:${a[1][2]*100}%;height:${a[1][3]*100}%">${esc(a[0])}</span>`).join('')}</div><div class="wshead"><b>${esc(w[0])}</b>${kc(w[1])}</div><div class="faint" style="font-size:12.5px">${w[2].map(a=>esc(a[0])).join(' · ')}</div><div class="wsfoot">${w[3]?`<span class="chip-ok">${esc(w[3])}</span>`:'<span class="faint" style="font-size:12.5px">Shortcut only</span>'}<a class="row-act" data-wsa="${i}">Arrange now</a></div></div>`).join('')}</div>`;
    else body=`<div class="scard" style="max-width:none"><h2>Leave these apps alone</h2><div class="rlist">${[['Photoshop','Its panels move on their own'],['Zoom','While it’s in a call'],['System Settings','Fixed size']].map(a=>`<div class="li"><b>${a[0]}</b><span>${a[1]}</span><a class="link" data-wig>Remove</a></div>`).join('')}</div><p style="margin-top:10px"><a class="link acc" data-wig>Add an app…</a></p></div>
      <div class="scard" style="max-width:none">${sw(true,'Leave full-screen apps alone','Shortcuts do nothing to a window in full screen')}${sw(true,'Leave Stage Manager windows alone','Only while Stage Manager is on')}</div>`;
    v.innerHTML=`<div class="tool" style="max-width:980px">${tabsHTML(spec,ts)}${lockLine(t)}${ts.tab==='Layouts'?banner():''}${body}</div>`;
    hydrate(v); placeDemo(false);
    if(typeof poReview==='function'&&(ts.tab==='Layouts'||ts.tab==='Snapping')) poReview([
      {l:'Front window',v:ts.front,o:[['normal','Can move and resize'],['full','In full screen'],['fixed','Fixed size']],f:x=>{ ts.front=x; }},
      {l:'Displays',v:String(ts.displays),o:[['2','Two'],['1','One']],f:x=>{ ts.displays=+x; }}
    ],($('#caplbl')||{}).textContent);
    else if(typeof poReviewOff==='function') poReviewOff();
    if(ts.tab==='Workspaces') ownBar('3 workspaces',[{l:'Save current windows…',p:1,fn:paidOr(t,'Workspaces',()=>{ ts.ws.push(['Workspace '+(ts.ws.length+1),['⌃','⌥',String(ts.ws.length+1)],[['Safari',[0,0,.5,1]],['Notes',[.5,0,.5,1]]],'']); draw(); toast('Saved the 2 windows on this display'); })}]);
    else ownBar(`${Object.keys(WLBY).length} layouts · in every app`,[]);
  };
  const stopRec=()=>{ document.removeEventListener('keydown',ts.onkey,true); ts.rec=null; };
  v.onclick=e=>{ const tb=e.target.closest('[data-ttab]'), tr=e.target.closest('[data-wl]'), rc=e.target.closest('[data-wrec]'), wr=e.target.closest('[data-wr]'), wsa=e.target.closest('[data-wsa]'), wk=e.target.closest('[data-wk]'), wig=e.target.closest('[data-wig]');
    if(tb){ stopRec(); ts.tab=tb.dataset.ttab; draw(); return; }
    if(tr){ apply(tr.dataset.wl); $$('.wl',v).forEach(x=>x.classList.toggle('on',x.contains(tr))); return; }
    if(rc){ const id=rc.dataset.wrec; if(!canRun(t)){ paidOr(t,'Window Layouts',()=>{})(); return; } stopRec(); ts.rec=id; draw();
      ts.onkey=ev=>{ if(['Shift','Control','Alt','Meta'].includes(ev.key)) return; ev.preventDefault(); ev.stopPropagation();
        if(ev.key==='Escape'){ stopRec(); draw(); return; }
        if(ev.key==='Backspace'||ev.key==='Delete'){ if(!ev.ctrlKey&&!ev.altKey&&!ev.metaKey){ ts.keys[id]=null; stopRec(); draw(); return; } }
        const k=[ev.ctrlKey&&'⌃',ev.altKey&&'⌥',ev.shiftKey&&'⇧',ev.metaKey&&'⌘'].filter(Boolean);
        if(!k.length){ toast('Add ⌃, ⌥ or ⌘ so the shortcut works in every app'); return; }
        const name={ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓',Enter:'↩',Backspace:'⌫',' ':'Space'}[ev.key]||(ev.code.startsWith('Key')?ev.code.slice(3):ev.code.startsWith('Digit')?ev.code.slice(5):ev.key.toUpperCase());
        const combo=[...k,name], clash=Object.keys(WLBY).find(o=>o!==id&&String(keysOf(o))===String(combo));
        if(clash) ts.keys[clash]=null;
        ts.keys[id]=combo; stopRec(); draw(); if(clash) toast(`Moved ${combo.join('')} from ${WLBY[clash][1]}`); };
      document.addEventListener('keydown',ts.onkey,true); return; }
    if(wr){ const k=wr.dataset.wr;
      if(k==='import') return paidOr(t,'Switch from Rectangle',()=>{ ts.rect='done'; draw(); })();
      if(k==='hide'){ ts.rect='gone'; draw(); return; }
      if(k==='reset'){ ts.keys={}; draw(); toast('Shortcuts reset to the standard set'); return; } }
    if(wsa) return paidOr(t,'Workspaces',()=>toast(`Arranged ${ts.ws[+wsa.dataset.wsa][0]}: ${ts.ws[+wsa.dataset.wsa][2].map(a=>a[0]).join(', ')}`))();
    if(wk&&wk.dataset.wk==='cycle'){ ts.cycle=wk.getAttribute('aria-checked')!=='true'; return; }
    if(wig){ toast(wig.textContent==='Remove'?'Removed':'Choose an app from Applications'); }
  };
  v.oninput=e=>{ if(e.target.matches('[data-wgap]')){ ts.gap=+e.target.value; e.target.nextElementSibling.textContent=ts.gap+' px'; if(!ts.tiled){ ts.win=[0,0,.5,1]; ts.tiled=true; ts.last='left-half'; } placeDemo(false); } };
  draw();
};

