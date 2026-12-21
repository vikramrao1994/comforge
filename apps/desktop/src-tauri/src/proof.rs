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
}

fn folder() -> Option<PathBuf> {
    std::env::var_os("COMFORGE_STUDIO_PROOF").map(PathBuf::from).filter(|p| p.is_absolute())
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

pub fn drive(window: impl ProofWindow, quit: impl FnOnce() + Send + 'static) {
    let Some(dir) = folder() else { return };
    let Ok(script) = std::fs::read_to_string(dir.join("journey.js")) else { return };
    std::thread::spawn(move || {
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
