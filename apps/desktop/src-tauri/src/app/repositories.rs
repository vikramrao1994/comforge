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
        const READS: &[&str] = &["repositoryDoctor", "hooksStatus", "knowledgeStatus", "knowledgeSearch", "policyRead"];
        if !READS.contains(&method) || !params.is_object() {
            return Err(AppError::new("method-not-allowed", "that is not a repository read of this application"));
        }
        let checkout = self.workspace.resolve(handle)?;
        params["checkout"] = json!(checkout.to_string_lossy());
        self.ready()?;
        Ok(self.engine.call(method, params, NETWORK_TIMEOUT)?.result)
    }

    fn plan_methods(kind: &str) -> Result<(&'static str, &'static str)> {
        match kind {
            "setup" => Ok(("setupPreview", "setupApply")),
            "agent" => Ok(("agentPreview", "agentApply")),
            "policy" => Ok(("policyPreview", "policyApply")),
            "packages" => Ok(("packagesPreview", "packagesApply")),
            _ => Err(AppError::new("method-not-allowed", "that is not a plan of this application")),
        }
    }

    /// A preview: exactly what would be written, and a plan id that binds it. Nothing is written.
    pub fn repository_preview(&self, handle: &str, kind: &str, mut params: Value) -> Result<Value> {
        let (preview_method, apply_method) = Self::plan_methods(kind)?;
        if !params.is_object() {
            return Err(AppError::new("params-invalid", "parameters must be an object"));
        }
        let checkout = self.workspace.resolve(handle)?;
        let choices = params.clone();
        params["checkout"] = json!(checkout.to_string_lossy());
        self.ready()?;
        let preview = self.engine.call(preview_method, params, NETWORK_TIMEOUT)?.result;
        let head = crate::tools::git(&self.prefs().extra_path, &checkout, &["rev-parse", "HEAD"]);
        let plan = self.workspace.remember(handle, apply_method, choices, &preview, head);
        Ok(json!({ "preview": preview, "plan": plan, "files": proposed_files(&preview) }))
    }

    /// Applies a reviewed plan: the same preview is taken again and must be identical, no job of
    /// this repository may be running, and the person confirms the exact files.
    pub fn repository_apply(&self, plan_id: &str, digest: &str) -> Result<Value> {
        self.ready()?;
        let plan = self.workspace.take(plan_id, digest)?;
        let checkout = self.workspace.resolve(&plan.handle)?;
        let described = self.describe(&plan.handle, &checkout);
        let preview_method = match plan.method.as_str() {
            "setupApply" => "setupPreview",
            "agentApply" => "agentPreview",
            "policyApply" => "policyPreview",
            "packagesApply" => "packagesPreview",
            _ => return Err(AppError::new("method-not-allowed", "that is not a plan of this application")),
        };
        let mut params = plan.params.clone();
        params["checkout"] = json!(checkout.to_string_lossy());
        let fresh = self.engine.call(preview_method, params.clone(), NETWORK_TIMEOUT)?.result;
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
