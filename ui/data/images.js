// Images (Phase D4): what the prototype's image screens need to show 1.0.190's own flows. Pure and Node-testable; the
// steps, presets, bounds and copy come from 1.0.190 (assets/officekit-image-batch.js, officekit-file-tools.js) and
// tests/app-images.test.mjs checks them against those files.
(() => {
  // The prototype's title and icon for each of 1.0.190's step types, in 1.0.190's "+ Add a step" order.
  const STEP_UI = Object.freeze({
    resize: ['Resize', 'sliders'], format: ['Format', 'img'], compress: ['Compress', 'zip'], strip: ['Remove location & camera info', 'shield'],
    rotate_flip: ['Rotate & flip', 'rename'], grayscale: ['Black & white', 'eye'], adjust: ['Brightness & color', 'palette'],
    border: ['Border & corners', 'window'], density: ['Print size', 'ruler'],
  });
  // Old tool names open Resize, convert & compress on their one step (1.0.190 routes, legacy/index.html 15421–15437).
  const ENTRY = Object.freeze({ image_converter: 'convert', image_resize: 'resize', image_compress: 'compress', image_rotate_flip: 'rotate',
    image_grayscale: 'grayscale', image_adjust: 'adjust', image_border: 'border', image_dpi: 'dpi', image_exif_strip: 'strip' });
  const BATCH_TOOLS = Object.freeze(['image_batch', ...Object.keys(ENTRY)]);
  const PHOTO_NAME = /\.(jpe?g|png|webp|bmp|tiff?|gif|heic|heif)$/i;
  const MAX_LISTED = 500, PAGE = 200;
  const NO_DESKTOP = 'Choosing photos requires the OfficeKit desktop app. No files have been copied.';
  const NO_PHOTOS = 'No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files.';
  const TOO_MANY = `That is more than ${MAX_LISTED} photos. Choose a smaller batch.`;
  const MINE_KEY = 'officekit.image-batch.my-settings';

  // assets/officekit-image-batch.js bytesText, unchanged.
  const bytesText = bytes => {
    if (!Number.isFinite(bytes)) return '—';
    if (bytes < 1000) return `${bytes} B`;
    let value = bytes / 1000, unit = 0;
    while (value >= 1000 && unit < 3) { value /= 1000; unit += 1; }
    return `${value >= 100 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${['KB', 'MB', 'GB', 'TB'][unit]}`;
  };
  const photos = n => `${n.toLocaleString('en-US')} ${n === 1 ? 'photo' : 'photos'}`;

  // The default of each step type is its entry step (1.0.190's DEFAULTS equal its ENTRY_STEPS, type by type).
  const stepDefaults = entrySteps => Object.fromEntries(Object.values(entrySteps).map(steps => [steps[0].type, steps[0]]));

  // A page of a selection's manifest, filtered to photos and bounded as 1.0.190 accept() did. {files} or {error}.
  function acceptPhotos(listed) {
    const files = listed.filter(file => file && typeof file.name === 'string' && PHOTO_NAME.test(file.name));
    if (!files.length) return { error: NO_PHOTOS };
    if (files.length > MAX_LISTED) return { error: TOO_MANY };
    return { files: [...files].sort((a, b) => a.name.localeCompare(b.name)) };
  }

  // The line after a save (1.0.190 save_), and whether it is a warning (some photos were skipped).
  function saveLine(report) {
    const skipped = Array.isArray(report.skipped) ? report.skipped : [];
    const tail = skipped.length ? ` ${photos(skipped.length)} couldn’t be processed: ${skipped.slice(0, 3).map(item => `${item.name} (${item.reason})`).join('; ')}${skipped.length > 3 ? '…' : ''}` : '';
    return { text: `Saved ${photos(report.count)} · ${bytesText(report.total_in_bytes)} → ${bytesText(report.size_bytes)} in “${report.displayName}”. Originals unchanged.${tail}`, bad: skipped.length > 0 };
  }

  // File inspector › Photo card (assets/officekit-file-tools.js photoCard): the rows it shows for a photo-details report.
  // assets/officekit-file-tools.js exifDate, unchanged.
  const exifDate = text => {
    const match = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2})/.exec(text || '');
    if (!match) return text || '';
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
    return date.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };
  function photoRows(photo) {
    const rows = [];
    if (photo.taken) rows.push(['Taken', exifDate(photo.taken)]);
    if (photo.camera) rows.push(['Camera', photo.camera]);
    rows.push(['Size', `${photo.width} × ${photo.height}${photo.dpi ? ` · ${photo.dpi} DPI` : ''}`]);
    return rows;
  }

  /* ── what a photo's copy will be, said before it is made ── */
  const NAMED = { JPG: 'JPG', JPEG: 'JPG', HEIC: 'HEIC', HEIF: 'HEIC', TIF: 'TIFF', WEBP: 'WebP' };
  const formatOf = name => { const e = (/\.([^.]+)$/.exec(name || '') || ['', ''])[1].toUpperCase(); return NAMED[e] || e; };
  const step = (steps, type) => steps.find(s => s.type === type);
  function outFormat(name, steps) {
    const chosen = step(steps, 'format'), from = formatOf(name);
    return chosen ? { jpeg: 'JPG', png: 'PNG', webp: 'WebP' }[chosen.format] : from === 'HEIC' ? 'JPG' : from;
  }
  // The converter starts on a format the photos are not in already. null: the steps can stay.
  function startForFiles(id, steps, files) {
    if (id !== 'image_converter' || !step(steps, 'format')) return null;
    const jpegs = files.length > 0 && files.every(f => formatOf(f.name) === 'JPG');
    return jpegs ? steps.map(s => (s.type === 'format' ? { ...s, format: 'png' } : s)) : null;
  }
  // Resize and Border start on numbers that show on this photo: a size below its own, a corner it can be seen in.
  const EDGES = [800, 1080, 1280, 1600, 1920, 2560, 3840];
  function startForPhoto(id, steps, photo, name) {
    const longest = Math.max(photo.width, photo.height);
    if (id === 'image_resize') {
      const s = step(steps, 'resize'); if (!s || longest > s.max_edge) return null;
      const edge = EDGES.filter(x => x < longest).pop() || Math.round(longest / 2);
      return edge < 16 ? null : steps.map(x => (x === s ? { ...s, max_edge: edge } : x));
    }
    if (id === 'image_border') {
      const s = step(steps, 'border'); if (!s || s.corner_radius) return null;
      const next = steps.map(x => (x === s ? { ...s, width: Math.min(2000, Math.max(2, Math.round(longest * 0.03))), corner_radius: Math.max(4, Math.round(longest * 0.06)) } : x));
      // A JPG has no see-through corners, so a rounded one would not show.
      return outFormat(name, steps) === 'JPG' && !step(steps, 'format') ? [...next, { type: 'format', format: 'png' }] : next;
    }
    return null;
  }
  function resizeNote(steps, photo) {
    const s = step(steps, 'resize'), longest = Math.max(photo.width, photo.height);
    if (!s || longest > s.max_edge) return '';
    return longest === s.max_edge ? `Already ${s.max_edge} px, nothing to resize` : `Already smaller than ${s.max_edge} px, nothing to resize`;
  }
  // Why a copy takes more room than its original; '' when it does not.
  function biggerNote(name, steps, before, after) {
    if (!(after > before * 1.05)) return '';
    const from = formatOf(name), to = outFormat(name, steps);
    if (from !== to) return to === 'PNG' ? `Bigger than the ${from}: PNG keeps every dot exactly. It suits drawings and screenshots; for photos JPG is much smaller.`
      : `Bigger than the ${from}: ${to} needs more room for the same picture.`;
    return step(steps, 'border') ? 'Bigger than before: the border adds to the picture.' : 'A little bigger than before: the changed picture had to be saved again.';
  }
  const printSize = (photo, dpi) => { const cm = px => (px / dpi * 2.54).toFixed(px / dpi * 2.54 < 10 ? 1 : 0).replace(/\.0$/, ''); return `${cm(photo.width)} × ${cm(photo.height)} cm`; };

  // What Remove location & camera info finds in one photo: a word for each kind, its value where that is safe to show.
  const DETAILS = { location: 'Location', date: 'Date taken', camera: 'Camera', author: 'Names and notes', edits: 'Editing history' };
  function foundRows(details) {
    const left = new Set((details.left || []).map(d => d.kind));
    return (details.found || []).map(d => ({ label: DETAILS[d.kind] || d.kind, gone: !left.has(d.kind),
      text: d.kind === 'location' ? 'Where it was taken' : d.kind === 'date' ? exifDate(d.text) : d.text || 'From a photo app' }));
  }
  // The whole batch after a save: how many copies lost something. '' when nothing was to be removed by these steps.
  function removedLine(report) {
    const files = (report && report.files || []).filter(f => Array.isArray(f.removed)); if (!files.length) return '';
    const had = files.filter(f => f.removed.length).length, rest = files.length - had;
    if (!had) return files.length === 1 ? '' : 'None of these photos had location or camera details.';
    return rest ? `Details removed from ${had} of ${files.length} photos. The other ${rest === 1 ? 'one' : rest} had none.` : files.length === 1 ? '' : `Details removed from all ${files.length} photos.`;
  }
  // The same before a save, from the estimate's count; '' for one photo (its own card says it) or when nothing was counted.
  function heldLine(estimate) {
    const { photo_count: n, with_details: held } = estimate || {}; if (typeof held !== 'number' || !(n > 1)) return '';
    if (!held) return `None of these ${n} photos holds location or camera details, so there is nothing to remove.`;
    return `${held === n ? 'All' : `${held} of`} ${n} photos ${held === 1 ? 'holds' : 'hold'} location or camera details.`;
  }

  /* ── Convert a picture, laid out for one SVG (owner approval 2026-12-25, mock images-convert-svg) ──
     1.0.190 drew the SVG in the web view and sent the PNG to /api/convert/image (legacy/index.html officekitRasterizeSvg,
     which the build carries over whole). These are its seven outputs, its limits and its three refusals in plain words. */
  const SVG_NAME = /\.svg$/i;
  const SVG_FORMATS = Object.freeze([['jpg', 'JPEG'], ['png', 'PNG'], ['webp', 'WebP'], ['bmp', 'BMP'], ['ico', 'ICO'], ['tiff', 'TIFF'], ['pdf', 'PDF']]);
  const SVG_DEFAULT = 'png';
  const SVG_LEDE = 'Save an SVG drawing as a picture or a PDF. The SVG file is never changed.';
  // 1.0.190's bounds: the file, each side of the picture drawn from it, and the picture as a whole.
  const SVG_LIMITS = Object.freeze({ bytes: 10 * 1024 * 1024, edge: 8192, pixels: 40000000 });
  // Added to 1.0.190: how many shapes the drawing comes to once every <use>, pattern, mask and clip is followed.
  const SVG_MAX_DRAWN = 200000;
  const SVG_INVALID = 'This SVG file is invalid or could not be read.';
  const svgOnly = files => Array.isArray(files) && files.length === 1 && !!files[0] && typeof files[0].name === 'string' && SVG_NAME.test(files[0].name);
  const svgLabel = format => (SVG_FORMATS.find(f => f[0] === format) || SVG_FORMATS.find(f => f[0] === SVG_DEFAULT))[1];
  // JPEG and BMP have no see-through pixels: the engine fills them with white (1.0.190 showed its notice for the same two).
  const svgWhiteNote = format => (format === 'jpg' || format === 'bmp'
    ? `A ${svgLabel(format)} can’t have see-through areas, so they are filled with white. Save as PNG or WebP to keep them clear.` : '');
  const svgOutName = (name, format) => `${String(name || '').replace(/\.[^.]+$/, '') || 'image'}.${SVG_FORMATS.some(f => f[0] === format) ? format : SVG_DEFAULT}`;
  // What 1.0.190's rasteriser refuses, in the approved words: {toast, line}. null: the file was not refused.
  function svgRefusal(message, name) {
    const text = String(message || '');
    if (/must be smaller than 10 MiB/.test(text)) return { toast: 'SVG files must be smaller than 10 MB.', line: 'SVG files must be smaller than 10 MB. Choose another file.' };
    if (/dimensions must be available/.test(text)) return { toast: 'This SVG has no size, or is larger than 40 megapixels.', line: 'This SVG has no size, or is larger than 40 megapixels. Choose another file.' };
    if (text === SVG_INVALID) return { toast: 'This SVG file could not be read.', line: `${name || 'This file'} could not be read as an SVG. Choose another file.` };
    return null;
  }
  // The width and height a PNG says it has (its IHDR), from its first 24 bytes. null when it is not a PNG.
  function pngSize(bytes) {
    const sign = [137, 80, 78, 71, 13, 10, 26, 10];
    if (!bytes || bytes.length < 24 || sign.some((b, i) => bytes[i] !== b)) return null;
    const at = i => ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
    return [at(16), at(20)];
  }
  // A second pass over the tree 1.0.190's allow-list leaves, run just before it is drawn. It only ever removes:
  // comments and processing instructions; any value that could name something outside the file however it is spelled
  // (a CSS escape, a function that loads, a scheme); and it refuses a drawing that repeats itself without end.
  const SVG_LOCAL = /^url\(\s*#([A-Za-z_][\w:.-]*)\s*\)$/i;
  const SVG_UNSAFE_VALUE = /\\|@import|(?:url|image-set|image|src|cross-fade|element|expression|attr)\s*\(|^\s*\/\/|\b(?:javascript|vbscript|data|https?|wss?|file|ftp|blob|asset|ipc)\s*:/i;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svgHarden(root) {
    const refuse = () => { throw new Error(SVG_INVALID); };
    try {
      const all = [root, ...root.querySelectorAll('*')].filter(el => {
        if (el === root || !el.namespaceURI || el.namespaceURI === SVG_NS) return true;
        el.remove(); return false; // an element of another vocabulary (HTML, MathML) is not a drawing element
      });
      const byId = new Map();
      for (const el of all) {
        for (const node of [...el.childNodes]) if (node.nodeType !== 1 && node.nodeType !== 3) node.remove();
        for (const a of [...el.attributes]) {
          const value = String(a.value).trim();
          if (a.name === 'xmlns' ? value !== SVG_NS : (!SVG_LOCAL.test(value) && SVG_UNSAFE_VALUE.test(value))) el.removeAttribute(a.name);
        }
        const id = el.getAttribute('id'); if (id && !byId.has(id)) byId.set(id, el);
      }
      // What the drawing comes to: each element once, plus whatever it points at, as often as it is pointed at.
      const cost = new Map(), open = new Set();
      const weigh = el => {
        if (cost.has(el)) return cost.get(el);
        if (open.has(el)) return 0; // a loop draws nothing
        open.add(el);
        let n = 1;
        for (const child of el.children) { n += weigh(child); if (n > SVG_MAX_DRAWN) break; }
        for (const a of el.attributes) {
          const value = String(a.value).trim(), paint = SVG_LOCAL.exec(value);
          const target = paint ? byId.get(paint[1]) : (a.name === 'href' && value[0] === '#' ? byId.get(value.slice(1)) : null);
          if (target) n += weigh(target);
        }
        open.delete(el);
        n = Math.min(n, SVG_MAX_DRAWN + 1); cost.set(el, n); return n;
      };
      if (weigh(root) > SVG_MAX_DRAWN) refuse();
    } catch (_) { refuse(); }
    return root;
  }

  window.OfficeKitImages = Object.freeze({ SVG_NAME, SVG_FORMATS, SVG_DEFAULT, SVG_LEDE, SVG_LIMITS, SVG_MAX_DRAWN, SVG_INVALID, svgOnly, svgLabel, svgWhiteNote, svgOutName, svgRefusal, pngSize, svgHarden,
    formatOf, outFormat, startForFiles, startForPhoto, resizeNote, biggerNote, printSize, foundRows, removedLine, heldLine, STEP_UI, ENTRY, BATCH_TOOLS, PHOTO_NAME, MAX_LISTED, PAGE, NO_DESKTOP, NO_PHOTOS, TOO_MANY, MINE_KEY,
    bytesText, photos, stepDefaults, acceptPhotos, saveLine, exifDate, photoRows });
})();
