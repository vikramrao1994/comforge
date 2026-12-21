//! The packaged proof's driver (issue #208 R2), compiled only with `--features proof`: no release
//! or CI build enables it, and scripts/release.test.ts holds the workflow to that. It runs one
//! journey script in the packaged application's own window, answers its requests for a snapshot of
//! that window, and writes what the journey saw. Everything the journey touches (the window, its
//! policy, the bridge, the engine, the network) is the packaged application's; only the person's
//! clicks and the save dialog's answer are the script's. See scripts/packaged-proof.ts.
use std::path::PathBuf;
use std::sync::mpsc::channel;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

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
fn snapshot(window: &tauri::WebviewWindow, to: PathBuf) -> bool {
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, rc::Retained};
    let (tx, rx) = channel::<bool>();
    let asked = window.with_webview(move |webview| {
        let view = webview.inner() as *mut AnyObject;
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
    });
    asked.is_ok() && rx.recv_timeout(Duration::from_secs(10)).unwrap_or(false)
}
#[cfg(not(target_os = "macos"))]
fn snapshot(_: &tauri::WebviewWindow, _: PathBuf) -> bool {
    false
}

pub fn drive(handle: AppHandle) {
    let Some(dir) = folder() else { return };
    let Ok(script) = std::fs::read_to_string(dir.join("journey.js")) else { return };
    std::thread::spawn(move || {
        let Some(window) = handle.get_webview_window("main") else { return };
        // A covered window's animation frames stop: the journey is one a person can see.
        let _ = window.set_always_on_top(true);
        let _ = window.set_focus();
        // A locked or sleeping screen covers every window; WebKit is asked to draw all the same.
        #[cfg(target_os = "macos")]
        let _ = window.with_webview(|webview| {
            let view = webview.inner() as *mut objc2::runtime::AnyObject;
            // SAFETY: this window's WKWebView, on the main thread; the setter exists since macOS 11.
            unsafe {
                let _: () = objc2::msg_send![view, _setWindowOcclusionDetectionEnabled: false];
            }
        });
        std::thread::sleep(Duration::from_secs(3));
        let _ = window.eval(script);
        let end = Instant::now() + Duration::from_secs(420);
        let mut last = String::new();
        while Instant::now() < end {
            std::thread::sleep(Duration::from_millis(100));
            let (tx, rx) = channel();
            let asked = window.eval_with_callback("JSON.stringify(window.__proof || null)", move |answer| {
                let _ = tx.send(answer);
            });
            let Some(answer) = asked.ok().and_then(|_| rx.recv_timeout(Duration::from_secs(5)).ok()) else { continue };
            // The callback's text is the JSON of a string that is itself JSON.
            let text = serde_json::from_str::<String>(&answer).unwrap_or(answer);
            let Ok(state) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
            last = text;
            if let Some(name) = state["snap"].as_str().filter(|n| n.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')) {
                let ok = snapshot(&window, dir.join(format!("{name}.tiff")));
                let _ = window.eval(format!("window.__proof.snap = null; window.__proof.snapped = {ok}"));
            }
            if state["done"] == true {
                break;
            }
        }
        let _ = std::fs::write(dir.join("journey.json"), last);
        handle.exit(0);
    });
}
