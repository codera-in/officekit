// The real tool catalogue (GET /api/tools/search?q=, which already applies the release profile) in the prototype's
// tool shape {id, n, c, d, free}. Free and paid follow the old page's licence rule (legacy/index.html
// OFFICEKIT_FREE_TOOL_*), never a sample flag. Search-only tools are found by search but not browsed
// (old officekitBrowsableTools); also_in puts a tool in more than one category.
(() => {
  const FREE_TOOL_CATEGORIES = ['Calculators', 'Unit Converters', 'Developer & network'];
  const PAID_TOOL_IDS = ['clipboard_manager', 'global_launcher', 'network_diagnostics', 'network_dns', 'network_ping', 'network_interfaces'];
  const FREE_TOOL_IDS = ['qr_generator'];
  const TOOL_ID = /^[a-z0-9][a-z0-9._-]{0,119}$/;
  const text = v => (typeof v === 'string' && v.trim() ? v : null);

  const isFree = t => FREE_TOOL_IDS.includes(t.id) || (FREE_TOOL_CATEGORIES.includes(t.c) && !PAID_TOOL_IDS.includes(t.id));

  function toCatalogue(response) {
    if (!response || !Array.isArray(response.tools)) throw new Error('Invalid tool-search response');
    const all = response.tools.filter(r => r && typeof r.id === 'string' && TOOL_ID.test(r.id) && text(r.name) && text(r.category)).map(r => {
      const t = { id: r.id, n: r.name, c: r.category, d: typeof r.desc === 'string' ? r.desc : '' };
      t.free = isFree(t);
      t.also = Array.isArray(r.also_in) ? r.also_in.filter(text) : [];
      t.so = r.search_only === true;
      return t;
    });
    return { all, browse: all.filter(t => !t.so) };
  }

  // A selection manifest (GET /api/file-selections/{id}?limit=30) as the files the intake page lists.
  function toIntakeFiles(manifest) {
    const files = manifest && Array.isArray(manifest.files) ? manifest.files : [];
    if (!files.length || manifest.hasMore || files.length > 30) throw new Error('Choose at most 30 regular files in one batch.');
    const valid = files.filter(f => f && text(f.name) && Number.isFinite(f.size_bytes) && f.size_bytes >= 0)
      .map(f => ({ id: f.id, name: f.name, bytes: f.size_bytes, meta: '', on: true }));
    // None left: an unreadable selection, never an empty list the intake page and Replace sheet would read files[0] of.
    if (!valid.length) throw new Error('None of the selected files can be opened.');
    return valid;
  }

  window.OfficeKitCatalogue = Object.freeze({ toCatalogue, isFree, toIntakeFiles });
})();
