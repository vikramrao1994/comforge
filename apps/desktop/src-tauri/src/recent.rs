//! The local repositories a person opened without routing them to the dispatcher (issue #223), so that
//! an audit or an inspection is there again after a restart. The native side alone holds the
//! paths, in the application's private profile; each came from the native folder picker, and each is
//! checked again as a checkout whenever it is used. The window gets handles, as for any repository.
use crate::error::{io, Result};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const SCHEMA: &str = "comforge-studio-recent/v1";
/// The newest of them; what is older is forgotten.
pub const KEPT: usize = 8;
/// A list and its change belong together: two picks at once lose nothing.
static CHANGING: Mutex<()> = Mutex::new(());

/// Newest first. A file that is not this list is no list: nothing is guessed from it.
pub fn read(file: &Path) -> Vec<PathBuf> {
    let text = match std::fs::symlink_metadata(file) {
        Ok(m) if m.is_file() && m.len() < 64 * 1024 => std::fs::read_to_string(file).unwrap_or_default(),
        _ => return vec![],
    };
    let value: Value = serde_json::from_str(&text).unwrap_or_default();
    if value["schema"] != SCHEMA {
        return vec![];
    }
    let paths = value["repositories"].as_array().map(Vec::as_slice).unwrap_or_default();
    paths.iter().filter_map(|p| p.as_str()).filter(|p| p.starts_with('/')).take(KEPT).map(PathBuf::from).collect()
}

fn write(file: &Path, paths: &[PathBuf]) -> Result<()> {
    let list: Vec<_> = paths.iter().take(KEPT).map(|p| p.to_string_lossy()).collect();
    let text = json!({ "schema": SCHEMA, "repositories": list }).to_string();
    crate::privatefile::replace(file, |out| {
        use std::io::Write;
        out.write_all(text.as_bytes()).map_err(|e| io("the list of opened repositories could not be written", e))
    })
}

pub fn remember(file: &Path, path: &Path) -> Result<()> {
    let _one = CHANGING.lock().unwrap();
    let mut paths = read(file);
    if paths.first().is_some_and(|p| p == path) {
        return Ok(());
    }
    paths.retain(|p| p != path);
    paths.insert(0, path.to_path_buf());
    write(file, &paths)
}

pub fn forget(file: &Path, path: &Path) -> Result<()> {
    let _one = CHANGING.lock().unwrap();
    let mut paths = read(file);
    let before = paths.len();
    paths.retain(|p| p != path);
    if paths.len() == before {
        return Ok(());
    }
    write(file, &paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn the_newest_are_kept_once_each_privately_and_can_be_forgotten() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        assert!(read(&file).is_empty());
        for n in 0..12 {
            remember(&file, Path::new(&format!("/r/{n}"))).unwrap();
        }
        remember(&file, Path::new("/r/9")).unwrap();
        let kept = read(&file);
        assert_eq!(kept.len(), KEPT);
        assert_eq!(&kept[..3], [PathBuf::from("/r/9"), PathBuf::from("/r/11"), PathBuf::from("/r/10")]);
        assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        forget(&file, Path::new("/r/9")).unwrap();
        assert!(!read(&file).contains(&PathBuf::from("/r/9")));
    }

    #[test]
    fn another_file_a_link_and_a_relative_path_are_not_a_list() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("recent.json");
        for text in ["", "[]", "{\"repositories\":[\"/a\"]}", "{\"schema\":\"comforge-studio-recent/v1\",\"repositories\":[\"a\",7]}"] {
            std::fs::write(&file, text).unwrap();
            assert!(read(&file).is_empty(), "{text}");
        }
        std::fs::write(&file, "{\"schema\":\"comforge-studio-recent/v1\",\"repositories\":[\"/a\"]}").unwrap();
        let link = dir.path().join("link.json");
        std::os::unix::fs::symlink(&file, &link).unwrap();
        assert!(read(&link).is_empty());
    }
}
