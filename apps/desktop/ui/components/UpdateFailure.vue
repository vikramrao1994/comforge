<script setup lang="ts">
/**
 * Why a Comforge package update was refused (issue #206 R2), as `comforge consumer update` reports
 * it: the phase it stopped in, the check (its redacted command, exit status or timeout), the end of
 * its output (bounded and redacted by the engine) and what the rollback did: verified, or not.
 * Text from the consumer's own tests is shown as text only, never as markup.
 */
import { computed } from "vue";
import StatusTag from "./StatusTag.vue";

const props = defineProps<{ detail: Record<string, unknown> }>();
const PHASES: Record<string, string> = {
  manifest: "Reading package.json",
  install: "Installing",
  resolution: "Checking the installed versions",
  readback: "Reading a release back",
  verify: "Verifying the installed graph",
  tests: "Running the repository's tests",
  unexpected: "Updating",
};
const check = computed(() => props.detail.check as { index: number; of: number; command: string[]; exit: number | null; timedOut: boolean } | undefined);
const rollback = computed(() => props.detail.rollback as { files: string; reinstall: string; verified: boolean } | undefined);
const output = computed(() => (typeof props.detail.output === "string" ? props.detail.output : ""));
</script>

<template>
  <section class="pref-section" aria-labelledby="update-failure">
    <h2 id="update-failure" class="pref-heading">The update was refused</h2>
    <div class="pref-group">
      <div class="pref-row">
        <div class="pref-text">
          <span class="pref-label">{{ PHASES[String(detail.phase)] ?? "Updating" }}</span>
          <span v-if="check" class="pref-description">
            Check {{ check.index + 1 }} of {{ check.of }} · <code>{{ check.command.join(" ") }}</code> ·
            {{ check.timedOut ? "timed out" : check.exit === null ? "stopped by a signal" : `exit ${check.exit}` }}
          </span>
        </div>
        <div class="pref-control"><StatusTag :label="{ text: 'Failed', tone: 'error' }" /></div>
      </div>
      <div v-if="rollback" class="pref-row">
        <div class="pref-text">
          <span class="pref-label">Rollback</span>
          <span class="pref-description">
            {{ rollback.files === "restored" ? "package.json, the lockfile and the record are back as they were" : "the previous files could not be confirmed: compare them before committing anything" }}{{ rollback.reinstall === "ok" ? "; reinstalled." : "; the reinstall failed: run the frozen install again." }}
          </span>
        </div>
        <div class="pref-control"><StatusTag :label="rollback.verified ? { text: 'Verified', tone: 'ok' } : { text: 'Not verified', tone: 'warn' }" /></div>
      </div>
    </div>
    <details v-if="output" open>
      <summary>End of its output (redacted)</summary>
      <pre class="update-output">{{ output }}</pre>
    </details>
  </section>
</template>
