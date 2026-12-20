// Favourites, recent tools and saved results, kept on this Mac in localStorage['officekit.records.v1']. The store is
// moved unchanged from the old page (legacy/index.html, OFFICEKIT RECORD STORE), so a Mac that upgrades keeps what it
// had: same key, same validation, same merged-tool migration, same limits (50 recents, 2 MB).
(() => {
  /* OFFICEKIT RECORD STORE START */
  function createOfficeKitRecordStore(storage, idFactory, clock) {
      const KEY = 'officekit.records.v1';
      const SCHEMA_VERSION = 1;
      const RECENT_LIMIT = 50;
      const SNAPSHOT_LIMIT = 128_000;
      const MEETING_NOTES_SNAPSHOT_LIMIT = 300_000;
      const STORE_LIMIT = 2_000_000;
      const TOOL_ID = /^[a-z0-9][a-z0-9._-]{0,119}$/;
      const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      const SECRET_FIELD = /(?:password|passphrase|secret|token|jwt|credential|authorization|private.?key|api.?key|clipboard)/i;
      const emptyState = () => ({ version: SCHEMA_VERSION, favorites: [], recents: [], savedResults: [] });
      // Tools that were merged into another keep working in favourites and recents: the old ID reads as the new one (UI item 19).
      const MERGED_TOOL_IDS = Object.freeze({
          file_hash: 'file_inspector', file_type: 'file_inspector', file_info: 'file_inspector',
          file_age_finder: 'find_files', empty_file_finder: 'find_files', empty_folder_finder: 'find_files', symlink_inspector: 'find_files',
          file_compare: 'folder_compare', zip_create: 'archive_manager', zip_extract: 'archive_manager', archive_inspector: 'archive_manager',
          // Image tools (UI item 20).
          image_converter: 'image_batch', image_resize: 'image_batch', image_compress: 'image_batch', image_rotate_flip: 'image_batch', image_grayscale: 'image_batch',
          image_adjust: 'image_batch', image_border: 'image_batch', image_dpi: 'image_batch', image_exif_view: 'file_inspector', image_palette: 'file_inspector',
          image_collage: 'image_collage_sheet', image_contact_sheet: 'image_collage_sheet',
          // Developer tools (UI item 21): text and JSON compare join Compare; the utilities join one workbench.
          json_compare: 'folder_compare', text_diff: 'folder_compare',
          timestamp_converter: 'developer_utilities', uuid_generator: 'developer_utilities', text_metrics: 'developer_utilities', text_case: 'developer_utilities',
          devtools_format: 'developer_utilities', url_codec: 'developer_utilities', jwt_inspector: 'developer_utilities', crypto_hashes: 'developer_utilities',
          network_dns: 'network_diagnostics', network_ping: 'network_diagnostics', network_interfaces: 'network_diagnostics',
      });
      const mergedToolId = id => (Object.hasOwn(MERGED_TOOL_IDS, id) ? MERGED_TOOL_IDS[id] : id);
      function migrateToolIds(state) {
          const favorites = [...new Set(state.favorites.map(mergedToolId))];
          const seen = new Set();
          const recents = [];
          for (const recent of state.recents) {
              const toolId = mergedToolId(recent.toolId);
              if (seen.has(toolId)) continue;
              seen.add(toolId);
              recents.push(toolId === recent.toolId ? recent : { ...recent, toolId });
          }
          const unchanged = favorites.length === state.favorites.length && recents.length === state.recents.length
              && favorites.every((id, index) => id === state.favorites[index]) && recents.every((item, index) => item === state.recents[index]);
          return unchanged ? state : { ...state, favorites, recents };
      }

      function safeJsonValue(value, active = new Set(), count = { value: 0 }, depth = 0) {
          count.value += 1;
          if (count.value > 10_000 || depth > 32) throw new Error('Snapshot complexity limit exceeded');
          if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
          if (typeof value === 'number' && Number.isFinite(value)) return value;
          if (Array.isArray(value)) {
              if (active.has(value)) throw new Error('Circular snapshot');
              active.add(value);
              const copy = value.map(item => safeJsonValue(item, active, count, depth + 1));
              active.delete(value);
              return copy;
          }
          if (!value || typeof value !== 'object' || Object.prototype.toString.call(value) !== '[object Object]') {
              throw new Error('Snapshot contains unsupported data');
          }
          if (active.has(value)) throw new Error('Circular snapshot');
          active.add(value);
          const copy = {};
          for (const key of Object.keys(value)) {
              if (SECRET_FIELD.test(key)) throw new Error('Sensitive fields cannot be saved');
              if (key === '__proto__' || key === 'prototype' || key === 'constructor') throw new Error('Unsafe snapshot field');
              copy[key] = safeJsonValue(value[key], active, count, depth + 1);
          }
          active.delete(value);
          return copy;
      }

      function validTimestamp(value) {
          return typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
      }

      function validSnapshot(snapshot) {
          const keys = Object.keys(snapshot || {}).sort().join(',');
          const validShape = snapshot && typeof snapshot === 'object' && UUID.test(snapshot.id || '') &&
              TOOL_ID.test(snapshot.toolId || '') && typeof snapshot.title === 'string' &&
              snapshot.title.length > 0 && snapshot.title.length <= 120 &&
              validTimestamp(snapshot.savedAt) && Object.hasOwn(snapshot, 'inputs') &&
              Object.hasOwn(snapshot, 'result') &&
              (keys === 'id,inputs,result,savedAt,title,toolId' || keys === 'createdAt,id,inputs,result,savedAt,title,toolId' ||
                  keys === 'id,inputs,kind,result,savedAt,title,toolId' || keys === 'createdAt,id,inputs,kind,result,savedAt,title,toolId') &&
              (!Object.hasOwn(snapshot, 'createdAt') || validTimestamp(snapshot.createdAt));
          if (!validShape) return false;
          if (!Object.hasOwn(snapshot, 'kind')) return true;
          return snapshot.kind === 'meeting-notes' && snapshot.toolId === 'dictate_stt' &&
              snapshot.inputs && typeof snapshot.inputs === 'object' && !Array.isArray(snapshot.inputs) &&
              Object.keys(snapshot.inputs).length === 0 && snapshot.result && typeof snapshot.result === 'object' &&
              !Array.isArray(snapshot.result) && Object.keys(snapshot.result).length === 1 &&
              typeof snapshot.result.markdown === 'string' && snapshot.result.markdown.trim().length > 0 &&
              snapshot.result.markdown.length <= 262144;
      }

      function validateState(value) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) return 'corrupt';
          if (value.version !== SCHEMA_VERSION) return 'unsupported-version';
          if (!Array.isArray(value.favorites) || !Array.isArray(value.recents) || !Array.isArray(value.savedResults)) return 'corrupt';
          if (Object.keys(value).sort().join(',') !== 'favorites,recents,savedResults,version') return 'corrupt';
          if (value.recents.length > RECENT_LIMIT) return 'corrupt';
          const favorites = new Set();
          for (const id of value.favorites) {
              if (typeof id !== 'string' || !TOOL_ID.test(id) || favorites.has(id)) return 'corrupt';
              favorites.add(id);
          }
          const recentTools = new Set();
          const recentIds = new Set();
          for (const recent of value.recents) {
              if (!recent || !UUID.test(recent.id || '') || !TOOL_ID.test(recent.toolId || '') ||
                  !validTimestamp(recent.usedAt) || recentTools.has(recent.toolId) || recentIds.has(recent.id) ||
                  Object.keys(recent).sort().join(',') !== 'id,toolId,usedAt') return 'corrupt';
              recentTools.add(recent.toolId);
              recentIds.add(recent.id);
          }
          const savedIds = new Set();
          try {
              for (const snapshot of value.savedResults) {
                  if (!validSnapshot(snapshot) || savedIds.has(snapshot.id)) return 'corrupt';
                  safeJsonValue(snapshot.inputs);
                  safeJsonValue(snapshot.result);
                  if (JSON.stringify(snapshot).length > (snapshot.kind === 'meeting-notes' ? MEETING_NOTES_SNAPSHOT_LIMIT : SNAPSHOT_LIMIT)) return 'corrupt';
                  savedIds.add(snapshot.id);
              }
          } catch {
              return 'corrupt';
          }
          return null;
      }

      function read() {
          let raw;
          try { raw = storage.getItem(KEY); }
          catch { return { ok: false, code: 'storage-unavailable' }; }
          if (raw === null) return { ok: true, state: emptyState() };
          let state;
          try { state = JSON.parse(raw); }
          catch { return { ok: false, code: 'corrupt' }; }
          const error = validateState(state);
          if (error) return { ok: false, code: error };
          return { ok: true, state: migrateToolIds(state) };
      }

      function write(state) {
          const serialized = JSON.stringify(state);
          if (serialized.length > STORE_LIMIT) return { ok: false, code: 'storage-full' };
          try { storage.setItem(KEY, serialized); }
          catch { return { ok: false, code: 'storage-unavailable' }; }
          return { ok: true, state };
      }

      function failRead(result) { return result.ok ? null : { ok: false, code: result.code }; }

      // The sidebar's Favorites count listens for this.
      function announceFavorites() {
          if (typeof document !== 'undefined' && typeof CustomEvent === 'function') document.dispatchEvent(new CustomEvent('officekit:favorites-changed'));
      }

      function toggleFavorite(toolId) {
          if (typeof toolId !== 'string' || !TOOL_ID.test(toolId)) return { ok: false, code: 'invalid-tool-id' };
          toolId = mergedToolId(toolId);
          const loaded = read();
          const failure = failRead(loaded);
          if (failure) return failure;
          const favorites = loaded.state.favorites.includes(toolId)
              ? loaded.state.favorites.filter(id => id !== toolId)
              : [...loaded.state.favorites, toolId];
          const saved = write({ ...loaded.state, favorites });
          if (saved.ok) announceFavorites();
          return saved.ok ? { ok: true, favorites: saved.state.favorites } : saved;
      }

      // Saves a new favourites order. It must list exactly the tools already starred, each once.
      function reorderFavorites(order) {
          if (!Array.isArray(order) || order.some(id => typeof id !== 'string' || !TOOL_ID.test(id))) return { ok: false, code: 'invalid-tool-id' };
          const loaded = read();
          const failure = failRead(loaded);
          if (failure) return failure;
          const same = order.length === loaded.state.favorites.length && new Set(order).size === order.length
              && order.every(id => loaded.state.favorites.includes(id));
          if (!same) return { ok: false, code: 'invalid-order' };
          const saved = write({ ...loaded.state, favorites: [...order] });
          if (saved.ok) announceFavorites();
          return saved.ok ? { ok: true, favorites: saved.state.favorites } : saved;
      }

      // "Clear history" in Activity: forgets the recent tools (favourites and saved results stay).
      function clearRecents() {
          const loaded = read();
          const failure = failRead(loaded);
          if (failure) return failure;
          const written = write({ ...loaded.state, recents: [] });
          if (written.ok) shareRecentsWithLauncher([]);
          return written;
      }

      function recordRecent(toolId) {
          if (typeof toolId !== 'string' || !TOOL_ID.test(toolId)) return { ok: false, code: 'invalid-tool-id' };
          toolId = mergedToolId(toolId);
          const loaded = read();
          const failure = failRead(loaded);
          if (failure) return failure;
          let id;
          try { id = idFactory(); }
          catch { return { ok: false, code: 'id-unavailable' }; }
          if (!UUID.test(id || '')) return { ok: false, code: 'id-unavailable' };
          if (loaded.state.recents.some(item => item.id === id)) return { ok: false, code: 'id-collision' };
          const recent = { id, toolId, usedAt: clock() };
          if (!validTimestamp(recent.usedAt)) return { ok: false, code: 'invalid-clock' };
          const recents = [recent, ...loaded.state.recents.filter(item => item.toolId !== toolId)].slice(0, RECENT_LIMIT);
          const written = write({ ...loaded.state, recents });
          if (written.ok) shareRecentsWithLauncher(recents);
          return written;
      }

      // The global launcher lists these tools first; ids only, nothing else leaves the page.
      function shareRecentsWithLauncher(recents) {
          try {
              const invoke = window.__TAURI__?.core?.invoke;
              if (typeof invoke === 'function') void Promise.resolve(invoke('launcher_recent_tools', { ids: recents.map(item => item.toolId) })).catch(() => {});
          } catch { /* the launcher simply keeps its own recents */ }
      }

      function saveResultSnapshot(input) {
          try {
              if (!input || typeof input !== 'object' || !TOOL_ID.test(input.toolId || '')) return { ok: false, code: 'invalid-tool-id' };
              const title = typeof input.title === 'string' ? input.title.trim() : '';
              if (!title || title.length > 120 || /[\u0000-\u001f\u007f]/.test(title)) return { ok: false, code: 'invalid-title' };
              const inputs = safeJsonValue(input.inputs);
              const result = safeJsonValue(input.result);
              if (input.kind !== undefined && input.kind !== 'meeting-notes') return { ok: false, code: 'invalid-snapshot' };
              const snapshot = { id: idFactory(), toolId: input.toolId, title, savedAt: clock(), inputs, result };
              if (input.kind !== undefined) snapshot.kind = input.kind;
              if (input.createdAt !== undefined) snapshot.createdAt = input.createdAt;
              if (!UUID.test(snapshot.id || '') || !validTimestamp(snapshot.savedAt)) return { ok: false, code: 'invalid-id-or-time' };
              if (Object.hasOwn(snapshot, 'createdAt') && !validTimestamp(snapshot.createdAt)) return { ok: false, code: 'invalid-id-or-time' };
              if (snapshot.kind === 'meeting-notes' && typeof snapshot.result?.markdown === 'string' && snapshot.result.markdown.length > 262144) return { ok: false, code: 'snapshot-too-large' };
              if (!validSnapshot(snapshot)) return { ok: false, code: 'invalid-snapshot' };
              const snapshotLimit = snapshot.kind === 'meeting-notes' ? MEETING_NOTES_SNAPSHOT_LIMIT : SNAPSHOT_LIMIT;
              if (JSON.stringify(snapshot).length > snapshotLimit) return { ok: false, code: 'snapshot-too-large' };
              const loaded = read();
              const failure = failRead(loaded);
              if (failure) return failure;
              if (loaded.state.savedResults.some(item => item.id === snapshot.id)) return { ok: false, code: 'id-collision' };
              const saved = write({ ...loaded.state, savedResults: [snapshot, ...loaded.state.savedResults] });
              return saved.ok ? { ok: true, snapshot } : saved;
          } catch (error) {
              return { ok: false, code: /Sensitive fields/.test(error.message) ? 'sensitive-input' : 'invalid-snapshot' };
          }
      }

      function deleteSavedResult(id) {
          if (typeof id !== 'string' || !UUID.test(id)) return { ok: false, code: 'invalid-result-id' };
          const loaded = read();
          const failure = failRead(loaded);
          if (failure) return failure;
          if (!loaded.state.savedResults.some(item => item.id === id)) return { ok: false, code: 'not-found' };
          return write({ ...loaded.state, savedResults: loaded.state.savedResults.filter(item => item.id !== id) });
      }

      // Tell the launcher about recents saved in earlier sessions as soon as the store is created.
      const startup = read();
      if (startup.ok) shareRecentsWithLauncher(startup.state.recents);
      return Object.freeze({ read, toggleFavorite, reorderFavorites, recordRecent, clearRecents, saveResultSnapshot, deleteSavedResult });
  }
  /* OFFICEKIT RECORD STORE END */

  // The seven former sidebar studios become starter favourites once; removing one is permanent (legacy/index.html:953).
  const STARTER_FAVORITES = Object.freeze(['loan_emi', 'pdf_editor', 'screenshot_editor', 'voice_transcription', 'storage_analyzer', 'system_resources', 'clipboard_manager']);
  function seedStarterFavorites(store, storage) {
    const seededKey = 'officekit.favorites.seeded.v1';
    try {
      if (!store || storage.getItem(seededKey)) return;
      const loaded = store.read();
      if (!loaded.ok) return;
      for (const id of STARTER_FAVORITES) {
        if (!loaded.state.favorites.includes(id) && !store.toggleFavorite(id).ok) return;
      }
      storage.setItem(seededKey, '1');
    } catch (error) { /* Favorites stay as they are; seeding is retried on the next start. */ }
  }

  window.OfficeKitRecords = Object.freeze({ create: createOfficeKitRecordStore, seedStarterFavorites, STARTER_FAVORITES });
})();
