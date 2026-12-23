/* Color converter (approved mock color-converter, 2026-12-04): one field, every format at once,
   pick from the screen. Everything runs in the page; nothing is sent anywhere. The pure model is
   exported for tests; the page binding runs only when a document exists. */
(function (global) {
  'use strict';

  const RECENT_LIMIT = 12;
  const DEBOUNCE_MS = 150;
  const MAX_INPUT_LENGTH = 128;
  const AA_RATIO = 4.5;
  const RECENT_KEY = 'officekit.colorConverter.recent';
  const FORMAT_KEY = 'officekit.colorConverter.copyFormat';
  const FORMATS = Object.freeze([
    { id: 'hex', label: 'HEX' },
    { id: 'rgb', label: 'RGB' },
    { id: 'hsl', label: 'HSL' },
    { id: 'hsv', label: 'HSV' },
    { id: 'swift', label: 'Swift' },
  ]);
  const NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/;

  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const shown = text => (text.length > 32 ? `${text.slice(0, 31)}…` : text);
  const fail = message => ({ ok: false, message });

  // ── Conversions (sRGB, channels 0–255, hue 0–360, percentages 0–100) ──
  function hslToRgb(h, s, l) {
    const sat = s / 100, light = l / 100;
    const k = n => (n + h / 30) % 12;
    const a = sat * Math.min(light, 1 - light);
    const f = n => light - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
    return [f(0), f(8), f(4)].map(value => Math.round(value * 255));
  }

  function hsvToRgb(h, s, v) {
    const sat = s / 100, value = v / 100;
    const f = n => {
      const k = (n + h / 60) % 6;
      return value - value * sat * Math.max(0, Math.min(k, 4 - k, 1));
    };
    return [f(5), f(3), f(1)].map(channel => Math.round(channel * 255));
  }

  function hueOf(r, g, b, max, delta) {
    if (delta === 0) return 0;
    let hue;
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    return hue < 0 ? hue + 360 : hue;
  }

  function rgbToHsl({ r, g, b }) {
    const [red, green, blue] = [r, g, b].map(value => value / 255);
    const max = Math.max(red, green, blue), min = Math.min(red, green, blue), delta = max - min;
    const light = (max + min) / 2;
    const sat = delta === 0 ? 0 : delta / (1 - Math.abs(2 * light - 1));
    return [hueOf(red, green, blue, max, delta), sat * 100, light * 100];
  }

  function rgbToHsv({ r, g, b }) {
    const [red, green, blue] = [r, g, b].map(value => value / 255);
    const max = Math.max(red, green, blue), min = Math.min(red, green, blue), delta = max - min;
    return [hueOf(red, green, blue, max, delta), max === 0 ? 0 : (delta / max) * 100, max * 100];
  }

  // ── Parsing ──
  function parseHex(raw, digits) {
    const bad = [...digits].find(ch => !/[0-9a-f]/i.test(ch));
    if (bad !== undefined) return fail(`${shown(raw)}: ${bad === ' ' ? 'a space' : bad} isn't a hex digit`);
    if (![3, 4, 6, 8].includes(digits.length)) return fail(`${shown(raw)}: HEX needs 3, 4, 6 or 8 digits, not ${digits.length}`);
    const full = digits.length <= 4 ? [...digits].map(ch => ch + ch).join('') : digits;
    const [r, g, b] = [0, 2, 4].map(index => parseInt(full.slice(index, index + 2), 16));
    const alpha = full.length === 8;
    return { ok: true, format: 'hex', alpha, color: { r, g, b, a: alpha ? parseInt(full.slice(6, 8), 16) / 255 : 1 } };
  }

  function readNumber(token, name, what) {
    const match = /^(.*?)(%|deg)?$/i.exec(token);
    if (!match || !NUMBER.test(match[1])) return { error: `${name}(): "${shown(token)}" isn't a number` };
    return { value: Number(match[1]), unit: (match[2] || '').toLowerCase(), what };
  }

  function readAlpha(token, name) {
    const read = readNumber(token, name, 'opacity');
    if (read.error) return read;
    if (read.unit === 'deg') return { error: `${name}(): opacity can't be in degrees` };
    const value = read.unit === '%' ? read.value / 100 : read.value;
    if (value < 0 || value > 1) return { error: `${name}(): opacity must be 0–1 or 0–100%, not ${token}` };
    return { value };
  }

  function parseFunction(raw, name, body) {
    const family = name.replace(/a$/, '').replace(/^hsb$/, 'hsv');
    let main = body, alphaToken = null;
    if (body.includes('/')) {
      const parts = body.split('/');
      if (parts.length !== 2) return fail(`${name}(): use one / before the opacity`);
      [main, alphaToken] = [parts[0], parts[1].trim()];
    }
    const tokens = main.includes(',') ? main.split(',').map(token => token.trim()) : main.trim().split(/\s+/).filter(Boolean);
    if (alphaToken === null && tokens.length === 4) alphaToken = tokens.pop();
    if (tokens.length !== 3 || tokens.some(token => !token) || alphaToken === '') return fail(`${name}() needs 3 values, plus an optional opacity`);
    const reads = tokens.map(token => readNumber(token, name));
    const broken = reads.find(read => read.error);
    if (broken) return fail(broken.error);
    let a = 1;
    if (alphaToken !== null) {
      const alpha = readAlpha(alphaToken, name);
      if (alpha.error) return fail(alpha.error);
      a = alpha.value;
    }
    let rgb;
    if (family === 'rgb') {
      const names = ['red', 'green', 'blue'];
      const values = [];
      for (const [index, read] of reads.entries()) {
        if (read.unit === 'deg') return fail(`rgb(): ${names[index]} can't be in degrees`);
        const value = read.unit === '%' ? read.value * 2.55 : read.value;
        if (value < 0 || value > 255) return fail(`rgb(): ${names[index]} must be 0–255, not ${tokens[index]}`);
        values.push(Math.round(value));
      }
      rgb = values;
    } else {
      const [hue, second, third] = reads;
      if (hue.unit === '%') return fail(`${family}(): hue is in degrees, not a percentage`);
      if (hue.value < 0 || hue.value > 360) return fail(`${family}(): hue must be 0–360, not ${tokens[0]}`);
      const labels = family === 'hsl' ? ['saturation', 'lightness'] : ['saturation', 'brightness'];
      for (const [index, read] of [second, third].entries()) {
        if (read.unit === 'deg') return fail(`${family}(): ${labels[index]} is a percentage, not degrees`);
        if (read.value < 0 || read.value > 100) return fail(`${family}(): ${labels[index]} must be 0–100%, not ${tokens[index + 1]}`);
      }
      rgb = family === 'hsl' ? hslToRgb(hue.value, second.value, third.value) : hsvToRgb(hue.value, second.value, third.value);
    }
    const [r, g, b] = rgb;
    return { ok: true, format: family, alpha: alphaToken !== null, color: { r, g, b, a } };
  }

  /** Reads any supported syntax. Returns {ok, format, alpha, color:{r,g,b,a}} or {ok:false, message}. */
  function parseColor(input) {
    if (typeof input !== 'string') return fail('Type or paste a color: HEX, rgb(), hsl() or hsv().');
    const raw = input.trim();
    if (!raw) return fail('Type or paste a color: HEX, rgb(), hsl() or hsv().');
    if (raw.length > MAX_INPUT_LENGTH) return fail(`That's longer than ${MAX_INPUT_LENGTH} characters.`);
    if (raw.startsWith('#')) return parseHex(raw, raw.slice(1));
    if (/^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(raw)) return parseHex(raw, raw);
    const call = /^([a-z]+)\s*\(([\s\S]*)$/i.exec(raw);
    if (call) {
      const name = call[1].toLowerCase();
      if (!['rgb', 'rgba', 'hsl', 'hsla', 'hsv', 'hsva', 'hsb'].includes(name)) return fail(`${shown(raw)}: ${name}() isn't supported. Use HEX, rgb(), hsl() or hsv().`);
      if (!call[2].trimEnd().endsWith(')')) return fail(`${name}(: close the bracket`);
      return parseFunction(raw, name, call[2].trimEnd().slice(0, -1));
    }
    return fail(`${shown(raw)} isn't a color this reads. Use HEX, rgb(), hsl() or hsv().`);
  }

  function describe(parsed) {
    const label = FORMATS.find(format => format.id === parsed.format)?.label || parsed.format.toUpperCase();
    return parsed.alpha ? `${label} with alpha` : label;
  }

  // ── Formatting ──
  const percent = a => `${Math.round(a * 100)}%`;
  const trim = (value, places) => String(Number(value.toFixed(places)));
  const hex2 = value => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0').toUpperCase();

  function formatColor(color, format) {
    const { r, g, b, a } = color;
    const translucent = a < 1;
    const tail = translucent ? ` / ${percent(a)}` : '';
    if (format === 'hex') return `#${hex2(r)}${hex2(g)}${hex2(b)}${translucent ? hex2(a * 255) : ''}`;
    if (format === 'rgb') return `rgb(${r} ${g} ${b}${tail})`;
    if (format === 'hsl' || format === 'hsv') {
      const [h, s, x] = (format === 'hsl' ? rgbToHsl : rgbToHsv)(color).map(Math.round);
      return `${format}(${h % 360} ${s}% ${x}%${tail})`;
    }
    if (format === 'swift') return `Color(red: ${trim(r / 255, 3)}, green: ${trim(g / 255, 3)}, blue: ${trim(b / 255, 3)}, opacity: ${trim(a, 2)})`;
    throw new Error(`Unknown color format: ${format}`);
  }

  const formatAll = color => FORMATS.map(format => ({ ...format, value: formatColor(color, format.id) }));

  // ── WCAG 2 contrast. A see-through color is scored as it looks: blended over white. ──
  const onWhite = ({ r, g, b, a = 1 }) => Object.fromEntries(Object.entries({ r, g, b }).map(([key, value]) => [key, Math.round(value * a + 255 * (1 - a))]));
  function relativeLuminance({ r, g, b }) {
    const [red, green, blue] = [r, g, b].map(value => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }

  function contrastRatio(first, second) {
    const [light, dark] = [relativeLuminance(first), relativeLuminance(second)].sort((x, y) => y - x);
    return (light + 0.05) / (dark + 0.05);
  }

  // Shown to one decimal, rounded down, so a ratio that fails AA never reads as 4.5.
  const ratioText = ratio => (Math.floor(ratio * 10) / 10).toFixed(1);

  function contrastChecks(color) {
    const white = { r: 255, g: 255, b: 255 };
    const ratio = contrastRatio(onWhite(color), white);
    const verdict = { ratio, text: ratioText(ratio), pass: ratio >= AA_RATIO };
    return [
      { id: 'text', label: 'Text on this color', ...verdict },
      { id: 'white', label: 'This color on white', ...verdict },
    ];
  }

  // ── Recent colors (last 12, kept on this Mac) ──
  const RECENT_PATTERN = /^#[0-9A-F]{6}(?:[0-9A-F]{2})?$/;
  function addRecent(list, hex) {
    const value = String(hex || '').toUpperCase();
    if (!RECENT_PATTERN.test(value)) return [...(list || [])].slice(0, RECENT_LIMIT);
    return [value, ...(list || []).filter(item => item !== value)].slice(0, RECENT_LIMIT);
  }

  function loadRecent(storage) {
    try {
      const parsed = JSON.parse(storage?.getItem(RECENT_KEY) || '[]');
      if (!Array.isArray(parsed)) return [];
      return [...new Set(parsed.filter(item => typeof item === 'string' && RECENT_PATTERN.test(item)))].slice(0, RECENT_LIMIT);
    } catch {
      return [];
    }
  }

  function saveRecent(storage, list) {
    try { storage?.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_LIMIT))); } catch { /* storage may be off */ }
  }

  const model = {
    RECENT_LIMIT, DEBOUNCE_MS, AA_RATIO, RECENT_KEY, FORMATS,
    parseColor, describe, formatColor, formatAll, rgbToHsl, rgbToHsv, hslToRgb, hsvToRgb,
    relativeLuminance, contrastRatio, contrastChecks, onWhite, ratioText, addRecent, loadRecent, saveRecent,
  };
  global.OfficeKitColor = model;
  if (typeof module === 'object' && module.exports) module.exports = model;
  if (typeof document === 'undefined') return;

  // ── Page ──
  const el = id => document.getElementById(id);
  const storage = (() => { try { return global.localStorage; } catch { return null; } })();
  const state = {
    color: { r: 31, g: 111, b: 235, a: 128 / 255 },
    format: 'hex',
    copyFormat: (() => { try { return storage?.getItem(FORMAT_KEY) || 'hex'; } catch { return 'hex'; } })(),
    recent: loadRecent(storage),
    timer: null,
  };
  if (!FORMATS.some(format => format.id === state.copyFormat)) state.copyFormat = 'hex';

  const nativeInvoke = () => global.__TAURI__?.core?.invoke;
  const labelOf = id => FORMATS.find(format => format.id === id)?.label || 'HEX';

  function showStatus(text, kind = 'info') {
    const status = el('color-status');
    if (!status) return;
    if (global.officekitOutcome?.show) global.officekitOutcome.show(status, { state: kind, text });
    else status.textContent = text;
    status.querySelectorAll('.officekit-bug-report-cta').forEach(node => node.remove());
  }

  function renderRows() {
    const host = el('color-formats');
    if (!host) return;
    const formats = formatAll(state.color);
    // Update in place: replacing rows while a click is in flight (the field's blur re-renders) would lose the click.
    if (host.children.length === formats.length) {
      formats.forEach(format => { const value = el(`color-value-${format.id}`); if (value) value.textContent = format.value; });
      return;
    }
    host.replaceChildren(...formats.map(format => {
      const row = document.createElement('div');
      row.className = 'ok-color-row';
      row.setAttribute('role', 'listitem');
      row.dataset.colorFormat = format.id;
      if (format.id === state.copyFormat) row.dataset.selected = 'true';
      const key = document.createElement('span');
      key.className = 'ok-color-k';
      key.textContent = format.label;
      const value = document.createElement('output');
      value.className = 'ok-color-v';
      value.id = `color-value-${format.id}`;
      value.textContent = format.value;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'ok-text-link link ok-row-action';
      copy.dataset.colorCopy = format.id;
      copy.setAttribute('aria-label', `Copy ${format.label}`);
      copy.textContent = 'Copy';
      row.append(key, value, copy);
      return row;
    }));
  }

  function renderContrast() {
    const shown = onWhite(state.color), solid = `rgb(${shown.r} ${shown.g} ${shown.b})`;
    for (const check of contrastChecks(state.color)) {
      const box = el(`color-contrast-${check.id}`);
      if (!box) continue;
      if (check.id === 'text') { box.style.background = solid; box.style.color = '#fff'; box.style.borderColor = solid; }
      else { box.style.background = '#fff'; box.style.color = solid; }
      const badge = box.querySelector('[data-contrast-badge]');
      badge.textContent = `${check.text} · ${check.pass ? 'AA' : 'Fail'}`;
      badge.dataset.pass = String(check.pass);
      box.setAttribute('aria-label', `${check.label}: contrast ${check.text} to 1, ${check.pass ? 'passes AA' : 'fails AA'}`);
    }
  }

  function renderRecent() {
    const host = el('color-recent');
    if (!host) return;
    host.replaceChildren(...state.recent.map(hex => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ok-color-chip ok-row-action';
      chip.dataset.colorRecent = hex;
      chip.style.setProperty('--chip', hex);
      chip.title = hex;
      chip.setAttribute('aria-label', `Use ${hex}`);
      return chip;
    }));
    el('color-recent-empty')?.toggleAttribute('hidden', state.recent.length > 0);
  }

  function renderCopyButton() {
    const button = el('color-copy-button');
    if (button) button.textContent = `Copy ${labelOf(state.copyFormat)}`;
    document.querySelectorAll('#color-formats .ok-color-row').forEach(row => {
      if (row.dataset.colorFormat === state.copyFormat) row.dataset.selected = 'true';
      else delete row.dataset.selected;
    });
  }

  function render() {
    const { r, g, b, a } = state.color;
    const fill = el('color-swatch-fill');
    if (fill) fill.style.background = `rgb(${r} ${g} ${b} / ${a})`;
    const swatch = el('color-swatch');
    swatch?.setAttribute('aria-label', `Colour preview: ${formatColor(state.color, 'hex')}`);
    const label = el('color-swatch-label');
    if (label) label.textContent = a < 1 ? `${percent(a)} opaque` : 'Opaque';
    const slider = el('color-opacity');
    if (slider) {
      slider.value = String(Math.round(a * 100));
      slider.style.setProperty('--solid', `rgb(${r} ${g} ${b})`);
    }
    const opacity = el('color-opacity-value');
    if (opacity) opacity.textContent = percent(a);
    const panel = el('color-panel-input');
    if (panel) panel.value = formatColor({ r, g, b, a: 1 }, 'hex').toLowerCase();
    renderRows();
    renderContrast();
    renderCopyButton();
  }

  function apply(text) {
    const input = el('color-input');
    const detect = el('color-detect');
    const hint = el('color-hint');
    const parsed = parseColor(text);
    if (!parsed.ok) {
      input?.setAttribute('aria-invalid', 'true');
      if (detect) { detect.textContent = ''; detect.dataset.tone = 'error'; }
      if (hint) { hint.textContent = `${parsed.message.replace(/\.$/, '')}. The last valid color stays shown.`; hint.dataset.tone = 'error'; }
      return false;
    }
    input?.removeAttribute('aria-invalid');
    state.color = parsed.color;
    state.format = parsed.format;
    if (detect) { detect.textContent = `✓ ${describe(parsed)}`; detect.dataset.tone = 'ok'; }
    if (hint) { hint.textContent = 'Paste or type any format: HEX, rgb(), hsl() or hsv().'; delete hint.dataset.tone; }
    render();
    return true;
  }

  function setColor(color, { remember = false } = {}) {
    const input = el('color-input');
    const format = state.format === 'swift' ? 'hex' : state.format;
    if (input) input.value = formatColor(color, format);
    apply(input ? input.value : formatColor(color, 'hex'));
    if (remember) rememberCurrent();
  }

  function rememberCurrent() {
    state.recent = addRecent(state.recent, formatColor(state.color, 'hex'));
    saveRecent(storage, state.recent);
    renderRecent();
  }

  function chooseFormat(id) {
    if (!FORMATS.some(format => format.id === id)) return;
    state.copyFormat = id;
    try { storage?.setItem(FORMAT_KEY, id); } catch { /* storage may be off */ }
    renderCopyButton();
  }

  async function copy(id) {
    chooseFormat(id);
    const text = formatColor(state.color, id);
    try {
      if (typeof global.officekitCopyResultText === 'function') await global.officekitCopyResultText(text);
      else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else throw new Error('Clipboard access is unavailable.');
      rememberCurrent();
      showStatus(`Copied ${labelOf(id)}: ${text}`, 'success');
    } catch {
      showStatus('Could not copy. Try again.', 'error');
    }
  }

  async function pickFromScreen() {
    const invoke = nativeInvoke();
    if (!invoke) return;
    const button = el('color-pick-screen');
    if (button) button.disabled = true;
    showStatus('Click anywhere on screen to pick a color. Esc cancels.', 'info');
    try {
      const picked = await invoke('color_sample_screen');
      if (!picked) { showStatus('Pick cancelled.', 'info'); return; }
      const valid = ['red', 'green', 'blue'].every(key => Number.isInteger(picked[key]) && picked[key] >= 0 && picked[key] <= 255)
        && typeof picked.alpha === 'number' && picked.alpha >= 0 && picked.alpha <= 1;
      if (!valid) throw new Error('That color could not be read. Try another spot.');
      setColor({ r: picked.red, g: picked.green, b: picked.blue, a: picked.alpha }, { remember: true });
      showStatus(`Picked ${formatColor(state.color, 'hex')} from the screen.`, 'success');
    } catch (error) {
      showStatus(typeof error === 'string' ? error : error?.message || 'Pick from screen is unavailable.', 'error');
    } finally {
      if (button) button.disabled = false;
    }
  }

  function bind() {
    const page = el('tab-color');
    const input = el('color-input');
    if (!page || !input || page.dataset.bound === 'true') return;
    page.dataset.bound = 'true';
    el('color-pick-screen')?.toggleAttribute('hidden', typeof nativeInvoke() !== 'function');
    input.addEventListener('input', () => {
      clearTimeout(state.timer);
      state.timer = setTimeout(() => apply(input.value), DEBOUNCE_MS);
    });
    input.addEventListener('change', () => { clearTimeout(state.timer); if (apply(input.value)) rememberCurrent(); });
    el('color-opacity')?.addEventListener('input', event => {
      const a = clamp(Number(event.target.value) / 100, 0, 1);
      setColor({ ...state.color, a });
    });
    el('color-open-panel')?.addEventListener('click', () => el('color-panel-input')?.click());
    el('color-panel-input')?.addEventListener('input', event => {
      const parsed = parseColor(event.target.value);
      if (parsed.ok) setColor({ ...parsed.color, a: state.color.a });
    });
    el('color-panel-input')?.addEventListener('change', () => rememberCurrent());
    el('color-pick-screen')?.addEventListener('click', pickFromScreen);
    el('color-copy-button')?.addEventListener('click', () => copy(state.copyFormat));
    el('color-clear-recent')?.addEventListener('click', () => {
      state.recent = [];
      saveRecent(storage, state.recent);
      renderRecent();
      showStatus('Recent colors cleared.', 'info');
    });
    page.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      const copyLink = target?.closest('[data-color-copy]');
      if (copyLink) { copy(copyLink.dataset.colorCopy); return; }
      const chip = target?.closest('[data-color-recent]');
      if (chip) {
        const parsed = parseColor(chip.dataset.colorRecent);
        if (parsed.ok) { state.format = 'hex'; setColor(parsed.color); }
        return;
      }
      const row = target?.closest('.ok-color-row');
      if (row) chooseFormat(row.dataset.colorFormat);
    });
    renderRecent();
    if (!apply(input.value)) render();
  }

  global.officekitColorConverter = { apply, setColor, chooseFormat, state };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
})(typeof window !== 'undefined' ? window : globalThis);
