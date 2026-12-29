/**
 * What the system itself takes away from the engine. The engine needs nothing but its input, so where the
 * system has a way, it gets nothing else: no network, no file but itself and the system's libraries, no
 * other program, nothing to write. Which way was used is found out by trying it, and every report names
 * it; where there is none, that is said, and the compiler's promise is all there is.
 */
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
export const CONTAINMENTS = ["macos-sandbox", "bubblewrap", "none"];
const SANDBOX = "/usr/bin/sandbox-exec";
const BWRAP = "/usr/bin/bwrap";
/**
 * Everything is denied; the program itself and the system's libraries can be read, it can be started once. The
 * calls named at the end are not covered by a sandbox's other rules: two of them give the arguments and the
 * environment of this user's other processes, one the names of files, and the rest make shared objects that
 * outlive the program.
 */
const PROFILE = `(version 1)
(deny default)
(allow process-exec (literal (param "ENGINE")))
(allow file-read* (literal (param "ENGINE")) (literal "/") (subpath "/usr/lib") (subpath "/System/Library") (subpath "/System/Volumes/Preboot/Cryptexes/OS"))
(allow file-read-metadata (subpath "/usr") (subpath "/System"))
(deny process-info*)
(deny syscall-unix (syscall-number SYS_sysctl) (syscall-number SYS_proc_info) (syscall-number SYS_shmget) (syscall-number SYS_semget) (syscall-number SYS_msgget) (syscall-number SYS_shmsys) (syscall-number SYS_semsys) (syscall-number SYS_msgsys) (syscall-number SYS_fsgetpath))`;
/** The program and arguments that start `file` with this containment. Nothing goes through a shell. */
export function contained(how, file) {
    if (how === "macos-sandbox") {
        // The sandbox compares real paths: the temporary folder is behind a link.
        const real = realpathSync(file);
        return [SANDBOX, ["-D", `ENGINE=${real}`, "-p", PROFILE, real]];
    }
    if (how === "bubblewrap") {
        // The loader and the C library, by the names that systems have for them, and nothing beside them: a
        // whole library folder also holds programs.
        const folders = ["/lib", "/lib64", "/usr/lib", "/usr/lib64"].flatMap((d) => [
            d,
            `${d}/x86_64-linux-gnu`,
            `${d}/aarch64-linux-gnu`,
        ]);
        const names = ["ld-linux-x86-64.so.2", "ld-linux-aarch64.so.1", "libc.so.6", "libm.so.6"];
        const libraries = folders
            .flatMap((d) => names.map((n) => `${d}/${n}`))
            .filter((f) => existsSync(f))
            .flatMap((f) => ["--ro-bind", f, f]);
        return [
            BWRAP,
            // Namespaces of its own for everything: no network but an empty one, no process but its own. It
            // ends when the one that started it ends, and so does whatever it started.
            ["--unshare-all", "--die-with-parent", "--clearenv", "--cap-drop", "ALL"]
                .concat(["--ro-bind", file, "/engine"], libraries)
                .concat(["--remount-ro", "/", "--chdir", "/", "/engine"]),
        ];
    }
    return [file, []];
}
let found;
/** The containment that works here, tried once with a program of the system that does nothing. */
export function containment(platform = process.platform) {
    if (platform !== process.platform)
        return "none";
    found ??= (() => {
        const way = platform === "darwin" ? "macos-sandbox" : platform === "linux" ? "bubblewrap" : null;
        const does = ["/usr/bin/true", "/bin/true"].find((f) => existsSync(f));
        if (!way || !does || !existsSync(way === "bubblewrap" ? BWRAP : SANDBOX))
            return "none";
        const [program, args] = contained(way, does);
        return spawnSync(program, args, { env: {}, timeout: 5000, stdio: "ignore" }).status === 0
            ? way
            : "none";
    })();
    return found;
}
