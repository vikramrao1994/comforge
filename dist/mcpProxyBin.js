#!/usr/bin/env node
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync } from "node:fs";
import { connect as netConnect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { probeResult } from "./mcpProbe.js";
import { createMcpProxy } from "./mcpProxy.js";
/**
 * The MCP proxy's executable (issue #175, owner revision 2, R8), started by the agent's client in
 * place of a policy's MCP server:
 *   mcpProxyBin --allow tool[,tool] [--pin tool=sha256]... -- <server command> [args...]
 *   mcpProxyBin --probe [--timeout SECONDS] [--env NAME]... -- <server command> [args...]
 * (0.8.0, issue #206 R4: the second form is the owner's handshake: `initialize` and
 * `tools/list` only, one JSON result on standard output, then the server is stopped.)
 * It starts the server with the same environment and filters every message (see `mcpProxy.ts`).
 * A malformed line is dropped, never forwarded.
 */
function parse(argv) {
    const allow = [];
    const env = [];
    const pins = {};
    let record = null;
    let server = "server";
    let probe = false;
    let timeout = 10;
    let i = 0;
    for (; i < argv.length; i++) {
        const a = argv[i];
        if (a === "--")
            break;
        if (a === "--allow")
            allow.push(...String(argv[++i] ?? "")
                .split(",")
                .filter(Boolean));
        else if (a === "--env") {
            const name = String(argv[++i] ?? "");
            if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(name))
                throw new Error("--env NAME");
            env.push(name);
        }
        else if (a === "--pin") {
            const [tool, digest] = String(argv[++i] ?? "").split("=");
            if (!tool || !digest || !/^[0-9a-f]{64}$/.test(digest))
                throw new Error("--pin tool=sha256");
            pins[tool] = digest;
        }
        else if (a === "--record") {
            // 0.8.0 (issue #206 R4): where observed tool calls are appended (the attempt's scratch).
            record = String(argv[++i] ?? "");
            if (!path.isAbsolute(record))
                throw new Error("--record ABSOLUTE-FILE");
        }
        else if (a === "--server") {
            server = String(argv[++i] ?? "");
            if (!/^[a-z][a-z0-9-]{0,31}$/.test(server))
                throw new Error("--server ALIAS");
        }
        else if (a === "--probe")
            probe = true;
        else if (a === "--timeout") {
            timeout = Number(argv[++i]);
            if (!Number.isInteger(timeout) || timeout < 1 || timeout > 30)
                throw new Error("--timeout 1-30");
        }
        else
            throw new Error(`unknown option ${a}`);
    }
    const command = argv[i + 1];
    if (!command || (allow.length === 0 && !probe))
        throw new Error("usage: --allow TOOLS [--pin T=SHA]... -- COMMAND [ARGS]");
    return { allow, pins, env, record, server, probe, timeout, command, args: argv.slice(i + 2) };
}
/**
 * 0.8.0 (issue #206 R5): the relay. `mcpProxyBin --broker SOCKET --server ALIAS` passes the
 * client's messages to the dispatcher's broker and its answers back, and nothing else: the broker
 * starts the server, filters and records. Its token is in COMFORGE_MCP_BROKER_TOKEN.
 */
const argv = process.argv.slice(2);
if (argv[0] === "--broker") {
    const sock = String(argv[1] ?? "");
    const alias = argv[2] === "--server" ? String(argv[3] ?? "") : "";
    if (!path.isAbsolute(sock) || !/^[a-z][a-z0-9-]{0,31}$/.test(alias))
        throw new Error("usage: --broker SOCKET --server ALIAS");
    const conn = netConnect(sock);
    conn.on("error", () => process.exit(1));
    conn.on("close", () => process.exit(0));
    conn.write(`${JSON.stringify({ hello: "comforge-mcp-broker/v1", server: alias, token: process.env.COMFORGE_MCP_BROKER_TOKEN ?? "" })}\n`);
    process.stdin.pipe(conn);
    conn.pipe(process.stdout);
    process.stdin.on("end", () => conn.end());
}
else
    main();
function main() {
    const opts = parse(argv);
    // The server runs outside any checkout (a fresh private directory), with a small base
    // environment and only the variables the policy names: not the agent's whole environment.
    const BASE = ["PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TZ"];
    const serverEnv = Object.fromEntries([...BASE, ...opts.env].flatMap((n) => typeof process.env[n] === "string" ? [[n, process.env[n]]] : []));
    const cwd = mkdtempSync(path.join(tmpdir(), "comforge-mcp-"));
    const child = spawn(opts.command, opts.args, {
        cwd,
        // A probe never relays the server's own error output: it could hold anything.
        stdio: ["pipe", "pipe", opts.probe ? "ignore" : "inherit"],
        env: serverEnv,
    });
    child.stdin?.on("error", () => { });
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"])
        process.on(sig, () => {
            child.kill(sig);
            process.exit(1);
        });
    const write = (stream) => (m) => stream.write(`${JSON.stringify(m)}\n`);
    if (opts.probe)
        probe();
    else
        relay();
    function probe() {
        const answers = new Map();
        let done = false;
        const finish = (failure) => {
            if (done)
                return;
            done = true;
            process.stdout.write(`${JSON.stringify(probeResult(answers.get(1), answers.get(2), failure))}\n`);
            child.kill("SIGTERM");
            setTimeout(() => process.exit(0), 50);
        };
        const timer = setTimeout(() => finish("timeout"), opts.timeout * 1000);
        const send = write(child.stdin);
        child.on("error", () => finish("exited"));
        child.on("exit", () => finish("exited"));
        createInterface({ input: child.stdout }).on("line", (line) => {
            if (line.length > 4 * 1024 * 1024)
                return;
            let m;
            try {
                m = JSON.parse(line);
            }
            catch {
                return;
            }
            if (m.id === 1 && !answers.has(1)) {
                answers.set(1, m);
                send({ jsonrpc: "2.0", method: "notifications/initialized" });
                send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
            }
            else if (m.id === 2) {
                answers.set(2, m);
                clearTimeout(timer);
                finish(null);
            }
        });
        send({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: {
                protocolVersion: "2025-06-18",
                capabilities: {},
                clientInfo: { name: "comforge-dispatch-probe", version: "1" },
            },
        });
    }
    function relay() {
        // Observed calls: one line each (the server alias, the tool, how it ended, how long), bounded;
        // never an argument or a result. Written by this process, which runs as the agent's user: what an
        // agent with an unrestricted shell could alter, and labelled so (issue #206 R4).
        let recorded = 0;
        const observe = opts.record
            ? (c) => {
                if (recorded >= 2000)
                    return;
                recorded += 1;
                try {
                    appendFileSync(opts.record, `${JSON.stringify({ schema: "comforge-mcp-call/v1", server: opts.server, tool: c.tool, outcome: c.outcome, ...(c.ms === undefined ? {} : { ms: c.ms }), at: new Date().toISOString() })}\n`, { mode: 0o600 });
                }
                catch { }
            }
            : undefined;
        const proxy = createMcpProxy({ allow: opts.allow, pins: opts.pins }, {
            toClient: write(process.stdout),
            toServer: write(child.stdin),
            ...(observe ? { observe } : {}),
        });
        const lines = (stream, on) => createInterface({ input: stream }).on("line", (line) => {
            // A line past 4 MiB is dropped unread.
            if (line.length > 4 * 1024 * 1024)
                return;
            try {
                on(JSON.parse(line));
            }
            catch {
                // Not JSON-RPC: dropped.
            }
        });
        lines(process.stdin, (m) => proxy.fromClient(m));
        lines(child.stdout, (m) => proxy.fromServer(m));
        process.stdin.on("end", () => child.stdin?.end());
        child.on("exit", (code) => process.exit(code ?? 1));
    }
}
