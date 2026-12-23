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
export const view = (x, y, w, h) => { const f = (a, b) => `${(x + w * a).toFixed(1)} ${(y + h * b).toFixed(1)}`;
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

export const PICS = {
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
