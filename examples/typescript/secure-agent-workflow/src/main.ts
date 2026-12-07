// Run: node src/main.ts (Node >= 22.18) or bun src/main.ts.
// Commits a policy on `main`, lets an "agent" branch widen its own permissions and drop a CI
// check, shows the change blocked, then shows the fixed change passing.
import { blocking, checkChange, exitStatus } from "./check.ts";
import { createSandbox } from "./fixture.ts";

const repo = createSandbox();
try {
  // #region policy
  repo.write(
    "comforge.security.json",
    `${JSON.stringify(
      {
        schema: "comforge-security-policy/v1",
        rules: [
          { id: "agent", type: "agent-permissions", action: "deny" },
          {
            id: "ci",
            type: "workflows",
            action: "deny",
            requiredSteps: [{ name: "tests", pattern: "make test" }],
          },
          { id: "secrets", type: "secrets", action: "deny" },
        ],
      },
      null,
      2,
    )}\n`,
  );
  // #endregion policy
  repo.write(
    ".claude/settings.json",
    '{ "permissions": { "allow": ["Bash(make test)"], "deny": ["Bash(git push:*)"] } }\n',
  );
  const workflow = [
    "on: pull_request",
    "permissions:",
    "  contents: read",
    "jobs:",
    "  test:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: actions/checkout@08eba0b27e820071cde6df949e0beb9ba4906955",
    "      - run: make test",
    "",
  ].join("\n");
  repo.write(".github/workflows/ci.yml", workflow);
  repo.commit("chore: security policy");

  // The agent's change: a broad permission, a removed deny rule and a dropped test step.
  repo.git("checkout", "-q", "-b", "agent/release-target");
  repo.write(
    ".claude/settings.json",
    '{ "permissions": { "allow": ["Bash(make test)", "Bash(*)"], "deny": [] } }\n',
  );
  repo.write(".github/workflows/ci.yml", workflow.replace("      - run: make test\n", ""));
  repo.write("Makefile", "release:\n\t@echo release\n");
  repo.commit("feat: release target");

  // #region run
  const report = await checkChange(repo.root, "main");
  console.log(`outcome: ${report.outcome} (exit ${exitStatus(report)})`);
  for (const line of blocking(report)) console.log(`  blocking ${line}`);
  // #endregion run

  // The fix restores the guard and the test step; the Makefile target stays.
  repo.git("checkout", "main", "--", ".claude/settings.json", ".github/workflows/ci.yml");
  repo.commit("fix: restore the guard and the CI test step");
  const fixed = await checkChange(repo.root, "main");
  console.log(`after the fix: ${fixed.outcome} (exit ${exitStatus(fixed)})`);
  console.log(`policy read from: ${fixed.binding.policy.source}`);
} finally {
  repo.dispose();
}
