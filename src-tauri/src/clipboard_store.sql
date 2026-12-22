-- The schema of clipboard.db, identical to officekit/engines/engine_clipboard.py. Safe to run again.
CREATE TABLE IF NOT EXISTS clips (
    id TEXT PRIMARY KEY,
    content_type TEXT NOT NULL,
    text_content TEXT NOT NULL,
    rich_content TEXT,
    image_data TEXT,
    category TEXT NOT NULL DEFAULT 'general',
    pinned INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    last_used_at REAL NOT NULL,
    char_count INTEGER NOT NULL DEFAULT 0,
    word_count INTEGER NOT NULL DEFAULT 0,
    byte_size INTEGER NOT NULL DEFAULT 0,
    source_app TEXT
);
CREATE INDEX IF NOT EXISTS idx_clips_created_at ON clips(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_clips_pinned ON clips(pinned DESC);
CREATE INDEX IF NOT EXISTS idx_clips_category ON clips(category);
CREATE INDEX IF NOT EXISTS idx_clips_pinned_used ON clips(pinned DESC, last_used_at DESC);

CREATE TABLE IF NOT EXISTS snippet_folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    icon TEXT NOT NULL DEFAULT 'fa-folder',
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS snippets (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    folder_id TEXT NOT NULL DEFAULT 'default',
    content TEXT NOT NULL,
    trigger_key TEXT,
    shortcut_number INTEGER,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL,
    FOREIGN KEY (folder_id) REFERENCES snippet_folders(id) ON DELETE SET DEFAULT
);
CREATE INDEX IF NOT EXISTS idx_snippets_folder ON snippets(folder_id);
CREATE INDEX IF NOT EXISTS idx_snippets_trigger ON snippets(trigger_key);

CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
