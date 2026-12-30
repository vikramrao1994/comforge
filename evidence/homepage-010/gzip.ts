// `bun gzip.ts PORT ORIGIN`: ORIGIN over gzip (level 9), as a host sends it. Each answer is compressed once and kept.
const [, , port, origin] = process.argv;
const kept = new Map<string, { body: Uint8Array<ArrayBuffer>; headers: Headers; status: number }>();
Bun.serve({
  port: Number(port),
  hostname: "127.0.0.1",
  async fetch(req) {
    const { pathname } = new URL(req.url);
    let a = kept.get(pathname);
    if (!a) {
      const r = await fetch(origin + pathname);
      const headers = new Headers(r.headers);
      const raw = new Uint8Array(await r.arrayBuffer());
      const text = /text|javascript|json|svg|xml/.test(headers.get("content-type") ?? "");
      headers.delete("content-length");
      if (text) headers.set("content-encoding", "gzip");
      a = { body: text ? Bun.gzipSync(raw, { level: 9 }) : raw, headers, status: r.status };
      kept.set(pathname, a);
    }
    return new Response(a.body, { status: a.status, headers: a.headers });
  },
});
