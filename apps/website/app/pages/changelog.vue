<script setup lang="ts">
import entries from "../../.generated/data/changelog.json";
useSeoMeta({ title: "Changelog", description: "Every Comforge package's changes, generated from the package changelogs and release records." });
const { site } = useSite();
const pkg = ref<string>("@comforge/cli");
const names = site.packages.map((p) => p.name);
const list = computed(() => entries.filter((e) => e.package === pkg.value));
const md = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/`([^`]+)`/g, "<code>$1</code>");
</script>

<template>
  <div class="mx-auto max-w-4xl px-4 py-12 sm:px-6">
    <p class="eyebrow">Changelog</p>
    <h1 class="mt-3 text-4xl font-bold tracking-tight text-highlighted">What changed, package by package.</h1>
    <p class="mt-4 text-muted">Generated from each package's <code>CHANGELOG.md</code>. A version marked “npm” has a release record with an npm pin in this repository.</p>
    <p class="mt-2 text-sm text-muted">The desktop application has its own versions and release notes: <NuxtLink to="/desktop#download" class="font-medium text-highlighted underline underline-offset-4">Desktop</NuxtLink>.</p>
    <div class="mt-8">
      <label for="pkg" class="text-sm font-medium">Package</label>
      <select id="pkg" v-model="pkg" class="ml-3 rounded-(--radius-group) border border-(--border-subtle) bg-default px-3 py-1.5 font-mono text-sm">
        <option v-for="n in names" :key="n" :value="n">{{ n }}</option>
      </select>
    </div>
    <ol class="mt-8 space-y-8" aria-live="polite">
      <li v-for="e in list" :key="e.version">
        <h2 :id="`${e.package}-${e.version}`" class="flex items-center gap-3 text-xl font-semibold">
          <span class="font-mono">{{ e.version }}</span>
          <UBadge v-if="e.released" color="success" variant="subtle" size="sm">npm</UBadge>
          <UBadge v-else color="neutral" variant="outline" size="sm">no release record here</UBadge>
        </h2>
        <ul class="mt-3 list-disc space-y-2 pl-5 text-sm">
          <!-- eslint-disable-next-line vue/no-v-html -->
          <li v-for="(it, i) in e.items" :key="i" v-html="md(it)" />
        </ul>
      </li>
    </ol>
  </div>
</template>
