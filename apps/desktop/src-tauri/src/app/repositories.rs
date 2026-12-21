//! Repositories: identity read here, onboarding previewed by the engine and applied only as a reviewed plan.
use super::*;

impl App {
    fn describe(&self, handle: &str, checkout: &Path) -> Value {
        let remote = crate::tools::git(&self.prefs().extra_path, checkout, &["remote", "get-url", "origin"]);
        let repository = remote.as_deref().and_then(github_remote);
        json!({
            "handle": handle,
            "path": checkout.to_string_lossy(),
            "repository": repository,
            "remote": if remote.is_some() { if repository.is_some() { "github" } else { "other" } } else { "none" },
            "head": crate::tools::git(&self.prefs().extra_path, checkout, &["rev-parse", "HEAD"]),
            "branch": crate::tools::git(&self.prefs().extra_path, checkout, &["symbolic-ref", "--short", "-q", "HEAD"]),
        })
    }

    /// The native folder picker. The window receives a handle and a description, never authority
    /// over a path of its choosing.
    pub fn repository_pick(&self) -> Result<Value> {
        let Some(chosen) = self.prompts.pick_folder() else {
            return Err(AppError::new("cancelled", "no folder was chosen"));
        };
        let real = canonical_checkout(&chosen)?;
        let handle = self.workspace.register(real.clone());
        Ok(self.describe(&handle, &real))
    }

    /// A handle for a repository the dispatch configuration already routes.
    pub fn repository_open(&self, key: &str) -> Result<Value> {
        let config = self.read("configRead", json!({}))?;
        let checkout = config["config"]["repositories"][key]["checkout"]
            .as_str()
            .ok_or_else(|| AppError::new("repository-unknown", "that repository is not in the configuration"))?;
        let real = canonical_checkout(Path::new(checkout))?;
        let handle = self.workspace.register(real.clone());
        Ok(self.describe(&handle, &real))
    }

    /// The repository's numeric id, asked of GitHub through the person's own `gh` sign-in.
    pub fn repository_identity(&self, handle: &str) -> Result<Value> {
        let checkout = self.workspace.resolve(handle)?;
        let described = self.describe(handle, &checkout);
        let Some(name) = described["repository"].as_str() else {
            return Err(AppError::new("remote-not-github", "this repository has no GitHub remote named origin; add one, then try again"));
        };
        let api = format!("repos/{name}");
        match crate::tools::tool(
            &self.prefs().extra_path,
            "gh",
            &["api", &api, "--jq", "[.id, .full_name, .default_branch] | @tsv"],
            None,
            Duration::from_secs(20),
        ) {
            Some((true, out)) => {
                let parts: Vec<&str> = out.split('\t').collect();
                match (parts.first().and_then(|p| p.parse::<u64>().ok()), parts.get(1)) {
                    (Some(id), Some(full)) if valid_repository(full) => {
                        Ok(json!({ "repository": full, "repositoryId": id, "defaultBranch": parts.get(2) }))
                    }
                    _ => Err(AppError::new("github-unreadable", "GitHub's answer could not be read")),
                }
            }
            _ => Err(AppError::new(
                "github-unavailable",
                "GitHub could not be asked: sign in with `gh auth login` in a terminal and check the network, then try again",
            )),
        }
    }

    pub fn repository_read(&self, handle: &str, method: &str, mut params: Value) -> Result<Value> {
        const READS: &[&str] = &[
            "repositoryDoctor",
            "hooksStatus",
            "knowledgeStatus",
            "knowledgeSearch",
            "knowledgeGet",
            "policyRead",
            "artifactsList",
            "artifactsListPull",
            "artifactsGet",
            "reviewList",
        ];
        if !READS.contains(&method) || !params.is_object() {
            return Err(AppError::new("method-not-allowed", "that is not a repository read of this application"));
        }
        let checkout = self.workspace.resolve(handle)?;
        params["checkout"] = json!(checkout.to_string_lossy());
        self.ready()?;
        Ok(self.client(method).call(method, params, NETWORK_TIMEOUT)?.result)
    }

    /// Issue #208: saves one artifact where the person chooses, after the native save dialog.
    /// The bytes are the published `artifacts get` (verified against the trusted manifest by the
    /// engine), checked again here against the digest the engine computed, and written only to
    /// the file the person picked (0600). Nothing else is written; a cancelled dialog writes
    /// nothing and fetches nothing.
    pub fn artifact_save(&self, handle: &str, target: &str, number: u64, id: &str, filename: &str) -> Result<Value> {
        if !matches!(target, "issue" | "pull") || number == 0 {
            return Err(AppError::new("params-invalid", "an artifact is on an issue or a pull request"));
        }
        let id_ok = id.len() == 28 && id.starts_with("art_") && id[4..].bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if !id_ok {
            return Err(AppError::new("params-invalid", "not an artifact id"));
        }
        let checkout = self.workspace.resolve(handle)?;
        let Some(file) = self.prompts.save_file(&suggested_name(filename)) else {
            return Err(AppError::new("cancelled", "nothing was saved"));
        };
        self.ready()?;
        let params = json!({ "checkout": checkout.to_string_lossy(), "target": target, "number": number, "id": id });
        let answer = self.client("artifactsGet").call("artifactsGet", params, NETWORK_TIMEOUT)?.result;
        write_artifact(&file, &answer)
    }

    fn plan_methods(kind: &str) -> Result<(&'static str, &'static str)> {
        match kind {
            "setup" => Ok(("setupPreview", "setupApply")),
            "agent" => Ok(("agentPreview", "agentApply")),
            "policy" => Ok(("policyPreview", "policyApply")),
            "packages" => Ok(("packagesPreview", "packagesApply")),
            "spec" => Ok(("specPublishPlan", "specPublish")),
            "artifacts" => Ok(("artifactsPlan", "artifactsAttach")),
            _ => Err(AppError::new("method-not-allowed", "that is not a plan of this application")),
        }
    }

    /// Whether a plan writes to GitHub (a specification, artifacts) rather than into the checkout:
    /// such a plan is not bound to the checkout's head and is not held back by a running job.
    fn remote_plan(apply_method: &str) -> bool {
        matches!(apply_method, "specPublish" | "artifactsAttach")
    }

    /// What the engine is given: the window's choices with the checkout, and an artifact plan's
    /// file handles resolved (and checked again) into the picked files' paths.
    fn engine_params(&self, checkout: &Path, choices: &Value) -> Result<Value> {
        let mut params = choices.clone();
        params["checkout"] = json!(checkout.to_string_lossy());
        if let Some(handles) = choices.get("files") {
            let handles = handles.as_array().ok_or_else(|| AppError::new("params-invalid", "files are file handles"))?;
            if handles.is_empty() || handles.len() > MAX_PICKED_FILES {
                return Err(AppError::new("params-invalid", format!("an attachment is 1 to {MAX_PICKED_FILES} files")));
            }
            let mut paths = Vec::new();
            for h in handles {
                let h = h.as_str().ok_or_else(|| AppError::new("params-invalid", "files are file handles"))?;
                paths.push(json!(self.workspace.resolve_file(h)?.to_string_lossy()));
            }
            params["files"] = Value::Array(paths);
        }
        Ok(params)
    }

    /// A preview: exactly what would be written, and a plan id that binds it. Nothing is written.
    pub fn repository_preview(&self, handle: &str, kind: &str, params: Value) -> Result<Value> {
        let (preview_method, apply_method) = Self::plan_methods(kind)?;
        if !params.is_object() {
            return Err(AppError::new("params-invalid", "parameters must be an object"));
        }
        if params.get("envelope").is_some() {
            return Err(AppError::new("params-invalid", "a grant is given when publishing, not in a preview"));
        }
        let checkout = self.workspace.resolve(handle)?;
        let choices = params.clone();
        let engine_params = self.engine_params(&checkout, &choices)?;
        self.ready()?;
        let preview = self.engine.call(preview_method, engine_params, NETWORK_TIMEOUT)?.result;
        let head = if Self::remote_plan(apply_method) {
            None
        } else {
            crate::tools::git(&self.prefs().extra_path, &checkout, &["rev-parse", "HEAD"])
        };
        let plan = self.workspace.remember(handle, apply_method, choices, &preview, head);
        Ok(json!({ "preview": preview, "plan": plan, "files": proposed_files(&preview) }))
    }

    /// The native file picker for an artifact plan. The window receives handles, names and sizes;
    /// never a path, and nothing is read or sent here.
    pub fn artifact_pick(&self) -> Result<Value> {
        let Some(chosen) = self.prompts.pick_files() else {
            return Err(AppError::new("cancelled", "no file was chosen"));
        };
        if chosen.is_empty() {
            return Err(AppError::new("cancelled", "no file was chosen"));
        }
        if chosen.len() > MAX_PICKED_FILES {
            return Err(AppError::new("file-invalid", format!("choose at most {MAX_PICKED_FILES} files at a time")));
        }
        let mut picked = Vec::new();
        let mut refused = Vec::new();
        for path in chosen {
            match checked_file(&path) {
                Ok((real, bytes)) => {
                    let name = real.file_name().and_then(|n| n.to_str()).unwrap_or("file").to_owned();
                    picked.push(json!({ "handle": self.workspace.register_file(real, bytes), "name": name, "bytes": bytes }));
                }
                Err(e) => refused.push(json!({ "code": e.code, "message": e.message })),
            }
        }
        Ok(json!({ "files": picked, "refused": refused }))
    }

    /// A specification or artifacts, published to GitHub exactly as reviewed. The dialog's facts
    /// (target, ticket, digest, create or replay, files and their SHA-256) are the engine's fresh
    /// dry run; the title is the text that is being published. A publication never authorizes.
    fn publish(
        &self,
        method: &str,
        described: &Value,
        choices: &Value,
        mut params: Value,
        fresh: &Value,
        envelope: Option<Value>,
    ) -> Result<Value> {
        let repository = described["repository"].as_str().unwrap_or("this repository");
        if method == "specPublish" && fresh["action"] == "replayed" {
            // Already on GitHub with this exact digest: nothing to confirm, nothing is sent.
            return Ok(json!({ "applied": fresh, "replayed": true }));
        }
        let (title, message, action) = if method == "specPublish" {
            let target = match fresh["issueNumber"].as_u64() {
                Some(n) if fresh["action"] == "update" => format!("replace the specification on issue #{n}"),
                _ => "open a new issue".to_owned(),
            };
            (
                "Publish specification",
                format!(
                    "Publish {} to {repository}: {target}?\n\nTitle: {}\nSpecification digest: {}\n\nGitHub is written with the credential {repository}'s trusted configuration names (its token or your GitHub CLI sign-in). A rerun of the same text is answered from GitHub, never sent twice.\n\nThis publishes the specification only. It does not approve, authorize or start any work: authorization is a separate decision.",
                    fresh["ticket"].as_str().unwrap_or("the specification"),
                    truncate(choices["title"].as_str().unwrap_or(""), 120),
                    fresh["digest"].as_str().unwrap_or("unknown"),
                ),
                "Publish",
            )
        } else {
            let files: Vec<String> = fresh["files"]
                .as_array()
                .into_iter()
                .flatten()
                .take(MAX_PICKED_FILES)
                .map(|f| {
                    format!(
                        "• {} ({} bytes, SHA-256 {}…) → {}",
                        truncate(f["filename"].as_str().unwrap_or("file"), 80),
                        f["bytes"].as_u64().map(|b| b.to_string()).unwrap_or_else(|| "?".into()),
                        f["sha256"].as_str().unwrap_or("").chars().take(12).collect::<String>(),
                        storage_words(f["provider"].as_str().unwrap_or("")),
                    )
                })
                .collect();
            (
                "Attach artifacts",
                format!(
                    "Attach these files to issue #{} in {repository}, as {}?\n\n{}\n\nEach file's bytes are bound to the SHA-256 shown; a reader verifies them before use. Only the publisher can revoke them later, and a native attachment's bytes stay on GitHub even then.",
                    choices["issue"],
                    choices["purpose"].as_str().unwrap_or("evidence"),
                    if files.is_empty() { "(the engine reports no file)".to_owned() } else { files.join("\n") },
                ) + if envelope.is_some() {
                    "\n\nAuthorized by the owner's signed grant for exactly these files on this issue, once. It is not a repository setting and authorizes nothing else."
                } else {
                    ""
                },
                "Attach",
            )
        };
        if !self.prompts.confirm(title, &message, action) {
            return Err(AppError::new("cancelled", "nothing was published"));
        }
        if let Some(envelope) = envelope {
            params["envelope"] = envelope;
        }
        let applied = self.engine.call(method, params, CONTROL_TIMEOUT)?.result;
        Ok(json!({ "applied": applied, "replayed": false }))
    }

    /// Applies a reviewed plan: the same preview is taken again and must be identical, no job of
    /// this repository may be running, and the person confirms the exact files.
    pub fn repository_apply(&self, plan_id: &str, digest: &str, envelope: Option<Value>) -> Result<Value> {
        if envelope.as_ref().is_some_and(|e| !e.is_object() || e.to_string().len() > 64 * 1024) {
            return Err(AppError::new("params-invalid", "a grant is a signed JSON object of at most 64 KiB"));
        }
        self.ready()?;
        let plan = self.workspace.take(plan_id, digest)?;
        if envelope.is_some() && plan.method != "specPublish" && plan.method != "artifactsAttach" {
            return Err(AppError::new("params-invalid", "only a specification's publication or an attachment takes an owner's grant here"));
        }
        let checkout = self.workspace.resolve(&plan.handle)?;
        let described = self.describe(&plan.handle, &checkout);
        let preview_method = match plan.method.as_str() {
            "setupApply" => "setupPreview",
            "agentApply" => "agentPreview",
            "policyApply" => "policyPreview",
            "packagesApply" => "packagesPreview",
            "specPublish" => "specPublishPlan",
            "artifactsAttach" => "artifactsPlan",
            _ => return Err(AppError::new("method-not-allowed", "that is not a plan of this application")),
        };
        let mut params = self.engine_params(&checkout, &plan.params)?;
        let fresh = self.engine.call(preview_method, params.clone(), NETWORK_TIMEOUT)?.result;
        if Self::remote_plan(&plan.method) {
            check_unchanged(&plan, &fresh, None)?;
            return self.publish(&plan.method, &described, &plan.params, params, &fresh, envelope);
        }
        check_unchanged(&plan, &fresh, described["head"].as_str())?;
        if let (Some(name), Ok(status)) = (described["repository"].as_str(), self.read("status", json!({}))) {
            const ACTIVE: &[&str] = &["claimed", "preparing", "running", "verifying", "delivering"];
            let busy = status["jobs"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|j| j["repository"] == name && ACTIVE.contains(&j["state"].as_str().unwrap_or("")));
            if busy {
                return Err(AppError::new("job-active", "a job is running in this repository; apply the changes when it has finished"));
            }
        }
        let files = if plan.method == "packagesApply" {
            vec!["package.json".to_owned(), "the lockfile".to_owned(), "comforge.consumer.lock.json".to_owned()]
        } else {
            proposed_files(&fresh)
        };
        let message = format!(
            "Write these files in {}?\n\n{}\n\n{}{}Nothing is committed or pushed. The repository's owner still reviews and merges the change to the base branch before it is trusted.",
            described["path"].as_str().unwrap_or("the repository"),
            if files.is_empty() { "(the engine reports nothing to write)".to_owned() } else { files.join("\n") },
            apply_note(&plan.method),
            relaxations(&fresh),
        );
        if plan.method == "policyApply" {
            // Bound to the file the person reviewed: the engine refuses if it changed since.
            params["expectRevision"] = fresh["revision"].clone();
        }
        if !self.prompts.confirm("Apply local changes", &message, "Write files") {
            return Err(AppError::new("cancelled", "nothing was written"));
        }
        let applied = self.engine.call(&plan.method, params, CONTROL_TIMEOUT)?.result;
        Ok(json!({ "applied": applied, "files": files }))
    }

    pub fn repository_rebuild_knowledge(&self, handle: &str) -> Result<Value> {
        let checkout = self.workspace.resolve(handle)?;
        if !self.prompts.confirm(
            "Rebuild the knowledge index",
            "Rebuild this repository's knowledge index from its committed documents? Only the derived index file is written.",
            "Rebuild",
        ) {
            return Err(AppError::new("cancelled", "nothing was changed"));
        }
        self.ready()?;
        Ok(self.engine.call("knowledgeRebuild", json!({ "checkout": checkout.to_string_lossy() }), CONTROL_TIMEOUT)?.result)
    }
}

/// At most `max` characters of text for a dialog, marked when cut.
fn truncate(text: &str, max: usize) -> String {
    let flat: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    if flat.chars().count() <= max {
        flat
    } else {
        format!("{}…", flat.chars().take(max).collect::<String>())
    }
}

/// Where an artifact's bytes go, in the words a person needs to judge who can read them.
fn storage_words(provider: &str) -> &'static str {
    match provider {
        "github-attachment" => "a GitHub attachment (readable by anyone who can read the issue; not deletable)",
        "github-issue-artifact" => "an issue artifact (repository readers; deletable)",
        "github-release-asset" => "a release asset (push access; deletable)",
        _ => "storage the engine names",
    }
}

/** What an apply keeps, in the confirmation's words. */
fn apply_note(method: &str) -> &'static str {
    match method {
        "policyApply" => "Only the values you changed are different; values this application does not show are kept. ",
        "packagesApply" => {
            "The exact pins are installed and read back; on any failure the previous pins, lockfile and record are restored. "
        }
        _ => "Existing values and policy files are kept. ",
    }
}

/** The policy engine's own judgement of a policy change, when it relaxes anything. */
pub fn relaxations(preview: &Value) -> String {
    let classification = preview["classification"].as_str().unwrap_or("");
    if !["relaxed", "mixed", "unknown"].contains(&classification) {
        return String::new();
    }
    let relaxed: Vec<String> = preview["changes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["effect"] != "tightened")
        .take(8)
        .map(|c| format!("• {} ({})", c["detail"].as_str().unwrap_or(""), c["code"].as_str().unwrap_or("")))
        .collect();
    let lead = if classification == "unknown" {
        "The policy engine cannot tell whether this RELAXES the policy compared with the file on disk; treat it as a relaxation:"
    } else {
        "This RELAXES the policy compared with the file on disk:"
    };
    format!(
        "{lead}\n{}\nA relaxation needs the owner's review before it is merged.\n\n",
        if relaxed.is_empty() { "• the engine could not classify the change".to_owned() } else { relaxed.join("\n") }
    )
}

/// A name for the save dialog: the artifact's file name without any directory, control
/// character or leading dot, bounded; the person can still change it.
pub fn suggested_name(filename: &str) -> String {
    let base = filename.rsplit(['/', '\\']).next().unwrap_or("");
    let clean: String = base.chars().filter(|c| !c.is_control()).collect::<String>().trim_start_matches('.').chars().take(200).collect();
    if clean.trim().is_empty() {
        "artifact".to_owned()
    } else {
        clean
    }
}

/// Writes the engine's answer for one artifact to the chosen file, after checking that the
/// decoded bytes are the size and SHA-256 the engine reported. Never writes a partial answer.
pub fn write_artifact(file: &Path, answer: &Value) -> Result<Value> {
    let invalid = || AppError::new("artifact-unreadable", "the engine's answer did not carry the file");
    let b64 = answer["base64"].as_str().ok_or_else(invalid)?;
    let bytes = decode_base64(b64).ok_or_else(invalid)?;
    let size = answer["size"].as_u64().ok_or_else(invalid)?;
    let digest = answer["sha256"].as_str().ok_or_else(invalid)?;
    if bytes.len() as u64 != size || crate::engine::sha256_hex(&bytes) != digest {
        return Err(AppError::new("artifact-integrity", "the bytes are not the ones the engine verified; nothing was saved"));
    }
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut out = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(file)
        .map_err(|e| crate::error::io("the file could not be written", e))?;
    out.write_all(&bytes).map_err(|e| crate::error::io("the file could not be written", e))?;
    Ok(json!({ "saved": true, "bytes": bytes.len(), "sha256": digest }))
}

/// Standard base64 (with padding), as the engine writes it; None on anything else.
pub fn decode_base64(text: &str) -> Option<Vec<u8>> {
    let value = |c: u8| -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some(u32::from(c - b'A')),
            b'a'..=b'z' => Some(u32::from(c - b'a') + 26),
            b'0'..=b'9' => Some(u32::from(c - b'0') + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let bytes = text.as_bytes();
    if !bytes.len().is_multiple_of(4) {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for (i, chunk) in bytes.chunks(4).enumerate() {
        let last = i == bytes.len() / 4 - 1;
        let pad = chunk.iter().rev().take_while(|&&c| c == b'=').count();
        if pad > 2 || (pad > 0 && !last) {
            return None;
        }
        let mut n = 0u32;
        for &c in &chunk[..4 - pad] {
            n = (n << 6) | value(c)?;
        }
        n <<= 6 * pad as u32;
        let three = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
        out.extend_from_slice(&three[..3 - pad]);
    }
    Some(out)
}
