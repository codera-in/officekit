// Image batch specs, read from the OfficeKit code (2026-12-18).
// Layout note: tool-layout.js gives tabs other than screenshot/converter/calculators the layout "wide" (image-batch,
// image-tools, developer, workspace). "wide" is written here where the code says so.

// ---------------------------------------------------------------- Resize, convert & compress and its entry steps
SPEC({
  id: "image_batch",
  src: "assets/officekit-image-batch.js:17-48,150-330; officekit/engines/engine_image_batch.py:39-260; engine_file_jobs.py:474-505",
  lede: "Every step runs in order on each photo in one pass, so you get one saved copy, not three. Copies go into a new folder; the originals are never changed.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true, min: 1, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.",
    sample: [
      { name: "IMG_0412.HEIC", meta: "3024 × 4032 · 2.8 MB" },
      { name: "IMG_0415.HEIC", meta: "4032 × 3024 · 3.1 MB" },
      { name: "beach-sunset.jpg", meta: "4000 × 3000 · 5.4 MB" }
    ]
  },
  fields: [
    { id: "preset", label: "Presets", type: "seg", options: ["Smaller for email", "For the web (WebP)", "Instagram 1080", "Print 300 DPI"], default: "Smaller for email", help: "Changing any step makes it \"My settings\", remembered for next time." },
    { id: "max_edge", label: "Resize · Fit within", type: "select", options: ["800 px", "1080 px", "1280 px", "1600 px", "1920 px", "2560 px", "3840 px"], default: "1600 px", help: "never enlarge" },
    { id: "format", label: "Format · Save as", type: "select", options: ["JPEG", "PNG", "WebP"], default: "JPEG", help: "HEIC isn’t opened by every email app" },
    { id: "quality", label: "Compress · Quality", type: "select", options: ["60", "70", "80", "85", "90", "95"], default: "80", help: "looks the same, much smaller (JPEG and WebP)" },
    { id: "strip", label: "Remove location & camera info", type: "toggle", default: true, help: "GPS location, camera and phone details are left out of the copies" },
    { id: "add", label: "+ Add a step", type: "select", options: ["Rotate & flip", "Black & white", "Brightness & colour", "Border & corners", "DPI"], help: "Steps run in the order shown; each step can be used once." }
  ],
  action: "Save 3 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 3 photos · 11.3 MB → 1.1 MB in “Holiday (smaller)”. Originals unchanged.",
    items: [
      { t: "IMG_0412.HEIC → IMG_0412.jpg", s: "2.8 MB → 356 KB · 1200 × 1600" },
      { t: "IMG_0415.HEIC → IMG_0415.jpg", s: "3.1 MB → 372 KB · 1600 × 1200" },
      { t: "beach-sunset.jpg → beach-sunset.jpg", s: "5.4 MB → 418 KB · 1600 × 1200" }
    ],
    note: "Before saving, the bar reads “11.3 MB → about 1.1 MB · saved to a new folder next to the originals · Change…”, measured on up to 3 photos. The centre shows Before and After of the selected photo.",
    copy: false, download: false, reveal: false
  },
  errors: ["No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files.", "That is more than 500 photos. Choose a smaller batch."],
  custom: "img-batch",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_converter",
  src: "index.html:15421 (routes to image-batch batch:convert); assets/officekit-image-batch.js:41-43,268-270",
  lede: "Save a batch of photos as JPEG, PNG or WebP in a new folder; the originals are never changed.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true, min: 1, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.",
    sample: [
      { name: "IMG_0412.HEIC", meta: "3024 × 4032 · 2.8 MB" },
      { name: "IMG_0415.HEIC", meta: "4032 × 3024 · 3.1 MB" },
      { name: "scan-receipt.png", meta: "1700 × 2200 · 1.9 MB" }
    ]
  },
  fields: [
    { id: "preset", label: "Presets", type: "seg", options: ["Smaller for email", "For the web (WebP)", "Instagram 1080", "Print 300 DPI", "My settings"], default: "My settings", help: "Opens with only the Format step; a preset replaces the steps." },
    { id: "format", label: "Format · Save as", type: "select", options: ["JPEG", "PNG", "WebP"], default: "JPEG", help: "HEIC isn’t opened by every email app" },
    { id: "add", label: "+ Add a step", type: "select", options: ["Resize", "Compress", "Remove location & camera info", "Rotate & flip", "Black & white", "Brightness & colour", "Border & corners", "DPI"], help: "Steps run in the order shown; each step can be used once." }
  ],
  action: "Save 3 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 3 photos · 7.8 MB → 5.6 MB in “Downloads (edited)”. Originals unchanged.",
    items: [
      { t: "IMG_0412.HEIC → IMG_0412.jpg", s: "2.8 MB → 2.1 MB · 3024 × 4032" },
      { t: "IMG_0415.HEIC → IMG_0415.jpg", s: "3.1 MB → 2.3 MB · 4032 × 3024" },
      { t: "scan-receipt.png → scan-receipt.jpg", s: "1.9 MB → 1.2 MB · 1700 × 2200" }
    ],
    note: "Copies go into a new folder next to the originals, or where you pick with Change… in the bar.",
    copy: false, download: false, reveal: false
  },
  errors: ["No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files.", "HEIC photos can only be opened on a Mac."],
  custom: "img-batch",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_resize",
  src: "index.html:15423 (image-batch batch:resize); assets/officekit-image-batch.js:28,41-43,264-265; engine_image_batch.py:57",
  lede: "Make a batch of photos fit within a longest side, keeping proportions and never enlarging; copies go into a new folder.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true, min: 1, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.",
    sample: [
      { name: "office-front.jpg", meta: "6000 × 4000 · 8.2 MB" },
      { name: "team-day.jpg", meta: "4032 × 3024 · 4.6 MB" },
      { name: "logo-wall.png", meta: "1200 × 800 · 1.1 MB" }
    ]
  },
  fields: [
    { id: "preset", label: "Presets", type: "seg", options: ["Smaller for email", "For the web (WebP)", "Instagram 1080", "Print 300 DPI", "My settings"], default: "My settings", help: "Opens with only the Resize step." },
    { id: "max_edge", label: "Resize · Fit within", type: "select", options: ["800 px", "1080 px", "1280 px", "1600 px", "1920 px", "2560 px", "3840 px"], default: "1600 px", help: "never enlarge" },
    { id: "add", label: "+ Add a step", type: "select", options: ["Format", "Compress", "Remove location & camera info", "Rotate & flip", "Black & white", "Brightness & colour", "Border & corners", "DPI"] }
  ],
  action: "Save 3 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 3 photos · 13.9 MB → 2.4 MB in “Site photos (smaller)”. Originals unchanged.",
    items: [
      { t: "office-front.jpg", s: "6000 × 4000 → 1600 × 1067 · 8.2 MB → 640 KB" },
      { t: "team-day.jpg", s: "4032 × 3024 → 1600 × 1200 · 4.6 MB → 702 KB" },
      { t: "logo-wall.png", s: "1200 × 800 kept (never enlarged) · 1.1 MB → 1.1 MB" }
    ],
    note: "A photo already smaller than the size is not enlarged.",
    copy: false, download: false, reveal: false
  },
  errors: ["That is more than 500 photos. Choose a smaller batch.", "This image is too large to process."],
  custom: "img-batch",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_compress",
  src: "index.html:15453 (image-batch batch:compress); assets/officekit-image-batch.js:29,41-43,270",
  lede: "Make photos smaller with a quality setting; copies go into a new folder and the originals stay unchanged.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true, min: 1, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.",
    sample: [
      { name: "kitchen-01.jpg", meta: "4032 × 3024 · 4.8 MB" },
      { name: "kitchen-02.jpg", meta: "4032 × 3024 · 5.1 MB" },
      { name: "floorplan.webp", meta: "2400 × 1800 · 1.6 MB" }
    ]
  },
  fields: [
    { id: "preset", label: "Presets", type: "seg", options: ["Smaller for email", "For the web (WebP)", "Instagram 1080", "Print 300 DPI", "My settings"], default: "My settings", help: "Opens with only the Compress step." },
    { id: "quality", label: "Compress · Quality", type: "select", options: ["60", "70", "80", "85", "90", "95"], default: "80", help: "looks the same, much smaller (JPEG and WebP)" },
    { id: "add", label: "+ Add a step", type: "select", options: ["Resize", "Format", "Remove location & camera info", "Rotate & flip", "Black & white", "Brightness & colour", "Border & corners", "DPI"] }
  ],
  action: "Save 3 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 3 photos · 11.5 MB → 3.6 MB in “Listing (smaller)”. Originals unchanged.",
    items: [
      { t: "kitchen-01.jpg", s: "4.8 MB → 1.5 MB" },
      { t: "kitchen-02.jpg", s: "5.1 MB → 1.6 MB" },
      { t: "floorplan.webp", s: "1.6 MB → 512 KB" }
    ],
    note: "Quality applies to JPEG and WebP. Add a Resize step to make them much smaller.",
    copy: false, download: false, reveal: false
  },
  errors: ["No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files."],
  custom: "img-batch",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_rotate_flip",
  src: "assets/officekit-slice-image.js:10 (image-batch batch:rotate); assets/officekit-image-batch.js:42,273-275; engine_image_batch.py:163-167",
  lede: "Turn photos 90°, 180° or 270° and flip them left–right or top–bottom, in one pass over a batch.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true, min: 1, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.",
    sample: [
      { name: "whiteboard-1.jpg", meta: "4032 × 3024 · 3.9 MB" },
      { name: "whiteboard-2.jpg", meta: "4032 × 3024 · 4.1 MB" }
    ]
  },
  fields: [
    { id: "preset", label: "Presets", type: "seg", options: ["Smaller for email", "For the web (WebP)", "Instagram 1080", "Print 300 DPI", "My settings"], default: "My settings", help: "Opens with only the Rotate & flip step." },
    { id: "turn", label: "Rotate & flip · Turn", type: "select", options: ["None", "90° right", "180°", "90° left"], default: "90° right" },
    { id: "flip", label: "Flip", type: "select", options: ["None", "Left–right", "Top–bottom"], default: "None" },
    { id: "add", label: "+ Add a step", type: "select", options: ["Resize", "Format", "Compress", "Remove location & camera info", "Black & white", "Brightness & colour", "Border & corners", "DPI"] }
  ],
  action: "Save 2 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 2 photos · 8.0 MB → 7.8 MB in “Workshop (edited)”. Originals unchanged.",
    items: [
      { t: "whiteboard-1.jpg", s: "4032 × 3024 → 3024 × 4032 · 3.9 MB → 3.8 MB" },
      { t: "whiteboard-2.jpg", s: "4032 × 3024 → 3024 × 4032 · 4.1 MB → 4.0 MB" }
    ],
    note: "The photo’s own orientation is applied first and the orientation tag is reset.",
    copy: false, download: false, reveal: false
  },
  errors: ["The photos could not be processed. Review the selection and try again."],
  custom: "img-batch",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_grayscale",
  src: "assets/officekit-slice-image.js:13 (image-batch batch:grayscale); assets/officekit-image-batch.js:42,276-277",
  lede: "Make a batch of photos black and white, keeping any transparency; copies go into a new folder.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true, min: 1, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.",
    sample: [
      { name: "portrait-anna.jpg", meta: "3000 × 4000 · 3.2 MB" },
      { name: "badge-icon.png", meta: "512 × 512 · 84 KB" }
    ]
  },
  fields: [
    { id: "preset", label: "Presets", type: "seg", options: ["Smaller for email", "For the web (WebP)", "Instagram 1080", "Print 300 DPI", "My settings"], default: "My settings", help: "Opens with only the Black & white step." },
    { id: "bw", label: "Black & white", type: "toggle", default: true, help: "keeps transparency" },
    { id: "add", label: "+ Add a step", type: "select", options: ["Resize", "Format", "Compress", "Remove location & camera info", "Rotate & flip", "Brightness & colour", "Border & corners", "DPI"] }
  ],
  action: "Save 2 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 2 photos · 3.3 MB → 2.6 MB in “Team (edited)”. Originals unchanged.",
    items: [
      { t: "portrait-anna.jpg", s: "3.2 MB → 2.5 MB" },
      { t: "badge-icon.png", s: "84 KB → 61 KB · transparency kept" }
    ],
    note: "Uses ITU-R 601 luma.",
    copy: false, download: false, reveal: false
  },
  errors: ["This image could not be processed."],
  custom: "img-batch",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_adjust",
  src: "assets/officekit-slice-image.js:14 (image-batch batch:adjust); assets/officekit-image-batch.js:43,278-279; engine_image_batch.py:170-173",
  lede: "Change brightness, contrast and colour from -100 to 100; the After preview is made by the same engine as the saved copy.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true, min: 1, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.",
    sample: [
      { name: "product-shot-01.jpg", meta: "3000 × 3000 · 2.7 MB" },
      { name: "product-shot-02.jpg", meta: "3000 × 3000 · 2.6 MB" }
    ]
  },
  fields: [
    { id: "preset", label: "Presets", type: "seg", options: ["Smaller for email", "For the web (WebP)", "Instagram 1080", "Print 300 DPI", "My settings"], default: "My settings", help: "Opens with only the Brightness & colour step." },
    { id: "brightness", label: "Brightness", type: "number", default: 10, min: -100, max: 100 },
    { id: "contrast", label: "Contrast", type: "number", default: 0, min: -100, max: 100 },
    { id: "saturation", label: "Colour", type: "number", default: 0, min: -100, max: 100 },
    { id: "add", label: "+ Add a step", type: "select", options: ["Resize", "Format", "Compress", "Remove location & camera info", "Rotate & flip", "Black & white", "Border & corners", "DPI"] }
  ],
  action: "Save 2 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 2 photos · 5.3 MB → 5.2 MB in “Catalogue (edited)”. Originals unchanged.",
    items: [
      { t: "product-shot-01.jpg", s: "Brightness +10 · 2.7 MB → 2.6 MB" },
      { t: "product-shot-02.jpg", s: "Brightness +10 · 2.6 MB → 2.6 MB" }
    ],
    note: "Click a photo in the list to preview it before and after.",
    copy: false, download: false, reveal: false
  },
  errors: ["The photos could not be processed. Review the selection and try again."],
  custom: "img-batch",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_border",
  src: "assets/officekit-slice-image.js:15 (image-batch batch:border); assets/officekit-image-batch.js:44,280-283; engine_image_batch.py:174-178",
  lede: "Add a coloured border and rounded corners to one photo or a batch; copies go into a new folder.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true, min: 1, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.",
    sample: [
      { name: "speaker-headshot.jpg", meta: "1600 × 1600 · 920 KB" },
      { name: "event-banner.png", meta: "1920 × 1080 · 1.4 MB" }
    ]
  },
  fields: [
    { id: "preset", label: "Presets", type: "seg", options: ["Smaller for email", "For the web (WebP)", "Instagram 1080", "Print 300 DPI", "My settings"], default: "My settings", help: "Opens with only the Border & corners step." },
    { id: "width", label: "Width px", type: "number", default: 20, min: 0, max: 2000, unit: "px" },
    { id: "corner_radius", label: "Corner px", type: "number", default: 0, min: 0, max: 5000, unit: "px" },
    { id: "fill", label: "Colour", type: "color", default: "#FFFFFF" },
    { id: "add", label: "+ Add a step", type: "select", options: ["Resize", "Format", "Compress", "Remove location & camera info", "Rotate & flip", "Black & white", "Brightness & colour", "DPI"] }
  ],
  action: "Save 2 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 2 photos · 2.3 MB → 2.4 MB in “Conference (edited)”. Originals unchanged.",
    items: [
      { t: "speaker-headshot.jpg", s: "1600 × 1600 → 1640 × 1640 · 920 KB → 948 KB" },
      { t: "event-banner.png", s: "1920 × 1080 → 1960 × 1120 · 1.4 MB → 1.5 MB" }
    ],
    note: "The border adds its width on every side.",
    copy: false, download: false, reveal: false
  },
  errors: ["This image is too large to process."],
  custom: "img-batch",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_dpi",
  src: "assets/officekit-slice-image.js:12 (image-batch batch:dpi); assets/officekit-image-batch.js:30,45,284-285; engine_image_batch.py:179-182",
  lede: "Set the print density tag of photos without resampling a single pixel.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true, min: 1, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "Pick a preset, or build your own list of steps. HEIC photos are opened on a Mac.",
    sample: [
      { name: "poster-a3.png", meta: "3508 × 4961 · 72 DPI · 9.6 MB" },
      { name: "flyer-front.jpg", meta: "2480 × 3508 · 72 DPI · 2.2 MB" }
    ]
  },
  fields: [
    { id: "preset", label: "Presets", type: "seg", options: ["Smaller for email", "For the web (WebP)", "Instagram 1080", "Print 300 DPI"], default: "Print 300 DPI", help: "Opens with only the DPI step, which is the Print 300 DPI preset." },
    { id: "dpi", label: "DPI · Print density", type: "select", options: ["72 DPI", "96 DPI", "150 DPI", "300 DPI", "600 DPI"], default: "300 DPI", help: "sets the tag, keeps every pixel" },
    { id: "add", label: "+ Add a step", type: "select", options: ["Resize", "Format", "Compress", "Remove location & camera info", "Rotate & flip", "Black & white", "Brightness & colour", "Border & corners"] }
  ],
  action: "Save 2 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 2 photos · 11.8 MB → 11.8 MB in “Print (edited)”. Originals unchanged.",
    items: [
      { t: "poster-a3.png", s: "3508 × 4961 · 72 → 300 DPI (11.69 × 16.54 in)" },
      { t: "flyer-front.jpg", s: "2480 × 3508 · 72 → 300 DPI (8.27 × 11.69 in)" }
    ],
    note: "Only the density tag changes; the pixel size stays the same.",
    copy: false, download: false, reveal: false
  },
  errors: ["The photos could not be processed. Review the selection and try again."],
  custom: "img-batch",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

// ---------------------------------------------------------------- File inspector › Photo section
SPEC({
  id: "image_exif_view",
  src: "assets/officekit-slice-image.js:11 (workspace photo); assets/officekit-file-tools.js:190-260,323-380; engine_image_batch.py:324-360",
  lede: "Reads the file on this Mac and shows when a photo was taken, the camera and its settings; the location stays hidden until you press Show.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true,
    zone: "Drop a file here, or choose one",
    hint: "It shows the real type, size, dates, permissions and checksums at once. Drop several files to get a list.",
    sample: [
      { name: "IMG_3307.HEIC", meta: "2.9 MB" },
      { name: "DSC_0182.jpg", meta: "7.4 MB" }
    ]
  },
  fields: [],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "report",
    title: "IMG_3307.HEIC · 2.9 MB · 2 files",
    sections: [
      { h: "Photo", items: [["Taken", "14 Sept 2026, 18:42"], ["Camera", "iPhone 15 Pro · 24 mm · f/1.8 · 1/120 s · ISO 80"], ["Size", "4032 × 3024 · 72 DPI"], ["Location", "Hidden · Show"], ["Colours", "#2E4A62 #D9C7A8 #8FA3B5 #F2EEE6 #4B3A2C · Copy HEX"]] },
      { h: "What it is", items: [["Real type", "HEIC · image/heic"], ["Size", "3,040,512 bytes · 2.9 MB"], ["Modified", "14 Sept 2026, 18:42"], ["Permissions", "You can read and write · rw-r--r--"]] },
      { h: "Checksums", items: [["SHA-256", "9f2c…41ab"], ["MD5", "c0d1…7e20 · not for security"]] }
    ],
    note: "Remove location and camera info: Make a clean copy… (opens Resize, convert & compress). Read on this Mac · the file isn’t changed.",
    copy: true, download: false, reveal: false
  },
  errors: ["No files found in this selection."],
  custom: "img-photo",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_palette",
  src: "assets/officekit-slice-image.js:16 (workspace photo); assets/officekit-file-tools.js:233-237; engine_image_batch.py:330 (palette count=5)",
  lede: "The File inspector’s Photo section shows the five dominant colours of a photo as swatches you can copy as HEX.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".gif", ".tif", ".tiff", ".bmp"],
    multiple: true,
    zone: "Drop a file here, or choose one",
    hint: "It shows the real type, size, dates, permissions and checksums at once. Drop several files to get a list.",
    sample: [
      { name: "brand-moodboard.png", meta: "1.8 MB" }
    ]
  },
  fields: [],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "report",
    title: "brand-moodboard.png · 1.8 MB",
    sections: [
      { h: "Photo", items: [["Size", "2400 × 1600"], ["Location", "None"], ["Colours", "#1F3B57 #E8DCC4 #C2553D #7A9E7E #F5F1EA · Copy HEX"]] },
      { h: "What it is", items: [["Real type", "PNG · image/png"], ["Size", "1,887,436 bytes · 1.8 MB"]] },
      { h: "Checksums", items: [["SHA-256", "41d0…8c3e"]] }
    ],
    note: "Copy HEX copies “#1F3B57, #E8DCC4, #C2553D, #7A9E7E, #F5F1EA”. Transparent pixels are left out.",
    copy: true, download: false, reveal: false
  },
  errors: ["No files found in this selection."],
  custom: "img-photo",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

// ---------------------------------------------------------------- Image tools (Combine, Export, Inspect)
SPEC({
  id: "image_collage_sheet",
  src: "assets/officekit-slice-image.js:188-243,620-760,1112-1140; officekit/engines/engine_image_compose.py:46,267",
  lede: "Put many images on one image, or on A4 or Letter pages as a PDF, with a live preview and drag to reorder.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif"],
    multiple: true, min: 1, max: 200,
    zone: "Add images",
    hint: "2 to 50 images for one image; 1 to 200 on pages. Originals are unchanged.",
    sample: [
      { name: "site-visit-01.jpg", meta: "4032 × 3024" },
      { name: "site-visit-02.jpg", meta: "4032 × 3024" },
      { name: "site-visit-03.jpg", meta: "3024 × 4032" },
      { name: "site-visit-04.jpg", meta: "4032 × 3024" },
      { name: "site-visit-05.jpg", meta: "4032 × 3024" },
      { name: "site-visit-06.jpg", meta: "3024 × 4032" }
    ],
    reorder: true
  },
  fields: [
    { id: "output", label: "Output", type: "seg", options: ["One image", "Pages (PDF)"], default: "One image" },
    { id: "columns", label: "Columns", type: "number", default: 3, min: 1, max: 10, showIf: { field: "output", is: "One image" } },
    { id: "cell_width", label: "Cell width (px)", type: "number", default: 1200, min: 16, max: 4000, showIf: { field: "output", is: "One image" } },
    { id: "cell_height", label: "Cell height (px)", type: "number", default: 800, min: 16, max: 4000, showIf: { field: "output", is: "One image" } },
    { id: "gap", label: "Gap (px)", type: "number", default: 20, min: 0, max: 200, showIf: { field: "output", is: "One image" } },
    { id: "padding", label: "Padding (px)", type: "number", default: 40, min: 0, max: 400, showIf: { field: "output", is: "One image" } },
    { id: "fit", label: "Fit", type: "select", options: ["Contain", "Cover"], default: "Contain", showIf: { field: "output", is: "One image" } },
    { id: "background", label: "Background", type: "color", default: "#ffffff", showIf: { field: "output", is: "One image" } },
    { id: "format", label: "Format", type: "select", options: ["PNG", "JPEG", "WebP"], default: "PNG", showIf: { field: "output", is: "One image" } },
    { id: "page", label: "Page", type: "select", options: ["A4", "Letter"], default: "A4", showIf: { field: "output", is: "Pages (PDF)" } },
    { id: "orientation", label: "Orientation", type: "select", options: ["Portrait", "Landscape"], default: "Portrait", showIf: { field: "output", is: "Pages (PDF)" } },
    { id: "sheet_columns", label: "Columns", type: "number", default: 4, min: 1, max: 10, showIf: { field: "output", is: "Pages (PDF)" } },
    { id: "rows", label: "Rows", type: "number", default: 6, min: 1, max: 20, showIf: { field: "output", is: "Pages (PDF)" } },
    { id: "show_names", label: "File names under each image", type: "toggle", default: true, showIf: { field: "output", is: "Pages (PDF)" } },
    { id: "sheet_format", label: "Output", type: "select", options: ["PDF", "PNG pages in ZIP"], default: "PDF", showIf: { field: "output", is: "Pages (PDF)" } }
  ],
  action: "Save collage",
  live: true,
  // Same canvas and page maths as collageCanvas / contactSheetPages, for the 6 sample images.
  compute: (v) => {
    const count = 6;
    if (v.output === "Pages (PDF)") {
      const per = (Number(v.sheet_columns) || 0) * (Number(v.rows) || 0);
      const pages = Math.max(1, Math.ceil(count / Math.max(1, per)));
      const zip = v.sheet_format === "PNG pages in ZIP";
      return { kind: "file", title: zip ? "contact-sheet.zip" : "contact-sheet.pdf", meta: `${pages} page${pages === 1 ? "" : "s"} · ${per} per page · ${v.page || "A4"} ${String(v.orientation || "Portrait").toLowerCase()}`, note: "Save ZIP / Save PDF. Originals are unchanged.", download: true };
    }
    const columns = Number(v.columns), cw = Number(v.cell_width), ch = Number(v.cell_height);
    const gap = Number(v.gap ?? 0), padding = Number(v.padding ?? 0);
    const ok = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
    if (!ok(columns, 1, 10)) return { kind: "text", text: "Columns must be a whole number from 1 to 10." };
    if (!ok(cw, 16, 4000)) return { kind: "text", text: "Cell width must be a whole number from 16 to 4000." };
    if (!ok(ch, 16, 4000)) return { kind: "text", text: "Cell height must be a whole number from 16 to 4000." };
    if (!ok(gap, 0, 200)) return { kind: "text", text: "Gap must be a whole number from 0 to 200." };
    if (!ok(padding, 0, 400)) return { kind: "text", text: "Padding must be a whole number from 0 to 400." };
    const rows = Math.max(1, Math.ceil(count / columns));
    const width = 2 * padding + columns * cw + (columns - 1) * gap;
    const height = 2 * padding + rows * ch + (rows - 1) * gap;
    if (width > 10000 || height > 10000 || width * height > 40000000) {
      return { kind: "text", text: `The canvas would be ${width} × ${height} px. Keep each side at 10000 px or less and the total under 40 million pixels.` };
    }
    const ext = { PNG: "png", JPEG: "jpg", WebP: "webp" }[v.format] || "png";
    return { kind: "image", title: `collage.${ext}`, meta: `Canvas ${width} × ${height} px`, note: "Saved. Your originals are unchanged.", download: true };
  },
  result: {
    kind: "image",
    title: "collage.png",
    meta: "Canvas 3720 × 1700 px",
    note: "The preview rebuilds shortly after each change. Pages (PDF) switches the button to Save PDF (or Save ZIP).",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose 2 to 50 images.", "The canvas would be 12260 × 880 px. Keep each side at 10000 px or less and the total under 40 million pixels."],
  custom: "img-collage",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_collage",
  src: "assets/officekit-slice-image.js:21 (image-tools collage-sheet, One image); :188-221,1126-1137",
  lede: "Arrange 2 to 50 images in a grid with set columns, cell size, gap, padding and background, with a live preview.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif"],
    multiple: true, min: 2, max: 50,
    zone: "Add images",
    hint: "Drag the rows, or use ↑ ↓, to set the order. Originals are unchanged.",
    sample: [
      { name: "menu-dish-1.jpg", meta: "3000 × 2000" },
      { name: "menu-dish-2.jpg", meta: "3000 × 2000" },
      { name: "menu-dish-3.jpg", meta: "3000 × 2000" },
      { name: "menu-dish-4.jpg", meta: "3000 × 2000" },
      { name: "menu-dish-5.jpg", meta: "3000 × 2000" },
      { name: "menu-dish-6.jpg", meta: "3000 × 2000" }
    ],
    reorder: true
  },
  fields: [
    { id: "output", label: "Output", type: "seg", options: ["One image", "Pages (PDF)"], default: "One image", help: "Pages (PDF) is the Contact sheet." },
    { id: "columns", label: "Columns", type: "number", default: 3, min: 1, max: 10 },
    { id: "cell_width", label: "Cell width (px)", type: "number", default: 1200, min: 16, max: 4000 },
    { id: "cell_height", label: "Cell height (px)", type: "number", default: 800, min: 16, max: 4000 },
    { id: "gap", label: "Gap (px)", type: "number", default: 20, min: 0, max: 200 },
    { id: "padding", label: "Padding (px)", type: "number", default: 40, min: 0, max: 400 },
    { id: "fit", label: "Fit", type: "select", options: ["Contain", "Cover"], default: "Contain" },
    { id: "background", label: "Background", type: "color", default: "#ffffff" },
    { id: "format", label: "Format", type: "select", options: ["PNG", "JPEG", "WebP"], default: "PNG" }
  ],
  action: "Save collage",
  live: true,
  compute: (v) => {
    const count = 6;
    const columns = Number(v.columns), cw = Number(v.cell_width), ch = Number(v.cell_height);
    const gap = Number(v.gap ?? 0), padding = Number(v.padding ?? 0);
    const ok = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
    if (!ok(columns, 1, 10)) return { kind: "text", text: "Columns must be a whole number from 1 to 10." };
    if (!ok(cw, 16, 4000)) return { kind: "text", text: "Cell width must be a whole number from 16 to 4000." };
    if (!ok(ch, 16, 4000)) return { kind: "text", text: "Cell height must be a whole number from 16 to 4000." };
    if (!ok(gap, 0, 200)) return { kind: "text", text: "Gap must be a whole number from 0 to 200." };
    if (!ok(padding, 0, 400)) return { kind: "text", text: "Padding must be a whole number from 0 to 400." };
    const rows = Math.max(1, Math.ceil(count / columns));
    const width = 2 * padding + columns * cw + (columns - 1) * gap;
    const height = 2 * padding + rows * ch + (rows - 1) * gap;
    if (width > 10000 || height > 10000 || width * height > 40000000) {
      return { kind: "text", text: `The canvas would be ${width} × ${height} px. Keep each side at 10000 px or less and the total under 40 million pixels.` };
    }
    const ext = { PNG: "png", JPEG: "jpg", WebP: "webp" }[v.format] || "png";
    return { kind: "image", title: `collage.${ext}`, meta: `Canvas ${width} × ${height} px`, note: "Saved. Your originals are unchanged.", download: true };
  },
  result: {
    kind: "image",
    title: "collage.png",
    meta: "Canvas 3720 × 1700 px",
    note: "Saved. Your originals are unchanged.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose 2 to 50 images.", "Columns must be a whole number from 1 to 10."],
  custom: "img-collage",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_contact_sheet",
  src: "assets/officekit-slice-image.js:22 (image-tools collage-sheet:pages); :223-243,1114-1124; engine_image_compose.py:46,267",
  lede: "Lay out many images on A4 or Letter pages as one PDF or a ZIP of page images, with optional file names.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif"],
    multiple: true, min: 1, max: 200,
    zone: "Add images",
    hint: "Up to 200 images. Drag the rows to set the order.",
    sample: [
      { name: "shoot-0101.jpg", meta: "6000 × 4000" },
      { name: "shoot-0102.jpg", meta: "6000 × 4000" },
      { name: "shoot-0103.jpg", meta: "4000 × 6000" },
      { name: "shoot-0104.jpg", meta: "6000 × 4000" }
    ],
    reorder: true
  },
  fields: [
    { id: "output", label: "Output", type: "seg", options: ["One image", "Pages (PDF)"], default: "Pages (PDF)", help: "One image is the Collage." },
    { id: "page", label: "Page", type: "select", options: ["A4", "Letter"], default: "A4" },
    { id: "orientation", label: "Orientation", type: "select", options: ["Portrait", "Landscape"], default: "Portrait" },
    { id: "columns", label: "Columns", type: "number", default: 4, min: 1, max: 10 },
    { id: "rows", label: "Rows", type: "number", default: 6, min: 1, max: 20 },
    { id: "show_names", label: "File names under each image", type: "toggle", default: true },
    { id: "format", label: "Output", type: "select", options: ["PDF", "PNG pages in ZIP"], default: "PDF" }
  ],
  action: "Save PDF",
  live: true,
  // contactSheetPages() for the 4 sample images.
  compute: (v) => {
    const count = 4;
    const columns = Number(v.columns), rows = Number(v.rows);
    if (!Number.isInteger(columns) || columns < 1 || columns > 10) return { kind: "text", text: "Columns must be a whole number from 1 to 10." };
    if (!Number.isInteger(rows) || rows < 1 || rows > 20) return { kind: "text", text: "Rows must be a whole number from 1 to 20." };
    const per = columns * rows;
    const pages = Math.max(1, Math.ceil(count / per));
    const zip = v.format === "PNG pages in ZIP";
    return { kind: "file", title: zip ? "contact-sheet.zip" : "contact-sheet.pdf", meta: `${pages} page${pages === 1 ? "" : "s"} · ${per} per page · ${v.page || "A4"} ${String(v.orientation || "Portrait").toLowerCase()}`, note: zip ? "Button reads Save ZIP." : "Saved. Your originals are unchanged.", download: true };
  },
  result: {
    kind: "file",
    title: "contact-sheet.pdf",
    meta: "1 page · 24 per page · A4 portrait",
    note: "The preview shows page 1 and rebuilds after each change.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose 1 to 200 images.", "Rows must be a whole number from 1 to 20."],
  custom: "img-collage",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_data_uri",
  src: "assets/officekit-slice-image.js:38-47,270-275,860-942,1141-1147; officekit/engines/engine_image_tools.py:42-43,89-91,940-975",
  lede: "Turn an image into a base64 data URI and back again; the round trip keeps every byte.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif"],
    multiple: false, max: 1,
    zone: "Encode an image as base64 text. SVG is never previewed.",
    hint: "Up to 8 MiB of image data.",
    sample: [{ name: "logo-mark.png", meta: "256 × 256 · 18 KB" }]
  },
  fields: [
    { id: "direction", label: "Direction", type: "select", options: ["Image → URI", "URI → Image"], default: "Image → URI" },
    { id: "data_uri", label: "Data URI", type: "textarea", placeholder: "data:image/png;base64,…", help: "Only base64 image data URIs (PNG, JPEG, WebP, GIF, BMP, TIFF or SVG) are supported.", showIf: { field: "direction", is: "URI → Image" } }
  ],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "text",
    title: "image/png · 18432 bytes → 24598 characters of text.",
    text: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAYAAABccqhmAAAACXBIWXMAAAsTAAALEwEAmpwYAAAgAElEQVR4nO3deXxU1f3/8dfnzkz2hCQkJGwhLGEJ…",
    note: "Encodes as soon as an image is chosen: Copy URI (primary) and Save .txt. URI → Image checks the text as you paste and offers Save image.",
    copy: true, download: true, reveal: false
  },
  errors: ["The image exceeds the supported 8 MiB binary limit.", "The file contents do not match its image type."],
  custom: "img-datauri",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_icon_pack",
  src: "assets/officekit-slice-image.js:262-271,1034-1047,1152-1170; officekit/engines/engine_image_compose.py:46-66,330-382",
  lede: "Build web favicons, Windows .ico and macOS .iconset sizes in one ZIP, padded or centre-cropped to a square.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif"],
    multiple: false, max: 1,
    zone: "Build favicons, Windows .ico and macOS .iconset sizes in one ZIP.",
    sample: [{ name: "app-logo.png", meta: "1024 × 1024 · 212 KB" }]
  },
  fields: [
    { id: "web", label: "Web (favicon 16–48, PNG 16–512, apple-touch 180)", type: "toggle", default: true },
    { id: "windows", label: "Windows (app.ico 16–256)", type: "toggle", default: false },
    { id: "macos", label: "macOS (.iconset folder 16–1024)", type: "toggle", default: false },
    { id: "fit", label: "Fit", type: "select", options: ["Pad transparent", "Crop centre"], default: "Pad transparent", help: ".icns is not built. Run iconutil on a Mac to convert the .iconset folder." }
  ],
  action: "Save ZIP",
  live: false,
  compute: null,
  result: {
    kind: "files",
    title: "app-logo-icons.zip",
    items: [
      { name: "web/favicon-16x16.png", meta: "16 × 16" },
      { name: "web/favicon-32x32.png", meta: "32 × 32" },
      { name: "web/android-chrome-192x192.png", meta: "192 × 192" },
      { name: "web/android-chrome-512x512.png", meta: "512 × 512" },
      { name: "web/apple-touch-icon.png", meta: "180 × 180" },
      { name: "web/favicon.ico", meta: "16, 32, 48" }
    ],
    note: "A size larger than the source is listed as “Enlarged sizes (edges may look soft): …”.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose at least one platform.", "Choose a supported image file."],
  custom: "img-icons",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_text",
  src: "assets/officekit-slice-image.js:52-55,944-1031,1148-1151; assets/officekit-image-text.js; AGENTS.md (Copy text, POST /api/image-texts)",
  lede: "Read the text in a screenshot, photo or scan on this Mac and copy it; nothing is uploaded.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif", ".heic", ".heif"],
    multiple: false, max: 1,
    zone: "Read the text in a screenshot, photo or scan on this Mac. Drop an image or paste one (⌘V).",
    hint: "Up to 64 MiB.",
    sample: [{ name: "meeting-slide.png", meta: "2560 × 1440 · 1.2 MB" }]
  },
  fields: [],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "text",
    title: "5 lines · English · read on this Mac with Apple Vision",
    text: "Q3 planning review\nRevenue up 12% on Q2\nHiring: two designers, one engineer\nLaunch window moves to 4 November\nNext review: 9 October, 10:00",
    note: "The image sits beside an editable text box. Copy text is the primary action; Download .txt saves it.",
    copy: true, download: true, reveal: false
  },
  errors: ["Text reading isn't available on this Mac.", "The text could not be read. Try a clearer image."],
  custom: "img-text",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

SPEC({
  id: "image_compare",
  src: "assets/officekit-slice-image.js:245-252,318-345,758-860,1050-1110",
  lede: "Compare two images side by side, as an overlay or as a difference map with pixel counts at a stated threshold.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "two-files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif"],
    labels: ["Choose image A", "Choose image B"],
    zone: "Choose two images to compare them on this device.",
    sample: [
      { name: "checkout-before.png", meta: "2560 × 1296" },
      { name: "checkout-after.png", meta: "2560 × 1296" }
    ]
  },
  fields: [
    { id: "mode", label: "Compare view", type: "seg", options: ["Side by side", "Overlay", "Difference"], default: "Side by side" },
    { id: "opacity", label: "B opacity", type: "range", min: 0, max: 100, default: 50, unit: "%", showIf: { field: "mode", is: "Overlay" } },
    { id: "threshold", label: "Threshold (per channel, 0–255)", type: "range", min: 0, max: 255, default: 8, showIf: { field: "mode", is: "Difference" } }
  ],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "stats",
    title: "checkout-before vs checkout-after",
    items: [["Pixels changed > 8", "0.65%"], ["Changed", "21 504 of 3 317 760"], ["Max channel delta", "212"]],
    note: "Changes are in the region x 1840–2399, y 96–143. Results describe pixels at this resolution only, not visual or perceptual sameness.",
    copy: false, download: true, reveal: false
  },
  errors: ["The images are different sizes. A is 2560 × 1296 and B is 1280 × 648. No pixel difference was computed. (Scale B to A)", "Images could not be compared. Check the files and try again."],
  custom: "img-compare",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

// ---------------------------------------------------------------- QR code
SPEC({
  id: "qr_generator",
  src: "assets/officekit-qr.js:1-259",
  lede: "Made on this Mac as you type. What you enter, the Wi-Fi password and your logo are never saved or sent anywhere.",
  layout: "wide",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "kind", label: "What the code holds", type: "seg", options: ["Link", "Wi-Fi", "Text", "Contact", "Email"], default: "Link" },
    { id: "url", label: "Link", type: "text", placeholder: "https://example.com", showIf: { field: "kind", is: "Link" }, help: "Point a phone camera at it to open the link." },
    { id: "ssid", label: "Network name", type: "text", placeholder: "Studio-5G", showIf: { field: "kind", is: "Wi-Fi" }, help: "“Use this Mac's network” appears when macOS lets the app read it." },
    { id: "password", label: "Password", type: "password", showIf: { field: "kind", is: "Wi-Fi" }, help: "The password is not saved anywhere." },
    { id: "security", label: "Security", type: "select", options: ["WPA2/WPA3", "WEP", "No password"], default: "WPA2/WPA3", showIf: { field: "kind", is: "Wi-Fi" } },
    { id: "text", label: "Text", type: "textarea", placeholder: "Type or paste text", showIf: { field: "kind", is: "Text" } },
    { id: "name", label: "Name", type: "text", placeholder: "Ada Lovelace", showIf: { field: "kind", is: "Contact" } },
    { id: "phone", label: "Phone", type: "text", placeholder: "+44 20 7946 0000", showIf: { field: "kind", is: "Contact" } },
    { id: "email", label: "Email", type: "text", placeholder: "ada@example.com", showIf: { field: "kind", is: "Contact" } },
    { id: "company", label: "Company", type: "text", showIf: { field: "kind", is: "Contact" } },
    { id: "to", label: "To", type: "text", placeholder: "name@example.com", showIf: { field: "kind", is: "Email" } },
    { id: "subject", label: "Subject", type: "text", showIf: { field: "kind", is: "Email" } },
    { id: "body", label: "Message", type: "textarea", showIf: { field: "kind", is: "Email" } },
    { id: "size", label: "Size", type: "select", options: ["Small", "Medium", "Large"], default: "Medium" },
    { id: "colour", label: "Colour", type: "select", options: ["Black", "Navy", "Green", "Maroon"], default: "Black" },
    { id: "save", label: "Save as", type: "select", options: ["PNG", "SVG"], default: "PNG", help: "Add a logo… (PNG, JPEG, SVG or WebP up to 1 MiB) is a link beside these; a logo switches the code to error correction H." }
  ],
  action: null,
  live: true,
  // payload() from officekit-qr.js: the exact text a phone reads from the code.
  compute: (v) => {
    const get = k => String(v[k] ?? "").trim();
    const wifiEsc = s => String(s).replace(/([\\;,:"])/g, "\\$1");
    const vEsc = s => String(s).replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([;,])/g, "\\$1");
    const kind = v.kind || "Link";
    let text = "";
    if (kind === "Link") text = get("url");
    else if (kind === "Text") text = String(v.text ?? "").replace(/\s+$/, "");
    else if (kind === "Wi-Fi") {
      const type = { "WPA2/WPA3": "WPA", "WEP": "WEP", "No password": "nopass" }[v.security] || "WPA";
      if (get("ssid") && (type === "nopass" || v.password)) {
        text = type === "nopass" ? `WIFI:T:nopass;S:${wifiEsc(get("ssid"))};;` : `WIFI:T:${type};S:${wifiEsc(get("ssid"))};P:${wifiEsc(v.password)};;`;
      }
    } else if (kind === "Contact") {
      if (get("name") || get("phone") || get("email")) {
        const name = get("name");
        const [last, ...first] = name.split(/\s+/).reverse();
        const lines = ["BEGIN:VCARD", "VERSION:3.0", `N:${vEsc(last || "")};${vEsc(first.reverse().join(" "))};;;`, `FN:${vEsc(name)}`];
        if (get("company")) lines.push(`ORG:${vEsc(get("company"))}`);
        if (get("phone")) lines.push(`TEL;TYPE=CELL:${vEsc(get("phone"))}`);
        if (get("email")) lines.push(`EMAIL:${vEsc(get("email"))}`);
        lines.push("END:VCARD");
        text = lines.join("\n");
      }
    } else if (kind === "Email" && get("to")) {
      const q = [["subject", get("subject")], ["body", String(v.body ?? "").trim()]].filter(([, x]) => x).map(([k, x]) => `${k}=${encodeURIComponent(x)}`);
      text = `mailto:${get("to")}${q.length ? `?${q.join("&")}` : ""}`;
    }
    if (!text) return { kind: "text", text: "Fill in the fields to see the code." };
    const px = { Small: 256, Medium: 512, Large: 1024 }[v.size] || 512;
    const ext = v.save === "SVG" ? "svg" : "png";
    return { kind: "image", title: `qr-code.${ext}`, meta: `${px} × ${px} px · ${v.colour || "Black"} · error correction M`, text, note: "Updates as you type", copy: true, download: true };
  },
  result: {
    kind: "image",
    title: "qr-code.png",
    meta: "512 × 512 px · Black · error correction M",
    text: "https://example.com",
    note: "Copy image and Save PNG or SVG… are the two buttons. Every visit starts blank.",
    copy: true, download: true, reveal: false
  },
  errors: ["Choose a PNG, JPEG, SVG or WebP logo up to 1 MiB.", "Could not copy the image. Use Save instead."],
  custom: "qr",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

// ---------------------------------------------------------------- Media Toolkit
SPEC({
  id: "media_toolkit",
  src: "index.html:2465-2520; assets/officekit-media.js:14-130,170-272,470-520; officekit/engines/engine_media_capabilities.py:45,85-103",
  lede: "Prepare a new copy locally. Your selected originals remain unchanged.",
  layout: "form",
  tabs: ["Prepare", "Automations"],
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".heic", ".tif", ".tiff", ".bmp", ".mov", ".mp4", ".m4v", ".mkv", ".webm", ".avi", ".pdf", ".wav", ".mp3", ".m4a", ".aiff", ".flac", ".caf"],
    multiple: true, max: 30,
    zone: "Drop images, videos, PDFs or audio",
    hint: "Up to 30 files. Types can be mixed. Originals are never changed. Or use a link: a public HTTPS media link.",
    sample: [
      { name: "product-demo.mov", meta: "1920 × 1080 · 2:14 · 486 MB" },
      { name: "onboarding-walkthrough.mp4", meta: "2560 × 1440 · 4:02 · 812 MB" }
    ]
  },
  fields: [
    { id: "task", label: "What to do with these files", type: "seg", options: ["Make smaller", "Fit to a size", "Convert to HEVC", "Make a GIF", "Resize", "Crop", "Change speed", "Remove audio", "Remove metadata", "Watermark"], default: "Make smaller", help: "Video tasks; images, PDF and audio each have their own tiles." },
    { id: "format", label: "Result format", type: "select", options: ["M4V", "MOV", "MP4"], default: "M4V", showIf: { field: "task", is: "Make smaller" }, help: "Formats this Mac can encode." },
    { id: "quality", label: "Quality", type: "seg", options: ["Smaller", "Balanced", "Higher"], default: "Balanced", showIf: { field: "task", is: "Make smaller" } },
    { id: "target", label: "Target size (MiB)", type: "number", default: 20, min: 0.001, max: 32768, unit: "MiB", showIf: { field: "task", is: "Fit to a size" } },
    { id: "fps", label: "Frames per second", type: "number", default: 15, min: 1, max: 60, showIf: { field: "task", is: "Make a GIF" } },
    { id: "gif_width", label: "Maximum width (px)", type: "number", default: 720, min: 16, max: 1920, showIf: { field: "task", is: "Make a GIF" } },
    { id: "gif_seconds", label: "Maximum duration (seconds)", type: "number", default: 30, min: 1, max: 60, showIf: { field: "task", is: "Make a GIF" } },
    { id: "max_width", label: "Maximum width (px)", type: "number", default: 1280, min: 1, max: 10000, showIf: { field: "task", is: "Resize" } },
    { id: "max_height", label: "Maximum height (px)", type: "number", default: 720, min: 1, max: 10000, showIf: { field: "task", is: "Resize" } },
    { id: "speed", label: "Speed (%)", type: "number", default: 100, min: 25, max: 400, unit: "%", showIf: { field: "task", is: "Change speed" } }
  ],
  action: "Compress 2 videos",
  live: false,
  compute: null,
  result: {
    kind: "files",
    title: "2 videos ready",
    items: [
      { name: "product-demo_prepared.m4v", meta: "486 MB → 92 MB" },
      { name: "onboarding-walkthrough_prepared.m4v", meta: "812 MB → 171 MB" }
    ],
    note: "Results stay available for 30 minutes or until OfficeKit closes. Save each file separately is under the result; “Change the tasks and run again” is a link.",
    copy: false, download: true, reveal: false
  },
  errors: ["No local operation is available for clip.mkv.", "Choosing files requires the OfficeKit desktop app."],
  custom: "media-toolkit",
  customNotes: ["Bespoke screen in proto/parity-fix-img.js; fields above stay as the fallback and reference."]
});

// ---------------------------------------------------------------- Image editor (work area)
SPEC({
  id: "screenshot_editor",
  src: "index.html:2049-2300; assets/officekit-screenshot*.js; DESIGN_SYSTEM.md:271-291; AGENTS.md (Approved Privacy and Image Annotation Behavior)",
  lede: "Add and adjust annotations. Your original stays untouched, and everything stays on this device.",
  layout: "work",
  tabs: null,
  input: {
    kind: "files",
    accept: [".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff"],
    multiple: false, max: 1,
    zone: "Drop a screenshot here",
    hint: "PNG, JPEG, WebP or TIFF · stays on this device · Capture area · Paste from clipboard ⌘V",
    sample: [{ name: "Screenshot 2026-12-18 at 10.42.15.png", meta: "2880 × 1800" }]
  },
  fields: [
    { id: "save_format", label: "Save format", type: "select", options: ["PNG · lossless", "PNG · optimized", "JPEG", "WebP"], default: "PNG · lossless" }
  ],
  action: "Save",
  live: false,
  compute: null,
  result: {
    kind: "image",
    title: "screenshot-edited.png",
    meta: "2880 × 1800 · framed 3456 × 2376",
    note: "Copy puts the edited image on the clipboard; Save writes it without metadata. The original file is untouched.",
    copy: true, download: true, reveal: false
  },
  errors: ["Screenshot capture needs it. Choosing a file still works."],
  custom: "screenshot-editor",
  customNotes: [
    "Empty state is only the drop zone: Choose image… (the one button), with Capture area and Paste from clipboard ⌘V as text links and a Capture bar settings link. No rail, strip or dock until an image is open.",
    "Head row (in the 42 px tool bar): file name and “W × H”, an Image menu (Replace image…, Rotate 90° right, Rotate 90° left, Capture bar settings, Clear image), Undo ⌘Z, Redo ⇧⌘Z, zoom % and Fit ⌘0. History is capped at 20 steps.",
    "Left rail, in order: Select V, Pen P, Shapes R (Rectangle, Rounded, Circle, Line; R again cycles), Arrow A, Highlight H, Text T, Stamps N (check, question, X, alert, heart), Eraser E | Crop C, Blur B, Mask M, Pixelate X, Remove background ⇧R, Frame F, Copy text G (scan-frame icon, last).",
    "Options strip above the canvas changes per tool: Colour swatches + custom; Outline (colour, width 1–32); Width S/M/L/XL + slider 1–32 (default 3 px); Text Size S–XL; Highlight Fill + Border; Mask colour only (black default); Blur none (“Strong blur”); Pixelate Block size S/M/L; Stamp size S/M/L. A selected mark shows Position… (X, Y, W, H) · Delete links.",
    "Crop strip: Auto (⇧C) proposes the content box as the pending crop; Panel (⇧P) — a click proposes the card, dialog or window under the pointer; Ratio Free, Original, 1:1, 16:9, 4:3…; live Size. While a crop is pending the dock swaps to Cancel and Apply crop (Enter applies).",
    "Frame strip: nine backdrops (None, Sunset, Ocean default, Mint, Amber, Sky, Peach, Graphite, Dusk), Padding S/M/L (6/10/16 %), Corners 0/12/24, Shadow switch on. Not an undo step; file bar reads “W × H · framed W × H”; Copy and Save include it.",
    "Remove background: click subjects to keep or drop, Background None / White / Colour, dock swaps to Cancel and Remove background. On a UI screenshot (one subject ≥ 90 %) it turns Crop › Panel on instead.",
    "Copy text (G) reads the image on this Mac (Apple Vision first) and outlines each line; strip chip “5 lines · English”; click lines or drag a box to choose, ⌘C copies; a Copy text button joins the dock and Save steps down to outline. Normal dock: Copy and Save with a format caret (PNG · lossless, PNG · optimized, JPEG, WebP)."
  ]
});
