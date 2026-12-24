//! A redacted diagnostics export for a bug report.
use super::*;

const HOME_KEYS_DROPPED: &[&str] = &["text", "outputTail", "options", "sealedText", "env", "detail"];

/// For an export: drops free text an agent or an issue wrote, and personal paths.
pub fn redact(value: &Value, home: &str, secrets: &[String]) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .filter(|(k, _)| !HOME_KEYS_DROPPED.contains(&k.as_str()))
                .map(|(k, v)| (k.clone(), redact(v, home, secrets)))
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(|v| redact(v, home, secrets)).collect()),
        Value::String(s) => {
            let mut out = if home.len() > 1 { s.replace(home, "~") } else { s.clone() };
            for secret in secrets {
                if secret.len() >= 8 {
                    out = out.replace(secret.as_str(), "[redacted]");
                }
            }
            Value::String(out)
        }
        other => other.clone(),
    }
}

impl App {
    /// A redacted snapshot for a bug report, written where the person chooses.
    pub fn export_diagnostics(&self) -> Result<Value> {
        let Some(file) = self.prompts.save_file("comforge-dispatcher-diagnostics.json") else {
            return Err(AppError::new("cancelled", "nothing was exported"));
        };
        // The engine's home: the same one every path in its answers is under.
        let home = self.info.launcher.env.iter().find(|(k, _)| k == "HOME").map(|(_, v)| v.clone()).unwrap_or_default();
        let config = self.read("configRead", json!({})).unwrap_or(Value::Null);
        let mut known = Vec::new();
        for account in secrets::bound_accounts(&config["config"]) {
            if let Ok(Some(v)) = self.store.get(&account) {
                known.push(v);
            }
        }
        let part = |method: &str, params: Value| self.read(method, params).unwrap_or_else(|e| json!({ "unavailable": e }));
        let mut runtime = self.runtime_state();
        // The queue it carries for the window is in the export already.
        runtime["record"] = Value::Null;
        let report = json!({
            "schema": "comforge-desktop-diagnostics/v1",
            "at": now_iso(),
            "application": self.bootstrap(),
            "runtime": runtime,
            "doctor": part("doctor", json!({ "offline": true })),
            "status": part("status", json!({})),
            "events": part("events", json!({ "limit": 200 })),
            "delivery": part("deliveryStatus", json!({})),
            "configuration": config,
            "window": self.window.entries(),
        });
        let text = serde_json::to_string_pretty(&redact(&report, &home, &known)).expect("a report serializes");
        use std::os::unix::fs::OpenOptionsExt;
        let mut out = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&file)
            .map_err(|e| crate::error::io("the export could not be written", e))?;
        use std::io::Write;
        out.write_all(text.as_bytes()).map_err(|e| crate::error::io("the export could not be written", e))?;
        Ok(json!({ "exported": true, "bytes": text.len() }))
    }
}
