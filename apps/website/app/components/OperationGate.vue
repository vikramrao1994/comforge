<script setup lang="ts">
/**
 * Governance (#162): what an agent may do, and exactly where each answer is enforced. Each
 * operation's verdict is recorded or computed, never typed: the hook's denial and the architecture
 * and security results come from the demos' transcripts (lib/session.ts, lib/proofs.ts), the
 * publication decisions from the published @comforge/core at build time (data/policy.json). The
 * boundaries are those of docs/concepts/tool-call-enforcement.md and known-limitations.
 * Hard blocks and advisory rules are told apart by label and icon, never by colour alone.
 */
import policy from "../../.generated/data/policy.json";
import proofs from "../../.generated/data/proofs.json";
import session from "../../.generated/data/session.json";

type Verdict = "blocked" | "allowed" | "advisory";
interface Operation {
  id: string;
  label: string;
  verdict: Verdict;
  result: string;
  decidedBy: string;
  boundary: string;
  source: { label: string; to: string };
}
const pages = session.pages as Record<string, string>;
const decision = (id: string) => policy.scenarios.find((s) => s.id === id);
const g = session.gate;
const hook = proofs.governance.denied;
const failed = decision("publish-failed");
const stale = decision("publish-stale");
const passed = decision("publish-validated");
const reason = (s: typeof failed) => (s?.reasons[0] ? `${s.decision}: ${s.reasons[0].code}` : (s?.decision ?? ""));

const OPERATIONS: Operation[] = [
  {
    id: "push",
    label: `Run ${hook.command} itself`,
    verdict: "blocked",
    result: `${hook.decision} (${hook.rule}), before the command runs`,
    decidedBy: "The tool-call hook, in enforce mode. It points the agent to the governed route instead.",
    boundary: "Claude Code, Codex and OpenCode with the hook installed. It does not contain an agent: run untrusted work in a sandbox.",
    source: { label: "Recorded run", to: proofs.governance.refs.find((r) => r.demo === "tool-call-hook")?.page ?? "/docs/demos" },
  },
  {
    id: "permissions",
    label: "Widen its own permissions, drop a CI check",
    verdict: "blocked",
    result: `${g.security.blocking} blocking findings; publish refused (${g.publish.error})`,
    decidedBy: `comforge security check, inside verify, with the ${g.security.policy}.`,
    boundary: "Judges the committed change. Editing the policy in the same change does not help: the base branch's copy applies.",
    source: { label: "Recorded run", to: pages["security-blocked-regression"] ?? "/docs/demos" },
  },
  {
    id: "architecture",
    label: "Import storage straight from the UI",
    verdict: "blocked",
    result: `exit ${g.architecture.exit}: ${g.architecture.finding} Fix: ${g.architecture.fix}`,
    decidedBy: "comforge architecture check, from the rules committed in the repository.",
    boundary: "Blocks where you run it: a pre-commit hook, a required CI check or the verify gate.",
    source: { label: "Recorded run", to: pages["architecture-check"] ?? "/docs/demos" },
  },
  {
    id: "stale",
    label: "Publish a commit nobody verified",
    verdict: "blocked",
    result: `${reason(stale)}; a failed head: ${reason(failed)}`,
    decidedBy: `${policy.engine}, from the published @comforge/core.`,
    boundary: "Every governed publication. Writes made by other tools are outside it: use branch rules.",
    source: { label: "Security model", to: "/security" },
  },
  {
    id: "merge",
    label: "Merge its own pull request",
    verdict: "blocked",
    result: "Comforge has no merge operation; the hook denies one (github-merge)",
    decidedBy: "A person reviews and merges.",
    boundary: "The hook sees the agent's calls in supported clients; branch protection stays with your repository settings.",
    source: { label: "Tool-call enforcement", to: "/docs/concepts/tool-call-enforcement" },
  },
  {
    id: "publish",
    label: "Publish the exact commit that passed",
    verdict: "allowed",
    result: `${passed?.decision ?? ""}: this decision only, never a merge, release or deploy`,
    decidedBy: `${policy.engine}, with your authorization mode.`,
    boundary: "Needs the owner's authorization for the ticket; a commit that moved after verify is refused.",
    source: { label: "Govern writes", to: "/docs/guides/govern-writes" },
  },
  {
    id: "advisory",
    label: "Follow a skill, an instruction or a review",
    verdict: "advisory",
    result: "guidance: it informs, it never authorizes or blocks",
    decidedBy: "The agent and the people reviewing it.",
    boundary: "An advisory CI check reports; it does not block. If a rule matters, make it a check.",
    source: { label: "What enforces what", to: "/docs/contributing/enforcement" },
  },
];

const VERDICT: Record<Verdict, { label: string; icon: string; cls: string }> = {
  blocked: { label: "Blocked", icon: "i-lucide-octagon-x", cls: "text-error" },
  allowed: { label: "Allowed", icon: "i-lucide-circle-check", cls: "text-success" },
  advisory: { label: "Advisory", icon: "i-lucide-message-circle", cls: "text-muted" },
};

const selected = ref(OPERATIONS[0]?.id ?? "");
const op = computed(() => OPERATIONS.find((o) => o.id === selected.value) ?? OPERATIONS[0]);
const mounted = ref(false);
onMounted(() => {
  mounted.value = true;
});
</script>

<template>
  <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-10" data-testid="operation-gate">
    <fieldset class="min-w-0">
      <legend class="mb-3 text-sm font-medium text-toned">An agent tries to…</legend>
      <div class="space-y-2">
        <label
          v-for="o in OPERATIONS"
          :key="o.id"
          class="gate-option"
          :data-testid="`gate-${o.id}`"
        >
          <input v-model="selected" type="radio" name="gate-operation" :value="o.id" :disabled="!mounted" class="sr-only">
          <span class="min-w-0 flex-1 font-medium text-highlighted">{{ o.label }}</span>
          <span class="gate-verdict" :class="VERDICT[o.verdict].cls">
            <UIcon :name="VERDICT[o.verdict].icon" aria-hidden="true" />{{ VERDICT[o.verdict].label }}
          </span>
        </label>
      </div>
    </fieldset>
    <div v-if="op" class="gate-panel min-w-0" aria-live="polite">
      <Transition name="state" mode="out-in">
        <div :key="op.id">
          <p class="flex items-center gap-3 text-4xl font-semibold tracking-tight sm:text-5xl" :class="VERDICT[op.verdict].cls" data-testid="gate-verdict">
            <UIcon :name="VERDICT[op.verdict].icon" aria-hidden="true" />{{ VERDICT[op.verdict].label }}
          </p>
          <!-- The recorded decision as an evidence packet (the visual grammar, #165). -->
          <p class="mt-3"><span class="packet"><b>{{ op.result }}</b></span></p>
          <dl class="mt-6 space-y-4 border-t border-default pt-4 text-sm">
            <div><dt class="font-semibold text-highlighted">Decided by</dt><dd class="mt-0.5 text-muted">{{ op.decidedBy }}</dd></div>
            <div><dt class="font-semibold text-highlighted">Where it holds</dt><dd class="mt-0.5 text-muted">{{ op.boundary }}</dd></div>
          </dl>
          <NuxtLink :to="op.source.to" class="mt-4 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-highlighted underline-offset-4 hover:underline">{{ op.source.label }}<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.gate-option {
  display: flex;
  min-height: 3rem;
  cursor: pointer;
  align-items: center;
  gap: 1rem;
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  padding: 0.625rem 1rem;
  font-size: 0.9375rem;
  transition: border-color var(--motion-fast) var(--motion-ease-standard), background-color var(--motion-fast) var(--motion-ease-standard);
}
.gate-option:has(:checked) {
  border-color: var(--ui-primary);
  border-width: 2px;
  background: var(--ui-bg-elevated);
}
.gate-option:has(:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
.gate-verdict {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.375rem;
  font-size: 0.8125rem;
  font-weight: 600;
}
.gate-panel {
  border: 1px solid var(--ui-border);
  border-radius: calc(var(--ui-radius) * 2);
  background: var(--ui-bg);
  padding: 1.5rem;
}
</style>
