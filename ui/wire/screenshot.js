/* ── Screenshot Editor (Phase H): 1.0.190's editor runs whole (OfficeKitScreenshotCode: its page code, preview render and
   the five officekit-screenshot*.js modules) on its own markup ids, laid out as the prototype's editor (scene pose: head
   row, tool rail, option strip, surface, bottom bar). Marks, crop (Auto ⇧C, Panel ⇧P), blur, mask, pixelate, stamps,
   Frame, Remove background and Copy text (G, POST /api/image-texts) are 1.0.190's own code. The editor is kept in the
   document while away (1.0.190 kept its tab) and is hidden then, so its key, paste and drop handlers act only here.
   Choosing, pasting, dropping or capturing an image on a Mac that isn't activated asks to activate first: the preview
   of every mark is drawn by the paid /api/screenshot/edit. Fixture mode keeps the prototype. ── */
if(OfficeKitData.source==='real'&&SPECS.screenshot_editor){
  const SPEC=SPECS.screenshot_editor, T=()=>BYID.screenshot_editor||{id:'screenshot_editor',n:'Image editor',c:'Images',free:false};
  const here=()=>st.view==='tool'&&st.spec===SPEC;
  const native=()=>{ const f=window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke; return typeof f==='function'?f:null; };
  const rail=(tool,key,label,icon,id)=>`<button type="button"${id?` id="screenshot-tool-${id}"`:''} data-screenshot-tool="${tool}" aria-label="${label}" aria-pressed="false" title="${label} · ${key}" data-k="${key}" class="screenshot-tool">${ico(icon)}</button>`;
  const seg=(attr,label,items,on)=>`<span class="seg" role="group" aria-label="${label}">${items.map(([v,t,title])=>`<button type="button" class="screenshot-seg" ${attr}="${v}" aria-pressed="${v===on}" title="${title||t}">${t}</button>`).join('')}</span>`;
  const swatch=(id,title,value)=>`<label class="ok-swatch ok-swatch--custom" title="${title}"><span class="sr-only">${title}</span><input id="${id}" type="color" value="${value}"></label>`;
  const SM=[['S','S'],['M','M'],['L','L']], SMLX=[...SM,['XL','XL']];
  const MARKUP=`<section id="tab-screenshot" class="screenshot-editor seed hidden" aria-labelledby="screenshot-heading">
  <h1 id="screenshot-heading" class="sr-only">Image editor</h1>
  <div id="screenshot-source-actions" class="se-empty tool wide">
    <div data-access-banner="screen" data-access-text="Screenshot capture needs it. Choosing a file still works." hidden></div>
    <div class="drop" data-drop>
      <span class="di">${ico('img')}</span>
      <div><b>Drop an image or screenshot</b><span>PNG, JPEG, WebP or TIFF · up to 64 MB and 40 MP<span id="screenshot-capture-separator" aria-hidden="true"> · </span><a href="#" id="screenshot-paste-button" class="link">Paste from clipboard ⌘V</a></span></div>
      <span class="se-acts"><button type="button" id="screenshot-capture-button" class="btn primary">${ico('crop')}Capture part of the screen</button><button type="button" id="screenshot-select-button" class="btn">${ico('plus')}Choose image…</button></span>
      <a href="#" id="screenshot-capture-bar-link" class="link se-cbset">Capture bar settings</a>
      <p id="screenshot-status" role="status" aria-live="polite" class="seerr"></p>
      <input id="screenshot-file-input" type="file" accept="image/png,image/jpeg,image/webp,image/tiff,.png,.jpg,.jpeg,.webp,.tif,.tiff" class="sr-only" aria-label="Choose a screenshot image">
    </div>
  </div>
  <div id="screenshot-editor-shell" class="se-shell" hidden>
    <div id="screenshot-filebar" class="sehead" hidden>
      <b id="screenshot-file-name"></b><span id="screenshot-dimensions" class="faint mono">No image selected</span>
      <details id="screenshot-image-menu" class="se-menu">
        <summary class="link" aria-label="Image menu" title="Image menu: replace, rotate or clear">Image ▾</summary>
        <div class="sepop se-list" role="menu">
          <button type="button" id="screenshot-replace-image-button" role="menuitem" title="Replace image">Replace image…</button>
          <button type="button" id="screenshot-rotate" role="menuitem" aria-label="Rotate 90° right" title="Rotate 90° right">Rotate 90° right</button>
          <button type="button" id="screenshot-rotate-left" role="menuitem" aria-label="Rotate 90° left" title="Rotate 90° left">Rotate 90° left</button>
          <button type="button" id="screenshot-capture-bar-menu-link" role="menuitem" title="Open Settings › Screenshots">Capture bar settings</button>
          <button type="button" id="screenshot-clear-button" role="menuitem" class="se-bad" title="Clear image">Clear image</button>
        </div>
      </details>
      <span class="se-head-end">
        <button type="button" id="screenshot-undo-button" class="tbtn ok-history-button" disabled aria-label="Undo" title="Undo · ⌘Z">${ico('undo')}</button>
        <button type="button" id="screenshot-redo-button" class="tbtn ok-history-button" disabled aria-label="Redo" title="Redo · ⇧⌘Z">${ico('redo')}</button>
        <span id="screenshot-zoom-level" class="faint mono sezoom" aria-live="polite">100%</span>
        <button type="button" id="screenshot-fit-view" class="link" aria-label="Fit image to view" title="Fit to view · ⌘0">Fit ⌘0</button>
        <button type="button" id="screenshot-keys" class="link" aria-label="Keyboard shortcuts" title="Keyboard shortcuts · ?">?</button>
      </span>
    </div>
    <div id="screenshot-workspace" class="se-work">
      <nav id="screenshot-toolbar" aria-label="Annotation tools" class="toolrail" hidden>
        ${rail('select','V','Select','pointer','select')}${rail('freehand','P','Pen','pen','freehand')}
        <details id="screenshot-shape-picker" class="se-menu">
          <summary class="screenshot-tool" aria-label="Shapes" title="Shapes · R" data-k="R">${ico('shapes')}</summary>
          <div class="sepop se-list se-side" role="menu">
            <button type="button" id="screenshot-tool-rectangle" data-screenshot-tool="rectangle" aria-label="Rectangle" title="Rectangle · R"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="4" y="6" width="16" height="12"/></svg>Rectangle</button>
            <button type="button" data-screenshot-tool="rounded_rectangle" aria-label="Rounded rectangle" title="Rounded rectangle · R"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="4" y="6" width="16" height="12" rx="4"/></svg>Rounded rectangle</button>
            <button type="button" id="screenshot-tool-circle" data-screenshot-tool="circle" aria-label="Circle" title="Circle · R"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="7"/></svg>Circle</button>
            <button type="button" data-screenshot-tool="line" aria-label="Line" title="Line · R"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M5 18 19 6"/></svg>Line</button>
          </div>
        </details>
        ${rail('arrow','A','Arrow','arrow','arrow')}${rail('highlight','H','Highlight','marker','highlight')}${rail('text','T','Text','type','text')}
        <details id="screenshot-stamp-picker" class="se-menu">
          <summary class="screenshot-tool" aria-label="Stamps" title="Stamps · N" data-k="N">${ico('stamp')}</summary>
          <div class="sepop se-stamps se-side">
            <button type="button" data-stamp="check" title="Check stamp" aria-label="Check stamp" style="--c:#16a34a">✓</button>
            <button type="button" data-stamp="question" title="Question stamp" aria-label="Question stamp" style="--c:#0284c7">?</button>
            <button type="button" data-stamp="x" title="X stamp" aria-label="X stamp" style="--c:#e11d48">✕</button>
            <button type="button" data-stamp="alert" title="Alert stamp" aria-label="Alert stamp" style="--c:#f59e0b">!</button>
            <button type="button" data-stamp="heart" title="Heart stamp" aria-label="Heart stamp" style="--c:#ef4444">♥</button>
          </div>
        </details>
        ${rail('eraser','E','Eraser','eraser','eraser')}<i class="sesep" aria-hidden="true"></i>
        ${rail('crop','C','Crop','crop','crop')}${rail('blur','B','Blur','drop2','blur')}${rail('mask','M','Mask','maskbox','mask')}${rail('pixelate','X','Pixelate','pixels','pixelate')}
        <button type="button" id="screenshot-tool-remove-bg" aria-label="Remove background" aria-pressed="false" title="Remove background · ⇧R" data-k="⇧R" class="screenshot-tool" disabled>${ico('img')}</button>
        ${rail('frame','F','Frame','frame','frame')}
        <button type="button" id="screenshot-tool-copy-text" aria-label="Copy text" aria-pressed="false" title="Copy text · G" data-k="G" class="screenshot-tool">${ico('scan')}</button>
      </nav>
      <div class="se-main">
        <div id="screenshot-options-bar" class="optstrip sestrip">
          <b id="screenshot-tool-description">Select</b>
          <span id="screenshot-strip-colour" class="ok-control-group" role="group" aria-label="Color" hidden>
            <span class="ok-control-label faint">Color</span>
            <span id="screenshot-swatches-draw" class="ok-swatches sesw" data-palette="draw"></span>
            <span id="screenshot-swatches-mask" class="ok-swatches sesw" data-palette="mask" hidden></span>
            ${swatch('screenshot-colour','Custom color','#287bdd')}
          </span>
          <span id="screenshot-strip-fill" class="ok-control-group" role="group" aria-label="Fill" hidden>
            <span class="ok-control-label faint">Fill</span>
            <span id="screenshot-swatches-fill" class="ok-swatches sesw" data-palette="fill"></span>
            ${swatch('screenshot-fill','Custom fill color','#f1bc26')}
          </span>
          <details id="screenshot-strip-outline" class="se-menu" hidden>
            <summary class="ok-control-group link" title="Outline color and width">Outline <span id="screenshot-outline-swatch" class="sedot" aria-hidden="true"></span></summary>
            <div class="sepop">
              <div class="ok-control-group sepr"><span class="ok-control-label">Outline color</span><span id="screenshot-swatches-outline" class="ok-swatches sesw" data-palette="outline"></span>${swatch('screenshot-outline-colour','Custom outline color','#ffffff')}</div>
              <label class="sepr">Outline width<input id="screenshot-outline-width" type="range" min="1" max="32" value="2" title="Outline width"></label>
            </div>
          </details>
          <details id="screenshot-strip-border" class="se-menu" hidden>
            <summary class="ok-control-group link" title="Border color and width">Border <span id="screenshot-border-swatch" class="sedot" aria-hidden="true"></span></summary>
            <div class="sepop">
              <div class="ok-control-group sepr"><span class="ok-control-label">Border color</span><span id="screenshot-swatches-border" class="ok-swatches sesw" data-palette="outline"></span>${swatch('screenshot-border-colour','Custom border color','#ffffff')}</div>
              <label class="sepr">Border width<input id="screenshot-border-width" type="range" min="1" max="32" value="2" title="Border width"></label>
            </div>
          </details>
          <span id="screenshot-strip-width" class="se-group" hidden>
            <span class="faint">Width</span>${seg('data-width-preset','Width preset',SMLX.map(([v,t])=>[v,t,`Width ${v}`]),'')}
            <input id="screenshot-width-slider" type="range" min="1" max="32" value="3" title="Fine-tune width" class="serange">
            <span id="screenshot-width-value" class="mono faint sepx">3 px</span>
          </span>
          <span id="screenshot-strip-size" class="se-group" hidden><span class="faint">Size</span>${seg('data-size-preset','Text size preset',SMLX.map(([v,t])=>[v,t,`Text size ${v}`]),'')}</span>
          <span id="screenshot-strip-stampsize" class="se-group" hidden><span class="faint">Size</span>${seg('data-stamp-size','Stamp size',SM.map(([v,t])=>[v,t,`Stamp size ${v}`]),'M')}</span>
          <span id="screenshot-strip-block" class="se-group" hidden><span class="faint">Block size</span>${seg('data-block-preset','Block size preset',SM.map(([v,t])=>[v,t,`Block size ${v}`]),'')}</span>
          <span id="screenshot-strip-crop" class="se-group" hidden>
            <span class="seg" role="group" aria-label="Auto crop"><button type="button" id="screenshot-crop-auto" class="screenshot-seg" data-crop-auto aria-pressed="false" title="Auto · find the content's edges · ⇧C">Auto</button><button type="button" id="screenshot-crop-panel" class="screenshot-seg" data-crop-panel aria-pressed="false" title="Panel · click a card, dialog or window to crop to it · ⇧P">Panel</button></span>
            <span class="faint">Ratio</span>${seg('data-crop-ratio','Crop ratio',[['free','Free','Free ratio'],['original','Original','Original ratio'],['1:1','1:1','Square 1:1'],['16:9','16:9','Widescreen 16:9'],['4:3','4:3','Standard 4:3']],'free')}
            <span class="faint">Size</span><span id="screenshot-crop-size" class="mono">Drag over the image</span>
            <span id="screenshot-crop-panel-hint" class="faint" hidden>Click a card or window to crop to it</span>
          </span>
          <span id="screenshot-strip-background" class="se-group" hidden>
            <span class="faint">Background</span>${seg('data-rbg-fill','Background after removal',[['none','None','Transparent background'],['#FFFFFF','White','White background'],['custom','Color','Choose a background color']],'none')}
            ${swatch('screenshot-rbg-colour','Background color','#287bdd')}
          </span>
          <span id="screenshot-strip-text" class="se-group" hidden><span id="screenshot-text-summary" class="chip-n" role="status">Reading text…</span><span id="screenshot-text-hint" class="faint se-trunc"></span></span>
          <span id="screenshot-strip-frame" class="se-group" hidden>
            <span id="screenshot-frame-swatches" class="ok-swatches sesw" role="radiogroup" aria-label="Frame backdrop"></span>
            <span class="faint">Padding</span>${seg('data-frame-padding','Frame padding',[['S','S','Small padding'],['M','M','Medium padding'],['L','L','Large padding']],'M')}
            <span class="faint">Corners</span>${seg('data-frame-corners','Frame corners',[['0','0','Square corners'],['12','12','Round corners'],['24','24','Rounder corners']],'12')}
            <label class="se-check">Shadow<input id="screenshot-frame-shadow" type="checkbox" role="switch" title="Soft shadow under the screenshot" checked></label>
          </span>
          <span id="screenshot-strip-note" class="faint" hidden>Strong blur</span>
          <span id="screenshot-tool-hint" class="faint se-trunc se-hint"></span>
          <span id="screenshot-strip-marklinks" class="se-group se-marklinks" hidden>
            <button type="button" id="screenshot-position-link" class="link" aria-expanded="false" aria-controls="screenshot-position-popover" title="Show the X, Y, width and height of this mark">Position…</button>
            <span aria-hidden="true" class="faint">·</span>
            <button type="button" id="screenshot-delete-link" class="link se-bad" title="Delete this mark (Delete key)">Delete</button>
            <div id="screenshot-position-popover" role="group" aria-label="Position and size in image pixels" class="sepop se-pos" hidden>
              <label for="screenshot-region-x">X<input id="screenshot-region-x" class="input mono" type="number" title="X position in image pixels" min="0" max="40000" value="0"></label>
              <label for="screenshot-region-y">Y<input id="screenshot-region-y" class="input mono" type="number" title="Y position in image pixels" min="0" max="40000" value="0"></label>
              <label for="screenshot-region-width">W<input id="screenshot-region-width" class="input mono" type="number" title="Width in image pixels" min="1" max="40000" value="100"></label>
              <label for="screenshot-region-height">H<input id="screenshot-region-height" class="input mono" type="number" title="Height in image pixels" min="1" max="40000" value="100"></label>
            </div>
          </span>
        </div>
        <section class="wsurface" aria-label="Screenshot preview">
          <div id="screenshot-canvas-stage" class="se-stage">
            <canvas id="screenshot-canvas" aria-label="Screenshot editing canvas" tabindex="0" hidden></canvas>
            <div id="screenshot-selection" aria-hidden="true" hidden><span data-handle="tl"></span><span data-handle="tr"></span><span data-handle="bl"></span><span data-handle="br"></span></div>
          </div>
        </section>
      </div>
    </div>
  </div>
  <footer id="screenshot-action-dock" class="se-bar" aria-label="Screenshot image actions" hidden>
    <p id="screenshot-dock-hint" class="status">Select · click a mark to edit it</p>
    <a id="screenshot-download-link" class="link" download hidden></a>
    <div class="se-bar-acts">
      <div id="screenshot-text-actions" hidden><button type="button" id="screenshot-copy-text-button" class="btn primary" title="Copy the chosen text, or all of it (⌘C)" disabled>Copy text</button></div>
      <button type="button" id="screenshot-copy-button" disabled class="btn">Copy</button>
      <div id="screenshot-save-group" class="se-save">
        <button type="button" id="screenshot-export-button" disabled class="btn primary" title="Save (⌘S) in the chosen format">Save</button>
        <details id="screenshot-save-menu" class="se-menu">
          <summary class="link" title="Choose the save format"><span id="screenshot-save-format-label">PNG</span><span aria-hidden="true"> ▾</span><span class="sr-only">Save format menu</span></summary>
          <div class="sepop se-list se-up" role="menu" aria-label="Save format">
            <button type="button" role="menuitemradio" aria-checked="true" data-save-format="png" title="Lossless PNG, the default">PNG · lossless</button>
            <button type="button" role="menuitemradio" aria-checked="false" data-save-format="png-optimized" title="Send the edited PNG to Media Toolkit to optimize">PNG · optimized</button>
            <button type="button" role="menuitemradio" aria-checked="false" data-save-format="jpeg" title="Smaller JPEG, metadata removed">JPEG</button>
            <button type="button" role="menuitemradio" aria-checked="false" data-save-format="webp" title="WebP, lossless for PNG sources">WebP</button>
          </div>
        </details>
      </div>
    </div>
    <div id="screenshot-crop-actions" class="se-bar-acts" hidden>
      <button type="button" id="screenshot-crop-cancel" class="link">Cancel</button>
      <button type="button" id="screenshot-crop-apply" class="btn primary">Apply crop</button>
    </div>
    <div id="screenshot-subject-actions" class="se-bar-acts" hidden>
      <button type="button" id="screenshot-rbg-cancel" class="link">Cancel</button>
      <button type="button" id="screenshot-rbg-apply" class="btn primary">Remove background</button>
    </div>
  </footer>
  <dialog id="screenshot-shortcuts" aria-labelledby="screenshot-shortcuts-title" class="se-keys">
    <h2 id="screenshot-shortcuts-title">Keyboard shortcuts</h2>
    <div class="se-keys-body">
    <dl class="se-keys-tools">
      <div><dt><span class="kc">V</span></dt><dd>Select</dd></div>
      <div><dt><span class="kc">P</span></dt><dd>Pen</dd></div>
      <div><dt><span class="kc">R</span></dt><dd>Shapes, in turn</dd></div>
      <div><dt><span class="kc">A</span></dt><dd>Arrow</dd></div>
      <div><dt><span class="kc">H</span></dt><dd>Highlight</dd></div>
      <div><dt><span class="kc">T</span></dt><dd>Text</dd></div>
      <div><dt><span class="kc">N</span></dt><dd>Stamps</dd></div>
      <div><dt><span class="kc">E</span></dt><dd>Eraser</dd></div>
      <div><dt><span class="kc">C</span></dt><dd>Crop</dd></div>
      <div><dt><span class="kc">B</span></dt><dd>Blur</dd></div>
      <div><dt><span class="kc">M</span></dt><dd>Mask</dd></div>
      <div><dt><span class="kc">X</span></dt><dd>Pixelate</dd></div>
      <div><dt><span class="kc">F</span></dt><dd>Frame</dd></div>
      <div><dt><span class="kc">G</span></dt><dd>Copy text</dd></div>
    </dl>
    <dl class="se-keys-rows">
      <dt><span class="kc">⇧</span><span class="kc">R</span></dt><dd>Remove the background (click a subject to keep or drop it)</dd>
      <dt><span class="kc">⇧</span><span class="kc">C</span></dt><dd>Auto crop · find the content's edges, then Enter applies</dd>
      <dt><span class="kc">⇧</span><span class="kc">P</span></dt><dd>Crop to a panel · click a card, dialog or window, then Enter applies</dd>
      <dt><span class="kc">Enter</span></dt><dd>Place a mark in the centre, or apply a crop</dd>
      <dt><span class="kc">Esc</span></dt><dd>Cancel a crop, or clear the selection</dd>
      <dt>Stamps</dt><dd>Click to place a stamp · drag to point it at something</dd>
      <dt>Copy text</dt><dd>Click lines or drag a box to choose, ⌘C copies</dd>
      <dt><span class="kc">←</span><span class="kc">→</span><span class="kc">↑</span><span class="kc">↓</span></dt><dd>Move the selected mark · <span class="kc">⇧</span> moves 10 px · <span class="kc">⌥</span> resizes it</dd>
      <dt><span class="kc">Delete</span></dt><dd>Remove the selected mark</dd>
      <dt><span class="kc">Space</span> (hold)</dt><dd>Pan the image</dd>
      <dt><span class="kc">⌘Z</span> · <span class="kc">⇧⌘Z</span></dt><dd>Undo · redo</dd>
      <dt><span class="kc">⌘+</span><span class="kc">⌘−</span><span class="kc">⌘0</span></dt><dd>Zoom in · zoom out · fit</dd>
      <dt><span class="kc">⌘S</span> · <span class="kc">⌘C</span></dt><dd>Save · copy the edited image</dd>
      <dt><span class="kc">?</span></dt><dd>Show this sheet</dd>
    </dl>
    </div>
    <div class="acts"><button type="button" id="screenshot-shortcuts-close" class="link">Close</button></div>
  </dialog>
</section>`;

  // Kept in the document while away, hidden, so 1.0.190's lookups by id always find it.
  // Out of the document while away (OfficeKitScreenshotCode answers 1.0.190's lookups from the section itself).
  const tpl=document.createElement('template'); tpl.innerHTML=MARKUP;
  const section=document.importNode(tpl.content.firstElementChild,true), byId=id=>section.querySelector('#'+CSS.escape(id));
  const openCaptureSettings=()=>{ st.sset='screenshots'; if(st.view==='settings') renderSettings('screenshots'); else navTo('settings'); };
  window.officekitOpenCaptureBarSettings=openCaptureSettings;
  // Copy text (G) reads these two 1.0.190 window globals: the /api/image-texts client and the result copy.
  window.officekitImageText=OfficeKitImageCode.text; window.officekitCopyResultText=resultCopy;
  const C=OfficeKitScreenshotCode({ root:section,
    officekitApiUrl:p=>OfficeKitApi.url(p),
    officekitOutcome:{show:(node,{text})=>{ node.textContent=text||''; }},
    officekitDownloadResultBlob:(blob,name)=>resultSave(blob,name),
    officekitDirectFetch:(p,init)=>window.fetch(OfficeKitApi.url(p),init),
    // Only the "PNG · optimized" hand-off moves to another page (the Media Toolkit).
    setConverterMode:()=>{}, switchTab:tab=>{ if(tab==='converter') openToolNav('media_toolkit'); return true; },
    showAppFeedbackToast:(message,state)=>state==='error'&&typeof window.OfficeKitToastError==='function'?window.OfficeKitToastError(message):toast(message),
    tauriInvoke:()=>native(),
    officekitIsLicenseRequiredError:error=>error==='license_required'||(error&&error.code==='license_required'),
    officekitReadLicenseState:()=>{},
  });

  // Remove background says why it is off: 1.0.190's module writes "Remove background · <reason>" to data-tip, which the
  // window's tooltip shows on hover. The button's own title follows it, so the Mac's tooltip never still offers ⇧R there.
  { const b=byId('screenshot-tool-remove-bg'), sync=()=>{ const tip=b.getAttribute('data-tip'); if(tip&&b.getAttribute('title')!==tip) b.setAttribute('title',tip); };
    new MutationObserver(sync).observe(b,{attributes:true,attributeFilter:['data-tip']}); sync(); }

  // 1.0.190's clipboard image reader and writer, which the Media Toolkit's ⌃⇧C also used.
  NB.clipboardImage=Object.freeze({read:()=>C.readClipboard(),write:blob=>C.writeClipboard(blob)});
  // An image opens only on an activated Mac: the preview of every mark is drawn by the paid /api/screenshot/edit.
  const ask=fn=>{ if(canRun(T())) return true; gate('Image editor',toolIcon(T()),()=>{ openTool(T().id,true); fn&&fn(); }); return false; };
  const loadFile=async(file,tool,note)=>{ if(await C.load(file)){ if(tool) C.setTool(tool); if(note) C.status(note); return true; } return false; };
  // The shell's capture and the capture bar's Edit / Crop and resize (NB.image, ui/wire/native.js), as 1.0.190's listeners did.
  const fromNative=img=>{
    if(!img||typeof img.image!=='string'||img.image.length>90*1024*1024) return C.status('The capture could not be opened.');
    let bytes; try{ bytes=Uint8Array.from(atob(img.image),c=>c.charCodeAt(0)); }catch(_){ return C.status('The capture could not be opened.'); }
    const type=['image/png','image/jpeg','image/webp','image/tiff'].includes(img.mime)?img.mime:'image/png';
    return loadFile(new File([bytes],String(img.name||'Screenshot.png').slice(0,255),{type}),img.tool==='crop'?'crop':'rectangle').catch(e=>C.status((e&&e.message)||String(e)));
  };
  // A file another page hands over (Find & mask's "Annotate or mask manually"): {file, note}.
  const fromPage=f=>loadFile(f.file,null,f.note).then(ok=>{ if(!ok&&f.back) f.back(); });
  // The image picked for this tool on the tool choice (dropped, or opened from Finder), once per pick.
  async function fromIntake(){
    const set=st.intake; if(!set||st.fromIntake!==SPEC.id||typeof set.selection!=='string'||set._takenBy) return;
    set._takenBy=SPEC.id; const f=set.files.find(x=>x.on&&x.id), type=f&&TYPES[String(f.name).split('.').pop().toLowerCase()]; if(!type) return;
    try{ const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${encodeURIComponent(set.selection)}/files/${encodeURIComponent(f.id)}/content`),{cache:'no-store'});
      if(!r.ok) throw Error(); await loadFile(new File([await r.blob()],f.name,{type})); }
    catch(_){ C.status('This image could not be opened. Choose it again.'); }
  }
  function take(){
    if(canRun(T())) fromIntake();
    if(NB.image){ const img=NB.image; NB.image=null; if(ask(()=>fromNative(img))) fromNative(img); }
    if(NB.editFile){ const f=NB.editFile; NB.editFile=null; if(ask(()=>fromPage(f))) fromPage(f); }
  }
  NB.take=()=>{ if(here()) take(); };
  // One image dropped on the empty editor opens in it (ui/wire/intake.js asks first; 1.0.190 openDroppedImageInEditor).
  const TYPES={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',tif:'image/tiff',tiff:'image/tiff'};
  NB.dropImage=async id=>{
    if(typeof window.officekitScreenshotAcceptsDrop!=='function'||!window.officekitScreenshotAcceptsDrop()||!canRun(T())) return false;
    try{
      const sel=encodeURIComponent(id), manifest=await OfficeKitApi.json(`/api/file-selections/${sel}?limit=30`), f=manifest&&Array.isArray(manifest.files)&&manifest.files[0];
      const ext=f&&String(f.name).split('.').pop().toLowerCase();
      if(!f||manifest.hasMore||manifest.files.length!==1||!TYPES[ext]||!(f.size_bytes<=64*1024*1024)) return false;
      const r=await window.fetch(OfficeKitApi.url(`/api/file-selections/${sel}/files/${encodeURIComponent(f.id)}/content`));
      if(!r.ok) return false;
      await loadFile(new File([await r.blob()],f.name,{type:TYPES[ext]}));
      window.fetch(OfficeKitApi.url(`/api/file-selections/${sel}`),{method:'DELETE'}).catch(()=>{});
      return true;
    }catch(_){ return false; }
  };
  NB.shootHere=()=>{ if(ask(()=>NB.shoot&&NB.shoot())&&NB.shoot) NB.shoot(); };

  // Choosing, pasting, dropping or capturing on a Mac that isn't activated asks first (capture phase, before 1.0.190's handlers).
  const stop=e=>{ e.preventDefault(); e.stopImmediatePropagation(); };
  section.addEventListener('click',e=>{
    const t=e.target.closest&&e.target.closest('#screenshot-select-button,#screenshot-paste-button,#screenshot-replace-image-button,#screenshot-capture-button,#screenshot-capture-bar-link,#screenshot-capture-bar-menu-link,#screenshot-keys,#screenshot-shortcuts-close');
    if(!t) return;
    if(t.id==='screenshot-capture-bar-link'||t.id==='screenshot-capture-bar-menu-link'){ stop(e); byId('screenshot-image-menu').open=false; openCaptureSettings(); return; }
    if(t.id==='screenshot-keys'){ stop(e); byId('screenshot-shortcuts').showModal(); return; }
    if(t.id==='screenshot-shortcuts-close'){ stop(e); byId('screenshot-shortcuts').close(); return; }
    if(t.id==='screenshot-capture-button'){ stop(e); NB.shootHere(); return; }
    if(!canRun(T())){ stop(e); ask(()=>t.click()); }
  },true);
  const empty=()=>here()&&!C.state.bitmap&&!C.busy();
  window.addEventListener('drop',e=>{ if(empty()&&[...(e.dataTransfer&&e.dataTransfer.types||[])].includes('Files')&&!canRun(T())){ stop(e); ask(); } },true);
  document.addEventListener('paste',e=>{
    if(!here()||canRun(T())||/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement||{}).tagName||'')) return;
    if([...(e.clipboardData&&e.clipboardData.items||[])].some(i=>['image/png','image/jpeg'].includes(i.type))){ stop(e); ask(); }
  },true);
  // Esc first cancels what 1.0.190's handler cancels (the shortcuts sheet, an open menu, a pending crop, a selected mark) and stays; with
  // nothing pending it goes back, as the prototype's editor does. 1.0.190 never consumed Esc, so the shell's back() would run.
  const MENUS=['screenshot-save-menu','screenshot-image-menu','screenshot-shape-picker','screenshot-stamp-picker','screenshot-strip-outline','screenshot-strip-border'];
  let keepEsc=false;
  document.addEventListener('keydown',e=>{ keepEsc=e.key==='Escape'&&here()&&(byId('screenshot-shortcuts').open||Boolean(C.state.bitmap)
    &&(MENUS.some(id=>byId(id).open)||Boolean(C.state.crop)||!byId('screenshot-selection').hidden)); },true);
  window.addEventListener('keydown',()=>{ keepEsc=false; });
  const back_se=back;
  back=function(){ if(keepEsc){ keepEsc=false; return; } return back_se.apply(this,arguments); };
  // Without the shell there is no capture (1.0.190 hid the link too).
  if(!native()) byId('screenshot-capture-button').hidden=true;
  // Empty, it is a page like the others, with their heading; with an image in it, it is the full editor.
  new MutationObserver(()=>{ if(here()) toolHead(); }).observe(byId('screenshot-editor-shell'),{attributes:true,attributeFilter:['hidden']});

  BESPOKE['screenshot-editor']=(spec,v)=>{
    ['onclick','oninput','onchange','onkeydown','ondblclick','onpointerdown','ondragstart','ondragover','ondrop'].forEach(h=>{ v[h]=null; });
    noBar(); v.replaceChildren(section); section.classList.remove('hidden');
    // 1.0.190's Screen Recording banner, once macOS has said it is off (never claimed while unknown or locked).
    const banner=section.querySelector('[data-access-banner]'), off=Boolean(native())&&['not-asked','denied'].includes(PG.perm.screen);
    banner.hidden=!off; banner.innerHTML=off?pgBanner('screen',banner.dataset.accessText):'';
    // The filled button is the one that works now.
    byId('screenshot-capture-button').classList.toggle('primary',!off); byId('screenshot-select-button').classList.toggle('primary',off);
    take();
    requestAnimationFrame(()=>{ if(here()&&C.state.bitmap) window.officekitRepositionScreenshotLayers&&window.officekitRepositionScreenshotLayers(); });
  };
  // Leaving puts the editor back, hidden: 1.0.190's handlers check that it is shown. The image stays, as its tab kept it.
  const leave_se=show;
  show=function(view){ const r=leave_se.apply(this,arguments); if(!here()){ const keys=byId('screenshot-shortcuts'); if(keys&&keys.open) keys.close(); section.classList.add('hidden'); section.remove(); } return r; };
}
