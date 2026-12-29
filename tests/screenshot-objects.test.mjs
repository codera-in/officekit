import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function helpers() {
  const context = { console, TextEncoder };
  vm.runInNewContext(fs.readFileSync('assets/officekit-screenshot.js', 'utf8'), context);
  return context;
}

test('selection locates topmost visible annotation after sequential crops', () => {
  const h = helpers();
  const ops = [
    { type: 'text', x: 30, y: 30, width: 60, height: 30 },
    { type: 'crop', x: 20, y: 20, width: 100, height: 80 },
    { type: 'highlight', x: 15, y: 15, width: 20, height: 20 },
    { type: 'crop', x: 5, y: 5, width: 80, height: 60 },
  ];
  assert.equal(h.officekitHitScreenshotObject(ops, 12, 12, 200, 200), 2);
  assert.equal(h.officekitHitScreenshotObject(ops, 7, 7, 200, 200), 0);
  assert.equal(h.officekitHitScreenshotObject(ops, 79, 59, 200, 200), -1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.officekitScreenshotObjectBounds(ops, 0, 200, 200))), { x: 5, y: 5, width: 60, height: 30 });
});

test('movement clamps in the annotation frame and translates every path point without mutating history', () => {
  const h = helpers();
  const ops = [{ type: 'crop', x: 20, y: 20, width: 80, height: 60 },
    { type: 'arrow', x: 10, y: 10, width: 20, height: 10, points: [[10, 10], [29, 19]] }];
  const moved = h.officekitMoveScreenshotObject(ops, 1, 100, -100, 200, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(moved)), { type: 'arrow', x: 60, y: 0, width: 20, height: 10, points: [[60, 0], [79, 9]] });
  assert.equal(ops[1].x, 10);
  assert.equal(ops[1].points[0][0], 10);
});

test('rotated image operations keep existing annotation bounds and movement aligned', () => {
  const h=helpers();
  const ops=[{type:'rectangle',x:10,y:20,width:30,height:15},{type:'rotate'}];
  assert.deepEqual(JSON.parse(JSON.stringify(h.officekitScreenshotObjectBounds(ops,0,100,80))),{x:45,y:10,width:15,height:30});
  const moved=h.officekitMoveScreenshotObject(ops,0,4,3,100,80);
  assert.deepEqual({x:moved.x,y:moved.y},{x:13,y:16});
  assert.deepEqual(JSON.parse(JSON.stringify(h.officekitScreenshotObjectBounds([moved,...ops.slice(1)],0,100,80))),{x:49,y:13,width:15,height:30});
});

test('path geometry contains endpoints, padding and current bounds', () => {
  const h = helpers();
  const op = h.officekitScreenshotPathOperation('arrow', [[99, 79], [0, 0]], 100, 80, {color:'#FF0000',outer_color:'#FFFFFF',stroke_width:3,outer_width:2});
  assert.equal(op.x, 0); assert.equal(op.y, 0); assert.equal(op.width, 100); assert.equal(op.height, 80);
  assert.equal(op.points.length, 2);
  assert.throws(() => h.officekitScreenshotPathOperation('freehand', Array.from({length:513},()=>[1,1]),100,80,{}), /512/);
  assert.throws(() => h.officekitScreenshotPathOperation('arrow', [[1,1],[1,1]],100,80,{}), /two distinct/);
});

// A stand-in for an SVG element: enough of the DOM for the live overlay (attributes, children, removal).
function svgNode(name) {
  return { tagName: name, attributes: {}, children: [], style: {}, removed: false,
    setAttribute(key, value) { this.attributes[key] = value; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children.length = 0; this.children.push(...nodes); },
    remove() { this.removed = true; } };
}

// selectors: document.querySelectorAll results by selector, for controls the editor binds by attribute.
function editor({ selectors = {} } = {}) {
  const listeners = new Map(), nodes = new Map(), stageNodes = [], resizeCallbacks = [];
  function node(id) {
    if (nodes.has(id)) return nodes.get(id);
    const handlers = new Map();
    const classes = new Set();
    const n = { id, handlers, dataset: {}, value: '', disabled: false, style: {}, tagName: 'BUTTON', children: [],
      replaceChildren(...nodes) { this.children.length = 0; this.children.push(...nodes); },
      classList: { add:c=>classes.add(c), remove:c=>classes.delete(c), toggle:(c,on)=>on?classes.add(c):classes.delete(c) },
      addEventListener:(type,fn)=> { const old=handlers.get(type)||[]; old.push(fn); handlers.set(type,old); },
      getBoundingClientRect:()=>({left:0,top:0,width:100,height:100}), querySelectorAll:()=>[],
      setAttribute(key, value) { this.attrs = { ...this.attrs, [key]: String(value) }; },
      getAttribute(key) { return this.attrs?.[key] ?? null; },
      removeAttribute:()=>{}, setPointerCapture:()=>{}, hasPointerCapture:()=>false,
      focus:()=>{context.document.activeElement=n;}, blur:()=>{},
      fire:async(type,event={})=>{for(const fn of handlers.get(type)||[]) await fn(event);},
    };
    nodes.set(id,n); return n;
  }
  const state = {bitmap:{width:100,height:100},width:100,height:100,tool:'select',undo:[],redo:[],
    operations:[{type:'highlight',x:10,y:10,width:20,height:20,color:'#112233',outer_color:'#FFFFFF',stroke_width:3,outer_width:2}]};
  const context = { console, TextEncoder, URL:{revokeObjectURL:()=>{}}, officekitScreenshot:state,
    getSelection:()=>({toString:()=>''}),
    document:{
      getElementById:node, querySelectorAll:selector=>selectors[selector]||[], activeElement:null,
      addEventListener:(type,fn)=>listeners.set(type,fn),
      createElementNS:(namespace,name)=>svgNode(name),
      createElement:tagName=>{
        const el = node('created-' + Math.random());
        el.tagName = tagName.toUpperCase();
        el.remove = ()=>{};
        el.select = ()=>{};
        return el;
      }
    },
    officekitScreenshotVisible:()=>true, officekitScreenshotCoordinates:e=>({x:e.clientX,y:e.clientY,clientX:e.clientX,clientY:e.clientY}),
    officekitValidateScreenshotOperations:()=>{},
    officekitRenderScreenshotPreview:async()=>{},officekitScreenshotStatus:()=>{},officekitApplyScreenshotRegion:async(...region)=>{(state.regions ??= []).push(region);},
    officekitScreenshotSetTool:tool=>{state.tool=tool;},
    // A ResizeObserver stand-in: the test fires the recorded callbacks when the canvas or stage changes size.
    ResizeObserver: class { constructor(callback) { resizeCallbacks.push(callback); } observe() {} disconnect() {} },
  };
  node('screenshot-canvas-stage').append = (...added)=>{ stageNodes.push(...added); };
  vm.runInNewContext(fs.readFileSync('assets/officekit-screenshot.js','utf8'),context);
  context.officekitBindScreenshotObjects();
  return {context,state,node,
    key:async e=>listeners.get('keydown')({preventDefault(){this.defaultPrevented=true;},...e}),
    // Passes the event object through unchanged, so a test can read defaultPrevented on it.
    dispatchKey:event=>listeners.get('keydown')(event),
    resize:()=>{ for (const callback of resizeCallbacks) callback([]); },
    keyup:async e=>listeners.get('keyup')?.(e),
    // Live SVG nodes in the stage (removed overlays are dropped).
    stage:()=>stageNodes.filter(n=>!n.removed),
    pointer:async(type,x,y)=>node('screenshot-canvas').fire(type,{clientX:x,clientY:y,button:0,pointerId:1,preventDefault(){}})};
}

test('a slider, checkbox or colour well that keeps focus does not take the editor keys; a text field does', async () => {
  const e = editor(), typing = e.context.officekitScreenshotKeysTaken;
  for (const type of ['range', 'checkbox', 'radio', 'color']) assert.equal(typing({ tagName: 'INPUT', type }), false, type);
  for (const node of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'INPUT', type: 'number' }, { tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { tagName: 'DIV', isContentEditable: true }]) assert.equal(typing(node), true);
  for (const node of [null, { tagName: 'BUTTON' }, { tagName: 'BODY' }]) assert.equal(typing(node), false);
  e.node('screenshot-shortcuts').open = true;
  assert.equal(typing(null), true, 'the open sheet has the keys');
  e.node('screenshot-shortcuts').open = false;
  e.context.document.activeElement = { tagName: 'INPUT', type: 'range' };
  await e.key({ key: 'x' });
  assert.equal(e.state.tool, 'pixelate');
  // The slider's own keys stay with it.
  for (const key of ['ArrowRight', 'Home', 'PageUp', 'Enter', ' ']) {
    const event = { key, preventDefault() { this.defaultPrevented = true; } };
    await e.dispatchKey(event);
    assert.equal(event.defaultPrevented, undefined, key);
  }
});

test('an edit undone while its image is still being drawn says nothing afterwards and puts no crop back', async () => {
  const e = editor(), said = [], held = [];
  e.context.officekitScreenshotStatus = text => said.push(text);
  e.context.officekitRenderScreenshotPreview = () => new Promise((resolve, reject) => { held.push(resolve); held.reject = reject; });
  const undo = () => { e.state.operations = e.state.undo.pop(); e.state.historyMoves = (e.state.historyMoves || 0) + 1; said.push('Undone.'); };
  await e.pointer('pointerdown', 15, 15); await e.pointer('pointerup', 15, 15);
  const removed = e.key({ key: 'Delete' });
  undo(); held.pop()(); await removed;
  assert.deepEqual(said, ['Undone.']);
  e.state.crop = { x: 1, y: 1, width: 50, height: 50 };
  const cropped = e.context.officekitApplyScreenshotCrop();
  undo(); held.pop()();
  assert.equal(await cropped, false);
  assert.equal(e.state.crop, null);
  assert.deepEqual(said, ['Undone.', 'Undone.']);
  // Its image fails to draw after it was undone: that error is about nothing on screen, so it is not said either.
  e.state.crop = { x: 1, y: 1, width: 50, height: 50 };
  const failed = e.context.officekitApplyScreenshotCrop();
  undo(); held.reject(new Error('late failure'));
  assert.equal(await failed, false);
  assert.equal(e.state.crop, null);
  assert.deepEqual(said, ['Undone.', 'Undone.', 'Undone.']);
  // Undoing a frame step leaves the marks as they are, and still moves history on.
  e.state.crop = { x: 1, y: 1, width: 50, height: 50 };
  const framed = e.context.officekitApplyScreenshotCrop();
  e.state.historyMoves += 1; held.pop()();
  assert.equal(await framed, false);
  assert.equal(said.length, 3);
  // But when that edit's image then fails to draw, it is told, and the crop is there to try again.
  e.state.crop = { x: 1, y: 1, width: 50, height: 50 };
  const current = e.context.officekitApplyScreenshotCrop();
  e.state.historyMoves += 1; held.reject(new Error('The crop could not be drawn.'));
  assert.equal(await current, false);
  assert.equal(said.pop(), 'The crop could not be drawn.');
  assert.deepEqual(JSON.parse(JSON.stringify(e.state.crop)), { x: 1, y: 1, width: 50, height: 50 });
  // Undone and redone meanwhile: the same marks again, but drawn anew, so the first drawing's failure is stale.
  const again = e.context.officekitApplyScreenshotCrop();
  e.state.historyMoves += 2; e.state.imageMoves = 2; held.reject(new Error('late failure'));
  assert.equal(await again, false);
  assert.equal(said.length, 3);
  // Left alone, the same edit does say so.
  e.state.crop = { x: 1, y: 1, width: 50, height: 50 };
  const kept = e.context.officekitApplyScreenshotCrop();
  held.pop()();
  assert.equal(await kept, true);
  assert.match(said.at(-1), /^Crop applied/);
  // And its failure is told when nobody undid it.
  e.state.crop = { x: 1, y: 1, width: 50, height: 50 };
  const refused = e.context.officekitApplyScreenshotCrop();
  held.reject(new Error('The picture could not be drawn.'));
  assert.equal(await refused, false);
  assert.equal(said.at(-1), 'The picture could not be drawn.');
});

test('select, drag, nudge and delete preserve undo history; input keys never mutate annotations', async () => {
  const e = editor();
  e.context.officekitBindScreenshotObjects();
  assert.equal(e.node('screenshot-canvas').handlers.get('pointerdown').length,1);
  await e.pointer('pointerdown',15,15); await e.pointer('pointerup',15,15);
  assert.equal(e.node('screenshot-strip-marklinks').hidden,false);
  await e.key({key:'ArrowRight',shiftKey:true});
  assert.equal(e.state.operations[0].x,20); assert.equal(e.state.undo.length,1);
  e.context.document.activeElement={tagName:'INPUT'};
  await e.key({key:'Delete'}); assert.equal(e.state.operations.length,1);
  await e.key({key:'ArrowLeft'}); assert.equal(e.state.operations[0].x,20);
  e.context.document.activeElement=null;
  await e.pointer('pointerdown',25,15); await e.pointer('pointermove',45,35); await e.pointer('pointerup',45,35);
  assert.equal(e.state.operations[0].x,40); assert.equal(e.state.operations[0].y,30);
  assert.equal(e.state.undo[1][0].x,20);
  await e.node('screenshot-delete-link').fire('click');
  // Click handler intentionally dispatches asynchronously; keyboard delete awaits commit.
  await Promise.resolve(); await Promise.resolve();
  assert.equal(e.state.operations.length,0); assert.equal(e.state.undo.length,3);
  assert.equal(e.state.undo[2][0].x,40);
});

test('eraser removes annotations without removing privacy edits', async () => {
  const h=helpers();
  const operations=[
    {type:'blur',x:10,y:10,width:20,height:20},
    {type:'mask',x:10,y:10,width:20,height:20},
    {type:'pixelate',x:10,y:10,width:20,height:20},
    {type:'highlight',x:10,y:10,width:20,height:20,color:'#112233',outer_color:'#FFFFFF',stroke_width:3,outer_width:2},
  ];
  const removed=h.officekitScreenshotEraserRemovals(operations,[{x:15,y:15},{x:25,y:25}],100,100);
  assert.deepEqual([...removed],[3]);
  assert.deepEqual(operations.filter((_,index)=>!removed.has(index)).map(op=>op.type),['blur','mask','pixelate']);
});

test('cancelled drawing never changes operations; arrow commit preserves both colors and full endpoint direction', async () => {
  const e=editor(); e.state.tool='arrow';
  e.node('screenshot-colour').value='#FF0000'; await e.node('screenshot-colour').fire('change');
  await e.pointer('pointerdown',60,60); await e.node('screenshot-canvas').fire('pointercancel');
  assert.equal(e.state.operations.length,1); assert.equal(e.state.undo.length,0);
  await e.pointer('pointerdown',60,60); await e.pointer('pointerup',20,10);
  assert.equal(e.state.operations.length,2);
  const op=e.state.operations[1]; assert.equal(op.type,'arrow'); assert.equal(op.color,'#FF0000');assert.equal(op.outer_color,'#FFFFFF');
  assert.deepEqual(JSON.parse(JSON.stringify(op.points)),[[60,60],[20,10]]);
});

test('a live arrow or line is a straight draft from start to end; an arrow also shows its head', async () => {
  for (const tool of ['line', 'arrow']) {
    const e = editor(); e.state.tool = tool;
    await e.pointer('pointerdown', 20, 20); await e.pointer('pointermove', 80, 60);
    const draft = e.stage().at(-1);
    const tags = draft.children.map(n => n.tagName);
    assert.ok(tags.includes('line'), `${tool}: the shaft is a line`);
    assert.ok(!tags.includes('polyline'), `${tool}: a two-point preview is not a polyline`);
    assert.equal(tags.includes('polygon'), tool === 'arrow', `${tool}: only an arrow has a head`);
    await e.pointer('pointerup', 80, 60);
  }
});

test('selecting a mark by index and editor tool shortcuts respect form focus', async () => {
  const e = editor();
  e.context.officekitSelectScreenshotObject(0);
  assert.equal(e.node('screenshot-strip-marklinks').hidden,false);
  await e.key({key:'ArrowDown'}); assert.equal(e.state.operations[0].y,11);
  await e.key({key:'p'}); assert.equal(e.state.tool,'freehand');
  e.context.document.activeElement={tagName:'INPUT'};
  await e.key({key:'r'}); assert.equal(e.state.tool,'freehand');
  e.context.document.activeElement=null;
  await e.key({key:'c'}); assert.equal(e.state.tool,'crop');
  await e.key({key:'a',altKey:true}); assert.equal(e.state.tool,'crop');
});

test('hitObject prioritizes inner stroke and path annotations over outer hollow rectangles', () => {
  const h = helpers();
  const ops = [
    { type: 'rectangle', x: 10, y: 10, width: 200, height: 200 },
    { type: 'freehand', x: 40, y: 40, width: 50, height: 50, points: [[50, 50], [80, 80]], stroke_width: 3, outer_width: 2 },
  ];
  // Clicking directly on the freehand scribble inside the rectangle selects the freehand scribble
  assert.equal(h.officekitHitScreenshotObject(ops, 50, 50, 300, 300), 1);
  // Clicking on the rectangle's top border selects the rectangle
  assert.equal(h.officekitHitScreenshotObject(ops, 100, 10, 300, 300), 0);
  // Clicking empty space inside the hollow rectangle falls back to the hollow rectangle
  assert.equal(h.officekitHitScreenshotObject(ops, 150, 150, 300, 300), 0);
  // Clicking outside both returns -1
  assert.equal(h.officekitHitScreenshotObject(ops, 250, 250, 300, 300), -1);
});

test('resizeObject scales bounding box and path coordinates correctly', () => {
  const h = helpers();
  const ops = [
    { type: 'rectangle', x: 20, y: 20, width: 40, height: 40 },
    { type: 'arrow', x: 10, y: 10, width: 30, height: 20, points: [[10, 10], [39, 29]] },
  ];
  // Drag bottom-right corner of rectangle
  const resizedRect = h.officekitResizeScreenshotObject(ops, 0, 'br', 10, 15, 200, 200);
  assert.equal(resizedRect.x, 20);
  assert.equal(resizedRect.y, 20);
  assert.equal(resizedRect.width, 50);
  assert.equal(resizedRect.height, 55);

  // Drag top-left corner of rectangle
  const resizedTl = h.officekitResizeScreenshotObject(ops, 0, 'tl', 5, 5, 200, 200);
  assert.equal(resizedTl.x, 25);
  assert.equal(resizedTl.y, 25);
  assert.equal(resizedTl.width, 35);
  assert.equal(resizedTl.height, 35);

  // Drag bottom-right of arrow scales its points
  const resizedArrow = h.officekitResizeScreenshotObject(ops, 1, 'br', 30, 20, 200, 200);
  assert.equal(resizedArrow.width, 60);
  assert.equal(resizedArrow.height, 40);
  assert.equal(resizedArrow.points[0][0], 10);
  assert.equal(resizedArrow.points[0][1], 10);
});

test('resizing a padded callout moves its tip with the dragged corner and keeps the marker where it is', () => {
  const h = helpers();
  const callout = { type: 'stamp', stamp: 'question', x: 77, y: 77, width: 47, height: 147, points: [[100, 100], [100, 200]] };
  const longer = h.officekitResizeScreenshotObject([callout], 0, 'br', 0, 50, 400, 400);
  assert.deepEqual(JSON.parse(JSON.stringify(longer.points)), [[100, 100], [100, 250]]);
  assert.equal(longer.height, 197);
  const shorter = h.officekitResizeScreenshotObject([callout], 0, 'br', 0, -40, 400, 400);
  assert.deepEqual(JSON.parse(JSON.stringify(shorter.points)), [[100, 100], [100, 160]]);
  // Dragging the top-left corner moves the marker end and leaves the tip where it was.
  const marker = h.officekitResizeScreenshotObject([callout], 0, 'tl', 0, 30, 400, 400);
  assert.deepEqual(JSON.parse(JSON.stringify(marker.points)), [[100, 130], [100, 200]]);
  // A callout that is dragged narrower is not skewed sideways: a vertical callout stays vertical.
  const narrower = h.officekitResizeScreenshotObject([callout], 0, 'br', -10, 0, 400, 400);
  assert.equal(narrower.points[0][0], narrower.points[1][0]);
});

test('a drag with a drawing tool over an existing mark draws a new mark and leaves the old one unmoved', async () => {
  const e = editor();
  e.state.tool = 'rectangle';
  await e.pointer('pointerdown', 15, 15);
  await e.pointer('pointermove', 60, 60);
  await e.pointer('pointerup', 60, 60);
  // The drag is handed to the region tool as a new rectangle from the press point.
  assert.deepEqual(e.state.regions, [[15, 15, 45, 45]]);
  assert.equal(e.state.operations.length, 1);
  assert.equal(e.state.operations[0].x, 10);
  assert.equal(e.state.operations[0].y, 10);
  assert.equal(e.state.tool, 'select', 'the finished rectangle switches to select as before');
});

test('a click without movement with a drawing tool selects the mark it pressed', async () => {
  const e = editor();
  e.state.tool = 'rectangle';
  await e.pointer('pointerdown', 15, 15);
  await e.pointer('pointermove', 17, 16);
  await e.pointer('pointerup', 17, 16);
  assert.deepEqual(e.state.regions, undefined, 'no rectangle is drawn for a click');
  assert.equal(e.state.tool, 'select');
  assert.equal(e.node('screenshot-strip-marklinks').hidden, false, 'the mark is selected, so its Delete and Position links show');
  assert.equal(e.node('screenshot-selection').hidden, false);
  assert.equal(e.state.operations[0].x, 10, 'the mark is not moved');
});

test('live editing properties updates selected annotation and undo history', async () => {
  const e = editor();
  // Select annotation 0 at (15, 15)
  await e.pointer('pointerdown', 15, 15);
  await e.pointer('pointerup', 15, 15);
  assert.equal(e.node('screenshot-strip-marklinks').hidden, false);

  // A colour change is one undo step on the selected mark
  e.node('screenshot-colour').value = '#FF0000';
  await e.node('screenshot-colour').fire('change');
  assert.equal(e.state.operations[0].color, '#FF0000');
  assert.equal(e.state.undo.length, 1);
  await new Promise(resolve => setTimeout(resolve, 0)); // let the commit finish its re-render first

  // The width slider shows its value on input and commits once on change
  e.node('screenshot-width-slider').value = '8';
  await e.node('screenshot-width-slider').fire('input');
  assert.equal(e.state.operations[0].stroke_width, 3);
  assert.equal(e.state.undo.length, 1);
  await e.node('screenshot-width-slider').fire('change');
  assert.equal(e.state.operations[0].stroke_width, 8);
  assert.equal(e.state.undo.length, 2);

  // Outline colour and width
  e.node('screenshot-outline-colour').value = '#00FF00';
  await e.node('screenshot-outline-colour').fire('change');
  e.node('screenshot-outline-width').value = '4';
  await e.node('screenshot-outline-width').fire('change');
  assert.equal(e.state.operations[0].outer_color, '#00FF00');
  assert.equal(e.state.operations[0].outer_width, 4);
  assert.equal(e.state.undo.length, 4);
});

test('width presets scale with the short side and never drop below 2 px', () => {
  const h = helpers();
  assert.equal(h.officekitScreenshotPresetWidth('S', 1500), 4);
  assert.equal(h.officekitScreenshotPresetWidth('M', 1500), 10);
  assert.equal(h.officekitScreenshotPresetWidth('L', 1500), 15);
  assert.equal(h.officekitScreenshotPresetWidth('XL', 1500), 24);
  assert.equal(h.officekitScreenshotPresetWidth('S', 400), 2, 'round(1) is raised to the 2 px minimum');
  assert.equal(h.officekitScreenshotPresetWidth('XL', 0), 2);
  assert.throws(() => h.officekitScreenshotPresetWidth('XXL', 1500), /Choose a width size/);
});

test('text presets scale with the image width: 24, 32, 44, 64 at 2400 px, at least 8 and at most 96', () => {
  const h = helpers();
  assert.deepEqual(['S', 'M', 'L', 'XL'].map(size => h.officekitScreenshotTextPreset(size, 2400)), [24, 32, 44, 64]);
  assert.equal(h.officekitScreenshotTextPreset('S', 1200), 12);
  assert.equal(h.officekitScreenshotTextPreset('S', 100), 8);
  assert.equal(h.officekitScreenshotTextPreset('XL', 4000), 96, 'the engine caps font size at 96');
  assert.deepEqual([h.officekitScreenshotBlockPreset('S'), h.officekitScreenshotBlockPreset('M'), h.officekitScreenshotBlockPreset('L')], [8, 16, 32]);
});

test('mask defaults to black with no outline and keeps black when the rectangle colour changes', async () => {
  const e = editor();
  e.state.tool = 'mask';
  e.context.officekitRefreshScreenshotObjectSelection();
  assert.equal(e.context.officekitScreenshotToolStyle('mask').color, '#000000');
  assert.equal('outer_color' in e.context.officekitScreenshotToolStyle('mask'), false);

  e.state.tool = 'rectangle';
  e.node('screenshot-colour').value = '#FF0000';
  await e.node('screenshot-colour').fire('change');
  assert.equal(e.context.officekitScreenshotToolStyle('rectangle').color, '#FF0000');
  assert.equal(e.context.officekitScreenshotToolStyle('mask').color, '#000000');
});

test('the options strip shows only the active tool controls, for every tool in STRIP', () => {
  const e = editor();
  const { officekitScreenshotStrip: STRIP, officekitScreenshotStripControls: CONTROLS } = e.context;
  for (const tool of Object.keys(STRIP)) {
    e.state.tool = tool;
    e.context.officekitRefreshScreenshotObjectSelection();
    for (const control of CONTROLS) {
      if (control === 'marklinks') continue; // only shown with a mark selected
      const shown = STRIP[tool].includes(control);
      assert.equal(e.node(`screenshot-strip-${control}`).hidden, !shown, `${tool}: ${control}`);
    }
    assert.equal(e.node('screenshot-strip-marklinks').hidden, true, `${tool}: no mark, no links`);
  }
  e.state.tool = 'select';
  e.context.officekitRefreshScreenshotObjectSelection();
  // The strip names the tool; its one-line hint sits on the right (UX-9).
  assert.equal(e.node('screenshot-tool-description').textContent, 'Select');
  assert.equal(e.node('screenshot-tool-hint').textContent, 'Click a mark to edit it');
});

test('a new mark takes the M width preset of the image short side, not a fixed 3 px (SE-4)', () => {
  const e = editor();
  e.state.width = 1600; e.state.height = 1200;
  e.state.tool = 'rectangle';
  e.context.officekitRefreshScreenshotObjectSelection();
  const style = e.context.officekitScreenshotToolStyle('rectangle');
  assert.equal(style.stroke_width, e.context.officekitScreenshotPresetWidth('M', 1200));
  assert.notEqual(style.stroke_width, 3);
});

test('the swatch rows offer the mock palettes and mark the tool colour as selected (UX-5)', () => {
  const e = editor();
  e.state.tool = 'rectangle';
  e.context.officekitRefreshScreenshotObjectSelection();
  const draw = e.node('screenshot-swatches-draw');
  assert.equal(draw.children.length, 6, 'the draw palette has six colours');
  assert.equal(e.node('screenshot-swatches-mask').hidden, true, 'the mask palette is hidden for shapes');
  e.state.tool = 'mask';
  e.context.officekitRefreshScreenshotObjectSelection();
  assert.equal(e.node('screenshot-swatches-mask').hidden, false, 'Mask shows the black and white palette');
  assert.equal(e.node('screenshot-swatches-draw').hidden, true);
});

test('the dock has one text slot: the state hint, and a result that returns to the hint after 3 s (UX-8)', () => {
  const e = editor();
  e.context.officekitShowScreenshotHint('Saved to Desktop.');
  assert.equal(e.node('screenshot-dock-hint').textContent, 'Saved to Desktop.');
  e.context.officekitShowScreenshotHint(null);
  assert.equal(e.node('screenshot-dock-hint').textContent, 'Select · click a mark to edit it');
});

test('the Position popover opens from its link and reports aria-expanded (UX-3)', async () => {
  const e = editor();
  const link = e.node('screenshot-position-link');
  const popover = e.node('screenshot-position-popover');
  assert.equal(popover.hidden, true);
  await link.fire('click');
  assert.equal(popover.hidden, false, 'the first click opens the popover');
  assert.equal(link.getAttribute('aria-expanded'), 'true');
});

test('the strip tables match the approved mock: pen and shapes, highlight, text, mask, blur, pixelate', () => {
  const { officekitScreenshotStrip: STRIP } = editor().context;
  const list = tool => [...STRIP[tool]];
  assert.deepEqual(list('rectangle'), ['colour', 'outline', 'width']);
  assert.deepEqual(list('highlight'), ['fill', 'border']);
  assert.deepEqual(list('text'), ['size', 'colour', 'outline']);
  assert.deepEqual(list('mask'), ['colour']);
  assert.deepEqual(list('blur'), ['note']);
  assert.deepEqual(list('pixelate'), ['block']);
});

test('text auto-fits into small canvas without error and clamps coordinates', async () => {
  const e = editor();
  e.state.width = 77;
  e.state.height = 28;
  e.state.bitmap = { width: 77, height: 28 };
  e.state.tool = 'text';
  // Click on canvas to insert text
  await e.pointer('pointerdown', 10, 5);
  await e.pointer('pointerup', 10, 5);
  assert.ok(e.context.document.activeElement);
  e.context.document.activeElement.value = 'Note';
  await e.context.document.activeElement.fire('blur');
  // Verify an operation was committed and fits in the 77x28 boundaries
  const textOp = e.state.operations.find(op => op.type === 'text');
  assert.ok(textOp);
  assert.ok(textOp.x + textOp.width <= 77);
  assert.ok(textOp.y + textOp.height <= 28);
  assert.ok(textOp.font_size <= 24);
});

test('changing coordinates in advanced region inputs updates selected annotation', async () => {
  const e = editor();
  // Select annotation 0
  await e.pointer('pointerdown', 15, 15);
  await e.pointer('pointerup', 15, 15);

  // Edit X, Y, Width, Height
  e.node('screenshot-region-x').value = '25';
  e.node('screenshot-region-y').value = '35';
  e.node('screenshot-region-width').value = '40';
  e.node('screenshot-region-height').value = '30';
  await e.node('screenshot-region-x').fire('change');

  assert.equal(e.state.operations[0].x, 25);
  assert.equal(e.state.operations[0].y, 35);
  assert.equal(e.state.operations[0].width, 40);
  assert.equal(e.state.operations[0].height, 30);
});

test('holding Space pans and releasing it restores the tool that was active', async () => {
  const e = editor(); e.state.tool = 'arrow';
  await e.key({ key: ' ', code: 'Space' });
  assert.equal(e.state.tool, 'pan');
  await e.key({ key: ' ', code: 'Space', repeat: true });
  await e.keyup({ key: ' ', code: 'Space' });
  assert.equal(e.state.tool, 'arrow');
  assert.equal(e.state.spaceRestore, null);
});

test('Enter with a drawing tool places a mark a quarter of the frame, centred, and selects it', async () => {
  const e = editor(); e.state.tool = 'rectangle';
  await e.key({ key: 'Enter' });
  const mark = e.state.operations[1];
  assert.deepEqual([mark.type, mark.x, mark.y, mark.width, mark.height], ['rectangle', 25, 25, 50, 50]);
  assert.equal(e.state.tool, 'select');
  assert.equal(e.node('screenshot-strip-marklinks').hidden, false, 'the new mark is selected');
  assert.equal(e.state.undo.length, 1);
});

test('Enter with the Select tool places nothing', async () => {
  const e = editor(); e.state.tool = 'select';
  await e.key({ key: 'Enter' });
  assert.equal(e.state.operations.length, 1);
  assert.equal(e.state.undo.length, 0);
});

test('Option+arrows resize the selected mark from the bottom-right; Shift steps by 10 px', async () => {
  const e = editor();
  e.state.operations = [{ type: 'rectangle', x: 10, y: 10, width: 30, height: 20, color: '#112233', outer_color: '#FFFFFF', stroke_width: 3, outer_width: 2 }];
  e.context.officekitSelectScreenshotObject(0);
  await e.key({ key: 'ArrowRight', altKey: true });
  assert.deepEqual([e.state.operations[0].x, e.state.operations[0].width], [10, 31]);
  await e.key({ key: 'ArrowDown', altKey: true, shiftKey: true });
  assert.deepEqual([e.state.operations[0].y, e.state.operations[0].height], [10, 30]);
  await e.key({ key: 'ArrowLeft' });
  assert.equal(e.state.operations[0].x, 9, 'a plain arrow still moves the mark');
  assert.equal(e.state.undo.length, 3);
});

test('⌘C copies only outside inputs and only without a text selection', async () => {
  const e = editor(); let copies = 0;
  e.context.officekitCopyEditedScreenshot = async () => { copies++; };
  e.context.document.activeElement = { tagName: 'INPUT' };
  await e.key({ key: 'c', metaKey: true });
  assert.equal(copies, 0, 'inside an input');
  e.context.document.activeElement = null;
  e.context.getSelection = () => ({ toString: () => 'selected words' });
  await e.key({ key: 'c', metaKey: true });
  assert.equal(copies, 0, 'with a text selection');
  e.context.getSelection = () => ({ toString: () => '' });
  await e.key({ key: 'c', metaKey: true });
  assert.equal(copies, 1);
});

test('a rectangle drag draws an SVG mark in the overlay until the exact render resolves', async () => {
  const e = editor(); e.state.tool = 'rectangle';
  let release;
  e.context.officekitRenderScreenshotPreview = () => new Promise(resolve => { release = resolve; });
  e.context.officekitApplyScreenshotRegion = async (x, y, width, height) => {
    e.state.operations = [...e.state.operations, { type: 'rectangle', x, y, width, height, color: '#287BDD', outer_color: '#FFFFFF', stroke_width: 3, outer_width: 2 }];
    await e.context.officekitRenderScreenshotPreview();
  };
  await e.pointer('pointerdown', 60, 60);
  await e.pointer('pointermove', 80, 75);
  const svgs = () => e.stage().filter(n => n.tagName === 'svg');
  assert.equal(svgs().length, 1, 'the draft is an SVG in the stage while dragging');
  assert.ok(svgs()[0].children.some(n => n.tagName === 'rect'), 'the SVG holds the rectangle');
  const up = e.pointer('pointerup', 80, 75);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(svgs().length, 1, 'the overlay stays up while the exact render is pending');
  release();
  await up;
  assert.equal(svgs().length, 0, 'the overlay clears once the render resolves');
});

test('crop: a drag sets a pending crop; Copy and Save step aside; Esc restores them', async () => {
  const e = editor(); e.state.tool = 'crop';
  await e.pointer('pointerdown', 10, 10); await e.pointer('pointermove', 50, 40); await e.pointer('pointerup', 50, 40);
  assert.deepEqual(JSON.parse(JSON.stringify(e.state.crop)), { x: 10, y: 10, width: 40, height: 30 });
  assert.equal(e.state.operations.length, 1, 'the image is not cropped until Apply');
  assert.equal(e.node('screenshot-copy-button').hidden, true);
  assert.equal(e.node('screenshot-save-group').hidden, true);
  assert.equal(e.node('screenshot-crop-actions').hidden, false);
  await e.key({ key: 'Escape' });
  assert.equal(e.state.crop, null);
  assert.equal(e.node('screenshot-copy-button').hidden, false);
  assert.equal(e.node('screenshot-save-group').hidden, false);
  assert.equal(e.node('screenshot-crop-actions').hidden, true);
  assert.equal(e.state.undo.length, 0);
});

test('crop: Enter applies the pending crop as one undo step', async () => {
  const e = editor(); e.state.tool = 'crop';
  await e.pointer('pointerdown', 10, 10); await e.pointer('pointermove', 50, 40); await e.pointer('pointerup', 50, 40);
  await e.key({ key: 'Enter' });
  const last = e.state.operations.at(-1);
  assert.deepEqual([last.type, last.x, last.y, last.width, last.height], ['crop', 10, 10, 40, 30]);
  assert.equal(e.state.crop, null);
  assert.equal(e.state.undo.length, 1, 'Apply is one undo step');
  assert.equal(e.node('screenshot-copy-button').hidden, false);
});

test('crop ratio chips refit the pending crop, keeping its top-left corner', async () => {
  const e = editor(); e.state.tool = 'crop';
  await e.pointer('pointerdown', 10, 10); await e.pointer('pointermove', 50, 40); await e.pointer('pointerup', 50, 40);
  e.context.officekitApplyScreenshotCropRatio('1:1');
  assert.deepEqual(JSON.parse(JSON.stringify(e.state.crop)), { x: 10, y: 10, width: 40, height: 40 });
  assert.equal(e.state.cropRatio, '1:1');
});

test('the width slider shows its value on input and commits once, on change', async () => {
  const e = editor();
  e.context.officekitSelectScreenshotObject(0);
  const slider = e.node('screenshot-width-slider');
  slider.value = '5';
  await slider.fire('input', {});
  assert.equal(e.state.undo.length, 0, 'input does not commit');
  await slider.fire('change', {});
  assert.equal(e.state.undo.length, 1);
  assert.equal(e.state.operations[0].stroke_width, 5);
});

test('? opens the shortcut sheet', async () => {
  const e = editor(); let opened = 0;
  const sheet = e.node('screenshot-shortcuts');
  sheet.showModal = () => { opened++; sheet.open = true; };
  await e.key({ key: '?', shiftKey: true });
  assert.equal(opened, 1);
});

test('text: Escape saves the typed text and the editor uses the mark size and outline', async () => {
  const e = editor(); e.state.tool = 'text';
  await e.pointer('pointerdown', 60, 60);
  const input = e.stage().find(n => n.tagName === 'TEXTAREA');
  assert.ok(input, 'the text editor opens over the canvas');
  assert.equal(input.value, '', 'a new text box starts empty');
  assert.match(input.style.textShadow, /#FFFFFF/i, 'the outline is applied');
  input.value = 'Hello';
  await input.fire('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
  await new Promise(resolve => setImmediate(resolve)); // finish() runs after the key handler returns
  assert.equal(e.state.operations.at(-1).text, 'Hello');
  assert.equal(e.state.tool, 'select');
});

test('text: Enter adds a line and keeps the editor open, ⌘Enter saves, and a 21st line is refused', async () => {
  const e = editor(); e.state.tool = 'text';
  await e.pointer('pointerdown', 60, 60);
  const input = e.stage().find(n => n.tagName === 'TEXTAREA');
  const before = e.state.operations.length;
  const press = async (event) => {
    let prevented = false;
    await input.fire('keydown', { preventDefault() { prevented = true; }, stopPropagation() {}, ...event });
    return prevented;
  };
  input.value = 'Hi';
  assert.equal(await press({ key: 'Enter' }), false, 'Enter is left to the textarea, which inserts the line');
  assert.equal(e.state.operations.length, before, 'Enter does not save');
  assert.ok(e.stage().includes(input), 'the editor stays open after Enter');
  assert.equal(input.rows, 1, 'the box grows with its lines (rows follow the value on input)');
  input.value = 'Hi\nYou';
  await input.fire('input', {});
  assert.equal(input.rows, 2);
  assert.equal(await press({ key: 'Enter', metaKey: true }), true, '⌘Enter finishes');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(e.state.operations.at(-1).text, 'Hi\nYou');
  assert.equal(e.state.operations.length, before + 1);
});

test('text: a 21st line is refused while typing, so the twenty-line limit holds in the editor too', async () => {
  const e = editor(); e.state.tool = 'text';
  await e.pointer('pointerdown', 60, 60);
  const input = e.stage().find(n => n.tagName === 'TEXTAREA');
  input.value = Array.from({ length: 20 }, () => 'a').join('\n');
  let prevented = false;
  await input.fire('keydown', { key: 'Enter', preventDefault() { prevented = true; }, stopPropagation() {} });
  assert.equal(prevented, true, 'Enter on the twentieth line does not add a twenty-first');
});

test('text fitting measures multi-line text as its widest line by its line count', () => {
  const h = helpers();
  const one = h.officekitScreenshotFitText('Hello', 24, 2, 2000, 2000, 10, 10);
  assert.deepEqual({ ...one }, { font_size: 24, width: 100, height: 43, x: 10, y: 10 }, 'one line keeps its existing box');
  const three = h.officekitScreenshotFitText('Hi\nHello\nA', 24, 2, 2000, 2000, 10, 10);
  assert.equal(three.width, 100, 'the width is the widest line');
  assert.ok(three.height >= 3 * 24 * 1.2 && three.height <= 3 * 24 * 1.2 + 24 * 0.4 + 4 + 1, 'the height is the line count times the line height, plus the padding');
  const tall = h.officekitScreenshotFitText('a\nb\nc\nd\ne', 64, 0, 2000, 120, 0, 0);
  assert.ok(tall.height <= 120, 'a block taller than the canvas is shrunk to fit it');
  assert.ok(tall.font_size < 64);
});

test('overlay layers sit in the stage scroll content, so a scrolled stage keeps the crop on the image', () => {
  const e = editor();
  e.node('screenshot-canvas').getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 200 });
  Object.assign(e.node('screenshot-canvas-stage'), { scrollLeft: 40, scrollTop: 25 });
  e.state.crop = { x: 0, y: 0, width: 50, height: 50 };
  e.context.officekitRenderScreenshotCrop();
  const [layer] = e.stage().filter(n => n.tagName === 'svg');
  assert.equal(layer.style.left, '50px');
  assert.equal(layer.style.top, '45px');
});

test('a ResizeObserver on the canvas repositions the overlay layers; a stage scroll needs no work (CR-19)', () => {
  const e = editor();
  e.state.crop = { x: 0, y: 0, width: 50, height: 50 };
  e.context.officekitRenderScreenshotCrop();
  const canvas = e.node('screenshot-canvas'), stage = e.node('screenshot-canvas-stage');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 240 });
  e.resize();
  const [layer] = e.stage().filter(n => n.tagName === 'svg');
  assert.equal(layer.style.width, '300px');
  assert.equal(layer.style.height, '240px');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 150, height: 120 });
  e.resize();
  assert.equal(layer.style.width, '150px');
  // The layers live in the stage's scroll content, so a scroll moves them with the image and nothing is re-placed.
  stage.scrollLeft = 12;
  stage.fire('scroll');
  assert.equal(layer.style.left, '0px');
  assert.equal(layer.style.width, '150px');
});

test('Rotate cancels a pending crop, because the crop pointed at the old frame', async () => {
  const e = editor();
  e.state.crop = { x: 10, y: 10, width: 40, height: 30 };
  await e.node('screenshot-rotate').fire('click');
  assert.equal(e.state.crop, null);
  assert.equal(e.state.operations.at(-1).type, 'rotate');
});

test('a press that moves less than 4 px does not replace a pending crop', async () => {
  const e = editor(); e.state.tool = 'crop';
  await e.pointer('pointerdown', 10, 10); await e.pointer('pointermove', 50, 40); await e.pointer('pointerup', 50, 40);
  const pending = JSON.parse(JSON.stringify(e.state.crop));
  await e.pointer('pointerdown', 60, 60); await e.pointer('pointermove', 62, 61); await e.pointer('pointerup', 62, 61);
  assert.deepEqual(JSON.parse(JSON.stringify(e.state.crop)), pending);
});

test('Space pans only when focus is on the canvas, never on a button', async () => {
  const e = editor(); e.state.tool = 'arrow';
  e.context.document.activeElement = e.node('screenshot-copy-button');
  const onButton = { key: ' ', code: 'Space', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  await e.dispatchKey(onButton);
  assert.equal(onButton.defaultPrevented, false, 'the button keeps its own Space activation');
  assert.equal(e.state.tool, 'arrow');
  e.context.document.activeElement = e.node('screenshot-canvas');
  await e.dispatchKey({ key: ' ', code: 'Space', preventDefault() {} });
  assert.equal(e.state.tool, 'pan');
});

test('Enter places a default mark and prevents its own default before any await', async () => {
  const e = editor(); e.state.tool = 'rectangle';
  const event = { key: 'Enter', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  const placed = e.dispatchKey(event);
  assert.equal(event.defaultPrevented, true, 'the default is prevented while dispatch is still running');
  await placed;
  assert.equal(e.state.operations.length, 2);
});

test('held arrow keys move a mark as one undo step, committed on keyup', async () => {
  const e = editor();
  e.context.officekitSelectScreenshotObject(0);
  let renders = 0;
  e.context.officekitRenderScreenshotPreview = async () => { renders++; };
  await e.dispatchKey({ key: 'ArrowRight', code: 'ArrowRight', preventDefault() {} });
  for (let i = 0; i < 4; i++) await e.dispatchKey({ key: 'ArrowRight', code: 'ArrowRight', repeat: true, preventDefault() {} });
  assert.equal(e.state.operations[0].x, 15, 'every repeat moves the mark');
  assert.equal(e.state.undo.length, 1, 'the held run is one history step');
  assert.equal(e.state.undo[0][0].x, 10, 'undo returns to the position before the run');
  await e.keyup({ key: 'ArrowRight', code: 'ArrowRight' });
  assert.equal(e.state.undo.length, 1);
  assert.equal(renders, 2, 'the exact render runs once for the first step and once when the run ends');
});

test('Rotate left sends one rotate operation with quarter_turns 3', async () => {
  const e = editor();
  await e.node('screenshot-rotate-left').fire('click');
  assert.deepEqual(JSON.parse(JSON.stringify(e.state.operations.at(-1))), { type: 'rotate', quarter_turns: 3 });
  assert.equal(e.state.operations.filter(op => op.type === 'rotate').length, 1);
});

test('a counter-clockwise quarter turn (quarter_turns 3) maps existing marks and moves counter-clockwise', () => {
  const h = helpers();
  const ops = [{ type: 'rectangle', x: 10, y: 20, width: 30, height: 15 }, { type: 'rotate', quarter_turns: 3 }];
  assert.deepEqual(JSON.parse(JSON.stringify(h.officekitScreenshotObjectBounds(ops, 0, 100, 80))), { x: 20, y: 60, width: 15, height: 30 });
  const moved = h.officekitMoveScreenshotObject(ops, 0, 4, 3, 100, 80);
  assert.deepEqual({ x: moved.x, y: moved.y }, { x: 7, y: 24 });
});

test('text re-edit keeps the mark its own colour, outline and size, not the Text tool defaults', async () => {
  const e = editor();
  Object.assign(e.state, { width: 400, height: 300, bitmap: { width: 400, height: 300 } });
  e.state.operations = [{ type: 'text', text: 'Hi', x: 10, y: 10, width: 100, height: 80, color: '#FF0000', outer_color: '#00FF00', stroke_width: 3, outer_width: 4, font_size: 60 }];
  e.context.officekitScreenshotOpenTextEditor({ x: 10, y: 10 }, 0);
  const [box] = e.stage().filter(n => n.tagName === 'TEXTAREA');
  await box.fire('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
  await new Promise(resolve => setImmediate(resolve));
  const [op] = e.state.operations;
  assert.equal(op.color, '#FF0000');
  assert.equal(op.outer_color, '#00FF00');
  assert.equal(op.outer_width, 4);
  assert.equal(op.font_size, 60);
});

test('pasted text is normalised: tabs become spaces, and text beyond twenty lines is cut with a notice', async () => {
  const e = editor();
  const statuses = [];
  e.context.officekitScreenshotStatus = message => statuses.push(message);
  e.context.officekitScreenshotOpenTextEditor({ x: 10, y: 10 });
  const [box] = e.stage().filter(n => n.tagName === 'TEXTAREA');
  box.value = `one\ttwo\r\n${Array.from({ length: 24 }, (_, i) => `line ${i}`).join('\n')}`;
  await box.fire('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} });
  await new Promise(resolve => setImmediate(resolve));
  const [op] = e.state.operations.slice(-1);
  assert.equal(op.text.split('\n').length, 20);
  assert.ok(op.text.startsWith('one    two\n'), 'the tab becomes spaces');
  assert.ok(statuses.some(message => /20 lines/.test(message)), 'the cut is reported');
});

test('a click outside an open text box only finishes it; it does not open a second box', async () => {
  const e = editor(); e.state.tool = 'text';
  await e.pointer('pointerdown', 40, 40);
  const [box] = e.stage().filter(n => n.tagName === 'TEXTAREA');
  box.value = 'typed';
  box.blur = () => box.fire('blur');
  box.remove = () => { box.removed = true; };
  // Focusing the canvas blurs the open text box, as a browser does.
  e.node('screenshot-canvas').focus = () => box.blur();
  await e.pointer('pointerdown', 80, 80);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(e.stage().filter(n => n.tagName === 'TEXTAREA' && !n.removed).length, 0, 'no second box opens');
  assert.equal(e.state.operations.at(-1).text, 'typed', 'the first box was saved');
});

test('the width presets are clamped to the engine width range of 32 px', () => {
  const h = helpers();
  assert.equal(h.officekitScreenshotPresetWidth('XL', 4000), 32);
  assert.equal(h.officekitScreenshotPresetWidth('M', 1000), 7);
});

test('the strip drops its items in order when it runs out of width: hint, px value, slider, then swatches (UX-18)', () => {
  const e = editor();
  const bar = e.node('screenshot-options-bar');
  const hint = e.node('screenshot-tool-hint'), value = e.node('screenshot-width-value'), slider = e.node('screenshot-width-slider');
  const swatches = e.node('screenshot-swatches-draw');
  bar.querySelectorAll = () => [swatches];
  // Each item's removal frees a fixed width: 40 px, 20 px, 30 px, then 60 px when the swatches collapse.
  let content = 500;
  Object.defineProperty(bar, 'clientWidth', { get: () => 400 });
  Object.defineProperty(bar, 'scrollWidth', { get: () => content - (hint.hidden ? 40 : 0) - (value.hidden ? 20 : 0) - (slider.hidden ? 30 : 0) - (swatches.dataset.collapsed ? 60 : 0) });
  e.resize();
  assert.equal(hint.hidden, true);
  assert.equal(value.hidden, true);
  assert.equal(slider.hidden, true);
  assert.equal(swatches.dataset.collapsed, 'true');
  // A strip that fits after the hint goes no further, and the other items stay.
  content = 430;
  e.resize();
  assert.equal(hint.hidden, true);
  assert.equal(value.hidden, false);
  assert.equal(slider.hidden, false);
  assert.equal(swatches.dataset.collapsed, undefined);
});

test('Escape closes an open menu before it cancels a pending crop (QA-2)', async () => {
  const e = editor();
  e.state.crop = { x: 10, y: 10, width: 40, height: 30 };
  e.node('screenshot-save-menu').open = true;
  await e.key({ key: 'Escape' });
  assert.equal(e.node('screenshot-save-menu').open, false);
  assert.notEqual(e.state.crop, null, 'the first Escape only closes the menu');
  await e.key({ key: 'Escape' });
  assert.equal(e.state.crop, null);
});

test('Enter on a focused Cancel crop does not apply the crop (CR-17)', async () => {
  const e = editor();
  e.state.crop = { x: 10, y: 10, width: 40, height: 30 };
  e.node('screenshot-crop-cancel').focus();
  await e.key({ key: 'Enter' });
  assert.equal(e.state.operations.length, 1, 'Enter is left to the button, so nothing is cropped');
  assert.notEqual(e.state.crop, null);
});

// ---- Click-to-place stamps (approved mock, 2026-12-12) ----

const plain = value => JSON.parse(JSON.stringify(value));
// A Size button as the editor binds it: data-stamp-size, a click handler and aria-pressed.
const stampButton = size => ({ dataset: { stampSize: size }, attrs: { 'data-stamp-size': size }, handlers: [],
  addEventListener(type, fn) { this.handlers.push(fn); }, setAttribute(key, value) { this.attrs[key] = String(value); },
  getAttribute(key) { return this.attrs[key] ?? null; } });

test('a click with the Stamp tool places the chosen stamp centred on the point and keeps the tool', async () => {
  const e = editor();
  e.state.tool = 'stamp'; e.state.stamp = 'check'; e.state.operations = [];
  await e.pointer('pointerdown', 60, 50);
  await e.pointer('pointerup', 60, 50);
  assert.equal(e.state.operations.length, 1, 'one click is one stamp');
  const stamp = plain(e.state.operations[0]);
  assert.deepEqual(stamp.points, [[60, 50]]);
  assert.equal(stamp.stamp, 'check');
  assert.equal(stamp.size, 28, 'the M size on a small image');
  assert.ok(stamp.x <= 60 - 14 && stamp.x + stamp.width > 60 + 14, 'the box holds the whole badge across');
  assert.ok(stamp.y <= 50 - 14 && stamp.y + stamp.height > 50 + 14, 'and down');
  assert.equal(stamp.color, undefined, 'a stamp carries no colour fields');
  assert.equal(e.state.tool, 'stamp', 'the tool stays on Stamp for the next click');
  assert.equal(e.state.undo.length, 1, 'the stamp is one undo step');
  assert.equal(e.node('screenshot-strip-marklinks').hidden, true, 'nothing is selected, so the next click places another');
});

test('three clicks make three stamps (a checklist), each where it was clicked', async () => {
  const e = editor();
  e.state.tool = 'stamp'; e.state.stamp = 'x'; e.state.operations = [];
  for (const y of [20, 45, 70]) { await e.pointer('pointerdown', 30, y); await e.pointer('pointerup', 30, y); }
  assert.deepEqual(plain(e.state.operations.map(op => [op.stamp, op.points])), [['x', [[30, 20]]], ['x', [[30, 45]]], ['x', [[30, 70]]]]);
  assert.equal(e.state.undo.length, 3);
});

test('a click over another mark places a stamp on it instead of selecting the mark', async () => {
  const e = editor();
  e.state.tool = 'stamp'; e.state.stamp = 'check';
  await e.pointer('pointerdown', 15, 15);
  await e.pointer('pointerup', 15, 15);
  assert.equal(e.state.operations.length, 2, 'the highlight is kept and a stamp is added over it');
  assert.deepEqual(plain(e.state.operations[1].points), [[15, 15]]);
  assert.equal(e.state.tool, 'stamp');
});

test('a press that wanders up to 6 screen px is still a click; the stamp goes where it was pressed', async () => {
  const e = editor();
  e.state.tool = 'stamp'; e.state.stamp = 'check'; e.state.operations = [];
  await e.pointer('pointerdown', 50, 50);
  await e.pointer('pointermove', 54, 54);
  await e.pointer('pointerup', 54, 54);
  assert.equal(e.state.operations.length, 1);
  assert.deepEqual(plain(e.state.operations[0].points), [[50, 50]]);
});

test('a drag of more than 6 px draws a callout from the stamp to the release point, at the stamp size', async () => {
  const e = editor();
  e.state.tool = 'stamp'; e.state.stamp = 'heart'; e.state.operations = [];
  await e.pointer('pointerdown', 30, 30);
  await e.pointer('pointermove', 70, 60);
  await e.pointer('pointerup', 70, 60);
  const callout = plain(e.state.operations[0]);
  assert.deepEqual(callout.points, [[30, 30], [70, 60]]);
  assert.equal(callout.stamp, 'heart');
  assert.equal(callout.size, 28);
  assert.equal(callout.stroke_width, undefined, 'style fields are dropped as before');
  assert.equal(e.state.tool, 'select', 'a finished callout selects it, as before');
});

test('stamp size presets are 20, 28 and 40 px up to an 800 px short side, then scale with the image', () => {
  const { officekitScreenshotStampPreset: preset } = editor().context;
  assert.deepEqual(['S', 'M', 'L'].map(size => preset(size, 800)), [20, 28, 40]);
  assert.deepEqual(['S', 'M', 'L'].map(size => preset(size, 300)), [20, 28, 40], 'small images keep the base sizes');
  assert.deepEqual(['S', 'M', 'L'].map(size => preset(size, 1800)), [45, 63, 90]);
  assert.equal(preset('L', 40000), 256, 'never past the engine limit');
  assert.throws(() => preset('XL', 800), /S, M or L/);
});

test('stampOperation clamps the point and the box to the image and the size to 12-256', () => {
  const { officekitScreenshotStampOperation: stampOperation } = editor().context;
  const corner = plain(stampOperation('alert', [0, 0], 40, 100, 80));
  assert.deepEqual([corner.x, corner.y, corner.points], [0, 0, [[0, 0]]]);
  assert.equal(corner.width, 23); assert.equal(corner.height, 23);
  const edge = plain(stampOperation('alert', [140, 95], 40, 100, 80));
  assert.deepEqual(edge.points, [[99, 79]], 'a point past the edge is pulled onto the image');
  assert.equal(edge.x + edge.width, 100); assert.equal(edge.y + edge.height, 80);
  assert.equal(stampOperation('check', [50, 40], 2, 100, 80).size, 12);
  assert.equal(stampOperation('check', [50, 40], 999, 100, 80).size, 256);
  assert.throws(() => stampOperation('smile', [50, 40], 24, 100, 80), /Choose a stamp/);
  assert.throws(() => stampOperation('check', [50], 24, 100, 80), /Click where/);
  assert.throws(() => stampOperation('check', [50, 40], 24, 0, 80), /image first/);
});

test('the Size buttons set the size of new stamps', async () => {
  const sizeButtons = ['S', 'M', 'L'].map(stampButton);
  const e = editor({ selectors: { '[data-stamp-size]': sizeButtons } });
  e.state.tool = 'stamp'; e.state.stamp = 'check'; e.state.operations = [];
  await sizeButtons[2].handlers[0]();
  e.context.officekitRefreshScreenshotObjectSelection();
  assert.equal(sizeButtons[2].getAttribute('aria-pressed'), 'true', 'L is pressed');
  assert.equal(sizeButtons[1].getAttribute('aria-pressed'), 'false');
  await e.pointer('pointerdown', 50, 50); await e.pointer('pointerup', 50, 50);
  assert.equal(e.state.operations[0].size, 40);
});

test('the Size buttons resize a selected stamp around its centre, as one undo step', async () => {
  const sizeButtons = ['S', 'M', 'L'].map(stampButton);
  const e = editor({ selectors: { '[data-stamp-size]': sizeButtons } });
  e.state.operations = [e.context.officekitScreenshotStampOperation('check', [50, 50], 20, 100, 100)];
  e.context.officekitSelectScreenshotObject(0);
  await sizeButtons[2].handlers[0]();
  const resized = plain(e.state.operations[0]);
  assert.equal(resized.size, 40);
  assert.deepEqual(resized.points, [[50, 50]], 'it stays where it was');
  assert.deepEqual(resized, plain(e.context.officekitScreenshotStampOperation('check', [50, 50], 40, 100, 100)), 'exactly the box of a 40 px stamp there');
  assert.equal(e.state.undo.length, 1);
});

test('a placed stamp is hit on its badge, moves with its box and resizes as a circle', () => {
  const { context } = editor();
  const stamp = context.officekitScreenshotStampOperation('question', [50, 40], 24, 100, 80);
  const ops = [stamp];
  assert.equal(context.officekitHitScreenshotObject(ops, 58, 40, 100, 80, -1, 'select'), 0, 'inside the badge');
  assert.equal(context.officekitHitScreenshotObject(ops, 50, 60, 100, 80, -1, 'select'), -1, 'well outside it');
  const moved = plain(context.officekitMoveScreenshotObject(ops, 0, 10, -5, 100, 80));
  assert.deepEqual(moved.points, [[60, 35]]);
  const resized = plain(context.officekitResizeScreenshotObject(ops, 0, 'br', 10, 10, 100, 80));
  assert.equal(resized.size, 44, 'the corner moving out 10 px grows the diameter by 20');
  assert.equal(resized.points.length, 1, 'still a placed stamp, not a callout');
  assert.deepEqual(resized.points, [[50, 40]], 'it keeps its centre');
  // The other two corners grow it outward too (QA-12).
  assert.equal(plain(context.officekitResizeScreenshotObject(ops, 0, 'tr', 5, -5, 100, 80)).size, 34);
  assert.equal(plain(context.officekitResizeScreenshotObject(ops, 0, 'bl', -5, 5, 100, 80)).size, 34);
  // Dragging the top-left corner inward shrinks it, down to the smallest stamp.
  assert.equal(plain(context.officekitResizeScreenshotObject(ops, 0, 'tl', 5, 5, 100, 80)).size, 14);
  assert.equal(plain(context.officekitResizeScreenshotObject(ops, 0, 'tl', 50, 50, 100, 80)).size, 12);
});

test('a stamp placed at the image edge keeps its size and whole badge when moved or resized (CR-1)', () => {
  const { context } = editor();
  // A checklist down the left margin: the box is clipped at x = 0, the badge is not.
  const stamp = context.officekitScreenshotStampOperation('check', [5, 40], 28, 200, 80);
  assert.equal(stamp.x, 0);
  assert.ok(stamp.width < 28, 'the box is clipped at the edge');
  const ops = [stamp];
  const moved = plain(context.officekitMoveScreenshotObject(ops, 0, 30, 0, 200, 80));
  assert.deepEqual(moved, plain(context.officekitScreenshotStampOperation('check', [35, 40], 28, 200, 80)), 'rebuilt whole once inside');
  assert.equal(moved.width, 33, 'the full badge box again (28 + 2 × 2 + 1)');
  // Repeated resizes with no drag leave it exactly as it was: no creep, no jump.
  let op = stamp;
  for (let i = 0; i < 5; i += 1) op = plain(context.officekitResizeScreenshotObject([op], 0, 'br', 0, 0, 200, 80));
  assert.deepEqual(op.points, [[5, 40]]);
  assert.equal(op.size, 28);
  // Moving past the edge keeps the centre on the image.
  assert.deepEqual(plain(context.officekitMoveScreenshotObject(ops, 0, -50, 0, 200, 80)).points, [[0, 40]]);
});

test('Enter with the Stamp tool places a stamp in the centre, not a callout', async () => {
  const e = editor(); e.state.tool = 'stamp'; e.state.stamp = 'check';
  await e.key({ key: 'Enter' });
  const stamp = plain(e.state.operations[1]);
  assert.deepEqual(stamp.points, [[50, 50]]);
  assert.equal(stamp.size, 28);
});

test('the Stamp strip shows Size, and its title and hint say click to place and drag to point', () => {
  const e = editor();
  const { officekitScreenshotStrip: STRIP } = e.context;
  assert.deepEqual([...STRIP.stamp], ['stampsize']);
  assert.deepEqual([...STRIP.frame], ['frame']);
  e.state.tool = 'stamp'; e.state.stamp = 'question';
  e.context.officekitRefreshScreenshotObjectSelection();
  assert.equal(e.node('screenshot-strip-stampsize').hidden, false);
  assert.equal(e.node('screenshot-tool-hint').textContent, 'Click to place · drag to point at something');
  assert.equal(e.context.officekitScreenshotToolTitle('stamp'), 'Question stamp selected · click to place, drag to point');
});

test('the Frame tool takes no canvas gesture, and F selects it', async () => {
  const e = editor(); e.state.tool = 'frame';
  await e.pointer('pointerdown', 50, 50); await e.pointer('pointermove', 80, 80); await e.pointer('pointerup', 80, 80);
  assert.equal(e.state.operations.length, 1, 'nothing is drawn');
  assert.equal(e.state.regions, undefined);
  e.state.tool = 'select';
  await e.key({ key: 'f' });
  assert.equal(e.state.tool, 'frame');
});

test('the frame backdrop is placed again whenever the overlay layers are', () => {
  const e = editor();
  let placed = 0;
  e.context.officekitPlaceScreenshotFrame = () => { placed += 1; };
  e.context.officekitRepositionScreenshotLayers();
  assert.equal(placed, 1);
});

// ---- Auto crop: the editor's pending-crop hook and the shared current image ----

// The Auto chip as the strip renders it: data-crop-auto and aria-pressed.
const autoChip = () => ({ dataset: { cropAuto: '' }, attrs: {}, setAttribute(key, value) { this.attrs[key] = String(value); }, getAttribute(key) { return this.attrs[key] ?? null; } });

test('an Auto crop is a pending crop: clamped to the image, Ratio back to Free, and the Auto chip pressed', async () => {
  const chip = autoChip();
  const e = editor({ selectors: { '[data-crop-auto]': [chip] } });
  e.state.tool = 'crop'; e.state.cropRatio = '16:9';
  const crop = e.context.officekitSetScreenshotPendingCrop({ x: -4.4, y: 6.6, width: 200, height: 30.2 }, true);
  assert.deepEqual(plain(crop), { x: 0, y: 7, width: 100, height: 30 });
  assert.deepEqual(plain(e.state.crop), { x: 0, y: 7, width: 100, height: 30, auto: true });
  assert.equal(e.state.cropRatio, 'free');
  assert.equal(chip.attrs['aria-pressed'], 'true');
  assert.equal(e.node('screenshot-crop-actions').hidden, false, 'the dock shows Apply crop');
  assert.equal(e.node('screenshot-crop-size').textContent, '100 × 30');
  assert.equal(e.state.undo.length, 0, 'nothing is cut until Apply');
  // Apply is one undo step and releases the chip.
  await e.key({ key: 'Enter' });
  assert.deepEqual(plain(e.state.operations.at(-1)), { type: 'crop', x: 0, y: 7, width: 100, height: 30 });
  assert.equal(e.state.undo.length, 1);
  assert.equal(chip.attrs['aria-pressed'], 'false');
});

test('redrawing, refitting or cancelling an Auto crop releases the Auto chip; a failed apply keeps it', async () => {
  const chip = autoChip();
  const e = editor({ selectors: { '[data-crop-auto]': [chip] } });
  e.state.tool = 'crop';
  e.context.officekitSetScreenshotPendingCrop({ x: 5, y: 5, width: 50, height: 40 }, true);
  await e.pointer('pointerdown', 10, 10); await e.pointer('pointermove', 50, 40); await e.pointer('pointerup', 50, 40);
  assert.equal(chip.attrs['aria-pressed'], 'false', 'a dragged crop');

  e.context.officekitSetScreenshotPendingCrop({ x: 5, y: 5, width: 50, height: 40 }, true);
  e.context.officekitApplyScreenshotCropRatio('1:1');
  assert.equal(chip.attrs['aria-pressed'], 'false', 'a ratio refit');

  e.context.officekitSetScreenshotPendingCrop({ x: 5, y: 5, width: 50, height: 40 }, true);
  await e.key({ key: 'Escape' });
  assert.equal(e.state.crop, null);
  assert.equal(chip.attrs['aria-pressed'], 'false', 'Esc');

  e.context.officekitSetScreenshotPendingCrop({ x: 5, y: 5, width: 50, height: 40 }, true);
  e.context.officekitClearScreenshotCrop();
  assert.equal(chip.attrs['aria-pressed'], 'false', 'undo, redo or rotate');

  e.context.officekitSetScreenshotPendingCrop({ x: 5, y: 5, width: 50, height: 40 }, true);
  e.context.officekitValidateScreenshotOperations = () => { throw new Error('Too many edits.'); };
  assert.equal(await e.context.officekitApplyScreenshotCrop(), false);
  assert.deepEqual(plain(e.state.crop), { x: 5, y: 5, width: 50, height: 40, auto: true });
  assert.equal(chip.attrs['aria-pressed'], 'true', 'the proposal stays when the apply fails');

  // A crop set by hand (not Auto) leaves the chip up.
  e.context.officekitSetScreenshotPendingCrop({ x: 1, y: 1, width: 20, height: 20 });
  assert.equal(chip.attrs['aria-pressed'], 'false');
});

test('a pending crop needs an image and a real rectangle', () => {
  const e = editor();
  assert.throws(() => e.context.officekitSetScreenshotPendingCrop({ x: 0, y: 0, width: Number.NaN, height: 5 }), /not a rectangle/);
  assert.throws(() => e.context.officekitSetScreenshotPendingCrop(null), /not a rectangle/);
  e.state.bitmap = null;
  assert.throws(() => e.context.officekitSetScreenshotPendingCrop({ x: 0, y: 0, width: 5, height: 5 }), /Choose an image first/);
});

test('the current image is the original when unedited, otherwise a fresh PNG render, never the last saved file', async () => {
  const e = editor();
  const original = { name: 'shot.png' }, rendered = { size: 5 }, calls = [];
  e.context.officekitEditScreenshot = async (...args) => { calls.push(args); return { blob: rendered }; };
  e.state.original = original;
  // The last save carried the frame (or JPEG loss): it must not be read back as the working image.
  e.state.lastExport = { blob: { size: 1, framed: true } };
  assert.equal(await e.context.officekitScreenshotCurrentImage(), rendered);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], original);
  assert.equal(calls[0][1], e.state.operations);
  assert.equal(calls[0][2], 'png');
  e.state.operations = [];
  assert.equal(await e.context.officekitScreenshotCurrentImage(), original);
  assert.equal(calls.length, 1, 'no render when nothing is edited');
  e.state.original = null;
  await assert.rejects(e.context.officekitScreenshotCurrentImage(), /Choose an image first/);
});

test('the current image reuses the preview render of exactly these edits, and renders again once they change', async () => {
  const e = editor();
  const original = { name: 'shot.png' }, previewBlob = { size: 7 }, calls = [];
  e.context.officekitEditScreenshot = async (...args) => { calls.push(args); return { blob: { size: 9 } }; };
  e.state.original = original;
  e.state.rendered = { operations: e.state.operations, original, blob: previewBlob };
  assert.equal(await e.context.officekitScreenshotCurrentImage(), previewBlob);
  assert.equal(calls.length, 0, 'no second engine round trip');
  // A new edit replaces the operations array: the preview render no longer matches.
  e.state.operations = [...e.state.operations];
  assert.notEqual(await e.context.officekitScreenshotCurrentImage(), previewBlob);
  assert.equal(calls.length, 1);
  // Another image with the same edits does not reuse it either.
  e.state.rendered = { operations: e.state.operations, original: { name: 'old.png' }, blob: previewBlob };
  assert.notEqual(await e.context.officekitScreenshotCurrentImage(), previewBlob);
});

test('a callout box makes room for its badge at the chosen size, however large (QA-3)', () => {
  const { context } = editor();
  // L on an 1800 px short side is a 90 px badge (radius 45), more than the callout's own padding.
  const callout = plain(context.officekitScreenshotPathOperation('stamp', [[300, 300], [600, 500]], 1800, 1800, { size: 90, stroke_width: 3, outer_width: 2 }));
  assert.ok(callout.x <= 300 - 45 && callout.y <= 300 - 45, JSON.stringify(callout));
  assert.ok(callout.x + callout.width > 600 + 45 && callout.y + callout.height > 500 + 45, JSON.stringify(callout));
});

test('the eraser removes a placed stamp it sweeps over, like any other mark (QA-9, SF-3)', () => {
  const { context } = editor();
  const ops = [context.officekitScreenshotStampOperation('heart', [50, 40], 24, 100, 80)];
  assert.deepEqual([...context.officekitScreenshotEraserRemovals(ops, [{ x: 50, y: 40 }], 100, 80)], [0]);
  assert.deepEqual([...context.officekitScreenshotEraserRemovals(ops, [{ x: 5, y: 5 }], 100, 80)], []);
});
