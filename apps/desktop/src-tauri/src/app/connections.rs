//! Connections to the outside: secrets in the OS store, GitHub identity, links, notifications, preferences.
use super::*;

impl App {
    pub fn secret_set(&self, repository_key: &str, name: &str) -> Result<Value> {
        let account = secrets::account_for(repository_key, name)?;
        match self.prompts.secret(repository_key, name)? {
            None => Err(AppError::new("cancelled", "nothing was stored")),
            Some(value) => {
                let _guard = self.credentials.lock().map_err(|_| AppError::new("internal", "credential lock poisoned"))?;
                self.store.set(&account, &value)?;
                // Entered deliberately: its state is known again.
                self.unreconciled().clear(std::slice::from_ref(&account))?;
                Ok(json!({ "account": account, "stored": true }))
            }
        }
    }

    /// Each account's own state (issue #206 §3): `present`, `absent`, `unreadable` (the store
    /// refused to read it: denied, locked or broken) or `unmanaged` (not an account of this
    /// application, so not looked up). One refusal no longer turns every row into "no value
    /// stored"; neither a value nor the store's error text is returned.
    pub fn secret_status(&self, accounts: Vec<String>) -> Result<Value> {
        let mut out = Map::new();
        for account in accounts.into_iter().take(64) {
            let state = if !secrets::is_account(&account) {
                "unmanaged"
            } else {
                match self.store.get(&account) {
                    Ok(Some(_)) => "present",
                    Ok(None) => "absent",
                    Err(_) => "unreadable",
                }
            };
            out.insert(account, json!(state));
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
        let _guard = self.credentials.lock().map_err(|_| AppError::new("internal", "credential lock poisoned"))?;
        self.store.delete(account)?;
        self.unreconciled().clear(&[account.to_owned()])?;
        Ok(json!({ "account": account, "stored": false }))
    }

    // ── Links, notifications, preferences, diagnostics ──────────────────────────────────────

    /// Opens a GitHub page built here from checked parts. The window cannot name a URL.
    pub fn open_link(&self, kind: &str, repository: &str, number: u64) -> Result<Value> {
        let url = match kind {
            "docs" => "https://github.com/vikramrao1994/comforge/blob/main/docs/guides/dispatcher-desktop.md".to_owned(),
            // The GitHub CLI's device sign-in page, for a browser that did not open by itself.
            "github-device" => "https://github.com/login/device".to_owned(),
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
        // The record must show the state the category names: a window cannot make up an alert.
        type Holds = fn(&Value) -> bool;
        let (enabled, what, holds): (bool, &str, Holds) = match category {
            "approval" => (prefs.notify_approval, "needs your approval", |j| {
                ["awaiting_authorization", "discovered"].contains(&j["state"].as_str().unwrap_or(""))
            }),
            "question" => (prefs.notify_question, "is waiting for your answer", |j| j["intervention"]["state"] == "pending"),
            "blocked" => {
                (prefs.notify_blocked, "is blocked", |j| ["blocked", "failed", "uncertain"].contains(&j["state"].as_str().unwrap_or("")))
            }
            "finished" => (prefs.notify_finished, "finished", |j| j["state"] == "completed"),
            "delivered" => (prefs.notify_delivered, "has a pull request ready for your review", |j| j["pullRequest"].is_u64()),
            _ => return Err(AppError::new("params-invalid", "an unknown notification category")),
        };
        if !enabled {
            return Ok(json!({ "notified": false, "reason": "category-off" }));
        }
        let status = self.read("status", json!({}))?;
        let Some(job) = status["jobs"].as_array().into_iter().flatten().find(|j| j["jobId"] == job_id) else {
            return Ok(json!({ "notified": false, "reason": "unknown-job" }));
        };
        if !holds(job) {
            return Ok(json!({ "notified": false, "reason": "not-current" }));
        }
        let key = format!("{job_id}:{category}:{}", job["updatedAt"].as_str().unwrap_or(""));
        if !self.notified.lock().unwrap().insert(key) {
            return Ok(json!({ "notified": false, "reason": "duplicate" }));
        }
        let focused = self.prompts.window_focused();
        if focused && !prefs.notify_when_focused {
            // The window is in front: it shows the change itself. Nothing pops up, nothing moves.
            return Ok(json!({ "notified": false, "reason": "window-focused" }));
        }
        let body = if prefs.notify_detail {
            format!("{} #{} {what}", job["repository"].as_str().unwrap_or("A repository"), job["issue"])
        } else {
            format!("A job {what}")
        };
        self.prompts.notify("Comforge Studio", &body);
        if !focused {
            // Opened when the person next brings the window to the front (by the notification or
            // otherwise), never while they are working in it.
            *self.focus_job.lock().unwrap() = Some(job_id.to_owned());
        }
        Ok(json!({ "notified": true }))
    }

    /// The application's own events: an offered update, a runtime that stopped by itself. Built
    /// here from native state only, once per version or exit.
    pub fn notify_app(&self, category: &str, key: &str) {
        let prefs = self.prefs();
        let (enabled, body) = match category {
            "update" => (prefs.notify_update, "An update of Comforge Studio is available"),
            "runtime" => (prefs.notify_runtime, "The local dispatcher stopped unexpectedly; it is not restarted"),
            _ => return,
        };
        if !enabled || (self.prompts.window_focused() && !prefs.notify_when_focused) {
            return;
        }
        if self.notified.lock().unwrap().insert(format!("app:{category}:{key}")) {
            self.prompts.notify("Comforge Studio", body);
        }
    }

    /// A test notification, on request, whatever the categories say: what the person sees is
    /// whether the operating system shows it.
    pub fn notify_test(&self) -> Value {
        self.prompts.notify("Comforge Studio", "Notifications from this application look like this");
        json!({ "sent": true })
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
            Some(_) => {
                json!({ "connected": false, "remedy": "Sign in to GitHub with the button below (the GitHub CLI's own browser sign-in), or run `gh auth login` in a terminal; this page checks again by itself." })
            }
            None => {
                json!({ "connected": false, "remedy": "The GitHub CLI (gh) was not found or did not answer. Install it from cli.github.com, sign in with `gh auth login`, then check again." })
            }
        }
    }

    /// Starts the GitHub CLI's own browser sign-in, after the person confirms. The window gets
    /// the one-time code to show; the token is written to the GitHub CLI's store, never here.
    pub fn github_sign_in(&self) -> Result<Value> {
        if let Some(running) = self.sign_in.lock().unwrap().as_ref().filter(|s| s.outcome.is_none()) {
            return Ok(json!({ "state": "waiting", "code": running.code }));
        }
        if !self.prompts.confirm(
            "Sign in to GitHub",
            "Sign in with the GitHub CLI (gh)?\n\nYour browser opens github.com, where you enter the one-time code this window shows and approve the GitHub CLI. The CLI keeps the token in its own store on this computer; this application never sees it.",
            "Sign in",
        ) {
            return Err(AppError::new("cancelled", "nothing was started"));
        }
        let login = crate::tools::device_login(&self.prefs().extra_path, "gh", Duration::from_secs(15 * 60)).ok_or_else(|| {
            AppError::new(
                "github-unavailable",
                "the GitHub CLI (gh) did not start a sign-in: install it from cli.github.com, or run `gh auth login` in a terminal",
            )
        })?;
        let code = login.code.clone();
        *self.sign_in.lock().unwrap() = Some(SignIn { code: login.code, done: login.done, outcome: None });
        Ok(json!({ "state": "waiting", "code": code }))
    }

    /// Where a sign-in started here stands: none, waiting (with its code), done or failed.
    pub fn github_sign_in_state(&self) -> Value {
        let mut guard = self.sign_in.lock().unwrap();
        let Some(sign_in) = guard.as_mut() else { return json!({ "state": "none" }) };
        if sign_in.outcome.is_none() {
            if let Ok(ok) = sign_in.done.try_recv() {
                sign_in.outcome = Some(ok);
            }
        }
        match sign_in.outcome {
            None => json!({ "state": "waiting", "code": sign_in.code }),
            Some(true) => json!({ "state": "done" }),
            Some(false) => {
                json!({ "state": "failed", "remedy": "The sign-in did not finish (cancelled, refused or timed out). Start it again, or run `gh auth login` in a terminal." })
            }
        }
    }

    /// Stores the signing secret of one event target in the OS credential store, under the
    /// account its `secretEnv` names; the runtime child receives it as that variable.
    pub fn webhook_secret_set(&self, target: &str) -> Result<Value> {
        let account = secrets::webhook_account(target)?;
        match self.prompts.secret(&format!("the event target {target}"), "SIGNING_SECRET")? {
            None => Err(AppError::new("cancelled", "nothing was stored")),
            Some(value) if value.len() < 16 => Err(AppError::new("secret-too-short", "a webhook signing secret is at least 16 characters")),
            Some(value) => {
                let _guard = self.credentials.lock().map_err(|_| AppError::new("internal", "credential lock poisoned"))?;
                self.store.set(&account, &value)?;
                Ok(json!({ "account": account, "stored": true }))
            }
        }
    }

    /// An issue's title from GitHub, for display only: read with the person's own GitHub CLI,
    /// stripped of control characters and bounded. Untrusted text; nothing reads it as an
    /// instruction. Unavailable (no gh, no access, no network) is no title, never an error.
    pub fn issue_title(&self, repository: &str, number: u64) -> Result<Value> {
        if !valid_repository(repository) || number == 0 || number > 10_000_000 {
            return Err(AppError::new("link-invalid", "that is not an issue of a repository"));
        }
        let api = format!("repos/{repository}/issues/{number}");
        let title = crate::tools::tool(&self.prefs().extra_path, "gh", &["api", &api, "--jq", ".title"], None, Duration::from_secs(15))
            .filter(|r| r.0)
            .map(|r| clean_title(&r.1))
            .filter(|t| !t.is_empty());
        Ok(json!({ "title": title }))
    }
}

/// One line of display text: no control characters, at most 160 characters.
pub fn clean_title(raw: &str) -> String {
    let spaced: String = raw.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    spaced.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect()
}
