<script setup lang="ts">
/**
 * What different agents share, and what each keeps to itself (#203, #227 R3). Three roles, each with the
 * face of who takes it; where each record of the work lives; and what is configured per client and
 * never shared. The hero's scene draws the repository and links each record to its chapter, and the
 * recorded relay under this draws the paths: this says only what neither does.
 *
 * A role is not a runner: planning, building and reviewing are roles; the faces are the runner
 * identities Comforge Studio knows (utils/agentIdentity.ts), shown neutral and unlit, because this
 * is a map, not a record of activity. No client named here is a claim about its verification.
 *
 * Static and server-rendered (`hydrate-never`): nothing moves.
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
    <p class="mt-6 text-toned"><span class="font-semibold text-highlighted">In your repository:</span> {{ SHARED.kept }}</p>
    <p class="mt-4 flex items-start gap-2 text-sm text-toned" data-testid="per-client">
      <UIcon name="i-lucide-lock" class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span><span class="font-semibold text-highlighted">{{ SHARED.own.label }}</span> {{ SHARED.own.detail }}</span>
    </p>
  </nav>
</template>

<style scoped>
.role { display: flex; flex-direction: column; align-items: center; text-align: center; }
</style>
