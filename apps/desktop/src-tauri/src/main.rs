//! Comforge Dispatcher Desktop: the native shell. It owns the window, the tray, the engine
//! processes, the credential store and every confirmation. The window can call the commands
//! registered at the bottom of this file and nothing else.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod configfile;
mod engine;
mod error;
mod plans;
mod profile;
mod secrets;
mod supervisor;
mod tools;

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
    fn save_file(&self, suggested: &str) -> Option<PathBuf> {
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
}

/// Where a packaged build keeps its resources, relative to the executable, per platform.
fn resource_candidates() -> Vec<PathBuf> {
    let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) else { return vec![] };
    vec![dir.join("../Resources"), dir.join("../lib/Comforge Dispatcher"), dir.join("../lib/comforge-desktop"), dir.clone()]
}

/// Where the engine is. A packaged build runs the bundled runtime on the bundled, verified
/// engine tree and nothing else; only a development build falls back to the source tree.
fn locate_engine(resources: &[PathBuf], extra_path: &[String]) -> EngineInfo {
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
            let problem = verify_tree(&root, env!("COMFORGE_ENGINE_DIGEST")).err();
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
    let info = locate_engine(&resource_candidates(), &[]);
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
fn repository_identity(app: Shared, handle: String) -> Result<Value> {
    app.repository_identity(&handle)
}
#[tauri::command(async)]
fn repository_read(app: Shared, handle: String, method: String, params: Value) -> Result<Value> {
    app.repository_read(&handle, &method, params)
}
#[tauri::command(async)]
fn repository_preview(app: Shared, handle: String, kind: String, params: Value) -> Result<Value> {
    app.repository_preview(&handle, &kind, params)
}
#[tauri::command(async)]
fn repository_apply(app: Shared, plan_id: String, digest: String) -> Result<Value> {
    app.repository_apply(&plan_id, &digest)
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
        app.engine.shutdown();
        handle.exit(0);
    });
}

fn main() {
    if std::env::args().any(|a| a == "--self-check") {
        std::process::exit(self_check());
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|handle, _args, _cwd| show(handle)))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|tauri_app| {
            let handle = tauri_app.handle().clone();
            let config_dir = handle.path().app_config_dir()?;
            let prefs_file = config_dir.join("preferences.json");
            let prefs: Prefs = std::fs::read_to_string(&prefs_file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
            let mut resources: Vec<PathBuf> = handle.path().resource_dir().into_iter().collect();
            resources.extend(resource_candidates());
            let info = locate_engine(&resources, &prefs.extra_path);
            let state = Arc::new(App {
                engine: EngineClient::new(info.launcher.clone()),
                info,
                supervisor: supervisor::Supervisor::default(),
                workspace: plans::Workspace::default(),
                store: Box::new(secrets::KeyringStore),
                prompts: Box::new(NativePrompts(handle.clone())),
                profile_lock: config_dir.join("profile.lock"),
                prefs_file,
                notified: Default::default(),
                focus_job: Default::default(),
                signing: env!("COMFORGE_DESKTOP_SIGNING").to_owned(),
                sign_in: Default::default(),
            });
            tauri_app.manage(state);

            let open = MenuItem::with_id(&handle, "open", "Open Comforge Dispatcher", true, None::<&str>)?;
            let stop = MenuItem::with_id(&handle, "quit", "Stop after active jobs and quit", true, None::<&str>)?;
            let menu = Menu::with_items(&handle, &[&open, &stop])?;
            let mut tray = TrayIconBuilder::with_id("main").tooltip("Comforge Dispatcher").menu(&menu).on_menu_event(|handle, event| {
                match event.id().as_ref() {
                    "open" => show(handle),
                    "quit" => quit(handle),
                    _ => {}
                }
            });
            if let Some(icon) = handle.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(&handle)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            let WindowEvent::CloseRequested { api, .. } = event else { return };
            let handle = window.app_handle().clone();
            let app = handle.state::<Arc<App>>().inner().clone();
            if !app.supervisor.is_active() {
                // Nothing is running: closing the window ends the application.
                app.engine.shutdown();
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
            runtime_start,
            runtime_pause,
            runtime_stop,
            control_submit,
            config_save,
            repository_pick,
            repository_open,
            repository_identity,
            repository_read,
            repository_preview,
            repository_apply,
            repository_rebuild_knowledge,
            secret_set,
            secret_status,
            secret_delete,
            open_link,
            notify_attention,
            prefs_save,
            github_identity,
            github_sign_in,
            issue_title,
            github_sign_in_state,
            webhook_secret_set,
            export_diagnostics,
        ])
        .run(tauri::generate_context!())
        .expect("the application could not start");
}
