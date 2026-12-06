/**
 * `bun scripts/serve.ts [port]` — serves .output/public exactly as a static host would:
 * a directory serves its index.html, an unknown path the generated 404 page with status 404.
 * Used by the Playwright suite and for a local preview; it is not a production server.
 */
import { existsSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dir, "..", ".output", "public");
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
    if (existsSync(file)) return new Response(Bun.file(file));
    const notFound = path.join(ROOT, "404.html");
    return new Response(existsSync(notFound) ? Bun.file(notFound) : "Not found", {
      status: 404,
      headers: { "content-type": "text/html" },
    });
  },
});
console.log(`serving ${ROOT} on http://127.0.0.1:${port}`);
