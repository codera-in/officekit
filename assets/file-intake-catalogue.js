/* The file intake tool catalogue: which tools take which dropped or opened files.
 * Read by file-intake-capabilities.js (the main window's "Choose a tool for your file") and, at build time, by
 * src-tauri/src/file_intake_catalogue.rs (the launcher panel's drop list), so the two always offer the same tools.
 * Everything between the two markers must stay strict JSON: no comments, no trailing commas, double quotes only.
 * Each group: its tools as [id, label, description], the file extensions they take ("*" means any file), the
 * adapter that hands files over, and how many files one run takes (min to max). An upload group may name the
 * page "input" that receives the files; otherwise its group decides (PDF and Statements have their own).
 * The launcher panel lists a group marked "lead" before the other file-type tools that fit the same files. */
window.OfficeKitFileIntakeCatalogue = /* catalogue-json-start */{
  "groups": [
    {
      "group": "PDF", "adapter": "upload", "min": 1, "max": 1,
      "extensions": ["pdf"],
      "tools": [
        ["pdf_editor", "Edit, annotate & sign PDF", "Edit supported text and images, annotate, or sign."],
        ["pdf_protect", "Protect PDF", "Add password protection to a PDF."],
        ["pdf_unlock", "Unlock PDF", "Create an unlocked copy of a password protected PDF."],
        ["pdf_split", "Split PDF", "Export selected pages or split into separate PDFs."],
        ["pdf_compress", "Compress PDF", "Reduce PDF size and compare the result."],
        ["pdf_metadata_strip", "Remove PDF metadata", "Create a copy without document metadata."],
        ["pdf_to_images", "Convert PDF to images", "Export PDF pages as image files."],
        ["pdf_table_extractor", "Extract tables", "Find tables and export them to a spreadsheet."],
        ["pdf_text_extract", "Extract text", "Read selectable text from the PDF."],
        ["pdf_delete_pages", "Delete PDF pages", "Create a copy with selected pages removed."],
        ["pdf_reorder_pages", "Reorder PDF pages", "Create a copy with pages in a new order."],
        ["pdf_rotate_pages", "Rotate pages", "Rotate selected pages and save a separate PDF."],
        ["pdf_metadata_view", "View PDF details", "Inspect metadata and page information."],
        ["pdf_watermark", "Add watermark", "Add a text or image watermark."],
        ["pdf_page_numbers", "Add page numbers", "Number pages with a chosen format."],
        ["pdf_resize_pages", "Resize pages", "Change page dimensions while preserving content."],
        ["pdf_grayscale", "Convert to grayscale", "Create a grayscale PDF copy."],
        ["pdf_flatten", "Flatten PDF", "Flatten supported annotations and form elements."],
        ["pdf_n_up", "Pages per sheet (N-up)", "Print 2, 4, 6 or 9 pages on each sheet."],
        ["pdf_booklet", "Make a booklet", "Reorder pages to fold and staple into a booklet."],
        ["pdf_crop_margins", "Crop margins", "Trim empty margins from every page."],
        ["pdf_header_footer", "Header & footer", "Add page numbers, a date or text to the top and bottom."]
      ]
    },
    {
      "group": "PDF", "adapter": "upload", "min": 1, "max": 50,
      "extensions": ["pdf"],
      "tools": [
        ["pdf_bates", "Bates numbering", "Number every page across the selected PDFs."]
      ]
    },
    {
      "group": "PDF", "adapter": "upload", "min": 2, "max": 2,
      "extensions": ["pdf"],
      "tools": [
        ["pdf_compare", "Compare PDFs", "See what changed between two versions of a PDF."],
        ["pdf_interleave", "Interleave PDFs", "Merge front and back scans page by page."]
      ]
    },
    {
      "group": "PDF", "adapter": "upload", "min": 1, "max": 1,
      "extensions": ["md", "markdown", "txt", "html", "htm"],
      "tools": [
        ["pdf_from_documents", "Documents to PDF", "Turn Markdown, text or HTML into a PDF."]
      ]
    },
    {
      "group": "Statements", "adapter": "upload", "min": 1, "max": 1,
      "extensions": ["pdf", "png", "jpg", "jpeg", "webp", "csv", "tsv"],
      "tools": [
        ["bank_statement", "Extract statement data", "Extract transactions to a spreadsheet with balance checks."]
      ]
    },
    {
      "group": "PDF", "adapter": "upload", "min": 2, "max": 30, "lead": true,
      "extensions": ["pdf"],
      "tools": [
        ["pdf_merge", "Merge PDFs", "Combine the selected PDFs in the chosen order."]
      ]
    },
    {
      "group": "Images", "adapter": "upload", "min": 1, "max": 1,
      "extensions": ["svg"],
      "tools": [
        ["image_converter", "Convert SVG image", "Convert SVG to a supported image format or PDF."]
      ]
    },
    {
      "group": "Images", "adapter": "native", "min": 1, "max": 500,
      "extensions": ["png", "jpg", "jpeg", "webp", "tif", "tiff", "bmp", "gif", "heic", "heif"],
      "tools": [
        ["image_batch", "Resize, convert & compress", "Make photos smaller, change their format or add steps, and save copies in a new folder."]
      ]
    },
    {
      "group": "Images", "adapter": "upload", "min": 1, "max": 1, "input": "screenshot-file-input",
      "extensions": ["png", "jpg", "jpeg", "webp", "tif", "tiff"],
      "tools": [
        ["screenshot_editor", "Annotate image", "Crop, blur, highlight, or mask an image."]
      ]
    },
    {
      "group": "Data", "adapter": "upload", "min": 1, "max": 1,
      "extensions": ["csv", "tsv", "tab", "txt", "xlsx", "xls", "json", "yaml", "yml"],
      "tools": [
        ["data_converter", "Convert spreadsheet or data", "Convert CSV, TSV, Excel, JSON, or YAML."]
      ]
    },
    {
      "group": "File utilities", "adapter": "native", "min": 1, "max": 30,
      "extensions": ["*"],
      "tools": [
        ["zip_create", "Create ZIP archive", "Package the selected files into a ZIP archive."],
        ["file_inspector", "Inspect files", "See each file’s real type, size, dates, permissions and checksums."],
        ["batch_rename", "Rename files", "Preview a consistent naming change for selected files."],
        ["file_split_join", "Split or join files", "Split a large file or join its parts again."]
      ]
    },
    {
      "group": "File utilities", "adapter": "compare", "min": 2, "max": 2,
      "extensions": ["*"],
      "tools": [
        ["file_compare", "Compare two files", "Check whether two selected files are identical and see where they differ."]
      ]
    },
    {
      "group": "Archives", "adapter": "native", "min": 1, "max": 1,
      "extensions": ["zip"],
      "tools": [
        ["zip_extract", "Extract ZIP archive", "Review the archive contents and extract selected files."],
        ["archive_inspector", "Inspect ZIP archive", "Browse archive contents and inspect supported files."]
      ]
    },
    {
      "group": "Privacy", "adapter": "upload", "min": 1, "max": 1,
      "extensions": ["txt", "md", "csv", "pdf", "png", "jpg", "jpeg", "webp", "tif", "tiff", "bmp", "gif", "docx", "xlsx", "pptx"],
      "tools": [
        ["pii_redaction", "Find & mask personal information", "Review detected sensitive values before creating a masked copy."]
      ]
    }
  ]
}/* catalogue-json-end */;
