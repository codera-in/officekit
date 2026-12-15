// Files slice. The six file tools are built in officekit-file-tools.js (UI item 19); Storage and Restore from Trash in officekit-files.js.
// Applications, Startup items and Security check (catalogued in engine_comms) open their direct pages the same way as Restore from Trash.
// Keep this register() call first. List destinations one `id: { tab: '…', … },` line
// each: tests/ui-search-routing.test.mjs parses them against the live catalogue.
// Old tool names are search entries that open the merged tool in the matching mode or chip (sliceView).
window.OfficeKitExtensions.register({
  slice: 'files',
  destinations: {
    file_inspector: { tab: 'workspace', sliceView: 'file_inspector' },
    find_files: { tab: 'workspace', sliceView: 'find_files' },
    zip_create: { tab: 'workspace', sliceView: 'zip_create' },
    zip_extract: { tab: 'workspace', sliceView: 'zip_extract' },
    archive_inspector: { tab: 'workspace', sliceView: 'archive_inspector' },
    file_info: { tab: 'workspace', sliceView: 'file_info' },
    file_compare: { tab: 'workspace', sliceView: 'file_compare' },
    file_age_finder: { tab: 'workspace', sliceView: 'file_age_finder' },
    empty_file_finder: { tab: 'workspace', sliceView: 'empty_file_finder' },
    empty_folder_finder: { tab: 'workspace', sliceView: 'empty_folder_finder' },
    symlink_inspector: { tab: 'workspace', sliceView: 'symlink_inspector' },
    trash_restore: { tab: 'workspace', sliceView: 'trash_restore' },
    applications: { tab: 'workspace', sliceView: 'applications' },
    startup_items: { tab: 'workspace', sliceView: 'startup_items' },
    security_check: { tab: 'workspace', sliceView: 'security_check' },
  },
  tabs: [],
  openView(view) {
    // Runs after selectSearchTool switches tab. Before the Files workspace is bound there is nothing to open.
    if (!window.officekitDirectFilesReady) return;
    if (window.officekitFileTools.viewFor(view)) { window.officekitFileTools.openView(view); return; }
    officekitOpenDirectFileTool(view);
  },
});
