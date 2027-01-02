//! Issue #216 (R3): the native layer over the release candidates of the CLI and the dispatcher,
//! before Studio can pin them. `bun tooling/desktop-candidate.ts` packs them, seeds repositories and
//! runs these tests; without it they are ignored. Everything here goes through the routes the window
//! uses; the person's dialogs are scripted.
use super::tests::{app_over, Script};
use super::*;
use std::process::Command;
use std::sync::atomic::Ordering;
use std::sync::Arc;

/// What the tool prepared: versions, the engine, its environment and the repositories.
fn prepared() -> Option<Value> {
    let file = std::env::var("COMFORGE_CANDIDATE").ok()?;
    serde_json::from_slice(&std::fs::read(file).ok()?).ok()
}
pub fn pin(package: &str) -> Option<String> {
    prepared()?["packages"][package].as_str().map(str::to_owned)
}

struct Candidate {
    app: Arc<App>,
    script: Arc<Script>,
    at: Value,
    root: PathBuf,
}
fn open(which: &str) -> Candidate {
    let all = prepared().expect("run it with `bun tooling/desktop-candidate.ts`");
    let at = all[which].clone();
    let text = |v: &Value| v.as_str().unwrap().to_owned();
    let engine = PathBuf::from(text(&all["engine"]));
    let mut env: Vec<(String, String)> = at["env"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), text(v))).collect();
    env.push(("COMFORGE_DESKTOP_CONFIG".into(), text(&at["config"])));
    let launcher = crate::engine::Launcher {
        program: PathBuf::from(text(&all["runtime"])),
        args: vec!["--no-env-file".into(), engine.join("engine/main.ts").to_string_lossy().into_owned()],
        cwd: engine,
        env,
    };
    let root = PathBuf::from(text(&at["root"]));
    let script = Arc::new(Script::default());
    Candidate { app: Arc::new(app_over(launcher, &root, script.clone())), script, at, root }
}
impl Candidate {
    fn read(&self, handle: &str, method: &str, mut params: Value) -> Result<Value> {
        params["repositoryKey"] = json!("widgets");
        self.app.repository_read(handle, method, params)
    }
    fn plan(&self, handle: &str, mode: &str) -> Value {
        let scopes = if mode == "deep" {
            json!(["documentation"])
        } else {
            json!(["documentation", "architecture", "validation", "security", "agent-readiness", "maintainability", "performance"])
        };
        self.read(handle, "auditPlan", json!({ "scopes": scopes, "mode": mode })).unwrap()["plan"].clone()
    }
    fn runs(&self, handle: &str) -> Vec<Value> {
        self.read(handle, "auditList", json!({})).unwrap()["runs"].as_array().unwrap().clone()
    }
    /// Looks as the window does until the audit ended; the states its record had meanwhile.
    fn follow(&self, handle: &str, plan: &Value, mut seen: impl FnMut(&Value)) -> Value {
        for _ in 0..6000 {
            if let Some(run) = self.runs(handle).iter().find(|r| r["planId"] == plan["id"]) {
                seen(run);
            }
            let s = self.app.audit.state();
            if s["state"] == "ended" {
                assert_eq!(s["planId"], plan["id"]);
                return s;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("the audit did not end");
    }
    fn git(&self, args: &[&str]) -> String {
        let out = Command::new("git")
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.invalid"])
            .args(args)
            .current_dir(self.at["checkout"].as_str().unwrap())
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}");
        String::from_utf8(out.stdout).unwrap().trim().to_owned()
    }
    fn asked(&self) -> usize {
        self.script.asked.lock().unwrap().len()
    }
}

/// Issue #241: a folder that no dispatcher routes is set up from the plan the person confirms, and no other.
#[test]
#[ignore = "needs `bun tooling/desktop-candidate.ts`"]
fn candidate_onboarding() {
    let c = open("audit");
    let checkout = PathBuf::from(c.at["other"].as_str().unwrap());
    let handle = c.app.workspace.register(checkout.clone());
    let skill = checkout.join(".agents/skills/comforge-onboarding/SKILL.md");
    let seen = c.app.repository_read(&handle, "onboardingInspect", json!({})).unwrap();
    assert_eq!(seen["schema"], "comforge-onboarding-inspection/v1");
    assert_eq!(seen["stages"].as_array().unwrap().len(), 4);
    assert!(!seen.to_string().contains(checkout.to_str().unwrap()), "no path of this computer");

    let choices = json!({ "profile": "custom", "capabilities": ["agent-skills"], "agents": ["codex"] });
    let preview = || c.app.repository_preview(&handle, "onboarding", choices.clone()).unwrap();
    let apply = |p: &Value| c.app.repository_apply(p["plan"]["planId"].as_str().unwrap(), p["plan"]["digest"].as_str().unwrap(), None);
    let plan = preview();
    let files = plan["files"].as_array().unwrap().clone();
    assert!(files.contains(&json!(".agents/skills/comforge-onboarding/SKILL.md")), "{files:?}");
    assert!(!skill.exists(), "a preview writes nothing");

    // Declined: nothing is written, and that plan is spent.
    c.script.answer.store(false, Ordering::SeqCst);
    assert_eq!(apply(&plan).unwrap_err().code, "cancelled");
    assert_eq!(apply(&plan).unwrap_err().code, "plan-unknown");
    assert!(!skill.exists());

    // A file the person makes after the preview: the plan is another one now, and theirs stays.
    let plan = preview();
    std::fs::create_dir_all(skill.parent().unwrap()).unwrap();
    std::fs::write(&skill, "mine").unwrap();
    c.script.answer.store(true, Ordering::SeqCst);
    assert_eq!(apply(&plan).unwrap_err().code, "plan-stale");
    assert_eq!(std::fs::read_to_string(&skill).unwrap(), "mine");
    std::fs::remove_file(&skill).unwrap();

    // Confirmed: exactly the files the dialog named, and nothing the second time.
    let plan = preview();
    let done = apply(&plan).unwrap();
    let asked = c.script.asked.lock().unwrap().last().unwrap().1.clone();
    for f in done["files"].as_array().unwrap() {
        assert!(asked.contains(f.as_str().unwrap()) && checkout.join(f.as_str().unwrap()).is_file(), "{f}");
    }
    assert_eq!(done["applied"]["written"].as_array().unwrap().len(), files.len());
    assert_eq!(preview()["files"], json!([]));
}

#[test]
#[ignore = "needs `bun tooling/desktop-candidate.ts`"]
fn candidate_audit() {
    let c = open("audit");
    let boot = c.app.bootstrap();
    for (package, key) in [("@comforge/cli", "cli"), ("@comforge/dispatch", "dispatch")] {
        assert_eq!(boot["engine"]["versions"][key], json!(pin(package).unwrap()));
    }
    let handle = c.app.repository_open("widgets").unwrap()["handle"].as_str().unwrap().to_owned();
    let before = (c.git(&["rev-parse", "HEAD"]), c.git(&["status", "--porcelain"]));

    // The key is checked where the plan is made; a plan is for its own repository and its own key.
    let wrong = json!({ "scopes": ["documentation"], "mode": "quick", "repositoryKey": "gadgets" });
    assert_eq!(c.app.repository_read(&handle, "auditPlan", wrong).unwrap_err().code, "conflict");
    let plan = c.plan(&handle, "quick");
    assert_eq!((&plan["repositoryKey"], &plan["commit"]), (&json!("widgets"), &json!(before.0)));
    let id = plan["id"].as_str().unwrap();
    let elsewhere = c.app.workspace.register(PathBuf::from(c.at["other"].as_str().unwrap()));
    assert_eq!(audits::start(&c.app, &elsewhere, id).unwrap_err().code, "plan-unknown");

    // One at a time; its progress is read from the other process while it runs.
    audits::start(&c.app, &handle, id).unwrap();
    assert_eq!(audits::start(&c.app, &handle, id).unwrap_err().code, "audit-running");
    let mut states = Vec::new();
    let ended = c.follow(&handle, &plan, |r| states.push(r["state"].clone()));
    assert!(states.contains(&json!("running")), "{states:?}");
    assert_eq!(ended["problem"], Value::Null, "{ended}");
    assert_eq!(c.asked(), 0, "a quick audit starts no agent");
    let first = ended["run"]["runId"].clone();
    let report = c.read(&handle, "auditReport", json!({ "runId": first })).unwrap()["report"].clone();
    let chosen: Vec<Value> =
        report["findings"].as_array().unwrap().iter().filter(|f| f["scope"] == "documentation").map(|f| f["fingerprint"].clone()).collect();
    assert!(chosen.len() >= 2);
    // Architecture needs the TypeScript parser that Studio's engine carries.
    for scope in ["security", "architecture"] {
        assert!(report["findings"].as_array().unwrap().iter().any(|f| f["scope"] == scope), "{scope}: {}", report["coverage"]);
    }
    assert!(!report.to_string().contains(c.at["canary"].as_str().unwrap()), "a credential is located, never quoted");
    let draft = c.read(&handle, "auditDraft", json!({ "runId": first, "findings": chosen })).unwrap()["draft"].clone();
    assert!(draft["body"].as_str().unwrap().contains(chosen[0].as_str().unwrap().get(..12).unwrap()));
    assert_eq!(c.read(&handle, "auditHandoff", json!({ "runId": first, "client": "codex" })).unwrap()["handoff"]["readOnly"], true);

    // A plan stays on its commit when the branch moves, and the result says it is not current.
    let old = c.plan(&handle, "quick");
    std::fs::write(Path::new(c.at["checkout"].as_str().unwrap()).join("README.md"), c.at["fixed"].as_str().unwrap()).unwrap();
    c.git(&["commit", "-qam", "docs: fix the links"]);
    audits::start(&c.app, &handle, old["id"].as_str().unwrap()).unwrap();
    let stale = c.follow(&handle, &old, |_| ())["run"]["runId"].clone();
    let stale = c.read(&handle, "auditStatus", json!({ "runId": stale })).unwrap()["run"].clone();
    assert_eq!((&stale["commit"], &stale["current"]), (&json!(before.0), &json!(false)));

    // The new commit, compared.
    let plan = c.plan(&handle, "quick");
    audits::start(&c.app, &handle, plan["id"].as_str().unwrap()).unwrap();
    let second = c.follow(&handle, &plan, |_| ())["run"]["runId"].clone();
    let compared = c.read(&handle, "auditCompare", json!({ "from": first, "to": second })).unwrap()["comparison"].clone();
    assert_eq!(compared["resolved"].as_array().unwrap().len(), chosen.len(), "{compared}");
    assert_eq!(compared["introduced"], json!([]));

    // Routed under another key since: a run and a cancel name the key they were planned with, so the
    // engine refuses both, and nothing runs.
    let rerouted = c.plan(&handle, "quick");
    let config = c.at["config"].as_str().unwrap();
    let kept = std::fs::read(config).unwrap();
    let mut other: Value = serde_json::from_slice(&kept).unwrap();
    other["repositories"] = json!({ "gadgets": other["repositories"]["widgets"] });
    std::fs::write(config, other.to_string()).unwrap();
    audits::start(&c.app, &handle, rerouted["id"].as_str().unwrap()).unwrap();
    let problem = (0..500).find_map(|_| {
        std::thread::sleep(Duration::from_millis(20));
        let s = c.app.audit.state();
        (s["state"] == "ended").then(|| s["problem"].clone())
    });
    let refused = c.app.audit_cancel(&handle, second.as_str().unwrap()).unwrap_err();
    for message in [problem.unwrap()["message"].as_str().unwrap(), &refused.message] {
        assert!(message.contains("does not give this checkout the key widgets"), "{message}");
    }
    std::fs::write(config, kept).unwrap();

    // A new session has the records, and none of the plans.
    let ran = c.runs(&handle).len();
    c.app.engines_shutdown();
    let again = open("audit");
    let handle = again.app.repository_open("widgets").unwrap()["handle"].as_str().unwrap().to_owned();
    assert_eq!(again.runs(&handle).len(), ran);
    assert_eq!(audits::start(&again.app, &handle, plan["id"].as_str().unwrap()).unwrap_err().code, "plan-unknown");
    assert_eq!(again.git(&["status", "--porcelain"]), before.1);
    println!("CANDIDATE quick: {} runs, {} findings, {} resolved", ran, report["findings"].as_array().unwrap().len(), chosen.len());
    again.app.engines_shutdown();
}

#[test]
#[ignore = "needs `bun tooling/desktop-candidate.ts`"]
fn candidate_deep() {
    let c = open("deep");
    let handle = c.app.repository_open("widgets").unwrap()["handle"].as_str().unwrap().to_owned();
    let plan = c.plan(&handle, "deep");
    assert_eq!(plan["isolation"], "verified-read-only", "{plan}");
    let id = plan["id"].as_str().unwrap();

    // Declined, nothing starts; and the engine itself refuses a deep run nobody approved.
    assert_eq!(audits::start(&c.app, &handle, id).unwrap_err().code, "cancelled");
    let unapproved = json!({ "checkout": c.at["checkout"], "planId": id, "repositoryKey": "widgets" });
    assert_eq!(c.app.audits.call("auditRun", unapproved, NETWORK_TIMEOUT).unwrap_err().code, "authorization-required");
    assert_eq!((c.runs(&handle).len(), c.asked()), (0, 1));

    let (title, message) = c.script.asked.lock().unwrap()[0].clone();
    assert_eq!(title, "Start a deep audit");
    assert!(message.contains("widgets") && message.contains(plan["effectivePolicy"].as_str().unwrap()), "{message}");
    c.script.answer.store(true, Ordering::SeqCst);
    let before = c.git(&["status", "--porcelain"]);
    audits::start(&c.app, &handle, id).unwrap();
    let ended = c.follow(&handle, &plan, |_| ());
    let report = c.read(&handle, "auditReport", json!({ "runId": ended["run"]["runId"] })).unwrap()["report"].clone();
    let claims = report["findings"].as_array().unwrap().iter().filter(|f| f["checkId"] == "deep.investigation").count();
    assert_eq!(report["usage"]["client"], "claude-code", "{ended}");
    assert!(!report.to_string().contains(c.at["canary"].as_str().unwrap()));
    assert_eq!(c.git(&["status", "--porcelain"]), before);
    println!("CANDIDATE deep: {} with {} claims, {}", ended["run"]["state"], claims, report["usage"]);
    if c.at["live"] == true {
        c.app.engines_shutdown();
        return;
    }
    assert_eq!(claims, 1);

    // Cancelled while its agent works: the process ends and the record says so.
    std::fs::write(c.root.join("hang"), "").unwrap();
    let plan = c.plan(&handle, "deep");
    audits::start(&c.app, &handle, plan["id"].as_str().unwrap()).unwrap();
    let mut asked = false;
    let ended = c.follow(&handle, &plan, |r| {
        if !asked && c.root.join("hanging").exists() {
            c.app.audit_cancel(&handle, r["runId"].as_str().unwrap()).unwrap();
            asked = true;
        }
    });
    assert_eq!(ended["run"]["state"], "cancelled", "{ended}");

    // Where no agent can be isolated, the plan says why, nothing is asked and none starts.
    let config = c.at["config"].as_str().unwrap();
    let mut other: Value = serde_json::from_slice(&std::fs::read(config).unwrap()).unwrap();
    other["agents"] = json!({ "default": "codex", "allowed": ["codex"] });
    std::fs::write(config, other.to_string()).unwrap();
    let asked = c.asked();
    let plan = c.plan(&handle, "deep");
    assert_ne!(plan["isolation"], "verified-read-only");
    let check = plan["checks"].as_array().unwrap().iter().find(|x| x["id"] == "deep.investigation").unwrap().clone();
    assert_eq!(check["reasonCode"], "ISOLATION_UNAVAILABLE", "{check}");
    audits::start(&c.app, &handle, plan["id"].as_str().unwrap()).unwrap();
    let ended = c.follow(&handle, &plan, |_| ());
    let report = c.read(&handle, "auditReport", json!({ "runId": ended["run"]["runId"] })).unwrap()["report"].clone();
    assert!(report["usage"].is_null() && c.asked() == asked, "{}", report["usage"]);
    c.app.engines_shutdown();
}

/// The first half of a handover: the held job is shown, taken over and saved. The tool then lets a
/// terminal client work in the checkout, and runs `candidate_return`.
#[test]
#[ignore = "needs `bun tooling/desktop-candidate.ts`"]
fn candidate_takeover() {
    let c = open("handover");
    let job = c.at["jobId"].as_str().unwrap();
    let look = || c.app.engine_read("handoff", json!({ "jobId": job, "client": c.at["client"] })).unwrap();
    let shown = look();
    assert_eq!((&shown["ready"], &shown["takeover"]["possible"]), (&json!(false), &json!(true)), "{shown}");
    let head = shown["handoff"]["candidateSha"].clone();
    let take = |head: Value| c.app.control_submit("takeover", json!({ "jobId": job, "expectHead": head }));
    assert_eq!(take(json!("b".repeat(40))).unwrap_err().code, "stale");
    assert_eq!(take(head.clone()).unwrap_err().code, "cancelled");
    c.script.answer.store(true, Ordering::SeqCst);
    assert_eq!(take(head).unwrap()["result"]["executed"], true);
    let ready = look();
    assert_eq!(ready["ready"], true);
    assert_eq!(ready["handoff"]["dirtySummary"], shown["handoff"]["dirtySummary"], "the work is left as it was");
    assert!(c.app.control_submit("retry", json!({ "jobId": job })).is_err(), "the dispatcher keeps away");
    std::fs::write(c.root.join("prompt.txt"), ready["prompt"].as_str().unwrap()).unwrap();
    std::fs::write(c.root.join("checkout.txt"), ready["handoff"]["checkout"].as_str().unwrap()).unwrap();

    let pack = c.root.join("pack.json");
    std::fs::write(&pack, "an older file").unwrap();
    *c.script.file.lock().unwrap() = Some(pack.clone());
    c.app.handoff_save(job, "generic").unwrap();
    use std::os::unix::fs::PermissionsExt;
    assert_eq!(std::fs::metadata(&pack).unwrap().permissions().mode() & 0o777, 0o600);
    let text = std::fs::read_to_string(&pack).unwrap();
    assert!(!text.contains(ready["handoff"]["checkout"].as_str().unwrap()) && text.contains("<worktree>"));
    c.app.engines_shutdown();
}

#[test]
#[ignore = "needs `bun tooling/desktop-candidate.ts`"]
fn candidate_return() {
    let c = open("handover");
    let job = c.at["jobId"].as_str().unwrap();
    let plan = c.app.engine_read("returnPlan", json!({ "jobId": job })).unwrap();
    assert_eq!((&plan["changed"], &plan["next"]["spendsLaunch"]), (&json!(true), &json!(false)), "{plan}");
    c.script.answer.store(true, Ordering::SeqCst);
    let back = |head: Value| c.app.control_submit("returnJob", json!({ "jobId": job, "expectHead": head }));
    assert_eq!(back(json!("b".repeat(40))).unwrap_err().code, "stale");
    assert_eq!(back(plan["head"].clone()).unwrap()["result"]["executed"], true);
    println!("CANDIDATE returned at {} ({})", plan["head"], plan["outcome"]);
    c.app.engines_shutdown();
}
