//! The one place the application runs an external tool (git, gh, an agent client): a fixed
//! program with fixed arguments, no shell, a clean environment and a time bound. The engine's
//! own process is the engine client's, and the runtime's is the supervisor's.
use crate::engine::base_env;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;

/// A tool's exit and output. `whole`: the output was read to its end.
#[derive(Debug)]
pub struct Answer {
    pub code: Option<i32>,
    pub out: String,
    pub whole: bool,
}

const MOST_OUTPUT: u64 = 64 * 1024;

/// Runs a fixed program with fixed arguments, without a shell, within a bound.
pub fn run_bounded(command: Command, limit: Duration) -> Option<(bool, String)> {
    answer(command, limit).map(|a| (a.code == Some(0), a.out.trim().to_owned()))
}

pub fn answer(mut command: Command, limit: Duration) -> Option<Answer> {
    use std::io::Read;
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let end = std::time::Instant::now() + limit;
    // Looked at soon and then less often: a question to git is answered in a few milliseconds.
    let mut pause = Duration::from_millis(2);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut bytes = Vec::new();
                let read = child.stdout.take().map(|s| s.take(MOST_OUTPUT + 1).read_to_end(&mut bytes));
                let text = String::from_utf8(bytes);
                let whole = matches!(read, Some(Ok(n)) if n as u64 <= MOST_OUTPUT) && text.is_ok();
                let out = text.unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned());
                return Some(Answer { code: status.code(), out, whole });
            }
            Ok(None) if std::time::Instant::now() < end => {
                std::thread::sleep(pause);
                pause = (pause * 2).min(Duration::from_millis(40));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
}

pub fn tool(extra_path: &[String], program: &str, args: &[&str], cwd: Option<&Path>, limit: Duration) -> Option<(bool, String)> {
    run_bounded(command(extra_path, program, args, cwd), limit)
}

fn command(extra_path: &[String], program: &str, args: &[&str], cwd: Option<&Path>) -> Command {
    let mut c = Command::new(program);
    c.args(args).env_clear();
    for (k, v) in base_env(extra_path) {
        c.env(k, v);
    }
    // A partial clone is never completed from its remote by a look at it.
    c.env("GIT_NO_LAZY_FETCH", "1");
    c.env("GIT_TERMINAL_PROMPT", "0").env("GH_PROMPT_DISABLED", "1").env("GH_NO_UPDATE_NOTIFIER", "1");
    if let Some(dir) = cwd {
        c.current_dir(dir);
    }
    c
}

/// The same Git, with its exit and its whole output: for a question whose failure must not read as "no".
pub fn git_answer(extra_path: &[String], checkout: &Path, args: &[&str]) -> Option<Answer> {
    let mut full = vec!["-c", "core.hooksPath=/dev/null"];
    full.extend_from_slice(args);
    answer(command(extra_path, "git", &full, Some(checkout)), Duration::from_secs(10))
}

/// Git in a checkout that is not trusted: no hooks, no file monitor, no prompt.
pub fn git(extra_path: &[String], checkout: &Path, args: &[&str]) -> Option<String> {
    let mut full = vec!["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];
    full.extend_from_slice(args);
    tool(extra_path, "git", &full, Some(checkout), Duration::from_secs(10)).filter(|r| r.0).map(|r| r.1)
}

/// The GitHub CLI's own browser sign-in, started from the application: the one-time code it
/// prints, and the outcome once the person has finished on github.com (or the bound passed).
pub struct DeviceLogin {
    pub code: String,
    pub done: std::sync::mpsc::Receiver<bool>,
}

/// `<program> auth login --web` with a clean environment: the code is read from its output, an
/// Enter lets it open the sign-in page in the default browser, and it then waits — bounded — for
/// the person. The token is written to the GitHub CLI's own store; it never passes through here.
pub fn device_login(extra_path: &[String], program: &str, limit: Duration) -> Option<DeviceLogin> {
    use std::io::{BufRead, BufReader, Read, Write};
    use std::sync::mpsc;
    let mut command = Command::new(program);
    command.args(["auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web"]).env_clear();
    for (k, v) in base_env(extra_path) {
        command.env(k, v);
    }
    command.env("GH_NO_UPDATE_NOTIFIER", "1");
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().ok()?;
    let (code_tx, code_rx) = mpsc::channel();
    let streams: [Box<dyn Read + Send>; 2] = [Box::new(child.stderr.take()?), Box::new(child.stdout.take()?)];
    for stream in streams {
        let tx = code_tx.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stream).lines().map_while(std::result::Result::ok).take(200) {
                if let Some(code) = one_time_code(&line) {
                    let _ = tx.send(code);
                }
            }
        });
    }
    // Only the readers hold a sender now: when the CLI ends without a code, the wait ends too.
    drop(code_tx);
    let Ok(code) = code_rx.recv_timeout(Duration::from_secs(20)) else {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(b"\n");
    }
    let (tx, done) = mpsc::channel();
    std::thread::spawn(move || {
        let end = std::time::Instant::now() + limit;
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    let _ = tx.send(status.success());
                    return;
                }
                Ok(None) if std::time::Instant::now() < end => std::thread::sleep(Duration::from_millis(200)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = tx.send(false);
                    return;
                }
            }
        }
    });
    Some(DeviceLogin { code, done })
}

/// The code in "! First copy your one-time code: ABCD-1234", and nothing else.
pub fn one_time_code(line: &str) -> Option<String> {
    let at = line.find("one-time code:")? + "one-time code:".len();
    let code: String = line[at..].trim().chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    (code.len() == 9 && code.as_bytes()[4] == b'-').then_some(code)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn fake(dir: &Path, body: &str) -> String {
        let file = dir.join("gh");
        std::fs::write(&file, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        file.to_string_lossy().into_owned()
    }

    #[test]
    fn the_code_is_read_from_the_cli_and_the_outcome_follows_the_person() {
        let dir = tempfile::tempdir().unwrap();
        let gh = fake(dir.path(), "echo '! First copy your one-time code: AB12-CD34' >&2\nread line\nsleep 0.2\nexit 0");
        let login = device_login(&[], &gh, Duration::from_secs(5)).expect("a code");
        assert_eq!(login.code, "AB12-CD34");
        assert_eq!(login.done.recv_timeout(Duration::from_secs(5)), Ok(true));
    }

    #[test]
    fn no_code_or_no_finish_is_a_failure_not_a_hang() {
        let dir = tempfile::tempdir().unwrap();
        assert!(device_login(&[], &fake(dir.path(), "echo nothing; exit 1"), Duration::from_secs(5)).is_none());
        let gh = fake(dir.path(), "echo 'one-time code: ZZ99-YY88'\nread line\nsleep 30");
        let login = device_login(&[], &gh, Duration::from_millis(300)).expect("a code");
        assert_eq!(login.done.recv_timeout(Duration::from_secs(5)), Ok(false));
        assert_eq!(one_time_code("one-time code: 1234"), None);
        assert_eq!(one_time_code("code: AB12-CD34"), None);
    }
}
