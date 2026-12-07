// Run: node src/main.ts (Node >= 22.18) or bun src/main.ts.
// Mounts the MCP handler over a synthetic repository, then connects as an agent: an anonymous
// caller is refused, a read-only principal discovers only read tools, searches the committed
// decisions and is refused a repository outside its allowlist.
import { connect } from "./client.ts";
import { createRepository } from "./fixture.ts";
import { createMcpHost } from "./host.ts";

const EXECUTING = ["comforge_start", "comforge_revise", "comforge_verify", "comforge_deliver"];

const repo = createRepository();
const host = await createMcpHost(repo.root);
try {
  const anonymous = await connect(host.handle, "no-such-token");
  console.log(`anonymous caller: HTTP ${anonymous.status}`);

  // #region agent
  const agent = await connect(host.handle, "reader-token");
  const tools = await agent.listTools();
  const executing = tools.filter((t) => EXECUTING.includes(t));
  console.log(`reader discovers ${tools.length} tools, ${executing.length} that execute`);

  const search = await agent.callTool("comforge_knowledge_search", {
    repository: "widgets",
    query: "supplier feed timeouts",
  });
  const data = search.data as {
    untrusted: boolean;
    results: { document: { path: string; committed: boolean } }[];
  };
  for (const r of data.results)
    console.log(`  found ${r.document.path} (committed: ${r.document.committed})`);
  console.log(`  results are marked untrusted evidence: ${data.untrusted}`);

  const elsewhere = await agent.callTool("comforge_status", { repository: "gadgets" });
  console.log(`status of a repository outside the allowlist: ${elsewhere.code}`);
  // #endregion agent
} finally {
  await host.close();
  repo.dispose();
}
