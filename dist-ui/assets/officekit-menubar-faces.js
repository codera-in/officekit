// How each menu-bar item looks (Settings › Menu bar). The saved looks are checked here and added to the drawers the
// 1.0.190 builder makes, so the native item, its drawer and the Settings preview all show the same reading.
(() => {
  // The window's item → the shell's switch (menu_stats.rs) and its Quick controls name.
  const SHELL = { cpu: ['cpu', 'menuCpu'], gpu: ['gpu', 'menuGpu'], sensors: ['temperature', 'menuTemperature'], ram: ['ram', 'menuRam'],
    ssd: ['storage', 'menuStorage'], net: ['network', 'menuNetwork'], battery: ['battery', 'menuBattery'], bluetooth: ['bluetooth', 'menuBluetooth'] };
  const SHORT = { cpu: 'CPU', gpu: 'GPU', sensors: 'TEMP', ram: 'RAM', ssd: 'SSD', net: 'NET', battery: 'BAT', bluetooth: 'BT' };
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

  // `styles` is the prototype's list of styles per item; the first one is that item's default.
  function clean(raw, styles) {
    const saved = obj(raw), looks = obj(saved.w), ids = Object.keys(styles);
    const order = [...new Set(Array.isArray(saved.order) ? saved.order.filter(id => ids.includes(id)) : [])];
    return {
      order: [...order, ...ids.filter(id => !order.includes(id))],
      w: Object.fromEntries(ids.map(id => {
        const w = obj(looks[id]);
        return [id, { style: styles[id].includes(w.style) ? w.style : styles[id][0], label: w.label !== false, icon: w.icon === true, color: ['mono', 'accent', 'load'].includes(w.color) ? w.color : styles[id][0] === 'pal' ? 'load' : 'mono' }];
      })),
    };
  }

  // "1.2M" → KB a second.
  const kilobytes = t => { const m = /^([\d.]+)([BKMGT])$/.exec(t); return m ? Number(m[1]) * 1024 ** ('BKMGT'.indexOf(m[2]) - 1) : 0; };
  // The reading out of a drawer's own menu-bar text ("CPU 37%").
  function read(drawer) {
    const text = drawer.bar.replace(/^(CPU|GPU|RAM|SSD|BT|Battery) /, '');
    // The internet does not answer (assets/officekit-workspace.js officekitRefreshNetworkReach): the item says so
    // instead of a speed (approved mock network-offline-face, 2027-01-02).
    if (drawer.id === 'net' && ['no_internet', 'no_network'].includes(drawer.offline)) return { text: 'Offline', value: 0, lines: ['Offline'], offline: true };
    if (drawer.id === 'net') {
      const rates = text.replace(/[↑↓]/g, '').split(' ');
      return { text, value: Math.min(100, Math.round(rates.reduce((sum, r) => sum + kilobytes(r), 0) / 24)), lines: rates.map((r, i) => `${'↑↓'[i]} ${r}${r === '—' ? '' : '/s'}`) };
    }
    const reading = /[%°]$/.test(text);
    // A Bluetooth item with no battery reading has no level at all: null, not an empty battery.
    if (drawer.id === 'bluetooth' && !reading) return { text, value: null };
    return { text, value: reading ? parseFloat(text) || 0 : 0 };
  }

  // ── The faces ── each item is its own small thing with a face: the outline fills with the reading, the face and the
  // color say how busy it is. The menu bar draws this same picture (DrawerFace in macos-drawers.swift), so it is drawn once.
  const OWN = { cpu: '#4f8cff', gpu: '#a277ff', ram: '#22b8a6', ssd: '#30b854', net: '#3f8cff', sensors: '#22b8a6', bluetooth: '#4f8cff' };
  const AMBER = '#f5a524', RED = '#ff453a', UP = '#ff9f43', GRAY = '#8e8e93', ACCENT = '#6d66f0';
  // From here the item is busy, and from here it is at its limit. Memory and disks are used fairly full by design;
  // a disk is red with less than a tenth free, as on the Storage page.
  const BUSY = { cpu: [60, 85], gpu: [60, 85], ram: [75, 90], ssd: [85, 90], sensors: [70, 90] };
  const rates = r => (r.lines || []).map(l => kilobytes(l.replace(/^[↑↓] |\/s$/g, '')));

  function mood(id, r) {
    if (id === 'net' && r.offline === true) return 'off';
    if (!r.text || r.text === '—' || (id === 'net' && !(Math.max(0, ...rates(r)) >= 1))) return 'sleep';
    if (id === 'net') return 'calm';
    // No reading is neutral and grey, never the depleted red face.
    if (id === 'bluetooth') return r.value === null ? 'sleep' : r.value <= 10 ? 'max' : r.value <= 35 ? 'low' : 'calm';
    const [busy, limit] = BUSY[id];
    return r.value >= limit ? 'max' : r.value >= busy ? (id === 'ssd' ? 'low' : 'busy') : 'calm';
  }

  let faces = 0;
  function face(id, r, color) {
    if (!OWN[id]) return '';
    const m = mood(id, r), mono = color === 'mono', v = Math.min(100, Math.max(0, r.value || 0)), clipId = `mf${faces = (faces + 1) % 100000}`;
    const [up = 0, down = 0] = id === 'net' ? rates(r) : [], sending = up > down;
    const own = m === 'max' || m === 'off' ? RED : m === 'busy' || m === 'low' ? AMBER : m === 'sleep' ? GRAY : color === 'accent' ? ACCENT : id === 'net' && sending ? UP : OWN[id];
    const paint = c => (mono ? 'currentColor' : c), c = paint(own), full = mono ? .32 : m === 'sleep' ? .35 : m === 'off' ? .55 : .75;
    const line = (d, w = 1.3, o = 1, s = 'currentColor') => `<path d="${d}" fill="none" stroke="${s}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" opacity="${o}"/>`;
    const eyes = (x, y, g) => `<g class="bd-eye" fill="currentColor"><circle cx="${x - g}" cy="${y}" r="1.1"/><circle cx="${x + g}" cy="${y}" r="1.1"/></g>`;
    const at = (x, y, g = 3.2) => ({
      calm: () => eyes(x, y, g) + line(`M${x - 1.7} ${y + 2.3}q1.7 1.7 3.4 0`),
      busy: () => line(`M${x - g - 1.2} ${y - 1.6}l2.2 .7M${x + g + 1.2} ${y - 1.6}l-2.2 .7`, 1) + eyes(x, y + .4, g) + line(`M${x - 1.5} ${y + 3.2}h3`),
      low: () => eyes(x, y, g) + line(`M${x - 1.5} ${y + 3.6}q1.5-1.3 3 0`),
      sleep: () => line(`M${x - g - 1.2} ${y}q1.2 1.1 2.4 0M${x + g - 1.2} ${y}q1.2 1.1 2.4 0`) + line(`M${x - .6} ${y + 3}h1.2`),
      max: () => line(`M${x - g - 1} ${y - 1}l2 2m0-2-2 2M${x + g - 1} ${y - 1}l2 2m0-2-2 2`, 1.2) + line(`M${x - 1.6} ${y + 3.8}q1.6-1.5 3.2 0`),
      // Worried: brows raised in the middle, a wobbly mouth.
      off: () => line(`M${x - g - 1.3} ${y - 1.4}l2.2-1M${x + g + 1.3} ${y - 1.4}l-2.2-1`, 1) + eyes(x, y + .2, g) + line(`M${x - 2} ${y + 3.6}q.7-.9 1.4-.2t1.3 0t1.3-.2`, 1.1),
    })[m]();
    // The body: an outline, filled as far as the reading goes.
    const body = (shape, x, y, w, h) => `<clipPath id="${clipId}">${shape}/></clipPath><g clip-path="url(#${clipId})"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}" opacity="${full}"/></g>${shape} fill="none" stroke="currentColor" stroke-width="1.2" opacity=".8"/>`;
    const rise = (x, bottom, w, h) => { const t = Math.round(h * v) / 100; return [x, Math.round((bottom - t) * 100) / 100, w, t]; };
    const drop = (x, y) => (m === 'max' ? `<path d="M${x} ${y}q2 2.6 0 3.6-2-1 0-3.6" fill="${paint('#5ab0ff')}"/>` : '');
    const [w, art] = {
      cpu: () => [26, body('<rect x="4" y="1.5" width="17" height="13" rx="3"', ...rise(4, 14.5, 17, 13)) + line('M1.4 4.8H4M1.4 8H4M1.4 11.2H4M21 4.8h2.6M21 8h2.6M21 11.2h2.6', 1.2, .8) + at(12.5, 6.8) + drop(24.5, 0)],
      gpu: () => [25, body('<rect x="1" y="1" width="23" height="11.5" rx="2.6"', ...rise(1, 12.5, 23, 11.5)) + line('M8 15.2h9M12.5 12.5v2.5', 1.3, .8) + at(12.5, 5.4)],
      ram: () => [28, body('<path d="M3 1.5h22a2 2 0 0 1 2 2v7.5H1V3.5a2 2 0 0 1 2-2z"', 1, 1, .26 * v, 11) + line('M4 11.5v3M8 11.5v3M12 11.5v3M16 11.5v3M20 11.5v3M24 11.5v3', 1.4, .8) + at(14, 5)],
      ssd: () => [24, body('<rect x="1" y="1.5" width="22" height="13" rx="3"', 1, 1, .22 * v, 14) + at(11, 6.4) + `<circle cx="19.8" cy="11.6" r="1.1" fill="${c}"/>` + line('M19.8 4v3.6', 1.1, .5)],
      net: () => [31, body('<rect x="1" y="4.5" width="22" height="10.5" rx="3"', 1, 4, 22, 11) + line('M5 4.5 3 .9M19 4.5l2-3.6', 1.2, .8) + at(12, 8.4)
        + (m === 'sleep' ? line('M26.3 4.5h3.4l-3.4 4h3.4', 1.3, .7) : m === 'off' ? `<g class="mf-off">${line('M28 4.2v5.6', 1.9, 1, c)}<circle cx="28" cy="12.6" r="1.15" fill="${c}"/></g>` : `<g class="${sending ? 'mf-up' : 'mf-dn'}">${line(sending ? 'M28 13V5m-2.4 2.6L28 5l2.4 2.6' : 'M28 5v8m-2.4-2.6L28 13l2.4-2.6', 1.7, 1, c)}</g>`)],
      sensors: () => [31, body('<path d="M8 1a7 7 0 0 1 6.3 4H27a3 3 0 0 1 0 6H14.3A7 7 0 1 1 8 1z"', 0, 0, 14 + .16 * v, 16) + at(8, 6.8, 2.7) + drop(17, 0)],
      bluetooth: () => [24, body('<rect x="4" y="4" width="16" height="11" rx="5"', ...rise(4, 15, 16, 11)) + line('M3 8.5V7a9 6 0 0 1 18 0v1.5', 1.3, .8) + '<rect x="1" y="7.5" width="3.2" height="5.5" rx="1.4" fill="currentColor"/><rect x="19.8" y="7.5" width="3.2" height="5.5" rx="1.4" fill="currentColor"/>' + at(12, 8.6, 2.6)],
    }[id]();
    return `<svg class="mface" xmlns="http://www.w3.org/2000/svg" width="${w}" height="16" viewBox="0 0 ${w} 16" aria-hidden="true">${art}</svg>`;
  }
  // What stands beside a face: Network has one arrow, so one speed, the faster one.
  const beside = (id, r) => { if (id !== 'net' || r.offline) return r.text; const [up, down] = rates(r); return r.lines[up > down ? 0 : 1].slice(2).replace('/s', ''); };

  function look(drawers, saved) {
    const place = id => { const at = saved.order.indexOf(id); return at < 0 ? saved.order.length : at; };
    return drawers.map(d => {
      const w = saved.w[d.id];
      if (!w) return d;
      const r = read(d), faced = w.style === 'pal' || w.style === 'batt', plainText = w.style === 'text';
      const label = faced || (plainText && ['net', 'sensors'].includes(d.id)) ? null : plainText && d.id === 'battery' ? 'Battery' : SHORT[d.id], own = face(d.id, r, 'load');
      return { ...d, ...(own ? { face: own } : {}), look: { style: w.style, ...(w.label && label ? { label } : {}), icon: w.icon && !faced, color: w.color, ...(d.mood ? { mood: d.mood } : {}), ...r,
        ...(w.style === 'pal' ? { face: face(d.id, r, w.color), text: beside(d.id, r) } : {}) } };
    }).sort((a, b) => place(a.id) - place(b.id));
  }

  const fromShell = stats => Object.fromEntries(Object.entries(SHELL).map(([id, [key]]) => [id, obj(stats)[key] === true]));
  // [item, Quick controls name, on] for every switch that differs from what the shell last said (fromShell).
  const changes = (on, shell) => Object.keys(SHELL).filter(id => id in on && !!on[id] !== shell[id]).map(id => [id, SHELL[id][1], !!on[id]]);

  window.OfficeKitMenuBar = { clean, read, mood, face, beside, look, fromShell, changes };
})();

(() => {
const MOOD_T={battery:'On battery',charging:'Charging',fast:'Fast charging',slow:'Charging slowly',holding:'Not charging',full:'Fully charged',low:'Low',empty:'Almost empty'};
const MOOD_C={charging:'var(--mbw-green)',fast:'var(--mbw-blue)',slow:'var(--mbw-amber)',holding:'var(--mbw-violet)',full:'var(--mbw-green)',low:'var(--mbw-amber)',empty:'var(--mbw-red)'};
function mbBuddy(level,mood,tone){
  const m=MOOD_T[mood]?mood:'battery', c=MOOD_C[m]||tone||'currentColor', line=d=>`<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`;
  const eyes={holding:line('M7.6 7.3q1.4 1.3 2.8 0M15.6 7.3q1.4 1.3 2.8 0'),full:line('M7.6 7.7q1.4-1.9 2.8 0M15.6 7.7q1.4-1.9 2.8 0'),empty:line('M8 6l2 2m0-2-2 2M16 6l2 2m0-2-2 2')}[m]
    ||`<g class="bd-eye" fill="currentColor"><circle cx="9" cy="7" r="${m==='fast'?1.5:1.15}"/><circle cx="17" cy="7" r="${m==='fast'?1.5:1.15}"/></g>`;
  const mouth=m==='fast'?'<ellipse cx="13" cy="10" rx="1.7" ry="1.5" fill="currentColor"/>':line({holding:'M12.3 10.3h1.4',slow:'M11.4 10.3h3.2',low:'M11.2 11q1.8-1.6 3.6 0',empty:'M11.2 11q1.8-1.6 3.6 0'}[m]||'M10.9 9.5q2.1 2.1 4.2 0');
  const bolt=(x,y,s)=>`<path class="bd-bolt" d="M${x+3.4*s} ${y}l${-3.4*s} ${5*s}h${2.3*s}l${-.7*s} ${4*s}l${3.6*s} ${-5.2*s}h${-2.3*s}z" fill="${c}"/>`;
  const right={charging:bolt(26.3,3.5,1),slow:bolt(26.3,3.5,1),fast:bolt(25.9,3.5,1)+bolt(30.3,3.5,1),
    holding:`<path class="bd-z" d="M27 4.5h3.4l-3.4 4h3.4" fill="none" stroke="${c}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`,
    full:`<path class="bd-bolt" d="M29 3.5l1.1 3.1 3.1 1.1-3.1 1.1L29 11.9l-1.1-3.1-3.1-1.1 3.1-1.1z" fill="${c}"/>`}[m]
    ||'<rect x="26.3" y="5.8" width="1.7" height="4.4" rx=".85" fill="currentColor" opacity=".6"/>';
  return `<svg class="buddy bd-${m}" viewBox="0 0 35 16" role="img" aria-label="${MOOD_T[m]}"><rect x="2.6" y="3.1" width="${Math.max(1.5,20.8*Math.min(100,Math.max(0,level||0))/100).toFixed(1)}" height="9.8" rx="2.4" fill="${c}" opacity="${m==='battery'&&!tone?.32:.72}"/><rect x="1" y="1.5" width="24" height="13" rx="3.9" fill="none" stroke="currentColor" stroke-width="1.2" opacity=".75"/>${eyes}${mouth}${right}</svg>`;
}
window.OfficeKitMenuBar = { ...window.OfficeKitMenuBar, icon: id => id === 'battery' ? mbBuddy(70, 'battery', '#30b854') : window.OfficeKitMenuBar.face(id, { text: '45%', value: 45, lines: ['↑ 0B/s', '↓ 2M/s'] }, 'load') };
})();
