// Copy text (OCR): the one client for POST /api/image-texts, shared by the Screenshot editor's Copy text tool
// and Images › Image to text. The text is read on this Mac (Apple Vision, else the bundled OCR); nothing is
// uploaded. The response is checked before anyone uses it, and the text is never logged.
(() => {
  'use strict';
  const root = typeof globalThis !== 'undefined' ? globalThis : window;
  const MAX_IMAGE_BYTES = 64 * 1024 * 1024;
  const MAX_LINES = 10_000;
  const MAX_LINE_LENGTH = 4096;
  const MAX_TEXT_BYTES = 1024 * 1024;
  const ENGINES = new Set(['vision', 'rapidocr', 'tesseract']);
  const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;
  const UNAVAILABLE = "Text reading isn't available on this Mac.";
  const FAILED = 'The text could not be read. Try a clearer image.';

  const whole = (value, min) => Number.isInteger(value) && value >= min;

  // The route's ImageText contract; anything else is treated as a failed read.
  function validResult(body) {
    if (!body || typeof body !== 'object' || typeof body.text !== 'string' || !Array.isArray(body.lines)) return false;
    if (!whole(body.width, 1) || !whole(body.height, 1) || !ENGINES.has(body.engine)) return false;
    if (body.language !== null && !(typeof body.language === 'string' && LANGUAGE.test(body.language))) return false;
    // A UTF-16 unit is at most 3 UTF-8 bytes, so only text that could be over the cap is encoded to measure it.
    if (body.lines.length > MAX_LINES || (body.text.length * 3 > MAX_TEXT_BYTES && new TextEncoder().encode(body.text).length > MAX_TEXT_BYTES)) return false;
    return body.lines.every(line => line && typeof line.text === 'string' && line.text.length >= 1 && line.text.length <= MAX_LINE_LENGTH
      && whole(line.x, 0) && whole(line.y, 0) && whole(line.width, 1) && whole(line.height, 1)
      && line.x + line.width <= body.width && line.y + line.height <= body.height);
  }

  // Reads the text in one image. Resolves to the checked result; rejects with a message fit to show.
  async function readImageText(blob, fetchImpl = root.fetch?.bind(root)) {
    if (!(blob instanceof Blob) || blob.size < 1 || blob.size > MAX_IMAGE_BYTES) throw new Error('Choose an image up to 64 MiB.');
    const form = new FormData();
    const name = typeof blob.name === 'string' && /\.(png|jpe?g|webp|bmp|tiff?|gif|heic|heif)$/i.test(blob.name) ? blob.name : 'image.png';
    form.set('file', blob, name);
    let response;
    try {
      response = await fetchImpl(root.officekitApiUrl('/api/image-texts'), { method: 'POST', body: form, cache: 'no-store' });
    } catch (_) { throw new Error(FAILED); }
    if (response.status === 503) throw new Error(UNAVAILABLE);
    if (!response.ok) {
      let message = FAILED;
      try {
        const error = await response.json();
        if (typeof error?.detail === 'string' && error.detail.length <= 240) message = error.detail;
      } catch (_) { /* Keep the safe message when the reply is not JSON. */ }
      throw new Error(message);
    }
    let body;
    try { body = await response.json(); } catch (_) { throw new Error(FAILED); }
    if (!validResult(body)) throw new Error(FAILED);
    return body;
  }

  // "English" for "en", in the app's own language; the code itself when the name is unknown.
  function languageName(code, locale = 'en') {
    if (typeof code !== 'string' || !LANGUAGE.test(code)) return '';
    try { return new Intl.DisplayNames([locale], { type: 'language' }).of(code) || code; } catch (_) { return code; }
  }

  // "1 line", "5 lines".
  const lineCount = count => `${count} ${count === 1 ? 'line' : 'lines'}`;

  // "5 lines · English", "1 line", or "No text found".
  function summary(result) {
    const count = result?.lines?.length || 0;
    if (!count) return 'No text found';
    const language = languageName(result.language);
    return `${lineCount(count)}${language ? ` · ${language}` : ''}`;
  }

  // The chosen lines (indexes into result.lines) in reading order, or all of them when none is chosen.
  function chosenText(result, chosen) {
    const lines = result?.lines || [];
    const picked = chosen?.size ? [...chosen].filter(index => lines[index]).sort((a, b) => a - b) : lines.map((_, index) => index);
    return picked.map(index => lines[index].text).join('\n');
  }

  root.officekitImageText = { readImageText, validResult, languageName, lineCount, summary, chosenText, UNAVAILABLE, FAILED };
})();
