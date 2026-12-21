/* ── First open (Phase J): the approved intro plays once, in the window's #intro frame, on its own page
   (assets/officekit-intro.html, external script: the CSP allows 'self' only, so the page is not inlined). It is marked seen as it
   starts, so a crash during it never replays it in a loop. The page reaches the window through OfficeKitIntroHost
   (same origin) while it plays: the licence state, Unlock (the licence's own license_activate), Buy (open_checkout_page,
   hidden in a private beta) and the end, with the picks.
   Launch order: the intro first; the crash notice and setup wait for it (OfficeKitIntroDone, help.js and setup.js).
   When it ends the window is at Home, which shows its new-user page to someone with nothing starred, opened or run;
   setup then opens on an unlocked Mac whose setup isn't done (Phase G), and after it the tour (1.0.190's rule). ── */
let OfficeKitIntroDone=Promise.resolve();
if(OfficeKitData.source==='real'){
  const D=OfficeKitIntroData;
  const ls={ get:k=>{ try{ return localStorage.getItem(k); }catch(_){ return null; } }, set:(k,v)=>{ try{ localStorage.setItem(k,v); }catch(_){ /* not kept */ } } };

  // "What do you work with most?": those groups' categories first in the sidebar's Tools list, on every visit.
  const navHTML_i=navHTML;
  navHTML=function(){
    const html=navHTML_i.apply(this,arguments), picks=D.readPicks(ls.get(D.PICKS)); if(!picks.length) return html;
    const btns=html.match(/<button class="ni" data-cat="[^"]*">[\s\S]*?<\/button>/g)||[];
    const by=new Map(btns.map(b=>[/data-cat="([^"]*)"/.exec(b)[1],b]));
    const ordered=D.orderCategories(catGroups(),picks).map(c=>by.get(esc(c))).filter(Boolean);
    return ordered.length===btns.length&&btns.join('').length===html.length?ordered.join(''):html;
  };
  const redrawNav=()=>{ $('#nav').innerHTML=navHTML(); if(typeof sideFavs==='function') sideFavs(); };
  if(D.readPicks(ls.get(D.PICKS)).length) redrawNav();

  if(D.shouldPlay({seen:ls.get(D.SEEN),webdriver:navigator.webdriver===true,search:location.search})){
    let finish; OfficeKitIntroDone=new Promise(r=>{ finish=r; });
    ls.set(D.SEEN,'true');
    const f=$('#intro');
    let ended=false;
    window.OfficeKitIntroHost=Object.freeze({
      state:()=>({unlocked:unlocked(),noBuy:!!(PG.lic&&PG.lic.noBuy)}),
      activate:(email,key)=>window.OfficeKitLicActivate?window.OfficeKitLicActivate(email,key):Promise.resolve({ok:false,message:'Activation could not be completed. Try again.'}),
      buy:()=>{ if(!(PG.lic&&PG.lic.noBuy)&&ACT.buy) ACT.buy(); },
      done:picks=>{
        if(ended) return; ended=true;
        const p=D.validPicks(picks); if(p.length){ ls.set(D.PICKS,JSON.stringify(p)); redrawNav(); }
        // The prototype's handover (ui/proto main.js): Home, the window rising in as the intro fades.
        closeAll(); hist.length=0; backBtn(); winAway(false); navTo('start');
        const out=()=>{ f.hidden=true; f.removeAttribute('src'); delete window.OfficeKitIntroHost; finish(); };
        if(RM.matches) return out();
        $('#win').animate([{opacity:0,transform:'scale(.98)',filter:'blur(6px)'},{opacity:1,transform:'none',filter:'blur(0)'}],{duration:520,delay:300,easing:EASE_OUT,fill:'backwards'});
        f.animate([{opacity:1},{opacity:0}],{duration:800,easing:'ease-out'}).finished.then(out,out);
      },
    });
    f.src='assets/officekit-intro.html'; f.hidden=false;
    f.addEventListener('load',()=>{ try{ f.contentWindow.focus(); }catch(_){ /* focus stays with the window */ } },{once:true});
  }
}
