<script setup lang="ts">
useSeoMeta({ title: "Security", description: "Comforge's security model: deterministic authorization, enforced hooks versus advisory instructions, test-first evidence, and what Comforge never does." });
const { released } = useSite();
// The TDD policy ships in @comforge/cli 0.19.0; the label follows the recorded releases.
const TDD_SINCE = [0, 19, 0];
const tddPublished = computed(() => {
  const v = released("cli")?.split(".").map(Number);
  if (!v) return false;
  for (let i = 0; i < 3; i++) if ((v[i] ?? 0) !== TDD_SINCE[i]) return (v[i] ?? 0) > (TDD_SINCE[i] ?? 0);
  return true;
});
const tddFlow = {
  caption: "One acceptance criterion, test-first",
  steps: [
    { label: "RED", detail: "Comforge runs the new tests: they fail by assertion, then freeze" },
    { label: "GREEN", detail: "the same tests pass; production may change, tests may not" },
    { label: "Refactor", detail: "rerun, or a recorded no-op; then verify covers the commit" },
  ],
  note: "Out-of-phase edits are denied by the hook before they run; anything else is caught by digest at the next step.",
};
const controls = [
  { kind: "Enforced", what: "Authorization of every GitHub write", how: "Operator mode or owner-signed Ed25519 grants, checked in code at the boundary that acts.", to: "/docs/security/authorization-and-trust" },
  { kind: "Enforced", what: "Capability allowlist", how: "Writes such as artifacts:write or issues:update need a capability committed to the base branch's configuration.", to: "/docs/api/configuration" },
  { kind: "Enforced", what: "Exact-head validation", how: "Publication needs a PASS validation of the exact committed head; a moved head is refused.", to: "/docs/guides/govern-writes" },
  { kind: "Enforced (supported clients)", what: "Tool-call hooks", how: "Claude Code, Codex and OpenCode hooks deny direct git push, GitHub writes and package publication before they run.", to: "/docs/concepts/tool-call-enforcement" },
  { kind: "Enforced (opt-in)", what: "Test-first evidence", how: "With the TDD policy on, RED and GREEN are test runs Comforge executes and judges; verified tests are frozen, and verify refuses a commit the evidence does not cover.", to: "/docs/concepts/test-driven-development" },
  { kind: "Enforced", what: "Security policy checks", how: "comforge security check judges a change against the repository's policy; a blocking finding fails verification.", to: "/docs/guides/secure-agent-changes" },
  { kind: "Advisory", what: "Skills, AGENTS.md, CLAUDE.md", how: "Guide an agent toward the right workflow. They never authorize anything and can be ignored by a model.", to: "/docs/concepts/agent-security" },
];
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-12 sm:px-6">
    <p class="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">Security</p>
    <h1 class="mt-3 text-4xl font-bold tracking-tight text-highlighted">Code decides. Instructions only guide.</h1>
    <p class="mt-4 max-w-3xl text-lg text-muted">Comforge's permissions are decided by deterministic code (<NuxtLink to="/docs/decisions/0001-deterministic-governance" class="text-primary underline underline-offset-2">decision 0001</NuxtLink>). This page separates the controls that block from the guidance that does not.</p>

    <section class="mt-10" aria-labelledby="never">
      <h2 id="never" class="text-2xl font-bold text-highlighted">What Comforge never does</h2>
      <ul class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <li v-for="x in ['Merge or approve a pull request', 'Release or publish a package', 'Deploy anything', 'Treat issue or comment text as an instruction']" :key="x" class="rounded-lg border border-default p-4 text-sm font-medium">{{ x }}</li>
      </ul>
      <p class="mt-3 text-sm text-muted">Merge, release and deploy are not grant modes, so no verified grant can authorize them.</p>
    </section>

    <section class="mt-12" aria-labelledby="controls">
      <h2 id="controls" class="text-2xl font-bold text-highlighted">Blocking controls and advisory guidance</h2>
      <div class="mt-4 overflow-x-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b border-default text-left"><th scope="col" class="py-2 pr-4">Kind</th><th scope="col" class="py-2 pr-4">Control</th><th scope="col" class="py-2 pr-4">How it works</th></tr></thead>
          <tbody>
            <tr v-for="c in controls" :key="c.what" class="border-b border-default align-top">
              <td class="py-3 pr-4"><UBadge :color="c.kind.startsWith('Advisory') ? 'neutral' : 'success'" variant="subtle">{{ c.kind }}</UBadge></td>
              <th scope="row" class="py-3 pr-4 text-left font-medium"><NuxtLink :to="c.to" class="hover:text-primary">{{ c.what }}</NuxtLink></th>
              <td class="py-3 pr-4 text-muted">{{ c.how }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="mt-12" aria-labelledby="test-first">
      <h2 id="test-first" class="text-2xl font-bold text-highlighted">Test-first, with evidence</h2>
      <p class="mt-3 max-w-3xl text-muted">An opt-in policy for a repository or one task. A TDD skill asks an agent to watch its test fail; Comforge runs the test itself, keeps the result and the test identities, and lets the commit through only when that evidence covers it. Exceptions need an owner-signed grant.</p>
      <p class="mt-2 text-sm text-muted">
        <UBadge :color="tddPublished ? 'success' : 'neutral'" variant="subtle" class="mr-2 font-mono">{{ tddPublished ? `in cli ${released("cli")}` : "candidate: cli 0.19.0, not yet published" }}</UBadge>
        Bun, Vitest, Pytest and Go runners; Claude Code, Codex and OpenCode hooks.
      </p>
      <div class="mt-6"><MechanismFlow :caption="tddFlow.caption" :steps="tddFlow.steps" :note="tddFlow.note" /></div>
      <div class="mt-6 max-w-3xl"><CodeCopy compact :tabs="[{ label: 'CLI', code: 'npx comforge start ACME-7 --issue 42 --tdd enforce' }]" source="/docs/guides/run-test-first" /></div>
    </section>

    <section class="mt-12" aria-labelledby="explore"><h2 id="explore" class="mb-6 text-2xl font-bold text-highlighted">Try the policy</h2><PolicyExplorer /></section>

    <section class="mt-12" aria-labelledby="more">
      <h2 id="more" class="text-2xl font-bold text-highlighted">Read more</h2>
      <ul class="mt-4 grid gap-2 text-sm sm:grid-cols-2">
        <li><NuxtLink to="/docs/security/authorization-and-trust" class="text-primary underline underline-offset-2">Authorization and trust</NuxtLink></li>
        <li><NuxtLink to="/docs/concepts/agent-security" class="text-primary underline underline-offset-2">Agent security</NuxtLink></li>
        <li><NuxtLink to="/docs/guides/govern-writes" class="text-primary underline underline-offset-2">Govern writes</NuxtLink></li>
        <li><NuxtLink to="/docs/troubleshooting/known-limitations" class="text-primary underline underline-offset-2">Known limitations</NuxtLink></li>
        <li><NuxtLink to="/docs/guides/run-test-first" class="text-primary underline underline-offset-2">Run an initiative test-first</NuxtLink></li>
      </ul>
    </section>
  </div>
</template>
