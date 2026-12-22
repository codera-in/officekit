use std::cell::Cell;

use super::*;

thread_local! {
    static CLOCK: Cell<f64> = const { Cell::new(0.0) };
}

fn test_clock() -> f64 {
    CLOCK.with(Cell::get)
}

struct Fixture {
    directory: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let directory =
            std::env::temp_dir().join(format!("officekit-clipboard-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        Self { directory }
    }

    fn path(&self) -> PathBuf {
        self.directory.join("clipboard.db")
    }

    fn store(&self) -> ClipboardStore {
        ClipboardStore::open(&self.path()).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}

fn add(store: &ClipboardStore, text: &str) -> Value {
    let (status, answer) = store.handle(
        "POST",
        "/api/clipboard/clips",
        Some(&json!({ "text_content": text })),
    );
    assert_eq!(status, 200);
    answer["clip"].clone()
}

fn texts(store: &ClipboardStore) -> Vec<String> {
    let (_, answer) = store.handle("GET", "/api/clipboard/history?limit=200", None);
    let clips = answer["clips"].as_array().unwrap();
    clips
        .iter()
        .map(|clip| clip["text_content"].as_str().unwrap().to_string())
        .collect()
}

fn set(store: &ClipboardStore, values: Value) -> Value {
    let (status, answer) = store.handle("POST", "/api/clipboard/global-settings", Some(&values));
    assert_eq!(status, 200, "{answer}");
    answer["settings"].clone()
}

type Names = Vec<(String, String)>;

fn fill(value: &Value, names: &Names) -> Value {
    match value {
        Value::String(text) => {
            let filled = names.iter().fold(text.clone(), |text, (name, found)| {
                text.replace(&format!("{{{name}}}"), found)
            });
            Value::String(filled)
        }
        Value::Array(items) => items.iter().map(|item| fill(item, names)).collect(),
        Value::Object(items) => items
            .iter()
            .map(|(key, item)| (key.clone(), fill(item, names)))
            .collect::<Map<_, _>>()
            .into(),
        other => other.clone(),
    }
}

/// The answer with ids and times replaced, as in tests/test_clipboard_parity_unittest.py.
fn plain(value: &Value, names: &Names) -> Value {
    match value {
        Value::Array(items) => items.iter().map(|item| plain(item, names)).collect(),
        Value::Object(items) => {
            let mut out = Map::new();
            for (key, item) in items {
                let item = match key.as_str() {
                    "created_at"
                    | "last_used_at"
                    | "updated_at"
                    | "exported_at"
                    | "capture_paused_until"
                        if !item.is_null() =>
                    {
                        json!("<time>")
                    }
                    "id" | "folder_id"
                        if !["default", "missing", "f1", "s1"]
                            .contains(&item.as_str().unwrap_or("")) =>
                    {
                        let name = names.iter().find(|(_, found)| item == found.as_str());
                        json!(name.map_or("<id>".into(), |(name, _)| format!("<{name}>")))
                    }
                    _ => plain(item, names),
                };
                out.insert(key.clone(), item);
            }
            out.into()
        }
        other => other.clone(),
    }
}

#[test]
fn rust_answers_the_shared_requests_exactly_as_python_does() {
    let fixture = Fixture::new();
    let store = fixture.store();
    let steps: Vec<Value> =
        serde_json::from_str(include_str!("../../tests/fixtures/clipboard-parity.json")).unwrap();
    assert!(steps.len() > 100);
    let mut names = Names::new();
    let mut differences = Vec::new();
    for step in &steps {
        let target = fill(&step["target"], &names);
        let body = step.get("body").map(|body| fill(body, &names));
        let (status, answer) = store.handle(
            step["method"].as_str().unwrap(),
            target.as_str().unwrap(),
            body.as_ref(),
        );
        for (name, pointer) in step["save"].as_object().into_iter().flatten() {
            let found = answer.pointer(pointer.as_str().unwrap()).unwrap();
            names.push((name.clone(), found.as_str().unwrap().into()));
        }
        let got = json!({"status": status, "answer": plain(&answer, &names)});
        if got != step["expect"] {
            differences.push(format!(
                "{} {} {}\n  python {}\n  rust   {got}",
                step["method"], step["target"], step["body"], step["expect"]
            ));
        }
    }
    assert!(differences.is_empty(), "{}", differences.join("\n"));
}

#[test]
fn retention_applies_by_count_by_age_and_on_start_and_spares_pinned_clips() {
    let fixture = Fixture::new();
    CLOCK.with(|clock| clock.set(1_000_000.0));
    let open = || ClipboardStore::open_with(&fixture.path(), 50, test_clock).unwrap();
    let store = open();
    let pinned = add(&store, "pinned");
    let pin = format!(
        "/api/clipboard/clips/{}/pin",
        pinned["id"].as_str().unwrap()
    );
    store.handle("POST", &pin, Some(&json!({"pinned": true})));
    for number in 0..55 {
        CLOCK.with(|clock| clock.set(clock.get() + 1.0));
        add(&store, &format!("clip {number}"));
    }
    let kept = texts(&store);
    assert_eq!(kept.len(), 50);
    assert_eq!((kept[0].as_str(), kept[1].as_str()), ("pinned", "clip 54"));

    CLOCK.with(|clock| clock.set(clock.get() + 3.0 * 86_400.0));
    set(&store, json!({"retention_days": 1}));
    assert_eq!(
        texts(&store),
        ["pinned"],
        "tighter retention applies at once"
    );

    set(&store, json!({"retention_days": 30}));
    add(&store, "left behind");
    CLOCK.with(|clock| clock.set(clock.get() + 40.0 * 86_400.0));
    assert_eq!(texts(&open()), ["pinned"], "retention applies on start");
}

#[test]
fn a_timed_pause_ends_by_itself() {
    let fixture = Fixture::new();
    CLOCK.with(|clock| clock.set(1_000.0));
    let store = ClipboardStore::open_with(&fixture.path(), 50, test_clock).unwrap();
    let paused = set(&store, json!({"capture_pause": "15m"}));
    assert_eq!(paused["capture_paused_until"], 1_900.0);
    assert_eq!(paused["capture_paused"], true);
    CLOCK.with(|clock| clock.set(1_900.0));
    let (_, answer) = store.handle("GET", "/api/clipboard/global-settings", None);
    assert_eq!(answer["settings"]["capture_paused"], false);
    assert_eq!(answer["settings"]["capture_pause"], "off");
    assert_eq!(answer["settings"]["capture_paused_until"], Value::Null);
}

#[test]
fn an_older_database_gains_the_new_column_and_keeps_its_clips() {
    let fixture = Fixture::new();
    let connection = Connection::open(fixture.path()).unwrap();
    connection
        .execute_batch(
            "CREATE TABLE clips (id TEXT PRIMARY KEY, content_type TEXT NOT NULL, text_content TEXT NOT NULL,
                rich_content TEXT, image_data TEXT, category TEXT NOT NULL DEFAULT 'general',
                pinned INTEGER NOT NULL DEFAULT 0, created_at REAL NOT NULL, last_used_at REAL NOT NULL,
                char_count INTEGER NOT NULL DEFAULT 0, word_count INTEGER NOT NULL DEFAULT 0,
                byte_size INTEGER NOT NULL DEFAULT 0, source_app TEXT);
             INSERT INTO clips VALUES ('legacy', 'text', 'old', NULL, NULL, 'general', 0, 4102444800, 4102444800, 3, 1, 3, NULL);",
        )
        .unwrap();
    drop(connection);
    let store = fixture.store();
    let (_, answer) = store.handle("GET", "/api/clipboard/clips/legacy", None);
    assert_eq!(answer["clip"]["source_bundle_id"], Value::Null);
    assert_eq!(answer["clip"]["text_content"], "old");
    fixture.store();
}

#[test]
fn a_damaged_setting_falls_back_to_its_default() {
    let fixture = Fixture::new();
    let store = fixture.store();
    let connection = store.connect().unwrap();
    connection
        .execute_batch(
            "INSERT INTO settings VALUES ('retention_days', 'not json'), ('mystery', '1')",
        )
        .unwrap();
    let settings = store.settings(&connection).unwrap();
    assert_eq!(settings["retention_days"], 30);
    assert!(!settings.contains_key("mystery"));
}

#[test]
fn copies_from_two_writers_at_once_are_all_kept() {
    // The Python API and the app both write this file until the gateway takes over the routes.
    let fixture = Fixture::new();
    fixture.store();
    let writers: Vec<_> = (0..2)
        .map(|writer| {
            let path = fixture.path();
            std::thread::spawn(move || {
                let store = ClipboardStore::open(&path).unwrap();
                for number in 0..40 {
                    add(&store, &format!("{writer}-{number}"));
                }
            })
        })
        .collect();
    for writer in writers {
        writer.join().unwrap();
    }
    assert_eq!(texts(&fixture.store()).len(), 80);
}

#[cfg(unix)]
#[test]
fn only_the_user_can_read_the_database() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Fixture::new();
    fixture.store();
    let mode = std::fs::metadata(fixture.path())
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600);
}

#[test]
fn unknown_routes_and_an_unusable_file_are_refused() {
    let fixture = Fixture::new();
    let store = fixture.store();
    for (method, target, status) in [
        ("PUT", "/api/clipboard/global-settings", 405),
        ("PATCH", "/api/clipboard/global-settings", 405),
        ("DELETE", "/api/clipboard/history", 405),
        ("PUT", "/api/clipboard/clips/abc", 405),
        ("GET", "/api/clipboard/clips/abc/pin", 405),
        ("GET", "/api/clipboard/snippets/render", 405),
        ("GET", "/api/clipboard/nothing", 404),
        ("GET", "/api/clipboard/clips/abc/other", 404),
        ("GET", "/api/other", 404),
    ] {
        assert_eq!(
            store.handle(method, target, None).0,
            status,
            "{method} {target}"
        );
    }
    assert!(ClipboardStore::open(&fixture.directory).is_err());
}

#[test]
fn words_and_sentences_get_the_capitals_python_gives_them() {
    let as_name =
        |text: &str, name: &str| clipboard_text::transform(text, name).unwrap()["result"].clone();
    for (text, title, sentence) in [
        ("ΟΣ ΟΔΟΣ", "Ος Οδος", "Ος οδος"),
        ("ǳUNGLE ǇUBAV", "ǲungle ǈubav", "ǲungle ǉubav"),
        ("ßA they're ﬁNE", "Ssa They'Re Fine", "Ssa they're ﬁne"),
        ("ᾳΣ ᾀΑ", "ᾼς ᾈα", "ᾼς ᾀα"),
        ("ქართული ენა", "ქართული ენა", "ქართული ენა"),
        ("ONE. two! 3x", "One. Two! 3X", "One. Two! 3x"),
        ("", "", ""),
    ] {
        assert_eq!(as_name(text, "titlecase"), title);
        assert_eq!(as_name(text, "sentencecase"), sentence);
    }
}

#[test]
fn an_old_database_opened_from_several_places_at_once_gets_its_new_column_once() {
    for _ in 0..20 {
        let fixture = Fixture::new();
        drop(fixture.store());
        Connection::open(fixture.path())
            .unwrap()
            .execute_batch("ALTER TABLE clips DROP COLUMN source_bundle_id")
            .unwrap();
        let path = fixture.path();
        std::thread::scope(|scope| {
            for _ in 0..4 {
                scope.spawn(|| ClipboardStore::open(&path).unwrap());
            }
        });
        assert_eq!(
            add(&fixture.store(), "kept")["source_bundle_id"],
            Value::Null
        );
    }
}
