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
    {"id": "json_compare", "name": "JSON Compare", "category": "Developer & network", "tab": "workspace", "desc": "Compare two JSON texts by structure; this is Compare, Text: key order is ignored and changes are listed by path", "icon": "fa-code-compare"},
    {"id": "text_diff", "name": "Text Diff", "category": "Developer & network", "tab": "workspace", "desc": "Compare two texts line by line, side by side or as a patch; this is Compare, Text", "icon": "fa-file-lines"},
    {"id": "timestamp_converter", "name": "Timestamp Converter", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Timestamp: any date or Unix time in, every format and up to eight time zones out", "icon": "fa-clock"},
    {"id": "uuid_generator", "name": "UUID Generator", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, UUID: v4, v7 or v5 in batches of up to 1,000, with copy and export", "icon": "fa-hashtag"},
    {"id": "qr_generator", "name": "QR code", "category": "Images", "tab": "developer", "desc": "Make a QR code for a link, Wi-Fi network, text, contact or email as you type; copy it or save a PNG or SVG; generated on this Mac", "icon": "fa-qrcode"},
    {"id": "text_metrics", "name": "Text Metrics", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Text: count characters, words, lines and bytes as you type", "icon": "fa-ruler-combined"},
    {"id": "text_case", "name": "Change Case", "category": "Developer & network", "tab": "converter", "desc": "Developer utilities, Text: every case style at once, with a language setting for Turkish and Azeri", "icon": "fa-font"},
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
}
