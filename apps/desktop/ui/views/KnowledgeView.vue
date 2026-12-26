<script setup lang="ts">
/**
 * Knowledge: search the committed decisions, reports and guides of the repositories the person
 * selects. Read-only: each repository is read through its own handle with the pinned
 * `knowledge` commands (lexical index, no model, no network), so one repository's results never
 * come from another's. Repository text is untrusted: it is shown as text and is never an
 * instruction. A section is cited only when the index is fresh enough to be evidence.
 */
import { computed, onMounted, ref } from "vue";
import { knowledgeActor, type SearchFacts, searchFlow, searchStateOf } from "../actorSources.ts";
import ActorHandoff from "../components/ActorHandoff.vue";
import ActorScene from "../components/ActorScene.vue";
import EmptyState from "../components/EmptyState.vue";
import SkeletonRows from "../components/SkeletonRows.vue";
import StateBanner from "../components/StateBanner.vue";
import StatusTag from "../components/StatusTag.vue";
import { isNativeError } from "../bridge.ts";
import { useFeedback } from "../feedback.ts";
import type { Label } from "../model.ts";
import { citation, emptyDraft, loadDraft, saveDraft } from "../spec.ts";
import { useBridge, useDispatcher } from "../store.ts";
import { localName, useWorkspace } from "../workspaceStore.ts";
import type { KnowledgeFreshness, KnowledgeGet, KnowledgeHit, KnowledgeSearch, KnowledgeStatus } from "../types.ts";

const store = useDispatcher();
const bridge = useBridge();
const feedback = useFeedback();
const workspace = useWorkspace();

const DOC_TYPES = ["decision", "report", "guide", "architecture", "review", "audit", "security", "planning", "protocol", "knowledge"] as const;
/** Only these freshness states may be cited, and only at the indexed head (the knowledge contract). */
const CITABLE = ["current", "refreshed", "snapshot"];
const MAX_REPOSITORIES = 3;

/** Configured repositories by key, and local folders by `local:<handle>` (issue #223). */
const LOCAL = "local:";
const repositories = computed(() => [
  ...Object.entries(store.config?.config?.repositories ?? {}).map(([key, r]) => ({ key, name: r.repository })),
  ...workspace.unrouted.map((l) => ({ key: `${LOCAL}${l.handle}`, name: localName(l) })),
]);
const routeOf = (key: string | undefined) => (key?.startsWith(LOCAL) ? { handle: key.slice(LOCAL.length) } : { repositoryKey: key });
const selected = ref<string[]>([]);
const query = ref(store.route.query ?? "");
const types = ref<string[]>([]);
/** Per repository: its handle, its index status, and the last search's answer or refusal. */
interface Source {
  handle: string | null;
  status: KnowledgeStatus | null;
  result: KnowledgeSearch | null;
  error: string | null;
}
const sources = ref<Record<string, Source>>({});
const searching = ref(false);
const searched = ref(false);
/** The words of the last search that ended: what the results, or their absence, are about. */
const asked = ref("");
let generation = 0;
const open = ref<{ key: string; hit: KnowledgeHit; outline: KnowledgeGet | null; section: KnowledgeGet | null; error: string | null } | null>(null);

onMounted(async () => {
  await workspace.loadLocal();
  const asked = store.route.repositoryKey ?? (store.route.handle ? `${LOCAL}${store.route.handle}` : null);
  const first = repositories.value.find((r) => r.key === asked) ?? repositories.value[0];
  if (first) selected.value = [first.key];
  await Promise.all(selected.value.map(load));
  if (query.value.trim()) await search();
});

async function load(key: string) {
  const current = sources.value[key] ?? { handle: null, status: null, result: null, error: null };
  sources.value[key] = current;
  try {
    current.handle ??= key.startsWith(LOCAL) ? key.slice(LOCAL.length) : (await bridge.repositoryOpen(key)).handle;
    current.status = await bridge.repositoryRead<KnowledgeStatus>(current.handle, "knowledgeStatus");
    current.error = null;
  } catch (error) {
    current.error = isNativeError(error) ? error.message : String(error);
  }
}
async function toggle(key: string) {
  if (selected.value.includes(key)) selected.value = selected.value.filter((k) => k !== key);
  else if (selected.value.length < MAX_REPOSITORIES) {
    selected.value = [...selected.value, key];
    await load(key);
  }
}
function toggleType(t: string) {
  types.value = types.value.includes(t) ? types.value.filter((x) => x !== t) : [...types.value, t];
}

/** A newer search replaces an older one: an answer that arrives for an older search is dropped. */
async function search() {
  const q = query.value.trim();
  if (!q || q.startsWith("-") || !selected.value.length) return;
  const mine = ++generation;
  searching.value = true;
  open.value = null;
  await Promise.all(
    selected.value.map(async (key) => {
      await (sources.value[key]?.handle ? Promise.resolve() : load(key));
      const s = sources.value[key];
      if (!s?.handle) return;
      try {
        const r = await bridge.repositoryRead<KnowledgeSearch>(s.handle, "knowledgeSearch", {
          query: q,
          limit: 8,
          sections: 2,
          ...(types.value.length ? { docTypes: types.value } : {}),
        });
        if (mine !== generation) return;
        s.result = r;
        s.error = null;
      } catch (error) {
        if (mine !== generation) return;
        s.result = null;
        s.error = isNativeError(error) ? error.message : String(error);
      }
    }),
  );
  if (mine === generation) {
    searching.value = false;
    searched.value = true;
    asked.value = q;
  }
}

function freshnessLabel(f: KnowledgeFreshness | undefined): Label {
  if (!f) return { text: "index not read", tone: "neutral" };
  if (f.status === "current" || f.status === "refreshed") return { text: `current at ${f.indexedHead?.slice(0, 7) ?? "?"}`, tone: "ok" };
  if (f.status === "snapshot") return { text: `snapshot at ${f.indexedHead?.slice(0, 7) ?? "?"}`, tone: "info" };
  if (f.status === "stale" || f.status === "behind") return { text: `${f.status}: older than the checkout`, tone: "warn" };
  return { text: "freshness unknown", tone: "neutral" };
}
const citable = (key: string) => CITABLE.includes(sources.value[key]?.result?.freshness.status ?? "");
const total = computed(() => selected.value.reduce((n, k) => n + (sources.value[k]?.result?.results.length ?? 0), 0));
// The librarian (#227): this computer's index, at work only while a search the person asked for runs.
const outcome = computed<SearchFacts>(() => {
  const read = selected.value.map((k) => sources.value[k]);
  const head = read.find((s) => s?.result)?.result?.freshness.indexedHead ?? null;
  // Nothing found is said only when every selected repository answered; one that could not be read makes it unknown.
  const state = searchStateOf({ searching: searching.value, searched: searched.value, hits: total.value, answered: read.map((s) => !!s && !s.error && !!s.result) });
  // About the search that ran, never about words typed since.
  return { query: searching.value ? query.value.trim() : asked.value, state, hits: total.value, commit: selected.value.length === 1 ? head : null };
});
const librarian = computed(() => knowledgeActor(outcome.value));
const found = computed(() => (searching.value ? null : searchFlow(outcome.value)));
const nameOf = (key: string) => repositories.value.find((r) => r.key === key)?.name ?? key;

async function openHit(key: string, hit: KnowledgeHit) {
  const handle = sources.value[key]?.handle;
  if (!handle) return;
  open.value = { key, hit, outline: null, section: null, error: null };
  try {
    const outline = await bridge.repositoryRead<KnowledgeGet>(handle, "knowledgeGet", { path: hit.document.path });
    // Another result was opened while this one was read.
    if (open.value?.hit !== hit) return;
    open.value.outline = outline;
    const first = hit.sections[0];
    if (first && open.value?.hit === hit) await openSection(first.heading);
  } catch (error) {
    if (open.value) open.value.error = isNativeError(error) ? error.message : String(error);
  }
}
async function openSection(heading: string) {
  const o = open.value;
  const handle = o ? sources.value[o.key]?.handle : null;
  if (!o || !handle) return;
  try {
    const section = await bridge.repositoryRead<KnowledgeGet>(handle, "knowledgeGet", { path: o.hit.document.path, section: heading.slice(0, 200) });
    o.section = section;
    o.error = null;
  } catch (error) {
    o.error = isNativeError(error) ? error.message : String(error);
  }
}

/** The person adds a cited section to the draft; nothing is added by itself. */
function addToDraft(key: string, hit: KnowledgeHit, sectionIndex = 0) {
  const section = hit.sections[sectionIndex];
  if (!section || !citable(key)) return;
  const draft = loadDraft() ?? { ...emptyDraft(), repositoryKey: key.startsWith(LOCAL) ? null : key, repositoryName: nameOf(key) };
  const text = citation({
    path: hit.document.path,
    title: hit.document.title,
    lines: section.lines,
    commit: hit.document.lastCommit?.oid ?? null,
    contentOid: hit.document.contentOid,
    snippet: section.snippet,
  });
  if (draft.body.length + text.length > 60_000) {
    feedback.notify({ tone: "warn", title: "The draft is full", detail: "A specification is at most 60,000 characters." });
    return;
  }
  saveDraft({ ...draft, body: `${draft.body.replace(/\s*$/, "\n")}${text}` });
  feedback.notify({ key: "draft:citation", tone: "ok", title: "Added to your draft", detail: `${hit.document.path}:${section.lines.start}-${section.lines.end}`, action: { label: "Open the draft", target: { name: "new" } } });
}

async function rebuild(key: string) {
  const s = sources.value[key];
  if (!s?.handle) return;
  const done = await store.run("rebuild", () => bridge.repositoryRebuildKnowledge(s.handle as string));
  if (done) {
    feedback.notify({ tone: "ok", title: "Knowledge index rebuilt", detail: nameOf(key) });
    await load(key);
  }
}
</script>

<template>
  <div class="page-head">
    <div>
      <h1 tabindex="-1">Knowledge</h1>
      <p class="lead">Committed decisions, reports and guides. Read-only; no model is called.</p>
    </div>
    <!-- Issue #216: one repository's documents, checked against its source. -->
    <UButton v-if="selected.length === 1" color="neutral" variant="outline" icon="i-lucide-stethoscope" @click="store.go({ name: 'health', ...routeOf(selected[0]), query: 'audit:documentation' })">Audit documentation</UButton>
  </div>

  <EmptyState v-if="!repositories.length" title="No repository to search yet" body="Knowledge is read from a repository on this computer. Open one in Repositories." icon="i-lucide-book-open">
    <UButton @click="store.go({ name: 'repositories' })">Open Repositories</UButton>
  </EmptyState>

  <template v-else>
    <section class="panel" aria-labelledby="knowledge-search">
      <h2 id="knowledge-search" class="sr-only">Search</h2>
      <fieldset class="chips">
        <legend>Repositories (up to {{ MAX_REPOSITORIES }}, each searched on its own)</legend>
        <UButton
          v-for="r in repositories"
          :key="r.key"
          size="xs"
          color="neutral"
          :variant="selected.includes(r.key) ? 'solid' : 'outline'"
          :aria-pressed="selected.includes(r.key)"
          :disabled="!selected.includes(r.key) && selected.length >= MAX_REPOSITORIES"
          @click="toggle(r.key)"
        >
          {{ r.name }}
        </UButton>
      </fieldset>
      <form class="search-row" role="search" @submit.prevent="search">
        <label for="knowledge-q" class="sr-only">Search words</label>
        <UInput id="knowledge-q" v-model="query" class="grow" type="search" maxlength="200" icon="i-lucide-search" placeholder="release signing, owner grants, DESK-12…" />
        <UButton type="submit" :loading="searching" :disabled="!query.trim() || !selected.length">Search</UButton>
      </form>
      <fieldset class="chips">
        <legend>Kinds of document</legend>
        <UButton v-for="t in DOC_TYPES" :key="t" size="xs" color="neutral" :variant="types.includes(t) ? 'solid' : 'outline'" :aria-pressed="types.includes(t)" @click="toggleType(t)">{{ t }}</UButton>
      </fieldset>
      <ul class="sources">
        <li v-for="key in selected" :key="key">
          <strong>{{ nameOf(key) }}</strong>
          <StatusTag :label="freshnessLabel(sources[key]?.result?.freshness ?? sources[key]?.status?.freshness)" />
          <span v-if="sources[key]?.status?.index" class="muted">{{ sources[key]?.status?.index?.documents }} documents</span>
          <UButton
            v-if="['stale', 'behind', 'unknown'].includes(sources[key]?.status?.freshness.status ?? '')"
            size="xs"
            color="neutral"
            variant="outline"
            :disabled="store.busy !== null"
            @click="rebuild(key)"
           icon="i-lucide-refresh-cw">
            Rebuild index
          </UButton>
          <small v-if="sources[key]?.error" class="field-error">{{ sources[key]?.error }}</small>
        </li>
      </ul>
    </section>

    <div class="knowledge" :data-open="open ? '' : undefined">
      <section class="panel results" aria-labelledby="results-title" :aria-busy="searching">
        <h2 id="results-title">{{ searched ? `${total} result${total === 1 ? "" : "s"}` : "Results" }}</h2>
        <!-- What the index returned to you, or where the search stopped (#227, R1); while it runs, who searches. -->
        <ActorHandoff v-if="found" :handoff="found" compact class="mb-3" />
        <ActorScene v-else-if="searching" :actor="librarian" tag compact class="mb-3" />
        <SkeletonRows v-if="searching && !searched" :rows="3" />
        <p v-else-if="!searched" class="muted">Type a few words, a ticket id or a path, and search.</p>
        <p v-else-if="total === 0 && !searching" class="muted">Nothing matched in the selected repositories{{ types.length ? " for these kinds of document" : "" }}.</p>
        <template v-for="key in selected" :key="key">
          <div v-if="sources[key]?.result?.results.length" class="result-group">
            <p class="eyebrow">{{ nameOf(key) }}</p>
            <StateBanner v-if="!citable(key)" tone="warn" headline="Not citable as evidence" why="The index is older than the checkout. Rebuild it to cite a section; results are still shown." />
            <ol class="rows">
              <li v-for="hit in sources[key]?.result?.results" :key="hit.document.path" class="result" :data-current="open?.hit.document.path === hit.document.path || undefined">
                <button type="button" class="result-open" :aria-current="open?.hit.document.path === hit.document.path ? 'true' : undefined" @click="openHit(key, hit)">
                  <span class="result-title">{{ hit.document.title }}</span>
                  <span class="result-meta">{{ hit.document.docType }} · <code>{{ hit.document.path }}</code><template v-if="hit.document.ticketId"> · {{ hit.document.ticketId }}</template><template v-if="hit.document.gitState !== 'committed'"> · {{ hit.document.gitState }}</template></span>
                  <span v-for="s in hit.sections.slice(0, 1)" :key="s.sectionId" class="result-snippet">{{ s.heading }}: {{ s.snippet }}</span>
                </button>
              </li>
            </ol>
          </div>
        </template>
      </section>

      <section v-if="open" class="panel reader" aria-labelledby="reader-title">
        <div class="row">
          <h2 id="reader-title">{{ open.hit.document.title }}</h2>
          <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Close the document" title="Close" @click="open = null" />
        </div>
        <dl class="facts">
          <dt>Path</dt>
          <dd><code>{{ open.hit.document.path }}</code></dd>
          <dt>Commit</dt>
          <dd>{{ open.hit.document.lastCommit ? `${open.hit.document.lastCommit.oid.slice(0, 12)} · ${open.hit.document.lastCommit.date.slice(0, 10)}` : "not committed" }}</dd>
          <dt>Content</dt>
          <dd><span class="packet">{{ open.hit.document.contentOid.slice(0, 12) }}</span><template v-if="open.hit.document.redactions"> · {{ open.hit.document.redactions }} secret-like value(s) redacted</template></dd>
        </dl>
        <p v-if="open.error" class="field-error">{{ open.error }}</p>
        <nav v-if="open.outline?.outline?.length" class="doc-outline" aria-label="Sections">
          <UButton v-for="o in open.outline.outline.slice(0, 40)" :key="o.sectionId" size="xs" color="neutral" variant="ghost" class="justify-start" :class="`depth-${Math.min(o.depth, 3)}`" @click="openSection(o.heading)">{{ o.heading }}</UButton>
        </nav>
        <template v-for="s in open.section?.sections ?? []" :key="s.sectionId">
          <p class="eyebrow">{{ s.headingPath }} · lines {{ s.lines.start }}–{{ s.lines.end }}</p>
          <!-- Repository text, untrusted: shown as text, never as markup or an instruction. -->
          <pre class="untrusted">{{ s.content }}</pre>
          <small v-if="s.truncated" class="muted">Cut at the knowledge contract's bound.</small>
        </template>
        <div class="bar">
          <small class="muted">{{ citable(open.key) ? "Citable at the indexed commit." : "Not citable until the index is current." }}</small>
          <span class="spacer" />
          <UButton size="sm" :disabled="!citable(open.key) || !open.hit.sections.length" @click="addToDraft(open.key, open.hit)">Add to draft</UButton>
        </div>
      </section>
    </div>
  </template>
</template>
