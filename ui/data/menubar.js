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
        return [id, { style: styles[id].includes(w.style) ? w.style : styles[id][0], label: w.label !== false, icon: w.icon === true, color: ['mono', 'accent', 'load'].includes(w.color) ? w.color : 'mono' }];
      })),
    };
  }

  // "1.2M" → KB a second.
  const kilobytes = t => { const m = /^([\d.]+)([BKMGT])$/.exec(t); return m ? Number(m[1]) * 1024 ** ('BKMGT'.indexOf(m[2]) - 1) : 0; };
  // The reading out of a drawer's own menu-bar text ("CPU 37%").
  function read(drawer) {
    const text = drawer.bar.replace(/^(CPU|GPU|RAM|SSD|BT|Battery) /, '');
    if (drawer.id === 'net') {
      const rates = text.replace(/[↑↓]/g, '').split(' ');
      return { text, value: Math.min(100, Math.round(rates.reduce((sum, r) => sum + kilobytes(r), 0) / 24)), lines: rates.map((r, i) => `${'↑↓'[i]} ${r}${r === '—' ? '' : '/s'}`) };
    }
    return { text, value: /[%°]$/.test(text) ? parseFloat(text) || 0 : 0 };
  }

  function look(drawers, saved) {
    const place = id => { const at = saved.order.indexOf(id); return at < 0 ? saved.order.length : at; };
    return drawers.map(d => {
      const w = saved.w[d.id];
      if (!w) return d;
      const plainText = w.style === 'text', label = plainText && ['net', 'sensors'].includes(d.id) ? null : plainText && d.id === 'battery' ? 'Battery' : SHORT[d.id];
      return { ...d, look: { style: w.style, ...(w.label && label ? { label } : {}), icon: w.icon, color: w.color, ...(d.mood ? { mood: d.mood } : {}), ...read(d) } };
    }).sort((a, b) => place(a.id) - place(b.id));
  }

  const fromShell = stats => Object.fromEntries(Object.entries(SHELL).map(([id, [key]]) => [id, obj(stats)[key] === true]));
  // [item, Quick controls name, on] for every switch that differs from what the shell last said (fromShell).
  const changes = (on, shell) => Object.keys(SHELL).filter(id => id in on && !!on[id] !== shell[id]).map(id => [id, SHELL[id][1], !!on[id]]);

  window.OfficeKitMenuBar = { clean, read, look, fromShell, changes };
})();
