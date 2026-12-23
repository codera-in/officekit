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

  window.OfficeKitImages = Object.freeze({ STEP_UI, ENTRY, BATCH_TOOLS, PHOTO_NAME, MAX_LISTED, PAGE, NO_DESKTOP, NO_PHOTOS, TOO_MANY, MINE_KEY,
    bytesText, photos, stepDefaults, acceptPhotos, saveLine, exifDate, photoRows });
})();
