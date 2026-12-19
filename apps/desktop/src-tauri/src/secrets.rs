//! Secret values live in the operating system's credential store and nowhere else. The window
//! names a secret; the value is typed into a native prompt, stored here, and handed only to the
//! runtime child's environment. No command returns a value, and none accepts one from the window.
use crate::error::{AppError, Result};
use serde_json::Value;
#[cfg(test)]
use std::collections::BTreeMap;
use std::process::Command;
#[cfg(test)]
use std::sync::Mutex;

pub const SERVICE: &str = "dev.comforge.dispatcher";
/// Variables this application binds for the runtime child all carry this prefix.
pub const PREFIX: &str = "CFDS_";

pub trait SecretStore: Send + Sync {
    fn set(&self, account: &str, value: &str) -> Result<()>;
    fn get(&self, account: &str) -> Result<Option<String>>;
    fn delete(&self, account: &str) -> Result<()>;
}

fn store_error(e: impl std::fmt::Display) -> AppError {
    // Never a plaintext fallback: without the credential store, the secret is not kept at all.
    AppError::new("secret-store-unavailable", format!("the system credential store refused the request ({e}); nothing was stored"))
}

pub struct KeyringStore;

impl SecretStore for KeyringStore {
    fn set(&self, account: &str, value: &str) -> Result<()> {
        keyring::Entry::new(SERVICE, account).and_then(|e| e.set_password(value)).map_err(store_error)
    }
    fn get(&self, account: &str) -> Result<Option<String>> {
        match keyring::Entry::new(SERVICE, account).and_then(|e| e.get_password()) {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(store_error(e)),
        }
    }
    fn delete(&self, account: &str) -> Result<()> {
        match keyring::Entry::new(SERVICE, account).and_then(|e| e.delete_credential()) {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(store_error(e)),
        }
    }
}

/// An in-memory store for the tests; never used by a build.
#[cfg(test)]
#[derive(Default)]
pub struct MemoryStore(pub Mutex<BTreeMap<String, String>>);

#[cfg(test)]
impl SecretStore for MemoryStore {
    fn set(&self, account: &str, value: &str) -> Result<()> {
        self.0.lock().unwrap().insert(account.into(), value.into());
        Ok(())
    }
    fn get(&self, account: &str) -> Result<Option<String>> {
        Ok(self.0.lock().unwrap().get(account).cloned())
    }
    fn delete(&self, account: &str) -> Result<()> {
        self.0.lock().unwrap().remove(account);
        Ok(())
    }
}

fn upper_ident(s: &str, max: usize) -> bool {
    !s.is_empty()
        && s.len() <= max
        && s.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
        && !s.as_bytes()[0].is_ascii_digit()
}

/// The credential-store account (and environment variable) of one repository's named secret.
pub fn account_for(repository_key: &str, name: &str) -> Result<String> {
    let key: String = repository_key.chars().map(|c| if c.is_ascii_alphanumeric() { c.to_ascii_uppercase() } else { '_' }).collect();
    if repository_key.is_empty() || repository_key.len() > 40 || !upper_ident(name, 64) {
        return Err(AppError::new("secret-name-invalid", "a secret name is capital letters, digits and underscores, like API_KEY"));
    }
    Ok(format!("{PREFIX}{key}__{name}"))
}

/// The account of an event target's signing secret: also the variable its `secretEnv` names.
pub fn webhook_account(target: &str) -> Result<String> {
    if target.is_empty() || target.len() > 32 || !target.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err(AppError::new("webhook-invalid", "an event target's id is letters, digits, - and _"));
    }
    account_for(&format!("webhook_{target}"), "SIGNING_SECRET")
}

pub fn is_account(account: &str) -> bool {
    account.starts_with(PREFIX) && upper_ident(account, 120)
}

/// The accounts a configuration binds: every `secrets.pass[].from` this application owns, under
/// an `environment` source. Anything else is the person's own arrangement and is left alone.
pub fn bound_accounts(config: &Value) -> Vec<String> {
    let mut out = Vec::new();
    for entry in config["repositories"].as_object().into_iter().flat_map(|r| r.values()) {
        let secrets = &entry["agentPolicy"]["secrets"];
        if secrets["source"].as_str().unwrap_or("environment") != "environment" {
            continue;
        }
        for item in secrets["pass"].as_array().into_iter().flatten() {
            if let Some(from) = item["from"].as_str() {
                if is_account(from) && !out.iter().any(|a| a == from) {
                    out.push(from.to_owned());
                }
            }
        }
    }
    // An event target's signing secret, under the variable its `secretEnv` names.
    for target in config["events"]["webhooks"].as_array().into_iter().flatten() {
        if let Some(env) = target["secretEnv"].as_str() {
            if is_account(env) && !out.iter().any(|a| a == env) {
                out.push(env.to_owned());
            }
        }
    }
    out
}

/// The runtime child's extra environment. A bound secret that is not in the store is simply
/// absent: the engine then holds the job (`secrets-missing`) instead of running without it.
pub fn runtime_env(config: &Value, store: &dyn SecretStore) -> Result<Vec<(String, String)>> {
    let mut env = Vec::new();
    for account in bound_accounts(config) {
        if let Some(value) = store.get(&account)? {
            env.push((account, value));
        }
    }
    Ok(env)
}

/// Asks for a value in a native prompt owned by the system, not by the window. The texts are
/// fixed; the repository and the name are passed as arguments, never spliced into a script.
pub fn prompt(repository: &str, name: &str) -> Result<Option<String>> {
    let message = format!("Enter the value of {name} for {repository}. It is stored in the system credential store and given only to the dispatcher runtime, where it is used; this application never shows it again.");
    #[cfg(target_os = "macos")]
    let output = Command::new("/usr/bin/osascript")
        .args([
            "-e", "on run argv",
            "-e", "set r to display dialog (item 1 of argv) default answer \"\" with hidden answer with title \"Comforge Dispatcher\" buttons {\"Cancel\", \"Store\"} default button \"Store\" cancel button \"Cancel\"",
            "-e", "return text returned of r",
            "-e", "end run",
            "--", &message,
        ])
        .env_clear()
        .output();
    #[cfg(not(target_os = "macos"))]
    let output = Command::new("zenity").args(["--password", "--title", "Comforge Dispatcher", "--text", &message]).output();
    let output = output.map_err(|_| {
        AppError::new(
            "secret-prompt-unavailable",
            "no native password prompt is available on this system (zenity is needed on Linux); nothing was stored",
        )
    })?;
    if !output.status.success() {
        return Ok(None);
    }
    let value = String::from_utf8_lossy(&output.stdout).trim_end_matches(['\n', '\r']).to_owned();
    if value.len() < 8 {
        return Err(AppError::new("secret-too-short", "a secret value has at least 8 characters; nothing was stored"));
    }
    Ok(Some(value))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn accounts_are_derived_from_validated_names_only() {
        assert_eq!(account_for("widgets", "API_KEY").unwrap(), "CFDS_WIDGETS__API_KEY");
        assert_eq!(account_for("my-repo.x", "TOKEN_2").unwrap(), "CFDS_MY_REPO_X__TOKEN_2");
        for bad in ["api_key", "API KEY", "", "1KEY", "KEY;rm", "A=B", "KEY\nX"] {
            assert_eq!(account_for("widgets", bad).unwrap_err().code, "secret-name-invalid");
        }
        assert!(is_account("CFDS_WIDGETS__API_KEY"));
        assert!(!is_account("GH_TOKEN"));
        assert!(!is_account("CFDS_x"));
    }

    #[test]
    fn only_bound_stored_secrets_reach_the_runtime() {
        let store = MemoryStore::default();
        store.set("CFDS_WIDGETS__API_KEY", "value-one-1").unwrap();
        store.set("CFDS_OTHER__UNBOUND", "value-two-2").unwrap();
        let config = json!({ "repositories": {
            "widgets": { "agentPolicy": { "secrets": { "source": "environment", "pass": [
                { "name": "API_KEY", "from": "CFDS_WIDGETS__API_KEY", "phases": ["verify"] },
                { "name": "MISSING", "from": "CFDS_WIDGETS__MISSING", "phases": ["agent"] },
                { "name": "THEIRS", "from": "SOME_AMBIENT_VARIABLE", "phases": ["agent"] }
            ]}}},
            "files": { "agentPolicy": { "secrets": { "source": "file", "pass": [
                { "name": "X", "from": "CFDS_OTHER__UNBOUND" }
            ]}}}
        }});
        assert_eq!(bound_accounts(&config), vec!["CFDS_WIDGETS__API_KEY", "CFDS_WIDGETS__MISSING"]);
        let env = runtime_env(&config, &store).unwrap();
        assert_eq!(env, vec![("CFDS_WIDGETS__API_KEY".to_owned(), "value-one-1".to_owned())]);
    }
}
