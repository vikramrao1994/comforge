//! What the last run left when it stopped on a panic. The release profile aborts on a panic, so
//! without this record nothing but the operating system's crash report (stripped, with no message)
//! says what happened.
//!
//! The record holds only allowlisted, structured facts: a category chosen from a fixed list by
//! matching the panic against known shapes (never the panic's own text), the source location
//! relative to its crate (validated as `crate/src/file.rs:line`), the version and the time. No
//! message, thread name, path, repository, issue, job, output or credential is written. The file
//! is private (0600), created anew (a link at its name is removed, never followed), read only when
//! it is a small regular file, read once and removed. It leaves this computer only in a
//! diagnostics export the person writes themselves. The window says so once (Settings › Advanced).
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const SCHEMA: &str = "comforge-desktop-crash/v2";
const MAX_BYTES: u64 = 4096;

/// The categories a record may name, and the shapes of the panics that select them. Anything else
/// is "other". Matching reads the panic's text in memory; the text itself is never kept.
const CATEGORIES: &[(&str, &[&str])] = &[
    ("runtime-nesting", &["Cannot start a runtime from within a runtime"]),
    ("option-none", &["called `Option::unwrap()` on a `None` value"]),
    ("result-err", &["called `Result::unwrap()` on an `Err` value"]),
    ("lock-poisoned", &["PoisonError", "poisoned"]),
    ("index-out-of-bounds", &["index out of bounds", "out of range for slice", "byte index"]),
    ("arithmetic-overflow", &["with overflow", "divide by zero", "remainder with a divisor of zero"]),
    ("allocation", &["memory allocation", "capacity overflow"]),
];
pub const KNOWN: &[&str] =
    &["runtime-nesting", "option-none", "result-err", "lock-poisoned", "index-out-of-bounds", "arithmetic-overflow", "allocation", "other"];

/// Tests that panic on purpose hold this, so the hook test sees only its own panic.
#[cfg(test)]
pub static PANICS: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// The category of a panic's text: one of `KNOWN`.
pub fn category(message: &str) -> &'static str {
    CATEGORIES.iter().find(|(_, shapes)| shapes.iter().any(|s| message.contains(s))).map(|(c, _)| *c).unwrap_or("other")
}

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
    location.len() <= 160
        && !file.starts_with('/')
        && !file.contains("..")
        && file.ends_with(".rs")
        && file.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-/".contains(&b))
        && !line.is_empty()
        && line.len() <= 6
        && line.bytes().all(|b| b.is_ascii_digit())
}

/// Only the characters a time or a version can hold, bounded.
fn plain(text: &str, allowed: &[u8], limit: usize) -> Option<String> {
    (!text.is_empty() && text.len() <= limit && text.bytes().all(|b| b.is_ascii_digit() || allowed.contains(&b))).then(|| text.to_owned())
}

/// The record for one panic.
pub fn record(at: &str, version: &str, message: &str, location: Option<(&str, u32)>) -> Value {
    let location = location.map(|(file, line)| format!("{}:{line}", relative_location(file))).filter(|l| plain_location(l));
    json!({
        "schema": SCHEMA,
        "at": plain(at, b"-:TZ.", 40),
        "version": plain(version, b".", 20),
        "category": category(message),
        "location": location,
    })
}

/// Installs the hook: the record is written, then the default hook runs (it prints to stderr).
pub fn install(file: PathBuf) {
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = info.payload();
        let message =
            payload.downcast_ref::<&str>().copied().or_else(|| payload.downcast_ref::<String>().map(String::as_str)).unwrap_or("");
        let value = record(&crate::app::now_iso(), env!("CARGO_PKG_VERSION"), message, info.location().map(|l| (l.file(), l.line())));
        write(&file, &value);
        default(info);
    }));
}

/// Writes the record privately. Whatever is at its name (a file, a link) is removed first, then
/// the file is created exclusively: an exclusive create fails on any name that exists, a link
/// included, so a link planted in between is never followed.
pub fn write(file: &Path, value: &Value) {
    use std::io::Write;
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    // On a new profile nothing has made the application's folder yet: without it, nothing was kept.
    if let Some(folder) = file.parent().filter(|f| !f.exists()) {
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(folder);
    }
    let _ = std::fs::remove_file(file);
    if let Ok(mut out) = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(file) {
        let _ = out.write_all(value.to_string().as_bytes());
    }
}

/// The record the last run left, read once and removed. Only a small regular file is read (a
/// link is removed unread); only the fields this module writes, validated again, come back.
pub fn take(file: &Path) -> Option<Value> {
    let readable = std::fs::symlink_metadata(file).map(|m| m.file_type().is_file() && m.len() <= MAX_BYTES).unwrap_or(false);
    let text = readable.then(|| std::fs::read_to_string(file).ok()).flatten();
    let _ = std::fs::remove_file(file);
    let value: Value = serde_json::from_str(&text?).ok()?;
    if value["schema"] != SCHEMA {
        return None;
    }
    let category = value["category"].as_str().filter(|c| KNOWN.contains(c)).unwrap_or("other");
    Some(json!({
        "schema": SCHEMA,
        "at": value["at"].as_str().and_then(|t| plain(t, b"-:TZ.", 40)),
        "version": value["version"].as_str().and_then(|v| plain(v, b".", 20)),
        "category": category,
        "location": value["location"].as_str().filter(|l| plain_location(l)),
    }))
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
    }

    #[test]
    fn a_panic_becomes_a_known_category_and_never_its_text() {
        assert_eq!(category("Cannot start a runtime from within a runtime. This happens because…"), "runtime-nesting");
        assert_eq!(category("called `Option::unwrap()` on a `None` value"), "option-none");
        assert_eq!(category("called `Result::unwrap()` on an `Err` value: Os { code: 2 }"), "result-err");
        assert_eq!(category("index out of bounds: the len is 3 but the index is 7"), "index-out-of-bounds");
        // Adversarial text: a bare token, key=value, a person's name, a spaced path, an issue title.
        // Synthetic, and assembled from parts so the repository's disclosure scan sees no token or
        // home path in the source.
        let token = format!("{}{}", "gh", "p_0123456789abcdefABCDEF0123456789abcd");
        let spaced = format!("failed for Jane Doe at /{}/Jane Doe/My Projects/x", "Users");
        for hostile in [
            token.as_str(),
            "token=sk-live-secret password=hunter2",
            spaced.as_str(),
            "issue: Fix the importer for ACME Corp",
            "\u{1b}[31m\u{0}<script>",
        ] {
            let r = record("2026-12-20T08:58:43Z", "0.1.5", hostile, Some(("/w/app/src-tauri/src/main.rs", 12)));
            let text = r.to_string();
            assert_eq!(r["category"], "other", "{hostile}");
            for fragment in ["ghp_", "sk-live", "hunter2", "Jane", "Users", "ACME", "script", "\\u001b"] {
                assert!(!text.contains(fragment), "{fragment} leaked: {text}");
            }
            assert_eq!(r.as_object().unwrap().keys().cloned().collect::<Vec<_>>(), ["at", "category", "location", "schema", "version"]);
        }
    }

    #[test]
    fn a_record_is_read_once_and_removed_and_a_foreign_or_injected_file_is_reduced_to_known_facts() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("last-crash.json");
        write(
            &file,
            &record("2026-12-20T08:58:43Z", "0.1.3", "Cannot start a runtime from within a runtime", Some(("/a/b/tokio-1/src/x.rs", 7))),
        );
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        let taken = take(&file).unwrap();
        assert_eq!(
            taken,
            json!({ "schema": SCHEMA, "at": "2026-12-20T08:58:43Z", "version": "0.1.3", "category": "runtime-nesting", "location": "tokio-1/src/x.rs:7" })
        );
        assert!(!file.exists());
        assert!(take(&file).is_none());
        // Injected: extra fields, an unknown category, a path location, a script in the version.
        let injected = format!(
            r#"{{"schema":"comforge-desktop-crash/v2","at":"<b>now</b>","version":"0.1.5; rm -rf","category":"secret: {t}","location":"/{u}/a/src/x.rs:1","message":"{t}","thread":"me"}}"#,
            t = format!("{}{}", "gh", "p_abc"),
            u = "Users"
        );
        std::fs::write(&file, injected).unwrap();
        let taken = take(&file).unwrap();
        assert_eq!(taken, json!({ "schema": SCHEMA, "at": null, "version": null, "category": "other", "location": null }));
        // Older or foreign schemas, oversized files and non-JSON: removed, nothing returned.
        for text in [r#"{"schema":"comforge-desktop-crash/v1","message":"x"}"#.to_owned(), "x".repeat(10_000), "not json".to_owned()] {
            std::fs::write(&file, text).unwrap();
            assert!(take(&file).is_none());
            assert!(!file.exists());
        }
    }

    #[test]
    fn a_link_at_the_records_name_is_never_followed() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("precious.txt");
        std::fs::write(&target, "keep me").unwrap();
        let file = dir.path().join("last-crash.json");
        std::os::unix::fs::symlink(&target, &file).unwrap();
        // Reading: the link is removed unread; its target is untouched.
        assert!(take(&file).is_none());
        assert!(std::fs::symlink_metadata(&file).is_err());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "keep me");
        // Writing: a link planted at the name is replaced by a new private file, not written through.
        std::os::unix::fs::symlink(&target, &file).unwrap();
        write(&file, &record("2026-12-20T08:58:43Z", "0.1.5", "x", None));
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "keep me");
        assert!(std::fs::symlink_metadata(&file).unwrap().file_type().is_file());
    }

    #[test]
    fn the_hook_writes_a_record_for_a_panic_on_any_thread() {
        let _held = PANICS.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("last-crash.json");
        install(file.clone());
        let _ = std::thread::Builder::new()
            .name("worker".into())
            .spawn(|| panic!("a test panic holding ghp_secret in /tmp/a/b"))
            .unwrap()
            .join();
        let _ = std::panic::take_hook();
        let taken = take(&file).unwrap();
        assert_eq!(taken["category"], "other");
        assert!(taken.get("thread").is_none() && taken.get("message").is_none());
        assert!(!taken.to_string().contains("ghp_"));
        assert!(taken["location"].as_str().unwrap().starts_with("src/crashlog.rs:"));
    }
}
