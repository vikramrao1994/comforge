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
use std::sync::{Arc, Condvar, Mutex};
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

/// The one thing that waits to be said: the most that happened since the last signal. Whatever
/// is written, and however slowly the window listens, this is all that is held (issue #223: it was a
/// queue, which a listener slower than the writes let grow without end).
#[derive(Default)]
pub struct Waiting {
    most: Mutex<(Option<Change>, bool)>,
    heard: Condvar,
}

impl Waiting {
    pub fn say(&self, change: Change) {
        let mut most = self.most.lock().unwrap();
        most.0 = most.0.max(Some(change));
        self.heard.notify_one();
    }
    fn end(&self) {
        self.most.lock().unwrap().1 = true;
        self.heard.notify_one();
    }
    /// Waits for a change, then as long as a burst is gathered, and takes the most of it. What is said
    /// afterwards is the next one, so the last write is always followed by a signal.
    fn next(&self) -> Option<Change> {
        let most = self.heard.wait_while(self.most.lock().unwrap(), |(change, ended)| change.is_none() && !*ended).unwrap();
        if most.1 {
            return None;
        }
        drop(most);
        std::thread::sleep(GATHER);
        self.most.lock().unwrap().0.take()
    }
}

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
    waiting: Arc<Waiting>,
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

fn gather(waiting: &Waiting, listener: &Mutex<Option<Listener>>) {
    while let Some(most) = waiting.next() {
        if let Some(tell) = listener.lock().unwrap().as_ref() {
            tell(most);
        }
    }
}

impl Default for Changes {
    fn default() -> Self {
        let waiting: Arc<Waiting> = Arc::default();
        let listener: Arc<Mutex<Option<Listener>>> = Arc::default();
        let (from, to) = (waiting.clone(), listener.clone());
        std::thread::spawn(move || gather(&from, &to));
        Self { listener, waiting, watched: Mutex::default(), broken: Arc::default(), refused: Mutex::default() }
    }
}

impl Drop for Changes {
    fn drop(&mut self) {
        self.waiting.end();
    }
}

impl Changes {
    /// The one listener: the page that is loaded now. An earlier page's is dropped.
    pub fn listen(&self, listener: impl Fn(Change) + Send + 'static) {
        *self.listener.lock().unwrap() = Some(Box::new(listener));
    }

    /// Something this process knows changed without a file (the runtime child started or ended).
    pub fn say(&self, change: Change) {
        self.waiting.say(change);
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
        #[cfg(target_os = "macos")]
        let nearby = {
            let waiting = self.waiting.clone();
            crate::nearby::Nearby::watch(&path, move |change| {
                waiting.say(change);
                true
            })
        };
        let waiting = self.waiting.clone();
        let failed = self.broken.clone();
        let made = notify::recommended_watcher(move |event: notify::Result<Event>| {
            if let Some(change) = heard(event, &failed) {
                waiting.say(change);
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
    use std::sync::mpsc::{channel, Receiver};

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
    fn a_listener_slower_than_the_writes_holds_one_change_and_hears_the_last() {
        let changes = Changes::default();
        let (tx, rx) = channel();
        changes.listen(move |c| {
            std::thread::sleep(Duration::from_millis(150));
            let _ = tx.send(c);
        });
        // A minute of the fastest writer in a moment: a queue would hold them all.
        for n in 0..200_000 {
            changes.say(if n % 1000 == 7 { Change::Record } else { Change::Heartbeat });
        }
        std::thread::sleep(Duration::from_millis(400));
        changes.say(Change::Lost);
        let mut said = Vec::new();
        while let Ok(c) = rx.recv_timeout(Duration::from_millis(600)) {
            said.push(c);
        }
        assert!(said.len() <= 8, "{} signals", said.len());
        assert!(said.contains(&Change::Record));
        assert_eq!(said.last(), Some(&Change::Lost));
    }

    #[test]
    fn its_thread_ends_with_it() {
        let changes = Changes::default();
        let (tx, rx) = channel();
        changes.listen(move |c| {
            let _ = tx.send(c);
        });
        drop(changes);
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)), Err(std::sync::mpsc::RecvTimeoutError::Disconnected));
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
