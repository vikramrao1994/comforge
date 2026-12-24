//! Says that the dispatcher's record changed, so the window reads it then and not on a clock (issue
//! #211). It watches the one state directory the engine's configuration names, for any writer: this
//! application's engines, its runtime child, or a dispatcher started in a terminal.
//!
//! What it says is only "something changed". No file is opened and no name, content or state is
//! passed on: the window then reads the record through the engine, with its cursor, as it always
//! did. A signal that is lost or late therefore loses nothing, and the window also reads at a long
//! interval whatever is said here. Where the directory cannot be watched, `follow` answers false and
//! the window keeps its short interval.
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Everything written within this time is one signal: a burst is at most fifty a second.
const GATHER: Duration = Duration::from_millis(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Change {
    /// Only the dispatcher's sign of life was written.
    Heartbeat,
    /// A job, a marker, the queue or the runtime's own process.
    Record,
    /// The watch ended or missed something: read, and ask again whether it still watches.
    Lost,
}

impl Change {
    pub fn name(self) -> &'static str {
        match self {
            Change::Heartbeat => "heartbeat",
            Change::Record => "record",
            Change::Lost => "lost",
        }
    }
}

type Listener = Box<dyn Fn(Change) + Send>;

struct Watched {
    path: PathBuf,
    /// The directory itself, not its name: one made anew under the same name is watched anew.
    inode: (u64, u64),
    _watcher: RecommendedWatcher,
    #[cfg(target_os = "macos")]
    _nearby: Option<crate::nearby::Nearby>,
}

pub struct Changes {
    listener: Arc<Mutex<Option<Listener>>>,
    signals: Mutex<Sender<Change>>,
    watched: Mutex<Option<Watched>>,
    broken: Arc<AtomicBool>,
    /// The directory that could not be watched, and when.
    refused: Mutex<Option<((u64, u64), Instant)>>,
}

/// After a directory could not be watched (the system's limit, say), how long until it is tried again:
/// trying walks the whole directory and takes every watch that is left from other programs.
const AGAIN: Duration = Duration::from_secs(300);

/// What the watcher reported, and whether it must be made anew: after an error, and after it missed
/// something, for on Linux a directory made meanwhile would never be watched.
fn heard(event: notify::Result<Event>, broken: &AtomicBool) -> Option<Change> {
    let change = event.map_or(Some(Change::Lost), |e| meaning(&e));
    if change == Some(Change::Lost) {
        broken.store(true, Ordering::SeqCst);
    }
    change
}

/// What one file-system event means here. Reading is not a change: the engine's own reads must not
/// make the window read again.
fn meaning(event: &Event) -> Option<Change> {
    if event.need_rescan() {
        return Some(Change::Lost);
    }
    if matches!(event.kind, EventKind::Access(_)) {
        return None;
    }
    let heartbeat = |p: &PathBuf| p.file_name().is_some_and(|n| n.to_string_lossy().contains("heartbeat.json"));
    Some(if !event.paths.is_empty() && event.paths.iter().all(heartbeat) { Change::Heartbeat } else { Change::Record })
}

fn gather(signals: Receiver<Change>, listener: Arc<Mutex<Option<Listener>>>) {
    while let Ok(first) = signals.recv() {
        std::thread::sleep(GATHER);
        let most = signals.try_iter().fold(first, Change::max);
        if let Some(tell) = listener.lock().unwrap().as_ref() {
            tell(most);
        }
    }
}

impl Default for Changes {
    fn default() -> Self {
        let (tx, rx) = channel();
        let listener: Arc<Mutex<Option<Listener>>> = Arc::default();
        let to = listener.clone();
        std::thread::spawn(move || gather(rx, to));
        Self { listener, signals: Mutex::new(tx), watched: Mutex::default(), broken: Arc::default(), refused: Mutex::default() }
    }
}

impl Changes {
    /// The one listener: the page that is loaded now. An earlier page's is dropped.
    pub fn listen(&self, listener: impl Fn(Change) + Send + 'static) {
        *self.listener.lock().unwrap() = Some(Box::new(listener));
    }

    /// Something this process knows changed without a file (the runtime child started or ended).
    pub fn say(&self, change: Change) {
        let _ = self.signals.lock().unwrap().send(change);
    }

    /// Watches this directory from now on, and says whether it does. Called with every refresh: it
    /// costs one look at the directory while nothing changed.
    pub fn follow(&self, directory: Option<&Path>) -> bool {
        let mut watched = self.watched.lock().unwrap();
        let now = directory.and_then(|d| std::fs::metadata(d).ok().filter(|m| m.is_dir()).map(|m| (d.to_path_buf(), (m.dev(), m.ino()))));
        let Some((path, inode)) = now else {
            *watched = None;
            return false;
        };
        let broken = self.broken.swap(false, Ordering::SeqCst);
        if !broken && watched.as_ref().is_some_and(|w| w.path == path && w.inode == inode) {
            return true;
        }
        *watched = None;
        let mut refused = self.refused.lock().unwrap();
        if refused.is_some_and(|(which, at)| which == inode && at.elapsed() < AGAIN) {
            return false;
        }
        *refused = Some((inode, Instant::now()));
        let signals = self.signals.lock().unwrap().clone();
        #[cfg(target_os = "macos")]
        let nearby = crate::nearby::Nearby::watch(&path, signals.clone());
        let failed = self.broken.clone();
        let made = notify::recommended_watcher(move |event: notify::Result<Event>| {
            if let Some(change) = heard(event, &failed) {
                let _ = signals.send(change);
            }
        });
        let Ok(mut watcher) = made else { return false };
        if watcher.watch(&path, RecursiveMode::Recursive).is_err() {
            return false;
        }
        *refused = None;
        *watched = Some(Watched {
            path,
            inode,
            _watcher: watcher,
            #[cfg(target_os = "macos")]
            _nearby: nearby,
        });
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rig() -> (Changes, Receiver<Change>, tempfile::TempDir) {
        let changes = Changes::default();
        let (tx, rx) = channel();
        changes.listen(move |c| {
            let _ = tx.send(c);
        });
        (changes, rx, tempfile::tempdir().unwrap())
    }
    fn next(rx: &Receiver<Change>) -> Option<Change> {
        rx.recv_timeout(Duration::from_secs(5)).ok()
    }
    /// The system may still report what was written just before the watch began.
    fn settle(rx: &Receiver<Change>) {
        while rx.recv_timeout(Duration::from_millis(400)).is_ok() {}
    }

    #[test]
    fn a_version_written_by_anyone_is_said_and_reading_it_is_not() {
        let (changes, rx, dir) = rig();
        let job = dir.path().join("dispatch/job");
        std::fs::create_dir_all(&job).unwrap();
        assert!(changes.follow(Some(dir.path())));
        settle(&rx);
        std::fs::write(job.join("1.json"), "{}").unwrap();
        assert_eq!(next(&rx), Some(Change::Record));
        settle(&rx);
        // macOS tells of the write a second time, up to seconds later. That ends; were reading a change,
        // every round here would be told of.
        let quiet = (0..10).any(|_| {
            for _ in 0..5 {
                std::fs::read(job.join("1.json")).unwrap();
                std::fs::read_dir(&job).unwrap().count();
                assert!(changes.follow(Some(dir.path())), "asking again keeps the watch");
            }
            rx.recv_timeout(Duration::from_millis(600)).is_err()
        });
        assert!(quiet, "reading is not a change");
        // A job made later is inside the watch as well.
        std::fs::create_dir_all(dir.path().join("dispatch/later")).unwrap();
        settle(&rx);
        std::fs::write(dir.path().join("dispatch/later/1.json"), "{}").unwrap();
        assert_eq!(next(&rx), Some(Change::Record));
    }

    #[test]
    fn a_heartbeat_alone_is_told_apart_and_a_record_beside_it_wins() {
        let (changes, rx, dir) = rig();
        assert!(changes.follow(Some(dir.path())));
        settle(&rx);
        std::fs::write(dir.path().join("heartbeat.json"), "{}").unwrap();
        assert_eq!(next(&rx), Some(Change::Heartbeat));
        settle(&rx);
        changes.say(Change::Heartbeat);
        changes.say(Change::Record);
        changes.say(Change::Heartbeat);
        assert_eq!(next(&rx), Some(Change::Record));
    }

    #[test]
    fn a_burst_is_a_bounded_number_of_signals_and_the_last_write_is_always_followed_by_one() {
        let (changes, rx, dir) = rig();
        assert!(changes.follow(Some(dir.path())));
        settle(&rx);
        let began = Instant::now();
        for n in 0..2000 {
            changes.say(Change::Record);
            if n % 100 == 0 {
                std::thread::sleep(Duration::from_millis(1));
            }
        }
        let took = began.elapsed();
        assert_eq!(next(&rx), Some(Change::Record));
        let more = std::iter::from_fn(|| rx.recv_timeout(Duration::from_millis(300)).ok()).count();
        assert!(more as u128 <= took.as_millis() / 20 + 2, "{more} signals in {took:?}");
    }

    #[test]
    fn a_watch_that_missed_something_or_failed_is_made_anew_and_one_refused_is_not_tried_at_once() {
        let (changes, rx, dir) = rig();
        assert!(changes.follow(Some(dir.path())));
        settle(&rx);
        let missed = Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan);
        for event in [Ok(missed), Err(notify::Error::generic("gone"))] {
            assert_eq!(heard(event, &changes.broken), Some(Change::Lost));
            assert!(changes.broken.load(Ordering::SeqCst));
            assert!(changes.follow(Some(dir.path())));
            assert!(!changes.broken.load(Ordering::SeqCst), "made anew");
        }
        settle(&rx);
        std::fs::write(dir.path().join("x"), "").unwrap();
        assert_eq!(next(&rx), Some(Change::Record));
        let m = std::fs::metadata(dir.path()).unwrap();
        *changes.refused.lock().unwrap() = Some(((m.dev(), m.ino()), Instant::now()));
        changes.broken.store(true, Ordering::SeqCst);
        assert!(!changes.follow(Some(dir.path())));
        assert!(!changes.follow(Some(dir.path())));
    }

    #[test]
    fn a_missing_directory_is_not_watched_and_one_made_anew_is() {
        let (changes, rx, dir) = rig();
        let state = dir.path().join("state");
        assert!(!changes.follow(None));
        assert!(!changes.follow(Some(&state)));
        std::fs::create_dir(&state).unwrap();
        assert!(changes.follow(Some(&state)));
        std::fs::remove_dir_all(&state).unwrap();
        assert!(!changes.follow(Some(&state)));
        std::fs::create_dir(&state).unwrap();
        assert!(changes.follow(Some(&state)));
        settle(&rx);
        std::fs::write(state.join("x"), "").unwrap();
        assert_eq!(next(&rx), Some(Change::Record));
    }
}
