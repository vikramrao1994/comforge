//! Repository handles and reviewed plans. The window never names a path: it holds an opaque
//! handle to a folder the person chose in the native picker (or to a registered repository), and
//! a plan id for a preview it was shown. Applying a plan re-runs the same preview and refuses if
//! anything about it changed since the person reviewed it.
use crate::engine::sha256_hex;
use crate::error::{AppError, Result};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const PLAN_LIFETIME: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone)]
pub struct Plan {
    pub handle: String,
    pub method: String,
    pub params: Value,
    pub digest: String,
    pub head: Option<String>,
    pub created: Instant,
}

#[derive(Default)]
pub struct Workspace {
    folders: Mutex<HashMap<String, PathBuf>>,
    /// Files the person picked in the native picker, for an artifact plan: handle → path, size.
    files: Mutex<HashMap<String, (PathBuf, u64)>>,
    plans: Mutex<HashMap<String, Plan>>,
    /// Development `.env` files as discovered: handle → the file exactly as it was read.
    envs: Mutex<HashMap<String, crate::envfiles::Snapshot>>,
    counter: Mutex<u64>,
}

/// At most this many files in one artifact plan, each at most this large (the exchange's own
/// providers take more; a desktop attachment is evidence, not a dataset).
pub const MAX_PICKED_FILES: usize = 10;
pub const MAX_PICKED_BYTES: u64 = 25 * 1024 * 1024;

/// Names that hold credentials far more often than evidence. Refused before anything is read:
/// the person renames or redacts the file deliberately if it really is evidence.
fn looks_like_a_credential(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let exact = [".env", ".netrc", ".npmrc", ".pypirc", "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519", "credentials", "credentials.json"];
    let suffixes = [".pem", ".key", ".p12", ".pfx", ".keystore", ".jks", ".kdbx", ".asc", ".gpg"];
    exact.contains(&lower.as_str()) || lower.starts_with(".env.") || suffixes.iter().any(|s| lower.ends_with(s))
}

/// A file is acceptable for an artifact when its own path (no link followed) is a regular file
/// this user owns, within the size bound, with a name that is valid text and not a credential's.
pub fn checked_file(path: &Path) -> Result<(PathBuf, u64)> {
    let refuse = |why: String| AppError::new("file-invalid", why);
    let name = path.file_name().and_then(|n| n.to_str()).ok_or_else(|| refuse("that file's name is not valid text".into()))?.to_owned();
    let meta = std::fs::symlink_metadata(path).map_err(|_| refuse(format!("{name} cannot be read")))?;
    if meta.file_type().is_symlink() {
        return Err(refuse(format!("{name} is a link; choose the file itself")));
    }
    if !meta.is_file() {
        return Err(refuse(format!("{name} is not a regular file")));
    }
    use std::os::unix::fs::MetadataExt;
    if meta.uid() != unsafe { libc::geteuid() } {
        return Err(refuse(format!("{name} belongs to another user")));
    }
    if meta.len() == 0 || meta.len() > MAX_PICKED_BYTES {
        return Err(refuse(format!("{name} is {} bytes; an attachment is 1 byte to {} MiB", meta.len(), MAX_PICKED_BYTES / 1024 / 1024)));
    }
    if looks_like_a_credential(&name) {
        return Err(refuse(format!(
            "{name} looks like a credential file and is never attached; redact and rename it if it really is evidence"
        )));
    }
    if name.len() > 200 || name.starts_with('-') || name.starts_with('.') {
        return Err(refuse(format!("{name} cannot be attached: rename it (no leading dot or dash, at most 200 characters)")));
    }
    let real = path.canonicalize().map_err(|_| refuse(format!("{name} cannot be read")))?;
    if real.to_str().is_none() {
        return Err(refuse(format!("{name}'s folder is not valid text")));
    }
    Ok((real, meta.len()))
}

/// A folder is acceptable as a repository checkout when its real path is a directory this user
/// owns that holds a Git directory. Whether it is a usable repository is the engine's to say.
pub fn canonical_checkout(path: &Path) -> Result<PathBuf> {
    let refuse = |why: &str| AppError::new("checkout-invalid", format!("that folder cannot be used: {why}"));
    let real = path.canonicalize().map_err(|_| refuse("it does not exist"))?;
    let meta = std::fs::metadata(&real).map_err(|_| refuse("it cannot be read"))?;
    if !meta.is_dir() {
        return Err(refuse("it is not a folder"));
    }
    use std::os::unix::fs::MetadataExt;
    if meta.uid() != unsafe { libc::geteuid() } {
        return Err(refuse("it belongs to another user"));
    }
    if !real.join(".git").exists() {
        return Err(refuse("it is not the top folder of a Git repository"));
    }
    if real.to_str().is_none() {
        return Err(refuse("its path is not valid text"));
    }
    Ok(real)
}

impl Workspace {
    fn next(&self, prefix: &str) -> String {
        let mut n = self.counter.lock().unwrap();
        *n += 1;
        format!("{prefix}-{}", *n)
    }

    /// Registers a canonical checkout and returns its handle (the same handle for the same path).
    pub fn register(&self, real: PathBuf) -> String {
        let folders = self.folders.lock().unwrap();
        if let Some((handle, _)) = folders.iter().find(|(_, p)| **p == real) {
            return handle.clone();
        }
        drop(folders);
        let handle = self.next("repo");
        self.folders.lock().unwrap().insert(handle.clone(), real);
        handle
    }

    pub fn resolve(&self, handle: &str) -> Result<PathBuf> {
        let path = self
            .folders
            .lock()
            .unwrap()
            .get(handle)
            .cloned()
            .ok_or_else(|| AppError::new("repository-unknown", "choose the repository folder again"))?;
        // The folder is checked again at every use: it may have been replaced since it was chosen.
        let real = canonical_checkout(&path)?;
        if real != path {
            return Err(AppError::new("checkout-invalid", "that folder now points somewhere else; choose it again"));
        }
        Ok(real)
    }

    /// Registers a picked, checked file and returns its handle (the same handle for the same file).
    pub fn register_file(&self, real: PathBuf, bytes: u64) -> String {
        let files = self.files.lock().unwrap();
        if let Some((handle, _)) = files.iter().find(|(_, (p, _))| *p == real) {
            return handle.clone();
        }
        drop(files);
        let handle = self.next("file");
        self.files.lock().unwrap().insert(handle.clone(), (real, bytes));
        handle
    }

    /// The file behind a handle, checked again: it may have been replaced or grown since it was picked.
    pub fn resolve_file(&self, handle: &str) -> Result<PathBuf> {
        let (path, _) = self
            .files
            .lock()
            .unwrap()
            .get(handle)
            .cloned()
            .ok_or_else(|| AppError::new("file-unknown", "that file is no longer chosen; add it again"))?;
        let (real, _) = checked_file(&path)?;
        if real != path {
            return Err(AppError::new("file-invalid", "that file now points somewhere else; add it again"));
        }
        Ok(real)
    }

    /// Remembers a discovered `.env` file; a file discovered again replaces its earlier handle.
    pub fn register_env(&self, snapshot: crate::envfiles::Snapshot) -> String {
        let handle = self.next("env");
        let mut envs = self.envs.lock().unwrap();
        envs.retain(|_, s| s.path != snapshot.path);
        envs.insert(handle.clone(), snapshot);
        handle
    }

    /// The `.env` file behind a handle, as it was when discovered.
    pub fn env(&self, handle: &str) -> Result<crate::envfiles::Snapshot> {
        self.envs
            .lock()
            .unwrap()
            .get(handle)
            .cloned()
            .ok_or_else(|| AppError::new("env-unknown", "that file is no longer discovered; discover the repository's files again"))
    }

    /// Remembers a preview the person is about to review. The digest binds its exact content.
    pub fn remember(&self, handle: &str, method: &str, params: Value, preview: &Value, head: Option<String>) -> Value {
        let digest = sha256_hex(preview.to_string().as_bytes());
        let id = self.next("plan");
        let mut plans = self.plans.lock().unwrap();
        plans.retain(|_, p| p.created.elapsed() < PLAN_LIFETIME);
        plans.insert(
            id.clone(),
            Plan {
                handle: handle.into(),
                method: method.into(),
                params,
                digest: digest.clone(),
                head: head.clone(),
                created: Instant::now(),
            },
        );
        json!({ "planId": id, "digest": digest, "head": head, "expiresInSeconds": PLAN_LIFETIME.as_secs() })
    }

    /// Takes a plan for applying. A plan is used once; an unknown or expired one is refused.
    pub fn take(&self, plan_id: &str, digest: &str) -> Result<Plan> {
        let plan = self
            .plans
            .lock()
            .unwrap()
            .remove(plan_id)
            .ok_or_else(|| AppError::new("plan-unknown", "that preview is no longer available; preview the changes again"))?;
        if plan.created.elapsed() >= PLAN_LIFETIME {
            return Err(AppError::new("plan-expired", "that preview is too old; preview the changes again"));
        }
        if plan.digest != digest {
            return Err(AppError::new("plan-stale", "that is not the preview you reviewed; preview the changes again"));
        }
        Ok(plan)
    }
}

/// Refuses an apply whose fresh preview differs from the reviewed one, or whose repository moved.
pub fn check_unchanged(plan: &Plan, fresh_preview: &Value, head_now: Option<&str>) -> Result<()> {
    if plan.head.as_deref() != head_now {
        return Err(AppError::new(
            "plan-stale",
            "the repository changed since the preview (a new commit or branch); preview the changes again",
        )
        .with(json!({ "reviewedHead": plan.head, "head": head_now })));
    }
    if sha256_hex(fresh_preview.to_string().as_bytes()) != plan.digest {
        return Err(AppError::new(
            "plan-stale",
            "the proposed changes are different now (a file changed since the preview); preview them again",
        ));
    }
    Ok(())
}

/// The files a setup preview would write, for the confirmation text. Paths only.
pub fn proposed_files(preview: &Value) -> Vec<String> {
    let mut files = Vec::new();
    if let Some(file) = preview["file"].as_str() {
        if preview["state"] != "current" {
            files.push(file.to_owned());
        }
    }
    for policy in preview["policies"].as_array().into_iter().flatten() {
        if policy["content"].is_object() {
            if let Some(path) = policy["path"].as_str() {
                files.push(path.to_owned());
            }
        }
    }
    // A policy edit: the one file, unless nothing changes.
    if let (Some(path), false) = (preview["path"].as_str(), preview["unchanged"] == true) {
        if preview["text"].is_string() {
            files.push(path.to_owned());
        }
    }
    for item in preview["files"].as_array().into_iter().flatten() {
        if let Some(path) = item["path"].as_str().or(item.as_str()) {
            files.push(path.to_owned());
        }
    }
    // An onboarding plan: only what it adds. What it keeps, suggests or finds in the way is not written.
    for item in preview["operations"].as_array().into_iter().flatten() {
        if let (true, Some(path)) = (item["kind"] == "add", item["path"].as_str()) {
            files.push(path.to_owned());
        }
    }
    files.retain(|f| !f.starts_with('/') && !f.split('/').any(|s| s == ".."));
    files.truncate(40);
    files
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap().join("repo");
        std::fs::create_dir_all(root.join(".git")).unwrap();
        (dir, root)
    }

    #[test]
    fn only_a_real_git_folder_becomes_a_handle_and_it_is_rechecked_at_use() {
        let (keep, root) = repo();
        let ws = Workspace::default();
        assert_eq!(canonical_checkout(&keep.path().join("absent")).unwrap_err().code, "checkout-invalid");
        assert_eq!(canonical_checkout(keep.path()).unwrap_err().code, "checkout-invalid", "no Git directory");
        let handle = ws.register(canonical_checkout(&root).unwrap());
        assert_eq!(ws.register(root.clone()), handle);
        assert_eq!(ws.resolve(&handle).unwrap(), root);
        assert_eq!(ws.resolve("repo-999").unwrap_err().code, "repository-unknown");
        assert_eq!(ws.resolve("/etc").unwrap_err().code, "repository-unknown", "a path is not a handle");
        // The folder is swapped for a link to somewhere else after it was chosen.
        let elsewhere = keep.path().canonicalize().unwrap().join("elsewhere");
        std::fs::create_dir_all(elsewhere.join(".git")).unwrap();
        std::fs::remove_dir_all(&root).unwrap();
        std::os::unix::fs::symlink(&elsewhere, &root).unwrap();
        assert_eq!(ws.resolve(&handle).unwrap_err().code, "checkout-invalid");
    }

    #[test]
    fn only_a_regular_bounded_non_credential_file_becomes_a_handle_and_it_is_rechecked_at_use() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let write = |name: &str, bytes: usize| {
            let p = root.join(name);
            std::fs::write(&p, vec![b'x'; bytes]).unwrap();
            p
        };
        let ok = write("mockup.png", 10);
        let code = |p: &Path| checked_file(p).unwrap_err().code;
        assert_eq!(checked_file(&ok).unwrap(), (ok.clone(), 10));
        assert_eq!(code(&write("empty.md", 0)), "file-invalid");
        for name in [".env", ".env.local", "id_ed25519", "deploy.pem", "signing.key", "store.p12", "credentials.json"] {
            let e = checked_file(&write(name, 4)).unwrap_err();
            assert!(e.message.contains("credential"), "{name}: {}", e.message);
        }
        assert_eq!(code(&write(".hidden.md", 4)), "file-invalid");
        assert_eq!(code(&root.join("absent.md")), "file-invalid");
        assert_eq!(code(&root), "file-invalid", "a folder is not a file");
        let link = root.join("link.png");
        std::os::unix::fs::symlink(&ok, &link).unwrap();
        assert_eq!(code(&link), "file-invalid", "a link is refused, not followed");
        let big = root.join("big.bin");
        let f = std::fs::File::create(&big).unwrap();
        f.set_len(MAX_PICKED_BYTES + 1).unwrap();
        assert_eq!(code(&big), "file-invalid");

        let ws = Workspace::default();
        let handle = ws.register_file(ok.clone(), 10);
        assert_eq!(ws.register_file(ok.clone(), 10), handle);
        assert_eq!(ws.resolve_file(&handle).unwrap(), ok);
        assert_eq!(ws.resolve_file("file-999").unwrap_err().code, "file-unknown");
        assert_eq!(ws.resolve_file("/etc/passwd").unwrap_err().code, "file-unknown", "a path is not a handle");
        // The picked file is swapped for a link after it was chosen.
        std::fs::remove_file(&ok).unwrap();
        std::os::unix::fs::symlink(root.join("big.bin"), &ok).unwrap();
        assert_eq!(ws.resolve_file(&handle).unwrap_err().code, "file-invalid");
    }

    #[test]
    fn a_plan_applies_once_and_only_as_reviewed() {
        let ws = Workspace::default();
        let preview = json!({ "file": "comforge.config.json", "content": { "a": 1 }, "policies": [{ "path": "comforge.hygiene.json", "content": {} }, { "path": "comforge.architecture.json", "state": "unsupported" }] });
        let receipt = ws.remember("repo-1", "setupApply", json!({ "policies": true }), &preview, Some("abc".into()));
        let (id, digest) = (receipt["planId"].as_str().unwrap(), receipt["digest"].as_str().unwrap());
        assert_eq!(ws.take(id, "0000").unwrap_err().code, "plan-stale");
        // Issue #241: the confirmation names what an onboarding plan adds, and nothing it leaves alone.
        let onboarding = json!({ "operations": [
            { "path": "comforge.config.json", "kind": "add" },
            { "path": "comforge.security.json", "kind": "keep" },
            { "path": ".claude/skills/x/SKILL.md", "kind": "conflict" },
            { "path": ".mcp.json", "kind": "suggest" },
            { "path": "../outside", "kind": "add" },
        ] });
        assert_eq!(proposed_files(&onboarding), vec!["comforge.config.json"]);
        assert_eq!(ws.take(id, digest).unwrap_err().code, "plan-unknown", "a refused plan is spent too");
        let receipt = ws.remember("repo-1", "setupApply", json!({}), &preview, Some("abc".into()));
        let plan = ws.take(receipt["planId"].as_str().unwrap(), receipt["digest"].as_str().unwrap()).unwrap();
        assert!(check_unchanged(&plan, &preview, Some("abc")).is_ok());
        assert_eq!(check_unchanged(&plan, &preview, Some("def")).unwrap_err().code, "plan-stale");
        let edited = json!({ "file": "comforge.config.json", "content": { "a": 2 } });
        assert_eq!(check_unchanged(&plan, &edited, Some("abc")).unwrap_err().code, "plan-stale");
        assert_eq!(ws.take(receipt["planId"].as_str().unwrap(), receipt["digest"].as_str().unwrap()).unwrap_err().code, "plan-unknown");
        assert_eq!(proposed_files(&preview), vec!["comforge.config.json", "comforge.hygiene.json"]);
        assert!(proposed_files(&json!({ "files": ["../../etc/passwd", "/abs", ".claude/skills/x.md"] })) == vec![".claude/skills/x.md"]);
    }
}
