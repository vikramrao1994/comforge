//! Waiting for the updater plugin's futures from synchronous code, safely from any thread.
//!
//! The window's commands are `#[tauri::command(async)]`: their bodies run inside a task on Tauri's
//! tokio runtime. `tauri::async_runtime::block_on` called there panics ("Cannot start a runtime
//! from within a runtime"), and the release profile turns a panic into an abort: in 0.1.3 the
//! window's "Check for updates" ended the application this way. `settle` never blocks on the
//! runtime from the calling thread: the future runs to completion on a short-lived thread of its
//! own, which is outside every runtime, and the caller waits for that thread.
use std::future::Future;
use std::sync::mpsc::{channel, Sender};

/// Runs `work` to completion and returns its output, from any thread: a plain one, a command's
/// task on the runtime, or the main thread. A panic inside `work` is the caller's panic.
pub fn settle<T: Send>(work: impl Future<Output = T> + Send) -> T {
    std::thread::scope(|scope| {
        let worker = scope.spawn(|| tauri::async_runtime::block_on(work));
        worker.join().unwrap_or_else(|panic| std::panic::resume_unwind(panic))
    })
}

/// `settle`, with progress: `work` receives a sender, and every value it sends is handed to
/// `progress` on the calling thread while the work runs (the callback need not be `Send`).
pub fn settle_with_progress<T: Send, P: Send, F: Future<Output = T> + Send>(work: impl FnOnce(Sender<P>) -> F, progress: &dyn Fn(P)) -> T {
    let (tx, rx) = channel::<P>();
    let future = work(tx);
    std::thread::scope(|scope| {
        let worker = scope.spawn(move || tauri::async_runtime::block_on(future));
        // The channel ends when the future (and its sender) is dropped, that is when the work ends.
        for value in rx {
            progress(value);
        }
        worker.join().unwrap_or_else(|panic| std::panic::resume_unwind(panic))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// What a `#[tauri::command(async)]` body is: synchronous code inside a task on the runtime.
    fn in_a_command<T: Send + 'static>(body: impl FnOnce() -> T + Send + 'static) -> std::thread::Result<T> {
        tauri::async_runtime::block_on(async move {
            tauri::async_runtime::spawn(async move { body() }).await.map_err(|e| {
                let message = e.to_string();
                Box::new(message) as Box<dyn std::any::Any + Send>
            })
        })
    }

    #[test]
    fn blocking_on_the_runtime_inside_a_command_panics_the_way_0_1_3_did() {
        let _held = crate::crashlog::PANICS.lock().unwrap_or_else(|e| e.into_inner());
        // The 0.1.3 code path, reproduced: the panic that the release profile made an abort.
        let failed = in_a_command(|| tauri::async_runtime::block_on(async { 1 })).unwrap_err();
        let message = failed.downcast_ref::<String>().cloned().unwrap_or_default();
        assert!(message.contains("panicked"), "{message}");
    }

    #[test]
    fn settle_inside_a_command_returns_the_output() {
        assert_eq!(in_a_command(|| settle(async { 41 + 1 })).unwrap(), 42);
    }

    #[test]
    fn settle_on_a_plain_thread_returns_the_output() {
        assert_eq!(std::thread::spawn(|| settle(async { "ok" })).join().unwrap(), "ok");
        assert_eq!(settle(async { 7 }), 7);
    }

    #[test]
    fn progress_reaches_the_caller_in_order_inside_a_command() {
        let seen = in_a_command(|| {
            let seen = RefCell::new(Vec::new());
            let total = settle_with_progress(
                |tx| async move {
                    for n in 1..=5u64 {
                        tx.send(n).unwrap();
                    }
                    15u64
                },
                &|n| seen.borrow_mut().push(n),
            );
            (total, seen.into_inner())
        })
        .unwrap();
        assert_eq!(seen, (15, vec![1, 2, 3, 4, 5]));
    }

    #[test]
    fn a_panic_inside_the_work_is_the_callers_and_not_an_abort_of_another_thread() {
        let _held = crate::crashlog::PANICS.lock().unwrap_or_else(|e| e.into_inner());
        let outcome = std::panic::catch_unwind(|| settle(async { panic!("inside the work") }));
        assert!(outcome.is_err());
    }
}
