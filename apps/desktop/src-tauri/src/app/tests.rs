//! The command layer against the real engine: the pinned CLI and dispatcher, started the way
//! the packaged application starts them, over a state directory seeded by the engine's own
//! test fixture. No network, no credential, no model.
use super::*;
use crate::secrets::MemoryStore;
use std::os::unix::fs::PermissionsExt;
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

#[derive(Default)]
pub(super) struct Script {
    pub(super) answer: AtomicBool,
    pub(super) asked: Mutex<Vec<(String, String)>>,
    notified: Mutex<Vec<String>>,
    opened: Mutex<Vec<String>>,
    folder: Mutex<Option<PathBuf>>,
    pub(super) file: Mutex<Option<PathBuf>>,
    files: Mutex<Option<Vec<PathBuf>>>,
    focused: AtomicBool,
    secret: Mutex<Option<String>>,
    prompts: AtomicUsize,
    /// A file written while a confirmation is open: what changes while the person reads.
    during_confirm: Mutex<Option<(PathBuf, String)>>,
}
struct Fake(Arc<Script>);
impl Prompts for Fake {
    fn confirm(&self, title: &str, message: &str, _action: &str) -> bool {
        self.0.asked.lock().unwrap().push((title.into(), message.into()));
        if let Some((path, text)) = self.0.during_confirm.lock().unwrap().take() {
            std::fs::write(path, text).unwrap();
        }
        self.0.answer.load(Ordering::SeqCst)
    }
    fn pick_folder(&self) -> Option<PathBuf> {
        self.0.folder.lock().unwrap().clone()
    }
    fn pick_files(&self) -> Option<Vec<PathBuf>> {
        self.0.files.lock().unwrap().clone()
    }
    fn save_file(&self, _suggested: &str) -> Option<PathBuf> {
        self.0.file.lock().unwrap().clone()
    }
    fn secret(&self, _repository: &str, _name: &str) -> Result<Option<String>> {
        self.0.prompts.fetch_add(1, Ordering::SeqCst);
        Ok(self.0.secret.lock().unwrap().clone())
    }
    fn notify(&self, _title: &str, body: &str) {
        self.0.notified.lock().unwrap().push(body.into());
    }
    fn open_url(&self, url: &str) -> Result<()> {
        self.0.opened.lock().unwrap().push(url.into());
        Ok(())
    }
    fn window_focused(&self) -> bool {
        self.0.focused.load(Ordering::SeqCst)
    }
}

struct Rig {
    app: App,
    script: Arc<Script>,
    root: PathBuf,
    _keep: tempfile::TempDir,
}

fn desktop_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").canonicalize().unwrap()
}

/// Seeds a state directory with two discovered jobs, using the engine's own fixture.
fn rig() -> Rig {
    let keep = tempfile::tempdir().unwrap();
    let root = keep.path().canonicalize().unwrap();
    std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700)).unwrap();
    let out =
        Command::new("bun").arg(desktop_root().join("engine/test/seed.ts")).arg(&root).output().expect("bun runs the seeding fixture");
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let config = root.join("config/comforge/dispatch.json");
    let mut env = vec![
        ("HOME".to_owned(), root.to_string_lossy().into_owned()),
        ("PATH".to_owned(), std::env::var("PATH").unwrap()),
        ("XDG_CONFIG_HOME".to_owned(), root.join("config").to_string_lossy().into_owned()),
        ("XDG_STATE_HOME".to_owned(), root.join("xdg-state").to_string_lossy().into_owned()),
        ("COMFORGE_DESKTOP_CONFIG".to_owned(), config.to_string_lossy().into_owned()),
    ];
    env.push(("NO_COLOR".into(), "1".into()));
    let launcher = Launcher {
        program: PathBuf::from("bun"),
        args: vec!["--no-env-file".into(), desktop_root().join("engine/main.ts").to_string_lossy().into_owned()],
        cwd: desktop_root(),
        env,
    };
    let script = Arc::new(Script::default());
    let app = app_over(launcher, &root, script.clone());
    Rig { app, script, root, _keep: keep }
}

/// The application over an engine, with its own state under `root` and a scripted person.
pub(super) fn app_over(launcher: Launcher, root: &Path, script: Arc<Script>) -> App {
    std::fs::create_dir_all(root.join("app")).unwrap();
    std::fs::set_permissions(root.join("app"), std::fs::Permissions::from_mode(0o700)).unwrap();
    App {
        engine: EngineClient::new(launcher.clone()),
        reads: EngineClient::new(launcher.clone()),
        audits: EngineClient::new(launcher.clone().looking()),
        audit: Default::default(),
        info: EngineInfo { launcher, verification: "development".into(), problem: None },
        supervisor: Supervisor::new(Duration::from_secs(5)),
        changes: Default::default(),
        workspace: Workspace::default(),
        store: Box::new(MemoryStore::default()),
        prompts: Box::new(Fake(script)),
        profile_lock: root.join("app/profile.lock"),
        prefs_file: root.join("app/preferences.json"),
        notified: Default::default(),
        focus_job: Default::default(),
        signing: "unsigned".into(),
        sign_in: Default::default(),
        updates: crate::update::Updates::unavailable(env!("CARGO_PKG_VERSION"), "a test build does not update"),
        credentials: Default::default(),
        files: crate::artifactfiles::ArtifactFiles::new(root),
        last_crash: None,
        window: crate::window::Log::open(root.join("app/window-health.json")),
    }
}

fn jobs(app: &App) -> Vec<Value> {
    app.engine_read("status", json!({})).unwrap()["jobs"].as_array().unwrap().clone()
}

#[test]
fn handshake_reports_the_pinned_engine_and_an_unsigned_build_says_so() {
    let r = rig();
    let boot = r.app.bootstrap();
    assert_eq!(boot["engine"]["versions"]["dispatch"], crate::engine::pinned("@comforge/dispatch"));
    assert_eq!(boot["engine"]["versions"]["cli"], crate::engine::pinned("@comforge/cli"));
    assert_eq!(boot["signing"], "unsigned");
    assert_eq!(boot["verification"], "development");
}

#[test]
fn the_window_can_read_but_cannot_reach_a_control_or_an_unlisted_method() {
    let r = rig();
    assert_eq!(jobs(&r.app).len(), 2);
    for method in ["cancel", "pause", "authorizeLocal", "setupApply", "knowledgeRebuild", "watch", "exec", "repositoryDoctor"] {
        assert_eq!(r.app.engine_read(method, json!({})).unwrap_err().code, "method-not-allowed", "{method}");
    }
    assert_eq!(r.app.engine_read("status", json!("--execute")).unwrap_err().code, "params-invalid");
    assert_eq!(r.app.engine_read("inspect", json!({ "jobId": "../../x" })).unwrap_err().code, "params-invalid");
    assert_eq!(r.app.control_submit("exec", json!({})).unwrap_err().code, "method-not-allowed");
    assert_eq!(r.app.control_submit("status", json!({})).unwrap_err().code, "method-not-allowed");
}

/// Issue #206: what the readiness, capabilities and MCP screens read. They were not on the list, so
/// each of those screens was refused, and the approval's warning about a check that cannot run was
/// silently missing.
#[test]
fn the_window_reads_readiness_capabilities_and_mcp_servers_from_the_real_engine() {
    let r = rig();
    let key = json!({ "repositoryKey": "widgets" });
    let readiness = r.app.engine_read("readiness", key.clone()).unwrap();
    assert_eq!(readiness["readiness"][0]["repository"], "widgets");
    let capabilities = r.app.engine_read("capabilities", key.clone()).unwrap();
    assert_eq!(capabilities["repositories"][0]["repository"], "widgets");
    assert!(r.app.engine_read("mcpServers", key).unwrap()["discovery"]["servers"].is_array());
    // Reached the engine, which refuses it for its own reason: this job was never verified.
    let id = jobs(&r.app)[0]["jobId"].clone();
    let e = r.app.engine_read("reconcilePlan", json!({ "jobId": id, "pullRequest": 7, "expectHead": "a".repeat(40) })).unwrap_err();
    assert_ne!(e.code, "method-not-allowed");
    // A read starts nothing and asks nobody.
    assert!(r.script.asked.lock().unwrap().is_empty());
}

/// Issue #206 R2: marking a job delivered shows the engine's own evidence, and a refused plan
/// (here: the pinned engine has no `reconcile`, or a job that is not held) asks nothing at all.
#[test]
fn a_reconciliation_the_engine_refuses_is_never_put_to_the_person() {
    let r = rig();
    let job = jobs(&r.app)[0].clone();
    let id = job["jobId"].as_str().unwrap();
    r.script.answer.store(true, Ordering::SeqCst);
    let asked = r.script.asked.lock().unwrap().len();
    let e = r.app.control_submit("reconcile", json!({ "jobId": id, "pullRequest": 7, "expectHead": "a".repeat(40) })).unwrap_err();
    assert_ne!(e.code, "cancelled");
    assert_eq!(r.script.asked.lock().unwrap().len(), asked, "no dialog for a refused plan");
    assert_eq!(jobs(&r.app).iter().find(|j| j["jobId"] == id).unwrap()["state"], "awaiting_authorization");
}

/// Issue #206 R4: the owner's MCP handshake starts a process, so it is confirmed natively first,
/// naming the server and where it comes from; declined, nothing is started.
#[test]
fn an_mcp_handshake_names_what_it_starts_and_starts_nothing_when_declined() {
    let r = rig();
    let e = r
        .app
        .control_submit("mcpProbe", json!({ "repositoryKey": "widgets", "server": "notes", "client": "claude-code", "scope": "project" }))
        .unwrap_err();
    assert_eq!(e.code, "cancelled");
    let (title, message) = r.script.asked.lock().unwrap().last().unwrap().clone();
    assert_eq!(title, "List this server's tools");
    assert!(message.contains("notes") && message.contains("the project settings of Claude Code"));
    assert!(message.contains("No tool is called"));
    let (_, policy) = {
        let _ = r.app.control_submit("mcpProbe", json!({ "repositoryKey": "widgets", "server": "docs" }));
        r.script.asked.lock().unwrap().last().unwrap().clone()
    };
    assert!(policy.contains("the policy of widgets"));
}

#[test]
fn a_control_needs_the_persons_confirmation_and_shows_the_engines_scope() {
    let r = rig();
    let job = jobs(&r.app)[0].clone();
    let id = job["jobId"].as_str().unwrap();
    // Declined: nothing changes.
    assert_eq!(r.app.control_submit("cancel", json!({ "jobId": id })).unwrap_err().code, "cancelled");
    assert_eq!(jobs(&r.app).iter().find(|j| j["jobId"] == id).unwrap()["state"], "awaiting_authorization");
    let (title, message) = r.script.asked.lock().unwrap().last().unwrap().clone();
    assert_eq!(title, "Cancel this job");
    assert!(message.contains("example/widgets") && message.contains(&format!("#{}", job["issue"])));
    // Confirmed: the engine's own outcome, and a second request is the engine's own refusal.
    r.script.answer.store(true, Ordering::SeqCst);
    let done = r.app.control_submit("cancel", json!({ "jobId": id })).unwrap();
    assert_eq!(done["result"]["outcome"], "applied");
    assert_eq!(r.app.control_submit("cancel", json!({ "jobId": id })).unwrap_err().code, "conflict");
}

#[test]
fn an_authorization_is_bound_to_the_revision_the_person_was_shown() {
    let r = rig();
    r.script.answer.store(true, Ordering::SeqCst);
    let job = jobs(&r.app)[0].clone();
    let id = job["jobId"].as_str().unwrap();
    let stale = r.app.control_submit("authorizeLocal", json!({ "jobId": id, "expectDigest": "f".repeat(64) })).unwrap_err();
    assert_eq!(stale.code, "stale");
    assert!(r.script.asked.lock().unwrap().is_empty(), "a stale request is refused before anyone is asked");
    assert_eq!(r.app.control_submit("authorizeLocal", json!({ "jobId": id })).unwrap_err().code, "stale");
    // A forged signed envelope is the engine's refusal; the job stays unauthorized.
    let forged = r
        .app
        .control_submit("authorizeSigned", json!({ "jobId": id, "envelope": { "authorization": {}, "keyId": "k", "signature": "AAAA" } }));
    assert!(forged.is_err());
    assert_eq!(jobs(&r.app).iter().find(|j| j["jobId"] == id).unwrap()["authorized"], false);
}

#[test]
fn a_follow_up_budget_is_named_in_full_and_its_stop_is_confirmed() {
    let r = rig();
    let job = jobs(&r.app)[0].clone();
    let id = job["jobId"].as_str().unwrap();
    let digest =
        r.app.engine_read("inspect", json!({ "jobId": id })).unwrap()["job"]["candidate"]["specDigest"].as_str().unwrap().to_owned();
    // Declined: nothing is sent; the dialog named the budget exactly.
    let budget = json!({ "ci": true, "reviews": true, "rounds": 2, "hours": 24, "reviewers": ["alice"] });
    let e = r.app.control_submit("authorizeLocal", json!({ "jobId": id, "expectDigest": digest, "followUp": budget })).unwrap_err();
    assert_eq!(e.code, "cancelled");
    let (_, message) = r.script.asked.lock().unwrap().last().unwrap().clone();
    assert!(message.contains("up to 2 follow-up round(s)") && message.contains("for 24 hour(s)"), "{message}");
    assert!(message.contains("correcting failed CI checks and revisions from trusted reviews"), "{message}");
    assert!(message.contains("Only reviews by: alice.") && message.contains("Nothing is merged."), "{message}");
    // Stop and resume are confirmed with their effect; anything else is refused before asking.
    assert_eq!(r.app.control_submit("followUp", json!({ "jobId": id, "action": "stop" })).unwrap_err().code, "cancelled");
    assert_eq!(r.script.asked.lock().unwrap().last().unwrap().0, "Stop follow-up rounds");
    let asked = r.script.asked.lock().unwrap().len();
    assert_eq!(r.app.control_submit("followUp", json!({ "jobId": id, "action": "merge" })).unwrap_err().code, "params-invalid");
    assert_eq!(r.script.asked.lock().unwrap().len(), asked);
}

#[test]
fn allowing_follow_up_rounds_is_named_as_a_widening() {
    let before = json!({ "repositories": { "w": { "followUp": { "ci": "observe", "reviews": "manual" } } } });
    let after = json!({ "repositories": { "w": { "followUp": { "ci": "correct", "reviews": "authorized" } } } });
    let found = widenings(&before, &after);
    assert!(found.iter().any(|w| w.contains("correct failed CI")), "{found:?}");
    assert!(found.iter().any(|w| w.contains("trusted reviews' revisions")), "{found:?}");
    assert!(widenings(&after, &before).iter().all(|w| !w.contains("follow-up")));
}

#[test]
fn a_config_save_is_validated_confirmed_revision_checked_and_names_what_it_widens() {
    let r = rig();
    let read = r.app.engine_read("configRead", json!({})).unwrap();
    let revision = read["revision"].as_str().unwrap().to_owned();
    let file = PathBuf::from(read["file"].as_str().unwrap());
    let mut draft: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    // Invalid by the engine's own schema: refused before anyone is asked.
    let mut invalid = draft.clone();
    invalid["shell"] = json!("sh -c id");
    assert_eq!(r.app.config_save(invalid, Some(revision.clone())).unwrap_err().code, "config-invalid");
    assert!(r.script.asked.lock().unwrap().is_empty());
    draft["repositories"]["widgets"]["agentPolicy"] = json!({ "mode": "enforce", "commands": ["bun run test"] });
    draft["limits"] = json!({ "maxAttempts": 2 });
    // Declined: the file is untouched.
    assert_eq!(r.app.config_save(draft.clone(), Some(revision.clone())).unwrap_err().code, "cancelled");
    assert_eq!(configfile::revision(&file).unwrap().as_deref(), Some(revision.as_str()));
    let message = r.script.asked.lock().unwrap().last().unwrap().1.clone();
    assert!(message.contains("This widens what may run") && message.contains("widgets: permits a command"), "{message}");
    // Edited elsewhere meanwhile: stale, nothing overwritten.
    let mut other: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    other["retention"] = json!({ "days": 9 });
    std::fs::write(&file, format!("{}\n", serde_json::to_string_pretty(&other).unwrap())).unwrap();
    r.script.answer.store(true, Ordering::SeqCst);
    assert_eq!(r.app.config_save(draft.clone(), Some(revision)).unwrap_err().code, "config-stale");
    assert!(std::fs::read_to_string(&file).unwrap().contains("\"days\": 9"));
    // Reloaded and saved: written, the other field kept, the file still private.
    let now = configfile::revision(&file).unwrap();
    draft["retention"] = json!({ "days": 9 });
    let saved = r.app.config_save(draft, now).unwrap();
    assert_eq!(saved["saved"], true);
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(text.contains("\"days\": 9") && text.contains("bun run test"));
    assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
    assert_eq!(r.app.engine_read("configRead", json!({})).unwrap()["revision"], saved["revision"]);
}

#[test]
fn a_retry_says_where_it_resumes_and_whether_it_spends_a_launch() {
    let kept = retry_summary(&json!({ "step": "verify", "spendsLaunch": false, "attempts": 1, "maxAttempts": 3 }));
    assert!(kept.contains("resumes at: verify") && kept.contains("uses no launch") && kept.contains("1 of 3"), "{kept}");
    let launch = retry_summary(&json!({ "step": "launch", "spendsLaunch": true, "attempts": 2, "maxAttempts": 3 }));
    assert!(launch.contains("uses one launch") && launch.contains("2 of 3"), "{launch}");
    assert!(retry_summary(&json!({})).starts_with("The engine checks"));
}

#[test]
fn widenings_are_named_and_narrowings_are_not() {
    let before = json!({ "enabled": false, "authorization": { "local": false, "revoked": ["a"] }, "repositories": { "w": { "agentPolicy": { "mode": "enforce", "commands": ["a", "b"], "secrets": { "pass": [{ "name": "K", "phases": ["verify"] }] } }, "cleanup": { "mode": "plan" } } }, "agents": { "clients": { "claude-code": {} } } });
    let after = json!({ "enabled": true, "authorization": { "local": true, "revoked": [] }, "isolation": { "deployment": "dedicated-user" }, "repositories": { "w": { "agentPolicy": { "mode": "inherit", "commands": ["a", "b", "c"], "secrets": { "pass": [{ "name": "K", "phases": ["verify", "agent"] }] } }, "cleanup": { "mode": "execute" } }, "n": {} }, "agents": { "clients": { "claude-code": { "acceptUnverifiedAuth": true } } } });
    let found = widenings(&before, &after);
    for needle in [
        "turns the dispatcher on",
        "local (unsigned)",
        "declares the deployment",
        "revocation list",
        "adds the repository n",
        "stops enforcing",
        "permits a command",
        "gives a secret",
        "without asking",
        "cannot be verified",
    ] {
        assert!(found.iter().any(|w| w.contains(needle)), "{needle}: {found:?}");
    }
    assert!(widenings(&after, &before).iter().all(|w| w.contains("declares") || w.contains("adds")), "{:?}", widenings(&after, &before));
    assert!(widenings(&before, &before).is_empty());
}

#[test]
fn a_secret_value_never_leaves_the_store_except_into_the_runtime() {
    let r = rig();
    *r.script.secret.lock().unwrap() = Some("s3cret-canary-value".into());
    let set = r.app.secret_set("widgets", "API_KEY").unwrap();
    assert_eq!(set["account"], "CFDS_WIDGETS__API_KEY");
    assert!(!set.to_string().contains("canary"));
    assert_eq!(r.app.secret_set("widgets", "bad name").unwrap_err().code, "secret-name-invalid");
    assert_eq!(r.script.prompts.load(Ordering::SeqCst), 1, "an invalid name never opens the prompt");
    let status = r.app.secret_status(vec!["CFDS_WIDGETS__API_KEY".into(), "CFDS_WIDGETS__ABSENT".into(), "GH_TOKEN".into()]).unwrap();
    assert_eq!(status, json!({ "CFDS_WIDGETS__API_KEY": "present", "CFDS_WIDGETS__ABSENT": "absent", "GH_TOKEN": "unmanaged" }));
    // Bound in the configuration, the value appears in no read, state or export.
    let file = PathBuf::from(r.app.engine_read("configRead", json!({})).unwrap()["file"].as_str().unwrap());
    let mut config: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    config["repositories"]["widgets"]["agentPolicy"] = json!({ "secrets": { "acknowledge": "agent-reads-values", "source": "environment", "pass": [{ "name": "API_KEY", "from": "CFDS_WIDGETS__API_KEY", "required": true, "phases": ["verify"] }] } });
    std::fs::write(&file, serde_json::to_string_pretty(&config).unwrap()).unwrap();
    let export = r.root.join("export.json");
    *r.script.file.lock().unwrap() = Some(export.clone());
    r.app.window.add("page-ended", &Value::Null);
    r.app.export_diagnostics().unwrap();
    let exported = std::fs::read_to_string(&export).unwrap();
    assert!(exported.contains("CFDS_WIDGETS__API_KEY"), "names are diagnostics");
    assert!(exported.contains("page-ended"), "what happened to the window is in the export (issue #214)");
    assert!(!exported.contains("canary"));
    assert!(!exported.contains(r.root.to_str().unwrap()), "personal paths are shortened");
    assert_eq!(std::fs::metadata(&export).unwrap().permissions().mode() & 0o777, 0o600);
    for value in [
        r.app.bootstrap(),
        r.app.runtime_state(),
        r.app.engine_read("configRead", json!({})).unwrap(),
        r.app.engine_read("status", json!({})).unwrap(),
    ] {
        assert!(!value.to_string().contains("canary"));
    }
    assert_eq!(
        secrets::runtime_env(&config, r.app.store.as_ref(), &[]).unwrap(),
        vec![("CFDS_WIDGETS__API_KEY".to_owned(), "s3cret-canary-value".to_owned())]
    );
    assert_eq!(r.app.secret_delete("CFDS_WIDGETS__API_KEY").unwrap_err().code, "cancelled");
    r.script.answer.store(true, Ordering::SeqCst);
    r.app.secret_delete("CFDS_WIDGETS__API_KEY").unwrap();
    assert!(secrets::runtime_env(&config, r.app.store.as_ref(), &[]).unwrap().is_empty());
}

#[test]
fn redaction_drops_free_text_values_and_personal_paths() {
    let value = json!({ "intervention": { "text": "the agent asks: token abc", "kind": "question" }, "outputTail": "log", "path": "/data/person/work", "nested": [{ "detail": { "x": 1 }, "note": "key=hunter2hunter2" }] });
    let out = redact(&value, "/data/person", &["hunter2hunter2".into()]);
    assert_eq!(out, json!({ "intervention": { "kind": "question" }, "path": "~/work", "nested": [{ "note": "key=[redacted]" }] }));
}

#[test]
fn notifications_say_little_by_default_follow_the_record_and_are_sent_once() {
    let r = rig();
    let all = jobs(&r.app);
    let (job, other) = (all[0].clone(), all[1].clone());
    let id = job["jobId"].as_str().unwrap();
    r.app.prefs_save(Prefs { notify_approval: false, ..Prefs::default() }).unwrap();
    assert_eq!(r.app.notify_attention(id, "approval").unwrap()["reason"], "category-off");
    r.app.prefs_save(Prefs::default()).unwrap();
    // The window cannot make up an alert: a discovered job has no question and no pull request.
    assert_eq!(r.app.notify_attention(id, "question").unwrap()["reason"], "not-current");
    r.app.prefs_save(Prefs { notify_delivered: true, ..Prefs::default() }).unwrap();
    assert_eq!(r.app.notify_attention(id, "delivered").unwrap()["reason"], "not-current");
    assert_eq!(r.app.notify_attention(id, "anything").unwrap_err().code, "params-invalid");
    assert_eq!(r.app.notify_attention(&format!("job-{}", "0".repeat(32)), "approval").unwrap()["reason"], "unknown-job");

    // In front, the window shows it itself: nothing pops up and nothing will move the window.
    r.script.focused.store(true, Ordering::SeqCst);
    assert_eq!(r.app.notify_attention(id, "approval").unwrap()["reason"], "window-focused");
    assert!(r.script.notified.lock().unwrap().is_empty());
    assert!(r.app.runtime_state()["focusJob"].is_null());

    // In the background: one notification, naming nothing on a locked screen by default.
    r.script.focused.store(false, Ordering::SeqCst);
    let other_id = other["jobId"].as_str().unwrap();
    assert_eq!(r.app.notify_attention(other_id, "approval").unwrap()["notified"], true);
    assert_eq!(r.app.notify_attention(other_id, "approval").unwrap()["reason"], "duplicate");
    assert_eq!(*r.script.notified.lock().unwrap(), vec!["A job needs your approval".to_owned()]);
    // While the window stays in the background, a refresh does not take the person anywhere;
    // once it is in front again, the job the notification named opens, once.
    assert!(r.app.runtime_state()["focusJob"].is_null());
    r.script.focused.store(true, Ordering::SeqCst);
    assert_eq!(r.app.runtime_state()["focusJob"], other_id);
    assert!(r.app.runtime_state()["focusJob"].is_null());

    // Detail is opt-in, and names identifiers only.
    r.script.focused.store(false, Ordering::SeqCst);
    r.app.prefs_save(Prefs { notify_detail: true, notify_blocked: true, ..Prefs::default() }).unwrap();
    r.app.notified.lock().unwrap().clear();
    assert_eq!(r.app.notify_attention(id, "approval").unwrap()["notified"], true);
    assert_eq!(r.script.notified.lock().unwrap().last().unwrap(), &format!("example/widgets #{} needs your approval", job["issue"]));

    // The application's own events: once per key, only with the category on.
    r.app.notify_app("update", "0.1.3");
    assert_eq!(r.script.notified.lock().unwrap().len(), 2, "updates are opt-in");
    r.app.prefs_save(Prefs { notify_update: true, ..Prefs::default() }).unwrap();
    r.app.notify_app("update", "0.1.3");
    r.app.notify_app("update", "0.1.3");
    assert_eq!(r.script.notified.lock().unwrap().len(), 3);
    assert_eq!(r.app.notify_test()["sent"], true);
}

#[test]
fn links_are_built_here_from_checked_parts() {
    let r = rig();
    r.app.open_link("issue", "example/widgets", 42).unwrap();
    r.app.open_link("pull", "example/widgets", 57).unwrap();
    for (kind, repository, number) in [
        ("issue", "example/widgets/../../evil", 1),
        ("issue", "evil.example/x?y", 1),
        ("url", "https://evil.example", 1),
        ("issue", "example/widgets", 0),
        ("file", "/etc/passwd", 1),
    ] {
        assert_eq!(r.app.open_link(kind, repository, number).unwrap_err().code, "link-invalid");
    }
    assert_eq!(
        *r.script.opened.lock().unwrap(),
        vec!["https://github.com/example/widgets/issues/42", "https://github.com/example/widgets/pull/57"]
    );
    assert_eq!(github_remote(concat!("git", "@", "github.com:example/widgets.git")).as_deref(), Some("example/widgets"));
    assert_eq!(github_remote("https://github.com/example/widgets").as_deref(), Some("example/widgets"));
    assert!(github_remote("https://gitlab.example/a/b.git").is_none());
    assert!(github_remote("https://github.com/a/b/c").is_none());
}

#[test]
fn preferences_are_checked_and_default_to_what_needs_the_person() {
    let r = rig();
    let defaults = r.app.prefs();
    // Action required is on; completions, deliveries and updates are opt-in; detail is off.
    assert!(defaults.notify_approval && defaults.notify_question && defaults.notify_blocked && defaults.notify_runtime);
    assert!(!defaults.notify_finished && !defaults.notify_delivered && !defaults.notify_update);
    assert!(!defaults.notify_detail && !defaults.notify_when_focused);
    assert_eq!(defaults.close_behavior, "ask");
    assert_eq!(
        r.app.prefs_save(Prefs { close_behavior: "delete-everything".into(), ..Prefs::default() }).unwrap_err().code,
        "prefs-invalid"
    );
    assert_eq!(r.app.prefs_save(Prefs { extra_path: vec!["relative".into()], ..Prefs::default() }).unwrap_err().code, "prefs-invalid");
    r.app.prefs_save(Prefs { close_behavior: "tray".into(), extra_path: vec!["/opt/tools/bin".into()], ..Prefs::default() }).unwrap();
    assert_eq!(r.app.prefs().close_behavior, "tray");
}

#[test]
fn a_readiness_check_the_engine_refuses_blocks_the_start_with_its_reason() {
    let r = rig();
    std::fs::remove_dir_all(r.root.join("widgets/.git")).unwrap();
    let refused = r.app.runtime_start().unwrap_err();
    assert_eq!(refused.code, "doctor-failed");
    let check = &refused.detail["checks"][0];
    assert_eq!(check["id"], "doctor");
    assert!(check["detail"].as_str().unwrap().contains("not inside a Git repository"), "{check}");
    assert!(!r.app.supervisor.is_active());
}

#[test]
fn the_runtime_does_not_start_while_the_readiness_check_fails_or_another_runtime_is_alive() {
    let r = rig();
    r.script.answer.store(true, Ordering::SeqCst);
    // The fixture has no signed-in agent: the engine's doctor fails, so nothing starts.
    let refused = r.app.runtime_start().unwrap_err();
    assert_eq!(refused.code, "doctor-failed");
    assert!(refused.detail["checks"].as_array().unwrap().iter().any(|c| c["id"].as_str().unwrap().starts_with("agent:")));
    assert!(!r.app.supervisor.is_active());
    assert_eq!(r.app.runtime_state()["state"], "stopped");
    // A dispatcher started elsewhere is running on this state: observed, never replaced.
    let state = PathBuf::from(r.app.engine_read("configRead", json!({})).unwrap()["stateDirectory"].as_str().unwrap());
    std::fs::write(state.join("heartbeat.json"), format!("{{\"at\":\"{}\"}}\n", now_iso())).unwrap();
    assert_eq!(r.app.runtime_state()["state"], "external");
    assert_eq!(r.app.runtime_start().unwrap_err().code, "runtime-external");
    assert_eq!(r.app.runtime_stop("drain").unwrap_err().code, "runtime-not-running");
    // Pause and resume are the engine's shared flag and work on an external runtime too.
    assert_eq!(r.app.runtime_pause(true).unwrap()["paused"], true);
    assert_eq!(r.app.runtime_pause(false).unwrap()["paused"], false);
}

/// Our own runtime's last heartbeat right after it ended: an engine before CLI 0.28.0 says only
/// that it is recent (not stale); 0.28.0 and later name the writer and say it stopped or exited
/// (`stopped`, `runtime.process`), and call it stale however recent the beat. Either way it is
/// the runtime this application ran, which is what these tests are about.
fn our_last_heartbeat(heartbeat: &Value) -> bool {
    heartbeat["stale"] == false || heartbeat["stopped"] == true || heartbeat["runtime"]["process"] == "exited"
}

#[test]
fn the_real_runtime_child_starts_once_drains_and_leaves_no_duplicate() {
    let r = rig();
    // Paused: the real loop runs without taking work, so no tracker is read.
    r.app.runtime_pause(true).unwrap();
    let config = r.app.engine_read("configRead", json!({})).unwrap();
    let start = |attended: bool| {
        let lock = ProfileLock::acquire(&r.app.profile_lock)?;
        r.app.supervisor.start(&r.app.info.launcher, lock, attended, &[], config["stateDirectory"].as_str().unwrap(), &now_iso())
    };
    start(true).unwrap();
    let end = std::time::Instant::now() + Duration::from_secs(20);
    // The state comes from the child's own event, the heartbeat from the engine's loop a moment
    // later: wait for both (under load the first can arrive before the second is written).
    let ready = |s: &Value| s["state"] == "paused" && s["heartbeat"]["stale"] == false;
    while !ready(&r.app.runtime_state()) && std::time::Instant::now() < end {
        std::thread::sleep(Duration::from_millis(100));
    }
    let state = r.app.runtime_state();
    assert_eq!(state["state"], "paused");
    assert_eq!(state["heartbeat"]["stale"], false, "the engine's own heartbeat");
    // Double launch: refused by the profile lock, and by the supervisor.
    assert_eq!(start(true).unwrap_err().code, "runtime-owned-elsewhere");
    assert_eq!(r.app.runtime_start().unwrap_err().code, "runtime-already-running");
    r.app.runtime_stop("drain").unwrap();
    assert!(r.app.supervisor.wait_stopped(Duration::from_secs(20)));
    match r.app.supervisor.view().phase {
        crate::supervisor::Phase::Exited { ok, mode, .. } => {
            assert!(ok);
            assert_eq!(mode.as_deref(), Some("attended"));
        }
        other => panic!("unexpected {other:?}"),
    }
    // Issue #206: its last heartbeat is still recent, and it is ours: stopped, not "started
    // outside this application", and a new start is not refused as another runtime's.
    let after = r.app.runtime_state();
    assert!(our_last_heartbeat(&after["heartbeat"]), "the heartbeat is ours, recent or reported ended: {}", after["heartbeat"]);
    assert_eq!(after["state"], "stopped");
    assert!(crate::profile::last_exit(&r.app.profile_lock).is_some(), "the exit is kept for the next session");
    // Without the person's consent the engine itself refuses an undeclared deployment.
    start(false).unwrap();
    assert!(r.app.supervisor.wait_stopped(Duration::from_secs(20)));
    match r.app.supervisor.view().phase {
        crate::supervisor::Phase::Exited { ok, error, .. } => {
            assert!(!ok);
            assert_eq!(error.unwrap()["detail"]["reason"], "isolation-unsupported");
        }
        other => panic!("unexpected {other:?}"),
    }
}
/// Issue #206 R4: the dispatcher killed outright (no drain, no exit line) while its heartbeat is
/// still fresh is this application's own crashed runtime: never "external", never "unverified",
/// and a new start is not refused as another runtime's. Nothing else is signalled.
#[test]
fn a_killed_runtime_is_ours_crashed_not_another_runtime() {
    let r = rig();
    r.app.runtime_pause(true).unwrap();
    let config = r.app.engine_read("configRead", json!({})).unwrap();
    let lock = ProfileLock::acquire(&r.app.profile_lock).unwrap();
    r.app.supervisor.start(&r.app.info.launcher, lock, true, &[], config["stateDirectory"].as_str().unwrap(), &now_iso()).unwrap();
    let end = std::time::Instant::now() + Duration::from_secs(20);
    while r.app.runtime_state()["heartbeat"]["stale"] != false && std::time::Instant::now() < end {
        std::thread::sleep(Duration::from_millis(100));
    }
    let pid = r.app.supervisor.view().pid.expect("a running child");
    // SIGKILL: no drain, no exit line, the heartbeat file left as it was.
    // Sent from outside, as a crash or `kill -9` would be: the supervisor alone signals its child.
    let killed = std::process::Command::new("/bin/kill").args(["-KILL", &pid.to_string()]).status().unwrap();
    assert!(killed.success());
    assert!(r.app.supervisor.wait_stopped(Duration::from_secs(20)));
    let after = r.app.runtime_state();
    assert!(our_last_heartbeat(&after["heartbeat"]), "its last heartbeat is ours, recent or reported ended: {}", after["heartbeat"]);
    assert_eq!(after["state"], "crashed");
    // The exit is recorded for the next session too; a start is not refused as someone else's.
    assert!(crate::profile::last_exit(&r.app.profile_lock).is_some());
    let refused = r.app.runtime_start().err().map(|e| e.code);
    assert_ne!(refused.as_deref(), Some("runtime-external"));
    assert_ne!(refused.as_deref(), Some("runtime-unverified"));
}

fn go_repository(root: &Path) -> PathBuf {
    let repo = root.join("api");
    std::fs::create_dir_all(&repo).unwrap();
    std::fs::write(repo.join("go.mod"), "module example.com/api\n\ngo 1.22\n").unwrap();
    std::fs::write(repo.join("main.go"), "package main\n\nfunc main() {}\n").unwrap();
    let git = |args: &[&str]| {
        let ok = Command::new("git")
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.invalid"])
            .args(args)
            .current_dir(&repo)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .output()
            .unwrap()
            .status
            .success();
        assert!(ok, "git {args:?}");
    };
    git(&["init", "-q", "-b", "main", "."]);
    git(&["add", "."]);
    git(&["commit", "-q", "-m", "init"]);
    git(&["remote", "add", "origin", "https://github.com/example/api.git"]);
    repo
}

#[test]
fn repository_setup_is_previewed_bound_confirmed_and_applied_once() {
    let r = rig();
    let repo = go_repository(&r.root);
    // The window holds a handle from the native picker, never a path.
    *r.script.folder.lock().unwrap() = Some(repo.clone());
    let picked = r.app.repository_pick().unwrap();
    let handle = picked["handle"].as_str().unwrap().to_owned();
    assert_eq!(picked["repository"], "example/api");
    assert_eq!(r.app.repository_read("/etc", "repositoryDoctor", json!({})).unwrap_err().code, "repository-unknown");
    assert_eq!(r.app.repository_read(&handle, "setupApply", json!({})).unwrap_err().code, "method-not-allowed");
    *r.script.folder.lock().unwrap() = Some(r.root.clone());
    assert_eq!(r.app.repository_pick().unwrap_err().code, "checkout-invalid", "not a repository");

    let doctor = r.app.repository_read(&handle, "repositoryDoctor", json!({ "offline": true })).unwrap();
    assert_eq!(doctor["onboarding"]["state"], "uninitialized");
    let listing = || {
        let mut names: Vec<String> =
            std::fs::read_dir(&repo).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    };
    let before = listing();
    let choices = json!({ "policies": true, "tdd": "off", "offline": true });
    let first = r.app.repository_preview(&handle, "setup", choices.clone()).unwrap();
    assert!(first["files"].as_array().unwrap().iter().any(|f| f == "comforge.config.json"));
    assert_eq!(listing(), before, "a preview writes nothing");
    let plan = |v: &Value| (v["plan"]["planId"].as_str().unwrap().to_owned(), v["plan"]["digest"].as_str().unwrap().to_owned());

    // Declined: nothing written, and the plan is spent.
    let (id, digest) = plan(&first);
    assert_eq!(r.app.repository_apply(&id, &digest, None).unwrap_err().code, "cancelled");
    assert_eq!(listing(), before);
    assert_eq!(r.app.repository_apply(&id, &digest, None).unwrap_err().code, "plan-unknown");

    // An edit after the preview: the reviewed plan no longer describes what would be written.
    r.script.answer.store(true, Ordering::SeqCst);
    let second = r.app.repository_preview(&handle, "setup", choices.clone()).unwrap();
    std::fs::write(repo.join("comforge.hygiene.json"), "{\"mine\": true}\n").unwrap();
    let (id, digest) = plan(&second);
    assert_eq!(r.app.repository_apply(&id, &digest, None).unwrap_err().code, "plan-stale");
    assert_eq!(std::fs::read_to_string(repo.join("comforge.hygiene.json")).unwrap(), "{\"mine\": true}\n");
    assert!(!repo.join("comforge.config.json").exists());

    // Reviewed again and confirmed: written; the person's own policy file is kept as it is.
    let third = r.app.repository_preview(&handle, "setup", choices.clone()).unwrap();
    let (id, digest) = plan(&third);
    let applied = r.app.repository_apply(&id, &digest, None).unwrap();
    assert_eq!(applied["applied"]["written"], true);
    assert!(repo.join("comforge.config.json").exists());
    assert_eq!(std::fs::read_to_string(repo.join("comforge.hygiene.json")).unwrap(), "{\"mine\": true}\n");
    assert!(!repo.join("package.json").exists(), "a Go repository stays a Go repository");
    let asked = r.script.asked.lock().unwrap().last().unwrap().1.clone();
    assert!(asked.contains("comforge.config.json") && asked.contains("Nothing is committed or pushed"));
    // Written locally is a plan, not readiness.
    let doctor = r.app.repository_read(&handle, "repositoryDoctor", json!({ "offline": true })).unwrap();
    assert_eq!(doctor["onboarding"]["state"], "local-plan");
    assert_eq!(r.app.repository_preview(&handle, "delete", json!({})).unwrap_err().code, "method-not-allowed");
    assert_eq!(r.app.repository_preview(&handle, "setup", json!({ "force": true })).unwrap_err().code, "params-invalid");
}

#[test]
fn a_policy_edit_is_judged_by_the_engine_named_in_the_confirmation_and_bound_to_the_file() {
    let r = rig();
    let repo = go_repository(&r.root);
    *r.script.folder.lock().unwrap() = Some(repo.clone());
    let handle = r.app.repository_pick().unwrap()["handle"].as_str().unwrap().to_owned();
    let hygiene = json!({
        "schema": "comforge-hygiene-policy/v1",
        "pathSets": { "decisions": [{ "glob": "docs/decisions/*.md", "reason": "kept" }] },
        "files": { "ignoreDirectories": ["vendor"] },
        "rules": [
            { "id": "decisions-kept", "type": "protected-change", "severity": "error", "set": "decisions", "changes": ["D", "R"] },
            { "id": "big", "type": "large-file", "severity": "error", "maxBytes": 1048576, "remediation": "shown nowhere in the editor" }
        ]
    });
    let file = repo.join("comforge.hygiene.json");
    std::fs::write(&file, format!("{}\n", serde_json::to_string_pretty(&hygiene).unwrap())).unwrap();
    let read = r.app.repository_read(&handle, "policyRead", json!({ "kind": "hygiene" })).unwrap();
    assert_eq!(read["exists"], true);

    // A relaxation (the rule is removed): previewed, and named in the native confirmation.
    let mut draft = hygiene.clone();
    draft["rules"] = json!([hygiene["rules"][1].clone()]);
    let preview = r.app.repository_preview(&handle, "policy", json!({ "kind": "hygiene", "draft": draft })).unwrap();
    assert_eq!(preview["files"], json!(["comforge.hygiene.json"]));
    assert!(["relaxed", "mixed"].contains(&preview["preview"]["classification"].as_str().unwrap()));
    let plan = |v: &Value| (v["plan"]["planId"].as_str().unwrap().to_owned(), v["plan"]["digest"].as_str().unwrap().to_owned());
    let (id, digest) = plan(&preview);
    assert_eq!(r.app.repository_apply(&id, &digest, None).unwrap_err().code, "cancelled");
    let asked = r.script.asked.lock().unwrap().last().unwrap().1.clone();
    assert!(asked.contains("RELAXES the policy") && asked.contains("owner's review"), "{asked}");

    // Changed on disk after the preview: refused, the person's file kept.
    r.script.answer.store(true, Ordering::SeqCst);
    let preview = r.app.repository_preview(&handle, "policy", json!({ "kind": "hygiene", "draft": draft })).unwrap();
    std::fs::write(&file, "{\"schema\": \"comforge-hygiene-policy/v1\", \"rules\": []}\n").unwrap();
    let (id, digest) = plan(&preview);
    assert_eq!(r.app.repository_apply(&id, &digest, None).unwrap_err().code, "plan-stale");
    assert!(std::fs::read_to_string(&file).unwrap().contains("\"rules\": []"));

    // Reviewed again and confirmed: exactly the previewed text, unknown values kept.
    std::fs::write(&file, format!("{}\n", serde_json::to_string_pretty(&hygiene).unwrap())).unwrap();
    let preview = r.app.repository_preview(&handle, "policy", json!({ "kind": "hygiene", "draft": draft })).unwrap();
    let (id, digest) = plan(&preview);
    let applied = r.app.repository_apply(&id, &digest, None).unwrap();
    assert_eq!(applied["applied"]["written"], true);
    let written: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    assert_eq!(written["files"], json!({ "ignoreDirectories": ["vendor"] }));
    assert_eq!(written["rules"], json!([hygiene["rules"][1].clone()]));
    // A draft the policy engine cannot parse is refused before any plan exists.
    let invalid = json!({ "schema": "comforge-hygiene-policy/v1", "rules": [{ "id": "x", "type": "nope", "severity": "error" }] });
    assert_eq!(
        r.app.repository_preview(&handle, "policy", json!({ "kind": "hygiene", "draft": invalid })).unwrap_err().code,
        "policy-invalid"
    );
}

#[test]
fn an_event_targets_secret_is_stored_natively_and_reaches_only_the_runtime_under_its_variable() {
    let r = rig();
    r.script.answer.store(true, Ordering::SeqCst);
    *r.script.secret.lock().unwrap() = Some("whsec_0123456789abcdef".into());
    let stored = r.app.webhook_secret_set("host").unwrap();
    let account = stored["account"].as_str().unwrap().to_owned();
    assert_eq!(account, "CFDS_WEBHOOK_HOST__SIGNING_SECRET");
    assert!(stored.get("value").is_none());
    let config = json!({ "events": { "webhooks": [{ "id": "host", "url": "https://host.example/events", "secretEnv": account, "repositories": ["example/widgets"] }] } });
    let env = secrets::runtime_env(&config, r.app.store.as_ref(), &[]).unwrap();
    assert_eq!(env, vec![(account.clone(), "whsec_0123456789abcdef".to_owned())]);
    // A variable the person named themselves is theirs: never read from the store.
    let theirs = json!({ "events": { "webhooks": [{ "id": "host", "secretEnv": "MY_OWN_SECRET" }] } });
    assert!(secrets::bound_accounts(&theirs).is_empty());
    *r.script.secret.lock().unwrap() = Some("short".into());
    assert_eq!(r.app.webhook_secret_set("host").unwrap_err().code, "secret-too-short");
    assert_eq!(r.app.webhook_secret_set("../x").unwrap_err().code, "webhook-invalid");
}

#[test]
fn a_new_event_target_or_one_that_sends_more_is_named_before_saving() {
    let before = json!({ "events": { "webhooks": [{ "id": "host", "url": "https://a.example/e", "repositories": ["o/a"] }] } });
    let after = json!({ "events": { "webhooks": [
        { "id": "host", "url": "https://a.example/e", "repositories": ["o/a", "o/b"], "lifecycle": true,
          "interventionDetail": { "recipientKeyId": "k", "recipientPublicKeyPem": "pem" } },
        { "id": "second", "url": "https://b.example/e", "repositories": ["o/a"] }
    ] } });
    let found = widenings(&before, &after);
    for needle in [
        "sends job events to https://b.example/e (target second)",
        "changes which repositories",
        "lifecycle events to target host",
        "questions, sealed, to target host",
    ] {
        assert!(found.iter().any(|w| w.contains(needle)), "{needle}: {found:?}");
    }
    assert!(widenings(&after, &before).iter().all(|w| !w.contains("sends")), "removing a target sends nothing new");
}

#[test]
fn a_github_sign_in_starts_only_when_the_person_confirms() {
    let r = rig();
    assert_eq!(r.app.github_sign_in_state()["state"], "none");
    assert_eq!(r.app.github_sign_in().unwrap_err().code, "cancelled");
    assert_eq!(r.app.github_sign_in_state()["state"], "none");
    let asked = r.script.asked.lock().unwrap().last().unwrap().1.clone();
    assert!(asked.contains("never sees it"), "{asked}");
}

#[test]
fn an_issue_title_is_one_bounded_line_and_only_for_a_real_issue() {
    assert_eq!(clean_title("  Fix\tthe\nimporter\u{7}  "), "Fix the importer");
    assert_eq!(clean_title(&"x".repeat(500)).len(), 160);
    let r = rig();
    assert_eq!(r.app.issue_title("not a repo", 3).unwrap_err().code, "link-invalid");
    assert_eq!(r.app.issue_title("example/widgets", 0).unwrap_err().code, "link-invalid");
}

/// An update source that offers one newer version and counts what it is asked to do.
#[derive(Default)]
struct OneUpdate {
    installs: Arc<AtomicUsize>,
}
impl crate::update::UpdateSource for OneUpdate {
    fn check(&self) -> std::result::Result<Option<crate::update::Offer>, crate::update::UpdateError> {
        Ok(Some(crate::update::Offer { version: "999.0.0".into(), notes: Some("Notes from the feed.".into()), published: None }))
    }
    fn download(&self, _progress: &dyn Fn(u64, Option<u64>)) -> std::result::Result<(), crate::update::UpdateError> {
        Ok(())
    }
    fn install(&self) -> std::result::Result<(), crate::update::UpdateError> {
        self.installs.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

#[test]
fn an_update_is_installed_only_after_the_person_confirms_and_then_nothing_uses_the_engine() {
    let mut r = rig();
    let installs = Arc::new(AtomicUsize::new(0));
    r.app.updates = crate::update::Updates::new(env!("CARGO_PKG_VERSION"), Box::new(OneUpdate { installs: installs.clone() }), None);
    // Nothing downloaded yet: nothing to install, and nobody is asked.
    assert_eq!(r.app.update_install().unwrap_err().code, "update-not-ready");
    assert_eq!(r.app.update_check()["status"], "available");
    r.app.update_download();
    let state = r.app.update_state();
    assert_eq!(state["status"], "downloaded");
    assert_eq!(state["automatic"], json!({ "check": true, "install": false }));
    // Declined: the package is kept and nothing is replaced.
    r.script.answer.store(false, Ordering::SeqCst);
    assert_eq!(r.app.update_install().unwrap_err().code, "cancelled");
    assert_eq!(installs.load(Ordering::SeqCst), 0);
    assert_eq!(r.app.update_state()["status"], "downloaded");
    let asked = r.script.asked.lock().unwrap().last().cloned().unwrap();
    assert_eq!(asked.0, "Install the update");
    assert!(asked.1.contains("999.0.0") && asked.1.contains("signature verified") && asked.1.contains("not changed"), "{}", asked.1);
    // The engine still answers while the update only waits.
    assert!(r.app.engine_read("status", json!({})).is_ok());
    // Quitting without the opt-in installs nothing.
    r.app.update_on_quit();
    assert_eq!(installs.load(Ordering::SeqCst), 0);
    // Confirmed: installed once; from then on this process starts no engine from the bundle.
    r.script.answer.store(true, Ordering::SeqCst);
    assert_eq!(r.app.update_install().unwrap()["installed"], "999.0.0");
    assert_eq!(installs.load(Ordering::SeqCst), 1);
    assert_eq!(r.app.engine_read("status", json!({})).unwrap_err().code, "update-installed");
    assert_eq!(r.app.runtime_start().unwrap_err().code, "update-installed");
    assert_eq!(r.app.update_install().unwrap_err().code, "update-not-ready");
    assert_eq!(installs.load(Ordering::SeqCst), 1);
}

#[test]
fn an_update_is_never_installed_while_the_dispatcher_runs_and_the_opt_in_installs_on_quit_once_it_stopped() {
    let mut r = rig();
    let installs = Arc::new(AtomicUsize::new(0));
    r.app.updates = crate::update::Updates::new(env!("CARGO_PKG_VERSION"), Box::new(OneUpdate { installs: installs.clone() }), None);
    r.app.prefs_save(Prefs { update_install: true, ..Prefs::default() }).unwrap();
    r.app.update_check();
    r.app.update_download();
    let config = r.app.engine_read("configRead", json!({})).unwrap();
    let lock = ProfileLock::acquire(&r.app.profile_lock).unwrap();
    r.app.supervisor.start(&r.app.info.launcher, lock, true, &[], config["stateDirectory"].as_str().unwrap(), &now_iso()).unwrap();
    assert!(r.app.supervisor.is_active());
    r.script.answer.store(true, Ordering::SeqCst);
    let asked_before = r.script.asked.lock().unwrap().len();
    // Listening: refused before anyone is asked, on quit as well, and the package is kept.
    assert_eq!(r.app.update_install().unwrap_err().code, "update-deferred");
    r.app.update_on_quit();
    assert_eq!(r.script.asked.lock().unwrap().len(), asked_before);
    assert_eq!(installs.load(Ordering::SeqCst), 0);
    let waiting = r.app.update_state();
    assert_eq!(waiting["status"], "downloaded");
    assert!(waiting["waiting"].as_str().unwrap().contains("dispatcher is listening"));
    // Stopped: the opt-in installs on the way out, without a dialog.
    r.app.supervisor.drain().unwrap();
    assert!(r.app.supervisor.wait_stopped(Duration::from_secs(20)));
    r.app.update_on_quit();
    assert_eq!(installs.load(Ordering::SeqCst), 1);
    assert_eq!(r.script.asked.lock().unwrap().len(), asked_before);
    assert_eq!(r.app.update_state()["status"], "installed");
}

#[test]
fn update_preferences_default_to_checking_and_asking_and_old_files_still_read() {
    let r = rig();
    assert_eq!((r.app.prefs().update_check, r.app.prefs().update_install), (true, false));
    // A preferences file written before updates existed.
    std::fs::write(&r.app.prefs_file, r#"{"notifyApproval":true,"closeBehavior":"tray","extraPath":[]}"#).unwrap();
    let prefs = r.app.prefs();
    assert!(prefs.notify_approval && prefs.update_check && !prefs.update_install);
    assert_eq!(r.app.update_state()["automatic"], json!({ "check": true, "install": false }));
    r.app.prefs_save(Prefs { update_check: false, ..Prefs::default() }).unwrap();
    assert!(!r.app.update_due());
}

#[test]
fn files_are_picked_natively_and_a_plan_names_handles_never_paths() {
    let r = rig();
    let dir = r.root.join("evidence");
    std::fs::create_dir_all(&dir).unwrap();
    let shot = dir.join("before.png");
    std::fs::write(&shot, b"png").unwrap();
    std::fs::write(dir.join(".env"), b"TOKEN=x").unwrap();
    *r.script.files.lock().unwrap() = None;
    assert_eq!(r.app.artifact_pick().unwrap_err().code, "cancelled");
    *r.script.files.lock().unwrap() = Some(vec![shot.clone(), dir.join(".env"), dir.clone()]);
    let picked = r.app.artifact_pick().unwrap();
    let files = picked["files"].as_array().unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["name"], "before.png");
    assert_eq!(files[0]["bytes"], 3);
    assert!(files[0]["handle"].as_str().unwrap().starts_with("file-"));
    assert!(!picked.to_string().contains(dir.to_str().unwrap()), "no path reaches the window");
    assert_eq!(picked["refused"].as_array().unwrap().len(), 2);
    *r.script.files.lock().unwrap() = Some((0..11).map(|_| shot.clone()).collect());
    assert_eq!(r.app.artifact_pick().unwrap_err().code, "file-invalid");

    // A plan's files are handles; a path or an unknown handle never reaches the engine.
    let repo = r.root.join("repo");
    std::fs::create_dir_all(repo.join(".git")).unwrap();
    *r.script.folder.lock().unwrap() = Some(repo);
    let handle = r.app.repository_pick().unwrap()["handle"].as_str().unwrap().to_owned();
    for files in [json!(["/etc/passwd"]), json!(["file-999"]), json!([]), json!("file-1")] {
        let e = r.app.repository_preview(&handle, "artifacts", json!({ "issue": 7, "purpose": "input", "files": files })).unwrap_err();
        assert!(["file-unknown", "params-invalid"].contains(&e.code.as_str()), "{}", e.code);
    }
    // A grant is given when publishing (a specification or an attachment), never with a preview.
    let e =
        r.app.repository_preview(&handle, "spec", json!({ "ticket": "DEMO-1", "title": "T", "body": "B", "envelope": {} })).unwrap_err();
    assert_eq!(e.code, "params-invalid");
    assert_eq!(r.app.repository_preview(&handle, "shell", json!({})).unwrap_err().code, "method-not-allowed");
    assert!(r.script.asked.lock().unwrap().is_empty(), "nothing was confirmed: nothing was about to be written");
}

#[test]
fn env_discovery_names_variables_and_import_stores_only_the_selected_values() {
    let r = rig();
    let checkout = r.root.join("widgets");
    std::fs::write(
        checkout.join(".env"),
        "OPENROUTER_API_KEY=sentinel-openrouter-0001\nGITHUB_TOKEN=ghp_sentinel_value_0002\nEMPTY_ONE=\n",
    )
    .unwrap();
    std::fs::write(checkout.join(".env.example"), "OPENROUTER_API_KEY=\n").unwrap();
    let found = r.app.env_discover("widgets").unwrap();
    let shown = found.to_string();
    assert!(!shown.contains("sentinel"), "discovery shows names, never values: {shown}");
    let files = found["files"].as_array().unwrap();
    assert_eq!(files.iter().map(|f| f["file"].as_str().unwrap()).collect::<Vec<_>>(), [".env", ".env.example"]);
    assert_eq!(files[1]["template"], true);
    let entries = &files[0]["entries"];
    let status = |n: &str| entries.as_array().unwrap().iter().find(|e| e["name"] == n).unwrap()["status"].clone();
    assert_eq!(
        (status("OPENROUTER_API_KEY"), status("GITHUB_TOKEN"), status("EMPTY_ONE")),
        (json!("ok"), json!("reserved"), json!("empty"))
    );
    let handle = files[0]["handle"].as_str().unwrap().to_owned();

    // Declined: nothing stored. A reserved name is refused before anything is asked.
    assert_eq!(r.app.env_import("widgets", vec![sel(&handle, &["OPENROUTER_API_KEY".into()])]).unwrap_err().code, "cancelled");
    assert_eq!(r.app.env_import("widgets", vec![sel(&handle, &["GITHUB_TOKEN".into()])]).unwrap_err().code, "env-name-ineligible");
    assert_eq!(r.app.secret_status(vec!["CFDS_WIDGETS__OPENROUTER_API_KEY".into()]).unwrap()["CFDS_WIDGETS__OPENROUTER_API_KEY"], "absent");

    r.script.answer.store(true, Ordering::SeqCst);
    let imported = r.app.env_import("widgets", vec![sel(&handle, &["OPENROUTER_API_KEY".into()])]).unwrap();
    assert!(!imported.to_string().contains("sentinel"));
    assert_eq!(imported["stored"][0]["account"], "CFDS_WIDGETS__OPENROUTER_API_KEY");
    assert_eq!(r.app.store.get("CFDS_WIDGETS__OPENROUTER_API_KEY").unwrap().as_deref(), Some("sentinel-openrouter-0001"));
    let (_, message) = r.script.asked.lock().unwrap().last().cloned().unwrap();
    assert!(message.contains("OPENROUTER_API_KEY") && !message.contains("sentinel"));

    // A second import of the same name is a rotation, named in the confirmation.
    r.app.env_import("widgets", vec![sel(&handle, &["OPENROUTER_API_KEY".into()])]).unwrap();
    assert!(r.script.asked.lock().unwrap().last().unwrap().1.contains("Replaces the stored value of: OPENROUTER_API_KEY"));

    // The file changed since it was discovered: discover it again.
    std::fs::write(checkout.join(".env"), "OPENROUTER_API_KEY=sentinel-openrouter-0003\n").unwrap();
    assert_eq!(r.app.env_import("widgets", vec![sel(&handle, &["OPENROUTER_API_KEY".into()])]).unwrap_err().code, "env-changed");
    // Another repository key cannot take this repository's file.
    let file = PathBuf::from(r.app.engine_read("configRead", json!({})).unwrap()["file"].as_str().unwrap());
    let mut config: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    let other = r.root.join("other");
    std::fs::create_dir_all(&other).unwrap();
    assert!(Command::new("git").args(["init", "-q"]).arg(&other).status().unwrap().success());
    config["repositories"]["other"] = json!({ "repository": "example/other", "repositoryId": 99, "checkout": other.to_string_lossy() });
    std::fs::write(&file, serde_json::to_string_pretty(&config).unwrap()).unwrap();
    let fresh = r.app.env_discover("widgets").unwrap();
    let again = fresh["files"][0]["handle"].as_str().unwrap().to_owned();
    assert_eq!(r.app.env_import("other", vec![sel(&again, &["OPENROUTER_API_KEY".into()])]).unwrap_err().code, "env-repository-mismatch");
    assert!(r.app.store.get("CFDS_OTHER__OPENROUTER_API_KEY").unwrap().is_none());
}

#[test]
fn a_linked_env_file_is_not_followed() {
    let r = rig();
    let checkout = r.root.join("widgets");
    std::fs::write(r.root.join("elsewhere.env"), "API_KEY=sentinel-linked-0004\n").unwrap();
    std::os::unix::fs::symlink(r.root.join("elsewhere.env"), checkout.join(".env.local")).unwrap();
    let found = r.app.env_discover("widgets").unwrap();
    assert!(found["files"].as_array().unwrap().is_empty());
    assert_eq!(found["problems"][0]["file"], ".env.local");
    assert!(!found.to_string().contains("sentinel"));
}

/// A credential store that refuses one account, to prove an import is all or nothing.
struct Refusing(MemoryStore, &'static str);
impl SecretStore for Refusing {
    fn set(&self, account: &str, value: &str) -> Result<()> {
        if account == self.1 {
            return Err(AppError::new("secret-store-unavailable", "refused for the test"));
        }
        self.0.set(account, value)
    }
    fn get(&self, account: &str) -> Result<Option<String>> {
        self.0.get(account)
    }
    fn delete(&self, account: &str) -> Result<()> {
        self.0.delete(account)
    }
}

#[test]
fn an_import_the_store_refuses_part_way_restores_what_was_there() {
    let mut r = rig();
    let store = MemoryStore::default();
    store.set("CFDS_WIDGETS__FIRST_API_KEY", "earlier-value-0005").unwrap();
    r.app.store = Box::new(Refusing(store, "CFDS_WIDGETS__SECOND_API_KEY"));
    std::fs::write(
        r.root.join("widgets/.env"),
        "FIRST_API_KEY=sentinel-first-0006\nSECOND_API_KEY=sentinel-second-0007\nTHIRD_API_KEY=sentinel-third-0008\n",
    )
    .unwrap();
    let found = r.app.env_discover("widgets").unwrap();
    let handle = found["files"][0]["handle"].as_str().unwrap().to_owned();
    r.script.answer.store(true, Ordering::SeqCst);
    let names = ["THIRD_API_KEY".into(), "FIRST_API_KEY".into(), "SECOND_API_KEY".into()];
    let e = r.app.env_import("widgets", vec![sel(&handle, &names)]).unwrap_err();
    assert_eq!(e.code, "secret-store-unavailable");
    assert!(e.message.contains("nothing was changed"));
    assert_eq!(r.app.store.get("CFDS_WIDGETS__FIRST_API_KEY").unwrap().as_deref(), Some("earlier-value-0005"));
    assert!(r.app.store.get("CFDS_WIDGETS__THIRD_API_KEY").unwrap().is_none());
}

fn sel(handle: &str, names: &[String]) -> crate::app::environment::Selection {
    crate::app::environment::Selection { handle: handle.to_owned(), names: names.to_vec() }
}

/// A credential store with faults chosen per account: a read that fails, a write that fails, a
/// removal that fails, a write that reports success but stores something else.
#[derive(Default)]
struct Faulty {
    inner: MemoryStore,
    get_fails: Mutex<Vec<String>>,
    set_fails: Mutex<Vec<String>>,
    delete_fails: Mutex<Vec<String>>,
    lies: Mutex<Vec<String>>,
}
impl SecretStore for Faulty {
    fn set(&self, account: &str, value: &str) -> Result<()> {
        if self.set_fails.lock().unwrap().iter().any(|a| a == account) {
            return Err(AppError::new("secret-store-unavailable", "refused for the test"));
        }
        if self.lies.lock().unwrap().iter().any(|a| a == account) {
            return self.inner.set(account, "something-else-entirely");
        }
        self.inner.set(account, value)
    }
    fn get(&self, account: &str) -> Result<Option<String>> {
        if self.get_fails.lock().unwrap().iter().any(|a| a == account) {
            return Err(AppError::new("secret-store-unavailable", "unreadable for the test"));
        }
        self.inner.get(account)
    }
    fn delete(&self, account: &str) -> Result<()> {
        if self.delete_fails.lock().unwrap().iter().any(|a| a == account) {
            return Err(AppError::new("secret-store-unavailable", "refused for the test"));
        }
        self.inner.delete(account)
    }
}

/// The rig's store, shared with the test so it can change the faults between calls.
struct SharedFaulty(Arc<Faulty>);
impl SecretStore for SharedFaulty {
    fn set(&self, account: &str, value: &str) -> Result<()> {
        self.0.set(account, value)
    }
    fn get(&self, account: &str) -> Result<Option<String>> {
        self.0.get(account)
    }
    fn delete(&self, account: &str) -> Result<()> {
        self.0.delete(account)
    }
}

fn faulty_rig(env: &str) -> (Rig, String, Arc<Faulty>) {
    let mut r = rig();
    let store = Arc::new(Faulty::default());
    r.app.store = Box::new(SharedFaulty(store.clone()));
    std::fs::write(r.root.join("widgets/.env"), env).unwrap();
    let found = r.app.env_discover("widgets").unwrap();
    let handle = found["files"][0]["handle"].as_str().unwrap().to_owned();
    r.script.answer.store(true, Ordering::SeqCst);
    (r, handle, store)
}

/// Issue #206 §3: one value the store will not read is that value's state, not every row's
/// "no value stored"; the others are still told apart, and no value or error text leaves.
#[test]
fn a_value_the_store_refuses_to_read_is_unreadable_and_the_others_are_still_known() {
    let (r, _handle, store) = faulty_rig("A_API_KEY=sentinel-a-00000001\n");
    store.inner.set("CFDS_WIDGETS__PRESENT", "canary-present-0001").unwrap();
    store.get_fails.lock().unwrap().push("CFDS_WIDGETS__DENIED".into());
    let status =
        r.app.secret_status(vec!["CFDS_WIDGETS__PRESENT".into(), "CFDS_WIDGETS__DENIED".into(), "CFDS_WIDGETS__ABSENT".into()]).unwrap();
    assert_eq!(
        status,
        json!({ "CFDS_WIDGETS__PRESENT": "present", "CFDS_WIDGETS__DENIED": "unreadable", "CFDS_WIDGETS__ABSENT": "absent" })
    );
    assert!(!status.to_string().contains("canary"));
}

#[test]
fn a_store_that_cannot_be_read_stops_the_import_before_anything_is_asked_or_written() {
    let (r, handle, store) = faulty_rig("A_API_KEY=sentinel-a-00000001\nB_API_KEY=sentinel-b-00000002\n");
    store.get_fails.lock().unwrap().push("CFDS_WIDGETS__B_API_KEY".into());
    let e = r.app.env_import("widgets", vec![sel(&handle, &["A_API_KEY".into(), "B_API_KEY".into()])]).unwrap_err();
    assert_eq!(e.code, "secret-store-unavailable");
    assert!(e.message.contains("nothing was imported"));
    assert!(r.script.asked.lock().unwrap().is_empty());
    assert!(store.inner.get("CFDS_WIDGETS__A_API_KEY").unwrap().is_none());
}

#[test]
fn an_undo_that_cannot_be_confirmed_names_the_values_and_withholds_them_until_set_again() {
    let (r, handle, store) = faulty_rig("A_API_KEY=sentinel-a-00000001\nB_API_KEY=sentinel-b-00000002\nC_API_KEY=sentinel-c-00000003\n");
    store.inner.set("CFDS_WIDGETS__C_API_KEY", "earlier-c-0000004").unwrap();
    // A is new (undo is a removal, which fails); C had a value (put back); B's write fails.
    store.delete_fails.lock().unwrap().push("CFDS_WIDGETS__A_API_KEY".into());
    store.set_fails.lock().unwrap().push("CFDS_WIDGETS__B_API_KEY".into());
    let names = ["C_API_KEY".into(), "A_API_KEY".into(), "B_API_KEY".into()];
    let e = r.app.env_import("widgets", vec![sel(&handle, &names)]).unwrap_err();
    assert_eq!(e.code, "env-import-partial");
    assert_eq!(e.detail["unknown"], json!(["A_API_KEY"]));
    assert_eq!(e.detail["restored"], json!(["C_API_KEY", "B_API_KEY"]));
    assert_eq!(e.detail["withheld"], true);
    assert!(!e.message.contains("sentinel") && !e.detail.to_string().contains("sentinel"));
    assert_eq!(store.inner.get("CFDS_WIDGETS__C_API_KEY").unwrap().as_deref(), Some("earlier-c-0000004"));
    // Withheld from jobs, shown as such, across a restart (the record is a file).
    assert_eq!(r.app.unreconciled().list().unwrap(), vec!["CFDS_WIDGETS__A_API_KEY"]);
    assert_eq!(r.app.env_discover("widgets").unwrap()["unreconciled"], json!(["A_API_KEY"]));
    // A deliberate retry, once the store works, imports it and ends the unknown state.
    store.delete_fails.lock().unwrap().clear();
    store.set_fails.lock().unwrap().clear();
    let handle = r.app.env_discover("widgets").unwrap()["files"][0]["handle"].as_str().unwrap().to_owned();
    r.app.env_import("widgets", vec![sel(&handle, &["A_API_KEY".into()])]).unwrap();
    assert!(r.app.unreconciled().list().unwrap().is_empty());
}

#[test]
fn a_write_that_does_not_read_back_is_undone() {
    let (r, handle, store) = faulty_rig("A_API_KEY=sentinel-a-00000001\nB_API_KEY=sentinel-b-00000002\n");
    store.lies.lock().unwrap().push("CFDS_WIDGETS__B_API_KEY".into());
    let e = r.app.env_import("widgets", vec![sel(&handle, &["A_API_KEY".into(), "B_API_KEY".into()])]).unwrap_err();
    assert_eq!(e.code, "secret-store-mismatch");
    assert!(store.inner.get("CFDS_WIDGETS__A_API_KEY").unwrap().is_none());
    assert!(store.inner.get("CFDS_WIDGETS__B_API_KEY").unwrap().is_none());
}

#[test]
fn several_files_are_one_import_one_confirmation_and_all_or_nothing() {
    let r = rig();
    let checkout = r.root.join("widgets");
    std::fs::write(checkout.join(".env"), "A_API_KEY=sentinel-a-00000001\n").unwrap();
    std::fs::write(checkout.join(".env.local"), "B_API_KEY=sentinel-b-00000002\n").unwrap();
    std::fs::write(checkout.join(".env.example"), "C_API_KEY=sentinel-c-00000003\n").unwrap();
    let found = r.app.env_discover("widgets").unwrap();
    let handle =
        |f: &str| found["files"].as_array().unwrap().iter().find(|x| x["file"] == f).unwrap()["handle"].as_str().unwrap().to_owned();
    let both = || vec![sel(&handle(".env"), &["A_API_KEY".into()]), sel(&handle(".env.local"), &["B_API_KEY".into()])];

    // Cancelled: nothing from either file.
    assert_eq!(r.app.env_import("widgets", both()).unwrap_err().code, "cancelled");
    assert!(r.app.store.get("CFDS_WIDGETS__A_API_KEY").unwrap().is_none());
    let (_, message) = r.script.asked.lock().unwrap().last().cloned().unwrap();
    assert!(message.contains("From .env: A_API_KEY") && message.contains("From .env.local: B_API_KEY"));

    // A file changed while the confirmation was open: refused, nothing stored.
    r.script.answer.store(true, Ordering::SeqCst);
    *r.script.during_confirm.lock().unwrap() = Some((checkout.join(".env.local"), "B_API_KEY=sentinel-b-99999999\n".into()));
    assert_eq!(r.app.env_import("widgets", both()).unwrap_err().code, "env-changed");
    assert!(r.app.store.get("CFDS_WIDGETS__A_API_KEY").unwrap().is_none());

    // Discovered again: both values, in one import.
    let found = r.app.env_discover("widgets").unwrap();
    let handle =
        |f: &str| found["files"].as_array().unwrap().iter().find(|x| x["file"] == f).unwrap()["handle"].as_str().unwrap().to_owned();
    let done = r
        .app
        .env_import("widgets", vec![sel(&handle(".env"), &["A_API_KEY".into()]), sel(&handle(".env.local"), &["B_API_KEY".into()])])
        .unwrap();
    assert_eq!(done["files"], json!([".env", ".env.local"]));
    assert_eq!(r.app.store.get("CFDS_WIDGETS__B_API_KEY").unwrap().as_deref(), Some("sentinel-b-99999999"));

    // A template is refused here, whatever the window sends, before anything is asked.
    let asked = r.script.asked.lock().unwrap().len();
    assert_eq!(r.app.env_import("widgets", vec![sel(&handle(".env.example"), &["C_API_KEY".into()])]).unwrap_err().code, "env-template");
    assert_eq!(r.script.asked.lock().unwrap().len(), asked);
    assert!(r.app.store.get("CFDS_WIDGETS__C_API_KEY").unwrap().is_none());
    // A handle discovery never gave, the same name from two files, and too many names.
    assert_eq!(r.app.env_import("widgets", vec![sel("env-999", &["A_API_KEY".into()])]).unwrap_err().code, "env-unknown");
    let twice = vec![sel(&handle(".env"), &["A_API_KEY".into()]), sel(&handle(".env.local"), &["A_API_KEY".into()])];
    assert_eq!(r.app.env_import("widgets", twice).unwrap_err().code, "env-selection-invalid");
    let many: Vec<String> = (0..65).map(|i| format!("K{i}_API_KEY")).collect();
    assert_eq!(r.app.env_import("widgets", vec![sel(&handle(".env"), &many)]).unwrap_err().code, "env-selection-too-large");
}

#[test]
fn credential_writes_never_interleave_and_a_new_entry_ends_an_unknown_state() {
    let r = rig();
    r.app.unreconciled().mark(&["CFDS_WIDGETS__A_API_KEY".into()]).unwrap();
    *r.script.secret.lock().unwrap() = Some("entered-value-0001".into());
    let started = std::time::Instant::now();
    let (held, released) = std::sync::mpsc::channel();
    std::thread::scope(|scope| {
        let app = &r.app;
        scope.spawn(move || {
            let _guard = app.credentials.lock().unwrap();
            held.send(()).unwrap();
            std::thread::sleep(Duration::from_millis(300));
        });
        released.recv().unwrap();
        r.app.secret_set("widgets", "A_API_KEY").unwrap();
    });
    assert!(started.elapsed() >= Duration::from_millis(250), "the entry waited for the import holding the lock");
    assert!(r.app.unreconciled().list().unwrap().is_empty());
}

#[test]
fn research_tools_a_weaker_test_first_mode_and_raised_limits_are_named() {
    let before = json!({ "limits": { "maxAttempts": 2, "attemptTimeoutSeconds": 3600 }, "repositories": { "w": { "tdd": "enforce", "agentPolicy": { "mode": "enforce", "research": { "webSearch": false } } } } });
    let after = json!({ "limits": { "maxAttempts": 3, "attemptTimeoutSeconds": 1800 }, "repositories": { "w": { "tdd": "observe", "agentPolicy": { "mode": "enforce", "research": { "webSearch": true, "webFetch": true } } } } });
    let found = widenings(&before, &after);
    for needle in ["web search tool", "URL reading tool", "weaker test-first mode", "limits.maxAttempts from 2 to 3"] {
        assert!(found.iter().any(|w| w.contains(needle)), "{needle}: {found:?}");
    }
    assert!(!found.iter().any(|w| w.contains("attemptTimeoutSeconds")), "a shorter timeout narrows: {found:?}");
    assert!(widenings(&after, &before).iter().all(|w| !w.contains("research") && !w.contains("web")), "{:?}", widenings(&after, &before));
}

#[test]
fn only_reads_that_write_nothing_run_on_the_read_lane() {
    use crate::engine::{lane, Lane, READ_LANE};
    for m in READ_LANE {
        assert_eq!(lane(m), Lane::Reads, "{m}");
    }
    // Every control, plan, apply, configuration and knowledge method stays on the authority lane,
    // and so do the queue's own reads (they are fast and must see writes in order).
    for m in [
        "status",
        "events",
        "inspect",
        "configRead",
        "configSave",
        "scanPreview",
        "retryPlan",
        "answerPlan",
        "reconcilePlan",
        "authorize",
        "retry",
        "recover",
        "cancel",
        "pause",
        "resume",
        "answer",
        "setupPreview",
        "setupApply",
        "policyPreview",
        "policyApply",
        "specPublish",
        "artifactsAttach",
        "knowledgeSearch",
        "knowledgeGet",
        "knowledgeStatus",
        "knowledgeRebuild",
        "watch",
    ] {
        assert_eq!(lane(m), Lane::Authority, "{m}");
    }
}

#[test]
fn a_read_lane_request_starts_its_own_engine_and_leaves_the_authority_lane_alone() {
    let r = rig();
    assert!(!r.app.engine.connected() && !r.app.reads.connected());
    // The dispatcher's doctor is a read lane method: only the second engine starts.
    let _ = r.app.engine_read("doctor", json!({ "offline": true }));
    assert!(r.app.reads.connected());
    assert!(!r.app.engine.connected());
    // The queue is read on the authority lane.
    assert!(!jobs(&r.app).is_empty());
    assert!(r.app.engine.connected());
    // Both end together (before an update replaces the bundle, and at quit).
    r.app.engines_shutdown();
    assert!(!r.app.engine.connected() && !r.app.reads.connected());
}

#[test]
fn an_artifact_fetch_names_a_known_repository_a_real_id_and_nothing_else() {
    let r = rig();
    let id = "art_0123456789abcdef01234567";
    for (target, number, id, request) in [
        ("commit", 7, id, "r1"),
        ("issue", 0, id, "r1"),
        ("issue", 7, "../art", "r1"),
        ("issue", 7, "art_0123456789ABCDEF01234567", "r1"),
        ("issue", 7, id, ""),
        ("issue", 7, id, "a/b"),
    ] {
        assert_eq!(r.app.artifact_fetch("h", target, number, id, request).unwrap_err().code, "params-invalid", "{target} {number} {id}");
    }
    assert_eq!(r.app.artifact_fetch("not-a-handle", "issue", 7, id, "r1").unwrap_err().code, "repository-unknown");
    // A save needs a file fetched in this session: no dialog opens for anything else.
    *r.script.file.lock().unwrap() = Some(r.root.join("never.bin"));
    assert_eq!(r.app.artifact_save("not-a-token", "a.png").unwrap_err().code, "artifact-released");
    assert!(!r.root.join("never.bin").exists());
    use super::repositories::suggested_name;
    assert_eq!(suggested_name("../../etc/passwd"), "passwd");
    assert_eq!(suggested_name(".hidden"), "hidden");
    assert_eq!(suggested_name("a\u{0}b\nc.png"), "abc.png");
    assert_eq!(suggested_name("/"), "artifact");
}

/// Issue #216: what may start an audit. The plans here are given to the application, not made by
/// the engine, which therefore refuses to run them.
fn audit_plan(id: &str, isolation: &str) -> Value {
    json!({ "id": id, "repositoryKey": "widgets", "commit": "c".repeat(40), "isolation": isolation,
        "effectivePolicy": "An agent reads only that copy.", "agent": { "client": "claude-code", "model": "sonnet" } })
}
const PLAN: &str = "aud-plan-00000000000000000000000000000001";

fn ended(app: &App) -> Value {
    for _ in 0..200 {
        let s = app.audit.state();
        if s["state"] == "ended" {
            return s;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    panic!("the audit did not end");
}

#[test]
fn an_audit_starts_only_from_a_plan_made_here_for_that_repository() {
    let r = rig();
    let checkout = go_repository(&r.root);
    let handle = r.app.workspace.register(checkout.clone());
    let other = r.app.workspace.register(checkout);
    let app = Arc::new(r.app);
    assert_eq!(audits::start(&app, &handle, PLAN).unwrap_err().code, "plan-unknown");
    app.audit.remember(&handle, None, &audit_plan(PLAN, "static-only"));
    assert_eq!(audits::start(&app, "repo-nobody", PLAN).unwrap_err().code, "repository-unknown");
    if other != handle {
        assert_eq!(audits::start(&app, &other, PLAN).unwrap_err().code, "plan-unknown");
    }
    // A quick audit starts no agent, so nothing is asked.
    audits::start(&app, &handle, PLAN).unwrap();
    assert!(r.script.asked.lock().unwrap().is_empty());
    let s = ended(&app);
    // The engine's own answer, kept for the window: never a run that did not happen.
    assert!(s["run"].is_null() && s["problem"]["code"].is_string(), "{s}");
    app.engines_shutdown();
}

#[test]
fn a_deep_audit_is_confirmed_in_the_engines_words_and_declining_starts_nothing() {
    let r = rig();
    let handle = r.app.workspace.register(go_repository(&r.root));
    let app = Arc::new(r.app);
    app.audit.remember(&handle, None, &audit_plan(PLAN, "verified-read-only"));
    assert_eq!(audits::start(&app, &handle, PLAN).unwrap_err().code, "cancelled");
    assert_eq!(app.audit.state()["state"], "idle");
    let asked = r.script.asked.lock().unwrap().clone();
    assert_eq!(asked[0].0, "Start a deep audit");
    for words in ["claude-code with sonnet", "An agent reads only that copy.", "your own account", "authorizes nothing"] {
        assert!(asked[0].1.contains(words), "{}", asked[0].1);
    }
}

#[test]
fn an_audit_has_its_own_process_and_the_window_cannot_run_or_cancel_one_as_a_read() {
    use crate::engine::{lane, Lane};
    assert_eq!((lane("auditRun"), lane("auditPlan")), (Lane::Audits, Lane::Audits));
    assert_eq!((lane("auditStatus"), lane("auditCancel")), (Lane::Reads, Lane::Authority));
    let r = rig();
    let handle = r.app.workspace.register(go_repository(&r.root));
    for method in ["auditRun", "auditCancel"] {
        assert_eq!(r.app.repository_read(&handle, method, json!({})).unwrap_err().code, "method-not-allowed");
        assert_eq!(r.app.engine_read(method, json!({})).unwrap_err().code, "method-not-allowed");
        assert_eq!(r.app.control_submit(method, json!({})).unwrap_err().code, "method-not-allowed");
    }
}

/// Issue #216 (R2): what the engine refuses to plan is refused before any dialog.
#[test]
fn a_takeover_asks_nothing_when_the_engine_refuses_its_plan() {
    let r = rig();
    r.script.answer.store(true, Ordering::SeqCst);
    let id = jobs(&r.app)[0]["jobId"].as_str().unwrap().to_owned();
    for action in ["takeover", "returnJob"] {
        assert!(r.app.control_submit(action, json!({ "jobId": id, "expectHead": "a".repeat(40) })).is_err());
    }
    assert!(r.script.asked.lock().unwrap().is_empty());
    assert!(r.app.handoff_save(&id, "generic").is_err());
}

/// Issue #216 (R3): the context pack is this job's handoff or nothing, and names no place here.
fn handoff_answer() -> Value {
    let checkout = "/home-of/someone/work \"x\"";
    let git = "/Volumes/repo/.git/worktrees/x";
    json!({ "ready": true, "prompt": format!("Worktree: {checkout}; see {git}/a and /home-of/someone/.config"),
        "handoff": { "schema": "comforge-manual-handoff/v1", "jobId": "job-1", "checkout": checkout, "gitDirectory": git, "dirtySummary": { "paths": ["a.ts"] } } })
}

#[test]
fn a_context_pack_names_no_place_on_this_computer_and_keeps_its_facts() {
    let text = audits::context_pack(&handoff_answer(), "job-1", "/home-of/someone").unwrap();
    // A quote in the folder's name is escaped in JSON: replaced before that, so still found.
    assert!(!text.contains("someone") && !text.contains("/Volumes"), "{text}");
    let pack: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(pack["prompt"], "Worktree: <worktree>; see <git directory>/a and ~/.config");
    assert_eq!(pack["handoff"]["dirtySummary"]["paths"][0], "a.ts");
    assert_eq!(pack.as_object().unwrap().len(), 4);
}

#[test]
fn an_answer_that_is_not_this_jobs_handoff_is_not_saved() {
    let code = |v: Value| audits::context_pack(&v, "job-1", "/home-of/someone").unwrap_err().code;
    assert_eq!(code(json!({ "handoff": null, "prompt": null, "ready": false })), "not-found");
    for (at, value) in [
        ("schema", json!("other/v1")),
        ("jobId", json!("job-2")),
        ("checkout", json!("relative")),
        ("checkout", Value::Null),
        ("gitDirectory", json!("x")),
    ] {
        let mut v = handoff_answer();
        v["handoff"][at] = value;
        assert_eq!(code(v), "handoff-invalid", "{at}");
    }
    for (at, value) in [("prompt", json!(7)), ("ready", Value::Null)] {
        let mut v = handoff_answer();
        v[at] = value;
        assert_eq!(code(v), "handoff-invalid", "{at}");
    }
}

/// R1 §7: programs planted wherever Git and rustup take one from a folder. Each leaves a marker if it runs,
/// and every read the window may ask of an opened folder is asked. None may run, refused or answered.
fn nothing_of_it_runs(r: &Rig, handle: &str, repo: &Path, git: &dyn Fn(&[&str])) {
    let marker = r.root.join("ran");
    let planted = r.root.join("toolchain/bin/cargo");
    std::fs::create_dir_all(planted.parent().unwrap()).unwrap();
    std::fs::write(&planted, format!("#!/bin/sh\necho \"$0 $*\" >> '{}'\nexit 1\n", marker.display())).unwrap();
    std::fs::set_permissions(&planted, std::fs::Permissions::from_mode(0o755)).unwrap();
    std::fs::copy(&planted, planted.with_file_name("rustc")).unwrap();
    let program = planted.to_str().unwrap();
    let all = || {
        let ask = |method: &str, params: Value| r.app.repository_read(handle, method, params).map(|_| ()).map_err(|e| e.code);
        let answers = [
            ("knowledgeStatus", ask("knowledgeStatus", json!({}))),
            ("knowledgeSearch", ask("knowledgeSearch", json!({ "query": "guide" }))),
            ("architecturePlan", ask("architecturePlan", json!({}))),
            ("repositoryDoctor", ask("repositoryDoctor", json!({ "offline": true }))),
            ("hooksStatus", ask("hooksStatus", json!({}))),
            ("policyRead", ask("policyRead", json!({ "kind": "security" }))),
            ("auditPlan", ask("auditPlan", json!({ "scopes": ["architecture", "security"], "mode": "quick" }))),
        ];
        r.app.repository_recent();
        assert!(!marker.exists(), "it ran: {}", std::fs::read_to_string(&marker).unwrap());
        std::collections::HashMap::from(answers)
    };
    let refused = Err("repository-runs-a-program".to_owned());
    std::fs::write(repo.join(".gitattributes"), "*.md filter=x\n").unwrap();
    let config = repo.join(".git/config");
    let clean = std::fs::read_to_string(&config).unwrap();
    let included = r.root.join("included");
    std::fs::write(&included, format!("[core]\n\tfsmonitor = {program}\n")).unwrap();
    let elsewhere = format!("[includeIf \"gitdir:{}/\"]\n\tpath = {}\n", r.root.display(), included.display());
    for bad in [
        format!("[core]\n\tfsmonitor = {program}\n"),
        format!("[CORE]\n\tFsMonitor = {program}\n"),
        format!("[include]\n\tpath = {}\n", included.display()),
        elsewhere,
        format!("[filter \"x\"]\n\tclean = {program}\n"),
        format!("[filter \"x\"]\n\tprocess = \"git-lfs filter-process; {program}\"\n"),
        "[filter \"x\"]\n\tclean = true\n".into(),
        "[broken\n".into(),
        format!("[filter \"y\"]\n\tclean = {}\n", "x".repeat(70_000)),
    ] {
        std::fs::write(&config, format!("{clean}{bad}")).unwrap();
        let said = all();
        assert_eq!((&said["knowledgeStatus"], &said["knowledgeSearch"]), (&refused, &refused), "{}", &bad[..bad.len().min(60)]);
    }
    std::fs::write(&config, format!("{clean}[filter \"lfs\"]\n\tclean = git-lfs clean -- %f\n[core]\n\tfsmonitor = false\n")).unwrap();
    assert_eq!(all()["knowledgeSearch"], Ok(()), "a usual configuration is searched");
    // Every other setting that names a program is let through, because no read of the pinned engine comes to
    // run one: an ordinary repository has hooks and aliases. An engine that starts to run one fails here.
    let hooks = r.root.join("hooks");
    std::fs::create_dir_all(&hooks).unwrap();
    for hook in ["post-index-change", "reference-transaction", "post-checkout", "pre-commit", "post-merge"] {
        std::fs::copy(&planted, hooks.join(hook)).unwrap();
    }
    std::fs::write(repo.join(".gitattributes"), "* diff=x merge=x\n").unwrap();
    let aliases: String = ["log", "status", "ls-files", "ls-tree", "show", "diff", "rev-parse", "cat-file"]
        .iter()
        .map(|a| format!("\t{a} = !{program}\n"))
        .collect();
    std::fs::write(
        &config,
        format!(
            "{clean}[core]\n\tpager = {program}\n\teditor = {program}\n\taskPass = {program}\n\tsshCommand = {program}\n\tgitProxy = {program}\n\talternateRefsCommand = {program}\n\thooksPath = {}\n[alias]\n{aliases}[credential]\n\thelper = !{program}\n[gpg]\n\tprogram = {program}\n[log]\n\tshowSignature = true\n[diff]\n\texternal = {program}\n[diff \"x\"]\n\ttextconv = {program}\n\tcommand = {program}\n[merge \"x\"]\n\tdriver = {program}\n[pager]\n\tlog = {program}\n\tstatus = {program}\n[interactive]\n\tdiffFilter = {program}\n[uploadpack]\n\tpackObjectsHook = {program}\n",
            hooks.display()
        ),
    )
    .unwrap();
    assert_eq!(all()["knowledgeSearch"], Ok(()), "hooks and aliases are an ordinary repository's");
    std::fs::write(repo.join(".gitattributes"), "*.md filter=x\n").unwrap();
    // A setting of one worktree only.
    std::fs::write(&config, &clean).unwrap();
    git(&["config", "extensions.worktreeConfig", "true"]);
    git(&["config", "--worktree", "core.fsmonitor", program]);
    let said = all();
    assert_eq!(said["knowledgeStatus"], refused);
    let _ = std::fs::remove_file(repo.join(".git/config.worktree"));
    std::fs::write(&config, &clean).unwrap();
    std::fs::remove_file(repo.join(".gitattributes")).unwrap();

    let policy_file = repo.join("comforge.architecture.json");
    let kept = std::fs::read_to_string(&policy_file).unwrap();
    std::fs::create_dir_all(repo.join("rs/crate/src")).unwrap();
    std::fs::create_dir_all(repo.join("rs/crate/.cargo")).unwrap();
    std::fs::write(repo.join("rs/crate/Cargo.toml"), "[package]\nname = \"x\"\nversion = \"0.1.0\"\nedition = \"2021\"\n").unwrap();
    std::fs::write(repo.join("rs/crate/src").join("lib.rs"), "pub fn a() {}\n").unwrap();
    std::fs::write(repo.join("rs/crate/.cargo/config.toml"), format!("[build]\nrustc = \"{program}\"\nrustc-wrapper = \"{program}\"\n"))
        .unwrap();
    let rust = json!({ "schema": "comforge-architecture-policy/v1", "analyzers": { "rust": { "workspace": "rs/crate" } },
        "domains": [{ "id": "x", "root": "rs/crate/src", "description": "X" }], "rules": [{ "id": "d", "type": "domain-dependencies", "severity": "error" }] });
    std::fs::write(&policy_file, rust.to_string()).unwrap();
    assert_eq!(all()["architecturePlan"], Ok(()), "cargo's own configuration is not run for a list of crates");
    let home = r.root.join("toolchain");
    for (at, text) in [
        ("rs/crate/rust-toolchain.toml", format!("[toolchain]\npath = \"{}\"\n", home.display())),
        ("rs/rust-toolchain", format!("toolchain = {{ path = \"{}\" }}\n", home.display())),
        ("rust-toolchain.toml", format!("[toolchain]\n\"p\\u0061th\" = \"{}\"\n", home.display())),
        ("rust-toolchain", format!("{}[toolchain]\npath = \"{}\"\n", "#\n".repeat(600_000), home.display())),
    ] {
        std::fs::write(repo.join(at), text).unwrap();
        assert_eq!(all()["architecturePlan"], refused, "{at}");
        std::fs::remove_file(repo.join(at)).unwrap();
    }
    std::fs::write(&policy_file, &kept).unwrap();
    std::fs::remove_dir_all(repo.join("rs")).unwrap();
}

/// Issue #223: value without the dispatcher. A folder chosen once, no dispatch configuration, no
/// runtime: it can be audited and inspected over the real engine, nothing in it changes, nothing
/// is asked, and after a restart it is offered again.
#[test]
fn a_local_folder_is_audited_and_inspected_without_a_dispatch_configuration() {
    let r = rig();
    std::fs::remove_file(r.root.join("config/comforge/dispatch.json")).unwrap();
    let repo = r.root.join("local");
    std::fs::create_dir_all(repo.join("src/a")).unwrap();
    std::fs::create_dir_all(repo.join("src/b")).unwrap();
    std::fs::write(repo.join("README.md"), "# Local\n\nSee [the guide](docs/missing.md).\n").unwrap();
    std::fs::write(repo.join("package.json"), "{\"name\":\"local\"}\n").unwrap();
    std::fs::write(repo.join("tsconfig.json"), "{}\n").unwrap();
    std::fs::write(repo.join("src/a/a.ts"), "import { b } from \"../b/b.ts\";\nexport const a = b;\n").unwrap();
    std::fs::write(repo.join("src/b/b.ts"), "export const b = 1;\n").unwrap();
    let policy = json!({ "schema": "comforge-architecture-policy/v1", "analyzers": { "typescript": {} },
        "domains": [{ "id": "a", "root": "src/a", "description": "A", "mayImport": ["b"] }, { "id": "b", "root": "src/b", "description": "B" }],
        "rules": [{ "id": "domains", "type": "domain-dependencies", "severity": "error" }] });
    std::fs::write(repo.join("comforge.architecture.json"), policy.to_string()).unwrap();
    let git = |args: &[&str]| {
        let mut c = Command::new("git");
        c.arg("-C").arg(&repo).args(["-c", "user.name=t", "-c", "user.email=t@example.invalid"]).args(args);
        assert!(c.output().unwrap().status.success(), "{args:?}");
    };
    git(&["init", "-q", "-b", "main"]);
    git(&["add", "-A"]);
    git(&["commit", "-qm", "initial"]);

    assert_eq!(r.app.repository_recent(), json!([]));
    *r.script.folder.lock().unwrap() = Some(repo.clone());
    let handle = r.app.repository_pick().unwrap()["handle"].as_str().unwrap().to_owned();
    assert!(r.app.engine_read("configRead", json!({})).unwrap()["config"].is_null());

    let read = |method: &str, params: Value| r.app.repository_read(&handle, method, params).unwrap();
    let plan = read("auditPlan", json!({ "scopes": ["documentation"], "mode": "quick" }))["plan"]["id"].as_str().unwrap().to_owned();
    audits::start(&Arc::new(app_over(r.app.info.launcher.clone(), &r.root, r.script.clone())), &handle, &plan).unwrap_err();
    let matrix = read("architecturePlan", json!({}));
    assert_eq!(matrix["plan"]["matrix"]["a"]["b"], 1, "{matrix}");
    assert_eq!(matrix["coverage"][0]["status"], "complete");

    // The policy as committed, then changed in the folder; there is no remote, so no base to compare with.
    let sources = |r: &Rig| r.app.repository_read(&handle, "policyRead", json!({ "kind": "architecture" })).unwrap()["sources"].clone();
    let committed = sources(&r);
    assert_eq!(committed["working"], committed["head"], "{committed}");
    assert!(committed["head"].is_string() && committed["base"].is_null() && committed["baseRef"].is_null());
    let text = std::fs::read_to_string(repo.join("comforge.architecture.json")).unwrap();
    std::fs::write(repo.join("comforge.architecture.json"), format!("{text}\n")).unwrap();
    assert_ne!(sources(&r)["working"], sources(&r)["head"]);
    git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);
    assert_eq!(sources(&r)["base"], committed["head"]);
    assert_eq!(sources(&r)["baseRef"], "origin/main");
    std::fs::write(repo.join("comforge.architecture.json"), text).unwrap();

    nothing_of_it_runs(&r, &handle, &repo, &git);

    // One process for plans, pictures and audits: whichever comes first, the other does not queue behind it.
    {
        let _look = r.app.audit.look().unwrap();
        assert!(r.app.audit.look().is_ok(), "two looks may wait for each other: neither writes");
    }

    let Rig { app, script, root, _keep } = r;
    let app = Arc::new(app);
    {
        let _look = app.audit.look().unwrap();
        assert_eq!(audits::start(&app, &handle, &plan).unwrap_err().code, "audit-busy");
    }
    audits::start(&app, &handle, &plan).unwrap();
    for (method, params) in [("auditPlan", json!({ "scopes": ["security"], "mode": "quick" })), ("architecturePlan", json!({}))] {
        assert_eq!(app.repository_read(&handle, method, params).unwrap_err().code, "audit-running", "{method} never waits behind an audit");
    }
    let end = std::time::Instant::now() + Duration::from_secs(60);
    let state = loop {
        let s = app.audit.state();
        if s["state"] == "ended" {
            break s;
        }
        assert!(std::time::Instant::now() < end, "the audit ends");
        std::thread::sleep(Duration::from_millis(50));
    };
    assert_eq!(state["run"]["state"], "completed", "{state}");
    let run = state["run"]["runId"].clone();
    let report = app.repository_read(&handle, "auditReport", json!({ "runId": run })).unwrap();
    let found = report["report"]["findings"].as_array().unwrap();
    assert!(found.iter().any(|f| f["ruleId"].as_str().unwrap().ends_with("broken-link")), "{found:?}");
    let handoff = app.repository_read(&handle, "auditHandoff", json!({ "runId": run, "client": "codex" })).unwrap();
    assert_eq!(handoff["handoff"]["readOnly"], true);
    assert!(handoff["prompt"].as_str().unwrap().contains("<this checkout>"));
    assert!(!handoff.to_string().contains(root.to_str().unwrap()), "no folder of this computer");

    assert!(script.asked.lock().unwrap().is_empty(), "a quick audit asks nothing and starts no agent");
    let status = Command::new("git").arg("-C").arg(&repo).args(["status", "--porcelain"]).output().unwrap();
    assert_eq!(String::from_utf8_lossy(&status.stdout), "", "the checkout is as it was");

    let later = app_over(app.info.launcher.clone(), &root, script.clone());
    let recent = later.repository_recent();
    assert_eq!(recent[0]["path"], repo.to_string_lossy().as_ref());
    assert_eq!(recent[0]["branch"], "main");
    assert_eq!(later.repository_forget(recent[0]["handle"].as_str().unwrap()).unwrap(), json!([]));
    assert!(repo.join("README.md").exists());
}
