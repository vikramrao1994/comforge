//! Repository health audits (issue #216). The published `comforge audit` does the work, in an engine
//! process that is only its own; this side decides what may start: a plan made in this session, for
//! the repository it was made for, once at a time, and an agent only after a native confirmation in
//! the engine's own words. An audit approves nothing, publishes nothing and writes no repository.
use super::*;
use std::sync::Arc;

/// The engine ends an agent session after 20 minutes; an audit has at most two.
const AUDIT_TIMEOUT: Duration = Duration::from_secs(45 * 60);
const KEPT_PLANS: usize = 20;

struct Plan {
    id: String,
    handle: String,
    key: Option<String>,
    commit: String,
    policy: String,
    /// The client an available agent stage would start, with its model.
    agent: Option<String>,
}

#[derive(Default)]
enum Running {
    #[default]
    Idle,
    Active {
        plan: String,
        handle: String,
    },
    Ended {
        plan: String,
        handle: String,
        /// The run's id and state, or why it did not run.
        run: Option<Value>,
        problem: Option<AppError>,
    },
}

#[derive(Default)]
pub struct Audits {
    plans: Mutex<Vec<Plan>>,
    running: Mutex<Running>,
}

impl Audits {
    /// What the engine answered for a plan: the only description a confirmation is made from.
    pub fn remember(&self, handle: &str, plan: &Value) {
        let text = |v: &Value| v.as_str().unwrap_or("").to_owned();
        let Some(id) = plan["id"].as_str() else { return };
        let agent = (plan["isolation"] == "verified-read-only").then(|| {
            let model = plan["agent"]["model"].as_str().unwrap_or("the account's default model");
            format!("{} with {model}", plan["agent"]["client"].as_str().unwrap_or("the agent"))
        });
        let mut plans = self.plans.lock().unwrap();
        plans.push(Plan {
            id: id.to_owned(),
            handle: handle.to_owned(),
            key: plan["repositoryKey"].as_str().map(str::to_owned),
            commit: text(&plan["commit"]),
            policy: text(&plan["effectivePolicy"]),
            agent,
        });
        let extra = plans.len().saturating_sub(KEPT_PLANS);
        plans.drain(..extra);
    }

    pub fn state(&self) -> Value {
        match &*self.running.lock().unwrap() {
            Running::Idle => json!({ "state": "idle" }),
            Running::Active { plan, handle } => json!({ "state": "running", "planId": plan, "handle": handle }),
            Running::Ended { plan, handle, run, problem } => {
                json!({ "state": "ended", "planId": plan, "handle": handle, "run": run, "problem": problem })
            }
        }
    }
}

/// Starts a planned audit and answers at once; `state` and the audit's own records say how it goes.
pub fn start(app: &Arc<App>, handle: &str, plan_id: &str) -> Result<Value> {
    app.ready()?;
    let checkout = app.workspace.resolve(handle)?;
    let (params, question) = {
        let plans = app.audit.plans.lock().unwrap();
        let plan = plans
            .iter()
            .find(|p| p.id == plan_id && p.handle == handle)
            .ok_or_else(|| AppError::new("plan-unknown", "that audit plan was not made here; look at the plan again"))?;
        let mut params = json!({ "checkout": checkout.to_string_lossy(), "planId": plan.id });
        if plan.agent.is_some() {
            params["deep"] = json!(true);
        }
        let question = plan.agent.as_ref().map(|agent| {
            format!(
                "Audit {} at {}… with an agent?\n\nAgent: {agent}. It uses your own account.\n\n{}\n\nIts findings are claims to check. The audit changes nothing and authorizes nothing.",
                plan.key.as_deref().unwrap_or("this repository"),
                plan.commit.chars().take(12).collect::<String>(),
                plan.policy,
            )
        });
        (params, question)
    };
    if let Some(message) = question {
        if !app.prompts.confirm("Start a deep audit", &message, "Start audit") {
            return Err(AppError::new("cancelled", "nothing was started"));
        }
    }
    {
        let mut running = app.audit.running.lock().unwrap();
        if matches!(*running, Running::Active { .. }) {
            return Err(AppError::new("audit-running", "an audit is already running; wait for it or cancel it"));
        }
        *running = Running::Active { plan: plan_id.to_owned(), handle: handle.to_owned() };
    }
    let (app, plan, handle) = (app.clone(), plan_id.to_owned(), handle.to_owned());
    std::thread::spawn(move || {
        let done = app.audits.call("auditRun", params, AUDIT_TIMEOUT);
        let (run, problem) = match done {
            Ok(r) => (Some(json!({ "runId": r.result["run"]["runId"], "state": r.result["run"]["state"] })), None),
            Err(e) => (None, Some(e)),
        };
        *app.audit.running.lock().unwrap() = Running::Ended { plan, handle, run, problem };
    });
    Ok(json!({ "started": true }))
}

impl App {
    /// Asks a running audit to stop: at its next check, or by ending its agent.
    pub fn audit_cancel(&self, handle: &str, run_id: &str) -> Result<Value> {
        let checkout = self.workspace.resolve(handle)?;
        self.ready()?;
        let params = json!({ "checkout": checkout.to_string_lossy(), "runId": run_id });
        Ok(self.client("auditCancel").call("auditCancel", params, READ_TIMEOUT)?.result)
    }

    /// A handoff's facts and text, written where the person chooses. The checkout's place on this
    /// computer and the home directory are left out: the file may leave it.
    pub fn handoff_save(&self, job_id: &str, client: &str) -> Result<Value> {
        let read = self.read("handoff", json!({ "jobId": job_id, "client": client }))?;
        if read["handoff"].is_null() {
            return Err(AppError::new("not-found", "this job has no work to hand over"));
        }
        let checkout = read["handoff"]["checkout"].as_str().unwrap_or("").to_owned();
        let home = self.info.launcher.env.iter().find(|(k, _)| k == "HOME").map(|(_, v)| v.clone()).unwrap_or_default();
        let pack = json!({
            "schema": "comforge-handoff-pack/v1",
            "ready": read["ready"],
            "handoff": read["handoff"],
            "prompt": read["prompt"],
        });
        let mut text = serde_json::to_string_pretty(&pack).expect("a pack serializes");
        if checkout.len() > 1 {
            text = text.replace(&checkout, "<worktree>");
        }
        if home.len() > 1 {
            text = text.replace(&home, "~");
        }
        let Some(file) = self.prompts.save_file("comforge-handoff.json") else {
            return Err(AppError::new("cancelled", "nothing was saved"));
        };
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&file)
            .and_then(|mut out| out.write_all(text.as_bytes()))
            .map_err(|e| crate::error::io("the context pack could not be written", e))?;
        Ok(json!({ "saved": true, "bytes": text.len() }))
    }
}
