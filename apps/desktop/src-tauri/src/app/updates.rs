//! The window's four update operations. None takes a parameter: the window can ask what is known,
//! ask for a check, ask for the offered package to be downloaded, and ask for the downloaded one
//! to be installed. Which feed, which key, which file and where it goes are not the window's.
use super::*;
use crate::update::Status;

impl App {
    fn update_view(&self) -> Value {
        let prefs = self.prefs();
        self.updates.view(self.supervisor.is_active(), (prefs.update_check, prefs.update_install))
    }

    pub fn update_state(&self) -> Value {
        self.update_view()
    }

    pub fn update_check(&self) -> Value {
        self.updates.check(&now_iso());
        self.update_view()
    }

    /// Blocking: the caller runs it off the window's thread and the window reads the progress.
    pub fn update_download(&self) {
        self.updates.download();
    }

    /// Whether the background may ask the feed now: only when the person left automatic checks on.
    pub fn update_due(&self) -> bool {
        self.updates.due(self.prefs().update_check)
    }

    /// Replaces the application with the downloaded, verified update, after the person confirmed
    /// it in a native dialog. Refused while the dispatcher this application started is running.
    /// On success the caller restarts the application; nothing else may use the bundle before.
    pub fn update_install(&self) -> Result<Value> {
        let offer = self.updates.begin_install(self.supervisor.is_active())?;
        let message = format!(
            "Install Comforge Dispatcher {} and restart?\n\nThis is version {}. The update was downloaded and its signature verified with the key built into this application. Your configuration, the job ledger and stored secrets are not changed.",
            offer.version,
            env!("CARGO_PKG_VERSION"),
        );
        if !self.prompts.confirm("Install the update", &message, "Install and restart") {
            self.updates.cancel_install();
            return Err(AppError::new("cancelled", "not installed"));
        }
        // The dispatcher may have been started while the dialog was open.
        if self.supervisor.is_active() {
            self.updates.cancel_install();
            return Err(AppError::new(
                "update-deferred",
                "stop the dispatcher first, or wait until it has stopped: an update is never installed while it is listening or a job is running",
            ));
        }
        self.apply_update()?;
        Ok(json!({ "installed": offer.version }))
    }

    /// When the application quits with a downloaded update and the person opted in: install it on
    /// the way out, so the next start is the new version. Never while the dispatcher runs.
    pub fn update_on_quit(&self) {
        if !self.prefs().update_install || self.supervisor.is_active() || self.updates.status() != Status::Downloaded {
            return;
        }
        if self.updates.begin_install(false).is_ok() {
            let _ = self.apply_update();
        }
    }

    fn apply_update(&self) -> Result<()> {
        // The engine process reads the bundle that is about to be replaced: it ends first, and
        // `ready` keeps every later call from starting another one.
        self.engines_shutdown();
        self.updates.install().map_err(|e| AppError::new(&e.code, e.message))
    }
}
