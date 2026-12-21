// The first-open intro (Phase J): whether it plays, and what its picks mean. The intro plays once on this Mac (the
// "seen" flag is kept in local storage, beside 1.0.190's other first-run flags officekit.setup.done_v1 and
// officekit.tour.*), never under automation unless the address asks for it (?intro=auto, as setup's ?setup=auto).
// "What do you work with most?" puts the picked groups' categories first in the sidebar's Tools list.
(() => {
  const SEEN = 'officekit.intro.seen_v1';
  const PICKS = 'officekit.intro.picks_v1';
  // The six picks; which sidebar groups each one brings first is PICKS in ui/proto/parity-settings.js.
  const KNOWN = ['pdf', 'img', 'voice', 'files', 'privacy', 'num'];

  function shouldPlay({ seen, webdriver, search }) {
    if (new URLSearchParams(search || '').get('intro') === 'auto') return true;
    return !webdriver && seen !== 'true';
  }

  // Only known picks, each once, in the mock's order; anything else is dropped.
  function validPicks(value) {
    const list = Array.isArray(value) ? value : [];
    return KNOWN.filter(id => list.includes(id));
  }
  function readPicks(stored) {
    try { return validPicks(JSON.parse(stored || '[]')); } catch (_) { return []; }
  }

  window.OfficeKitIntroData = Object.freeze({ SEEN, PICKS, shouldPlay, validPicks, readPicks });
})();
