//! Controls on a job: each is confirmed natively with the scope the engine reports, and sent once.
use super::*;

/// The engine's retry checks in words: where the job resumes, whether a launch is spent, and the
/// attempts. A plan without the checks (an older engine) says only what the engine checks.
pub fn retry_summary(checks: &Value) -> String {
    let Some(step) = checks["step"].as_str() else {
        return "The engine checks the authorization, the launch budget and the attempt limit again before it queues the job.".to_owned();
    };
    let launch = if checks["spendsLaunch"] == true {
        "It starts the agent again and uses one launch of the authorization."
    } else {
        "The agent's work is kept: it uses no launch."
    };
    let attempts = match (checks["attempts"].as_u64(), checks["maxAttempts"].as_u64()) {
        (Some(a), Some(m)) => format!(" Attempts used: {a} of {m}."),
        _ => String::new(),
    };
    format!("It resumes at: {step}. {launch}{attempts}\nThe engine checks the authorization and the attempt limit again before it queues the job.")
}

/// Text from the window inside a native dialog: one line, bounded.
fn truncate_line(text: &str, max: usize) -> String {
    text.chars().filter(|c| !c.is_control()).take(max).collect()
}

impl App {
    fn job_scope(&self, job_id: &str) -> Result<(Value, String)> {
        let job = self.read("inspect", json!({ "jobId": job_id }))?["job"].clone();
        let c = &job["candidate"];
        let digest = c["specDigest"].as_str().unwrap_or("");
        let mut scope = format!(
            "Repository: {}\nIssue: #{}  ({})\nSpecification: {}…\nCurrent state: {}",
            c["repository"].as_str().unwrap_or("?"),
            c["issue"],
            c["ticket"].as_str().unwrap_or("?"),
            &digest[..digest.len().min(16)],
            job["state"].as_str().unwrap_or("?"),
        );
        if let Some(pr) = c["revision"]["pullRequest"].as_u64() {
            let head = c["revision"]["reviewedHead"].as_str().unwrap_or("");
            scope.push_str(&format!("\nRevision of pull request #{pr} at {}…", &head[..head.len().min(12)]));
        }
        Ok((job, scope))
    }

    /// One control, confirmed natively with its exact scope, sent once.
    pub fn control_submit(&self, action: &str, params: Value) -> Result<Value> {
        self.ready()?;
        let job_id = params["jobId"].as_str().unwrap_or_default().to_owned();
        let (title, message, button) = match action {
            "authorizeLocal" => {
                let (job, scope) = self.job_scope(&job_id)?;
                let c = &job["candidate"];
                // Bound to what the person was shown: a changed specification or head is refused
                // here, and again by the engine.
                let shown = params["expectDigest"].as_str().or(params["expectHead"].as_str());
                let current = if params["expectHead"].is_string() { c["revision"]["reviewedHead"].as_str() } else { c["specDigest"].as_str() };
                if shown.is_none() || shown != current {
                    return Err(AppError::new("stale", "the job changed since you opened it; review it again"));
                }
                let mut message = format!(
                    "{scope}\n\nAgents: {}\nLaunches: {}\nDelivery: {}\nExpires in: {} hour(s)\n\nThis authorizes only this issue revision. The dispatcher must still pick it up and apply it before work starts.",
                    params["clients"].as_array().map_or("the configured default".to_owned(), |a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")),
                    params["launches"].as_u64().unwrap_or(1),
                    params["delivery"].as_str().unwrap_or("draft"),
                    params["hours"].as_u64().unwrap_or(24),
                );
                // Issue #216 (R2): the model and limits chosen for this approval's one agent.
                let mut chosen = Vec::new();
                for (key, label) in [
                    ("model", "model"),
                    ("effort", "effort"),
                    ("maxOutputTokens", "output tokens per response, at most"),
                    ("maxThinkingTokens", "thinking tokens per response, at most"),
                ] {
                    let v = &params[key];
                    if let Some(text) = v.as_str().map(str::to_owned).or_else(|| v.as_u64().map(|n| n.to_string())) {
                        chosen.push(format!("{label}: {}", truncate_line(&text, 80)));
                    }
                }
                if !chosen.is_empty() {
                    message.push_str(&format!("\n\nChosen for this approval: {}. It changes no permission.", chosen.join("; ")));
                }
                // Issue #206 R1: checks the person takes on themselves are named: not run, never PASS.
                if let Some(d) = params["deferrals"].as_array().filter(|d| !d.is_empty()) {
                    let names = d.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ");
                    message.push_str(&format!("\n\nYou run these checks yourself: {names}. The job does not run them, its result is never called passing, and it delivers a draft at most."));
                }
                // A follow-up budget is named in full: what it covers, how many rounds and for how
                // long, and that each round is bound to its own head and stops with this grant.
                let f = &params["followUp"];
                if f.is_object() {
                    let mut covers = Vec::new();
                    if f["ci"] == true {
                        covers.push("correcting failed CI checks");
                    }
                    if f["reviews"] == true {
                        covers.push("revisions from trusted reviews");
                    }
                    let reviewers = f["reviewers"]
                        .as_array()
                        .map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "))
                        .filter(|s| !s.is_empty())
                        .map_or(String::new(), |r| format!(" Only reviews by: {r}."));
                    message.push_str(&format!(
                        "\n\nAfter delivery, it also allows up to {} follow-up round(s) on the same pull request for {} hour(s): {}.{reviewers} Each round is bound to the exact head it corrects, uses this job's agents, permissions and secrets, and stops if you stop it, revoke this authorization or change the repository's permissions. Nothing is merged.",
                        f["rounds"].as_u64().unwrap_or(1),
                        f["hours"].as_u64().unwrap_or(24),
                        covers.join(" and "),
                    ));
                }
                ("Authorize this job", message, "Authorize")
            }
            "authorizeSigned" | "answerSigned" => (
                "Apply a signed envelope",
                "Apply this signed envelope? The engine verifies its signature against the repository's pinned keys and refuses it otherwise.".to_owned(),
                "Apply",
            ),
            "answer" => {
                let (_, scope) = self.job_scope(&job_id)?;
                ("Send your answer", format!("{scope}\n\nYour answer is sent to the agent for this open request and this attempt only."), "Send answer")
            }
            "cancel" => {
                let (_, scope) = self.job_scope(&job_id)?;
                ("Cancel this job", format!("{scope}\n\nA running job is asked to stop and ends as cancelled once the engine confirms it. This cannot be undone."), "Cancel job")
            }
            "retry" => {
                let (_, scope) = self.job_scope(&job_id)?;
                // The engine's own plan says where the job resumes and whether a launch is spent
                // (a job whose work is kept resumes at verification or delivery without one).
                let plan = self.read("retryPlan", json!({ "jobId": job_id }))?;
                ("Retry this job", format!("{scope}\n\n{}", retry_summary(&plan["checks"])), "Retry")
            }
            "recover" => {
                let (_, scope) = self.job_scope(&job_id)?;
                let mut text = format!("{scope}\n\nThe engine reconciles what actually happened (the process and the lifecycle record). It reruns nothing.");
                if params["terminate"] == true {
                    text.push_str("\n\nIt will also end this job's agent process if it is still running.");
                }
                if params["confirm"] == true {
                    text.push_str("\n\nYou confirm that the earlier step did not take effect. Only do this if you checked.");
                }
                ("Recover this job", text, "Recover")
            }
            "reconcile" => {
                let (_, scope) = self.job_scope(&job_id)?;
                // The engine's own evidence first: a refusal is shown as it is, nothing is asked.
                let plan = self.read("reconcilePlan", params.clone())?;
                let e = &plan["evidence"];
                let text = format!(
                    "{scope}\n\nMark this job delivered by pull request #{} at {}…? The lifecycle records this initiative {} as that pull request at the head the job verified. Nothing is retried, launched or merged.",
                    params["pullRequest"],
                    &params["expectHead"].as_str().unwrap_or("")[..12.min(params["expectHead"].as_str().unwrap_or("").len())],
                    e["lifecycleStage"].as_str().unwrap_or("published"),
                );
                ("Mark the job delivered", text, "Mark delivered")
            }
            "takeover" => {
                let (_, scope) = self.job_scope(&job_id)?;
                // The engine's own questions first: a refusal is shown as it is, nothing is asked.
                let plan = self.read("takeoverPlan", json!({ "jobId": job_id }))?;
                let head = plan["head"].as_str().unwrap_or("");
                if head.is_empty() || params["expectHead"].as_str() != Some(head) {
                    return Err(AppError::new("stale", "the checkout changed since you opened it; look again"));
                }
                ("Continue this job by hand", format!("{scope}\n\nThe agent's process has ended and its checkout is kept as it is, at {}…. The dispatcher starts nothing for this job until you return it.\n\nYour terminal agent works under its own permissions: Studio does not restrict it, and this gives it no authority.", &head[..head.len().min(12)]), "Continue by hand")
            }
            "returnJob" => {
                let (_, scope) = self.job_scope(&job_id)?;
                let plan = self.read("returnPlan", json!({ "jobId": job_id }))?;
                let head = plan["head"].as_str().unwrap_or("");
                if head.is_empty() || params["expectHead"].as_str() != Some(head) {
                    return Err(AppError::new("stale", "the checkout changed since you opened it; look again"));
                }
                let what = if plan["next"]["step"] == "verify" {
                    "The committed work is verified by the repository's own checks on the next retry, without another launch. Nothing your agent reported counts as a pass."
                } else {
                    "Nothing was committed: the job waits for the reason it stopped before."
                };
                ("Return this job", format!("{scope}\n\nReturn it to the dispatcher at {}…? {what}", &head[..head.len().min(12)]), "Return")
            }
            "followUp" => {
                let (_, scope) = self.job_scope(&job_id)?;
                match params["action"].as_str() {
                    Some("stop") => ("Stop follow-up rounds", format!("{scope}\n\nNo new follow-up round starts for this pull request, and a round already queued does not launch. A running round finishes."), "Stop rounds"),
                    Some("resume") => ("Resume follow-up rounds", format!("{scope}\n\nFollow-up rounds may start again within the budget you approved: its rounds, launches and expiry are unchanged."), "Resume"),
                    _ => return Err(AppError::new("params-invalid", "stop or resume")),
                }
            }
            "mcpProbe" => {
                // Issue #206 R4: the one server started is named, with what it may and may not do.
                let server = params["server"].as_str().unwrap_or("");
                let repository = params["repositoryKey"].as_str().unwrap_or("");
                let origin = match (params["client"].as_str(), params["scope"].as_str()) {
                    (Some(c), Some(s)) => format!("the {s} settings of {}", match c {
                        "claude-code" => "Claude Code",
                        "codex" => "Codex",
                        "opencode" => "OpenCode",
                        other => other,
                    }),
                    _ => format!("the policy of {repository}"),
                };
                (
                    "List this server's tools",
                    format!(
                        "Start the MCP server {server}, from {origin}, once?\n\nIt runs in an empty private folder with a minimal environment, is asked only for its name and its list of tools, and is stopped within 10 seconds. No tool is called. Values its client settings hold are not passed to it."
                    ),
                    "Start and list tools",
                )
            }
            "deliverEvents" => ("Deliver events", "Send pending events to the configured webhook targets now?".to_owned(), "Deliver"),
            _ => return Err(AppError::new("method-not-allowed", "that is not a control of this application")),
        };
        if !self.prompts.confirm(title, &message, button) {
            return Err(AppError::new("cancelled", "nothing was changed"));
        }
        let r = self.engine.call(action, params, CONTROL_TIMEOUT)?;
        Ok(json!({ "result": r.result, "exit": r.exit }))
    }
}
