//! Application updates: what is known, what may happen next, and when it is safe. Free of any
//! window toolkit and of the network. Fetching the feed, verifying a package's signature against
//! the key built into this application and replacing the bundle are the updater plugin's, behind
//! `UpdateSource` (main.rs); this module decides the order, and refuses everything else.
//!
//! The rules it keeps:
//! - One operation at a time. A second check or a repeated click returns the state as it is.
//! - Only a newer version is an update. An equal, older or unreadable version is refused here as
//!   well as by the plugin.
//! - A package is installed only after the source verified it, and never while the dispatcher this
//!   application started is running: replacing the bundle under a running engine would mix two
//!   versions. The package waits; nothing is interrupted.
//! - Nothing is installed without the person asking for it, or having opted in to installation
//!   when the application quits.
//! - A failure leaves the installed application as it was and says what to do. There is no
//!   unsigned or older fallback.
use crate::error::AppError;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// How long after it started the application first checks, and how often while it runs.
pub const FIRST_CHECK: Duration = Duration::from_secs(45);
pub const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 3600);
const NOTES_LIMIT: usize = 4000;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Offer {
    pub version: String,
    /// Release notes from the feed. Text another party wrote: shown as text, never interpreted.
    pub notes: Option<String>,
    pub published: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct UpdateError {
    pub code: String,
    pub message: String,
}

impl UpdateError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self { code: code.into(), message: message.into() }
    }
}

/// What fetches, verifies and installs. One implementation talks to the updater plugin; the tests
/// use a scripted one.
pub trait UpdateSource: Send + Sync {
    /// Asks the feed. `Ok(None)`: it offers nothing for this platform that the plugin calls newer.
    fn check(&self) -> Result<Option<Offer>, UpdateError>;
    /// Downloads the offered package and verifies its signature. The verified bytes stay inside.
    fn download(&self, progress: &dyn Fn(u64, Option<u64>)) -> Result<(), UpdateError>;
    /// Replaces the installed application with the downloaded, verified package.
    fn install(&self) -> Result<(), UpdateError>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Status {
    /// This build cannot update itself; `reason` says why and what to do instead.
    Unavailable,
    /// Nothing asked yet.
    Idle,
    Checking,
    /// The feed offers nothing newer.
    Current,
    Available,
    Downloading,
    /// Downloaded and verified; waiting to be installed.
    Downloaded,
    Installing,
    /// Installed; the running process is still the previous version until it restarts.
    Installed,
    Failed,
}

#[derive(Debug, Clone)]
struct Inner {
    status: Status,
    offer: Option<Offer>,
    progress: Option<(u64, Option<u64>)>,
    problem: Option<UpdateError>,
    checked_at: Option<String>,
    last_check: Option<Instant>,
    /// A sentence about the last start: an update that was applied, or one that was not.
    notice: Option<String>,
}

pub struct Updates {
    current: String,
    reason: Option<String>,
    source: Option<Box<dyn UpdateSource>>,
    inner: Mutex<Inner>,
    started: Instant,
    /// Where an installation leaves its mark, so the next start can say whether it took.
    marker: Option<PathBuf>,
}

/// `major.minor.patch`, numbers only. A pre-release or anything else is not a version this
/// application updates to.
fn parse(version: &str) -> Option<(u64, u64, u64)> {
    let mut parts = version.split('.');
    let mut next = || parts.next().filter(|p| !p.is_empty() && p.len() <= 9 && p.bytes().all(|b| b.is_ascii_digit()))?.parse::<u64>().ok();
    let triple = (next()?, next()?, next()?);
    parts.next().is_none().then_some(triple)
}

pub fn newer(current: &str, offered: &str) -> bool {
    matches!((parse(current), parse(offered)), (Some(c), Some(o)) if o > c)
}

/// Notes as plain, bounded text: control characters other than a newline are dropped.
fn clean(notes: Option<String>) -> Option<String> {
    let text: String = notes?.chars().filter(|c| *c == '\n' || !c.is_control()).take(NOTES_LIMIT).collect();
    let text = text.trim().to_owned();
    (!text.is_empty()).then_some(text)
}

#[derive(Debug, Serialize, Deserialize)]
struct Marker {
    from: String,
    to: String,
}

impl Updates {
    /// An application that cannot update itself, with the reason and the way to update instead.
    pub fn unavailable(current: &str, reason: &str) -> Self {
        Self::build(current, None, Some(reason.to_owned()), None)
    }

    pub fn new(current: &str, source: Box<dyn UpdateSource>, marker: Option<PathBuf>) -> Self {
        Self::build(current, Some(source), None, marker)
    }

    fn build(current: &str, source: Option<Box<dyn UpdateSource>>, reason: Option<String>, marker: Option<PathBuf>) -> Self {
        let notice = marker.as_deref().and_then(|file| reconcile(file, current));
        let status = if source.is_some() { Status::Idle } else { Status::Unavailable };
        Self {
            current: current.to_owned(),
            reason,
            source,
            inner: Mutex::new(Inner { status, offer: None, progress: None, problem: None, checked_at: None, last_check: None, notice }),
            started: Instant::now(),
            marker,
        }
    }

    pub fn status(&self) -> Status {
        self.inner.lock().unwrap().status
    }

    /// What the window shows. `active`: the dispatcher this application started is running.
    pub fn view(&self, active: bool, automatic: (bool, bool)) -> Value {
        let inner = self.inner.lock().unwrap();
        let waiting = matches!(inner.status, Status::Downloaded) && active;
        json!({
            "status": inner.status,
            "current": self.current,
            "reason": self.reason,
            "available": inner.offer,
            "progress": inner.progress.map(|(received, total)| json!({ "received": received, "total": total })),
            "problem": inner.problem,
            "checkedAt": inner.checked_at,
            "notice": inner.notice,
            // Why a downloaded update is not being installed, when that is the case.
            "waiting": waiting.then_some("The dispatcher is listening. Stop it, or wait until it has stopped; the update is installed after that."),
            "automatic": { "check": automatic.0, "install": automatic.1 },
        })
    }

    fn busy(status: Status) -> bool {
        matches!(status, Status::Checking | Status::Downloading | Status::Installing)
    }

    fn fail(&self, error: UpdateError) {
        let mut inner = self.inner.lock().unwrap();
        inner.status = Status::Failed;
        inner.progress = None;
        inner.problem = Some(error);
    }

    /// Asks the feed once. While another operation runs, or after an installation, it changes
    /// nothing. A downloaded package is kept unless the feed now offers a different version.
    pub fn check(&self, now: &str) {
        let Some(source) = &self.source else { return };
        {
            let mut inner = self.inner.lock().unwrap();
            if Self::busy(inner.status) || inner.status == Status::Installed {
                return;
            }
            inner.status = Status::Checking;
            inner.problem = None;
            inner.last_check = Some(Instant::now());
        }
        let result = source.check();
        let mut inner = self.inner.lock().unwrap();
        inner.checked_at = Some(now.to_owned());
        match result {
            Ok(None) => {
                inner.status = Status::Current;
                inner.offer = None;
            }
            Ok(Some(offer)) if !newer(&self.current, &offer.version) => {
                // The feed named a version that is not newer than this one: never a downgrade.
                inner.status = Status::Failed;
                inner.offer = None;
                inner.problem = Some(UpdateError::new(
                    "update-version",
                    format!(
                        "The update feed offered version {}, which is not newer than {}. Nothing was downloaded.",
                        offer.version.chars().take(40).collect::<String>(),
                        self.current
                    ),
                ));
            }
            Ok(Some(offer)) => {
                inner.status = Status::Available;
                inner.offer = Some(Offer { notes: clean(offer.notes), ..offer });
            }
            Err(error) => {
                inner.status = Status::Failed;
                inner.problem = Some(error);
            }
        }
    }

    /// Downloads and verifies the offered package. Blocking; the caller runs it off the window's
    /// thread. `false`: there was nothing to download, or another operation is running.
    pub fn download(&self) -> bool {
        let Some(source) = &self.source else { return false };
        {
            let mut inner = self.inner.lock().unwrap();
            if inner.status != Status::Available {
                return false;
            }
            inner.status = Status::Downloading;
            inner.progress = Some((0, None));
            inner.problem = None;
        }
        let result = source.download(&|received, total| {
            self.inner.lock().unwrap().progress = Some((received, total));
        });
        match result {
            Ok(()) => {
                let mut inner = self.inner.lock().unwrap();
                inner.status = Status::Downloaded;
                inner.progress = None;
            }
            Err(error) => self.fail(error),
        }
        true
    }

    /// Claims the downloaded package for installation, or says why not. The caller stops what
    /// reads the bundle and then calls `install`.
    pub fn begin_install(&self, active: bool) -> Result<Offer, AppError> {
        let mut inner = self.inner.lock().unwrap();
        if inner.status != Status::Downloaded {
            return Err(AppError::new("update-not-ready", "there is no downloaded update to install"));
        }
        if active {
            return Err(AppError::new(
                "update-deferred",
                "stop the dispatcher first, or wait until it has stopped: an update is never installed while it is listening or a job is running",
            ));
        }
        let offer = inner.offer.clone().ok_or_else(|| AppError::new("update-not-ready", "there is no downloaded update to install"))?;
        inner.status = Status::Installing;
        Ok(offer)
    }

    /// Gives a claimed package back: the person declined, or the installation may not start.
    pub fn cancel_install(&self) {
        let mut inner = self.inner.lock().unwrap();
        if inner.status == Status::Installing {
            inner.status = Status::Downloaded;
        }
    }

    /// Replaces the application. Only after `begin_install`.
    pub fn install(&self) -> Result<(), UpdateError> {
        let Some(source) = &self.source else { return Err(UpdateError::new("update-unavailable", "this build cannot update itself")) };
        let offered = {
            let inner = self.inner.lock().unwrap();
            if inner.status != Status::Installing {
                return Err(UpdateError::new("update-not-ready", "there is no update being installed"));
            }
            inner.offer.as_ref().map(|o| o.version.clone()).unwrap_or_default()
        };
        if let Some(file) = &self.marker {
            let mark = Marker { from: self.current.clone(), to: offered };
            let _ = std::fs::write(file, serde_json::to_string(&mark).expect("a marker serializes"));
        }
        match source.install() {
            Ok(()) => {
                self.inner.lock().unwrap().status = Status::Installed;
                Ok(())
            }
            Err(error) => {
                if let Some(file) = &self.marker {
                    let _ = std::fs::remove_file(file);
                }
                self.fail(error.clone());
                Err(error)
            }
        }
    }

    /// The bounded automatic check: once shortly after the start, then at an interval, and only
    /// when the person left automatic checks on. Returns whether a check is due now.
    pub fn due(&self, automatic: bool) -> bool {
        if !automatic || self.source.is_none() {
            return false;
        }
        let inner = self.inner.lock().unwrap();
        if Self::busy(inner.status) || matches!(inner.status, Status::Installed | Status::Downloaded) {
            return false;
        }
        match inner.last_check {
            None => self.started.elapsed() >= FIRST_CHECK,
            Some(at) => at.elapsed() >= CHECK_INTERVAL,
        }
    }
}

/// What the last start left: an update that took, or one that did not.
fn reconcile(file: &Path, current: &str) -> Option<String> {
    let text = std::fs::read_to_string(file).ok()?;
    let _ = std::fs::remove_file(file);
    let mark: Marker = serde_json::from_str(&text).ok()?;
    if mark.to == current {
        Some(format!("Updated from {} to {}.", mark.from, mark.to))
    } else if mark.from == current {
        Some(format!(
            "The update to {} was not applied: this is still {}. Check again, or install the newer version from the release page.",
            mark.to, mark.from
        ))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[derive(Default)]
    struct Script {
        offer: Mutex<Option<Result<Option<Offer>, UpdateError>>>,
        download: Mutex<Option<UpdateError>>,
        install: Mutex<Option<UpdateError>>,
        checks: AtomicUsize,
        downloads: AtomicUsize,
        installs: AtomicUsize,
        /// Held by a test to keep a check in flight.
        gate: Mutex<()>,
    }
    struct Scripted(Arc<Script>);
    impl UpdateSource for Scripted {
        fn check(&self) -> Result<Option<Offer>, UpdateError> {
            self.0.checks.fetch_add(1, Ordering::SeqCst);
            let _held = self.0.gate.lock().unwrap();
            self.0.offer.lock().unwrap().clone().unwrap_or(Ok(None))
        }
        fn download(&self, progress: &dyn Fn(u64, Option<u64>)) -> Result<(), UpdateError> {
            self.0.downloads.fetch_add(1, Ordering::SeqCst);
            progress(512, Some(1024));
            match self.0.download.lock().unwrap().clone() {
                Some(e) => Err(e),
                None => Ok(()),
            }
        }
        fn install(&self) -> Result<(), UpdateError> {
            self.0.installs.fetch_add(1, Ordering::SeqCst);
            match self.0.install.lock().unwrap().clone() {
                Some(e) => Err(e),
                None => Ok(()),
            }
        }
    }
    fn offer(version: &str) -> Offer {
        Offer { version: version.into(), notes: Some("Fixes the disk image.".into()), published: Some("2026-12-20T10:00:00Z".into()) }
    }
    fn rig(offered: Option<&str>) -> (Updates, Arc<Script>) {
        let script = Arc::new(Script::default());
        *script.offer.lock().unwrap() = Some(Ok(offered.map(offer)));
        (Updates::new("0.1.1", Box::new(Scripted(script.clone())), None), script)
    }
    const NOW: &str = "2026-12-20T12:00:00Z";

    #[test]
    fn only_a_newer_plain_version_is_an_update() {
        for (current, offered, expected) in [
            ("0.1.1", "0.1.2", true),
            ("0.1.1", "0.2.0", true),
            ("0.9.9", "1.0.0", true),
            ("0.1.1", "0.1.1", false),
            ("0.1.1", "0.1.0", false),
            ("0.1.10", "0.1.9", false),
            ("0.1.1", "0.1.2-beta.1", false),
            ("0.1.1", "v0.1.2", false),
            ("0.1.1", "0.1", false),
            ("0.1.1", "0.1.2.3", false),
            ("0.1.1", "", false),
            ("0.1.1", "9999999999.0.0", false),
        ] {
            assert_eq!(newer(current, offered), expected, "{current} -> {offered}");
        }
    }

    #[test]
    fn nothing_newer_is_current_and_an_offer_is_available_with_plain_notes() {
        let (updates, _) = rig(None);
        updates.check(NOW);
        assert_eq!(updates.status(), Status::Current);
        let (updates, script) = rig(Some("0.1.2"));
        *script.offer.lock().unwrap() =
            Some(Ok(Some(Offer { notes: Some(format!("line one\nline\u{7} two\u{1b}[31m{}", "x".repeat(9000))), ..offer("0.1.2") })));
        updates.check(NOW);
        let view = updates.view(false, (true, false));
        assert_eq!(view["status"], "available");
        assert_eq!(view["current"], "0.1.1");
        assert_eq!(view["available"]["version"], "0.1.2");
        assert_eq!(view["checkedAt"], NOW);
        let notes = view["available"]["notes"].as_str().unwrap();
        assert!(notes.starts_with("line one\nline two[31m"));
        assert_eq!(notes.chars().count(), NOTES_LIMIT);
    }

    #[test]
    fn a_feed_that_offers_an_older_or_equal_version_is_refused_and_nothing_is_downloaded() {
        for offered in ["0.1.1", "0.1.0", "0.0.9", "0.1.2-rc.1", "latest"] {
            let (updates, script) = rig(Some(offered));
            updates.check(NOW);
            let view = updates.view(false, (true, false));
            assert_eq!(view["status"], "failed", "{offered}");
            assert_eq!(view["problem"]["code"], "update-version");
            assert!(view["available"].is_null());
            assert!(!updates.download());
            assert_eq!(script.downloads.load(Ordering::SeqCst), 0);
        }
    }

    #[test]
    fn an_unreachable_or_malformed_feed_fails_without_blocking_and_a_later_check_recovers() {
        let (updates, script) = rig(Some("0.1.2"));
        *script.offer.lock().unwrap() = Some(Err(UpdateError::new("update-offline", "The update feed could not be reached.")));
        updates.check(NOW);
        assert_eq!(updates.view(false, (true, false))["problem"]["code"], "update-offline");
        *script.offer.lock().unwrap() = Some(Ok(Some(offer("0.1.2"))));
        updates.check(NOW);
        let view = updates.view(false, (true, false));
        assert_eq!(view["status"], "available");
        assert!(view["problem"].is_null());
    }

    #[test]
    fn a_second_check_while_one_runs_does_not_ask_again() {
        let (updates, script) = rig(Some("0.1.2"));
        let updates = Arc::new(updates);
        let held = script.gate.lock().unwrap();
        let first = {
            let updates = updates.clone();
            std::thread::spawn(move || updates.check(NOW))
        };
        while updates.status() != Status::Checking {
            std::thread::yield_now();
        }
        // Repeated clicks and the automatic check, all while the first is in flight.
        updates.check(NOW);
        updates.check(NOW);
        assert!(!updates.due(true));
        assert!(!updates.download());
        drop(held);
        first.join().unwrap();
        assert_eq!(script.checks.load(Ordering::SeqCst), 1);
        assert_eq!(updates.status(), Status::Available);
    }

    #[test]
    fn a_package_whose_signature_does_not_verify_is_never_installed() {
        let (updates, script) = rig(Some("0.1.2"));
        *script.download.lock().unwrap() =
            Some(UpdateError::new("update-signature", "The download was refused: its signature did not verify."));
        updates.check(NOW);
        assert!(updates.download());
        let view = updates.view(false, (true, true));
        assert_eq!(view["status"], "failed");
        assert_eq!(view["problem"]["code"], "update-signature");
        assert_eq!(updates.begin_install(false).unwrap_err().code, "update-not-ready");
        assert_eq!(updates.install().unwrap_err().code, "update-not-ready");
        assert_eq!(script.installs.load(Ordering::SeqCst), 0);
        // A repeated download click after the failure does nothing until a new check offers it.
        assert!(!updates.download());
        assert_eq!(script.downloads.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_downloaded_update_waits_while_the_dispatcher_runs_and_installs_once_it_stopped() {
        let (updates, script) = rig(Some("0.1.2"));
        updates.check(NOW);
        assert!(updates.download());
        assert_eq!(updates.status(), Status::Downloaded);
        // Running: refused, said why, the package kept, nothing touched.
        assert_eq!(updates.begin_install(true).unwrap_err().code, "update-deferred");
        let view = updates.view(true, (true, false));
        assert_eq!(view["status"], "downloaded");
        assert!(view["waiting"].as_str().unwrap().contains("dispatcher is listening"));
        assert_eq!(script.installs.load(Ordering::SeqCst), 0);
        // A check while it waits keeps the package.
        assert!(!updates.due(true));
        // Stopped: claimed, declined once (the package is given back), then installed.
        assert_eq!(updates.begin_install(false).unwrap().version, "0.1.2");
        assert_eq!(updates.begin_install(false).unwrap_err().code, "update-not-ready");
        updates.cancel_install();
        assert_eq!(updates.status(), Status::Downloaded);
        updates.begin_install(false).unwrap();
        updates.install().unwrap();
        assert_eq!(updates.status(), Status::Installed);
        assert!(updates.view(false, (true, false))["waiting"].is_null());
        assert_eq!(script.installs.load(Ordering::SeqCst), 1);
        // Installed: no further check, download or installation in this process.
        updates.check(NOW);
        assert!(!updates.download());
        assert_eq!(updates.install().unwrap_err().code, "update-not-ready");
        assert_eq!(script.checks.load(Ordering::SeqCst), 1);
        assert_eq!(script.installs.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_failed_installation_says_so_and_leaves_no_mark() {
        let dir = tempfile::tempdir().unwrap();
        let marker = dir.path().join("update.json");
        let script = Arc::new(Script::default());
        *script.offer.lock().unwrap() = Some(Ok(Some(offer("0.1.2"))));
        *script.install.lock().unwrap() = Some(UpdateError::new("update-install-failed", "The application could not be replaced."));
        let updates = Updates::new("0.1.1", Box::new(Scripted(script.clone())), Some(marker.clone()));
        updates.check(NOW);
        updates.download();
        updates.begin_install(false).unwrap();
        assert_eq!(updates.install().unwrap_err().code, "update-install-failed");
        assert_eq!(updates.view(false, (true, false))["problem"]["code"], "update-install-failed");
        assert!(!marker.exists());
    }

    #[test]
    fn the_next_start_says_whether_the_update_took() {
        let dir = tempfile::tempdir().unwrap();
        let marker = dir.path().join("update.json");
        let script = Arc::new(Script::default());
        *script.offer.lock().unwrap() = Some(Ok(Some(offer("0.1.2"))));
        let updates = Updates::new("0.1.1", Box::new(Scripted(script.clone())), Some(marker.clone()));
        updates.check(NOW);
        updates.download();
        updates.begin_install(false).unwrap();
        updates.install().unwrap();
        let mark = std::fs::read_to_string(&marker).unwrap();
        // The new version starts: it says so once, and the mark is gone.
        let after = Updates::new("0.1.2", Box::new(Scripted(script.clone())), Some(marker.clone()));
        assert_eq!(after.view(false, (true, false))["notice"], "Updated from 0.1.1 to 0.1.2.");
        assert!(!marker.exists());
        assert!(
            Updates::new("0.1.2", Box::new(Scripted(script.clone())), Some(marker.clone())).view(false, (true, false))["notice"].is_null()
        );
        // The same version starts again: the replacement did not take.
        std::fs::write(&marker, &mark).unwrap();
        let same = Updates::new("0.1.1", Box::new(Scripted(script.clone())), Some(marker.clone()));
        assert!(same.view(false, (true, false))["notice"].as_str().unwrap().contains("was not applied"));
        // A mark that is not a mark is ignored and removed.
        std::fs::write(&marker, "{").unwrap();
        assert!(Updates::new("0.1.1", Box::new(Scripted(script)), Some(marker.clone())).view(false, (true, false))["notice"].is_null());
        assert!(!marker.exists());
    }

    #[test]
    fn automatic_checks_are_bounded_and_off_when_the_person_turned_them_off() {
        let (updates, script) = rig(None);
        // Not before the first interval after the start, and never when turned off.
        assert!(!updates.due(true));
        assert!(!updates.due(false));
        updates.check(NOW);
        assert!(!updates.due(true), "a check just ran: the next is an interval away");
        assert_eq!(script.checks.load(Ordering::SeqCst), 1);
        assert!(FIRST_CHECK >= Duration::from_secs(30) && CHECK_INTERVAL >= Duration::from_secs(3600));
    }

    #[test]
    fn a_build_that_cannot_update_says_why_and_does_nothing() {
        let updates = Updates::unavailable("0.1.1", "This build has no update key.");
        updates.check(NOW);
        assert!(!updates.download());
        assert!(!updates.due(true));
        assert_eq!(updates.begin_install(false).unwrap_err().code, "update-not-ready");
        let view = updates.view(false, (true, false));
        assert_eq!(view["status"], "unavailable");
        assert_eq!(view["reason"], "This build has no update key.");
        assert!(view["checkedAt"].is_null());
    }
}
