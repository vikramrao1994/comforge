<script setup lang="ts">
/**
 * A pull request's advisory reviews (`review list`), read on request through the repository's own
 * handle. A review is evidence bound to the head it reviewed, never an approval; merging stays on
 * GitHub with a person. (The issue's and the pull request's files are in the Files tab, issue #208.)
 */
import { computed, ref } from "vue";
import { isNativeError } from "../../bridge.ts";
import { useBridge, useDispatcher } from "../../store.ts";
import type { AdvisoryReviewView, JobSummary } from "../../types.ts";

const props = defineProps<{ job: JobSummary }>();
const store = useDispatcher();
const bridge = useBridge();
const key = computed(() => Object.entries(store.config?.config?.repositories ?? {}).find(([, r]) => r.repository === props.job.repository)?.[0] ?? null);
const loading = ref(false);
const reviews = ref<AdvisoryReviewView[] | null>(null);
const problem = ref<string | null>(null);

async function load() {
  if (!key.value || !props.job.pullRequest || loading.value) return;
  loading.value = true;
  problem.value = null;
  try {
    const { handle } = await bridge.repositoryOpen(key.value);
    reviews.value = (await bridge.repositoryRead<{ reviews?: AdvisoryReviewView[] }>(handle, "reviewList", { pr: props.job.pullRequest })).reviews ?? [];
  } catch (e) {
    problem.value = isNativeError(e) ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <section v-if="job.pullRequest" class="reviews" aria-labelledby="reviews-heading">
    <div class="row">
      <h3 id="reviews-heading">Advisory reviews of PR #{{ job.pullRequest }}</h3>
      <UButton color="neutral" variant="outline" size="xs" icon="i-lucide-message-square-text" :loading="loading" :disabled="!key" @click="load">{{ reviews ? "Read again" : "Read reviews" }}</UButton>
    </div>
    <small v-if="!key" class="muted">This repository is not in the dispatch configuration, so its reviews are not read here.</small>
    <p v-if="problem" class="field-error" role="alert">{{ problem }}</p>
    <template v-if="reviews">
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
