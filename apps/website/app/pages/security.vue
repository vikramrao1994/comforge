<script setup lang="ts">
useSeoMeta({ title: "Security", description: "Comforge's security model: deterministic authorization, enforced hooks versus advisory instructions, and what Comforge never does." });
const controls = [
  { kind: "Enforced", what: "Authorization of every GitHub write", how: "Operator mode or owner-signed Ed25519 grants, checked in code at the boundary that acts.", to: "/docs/security/authorization-and-trust" },
  { kind: "Enforced", what: "Capability allowlist", how: "Writes such as artifacts:write or issues:update need a capability committed to the base branch's configuration.", to: "/docs/api/configuration" },
  { kind: "Enforced", what: "Exact-head validation", how: "Publication needs a PASS validation of the exact committed head; a moved head is refused.", to: "/docs/guides/govern-writes" },
  { kind: "Enforced (supported clients)", what: "Tool-call hooks", how: "Claude Code, Codex and OpenCode hooks deny direct git push, GitHub writes and package publication before they run.", to: "/docs/concepts/tool-call-enforcement" },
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

    <section class="mt-12" aria-labelledby="explore"><h2 id="explore" class="mb-6 text-2xl font-bold text-highlighted">Try the policy</h2><PolicyExplorer /></section>

    <section class="mt-12" aria-labelledby="more">
      <h2 id="more" class="text-2xl font-bold text-highlighted">Read more</h2>
      <ul class="mt-4 grid gap-2 text-sm sm:grid-cols-2">
        <li><NuxtLink to="/docs/security/authorization-and-trust" class="text-primary underline underline-offset-2">Authorization and trust</NuxtLink></li>
        <li><NuxtLink to="/docs/concepts/agent-security" class="text-primary underline underline-offset-2">Agent security</NuxtLink></li>
        <li><NuxtLink to="/docs/guides/govern-writes" class="text-primary underline underline-offset-2">Govern writes</NuxtLink></li>
        <li><NuxtLink to="/docs/troubleshooting/known-limitations" class="text-primary underline underline-offset-2">Known limitations</NuxtLink></li>
      </ul>
    </section>
  </div>
</template>
