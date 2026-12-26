<script setup lang="ts">
/**
 * One finding with everything needed to judge it (issue #223): where it is, the lines, what found it and
 * how sure that is, what to do. From here it can be copied as evidence or drafted as a specification;
 * neither writes to the repository, and copying starts no agent.
 */
import { computed } from "vue";
import { findingActor } from "../../actorSources.ts";
import ActorAvatar from "../../components/ActorAvatar.vue";
import StatusTag from "../../components/StatusTag.vue";
import { ASSURANCE, checkName, type Evidence, type Finding, notSelectable, place, type Run, scopeName, severityLabel } from "../../audits.ts";
import { useAudits } from "../../auditStore.ts";
import { copyText } from "../../copy.ts";
import { findingText, withoutHome } from "../../evidenceText.ts";

const props = defineProps<{ finding: Finding; run: Run; evidence: Evidence[]; lead?: boolean; beside?: number }>();
const emit = defineEmits<{ draft: [] }>();
// What found it (#227): a fixed check, or an agent's report. The evidence is personified, never a diagnosis.
const finder = computed(() => findingActor({ fingerprint: props.finding.fingerprint, assurance: props.finding.assurance, check: checkName(props.finding.checkId) }, { commit: props.run.commit, current: props.run.current }));
const refusal = computed(() => notSelectable(props.finding));
const copy = () =>
  copyText(withoutHome(findingText(props.finding, props.run, props.evidence), useAudits().folder), "Evidence", `${props.evidence[0]?.path ?? checkName(props.finding.checkId)} at ${props.run.commit.slice(0, 12)}`);
</script>

<template>
  <section class="finding-inspector" aria-labelledby="finding-inspector-title">
    <div class="finding-inspector-head">
      <StatusTag :label="severityLabel(finding.severity)" still />
      <small>{{ scopeName(finding.scope) }}</small>
    </div>
    <h3 id="finding-inspector-title" tabindex="-1">{{ finding.title }}</h3>
    <p>{{ finding.explanation }}</p>
    <div v-for="e in evidence" :key="e.id" class="finding-evidence">
      <code>{{ place(e) ?? checkName(e.adapterId) }}</code>
      <pre v-if="e.excerpt" class="code-surface">{{ e.excerpt }}</pre>
      <small v-else-if="e.redacted" class="muted">The lines are not shown: they may hold a credential.</small>
    </div>
    <p><strong>Suggested change.</strong> {{ finding.remediation }}</p>
    <div class="bar">
      <UButton size="sm" :color="lead ? 'primary' : 'neutral'" :variant="lead ? 'solid' : 'outline'" icon="i-lucide-file-text" :disabled="refusal !== null" :title="refusal ?? undefined" @click="emit('draft')">Draft specification</UButton>
      <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-copy" @click="copy">Copy evidence</UButton>
    </div>
    <p v-if="refusal" class="pref-note">{{ refusal }}</p>
    <p v-else-if="beside" class="pref-note">One draft with the {{ beside }} other finding{{ beside === 1 ? "" : "s" }} you selected in the list.</p>
    <dl class="facts">
      <dt>Found by</dt>
      <dd class="agent-line"><ActorAvatar :actor="finder" :size="18" still />{{ finder.who }} · {{ checkName(finding.checkId) }} · {{ ASSURANCE[finding.assurance].label.text }}</dd>
      <dt>Commit</dt>
      <dd><code>{{ run.commit.slice(0, 12) }}</code><template v-if="!run.current"> · not the newest</template></dd>
      <dt>Rule</dt>
      <dd><code>{{ finding.ruleId }}</code></dd>
    </dl>
    <small class="muted">{{ ASSURANCE[finding.assurance].detail }}<template v-if="finding.confidence"> Confidence: {{ finding.confidence }}.</template></small>
  </section>
</template>
