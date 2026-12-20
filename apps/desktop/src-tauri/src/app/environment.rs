//! A repository's development `.env` files: discovered by name, imported into the credential store.
use super::*;
use crate::envfiles;
use crate::secrets::Unreconciled;
use std::collections::HashMap;

/// The most values one import moves, across all its files: each is named in the confirmation.
pub const MAX_IMPORT: usize = 64;
/// The most files one import reads.
const MAX_IMPORT_FILES: usize = 8;

/// One file's selected names, as the window sends them: a handle from discovery, never a path.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct Selection {
    pub handle: String,
    pub names: Vec<String>,
}

impl App {
    /// The routed checkout of a repository key, as it is now (never a path from the window).
    fn routed_checkout(&self, repository_key: &str) -> Result<PathBuf> {
        let config = self.read("configRead", json!({}))?;
        let checkout = config["config"]["repositories"][repository_key]["checkout"]
            .as_str()
            .ok_or_else(|| AppError::new("repository-unknown", "that repository is not in the configuration"))?;
        canonical_checkout(Path::new(checkout))
    }

    pub fn unreconciled(&self) -> Unreconciled {
        Unreconciled(self.prefs_file.with_file_name("credentials-unreconciled.json"))
    }

    /// The standard development files in the repository's own folder: names, never values.
    pub fn env_discover(&self, repository_key: &str) -> Result<Value> {
        let root = self.routed_checkout(repository_key)?;
        let mut files = Vec::new();
        let mut problems = Vec::new();
        for file in envfiles::IMPORTABLE.iter().chain(envfiles::TEMPLATES.iter()) {
            match envfiles::read(&root, file) {
                Ok(None) => {}
                Ok(Some((snapshot, text))) => {
                    let entries = envfiles::parse(&text);
                    let handle = self.workspace.register_env(snapshot.clone());
                    files.push(envfiles::describe(&handle, &snapshot, &entries));
                }
                Err(e) => problems.push(json!({ "file": file, "code": e.code, "message": e.message })),
            }
        }
        // Names of this repository whose stored value is not known (an import that could not be
        // undone completely): withheld from jobs until imported or entered again, or removed.
        let prefix = secrets::account_for(repository_key, "X")?.trim_end_matches('X').to_owned();
        let unreconciled: Vec<String> = match self.unreconciled().list() {
            Ok(list) => list.iter().filter_map(|a| a.strip_prefix(&prefix).map(str::to_owned)).collect(),
            Err(e) => {
                problems.push(json!({ "file": null, "code": e.code, "message": e.message }));
                Vec::new()
            }
        };
        Ok(json!({
            "repository": repository_key,
            // The order in which a name set in several files is taken by default: the last wins.
            "precedence": envfiles::IMPORTABLE,
            "files": files,
            "problems": problems,
            "unreconciled": unreconciled,
            "limit": MAX_IMPORT,
        }))
    }

    /// Every selected file, read again now: still this repository's own, still the same file in
    /// the same folder, an importable kind (decided here, never by the window), each selected
    /// name importable. Returns the file of each name and its value, for the store only.
    fn env_selected(&self, repository_key: &str, selections: &[Selection]) -> Result<Vec<(String, String, String)>> {
        let root = self.routed_checkout(repository_key)?;
        let mut out = Vec::new();
        for selection in selections {
            let snapshot = self.workspace.env(&selection.handle)?;
            if snapshot.kind != envfiles::Kind::Importable {
                return Err(AppError::new(
                    "env-template",
                    format!("{} is a template: its names show what the project expects, its values are never imported", snapshot.file),
                ));
            }
            // The file belongs to this repository's own checkout: one repository's values never
            // become another's.
            if root != snapshot.root {
                return Err(AppError::new(
                    "env-repository-mismatch",
                    "that file belongs to another repository; discover this repository's files",
                ));
            }
            let entries = envfiles::reread(&snapshot)?;
            let values = envfiles::values(&entries, &selection.names)?;
            for name in &selection.names {
                out.push((name.clone(), snapshot.file.clone(), values[name].clone()));
            }
        }
        Ok(out)
    }

    /// Moves the selected values of one or more discovered files into the credential store, after
    /// one native confirmation naming them. Every value that was there is read first; a failed
    /// write puts each back and reads it back. If that cannot be confirmed for a name, its state
    /// is unknown: it is named, recorded, and withheld from jobs until it is set again.
    pub fn env_import(&self, repository_key: &str, selections: Vec<Selection>) -> Result<Value> {
        let total: usize = selections.iter().map(|s| s.names.len()).sum();
        if selections.is_empty() || selections.len() > MAX_IMPORT_FILES || selections.iter().any(|s| s.names.is_empty()) {
            return Err(AppError::new("env-selection-invalid", "choose at least one variable in each file you import from"));
        }
        if total > MAX_IMPORT {
            return Err(AppError::new(
                "env-selection-too-large",
                format!("one import moves at most {MAX_IMPORT} values; import these in parts of {MAX_IMPORT} or fewer"),
            ));
        }
        let mut seen = std::collections::HashSet::new();
        if !selections.iter().flat_map(|s| &s.names).all(|n| seen.insert(n.clone()))
            || !selections.iter().map(|s| &s.handle).collect::<std::collections::HashSet<_>>().len().eq(&selections.len())
        {
            return Err(AppError::new("env-selection-invalid", "choose each variable from one file only"));
        }
        // No other import, entry or removal of a credential runs meanwhile.
        let _guard = self.credentials.lock().map_err(|_| AppError::new("internal", "credential lock poisoned"))?;
        let selected = self.env_selected(repository_key, &selections)?;
        let accounts: Vec<String> = selected.iter().map(|(n, _, _)| secrets::account_for(repository_key, n)).collect::<Result<_>>()?;
        // What is stored now, for every account, before anything is written: a read that fails
        // stops the import here, with nothing changed.
        let mut before: Vec<Option<String>> = Vec::new();
        for account in &accounts {
            before.push(self.store.get(account).map_err(|e| {
                AppError::new(e.code.as_str(), format!("the credential store could not be read; nothing was imported ({})", e.message))
            })?);
        }
        let replaced: Vec<&str> = selected.iter().zip(&before).filter(|(_, b)| b.is_some()).map(|((n, _, _), _)| n.as_str()).collect();
        let mut by_file: Vec<(String, Vec<&str>)> = Vec::new();
        for (name, file, _) in &selected {
            match by_file.iter_mut().find(|(f, _)| f == file) {
                Some((_, names)) => names.push(name),
                None => by_file.push((file.clone(), vec![name])),
            }
        }
        let mut message =
            format!("Import {total} value{} into the system credential store for {repository_key}?\n", if total == 1 { "" } else { "s" });
        for (file, names) in &by_file {
            message.push_str(&format!("\nFrom {file}: {}", names.join(", ")));
        }
        if !replaced.is_empty() {
            message.push_str(&format!("\n\nReplaces the stored value of: {}", replaced.join(", ")));
        }
        message.push_str("\n\nNo job receives them until you save which phases may use them, and each job's authorization names them. The files are not changed, and this application never shows a value.");
        if !self.prompts.confirm("Import development values", &message, "Import") {
            return Err(AppError::new("cancelled", "nothing was imported"));
        }
        // The confirmation took time: every file and the repository are checked again, and a
        // file that changed meanwhile is refused rather than imported as it is now.
        let now = self.env_selected(repository_key, &selections)?;
        if now.iter().map(|(n, f, v)| (n, f, v)).ne(selected.iter().map(|(n, f, v)| (n, f, v))) {
            return Err(AppError::new("env-changed", "a file changed while you were confirming; discover it again and review the names"));
        }
        let values: HashMap<&str, &str> = selected.iter().map(|(n, _, v)| (n.as_str(), v.as_str())).collect();
        for (i, account) in accounts.iter().enumerate() {
            let value = values[selected[i].0.as_str()];
            // A write that reports success is read back; one that reports failure may still have
            // taken effect, so it is undone like the rest.
            let failure = match self.store.set(account, value) {
                Err(e) => Some(e),
                Ok(()) => match self.store.get(account) {
                    Ok(Some(v)) if v == value => None,
                    Ok(_) => Some(AppError::new("secret-store-mismatch", "a stored value did not read back as written")),
                    Err(e) => Some(e),
                },
            };
            if let Some(error) = failure {
                return Err(self.env_undo(&selected, &accounts[..=i], &before[..=i], error));
            }
        }
        // A deliberate import of a name ends its unknown state.
        if let Err(e) = self.unreconciled().clear(&accounts) {
            return Err(AppError::new(
                e.code.as_str(),
                format!("the values were imported, but the record of credentials in an unknown state could not be updated: {}", e.message),
            ));
        }
        Ok(json!({
            "files": by_file.iter().map(|(f, _)| f).collect::<Vec<_>>(),
            "stored": selected.iter().zip(&accounts).zip(&before).map(|(((name, file, _), account), b)| json!({ "name": name, "file": file, "account": account, "replaced": b.is_some() })).collect::<Vec<_>>(),
        }))
    }

    /// Puts back what each attempted account held, newest first, and reads it back. Names whose
    /// earlier state cannot be confirmed are recorded and withheld; the error names them (never
    /// a value) and says what to do.
    fn env_undo(
        &self,
        selected: &[(String, String, String)],
        attempted: &[String],
        before: &[Option<String>],
        error: AppError,
    ) -> AppError {
        let mut unknown: Vec<(String, String)> = Vec::new();
        for (i, account) in attempted.iter().enumerate().rev() {
            let restored = match &before[i] {
                Some(v) => self.store.set(account, v),
                None => self.store.delete(account),
            }
            .and_then(|()| self.store.get(account))
            .map(|now| now == before[i]);
            if !matches!(restored, Ok(true)) {
                unknown.push((selected[i].0.clone(), account.clone()));
            }
        }
        if unknown.is_empty() {
            return AppError::new(
                error.code.as_str(),
                format!("the import failed and nothing was changed: every earlier value was put back ({})", error.message),
            );
        }
        unknown.reverse();
        let names: Vec<&str> = unknown.iter().map(|(n, _)| n.as_str()).collect();
        let recorded = self.unreconciled().mark(&unknown.iter().map(|(_, a)| a.clone()).collect::<Vec<_>>()).is_ok();
        let restored: Vec<&str> = selected[..attempted.len()].iter().map(|(n, _, _)| n.as_str()).filter(|n| !names.contains(n)).collect();
        AppError::new(
            "env-import-partial",
            format!(
                "the import failed ({}) and the stored state of {} is not known{}. Import them again, enter them again, or remove them; the other values were put back.",
                error.message,
                names.join(", "),
                if recorded { "; jobs do not receive them until then" } else { "; the record that withholds them from jobs could not be written, so check them before starting the runtime" }
            ),
        )
        .with(json!({ "unknown": names, "restored": restored, "withheld": recorded }))
    }
}
