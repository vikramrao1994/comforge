//! The application's operations, free of any window toolkit: every native command is one
//! function here, taking the shared state and returning data or a typed refusal. Anything that
//! changes a job, a file or the runtime asks the person in a native dialog first; the text of
//! that dialog is built here from what the engine reports, never from what the window sent.
use crate::configfile;
use crate::engine::{EngineClient, Launcher, READ_METHODS};
use crate::error::{AppError, Result};
use crate::plans::{canonical_checkout, check_unchanged, checked_file, proposed_files, Workspace, MAX_PICKED_FILES};
use crate::profile::ProfileLock;
use crate::secrets::{self, SecretStore};
use crate::supervisor::{project, Supervisor};
use crate::update::Updates;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const READ_TIMEOUT: Duration = Duration::from_secs(45);
pub const NETWORK_TIMEOUT: Duration = Duration::from_secs(120);
pub const CONTROL_TIMEOUT: Duration = Duration::from_secs(180);

/// The native side of every decision: confirmation, folder and file choice.
pub trait Prompts: Send + Sync {
    fn confirm(&self, title: &str, message: &str, action: &str) -> bool;
    fn pick_folder(&self) -> Option<PathBuf>;
    /// The native open dialog, several files at once. Nothing is read here.
    fn pick_files(&self) -> Option<Vec<PathBuf>>;
    fn save_file(&self, suggested: &str) -> Option<PathBuf>;
    fn secret(&self, repository: &str, name: &str) -> Result<Option<String>>;
    fn notify(&self, title: &str, body: &str);
    fn open_url(&self, url: &str) -> Result<()>;
    /// Whether the window is the focused one now (an operating-system fact, not the window's word).
    fn window_focused(&self) -> bool;
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct Prefs {
    /// Per category. Action-required categories are on by default; the rest are opt-in.
    pub notify_approval: bool,
    pub notify_question: bool,
    pub notify_blocked: bool,
    pub notify_finished: bool,
    /// A draft pull request is ready for review.
    pub notify_delivered: bool,
    /// An application update is offered.
    pub notify_update: bool,
    /// The dispatcher this application started stopped without being asked to.
    pub notify_runtime: bool,
    /// Name the repository and issue in a notification. Off: "A job needs your approval", which
    /// says nothing on a locked screen about what the work is.
    pub notify_detail: bool,
    /// Also notify while the window is focused (off: the window itself shows it).
    pub notify_when_focused: bool,
    /// What closing the window does while the runtime runs: ask, keep it in the tray, or drain and quit.
    pub close_behavior: String,
    /// Extra directories searched for git, gh and the agent clients.
    pub extra_path: Vec<String>,
    /// Ask the update feed shortly after the start and at a long interval while running.
    pub update_check: bool,
    /// Opt-in: download an offered update without asking, and install it when the application
    /// quits. Off, every download and installation is asked for.
    pub update_install: bool,
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            notify_approval: true,
            notify_question: true,
            notify_blocked: true,
            notify_finished: false,
            notify_delivered: false,
            notify_update: false,
            notify_runtime: true,
            notify_detail: false,
            notify_when_focused: false,
            close_behavior: "ask".into(),
            extra_path: vec![],
            update_check: true,
            update_install: false,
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

/// The GitHub CLI's browser sign-in: its one-time code and, once known, its outcome.
pub struct SignIn {
    pub code: String,
    pub done: std::sync::mpsc::Receiver<bool>,
    pub outcome: Option<bool>,
}

pub struct App {
    /// The authority lane: every control, plan, apply and the queue's own reads, in order.
    pub engine: EngineClient,
    /// The read lane (#201, R2): a second engine process for reads that write nothing
    /// (`engine::READ_LANE`), started when first needed, so they never hold the authority lane.
    pub reads: EngineClient,
    /// The audit process (issue #216), started when an audit is first planned.
    pub audits: EngineClient,
    /// Plans made in this session and the audit running now (audits.rs).
    pub audit: audits::Audits,
    pub info: EngineInfo,
    pub supervisor: Supervisor,
    /// Says when the dispatcher's record changed (issue #211).
    pub changes: crate::changes::Changes,
    pub workspace: Workspace,
    pub store: Box<dyn SecretStore>,
    pub prompts: Box<dyn Prompts>,
    pub profile_lock: PathBuf,
    pub prefs_file: PathBuf,
    pub notified: Mutex<HashSet<String>>,
    pub focus_job: Mutex<Option<String>>,
    pub signing: String,
    /// A GitHub sign-in started from the window, while it runs and once it ended.
    pub sign_in: Mutex<Option<SignIn>>,
    pub updates: Updates,
    /// Fetched artifacts (issue #208): private files, bounded, removed when released or at the end.
    pub files: crate::artifactfiles::ArtifactFiles,
    /// Held while credentials are written: imports, entries and removals never interleave.
    pub credentials: Mutex<()>,
    /// The sanitized record the last run left when it stopped on a panic (crashlog.rs), if any.
    pub last_crash: Option<Value>,
    /// What happened to the window itself (issue #214), for the diagnostics export.
    pub window: crate::window::Log,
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

impl App {
    pub fn prefs(&self) -> Prefs {
        std::fs::read_to_string(&self.prefs_file)
            .ok()
            .and_then(|t| serde_json::from_str::<Prefs>(&t).ok())
            .and_then(|p| p.checked().ok())
            .unwrap_or_default()
    }

    /// The engine process that answers `method` (`engine::lane`).
    pub fn client(&self, method: &str) -> &EngineClient {
        match crate::engine::lane(method) {
            crate::engine::Lane::Reads => &self.reads,
            crate::engine::Lane::Authority => &self.engine,
            crate::engine::Lane::Audits => &self.audits,
        }
    }

    /// Ends every engine process (before the bundle is replaced, and when the application quits).
    pub fn engines_shutdown(&self) {
        self.engine.shutdown();
        self.reads.shutdown();
        self.audits.shutdown();
        self.files.clear();
    }

    fn ready(&self) -> Result<()> {
        // The bundle is being replaced, or was: nothing starts an engine from it in this process.
        if matches!(self.updates.status(), crate::update::Status::Installing | crate::update::Status::Installed) {
            return Err(AppError::new("update-installed", "the application was updated; restart it to continue"));
        }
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
            "focusJob": self.focus_job(),
            "lastCrash": self.last_crash,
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
        let timeout = if matches!(method, "doctor" | "readiness" | "reconcilePlan" | "scanPreview" | "estimate" | "handoff") {
            NETWORK_TIMEOUT
        } else {
            READ_TIMEOUT
        };
        self.ready()?;
        Ok(self.client(method).call(method, params, timeout)?.result)
    }
}

pub mod audits;
mod config;
mod connections;
mod controls;
mod diagnostics;
pub mod environment;
mod repositories;
mod runtime;
mod updates;

#[cfg(test)]
use {config::widenings, connections::clean_title, controls::retry_summary, diagnostics::redact};

#[cfg(test)]
mod candidate;
#[cfg(test)]
pub use candidate::pin as candidate_pin;
#[cfg(test)]
mod tests;
