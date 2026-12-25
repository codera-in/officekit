/* ── The fence (the first wiring step): in the real app, nothing the prototype does on its own answers a person. Its
   pages are remembered as they stand, so the last step (ui/wire/owned.js) can tell a page a wire file put in from one
   nobody wired. Its made-up run (a progress bar, then spec.compute or "could not run here") and its Copy and
   Download that only say "Copied" and "Saved" are refused: a wire file that runs a tool on the prototype's form wraps
   these first and says so in FENCE.runs. Fixture mode keeps the prototype's. ── */
const FENCE={pages:{},runs:[]};
function notWired(t){
  if($('#sheet.on [data-unwired]')) return;
  sheet(`<h2 data-unwired>${esc(callOf(t))} cannot run in this version of OfficeKit.</h2><p class="sub">Nothing was made and nothing on this Mac was changed. Install the latest version of OfficeKit and try again.</p><div class="acts"><button class="btn primary" data-act="close">Close</button></div>`);
}
if(OfficeKitData.source==='real'){
  Object.assign(FENCE.pages,BESPOKE);
  const runAction_proto=runAction;
  runAction=function(){ const spec=st.spec; if(!spec) return;
    if(BESPOKE_ACTION[spec.custom]&&!tstate(spec).generic) return runAction_proto.apply(this,arguments); // a page's own action
    if($('#b-act').disabled||tstate(spec).busy) return;
    notWired(st.tool); };
  const barClick_proto=barClick;
  barClick=function(id){
    // A page's own button, the action, and a locked tool's way to the licence stay as they were.
    if(!(id==='b-copy'||id==='b-dl')||(st.barFns&&st.barFns[id])||!st.spec||!canRun(st.tool)) return barClick_proto.apply(this,arguments);
    notWired(st.tool); };
}
