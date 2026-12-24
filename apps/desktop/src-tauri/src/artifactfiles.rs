//! Fetched artifacts (issue #208): one verified file at a time, held in a private directory of
//! this process, read by the window in bounded raw parts and saved with a verified rename.
//!
//! The published CLI downloads and verifies a file in memory, then writes it. That happens in an
//! engine process of its own, started for the transfer and ended after it: a large file never
//! grows the engines that serve the window, and cancelling ends that process and nothing else.
//! Here a file is only ever read as a stream: its size and SHA-256 are computed again before the
//! window learns of it, and again while it is copied to the place the person chose.
use crate::engine::{EngineClient, Launcher};
use crate::error::{io, AppError, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The published CLI's own limit for one file (`@comforge/artifacts` transfer policy).
pub const MAX_FILE_BYTES: u64 = 100 * 1024 * 1024;
/// What is kept at once, whatever the number of files; the oldest goes first.
pub const MAX_KEPT_BYTES: u64 = 200 * 1024 * 1024;
/// One answer to the window.
pub const PART_BYTES: u64 = 1024 * 1024;
/// A file fetched longer ago than this is fetched (and authorized) again before it is saved.
const KEEP_FOR: Duration = Duration::from_secs(600);
const TRANSFER_TIMEOUT: Duration = Duration::from_secs(600);
const PREFIX: &str = "comforge-studio-files-";

struct Kept {
    token: String,
    path: PathBuf,
    bytes: u64,
    sha256: String,
    at: Instant,
}

#[derive(Default)]
struct Transfer {
    /// The transfer running now, and the engine process that is only its own.
    active: Option<(String, Arc<EngineClient>)>,
    /// Cancelled before they started, or while they ran.
    cancelled: Vec<String>,
    /// Which page asked: a transfer an earlier page started is of no use to this one (#214).
    page: u64,
}

pub struct ArtifactFiles {
    root: PathBuf,
    /// One transfer at a time.
    turn: Mutex<()>,
    transfer: Mutex<Transfer>,
    kept: Mutex<Vec<Kept>>,
}

pub fn random_name() -> Result<String> {
    let mut b = [0u8; 16];
    File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b)).map_err(|e| io("no randomness for a private name", e))?;
    Ok(b.iter().map(|x| format!("{x:02x}")).collect())
}

/// Copies a stream while counting and hashing it, never past `limit`.
fn copy_hashed(from: &mut impl Read, to: &mut impl Write, limit: u64) -> std::io::Result<(u64, String)> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = from.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > limit {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "more bytes than the manifest names"));
        }
        hash.update(&buffer[..n]);
        to.write_all(&buffer[..n])?;
    }
    Ok((total, hash.finalize().iter().map(|b| format!("{b:02x}")).collect()))
}

fn cancelled() -> AppError {
    AppError::new("cancelled", "the transfer was cancelled; nothing was kept")
}

impl ArtifactFiles {
    /// Removes what a process that no longer runs left behind; its own directory is made when
    /// the first file is fetched.
    pub fn new(parent: &Path) -> Self {
        for entry in std::fs::read_dir(parent).into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Some(pid) = name.strip_prefix(PREFIX).and_then(|r| r.split('-').next()).and_then(|p| p.parse::<i32>().ok()) else {
                continue;
            };
            let gone = pid != std::process::id() as i32 && !crate::supervisor::process_exists(pid);
            if gone && std::fs::symlink_metadata(entry.path()).is_ok_and(|m| m.is_dir()) {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
        let name = random_name().unwrap_or_else(|_| "0".into());
        Self {
            root: parent.join(format!("{PREFIX}{}-{name}", std::process::id())),
            turn: Mutex::default(),
            transfer: Mutex::default(),
            kept: Mutex::default(),
        }
    }

    /// The page was loaded anew and forgot its tokens: the transfer it waited for ends, and every
    /// file held for it is removed.
    pub fn page_loaded(&self) {
        {
            let mut t = self.transfer.lock().unwrap();
            t.page += 1;
            t.cancelled.clear();
            if let Some((_, engine)) = &t.active {
                engine.shutdown();
            }
        }
        for k in self.kept.lock().unwrap().drain(..) {
            let _ = std::fs::remove_file(k.path);
        }
    }

    pub fn fetch(&self, launcher: &Launcher, request: &str, mut params: Value) -> Result<Value> {
        let page = self.transfer.lock().unwrap().page;
        let _turn = self.turn.lock().unwrap();
        let engine = Arc::new(EngineClient::new(launcher.clone()));
        {
            let mut t = self.transfer.lock().unwrap();
            if t.page != page || t.cancelled.iter().any(|r| r == request) {
                t.cancelled.retain(|r| r != request);
                return Err(cancelled());
            }
            t.active = Some((request.to_owned(), engine.clone()));
        }
        let made = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&self.root);
        let token = random_name()?;
        let path = self.root.join(&token);
        params["output"] = json!(path.to_string_lossy());
        let answer = made
            .map_err(|e| io("the private directory could not be made", e))
            .and_then(|_| engine.call("artifactsFetch", params, TRANSFER_TIMEOUT));
        engine.shutdown();
        let was_cancelled = {
            let mut t = self.transfer.lock().unwrap();
            t.active = None;
            let hit = t.page != page || t.cancelled.iter().any(|r| r == request);
            t.cancelled.retain(|r| r != request);
            hit
        };
        let kept = if was_cancelled { Err(cancelled()) } else { answer.and_then(|a| Self::checked(&token, &path, &a.result)) };
        match kept {
            Ok(k) => {
                let view = json!({ "token": k.token, "bytes": k.bytes, "sha256": k.sha256 });
                self.keep(k);
                Ok(view)
            }
            Err(e) => {
                let _ = std::fs::remove_file(&path);
                Err(e)
            }
        }
    }

    /// The file the engine wrote, against the manifest it verified: size and SHA-256, streamed.
    fn checked(token: &str, path: &Path, answer: &Value) -> Result<Kept> {
        let unreadable = || AppError::new("artifact-unreadable", "the engine's answer did not name the file it verified");
        let size = answer["manifest"]["bytes"].as_u64().ok_or_else(unreadable)?;
        let digest = answer["manifest"]["sha256"].as_str().ok_or_else(unreadable)?;
        if size > MAX_FILE_BYTES {
            return Err(AppError::new("artifact-too-large", format!("the file is {size} bytes; at most {MAX_FILE_BYTES} are read")));
        }
        let mut file = std::fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW)
            .open(path)
            .map_err(|e| io("the fetched file could not be read", e))?;
        let (bytes, sha256) =
            copy_hashed(&mut file, &mut std::io::sink(), size).map_err(|e| AppError::new("artifact-integrity", e.to_string()))?;
        if bytes != size || sha256 != digest {
            return Err(AppError::new("artifact-integrity", "the bytes are not the ones the manifest names; nothing was kept"));
        }
        Ok(Kept { token: token.to_owned(), path: path.to_path_buf(), bytes, sha256, at: Instant::now() })
    }

    fn keep(&self, new: Kept) {
        let mut kept = self.kept.lock().unwrap();
        kept.push(new);
        while kept.len() > 1 && kept.iter().map(|k| k.bytes).sum::<u64>() > MAX_KEPT_BYTES {
            let old = kept.remove(0);
            let _ = std::fs::remove_file(old.path);
        }
    }

    fn find<T>(&self, token: &str, f: impl FnOnce(&Kept) -> Result<T>) -> Result<T> {
        let kept = self.kept.lock().unwrap();
        match kept.iter().find(|k| k.token == token && k.at.elapsed() < KEEP_FOR) {
            Some(k) => f(k),
            None => Err(AppError::new("artifact-released", "the file is not held any more; open it again")),
        }
    }

    pub fn check(&self, token: &str) -> Result<()> {
        self.find(token, |_| Ok(()))
    }

    /// At most `PART_BYTES` from `offset`; empty at the end.
    pub fn read(&self, token: &str, offset: u64) -> Result<Vec<u8>> {
        let path = self.find(token, |k| Ok(k.path.clone()))?;
        let mut file = File::open(path).map_err(|e| io("the fetched file could not be read", e))?;
        file.seek(SeekFrom::Start(offset)).map_err(|e| io("the fetched file could not be read", e))?;
        let mut out = Vec::new();
        file.take(PART_BYTES).read_to_end(&mut out).map_err(|e| io("the fetched file could not be read", e))?;
        Ok(out)
    }

    /// Ends this transfer if it runs, or keeps it from starting; any other is left alone.
    pub fn cancel(&self, request: &str) {
        let mut t = self.transfer.lock().unwrap();
        if t.cancelled.len() < 64 {
            t.cancelled.push(request.to_owned());
        }
        if let Some((active, engine)) = &t.active {
            if active == request {
                engine.shutdown();
            }
        }
    }

    pub fn release(&self, token: &str) {
        let mut kept = self.kept.lock().unwrap();
        if let Some(i) = kept.iter().position(|k| k.token == token) {
            let k = kept.remove(i);
            let _ = std::fs::remove_file(k.path);
        }
    }

    /// Copies a held file to `to`: into a new private file beside it, checked as it is written,
    /// then renamed over the chosen name. A failure at any step leaves the chosen name as it was.
    pub fn save(&self, token: &str, to: &Path) -> Result<Value> {
        let (path, bytes, sha256) = self.find(token, |k| Ok((k.path.clone(), k.bytes, k.sha256.clone())))?;
        let mut from = File::open(&path).map_err(|e| io("the fetched file could not be read", e))?;
        crate::privatefile::replace(to, |out| {
            let (n, digest) = copy_hashed(&mut from, out, bytes).map_err(|e| io("the file could not be written", e))?;
            if n != bytes || digest != sha256 {
                return Err(AppError::new("artifact-integrity", "the bytes changed since they were checked; nothing was saved"));
            }
            Ok(())
        })?;
        Ok(json!({ "saved": true, "bytes": bytes, "sha256": sha256 }))
    }

    /// Ends a transfer and removes every held file.
    pub fn clear(&self) {
        if let Some((_, engine)) = &self.transfer.lock().unwrap().active {
            engine.shutdown();
        }
        self.kept.lock().unwrap().clear();
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

impl Drop for ArtifactFiles {
    fn drop(&mut self) {
        self.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::{pinned, sha256_hex, PROTOCOL};
    use std::os::unix::fs::PermissionsExt;

    /// An engine that writes `body` to the path it is told, and answers with `manifest`.
    fn engine(dir: &Path, body: &str, manifest: Value, wait: &str) -> Launcher {
        let hello = json!({ "type": "hello", "protocol": PROTOCOL, "versions": { "cli": pinned("@comforge/cli"), "dispatch": pinned("@comforge/dispatch") }, "methods": [] });
        let script = dir.join("engine.sh");
        let text = format!(
            "#!/bin/sh\necho '{hello}'\nwhile read -r line; do\nid=$(printf '%s' \"$line\" | sed 's/.*\"id\":\"\\(n[0-9]*\\)\".*/\\1/')\nout=$(printf '%s' \"$line\" | sed 's/.*\"output\":\"\\([^\"]*\\)\".*/\\1/')\n{wait}\nprintf '%s' '{body}' > \"$out\"\nprintf '{{\"id\":\"%s\",\"ok\":true,\"result\":{{\"manifest\":%s}},\"exit\":0}}\\n' \"$id\" '{manifest}'\ndone\n"
        );
        std::fs::write(&script, text).unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o700)).unwrap();
        Launcher { program: script, args: vec![], cwd: dir.to_path_buf(), env: vec![("PATH".into(), "/usr/bin:/bin".into())] }
    }
    fn manifest(body: &str) -> Value {
        json!({ "bytes": body.len(), "sha256": sha256_hex(body.as_bytes()) })
    }
    fn held(files: &ArtifactFiles) -> usize {
        std::fs::read_dir(&files.root).map(|d| d.count()).unwrap_or(0)
    }

    #[test]
    fn a_fetched_file_is_checked_read_in_parts_saved_and_released() {
        let dir = tempfile::tempdir().unwrap();
        let files = ArtifactFiles::new(dir.path());
        let launcher = engine(dir.path(), "hello artifact", manifest("hello artifact"), ":");
        let got = files.fetch(&launcher, "r1", json!({})).unwrap();
        assert_eq!(got["bytes"], 14);
        let token = got["token"].as_str().unwrap().to_owned();
        assert_eq!(std::fs::metadata(&files.root).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(files.read(&token, 6).unwrap(), b"artifact");
        assert!(files.read(&token, 14).unwrap().is_empty());
        let to = dir.path().join("saved.txt");
        std::fs::write(&to, "older").unwrap();
        assert_eq!(files.save(&token, &to).unwrap()["sha256"], sha256_hex(b"hello artifact"));
        assert_eq!(std::fs::read(&to).unwrap(), b"hello artifact");
        assert_eq!(std::fs::metadata(&to).unwrap().permissions().mode() & 0o777, 0o600);
        files.release(&token);
        assert_eq!(files.read(&token, 0).unwrap_err().code, "artifact-released");
        assert_eq!(held(&files), 0);
    }

    #[test]
    fn bytes_that_are_not_the_manifests_are_not_kept() {
        let dir = tempfile::tempdir().unwrap();
        let files = ArtifactFiles::new(dir.path());
        for wrong in [
            json!({ "bytes": 5, "sha256": "0".repeat(64) }),
            json!({ "bytes": 4, "sha256": sha256_hex(b"hello") }),
            json!({ "bytes": 9, "sha256": sha256_hex(b"hello") }),
        ] {
            assert_eq!(files.fetch(&engine(dir.path(), "hello", wrong, ":"), "r1", json!({})).unwrap_err().code, "artifact-integrity");
        }
        let huge = json!({ "bytes": MAX_FILE_BYTES + 1, "sha256": sha256_hex(b"hello") });
        assert_eq!(files.fetch(&engine(dir.path(), "hello", huge, ":"), "r1", json!({})).unwrap_err().code, "artifact-too-large");
        assert_eq!(held(&files), 0, "nothing refused is left behind");
    }

    #[test]
    fn a_save_that_fails_leaves_the_chosen_file_and_no_partial_one() {
        let dir = tempfile::tempdir().unwrap();
        let files = ArtifactFiles::new(dir.path());
        let got = files.fetch(&engine(dir.path(), "hello", manifest("hello"), ":"), "r1", json!({})).unwrap();
        let token = got["token"].as_str().unwrap();
        // The held file changed after it was checked: refused while it is copied.
        std::fs::write(files.root.join(token), "HELLO").unwrap();
        let out = dir.path().join("out");
        std::fs::create_dir(&out).unwrap();
        let to = out.join("kept.txt");
        std::fs::write(&to, "older").unwrap();
        assert_eq!(files.save(token, &to).unwrap_err().code, "artifact-integrity");
        assert_eq!(std::fs::read(&to).unwrap(), b"older");
        assert_eq!(std::fs::read_dir(&out).unwrap().count(), 1);
        assert_eq!(files.save(token, &dir.path().join("missing/x")).unwrap_err().code, "not-found");
    }

    #[test]
    fn cancelling_ends_only_that_transfer_and_keeps_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let files = Arc::new(ArtifactFiles::new(dir.path()));
        // Cancelled before it starts.
        files.cancel("early");
        let quick = engine(dir.path(), "hello", manifest("hello"), ":");
        assert_eq!(files.fetch(&quick, "early", json!({})).unwrap_err().code, "cancelled");
        assert!(files.fetch(&quick, "early", json!({})).is_ok(), "a cancellation is used once");
        // Cancelled while it runs: at once, not when the engine would have answered.
        let slow_dir = dir.path().join("slow");
        std::fs::create_dir(&slow_dir).unwrap();
        let slow = engine(&slow_dir, "hello", manifest("hello"), "exec sleep 30");
        let running = {
            let files = files.clone();
            std::thread::spawn(move || files.fetch(&slow, "slow", json!({})))
        };
        while files.transfer.lock().unwrap().active.is_none() {
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(300));
        files.cancel("another");
        assert!(!running.is_finished());
        let at = Instant::now();
        files.cancel("slow");
        assert_eq!(running.join().unwrap().unwrap_err().code, "cancelled");
        assert!(at.elapsed() < Duration::from_secs(5));
        assert_eq!(held(&files), 1, "only the earlier file is held");
    }

    #[test]
    fn a_page_loaded_anew_leaves_no_file_and_no_transfer_of_the_page_before() {
        let dir = tempfile::tempdir().unwrap();
        let files = Arc::new(ArtifactFiles::new(dir.path()));
        let quick = engine(dir.path(), "hello", manifest("hello"), ":");
        files.fetch(&quick, "r1", json!({})).unwrap();
        let slow_dir = dir.path().join("slow");
        std::fs::create_dir(&slow_dir).unwrap();
        let slow = engine(&slow_dir, "hello", manifest("hello"), "exec sleep 30");
        let running = {
            let files = files.clone();
            std::thread::spawn(move || files.fetch(&slow, "slow", json!({})))
        };
        while files.transfer.lock().unwrap().active.is_none() {
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(300));
        let at = Instant::now();
        files.page_loaded();
        assert_eq!(running.join().unwrap().unwrap_err().code, "cancelled");
        assert!(at.elapsed() < Duration::from_secs(5));
        assert_eq!(held(&files), 0);
        assert!(files.fetch(&quick, "slow", json!({})).is_ok(), "the new page's own transfer runs");
    }

    #[test]
    fn what_is_kept_is_bounded_and_a_dead_process_leaves_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let stale = dir.path().join(format!("{PREFIX}2147483646-x"));
        std::fs::create_dir(&stale).unwrap();
        let files = ArtifactFiles::new(dir.path());
        assert!(!stale.exists());
        std::fs::create_dir_all(&files.root).unwrap();
        for i in 0..3 {
            let path = files.root.join(format!("k{i}"));
            std::fs::write(&path, "x").unwrap();
            files.keep(Kept { token: format!("k{i}"), path, bytes: MAX_KEPT_BYTES / 2, sha256: String::new(), at: Instant::now() });
        }
        assert_eq!(files.read("k0", 0).unwrap_err().code, "artifact-released");
        assert_eq!(held(&files), 2);
        let root = files.root.clone();
        drop(files);
        assert!(!root.exists());
    }

    /// Costs of one file on this computer (issue #211), on demand:
    /// `cargo test --release --features proof artifact_costs -- --ignored --nocapture`. The engine is
    /// a stand-in that copies a local file: no download is in these numbers, only this side's work.
    #[test]
    #[ignore = "a measurement, not a check"]
    fn artifact_costs() {
        let ms = |t: Instant| t.elapsed().as_micros() as f64 / 1000.0;
        for mb in [1usize, 5, 20, 50, 100] {
            let dir = tempfile::tempdir().unwrap();
            let body: Vec<u8> = (0..mb * 1024 * 1024).map(|i| (i * 31 % 251) as u8).collect();
            let source = dir.path().join("source");
            std::fs::write(&source, &body).unwrap();
            let named = json!({ "bytes": body.len(), "sha256": sha256_hex(&body) });
            let launcher = engine(dir.path(), "", named, &format!("cp '{}' \"$out\"; out=/dev/null", source.display()));
            let files = ArtifactFiles::new(dir.path());
            for run in 0..10 {
                let t = Instant::now();
                let got = files.fetch(&launcher, &format!("r{run}"), json!({})).unwrap();
                let fetch = ms(t);
                let token = got["token"].as_str().unwrap();
                let (t, mut at, mut slowest) = (Instant::now(), 0u64, 0f64);
                loop {
                    let part = Instant::now();
                    let bytes = files.read(token, at).unwrap();
                    slowest = slowest.max(ms(part));
                    if bytes.is_empty() {
                        break;
                    }
                    at += bytes.len() as u64;
                }
                let read = ms(t);
                let t = Instant::now();
                files.save(token, &dir.path().join("saved")).unwrap();
                println!(
                    "COST {}",
                    json!({ "mb": mb, "run": run, "fetchAndCheckMs": fetch, "readMs": read, "slowestPartMs": slowest, "saveMs": ms(t) })
                );
                files.release(token);
            }
            assert_eq!(held(&files), 0);
        }
        // Cancelling while the engine works: from the request to the refusal, with nothing kept. The
        // stand-in works in its own process, as the engine does: a child would hold its output open.
        for run in 0..30 {
            let dir = tempfile::tempdir().unwrap();
            let files = Arc::new(ArtifactFiles::new(dir.path()));
            let launcher = engine(dir.path(), "x", manifest("x"), "while :; do :; done");
            let waiting = files.clone();
            let transfer = std::thread::spawn(move || waiting.fetch(&launcher, "one", json!({})).unwrap_err().code);
            std::thread::sleep(Duration::from_millis(250));
            let t = Instant::now();
            files.cancel("one");
            assert_eq!(transfer.join().unwrap(), "cancelled");
            println!("COST {}", json!({ "run": run, "cancelMs": ms(t) }));
            assert_eq!(held(&files), 0);
        }
    }
}
