/* ── The engine's start, as the page shows it (ui/data/helper.js): the tool says "Initialising…" where it says it is
   working (its card, its status line, or a card of its own when it has neither). A failed start or a restart is said
   once, in a sheet; the tool's own action is the way to try again. ── */
if(OfficeKitData.source==='real'){
  const STARTING='Initialising…', H=OfficeKitHelper;
  // The app answers these itself, or only some of their actions need the engine: opening one does not start it.
  const WITHOUT=new Set(['clipboard_manager','global_launcher','voice_transcription','screenshot_editor','system_resources','system_info','window_layouts','color_reader','ergonomics_break','ergonomics_eyes','ergonomics_water','ergonomics_posture','meeting_countdown']);
  const line=()=>$('#status');
  const said=(title,sub)=>{ if($('#sheet.on [data-helper]')) return; sheet(`<h2 data-helper>${esc(title)}</h2><p class="sub">${esc(sub)}</p><div class="acts"><button class="btn primary" data-act="close">Close</button></div>`); };
  let before=null;
  Object.assign(H.page,{
    key:()=>st.view==='tool'&&st.spec&&!WITHOUT.has(st.spec.id)?st.spec.id:null,
    working:()=>!!$('#v-tool .wk'),
    show(){
      const v=$('#v-tool'), wk=$('.wk',v), s=line(); if($('[data-starting]')) return;
      if(wk){ const t=$('.wk-t',wk); before={t,was:t.textContent}; t.textContent=STARTING; t.dataset.starting=''; return; }
      if(s&&s.getClientRects().length&&!s.classList.contains('wk-said')){ before={t:s,was:s.innerHTML,html:true}; s.innerHTML=`<span class="spin"></span><span data-starting>${STARTING}</span>`; return; }
      const d=document.createElement('template'); d.innerHTML=workCard({key:'starting',title:STARTING}); const own=d.content.querySelector('.wk'); own.dataset.starting=''; own.classList.add('auto');
      ($('#tresult',v)||v.firstElementChild||v).append(own); before={own};
    },
    clear(){
      const b=before; before=null; if(!b) return;
      if(b.own){ b.own.remove(); delete WK.at.starting; return; }
      // Put back only what is still ours: the tool may have something newer to say.
      if(b.html){ if($('[data-starting]',b.t)) b.t.innerHTML=b.was; return; }
      delete b.t.dataset.starting; if(b.t.textContent===STARTING) b.t.textContent=b.was;
    },
    notStarted:()=>said('OfficeKit could not start this tool.','Nothing was changed and your files are still listed. Close this and press the action again.'),
    restarted(){ if(!lostPdf()) said('OfficeKit had to restart this tool.','Files you saved are not affected. Press the action again.'); },
    // The engine held the open PDF: gone after a crash, or after an idle stop once the PDF had expired.
    stopped:()=>lostPdf(),
  });
  function lostPdf(){ if(!OfficeKitPdfOpen.open()) return false; OfficeKitPdfOpen.forget();
    said('OfficeKit had to restart this tool, and the open PDF was closed.','Files you saved are not affected. Changes since the last save are lost. Open the PDF again to continue.'); return true; }
  const openTool_helper=openTool;
  openTool=function(){ const r=openTool_helper.apply(this,arguments); if(H.page.key()) H.prewarm(); return r; };
}
