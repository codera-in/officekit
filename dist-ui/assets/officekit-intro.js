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
const hl = (...k) => `<g class="hl">${k.join('')}</g>`; // a mark on a photo keeps a paper-coloured edge, so it reads on any part of it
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
  pdf_from_documents: mv(-2, 0, -4, r(14, 17, 32, 42, 'w', 3) + t(30, 43, 'W', 18, 'k')) + arrow(52, 38, 12) + r(72, 17, 32, 42, 'a', 3) + t(88, 42, 'PDF', 11, 'c'),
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
  text_metrics: rows(20, 24, 34, 5) + mv(0, -2, 0, t(84, 47, '128', 28)),
  text_lines: [52, 40, 28, 16].map((w, i) => mv(i % 2 ? 4 : -4, 0, 0, r(34, 18 + i * 11, w, 5, i ? 'g' : 'a', 2.5))).join(''),
  text_find: rows(22, 20, 60, 5, 'g', 9) + r(38, 26, 24, 9, 's', 2) + mv(-10, -6, 0, lens(74, 44)),
  markdown_editor: mv(-2, 0, 0, t(38, 47, '#', 30, 'k2')) + mv(2, 0, 0, t(76, 48, 'Aa', 32)),
  bank_statement: r(12, 11, 40, 54, 'w', 3) + rows(18, 19, 28, 6, 'g', 7) + arrow(56, 38, 9) + mv(3, 0, 0, table(70, 20, 42, 36)),
  invoice_manager: r(36, 7, 48, 62, 'w', 3) + r(42, 14, 18, 5, 'a') + rows(42, 27, 36, 3) + d('M42 48h36', 'o') + mv(0, -1, 0, t(65, 61, '₹480', 11)),
  loan_emi: bars(22, 62, [48, 42, 36, 29, 21, 13, 7], 0) + mv(0, -2, 0, bars(22, 62, [14, 19, 24, 24, 19, 12, 7], 7)),
  compound_interest: d('M20 62h80', 'o') + mv(0, -3, 0, d('M20 58c34-2 58-14 78-46', 'l2')) + o(98, 12, 4, 'a'),
  simple_interest: d('M20 62h80', 'o') + mv(0, -3, 0, d('M20 58 98 20', 'l2') + o(98, 20, 4, 'a')),
  roi: mv(0, -4, 0, d('M24 52V30m-8 8 8-8 8 8', 'l2')) + t(74, 48, '+24%', 24),
  cagr: bars(28, 62, [14, 22, 32, 44], 1) + mv(3, -3, 0, d('M26 38 72 10m-10 0h10v9')), vat_salestax: t(46, 48, '100', 25, 'k') + mv(-4, 0, 0, t(88, 47, '+18', 19)),
  margin_markup: r(12, 25, 62, 26, 'g x', 4) + t(43, 42, 'Cost', 13, 'k') + mv(4, 0, 0, r(77, 25, 30, 26, 'a', 4) + t(92, 42, '+30', 12, 'c')),
  break_even: d('M22 60 98 14', 'l2') + d('M22 42 98 34', 'o2') + mv(0, 0, 0, o(60, 38, 6, 'n')), freelance_rate: clock(38, 38, 20, '38 25', '48 42') + mv(3, 0, 0, t(84, 45, '/ hr', 20)),
  depreciation: mv(0, 0, 0, bars(28, 62, [48, 37, 28, 20, 13, 8], 6)), date_difference: mv(-3, 0, 0, cal(10, 22, '4')) + mv(3, 0, 0, cal(76, 22, '19')) + d('M50 38h20', 'dash2'),
  business_days: r(28, 12, 64, 52, 'w', 4) + [0, 1, 2].map(y => [0, 1, 2, 3, 4, 5, 6].map(x => r(33 + x * 8, 24 + y * 12, 5.500, 7, x > 4 ? 'g x' : 'a')).join('')).join(''),
  work_hours: clock(60, 38, 27, '60 22', '71 45') + mv(0, 0, 0, d('M60 11a27 27 0 0 1 23 41', 'l3')), age_calculator: cal(16, 22, '12') + mv(3, 0, 0, t(82, 50, '34', 32)),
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
  system_info: r(32, 14, 56, 38, 'w', 4) + d('M24 58h72', 'l2') + mv(0, -1, 0, rows(42, 25, 34, 3, 's', 7)),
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
  color_converter: r(4, 20, 36, 36, 'a', 8) + arrow(46, 38, 9) + mv(2, 0, 0, t(90, 34, '#4F46E5', 12, 'k') + t(90, 51, '79 70 229', 12, 'k2')),
  color_reader: [0, 1, 2, 3, 4].map(x => [0, 1, 2].map(y => r(26 + x * 14, 16 + y * 15, 12, 13, ['p1', 'p4', 'p2', 's'][(x + y * 2) % 4], 2)).join('')).join('') + mv(0, 0, 0, r(53, 30, 14, 15, 'ap', 3))
};

/* The first-open film, "The paper that won't sit still" (owner, 2026-12-21): one sheet of paper with a folded ear, drawn
   live on a canvas. Each moment is a function of the time in seconds, so any of them can be drawn on its own; only the
   pointer adds something of its own: the sheet leans to it, jumps when it is pressed, and scatters the tools at the end.
   PICS (ui/look/pics.mjs) are the tools' own drawings, bundled ahead by scripts/build-app-ui.mjs. */
const FILM_ART='text{font-family:-apple-system,system-ui,sans-serif;font-weight:700;letter-spacing:-.02em}.w{fill:#fff;stroke:#c9c9d2;stroke-width:1.2}.g{fill:#c3c3cd}.a{fill:#4f46e5}.s{fill:#bdb9f8}.x{opacity:.5}.n{fill:none;stroke:#4f46e5;stroke-width:2.4}.sq{fill:none;stroke:#55555f;stroke-width:2.6}.ap{fill:#4f46e5;stroke:#fff;stroke-width:2.5}.o,.o2{fill:none;stroke:#c3c3cd;stroke-width:1.2;stroke-linecap:round}.o2{stroke-width:2.4}.l,.l2,.l3,.arc,.arc2,.dash,.dash2,.ring{fill:none;stroke:#4f46e5;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.l2{stroke-width:3}.l3,.arc2{stroke-width:4.5}.ring,.arc{stroke:#c3c3cd;stroke-width:4.5}.dash,.dash2{stroke-width:1.6;stroke-dasharray:4 4}.dash{stroke:#c3c3cd}.k{fill:#17171b}.k2{fill:#6c6c77}.c{fill:#fff}.p1{fill:#c4d6ff}.p2{fill:#f0dcf3}.p3{fill:#fff}.p4{fill:#9a9cf2}.p5{fill:#5b53e4}';
const FILM_SAID='Send the plan by Thursday. Sam checks the numbers first.'.split(' ');
/* Two moments are held so they can be read: the scenes are written in their own seconds, and these stretch them.
   [from, to, seconds longer] */
const FILM_HOLD=[[6.5,6.9,.6],[11.1,11.3,.3]];
const filmTime=s=>FILM_HOLD.reduce((t,[a,b,more])=>t+more*Math.min(1,Math.max(0,(s-a)/(b-a))),s);
const sceneTime=t=>{ for(const [a,b,more] of FILM_HOLD){ if(t<=a) return t; const long=b-a+more; if(t<a+long) return a+(t-a)*(b-a)/long; t-=more; } return t; };
/* frame: where the OfficeKit window is on this page. dark: whether it is dark. hop: the sheet was pressed. */
function makeFilm(cv, { frame, dark, hop }) {
let playing = false;
const g = cv.getContext('2d'), IND = '#4f46e5', LAV = '#cfccff', PAPER = '#fff', INK = '#17171b', DARK = '#000', MIST = '#e9e9ec';
const FONT = '-apple-system,BlinkMacSystemFont,system-ui,sans-serif', END = 18.1;
let W, H, k, DPR;
const size = () => { DPR = Math.min(2, devicePixelRatio || 1, 3200 / innerWidth); // a very large screen is drawn a little softer, so it stays smooth
  W = innerWidth; H = innerHeight; cv.width = W * DPR; cv.height = H * DPR; k = Math.min(W / 1440, H / 900); };
size(); addEventListener('resize', size);
const X = x => W / 2 + x * k, FLOOR = () => H * .5 + 300 * k;

/* time helpers */
const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, p) => a + (b - a) * p;
const at = (t, a, b) => cl((t - a) / (b - a)), out = p => 1 - (1 - p) ** 3, inn = p => p ** 3, io = p => p < .5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
const back = p => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;                          // goes past, then settles
const ring = (t, t0, a, d = 7, f = 24) => t < t0 ? 0 : a * Math.exp(-d * (t - t0)) * Math.cos(f * (t - t0)); // what a landing leaves behind
const track = (t, ks) => { let v = ks[0][1]; for (let i = 1; i < ks.length; i++) { const [a, to, d = .4, e = back] = ks[i]; if (t >= a) v = mix(v, to, e(at(t, a, a + d))); } return v; };
const rnd = i => { const x = Math.sin(i * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };

/* ── the sheet: a soft body. (a, b) is a place on it: a from -0.5 to 0.5 across, b from 0 at its foot to 1 at its head ── */
function sheet(o) {
  const { x, y, w = 170, h = 220, sx = 1, sy = 1, lean = 0, rot = 0, ripple = 0, rt = 0, ear = .3, earTurn = 0, pinch = 0, fill = PAPER, alpha = 1, draw, big = 1, cut = .17 } = o;
  const ww = w * k * sx, hh = h * k * sy, cr = Math.cos(rot), sr = Math.sin(rot), cy = y - hh / 2;
  const M = (a, b) => {
    const bow = 1 - pinch * Math.sin(Math.PI * b), rp = ripple * Math.sin(b * 9 + rt) * 10 * k;
    const px = a * ww * bow + lean * hh * b * b + rp, py = -hh * b + hh / 2 + Math.abs(lean) * hh * .16 * b * b + ripple * Math.sin(a * 7 + rt * 1.3) * 7 * k;
    return [x + px * cr - py * sr, cy + px * sr + py * cr];
  };
  const line = (pts, close) => { g.beginPath(); pts.forEach((p, i) => { const q = M(...p); i ? g.lineTo(...q) : g.moveTo(...q); }); if (close) g.closePath(); };
  const edge = (a0, b0, a1, b1, n = 10) => Array.from({ length: n }, (_, i) => [mix(a0, a1, i / n), mix(b0, b1, i / n)]);
  const block = (a, b, bw, bh, c, r = 0) => { line([...edge(a, b, a + bw, b, 8), ...edge(a + bw, b, a + bw, b - bh, 3), ...edge(a + bw, b - bh, a, b - bh, 8), ...edge(a, b - bh, a, b, 3)], true); g.fillStyle = c; g.fill(); if (r) { g.strokeStyle = c; g.lineJoin = 'round'; g.lineWidth = r * k * big; g.stroke(); } };
  const text = (s, a, b, px, c, wt = 600) => { const p = M(a, b), q = M(a + .01, b), u = M(a, b - .01); g.save(); const tx = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, ty = Math.hypot(u[0] - p[0], u[1] - p[1]) || 1, fw = w * k * .01, fh = h * k * .01;
    g.transform((q[0] - p[0]) / tx * (tx / fw), (q[1] - p[1]) / tx * (tx / fw), (u[0] - p[0]) / ty * (ty / fh), (u[1] - p[1]) / ty * (ty / fh), p[0], p[1]); g.fillStyle = c; g.font = `${wt} ${px * k}px ${FONT}`; g.textBaseline = 'middle'; g.fillText(s, 0, 0); g.restore(); };
  // the folded ear: the corner is cut, and its flap swings on the cut
  const e = cut, ew = e, eh = e * w / h, C = [.5 - ew, 1], D = [.5, 1 - eh];
  g.save(); g.globalAlpha = alpha;
  line([...edge(-.5, 0, .5, 0), ...edge(.5, 0, ...D), D, C, ...edge(...C, -.5, 1), ...edge(-.5, 1, -.5, 0)], true);
  g.save(); g.shadowColor = '#00000038'; g.shadowBlur = 26 * k * DPR; g.shadowOffsetY = 10 * k * DPR; g.fillStyle = fill; g.fill(); g.restore();
  g.lineJoin = 'round'; g.lineWidth = 7 * k; g.strokeStyle = fill; g.stroke();
  if (draw) draw({ block, text, M, line, big });
  if (cut < .01) { g.restore(); return; }
  const P = M(...C), Q = M(...D), mx = (P[0] + Q[0]) / 2, my = (P[1] + Q[1]) / 2, nx = -(Q[1] - P[1]), ny = Q[0] - P[0], s = mix(.62, -1.15, ear);
  const tip = [mx + nx * s + (Q[0] - P[0]) * earTurn, my + ny * s + (Q[1] - P[1]) * earTurn];
  g.beginPath(); g.moveTo(...P); g.quadraticCurveTo(mix(mx, tip[0], .55) + (P[0] - mx) * .5, mix(my, tip[1], .55) + (P[1] - my) * .5, ...tip); g.quadraticCurveTo(mix(mx, tip[0], .55) + (Q[0] - mx) * .5, mix(my, tip[1], .55) + (Q[1] - my) * .5, ...Q); g.closePath();
  g.fillStyle = o.earFill || '#a9a5f5'; g.fill(); g.strokeStyle = o.earFill || '#a9a5f5'; g.lineWidth = 5 * k; g.stroke();
  g.restore(); return { M, ww, hh };
}
const ROW = '#c9c9d4';
const lines = n => p => { p.block(-.36, .84, .3, .05, INK, 3); for (let i = 0; i < n; i++) p.block(-.36, .69 - i * .115, i % 4 === 3 ? .46 : .72, .028, ROW, 3); };
const KINDS = [
  p => { p.block(-.42, .9, .84, .72, '#c4d6ff'); p.block(-.42, .5, .84, .32, '#f0dcf3'); p.line([[-.42, .18], [-.42, .44], [-.18, .62], [.12, .18]], true); g.fillStyle = '#5b53e4'; g.fill(); p.line([[-.12, .18], [.16, .5], [.42, .28], [.42, .18]], true); g.fillStyle = '#9a9cf2'; g.fill(); },
  p => { p.block(-.36, .84, .3, .05, INK, 3); [.2, .34, .27, .46, .55].forEach((v, i) => p.block(-.36 + i * .155, .12 + v, .1, v, i === 4 ? IND : '#b9b7e6', 2)); },
  p => { p.block(-.38, .86, .76, .1, IND, 3); for (let r = 0; r < 5; r++) for (let c = 0; c < 3; c++) p.block(-.38 + c * .27, .68 - r * .12, .2, .035, ROW, 2); },
  p => { lines(3)(p); p.line(Array.from({ length: 34 }, (_, i) => [-.3 + i * .017, .24 + .07 * Math.sin(i * .9) * (1 - i / 44)])); g.strokeStyle = IND; g.lineWidth = 5 * k; g.lineCap = 'round'; g.stroke(); }
];
const shadow = (x, y, w, up) => { const q = cl(1 - up / (420 * k), .12); g.save(); g.globalAlpha = .2 * q; g.fillStyle = '#000'; g.beginPath(); g.ellipse(x, y + 5 * k, w * .56 * (1.35 - .35 * q), 11 * k * q + 2, 0, 0, 7); g.fill(); g.restore(); };

/* ── the score of the film: grounds, hops and words ── */
const GROUND = [[0, DARK], [2.2, LAV, 0], [4.8, IND, 0], [7.15, MIST, 0], [9.55, IND, 0], [11.8, LAV, -400]];
const STEP = i => ({ x: -390 + i * 130, y: 340 - i * 46 }), STAIR = [0, 1, 2, 3, 4, 5, 6].map(STEP);
const HOPS = [ // from, to (s); from x,y to x,y; how high
  [1.88, 2.2, 0, 0, 0, 0, 70], [3.86, 4.3, 0, 0, 0, 0, 250], [4.5, 4.8, 0, 0, 0, 0, 80], [6.02, 6.36, 0, 0, 0, 0, 60], [6.86, 7.15, 0, 0, 0, 0, 80], [9.22, 9.55, 0, 0, 0, 0, 90],
  [11.44, 11.8, 0, 0, -540, 0, 150], ...STAIR.map((s, i) => { const p = i ? STAIR[i - 1] : { x: -540, y: 0 }; return [i ? 12.2 + i * .23 : 12.02, 12.4 + i * .23, p.x, p.y, s.x, s.y, i ? 58 : 90]; }), [14.16, 14.6, 390, 64, 0, 190, 200]
];
const WORDS = [[1.3, 2.12, 'This is a file.', PAPER], [2.46, 3.7, 'It’s too big.', INK], [3.96, 4.7, 'Much better.', INK], [4.95, 6.1, 'It has friends.', PAPER, 64], [6.36, 6.92, 'Best friends.', PAPER, 64], [7.3, 8.4, 'It says too much.', INK], [8.66, 9.3, 'Not any more.', INK], [9.72, 11.5, 'It’s a good listener.', PAPER], [12, 14.08, 'And good with money.', INK]];
const BURST = 14.72, FALL = 16.55, OPEN = 17.1;
const mood = { x: 0, y: 0, in: false, lean: 0, vl: 0, jump: 0, vj: 0, sq: 0, vs: 0 };

function words(t) {
  const px = 92 * k; g.textBaseline = 'alphabetic';
  for (const [a, b, s, c, down = 0] of WORDS) {
    if (t < a || t > b + .25) continue;
    g.font = `800 ${px}px ${FONT}`; g.letterSpacing = -3.4 * k + 'px'; const parts = s.split(' '), sp = 24 * k, ws = parts.map(w => g.measureText(w).width); let x = W / 2 - (ws.reduce((m, n) => m + n, 0) + sp * (ws.length - 1)) / 2;
    const y = H * .5 - (270 - down) * k;
    parts.forEach((w, i) => { const p = at(t, a + i * .07, a + i * .07 + .42), q = inn(at(t, b + i * .025, b + .2 + i * .025)); if (p > 0) { g.save(); g.globalAlpha = cl(p * 4) * (1 - q); g.translate(x + ws[i] / 2, y + (1 - back(p)) * 70 * k - q * 50 * k); g.rotate((1 - back(p)) * (i % 2 ? .22 : -.22)); g.fillStyle = c; g.fillText(w, -ws[i] / 2, 0); g.restore(); } x += ws[i] + sp; });
    g.letterSpacing = '0px';
  }
}
const tag = (s, x, y, c, ink, p = 1) => { g.save(); g.font = `700 ${25 * k}px ${FONT}`; const w = g.measureText(s).width + 32 * k, h = 46 * k; g.translate(x, y); g.scale(back(p), back(p)); g.fillStyle = c; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, 23 * k); g.fill(); g.fillStyle = ink; g.textBaseline = 'middle'; g.fillText(s, -w / 2 + 16 * k, 1 * k); g.restore(); };

/* where the star is, and what its body does */
function star(t) {
  let x = 0, y = 0, sy = 1, rot = 0, lean = 0, ear = .3, turn = 0, up = 0;
  if (t < 1.12) { const p = at(t, .25, 1.12); up = (1 - p ** 1.5) * 900; rot = Math.sin(p * 9) * .5 * (1 - p); x = Math.sin(p * 7.5) * 130 * (1 - p); ear = .7; }
  sy += ring(t, 1.12, -.34);
  for (const [a, b, x0, y0, x1, y1, h] of HOPS) {
    if (t >= a) { const p = at(t, a, b); x = mix(x0, x1, p); up = mix(y0, y1, p) + 4 * h * p * (1 - p); if (p < 1) { sy = 1 + .16 * Math.abs(1 - 2 * p); rot = (x1 - x0) / 900 * Math.sin(Math.PI * p); ear = .3 + .7 * (p - .3); } else sy = 1 + ring(t, b, -.24); }
    if (t > a - .13 && t < a) sy *= 1 - .2 * Math.sin(Math.PI * at(t, a - .13, a + .03));
  }
  const size = track(t, [[0, 1.3], [2.34, 1.45, .3], [2.62, 1.62, .3], [2.9, 2.02, .34], [3.86, .86, .36], [4.9, 1.04, .3], [7.2, 1.86, .45], [9.6, 1.5, .4], [11.44, .62, .36], [14.16, 1, .4], [14.6, 1.4, .12, out]]);
  const sq = at(t, 3.22, 3.62) * (1 - at(t, 3.82, 3.9)), sx = 1 - .62 * out(sq); if (sq) { sy *= 1 + .1 * sq; x += Math.sin(t * 95) * 5 * sq; ear = 1; }
  // It looks about, listens, and is startled.
  lean += track(t, [[0, 0], [1.38, -.16, .2], [1.62, .16, .22], [1.82, 0, .12], [2.4, 0], [5.02, -.2, .22], [5.3, .2, .22], [5.6, -.12, .22], [5.85, 0, .14], [7.8, .1, .16], [8.05, -.1, .14], [8.3, .08, .14], [8.5, 0, .2], [9.8, -.13, .35], [11.2, 0, .2]]);
  if (t > 9.6 && t < 11.45) { ear = mix(.4, 1, back(at(t, 9.68, 10.05))) + Math.sin(t * 19) * .06; turn = -.24 + Math.sin(t * 11) * .07; lean += Math.sin(t * 7.4) * .022; }
  else if (t > 1.3 && t < 1.9) ear = .9; else if (t > 5 && t < 6) ear = .75 + Math.sin(t * 16) * .12; else if (t > 7.8 && t < 8.55) ear = 1.05;
  // The page turns over in the middle of a hop, so what it shows never changes in sight.
  const turning = t > 6.86 && t < 7.15 ? at(t, 6.86, 7.15) : t > 9.22 && t < 9.55 ? at(t, 9.22, 9.55) : 0;
  return { x, up, size, sx: sx * (1 + (1 - sy) * .75) * Math.max(.05, Math.abs(Math.cos(Math.PI * turning))), sy, rot, lean, ear, turn };
}
function page(t) {
  if (t < 7.005) return lines(6);
  if (t < 9.385) return p => { p.text('Jordan Ellis', -.38, .86, 24, INK, 700); [['Phone', '+44 20 7946 0958'], ['Email', 'jordan@northwind.example'], ['Card', '4539 1488 0323 4821']].forEach(([l, v], i) => { const b = .7 - i * .2; p.text(l, -.38, b + .012, 13, '#77777f', 500); const hid = t >= 8.2 + i * .2; if (!hid) p.text(v, -.38, b - .068, 19, INK, 600); else p.block(-.4, b - .028, .8, .08, IND, 5); }); p.block(-.38, .12, .5, .02, ROW, 3); };
  if (t < 11.6) return p => { const n = Math.floor(cl((t - 10) / .115, 0, FILM_SAID.length)), rows = [[]]; g.font = `600 ${22 * k}px ${FONT}`; FILM_SAID.slice(0, n).forEach(w => { const r = rows[rows.length - 1]; if (g.measureText([...r, w].join(' ')).width > 190 * k) rows.push([w]); else r.push(w); }); rows.forEach((r, i) => p.text(r.join(' '), -.37, .76 - i * .13, 22, INK, 600)); };
  return lines(6);
}

/* the tools, let out of the sheet */
const ART = Object.values(PICS).map(s => { const i = new Image(); i.src = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="360" height="228" viewBox="0 0 120 76"><style>${FILM_ART}</style>${s}</svg>`); return i; });
const PLACES = (() => { const a = []; for (let r = 0; r < 7; r++) for (let c = 0; c < 9; c++) { const x = (c - 4) * 178 + (r % 2 ? 44 : -44), y = (r - 3) * 142; if (Math.abs(x) < 430 && Math.abs(y) < 150) continue; a.push([x, y]); } return a; })();
const push = PLACES.map(() => ({ x: 0, y: 0, vx: 0, vy: 0 }));
function tools(t, dt) {
  if (t < BURST) return; const f = Math.max(1, W / k / 1440, H / k / 900);
  PLACES.forEach(([px, py], i) => {
    const d = Math.hypot(px, py) / 900, a = BURST + d * .12, p = at(t, a, a + .7), e = back(p); if (p <= 0) return;
    const fx = FALL + rnd(i) * .3 - py / 5000, q = Math.max(0, t - fx), s = push[i], bx = X(px * f * e), by = H / 2 + (py * f * e - Math.sin(p * Math.PI) * 60) * k;
    if (mood.in) { const dx = bx + s.x - mood.x, dy = by + s.y - mood.y, m = Math.hypot(dx, dy) || 1, r = 190 * k; if (m < r) { s.vx += dx / m * (r - m) * 26 * dt; s.vy += dy / m * (r - m) * 26 * dt; } }
    s.vx += (-s.x * 90 - s.vx * 11) * dt; s.vy += (-s.y * 90 - s.vy * 11) * dt; s.x += s.vx * dt; s.y += s.vy * dt;
    const y = by + s.y + (q ? -260 * q + 2300 * q * q : 0) * k; if (y > H + 160 * k) return;
    const w = 152 * k * mix(.2, 1, out(p)), h = 104 * k * mix(.2, 1, out(p)), im = ART[(i * 17 + 3) % ART.length];
    g.save(); g.translate(bx + s.x, y); g.rotate((1 - p) * (rnd(i) - .5) * 9 + (rnd(i + 50) - .5) * .16 + s.x * .003 / k + q * (rnd(i + 9) - .5) * 5); g.fillStyle = '#f4f4fb'; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, 15 * k); g.fill();
    if (im.complete && im.naturalWidth) g.drawImage(im, -w * .43, -w * .43 * .633, w * .86, w * .86 * .633); g.restore();
  });
  const p = at(t, BURST + .16, BURST + .75), q = inn(at(t, FALL - .05, FALL + .3)); if (p <= 0 || q >= 1) return;
  g.save(); g.globalAlpha = cl(p * 3) * (1 - q); g.translate(W / 2, H / 2 + q * 120 * k); const s = mix(.5, 1, back(p)) ; g.scale(s, s); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = PAPER; g.letterSpacing = -6 * k + 'px'; g.font = `800 ${140 * k}px ${FONT}`; g.fillText('65+ tools', 0, -22 * k); g.letterSpacing = -.6 * k + 'px'; g.font = `600 ${34 * k}px ${FONT}`; g.fillStyle = '#bdb9f8'; g.fillText('All of them run on this Mac', 0, 78 * k); g.restore(); g.letterSpacing = '0px';
}

function draw(t, dt = 1 / 60) {
  g.setTransform(DPR, 0, 0, DPR, 0, 0); g.globalAlpha = 1; g.clearRect(0, 0, W, H); g.textAlign = 'left';
  const floor = FLOOR();
  if (t < OPEN) {
    // Each ground spills out from where the sheet lands.
    for (const [a, c, x = 0] of GROUND) if (t >= a) { const p = at(t, a, a + .62); g.fillStyle = c; if (p >= 1 || !a) g.fillRect(0, 0, W, H); else { g.beginPath(); g.ellipse(X(x), floor, Math.hypot(W, H) * 1.05 * io(p) + 1, Math.hypot(W, H) * io(p) + 1, 0, 0, 7); g.fill(); } }
  }
  words(t);
  // A loan: what is left of it, month by month. The sheet hops down it.
  if (t > 11.9 && t < 14.6) { STAIR.forEach((s, i) => { const h = (s.y * back(at(t, 11.9 + i * .06, 12.35 + i * .06)) + ring(t, 12.4 + i * .23, -12)) * (1 - inn(at(t, 14.16, 14.5))) * k; g.fillStyle = i === 6 ? IND : '#8f89f0'; g.beginPath(); g.roundRect(X(s.x) - 54 * k, floor - h, 108 * k, Math.max(0, h), [12 * k, 12 * k, 0, 0]); g.fill(); }); const gone = 1 - at(t, 14.16, 14.28), paid = at(t, 13.9, 14.12); if (paid) tag('Paid off', X(230), floor - 390 * k, IND, PAPER, paid * gone); else if (t > 12.4) tag('Loan: $867.82 a month', X(230), floor - 390 * k, INK, PAPER, at(t, 12.4, 12.7)); }
  // The burst covers all of it.
  if (t >= BURST && t < OPEN) { const p = at(t, BURST, BURST + .5); g.fillStyle = DARK; g.beginPath(); g.arc(W / 2, H / 2, Math.hypot(W, H) * .6 * io(p) + 1, 0, 7); g.fill(); }
  // Friends: they drop in, then all jump together.
  if (t > 5 && t < 6.72) [-430, -215, 215, 430].forEach((fx, i) => { const a = 5 + [1, 0, 2, 3][i] * .13, p = at(t, a, a + .42), land = a + .42, j = at(t, 6.02, 6.36), up = (1 - inn(p) * 1) * 760 + 4 * 190 * j * (1 - j), one = io(at(t, 6.5, 6.7)); if (!p) return;
    const x = X(mix(fx, [-18, -9, 9, 18][i], io(j)) * (1 - one * (j ? 1 : 0))), sy = p < 1 ? 1.12 : 1 + ring(t, land, -.26) + ring(t, 6.36, -.2); if (!j) shadow(x, floor, 176 * k, up * k);
    sheet({ x, y: floor - up * k, w: 170 * 1.04, h: 220 * 1.04, big: 1.04, sy, sx: 1 + (1 - sy) * .7, rot: (1 - p) * (i - 1.5) * .3 + (j ? [-.09, -.045, .045, .09][i] * j * (1 - one) : 0), lean: Math.sin(t * 9 + i) * .03 * (p >= 1 && !j), ear: .5 + Math.sin(t * 12 + i * 2) * .25, draw: KINDS[i], earFill: ['#c9c6f8', '#a9a5f5', '#c9c6f8', '#a9a5f5'][i] }); });
  // The press: two walls close in.
  if (t > 3 && t < 4.3) { const p = io(at(t, 3, 3.24)), c = out(at(t, 3.24, 3.62)), o = inn(at(t, 3.86, 4.2)), gap = mix(mix(W / k / 2 + 20, 178, p), 70, c) + o * (W / k / 2); g.fillStyle = IND; [-1, 1].forEach(s => { g.beginPath(); g.roundRect(X(s * gap) - (s < 0 ? W : 0), floor - 470 * k, W, 470 * k, 22 * k); g.fill(); }); }
  if (t > 6.4 && t < 7.1) tag('5 files, now 1 PDF', X(0), floor + 52 * k, PAPER, INK, at(t, 6.38, 6.6) * (1 - at(t, 6.84, 6.94)));
  tools(t, dt);
  if (t < BURST) {
    const s = star(t), S = s.size, x = X(s.x), y = floor - (s.up + mood.jump) * k; shadow(x, floor - (t > 12.3 && t < 14.3 ? STAIR[cl(Math.floor((t - 12.3) / .23), 0, 6)].y * k : 0), 170 * k * S * s.sx, Math.max(0, floor - y - (t > 12.3 && t < 14.3 ? STAIR[cl(Math.floor((t - 12.3) / .23), 0, 6)].y * k : 0)));
    const listening = t > 9.7 && t < 11.4;
    if (listening) for (let i = 0; i < 15; i++) { const u = (i / 15 + t * .42) % 1, e = Math.sin(Math.PI * u), hh = (24 + 120 * Math.abs(Math.sin(i * 2.3 + Math.floor(t * 9 + i) * 1.1))) * e * cl((t - 9.7) * 4) * cl((11.4 - t) * 6); g.fillStyle = `rgba(255,255,255,${.85 * e})`; g.beginPath(); g.roundRect(X(690 - u * 520), floor - 330 * k - hh * k / 2, 10 * k, Math.max(4, hh) * k, 5 * k); g.fill(); }
    sheet({ x, y, w: 170 * S, h: 220 * S, big: S, sx: s.sx * (1 - mood.sq * .6), sy: s.sy * (1 + mood.sq), rot: s.rot, lean: s.lean + mood.lean, ear: s.ear + Math.abs(mood.lean) * .8, earTurn: s.turn, pinch: 0, ripple: listening ? .32 : t < 1.12 ? .8 : 0, rt: t * 11, draw: page(t) });
    // What hides the details hops up from the floor.
    if (t > 7.8 && t < 8.7) [0, 1, 2].forEach(i => { const a = 7.95 + i * .2 - .34, p = at(t, a, a + .59); if (p <= 0 || p >= 1) return; const w = 170 * S * .8 * k, tx = x, ty = floor - 220 * S * k * (.7 - i * .2 - .068), sx = X(i % 2 ? 620 : -620), yy = mix(floor + 60 * k, ty, p) - Math.sin(Math.PI * p) * 230 * k; g.save(); g.translate(mix(sx, tx, p), yy); g.rotate((1 - p) * (i % 2 ? 5 : -5)); g.fillStyle = IND; g.beginPath(); g.roundRect(-w * mix(.18, .5, p), -17 * k, w * mix(.36, 1, p), 34 * k, 8 * k); g.fill(); g.restore(); });
    if (t > 2.5 && t < 4.85) { const n = t < 3.24 ? mix(2.1, 18.2, out(at(t, 2.4, 3.1))) : mix(18.2, 6.1, out(at(t, 3.3, 3.8))); tag(n.toFixed(1) + ' MB', x + (170 * S * s.sx / 2 + 96) * k * (t > 3.1 && t < 4.1 ? 0 : 1), t > 3.1 && t < 4.1 ? floor + 48 * k : y - 120 * S * k, t < 3.3 ? '#d6336c' : INK, PAPER, at(t, 2.5, 2.8) * (1 - at(t, 4.7, 4.85))); }
  } else if (t < OPEN + .9) {
    // One last sheet floats down and opens into the window. Home is behind it.
    const d = at(t, FALL + .1, OPEN); if (d > 0) { const o = io(at(t, OPEN, OPEN + .62)), a = 1 - at(t, OPEN + .34, OPEN + .9), F = frame();
      if (t >= OPEN) {
        g.save(); g.globalAlpha = 1 - at(t, OPEN + .28, OPEN + .6); g.fillStyle = DARK; g.fillRect(0, 0, W, H); g.restore();
        const w = mix(170 * k, F.w, o), h = mix(220 * k, F.h, o), cx = mix(W / 2, F.x + F.w / 2, o), cy = mix(H / 2, F.y + F.h / 2, o), q = at(t, OPEN, OPEN + .26);
        // Its lines fade and its ear unfolds as it grows, then it is the window.
        if (q < 1) sheet({ x: cx, y: cy + h / 2, w: w / k, h: h / k, cut: .17 * (1 - q), ear: mix(.6, -.2, q), draw: p => { g.globalAlpha = 1 - q; lines(6)(p); g.globalAlpha = 1; } });
        g.save(); g.globalAlpha = a * (q < 1 ? q * (dark() ? 1 : 0) : 1); g.fillStyle = dark() ? '#1d1d20' : PAPER; g.beginPath(); g.roundRect(cx - w / 2, cy - h / 2, w, h, mix(4, 12, o)); g.fill(); g.restore(); }
      else sheet({ x: W / 2 + Math.sin(d * 8) * 190 * k * (1 - d), y: mix(-160 * k, H / 2 + 110 * k, out(d)), rot: Math.sin(d * 8 + 1) * .5 * (1 - d), ripple: .8 * (1 - d), rt: t * 10, ear: .6, draw: lines(6) }); }
  }
}

/* ── the pointer: it leans to you, and jumps when pressed ── */
addEventListener('pointermove', e => { mood.x = e.clientX; mood.y = e.clientY; mood.in = true; }); document.documentElement.addEventListener('pointerleave', () => { mood.in = false; });
addEventListener('pointerdown', e => { if (!playing || e.target.closest('.filmbar')) return; mood.x = e.clientX; mood.y = e.clientY; mood.in = true; mood.vj = 900; mood.vs = 5; mood.vl += (Math.random() - .5) * 5; hop(); push.forEach((s, i) => { const [px, py] = PLACES[i], dx = X(px) - e.clientX, dy = H / 2 + py * k - e.clientY, m = Math.hypot(dx, dy) || 1; if (m < 420 * k) { s.vx += dx / m * 1500 * k; s.vy += dy / m * 1500 * k; } }); });
function live(dt, t) { const to = mood.in && t > 1.3 ? cl((mood.x - W / 2) / W, -.5, .5) * .26 : 0; mood.vl += ((to - mood.lean) * 160 - mood.vl * 12) * dt; mood.lean += mood.vl * dt; mood.vs += (-mood.sq * 420 - mood.vs * 15) * dt; mood.sq += mood.vs * dt; mood.vj -= 3600 * dt; mood.jump += mood.vj * dt; if (mood.jump <= 0) { if (mood.vj < -300) mood.vs -= 4.5; mood.jump = 0; mood.vj = 0; } }

const show = (t, dt) => draw(sceneTime(t), dt);
return { END: filmTime(END), OPEN: filmTime(OPEN), STILL: filmTime(16.2), draw: show, art: () => Promise.all(ART.map(i => i.decode().catch(() => {}))),
  play(over) { playing = true; let t0 = null, last = 0; requestAnimationFrame(function f(now) { if (!playing) return; if (t0 === null) t0 = now; const t = (now - t0) / 1000, dt = cl(t - last, 0, .033); last = t; live(dt, t); show(t, dt); if (t < filmTime(END)) requestAnimationFrame(f); else { playing = false; over(); } }); },
  stop() { playing = false; } };
}
/* The intro's sound: synthesised on this Mac, no audio files. */
const FX=(()=>{
  const env=(c,out,t,a,pk,d)=>{ const g=c.createGain(); g.gain.setValueAtTime(0,t); g.gain.linearRampToValueAtTime(pk,t+a); g.gain.exponentialRampToValueAtTime(.0001,t+a+d); g.connect(out); return g; };
  const osc=(c,out,type,f,t,d,to)=>{ const o=c.createOscillator(); o.type=type; o.frequency.setValueAtTime(f,t); if(to) o.frequency.exponentialRampToValueAtTime(to,t+d); o.connect(out); o.start(t); o.stop(t+d+.1); };
  const filt=(c,out,type,f,q=.7)=>{ const b=c.createBiquadFilter(); b.type=type; b.frequency.value=f; b.Q.value=q; b.connect(out); return b; };
  const noise=(c,out,t,d)=>{ if(!c._n){ const b=c._n=c.createBuffer(1,c.sampleRate*2,c.sampleRate), x=b.getChannelData(0); for(let i=0;i<x.length;i++) x[i]=Math.random()*2-1; } const s=c.createBufferSource(); s.buffer=c._n; s.loop=true; s.connect(out); s.start(t,Math.random()); s.stop(t+d); };
  const m={
    tap:(c,o,t,v=.12)=>{ noise(c,filt(c,env(c,o,t,.002,v*2.2,.035),'bandpass',900+Math.random()*350,1.2),t,.06); osc(c,env(c,o,t,.002,v*.7,.05),'sine',190,t,.06,140); },
    thock:(c,o,t,v=.4,f=170)=>{ noise(c,filt(c,env(c,o,t,.001,v,.05),'lowpass',1500),t,.08); osc(c,env(c,o,t,.002,v,.12),'sine',f,t,.14,f*.6); },
    note:(c,o,t,f,v=.16,d=1.1)=>{ osc(c,env(c,o,t,.006,v,d),'sine',f,t,d); osc(c,env(c,o,t,.004,v*.28,d*.4),'triangle',f*2,t,d*.5); },
  };
  const slide=(c,o,t,f,to,d,v,type='sine')=>osc(c,env(c,o,t,.005,v,d),type,f,t,d,to);
  /* The sheet of paper's own voice: wooden plinks, a squeak and a boing. n is a step of the scale, in semitones. */
  const v={
    plop:(c,o,t)=>{ slide(c,o,t,210,95,.16,.4); slide(c,o,t,640,300,.05,.12,'triangle'); }, pop:(c,o,t)=>slide(c,o,t,300,1100,.09,.32),
    plink:(c,o,t,n=0)=>{ const f=392*2**(n/12); slide(c,o,t,f,f*.995,.5,.24); slide(c,o,t,f*3.98,f*3.9,.09,.08); }, blow:(c,o,t,n=0)=>slide(c,o,t,240*2**(n/12),430*2**(n/12),.2,.22,'triangle'),
    boing:(c,o,t)=>{ slide(c,o,t,190,520,.13,.22,'triangle'); slide(c,o,t+.12,520,250,.22,.16,'triangle'); }, squeak:(c,o,t)=>{ slide(c,o,t,420,1250,.34,.07,'triangle'); slide(c,o,t+.2,700,1500,.2,.05); },
    slap:(c,o,t)=>{ slide(c,o,t,150,60,.2,.5); slide(c,o,t,1900,400,.04,.1,'square'); } };
  /* What is heard and when, in the scenes' seconds (filmTime in ui/intro/film.js). */
  const run=(t,by,notes,w='plink')=>notes.map((n,i)=>[t+i*by,w,n]);
  const SCORE=[[1.12,'plop'],[1.38,'plink',7],[1.62,'plink',3],[2.2,'plop'],[2.34,'blow',0],[2.62,'blow',4],[2.9,'blow',7],[3.24,'slap'],[3.3,'squeak'],[3.86,'pop'],[4.3,'plop'],[4.8,'plop'],...run(5.42,.13,[0,4,7,12]),[6.36,'slap'],
    [7.15,'plop'],...run(8.2,.2,[0,0,0],'slap'),[8.72,'plink',12],[9.55,'plop'],...run(10.05,.115,[5,9,12,9,14,12,9,7,9,5]),[11.8,'plop'],...run(12.4,.23,[12,11,9,7,5,4,2]),...run(13.9,.06,[0,4,7,12]),[14.16,'boing'],[14.72,'pop'],[14.74,'slap'],...run(14.88,.06,[0,4,7,12,16]),[16.55,'blow',-5],...run(17.4,.05,[0,4,7,12])];
  const score=(c,o,t0)=>SCORE.forEach(([t,w,n])=>v[w](c,o,t0+filmTime(t),n));
  return {m,v,score};
})();
/* The film's score is rendered once, ahead of the film, and played from wherever the picture is. So a page that may not
   make sound before the first click still joins in step instead of playing everything it missed at once. */
const S=(()=>{
  let c=null, out=null, buf=null, src=null, vol=null, on=true, began=null;
  const AC=navigator.webdriver?null:window.AudioContext||window.webkitAudioContext; // tests stay silent
  const chain=x=>{ const g=x.createGain(), k=x.createDynamicsCompressor(); g.gain.value=1.5; k.threshold.value=-14; k.ratio.value=3; k.knee.value=10; g.connect(k); k.connect(x.destination); return g; };
  const ok=()=>on&&c&&c.state==='running', now=()=>c.currentTime+.01;
  const join=()=>{ if(!ok()||!buf||src||began===null) return; const at=(performance.now()-began)/1000; if(at>=buf.duration) return;
    vol=c.createGain(); vol.connect(c.destination); src=c.createBufferSource(); src.buffer=buf; src.connect(vol); src.start(0,at); };
  const hush=()=>{ if(!src) return; vol.gain.setTargetAtTime(0,c.currentTime,.06); src.stop(c.currentTime+.4); src=null; };
  return {
    init(){ if(!AC) return; if(!c){ c=new AC(); out=chain(c); c.onstatechange=join; } if(c.state!=='running') c.resume().then(join,()=>{}); },
    async prepare(seconds){ const O=window.OfflineAudioContext||window.webkitOfflineAudioContext; if(!O) return; const x=new O(2,Math.ceil(44100*(seconds+1.5)),44100); FX.score(x,chain(x),0); buf=await x.startRendering(); join(); },
    film(){ began=performance.now(); join(); },
    stop(){ began=null; hush(); },
    set(v){ on=v; v?join():hush(); },
    boing(){ ok()&&FX.v.boing(c,out,now()); },
    tap(){ ok()&&FX.m.tap(c,out,now(),.2); }, thock(){ ok()&&FX.m.thock(c,out,now(),.3); }, done(){ ok()&&[293.66,369.99,440].forEach((f,i)=>FX.m.note(c,out,now()+i*.07,f,.15,1.2)); } };
})();
/* The first-open intro (owner, 2026-12-21: "very unique and playful"): the screen fades to black, a sheet of paper hops
   through what OfficeKit does (ui/intro/film.js), and it opens into the window, at this Mac's real Home. The setup card
   then sits over it. The app plays the film in a window of its own over the whole Mac screen (#film,
   src-tauri/src/intro_film.rs) and shows the card in its main window (#card); where that window can't open, and in the
   prototype, one page does both. The tools' drawings, the film and the sound (sound.js) are bundled ahead of this file by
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

/* The window's theme and its place on this page: the card and the film match them. */
const root=document.documentElement, up=host.alone?null:window.parent.document, theme=()=>{ root.dataset.theme=(up?up.documentElement.dataset.theme:host.theme())||'light'; };
theme(); if(up) new MutationObserver(theme).observe(up.documentElement,{attributes:true,attributeFilter:['data-theme']});
let F; // where the OfficeKit window is on this page
const place=()=>{ F=host.frame?host.frame():{x:0,y:0,w:innerWidth,h:innerHeight}; for(const [k,v] of Object.entries({x:F.x,y:F.y,w:F.w,h:F.h})) root.style.setProperty('--win-'+k,v+'px'); };
place();

/* ── The film ── */
const bar=$('.filmbar'), film=$('#film'), show=makeFilm($('canvas',film),{frame:()=>F,dark:()=>root.dataset.theme==='dark',hop:()=>S.boing()});
let landed=false;
const still=ms=>new Promise(r=>setTimeout(r,ms));
async function play(){
  // The blackout: everything on the page's screen fades to black, a beat, then the sheet drops in.
  if(host.begin) await host.begin(); if(landed) return;
  film.style.opacity=''; film.animate([{opacity:0},{opacity:1}],{duration:700,easing:'ease-in-out'}); await still(700); host.alone?host.covered():host.home(); await still(250); if(landed) return;
  if(reduce){ await show.art(); if(landed) return; show.draw(show.STILL); setTimeout(land,2400); return; } // Reduce motion: the tools, held, then the card
  S.film(); setTimeout(()=>{ film.style.background='none'; },show.OPEN*1000-300); // the last sheet opens onto the real Home: from here the film draws its own black
  show.play(land);
}
function land(early){
  if(landed) return; landed=true; if(early===true){ show.stop(); S.stop(); }
  if(!host.alone) host.home();
  bar.hidden=true;
  film.animate([{opacity:getComputedStyle(film).opacity},{opacity:0}],{duration:early===true||reduce?300:120,easing:'ease-in-out',fill:'forwards'}).finished.then(()=>{ film.hidden=true; if(host.end) host.end(); });
  if(!host.alone) card(150);
}
function card(wait){
  setTimeout(()=>{ const s=$('#card'), v=$('#veil'); v.classList.add('on'); s.classList.add('on'); step(1); v.animate([{opacity:0},{opacity:1}],{duration:300});
    s.animate(reduce?[{opacity:0},{opacity:1}]:[{opacity:0,transform:'translate(-50%,-48%) scale(.98)'},{opacity:1,transform:'translate(-50%,-50%)'}],{duration:420,easing:E}); },wait);
}
$('#skipi').onclick=e=>{ e.preventDefault(); land(true); };
$('#snd').onclick=()=>{ const v=$('#snd').getAttribute('aria-pressed')!=='true'; $('#snd').setAttribute('aria-pressed',v); S.set(v); };
addEventListener('resize',place);

/* ── The setup card, over the real Home ── */
const next=$('#next'), em=$('#em'), lk=$('#lk'), msg=$('#amsg');
let n=0, unlocked=false, busy=false;
function drawPicks(){ $('#picks').replaceChildren(...host.picks().map(p=>{ const l=document.createElement('label'), i=document.createElement('input'), s=document.createElement('span'); i.type='checkbox'; i.value=p.id; i.checked=p.on; s.textContent=p.groups.join(', '); i.setAttribute('aria-label',p.label); l.append(i,p.label,s); return l; })); }
$('#picks').onchange=()=>{ host.pick($$('#picks input').filter(x=>x.checked).map(x=>x.value)); S.tap(); };
function step(k){ n=k; if(k===1) drawPicks(); $$('.okstep').forEach(s=>s.classList.toggle('on',+s.dataset.s===k)); next.textContent=['','Continue','Unlock','Start using OfficeKit'][k]; $('#skip').textContent=k===2?'Use the free tools for now':'Skip'; if(k===2) $('#alt').hidden=!!state().noBuy;
  (k===2?em:next).focus(); if(!reduce&&k>1) $(`.okstep[data-s="${k}"]`).animate([{opacity:0,transform:'translateX(14px)'},{opacity:1,transform:'none'}],{duration:300,easing:E}); }
// A Mac that is already activated (or has no licence lock) has nothing to unlock.
next.onclick=()=>{ if(busy) return; if(n===1) return step(state().unlocked?3:2); if(n===2) return unlocked?step(3):unlock(); end(); };
$('#skip').onclick=e=>{ e.preventDefault(); if(busy) return; n===2?step(3):end(); };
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
  em.value=lk.value=''; unlocked=true; next.textContent='Continue'; next.focus(); S.done();
  // The slot counts license_activate returned, when it returned them.
  const {used,allowed}=a; say(Number.isInteger(used)&&Number.isInteger(allowed)&&used>0&&allowed>=used?`Unlocked. This Mac is ${used} of ${allowed} on your license.`:'Unlocked.','ok');
  $('#alt').hidden=true; $('#skip').style.visibility='hidden';
}
function end(){
  if(busy) return; busy=true; em.value=lk.value=''; if(n===3) S.done();
  const s=$('#card'); $('#veil').animate([{opacity:1},{opacity:0}],{duration:260,fill:'forwards'});
  s.animate(reduce?[{opacity:1},{opacity:0}]:[{opacity:1,transform:'translate(-50%,-50%)'},{opacity:0,transform:'translate(-50%,-50%) scale(.98)'}],{duration:220,easing:'ease-in',fill:'forwards'});
  setTimeout(()=>host.done(),280);
}

/* The app window may play sound at once; a browser waits for the first click or key, which starts it too. */
const wake=()=>S.init();
addEventListener('pointerdown',wake,true);
addEventListener('keydown',e=>{ wake();
  if(e.key==='Escape'&&!landed){ e.preventDefault(); return land(true); }
  if(n===3&&e.ctrlKey&&e.altKey&&e.code==='Space'){ e.preventDefault(); $('#bigkeys').classList.add('down'); setTimeout(()=>$('#bigkeys').classList.remove('down'),180); S.thock(); $('#keyline').textContent='That’s the one. It works from any app.'; } },true);
wake();
if(location.hash==='#card'){ landed=true; film.hidden=true; host.home(); document.fonts.ready.then(()=>card(0)); return; }
if(!reduce) await Promise.race([S.prepare(show.END).catch(()=>{}),still(700)]);
play();
});
