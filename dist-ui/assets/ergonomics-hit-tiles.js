// The reminder window's full-screen click areas, as rectangles the native check accepts (ergonomics.rs MAX_HIT_SIDE).
// The whole viewport is covered, in tiles no wider or taller than SIDE, so a large display is not cut short.
(function (global) {
  'use strict';
  const SIDE = 2000;
  function fullScreen(width, height) {
    const rects = [];
    for (let y = 0; y < height; y += SIDE) {
      for (let x = 0; x < width; x += SIDE) {
        rects.push({ x, y, width: Math.min(SIDE, width - x), height: Math.min(SIDE, height - y) });
      }
    }
    return rects;
  }
  global.OfficeKitHitTiles = Object.freeze({ side: SIDE, fullScreen });
})(typeof globalThis !== 'undefined' ? globalThis : window);
