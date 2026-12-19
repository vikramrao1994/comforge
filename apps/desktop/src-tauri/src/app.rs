//! The application's operations, free of any window toolkit: every native command is one
//! function here, taking the shared state and returning data or a typed refusal. Anything that
//! changes a job, a file or the runtime asks the person in a native dialog first; the text of
//! that dialog is built here from what the engine reports, never from what the window sent.
use crate::configfile;
use crate::engine::{base_env, EngineClient, Launcher, READ_METHODS};
use crate::error::{AppError, Result};
use crate::plans::{canonical_checkout, check_unchanged, proposed_files, Workspace};
use crate::profile::ProfileLock;
use crate::secrets::{self, SecretStore};
use crate::supervisor::{project, Supervisor};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const READ_TIMEOUT: Duration = Duration::from_secs(45);
pub const NETWORK_TIMEOUT: Duration = Duration::from_secs(120);
pub const CONTROL_TIMEOUT: Duration = Duration::from_secs(180);

/// The native side of every decision: confirmation, folder and file choice.
pub trait Prompts: Send + Sync {
    fn confirm(&self, title: &str, message: &str, action: &str) -> bool;
    fn pick_folder(&self) -> Option<PathBuf>;
    fn save_file(&self, suggested: &str) -> Option<PathBuf>;
    fn secret(&self, repository: &str, name: &str) -> Result<Option<String>>;
    fn notify(&self, title: &str, body: &str);
    fn open_url(&self, url: &str) -> Result<()>;
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Prefs {
    /// Opt-in, per category. Nothing is notified until the person turns a category on.
    pub notify_approval: bool,
    pub notify_question: bool,
    pub notify_blocked: bool,
    pub notify_finished: bool,
    /// What closing the window does while the runtime runs: ask, keep it in the tray, or drain and quit.
    pub close_behavior: String,
    /// Extra directories searched for git, gh and the agent clients.
    pub extra_path: Vec<String>,
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            notify_approval: false,
            notify_question: false,
            notify_blocked: false,
            notify_finished: false,
            close_behavior: "ask".into(),
            extra_path: vec![],
        }
    }
}

impl Prefs {
    pub fn checked(self) -> Result<Self> {
        let path_ok = self.extra_path.len() <= 16
            && self.extra_path.iter().all(|d| d.starts_with('/') && !d.contains(':') && d.len() < 400 && !d.split('/').any(|s| s == ".."));
        if !["ask", "tray", "drain-quit"].contains(&self.close_behavior.as_str()) || !path_ok {
            return Err(AppError::new("prefs-invalid", "those preferences are not valid"));
        }
        Ok(self)
    }
}

pub struct EngineInfo {
    pub launcher: Launcher,
    /// "verified" (a packaged build whose engine tree matched), or "development".
    pub verification: String,
    pub problem: Option<AppError>,
}

pub struct App {
    pub engine: EngineClient,
    pub info: EngineInfo,
    pub supervisor: Supervisor,
    pub workspace: Workspace,
    pub store: Box<dyn SecretStore>,
    pub prompts: Box<dyn Prompts>,
    pub profile_lock: PathBuf,
    pub prefs_file: PathBuf,
    pub notified: Mutex<HashSet<String>>,
    pub focus_job: Mutex<Option<String>>,
    pub signing: String,
}

pub fn now_iso() -> String {
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) as i64;
    let (days, rem) = (secs.div_euclid(86400), secs.rem_euclid(86400));
    // Civil date from days since the epoch (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z", rem / 3600, rem % 3600 / 60, rem % 60)
}

/// Runs a fixed program with fixed arguments, without a shell, within a bound.
fn run_bounded(mut command: Command, limit: Duration) -> Option<(bool, String)> {
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let end = std::time::Instant::now() + limit;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut out = String::new();
                if let Some(mut s) = child.stdout.take() {
                    use std::io::Read;
                    let _ = (&mut s).take(64 * 1024).read_to_string(&mut out);
                }
                return Some((status.success(), out.trim().to_owned()));
            }
            Ok(None) if std::time::Instant::now() < end => std::thread::sleep(Duration::from_millis(40)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

fn tool(app: &App, program: &str, args: &[&str], cwd: Option<&Path>, limit: Duration) -> Option<(bool, String)> {
    let mut c = Command::new(program);
    c.args(args).env_clear();
    for (k, v) in base_env(&app.prefs().extra_path) {
        c.env(k, v);
    }
    c.env("GIT_TERMINAL_PROMPT", "0").env("GH_PROMPT_DISABLED", "1").env("GH_NO_UPDATE_NOTIFIER", "1");
    if let Some(dir) = cwd {
        c.current_dir(dir);
    }
    run_bounded(c, limit)
}

/// Git in a checkout that is not trusted: no hooks, no file monitor, no prompt.
fn git(app: &App, checkout: &Path, args: &[&str]) -> Option<String> {
    let mut full = vec!["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
    full.extend_from_slice(args);
    tool(app, "git", &full, Some(checkout), Duration::from_secs(10)).filter(|r| r.0).map(|r| r.1)
}

pub fn valid_repository(name: &str) -> bool {
    let part = |s: &str| {
        !s.is_empty() && s.len() <= 100 && !s.starts_with('.') && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
    };
    matches!(name.split_once('/'), Some((o, n)) if part(o) && part(n) && !n.contains('/'))
}

/// `owner/name` from a GitHub remote URL, or nothing: no guess is made from anything else.
pub fn github_remote(url: &str) -> Option<String> {
    let rest = url
        .strip_prefix("https://github.com/")
        .or_else(|| url.strip_prefix(concat!("git", "@", "github.com:")))
        .or_else(|| url.strip_prefix(concat!("ssh://git", "@", "github.com/")))?;
    let name = rest.strip_suffix(".git").unwrap_or(rest).trim_end_matches('/');
    valid_repository(name).then(|| name.to_owned())
}

/// The engine's retry checks in words: where the job resumes, whether a launch is spent, and the
/// attempts. A plan without the checks (an older engine) says only what the engine checks.
pub fn retry_summary(checks: &Value) -> String {
    let Some(step) = checks["step"].as_str() else {
        return "The engine checks the authorization, the launch budget and the attempt limit again before it queues the job.".to_owned();
    };
    let launch = if checks["spendsLaunch"] == true {
        "It starts the agent again and uses one launch of the authorization."
    } else {
        "The agent's work is kept: it uses no launch."
    };
    let attempts = match (checks["attempts"].as_u64(), checks["maxAttempts"].as_u64()) {
        (Some(a), Some(m)) => format!(" Attempts used: {a} of {m}."),
        _ => String::new(),
    };
    format!("It resumes at: {step}. {launch}{attempts}\nThe engine checks the authorization and the attempt limit again before it queues the job.")
}

fn changed_paths(before: &Value, after: &Value, prefix: &str, out: &mut Vec<String>) {
    match (before, after) {
        (Value::Object(a), Value::Object(b)) => {
            let keys: std::collections::BTreeSet<&String> = a.keys().chain(b.keys()).collect();
            for k in keys {
                let path = if prefix.is_empty() { k.clone() } else { format!("{prefix}.{k}") };
                changed_paths(a.get(k).unwrap_or(&Value::Null), b.get(k).unwrap_or(&Value::Null), &path, out);
            }
        }
        (a, b) if a != b => out.push(prefix.to_owned()),
        _ => {}
    }
}

/// The changes in a configuration draft that let an agent do more than before. They are named
/// in the confirmation: a setting that widens what may run is never saved silently.
pub fn widenings(before: &Value, after: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let flag = |v: &Value, p: &[&str]| p.iter().fold(v, |v, k| &v[*k]).as_bool();
    if flag(before, &["enabled"]) != Some(true) && flag(after, &["enabled"]) == Some(true) {
        out.push("turns the dispatcher on".into());
    }
    if flag(before, &["authorization", "local"]) == Some(false) && flag(after, &["authorization", "local"]) != Some(false) {
        out.push("allows local (unsigned) authorization".into());
    }
    if before["isolation"]["deployment"] != after["isolation"]["deployment"] && !after["isolation"]["deployment"].is_null() {
        out.push(format!("declares the deployment as {}", after["isolation"]["deployment"]));
    }
    if before["authorization"]["revoked"].as_array().map_or(0, Vec::len) > after["authorization"]["revoked"].as_array().map_or(0, Vec::len)
    {
        out.push("removes a revoked authorization from the revocation list".into());
    }
    let empty = Map::new();
    let repos = after["repositories"].as_object().unwrap_or(&empty);
    for (key, entry) in repos {
        let old = &before["repositories"][key];
        if old.is_null() {
            out.push(format!("adds the repository {key}"));
        }
        let (p_old, p_new) = (&old["agentPolicy"], &entry["agentPolicy"]);
        if p_old["mode"] == "enforce" && p_new["mode"] != "enforce" {
            out.push(format!("{key}: stops enforcing the agent policy"));
        }
        let list = |v: &Value| v.as_array().map(|a| a.iter().map(Value::to_string).collect::<HashSet<_>>()).unwrap_or_default();
        for (field, what) in
            [("commands", "permits a command"), ("env", "passes an environment variable"), ("path", "adds a program directory")]
        {
            if !list(&p_new[field]).is_subset(&list(&p_old[field])) {
                out.push(format!("{key}: {what}"));
            }
        }
        // One entry per secret and phase: narrowing a secret's phases is not a widening.
        let names = |v: &Value| {
            let mut set = HashSet::new();
            for item in v["secrets"]["pass"].as_array().into_iter().flatten() {
                match item["phases"].as_array() {
                    Some(phases) => set.extend(phases.iter().map(|p| format!("{}:{p}", item["name"]))),
                    None => drop(set.insert(format!("{}:*", item["name"]))),
                }
            }
            set
        };
        if !names(p_new).is_subset(&names(p_old)) {
            out.push(format!("{key}: gives a secret to a job phase"));
        }
        if !p_new["mcp"].is_null() && p_new["mcp"] != p_old["mcp"] {
            out.push(format!("{key}: changes the MCP servers an agent may use"));
        }
        if !p_new["unenforced"].is_null() && p_new["unenforced"] != p_old["unenforced"] {
            out.push(format!("{key}: accepts a policy part the client cannot enforce"));
        }
        if entry["cleanup"]["mode"] == "execute" && old["cleanup"]["mode"] != "execute" {
            out.push(format!("{key}: lets cleanup run without asking"));
        }
    }
    for (id, client) in after["agents"]["clients"].as_object().unwrap_or(&empty) {
        let old = &before["agents"]["clients"][id];
        if client["acceptUnverifiedAuth"] == true && old["acceptUnverifiedAuth"] != true {
            out.push(format!("agent {id}: accepts a sign-in that cannot be verified"));
        }
        if !client["allowedTools"].is_null() && client["allowedTools"] != old["allowedTools"] {
            out.push(format!("agent {id}: changes the tools it may use"));
        }
    }
    if before["agents"]["adapters"] != after["agents"]["adapters"] && !after["agents"]["adapters"].is_null() {
        out.push("changes a declared agent adapter (the program that is launched)".into());
    }
    out
}

const HOME_KEYS_DROPPED: &[&str] = &["text", "outputTail", "options", "sealedText", "env", "detail"];

/// For an export: drops free text an agent or an issue wrote, and personal paths.
pub fn redact(value: &Value, home: &str, secrets: &[String]) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .filter(|(k, _)| !HOME_KEYS_DROPPED.contains(&k.as_str()))
                .map(|(k, v)| (k.clone(), redact(v, home, secrets)))
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(|v| redact(v, home, secrets)).collect()),
        Value::String(s) => {
            let mut out = if home.len() > 1 { s.replace(home, "~") } else { s.clone() };
            for secret in secrets {
                if secret.len() >= 8 {
                    out = out.replace(secret.as_str(), "[redacted]");
                }
            }
            Value::String(out)
        }
        other => other.clone(),
    }
}

impl App {
    pub fn prefs(&self) -> Prefs {
        std::fs::read_to_string(&self.prefs_file)
            .ok()
            .and_then(|t| serde_json::from_str::<Prefs>(&t).ok())
            .and_then(|p| p.checked().ok())
            .unwrap_or_default()
    }

    fn ready(&self) -> Result<()> {
        match &self.info.problem {
            Some(problem) => Err(problem.clone()),
            None => Ok(()),
        }
    }

    fn read(&self, method: &str, params: Value) -> Result<Value> {
        self.ready()?;
        Ok(self.engine.call(method, params, READ_TIMEOUT)?.result)
    }

    pub fn bootstrap(&self) -> Value {
        let hello = self.ready().and_then(|_| self.engine.hello());
        let os = std::env::consts::OS;
        json!({
            "desktop": env!("CARGO_PKG_VERSION"),
            "engine": hello.as_ref().ok(),
            "engineProblem": hello.as_ref().err(),
            "verification": self.info.verification,
            "signing": self.signing,
            "platform": {
                "os": os,
                "arch": std::env::consts::ARCH,
                // The engine refuses Windows itself; this application is not built for it.
                "supported": os == "macos" || os == "linux",
            },
            "prefs": self.prefs(),
            "focusJob": self.focus_job.lock().unwrap().take(),
        })
    }

    pub fn engine_read(&self, method: &str, params: Value) -> Result<Value> {
        const DISPATCH_READS: &[&str] = READ_METHODS;
        if !DISPATCH_READS.contains(&method) {
            return Err(AppError::new("method-not-allowed", "that is not a read operation of this application"));
        }
        if !params.is_object() {
            return Err(AppError::new("params-invalid", "parameters must be an object"));
        }
        let timeout = if matches!(method, "doctor" | "scanPreview") { NETWORK_TIMEOUT } else { READ_TIMEOUT };
        self.ready()?;
        Ok(self.engine.call(method, params, timeout)?.result)
    }

    // ── Runtime ─────────────────────────────────────────────────────────────────────────────

    pub fn runtime_state(&self) -> Value {
        let config = self.read("configRead", json!({})).ok();
        let configured = config.as_ref().is_some_and(|c| c["config"].is_object());
        let status = if configured { self.read("status", json!({})).ok() } else { None };
        let mut view = project(&self.supervisor.view(), status.as_ref(), configured);
        view["focusJob"] = json!(self.focus_job.lock().unwrap().take());
        view
    }

    pub fn runtime_start(&self) -> Result<Value> {
        self.ready()?;
        if self.supervisor.is_active() {
            return Err(AppError::new("runtime-already-running", "the runtime is already running"));
        }
        let config = self.read("configRead", json!({}))?;
        if !config["config"].is_object() {
            return Err(AppError::new("not-configured", "finish the setup first: there is no valid dispatch configuration yet")
                .with(json!({ "problem": config["problem"] })));
        }
        let status = self.read("status", json!({}))?;
        if status["heartbeat"]["stale"] == false {
            return Err(AppError::new(
                "runtime-external",
                "a dispatcher started outside this application is already running on this state (for example `comforge dispatch watch`); stop it there first",
            ));
        }
        // The readiness check is the engine's own doctor, online: a failed check blocks the start.
        // An engine refusal of the check itself (a checkout that is not a Git repository, say) is a
        // failed check with the engine's own words, not a different kind of error.
        let doctor = match self.engine.call("doctor", json!({}), NETWORK_TIMEOUT) {
            Ok(r) => r.result,
            Err(e) if e.detail["exit"].is_number() => {
                let check = json!({ "id": "doctor", "status": "fail", "detail": e.message, "code": e.code });
                return Err(AppError::new("doctor-failed", "the readiness check could not run; fix the cause, then start")
                    .with(json!({ "checks": [check] })));
            }
            Err(e) => return Err(e),
        };
        let checks = doctor["checks"].as_array().cloned().unwrap_or_default();
        let failed: Vec<&Value> = checks.iter().filter(|c| c["status"] == "fail").collect();
        if !failed.is_empty() {
            return Err(AppError::new("doctor-failed", "the readiness check found problems; fix them, then start")
                .with(json!({ "checks": failed })));
        }
        let isolation = checks.iter().find(|c| c["id"] == "isolation");
        let unattended = isolation.is_some_and(|c| c["status"] == "pass");
        if !unattended {
            let detail = isolation.and_then(|c| c["detail"].as_str()).unwrap_or("no isolated deployment is declared");
            let message = format!(
                "Start an attended run?\n\nJobs you authorize will start a coding agent on this computer, as you. It can read what your account can read; this is not a sandbox. Stay at this computer while it runs.\n\nUnattended use needs a declared, isolated deployment ({detail})."
            );
            if !self.prompts.confirm("Start listening (attended)", &message, "Start attended") {
                return Err(AppError::new("cancelled", "not started"));
            }
        }
        let lock = ProfileLock::acquire(&self.profile_lock)?;
        let secrets = secrets::runtime_env(&config["config"], self.store.as_ref())?;
        let state_directory = config["stateDirectory"].as_str().unwrap_or_default();
        let view = self.supervisor.start(&self.info.launcher, lock, !unattended, &secrets, state_directory, &now_iso())?;
        Ok(json!({ "process": view }))
    }

    pub fn runtime_pause(&self, paused: bool) -> Result<Value> {
        self.ready()?;
        Ok(self.engine.call(if paused { "pause" } else { "resume" }, json!({}), CONTROL_TIMEOUT)?.result)
    }

    pub fn runtime_stop(&self, strategy: &str) -> Result<Value> {
        let view = match strategy {
            "drain" => self.supervisor.drain()?,
            "cancel" => {
                let active = self.read("status", json!({})).ok().and_then(|s| s["active"].as_u64());
                let message = format!(
                    "Stop the runtime and cancel its running jobs?\n\n{} running. Each one ends as cancelled; work that was not delivered stays in its checkout. This cannot be undone.",
                    active.map_or("An unknown number of jobs are".to_owned(), |n| format!("{n} job(s) are"))
                );
                if !self.prompts.confirm("Stop and cancel", &message, "Stop and cancel jobs") {
                    return Err(AppError::new("cancelled", "not stopped"));
                }
                self.supervisor.cancel()?
            }
            _ => return Err(AppError::new("params-invalid", "the strategy is drain or cancel")),
        };
        Ok(json!({ "process": view }))
    }

    // ── Controls on a job ───────────────────────────────────────────────────────────────────

    fn job_scope(&self, job_id: &str) -> Result<(Value, String)> {
        let job = self.read("inspect", json!({ "jobId": job_id }))?["job"].clone();
        let c = &job["candidate"];
        let digest = c["specDigest"].as_str().unwrap_or("");
        let mut scope = format!(
            "Repository: {}\nIssue: #{}  ({})\nSpecification: {}…\nCurrent state: {}",
            c["repository"].as_str().unwrap_or("?"),
            c["issue"],
            c["ticket"].as_str().unwrap_or("?"),
            &digest[..digest.len().min(16)],
            job["state"].as_str().unwrap_or("?"),
        );
        if let Some(pr) = c["revision"]["pullRequest"].as_u64() {
            let head = c["revision"]["reviewedHead"].as_str().unwrap_or("");
            scope.push_str(&format!("\nRevision of pull request #{pr} at {}…", &head[..head.len().min(12)]));
        }
        Ok((job, scope))
    }

    /// One control, confirmed natively with its exact scope, sent once.
    pub fn control_submit(&self, action: &str, params: Value) -> Result<Value> {
        self.ready()?;
        let job_id = params["jobId"].as_str().unwrap_or_default().to_owned();
        let (title, message, button) = match action {
            "authorizeLocal" => {
                let (job, scope) = self.job_scope(&job_id)?;
                let c = &job["candidate"];
                // Bound to what the person was shown: a changed specification or head is refused
                // here, and again by the engine.
                let shown = params["expectDigest"].as_str().or(params["expectHead"].as_str());
                let current = if params["expectHead"].is_string() { c["revision"]["reviewedHead"].as_str() } else { c["specDigest"].as_str() };
                if shown.is_none() || shown != current {
                    return Err(AppError::new("stale", "the job changed since you opened it; review it again"));
                }
                let message = format!(
                    "{scope}\n\nAgents: {}\nLaunches: {}\nDelivery: {}\nExpires in: {} hour(s)\n\nThis authorizes only this issue revision. The dispatcher must still pick it up and apply it before work starts.",
                    params["clients"].as_array().map_or("the configured default".to_owned(), |a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")),
                    params["launches"].as_u64().unwrap_or(1),
                    params["delivery"].as_str().unwrap_or("draft"),
                    params["hours"].as_u64().unwrap_or(24),
                );
                ("Authorize this job", message, "Authorize")
            }
            "authorizeSigned" | "answerSigned" => (
                "Apply a signed envelope",
                "Apply this signed envelope? The engine verifies its signature against the repository's pinned keys and refuses it otherwise.".to_owned(),
                "Apply",
            ),
            "answer" => {
                let (_, scope) = self.job_scope(&job_id)?;
                ("Send your answer", format!("{scope}\n\nYour answer is sent to the agent for this open request and this attempt only."), "Send answer")
            }
            "cancel" => {
                let (_, scope) = self.job_scope(&job_id)?;
                ("Cancel this job", format!("{scope}\n\nA running job is asked to stop and ends as cancelled once the engine confirms it. This cannot be undone."), "Cancel job")
            }
            "retry" => {
                let (_, scope) = self.job_scope(&job_id)?;
                // The engine's own plan says where the job resumes and whether a launch is spent
                // (a job whose work is kept resumes at verification or delivery without one).
                let plan = self.read("retryPlan", json!({ "jobId": job_id }))?;
                ("Retry this job", format!("{scope}\n\n{}", retry_summary(&plan["checks"])), "Retry")
            }
            "recover" => {
                let (_, scope) = self.job_scope(&job_id)?;
                let mut text = format!("{scope}\n\nThe engine reconciles what actually happened (the process and the lifecycle record). It reruns nothing.");
                if params["terminate"] == true {
                    text.push_str("\n\nIt will also end this job's agent process if it is still running.");
                }
                if params["confirm"] == true {
                    text.push_str("\n\nYou confirm that the earlier step did not take effect. Only do this if you checked.");
                }
                ("Recover this job", text, "Recover")
            }
            "deliverEvents" => ("Deliver events", "Send pending events to the configured webhook targets now?".to_owned(), "Deliver"),
            _ => return Err(AppError::new("method-not-allowed", "that is not a control of this application")),
        };
        if !self.prompts.confirm(title, &message, button) {
            return Err(AppError::new("cancelled", "nothing was changed"));
        }
        let r = self.engine.call(action, params, CONTROL_TIMEOUT)?;
        Ok(json!({ "result": r.result, "exit": r.exit }))
    }

    // ── Dispatch configuration ──────────────────────────────────────────────────────────────

    pub fn config_save(&self, draft: Value, expected: Option<String>) -> Result<Value> {
        let current = self.read("configRead", json!({}))?;
        let file = PathBuf::from(current["file"].as_str().unwrap_or_default());
        let checked = self.read("configValidate", json!({ "draft": draft }))?;
        if checked["ok"] != true {
            return Err(AppError::new("config-invalid", "the configuration is not valid; nothing was saved")
                .with(json!({ "issues": checked["issues"] })));
        }
        // Checked before the person is asked, and again under the lock when it is written.
        if configfile::revision(&file)?.as_deref() != expected.as_deref() {
            return Err(AppError::new(
                "config-stale",
                "the configuration changed since you opened it; reload it, review the difference and save again",
            ));
        }
        let before = if current["config"].is_object() { current["config"].clone() } else { json!({}) };
        let mut paths = Vec::new();
        changed_paths(&before, &draft, "", &mut paths);
        if paths.is_empty() && current["exists"] == true {
            return Ok(json!({ "saved": false, "revision": expected, "changed": [] }));
        }
        let wider = widenings(&before, &draft);
        let mut message =
            format!("Save the dispatcher configuration?\n\nChanged: {}", paths.iter().take(12).cloned().collect::<Vec<_>>().join(", "));
        if paths.len() > 12 {
            message.push_str(&format!(" and {} more", paths.len() - 12));
        }
        if !wider.is_empty() {
            message.push_str("\n\nThis widens what may run:\n• ");
            message.push_str(&wider.join("\n• "));
        }
        let running = self.supervisor.is_active();
        if running {
            message.push_str("\n\nThe running dispatcher keeps its current configuration until it is restarted.");
        }
        if !self.prompts.confirm("Save configuration", &message, "Save") {
            return Err(AppError::new("cancelled", "nothing was saved"));
        }
        let text = checked["text"].as_str().unwrap_or_default();
        let revision = configfile::save(&file, text, expected.as_deref())?;
        Ok(json!({ "saved": true, "revision": revision, "changed": paths, "widened": wider, "restartRequired": running }))
    }

    // ── Repositories ────────────────────────────────────────────────────────────────────────

    fn describe(&self, handle: &str, checkout: &Path) -> Value {
        let remote = git(self, checkout, &["remote", "get-url", "origin"]);
        let repository = remote.as_deref().and_then(github_remote);
        json!({
            "handle": handle,
            "path": checkout.to_string_lossy(),
            "repository": repository,
            "remote": if remote.is_some() { if repository.is_some() { "github" } else { "other" } } else { "none" },
            "head": git(self, checkout, &["rev-parse", "HEAD"]),
            "branch": git(self, checkout, &["symbolic-ref", "--short", "-q", "HEAD"]),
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
        match tool(self, "gh", &["api", &api, "--jq", "[.id, .full_name, .default_branch] | @tsv"], None, Duration::from_secs(20)) {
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
        const READS: &[&str] = &["repositoryDoctor", "hooksStatus", "knowledgeStatus", "knowledgeSearch"];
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
        let head = git(self, &checkout, &["rev-parse", "HEAD"]);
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
        let preview_method = if plan.method == "setupApply" { "setupPreview" } else { "agentPreview" };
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
        let files = proposed_files(&fresh);
        let message = format!(
            "Write these files in {}?\n\n{}\n\nExisting values and policy files are kept. Nothing is committed or pushed. The repository's owner still reviews and merges the change to the base branch before it is trusted.",
            described["path"].as_str().unwrap_or("the repository"),
            if files.is_empty() { "(the engine reports nothing to write)".to_owned() } else { files.join("\n") },
        );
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

    // ── Secrets ─────────────────────────────────────────────────────────────────────────────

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
        match tool(self, "gh", &["api", "user", "--jq", ".login"], None, Duration::from_secs(20)) {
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

    /// A redacted snapshot for a bug report, written where the person chooses.
    pub fn export_diagnostics(&self) -> Result<Value> {
        let Some(file) = self.prompts.save_file("comforge-dispatcher-diagnostics.json") else {
            return Err(AppError::new("cancelled", "nothing was exported"));
        };
        // The engine's home: the same one every path in its answers is under.
        let home = self.info.launcher.env.iter().find(|(k, _)| k == "HOME").map(|(_, v)| v.clone()).unwrap_or_default();
        let config = self.read("configRead", json!({})).unwrap_or(Value::Null);
        let mut known = Vec::new();
        for account in secrets::bound_accounts(&config["config"]) {
            if let Ok(Some(v)) = self.store.get(&account) {
                known.push(v);
            }
        }
        let part = |method: &str, params: Value| self.read(method, params).unwrap_or_else(|e| json!({ "unavailable": e }));
        let report = json!({
            "schema": "comforge-desktop-diagnostics/v1",
            "at": now_iso(),
            "application": self.bootstrap(),
            "runtime": self.runtime_state(),
            "doctor": part("doctor", json!({ "offline": true })),
            "status": part("status", json!({})),
            "events": part("events", json!({ "limit": 200 })),
            "delivery": part("deliveryStatus", json!({})),
            "configuration": config,
        });
        let text = serde_json::to_string_pretty(&redact(&report, &home, &known)).expect("a report serializes");
        use std::os::unix::fs::OpenOptionsExt;
        let mut out = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&file)
            .map_err(|e| crate::error::io("the export could not be written", e))?;
        use std::io::Write;
        out.write_all(text.as_bytes()).map_err(|e| crate::error::io("the export could not be written", e))?;
        Ok(json!({ "exported": true, "bytes": text.len() }))
    }
}

#[cfg(test)]
mod tests {
    //! The command layer against the real engine: the pinned CLI and dispatcher, started the way
    //! the packaged application starts them, over a state directory seeded by the engine's own
    //! test fixture. No network, no credential, no model.
    use super::*;
    use crate::secrets::MemoryStore;
    use std::os::unix::fs::PermissionsExt;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;

    #[derive(Default)]
    struct Script {
        answer: AtomicBool,
        asked: Mutex<Vec<(String, String)>>,
        notified: Mutex<Vec<String>>,
        opened: Mutex<Vec<String>>,
        folder: Mutex<Option<PathBuf>>,
        file: Mutex<Option<PathBuf>>,
        secret: Mutex<Option<String>>,
        prompts: AtomicUsize,
    }
    struct Fake(Arc<Script>);
    impl Prompts for Fake {
        fn confirm(&self, title: &str, message: &str, _action: &str) -> bool {
            self.0.asked.lock().unwrap().push((title.into(), message.into()));
            self.0.answer.load(Ordering::SeqCst)
        }
        fn pick_folder(&self) -> Option<PathBuf> {
            self.0.folder.lock().unwrap().clone()
        }
        fn save_file(&self, _suggested: &str) -> Option<PathBuf> {
            self.0.file.lock().unwrap().clone()
        }
        fn secret(&self, _repository: &str, _name: &str) -> Result<Option<String>> {
            self.0.prompts.fetch_add(1, Ordering::SeqCst);
            Ok(self.0.secret.lock().unwrap().clone())
        }
        fn notify(&self, _title: &str, body: &str) {
            self.0.notified.lock().unwrap().push(body.into());
        }
        fn open_url(&self, url: &str) -> Result<()> {
            self.0.opened.lock().unwrap().push(url.into());
            Ok(())
        }
    }

    struct Rig {
        app: App,
        script: Arc<Script>,
        root: PathBuf,
        _keep: tempfile::TempDir,
    }

    fn desktop_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").canonicalize().unwrap()
    }

    /// Seeds a state directory with two discovered jobs, using the engine's own fixture.
    fn rig() -> Rig {
        let keep = tempfile::tempdir().unwrap();
        let root = keep.path().canonicalize().unwrap();
        std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700)).unwrap();
        let out =
            Command::new("bun").arg(desktop_root().join("engine/test/seed.ts")).arg(&root).output().expect("bun runs the seeding fixture");
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        let config = root.join("config/comforge/dispatch.json");
        let mut env = vec![
            ("HOME".to_owned(), root.to_string_lossy().into_owned()),
            ("PATH".to_owned(), std::env::var("PATH").unwrap()),
            ("XDG_CONFIG_HOME".to_owned(), root.join("config").to_string_lossy().into_owned()),
            ("XDG_STATE_HOME".to_owned(), root.join("xdg-state").to_string_lossy().into_owned()),
            ("COMFORGE_DESKTOP_CONFIG".to_owned(), config.to_string_lossy().into_owned()),
        ];
        env.push(("NO_COLOR".into(), "1".into()));
        let launcher = Launcher {
            program: PathBuf::from("bun"),
            args: vec!["--no-env-file".into(), desktop_root().join("engine/main.ts").to_string_lossy().into_owned()],
            cwd: desktop_root(),
            env,
        };
        let script = Arc::new(Script::default());
        let app = App {
            engine: EngineClient::new(launcher.clone()),
            info: EngineInfo { launcher, verification: "development".into(), problem: None },
            supervisor: Supervisor::new(Duration::from_secs(5)),
            workspace: Workspace::default(),
            store: Box::new(MemoryStore::default()),
            prompts: Box::new(Fake(script.clone())),
            profile_lock: root.join("app/profile.lock"),
            prefs_file: root.join("app/preferences.json"),
            notified: Default::default(),
            focus_job: Default::default(),
            signing: "unsigned".into(),
        };
        std::fs::create_dir_all(root.join("app")).unwrap();
        std::fs::set_permissions(root.join("app"), std::fs::Permissions::from_mode(0o700)).unwrap();
        Rig { app, script, root, _keep: keep }
    }

    fn jobs(app: &App) -> Vec<Value> {
        app.engine_read("status", json!({})).unwrap()["jobs"].as_array().unwrap().clone()
    }

    #[test]
    fn handshake_reports_the_pinned_engine_and_an_unsigned_build_says_so() {
        let r = rig();
        let boot = r.app.bootstrap();
        assert_eq!(boot["engine"]["versions"]["dispatch"], crate::engine::pinned("@comforge/dispatch"));
        assert_eq!(boot["engine"]["versions"]["cli"], crate::engine::pinned("@comforge/cli"));
        assert_eq!(boot["signing"], "unsigned");
        assert_eq!(boot["verification"], "development");
    }

    #[test]
    fn the_window_can_read_but_cannot_reach_a_control_or_an_unlisted_method() {
        let r = rig();
        assert_eq!(jobs(&r.app).len(), 2);
        for method in ["cancel", "pause", "authorizeLocal", "setupApply", "knowledgeRebuild", "watch", "exec", "repositoryDoctor"] {
            assert_eq!(r.app.engine_read(method, json!({})).unwrap_err().code, "method-not-allowed", "{method}");
        }
        assert_eq!(r.app.engine_read("status", json!("--execute")).unwrap_err().code, "params-invalid");
        assert_eq!(r.app.engine_read("inspect", json!({ "jobId": "../../x" })).unwrap_err().code, "params-invalid");
        assert_eq!(r.app.control_submit("exec", json!({})).unwrap_err().code, "method-not-allowed");
        assert_eq!(r.app.control_submit("status", json!({})).unwrap_err().code, "method-not-allowed");
    }

    #[test]
    fn a_control_needs_the_persons_confirmation_and_shows_the_engines_scope() {
        let r = rig();
        let job = jobs(&r.app)[0].clone();
        let id = job["jobId"].as_str().unwrap();
        // Declined: nothing changes.
        assert_eq!(r.app.control_submit("cancel", json!({ "jobId": id })).unwrap_err().code, "cancelled");
        assert_eq!(jobs(&r.app).iter().find(|j| j["jobId"] == id).unwrap()["state"], "awaiting_authorization");
        let (title, message) = r.script.asked.lock().unwrap().last().unwrap().clone();
        assert_eq!(title, "Cancel this job");
        assert!(message.contains("example/widgets") && message.contains(&format!("#{}", job["issue"])));
        // Confirmed: the engine's own outcome, and a second request is the engine's own refusal.
        r.script.answer.store(true, Ordering::SeqCst);
        let done = r.app.control_submit("cancel", json!({ "jobId": id })).unwrap();
        assert_eq!(done["result"]["outcome"], "applied");
        assert_eq!(r.app.control_submit("cancel", json!({ "jobId": id })).unwrap_err().code, "conflict");
    }

    #[test]
    fn an_authorization_is_bound_to_the_revision_the_person_was_shown() {
        let r = rig();
        r.script.answer.store(true, Ordering::SeqCst);
        let job = jobs(&r.app)[0].clone();
        let id = job["jobId"].as_str().unwrap();
        let stale = r.app.control_submit("authorizeLocal", json!({ "jobId": id, "expectDigest": "f".repeat(64) })).unwrap_err();
        assert_eq!(stale.code, "stale");
        assert!(r.script.asked.lock().unwrap().is_empty(), "a stale request is refused before anyone is asked");
        assert_eq!(r.app.control_submit("authorizeLocal", json!({ "jobId": id })).unwrap_err().code, "stale");
        // A forged signed envelope is the engine's refusal; the job stays unauthorized.
        let forged = r.app.control_submit(
            "authorizeSigned",
            json!({ "jobId": id, "envelope": { "authorization": {}, "keyId": "k", "signature": "AAAA" } }),
        );
        assert!(forged.is_err());
        assert_eq!(jobs(&r.app).iter().find(|j| j["jobId"] == id).unwrap()["authorized"], false);
    }

    #[test]
    fn a_config_save_is_validated_confirmed_revision_checked_and_names_what_it_widens() {
        let r = rig();
        let read = r.app.engine_read("configRead", json!({})).unwrap();
        let revision = read["revision"].as_str().unwrap().to_owned();
        let file = PathBuf::from(read["file"].as_str().unwrap());
        let mut draft: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        // Invalid by the engine's own schema: refused before anyone is asked.
        let mut invalid = draft.clone();
        invalid["shell"] = json!("sh -c id");
        assert_eq!(r.app.config_save(invalid, Some(revision.clone())).unwrap_err().code, "config-invalid");
        assert!(r.script.asked.lock().unwrap().is_empty());
        draft["repositories"]["widgets"]["agentPolicy"] = json!({ "mode": "enforce", "commands": ["bun run test"] });
        draft["limits"] = json!({ "maxAttempts": 2 });
        // Declined: the file is untouched.
        assert_eq!(r.app.config_save(draft.clone(), Some(revision.clone())).unwrap_err().code, "cancelled");
        assert_eq!(configfile::revision(&file).unwrap().as_deref(), Some(revision.as_str()));
        let message = r.script.asked.lock().unwrap().last().unwrap().1.clone();
        assert!(message.contains("This widens what may run") && message.contains("widgets: permits a command"), "{message}");
        // Edited elsewhere meanwhile: stale, nothing overwritten.
        let mut other: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        other["retention"] = json!({ "days": 9 });
        std::fs::write(&file, format!("{}\n", serde_json::to_string_pretty(&other).unwrap())).unwrap();
        r.script.answer.store(true, Ordering::SeqCst);
        assert_eq!(r.app.config_save(draft.clone(), Some(revision)).unwrap_err().code, "config-stale");
        assert!(std::fs::read_to_string(&file).unwrap().contains("\"days\": 9"));
        // Reloaded and saved: written, the other field kept, the file still private.
        let now = configfile::revision(&file).unwrap();
        draft["retention"] = json!({ "days": 9 });
        let saved = r.app.config_save(draft, now).unwrap();
        assert_eq!(saved["saved"], true);
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.contains("\"days\": 9") && text.contains("bun run test"));
        assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(r.app.engine_read("configRead", json!({})).unwrap()["revision"], saved["revision"]);
    }

    #[test]
    fn a_retry_says_where_it_resumes_and_whether_it_spends_a_launch() {
        let kept = retry_summary(&json!({ "step": "verify", "spendsLaunch": false, "attempts": 1, "maxAttempts": 3 }));
        assert!(kept.contains("resumes at: verify") && kept.contains("uses no launch") && kept.contains("1 of 3"), "{kept}");
        let launch = retry_summary(&json!({ "step": "launch", "spendsLaunch": true, "attempts": 2, "maxAttempts": 3 }));
        assert!(launch.contains("uses one launch") && launch.contains("2 of 3"), "{launch}");
        assert!(retry_summary(&json!({})).starts_with("The engine checks"));
    }

    #[test]
    fn widenings_are_named_and_narrowings_are_not() {
        let before = json!({ "enabled": false, "authorization": { "local": false, "revoked": ["a"] }, "repositories": { "w": { "agentPolicy": { "mode": "enforce", "commands": ["a", "b"], "secrets": { "pass": [{ "name": "K", "phases": ["verify"] }] } }, "cleanup": { "mode": "plan" } } }, "agents": { "clients": { "claude-code": {} } } });
        let after = json!({ "enabled": true, "authorization": { "local": true, "revoked": [] }, "isolation": { "deployment": "dedicated-user" }, "repositories": { "w": { "agentPolicy": { "mode": "inherit", "commands": ["a", "b", "c"], "secrets": { "pass": [{ "name": "K", "phases": ["verify", "agent"] }] } }, "cleanup": { "mode": "execute" } }, "n": {} }, "agents": { "clients": { "claude-code": { "acceptUnverifiedAuth": true } } } });
        let found = widenings(&before, &after);
        for needle in [
            "turns the dispatcher on",
            "local (unsigned)",
            "declares the deployment",
            "revocation list",
            "adds the repository n",
            "stops enforcing",
            "permits a command",
            "gives a secret",
            "without asking",
            "cannot be verified",
        ] {
            assert!(found.iter().any(|w| w.contains(needle)), "{needle}: {found:?}");
        }
        assert!(
            widenings(&after, &before).iter().all(|w| w.contains("declares") || w.contains("adds")),
            "{:?}",
            widenings(&after, &before)
        );
        assert!(widenings(&before, &before).is_empty());
    }

    #[test]
    fn a_secret_value_never_leaves_the_store_except_into_the_runtime() {
        let r = rig();
        *r.script.secret.lock().unwrap() = Some("s3cret-canary-value".into());
        let set = r.app.secret_set("widgets", "API_KEY").unwrap();
        assert_eq!(set["account"], "CFDS_WIDGETS__API_KEY");
        assert!(!set.to_string().contains("canary"));
        assert_eq!(r.app.secret_set("widgets", "bad name").unwrap_err().code, "secret-name-invalid");
        assert_eq!(r.script.prompts.load(Ordering::SeqCst), 1, "an invalid name never opens the prompt");
        let status = r.app.secret_status(vec!["CFDS_WIDGETS__API_KEY".into(), "CFDS_WIDGETS__ABSENT".into(), "GH_TOKEN".into()]).unwrap();
        assert_eq!(status, json!({ "CFDS_WIDGETS__API_KEY": true, "CFDS_WIDGETS__ABSENT": false }));
        // Bound in the configuration, the value appears in no read, state or export.
        let file = PathBuf::from(r.app.engine_read("configRead", json!({})).unwrap()["file"].as_str().unwrap());
        let mut config: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        config["repositories"]["widgets"]["agentPolicy"] = json!({ "secrets": { "acknowledge": "agent-reads-values", "source": "environment", "pass": [{ "name": "API_KEY", "from": "CFDS_WIDGETS__API_KEY", "required": true, "phases": ["verify"] }] } });
        std::fs::write(&file, serde_json::to_string_pretty(&config).unwrap()).unwrap();
        let export = r.root.join("export.json");
        *r.script.file.lock().unwrap() = Some(export.clone());
        r.app.export_diagnostics().unwrap();
        let exported = std::fs::read_to_string(&export).unwrap();
        assert!(exported.contains("CFDS_WIDGETS__API_KEY"), "names are diagnostics");
        assert!(!exported.contains("canary"));
        assert!(!exported.contains(r.root.to_str().unwrap()), "personal paths are shortened");
        assert_eq!(std::fs::metadata(&export).unwrap().permissions().mode() & 0o777, 0o600);
        for value in [
            r.app.bootstrap(),
            r.app.runtime_state(),
            r.app.engine_read("configRead", json!({})).unwrap(),
            r.app.engine_read("status", json!({})).unwrap(),
        ] {
            assert!(!value.to_string().contains("canary"));
        }
        assert_eq!(
            secrets::runtime_env(&config, r.app.store.as_ref()).unwrap(),
            vec![("CFDS_WIDGETS__API_KEY".to_owned(), "s3cret-canary-value".to_owned())]
        );
        assert_eq!(r.app.secret_delete("CFDS_WIDGETS__API_KEY").unwrap_err().code, "cancelled");
        r.script.answer.store(true, Ordering::SeqCst);
        r.app.secret_delete("CFDS_WIDGETS__API_KEY").unwrap();
        assert!(secrets::runtime_env(&config, r.app.store.as_ref()).unwrap().is_empty());
    }

    #[test]
    fn redaction_drops_free_text_values_and_personal_paths() {
        let value = json!({ "intervention": { "text": "the agent asks: token abc", "kind": "question" }, "outputTail": "log", "path": "/data/person/work", "nested": [{ "detail": { "x": 1 }, "note": "key=hunter2hunter2" }] });
        let out = redact(&value, "/data/person", &["hunter2hunter2".into()]);
        assert_eq!(out, json!({ "intervention": { "kind": "question" }, "path": "~/work", "nested": [{ "note": "key=[redacted]" }] }));
    }

    #[test]
    fn notifications_are_opt_in_redacted_and_sent_once() {
        let r = rig();
        let job = jobs(&r.app)[0].clone();
        let id = job["jobId"].as_str().unwrap();
        assert_eq!(r.app.notify_attention(id, "approval").unwrap()["reason"], "category-off");
        r.app.prefs_save(Prefs { notify_approval: true, ..Prefs::default() }).unwrap();
        assert_eq!(r.app.notify_attention(id, "approval").unwrap()["notified"], true);
        assert_eq!(r.app.notify_attention(id, "approval").unwrap()["reason"], "duplicate");
        assert_eq!(r.app.notify_attention(id, "question").unwrap()["reason"], "category-off");
        assert_eq!(r.app.notify_attention(&format!("job-{}", "0".repeat(32)), "approval").unwrap()["reason"], "unknown-job");
        let sent = r.script.notified.lock().unwrap().clone();
        assert_eq!(sent, vec![format!("example/widgets #{} needs your approval", job["issue"])]);
        // The notification leads to that job, once.
        assert_eq!(r.app.bootstrap()["focusJob"], id);
        assert!(r.app.bootstrap()["focusJob"].is_null());
    }

    #[test]
    fn links_are_built_here_from_checked_parts() {
        let r = rig();
        r.app.open_link("issue", "example/widgets", 42).unwrap();
        r.app.open_link("pull", "example/widgets", 57).unwrap();
        for (kind, repository, number) in [
            ("issue", "example/widgets/../../evil", 1),
            ("issue", "evil.example/x?y", 1),
            ("url", "https://evil.example", 1),
            ("issue", "example/widgets", 0),
            ("file", "/etc/passwd", 1),
        ] {
            assert_eq!(r.app.open_link(kind, repository, number).unwrap_err().code, "link-invalid");
        }
        assert_eq!(
            *r.script.opened.lock().unwrap(),
            vec!["https://github.com/example/widgets/issues/42", "https://github.com/example/widgets/pull/57"]
        );
        assert_eq!(github_remote(concat!("git", "@", "github.com:example/widgets.git")).as_deref(), Some("example/widgets"));
        assert_eq!(github_remote("https://github.com/example/widgets").as_deref(), Some("example/widgets"));
        assert!(github_remote("https://gitlab.example/a/b.git").is_none());
        assert!(github_remote("https://github.com/a/b/c").is_none());
    }

    #[test]
    fn preferences_are_checked_and_default_to_no_notifications() {
        let r = rig();
        let defaults = r.app.prefs();
        assert!(!defaults.notify_approval && !defaults.notify_finished);
        assert_eq!(defaults.close_behavior, "ask");
        assert_eq!(
            r.app.prefs_save(Prefs { close_behavior: "delete-everything".into(), ..Prefs::default() }).unwrap_err().code,
            "prefs-invalid"
        );
        assert_eq!(r.app.prefs_save(Prefs { extra_path: vec!["relative".into()], ..Prefs::default() }).unwrap_err().code, "prefs-invalid");
        r.app.prefs_save(Prefs { close_behavior: "tray".into(), extra_path: vec!["/opt/tools/bin".into()], ..Prefs::default() }).unwrap();
        assert_eq!(r.app.prefs().close_behavior, "tray");
    }

    #[test]
    fn a_readiness_check_the_engine_refuses_blocks_the_start_with_its_reason() {
        let r = rig();
        std::fs::remove_dir_all(r.root.join("widgets/.git")).unwrap();
        let refused = r.app.runtime_start().unwrap_err();
        assert_eq!(refused.code, "doctor-failed");
        let check = &refused.detail["checks"][0];
        assert_eq!(check["id"], "doctor");
        assert!(check["detail"].as_str().unwrap().contains("not inside a Git repository"), "{check}");
        assert!(!r.app.supervisor.is_active());
    }

    #[test]
    fn the_runtime_does_not_start_while_the_readiness_check_fails_or_another_runtime_is_alive() {
        let r = rig();
        r.script.answer.store(true, Ordering::SeqCst);
        // The fixture has no signed-in agent: the engine's doctor fails, so nothing starts.
        let refused = r.app.runtime_start().unwrap_err();
        assert_eq!(refused.code, "doctor-failed");
        assert!(refused.detail["checks"].as_array().unwrap().iter().any(|c| c["id"].as_str().unwrap().starts_with("agent:")));
        assert!(!r.app.supervisor.is_active());
        assert_eq!(r.app.runtime_state()["state"], "stopped");
        // A dispatcher started elsewhere is running on this state: observed, never replaced.
        let state = PathBuf::from(r.app.engine_read("configRead", json!({})).unwrap()["stateDirectory"].as_str().unwrap());
        std::fs::write(state.join("heartbeat.json"), format!("{{\"at\":\"{}\"}}\n", now_iso())).unwrap();
        assert_eq!(r.app.runtime_state()["state"], "external");
        assert_eq!(r.app.runtime_start().unwrap_err().code, "runtime-external");
        assert_eq!(r.app.runtime_stop("drain").unwrap_err().code, "runtime-not-running");
        // Pause and resume are the engine's shared flag and work on an external runtime too.
        assert_eq!(r.app.runtime_pause(true).unwrap()["paused"], true);
        assert_eq!(r.app.runtime_pause(false).unwrap()["paused"], false);
    }

    #[test]
    fn the_real_runtime_child_starts_once_drains_and_leaves_no_duplicate() {
        let r = rig();
        // Paused: the real loop runs without taking work, so no tracker is read.
        r.app.runtime_pause(true).unwrap();
        let config = r.app.engine_read("configRead", json!({})).unwrap();
        let start = |attended: bool| {
            let lock = ProfileLock::acquire(&r.app.profile_lock)?;
            r.app.supervisor.start(&r.app.info.launcher, lock, attended, &[], config["stateDirectory"].as_str().unwrap(), &now_iso())
        };
        start(true).unwrap();
        let end = std::time::Instant::now() + Duration::from_secs(20);
        while r.app.runtime_state()["state"] != "paused" && std::time::Instant::now() < end {
            std::thread::sleep(Duration::from_millis(100));
        }
        let state = r.app.runtime_state();
        assert_eq!(state["state"], "paused");
        assert_eq!(state["heartbeat"]["stale"], false, "the engine's own heartbeat");
        // Double launch: refused by the profile lock, and by the supervisor.
        assert_eq!(start(true).unwrap_err().code, "runtime-owned-elsewhere");
        assert_eq!(r.app.runtime_start().unwrap_err().code, "runtime-already-running");
        r.app.runtime_stop("drain").unwrap();
        assert!(r.app.supervisor.wait_stopped(Duration::from_secs(20)));
        match r.app.supervisor.view().phase {
            crate::supervisor::Phase::Exited { ok, mode, .. } => {
                assert!(ok);
                assert_eq!(mode.as_deref(), Some("attended"));
            }
            other => panic!("unexpected {other:?}"),
        }
        // Without the person's consent the engine itself refuses an undeclared deployment.
        start(false).unwrap();
        assert!(r.app.supervisor.wait_stopped(Duration::from_secs(20)));
        match r.app.supervisor.view().phase {
            crate::supervisor::Phase::Exited { ok, error, .. } => {
                assert!(!ok);
                assert_eq!(error.unwrap()["detail"]["reason"], "isolation-unsupported");
            }
            other => panic!("unexpected {other:?}"),
        }
    }
    fn go_repository(root: &Path) -> PathBuf {
        let repo = root.join("api");
        std::fs::create_dir_all(&repo).unwrap();
        std::fs::write(repo.join("go.mod"), "module example.com/api\n\ngo 1.22\n").unwrap();
        std::fs::write(repo.join("main.go"), "package main\n\nfunc main() {}\n").unwrap();
        let git = |args: &[&str]| {
            let ok = Command::new("git")
                .args(["-c", "user.name=Test", "-c", "user.email=test@example.invalid"])
                .args(args)
                .current_dir(&repo)
                .env("GIT_CONFIG_GLOBAL", "/dev/null")
                .output()
                .unwrap()
                .status
                .success();
            assert!(ok, "git {args:?}");
        };
        git(&["init", "-q", "-b", "main", "."]);
        git(&["add", "."]);
        git(&["commit", "-q", "-m", "init"]);
        git(&["remote", "add", "origin", "https://github.com/example/api.git"]);
        repo
    }

    #[test]
    fn repository_setup_is_previewed_bound_confirmed_and_applied_once() {
        let r = rig();
        let repo = go_repository(&r.root);
        // The window holds a handle from the native picker, never a path.
        *r.script.folder.lock().unwrap() = Some(repo.clone());
        let picked = r.app.repository_pick().unwrap();
        let handle = picked["handle"].as_str().unwrap().to_owned();
        assert_eq!(picked["repository"], "example/api");
        assert_eq!(r.app.repository_read("/etc", "repositoryDoctor", json!({})).unwrap_err().code, "repository-unknown");
        assert_eq!(r.app.repository_read(&handle, "setupApply", json!({})).unwrap_err().code, "method-not-allowed");
        *r.script.folder.lock().unwrap() = Some(r.root.clone());
        assert_eq!(r.app.repository_pick().unwrap_err().code, "checkout-invalid", "not a repository");

        let doctor = r.app.repository_read(&handle, "repositoryDoctor", json!({ "offline": true })).unwrap();
        assert_eq!(doctor["onboarding"]["state"], "uninitialized");
        let listing = || {
            let mut names: Vec<String> =
                std::fs::read_dir(&repo).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
            names.sort();
            names
        };
        let before = listing();
        let choices = json!({ "policies": true, "tdd": "off", "offline": true });
        let first = r.app.repository_preview(&handle, "setup", choices.clone()).unwrap();
        assert!(first["files"].as_array().unwrap().iter().any(|f| f == "comforge.config.json"));
        assert_eq!(listing(), before, "a preview writes nothing");
        let plan = |v: &Value| (v["plan"]["planId"].as_str().unwrap().to_owned(), v["plan"]["digest"].as_str().unwrap().to_owned());

        // Declined: nothing written, and the plan is spent.
        let (id, digest) = plan(&first);
        assert_eq!(r.app.repository_apply(&id, &digest).unwrap_err().code, "cancelled");
        assert_eq!(listing(), before);
        assert_eq!(r.app.repository_apply(&id, &digest).unwrap_err().code, "plan-unknown");

        // An edit after the preview: the reviewed plan no longer describes what would be written.
        r.script.answer.store(true, Ordering::SeqCst);
        let second = r.app.repository_preview(&handle, "setup", choices.clone()).unwrap();
        std::fs::write(repo.join("comforge.hygiene.json"), "{\"mine\": true}\n").unwrap();
        let (id, digest) = plan(&second);
        assert_eq!(r.app.repository_apply(&id, &digest).unwrap_err().code, "plan-stale");
        assert_eq!(std::fs::read_to_string(repo.join("comforge.hygiene.json")).unwrap(), "{\"mine\": true}\n");
        assert!(!repo.join("comforge.config.json").exists());

        // Reviewed again and confirmed: written; the person's own policy file is kept as it is.
        let third = r.app.repository_preview(&handle, "setup", choices.clone()).unwrap();
        let (id, digest) = plan(&third);
        let applied = r.app.repository_apply(&id, &digest).unwrap();
        assert_eq!(applied["applied"]["written"], true);
        assert!(repo.join("comforge.config.json").exists());
        assert_eq!(std::fs::read_to_string(repo.join("comforge.hygiene.json")).unwrap(), "{\"mine\": true}\n");
        assert!(!repo.join("package.json").exists(), "a Go repository stays a Go repository");
        let asked = r.script.asked.lock().unwrap().last().unwrap().1.clone();
        assert!(asked.contains("comforge.config.json") && asked.contains("Nothing is committed or pushed"));
        // Written locally is a plan, not readiness.
        let doctor = r.app.repository_read(&handle, "repositoryDoctor", json!({ "offline": true })).unwrap();
        assert_eq!(doctor["onboarding"]["state"], "local-plan");
        assert_eq!(r.app.repository_preview(&handle, "delete", json!({})).unwrap_err().code, "method-not-allowed");
        assert_eq!(r.app.repository_preview(&handle, "setup", json!({ "force": true })).unwrap_err().code, "params-invalid");
    }
}
