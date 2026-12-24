//! Comforge Studio (formerly Comforge Dispatcher Desktop): the native shell. It owns the window, the tray, the engine
//! processes, the credential store and every confirmation. The window can call the commands
//! registered at the bottom of this file and nothing else.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod artifactfiles;
mod changes;
mod configfile;
mod crashlog;
mod engine;
mod envfiles;
mod error;
#[cfg(target_os = "macos")]
mod nearby;
mod plans;
mod privatefile;
mod profile;
#[cfg(feature = "proof")]
mod proof;
mod recent;
mod secrets;
mod supervisor;
mod tools;
mod untrusted;
mod update;
mod window;

use app::{App, EngineInfo, Prefs, Prompts};
use engine::{base_env, verify_tree, EngineClient, Launcher};
use error::{AppError, Result};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, State, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;
use update::{Offer, UpdateError, UpdateSource, Updates};

/// How long an engine process of the read or the audit lane stays without a request.
const LANE_REST: Duration = Duration::from_secs(60);

struct NativePrompts(AppHandle);

impl Prompts for NativePrompts {
    fn confirm(&self, title: &str, message: &str, action: &str) -> bool {
        self.0
            .dialog()
            .message(message)
            .title(title)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(action.to_owned(), "Cancel".to_owned()))
            .blocking_show()
    }
    fn pick_folder(&self) -> Option<PathBuf> {
        self.0.dialog().file().set_title("Choose a repository folder").blocking_pick_folder().and_then(|p| p.into_path().ok())
    }
    fn pick_files(&self) -> Option<Vec<PathBuf>> {
        self.0
            .dialog()
            .file()
            .set_title("Choose files to attach")
            .blocking_pick_files()
            .map(|files| files.into_iter().filter_map(|p| p.into_path().ok()).collect())
    }
    fn save_file(&self, suggested: &str) -> Option<PathBuf> {
        #[cfg(feature = "proof")]
        if let Some(file) = proof::save_to(suggested) {
            return Some(file);
        }
        self.0.dialog().file().set_file_name(suggested).blocking_save_file().and_then(|p| p.into_path().ok())
    }
    fn secret(&self, repository: &str, name: &str) -> Result<Option<String>> {
        secrets::prompt(repository, name)
    }
    fn notify(&self, title: &str, body: &str) {
        let _ = self.0.notification().builder().title(title).body(body).show();
    }
    fn open_url(&self, url: &str) -> Result<()> {
        self.0.opener().open_url(url, None::<&str>).map_err(|e| AppError::new("link-failed", format!("the page could not be opened: {e}")))
    }
    fn window_focused(&self) -> bool {
        self.0.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false)
    }
}

/// Waiting for the updater plugin's futures from synchronous code, safely from any thread.
///
/// The window's commands are `#[tauri::command(async)]`: their bodies run inside a task on Tauri's
/// tokio runtime. `tauri::async_runtime::block_on` called there panics ("Cannot start a runtime
/// from within a runtime"), and the release profile turns a panic into an abort: in 0.1.3 the
/// window's "Check for updates" ended the application this way. `settle` never blocks on the
/// runtime from the calling thread: the future runs to completion on a short-lived thread of its
/// own, which is outside every runtime, and the caller waits for that thread.
/// It lives in main.rs: this file is the Tauri runtime's one declared owner (architecture policy).
mod settle {
    use std::future::Future;
    use std::sync::mpsc::{channel, Sender};

    /// Runs `work` to completion and returns its output, from any thread: a plain one, a command's
    /// task on the runtime, or the main thread. A panic inside `work` is the caller's panic (in a test build;
    /// the release profile aborts on any panic, after the crash record is written).
    pub fn settle<T: Send>(work: impl Future<Output = T> + Send) -> T {
        std::thread::scope(|scope| {
            let worker = scope.spawn(|| tauri::async_runtime::block_on(work));
            worker.join().unwrap_or_else(|panic| std::panic::resume_unwind(panic))
        })
    }

    /// `settle`, with progress: `work` receives a sender, and every value it sends is handed to
    /// `progress` on the calling thread while the work runs (the callback need not be `Send`).
    pub fn settle_with_progress<T: Send, P: Send, F: Future<Output = T> + Send>(
        work: impl FnOnce(Sender<P>) -> F,
        progress: &dyn Fn(P),
    ) -> T {
        let (tx, rx) = channel::<P>();
        let future = work(tx);
        std::thread::scope(|scope| {
            let worker = scope.spawn(move || tauri::async_runtime::block_on(future));
            // The channel ends when the future (and its sender) is dropped, that is when the work ends.
            for value in rx {
                progress(value);
            }
            worker.join().unwrap_or_else(|panic| std::panic::resume_unwind(panic))
        })
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::cell::RefCell;

        /// What a `#[tauri::command(async)]` body is: synchronous code inside a task on the runtime.
        fn in_a_command<T: Send + 'static>(body: impl FnOnce() -> T + Send + 'static) -> std::thread::Result<T> {
            tauri::async_runtime::block_on(async move {
                tauri::async_runtime::spawn(async move { body() }).await.map_err(|e| {
                    let message = e.to_string();
                    Box::new(message) as Box<dyn std::any::Any + Send>
                })
            })
        }

        #[test]
        fn blocking_on_the_runtime_inside_a_command_panics_the_way_0_1_3_did() {
            let _held = crate::crashlog::PANICS.lock().unwrap_or_else(|e| e.into_inner());
            // The 0.1.3 code path, reproduced: the panic that the release profile made an abort.
            let failed = in_a_command(|| tauri::async_runtime::block_on(async { 1 })).unwrap_err();
            let message = failed.downcast_ref::<String>().cloned().unwrap_or_default();
            assert!(message.contains("panicked"), "{message}");
        }

        #[test]
        fn settle_inside_a_command_returns_the_output() {
            assert_eq!(in_a_command(|| settle(async { 41 + 1 })).unwrap(), 42);
        }

        #[test]
        fn settle_on_a_plain_thread_returns_the_output() {
            assert_eq!(std::thread::spawn(|| settle(async { "ok" })).join().unwrap(), "ok");
            assert_eq!(settle(async { 7 }), 7);
        }

        #[test]
        fn progress_reaches_the_caller_in_order_inside_a_command() {
            let seen = in_a_command(|| {
                let seen = RefCell::new(Vec::new());
                let total = settle_with_progress(
                    |tx| async move {
                        for n in 1..=5u64 {
                            tx.send(n).unwrap();
                        }
                        15u64
                    },
                    &|n| seen.borrow_mut().push(n),
                );
                (total, seen.into_inner())
            })
            .unwrap();
            assert_eq!(seen, (15, vec![1, 2, 3, 4, 5]));
        }

        #[test]
        fn a_panic_inside_the_work_is_the_callers_and_not_an_abort_of_another_thread() {
            let _held = crate::crashlog::PANICS.lock().unwrap_or_else(|e| e.into_inner());
            let outcome = std::panic::catch_unwind(|| settle(async { panic!("inside the work") }));
            assert!(outcome.is_err());
        }
    }
}

/// The updater plugin behind `UpdateSource`: it asks the feed this build was configured with,
/// verifies a package against the key this build was compiled with, and replaces the bundle. The
/// offer and the verified bytes stay here; the window never holds either.
struct PluginUpdates {
    handle: AppHandle,
    offer: std::sync::Mutex<Option<tauri_plugin_updater::Update>>,
    package: std::sync::Mutex<Option<Vec<u8>>>,
}

/// One sentence per kind of failure, leading with what happened to the installed application.
fn update_error(error: tauri_plugin_updater::Error) -> UpdateError {
    use tauri_plugin_updater::Error as E;
    match error {
        E::Minisign(_) | E::Base64(_) | E::SignatureUtf8(_) | E::SignedVersionMismatch { .. } | E::MissingSignedVersion => UpdateError::new(
            "update-signature",
            "The download was refused: its signature did not verify against the key built into this application. Nothing was installed. Check again later; if it repeats, install the newer version from the release page.",
        ),
        E::Reqwest(_) | E::Network(_) | E::ReleaseNotFound => UpdateError::new(
            "update-unreachable",
            "The update feed or the download could not be reached or read. Nothing was changed; check again when you are online.",
        ),
        E::Serialization(_) | E::Semver(_) | E::UrlParse(_) | E::FormatDate => {
            UpdateError::new("update-feed-invalid", "The update feed could not be read. Nothing was changed; check again later.")
        }
        E::TargetNotFound(_) | E::TargetsNotFound(_) | E::UnsupportedArch | E::UnsupportedOs => UpdateError::new(
            "update-unsupported-target",
            "The update feed has no build for this platform. Install the newer version from the release page.",
        ),
        E::PreviousAppNotRestored(path) => UpdateError::new(
            "update-install-failed",
            format!(
                "The update could not be installed and the previous application could not be put back; it was left at {}. Install the application again from the release page.",
                path.display()
            ),
        ),
        other => UpdateError::new(
            "update-failed",
            format!("The update did not complete ({other}). The installed application was not changed; check again, or install the newer version from the release page."),
        ),
    }
}

impl UpdateSource for PluginUpdates {
    fn check(&self) -> std::result::Result<Option<Offer>, UpdateError> {
        let updater = self.handle.updater_builder().timeout(Duration::from_secs(30)).build().map_err(update_error)?;
        // Never `block_on` here: this runs inside a window command's task (see `settle` below).
        let found = settle::settle(updater.check()).map_err(update_error)?;
        let offer =
            found.as_ref().map(|u| Offer { version: u.version.clone(), notes: u.body.clone(), published: u.date.map(|d| d.to_string()) });
        let mut held = self.offer.lock().unwrap();
        // A package downloaded for another version is not this offer's package.
        if held.as_ref().map(|u| &u.version) != found.as_ref().map(|u| &u.version) {
            *self.package.lock().unwrap() = None;
        }
        *held = found;
        Ok(offer)
    }
    fn download(&self, progress: &dyn Fn(u64, Option<u64>)) -> std::result::Result<(), UpdateError> {
        let Some(update) = self.offer.lock().unwrap().clone() else {
            return Err(UpdateError::new("update-not-ready", "there is no offered update to download"));
        };
        // `download` verifies the signature before it returns the bytes. It runs on a thread of
        // its own (`settle`); its progress comes back to this one.
        let bytes = settle::settle_with_progress(
            |tx| async move {
                let mut received = 0u64;
                update
                    .download(
                        move |chunk, total| {
                            received += chunk as u64;
                            let _ = tx.send((received, total));
                        },
                        || {},
                    )
                    .await
            },
            &|(received, total)| progress(received, total),
        )
        .map_err(update_error)?;
        *self.package.lock().unwrap() = Some(bytes);
        Ok(())
    }
    fn install(&self) -> std::result::Result<(), UpdateError> {
        let update = self.offer.lock().unwrap().clone();
        let package = self.package.lock().unwrap().take();
        let (Some(update), Some(package)) = (update, package) else {
            return Err(UpdateError::new("update-not-ready", "there is no downloaded update to install"));
        };
        // `install` verifies the bytes again before it replaces anything.
        update.install(package).map_err(update_error)
    }
}

/// Whether this build may update itself, and how it says so when it may not.
fn updates(handle: &AppHandle, verification: &str, config_dir: &std::path::Path) -> Updates {
    let current = env!("CARGO_PKG_VERSION");
    let reason = if env!("COMFORGE_UPDATER") != "provisioned" {
        Some("This build carries no update verification key, so it cannot verify an update. Install newer versions from the release page.")
    } else if verification != "verified" {
        Some("Only an installed, verified application updates itself.")
    } else if !cfg!(target_os = "macos") {
        Some("On this platform, install the newer package from the release page: the application does not replace a system package.")
    } else {
        None
    };
    match reason {
        Some(reason) => Updates::unavailable(current, reason),
        None => Updates::new(
            current,
            Box::new(PluginUpdates { handle: handle.clone(), offer: Default::default(), package: Default::default() }),
            Some(config_dir.join("update.json")),
        ),
    }
}

/// Where a packaged build keeps its resources, relative to the executable, per platform.
fn resource_candidates() -> Vec<PathBuf> {
    let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) else { return vec![] };
    vec![
        dir.join("../Resources"),
        dir.join("../lib/Comforge Studio"),
        dir.join("../lib/Comforge Dispatcher"),
        dir.join("../lib/comforge-desktop"),
        dir.clone(),
    ]
}

/// The verification of the bundled engine, begun when the process starts: it needs nothing of the
/// window's toolkit, which takes longer to start than every file takes to read (issue #211). It is
/// the same verification, and nothing is started before its answer (`locate_engine` waits for it).
struct Early {
    root: PathBuf,
    verified: std::thread::JoinHandle<Result<usize>>,
}

fn verify_early() -> Option<Early> {
    let root = resource_candidates().into_iter().map(|d| d.join("engine")).find(|r| r.join("integrity.json").exists())?;
    let root = root.canonicalize().ok()?;
    let tree = root.clone();
    let verified = std::thread::spawn(move || verify_tree(&tree, env!("COMFORGE_ENGINE_DIGEST")));
    Some(Early { root, verified })
}

/// Where the engine is. A packaged build runs the bundled runtime on the bundled, verified
/// engine tree and nothing else; only a development build falls back to the source tree.
fn locate_engine(resources: &[PathBuf], extra_path: &[String], early: Option<Early>) -> EngineInfo {
    let env = base_env(extra_path);
    let runtime = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("comforge-runtime")));
    for resource_dir in resources {
        let root = resource_dir.join("engine");
        let Some(runtime) = runtime.clone().filter(|r| r.exists()) else { break };
        if root.join("integrity.json").exists() {
            let root = root.canonicalize().unwrap_or(root);
            let launcher = Launcher {
                program: runtime,
                args: vec!["--no-env-file".into(), root.join("engine/main.ts").to_string_lossy().into_owned()],
                cwd: root.clone(),
                env,
            };
            // The whole tree, once in each start: what was begun early is this tree's answer or none.
            let begun = early.filter(|e| e.root == root).and_then(|e| e.verified.join().ok());
            let problem = begun.unwrap_or_else(|| verify_tree(&root, env!("COMFORGE_ENGINE_DIGEST"))).err();
            return EngineInfo { launcher, verification: if problem.is_none() { "verified".into() } else { "refused".into() }, problem };
        }
    }
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    let launcher = Launcher {
        program: PathBuf::from("bun"),
        args: vec!["--no-env-file".into(), root.join("engine/main.ts").to_string_lossy().into_owned()],
        cwd: root,
        env,
    };
    let problem =
        (!cfg!(debug_assertions)).then(|| AppError::new("engine-missing", "this build has no bundled engine; reinstall the application"));
    EngineInfo { launcher, verification: "development".into(), problem }
}

/// `--self-check`: verifies the bundled engine and performs the version handshake without
/// opening a window, prints the result as JSON, and exits 0 only if both hold. For the packaged
/// smoke test and for a person checking an installation.
fn self_check() -> i32 {
    let info = locate_engine(&resource_candidates(), &[], None);
    let hello = match &info.problem {
        Some(problem) => Err(problem.clone()),
        None => EngineClient::new(info.launcher.clone()).hello(),
    };
    let ok = info.verification == "verified" && hello.is_ok();
    let report = serde_json::json!({
        "desktop": env!("CARGO_PKG_VERSION"),
        "signing": env!("COMFORGE_DESKTOP_SIGNING"),
        "verification": info.verification,
        "engineDigest": env!("COMFORGE_ENGINE_DIGEST"),
        "engine": hello.as_ref().ok(),
        "problem": hello.as_ref().err(),
        "ok": ok,
    });
    println!("{report}");
    if ok {
        0
    } else {
        1
    }
}

/// `--update-check` and `--update-install`: the same check, verification and installation as the
/// window's, without a window, printed as one line of JSON. For a person recovering an
/// installation, and for the update rehearsal with packaged builds. `--update-install` asks nobody:
/// passing it is the request. It is refused while the dispatcher this profile started is running,
/// and it does not restart anything: the next start is the new version.
fn headless_update(install: bool, mut context: tauri::Context) -> i32 {
    let current = env!("CARGO_PKG_VERSION");
    let refuse = |code: &str, message: &str| -> i32 {
        println!(
            "{}",
            serde_json::json!({ "ok": false, "current": current, "status": "unavailable", "problem": { "code": code, "message": message } })
        );
        1
    };
    if env!("COMFORGE_UPDATER") != "provisioned" {
        return refuse("update-unavailable", "this build carries no update verification key; install newer versions from the release page");
    }
    // No window: this run only asks the feed, verifies and replaces the bundle.
    context.config_mut().app.windows.clear();
    let app = match tauri::Builder::default().plugin(tauri_plugin_updater::Builder::new().build()).build(context) {
        Ok(app) => app,
        Err(error) => return refuse("update-unavailable", &format!("the application could not start for an update: {error}")),
    };
    let handle = app.handle().clone();
    let Ok(config_dir) = handle.path().app_config_dir() else {
        return refuse("update-unavailable", "the application's own directory could not be found");
    };
    let info = locate_engine(&resource_candidates(), &[], None);
    let updates = std::sync::Arc::new(updates(&handle, &info.verification, &config_dir));
    // The window's execution context: its commands' synchronous bodies run inside a task on
    // Tauri's runtime, where 0.1.3's update check aborted. This path runs there too, so the
    // packaged update rehearsal exercises what the window does, not only a main-thread call.
    let worker = updates.clone();
    let lock_file = config_dir.join("profile.lock");
    let task = tauri::async_runtime::spawn(async move {
        worker.check(&app::now_iso());
        let mut deferred = None;
        if install && worker.status() == update::Status::Available {
            // The profile lock is the dispatcher's: held, or naming a runtime that is still alive,
            // means work may be running on this bundle.
            match profile::ProfileLock::acquire(&lock_file) {
                Err(held) => deferred = Some(held),
                Ok(_lock) => {
                    worker.download();
                    if worker.begin_install(false).is_ok() {
                        let _ = worker.install();
                    }
                }
            }
        }
        deferred
    });
    let deferred = match tauri::async_runtime::block_on(task) {
        Ok(deferred) => deferred,
        Err(_) => return refuse("update-failed", "the update could not complete; the installed application was not changed"),
    };
    let mut view = updates.view(false, (false, false));
    if let Some(held) = &deferred {
        view["problem"] = serde_json::json!({
            "code": "update-deferred",
            "message": format!("the dispatcher is running on this profile ({}); stop it first: an update is never installed while it is listening or a job is running", held.code),
        });
    }
    let ok = view["problem"].is_null() && view["status"] != "unavailable";
    view["ok"] = serde_json::json!(ok);
    println!("{view}");
    if ok {
        0
    } else {
        1
    }
}

type Shared<'a> = State<'a, Arc<App>>;

#[tauri::command(async)]
fn bootstrap(app: Shared) -> Value {
    app.bootstrap()
}
#[tauri::command(async)]
fn engine_read(app: Shared, method: String, params: Value) -> Result<Value> {
    app.engine_read(&method, params)
}
#[tauri::command(async)]
fn runtime_state(app: Shared) -> Value {
    app.runtime_state()
}
/// The page's one subscription to changes of the dispatcher's record (changes.rs): a word each time,
/// never what changed. A page loaded anew asks anew.
#[tauri::command(async)]
fn changes_listen(app: Shared, on_change: tauri::ipc::Channel<&'static str>) {
    app.changes.listen(move |change| {
        let _ = on_change.send(change.name());
    });
}
#[tauri::command(async)]
fn runtime_start(app: Shared) -> Result<Value> {
    app.runtime_start()
}
#[tauri::command(async)]
fn runtime_pause(app: Shared, paused: bool) -> Result<Value> {
    app.runtime_pause(paused)
}
#[tauri::command(async)]
fn runtime_stop(app: Shared, strategy: String) -> Result<Value> {
    app.runtime_stop(&strategy)
}
#[tauri::command(async)]
fn control_submit(app: Shared, action: String, params: Value) -> Result<Value> {
    app.control_submit(&action, params)
}
#[tauri::command(async)]
fn config_save(app: Shared, draft: Value, expected_revision: Option<String>) -> Result<Value> {
    app.config_save(draft, expected_revision)
}
#[tauri::command(async)]
fn repository_pick(app: Shared) -> Result<Value> {
    app.repository_pick()
}
#[tauri::command(async)]
fn repository_open(app: Shared, key: String) -> Result<Value> {
    app.repository_open(&key)
}
#[tauri::command(async)]
fn repository_recent(app: Shared) -> Value {
    app.repository_recent()
}
#[tauri::command(async)]
fn repository_forget(app: Shared, handle: String) -> Result<Value> {
    app.repository_forget(&handle)
}
#[tauri::command(async)]
fn repository_identity(app: Shared, handle: String) -> Result<Value> {
    app.repository_identity(&handle)
}
#[tauri::command(async)]
fn repository_read(app: Shared, handle: String, method: String, params: Value) -> Result<Value> {
    app.repository_read(&handle, &method, params)
}
#[tauri::command(async)]
fn artifact_fetch(app: Shared, handle: String, target: String, number: u64, id: String, request: String) -> Result<Value> {
    app.artifact_fetch(&handle, &target, number, &id, &request)
}
/// One bounded part of a fetched file, as raw bytes: no base64 and no JSON around them.
#[tauri::command(async)]
fn artifact_read(app: Shared, token: String, offset: u64) -> Result<tauri::ipc::Response> {
    app.files.read(&token, offset).map(tauri::ipc::Response::new)
}
#[tauri::command(async)]
fn artifact_cancel(app: Shared, request: String) {
    app.files.cancel(&request);
}
#[tauri::command(async)]
fn artifact_release(app: Shared, token: String) {
    app.files.release(&token);
}
#[tauri::command(async)]
fn artifact_save(app: Shared, token: String, filename: String) -> Result<Value> {
    app.artifact_save(&token, &filename)
}
/// Starts a planned audit in the audit process and answers at once (issue #216).
#[tauri::command(async)]
fn audit_start(app: Shared, handle: String, plan_id: String) -> Result<Value> {
    app::audits::start(app.inner(), &handle, &plan_id)
}
#[tauri::command(async)]
fn audit_state(app: Shared) -> Value {
    app.audit.state()
}
#[tauri::command(async)]
fn audit_cancel(app: Shared, handle: String, run_id: String) -> Result<Value> {
    app.audit_cancel(&handle, &run_id)
}
#[tauri::command(async)]
fn handoff_save(app: Shared, job_id: String, client: String) -> Result<Value> {
    app.handoff_save(&job_id, &client)
}
#[tauri::command(async)]
fn repository_preview(app: Shared, handle: String, kind: String, params: Value) -> Result<Value> {
    app.repository_preview(&handle, &kind, params)
}
#[tauri::command(async)]
fn repository_apply(app: Shared, plan_id: String, digest: String, envelope: Option<Value>) -> Result<Value> {
    app.repository_apply(&plan_id, &digest, envelope)
}
#[tauri::command(async)]
fn artifact_pick(app: Shared) -> Result<Value> {
    app.artifact_pick()
}
#[tauri::command(async)]
fn notify_test(app: Shared) -> Value {
    app.notify_test()
}
#[tauri::command(async)]
fn repository_rebuild_knowledge(app: Shared, handle: String) -> Result<Value> {
    app.repository_rebuild_knowledge(&handle)
}
#[tauri::command(async)]
fn secret_set(app: Shared, repository_key: String, name: String) -> Result<Value> {
    app.secret_set(&repository_key, &name)
}
#[tauri::command(async)]
fn secret_status(app: Shared, accounts: Vec<String>) -> Result<Value> {
    app.secret_status(accounts)
}
#[tauri::command(async)]
fn secret_delete(app: Shared, account: String) -> Result<Value> {
    app.secret_delete(&account)
}
#[tauri::command(async)]
fn env_discover(app: Shared, repository_key: String) -> Result<Value> {
    app.env_discover(&repository_key)
}
#[tauri::command(async)]
fn env_import(app: Shared, repository_key: String, selections: Vec<app::environment::Selection>) -> Result<Value> {
    app.env_import(&repository_key, selections)
}
#[tauri::command(async)]
fn open_link(app: Shared, kind: String, repository: String, number: u64) -> Result<Value> {
    app.open_link(&kind, &repository, number)
}
#[tauri::command(async)]
fn notify_attention(app: Shared, job_id: String, category: String) -> Result<Value> {
    app.notify_attention(&job_id, &category)
}
#[tauri::command(async)]
fn prefs_save(app: Shared, prefs: Prefs) -> Result<Value> {
    app.prefs_save(prefs)
}
#[tauri::command(async)]
fn github_identity(app: Shared) -> Value {
    app.github_identity()
}

#[tauri::command(async)]
fn issue_title(app: Shared, repository: String, number: u64) -> Result<Value> {
    app.issue_title(&repository, number)
}

#[tauri::command(async)]
fn github_sign_in(app: Shared) -> Result<Value> {
    app.github_sign_in()
}

#[tauri::command(async)]
fn github_sign_in_state(app: Shared) -> Value {
    app.github_sign_in_state()
}

#[tauri::command(async)]
fn webhook_secret_set(app: Shared, target: String) -> Result<Value> {
    app.webhook_secret_set(&target)
}
#[tauri::command(async)]
fn export_diagnostics(app: Shared) -> Result<Value> {
    app.export_diagnostics()
}
#[tauri::command(async)]
fn update_state(app: Shared) -> Value {
    app.update_state()
}
#[tauri::command(async)]
fn update_check(app: Shared) -> Value {
    app.update_check()
}
#[tauri::command(async)]
fn update_download(app: Shared) -> Value {
    let worker = app.inner().clone();
    std::thread::spawn(move || worker.update_download());
    app.update_state()
}
#[tauri::command(async)]
fn update_install(app: Shared, handle: AppHandle) -> Result<Value> {
    app.update_install()?;
    // The bundle on disk is the new version; this process is the old one. Nothing else runs first.
    handle.restart()
}

/// The window's recovery (window.rs decides, this does it): shared by the page's end, the look every
/// few seconds and the tray's "Reload window".
struct Watch {
    /// The wall clock: its gap tells that the computer slept (`Instant` stops during a sleep).
    began: std::time::SystemTime,
    recovery: std::sync::Mutex<window::Recovery>,
}

impl Watch {
    fn act(&self, handle: &AppHandle, why: &'static str, decide: impl FnOnce(&mut window::Recovery, Duration) -> window::Step) {
        let Some(app) = handle.try_state::<Arc<App>>().map(|a| a.inner().clone()) else { return };
        let step = decide(&mut self.recovery.lock().unwrap(), self.began.elapsed().unwrap_or_default());
        let handle = handle.clone();
        match step {
            window::Step::Nothing => {}
            window::Step::Reload(wait) => {
                app.window.add(why, &Value::Null);
                std::thread::spawn(move || {
                    std::thread::sleep(wait);
                    #[cfg(target_os = "macos")]
                    if why == "no-answer" && end_page(&handle) {
                        return; // Its end is reported, and that loads the page.
                    }
                    reload(&handle, "reload");
                });
            }
            window::Step::Ask => {
                app.window.add(why, &Value::Null);
                app.window.add("asked", &Value::Null);
                std::thread::spawn(move || {
                    let again = app.prompts.confirm(
                        "Comforge Studio's window keeps failing",
                        "It was loaded again three times and failed each time.\n\nThe dispatcher and its jobs are not affected. You can load the window again now, or later from the Comforge Studio icon in the menu bar or tray (Reload window). What happened is in the diagnostics export (Export diagnostics, beside it).",
                        "Reload window",
                    );
                    if again {
                        handle.state::<Watch>().recovery.lock().unwrap().chosen();
                        reload(&handle, "chosen");
                    }
                });
            }
        }
    }
}

/// Ends the hanging page's process; false when that was not possible.
#[cfg(target_os = "macos")]
fn end_page(handle: &AppHandle) -> bool {
    let Some(view) = handle.get_webview_window("main") else { return false };
    let recovery = handle.clone();
    let (tx, rx) = std::sync::mpsc::channel();
    let asked = view.with_webview(move |view| {
        recovery.state::<Watch>().recovery.lock().unwrap().ending(true);
        let ended = window::end_page(view.inner());
        recovery.state::<Watch>().recovery.lock().unwrap().ending(ended);
        let _ = tx.send(ended);
    });
    asked.is_ok() && rx.recv_timeout(Duration::from_secs(5)).unwrap_or(false)
}

/// Loads the page again. Nothing else changes: the runtime, the engines and the controls in flight
/// are this process's own.
fn reload(handle: &AppHandle, why: &str) {
    handle.state::<Arc<App>>().window.add(why, &Value::Null);
    if let Some(window) = handle.get_webview_window("main") {
        let _ = window.reload();
    }
}

/// Asks the page every few seconds what is on the screen, and only while a person can see it.
fn watch_window(handle: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(window::EVERY);
        let Some(view) = handle.get_webview_window("main") else { continue };
        let app = handle.state::<Arc<App>>().inner().clone();
        #[cfg(feature = "proof")]
        let in_view = proof::in_view;
        #[cfg(not(feature = "proof"))]
        let in_view = || view.is_focused().unwrap_or(false) && view.is_visible().unwrap_or(false) && !view.is_minimized().unwrap_or(true);
        let seen = if in_view() {
            let (tx, rx) = std::sync::mpsc::channel();
            let _ = view.eval_with_callback(window::QUESTION, move |answer| {
                let _ = tx.send(answer);
            });
            match rx.recv_timeout(window::ANSWER) {
                Ok(answer) => app.window.answer(&answer),
                // It went behind another window or to sleep while it was asked: not judged.
                Err(_) if !in_view() => window::Seen::Away,
                Err(_) => window::Seen::NoAnswer,
            }
        } else {
            window::Seen::Away
        };
        let why = if seen == window::Seen::Empty { "empty" } else { "no-answer" };
        handle.state::<Watch>().act(&handle, why, |r, now| r.seen(now, seen));
    });
}

fn show(handle: &AppHandle) {
    if let Some(window) = handle.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Quit: a running runtime is drained first (no new job, running jobs finish), then the
/// application exits. Nothing is cancelled by quitting.
fn quit(handle: &AppHandle) {
    let app = handle.state::<Arc<App>>().inner().clone();
    let handle = handle.clone();
    std::thread::spawn(move || {
        if app.supervisor.is_active() {
            let _ = app.supervisor.drain();
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.hide();
            }
            app.supervisor.wait_stopped(Duration::from_secs(6 * 3600));
        }
        app.engines_shutdown();
        app.update_on_quit();
        handle.exit(0);
    });
}

#[cfg(feature = "proof")]
struct ProofView(tauri::WebviewWindow);
#[cfg(feature = "proof")]
impl proof::ProofWindow for ProofView {
    fn run(&self, script: String) {
        let _ = self.0.eval(script);
    }
    fn ask(&self, expression: &str, answer: Box<dyn Fn(String) + Send>) -> bool {
        self.0.eval_with_callback(expression, answer).is_ok()
    }
    fn front(&self, front: bool) {
        let _ = if front { self.0.unminimize().and_then(|_| self.0.set_focus()) } else { self.0.minimize() };
    }
    fn native(&self, f: Box<dyn FnOnce(*mut std::ffi::c_void) + Send>) -> bool {
        #[cfg(target_os = "macos")]
        return self.0.with_webview(move |webview| f(webview.inner())).is_ok();
        #[cfg(not(target_os = "macos"))]
        {
            drop(f);
            false
        }
    }
}

fn main() {
    if std::env::args().any(|a| a == "--self-check") {
        std::process::exit(self_check());
    }
    #[cfg(feature = "proof")]
    proof::mark("main");
    let context = tauri::generate_context!();
    for (flag, install) in [("--update-check", false), ("--update-install", true)] {
        if std::env::args().any(|a| a == flag) {
            std::process::exit(headless_update(install, context));
        }
    }
    let early = verify_early();
    let mut builder = tauri::Builder::default();
    // The proof runs several copies at once, each with a profile of its own.
    if !cfg!(feature = "proof") {
        builder = builder.plugin(tauri_plugin_single_instance::init(|handle, _args, _cwd| show(handle)));
    }
    builder = builder.plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_notification::init()).plugin(tauri_plugin_opener::init());
    #[cfg(feature = "proof")]
    if let Some(script) = proof::probe() {
        builder = builder.plugin(tauri::plugin::Builder::<tauri::Wry>::new("probe").js_init_script(script).build());
    }
    // The updater exists only in a build that carries the owner's verification key. Its own
    // window commands stay unreachable either way: the capability file grants none of them.
    if env!("COMFORGE_UPDATER") == "provisioned" {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }
    // A page process that ended draws nothing and cannot say so. Tauri's own answer is to load the
    // page again at once, every time; ours is bounded (window.rs). Linux has no such event: there the
    // look every few seconds finds it.
    #[cfg(target_os = "macos")]
    {
        builder = builder.on_web_content_process_terminate(|view| {
            let handle = view.app_handle();
            handle.state::<Watch>().act(handle, "page-ended", |r, now| r.page_ended(now));
        });
    }
    builder
        .manage(Watch { began: std::time::SystemTime::now(), recovery: Default::default() })
        .on_page_load(|view, payload| {
            // A page loaded anew forgot the files it had open.
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                if let Some(app) = view.try_state::<Arc<App>>() {
                    app.files.page_loaded();
                }
            }
        })
        .setup(move |tauri_app| {
            #[cfg(feature = "proof")]
            proof::mark("setup");
            let handle = tauri_app.handle().clone();
            let config_dir = handle.path().app_config_dir()?;
            // What the last run left if it stopped on a panic; then this run's own record.
            let crash_file = config_dir.join("last-crash.json");
            let last_crash = crashlog::take(&crash_file);
            crashlog::install(crash_file);
            let prefs_file = config_dir.join("preferences.json");
            let prefs: Prefs = std::fs::read_to_string(&prefs_file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
            let mut resources: Vec<PathBuf> = handle.path().resource_dir().into_iter().collect();
            resources.extend(resource_candidates());
            let info = locate_engine(&resources, &prefs.extra_path, early);
            #[cfg(feature = "proof")]
            proof::mark("verified");
            let updates = updates(&handle, &info.verification, &config_dir);
            let state = Arc::new(App {
                engine: EngineClient::new(info.launcher.clone()),
                reads: EngineClient::new(info.launcher.clone()),
                audits: EngineClient::new(info.launcher.clone().looking()),
                audit: Default::default(),
                info,
                supervisor: supervisor::Supervisor::default(),
                changes: Default::default(),
                workspace: plans::Workspace::default(),
                store: Box::new(secrets::KeyringStore),
                prompts: Box::new(NativePrompts(handle.clone())),
                profile_lock: config_dir.join("profile.lock"),
                prefs_file,
                notified: Default::default(),
                focus_job: Default::default(),
                signing: env!("COMFORGE_DESKTOP_SIGNING").to_owned(),
                sign_in: Default::default(),
                updates,
                credentials: Default::default(),
                files: artifactfiles::ArtifactFiles::new(&std::env::temp_dir()),
                last_crash,
                window: window::Log::open(config_dir.join("window-health.json")),
            });
            tauri_app.manage(state.clone());
            // The verified engine starts while the page loads, and reads the queue once, so that the
            // page's own first questions find it ready. The handshake is the same one; the page asks
            // for itself, and is told what it would have been told.
            let first = state.clone();
            std::thread::spawn(move || {
                if first.info.problem.is_none() && first.engine.hello().is_ok() {
                    let _ = first.engine_read("status", serde_json::json!({}));
                }
            });
            let runtime = Arc::downgrade(&state);
            let _ = state.supervisor.on_change.set(Box::new(move || {
                if let Some(app) = runtime.upgrade() {
                    app.changes.say(changes::Change::Record);
                }
            }));
            // The lanes that are needed now and then do not stay when they are not.
            let lanes = state.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(LANE_REST / 4);
                lanes.reads.rest(LANE_REST);
                lanes.audits.rest(LANE_REST);
            });
            // Automatic checks: once shortly after the start, then at a long interval, and only
            // while the person leaves them on. With the opt-in, an offered update is downloaded
            // too; it is installed only when the application quits (`update_on_quit`).
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(15));
                if state.update_due() {
                    let view = state.update_check();
                    if view["status"] == "available" {
                        state.notify_app("update", view["available"]["version"].as_str().unwrap_or(""));
                    }
                    if state.prefs().update_install {
                        state.update_download();
                    }
                }
            });

            let open = MenuItem::with_id(&handle, "open", "Open Comforge Studio", true, None::<&str>)?;
            let again = MenuItem::with_id(&handle, "reload", "Reload window", true, None::<&str>)?;
            let export = MenuItem::with_id(&handle, "export", "Export diagnostics", true, None::<&str>)?;
            let stop = MenuItem::with_id(&handle, "quit", "Stop after active jobs and quit", true, None::<&str>)?;
            let menu = Menu::with_items(&handle, &[&open, &again, &export, &stop])?;
            let mut tray = TrayIconBuilder::with_id("main").tooltip("Comforge Studio").menu(&menu).on_menu_event(|handle, event| {
                match event.id().as_ref() {
                    "open" => show(handle),
                    "reload" => {
                        handle.state::<Watch>().recovery.lock().unwrap().chosen();
                        reload(handle, "chosen");
                        show(handle);
                    }
                    "export" => {
                        let app = handle.state::<Arc<App>>().inner().clone();
                        std::thread::spawn(move || app.export_diagnostics());
                    }
                    "quit" => quit(handle),
                    _ => {}
                }
            });
            if let Some(icon) = handle.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(&handle)?;
            watch_window(handle.clone());
            #[cfg(feature = "proof")]
            proof::mark("ready");
            #[cfg(feature = "proof")]
            if let Some(window) = handle.get_webview_window("main") {
                let app = handle.clone();
                proof::drive(ProofView(window), move || app.exit(0));
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // In front again: a job named by a notification is opened now, not at the next slow read.
            if let WindowEvent::Focused(true) = event {
                if let Some(app) = window.try_state::<Arc<App>>() {
                    app.changes.say(changes::Change::Record);
                }
            }
            let WindowEvent::CloseRequested { api, .. } = event else { return };
            let handle = window.app_handle().clone();
            let app = handle.state::<Arc<App>>().inner().clone();
            if !app.supervisor.is_active() {
                // Nothing is running: closing the window ends the application.
                app.engines_shutdown();
                app.update_on_quit();
                return;
            }
            api.prevent_close();
            let window = window.clone();
            std::thread::spawn(move || {
                let keep = match app.prefs().close_behavior.as_str() {
                    "tray" => true,
                    "drain-quit" => false,
                    _ => app.prompts.confirm(
                        "The dispatcher is still listening",
                        "Keep it listening in the tray, or stop after the active jobs and quit?\n\nIn the tray it keeps taking authorized work while this computer is awake. Choose Cancel to stop after active jobs and quit.",
                        "Keep listening in the tray",
                    ),
                };
                if keep {
                    let _ = window.hide();
                } else {
                    quit(&handle);
                }
            });
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap,
            engine_read,
            runtime_state,
            changes_listen,
            runtime_start,
            runtime_pause,
            runtime_stop,
            control_submit,
            config_save,
            repository_pick,
            repository_open,
            repository_identity,
            repository_recent,
            repository_forget,
            repository_read,
            artifact_fetch,
            artifact_read,
            artifact_cancel,
            artifact_release,
            artifact_save,
            audit_start,
            audit_state,
            audit_cancel,
            handoff_save,
            repository_preview,
            repository_apply,
            repository_rebuild_knowledge,
            artifact_pick,
            secret_set,
            secret_status,
            secret_delete,
            env_discover,
            env_import,
            open_link,
            notify_attention,
            notify_test,
            prefs_save,
            github_identity,
            github_sign_in,
            issue_title,
            github_sign_in_state,
            webhook_secret_set,
            export_diagnostics,
            update_state,
            update_check,
            update_download,
            update_install,
        ])
        .build(context)
        .expect("the application could not start")
        .run(|handle, event| {
            // Every way out (the window's close, the menu's Quit, the system's): no engine and no
            // fetched file outlives the application.
            if let tauri::RunEvent::Exit = event {
                if let Some(app) = handle.try_state::<Arc<App>>() {
                    app.engines_shutdown();
                }
            }
        });
}
