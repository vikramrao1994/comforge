//! Supervises the one runtime child: the pinned dispatcher's own loop. This module starts it,
//! reads its lifecycle lines, signals it and reaps it. It never decides anything about a job,
//! never restarts by itself, and never signals a process it did not start.
//!
//! Stop is the dispatcher's own contract: the first SIGTERM drains (no new job; running jobs
//! finish), a second one cancels the running jobs. Only after a bounded wait is this
//! application's own child killed; its agents are then reconciled by the engine as uncertain.
use crate::engine::Launcher;
use crate::error::{io, AppError, Result};
use crate::profile::{start_token, LastExit, OwnerRecord, ProfileLock, OWNER_SCHEMA};
use serde::Serialize;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read};
use std::process::{Child, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Whether a process with this id exists: signal 0 checks, and sends nothing.
pub fn process_exists(pid: i32) -> bool {
    // SAFETY: no signal is delivered for signal number 0.
    pid > 0 && (unsafe { libc::kill(pid, 0) } == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM))
}

/// Ends one process of this user at once: the window's page process, when it hangs (window.rs, issue
/// #214). Never this process, never a group (a pid of 1 or less).
#[cfg(target_os = "macos")]
pub fn end_process(pid: i32) -> bool {
    // SAFETY: a signal to one process id.
    pid > 1 && pid != std::process::id() as i32 && unsafe { libc::kill(pid, libc::SIGKILL) } == 0
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "phase", rename_all = "kebab-case")]
pub enum Phase {
    /// No runtime child of this application exists.
    Stopped,
    /// Spawned; the engine has not reported its start yet.
    Starting,
    /// The loop is running. Whether it is taking work is the engine's own `paused` flag.
    Running,
    /// Asked to drain: no new job, running jobs finish.
    Draining,
    /// Asked to cancel the running jobs as well.
    Cancelling,
    /// Ended and said why (a refusal to start is an exit with an error, not a crash).
    Exited { ok: bool, cycles: Option<u64>, mode: Option<String>, error: Option<Value> },
    /// Ended without saying why. Never restarted automatically.
    Crashed { code: Option<i32> },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeView {
    #[serde(flatten)]
    pub phase: Phase,
    pub pid: Option<u32>,
    pub attended: bool,
    pub started_at: Option<String>,
    /// Issue #206: when this application's last child ended, and its pid (this session).
    pub exited_at: Option<String>,
    pub last_pid: Option<u32>,
}

struct Inner {
    phase: Phase,
    child: Option<Child>,
    lock: Option<ProfileLock>,
    attended: bool,
    started_at: Option<String>,
    cancel_deadline: Option<Instant>,
    exited_at: Option<String>,
    last_pid: Option<u32>,
}

#[derive(Clone)]
pub struct Supervisor {
    inner: Arc<Mutex<Inner>>,
    /// How long after a cancel request the child may still run before it is killed.
    pub kill_after: Duration,
    /// Told when the child's phase changed, so nobody has to ask on a clock (issue #211).
    pub on_change: Arc<std::sync::OnceLock<Box<dyn Fn() + Send + Sync>>>,
}

impl Default for Supervisor {
    fn default() -> Self {
        Self::new(Duration::from_secs(45))
    }
}

fn signal(child: &Child, sig: libc::c_int) {
    // Only ever this application's own, not yet reaped, child.
    unsafe {
        libc::kill(child.id() as libc::pid_t, sig);
    }
}

impl Supervisor {
    pub fn new(kill_after: Duration) -> Self {
        Self {
            inner: Arc::new(Mutex::new(Inner {
                phase: Phase::Stopped,
                child: None,
                lock: None,
                attended: false,
                started_at: None,
                cancel_deadline: None,
                exited_at: None,
                last_pid: None,
            })),
            kill_after,
            on_change: Arc::default(),
        }
    }

    pub fn view(&self) -> RuntimeView {
        let g = self.inner.lock().unwrap();
        RuntimeView {
            phase: g.phase.clone(),
            pid: g.child.as_ref().map(Child::id),
            attended: g.attended,
            started_at: g.started_at.clone(),
            exited_at: g.exited_at.clone(),
            last_pid: g.last_pid,
        }
    }

    pub fn is_active(&self) -> bool {
        self.inner.lock().unwrap().child.is_some()
    }

    /// Starts the runtime child under the profile lock. Refused while one is already running.
    pub fn start(
        &self,
        launcher: &Launcher,
        mut lock: ProfileLock,
        attended: bool,
        secrets: &[(String, String)],
        state_directory: &str,
        now: &str,
    ) -> Result<RuntimeView> {
        let mut g = self.inner.lock().unwrap();
        if g.child.is_some() {
            return Err(AppError::new("runtime-already-running", "the runtime is already running"));
        }
        let mut command = launcher.command(if attended { &["watch", "--attended"] } else { &["watch"] });
        // Bound secrets exist only in this child's environment: never in argv, a file or the window.
        for (name, value) in secrets {
            command.env(name, value);
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| io("the runtime could not be started", e))?;
        let stdout = child.stdout.take().expect("piped stdout");
        lock.record(&OwnerRecord {
            schema: OWNER_SCHEMA.into(),
            app_pid: std::process::id(),
            child_pid: Some(child.id()),
            child_start: start_token(child.id()),
            state_directory: state_directory.into(),
            at: now.into(),
            exited_at: None,
            last_child_pid: None,
        })?;
        g.phase = Phase::Starting;
        g.child = Some(child);
        g.lock = Some(lock);
        g.attended = attended;
        g.started_at = Some(now.into());
        g.cancel_deadline = None;
        drop(g);

        let lines = self.inner.clone();
        let (told, reaped) = (self.on_change.clone(), self.on_change.clone());
        let tell = |to: &std::sync::OnceLock<Box<dyn Fn() + Send + Sync>>| {
            if let Some(tell) = to.get() {
                tell();
            }
        };
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.by_ref().take(1024 * 1024).read_line(&mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let Ok(v) = serde_json::from_str::<Value>(line.trim()) else { continue };
                if v["type"] != "runtime" {
                    continue;
                }
                let mut g = lines.lock().unwrap();
                match v["event"].as_str() {
                    Some("starting") if g.phase == Phase::Starting => g.phase = Phase::Running,
                    Some("draining") if matches!(g.phase, Phase::Starting | Phase::Running) => g.phase = Phase::Draining,
                    Some("cancelling") => g.phase = Phase::Cancelling,
                    Some("exited") => {
                        g.phase = Phase::Exited {
                            ok: v["ok"].as_bool().unwrap_or(false),
                            cycles: v["cycles"].as_u64(),
                            mode: v["mode"].as_str().map(str::to_owned),
                            error: (!v["error"].is_null()).then(|| v["error"].clone()),
                        }
                    }
                    _ => {}
                }
                drop(g);
                tell(&told);
            }
        });

        let reaper = self.inner.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(150));
            let mut g = reaper.lock().unwrap();
            let Some(child) = g.child.as_mut() else { break };
            match child.try_wait() {
                Ok(None) => {
                    if g.cancel_deadline.is_some_and(|d| Instant::now() >= d) {
                        if let Some(c) = g.child.as_mut() {
                            let _ = c.kill();
                        }
                        g.cancel_deadline = None;
                    }
                }
                Ok(Some(status)) => {
                    // The exit line may still be in the pipe: give its reader a moment.
                    drop(g);
                    std::thread::sleep(Duration::from_millis(200));
                    let mut g = reaper.lock().unwrap();
                    if !matches!(g.phase, Phase::Exited { .. }) {
                        g.phase = Phase::Crashed { code: status.code() };
                    }
                    let at = crate::app::now_iso();
                    g.last_pid = g.child.as_ref().map(Child::id);
                    g.exited_at = Some(at.clone());
                    g.child = None;
                    g.cancel_deadline = None;
                    if let Some(mut lock) = g.lock.take() {
                        lock.clear(&at);
                    }
                    drop(g);
                    tell(&reaped);
                    break;
                }
                Err(_) => {}
            }
        });
        Ok(self.view())
    }

    /// Drain: no new job, running jobs finish, then the runtime exits by itself.
    pub fn drain(&self) -> Result<RuntimeView> {
        let mut g = self.inner.lock().unwrap();
        let Some(child) = g.child.as_ref() else {
            return Err(AppError::new("runtime-not-running", "the runtime is not running"));
        };
        if matches!(g.phase, Phase::Starting | Phase::Running) {
            signal(child, libc::SIGTERM);
            g.phase = Phase::Draining;
        }
        drop(g);
        Ok(self.view())
    }

    /// Cancel: also asks the running jobs to stop. The engine ends each one as cancelled; if the
    /// runtime is still there after `kill_after`, this application's child (only) is killed.
    pub fn cancel(&self) -> Result<RuntimeView> {
        let mut g = self.inner.lock().unwrap();
        let Some(child) = g.child.as_ref() else {
            return Err(AppError::new("runtime-not-running", "the runtime is not running"));
        };
        if matches!(g.phase, Phase::Starting | Phase::Running) {
            signal(child, libc::SIGTERM);
            drop(g);
            // The engine counts signals: the second one must arrive after it handled the first.
            std::thread::sleep(Duration::from_millis(400));
            g = self.inner.lock().unwrap();
        }
        if let Some(child) = g.child.as_ref() {
            signal(child, libc::SIGTERM);
            g.phase = Phase::Cancelling;
            g.cancel_deadline = Some(Instant::now() + self.kill_after);
        }
        drop(g);
        Ok(self.view())
    }

    /// Waits until no child remains, up to `limit`. For quitting and for tests.
    pub fn wait_stopped(&self, limit: Duration) -> bool {
        let end = Instant::now() + limit;
        while Instant::now() < end {
            if !self.is_active() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        !self.is_active()
    }
}

/// Whose is a fresh heartbeat, when no child of this application is running (issue #206)?
///
/// - The engine names its writer (cli 0.28.0+): a writer that exited or a watch that stopped is
///   already stale; a live one on this host is another runtime, unless its pid is the very child
///   this application saw end (the pid now belongs to some other process); a writer that cannot
///   be observed (another host, another user) is `unverified`: neither stopped nor confirmed.
/// - The engine says only when it last beat (0.7.0): a beat no later than this application's own
///   last child's exit is that child's, so the dispatcher is stopped, not "external" for up to
///   `staleAfterSeconds` (900 s by default) as 0.1.4 and 0.1.5 said.
fn owner_of_fresh(status: &Value, ours: Option<&LastExit>) -> &'static str {
    let runtime = &status["heartbeat"]["runtime"];
    if runtime.is_object() {
        return match runtime["process"].as_str() {
            Some("exited") => "stopped",
            Some("running") if runtime["sameHost"] == true => {
                let pid = runtime["pid"].as_u64();
                let at = status["heartbeat"]["at"].as_str();
                // Our reaped child's pid alive again, on a beat it wrote before it ended: the pid
                // was reused, the beat is ours. A beat written after our child ended cannot be
                // its own, whatever pid it names: another runtime (issue #206 R4).
                if ours.is_some_and(|o| o.pid.map(u64::from) == pid && at.is_some_and(|a| a <= o.at.as_str())) {
                    "stopped"
                } else {
                    "external"
                }
            }
            _ => "unverified",
        };
    }
    match (status["heartbeat"]["at"].as_str(), ours) {
        // Fixed-format UTC timestamps compare as text; an exit at whole seconds sorts after any
        // beat within that second.
        (Some(at), Some(exit)) if at <= exit.at.as_str() => "stopped",
        _ => "external",
    }
}

/// What the header shows: the process as this application knows it, joined with what the engine
/// itself reports. A stale or missing engine answer is `unknown`, never "stopped" or "listening".
/// `previous` is the last exit a previous session recorded in the profile (this session's own is
/// in the view).
pub fn project(view: &RuntimeView, status: Option<&Value>, configured: bool, previous: Option<&LastExit>) -> Value {
    let own = view.exited_at.clone().map(|at| LastExit { at, pid: view.last_pid });
    let ours = own.as_ref().or(previous);
    let heartbeat_fresh = status.map(|s| s["heartbeat"]["stale"] == false);
    let paused = status.and_then(|s| s["paused"].as_bool());
    let enabled = status.and_then(|s| s["enabled"].as_bool());
    let state = match &view.phase {
        _ if !configured => "not-configured",
        Phase::Starting => "starting",
        Phase::Draining => "draining",
        Phase::Cancelling => "stopping",
        Phase::Crashed { .. } => "crashed",
        Phase::Running => match (status.is_some(), paused, heartbeat_fresh) {
            (false, _, _) => "unknown",
            (_, Some(true), _) => "paused",
            (_, _, Some(true)) => "listening",
            _ => "starting",
        },
        // No child of ours: a fresh heartbeat may belong to a runtime started elsewhere (the CLI,
        // a scheduler), observed and never stopped or replaced from here; or to ours, just ended.
        Phase::Stopped | Phase::Exited { .. } => match (status, heartbeat_fresh) {
            (None, _) => "unknown",
            (Some(s), Some(true)) => owner_of_fresh(s, ours),
            _ => "stopped",
        },
    };
    json!({
        "state": state,
        "process": view,
        "paused": paused,
        "enabled": enabled,
        "heartbeat": status.map(|s| s["heartbeat"].clone()),
        "stale": status.is_none(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;

    /// A stand-in runtime that follows the engine's signal contract and records what it got.
    fn fixture(dir: &Path, body: &str) -> Launcher {
        let path = dir.join("runtime.sh");
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        Launcher { program: path, args: vec![], cwd: dir.to_path_buf(), env: vec![("PATH".into(), "/usr/bin:/bin".into())] }
    }

    const CONTRACT: &str = r#"
n=0
on_term() {
  n=$((n+1))
  if [ "$n" -eq 1 ]; then echo '{"type":"runtime","event":"draining"}'; else echo '{"type":"runtime","event":"cancelling"}'; echo '{"type":"runtime","event":"exited","ok":true,"cycles":3,"mode":"attended"}'; exit 0; fi
}
trap on_term TERM
echo "$@" > args.txt
env > env.txt
echo '{"type":"runtime","event":"starting"}'
i=0
while [ "$i" -lt 200 ]; do sleep 0.1; i=$((i+1)); if [ "$n" -ge 1 ] && [ -f finish ]; then echo '{"type":"runtime","event":"exited","ok":true,"cycles":2,"mode":"attended"}'; exit 0; fi; done
"#;

    fn until(sup: &Supervisor, want: impl Fn(&Phase) -> bool) -> Phase {
        let end = Instant::now() + Duration::from_secs(10);
        loop {
            let phase = sup.view().phase;
            if want(&phase) || Instant::now() > end {
                return phase;
            }
            std::thread::sleep(Duration::from_millis(30));
        }
    }

    fn lock(dir: &Path) -> ProfileLock {
        ProfileLock::acquire(&dir.join("profile.lock")).unwrap()
    }

    #[test]
    fn drain_lets_the_runtime_finish_and_releases_the_profile() {
        let dir = tempfile::tempdir().unwrap();
        let sup = Supervisor::default();
        let launcher = fixture(dir.path(), CONTRACT);
        sup.start(&launcher, lock(dir.path()), true, &[], "/state", "now").unwrap();
        assert_eq!(until(&sup, |p| *p == Phase::Running), Phase::Running);
        assert_eq!(std::fs::read_to_string(dir.path().join("args.txt")).unwrap().trim(), "watch --attended");
        sup.drain().unwrap();
        assert_eq!(sup.view().phase, Phase::Draining);
        // Still alive while its "job" runs: a drain is not a kill.
        std::thread::sleep(Duration::from_millis(500));
        assert!(sup.is_active());
        std::fs::write(dir.path().join("finish"), "").unwrap();
        assert!(sup.wait_stopped(Duration::from_secs(10)));
        assert_eq!(sup.view().phase, Phase::Exited { ok: true, cycles: Some(2), mode: Some("attended".into()), error: None });
        assert!(ProfileLock::acquire(&dir.path().join("profile.lock")).is_ok());
    }

    #[test]
    fn cancel_is_the_second_signal_and_a_second_start_is_refused_meanwhile() {
        let dir = tempfile::tempdir().unwrap();
        let sup = Supervisor::default();
        let launcher = fixture(dir.path(), CONTRACT);
        sup.start(&launcher, lock(dir.path()), false, &[], "/state", "now").unwrap();
        until(&sup, |p| *p == Phase::Running);
        assert_eq!(std::fs::read_to_string(dir.path().join("args.txt")).unwrap().trim(), "watch");
        // One owner: neither this supervisor nor another holder of the profile may start a second.
        assert_eq!(ProfileLock::acquire(&dir.path().join("profile.lock")).err().unwrap().code, "runtime-owned-elsewhere");
        let other = ProfileLock::acquire(&dir.path().join("other.lock")).unwrap();
        assert_eq!(sup.start(&launcher, other, false, &[], "/state", "now").unwrap_err().code, "runtime-already-running");
        sup.cancel().unwrap();
        assert!(sup.wait_stopped(Duration::from_secs(10)));
        assert_eq!(sup.view().phase, Phase::Exited { ok: true, cycles: Some(3), mode: Some("attended".into()), error: None });
    }

    #[test]
    fn a_runtime_that_ignores_cancel_is_killed_after_the_bound_and_nothing_else_is() {
        let dir = tempfile::tempdir().unwrap();
        let sup = Supervisor::new(Duration::from_millis(600));
        let launcher =
            fixture(dir.path(), "trap '' TERM\necho '{\"type\":\"runtime\",\"event\":\"starting\"}'\nwhile :; do sleep 0.1; done");
        let mut bystander = std::process::Command::new("/bin/sleep").arg("30").spawn().unwrap();
        sup.start(&launcher, lock(dir.path()), true, &[], "/state", "now").unwrap();
        until(&sup, |p| *p == Phase::Running);
        sup.cancel().unwrap();
        assert!(sup.wait_stopped(Duration::from_secs(10)));
        assert!(matches!(sup.view().phase, Phase::Crashed { .. }));
        assert!(bystander.try_wait().unwrap().is_none(), "an unrelated process is untouched");
        bystander.kill().unwrap();
        bystander.wait().unwrap();
    }

    #[test]
    fn a_refusal_to_start_is_an_exit_with_its_reason_and_a_crash_is_a_crash() {
        let dir = tempfile::tempdir().unwrap();
        let sup = Supervisor::default();
        let refuse = fixture(
            dir.path(),
            r#"echo '{"type":"runtime","event":"starting"}'; echo '{"type":"runtime","event":"exited","ok":false,"error":{"code":"policy-denied","detail":{"reason":"isolation-unsupported"}}}'; exit 1"#,
        );
        sup.start(&refuse, lock(dir.path()), false, &[], "/state", "now").unwrap();
        assert!(sup.wait_stopped(Duration::from_secs(10)));
        match sup.view().phase {
            Phase::Exited { ok, error, .. } => {
                assert!(!ok);
                assert_eq!(error.unwrap()["detail"]["reason"], "isolation-unsupported");
            }
            other => panic!("unexpected {other:?}"),
        }
        let crash = fixture(dir.path(), "echo '{\"type\":\"runtime\",\"event\":\"starting\"}'; kill -9 $$");
        sup.start(&crash, lock(dir.path()), false, &[], "/state", "now").unwrap();
        assert!(sup.wait_stopped(Duration::from_secs(10)));
        assert_eq!(sup.view().phase, Phase::Crashed { code: None });
        // A crash is shown; it is never followed by an automatic start.
        std::thread::sleep(Duration::from_millis(400));
        assert!(!sup.is_active());
    }

    #[test]
    fn bound_secrets_reach_the_runtime_environment_only() {
        let dir = tempfile::tempdir().unwrap();
        let sup = Supervisor::default();
        let launcher = fixture(dir.path(), CONTRACT);
        std::env::set_var("AMBIENT_TOKEN", "ambient-canary-value");
        sup.start(&launcher, lock(dir.path()), true, &[("CFDS_WIDGETS_API_KEY".into(), "bound-canary-value".into())], "/state", "now")
            .unwrap();
        until(&sup, |p| *p == Phase::Running);
        let env = std::fs::read_to_string(dir.path().join("env.txt")).unwrap();
        let args = std::fs::read_to_string(dir.path().join("args.txt")).unwrap();
        assert!(env.contains("CFDS_WIDGETS_API_KEY=bound-canary-value"));
        assert!(!env.contains("ambient-canary-value"), "the application's own environment is not inherited");
        assert!(!args.contains("canary"));
        let record = std::fs::read_to_string(dir.path().join("profile.lock")).unwrap();
        assert!(!record.contains("canary"));
        assert!(!serde_json::to_string(&sup.view()).unwrap().contains("canary"));
        sup.cancel().unwrap();
        sup.wait_stopped(Duration::from_secs(10));
    }

    #[test]
    fn the_header_never_claims_more_than_is_known() {
        let view = |phase: Phase| RuntimeView { phase, pid: None, attended: true, started_at: None, exited_at: None, last_pid: None };
        let fresh = json!({ "enabled": true, "paused": false, "heartbeat": { "stale": false } });
        let stale = json!({ "enabled": true, "paused": false, "heartbeat": { "stale": true } });
        let paused = json!({ "enabled": true, "paused": true, "heartbeat": { "stale": false } });
        let state = |v: &RuntimeView, s: Option<&Value>, c: bool| project(v, s, c, None)["state"].as_str().unwrap().to_owned();
        assert_eq!(state(&view(Phase::Running), Some(&fresh), true), "listening");
        assert_eq!(state(&view(Phase::Running), Some(&paused), true), "paused");
        assert_eq!(state(&view(Phase::Running), Some(&stale), true), "starting");
        // The engine did not answer: unknown, not stopped and not listening.
        assert_eq!(state(&view(Phase::Running), None, true), "unknown");
        assert_eq!(state(&view(Phase::Stopped), None, true), "unknown");
        assert_eq!(project(&view(Phase::Stopped), None, true, None)["stale"], true);
        assert_eq!(state(&view(Phase::Stopped), Some(&stale), true), "stopped");
        // A fresh heartbeat without a child of ours is someone else's runtime.
        assert_eq!(state(&view(Phase::Stopped), Some(&fresh), true), "external");
        assert_eq!(state(&view(Phase::Crashed { code: Some(1) }), Some(&fresh), true), "crashed");
        assert_eq!(state(&view(Phase::Draining), Some(&fresh), true), "draining");
        assert_eq!(state(&view(Phase::Stopped), Some(&stale), false), "not-configured");
    }

    /// Issue #206: 0.1.4 and 0.1.5 said "started outside this application" for up to 15 minutes
    /// after their own dispatcher stopped: its last heartbeat was still fresh.
    #[test]
    fn our_own_last_heartbeat_is_never_another_runtime() {
        let ended = |at: &str, pid: u32| RuntimeView {
            phase: Phase::Exited { ok: true, cycles: Some(3), mode: None, error: None },
            pid: None,
            attended: true,
            started_at: None,
            exited_at: Some(at.into()),
            last_pid: Some(pid),
        };
        let beat = |at: &str| json!({ "enabled": true, "paused": false, "heartbeat": { "stale": false, "at": at } });
        let state = |v: &RuntimeView, s: &Value, p: Option<&LastExit>| project(v, Some(s), true, p)["state"].as_str().unwrap().to_owned();
        // 0.7.0 engine ({ at } only): a beat before, or in the second of, our child's exit is ours.
        assert_eq!(state(&ended("2026-12-21T10:00:05Z", 7), &beat("2026-12-21T10:00:04.900Z"), None), "stopped");
        assert_eq!(state(&ended("2026-12-21T10:00:05Z", 7), &beat("2026-12-21T10:00:05.400Z"), None), "stopped");
        // A beat after it is someone else's.
        assert_eq!(state(&ended("2026-12-21T10:00:05Z", 7), &beat("2026-12-21T10:00:09.000Z"), None), "external");
        // A previous session's exit, from the profile, counts the same after a restart of Studio.
        let stopped = RuntimeView { phase: Phase::Stopped, pid: None, attended: true, started_at: None, exited_at: None, last_pid: None };
        let previous = LastExit { at: "2026-12-21T10:00:05Z".into(), pid: Some(7) };
        assert_eq!(state(&stopped, &beat("2026-12-21T10:00:04.000Z"), Some(&previous)), "stopped");
        assert_eq!(state(&stopped, &beat("2026-12-21T10:00:04.000Z"), None), "external");

        // cli 0.28.0+: the engine names the writer.
        let writer = |process: &str, pid: u32, same: bool| {
            json!({ "enabled": true, "paused": false, "heartbeat": { "stale": false, "at": "2026-12-21T10:00:09.000Z",
                "runtime": { "pid": pid, "process": process, "sameHost": same, "mode": "watch" } } })
        };
        assert_eq!(state(&stopped, &writer("running", 99, true), None), "external");
        // Our own reaped child's pid, alive again, on the beat it wrote before it ended: the pid
        // was reused, not our runtime back.
        let beat_at = |at: &str, pid: u32| {
            json!({ "enabled": true, "paused": false, "heartbeat": { "stale": false, "at": at,
                "runtime": { "pid": pid, "process": "running", "sameHost": true, "mode": "watch" } } })
        };
        assert_eq!(state(&ended("2026-12-21T10:00:05Z", 99), &beat_at("2026-12-21T10:00:04.500Z", 99), None), "stopped");
        // The same pid on a beat written after our child ended: another runtime that got the pid.
        assert_eq!(state(&ended("2026-12-21T10:00:05Z", 99), &writer("running", 99, true), None), "external");
        // Another host or user: unobservable is unverified, neither stopped nor confirmed.
        assert_eq!(state(&stopped, &writer("unknown", 99, false), None), "unverified");
        assert_eq!(state(&stopped, &writer("running", 99, false), None), "unverified");
    }
}
