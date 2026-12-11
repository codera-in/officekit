// Native Liquid Glass behind a floating window's card (Quick Access, the Speech Coach workspace; approved 2026-12-11).
// The page marks its card with data-native-glass-card. This script tells the shell where the card is, and the shell
// draws the macOS glass behind it and answers the level to style for. <html data-native-glass> is then "clear",
// "tinted" or "solid", and the CSS makes the card see-through. With no answer (another platform, or the call fails)
// it is "none" and the card keeps its opaque look.
(function () {
  'use strict';

  const LEVELS = new Set(['clear', 'tinted', 'solid']);

  /** The card's box in CSS pixels from the window's top-left corner, rounded, and its corner radius. */
  function cardFrame(card, view = window) {
    const rect = card.getBoundingClientRect();
    const radius = Number.parseFloat(view.getComputedStyle(card).borderTopLeftRadius) || 0;
    return {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      radius: Math.round(radius),
    };
  }

  /** Only a known level turns the glass styling on; anything else keeps the opaque card. */
  function levelFrom(answer) {
    return typeof answer === 'string' && LEVELS.has(answer) ? answer : 'none';
  }

  function sameFrame(a, b) {
    return Boolean(a && b) && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.radius === b.radius;
  }

  /** The theme a glass page should use: the system's, because the native glass follows it. */
  function systemTheme(view = window) {
    return typeof view.matchMedia === 'function' && view.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function create({ root = document.documentElement, card, invoke, view = window } = {}) {
    let placed = null;
    let pending = null;
    // A page with data-native-glass-theme="system" (Quick Access, dark-only before glass) follows the system theme
    // while it has glass, and gets its own theme back without it.
    const followsSystem = root.getAttribute('data-native-glass-theme') === 'system';
    const ownTheme = root.dataset.theme;

    function applyTheme() {
      if (!followsSystem) return;
      const glass = LEVELS.has(root.dataset.nativeGlass);
      if (glass) root.dataset.theme = systemTheme(view);
      else if (ownTheme === undefined) delete root.dataset.theme;
      else root.dataset.theme = ownTheme;
    }

    function setLevel(level) {
      root.dataset.nativeGlass = level;
      applyTheme();
    }

    async function place(force = false) {
      if (!card || typeof invoke !== 'function') {
        setLevel('none');
        return 'none';
      }
      const frame = cardFrame(card, view);
      if (frame.width < 1 || frame.height < 1) return root.dataset.nativeGlass || 'none';
      if (!force && sameFrame(frame, placed)) return root.dataset.nativeGlass || 'none';
      placed = frame;
      let level = 'none';
      try {
        level = levelFrom(await invoke('glass_place', { frame }));
      } catch {
        // No glass: the card keeps its opaque look.
      }
      const changed = root.dataset.nativeGlass !== level;
      setLevel(level);
      // Glass styling can change the card's corner radius, which no resize reports: place it once more.
      if (changed && !sameFrame(cardFrame(card, view), placed)) return place();
      return level;
    }

    /** Coalesces bursts of resize notifications into one placement per frame. */
    function schedule() {
      if (pending) return;
      const run = () => {
        pending = null;
        place();
      };
      pending = typeof view.requestAnimationFrame === 'function' ? view.requestAnimationFrame(run) : setTimeout(run, 16);
    }

    return { place, schedule, applyTheme, refresh: () => place(true) };
  }

  function start() {
    const card = document.querySelector('[data-native-glass-card]');
    const invoke = window.__TAURI__?.core?.invoke;
    const glass = create({ card, invoke });
    // The shell calls this after the Glass setting changes.
    window.officekitNativeGlass = { refresh: glass.refresh };
    glass.place(true);
    if (card && typeof ResizeObserver === 'function') new ResizeObserver(glass.schedule).observe(card);
    window.addEventListener('resize', glass.schedule);
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', glass.applyTheme);
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { cardFrame, levelFrom, create };
    return;
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
