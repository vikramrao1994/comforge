//! A private file put where the person chose. It is written beside the chosen name, readable by its
//! owner only, and renamed over that name once it is complete: a failure leaves what was there, an
//! older file's wider permissions are not kept, and a link at that name is replaced, not followed.
use crate::error::{io, AppError, Result};
use std::fs::{File, OpenOptions};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

pub fn replace(to: &Path, write: impl FnOnce(&mut File) -> Result<()>) -> Result<()> {
    let folder = to.parent().filter(|p| p.is_dir()).ok_or_else(|| AppError::new("not-found", "the chosen folder is not there"))?;
    let partial = folder.join(format!(".comforge-{}.partial", crate::artifactfiles::random_name()?));
    let written = (|| {
        let mut out = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&partial)
            .map_err(|e| io("the file could not be written", e))?;
        write(&mut out)?;
        out.sync_all().map_err(|e| io("the file could not be written", e))?;
        std::fs::rename(&partial, to).map_err(|e| io("the file could not be put in place", e))
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    written
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::os::unix::fs::{symlink, PermissionsExt};

    fn put(to: &Path, text: &str) -> Result<()> {
        replace(to, |out| out.write_all(text.as_bytes()).map_err(|e| io("write", e)))
    }
    fn names(dir: &Path) -> Vec<String> {
        let mut n: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        n.sort();
        n
    }

    #[test]
    fn an_older_public_file_is_replaced_by_a_private_one() {
        let dir = tempfile::tempdir().unwrap();
        let to = dir.path().join("pack.json");
        std::fs::write(&to, "older and longer").unwrap();
        std::fs::set_permissions(&to, std::fs::Permissions::from_mode(0o644)).unwrap();
        put(&to, "new").unwrap();
        assert_eq!(std::fs::read(&to).unwrap(), b"new");
        assert_eq!(std::fs::metadata(&to).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(names(dir.path()), ["pack.json"]);
    }

    #[test]
    fn a_failure_part_way_keeps_what_was_there_and_leaves_nothing_behind() {
        let dir = tempfile::tempdir().unwrap();
        let to = dir.path().join("pack.json");
        std::fs::write(&to, "older").unwrap();
        let failed = replace(&to, |out| {
            out.write_all(b"half").unwrap();
            Err(AppError::new("io", "the disk is full"))
        });
        assert!(failed.is_err());
        assert_eq!(std::fs::read(&to).unwrap(), b"older");
        assert_eq!(names(dir.path()), ["pack.json"]);
        // A place that cannot be replaced: the same.
        let folder = dir.path().join("folder");
        std::fs::create_dir(&folder).unwrap();
        assert!(put(&folder, "x").is_err());
        assert!(put(&dir.path().join("gone/pack.json"), "x").is_err());
        assert_eq!(names(dir.path()), ["folder", "pack.json"]);
    }

    #[test]
    fn a_link_at_the_chosen_name_is_replaced_and_its_target_untouched() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("target");
        std::fs::write(&target, "mine").unwrap();
        let to = dir.path().join("pack.json");
        symlink(&target, &to).unwrap();
        put(&to, "new").unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"mine");
        assert!(!std::fs::symlink_metadata(&to).unwrap().file_type().is_symlink());
    }

    #[test]
    fn a_folder_that_refuses_writing_is_an_error_and_keeps_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let to = dir.path().join("pack.json");
        std::fs::write(&to, "older").unwrap();
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o500)).unwrap();
        let refused = put(&to, "new");
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o700)).unwrap();
        // The superuser may write anywhere; then there is nothing to refuse.
        if unsafe { libc::geteuid() } != 0 {
            assert!(refused.is_err());
            assert_eq!(std::fs::read(&to).unwrap(), b"older");
        }
    }
}
