//! The packaged proof's driver (issue #208 R2), compiled only with `--features proof`: no release
//! or CI build enables it, and scripts/release.test.ts holds the workflow to that. It runs one
//! journey script in the packaged application's own window, answers its requests for a snapshot of
//! that window, and writes what the journey saw. Everything the journey touches (the window, its
//! policy, the bridge, the engine, the network) is the packaged application's; only the person's
//! clicks and the save dialog's answer are the script's. See scripts/packaged-proof.ts.
use std::path::PathBuf;
use std::sync::mpsc::channel;
use std::time::{Duration, Instant};

/// The application's window, as `main.rs` hands it over: this file names no toolkit type.
pub trait ProofWindow: Send + 'static {
    /// Runs a script in the page.
    fn run(&self, script: String);
    /// Evaluates an expression in the page; the answer is JSON text.
    fn ask(&self, expression: &str, answer: Box<dyn Fn(String) + Send>) -> bool;
    /// Runs `f` on the main thread with the native web view.
    fn native(&self, f: Box<dyn FnOnce(*mut std::ffi::c_void) + Send>) -> bool;
    /// Brings the window in front, or minimises it.
    fn front(&self, front: bool);
}

fn folder() -> Option<PathBuf> {
    std::env::var_os("COMFORGE_STUDIO_PROOF").map(PathBuf::from).filter(|p| p.is_absolute())
}

/// Notes when a native step of the start was reached, in epoch milliseconds, for scripts/perf.ts.
pub fn mark(step: &str) {
    use std::io::Write;
    let Some(file) = folder().filter(|d| d.join("probe").exists()).map(|d| d.join("marks")) else { return };
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_micros()).unwrap_or(0) as f64 / 1000.0;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(f, "{step} {at}");
    }
}

/// The performance probe (issue #211, scripts/perf.ts): only when the run asks for it.
pub fn probe() -> Option<String> {
    folder().filter(|d| d.join("probe").exists()).map(|_| include_str!("probe.js").to_owned())
}

/// Whether the window counts as looked at: the proof says so in a file and takes nobody's focus.
pub fn in_view() -> bool {
    folder().is_some_and(|d| d.join("in-view").exists())
}

/// Where a save goes instead of asking: the journey's own folder, under the suggested name.
pub fn save_to(suggested: &str) -> Option<PathBuf> {
    let dir = folder()?.join("saved");
    std::fs::create_dir_all(&dir).ok()?;
    Some(dir.join(suggested))
}

#[cfg(target_os = "macos")]
fn snapshot(window: &impl ProofWindow, to: PathBuf) -> bool {
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, rc::Retained};
    let (tx, rx) = channel::<bool>();
    let asked = window.native(Box::new(move |view| {
        let view = view as *mut AnyObject;
        let done = block2::RcBlock::new(move |image: *mut AnyObject, _error: *mut AnyObject| {
            // SAFETY: WebKit calls this once, on the main thread, with an NSImage or nil.
            let ok = !image.is_null()
                && unsafe {
                    let tiff: Option<Retained<AnyObject>> = msg_send![image, TIFFRepresentation];
                    tiff.is_some_and(|data| {
                        let bytes: *const u8 = msg_send![&*data, bytes];
                        let length: usize = msg_send![&*data, length];
                        std::fs::write(&to, std::slice::from_raw_parts(bytes, length)).is_ok()
                    })
                };
            let _ = tx.send(ok);
        });
        // SAFETY: `view` is this window's WKWebView; a nil configuration means the visible part.
        unsafe {
            let _: () = msg_send![view, takeSnapshotWithConfiguration: std::ptr::null::<AnyObject>(), completionHandler: &*done];
        }
    }));
    asked && rx.recv_timeout(Duration::from_secs(10)).unwrap_or(false)
}
#[cfg(not(target_os = "macos"))]
fn snapshot(_: &impl ProofWindow, _: PathBuf) -> bool {
    false
}

/// The page's own process, so the proof can end it from outside.
#[cfg(target_os = "macos")]
fn page_process(window: &impl ProofWindow) -> i32 {
    let (tx, rx) = channel::<i32>();
    let _ = window.native(Box::new(move |view| {
        let view = view as *mut objc2::runtime::AnyObject;
        // SAFETY: this window's WKWebView, on the main thread; the getter takes nothing.
        let _ = tx.send(unsafe { objc2::msg_send![view, _webProcessIdentifier] });
    }));
    rx.recv_timeout(Duration::from_secs(5)).unwrap_or(0)
}
#[cfg(not(target_os = "macos"))]
fn page_process(_: &impl ProofWindow) -> i32 {
    0
}

/// Draws although the window is covered.
fn always_draw(window: &impl ProofWindow) {
    // A covered window's animation frames stop; this one is asked to draw all the same, so it
    // needs neither the focus nor the front. (A locked screen still draws nothing.)
    #[cfg(target_os = "macos")]
    let _ = window.native(Box::new(|view| {
        let view = view as *mut objc2::runtime::AnyObject;
        // SAFETY: this window's WKWebView, on the main thread; the setter exists since macOS 11.
        unsafe {
            let _: () = objc2::msg_send![view, _setWindowOcclusionDetectionEnabled: false];
        }
    }));
    // WebKit remembers what it saw when the window opened, which may be behind others or on another
    // desktop. Hiding and showing the view makes it look again.
    #[cfg(target_os = "macos")]
    {
        std::thread::sleep(Duration::from_millis(1200));
        let _ = window.native(Box::new(|view| {
            let view = view as *mut objc2::runtime::AnyObject;
            // SAFETY: NSView's own setter, on the main thread.
            unsafe {
                let _: () = objc2::msg_send![view, setHidden: true];
                let _: () = objc2::msg_send![view, setHidden: false];
            }
        }));
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window;
}

/// The recovery proof (issue #214, scripts/recovery-proof.ts): commands from a file, one at a time,
/// because a script in the page does not outlive the page. `ask-N.json` in, `answer-N.json` out.
fn obey(window: impl ProofWindow, dir: PathBuf, quit: impl FnOnce()) {
    always_draw(&window);
    // The application ends itself when nobody asks it to: after a quarter of an hour, or after the
    // seconds the run names (a soak).
    let seconds = std::fs::read_to_string(dir.join("obey")).ok().and_then(|t| t.trim().parse().ok()).unwrap_or(900);
    let end = Instant::now() + Duration::from_secs(seconds);
    let mut n = 1;
    while Instant::now() < end {
        std::thread::sleep(Duration::from_millis(50));
        let Ok(text) = std::fs::read_to_string(dir.join(format!("ask-{n}.json"))) else { continue };
        let Ok(ask) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
        let value = ask["value"].as_str().unwrap_or_default().to_owned();
        let answer = match ask["do"].as_str().unwrap_or_default() {
            "run" => {
                window.run(value);
                serde_json::json!(true)
            }
            "page" => {
                let (tx, rx) = channel();
                let asked = window.ask(
                    &value,
                    Box::new(move |a| {
                        let _ = tx.send(a);
                    }),
                );
                let got = asked.then(|| rx.recv_timeout(Duration::from_secs(4)).ok()).flatten();
                got.map_or(serde_json::json!("no-answer"), |a| serde_json::from_str(&a).unwrap_or(serde_json::json!(a)))
            }
            "snapshot" => serde_json::json!(snapshot(&window, dir.join(format!("{value}.tiff")))),
            "process" => serde_json::json!(page_process(&window)),
            "front" => {
                window.front(value != "no");
                serde_json::json!(true)
            }
            "quit" => break,
            _ => serde_json::Value::Null,
        };
        let part = dir.join(format!("answer-{n}.part"));
        if std::fs::write(&part, serde_json::json!({ "answer": answer }).to_string()).is_ok() {
            let _ = std::fs::rename(part, dir.join(format!("answer-{n}.json")));
        }
        n += 1;
    }
    quit();
}

pub fn drive(window: impl ProofWindow, quit: impl FnOnce() + Send + 'static) {
    let Some(dir) = folder() else { return };
    if dir.join("obey").exists() {
        std::thread::spawn(move || obey(window, dir, quit));
        return;
    }
    let Ok(script) = std::fs::read_to_string(dir.join("journey.js")) else { return };
    std::thread::spawn(move || {
        always_draw(&window);
        std::thread::sleep(Duration::from_secs(3));
        window.run(script);
        let end = Instant::now() + Duration::from_secs(420);
        let mut last = String::new();
        while Instant::now() < end {
            std::thread::sleep(Duration::from_millis(100));
            let (tx, rx) = channel();
            let asked = window.ask(
                "JSON.stringify(window.__proof || null)",
                Box::new(move |answer| {
                    let _ = tx.send(answer);
                }),
            );
            let Some(answer) = asked.then(|| rx.recv_timeout(Duration::from_secs(5)).ok()).flatten() else { continue };
            // The callback's text is the JSON of a string that is itself JSON.
            let text = serde_json::from_str::<String>(&answer).unwrap_or(answer);
            let Ok(state) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
            last = text;
            if let Some(name) = state["snap"].as_str().filter(|n| n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')) {
                let ok = snapshot(&window, dir.join(format!("{name}.tiff")));
                window.run(format!("window.__proof.snap = null; window.__proof.snapped = {ok}"));
            }
            if state["done"] == true {
                break;
            }
        }
        let _ = std::fs::write(dir.join("journey.json"), last);
        quit();
    });
}
