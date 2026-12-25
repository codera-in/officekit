// The PDF tools' pure half (Phase D3): which 1.0.190 task or slice operation a tool runs, the prototype's field values
// as the 1.0.190 options, 1.0.190's selection rules and messages for the core tasks (legacy/index.html
// acceptPdfSelection), output names (runPdfWorkbenchTask) and the done card's copy (pdfDoneSpec). No DOM, no network;
// passwords pass through options and are never kept here.
(function (window) {
  'use strict';
  const MiB = 1024 * 1024;
  // Tool → slice operation (assets/officekit-slice-pdf-tools.js OPERATIONS) or core task (officekitRunPdfTask & co).
  const SLICE = Object.freeze({
    pdf_rotate_pages: 'rotate', pdf_from_images: 'images-to-pdf', pdf_metadata_view: 'metadata-view', pdf_inspect: 'metadata-view',
    pdf_watermark: 'watermark', pdf_page_numbers: 'page-numbers', pdf_resize_pages: 'resize-pages', pdf_grayscale: 'grayscale',
    pdf_flatten: 'flatten', pdf_n_up: 'n-up', pdf_booklet: 'booklet', pdf_crop_margins: 'crop-margins', pdf_interleave: 'interleave',
    pdf_header_footer: 'header-footer', pdf_date_stamp: 'header-footer', pdf_bates: 'bates', pdf_compare: 'compare', pdf_from_documents: 'documents',
  });
  const CORE = Object.freeze({
    pdf_merge: 'merge', pdf_split: 'split', pdf_odd_even_pages: 'split', pdf_even_pages: 'split', pdf_compress: 'compress',
    pdf_to_images: 'images', pdf_metadata_strip: 'metadata', pdf_unlock: 'unlock', pdf_protect: 'protect', pdf_restrict_permissions: 'protect',
    pdf_text_extract: 'text', pdf_table_extractor: 'tables', pdf_delete_pages: 'delete-pages', pdf_delete_blank_pages: 'delete-pages',
    pdf_reorder_pages: 'reorder-pages', pdf_reverse_pages: 'reorder-pages',
  });
  const isTool = id => Object.hasOwn(SLICE, id) || Object.hasOwn(CORE, id);
  const kindOf = id => (Object.hasOwn(SLICE, id) ? 'slice' : Object.hasOwn(CORE, id) ? 'core' : '');

  // A label the slice does not know passes through unchanged, so the slice's own check refuses it with its message.
  const pick = (map, label) => (Object.hasOwn(map, label) ? map[label] : label);
  const num = v => (v === '' || v === null || v === undefined ? NaN : Number(v));
  const str = v => (v === null || v === undefined ? '' : String(v));
  const POSITION = { 'Bottom center': 'bottom-center', 'Bottom right': 'bottom-right', 'Bottom left': 'bottom-left', 'Top center': 'top-center', 'Top right': 'top-right', 'Top left': 'top-left' };
  const WATERMARK_POSITION = { Center: 'center', Tile: 'tile', 'Top left': 'top-left', 'Top center': 'top-center', 'Top right': 'top-right', 'Bottom left': 'bottom-left', 'Bottom center': 'bottom-center', 'Bottom right': 'bottom-right' };
  const BATES_POSITION = { 'Bottom right': 'bottom_right', 'Bottom centre': 'bottom_centre', 'Bottom left': 'bottom_left', 'Top right': 'top_right', 'Top centre': 'top_centre', 'Top left': 'top_left' };
  const DATE_FORMAT = { '8 Dec 2026': 'd_mon_yyyy', '2026-12-08': 'iso', '08/12/2026': 'dd_mm_yyyy', '12/08/2026': 'mm_dd_yyyy' };

  // The slice state for an operation from the prototype's field values (the slice validates and builds the request).
  function sliceOptions(id, v) {
    switch (SLICE[id]) {
      case 'rotate': return { angle: pick({ '90° right': 90, '180°': 180, '90° left': 270 }, v.angle), pageRanges: str(v.pages) };
      case 'images-to-pdf': return {
        pageSize: pick({ A4: 'a4', Letter: 'letter', Legal: 'legal', 'Same as image': 'image' }, v.pageSize),
        orientation: pick({ 'Match each image': 'auto', Portrait: 'portrait', Landscape: 'landscape' }, v.orientation),
        fit: pick({ 'Fit inside margins': 'contain', 'Fill page (crop)': 'cover', 'Actual size (image DPI)': 'actual' }, v.fit),
        marginMm: num(v.margin),
      };
      case 'metadata-view': return {};
      case 'watermark': return {
        kind: v.kind === 'Image' ? 'image' : 'text', text: str(v.text), position: pick(WATERMARK_POSITION, v.position),
        opacity: num(v.opacity), fontSize: num(v.fontSize), angle: num(v.angle), color: str(v.color), pageRanges: str(v.pages),
      };
      case 'page-numbers': return {
        format: pick({ '1, 2, 3': 'number', 'Page 1': 'page', 'Page 1 of N': 'page-of-total', 'i, ii, iii': 'roman-lower', 'I, II, III': 'roman-upper', 'Custom…': 'custom' }, v.format),
        template: str(v.template), start: num(v.start), position: pick(POSITION, v.position), pageRanges: str(v.pages),
        marginMm: num(v.margin), fontSize: num(v.fontSize), countSkipped: !!v.countSkipped,
      };
      case 'resize-pages': return {
        preset: pick({ 'A4 (210 × 297 mm)': 'a4', A5: 'a5', Letter: 'letter', Legal: 'legal', Tabloid: 'tabloid', Custom: 'custom' }, v.preset),
        orientation: pick({ 'Keep each page’s': 'keep', Portrait: 'portrait', Landscape: 'landscape' }, v.orientation),
        mode: pick({ 'Scale to fit': 'scale', 'Change canvas only': 'canvas' }, v.mode), width: str(v.width).trim(), height: str(v.height).trim(),
        unit: str(v.unit), anchor: str(v.anchor).replace(' ', '-'), pageRanges: str(v.pages),
      };
      case 'grayscale': return {
        method: pick({ 'Keep text and vectors (recommended)': 'vector', 'Rasterize pages': 'raster' }, v.method), dpi: pick({ '150 DPI': 150, '300 DPI': 300 }, v.dpi),
      };
      case 'flatten': return { scope: pick({ 'Forms and annotations': 'all', 'Forms only': 'forms', 'Annotations only': 'annotations' }, v.scope) };
      case 'n-up': return {
        perSheet: num(v.perSheet), order: pick({ 'Across, then down': 'across', 'Down, then across': 'down' }, v.order),
        sheet: pick({ A4: 'a4', Letter: 'letter', 'Same as the first page': 'source' }, v.sheet),
        orientation: pick({ Automatic: 'auto', Portrait: 'portrait', Landscape: 'landscape' }, v.orientation),
        gapMm: num(v.gap), borders: !!v.borders, pageRanges: str(v.pages),
      };
      case 'booklet': return {
        binding: pick({ Left: 'left', Right: 'right' }, v.binding), sheet: pick({ 'A4 landscape': 'a4', 'Letter landscape': 'letter' }, v.sheet),
        printing: pick({ 'Double-sided printer': 'duplex', 'Fronts, then backs (two PDFs in a ZIP)': 'fronts_then_backs' }, v.printing),
      };
      case 'crop-margins': return {
        mode: pick({ 'Detect white space': 'detect', 'Fixed margins': 'fixed' }, v.mode), keepMarginMm: num(v.keep), uniform: !!v.uniform,
        top: num(v.top), right: num(v.right), bottom: num(v.bottom), left: num(v.left), pageRanges: str(v.pages),
      };
      case 'interleave': return {
        reverseB: v.orderB === 'Reversed (scanned back to front)', uneven: pick({ 'Add the rest at the end': 'append', 'Stop at the shorter file': 'stop' }, v.uneven),
      };
      case 'header-footer': return {
        band: v.band === 'Header' ? 'header' : 'footer',
        header: { left: str(v.hLeft), centre: str(v.hCentre), right: str(v.hRight) }, footer: { left: str(v.fLeft), centre: str(v.fCentre), right: str(v.fRight) },
        dateFormat: pick(DATE_FORMAT, v.dateFormat), fontSize: num(v.fontSize), color: str(v.color), marginMm: num(v.margin),
        range: pick({ 'All pages': 'all', 'All pages, skip page 1': 'skip-first', 'Custom…': 'custom' }, v.range), pageRanges: str(v.pages),
      };
      case 'bates': return {
        prefix: str(v.prefix), suffix: str(v.suffix), start: num(v.start), digits: num(v.digits), position: pick(BATES_POSITION, v.position),
        fontSize: num(v.fontSize), marginMm: num(v.margin),
      };
      case 'compare': return { whitespace: pick({ 'Compare spaces exactly': 'exact', 'Ignore spaces': 'ignore' }, v.whitespace) };
      case 'documents': return {
        text: str(v.text), sourceFormat: pick({ Markdown: 'markdown', 'Plain text': 'text', HTML: 'html' }, v.sourceFormat),
        page: pick({ A4: 'a4', Letter: 'letter' }, v.page), marginMm: num(v.margin), fontSize: num(v.fontSize), pageNumbers: !!v.pageNumbers, toc: !!v.toc,
      };
      default: throw new Error('This is an unsupported PDF task.');
    }
  }

  // Protect's mode and passwords from either spec shape (pdf_protect; pdf_restrict_permissions names them differently).
  function protectValues(v) {
    const label = v.mode ?? v.protection;
    const mode = pick({ 'Password to open': 'open', 'Restrict only': 'restrict', Both: 'both' }, label);
    const flag = (a, b) => !!(v[a] ?? v[b]);
    return {
      mode,
      password: str(mode === 'both' ? (v.passwordBoth ?? v.password) : v.password),
      confirm: str(mode === 'both' ? (v.confirmBoth ?? v.confirm) : v.confirm),
      ownerPassword: str(mode === 'both' ? (v.ownerBoth ?? v.owner) : v.owner),
      ownerConfirm: str(mode === 'both' ? (v.ownerConfirmBoth ?? v.ownerConfirm ?? v.owner_confirm) : (v.ownerConfirm ?? v.owner_confirm)),
      permissions: [['print', 'allowPrint', 'allow_print'], ['copy', 'allowCopy', 'allow_copy'], ['edit', 'allowEdit', 'allow_edit'], ['annotate', 'allowAnnotate', 'allow_annotate']]
        .filter(([, a, b]) => flag(a, b)).map(([name]) => name),
    };
  }

  // The confirm checks 1.0.190 ran before Protect (updatePdfProtectPasswordState); '' when the run may go.
  function protectProblem(v) {
    const p = protectValues(v);
    if (p.mode !== 'restrict') {
      if (!p.password) return p.confirm ? 'Enter a new password above to match this confirmation.' : 'Enter and confirm a password for the protected PDF copy.';
      if (!p.confirm) return 'Enter the password again to confirm.';
      if (p.confirm !== p.password) return 'Passwords do not match.';
    }
    if (p.mode !== 'open') {
      if (!p.ownerPassword) return 'Enter an owner password.';
      if (p.ownerConfirm !== p.ownerPassword) return 'Owner passwords do not match.';
      if (p.mode === 'both' && p.ownerPassword === p.password) return 'Use a different owner password from the password to open.';
    }
    return '';
  }

  // A PDF password holds 127 bytes at most once normalized (1.0.190 officekitPdfPasswordValidationMessage; the client
  // refuses a longer one before any request). The words are 1.0.190's Unlock line with the size of this one, which its
  // Protect counter gave; '' when the password fits.
  function passwordTooLong(value) {
    const text = str(value), size = t => new TextEncoder().encode(t).length;
    const n = Math.max(Array.from(text).length, size(text), size(text.normalize('NFKC')));
    return n > 127 ? `That password is too long for a PDF (127 bytes at most; this one is ${n}).` : '';
  }

  // The Protect boxes to mark invalid, by field id, for the mode on screen (1.0.190 updatePdfProtectPasswordState: the
  // password when it is too long, its confirmation whenever the pair has something to fix). Ids only, never a value.
  function protectInvalid(v) {
    const mode = protectValues(v).mode, both = mode === 'both', out = [];
    const pair = (pw, cf) => {
      const a = str(v[pw]), b = str(v[cf]), long = !!passwordTooLong(a);
      if (long) out.push(pw);
      if (long || (a && b && a !== b) || (a && !b) || (b && !a)) out.push(cf);
    };
    if (mode !== 'restrict') pair(both ? 'passwordBoth' : 'password', both ? 'confirmBoth' : 'confirm');
    if (mode !== 'open') pair(both ? 'ownerBoth' : 'owner', both ? 'ownerConfirmBoth' : 'ownerConfirm');
    return out;
  }

  // The core task and its officekitRunPdfTask / officekitExtractPdfText options. extra: { groups: [{name, pageRanges}],
  // pageCount, deleted: [pages], order: [pages] } from the page itself.
  function coreRequest(id, v, extra = {}) {
    const task = CORE[id];
    switch (task) {
      case 'merge': case 'metadata': return { task, options: {} };
      case 'split': {
        const parity = pick({ 'Odd pages': 'odd', 'Even pages': 'even' }, v.parity);
        if (parity === 'odd' || parity === 'even') return { task: 'split', options: { parity, pageRanges: '' } };
        return { task: 'split-groups', options: { groups: (extra.groups || []).map(g => ({ name: str(g.name), page_ranges: str(g.pageRanges) })) } };
      }
      case 'compress': return { task, options: { preset: pick({ Fast: 'fast', Balanced: 'balanced', Maximum: 'maximum' }, v.preset) } };
      case 'images': return { task, options: { targetFormat: pick({ PNG: 'png', JPEG: 'jpeg' }, v.format), dpi: parseInt(str(v.dpi), 10), quality: num(v.quality) } };
      case 'unlock': return { task, options: { password: str(v.password) } };
      case 'protect': {
        const p = protectValues(v), options = { mode: p.mode, password: p.mode === 'restrict' ? '' : p.password };
        if (p.mode !== 'open') Object.assign(options, { ownerPassword: p.ownerPassword, permissions: p.permissions });
        return { task, options };
      }
      case 'text': return { task, options: { pageRanges: str(v.pages), format: /Markdown/.test(str(v.format)) ? 'md' : 'txt' } };
      case 'tables': return { task, options: {} };
      case 'delete-pages': return { task, options: { pageCount: extra.pageCount, pageRanges: compactPages([...(extra.deleted || [])].sort((a, b) => a - b)) } };
      case 'reorder-pages': return { task, options: { pageCount: extra.pageCount, pageOrder: [...(extra.order || [])] } };
      default: throw new Error('This is an unsupported PDF task.');
    }
  }

  // legacy compactPdfPageNumbers: 1,2,3,5 → "1-3,5".
  function compactPages(pages) {
    const groups = [];
    for (const page of pages) {
      const last = groups[groups.length - 1];
      if (last && page === last.end + 1) last.end = page; else groups.push({ start: page, end: page });
    }
    return groups.map(({ start, end }) => (start === end ? String(start) : `${start}-${end}`)).join(',');
  }

  // 1.0.190 acceptPdfSelection for the core tasks: { files } or { error } with its copy. Merge adds up to 20; the rest replace.
  function acceptCore(id, current, incoming) {
    const list = Array.from(incoming || []);
    if (!list.length) return { files: Array.from(current || []) };
    const merge = CORE[id] === 'merge';
    if (list.some(file => !/\.pdf$/i.test(file.name || '') || !file.size)) return { error: 'Select non-empty PDF files only.' };
    if (!merge && list.length > 1) return { error: 'This task accepts one PDF. Choose a single file.' };
    const combined = merge ? [...Array.from(current || []), ...list] : list;
    if (combined.length > (merge ? 20 : 1)) return { error: 'Merge accepts no more than 20 PDF files.' };
    const total = combined.reduce((sum, file) => sum + file.size, 0);
    if (!Number.isSafeInteger(total) || total > 64 * MiB) return { error: 'Selected PDF files exceed the 64 MB processing limit.' };
    return { files: combined };
  }

  const SUFFIX = { merge: 'merged', compress: 'compressed', images: 'pages', 'delete-pages': 'pages-removed', 'reorder-pages': 'reordered', unlock: 'unlocked', protect: 'protected', metadata: 'metadata-removed' };
  // The saved name, as runPdfWorkbenchTask built it: "<source>_<suffix>.<pdf|zip>", safe characters, 120 at most.
  function outputName(task, files, options = {}) {
    const source = (files && files[0] && String(files[0].name || '').replace(/\.pdf$/i, '')) || 'document';
    if (task === 'text') return `${source}_text.${options.format === 'md' ? 'md' : 'txt'}`.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
    const suffix = task === 'split' ? `${options.parity}-pages` : task === 'split-groups' ? 'split-pages' : SUFFIX[task];
    return `${source}_${suffix}.${task === 'images' || task === 'split-groups' ? 'zip' : 'pdf'}`.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  }
  // legacy downloadPdfTableExport's name.
  function tableName(file, page, table, format) {
    const source = String(file && file.name || '').replace(/\.pdf$/i, '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'document';
    return `${source}_page_${String(page).padStart(2, '0')}_table_${String(table).padStart(2, '0')}.${format}`;
  }

  // assets/officekit-result-state.js size/saving/plural, unchanged.
  const plural = (count, singular, many = `${singular}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? singular : many}`;
  function size(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) return '';
    if (bytes < 1000) return `${bytes.toLocaleString('en-US')} ${bytes === 1 ? 'byte' : 'bytes'}`;
    if (bytes < 1e6) return `${(bytes / 1000).toFixed(1)} KB`;
    if (bytes < 1e9) return `${(bytes / 1e6).toFixed(1)} MB`;
    return `${(bytes / 1e9).toFixed(2)} GB`;
  }
  function saving(before, after) {
    if (!Number.isSafeInteger(before) || !Number.isSafeInteger(after) || before <= 0 || after < 0) return '';
    const change = Math.round(Math.abs(1 - after / before) * 100);
    const direction = after === before || change === 0 ? 'about the same size' : after < before ? `${change}% smaller` : `${change}% larger`;
    return `${size(before)} → ${size(after)}, ${direction}.`;
  }
  const SLICE_HEADLINE = {
    rotate: 'Pages rotated', watermark: 'Watermark added', 'page-numbers': 'Page numbers added', 'resize-pages': 'Pages resized',
    grayscale: 'Converted to grayscale', flatten: 'PDF flattened', 'metadata-view': 'What this PDF says about itself', 'n-up': 'Pages placed on sheets', booklet: 'Booklet created',
    'crop-margins': 'Margins cropped', interleave: 'PDFs interleaved', 'header-footer': 'Header & footer added', bates: 'Pages numbered', compare: 'PDFs compared', documents: 'PDF created',
  };
  // What a PDF's own report (/api/pdf/inspections) holds about who made it: [label, value], each pair once.
  const INFO_LABEL = { CreationDate: 'Created', ModDate: 'Last changed', Creator: 'Made with', Producer: 'Saved by' };
  const XMP_LABEL = { 'dc:title': 'Title', 'dc:creator': 'Author', 'dc:description': 'Subject', 'pdf:Keywords': 'Keywords', 'xmp:CreatorTool': 'Made with', 'pdf:Producer': 'Saved by', 'xmp:CreateDate': 'Created', 'xmp:ModifyDate': 'Last changed' };
  const infoDay = t => { const d = new Date(t); return t && !Number.isNaN(d.getTime()) ? d.toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };
  function hiddenDetails(report) {
    const out = [], add = (label, value) => { if (value && !out.some(([l, v]) => l === label && v === value)) out.push([label, value]); };
    for (const v of report.docinfo) if (v.present && v.label !== 'Trapped') add(INFO_LABEL[v.label] || v.label, infoDay((report.dates || {})[v.label]) || String(v.value ?? '').trim());
    let more = 0;
    for (const x of report.xmp.entries || []) { const label = XMP_LABEL[x.name], value = String(x.value ?? '').trim(); if (!label) more += 1; else add(label, /^(Created|Last changed)$/.test(label) && infoDay(value) || value); }
    if (more || report.xmp.present && !out.length) add('More details', more ? `${plural(more, 'more note')} from the app that made it` : 'Notes from the app that made it');
    return out;
  }
  // A compressed copy that is no smaller is not offered: what to say instead, or null when it is smaller.
  function noSmaller(preset, before, after) {
    if (after < before) return null;
    return preset === 'Maximum' ? { bad: 'This PDF is already as small as it gets.', more: 'There is nothing to save, so keep the one you have.' }
      : { bad: `${preset === 'Fast' ? 'Quick' : preset} can’t make this PDF any smaller.`, more: 'Try “Smallest file”, or keep the one you have.' };
  }
  // What a protected copy does, for its result.
  const LIMITS = [['print', 'Printing'], ['copy', 'Copying text'], ['edit', 'Editing'], ['annotate', 'Comments and forms']];
  function lockSays(mode, permissions = []) {
    const list = on => (mode === 'open' ? [] : LIMITS.filter(([k]) => permissions.includes(k) === on).map(([, l]) => l));
    return { title: mode === 'restrict' ? 'Opens without a password' : 'Opens only with your password', blocked: list(false), allowed: list(true) };
  }

  // pdfDoneSpec's headline and detail. ctx: { files, blob, task, options, result, text, line, deleted, pageCount, tables, protectMode, stamped }.
  function done(id, ctx = {}) {
    const files = ctx.files || [], sourceBytes = files.reduce((s, f) => s + (Number(f && f.size) || 0), 0), out = ctx.blob ? ctx.blob.size : 0;
    const key = SLICE[id] || CORE[id];
    switch (key) {
      case 'unlock': return { headline: 'PDF unlocked', detail: 'It now opens without a password.' };
      case 'protect': return { headline: 'PDF protected', detail: ctx.protectMode === 'restrict' ? 'It opens without a password; changing the limits needs the owner password.' : 'Keep the password safe: it can’t be recovered.' };
      case 'compress': return { headline: 'PDF compressed', detail: saving(sourceBytes, out) };
      case 'merge': return { headline: `${files.length} PDFs merged into 1`, detail: 'In the order shown.' };
      case 'split': return ctx.task === 'split' ? { headline: `${ctx.options.parity === 'odd' ? 'Odd' : 'Even'} pages saved`, detail: 'In one new PDF, in page order.' }
        : { headline: `${(ctx.options.groups || []).length} PDFs created`, detail: 'They are saved together in one ZIP file.' };
      case 'images': {
        const pages = Number(ctx.result && ctx.result.pageCount) || 0;
        return { headline: `${plural(pages, 'page')} saved as images`, detail: `${String(ctx.options.targetFormat || 'png').toUpperCase()} · ${ctx.options.dpi} DPI · in one ZIP file.` };
      }
      case 'delete-pages': { const n = ctx.deleted || 0; return { headline: n === 1 ? 'Page deleted' : 'Pages deleted', detail: `${plural(n, 'page')} removed · ${plural(Math.max(0, (ctx.pageCount || 0) - n), 'page')} left.` }; }
      case 'reorder-pages': return { headline: 'Pages reordered', detail: `${plural(ctx.pageCount || 0, 'page')} in the new order.` };
      case 'metadata': return { headline: 'Hidden details removed', detail: 'Title, author, dates and app names are gone. Pictures or fonts inside may still carry their own.' };
      case 'text': {
        const words = String(ctx.text || '').split(/\s+/).filter(Boolean).length;
        return { headline: 'Text extracted', detail: `${(files[0] && files[0].name) || 'PDF'} · ${plural((ctx.result && ctx.result.selectedPages || []).length, 'page')} · ${plural(words, 'word')}.` };
      }
      case 'tables': { const n = ctx.tables || 0; return { headline: `${plural(n, 'table')} found`, detail: n > 1 ? 'Choose one below. The first is shown.' : 'Check it below before you copy or download it.' }; }
      case 'images-to-pdf': return { headline: `${plural(files.length, 'image')} combined into 1 PDF`, detail: 'One page per image, in the order shown.' };
      case 'metadata-view': return { headline: SLICE_HEADLINE[key], detail: ctx.line || '' };
      default: {
        if (!SLICE_HEADLINE[key]) return null;
        let line = String(ctx.line || '').replace(/^Done(?: · )?/, '');
        if (key === 'resize-pages') line = ''; // the new pages show it
        if (key === 'watermark') line = (/(\d+ pages?)$/.exec(line) || [])[1] ? `on ${/(\d+ pages?)$/.exec(line)[1]}` : ''; // the card already names the file
        return { headline: ctx.stamped ? `Date added to ${plural(ctx.stamped, 'page')}` : SLICE_HEADLINE[key], detail: line ? `${line.charAt(0).toUpperCase()}${line.slice(1)}.` : '' };
      }
    }
  }

  // The bar's busy label (PDF_RESULT_COPY's working words).
  const WORKING = {
    merge: 'Merging…', split: 'Splitting…', 'images-to-pdf': 'Creating PDF…', 'delete-pages': 'Deleting pages…', 'reorder-pages': 'Reordering…',
    rotate: 'Rotating…', 'page-numbers': 'Numbering pages…', 'resize-pages': 'Resizing…', watermark: 'Adding watermark…', grayscale: 'Converting…',
    flatten: 'Flattening…', compress: 'Compressing…', images: 'Saving pages…', text: 'Extracting text…', tables: 'Finding tables…', unlock: 'Unlocking…',
    protect: 'Protecting…', 'metadata-view': 'Reading…', metadata: 'Removing metadata…', 'n-up': 'Placing pages…', booklet: 'Making booklet…',
    'crop-margins': 'Cropping…', interleave: 'Interleaving…', 'header-footer': 'Stamping…', bates: 'Numbering…', compare: 'Comparing…', documents: 'Creating PDF…',
  };
  // The PDFs in a ZIP this app made (sizes in the local headers, stored or deflated), so their pages can be shown.
  async function zipPdfs(blob, most) {
    const buf = await blob.arrayBuffer(), v = new DataView(buf), out = []; let i = 0;
    while (out.length < most && i + 30 <= buf.byteLength && v.getUint32(i, true) === 0x04034b50) {
      const size = v.getUint32(i + 18, true), from = i + 30 + v.getUint16(i + 26, true) + v.getUint16(i + 28, true), method = v.getUint16(i + 8, true);
      if (v.getUint16(i + 6, true) & 8 || from + size > buf.byteLength || ![0, 8].includes(method)) break;
      const name = new TextDecoder().decode(new Uint8Array(buf, i + 30, v.getUint16(i + 26, true))).split('/').pop(), data = new Blob([buf.slice(from, from + size)]);
      if (/\.pdf$/i.test(name)) out.push(new File([method ? await new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : data], name, { type: 'application/pdf' }));
      i = from + size;
    }
    return out;
  }
  const working = id => WORKING[SLICE[id] || CORE[id]] || 'Working…';

  // Does a failed run offer Report bug? 1.0.190 (pdfFailureShouldReport) kept it from a wrong Unlock password only. Since
  // 2026-12-01 a message the person fixes carries none (DESIGN_SYSTEM.md, Input mistake), so a file or choice the local
  // API refuses is not reportable either. status: the answer's HTTP status, 0 when the page refused before asking,
  // -1 when the request itself failed.
  const INPUT_STATUS = [400, 403, 409, 413, 415, 422];
  function failureReports(task, message, status) {
    if (task === 'unlock' && typeof message === 'string' && message.startsWith('Incorrect password.')) return false;
    return status !== 0 && !INPUT_STATUS.includes(status);
  }

  window.OfficeKitPdf = Object.freeze({
    SLICE, CORE, isTool, kindOf, sliceOptions, protectValues, protectProblem, passwordTooLong, protectInvalid, coreRequest, compactPages, acceptCore,
    outputName, tableName, size, saving, plural, done, working, zipPdfs, INFO_LABEL, infoDay, hiddenDetails, noSmaller, lockSays, failureReports,
  });
})(typeof window === 'undefined' ? globalThis : window);
