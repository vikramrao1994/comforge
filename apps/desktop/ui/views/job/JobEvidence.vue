<script setup lang="ts">
/**
 * A job's evidence on GitHub, read on request: the issue's artifact manifests (`artifacts list`)
 * and the pull request's advisory reviews (`review list`). Read-only, through the repository's
 * own handle. A review is evidence bound to the head it reviewed, never an approval; merging
 * stays on GitHub with a person.
 */
import { computed, ref } from "vue";
import { isNativeError } from "../../bridge.ts";
import { bytesText } from "../../spec.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { AdvisoryReviewView, ArtifactManifestView, JobSummary } from "../../types.ts";

const props = defineProps<{ job: JobSummary }>();
const store = useDispatcher();
const bridge = useBridge();
const key = computed(() => Object.entries(store.config?.config?.repositories ?? {}).find(([, r]) => r.repository === props.job.repository)?.[0] ?? null);
const loading = ref(false);
const artifacts = ref<ArtifactManifestView[] | null>(null);
const reviews = ref<AdvisoryReviewView[] | null>(null);
const problems = ref<string[]>([]);

async function load() {
  if (!key.value || loading.value) return;
  loading.value = true;
  problems.value = [];
  try {
    const { handle } = await bridge.repositoryOpen(key.value);
    const reads: Promise<void>[] = [];
    if (props.job.issue)
      reads.push(
        bridge
          .repositoryRead<{ artifacts: ArtifactManifestView[] }>(handle, "artifactsList", { issue: props.job.issue })
          .then((r) => {
            artifacts.value = r.artifacts ?? [];
          })
          .catch((e) => {
            problems.value.push(`Artifacts: ${isNativeError(e) ? e.message : String(e)}`);
          }),
      );
    if (props.job.pullRequest)
      reads.push(
        bridge
          .repositoryRead<{ reviews?: AdvisoryReviewView[] }>(handle, "reviewList", { pr: props.job.pullRequest })
          .then((r) => {
            reviews.value = r.reviews ?? [];
          })
          .catch((e) => {
            problems.value.push(`Reviews: ${isNativeError(e) ? e.message : String(e)}`);
          }),
      );
    await Promise.all(reads);
  } catch (e) {
    problems.value.push(isNativeError(e) ? e.message : String(e));
  } finally {
    loading.value = false;
  }
}
const state = (a: ArtifactManifestView) => (a.revoked ? "revoked" : a.expired ? "expired" : a.superseded ? "superseded" : a.trusted ? "verified manifest" : `untrusted${a.untrustedReason ? `: ${a.untrustedReason}` : ""}`);
</script>

<template>
  <section class="panel" aria-labelledby="evidence">
    <div class="row">
      <div>
        <h2 id="evidence">Evidence on GitHub</h2>
        <small>The issue's attached files and the pull request's advisory reviews, read when you ask. A review is evidence for one head, never an approval.</small>
      </div>
      <UButton color="neutral" variant="outline" size="sm" :loading="loading" :disabled="!key" @click="load">{{ artifacts || reviews ? "Read again" : "Read evidence" }}</UButton>
    </div>
    <small v-if="!key" class="muted">This repository is not in the dispatch configuration, so its evidence is not read here.</small>
    <ul v-if="problems.length" class="field-error">
      <li v-for="p in problems" :key="p">{{ p }}</li>
    </ul>
    <template v-if="artifacts">
      <h3>Files on #{{ job.issue }}</h3>
      <p v-if="!artifacts.length" class="muted">No artifact manifest on the issue.</p>
      <ul v-else class="file-list">
        <li v-for="a in artifacts" :key="a.manifest.id">
          <span class="file-name">{{ a.manifest.filename }}</span>
          <span class="muted">{{ a.manifest.purpose }} · {{ bytesText(a.manifest.bytes ?? 0) }} · {{ state(a) }}</span>
          <span class="packet">{{ a.manifest.sha256?.slice(0, 12) }}</span>
        </li>
      </ul>
    </template>
    <template v-if="reviews">
      <h3>Advisory reviews of #{{ job.pullRequest }}</h3>
      <p v-if="!reviews.length" class="muted">No advisory review on the pull request.</p>
      <ul v-else class="file-list">
        <li v-for="(r, i) in reviews" :key="String(r.commentId ?? i)">
          <span class="file-name">{{ r.verdict ?? "review" }}</span>
          <span class="muted">{{ r.author ?? "unknown author" }} · head {{ String(r.head ?? "?").slice(0, 7) }}{{ r.stale ? " · stale (a newer head exists)" : "" }}{{ r.integrity ? ` · ${r.integrity}` : "" }}</span>
        </li>
      </ul>
    </template>
  </section>
</template>
