//! The window's own failures, seen from outside it (issue #214). A page whose process ended, or that
//! no longer answers, cannot say so itself. This file decides what is done about it and keeps the
//! record; `main.rs` owns the toolkit and does it.
//!
//! What it does is load the page again, at most `RELOADS` times in `PERIOD`, then ask the person. A
//! page load only draws and reads: the dispatcher, its jobs, the engines and every control already
//! sent belong to this process and are not touched.
//!
//! A page is judged only while a person can be looking at it (visible, in front, not minimised) and
//! the computer did not just wake: the system suspends hidden pages, and a suspended page is not a
//! failed one.
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

/// How often the page is asked, and how long its answer may take.
pub const EVERY: Duration = Duration::from_secs(10);
pub const ANSWER: Duration = Duration::from_secs(5);
/// Unanswered in a row before the page counts as failed; and drawn empty in a row.
const MISSED: u32 = 3;
const EMPTY: u32 = 2;
const RELOADS: usize = 3;
const PERIOD: Duration = Duration::from_secs(600);
/// The page's own question: answered with the health module's facts, or null while it loads.
pub const QUESTION: &str = "typeof window.__studioHealth === 'function' ? window.__studioHealth() : null";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Seen {
    /// Not judged: hidden, behind another window, minimised.
    Away,
    /// Something is on the screen.
    Drawn,
    /// It answered, and nothing is on the screen.
    Empty,
    NoAnswer,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    Nothing,
    /// Load the page again after this long.
    Reload(Duration),
    /// Too often: the person decides.
    Ask,
}

/// The policy, over a clock the caller passes (time since the application started).
#[derive(Default)]
pub struct Recovery {
    reloads: Vec<Duration>,
    missed: u32,
    empty: u32,
    last: Option<Duration>,
    /// Asked, and nothing was drawn since: not asked twice for one failure.
    asked: bool,
    /// Only macOS reports the end of a page's process.
    /// The page's process is being ended by `end_page`: its end is this recovery's own, not a new one.
    #[cfg(any(target_os = "macos", test))]
    ending: bool,
}

impl Recovery {
    pub fn seen(&mut self, now: Duration, what: Seen) -> Step {
        // A gap between two looks: the computer slept. What was counted before it says nothing now.
        let woke = self.last.is_some_and(|l| now.saturating_sub(l) > EVERY * 3);
        self.last = Some(now);
        if woke {
            (self.missed, self.empty) = (0, 0);
        }
        match what {
            Seen::Away => (self.missed, self.empty) = (0, 0),
            Seen::Drawn => (self.missed, self.empty, self.asked) = (0, 0, false),
            Seen::Empty => (self.missed, self.empty) = (0, self.empty + 1),
            Seen::NoAnswer => self.missed += 1,
        }
        if self.missed >= MISSED || self.empty >= EMPTY {
            return self.failed(now);
        }
        Step::Nothing
    }

    /// The page's process ended: by itself, or because `end_page` ended it.
    #[cfg(any(target_os = "macos", test))]
    pub fn page_ended(&mut self, now: Duration) -> Step {
        if std::mem::take(&mut self.ending) {
            return Step::Reload(Duration::ZERO);
        }
        self.failed(now)
    }

    #[cfg(any(target_os = "macos", test))]
    pub fn ending(&mut self, ending: bool) {
        self.ending = ending;
    }

    /// The page's process ended, or it was judged failed.
    pub fn failed(&mut self, now: Duration) -> Step {
        (self.missed, self.empty) = (0, 0);
        self.reloads.retain(|r| now.saturating_sub(*r) < PERIOD);
        if self.reloads.len() < RELOADS {
            let wait = Duration::from_secs([0, 2, 10][self.reloads.len()]);
            self.reloads.push(now);
            return Step::Reload(wait);
        }
        if self.asked {
            return Step::Nothing;
        }
        self.asked = true;
        Step::Ask
    }

    /// The person chose to load it again: their choice starts a new count.
    pub fn chosen(&mut self) {
        self.reloads.clear();
        self.asked = false;
    }
}

/// Ends the process of a page that does not answer. Loading such a page again changes nothing: the
/// load waits for the process that hangs (seen in the packaged proof). WebKit then reports the end,
/// as it does for a crash. False when the web view does not name its process: then the caller loads
/// the page again, which is all that is left.
#[cfg(target_os = "macos")]
pub fn end_page(view: *mut std::ffi::c_void) -> bool {
    use objc2::{msg_send, runtime::AnyObject, sel};
    let view = view as *mut AnyObject;
    // SAFETY: the caller passes this window's WKWebView on the main thread. The getter is WebKit's own
    // but not documented, so it is called only when the object says it has it; it returns a pid.
    let pid: i32 = unsafe {
        let named: bool = !view.is_null() && msg_send![view, respondsToSelector: sel!(_webProcessIdentifier)];
        if named {
            msg_send![view, _webProcessIdentifier]
        } else {
            0
        }
    };
    crate::supervisor::end_process(pid)
}

const SCHEMA: &str = "comforge-studio-window-log/v1";
const KEEP: usize = 50;
const MAX_BYTES: u64 = 64 * 1024;
const EVENTS: &[&str] = &["page-ended", "no-answer", "empty", "reload", "asked", "chosen", "error"];

/// What happened to the window: the last `KEEP` events, in a private file of this computer. It
/// leaves it only in a diagnostics export the person writes. Every field is validated against what
/// the page may report (its health module): the page is not trusted to keep words out of it.
pub struct Log {
    file: PathBuf,
    entries: Mutex<Vec<Value>>,
}

fn word(value: &Value, limit: usize, more: &[u8]) -> Option<String> {
    let ok = |s: &&str| !s.is_empty() && s.len() <= limit && s.bytes().all(|b| b.is_ascii_alphanumeric() || more.contains(&b));
    value.as_str().filter(ok).map(str::to_owned)
}

fn entry(at: &str, version: &str, event: &str, page: &Value) -> Option<Value> {
    if !EVENTS.contains(&event) {
        return None;
    }
    Some(json!({
        "at": word(&json!(at), 40, b"-:."),
        "version": word(&json!(version), 20, b"."),
        "event": event,
        "source": word(&page["source"], 20, b""),
        "error": word(&page["error"], 40, b""),
        "component": word(&page["component"], 60, b"_"),
        "where": word(&page["where"], 110, b"._-:"),
        "route": word(&page["route"], 20, b""),
    }))
}

impl Log {
    pub fn open(file: PathBuf) -> Self {
        let small = std::fs::symlink_metadata(&file).is_ok_and(|m| m.file_type().is_file() && m.len() <= MAX_BYTES);
        let read = small.then(|| std::fs::read_to_string(&file).ok()).flatten().and_then(|t| serde_json::from_str::<Value>(&t).ok());
        let known = read.filter(|v| v["schema"] == SCHEMA).and_then(|v| v["entries"].as_array().cloned()).unwrap_or_default();
        let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
        let entries =
            known.iter().rev().take(KEEP).rev().filter_map(|e| entry(&text(&e["at"]), &text(&e["version"]), &text(&e["event"]), e));
        Self { file, entries: Mutex::new(entries.collect()) }
    }

    pub fn add(&self, event: &str, page: &Value) {
        self.add_at(&crate::app::now_iso(), event, page);
    }

    fn add_at(&self, at: &str, event: &str, page: &Value) {
        let Some(new) = entry(at, env!("CARGO_PKG_VERSION"), event, page) else { return };
        let mut entries = self.entries.lock().unwrap_or_else(|e| e.into_inner());
        // The page reports what it remembers at every look: each error is written once.
        if event == "error" && entries.contains(&new) {
            return;
        }
        entries.push(new);
        let extra = entries.len().saturating_sub(KEEP);
        entries.drain(..extra);
        crate::crashlog::write(&self.file, &json!({ "schema": SCHEMA, "entries": *entries }));
    }

    pub fn entries(&self) -> Value {
        json!(*self.entries.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Reads one answer of the page: what is seen, and the errors it remembers, each with its time.
    pub fn answer(&self, text: &str) -> Seen {
        // The web view hands a value over as JSON, or as the JSON of a string that is JSON.
        let value: Value = serde_json::from_str(text).unwrap_or(Value::Null);
        let value = value.as_str().and_then(|s| serde_json::from_str(s).ok()).unwrap_or(value);
        for error in value["errors"].as_array().into_iter().flatten().take(10) {
            self.add_at(error["at"].as_str().unwrap_or_default(), "error", error);
        }
        // Null: the page is still loading its code. For as long as that lasts, nothing is drawn by it.
        if value["drawn"] == true {
            Seen::Drawn
        } else {
            Seen::Empty
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const fn s(n: u64) -> Duration {
        Duration::from_secs(n)
    }

    #[test]
    fn a_page_whose_process_ended_is_loaded_again_with_growing_waits_then_the_person_is_asked_once() {
        let mut r = Recovery::default();
        assert_eq!(r.failed(s(1)), Step::Reload(s(0)));
        assert_eq!(r.failed(s(2)), Step::Reload(s(2)));
        assert_eq!(r.failed(s(5)), Step::Reload(s(10)));
        assert_eq!(r.failed(s(16)), Step::Ask);
        for t in 17..60 {
            assert_eq!(r.failed(s(t)), Step::Nothing);
        }
        r.chosen();
        assert_eq!(r.failed(s(61)), Step::Reload(s(0)));
        // The count is of the last ten minutes: an old failure is not held against a new one.
        let mut r = Recovery::default();
        for t in 0..3 {
            r.failed(s(t));
        }
        assert_eq!(r.failed(s(700)), Step::Reload(s(0)));
    }

    #[test]
    fn a_page_that_does_not_answer_or_is_empty_is_judged_only_after_several_looks_in_a_row() {
        let mut r = Recovery::default();
        let mut t = 0;
        let mut look = |r: &mut Recovery, what| {
            t += 10;
            r.seen(s(t), what)
        };
        assert_eq!(look(&mut r, Seen::NoAnswer), Step::Nothing);
        assert_eq!(look(&mut r, Seen::NoAnswer), Step::Nothing);
        assert_eq!(look(&mut r, Seen::Drawn), Step::Nothing);
        assert_eq!(look(&mut r, Seen::NoAnswer), Step::Nothing);
        assert_eq!(look(&mut r, Seen::NoAnswer), Step::Nothing);
        assert_eq!(look(&mut r, Seen::NoAnswer), Step::Reload(s(0)));
        assert_eq!(look(&mut r, Seen::Empty), Step::Nothing);
        assert_eq!(look(&mut r, Seen::Empty), Step::Reload(s(2)));
    }

    #[test]
    fn ending_a_page_that_hangs_is_one_recovery_not_two() {
        let mut r = Recovery::default();
        assert_eq!(r.failed(s(1)), Step::Reload(s(0)));
        r.ending(true);
        assert_eq!(r.page_ended(s(1)), Step::Reload(s(0)));
        assert_eq!(r.page_ended(s(2)), Step::Reload(s(2)), "the next end is a failure of its own");
    }

    #[test]
    fn a_hidden_window_and_a_computer_that_slept_are_not_failures() {
        let mut r = Recovery::default();
        for t in 0..100 {
            let what = if t % 3 == 2 { Seen::Away } else { Seen::NoAnswer };
            assert_eq!(r.seen(s(t * 10), what), Step::Nothing);
        }
        // Two unanswered looks, eight hours of sleep, one more: the count starts again.
        let mut r = Recovery::default();
        r.seen(s(10), Seen::NoAnswer);
        r.seen(s(20), Seen::NoAnswer);
        assert_eq!(r.seen(s(28_820), Seen::NoAnswer), Step::Nothing);
        assert_eq!(r.seen(s(28_830), Seen::NoAnswer), Step::Nothing);
        assert_eq!(r.seen(s(28_840), Seen::NoAnswer), Step::Reload(s(0)));
    }

    #[test]
    fn the_log_keeps_the_last_events_across_runs_in_a_private_file_and_no_words_of_the_page() {
        let dir = tempfile::tempdir().unwrap();
        // A new profile: the application's folder is not there yet.
        let file = dir.path().join("new/window-health.json");
        let log = Log::open(file.clone());
        let error = json!({ "at": "2026-12-22T12:00:00.000Z", "source": "draw", "error": "TypeError", "component": "App",
            "where": "index-BF_6.js:12:345", "route": "inbox", "message": "for Jane Doe" });
        let page = json!({ "drawn": false, "errors": [error] }).to_string();
        assert_eq!(log.answer(&page), Seen::Empty);
        assert_eq!(log.answer(&page), Seen::Empty);
        assert_eq!(log.entries().as_array().unwrap().len(), 1, "one error is written once");
        // Assembled, so that the source holds no home path itself.
        let path = format!("/{}/jane/x", "Users");
        let hostile = json!({ "drawn": true, "errors": [{ "at": "now <b>", "error": "Jane Doe", "where": path, "route": "a b" }] });
        // As WKWebView may hand it over: the JSON of a JSON string.
        assert_eq!(log.answer(&json!(hostile.to_string()).to_string()), Seen::Drawn);
        assert_eq!(log.answer("null"), Seen::Empty);
        assert!(!log.entries().to_string().contains("ane"), "{}", log.entries());
        for _ in 0..80 {
            log.add("reload", &Value::Null);
        }
        log.add("anything", &Value::Null);
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        let again = Log::open(file.clone());
        assert_eq!(again.entries().as_array().unwrap().len(), KEEP);
        assert_eq!(again.entries(), log.entries());
        std::fs::write(&file, "x".repeat(MAX_BYTES as usize + 1)).unwrap();
        assert_eq!(Log::open(file).entries(), json!([]));
    }
}
