<script setup lang="ts">
useSeoMeta({ title: "Architecture", description: "Comforge's packages, their boundaries and dependencies, and the architecture decision records." });
const { site, repository } = useSite();
const decisions = useDocsNav().docs.filter((d) => d.source.startsWith("docs/decisions/"));
const optional = new Set(["knowledge", "validation", "artifacts"]);
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-12 sm:px-6">
    <p class="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-primary">Architecture</p>
    <h1 class="mt-3 text-4xl font-bold tracking-tight text-highlighted">Three interfaces. One set of services.</h1>
    <p class="mt-4 max-w-3xl text-lg text-muted">The CLI, the MCP server and the SDK call the same services, built on a pure kernel with no I/O. Package boundaries are enforced by tests.</p>
    <img src="/docs-assets/diagrams/architecture.svg" alt="Diagram: three interfaces (the comforge CLI, the comforge-mcp server and the TypeScript SDK) call one set of services built on the core, github, ledger, knowledge, validation and artifacts libraries" class="mt-8 w-full rounded-lg border border-default" width="960" height="480" loading="lazy">

    <section class="mt-12" aria-labelledby="packages">
      <h2 id="packages" class="text-2xl font-bold text-highlighted">Packages</h2>
      <p class="mt-2 text-sm text-muted">Generated from each package's <code>package.json</code> and the release records.</p>
      <div class="mt-4 overflow-x-auto">
        <table class="w-full text-sm">
          <thead><tr class="border-b border-default text-left"><th scope="col" class="py-2 pr-4">Package</th><th scope="col" class="py-2 pr-4">Published</th><th scope="col" class="py-2 pr-4">Role</th><th scope="col" class="py-2 pr-4">Depends on</th></tr></thead>
          <tbody>
            <tr v-for="p in site.packages" :key="p.id" class="border-b border-default align-top">
              <th scope="row" class="py-3 pr-4 text-left font-mono font-medium"><a :href="`https://www.npmjs.com/package/${p.name}`" class="hover:text-primary">{{ p.name }}</a><UBadge v-if="optional.has(p.id)" size="sm" color="neutral" variant="subtle" class="ml-2">optional</UBadge></th>
              <td class="py-3 pr-4 font-mono">{{ p.released ?? "—" }}</td>
              <td class="py-3 pr-4 text-muted">{{ p.description }}</td>
              <td class="py-3 pr-4 font-mono text-xs">{{ p.dependsOn.map((d) => d.replace("@comforge/", "")).join(", ") || "no sibling" }}<span v-if="p.optionalPeers.length" class="block text-muted">optional: {{ p.optionalPeers.map((d) => d.replace("@comforge/", "")).join(", ") }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <ul class="mt-6 list-disc space-y-1 pl-5 text-sm text-muted">
        <li><code>core</code> is pure: no I/O and no sibling imports.</li>
        <li>Packages import siblings by package name only; package source never imports tooling, tests or benchmarks.</li>
        <li>The repository is governed by its own <em>published</em> release, never its workspace candidates (<NuxtLink to="/docs/decisions/0002-published-harness" class="text-primary underline underline-offset-2">decision 0002</NuxtLink>).</li>
        <li>This website lives in <code>apps/website</code> with its own lockfile, outside the package workspace: it never changes what is packed or published.</li>
      </ul>
      <NuxtLink to="/docs/concepts/architecture" class="mt-4 inline-block text-sm text-primary underline underline-offset-2">Full architecture document</NuxtLink>
    </section>

    <section class="mt-12" aria-labelledby="adrs">
      <h2 id="adrs" class="text-2xl font-bold text-highlighted">Architecture decision records</h2>
      <ul class="mt-4 grid gap-3 sm:grid-cols-2">
        <li v-for="d in decisions" :key="d.route" class="rounded-lg border border-default p-4">
          <NuxtLink :to="d.route" class="font-semibold hover:text-primary">{{ d.title }}</NuxtLink>
          <p class="mt-1 text-sm text-muted">{{ d.description }}</p>
        </li>
      </ul>
      <p class="mt-4 text-sm"><a :href="`${repository}/tree/main/docs/decisions`" class="text-primary underline underline-offset-2">Decisions on GitHub</a></p>
    </section>
  </div>
</template>
