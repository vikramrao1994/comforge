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
    plans: Mutex<HashMap<String, Plan>>,
    counter: Mutex<u64>,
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
    fn a_plan_applies_once_and_only_as_reviewed() {
        let ws = Workspace::default();
        let preview = json!({ "file": "comforge.config.json", "content": { "a": 1 }, "policies": [{ "path": "comforge.hygiene.json", "content": {} }, { "path": "comforge.architecture.json", "state": "unsupported" }] });
        let receipt = ws.remember("repo-1", "setupApply", json!({ "policies": true }), &preview, Some("abc".into()));
        let (id, digest) = (receipt["planId"].as_str().unwrap(), receipt["digest"].as_str().unwrap());
        assert_eq!(ws.take(id, "0000").unwrap_err().code, "plan-stale");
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
