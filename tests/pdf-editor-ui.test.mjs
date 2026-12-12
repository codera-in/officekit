import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const editorCss=readFileSync(new URL('../assets/officekit-pdf-editor.css',import.meta.url),'utf8');
const context=vm.createContext({});
vm.runInContext(readFileSync(new URL('../assets/officekit-pdf-editor.js',import.meta.url),'utf8'),context);
const {pointInPage,displayPoint}=context.OfficeKitPdfEditor;

function mediaRule(css, rule) {
  const start=css.indexOf(rule);
  assert.notEqual(start,-1,`missing ${rule}`);
  const open=css.indexOf('{',start);
  let depth=0;
  for(let index=open;index<css.length;index++){
    if(css[index]==='{')depth++;
    else if(css[index]==='}'&&--depth===0)return css.slice(open+1,index);
  }
  assert.fail(`unclosed ${rule}`);
}

test('approved PDF layout: page list, page and settings in one row; narrow windows stack them and use one Tool menu',()=>{
  // Approved mock pdf-editor-revamp (2026-12-01).
  assert.match(editorCss,/\.ok-pdf-editor\.has-document \.ok-pdf-layout:has\(\.ok-pdf-inspector:not\(\[hidden\]\)\) \{ grid-template-columns:7\.5rem minmax\(0,1fr\) minmax\(15em,17\.5em\); \}/);
  assert.match(editorCss,/\.ok-pdf-compact-controls\s*\{\s*display:none;\s*\}/);
  assert.match(editorCss,/\.ok-pdf-dock\s*\{[^}]*position:static;/);
  const narrow=mediaRule(editorCss,'@media(max-width:900px)');
  for(const rule of ['.ok-pdf-toolbar .ok-pdf-tools { display:none; }','.ok-pdf-toolbar .ok-pdf-compact-controls { display:flex; }','.ok-pdf-thumbnails { flex-direction:row;'])
    assert.ok(narrow.includes(rule),`narrow rule must include ${rule}`);
});

test('PDF pointer coordinates round-trip across cropped rotated pages',()=>{
  for(const rotation of [0,90,180,270]){
    const geometry={width:400,height:600,crop_box:[20,30,420,630],rotation};
    const rect={left:100,top:50,width:rotation%180?600:400,height:rotation%180?400:600};
    for(const [u,v]of [[0,0],[1,1],[.2,.7],[.9,.1]]){
      const point=pointInPage(rect.left+u*rect.width,rect.top+v*rect.height,rect,geometry);
      assert.ok(point.x>=20&&point.x<=420&&point.y>=30&&point.y<=630);
      const display=displayPoint(point.x,point.y,geometry);
      assert.ok(Math.abs(display.x-u*rect.width)<1e-8);
      assert.ok(Math.abs(display.y-v*rect.height)<1e-8);
    }
  }
});
test('pointer outside page is clamped to crop bounds',()=>{
  const p=pointInPage(-20,800,{left:0,top:0,width:100,height:200},{width:100,height:200,crop_box:[10,20,110,220]});
  assert.equal(p.x,10);assert.equal(p.y,20);
});

test('moving and resizing ink preserves appearance and transforms every point',()=>{
  const original={id:'ink',kind:'annotation',page:1,x:10,y:20,width:20,height:40,
    annotation_type:'freehand',text:'',color:'#123456',outer_color:'#abcdef',stroke_width:5,outer_width:3,font:'Courier',font_size:24,points:[[10,20],[30,60]]};
  const moved=context.OfficeKitPdfEditor.annotationChange(original,[20,40,60,120]);
  assert.deepEqual(JSON.parse(JSON.stringify(moved)),{kind:'annotation',action:'replace',object_id:'ink',page:1,rect:[20,40,60,120],annotation_type:'freehand',text:'',color:'#123456',outer_color:'#abcdef',stroke_width:5,outer_width:3,font:'Courier',font_size:24,points:[[20,40],[60,120]]});
});

test('drag preview uses actual rectangle circle and translucent highlight geometry',()=>{
  const g={width:100,height:200,crop_box:[0,0,100,200]};
  const points=[{x:10,y:20},{x:40,y:60}];
  const rectangle=context.OfficeKitPdfEditor.previewDescriptor('rectangle',points,g);
  assert.equal(rectangle.tag,'rect');assert.equal(rectangle.attrs.width,30);assert.equal(rectangle.attrs.height,40);
  const circle=context.OfficeKitPdfEditor.previewDescriptor('circle',points,g);
  assert.equal(circle.tag,'ellipse');assert.equal(circle.attrs.rx,15);assert.equal(circle.attrs.ry,20);
  assert.equal(context.OfficeKitPdfEditor.previewDescriptor('highlight',points,g).attrs['fill-opacity'],.3);
});

test('secondary PDF actions are text links: Replace, Close, Load more, Place on page, Cancel and Check existing signatures',()=>{
  const source=readFileSync(new URL('../assets/officekit-pdf-editor.js',import.meta.url),'utf8');
  for(const label of ['Close','Load more objects','Place on page','Cancel','Check existing signatures','Choose certificate…'])
    assert.match(source,new RegExp(`link\\('${label}'`),`${label} is a text link`);
  assert.doesNotMatch(source,/button\('(Clear|Previous page|Next page|Verify signatures|Read certificates|Recognise this page|Apply reviewed text|Apply text edit|Apply image edit|Apply rotation|Apply image crop|Apply annotation edit|Place on page)'/,'these moved to the one primary action or to text links');
  assert.match(editorCss,/\.ok-pdf-file-link\s*\{[^}]*text-decoration:underline/);
});

test('PDF editor reports the document ready once the page preview shows, without waiting on thumbnails',()=>{
  const source=readFileSync(new URL('../assets/officekit-pdf-editor.js',import.meta.url),'utf8');
  const render=source.match(/async function render\(\)\{[^\n]*/)?.[0]||'';
  assert.match(render,/await refreshPreview\(true\);/);
  assert.doesNotMatch(render,/await thumbnails\(\)/,'a stalled thumbnail must not hold the status at Opening PDF…');
  assert.match(render,/void thumbnails\(\)/);
});

test('editing existing text starts from the original font, size and colour',()=>{
  // Regression: edits came out regular 12 pt black whatever the original looked like.
  const {textEditDefaults}=context.OfficeKitPdfEditor;
  const bold=textEditDefaults({font:'Helvetica-Bold',font_size:22,color:'#cc1a1a',source_font:'Arial-BoldMT'});
  assert.equal(bold.font,'Helvetica-Bold');
  assert.equal(bold.fontSize,22);
  assert.equal(bold.color,'#cc1a1a');
  assert.match(bold.note,/Matched to the original font \(Arial-BoldMT\)/);
  for(const bad of [{},null,{font:'Arial',font_size:0,color:'red'},{font_size:301,color:'#12345'},{font_size:Number.NaN}]){
    const fallback=textEditDefaults(bad);
    assert.deepEqual([fallback.font,fallback.fontSize,fallback.color],['Helvetica',12,'#000000']);
    assert.doesNotMatch(fallback.note,/Matched to/);
  }
});

test('the replacement font list matches the fonts the API accepts, with bold and italic',()=>{
  const {REPLACEMENT_FONTS}=context.OfficeKitPdfEditor;
  const models=readFileSync(new URL('../officekit/engines/pdf_editor_models.py',import.meta.url),'utf8');
  const accepted=[...(models.match(/BuiltInFont = Literal\[([^\]]*)\]/)?.[1]||'').matchAll(/'([^']+)'/g)].map(match=>match[1]);
  assert.equal(accepted.length,12);
  assert.deepEqual([...REPLACEMENT_FONTS.map(([key])=>key)],accepted);
  assert.ok(REPLACEMENT_FONTS.some(([,label])=>label==='Times Bold Italic'));
});

test('replacing text sends the pre-filled colour and no longer forces a font choice first',()=>{
  const source=readFileSync(new URL('../assets/officekit-pdf-editor.js',import.meta.url),'utf8');
  assert.match(source,/select\('Replacement font',REPLACEMENT_FONTS,ui\.inspector\);fallback\.value=defaults\.font;/);
  assert.match(source,/type:'replace_text'[^}]*color:defaults\.color/);
  assert.doesNotMatch(source,/Choose replacement font…/);
});

test('PDF editor shows Delete selected as a text link only while something is selected',()=>{
  const source=readFileSync(new URL('../assets/officekit-pdf-editor.js',import.meta.url),'utf8');
  const css=readFileSync(new URL('../assets/officekit-pdf-editor.css',import.meta.url),'utf8');
  assert.doesNotMatch(source,/button\('Delete selected'/,'a counted button would put the screen over three');
  assert.match(source,/ui\.remove=node\('button','Delete selected','ok-text-link ok-pdf-delete-link'\)/);
  assert.match(source,/if\(ui\.remove\)\{ui\.remove\.hidden=!state\.selected;ui\.remove\.disabled=state\.busy;\}/);
  assert.match(css,/\.ok-pdf-delete-link\[hidden\]\s*\{\s*display:none;\s*\}/);
  assert.match(css,/\.ok-pdf-delete-link\s*\{[^}]*color:var\(--ok-error\)/);
});
