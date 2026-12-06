<script setup lang="ts">
import data from "../../.generated/data/policy.json";

const selected = ref(data.scenarios[0]?.id ?? "");
const scenario = computed(() => data.scenarios.find((s) => s.id === selected.value) ?? data.scenarios[0]);
const tone: Record<string, { cls: string; label: string; icon: string }> = {
  allow: { cls: "text-success", label: "allow", icon: "i-lucide-circle-check" },
  deny: { cls: "text-error", label: "deny", icon: "i-lucide-circle-x" },
  insufficient_evidence: { cls: "text-warning", label: "insufficient evidence", icon: "i-lucide-circle-help" },
};
</script>

<template>
  <div class="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.2fr]" data-testid="policy-explorer">
    <fieldset class="min-w-0">
      <legend class="mb-3 text-sm font-medium">Choose an operation and the evidence observed</legend>
      <div class="space-y-2">
        <label v-for="s in data.scenarios" :key="s.id" class="flex cursor-pointer items-start gap-3 rounded-md border border-default p-3 text-sm has-[:checked]:border-(--ui-primary) has-[:checked]:bg-elevated has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-(--ui-primary)">
          <input v-model="selected" type="radio" name="policy-scenario" :value="s.id" class="mt-1 accent-(--ui-primary)">
          <span>
            <span class="block">{{ s.label }}</span>
            <span class="font-mono text-xs text-muted">{{ s.action }}</span>
          </span>
        </label>
      </div>
    </fieldset>
    <div v-if="scenario" class="min-w-0 space-y-4">
      <div class="rounded-lg border border-default p-5" aria-live="polite">
        <p class="text-xs uppercase tracking-wide text-muted">Policy decision</p>
        <Transition name="state" mode="out-in">
          <div :key="scenario.id">
            <p class="mt-2 flex items-center gap-2 text-2xl font-bold">
              <UIcon :name="tone[scenario.decision]?.icon ?? 'i-lucide-circle'" :class="tone[scenario.decision]?.cls" aria-hidden="true" />
              <span data-testid="policy-decision">{{ tone[scenario.decision]?.label ?? scenario.decision }}</span>
            </p>
            <ul v-if="scenario.reasons.length" class="mt-3 space-y-1 text-sm">
              <li v-for="r in scenario.reasons" :key="r.code"><code class="font-mono text-xs">{{ r.code }}</code> — {{ r.message }}</li>
            </ul>
            <p v-else class="mt-3 text-sm text-muted">Every rule of this decision is satisfied by the evidence. An allow answers only this decision: it is not an authorization to merge, release or deploy.</p>
          </div>
        </Transition>
      </div>
      <div>
        <p class="mb-1 text-xs text-muted">Evidence passed to <code class="font-mono">evaluateLifecycleAction</code></p>
        <pre class="max-h-72 overflow-auto rounded-lg bg-graphite-950 p-4 font-mono text-xs text-graphite-100" tabindex="0" aria-label="Evidence JSON">{{ JSON.stringify({ action: scenario.action, evidence: scenario.evidence }, null, 2) }}</pre>
      </div>
      <p class="text-xs text-muted">Decided at build time by {{ data.engine }} from the published <code>@comforge/core</code> package — the same function the CLI uses. Fixture commits are synthetic; nothing here touches a repository.</p>
    </div>
  </div>
</template>
