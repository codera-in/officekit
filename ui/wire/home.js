/* ── Home (owner, 2026-12-20): favourites, what was done last and who is new come from this Mac; fixture mode keeps the samples ── */
if(OfficeKitData.source==='real'){
  ACTV.run=[]; actBadge(); // the prototype's sample job
  homeState=function(){}; // review only
  const pdfRuns=()=>window.OfficeKitPdfRuns?window.OfficeKitPdfRuns.list():[];
  homeDone=function(){ const s=recState(); return OfficeKitHome.rows({saved:s?s.savedResults:[],runs:pdfRuns(),known:id=>!!BYID[id],summary:OfficeKitResults.summary}); };
  // Read from the store, not the lists on screen: those are empty until the catalogue answers. An unreadable store is not a new user.
  homeNew=function(){ const s=recState(); return !!s&&!s.favorites.length&&!s.recents.length&&!s.savedResults.length&&!pdfRuns().length; };
  homeKey=function(){ return pdfRuns().map(r=>r.id+r.state).join('|'); };
}
