// This Mac's readings from the local API, in the units the prototype's Start screen shows (M in ui/proto/core.js):
// memory in GiB as Activity Monitor counts it, disk in decimal GB as Finder does, network in KB/s. A reading that is
// missing, not finite or out of range is null, so the screen can hide it instead of showing a made-up number.
(() => {
  const GIB = 1024 ** 3, GB = 1000 ** 3;
  // The prototype's app colors, given by place in the list, so the rows on screen never share one.
  const PALETTE = ['oklch(62% .15 240)', 'oklch(52% .18 320)', 'oklch(58% .2 20)', 'oklch(60% .15 250)'];
  const colorAt = k => PALETTE[k % PALETTE.length];
  const num = (v, lo = 0, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null);
  const text = v => (typeof v === 'string' && v.trim() ? v : null);
  // A battery level from 0 to 100, or null when the device reports none.
  const level = v => (Number.isInteger(v) && v >= 0 && v <= 100 ? v : null);
  const round = (v, places) => (v == null ? null : Math.round(v * 10 ** places) / 10 ** places);
  const gib = v => round(num(v) == null ? null : v / GIB, 1);
  // The old System overview's rule (assets/officekit-system-overview.js, cpuTemperature): the mean of matching sensors.
  const meanTemp = (sensors, pattern) => {
    const hits = sensors.filter(s => s && typeof s.name === 'string' && pattern.test(s.name)).map(s => num(s.current_c, -20, 150)).filter(v => v != null);
    return hits.length ? Math.round(hits.reduce((a, b) => a + b, 0) / hits.length) : null;
  };

  function toReadings(metrics, info, processes, nativeSensors) {
    const m = metrics || {}, i = info || {}, mem = m.memory || {}, b = m.battery || {}, d = m.disk || {};
    const rate = v => (num(v) == null ? null : v / 1000);
    const diskTot = num(d.total_bytes, 1), diskUsed = num(d.used_bytes);
    const sensors = Array.isArray(nativeSensors) && nativeSensors.length ? nativeSensors : Array.isArray(m.sensors) ? m.sensors : [];
    const pressure = ['normal', 'warning', 'critical'].includes(m.memory_pressure) ? m.memory_pressure[0].toUpperCase() + m.memory_pressure.slice(1) : null;
    const apps = processes && Array.isArray(processes.applications) ? processes.applications : [];
    return {
      cpu: num(m.cpu_percent, 0, 100),
      cores: Array.isArray(m.cpu_cores_percent) ? m.cpu_cores_percent.filter(v => num(v, 0, 100) != null) : [],
      load: Array.isArray(m.load_average) && m.load_average.length === 3 && m.load_average.every(v => num(v) != null) ? m.load_average : [],
      memUsed: gib(mem.used_bytes), memTot: gib(mem.total_bytes), app: gib(mem.app_bytes), wired: gib(mem.wired_bytes), comp: gib(mem.compressed_bytes),
      pressure, swap: gib(m.swap && m.swap.used_bytes),
      down: rate(m.download_bytes_per_second), up: rate(m.upload_bytes_per_second),
      disk: diskTot != null && diskUsed != null && diskUsed <= diskTot ? { tot: round(diskTot / GB, 1), free: round((diskTot - diskUsed) / GB, 1) } : null,
      batt: round(num(b.percent, 0, 100), 0),
      battMin: round(num(b.time_remaining_seconds) == null ? null : b.time_remaining_seconds / 60, 0),
      battHealth: round(num(b.health_percent, 0, 100), 0),
      cycles: Number.isInteger(b.cycle_count) && b.cycle_count >= 0 ? b.cycle_count : null,
      onBattery: b.power_source === 'battery' ? true : b.power_source === 'ac' ? false : null,
      // While charging, macOS's time remaining is the time to full (the old window said "Time to full").
      charging: m.battery ? b.state === 'charging' : null,
      battMood: text(b.mood),
      battDetail: { design: num(b.designed_capacity_mah, 1), max: num(b.full_charge_capacity_mah, 1), temp: num(b.temperature_c, -20, 150),
        watts: typeof b.power_w === 'number' ? num(Math.abs(b.power_w)) : null, volts: num(b.voltage_v), mA: num(b.current_a, -100, 100) == null ? null : Math.round(b.current_a * 1000) },
      temp: { cpu: meanTemp(sensors, /tdie|cpu/i), gpu: meanTemp(sensors, /gpu/i), ssd: meanTemp(sensors, /nand|ssd/i), batt: meanTemp(sensors, /batt/i) },
      gpu: num(m.gpu && m.gpu.utilization_percent, 0, 100),
      uptime: Number.isInteger(m.uptime_seconds) && m.uptime_seconds >= 0 ? m.uptime_seconds : null,
      // Every connected device: [name, battery or null when macOS reports none, [[part, percent]] for AirPods-style parts].
      bt: (Array.isArray(m.bluetooth) ? m.bluetooth : []).filter(x => x && text(x.name)).slice(0, 12).map(x => [x.name, level(x.percent),
        [['Left', x.left], ['Right', x.right], ['Case', x.case]].filter(([, v]) => level(v) != null).map(([label, v]) => [label, level(v)])]),
      procs: apps.filter(a => a && text(a.name) && Number.isInteger(a.pid) && num(a.memory_bytes) != null)
        .sort((x, y) => y.memory_bytes - x.memory_bytes).map((a, k) => [a.name, round(a.memory_bytes / GIB, 2), colorAt(k), a.pid, a.is_killable === true]),
      model: text(i.model_name),
      chip: text(m.cpu_topology && m.cpu_topology.model) || text(m.gpu && m.gpu.model),
      memGB: num(i.memory_total_gb, 0.001),
      os: text(i.os_version),
      volume: text(m.volume_label),
    };
  }

  // The split of a finished storage check (/api/storage-scans/latest), in decimal GB, grouped as the prototype's
  // bar is: System, Apps, Documents (with media), Other. Null until a check has finished.
  function toStorage(status) {
    const report = status && status.state === 'ready' && status.report;
    if (!report || !Array.isArray(report.categories) || !Array.isArray(report.candidates)) return null;
    const size = ids => round(report.categories.filter(c => c && ids.includes(c.id)).reduce((sum, c) => sum + (num(c.sizeBytes) || 0), 0) / GB, 1);
    return {
      sys: size(['system']), apps: size(['applications']), docs: size(['documents', 'media']), other: size(['developer', 'caches', 'other', 'unclassified']),
      freeable: round(report.candidates.filter(c => c && c.eligible).reduce((sum, c) => sum + (num(c.sizeBytes) || 0), 0) / GB, 1),
    };
  }
  // system_hardware_metrics, as the old window read it (officekit-workspace.js:418, :479).
  const THERMAL = { nominal: 'Normal', fair: 'Fair', serious: 'Serious', critical: 'Critical' };
  function toHardware(hardware) {
    const h = hardware || {};
    const fans = (Array.isArray(h.fans) ? h.fans : []).filter(f => f && text(f.name) && num(f.rpm) != null);
    return {
      thermal: THERMAL[h.thermal_state] || null,
      fans: !fans.length ? null : fans.every(f => f.rpm === 0) ? 'Off' : fans.map(f => `${f.name} ${Math.round(f.rpm).toLocaleString('en-US')} RPM`).join(' · '),
    };
  }

  // /api/system/processes?sort_by=energy: the order is the ranking; the API gives no energy number (owner ruling 2).
  function toEnergy(processes) {
    const apps = processes && Array.isArray(processes.applications) ? processes.applications : [];
    return apps.filter(a => a && text(a.name)).slice(0, 3).map((a, k) => [a.name, colorAt(k)]);
  }

  window.OfficeKitSystem = { toReadings, toStorage, toHardware, toEnergy };
})();
