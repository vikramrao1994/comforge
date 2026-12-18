//! Declares the exact native commands the window may call, and pins the digest of the bundled
//! engine's integrity manifest into the binary: a packaged app verifies the engine it starts.
use sha2::{Digest, Sha256};

const COMMANDS: &[&str] = &[
    "bootstrap",
    "engine_read",
    "runtime_state",
    "runtime_start",
    "runtime_pause",
    "runtime_stop",
    "control_submit",
    "config_save",
    "repository_pick",
    "repository_open",
    "repository_identity",
    "repository_read",
    "repository_preview",
    "repository_apply",
    "repository_rebuild_knowledge",
    "secret_set",
    "secret_status",
    "secret_delete",
    "open_link",
    "notify_attention",
    "prefs_save",
    "github_identity",
    "export_diagnostics",
];

fn main() {
    println!("cargo:rerun-if-changed=resources/engine/integrity.json");
    println!("cargo:rerun-if-env-changed=COMFORGE_DESKTOP_SIGNING");
    let digest = std::fs::read("resources/engine/integrity.json")
        .map(|bytes| {
            Sha256::digest(&bytes)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        })
        .unwrap_or_default();
    println!("cargo:rustc-env=COMFORGE_ENGINE_DIGEST={digest}");
    // What this build may truthfully say about itself: set only by the release workflow, and
    // only after the signing step it names succeeded.
    let signing = std::env::var("COMFORGE_DESKTOP_SIGNING").unwrap_or_else(|_| "unsigned".into());
    println!("cargo:rustc-env=COMFORGE_DESKTOP_SIGNING={signing}");
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("the Tauri build configuration is valid");
}
