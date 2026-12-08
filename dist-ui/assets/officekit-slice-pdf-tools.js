// PDF slice (P06, P08, P10, P12–P13, P15–P17).
// Keep this register() call first. List destinations one `id: { tab: '…', … },` line
// each: tests/ui-search-routing.test.mjs parses them against the live catalogue.
window.OfficeKitExtensions.register({
  slice: 'pdf_tools',
  destinations: {
    pdf_rotate_pages: { tab: 'pdf', pdfTool: 'rotate' },
    pdf_from_images: { tab: 'pdf', pdfTool: 'images-to-pdf' },
    pdf_metadata_view: { tab: 'pdf', pdfTool: 'metadata-view' },
    pdf_watermark: { tab: 'pdf', pdfTool: 'watermark' },
    pdf_page_numbers: { tab: 'pdf', pdfTool: 'page-numbers' },
    pdf_resize_pages: { tab: 'pdf', pdfTool: 'resize-pages' },
    pdf_grayscale: { tab: 'pdf', pdfTool: 'grayscale' },
    pdf_flatten: { tab: 'pdf', pdfTool: 'flatten' },
    pdf_n_up: { tab: 'pdf', pdfTool: 'n-up' },
    pdf_booklet: { tab: 'pdf', pdfTool: 'booklet' },
    pdf_crop_margins: { tab: 'pdf', pdfTool: 'crop-margins' },
    pdf_interleave: { tab: 'pdf', pdfTool: 'interleave' },
    pdf_header_footer: { tab: 'pdf', pdfTool: 'header-footer' },
    pdf_bates: { tab: 'pdf', pdfTool: 'bates' },
    pdf_compare: { tab: 'pdf', pdfTool: 'compare' },
    pdf_from_documents: { tab: 'pdf', pdfTool: 'documents' },
    pdf_odd_even_pages: { tab: 'pdf', pdfTool: 'split', preset: { parity: 'odd' } },
    pdf_delete_blank_pages: { tab: 'pdf', pdfTool: 'delete-pages', preset: { deleteMode: 'blank' } },
    pdf_reverse_pages: { tab: 'pdf', pdfTool: 'reorder-pages', preset: { reverse: 'on-load' } },
    pdf_date_stamp: { tab: 'pdf', pdfTool: 'header-footer', preset: { stamp: 'date' } },
    pdf_restrict_permissions: { tab: 'pdf', pdfTool: 'protect', preset: { protectMode: 'restrict' } },
    pdf_even_pages: { tab: 'pdf', pdfTool: 'split', preset: { parity: 'even' } },
    pdf_inspect: { tab: 'pdf', pdfTool: 'metadata-view', preset: { inspectTab: 'fonts' } },
  },
  tabs: [],
});

// Request building, validation, response checks and the DOM builders for the eight new
// PDF operations. Everything here is lazy: nothing touches the DOM until a builder is called.
// The workbench passes a shell object (files, tool, callbacks); this module owns the rest.
(function () {
  'use strict';

  const MiB = 1024 * 1024;
  const MAX_UPLOAD_BYTES = 64 * MiB;
  const MAX_IMAGE_FILES = 200;
  const MAX_IMAGE_MEGAPIXELS = 40;
  const MAX_OUTPUT_BYTES = 64 * MiB;
  const MAX_PREVIEW_BYTES = 4 * MiB;
  const MAX_WATERMARK_IMAGE_BYTES = 8 * MiB;
  const PREVIEW_DELAY_MS = 400;
  const STANDARD_FIELD_COUNT = 9;
  const GENERIC_FAILURE = 'The PDF task could not be completed. Check the file and settings, then try again.';
  const IMAGE_EXTENSION = /\.(png|jpe?g|webp|tiff?|gif|bmp)$/i;
  const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/tiff,image/gif,image/bmp,.png,.jpg,.jpeg,.webp,.tif,.tiff,.gif,.bmp';
  const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/tiff', 'image/gif', 'image/bmp'];
  const POSITIONS = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'];
  const WATERMARK_POSITIONS = [['center', 'Center'], ['tile', 'Tile'], ['top-left', 'Top left'], ['top-center', 'Top center'],
    ['top-right', 'Top right'], ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom center'], ['bottom-right', 'Bottom right']];
  const ANCHORS = ['top-left', 'top-center', 'top-right', 'center-left', 'center', 'center-right',
    'bottom-left', 'bottom-center', 'bottom-right'];
  // Tools batch 1 limits, mirrored from officekit/routes/pdf_layout.py and the API contract.
  const MAX_BATES_FILES = 50;
  const MAX_BATES_UPLOAD_BYTES = 128 * MiB;
  const MAX_DOCUMENT_BYTES = 4 * MiB;
  const MAX_DOCUMENT_TEXT_BYTES = 1_048_576;
  const MAX_SLOT_CHARS = 128;
  const MAX_BATES_AFFIX_CHARS = 32;
  const MAX_BATES_START = 999_999_999;
  const MAX_BATES_DIGITS = 12;
  const MAX_BOOKLET_PAGES = 1_000;
  const MAX_ORDER_LINE_ITEMS = 12;
  const MAX_DIFF_ROWS_SHOWN = 2_000;
  const COMPARE_IMAGE_DPI = 100;
  const MAX_COMPARE_IMAGE_BYTES = 8 * MiB;
  const DOCUMENT_EXTENSION = /\.(md|markdown|txt|html?)$/i;
  const HEADER_FOOTER_TOKEN = /\{(n|total|date|file)\}/g;
  const DATE_FORMATS = [['d_mon_yyyy', '8 Dec 2026'], ['iso', '2026-12-08'], ['dd_mm_yyyy', '08/12/2026'], ['mm_dd_yyyy', '12/08/2026']];
  const BATES_POSITIONS = [['bottom_right', 'Bottom right'], ['bottom_centre', 'Bottom centre'], ['bottom_left', 'Bottom left'],
    ['top_right', 'Top right'], ['top_centre', 'Top centre'], ['top_left', 'Top left']];
  // Columns × rows for portrait source pages; the engine picks the same grid for "auto" (larger cells win).
  const NUP_GRIDS = { 2: [2, 1], 4: [2, 2], 6: [3, 2], 9: [3, 3] };
  const PROTECT_PERMISSIONS = [['print', 'Printing'], ['copy', 'Copying text'], ['edit', 'Editing'], ['annotate', 'Comments & forms']];
  const OPERATIONS = Object.freeze({
    rotate: { toolId: 'pdf_rotate_pages', endpoint: '/api/pdf/page-rotations', result: 'pdf', suffix: 'rotated', files: 1 },
    'images-to-pdf': { toolId: 'pdf_from_images', endpoint: '/api/pdf/image-pdfs', result: 'pdf', suffix: 'images', files: MAX_IMAGE_FILES, images: true },
    'metadata-view': { toolId: 'pdf_metadata_view', endpoint: '/api/pdf/inspections', result: 'json', suffix: '', files: 1 },
    watermark: { toolId: 'pdf_watermark', endpoint: '/api/pdf/watermarks', preview: '/api/pdf/watermarks/previews', result: 'pdf', suffix: 'watermarked', files: 1 },
    'page-numbers': { toolId: 'pdf_page_numbers', endpoint: '/api/pdf/page-numbers', preview: '/api/pdf/page-numbers/previews', result: 'pdf', suffix: 'numbered', files: 1 },
    'resize-pages': { toolId: 'pdf_resize_pages', endpoint: '/api/pdf/page-sizes', result: 'pdf', suffix: 'resized', files: 1 },
    grayscale: { toolId: 'pdf_grayscale', endpoint: '/api/pdf/grayscale-conversions', result: 'pdf', suffix: 'grayscale', files: 1 },
    flatten: { toolId: 'pdf_flatten', endpoint: '/api/pdf/flattenings', result: 'pdf', suffix: 'flattened', files: 1 },
    // Tools batch 1 (API-CONTRACT "Endpoints — PDF").
    'n-up': { toolId: 'pdf_n_up', endpoint: '/api/pdf/n-up-layouts', result: 'pdf', suffix: 'n-up', files: 1 },
    booklet: { toolId: 'pdf_booklet', endpoint: '/api/pdf/booklets', result: 'pdf-or-zip', suffix: 'booklet', files: 1 },
    'crop-margins': { toolId: 'pdf_crop_margins', endpoint: '/api/pdf/margin-crops', result: 'pdf', suffix: 'cropped', files: 1 },
    interleave: { toolId: 'pdf_interleave', endpoint: '/api/pdf/interleavings', result: 'pdf', output: 'interleaved.pdf', files: 2, exact: true, fields: ['file_a', 'file_b'] },
    'header-footer': { toolId: 'pdf_header_footer', endpoint: '/api/pdf/headers-footers', preview: '/api/pdf/headers-footers/previews', result: 'pdf', suffix: 'stamped', files: 1 },
    bates: { toolId: 'pdf_bates', endpoint: '/api/pdf/bates-numberings', preview: '/api/pdf/bates-numberings/previews', result: 'zip', output: 'bates-numbered.zip', files: MAX_BATES_FILES, field: 'files', uploadCap: MAX_BATES_UPLOAD_BYTES },
    compare: { toolId: 'pdf_compare', endpoint: '/api/pdf/comparisons', report: '/api/pdf/comparison-reports', pageImage: '/api/pdf/comparisons/page-images', result: 'compare', output: 'comparison-report.pdf', files: 2, exact: true, fields: ['old', 'new'], uploadCap: 2 * MAX_UPLOAD_BYTES },
    documents: { toolId: 'pdf_from_documents', endpoint: '/api/pdf/document-pdfs', preview: '/api/pdf/document-pdfs/previews', result: 'pdf', files: 1, documents: true },
  });
  const BATCH_ONE = new Set(['n-up', 'booklet', 'crop-margins', 'interleave', 'header-footer', 'bates', 'compare', 'documents']);
  const states = Object.create(null);

  class PdfSliceError extends Error {
    constructor(message, code = '', status = 0) {
      super(message);
      this.name = 'PdfSliceError';
      this.code = code;
      this.status = status;
    }
  }

  function isOperation(key) {
    return Object.hasOwn(OPERATIONS, key);
  }

  function operation(key) {
    if (!isOperation(key)) throw new PdfSliceError('This is an unsupported PDF task.');
    return OPERATIONS[key];
  }

  function defaults(key) {
    switch (key) {
      case 'rotate': return { angle: 90, pageRanges: '' };
      case 'images-to-pdf': return { pageSize: 'a4', orientation: 'auto', fit: 'contain', marginMm: 10 };
      case 'metadata-view': return {};
      case 'watermark': return { kind: 'text', text: 'CONFIDENTIAL', position: 'center', opacity: 30, fontSize: 48, angle: 35, color: '#B91C1C', pageRanges: '', imageFile: null };
      case 'page-numbers': return { format: 'number', template: 'Page {n} of {total}', start: 1, position: 'bottom-center', pageRanges: '', marginMm: 10, fontSize: 10, countSkipped: false };
      case 'resize-pages': return { preset: 'a4', width: '', height: '', unit: 'mm', orientation: 'keep', mode: 'scale', anchor: 'center', pageRanges: '' };
      case 'grayscale': return { method: 'vector', dpi: 150 };
      case 'flatten': return { scope: 'all', acknowledge: false, signed: false, signatureFields: 0, factsKey: '', fields: 0, annotations: 0 };
      case 'n-up': return { perSheet: 4, order: 'across', sheet: 'a4', orientation: 'auto', gapMm: 5, borders: false, pageRanges: '' };
      case 'booklet': return { binding: 'left', sheet: 'a4', printing: 'duplex' };
      case 'crop-margins': return { mode: 'detect', keepMarginMm: 3, top: 10, right: 10, bottom: 10, left: 10, uniform: true, pageRanges: '', blank: 'near_white', boxes: null, boxesKey: '' };
      case 'interleave': return { reverseB: false, uneven: 'append' };
      case 'header-footer': return {
        band: 'footer', header: { left: '', centre: '', right: '' }, footer: { left: '', centre: 'Page {n} of {total}', right: '' },
        dateFormat: 'd_mon_yyyy', fontSize: 10, color: '#000000', marginMm: 10, range: 'all', pageRanges: '',
      };
      case 'bates': return { prefix: 'DOC-', suffix: '', start: 1, digits: 6, position: 'bottom_right', fontSize: 9, marginMm: 8 };
      case 'compare': return { whitespace: 'exact', tab: 'text', page: 0, visualOld: 1, visualNew: 1 };
      case 'documents': return { text: '', sourceFormat: 'markdown', page: 'a4', marginMm: 20, fontSize: 11, pageNumbers: true, toc: false };
      default: throw new PdfSliceError('This is an unsupported PDF task.');
    }
  }

  // Mutable per-operation state. The inline workbench reads and writes it through state(key).
  function state(key) {
    operation(key);
    if (!states[key]) states[key] = defaults(key);
    return states[key];
  }

  function reset(key) {
    operation(key);
    states[key] = defaults(key);
  }

  // A safe file-name stem: the name without its extension (a PDF's, or `extension` for documents), up to 100 characters.
  function stemOf(name, extension = /\.pdf$/i) {
    const stem = String(name || '').replace(extension, '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 100);
    return stem || 'document';
  }

  function isPdfName(name) {
    return /\.pdf$/i.test(String(name || ''));
  }

  function isImageFile(file) {
    return IMAGE_TYPES.includes(String(file?.type || '').toLowerCase()) || IMAGE_EXTENSION.test(String(file?.name || ''));
  }

  // Page ranges are strict and ascending, matching the server: "1-3, 5" is valid, "5, 1-3" is not.
  function validPageRanges(text) {
    if (typeof text !== 'string' || text.length > 4096) return false;
    if (!text.trim()) return true;
    let previousEnd = 0;
    for (const part of text.split(',')) {
      const match = /^\s*([0-9]{1,6})\s*(?:-\s*([0-9]{1,6})\s*)?$/.exec(part);
      if (!match) return false;
      const start = Number(match[1]);
      const end = match[2] === undefined ? start : Number(match[2]);
      if (start < 1 || end < start || start <= previousEnd) return false;
      previousEnd = end;
    }
    return true;
  }

  // The first page a range names, used to pick the numbered sheet in the page-number preview.
  function firstSelectedPage(pageRanges) {
    const match = /^\s*([0-9]{1,6})/.exec(String(pageRanges || ''));
    return match ? Math.max(1, Number(match[1])) : 1;
  }

  function validWatermarkText(text) {
    if (typeof text !== 'string' || text.normalize('NFC') !== text) return false;
    const length = [...text].length;
    return length >= 1 && length <= 200 && !/[\u0000-\u001f\u007f-\u009f]/u.test(text);
  }

  // Template tokens are {n} and {total} only; any other brace content is rejected, never rewritten.
  function validTemplate(template) {
    if (typeof template !== 'string' || !template || template.length > 64) return false;
    if (/[\u0000-\u001f\u007f-\u009f]/u.test(template)) return false;
    const tokens = template.match(/\{[^{}]*\}/g) || [];
    if (template.replace(/\{[^{}]*\}/g, '').match(/[{}]/)) return false;
    return tokens.every(token => token === '{n}' || token === '{total}');
  }

  function romanRange(format) {
    return format === 'roman-lower' || format === 'roman-upper' ? [1, 3999] : [0, 9999];
  }

  function sizeInPoints(value, unit) {
    const factor = unit === 'pt' ? 1 : unit === 'in' ? 72 : 72 / 25.4;
    return Number(value) * factor;
  }

  // Returns a user-facing message for the first invalid input, or null when the request may be sent.
  function validate(key, files, options = state(key)) {
    const op = operation(key);
    const list = Array.from(files || []);
    if (op.images) {
      if (list.length < 1 || list.length > MAX_IMAGE_FILES) return `Choose 1–${MAX_IMAGE_FILES} images (64 MiB total, 40 MP each).`;
      if (list.some(file => !isImageFile(file))) return 'Choose PNG, JPEG, WebP, TIFF, GIF or BMP images.';
    } else if (op.documents) {
      if (list.length > 1 || (list.length === 1 && !DOCUMENT_EXTENSION.test(String(list[0]?.name || '')))) return 'Choose one .md, .markdown, .txt, .html or .htm file, or paste text.';
      if (!list.length && !String(options.text || '').trim()) return 'Choose a .md, .txt or .html file, or paste text.';
      if (list.length && Number(list[0]?.size) > MAX_DOCUMENT_BYTES) return 'The document must be 4 MiB or smaller.';
      if (!list.length && new TextEncoder().encode(options.text).length > MAX_DOCUMENT_TEXT_BYTES) return 'Pasted text must be 1 MiB or smaller.';
    } else if (op.files > 1) {
      if (op.exact && list.length !== 2) return key === 'compare' ? 'Choose two PDFs: the old version, then the new one.' : 'Choose two PDFs: A, then B.';
      if (list.length < 1 || list.length > op.files) return `Choose 1–${op.files} PDFs.`;
      if (list.some(file => !isPdfName(file?.name))) return 'Choose PDF files only.';
      if (op.exact && list.some(file => Number(file?.size) > MAX_UPLOAD_BYTES)) return 'Each PDF must be 64 MiB or smaller.';
    } else if (list.length !== 1 || !isPdfName(list[0]?.name)) {
      return 'Choose one PDF file for this task.';
    }
    const total = list.reduce((sum, file) => sum + (Number(file?.size) || 0), 0);
    const cap = op.uploadCap || MAX_UPLOAD_BYTES;
    if (total > cap) return `Selected files exceed the ${cap / MiB} MiB processing limit.`;
    switch (key) {
      case 'rotate':
        if (![90, 180, 270].includes(options.angle)) return 'Choose a turn of 90°, 180° or 270°.';
        return validPageRanges(options.pageRanges) ? null : 'Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.';
      case 'images-to-pdf':
        if (!['a4', 'letter', 'legal', 'image'].includes(options.pageSize)) return 'Choose a supported page size.';
        if (!['auto', 'portrait', 'landscape'].includes(options.orientation)) return 'Choose a supported orientation.';
        if (!['contain', 'cover', 'actual'].includes(options.fit)) return 'Choose a supported fit.';
        return Number.isInteger(options.marginMm) && options.marginMm >= 0 && options.marginMm <= 50 ? null : 'Margin must be a whole number from 0 to 50 mm.';
      case 'watermark': {
        if (options.kind === 'image') {
          if (!options.imageFile) return 'Choose a PNG or JPEG image to use as the watermark.';
          if (options.imageFile.size > MAX_WATERMARK_IMAGE_BYTES) return 'The watermark image must be 8 MiB or smaller.';
        } else if (!validWatermarkText(options.text)) {
          return 'Enter 1–200 characters for the watermark text. Control characters are not allowed.';
        }
        if (!Number.isInteger(options.fontSize) || options.fontSize < 8 || options.fontSize > 144) return 'Font size must be from 8 to 144 pt.';
        if (!/^#[0-9A-Fa-f]{6}$/.test(options.color)) return 'Color must be a #RRGGBB value.';
        if (!Number.isInteger(options.opacity) || options.opacity < 5 || options.opacity > 100) return 'Opacity must be from 5 to 100%.';
        if (!Number.isInteger(options.angle) || options.angle < -90 || options.angle > 90) return 'Angle must be from −90 to 90 degrees.';
        if (!WATERMARK_POSITIONS.some(([value]) => value === options.position)) return 'Choose a supported position.';
        return validPageRanges(options.pageRanges) ? null : 'Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.';
      }
      case 'page-numbers': {
        if (!['number', 'page', 'page-of-total', 'roman-lower', 'roman-upper', 'custom'].includes(options.format)) return 'Choose a supported number format.';
        if (options.format === 'custom' && !validTemplate(options.template)) return 'Use a template with {n} and {total} only, up to 64 characters.';
        const [low, high] = romanRange(options.format);
        if (!Number.isInteger(options.start) || options.start < low || options.start > high) {
          return low === 1 ? 'Roman numbers start at 1 and stop at 3,999.' : 'Start must be a whole number from 0 to 9,999.';
        }
        if (!POSITIONS.includes(options.position)) return 'Choose a supported position.';
        if (!Number.isInteger(options.marginMm) || options.marginMm < 0 || options.marginMm > 50) return 'Margin must be from 0 to 50 mm.';
        if (!Number.isInteger(options.fontSize) || options.fontSize < 6 || options.fontSize > 36) return 'Font size must be from 6 to 36 pt.';
        return validPageRanges(options.pageRanges) ? null : 'Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.';
      }
      case 'resize-pages': {
        if (!['scale', 'canvas'].includes(options.mode)) return 'Choose a resize mode.';
        if (!['keep', 'portrait', 'landscape'].includes(options.orientation)) return 'Choose a supported orientation.';
        if (options.preset === 'custom') {
          if (!['mm', 'in', 'pt'].includes(options.unit)) return 'Choose mm, in or pt.';
          const pattern = /^\d{1,6}(\.\d{1,2})?$/;
          if (!pattern.test(options.width) || !pattern.test(options.height)) return 'Enter width and height with at most two decimal places.';
          for (const value of [options.width, options.height]) {
            const points = sizeInPoints(value, options.unit);
            if (points < 72 || points > 14400) return 'Custom sizes must be between 72 and 14,400 pt.';
          }
        }
        if (options.mode === 'canvas' && !ANCHORS.includes(options.anchor)) return 'Choose a supported anchor.';
        return validPageRanges(options.pageRanges) ? null : 'Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.';
      }
      case 'grayscale':
        if (!['vector', 'raster'].includes(options.method)) return 'Choose a supported method.';
        if (options.method === 'raster' && ![150, 300].includes(options.dpi)) return 'Choose 150 or 300 DPI for rasterizing.';
        return null;
      case 'flatten':
        if (!['all', 'forms', 'annotations'].includes(options.scope)) return 'Choose what to flatten.';
        if (options.signed && !options.acknowledge) return 'Confirm the signature warning to flatten this PDF.';
        return null;
      case 'n-up':
        if (![2, 4, 6, 9].includes(options.perSheet)) return 'Choose 2, 4, 6 or 9 pages per sheet.';
        if (!['across', 'down'].includes(options.order)) return 'Choose a supported page order.';
        if (!['a4', 'letter', 'source'].includes(options.sheet)) return 'Choose a supported sheet size.';
        if (!['auto', 'portrait', 'landscape'].includes(options.orientation)) return 'Choose a supported orientation.';
        if (!Number.isFinite(options.gapMm) || options.gapMm < 0 || options.gapMm > 20) return 'Gap must be from 0 to 20 mm.';
        return validPageRanges(options.pageRanges) ? null : 'Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.';
      case 'booklet': {
        if (!['left', 'right'].includes(options.binding)) return 'Choose the binding edge.';
        if (!['a4', 'letter'].includes(options.sheet)) return 'Choose A4 or Letter sheets.';
        if (!['duplex', 'fronts_then_backs'].includes(options.printing)) return 'Choose how the sheets are printed.';
        const pages = pageCountFor(list[0]);
        return pages != null && pages > MAX_BOOKLET_PAGES ? 'Booklets support up to 1,000 pages.' : null;
      }
      case 'crop-margins': {
        if (!['detect', 'fixed'].includes(options.mode)) return 'Choose detect white space or fixed margins.';
        if (!Number.isFinite(options.keepMarginMm) || options.keepMarginMm < 0 || options.keepMarginMm > 50) return 'Keep margin must be from 0 to 50 mm.';
        if (options.mode === 'fixed' && ['top', 'right', 'bottom', 'left'].some(side => !Number.isFinite(options[side]) || options[side] < 0 || options[side] > 200)) {
          return 'Each fixed margin must be from 0 to 200 mm.';
        }
        return validPageRanges(options.pageRanges) ? null : 'Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.';
      }
      case 'interleave':
        if (typeof options.reverseB !== 'boolean') return 'Choose the order of B.';
        return ['append', 'stop'].includes(options.uneven) ? null : 'Choose what happens when the lengths differ.';
      case 'header-footer': {
        const slots = ['header', 'footer'].flatMap(band => ['left', 'centre', 'right'].map(slot => options[band][slot]));
        if (slots.some(text => !validSlot(text))) return `Each field holds up to ${MAX_SLOT_CHARS} characters, with the tokens {n}, {total}, {date} and {file} only.`;
        if (!slots.some(text => text.trim())) return 'Fill at least one header or footer field.';
        if (!DATE_FORMATS.some(([value]) => value === options.dateFormat)) return 'Choose a supported date format.';
        if (!Number.isInteger(options.fontSize) || options.fontSize < 6 || options.fontSize > 36) return 'Font size must be from 6 to 36 pt.';
        if (!/^#[0-9A-Fa-f]{6}$/.test(options.color)) return 'Colour must be a #RRGGBB value.';
        if (!Number.isInteger(options.marginMm) || options.marginMm < 0 || options.marginMm > 50) return 'Margin must be from 0 to 50 mm.';
        if (options.range === 'skip-first') {
          const pages = pageCountFor(list[0]);
          if (pages === 1) return 'This PDF has one page, so there is nothing left after skipping page 1.';
          if (pages == null) return pageCountUnreadable(list[0]) ? 'The page count could not be read. Choose Custom and enter the pages.' : 'Reading the page count…';
          return null;
        }
        if (options.range === 'custom') return validPageRanges(options.pageRanges) && options.pageRanges.trim() ? null : 'Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.';
        return options.range === 'all' ? null : 'Choose which pages to stamp.';
      }
      case 'bates':
        if ([options.prefix, options.suffix].some(text => typeof text !== 'string' || [...text].length > MAX_BATES_AFFIX_CHARS || /[\u0000-\u001f\u007f-\u009f]/u.test(text))) {
          return `Prefix and suffix hold up to ${MAX_BATES_AFFIX_CHARS} characters each.`;
        }
        if (!Number.isSafeInteger(options.start) || options.start < 0 || options.start > MAX_BATES_START) return 'Start must be a whole number from 0 to 999,999,999.';
        if (!Number.isInteger(options.digits) || options.digits < 1 || options.digits > MAX_BATES_DIGITS) return 'Digits must be from 1 to 12.';
        if (!BATES_POSITIONS.some(([value]) => value === options.position)) return 'Choose a supported position.';
        if (!Number.isInteger(options.fontSize) || options.fontSize < 6 || options.fontSize > 24) return 'Font size must be from 6 to 24 pt.';
        if (!Number.isInteger(options.marginMm) || options.marginMm < 0 || options.marginMm > 50) return 'Margin must be from 0 to 50 mm.';
        {
          const ranges = batesRanges(list, options);
          if (ranges && String(ranges.at(-1).last).length > options.digits) return 'The last number needs more digits than chosen. Increase the digits.';
        }
        return null;
      case 'compare':
        return ['exact', 'ignore'].includes(options.whitespace) ? null : 'Choose how spaces are compared.';
      case 'documents':
        if (!list.length && !['markdown', 'text', 'html'].includes(options.sourceFormat)) return 'Choose what the pasted text is.';
        if (!['a4', 'letter'].includes(options.page)) return 'Choose A4 or Letter pages.';
        if (!Number.isInteger(options.marginMm) || options.marginMm < 10 || options.marginMm > 40) return 'Margin must be from 10 to 40 mm.';
        if (!Number.isInteger(options.fontSize) || options.fontSize < 9 || options.fontSize > 14) return 'Font size must be from 9 to 14 pt.';
        return null;
      default:
        return null;
    }
  }

  // A header or footer field: up to 128 characters, no control characters, and only the four tokens in braces.
  function validSlot(text) {
    if (typeof text !== 'string' || [...text].length > MAX_SLOT_CHARS) return false;
    if (/[\u0000-\u001f\u007f-\u009f]/u.test(text)) return false;
    return !/[{}]/.test(text.replace(HEADER_FOOTER_TOKEN, ''));
  }

  // ---------------------------------------------------------- page counts (booklet, interleave, bates, header & footer)
  // Read once per file through the inspection route and kept by name, size and date; nothing else is stored.
  const pageCounts = new Map();

  function fileKey(file) {
    return file ? `${file.name}:${file.size}:${file.lastModified || 0}` : '';
  }

  function pageCountFor(file) {
    const key = fileKey(file);
    return key && pageCounts.get(key) > 0 ? pageCounts.get(key) : null;
  }

  // A count that could not be read is remembered as unreadable, so it is not requested again on every render.
  function pageCountUnreadable(file) {
    return pageCounts.get(fileKey(file)) === UNREADABLE_COUNT;
  }
  const UNREADABLE_COUNT = -1;

  function needsPageCounts(key) {
    return ['booklet', 'interleave', 'bates', 'header-footer'].includes(key);
  }

  // Resolves true when a new count arrived, so the caller re-renders once. Failures leave the count unknown.
  async function loadPageCounts(files, fetchImpl = fetch, apiUrl = path => path) {
    let changed = false;
    for (const file of Array.from(files || [])) {
      if (!isPdfName(file?.name) || pageCounts.has(fileKey(file))) continue;
      const form = new FormData();
      form.append('file', file, file.name);
      const response = await fetchImpl(apiUrl('/api/pdf/inspections'), { method: 'POST', body: form });
      const report = response.ok ? await response.json() : null;
      const count = Number.isSafeInteger(report?.page_count) && report.page_count > 0 ? report.page_count : UNREADABLE_COUNT;
      pageCounts.set(fileKey(file), count);
      changed = true;
    }
    return changed;
  }

  // Each Bates file's first and last number, in the order shown. Null until every count is known.
  function batesRanges(files, options) {
    const list = Array.from(files || []);
    if (!list.length) return null;
    let next = options.start;
    const ranges = [];
    for (const file of list) {
      const pages = pageCountFor(file);
      if (pages == null) return null;
      ranges.push({ name: file.name, first: next, last: next + pages - 1, pages });
      next += pages;
    }
    return ranges;
  }

  function batesLabel(options, number) {
    return `${options.prefix}${String(number).padStart(options.digits, '0')}${options.suffix}`;
  }

  // A1, B1, A2, B2, … exactly as the engine orders them.
  function interleaveOrder(aPages, bPages, reverseB, uneven) {
    const b = Array.from({ length: bPages }, (_, index) => index + 1);
    if (reverseB) b.reverse();
    const order = [];
    for (let index = 0; index < Math.max(aPages, bPages); index += 1) {
      if (uneven === 'stop' && (index >= aPages || index >= bPages)) break;
      if (index < aPages) order.push(`A${index + 1}`);
      if (index < bPages) order.push(`B${b[index]}`);
    }
    return order;
  }

  // Saddle-stitch imposition, the same rule as the engine: pad to a multiple of 4, outer sheet first.
  function bookletPlan(pageCount, binding) {
    const padded = Math.ceil(pageCount / 4) * 4;
    const real = number => (number <= pageCount ? number : null);
    const sheets = [];
    for (let sheet = 0; sheet < padded / 4; sheet += 1) {
      let front = [real(padded - 2 * sheet), real(2 * sheet + 1)];
      let back = [real(2 * sheet + 2), real(padded - 2 * sheet - 1)];
      if (binding === 'right') { front = front.reverse(); back = back.reverse(); }
      sheets.push({ front, back });
    }
    return { blanks: padded - pageCount, sheets };
  }

  // The first sheets of an N-up layout: page numbers per cell, across rows or down columns.
  function nupSheets(pageCount, perSheet, order, sheetsShown = 2) {
    const [columns, rows] = NUP_GRIDS[perSheet];
    const sheets = [];
    for (let start = 0; start < pageCount && sheets.length < sheetsShown; start += perSheet) {
      const cells = Array(perSheet).fill(null);
      for (let offset = 0; offset < perSheet && start + offset < pageCount; offset += 1) {
        const position = order === 'down' ? (offset % rows) * columns + Math.floor(offset / rows) : offset;
        cells[position] = start + offset + 1;
      }
      sheets.push({ columns, rows, cells });
    }
    return sheets;
  }

  // Page ranges for "All pages, skip page 1": 2 to the last page, from the page count.
  function headerFooterRanges(options, file) {
    if (options.range === 'skip-first') {
      const pages = pageCountFor(file);
      return pages && pages > 1 ? `2-${pages}` : '';
    }
    return options.range === 'custom' ? options.pageRanges : '';
  }

  function payloadFor(key, options) {
    switch (key) {
      case 'rotate': return { angle: options.angle, page_ranges: options.pageRanges };
      case 'images-to-pdf': return { page_size: options.pageSize, orientation: options.orientation, fit: options.fit, margin_mm: options.marginMm };
      case 'watermark': {
        const payload = {
          kind: options.kind, font_size: options.fontSize, color: options.color, opacity: options.opacity,
          angle: options.angle, position: options.position, page_ranges: options.pageRanges,
        };
        if (options.kind === 'text') payload.text = options.text;
        return payload;
      }
      case 'page-numbers': {
        const payload = {
          format: options.format, start: options.start, position: options.position, margin_mm: options.marginMm,
          font_size: options.fontSize, page_ranges: options.pageRanges, count_skipped: options.countSkipped,
        };
        if (options.format === 'custom') payload.template = options.template;
        return payload;
      }
      case 'resize-pages': {
        const payload = { preset: options.preset, orientation: options.orientation, mode: options.mode, page_ranges: options.pageRanges };
        if (options.preset === 'custom') Object.assign(payload, { width: options.width, height: options.height, unit: options.unit });
        if (options.mode === 'canvas') payload.anchor = options.anchor;
        return payload;
      }
      case 'grayscale': {
        const payload = { method: options.method };
        if (options.method === 'raster') payload.dpi = options.dpi;
        return payload;
      }
      case 'flatten': return { scope: options.scope, acknowledge_signature_loss: options.acknowledge };
      case 'n-up': return {
        per_sheet: options.perSheet, order: options.order, sheet: options.sheet, orientation: options.orientation,
        gap_mm: options.gapMm, borders: options.borders, page_ranges: options.pageRanges,
      };
      case 'booklet': return { binding: options.binding, sheet: options.sheet, printing: options.printing };
      case 'crop-margins': {
        const payload = { mode: options.mode, keep_margin_mm: options.keepMarginMm, uniform: options.uniform, page_ranges: options.pageRanges };
        if (options.mode === 'fixed') payload.fixed_mm = { top: options.top, right: options.right, bottom: options.bottom, left: options.left };
        return payload;
      }
      case 'interleave': return { reverse_b: options.reverseB, uneven: options.uneven };
      case 'header-footer': {
        const band = name => {
          const value = options[name];
          return [value.left, value.centre, value.right].some(text => text.trim()) ? { left: value.left, centre: value.centre, right: value.right } : null;
        };
        const payload = {
          date_format: options.dateFormat, font_size: options.fontSize, color: options.color,
          margin_mm: options.marginMm, page_ranges: headerFooterRanges(options, payloadFile),
        };
        const header = band('header'), footer = band('footer');
        if (header) payload.header = header;
        if (footer) payload.footer = footer;
        return payload;
      }
      case 'bates': return {
        prefix: options.prefix, suffix: options.suffix, start: options.start, digits: options.digits,
        position: options.position, font_size: options.fontSize, margin_mm: options.marginMm,
      };
      case 'compare': return { whitespace: options.whitespace };
      case 'documents': return {
        page: options.page, margin_mm: options.marginMm, font_size: options.fontSize,
        page_numbers: options.pageNumbers, toc: options.toc,
        // The Markdown view passes the download name as the document title; the route caps its length.
        ...(typeof options.title === 'string' && options.title ? { title: options.title } : {}),
      };
      default: return null;
    }
  }

  // The file whose page count header & footer ranges read ("skip page 1"); set by buildRequest for one call.
  let payloadFile = null;

  // Output name for a run: the route's own pattern, so the saved file matches what the server sends.
  function outputName(key, list, contentType = '') {
    const op = operation(key);
    if (op.output) return op.output;
    if (op.images) return 'images.pdf';
    if (op.documents) return `${list.length ? stemOf(list[0].name, DOCUMENT_EXTENSION) : 'document'}.pdf`;
    const extension = op.result === 'pdf-or-zip' && contentType === 'application/zip' ? 'zip' : 'pdf';
    return `${stemOf(list[0].name)}-${op.suffix}.${extension}`;
  }

  // Appends the uploads under the field names the route declares.
  function appendFiles(op, form, list, options) {
    if (op.images || op.field === 'files') list.forEach(file => form.append('files', file, file.name));
    else if (op.fields) op.fields.forEach((field, index) => form.append(field, list[index], list[index].name));
    else if (op.documents) {
      if (list.length) form.append('file', list[0], list[0].name);
      else { form.append('text', options.text); form.append('source_format', options.sourceFormat); }
    } else form.append('file', list[0], list[0].name);
  }

  // Builds the multipart request for a run. Throws PdfSliceError with user copy when invalid.
  function buildRequest(key, files, options = state(key)) {
    const op = operation(key);
    const message = validate(key, files, options);
    if (message) throw new PdfSliceError(message);
    const form = new FormData();
    const list = Array.from(files);
    appendFiles(op, form, list, options);
    payloadFile = list[0] || null;
    const payload = payloadFor(key, options);
    payloadFile = null;
    if (payload) form.append('options', JSON.stringify(payload));
    if (key === 'watermark' && options.kind === 'image') form.append('image', options.imageFile, options.imageFile.name);
    const name = op.result === 'json' || op.result === 'compare' ? '' : outputName(key, list);
    return { endpoint: op.endpoint, form, name, result: op.result, key };
  }

  // Compare: the highlighted report PDF for the bar's Download, from the same two files and options.
  function buildCompareReportRequest(files, options = state('compare')) {
    const message = validate('compare', files, options);
    if (message) throw new PdfSliceError(message);
    const list = Array.from(files);
    const form = new FormData();
    appendFiles(OPERATIONS.compare, form, list, options);
    form.append('options', JSON.stringify({ whitespace: options.whitespace }));
    return { endpoint: OPERATIONS.compare.report, form, name: OPERATIONS.compare.output, result: 'pdf', key: 'compare' };
  }

  // Compare, Visual tab: one old page beside one new page, changed pixels tinted.
  function buildPageImageRequest(files, oldPage, newPage) {
    const list = Array.from(files || []);
    if (list.length !== 2) throw new PdfSliceError('Choose two PDFs: the old version, then the new one.');
    if (![oldPage, newPage].every(page => Number.isInteger(page) && page >= 1 && page <= 2000)) throw new PdfSliceError('Choose pages from 1 to 2,000.');
    const form = new FormData();
    appendFiles(OPERATIONS.compare, form, list, {});
    form.append('options', JSON.stringify({ old_page: oldPage, new_page: newPage, dpi: COMPARE_IMAGE_DPI }));
    return { endpoint: OPERATIONS.compare.pageImage, form, key: 'compare' };
  }

  // Preview requests reuse the same options and add the page to render (P-164: same engine path).
  // previewPage 0 asks the engine for the first landscape page (watermark sheets).
  function buildPreviewRequest(key, files, options = state(key), previewPage = 1) {
    const op = operation(key);
    if (!op.preview) throw new PdfSliceError('This task has no preview.');
    const message = validate(key, files, options);
    if (message) throw new PdfSliceError(message);
    const list = Array.from(files);
    const form = new FormData();
    if (op.documents) appendFiles(op, form, list, options);
    else form.append('file', list[0], list[0].name); // Bates previews the first file of the batch.
    payloadFile = list[0] || null;
    const payload = { ...payloadFor(key, options), preview_page: previewPage };
    payloadFile = null;
    form.append('options', JSON.stringify(payload));
    if (key === 'watermark' && options.kind === 'image') form.append('image', options.imageFile, options.imageFile.name);
    return { endpoint: op.preview, form, key };
  }

  function integerHeader(value) {
    return /^[0-9]{1,6}$/.test(String(value || '')) ? Number(value) : null;
  }

  function validOverlapList(value) {
    return typeof value === 'string' && value.length <= 256 && /^[0-9,\- ]*$/.test(value) ? value : '';
  }

  // Reads the typed refusal body without echoing parser text. Returns { code, message }.
  async function readRefusal(response) {
    const fallback = { code: '', message: GENERIC_FAILURE };
    try {
      const payload = await response.json();
      const detail = payload?.detail;
      if (typeof detail === 'string' && detail) return { code: '', message: detail };
      if (detail && typeof detail === 'object' && typeof detail.message === 'string' && detail.message) {
        return { code: typeof detail.code === 'string' ? detail.code : '', message: detail.message };
      }
    } catch (_) { /* Non-JSON failure keeps the generic copy. */ }
    return fallback;
  }

  function sniffPdf(bytes) {
    return new TextDecoder().decode(bytes).includes('%PDF-');
  }

  // Sends a request and validates the response. Returns { kind, blob | report, headers }.
  async function send(request, fetchImpl = fetch, apiUrl = path => path) {
    const response = await fetchImpl(apiUrl(request.endpoint), { method: 'POST', body: request.form });
    if (!response.ok) {
      const refusal = await readRefusal(response);
      throw new PdfSliceError(refusal.message, refusal.code, response.status);
    }
    const contentType = String(response.headers?.get?.('content-type') || '').split(';', 1)[0].trim().toLowerCase();
    if (request.result === 'json') {
      if (contentType !== 'application/json') throw new PdfSliceError('OfficeKit did not return a valid report for this PDF.');
      return { kind: 'json', report: parseInspection(await response.json()), headers: {} };
    }
    if (request.result === 'compare') {
      if (contentType !== 'application/json') throw new PdfSliceError('OfficeKit did not return a valid comparison.');
      return { kind: 'compare', report: parseComparison(await response.json()), headers: {} };
    }
    const accepted = request.result === 'zip' ? ['application/zip']
      : request.result === 'pdf-or-zip' ? ['application/pdf', 'application/zip'] : ['application/pdf'];
    if (!accepted.includes(contentType)) throw new PdfSliceError('OfficeKit did not return a valid file for this PDF task.');
    const limit = request.result === 'zip' ? MAX_BATES_UPLOAD_BYTES : MAX_OUTPUT_BYTES;
    const declared = response.headers?.get?.('content-length');
    if (declared != null && (!/^(0|[1-9][0-9]*)$/.test(declared) || Number(declared) > limit)) {
      throw new PdfSliceError('OfficeKit returned an invalid or oversized PDF output.');
    }
    const blob = await response.blob();
    if (!(blob instanceof Blob) || blob.size === 0 || blob.size > limit) {
      throw new PdfSliceError('OfficeKit returned an empty or oversized PDF output.');
    }
    const signature = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
    const valid = contentType === 'application/zip' ? sniffZip(signature) : sniffPdf(signature);
    if (!valid) throw new PdfSliceError('OfficeKit did not return a valid file for this PDF task.');
    if (contentType === 'application/zip' && request.name.endsWith('.pdf')) request.name = request.name.replace(/\.pdf$/, '.zip');
    const headers = {
      pageCount: integerHeader(response.headers?.get?.('x-officekit-page-count')),
      affectedPages: integerHeader(response.headers?.get?.('x-officekit-affected-pages')),
      flattenedFields: integerHeader(response.headers?.get?.('x-officekit-flattened-fields')),
      flattenedAnnotations: integerHeader(response.headers?.get?.('x-officekit-flattened-annotations')),
      overlapPages: validOverlapList(response.headers?.get?.('x-officekit-overlap-pages') || ''),
      grayscaleMethod: response.headers?.get?.('x-officekit-grayscale-method') || '',
      scale: Number(response.headers?.get?.('x-officekit-scale')),
      sheetCount: integerHeader(response.headers?.get?.('x-officekit-sheet-count')),
      blankPagesAdded: integerHeader(response.headers?.get?.('x-officekit-blank-pages-added')),
      lastNumber: /^[0-9]{1,13}$/.test(String(response.headers?.get?.('x-officekit-last-number') || '')) ? Number(response.headers.get('x-officekit-last-number')) : null,
    };
    return { kind: contentType === 'application/zip' ? 'zip' : 'pdf', blob, name: request.name, headers };
  }

  function sniffZip(bytes) {
    return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  }

  const COMPARE_STATUSES = ['same', 'changed', 'added', 'removed'];

  // The comparison must have the contract's shape; rows are kept only when each is a typed diff row.
  function parseComparison(payload) {
    const page = entry => entry && typeof entry === 'object'
      && (entry.old_page === null || Number.isSafeInteger(entry.old_page))
      && (entry.new_page === null || Number.isSafeInteger(entry.new_page))
      && COMPARE_STATUSES.includes(entry.status) && Array.isArray(entry.rows);
    const valid = payload && typeof payload === 'object' && typeof payload.equal === 'boolean'
      && Number.isSafeInteger(payload.old_pages) && Number.isSafeInteger(payload.new_pages)
      && Array.isArray(payload.pages) && payload.pages.every(page)
      && payload.stats && ['changed_pages', 'lines_added', 'lines_removed'].every(name => Number.isSafeInteger(payload.stats[name]));
    if (!valid) throw new PdfSliceError('OfficeKit did not return a valid comparison.');
    return payload;
  }

  function parseInspection(payload) {
    const valid = payload && typeof payload === 'object' && !Array.isArray(payload)
      && typeof payload.pdf_version === 'string' && Number.isSafeInteger(payload.page_count)
      && Array.isArray(payload.docinfo) && Array.isArray(payload.page_sizes)
      && payload.xmp && typeof payload.xmp === 'object' && Array.isArray(payload.xmp.entries)
      && payload.forms && typeof payload.forms === 'object' && Number.isSafeInteger(payload.forms.fields)
      && typeof payload.forms.signed === 'boolean' && Number.isSafeInteger(payload.annotations)
      && typeof payload.encrypted === 'boolean';
    if (!valid) throw new PdfSliceError('OfficeKit did not return a valid report for this PDF.');
    // Tools batch 1 fields (Fonts, Attachments, Security tabs): checked when present.
    const fonts = payload.fonts === undefined || (Array.isArray(payload.fonts) && payload.fonts.every(font => font && typeof font.name === 'string'
      && typeof font.subtype === 'string' && typeof font.embedded === 'boolean' && typeof font.subset === 'boolean' && typeof font.pages === 'string'));
    const attachments = payload.attachments === undefined || (Array.isArray(payload.attachments) && payload.attachments.every(item => item
      && typeof item.name === 'string' && (item.size === null || Number.isSafeInteger(item.size))));
    const javascript = payload.javascript === undefined || typeof payload.javascript === 'boolean';
    const permissions = payload.permissions === undefined || payload.permissions === null
      || (typeof payload.permissions === 'object' && ['print', 'copy', 'edit', 'annotate'].every(name => typeof payload.permissions[name] === 'boolean'));
    if (!fonts || !attachments || !javascript || !permissions) throw new PdfSliceError('OfficeKit did not return a valid report for this PDF.');
    return payload;
  }

  function sizeText(bytes) {
    if (bytes == null) return 'size not stated';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < MiB) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / MiB).toFixed(1)} MB`;
  }

  function fontLine(font) {
    return `${font.name} · ${font.subtype} · ${font.embedded ? (font.subset ? 'embedded subset' : 'embedded') : 'not embedded'} · pages ${font.pages}`;
  }

  function permissionLines(report) {
    if (!report.permissions) return [`Restrictions: ${report.encrypted ? 'not readable' : 'none (not encrypted)'}`];
    return PROTECT_PERMISSIONS.map(([name, label]) => `${label}: ${report.permissions[name] ? 'allowed' : 'not allowed'}`);
  }

  // Status line for a metadata read: standard fields read against the nine the report lists.
  function reportStatus(report) {
    const standard = report.docinfo.filter(entry => entry.standard);
    const read = standard.filter(entry => entry.present && entry.value !== null && entry.value !== '').length;
    return `${read} of ${STANDARD_FIELD_COUNT} standard fields read · ${STANDARD_FIELD_COUNT - read} not set`;
  }

  // Plain-text copy of a report, for the dock's Copy report button. Values are copied as text only.
  function reportText(report) {
    const lines = [
      'Document information',
      `PDF version: ${report.pdf_version}`,
      `Pages: ${report.page_count}`,
      `Encrypted: ${report.encrypted ? 'Yes' : 'No'}`,
    ];
    for (const entry of report.docinfo) {
      const present = entry.present && entry.value !== null && entry.value !== '';
      lines.push(`${entry.label}: ${present ? `${entry.value}${entry.truncated ? ' … (shortened)' : ''}` : 'Not set'}`);
    }
    lines.push('XMP metadata');
    if (report.xmp.present && report.xmp.entries.length) {
      for (const entry of report.xmp.entries) {
        lines.push(`${entry.name}: ${entry.value}${entry.truncated ? ' … (shortened)' : ''}`);
      }
    } else {
      lines.push(report.xmp.present ? 'No readable XMP entries.' : 'No XMP metadata packet.');
    }
    lines.push('Pages and structure');
    const pageSizes = report.page_sizes.map(group =>
      `${group.count} × ${Math.round(group.width_pt * 25.4 / 72)} × ${Math.round(group.height_pt * 25.4 / 72)} mm${group.rotate ? ` (rotate ${group.rotate})` : ''}`,
    );
    lines.push(`Page sizes: ${pageSizes.length ? pageSizes.join(' · ') + (report.other_count ? ` · ${report.other_count} more` : '') : 'Not available'}`);
    lines.push(`Form fields: ${report.forms.fields}${report.forms.signed ? ' (signed)' : ''}`);
    lines.push(`Signature fields: ${report.forms.signature_fields}`);
    lines.push(`Annotations: ${report.annotations}`);
    lines.push(`XFA forms: ${report.forms.xfa ? 'Yes' : 'No'}`);
    if (Array.isArray(report.fonts)) {
      lines.push('Fonts');
      if (report.fonts.length) report.fonts.forEach(font => lines.push(fontLine(font)));
      else lines.push('No fonts are used.');
      if (report.fonts_truncated) lines.push('Only the first 500 fonts are listed.');
    }
    if (Array.isArray(report.attachments)) {
      lines.push('Attachments');
      if (report.attachments.length) report.attachments.forEach(item => lines.push(`${item.name} · ${sizeText(item.size)}`));
      else lines.push('No attached files.');
    }
    if (typeof report.javascript === 'boolean') {
      lines.push('Security');
      lines.push(`Encrypted: ${report.encrypted ? 'Yes' : 'No'}`);
      lines.push(...permissionLines(report));
      lines.push(`JavaScript present: ${report.javascript ? 'Yes' : 'No'}`);
    }
    if (report.truncated) lines.push('Some values were shortened to 2,000 characters.');
    lines.push('Nothing is changed or saved.');
    return lines.join('\n');
  }

  // Plain-text copy of a comparison: the summary, then each changed page's line diff.
  function comparisonText(report, files = []) {
    const [oldFile, newFile] = Array.from(files);
    const lines = [
      `Compared ${oldFile?.name || 'old PDF'} (${report.old_pages} pages) with ${newFile?.name || 'new PDF'} (${report.new_pages} pages)`,
      report.equal ? 'No text changes.' : `${report.stats.changed_pages} page${report.stats.changed_pages === 1 ? '' : 's'} changed · ${report.stats.lines_added} lines added · ${report.stats.lines_removed} lines removed`,
    ];
    for (const page of report.pages) {
      if (page.status === 'same') continue;
      lines.push('', pageLabel(page));
      for (const row of page.rows) {
        if (row.op === 'equal') continue;
        if (row.op === 'delete' || row.op === 'change') lines.push(`- ${row.left ?? ''}`);
        if (row.op === 'insert' || row.op === 'change') lines.push(`+ ${row.right ?? ''}`);
      }
    }
    return lines.join('\n');
  }

  function pageLabel(page) {
    if (page.status === 'added') return `New page ${page.new_page} added`;
    if (page.status === 'removed') return `Old page ${page.old_page} removed`;
    if (page.status === 'changed') return page.old_page === page.new_page ? `Page ${page.new_page} changed` : `Old page ${page.old_page} → new page ${page.new_page} changed`;
    return `Page ${page.new_page} unchanged`;
  }

  async function copyReport(report, clipboard = globalThis.navigator?.clipboard) {
    if (!clipboard || typeof clipboard.writeText !== 'function') {
      throw new PdfSliceError('Copy is not available in this browser. Select the report text instead.');
    }
    await clipboard.writeText(isComparison(report) ? comparisonText(report, lastCompareFiles) : reportText(report));
  }

  function isComparison(report) {
    return Boolean(report && typeof report === 'object' && report.stats && Array.isArray(report.pages) && 'equal' in report);
  }

  // The two files the last comparison read, kept only to name them in the copied report.
  let lastCompareFiles = [];

  // Number of pages a page-numbers run labels: the selected pages of the total (blank = all), clipped to 1..total.
  // Start and count-unnumbered change the printed numbers, not how many pages are labelled, so they are not inputs.
  // The clip and de-duplicate steps match the engine's parser (CR-11). The server refuses those selections, so the
  // branches only matter for the shared table, which keeps the slice and the engine counting the same way.
  function numberedPageCount(pageRanges, total) {
    const text = String(pageRanges || '').trim();
    if (!text) return total;
    const pages = new Set();
    for (const part of text.split(',')) {
      const [from, to = from] = part.trim().split('-').map(Number);
      for (let page = Math.max(1, from); page <= Math.min(total, to); page += 1) pages.add(page);
    }
    return pages.size;
  }

  // The dock status after a PDF result (UX-20, PM-9, owner answer 2026-10-22 "Match the mock (Recommended)").
  // Images to PDF, grayscale and flatten show a bare "Done": the file row already names the output and count.
  // Page numbers shows "Done · N of M pages numbered", N from the selection and M from the route's page count.
  // Rotate, watermark and resize keep their approved forms.
  function doneLine(key, result, options = {}) {
    const headers = result.headers || {};
    const pages = headers.pageCount;
    switch (key) {
      case 'rotate': return headers.affectedPages == null ? 'Done · pages turned' : `Done · ${headers.affectedPages} page${headers.affectedPages === 1 ? '' : 's'} turned`;
      case 'resize-pages': return 'Done · resized copy';
      case 'watermark': return pages == null ? `Done · ${result.name}` : `Done · ${result.name} · ${pages} page${pages === 1 ? '' : 's'}`;
      case 'page-numbers': {
        if (pages == null) return 'Done';
        const numbered = numberedPageCount(options.pageRanges, pages);
        return `Done · ${numbered} of ${pages} ${pages === 1 ? 'page' : 'pages'} numbered`;
      }
      case 'n-up': return headers.sheetCount == null ? 'Done' : `Done · ${headers.sheetCount} sheet${headers.sheetCount === 1 ? '' : 's'}`;
      case 'booklet': {
        const blanks = headers.blankPagesAdded;
        const extra = blanks ? ` · ${blanks} blank page${blanks === 1 ? '' : 's'} added` : '';
        return result.kind === 'zip' ? `Done · fronts and backs in one ZIP${extra}` : `Done${extra}`;
      }
      case 'crop-margins': return headers.affectedPages == null ? 'Done' : `Done · ${headers.affectedPages} page${headers.affectedPages === 1 ? '' : 's'} cropped`;
      case 'interleave': return pages == null ? 'Done' : `Done · ${pages} pages`;
      case 'header-footer': return headers.overlapPages ? `Done · check pages ${headers.overlapPages}: content may sit under the text` : 'Done';
      case 'bates': {
        if (headers.lastNumber == null) return 'Done';
        const label = typeof options.prefix === 'string' && Number.isInteger(options.digits) ? batesLabel(options, headers.lastNumber) : String(headers.lastNumber);
        return `Done · last number ${label}`;
      }
      case 'documents': return pages == null ? 'Done' : `Done · ${pages} page${pages === 1 ? '' : 's'}`;
      default: return 'Done';
    }
  }

  // The file-limit line the shell shows for a slice task (ARCH-5). Only the images task has one, and its cap
  // comes from MAX_IMAGE_FILES, so index.html keeps no copy of the number.
  function limitFor(key) {
    if (!isOperation(key) || operation(key).images !== true) return null;
    return `Choose 1–${MAX_IMAGE_FILES} images (PNG, JPEG, WebP, TIFF, GIF, BMP) · ${MAX_UPLOAD_BYTES / MiB} MiB total · up to ${MAX_IMAGE_MEGAPIXELS} MP each.`;
  }

  // Selection rules for the slice operations (ARCH-5). Returns { files } for the next selection, or { error }
  // with the user copy. Images append up to the operation's cap; every other task replaces the selection.
  function acceptFiles(key, current, incoming) {
    const op = operation(key);
    const list = Array.from(incoming || []);
    if (!list.length) return { files: Array.from(current || []) };
    if (op.documents) {
      if (list.length > 1) return { error: 'Choose one document at a time.' };
      if (!DOCUMENT_EXTENSION.test(String(list[0]?.name || '')) || !list[0].size) return { error: 'Choose a non-empty .md, .markdown, .txt, .html or .htm file.' };
      if (list[0].size > MAX_DOCUMENT_BYTES) return { error: 'The document must be 4 MiB or smaller.' };
      return { files: list };
    }
    if (op.files > 1 && !op.images) {
      if (list.some(file => !isPdfName(file?.name) || !file.size)) return { error: 'Select non-empty PDF files only.' };
      // Two-file tasks keep the order chosen: the first is Old (or A), the second New (or B). A third starts over.
      const base = Array.from(current || []);
      const combined = op.exact && base.length + list.length > op.files ? list : [...base, ...list];
      if (combined.length > op.files) return { error: op.exact ? 'Choose two PDFs.' : `Bates numbering accepts no more than ${op.files} PDFs.` };
      const totalBytes = combined.reduce((total, file) => total + file.size, 0);
      const cap = op.uploadCap || MAX_UPLOAD_BYTES;
      if (!Number.isSafeInteger(totalBytes) || totalBytes > cap) return { error: `Selected PDF files exceed the ${cap / MiB} MiB processing limit.` };
      return { files: combined };
    }
    const wrongType = op.images
      ? list.some(file => !isImageFile(file) || !file.size)
      : list.some(file => !isPdfName(file?.name) || !file.size);
    if (wrongType) return { error: op.images ? 'Select non-empty PNG, JPEG, WebP, TIFF, GIF or BMP images only.' : 'Select non-empty PDF files only.' };
    if (!op.images && list.length > 1) return { error: 'This task accepts one PDF. Choose a single file.' };
    const combined = op.images ? [...Array.from(current || []), ...list] : list;
    if (combined.length > op.files) return { error: `Images to PDF accepts no more than ${op.files} images.` };
    const totalBytes = combined.reduce((total, file) => total + file.size, 0);
    if (!Number.isSafeInteger(totalBytes) || totalBytes > MAX_UPLOAD_BYTES) return { error: 'Selected PDF files exceed the 64 MiB processing limit.' };
    return { files: combined };
  }

  // Alt+↑ / Alt+↓ on an image row moves it one place (ARCH-5). Returns the new order, or null when nothing moves.
  function keyboardMove(event, files, index) {
    if (!event || !event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return null;
    event.preventDefault();
    const target = index + (event.key === 'ArrowUp' ? -1 : 1);
    const list = Array.from(files || []);
    if (target < 0 || target >= list.length) return null;
    [list[index], list[target]] = [list[target], list[index]];
    return list;
  }

  // Only the images operation reorders rows; the workbench uses this to attach the handler.
  function reordersRows(key) {
    return isOperation(key) && (operation(key).images === true || operation(key).files > 1);
  }

  // Tasks that take more than one file: the shell lets the picker select several and shows move controls.
  function acceptsBatch(key) {
    return isOperation(key) && operation(key).files > 1;
  }

  // The file picker's accept list for a slice task.
  function acceptFor(key) {
    if (!isOperation(key)) return '.pdf,application/pdf';
    if (operation(key).images) return IMAGE_ACCEPT;
    if (operation(key).documents) return '.md,.markdown,.txt,.html,.htm,text/markdown,text/plain,text/html';
    return '.pdf,application/pdf';
  }

  // The bar's download label after a result.
  function downloadLabel(key, name = '') {
    if (key === 'compare') return 'Download report';
    return /\.zip$/i.test(String(name)) ? 'Download ZIP' : 'Download PDF';
  }

  // The generic "Output preview" panel is hidden for slice tasks: the engine preview sits in the options (UX-8).
  function workbenchPreviewVisible(key) {
    return !isOperation(key);
  }

  // Runs one operation end to end: build, send, validate. Throws PdfSliceError on any failure.
  async function run(key, files, fetchImpl, apiUrl) {
    const request = buildRequest(key, files);
    return send(request, fetchImpl, apiUrl);
  }

  // Dock actions for a phase. Idle shows the one primary Run; after a result the primary becomes
  // Download (PDF) or Copy report (metadata). No other action is shown, so the screen stays within
  // the Button Limit together with the option controls.
  function dockFor(key, phase = 'idle') {
    const op = operation(key);
    if (phase !== 'result') return ['run'];
    if (op.result === 'compare') return ['copy', 'download'];
    return op.result === 'json' ? ['copy'] : ['download'];
  }

  // ----------------------------------------------------------------- DOM builders (lazy)

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function labelled(text, control) {
    const label = el('label', 'grid gap-1 text-xs font-semibold text-slate-600', text);
    label.append(control);
    return label;
  }

  function select(choices, value, onChange, disabled = false) {
    const node = el('select', 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800');
    for (const [choice, text] of choices) {
      const option = el('option', '', text);
      option.value = String(choice);
      node.append(option);
    }
    node.value = String(value);
    node.disabled = disabled;
    node.addEventListener('change', () => onChange(node.value));
    return node;
  }

  function numberInput(value, min, max, onInput) {
    const node = el('input', 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800');
    node.type = 'number';
    node.min = String(min);
    node.max = String(max);
    node.value = String(value);
    node.addEventListener('input', () => onInput(node.value));
    return node;
  }

  function textInput(value, maxLength, onInput) {
    const node = el('input', 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800');
    node.type = 'text';
    node.maxLength = maxLength;
    node.value = value;
    node.addEventListener('input', () => onInput(node.value));
    return node;
  }

  function note(text) {
    return el('p', 'text-xs leading-5 text-slate-500', text);
  }

  // Secondary disclosure for options that are rarely changed. Closed by default.
  function details(summaryText, children) {
    const node = el('details', 'rounded-lg border border-slate-200 bg-white p-3');
    node.append(el('summary', 'cursor-pointer text-sm font-semibold text-slate-700', summaryText), ...children);
    return node;
  }

  // In-text link button: not counted in the Button Limit (AGENTS.md).
  function linkButton(text, onClick) {
    const button = el('button', 'pdf-slice-link text-sm font-semibold text-indigo-700 underline', text);
    button.type = 'button';
    button.addEventListener('click', onClick);
    return button;
  }

  function segmented(label, choices, value, onPick) {
    const group = el('div', 'inline-flex overflow-hidden rounded-lg border border-slate-300');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', label);
    for (const [choice, text] of choices) {
      const button = el('button', 'px-3 py-2 text-sm', text);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(String(value) === String(choice)));
      button.addEventListener('click', () => onPick(choice));
      group.append(button);
    }
    const wrap = el('div', 'grid gap-1');
    wrap.append(el('span', 'text-xs font-semibold text-slate-600', label), group);
    return wrap;
  }

  // Tabs switch what the panel shows; like segmented toggles they are not counted in the Button Limit (AGENTS.md).
  function tabs(label, choices, value, onPick) {
    const list = el('div', 'pdf-slice-tabs flex flex-wrap gap-1 border-b border-slate-200');
    list.setAttribute('role', 'tablist');
    list.setAttribute('aria-label', label);
    for (const [choice, text] of choices) {
      const tab = el('button', 'pdf-slice-tab px-3 py-2 text-sm', text);
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(String(value) === String(choice)));
      tab.addEventListener('click', () => onPick(choice));
      list.append(tab);
    }
    return list;
  }

  function checkbox(text, checked, onChange) {
    const label = el('label', 'flex min-h-10 items-center gap-2 text-sm text-slate-700');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = Boolean(checked);
    box.addEventListener('change', () => onChange(box.checked));
    label.append(box, document.createTextNode(text));
    return label;
  }

  function textArea(value, maxLength, onInput, placeholder = '') {
    const node = el('textarea', 'min-h-40 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm font-normal text-slate-800');
    node.maxLength = maxLength;
    node.value = value;
    node.placeholder = placeholder;
    node.addEventListener('input', () => onInput(node.value));
    return node;
  }

  // A small drawn sheet: a grid of cells, each holding a page number or left empty.
  function sheetSchematic(columns, rows, cells, caption) {
    const figure = el('figure', 'pdf-slice-schematic m-0 grid gap-1');
    const sheet = el('div', 'pdf-slice-schematic-sheet');
    sheet.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
    sheet.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
    for (const cell of cells) sheet.append(el('span', cell == null ? 'pdf-slice-cell is-blank' : 'pdf-slice-cell', cell == null ? 'blank' : String(cell)));
    figure.append(sheet, el('figcaption', 'text-xs text-slate-600', caption));
    return figure;
  }

  // Preview sheets for watermark (page 1 and the first landscape page) and page numbers
  // (pages 1, 2 and the first selected page). Each sheet is a separate engine render.
  function previewSheetsFor(key, options) {
    if (key === 'watermark') return [[1, 'Page 1'], [0, 'First landscape page']];
    if (key === 'header-footer') return [[0, 'First stamped page']];
    if (key === 'bates') return [[1, 'First file, page 1']];
    if (key === 'documents') return [[1, 'Page 1']];
    const first = firstSelectedPage(options.pageRanges);
    const sheets = [[1, 'Page 1'], [2, 'Page 2']];
    if (first > 2) sheets.push([first, `Page ${first}, numbered`]);
    return sheets;
  }

  function previewCaption(key) {
    if (key === 'header-footer') return 'Preview · the first page in the range';
    if (key === 'bates') return 'Preview · page 1 of the first file';
    if (key === 'documents') return 'Preview · page 1';
    return key === 'watermark' ? 'Preview · page 1 and first landscape page' : 'Preview · pages 1, 2 and the first selected page';
  }

  // Renders the options for one operation into `container`. `ctx` supplies the current files and
  // hooks: notify() after any change, schedulePreview() and refreshFacts() for the preview and flatten facts.
  function renderOptions(key, container, ctx) {
    operation(key);
    const options = state(key);
    const change = () => ctx.notify();
    const changeAndPreview = () => { change(); if (ctx.schedulePreview) ctx.schedulePreview(key); };
    const pages = (label = 'Pages (blank = all)') => labelled(label, textInput(options.pageRanges, 4096, value => {
      options.pageRanges = value; changeAndPreview();
    }));
    container.replaceChildren();
    switch (key) {
      case 'rotate':
        container.append(
          labelled('Turn', select([[90, '90° right'], [180, '180°'], [270, '90° left']], options.angle, value => { options.angle = Number(value); change(); })),
          pages(),
        );
        break;
      case 'images-to-pdf':
        container.append(
          labelled('Page size', select([['a4', 'A4'], ['letter', 'Letter'], ['legal', 'Legal'], ['image', 'Same as image']], options.pageSize, value => { options.pageSize = value; change(); })),
          labelled('Orientation', select([['auto', 'Match each image'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], options.orientation, value => { options.orientation = value; change(); })),
          labelled('Fit', select([['contain', 'Fit inside margins'], ['cover', 'Fill page (crop)'], ['actual', 'Actual size (image DPI)']], options.fit, value => { options.fit = value; change(); })),
          labelled('Margin (0–50 mm)', numberInput(options.marginMm, 0, 50, value => { options.marginMm = Number(value); change(); })),
        );
        break;
      case 'metadata-view':
        break;
      case 'watermark': {
        container.append(segmented('Stamp', [['text', 'Text'], ['image', 'Image']], options.kind, value => { options.kind = value; renderOptions(key, container, ctx); changeAndPreview(); }));
        if (options.kind === 'text') {
          container.append(labelled('Text (up to 200 characters)', textInput(options.text, 200, value => { options.text = value; changeAndPreview(); })));
        } else {
          const picker = el('input', 'sr-only');
          picker.type = 'file';
          picker.accept = 'image/png,image/jpeg,.png,.jpg,.jpeg';
          picker.setAttribute('aria-label', 'Watermark image');
          picker.addEventListener('change', () => {
            options.imageFile = picker.files?.[0] || null;
            renderOptions(key, container, ctx);
            changeAndPreview();
          });
          const caption = options.imageFile
            ? `${options.imageFile.name} · ${Math.max(1, Math.round(options.imageFile.size / 1024))} KB chosen.`
            : 'PNG or JPEG, up to 8 MiB. No image chosen.';
          const row = el('div', 'flex flex-wrap items-center gap-3');
          row.append(linkButton('Choose image…', () => picker.click()), note(caption));
          container.append(row, picker);
        }
        container.append(
          labelled('Position', select(WATERMARK_POSITIONS, options.position, value => { options.position = value; changeAndPreview(); })),
          labelled('Opacity (5–100%)', numberInput(options.opacity, 5, 100, value => { options.opacity = Number(value); changeAndPreview(); })),
          details('Details', [
            labelled('Font size (8–144 pt)', numberInput(options.fontSize, 8, 144, value => { options.fontSize = Number(value); changeAndPreview(); })),
            labelled('Angle (−90 to 90°)', numberInput(options.angle, -90, 90, value => { options.angle = Number(value); changeAndPreview(); })),
            labelled('Color (#RRGGBB)', textInput(options.color, 7, value => { options.color = value; changeAndPreview(); })),
            pages(),
          ]),
          note('The watermark is page content, not a security control; it can be edited out.'),
        );
        break;
      }
      case 'page-numbers': {
        container.append(
          labelled('Format', select([['number', '1, 2, 3'], ['page', 'Page 1'], ['page-of-total', 'Page 1 of N'], ['roman-lower', 'i, ii, iii'], ['roman-upper', 'I, II, III'], ['custom', 'Custom…']], options.format, value => { options.format = value; renderOptions(key, container, ctx); changeAndPreview(); })),
        );
        if (options.format === 'custom') container.append(labelled('Template ({n} and {total} only)', textInput(options.template, 64, value => { options.template = value; changeAndPreview(); })));
        container.append(
          labelled('Start at', numberInput(options.start, 0, 9999, value => { options.start = Number(value); changeAndPreview(); })),
          labelled('Position', select([['bottom-center', 'Bottom center'], ['bottom-right', 'Bottom right'], ['bottom-left', 'Bottom left'], ['top-center', 'Top center'], ['top-right', 'Top right'], ['top-left', 'Top left']], options.position, value => { options.position = value; changeAndPreview(); })),
          pages('Number these pages (blank = all)'),
        );
        const count = el('label', 'flex items-center gap-2 text-sm text-slate-700');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = options.countSkipped;
        box.addEventListener('change', () => { options.countSkipped = box.checked; changeAndPreview(); });
        count.append(box, document.createTextNode('Count unnumbered pages'));
        container.append(details('Details', [
          labelled('Margin (0–50 mm)', numberInput(options.marginMm, 0, 50, value => { options.marginMm = Number(value); changeAndPreview(); })),
          labelled('Font size (6–36 pt)', numberInput(options.fontSize, 6, 36, value => { options.fontSize = Number(value); changeAndPreview(); })),
          count,
          note('Example: with pages 1–2 left out and the box unchecked, page 3 shows “1”.'),
        ]));
        break;
      }
      case 'resize-pages':
        container.append(
          labelled('New size', select([['a4', 'A4 (210 × 297 mm)'], ['a5', 'A5'], ['letter', 'Letter'], ['legal', 'Legal'], ['tabloid', 'Tabloid'], ['custom', 'Custom']], options.preset, value => { options.preset = value; renderOptions(key, container, ctx); change(); })),
          labelled('Orientation', select([['keep', 'Keep each page’s'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], options.orientation, value => { options.orientation = value; change(); })),
          segmented('Content', [['scale', 'Scale to fit'], ['canvas', 'Change canvas only']], options.mode, value => { options.mode = value; renderOptions(key, container, ctx); change(); }),
        );
        if (options.preset === 'custom') {
          container.append(
            labelled('Width', textInput(options.width, 9, value => { options.width = value; change(); })),
            labelled('Height', textInput(options.height, 9, value => { options.height = value; change(); })),
            labelled('Unit', select([['mm', 'mm'], ['in', 'in'], ['pt', 'pt']], options.unit, value => { options.unit = value; change(); })),
          );
        }
        if (options.mode === 'canvas') container.append(labelled('Anchor', select(ANCHORS.map(value => [value, value.replace(/-/g, ' ')]), options.anchor, value => { options.anchor = value; change(); })));
        container.append(
          pages(),
          note('Scale to fit shrinks or enlarges content proportionally and centers it. Change canvas keeps content at 100%; trimmed content stays in the file.'),
        );
        break;
      case 'grayscale':
        container.append(
          labelled('Method', select([['vector', 'Keep text and vectors (recommended)'], ['raster', 'Rasterize pages']], options.method, value => { options.method = value; renderOptions(key, container, ctx); change(); })),
          labelled('Rasterize resolution', select([[150, '150 DPI'], [300, '300 DPI']], options.dpi, value => { options.dpi = Number(value); change(); }, options.method !== 'raster')),
          note('Keep text and vectors converts colors and images in place, and text stays selectable. If the file uses color features it cannot convert safely, it stops and offers Rasterize. Rasterize turns each page into a gray image: text is no longer selectable and the file may grow.'),
        );
        break;
      case 'flatten': {
        container.append(labelled('Flatten', select([['all', 'Forms and annotations'], ['forms', 'Forms only'], ['annotations', 'Annotations only']], options.scope, value => { options.scope = value; change(); })));
        container.append(el('div', 'rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900', 'This can’t be undone in the new copy. Fields stop being editable and comments can’t be moved or deleted. Your original stays unchanged.'));
        if (options.signed) {
          const count = Math.max(1, Number(options.signatureFields) || 1);
          const headline = count === 1 ? 'This PDF has a signed signature field' : `This PDF has ${count} signed signature fields`;
          const warning = el('div', 'rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900');
          warning.setAttribute('role', 'alert');
          warning.append(el('strong', '', headline), document.createTextNode(count === 1 ? ' Flattening invalidates the signature; its appearance stays but it no longer verifies.' : ' Flattening invalidates these signatures; their appearance stays but they no longer verify.'));
          const ack = el('label', 'mt-2 flex min-h-10 items-center gap-2 text-sm text-slate-800');
          const box = el('input');
          box.type = 'checkbox';
          box.checked = options.acknowledge;
          box.addEventListener('change', () => { options.acknowledge = box.checked; change(); });
          ack.append(box, document.createTextNode('I understand the signature will no longer be valid'));
          warning.append(ack);
          container.append(warning);
        }
        if (ctx.refreshFacts) ctx.refreshFacts(key);
        break;
      }
      case 'n-up': renderNupOptions(options, container, changeAndPreview, change); break;
      case 'booklet': renderBookletOptions(options, container, ctx, change); break;
      case 'crop-margins': renderCropOptions(key, options, container, ctx, change); break;
      case 'interleave': renderInterleaveOptions(options, container, ctx, change); break;
      case 'header-footer': renderHeaderFooterOptions(key, options, container, ctx, changeAndPreview); break;
      case 'bates': renderBatesOptions(options, container, ctx, changeAndPreview); break;
      case 'compare': renderCompareOptions(options, container, ctx, change); break;
      case 'documents': renderDocumentOptions(key, options, container, ctx, changeAndPreview); break;
      default:
        break;
    }
    if (needsPageCounts(key) && ctx.loadFacts) ctx.loadFacts(key);
    if (OPERATIONS[key].preview && key !== 'watermark' && key !== 'page-numbers') {
      const sheets = el('div', 'pdf-slice-sheets flex flex-wrap items-end gap-3');
      sheets.id = 'pdf-slice-preview';
      container.append(el('p', 'text-xs font-semibold text-slate-600', previewCaption(key)), sheets);
    }
    if (key === 'watermark' || key === 'page-numbers') {
      const sheets = el('div', 'pdf-slice-sheets flex flex-wrap items-end gap-3');
      sheets.id = 'pdf-slice-preview';
      container.append(el('p', 'text-xs font-semibold text-slate-600', previewCaption(key)), sheets);
    }
  }

  // ------------------------------------------------------------ tools batch 1 option panels

  function numberField(text, value, min, max, assign, after) {
    return labelled(text, numberInput(value, min, max, raw => { assign(Number(raw)); after(); }));
  }

  function renderNupOptions(options, container, changeAndPreview, change) {
    const redraw = () => { change(); drawNupPreview(options, preview); };
    container.append(
      labelled('Pages per sheet', select([[2, '2'], [4, '4'], [6, '6'], [9, '9']], options.perSheet, value => { options.perSheet = Number(value); redraw(); })),
      labelled('Order', select([['across', 'Across, then down'], ['down', 'Down, then across']], options.order, value => { options.order = value; redraw(); })),
      labelled('Sheet size', select([['a4', 'A4'], ['letter', 'Letter'], ['source', 'Same as the first page']], options.sheet, value => { options.sheet = value; change(); })),
      labelled('Orientation', select([['auto', 'Automatic'], ['portrait', 'Portrait'], ['landscape', 'Landscape']], options.orientation, value => { options.orientation = value; change(); })),
      details('Details', [
        numberField('Gap between pages (0–20 mm)', options.gapMm, 0, 20, value => { options.gapMm = value; }, change),
        checkbox('Draw a border round each page', options.borders, value => { options.borders = value; change(); }),
        labelled('Pages (blank = all)', textInput(options.pageRanges, 4096, value => { options.pageRanges = value; change(); })),
      ]),
    );
    const preview = el('div', 'pdf-slice-sheets flex flex-wrap items-end gap-3');
    container.append(el('p', 'text-xs font-semibold text-slate-600', 'Preview · the first two sheets'), preview);
    drawNupPreview(options, preview);
  }

  function drawNupPreview(options, host) {
    host.replaceChildren(...nupSheets(options.perSheet * 2, options.perSheet, options.order).map((sheet, index) =>
      sheetSchematic(sheet.columns, sheet.rows, sheet.cells, `Sheet ${index + 1}`)));
  }

  function renderBookletOptions(options, container, ctx, change) {
    const rerender = () => { change(); if (ctx.rerender) ctx.rerender(); };
    container.append(
      segmented('Binding edge', [['left', 'Left'], ['right', 'Right']], options.binding, value => { options.binding = value; rerender(); }),
      labelled('Sheet', select([['a4', 'A4 landscape'], ['letter', 'Letter landscape']], options.sheet, value => { options.sheet = value; change(); })),
      labelled('Printing', select([['duplex', 'Double-sided printer'], ['fronts_then_backs', 'Fronts, then backs (two PDFs in a ZIP)']], options.printing, value => { options.printing = value; change(); })),
    );
    const file = ctx.files?.()[0];
    const pages = pageCountFor(file);
    if (!file) { container.append(note('Choose a PDF to see the sheets.')); return; }
    if (pages == null) { container.append(note('Reading the page count…')); return; }
    const plan = bookletPlan(pages, options.binding);
    container.append(el('p', 'text-sm font-semibold text-slate-700',
      `${pages} page${pages === 1 ? '' : 's'} → ${plan.sheets.length} sheet${plan.sheets.length === 1 ? '' : 's'}, printed on both sides · `
      + (plan.blanks ? `${plan.blanks} blank page${plan.blanks === 1 ? '' : 's'} added to make a multiple of 4` : 'no blank pages needed')));
    const preview = el('div', 'pdf-slice-sheets flex flex-wrap items-end gap-3');
    const first = plan.sheets[0];
    preview.append(sheetSchematic(2, 1, first.front, 'Sheet 1 · front'), sheetSchematic(2, 1, first.back, 'Sheet 1 · back'));
    container.append(preview, note('Fold the printed stack in half and staple along the fold.'));
  }

  function renderCropOptions(key, options, container, ctx, change) {
    const rerender = () => { change(); if (ctx.rerender) ctx.rerender(); };
    container.append(segmented('Crop', [['detect', 'Detect white space'], ['fixed', 'Fixed margins']], options.mode, value => { options.mode = value; rerender(); }));
    if (options.mode === 'detect') {
      container.append(
        numberField('Keep a margin of (0–50 mm)', options.keepMarginMm, 0, 50, value => { options.keepMarginMm = value; }, change),
        checkbox('Use the same box on all pages', options.uniform, value => { options.uniform = value; change(); }),
      );
    } else {
      const grid = el('div', 'grid grid-cols-2 gap-3 sm:grid-cols-4');
      for (const [side, text] of [['top', 'Top'], ['right', 'Right'], ['bottom', 'Bottom'], ['left', 'Left']]) {
        grid.append(numberField(`${text} (mm)`, options[side], 0, 200, value => { options[side] = value; }, change));
      }
      container.append(grid);
    }
    container.append(
      labelled('Pages (blank = all)', textInput(options.pageRanges, 4096, value => { options.pageRanges = value; change(); })),
      note('Cropping hides the margins; the hidden content stays in the file. To remove content, use Redact in the PDF editor.'),
    );
    if (options.mode === 'detect') {
      const boxes = options.boxesKey === fileKey(ctx.files?.()[0]) ? options.boxes : null;
      if (boxes?.union_box) {
        const box = boxes.union_box;
        const mm = value => Math.round(value * 25.4 / 72);
        container.append(el('p', 'text-sm text-slate-700', `Content found: ${mm(box.x1 - box.x0)} × ${mm(box.y1 - box.y0)} mm across the pages read.`));
      } else if (boxes) {
        container.append(note('These pages look blank, so there is nothing to crop to.'));
      }
      if (ctx.loadBoxes) ctx.loadBoxes(key);
    }
  }

  function renderInterleaveOptions(options, container, ctx, change) {
    const rerender = () => { change(); if (ctx.rerender) ctx.rerender(); };
    const [a, b] = ctx.files?.() || [];
    container.append(
      el('p', 'text-sm text-slate-700', `A: ${a ? a.name : 'choose the first PDF'} · B: ${b ? b.name : 'choose the second PDF'}`),
      labelled('Order of B', select([['as-is', 'As is'], ['reversed', 'Reversed (scanned back to front)']], options.reverseB ? 'reversed' : 'as-is', value => { options.reverseB = value === 'reversed'; rerender(); })),
      labelled('When the lengths differ', select([['append', 'Add the rest at the end'], ['stop', 'Stop at the shorter file']], options.uneven, value => { options.uneven = value; rerender(); })),
    );
    const [aPages, bPages] = [pageCountFor(a), pageCountFor(b)];
    if (aPages == null || bPages == null) {
      container.append(note(a && b ? 'Reading the page counts…' : 'Output order: A1, B1, A2, B2, …'));
      return;
    }
    const order = interleaveOrder(aPages, bPages, options.reverseB, options.uneven);
    const shown = order.slice(0, MAX_ORDER_LINE_ITEMS).join(', ') + (order.length > MAX_ORDER_LINE_ITEMS ? ', …' : '');
    container.append(el('p', 'text-sm font-semibold text-slate-700', `Output order: ${shown} · ${order.length} pages`));
  }

  function renderHeaderFooterOptions(key, options, container, ctx, changeAndPreview) {
    const rerender = () => { if (ctx.rerender) ctx.rerender(); else renderOptions(key, container, ctx); };
    container.append(tabs('Band', [['header', 'Header'], ['footer', 'Footer']], options.band, value => { options.band = value; rerender(); }));
    const band = options[options.band];
    const row = el('div', 'grid gap-3 sm:grid-cols-3');
    for (const [slot, text] of [['left', 'Left'], ['centre', 'Centre'], ['right', 'Right']]) {
      row.append(labelled(text, textInput(band[slot], MAX_SLOT_CHARS, value => { band[slot] = value; changeAndPreview(); })));
    }
    container.append(row, note('Tokens: {n} page number · {total} page count · {date} today’s date · {file} file name.'));
    container.append(
      labelled('Date format', select(DATE_FORMATS, options.dateFormat, value => { options.dateFormat = value; changeAndPreview(); })),
      labelled('Pages', select([['all', 'All pages'], ['skip-first', 'All pages, skip page 1'], ['custom', 'Custom…']], options.range, value => { options.range = value; rerender(); changeAndPreview(); })),
    );
    if (options.range === 'custom') container.append(labelled('Pages to stamp', textInput(options.pageRanges, 4096, value => { options.pageRanges = value; changeAndPreview(); })));
    container.append(details('Details', [
      numberField('Font size (6–36 pt)', options.fontSize, 6, 36, value => { options.fontSize = value; }, changeAndPreview),
      labelled('Colour (#RRGGBB)', textInput(options.color, 7, value => { options.color = value; changeAndPreview(); })),
      numberField('Margin (0–50 mm)', options.marginMm, 0, 50, value => { options.marginMm = value; }, changeAndPreview),
    ]));
  }

  function renderBatesOptions(options, container, ctx, changeAndPreview) {
    const refreshRanges = () => { changeAndPreview(); drawBatesRanges(options, ranges, ctx); };
    const row = el('div', 'grid gap-3 sm:grid-cols-4');
    row.append(
      labelled('Prefix', textInput(options.prefix, MAX_BATES_AFFIX_CHARS, value => { options.prefix = value; refreshRanges(); })),
      labelled('Start at', numberInput(options.start, 0, MAX_BATES_START, value => { options.start = Number(value); refreshRanges(); })),
      labelled('Digits', numberInput(options.digits, 1, MAX_BATES_DIGITS, value => { options.digits = Number(value); refreshRanges(); })),
      labelled('Suffix', textInput(options.suffix, MAX_BATES_AFFIX_CHARS, value => { options.suffix = value; refreshRanges(); })),
    );
    container.append(row, labelled('Position', select(BATES_POSITIONS, options.position, value => { options.position = value; changeAndPreview(); })));
    container.append(details('Details', [
      numberField('Font size (6–24 pt)', options.fontSize, 6, 24, value => { options.fontSize = value; }, changeAndPreview),
      numberField('Margin (0–50 mm)', options.marginMm, 0, 50, value => { options.marginMm = value; }, changeAndPreview),
    ]));
    const ranges = el('ol', 'pdf-slice-ranges grid gap-1 text-sm text-slate-700');
    container.append(el('p', 'text-xs font-semibold text-slate-600', 'Numbers per file, in the order above'), ranges);
    drawBatesRanges(options, ranges, ctx);
    container.append(note('You get a ZIP: each PDF numbered with -bates added to its name, and bates-index.csv listing each file’s first and last number.'));
  }

  function drawBatesRanges(options, host, ctx) {
    const files = ctx.files?.() || [];
    host.replaceChildren();
    if (!files.length) { host.append(el('li', 'text-slate-500', 'Choose the PDFs to number, in order.')); return; }
    const ranges = batesRanges(files, options);
    files.forEach((file, index) => {
      const range = ranges?.[index];
      host.append(el('li', '', range ? `${index + 1}. ${file.name} · ${batesLabel(options, range.first)} – ${batesLabel(options, range.last)}` : `${index + 1}. ${file.name} · ${pageCountUnreadable(file) ? 'page count unknown' : 'reading pages…'}`));
    });
  }

  function renderCompareOptions(options, container, ctx, change) {
    const [oldFile, newFile] = ctx.files?.() || [];
    container.append(
      el('p', 'text-sm text-slate-700', `Old: ${oldFile ? oldFile.name : 'choose the earlier PDF'} · New: ${newFile ? newFile.name : 'choose the later PDF'}`),
      labelled('Spaces', select([['exact', 'Compare spaces exactly'], ['ignore', 'Ignore spaces']], options.whitespace, value => { options.whitespace = value; change(); })),
      note('Move a file up or down in the list to swap old and new.'),
    );
  }

  function renderDocumentOptions(key, options, container, ctx, changeAndPreview) {
    const files = ctx.files?.() || [];
    if (!files.length) {
      container.append(
        labelled('Or paste text', textArea(options.text, MAX_DOCUMENT_TEXT_BYTES, value => { options.text = value; changeAndPreview(); }, '# Title\n\nWrite or paste Markdown, plain text or HTML.')),
        labelled('Pasted text is', select([['markdown', 'Markdown'], ['text', 'Plain text'], ['html', 'HTML']], options.sourceFormat, value => { options.sourceFormat = value; changeAndPreview(); })),
      );
    }
    container.append(
      labelled('Page', select([['a4', 'A4'], ['letter', 'Letter']], options.page, value => { options.page = value; changeAndPreview(); })),
      details('Details', [
        numberField('Margin (10–40 mm)', options.marginMm, 10, 40, value => { options.marginMm = value; }, changeAndPreview),
        numberField('Font size (9–14 pt)', options.fontSize, 9, 14, value => { options.fontSize = value; }, changeAndPreview),
        checkbox('Page numbers', options.pageNumbers, value => { options.pageNumbers = value; changeAndPreview(); }),
        checkbox('Table of contents from the headings', options.toc, value => { options.toc = value; changeAndPreview(); }),
      ]),
      note('Tables and raw HTML are shown as plain text. Links stay as text.'),
    );
  }

  // Inspect PDF tabs (approved UI research §1): Document, Pages, Fonts, Attachments, Security.
  const INSPECT_TABS = [['document', 'Document'], ['pages', 'Pages'], ['fonts', 'Fonts'], ['attachments', 'Attachments'], ['security', 'Security']];
  let inspectTab = 'document';

  // Compare result: Text changes (default) and Visual tabs, changed-page links and the line diff.
  function renderComparison(report, host, ctx) {
    const options = state('compare');
    host.replaceChildren();
    const summary = report.equal ? 'No text changes between the two PDFs.'
      : `${report.stats.changed_pages} page${report.stats.changed_pages === 1 ? '' : 's'} changed · ${report.stats.lines_added} lines added · ${report.stats.lines_removed} lines removed`;
    host.append(el('p', 'text-sm font-semibold text-slate-800', summary));
    host.append(tabs('Comparison view', [['text', 'Text changes'], ['visual', 'Visual']], options.tab, value => { options.tab = value; renderComparison(report, host, ctx); }));
    const changed = report.pages.filter(page => page.status !== 'same');
    if (changed.length) {
      const links = el('div', 'flex flex-wrap items-center gap-3');
      links.append(el('span', 'text-xs font-semibold text-slate-600', 'Changed pages:'));
      changed.forEach((page, index) => links.append(linkButton(page.new_page ? `Page ${page.new_page}` : `Old page ${page.old_page}`, () => {
        options.page = index;
        options.visualOld = page.old_page || 1;
        options.visualNew = page.new_page || 1;
        renderComparison(report, host, ctx);
      })));
      host.append(links);
    }
    if (options.tab === 'visual') {
      renderVisualTab(options, host, ctx);
      return;
    }
    const page = changed[Math.min(options.page, changed.length - 1)];
    if (!page) return;
    host.append(el('h3', 'mt-2 text-sm font-bold text-slate-800', pageLabel(page)));
    if (page.status !== 'changed') {
      host.append(note(page.status === 'added' ? 'This page is only in the new PDF.' : 'This page is only in the old PDF.'));
      return;
    }
    const list = el('ol', 'pdf-slice-diff grid gap-0 font-mono text-xs');
    let shown = 0;
    for (const row of page.rows) {
      if (shown >= MAX_DIFF_ROWS_SHOWN) break;
      if (row.op === 'delete' || row.op === 'change') { list.append(el('li', 'pdf-slice-diff-del', `− ${row.left ?? ''}`)); shown += 1; }
      if (row.op === 'insert' || row.op === 'change') { list.append(el('li', 'pdf-slice-diff-add', `+ ${row.right ?? ''}`)); shown += 1; }
      if (row.op === 'equal') { list.append(el('li', 'pdf-slice-diff-same', `  ${row.right ?? ''}`)); shown += 1; }
    }
    host.append(list);
    if (report.spans_omitted) host.append(note('Some long lines are shown without word-level detail.'));
  }

  function renderVisualTab(options, host, ctx) {
    const pickers = el('div', 'flex flex-wrap gap-3');
    const figure = el('div', 'pdf-slice-sheets');
    const load = () => { if (ctx.loadPageImage) ctx.loadPageImage(options.visualOld, options.visualNew, figure); };
    pickers.append(
      labelled('Old page', numberInput(options.visualOld, 1, 2000, value => { options.visualOld = Number(value); load(); })),
      labelled('New page', numberInput(options.visualNew, 1, 2000, value => { options.visualNew = Number(value); load(); })),
    );
    host.append(pickers, figure, note('Changed areas are tinted. Old is on the left, new on the right.'));
    load();
  }

  // Fetches one side-by-side page image for the Visual tab. A newer request aborts the previous one, like the preview,
  // and a stale image that still arrives is dropped; nothing is cached.
  let pageImageGeneration = 0;
  let pageImageController = null;
  async function loadPageImage(files, oldPage, newPage, host, fetchImpl = fetch, apiUrl = path => path) {
    const generation = ++pageImageGeneration;
    pageImageController?.abort();
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    pageImageController = controller;
    host.replaceChildren(el('p', 'text-sm text-slate-500', 'Rendering the pages…'));
    try {
      const request = buildPageImageRequest(files, oldPage, newPage);
      const response = await fetchImpl(apiUrl(request.endpoint), { method: 'POST', body: request.form, signal: controller?.signal });
      if (generation !== pageImageGeneration) return;
      if (!response.ok) {
        const refusal = await readRefusal(response);
        host.replaceChildren(el('p', 'text-sm text-rose-700', refusal.message));
        return;
      }
      const contentType = String(response.headers?.get?.('content-type') || '').split(';', 1)[0].trim().toLowerCase();
      const blob = await response.blob();
      if (generation !== pageImageGeneration) return;
      if (contentType !== 'image/png' || blob.size === 0 || blob.size > MAX_COMPARE_IMAGE_BYTES) throw new PdfSliceError('The page images could not be shown.');
      clearPreviewUrls();
      host.replaceChildren(sheetFigure(blob, `Old page ${oldPage} · new page ${newPage}`));
    } catch (error) {
      if (error?.name === 'AbortError') return;
      if (generation === pageImageGeneration) host.replaceChildren(el('p', 'text-sm text-rose-700', error?.message || 'The page images could not be shown.'));
    }
  }

  // Crop margins, detect mode: the content box report for the chosen pages. Kept per file; refetched on change.
  async function loadContentBoxes(files, fetchImpl = fetch, apiUrl = path => path) {
    const options = state('crop-margins');
    const file = Array.from(files || [])[0];
    if (!file || !isPdfName(file.name) || options.mode !== 'detect') return false;
    const key = fileKey(file);
    if (options.boxesKey === key) return false;
    options.boxesKey = key;
    options.boxes = null;
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('options', JSON.stringify({ blank: options.blank, page_ranges: validPageRanges(options.pageRanges) ? options.pageRanges : '' }));
    const response = await fetchImpl(apiUrl('/api/pdf/content-boxes'), { method: 'POST', body: form });
    if (!response.ok || options.boxesKey !== key) return false;
    const report = await response.json();
    if (!report || !Array.isArray(report.pages)) return false;
    options.boxes = report;
    return true;
  }

  // Facts line for the file row (flatten only): empty until a file's facts are known.
  function factsLine(key) {
    if (key !== 'flatten') return '';
    const options = state('flatten');
    if (!options.factsKey) return '';
    return `${options.fields} field${options.fields === 1 ? '' : 's'} · ${options.annotations} annotation${options.annotations === 1 ? '' : 's'}`;
  }

  function renderJsonReport(report, host, ctx) {
    const table = (rows, headers) => {
      const wrap = el('div', 'overflow-x-auto');
      const node = el('table', 'w-full text-sm');
      if (headers) {
        const head = el('tr');
        for (const label of headers) head.append(el('th', 'text-left text-xs uppercase text-slate-500 p-1', label));
        node.append(head);
      }
      for (const [left, right, absent] of rows) {
        const row = el('tr');
        row.append(el('td', 'p-1 align-top text-slate-600', left));
        row.append(el('td', absent ? 'p-1 align-top italic text-slate-500' : 'p-1 align-top break-all text-slate-800', right));
        node.append(row);
      }
      wrap.append(node);
      return wrap;
    };
    host.replaceChildren();
    if (isComparison(report)) { renderComparison(report, host, ctx || {}); return; }
    // The five tabs appear when the report carries the batch 1 fields; older reports show Document and Pages together.
    const tabbed = Array.isArray(report.fonts);
    const tab = tabbed ? inspectTab : 'all';
    if (tabbed) host.append(tabs('Report section', INSPECT_TABS, tab, value => { inspectTab = value; renderJsonReport(report, host, ctx); }));
    if (tab === 'document' || tab === 'all') {
      host.append(el('h3', 'text-sm font-bold text-slate-800', 'Document information'));
      const docRows = report.docinfo.map(entry => {
        const present = entry.present && entry.value !== null && entry.value !== '';
        const value = present ? `${entry.value}${entry.truncated ? ' … (shortened)' : ''}` : 'Not set';
        return [entry.label, value, !present];
      });
      host.append(table(docRows, ['Field', 'Value']));
      host.append(el('h3', 'mt-4 text-sm font-bold text-slate-800', 'XMP metadata'));
      if (report.xmp.present && report.xmp.entries.length) {
        host.append(table(report.xmp.entries.map(entry => [entry.name, `${entry.value}${entry.truncated ? ' … (shortened)' : ''}`, false])));
      } else {
        host.append(note('No XMP metadata packet.'));
      }
    }
    if (tab === 'pages' || tab === 'all') {
      host.append(el('h3', 'mt-4 text-sm font-bold text-slate-800', 'Pages and structure'));
      const sizes = report.page_sizes.map(group => `${group.count} × ${Math.round(group.width_pt * 25.4 / 72)} × ${Math.round(group.height_pt * 25.4 / 72)} mm${group.rotate ? ` (rotate ${group.rotate})` : ''}`);
      host.append(table([
        ['Pages', String(report.page_count), false],
        ['PDF version', report.pdf_version, false],
        ['Page sizes', sizes.length ? sizes.join(' · ') + (report.other_count ? ` · ${report.other_count} more` : '') : 'Not available', !sizes.length],
        ['Form fields', `${report.forms.fields}${report.forms.signed ? ' (signed)' : ''}`, false],
        ['Annotations', String(report.annotations), false],
        ['XFA forms', report.forms.xfa ? 'Yes' : 'No', false],
        ['Encrypted', report.encrypted ? 'Yes' : 'No', false],
      ]));
    }
    if (tab === 'fonts') {
      if (report.fonts.length) host.append(table(report.fonts.map(font => [font.name, `${font.subtype} · ${font.embedded ? (font.subset ? 'embedded subset' : 'embedded') : 'not embedded'} · pages ${font.pages}`, !font.embedded]), ['Font', 'Details']));
      else host.append(note('No fonts are used.'));
      if (report.fonts_truncated) host.append(note('Only the first 500 fonts are listed.'));
    }
    if (tab === 'attachments') {
      const items = Array.isArray(report.attachments) ? report.attachments : [];
      if (items.length) host.append(table(items.map(item => [item.name, sizeText(item.size), item.size == null]), ['File', 'Size']));
      else host.append(note('No attached files.'));
      host.append(note('Attached files are listed by name and size only. OfficeKit never opens them.'));
    }
    if (tab === 'security') {
      host.append(table([
        ['Encrypted', report.encrypted ? 'Yes' : 'No', false],
        ...permissionLines(report).map(line => { const [label, value] = line.split(': '); return [label, value, false]; }),
        ['JavaScript present', report.javascript ? 'Yes' : 'No', false],
      ]));
      if (report.javascript) host.append(note('This PDF contains JavaScript. OfficeKit never runs it.'));
    }
    host.append(note(report.truncated ? 'Some values were shortened to 2,000 characters. Nothing is changed or saved.' : 'Nothing is changed or saved.'));
    if (ctx && typeof ctx.onRemoveMetadata === 'function') {
      host.append(linkButton('Remove metadata…', () => ctx.onRemoveMetadata()));
    }
  }

  const previewState = { timer: null, controller: null, urls: [] };

  function clearPreviewUrls() {
    for (const url of previewState.urls) URL.revokeObjectURL(url);
    previewState.urls = [];
  }

  function sheetFigure(blob, caption) {
    const url = URL.createObjectURL(blob);
    previewState.urls.push(url);
    const figure = el('figure', 'pdf-slice-sheet m-0 grid gap-1');
    const image = el('img', 'max-h-72 rounded-lg border border-slate-200 bg-white');
    image.alt = `Engine preview: ${caption}`;
    image.src = url;
    figure.append(image, el('figcaption', 'text-xs text-slate-600', caption));
    return figure;
  }

  // Debounced preview for watermark and page numbers. Stale responses are aborted, never shown.
  // A sheet the engine refuses (for example no landscape page) is skipped; the others still show.
  function schedulePreview(key, files, ctx, fetchImpl = fetch, apiUrl = path => path) {
    if (!OPERATIONS[key] || !OPERATIONS[key].preview) return;
    window.clearTimeout(previewState.timer);
    previewState.controller?.abort();
    previewState.timer = window.setTimeout(async () => {
      const host = document.getElementById('pdf-slice-preview');
      if (!host) return;
      const message = validate(key, files);
      if (message) { clearPreviewUrls(); host.replaceChildren(); return; }
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      previewState.controller = controller;
      try {
        const options = state(key);
        const pageRanges = options.pageRanges;
        let rangeRefusalShown = false;
        const sheets = previewSheetsFor(key, options);
        const results = await Promise.all(sheets.map(async ([page, caption]) => {
          const request = buildPreviewRequest(key, files, options, page);
          const response = await fetchImpl(apiUrl(request.endpoint), { method: 'POST', body: request.form, signal: controller?.signal });
          if (!response.ok) {
            const refusal = await readRefusal(response);
            if (refusal.code === 'page_selection_out_of_range' && state(key).pageRanges === pageRanges && showPageRangeError(refusal.message)) {
              rangeRefusalShown = true;
              const runButton = document.getElementById('pdf-workbench-run');
              if (runButton) runButton.disabled = true;
              const status = document.getElementById('pdf-workbench-status');
              if (status) {
                status.textContent = 'Correct the page selection to continue.';
                status.setAttribute('role', 'alert');
                status.setAttribute('data-officekit-no-bug-report', '');
              }
            }
            return null;
          }
          const contentType = String(response.headers?.get?.('content-type') || '').split(';', 1)[0].trim().toLowerCase();
          const declared = Number(response.headers?.get?.('content-length') || 0);
          const blob = await response.blob();
          if (contentType !== 'image/png' || blob.size === 0 || blob.size > MAX_PREVIEW_BYTES || (declared && declared > MAX_PREVIEW_BYTES)) return null;
          return { blob, caption, overlap: validOverlapList(response.headers?.get?.('x-officekit-overlap-pages') || '') };
        }));
        const shown = results.filter(Boolean);
        clearPreviewUrls();
        host.replaceChildren();
        if (!shown.length && !rangeRefusalShown) {
          host.append(el('p', 'text-sm text-rose-700', 'The preview could not be created. Check the file and settings.'));
        } else {
          host.append(...shown.map(result => sheetFigure(result.blob, result.caption)));
        }
        const overlap = shown.map(result => result.overlap).find(Boolean);
        if (overlap) host.append(el('p', 'text-xs text-amber-800', `Content may sit under the number on pages ${overlap}. Move the number or create anyway.`));
      } catch (error) {
        if (error?.name === 'AbortError') return;
        host.replaceChildren(el('p', 'text-sm text-rose-700', 'The preview could not be created. Check the file and settings.'));
      } finally {
        if (ctx && typeof ctx.previewDone === 'function') ctx.previewDone(key);
      }
    }, PREVIEW_DELAY_MS);
  }

  // Shows a typed refusal next to the options. Codes are the only thing read from the body.
  function showError(key, error, ctx) {
    const host = document.getElementById('pdf-slice-message');
    if (!host) return;
    host.replaceChildren();
    const box = el('div', 'rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900');
    box.setAttribute('role', 'alert');
    if ((key === 'metadata-view' || (BATCH_ONE.has(key) && error?.code)) && Number(error?.status) === 422) box.setAttribute('data-officekit-no-bug-report', '');
    box.textContent = error?.message || GENERIC_FAILURE;
    host.append(box);
    if (error?.code === 'grayscale_needs_raster' && ctx && typeof ctx.onRasterize === 'function') {
      const button = el('button', 'mt-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800', 'Rasterize instead');
      button.type = 'button';
      button.addEventListener('click', () => ctx.onRasterize());
      box.append(button);
    }
    if (error?.code === 'signature_ack_required' && ctx && typeof ctx.onAcknowledgeNeeded === 'function') ctx.onAcknowledgeNeeded();
  }

  function clearMessage() {
    const host = document.getElementById('pdf-slice-message');
    if (host) host.replaceChildren();
  }

  // Forgets the file facts for flatten (for example after the file list is emptied). Scope is kept.
  function clearFlattenFacts() {
    Object.assign(state('flatten'), { factsKey: '', fields: 0, annotations: 0, signed: false, signatureFields: 0, acknowledge: false });
  }

  // Facts for flatten (field counts and whether a signed field exists). Resolves true only when
  // the facts changed, so the caller re-renders once; stale results are dropped.
  async function loadFlattenFacts(files, fetchImpl = fetch, apiUrl = path => path) {
    const options = state('flatten');
    const file = Array.from(files || [])[0];
    if (!file || !isPdfName(file.name)) return false;
    const factsKey = `${file.name}:${file.size}`;
    if (options.factsKey === factsKey) return false;
    const form = new FormData();
    form.append('file', file, file.name);
    const response = await fetchImpl(apiUrl('/api/pdf/inspections'), { method: 'POST', body: form });
    if (!response.ok) return false;
    const report = parseInspection(await response.json());
    if (states.flatten !== options) return false;
    options.factsKey = factsKey;
    options.fields = report.forms.fields;
    options.annotations = report.annotations;
    options.signed = report.forms.signed;
    options.signatureFields = Number(report.forms.signature_fields) || 0;
    options.acknowledge = false;
    return true;
  }

  // ----------------------------------------------------------------- workbench glue
  // The shell is built by index.html for each call and carries the current tool, files and hooks:
  //   tool, files, url(path), fetch, changed(), rerender(), refresh(), openTool(tool), status(msg, isError),
  //   busy(on), clearOutput(), setOutput(blob, name), phase('idle'|'result'), report(report).

  function contextFor(shell) {
    return {
      notify: () => shell.changed(),
      schedulePreview: key => schedulePreview(key, shell.files, contextFor(shell), shell.fetch, shell.url),
      refreshFacts: () => {
        if (!shell.files.length) { clearFlattenFacts(); return; }
        loadFlattenFacts(shell.files, shell.fetch, shell.url).then(changed => {
          if (changed) shell.rerender();
        }).catch(() => { /* Facts are advisory; the server still checks signed fields. */ });
      },
      onRasterize: () => { state('grayscale').method = 'raster'; shell.rerender(); },
      onAcknowledgeNeeded: () => {
        // The server found a signed field the client did not know about: show the confirmation now.
        Object.assign(state('flatten'), { signed: true, acknowledge: false });
        shell.rerender();
      },
      onRemoveMetadata: () => shell.openTool('metadata'),
      previewDone: () => {},
      files: () => Array.from(shell.files || []),
      rerender: () => shell.rerender(),
      // Page counts for booklet, interleave, Bates and "skip page 1"; one re-render when they arrive.
      loadFacts: () => {
        if (!shell.files.length) return;
        loadPageCounts(shell.files, shell.fetch, shell.url).then(changed => {
          if (changed) shell.rerender();
        }).catch(() => { /* Counts are advisory; the server still checks every limit. */ });
      },
      loadBoxes: () => {
        loadContentBoxes(shell.files, shell.fetch, shell.url).then(changed => {
          if (changed) shell.rerender();
        }).catch(() => { /* The crop still runs; the engine detects the boxes itself. */ });
      },
      loadPageImage: (oldPage, newPage, host) => loadPageImage(shell.files, oldPage, newPage, host, shell.fetch, shell.url),
    };
  }

  // Renders the options for the shell's tool and starts the preview where the tool has one.
  function renderWorkbench(shell, container) {
    clearMessage();
    if (!shell.files.length) document.getElementById('pdf-slice-report')?.replaceChildren();
    renderOptions(shell.tool, container, contextFor(shell));
    if (OPERATIONS[shell.tool].preview) schedulePreview(shell.tool, shell.files, contextFor(shell), shell.fetch, shell.url);
  }

  // Shows the inline validation reason under the options, and returns true when Run must stay disabled.
  // The note never replaces a server message, and stays empty until files are chosen.
  function syncSelection(shell) {
    const message = validate(shell.tool, shell.files);
    const host = document.getElementById('pdf-slice-validation');
    if (host) host.textContent = message && shell.files.length ? message : '';
    return Boolean(message);
  }

  // Runs the operation for the shell. Success moves the dock to its result phase; failure keeps the reason.
  async function runWorkbench(shell) {
    const tool = shell.tool;
    shell.busy(true);
    shell.clearOutput();
    clearMessage();
    shell.status(typeof shell.workingLabel === 'function' ? shell.workingLabel(tool) : 'Processing the selected PDF locally…');
    let done = null;
    try {
      const result = await run(tool, shell.files, shell.fetch, shell.url);
      if (result.kind === 'compare') {
        // The highlighted report PDF is the bar's Download; it reads the same two files and options.
        const pdf = await send(buildCompareReportRequest(shell.files), shell.fetch, shell.url);
        lastCompareFiles = Array.from(shell.files);
        Object.assign(state('compare'), { tab: 'text', page: 0 });
        renderJsonReport(result.report, document.getElementById('pdf-slice-report'), contextFor(shell));
        shell.report(result.report);
        shell.setOutput(pdf.blob, pdf.name);
        shell.phase('result');
        const line = result.report.equal ? 'Done · no text changes' : `Done · ${result.report.stats.changed_pages} page${result.report.stats.changed_pages === 1 ? '' : 's'} changed`;
        shell.status(line);
        done = { report: result.report, blob: pdf.blob, name: pdf.name, result, line };
      } else if (result.kind === 'json') {
        renderJsonReport(result.report, document.getElementById('pdf-slice-report'), contextFor(shell));
        shell.report(result.report);
        shell.phase('result');
        const line = reportStatus(result.report);
        shell.status(line);
        done = { report: result.report, line };
      } else {
        shell.setOutput(result.blob, result.name);
        shell.phase('result');
        const line = doneLine(tool, result, { ...state(tool) });
        shell.status(line);
        done = { blob: result.blob, name: result.name, result, line };
      }
    } catch (error) {
      showError(tool, error, contextFor(shell));
      // No selectable text, or too many changes for a line diff: the Visual tab still works on the two files.
      if (tool === 'compare' && ['no_text', 'diff_budget'].includes(error?.code)) {
        Object.assign(state('compare'), { tab: 'visual', visualOld: 1, visualNew: 1 });
        const host = document.getElementById('pdf-slice-report');
        host.replaceChildren();
        renderVisualTab(state('compare'), host, contextFor(shell));
      }
      const recoverableMetadataInput = tool === 'metadata-view' && Number(error?.status) === 422;
      // Batch 1 refusals carry a stable code and fixed copy the user can act on: no bug report for those.
      const correctableInput = BATCH_ONE.has(tool) && Number(error?.status) === 422 && Boolean(error?.code);
      shell.status(error.message || GENERIC_FAILURE, true, !(recoverableMetadataInput || correctableInput));
    } finally {
      shell.busy(false);
      shell.refresh();
      // The shared done card (assets/officekit-result-state.js) replaces the options once the copy exists.
      if (done && typeof shell.done === 'function') shell.done(tool, done);
    }
  }

  // ------------------------------------------------- folded options on the core tools (index.html owns the runs)
  // Split parity, delete blank pages, reverse order and protect modes keep their state here so a launcher preset
  // can set them before the screen draws, and so the builders can be tested without the page.
  const core = {
    split: { parity: 'all' },
    'delete-pages': { mode: 'number', blank: 'near_white', found: null, foundKey: '', ticked: new Set(), loading: false, error: '' },
    'reorder-pages': { reverseOnLoad: false },
    protect: { mode: 'open', permissions: new Set(['print']) },
  };
  const presetListeners = [];

  function coreState(tool) {
    if (!Object.hasOwn(core, tool)) throw new PdfSliceError('This is an unsupported PDF task.');
    return core[tool];
  }

  function resetCore(tool) {
    const fresh = {
      split: () => ({ parity: 'all' }),
      'delete-pages': () => ({ mode: 'number', blank: 'near_white', found: null, foundKey: '', ticked: new Set(), loading: false, error: '' }),
      'reorder-pages': () => ({ reverseOnLoad: false }),
      protect: () => ({ mode: 'open', permissions: new Set(['print']) }),
    }[tool];
    if (fresh) core[tool] = fresh();
  }

  // Applies the keys this slice knows from a launcher preset (TB-11) of one of its own destinations.
  // Unknown keys are ignored. Returns the PDF tool whose screen changed, or null.
  function applyPreset(detail) {
    if (!detail || typeof detail !== 'object' || detail.slice !== 'pdf_tools') return null;
    const preset = detail.preset;
    if (!preset || typeof preset !== 'object') return null;
    let tool = null;
    if (['all', 'odd', 'even'].includes(preset.parity)) { core.split.parity = preset.parity; tool = 'split'; }
    if (['number', 'blank'].includes(preset.deleteMode)) { core['delete-pages'].mode = preset.deleteMode; tool = 'delete-pages'; }
    if (preset.reverse === 'on-load') { core['reorder-pages'].reverseOnLoad = true; tool = 'reorder-pages'; }
    if (preset.stamp === 'date') {
      Object.assign(state('header-footer'), { band: 'header', header: { left: '', centre: '', right: '{date}' }, footer: { left: '', centre: '', right: '' } });
      tool = 'header-footer';
    }
    if (['open', 'restrict', 'both'].includes(preset.protectMode)) { core.protect.mode = preset.protectMode; tool = 'protect'; }
    if (INSPECT_TABS.some(([key]) => key === preset.inspectTab)) { inspectTab = preset.inspectTab; tool = 'metadata-view'; }
    if (tool) presetListeners.forEach(listener => listener(tool));
    return tool;
  }

  function onPresetApplied(listener) {
    if (typeof listener === 'function') presetListeners.push(listener);
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('officekit:tool-preset', event => { applyPreset(event?.detail); });
  }

  // Reorder pages opened as "Reverse pages": the first page load starts reversed, once.
  function takeReverseOnLoad() {
    const pending = core['reorder-pages'].reverseOnLoad;
    core['reorder-pages'].reverseOnLoad = false;
    return pending;
  }

  function renderSplitParity(container, ctx) {
    const options = core.split;
    container.append(tabs('Split by', [['all', 'Page ranges'], ['odd', 'Odd pages'], ['even', 'Even pages']], options.parity, value => {
      options.parity = value;
      ctx.onChange?.();
    }));
    if (options.parity !== 'all') {
      container.append(note(`Every ${options.parity} page of the file goes into one new PDF, in page order.`));
    }
  }

  function splitOutputName(source, parity) {
    return `${stemOf(source)}_${parity}-pages.pdf`;
  }

  function renderDeleteMode(container, ctx) {
    const options = core['delete-pages'];
    container.append(tabs('Delete', [['number', 'By number'], ['blank', 'Blank pages']], options.mode, value => {
      options.mode = value;
      ctx.onChange?.();
    }));
    if (options.mode !== 'blank') return;
    container.append(labelled('Counts as blank', select([['near_white', 'Almost white (specks and scan noise allowed)'], ['white', 'Completely white']], options.blank, value => {
      options.blank = value;
      options.foundKey = '';
      ctx.onChange?.();
    })));
    if (options.loading) { container.append(note('Looking for blank pages…')); return; }
    if (options.error) { container.append(el('p', 'text-sm text-rose-700', options.error)); return; }
    if (!options.found) { container.append(note('Choose a PDF to look for blank pages.')); return; }
    if (!options.found.length) { container.append(note('No blank pages found. Nothing will be deleted.')); return; }
    container.append(el('p', 'text-sm font-semibold text-slate-700', `${options.found.length} blank page${options.found.length === 1 ? '' : 's'} found. Untick a page to keep it.`));
    const chips = el('div', 'pdf-slice-chips flex flex-wrap gap-2');
    for (const page of options.found) {
      chips.append(checkbox(`Page ${page}`, options.ticked.has(page), value => {
        if (value) options.ticked.add(page); else options.ticked.delete(page);
        ctx.onTicked?.();
      }));
    }
    container.append(chips);
  }

  // The pages a blank-page run deletes: the found pages still ticked, ascending.
  function blankSelection() {
    const options = core['delete-pages'];
    return options.mode === 'blank' && options.found ? options.found.filter(page => options.ticked.has(page)) : [];
  }

  function deleteRunLabel(count) {
    return count ? `Delete ${count} page${count === 1 ? '' : 's'}` : 'Delete pages';
  }

  // Finds blank pages for the chosen file and blank level. Resolves true when the list changed.
  async function loadBlankPages(file, fetchImpl = fetch, apiUrl = path => path) {
    const options = core['delete-pages'];
    if (options.mode !== 'blank' || !file || !isPdfName(file.name)) return false;
    const key = `${fileKey(file)}:${options.blank}`;
    if (options.foundKey === key) return false;
    Object.assign(options, { foundKey: key, found: null, ticked: new Set(), loading: true, error: '' });
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('options', JSON.stringify({ blank: options.blank }));
    try {
      const response = await fetchImpl(apiUrl('/api/pdf/blank-page-reports'), { method: 'POST', body: form });
      if (options.foundKey !== key) return false;
      if (!response.ok) {
        options.error = (await readRefusal(response)).message;
        return true;
      }
      const report = await response.json();
      const pages = Array.isArray(report?.blank_pages) ? report.blank_pages.map(entry => entry?.page).filter(page => Number.isSafeInteger(page) && page > 0) : null;
      if (!pages || !Number.isSafeInteger(report.page_count)) throw new PdfSliceError('OfficeKit did not return a valid blank-page report.');
      options.found = pages;
      options.ticked = new Set(pages.length < report.page_count ? pages : pages.slice(0, -1)); // At least one page must remain.
      return true;
    } catch (error) {
      if (options.foundKey === key) options.error = error?.message || GENERIC_FAILURE;
      return true;
    } finally {
      if (options.foundKey === key) options.loading = false;
    }
  }

  function renderReorderLinks(container, ctx) {
    const row = el('div', 'flex flex-wrap items-center gap-4');
    row.append(linkButton('Reverse order', () => ctx.onReverse?.()), linkButton('Reset', () => ctx.onReset?.()));
    container.append(row);
  }

  function renderProtectMode(container, ctx) {
    const options = core.protect;
    container.append(tabs('Protection', [['open', 'Password to open'], ['restrict', 'Restrict only'], ['both', 'Both']], options.mode, value => {
      options.mode = value;
      ctx.onChange?.();
    }));
  }

  // Owner password, its confirmation and the allow chips for Restrict only and Both; the warning for Restrict only.
  function renderProtectRestrictions(container, ctx) {
    const options = core.protect;
    if (options.mode === 'open') return;
    const password = (id, text) => {
      const input = el('input', 'rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal text-slate-800');
      input.type = 'password';
      input.id = id;
      input.autocomplete = 'new-password';
      input.addEventListener('input', () => ctx.onInput?.());
      return labelled(text, input);
    };
    container.append(
      password('pdf-owner-password', 'Owner password (needed to change the restrictions)'),
      password('pdf-owner-password-confirm', 'Confirm owner password'),
      el('p', 'text-xs font-semibold text-slate-600', 'Allow'),
    );
    const chips = el('div', 'pdf-slice-chips flex flex-wrap gap-2');
    for (const [name, text] of PROTECT_PERMISSIONS) {
      chips.append(checkbox(text, options.permissions.has(name), value => {
        if (value) options.permissions.add(name); else options.permissions.delete(name);
        ctx.onInput?.();
      }));
    }
    container.append(chips);
    // In Both a password to open is already set, so the warning belongs to Restrict only.
    if (options.mode !== 'restrict') return;
    container.append(el('div', 'rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900',
      'Restrictions alone are not strong protection: many PDF apps ignore them, and anyone can open the file. Add a password to open for anything confidential.'));
  }

  // The protect form's first problem, or '' when it can run. Passwords are never echoed in the message.
  function protectProblem({ mode, password = '', confirm = '', owner = '', ownerConfirm = '' }) {
    if (!['open', 'restrict', 'both'].includes(mode)) return 'Choose how to protect the PDF.';
    if (mode !== 'open') {
      if (!owner) return 'Enter an owner password.';
      if (!ownerConfirm) return 'Enter the owner password again to confirm.';
      if (owner !== ownerConfirm) return 'Owner passwords do not match.';
    }
    if (mode === 'both') {
      if (!password || !confirm) return 'Enter and confirm the password to open.';
      if (password !== confirm) return 'Passwords do not match.';
      if (password === owner) return 'Use a different owner password from the password to open.';
    }
    return '';
  }

  // The allowed actions in the contract's order, for the protect request.
  function protectPermissions() {
    return PROTECT_PERMISSIONS.map(([name]) => name).filter(name => core.protect.permissions.has(name));
  }

  window.OfficeKitPdfSlice = Object.freeze({
    imageAccept: IMAGE_ACCEPT,
    isOperation,
    operations: () => Object.keys(OPERATIONS),
    toolId: key => operation(key).toolId,
    state,
    reset,
    validate,
    buildRequest,
    buildPreviewRequest,
    send,
    run,
    doneLine,
    numberedPageCount,
    parseInspection,
    readRefusal,
    validPageRanges,
    validTemplate,
    dockFor,
    acceptFiles,
    keyboardMove,
    reordersRows,
    workbenchPreviewVisible,
    limitFor,
    factsLine,
    reportStatus,
    reportText,
    copyReport,
    renderOptions,
    renderJsonReport,
    renderWorkbench,
    syncSelection,
    runWorkbench,
    schedulePreview,
    showError,
    clearMessage,
    loadFlattenFacts,
    clearFlattenFacts,
    loadPageImage,
    stemOf,
    isImageFile,
    PdfSliceError,
    // Tools batch 1.
    acceptsBatch,
    acceptFor,
    downloadLabel,
    buildCompareReportRequest,
    buildPageImageRequest,
    parseComparison,
    comparisonText,
    interleaveOrder,
    bookletPlan,
    nupSheets,
    batesRanges,
    batesLabel,
    validSlot,
    loadPageCounts,
    loadBlankPages,
    applyPreset,
    onPresetApplied,
    takeReverseOnLoad,
    coreState,
    resetCore,
    renderSplitParity,
    splitOutputName,
    renderDeleteMode,
    blankSelection,
    deleteRunLabel,
    renderReorderLinks,
    renderProtectMode,
    renderProtectRestrictions,
    protectProblem,
    protectPermissions,
  });
})();
