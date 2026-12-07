// Run: node src/main.ts (Node >= 22.18) or bun src/main.ts.
// Commits a layering policy, lets an "agent" make the UI read storage directly, shows the
// boundary violation with the policy's remediation, then shows the fix passing.
import { checkArchitecture, errors, exitStatus } from "./check.ts";
import { createProject } from "./fixture.ts";
import { policy } from "./policy.ts";

const project = createProject();
try {
  const policyText = `${JSON.stringify(policy, null, 2)}\n`;
  project.write("comforge.architecture.json", policyText);
  project.commit("chore: architecture policy");

  const clean = await checkArchitecture(project.root, policyText);
  console.log(`baseline: ${clean.outcome} (exit ${exitStatus(clean)})`);

  // #region violation
  // The agent's shortcut: the UI imports storage, skipping the api layer.
  project.write(
    "src/ui/view.ts",
    'import { rows } from "../storage/db.ts";\n\nexport const render = () => rows().join(", ");\n',
  );
  const report = await checkArchitecture(project.root, policyText);
  console.log(`after the shortcut: ${report.outcome} (exit ${exitStatus(report)})`);
  for (const line of errors(report)) console.log(`  ${line}`);
  // #endregion violation

  // The fix goes through the api layer again.
  project.write(
    "src/ui/view.ts",
    'import { list } from "../api/client.ts";\n\nexport const render = () => list().join(", ");\n',
  );
  const fixed = await checkArchitecture(project.root, policyText);
  console.log(`after the fix: ${fixed.outcome} (exit ${exitStatus(fixed)})`);
  const ts = fixed.coverage?.find((c) => c.analyzer === "typescript");
  console.log(`typescript analyzer: ${ts?.status}, ${ts?.parsed}/${ts?.files} files parsed`);
} finally {
  project.dispose();
}
