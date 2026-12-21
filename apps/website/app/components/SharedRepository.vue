<script setup lang="ts">
/**
 * What different agents share, and what each keeps to itself (#203, revision 1; it replaces the
 * constellation of #165). Three roles, each with the face of who takes it, joined to one
 * repository: the records every session and every supported client reuses, each a link to the
 * chapter that shows it recorded. Beside them, what is configured per client and never shared.
 *
 * A role is not a runner: planning, building and reviewing are roles; the faces are the runner
 * identities Comforge Studio knows (utils/agentIdentity.ts), shown neutral and unlit, because this
 * is a map, not a record of activity. No client named here is a claim about its verification:
 * the chapter's client paths state that for each.
 *
 * Static and server-rendered (`hydrate-never`): links and geometry, nothing moves.
 */
import { identity } from "~/utils/agentIdentity";
import { SHARED } from "~/utils/connected";

const faces = (ids: readonly string[]) => ids.map((id) => identity(id));
</script>

<template>
  <nav class="shared" aria-label="What agents share through your repository" data-testid="shared-repository">
    <ul class="roles grid gap-4 sm:grid-cols-3" aria-label="Roles">
      <li v-for="r in SHARED.roles" :key="r.role" class="role">
        <span class="flex items-center gap-1" aria-hidden="true">
          <AgentAvatar v-for="f in faces(r.runners)" :key="f.id ?? f.name" :identity="f" :size="r.runners.length > 1 ? 32 : 44" />
        </span>
        <span class="mt-2 block font-semibold text-highlighted">{{ r.role }}</span>
        <span class="block text-sm text-toned">{{ r.who }}</span>
      </li>
    </ul>
    <!-- Every path ends at the repository, never at another client. -->
    <svg class="links" viewBox="0 0 300 40" preserveAspectRatio="none" aria-hidden="true">
      <path d="M50 0V20H150M250 0V20H150M150 0V40" fill="none" stroke="var(--site-connector)" vector-effect="non-scaling-stroke" />
    </svg>
    <div class="repository plate p-5 sm:p-6">
      <p class="flex items-center gap-2 font-mono text-sm font-semibold text-highlighted">
        <UIcon name="i-lucide-folder-git-2" class="size-5" aria-hidden="true" />your repository
      </p>
      <ul class="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2" aria-label="Reused by every session">
        <li v-for="x in SHARED.reused" :key="x.label">
          <NuxtLink :to="x.to" class="group flex min-h-11 items-start gap-3 rounded-(--ui-radius) focus-visible:outline-2 focus-visible:outline-(--ui-primary)">
            <UIcon :name="x.icon" class="mt-0.5 size-5 shrink-0 text-toned" aria-hidden="true" />
            <span><span class="font-semibold text-highlighted underline-offset-4 group-hover:underline">{{ x.label }}</span><span class="block text-sm text-toned">{{ x.detail }}</span></span>
          </NuxtLink>
        </li>
      </ul>
    </div>
    <p class="mt-4 flex items-start gap-2 text-sm text-toned" data-testid="per-client">
      <UIcon name="i-lucide-lock" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span><span class="font-semibold text-highlighted">{{ SHARED.own.label }}</span> {{ SHARED.own.detail }}</span>
    </p>
  </nav>
</template>

<style scoped>
.links { display: block; width: 100%; height: 2.5rem; }
@media (max-width: 639px) { .links { display: none; } }
.role { display: flex; flex-direction: column; align-items: center; text-align: center; }
</style>
