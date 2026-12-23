// OfficeKit prototype specs: File Utilities and Storage & Cleanup.
// Real layout for every tool here is the Files workspace tab (officekit-tool-layout.js: id 'workspace' -> 'wide', full width).
// The spec format has no 'wide', so layout is "form"; the renderer should treat these as full-width pages.
// Merged tools (file_hash, file_type, file_info -> File inspector; file_age_finder, empty_*_finder, symlink_inspector -> Find files;
// file_compare -> Compare; zip_create, zip_extract, archive_inspector -> ZIP & archives; dup_finder, similar_images -> Storage)
// open the merged page in a set mode or chip (index.html:46-48, officekit-file-tools.js:9-18). `openOn` names that mode/chip.

// ---------------------------------------------------------------- Rename files
SPEC({
  id: "batch_rename",
  src: "assets/officekit-file-tools.js:795-927, officekit/engines/engine_file_jobs.py:87 (RenameOptions), :957 (rename-preview), officekit/engines/engine_file_ops.py:20, officekit/engines/engine_file_tools.py:175",
  lede: "Renames the originals in their own folder. Names that would clash are flagged before anything runs, and the last rename can be undone this session.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files",
    accept: [],
    multiple: true,
    zone: "Drop files here, or choose them",
    links: ["Choose files…", "Choose folder…"],
    sample: [
      { name: "IMG_4021.HEIC", meta: "3.1 MB · taken 2 Nov 2026, 09:14", taken: "2026-11-02 09:14:33" },
      { name: "IMG_4022.HEIC", meta: "2.9 MB · taken 2 Nov 2026, 09:15", taken: "2026-11-02 09:15:02" },
      { name: "IMG_4023.HEIC", meta: "3.4 MB · taken 2 Nov 2026, 11:40", taken: "2026-11-02 11:40:57" },
      { name: "Beach day (1).jpg", meta: "4.2 MB · taken 3 Nov 2026, 16:21", taken: "2026-11-03 16:21:09" },
      { name: "Beach day (2).jpg", meta: "4.0 MB · taken 3 Nov 2026, 16:22", taken: "2026-11-03 16:22:44" },
      { name: "Scan_Receipt.PDF", meta: "640 KB · modified 5 Nov 2026, 18:03", taken: "2026-11-05 18:03:12" }
    ]
  },
  fields: [
    { id: "mode", label: "Rename mode", type: "seg", options: ["Number", "Find & replace", "Change case", "Add text", "Use date taken"], default: "Number" },
    { id: "before", label: "Before the number", type: "text", default: "", placeholder: "For example: Holiday ", maxLength: 80, showIf: { field: "mode", is: "Number" } },
    { id: "after", label: "After the number", type: "text", default: "", maxLength: 80, help: "The ending, such as .jpg, is kept.", showIf: { field: "mode", is: "Number" } },
    { id: "digits", label: "Number", type: "select", options: ["1, 2, 3", "01, 02, 03", "001, 002, 003", "0001, 0002, 0003"], default: "001, 002, 003", showIf: { field: "mode", is: "Number" } },
    { id: "start", label: "Start at", type: "number", default: 1, min: 0, max: 1000000, showIf: { field: "mode", is: "Number" } },
    { id: "find", label: "Find", type: "text", default: "", maxLength: 100, showIf: { field: "mode", is: "Find & replace" } },
    { id: "replace", label: "Replace with", type: "text", default: "", maxLength: 100, showIf: { field: "mode", is: "Find & replace" } },
    { id: "casing", label: "Change to", type: "select", options: ["kebab-case", "snake_case", "camelCase", "Title Case", "lowercase", "UPPERCASE"], default: "kebab-case", showIf: { field: "mode", is: "Change case" } },
    { id: "prefix", label: "Add before the name", type: "text", default: "", maxLength: 100, showIf: { field: "mode", is: "Add text" } },
    { id: "suffix", label: "Add after the name", type: "text", default: "", maxLength: 100, showIf: { field: "mode", is: "Add text" } },
    { id: "datePattern", label: "Name by", type: "select", options: ["Date and time taken", "Date taken"], default: "Date and time taken", showIf: { field: "mode", is: "Use date taken" } },
    { id: "datePrefix", label: "Before the date", type: "text", default: "", maxLength: 100, help: "Uses the photo’s capture time; files without one use the date they were modified.", showIf: { field: "mode", is: "Use date taken" } }
  ],
  action: "Rename 6 files",
  live: true,
  // Preview updates as options change (220 ms debounce); the bar button then renames the originals.
  // compute(values, text, files?) — files: optional [{name, taken}] (the dropped sample); falls back to the sample above.
  compute: function (v, text, files) {
    var list = Array.isArray(files) && files.length ? files : [
      { name: "IMG_4021.HEIC", taken: "2026-11-02 09:14:33" }, { name: "IMG_4022.HEIC", taken: "2026-11-02 09:15:02" },
      { name: "IMG_4023.HEIC", taken: "2026-11-02 11:40:57" }, { name: "Beach day (1).jpg", taken: "2026-11-03 16:21:09" },
      { name: "Beach day (2).jpg", taken: "2026-11-03 16:22:44" }, { name: "Scan_Receipt.PDF", taken: "2026-11-05 18:03:12" }];
    function splitext(n) { var i = n.lastIndexOf("."); return i <= 0 || /^\.+$/.test(n.slice(0, i)) ? [n, ""] : [n.slice(0, i), n.slice(i)]; }
    function cap(w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }
    var mode = v.mode || "Number", seen = {}, rows = [], clashes = 0, changing = 0;
    var CASES = { "kebab-case": "kebab", "snake_case": "snake", "camelCase": "camel", "Title Case": "title", "lowercase": "lower", "UPPERCASE": "upper" };
    list.forEach(function (f, idx) {
      var name = typeof f === "string" ? f : f.name, p = splitext(name), base = p[0], ext = p[1], nb = base;
      if (mode === "Number") {
        var digits = String(v.digits || "001").split(",")[0].length, start = Math.max(0, Math.min(1000000, Math.trunc(Number(v.start) || 0)));
        nb = (v.before || "") + String(start + idx).padStart(digits, "0") + (v.after || "");
      } else if (mode === "Find & replace") { if (v.find) nb = base.split(v.find).join(v.replace || ""); }
      else if (mode === "Change case") {
        var c = CASES[v.casing] || "kebab", words = base.match(/[\p{L}\p{N}]+/gu) || [];
        nb = c === "lower" ? base.toLowerCase() : c === "upper" ? base.toUpperCase() : c === "kebab" ? words.map(function (w) { return w.toLowerCase(); }).join("-")
          : c === "snake" ? words.map(function (w) { return w.toLowerCase(); }).join("_") : c === "camel" ? (words.length ? words[0].toLowerCase() + words.slice(1).map(cap).join("") : "") : words.map(cap).join(" ");
      } else if (mode === "Add text") nb = (v.prefix || "") + base + (v.suffix || "");
      else { var when = String(f.taken || ""); nb = (v.datePrefix || "") + (v.datePattern === "Date taken" ? when.slice(0, 10) : when.slice(0, 10) + "_" + when.slice(11, 19).replace(/:/g, "-")); }
      var out = nb + ext, key = out.toLowerCase(), clash = null;
      if (!out || out === "." || out === ".." || /[\/\\\u0000:]/.test(out) || new TextEncoder().encode(out).length > 240) clash = "not a valid name";
      else if (seen[key]) clash = "same as another new name";
      seen[key] = true;
      if (clash) clashes += 1;
      if (out !== name) changing += 1;
      rows.push([name, clash ? out + " · " + clash : out]);
    });
    var n = list.length;
    return { kind: "table", columns: ["Now", "After"], rows: rows,
      meta: n + (n === 1 ? " file" : " files") + " · " + (clashes ? clashes + (clashes === 1 ? " clash" : " clashes") + ": fix before renaming" : "no clashes"),
      actionLabel: "Rename " + changing + (changing === 1 ? " file" : " files"), actionDisabled: clashes > 0 || changing === 0,
      copy: false, download: false, reveal: false };
  },
  result: {
    kind: "table",
    columns: ["Now", "After"],
    rows: [["IMG_4021.HEIC", "001.HEIC"], ["IMG_4022.HEIC", "002.HEIC"], ["IMG_4023.HEIC", "003.HEIC"], ["Beach day (1).jpg", "004.jpg"], ["Beach day (2).jpg", "005.jpg"], ["Scan_Receipt.PDF", "006.PDF"]],
    meta: "6 files · no clashes",
    note: "After renaming: “Renamed 6 files. Undo · Choose files again to rename more.” Undo (or ⌘Z) restores the old names this session. A name already used in the folder is flagged “name already taken”.",
    copy: false, download: false, reveal: false
  },
  errors: ["No files found in the selection.", "Rename preview is stale"],
  custom: null
});

// ---------------------------------------------------------------- Storage analyser & cleaner
SPEC({
  id: "storage_analyzer",
  src: "assets/officekit-storage.js:1-1010 (results 590, rules 170-300, confirm 841), assets/officekit-storage-map.js, assets/officekit-files.js:47-75, officekit/engines/engine_storage_cleaner.py:46-99, :404",
  lede: "Finds what takes up space and what can safely go. OfficeKit never deletes anything without your confirmation.",
  layout: "form",
  tabs: ["Clean up", "Space map"],
  input: { kind: "none", hint: "Opens on the last check; with no earlier result a check starts on open (usually about 2 min)." },
  fields: [],
  action: "Free 20.0 GB",
  live: false,
  compute: null,
  result: {
    kind: "report",
    sections: [
      { h: "Macintosh HD · 431.2 GB of 494.4 GB used · 63.2 GB free", items: [["Apps", "62.8 GB"], ["Documents", "48.1 GB"], ["Photos & media", "96.4 GB"], ["Developer", "71.5 GB"], ["Caches", "18.9 GB"], ["System", "121.6 GB"], ["Other", "11.9 GB"]] },
      { h: "20.0 GB can be freed right now, and 8.6 GB more in your files once you’ve checked them.", items: [] },
      { h: "SAFE · All 7 selected · 20.0 GB · deleted now, rebuilt automatically when needed", items: [
        ["☑ Xcode — DerivedData (6 projects, oldest 5 months), device support (3 versions), simulator caches", "9.8 GB"],
        ["☑ Browser caches — Safari, Firefox · logins, history and cookies stay", "2.1 GB"],
        ["☑ App caches — Chat Desk, Music Studio, Notes Plus and 14 more", "3.4 GB"],
        ["☑ Package caches — npm, pip, Docker", "2.6 GB"],
        ["☑ Logs — App and diagnostic logs in your Library · nothing needs them to run", "412 MB"],
        ["☑ AI assistant caches — Claude · past sessions can’t be resumed", "310 MB"],
        ["☑ Project build files — node_modules, target and caches in 4 projects", "1.4 GB"]] },
      { h: "DEVELOPER DEVICES · Off by default · slow to get back if you need it again", items: [["☐ iOS simulator runtimes — iOS 17.5 · Xcode deletes them for good", "7.9 GB"]] },
      { h: "YOUR FILES · Off by default · go to the Trash, so you can put them back", items: [
        ["☐ Old downloads — Not opened or changed in 90+ days · 214 items (folders count as one)", "6.2 GB"],
        ["☐ Duplicate files — Exact copies · 14 sets · one copy of each is always kept", "1.8 GB"],
        ["☐ Similar photos — Bursts and near-copies · 9 sets in Pictures, Desktop, Downloads", "640 MB"]] },
      { h: "OTHER SYSTEM DATA · About 18.3 GB · macOS manages this, it can’t be cleaned here", items: [["Swap, App data, System temporary files, Developer toolchains and 3 more", "Show"]] },
      { h: "LEFTOVERS · Off by default · go to the Trash", items: [["☐ Old macOS installers — Installers left in Applications · go to the Trash", "13.4 GB"]] }
    ],
    note: "Bottom bar status: “7 groups selected”. Safe caches are deleted, so the space comes back at once; apps rebuild them. Your files go to the Trash.",
    copy: false, download: false, reveal: false
  },
  errors: ["Storage checks need the OfficeKit desktop app.", "Something changed since you confirmed. Nothing was deleted."],
  custom: "storage",
  customNotes: [
    "Header row: “Checked 2 h ago · Check now” (a text link; while checking it reads “Checking… · Stop”), plus a Clean up / Space map segmented toggle that appears once a finished check has a folder tree. No Run button: the page opens on the last result, or starts a check on open.",
    "While checking: “Checking this Mac — 0 min 42 s so far · usually about 2 min” with a progress bar. As soon as cache folders are measured, the big number “N of caches can be freed right now” and the SAFE groups appear (pre-ticked) and can be freed early; YOUR FILES reads “Appear when the check finishes”.",
    "Results: disk card (volume name, “X of Y used”, “Z free” turning red when under 10% or 20 GB), a stacked bar with legend Apps · Documents · Photos & media · Developer · Caches · System · Other (developer/cache segments hatched = freeable), then the big freeable total and “…and N more in your files once you’ve checked them.”",
    "Sections in order: SAFE (Xcode, Browser caches, App caches, Package caches, Logs, AI assistant caches, Project build files) pre-ticked except tool caches like Docker (cleared by the tool, “Not measured”, never ticked) and anything used in the last 7 days; DEVELOPER DEVICES (Android emulators/system images, iOS simulator runtimes, Unavailable simulators) never pre-ticked; YOUR FILES (Claude session history, Old downloads, Duplicate files, Similar photos) never pre-ticked; OTHER SYSTEM DATA read-only with Show/Hide; LEFTOVERS (Old macOS installers) never pre-ticked. Section labels follow the ticks: “Off by default · …” or “2 of 4 selected · 7.0 GB · go to the Trash, so you can put them back”.",
    "Each group row: checkbox, color dot, label + one-line detail, size, and a Review/Hide row link that lists units (top 3 + “N more items · Show all”) with Show in Finder per row. Ticking Claude history or an iOS runtime shows a warning line under the row at once (e.g. “iOS 17.5 is 7.9 GB to download again to get back (Xcode › Settings › Components).”).",
    "The one bar button follows the selection: “Free 20.0 GB” (only deleted caches), “Move 8.6 GB to Trash” (only your files), “Clean up 28.6 GB” (both); status reads “7 groups selected” or “20.0 GB deleted at once · 8.6 GB goes to the Trash”. Your-files-only runs without a dialog.",
    "Anything deleted for good opens one confirm dialog: title “Delete 20.0 GB of caches?”, text “Xcode data, browser caches, app caches, package caches, logs, AI assistant caches and project build files are deleted now, so the space comes back at once. Apps rebuild what they need; the first launch or build may be slower.” (+ “8.6 GB of your files move to the Trash, where you can put them back.” when mixed), warning “Deleted caches can’t be put back.”, buttons Cancel / Delete (or “Delete and clean up”).",
    "Done view: ✓ “20.0 GB freed” · “Free space 63.2 GB → 83.2 GB.”, a row per cleaned group; if anything went to the Trash the bar button becomes “Empty Trash…” (dialog “Empty the Trash?” · “This can’t be undone.”) and a “Put items back (Restore from Trash)” link plus the 30-day restore disclosure. Space map: squarified treemap of folders (≤12 per level, rest as “N more”), click to open, path to go back, hatched blocks are freeable; under the results “Want to check one folder only, such as an external drive? Choose a folder…”."
  ]
});

// ---------------------------------------------------------------- Find duplicate files (opens Storage on the Duplicate files group)
SPEC({
  id: "dup_finder",
  src: "assets/officekit-files.js:58-63 (storageGroup duplicates), assets/officekit-storage.js:738-771 (officekitStorageDuplicateRows), :170-180 (keeper rule), officekit/engines/engine_storage_cleaner.py:48-51, :98",
  lede: "Finds exact copies of your files. One copy of each is always kept.",
  layout: "form",
  tabs: ["Clean up", "Space map"],
  openOn: "Duplicate files",
  input: { kind: "none", hint: "Opens the last storage check with Duplicate files expanded. Files of 1 MB or more in Desktop, Documents, Downloads, Pictures, Movies and Music; up to 300 sets." },
  fields: [
    { id: "keep", label: "Keep", type: "select", options: ["Oldest copy", "Newest copy", "Copy in ~/Documents", "Copy in ~/Downloads", "Copy in ~/Desktop"], default: "Oldest copy" }
  ],
  action: "Move 1.8 GB to Trash",
  live: false,
  compute: null,
  result: {
    kind: "report",
    sections: [
      { h: "☐ Duplicate files — Exact copies · 14 sets · one copy of each is always kept · 1.8 GB", items: [] },
      { h: "☑ Holiday-2025.mov — 2 copies · 1 extra selected · 1.2 GB", items: [["KEEP  ~/Movies/ — Kept · 14 Aug 2025", "1.2 GB"], ["☑ ~/Downloads/ — 2 Sep 2025 · Keep this · Show", "1.2 GB"]] },
      { h: "☑ Brochure-final.pptx — 3 copies · 2 extra selected · 37.2 MB", items: [["KEEP  ~/Documents/Work/ — Kept · 3 Feb 2026", "18.6 MB"], ["☑ ~/Desktop/ — 11 Mar 2026 · Keep this · Show", "18.6 MB"], ["☑ ~/Downloads/ — 12 Mar 2026 · Keep this · Show", "18.6 MB"]] },
      { h: "☑ Tax-return-2024.pdf — 2 copies · 1 extra selected · 4.8 MB", items: [["KEEP  ~/Documents/ — Kept · 20 Jan 2025", "4.8 MB"], ["☐ ~/Downloads/ — 16 Dec 2026 · changed in the last 7 days, kept", "4.8 MB"]] },
      { h: "11 more sets · Show all", items: [["", "558 MB"]] }
    ],
    note: "Copies are byte-for-byte identical (checked in full, not by name or size). One copy of each set is always kept; choose “Keep this” to keep another one instead.",
    copy: false, download: false, reveal: false
  },
  errors: ["No duplicate files were found in the last check."],
  custom: "storage",
  customNotes: [
    "There is no separate duplicate-finder page: this opens Storage analyser & cleaner on its last result, scrolled to YOUR FILES › Duplicate files with the group expanded (if none were found the status says “No duplicate files were found in the last check.”).",
    "Duplicate files is never pre-ticked. The SAFE cache groups on the same page stay pre-ticked as usual, so the bar reads “Free 20.0 GB” until duplicates are ticked too (then “Clean up 21.8 GB”).",
    "Expanded group: a toolbar “14 sets · 1.8 GB” with a Keep select (Oldest copy / Newest copy / Copy in ~/<folder> for up to 6 folders found). Each set row has a checkbox and “N copies · M extra selected”; member rows show folder, date, size, and the kept copy carries a KEEP tag instead of a checkbox.",
    "Per-copy row links: “Keep this” (makes it the kept copy and unticks it) and “Show” (Finder). Copies changed in the last 7 days can’t be ticked (“changed in the last 7 days, kept”). The first 3 sets show; “N more sets · Show all” reveals the rest.",
    "Ticking only duplicates: bar button “Move 1.8 GB to Trash”, no dialog; copies go to the Trash and the done view says “1.8 GB moved to Trash · The space comes back when the Trash is emptied.” with “Empty Trash…” and “Put items back (Restore from Trash)”.",
    "Mixed with ticked caches the one confirm dialog appears (“Delete 20.0 GB of caches?” … “1.8 GB of your files move to the Trash, where you can put them back.” · Cancel / Delete and clean up)."
  ]
});

// ---------------------------------------------------------------- Find similar photos (opens Storage on the Similar photos group)
SPEC({
  id: "similar_images",
  src: "assets/officekit-files.js:58-63 (storageGroup similar), assets/officekit-storage.js:773-806 (officekitStorageSimilarRows), officekit/engines/engine_storage_cleaner.py:53-55, :99, :252",
  lede: "Bursts and near-copies in Pictures, Desktop and Downloads, in the storage results. Nothing moves until you press the button.",
  layout: "form",
  tabs: ["Clean up", "Space map"],
  openOn: "Similar photos",
  input: { kind: "none", hint: "Opens the last storage check with Similar photos expanded. The 300 most recent photos in Pictures, Desktop and Downloads; up to 100 sets." },
  fields: [],
  action: "Move 4.1 MB to Trash",
  live: false,
  compute: null,
  result: {
    kind: "report",
    sections: [
      { h: "☐ Similar photos — Bursts and near-copies · 9 sets in Pictures, Desktop, Downloads · 640 MB", items: [] },
      { h: "Set 1 of 9 · 4 photos · Next ›", items: [["BEST  IMG_5120.HEIC — Sharpest · keep", "kept"], ["☑ IMG_5121.HEIC", "1.4 MB"], ["☑ IMG_5122.HEIC", "1.3 MB"], ["☑ IMG_5123.HEIC", "1.4 MB"]] },
      { h: "8 more sets · not reviewed yet · Next set", items: [["", "636 MB"]] }
    ],
    note: "We suggest keeping the sharpest one and removing 3. Click a photo to keep it or remove it.",
    copy: false, download: false, reveal: false
  },
  errors: ["No similar photos were found in the last check."],
  custom: "storage",
  customNotes: [
    "No separate page: opens Storage analyser & cleaner on its last result with YOUR FILES › Similar photos expanded. The group is never pre-ticked.",
    "Expanded view shows one set at a time: “Set 1 of 9 · 4 photos” with ‹ Previous / Next › row links, and a grid of thumbnails. The sharpest photo carries a BEST tag and the caption “Sharpest · keep”; it can’t be ticked.",
    "Opening a set for the first time ticks the others in it (the suggestion); click a thumbnail to toggle it. Hint: “We suggest keeping the sharpest one and removing 3. Click a photo to keep it or remove it.”",
    "Below the grid: “8 more sets · not reviewed yet” with its size and a Next set link. Ticking the group checkbox ticks every non-best photo in all sets.",
    "Bar button for photos only: “Move 4.1 MB to Trash” (no dialog). Photos go to the Trash and can be put back from Restore from Trash for 30 days."
  ]
});

// ---------------------------------------------------------------- Applications
SPEC({
  id: "applications",
  src: "assets/officekit-applications.js:1-372, officekit/engines/engine_applications.py:45-95 (leftover rules), :485-505 (reasons)",
  lede: "Every app on this Mac with its size and when you last used it. Removing an app moves it and its leftovers to the Trash.",
  layout: "form",
  tabs: null,
  input: { kind: "none", hint: "Checks /Applications and ~/Applications on open (a result older than 25 minutes is checked again). Nothing is changed." },
  fields: [
    { id: "sort", label: "Sort apps", type: "seg", options: ["Size", "Last used", "Name"], default: "Size" }
  ],
  action: "Move 2 apps to Trash",
  live: false,
  compute: null,
  result: {
    kind: "table",
    columns: ["", "App", "Size", ""],
    rows: [
      ["☐", "Xcode — Last used 2 days ago · App Store · Quit it first", "14.2 GB", "Review"],
      ["☑", "Video Forge Pro — Last used 9 months ago · App Store", "6.1 GB", "Review"],
      ["☐", "Design Suite — Last used 3 weeks ago · Use its uninstaller", "4.8 GB", "Open uninstaller"],
      ["☑", "Meet Lite — Last used 1 year ago", "412 MB", "Review"],
      ["☐", "Print Helper — Last used 4 months ago · Needs an administrator; drag it to the Trash in Finder", "96 MB", "Review"],
      ["—", "Safari — Part of macOS · can’t be removed", "—", ""],
      ["☐", "Leftovers from removed apps — Pixelate, Tasklist, Mailer and 4 more · app no longer installed", "1.2 GB", "Review"]
    ],
    meta: "87 apps · 38.6 GB · leftovers from removed apps: 1.2 GB",
    note: "Status: “2 apps selected · 6.5 GB”. Review opens the app bundle row (name, folder, size) and a Leftovers row (e.g. “Application Support, Caches, Preferences · 4 items”, Show in Finder).",
    copy: false, download: false, reveal: false
  },
  errors: ["Applications needs the OfficeKit desktop app.", "Choose at most 50 apps and 200 leftover groups at a time."],
  custom: "apps",
  customNotes: [
    "Header row: “87 apps · 38.6 GB · leftovers from removed apps: 1.2 GB”, a “Check again” text link, and a Size / Last used / Name segmented sort (Last used puts the longest-unused first, unknown dates first). While checking: “Checking apps…” and “Reading the apps in /Applications and ~/Applications, their sizes and their leftovers. Nothing is changed.”",
    "One row per app: checkbox, two-letter initials icon, name, a detail line (“Last used 9 months ago · App Store”), size and a Review/Hide row link. Nothing is pre-ticked.",
    "Rows that can’t be ticked and why (engine reasons): “Part of macOS · can’t be removed” (size shown as —, no link), “Quit it first” (running), “Could not check whether it is running”, “Needs an administrator; drag it to the Trash in Finder”, and apps with their own uninstaller show a “Use its uninstaller” tag with an “Open uninstaller” row link.",
    "Review expands to the .app bundle (folder and size) and “Leftovers” — kinds found in ~/Library (Application Support, Caches, Containers, Preferences, Saved State, Logs, HTTPStorages, WebKit, Application Scripts, Cookies) with item count, size and Show in Finder, or “None found in your Library”.",
    "Last row: “Leftovers from removed apps” (found via Spotlight; Group Containers never touched) with its own checkbox; Review lists each bundle id with its own checkbox and Show in Finder. If Spotlight didn’t answer: “Leftovers of removed apps are found with Spotlight, which didn’t answer this time.”",
    "Bar: status “2 apps selected · 6.5 GB” and the one button “Move 2 apps to Trash” (or “Move leftovers to Trash”; disabled “Move to Trash” when nothing is ticked). It opens an in-page confirm: title “Move Video Forge Pro and Meet Lite to the Trash?”, text “Their settings go too. You can put them back from Restore from Trash.”, buttons Cancel / Move to Trash.",
    "Done view: ✓ “6.5 GB moved to Trash” · “Nothing was deleted, so you can still put any of it back.”, a row per app (“Moved to the Trash with its leftovers” or the skip reason), warnings for items left in place, and a “Put items back (Restore from Trash)” link. Moved apps leave the list."
  ]
});

// ---------------------------------------------------------------- Split & join
SPEC({
  id: "file_split_join",
  src: "assets/officekit-file-tools.js:36-44 (PART_SIZES), :929-1004, officekit/engines/engine_file_jobs.py:118 (SplitOptions)",
  lede: "Splits a big file into parts, and checks every part when you join them again. The original is not changed.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files",
    accept: [],
    multiple: false, max: 1,
    zone: "Drop a file here, or choose one",
    links: ["Choose files…"],
    hint: "Join mode: “Drop a split archive here, or choose it”",
    sample: [{ name: "Family-video-2025.mov", meta: "9.6 GB" }]
  },
  fields: [
    { id: "mode", label: "Mode", type: "seg", options: ["Split", "Join"], default: "Split" },
    { id: "partSize", label: "Parts of", type: "select", options: ["4 GB (USB drive, FAT32)", "2 GB (email services)", "100 MB", "25 MB (Gmail attachment)", "Custom size…"], default: "4 GB (USB drive, FAT32)", showIf: { field: "mode", is: "Split" } },
    { id: "customMb", label: "Size in MB", type: "number", default: 100, min: 0.001, max: 4095, step: "any", unit: "MB", showIf: { field: "partSize", is: "Custom size…" } }
  ],
  action: "Split into 3 parts",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Family-video-2025.mov.split.zip",
    meta: "9.6 GB · 3 parts + a SHA-256 checksum for each",
    note: "Next to the part size: “→ 3 parts + a checksum for each”. The parts and their checksums are saved together in one split archive (.zip), so they travel as one file. Saved wherever you choose next. Join: “Joined and verified · saved Family-video-2025.mov (9.6 GB).” — the file is rebuilt only if every part matches its SHA-256.",
    copy: false, download: false, reveal: false
  },
  errors: ["Choose a part size between 1 KB and 4 GB.", "Choose one file to split."],
  custom: null
});

// ---------------------------------------------------------------- Compare
SPEC({
  id: "folder_compare",
  src: "assets/officekit-file-tools.js:500-654, assets/officekit-compare-text.js, officekit/engines/engine_developer.py:244 (compare_json), officekit/routes/developer.py:499-516",
  lede: "Compare text, JSON, files, folders or images. Files are compared by what is inside them, not by name. Nothing is changed.",
  layout: "form",
  tabs: ["Text", "Files & folders", "Images"],
  openOn: "Text",
  input: {
    kind: "two-texts",
    labels: ["Original", "Changed"],
    placeholders: ["Paste the original text", "Paste the changed text"],
    hint: "Up to 1 MB each. JSON is noticed and compared by structure."
  },
  fields: [
    { id: "view", label: "View", type: "seg", options: ["Changes", "Side by side", "As plain text"], default: "Changes" }
  ],
  action: null,
  live: true,
  // compute(values, text): text = [original, changed] (or {a, b}). Line diff (LCS) or, when both parse as JSON, the engine's
  // structural diff: RFC 6901 paths, keys sorted, arrays aligned on canonical values.
  compute: function (v, text) {
    var a = Array.isArray(text) ? text[0] : text && text.a, b = Array.isArray(text) ? text[1] : text && text.b;
    a = String(a || ""); b = String(b || "");
    if (!a && !b) return { kind: "text", text: "Paste two texts to see what changed. JSON is noticed and compared by structure.", copy: false };
    var enc = new TextEncoder(); if (enc.encode(a).length > 1048576 || enc.encode(b).length > 1048576) return { kind: "text", text: "Too large to compare here", copy: false };
    // ponytail: O(n·m) LCS table; the engine uses Myers with an edit budget. Fine for pasted text in a prototype.
    function lcs(x, y) { var n = x.length, m = y.length, t = [], i, j, ops = [];
      for (i = 0; i <= n; i++) t.push(new Array(m + 1).fill(0));
      for (i = n - 1; i >= 0; i--) for (j = m - 1; j >= 0; j--) t[i][j] = x[i] === y[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
      for (i = 0, j = 0; i < n || j < m;) { if (i < n && j < m && x[i] === y[j]) ops.push(["=", i++, j++]); else if (j >= m || (i < n && t[i + 1][j] >= t[i][j + 1])) ops.push(["-", i++, null]); else ops.push(["+", null, j++]); }
      return ops; }
    function json(s) { if (!s.trim()) return undefined; try { return { v: JSON.parse(s) }; } catch (e) { return undefined; } }
    var ja = json(a), jb = json(b);
    if (a && b && ja && jb) {
      var rows = [], M = {};
      var kind = function (x) { return x === null ? "null" : Array.isArray(x) ? "array" : typeof x; };
      var canon = function (x) { return Array.isArray(x) ? "[" + x.map(canon).join(",") + "]" : x && typeof x === "object" ? "{" + Object.keys(x).sort().map(function (k) { return JSON.stringify(k) + ":" + canon(x[k]); }).join(",") + "}" : JSON.stringify(x); };
      var esc = function (k) { return "/" + String(k).replace(/~/g, "~0").replace(/\//g, "~1"); };
      var add = function (p, t) { rows.push([p === "" ? "(root)" : p, t]); };
      var walk = function (p, x, y) {
        if (x === M) return add(p, "added " + canon(y)); if (y === M) return add(p, "removed");
        if (kind(x) !== kind(y)) return add(p, canon(x) + " → " + canon(y));
        if (kind(x) === "object") return Object.keys(Object.assign({}, x, y)).sort().forEach(function (k) { walk(p + esc(k), k in x ? x[k] : M, k in y ? y[k] : M); });
        if (kind(x) === "array") { var rm = [], ins = []; lcs(x.map(canon), y.map(canon)).concat([["=", null, null]]).forEach(function (op) {
          if (op[0] === "-") rm.push(op[1]); else if (op[0] === "+") ins.push(op[2]);
          else { for (var k = 0; k < Math.max(rm.length, ins.length); k++) walk(p + esc(k < rm.length ? rm[k] : ins[k]), k < rm.length ? x[rm[k]] : M, k < ins.length ? y[ins[k]] : M); rm = []; ins = []; } }); return; }
        if (canon(x) !== canon(y)) add(p, canon(x) + " → " + canon(y)); };
      walk("", ja.v, jb.v);
      if (!rows.length) return { kind: "text", text: "No differences. The two JSON texts are equal; key order is ignored.", copy: false };
      return { kind: "table", columns: ["Where", "Change"], rows: rows, meta: rows.length + (rows.length === 1 ? " change" : " changes") + " · Both are JSON · compared by structure, key order ignored", note: "Key order can differ without counting as a change.", copy: true };
    }
    var la = a.split(/\r\n|\r|\n/), lb = b.split(/\r\n|\r|\n/), lines = [], del = 0, ins2 = 0, st = { d: 0, c: 0, i: 0 };
    var flush = function () { var c = Math.min(del, ins2); st.c += c; st.d += del - c; st.i += ins2 - c; del = 0; ins2 = 0; };
    lcs(la, lb).forEach(function (op) { if (op[0] === "=") { flush(); lines.push(["=", la[op[1]]]); } else if (op[0] === "-") { del++; lines.push(["-", la[op[1]]]); } else { ins2++; lines.push(["+", lb[op[2]]]); } });
    flush();
    if (!st.d && !st.c && !st.i) return { kind: "text", text: "No differences. The two texts are the same.", copy: false };
    return { kind: "diff", lines: lines, meta: st.d + " removed · " + st.c + " changed · " + st.i + " added · Compared line by line", copy: true };
  },
  result: {
    kind: "table",
    columns: ["Where", "Change"],
    rows: [["/features/2", "added \"sso\""], ["/plan", "\"basic\" → \"team\""], ["/seats", "5 → 12"], ["/trialEnds", "removed"]],
    meta: "4 changes · Both are JSON · compared by structure, key order ignored",
    note: "Key order can differ without counting as a change. Copy changes copies a patch, or Markdown (chosen in the ⓘ note).",
    copy: true, download: false, reveal: false
  },
  errors: ["Too large to compare here"],
  tabNotes: [
    "Files & folders tab: a Folders / Files segmented toggle beside the tabs, then two drop zones “Folder A” / “Folder B” with “Choose folder A…” / “Choose folder B…” links; the comparison runs as soon as both are chosen.",
    "Folders result: chips Different · Only left · Only right · Same with counts (e.g. 7 · 3 · 1 · 412), a table File | Left | Right (“1.2 MB · 3 Dec 2026” or —), up to 200 rows; status “Compared by content (SHA-256)”; the one button is “Download CSV” (compare-folders.csv).",
    "Images tab opens the Compare images tool. The Text tab is hidden in builds without the developer engines."
  ],
  custom: null
});

// ---------------------------------------------------------------- Compare two files (Compare › Files & folders › Files)
SPEC({
  id: "file_compare",
  src: "assets/officekit-file-tools.js:15 (file_compare -> compare/files), :526-546, :635-654 (compareFilesRender), officekit/engines/engine_file_inspect.py (compare_files)",
  lede: "Check whether two files are identical and see where they first differ, with a bounded text view.",
  layout: "form",
  tabs: ["Text", "Files & folders", "Images"],
  openOn: "Files & folders",
  input: {
    kind: "two-files",
    accept: [],
    labels: ["File A", "File B"],
    zone: "Drop two files to see if they are identical, or where they first differ.",
    links: ["Choose file A…", "Choose file B…"],
    sample: [{ name: "contract-v3.txt", meta: "18.4 KB" }, { name: "contract-v3-signed.txt", meta: "18.6 KB" }]
  },
  fields: [
    { id: "compareMode", label: "Compare", type: "seg", options: ["Folders", "Files"], default: "Files" }
  ],
  action: "Copy result",
  live: false,
  compute: null,
  result: {
    kind: "report",
    sections: [
      { h: "Differ from byte 1,204", items: [["", "File A · File B"], ["Size", "18.4 KB · 18.6 KB"], ["SHA-256", "Differ · Differ"], ["Text encoding", "utf-8 · utf-8"], ["Line endings", "lf · crlf"]] },
      { h: "Differences (side by side)", items: [["- Payment is due within 30 days.", "+ Payment is due within 14 days."], ["- Signed: ____________", "+ Signed: A. Morgan, 12 Dec 2026"]] }
    ],
    note: "Compared by content · nothing is changed. The text view is limited to 2 MB per file; binary files show the bytes from the first difference in hex instead.",
    copy: true, download: false, reveal: false
  },
  errors: ["Choose one file for each side."],
  custom: null
});

// ---------------------------------------------------------------- File inspector and its merged names
SPEC({
  id: "file_inspector",
  src: "assets/officekit-file-tools.js:188-386 (inspectRender 312, checksumMatch 273, photoCard 214), officekit/engines/engine_file_tools.py (inspect_files), officekit/engines/engine_file_inspect.py:50",
  lede: "Reads the file on this Mac and shows what it really is. Nothing is uploaded and the file is not changed.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files",
    accept: [],
    multiple: true,
    zone: "Drop a file here, or choose one",
    links: ["Choose files…", "Choose folder…"],
    hint: "It shows the real type, size, dates, permissions and checksums at once. Drop several files to get a list.",
    sample: [{ name: "IMG_5120.HEIC", meta: "2.8 MB" }]
  },
  fields: [
    { id: "check", label: "Check against", type: "text", placeholder: "Paste the expected checksum" }
  ],
  action: "Copy details",
  live: true,
  compute: function (v) {
    var row = { sha256: "55c64d0fcd6f9d5f7c828093857e3fdfda68478bb4e9bd24d481ef391c7804e8", sha512: "da55032a95da2c04317acdfb550292e84a5035f9fba9c591a42c1a025b8dfd795ccd142f792fe7a13199fb79e93acab6506d1effe64f7cedaf1721a073b723f4", md5: "5ae0c1c8a5260bc7b6648f6fbd115c35" };
    var items = [["Real type", "HEIC image · image/heic"], ["Size", "2,936,012 bytes · 2.8 MB"], ["Created", "14 Nov 2026, 10:32"], ["Modified", "14 Nov 2026, 10:32"], ["Permissions", "You can read and write · 0644"], ["Location", "In the folder you chose · Show in Finder"],
      ["SHA-256", row.sha256], ["SHA-512", row.sha512], ["MD5 · not for security", row.md5]];
    var wanted = String(v.check || "").replace(/[\s:]/g, "").toLowerCase(), verdict = "";
    if (wanted) {
      if ([32, 64, 128].indexOf(wanted.length) < 0 || /[^0-9a-f]/.test(wanted)) verdict = "That doesn’t look like a checksum. Expected 32, 64 or 128 hex characters.";
      else { verdict = "✗ doesn’t match this file’s SHA-256, SHA-512 or MD5";
        [["sha256", "SHA-256"], ["sha512", "SHA-512"], ["md5", "MD5"]].some(function (p) { if (row[p[0]] === wanted) { verdict = "✓ matches " + p[1] + (p[0] === "md5" ? " (not for security)" : ""); return true; } return false; }); }
    }
    return { kind: "kv", items: verdict ? items.concat([["Check against", verdict]]) : items, meta: "Read on this Mac · the file isn’t changed", copy: true, download: false };
  },
  result: {
    kind: "report",
    sections: [
      { h: "Photo", items: [["Taken", "14 Nov 2026, 10:32"], ["Camera", "Apple iPhone 15"], ["Size", "4032 × 3024 · 72 DPI"], ["Location", "Hidden · Show"], ["Colors", "#3b5b7a #c9b79c #e8e2d6 #6f7f52 #2c2a26 · Copy HEX"]] },
      { h: "What it is", items: [["Real type", "HEIC image · image/heic"], ["Size", "2,936,012 bytes · 2.8 MB"], ["Created", "14 Nov 2026, 10:32"], ["Modified", "14 Nov 2026, 10:32"], ["Permissions", "You can read and write · 0644"], ["Location", "In the folder you chose · Show in Finder"]] },
      { h: "Checksums", items: [["SHA-256", "55c64d0fcd6f9d5f7c828093857e3fdfda68478bb4e9bd24d481ef391c7804e8 · Copy"], ["SHA-512", "da55032a95da2c04…a073b723f4 · Copy"], ["MD5 · not for security", "5ae0c1c8a5260bc7b6648f6fbd115c35 · Copy"]] }
    ],
    note: "Photos get a Photo card; the location is read only when you press Show. “Remove location and camera info: Make a clean copy…” opens Resize, convert & compress. Several files show a list on the left.",
    copy: true, download: false, reveal: true
  },
  errors: ["No files found in this selection.", "Direct file access requires the OfficeKit desktop app. No files have been copied."],
  custom: null
});

SPEC({
  id: "file_hash",
  src: "index.html:46 (file_hash -> file_inspector), assets/officekit-file-tools.js:11, :273-281 (checksumMatch), :312-386",
  lede: "Reads the file on this Mac and shows what it really is: SHA-256, SHA-512 and MD5 at once, with a Check against field.",
  layout: "form",
  tabs: null,
  openOn: "File inspector",
  input: {
    kind: "files",
    accept: [],
    multiple: true,
    zone: "Drop a file here, or choose one",
    links: ["Choose files…", "Choose folder…"],
    hint: "It shows the real type, size, dates, permissions and checksums at once. Drop several files to get a list.",
    sample: [{ name: "Setup-Installer.dmg", meta: "212.6 MB" }]
  },
  fields: [
    { id: "check", label: "Check against", type: "text", placeholder: "Paste the expected checksum", help: "Matches SHA-256, SHA-512 or MD5; spaces and colons are ignored." }
  ],
  action: "Copy details",
  live: true,
  compute: function (v) {
    var row = { sha256: "9c0d294c05fc1d88d698034609bb81c0c69196327594e4c69d2915c80fd9850c", sha512: "b77fe2d86fbc5bd116d6a073eb447e76a74add3fa0d0b801f97535963241be3cdce1dbcaed603b78f020d0845b2d4bfc892ceb2a7d1c8f1d98abc4812ef5af21", md5: "97384261b8bbf966df16e5ad509922db" };
    var items = [["SHA-256", row.sha256], ["SHA-512", row.sha512], ["MD5 · not for security", row.md5], ["Real type", "Apple disk image · application/x-apple-diskimage"], ["Size", "222,931,149 bytes · 212.6 MB"]];
    var wanted = String(v.check || "").replace(/[\s:]/g, "").toLowerCase(), verdict = "";
    if (wanted) {
      if ([32, 64, 128].indexOf(wanted.length) < 0 || /[^0-9a-f]/.test(wanted)) verdict = "That doesn’t look like a checksum. Expected 32, 64 or 128 hex characters.";
      else { verdict = "✗ doesn’t match this file’s SHA-256, SHA-512 or MD5";
        [["sha256", "SHA-256"], ["sha512", "SHA-512"], ["md5", "MD5"]].some(function (p) { if (row[p[0]] === wanted) { verdict = "✓ matches " + p[1] + (p[0] === "md5" ? " (not for security)" : ""); return true; } return false; }); }
    }
    return { kind: "kv", items: verdict ? [["Check against", verdict]].concat(items) : items, meta: "Read on this Mac · the file isn’t changed", copy: true, download: false };
  },
  result: {
    kind: "kv",
    items: [["Check against", "✓ matches SHA-256"], ["SHA-256", "9c0d294c05fc1d88d698034609bb81c0c69196327594e4c69d2915c80fd9850c"], ["SHA-512", "b77fe2d86fbc5bd1…4812ef5af21"], ["MD5 · not for security", "97384261b8bbf966df16e5ad509922db"], ["Real type", "Apple disk image · application/x-apple-diskimage"], ["Size", "222,931,149 bytes · 212.6 MB"]],
    note: "Each checksum row has its own Copy link. There is no algorithm choice: all three are computed together.",
    copy: true, download: false, reveal: true
  },
  errors: ["That doesn’t look like a checksum. Expected 32, 64 or 128 hex characters.", "✗ doesn’t match this file’s SHA-256, SHA-512 or MD5"],
  custom: null
});

SPEC({
  id: "file_type",
  src: "index.html:46 (file_type -> file_inspector), assets/officekit-file-tools.js:11, :282-311 (inspectFixExtension), :340-345, officekit/engines/engine_file_tools.py:32 (_suggested_extension)",
  lede: "Reads the file on this Mac and shows what it really is, and says when the name’s extension doesn’t match.",
  layout: "form",
  tabs: null,
  openOn: "File inspector",
  input: {
    kind: "files",
    accept: [],
    multiple: true,
    zone: "Drop a file here, or choose one",
    links: ["Choose files…", "Choose folder…"],
    hint: "It shows the real type, size, dates, permissions and checksums at once. Drop several files to get a list.",
    sample: [{ name: "invoice-0412.pdf", meta: "186.2 KB" }, { name: "logo.png", meta: "24.1 KB" }, { name: "minutes.docx", meta: "38.7 KB" }]
  },
  fields: [
    { id: "check", label: "Check against", type: "text", placeholder: "Paste the expected checksum" }
  ],
  action: "Copy details",
  live: false,
  compute: null,
  result: {
    kind: "kv",
    items: [["Real type", "PNG image · image/png"], ["", "Name says .pdf · doesn’t match · Rename to .png…"], ["Size", "190,668 bytes · 186.2 KB"], ["Created", "3 Dec 2026, 14:08"], ["Modified", "3 Dec 2026, 14:08"], ["Permissions", "You can read and write · 0644"], ["SHA-256", "52d6e3de4fa0dcc29946695f93940c3e7f26f30e1e39f4b1a49ad98839112786"]],
    meta: "invoice-0412.pdf · 186.2 KB · 3 files",
    note: "“Rename to .png…” asks you to choose the same file again with write access, then renames it (“Renamed to invoice-0412.png.”). With several files a list on the left picks which one is shown.",
    copy: true, download: false, reveal: true
  },
  errors: ["Choose invoice-0412.pdf again to rename it.", "A file named invoice-0412.png already exists here."],
  custom: null
});

SPEC({
  id: "file_info",
  src: "index.html:46 (file_info -> file_inspector), assets/officekit-file-tools.js:11, :312-386",
  lede: "Reads the file on this Mac and shows its real type, size, dates and permissions.",
  layout: "form",
  tabs: null,
  openOn: "File inspector",
  input: {
    kind: "files",
    accept: [],
    multiple: true,
    zone: "Drop a file here, or choose one",
    links: ["Choose files…", "Choose folder…"],
    hint: "It shows the real type, size, dates, permissions and checksums at once. Drop several files to get a list.",
    sample: [{ name: "meeting-notes.txt", meta: "6.3 KB" }, { name: "budget-2027.xlsx", meta: "212.4 KB" }]
  },
  fields: [
    { id: "check", label: "Check against", type: "text", placeholder: "Paste the expected checksum" }
  ],
  action: "Copy details",
  live: false,
  compute: null,
  result: {
    kind: "kv",
    items: [["Real type", "Plain text · text/plain"], ["Size", "6,451 bytes · 6.3 KB"], ["Created", "2 Dec 2026, 09:05"], ["Modified", "16 Dec 2026, 17:42"], ["Permissions", "You can read · 0444"], ["Location", "In the folder you chose · Show in Finder"], ["SHA-256", "ab5aa97074c454a0632057e704220d9a6678fbf773a0a5806fc09b8173b07309"], ["MD5 · not for security", "4358b5009c67d0e31d7fbf1663fcd3bf"]],
    meta: "meeting-notes.txt · 6.3 KB · 2 files",
    note: "Copy details copies every line (name, real type, size, dates, permissions, all three checksums). Links in a chosen folder are counted (“1 link not followed.”), not read.",
    copy: true, download: false, reveal: true
  },
  errors: ["No files found in this selection."],
  custom: null
});

// ---------------------------------------------------------------- Find files and its merged names
SPEC({
  id: "find_files",
  src: "assets/officekit-file-tools.js:388-498 (FIND_CHIPS 390, AGE_CHOICES 45), officekit/engines/engine_file_tools.py:20-30, :96-160",
  lede: "Searches one folder in a single pass. It only lists what it finds: nothing is moved or deleted. App packages are skipped and links are not followed.",
  layout: "form",
  tabs: ["Not opened in", "Empty files", "Empty folders", "Broken links", "Wrong extension", "Modified between…"],
  openOn: "Not opened in",
  input: {
    kind: "folder",
    zone: "Drop a folder here, or choose one",
    links: ["Choose folder…"],
    hint: "Choose a folder once. OfficeKit looks for every kind of file here at the same time.",
    sample: [{ name: "Projects", meta: "4,812 files" }]
  },
  fields: [
    { id: "age", label: "Not opened in", type: "select", options: ["1 month", "3 months", "6 months", "1 year", "2 years"], default: "1 year", showIf: { field: "tab", is: "Not opened in" } },
    { id: "from", label: "From", type: "date", showIf: { field: "tab", is: "Modified between…" } },
    { id: "to", label: "To", type: "date", help: "Uses this Mac’s time zone, both days included.", showIf: { field: "tab", is: "Modified between…" } }
  ],
  action: "Copy list",
  live: true,
  compute: null,
  result: {
    kind: "table",
    columns: ["Name", "Folder", "Last opened"],
    rows: [["kickoff-deck-2023.key", "Projects/Archive", "9 Feb 2024"], ["site-photos-raw.zip", "Projects/Harbour", "21 Jun 2024"], ["draft-v1.docx", "Projects/Harbour/Docs", "2 Aug 2024"], ["vendor-quotes.xlsx", "Projects/Old bids", "15 Oct 2024"], ["notes.md", "—", "28 Nov 2024"]],
    meta: "Projects · 4,812 files · chips: Not opened in 1 year 37 · Empty files 12 · Empty folders 9 · Broken links 3 · Wrong extension 5",
    note: "Review only · nothing is moved or deleted. Each row has a Show in Finder link; up to 200 rows show and Copy list copies all names. Each list is limited to 2,000 rows; the counts are complete.",
    copy: true, download: false, reveal: true
  },
  errors: ["The start date is after the end date.", "Choose a start or end date."],
  custom: null
});

SPEC({
  id: "file_age_finder",
  src: "index.html:47 (file_age_finder -> find_files), assets/officekit-file-tools.js:12 (opens chip 'old'), :388-498",
  lede: "Searches one folder in a single pass and lists files by when they were last opened, or modified between two dates. Nothing is moved or deleted.",
  layout: "form",
  tabs: ["Not opened in", "Empty files", "Empty folders", "Broken links", "Wrong extension", "Modified between…"],
  openOn: "Not opened in",
  input: {
    kind: "folder",
    zone: "Drop a folder here, or choose one",
    links: ["Choose folder…"],
    hint: "Choose a folder once. OfficeKit looks for every kind of file here at the same time.",
    sample: [{ name: "Documents", meta: "12,406 files" }]
  },
  fields: [
    { id: "age", label: "Not opened in", type: "select", options: ["1 month", "3 months", "6 months", "1 year", "2 years"], default: "1 year", showIf: { field: "tab", is: "Not opened in" } },
    { id: "from", label: "From", type: "date", default: "2025-01-01", showIf: { field: "tab", is: "Modified between…" } },
    { id: "to", label: "To", type: "date", default: "2025-03-31", help: "Uses this Mac’s time zone, both days included.", showIf: { field: "tab", is: "Modified between…" } }
  ],
  action: "Copy list",
  live: true,
  compute: null,
  result: {
    kind: "table",
    columns: ["Name", "Folder", "Modified"],
    rows: [["Q1-report.pdf", "Documents/Reports", "14 Jan 2025"], ["receipts-feb.zip", "Documents/Finance", "3 Mar 2025"], ["team-offsite.pptx", "Documents/Events", "20 Mar 2025"], ["lease-renewal.docx", "Documents/Home", "28 Mar 2025"]],
    meta: "Documents · 12,406 files · Modified between… 4",
    note: "Review only · nothing is moved or deleted. Only the modified date is offered for a range; the “Not opened in” chip uses the last-opened date.",
    copy: true, download: false, reveal: true
  },
  errors: ["The start date is after the end date.", "Choose a start or end date."],
  custom: null
});

SPEC({
  id: "empty_file_finder",
  src: "index.html:47 (empty_file_finder -> find_files), assets/officekit-file-tools.js:12 (opens chip 'empty-files'), :413",
  lede: "Searches one folder in a single pass and lists zero-byte files for review. Nothing is moved or deleted.",
  layout: "form",
  tabs: ["Not opened in", "Empty files", "Empty folders", "Broken links", "Wrong extension", "Modified between…"],
  openOn: "Empty files",
  input: {
    kind: "folder",
    zone: "Drop a folder here, or choose one",
    links: ["Choose folder…"],
    hint: "Choose a folder once. OfficeKit looks for every kind of file here at the same time.",
    sample: [{ name: "Projects", meta: "4,812 files" }]
  },
  fields: [],
  action: "Copy list",
  live: true,
  compute: null,
  result: {
    kind: "table",
    columns: ["Name", "Folder", "Modified"],
    rows: [[".gitkeep", "Projects/Harbour/assets", "4 Apr 2025"], ["output.log", "Projects/Harbour/build", "18 Nov 2026"], ["TODO.txt", "Projects/Archive", "9 Jan 2024"], ["placeholder.md", "Projects/Site/docs", "30 Jul 2025"]],
    meta: "Projects · 4,812 files · Empty files 12",
    note: "Review only · nothing is moved or deleted. App packages are skipped and links are not followed.",
    copy: true, download: false, reveal: true
  },
  errors: ["Nothing found."],
  custom: null
});

SPEC({
  id: "empty_folder_finder",
  src: "index.html:47 (empty_folder_finder -> find_files), assets/officekit-file-tools.js:12 (opens chip 'empty-folders'), :414, officekit/engines/engine_file_inspect.py (empty_folders)",
  lede: "Searches one folder in a single pass and lists empty folders for review. Nothing is moved or deleted.",
  layout: "form",
  tabs: ["Not opened in", "Empty files", "Empty folders", "Broken links", "Wrong extension", "Modified between…"],
  openOn: "Empty folders",
  input: {
    kind: "folder",
    zone: "Drop a folder here, or choose one",
    links: ["Choose folder…"],
    hint: "Choose a folder once. OfficeKit looks for every kind of file here at the same time.",
    sample: [{ name: "Projects", meta: "4,812 files" }]
  },
  fields: [],
  action: "Copy list",
  live: true,
  compute: null,
  result: {
    kind: "table",
    columns: ["Name", "Folder"],
    rows: [["exports", "Projects/Harbour"], ["old-renders", "Projects/Harbour/media"], ["tmp", "Projects/Site"], ["New Folder", "Projects/Archive"], ["2023", "Projects/Archive/invoices"]],
    meta: "Projects · 4,812 files · Empty folders 9",
    note: "Review only · nothing is moved or deleted. Each row has a Show in Finder link.",
    copy: true, download: false, reveal: true
  },
  errors: ["Nothing found."],
  custom: null
});

SPEC({
  id: "symlink_inspector",
  src: "index.html:47 (symlink_inspector -> find_files), assets/officekit-file-tools.js:13 (opens chip 'links'), :415",
  lede: "Searches one folder in a single pass and lists broken links with where each one points. Links are not followed.",
  layout: "form",
  tabs: ["Not opened in", "Empty files", "Empty folders", "Broken links", "Wrong extension", "Modified between…"],
  openOn: "Broken links",
  input: {
    kind: "folder",
    zone: "Drop a folder here, or choose one",
    links: ["Choose folder…"],
    hint: "Choose a folder once. OfficeKit looks for every kind of file here at the same time.",
    sample: [{ name: "Projects", meta: "4,812 files" }]
  },
  fields: [],
  action: "Copy list",
  live: true,
  compute: null,
  result: {
    kind: "table",
    columns: ["Name", "Points to"],
    rows: [["Projects/Harbour/latest-build", "../build/2025-06-02"], ["Projects/Site/node", "/usr/local/bin/node18"], ["Projects/Archive/shared", "/Volumes/Backup/shared"]],
    meta: "Projects · 4,812 files · Broken links 3",
    note: "Review only · nothing is moved or deleted. Only broken links are listed (working links are not); there is no Show in Finder for a link.",
    copy: true, download: false, reveal: false
  },
  errors: ["Nothing found."],
  custom: null
});

// ---------------------------------------------------------------- ZIP & archives and its merged names
SPEC({
  id: "archive_manager",
  src: "assets/officekit-file-tools.js:656-793 (zipRender 745), officekit/engines/engine_archive_manager.py:10-80 (formats, capabilities), officekit/engines/engine_file_jobs.py:123-140",
  lede: "Makes a new ZIP or extracts into a new folder. The files you chose and the archive are never changed.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files",
    accept: [],
    multiple: true,
    zone: "Drop files or folders here, or choose them",
    links: ["Choose files…", "Choose folder…"],
    hint: "What you drop picks the mode: an archive opens so you can browse, pick and extract; files or folders make a ZIP. The toggle switches by hand.",
    sample: [{ name: "Brief.docx", meta: "84.0 KB" }, { name: "Site-photos", meta: "folder · 46 files" }, { name: "Budget-2027.xlsx", meta: "212.4 KB" }]
  },
  fields: [
    { id: "mode", label: "Mode", type: "seg", options: ["Make a ZIP", "Open an archive"], default: "Make a ZIP" },
    { id: "zipName", label: "Make ZIP of 3 items", type: "text", default: "archive", maxLength: 100, help: "Saved wherever you choose next. The files you picked are not changed.", showIf: { field: "mode", is: "Make a ZIP" } }
  ],
  action: "Make ZIP",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "archive.zip",
    meta: "48.2 MB",
    note: "Status after saving: “Saved archive.zip · 48.2 MB. Originals unchanged.” A Cancel link sits in the status line while it runs. Only ZIP can be made.",
    copy: false, download: false, reveal: false
  },
  errors: ["SITX files aren’t supported yet. OfficeKit can’t open or extract this format. Choose a supported archive such as ZIP, 7z, or TAR.", "This file couldn’t be opened as an archive."],
  custom: null
});

SPEC({
  id: "zip_create",
  src: "index.html:48 (zip_create -> archive_manager), assets/officekit-file-tools.js:16 (opens mode 'make'), :677-735, :770-777",
  lede: "Makes a new ZIP of the files and folders you pick. The files you chose are never changed.",
  layout: "form",
  tabs: null,
  openOn: "Make a ZIP",
  input: {
    kind: "files",
    accept: [],
    multiple: true,
    zone: "Drop files or folders here, or choose them",
    links: ["Choose files…", "Choose folder…"],
    sample: [{ name: "Quarterly-report.pdf", meta: "3.6 MB" }]
  },
  fields: [
    { id: "mode", label: "Mode", type: "seg", options: ["Make a ZIP", "Open an archive"], default: "Make a ZIP" },
    { id: "zipName", label: "Make ZIP of 1 item", type: "text", default: "Quarterly-report", maxLength: 100, help: "Saved wherever you choose next. The files you picked are not changed.", showIf: { field: "mode", is: "Make a ZIP" } }
  ],
  action: "Make ZIP",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Quarterly-report.zip",
    meta: "3.1 MB",
    note: "“Saved Quarterly-report.zip · 3.1 MB. Originals unchanged.” One item suggests its own name; several suggest “archive”. “.zip” is added for you and / \\ : are replaced with -.",
    copy: false, download: false, reveal: false
  },
  errors: ["The destination could not be chosen."],
  custom: null
});

SPEC({
  id: "zip_extract",
  src: "index.html:48 (zip_extract -> archive_manager), assets/officekit-file-tools.js:16 (opens mode 'open'), :658-676, :714-726, :751-790, officekit/engines/engine_file_jobs.py:127 (ArchiveExtractOptions)",
  lede: "Opens an archive so you can pick entries and extract them into a new folder you choose. The archive isn’t changed.",
  layout: "form",
  tabs: null,
  openOn: "Open an archive",
  input: {
    kind: "files",
    accept: [".zip", ".7z", ".rar", ".tar", ".gz", ".bz2", ".xz", ".iso", ".dmg", ".cab", ".cpio", ".wim", ".xar", ".arj", ".lzh", ".z", ".tar.gz", ".tgz"],
    multiple: false, max: 1,
    zone: "Drop an archive here, or choose one",
    links: ["Choose files…", "Choose folder…"],
    sample: [{ name: "Client-handover.zip", meta: "14 entries · ZIP" }]
  },
  fields: [
    { id: "mode", label: "Mode", type: "seg", options: ["Make a ZIP", "Open an archive"], default: "Open an archive" }
  ],
  action: "Extract 14 files",
  live: false,
  compute: null,
  result: {
    kind: "table",
    columns: ["☑", "Name", "Size"],
    rows: [["☑", "📁 Client-handover", "—"], ["☑", "Client-handover/Contract.pdf", "1.2 MB"], ["☑", "Client-handover/Floor-plan.png", "3.8 MB"], ["☑", "Client-handover/Invoices/INV-1042.pdf", "96.4 KB"], ["☑", "Client-handover/Invoices/INV-1043.pdf", "98.1 KB"], ["☑", "Client-handover/Keys.txt", "412 bytes"]],
    meta: "14 of 14 selected · extracts into a new folder you choose",
    note: "Untick entries to extract only some (the button becomes “Extract 3 files”). Done: “Extracted into Client-handover. The archive wasn’t changed.” Archives with more than 500 entries list the first 500 and extract everything.",
    copy: false, download: false, reveal: false
  },
  errors: ["Browsing TAR-GZ is available, but extraction is not currently supported for this format.", "This file couldn’t be opened as an archive."],
  custom: null
});

SPEC({
  id: "archive_inspector",
  src: "index.html:48 (archive_inspector -> archive_manager), assets/officekit-file-tools.js:16 (opens mode 'open'), :658-676, :751-770",
  lede: "Browse an archive’s entries and sizes without extracting it; extract the ones you pick into a new folder if you want.",
  layout: "form",
  tabs: null,
  openOn: "Open an archive",
  input: {
    kind: "files",
    accept: [".zip", ".7z", ".rar", ".tar", ".gz", ".bz2", ".xz", ".iso", ".dmg", ".cab", ".cpio", ".wim", ".xar", ".tar.gz", ".tgz", ".zipx", ".exe"],
    multiple: false, max: 1,
    zone: "Drop an archive here, or choose one",
    links: ["Choose files…", "Choose folder…"],
    sample: [{ name: "site-backup.7z", meta: "9 entries · 7Z" }]
  },
  fields: [
    { id: "mode", label: "Mode", type: "seg", options: ["Make a ZIP", "Open an archive"], default: "Open an archive" }
  ],
  action: "Extract 9 files",
  live: false,
  compute: null,
  result: {
    kind: "table",
    columns: ["☑", "Name", "Size"],
    rows: [["☑", "📁 public", "—"], ["☑", "public/index.html", "14.2 KB"], ["☑", "public/styles.css", "38.6 KB"], ["☑", "public/app.js", "212.9 KB"], ["☑", "📁 public/images", "—"], ["☑", "public/images/hero.jpg", "1.4 MB"], ["☑", "database.sql", "6.7 MB"]],
    meta: "site-backup.7z · 9 entries · 7Z",
    note: "Browsing lists names and sizes only; nothing is extracted until you press the button. Some formats (.tar.gz, .tgz, .zipx, .exe) can be browsed but not extracted; the button is then disabled.",
    copy: false, download: false, reveal: false
  },
  errors: ["Browsing TAR-GZ is available, but extraction is not currently supported for this format.", "This file couldn’t be opened as an archive."],
  custom: null
});

// ---------------------------------------------------------------- Restore from Trash
SPEC({
  id: "trash_restore",
  src: "assets/officekit-files.js:95-330 (officekitTrashRender 316, officekitTrashRow 241, officekitTrashApply 179), src-tauri/src/workspace_native.rs:2278-2356 (dialog copy)",
  lede: "Put back files and folders that OfficeKit moved to Trash.",
  layout: "form",
  tabs: null,
  input: { kind: "none", hint: "Loads on open: everything OfficeKit moved to the Trash in the last 30 days (up to 10,000 entries). Restorable items start ticked." },
  fields: [],
  action: "Restore selected",
  live: false,
  compute: null,
  result: {
    kind: "table",
    columns: ["", "Item", "Original folder", "Moved", "Size", "State", ""],
    rows: [
      ["☑", "Holiday-2025.mov", "~/Downloads", "16/12/2026, 14:02", "1.2 GB", "Restorable", "Forget"],
      ["☑", "Brochure-final.pptx", "~/Desktop", "16/12/2026, 14:02", "18.6 MB", "Restorable", "Forget"],
      ["☑", "Meet Lite.app", "/Applications", "15/12/2026, 09:47", "398.3 MB", "Restorable", "Forget"],
      ["☐", "Site-plans", "~/Documents/Work", "11/12/2026, 18:20", "64.0 MB", "Name taken", "Restore to… · Forget"],
      ["☐", "notes-old.txt", "~/Projects/Archive", "2/12/2026, 11:05", "6.3 KB", "Folder changed", "Restore to… · Forget"],
      ["", "IMG_5121.HEIC", "~/Pictures", "28/11/2026, 20:31", "1.4 MB", "Not in Trash", "Forget"]
    ],
    meta: "6 items moved by OfficeKit in the last 30 days · 3 selected",
    note: "Bar status “3 selected · 1.6 GB”. Restore selected opens a macOS dialog “Restore 3 items?” — “They go back to their original folders. Nothing is replaced: if a name is taken, that item is skipped.” then one “name → folder” line each, with Restore / Cancel. Result: “3 restored to their original folders · 1.6 GB”, Item | Restored to | Result (Restored · Show in Finder, or Skipped with the reason); the button becomes Done.",
    copy: false, download: false, reveal: true
  },
  errors: ["The Trash list could not be loaded. Try again.", "Name taken. Nothing was replaced."],
  custom: null,
  tabNotes: [
    "Below the list: “OfficeKit keeps a private list of what it moves to Trash, so you can put items back for 30 days. The list stays on this Mac.” with a “What is kept” link that expands the full privacy note.",
    "Name taken / Folder changed rows have their checkbox disabled (tooltip “Use Restore to… for this item”); Restore to… picks a folder with the macOS chooser. Not in Trash rows have no checkbox.",
    "Forget asks natively “Forget “name”?” — “OfficeKit removes it from this list. The item stays in Trash, and you can still drag it out yourself in Finder.”",
    "Empty state: “Nothing to restore.” · “Items OfficeKit moves to Trash from Duplicate finder or Storage cleanup appear here for 30 days.”"
  ]
});
