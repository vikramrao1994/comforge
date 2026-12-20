//! A repository's development `.env` files: discovered by name, imported into the credential store.
use super::*;
use crate::envfiles;

impl App {
    /// The routed checkout of a repository key, as it is now (never a path from the window).
    fn routed_checkout(&self, repository_key: &str) -> Result<PathBuf> {
        let config = self.read("configRead", json!({}))?;
        let checkout = config["config"]["repositories"][repository_key]["checkout"]
            .as_str()
            .ok_or_else(|| AppError::new("repository-unknown", "that repository is not in the configuration"))?;
        canonical_checkout(Path::new(checkout))
    }

    /// The standard development files in the repository's own folder: names, never values.
    pub fn env_discover(&self, repository_key: &str) -> Result<Value> {
        let root = self.routed_checkout(repository_key)?;
        let mut files = Vec::new();
        let mut problems = Vec::new();
        for (file, template) in envfiles::IMPORTABLE.iter().map(|f| (*f, false)).chain(envfiles::TEMPLATES.iter().map(|f| (*f, true))) {
            match envfiles::read(&root, file) {
                Ok(None) => {}
                Ok(Some((snapshot, text))) => {
                    let entries = envfiles::parse(&text);
                    let handle = self.workspace.register_env(snapshot.clone());
                    files.push(envfiles::describe(&handle, &snapshot, &entries, template));
                }
                Err(e) => problems.push(json!({ "file": file, "code": e.code, "message": e.message })),
            }
        }
        Ok(json!({
            "repository": repository_key,
            // The order in which a name set in several files is taken by default: the last wins.
            "precedence": envfiles::IMPORTABLE,
            "files": files,
            "problems": problems,
        }))
    }

    /// Moves the selected values of one discovered file into the credential store, after a
    /// native confirmation naming them. All or nothing: a store failure restores what was there.
    pub fn env_import(&self, repository_key: &str, handle: &str, names: Vec<String>) -> Result<Value> {
        if names.is_empty() || names.len() > 16 {
            return Err(AppError::new("env-selection-invalid", "choose 1 to 16 variables to import"));
        }
        let snapshot = self.workspace.env(handle)?;
        // The file belongs to this repository's own checkout: one repository's values never
        // become another's.
        if self.routed_checkout(repository_key)? != snapshot.root {
            return Err(AppError::new(
                "env-repository-mismatch",
                "that file belongs to another repository; discover this repository's files",
            ));
        }
        let entries = envfiles::reread(&snapshot)?;
        let values = envfiles::values(&entries, &names)?;
        let accounts: Vec<(String, String)> =
            names.iter().map(|n| secrets::account_for(repository_key, n).map(|a| (n.clone(), a))).collect::<Result<_>>()?;
        let mut replaced = Vec::new();
        for (name, account) in &accounts {
            if self.store.get(account)?.is_some() {
                replaced.push(name.clone());
            }
        }
        let mut message = format!(
            "Import {} value{} from {} into the system credential store for {repository_key}?\n\n{}",
            names.len(),
            if names.len() == 1 { "" } else { "s" },
            snapshot.file,
            names.join(", ")
        );
        if !replaced.is_empty() {
            message.push_str(&format!("\n\nReplaces the stored value of: {}", replaced.join(", ")));
        }
        message.push_str("\n\nNo job receives them until you save which phases may use them, and each job's authorization names them. The file is not changed, and this application never shows a value.");
        if !self.prompts.confirm("Import development values", &message, "Import") {
            return Err(AppError::new("cancelled", "nothing was imported"));
        }
        let mut written: Vec<(String, Option<String>)> = Vec::new();
        for (name, account) in &accounts {
            let previous = self.store.get(account)?;
            if let Err(error) = self.store.set(account, &values[name]) {
                // Restore what was there before this import: no half-imported selection.
                for (done, before) in written.iter().rev() {
                    let _ = match before {
                        Some(v) => self.store.set(done, v),
                        None => self.store.delete(done),
                    };
                }
                return Err(error);
            }
            written.push((account.clone(), previous));
        }
        Ok(json!({
            "file": snapshot.file,
            "stored": accounts.iter().map(|(name, account)| json!({ "name": name, "account": account, "replaced": replaced.contains(name) })).collect::<Vec<_>>(),
        }))
    }
}
