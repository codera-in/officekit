// Native glass behind the whole main window (approved 2026-12-11; mocks main-window-glass*.html).
// The shell draws the macOS material behind the window, in the page's own Light/Dark theme, and answers the Glass
// level. <html data-window-glass> is then "clear" or "tinted" and the CSS lets the window background and the top bar
// show the glass while cards, editors and dialogs stay solid. "solid" or "none" (another platform, the call failed)
// keep today's opaque page.
(function () {
  'use strict';

  const LEVELS = new Set(['clear', 'tinted', 'solid']);

  /** Only a known level changes the page; anything else keeps today's opaque look. */
  function levelFrom(answer) {
    return typeof answer === 'string' && LEVELS.has(answer) ? answer : 'none';
  }

  /** The page's resolved theme, which the native window follows. */
  function pageTheme(root) {
    return root.dataset.theme === 'dark' ? 'dark' : 'light';
  }

  function create({ root = document.documentElement, invoke } = {}) {
    let asked = null;
    let latest = 0;

    async function place(force = false) {
      if (typeof invoke !== 'function') {
        root.dataset.windowGlass = 'none';
        return 'none';
      }
      const theme = pageTheme(root);
      if (!force && theme === asked) return root.dataset.windowGlass || 'none';
      asked = theme;
      const call = ++latest;
      let level = 'none';
      try {
        level = levelFrom(await invoke('window_glass_place', { theme }));
      } catch {
        // No glass: the page keeps its opaque look.
      }
      // A theme switch while a call was out: the newer call decides.
      if (call === latest) root.dataset.windowGlass = level;
      return level;
    }

    return { place, refresh: () => place(true) };
  }

  function start() {
    const root = document.documentElement;
    const glass = create({ root, invoke: window.__TAURI__?.core?.invoke });
    // The shell calls this after the Glass setting changes.
    window.officekitNativeGlass = { refresh: glass.refresh };
    glass.place(true);
    new MutationObserver(() => glass.place()).observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    // Reduce Transparency can change while the app runs; the shell answers Solid then.
    window.matchMedia?.('(prefers-reduced-transparency: reduce)').addEventListener?.('change', glass.refresh);
    window.addEventListener('focus', glass.refresh);
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { levelFrom, pageTheme, create };
    return;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
