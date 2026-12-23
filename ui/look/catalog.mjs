// What the File first design lists: each page once, in plain words, by group and job.
// Names that only open another page (the app's MERGED_TOOL_IDS and slice maps) are in FOLD: search still finds them.
export const LIST = {
  PDF: {
    'Combine and split': { pdf_merge: 'Merge', pdf_split: 'Split', pdf_interleave: 'Interleave two scans', pdf_n_up: 'Several pages per sheet', pdf_booklet: 'Booklet' },
    'Change pages': { pdf_delete_pages: 'Delete pages', pdf_reorder_pages: 'Reorder pages', pdf_rotate_pages: 'Rotate pages', pdf_resize_pages: 'Resize pages', pdf_crop_margins: 'Crop margins' },
    'Mark up and sign': { pdf_editor: 'Edit, annotate and sign', pdf_watermark: 'Watermark', pdf_page_numbers: 'Page numbers', pdf_header_footer: 'Header, footer and date', pdf_bates: 'Bates numbers' },
    'Shrink and convert': { pdf_compress: 'Compress', pdf_to_images: 'Pages to images', pdf_from_images: 'Images to PDF', pdf_from_documents: 'Text or web page to PDF', pdf_table_extractor: 'Tables to Excel or CSV', pdf_text_extract: 'Text from a PDF', pdf_grayscale: 'Make it gray' },
    'Protect and check': { pdf_protect: 'Add a password', pdf_unlock: 'Remove a password', pdf_compare: 'Compare two PDFs', pdf_metadata_view: 'Inspect a PDF', pdf_flatten: 'Flatten forms and notes' }
  },
  Images: {
    'Change': { image_batch: 'Resize or convert photos', screenshot_editor: 'Edit an image', image_collage_sheet: 'Collage or contact sheet', image_icon_pack: 'App and web icons' },
    'Read and compare': { image_text: 'Text from an image', image_compare: 'Compare two images', image_data_uri: 'Image to data URI' },
    'Create': { qr_generator: 'QR code' }
  },
  'Audio & video': {
    'Record and transcribe': { voice_transcription: 'Speech to text', meeting_notes: 'Meeting notes', speech_coach: 'Speech coach' },
    'Convert': { media_toolkit: 'Shrink or convert media' }
  },
  'Files & storage': {
    'Free up space': { storage_analyzer: 'Clean up storage', dup_finder: 'Duplicate files', similar_images: 'Similar photos', applications: 'Applications', trash_restore: 'Restore from Trash' },
    'Work with files': { batch_rename: 'Rename files', find_files: 'Find files', archive_manager: 'Zip and unzip', file_split_join: 'Split or join a file' },
    'Check': { file_inspector: 'File details', folder_compare: 'Compare files, folders or text' }
  },
  'Text & tables': {
    'Tables': { data_converter: 'Convert a spreadsheet', data_clean_explore: 'Clean and explore a table' },
    'Text': { text_metrics: 'Count and tidy text', text_lines: 'Sort and clean lines', text_find: 'Find, replace and extract', markdown_editor: 'Markdown' }
  },
  'Money & numbers': {
    'Paperwork': { bank_statement: 'Bank statement to table', invoice_manager: 'Invoices and receipts' },
    'Loans and growth': { loan_emi: 'Loan payments', compound_interest: 'Compound interest', simple_interest: 'Simple interest', roi: 'Return on investment', cagr: 'Growth rate' },
    'Business': { vat_salestax: 'VAT and sales tax', margin_markup: 'Margin and markup', break_even: 'Break-even', freelance_rate: 'Hourly rate', depreciation: 'Depreciation' },
    'Dates and time': { date_difference: 'Days between dates', business_days: 'Business days', work_hours: 'Work hours', age_calculator: 'Age', time_zone_converter: 'Time zones' },
    'Maths and units': { units_convert: 'Convert units', math_eval: 'Scientific calculator', everyday_percentages: 'Percentages', weighted_average: 'Average', fractions_ratios: 'Fractions and ratios', descriptive_statistics: 'Statistics', geometry: 'Geometry', quadratic_solver: 'Quadratic equation', gcd_lcm: 'GCD and LCM' }
  },
  Privacy: {
    'Hide details': { pii_redaction: 'Hide personal details', pdf_metadata_strip: 'Remove details stored in a PDF', image_exif_strip: 'Remove location from photos' },
    'Stay safe': { password_generator: 'Make a password', security_check: 'Security check' }
  },
  'This Mac': {
    'See how it’s doing': { system_resources: 'About this Mac', startup_items: 'Startup items' },
    'Everyday': { clipboard_manager: 'Clipboard and snippets', global_launcher: 'Launcher', window_layouts: 'Window layouts' },
    'Look after yourself': { ergonomics_break: 'Break reminders', ergonomics_eyes: 'Eye rest reminders', ergonomics_water: 'Water reminders', ergonomics_posture: 'Head angle with AirPods', meeting_countdown: 'Meeting countdown' }
  },
  Developer: {
    'Data': { devtools_format: 'JSON and YAML', jwt_inspector: 'JWT', url_codec: 'URL encode and decode', developer_utilities: 'Base64 and hashes', uuid_generator: 'UUID', timestamp_converter: 'Timestamp' },
    'Network and color': { network_diagnostics: 'Network check', color_converter: 'Convert a color', color_reader: 'Pick a color' }
  }
};
const to = (page, ids) => Object.fromEntries(ids.split(' ').map(id => [id, page]));
export const FOLD = {
  ...to('pdf_split', 'pdf_odd_even_pages pdf_even_pages'), ...to('pdf_delete_pages', 'pdf_delete_blank_pages'), ...to('pdf_reorder_pages', 'pdf_reverse_pages'),
  ...to('pdf_header_footer', 'pdf_date_stamp'), ...to('pdf_protect', 'pdf_restrict_permissions'), ...to('pdf_metadata_view', 'pdf_inspect'),
  ...to('image_batch', 'image_converter image_resize image_compress image_rotate_flip image_grayscale image_adjust image_border image_dpi'),
  ...to('image_collage_sheet', 'image_collage image_contact_sheet'), ...to('file_inspector', 'image_exif_view image_palette file_hash file_type file_info'),
  ...to('find_files', 'file_age_finder empty_file_finder empty_folder_finder symlink_inspector'), ...to('archive_manager', 'zip_create zip_extract archive_inspector'),
  ...to('folder_compare', 'file_compare json_compare text_diff'), ...to('network_diagnostics', 'network_dns network_ping network_interfaces'), ...to('developer_utilities', 'crypto_hashes'),
  ...to('data_clean_explore', 'data_profile data_duplicates data_validate data_chart'), ...to('text_metrics', 'text_case text_slug text_strip_html text_smart_quotes text_placeholder'),
  ...to('text_lines', 'text_dedupe_lines text_sort_lines text_reverse_lines text_shuffle_lines text_trim_lines text_remove_empty_lines'),
  ...to('text_find', 'text_find_replace text_extract_emails text_extract_links text_extract_phones'), ...to('markdown_editor', 'markdown_to_html html_to_markdown markdown_toc'),
  ...to('invoice_manager', 'invoice_proforma invoice_receipt invoice_credit_note invoice_purchase_order invoice_packing_slip invoice_expense_report invoice_amount_in_words'), ...to('system_resources', 'system_info')
};
// These open part of another group's page, but are looked for in their own.
export const GROUP = { image_exif_view: 'Images', image_palette: 'Images', text_diff: 'Text & tables', json_compare: 'Developer' };
// Plain names for the ones above whose catalogue name is a term; the catalogue's own name still finds them.
export const CALLED = {
  pdf_odd_even_pages: 'Keep odd pages', pdf_even_pages: 'Keep even pages', pdf_delete_blank_pages: 'Delete blank pages', pdf_reverse_pages: 'Reverse the page order', pdf_date_stamp: 'Stamp the date on a PDF',
  pdf_restrict_permissions: 'Stop printing or copying', pdf_inspect: 'Fonts, attachments and security', image_converter: 'Convert a picture', image_resize: 'Resize a picture', image_compress: 'Make a picture smaller',
  image_rotate_flip: 'Rotate or flip a picture', image_grayscale: 'Make a picture black and white', image_adjust: 'Brightness and color', image_border: 'Border and rounded corners', image_dpi: 'Print size of a picture',
  image_collage: 'Collage', image_contact_sheet: 'Contact sheet', image_exif_view: 'Camera and location details', image_palette: 'Main colors in a picture', file_hash: 'Check a file’s fingerprint', file_type: 'What kind of file is this',
  file_info: 'Size and dates of a file', file_age_finder: 'Find files by date', empty_file_finder: 'Find empty files', empty_folder_finder: 'Find empty folders', symlink_inspector: 'Find broken links to files',
  zip_create: 'Make a ZIP', zip_extract: 'Open a ZIP', archive_inspector: 'See what is in a ZIP', json_compare: 'Compare two JSON texts', text_diff: 'Compare two texts', network_dns: 'Look up a web address', network_ping: 'Ping a server',
  network_interfaces: 'This Mac’s network addresses', crypto_hashes: 'Fingerprints of a text (hashes)', data_profile: 'What is in each column', data_validate: 'Check a table against rules', text_case: 'Change capital letters',
  text_slug: 'Text for a web address', text_smart_quotes: 'Curly or straight quotes'
};
// Two names for one and the same page: search shows it once, under the page's own name.
export const SAME = { system_info: 'system_resources' };
// Other words people type for a page
export const SAY = {
  pdf_compress: 'make smaller reduce shrink size', image_batch: 'smaller reduce shrink size photo picture many jpg png', pdf_merge: 'combine join together', pdf_split: 'split separate extract', pdf_unlock: 'unlock decrypt open locked',
  pdf_protect: 'lock encrypt', pdf_editor: 'signature write fill form', pdf_to_images: 'jpg png photo', pdf_from_images: 'photo jpg combine', voice_transcription: 'dictate recording transcribe audio', storage_analyzer: 'free up space disk full',
  dup_finder: 'free up space same', similar_images: 'free up space', loan_emi: 'home mortgage interest emi', bank_statement: 'excel csv transactions', pii_redaction: 'redact mask black out private', image_text: 'ocr copy read', archive_manager: 'extract archive'
};
// What each page is for, in one short line under its card
export const WHAT = {
  pdf_merge: 'Join several PDFs into one', pdf_split: 'Take pages out, or cut one PDF into several', pdf_interleave: 'Fronts and backs, back in order', pdf_n_up: 'Two, four or more pages on a sheet', pdf_booklet: 'Pages in order for printing and folding',
  pdf_delete_pages: 'Take out pages you don’t need', pdf_reorder_pages: 'Drag pages into the order you want', pdf_rotate_pages: 'Turn sideways or upside-down pages', pdf_resize_pages: 'Make every page A4, Letter or your own size', pdf_crop_margins: 'Trim the white around the pages',
  pdf_editor: 'Change text, add notes, sign and fill in', pdf_watermark: 'Put words like “Draft” across the pages', pdf_page_numbers: 'Number the pages where you like', pdf_header_footer: 'A line of text or a date on every page', pdf_bates: 'A running number for legal files',
  pdf_compress: 'Make a big PDF small enough to send', pdf_to_images: 'Save each page as a picture', pdf_from_images: 'Photos or scans in one PDF', pdf_from_documents: 'Turn text, Markdown or HTML into a PDF', pdf_table_extractor: 'Get tables out as a spreadsheet', pdf_text_extract: 'Copy or save the words in a PDF', pdf_grayscale: 'Take the color out before printing',
  pdf_protect: 'Only people with the password can open it', pdf_unlock: 'Open it without typing the password again', pdf_compare: 'See what changed between two versions', pdf_metadata_view: 'Pages, fonts, author and what’s inside', pdf_flatten: 'Make filled-in forms and notes permanent',
  image_batch: 'Change size, type or quality of many at once', screenshot_editor: 'Crop, mark up, blur or cut out', image_collage_sheet: 'Several pictures on one page', image_icon_pack: 'Every icon size from one picture',
  image_text: 'Copy the words out of a picture', image_compare: 'Spot what’s different between two', image_data_uri: 'A picture as text to paste into a web page', qr_generator: 'For a link, Wi-Fi, contact or any text',
  voice_transcription: 'Speak or drop a recording, get the words', meeting_notes: 'Record a meeting, get notes and tasks', speech_coach: 'See your pace and filler words as you talk', media_toolkit: 'Smaller videos, sound and pictures, or another format',
  storage_analyzer: 'See what takes up space and clear it', dup_finder: 'Find exact copies and keep one', similar_images: 'Find near-identical shots', applications: 'See each app’s size and remove it fully', trash_restore: 'Put back what OfficeKit moved there',
  batch_rename: 'New names for many files at once', find_files: 'Old, empty or broken files in a folder', archive_manager: 'Make a ZIP or open one', file_split_join: 'Cut a big file up, or put it back',
  file_inspector: 'Real type, size, dates and checksums', folder_compare: 'See what’s new, changed or missing',
  data_converter: 'Between CSV, Excel, JSON and YAML', data_clean_explore: 'Fix columns, remove repeats, draw charts', text_metrics: 'Words, characters and letter case', text_lines: 'Sort, trim and remove repeated lines', text_find: 'Replace words, or list emails and links', markdown_editor: 'Write with a live preview',
  bank_statement: 'From a PDF or photo to rows you can check', invoice_manager: 'Make them as PDFs and keep track',
  loan_emi: 'What you pay each month and in total', compound_interest: 'How savings grow with interest on interest', simple_interest: 'Interest on the first amount only', roi: 'What you made on what you put in', cagr: 'Average growth per year',
  vat_salestax: 'Add tax to a price, or take it out', margin_markup: 'Profit from cost and price', break_even: 'How many you must sell to cover costs', freelance_rate: 'What to charge to earn what you want', depreciation: 'What something is worth each year',
  date_difference: 'Days, weeks and months between two dates', business_days: 'Working days, without weekends and holidays', work_hours: 'Hours in a shift, minus breaks', age_calculator: 'In years, months and days', time_zone_converter: 'What time it is there',
  units_convert: 'Length, weight, volume, temperature and more', math_eval: 'Type a sum, see the answer', everyday_percentages: 'A share, a discount or a change', weighted_average: 'Of a list, with weights if you like', fractions_ratios: 'Add, multiply and simplify', descriptive_statistics: 'Mean, median, spread and range', geometry: 'Area and volume of common shapes', quadratic_solver: 'Solve ax² + bx + c = 0', gcd_lcm: 'What numbers share',
  pii_redaction: 'Mask names, emails and numbers in a file', pdf_metadata_strip: 'Author, dates and app names', image_exif_strip: 'So a photo doesn’t say where it was taken', password_generator: 'Strong and random, or easy to remember', security_check: 'Is this Mac set up safely?',
  system_resources: 'What is slowing it down, its chip, memory and macOS', startup_items: 'What opens when you log in',
  clipboard_manager: 'Everything you copied, and text you reuse', global_launcher: 'Open apps, files and tools by typing', window_layouts: 'Snap windows into halves and corners',
  ergonomics_break: 'A nudge to get up and stretch', ergonomics_eyes: 'Look away every 20 minutes', ergonomics_water: 'A nudge to drink', ergonomics_posture: 'Know when your head drops', meeting_countdown: 'Time left until your next meeting',
  devtools_format: 'Tidy, check and convert between them', jwt_inspector: 'Read a token and check its signature', url_codec: 'Make text safe for a link, and back', developer_utilities: 'Encode text, or fingerprint it', uuid_generator: 'Unique ids, one or many', timestamp_converter: 'Computer time to a real date, and back',
  network_diagnostics: 'Is it the Wi-Fi, the site or your provider?', color_converter: 'HEX, RGB, HSL and more', color_reader: 'From anywhere on the screen'
};
// Tasks people start with: id, icon, name, note
export const TASKS = [['pdf_compress', 'zip', 'Compress a PDF', 'Same quality. Scans may stay big'], ['pdf_merge', 'pdf', 'Merge PDFs', 'Join several into one'], ['pdf_editor', 'sign', 'Edit and sign a PDF', 'Change text, add notes, sign'], ['image_batch', 'img', 'Resize or convert photos', 'One photo or hundreds'], ['voice_transcription', 'mic', 'Recording to text', 'A meeting, call or voice note'], ['pdf_table_extractor', 'table', 'PDF tables to Excel', 'Check the rows before you save']];
export const PAGES = Object.entries(LIST).flatMap(([group, js]) => Object.entries(js).flatMap(([job, xs]) => Object.entries(xs).map(([id, name]) => ({ id, name, group, job }))));
export function check(tools) {
  const ids = tools.map(t => t[0]), pages = PAGES.map(p => p.id), all = [...pages, ...Object.keys(FOLD)];
  const bad = [...ids.filter(i => !all.includes(i)).map(i => 'missing ' + i), ...all.filter((i, n) => !ids.includes(i) || all.indexOf(i) !== n).map(i => 'unknown or twice ' + i), ...Object.values(FOLD).filter(i => !pages.includes(i)).map(i => 'no page ' + i)];
  if (bad.length) throw Error(bad.join(', '));
}
