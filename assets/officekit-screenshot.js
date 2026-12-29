/* Editable screenshot objects; original image and undo snapshots stay immutable. */
(() => {
  const root = globalThis;
  const styled = ['rectangle', 'rounded_rectangle', 'circle', 'line', 'highlight', 'text', 'arrow', 'freehand', 'stamp'];
  const element = id => document.getElementById(id);
  let selected = -1;
  let selectedRef = null;
  let drag = null;
  let textEditor = null;
  // Lays out the open text box again (size, scale, height); set while a box is open, so a resize or zoom moves it (CR-16).
  let textEditorLayout = null;

  // The options strip: which controls each tool shows. Select shows a mark's controls, or none without a selection.
  const STRIP = {
    select: [],
    freehand: ['colour', 'outline', 'width'],
    arrow: ['colour', 'outline', 'width'],
    rectangle: ['colour', 'outline', 'width'],
    rounded_rectangle: ['colour', 'outline', 'width'],
    circle: ['colour', 'outline', 'width'],
    line: ['colour', 'outline', 'width'],
    highlight: ['fill', 'border'],
    text: ['size', 'colour', 'outline'],
    mask: ['colour'],
    blur: ['note'],
    pixelate: ['block'],
    crop: ['crop'],
    stamp: ['stampsize'],
    frame: ['frame'],
    eraser: [],
    pan: [],
  };
  const STRIP_CONTROLS = ['colour', 'fill', 'outline', 'border', 'width', 'size', 'stampsize', 'block', 'note', 'crop', 'frame', 'marklinks'];
  // Stamps: a click places the badge on the point; a drag of more than STAMP_CLICK_TRAVEL screen px draws a callout
  // that points from the badge to where the pointer is released. Sizes are badge diameters for an 800 px short side,
  // scaled up for larger images, inside the engine's 12-256 px range.
  const STAMP_NAMES = { check: 'Check', question: 'Question', x: 'X', alert: 'Alert', heart: 'Heart' };
  const STAMP_SIZE_AT_800 = { S: 20, M: 28, L: 40 };
  const STAMP_CLICK_TRAVEL = 6;
  // Crop ratios: Free leaves the drag unconstrained; Original is the image's own ratio.
  const CROP_RATIOS = { free: null, original: 'original', '1:1': 1, '16:9': 16 / 9, '4:3': 4 / 3 };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  // Rail shapes cycle on R; circle keeps its O alias.
  const SHAPE_CYCLE = ['rectangle', 'rounded_rectangle', 'circle', 'line'];
  // Tools that place a default mark on Enter, and the shapes that return to Select afterwards.
  const BOX_MARKS = ['rectangle', 'rounded_rectangle', 'circle', 'highlight', 'mask', 'blur', 'pixelate'];
  const PATH_MARKS = ['arrow', 'line', 'stamp'];
  const SELECT_AFTER = ['rectangle', 'rounded_rectangle', 'circle', 'line', 'highlight'];
  // Each tool keeps its own settings. Mask is black and has no outline.
  // No default width here: a tool's width is the image's M preset until the user sets one (defaultWidth).
  const DEFAULT_SETTINGS = {
    freehand: { color: '#287BDD', outerColor: '#FFFFFF', outerWidth: 2 },
    arrow: { color: '#287BDD', outerColor: '#FFFFFF', outerWidth: 2 },
    rectangle: { color: '#287BDD', outerColor: '#FFFFFF', outerWidth: 2 },
    rounded_rectangle: { color: '#287BDD', outerColor: '#FFFFFF', outerWidth: 2 },
    circle: { color: '#287BDD', outerColor: '#FFFFFF', outerWidth: 2 },
    line: { color: '#287BDD', outerColor: '#FFFFFF', outerWidth: 2 },
    highlight: { color: '#F1BC26', outerColor: '#FFFFFF', outerWidth: 2 },
    text: { color: '#1C2024', outerColor: '#FFFFFF', outerWidth: 2 },
    mask: { color: '#000000' },
    pixelate: { blockSize: 16 },
    blur: {},
  };
  // Width presets are a share of the image's short side; text presets are pixels at 2400 px wide.
  const WIDTH_SHARE = { S: 0.0025, M: 0.0065, L: 0.01, XL: 0.016 };
  const TEXT_AT_2400 = { S: 24, M: 32, L: 44, XL: 64 };
  const BLOCK_PRESETS = { S: 8, M: 16, L: 32 };
  // Engine limits (officekit/engines/engine_screenshot_editor.py): widths 1-32, font 8-96, blocks 2-64, stamps 12-256.
  const LIMITS = { width: [1, 32], outerWidth: [1, 32], fontSize: [8, 96], blockSize: [2, 64], stampSize: [12, 256] };
  const FIELD_OPERATION = { color: 'color', outerColor: 'outer_color', width: 'stroke_width', outerWidth: 'outer_width', fontSize: 'font_size', blockSize: 'block_size', stampSize: 'size' };
  // The name each tool carries on screen, as the approved mock labels it (the strip and the status line use it).
  const TOOL_NAMES = { select: 'Select', freehand: 'Pen', arrow: 'Arrow', rectangle: 'Rectangle', rounded_rectangle: 'Rounded',
    circle: 'Circle', line: 'Line', highlight: 'Highlight', text: 'Text', stamp: 'Stamps', mask: 'Mask', blur: 'Blur',
    pixelate: 'Pixelate', crop: 'Crop', frame: 'Frame', eraser: 'Eraser', pan: 'Pan' };
  // One copy of the per-tool description: the status line and the toolbar description both read it.
  const TOOL_TITLES = { select: 'Click annotation to select · drag to move or resize', crop: 'Crop selected · drag a rectangle', blur: 'Blur selected · drag over sensitive detail', mask: 'Opaque mask selected · drag over sensitive detail', pixelate: 'Pixelate selected · drag over an area', rectangle: 'Square selected · drag over an area', rounded_rectangle: 'Rounded rectangle selected · drag over an area', circle: 'Circle selected · drag over an area', line: 'Line selected · drag from start to end', highlight: 'Highlight selected · drag over an area', text: 'Text selected · click where the text should go', arrow: 'Arrow selected · drag from tail to tip', freehand: 'Freehand selected · draw on the image', stamp: (stamp) => `${stamp} stamp selected · click to place, drag to point`, frame: 'Frame selected · choose a backdrop for the saved image', eraser: 'Annotation eraser · drag across marks to remove them', pan: 'Pan view · drag to move the image' };
  function toolTitle(tool) {
    const title = TOOL_TITLES[tool];
    return typeof title === 'function' ? title(STAMP_NAMES[officekitScreenshot.stamp] || 'Check') : title;
  }

  // A stamp size preset in image pixels: the 800 px size, scaled by the short side above 800 px.
  function officekitScreenshotStampPreset(size, shortSide) {
    if (!Object.hasOwn(STAMP_SIZE_AT_800, size)) throw new Error('Choose a stamp size: S, M or L.');
    const scale = Math.max(1, (Number(shortSide) || 0) / 800);
    return Math.min(LIMITS.stampSize[1], Math.max(LIMITS.stampSize[0], Math.round(STAMP_SIZE_AT_800[size] * scale)));
  }
  function defaultStampSize() {
    const state = officekitScreenshot;
    return officekitScreenshotStampPreset('M', Math.min(state.width || 0, state.height || 0));
  }

  // Room around a stamp's points: the badge's radius plus a little, or the callout's own padding when that is larger.
  function stampPadding(size, style = {}) {
    const callout = (style.stroke_width || 3) + (style.outer_width || 2) * 2 + 16;
    return Math.max(callout, Math.ceil((size || 24) / 2) + 4);
  }

  // A stamp placed by a click: one point, its box the badge plus padding, clamped to the frame.
  const isPlacedStamp = op => op?.type === 'stamp' && op.points?.length === 1;

  function stampOperation(stamp, point, size, width, height) {
    if (!Object.hasOwn(STAMP_NAMES, stamp)) throw new Error('Choose a stamp.');
    if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) throw new Error('Click where the stamp should go.');
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new Error('Choose an image first.');
    const diameter = Math.min(LIMITS.stampSize[1], Math.max(LIMITS.stampSize[0], Math.round(Number(size) || 24)));
    const px = Math.max(0, Math.min(width - 1, Math.round(point[0]))), py = Math.max(0, Math.min(height - 1, Math.round(point[1])));
    const reach = Math.ceil(diameter / 2) + 2;
    const x = Math.max(0, px - reach), y = Math.max(0, py - reach);
    const right = Math.min(width, px + reach + 1), bottom = Math.min(height, py + reach + 1);
    return { type: 'stamp', stamp, x, y, width: right - x, height: bottom - y, points: [[px, py]], size: diameter };
  }

  function officekitScreenshotPresetWidth(size, shortSide) {
    if (!Object.hasOwn(WIDTH_SHARE, size)) throw new Error('Choose a width size: S, M, L or XL.');
    // Clamped like cleanPatch: the engine accepts widths from 1 to 32 px, and presets never fall below 2 px.
    return Math.min(LIMITS.width[1], Math.max(2, Math.round(shortSide * WIDTH_SHARE[size])));
  }

  function officekitScreenshotTextPreset(size, width) {
    if (!Object.hasOwn(TEXT_AT_2400, size)) throw new Error('Choose a text size: S, M, L or XL.');
    return Math.min(LIMITS.fontSize[1], Math.max(LIMITS.fontSize[0], Math.round(TEXT_AT_2400[size] * width / 2400)));
  }

  function officekitScreenshotBlockPreset(size) {
    if (!Object.hasOwn(BLOCK_PRESETS, size)) throw new Error('Choose a block size: S, M or L.');
    return BLOCK_PRESETS[size];
  }

  // The settings a tool's strip edits when nothing is selected (created on first use).
  function toolSettings(type) {
    const state = officekitScreenshot;
    state.toolDefaults ??= {};
    state.toolDefaults[type] ??= { ...(DEFAULT_SETTINGS[type] || {}) };
    return state.toolDefaults[type];
  }

  // Text starts at preset L for the current image width until the user picks another size.
  function textDefaultSize() {
    return officekitScreenshotTextPreset('L', officekitScreenshot.width || 2400);
  }

  // A tool's default width is the M preset of the open image's short side, until the user sets a width (SE-4, decision 5).
  function defaultWidth() {
    const state = officekitScreenshot;
    return officekitScreenshotPresetWidth('M', Math.min(state.width || 0, state.height || 0));
  }

  // The swatch palettes. Each palette is the mock's colours; the custom picker follows them in the strip.
  const PALETTES = {
    draw: [['Red', '#E5484D'], ['Orange', '#F5A623'], ['Yellow', '#F1BC26'], ['Green', '#30A46C'], ['Blue', '#287BDD'], ['Black', '#1C2024']],
    mask: [['Black', '#000000'], ['White', '#FFFFFF']],
    fill: [['Yellow', '#F1BC26'], ['Green', '#30A46C'], ['Pink', '#E0458B'], ['Blue', '#287BDD']],
    outline: [['White', '#FFFFFF'], ['Black', '#1C2024']],
  };

  // Strip hints (the mock's one line on the right) and the dock's state hints. Each describes only what the tool does.
  const TOOL_HINTS = {
    select: 'Click a mark to edit it',
    freehand: 'Draw on the image',
    arrow: 'Drag from tail to tip',
    rectangle: 'Drag over an area',
    rounded_rectangle: 'Drag over an area',
    circle: 'Drag over an area',
    line: 'Drag from start to end',
    highlight: 'Fill is translucent; border stays solid',
    text: 'Enter adds a line · Esc or click outside to finish',
    stamp: 'Click to place · drag to point at something',
    frame: 'Copy and Save include the frame',
    eraser: 'Drag across marks to remove them',
    mask: 'Fully opaque · nothing underneath is kept in the saved image',
    blur: 'Drag over sensitive detail',
    pixelate: 'Drag over an area',
    crop: 'Drag over the image · Enter applies · Esc cancels',
  };

  // With a mark selected the strip reads and writes that mark; otherwise the active tool's defaults.
  function settingsOf(type) {
    if (selectedRef && selected >= 0) {
      return { color: selectedRef.color, outerColor: selectedRef.outer_color, width: selectedRef.stroke_width,
        outerWidth: selectedRef.outer_width, fontSize: selectedRef.font_size, blockSize: selectedRef.block_size,
        stampSize: selectedRef.type === 'stamp' ? (selectedRef.size ?? 24) : undefined };
    }
    const settings = toolSettings(type);
    if (type === 'text' && settings.fontSize == null) return { ...settings, fontSize: textDefaultSize() };
    if (type === 'stamp' && settings.stampSize == null) return { ...settings, stampSize: defaultStampSize() };
    return settings;
  }

  // A rotate op turns the image by quarter_turns clockwise steps (1 by default; 3 is Rotate left).
  const turnsOf = op => op.quarter_turns ?? 1;
  // One clockwise quarter turn of a box, given the frame height before the turn.
  function turnBox(box, height) {
    return { x: height - (box.y + box.height), y: box.x, width: box.height, height: box.width };
  }
  // A screen-space move is mapped back through the rotate ops after the mark, so the mark moves with the image.
  function unrotateDelta(operations, index, dx, dy) {
    for (let i = index + 1; i < operations.length; i++) {
      if (operations[i].type !== 'rotate') continue;
      for (let turn = turnsOf(operations[i]); turn > 0; turn--) [dx, dy] = [dy, -dx];
    }
    return [dx, dy];
  }

  function frame(operations, index, initialWidth, initialHeight) {
    let width = initialWidth, height = initialHeight;
    for (let i = 0; i < index; i++) {
      if (operations[i].type === 'crop') { width = operations[i].width; height = operations[i].height; }
      else if (operations[i].type === 'rotate' && turnsOf(operations[i]) % 2) [width,height]=[height,width];
    }
    return { width, height };
  }

  function objectBounds(operations, index, initialWidth, initialHeight) {
    const op = operations[index];
    if (!op || op.type === 'crop') return null;
    let { x, y, width, height } = op;
    const dimensions = frame(operations, index, initialWidth, initialHeight);
    let right = Math.min(dimensions.width, x + width), bottom = Math.min(dimensions.height, y + height), frameWidth=dimensions.width, frameHeight=dimensions.height;
    for (let i = index + 1; i < operations.length; i++) {
      const crop = operations[i];
      if (crop.type === 'rotate') {
        for (let turn = turnsOf(crop); turn > 0; turn--) {
          const turned = turnBox({ x, y, width: right - x, height: bottom - y }, frameHeight);
          x = turned.x; y = turned.y; right = x + turned.width; bottom = y + turned.height;
          [frameWidth, frameHeight] = [frameHeight, frameWidth];
        }
        continue;
      }
      if (crop.type !== 'crop') continue;
      x -= crop.x; y -= crop.y; right -= crop.x; bottom -= crop.y;
      x = Math.max(0, x); y = Math.max(0, y);
      right = Math.min(crop.width, right); bottom = Math.min(crop.height, bottom);
      if (right <= x || bottom <= y) return null;
      frameWidth=crop.width; frameHeight=crop.height;
    }
    return { x, y, width: right - x, height: bottom - y };
  }

  function eraserRemovals(operations, swept, width, height) {
    const removed = new Set();
    for (let i=0;i<operations.length;i++) {
      if (!styled.includes(operations[i].type)) continue;
      const bounds = objectBounds(operations,i,width,height); if (!bounds) continue;
      if (swept.some(p => p.x >= bounds.x-8 && p.x <= bounds.x+bounds.width+8 && p.y >= bounds.y-8 && p.y <= bounds.y+bounds.height+8)) removed.add(i);
    }
    return removed;
  }

  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function getCornerHandle(clientX, clientY, bounds, canvas, state, op) {
    if (!bounds || !canvas || !state || !state.width || !state.height) return null;
    if (op && !['rectangle', 'rounded_rectangle', 'circle', 'line', 'arrow', 'freehand', 'stamp'].includes(op.type)) return null;
    const canvasRect = canvas.getBoundingClientRect();
    const sx = canvasRect.width / state.width;
    const sy = canvasRect.height / state.height;
    const threshold = Math.min(10, Math.max(4, Math.min(bounds.width * sx, bounds.height * sy) / 3));
    const corners = {
      tl: { x: canvasRect.left + bounds.x * sx, y: canvasRect.top + bounds.y * sy },
      tr: { x: canvasRect.left + (bounds.x + bounds.width) * sx, y: canvasRect.top + bounds.y * sy },
      bl: { x: canvasRect.left + bounds.x * sx, y: canvasRect.top + (bounds.y + bounds.height) * sy },
      br: { x: canvasRect.left + (bounds.x + bounds.width) * sx, y: canvasRect.top + (bounds.y + bounds.height) * sy }
    };
    for (const [key, pt] of Object.entries(corners)) {
      if (Math.hypot(clientX - pt.x, clientY - pt.y) <= threshold) return key;
    }
    return null;
  }

  function hitObject(operations, x, y, initialWidth, initialHeight, preferSelection = -1, tool = 'select') {
    // Pass 1: Direct stroke/text/border hits (so strokes inside hollow rectangles are selected first)
    for (let i = operations.length - 1; i >= 0; i--) {
      const op = operations[i];
      if (!op || op.type === 'crop') continue;
      const box = objectBounds(operations, i, initialWidth, initialHeight);
      if (!box) continue;
      const margin = 14;
      if (x < box.x - margin || y < box.y - margin || x > box.x + box.width + margin || y > box.y + box.height + margin) continue;

      if (op.type === 'stamp' && Array.isArray(op.points) && op.points.length === 1) {
        // A placed stamp is hit anywhere on its badge.
        const [px, py] = op.points[0];
        if (Math.hypot(x - (px + box.x - op.x), y - (py + box.y - op.y)) <= (op.size ?? 24) / 2 + 4) return i;
      } else if (['arrow', 'freehand', 'line', 'stamp'].includes(op.type) && Array.isArray(op.points) && op.points.length >= 2) {
        const offX = box.x - op.x, offY = box.y - op.y;
        const pts = op.points;
        const threshold = Math.max(14, ((op.stroke_width || 3) + (op.outer_width || 2) * 2) / 2 + 8);
        let hit = false;
        if (op.type === 'stamp' && Math.hypot(x - (pts[0][0] + offX), y - (pts[0][1] + offY)) <= 16) hit = true;
        if (!hit) {
          for (let j = 0; j < pts.length - 1; j++) {
            if (distToSegment(x, y, pts[j][0] + offX, pts[j][1] + offY, pts[j + 1][0] + offX, pts[j + 1][1] + offY) <= threshold) {
              hit = true; break;
            }
          }
        }
        if (hit) return i;
      } else if (op.type === 'text' || ['mask', 'highlight', 'blur', 'pixelate'].includes(op.type)) {
        if (x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height) return i;
      } else if (['rectangle', 'rounded_rectangle'].includes(op.type)) {
        const dBorder = Math.min(Math.abs(x - box.x), Math.abs(x - (box.x + box.width)), Math.abs(y - box.y), Math.abs(y - (box.y + box.height)));
        if (dBorder <= 14 && x >= box.x - 8 && x <= box.x + box.width + 8 && y >= box.y - 8 && y <= box.y + box.height + 8) return i;
      } else if (op.type === 'circle') {
        const rx = box.width / 2, ry = box.height / 2;
        if (rx > 0 && ry > 0) {
          const cx = box.x + rx, cy = box.y + ry;
          const normDist = Math.hypot((x - cx) / rx, (y - cy) / ry);
          if (Math.abs(normDist - 1) * Math.min(rx, ry) <= 14) return i;
        }
      }
    }
    // Pass 2: Interior hit for filled shapes or when tool is select or when clicking inside the already-selected item
    for (let i = operations.length - 1; i >= 0; i--) {
      const op = operations[i];
      if (!op || op.type === 'crop') continue;
      const box = objectBounds(operations, i, initialWidth, initialHeight);
      if (!box || x < box.x || y < box.y || x >= box.x + box.width || y >= box.y + box.height) continue;
      if (['mask', 'highlight', 'blur', 'pixelate', 'text'].includes(op.type)) return i;
      if (tool === 'select' || i === preferSelection) return i;
    }
    return -1;
  }

  function moveObject(operations, index, dx, dy, initialWidth, initialHeight) {
    const op = operations[index];
    if (!op || op.type === 'crop' || !Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('Select an annotation to move.');
    const dimensions = frame(operations, index, initialWidth, initialHeight);
    [dx, dy] = unrotateDelta(operations, index, dx, dy);
    if (isPlacedStamp(op)) {
      // A placed stamp is its centre and size; its box is clipped at the image edge, so it is rebuilt, never shifted.
      const [px, py] = op.points[0];
      return stampOperation(op.stamp, [px + Math.round(dx), py + Math.round(dy)], op.size, dimensions.width, dimensions.height);
    }
    const x = Math.max(0, Math.min(dimensions.width - op.width, op.x + Math.round(dx)));
    const y = Math.max(0, Math.min(dimensions.height - op.height, op.y + Math.round(dy)));
    const moved = { ...op, x, y };
    if (op.points) moved.points = op.points.map(([px, py]) => [px + x - op.x, py + y - op.y]);
    return moved;
  }

  function resizeObject(operations, index, handle, dx, dy, initialWidth, initialHeight) {
    const op = operations[index];
    if (!op || op.type === 'crop' || !Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('Select an annotation to resize.');
    const dimensions = frame(operations, index, initialWidth, initialHeight);
    [dx, dy] = unrotateDelta(operations, index, dx, dy);
    dx = Math.round(dx); dy = Math.round(dy);
    if (isPlacedStamp(op)) {
      // A placed stamp stays round and keeps its centre: the corner moving out by d grows the diameter by 2d.
      // Sized from the stamp's own size, not its box, which is clipped at the image edge.
      const outward = { br: Math.max(dx, dy), tl: Math.max(-dx, -dy), tr: Math.max(dx, -dy), bl: Math.max(-dx, dy) }[handle] ?? 0;
      return stampOperation(op.stamp, op.points[0], (op.size ?? 24) + 2 * outward, dimensions.width, dimensions.height);
    }
    let x = op.x, y = op.y, width = op.width, height = op.height;
    const minW = 8, minH = 8;
    if (handle === 'br') {
      width = Math.max(minW, Math.min(dimensions.width - x, op.width + dx));
      height = Math.max(minH, Math.min(dimensions.height - y, op.height + dy));
    } else if (handle === 'tl') {
      const newX = Math.max(0, Math.min(op.x + op.width - minW, op.x + dx));
      const newY = Math.max(0, Math.min(op.y + op.height - minH, op.y + dy));
      width = op.width - (newX - op.x);
      height = op.height - (newY - op.y);
      x = newX; y = newY;
    } else if (handle === 'tr') {
      const newY = Math.max(0, Math.min(op.y + op.height - minH, op.y + dy));
      width = Math.max(minW, Math.min(dimensions.width - op.x, op.width + dx));
      height = op.height - (newY - op.y);
      y = newY;
    } else if (handle === 'bl') {
      const newX = Math.max(0, Math.min(op.x + op.width - minW, op.x + dx));
      width = op.width - (newX - op.x);
      height = Math.max(minH, Math.min(dimensions.height - op.y, op.height + dy));
      x = newX;
    }
    const resized = { ...op, x, y, width, height };
    if (op.points && op.points.length >= 2) {
      // The box is the points plus padding (room for arrow heads and callout markers). Scale the points' own
      // extent between the same padding, so the marker follows the dragged corner and is not skewed by the padding.
      const xs = op.points.map(p => p[0]), ys = op.points.map(p => p[1]);
      const fromX = Math.min(...xs), fromY = Math.min(...ys);
      const fromW = Math.max(...xs) - fromX, fromH = Math.max(...ys) - fromY;
      const padLeft = fromX - op.x, padTop = fromY - op.y;
      const padRight = Math.max(0, op.x + op.width - 1 - Math.max(...xs)), padBottom = Math.max(0, op.y + op.height - 1 - Math.max(...ys));
      const toX = x + padLeft, toY = y + padTop;
      const toW = Math.max(0, width - 1 - padLeft - padRight), toH = Math.max(0, height - 1 - padTop - padBottom);
      const sx = fromW > 0 ? toW / fromW : 1;
      const sy = fromH > 0 ? toH / fromH : 1;
      resized.points = op.points.map(([px, py]) => [
        Math.max(x, Math.min(x + width - 1, Math.round(toX + (px - fromX) * sx))),
        Math.max(y, Math.min(y + height - 1, Math.round(toY + (py - fromY) * sy)))
      ]);
    }
    return resized;
  }

  function pathOperation(type, points, width, height, style) {
    if (!['arrow', 'freehand', 'line', 'stamp'].includes(type) || !Array.isArray(points) || points.length < 2) throw new Error('Draw at least two distinct points.');
    if (points.length > (type === 'arrow' || type === 'line' || type === 'stamp' ? 2 : 512)) throw new Error('A freehand annotation supports at most 512 points. Draw a shorter path.');
    const normalized = points.map(point => {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isInteger)) throw new Error('Path coordinates are invalid.');
      return [Math.max(0, Math.min(width - 1, point[0])), Math.max(0, Math.min(height - 1, point[1]))];
    });
    if (normalized.every(p => p[0] === normalized[0][0] && p[1] === normalized[0][1])) throw new Error('Draw at least two distinct points.');
    const padding = type === 'stamp' ? stampPadding(style.size, style)
      : (style.stroke_width || 3) + (style.outer_width || 2) * 2 + (type === 'arrow' ? 16 : 0);
    const xs = normalized.map(p => p[0]), ys = normalized.map(p => p[1]);
    const x = Math.max(0, Math.min(...xs) - padding), y = Math.max(0, Math.min(...ys) - padding);
    const right = Math.min(width, Math.max(...xs) + padding + 1), bottom = Math.min(height, Math.max(...ys) + padding + 1);
    return { type, x, y, width: right - x, height: bottom - y, ...style, points: normalized };
  }

  // SVG layers sit over the canvas in image coordinates, so marks draw at final size and colour.
  // The draft layer holds the gesture in progress; the crop layer dims outside a pending crop.
  const layers = {};
  function svgNode(name, attributes = {}) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
  }
  // The canvas's box in the stage's scroll content: layers scroll with the stage, so its scroll offsets count.
  function canvasOffsetInStage() {
    const canvas = element('screenshot-canvas'), stage = element('screenshot-canvas-stage');
    const canvasRect = canvas.getBoundingClientRect(), stageRect = stage.getBoundingClientRect();
    return {
      left: canvasRect.left - stageRect.left - (stage.clientLeft || 0) + (stage.scrollLeft || 0),
      top: canvasRect.top - stageRect.top - (stage.clientTop || 0) + (stage.scrollTop || 0),
      width: canvasRect.width,
      height: canvasRect.height,
    };
  }
  function positionLayer(svg) {
    const state = officekitScreenshot, place = canvasOffsetInStage();
    svg.setAttribute('viewBox', `0 0 ${state.width} ${state.height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    Object.assign(svg.style, { left: `${place.left}px`, top: `${place.top}px`, width: `${place.width}px`, height: `${place.height}px` });
  }
  // A layer is positioned when it is created, and again whenever the canvas or stage changes size or scrolls
  // (bindObjects observes both). Pointer moves only clear and redraw it.
  function layer(key) {
    const state = officekitScreenshot, canvas = element('screenshot-canvas'), stage = element('screenshot-canvas-stage');
    if (!state.bitmap || !canvas || !stage || typeof document.createElementNS !== 'function') return null;
    if (!layers[key]) {
      layers[key] = document.createElementNS(SVG_NS, 'svg');
      layers[key].setAttribute('aria-hidden', 'true');
      Object.assign(layers[key].style, { position: 'absolute', pointerEvents: 'none', overflow: 'visible' });
      stage.append(layers[key]);
      positionLayer(layers[key]);
    }
    layers[key].replaceChildren();
    return layers[key];
  }
  function dropLayer(key) { layers[key]?.remove(); delete layers[key]; }
  // The frame backdrop (officekit-screenshot-frame.js) follows the canvas like the layers do.
  function repositionLayers() { for (const svg of Object.values(layers)) positionLayer(svg); root.officekitPlaceScreenshotFrame?.(); }

  // The rectangle a drag covers, clamped to the frame. A ratio (w / h) shrinks the longer side.
  // The smallest crop side, in image pixels, that a drag may leave pending.
  const CROP_MIN_SIDE = 4;
  function dragRect(start, end, ratio = null) {
    const state = officekitScreenshot;
    let width = Math.abs(end.x - start.x), height = Math.abs(end.y - start.y);
    if (ratio) { if (width / height > ratio) width = height * ratio; else height = width / ratio; }
    width = Math.max(1, Math.min(state.width, Math.round(width)));
    height = Math.max(1, Math.min(state.height, Math.round(height)));
    const x = end.x >= start.x ? start.x : start.x - width;
    const y = end.y >= start.y ? start.y : start.y - height;
    return { x: Math.max(0, Math.min(state.width - width, x)), y: Math.max(0, Math.min(state.height - height, y)), width, height };
  }

  function drawDraft(type, start, end) {
    const svg = layer('draft');
    if (!svg) return;
    const style = inspectorStyle(type), box = dragRect(start, end);
    const halo = (node, extra = {}) => {
      if (style.outer_width > 0) svg.append(svgNode(node, { ...extra, fill: 'none', stroke: style.outer_color, 'stroke-width': style.stroke_width + 2 * style.outer_width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      svg.append(svgNode(node, { ...extra, fill: 'none', stroke: style.color, 'stroke-width': style.stroke_width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    };
    if (type === 'mask') svg.append(svgNode('rect', { x: box.x, y: box.y, width: box.width, height: box.height, fill: style.color }));
    else if (type === 'highlight') {
      svg.append(svgNode('rect', { x: box.x, y: box.y, width: box.width, height: box.height, fill: style.color, 'fill-opacity': 0.35 }));
      svg.append(svgNode('rect', { x: box.x, y: box.y, width: box.width, height: box.height, fill: 'none', stroke: style.outer_color, 'stroke-width': Math.max(2, style.outer_width * 2) }));
    } else if (type === 'blur' || type === 'pixelate' || type === 'text') {
      svg.append(svgNode('rect', { x: box.x, y: box.y, width: box.width, height: box.height, fill: type === 'text' ? 'none' : 'rgb(10 16 24 / 18%)', stroke: type === 'text' ? style.color : '#FFFFFF', 'stroke-width': 2, 'stroke-dasharray': '8 6' }));
    } else if (type === 'rectangle' || type === 'rounded_rectangle') {
      const rx = type === 'rounded_rectangle' ? Math.max(2, Math.min(box.width, box.height) / 5) : 0;
      halo('rect', { x: box.x, y: box.y, width: box.width, height: box.height, rx });
    } else if (type === 'circle') {
      halo('ellipse', { cx: box.x + box.width / 2, cy: box.y + box.height / 2, rx: box.width / 2, ry: box.height / 2 });
    } else if (type === 'line' || type === 'arrow') {
      halo('line', { x1: start.x, y1: start.y, x2: end.x, y2: end.y });
      if (type === 'arrow') {
        const length = Math.hypot(end.x - start.x, end.y - start.y);
        if (length > 0) {
          const head = Math.max(12, style.stroke_width * 4), angle = Math.atan2(end.y - start.y, end.x - start.x), spread = 0.45;
          const left = [end.x - head * Math.cos(angle - spread), end.y - head * Math.sin(angle - spread)];
          const right = [end.x - head * Math.cos(angle + spread), end.y - head * Math.sin(angle + spread)];
          const points = [[end.x, end.y], left, right].map(p => p.join(',')).join(' ');
          svg.append(svgNode('polygon', { points, fill: style.color, stroke: style.outer_width > 0 ? style.outer_color : style.color, 'stroke-width': Math.max(1, style.outer_width * 2), 'stroke-linejoin': 'round' }));
        }
      }
    }
  }

  // Freehand and callout strokes. Lines and arrows are two-point and preview through drawDraft instead.
  function updatePathPreview(points, type) {
    const svg = layer('draft');
    if (!svg) return;
    const style = inspectorStyle(type), value = points.map(point => point.join(',')).join(' ');
    if (style.outer_width > 0) {
      svg.append(svgNode('polyline', { points: value, fill: 'none', stroke: style.outer_color, 'stroke-width': style.stroke_width + 2 * style.outer_width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    }
    svg.append(svgNode('polyline', { points: value, fill: 'none', stroke: style.color, 'stroke-width': style.stroke_width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    const stamp = officekitScreenshot.stamp;
    if (type === 'stamp' && points.length > 1) {
      svg.append(svgNode('circle', { cx: points[0][0], cy: points[0][1], r: 10, fill: '#fff', stroke: style.color, 'stroke-width': 3 }));
      const glyph = svgNode('text', { x: points[0][0], y: points[0][1] + 4, 'text-anchor': 'middle', fill: style.color });
      glyph.textContent = ({check:'✓',question:'?',x:'×',alert:'!',heart:'♥'})[stamp] || '✓';
      svg.append(glyph);
    }
  }

  function clearPathPreview() { dropLayer('draft'); }

  // The crop layer dims everything outside the pending crop and draws its frame and thirds.
  // The dock swaps Copy and Save for Cancel and Apply crop while a crop is pending.
  function renderCropChrome(cropping) {
    for (const id of ['screenshot-copy-button', 'screenshot-save-group']) {
      const node = element(id); if (node) node.hidden = cropping;
    }
    const actions = element('screenshot-crop-actions'); if (actions) actions.hidden = !cropping;
    renderDockHint();
  }

  function renderCropOverlay() {
    const state = officekitScreenshot, crop = state.crop;
    renderCropChrome(Boolean(crop));
    const readout = element('screenshot-crop-size');
    if (readout) readout.textContent = crop ? `${crop.width} × ${crop.height}` : 'Drag over the image';
    const svg = crop ? layer('crop') : null;
    if (!svg) { dropLayer('crop'); return; }
    const { x, y, width, height } = crop, W = state.width, H = state.height, stroke = Math.max(2, Math.round(W / 600));
    svg.append(svgNode('path', { d: `M0 0H${W}V${H}H0Z M${x} ${y}V${y + height}H${x + width}V${y}Z`, 'fill-rule': 'evenodd', fill: 'rgb(10 16 24 / 55%)' }));
    svg.append(svgNode('rect', { x, y, width, height, fill: 'none', stroke: '#FFFFFF', 'stroke-width': stroke }));
    svg.append(svgNode('path', { d: `M${x + width / 3} ${y}V${y + height}M${x + 2 * width / 3} ${y}V${y + height}M${x} ${y + height / 3}H${x + width}M${x} ${y + 2 * height / 3}H${x + width}`, stroke: 'rgb(255 255 255 / 45%)', 'stroke-width': Math.max(1, stroke / 2) }));
    // Corner handles and a size badge, as the mock's crop frame shows them. Their size scales with the image.
    // The handles are 11 screen px with a white fill and a 1 px dark edge, whatever the zoom, so they read in dark mode
    // and can be grabbed (UX-20). The overlay is scaled to the canvas, so the sizes are converted from screen px.
    const screenScale = (canvasOffsetInStage().width / W) || 1;
    const handle = 11 / screenScale, edge = 1 / screenScale;
    for (const [cx, cy] of [[x, y], [x + width, y], [x, y + height], [x + width, y + height]]) {
      svg.append(svgNode('rect', { x: cx - handle / 2, y: cy - handle / 2, width: handle, height: handle, fill: '#FFFFFF', stroke: '#1B2430', 'stroke-width': edge }));
    }
    const label = `${width} × ${height}`, fontSize = Math.max(12, Math.round(W / 60));
    svg.append(svgNode('rect', { x, y: Math.max(0, y - fontSize - 6), width: Math.round(label.length * fontSize * 0.6 + 12), height: fontSize + 6, rx: 3, fill: '#287BDD' }));
    const badge = svgNode('text', { x: x + 6, y: Math.max(0, y - fontSize - 6) + fontSize, fill: '#FFFFFF', 'font-size': fontSize, 'font-weight': 600 });
    badge.textContent = label;
    svg.append(badge);
  }

  // The ratio is the crop's width over height; Original takes the image's own ratio.
  function cropRatio(name = officekitScreenshot.cropRatio) {
    const value = CROP_RATIOS[name];
    if (value === 'original') return officekitScreenshot.width / officekitScreenshot.height;
    return value ?? null;
  }

  // Ratio chips refit the pending crop: the top-left stays, the width holds and the height follows.
  function applyCropRatio(name) {
    const state = officekitScreenshot;
    if (!Object.hasOwn(CROP_RATIOS, name)) throw new Error('Choose a crop ratio: Free, Original, 1:1, 16:9 or 4:3.');
    state.cropRatio = name;
    const ratio = cropRatio(name);
    if (state.crop && ratio) {
      const crop = state.crop;
      let width = crop.width, height = Math.round(width / ratio);
      if (crop.y + height > state.height) { height = state.height - crop.y; width = Math.round(height * ratio); }
      if (crop.x + width > state.width) { width = state.width - crop.x; height = Math.round(width / ratio); }
      state.crop = { x: crop.x, y: crop.y, width: Math.max(1, width), height: Math.max(1, height) };
    }
    renderCropOverlay();
    renderStrip();
  }

  function cancelCrop() {
    if (!officekitScreenshot.crop) return;
    officekitScreenshot.crop = null;
    renderCropOverlay();
    renderStrip();
    officekitScreenshotStatus('Crop cancelled. The image is unchanged.');
  }

  // Undo, redo and rotate change the frame the pending crop was drawn in, so the crop is dropped silently.
  function clearPendingCrop() {
    if (!officekitScreenshot.crop) return;
    officekitScreenshot.crop = null;
    renderCropOverlay();
    renderStrip();
  }

  // Auto crop proposes a pending crop. It waits for Apply crop or Enter like a dragged one, can be adjusted first,
  // and returns Ratio to Free because the content box has its own ratio. `auto` is kept on the crop, so the Auto chip
  // stays pressed until any new crop (redrawn, refitted, applied or cancelled) replaces it.
  function setPendingCrop(rect, auto = false) {
    const state = officekitScreenshot;
    if (!state.bitmap) throw new Error('Choose an image first.');
    const W = state.width, H = state.height;
    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
    const values = [rect?.x, rect?.y, rect?.width, rect?.height];
    if (!values.every(Number.isFinite)) throw new Error('That crop is not a rectangle.');
    const x = clamp(Math.round(rect.x), 0, W - 1), y = clamp(Math.round(rect.y), 0, H - 1);
    const width = clamp(Math.round(rect.width), 1, W - x), height = clamp(Math.round(rect.height), 1, H - y);
    state.crop = auto ? { x, y, width, height, auto: true } : { x, y, width, height };
    state.cropRatio = 'free';
    renderCropOverlay();
    renderStrip();
    return { x, y, width, height };
  }

  // The image as the editor shows it now, as a PNG blob: the original when nothing is edited, otherwise the
  // preview's own render of these edits (state.rendered, kept by officekitRenderScreenshotExact) or a fresh one.
  // lastExport is never reused for this: Save writes the framed file there, and a JPEG or WebP save is lossy, so
  // reading it back would bake the frame (or the loss) into the working image.
  async function currentImage() {
    const state = officekitScreenshot;
    if (!state?.original) throw new Error('Choose an image first.');
    if (!state.operations.length) return state.original;
    // Edits replace the operations array, so the same array means the same edits.
    if (state.rendered?.operations === state.operations && state.rendered.original === state.original) return state.rendered.blob;
    const output = await officekitEditScreenshot(state.original, state.operations, 'png');
    return output.blob;
  }

  // Apply is one history step: the crop is appended as an operation and the exact render replaces the image.
  async function applyCrop() {
    const state = officekitScreenshot, crop = state.crop;
    if (!crop || !state.bitmap) return false;
    const next = [...state.operations, { type: 'crop', x: crop.x, y: crop.y, width: crop.width, height: crop.height }];
    state.crop = null;
    renderCropOverlay();
    renderStrip();
    const applied = await commit(next);
    if (applied === false) { state.crop = crop; renderCropOverlay(); renderStrip(); }
    if (!applied) return false;
    officekitScreenshotStatus('Crop applied. Undo restores the full image.');
    return true;
  }

  function inspectorStyle(type) {
    const settings = toolSettings(type);
    const style = { color: (settings.color || DEFAULT_SETTINGS.rectangle.color).toUpperCase() };
    if (styled.includes(type)) Object.assign(style, {
      outer_color: (settings.outerColor || '#FFFFFF').toUpperCase(),
      stroke_width: settings.width ?? defaultWidth(),
      outer_width: settings.outerWidth ?? 2,
    });
    if (type === 'text') style.font_size = settings.fontSize ?? textDefaultSize();
    if (type === 'pixelate') style.block_size = settings.blockSize ?? 16;
    if (type === 'stamp') style.size = settings.stampSize ?? defaultStampSize();
    return style;
  }

  // Multi-line text (lines split on "\n") is measured as its widest line by the line count; the engine
  // draws lines 1.2 × the font size apart, and one line keeps its 1.6 × box.
  const TEXT_LINE_HEIGHT = 1.2;
  const TEXT_MAX_LINES = 20;
  function fitText(text, fontSize, outerWidth, canvasWidth, canvasHeight, x, y) {
    const lines = String(text).split('\n');
    const widest = Math.max(1, ...lines.map(line => line.length));
    let size = Math.max(LIMITS.fontSize[0], Math.min(LIMITS.fontSize[1], Math.round(Number(fontSize) || 24)));
    const pad = Math.max(0, Math.round(Number(outerWidth) || 0)) * 2;
    const measure = () => ({
      width: Math.ceil(widest * size * 0.8 + pad),
      height: Math.ceil(lines.length * size * TEXT_LINE_HEIGHT + size * 0.4 + pad),
    });
    let { width, height } = measure();
    if (width > canvasWidth) {
      size = Math.max(LIMITS.fontSize[0], Math.floor((canvasWidth - pad) / Math.max(1, widest * 0.8)));
      ({ width, height } = measure());
    }
    if (height > canvasHeight) {
      size = Math.max(LIMITS.fontSize[0], Math.floor((canvasHeight - pad) / (lines.length * TEXT_LINE_HEIGHT + 0.4)));
      ({ width, height } = measure());
    }
    width = Math.max(1, Math.min(canvasWidth, Math.round(width)));
    height = Math.max(1, Math.min(canvasHeight, Math.round(height)));
    const safeX = Math.max(0, Math.min(canvasWidth - width, Math.round(Number(x) || 0)));
    const safeY = Math.max(0, Math.min(canvasHeight - height, Math.round(Number(y) || 0)));
    return { font_size: size, width, height, x: safeX, y: safeY };
  }

  function select(index) {
    selected = index;
    selectedRef = officekitScreenshot.operations[index] || null;
    if (selectedRef) {
      const values = {
        'screenshot-region-x': selectedRef.x,
        'screenshot-region-y': selectedRef.y,
        'screenshot-region-width': selectedRef.width,
        'screenshot-region-height': selectedRef.height
      };
      Object.entries(values).forEach(([id, value]) => { if (value != null && element(id)) element(id).value = value; });
    }
    refreshSelection();
  }

  function updateSelectionBox(bounds) {
    const selection = element('screenshot-selection');
    const canvas = element('screenshot-canvas');
    const stage = element('screenshot-canvas-stage');
    const state = officekitScreenshot;
    if (!selection || !canvas || !stage || !bounds || !state.width || !state.height) return;
    const place = canvasOffsetInStage();
    Object.assign(selection.style, {
      left: `${place.left + bounds.x * place.width / state.width}px`,
      top: `${place.top + bounds.y * place.height / state.height}px`,
      width: `${bounds.width * place.width / state.width}px`,
      height: `${bounds.height * place.height / state.height}px`
    });
    selection.hidden = false;
  }

  function refreshSelection() {
    const state = officekitScreenshot;
    if (!state.bitmap || (drag && drag.bitmap !== state.bitmap)) { drag = null; state.drawing = null; }
    if (selectedRef !== state.operations[selected] || !state.bitmap) { selected = -1; selectedRef = null; }
    const selection = element('screenshot-selection');
    const hasSelection = selected >= 0 && selectedRef != null;
    const type = selectedRef?.type || state.tool;
    renderStrip();

    // The strip names the tool (or the selected mark's tool) and shows its one-line hint on the right.
    const name = element('screenshot-tool-description'), hint = element('screenshot-tool-hint');
    // A modal tool (Copy text) names itself while it is on and brings its own hint, so the tool's is cleared.
    const modeName = globalThis.officekitScreenshotModeName?.();
    if (name) name.textContent = modeName || TOOL_NAMES[type] || 'Select';
    if (hint) hint.textContent = modeName ? '' : hasSelection
      ? (selectedRef.type === 'text' ? 'Double-click to edit · Delete removes it' : 'Drag to move or resize · Delete removes it')
      : (TOOL_HINTS[state.tool] || '');
    // The Position… popover belongs to a selected mark; it closes when nothing is selected.
    const popover = element('screenshot-position-popover');
    if (popover && !hasSelection) { popover.hidden = true; element('screenshot-position-link')?.setAttribute('aria-expanded', 'false'); }
    // A tool switch or a new selection changes the strip's contents, not its width, so the fit runs here too (PM-18).
    fitStrip();
    placeOpenStripPopovers();
    renderDockHint();

    if (!selection || drag) return;
    const bounds = state.bitmap && objectBounds(state.operations, selected, state.bitmap.width, state.bitmap.height);
    if (!bounds) { selection.hidden = true; return; }
    updateSelectionBox(bounds);
  }

  // The strip gives up items in a fixed order when its width runs out (the 1100 px minimum): the tool hint, then the
  // px value, then the width slider, then the swatch rows collapse to the selected swatch and the custom picker.
  // Position… and Delete are never dropped (SE-12, UX-18). Everything is shown again before the strip is measured.
  function setStripHidden(id, hidden) { const node = element(id); if (node) node.hidden = hidden; }
  function fitStrip() {
    const bar = element('screenshot-options-bar');
    if (!bar) return;
    setStripHidden('screenshot-tool-hint', false);
    setStripHidden('screenshot-width-value', false);
    setStripHidden('screenshot-width-slider', false);
    for (const row of bar.querySelectorAll('.ok-swatches')) delete row.dataset.collapsed;
    const steps = [
      () => setStripHidden('screenshot-tool-hint', true),
      () => setStripHidden('screenshot-width-value', true),
      () => setStripHidden('screenshot-width-slider', true),
      () => { for (const row of bar.querySelectorAll('.ok-swatches')) row.dataset.collapsed = 'true'; },
    ];
    for (const step of steps) {
      if (bar.scrollWidth <= bar.clientWidth) return;
      step();
    }
  }
  // A strip popover (Position…, Outline, Border) sits in the options strip, which clips its overflow. It is placed
  // fixed, just under its trigger and inside the window, so it is never cut off and takes pointer input (UX-3, UX-17).
  function placeStripPopover(trigger, popover) {
    if (!trigger || !popover) return;
    const box = trigger.getBoundingClientRect();
    Object.assign(popover.style, { position: 'fixed', right: 'auto', top: `${box.bottom + 4}px`, left: '0px' });
    const width = popover.offsetWidth;
    popover.style.left = `${Math.max(8, Math.min(box.left, globalThis.innerWidth - width - 8))}px`;
  }
  function placeOpenStripPopovers() {
    const position = element('screenshot-position-popover');
    if (position && !position.hidden) placeStripPopover(element('screenshot-position-link'), position);
    for (const id of ['screenshot-strip-outline', 'screenshot-strip-border']) {
      const details = element(id);
      if (details?.open) placeStripPopover(details.querySelector('summary'), details.querySelector(':scope > div'));
    }
  }

  // Shows the controls for the selected mark's type (plus Delete and Position) or for the active tool.
  function renderStrip() {
    const state = officekitScreenshot;
    const type = selectedRef ? selectedRef.type : state.tool;
    const shown = new Set([...(STRIP[type] || []), ...(selectedRef ? ['marklinks'] : [])]);
    for (const control of STRIP_CONTROLS) {
      const node = element(`screenshot-strip-${control}`);
      if (node) node.hidden = !shown.has(control);
    }
    const settings = settingsOf(type);
    const shortSide = Math.min(state.width || 0, state.height || 0);
    const width = settings.width ?? defaultWidth();
    const setValue = (id, value) => { if (value != null && element(id)) element(id).value = value; };
    setValue('screenshot-colour', settings.color);
    setValue('screenshot-fill', settings.color);
    setValue('screenshot-outline-colour', settings.outerColor);
    setValue('screenshot-border-colour', settings.outerColor);
    setValue('screenshot-outline-width', settings.outerWidth);
    setValue('screenshot-border-width', settings.outerWidth);
    setValue('screenshot-width-slider', width);
    if (element('screenshot-width-value')) element('screenshot-width-value').textContent = `${width} px`;
    for (const id of ['screenshot-outline-swatch', 'screenshot-border-swatch']) {
      const swatch = element(id);
      if (swatch && settings.outerColor) swatch.style.background = settings.outerColor;
    }
    // The colour swatches: the mask palette for Mask, the draw palette otherwise, each with the tool's colour selected.
    if (element('screenshot-swatches-draw')) element('screenshot-swatches-draw').hidden = type === 'mask';
    if (element('screenshot-swatches-mask')) element('screenshot-swatches-mask').hidden = type !== 'mask';
    markSwatches('screenshot-swatches-draw', settings.color, 'screenshot-colour');
    markSwatches('screenshot-swatches-mask', settings.color, 'screenshot-colour');
    markSwatches('screenshot-swatches-fill', settings.color, 'screenshot-fill');
    markSwatches('screenshot-swatches-outline', settings.outerColor, 'screenshot-outline-colour');
    markSwatches('screenshot-swatches-border', settings.outerColor, 'screenshot-border-colour');
    // A width preset is pressed only when it is exactly the width in use; a slider value presses none.
    const widths = Object.fromEntries(Object.keys(WIDTH_SHARE).map(size => [size, officekitScreenshotPresetWidth(size, shortSide)]));
    pressPresets('data-width-preset', widths, width, true);
    if (settings.fontSize != null) {
      const sizes = Object.fromEntries(Object.keys(TEXT_AT_2400).map(size => [size, officekitScreenshotTextPreset(size, state.width || 2400)]));
      pressPresets('data-size-preset', sizes, settings.fontSize);
    }
    if (settings.blockSize != null) pressPresets('data-block-preset', BLOCK_PRESETS, settings.blockSize);
    if (type === 'stamp' && settings.stampSize != null) {
      const sizes = Object.fromEntries(Object.keys(STAMP_SIZE_AT_800).map(size => [size, officekitScreenshotStampPreset(size, shortSide)]));
      pressPresets('data-stamp-size', sizes, settings.stampSize);
    }
    document.querySelectorAll('[data-crop-ratio]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.cropRatio === (state.cropRatio || 'free'))));
    document.querySelectorAll('[data-crop-auto]').forEach(button => button.setAttribute('aria-pressed', String(Boolean(state.crop?.auto))));
  }

  // The preset nearest the value is pressed (exact = only an identical value presses one; the slider fine-tunes).
  function pressPresets(attribute, presets, value, exact = false) {
    const nearest = Object.keys(presets).reduce((best, key) => Math.abs(presets[key] - value) < Math.abs(presets[best] - value) ? key : best);
    document.querySelectorAll(`[${attribute}]`).forEach(button => {
      const key = button.getAttribute(attribute);
      button.setAttribute('aria-pressed', String(exact ? presets[key] === value : key === nearest));
    });
  }

  // A swatch row: its own palette, a radio per colour, and the custom picker selected when no swatch matches.
  function buildSwatches(container, palette, onPick) {
    if (!container?.replaceChildren) return;
    container.replaceChildren(...PALETTES[palette].map(([label, hex]) => {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'ok-swatch';
      swatch.setAttribute('role', 'radio');
      swatch.setAttribute('aria-checked', 'false');
      swatch.setAttribute('aria-label', label);
      swatch.title = label;
      swatch.dataset.colour = hex;
      swatch.style.background = hex;
      swatch.addEventListener('click', () => onPick(hex));
      return swatch;
    }));
  }

  function markSwatches(containerId, value, customId) {
    const container = element(containerId);
    if (!container || value == null) return;
    const current = String(value).toUpperCase();
    let matched = false;
    for (const swatch of container.querySelectorAll('.ok-swatch')) {
      const on = String(swatch.dataset.colour).toUpperCase() === current;
      matched ||= on;
      swatch.setAttribute('aria-checked', String(on));
    }
    element(customId)?.closest?.('.ok-swatch')?.setAttribute('aria-checked', String(!matched));
  }

  // The dock's one text slot: the state hint from the mock, or a transient result for a few seconds.
  let transient = null, transientTimer = null;
  function dockStateHint() {
    // A modal tool (Copy text) names its own state while it is on; null means it has nothing to say.
    const modeHint = globalThis.officekitScreenshotModeHint?.();
    if (modeHint) return modeHint;
    if (officekitScreenshot.crop) return 'Cropping · marks outside the crop are kept until you save';
    if (selectedRef && selected >= 0) return '1 mark selected · arrows nudge 1 px, Shift+arrows 10 px';
    // Idle: the tool's name and what it does, as the mock's dock status reads ("Select · click a mark to edit it").
    const tool = officekitScreenshot.tool, hint = TOOL_HINTS[tool];
    if (hint && TOOL_NAMES[tool]) return `${TOOL_NAMES[tool]} · ${hint.charAt(0).toLowerCase()}${hint.slice(1)}`;
    return 'Edits stay editable until you save · original untouched';
  }
  function renderDockHint() {
    const hint = element('screenshot-dock-hint');
    if (hint) hint.textContent = transient ?? dockStateHint();
  }
  function showTransient(message, ms = 3000) {
    if (transientTimer != null) globalThis.clearTimeout?.(transientTimer);
    transientTimer = null;
    transient = message ? String(message) : null;
    renderDockHint();
    if (transient) transientTimer = globalThis.setTimeout?.(() => { transient = null; transientTimer = null; renderDockHint(); }, Number.isFinite(ms) && ms > 0 ? ms : 3000) ?? null;
  }

  function cleanPatch(patch) {
    const clean = {};
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'color' || key === 'outerColor') {
        if (!/^#[0-9a-f]{6}$/i.test(String(value))) throw new Error('Choose a valid colour.');
        clean[key] = String(value).toUpperCase();
        continue;
      }
      const number = Math.round(Number(value));
      if (!Number.isFinite(number)) throw new Error('Choose a valid value.');
      const [min, max] = LIMITS[key];
      clean[key] = Math.max(min, Math.min(max, number));
    }
    return clean;
  }

  // Re-derives the geometry a style change affects: text is refitted, paths keep their padding.
  function restyle(op) {
    const state = officekitScreenshot;
    if (op.type === 'text') {
      Object.assign(op, fitText(op.text, op.font_size, op.outer_width, state.width, state.height, op.x, op.y));
      return;
    }
    if (op.type === 'stamp' && op.points?.length === 1) {
      Object.assign(op, stampOperation(op.stamp, op.points[0], op.size, state.width, state.height));
      return;
    }
    if (['arrow', 'line', 'freehand', 'stamp'].includes(op.type) && Array.isArray(op.points)) {
      const padding = op.type === 'stamp' ? stampPadding(op.size)
        : (op.stroke_width || 3) + (op.outer_width || 2) * 2 + (op.type === 'arrow' ? 16 : 0);
      const xs = op.points.map(p => p[0]), ys = op.points.map(p => p[1]);
      const minX = Math.min(...xs), minY = Math.min(...ys), maxX = Math.max(...xs), maxY = Math.max(...ys);
      op.x = Math.max(0, minX - padding);
      op.y = Math.max(0, minY - padding);
      op.width = Math.min(state.width - op.x, Math.max(1, maxX - op.x + padding + 1));
      op.height = Math.min(state.height - op.y, Math.max(1, maxY - op.y + padding + 1));
    }
  }

  // A strip edit: with a mark selected it is one undo step on that mark; otherwise it sets the tool's settings.
  async function applyStripPatch(tool, patch) {
    const state = officekitScreenshot;
    if (!state.bitmap) return;
    let clean;
    try { clean = cleanPatch(patch); } catch (error) { officekitScreenshotStatus(error.message); return; }
    if (selectedRef && selected >= 0) {
      const op = { ...selectedRef };
      for (const [key, value] of Object.entries(clean)) op[FIELD_OPERATION[key]] = value;
      restyle(op);
      const next = [...state.operations];
      next[selected] = op;
      await commit(next, selected);
      return;
    }
    Object.assign(toolSettings(tool), clean);
    refreshSelection();
  }

  // Answers true when the edit is shown, false when it was refused, and null when it was undone (or another edit came)
  // while its image was still being drawn: then its message and selection are out of date, and the callers skip them.
  // Undoing only the frame leaves the edit on the image, so if drawing it then fails, that is still told.
  async function commit(next, selectedIndex = -1) {
    const state = officekitScreenshot, moves = state.historyMoves, imageMoves = state.imageMoves;
    let applied = false;
    const replaced = () => applied && (state.operations !== next || state.imageMoves !== imageMoves);
    try {
      if (next.length) officekitValidateScreenshotOperations(next, state.bitmap.width, state.bitmap.height);
      if (new TextEncoder().encode(JSON.stringify(next)).length > 32768) throw new Error('Annotations exceed the 32 KB limit. Remove an annotation or shorten a path.');
      if (state.undo.length >= 20) state.undo.shift();
      state.undo.push(state.operations);
      state.redo = [];
      state.operations = next;
      applied = true;
      state.lastExport = null;
      if (state.exportUrl) { URL.revokeObjectURL(state.exportUrl); state.exportUrl = null; }
      const download = element('screenshot-download-link');
      if (download) { download.removeAttribute('href'); download.hidden = true; }
      select(selectedIndex);
      await officekitRenderScreenshotPreview();
      refreshSelection();
      return replaced() || state.historyMoves !== moves ? null : true;
    } catch (error) {
      if (replaced()) return null;
      officekitScreenshotStatus(error?.message || 'That annotation could not be changed.');
      return false;
    }
  }

  async function removeSelected() {
    if (selected < 0 || !selectedRef) return;
    const next = officekitScreenshot.operations.filter((_, index) => index !== selected);
    if (await commit(next)) officekitScreenshotStatus('Annotation removed. Undo restores it.');
  }

  // Text that arrives by paste or typing is made to fit the text rules rather than lost: line endings become
  // "\n", tabs become four spaces, other control characters go, and text past 20 lines or 200 characters is cut.
  function normaliseText(raw) {
    let text = String(raw).replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, '');
    let cut = false;
    const lines = text.split('\n');
    if (lines.length > TEXT_MAX_LINES) { text = lines.slice(0, TEXT_MAX_LINES).join('\n'); cut = true; }
    const characters = Array.from(text);
    if (characters.length > 200) { text = characters.slice(0, 200).join(''); cut = true; }
    return { text, cut };
  }

  function openTextEditor(point, index = -1) {
    // A click while a text box is open only saves that box; it never opens a second one on top of it.
    if (textEditor) { textEditor.blur(); return; }
    const state = officekitScreenshot;
    const imageBitmap = state.bitmap;
    const old = state.operations[index];
    const bounds = old ? objectBounds(state.operations, index, state.bitmap.width, state.bitmap.height) : point;
    if (!bounds) return;
    // A textarea, so Enter adds a line; Escape, a click outside or ⌘Enter finishes.
    const input = document.createElement('textarea');
    input.rows = 1; input.maxLength = 200; input.setAttribute('aria-label', 'Annotation text. Enter adds a line; Escape or a click outside finishes.');
    input.className = 'officekit-field';
    // A new text box starts empty. Prefilling the last text made every extra click save a duplicate of it.
    input.value = old?.text || '';
    input.rows = Math.max(1, input.value.split('\n').length);
    input.placeholder = 'Type text';
    const preview = old ? { color: old.color, outer_color: old.outer_color, outer_width: old.outer_width, font_size: old.font_size } : inspectorStyle('text');
    // The editor shows the mark at its final size, colour and outline, scaled to the screen. It is laid out again on
    // every resize and zoom (CR-16), and its height is the line count, clamped to the image's bottom edge (UX-11).
    const layoutEditor = () => {
      const place = canvasOffsetInStage();
      const scale = state.width ? place.width / state.width : 1;
      const outline = Math.max(0, (preview.outer_width || 0) * scale);
      const shadows = outline > 0 ? [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]].map(([dx, dy]) => `${(dx * outline).toFixed(2)}px ${(dy * outline).toFixed(2)}px 0 ${preview.outer_color}`).join(', ') : 'none';
      const top = place.top + bounds.y * place.height / state.height;
      const lineBox = Math.max(8, preview.font_size * scale) * TEXT_LINE_HEIGHT;
      const room = Math.max(lineBox, place.top + place.height - top);
      const lines = input.value.split('\n').length;
      Object.assign(input.style, { position: 'absolute', left: `${place.left + bounds.x * place.width / state.width}px`,
        top: `${top}px`, zIndex: '4', width: 'auto', minWidth: '48px', minHeight: '0', height: `${Math.min(lines * lineBox + 4, room)}px`,
        padding: '0 2px', border: '1px dashed var(--ok-accent, #287BDD)', borderRadius: '2px', background: 'transparent',
        color: preview.color, fontFamily: 'system-ui, sans-serif', fontWeight: '700', fontSize: `${Math.max(8, preview.font_size * scale)}px`,
        lineHeight: String(TEXT_LINE_HEIGHT), whiteSpace: 'pre', overflow: 'hidden', resize: 'none', textShadow: shadows, outline: 'none', boxShadow: 'none' });
    };
    // The box hugs the text: its columns follow the longest line and its rows the line count, as the text is typed.
    const fitBox = () => {
      const lines = input.value.split('\n');
      input.rows = Math.max(1, lines.length);
      input.cols = Math.min(60, Math.max(4, Math.max(...lines.map(line => line.length)) + 1));
      layoutEditor();
    };
    input.addEventListener('input', fitBox);
    fitBox();
    element('screenshot-canvas-stage').append(input);
    textEditor = input;
    textEditorLayout = layoutEditor;
    let finished = false;
    const finish = async cancelled => {
      if (finished) return;
      finished = true; textEditor = null; textEditorLayout = null;
      const normalised = normaliseText(input.value);
      const text = normalised.text.trim(); input.remove();
      if (cancelled || !text || state.bitmap !== imageBitmap) return;
      // A re-edited mark keeps its own colour, outline and size; only a new mark takes the Text tool's settings.
      const style = old
        ? { color: old.color, outer_color: old.outer_color, stroke_width: old.stroke_width, outer_width: old.outer_width, font_size: old.font_size }
        : inspectorStyle('text');
      const startX = old ? old.x : Math.min(point.x, state.width - 1);
      const startY = old ? old.y : Math.min(point.y, state.height - 1);
      const fitted = fitText(text, style.font_size, style.outer_width, state.width, state.height, startX, startY);
      const op = {
        type: 'text',
        text,
        color: style.color,
        outer_color: style.outer_color,
        stroke_width: style.stroke_width,
        outer_width: style.outer_width,
        font_size: fitted.font_size,
        x: fitted.x,
        y: fitted.y,
        width: fitted.width,
        height: fitted.height,
      };
      const next = [...state.operations];
      if (old) next[index] = op; else next.push(op);
      if (await commit(next, old ? index : next.length - 1)) {
        officekitScreenshotSetTool('select');
        officekitScreenshotStatus(normalised.cut
          ? 'Text saved. It was cut to 20 lines and 200 characters.'
          : 'Text saved. Select to move; double-click to edit.');
      }
    };
    input.addEventListener('keydown', event => {
      // Escape and ⌘/Ctrl+Enter finish and save the text (an empty box saves nothing). Enter adds a line,
      // and a 21st line is refused so the 20-line limit holds while typing.
      if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
        event.preventDefault(); event.stopPropagation(); void finish(false);
      } else if (event.key === 'Enter' && input.value.split('\n').length >= TEXT_MAX_LINES) {
        event.preventDefault();
      }
    });
    input.addEventListener('blur', () => void finish(false));
    input.focus(); input.select();
  }

  // Enter with a drawing tool places a default mark: a quarter of the frame (half each side), centred.
  function markOperation(type, x, y, width, height) {
    const operation = { type, x, y, width, height }, style = inspectorStyle(type);
    if (type === 'blur') operation.radius = 24;
    if (type === 'pixelate') operation.block_size = style.block_size;
    if (['mask', 'rectangle', 'rounded_rectangle', 'circle', 'highlight'].includes(type)) operation.color = style.color;
    if (['rectangle', 'rounded_rectangle', 'circle', 'highlight'].includes(type)) {
      Object.assign(operation, { outer_color: style.outer_color, stroke_width: style.stroke_width, outer_width: style.outer_width });
    }
    return operation;
  }

  async function placeDefaultMark() {
    const state = officekitScreenshot, type = state.tool;
    if (!state.bitmap || !state.width || !state.height) return false;
    const W = state.width, H = state.height;
    const x = Math.round(W / 4), y = Math.round(H / 4), width = Math.max(2, Math.round(W / 2)), height = Math.max(2, Math.round(H / 2));
    let operation;
    try {
      if (BOX_MARKS.includes(type)) operation = markOperation(type, x, y, width, height);
      else if (type === 'stamp') {
        // Enter places the stamp itself in the centre, as a click there would.
        operation = stampOperation(state.stamp, [Math.floor(W / 2), Math.floor(H / 2)], inspectorStyle('stamp').size, W, H);
      } else if (PATH_MARKS.includes(type)) {
        const middle = y + Math.floor(height / 2);
        operation = pathOperation(type, [[x, middle], [x + width - 1, middle]], W, H, inspectorStyle(type));
      } else return false;
    } catch (error) { officekitScreenshotStatus(error.message); return true; }
    const next = [...state.operations, operation];
    if (!(await commit(next, next.length - 1))) return true;
    if (SELECT_AFTER.includes(type)) officekitScreenshotSetTool('select');
    select(next.length - 1);
    officekitScreenshotStatus(`${type === 'stamp' ? 'Stamp' : TOOL_NAMES[type]} added in the centre. Arrows move it, ⌥ arrows resize it, Delete removes it.`);
    return true;
  }

  // Holding Space pans; releasing it restores the tool that was active before.
  function beginSpacePan() {
    const state = officekitScreenshot;
    if (state.spaceRestore != null || state.tool === 'pan') return;
    state.spaceRestore = state.tool;
    state.tool = 'pan';
    refreshSelection();
  }

  function endSpacePan() {
    const state = officekitScreenshot, restore = state.spaceRestore;
    if (restore == null) return;
    state.spaceRestore = null;
    officekitScreenshotSetTool(restore);
  }

  // Whether the keys belong to something else: the open shortcuts sheet, or a focused control that takes text. Every key
  // handler of the editor asks this. A slider, checkbox or colour well keeps focus after it is used, and ⌘Z and the tool
  // letters must still work then.
  function keysTaken(node) {
    if (element('screenshot-shortcuts')?.open) return true;
    if (node?.tagName === 'INPUT') return !['range', 'checkbox', 'radio', 'color'].includes(node.type);
    return Boolean(node?.isContentEditable || ['TEXTAREA', 'SELECT'].includes(node?.tagName));
  }

  function bindObjects() {
    const canvas = element('screenshot-canvas');
    if (!canvas || canvas.dataset.objectsBound) return;
    canvas.dataset.objectsBound = 'true';
    canvas.tabIndex = 0;
    canvas.addEventListener('pointerdown', event => {
      const state = officekitScreenshot;
      if (!state.bitmap || event.button > 0) return;
      // A press while a text box is open only finishes that box (its blur saves it); no second box opens.
      if (textEditor) { textEditor.blur(); return; }
      event.preventDefault(); canvas.focus();
      const point = officekitScreenshotCoordinates(event);
      // Frame changes the backdrop from the options strip; the canvas takes no gesture while it is the tool.
      if (state.tool === 'rotate' || state.tool === 'frame') return;

      // 1. Check corner resize handles on the currently selected object
      const selectedBounds = selected >= 0 ? objectBounds(state.operations, selected, state.bitmap.width, state.bitmap.height) : null;
      if (selectedBounds) {
        const handle = getCornerHandle(event.clientX, event.clientY, selectedBounds, canvas, state, selectedRef);
        if (handle) {
          drag = { kind: 'resize', handle, start: point, initial: state.operations, index: selected, bitmap: state.bitmap };
          canvas.setPointerCapture(event.pointerId);
          return;
        }
      }

      // 2. Pan and eraser modes
      if (state.tool === 'pan') {
        drag = { kind: 'pan', start: point, clientX: event.clientX, clientY: event.clientY, bitmap: state.bitmap };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      if (state.tool === 'eraser') {
        select(-1);
        drag = { kind: 'eraser', start: point, bitmap: state.bitmap, points: [point] };
        canvas.setPointerCapture(event.pointerId);
        return;
      }

      // 3. Hit-test existing objects (Pass 1 strokes/paths/borders, Pass 2 interior)
      const hit = hitObject(state.operations, point.x, point.y, state.bitmap.width, state.bitmap.height, selected, state.tool);
      if (hit >= 0 && state.tool !== 'crop') {
        if (state.tool === 'text' && state.operations[hit]?.type === 'text') {
          select(hit);
          openTextEditor(point, hit);
          return;
        }
        if (state.tool === 'select') {
          select(hit);
          drag = { kind: 'move', start: point, initial: state.operations, index: hit, bitmap: state.bitmap, moved: false };
          try { canvas.setPointerCapture(event.pointerId); } catch (_) {}
          return;
        }
      }

      // 4. Text tool on blank space
      if (state.tool === 'text' && hit < 0) { openTextEditor(point); return; }

      // 5. Select tool on blank space: deselect
      if (state.tool === 'select') { select(-1); return; }

      // 6. Drawing tools. Over an existing mark the press is a candidate: a drag draws a new mark,
      // and a click without movement selects the mark (pointerup).
      // A stamp click places a stamp even over another mark (a tick on a highlighted row), so Stamp has no candidate.
      const candidate = hit >= 0 && state.tool !== 'crop' && state.tool !== 'stamp' ? hit : -1;
      if (candidate < 0) select(-1);
      drag = { kind: state.tool, start: point, bitmap: state.bitmap, points: [[Math.min(state.width - 1, point.x), Math.min(state.height - 1, point.y)]], exceeded: false, candidate, moved: false };
      state.drawing = point;
      if (['freehand','stamp'].includes(state.tool)) updatePathPreview(drag.points, state.tool);
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      const state = officekitScreenshot;
      if (!drag) {
        if (!state.bitmap) return;
        const point = officekitScreenshotCoordinates(event);
        const selectedBounds = selected >= 0 ? objectBounds(state.operations, selected, state.bitmap.width, state.bitmap.height) : null;
        if (selectedBounds) {
          const handle = getCornerHandle(event.clientX, event.clientY, selectedBounds, canvas, state, selectedRef);
          if (handle) {
            canvas.style.cursor = (handle === 'tl' || handle === 'br') ? 'nwse-resize' : 'nesw-resize';
            return;
          }
        }
        const hit = hitObject(state.operations, point.x, point.y, state.bitmap.width, state.bitmap.height, selected, state.tool);
        if (state.tool === 'select' && hit >= 0) {
          canvas.style.cursor = hit === selected ? 'move' : 'pointer';
          return;
        }
        if (state.tool === 'pan') canvas.style.cursor = 'grab';
        else if (state.tool === 'select' || state.tool === 'frame') canvas.style.cursor = 'default';
        else if (state.tool === 'text') canvas.style.cursor = hit >= 0 ? 'pointer' : 'text';
        else canvas.style.cursor = 'crosshair';
        return;
      }
      const point = officekitScreenshotCoordinates(event);
      // A press on a mark with a drawing tool becomes a new mark once the pointer moves more than 4 px.
      if (drag.candidate >= 0 && !drag.moved && Math.hypot(event.clientX - drag.start.clientX, event.clientY - drag.start.clientY) > 4) {
        drag.moved = true;
        select(-1);
        if (drag.kind === 'text') {
          const start = drag.start;
          drag = null; state.drawing = null;
          openTextEditor(start);
          return;
        }
      }
      if (drag.kind === 'pan') {
        const dx = event.clientX - drag.clientX, dy = event.clientY - drag.clientY;
        const stage = element('screenshot-canvas-stage'); stage.scrollLeft -= dx; stage.scrollTop -= dy;
        drag.clientX = event.clientX; drag.clientY = event.clientY;
      } else if (drag.kind === 'resize') {
        const resized = resizeObject(drag.initial, drag.index, drag.handle, point.x - drag.start.x, point.y - drag.start.y, state.bitmap.width, state.bitmap.height);
        const next = [...drag.initial]; next[drag.index] = resized;
        const bounds = objectBounds(next, drag.index, state.bitmap.width, state.bitmap.height);
        if (bounds) updateSelectionBox(bounds);
      } else if (drag.kind === 'move') {
        drag.moved = true;
        const moved = moveObject(drag.initial, drag.index, point.x - drag.start.x, point.y - drag.start.y, state.bitmap.width, state.bitmap.height);
        const next = [...drag.initial]; next[drag.index] = moved;
        const bounds = objectBounds(next, drag.index, state.bitmap.width, state.bitmap.height);
        if (bounds) updateSelectionBox(bounds);
      } else if (drag.kind === 'eraser') {
        drag.points.push(point); updatePathPreview(drag.points.map(p => [p.x,p.y]), 'freehand');
      } else if (['freehand','stamp'].includes(drag.kind)) {
        const coalesced = event.getCoalescedEvents?.();
        const samples = coalesced?.length ? coalesced : [event];
        for (const sample of samples) {
          const sampled = officekitScreenshotCoordinates(sample);
          const p = [Math.min(state.width - 1, sampled.x), Math.min(state.height - 1, sampled.y)];
          const previous = drag.points.at(-1);
          if (p[0] !== previous[0] || p[1] !== previous[1]) {
            if (drag.points.length < 512) drag.points.push(p); else drag.exceeded = true;
          }
        }
        updatePathPreview(drag.points, drag.kind);
      } else if (drag.kind === 'crop') {
        // A press must travel more than 4 px before it replaces a pending crop; smaller jitter leaves the crop alone.
        if (!drag.moved && Math.hypot(event.clientX - drag.start.clientX, event.clientY - drag.start.clientY) <= 4) return;
        drag.moved = true;
        // A drag that covers under CROP_MIN_SIDE image px (zoomed in) keeps the crop it had, rather than a sliver (CR-19).
        const rect = dragRect(drag.start, point, cropRatio());
        if (rect.width >= CROP_MIN_SIDE && rect.height >= CROP_MIN_SIDE) state.crop = rect;
        renderCropOverlay();
      } else {
        drawDraft(drag.kind, drag.start, point);
      }
    });
    canvas.addEventListener('pointerup', async event => {
      if (!drag) return;
      const gesture = drag, state = officekitScreenshot, end = officekitScreenshotCoordinates(event);
      drag = null; state.drawing = null;
      // The draft stays up while the gesture's exact render is in flight, then clears (no flicker).
      try { await finishGesture(gesture, event, end); } finally { clearPathPreview(); }
    });
    async function finishGesture(gesture, event, end) {
      const state = officekitScreenshot;
      if (!state.bitmap || state.bitmap !== gesture.bitmap) { refreshSelection(); return; }
      if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      { const selectionNode = element('screenshot-selection'); if (selectionNode) selectionNode.hidden = true; }
      const travelled = gesture.moved || Math.hypot(event.clientX - gesture.start.clientX, event.clientY - gesture.start.clientY) > 4;
      if (gesture.candidate >= 0 && !travelled) {
        officekitScreenshotSetTool('select');
        select(gesture.candidate);
        return;
      }
      if (gesture.kind === 'resize') {
        const next = [...gesture.initial];
        next[gesture.index] = resizeObject(next, gesture.index, gesture.handle, end.x - gesture.start.x, end.y - gesture.start.y, state.bitmap.width, state.bitmap.height);
        if (next[gesture.index].width !== gesture.initial[gesture.index].width || next[gesture.index].height !== gesture.initial[gesture.index].height || next[gesture.index].x !== gesture.initial[gesture.index].x || next[gesture.index].y !== gesture.initial[gesture.index].y) {
          await commit(next, gesture.index);
        } else {
          refreshSelection();
        }
      } else if (gesture.kind === 'move') {
        const next = [...gesture.initial];
        next[gesture.index] = moveObject(next, gesture.index, end.x - gesture.start.x, end.y - gesture.start.y, state.bitmap.width, state.bitmap.height);
        if (next[gesture.index].x !== gesture.initial[gesture.index].x || next[gesture.index].y !== gesture.initial[gesture.index].y) {
          await commit(next, gesture.index);
        } else {
          select(gesture.index);
        }
      } else if (gesture.kind === 'pan') {
        refreshSelection();
      } else if (gesture.kind === 'eraser') {
        clearPathPreview();
        const swept = gesture.points, state = officekitScreenshot;
        const removed = eraserRemovals(state.operations,swept,state.bitmap.width,state.bitmap.height);
        if (removed.size) { const next=state.operations.filter((_,i)=>!removed.has(i)); if(await commit(next)) officekitScreenshotStatus(`${removed.size} annotation${removed.size===1?'':'s'} erased. Undo restores ${removed.size===1?'it':'them'}.`); }
        else officekitScreenshotStatus('No annotation crossed. Original image pixels are unchanged.');
      } else if (gesture.kind === 'stamp' && Math.hypot(event.clientX - gesture.start.clientX, event.clientY - gesture.start.clientY) <= STAMP_CLICK_TRAVEL) {
        // A click (or a press that wanders a few screen pixels) places the stamp where it was pressed. The tool stays on
        // Stamp, so a checklist is one click per row.
        try {
          const op = stampOperation(state.stamp, [gesture.start.x, gesture.start.y], inspectorStyle('stamp').size, state.width, state.height);
          const next = [...state.operations, op];
          if (await commit(next)) officekitScreenshotStatus(`${STAMP_NAMES[state.stamp] || 'Check'} stamp added.`);
        } catch (error) { officekitScreenshotStatus(error.message); }
      } else if (['arrow', 'freehand','line','stamp'].includes(gesture.kind)) {
        if (Math.hypot(end.x - gesture.start.x, end.y - gesture.start.y) < 3) {
          select(-1);
          return;
        }
        try {
          if (gesture.exceeded) throw new Error('This path exceeds 512 points. Draw a shorter path; no points were silently removed.');
          const endpoint = [Math.min(state.width-1,end.x),Math.min(state.height-1,end.y)];
          const points = ['arrow','line','stamp'].includes(gesture.kind) ? [gesture.points[0], endpoint] : [...gesture.points];
          if (gesture.kind === 'freehand' && points.at(-1).some((value,index)=>value!==endpoint[index])) points.push(endpoint);
          const op = pathOperation(gesture.kind, points, state.width, state.height, inspectorStyle(gesture.kind));
          if(gesture.kind==='stamp'){op.stamp=state.stamp;delete op.color;delete op.outer_color;delete op.stroke_width;delete op.outer_width;}
          const next = [...state.operations, op];
          if (await commit(next, next.length - 1)) {
            const label = gesture.kind === 'stamp' ? 'Stamp callout' : gesture.kind[0].toUpperCase() + gesture.kind.slice(1);
            officekitScreenshotSetTool('select');
            select(next.length - 1);
            officekitScreenshotStatus(`${label} added. Click to select, drag to move.`);
          }
        } catch(error) { officekitScreenshotStatus(error.message); }
      } else if (gesture.kind === 'crop') {
        // A pending crop waits for Enter or Apply crop; a press that travels under 4 px leaves it as it was.
        if (!travelled) { renderCropOverlay(); return; }
        const rect = dragRect(gesture.start, end, cropRatio());
        if (rect.width >= CROP_MIN_SIDE && rect.height >= CROP_MIN_SIDE) { state.crop = rect; officekitScreenshotStatus('Crop ready. Enter applies · Esc cancels.'); }
        renderCropOverlay();
        renderStrip();
      } else {
        if (Math.abs(end.x - gesture.start.x) >= 2 || Math.abs(end.y - gesture.start.y) >= 2) {
          const drawn = await officekitApplyScreenshotRegion(Math.min(gesture.start.x,end.x),Math.min(gesture.start.y,end.y),Math.max(1,Math.abs(end.x-gesture.start.x)),Math.max(1,Math.abs(end.y-gesture.start.y)));
          if (drawn === null) return; // undone while it was being drawn, or it could not be drawn
          if (SELECT_AFTER.includes(gesture.kind)) {
            officekitScreenshotSetTool('select');
          }
          select(state.operations.length - 1);
        } else {
          select(-1);
        }
      }
    }
    canvas.addEventListener('pointercancel', () => { drag = null; officekitScreenshot.drawing = null; clearPathPreview(); refreshSelection(); });
    canvas.addEventListener('dblclick', event => {
      if (!officekitScreenshot.bitmap) return;
      const point = officekitScreenshotCoordinates(event), state = officekitScreenshot;
      const index = hitObject(state.operations,point.x,point.y,state.bitmap.width,state.bitmap.height,selected,state.tool);
      if (index >= 0 && state.operations[index]?.type === 'text') { select(index); openTextEditor(point,index); }
    });

    // Colours and presets commit on change; a slider shows its value on input and commits once on change.
    const onStrip = (id, event, patch) => element(id)?.addEventListener(event, () => void applyStripPatch(officekitScreenshot.tool, patch(element(id).value)));
    onStrip('screenshot-colour', 'change', value => ({ color: value }));
    onStrip('screenshot-fill', 'change', value => ({ color: value }));
    onStrip('screenshot-outline-colour', 'change', value => ({ outerColor: value }));
    onStrip('screenshot-border-colour', 'change', value => ({ outerColor: value }));
    onStrip('screenshot-outline-width', 'change', value => ({ outerWidth: value }));
    onStrip('screenshot-border-width', 'change', value => ({ outerWidth: value }));
    element('screenshot-width-slider')?.addEventListener('input', () => {
      if (element('screenshot-width-value')) element('screenshot-width-value').textContent = `${element('screenshot-width-slider').value} px`;
    });
    onStrip('screenshot-width-slider', 'change', value => ({ width: value }));
    document.querySelectorAll('[data-width-preset]').forEach(button => button.addEventListener('click', () => {
      const state = officekitScreenshot;
      void applyStripPatch(state.tool, { width: officekitScreenshotPresetWidth(button.dataset.widthPreset, Math.min(state.width, state.height)) });
    }));
    document.querySelectorAll('[data-size-preset]').forEach(button => button.addEventListener('click', () => {
      void applyStripPatch(officekitScreenshot.tool, { fontSize: officekitScreenshotTextPreset(button.dataset.sizePreset, officekitScreenshot.width) });
    }));
    document.querySelectorAll('[data-block-preset]').forEach(button => button.addEventListener('click', () => {
      void applyStripPatch(officekitScreenshot.tool, { blockSize: officekitScreenshotBlockPreset(button.dataset.blockPreset) });
    }));
    // Stamp size: sets the size of new stamps, or of the selected stamp.
    document.querySelectorAll('[data-stamp-size]').forEach(button => button.addEventListener('click', () => {
      const state = officekitScreenshot;
      void applyStripPatch('stamp', { stampSize: officekitScreenshotStampPreset(button.dataset.stampSize, Math.min(state.width, state.height)) });
    }));
    // Position… opens X / Y / W / H for the selected mark in a popover anchored to the link.
    element('screenshot-position-link')?.addEventListener('click', () => {
      const popover = element('screenshot-position-popover'), link = element('screenshot-position-link');
      if (!popover || !link) return;
      popover.hidden = !popover.hidden;
      link.setAttribute('aria-expanded', String(!popover.hidden));
      if (!popover.hidden) placeStripPopover(link, popover);
    });
    for (const id of ['screenshot-strip-outline', 'screenshot-strip-border']) {
      element(id)?.addEventListener('toggle', () => { const details = element(id); if (details.open) placeStripPopover(details.querySelector('summary'), details.querySelector(':scope > div')); });
    }
    // The swatch rows: each palette is built once; a click applies its colour as the strip's colour edit does.
    buildSwatches(element('screenshot-swatches-draw'), 'draw', hex => void applyStripPatch(officekitScreenshot.tool, { color: hex }));
    buildSwatches(element('screenshot-swatches-mask'), 'mask', hex => void applyStripPatch('mask', { color: hex }));
    buildSwatches(element('screenshot-swatches-fill'), 'fill', hex => void applyStripPatch(officekitScreenshot.tool, { color: hex }));
    buildSwatches(element('screenshot-swatches-outline'), 'outline', hex => void applyStripPatch(officekitScreenshot.tool, { outerColor: hex }));
    buildSwatches(element('screenshot-swatches-border'), 'outline', hex => void applyStripPatch(officekitScreenshot.tool, { outerColor: hex }));
    element('screenshot-delete-link')?.addEventListener('click', () => void removeSelected());

    const updateSelectedCoordinates = async () => {
      if (!selectedRef || selected < 0) return;
      const state = officekitScreenshot;
      const newX = Number(element('screenshot-region-x')?.value ?? selectedRef.x);
      const newY = Number(element('screenshot-region-y')?.value ?? selectedRef.y);
      const newW = Number(element('screenshot-region-width')?.value ?? selectedRef.width);
      const newH = Number(element('screenshot-region-height')?.value ?? selectedRef.height);
      const dx = newX - selectedRef.x;
      const dy = newY - selectedRef.y;
      const dw = newW - selectedRef.width;
      const dh = newH - selectedRef.height;
      if (dx === 0 && dy === 0 && dw === 0 && dh === 0) return;

      let nextOp = { ...selectedRef };
      if (dw !== 0 || dh !== 0) {
        nextOp = resizeObject(state.operations, selected, 'br', dw, dh, state.bitmap.width, state.bitmap.height);
      }
      if (dx !== 0 || dy !== 0) {
        const curOps = [...state.operations]; curOps[selected] = nextOp;
        nextOp = moveObject(curOps, selected, dx, dy, state.bitmap.width, state.bitmap.height);
      }
      const next = [...state.operations];
      next[selected] = nextOp;
      await commit(next, selected);
    };

    for (const id of ['screenshot-region-x', 'screenshot-region-y', 'screenshot-region-width', 'screenshot-region-height']) {
      element(id)?.addEventListener('change', updateSelectedCoordinates);
    }
    // The one listener for every rail tool button (Pixelate included).
    document.querySelectorAll('[data-screenshot-tool]').forEach(button => button.addEventListener('click', () => {
      officekitScreenshotSetTool(button.dataset.screenshotTool); select(-1); button.closest('details')?.removeAttribute('open');
      if (element('screenshot-canvas') && !element('screenshot-canvas').hidden) element('screenshot-canvas').focus();
    }));
    document.querySelectorAll('[data-crop-ratio]').forEach(button => button.addEventListener('click', () => {
      try { applyCropRatio(button.dataset.cropRatio); } catch (error) { officekitScreenshotStatus(error.message); }
    }));
    element('screenshot-crop-apply')?.addEventListener('click', () => void applyCrop());
    element('screenshot-crop-cancel')?.addEventListener('click', () => cancelCrop());
    const sheet = element('screenshot-shortcuts');
    const openSheet = () => { if (!sheet || sheet.open) return; if (typeof sheet.showModal === 'function') sheet.showModal(); else sheet.setAttribute('open', ''); };
    element('screenshot-shortcuts-close')?.addEventListener('click', () => { if (typeof sheet?.close === 'function') sheet.close(); else sheet?.removeAttribute('open'); });
    document.querySelectorAll('[data-stamp]').forEach(button => button.addEventListener('click', () => { officekitScreenshot.stamp=button.dataset.stamp; officekitScreenshotSetTool('stamp'); button.closest('details')?.removeAttribute('open'); }));
    element('screenshot-rotate-left')?.addEventListener('click', async () => {
      element('screenshot-image-menu')?.removeAttribute('open');
      clearPendingCrop();
      const next=[...officekitScreenshot.operations,{type:'rotate',quarter_turns:3}]; if(await commit(next)) officekitScreenshotStatus('Image rotated 90° counter-clockwise. Undo restores the previous orientation.');
    });
    element('screenshot-rotate')?.addEventListener('click', async () => {
      element('screenshot-image-menu')?.removeAttribute('open');
      clearPendingCrop();
      const next=[...officekitScreenshot.operations,{type:'rotate'}]; if(await commit(next)) officekitScreenshotStatus('Image rotated 90° clockwise. Undo restores the previous orientation.');
    });
    const canvasNode=canvas;
    // The readout is the pixel scale: the displayed width over the image's width, so Fit of a large image reads below 100 %.
    const updateZoomReadout = () => {
      const readout = element('screenshot-zoom-level'), state = officekitScreenshot;
      if (readout && state.width) readout.textContent = `${Math.round(canvasNode.getBoundingClientRect().width / state.width * 100)}%`;
    };
    const applyZoom = zoom => {
      canvasNode.style.width=''; canvasNode.style.height=''; canvasNode.style.maxWidth=''; canvasNode.style.maxHeight='';canvasNode.style.flex='';
      const fit=canvasNode.getBoundingClientRect(); officekitScreenshot.zoom=zoom;
      if(zoom!==1){
        canvasNode.style.width=`${fit.width*zoom}px`;canvasNode.style.height=`${fit.height*zoom}px`;
        canvasNode.style.maxWidth='none';canvasNode.style.maxHeight='none';canvasNode.style.flex='none';
      }
      updateZoomReadout(); repositionLayers();
    };
    // ⌘+ / ⌘− step the zoom; ⌘0 and the Fit button return to the fitted view.
    const zoomBy = factor => applyZoom(Math.max(.25,Math.min(4,officekitScreenshot.zoom*factor)));
    element('screenshot-fit-view')?.addEventListener('click',()=>{applyZoom(1);element('screenshot-canvas-stage').scrollTo(0,0);});
    const shortcuts = {v:'select',p:'freehand',a:'arrow',h:'highlight',t:'text',n:'stamp',e:'eraser',c:'crop',b:'blur',m:'mask',x:'pixelate',o:'circle',f:'frame'};
    // Held arrows: the first press is a history step; repeats move the mark and the run is committed on keyup.
    let nudging = false;
    document.addEventListener('keydown', async event => {
      // While the shortcut sheet is open its own Esc and Close handle the keys.
      if (!officekitScreenshotVisible() || event.defaultPrevented || sheet?.open) return;
      const state = officekitScreenshot, active = document.activeElement;
      const editable = keysTaken(active);
      if (event.metaKey || event.ctrlKey) {
        // ⌘Z and ⇧⌘Z belong to the history listener in index.html; these are the editor's own combinations.
        if (event.altKey) return;
        const key = event.key.toLowerCase();
        if (key === '=' || key === '+') { event.preventDefault(); zoomBy(1.2); }
        else if (key === '-') { event.preventDefault(); zoomBy(1 / 1.2); }
        else if (key === '0') { event.preventDefault(); element('screenshot-fit-view')?.click(); }
        else if (key === 's') {
          event.preventDefault();
          // An open text box is committed first, so the save includes what was typed.
          if (textEditor) textEditor.blur();
          if (state.bitmap && !state.crop && typeof officekitExportScreenshot === 'function') void officekitExportScreenshot();
        }
        else if (key === 'c' && !editable && !globalThis.getSelection?.()?.toString() && state.bitmap && !state.crop && typeof officekitCopyEditedScreenshot === 'function') { event.preventDefault(); void officekitCopyEditedScreenshot(); }
        return;
      }
      if (editable) return;
      // A focused slider, checkbox or colour well keeps the keys that work it; the editor's other keys still answer.
      if (active?.tagName === 'INPUT' && (/^(Arrow|Page|Home$|End$|Enter$)/.test(event.key) || event.key === ' ')) return;
      const arrows = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      if (event.altKey && !arrows[event.key]) return;
      if (event.key === '?') { event.preventDefault(); openSheet(); return; }
      if (event.key === 'Escape') {
        // An open menu (the Save formats, the image menu, a flyout, Outline or Border) closes first; a native details does not (QA-2).
        const openMenu = ['screenshot-save-menu', 'screenshot-image-menu', 'screenshot-shape-picker', 'screenshot-stamp-picker', 'screenshot-strip-outline', 'screenshot-strip-border'].map(element).find(node => node?.open);
        if (openMenu) { openMenu.open = false; return; }
        if (state.crop) cancelCrop(); else select(-1);
        return;
      }
      if (event.key === 'Enter') {
        // A focused "Cancel crop" keeps its own Enter, so Enter cancels rather than applying (CR-17).
        if (active?.id === 'screenshot-crop-cancel') return;
        if (state.crop) { event.preventDefault(); await applyCrop(); return; }
        // A focused button already handles Enter itself.
        if (active && ['BUTTON', 'A', 'SUMMARY'].includes(active.tagName)) return;
        // Decide and prevent synchronously; the mark is placed after the default is already cancelled.
        if (!state.bitmap || !(BOX_MARKS.includes(state.tool) || PATH_MARKS.includes(state.tool))) return;
        event.preventDefault();
        await placeDefaultMark();
        return;
      }
      if (event.code === 'Space' || event.key === ' ') {
        // Space pans only from the canvas or the page. On a button, a menu or a summary it keeps its own activation.
        if (active && active !== element('screenshot-canvas') && active !== document.body) return;
        if (!state.bitmap) return;
        event.preventDefault();
        if (!event.repeat) beginSpacePan();
        return;
      }
      if (['Delete','Backspace'].includes(event.key) && selected >= 0) { event.preventDefault(); await removeSelected(); return; }
      if (state.tool === 'pan' && arrows[event.key]) {
        event.preventDefault(); const [dx, dy] = arrows[event.key];
        element('screenshot-canvas-stage').scrollBy(dx * 60, dy * 60);
        return;
      }
      if (arrows[event.key] && selected >= 0 && selectedRef) {
        // Arrows nudge 1 px; Shift nudges 10 px; Option resizes from the bottom-right corner by the same steps.
        event.preventDefault();
        const [dx, dy] = arrows[event.key], step = event.shiftKey ? 10 : 1, next = [...state.operations];
        next[selected] = event.altKey
          ? resizeObject(next, selected, 'br', dx * step, dy * step, state.bitmap.width, state.bitmap.height)
          : moveObject(next, selected, dx * step, dy * step, state.bitmap.width, state.bitmap.height);
        if (nudging && event.repeat) { state.operations = next; select(selected); return; }
        nudging = true;
        await commit(next, selected);
        return;
      }
      if (event.key === '+' || event.key === '=') { zoomBy(1.2); return; }
      if (event.key === '-') { zoomBy(1 / 1.2); return; }
      if (event.key === '0') { element('screenshot-fit-view')?.click(); return; }
      if (event.repeat) return;
      // R cycles the shapes (Square, Rounded, Circle, Line); the other letters select their tool.
      const letter = event.key.toLowerCase();
      const tool = letter === 'r' ? SHAPE_CYCLE[(SHAPE_CYCLE.indexOf(state.tool) + 1) % SHAPE_CYCLE.length] : shortcuts[letter];
      if (tool) { event.preventDefault(); officekitScreenshotSetTool(tool); select(-1); }
    });
    // Ends a held-arrow run: the exact render replaces the moved preview once.
    const endNudge = async () => {
      if (!nudging) return;
      nudging = false;
      await officekitRenderScreenshotPreview();
      refreshSelection();
    };
    document.addEventListener('keyup', async event => {
      if ((event.code === 'Space' || event.key === ' ') && officekitScreenshot.spaceRestore != null) endSpacePan();
      if (String(event.key).startsWith('Arrow')) await endNudge();
    });
    // A window that loses focus while Space is held must not leave the editor panning or a nudge run open.
    globalThis.addEventListener?.('blur', () => { endSpacePan(); void endNudge(); });
    // Overlays follow the canvas and the stage: a size change (zoom, sidebar, a new frame) repositions them. Layers, the
    // selection box and the text box live in the stage's scroll content, so a scroll moves them with the image and needs
    // no work (CR-19).
    const repositionAll = () => { repositionLayers(); updateZoomReadout(); textEditorLayout?.(); fitStrip(); placeOpenStripPopovers(); refreshSelection(); };
    const stage = element('screenshot-canvas-stage');
    if (typeof globalThis.ResizeObserver === 'function') {
      const observer = new globalThis.ResizeObserver(repositionAll);
      observer.observe(canvas);
      if (stage) observer.observe(stage);
      const bar = element('screenshot-options-bar');
      if (bar) observer.observe(bar);
    }
    refreshSelection();
  }

  Object.assign(root, { officekitBindScreenshotObjects: bindObjects, officekitRefreshScreenshotObjectSelection: refreshSelection,
    officekitSelectScreenshotObject: select,
    officekitScreenshotObjectBounds: objectBounds, officekitScreenshotEraserRemovals: eraserRemovals, officekitHitScreenshotObject: hitObject,
    officekitMoveScreenshotObject: moveObject, officekitResizeScreenshotObject: resizeObject, officekitScreenshotPathOperation: pathOperation,
    officekitScreenshotPresetWidth, officekitScreenshotTextPreset, officekitScreenshotBlockPreset,
    officekitScreenshotStampPreset, officekitScreenshotStampOperation: stampOperation,
    officekitScreenshotStrip: STRIP, officekitScreenshotStripControls: STRIP_CONTROLS, officekitScreenshotDefaults: DEFAULT_SETTINGS,
    officekitScreenshotToolStyle: inspectorStyle, officekitScreenshotFitText: fitText, officekitRenderScreenshotStrip: renderStrip,
    officekitScreenshotToolTitle: toolTitle, officekitScreenshotToolName: type => TOOL_NAMES[type] || 'Select', officekitScreenshotOpenTextEditor: openTextEditor, officekitRepositionScreenshotLayers: repositionLayers,
    officekitRenderScreenshotCrop: renderCropOverlay, officekitCancelScreenshotCrop: cancelCrop, officekitClearScreenshotCrop: clearPendingCrop,
    officekitApplyScreenshotCrop: applyCrop, officekitSetScreenshotPendingCrop: setPendingCrop, officekitScreenshotCurrentImage: currentImage,
    officekitApplyScreenshotCropRatio: applyCropRatio, officekitScreenshotPlaceMark: placeDefaultMark, officekitScreenshotCropRect: dragRect,
    officekitEndScreenshotSpacePan: endSpacePan, officekitScreenshotCropRatioValue: cropRatio,
    officekitShowScreenshotHint: showTransient, officekitScreenshotKeysTaken: keysTaken });
})();
