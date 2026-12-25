# Where the 1.0.190 window's tests went

The tests of the 1.0.190 window were moved to `legacy/tests/` and `legacy/ui-tests/` when the redesigned window shipped, then migrated test by test and deleted (2026-12-24 and 2026-12-25). Older documents still name them, as `tests/<name>.test.mjs` and `ui-tests/<name>.spec.mjs`. This index says, for each of the 209 files, which ledger in this folder holds its cases and which test files those cases are in now.

How to read it:
- The ledger has one row per old test case: COVERED, PORTED, NOT APPLICABLE or GAP, with the name of the test that holds it now. Read the ledger when you need the exact test; the last column here is only the list of files its rows name.
- "kept under this name" means a file of that name is in the tree again, holding the cases that still apply to code the build ships.
- A gap the ledger lists is closed when its entry ends in "Closed <date> by <commit>", with the tests that hold it.
- The old files themselves can be read with `git show redesign/phase-1-shell:legacy/tests/<name>.mjs` and `git show redesign/phase-1-shell:legacy/ui-tests/<name>.spec.mjs`.

The table is made from the ledgers' headings and rows; when a ledger changes, make it again rather than editing a row by hand.

| 1.0.190 test file | ledger | its cases are now in |
|---|---|---|
| `tests/action-icons.test.mjs` | `node-shell-settings-security.md` | `tests/app-shell.test.mjs` |
| `tests/agent-settings-ui.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/agent-settings-ui.test.mjs`, `tests/app-settings-parity.test.mjs`, `tests/app-shell.test.mjs` |
| `tests/app-tour-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-csp-parity.test.mjs`, `tests/app-help.test.mjs`, `tests/app-shell-parity.test.mjs`, `tests/app-support-parity.test.mjs` |
| `tests/audio-tools.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/app-audio-parity.test.mjs`, `tests/app-records.test.mjs`, `tests/app-speech.test.mjs`, `tests/audio-tools.test.mjs`, `ui-tests/audio-real.spec.mjs`, `ui-tests/meeting-real.spec.mjs` |
| `tests/calculator-api-tools-ui.test.mjs` | `node-calculators-developer.md` | `tests/app-activity.test.mjs`, `tests/app-calculators.test.mjs` |
| `tests/calculator-card-title.test.mjs` | `node-calculators-developer.md` | see the ledger |
| `tests/calculator-error-renderer.test.mjs` | `node-calculators-developer.md` | see the ledger |
| `tests/calculators-export-snapshot.test.mjs` | `node-calculators-developer.md` | see the ledger |
| `tests/calculators-round1-ui.test.mjs` | `node-calculators-developer.md` | `tests/app-calculators.test.mjs` |
| `tests/calculators-round2-ui.test.mjs` | `node-calculators-developer.md` | `tests/app-calculators.test.mjs` |
| `tests/calculators-slice-ui.test.mjs` | `node-calculators-developer.md` | `tests/app-activity.test.mjs`, `tests/app-calculators.test.mjs` |
| `tests/capture-bar-privacy-settings.test.mjs` | `node-media-images-dictation.md` | `tests/app-capture-bar-parity.test.mjs`, `ui-tests/settings-mac-real.spec.mjs` |
| `tests/capture-bar-settings-parity.test.mjs` | `node-media-images-dictation.md` | `tests/app-capture-bar-parity.test.mjs` |
| `tests/clipboard-panel-dictation-tab.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/clipboard-panel-dictation-tab.test.mjs`, `ui-tests/audio-real.spec.mjs` |
| `tests/color-converter-ui.test.mjs` (kept under this name) | `node-calculators-developer.md` | `tests/color-converter-ui.test.mjs` |
| `tests/crash-notice-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-support-parity.test.mjs` |
| `tests/crash-report-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-support-parity.test.mjs` |
| `tests/currency-display-ui.test.mjs` | `node-calculators-developer.md` | see the ledger |
| `tests/data-workbench-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-data-workbench-parity.test.mjs` |
| `tests/date-picker.test.mjs` | `node-calculators-developer.md` | see the ledger |
| `tests/developer-data-ui.test.mjs` (kept under this name) | `node-calculators-developer.md` | `tests/developer-data-ui.test.mjs` |
| `tests/developer-live-ui.test.mjs` (kept under this name) | `node-calculators-developer.md` | `tests/developer-live-ui.test.mjs` |
| `tests/developer-slice-ui.test.mjs` (kept under this name) | `node-calculators-developer.md` | `tests/developer-data-ui.test.mjs`, `tests/developer-slice-ui.test.mjs` |
| `tests/developer-utilities-ui.test.mjs` | `node-calculators-developer.md` | `tests/app-developer.test.mjs` |
| `tests/dictation-native-settings-reapply.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/dictation-native-settings-reapply.test.mjs`, `ui-tests/settings-dictation-real.spec.mjs` |
| `tests/dictation-ui.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/app-dictation-parity.test.mjs`, `tests/dictation-ui.test.mjs` |
| `tests/error-bug-report-cta-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-support-parity.test.mjs`, `ui-tests/statement-real.spec.mjs` |
| `tests/everyday-percentages-ui.test.mjs` | `node-calculators-developer.md` | `tests/app-activity.test.mjs`, `tests/app-calculators.test.mjs` |
| `tests/file-converter-matrix-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-files-parity.test.mjs` |
| `tests/file-intake-search.test.mjs` (kept under this name) | `node-pdf-files-data.md` | `tests/app-intake-parity.test.mjs`, `tests/file-intake-search.test.mjs` |
| `tests/file-tools.test.mjs` (kept under this name) | `node-pdf-files-data.md` | `tests/app-files-parity.test.mjs`, `tests/file-tools.test.mjs` |
| `tests/financial-utility-calculators-ui.test.mjs` | `node-calculators-developer.md` | `tests/app-calculators.test.mjs` |
| `tests/folder-comparison-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-files-parity.test.mjs`, `tests/file-tools.test.mjs` |
| `tests/global-launcher-password-options.test.mjs` (kept under this name) | `node-calculators-developer.md` | `tests/global-launcher-password-options.test.mjs` |
| `tests/global-tools-settings.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/app-settings-parity.test.mjs`, `tests/global-tools-settings.test.mjs` |
| `tests/header-no-decorative-dots.test.mjs` | `node-shell-settings-security.md` | `tests/app-licence-parity.test.mjs`, `tests/app-shell-parity.test.mjs`, `tests/app-shell.test.mjs` |
| `tests/image-metadata-ui.test.mjs` | `node-media-images-dictation.md` | `tests/app-images-parity.test.mjs`, `tests/app-images.test.mjs`, `tests/test_image_batch_unittest.py`, `ui-tests/images-real.spec.mjs` |
| `tests/image-resize-ui.test.mjs` | `node-media-images-dictation.md` | `tests/app-images-parity.test.mjs`, `tests/app-images.test.mjs`, `tests/image-resize-mock.test.mjs`, `ui-tests/images-real.spec.mjs` |
| `tests/image-text.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/app-icons.test.mjs`, `tests/app-images-parity.test.mjs`, `tests/app-images.test.mjs`, `tests/image-text.test.mjs`, `tests/screenshot-editor-ui.test.mjs`, `ui-tests/images-real.spec.mjs` |
| `tests/image-tools-ui.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/app-catalogue.test.mjs`, `tests/app-images-parity.test.mjs`, `tests/app-images.test.mjs`, `tests/image-tools-ui.test.mjs`, `tests/test_image_batch_unittest.py`, `ui-tests/images-real.spec.mjs`, `ui-tests/sweep.spec.mjs` |
| `tests/index-inline-scripts.test.mjs` | `node-shell-settings-security.md` | `tests/app-csp-parity.test.mjs`, `tests/app-wiring.test.mjs` |
| `tests/json-formatter-recovery.test.mjs` | `node-calculators-developer.md` | `tests/app-developer.test.mjs` |
| `tests/license-activation-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-licence-parity.test.mjs` |
| `tests/licensing-screen-claims.test.mjs` | `node-shell-settings-security.md` | `tests/app-licence-parity.test.mjs` |
| `tests/loan-emi-ui.test.mjs` | `node-calculators-developer.md` | see the ledger |
| `tests/local-records.test.mjs` (kept under this name) | `node-pdf-files-data.md` | `tests/local-records.test.mjs` |
| `tests/locked-app-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-help.test.mjs`, `tests/app-licence-parity.test.mjs`, `tests/app-licence.test.mjs`, `tests/app-support-parity.test.mjs` |
| `tests/main-window-glass.test.mjs` | `node-media-images-dictation.md` | see the ledger |
| `tests/markdown-view-ui.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/app-markdown-parity.test.mjs`, `tests/markdown-view-ui.test.mjs`, `ui-tests/editors-real.spec.mjs` |
| `tests/media-toolkit-ui.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/app-images.test.mjs`, `tests/app-media-parity.test.mjs`, `tests/app-media.test.mjs`, `tests/media-toolkit-ui.test.mjs`, `ui-tests/images-real.spec.mjs`, `ui-tests/media-real.spec.mjs` |
| `tests/meeting-result-card.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/meeting-result-card.test.mjs` |
| `tests/network-diagnostics-ui.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/app-system-parity.test.mjs`, `tests/network-diagnostics-ui.test.mjs` |
| `tests/network-health-ui.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/network-health-ui.test.mjs` |
| `tests/new-system-tools-ui.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/app-system-parity.test.mjs`, `tests/new-system-tools-ui.test.mjs` |
| `tests/officekit-select.test.mjs` | `node-shell-settings-security.md` | see the ledger |
| `tests/officekit-sidebar.test.mjs` | `node-shell-settings-security.md` | `tests/app-hostile-input-parity.test.mjs`, `tests/app-licence-parity.test.mjs`, `tests/app-shell-parity.test.mjs`, `tests/app-shell.test.mjs`, `ui-tests/activity-real.spec.mjs`, `ui-tests/locked-app.spec.mjs` |
| `tests/password-generator-ui.test.mjs` (kept under this name) | `node-calculators-developer.md` | `tests/password-generator-ui.test.mjs` |
| `tests/pdf-compress-readable-sizes.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-delete-pages-readable-sizes.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-merge-readable-sizes.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-metadata-dock.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs` |
| `tests/pdf-metadata-readable-sizes.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-pages-to-images-readable-sizes.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-protector-output-size.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-reorder-readable-sizes.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-result-done.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `ui-tests/pdf-backend.spec.mjs`, `ui-tests/pdf-real.spec.mjs` |
| `tests/pdf-split-readable-sizes.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-split-result-reveal.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `ui-tests/pdf-backend.spec.mjs`, `ui-tests/pdf-real.spec.mjs` |
| `tests/pdf-tools-batch1-ui.test.mjs` (kept under this name) | `node-pdf-files-data.md` | `tests/app-catalogue.test.mjs`, `tests/app-pdf-tools-parity.test.mjs`, `tests/pdf-tools-batch1-ui.test.mjs`, `tests/pdf-tools-ui.test.mjs`, `ui-tests/pdf-backend.spec.mjs`, `ui-tests/sweep.spec.mjs` |
| `tests/pdf-tools-shell-wiring.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `ui-tests/pdf-real.spec.mjs` |
| `tests/pdf-tools-ui.test.mjs` (kept under this name) | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/app-pdf-tools-parity.test.mjs`, `tests/app-pdf.test.mjs`, `tests/pdf-tools-batch1-ui.test.mjs`, `tests/pdf-tools-ui.test.mjs`, `ui-tests/pdf-backend.spec.mjs`, `ui-tests/pdf-real.spec.mjs`, `ui-tests/sweep.spec.mjs` |
| `tests/pdf-unlock-bundle.test.mjs` | `node-pdf-files-data.md` | `ui-tests/pdf-real.spec.mjs` |
| `tests/pdf-unlock-output-size.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-workbench-file-size.test.mjs` | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/officekit-formatters.test.mjs` |
| `tests/pdf-workbench-ui.test.mjs` (kept under this name) | `node-pdf-files-data.md` | `tests/app-pdf-parity.test.mjs`, `tests/app-pdf.test.mjs`, `tests/pdf-workbench-ui.test.mjs`, `ui-tests/pdf-real.spec.mjs` |
| `tests/pii-redaction-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-hide-preview.test.mjs`, `tests/app-privacy-parity.test.mjs` |
| `tests/private-beta-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-licence-parity.test.mjs`, `tests/app-updates-parity.test.mjs`, `tests/test_release_profile_unittest.py` |
| `tests/process-manager-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-system-parity.test.mjs` |
| `tests/release-feed-app.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/app-updates-parity.test.mjs`, `tests/release-feed-app.test.mjs` |
| `tests/result-field-units.test.mjs` | `node-calculators-developer.md` | see the ledger |
| `tests/result-snapshot-ui.test.mjs` | `node-calculators-developer.md` | see the ledger |
| `tests/saved-result-presentation.test.mjs` | `node-calculators-developer.md` | see the ledger |
| `tests/screenshot-autocrop.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/app-screenshot-parity.test.mjs`, `tests/screenshot-autocrop.test.mjs` |
| `tests/screenshot-editor-canvas-ui.test.mjs` | `node-media-images-dictation.md` | `tests/app-screenshot-parity.test.mjs` |
| `tests/screenshot-editor-ui.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/app-screenshot-parity.test.mjs`, `tests/app-shell.test.mjs`, `tests/screenshot-editor-ui.test.mjs`, `ui-tests/settings-mac-real.spec.mjs` |
| `tests/screenshot-frame.test.mjs` (kept under this name) | `node-media-images-dictation.md` | `tests/app-screenshot-parity.test.mjs`, `tests/screenshot-frame.test.mjs` |
| `tests/search-only-catalogue.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/app-search-parity.test.mjs`, `tests/search-only-catalogue.test.mjs` |
| `tests/section-nav.test.mjs` | `node-shell-settings-security.md` | `tests/app-wiring.test.mjs` |
| `tests/settings-index.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/app-settings-parity.test.mjs`, `tests/app-settings.test.mjs`, `tests/quick-controls-window-shortcuts.test.mjs`, `tests/settings-index.test.mjs`, `ui-tests/settings-search-real.spec.mjs` |
| `tests/settings-layout-contract.test.mjs` | `node-shell-settings-security.md` | `ui-tests/new-look.spec.mjs`, `ui-tests/window-frame.spec.mjs` |
| `tests/settings-row-parity.test.mjs` | `node-shell-settings-security.md` | `ui-tests/settings-general-real.spec.mjs`, `ui-tests/settings-mac-real.spec.mjs` |
| `tests/shared-action-titles-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-search-parity.test.mjs`, `ui-tests/new-look.spec.mjs` |
| `tests/similar-images-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-similar-images-parity.test.mjs`, `tests/storage-cleaner-ui.test.mjs` |
| `tests/statement-column-mapping-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-statement-parity.test.mjs` |
| `tests/statement-corrections-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-statement-parity.test.mjs` |
| `tests/statement-locale-controls-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-statement-parity.test.mjs` |
| `tests/storage-cleaner-ui.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/storage-cleaner-ui.test.mjs` |
| `tests/support-send-report-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-support-parity.test.mjs` |
| `tests/system-overview-ui.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/app-system-parity.test.mjs`, `tests/system-overview-ui.test.mjs` |
| `tests/tool-gallery-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-search-parity.test.mjs`, `tests/app-shell-parity.test.mjs`, `tests/app-shell.test.mjs`, `tests/test_tool_search_unittest.py` |
| `tests/tools-glance.test.mjs` | `node-shell-settings-security.md` | `tests/test_tool_search_unittest.py`, `ui-tests/start-real.spec.mjs` |
| `tests/tools-landing-basics.test.mjs` | `node-shell-settings-security.md` | `tests/app-shell-parity.test.mjs`, `ui-tests/catalogue-real.spec.mjs`, `ui-tests/home-real.spec.mjs`, `ui-tests/new-look.spec.mjs` |
| `tests/ui-api-routing.test.mjs` | `node-shell-settings-security.md` | `tests/app-csp-parity.test.mjs`, `tests/app-data.test.mjs`, `tests/app-search-parity.test.mjs`, `tests/app-shell-parity.test.mjs` |
| `tests/ui-build.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/app-csp-parity.test.mjs`, `tests/ui-build.test.mjs` |
| `tests/ui-csp.test.mjs` | `node-shell-settings-security.md` | `tests/app-csp-parity.test.mjs`, `tests/app-shell.test.mjs` |
| `tests/ui-search-routing.test.mjs` | `node-shell-settings-security.md` | `tests/app-csp-parity.test.mjs`, `tests/app-home.test.mjs`, `tests/app-hostile-input-parity.test.mjs`, `tests/app-licence-parity.test.mjs`, `tests/app-search-parity.test.mjs`, `tests/app-system-parity.test.mjs`, `tests/app-wiring.test.mjs`, `tests/test_tool_search_unittest.py`, `ui-tests/locked-app.spec.mjs` |
| `tests/ui-test-static-server.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/ui-test-static-server.test.mjs` |
| `tests/ui-xss.test.mjs` | `node-shell-settings-security.md` | `tests/app-csp-parity.test.mjs`, `tests/app-hostile-input-parity.test.mjs`, `tests/app-statement.test.mjs` |
| `tests/update-dialog-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-licence-parity.test.mjs`, `tests/app-updates-parity.test.mjs` |
| `tests/update-install-app.test.mjs` (kept under this name) | `node-shell-settings-security.md` | `tests/app-updates-parity.test.mjs`, `tests/update-install-app.test.mjs` |
| `tests/url-codec-ui.test.mjs` (kept under this name) | `node-calculators-developer.md` | `tests/url-codec-ui.test.mjs` |
| `tests/window-layout-shortcuts-ui.test.mjs` | `node-shell-settings-security.md` | `tests/app-shell-parity.test.mjs`, `ui-tests/settings-mac-real.spec.mjs` |
| `tests/workspace-file-inspector-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-files-parity.test.mjs`, `tests/file-tools.test.mjs` |
| `tests/workspace-shell.test.mjs` | `node-pdf-files-data.md` | `tests/app-home.test.mjs`, `tests/app-shell.test.mjs` |
| `tests/workspace-ui.test.mjs` | `node-pdf-files-data.md` | `tests/app-files-parity.test.mjs`, `tests/app-files.test.mjs`, `tests/app-shell.test.mjs`, `tests/app-workspace-parity.test.mjs`, `tests/file-tools.test.mjs` |
| `ui-tests/action-dock-placement.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/actionbar-parity.spec.mjs`, `ui-tests/reach.spec.mjs` |
| `ui-tests/action-icons.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/new-look.spec.mjs` |
| `ui-tests/agent-settings.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/settings-agents-real.spec.mjs`, `ui-tests/settings-parity.spec.mjs`, `ui-tests/shell-parity.spec.mjs` |
| `ui-tests/all-tools-scenarios.spec.mjs` | `browser-calculators-data-files.md` | `tests/app-calculators-parity.test.mjs`, `tests/app-developer.test.mjs`, `tests/app-system-parity.test.mjs`, `ui-tests/audio-real.spec.mjs`, `ui-tests/calculators-parity.spec.mjs`, `ui-tests/calculators-real.spec.mjs`, `ui-tests/converters-parity.spec.mjs`, `ui-tests/developer-parity.spec.mjs`, `ui-tests/developer-real.spec.mjs`, `ui-tests/files-parity.spec.mjs`, `ui-tests/privacy-real.spec.mjs`, `ui-tests/screenshot-real.spec.mjs`, `ui-tests/storage-real.spec.mjs`, `ui-tests/system-tools-real.spec.mjs` |
| `ui-tests/app-chrome.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-licence-parity.test.mjs`, `tests/app-settings-parity.test.mjs`, `tests/app-shell-parity.test.mjs`, `tests/app-updates-parity.test.mjs`, `ui-tests/help-real.spec.mjs`, `ui-tests/licence-parity.spec.mjs`, `ui-tests/licence-real.spec.mjs`, `ui-tests/settings-mac-real.spec.mjs`, `ui-tests/shell-parity.spec.mjs`, `ui-tests/window-frame.spec.mjs` |
| `ui-tests/app-tour.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-help.test.mjs`, `tests/app-shell-parity.test.mjs`, `tests/app-support-parity.test.mjs`, `ui-tests/activity-real.spec.mjs`, `ui-tests/setup-real.spec.mjs`, `ui-tests/shell-parity.spec.mjs` |
| `ui-tests/audio-tools.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/audio-parity.spec.mjs`, `ui-tests/audio-real.spec.mjs`, `ui-tests/meeting-real.spec.mjs` |
| `ui-tests/calculator-flow.spec.mjs` | `browser-calculators-data-files.md` | `tests/app-activity.test.mjs`, `tests/app-records.test.mjs`, `ui-tests/calculators-backend.spec.mjs`, `ui-tests/calculators-parity.spec.mjs`, `ui-tests/calculators-real.spec.mjs`, `ui-tests/catalogue-real.spec.mjs`, `ui-tests/converters-parity.spec.mjs`, `ui-tests/developer-parity.spec.mjs`, `ui-tests/favourites-real.spec.mjs`, `ui-tests/history-real.spec.mjs`, `ui-tests/home-real.spec.mjs`, `ui-tests/search-real.spec.mjs` |
| `ui-tests/clipboard-mode-switch.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/clipboard-parity.spec.mjs` |
| `ui-tests/clipboard-snippets.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/editors-backend.spec.mjs` |
| `ui-tests/compound-interest-audit.spec.mjs` | `browser-calculators-data-files.md` | `ui-tests/calculators-parity.spec.mjs` |
| `ui-tests/compress-entries.spec.mjs` | `browser-calculators-data-files.md` | `tests/app-files-parity.test.mjs`, `ui-tests/files-parity.spec.mjs` |
| `ui-tests/converters.spec.mjs` | `browser-calculators-data-files.md` | `ui-tests/calculators-real.spec.mjs`, `ui-tests/converters-parity.spec.mjs` |
| `ui-tests/crash-notice.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-support-parity.test.mjs`, `ui-tests/help-real.spec.mjs` |
| `ui-tests/crash-report-action.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-support-parity.test.mjs` |
| `ui-tests/csp-navigation.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/csp-parity.spec.mjs`, `ui-tests/help-real.spec.mjs`, `ui-tests/search-real.spec.mjs`, `ui-tests/settings-dictation-real.spec.mjs` |
| `ui-tests/custom-select.spec.mjs` | `browser-calculators-data-files.md` | see the ledger |
| `ui-tests/data-conversion.spec.mjs` | `browser-calculators-data-files.md` | `ui-tests/data-parity.spec.mjs` |
| `ui-tests/design-consistency.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/catalogue-real.spec.mjs`, `ui-tests/dictation-real.spec.mjs`, `ui-tests/new-look.spec.mjs`, `ui-tests/search-real.spec.mjs`, `ui-tests/storage-real.spec.mjs` |
| `ui-tests/developer-data.spec.mjs` | `browser-calculators-data-files.md` | `tests/app-developer-parity.test.mjs`, `tests/app-records.test.mjs`, `tests/developer-data-ui.test.mjs`, `ui-tests/catalogue-real.spec.mjs`, `ui-tests/developer-parity.spec.mjs`, `ui-tests/developer-real.spec.mjs`, `ui-tests/images-backend.spec.mjs`, `ui-tests/images-real.spec.mjs`, `ui-tests/plain-tools.spec.mjs` |
| `ui-tests/developer-live.spec.mjs` | `browser-calculators-data-files.md` | `ui-tests/data-parity.spec.mjs`, `ui-tests/developer-parity.spec.mjs` |
| `ui-tests/developer-tools-action-dock.spec.mjs` | `browser-calculators-data-files.md` | see the ledger |
| `ui-tests/dictation-raw-audio.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/dictation-parity.spec.mjs`, `ui-tests/gaps-dictation-settings.spec.mjs` |
| `ui-tests/dictation-smart-settings.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/settings-dictation-real.spec.mjs` |
| `ui-tests/dictation-steps.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/dictation-real.spec.mjs` |
| `ui-tests/dictation-suggestions.spec.mjs` | `browser-media-audio-dictation.md` | `tests/dictation-ui.test.mjs` |
| `ui-tests/dictation-transcript-history.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/audio-real.spec.mjs`, `ui-tests/dictation-real.spec.mjs`, `ui-tests/gaps-dictation-settings.spec.mjs` |
| `ui-tests/file-intake.spec.mjs` | `browser-calculators-data-files.md` | `ui-tests/files-parity.spec.mjs`, `ui-tests/intake-real.spec.mjs` |
| `ui-tests/file-tools.spec.mjs` | `browser-calculators-data-files.md` | `tests/app-files-parity.test.mjs`, `tests/file-tools.test.mjs`, `ui-tests/files-backend.spec.mjs`, `ui-tests/files-parity.spec.mjs`, `ui-tests/files-real.spec.mjs` |
| `ui-tests/first-run-setup.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/audio-real.spec.mjs`, `ui-tests/setup-parity.spec.mjs`, `ui-tests/setup-real.spec.mjs` |
| `ui-tests/focus-consistency.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/focus-parity.spec.mjs` |
| `ui-tests/general-settings.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-settings-parity.test.mjs`, `ui-tests/ergonomics-real.spec.mjs`, `ui-tests/settings-dictation-real.spec.mjs`, `ui-tests/settings-ergonomics-real.spec.mjs`, `ui-tests/settings-general-real.spec.mjs`, `ui-tests/settings-mac-real.spec.mjs`, `ui-tests/settings-parity.spec.mjs`, `ui-tests/settings-search-real.spec.mjs`, `ui-tests/setup-parity.spec.mjs`, `ui-tests/shell-parity.spec.mjs` |
| `ui-tests/global-desktop-settings.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/settings-mac-real.spec.mjs`, `ui-tests/settings-parity.spec.mjs` |
| `ui-tests/image-compare-recovery.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/images-parity.spec.mjs` |
| `ui-tests/image-conversion.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/editors-backend.spec.mjs`, `ui-tests/images-backend.spec.mjs`, `ui-tests/images-parity.spec.mjs`, `ui-tests/images-real.spec.mjs` |
| `ui-tests/image-data-uri-recovery.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/images-parity.spec.mjs` |
| `ui-tests/image-icon-pack-platforms.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/images-parity.spec.mjs` |
| `ui-tests/image-text.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/images-parity.spec.mjs`, `ui-tests/images-real.spec.mjs`, `ui-tests/screenshot-tools-parity.spec.mjs` |
| `ui-tests/image-tools.spec.mjs` | `browser-pdf-images-screenshots.md` | `tests/app-catalogue.test.mjs`, `tests/app-images-parity.test.mjs`, `tests/test_image_batch_unittest.py`, `ui-tests/images-backend.spec.mjs`, `ui-tests/images-parity.spec.mjs`, `ui-tests/images-real.spec.mjs` |
| `ui-tests/invoices.spec.mjs` | `browser-calculators-data-files.md` | `ui-tests/invoices-parity.spec.mjs` |
| `ui-tests/licensing-screen.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/licence-parity.spec.mjs`, `ui-tests/licence-real.spec.mjs` |
| `ui-tests/live-results.spec.mjs` | `browser-calculators-data-files.md` | `tests/app-menubar.test.mjs`, `ui-tests/converters-parity.spec.mjs`, `ui-tests/system-tools-real.spec.mjs` |
| `ui-tests/locked-app.spec.mjs` (kept under this name) | `browser-shell-settings-system.md` | `tests/app-licence-parity.test.mjs`, `tests/app-support-parity.test.mjs`, `ui-tests/help-real.spec.mjs`, `ui-tests/licence-parity.spec.mjs`, `ui-tests/licence-real.spec.mjs`, `ui-tests/locked-app.spec.mjs`, `ui-tests/media-real.spec.mjs` |
| `ui-tests/main-window-glass.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-window-glass.test.mjs`, `ui-tests/window-glass-real.spec.mjs` |
| `ui-tests/media-action-bar.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/media-parity.spec.mjs`, `ui-tests/media-real.spec.mjs` |
| `ui-tests/media-parity.spec.mjs` (kept under this name) | `browser-media-audio-dictation.md` | `tests/app-media-automatic.test.mjs`, `tests/app-media.test.mjs`, `ui-tests/media-automatic.spec.mjs`, `ui-tests/media-backend.spec.mjs`, `ui-tests/media-parity.spec.mjs` |
| `ui-tests/media-preview.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/media-parity.spec.mjs`, `ui-tests/media-real.spec.mjs` |
| `ui-tests/media-toolkit.spec.mjs` | `browser-media-audio-dictation.md` | `tests/app-media-parity.test.mjs`, `tests/app-media.test.mjs`, `ui-tests/media-parity.spec.mjs`, `ui-tests/media-real.spec.mjs` |
| `ui-tests/meeting-notes-export.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/history-real.spec.mjs`, `ui-tests/meeting-real.spec.mjs` |
| `ui-tests/meeting-notes-layout.spec.mjs` | `browser-media-audio-dictation.md` | see the ledger |
| `ui-tests/meeting-notes-real-api.spec.mjs` | `browser-media-audio-dictation.md` | see the ledger |
| `ui-tests/network-diagnostics.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/developer-backend.spec.mjs`, `ui-tests/developer-real.spec.mjs`, `ui-tests/system-parity.spec.mjs` |
| `ui-tests/new-system-tools.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-system-parity.test.mjs`, `ui-tests/shell-parity.spec.mjs`, `ui-tests/system-parity.spec.mjs`, `ui-tests/system-tools-real.spec.mjs` |
| `ui-tests/officekit-select.spec.mjs` | `browser-calculators-data-files.md` | `ui-tests/settings-mac-real.spec.mjs` |
| `ui-tests/pdf-compress.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/pdf-before-after.spec.mjs`, `ui-tests/pdf-parity.spec.mjs` |
| `ui-tests/pdf-editor-api.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/pdf-editor-backend.spec.mjs`, `ui-tests/pdf-editor-parity.spec.mjs` |
| `ui-tests/pdf-merge-split.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/pdf-backend.spec.mjs`, `ui-tests/search-real.spec.mjs` |
| `ui-tests/pdf-metadata-strip.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/pdf-parity.spec.mjs` |
| `ui-tests/pdf-page-management.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/pdf-backend.spec.mjs`, `ui-tests/pdf-real.spec.mjs` |
| `ui-tests/pdf-protect.spec.mjs` | `browser-pdf-images-screenshots.md` | `tests/app-pdf-parity.test.mjs`, `ui-tests/pdf-backend.spec.mjs`, `ui-tests/pdf-parity.spec.mjs`, `ui-tests/pdf-real.spec.mjs` |
| `ui-tests/pdf-result-states.spec.mjs` | `browser-pdf-images-screenshots.md` | `tests/app-pdf-parity.test.mjs`, `ui-tests/media-real.spec.mjs`, `ui-tests/pdf-backend.spec.mjs`, `ui-tests/pdf-parity.spec.mjs`, `ui-tests/pdf-real.spec.mjs` |
| `ui-tests/pdf-table-extractor.spec.mjs` | `browser-pdf-images-screenshots.md` | `tests/test_external_statement_acceptance.py`, `tests/test_statement_pdf_parser_unittest.py`, `ui-tests/pdf-before-after.spec.mjs`, `ui-tests/pdf-parity.spec.mjs` |
| `ui-tests/pdf-text-extraction.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/pdf-parity.spec.mjs` |
| `ui-tests/pdf-to-images.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/pdf-parity.spec.mjs` |
| `ui-tests/persistent-tool-actions.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/actionbar-parity.spec.mjs`, `ui-tests/activity-real.spec.mjs`, `ui-tests/history-real.spec.mjs` |
| `ui-tests/pii-action-dock.spec.mjs` | `browser-pdf-images-screenshots.md` | `tests/app-privacy-parity.test.mjs`, `ui-tests/privacy-backend.spec.mjs`, `ui-tests/privacy-real.spec.mjs` |
| `ui-tests/private-beta.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-licence-parity.test.mjs`, `tests/test_release_profile_unittest.py`, `ui-tests/help-real.spec.mjs`, `ui-tests/licence-parity.spec.mjs`, `ui-tests/licence-real.spec.mjs` |
| `ui-tests/remove-background.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/screenshot-tools-parity.spec.mjs` |
| `ui-tests/screenshot-capture-bar-routing.spec.mjs` | `browser-pdf-images-screenshots.md` | `tests/app-native.test.mjs`, `ui-tests/native-real.spec.mjs`, `ui-tests/screenshot-real.spec.mjs`, `ui-tests/screenshot-tools-parity.spec.mjs` |
| `ui-tests/screenshot-capture-bar.spec.mjs` | `browser-pdf-images-screenshots.md` | `tests/app-capture-bar-parity.test.mjs`, `ui-tests/screenshot-settings-parity.spec.mjs`, `ui-tests/settings-mac-real.spec.mjs`, `ui-tests/settings-parity.spec.mjs` |
| `ui-tests/screenshot-editor.spec.mjs` | `browser-pdf-images-screenshots.md` | `tests/app-screenshot-parity.test.mjs`, `ui-tests/screenshot-parity.spec.mjs`, `ui-tests/screenshot-real.spec.mjs`, `ui-tests/settings-mac-real.spec.mjs` |
| `ui-tests/screenshot-native-drop.spec.mjs` | `browser-pdf-images-screenshots.md` | `ui-tests/screenshot-tools-parity.spec.mjs` |
| `ui-tests/screenshot-panel-crop.spec.mjs` | `browser-pdf-images-screenshots.md` | `tests/app-screenshot-parity.test.mjs`, `ui-tests/screenshot-parity.spec.mjs` |
| `ui-tests/settings-layout-audit.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/settings-dictation-real.spec.mjs`, `ui-tests/settings-parity.spec.mjs` |
| `ui-tests/shared-result-placement.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/reach.spec.mjs` |
| `ui-tests/sidebar-nav.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-licence-parity.test.mjs`, `tests/app-shell-parity.test.mjs`, `ui-tests/catalogue-real.spec.mjs`, `ui-tests/favourites-real.spec.mjs`, `ui-tests/focus-parity.spec.mjs`, `ui-tests/home-real.spec.mjs`, `ui-tests/new-look.spec.mjs`, `ui-tests/reach.spec.mjs`, `ui-tests/shell-parity.spec.mjs` |
| `ui-tests/speech-coach-card.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/dictation-real.spec.mjs` |
| `ui-tests/speech-coach.spec.mjs` | `browser-media-audio-dictation.md` | `ui-tests/dictation-parity.spec.mjs`, `ui-tests/settings-dictation-real.spec.mjs` |
| `ui-tests/startup-navigation.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/activity-real.spec.mjs`, `ui-tests/licence-real.spec.mjs`, `ui-tests/shell-parity.spec.mjs`, `ui-tests/startup-real.spec.mjs` |
| `ui-tests/startup-stability.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/setup-real.spec.mjs`, `ui-tests/shell-parity.spec.mjs`, `ui-tests/startup-real.spec.mjs` |
| `ui-tests/statement-copy-scope.spec.mjs` | `browser-calculators-data-files.md` | `tests/app-statement-parity.test.mjs` |
| `ui-tests/statement-real-api.spec.mjs` | `browser-calculators-data-files.md` | `ui-tests/statement-parity.spec.mjs`, `ui-tests/statement-real.spec.mjs` |
| `ui-tests/statement-results-table.spec.mjs` | `browser-calculators-data-files.md` | `ui-tests/statement-parity.spec.mjs`, `ui-tests/statement-real.spec.mjs` |
| `ui-tests/storage-cleaner.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-support-parity.test.mjs`, `ui-tests/settings-general-real.spec.mjs`, `ui-tests/storage-backend.spec.mjs`, `ui-tests/storage-real.spec.mjs`, `ui-tests/system-parity.spec.mjs` |
| `ui-tests/support-send-report.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-support-parity.test.mjs`, `ui-tests/help-real.spec.mjs`, `ui-tests/support-parity.spec.mjs` |
| `ui-tests/system-metrics.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/native-real.spec.mjs`, `ui-tests/start-real.spec.mjs`, `ui-tests/system-parity.spec.mjs` |
| `ui-tests/system-overview.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-system-parity.test.mjs`, `ui-tests/start-real.spec.mjs`, `ui-tests/system-parity.spec.mjs`, `ui-tests/system-tools-real.spec.mjs` |
| `ui-tests/theme-dark-mode.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/new-look.spec.mjs`, `ui-tests/shell-parity.spec.mjs`, `ui-tests/window-glass-real.spec.mjs` |
| `ui-tests/theme-dark-washes.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/window-glass-real.spec.mjs` |
| `ui-tests/tool-layout.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/calculators-parity.spec.mjs`, `ui-tests/calculators-real.spec.mjs`, `ui-tests/catalogue-real.spec.mjs`, `ui-tests/new-look.spec.mjs`, `ui-tests/pdf-editor-real.spec.mjs`, `ui-tests/reach.spec.mjs`, `ui-tests/screenshot-real.spec.mjs`, `ui-tests/shell-parity.spec.mjs` |
| `ui-tests/tools-page.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-settings-parity.test.mjs`, `tests/app-shell-parity.test.mjs`, `ui-tests/catalogue-real.spec.mjs`, `ui-tests/favourites-real.spec.mjs`, `ui-tests/search-real.spec.mjs`, `ui-tests/settings-search-real.spec.mjs`, `ui-tests/shell-parity.spec.mjs` |
| `ui-tests/update-banner.spec.mjs` | `browser-shell-settings-system.md` | `tests/app-updates-parity.test.mjs`, `ui-tests/help-real.spec.mjs`, `ui-tests/support-parity.spec.mjs` |
| `ui-tests/window-layout.spec.mjs` | `browser-shell-settings-system.md` | `ui-tests/settings-mac-real.spec.mjs`, `ui-tests/settings-parity.spec.mjs` |
| `ui-tests/workspace-refresh.spec.mjs` | `browser-calculators-data-files.md` | `tests/app-records.test.mjs`, `tests/screenshot-objects.test.mjs`, `tests/test_tool_search_unittest.py`, `ui-tests/calculators-parity.spec.mjs`, `ui-tests/calculators-real.spec.mjs`, `ui-tests/catalogue-real.spec.mjs`, `ui-tests/files-parity.spec.mjs`, `ui-tests/screenshot-real.spec.mjs`, `ui-tests/search-real.spec.mjs` |
