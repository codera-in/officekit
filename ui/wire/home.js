/* ── Home (owner, 2026-12-20): favourites, what was done last and who is new come from this Mac; fixture mode keeps the samples ── */
if(OfficeKitData.source==='real'){
  ACTV.run=[]; actBadge(); // the prototype's sample job
  homeState=function(){}; // review only
  // The same runs Activity lists (Phase E: one source, OfficeKitTasks), and the saved results History lists.
  const runs=()=>{ const r=OfficeKitTasks.runs(); return [...r.running,...r.recent]; };
  homeDone=function(){ const s=recState(); return OfficeKitHome.rows({saved:s?s.savedResults:[],runs:runs(),known:id=>!!BYID[id],summary:OfficeKitResults.summary}); };
  // Read from the store, not the lists on screen: those are empty until the catalogue answers. An unreadable store is not a new user.
  homeNew=function(){ const s=recState(); return !!s&&!s.favorites.length&&!s.recents.length&&!s.savedResults.length&&!runs().length; };
  homeKey=function(){ return runs().map(r=>r.id+r.state).join('|'); };
}
