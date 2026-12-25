//! The bridge to the bundled engine: a child process speaking newline-delimited JSON. The native
//! side owns the process, bounds every line and every wait, checks the protocol and the pinned
//! versions before the first request, and never retries a request by itself.
use crate::error::{io, AppError, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const PROTOCOL: &str = "comforge-desktop-engine/v1";
/// A line from the engine longer than this ends the connection.
pub const MAX_LINE_BYTES: usize = 8 * 1024 * 1024 + 4096;
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(20);
const VERIFY_THREADS: usize = 6;

/// The application manifest, embedded: the versions the engine must report are read from it.
const MANIFEST: &str = include_str!("../../package.json");

pub fn pinned(package: &str) -> String {
    // Tests only: `tooling/desktop-candidate.ts` runs them over an engine that is not released yet.
    #[cfg(test)]
    if let Some(v) = crate::app::candidate_pin(package) {
        return v;
    }
    serde_json::from_str::<Value>(MANIFEST).ok().and_then(|m| m["dependencies"][package].as_str().map(str::to_owned)).unwrap_or_default()
}

/// Read methods the window may call directly. Every other engine method is a control and goes
/// through `control_submit`, behind a native confirmation. The window's tests look up every name it
/// asks for in this list: four were missing from 0.1.6 to 0.1.8 (issue #206).
pub const READ_METHODS: &[&str] = &[
    "answerPlan",
    "capabilities",
    "configRead",
    "configValidate",
    "deliveryStatus",
    "doctor",
    "estimate",
    "events",
    "handoff",
    "inspect",
    "launchOptions",
    "lifecycleEvents",
    "mcpServers",
    "policy",
    "readiness",
    "reconcilePlan",
    "recoverPlan",
    "retryPlan",
    "returnPlan",
    "scanPreview",
    "status",
    "takeoverPlan",
    "versions",
];

/// Which engine process answers a method (#201, R2). The engine answers its requests one after
/// another, so a slow read (a repository's doctor, 0.5–0.8 s) held every other request behind it.
/// Reads that write nothing anywhere run on a second engine process, the read lane; everything
/// else (every control, plan, apply, configuration and knowledge operation, and the queue's own
/// reads) stays on the one authority lane, in order. The read lane never receives a method that
/// can change state, so no two changes ever run at once.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lane {
    Authority,
    Reads,
    /// Issue #216: planning and running an audit, for minutes at a time, in a process of its own.
    /// It writes only the audit's state, outside every repository; cancelling is not here, so a
    /// running audit cannot hold it back.
    Audits,
}

/// The methods the read lane answers: each only reads (files, git, GitHub), never writes.
/// An artifact's bytes are not here: they have a process of their own (artifactfiles.rs).
pub const READ_LANE: &[&str] = &[
    "repositoryDoctor",
    "hooksStatus",
    "policyRead",
    "artifactsList",
    "artifactsListPull",
    "reviewList",
    "doctor",
    "capabilities",
    "mcpServers",
    "readiness",
    // Issue #216: an audit's records are read while it runs. (Reading a run whose process is gone
    // records that it was interrupted: the audit's own state, by compare-and-swap.)
    "auditList",
    "auditStatus",
    "auditReport",
    "auditCompare",
    "auditDraft",
    "auditHandoff",
    "estimate",
    "handoff",
    "launchOptions",
];

pub fn lane(method: &str) -> Lane {
    // Issue #223: a dependency picture parses every source file, for seconds in a large repository.
    if matches!(method, "auditPlan" | "auditRun" | "architecturePlan") {
        Lane::Audits
    } else if READ_LANE.contains(&method) {
        Lane::Reads
    } else {
        Lane::Authority
    }
}

/// How to start an engine process. Built by `locate`, or by a test around a fixture.
#[derive(Debug, Clone)]
pub struct Launcher {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
}

impl Launcher {
    /// The launcher of the lane that reads a repository's source: rustup downloads no toolchain because
    /// a repository names one (issue #223). Agents, which the runtime starts, keep rustup's own way.
    pub fn looking(mut self) -> Self {
        self.env.push(("RUSTUP_AUTO_INSTALL".into(), "0".into()));
        // The person's own toolchain, by name: rustup then looks at no file of a repository at all.
        let home = self.env.iter().find(|(k, _)| k == "HOME").map(|(_, v)| PathBuf::from(v).join(".rustup"));
        if let Some(name) = home.and_then(|h| crate::untrusted::own_toolchain(&h)) {
            self.env.push(("RUSTUP_TOOLCHAIN".into(), name));
        }
        self
    }

    pub fn command(&self, mode: &[&str]) -> Command {
        let mut c = Command::new(&self.program);
        c.args(&self.args).args(mode).current_dir(&self.cwd).env_clear();
        for (k, v) in &self.env {
            c.env(k, v);
        }
        c
    }
}

/// The environment an engine process starts with: an allowlist, never the app's whole
/// environment. Credentials are not in it; the runtime child gets its bound secrets separately.
pub fn base_env(extra_path: &[String]) -> Vec<(String, String)> {
    const KEEP: &[&str] = &[
        "HOME",
        "USER",
        "LOGNAME",
        "LANG",
        "LC_ALL",
        "LC_CTYPE",
        "TMPDIR",
        "XDG_CONFIG_HOME",
        "XDG_STATE_HOME",
        "XDG_DATA_HOME",
        "XDG_CACHE_HOME",
        "XDG_RUNTIME_DIR",
        "DBUS_SESSION_BUS_ADDRESS",
        "COMFORGE_DESKTOP_CONFIG",
    ];
    let mut env: Vec<(String, String)> = KEEP.iter().filter_map(|k| std::env::var(k).ok().map(|v| ((*k).to_owned(), v))).collect();
    env.push(("PATH".into(), search_path(extra_path)));
    env.push(("NO_COLOR".into(), "1".into()));
    env
}

/// A windowed app does not inherit a login shell's PATH. The usual install locations of git, gh
/// and the agent clients are added after the system directories; the person may add more.
pub fn search_path(extra: &[String]) -> String {
    let home = std::env::var("HOME").unwrap_or_default();
    let mut dirs: Vec<String> =
        std::env::var("PATH").unwrap_or_default().split(':').filter(|d| d.starts_with('/')).map(str::to_owned).collect();
    for d in ["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin", "/opt/homebrew/bin"] {
        dirs.push(d.to_owned());
    }
    if !home.is_empty() {
        for d in [".local/bin", ".bun/bin", ".npm-global/bin", ".claude/local", ".cargo/bin"] {
            dirs.push(format!("{home}/{d}"));
        }
    }
    for d in extra {
        if d.starts_with('/') && !d.contains(':') {
            dirs.push(d.clone());
        }
    }
    let mut seen = std::collections::HashSet::new();
    dirs.retain(|d| seen.insert(d.clone()));
    dirs.join(":")
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Verifies a bundled engine tree against its integrity manifest, and the manifest against the
/// digest compiled into this binary. Any difference refuses the engine: nothing is started.
pub fn verify_tree(root: &Path, expected_manifest_digest: &str) -> Result<usize> {
    let refuse = |why: String| {
        AppError::new("engine-integrity", format!("the bundled engine does not match this build ({why}); reinstall the application"))
    };
    let manifest = std::fs::read(root.join("integrity.json")).map_err(|e| refuse(format!("no integrity manifest: {e}")))?;
    if expected_manifest_digest.is_empty() || sha256_hex(&manifest) != expected_manifest_digest {
        return Err(refuse("the integrity manifest is not the one this build was made with".into()));
    }
    let parsed: Value = serde_json::from_slice(&manifest).map_err(|_| refuse("the integrity manifest is not JSON".into()))?;
    let files = parsed["files"].as_object().ok_or_else(|| refuse("no file list".into()))?;
    let check = |rel: &str, digest: &Value| -> Result<()> {
        if rel.starts_with('/') || rel.split('/').any(|s| s == "..") {
            return Err(refuse(format!("an unsafe path in the manifest: {rel}")));
        }
        let path = root.join(rel);
        let meta = std::fs::symlink_metadata(&path).map_err(|_| refuse(format!("{rel} is missing")))?;
        if !meta.is_file() {
            return Err(refuse(format!("{rel} is not a regular file")));
        }
        let bytes = std::fs::read(&path).map_err(|_| refuse(format!("{rel} is unreadable")))?;
        if Some(sha256_hex(&bytes).as_str()) != digest.as_str() {
            return Err(refuse(format!("{rel} was changed")));
        }
        Ok(())
    };
    // Every byte of every file, as before, by several threads: each takes the next file.
    let list: Vec<_> = files.iter().collect();
    let next = AtomicUsize::new(0);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get()).min(VERIFY_THREADS);
    std::thread::scope(|scope| {
        let work = || -> Result<()> {
            while let Some((rel, digest)) = list.get(next.fetch_add(1, Ordering::Relaxed)) {
                check(rel, digest)?;
            }
            Ok(())
        };
        let others: Vec<_> = (1..threads).map(|_| scope.spawn(work)).collect();
        let mine = work();
        others.into_iter().map(|t| t.join().unwrap_or_else(|panic| std::panic::resume_unwind(panic))).fold(mine, Result::and)
    })?;
    // Nothing may be added either: a file the manifest does not name is not part of this build.
    let mut found = 0usize;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).map_err(|e| refuse(e.to_string()))? {
            let entry = entry.map_err(|e| refuse(e.to_string()))?;
            let kind = entry.file_type().map_err(|e| refuse(e.to_string()))?;
            let path = entry.path();
            let rel = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/");
            if kind.is_dir() {
                stack.push(path);
            } else if rel != "integrity.json" {
                if !files.contains_key(&rel) {
                    return Err(refuse(format!("{rel} is not part of this build")));
                }
                found += 1;
            }
        }
    }
    Ok(found)
}

struct Connection {
    child: Child,
    stdin: ChildStdin,
    pending: Arc<Mutex<HashMap<String, Sender<Value>>>>,
    hello: Value,
    /// When a request was last sent.
    used: Instant,
}

impl Drop for Connection {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// A successful engine response: the pinned CLI's result and its exit class.
#[derive(Debug, Clone)]
pub struct EngineOk {
    pub result: Value,
    pub exit: i64,
}

pub struct EngineClient {
    launcher: Launcher,
    handshake: Duration,
    connection: Mutex<Option<Connection>>,
    next: AtomicU64,
    /// The last start that failed, and when: whoever waited for it meanwhile is told the same,
    /// instead of each waiting as long again (issue #223).
    failed: Mutex<Option<(Instant, AppError)>>,
}

fn read_bounded_line(reader: &mut impl BufRead) -> std::io::Result<Option<String>> {
    let mut line = Vec::new();
    let n = reader.by_ref().take(MAX_LINE_BYTES as u64 + 1).read_until(b'\n', &mut line)?;
    if n == 0 {
        return Ok(None);
    }
    if line.len() > MAX_LINE_BYTES {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "line too long"));
    }
    Ok(Some(String::from_utf8_lossy(&line).trim_end().to_owned()))
}

impl EngineClient {
    pub fn new(launcher: Launcher) -> Self {
        Self { launcher, handshake: HANDSHAKE_TIMEOUT, connection: Mutex::new(None), next: AtomicU64::new(1), failed: Mutex::default() }
    }

    fn connect(&self) -> Result<Connection> {
        let mut child = self
            .launcher
            .command(&["serve"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| io("the bundled engine could not be started", e))?;
        let stdin = child.stdin.take().expect("piped stdin");
        let mut reader = BufReader::new(child.stdout.take().expect("piped stdout"));
        let (tx, rx) = channel();
        let pending: Arc<Mutex<HashMap<String, Sender<Value>>>> = Arc::default();
        let routes = pending.clone();
        std::thread::spawn(move || {
            let mut first = Some(tx);
            while let Ok(Some(line)) = read_bounded_line(&mut reader) {
                let Ok(value) = serde_json::from_str::<Value>(&line) else { break };
                if let Some(tx) = first.take() {
                    let _ = tx.send(value);
                    continue;
                }
                // A response is routed by the id this side generated; anything else is dropped.
                if let Some(id) = value["id"].as_str() {
                    if let Some(waiter) = routes.lock().unwrap().remove(id) {
                        let _ = waiter.send(value);
                    }
                }
            }
            // The engine is gone: every waiter learns it now instead of at its timeout.
            routes.lock().unwrap().clear();
        });
        let hello = rx.recv_timeout(self.handshake).map_err(|_| {
            let _ = child.kill();
            let _ = child.wait();
            AppError::new("engine-handshake", "the bundled engine did not answer; reinstall the application")
        })?;
        let connection = Connection { child, stdin, pending, hello: hello.clone(), used: Instant::now() };
        check_hello(&hello)?;
        Ok(connection)
    }

    /// The connection, made now if there is none. `asked`: when the caller began to wait for it.
    fn connected_since(&self, guard: &mut Option<Connection>, asked: Instant) -> Result<()> {
        if guard.is_some() {
            return Ok(());
        }
        let mut failed = self.failed.lock().unwrap();
        if let Some((_, error)) = failed.as_ref().filter(|(at, _)| *at >= asked) {
            return Err(error.clone());
        }
        match self.connect() {
            Ok(connection) => {
                *failed = None;
                *guard = Some(connection);
                Ok(())
            }
            Err(error) => {
                *failed = Some((Instant::now(), error.clone()));
                Err(error)
            }
        }
    }

    /// The engine's handshake: protocol, versions, methods.
    pub fn hello(&self) -> Result<Value> {
        let asked = Instant::now();
        let mut guard = self.connection.lock().unwrap();
        self.connected_since(&mut guard, asked)?;
        Ok(guard.as_ref().unwrap().hello.clone())
    }

    /// One request, one response, within `timeout`. A timeout or a lost engine is reported as
    /// such and the request is never sent again: whether it took effect is then unknown.
    pub fn call(&self, method: &str, params: Value, timeout: Duration) -> Result<EngineOk> {
        let id = format!("n{}", self.next.fetch_add(1, Ordering::Relaxed));
        let (tx, rx) = channel();
        let asked = Instant::now();
        {
            let mut guard = self.connection.lock().unwrap();
            self.connected_since(&mut guard, asked)?;
            let connection = guard.as_mut().unwrap();
            connection.used = Instant::now();
            connection.pending.lock().unwrap().insert(id.clone(), tx);
            let line = format!("{}\n", json!({ "id": id, "method": method, "params": params }));
            if connection.stdin.write_all(line.as_bytes()).and_then(|_| connection.stdin.flush()).is_err() {
                *guard = None;
                return Err(AppError::new("engine-lost", "the bundled engine stopped; the request was not sent"));
            }
        }
        let mut response = match rx.recv_timeout(timeout) {
            Ok(v) => v,
            Err(error) => {
                // Drop the connection: a late answer must not be matched to a later request.
                *self.connection.lock().unwrap() = None;
                let timed_out = matches!(error, std::sync::mpsc::RecvTimeoutError::Timeout);
                return Err(AppError::new(
                    if timed_out { "engine-timeout" } else { "engine-lost" },
                    "the engine did not answer in time; whether the request took effect is unknown until the next refresh",
                )
                .with(json!({ "method": method, "uncertain": true })));
            }
        };
        if response["ok"].as_bool() == Some(true) {
            return Ok(EngineOk { exit: response["exit"].as_i64().unwrap_or(0), result: response["result"].take() });
        }
        let error = &response["error"];
        Err(AppError {
            code: error["code"].as_str().unwrap_or("engine-failed").to_owned(),
            message: error["message"].as_str().unwrap_or("the engine refused the request").to_owned(),
            detail: json!({ "detail": error["detail"], "exit": error["exit"], "method": method }),
        })
    }

    pub fn shutdown(&self) {
        *self.connection.lock().unwrap() = None;
    }

    /// Ends an engine process that has nothing to answer and was not asked for this long; the next
    /// request starts one again. For the lanes that are needed now and then (issue #211): each
    /// holds some 70 MiB. True when it ended one.
    pub fn rest(&self, after: Duration) -> bool {
        // A request is entered in `pending` under this same lock, so none can be on its way.
        let mut guard = self.connection.lock().unwrap();
        let idle = guard.as_ref().is_some_and(|c| c.used.elapsed() >= after && c.pending.lock().unwrap().is_empty());
        if idle {
            *guard = None;
        }
        idle
    }

    /// Whether this client has a running engine process.
    #[cfg(test)]
    pub fn connected(&self) -> bool {
        self.connection.lock().unwrap().is_some()
    }
}

/// Fails closed: an engine that speaks another protocol, or is not the pinned release, is not used.
pub fn check_hello(hello: &Value) -> Result<()> {
    if hello["type"] != "hello" || hello["protocol"] != PROTOCOL {
        return Err(AppError::new("engine-protocol", "the bundled engine speaks another protocol; reinstall the application")
            .with(json!({ "expected": PROTOCOL, "found": hello["protocol"] })));
    }
    for (package, key) in [("@comforge/cli", "cli"), ("@comforge/dispatch", "dispatch")] {
        let want = pinned(package);
        if want.is_empty() || hello["versions"][key].as_str() != Some(want.as_str()) {
            return Err(AppError::new(
                "engine-version",
                "the bundled engine is not the release this application pins; reinstall the application",
            )
            .with(json!({ "package": package, "expected": want, "found": hello["versions"][key] })));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn fake(dir: &Path, script: &str) -> Launcher {
        let path = dir.join("engine.sh");
        std::fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700)).unwrap();
        Launcher { program: path, args: vec![], cwd: dir.to_path_buf(), env: vec![("PATH".into(), "/usr/bin:/bin".into())] }
    }

    fn hello_line() -> String {
        format!(
            r#"{{"type":"hello","protocol":"{PROTOCOL}","versions":{{"cli":"{}","dispatch":"{}"}},"methods":[]}}"#,
            pinned("@comforge/cli"),
            pinned("@comforge/dispatch")
        )
    }

    #[test]
    fn pins_come_from_the_application_manifest() {
        assert!(!pinned("@comforge/cli").is_empty());
        assert!(!pinned("@comforge/dispatch").is_empty());
        assert!(pinned("@comforge/cli").chars().next().unwrap().is_ascii_digit(), "an exact version, not a range");
    }

    #[test]
    fn answers_by_request_id_and_keeps_engine_refusals_typed() {
        let dir = tempfile::tempdir().unwrap();
        let script = format!(
            "echo '{}'\nwhile read -r line; do id=$(printf '%s' \"$line\" | sed 's/.*\"id\":\"\\([a-z0-9]*\\)\".*/\\1/')\ncase \"$line\" in *status*) echo \"{{\\\"id\\\":\\\"$id\\\",\\\"ok\\\":true,\\\"result\\\":{{\\\"paused\\\":false}},\\\"exit\\\":0}}\";; *) echo \"{{\\\"id\\\":\\\"$id\\\",\\\"ok\\\":false,\\\"error\\\":{{\\\"code\\\":\\\"not-found\\\",\\\"message\\\":\\\"no such job\\\",\\\"detail\\\":{{}},\\\"exit\\\":1}}}}\";; esac\ndone",
            hello_line()
        );
        let client = EngineClient::new(fake(dir.path(), &script));
        let ok = client.call("status", json!({}), Duration::from_secs(5)).unwrap();
        assert_eq!(ok.result["paused"], false);
        let refused = client.call("inspect", json!({}), Duration::from_secs(5)).unwrap_err();
        assert_eq!(refused.code, "not-found");
        assert_eq!(refused.detail["exit"], 1);
    }

    #[test]
    fn refuses_an_engine_with_another_protocol_or_version() {
        let dir = tempfile::tempdir().unwrap();
        let other =
            EngineClient::new(fake(dir.path(), r#"echo '{"type":"hello","protocol":"something/v9","versions":{}}'; cat >/dev/null"#));
        assert_eq!(other.call("status", json!({}), Duration::from_secs(5)).unwrap_err().code, "engine-protocol");
        let stale =
            format!(r#"echo '{{"type":"hello","protocol":"{PROTOCOL}","versions":{{"cli":"0.0.1","dispatch":"0.0.1"}}}}'; cat >/dev/null"#);
        let old = EngineClient::new(fake(dir.path(), &stale));
        assert_eq!(old.call("status", json!({}), Duration::from_secs(5)).unwrap_err().code, "engine-version");
    }

    #[test]
    fn whoever_waited_for_a_start_that_failed_is_told_with_it_and_a_later_request_tries_again() {
        let dir = tempfile::tempdir().unwrap();
        let starts = dir.path().join("starts");
        let mut client = EngineClient::new(fake(dir.path(), &format!("echo x >> {}; exec sleep 30", starts.display())));
        client.handshake = Duration::from_secs(2);
        let client = Arc::new(client);
        let began = Instant::now();
        let asking: Vec<_> = (0..4)
            .map(|_| {
                let c = client.clone();
                std::thread::spawn(move || c.call("status", json!({}), Duration::from_secs(5)).unwrap_err().code)
            })
            .collect();
        for a in asking {
            assert_eq!(a.join().unwrap(), "engine-handshake");
        }
        assert!(began.elapsed() < Duration::from_millis(3900), "one wait for all, not one each: {:?}", began.elapsed());
        assert_eq!(client.call("status", json!({}), Duration::from_secs(5)).unwrap_err().code, "engine-handshake");
        assert_eq!(std::fs::read_to_string(&starts).unwrap().lines().count(), 2);
    }

    #[test]
    fn a_silent_engine_is_a_timeout_marked_uncertain_and_is_not_retried() {
        let dir = tempfile::tempdir().unwrap();
        let count = dir.path().join("requests");
        let script = format!("echo '{}'\nwhile read -r line; do echo x >> {}; done", hello_line(), count.display());
        let client = EngineClient::new(fake(dir.path(), &script));
        let error = client.call("cancel", json!({}), Duration::from_millis(400)).unwrap_err();
        assert_eq!(error.code, "engine-timeout");
        assert_eq!(error.detail["uncertain"], true);
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(std::fs::read_to_string(&count).unwrap().lines().count(), 1, "sent exactly once");
    }

    #[test]
    fn an_idle_engine_rests_never_one_that_owes_an_answer_and_the_next_request_starts_it_again() {
        let dir = tempfile::tempdir().unwrap();
        let answer = r#"id=$(printf '%s' "$line" | sed 's/.*"id":"\([a-z0-9]*\)".*/\1/'); echo "{\"id\":\"$id\",\"ok\":true,\"result\":{},\"exit\":0}""#;
        let script = format!("echo '{}'\nwhile read -r line; do case \"$line\" in *slow*) sleep 1;; esac; {answer}; done", hello_line());
        let client = Arc::new(EngineClient::new(fake(dir.path(), &script)));
        assert!(!client.rest(Duration::ZERO), "there is none yet");
        client.call("status", json!({}), Duration::from_secs(5)).unwrap();
        assert!(!client.rest(Duration::from_secs(60)), "used a moment ago");
        let busy = client.clone();
        let slow = std::thread::spawn(move || busy.call("slow", json!({}), Duration::from_secs(10)));
        std::thread::sleep(Duration::from_millis(300));
        assert!(!client.rest(Duration::ZERO), "it owes an answer");
        assert!(slow.join().unwrap().is_ok());
        assert!(client.rest(Duration::ZERO));
        assert!(!client.connected());
        client.call("status", json!({}), Duration::from_secs(5)).unwrap();
        assert!(client.connected());
    }

    #[test]
    fn an_engine_that_exits_is_reported_at_once() {
        let dir = tempfile::tempdir().unwrap();
        let client = EngineClient::new(fake(dir.path(), &format!("echo '{}'\nread -r line\nexit 3", hello_line())));
        let started = std::time::Instant::now();
        let error = client.call("status", json!({}), Duration::from_secs(30)).unwrap_err();
        assert_eq!(error.code, "engine-lost");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn a_changed_added_or_missing_engine_file_refuses_the_engine() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::write(root.join("main.ts"), "export {};\n").unwrap();
        std::fs::write(root.join("node_modules/pkg/index.js"), "module.exports = 1;\n").unwrap();
        let manifest = json!({ "files": {
            "main.ts": sha256_hex(b"export {};\n"),
            "node_modules/pkg/index.js": sha256_hex(b"module.exports = 1;\n"),
        }})
        .to_string();
        std::fs::write(root.join("integrity.json"), &manifest).unwrap();
        let digest = sha256_hex(manifest.as_bytes());
        assert_eq!(verify_tree(root, &digest).unwrap(), 2);
        assert_eq!(verify_tree(root, "").unwrap_err().code, "engine-integrity");
        assert_eq!(verify_tree(root, &"0".repeat(64)).unwrap_err().code, "engine-integrity");
        std::fs::write(root.join("node_modules/pkg/index.js"), "module.exports = 2;\n").unwrap();
        assert!(verify_tree(root, &digest).unwrap_err().message.contains("was changed"));
        std::fs::write(root.join("node_modules/pkg/index.js"), "module.exports = 1;\n").unwrap();
        std::fs::write(root.join("node_modules/pkg/extra.js"), "").unwrap();
        assert!(verify_tree(root, &digest).unwrap_err().message.contains("not part of this build"));
        std::fs::remove_file(root.join("node_modules/pkg/extra.js")).unwrap();
        std::fs::remove_file(root.join("main.ts")).unwrap();
        assert!(verify_tree(root, &digest).unwrap_err().message.contains("missing"));
    }

    #[test]
    fn the_engine_environment_is_an_allowlist() {
        std::env::set_var("GH_TOKEN", format!("ghp_{}", "canary".repeat(6)));
        std::env::set_var("ANTHROPIC_API_KEY", "canary-model-key");
        let env = base_env(&["/opt/tools/bin".into(), "relative/bin".into(), "/a:/b".into()]);
        assert!(env.iter().all(|(k, _)| k != "GH_TOKEN" && k != "ANTHROPIC_API_KEY"));
        assert!(env.iter().all(|(_, v)| !v.contains("canary")));
        let path = &env.iter().find(|(k, _)| k == "PATH").unwrap().1;
        assert!(path.split(':').any(|d| d == "/opt/tools/bin"));
        assert!(path.split(':').all(|d| d.starts_with('/')), "no relative search directory");
        assert!(!path.contains("/a:/b:"));
    }
}
