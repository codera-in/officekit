/* ── Main window glass (1.0.190 assets/officekit-window-glass.js; DESIGN_SYSTEM.md "Main window glass"). The shell draws
   the macOS material behind the whole window, in the page's own Light or Dark theme, and answers the Glass level it
   drew (Settings › General › Appearance › Glass; Solid while macOS reduces transparency). <html data-window-glass> carries
   that answer: "clear" and "tinted" let the window and its bars show the glass (ui/app-window.css); "solid" and "none"
   (no shell, another platform, the call failed or was refused) are the opaque page. Settings reads the answer through
   OfficeKitWindowGlass, so its Glass row says what is applied. ── */
let OfficeKitWindowGlass={ applied:()=>'none', note:()=>'', refresh:()=>Promise.resolve('none') };
if(OfficeKitData.source==='real'){
  const ROOT=document.documentElement, LEVELS=['clear','tinted','solid'];
  const invoke=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke;
  // Only a known level changes the page; anything else keeps the opaque look.
  const levelFrom=answer=>typeof answer==='string'&&LEVELS.includes(answer)?answer:'none';
  // The page's resolved theme, which the native window follows.
  const pageTheme=()=>ROOT.dataset.theme==='dark'?'dark':'light';
  const applied=()=>levelFrom(ROOT.dataset.windowGlass);
  let asked=null, latest=0;
  const show=level=>{ const was=ROOT.dataset.windowGlass; ROOT.dataset.windowGlass=level;
    // The row in Settings says what is applied: it is drawn again when that changes under it.
    if(was!==level&&st.view==='settings'&&st.sset==='general') renderSettings('general'); };
  const place=async force=>{
    if(typeof invoke!=='function'){ show('none'); return 'none'; }
    const theme=pageTheme();
    if(!force&&theme===asked) return applied();
    asked=theme;
    const call=++latest; let level='none';
    try{ level=levelFrom(await invoke('window_glass_place',{theme})); }catch(_){ /* no glass: the page keeps its opaque look */ }
    // A theme switch while a call was out: the newer call decides.
    if(call===latest) show(level);
    return level;
  };
  const refresh=()=>place(true);
  // What the Glass row adds when the window is not at the level that is saved.
  const note=saved=>{ if(saved!=='clear'&&saved!=='tinted'||ROOT.dataset.windowGlass===undefined) return '';
    const now=applied();
    return now==='solid'?' <span class="ps-warn">macOS is set to reduce transparency, so this window is solid now.</span>'
      :now==='none'?' <span class="ps-warn">This window could not be made see-through, so it stays solid.</span>':''; };
  OfficeKitWindowGlass={applied,note,refresh};
  // The shell calls this after the Glass setting changes (src-tauri/src/native_glass.rs apply_level).
  window.officekitNativeGlass={refresh};
  new MutationObserver(()=>{ place(); }).observe(ROOT,{attributes:true,attributeFilter:['data-theme']});
  // Reduce Transparency can change while the app runs; the shell answers Solid then.
  matchMedia('(prefers-reduced-transparency: reduce)').addEventListener('change',refresh);
  window.addEventListener('focus',refresh);
  // The first ask waits for the rest of the start-up, which sets the theme (settings.js), so one call is made with it.
  Promise.resolve().then(()=>place(asked===null));
}
