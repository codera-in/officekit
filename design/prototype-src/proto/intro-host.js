/* First open: the app's own intro page (ui/intro), over the mock Mac screen. This stands in for the app's window side
   (ui/wire/intro.js); the prototype alone has it. The Mac shows its desktop, fades to black, the film plays, and it
   lands on a new user's Home where the window sits. */
(()=>{
  const f=$('#intro'), w=$('#win'), go0=go;
  const over=()=>{ if(!window.OfficeKitIntroHost) return; delete window.OfficeKitIntroHost; w.inert=false; f.hidden=true; f.removeAttribute('srcdoc'); };
  const host=Object.freeze({
    state:()=>({unlocked:unlocked(),noBuy:false}),
    frame:()=>({x:w.offsetLeft,y:w.offsetTop,w:w.offsetWidth,h:w.offsetHeight}),
    covered:()=>{ w.style.transition='none'; winAway(false); setTimeout(()=>{ w.style.transition=''; },60); },
    home:()=>{ closeAll(); host.covered(); goRoute({view:'start'}); hist.length=0; backBtn(); setScene('intro'); return w; },
    picks:()=>PICKS.map(([id,label,cats])=>({id,label,on:pickGet().includes(id),groups:cats.map(c=>$$('#nav .ni[data-cat]').find(b=>b.dataset.cat===c)).filter(Boolean).map(b=>b.textContent.trim())})),
    pick:list=>{ const rows=()=>$$('#nav .ni[data-cat]'), was=new Map(rows().map(b=>[b.dataset.cat,b.offsetTop])); pickSet(list); if(!RM.matches) rows().forEach(b=>{ const d=was.get(b.dataset.cat)-b.offsetTop; if(d) b.animate([{transform:`translateY(${d}px)`},{transform:'none'}],{duration:480,easing:EASE_OUT}); }); },
    activate:async()=>{ await sleep(900); setLic('active',true); return {ok:true,used:1,allowed:3}; },
    buy:()=>toast('Opens the checkout page in your browser'),
    done:()=>{ over(); setScene('homefirst'); countButtons(); },
  });
  go=k=>{
    over(); if(k!=='intro') return go0(k);
    closeAll(); setLic('locked',true); homeState(true); pickSet([]); winAway(true); w.inert=true;
    window.OfficeKitIntroHost=host; f.srcdoc=INTRO_HTML; f.hidden=false; setScene('intro');
  };
})();
