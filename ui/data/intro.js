// The first-open intro (Phase J): whether it plays. The intro plays once on this Mac (the
// "seen" flag is kept in local storage, beside 1.0.190's other first-run flags officekit.setup.done_v1 and
// officekit.tour.*), never under automation unless the address asks for it (?intro=auto, as setup's ?setup=auto).
(() => {
  const SEEN = 'officekit.intro.seen_v1';

  function shouldPlay({ seen, webdriver, search }) {
    if (new URLSearchParams(search || '').get('intro') === 'auto') return true;
    return !webdriver && seen !== 'true';
  }

  window.OfficeKitIntroData = Object.freeze({ SEEN, shouldPlay });
})();
