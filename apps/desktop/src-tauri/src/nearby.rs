//! The short way to a change on macOS (issue #211). The system's file events pass through one service
//! for the whole computer: while anything writes many files (a build, an agent at work) they arrive
//! up to seconds late. The kernel itself tells at once, but wants an open descriptor for each
//! directory. So the directories where the next change is likely are held here: the state directory,
//! the ledgers in it, and the records in those that changed last. `changes.rs` hears of every other one
//! from the system's events, and nothing here is needed for a change to be read.
use crate::changes::Change;
use std::fs::File;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

/// Records held at most: a windowed application may open 256 files.
const HELD: usize = 128;
/// How often the records that changed last are looked up again.
const LOOK: Duration = Duration::from_secs(30);
const STOP: usize = 1;

pub struct Nearby(Arc<OwnedFd>);

fn change(kq: &OwnedFd, event: libc::kevent) -> bool {
    // SAFETY: one initialized event in, none out, no wait.
    unsafe { libc::kevent(kq.as_raw_fd(), &event, 1, std::ptr::null_mut(), 0, std::ptr::null()) == 0 }
}
fn event(ident: usize, filter: i16, flags: u16, fflags: u32) -> libc::kevent {
    libc::kevent { ident, filter, flags, fflags, data: 0, udata: std::ptr::null_mut() }
}

/// Opens a directory for its events only, and asks for them.
fn hold(kq: &OwnedFd, directory: &Path) -> Option<File> {
    let flags = libc::O_EVTONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW;
    let held = std::fs::OpenOptions::new().read(true).custom_flags(flags).open(directory).ok()?;
    let what = libc::NOTE_WRITE | libc::NOTE_DELETE | libc::NOTE_RENAME;
    change(kq, event(held.as_raw_fd() as usize, libc::EVFILT_VNODE, libc::EV_ADD | libc::EV_CLEAR, what)).then_some(held)
}

/// The directories in `parent`, each with when it last changed.
fn directories(parent: &Path) -> Vec<(i128, PathBuf)> {
    let entries = std::fs::read_dir(parent).into_iter().flatten().flatten();
    let changed = |m: std::fs::Metadata| i128::from(m.mtime()) * 1_000_000_000 + i128::from(m.mtime_nsec());
    entries.filter_map(|e| e.metadata().ok().filter(|m| m.is_dir()).map(|m| (changed(m), e.path()))).collect()
}

struct Held {
    root: File,
    ledgers: Vec<File>,
    _records: Vec<File>,
}

fn look(kq: &OwnedFd, root: &Path) -> Option<Held> {
    let held = hold(kq, root)?;
    let ledgers = directories(root);
    // The ledgers first: a record made while the records are listed is said, and they are listed again.
    let holding = ledgers.iter().take(8).filter_map(|(_, d)| hold(kq, d)).collect();
    let mut records: Vec<_> = ledgers.iter().take(8).flat_map(|(_, d)| directories(d)).collect();
    records.sort_unstable_by(|a, b| b.cmp(a));
    Some(Held { root: held, ledgers: holding, _records: records.iter().take(HELD).filter_map(|(_, d)| hold(kq, d)).collect() })
}

impl Nearby {
    /// None where the kernel refuses it: the system's events are then all there is.
    /// `tell` says whether anybody still listens.
    pub fn watch(root: &Path, tell: impl Fn(Change) -> bool + Send + 'static) -> Option<Self> {
        // SAFETY: a new descriptor, owned from here on.
        let kq = unsafe { libc::kqueue() };
        if kq < 0 {
            return None;
        }
        // SAFETY: as above; it is valid and nobody else's.
        let kq = Arc::new(unsafe { OwnedFd::from_raw_fd(kq) });
        // SAFETY: a flag on this descriptor: no engine process inherits it.
        unsafe { libc::fcntl(kq.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC) };
        if !change(&kq, event(STOP, libc::EVFILT_USER, libc::EV_ADD | libc::EV_CLEAR, 0)) {
            return None;
        }
        let mut held = look(&kq, root)?;
        let (queue, root) = (kq.clone(), root.to_path_buf());
        std::thread::spawn(move || {
            let beat = root.join("heartbeat.json");
            let written = || std::fs::metadata(&beat).ok().map(|m| (m.ino(), m.mtime(), m.mtime_nsec()));
            let mut last = written();
            loop {
                let mut heard = [event(0, 0, 0, 0); 32];
                let wait = libc::timespec { tv_sec: LOOK.as_secs() as libc::time_t, tv_nsec: 0 };
                // SAFETY: room for 32 events, which outlives the call.
                let n = unsafe { libc::kevent(queue.as_raw_fd(), std::ptr::null(), 0, heard.as_mut_ptr(), 32, &wait) };
                let heard = &heard[..usize::try_from(n).unwrap_or(0)];
                if heard.iter().any(|e| e.filter == libc::EVFILT_USER) {
                    break;
                }
                let is = |e: &libc::kevent, f: &File| e.ident == f.as_raw_fd() as usize;
                let in_root = heard.iter().filter(|e| is(e, &held.root)).count();
                let now = written();
                let only_beat = !heard.is_empty() && in_root == heard.len() && now != last;
                last = now;
                // A record or a ledger was made, or it is time: what changed last is another set now.
                if heard.is_empty() || (in_root > 0 && !only_beat) || heard.iter().any(|e| held.ledgers.iter().any(|l| is(e, l))) {
                    match look(&queue, &root) {
                        Some(next) => held = next,
                        // The directory is gone: whoever asks next is told so (`Changes::follow`).
                        None => break,
                    }
                }
                if !heard.is_empty() && !tell(if only_beat { Change::Heartbeat } else { Change::Record }) {
                    break;
                }
            }
        });
        Some(Self(kq))
    }
}

impl Drop for Nearby {
    fn drop(&mut self) {
        change(&self.0, event(STOP, libc::EVFILT_USER, 0, libc::NOTE_TRIGGER));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver};
    use std::time::Instant;

    fn next(rx: &Receiver<Change>) -> Option<Change> {
        rx.recv_timeout(Duration::from_secs(2)).ok()
    }
    fn quiet(rx: &Receiver<Change>) {
        while rx.recv_timeout(Duration::from_millis(100)).is_ok() {}
    }
    fn open_files() -> usize {
        std::fs::read_dir("/dev/fd").unwrap().count()
    }

    #[test]
    fn a_new_version_a_new_record_and_a_heartbeat_are_told_at_once_and_reading_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = dir.path().join("dispatch");
        std::fs::create_dir_all(ledger.join("one")).unwrap();
        let (tx, rx) = channel();
        let watch = Nearby::watch(dir.path(), move |c| tx.send(c).is_ok()).unwrap();
        let began = Instant::now();
        std::fs::write(ledger.join("one/2.json"), "{}").unwrap();
        assert_eq!(next(&rx), Some(Change::Record));
        assert!(began.elapsed() < Duration::from_millis(500));
        quiet(&rx);
        std::fs::create_dir(ledger.join("two")).unwrap();
        assert_eq!(next(&rx), Some(Change::Record));
        quiet(&rx);
        std::fs::write(ledger.join("two/1.json"), "{}").unwrap();
        assert_eq!(next(&rx), Some(Change::Record), "a record made later is held too");
        quiet(&rx);
        std::fs::write(dir.path().join(".heartbeat.json.tmp"), "{}").unwrap();
        quiet(&rx);
        std::fs::rename(dir.path().join(".heartbeat.json.tmp"), dir.path().join("heartbeat.json")).unwrap();
        assert_eq!(next(&rx), Some(Change::Heartbeat));
        quiet(&rx);
        std::fs::read(ledger.join("one/2.json")).unwrap();
        std::fs::read_dir(&ledger).unwrap().count();
        assert_eq!(rx.recv_timeout(Duration::from_millis(300)).ok(), None);
        drop(watch);
        std::fs::write(ledger.join("one/3.json"), "{}").unwrap();
        assert_ne!(next(&rx), Some(Change::Record), "ended");
    }

    #[test]
    fn it_holds_a_bounded_number_of_files_the_last_changed_and_lets_them_go() {
        let dir = tempfile::tempdir().unwrap();
        let ledger = dir.path().join("dispatch");
        for n in 0..400 {
            std::fs::create_dir_all(ledger.join(format!("{n}"))).unwrap();
        }
        let old = std::time::SystemTime::now() - Duration::from_secs(1000);
        for n in 0..390 {
            File::open(ledger.join(format!("{n}"))).unwrap().set_modified(old).unwrap();
        }
        let (tx, rx) = channel();
        let before = open_files();
        let watch = Nearby::watch(dir.path(), move |c| tx.send(c).is_ok()).unwrap();
        // Other tests open files meanwhile: a margin, far below the four hundred.
        assert!(open_files() < before + HELD + 60);
        std::fs::write(ledger.join("395/1.json"), "{}").unwrap();
        assert_eq!(next(&rx), Some(Change::Record));
        drop(watch);
        let end = Instant::now() + Duration::from_secs(5);
        while rx.recv_timeout(Duration::from_millis(20)) != Err(std::sync::mpsc::RecvTimeoutError::Disconnected) {
            assert!(Instant::now() < end, "its thread ends");
        }
    }
}
