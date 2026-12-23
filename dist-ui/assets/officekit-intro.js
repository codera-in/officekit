// One small drawing per tool page: what it does, not a generic icon. 120 x 76. Parts inside mv() move while the card is pointed at.
// Classes: w paper, g gray fill, a accent fill, s soft accent, o gray line, l accent line, x faint.
const r = (x, y, w, h, c = 'g', rx = 1.5) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" class="${c}"/>`;
const d = (p, c = 'l') => `<path d="${p}" class="${c}"/>`;
const o = (x, y, n, c = 'g') => `<circle cx="${x}" cy="${y}" r="${n}" class="${c}"/>`;
const t = (x, y, s, n = 13, c = 'a') => `<text x="${x}" y="${y}" font-size="${n}" text-anchor="middle" class="${c}">${s}</text>`;
const mv = (x, y, a, ...k) => `<g class="m" style="--x:${x}px;--y:${y}px;--r:${a}deg">${k.join('')}</g>`;
const rows = (x, y, w, n, c = 'g', gap = 6) => Array.from({ length: n }, (_, i) => r(x, y + i * gap, i === n - 1 && n > 1 ? w * .6 : w, 2.4, c)).join('');
const pg = (x, y, n = 4, c = 'g', w = 32, h = 42) => r(x, y, w, h, 'w', 3) + rows(x + 6, y + 8, w - 12, n, c);
// A photo is a print with a view in it: two bands of sky, a sun and two hills (p1 to p5 in look.css), never a gray outline.
const view = (x, y, w, h) => { const f = (a, b) => `${(x + w * a).toFixed(1)} ${(y + h * b).toFixed(1)}`;
  return r(x, y, w, h, 'p1', 1) + d(`M${f(0, .42)}L${f(1, .42)}L${f(1, 1)}L${f(0, 1)}z`, 'p2') + o(x + w * .72, y + h * .3, Math.min(w, h) * .12, 'p3') + d(`M${f(.18, 1)}L${f(.62, .42)}L${f(1, .84)}L${f(1, 1)}z`, 'p4') + d(`M${f(0, 1)}L${f(0, .72)}L${f(.28, .48)}L${f(.74, 1)}z`, 'p5'); };
const hl = (...k) => `<g class="hl">${k.join('')}</g>`; // a mark on a photo keeps a paper-colored edge, so it reads on any part of it
const img = (x, y, w = 38, h = 30) => r(x, y, w, h, 'w', 3) + view(x + 3, y + 3, w - 6, h - 6);
const table = (x, y, w, h, c = 'a') => r(x, y, w, h, 'w', 3) + r(x, y, w, h / 4, c, 3) + [2, 3].map(i => d(`M${x} ${y + h / 4 * i}h${w}`, 'o')).join('') + [1, 2].map(i => d(`M${x + w / 3 * i} ${y + h / 4}v${h * .75}`, 'o')).join('');
const cal = (x, y, s, c = 'a') => r(x, y, 34, 32, 'w', 4) + r(x, y, 34, 9, c, 3) + t(x + 17, y + 25, s, 13, 'k');
const clock = (x, y, n, h, m, c = 'l') => o(x, y, n, 'w') + d(`M${x} ${y}L${h}M${x} ${y}L${m}`, c);
const folder = (x, y, c = 'w') => d(`M${x} ${y + 4}a3 3 0 0 1 3-3h9l4 5h17a3 3 0 0 1 3 3v17a3 3 0 0 1-3 3H${x + 3}a3 3 0 0 1-3-3z`, c);
const lens = (x, y) => o(x, y, 9, 'n') + d(`M${x + 6.500} ${y + 6.500}l7 7`, 'l2');
const wave = (x, y, hs, c = 'a') => hs.map((h, i) => r(x + i * 5, y - h / 2, 2.6, h, c, 1.3)).join('');
const arrow = (x, y, w = 14) => d(`M${x} ${y}h${w}m-5-5 5 5-5 5`);
const bars = (x, y, hs, last = 1) => hs.map((h, i) => r(x + i * 11, y - h, 7, h, i >= hs.length - last ? 'a' : 'g')).join('');
const lockPic = (x, y, open) => mv(0, open ? -3 : 1, 0, d(`M${x + 5} ${y + 9}V${y + 4}a6 6 0 0 1 12 0${open ? '' : 'v5'}`, 'l2')) + r(x, y + 9, 22, 16, 'a', 4);

const PICS = {
  pdf_merge: mv(5, 0, 0, pg(6, 14), pg(18, 20)) + arrow(56, 38, 12) + mv(-2, 0, 0, r(76, 13, 36, 50, 'w', 3) + rows(82, 21, 24, 6, 'a')),
pdf_split: pg(24, 17, 5) + pg(30, 13, 5) + mv(7, 0, 5, pg(68, 17, 5, 'a')) + d('M50 66h26m-6-5 6 5-6 5'),
  pdf_interleave: mv(3, 0, 0, pg(6, 6, 2, 'g', 28, 28)) + mv(3, 0, 0, pg(6, 42, 2, 'a', 28, 28)) + arrow(40, 38, 10) + [0, 1, 2, 3].map(i => r(58 + i * 12, 14 + i * 3, 24, 40, 'w', 3) + r(62 + i * 12, 20 + i * 3, 4, 28, i % 2 ? 'a' : 'g')).join(''),
  pdf_n_up: r(36, 8, 48, 60, 'w', 3) + [[41, 13], [62, 13], [41, 40], [62, 40]].map(([x, y], i) => mv(i % 2 ? -1.5 : 1.5, i > 1 ? -1.500 : 1.5, 0, r(x, y, 17, 23, i ? 'g x' : 's', 2))).join(''),
  pdf_booklet: mv(0, 0, -4, d('M60 18 24 11v46l36 8z', 'w') + t(42, 45, 8, 18, 'k')) + mv(0, 0, 4, d('M60 18l36-7v46l-36 8z', 'w') + t(78, 45, 1, 18)) + d('M60 18v47'),
  pdf_delete_pages: pg(12, 17) + pg(76, 17) + mv(0, 12, 6, `<g class="x">${pg(44, 17)}</g>`, d('M53 32l14 14m0-14-14 14', 'l2')),
  pdf_reorder_pages: pg(10, 20) + mv(33, 0, 0, pg(44, 20, 4, 'a')) + mv(-33, 0, 0, pg(78, 20)),
  pdf_rotate_pages: mv(0, 0, 90, pg(40, 11, 6, 'g', 38, 52)) + d('M92 20a34 34 0 0 1-6 38m0-11v11h11', 'l2'),
  pdf_resize_pages: d('M34 6h52v64H34z', 'dash') + pg(43, 17, 5, 'g', 34, 42) + mv(3, 3, 0, d('M76 58l7 8m0-7v7h-7', 'l2')),
  pdf_crop_margins: `<g class="x">${r(34, 8, 52, 60, 'w', 3)}</g>` + rows(47, 26, 26, 5) + mv(2, 2, 0, d('M42 28v-9h9')) + mv(-2, -2, 0, d('M78 48v9h-9')),
  pdf_editor: r(32, 9, 56, 58, 'w', 3) + rows(40, 18, 40, 3) + d('M41 53c4-12 8-12 7-3s5-6 8-6 1 6 4 5 5-4 10-3') + mv(6, -3, 0, d('M74 49l11-13 4 4-12 12-4 1z', 'a')),
  pdf_watermark: pg(35, 7, 7, 'g', 50, 62) + mv(0, 0, 8, `<g transform="rotate(-32 60 38)">${t(60, 43, 'DRAFT', 14)}</g>`),
  pdf_page_numbers: [0, 1, 2].map(i => pg(12 + i * 34, 12, 3) + mv(0, -2, 0, t(28 + i * 34, 48, i + 1, 12))).join(''),
  pdf_header_footer: r(38, 8, 44, 60, 'w', 3) + mv(0, 2, 0, r(43, 13, 34, 5, 'a')) + rows(43, 26, 34, 4) + mv(0, -2, 0, r(43, 58, 20, 5, 'a')),
  pdf_bates: pg(34, 9, 5, 'g', 52, 58) + mv(0, -3, 0, r(48, 50, 46, 13, 'a', 3) + t(71, 60, '000142', 10, 'c')),
  pdf_flatten: mv(0, -4, 0, d('M60 10 92 24 60 38 28 24z', 's')) + d('M28 36 60 50 92 36', 'o') + mv(0, -5, 0, d('M28 48 60 62 92 48', 'o')),
  pdf_compress: mv(0, 3, 0, d('M60 4v13m-5-5 5 5 5-5')) + mv(0, -3, 0, d('M60 72V59m-5 5 5-5 5 5')) + r(38, 22, 44, 32, 'w', 3) + rows(45, 30, 30, 3, 's', 7),
  pdf_to_images: pg(16, 17) + arrow(53, 38, 12) + mv(3, 0, 3, img(72, 23, 38, 30, 's')),
  pdf_from_images: mv(3, 0, -3, img(10, 23, 38, 30)) + arrow(53, 38, 12) + pg(72, 17, 4, 's'),
  pdf_from_documents: mv(-2, 0, -4, r(14, 17, 32, 42, 'w', 3) + t(30, 42, 'TXT', 11, 'k')) + arrow(52, 38, 12) + r(72, 17, 32, 42, 'a', 3) + t(88, 42, 'PDF', 11, 'c'),
  pdf_table_extractor: pg(16, 17) + mv(6, 0, 0, table(42, 24, 56, 34)),
  pdf_text_extract: pg(20, 17) + mv(5, 0, 0, t(82, 46, 'Abc', 22)),
  pdf_grayscale: r(36, 8, 48, 60, 'w', 3) + mv(-2, 0, 0, d('M60 20a18 18 0 0 0 0 36z', 'a')) + mv(2, 0, 0, d('M60 20a18 18 0 0 1 0 36z', 'g')),
  pdf_protect: pg(38, 9, 5, 'g', 44, 58) + lockPic(66, 36), pdf_unlock: pg(38, 9, 5, 'g', 44, 58) + lockPic(66, 36, 1),
  pdf_compare: pg(20, 13, 6, 'g', 36, 50) + pg(64, 13, 6, 'g', 36, 50) + mv(0, 0, 0, r(69, 31, 26, 5, 'a')) + r(25, 31, 20, 5, 's'),
  pdf_metadata_view: pg(38, 9, 6, 'g', 44, 58) + mv(-12, -8, 0, lens(76, 44)),
  image_batch: `<g class="x">${img(12, 10, 64, 50)}</g>` + mv(-5, -4, 0, img(72, 36, 38, 29, 's')),
  screenshot_editor: img(24, 12, 72, 52) + hl(r(32, 34, 26, 20, 'n', 2), mv(-4, 3, 0, d('M88 24 66 38m2-8-2 8 8 1', 'l2'))),
  image_collage_sheet: mv(1.500, 1.5, 0, img(25, 7, 34, 29)) + mv(-1.5, 1.5, 0, img(62, 7, 33, 29)) + mv(1.5, -1.5, 0, img(25, 39, 34, 29)) + mv(-1.5, -1.5, 0, img(62, 39, 33, 29, 's')),
  image_icon_pack: mv(0, -3, 0, r(16, 18, 40, 40, 'a', 10)) + mv(0, -2, 0, r(64, 30, 28, 28, 's', 7)) + r(98, 44, 14, 14, 'g', 4),
  image_text: `<g class="x">${img(30, 14, 60, 48)}</g>` + hl(t(60, 46, 'Text', 19)) + mv(-2, -2, 0, d('M24 20v-10h10')) + mv(2, 2, 0, d('M96 56v10H86')),
  image_compare: img(26, 13, 68, 50) + d('M60 16h31v44H60z', 's x') + hl(mv(-14, 0, 0, d('M60 9v58', 'l2') + o(60, 38, 6, 'a'))),
  image_data_uri: mv(-3, 0, 0, img(10, 23, 38, 30, 's')) + t(82, 36, 'data:', 13, 'k') + t(82, 51, 'iVBOR…', 12, 'k2'),
  qr_generator: [[36, 14], [66, 14], [36, 44]].map(([x, y]) => r(x, y, 18, 18, 'sq', 3) + r(x + 6, y + 6, 6, 6, 'a')).join('') + mv(2, 2, 0, [[66, 44], [76, 50], [66, 56], [78, 40], [58, 36], [48, 37]].map(([x, y]) => r(x, y, 6, 6, 'g')).join('')),
  voice_transcription: mv(4, 0, 0, wave(12, 38, [8, 18, 30, 14, 36, 24, 12, 22, 8])) + rows(66, 26, 42, 4, 'g', 7),
  meeting_notes: r(32, 8, 56, 60, 'w', 3) + r(39, 15, 26, 4, 'a') + [27, 40, 53].map((y, i) => (i < 2 ? d(`M40 ${y + 3}l3 3 5-6`) : r(40, y, 7, 7, 'n', 2)) + r(53, y + 2, 26, 2.6)).join(''),
  speech_coach: d('M30 54a30 30 0 0 1 60 0', 'arc') + d('M30 54a30 30 0 0 1 44-26.500', 'arc2') + `<g class="needle">${d('M60 54 74 32', 'l2')}</g>` + o(60, 54, 4, 'a'),
  media_toolkit: r(22, 16, 76, 44, 'w', 4) + [21, 51].map(y => Array.from({ length: 7 }, (_, i) => r(28 + i * 10, y - 1, 5, 4)).join('')).join('') + mv(2, 0, 0, d('M54 30v16l14-8z', 'a')),
  storage_analyzer: r(16, 30, 88, 16, 'w', 5) + r(16, 30, 34, 16, 'a', 5) + r(52, 30, 18, 16, 's', 2) + mv(16, 0, 0, r(72, 30, 14, 16, 'g', 2)),
  dup_finder: mv(4, 0, 0, pg(14, 17)) + mv(-4, 0, 0, pg(74, 17)) + d('M54 34h12m-12 8h12', 'l2'), similar_images: mv(5, 3, 0, img(22, 14, 46, 36)) + mv(-5, -3, 0, img(50, 28, 46, 36, 's')),
  applications: [0, 1, 2, 3, 4, 5].map(i => mv(0, i === 1 ? -3 : 0, 0, r(29 + i % 3 * 22, 14 + (i / 3 | 0) * 25, 18, 18, i === 1 ? 'a' : 'g x', 5))).join(''),
  trash_restore: d('M42 30h36l-3 36H45z', 'w') + d('M38 26h44', 'o2') + mv(0, -8, 0, d('M60 54V34m-7 7 7-7 7 7', 'l2')),
  batch_rename: [12, 31, 50].map((y, i) => r(28, y, 64, 14, 'w', 3) + r(34, y + 6, 24, 2.6) + mv(3, 0, 0, t(78, y + 11, '0' + (i + 1), 10))).join(''),
  find_files: folder(38, 20) + mv(-6, -4, 0, lens(74, 44)),
  archive_manager: r(40, 9, 40, 58, 'w', 3) + Array.from({ length: 6 }, (_, i) => r(i % 2 ? 60 : 55, 10 + i * 5, 5, 4)).join('') + mv(0, 6, 0, r(54, 40, 12, 14, 'a', 3)),
  file_split_join: mv(-4, 0, 0, r(11, 18, 31, 40, 'w', 3) + t(26.5, 44, 1, 17, 'k')) + r(44.5, 18, 31, 40, 'w', 3) + t(60, 44, 2, 17, 'k') + mv(4, 0, 0, r(78, 18, 31, 40, 'a', 3) + t(93.5, 44, 3, 17, 'c')),
  file_inspector: pg(20, 17) + [22, 34, 46].map((y, i) => mv(3, 0, 0, r(62, y, 14, 3) + r(80, y, i ? 22 : 28, 3, 'a'))).join(''),
  folder_compare: mv(3, 0, 0, folder(12, 24)) + mv(-3, 0, 0, folder(72, 24)) + d('M54 34h12m-12 8h12', 'l2'),
  data_converter: mv(-2, 0, 0, table(10, 21, 42, 34)) + arrow(56, 38, 10) + mv(2, 0, 0, t(91, 45, '{ }', 24, 'k')),
  data_clean_explore: table(14, 18, 48, 40, 's') + mv(0, -2, 0, bars(72, 58, [14, 26, 38], 1)),
  text_metrics: rows(18, 24, 40, 5) + mv(0, -2, 0, [0, 1, 2, 3].map(i => d(`M${74 + i * 8} 24v28`, 'l2')).join('') + d('M68 48 104 28', 'l2')),
  text_lines: [52, 40, 28, 16].map((w, i) => mv(i % 2 ? 4 : -4, 0, 0, r(34, 18 + i * 11, w, 5, i ? 'g' : 'a', 2.5))).join(''),
  text_find: rows(22, 20, 60, 5, 'g', 9) + r(38, 26, 24, 9, 's', 2) + mv(-10, -6, 0, lens(74, 44)),
  markdown_editor: mv(-2, 0, 0, t(38, 47, '#', 30, 'k2')) + mv(2, 0, 0, t(76, 48, 'Aa', 32)),
  // Tools that open a shared page: each is drawn as its own job, not as the page.
  text_case: t(30, 47, 'aa', 28, 'k') + arrow(52, 38, 12) + mv(2, 0, 0, t(92, 47, 'Aa', 28)),
  text_slug: t(60, 30, 'My page', 15, 'k') + mv(0, 2, 0, t(60, 56, 'my-page', 18)),
  text_strip_html: `<g class="x">${t(28, 45, '&lt;b&gt;', 21, 'k')}</g>` + d('M12 38h32', 'l2') + arrow(52, 38, 12) + mv(2, 0, 0, t(92, 48, 'Aa', 28)),
  text_smart_quotes: t(30, 62, '"', 46, 'k') + arrow(48, 38, 13) + mv(2, 0, 0, t(91, 64, '“”', 46)),
  text_placeholder: r(34, 8, 52, 60, 'w', 3) + mv(0, -1, 0, t(60, 26, 'Lorem', 13)) + rows(42, 34, 36, 5),
  text_dedupe_lines: r(28, 16, 50, 5, 'a', 2.5) + r(28, 29, 34, 5, 'g', 2.5) + mv(5, 0, 0, d('M29 42h48v7H29z', 'dash') + d('M88 41l9 9m0-9-9 9', 'l2')) + r(28, 56, 42, 5, 'g', 2.5),
  text_sort_lines: [16, 28, 40, 52].map((w, i) => mv(0, i % 2 ? 2 : -2, 0, r(52, 18 + i * 11, w, 5, i ? 'g' : 'a', 2.5))).join('') + t(30, 27, 'A', 15, 'k') + t(30, 59, 'Z', 15, 'k') + d('M30 32v11m-3-3 3 3 3-3'),
  text_reverse_lines: [52, 40, 28, 16].map((w, i) => r(20, 18 + i * 11, w, 5, i < 3 ? 'g' : 'a', 2.5)).join('') + mv(0, -3, 0, d('M86 56V22m-6 6 6-6 6 6', 'l2')) + mv(0, 3, 0, d('M102 20v34m-6-6 6 6 6-6', 'l2')),
  text_shuffle_lines: [16, 34, 52].map((y, i) => r(12, y, 26, 5, i ? 'g' : 'a', 2.5)).join('') + d('M44 18c16 0 16 36 32 36M44 36c16 0 16-18 32-18M44 54c16 0 16-18 32-18', 'l') + mv(3, 0, 0, [16, 34, 52].map((y, i) => r(82, y, 26, 5, i < 2 ? 'g' : 'a', 2.5)).join('')),
  text_trim_lines: [20, 35, 50].map((y, i) => d(`M22 ${y}h${76}v7H22z`, 'dash') + mv(0, 0, 0, r([36, 30, 40][i], y + 1, [44, 56, 38][i], 5, i ? 'g' : 'a', 2.5))).join(''),
  text_remove_empty_lines: r(30, 14, 56, 5, 'g', 2.5) + mv(6, 0, 0, d('M31 25h54v7H31z', 'dash') + d('M31 48h54v7H31z', 'dash')) + r(30, 38, 44, 5, 'a', 2.5) + r(30, 61, 50, 5, 'g', 2.5),
  text_find_replace: `<g class="x">${t(28, 44, 'old', 19, 'k')}</g>` + d('M12 38h32', 'l2') + arrow(51, 38, 12) + mv(2, 0, 0, t(90, 44, 'new', 20)),
  text_extract_emails: rows(14, 22, 42, 6) + arrow(62, 38, 9) + mv(3, 0, 0, t(94, 49, '@', 30)),
  text_extract_links: rows(14, 22, 42, 6) + arrow(62, 38, 9) + mv(3, 0, 0, `<g transform="rotate(-35 95 38)">${r(79, 32, 19, 12, 'n', 6) + r(92, 32, 19, 12, 'n', 6)}</g>`),
  text_extract_phones: rows(14, 22, 42, 6) + arrow(62, 38, 9) + mv(3, 0, 0, r(82, 16, 26, 44, 'w', 5) + [0, 1, 2].map(y => [0, 1, 2].map(x => o(89 + x * 6, 28 + y * 8, 1.8, 'a')).join('')).join('')),
  markdown_to_html: mv(-2, 0, 0, t(24, 48, '#', 28, 'k')) + arrow(42, 38, 11) + mv(2, 0, 0, t(88, 46, '&lt;h1&gt;', 21)), html_to_markdown: mv(-2, 0, 0, t(34, 46, '&lt;h1&gt;', 21, 'k')) + arrow(66, 38, 11) + mv(2, 0, 0, t(98, 48, '#', 28)),
  markdown_toc: r(34, 8, 52, 60, 'w', 3) + mv(2, 0, 0, [[16, 0, 30], [25, 7, 23], [34, 7, 18], [43, 0, 28], [52, 7, 21]].map(([y, x, w]) => r(42 + x, y, w, 3.5, x ? 'g' : 'a', 1.7)).join('')),
  data_profile: table(20, 10, 80, 32, 's') + mv(0, -2, 0, [30, 57, 84].map((x, i) => [6, 14, 9].map((h, j) => r(x - 3 + j * 5, 66 - (i === 1 ? h * .7 : h), 3.6, i === 1 ? h * .7 : h, 'a')).join('')).join('')),
  data_duplicates: [14, 27, 40, 53].map((y, i) => mv(i === 3 ? 6 : 0, 0, 0, r(26, y, 68, 10, i === 3 ? 's' : 'w', 2) + r(32, y + 4, 18, 2.6, i % 2 ? 'a' : 'g') + r(58, y + 4, 26, 2.6, i % 2 ? 'a' : 'g'))).join(''),
  data_validate: table(14, 14, 66, 48, 's') + mv(0, -2, 0, o(90, 50, 14, 'n') + d('M83 50l5 5 9-10', 'l2')),
  data_chart: d('M26 12v50h74', 'o2') + mv(0, -2, 0, bars(36, 61, [18, 30, 24, 40, 34], 5)),
  image_exif_view: img(12, 15, 58, 46) + mv(4, 0, 0, d('M92 34c-7-8-9-11-9-15a9 9 0 0 1 18 0c0 4-2 7-9 15z', 'a') + o(92, 19, 3.2, 'w')) + rows(80, 42, 28, 4, 'g', 6),
  image_palette: img(12, 15, 58, 46) + ['p1', 'p2', 'p3', 'p5'].map((c, i) => mv(3, 0, 0, r(82, 11 + i * 14, 20, 11, c, 3))).join(''),
  text_diff: pg(14, 11, 6, 'g', 40, 54) + pg(66, 11, 6, 'g', 40, 54) + r(19, 29, 24, 6, 's') + mv(3, 0, 0, r(71, 29, 30, 6, 'a')),
  json_compare: mv(3, 0, 0, t(26, 48, '{ }', 30, 'k')) + mv(-3, 0, 0, t(94, 48, '{ }', 30)) + d('M54 34h12m-12 8h12', 'l2'),
  crypto_hashes: t(24, 44, 'abc', 17, 'k') + arrow(44, 38, 11) + mv(2, 0, 0, t(90, 44, 'a3f9c2', 16)),
  bank_statement: r(12, 11, 40, 54, 'w', 3) + rows(18, 19, 28, 6, 'g', 7) + arrow(56, 38, 9) + mv(3, 0, 0, table(70, 20, 42, 36)),
  invoice_manager: r(36, 7, 48, 62, 'w', 3) + r(42, 14, 18, 5, 'a') + rows(42, 27, 36, 3) + d('M42 48h36', 'o') + mv(0, -1, 0, r(58, 54, 20, 6, 'a')),
  loan_emi: bars(22, 62, [48, 42, 36, 29, 21, 13, 7], 0) + mv(0, -2, 0, bars(22, 62, [14, 19, 24, 24, 19, 12, 7], 7)),
  compound_interest: d('M20 62h80', 'o') + mv(0, -3, 0, d('M20 58c34-2 58-14 78-46', 'l2')) + o(98, 12, 4, 'a'),
  simple_interest: d('M20 62h80', 'o') + mv(0, -3, 0, d('M20 58 98 20', 'l2') + o(98, 20, 4, 'a')),
  roi: mv(0, -4, 0, d('M24 52V30m-8 8 8-8 8 8', 'l2')) + t(74, 50, '%', 32),
  cagr: bars(28, 62, [14, 22, 32, 44], 1) + mv(3, -3, 0, d('M26 38 72 10m-10 0h10v9')), vat_salestax: r(12, 25, 50, 26, 'g x', 4) + t(37, 42, 'Price', 13, 'k') + mv(-3, 0, 0, t(88, 43, '+ tax', 17)),
  margin_markup: r(8, 25, 65, 26, 'g x', 4) + t(40.5, 42, 'Cost', 13, 'k') + mv(2, 0, 0, r(76, 25, 38, 26, 'a', 4) + t(95, 42, 'Profit', 12, 'c')),
  break_even: d('M22 60 98 14', 'l2') + d('M22 42 98 34', 'o2') + mv(0, 0, 0, o(60, 38, 6, 'n')), freelance_rate: clock(38, 38, 20, '38 25', '48 42') + mv(3, 0, 0, t(84, 45, '/ hr', 20)),
  depreciation: mv(0, 0, 0, bars(28, 62, [48, 37, 28, 20, 13, 8], 6)), date_difference: mv(-3, 0, 0, cal(10, 22, '') + r(17, 37, 6, 6, 'a')) + mv(3, 0, 0, cal(76, 22, '') + r(95, 43, 6, 6, 'a')) + d('M50 38h20', 'dash2'),
  business_days: r(28, 12, 64, 52, 'w', 4) + [0, 1, 2].map(y => [0, 1, 2, 3, 4, 5, 6].map(x => r(33 + x * 8, 24 + y * 12, 5.500, 7, x > 4 ? 'g x' : 'a')).join('')).join(''),
  work_hours: clock(60, 38, 27, '60 22', '71 45') + mv(0, 0, 0, d('M60 11a27 27 0 0 1 23 41', 'l3')), age_calculator: cal(16, 22, '') + r(30, 39, 6, 6, 'a') + mv(0, -2, 0, d('M84 32v-9', 'l2') + o(84, 19, 2.5, 'a')) + r(66, 32, 36, 22, 'w', 4) + d('M66 42c6 5 12-5 18 0s12-5 18 0', 'l'),
  time_zone_converter: mv(-2, 0, 0, clock(36, 38, 20, '28 34', '36 24', 'o2')) + mv(2, 0, 0, clock(84, 38, 20, '94 38', '84 24')),
  math_eval: mv(0, -2, 0, t(60, 50, '√x²+1', 28)), everyday_percentages: o(42, 38, 22, 'g x') + mv(2, -2, 0, d('M42 38V16a22 22 0 0 1 20.500 30z', 'a')) + t(90, 46, '%', 24, 'k'),
  weighted_average: [30, 48, 72, 90].map((x, i) => mv(0, [8, -9, 7, -8][i] * .5, 0, o(x, [22, 54, 26, 52][i], 5))).join('') + d('M18 38h84', 'l2'),
  fractions_ratios: mv(0, -2, 0, t(60, 32, '3', 24)) + d('M44 38h32', 'o2') + mv(0, 2, 0, t(60, 62, '4', 24, 'k')),
  descriptive_statistics: bars(24, 62, [8, 18, 34, 46, 34, 18, 8], 0) + mv(0, -2, 0, d('M20 60c22 0 24-48 42-48s18 48 40 48', 'l2')),
  geometry: mv(-2, 0, 0, d('M22 58h40L42 20z', 's')) + mv(2, 0, 0, o(82, 42, 17, 'n')), quadratic_solver: d('M20 52h80', 'o') + mv(0, 3, 0, d('M34 14c10 60 42 60 52 0', 'l2')) + o(42, 52, 3.500, 'a') + o(78, 52, 3.5, 'a'),
  gcd_lcm: mv(5, 0, 0, o(47, 38, 23, 's')) + mv(-5, 0, 0, o(73, 38, 23, 'n')) + t(60, 44, '6', 17, 'k'),
  units_convert: r(12, 27, 96, 22, 'w', 4) + Array.from({ length: 11 }, (_, i) => d(`M${20 + i * 8} 27v${i % 5 ? 6 : 11}`, 'o')).join('') + mv(18, 0, 0, d('M46 18v34', 'l2') + o(46, 16, 4, 'a')),
  pii_redaction: [16, 30, 44, 58].map((y, i) => r(26, y, 20, 4) + mv(0, 0, 0, r(52, y - 2, [38, 28, 42, 24][i], 8, i % 2 ? 'g x' : 'a', 2))).join(''),
  pdf_metadata_strip: pg(14, 11, 6, 'g', 40, 54) + d('M54 38h14l8 8-8 8H54z', 'dash') + mv(6, -5, 8, d('M72 12h22l10 9-10 9H72z', 'a') + o(79, 21, 2.5, 'w')),
  image_exif_strip: img(10, 16, 62, 48) + d('M60 60c-6-7-8-10-8-14a8 8 0 0 1 16 0c0 4-2 7-8 14z', 'dash') + mv(5, -5, 0, d('M94 44c-8-9-11-13-11-18a11 11 0 0 1 22 0c0 5-3 9-11 18z', 'a') + o(94, 26, 4, 'w')),
  password_generator: r(14, 25, 92, 26, 'w', 6) + mv(0, 0, 0, [0, 1, 2, 3, 4, 5].map(i => o(29 + i * 12.500, 38, 3.8, 'a')).join('')),
  security_check: d('M60 8 34 18v18c0 16 11 26 26 32 15-6 26-16 26-32V18z', 'w') + mv(0, 0, 0, d('M48 38l9 9 16-18', 'l2')),
  system_resources: r(20, 12, 80, 52, 'w', 4) + mv(-4, 0, 0, d('M26 48h10l7-18 9 26 9-34 8 26h16', 'l2')),
  startup_items: mv(0, 0, 20, d('M44 24a18 18 0 1 0 14 0', 'l2') + d('M51 16v20', 'l2')) + rows(80, 28, 26, 4, 'g', 7),
  clipboard_manager: mv(0, 4, 0, r(34, 10, 52, 16, 'g x', 4)) + mv(0, 2, 0, r(30, 20, 60, 18, 'w', 4)) + r(26, 32, 68, 30, 'w', 4) + r(34, 41, 38, 3, 'a') + r(34, 50, 24, 3),
  global_launcher: r(14, 20, 92, 20, 'w', 6) + o(26, 29, 4, 'n') + mv(3, 0, 0, r(38, 28.500, 32, 3, 'a')) + r(20, 47, 80, 8, 's', 3),
  window_layouts: r(22, 11, 76, 54, 'w', 4) + mv(0, 0, 0, r(26, 15, 33, 46, 'a', 2)) + mv(0, 1, 0, r(62, 15, 32, 21, 's', 2)) + mv(0, -1, 0, r(62, 39, 32, 22, 'g x', 2)),
  ergonomics_break: d('M36 30h38v18a14 14 0 0 1-14 14H50a14 14 0 0 1-14-14z', 'w') + d('M74 35h5a7 7 0 0 1 0 14h-6', 'o2') + mv(0, -4, 0, d('M47 22c-4-5 4-7 0-12M61 22c-4-5 4-7 0-12')),
  ergonomics_eyes: d('M22 38c20-28 56-28 76 0-20 28-56 28-76 0z', 'w') + mv(7, 0, 0, o(60, 38, 12, 'a') + o(60, 38, 5, 'w')),
  ergonomics_water: d('M42 12h36l-5 52H47z', 'w') + mv(0, -5, 0, d('M45 40c5-4 10 4 15 0s10 4 15 0l-2.500 24H47z', 's')),
  ergonomics_posture: mv(0, 0, -9, d('M44 66V53c-9-4-13-12-12-21 1-12 11-20 23-19 11 1 18 9 18 18l5 9c1 2 0 3-2 3h-3v7c0 4-3 6-7 5l-5-1v12z', 'w') + r(50, 30, 7, 7, 'a', 3.5) + r(52, 33, 3.4, 11, 'a', 1.7)) + d('M92 18a38 38 0 0 1 5 34', 'l2'),
  meeting_countdown: o(60, 38, 27, 'ring') + d('M60 11a27 27 0 1 1-25 17', 'l3') + mv(0, 0, 0, t(60, 44, '4:32', 16, 'k')),
  devtools_format: mv(-5, 0, 0, t(24, 50, '{', 36)) + mv(5, 0, 0, t(96, 50, '}', 36)) + rows(38, 24, 42, 5, 'g', 7),
  jwt_inspector: mv(-3, 0, 0, r(12, 31, 26, 14, 'a', 4)) + o(43, 43, 1.800, 'g') + r(48, 31, 30, 14, 's', 4) + o(83, 43, 1.8, 'g') + mv(3, 0, 0, r(88, 31, 20, 14, 'g', 4)),
  url_codec: mv(-2, 0, 0, t(22, 45, 'a b', 20, 'k')) + arrow(43, 38, 11) + mv(2, 0, 0, t(89, 44, 'a%20b', 17)), developer_utilities: t(60, 34, 'a3f9 c21e', 17) + mv(0, -2, 0, t(60, 56, 'SGVsbG8=', 14, 'k2')),
  uuid_generator: [28, 14, 14, 14, 34].reduce(([x, h], w, i) => [x + w * .7 + 5, h + mv(0, i % 2 ? -4 : 4, 0, r(x, 32, w * .7, 12, i % 2 ? 's' : 'a', 3))], [14, ''])[1],
  timestamp_converter: clock(26, 38, 16, '26 28', '34 41') + mv(2, 0, 0, t(80, 43, '17664…', 16)),
  network_diagnostics: d('M60 20 28 54M60 20l32 34M60 20v36', 'o2') + mv(0, -3, 0, o(60, 20, 9, 'a')) + o(28, 54, 6) + o(60, 57, 6) + o(92, 54, 6),
  color_converter: r(4, 20, 36, 36, 'a', 8) + arrow(46, 38, 9) + mv(2, 0, 0, t(88, 34, 'HEX', 14, 'k') + t(88, 52, 'RGB', 14, 'k2')),
  color_reader: [0, 1, 2, 3, 4].map(x => [0, 1, 2].map(y => r(26 + x * 14, 16 + y * 15, 12, 13, ['p1', 'p4', 'p2', 's'][(x + y * 2) % 4], 2)).join('')).join('') + mv(0, 0, 0, r(53, 30, 14, 15, 'ap', 3))
};

const NAMES = {"pdf_merge":"Merge","pdf_split":"Split","pdf_interleave":"Interleave two scans","pdf_n_up":"Several pages per sheet","pdf_booklet":"Booklet","pdf_delete_pages":"Delete pages","pdf_reorder_pages":"Reorder pages","pdf_rotate_pages":"Rotate pages","pdf_resize_pages":"Resize pages","pdf_crop_margins":"Crop margins","pdf_editor":"Edit, annotate and sign","pdf_watermark":"Watermark","pdf_page_numbers":"Page numbers","pdf_header_footer":"Header, footer and date","pdf_bates":"Bates numbers","pdf_compress":"Compress","pdf_to_images":"Pages to images","pdf_from_images":"Images to PDF","pdf_from_documents":"Text or web page to PDF","pdf_table_extractor":"Tables to Excel or CSV","pdf_text_extract":"Text from a PDF","pdf_grayscale":"Make it gray","pdf_protect":"Add a password","pdf_unlock":"Remove a password","pdf_compare":"Compare two PDFs","pdf_metadata_view":"Inspect a PDF","pdf_flatten":"Flatten forms and notes","image_batch":"Resize or convert photos","screenshot_editor":"Edit an image","image_collage_sheet":"Collage or contact sheet","image_icon_pack":"App and web icons","image_text":"Text from an image","image_compare":"Compare two images","image_data_uri":"Image to data URI","qr_generator":"QR code","voice_transcription":"Speech to text","meeting_notes":"Meeting notes","speech_coach":"Speech coach","media_toolkit":"Shrink or convert media","storage_analyzer":"Clean up storage","dup_finder":"Duplicate files","similar_images":"Similar photos","applications":"Applications","trash_restore":"Restore from Trash","batch_rename":"Rename files","find_files":"Find files","archive_manager":"Zip and unzip","file_split_join":"Split or join a file","file_inspector":"File details","folder_compare":"Compare files, folders or text","data_converter":"Convert a spreadsheet","data_clean_explore":"Clean and explore a table","text_metrics":"Count and tidy text","text_lines":"Sort and clean lines","text_find":"Find, replace and extract","markdown_editor":"Markdown","bank_statement":"Bank statement to table","invoice_manager":"Invoices and receipts","loan_emi":"Loan payments","compound_interest":"Compound interest","simple_interest":"Simple interest","roi":"Return on investment","cagr":"Growth rate","vat_salestax":"VAT and sales tax","margin_markup":"Margin and markup","break_even":"Break-even","freelance_rate":"Hourly rate","depreciation":"Depreciation","date_difference":"Days between dates","business_days":"Business days","work_hours":"Work hours","age_calculator":"Age","time_zone_converter":"Time zones","units_convert":"Convert units","math_eval":"Scientific calculator","everyday_percentages":"Percentages","weighted_average":"Average","fractions_ratios":"Fractions and ratios","descriptive_statistics":"Statistics","geometry":"Geometry","quadratic_solver":"Quadratic equation","gcd_lcm":"GCD and LCM","pii_redaction":"Hide personal details","pdf_metadata_strip":"Remove details stored in a PDF","image_exif_strip":"Remove location from photos","password_generator":"Make a password","security_check":"Security check","system_resources":"About this Mac","startup_items":"Startup items","clipboard_manager":"Clipboard and snippets","global_launcher":"Launcher","window_layouts":"Window layouts","ergonomics_break":"Break reminders","ergonomics_eyes":"Eye rest reminders","ergonomics_water":"Water reminders","ergonomics_posture":"Head angle with AirPods","meeting_countdown":"Meeting countdown","devtools_format":"JSON and YAML","jwt_inspector":"JWT","url_codec":"URL encode and decode","developer_utilities":"Base64 and hashes","uuid_generator":"UUID","timestamp_converter":"Timestamp","network_diagnostics":"Network check","color_converter":"Convert a color","color_reader":"Pick a color"};
for (const id in PICS) if (!NAMES[id]) delete PICS[id];
/* The first open (owner, 2026-12-22: OfficeKit is not only about paper, and the intro must be short). A private paragraph
   is covered by black bars, all but the words that say what OfficeKit promises. Then the bars break up, and each piece
   becomes one of this Mac's tools. The pointer looks under the bars, and later lifts the tools and says their names.
   After the website's first screen (officekit-website src/lib/hero.ts). PICS and NAMES (each tool's drawing and name)
   are bundled ahead by scripts/build-app-ui.mjs. */
const WELCOME_TEXT='Nice try. This part is private. *Your* salary sums are too, and so are the voice notes, the holiday photos and all those *files* named final, final two and really final. We will *never* hear that call or read that password. Contracts may *leave* only when you send them. Count, record, sign and tidy on *your* own desk. Still peeking? Good. The only other thing on this *Mac* is a very calm person with nothing to upload.';
const WELCOME={cover:1.5,lit:2.5,cut:4.2,wait:7,land:2.4,hold:1000}; // seconds: covered from, lit at, broken up at (at the latest, while someone looks under the bars), how long the pieces take; then ms before it is over
/* The grid the tools stand in: the largest cells that leave one for each tool around the words in the middle. */
function welcomePlaces(total,w,h,midW,midH){
  const ratio=1.24, l=(w-midW)/2-10, r=(w+midW)/2+10, t=(h-midH)/2-4, b=(h+midH)/2+4;
  let cell=160, at=[];
  for(;cell>12;cell-=.5){
    const across=Math.floor(w/(cell*ratio)), down=Math.floor(h/cell), x=cell*ratio*.46, y=cell*.42; if(across*down<total) continue;
    at=[]; for(let j=0;j<down;j++) for(let i=0;i<across;i++){ const u=(i+.5)*w/across, v=(j+.5)*h/down; if(u+x<l||u-x>r||v+y<t||v-y>b) at.push([u,v]); }
    if(at.length>=total) break;
  }
  // The places left over stay empty: the corners, or the end of the last row when there are too few for that.
  const over=at.length-total; if(over<4) return {cell,at:at.slice(0,total)};
  const spare=new Set(at.map(([u,v],i)=>[Math.hypot(u-w/2,v-h/2),i]).sort((a,b)=>b[0]-a[0]).slice(0,over).map(a=>a[1]));
  return {cell,at:at.filter((_,i)=>!spare.has(i))};
}
function makeWelcome(el,{calm=false,sound:play=()=>{},over=null}={}){
  let rest=calm; // already at its end: nothing is covered or broken up again
  const sound=(...a)=>{ if(!rest) play(...a); };
  const $=s=>el.querySelector(s), stage=$('.wstage'), wall=$('.wwall'), field=$('.wfield'), mid=$('.wmid'), name=$('.wname'), line=name.textContent, AWAY=-1e4;
  const cl=v=>Math.max(0,Math.min(1,v)), io=v=>v<.5?4*v**3:1-(2-2*v)**3/2, bell=(d,r)=>d>=r?0:(1+Math.cos(Math.PI*d/r))/2;
  const words=WELCOME_TEXT.split(' ').map(w=>{ const open=w[0]==='*', e=document.createElement(open?'b':'span'); e.textContent=open?w.slice(1,-1):w; if(!open) e.append(document.createElement('i')); return e; });
  wall.replaceChildren(...words.flatMap(w=>[w,' ']));
  const bars=words.filter(w=>w.tagName==='SPAN').map(e=>({el:e,bar:e.lastElementChild,cover:0,drawn:false})), said=words.filter(w=>w.tagName==='B');
  // Tools of one kind don't stand side by side.
  const ids=Object.keys(PICS).filter(id=>NAMES[id]), list=ids.map((_,i)=>ids[(i*41+3)%ids.length]);
  const bits=list.map(id=>{ const e=document.createElement('span'); e.className='art'; e.innerHTML=`<i></i><svg viewBox="0 0 120 76">${PICS[id]}</svg>`; return {el:e,chip:e.firstChild,art:e.lastChild,scale:1,speed:0,px:0,py:0}; });
  field.replaceChildren(...bits.map(b=>b.el));

  let W=1, H=1, cell=60, reach=150, ox=0, oy=0, x=AWAY, y=AWAY, hit=-1, ring=null, began=null, cutAt=null, moved=-1e9, touched=false, last=0, frame=0, ended=false, swept=false;
  function layout(){
    if(began===null||!stage.clientWidth) return; W=stage.clientWidth; H=stage.clientHeight; bars.forEach(b=>{ b.bar.style.right=''; });
    let lo=12, hi=150; const end=words[words.length-1]; // the largest words that fit
    for(let n=0;n<12;n++){ const s=(lo+hi)/2; wall.style.fontSize=s+'px'; end.offsetTop+end.offsetHeight+s*.07<=wall.clientHeight&&wall.scrollWidth<=wall.clientWidth+1?lo=s:hi=s; }
    wall.style.fontSize=lo+'px'; reach=Math.max(90,lo*2.6);
    const s=stage.getBoundingClientRect(), w=wall.getBoundingClientRect(), tw=wall.clientWidth; ox=w.left-s.left; oy=w.top-s.top;
    // The last bar of a line runs to the edge.
    bars.forEach(b=>{ const e=b.el, next=e.nextElementSibling; if(!next||next.offsetTop>e.offsetTop+4) b.bar.style.right=e.offsetLeft+e.offsetWidth-tw+'px'; });
    bars.forEach(b=>{ const e=b.el, i=b.bar; Object.assign(b,{x:e.offsetLeft+e.offsetWidth/2,y:e.offsetTop+e.offsetHeight/2,w:e.offsetWidth,left:e.offsetLeft+i.offsetLeft,top:e.offsetTop+i.offsetTop,width:i.offsetWidth,height:i.offsetHeight}); });
    const grid=welcomePlaces(bits.length,W,H,mid.offsetWidth,mid.offsetHeight); cell=grid.cell;
    // One piece for each tool: the widest bars break into more.
    const cuts=bars.map(()=>1); for(let n=bars.length;n<bits.length;n++){ let k=0; bars.forEach((b,i)=>{ if(b.width/cuts[i]>bars[k].width/cuts[k]) k=i; }); cuts[k]++; }
    let n=0; bars.forEach((bar,i)=>{ for(let nth=0;nth<cuts[i]&&n<bits.length;nth++,n++){ const o=bits[n], [px,py]=grid.at[n]||[AWAY,AWAY]; Object.assign(o,{x:px,y:py,bar,nth,of:cuts[i],late:.26*(bar.left+bar.width*nth/cuts[i])/tw+.1*(n*7919%97)/97}); o.el.style.cssText=`left:${px}px;top:${py}px;--w:${cell*2.44}px`; } });
    wall.classList.add('ready'); wake();
  }
  const call=i=>{ if(i===hit) return; hit=i; name.textContent=i<0?line:NAMES[list[i]]; name.classList.toggle('on',i>=0); };
  function draw(now){
    frame=0; if(began===null) return; const dt=Math.min(.05,(now-last)/1000||.016); last=now; const t=rest?1e3:(now-began)/1000;
    // Someone looking under the bars is given a little longer.
    if(cutAt===null&&t>=WELCOME.cut&&(now-moved>1300||t>=WELCOME.wait)){ cutAt=t; sound('bloom'); }
    const part=cutAt===null?0:rest?1:cl((t-cutAt)/WELCOME.land), cut=part>0, live=part>=1; let busy=!live;
    const u=cut?AWAY:x-ox, v=y-oy, tw=wall.clientWidth;
    for(const b of bars){
      const due=cut||t>WELCOME.cover+b.y/H+b.x/tw*.35, near=Math.hypot(Math.max(0,Math.abs(u-b.x)-b.w/2),v-b.y), want=due?1-Math.min(1,bell(near,reach)*1.5):0;
     
      if(b.cover>.985||b.cover<.015) b.right=!(b.cover<.015&&!b.drawn)&&u>-9e3&&u<b.x; // a bar opens away from the pointer
      b.cover=rest?want:b.cover+(want-b.cover)*(1-Math.exp(-dt*(want<b.cover?12:9))); if(Math.abs(want-b.cover)<.003) b.cover=want; if(b.cover>.98) b.drawn=true;
      b.bar.style.transformOrigin=b.right?'100% 50%':'0 50%'; b.bar.style.transform=`scaleX(${b.cover})`;
    }
    wall.classList.toggle('lit',t>=WELCOME.lit); wall.classList.toggle('broken',cut); field.classList.toggle('on',cut);
    const gone=cl(1-(part-.1)/.25); said.forEach((w,i)=>{ w.style.opacity=cut?cl(gone*2-i*.17):1; });
    const shown=io(cl((part-.5)/.4)); mid.style.opacity=shown; mid.style.transform=calm?'none':`translateY(${(1-shown)*28}px)`;
    if(cut){
      let near=-1, best=cell*.8; const lens=Math.max(90,cell*1.75), dw=cell*1.22, dh=dw*.633;
      bits.forEach((o,i)=>{
        const b=o.bar; if(!b) return; const e=io(cl((part-o.late)/.62)), w=b.width*b.cover/o.of, fx=ox+b.left+(b.right?b.width*(1-b.cover):0)+w*(o.nth+.5), fy=oy+b.top+b.height/2, sq=Math.min(1,e*2.2);
        let d=Infinity, lift=0;
        if(live){ d=Math.hypot(o.x-x,o.y-y); lift=bell(d,lens); if(d<best){ best=d; near=i; } if(ring) lift=Math.max(lift,.6*bell(Math.abs(Math.hypot(o.x-ring.x,o.y-ring.y)-(now-ring.at)*.8),cell*1.22)); }
        const want=1+.7*lift; if(calm) o.scale=want; else{ o.speed+=((want-o.scale)*190-o.speed*23.7)*dt; o.scale+=o.speed*dt; } if(Math.abs(want-o.scale)+Math.abs(o.speed)>.004) busy=true;
        const push=live&&d<lens?Math.sin(Math.PI*d/lens)*cell*.4/(d||1):0, f=calm?1:Math.min(1,dt*14); o.px+=(push*(o.x-x)-o.px)*f; o.py+=(push*(o.y-y)-o.py)*f; if(!push&&Math.abs(o.px)+Math.abs(o.py)>.05) busy=true;
        const landed=cl((e-.72)/.24), hot=cl((o.scale-1)/.7);
        o.el.style.transform=`translate(${((fx-o.x)*(1-e)+o.px).toFixed(2)}px,${((fy-o.y)*(1-e)-Math.sin(Math.PI*e)*H*.06+o.py).toFixed(2)}px)`;
        o.chip.style.transform=`scale(${((w+.6)*(1-sq)+dw*.96*sq)/40},${(b.height*(1-sq)+dh*1.04*sq)/40})`; o.chip.style.opacity=1-landed;
        o.art.style.transform=`scale(${Math.max(0,o.scale/2).toFixed(3)})`; // drawn at twice its size, so it is sharp when lifted
        o.art.style.opacity=cl((e-.22)/.2)*(1-.12*landed*(1-hot)); o.el.style.zIndex=hot>.5?1:0;
      });
      call(near);
      if(live&&!ended){ ended=true; if(over) setTimeout(over,WELCOME.hold); }
    }
    if(ring){ busy=true; if(now-ring.at>1800) ring=null; }
    if(live&&!swept){ swept=true; if(!rest&&!over) setTimeout(sweep,500); }
    if(busy) frame=requestAnimationFrame(draw);
  }
  const wake=()=>{ if(frame||began===null) return; last=performance.now(); frame=requestAnimationFrame(draw); };
  /* Once by itself, to show that the tools answer the pointer. */
  function sweep(){ if(touched) return; const from=performance.now(); requestAnimationFrame(function f(now){ if(touched||began===null) return; const k=(now-from)/3400; if(k>=1){ x=y=AWAY; return wake(); } const e=k<.5?2*k*k:1-(2-2*k)**2/2; x=W*(-.1+1.2*e); y=H*(.5+.36*Math.sin(e*5)); wake(); requestAnimationFrame(f); }); }
  const point=e=>{ const s=stage.getBoundingClientRect(); touched=true; moved=performance.now(); x=e.clientX-s.left; y=e.clientY-s.top; wake(); };
  stage.addEventListener('pointermove',point); stage.addEventListener('pointerleave',()=>{ x=y=AWAY; wake(); });
  stage.addEventListener('pointerdown',e=>{ point(e); if(!field.classList.contains('on')) return; ring={x,y,at:performance.now()}; wake(); });
  const sized=new ResizeObserver(layout); sized.observe(stage);
  return { start(atRest){ if(began!==null) return; rest=calm||!!atRest; began=performance.now(); sound('build'); layout(); }, stop(){ began=null; sized.disconnect(); cancelAnimationFrame(frame); } };
}
/* The opening's music (owner, 2026-12-22: a film score, no sound effects). An original piece, played by this Mac from the
   notes below: no audio files. `build` rises out of the black; `bloom` starts when the bars break up, and lands with the
   tools 2.4 seconds later. Each part is worked out ahead, so it never stutters while the page moves. */
const SCORE=(()=>{
  const hz=n=>440*2**((n-69)/12);
  const node=(c,out,type,set={})=>{ const x=c['create'+type](); for(const [k,v] of Object.entries(set)) x[k] instanceof AudioParam?x[k].value=v:x[k]=v; x.connect(out); return x; };
  const noise=(c,secs,shape)=>{ const b=c.createBuffer(2,Math.ceil(secs*c.sampleRate),c.sampleRate); for(let ch=0;ch<2;ch++){ const x=b.getChannelData(ch); for(let i=0;i<x.length;i++) x[i]=(Math.random()*2-1)*(shape?shape(i/x.length):1); } return b; };
  /* The room: everything plays into it, and into a long soft hall. */
  function room(c){
    const out=node(c,c.destination,'Gain'), hall=node(c,node(c,out,'Gain',{gain:.55}),'Convolver'), dull=node(c,hall,'BiquadFilter',{type:'lowpass',frequency:4200}), lean=node(c,dull,'BiquadFilter',{type:'highpass',frequency:170});
    hall.buffer=noise(c,4.8,k=>Math.min(1,k*60)*(1-k)**3.4); const mix=node(c,out,'Gain'); mix.connect(lean); return mix;
  }
  /* Strings: each note is six players, a little apart in tune and place. */
  function strings(c,o,notes,t,{up=.5,hold=1,down=1.2,loud=.1,from=400,to=2200}={}){
    const g=node(c,o,'Gain',{gain:0}), f=node(c,g,'BiquadFilter',{type:'lowpass',frequency:from,Q:.3}), end=t+up+hold+down;
    g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(loud,t+up); g.gain.setValueAtTime(loud,t+up+hold); g.gain.setTargetAtTime(0,t+up+hold,down/4);
    f.frequency.setValueAtTime(from,t); f.frequency.exponentialRampToValueAtTime(to,t+up+hold*.4); f.frequency.exponentialRampToValueAtTime(from*1.4,end);
    for(const n of notes) for(let i=0;i<6;i++){ const p=node(c,f,'StereoPanner',{pan:(i-2.5)/3.2}), v=node(c,p,'Gain',{gain:n<48?.5:.34}), s=node(c,v,'Oscillator',{type:'sawtooth',frequency:hz(n),detune:(i-2.5)*4.4+Math.sin(n*7+i)*2}), sway=node(c,s.detune,'Gain',{gain:4}), slow=node(c,sway,'Oscillator',{frequency:4.3+i*.23}); for(const x of [s,slow]){ x.start(t+i*.012); x.stop(end+.4); } }
  }
  /* A soft piano: the higher parts of each note go first. */
  function piano(c,o,n,t,loud=.2,ring=2.6){
    const p=node(c,o,'StereoPanner',{pan:(n-74)/40});
    [[1,1,1],[2.001,.34,.6],[3.004,.13,.36],[4.01,.06,.22],[.5,.12,.8]].forEach(([k,v,r])=>{ const g=node(c,p,'Gain',{gain:0}), s=node(c,g,'Oscillator',{frequency:hz(n)*k}); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(loud*v,t+.012); g.gain.setTargetAtTime(0,t+.012,ring*r/3.2); s.start(t); s.stop(t+ring*2); });
  }
  function low(c,o,n,t,loud,ring){ const g=node(c,o,'Gain',{gain:0}), s=node(c,g,'Oscillator'); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(loud,t+.05); g.gain.setTargetAtTime(0,t+.05,ring/3); s.frequency.setValueAtTime(hz(n)*1.5,t); s.frequency.exponentialRampToValueAtTime(hz(n),t+.16); s.start(t); s.stop(t+ring*2); }
  /* Air, rising. */
  function air(c,o,t,secs,loud){ const g=node(c,o,'Gain',{gain:0}), f=node(c,g,'BiquadFilter',{type:'bandpass',Q:.6}), s=node(c,f,'BufferSource',{buffer:noise(c,secs+1)}); g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(loud,t+secs); g.gain.setTargetAtTime(0,t+secs,.18); f.frequency.setValueAtTime(500,t); f.frequency.exponentialRampToValueAtTime(5200,t+secs); s.start(t); }
  return {
    build:{secs:10,peak:.34,play(c,o){
      strings(c,o,[38,45,50],0,{up:3.4,hold:4.4,down:2,loud:.1,from:160,to:620}); strings(c,o,[57,62,64,69],.5,{up:3.7,hold:3.6,down:2,loud:.07,from:260,to:2100});
      [[69,.4],[74,1.3],[76,2.2],[81,3.3],[78,5],[76,6]].forEach(([n,t])=>piano(c,o,n,t,.2,3)); air(c,o,.8,3.4,.05);
    }},
    bloom:{secs:11,peak:.8,play(c,o){
      low(c,o,31,0,.55,1.5); low(c,o,33,1.2,.35,1.3); low(c,o,26,2.4,.7,3.4);
      strings(c,o,[43,50,59,66,69,74],0,{up:.22,hold:.95,down:.7,loud:.1,from:700,to:3000});
      strings(c,o,[45,52,59,64,69,73],1.15,{up:.25,hold:.95,down:.7,loud:.105,from:800,to:3600});
      strings(c,o,[38,45,54,57,64,69,74,78],2.36,{up:.3,hold:2.4,down:4.4,loud:.12,from:900,to:4200});
      [67,71,74,78,81,83,86,90, 69,73,76,81,83,85,88,93].forEach((n,i)=>piano(c,o,n,.05+i*.146,.06+i*.003,1.3));
      [[83,0],[81,.6],[76,1.2],[85,1.8],[86,2.4],[74,2.4],[81,3.6],[78,4.4],[76,5.2],[74,6.2]].forEach(([n,t])=>piano(c,o,n,t,t<2.4?.2:.24,3.4)); air(c,o,1,1.4,.04);
    }},
  // Worked out faster than it plays, away from the page, then brought to its level with its end faded.
  async make(name){
    const {secs,peak,play}=this[name], c=new OfflineAudioContext(2,secs*44100,44100); play(c,room(c)); const b=await c.startRendering(), sides=[b.getChannelData(0),b.getChannelData(1)];
    let top=1e-6; for(const x of sides) for(const v of x) top=Math.max(top,Math.abs(v)); const end=b.length, fade=1.5*44100; for(const x of sides) for(let i=0;i<end;i++) x[i]*=peak/top*Math.min(1,(end-i)/fade); return b;
  }};
})();
const S=(()=>{
  const AC=navigator.webdriver?null:window.AudioContext||window.webkitAudioContext, made={}; // tests stay silent
  let c=null, out=null, on=true, cue=null, changed=()=>{}; // changed is told when sound starts or stops being possible
  const part=name=>made[name]||=SCORE.make(name), going=()=>!!cue&&performance.now()-cue.at<SCORE[cue.name].secs*1000;
  const quiet=(q,secs)=>{ if(q&&q.gain){ q.gain.gain.cancelScheduledValues(c.currentTime); q.gain.gain.setTargetAtTime(0,c.currentTime,secs/4); q.src.stop(c.currentTime+secs*1.6); q.gain=null; } };
  /* Plays the part that is due, from where it should be by now: sound may be allowed only later on. */
  async function sync(){
    const q=cue; if(!q||!c||c.state!=='running'||q.on) return; q.on=true; const b=await part(q.name).catch(()=>null); if(!b||cue!==q) return;
    const at=(performance.now()-q.at)/1000; if(at>=b.duration) return;
    q.gain=c.createGain(); q.gain.connect(out); q.gain.gain.setValueAtTime(0,c.currentTime); q.gain.gain.linearRampToValueAtTime(1,c.currentTime+(at<.15?.01:.5)); q.src=c.createBufferSource(); q.src.buffer=b; q.src.connect(q.gain); q.src.start(0,at<.15?0:at);
  }
  return {
    /* ready: an audio context the page around this one was already allowed to start */
    init(ready){ if(!AC) return; if(!c){ c=ready||new AC(); out=c.createGain(); out.gain.value=on?1:0; out.connect(c.destination); c.addEventListener('statechange',()=>{ changed(); sync(); }); } if(c.state!=='running') c.resume().catch(()=>{}); sync(); },
    /* A browser keeps a page silent until it is clicked. The Mac app never does. */
    blocked:()=>!!AC&&on&&(!c||c.state!=='running'), watch(f){ changed=f; },
    ready(){ if(AC) for(const name of ['build','bloom']) part(name).catch(()=>{}); },
    play(name){ if(!AC) return; quiet(cue,1); cue={name,at:performance.now()}; sync(); },
    set(v){ on=v; if(out) out.gain.setTargetAtTime(v?1:0,c.currentTime,.06); },
    again(){ if(!going()) this.play('bloom'); }, // asked for once it is over
    stop(){ quiet(cue,.5); cue=null; } };
})();
/* The first-open intro: the screen fades to black, private text is covered by bars, and the bars break up into this Mac's
   tools (ui/intro/welcome.js). Get started puts that away: the setup card then sits over this Mac's real Home. The app
   plays the opening in a window of its own over the whole Mac screen (#film,
   src-tauri/src/intro_film.rs) and has the page at rest underneath in its main window (#welcome), where the card is too; where that window can't open, and in the
   prototype, one page does both. The tools' drawings and names, the page and the sound (sound.js) are bundled ahead of this file by
   scripts/build-app-ui.mjs. Everything real comes from the window that shows this page (ui/wire/intro.js,
   window.OfficeKitIntroHost, same origin): its Home, its tool groups, the licence's own activation with its answer word
   for word, and Buy. A Mac that is already activated skips Unlock; a private beta shows no Buy link. The email and key
   are never kept: both are cleared on success and when the intro ends. */
document.addEventListener('DOMContentLoaded',async()=>{
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches, E='cubic-bezier(.22,1,.36,1)';
/* The film's own window has no app around it: the shell says where the OfficeKit window is, and its theme. */
async function shell(){
  if(location.hash!=='#film'||!window.__TAURI__) return null;
  const call=c=>window.__TAURI__.core.invoke(c), shot=await call('intro_film_shot');
  return {alone:true,theme:()=>shot.theme,frame:()=>shot.frame,begin:()=>call('intro_film_show'),covered:()=>call('intro_film_covered'),end:()=>call('intro_film_end')};
}
const host=await (async()=>{ try{ return window.parent!==window&&window.parent.OfficeKitIntroHost||await shell(); }catch(_){ return null; } })();
if(!host) return;
const state=()=>{ try{ return host.state(); }catch(_){ return {unlocked:false,noBuy:false}; } };

/* The window's theme, and its place on this page: the card matches them. The opening over the whole screen is on black. */
let night=!reduce&&location.hash!=='#welcome'; // the opening is on black
const root=document.documentElement, up=host.alone?null:window.parent.document, theme=()=>{ root.dataset.theme=up&&!night?up.documentElement.dataset.theme||'light':'dark'; };
theme(); if(up) new MutationObserver(theme).observe(up.documentElement,{attributes:true,attributeFilter:['data-theme']});
let F; // where the OfficeKit window is on this page
const place=()=>{ F=host.frame?host.frame():{x:0,y:0,w:innerWidth,h:innerHeight}; for(const [k,v] of Object.entries({x:F.x,y:F.y,w:F.w,h:F.h})) root.style.setProperty('--win-'+k,v+'px'); };
place();

/* ── The opening ── */
const bar=$('.filmbar'), film=$('#film'), wel=$('#wel');
let landed=false;
const still=ms=>new Promise(r=>setTimeout(r,ms));
async function play(){
  // The blackout: everything on the page's screen fades to black, a beat, then the words.
  if(!reduce) S.ready(); if(host.begin) await host.begin(); if(landed) return; asks();
  film.style.opacity=''; film.animate([{opacity:0},{opacity:1}],{duration:500,easing:'ease-in-out'}); await still(500); if(host.alone) host.covered(); await still(200); if(landed) return;
  if(!host.alone||reduce) return land(); // in the window itself the page plays there
  wel.classList.add('whole'); wel.hidden=false; hello.start();
}
/* The black goes, and the page is in the window. */
function land(early){
  if(landed) return; landed=true; bar.hidden=true; if(early===true) S.stop(); if(!host.alone) welcome(); // left to its end, the music rings out over the page
  const gone=[film,...host.alone?[wel]:[]].map(e=>e.animate([{opacity:getComputedStyle(e).opacity},{opacity:0}],{duration:early===true||reduce?250:450,easing:'ease-in-out',fill:'forwards'}).finished);
  Promise.all(gone).then(()=>{ film.hidden=true; if(host.alone){ hello.stop(); wel.hidden=true; host.end(); } });
}
const hello=makeWelcome(wel,{calm:reduce,sound:part=>{ S.play(part); if(part==='bloom') day(); },over:host.alone?()=>land():null}); let met=false;
function day(){ night=false; wel.classList.remove('night'); theme(); }
if(night) wel.classList.add('night');
function welcome(atRest){ host.home(); wel.hidden=false; asks(); hello.start(atRest); $('#go').focus({preventScroll:true,focusVisible:false}); }
/* It stays until Get started. */
function started(){ if(met) return; met=true; day(); wel.inert=true; wel.animate([{opacity:1},{opacity:0}],{duration:reduce?1:360,easing:'ease-in-out',fill:'forwards'}).finished.then(()=>{ hello.stop(); wel.hidden=true; }); card(120); }
$('#go').onclick=started;
function card(wait){
  setTimeout(()=>{ const s=$('#card'), v=$('#veil'); v.classList.add('on'); s.classList.add('on'); step(state().unlocked?2:1); v.animate([{opacity:0},{opacity:1}],{duration:300});
    s.animate(reduce?[{opacity:0},{opacity:1}]:[{opacity:0,transform:'translate(-50%,-48%) scale(.98)'},{opacity:1,transform:'translate(-50%,-50%)'}],{duration:420,easing:E}); },wait);
}
$('#skipi').onclick=e=>{ e.preventDefault(); land(true); };
/* Sound is on or off for the whole intro. Where a browser holds it back, the button asks for the click it needs. */
const QUIET='officekit.intro.quiet_v1', snds=$$('.wsnd'); let asking=false, asked=false;
const pressed=v=>{ snds.forEach(b=>b.setAttribute('aria-pressed',v)); S.set(v); };
function asks(){ asking=S.blocked(); snds.forEach(b=>{ b.textContent=asking?'Turn on sound':'Sound'; b.classList.toggle('ask',asking); }); }
S.watch(asks);
snds.forEach(b=>{ for(const e of ['pointerdown','keydown']) b.addEventListener(e,()=>{ asked=asking; },true);
  b.onclick=()=>{ if(asked){ asked=false; S.init(); return S.again(); } const v=b.getAttribute('aria-pressed')!=='true'; pressed(v); if(v) S.again(); asks(); try{ v?localStorage.removeItem(QUIET):localStorage.setItem(QUIET,'1'); }catch(_){ /* not kept */ } }; });
// The window over the whole screen plays on for a moment after it has gone: the page under it can turn it off.
addEventListener('storage',e=>{ if(host.alone&&e.key===QUIET) pressed(!e.newValue); });
if(reduce) snds.forEach(b=>{ b.hidden=true; }); // nothing moves, and nothing plays
addEventListener('resize',place);

/* ── The setup card, over the real Home ── */
const next=$('#next'), em=$('#em'), lk=$('#lk'), msg=$('#amsg');
let n=0, unlocked=false, busy=false;
function step(k){ n=k; $$('.okstep').forEach(s=>s.classList.toggle('on',+s.dataset.s===k)); next.textContent=['','Unlock','Start using OfficeKit'][k]; $('#skip').textContent=k===1?'Use the free tools for now':'Skip'; if(k===1) $('#alt').hidden=!!state().noBuy;
  (k===1?em:next).focus(); if(!reduce&&k>1) $(`.okstep[data-s="${k}"]`).animate([{opacity:0,transform:'translateX(14px)'},{opacity:1,transform:'none'}],{duration:300,easing:E}); }
// A Mac that is already activated (or has no licence lock) has nothing to unlock.
next.onclick=()=>{ if(busy) return; if(n===1) return unlocked?step(2):unlock(); end(); };
$('#skip').onclick=e=>{ e.preventDefault(); if(busy) return; n===1?step(2):end(); };
$('#buy').onclick=e=>{ e.preventDefault(); host.buy(); };

const say=(text,cls)=>{ msg.className='amsg '+cls; msg.textContent=text; };
const wrong=(text,field)=>{ say(text,'bad'); field.setAttribute('aria-invalid','true'); field.focus(); };
[em,lk].forEach(f=>f.addEventListener('input',()=>f.removeAttribute('aria-invalid')));
$('#act').addEventListener('submit',e=>e.preventDefault());
// The form has no submit button, so Return in either field would do nothing: it presses Unlock.
$('#act').addEventListener('keydown',e=>{ if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); next.click(); } });
async function unlock(){
  const email=em.value.trim(), key=lk.value.trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254) return wrong('Enter the email you bought OfficeKit with.',em);
  if(!key) return wrong('Paste the license key from your receipt. It starts with OK1.',lk);
  busy=true; next.setAttribute('aria-busy','true'); next.textContent='Checking…'; em.disabled=lk.disabled=true; say('Checking your email and key, and linking this Mac…','');
  let a; try{ a=await host.activate(email,key); }catch(_){ a=null; }
  busy=false; next.removeAttribute('aria-busy'); em.disabled=lk.disabled=false;
  if(!a||!a.ok){ next.textContent='Try again'; return wrong(String(a&&a.message||'Activation could not be completed. Try again.'),lk); }
  em.value=lk.value=''; unlocked=true; next.textContent='Continue'; next.focus();
  // The slot counts license_activate returned, when it returned them.
  const {used,allowed}=a; say(Number.isInteger(used)&&Number.isInteger(allowed)&&used>0&&allowed>=used?`Unlocked. This Mac is ${used} of ${allowed} on your license.`:'Unlocked.','ok');
  $('#alt').hidden=true; $('#skip').style.visibility='hidden';
}
function end(){
  if(busy) return; busy=true; em.value=lk.value='';
  const s=$('#card'); $('#veil').animate([{opacity:1},{opacity:0}],{duration:260,fill:'forwards'});
  s.animate(reduce?[{opacity:1},{opacity:0}]:[{opacity:1,transform:'translate(-50%,-50%)'},{opacity:0,transform:'translate(-50%,-50%) scale(.98)'}],{duration:220,easing:'ease-in',fill:'forwards'});
  setTimeout(()=>host.done(),280);
}

/* The app window may play sound at once; a browser waits for the first click or key, which starts it too. */
const wake=()=>S.init(host.audio&&host.audio());
for(const e of ['pointerdown','pointerup','click']) addEventListener(e,wake,true); // Safari counts the click, not the press
addEventListener('keydown',e=>{ wake();
  if(e.key==='Escape'&&!landed){ e.preventDefault(); return land(true); }
  if(e.key==='Escape'&&!wel.hidden&&!met){ e.preventDefault(); return started(); }
  if(n===2&&e.ctrlKey&&e.altKey&&e.code==='Space'){ e.preventDefault(); $('#bigkeys').classList.add('down'); setTimeout(()=>$('#bigkeys').classList.remove('down'),180); $('#keyline').textContent='That’s the one. It works from any app.'; } },true);
wake();
// The whole-screen window may have been told to be quiet.
const quiet=()=>{ try{ return localStorage.getItem(QUIET)==='1'; }catch(_){ return false; } };
if(location.hash==='#welcome'){ landed=true; film.hidden=true; welcome(true); host.over.then(()=>{ if(quiet()) pressed(false); }); return; }
try{ localStorage.removeItem(QUIET); }catch(_){ /* nothing kept */ }
play();
});
