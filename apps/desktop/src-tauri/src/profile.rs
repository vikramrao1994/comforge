//! One runtime owner per profile. The lock is an OS file lock (released by the kernel when its
//! holder dies), and the file's content is the owner record: which runtime child this application
//! started, identified by its process id *and* its start time, so a reused pid is never mistaken
//! for a runtime that is still draining.
use crate::error::{io, AppError, Result};
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;
use std::process::Command;

pub const OWNER_SCHEMA: &str = "comforge-desktop-owner/v1";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OwnerRecord {
    pub schema: String,
    pub app_pid: u32,
    pub child_pid: Option<u32>,
    /// The child's start time as the system reports it: with the pid, its identity.
    pub child_start: Option<String>,
    pub state_directory: String,
    pub at: String,
}

pub struct ProfileLock {
    file: File,
}

/// The start time of a process, or `None` when no such process exists.
pub fn start_token(pid: u32) -> Option<String> {
    let out = Command::new("/bin/ps")
        .args(["-o", "lstart=", "-p", &pid.to_string()])
        .env_clear()
        .env("LC_ALL", "C")
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    (out.status.success() && !text.is_empty()).then_some(text)
}

fn read_record(file: &mut File) -> Option<OwnerRecord> {
    let mut text = String::new();
    file.seek(SeekFrom::Start(0)).ok()?;
    file.take(64 * 1024).read_to_string(&mut text).ok()?;
    serde_json::from_str::<OwnerRecord>(&text).ok().filter(|r| r.schema == OWNER_SCHEMA)
}

impl ProfileLock {
    /// Takes the profile. Refused while another process holds it, and while the runtime child a
    /// previous session started is still alive (it drains by itself once its owner is gone).
    pub fn acquire(path: &Path) -> Result<ProfileLock> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| io("the profile directory could not be created", e))?;
        }
        let mut file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path)
            .map_err(|e| io("the profile lock could not be opened", e))?;
        if file.try_lock_exclusive().is_err() {
            let owner = read_record(&mut file);
            return Err(AppError::new(
                "runtime-owned-elsewhere",
                "another Comforge Dispatcher window owns this profile's runtime; use that window, or close it first",
            )
            .with(json!({ "owner": owner })));
        }
        if let Some(previous) = read_record(&mut file) {
            if let (Some(pid), Some(start)) = (previous.child_pid, previous.child_start.clone()) {
                if start_token(pid).as_deref() == Some(start.as_str()) {
                    let _ = FileExt::unlock(&file);
                    return Err(AppError::new(
                        "runtime-still-draining",
                        "the runtime a previous session started is still finishing its jobs; it stops by itself, then start again",
                    )
                    .with(json!({ "owner": previous })));
                }
            }
        }
        Ok(ProfileLock { file })
    }

    pub fn record(&mut self, record: &OwnerRecord) -> Result<()> {
        let text = serde_json::to_string(record).expect("a record serializes");
        self.file.set_len(0).map_err(|e| io("the owner record could not be written", e))?;
        self.file.seek(SeekFrom::Start(0)).map_err(|e| io("the owner record could not be written", e))?;
        self.file.write_all(text.as_bytes()).map_err(|e| io("the owner record could not be written", e))?;
        self.file.sync_all().map_err(|e| io("the owner record could not be written", e))
    }

    /// The runtime ended and was reaped: the record no longer names a child.
    pub fn clear(&mut self) {
        let _ = self.file.set_len(0);
        let _ = self.file.sync_all();
    }
}

impl Drop for ProfileLock {
    fn drop(&mut self) {
        let _ = FileExt::unlock(&self.file);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(child: Option<(u32, String)>) -> OwnerRecord {
        OwnerRecord {
            schema: OWNER_SCHEMA.into(),
            app_pid: std::process::id(),
            child_pid: child.as_ref().map(|c| c.0),
            child_start: child.map(|c| c.1),
            state_directory: "/state".into(),
            at: "2026-12-18T10:00:00Z".into(),
        }
    }

    #[test]
    fn a_second_owner_is_refused_and_told_who_holds_the_profile() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("profile.lock");
        let mut first = ProfileLock::acquire(&path).unwrap();
        first.record(&record(None)).unwrap();
        let refused = ProfileLock::acquire(&path).err().unwrap();
        assert_eq!(refused.code, "runtime-owned-elsewhere");
        assert_eq!(refused.detail["owner"]["appPid"], std::process::id());
        drop(first);
        assert!(ProfileLock::acquire(&path).is_ok(), "released with its holder");
    }

    #[test]
    fn a_previous_runtime_that_is_still_alive_blocks_a_new_one() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("profile.lock");
        let mut child = Command::new("/bin/sleep").arg("30").spawn().unwrap();
        let start = start_token(child.id()).unwrap();
        {
            let mut lock = ProfileLock::acquire(&path).unwrap();
            lock.record(&record(Some((child.id(), start.clone())))).unwrap();
            // The owning application "crashes": the lock is released, the record stays.
        }
        assert_eq!(ProfileLock::acquire(&path).err().unwrap().code, "runtime-still-draining");
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(ProfileLock::acquire(&path).is_ok(), "free once that process is gone");
    }

    #[test]
    fn a_reused_pid_is_not_mistaken_for_the_previous_runtime() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("profile.lock");
        {
            let mut lock = ProfileLock::acquire(&path).unwrap();
            // This test process is alive under that pid, but it did not start at that time.
            lock.record(&record(Some((std::process::id(), "Thu Jan  1 00:00:00 1970".into())))).unwrap();
        }
        assert!(ProfileLock::acquire(&path).is_ok());
    }

    #[test]
    fn the_lock_file_is_never_followed_through_a_link() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("elsewhere");
        std::fs::write(&target, "keep").unwrap();
        let path = dir.path().join("profile.lock");
        std::os::unix::fs::symlink(&target, &path).unwrap();
        assert!(ProfileLock::acquire(&path).is_err());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "keep");
    }
}
