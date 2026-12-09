/*
 * Features this Mac's processor cannot run (approved 2026-12-09,
 * docs/ui-research/2026-12-09-approved-intel-mac-support.md). The list comes from `GET /api/release`
 * (`unavailable_features`) and is empty on Apple silicon. Pure helpers, exported for node tests.
 */
(function officekitPlatformFeatures(global) {
  'use strict';

  const NOTE = 'Needs Apple silicon';
  const IDENTIFIER = /^[a-z][a-z0-9_]{0,63}$/;
  const MAX_FEATURES = 20;
  const MAX_LABEL = 80;

  /**
   * Validate the release payload's list. Returns the clean list, or throws on anything malformed so a bad
   * answer is never half-applied.
   */
  function parseFeatures(value) {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_FEATURES) throw new Error('Invalid unavailable features.');
    const seen = new Set();
    return value.map(feature => {
      if (!feature || typeof feature !== 'object' || !IDENTIFIER.test(feature.id) || seen.has(feature.id)
        || typeof feature.label !== 'string' || !feature.label || feature.label.length > MAX_LABEL
        || !Array.isArray(feature.tool_ids) || feature.tool_ids.length > MAX_FEATURES
        || feature.tool_ids.some(id => typeof id !== 'string' || !IDENTIFIER.test(id))
        || new Set(feature.tool_ids).size !== feature.tool_ids.length) throw new Error('Invalid unavailable features.');
      seen.add(feature.id);
      return { id: feature.id, label: feature.label, tool_ids: [...feature.tool_ids] };
    });
  }

  /** The ids of the tools that cannot run on this Mac. */
  function toolIds(features) {
    return new Set(features.flatMap(feature => feature.tool_ids));
  }

  /** Whether a search record is marked unavailable by the backend. */
  function isUnavailable(tool) {
    return Boolean(tool && tool.unavailable === true);
  }

  const api = { NOTE, parseFeatures, toolIds, isUnavailable };
  global.OfficeKitPlatformFeatures = api;
}(typeof globalThis !== 'undefined' ? globalThis : this));
