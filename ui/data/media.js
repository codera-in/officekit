// Media Toolkit (Phase D4): what the prototype's Prepare screen needs to run 1.0.190's media jobs. Pure and
// Node-testable. The operation rules themselves (defaults, labels, choices, bounds, tiles, verbs, failure reasons) are
// 1.0.190's, cut from assets/officekit-media.js into OfficeKitMediaCode at build time and passed in as `MC`.
(() => {
  const MAX_FILES = 30, LOGO_BYTES = 5 * 1048576, LINK_MAX = 2048;
  const KIND_LABEL = Object.freeze({ image: 'Images', video: 'Video', pdf: 'PDF', audio: 'Audio' });
  const KIND_ICON = Object.freeze({ image: 'img', video: 'video', pdf: 'pdf', audio: 'mic' });
  const NO_DESKTOP = 'Choose media from the OfficeKit desktop app to grant direct local access.';

  const kindOf = (MC, name) => MC.kinds.find(kind => MC.mediaTypeMatchesKind(kind, MC.mediaTypeForName(name))) || null;
  const operations = caps => (caps && Array.isArray(caps.media) ? caps.media.flatMap(m => m.operations || []) : []);
  const operation = (caps, id) => operations(caps).find(o => o.id === id) || null;
  const firstAvailable = (caps, kind) => ((caps && caps.media || []).find(m => m.id === kind) || { operations: [] }).operations.find(o => o.available) || null;

  // file-intake-capabilities.js loadMediaCatalog: one tool-choice row per available operation, by its group, with the
  // operation's formats as the extensions it takes (1.0.190's rule) and the service's input bound.
  function intakeRows(caps) {
    const rows = [], ops = {};
    for (const group of (caps && caps.media) || []) for (const op of group.operations || []) {
      if (op.available !== true || !Array.isArray(op.formats) || !op.formats.length) continue;
      rows.push([group.label, 1, MAX_FILES, op.formats.map(f => String(f).toLowerCase()), [['media_toolkit', op.label, `Open ${String(group.label).toLowerCase()} settings for this operation.`]]]);
      ops[`${group.label}|${op.label}`] = op.id;
    }
    return { rows, ops };
  }

  // runLabel: the task in words, "Make 6 files smaller". Kinds that each do something else share only "Prepare 3 files".
  function runLabel(MC, total, kinds, opIds) {
    if (!total) return 'Prepare';
    const tiles = [].concat(opIds).map(MC.tileForOperation), noun = MC.nounFor(kinds.length === 1 ? kinds[0] : null, total);
    const verbs = new Set(tiles.map(tile => (tile ? tile.verb : ''))), verb = verbs.size === 1 ? [...verbs][0] : '';
    return verb === 'Compress' ? `Make ${total} ${noun} smaller` : verb ? `${verb} ${total} ${noun}` : `Prepare ${total} ${noun}`;
  }
  function resultVerb(MC, opId, options) {
    if (!opId) return 'prepared';
    if (/convert$/.test(opId)) { const f = String((options && options.targetFormat) || '').toUpperCase(); return f ? `converted to ${f}` : 'converted'; }
    return MC.RESULT_VERBS[opId] || 'prepared';
  }
  // What the done card calls the batch: one kind names it, a mix says files.
  function resultNoun(MC, items, kindOfItem) {
    const made = new Set(items.map(kindOfItem));
    if (made.size === 1) { const k = [...made][0]; if (k) return [MC.nounFor(k, 1), MC.nounFor(k, 2)]; }
    return ['file', 'files'];
  }

  // assets/officekit-result-state.js size/saving/batchHeadline, unchanged.
  const plural = (count, singular, many = `${singular}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? singular : many}`;
  function size(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) return '';
    if (bytes < 1024) return `${bytes.toLocaleString('en-US')} ${bytes === 1 ? 'byte' : 'bytes'}`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
    return `${(bytes / 1073741824).toFixed(2)} GB`;
  }
  function saving(before, after) {
    if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after) || before <= 0 || after < 0) return '';
    const change = Math.round(Math.abs(1 - after / before) * 100);
    const direction = after === before || change === 0 ? 'about the same size' : after < before ? `${change}% smaller` : `${change}% larger`;
    return `${size(before)} → ${size(after)}, ${direction}.`;
  }
  // "Make smaller" could not: the service handed the original back (attributes.kept_original).
  const KEPT = 'kept', kept = item => Boolean(item.attributes && item.attributes.kept_original);
  function batchHeadline({ ok, total, noun, verb, many }) {
    const okCount = Math.max(0, Number(ok) || 0), totalCount = Math.max(okCount, Number(total) || 0), nouns = many || `${noun}s`;
    if (!okCount) return `No ${nouns} ${verb}`;
    if (verb === KEPT) return `${plural(okCount, noun, nouns)} already as small as ${okCount === 1 ? 'it gets' : 'they get'}`;
    if (okCount < totalCount) return `${okCount.toLocaleString('en-US')} of ${plural(totalCount, noun, nouns)} ${verb}`;
    return `${plural(okCount, noun, nouns)} ${verb}`;
  }

  // renderOperations' help line and fidelity warning, word for word.
  function helpFor(opId) {
    if (opId === 'image-optimize') return 'Hidden details such as the camera and the place are removed unless you keep them.';
    if (opId === 'pdf-crop') return 'Pages are centered to the selected aspect and content outside the new page boundary is hidden. The original remains unchanged.';
    if (/-crop$/.test(opId || '')) return 'Crop coordinates are in pixels; the rectangle must fit inside each selected file.';
    return '';
  }
  function warningFor(opId) {
    if (['pdf-visual-optimize', 'pdf-fit-size'].includes(opId)) return { strong: true, text: 'This turns every page into a picture. Text can no longer be selected, and links, forms and signatures stop working. Check the new copy before you share it. Your original is unchanged.' };
    if (opId === 'pdf-crop') return { strong: false, text: 'This changes each page boundary to the selected size and hides content outside it. Check every page before sharing. Your original is unchanged.' };
    return null;
  }

  // One settings field: what the form shows (targetBytes in MB, as Finder counts them) and what the job gets back.
  const toField = (key, value) => (key === 'targetBytes' ? value / 1e6 : value);
  const fromField = (key, raw, template) => {
    if (typeof template === 'boolean') return !!raw;
    if (typeof template === 'number') { const n = raw === '' || raw === null ? NaN : Number(raw); return key === 'targetBytes' ? Math.max(1, Math.round(n * 1e6)) : n; }
    return String(raw);
  };
  // The form's checks (1.0.190 used the inputs' own min/max/step and its quality-order rule). '' when the settings are fine.
  function problem(MC, opId, options) {
    for (const [key, value] of Object.entries(options || {})) {
      const label = MC.settingLabels[key] || key, bounds = MC.boundsFor(key, opId);
      if (key === 'text' && (String(value).trim().length < 1 || String(value).length > 256)) return 'Enter watermark text of 1 to 256 characters.';
      if (typeof value !== 'number' || !bounds) continue;
      const shown = toField(key, value);
      if (!Number.isFinite(value) || (key === 'targetBytes' ? value < 1 || shown > bounds[1] : value < bounds[0] || value > bounds[1])) return `${label} must be between ${key === 'targetBytes' ? '1 byte' : bounds[0]} and ${bounds[1]}.`;
      if (bounds[2] === 1 && !Number.isInteger(value)) return `${label} must be a whole number.`;
    }
    if (options && Number.isFinite(options.minQuality) && Number.isFinite(options.maxQuality) && options.minQuality > options.maxQuality) return 'Minimum quality cannot exceed maximum quality.';
    return '';
  }

  // renderResults' detail for a ready file: sizes, the change, a size or loudness target, and the PDF/codec notes.
  function detailLine(item) {
    const a = item.attributes || {}, has = Number.isSafeInteger(item.inputBytes);
    if (kept(item)) return `${size(item.outputBytes)} · already as small as it gets${has && item.outputBytes < item.inputBytes ? ', hidden details removed' : ''}`;
    const delta = has && item.inputBytes > 0 ? item.outputBytes === item.inputBytes ? ' · same size' : ` · ${Math.round(Math.abs(1 - item.outputBytes / item.inputBytes) * 100)}% ${item.outputBytes < item.inputBytes ? 'smaller' : 'larger'}` : '';
    const comparison = has ? `${size(item.inputBytes)} → ${size(item.outputBytes)}${delta}` : size(item.outputBytes);
    const target = Number.isFinite(a.output_lufs)
      ? ` · ${a.output_lufs.toFixed(1)} LUFS · ${a.target_met ? 'loudness target met' : 'loudness target not met'}${Number.isFinite(a.true_peak_dbfs) ? ` · ${a.true_peak_dbfs.toFixed(2)} dBTP` : Number.isFinite(a.sample_peak_dbfs) ? ` · ${a.sample_peak_dbfs.toFixed(2)} dBFS sample peak` : ''}`
      : a.target_met === false ? ` · target not met (${size(item.outputBytes)} / ${size(a.target_bytes)})` : a.target_met === true ? ' · size target met' : '';
    const fidelity = a.visual_only ? ' · pages are pictures now; text can’t be selected' : '';
    const codec = a.codec === 'hevc' ? ' · HEVC video · MOV' : a.codec === 'av1' ? ' · AV1 video · MP4' : '';
    return `${comparison}${target}${fidelity}${codec}`;
  }
  const failure = (MC, item) => MC.FAILURE_REASONS[item.errorCode] || MC.FAILURE_REASONS[item.state] || MC.FAILURE_REASONS.operation_failed;

  // previewImport's checks before the service is asked (the service checks again).
  function linkProblem(url) {
    const u = String(url || '').trim();
    if (!u) return 'Enter a public HTTPS media link.';
    if (u.length > LINK_MAX) return 'Enter an HTTPS media URL up to 2048 characters.';
    return '';
  }
  const linkKind = type => (/^image\//.test(type) ? 'image' : type === 'application/pdf' ? 'pdf' : /^audio\//.test(type) ? 'audio' : /^video\//.test(type) ? 'video' : null);
  const logoProblem = file => (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size < 1 || file.size > LOGO_BYTES ? 'Choose a PNG, JPEG or WebP logo up to 5 MB.' : '');

  window.OfficeKitMedia = Object.freeze({
    MAX_FILES, KIND_LABEL, KIND_ICON, NO_DESKTOP, kindOf, operations, operation, firstAvailable, intakeRows, runLabel, resultVerb, resultNoun,
    size, saving, KEPT, kept, batchHeadline, helpFor, warningFor, toField, fromField, problem, detailLine, failure, linkProblem, linkKind, logoProblem,
  });
})();
