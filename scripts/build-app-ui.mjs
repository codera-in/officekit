// Bundles the approved prototype (ui/) into the app's front end, officekit-app.js and officekit-app.css, in the
// prototype's own build order (its build.py), as external files the CSP's 'self' allows. The window markup is index.html.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';

const APP_ORDER_HEAD = ['core.js', 'render.js', 'bespoke.js', 'extras.js', 'newtools.js', 'colorreader.js'];
const APP_ORDER_TAIL = ['polish.js', 'main.js'];
const FONTS = [
  ['Instrument Sans', 'instrument-sans-latin-wght-normal.woff2', '400 700'],
  ['Bricolage Grotesque', 'bricolage-grotesque-latin-wght-normal.woff2', '200 800'],
  ['Spline Sans Mono', 'spline-sans-mono-latin-wght-normal.woff2', '300 700'],
];

// JSON that is safe inside a script and has no raw "<".
const jsJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/\u2028/g, '\\u2028');

// The data workbench's CSV/TSV formula guard is cut out of assets/officekit-results.js (the rest of that file binds to
// the old page). If the function moves or changes shape, stop the build by name rather than bundle a guard that is
// missing, truncated or no longer guards.
export function csvFormulaGuardSource(results) {
  const fail = why => { throw new Error(`build-app-ui: csvFormulaGuard could not be cut out of assets/officekit-results.js (${why}). Update csvFormulaGuardSource in scripts/build-app-ui.mjs to the function's new shape.`); };
  const found = /function csvFormulaGuard\(value\) \{[\s\S]*?\n  \}/.exec(results);
  if (!found) fail('no "function csvFormulaGuard(value) {" ending in a two-space "}"');
  let guard;
  try { guard = vm.runInNewContext(`${found[0]};csvFormulaGuard`); } catch (error) { fail(`the cut does not run: ${error.message}`); }
  const cases = [['=1+1', "'=1+1"], ['@x', "'@x"], ['\u0007a', "'\u0007a"], ['-', '-'], ['plain', 'plain']];
  if (typeof guard !== 'function' || cases.some(([input, output]) => guard(input) !== output)) fail('the cut no longer guards formulas');
  return found[0];
}

export async function writeAppBundle({ root, outDir }) {
  const ui = path.join(root, 'ui');
  const read = (...parts) => readFile(path.join(ui, ...parts), 'utf8');
  const protoFiles = await readdir(path.join(ui, 'proto'));
  const parity = ext => protoFiles.filter(f => f.startsWith('parity-') && f.endsWith(ext)).sort();
  const order = [...APP_ORDER_HEAD, ...parity('.js'), ...APP_ORDER_TAIL];
  const specFiles = (await readdir(path.join(ui, 'specs'))).filter(f => f.endsWith('.js')).sort();

  const tools = JSON.parse(await read('tools.json')).map(({ id, n, c, d, free }) => ({ id, n, c, d, free }));
  const search = JSON.parse(await read('search.json'));
  const specs = (await Promise.all(specFiles.map(f => read('specs', f)))).join('\n');
  const app = (await Promise.all(order.map(f => read('proto', f)))).join('\n');
  // The app's own wiring, run after the prototype's startup in the same scope.
  const wire = (await Promise.all(['licence.js', 'system.js', 'catalogue.js', 'intake.js', 'native.js', 'results.js', 'calculators.js', 'developer.js', 'editors.js'].map(f => read('wire', f)))).join('\n');
  const data = (await Promise.all(['api.js', 'source.js', 'licence.js', 'system.js', 'catalogue.js', 'records.js', 'native.js', 'results.js', 'calculators.js', 'developer.js', 'clipboard.js'].map(f => read('data', f)))).join('\n');
  const asset = f => readFile(path.join(root, 'assets', f), 'utf8');
  // The 1.0.190 menu-bar code, unchanged, in a private scope: the Swift drawers get the model they were built for, and
  // the old tests keep covering it. Its page refresh gives way to the new window's feed (ui/wire/native.js).
  const menuFeed = `const OfficeKitMenuFeed=(()=>{
const tauriInvoke=()=>window.__TAURI__.core.invoke;
const officekitApiUrl=p=>window.OfficeKitApi.url(p);
const hooks={refresh:()=>{}};
${await asset('officekit-workspace.js')}
officekitRefreshQuickStats=async()=>hooks.refresh();
return Object.freeze({hooks,load:officekitLoadMenuStats,apply:officekitApplyMenuStats,any:officekitMenuStatsAny,build:officekitBuildDrawers,
  record:officekitRecordStatSample,update:officekitUpdateDrawers,quit:officekitRunMenuDrawerQuit,cancelQuit:officekitCancelMenuDrawerQuit,
  networkCheck:officekitRunMenuNetworkHealthCheck,quitWarning:officekitQuitWarning,
  setLatest:data=>{ officekitLatestMetrics=data; },setCadence:seconds=>{ officekitDrawerCadenceSeconds=seconds; }});
})();
${await asset('officekit-release-feed.js')}
// The 1.0.190 Color converter model (Phase D1), without its old page binding (it stops where no document exists).
(function(document){
${await asset('officekit-color.js')}
})(undefined);
// The 1.0.190 developer code (Phase D2), unchanged in a private scope: request builders, response checks, the JSON,
// URL and JWT helpers and the view helpers. Their page bindings find no document and stay inert.
const OfficeKitDevCode=(()=>{
const store=()=>{ try{ return globalThis.localStorage; }catch(_){ return null; } };
const window={fetch:(...a)=>globalThis.fetch(...a),officekitApiUrl:p=>globalThis.OfficeKitApi.url(p),atob:s=>globalThis.atob(s),crypto:globalThis.crypto,
  navigator:globalThis.navigator,URL:globalThis.URL,Blob:globalThis.Blob,setTimeout:(...a)=>globalThis.setTimeout(...a),clearTimeout:(...a)=>globalThis.clearTimeout(...a),
  get localStorage(){ return store(); },OfficeKitExtensions:{register(){}},document:{addEventListener(){},getElementById(){ return null; }}};
${await asset('officekit-slice-developer.js')}
${await asset('officekit-dev-views.js')}
return Object.freeze({slice:window.OfficeKitDeveloperSlice,core:window.OfficeKitDevLiveCore,views:window.OfficeKitDevViews});
})();
// The 1.0.190 editor code (Phase D2b), unchanged in a private scope: the Markdown view's requests, response check and
// textContent-only block tree; the data workbench's pure core (its page half finds no document and stops); the PDF slice's
// Documents to PDF request and response checks. Only element creation reaches the real document; nothing binds to it.
const OfficeKitEditorCode=(()=>{
const store=()=>{ try{ return globalThis.localStorage; }catch(_){ return null; } };
const document={createElement:t=>globalThis.document.createElement(t),createTextNode:t=>globalThis.document.createTextNode(t),getElementById(){ return null; },addEventListener(){}};
const window={fetch:(...a)=>globalThis.fetch(...a),officekitApiUrl:p=>globalThis.OfficeKitApi.url(p),URL:globalThis.URL,Blob:globalThis.Blob,FormData:globalThis.FormData,
  setTimeout:(...a)=>globalThis.setTimeout(...a),clearTimeout:(...a)=>globalThis.clearTimeout(...a),get localStorage(){ return store(); },
  OfficeKitDeveloperSlice:OfficeKitDevCode.slice,OfficeKitExtensions:{register(){}},document};
(function(window,document){
${await asset('officekit-slice-pdf-tools.js')}
})(window,document);
(function(window){
${await asset('officekit-markdown-view.js')}
})(window);
const workbench={officekitCsvFormulaGuard:null,get localStorage(){ return store(); }};
(function(window){
${csvFormulaGuardSource(await asset('officekit-results.js'))}
window.officekitCsvFormulaGuard=csvFormulaGuard;
${await asset('officekit-data-workbench.js')}
})(workbench);
return Object.freeze({markdown:window.OfficeKitMarkdownView,pdf:window.OfficeKitPdfSlice,data:workbench.OfficeKitDataWorkbenchCore});
})();`;
  const js = `'use strict';
${data}
${menuFeed}
const TOOLS=${jsJson(tools)};
const SEARCH=${jsJson(search)};
// ponytail: the first-open intro arrives in Phase J; until then its scene is unreachable.
const INTRO_HTML='';
const SPECS={};
function SPEC(s){ SPECS[s.id]=s; }
${specs}
document.addEventListener('DOMContentLoaded',()=>{
${app}
${wire}
});
`;
  const fontFaces = FONTS.map(([family, file, weight]) =>
    `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-display:swap;src:url(./fonts/${file}) format('woff2');}`).join('\n');
  const cssFiles = ['base.css', ...parity('.css'), 'polish.css'];
  const css = `${fontFaces}\n${(await Promise.all(cssFiles.map(f => read('proto', f)))).join('\n')}\n${await read('app-window.css')}`;

  await mkdir(outDir, { recursive: true });
  await Promise.all([
    writeFile(path.join(outDir, 'officekit-app.js'), js),
    writeFile(path.join(outDir, 'officekit-app.css'), css),
  ]);
  return { jsBytes: js.length, cssBytes: css.length };
}
