// The first-open intro (Phase J): whether it plays. The intro plays once on this Mac (the
// "seen" flag is kept in local storage, beside 1.0.190's other first-run flags officekit.setup.done_v1 and
// officekit.tour.*), never under automation unless the address asks for it (?intro=auto, as setup's ?setup=auto).
(() => {
  const SEEN = 'officekit.intro.seen_v1';

  function shouldPlay({ seen, webdriver, search }) {
    if (new URLSearchParams(search || '').get('intro') === 'auto') return true;
    return !webdriver && seen !== 'true';
  }

  // The window is inert while the intro's page is over it, so the page has limits, the shell's own for the film's
  // window (src-tauri/src/intro_film.rs READY_WITHIN, FILM_WITHIN; tests/app-intro-guard.test.mjs keeps them equal):
  // how long the page may take to say it is ready, and from then how long until its welcome page is at rest. The
  // shell answers intro_film_open within both together; the window waits that long and a little more.
  const READY_WITHIN_MS = 6000;
  const FILM_WITHIN_MS = 20000;
  const SHELL_SLACK_MS = 2000;
  const SHELL_WITHIN_MS = READY_WITHIN_MS + FILM_WITHIN_MS + SHELL_SLACK_MS;

  window.OfficeKitIntroData = Object.freeze({ SEEN, shouldPlay, READY_WITHIN_MS, FILM_WITHIN_MS, SHELL_SLACK_MS, SHELL_WITHIN_MS });
})();
