//! Starting, pausing and stopping the one runtime this application supervises.
use super::*;

impl App {
    pub fn runtime_state(&self) -> Value {
        let config = self.read("configRead", json!({})).ok();
        let configured = config.as_ref().is_some_and(|c| c["config"].is_object());
        // Issue #211: whether a change of the record is said as it happens (`changes_listen`). False,
        // the window reads on its short interval, as it did. Watched before the queue is read, so a
        // change is in the answer, or said after it.
        let directory = config.as_ref().filter(|_| configured).and_then(|c| c["stateDirectory"].as_str()).map(Path::new);
        let live = self.changes.follow(directory);
        let status = if configured { self.read("status", json!({})).ok() } else { None };
        let previous = crate::profile::last_exit(&self.profile_lock);
        let mut view = project(&self.supervisor.view(), status.as_ref(), configured, previous.as_ref());
        if view["state"] == "crashed" {
            let at = view["process"]["code"].to_string();
            self.notify_app("runtime", &at);
        }
        view["focusJob"] = json!(self.focus_job());
        view["live"] = json!(live);
        // The queue as just read for the state above, so the window need not ask for it again.
        view["record"] = status.unwrap_or(Value::Null);
        view
    }

    /// The job a notification named, once, and only when the window is in front again: a person
    /// working in the window is never moved to another screen by a refresh, nor by a page that was
    /// loaded again (issue #214).
    pub fn focus_job(&self) -> Option<String> {
        if self.prompts.window_focused() {
            self.focus_job.lock().unwrap().take()
        } else {
            None
        }
    }

    pub fn runtime_start(&self) -> Result<Value> {
        self.ready()?;
        if self.supervisor.is_active() {
            return Err(AppError::new("runtime-already-running", "the runtime is already running"));
        }
        let config = self.read("configRead", json!({}))?;
        if !config["config"].is_object() {
            return Err(AppError::new("not-configured", "finish the setup first: there is no valid dispatch configuration yet")
                .with(json!({ "problem": config["problem"] })));
        }
        let status = self.read("status", json!({}))?;
        // Issue #206: whose the heartbeat is decides, not its age alone. Our own child that just
        // ended never blocks a start; another runtime, or one that cannot be verified, does.
        let previous = crate::profile::last_exit(&self.profile_lock);
        match project(&self.supervisor.view(), Some(&status), true, previous.as_ref())["state"].as_str() {
            Some("external") => {
                return Err(AppError::new(
                    "runtime-external",
                    "a dispatcher started outside this application is already running on this state (for example `comforge dispatch watch`); stop it there first",
                ))
            }
            Some("unverified") => {
                return Err(AppError::new(
                    "runtime-unverified",
                    "another dispatcher wrote a recent heartbeat on this state and cannot be checked from here (another host or user); stop it there, or wait until its heartbeat is stale",
                ))
            }
            _ => {}
        }
        // The readiness check is the engine's own doctor, online: a failed check blocks the start.
        // An engine refusal of the check itself (a checkout that is not a Git repository, say) is a
        // failed check with the engine's own words, not a different kind of error.
        let doctor = match self.engine.call("doctor", json!({}), NETWORK_TIMEOUT) {
            Ok(r) => r.result,
            Err(e) if e.detail["exit"].is_number() => {
                let check = json!({ "id": "doctor", "status": "fail", "detail": e.message, "code": e.code });
                return Err(AppError::new("doctor-failed", "the readiness check could not run; fix the cause, then start")
                    .with(json!({ "checks": [check] })));
            }
            Err(e) => return Err(e),
        };
        let checks = doctor["checks"].as_array().cloned().unwrap_or_default();
        let failed: Vec<&Value> = checks.iter().filter(|c| c["status"] == "fail").collect();
        if !failed.is_empty() {
            return Err(AppError::new("doctor-failed", "the readiness check found problems; fix them, then start")
                .with(json!({ "checks": failed })));
        }
        let isolation = checks.iter().find(|c| c["id"] == "isolation");
        let unattended = isolation.is_some_and(|c| c["status"] == "pass");
        if !unattended {
            let detail = isolation.and_then(|c| c["detail"].as_str()).unwrap_or("no isolated deployment is declared");
            let message = format!(
                "Start an attended run?\n\nJobs you authorize will start a coding agent on this computer, as you. It can read what your account can read; this is not a sandbox. Stay at this computer while it runs.\n\nUnattended use needs a declared, isolated deployment ({detail})."
            );
            if !self.prompts.confirm("Start listening (attended)", &message, "Start attended") {
                return Err(AppError::new("cancelled", "not started"));
            }
        }
        let lock = ProfileLock::acquire(&self.profile_lock)?;
        let held = self.unreconciled().list()?;
        let secrets = secrets::runtime_env(&config["config"], self.store.as_ref(), &held)?;
        let state_directory = config["stateDirectory"].as_str().unwrap_or_default();
        let view = self.supervisor.start(&self.info.launcher, lock, !unattended, &secrets, state_directory, &now_iso())?;
        Ok(json!({ "process": view }))
    }

    pub fn runtime_pause(&self, paused: bool) -> Result<Value> {
        self.ready()?;
        Ok(self.engine.call(if paused { "pause" } else { "resume" }, json!({}), CONTROL_TIMEOUT)?.result)
    }

    pub fn runtime_stop(&self, strategy: &str) -> Result<Value> {
        let view = match strategy {
            "drain" => self.supervisor.drain()?,
            "cancel" => {
                let active = self.read("status", json!({})).ok().and_then(|s| s["active"].as_u64());
                let message = format!(
                    "Stop the runtime and cancel its running jobs?\n\n{} running. Each one ends as cancelled; work that was not delivered stays in its checkout. This cannot be undone.",
                    active.map_or("An unknown number of jobs are".to_owned(), |n| format!("{n} job(s) are"))
                );
                if !self.prompts.confirm("Stop and cancel", &message, "Stop and cancel jobs") {
                    return Err(AppError::new("cancelled", "not stopped"));
                }
                self.supervisor.cancel()?
            }
            _ => return Err(AppError::new("params-invalid", "the strategy is drain or cancel")),
        };
        Ok(json!({ "process": view }))
    }
}
