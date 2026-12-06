<script setup lang="ts">
import artifact from "../../.generated/data/artifact.json";

const content = ref(artifact.content);
const result = ref<null | { ok: boolean; actual: string; bytes: number }>(null);
const busy = ref(false);
const tampered = computed(() => content.value !== artifact.content);

async function verify() {
  busy.value = true;
  const bytes = new TextEncoder().encode(content.value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const actual = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  result.value = { ok: actual === artifact.sha256 && bytes.length === artifact.bytes, actual, bytes: bytes.length };
  busy.value = false;
}
function tamper() {
  content.value = artifact.content.replace("empty password", "empty passw0rd");
  result.value = null;
}
function reset() {
  content.value = artifact.content;
  result.value = null;
}
const stages = ["Publish", "Manifest", "Pull", "Verify", "Use or refuse"];
</script>

<template>
  <div class="space-y-6" data-testid="artifact-lifecycle">
    <ol class="flex flex-wrap items-center gap-2 text-sm" aria-label="Artifact lifecycle stages">
      <li v-for="(s, i) in stages" :key="s" class="flex items-center gap-2">
        <span class="rounded-full border border-default px-3 py-1">{{ s }}</span>
        <UIcon v-if="i < stages.length - 1" name="i-lucide-chevron-right" class="text-muted" aria-hidden="true" />
      </li>
    </ol>
    <div class="grid grid-cols-1 gap-6 lg:grid-cols-2 [&>*]:min-w-0">
      <div>
        <h3 class="text-sm font-semibold">Manifest (recorded at publication)</h3>
        <dl class="mt-2 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt class="text-muted">ID</dt><dd class="break-all font-mono text-xs">{{ artifact.id }}</dd>
          <dt class="text-muted">File</dt><dd class="font-mono text-xs">{{ artifact.filename }} ({{ artifact.mime }})</dd>
          <dt class="text-muted">Bytes</dt><dd class="font-mono text-xs">{{ artifact.bytes }}</dd>
          <dt class="text-muted">SHA-256</dt><dd class="break-all font-mono text-xs" data-testid="artifact-expected">{{ artifact.sha256 }}</dd>
          <dt class="text-muted">Purpose</dt><dd>{{ artifact.purpose }}</dd>
          <dt class="text-muted">Provenance</dt><dd>{{ artifact.publisher }} on issue #{{ artifact.association.number }}</dd>
          <dt class="text-muted">Access</dt><dd>{{ artifact.access.visibility }}; no expiry; supersedes nothing</dd>
        </dl>
      </div>
      <div>
        <label for="artifact-bytes" class="text-sm font-semibold">Bytes as pulled (edit them to tamper)</label>
        <textarea id="artifact-bytes" v-model="content" rows="6" class="mt-2 w-full rounded-md border border-default bg-graphite-950 p-3 font-mono text-xs text-graphite-100 focus-visible:outline-2 focus-visible:outline-(--ui-primary)" @input="result = null" />
        <div class="mt-3 flex flex-wrap gap-2">
          <UButton :loading="busy" icon="i-lucide-shield-check" data-testid="artifact-verify" @click="verify">Verify integrity</UButton>
          <UButton color="neutral" variant="outline" :disabled="tampered" @click="tamper">Tamper one byte</UButton>
          <UButton color="neutral" variant="ghost" :disabled="!tampered" @click="reset">Restore</UButton>
        </div>
      </div>
    </div>
    <div aria-live="polite">
      <UAlert v-if="result" :color="result.ok ? 'success' : 'error'" variant="subtle" :icon="result.ok ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
        :title="result.ok ? 'Verified: size and SHA-256 match the manifest' : 'Integrity failure: do not use this file'"
        :description="`Computed in your browser with WebCrypto: ${result.bytes} bytes, SHA-256 ${result.actual}`" data-testid="artifact-result" />
    </div>
    <p class="text-xs text-muted">A synthetic public fixture; the manifest fields follow the <code>comforge-artifact/v1</code> schema. A verified file proves integrity, not trust: trust comes from the publisher's identity. In the CLI: <code>comforge artifacts verify</code> exits 1 on a size or SHA-256 mismatch.</p>
  </div>
</template>
