//! What a folder that was only opened could make a read of it run (issue #223, R1 §7). Two pinned packages
//! start a tool that takes a program's name from the folder: Git (`core.fsmonitor`, a content filter), for a
//! knowledge search, and rustup (a toolchain by path), for the imports of Rust crates. Until they do not,
//! such a folder is refused here before the engine is asked.
//!
//! Every answer that is not plainly clean is a refusal: a configuration Git cannot read, a file that cannot be
//! read whole, a scope that is not known. Nothing here runs or parses more than it must.
use crate::error::{AppError, Result};
use crate::tools::Answer;
use std::path::Path;

fn refuse(what: String) -> AppError {
    AppError::new("repository-runs-a-program", what)
}

/// Every setting whose value Git runs while it looks at a working tree, from wherever it is effective.
/// `--show-scope` tells the person's own settings from the folder's; `-z` keeps a value of several lines whole.
pub const GIT_QUESTION: &[&str] =
    &["config", "--includes", "--show-scope", "-z", "--get-regexp", r"^(core\.fsmonitor|filter\..*\.(clean|smudge|process))$"];

/// What git-lfs itself writes. Compared whole: a value that only begins like it is a shell command of its own.
const GIT_LFS: &[&str] = &[
    "git-lfs clean -- %f",
    "git-lfs smudge -- %f",
    "git-lfs smudge --skip -- %f",
    "git-lfs filter-process",
    "git-lfs filter-process --skip",
];

/// Git's answer to `GIT_QUESTION`: nothing found (exit 1), or scopes and settings. Anything else is refused.
pub fn git_runs_nothing(answer: Option<Answer>) -> Result<()> {
    let unknown = |why: &str| {
        refuse(format!("whether this folder's Git configuration names a program cannot be told ({why}), so it is not searched here"))
    };
    let answer = answer.ok_or_else(|| unknown("Git did not answer"))?;
    if !answer.whole {
        return Err(unknown("it is too large"));
    }
    match answer.code {
        Some(1) if answer.out.is_empty() => return Ok(()),
        Some(0) => {}
        _ => return Err(unknown("Git cannot read it")),
    }
    let mut fields = answer.out.split_terminator('\0');
    while let Some(scope) = fields.next() {
        let setting = fields.next().ok_or_else(|| unknown("its answer is not complete"))?;
        // A key without a value is Git's "true"; there is no newline then.
        let (key, value) = setting.split_once('\n').map_or((setting, None), |(k, v)| (k, Some(v)));
        match scope {
            // The person's own, and what this application asked on the command line.
            "system" | "global" | "command" => continue,
            "local" | "worktree" => {}
            _ => return Err(unknown("a setting of an unknown origin")),
        }
        let harmless = match (key, value) {
            // A boolean switches Git's own monitor on or off. As a filter the same word is a command.
            ("core.fsmonitor", None) => true,
            ("core.fsmonitor", Some(v)) => {
                ["", "true", "false", "yes", "no", "on", "off", "1", "0"].contains(&v.to_ascii_lowercase().as_str())
            }
            (_, Some(v)) => v.is_empty() || GIT_LFS.contains(&v),
            (_, None) => false,
        };
        if !harmless {
            return Err(refuse(format!(
                "this folder's Git configuration names a program ({}) that Git would run while it is searched, so it is not searched here",
                key.chars().filter(|c| !c.is_control()).take(80).collect::<String>()
            )));
        }
    }
    Ok(())
}

/// A policy or a toolchain file is a few lines. What is larger is not read in part and trusted.
const LARGEST: u64 = 1024 * 1024;

/// A file's text, `None` when there is none. Not readable, not text, too large or not a file: an error.
fn whole(file: &Path) -> std::result::Result<Option<String>, ()> {
    match std::fs::symlink_metadata(file) {
        Err(e) if matches!(e.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => return Ok(None),
        Err(_) => return Err(()),
        Ok(_) => {}
    }
    // A link is read where it leads, as rustup would.
    let meta = std::fs::metadata(file).map_err(|_| ())?;
    if !meta.is_file() || meta.len() > LARGEST {
        return Err(());
    }
    let bytes = std::fs::read(file).map_err(|_| ())?;
    if bytes.len() as u64 > LARGEST {
        return Err(());
    }
    String::from_utf8(bytes).map(Some).map_err(|_| ())
}

/// The toolchain files rustup looks for from the folder the policy names, up to the disk's root.
pub fn toolchain_runs_nothing(checkout: &Path) -> Result<()> {
    let unknown = |what: &str| {
        refuse(format!("{what} cannot be read whole, so whether reading this folder's crates would run a program is not known; its imports are not read here"))
    };
    let Some(policy) = whole(&checkout.join("comforge.architecture.json")).map_err(|()| unknown("comforge.architecture.json"))? else {
        return Ok(()); // The engine reads no source without one.
    };
    let policy: serde_json::Value = serde_json::from_str(&policy).map_err(|_| unknown("comforge.architecture.json"))?;
    let rust = &policy["analyzers"]["rust"];
    if rust.is_null() {
        return Ok(()); // cargo is asked for Rust only.
    }
    let workspace = match &rust["workspace"] {
        serde_json::Value::Null => ".",
        serde_json::Value::String(s) => s.as_str(),
        _ => return Err(unknown("the policy's Rust workspace")),
    };
    // Where the path leads and as it is written: a link on the way has two parents.
    let written = checkout.join(workspace);
    let real = written.canonicalize().map_err(|_| unknown("the policy's Rust workspace"))?;
    for above in real.ancestors().chain(written.ancestors()) {
        for name in ["rust-toolchain.toml", "rust-toolchain"] {
            // Not parsed: a key can be written with an escape, and a file of the old form holds a bare name.
            let text = whole(&above.join(name)).map_err(|()| unknown(name))?.unwrap_or_default();
            if text.contains("path") || text.contains('\\') || text.contains('/') {
                return Err(refuse(format!("{name} names a Rust toolchain by its path, which reading this folder's crates would run, so its imports are not read here")));
            }
        }
    }
    Ok(())
}

/// The person's own default toolchain, from rustup's settings. Named in the environment it wins over any
/// file of a repository, so none is looked at. `None` (no rustup, or no default): the check above stands alone.
pub fn own_toolchain(rustup_home: &Path) -> Option<String> {
    let text = whole(&rustup_home.join("settings.toml")).ok()??;
    let line = text.lines().take_while(|l| !l.trim_start().starts_with('[')).find_map(|l| l.strip_prefix("default_toolchain"))?;
    let name = line.trim_start().strip_prefix('=')?.trim().strip_prefix('"')?.strip_suffix('"')?;
    let plain = !name.is_empty()
        && name.len() < 100
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"-._".contains(&b))
        && !name.starts_with('-');
    plain.then(|| name.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(code: i32, out: &str) -> Option<Answer> {
        Some(Answer { code: Some(code), out: out.into(), whole: true })
    }

    #[test]
    fn only_an_answer_that_is_plainly_clean_passes() {
        let ok = |a| git_runs_nothing(a).is_ok();
        assert!(ok(said(1, "")), "nothing is configured");
        assert!(ok(said(0, "global\0filter.lfs.clean\nanything of the person's\0")));
        assert!(ok(said(0, "local\0core.fsmonitor\nfalse\0local\0core.fsmonitor\0")));
        assert!(ok(said(0, "local\0filter.lfs.clean\ngit-lfs clean -- %f\0local\0filter.lfs.process\ngit-lfs filter-process\0")));
        for refused in [
            None,
            said(128, ""),
            said(1, "fatal"),
            said(-1, ""),
            Some(Answer { code: None, out: String::new(), whole: true }),
            Some(Answer { code: Some(0), out: String::new(), whole: false }),
            said(0, "local\0"),
            said(0, "somewhere\0core.fsmonitor\nfalse\0"),
            said(0, "local\0core.fsmonitor\n/x\0"),
            said(0, "worktree\0core.fsmonitor\n/x\0"),
            said(0, "local\0core.fsmonitor\ntrue; /x\0"),
            said(0, "local\0core.fsmonitor\ntrue\n/x\0"),
            // A word that is a boolean for the monitor is a command for a filter.
            said(0, "local\0filter.x.clean\ntrue\0"),
            said(0, "local\0filter.x.process\n1\0"),
            said(0, "local\0filter.x.clean\0"),
            said(0, "local\0filter.lfs.clean\ngit-lfs clean -- %f; /x\0"),
            said(0, "local\0filter.lfs.clean\ngit-lfs x\0"),
            said(0, "local\0core.fsmonitor\nfalse\0local\0filter.y.smudge\n/x\0"),
        ] {
            let shown = format!("{refused:?}");
            assert!(!ok(refused), "{shown}");
        }
    }

    #[test]
    fn a_toolchain_file_that_is_not_plainly_a_name_is_refused_wherever_rustup_would_find_it() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap().join("outer/checkout");
        std::fs::create_dir_all(root.join("rs/crate")).unwrap();
        let policy = |text: &str| std::fs::write(root.join("comforge.architecture.json"), text).unwrap();
        let ok = || toolchain_runs_nothing(&root).is_ok();
        assert!(ok(), "no policy, no source is read");
        policy(r#"{"analyzers":{"rust":{"workspace":"rs/crate"}}}"#);
        assert!(ok());
        let safe = "[toolchain]\nchannel = \"1.99.1\"\ncomponents = [\"clippy\"]\n";
        for at in ["rs/crate/rust-toolchain.toml", "rs/rust-toolchain", "rust-toolchain.toml", "../rust-toolchain"] {
            let file = root.join(at);
            std::fs::write(&file, safe).unwrap();
            assert!(ok(), "{at}: a channel");
            let large = format!("{safe}{}\npath = \"/x\"\n", "#".repeat(LARGEST as usize));
            for bad in ["[toolchain]\npath = \"/x\"\n", "toolchain = { \"p\\u0061th\" = \"x\" }", "/x/toolchain", large.as_str()] {
                std::fs::write(&file, bad).unwrap();
                assert!(!ok(), "{at}: {}", &bad[..bad.len().min(40)]);
            }
            std::fs::write(&file, [0xff, 0xfe, b'p']).unwrap();
            assert!(!ok(), "{at}: not text");
            std::fs::write(&file, safe).unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o000)).unwrap();
            // Root reads everything: then there is nothing to refuse.
            assert!(!ok() || std::fs::read(&file).is_ok(), "{at}: not readable");
            std::fs::remove_file(&file).unwrap();
            std::fs::create_dir(&file).unwrap();
            assert!(!ok(), "{at}: a folder");
            std::fs::remove_dir(&file).unwrap();
            symlink("nowhere", &file).unwrap();
            assert!(!ok(), "{at}: a link that leads nowhere");
            std::fs::remove_file(&file).unwrap();
        }
        // A workspace through a link: rustup looks above where it leads.
        std::fs::create_dir_all(dir.path().join("elsewhere/crate")).unwrap();
        std::fs::write(dir.path().join("elsewhere/rust-toolchain"), "/x").unwrap();
        symlink(dir.path().join("elsewhere/crate"), root.join("linked")).unwrap();
        for bad in [
            r#"{"analyzers":{"rust":{"workspace":"linked"}}}"#,
            r#"{"analyzers":{"rust":{"workspace":"gone"}}}"#,
            r#"{"analyzers":{"rust":{"workspace":["rs"]}}}"#,
            r#"{"analyzers":{"rust":"#,
        ] {
            policy(bad);
            assert!(!ok(), "{bad}");
        }
        policy(r#"{"analyzers":{"typescript":{}}}"#);
        std::fs::write(root.join("rust-toolchain"), "/x").unwrap();
        assert!(ok(), "cargo is not asked for another language");
    }

    #[test]
    fn the_persons_own_toolchain_is_a_plain_name_or_none() {
        let dir = tempfile::tempdir().unwrap();
        let read = |text: &str| {
            std::fs::write(dir.path().join("settings.toml"), text).unwrap();
            own_toolchain(dir.path())
        };
        assert_eq!(
            read("version = \"12\"\ndefault_toolchain = \"stable-aarch64-apple-darwin\"\n\n[overrides]\n").as_deref(),
            Some("stable-aarch64-apple-darwin")
        );
        for none in [
            "",
            "[overrides]\ndefault_toolchain = \"x\"\n",
            "default_toolchain = \"/x\"\n",
            "default_toolchain = \"\"\n",
            "default_toolchain = x\n",
        ] {
            assert_eq!(read(none), None, "{none}");
        }
        assert_eq!(own_toolchain(&dir.path().join("none")), None);
    }
}
