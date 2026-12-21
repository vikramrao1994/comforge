import { connect } from "node:net";
import path from "node:path";
export const tcpReach = (host, port, timeoutMs) => new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (ok) => {
        socket.destroy();
        resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
});
export async function probeEnvironment(host) {
    const network = (await host.reach("api.github.com", 443, 5000)) ? "reachable" : "unreachable";
    const caches = [
        host.env.PLAYWRIGHT_BROWSERS_PATH,
        path.join(host.home, "Library", "Caches", "ms-playwright"),
        path.join(host.home, ".cache", "ms-playwright"),
    ].filter((d) => typeof d === "string" && path.isAbsolute(d));
    const playwright = caches.some((d) => host.list(d).some((e) => /^(chromium|chrome|firefox|webkit)/.test(e)));
    const pathDirs = (host.env.PATH ?? "").split(path.delimiter).filter((d) => path.isAbsolute(d));
    const onPath = (names) => pathDirs.some((d) => names.some((n) => host.exists(path.join(d, n))));
    const chrome = (host.platform === "darwin" &&
        host.exists("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")) ||
        onPath(["google-chrome", "google-chrome-stable", "chrome"]);
    const chromium = (host.platform === "darwin" &&
        host.exists("/Applications/Chromium.app/Contents/MacOS/Chromium")) ||
        onPath(["chromium", "chromium-browser"]);
    const browserKind = playwright ? "playwright" : chrome ? "chrome" : chromium ? "chromium" : null;
    return { network, browser: browserKind ? "found" : "not-found", browserKind };
}
