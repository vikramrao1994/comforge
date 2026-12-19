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
                let message = format!(
                    "{scope}\n\nAgents: {}\nLaunches: {}\nDelivery: {}\nExpires in: {} hour(s)\n\nThis authorizes only this issue revision. The dispatcher must still pick it up and apply it before work starts.",
                    params["clients"].as_array().map_or("the configured default".to_owned(), |a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")),
                    params["launches"].as_u64().unwrap_or(1),
                    params["delivery"].as_str().unwrap_or("draft"),
                    params["hours"].as_u64().unwrap_or(24),
                );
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
