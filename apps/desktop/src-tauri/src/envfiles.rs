//! Development `.env` files in a repository's own folder, read as data. Discovery tells the window
//! file names and variable names, never a value; an import reads the values the person selected,
//! here, after a native confirmation, and moves them into the system credential store.
//!
//! Only fixed names directly in the checkout are looked at (no search through folders, no link
//! followed), each a regular file this user owns, at most 64 KiB of UTF-8. The parser is data
//! only: no expansion, no command substitution, nothing exported to any process. An import is
//! bound to the file exactly as discovered: a file that changed since must be discovered again.
use crate::error::{AppError, Result};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

/// Files whose values may be imported, in the order a value of the same name is preferred
/// (the later wins, as most tools load them): `.env`, then the local and development overrides.
pub const IMPORTABLE: &[&str] = &[".env", ".env.development", ".env.local", ".env.development.local", ".env.test", ".env.test.local"];
/// Templates: their names are shown (what the project expects), their values are never imported.
pub const TEMPLATES: &[&str] = &[".env.example", ".env.sample", ".env.template", ".env.defaults"];
pub const MAX_ENV_BYTES: u64 = 64 * 1024;
/// The engine refuses a shorter value, so it is refused here before it is stored.
pub const MIN_VALUE_CHARS: usize = 8;

/// Names the dispatcher never passes to an agent (its own deny list is the authority, checked
/// again when the configuration is saved): GitHub and Comforge credentials, CI and package
/// registry tokens, SSH, Git and signing material, and process variables.
const RESERVED_PREFIXES: &[&str] = &[
    "GH_",
    "GITHUB_",
    "COMFORGE_",
    "CFDS_",
    "ACTIONS_",
    "RUNNER_",
    "SSH_",
    "GIT_",
    "GPG_",
    "PYPI_",
    "TWINE_",
    "CARGO_REGISTRY",
    "DOCKER_",
    "GITLAB_",
    "COSIGN_",
    "SIGSTORE_",
    "NPM_",
    "NODE_",
    "LD_",
    "DYLD_",
    "LC_",
    "XDG_",
    "PIP_",
    "UV_",
    "BUN_",
];
const RESERVED_NAMES: &[&str] =
    &["PATH", "HOME", "USER", "SHELL", "TMPDIR", "LANG", "TERM", "PWD", "LOGNAME", "NODE_AUTH_TOKEN", "NPM_TOKEN"];
/// Names that would change an agent client's own sign-in (refused for that client by the engine).
const CLIENT_LOGIN_PREFIXES: &[&str] = &["ANTHROPIC_", "CLAUDE_", "OPENAI_", "CODEX_"];

/// What discovery says about one variable: never its value.
#[derive(Debug, Clone, PartialEq)]
pub enum Status {
    /// Can be imported.
    Ok,
    /// Set to nothing (`NAME=`): nothing to import.
    Empty,
    /// Shorter than the engine accepts.
    TooShort,
    /// The line is not `NAME=value` as a data parser reads it.
    Malformed(&'static str),
    /// A name the dispatcher never passes (a control-plane or process variable).
    Reserved,
    /// A name that would change an agent client's own sign-in.
    ClientLogin,
    /// Not a secret name (capital letters, digits, underscores).
    InvalidName,
}

impl Status {
    pub fn code(&self) -> &'static str {
        match self {
            Status::Ok => "ok",
            Status::Empty => "empty",
            Status::TooShort => "too-short",
            Status::Malformed(_) => "malformed",
            Status::Reserved => "reserved",
            Status::ClientLogin => "client-login",
            Status::InvalidName => "invalid-name",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Entry {
    pub name: String,
    pub line: usize,
    pub status: Status,
    value: String,
}

fn name_status(name: &str) -> Option<Status> {
    let valid = !name.is_empty()
        && name.len() <= 64
        && name.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
        && !name.as_bytes()[0].is_ascii_digit();
    if !valid {
        return Some(Status::InvalidName);
    }
    let upper = name.to_ascii_uppercase();
    if RESERVED_NAMES.contains(&upper.as_str())
        || RESERVED_PREFIXES.iter().any(|p| upper.starts_with(p))
        || upper.contains("SIGNING_KEY")
        || upper.contains("WEBHOOK_SECRET")
    {
        return Some(Status::Reserved);
    }
    if CLIENT_LOGIN_PREFIXES.iter().any(|p| upper.starts_with(p)) {
        return Some(Status::ClientLogin);
    }
    None
}

/// One value, as data. Unquoted: up to an unquoted ` #`, trimmed. Single quotes: literal.
/// Double quotes: `\n`, `\"` and `\\` only. `$NAME` stays literal text in every form.
fn parse_value(text: &str) -> std::result::Result<String, &'static str> {
    let text = text.trim();
    if let Some(rest) = text.strip_prefix('\'') {
        let end = rest.find('\'').ok_or("an unclosed single quote")?;
        let after = rest[end + 1..].trim();
        if !after.is_empty() && !after.starts_with("#") {
            return Err("text after a closing quote");
        }
        return Ok(rest[..end].to_owned());
    }
    if let Some(rest) = text.strip_prefix('"') {
        let mut out = String::new();
        let mut chars = rest.chars();
        loop {
            match chars.next() {
                None => return Err("an unclosed double quote (values on several lines are not read)"),
                Some('"') => break,
                Some('\\') => match chars.next() {
                    Some('n') => out.push('\n'),
                    Some('"') => out.push('"'),
                    Some('\\') => out.push('\\'),
                    Some(other) => {
                        out.push('\\');
                        out.push(other);
                    }
                    None => return Err("an unclosed double quote (values on several lines are not read)"),
                },
                Some(c) => out.push(c),
            }
        }
        let after: String = chars.collect();
        let after = after.trim();
        if !after.is_empty() && !after.starts_with("#") {
            return Err("text after a closing quote");
        }
        return Ok(out);
    }
    let value = match text.find(" #") {
        Some(i) => &text[..i],
        None => text,
    };
    Ok(value.trim_end().to_owned())
}

/// Reads `NAME=value` lines as data. Blank lines and `#` comments are skipped; `export NAME=` is
/// read as `NAME=`. A name listed twice keeps its last value, as dotenv loaders do.
pub fn parse(text: &str) -> Vec<Entry> {
    let mut out: Vec<Entry> = Vec::new();
    for (i, line) in text.lines().enumerate() {
        let line_no = i + 1;
        let t = line.trim();
        if t.is_empty() || t.starts_with("#") {
            continue;
        }
        let t = t.strip_prefix("export ").map(str::trim_start).unwrap_or(t);
        let Some(eq) = t.find('=') else {
            out.push(Entry { name: String::new(), line: line_no, status: Status::Malformed("a line without NAME="), value: String::new() });
            continue;
        };
        let name = t[..eq].trim().to_owned();
        let shape_ok = !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_');
        if !shape_ok {
            out.push(Entry {
                name: String::new(),
                line: line_no,
                status: Status::Malformed("a name that is not letters, digits and _"),
                value: String::new(),
            });
            continue;
        }
        let (status, value) = match parse_value(&t[eq + 1..]) {
            Err(why) => (Status::Malformed(why), String::new()),
            Ok(value) => {
                let status = name_status(&name).unwrap_or(if value.is_empty() {
                    Status::Empty
                } else if value.chars().count() < MIN_VALUE_CHARS {
                    Status::TooShort
                } else {
                    Status::Ok
                });
                (status, value)
            }
        };
        out.retain(|e| e.name != name);
        out.push(Entry { name, line: line_no, status, value });
    }
    out
}

/// What a file is, decided here from its fixed name: never from anything the window says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// Its selected values may be imported.
    Importable,
    /// Its names are shown; its values are never imported.
    Template,
}

pub fn kind_of(file: &str) -> Option<Kind> {
    if IMPORTABLE.contains(&file) {
        Some(Kind::Importable)
    } else if TEMPLATES.contains(&file) {
        Some(Kind::Template)
    } else {
        None
    }
}

/// A file exactly as it was read: an import refuses one that is no longer the same, in a
/// repository folder that is no longer the same.
#[derive(Debug, Clone)]
pub struct Snapshot {
    pub root: PathBuf,
    pub path: PathBuf,
    pub file: String,
    pub kind: Kind,
    root_id: (u64, u64),
    dev: u64,
    ino: u64,
    len: u64,
    mtime: (i64, i64),
    sha256: [u8; 32],
}

fn refuse(file: &str, why: impl Into<String>) -> AppError {
    AppError::new("env-file-invalid", format!("{file}: {}", why.into()))
}

const OPEN_FLAGS: libc::c_int = libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC | libc::O_NOCTTY;

/// The repository folder itself, opened once: every file is then opened relative to this
/// descriptor, so a folder swapped in under the same path is never the one read from.
fn open_root(root: &Path) -> Result<(std::fs::File, (u64, u64))> {
    use std::os::unix::fs::OpenOptionsExt;
    let bad = || AppError::new("env-root-invalid", "the repository folder cannot be read as it was configured; check its checkout");
    let dir = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(root)
        .map_err(|_| bad())?;
    let meta = dir.metadata().map_err(|_| bad())?;
    if !meta.is_dir() || meta.uid() != unsafe { libc::geteuid() } {
        return Err(bad());
    }
    Ok((dir, (meta.dev(), meta.ino())))
}

/// Opens `file` in the folder behind `dir` without following a link and without waiting on a
/// pipe or a device. `Ok(None)`: there is no such file.
fn open_in(dir: &std::fs::File, file: &str) -> Result<Option<std::fs::File>> {
    use std::os::fd::{AsRawFd, FromRawFd};
    let name = std::ffi::CString::new(file).map_err(|_| refuse(file, "is not a file name"))?;
    let fd = unsafe { libc::openat(dir.as_raw_fd(), name.as_ptr(), OPEN_FLAGS) };
    if fd < 0 {
        return match std::io::Error::last_os_error().raw_os_error() {
            Some(libc::ENOENT) => Ok(None),
            Some(libc::ELOOP) => Err(refuse(file, "is a link; it is not followed")),
            _ => Err(refuse(file, "cannot be read")),
        };
    }
    Ok(Some(unsafe { std::fs::File::from_raw_fd(fd) }))
}

/// Reads one candidate in `root`: opened relative to the folder's own descriptor, no link
/// followed, never blocking; the opened descriptor itself must be a regular file this user owns,
/// within the size bound, unchanged while it is read, and valid UTF-8. `Ok(None)`: no such file.
pub fn read(root: &Path, file: &str) -> Result<Option<(Snapshot, String)>> {
    use std::io::Read;
    let kind = match kind_of(file) {
        Some(k) if !file.contains('/') => k,
        _ => return Err(refuse(file, "only the standard development files in the repository's own folder are read")),
    };
    let (dir, root_id) = open_root(root)?;
    let Some(mut f) = open_in(&dir, file)? else { return Ok(None) };
    // Checked on the descriptor that is read, never on the path: what was checked is what is read.
    let meta = f.metadata().map_err(|_| refuse(file, "cannot be read"))?;
    if !meta.is_file() {
        return Err(refuse(file, "is not a regular file"));
    }
    if meta.uid() != unsafe { libc::geteuid() } {
        return Err(refuse(file, "belongs to another user"));
    }
    if meta.len() > MAX_ENV_BYTES {
        return Err(refuse(file, format!("is larger than {} KiB", MAX_ENV_BYTES / 1024)));
    }
    let mut bytes = Vec::new();
    f.by_ref().take(MAX_ENV_BYTES + 1).read_to_end(&mut bytes).map_err(|_| refuse(file, "cannot be read"))?;
    let after = f.metadata().map_err(|_| refuse(file, "cannot be read"))?;
    let same = |m: &std::fs::Metadata| (m.dev(), m.ino(), m.len(), m.mtime(), m.mtime_nsec());
    if bytes.len() as u64 != meta.len() || same(&after) != same(&meta) {
        return Err(refuse(file, "changed while it was read; try again"));
    }
    let text = String::from_utf8(bytes.clone()).map_err(|_| refuse(file, "is not UTF-8 text"))?;
    let snapshot = Snapshot {
        root: root.to_path_buf(),
        path: root.join(file),
        file: file.to_owned(),
        kind,
        root_id,
        dev: meta.dev(),
        ino: meta.ino(),
        len: meta.len(),
        mtime: (meta.mtime(), meta.mtime_nsec()),
        sha256: Sha256::digest(&bytes).into(),
    };
    Ok(Some((snapshot, text)))
}

/// The same file in the same repository folder, unchanged since `snapshot`, and its entries.
pub fn reread(snapshot: &Snapshot) -> Result<Vec<Entry>> {
    let changed = || {
        AppError::new("env-changed", format!("{} changed since it was discovered; discover it again and review the names", snapshot.file))
    };
    let (now, text) = read(&snapshot.root, &snapshot.file)?.ok_or_else(changed)?;
    if (now.root_id, now.dev, now.ino, now.len, now.mtime, now.sha256)
        != (snapshot.root_id, snapshot.dev, snapshot.ino, snapshot.len, snapshot.mtime, snapshot.sha256)
    {
        return Err(changed());
    }
    Ok(parse(&text))
}

/// The window's view of one file: names, lines and statuses. Never a value, never a digest of one.
pub fn describe(handle: &str, snapshot: &Snapshot, entries: &[Entry]) -> Value {
    let modified = snapshot.mtime.0;
    let template = snapshot.kind == Kind::Template;
    json!({
        "handle": handle,
        "file": snapshot.file,
        "template": template,
        "modified": modified,
        "bytes": snapshot.len,
        "entries": entries.iter().map(|e| {
            let mut v = json!({ "name": e.name, "line": e.line, "status": e.status.code() });
            if let Status::Malformed(why) = e.status { v["reason"] = json!(why); }
            v
        }).collect::<Vec<_>>(),
    })
}

/// The values of the selected names, for the credential store only. Each must be importable now.
pub fn values(entries: &[Entry], names: &[String]) -> Result<HashMap<String, String>> {
    let mut out = HashMap::new();
    for name in names {
        let entry = entries
            .iter()
            .find(|e| &e.name == name)
            .ok_or_else(|| AppError::new("env-name-missing", format!("{name} is no longer in the file; discover it again")))?;
        if entry.status != Status::Ok {
            return Err(AppError::new("env-name-ineligible", format!("{name} cannot be imported ({})", entry.status.code())));
        }
        out.insert(name.clone(), entry.value.clone());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn data_only_parsing() {
        let e = parse(
            "# comment\n\nexport OPENROUTER_API_KEY=dummy-value-123 # trailing\nQUOTED='$HOME stays $HOME'\nDOUBLE=\"a\\nb \\\"c\\\" $(rm -rf /)\"\nEMPTY=\nSHORT=abc\nGITHUB_TOKEN=ghp_dummy_value_123\nANTHROPIC_API_KEY=dummy-anthropic-1\nbad line\nlower_name=valid-but-lower\nOPEN='unclosed\n",
        );
        let get = |n: &str| e.iter().find(|x| x.name == n).cloned();
        assert_eq!(get("OPENROUTER_API_KEY").unwrap().value, "dummy-value-123");
        assert_eq!(get("OPENROUTER_API_KEY").unwrap().status, Status::Ok);
        assert_eq!(get("QUOTED").unwrap().value, "$HOME stays $HOME");
        assert_eq!(get("DOUBLE").unwrap().value, "a\nb \"c\" $(rm -rf /)");
        assert_eq!(get("EMPTY").unwrap().status, Status::Empty);
        assert_eq!(get("SHORT").unwrap().status, Status::TooShort);
        assert_eq!(get("GITHUB_TOKEN").unwrap().status, Status::Reserved);
        assert_eq!(get("ANTHROPIC_API_KEY").unwrap().status, Status::ClientLogin);
        assert_eq!(get("lower_name").unwrap().status, Status::InvalidName);
        assert!(matches!(get("OPEN").unwrap().status, Status::Malformed(_)));
        assert!(e.iter().any(|x| x.name.is_empty() && matches!(x.status, Status::Malformed(_))));
    }

    #[test]
    fn a_repeated_name_keeps_its_last_value() {
        let e = parse("KEY_ONE=first-value-1\nKEY_ONE=second-value-2\n");
        assert_eq!(e.len(), 1);
        assert_eq!(e[0].value, "second-value-2");
        assert_eq!(e[0].line, 2);
    }

    #[test]
    fn the_description_never_holds_a_value() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join(".env"), "API_KEY=sentinel-secret-value-42\n").unwrap();
        let (snap, text) = read(dir.path(), ".env").unwrap().unwrap();
        let shown = describe("env-1", &snap, &parse(&text)).to_string();
        assert!(!shown.contains("sentinel-secret-value-42"));
        assert!(shown.contains("API_KEY"));
    }

    #[test]
    fn links_other_names_large_and_changed_files_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let outside = dir.path().join("outside.txt");
        std::fs::write(&outside, "API_KEY=sentinel-secret-value-42\n").unwrap();
        std::os::unix::fs::symlink(&outside, dir.path().join(".env")).unwrap();
        assert_eq!(read(dir.path(), ".env").unwrap_err().code, "env-file-invalid");
        assert_eq!(read(dir.path(), "../outside.txt").unwrap_err().code, "env-file-invalid");
        assert_eq!(read(dir.path(), "secrets.txt").unwrap_err().code, "env-file-invalid");
        assert!(read(dir.path(), ".env.local").unwrap().is_none());
        std::fs::write(dir.path().join(".env.local"), vec![b'A'; (MAX_ENV_BYTES + 1) as usize]).unwrap();
        assert_eq!(read(dir.path(), ".env.local").unwrap_err().code, "env-file-invalid");
        std::fs::write(dir.path().join(".env.test"), [0xff, 0xfe, b'\n']).unwrap();
        assert_eq!(read(dir.path(), ".env.test").unwrap_err().code, "env-file-invalid");
        std::fs::write(dir.path().join(".env.development"), "API_KEY=first-value-111\n").unwrap();
        let (snap, _) = read(dir.path(), ".env.development").unwrap().unwrap();
        std::fs::write(dir.path().join(".env.development"), "API_KEY=other-value-222\n").unwrap();
        assert_eq!(reread(&snap).unwrap_err().code, "env-changed");
    }

    #[test]
    fn a_same_size_file_swapped_in_is_not_the_file_discovered() {
        let dir = tempfile::tempdir().unwrap();
        let env = dir.path().join(".env");
        std::fs::write(&env, "API_KEY=sentinel-value-aaaa\n").unwrap();
        let (snap, _) = read(dir.path(), ".env").unwrap().unwrap();
        // Same length, same content even: another inode is another file.
        let staged = dir.path().join("staged");
        std::fs::write(&staged, "API_KEY=sentinel-value-aaaa\n").unwrap();
        std::fs::rename(&staged, &env).unwrap();
        assert_eq!(reread(&snap).unwrap_err().code, "env-changed");
        // Same inode, same size, other bytes: the digest refuses it.
        let (snap, _) = read(dir.path(), ".env").unwrap().unwrap();
        std::fs::write(&env, "API_KEY=sentinel-value-bbbb\n").unwrap();
        assert_eq!(reread(&snap).unwrap_err().code, "env-changed");
    }

    #[test]
    fn a_pipe_a_folder_or_a_link_in_its_place_is_refused_without_waiting() {
        let dir = tempfile::tempdir().unwrap();
        let fifo = std::ffi::CString::new(dir.path().join(".env.local").to_str().unwrap()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        // Opening a pipe with no writer would block forever without O_NONBLOCK.
        let started = std::time::Instant::now();
        assert_eq!(read(dir.path(), ".env.local").unwrap_err().code, "env-file-invalid");
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
        std::fs::create_dir(dir.path().join(".env.test")).unwrap();
        assert_eq!(read(dir.path(), ".env.test").unwrap_err().code, "env-file-invalid");
        // A file discovered, then replaced by a link to another file: refused at the import.
        std::fs::write(dir.path().join(".env"), "API_KEY=sentinel-value-cccc\n").unwrap();
        let (snap, _) = read(dir.path(), ".env").unwrap().unwrap();
        std::fs::write(dir.path().join("outside"), "API_KEY=sentinel-value-cccc\n").unwrap();
        std::fs::remove_file(dir.path().join(".env")).unwrap();
        std::os::unix::fs::symlink(dir.path().join("outside"), dir.path().join(".env")).unwrap();
        assert_eq!(reread(&snap).unwrap_err().code, "env-file-invalid");
    }

    #[test]
    fn a_repository_folder_replaced_under_the_same_path_is_another_folder() {
        let parent = tempfile::tempdir().unwrap();
        let root = parent.path().join("repo");
        std::fs::create_dir(&root).unwrap();
        std::fs::write(root.join(".env"), "API_KEY=sentinel-value-dddd\n").unwrap();
        let (snap, _) = read(&root, ".env").unwrap().unwrap();
        std::fs::rename(&root, parent.path().join("moved")).unwrap();
        std::fs::create_dir(&root).unwrap();
        std::fs::copy(parent.path().join("moved/.env"), root.join(".env")).unwrap();
        assert_eq!(reread(&snap).unwrap_err().code, "env-changed");
        // The folder itself replaced by a link: not opened.
        std::fs::remove_dir_all(&root).unwrap();
        std::os::unix::fs::symlink(parent.path().join("moved"), &root).unwrap();
        assert_eq!(read(&root, ".env").unwrap_err().code, "env-root-invalid");
    }

    #[test]
    fn a_template_is_a_template_by_its_name_alone() {
        let dir = tempfile::tempdir().unwrap();
        for file in TEMPLATES {
            std::fs::write(dir.path().join(file), "API_KEY=sentinel-value-eeee\n").unwrap();
            assert_eq!(read(dir.path(), file).unwrap().unwrap().0.kind, Kind::Template);
        }
        std::fs::write(dir.path().join(".env"), "API_KEY=sentinel-value-eeee\n").unwrap();
        assert_eq!(read(dir.path(), ".env").unwrap().unwrap().0.kind, Kind::Importable);
    }

    #[test]
    fn only_importable_selected_names_have_values() {
        let e = parse("API_KEY=sentinel-secret-value-42\nGITHUB_TOKEN=ghp_dummy_value_123\nEMPTY=\n");
        assert_eq!(values(&e, &["API_KEY".into()]).unwrap()["API_KEY"], "sentinel-secret-value-42");
        assert_eq!(values(&e, &["GITHUB_TOKEN".into()]).unwrap_err().code, "env-name-ineligible");
        assert_eq!(values(&e, &["EMPTY".into()]).unwrap_err().code, "env-name-ineligible");
        assert_eq!(values(&e, &["MISSING".into()]).unwrap_err().code, "env-name-missing");
    }
}
