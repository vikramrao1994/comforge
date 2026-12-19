// Read-only timing baseline of workflow "CI": run list, then jobs (with steps) per sampled run.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const REPO = "vikramrao1994/comforge";
const gh = (args: string[]) => {
  const r = spawnSync("gh", args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`gh ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
};
const runs = JSON.parse(
  gh([
    "run", "list", "--repo", REPO, "--workflow", "CI", "--limit", "80", "--json",
    "databaseId,event,headBranch,headSha,status,conclusion,createdAt,displayTitle",
  ]),
) as { databaseId: number; event: string; headBranch: string; headSha: string; status: string; conclusion: string; createdAt: string; displayTitle: string }[];

const secs = (a?: string, b?: string) => (a && b ? Math.max(0, (Date.parse(b) - Date.parse(a)) / 1000) : 0);
const out: unknown[] = [];
for (const run of runs.filter((r) => r.status === "completed" && r.conclusion !== "cancelled").slice(0, 40)) {
  const pages = gh(["api", "--paginate", `repos/${REPO}/actions/runs/${run.databaseId}/jobs?per_page=100`, "--jq", ".jobs[]"]);
  const jobs = pages.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) as {
    name: string; conclusion: string; started_at: string; completed_at: string; labels: string[];
    steps?: { name: string; conclusion: string; started_at: string; completed_at: string }[];
  }[];
  const ran = jobs.filter((j) => j.conclusion !== "skipped");
  const start = Math.min(...ran.map((j) => Date.parse(j.started_at)));
  const end = Math.max(...ran.map((j) => Date.parse(j.completed_at)));
  const minutes = (os: string) =>
    ran.filter((j) => (j.labels ?? []).join(",").includes(os)).reduce((n, j) => n + Math.ceil(secs(j.started_at, j.completed_at) / 60), 0);
  out.push({
    id: run.databaseId, event: run.event, branch: run.headBranch, sha: run.headSha.slice(0, 10), conclusion: run.conclusion,
    title: run.displayTitle, created: run.createdAt, wallSeconds: (end - start) / 1000,
    ubuntuMinutes: minutes("ubuntu"), macosMinutes: minutes("macos"),
    jobs: jobs.map((j) => ({
      name: j.name, conclusion: j.conclusion, os: (j.labels ?? []).join(","), seconds: j.conclusion === "skipped" ? 0 : secs(j.started_at, j.completed_at),
      steps: (j.steps ?? []).filter((s) => s.conclusion !== "skipped").map((s) => ({ name: s.name, seconds: secs(s.started_at, s.completed_at) })),
    })),
  });
}
writeFileSync(process.argv[2] as string, JSON.stringify(out, null, 1));
for (const r of out as { id: number; event: string; branch: string; sha: string; conclusion: string; wallSeconds: number; ubuntuMinutes: number; macosMinutes: number; jobs: { name: string; conclusion: string; seconds: number }[] }[]) {
  const slow = [...r.jobs].sort((a, b) => b.seconds - a.seconds)[0];
  console.log(
    [r.id, r.event, r.branch.slice(0, 38), r.sha, r.conclusion, `${Math.round(r.wallSeconds / 60)}m wall`, `u${r.ubuntuMinutes}`, `m${r.macosMinutes}`,
      `ran ${r.jobs.filter((j) => j.conclusion !== "skipped").length}/${r.jobs.length}`, `slowest ${slow?.name.slice(0, 40)} ${Math.round((slow?.seconds ?? 0) / 60)}m`].join(" | "),
  );
}
