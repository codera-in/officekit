//! Reads the saved media pipelines straight from their file, so listing them needs no Python.
//! Python's `engine_media_pipelines.py` still owns the file: it replaces it whole on every change, so a read
//! here always sees one complete version. Python also checks each operation, and any output name, again when a
//! job is submitted, so those are not repeated here.

use std::io::Read;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::{Map, Value};
use uuid::Uuid;

const MAX_PIPELINES: usize = 50;
const MAX_FILE_BYTES: u64 = 128 * 1024;
const MAX_NAME_CHARACTERS: usize = 64;
const MAX_OPERATIONS: usize = 8;

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Pipeline {
    pub id: Uuid,
    pub name: String,
    pub media: String,
    pub operations: Vec<Map<String, Value>>,
    #[serde(default)]
    pub output_name_template: Option<String>,
    state: String,
}

/// The file is there but cannot be used. It is never changed from here.
#[derive(Debug, PartialEq, Eq)]
pub struct Unreadable;

pub fn default_path() -> Option<PathBuf> {
    crate::clipboard_store::support_directory()
        .map(|directory| directory.join("media-pipelines.json"))
}

/// The saved pipelines; none when nothing was ever saved.
pub fn read(path: &Path) -> Result<Vec<Pipeline>, Unreadable> {
    let info = match std::fs::symlink_metadata(path) {
        Ok(info) => info,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err(Unreadable),
    };
    if !info.is_file() || info.len() > MAX_FILE_BYTES {
        return Err(Unreadable);
    }
    let mut raw = Vec::new();
    std::fs::File::open(path)
        .and_then(|file| file.take(MAX_FILE_BYTES + 1).read_to_end(&mut raw))
        .map_err(|_| Unreadable)?;
    if raw.len() as u64 > MAX_FILE_BYTES {
        return Err(Unreadable);
    }
    let pipelines: Vec<Pipeline> = serde_json::from_slice(&raw).map_err(|_| Unreadable)?;
    if pipelines.len() > MAX_PIPELINES || !pipelines.iter().all(is_valid) {
        return Err(Unreadable);
    }
    Ok(pipelines)
}

fn is_valid(pipeline: &Pipeline) -> bool {
    let name = pipeline.name.trim();
    !name.is_empty()
        && name.chars().count() <= MAX_NAME_CHARACTERS
        && !name.chars().any(|character| character < ' ')
        && ["image", "video", "pdf", "audio"].contains(&pipeline.media.as_str())
        && (1..=MAX_OPERATIONS).contains(&pipeline.operations.len())
        && pipeline.state == "paused"
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entry() -> Value {
        json!({
            "id": "4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b", "name": "Web", "media": "image",
            "operations": [{ "operationId": "image-optimize", "options": {} }],
            "outputNameTemplate": null, "state": "paused",
        })
    }

    fn with(key: &str, value: Value) -> Value {
        let mut changed = entry();
        changed[key] = value;
        changed
    }

    #[test]
    fn reads_what_python_saves_and_nothing_saved_is_an_empty_list() {
        let directory =
            std::env::temp_dir().join(format!("officekit-pipelines-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("media-pipelines.json");
        assert_eq!(read(&path), Ok(Vec::new()));

        let mut older = entry();
        older.as_object_mut().unwrap().remove("outputNameTemplate");
        let named = with("outputNameTemplate", json!("{name}-web"));
        let unusual = with("name", json!("Web\u{85}export\u{7f}"));
        std::fs::write(&path, json!([older, named, unusual]).to_string()).unwrap();
        let found = read(&path).unwrap();
        assert_eq!(found.len(), 3);
        assert_eq!(found[2].name, "Web\u{85}export\u{7f}");
        assert_eq!(found[0].name, "Web");
        assert_eq!(found[0].operations[0]["operationId"], "image-optimize");
        assert_eq!(found[1].output_name_template.as_deref(), Some("{name}-web"));
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn an_unusable_file_is_refused_whole_and_left_alone() {
        let directory =
            std::env::temp_dir().join(format!("officekit-pipelines-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("media-pipelines.json");
        let step = json!({ "operationId": "image-optimize", "options": {} });
        for bad in [
            "not json".to_string(),
            json!({}).to_string(),
            json!([with("id", json!("one"))]).to_string(),
            json!([with("name", json!("  "))]).to_string(),
            json!([with("name", json!("a\u{1f}b"))]).to_string(),
            json!([with("name", json!("x".repeat(65)))]).to_string(),
            json!([with("media", json!("text"))]).to_string(),
            json!([with("operations", json!([]))]).to_string(),
            json!([with("operations", json!(vec![step; 9]))]).to_string(),
            json!([with("state", json!("running"))]).to_string(),
            json!([entry(), with("surprise", json!(1))]).to_string(),
            json!(vec![entry(); 51]).to_string(),
            " ".repeat(128 * 1024 + 1),
        ] {
            std::fs::write(&path, &bad).unwrap();
            assert_eq!(read(&path), Err(Unreadable), "{:.60}", bad);
            assert_eq!(std::fs::read_to_string(&path).unwrap(), bad);
        }
        #[cfg(unix)]
        {
            let real = directory.join("real.json");
            std::fs::write(&real, json!([entry()]).to_string()).unwrap();
            std::fs::remove_file(&path).unwrap();
            std::os::unix::fs::symlink(&real, &path).unwrap();
            assert_eq!(read(&path), Err(Unreadable), "a link is not followed");
        }
        assert_eq!(read(&directory), Err(Unreadable));
        let _ = std::fs::remove_dir_all(directory);
    }
}
