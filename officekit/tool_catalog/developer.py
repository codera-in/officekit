"""Developer slice catalogue entries (D04, D10–D11, D15–D17, UI item 21).

Browsing "Developer & network" lists four tools (UI item 21): Developer utilities (``developer_utilities``), Compare
(``folder_compare``, also shown under Files), Spreadsheet & Data Converter and Network diagnostics (``network_diagnostics``).
The seven IDs below that were separate tools are search entries only: the app hides them from browsing and each opens the
merged tool, tab or view. QR code moved to the Images category.

All of these are development-only: none is listed in release-profile.json. In the private beta the app treats
``developer_utilities`` as allowed when the released ``devtools_format`` is, because it replaces it.
"""

TOOLS = [
    {"id": "developer_utilities", "name": "Developer utilities", "category": "Developer & network", "tab": "converter", "desc": "JSON, Base64, URL, JWT, hash, time, text and UUID tools that answer as you type; nothing is saved or sent", "icon": "fa-terminal"},
    {"id": "network_diagnostics", "name": "Network diagnostics", "category": "Developer & network", "tab": "network", "desc": "Check whether a host is reachable and what its DNS says, and see this Mac's connection", "icon": "fa-ethernet"},
    {"id": "json_compare", "search_only": True, "name": "JSON Compare", "category": "Developer & network", "tab": "workspace", "desc": "Compare two JSON texts by structure; this is Compare, Text: key order is ignored and changes are listed by path", "icon": "fa-code-compare"},
    {"id": "text_diff", "search_only": True, "name": "Text Diff", "category": "Developer & network", "tab": "workspace", "desc": "Compare two texts line by line, side by side or as a patch; this is Compare, Text", "icon": "fa-file-lines"},
    {"id": "timestamp_converter", "search_only": True, "name": "Timestamp Converter", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Timestamp: any date or Unix time in, every format and up to eight time zones out", "icon": "fa-clock"},
    {"id": "uuid_generator", "search_only": True, "name": "UUID Generator", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, UUID: v4, v7 or v5 in batches of up to 1,000, with copy and export", "icon": "fa-hashtag"},
    {"id": "qr_generator", "name": "QR code", "category": "Images", "tab": "developer", "desc": "Make a QR code for a link, Wi-Fi network, text, contact or email as you type; copy it or save a PNG or SVG; generated on this Mac", "icon": "fa-qrcode"},
    {"id": "text_metrics", "search_only": True, "name": "Text Metrics", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Text: count characters, words, lines and bytes as you type", "icon": "fa-ruler-combined"},
    {"id": "text_case", "search_only": True, "name": "Change Case", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Text: every case style at once, with a language setting for Turkish and Azeri", "icon": "fa-font"},
    # Tools batch 1 (TB-7, TB-11): search entries only; each opens the Spreadsheet & Data Converter in
    # Clean & explore with a preset (tab). Development profile: not in release-profile.json.
    {"id": "data_clean_explore", "search_only": True, "name": "Clean & explore a table", "category": "Developer & network", "tab": "converter", "desc": "Spreadsheet & Data Converter, Clean & explore: see every row, fix columns with steps you can undo, then export; the original file never changes", "icon": "fa-table"},
    {"id": "data_profile", "search_only": True, "name": "Profile table columns", "category": "Developer & network", "tab": "converter", "desc": "Spreadsheet & Data Converter, Profile: type, blanks, distinct values, min, max and the most common value of every column", "icon": "fa-table-list"},
    {"id": "data_duplicates", "search_only": True, "name": "Find duplicate rows", "category": "Developer & network", "tab": "converter", "desc": "Spreadsheet & Data Converter, Clean & explore: find rows that repeat on every column or chosen columns and remove them, keeping the first", "icon": "fa-clone"},
    {"id": "data_validate", "search_only": True, "name": "Validate table data", "category": "Developer & network", "tab": "converter", "desc": "Spreadsheet & Data Converter, Rules: required, unique, number and date ranges, lists, email, URL, phone and patterns, with the failing rows", "icon": "fa-list-check"},
    {"id": "data_chart", "search_only": True, "name": "Chart a table", "category": "Developer & network", "tab": "converter", "desc": "Spreadsheet & Data Converter, Chart: a bar or line chart of a column summed, counted or averaged by group; copy it or save SVG or PNG", "icon": "fa-chart-column"},
    # Tools batch 1 (TB-8): Lines and Find are views of Developer utilities and browse entries; the rest are
    # search entries only (hidden from browsing in index.html) that open their view with a preset.
    {"id": "text_lines", "name": "Sort & clean lines", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Lines: trim, remove empty lines and duplicates, sort A to Z, naturally or by length, reverse or shuffle", "icon": "fa-arrow-down-a-z"},
    {"id": "text_dedupe_lines", "search_only": True, "name": "Remove duplicate lines", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Lines: switched to remove repeated lines", "icon": "fa-clone"},
    {"id": "text_sort_lines", "search_only": True, "name": "Sort lines", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Lines: set to sort A to Z", "icon": "fa-arrow-down-a-z"},
    {"id": "text_reverse_lines", "search_only": True, "name": "Reverse lines", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Lines: set to reverse the order", "icon": "fa-arrow-up"},
    {"id": "text_shuffle_lines", "search_only": True, "name": "Shuffle lines", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Lines: set to shuffle", "icon": "fa-shuffle"},
    {"id": "text_trim_lines", "search_only": True, "name": "Trim spaces from lines", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Lines: switched to trim spaces", "icon": "fa-scissors"},
    {"id": "text_remove_empty_lines", "search_only": True, "name": "Remove empty lines", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Lines: switched to drop empty lines", "icon": "fa-minus"},
    {"id": "text_find", "name": "Find, replace & extract", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Find: replace text or a pattern with groups, or list every email, link, phone number, number or tag", "icon": "fa-magnifying-glass"},
    {"id": "text_find_replace", "search_only": True, "name": "Find and replace", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Find: replace words or a pattern, with match case, whole words and $1 groups", "icon": "fa-right-left"},
    {"id": "text_extract_emails", "search_only": True, "name": "Extract email addresses", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Find: list every email address in a text, without duplicates", "icon": "fa-at"},
    {"id": "text_extract_links", "search_only": True, "name": "Extract links", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Find: list every web link in a text, without duplicates", "icon": "fa-link"},
    {"id": "text_extract_phones", "search_only": True, "name": "Extract phone numbers", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Find: list every phone number of 7 to 15 digits in a text", "icon": "fa-phone"},
    {"id": "text_slug", "search_only": True, "name": "Slug from text", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Text: turn a title into a lowercase, hyphenated slug for a link or file name", "icon": "fa-link-slash"},
    {"id": "text_strip_html", "search_only": True, "name": "Remove HTML tags", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Text: the plain text of HTML, with entities decoded; nothing is loaded or run", "icon": "fa-code"},
    {"id": "text_smart_quotes", "search_only": True, "name": "Smart & straight quotes", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Text: switch between curly and straight quotes, and collapse repeated spaces", "icon": "fa-quote-left"},
    {"id": "text_placeholder", "search_only": True, "name": "Placeholder text", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Text: insert 1, 3, 5 or 10 paragraphs of placeholder text", "icon": "fa-paragraph"},
    # Tools batch 1 (TB-9): the Markdown view is a browse entry; the other three are search entries that
    # open it on the HTML tab, with Paste HTML on, or on the Outline tab.
    {"id": "markdown_editor", "name": "Markdown editor", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Markdown: write with a live preview, outline and table of contents; save .md, or download it as a web page or a printable document", "icon": "fa-pen-to-square"},
    {"id": "markdown_to_html", "search_only": True, "name": "Markdown to HTML", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Markdown: the escaped HTML of a Markdown document, to copy or download as a page", "icon": "fa-file-code"},
    {"id": "html_to_markdown", "search_only": True, "name": "HTML to Markdown", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Markdown: paste HTML and get Markdown; scripts, styles, forms and comments are removed", "icon": "fa-file-lines"},
    {"id": "markdown_toc", "search_only": True, "name": "Markdown table of contents", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Markdown: insert or update a linked table of contents from the headings", "icon": "fa-list-ol"},
]

KEYWORDS = {
    "developer_utilities": ["developer tools", "dev tools", "developer utilities", "json", "yaml", "base64", "jwt", "hash", "timestamp", "uuid", "text counts", "case converter", "url encode"],
    "network_diagnostics": ["network diagnostics", "dns", "ping", "check a host", "is host reachable", "network interfaces", "ip address", "this mac network", "dns lookup", "traceroute"],
    "json_compare": ["json diff", "compare json", "json compare", "json difference", "diff json", "structural diff", "json changes", "compare two json"],
    "text_diff": ["text diff", "diff text", "compare text", "patch", "unified diff", "side by side diff", "line diff", "markdown diff", "compare two texts"],
    "timestamp_converter": ["timestamp", "unix time", "epoch converter", "epoch to date", "unix timestamp", "time zone converter", "convert timestamp", "iso 8601", "date to epoch"],
    "uuid_generator": ["uuid", "guid", "uuid generator", "uuid v4", "uuid v7", "uuid v5", "random id", "bulk uuid"],
    "qr_generator": ["qr code", "qr generator", "make qr", "qr png", "qr svg", "barcode", "two dimensional code", "wifi qr", "wi-fi qr code", "share wifi", "link qr", "contact qr", "vcard qr"],
    "text_metrics": ["word count", "character count", "grapheme count", "line count", "text statistics", "count characters", "utf-8 bytes", "text metrics"],
    "text_case": ["change case", "uppercase", "lowercase", "title case", "camel case", "snake case", "kebab case", "sentence case", "constant case", "turkish case"],
    "data_clean_explore": ["clean csv", "clean data", "explore csv", "csv viewer", "view csv", "filter rows", "sort csv", "split column", "merge columns", "trim spaces", "fill blanks", "missing values", "fill missing values"],
    "data_profile": ["profile csv", "column profile", "data profile", "column statistics", "blank values", "distinct values"],
    "data_duplicates": ["duplicate rows", "remove duplicates", "dedupe csv", "find duplicates", "duplicate records"],
    "data_validate": ["validate csv", "data validation", "check data", "validation rules", "invalid rows", "check emails"],
    "data_chart": ["chart csv", "bar chart", "line chart", "graph data", "plot csv", "chart from spreadsheet"],
    "text_lines": ["clean lines", "natural sort", "line tools"],
    "text_dedupe_lines": ["remove duplicate lines", "dedupe lines", "unique lines"],
    "text_sort_lines": ["sort lines", "alphabetize lines", "sort a list"],
    "text_reverse_lines": ["reverse lines", "flip line order"],
    "text_shuffle_lines": ["shuffle lines", "randomize lines"],
    "text_trim_lines": ["trim lines", "strip spaces from lines"],
    "text_remove_empty_lines": ["remove empty lines", "delete blank lines"],
    "text_find": ["find text", "regex tester", "regular expression", "find matches", "extract from text", "search text pattern", "hashtags", "extract hashtags"],
    "text_find_replace": ["find and replace", "replace text", "regex replace", "search and replace", "replace all"],
    "text_extract_emails": ["extract emails", "email extractor", "find email addresses", "list emails"],
    "text_extract_links": ["extract links", "url extractor", "find urls", "list links"],
    "text_extract_phones": ["extract phone numbers", "phone number extractor", "find phone numbers", "list phone numbers"],
    "text_slug": ["slug", "slugify", "url slug", "text to slug", "permalink"],
    "text_strip_html": ["strip html", "remove html tags", "html to text", "plain text from html"],
    "text_smart_quotes": ["smart quotes", "curly quotes", "straight quotes", "single spaces", "remove double spaces"],
    "text_placeholder": ["placeholder text", "lorem ipsum", "dummy text", "filler text"],
    "markdown_editor": ["markdown", "markdown editor", "markdown preview", "md editor", "write markdown", "readme editor"],
    "markdown_to_html": ["markdown to html", "md to html", "render markdown", "convert markdown"],
    "html_to_markdown": ["html to markdown", "html to md", "convert html to markdown"],
    "markdown_toc": ["table of contents", "markdown toc", "toc generator", "headings outline"],
}
