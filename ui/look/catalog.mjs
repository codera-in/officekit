// What the File first design lists: each page once, in plain words, by group and job.
// Names that only open another page (the app's MERGED_TOOL_IDS and slice maps) are in FOLD: search still finds them.
export const LIST = {
  PDF: {
    'Combine and split': { pdf_merge: 'Merge', pdf_split: 'Take pages out', pdf_interleave: 'Interleave two scans', pdf_n_up: 'Several pages per sheet', pdf_booklet: 'Booklet' },
    'Change pages': { pdf_delete_pages: 'Delete pages', pdf_reorder_pages: 'Reorder pages', pdf_rotate_pages: 'Rotate pages', pdf_resize_pages: 'Resize pages', pdf_crop_margins: 'Crop margins' },
    'Mark up and sign': { pdf_editor: 'Edit, annotate and sign', pdf_watermark: 'Watermark', pdf_page_numbers: 'Page numbers', pdf_header_footer: 'Header, footer and date', pdf_bates: 'Bates numbers' },
    'Shrink and convert': { pdf_compress: 'Compress', pdf_to_images: 'Pages to images', pdf_from_images: 'Images to PDF', pdf_from_documents: 'Documents to PDF', pdf_table_extractor: 'Tables to Excel or CSV', pdf_text_extract: 'Text from a PDF', pdf_grayscale: 'Make it gray' },
    'Protect and check': { pdf_protect: 'Add a password', pdf_unlock: 'Remove a password', pdf_compare: 'Compare two PDFs', pdf_metadata_view: 'Inspect a PDF', pdf_flatten: 'Flatten forms and notes' }
  },
  Images: {
    'Change': { image_batch: 'Resize or convert photos', screenshot_editor: 'Edit an image', image_collage_sheet: 'Collage or contact sheet', image_icon_pack: 'App and web icons' },
    'Read and compare': { image_text: 'Text from an image', image_compare: 'Compare two images', image_data_uri: 'Image to data URI' },
    'Create': { qr_generator: 'QR code' }
  },
  'Audio & video': {
    'Record and transcribe': { voice_transcription: 'Speech to text', meeting_notes: 'Meeting notes', speech_coach: 'Speech coach' },
    'Convert': { media_toolkit: 'Media toolkit' }
  },
  'Files & storage': {
    'Free up space': { storage_analyzer: 'Clean up storage', dup_finder: 'Duplicate files', similar_images: 'Similar photos', applications: 'Applications', trash_restore: 'Restore from Trash' },
    'Work with files': { batch_rename: 'Rename files', find_files: 'Find files', archive_manager: 'Zip and unzip', file_split_join: 'Split or join a file' },
    'Check': { file_inspector: 'File details', folder_compare: 'Compare files or folders' }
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
    'See how it’s doing': { system_info: 'About this Mac', system_resources: 'CPU and memory', startup_items: 'Startup items' },
    'Everyday': { clipboard_manager: 'Clipboard and snippets', global_launcher: 'Launcher', window_layouts: 'Window layouts' },
    'Look after yourself': { ergonomics_break: 'Break reminders', ergonomics_eyes: 'Eye rest reminders', ergonomics_water: 'Water reminders', ergonomics_posture: 'Head angle with AirPods', meeting_countdown: 'Meeting countdown' }
  },
  Developer: {
    'Data': { devtools_format: 'JSON and YAML', jwt_inspector: 'JWT', url_codec: 'URL encode and decode', developer_utilities: 'Base64 and hashes', uuid_generator: 'UUID', timestamp_converter: 'Timestamp' },
    'Network and colour': { network_diagnostics: 'Network check', color_converter: 'Convert a colour', color_reader: 'Pick a colour' }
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
  ...to('invoice_manager', 'invoice_proforma invoice_receipt invoice_credit_note invoice_purchase_order invoice_packing_slip invoice_expense_report invoice_amount_in_words')
};
// Other words people type for a page
export const SAY = {
  pdf_compress: 'make smaller reduce shrink size', image_batch: 'smaller reduce shrink size photo picture many jpg png', pdf_merge: 'combine join together', pdf_split: 'split separate extract', pdf_unlock: 'unlock decrypt open locked',
  pdf_protect: 'lock encrypt', pdf_editor: 'signature write fill form', pdf_to_images: 'jpg png photo', pdf_from_images: 'photo jpg combine', voice_transcription: 'dictate recording transcribe audio', storage_analyzer: 'free up space disk full',
  dup_finder: 'free up space same', similar_images: 'free up space', loan_emi: 'home mortgage interest emi', bank_statement: 'excel csv transactions', pii_redaction: 'redact mask black out private', image_text: 'ocr copy read', archive_manager: 'extract archive'
};
// Tasks people start with: id, icon, name, note
export const TASKS = [['pdf_compress', 'zip', 'Compress a PDF', 'Same quality. Scans may stay big'], ['pdf_merge', 'pdf', 'Merge PDFs', 'Join several into one'], ['pdf_editor', 'sign', 'Edit and sign a PDF', 'Change text, add notes, sign'], ['image_batch', 'img', 'Resize or convert photos', 'One photo or hundreds'], ['voice_transcription', 'mic', 'Recording to text', 'A meeting, call or voice note'], ['pdf_table_extractor', 'table', 'PDF tables to Excel', 'Check the rows before you save']];
export const PAGES = Object.entries(LIST).flatMap(([group, js]) => Object.entries(js).flatMap(([job, xs]) => Object.entries(xs).map(([id, name]) => ({ id, name, group, job }))));
export function check(tools) {
  const ids = tools.map(t => t[0]), pages = PAGES.map(p => p.id), all = [...pages, ...Object.keys(FOLD)];
  const bad = [...ids.filter(i => !all.includes(i)).map(i => 'missing ' + i), ...all.filter((i, n) => !ids.includes(i) || all.indexOf(i) !== n).map(i => 'unknown or twice ' + i), ...Object.values(FOLD).filter(i => !pages.includes(i)).map(i => 'no page ' + i)];
  if (bad.length) throw Error(bad.join(', '));
}
