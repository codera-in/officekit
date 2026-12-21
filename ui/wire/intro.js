/* ── First open (Phase J): the approved intro plays once, in the window's #intro frame, on its own page
   (assets/officekit-intro.html, external script: the CSP allows 'self' only, so the page is not inlined). It is marked seen as it
   starts, so a crash during it never replays it in a loop. The page reaches the window through OfficeKitIntroHost
   (same origin) while it plays: the licence state, Unlock (the licence's own license_activate), Buy (open_checkout_page,
   hidden in a private beta), the picks as they are ticked, and the end. The film lands on this window's real Home.
   Launch order: the intro first; the crash notice and setup wait for it (OfficeKitIntroDone, help.js and setup.js).
   When it ends the window is at Home, which shows its new-user page to someone with nothing starred, opened or run;
   setup then opens on an unlocked Mac whose setup isn't done (Phase G), and after it the tour (1.0.190's rule). ── */
let OfficeKitIntroDone=Promise.resolve();
if(OfficeKitData.source==='real'){
  const D=OfficeKitIntroData;
  const ls={ get:k=>{ try{ return localStorage.getItem(k); }catch(_){ return null; } }, set:(k,v)=>{ try{ localStorage.setItem(k,v); }catch(_){ /* not kept */ } } };

  // "What do you work with most?" is kept on this Mac; Settings › General › Sidebar changes it (ui/proto/parity-settings.js
  // draws the setting and puts those groups first in the sidebar).
  pickGet=()=>D.readPicks(ls.get(D.PICKS));
  pickKeep=p=>ls.set(D.PICKS,JSON.stringify(D.validPicks(p)));
  if(pickGet().length) pickSet(pickGet());

  if(D.shouldPlay({seen:ls.get(D.SEEN),webdriver:navigator.webdriver===true,search:location.search})){
    let finish; OfficeKitIntroDone=new Promise(r=>{ finish=r; });
    ls.set(D.SEEN,'true');
    const f=$('#intro');
    let ended=false;
    // The film ends on this window's own Home and its card sits over it, so Home is ready behind the intro and can't be
    // used until the card is done.
    const w=$('#win'); w.inert=true;
    window.OfficeKitIntroHost=Object.freeze({
      state:()=>({unlocked:unlocked(),noBuy:!!(PG.lic&&PG.lic.noBuy)}),
      covered(){ if(f.classList.contains('blackout')){ f.classList.remove('blackout'); f.hidden=true; } }, // the film's own window is over the whole screen
      home:()=>{ closeAll(); winAway(false); goRoute({view:'start'}); hist.length=0; backBtn(); return w; },
      // The groups are named as this Mac's sidebar names them; one it doesn't have is left out.
      picks:()=>PICKS.map(([id,label,cats])=>({id,label,on:pickGet().includes(id),groups:cats.map(c=>$$('#nav .ni[data-cat]').find(b=>b.dataset.cat===c)).filter(Boolean).map(b=>b.textContent.trim())})),
      pick:list=>{
        const rows=()=>$$('#nav .ni[data-cat]'), was=new Map(rows().map(b=>[b.dataset.cat,b.offsetTop]));
        pickSet(D.validPicks(list)); if(RM.matches) return;
        rows().forEach(b=>{ const d=was.get(b.dataset.cat)-b.offsetTop; if(d) b.animate([{transform:`translateY(${d}px)`},{transform:'none'}],{duration:480,easing:EASE_OUT}); });
      },
      activate:(email,key)=>window.OfficeKitLicActivate?window.OfficeKitLicActivate(email,key):Promise.resolve({ok:false,message:'Activation could not be completed. Try again.'}),
      buy:()=>{ if(!(PG.lic&&PG.lic.noBuy)&&ACT.buy) ACT.buy(); },
      done:()=>{ if(ended) return; ended=true; w.inert=false; f.hidden=true; delete window.OfficeKitIntroHost; finish(); setTimeout(()=>f.removeAttribute('src'),1500); }, // its last notes ring out first
    });
    const page=hash=>{ f.classList.remove('blackout'); f.src='assets/officekit-intro.html'+hash; f.hidden=false; f.addEventListener('load',()=>{ try{ f.contentWindow.focus(); }catch(_){ /* focus stays with the window */ } },{once:true}); };
    // The whole Mac screen fades to black and the film plays there, in a window of its own (src-tauri/src/intro_film.rs):
    // this window is black until that one covers it, then waits at Home underneath and shows the card. If that window
    // can't open, the film plays inside this one.
    const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
    if(!invoke) page('');
    else{
      const host=window.OfficeKitIntroHost, view=()=>({home:($('svg defs')||{parentNode:{outerHTML:''}}).parentNode.outerHTML+w.outerHTML,theme:document.documentElement.dataset.theme==='dark'?'dark':'light',side:$('.side',w).offsetWidth});
      f.classList.add('blackout'); f.hidden=false;
      // Home fills in after launch (its tools, this Mac's readings), so the film is handed a newer copy while it plays.
      const again=setInterval(()=>invoke('intro_film_view',{view:view()}).catch(()=>{}),1500);
      setTimeout(()=>{ host.home(); invoke('intro_film_open',{view:view()}).then(()=>page('#card'),()=>page('')).finally(()=>clearInterval(again)); },0);
    }
  }
}
