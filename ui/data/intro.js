// The first-open intro (Phase J): whether it plays, and what its picks mean. The intro plays once on this Mac (the
// "seen" flag is kept in local storage, beside 1.0.190's other first-run flags officekit.setup.done_v1 and
// officekit.tour.*), never under automation unless the address asks for it (?intro=auto, as setup's ?setup=auto).
// "What do you work with most?" puts the picked groups' categories first in the sidebar's Tools list.
(() => {
  const SEEN = 'officekit.intro.seen_v1';
  const PICKS = 'officekit.intro.picks_v1';
  // The mock's six picks → the catalogue's display groups (ui/proto/core.js CAT_ICON, CAT_GROUP).
  const GROUPS = {
    pdf: ['PDF & Documents'],
    img: ['Images'],
    voice: ['Audio & video'],
    files: ['File Utilities', 'Storage & Cleanup'],
    privacy: ['Privacy & Security'],
    num: ['Calculators', 'Finance & Documents', 'Unit Converters'],
  };

  function shouldPlay({ seen, webdriver, search }) {
    if (new URLSearchParams(search || '').get('intro') === 'auto') return true;
    return !webdriver && seen !== 'true';
  }

  // Only known picks, each once, in the mock's order; anything else is dropped.
  function validPicks(value) {
    const list = Array.isArray(value) ? value : [];
    return Object.keys(GROUPS).filter(id => list.includes(id));
  }
  function readPicks(stored) {
    try { return validPicks(JSON.parse(stored || '[]')); } catch (_) { return []; }
  }

  // The sidebar's category buttons with the picked groups' categories first, in pick order; the rest keep their order.
  function orderCategories(categories, picks) {
    const first = validPicks(picks).flatMap(id => GROUPS[id]).filter(c => categories.includes(c));
    return [...new Set(first), ...categories.filter(c => !first.includes(c))];
  }

  window.OfficeKitIntroData = Object.freeze({ SEEN, PICKS, GROUPS, shouldPlay, validPicks, readPicks, orderCategories });
})();
