// Image slice (I06–I07, I10–I12, I14–I20).
// Keep this register() call first. List destinations one `id: { tab: '…', … },` line
// each: tests/ui-search-routing.test.mjs parses them against the live catalogue.
window.OfficeKitExtensions.register({
  slice: 'image',
  // Old single-step tools open Resize, convert & compress with only their step; EXIF and colours open the File
  // inspector's Photo section (UI item 20). image_batch, image_converter, image_resize, image_compress and
  // image_exif_strip are core tools and route to the same tab from index.html.
  destinations: {
    image_rotate_flip: { tab: 'image-batch', sliceView: 'batch:rotate' },
    image_exif_view: { tab: 'workspace', sliceView: 'photo' },
    image_dpi: { tab: 'image-batch', sliceView: 'batch:dpi' },
    image_grayscale: { tab: 'image-batch', sliceView: 'batch:grayscale' },
    image_adjust: { tab: 'image-batch', sliceView: 'batch:adjust' },
    image_border: { tab: 'image-batch', sliceView: 'batch:border' },
    image_palette: { tab: 'workspace', sliceView: 'photo' },
    image_data_uri: { tab: 'image-tools', sliceView: 'data-uri' },
    image_text: { tab: 'image-tools', sliceView: 'image-text' },
    image_icon_pack: { tab: 'image-tools', sliceView: 'icon-pack' },
    image_collage: { tab: 'image-tools', sliceView: 'collage-sheet' },
    image_contact_sheet: { tab: 'image-tools', sliceView: 'collage-sheet:pages' },
    image_collage_sheet: { tab: 'image-tools', sliceView: 'collage-sheet' },
    image_compare: { tab: 'image-tools', sliceView: 'compare' },
  },
  tabs: ['image-tools', 'image-batch'],
  openView(view) {
    const name = String(view || '');
    if (name === 'batch' || name.startsWith('batch:')) return window.officekitImageBatch?.openView(name);
    if (name === 'photo') return window.officekitFileTools?.open('inspect');
    return window.OfficeKitImageTools?.openView(name);
  },
});

(function imageToolsSlice() {
  'use strict';

  // ---------------------------------------------------------------------------
  // Pure logic (no DOM). Loaded by tests/image-tools-*.test.mjs through a vm context.
  // ---------------------------------------------------------------------------

  const LIMITS = Object.freeze({
    previewMaxEdge: 1024,
    collageSide: 10000,
    collageArea: 40000000,
    collageFiles: 50,
    contactSheetFiles: 200,
    dataUriChars: 11184900,
  });
  const DATA_URI_PATTERN = /^data:image\/(png|jpeg|webp|gif|bmp|tiff|svg\+xml);base64,/;
  const HEX_PATTERN = /^#[0-9a-fA-F]{6}$/;
  const SUPPORTED_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff', '.gif'];
  const ACCEPT = SUPPORTED_EXTENSIONS.join(',');
  // Image to text also reads iPhone photos: its route converts them on this Mac. No other view here opens them.
  const HEIC_EXTENSIONS = ['.heic', '.heif'];
  const isHeic = file => HEIC_EXTENSIONS.some(extension => file?.name?.toLowerCase().endsWith(extension));
  const extensionsFor = slug => (slug === 'image-text' ? [...SUPPORTED_EXTENSIONS, ...HEIC_EXTENSIONS] : SUPPORTED_EXTENSIONS);
  const METADATA_GROUPS = ['date', 'camera', 'exposure', 'image', 'location'];
  const METADATA_STATUSES = ['present', 'missing', 'unsupported', 'malformed'];
  const RESPONSE_ERROR = 'The server returned an unexpected response. Try again.';
  const STATUS_MESSAGES = Object.freeze({
    400: 'The request was not accepted. Check the values and try again.',
    413: 'The image is too large for this tool.',
    415: 'Choose a supported image file.',
    422: 'The image could not be processed. It may be damaged or the settings are not supported.',
  });

  class ImageToolError extends Error {
    constructor(message, status = 0) {
      super(message);
      this.name = 'ImageToolError';
      this.status = status;
    }
  }

  // Every interpolated value is escaped unless it is wrapped with raw(). P-011.
  class Raw {
    constructor(value) { this.value = String(value); }
    toString() { return this.value; }
  }
  function raw(value) { return new Raw(value); }
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  }
  function renderPart(value) {
    if (value instanceof Raw) return value.value;
    if (Array.isArray(value)) return value.map(renderPart).join('');
    return escapeHtml(value);
  }
  function html(strings, ...values) {
    return new Raw(strings.reduce((out, text, index) => out + text + (index < values.length ? renderPart(values[index]) : ''), ''));
  }

  const VIEWS = Object.freeze([
    { slug: 'collage-sheet', title: 'Collage & contact sheet', group: 'Combine', tool: 'image_collage_sheet' },
    { slug: 'icon-pack', title: 'App & web icons', group: 'Export', tool: 'image_icon_pack' },
    // Until Compare (item 21) and Developer utilities › Base64 take these over, they keep a page of their own.
    { slug: 'compare', title: 'Compare images', group: 'Inspect', tool: 'image_compare' },
    { slug: 'image-text', title: 'Image to text', group: 'Inspect', tool: 'image_text' },
    { slug: 'data-uri', title: 'Image ↔ data URI', group: 'Export', tool: 'image_data_uri' },
  ]);
  const GROUPS = Object.freeze(['Combine', 'Export', 'Inspect']);

  function viewForSlug(slug) {
    return VIEWS.find(view => view.slug === slug) || null;
  }

  // Accepts a number or a non-empty numeric string. Blank or non-numeric input is rejected.
  function integerInRange(value, min, max, label) {
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
    if (typeof number !== 'number' || !Number.isInteger(number) || number < min || number > max) {
      throw new ImageToolError(`${label} must be a whole number from ${min} to ${max}.`);
    }
    return number;
  }

  function normalizeHex(value) {
    if (typeof value !== 'string' || !HEX_PATTERN.test(value)) throw new ImageToolError('Choose a colour as #RRGGBB.');
    return value.toUpperCase();
  }

  // Operations for /api/image-renditions. Objects carry only the keys the server's
  // discriminated union accepts, because extra keys are rejected.
  function renditionOperations(slug, params = {}) {
    if (slug === 'rotate-flip') {
      const operations = [];
      const degrees = integerInRange(params.turn || '0', 0, 270, 'Turn');
      if (degrees !== 0) {
        if (![90, 180, 270].includes(degrees)) throw new ImageToolError('Turn must be 90, 180 or 270 degrees.');
        operations.push({ type: 'rotate', degrees_cw: degrees });
      }
      if (params.flip_h) operations.push({ type: 'flip', axis: 'horizontal' });
      if (params.flip_v) operations.push({ type: 'flip', axis: 'vertical' });
      return operations;
    }
    if (slug === 'grayscale') return [{ type: 'grayscale' }];
    if (slug === 'adjust') {
      const brightness = integerInRange(params.brightness ?? '0', -100, 100, 'Brightness');
      const contrast = integerInRange(params.contrast ?? '0', -100, 100, 'Contrast');
      const saturation = integerInRange(params.saturation ?? '0', -100, 100, 'Saturation');
      if (brightness === 0 && contrast === 0 && saturation === 0) return [];
      return [{ type: 'adjust', brightness, contrast, saturation }];
    }
    if (slug === 'border') {
      return [{
        type: 'border',
        width: integerInRange(params.width, 0, 2000, 'Border width'),
        corner_radius: integerInRange(params.corner_radius ?? '0', 0, 5000, 'Corner radius'),
        fill: normalizeHex(params.fill || '#FFFFFF'),
        fill_opacity: integerInRange(params.fill_opacity ?? '100', 0, 100, 'Fill opacity'),
      }];
    }
    if (slug === 'dpi') {
      return [{
        type: 'density',
        x: integerInRange(params.x, 1, 2400, 'Horizontal density'),
        y: integerInRange(params.y, 1, 2400, 'Vertical density'),
        unit: params.unit === 'cm' ? 'cm' : 'inch',
      }];
    }
    throw new ImageToolError('This view does not export a rendition.');
  }

  function buildRenditionForm({ file, operations, format = 'same', quality, previewMaxEdge }) {
    if (!Array.isArray(operations) || operations.length < 1 || operations.length > 8) {
      throw new ImageToolError('Choose at least one change.');
    }
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('operations', JSON.stringify({ operations }));
    form.append('format', format);
    if (quality !== undefined && quality !== '' && (format === 'jpeg' || format === 'webp' || format === 'same')) {
      form.append('quality', String(integerInRange(quality, 1, 100, 'Quality')));
    }
    if (previewMaxEdge !== undefined) {
      form.append('preview_max_edge', String(integerInRange(previewMaxEdge, 64, 2048, 'Preview size')));
    }
    return form;
  }

  function buildMetadataForm(file, includeLocation) {
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('include_location', includeLocation ? 'true' : 'false');
    return form;
  }

  // Canvas size is computed before any upload, so an oversize layout never reaches the server.
  function collageCanvas(params, count) {
    const columns = integerInRange(params.columns, 1, 10, 'Columns');
    const cellWidth = integerInRange(params.cell_width, 16, 4000, 'Width of each picture');
    const cellHeight = integerInRange(params.cell_height, 16, 4000, 'Height of each picture');
    const gap = integerInRange(params.gap ?? '0', 0, 200, 'Space between');
    const padding = integerInRange(params.padding ?? '0', 0, 400, 'Space around the edge');
    const fit = params.fit === 'cover' ? 'cover' : 'contain';
    const background = params.background === 'transparent' ? 'transparent' : normalizeHex(params.background || '#FFFFFF');
    const format = ['png', 'jpeg', 'webp'].includes(params.format) ? params.format : 'png';
    const rows = Math.max(1, Math.ceil(count / columns));
    const width = 2 * padding + columns * cellWidth + (columns - 1) * gap;
    const height = 2 * padding + rows * cellHeight + (rows - 1) * gap;
    const overflow = width > LIMITS.collageSide || height > LIMITS.collageSide || width * height > LIMITS.collageArea;
    return {
      width,
      height,
      rows,
      overflow,
      reason: overflow ? `The picture would be ${width} × ${height} px, which is too big. Use smaller pictures or fewer columns.` : '',
      layout: { columns, cell_width: cellWidth, cell_height: cellHeight, fit, gap, padding, background, format },
    };
  }

  function buildCollageForm(files, params) {
    if (!Array.isArray(files) || files.length < 2 || files.length > LIMITS.collageFiles) {
      throw new ImageToolError(`Choose 2 to ${LIMITS.collageFiles} images.`);
    }
    const canvas = collageCanvas(params, files.length);
    if (canvas.overflow) throw new ImageToolError(canvas.reason);
    const form = new FormData();
    files.forEach(file => form.append('files', file, file.name));
    form.append('layout', JSON.stringify(canvas.layout));
    return form;
  }

  function contactSheetPages(count, columns, rows) {
    return Math.max(1, Math.ceil(count / (columns * rows)));
  }

  function buildContactSheetForm(files, params, preview = false) {
    if (!Array.isArray(files) || files.length < 1 || files.length > LIMITS.contactSheetFiles) {
      throw new ImageToolError(`Choose 1 to ${LIMITS.contactSheetFiles} images.`);
    }
    const sheet = {
      page: params.page === 'letter' ? 'letter' : 'a4',
      orientation: params.orientation === 'landscape' ? 'landscape' : 'portrait',
      columns: integerInRange(params.columns, 1, 10, 'Columns'),
      rows: integerInRange(params.rows, 1, 20, 'Rows'),
      show_names: Boolean(params.show_names),
      format: params.format === 'png-zip' ? 'png-zip' : 'pdf',
      ...(preview ? { preview_first_page: true } : {}),
    };
    const form = new FormData();
    files.forEach(file => form.append('files', file, file.name));
    form.append('sheet', JSON.stringify(sheet));
    return form;
  }

  function buildComparisonForm(fileA, fileB, { alignment = 'none', threshold = 0 } = {}) {
    const form = new FormData();
    form.append('image_a', fileA, fileA.name);
    form.append('image_b', fileB, fileB.name);
    form.append('alignment', alignment === 'scale-b-to-a' ? 'scale-b-to-a' : 'none');
    form.append('threshold', String(integerInRange(threshold, 0, 255, 'Threshold')));
    return form;
  }

  function buildPaletteForm(file, count, alphaThreshold) {
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('count', String(integerInRange(count, 1, 12, 'Colours')));
    form.append('alpha_threshold', String(integerInRange(alphaThreshold, 1, 255, 'Alpha threshold')));
    return form;
  }

  function buildIconPackForm(file, flags, fit) {
    const platforms = ['web', 'windows', 'macos'].filter(name => flags[name]);
    if (platforms.length < 1 || platforms.length > 3) throw new ImageToolError('Choose at least one platform.');
    const form = new FormData();
    form.append('file', file, file.name);
    form.append('platforms', platforms.join(','));
    form.append('fit', fit === 'crop' ? 'crop' : 'pad');
    return form;
  }

  function validateDataUriText(text) {
    if (typeof text !== 'string' || text.length === 0) return { ok: false, reason: 'Paste a data URI that starts with data:image/.' };
    if (text.length > LIMITS.dataUriChars) return { ok: false, reason: 'This data URI is too large for this tool.' };
    if (!DATA_URI_PATTERN.test(text)) return { ok: false, reason: 'Only base64 image data URIs (PNG, JPEG, WebP, GIF, BMP, TIFF or SVG) are supported.' };
    return { ok: true, reason: '' };
  }

  function expectObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ImageToolError(RESPONSE_ERROR);
    return value;
  }

  function parseMetadataReport(value) {
    const report = expectObject(value);
    if (typeof report.format !== 'string' || !Number.isInteger(report.width) || !Number.isInteger(report.height)
      || !Array.isArray(report.groups) || report.groups.length > 256) throw new ImageToolError(RESPONSE_ERROR);
    const groups = report.groups.map(entry => {
      const item = expectObject(entry);
      if (!METADATA_GROUPS.includes(item.group) || !METADATA_STATUSES.includes(item.status)
        || typeof item.label !== 'string' || typeof item.value !== 'string') throw new ImageToolError(RESPONSE_ERROR);
      return { group: item.group, tag: String(item.tag ?? ''), label: item.label, value: item.value, status: item.status };
    });
    const location = expectObject(report.location);
    return {
      format: report.format,
      width: report.width,
      height: report.height,
      frames: Number.isInteger(report.frames) ? report.frames : 1,
      groups,
      location: {
        present: Boolean(location.present),
        withheld: Boolean(location.withheld),
        latitude: typeof location.latitude === 'number' ? location.latitude : null,
        longitude: typeof location.longitude === 'number' ? location.longitude : null,
        altitude_m: typeof location.altitude_m === 'number' ? location.altitude_m : null,
      },
      has_icc: Boolean(report.has_icc),
      has_xmp: Boolean(report.has_xmp),
      has_iptc: Boolean(report.has_iptc),
    };
  }

  function parsePalette(value) {
    const palette = expectObject(value);
    if (!Array.isArray(palette.colors) || !Number.isInteger(palette.sampled_pixels)) throw new ImageToolError(RESPONSE_ERROR);
    const colors = palette.colors.map(entry => {
      const swatch = expectObject(entry);
      if (typeof swatch.hex !== 'string' || !HEX_PATTERN.test(swatch.hex) || !Array.isArray(swatch.rgb) || swatch.rgb.length !== 3
        || typeof swatch.share !== 'number') throw new ImageToolError(RESPONSE_ERROR);
      return { hex: swatch.hex.toUpperCase(), rgb: swatch.rgb.slice(), share: swatch.share, pixels: Number(swatch.pixels) || 0 };
    });
    return { colors, sampled_pixels: palette.sampled_pixels, excluded_transparent_pixels: Number(palette.excluded_transparent_pixels) || 0 };
  }

  function parseComparison(value) {
    const result = expectObject(value);
    if (typeof result.comparable !== 'boolean' || !result.a || !result.b || typeof result.threshold !== 'number') {
      throw new ImageToolError(RESPONSE_ERROR);
    }
    if (result.difference_png !== undefined && result.difference_png !== null && typeof result.difference_png !== 'string') {
      throw new ImageToolError(RESPONSE_ERROR);
    }
    return { ...result, a: { w: result.a.w, h: result.a.h }, b: { w: result.b.w, h: result.b.h } };
  }

  // Wording never claims identity: zero changes is reported as "no pixel differed by more than N".
  // Used for the size-mismatch alert and for a zero-change result. Changed results show the stat tiles instead.
  // Only a zero-change result gets this sentence. A changed result is described by the stat tiles, so it returns no sentence.
  function comparisonSummary(result) {
    if (!result.comparable) return 'No pixel difference was computed.';
    if (result.changed_pixels !== 0) return '';
    return `No pixel differed by more than ${result.threshold} at ${result.a.w} × ${result.a.h}.`;
  }

  // Thousands are grouped with no-break spaces, as the approved mock writes them ("12 288").
  function formatCount(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  // The three stat tiles of the approved Compare panel: percent changed, changed count of the total, max channel delta.
  function comparisonStatsMarkup(result) {
    const total = result.a.w * result.a.h;
    const percent = ((result.changed_ratio || 0) * 100).toFixed(2);
    return html`<div class="image-tools__stats">
      <div class="image-tools__stat"><b>${percent}%</b>pixels changed &gt; ${result.threshold}</div>
      <div class="image-tools__stat"><b>${formatCount(result.changed_pixels)}</b>of ${formatCount(total)}</div>
      <div class="image-tools__stat"><b>${result.max_channel_delta ?? '—'}</b>max channel delta</div></div>`;
  }

  function parseDataUri(value) {
    const encoded = expectObject(value);
    if (typeof encoded.mime !== 'string' || typeof encoded.data_uri !== 'string' || !Number.isInteger(encoded.byte_length)) {
      throw new ImageToolError(RESPONSE_ERROR);
    }
    return { mime: encoded.mime, byte_length: encoded.byte_length, data_uri_length: Number(encoded.data_uri_length) || encoded.data_uri.length, data_uri: encoded.data_uri };
  }

  // The density is per inch or per cm, so pixels / density is already a length in that unit.
  function printSize(pixels, density, unit) {
    if (!density || density <= 0) return '';
    const size = pixels / density;
    return unit === 'cm' ? `${size.toFixed(1)} cm` : `${size.toFixed(2)} in`;
  }

  // Decodes a server-produced image data URI locally, so the packaged WebView never fetches a data: URL.
  function dataUriToBlob(uri) {
    const match = typeof uri === 'string' ? uri.match(/^data:(image\/[a-z+]+);base64,([A-Za-z0-9+/]*={0,2})$/) : null;
    if (!match) throw new ImageToolError('The result is not an image data URI.');
    const binary = atob(match[2]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new Blob([bytes], { type: match[1] });
  }

  function errorMessageFromResponse(status, bodyText) {
    let detail = '';
    try {
      const parsed = JSON.parse(bodyText);
      if (parsed && typeof parsed.detail === 'string') detail = parsed.detail;
    } catch {
      detail = '';
    }
    return detail || STATUS_MESSAGES[status] || 'The request could not be completed. Try again.';
  }

  function metadataText(report, { includeLocation }) {
    const lines = report.groups
      .filter(entry => entry.group !== 'location')
      .map(entry => `${entry.label}: ${entry.status === 'present' ? entry.value : entry.status}`);
    if (includeLocation && report.location.latitude !== null && report.location.longitude !== null) {
      lines.push(`Location: ${report.location.latitude}, ${report.location.longitude}`);
    }
    return lines.join('\n');
  }

  function paletteCsv(palette) {
    const rows = ['hex,r,g,b,share'];
    palette.colors.forEach(color => rows.push(`${color.hex},${color.rgb.join(',')},${(color.share * 100).toFixed(1)}%`));
    return rows.join('\n');
  }

  const logic = Object.freeze({
    LIMITS, VIEWS, GROUPS, SUPPORTED_EXTENSIONS, ImageToolError, Raw, raw, escapeHtml, html,
    viewForSlug, integerInRange, normalizeHex, renditionOperations, buildRenditionForm, buildMetadataForm,
    collageCanvas, buildCollageForm, contactSheetPages, buildContactSheetForm, buildComparisonForm,
    buildPaletteForm, buildIconPackForm, validateDataUriText, parseMetadataReport, parsePalette,
    parseComparison, comparisonSummary, parseDataUri, printSize, errorMessageFromResponse, metadataText,
    paletteCsv,
  });

  // ---------------------------------------------------------------------------
  // DOM layer. Everything here runs lazily, from openView or an event handler.
  // ---------------------------------------------------------------------------

  const SECTION_ID = 'tab-image-tools';
  const state = {
    section: null, slug: null, files: {}, urls: {}, objectUrls: new Set(), previewUrl: null, preview: null,
    comparison: null, compareMode: 'side', overlayOpacity: 50, threshold: 8, alignment: 'none',
    sheetMode: 'image', orderedPreviewUrl: null, palette: null, metadata: null, includeLocation: false, dataUri: null, statusRevision: 0,
    // The last read and the file it came from, so coming back to the view does not read the same file again.
    imageText: { token: 0, result: null, file: null },
  };

  function apiUrl(path) {
    return typeof officekitApiUrl === 'function' ? officekitApiUrl(path) : path;
  }

  async function postForm(path, body, signal) {
    const response = await fetch(apiUrl(path), { method: 'POST', body, signal });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new ImageToolError(errorMessageFromResponse(response.status, text), response.status);
    }
    return response;
  }

  function ensureSection() {
    if (state.section && state.section.isConnected) return state.section;
    let section = document.getElementById(SECTION_ID);
    if (!section) {
      section = document.createElement('section');
      section.id = SECTION_ID;
      section.className = 'hidden space-y-6 image-tools';
      section.setAttribute('aria-label', 'Image tools');
      const anchor = document.getElementById('tab-ergonomics');
      if (anchor) anchor.insertAdjacentElement('afterend', section);
      else document.body.append(section);
    }
    state.section = section;
    return section;
  }

  // One object URL per slot, cached until the file changes or the view is left.
  function urlFor(slot) {
    if (!state.files[slot]) return '';
    if (!state.urls[slot]) {
      const url = URL.createObjectURL(state.files[slot]);
      state.urls[slot] = url;
      state.objectUrls.add(url);
    }
    return state.urls[slot];
  }

  function revokeUrls() {
    state.objectUrls.forEach(url => URL.revokeObjectURL(url));
    state.objectUrls.clear();
    state.urls = {};
    state.previewUrl = null;
    state.orderedPreviewUrl = null;
  }

  function renderShell(section) {
    if (section.dataset.ready === 'true') return;
    section.dataset.ready = 'true';
    const rail = GROUPS.map(group => html`<h3 class="image-tools__group">${group}</h3>${VIEWS.filter(view => view.group === group).map(view => html`<a href="#image-tools/${view.slug}" data-slug="${view.slug}">${view.title}</a>`)}`);
    const menu = VIEWS.map(view => html`<option value="${view.slug}">${view.title}</option>`);
    section.innerHTML = html`
      <div class="image-tools__layout">
        <nav class="image-tools__rail" aria-label="Image tools">${rail}
          <p class="image-tools__foot">Smaller, another format or a border: <button type="button" class="link" data-open-tool="image_batch">Resize, convert &amp; compress</button></p>
        </nav>
        <div class="image-tools__menu">
          <label for="image-tools-menu">Tool</label>
          <select id="image-tools-menu">${menu}</select>
        </div>
        <div class="image-tools__main" id="image-tools-main"></div>
      </div>`;
    section.addEventListener('click', event => {
      const tool = event.target.closest('[data-open-tool]');
      if (tool) {
        event.preventDefault();
        if (typeof window.selectSearchTool === 'function') window.selectSearchTool(tool.dataset.openTool);
        return;
      }
      const tab = event.target.closest('[data-open-tab]');
      if (tab) {
        event.preventDefault();
        if (typeof window.switchTab === 'function') window.switchTab(tab.dataset.openTab);
        return;
      }
      const link = event.target.closest('.image-tools__rail a[data-slug]');
      if (link) {
        event.preventDefault();
        navigate(link.dataset.slug);
      }
    });
    section.querySelector('#image-tools-menu').addEventListener('change', event => navigate(event.target.value));
  }

  function navigate(slug) {
    if (!viewForSlug(slug)) return;
    if (window.location.hash !== `#image-tools/${slug}`) history.pushState(null, '', `#image-tools/${slug}`);
    renderView(slug);
  }

  function markRail(slug) {
    state.section.querySelectorAll('.image-tools__rail a[data-slug]').forEach(link => {
      if (link.dataset.slug === slug) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    state.section.querySelector('#image-tools-menu').value = slug;
  }

  // The dock is the one persistent action area of a view. Form controls (not buttons) may sit beside it.
  function dock(status, buttons, control = '', statusRole = 'status', statusClass = '') {
    if (buttons.length > 3) throw new Error('An action dock holds at most three buttons.');
    return html`<footer class="ok-action-dock"><p class="ok-action-dock__status${statusClass ? ` ${statusClass}` : ''}" role="${statusRole}">${status}</p>
      <div class="ok-action-dock__controls">${control}${buttons.map(button => html`<button type="button" class="btn${button.primary ? ' btn-primary' : ''}" data-action="${button.action}"${button.disabled ? ' disabled' : ''}>${button.label}</button>`)}</div></footer>`;
  }

  function setStatus(text, { error = false } = {}) {
    state.statusRevision += 1;
    const status = state.section?.querySelector('.ok-action-dock__status');
    if (!status) return;
    status.textContent = text;
    status.classList.toggle('ok-image-error', error);
  }

  function collectParams(root) {
    const params = {};
    root.querySelectorAll('[data-param]').forEach(input => {
      params[input.dataset.param] = input.type === 'checkbox' ? input.checked : input.value;
    });
    return params;
  }

  function baseNameOf(file) {
    return (file?.name || 'image').replace(/\.[^.]+$/, '') || 'image';
  }

  async function downloadResponse(response, baseName, suffix = '') {
    const blob = await response.blob();
    const type = (response.headers.get('Content-Type') || blob.type || '').split(';')[0].trim();
    const extension = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/bmp': 'bmp', 'image/tiff': 'tif', 'image/gif': 'gif', 'application/pdf': 'pdf', 'application/zip': 'zip', 'text/plain': 'txt' }[type] || 'bin';
    return window.officekitDownloadResultBlob(blob, `${baseName}${suffix}.${extension}`);
  }

  function pickFile(slot, file) {
    if (!file) return;
    const extension = (file.name.match(/\.[^.]+$/) || [''])[0].toLowerCase();
    if (!extensionsFor(state.slug).includes(extension)) {
      if (state.preview) state.preview.abort();
      state.preview = null;
      const message = `Choose a supported image file.${state.files[slot] ? ' The current image is unchanged.' : ''}`;
      const inlineError = state.section?.querySelector('[data-role="pick-error"]');
      if (inlineError) inlineError.textContent = message;
      else setStatus(message, { error: true });
      return;
    }
    state.files[slot] = file;
    if (state.preview) state.preview.abort();
    revokeUrls();
    renderView(state.slug);
  }

  function fileSlot(slot, multiple = false, label = 'Choose image') {
    return html`<label class="btn btn-primary">${label}<input type="file"${multiple ? ' multiple' : ''} hidden accept="${extensionsFor(state.slug).join(',')}" data-slot="${slot}"></label>`;
  }

  function emptyState(slot, text) {
    return html`<div class="image-tools__empty"><p>${text}</p>${fileSlot(slot)}<p class="muted" data-role="pick-error"></p></div>`;
  }

  // The loaded file's name with an in-text "Change image" link (not a button). The input is re-used by the link.
  function fileBar(slot = 'file', label = '') {
    const file = state.files[slot];
    if (!file) return '';
    return html`<div class="image-tools__filebar"><span>${label}${file.name}</span> · <button type="button" class="link" data-action="change-file" data-slot="${slot}">${label ? `Change ${label.trim()}` : 'Change image'}</button>
      <input type="file" hidden accept="${extensionsFor(state.slug).join(',')}" data-slot="${slot}"></div>`;
  }

  // kind: 'collage' or 'contact-sheet'. The dock is the view's persistent action area (P-172): it sticks to the bottom.
  function orderedMarkup({ kind, controls }) {
    const files = state.files.files || [];
    const isSheet = kind === 'contact-sheet';
    const items = files.map((file, index) => html`<li data-index="${index}" draggable="true">
      <span class="image-tools__n">${index + 1}</span><span>${file.name}</span>
      <span class="image-tools__moves"><button type="button" class="ok-row-action" data-move="-1" aria-label="Move up">↑</button>
      <button type="button" class="ok-row-action" data-move="1" aria-label="Move down">↓</button><button type="button" class="ok-row-action" data-remove aria-label="Remove">×</button></span></li>`);
    // The preview builds itself as the settings change, so the one button is Save.
    const buttons = [{ action: 'save', label: isSheet ? 'Save PDF' : 'Save collage', primary: true }];
    const modes = html`<div class="ok-segmented image-tools__modes" role="group" aria-label="Output">
      <button type="button" class="ok-segment" data-sheet-mode="image" aria-pressed="${String(!isSheet)}">One image</button>
      <button type="button" class="ok-segment" data-sheet-mode="pages" aria-pressed="${String(isSheet)}">Pages (PDF)</button></div>`;
    return html`<div class="image-tools__ordered">
      ${modes}
      <div class="image-tools__row"><strong>${files.length} image${files.length === 1 ? '' : 's'}</strong>
        <label class="image-tools__add">Add images<input type="file" multiple hidden accept="${ACCEPT}" data-slot="files"></label></div>
      <ol class="image-tools__order" data-role="order">${items}</ol>
      ${controls}
      <p class="muted" data-role="canvas-size"></p>
      <img class="image-tools__ordered-preview" alt="Preview" data-role="ordered-img" hidden>
      ${dock(files.length ? 'Originals are unchanged.' : 'Add images to begin.', buttons)}
    </div>`;
  }

  function bindOrdered(root, kind) {
    const isSheet = kind === 'contact-sheet';
    const refresh = () => {
      const params = collectParams(root);
      const files = state.files.files || [];
      const size = root.querySelector('[data-role="canvas-size"]');
      const save = root.querySelector('[data-action="save"]');
      const setEnabled = enabled => {
        if (save) save.disabled = !enabled;
        root.dataset.previewable = String(enabled);
      };
      try {
        if (isSheet) {
          const pages = contactSheetPages(files.length || 1, Number(params.columns) || 1, Number(params.rows) || 1);
          size.textContent = `${pages} page${pages === 1 ? '' : 's'} · ${(Number(params.columns) || 0) * (Number(params.rows) || 0)} per page`;
          if (save) save.textContent = params.format === 'png-zip' ? 'Save ZIP' : 'Save PDF';
          setEnabled(files.length >= 1);
        } else {
          const canvas = collageCanvas(params, Math.max(files.length, 2));
          size.textContent = canvas.overflow ? canvas.reason : `Canvas ${canvas.width} × ${canvas.height} px`;
          setEnabled(!canvas.overflow && files.length >= 2);
        }
      } catch (error) {
        size.textContent = error.message;
        setEnabled(false);
      }
      // Live preview: rebuild shortly after the last change.
      clearTimeout(bindOrdered.timer);
      if (root.dataset.previewable === 'true') bindOrdered.timer = setTimeout(() => previewOrdered(root, kind), 350);
    };
    // Drag the rows to reorder the images.
    let dragFrom = -1;
    root.addEventListener('dragstart', event => { const row = event.target.closest?.('li[data-index]'); if (row) { dragFrom = Number(row.dataset.index); event.dataTransfer?.setData('text/plain', String(dragFrom)); } });
    root.addEventListener('dragover', event => { if (dragFrom >= 0 && event.target.closest?.('li[data-index]')) event.preventDefault(); });
    root.addEventListener('drop', event => {
      const row = event.target.closest?.('li[data-index]');
      if (dragFrom < 0 || !row) return;
      event.preventDefault();
      const files = state.files.files || [];
      const to = Number(row.dataset.index);
      if (to !== dragFrom && files[dragFrom]) files.splice(to, 0, files.splice(dragFrom, 1)[0]);
      dragFrom = -1;
      renderView(state.slug);
    });
    root.addEventListener('dragend', () => { dragFrom = -1; });
    root.addEventListener('input', refresh);
    root.addEventListener('change', event => {
      if (event.target.dataset.slot !== 'files') { refresh(); return; }
      const limit = isSheet ? LIMITS.contactSheetFiles : LIMITS.collageFiles;
      state.files.files = [...(state.files.files || []), ...event.target.files].slice(0, limit);
      revokeUrls();
      renderView(state.slug);
    });
    root.addEventListener('click', event => {
      const files = state.files.files || [];
      const modeButton = event.target.closest('[data-sheet-mode]');
      if (modeButton) {
        state.sheetMode = modeButton.dataset.sheetMode;
        renderView(state.slug);
        return;
      }
      const move = event.target.closest('[data-move]');
      const remove = event.target.closest('[data-remove]');
      if (move) {
        const index = Number(move.closest('li').dataset.index);
        const target = index + Number(move.dataset.move);
        if (target < 0 || target >= files.length) return;
        [files[index], files[target]] = [files[target], files[index]];
        renderView(state.slug);
        return;
      }
      if (remove) {
        files.splice(Number(remove.closest('li').dataset.index), 1);
        renderView(state.slug);
        return;
      }
      const save = event.target.closest('[data-action="save"]');
      if (save && !save.disabled) saveOrdered(root, kind);
    });
    refresh();
  }

  // The preview is the same engine as the export: a collage at the preview edge, or page 1 of a contact sheet.
  async function previewOrdered(root, kind) {
    const files = state.files.files || [];
    const img = root.querySelector('[data-role="ordered-img"]');
    try {
      setStatus('Building preview…');
      const params = collectParams(root);
      let response;
      if (kind === 'contact-sheet') {
        response = await postForm('/api/contact-sheets', buildContactSheetForm(files, params, true));
      } else {
        const form = buildCollageForm(files, params);
        form.append('preview_max_edge', String(LIMITS.previewMaxEdge));
        response = await postForm('/api/image-collages', form);
      }
      const blob = await response.blob();
      if (state.orderedPreviewUrl) {
        URL.revokeObjectURL(state.orderedPreviewUrl);
        state.objectUrls.delete(state.orderedPreviewUrl);
      }
      state.orderedPreviewUrl = URL.createObjectURL(blob);
      state.objectUrls.add(state.orderedPreviewUrl);
      img.src = state.orderedPreviewUrl;
      img.hidden = false;
      setStatus('Preview updated.');
    } catch (error) {
      setStatus(error.message || 'The preview could not be made.');
    }
  }

  async function saveOrdered(root, kind) {
    const files = state.files.files || [];
    const params = collectParams(root);
    try {
      setStatus('Building…');
      if (kind === 'contact-sheet') {
        const response = await postForm('/api/contact-sheets', buildContactSheetForm(files, params));
        await downloadResponse(response, 'contact-sheet');
      } else {
        const response = await postForm('/api/image-collages', buildCollageForm(files, params));
        await downloadResponse(response, 'collage');
      }
      setStatus('Saved. Your originals are unchanged.');
    } catch (error) {
      setStatus(error.message || 'The file could not be built.');
    }
  }

  // Pure markup for one comparison result, so every compare state can be mounted and counted in tests.
  function comparisonVisualMarkup(result, { mode = 'side', overlayOpacity = 50 } = {}) {
    if (!result.comparable) {
      return html`<div class="image-tools__alert warn"><strong>The images are different sizes.</strong>
        A is ${result.a.w} × ${result.a.h} and B is ${result.b.w} × ${result.b.h}. ${comparisonSummary(result)}
        <button type="button" class="link" data-action="scale">Scale B to A</button></div>`;
    }
    const side = mode === 'side'
      ? html`<div class="image-tools__split"><figure><img alt="Image A" src="${urlFor('a')}"><figcaption>A</figcaption></figure><figure><img alt="Image B" src="${urlFor('b')}"><figcaption>B</figcaption></figure></div>`
      : '';
    const overlay = mode === 'overlay'
      ? html`<div class="image-tools__overlay"><img alt="Image A" src="${urlFor('a')}"><img alt="Image B" class="image-tools__overlay-top" src="${urlFor('b')}" style="opacity:${overlayOpacity / 100}"></div>
        <div class="image-tools__field"><span>B opacity <output data-role="overlay-output">${overlayOpacity}%</output></span>
        <input type="range" min="0" max="100" value="${overlayOpacity}" data-param="overlay-opacity"></div>`
      : '';
    const diff = mode === 'diff'
      ? html`${result.difference_png ? html`<img alt="Difference map" src="${result.difference_png}">` : ''}`
      : '';
    return html`${side}${overlay}${diff}`;
  }

  // Stats and note, then the dock. The view places the threshold slider between the visual and this summary.
  // changed_bbox is PIL's [left, upper, right, lower], with right and lower exclusive; the copy shows inclusive pixels.
  // Returns the region sentence with its trailing space, or '' when the result has no changed box.
  function changedRegionSentence(result) {
    const box = result.changed_bbox;
    if (!Array.isArray(box) || box.length !== 4) return '';
    const [left, upper, right, lower] = box;
    return `Changes are in the region x ${left}–${right - 1}, y ${upper}–${lower - 1}. `;
  }

  function comparisonSummaryMarkup(result) {
    // The approved mismatch state shows no result, and its dock waits with Save disabled.
    if (!result.comparable) {
      return dock('Waiting for a choice.', [{ action: 'save-diff', label: 'Save difference image', primary: true, disabled: true }]);
    }
    // A changed result joins the region sentence and the note in one muted paragraph, as the approved mock does.
    const figures = result.changed_pixels === 0
      ? html`<p class="muted">${comparisonSummary(result)}</p>`
      : html`${comparisonStatsMarkup(result)}`;
    const region = result.changed_pixels === 0 ? '' : changedRegionSentence(result);
    return html`${figures}
      <p class="muted">${region}Results describe pixels at this resolution only, not visual or perceptual sameness.</p>
      ${dock('Not saved to History.', [{ action: 'save-diff', label: 'Save difference image', primary: true }])}`;
  }

  // The whole result as one string, for the tests that count the buttons of each compare mode.
  function comparisonMarkup(result, options = {}) {
    return html`${comparisonVisualMarkup(result, options)}${comparisonSummaryMarkup(result)}`;
  }

  // The threshold applies only to a comparable Difference result.
  function thresholdShown() {
    return state.compareMode === 'diff' && state.comparison?.comparable !== false;
  }

  function renderComparison(root, result) {
    const visual = root.querySelector('[data-role="compare-visual"]');
    const summary = root.querySelector('[data-role="compare-result"]');
    const control = root.querySelector('[data-role="threshold-control"]');
    if (control) control.hidden = !thresholdShown();
    if (!visual || !summary) return;
    visual.innerHTML = comparisonVisualMarkup(result, { mode: state.compareMode, overlayOpacity: state.overlayOpacity });
    summary.innerHTML = comparisonSummaryMarkup(result);
    const differenceMap = visual.querySelector('img[alt="Difference map"]');
    if (differenceMap) {
      const revealMap = () => differenceMap.scrollIntoView({ block: 'nearest' });
      if (differenceMap.complete && differenceMap.naturalWidth) revealMap();
      else differenceMap.addEventListener('load', revealMap, { once: true });
    }
  }

  async function runComparison(root, alignment) {
    const visual = root.querySelector('[data-role="compare-visual"]');
    const summary = root.querySelector('[data-role="compare-result"]');
    state.alignment = alignment;
    try {
      const response = await postForm('/api/image-comparisons', buildComparisonForm(state.files.a, state.files.b, { alignment, threshold: state.threshold }));
      state.comparison = parseComparison(await response.json());
      renderComparison(root, state.comparison);
    } catch (error) {
      state.comparison = null;
      if (visual) visual.textContent = '';
      if (summary) summary.innerHTML = dock(error.message || 'Images could not be compared. Check the files and try again.', [
        { action: 'save-diff', label: 'Save difference image', primary: true, disabled: true },
      ], '', 'alert', 'ok-image-error');
    }
  }

  async function saveDifference() {
    const result = state.comparison;
    if (!result?.difference_png) { setStatus('There is no difference image yet.'); return; }
    try {
      const blob = dataUriToBlob(result.difference_png);
      const outcome = await window.officekitDownloadResultBlob(blob, `${baseNameOf(state.files.a)}-vs-${baseNameOf(state.files.b)}-difference.png`);
      setStatus(outcome.state === 'cancelled' ? 'Save cancelled.' : 'Difference image saved.');
    } catch (error) {
      setStatus(error.message || 'The difference image could not be saved.');
    }
  }

  async function encodeUri(root) {
    const target = root.querySelector('[data-role="uri-result"]');
    state.dataUri = null;
    target.innerHTML = dock('Encoding image as text…', []);
    try {
      const form = new FormData();
      form.append('file', state.files.file, state.files.file.name);
      const response = await postForm('/api/data-uris', form);
      state.dataUri = parseDataUri(await response.json());
      target.innerHTML = html`<span><strong>${state.dataUri.mime}</strong> · ${state.dataUri.byte_length} bytes → ${state.dataUri.data_uri_length} characters of text.</span>
        ${dock('Copy the URI or save it as text.', [{ action: 'copy-uri', label: 'Copy URI', primary: true }, { action: 'save-txt', label: 'Save .txt' }])}`;
    } catch (error) {
      target.innerHTML = dock(error.message, [], '', 'alert', 'ok-image-error');
    }
  }

  async function decodeUri(root) {
    const text = root.querySelector('[data-param="data_uri"]')?.value || '';
    const check = validateDataUriText(text);
    if (!check.ok) { setStatus(check.reason, { error: true }); return; }
    try {
      const body = new Blob([JSON.stringify({ data_uri: text })], { type: 'application/json' });
      setStatus('Saving image…');
      const response = await postForm('/api/data-uri-images', body);
      const blob = await response.blob();
      const subtype = (text.match(/^data:image\/([a-z+]+);/) || [])[1] || 'bin';
      const outcome = await window.officekitDownloadResultBlob(blob, `decoded-image.${subtype === 'svg+xml' ? 'svg' : subtype}`);
      setStatus(outcome.state === 'cancelled' ? 'Save cancelled.' : 'Image saved.');
    } catch (error) {
      const input = root.querySelector('[data-param="data_uri"]');
      const note = root.querySelector('[data-role="uri-check"]');
      input?.setAttribute('aria-invalid', 'true');
      if (note) note.textContent = error.message;
      setStatus(error.message, { error: true });
    }
  }

  function bindDataUri(root) {
    const body = root.querySelector('[data-role="data-uri-body"]');
    const renderBody = () => {
      const direction = collectParams(root).direction;
      if (direction === 'decode') {
        body.innerHTML = html`<label class="image-tools__field">Data URI<textarea rows="6" data-param="data_uri" aria-describedby="image-data-uri-check"></textarea></label>
          <p class="muted" id="image-data-uri-check" data-role="uri-check"></p>${dock('Paste a base64 image data URI to save it.', [{ action: 'save-decode', label: 'Save image', primary: true, disabled: true }])}`;
        const input = body.querySelector('[data-param="data_uri"]');
        const note = body.querySelector('[data-role="uri-check"]');
        const save = body.querySelector('[data-action="save-decode"]');
        const check = validateDataUriText(input.value);
        note.textContent = check.reason;
        save.disabled = !check.ok;
        return;
      }
      body.innerHTML = state.files.file
        ? html`${fileBar()}<div class="muted" data-role="uri-result">Encoding…</div>`
        : emptyState('file', 'Encode an image as base64 text. SVG is never previewed.');
      if (state.files.file) encodeUri(root);
    };
    root.querySelector('[data-param="direction"]').addEventListener('change', renderBody);
    root.addEventListener('input', event => {
      if (event.target.dataset.param !== 'data_uri') return;
      const check = validateDataUriText(event.target.value);
      const note = root.querySelector('[data-role="uri-check"]');
      const save = root.querySelector('[data-action="save-decode"]');
      if (note) note.textContent = check.ok ? 'Looks like an image data URI.' : check.reason;
      if (save) save.disabled = !check.ok;
      if (check.ok) event.target.removeAttribute('aria-invalid');
      else event.target.setAttribute('aria-invalid', 'true');
      setStatus(check.ok ? 'Ready to save the image.' : 'Paste a base64 image data URI.');
    });
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-action]');
      if (!button) return;
      if (button.dataset.action === 'save-decode') decodeUri(root);
      if (button.dataset.action === 'copy-uri' && state.dataUri) {
        window.officekitCopyResultText(state.dataUri.data_uri).then(() => setStatus('Data URI copied.'), error => setStatus(error.message));
      }
      if (button.dataset.action === 'save-txt' && state.dataUri) {
        window.officekitDownloadResultBlob(new Blob([state.dataUri.data_uri], { type: 'text/plain;charset=utf-8' }), `${baseNameOf(state.files.file)}-data-uri.txt`)
          .then(outcome => setStatus(outcome.state === 'cancelled' ? 'Save cancelled.' : 'Text saved.'), error => setStatus(error.message));
      }
    });
    renderBody();
  }

  // ---- Image to text: reads the image on this Mac through the shared client (officekit-image-text.js) ----
  const READERS = { vision: 'Apple Vision', rapidocr: 'the built-in OCR', tesseract: 'Tesseract' };

  function imageTextMarkup() {
    if (!state.files.file) {
      return html`<div class="image-tools__empty" data-role="image-text-drop"><p>Read the text in a screenshot, photo or scan on this Mac. Drop an image or paste one (⌘V).</p>${fileSlot('file')}<p class="muted" data-role="pick-error"></p></div>`;
    }
    return html`${fileBar()}<div class="image-text__result">
        <img class="image-text__preview" src="${urlFor('file')}" alt="The image being read">
        <label class="image-tools__field image-text__field">Recognised text<textarea rows="12" spellcheck="false" data-role="image-text-output" readonly></textarea></label>
      </div>
      ${dock('Reading text…', [{ action: 'save-text', label: 'Download .txt', disabled: true }, { action: 'copy-text', label: 'Copy text', primary: true, disabled: true }])}`;
  }

  async function readImageTextInto(root) {
    const token = ++state.imageText.token;
    const file = state.files.file;
    if (state.imageText.file === file && state.imageText.result) { showImageText(root, state.imageText.result); return; }
    state.imageText.result = null;
    state.imageText.file = null;
    try {
      const result = await window.officekitImageText.readImageText(file);
      if (token !== state.imageText.token) return;
      state.imageText.result = result;
      state.imageText.file = file;
      // The user may have moved to another Images view while it read: keep the result, show nothing.
      if (root.isConnected) showImageText(root, result);
    } catch (error) {
      if (token !== state.imageText.token || !root.isConnected) return;
      const output = root.querySelector('[data-role="image-text-output"]');
      if (output) output.value = '';
      setStatus(error.message || window.officekitImageText.FAILED, { error: true });
    }
  }

  function showImageText(root, result) {
    const output = root.querySelector('[data-role="image-text-output"]');
    if (output) { output.value = result.text; output.readOnly = false; }
    root.querySelectorAll('[data-action="copy-text"], [data-action="save-text"]').forEach(button => { button.disabled = !result.lines.length; });
    const summary = window.officekitImageText.summary(result);
    setStatus(result.lines.length ? `${summary} · read on this Mac with ${READERS[result.engine]}` : 'No text found in this image.');
  }

  function imageFromTransfer(transfer) {
    const file = [...(transfer?.files || [])].find(item => /^image\//.test(item.type) || isHeic(item));
    if (!file) return null;
    if (file.name && /\.[a-z0-9]+$/i.test(file.name)) return file;
    const extension = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/tiff': 'tiff', 'image/bmp': 'bmp' }[file.type] || 'png';
    return new File([file], `pasted-image.${extension}`, { type: file.type });
  }

  // ⌘V pastes an image into Image to text while that view is open (one document listener for the page's life).
  let imageTextPasteBound = false;
  function bindImageTextPaste() {
    if (imageTextPasteBound) return;
    imageTextPasteBound = true;
    document.addEventListener('paste', event => {
      if (state.slug !== 'image-text' || !state.section || state.section.classList.contains('hidden')) return;
      const active = document.activeElement;
      if (active?.isContentEditable || ['INPUT', 'TEXTAREA'].includes(active?.tagName)) return;
      const file = imageFromTransfer(event.clipboardData);
      if (!file) return;
      event.preventDefault();
      pickFile('file', file);
    });
  }

  function bindImageText(root) {
    bindImageTextPaste();
    root.addEventListener('dragover', event => { if ([...(event.dataTransfer?.types || [])].includes('Files')) event.preventDefault(); });
    root.addEventListener('drop', event => {
      const file = imageFromTransfer(event.dataTransfer);
      if (!file) return;
      event.preventDefault();
      pickFile('file', file);
    });
    root.addEventListener('click', event => {
      const button = event.target.closest('[data-action="copy-text"], [data-action="save-text"]');
      if (!button || button.disabled) return;
      const text = root.querySelector('[data-role="image-text-output"]')?.value || '';
      if (button.dataset.action === 'copy-text') {
        window.officekitCopyResultText(text).then(() => setStatus('Text copied.'), error => setStatus(error.message, { error: true }));
      } else {
        window.officekitDownloadResultBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), `${baseNameOf(state.files.file)}-text.txt`)
          .then(outcome => setStatus(outcome.state === 'cancelled' ? 'Save cancelled.' : 'Text saved.'), error => setStatus(error.message, { error: true }));
      }
    });
    if (state.files.file) void readImageTextInto(root);
  }

  async function saveIconPack(root) {
    const file = state.files.file;
    const params = collectParams(root);
    try {
      const response = await postForm('/api/icon-packs', buildIconPackForm(file, params, params.fit));
      const upscaled = response.headers.get('X-OfficeKit-Upscaled-Sizes');
      const note = root.querySelector('[data-role="upscale"]');
      if (note) note.textContent = upscaled ? `Enlarged sizes (edges may look soft): ${upscaled}` : '';
      const outcome = await downloadResponse(response, `${baseNameOf(file)}-icons`);
      setStatus(outcome.state === 'cancelled' ? 'Save cancelled.' : 'ZIP saved.');
    } catch (error) {
      setStatus(error.message);
    }
  }

  const RENDERERS = {
    compare: {
      markup() {
        // A missing image gets a picker; a chosen one gets an in-text "Change" link.
        const slot = (key, name) => (state.files[key]
          ? html`<div class="image-tools__filebar"><span>${name} · ${state.files[key].name}</span> · <button type="button" class="link" data-action="change-file" data-slot="${key}">Change ${name}</button>
              <input type="file" hidden accept="${ACCEPT}" data-slot="${key}"></div>`
          : html`<div class="image-tools__field"><span>Image ${name}</span>${fileSlot(key, false, `Choose image ${name}`)}</div>`);
        const pickers = html`<div class="image-tools__compare-inputs">${slot('a', 'A')}${slot('b', 'B')}</div>`;
        if (!state.files.a || !state.files.b) return html`${pickers}<p class="muted">Choose two images to compare them on this device.</p>`;
        return html`${pickers}
          <div class="image-tools__seg" role="tablist" aria-label="Compare view">
            <button type="button" role="tab" data-mode="side" aria-selected="${state.compareMode === 'side'}">Side by side</button>
            <button type="button" role="tab" data-mode="overlay" aria-selected="${state.compareMode === 'overlay'}">Overlay</button>
            <button type="button" role="tab" data-mode="diff" aria-selected="${state.compareMode === 'diff'}">Difference</button></div>
          <div data-role="compare-visual" class="image-tools__compare-visual"></div>
          <div class="image-tools__field" data-role="threshold-control"><span>Threshold (per channel, 0–255) <output data-role="threshold-output">${state.threshold}</output></span>
            <input type="range" min="0" max="255" value="${state.threshold}" data-param="threshold"></div>
          <div data-role="compare-result" class="image-tools__compare-result">Comparing…</div>`;
      },
      bind(root) {
        // The slider sits beside the result, not in it: renderComparison replaces the result and would drop focus.
        const thresholdControl = root.querySelector('[data-role="threshold-control"]');
        if (thresholdControl) thresholdControl.hidden = !thresholdShown();
        root.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => {
          state.compareMode = button.dataset.mode;
          root.querySelectorAll('[data-mode]').forEach(item => item.setAttribute('aria-selected', String(item === button)));
          if (thresholdControl) thresholdControl.hidden = !thresholdShown();
          if (state.comparison) renderComparison(root, state.comparison);
        }));
        const thresholdReadout = () => {
          const output = root.querySelector('[data-role="threshold-output"]');
          if (output) output.textContent = String(state.threshold);
        };
        root.addEventListener('input', event => {
          if (event.target.dataset.param === 'threshold') {
            state.threshold = Number(event.target.value);
            thresholdReadout();
            return;
          }
          if (event.target.dataset.param !== 'overlay-opacity') return;
          state.overlayOpacity = Number(event.target.value);
          const top = root.querySelector('.image-tools__overlay-top');
          if (top) top.style.opacity = String(state.overlayOpacity / 100);
          const output = root.querySelector('[data-role="overlay-output"]');
          if (output) output.textContent = `${state.overlayOpacity}%`;
        });
        root.addEventListener('change', event => {
          if (event.target.dataset.param !== 'threshold') return;
          state.threshold = Number(event.target.value);
          thresholdReadout();
          if (state.files.a && state.files.b) runComparison(root, state.alignment);
        });
        root.addEventListener('click', event => {
          const button = event.target.closest('[data-action]');
          if (!button) return;
          if (button.dataset.action === 'scale') runComparison(root, 'scale-b-to-a');
          if (button.dataset.action === 'save-diff') saveDifference();
        });
        if (state.files.a && state.files.b) runComparison(root, state.alignment);
      },
    },
    // One tool, two outputs: a single image (collage) or A4/Letter pages (contact sheet), with a live preview and drag to reorder.
    'collage-sheet': {
      markup() {
        if (state.sheetMode === 'pages') {
          return orderedMarkup({
            kind: 'contact-sheet',
            controls: html`<div class="image-tools__controls">
              <label class="image-tools__field">Page<select data-param="page"><option value="a4">A4</option><option value="letter">Letter</option></select></label>
              <label class="image-tools__field">Orientation<select data-param="orientation"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
              <label class="image-tools__field">Columns<input type="number" min="1" max="10" value="4" data-param="columns"></label>
              <label class="image-tools__field">Rows<input type="number" min="1" max="20" value="6" data-param="rows"></label>
              <label class="image-tools__check"><input type="checkbox" checked data-param="show_names"> File names under each image</label>
              <label class="image-tools__field">Output<select data-param="format"><option value="pdf">PDF</option><option value="png-zip">PNG pages in ZIP</option></select></label></div>`,
          });
        }
        return orderedMarkup({
          kind: 'collage',
          controls: html`<div class="image-tools__controls">
            <label class="image-tools__field">Columns<input type="number" min="1" max="10" value="3" data-param="columns"></label>
            <label class="image-tools__field">Cell width (px)<input type="number" min="16" max="4000" value="1200" data-param="cell_width"></label>
            <label class="image-tools__field">Cell height (px)<input type="number" min="16" max="4000" value="800" data-param="cell_height"></label>
            <label class="image-tools__field">Gap (px)<input type="number" min="0" max="200" value="20" data-param="gap"></label>
            <label class="image-tools__field">Padding (px)<input type="number" min="0" max="400" value="40" data-param="padding"></label>
            <label class="image-tools__field">Fit<select data-param="fit"><option value="contain">Contain</option><option value="cover">Cover</option></select></label>
            <label class="image-tools__field">Background<input type="color" value="#ffffff" data-param="background"></label>
            <label class="image-tools__field">Format<select data-param="format"><option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select></label></div>`,
        });
      },
      bind(root) { bindOrdered(root, state.sheetMode === 'pages' ? 'contact-sheet' : 'collage'); },
    },
    'data-uri': {
      markup() {
        return html`<div class="image-tools__controls"><label class="image-tools__field">Direction<select data-param="direction"><option value="encode">Image → URI</option><option value="decode">URI → Image</option></select></label></div>
          <div data-role="data-uri-body"></div>`;
      },
      bind: bindDataUri,
    },
    'image-text': {
      markup: imageTextMarkup,
      bind: bindImageText,
    },
    'icon-pack': {
      markup() {
        if (!state.files.file) return emptyState('file', 'Build favicons, Windows .ico and macOS .iconset sizes in one ZIP.');
        return html`${fileBar()}<div class="image-tools__controls">
          <fieldset><legend>Platforms</legend>
            <label class="image-tools__check"><input type="checkbox" checked data-param="web"> Web (favicon 16–48, PNG 16–512, apple-touch 180)</label>
            <label class="image-tools__check"><input type="checkbox" data-param="windows"> Windows (app.ico 16–256)</label>
            <label class="image-tools__check"><input type="checkbox" data-param="macos"> macOS (.iconset folder 16–1024)</label></fieldset>
          <label class="image-tools__field">Fit<select data-param="fit"><option value="pad">Pad transparent</option><option value="crop">Crop centre</option></select></label>
          <p class="muted">.icns is not built. Run iconutil on a Mac to convert the .iconset folder.</p>
          <p class="muted" data-role="upscale"></p></div>
          ${dock('Choose platforms and save the ZIP.', [{ action: 'save-zip', label: 'Save ZIP', primary: true }])}`;
      },
      bind(root) {
        root.addEventListener('click', event => {
          const button = event.target.closest('[data-action="save-zip"]');
          if (button && !button.disabled) saveIconPack(root);
        });
      },
    },
  };

  function renderView(slug) {
    const view = viewForSlug(slug);
    const section = ensureSection();
    if (!view) return;
    if (state.slug !== slug) {
      if (state.preview) state.preview.abort();
      revokeUrls();
    }
    state.slug = slug;
    if (slug !== 'image-text' && isHeic(state.files.file)) delete state.files.file;
    renderShell(section);
    markRail(slug);
    const main = section.querySelector('#image-tools-main');
    const renderer = RENDERERS[slug];
    main.innerHTML = html`<section class="image-tools__view" aria-labelledby="image-tools-view-title">
      <p class="eyebrow">Image tools · ${view.group}</p>
      <h2 id="image-tools-view-title">${view.title}</h2>
      <div class="image-tools__body" data-view="${slug}">${renderer.markup()}</div>
    </section>`;
    const body = main.querySelector('.image-tools__body');
    // The in-text "Change image" / "Change A" links open the hidden input of their slot.
    body.addEventListener('click', event => {
      const change = event.target.closest('[data-action="change-file"]');
      if (!change) return;
      body.querySelector(`input[type="file"][data-slot="${change.dataset.slot || 'file'}"]`)?.click();
    });
    // One delegated listener survives inputs that a renderer re-creates later (Data URI encode).
    body.addEventListener('change', event => {
      const input = event.target;
      if (input.type === 'file' && (input.dataset.slot === 'file' || input.dataset.slot === 'a' || input.dataset.slot === 'b')) {
        pickFile(input.dataset.slot, input.files[0]);
      }
    });
    renderer.bind(body);
  }

  // "collage-sheet:pages" opens the Collage & contact sheet on its PDF pages output.
  function openView(view) {
    const [slug, option] = String(view).split(':');
    if (!VIEWS.some(item => item.slug === slug)) return;
    if (slug === 'collage-sheet') state.sheetMode = option === 'pages' ? 'pages' : 'image';
    const section = ensureSection();
    section.classList.remove('hidden');
    renderView(slug);
  }

  window.addEventListener('hashchange', () => {
    const match = window.location.hash.match(/^#image-tools\/([a-z-]+)$/);
    if (!match || !state.section || state.section.classList.contains('hidden')) return;
    if (viewForSlug(match[1])) renderView(match[1]);
  });

  // Renders one view's markup with the given files (and optional state overrides) without touching the page.
  // Used by tests to count the buttons each view shows (AGENTS.md Button Limit).
  function viewMarkup(slug, files = {}, overrides = {}) {
    const saved = { files: state.files, ...Object.fromEntries(Object.keys(overrides).map(key => [key, state[key]])) };
    state.files = files;
    Object.assign(state, overrides);
    try {
      return RENDERERS[slug].markup();
    } finally {
      state.files = saved.files;
      Object.keys(overrides).forEach(key => { state[key] = saved[key]; });
    }
  }

  // Attaches one view's event handlers to a root without rendering it. Used by tests to drive bind() on a stub root.
  function bindView(slug, root, files = state.files) {
    const saved = state.files;
    state.files = files;
    try {
      RENDERERS[slug].bind(root);
    } finally {
      state.files = saved;
    }
  }

  window.OfficeKitImageTools = Object.freeze({ ...logic, dock, comparisonMarkup, dataUriToBlob, viewMarkup, openView, bindView });
})();
