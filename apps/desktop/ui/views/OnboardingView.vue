<script setup lang="ts">
/**
 * Setting up one repository (issue #241): what is here, where to start, the coding agents, and a first
 * look. It works for a folder no dispatcher knows. The four stages show what the engine read, so coming
 * back later continues where the repository is, not where this window was. One button is the next step;
 * a write is only ever the plan on the screen, confirmed natively, and never a commit or a permission.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { guideActor } from "../actorSources.ts";
import { supportsAudits } from "../audits.ts";
import { useAudits } from "../auditStore.ts";
import ActorAvatar from "../components/ActorAvatar.vue";
import AppNotice from "../components/AppNotice.vue";
import EmptyState from "../components/EmptyState.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import StatusTag from "../components/StatusTag.vue";
import { copyText } from "../copy.ts";
import { clockTime } from "../model.ts";
import { leaveAtOnce } from "../motion.ts";
import {
  AGENTS,
  type Agent,
  answerTo,
  baseLabel,
  byKind,
  CLIENT_NOTE,
  grouped,
  incomplete,
  OBSERVATION,
  ONBOARDING_NEEDS,
  OPERATION,
  observationName,
  orientationText,
  PARTS,
  PATHS,
  type Profile,
  STAGE_STATE,
  STAGES,
  type StageId,
  shownStages,
  supportsOnboarding,
  terminalCommand,
  undecided,
  usesAgents,
  whyItFits,
} from "../onboarding.ts";
import { useOnboarding } from "../onboardingStore.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { RepositoryHandle } from "../types.ts";
import { findingsOf, health as healthOf } from "../workspace.ts";
import { localName, type Place, placeId, useWorkspace } from "../workspaceStore.ts";

const store = useDispatcher();
const bridge = useBridge();
const workspace = useWorkspace();
const onboarding = useOnboarding();
const audits = useAudits();

const place: Place = { key: store.route.repositoryKey ?? null, handle: store.route.repositoryKey ? null : (store.route.handle ?? null) };
const known = computed(() => workspace.of(place));
const setup = computed(() => onboarding.of(place));
const handle = ref<RepositoryHandle | null>(known.value.handle ?? workspace.localBy(place.handle));
const problem = ref<string | null>(null);
const ready = computed(() => supportsOnboarding(store.boot?.engine?.versions));
const back = () => store.go({ name: "repository", ...(place.key ? { repositoryKey: place.key } : { handle: place.handle ?? "" }) });

async function again() {
  if (setup.value.reading || setup.value.applying || !handle.value) return;
  await read();
  // The audit's record too: one that could not be read before may be there now.
  await workspace.look(place, handle.value.handle, supportsAudits(store.boot?.engine?.versions));
  looked.value = true;
}
const looked = ref(false);
async function read() {
  if (handle.value) await onboarding.inspect(place, handle.value.handle);
}
onMounted(async () => {
  if (!ready.value) return;
  try {
    if (place.key) handle.value = await bridge.repositoryOpen(place.key);
    else {
      await workspace.loadLocal(true);
      handle.value = workspace.localBy(place.handle) ?? handle.value;
    }
  } catch (error) {
    problem.value = (error as { message?: string }).message ?? "The repository could not be opened.";
  }
  if (!handle.value) {
    problem.value ??= "This folder is not open any more. Choose it again under Repositories.";
    return;
  }
  known.value.handle = handle.value;
  await read();
  await workspace.look(place, handle.value.handle, supportsAudits(store.boot?.engine?.versions));
  looked.value = true;
});

// ── The stages ──────────────────────────────────────────────────────────────────────────────
const inspection = computed(() => setup.value.inspection);
const at = computed(() => STAGES.findIndex((s) => s.id === setup.value.stage));
const stage = computed(() => STAGES[at.value] ?? STAGES[0]);
/** Read from the engine; Verify also needs the first look, which is a record of its own. */
const stages = computed(() => (inspection.value ? shownStages(inspection.value, setup.value.choices, { adds: plan.value ? adds.value : null, written: setup.value.written !== null }) : []));
const stateOf = (id: StageId) => stages.value.find((s) => s.id === id)?.state ?? "unknown";
const detailOf = (id: StageId) => stages.value.find((s) => s.id === id)?.detail ?? "";
async function open(id: StageId) {
  onboarding.go(place, id);
  await nextTick();
  document.getElementById("stage-title")?.focus({ preventScroll: true });
}
/**
 * The heading takes the focus after an answer, for the person who waited for it: where they went on to another
 * control, or to another repository, it stays with them.
 */
let here = true;
onBeforeUnmount(() => {
  here = false;
});
const waiting = () => {
  const from = document.activeElement;
  return async () => {
    await nextTick();
    const now = document.activeElement;
    if (here && (now === null || now === document.body || now === from)) document.getElementById("stage-title")?.focus();
  };
};
const actor = computed(() => guideActor({ id: `setup:${placeId(place)}`, activity: stage.value?.heading ?? "" }));

// ── Configure ───────────────────────────────────────────────────────────────────────────────
const choices = computed(() => setup.value.choices);
const lacking = computed(() => (choices.value ? incomplete(choices.value) : "The repository is still being read."));
const choose = (profile: Profile) => onboarding.choose(place, { profile });
const toggled = <T,>(list: readonly T[], item: T, on: unknown): T[] => (on === true ? [...list.filter((x) => x !== item), item] : list.filter((x) => x !== item));
const setAgent = (id: Agent, on: unknown) => choices.value && onboarding.choose(place, { agents: toggled(choices.value.agents, id, on) });
const setPart = (id: string, on: unknown) => choices.value && onboarding.choose(place, { capabilities: toggled(choices.value.capabilities, id, on) });
const plan = computed(() => setup.value.plan?.content ?? null);
const groups = computed(() => (plan.value ? byKind(plan.value) : []));
const adds = computed(() => plan.value?.operations.filter((o) => o.kind === "add").length ?? 0);
async function preview() {
  if (!handle.value) return;
  const answered = waiting();
  await onboarding.preview(place, handle.value.handle);
  // Dropped meanwhile by another choice: there is no answer to go to.
  if (setup.value.stage === "configure" && (setup.value.plan || setup.value.refused)) await answered();
}
async function apply() {
  if (!handle.value) return;
  const answered = waiting();
  await onboarding.apply(place, handle.value.handle);
  const stayed = !setup.value.moved || setup.value.stage === "configure";
  if (setup.value.written) await workspace.look(place, handle.value.handle, false);
  if (stayed) await answered();
}
const inTerminal = computed(() => (plan.value ? terminalCommand(plan.value) : null));
async function copyCommand() {
  if (inTerminal.value) await copyText(inTerminal.value, "Command", "Run it in a terminal in this checkout. It writes this plan and no other.");
}
/** Open for as long as the person has it open, whatever is in the field. */
const baseOpen = ref(setup.value.choices?.baseBranch ? true : undefined);
async function change() {
  onboarding.drop(place);
  await nextTick();
  document.getElementById("stage-title")?.focus();
}
// ── Connect ─────────────────────────────────────────────────────────────────────────────────
const agentRows = computed(() =>
  AGENTS.map((a) => {
    const of = (kind: string) => inspection.value?.observations.find((o) => o.kind === kind && o.id === a.id);
    return { ...a, agent: of("agent"), skills: of("skills") };
  }).filter((a) => a.agent && a.agent.reasonCode !== "NOT_SEEN"),
);
const tools = computed(() => (inspection.value?.observations ?? []).filter((o) => o.kind === "mcp" || o.kind === "hook"));
const startText = computed(() => (handle.value ? orientationText(handle.value.repository ?? localName(handle.value), inspection.value?.state, inspection.value?.program) : ""));
async function copy() {
  if (handle.value) await copyText(startText.value, "Start for an agent", "Paste it into your coding agent. It starts nothing and allows nothing.");
}

// ── Verify ──────────────────────────────────────────────────────────────────────────────────
const audit = computed(() => known.value.audit);
const auditWords = computed(() => {
  const a = audit.value;
  if (a === undefined) return looked.value ? "The record of audits could not be read. Read again, above, asks once more." : "Not read yet.";
  return a === null ? "This repository was not looked at yet." : healthOf({ audits: true, audit: a }).detail;
});
/** The same words as on the repository's own page: no report is never a clean one. */
const auditTag = computed(() => healthOf({ audits: true, audit: audit.value }).state ?? { text: "Not read", tone: "neutral" as const });
const auditing = ref(false);
const health = () => store.go({ name: "health", ...(place.key ? { repositoryKey: place.key } : { handle: place.handle ?? "" }) });
async function look() {
  if (auditing.value) return;
  auditing.value = true;
  await audits.show(place.key, place.key ? null : handle.value);
  auditing.value = false;
  // Gone elsewhere meanwhile: nothing is started for the person, and they are not brought back.
  if (store.route.name !== "onboarding" || audits.place !== placeId(place)) return;
  void audits.quick();
  health();
}

// ── The one next step ───────────────────────────────────────────────────────────────────────
interface Step {
  label: string;
  icon: string;
  act: () => unknown;
  off?: string | null;
  busy?: boolean;
}
const next = computed<Step | null>(() => {
  const s = setup.value;
  if (!inspection.value) return null;
  if (s.stage === "discover") return { label: "Choose where to start", icon: "i-lucide-arrow-right", act: () => open("configure") };
  if (s.stage === "configure") {
    if (plan.value && adds.value > 0) return { label: `Write ${adds.value} file${adds.value === 1 ? "" : "s"}…`, icon: "i-lucide-save", act: apply, busy: s.applying, off: undecided(plan.value) };
    if (plan.value || s.written) return { label: "Continue", icon: "i-lucide-arrow-right", act: () => open(choices.value && usesAgents(choices.value) ? "connect" : "verify") };
    return { label: "Preview the files", icon: "i-lucide-eye", act: preview, off: lacking.value, busy: s.planning };
  }
  if (s.stage === "connect")
    return { label: "Continue", icon: "i-lucide-arrow-right", act: () => open("verify") };
  if (audit.value === undefined || !supportsAudits(store.boot?.engine?.versions)) return null;
  const a = audit.value;
  if (a?.state === "running") return { label: "Watch the audit", icon: "i-lucide-arrow-right", act: health };
  return a?.current && a.hasReport
    ? { label: findingsOf(a) > 0 ? "Open the findings" : "Open the report", icon: "i-lucide-arrow-right", act: health }
    : { label: "Run a quick audit", icon: "i-lucide-scan-search", act: look, busy: auditing.value, off: audits.running || audits.elsewhere ? "Another audit is running." : null };
});
const said = ref("");
watch(
  () => [setup.value.planning, setup.value.applying, plan.value, setup.value.written] as const,
  ([planning, applying]) => {
    if (planning) said.value = "Making the plan";
    else if (applying) said.value = "Confirm in the system dialog. The files are written after that";
    else if (setup.value.written) said.value = `${setup.value.written.length} files were written`;
    else if (plan.value) said.value = `The plan is ready: ${adds.value} files would be written`;
    else said.value = "";
  },
);
</script>

<template>
  <UButton variant="ghost" color="neutral" size="sm" icon="i-lucide-arrow-left" class="back" @click="back">{{ handle ? localName(handle) : "Repository" }}</UButton>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Set up this repository</h1>
      <p v-if="handle" class="lead">{{ handle.repository ?? localName(handle) }} · {{ (inspection?.repository ?? handle).branch ?? "no branch" }} · <code>{{ (inspection?.repository ?? handle).head?.slice(0, 7) ?? "no commit" }}</code><template v-if="setup.readAt"> · read {{ clockTime(new Date(setup.readAt).toISOString()) }}</template></p>
    </div>
    <div v-if="ready && handle" class="bar">
      <UButton color="neutral" variant="outline" icon="i-lucide-refresh-cw" :loading="setup.reading" :aria-disabled="setup.reading || setup.applying" @click="again">Read again</UButton>
    </div>
  </div>

  <EmptyState v-if="!ready" :title="`This needs engine ${ONBOARDING_NEEDS.cli}`" body="The engine in this version of Studio sets up a repository in separate steps, under Governance." icon="i-lucide-shield-check">
    <UButton color="neutral" variant="outline" @click="store.go({ name: 'repository', ...(place.key ? { repositoryKey: place.key } : { handle: place.handle ?? '' }), query: 'governance:setup' })">Open Governance</UButton>
  </EmptyState>
  <AppNotice v-else-if="problem || (setup.problem && !inspection)" tone="error">{{ problem ?? setup.problem }}</AppNotice>
  <SkeletonRows v-else-if="!inspection" :rows="4" label="Reading the repository…" />

  <template v-else>
    <AppNotice v-if="setup.problem" tone="warn">It could not be read again: {{ setup.problem }} What is shown is from before.</AppNotice>
    <nav class="setup-stages" aria-label="Stages of the setup">
      <!-- The guide stands at the stage that is open. It travels only when the person moves; its place is a transform. -->
      <div class="setup-guide" :style="{ transform: `translateX(${at * 100}%)` }" aria-hidden="true"><ActorAvatar :actor="actor" :size="32" still /></div>
      <ol>
        <li v-for="s in STAGES" :key="s.id">
          <button type="button" class="setup-stage" :data-state="stateOf(s.id)" :aria-current="setup.stage === s.id ? 'step' : undefined" @click="open(s.id)">
            <Transition name="state" @leave="leaveAtOnce"><UIcon :key="stateOf(s.id)" :name="STAGE_STATE[stateOf(s.id)].icon" class="size-4" aria-hidden="true" /></Transition>
            <span>{{ s.name }}</span>
            <small>{{ STAGE_STATE[stateOf(s.id)].text }}</small>
          </button>
        </li>
      </ol>
    </nav>

    <!-- What a write did, or why it did not happen: at whichever stage the person is by then. -->
    <AppNotice v-if="setup.written">
      <strong>{{ setup.written.length }} file{{ setup.written.length === 1 ? "" : "s" }} written here.</strong> They are a local draft: review and commit them like any change. Comforge trusts them once the owner merged them to the base branch.
    </AppNotice>
    <AppNotice v-if="setup.refused" :tone="setup.refused.again ? 'warn' : 'error'">{{ setup.refused.text }}</AppNotice>

    <Transition name="panel" @leave="leaveAtOnce">
      <section :key="setup.stage" class="setup-panel" aria-labelledby="stage-title">
        <h2 id="stage-title" tabindex="-1">{{ setup.stage === "configure" && plan ? `The plan: ${adds === 0 ? "nothing to write" : `${adds} file${adds === 1 ? "" : "s"} to write`}` : stage?.heading }}</h2>

        <template v-if="setup.stage === 'discover'">
          <p class="muted">Read from files and Git on this computer. Nothing of the repository ran, and nothing was sent.</p>
          <AppNotice v-if="inspection.interrupted" tone="warn">An earlier setup stopped part-way. The next one first undoes what it wrote ({{ inspection.interrupted.files.join(", ") }}).</AppNotice>
          <div v-for="g in grouped(inspection.observations)" :key="g.name" class="setup-group">
            <h3>{{ g.name }}</h3>
            <div class="pref-group">
              <div v-for="o in g.items" :key="`${o.kind}:${o.id}`" class="pref-row">
                <div class="pref-text">
                  <span class="pref-label">{{ observationName(o) }}</span>
                  <span v-if="o.evidence.length || o.action" class="pref-description"><code v-if="o.evidence.length">{{ o.evidence.join(", ") }}</code><template v-if="o.evidence.length && o.action"> · </template>{{ o.action }}</span>
                </div>
                <StatusTag :label="OBSERVATION[o.status]" />
              </div>
            </div>
          </div>
          <details v-if="inspection.repository.ambiguity.length">
            <summary>What could not be told for certain</summary>
            <ul><li v-for="a in inspection.repository.ambiguity" :key="a">{{ a }}</li></ul>
          </details>
        </template>

        <template v-else-if="setup.stage === 'configure' && choices">
          <!-- While a plan is written and read again no choice is taken, so none can be made. -->
          <fieldset v-if="!plan" class="setup-form" :disabled="setup.applying">
            <p class="muted">Each path keeps what an earlier one set up, so you can go further later. Choosing one allows nothing.</p>
            <div class="setup-paths" role="radiogroup" aria-label="Where to start">
              <label v-for="p in PATHS" :key="p.id" class="setup-path" :data-on="choices.profile === p.id || undefined">
                <input type="radio" name="setup-path" class="sr-only" :value="p.id" :checked="choices.profile === p.id" @change="choose(p.id)" />
                <span class="setup-path-head"><UIcon :name="p.icon" class="size-4" aria-hidden="true" />{{ p.label }}<UBadge v-if="inspection.recommendation.profile === p.id" color="neutral" variant="outline" size="sm">Fits here</UBadge></span>
                <small>{{ p.summary }}</small>
              </label>
              <label class="setup-path" :data-on="choices.profile === 'custom' || undefined">
                <input type="radio" name="setup-path" class="sr-only" value="custom" :checked="choices.profile === 'custom'" @change="choose('custom')" />
                <span class="setup-path-head"><UIcon name="i-lucide-blocks" class="size-4" aria-hidden="true" />Custom</span>
                <small>Exactly the parts you select.</small>
              </label>
            </div>
            <p class="muted">Why it fits: {{ whyItFits(inspection) }}.</p>
            <fieldset v-if="choices.profile === 'custom'" class="setup-checks">
              <legend>Parts</legend>
              <UCheckbox v-for="p in PARTS" :key="p.id" :model-value="choices.capabilities.includes(p.id)" :label="p.label" @update:model-value="setPart(p.id, $event)" />
            </fieldset>
            <fieldset v-if="usesAgents(choices)" class="setup-checks">
              <legend>Coding agents that work here</legend>
              <UCheckbox v-for="a in AGENTS" :key="a.id" :model-value="choices.agents.includes(a.id)" :label="a.label" @update:model-value="setAgent(a.id, $event)" />
            </fieldset>
            <details :open="baseOpen" @toggle="baseOpen = ($event.target as HTMLDetailsElement).open">
              <summary>Base branch</summary>
              <label for="setup-base">Name it if the plan asks for it. Empty: as the repository says.</label>
              <UInput id="setup-base" :model-value="choices.baseBranch" class="w-full" spellcheck="false" @update:model-value="onboarding.choose(place, { baseBranch: String($event).trim() })" />
            </details>
          </fieldset>
          <template v-else>
            <p class="muted">{{ setup.applying ? "Confirm in the system dialog: the files are written after that." : "Nothing is written yet." }} Existing values, policies and edited files are kept.</p>
            <AppNotice v-if="plan.unresolved.length" tone="warn">
              <strong>Open questions</strong>
              <ul><li v-for="u in plan.unresolved" :key="u.id">{{ u.question }} {{ answerTo(u) }}</li></ul>
            </AppNotice>
            <div v-if="undecided(plan)" class="bar">
              <UButton color="neutral" variant="outline" icon="i-lucide-refresh-cw" :loading="setup.planning" @click="preview">Preview again</UButton>
            </div>
            <div v-for="g in groups" :key="g.kind" class="setup-group">
              <h3>{{ OPERATION[g.kind].heading }}</h3>
              <div class="list">
                <div v-for="o in g.items" :key="`${o.path}:${o.capability}`">
                  <code>{{ o.path }}</code>
                  <p class="setup-why">{{ o.rationale }}</p>
                  <p v-if="o.command && g.kind !== 'add'" class="muted"><code>{{ o.command }}</code></p>
                  <details v-if="o.diff?.text">
                    <summary>{{ o.kind === "add" ? "What is written" : "The difference" }}{{ o.diff.truncated ? " (the beginning)" : "" }}</summary>
                    <pre tabindex="0" :aria-label="`Lines of ${o.path}`">{{ o.diff.text }}</pre>
                  </details>
                </div>
              </div>
            </div>
            <details v-if="inTerminal && adds > 0">
              <summary>Write it from a terminal instead</summary>
              <p class="muted">The same plan, by its digest. Run it in this checkout with Comforge {{ plan.generator?.cli }}; it refuses if anything changed since.</p>
              <pre class="setup-orient" tabindex="0" aria-label="Command that writes this plan">{{ inTerminal }}</pre>
              <UButton color="neutral" variant="outline" icon="i-lucide-copy" @click="copyCommand">Copy the command</UButton>
            </details>
            <details>
              <summary>Left off, for you to add yourself</summary>
              <ul><li v-for="o in plan.optIns" :key="o.id">{{ o.label }}: <code>{{ o.command }}</code></li></ul>
            </details>
            <UButton color="neutral" variant="ghost" icon="i-lucide-arrow-left" :disabled="setup.applying" @click="change">Change the choices</UButton>
          </template>
        </template>

        <template v-else-if="setup.stage === 'connect'">
          <p class="muted"><template v-if="agentRows.length || stateOf('connect') === 'skipped'">{{ `${detailOf("connect")} ` }}</template>Each agent keeps its own permissions, and asks you itself before it trusts this project.</p>
          <div v-if="agentRows.length" class="pref-group">
            <div v-for="a in agentRows" :key="a.id" class="pref-row">
              <div class="pref-text">
                <span class="pref-label">{{ a.label }}</span>
                <span class="pref-description">{{ a.agent?.status === "detected" ? "Its files are in the repository." : "Installed on this computer; none of its files are here." }}<template v-if="a.skills?.action">{{ " Check with: " }}<code>{{ a.skills.action.replace(/^comforge /, `${inspection.program ?? "comforge"} `) }}</code></template><template v-if="CLIENT_NOTE[a.id] && a.skills?.reasonCode !== 'SKILLS_CURRENT'">{{ ` ${CLIENT_NOTE[a.id]}` }}</template></span>
              </div>
              <StatusTag :label="a.skills ? { ...OBSERVATION[a.skills.status], text: a.skills.reasonCode === 'SKILLS_CURRENT' ? 'Skills are current' : a.skills.reasonCode === 'SKILLS_EDITED' ? 'Skills, some edited by you' : a.skills.reasonCode === 'SKILLS_MISSING' ? 'No skills yet' : 'Some skills are missing or older' } : { text: 'No skills yet', tone: 'neutral' }" />
            </div>
          </div>
          <EmptyState v-else title="No coding agent was found" body="Choose one under Configure to give it Comforge's skills. Checks and audits work without one." icon="i-lucide-bot" />
          <h3>Tools</h3>
          <div class="pref-group">
            <div v-for="t in tools" :key="t.id" class="pref-row">
              <div class="pref-text">
                <span class="pref-label">{{ observationName(t) }}</span>
                <span class="pref-description">{{ t.kind === "hook" ? "Optional, and never part of a path: it is installed under Governance, after a preview of its own." : "Read-only: it searches decisions and reads state." }} {{ t.action }}</span>
              </div>
              <StatusTag :label="OBSERVATION[t.status]" />
            </div>
          </div>
          <h3>What an agent starts with</h3>
          <pre v-if="handle" class="setup-orient" tabindex="0" aria-label="Text for a coding agent">{{ startText }}</pre>
          <div class="bar">
            <UButton color="neutral" variant="outline" icon="i-lucide-copy" @click="copy">Copy for an agent</UButton>
          </div>
        </template>

        <template v-else-if="setup.stage === 'verify'">
          <div class="pref-group">
            <div class="pref-row">
              <div class="pref-text">
                <span class="pref-label">First look at this commit</span>
                <span class="pref-description">{{ auditWords }} A quick audit reads the commit with fixed checks. It runs no test and no build, and it gives no score. A deep one is asked for by itself, under Health.</span>
              </div>
              <StatusTag :label="auditTag" />
            </div>
            <div class="pref-row">
              <div class="pref-text">
                <span class="pref-label">Trusted base</span>
                <span class="pref-description">{{ detailOf("verify") }}</span>
              </div>
              <StatusTag :label="baseLabel(inspection)" />
            </div>
          </div>
          <p class="muted">An audit does not need the base branch, and it authorizes nothing. A finding can become a specification that you edit and publish yourself.</p>
        </template>

        <div class="setup-actions">
          <p v-if="next?.off" class="muted">{{ next.off }}</p>
          <UButton v-if="next" data-primary :icon="next.icon" :loading="next.busy" :disabled="Boolean(next.off) || next.busy" @click="next.act()">{{ next.label }}</UButton>
        </div>
        <p class="sr-only" aria-live="polite">{{ said }}</p>
      </section>
    </Transition>
  </template>
</template>

<style scoped>
.setup-stages { position: relative; padding-top: 2.75rem; margin-top: var(--desk-space-3); margin-bottom: var(--desk-space-4); }
.setup-stages ol { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-top: 1px solid var(--site-connector); }
/* One column wide, so that one step is 100% of itself, whatever the window's width is. */
.setup-guide { position: absolute; top: 0; left: 0; width: 25%; padding-left: var(--desk-space-2); transition: transform var(--motion-slow) var(--motion-ease-standard); }
.setup-stage { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; column-gap: var(--desk-space-2); width: 100%; min-height: 2.75rem; padding: var(--desk-space-2); border: 0; border-top: 2px solid transparent; background: none; color: var(--ui-text-toned); font: inherit; text-align: left; cursor: pointer; }
.setup-stage small { grid-column: 2; color: var(--ui-text-toned); }
.setup-stage[aria-current="step"] { border-top-color: var(--ui-primary); color: var(--ui-text-highlighted); font-weight: 600; }
.setup-stage[data-state="done"] .iconify { color: var(--ui-success); }
.setup-panel, .setup-form { display: grid; gap: var(--desk-space-3); }
.setup-form { margin: 0; padding: 0; border: 0; min-width: 0; }
.setup-form > p { margin: 0; }
.setup-panel > :is(h2, h3, p), .setup-group > h3 { margin: 0; }
#stage-title { width: fit-content; }
.setup-why { margin: var(--desk-space-1) 0; color: var(--ui-text-toned); font-size: var(--desk-text-meta); }
.setup-group { display: grid; gap: var(--desk-space-2); }
.setup-paths { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: var(--desk-space-3); }
.setup-path { display: grid; align-content: start; gap: var(--desk-space-2); padding: var(--desk-space-3); border: 1px solid var(--ui-border-accented); border-radius: var(--radius-group); cursor: pointer; transition: border-color var(--motion-fast) var(--motion-ease-standard); }
.setup-path small { color: var(--ui-text-toned); }
.setup-path[data-on] { border-color: var(--ui-primary); outline: 1px solid var(--ui-primary); }
.setup-path:focus-within { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
.setup-path-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--desk-space-2); font-weight: 600; color: var(--ui-text-highlighted); }
.setup-checks { display: flex; flex-wrap: wrap; gap: var(--desk-space-2) var(--desk-space-4); margin: 0; padding: 0; border: 0; }
.setup-checks legend { margin-bottom: var(--desk-space-1); font-weight: 600; }
.setup-orient { white-space: pre-wrap; }
.setup-panel code { overflow-wrap: anywhere; }
/* The next step stays in reach under a long list. */
.setup-actions { position: sticky; bottom: 0; padding: var(--desk-space-3) 0; background: var(--desk-sheet); display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: var(--desk-space-3); }
</style>
