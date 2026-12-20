//! What the last run left when it stopped on a panic. The release profile aborts on a panic, so
//! without this record nothing but the operating system's crash report (stripped, with no message)
//! says what happened. The record is small and sanitized: the panic's message with every word that
//! holds a path separator (a path, an `owner/repo`) or starts with `~` replaced, bounded to 300
//! characters; the source location relative to its crate; the thread's name; the version and the
//! time. Panic messages are this program's own text and are written to name no secret or issue
//! text, but a message is not proven free of every identifier: the record stays on this computer
//! and leaves it only in a diagnostics export the person chooses to write. The next start reads it
//! once, removes it, and the window says so (Settings › Advanced, and a notice).
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MESSAGE_LIMIT: usize = 300;

/// Tests that panic on purpose hold this, so the hook test sees only its own panic.
#[cfg(test)]
pub static PANICS: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// A path's last `crate/src/…` part ("tokio-1.47.1/src/runtime/park.rs"), or its file name.
pub fn relative_location(file: &str) -> String {
    let parts: Vec<&str> = file.split(['/', '\\']).filter(|p| !p.is_empty()).collect();
    match parts.iter().rposition(|p| *p == "src") {
        Some(at) if at > 0 => parts[at - 1..].join("/"),
        Some(at) => parts[at..].join("/"),
        None => parts.last().map(|s| (*s).to_owned()).unwrap_or_default(),
    }
}

/// A location as the hook writes it: a relative `crate/src/file.rs:line`, nothing else.
fn plain_location(location: &str) -> bool {
    let Some((file, line)) = location.rsplit_once(':') else { return false };
    location.len() <= 200
        && !file.starts_with('/')
        && !file.contains("..")
        && !file.is_empty()
        && file.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-/".contains(&b))
        && !line.is_empty()
        && line.bytes().all(|b| b.is_ascii_digit())
}

/// A panic's message as plain, bounded text with every path-like word replaced.
pub fn sanitize(message: &str) -> String {
    let words: Vec<String> = message
        .split_whitespace()
        .map(|w| if w.contains(['/', '\\']) || w.starts_with('~') { "[path]".to_owned() } else { w.to_owned() })
        .collect();
    words.join(" ").chars().filter(|c| !c.is_control()).take(MESSAGE_LIMIT).collect()
}

/// The record for one panic.
pub fn record(at: &str, version: &str, thread: Option<&str>, message: &str, location: Option<(&str, u32)>) -> Value {
    json!({
        "schema": "comforge-desktop-crash/v1",
        "at": at,
        "version": version,
        "thread": thread.map(sanitize),
        "message": sanitize(message),
        "location": location.map(|(file, line)| format!("{}:{line}", relative_location(file))),
    })
}

/// Installs the hook: the record is written, then the default hook runs (it prints to stderr).
pub fn install(file: PathBuf) {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = info.payload();
        let message = payload
            .downcast_ref::<&str>()
            .map(|s| (*s).to_owned())
            .or_else(|| payload.downcast_ref::<String>().cloned())
            .unwrap_or_default();
        let thread = std::thread::current();
        let value = record(
            &crate::app::now_iso(),
            env!("CARGO_PKG_VERSION"),
            thread.name(),
            &message,
            info.location().map(|l| (l.file(), l.line())),
        );
        write(&file, &value);
        default(info);
    }));
}

fn write(file: &Path, value: &Value) {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(mut out) = std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(file) {
        let _ = out.write_all(value.to_string().as_bytes());
    }
}

/// The record the last run left, read once and removed. Anything that is not a record is removed
/// and ignored.
pub fn take(file: &Path) -> Option<Value> {
    // Read at most a few kilobytes, and remove the file whatever it holds: a record is said once.
    let small = std::fs::metadata(file).map(|m| m.len() <= 8192).unwrap_or(false);
    let text = small.then(|| std::fs::read_to_string(file).ok()).flatten();
    let _ = std::fs::remove_file(file);
    let text = text?;
    let value: Value = serde_json::from_str(&text).ok()?;
    (value["schema"] == "comforge-desktop-crash/v1").then(|| {
        // Only the fields this module writes, sanitized again: the file is not trusted.
        record(
            &sanitize(&value["at"].as_str().unwrap_or("").chars().take(40).collect::<String>()),
            &sanitize(&value["version"].as_str().unwrap_or("").chars().take(40).collect::<String>()),
            value["thread"].as_str(),
            value["message"].as_str().unwrap_or(""),
            None,
        )
        .as_object()
        .cloned()
        .map(|mut o| {
            o.insert(
                "location".into(),
                value["location"].as_str().filter(|l| plain_location(l)).map(|l| Value::String(l.to_owned())).unwrap_or(Value::Null),
            );
            Value::Object(o)
        })
        .unwrap_or(Value::Null)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn locations_are_relative_to_their_crate() {
        assert_eq!(
            relative_location("/opt/runner/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/tokio-1.47.1/src/runtime/scheduler/mod.rs"),
            "tokio-1.47.1/src/runtime/scheduler/mod.rs"
        );
        assert_eq!(relative_location("src/main.rs"), "src/main.rs");
        assert_eq!(relative_location("/srv/build/work/comforge/apps/desktop/src-tauri/src/main.rs"), "src-tauri/src/main.rs");
        assert_eq!(relative_location("main.rs"), "main.rs");
    }

    #[test]
    fn messages_lose_paths_control_characters_and_length() {
        let m = sanitize("could not open /var/someone/Library/Application Support/x.json: denied\u{1b}[31m ~/secret");
        assert!(!m.contains("/var"), "{m}");
        assert!(!m.contains("~/secret"), "{m}");
        assert!(!m.contains('\u{1b}'));
        assert!(m.contains("[path]"));
        assert_eq!(sanitize(&"x".repeat(1000)).chars().count(), MESSAGE_LIMIT);
        assert_eq!(
            sanitize("Cannot start a runtime from within a runtime. This happens because a function attempted to block the current thread while the thread is being used to drive asynchronous tasks."),
            "Cannot start a runtime from within a runtime. This happens because a function attempted to block the current thread while the thread is being used to drive asynchronous tasks."
        );
    }

    #[test]
    fn a_record_is_read_once_and_removed_and_a_foreign_file_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("last-crash.json");
        let value =
            record("2026-12-20T08:58:43Z", "0.1.3", Some("tokio-runtime-worker"), "boom at /var/x/y/z", Some(("/a/b/tokio-1/src/x.rs", 7)));
        write(&file, &value);
        let taken = take(&file).unwrap();
        assert_eq!(taken["version"], "0.1.3");
        assert_eq!(taken["location"], "tokio-1/src/x.rs:7");
        assert_eq!(taken["message"], "boom at [path]");
        assert!(!file.exists());
        assert!(take(&file).is_none());
        std::fs::write(&file, r#"{"schema":"something-else","message":"x"}"#).unwrap();
        assert!(take(&file).is_none());
        assert!(!file.exists());
        std::fs::write(&file, r#"{"schema":"comforge-desktop-crash/v1","message":"m","location":"/var/x/src/a.rs:1"}"#).unwrap();
        assert!(take(&file).unwrap()["location"].is_null());
        // A repository slug and a path with spaces lose every part that holds a separator.
        assert_eq!(
            sanitize("refused for example/widgets at /var/Jane Doe/proj"),
            "refused for [path] at [path] Doe/proj".replace("Doe/proj", "[path]")
        );
        // An oversized file is not read, and is removed.
        std::fs::write(&file, "x".repeat(10_000)).unwrap();
        assert!(take(&file).is_none());
        assert!(!file.exists());
        std::fs::write(&file, "not json").unwrap();
        assert!(take(&file).is_none());
    }

    #[test]
    fn the_hook_writes_a_record_for_a_panic_on_any_thread() {
        let _held = PANICS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("last-crash.json");
        install(file.clone());
        let _ = std::thread::Builder::new().name("worker".into()).spawn(|| panic!("a test panic in /private/tmp/a/b")).unwrap().join();
        let _ = std::panic::take_hook();
        let taken = take(&file).unwrap();
        assert_eq!(taken["thread"], "worker");
        assert_eq!(taken["message"], "a test panic in [path]");
        assert!(taken["location"].as_str().unwrap().starts_with("src/crashlog.rs:"));
    }
}
