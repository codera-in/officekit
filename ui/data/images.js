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
    if (bytes < 1024) return `${bytes} B`;
    let value = bytes / 1024, unit = 0;
    while (value >= 1024 && unit < 3) { value /= 1024; unit += 1; }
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

  window.OfficeKitImages = Object.freeze({ formatOf, outFormat, startForFiles, startForPhoto, resizeNote, biggerNote, printSize, foundRows, removedLine, heldLine, STEP_UI, ENTRY, BATCH_TOOLS, PHOTO_NAME, MAX_LISTED, PAGE, NO_DESKTOP, NO_PHOTOS, TOO_MANY, MINE_KEY,
    bytesText, photos, stepDefaults, acceptPhotos, saveLine, exifDate, photoRows });
})();
