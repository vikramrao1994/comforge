//! Declares the exact native commands the window may call, and pins the digest of the bundled
//! engine's integrity manifest into the binary: a packaged app verifies the engine it starts.
use sha2::{Digest, Sha256};

const COMMANDS: &[&str] = &[
    "bootstrap",
    "engine_read",
    "runtime_state",
    "changes_listen",
    "runtime_start",
    "runtime_pause",
    "runtime_stop",
    "control_submit",
    "config_save",
    "repository_pick",
    "repository_open",
    "repository_identity",
    "repository_recent",
    "repository_forget",
    "repository_read",
    "repository_preview",
    "repository_apply",
    "repository_rebuild_knowledge",
    "artifact_pick",
    "artifact_fetch",
    "artifact_read",
    "artifact_cancel",
    "artifact_release",
    "artifact_save",
    "audit_start",
    "audit_state",
    "audit_cancel",
    "handoff_save",
    "secret_set",
    "secret_status",
    "secret_delete",
    "env_discover",
    "env_import",
    "open_link",
    "notify_attention",
    "notify_test",
    "prefs_save",
    "github_identity",
    "github_sign_in",
    "issue_title",
    "github_sign_in_state",
    "webhook_secret_set",
    "export_diagnostics",
    "update_state",
    "update_check",
    "update_download",
    "update_install",
];

/// The marker `tauri.conf.json` holds where the owner's update verification key goes.
const UPDATER_KEY_MARKER: &str = "COMFORGE-UPDATER-KEY-NOT-PROVISIONED";

/// The text after `"pubkey":` in a configuration, if it is a key and not the marker. The command
/// line's configuration override (`--config`, passed on as TAURI_CONFIG) wins, as it does in Tauri.
fn updater_key() -> Option<String> {
    let found = |text: &str| -> Option<String> {
        let rest = &text[text.find("\"pubkey\"")? + 8..];
        let rest = &rest[rest.find('"')? + 1..];
        Some(rest[..rest.find('"')?].to_owned())
    };
    let key = std::env::var("TAURI_CONFIG")
        .ok()
        .and_then(|text| found(&text))
        .or_else(|| found(&std::fs::read_to_string("tauri.conf.json").unwrap_or_default()))?;
    (key != UPDATER_KEY_MARKER && key.len() >= 40 && key.bytes().all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))).then_some(key)
}

fn main() {
    println!("cargo:rerun-if-changed=resources/engine/integrity.json");
    println!("cargo:rerun-if-env-changed=COMFORGE_DESKTOP_SIGNING");
    let digest = std::fs::read("resources/engine/integrity.json")
        .map(|bytes| Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect::<String>())
        .unwrap_or_default();
    println!("cargo:rustc-env=COMFORGE_ENGINE_DIGEST={digest}");
    // What this build may truthfully say about itself: set only by the release workflow, and
    // only after the signing step it names succeeded.
    let signing = std::env::var("COMFORGE_DESKTOP_SIGNING").unwrap_or_else(|_| "unsigned".into());
    println!("cargo:rustc-env=COMFORGE_DESKTOP_SIGNING={signing}");
    // Whether this build carries the owner's update verification key. Until the owner commits
    // one, the configuration holds a marker instead; such a build never asks for an update.
    println!("cargo:rerun-if-changed=tauri.conf.json");
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    println!("cargo:rustc-env=COMFORGE_UPDATER={}", if updater_key().is_some() { "provisioned" } else { "unprovisioned" });
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)))
        .expect("the Tauri build configuration is valid");
}
