import { view } from './pics.mjs';
// The sample pages Home, Files and the tool drawings show.
const L = (x, y, w, h = 3, o = .22) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1" fill="#1b1b24" opacity="${o}"/>`;
const lines = (y, n, w = 76) => Array.from({ length: n }, (_, i) => L(12, y + i * 7, i === n - 1 ? w * .6 : w - (i % 3) * 5)).join('');
const P = {
  cover: `<rect width="100" height="141" fill="#4f46e5"/><rect x="12" y="52" width="60" height="7" rx="1" fill="#fff"/><rect x="12" y="64" width="42" height="7" rx="1" fill="#fff"/><rect x="12" y="118" width="26" height="3" rx="1" fill="#fff" opacity=".6"/>`,
  chart: L(12, 14, 48, 6, .8) + lines(27, 3) + [22, 34, 28, 46, 58].map((h, i) => `<rect x="${14 + i * 15}" y="${112 - h}" width="10" height="${h}" fill="${i === 4 ? '#4f46e5' : '#c3c2d6'}"/>`).join('') + L(12, 113, 76, 1, .5) + L(12, 122, 40),
  text: L(12, 14, 40, 6, .8) + lines(28, 6) + lines(78, 7),
  table: L(12, 14, 44, 6, .8) + Array.from({ length: 11 }, (_, i) => L(12, 32 + i * 9, 30, 3, i ? .25 : .7) + L(56, 32 + i * 9, 12, 3, i ? .25 : .7) + L(76, 32 + i * 9, 12, 3, i ? .25 : .7) + L(12, 38 + i * 9, 76, .6, .18)).join(''),
  sign: L(12, 14, 52, 6, .8) + lines(28, 8) + `<path d="M14 112c6-14 10-14 9-3s6-8 9-8 1 8 5 7 5-5 12-4" fill="none" stroke="#1b1b24" stroke-width="1.6"/>` + L(12, 118, 44, .8, .5) + L(12, 123, 24)
};
P.photo = `<g transform="translate(7 7)">${view(0, 0, 86, 108)}</g>` + L(7, 124, 44, 4, .3);
P.photo2 = `<g transform="translate(93 7) scale(-1 1)">${view(0, 0, 86, 108)}</g>` + L(7, 124, 30, 4, .3);
P.sound = `<rect x="7" y="7" width="86" height="86" rx="2" fill="#4f46e5"/>` + [10, 22, 40, 26, 54, 34, 60, 30, 46, 18, 28, 12].map((h, i) => `<rect x="${15 + i * 6}" y="${50 - h / 2}" width="3" height="${h}" rx="1.5" fill="#fff"/>`).join('') + L(7, 104, 56, 5, .8) + L(7, 116, 38);
P.masked = L(12, 14, 44, 6, .8) + [32, 48, 64, 80, 96].map((y, i) => L(12, y, 22, 3) + `<rect x="40" y="${y - 3}" width="${[44, 30, 48, 26, 38][i]}" height="9" rx="2" fill="${i % 2 ? '#c3c2d6' : '#4f46e5'}"/>`).join('') + L(12, 114, 60);
P.code = L(12, 14, 30, 6, .8) + [[12, 30, 1], [20, 44], [20, 26, 1], [28, 40], [28, 32, 1], [20, 36], [12, 24, 1], [20, 48], [20, 30]].map(([x, w, a], i) => a ? `<rect x="${x}" y="${32 + i * 10}" width="${w}" height="4" rx="1" fill="#4f46e5"/>` : L(x, 32 + i * 10, w, 4)).join('');
export const page = k => `<svg class="pg" viewBox="0 0 100 141" aria-hidden="true"><rect width="100" height="141" fill="#fff"/>${P[k]}</svg>`;
// The everyday pictures on Home's tiles.
export const pic = {
  talk: `<span class="fig talk"><span class="wave">${[8, 15, 24, 13, 30, 19, 34, 22, 12, 27, 17, 9, 20, 11].map(h => `<i style="height:${h}px"></i>`).join('')}</span>“Let’s move the review to Thursday.”</span>`,
  shot: `<svg class="fig shot" viewBox="0 0 150 96" aria-hidden="true"><path d="M.5 96V8a7.500 7.500 0 0 1 7.500-7.500h134a7.500 7.500 0 0 1 7.500 7.500v88" class="w"/>${[8, 15, 22].map(x => `<circle cx="${x}" cy="9" r="2" class="d"/>`).join('')}${view(10, 18, 78, 50)}<path class="d" d="M10 76h52v4H10zM10 85h70v3H10zM98 20h30v4H98zM98 30h38v3H98zM98 37h24v3H98z"/><g class="hl"><rect x="34" y="32" width="46" height="28" rx="3" class="r"/><path class="r" d="M118 78 88 58m9-1-9 1 3 9"/></g></svg>`,
  sum: `<span class="fig big sum"><svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="23" class="rg"/><circle cx="30" cy="30" r="23" class="ra" pathLength="100" stroke-dasharray="18 100" transform="rotate(-90 30 30)"/></svg><span>18% of 2,450 is<b>441</b></span></span>`,
  text: `<span class="fig words"><s>ACME  ltd ,mumbai</s><b>Acme Ltd, Mumbai</b><s>rao&ARJUN@ex.com</s><b>arjun@ex.com</b></span>`,
  disk: `<span class="fig big"><b>298 GB</b>used of 512 GB<i class="meter"><i style="width:58%"></i></i></span>`,
  file: `<span class="fig stack">${page('table')}${page('chart')}${page('cover')}</span>`
};
