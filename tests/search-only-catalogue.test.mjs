import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

// Catalogue entries found by search but not listed when browsing ("search_only": True in the catalogue).
// Pinned from the id list index.html held before the flag moved to the catalogue records.
export const SEARCH_ONLY_IDS = Object.freeze([
  'ergonomics_break', 'ergonomics_eyes', 'ergonomics_water', 'meeting_countdown', 'ergonomics_posture',
  'file_hash', 'file_type', 'file_info', 'symlink_inspector', 'file_age_finder', 'empty_file_finder', 'empty_folder_finder', 'file_compare',
  'zip_create', 'zip_extract', 'archive_inspector',
  'image_converter', 'image_resize', 'image_compress', 'image_rotate_flip', 'image_grayscale', 'image_adjust', 'image_border', 'image_dpi',
  'image_exif_view', 'image_palette', 'image_collage', 'image_contact_sheet', 'image_compare', 'image_data_uri', 'image_text',
  'json_compare', 'text_diff', 'timestamp_converter', 'uuid_generator', 'text_metrics', 'text_case', 'devtools_format', 'url_codec',
  'jwt_inspector', 'crypto_hashes', 'network_dns', 'network_ping', 'network_interfaces',
  'data_clean_explore', 'data_profile', 'data_duplicates', 'data_validate', 'data_chart',
  'invoice_proforma', 'invoice_receipt', 'invoice_credit_note', 'invoice_purchase_order', 'invoice_packing_slip', 'invoice_expense_report', 'invoice_amount_in_words',
  'pdf_odd_even_pages', 'pdf_even_pages', 'pdf_delete_blank_pages', 'pdf_reverse_pages', 'pdf_date_stamp', 'pdf_restrict_permissions', 'pdf_inspect',
  'text_find_replace', 'text_extract_emails', 'text_extract_links', 'text_extract_phones', 'text_slug', 'text_strip_html', 'text_smart_quotes', 'text_placeholder',
  'markdown_to_html', 'html_to_markdown', 'markdown_toc',
  'text_dedupe_lines', 'text_sort_lines', 'text_reverse_lines', 'text_shuffle_lines', 'text_trim_lines', 'text_remove_empty_lines',
]);

test('the catalogue marks exactly the pinned search-only entries, with a boolean flag', () => {
  const tools = loadToolCatalog().tools;
  const ids = tools.filter(tool => tool.search_only).map(tool => tool.id);
  assert.deepEqual([...ids].sort(), [...SEARCH_ONLY_IDS].sort());
  for (const tool of tools) assert.ok(tool.search_only === undefined || tool.search_only === true, `${tool.id} search_only is true or absent`);
});

test('browsing hides search-only entries by their catalogue flag, not an id list', () => {
  assert.doesNotMatch(html, /OFFICEKIT_SEARCH_ONLY_TOOL_IDS/);
  const source = html.match(/const officekitBrowsableTools = [^\n]+/)?.[0];
  assert.ok(source);
  const context = {};
  vm.runInNewContext(`${source}\nthis.browse = officekitBrowsableTools;`, context);
  const browsed = context.browse(loadToolCatalog().tools).map(tool => tool.id);
  for (const id of SEARCH_ONLY_IDS) assert.equal(browsed.includes(id), false, `${id} is not browsed`);
  assert.equal(browsed.length, loadToolCatalog().tools.length - SEARCH_ONLY_IDS.length);
});
