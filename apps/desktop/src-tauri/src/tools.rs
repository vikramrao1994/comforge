//! The one place the application runs an external tool (git, gh, an agent client): a fixed
//! program with fixed arguments, no shell, a clean environment and a time bound. The engine's
//! own process is the engine client's, and the runtime's is the supervisor's.
use crate::engine::base_env;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

/// Runs a fixed program with fixed arguments, without a shell, within a bound.
pub fn run_bounded(mut command: Command, limit: Duration) -> Option<(bool, String)> {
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

pub fn tool(extra_path: &[String], program: &str, args: &[&str], cwd: Option<&Path>, limit: Duration) -> Option<(bool, String)> {
    let mut c = Command::new(program);
    c.args(args).env_clear();
    for (k, v) in base_env(extra_path) {
        c.env(k, v);
    }
    c.env("GIT_TERMINAL_PROMPT", "0").env("GH_PROMPT_DISABLED", "1").env("GH_NO_UPDATE_NOTIFIER", "1");
    if let Some(dir) = cwd {
        c.current_dir(dir);
    }
    run_bounded(c, limit)
}

/// Git in a checkout that is not trusted: no hooks, no file monitor, no prompt.
pub fn git(extra_path: &[String], checkout: &Path, args: &[&str]) -> Option<String> {
    let mut full = vec!["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
    full.extend_from_slice(args);
    tool(extra_path, "git", &full, Some(checkout), Duration::from_secs(10)).filter(|r| r.0).map(|r| r.1)
}
