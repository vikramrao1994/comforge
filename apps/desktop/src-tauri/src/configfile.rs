//! The dispatch configuration file's only writer in this application. A save is validated by
//! the engine first (its schema, not a copy), then written here: under a lock, only if the file
//! is still the revision the person was looking at, to a private temporary file that replaces
//! the old one atomically. The previous content is kept beside it.
use crate::engine::sha256_hex;
use crate::error::{io, AppError, Result};
use fs2::FileExt;
use serde_json::json;
use std::fs::OpenOptions;
use std::io::Write;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::Path;

fn unsafe_path(why: &str) -> AppError {
    AppError::new("config-unsafe", format!("the configuration was not saved: {why}"))
}

/// The revision of the file as it is now: the SHA-256 of its bytes, or `None` when absent.
pub fn revision(file: &Path) -> Result<Option<String>> {
    match std::fs::symlink_metadata(file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io("the configuration could not be read", e)),
        Ok(meta) if !meta.is_file() => Err(unsafe_path("it is a link or not a regular file; replace it with a regular file you own")),
        Ok(_) => Ok(Some(sha256_hex(&std::fs::read(file).map_err(|e| io("the configuration could not be read", e))?))),
    }
}

/// Writes `text` if the file is still at `expected` (`None`: it must not exist yet).
pub fn save(file: &Path, text: &str, expected: Option<&str>) -> Result<String> {
    let dir = file.parent().ok_or_else(|| unsafe_path("it has no directory"))?;
    let name = file.file_name().and_then(|n| n.to_str()).ok_or_else(|| unsafe_path("its name is not valid"))?;
    if !file.is_absolute() || file.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(unsafe_path("its path is not absolute and normalized"));
    }
    if !dir.exists() {
        std::fs::DirBuilder::new().recursive(true).create(dir).map_err(|e| io("the configuration directory could not be created", e))?;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
            .map_err(|e| io("the configuration directory could not be protected", e))?;
    }
    let dir_meta = std::fs::symlink_metadata(dir).map_err(|e| io("the configuration directory could not be read", e))?;
    if !dir_meta.is_dir() {
        return Err(unsafe_path("its directory is a link or not a directory"));
    }
    let me = unsafe { libc::geteuid() };
    if dir_meta.uid() != me || dir_meta.mode() & 0o022 != 0 {
        return Err(unsafe_path("its directory belongs to someone else or is writable by others (chmod 700 it)"));
    }
    let lock = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(dir.join(format!(".{name}.lock")))
        .map_err(|e| io("the configuration lock could not be opened", e))?;
    lock.lock_exclusive().map_err(|e| io("the configuration lock could not be taken", e))?;
    let outcome = (|| {
        let current = revision(file)?;
        if current.as_deref() != expected {
            return Err(AppError::new(
                "config-stale",
                "the configuration changed since you opened it; reload it, review the difference and save again",
            )
            .with(json!({ "expected": expected, "current": current })));
        }
        if current.is_some() {
            let backup = dir.join(format!("{name}.bak"));
            let _ = std::fs::remove_file(&backup);
            let previous = std::fs::read(file).map_err(|e| io("the configuration could not be read", e))?;
            let mut out = OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&backup)
                .map_err(|e| io("the backup could not be written", e))?;
            out.write_all(&previous).and_then(|_| out.sync_all()).map_err(|e| io("the backup could not be written", e))?;
        }
        let temp = dir.join(format!(".{name}.{}.tmp", std::process::id()));
        let _ = std::fs::remove_file(&temp);
        let written = (|| {
            let mut out = OpenOptions::new().write(true).create_new(true).mode(0o600).custom_flags(libc::O_NOFOLLOW).open(&temp)?;
            out.write_all(text.as_bytes())?;
            out.sync_all()?;
            std::fs::rename(&temp, file)?;
            std::fs::File::open(dir)?.sync_all()
        })();
        if let Err(e) = written {
            let _ = std::fs::remove_file(&temp);
            return Err(io("the configuration could not be written", e));
        }
        Ok(sha256_hex(text.as_bytes()))
    })();
    let _ = FileExt::unlock(&lock);
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;

    fn home() -> (tempfile::TempDir, std::path::PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700)).unwrap();
        (dir, root)
    }

    #[test]
    fn creates_the_file_private_and_returns_its_revision() {
        let (_keep, root) = home();
        let file = root.join("comforge/dispatch.json");
        let revision_1 = save(&file, "{\"a\":1}\n", None).unwrap();
        assert_eq!(revision(&file).unwrap().as_deref(), Some(revision_1.as_str()));
        assert_eq!(std::fs::metadata(&file).unwrap().mode() & 0o777, 0o600);
        assert_eq!(std::fs::metadata(root.join("comforge")).unwrap().mode() & 0o777, 0o700);
        assert_eq!(save(&file, "x", None).unwrap_err().code, "config-stale", "it exists now");
    }

    #[test]
    fn an_external_edit_makes_the_save_stale_and_nothing_is_overwritten() {
        let (_keep, root) = home();
        let file = root.join("dispatch.json");
        let opened = save(&file, "{\"enabled\":false}\n", None).unwrap();
        std::fs::write(&file, "{\"enabled\":false,\"edited\":\"elsewhere\"}\n").unwrap();
        let refused = save(&file, "{\"enabled\":true}\n", Some(&opened)).unwrap_err();
        assert_eq!(refused.code, "config-stale");
        assert!(std::fs::read_to_string(&file).unwrap().contains("elsewhere"));
        let current = revision(&file).unwrap().unwrap();
        save(&file, "{\"enabled\":true}\n", Some(&current)).unwrap();
        assert_eq!(std::fs::read_to_string(root.join("dispatch.json.bak")).unwrap(), "{\"enabled\":false,\"edited\":\"elsewhere\"}\n");
        assert!(std::fs::read_dir(&root).unwrap().all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".tmp")));
    }

    #[test]
    fn refuses_a_link_a_traversal_and_a_shared_directory() {
        let (_keep, root) = home();
        let target = root.join("target.json");
        std::fs::write(&target, "keep").unwrap();
        let link = root.join("dispatch.json");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert_eq!(save(&link, "x", None).unwrap_err().code, "config-unsafe");
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "keep");
        assert_eq!(save(&root.join("a/../dispatch2.json"), "x", None).unwrap_err().code, "config-unsafe");
        assert_eq!(save(Path::new("relative.json"), "x", None).unwrap_err().code, "config-unsafe");
        let shared = root.join("shared");
        std::fs::create_dir(&shared).unwrap();
        std::fs::set_permissions(&shared, std::fs::Permissions::from_mode(0o777)).unwrap();
        assert_eq!(save(&shared.join("dispatch.json"), "x", None).unwrap_err().code, "config-unsafe");
        let real = root.join("real");
        std::fs::create_dir(&real).unwrap();
        std::os::unix::fs::symlink(&real, root.join("linked")).unwrap();
        assert_eq!(save(&root.join("linked/dispatch.json"), "x", None).unwrap_err().code, "config-unsafe");
    }

    #[test]
    fn concurrent_saves_of_one_revision_apply_exactly_once() {
        let (_keep, root) = home();
        let file = root.join("dispatch.json");
        let opened = save(&file, "{}\n", None).unwrap();
        let handles: Vec<_> = (0..8)
            .map(|i| {
                let (file, opened) = (file.clone(), opened.clone());
                std::thread::spawn(move || save(&file, &format!("{{\"writer\":{i}}}\n"), Some(&opened)).is_ok())
            })
            .collect();
        let won = handles.into_iter().map(|h| h.join().unwrap()).filter(|ok| *ok).count();
        assert_eq!(won, 1);
    }
}
