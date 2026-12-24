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
        // Only a convenience: a folder that cannot be remembered can still be used now.
        let _ = crate::recent::remember(&self.recent_file(), &real);
        let handle = self.workspace.register(real.clone());
        Ok(self.describe(&handle, &real))
    }

    fn recent_file(&self) -> PathBuf {
        self.prefs_file.with_file_name("recent-repositories.json")
    }

    /// The folders chosen here before, newest first, that are still checkouts. Nothing is searched for.
    pub fn repository_recent(&self) -> Value {
        let there = crate::recent::read(&self.recent_file()).into_iter().filter(|p| canonical_checkout(p).is_ok_and(|real| real == *p));
        let there: Vec<_> = there.map(|p| (self.workspace.register(p.clone()), p)).collect();
        // Side by side: one folder on a slow disk does not hold the others.
        let described = std::thread::scope(|s| {
            let asked: Vec<_> = there.iter().map(|(handle, p)| s.spawn(move || self.describe(handle, p))).collect();
            asked.into_iter().filter_map(|t| t.join().ok()).collect()
        });
        Value::Array(described)
    }

    /// Takes a folder off that list. The folder itself is not touched.
    pub fn repository_forget(&self, handle: &str) -> Result<Value> {
        crate::recent::forget(&self.recent_file(), &self.workspace.resolve(handle)?)?;
        Ok(self.repository_recent())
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

    /// Whether the dispatch configuration routes this checkout: the person lets agents work in it.
    fn routed(&self, checkout: &Path) -> Result<bool> {
        let config = self.read("configRead", json!({}))?;
        Ok(config["config"]["repositories"].as_object().is_some_and(|all| {
            all.values().any(|r| r["checkout"].as_str().and_then(|c| Path::new(c).canonicalize().ok()).as_deref() == Some(checkout))
        }))
    }

    /// Issue #223: the Rust analyzer asks `cargo` for the crates, and rustup starts the `cargo` that a
    /// `rust-toolchain.toml` beside or above them names by path. A folder that was only opened runs
    /// nothing, so one that names a toolchain by path is refused. An audit withholds these files itself.
    fn names_no_toolchain(&self, checkout: &Path) -> Result<()> {
        if self.routed(checkout)? {
            return Ok(());
        }
        let small = |p: &Path| {
            use std::io::Read;
            let mut text = String::new();
            std::fs::File::open(p).ok()?.take(1024 * 1024).read_to_string(&mut text).ok().map(|_| text)
        };
        let policy = small(&checkout.join("comforge.architecture.json")).and_then(|t| serde_json::from_str::<Value>(&t).ok());
        let workspace = policy.map(|p| p["analyzers"]["rust"]["workspace"].clone()).unwrap_or_default();
        let named: Vec<&str> = match &workspace {
            Value::Array(all) => all.iter().filter_map(Value::as_str).collect(),
            one => one.as_str().into_iter().collect(),
        };
        for folder in named.into_iter().chain(["."]) {
            let Ok(real) = checkout.join(folder).canonicalize() else { continue };
            for above in real.ancestors() {
                for name in ["rust-toolchain.toml", "rust-toolchain"] {
                    let file = above.join(name);
                    // Read as a whole and not parsed: a key can be written with an escape. What cannot be read is refused.
                    let safe = !file.exists() || small(&file).is_some_and(|t| !t.contains("path") && !t.contains('\\'));
                    if !safe {
                        return Err(AppError::new(
                            "repository-runs-a-program",
                            format!("this folder's {name} names a Rust toolchain by its path, which reading its crates would run, so its imports are not read here"),
                        ));
                    }
                }
            }
        }
        Ok(())
    }

    /// Issue #223: the pinned knowledge package asks Git for the folder's state without switching off what the
    /// repository's own configuration names, and Git then runs it (`core.fsmonitor`, a content filter).
    /// A folder that was only opened must not run anything, so one that names a program is refused. A
    /// routed repository is one the person lets agents work in, and is read as before.
    fn names_no_program(&self, checkout: &Path) -> Result<()> {
        if self.routed(checkout)? {
            return Ok(());
        }
        let extra = self.prefs().extra_path;
        for scope in ["--local", "--worktree"] {
            let named = r"^(core\.fsmonitor|filter\..*\.(clean|smudge|process))$";
            let Some(found) = crate::tools::git(&extra, checkout, &["config", scope, "--includes", "--get-regexp", named]) else {
                continue;
            };
            let program = found.lines().find(|line| {
                let value = line.split_once(' ').map_or("", |(_, v)| v.trim());
                let own = ["", "true", "false", "yes", "no", "on", "off", "1", "0"].contains(&value.to_ascii_lowercase().as_str());
                !own && !value.starts_with("git-lfs ")
            });
            if let Some(line) = program {
                let key = line.split(' ').next().unwrap_or("core.fsmonitor");
                return Err(AppError::new(
                    "repository-runs-a-program",
                    format!("this folder's Git configuration names a program ({key}) that Git would run while it is searched, so it is not searched here"),
                ));
            }
        }
        Ok(())
    }

    /// Issue #223: whether a policy file as it is in the folder is the committed one, and the one on the
    /// remote's base branch as last fetched. Blob ids are compared, without a filter of the
    /// repository's; no content is read here, and nothing is fetched.
    fn policy_sources(&self, checkout: &Path, policy: &Value) -> Value {
        const FILES: &[&str] = &["comforge.config.json", "comforge.architecture.json", "comforge.hygiene.json", "comforge.security.json"];
        let Some(file) = FILES.iter().find(|f| policy["path"] == **f) else { return Value::Null };
        let extra = self.prefs().extra_path;
        let git = |args: &[&str]| crate::tools::git(&extra, checkout, args);
        let remote = git(&["symbolic-ref", "-q", "refs/remotes/origin/HEAD"]);
        let base = remote.into_iter().chain(["refs/remotes/origin/main".into(), "refs/remotes/origin/master".into()]);
        let base = base.into_iter().find(|r: &String| git(&["rev-parse", "-q", "--verify", &format!("{r}^{{commit}}")]).is_some());
        let blob = |at: &str| git(&["rev-parse", "-q", "--verify", &format!("{at}:{file}")]);
        json!({
            "working": policy["exists"].as_bool().unwrap_or(false).then(|| git(&["hash-object", "--no-filters", "--", file])).flatten(),
            "head": blob("HEAD"),
            "base": base.as_deref().and_then(blob),
            "baseRef": base.as_deref().and_then(|r| r.strip_prefix("refs/remotes/")),
        })
    }

    pub fn repository_read(&self, handle: &str, method: &str, mut params: Value) -> Result<Value> {
        const READS: &[&str] = &[
            "repositoryDoctor",
            "hooksStatus",
            "knowledgeStatus",
            "knowledgeSearch",
            "knowledgeGet",
            "policyRead",
            "architecturePlan",
            "artifactsList",
            "artifactsListPull",
            "reviewList",
            "auditPlan",
            "auditList",
            "auditStatus",
            "auditReport",
            "auditCompare",
            "auditDraft",
            "auditHandoff",
        ];
        if !READS.contains(&method) || !params.is_object() {
            return Err(AppError::new("method-not-allowed", "that is not a repository read of this application"));
        }
        let checkout = self.workspace.resolve(handle)?;
        params["checkout"] = json!(checkout.to_string_lossy());
        self.ready()?;
        let asked = params["repositoryKey"].as_str().map(str::to_owned);
        let _look = matches!(method, "auditPlan" | "architecturePlan").then(|| self.audit.look()).transpose()?;
        if method.starts_with("knowledge") {
            self.names_no_program(&checkout)?;
        }
        if method == "architecturePlan" {
            self.names_no_toolchain(&checkout)?;
        }
        let mut result = self.client(method).call(method, params, NETWORK_TIMEOUT)?.result;
        if method == "policyRead" {
            result["sources"] = self.policy_sources(&checkout, &result);
        }
        if method == "auditHandoff" {
            // The prompt is made to be copied out of here: this computer's folders stay out of it.
            let home = self.info.launcher.env.iter().find(|(k, _)| k == "HOME").map(|(_, v)| v.clone()).unwrap_or_default();
            audits::without_paths(&mut result, &[(&checkout.to_string_lossy(), "<this checkout>"), (&home, "~")]);
        }
        if method == "auditPlan" {
            self.audit.remember(handle, asked.as_deref(), &result["plan"]);
        }
        Ok(result)
    }

    /// Issue #208: fetches one artifact into the application's private directory, verified by the
    /// engine and again here, and answers with a token for it. `request` names this transfer, so
    /// the window can cancel exactly it. Nothing is written in the checkout or on GitHub.
    pub fn artifact_fetch(&self, handle: &str, target: &str, number: u64, id: &str, request: &str) -> Result<Value> {
        if !matches!(target, "issue" | "pull") || number == 0 {
            return Err(AppError::new("params-invalid", "an artifact is on an issue or a pull request"));
        }
        let hex = |s: &str| s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if !(id.len() == 28 && id.starts_with("art_") && hex(&id[4..])) {
            return Err(AppError::new("params-invalid", "not an artifact id"));
        }
        if request.is_empty() || request.len() > 64 || !request.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return Err(AppError::new("params-invalid", "not a transfer request"));
        }
        let checkout = self.workspace.resolve(handle)?;
        self.ready()?;
        let params = json!({ "checkout": checkout.to_string_lossy(), "target": target, "number": number, "id": id });
        self.files.fetch(&self.info.launcher, request, params)
    }

    /// Saves a fetched file where the person chooses, after the native save dialog.
    pub fn artifact_save(&self, token: &str, filename: &str) -> Result<Value> {
        self.files.check(token)?;
        let Some(file) = self.prompts.save_file(&suggested_name(filename)) else {
            return Err(AppError::new("cancelled", "nothing was saved"));
        };
        self.files.save(token, &file)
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
