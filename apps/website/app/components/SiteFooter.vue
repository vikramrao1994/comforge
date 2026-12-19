<script setup lang="ts">
const { repository, shortCommit, commit, site } = useSite();
</script>

<template>
  <footer class="mt-24 border-t border-default">
    <div class="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
      <div class="space-y-3">
        <SiteLogo />
        <p class="text-sm text-muted">Open source under Apache-2.0. Every fact on this site is generated from the repository at build time.</p>
      </div>
      <nav aria-label="Product">
        <h2 class="text-sm font-semibold">Product</h2>
        <ul class="mt-3 space-y-2 text-sm text-muted">
          <li><NuxtLink to="/workflows" class="hover:text-highlighted">Workflows</NuxtLink></li>
          <li><NuxtLink to="/desktop" class="hover:text-highlighted">Desktop preview</NuxtLink></li>
          <li><NuxtLink to="/start" class="hover:text-highlighted">Setup prompt</NuxtLink></li>
          <li><NuxtLink to="/docs/getting-started/quickstart-cli" class="hover:text-highlighted">Quickstart</NuxtLink></li>
          <li><NuxtLink to="/integrations" class="hover:text-highlighted">Integrations</NuxtLink></li>
          <li><NuxtLink to="/showcase" class="hover:text-highlighted">Showcase</NuxtLink></li>
        </ul>
      </nav>
      <nav aria-label="Project">
        <h2 class="text-sm font-semibold">Project</h2>
        <ul class="mt-3 space-y-2 text-sm text-muted">
          <li><NuxtLink to="/benchmarks" class="hover:text-highlighted">Benchmarks</NuxtLink></li>
          <li><NuxtLink to="/compare" class="hover:text-highlighted">Compare</NuxtLink></li>
          <li><NuxtLink to="/architecture" class="hover:text-highlighted">Architecture</NuxtLink></li>
          <li><NuxtLink to="/security" class="hover:text-highlighted">Security</NuxtLink></li>
          <li><NuxtLink to="/changelog" class="hover:text-highlighted">Changelog</NuxtLink></li>
          <li><NuxtLink to="/docs/contributing/contributing" class="hover:text-highlighted">Contributing</NuxtLink></li>
        </ul>
      </nav>
      <div class="text-sm text-muted">
        <h2 class="text-sm font-semibold text-default">Build</h2>
        <p class="mt-3">
          Generated from
          <a :href="`${repository}/tree/${commit}`" class="font-mono underline underline-offset-2 hover:text-highlighted">{{ shortCommit }}</a>
          <span v-if="site.generatedFrom.commitDate"> ({{ site.generatedFrom.commitDate }})</span>.
        </p>
        <p class="mt-2"><a :href="repository" class="underline underline-offset-2 hover:text-highlighted">Source on GitHub</a></p>
      </div>
    </div>
  </footer>
</template>
