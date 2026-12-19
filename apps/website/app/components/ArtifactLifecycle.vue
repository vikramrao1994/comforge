<script setup lang="ts">
import { CAPABILITY_ICONS } from "~/utils/capabilities";
import artifact from "../../.generated/data/artifact.json";

type Result =
  | { kind: "verified" | "mismatch"; actual: string; bytes: number }
  | { kind: "error"; message: string }
  | { kind: "unsupported" };

const content = ref(artifact.content);
const result = ref<Result | null>(null);
const busy = ref(false);
const tampered = computed(() => content.value !== artifact.content);
/** Incremented whenever the bytes change: a digest computed for older bytes is discarded. */
let generation = 0;

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function verify() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== "function") {
    result.value = { kind: "unsupported" };
    return;
  }
  const run = ++generation;
  busy.value = true;
  result.value = null;
  try {
    const bytes = new TextEncoder().encode(content.value);
    const actual = hex(await subtle.digest("SHA-256", bytes));
    if (run !== generation) return; // the bytes changed while hashing: a stale answer
    const ok = actual === artifact.sha256 && bytes.length === artifact.bytes;
    result.value = { kind: ok ? "verified" : "mismatch", actual, bytes: bytes.length };
  } catch (err) {
    if (run !== generation) return;
    result.value = { kind: "error", message: err instanceof Error ? err.message : String(err) };
  } finally {
    if (run === generation) busy.value = false;
  }
}
function invalidate() {
  generation += 1;
  busy.value = false;
  result.value = null;
}
function tamper() {
  content.value = artifact.content.replace("empty password", "empty passw0rd");
  invalidate();
}
function reset() {
  content.value = artifact.content;
  invalidate();
}
const stages = ["Publish", "Manifest", "Pull", "Verify", "Use or refuse"];
const alert = computed(() => {
  const r = result.value;
  if (!r) return null;
  if (r.kind === "verified") return { color: "success" as const, icon: "i-lucide-circle-check", title: "Verified: size and SHA-256 match the manifest", description: `Computed in your browser with WebCrypto: ${r.bytes} bytes, SHA-256 ${r.actual}` };
  if (r.kind === "mismatch") return { color: "error" as const, icon: "i-lucide-circle-x", title: "Integrity failure: do not use this file", description: `Computed in your browser with WebCrypto: ${r.bytes} bytes, SHA-256 ${r.actual}` };
  if (r.kind === "unsupported") return { color: "warning" as const, icon: "i-lucide-circle-help", title: "This browser cannot compute SHA-256 here", description: "WebCrypto is unavailable (it needs a secure context). The manifest above is unchanged; verify with comforge artifacts verify." };
  if (r.kind === "error") return { color: "error" as const, icon: "i-lucide-triangle-alert", title: "The digest could not be computed", description: `${r.message}. Nothing was verified; try again.` };
  return null;
});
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
        <textarea id="artifact-bytes" v-model="content" rows="6" class="mt-2 w-full rounded-(--radius-group) border border-(--border-subtle) code-surface p-3 font-mono text-xs focus-visible:outline-2 focus-visible:outline-(--ui-primary)" @input="invalidate" />
        <div class="mt-3 flex flex-wrap gap-2">
          <UButton :loading="busy" :icon="CAPABILITY_ICONS.evidence" data-testid="artifact-verify" @click="verify">{{ result?.kind === "error" ? "Retry" : "Verify integrity" }}</UButton>
          <UButton color="neutral" variant="outline" :disabled="tampered" @click="tamper">Tamper one byte</UButton>
          <UButton color="neutral" variant="ghost" :disabled="!tampered" @click="reset">Restore</UButton>
        </div>
      </div>
    </div>
    <div aria-live="polite" class="min-h-[4.5rem]">
      <Transition name="state" mode="out-in">
        <UAlert v-if="alert" :key="result?.kind" :color="alert.color" variant="subtle" :icon="alert.icon" :title="alert.title" :description="alert.description" data-testid="artifact-result" />
      </Transition>
    </div>
    <p class="text-xs text-muted">A synthetic public fixture; the manifest fields follow the <code>comforge-artifact/v1</code> schema. A verified file proves integrity, not trust: trust comes from the publisher's identity. In the CLI: <code>comforge artifacts verify</code> exits 1 on a size or SHA-256 mismatch.</p>
  </div>
</template>
