/* ── First open (Phase J): the approved intro plays once, in the window's #intro frame, on its own page
   (assets/officekit-intro.html, external script: the CSP allows 'self' only, so the page is not inlined). It is marked seen as it
   starts, so a crash during it never replays it in a loop. The page reaches the window through OfficeKitIntroHost
   (same origin) while it plays: whether it is unlocked, and the end. The film opens into the welcome page.
   After it an activated Mac gets the launcher card over this window's real Home; without a key Home itself is next.
   Launch order: the intro first; the crash notice and setup wait for it (OfficeKitIntroDone, help.js and setup.js).
   When it ends the window is at Home, which shows its new-user page to someone with nothing starred, opened or run;
   setup then opens on an unlocked Mac whose setup isn't done (Phase G), and after it the tour (1.0.190's rule). ── */
let OfficeKitIntroDone=Promise.resolve();
if(OfficeKitData.source==='real'){
  const D=OfficeKitIntroData;
  const ls={ get:k=>{ try{ return localStorage.getItem(k); }catch(_){ return null; } }, set:(k,v)=>{ try{ localStorage.setItem(k,v); }catch(_){ /* not kept */ } } };

  if(D.shouldPlay({seen:ls.get(D.SEEN),webdriver:navigator.webdriver===true,search:location.search})){
    let finish; OfficeKitIntroDone=new Promise(r=>{ finish=r; });
    ls.set(D.SEEN,'true');
    const f=$('#intro');
    // The card sits over this window's own Home, so Home is ready behind the intro and can't be
    // used until the card is done.
    const w=$('#win'); w.inert=true;
    let filmOver; const over=new Promise(r=>{ filmOver=r; });
    // The window is handed back one way, once: by the page when it is done, or by a limit. The page has to say it is
    // ready, then that its welcome page is at rest (from there it waits for the person, with no limit); a page that
    // never loads, throws or stalls runs into the limit instead, so the window is never left inert until a relaunch.
    let ended=false, limit=0;
    const release=()=>{ if(ended) return; ended=true; clearTimeout(limit); w.inert=false; f.hidden=true; delete window.OfficeKitIntroHost; finish(); setTimeout(()=>f.removeAttribute('src'),1500); }; // its last notes ring out first
    const within=ms=>{ clearTimeout(limit); limit=ms&&!ended?setTimeout(release,ms):0; };
    f.addEventListener('error',release);
    window.OfficeKitIntroHost=Object.freeze({
      over, // the film's own window has closed
      state:()=>({unlocked:unlocked()}),
      covered(){ if(f.classList.contains('blackout')) page('#welcome'); }, // the film's own window is over the whole screen: the welcome page waits underneath
      home:()=>{ closeAll(); winAway(false); goRoute({view:'start'}); hist.length=0; backBtn(); return w; },
      ready:()=>within(D.FILM_WITHIN_MS), // the page runs: its film has this long to come to rest
      shown:()=>within(0), // the welcome page is up and can be used
      done:release,
    });
    const page=hash=>{ if(ended) return; f.classList.remove('blackout'); f.src='assets/officekit-intro.html'+hash; f.hidden=false; within(D.READY_WITHIN_MS);
      f.addEventListener('load',()=>{ try{ f.contentWindow.focus(); f.contentWindow.addEventListener('error',e=>{ if(e.error) release(); }); }catch(_){ /* focus stays with the window */ } },{once:true}); };
    // The whole Mac screen fades to black and the film plays there, in a window of its own (src-tauri/src/intro_film.rs):
    // this window is black until that one covers it, then has the welcome page waiting underneath. If that window
    // can't open, the film plays inside this one.
    const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
    if(!invoke) page('');
    else{
      const theme=document.documentElement.dataset.theme==='dark'?'dark':'light';
      f.classList.add('blackout'); f.hidden=false;
      within(D.SHELL_WITHIN_MS); // the shell answers within its own limits; one that never does can't keep this window black
      setTimeout(()=>{ if(ended) return; window.OfficeKitIntroHost.home(); invoke('intro_film_open',{view:{theme}}).then(()=>{ if(!ended) window.OfficeKitIntroHost.covered(); filmOver(); },()=>page('')); },0);
    }
  }
}
