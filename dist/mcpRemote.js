import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
export class RemoteMcpError extends Error {
    reason;
    constructor(reason, message) {
        super(message);
        this.reason = reason;
    }
}
const MAX_RESPONSE = 4 * 1024 * 1024;
const MAX_INFLIGHT = 4;
/** Private, loopback, link-local, unspecified, CGNAT and unique-local ranges. */
export function privateAddress(address) {
    if (isIP(address) === 4) {
        const [a, b] = address.split(".").map(Number);
        return (a === 10 ||
            a === 127 ||
            a === 0 ||
            (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168) ||
            (a === 100 && b >= 64 && b <= 127));
    }
    const v6 = address.toLowerCase();
    if (v6.startsWith("::ffff:"))
        return privateAddress(v6.slice(7));
    return (v6 === "::1" ||
        v6 === "::" ||
        v6.startsWith("fc") ||
        v6.startsWith("fd") ||
        v6.startsWith("fe80"));
}
/** Whether a URL may be reached under the policy; the reason when not. */
export async function checkDestination(server, resolve = async (h) => (await lookup(h, { all: true })).map((a) => a.address)) {
    let u;
    try {
        u = new URL(server.url);
    }
    catch {
        return "url-not-https";
    }
    if (u.username || u.password)
        return "url-not-https";
    // Plain HTTP only to a private address the owner allowed: refused here, before any lookup.
    if (u.protocol !== "https:" && !(u.protocol === "http:" && server.allowPrivate))
        return "url-not-https";
    const host = u.hostname.replace(/^\[|\]$/g, "");
    const addresses = isIP(host) ? [host] : await resolve(host).catch(() => []);
    if (addresses.length === 0)
        return "destination-unresolved";
    const anyPrivate = addresses.some(privateAddress);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && server.allowPrivate && anyPrivate))
        return "url-not-https";
    if (anyPrivate && !server.allowPrivate)
        return "destination-private";
    return null;
}
/** Messages in an SSE body: each event's `data` lines joined. */
function sseMessages(body) {
    const out = [];
    for (const block of body.split(/\r?\n\r?\n/)) {
        const data = block
            .split(/\r?\n/)
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).replace(/^ /, ""))
            .join("\n");
        if (!data)
            continue;
        try {
            out.push(JSON.parse(data));
        }
        catch { }
    }
    return out;
}
async function boundedText(res) {
    const reader = res.body?.getReader();
    if (!reader)
        return "";
    const chunks = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done)
            break;
        size += value.byteLength;
        if (size > MAX_RESPONSE) {
            await reader.cancel();
            throw new RemoteMcpError("response-too-large", "the server's answer is over 4 MiB");
        }
        chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
}
/**
 * Opens a session with a remote server. `env` holds the secret values by name: they are read
 * here, sent only to the server's own origin (and the token endpoint), and never returned.
 */
export async function openRemoteSession(opts) {
    const f = opts.fetch ?? fetch;
    const timeoutMs = opts.timeoutMs ?? 30_000;
    const refused = await checkDestination(opts.server, opts.resolve);
    if (refused)
        throw new RemoteMcpError(refused, `${opts.server.id}: ${refused}`);
    const auth = opts.server.auth;
    if (auth.kind === "oauth") {
        const tokenRefused = await checkDestination({ url: auth.tokenUrl, allowPrivate: opts.server.allowPrivate }, opts.resolve);
        if (tokenRefused)
            throw new RemoteMcpError(tokenRefused, `${opts.server.id}: token endpoint ${tokenRefused}`);
    }
    let sessionId = null;
    let protocol = null;
    let access = auth.kind === "bearer" ? (opts.env[auth.secret] ?? null) : null;
    if (auth.kind === "bearer" && !access)
        throw new RemoteMcpError("auth-missing", `${opts.server.id}: ${auth.secret} is not set`);
    let inflight = 0;
    const waiting = [];
    const refresh = async () => {
        if (auth.kind !== "oauth")
            throw new RemoteMcpError("auth-expired", "the server refused the credential");
        const refreshToken = opts.env[auth.refreshSecret];
        if (!refreshToken)
            throw new RemoteMcpError("auth-missing", `${auth.refreshSecret} is not set`);
        const body = new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: refreshToken,
            client_id: auth.clientId,
            ...(auth.clientSecret && opts.env[auth.clientSecret]
                ? { client_secret: opts.env[auth.clientSecret] }
                : {}),
            ...(auth.scope ? { scope: auth.scope } : {}),
        });
        const res = await f(auth.tokenUrl, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
            body,
            redirect: "manual",
            signal: AbortSignal.timeout(timeoutMs),
        }).catch(() => null);
        if (!res || res.status >= 300)
            throw new RemoteMcpError("auth-refresh-failed", "the token endpoint refused the refresh");
        const token = JSON.parse(await boundedText(res)).access_token;
        if (typeof token !== "string" || token.length === 0)
            throw new RemoteMcpError("auth-refresh-failed", "the token endpoint gave no access token");
        access = token;
    };
    if (auth.kind === "oauth")
        await refresh();
    const post = async (message, retried) => {
        const res = await f(opts.server.url, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                accept: "application/json, text/event-stream",
                ...(access ? { authorization: `Bearer ${access}` } : {}),
                ...(sessionId ? { "mcp-session-id": sessionId } : {}),
                ...(protocol ? { "mcp-protocol-version": protocol } : {}),
            },
            body: JSON.stringify(message),
            redirect: "manual",
            signal: AbortSignal.timeout(timeoutMs),
        }).catch((e) => {
            throw new RemoteMcpError(e?.name === "TimeoutError" ? "timeout" : "http-error", "the server did not answer");
        });
        if (res.status >= 300 && res.status < 400)
            throw new RemoteMcpError("redirect-refused", "the server redirected; not followed");
        if (res.status === 401 && !retried && auth.kind === "oauth") {
            await refresh();
            return post(message, true);
        }
        if (res.status === 401)
            throw new RemoteMcpError("auth-expired", "the server refused the credential");
        if (res.status === 202)
            return;
        if (res.status >= 400)
            throw new RemoteMcpError("http-error", `the server answered ${res.status}`);
        const sid = res.headers.get("mcp-session-id");
        if (sid && /^[\x21-\x7e]{1,256}$/.test(sid))
            sessionId = sid;
        const text = await boundedText(res);
        const type = res.headers.get("content-type") ?? "";
        const messages = type.includes("text/event-stream")
            ? sseMessages(text)
            : text.trim()
                ? [JSON.parse(text)]
                : [];
        for (const m of messages) {
            const v = m.result?.protocolVersion;
            if (typeof v === "string" && /^[0-9-]{1,16}$/.test(v))
                protocol = v;
            opts.onMessage(m);
        }
    };
    return {
        async send(message) {
            if (inflight >= MAX_INFLIGHT)
                await new Promise((r) => waiting.push(r));
            inflight += 1;
            try {
                await post(message, false);
            }
            finally {
                inflight -= 1;
                waiting.shift()?.();
            }
        },
        async close() {
            if (!sessionId)
                return;
            await f(opts.server.url, {
                method: "DELETE",
                headers: {
                    "mcp-session-id": sessionId,
                    ...(access ? { authorization: `Bearer ${access}` } : {}),
                },
                redirect: "manual",
                signal: AbortSignal.timeout(5000),
            }).catch(() => null);
        },
    };
}
