<script setup lang="ts">
/**
 * New specification: write it, review exactly what GitHub will receive, publish it, then attach
 * files to the published issue. The pinned engine's `spec publish` decides everything that
 * matters (the repository's ticket pattern, the capability, the digest, whether it already
 * exists); the native side confirms each write with the engine's facts. Publishing authorizes
 * nothing, and a lost answer is never sent again: the next dry run finds what GitHub has.
 */
import { computed, nextTick, onMounted, reactive, ref, watch } from "vue";
import FlowStepper, { type FlowStep } from "../components/FlowStepper.vue";
import CopyForAgent from "../components/CopyForAgent.vue";
import MarkdownView from "../components/MarkdownView.vue";
import StateBanner from "../components/StateBanner.vue";
import { isNativeError, type Json } from "../bridge.ts";
import { implementationPrompt, type PromptClient } from "../evidenceText.ts";
import { useFeedback } from "../feedback.ts";
import {
  bytesText,
  clearDraft,
  emptyDraft,
  type FieldErrors,
  isDirty,
  loadDraft,
  publishedWords,
  refusalWords,
  type SpecDraft,
  saveDraft,
  type Stage,
  TEMPLATES,
  type TemplateId,
  validateDraft,
} from "../spec.ts";
import { useBridge, useDispatcher } from "../store.ts";
import type { ArtifactPlanFile, PickedFile, SpecPlan } from "../types.ts";

const store = useDispatcher();
const bridge = useBridge();
const feedback = useFeedback();

const recovered = loadDraft();
const draft = reactive<SpecDraft>(recovered ?? emptyDraft());
// Written a moment ago on another screen is not "back".
const restored = ref(recovered !== null && isDirty(recovered) && store.route.query !== "written");
/** When the draft was last kept on this computer (not part of the watched draft itself). */
const savedAt = ref<string | null>(recovered?.savedAt ?? null);
const stage = ref<Stage>({ name: "edit" });
const errors = ref<FieldErrors>({});
const tried = ref(false);
const problem = ref<{ headline: string; why: string | null; code: string | null } | null>(null);
const pane = ref<"write" | "preview">("write");
const files = ref<PickedFile[]>([]);
const refusedFiles = ref<string[]>([]);
const envelopeText = ref("");
const working = ref(false);
/** The handle of the repository the review was made in (published issue lives there). */
const handle = ref<string | null>(null);

const repositories = computed(() =>
  Object.entries(store.config?.config?.repositories ?? {}).map(([key, r]) => ({ label: r.repository, value: key })),
);
const repositoryName = computed(() => repositories.value.find((r) => r.value === draft.repositoryKey)?.label ?? null);
const TEMPLATE_ITEMS = (Object.keys(TEMPLATES) as TemplateId[]).map((value) => ({ value, label: TEMPLATES[value].label }));
const PURPOSES = [
  { value: "input", label: "Input (mockups, scope, data the work starts from)" },
  { value: "evidence", label: "Evidence (screenshots, logs, measurements)" },
  { value: "reference", label: "Reference (background material)" },
];

onMounted(() => {
  // Never for a draft that was written from another repository: it would be published to the wrong one.
  if (!draft.repositoryKey && !draft.repositoryName && !draft.commit && repositories.value.length === 1) draft.repositoryKey = repositories.value[0]?.value ?? null;
});
// The draft is kept on this computer as it is typed: a closed window or a refused publication loses nothing.
watch(
  draft,
  () => {
    if (stage.value.name === "edit" || stage.value.name === "stale") savedAt.value = saveDraft({ ...draft }).savedAt;
    if (tried.value) errors.value = validateDraft(draft);
  },
  { deep: true },
);
function chooseTemplate(next: TemplateId) {
  // Only an untouched body follows the template; the person's own text is never replaced.
  if (draft.body === TEMPLATES[draft.template].body || !draft.body.trim()) draft.body = TEMPLATES[next].body;
  draft.template = next;
}

/** The draft for the person's own agent (issue #223): it needs no route, no account and no publication. */
const prompt = (client: PromptClient) =>
  implementationPrompt({ client, repository: draft.repositoryName ?? repositoryName.value ?? "this repository", commit: draft.commit ?? null, ticket: draft.ticket.trim(), title: draft.title.trim() || "Untitled", body: draft.body });

const steps = computed<FlowStep[]>(() => {
  const n = stage.value.name;
  const published = n === "published";
  return [
    { name: "Write", state: n === "edit" || n === "checking" || n === "stale" ? "current" : "done" },
    { name: "Review", state: n === "review" ? "current" : published || n === "publishing" || n === "unknown" ? "done" : "todo" },
    { name: "Publish", state: published ? "done" : n === "publishing" || n === "unknown" ? "current" : "todo" },
    { name: "Attach files", state: attachStage.value.name === "attached" ? "done" : published ? "current" : "todo" },
  ];
});

function fail(error: unknown, fallback: string) {
  const e = isNativeError(error) ? error : { code: "unexpected", message: String(error), detail: {} };
  problem.value = { headline: fallback, why: refusalWords(e.code) ?? e.message, code: e.code };
  return e;
}

async function review() {
  tried.value = true;
  errors.value = validateDraft(draft);
  if (Object.keys(errors.value).length) {
    await nextTick();
    document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
    return;
  }
  if (working.value || store.busy) return;
  working.value = true;
  problem.value = null;
  stage.value = { name: "checking" };
  try {
    const opened = await bridge.repositoryOpen(draft.repositoryKey as string);
    handle.value = opened.handle;
    const r = (await bridge.repositoryPreview(opened.handle, "spec", specParams())) as { preview: SpecPlan; plan: { planId: string; digest: string } };
    if (r.preview.action === "replayed" && r.preview.issueNumber) {
      settlePublished(r.preview.issueNumber, true, r.preview.ticket, r.preview.digest);
      return;
    }
    stage.value = { name: "review", plan: r.preview, planId: r.plan.planId, digest: r.plan.digest };
    envelopeText.value = "";
    await nextTick();
    document.getElementById("review-title")?.focus();
  } catch (error) {
    fail(error, "The specification cannot be published as it is");
    stage.value = { name: "edit" };
  } finally {
    working.value = false;
  }
}
const specParams = (): Json => ({
  ticket: draft.ticket.trim(),
  title: draft.title.trim(),
  body: draft.body,
  ...(draft.replaceIssue ? { issue: draft.replaceIssue } : {}),
});

const envelope = computed<{ value: Json | null; error: string | null }>(() => {
  const text = envelopeText.value.trim();
  if (!text) return { value: null, error: null };
  try {
    const v: unknown = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? { value: v as Json, error: null } : { value: null, error: "A grant is a JSON object." };
  } catch {
    return { value: null, error: "That is not JSON. Paste the signed grant as the owner sent it." };
  }
});

async function publish() {
  const s = stage.value;
  if (s.name !== "review" || working.value || store.busy) return;
  if (s.plan.grantTemplate && !envelope.value.value) {
    problem.value = { headline: "The owner's signed grant is needed", why: refusalWords("authorization-required"), code: "authorization-required" };
    return;
  }
  working.value = true;
  problem.value = null;
  stage.value = { name: "publishing", plan: s.plan };
  const op = `spec:${s.plan.ticket}:${s.plan.digest}`;
  feedback.notify({ op, tone: "info", pending: true, title: `Publishing ${s.plan.ticket}…`, detail: "Waiting for GitHub to answer." });
  try {
    const done = (await bridge.repositoryApply(s.planId, s.digest, envelope.value.value ?? undefined)) as { applied: SpecPlan; replayed: boolean };
    const issue = done.applied.issueNumber;
    if (!issue) throw { code: "engine-failed", message: "the engine did not name the published issue", detail: {} };
    feedback.dismiss(op);
    settlePublished(issue, done.applied.action === "replayed" || done.replayed, s.plan.ticket, s.plan.digest);
  } catch (error) {
    const e = isNativeError(error) ? error : null;
    if (e?.code === "cancelled") {
      feedback.dismiss(op);
      stage.value = { name: "edit" };
      problem.value = null;
      feedback.notify({ tone: "info", title: "Nothing was published", detail: "Your draft is kept. Review it again to publish." });
    } else if (e?.code === "engine-timeout" || e?.code === "engine-lost") {
      stage.value = { name: "unknown", ticket: s.plan.ticket };
      feedback.notify({ op, tone: "error", title: "Publication outcome unknown", detail: "It is not sent again. Check what GitHub has.", action: { label: "Open", target: { name: "new" } } });
    } else {
      feedback.dismiss(op);
      fail(error, "Nothing was published");
      stage.value = e && ["plan-stale", "plan-expired", "plan-unknown"].includes(e.code) ? { name: "stale", reason: refusalWords(e.code) ?? e.message } : { name: "edit" };
    }
  } finally {
    working.value = false;
  }
}

function settlePublished(issue: number, replayed: boolean, ticket: string, digest: string) {
  stage.value = { name: "published", issue, replayed, ticket, digest };
  const words = publishedWords(replayed ? "replayed" : draft.replaceIssue ? "update" : "create", issue);
  feedback.notify({ key: `spec:${ticket}`, tone: "ok", title: words.title, detail: words.detail });
  const at = new Date().toISOString();
  feedback.record([{ id: `spec:${ticket}:${digest}`, at, tone: "ok", kind: "info", title: words.title, detail: `${repositoryName.value ?? ""} · ${ticket}`, target: null, source: "window" }]);
  clearDraft();
}

/** After a lost answer: ask GitHub (a fresh dry run). Found → published; absent → review again. */
async function reconcile() {
  if (working.value) return;
  await review();
}

// ── Attachments: their own plan, after the issue exists ────────────────────────────────────
type AttachStage =
  | { name: "none" }
  | { name: "review"; planId: string; digest: string; files: ArtifactPlanFile[]; grantTemplate: Json | null; grantUnavailable: string | null }
  | { name: "attaching" }
  | { name: "attached"; replayed: boolean }
  | { name: "unknown" }
  | { name: "failed"; why: string };
const attachStage = ref<AttachStage>({ name: "none" });
// The owner's signed grant for one attachment batch (owner-grant repositories): pasted JSON,
// parsed here only to say whether it is JSON; the engine verifies the signature and the batch.
const attachEnvelopeText = ref("");
const attachEnvelope = computed<{ value: Json | null; error: string | null }>(() => {
  const text = attachEnvelopeText.value.trim();
  if (!text) return { value: null, error: null };
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? { value: v as Json, error: null } : { value: null, error: "A grant is a JSON object." };
  } catch {
    return { value: null, error: "This is not JSON: paste the signed grant as the owner's tool printed it." };
  }
});

async function addFiles() {
  if (working.value) return;
  try {
    const picked = await bridge.artifactPick();
    const known = new Set(files.value.map((f) => f.handle));
    files.value = [...files.value, ...picked.files.filter((f) => !known.has(f.handle))].slice(0, 10);
    refusedFiles.value = picked.refused.map((r) => r.message);
  } catch (error) {
    if (!(isNativeError(error) && error.code === "cancelled")) fail(error, "Those files cannot be attached");
  }
}
function removeFile(h: string) {
  files.value = files.value.filter((f) => f.handle !== h);
}
const issueNumber = computed(() => (stage.value.name === "published" ? stage.value.issue : null));

async function reviewAttachments() {
  if (!issueNumber.value || !handle.value || !files.value.length || working.value) return;
  working.value = true;
  problem.value = null;
  try {
    const r = (await bridge.repositoryPreview(handle.value, "artifacts", {
      issue: issueNumber.value,
      files: files.value.map((f) => f.handle),
      purpose: draft.purpose,
      ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
    })) as {
      preview: { files: ArtifactPlanFile[]; grantTemplate?: Json | null; grantUnavailable?: string };
      plan: { planId: string; digest: string };
    };
    attachEnvelopeText.value = "";
    attachStage.value = {
      name: "review",
      planId: r.plan.planId,
      digest: r.plan.digest,
      files: r.preview.files ?? [],
      // cli 0.27.0+ in an owner-grant repository: this exact batch needs the owner's signed grant.
      grantTemplate: r.preview.grantTemplate ?? null,
      grantUnavailable: r.preview.grantUnavailable ?? null,
    };
  } catch (error) {
    const e = fail(error, "The files cannot be attached as they are");
    attachStage.value = { name: "failed", why: refusalWords(e.code) ?? e.message };
  } finally {
    working.value = false;
  }
}
async function attach() {
  const a = attachStage.value;
  if (a.name !== "review" || working.value) return;
  working.value = true;
  attachStage.value = { name: "attaching" };
  const op = `artifacts:${issueNumber.value}:${a.digest}`;
  feedback.notify({ op, tone: "info", pending: true, title: `Attaching ${a.files.length} file(s)…`, detail: "Each file is stored, then the manifest is posted." });
  try {
    const done = (await bridge.repositoryApply(a.planId, a.digest, attachEnvelope.value.value ?? undefined)) as { applied: { action?: string } };
    const replayed = done.applied.action === "replayed";
    attachStage.value = { name: "attached", replayed };
    feedback.notify({ op, tone: "ok", title: replayed ? "Already attached" : `Attached to #${issueNumber.value}`, detail: "Each file is bound to its SHA-256; readers verify it before use." });
  } catch (error) {
    const e = isNativeError(error) ? error : null;
    if (e?.code === "cancelled") {
      feedback.dismiss(op);
      attachStage.value = { name: "none" };
    } else if (e?.code === "engine-timeout" || e?.code === "engine-lost") {
      attachStage.value = { name: "unknown" };
      feedback.notify({ op, tone: "error", title: "Attachment outcome unknown", detail: "Not sent again. Check what the issue lists." });
    } else {
      feedback.dismiss(op);
      attachStage.value = { name: "failed", why: refusalWords(e?.code ?? "") ?? e?.message ?? String(error) };
    }
  } finally {
    working.value = false;
  }
}
const listed = ref<{ filename: string; state: string }[] | null>(null);
async function checkAttachments() {
  if (!handle.value || !issueNumber.value) return;
  try {
    const r = await bridge.repositoryRead<{ artifacts: { manifest: { filename: string }; trusted: boolean; revoked: boolean }[] }>(handle.value, "artifactsList", { issue: issueNumber.value });
    listed.value = r.artifacts.map((a) => ({ filename: a.manifest.filename, state: a.revoked ? "revoked" : a.trusted ? "verified manifest" : "untrusted" }));
  } catch (error) {
    fail(error, "The issue's attachments could not be read");
  }
}

function startOver() {
  clearDraft();
  Object.assign(draft, emptyDraft(), { repositoryKey: draft.repositoryKey });
  savedAt.value = null;
  stage.value = { name: "edit" };
  attachStage.value = { name: "none" };
  files.value = [];
  listed.value = null;
  tried.value = false;
  errors.value = {};
  problem.value = null;
}
function discard() {
  startOver();
  restored.value = false;
  feedback.notify({ tone: "info", title: "Draft discarded" });
}
const chars = computed(() => `${draft.body.length.toLocaleString()} / 60,000`);
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">New specification</h1>
      <p class="lead">Write it, review exactly what GitHub will receive, then publish. Publishing approves nothing: authorizing work is a separate decision.</p>
    </div>
  </div>
  <FlowStepper :steps="steps" label="Publishing a specification" />

  <StateBanner v-if="restored && stage.name === 'edit'" tone="info" headline="Your unpublished draft is back" :why="savedAt ? `Kept on this computer since ${new Date(savedAt).toLocaleString()}. Files to attach are chosen again each session.` : null">
    <template #actions><UButton size="sm" color="neutral" variant="outline" @click="discard">Discard draft</UButton></template>
  </StateBanner>
  <StateBanner v-if="problem" tone="error" :headline="problem.headline" :why="problem.why" :code="problem.code" live />
  <StateBanner v-if="stage.name === 'stale'" tone="warn" headline="Review it again" :why="stage.reason" live />

  <!-- ── Write ─────────────────────────────────────────────────────────────────────────── -->
  <section v-if="['edit', 'checking', 'stale'].includes(stage.name)" class="panel" aria-labelledby="write-title">
    <h2 id="write-title" class="sr-only">Write</h2>
    <div class="grid spec-fields">
      <div>
        <label for="spec-repo">Repository</label>
        <p v-if="!repositories.length" class="spec-local">{{ draft.repositoryName ?? "Not chosen" }} <small>A draft needs none. Publishing needs a repository routed to GitHub: <UButton variant="link" size="xs" class="px-0" @click="store.go({ name: 'repositories' })">open Repositories</UButton>.</small></p>
        <USelect v-else id="spec-repo" v-model="draft.repositoryKey" :items="repositories" class="w-full" placeholder="Choose a repository" :aria-invalid="!!errors.repository" aria-describedby="spec-repo-error" />
        <small v-if="repositories.length && draft.repositoryName && !draft.repositoryKey">Written from {{ draft.repositoryName }}, which is not routed to GitHub.</small>
        <small v-if="errors.repository" id="spec-repo-error" class="field-error">{{ errors.repository }}</small>
      </div>
      <div>
        <label for="spec-template">Starting text</label>
        <USelect id="spec-template" :model-value="draft.template" :items="TEMPLATE_ITEMS" class="w-full" @update:model-value="chooseTemplate($event as TemplateId)" />
        <small>A starting point only; GitHub receives the title and the text.</small>
      </div>
      <div>
        <label for="spec-ticket">Ticket</label>
        <UInput id="spec-ticket" v-model="draft.ticket" class="w-full" maxlength="40" placeholder="WIDGET-42" spellcheck="false" :aria-invalid="!!errors.ticket" aria-describedby="spec-ticket-help" />
        <small id="spec-ticket-help" :class="{ 'field-error': errors.ticket }">{{ errors.ticket ?? "The repository's own ticket pattern is checked when you review." }}</small>
      </div>
      <div class="span-2">
        <label for="spec-title">Title</label>
        <UInput id="spec-title" v-model="draft.title" class="w-full" maxlength="256" :aria-invalid="!!errors.title" aria-describedby="spec-title-error" />
        <small v-if="errors.title" id="spec-title-error" class="field-error">{{ errors.title }}</small>
      </div>
    </div>

      <div class="tabs editor-tabs" role="tablist" aria-label="Editor">
        <UButton id="tab-write" color="neutral" variant="ghost" role="tab" :aria-selected="pane === 'write'" aria-controls="spec-body-pane" @click="pane = 'write'">Write</UButton>
        <UButton id="tab-preview" color="neutral" variant="ghost" role="tab" :aria-selected="pane === 'preview'" aria-controls="spec-preview-pane" @click="pane = 'preview'">Preview</UButton>
      </div>
      <div class="editor" :data-pane="pane">
        <div id="spec-body-pane" class="editor-write">
          <label for="spec-body" class="sr-only">Specification (Markdown)</label>
          <textarea id="spec-body" v-model="draft.body" class="editor-text" spellcheck="true" :aria-invalid="!!errors.body" aria-describedby="spec-body-help" />
          <small id="spec-body-help" :class="{ 'field-error': errors.body }">{{ errors.body ?? `Markdown · ${chars}` }}</small>
        </div>
        <div id="spec-preview-pane" class="editor-preview" aria-label="Preview">
          <p class="eyebrow">Preview</p>
          <MarkdownView :source="draft.body" label="Preview of the specification" />
        </div>
      </div>

      <CopyForAgent id="spec-prompt" class="group-block" label="Work on it yourself" note="The draft as context for an agent you start in your own terminal. Copying publishes nothing, starts nothing and allows nothing." :make="prompt" />

      <div v-if="repositories.length" class="group-block">
        <div class="row">
          <div>
            <h3>Files to attach</h3>
            <small>Chosen in your system's file dialog; attached to the issue after it is published, as their own reviewed step. Credential files are refused.</small>
          </div>
          <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-paperclip" :disabled="working" @click="addFiles">Add files</UButton>
        </div>
        <ul v-if="files.length" class="file-list">
          <li v-for="f in files" :key="f.handle">
            <span class="file-name">{{ f.name }}</span>
            <span class="muted">{{ bytesText(f.bytes) }}</span>
            <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="`Remove ${f.name}`" title="Remove" @click="removeFile(f.handle)" />
          </li>
        </ul>
        <ul v-if="refusedFiles.length" class="field-error">
          <li v-for="r in refusedFiles" :key="r">{{ r }}</li>
        </ul>
        <div v-if="files.length" class="grid">
          <div>
            <label for="spec-purpose">They are</label>
            <USelect id="spec-purpose" v-model="draft.purpose" :items="PURPOSES" class="w-full" />
          </div>
          <div>
            <label for="spec-note">Note above the files (optional)</label>
            <UInput id="spec-note" v-model="draft.note" class="w-full" maxlength="500" :aria-invalid="!!errors.note" />
          </div>
        </div>
      </div>

      <details v-if="repositories.length" class="group-block">
        <summary>Replace an existing specification</summary>
        <label for="spec-replace">Issue number of this ticket's published specification</label>
        <UInput id="spec-replace" :model-value="draft.replaceIssue ?? ''" type="number" min="1" class="w-full" @update:model-value="draft.replaceIssue = Number($event) > 0 ? Number($event) : null" />
        <small>The engine refuses an issue that is not this ticket's specification.</small>
      </details>

      <div class="bar">
        <small class="muted">{{ savedAt ? `Draft saved on this computer at ${new Date(savedAt).toLocaleTimeString()}` : "Not saved yet" }}</small>
        <span class="spacer" />
        <UButton :loading="stage.name === 'checking'" :disabled="!repositories.length || working || store.busy !== null" :title="repositories.length ? undefined : 'Route a repository to publish'" @click="review">Review publication</UButton>
      </div>
  </section>

  <!-- ── Review ────────────────────────────────────────────────────────────────────────── -->
  <section v-else-if="stage.name === 'review' || stage.name === 'publishing'" class="panel" aria-labelledby="review-title">
    <h2 id="review-title" tabindex="-1">Review what GitHub will receive</h2>
    <dl class="facts">
      <dt>Repository</dt>
      <dd>{{ repositoryName }}</dd>
      <dt>Action</dt>
      <dd>{{ stage.plan.action === "update" ? `Replace the specification on issue #${stage.plan.issueNumber}` : "Open a new issue" }}</dd>
      <dt>Ticket</dt>
      <dd>{{ stage.plan.ticket }}</dd>
      <dt>Digest</dt>
      <dd><span class="packet">{{ stage.plan.digest }}</span></dd>
      <dt>Written as</dt>
      <dd>the credential this repository's trusted configuration names (its token, or your GitHub CLI sign-in)</dd>
      <dt>Then</dt>
      <dd>{{ files.length ? `${files.length} file(s) to attach, reviewed as their own step` : "no files to attach" }}</dd>
    </dl>
    <p class="eyebrow">Title</p>
    <p class="review-title-text">{{ draft.title }}</p>
    <div class="review-body">
      <MarkdownView :source="draft.body" label="The specification as it will be published" />
    </div>
    <div v-if="stage.plan.grantTemplate" class="group-block">
      <h3>The owner's signed grant</h3>
      <p>This repository needs the owner's authorization for each publication. The owner signs this template for exactly this text (<code>comforge grant sign - --grant FILE --key FILE</code>) and sends you the result.</p>
      <pre class="code-surface grant-template"><code>{{ JSON.stringify(stage.plan.grantTemplate, null, 2) }}</code></pre>
      <label for="spec-envelope">Signed grant (JSON)</label>
      <UTextarea id="spec-envelope" v-model="envelopeText" class="w-full" :rows="4" spellcheck="false" :aria-invalid="!!envelope.error" />
      <small v-if="envelope.error" class="field-error">{{ envelope.error }}</small>
    </div>
    <StateBanner tone="info" headline="Publishing is not approval" why="The issue is published with its digest. Whether any agent may work on it is decided separately, by the owner, after this." />
    <div class="bar">
      <UButton color="neutral" variant="outline" :disabled="working" @click="stage = { name: 'edit' }">Back to the draft</UButton>
      <span class="spacer" />
      <UButton :loading="stage.name === 'publishing'" :disabled="working || (!!stage.plan.grantTemplate && !envelope.value)" @click="publish" icon="i-lucide-upload">Publish</UButton>
    </div>
    <small class="muted">Your system asks you to confirm, with the digest, before anything is sent.</small>
  </section>

  <!-- ── Unknown ───────────────────────────────────────────────────────────────────────── -->
  <section v-else-if="stage.name === 'unknown'" class="panel">
    <StateBanner tone="error" headline="Whether it was published is unknown" why="The engine's answer did not arrive. Nothing is sent again by itself." next="Check GitHub: the same text is found if it was published; otherwise you review and publish it again." live>
      <template #actions><UButton :loading="working" @click="reconcile">Check GitHub</UButton></template>
    </StateBanner>
  </section>

  <!-- ── Published, then attachments ───────────────────────────────────────────────────── -->
  <section v-else-if="stage.name === 'published'" class="panel" aria-labelledby="published-title">
    <StateBanner
      tone="ok"
      :headline="publishedWords(stage.replayed ? 'replayed' : draft.replaceIssue ? 'update' : 'create', stage.issue).title"
      :why="`${repositoryName ?? ''} · ${stage.ticket} · digest ${stage.digest.slice(0, 12)}…`"
      next="If the dispatcher routes this repository, the job appears in your Inbox to approve. Nothing was approved by publishing."
      live
    >
      <template #actions>
        <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-external-link" @click="repositoryName && bridge.openLink('issue', repositoryName, stage.issue)">Open on GitHub</UButton>
      </template>
    </StateBanner>
    <h2 id="published-title" tabindex="-1">Attach files to #{{ stage.issue }}</h2>
    <template v-if="attachStage.name === 'none' || attachStage.name === 'failed'">
      <StateBanner v-if="attachStage.name === 'failed'" tone="error" headline="The specification is published; the files were not attached" :why="attachStage.why" next="Review the attachments again: an attachment is idempotent, nothing is stored twice." />
      <p v-if="!files.length" class="muted">No files chosen. <UButton size="xs" color="neutral" variant="link" @click="addFiles" icon="i-lucide-paperclip">Add files</UButton></p>
      <ul v-else class="file-list">
        <li v-for="f in files" :key="f.handle"><span class="file-name">{{ f.name }}</span><span class="muted">{{ bytesText(f.bytes) }}</span></li>
      </ul>
      <div class="bar">
        <UButton color="neutral" variant="outline" @click="startOver">Write another</UButton>
        <span class="spacer" />
        <UButton v-if="files.length" :loading="working" @click="reviewAttachments">Review attachments</UButton>
      </div>
    </template>
    <template v-else-if="attachStage.name === 'review' || attachStage.name === 'attaching'">
      <table class="table">
        <caption class="sr-only">Files to attach</caption>
        <thead><tr><th scope="col">File</th><th scope="col">SHA-256</th><th scope="col">Stored as</th></tr></thead>
        <tbody>
          <tr v-for="f in attachStage.name === 'review' ? attachStage.files : []" :key="f.id">
            <td>{{ f.filename }}<br /><small class="muted">{{ f.mime }}</small></td>
            <td><span class="packet">{{ f.sha256.slice(0, 16) }}…</span></td>
            <td>{{ f.provider === "github-attachment" ? "GitHub attachment (anyone who can read the issue; not deletable)" : f.provider === "github-issue-artifact" ? "Issue artifact (deletable)" : f.provider }}</td>
          </tr>
        </tbody>
      </table>
      <div v-if="attachStage.name === 'review' && attachStage.grantTemplate" class="group-block">
        <h3>Your signed grant for these files</h3>
        <p class="muted">This repository authorizes each attachment with the owner's grant for exactly these files on this issue, once. It is not a repository setting. Sign this template with <code>comforge grant sign</code> on your own machine, then paste the result.</p>
        <pre class="code-surface grant-template"><code>{{ JSON.stringify(attachStage.grantTemplate, null, 2) }}</code></pre>
        <label for="attach-envelope">Signed grant (JSON)</label>
        <UTextarea id="attach-envelope" v-model="attachEnvelopeText" class="w-full" :rows="4" spellcheck="false" :aria-invalid="!!attachEnvelope.error" />
        <small v-if="attachEnvelope.error" class="field-error">{{ attachEnvelope.error }}</small>
      </div>
      <StateBanner v-else-if="attachStage.name === 'review' && attachStage.grantUnavailable" tone="warn" headline="No grant can authorize this attachment" :why="attachStage.grantUnavailable" />
      <div class="bar">
        <UButton color="neutral" variant="outline" :disabled="working" @click="attachStage = { name: 'none' }">Back</UButton>
        <span class="spacer" />
        <UButton :loading="attachStage.name === 'attaching'" :disabled="working || (attachStage.name === 'review' && !!attachStage.grantTemplate && !attachEnvelope.value)" @click="attach" icon="i-lucide-paperclip">Attach</UButton>
      </div>
    </template>
    <template v-else-if="attachStage.name === 'unknown'">
      <StateBanner tone="error" headline="Whether the files were attached is unknown" why="Nothing is sent again by itself." next="Check the issue's attachments." live>
        <template #actions><UButton size="sm" @click="checkAttachments">Check the issue</UButton></template>
      </StateBanner>
    </template>
    <template v-else>
      <StateBanner tone="ok" :headline="attachStage.replayed ? 'Already attached' : 'Attached'" why="Each file is bound to its SHA-256 in a manifest on the issue." />
      <div class="bar"><UButton color="neutral" variant="outline" @click="checkAttachments">List the issue's attachments</UButton><span class="spacer" /><UButton @click="startOver">Write another</UButton></div>
    </template>
    <ul v-if="listed" class="file-list">
      <li v-for="l in listed" :key="l.filename"><span class="file-name">{{ l.filename }}</span><span class="muted">{{ l.state }}</span></li>
      <li v-if="!listed.length" class="muted">The issue lists no attachment.</li>
    </ul>
  </section>
</template>
