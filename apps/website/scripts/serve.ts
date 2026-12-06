/**
 * `bun scripts/serve.ts [port]` — serves .output/public exactly as a static host would:
 * a directory serves its index.html, an unknown path the generated 404 page with status 404.
 * It also applies public/_headers as Cloudflare does, so the browser tests run under the same
 * response headers. Used by the Playwright suite and for a local preview; not a production server.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..", ".output", "public");

/** The `_headers` rules Cloudflare applies: a path pattern (`/*` or a `/prefix/*`) and its headers. */
const rules: { prefix: string; headers: [string, string][] }[] = [];
const headersFile = path.join(ROOT, "_headers");
if (existsSync(headersFile)) {
  let current: { prefix: string; headers: [string, string][] } | null = null;
  for (const line of readFileSync(headersFile, "utf8").split("\n")) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      current = { prefix: line.trim().replace(/\*$/, ""), headers: [] };
      rules.push(current);
    } else if (current) {
      const i = line.indexOf(":");
      current.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
    }
  }
}
function withHeaders(res: Response, pathname: string): Response {
  const headers = new Headers(res.headers);
  for (const r of rules)
    if (pathname.startsWith(r.prefix)) for (const [k, v] of r.headers) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}
const port = Number(process.argv[2] ?? process.env.PORT ?? 4173);

Bun.serve({
  port,
  hostname: "127.0.0.1",
  fetch(req) {
    const url = new URL(req.url);
    const rel = decodeURIComponent(url.pathname);
    let file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT)) return new Response("Forbidden", { status: 403 });
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!existsSync(file) && existsSync(`${file}.html`)) file = `${file}.html`;
    if (existsSync(file)) return withHeaders(new Response(Bun.file(file)), url.pathname);
    const notFound = path.join(ROOT, "404.html");
    return withHeaders(
      new Response(existsSync(notFound) ? Bun.file(notFound) : "Not found", {
        status: 404,
        headers: { "content-type": "text/html" },
      }),
      url.pathname,
    );
  },
});
console.log(`serving ${ROOT} on http://127.0.0.1:${port}`);
