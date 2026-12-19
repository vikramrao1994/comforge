//! Connections to the outside: secrets in the OS store, GitHub identity, links, notifications, preferences.
use super::*;

impl App {
    pub fn secret_set(&self, repository_key: &str, name: &str) -> Result<Value> {
        let account = secrets::account_for(repository_key, name)?;
        match self.prompts.secret(repository_key, name)? {
            None => Err(AppError::new("cancelled", "nothing was stored")),
            Some(value) => {
                self.store.set(&account, &value)?;
                Ok(json!({ "account": account, "stored": true }))
            }
        }
    }

    pub fn secret_status(&self, accounts: Vec<String>) -> Result<Value> {
        let mut out = Map::new();
        for account in accounts.into_iter().take(64) {
            if secrets::is_account(&account) {
                let present = self.store.get(&account)?.is_some();
                out.insert(account, json!(present));
            }
        }
        Ok(Value::Object(out))
    }

    pub fn secret_delete(&self, account: &str) -> Result<Value> {
        if !secrets::is_account(account) {
            return Err(AppError::new("secret-name-invalid", "that is not a secret of this application"));
        }
        if !self.prompts.confirm("Remove secret", &format!("Remove {account} from the system credential store?\n\nFuture jobs no longer receive it. A job that is already running keeps the value it was started with."), "Remove") {
            return Err(AppError::new("cancelled", "nothing was removed"));
        }
        self.store.delete(account)?;
        Ok(json!({ "account": account, "stored": false }))
    }

    // ── Links, notifications, preferences, diagnostics ──────────────────────────────────────

    /// Opens a GitHub page built here from checked parts. The window cannot name a URL.
    pub fn open_link(&self, kind: &str, repository: &str, number: u64) -> Result<Value> {
        let url = match kind {
            "docs" => "https://github.com/vikramrao1994/comforge/blob/main/docs/guides/dispatcher-desktop.md".to_owned(),
            "issue" | "pull" if valid_repository(repository) && number > 0 => {
                format!("https://github.com/{repository}/{}/{number}", if kind == "issue" { "issues" } else { "pull" })
            }
            _ => return Err(AppError::new("link-invalid", "that link cannot be opened")),
        };
        self.prompts.open_url(&url)?;
        Ok(json!({ "opened": url }))
    }

    /// Notifies once per job, category and change, if the person opted in to that category. The
    /// text is built here from the engine's identifiers: no issue text, no agent output.
    pub fn notify_attention(&self, job_id: &str, category: &str) -> Result<Value> {
        let prefs = self.prefs();
        let (enabled, what) = match category {
            "approval" => (prefs.notify_approval, "needs your approval"),
            "question" => (prefs.notify_question, "is waiting for your answer"),
            "blocked" => (prefs.notify_blocked, "is blocked"),
            "finished" => (prefs.notify_finished, "finished"),
            _ => return Err(AppError::new("params-invalid", "an unknown notification category")),
        };
        if !enabled {
            return Ok(json!({ "notified": false, "reason": "category-off" }));
        }
        let status = self.read("status", json!({}))?;
        let Some(job) = status["jobs"].as_array().into_iter().flatten().find(|j| j["jobId"] == job_id) else {
            return Ok(json!({ "notified": false, "reason": "unknown-job" }));
        };
        let key = format!("{job_id}:{category}:{}", job["updatedAt"].as_str().unwrap_or(""));
        if !self.notified.lock().unwrap().insert(key) {
            return Ok(json!({ "notified": false, "reason": "duplicate" }));
        }
        let body = format!("{} #{} {what}", job["repository"].as_str().unwrap_or("A repository"), job["issue"]);
        self.prompts.notify("Comforge Dispatcher", &body);
        *self.focus_job.lock().unwrap() = Some(job_id.to_owned());
        Ok(json!({ "notified": true }))
    }

    pub fn prefs_save(&self, prefs: Prefs) -> Result<Value> {
        let prefs = prefs.checked()?;
        let text = serde_json::to_string_pretty(&prefs).expect("preferences serialize");
        let current = configfile::revision(&self.prefs_file)?;
        configfile::save(&self.prefs_file, &format!("{text}\n"), current.as_deref())?;
        Ok(json!(prefs))
    }

    pub fn github_identity(&self) -> Value {
        match crate::tools::tool(&self.prefs().extra_path, "gh", &["api", "user", "--jq", ".login"], None, Duration::from_secs(20)) {
            Some((true, login))
                if !login.is_empty() && login.len() <= 40 && login.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') =>
            {
                json!({ "connected": true, "login": login })
            }
            Some(_) => json!({ "connected": false, "remedy": "Sign in to GitHub: run `gh auth login` in a terminal, then check again." }),
            None => {
                json!({ "connected": false, "remedy": "The GitHub CLI (gh) was not found or did not answer. Install it from cli.github.com, sign in with `gh auth login`, then check again." })
            }
        }
    }
}
