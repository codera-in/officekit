/* ── Every tool is wired (the last wiring step): a tool's page is drawn only when a wire file answers for it. How:
   'page'   a wire file put its own page in the prototype's place (BESPOKE);
   'source' the new look's own page, on a source a wire file sets (Hide personal details: HIDE.source, ui/wire/privacy.js);
   'run'    the prototype's form, run by a wire file that claimed it (FENCE.runs: the calculators and the PDF tools).
   A wire page may draw the prototype's form itself and says so (tstate(spec).generic: Amount in words, whose answer
   is worked out on this Mac). Anything else would be the prototype answering on its own: its page is taken out of the
   table and its form is not drawn; the tool says it cannot run. tests/app-wiring.test.mjs asks the same of every tool
   in the catalogue. Fixture mode keeps the prototype's. ── */
if(OfficeKitData.source==='real'){
  const SOURCED={pii:()=>!!HIDE.source};
  // A name that opens another tool's page (the prototype's own openTool_hash, ui/proto/parity-fix-dev.js).
  const OPENS={crypto_hashes:'developer_utilities'};
  const closedPage=(spec,v,t)=>{ v.innerHTML=''; noBar(); notWired(t); };
  const CLOSED=new Set(Object.keys(BESPOKE).filter(k=>SOURCED[k]?!SOURCED[k]():BESPOKE[k]===FENCE.pages[k]));
  for(const k of CLOSED) BESPOKE[k]=closedPage;
  const claimed=spec=>FENCE.runs.some(mine=>mine(spec));
  const drawTool_own=drawTool;
  drawTool=function(spec,v,t){ if(!claimed(spec)&&!tstate(spec).generic) return closedPage(spec,v,t); return drawTool_own.apply(this,arguments); };
  const wiredAs=spec=>{ if(!spec) return null;
    const k=spec.custom;
    if(!k||!BESPOKE[k]) return claimed(spec)?'run':null;
    return CLOSED.has(k)?null:SOURCED[k]?'source':'page'; };
  OfficeKitWiring.tools(id=>wiredAs(SPECS[OPENS[id]||id]));
}
