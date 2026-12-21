//! The dispatcher configuration: validated by the engine, confirmed with what it widens, written atomically.
use super::*;

fn changed_paths(before: &Value, after: &Value, prefix: &str, out: &mut Vec<String>) {
    match (before, after) {
        (Value::Object(a), Value::Object(b)) => {
            let keys: std::collections::BTreeSet<&String> = a.keys().chain(b.keys()).collect();
            for k in keys {
                let path = if prefix.is_empty() { k.clone() } else { format!("{prefix}.{k}") };
                changed_paths(a.get(k).unwrap_or(&Value::Null), b.get(k).unwrap_or(&Value::Null), &path, out);
            }
        }
        (a, b) if a != b => out.push(prefix.to_owned()),
        _ => {}
    }
}

/// The changes in a configuration draft that let an agent do more than before. They are named
/// in the confirmation: a setting that widens what may run is never saved silently.
pub fn widenings(before: &Value, after: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let flag = |v: &Value, p: &[&str]| p.iter().fold(v, |v, k| &v[*k]).as_bool();
    if flag(before, &["enabled"]) != Some(true) && flag(after, &["enabled"]) == Some(true) {
        out.push("turns the dispatcher on".into());
    }
    if flag(before, &["authorization", "local"]) == Some(false) && flag(after, &["authorization", "local"]) != Some(false) {
        out.push("allows local (unsigned) authorization".into());
    }
    if before["isolation"]["deployment"] != after["isolation"]["deployment"] && !after["isolation"]["deployment"].is_null() {
        out.push(format!("declares the deployment as {}", after["isolation"]["deployment"]));
    }
    if before["authorization"]["revoked"].as_array().map_or(0, Vec::len) > after["authorization"]["revoked"].as_array().map_or(0, Vec::len)
    {
        out.push("removes a revoked authorization from the revocation list".into());
    }
    // Event targets: anything that sends more, or sends somewhere new, is named.
    let targets = |v: &Value| v["events"]["webhooks"].as_array().cloned().unwrap_or_default();
    let before_targets = targets(before);
    for target in targets(after) {
        let id = target["id"].as_str().unwrap_or("?");
        let old = before_targets.iter().find(|t| t["id"] == target["id"]).cloned().unwrap_or(Value::Null);
        if old.is_null() || old["url"] != target["url"] {
            out.push(format!("sends job events to {} (target {id})", target["url"].as_str().unwrap_or("?")));
        }
        if old["repositories"] != target["repositories"] && !old.is_null() {
            out.push(format!("changes which repositories' events target {id} receives"));
        }
        if target["lifecycle"] == true && old["lifecycle"] != true {
            out.push(format!("also sends lifecycle events to target {id}"));
        }
        if target["interventionDetail"].is_object() && !old["interventionDetail"].is_object() {
            out.push(format!("sends agents' questions, sealed, to target {id}"));
        }
    }
    let empty = Map::new();
    let repos = after["repositories"].as_object().unwrap_or(&empty);
    for (key, entry) in repos {
        let old = &before["repositories"][key];
        if old.is_null() {
            out.push(format!("adds the repository {key}"));
        }
        let (p_old, p_new) = (&old["agentPolicy"], &entry["agentPolicy"]);
        if p_old["mode"] == "enforce" && p_new["mode"] != "enforce" {
            out.push(format!("{key}: stops enforcing the agent policy"));
        }
        let list = |v: &Value| v.as_array().map(|a| a.iter().map(Value::to_string).collect::<HashSet<_>>()).unwrap_or_default();
        for (field, what) in
            [("commands", "permits a command"), ("env", "passes an environment variable"), ("path", "adds a program directory")]
        {
            if !list(&p_new[field]).is_subset(&list(&p_old[field])) {
                out.push(format!("{key}: {what}"));
            }
        }
        // One entry per secret and phase: narrowing a secret's phases is not a widening.
        let names = |v: &Value| {
            let mut set = HashSet::new();
            for item in v["secrets"]["pass"].as_array().into_iter().flatten() {
                match item["phases"].as_array() {
                    Some(phases) => set.extend(phases.iter().map(|p| format!("{}:{p}", item["name"]))),
                    None => drop(set.insert(format!("{}:*", item["name"]))),
                }
            }
            set
        };
        if !names(p_new).is_subset(&names(p_old)) {
            out.push(format!("{key}: gives a secret to a job phase"));
        }
        if !p_new["mcp"].is_null() && p_new["mcp"] != p_old["mcp"] {
            out.push(format!("{key}: changes the MCP servers an agent may use"));
        }
        if !p_new["unenforced"].is_null() && p_new["unenforced"] != p_old["unenforced"] {
            out.push(format!("{key}: accepts a policy part the client cannot enforce"));
        }
        if entry["cleanup"]["mode"] == "execute" && old["cleanup"]["mode"] != "execute" {
            out.push(format!("{key}: lets cleanup run without asking"));
        }
        // Issue #198: a research tool the agent did not have, and a weaker test-first mode.
        for (field, what) in [("webSearch", "web search"), ("webFetch", "URL reading")] {
            if p_new["research"][field] == true && p_old["research"][field] != true {
                out.push(format!("{key}: gives the agent its {what} tool"));
            }
        }
        let rank = |v: &Value| match v.as_str() {
            Some("enforce") => 2,
            Some("observe") => 1,
            _ => 0,
        };
        if rank(&entry["tdd"]) < rank(&old["tdd"]) {
            out.push(format!("{key}: asks new jobs for a weaker test-first mode"));
        }
        // Issue #198, second revision: what may follow a delivery. Each round still needs an
        // owner's follow-up budget, but allowing rounds at all, or reviews from a budget, widens.
        if entry["followUp"]["ci"] == "correct" && old["followUp"]["ci"] != "correct" {
            out.push(format!("{key}: lets an approved follow-up budget correct failed CI"));
        }
        if entry["followUp"]["reviews"] == "authorized" && old["followUp"]["reviews"] != "authorized" {
            out.push(format!("{key}: lets an approved follow-up budget run trusted reviews' revisions"));
        }
    }
    for (id, client) in after["agents"]["clients"].as_object().unwrap_or(&empty) {
        let old = &before["agents"]["clients"][id];
        if client["acceptUnverifiedAuth"] == true && old["acceptUnverifiedAuth"] != true {
            out.push(format!("agent {id}: accepts a sign-in that cannot be verified"));
        }
        if !client["allowedTools"].is_null() && client["allowedTools"] != old["allowedTools"] {
            out.push(format!("agent {id}: changes the tools it may use"));
        }
    }
    if before["agents"]["adapters"] != after["agents"]["adapters"] && !after["agents"]["adapters"].is_null() {
        out.push("changes a declared agent adapter (the program that is launched)".into());
    }
    // Issue #198: a limit raised lets more run, for longer.
    for field in ["globalConcurrent", "perRepositoryConcurrent", "maxQueued", "attemptTimeoutSeconds", "maxAttempts", "deadlineHours"] {
        let (old, new) = (before["limits"][field].as_f64(), after["limits"][field].as_f64());
        if let (Some(old), Some(new)) = (old, new) {
            if new > old {
                out.push(format!("raises limits.{field} from {old} to {new}"));
            }
        } else if old.is_some() && new.is_none() {
            out.push(format!("returns limits.{field} to its default"));
        }
    }
    out
}

impl App {
    pub fn config_save(&self, draft: Value, expected: Option<String>) -> Result<Value> {
        let current = self.read("configRead", json!({}))?;
        let file = PathBuf::from(current["file"].as_str().unwrap_or_default());
        let checked = self.read("configValidate", json!({ "draft": draft }))?;
        if checked["ok"] != true {
            return Err(AppError::new("config-invalid", "the configuration is not valid; nothing was saved")
                .with(json!({ "issues": checked["issues"] })));
        }
        // Checked before the person is asked, and again under the lock when it is written.
        if configfile::revision(&file)?.as_deref() != expected.as_deref() {
            return Err(AppError::new(
                "config-stale",
                "the configuration changed since you opened it; reload it, review the difference and save again",
            ));
        }
        let before = if current["config"].is_object() { current["config"].clone() } else { json!({}) };
        let mut paths = Vec::new();
        changed_paths(&before, &draft, "", &mut paths);
        if paths.is_empty() && current["exists"] == true {
            return Ok(json!({ "saved": false, "revision": expected, "changed": [] }));
        }
        let wider = widenings(&before, &draft);
        let mut message =
            format!("Save the dispatcher configuration?\n\nChanged: {}", paths.iter().take(12).cloned().collect::<Vec<_>>().join(", "));
        if paths.len() > 12 {
            message.push_str(&format!(" and {} more", paths.len() - 12));
        }
        if !wider.is_empty() {
            message.push_str("\n\nThis widens what may run:\n• ");
            message.push_str(&wider.join("\n• "));
        }
        let running = self.supervisor.is_active();
        if running {
            message.push_str("\n\nThe running dispatcher takes it on between jobs when the change allows (CLI 0.28.0 or later); otherwise it keeps its current configuration until it is restarted.");
        }
        if !self.prompts.confirm("Save configuration", &message, "Save") {
            return Err(AppError::new("cancelled", "nothing was saved"));
        }
        let text = checked["text"].as_str().unwrap_or_default();
        let revision = configfile::save(&file, text, expected.as_deref())?;
        Ok(json!({ "saved": true, "revision": revision, "changed": paths, "widened": wider, "restartRequired": running }))
    }
}
