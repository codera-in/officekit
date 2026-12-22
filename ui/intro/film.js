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
