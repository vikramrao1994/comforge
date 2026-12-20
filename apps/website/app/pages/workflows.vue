<script setup lang="ts">
// How work flows (#190, #203): first the playground of recorded runs, whose state is a shareable
// link; then the lifecycle, one line per step with the detail and its captures behind a
// disclosure; the recorded delivery; what stays yours; and the deep dives that were /showcase
// (it now forwards here). Every anchor this page and /showcase had still lands on its content.
import cs from "../../data/case-study.json";
import { CAPABILITY_ICONS } from "~/utils/capabilities";

useSeoMeta({
  title: "Workflows",
  description:
    "Step through recorded runs of the Comforge workflow, and follow one piece of work from a published specification to a merged pull request: what an owner authorizes, what the dispatcher and your own coding agent do, what is verified on the exact commit, and what stays a person's decision.",
});
const { repository, commit } = useSite();
const href = (s: string) => (s.startsWith("https://") ? s : `${repository}/blob/${commit}/${s}`);
const link = "font-medium text-highlighted underline underline-offset-4";
const more = "inline-flex min-h-11 items-center gap-1 font-semibold text-highlighted underline-offset-4 hover:underline";
// The two explorers run in the browser: each is rendered when its disclosure is first opened, so
// the page's document carries neither until a reader asks (#203).
const opened = reactive({ policy: false, artifacts: false });
const onToggle = (key: "policy" | "artifacts", e: Event) => {
  if ((e.target as HTMLDetailsElement).open) opened[key] = true;
};
const summary = "flex min-h-11 cursor-pointer items-center gap-2 py-2 text-sm font-semibold text-highlighted";

const authorizes = [
  { what: "Your approval on this computer", detail: "Bound to the specification's digest or the reviewed head, with a launch budget, a delivery limit and an expiry." },
  { what: "An authorization signed with your owner key", detail: "Verified against keys you pinned. The signature counts, not who posted it, and each one is accepted once." },
];
const neverAuthorizes = ["A published specification", "An issue or pull request comment", "A label", "An advisory review", "Anything an agent writes"];
const yours = [
  { what: "What runs", detail: "Nothing starts without your authorization of the exact specification." },
  { what: "Which agent, with what", detail: "The agent you are signed in to, the commands it may run, the secrets it may read." },
  { what: "The answers", detail: "An agent's question waits for you. Its text is treated as untrusted." },
  { what: "The merge", detail: "Comforge opens a draft pull request. It never merges, approves or deploys." },
];
</script>

<template>
  <div>
    <div class="mx-auto max-w-6xl px-4 pt-12 sm:px-6">
      <p class="eyebrow">Workflows</p>
      <h1 class="mt-3 max-w-4xl text-4xl font-bold tracking-tight text-highlighted sm:text-5xl">Delegate the work. Keep the decisions.</h1>
      <p class="mt-4 max-w-3xl text-lg text-muted">
        Your own coding agent does the engineering; code checks every step; you decide what runs and what merges. The same steps work from the CLI, an MCP client or
        <NuxtLink to="/desktop" :class="link">Comforge Studio</NuxtLink>.
      </p>
    </div>

    <section id="playground" class="mx-auto mt-10 max-w-6xl scroll-mt-20 px-4 sm:px-6" aria-labelledby="playground-heading">
      <h2 id="playground-heading" class="sr-only">Step through recorded runs</h2>
      <LazyWorkflowPlayground share hydrate-on-idle />
    </section>

    <!-- The lifecycle: each step in one line; its detail, links and captures on request. -->
    <section class="mx-auto mt-20 max-w-6xl px-4 sm:px-6" aria-labelledby="lifecycle-title">
      <h2 id="lifecycle-title" class="text-2xl font-bold text-highlighted">The lifecycle, step by step</h2>
      <ol class="mt-6 border-t border-default" aria-label="The workflow, step by step">
        <li id="specification" class="step scroll-mt-20">
          <p class="step-no" aria-hidden="true">01</p>
          <div>
            <h3 class="step-title">A specification, published as an issue</h3>
            <p class="step-line">Its exact text is bound to a digest. Publishing authorizes nothing.</p>
            <details class="mt-1">
              <summary :class="summary">More</summary>
              <div class="max-w-[65ch] pb-4 text-muted">
                <p>
                  It can be published with the CLI, or from the planning client you already use through an MCP host. If the text changes afterwards, the digest no longer matches and the
                  work does not start.
                </p>
                <NuxtLink to="/docs/demos/connected-agents" :class="more">A recorded handoff between three clients<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
              </div>
            </details>
          </div>
        </li>
        <li id="authorization" class="step scroll-mt-20">
          <p class="step-no" aria-hidden="true">02</p>
          <div>
            <h3 class="step-title">You authorize that exact text</h3>
            <p class="step-line">A specification, a comment, a label, an advisory review or anything an agent writes never authorizes.</p>
            <details class="mt-1">
              <summary :class="summary">More</summary>
              <div class="grid gap-8 pb-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <div class="text-muted">
                  <p>
                    An approval names one specification revision, how many times an agent may be launched for it, how far delivery may go and when it expires. An edited
                    specification or a moved head makes it void.
                  </p>
                  <div class="mt-4 grid gap-6" data-testid="authorization-contrast">
                    <div>
                      <h4 class="font-semibold text-highlighted">What authorizes a job</h4>
                      <dl class="mt-2 space-y-2">
                        <div v-for="a in authorizes" :key="a.what">
                          <dt class="font-medium text-highlighted">{{ a.what }}</dt>
                          <dd class="text-sm">{{ a.detail }}</dd>
                        </div>
                      </dl>
                    </div>
                    <div>
                      <h4 class="font-semibold text-highlighted">What never does</h4>
                      <ul class="mt-2 space-y-1">
                        <li v-for="n in neverAuthorizes" :key="n" class="border-b border-default py-1">{{ n }}</li>
                      </ul>
                      <p class="mt-2 text-sm">These are evidence a person reads. Code never takes them as permission.</p>
                    </div>
                  </div>
                  <NuxtLink to="/docs/guides/local-dispatch#_4-authorize-one-job" :class="more">Authorize one job<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
                </div>
                <ProductCapture name="approval" class="min-w-0" />
              </div>
            </details>
          </div>
        </li>
        <li id="dispatch" class="step scroll-mt-20">
          <p class="step-no" aria-hidden="true">03</p>
          <div>
            <h3 class="step-title">The dispatcher finds it and routes it</h3>
            <p class="step-line">On your own computer, in a local ledger, one job at a time unless you allow more.</p>
            <details class="mt-1">
              <summary :class="summary">More</summary>
              <div class="grid gap-8 pb-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <div class="text-muted">
                  <p>
                    It watches the repositories you connected, queues published specifications and pull requests whose latest trusted review asks for a revision, and waits for your
                    authorization.
                  </p>
                  <NuxtLink to="/docs/guides/local-dispatch" :class="more">Run a local dispatcher<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
                </div>
                <div class="grid min-w-0 gap-8">
                  <ProductCapture name="inbox" />
                  <ProductCapture name="repositories" />
                </div>
              </div>
            </details>
          </div>
        </li>
        <li id="agent" class="step scroll-mt-20">
          <p class="step-no" aria-hidden="true">04</p>
          <div>
            <h3 class="step-title">Your agent works in a governed checkout</h3>
            <p class="step-line">Hooks refuse a direct push before it runs. This is not isolation: the agent runs as you.</p>
            <details class="mt-1">
              <summary :class="summary">More</summary>
              <div class="grid gap-8 pb-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <div class="max-w-[65ch] text-muted">
                  <p>
                    The dispatcher starts the coding agent you are already signed in to (Claude Code, Codex or OpenCode) in a checkout made for this one job. Tool-call hooks refuse a direct
                    push, a GitHub write or a package publication; the repository's architecture and security rules judge the change. The agent can read what your account can read; a run
                    is attended unless you declared an isolated deployment.
                  </p>
                  <NuxtLink to="/docs/concepts/tool-call-enforcement" :class="more">What the hooks enforce, and where<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
                </div>
                <ProductCapture name="execution" class="min-w-0" />
              </div>
            </details>
          </div>
        </li>
        <li id="attention" class="step scroll-mt-20">
          <p class="step-no" aria-hidden="true">05</p>
          <div>
            <h3 class="step-title">A question or a blocked job waits for you</h3>
            <p class="step-line">An unknown outcome is reconciled, never rerun.</p>
            <details class="mt-1">
              <summary :class="summary">More</summary>
              <div class="grid gap-8 pb-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <div class="text-muted">
                  <p>
                    When the agent needs a decision, the job stops and asks. When a check before launch fails, no agent is started, and the job says what to fix. A dispatcher that
                    stopped mid-run leaves its jobs as outcome unknown; an interrupted delivery resumes at the stage it had recorded.
                  </p>
                  <NuxtLink to="/docs/guides/local-dispatch#troubleshooting" :class="more">Blocked, uncertain and recovered jobs<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
                </div>
                <div class="grid min-w-0 gap-8">
                  <ProductCapture name="job-question" />
                  <ProductCapture name="blocked" />
                </div>
              </div>
            </details>
          </div>
        </li>
        <li class="step">
          <p class="step-no" aria-hidden="true">06</p>
          <div>
            <h3 class="step-title"><a href="#delivery" class="underline-offset-4 hover:underline">Verified on one commit, delivered as a draft pull request</a></h3>
            <p class="step-line">The repository's own validation on the committed head; exactly that commit is published, with its evidence.</p>
          </div>
        </li>
        <li id="review" class="step scroll-mt-20">
          <p class="step-no" aria-hidden="true">07</p>
          <div>
            <h3 class="step-title">You review and merge</h3>
            <p class="step-line">An advisory review from another agent informs you; it approves nothing.</p>
            <details class="mt-1">
              <summary :class="summary">More</summary>
              <div class="max-w-[65ch] pb-4 text-muted">
                <p>The pull request is yours to review, on GitHub, like any other. After you merge, cleanup removes the job's checkout where you configured it to, and refuses while a write is unresolved.</p>
                <NuxtLink to="/docs/guides/local-dispatch#clean-up-after-you-merge" :class="more">Clean up after you merge<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
              </div>
            </details>
          </div>
        </li>
      </ol>
    </section>

    <!-- The recorded initiative the homepage's playground replays, stage by stage. -->
    <section id="delivery" class="grid-band mt-16 scroll-mt-16 border-y border-default bg-muted/50" aria-labelledby="delivery-title">
      <div class="mx-auto max-w-[96rem] px-5 py-14 sm:px-8 lg:px-12">
        <h2 id="delivery-title" class="max-w-3xl text-2xl font-bold text-highlighted">One recorded delivery, as the objects it left</h2>
        <DeliveryTrail class="mt-8" />
      </div>
    </section>

    <div class="mx-auto max-w-6xl px-4 sm:px-6">
      <section id="control" class="mt-16 scroll-mt-20" aria-labelledby="control-title">
        <h2 id="control-title" class="text-2xl font-bold text-highlighted">What stays yours</h2>
        <dl class="mt-6 grid gap-x-10 gap-y-6 sm:grid-cols-2 lg:grid-cols-4" data-testid="workflow-control">
          <div v-for="y in yours" :key="y.what" class="border-t border-default pt-3">
            <dt class="font-semibold text-highlighted">{{ y.what }}</dt>
            <dd class="mt-1 text-sm text-muted">{{ y.detail }}</dd>
          </div>
        </dl>
      </section>

      <!-- Deep dives (formerly /showcase): each opens on request and on its link. -->
      <section class="mt-16 pb-16" aria-labelledby="deeper-title">
        <h2 id="deeper-title" class="text-2xl font-bold text-highlighted">Go deeper</h2>
        <div class="mt-4 border-t border-default">
          <details id="policy" class="deep scroll-mt-20" @toggle="onToggle('policy', $event)">
            <summary :class="summary" class="text-base"><UIcon :name="CAPABILITY_ICONS.security" class="size-5" aria-hidden="true" />Security explorer: what the real policy decides</summary>
            <p class="mb-4 max-w-3xl text-sm text-muted">Three outcomes: allow, deny, and insufficient evidence, which is never treated as an allow. Pick a situation.</p>
            <LazyPolicyExplorer v-if="opened.policy" class="pb-6" />
            <p v-else class="pb-6 text-sm text-muted">The explorer runs in your browser and needs JavaScript.</p>
          </details>
          <details id="artifacts" class="deep scroll-mt-20" @toggle="onToggle('artifacts', $event)">
            <summary :class="summary" class="text-base"><UIcon :name="CAPABILITY_ICONS.evidence" class="size-5" aria-hidden="true" />Artifact lifecycle: verify a file in your browser</summary>
            <LazyArtifactLifecycle v-if="opened.artifacts" class="pb-6" />
            <p v-else class="pb-6 text-sm text-muted">The verification runs in your browser and needs JavaScript.</p>
          </details>
          <details id="case-study" class="deep scroll-mt-20">
            <summary :class="summary" class="text-base"><UIcon name="i-lucide-book-marked" class="size-5" aria-hidden="true" />Case study: {{ cs.title }}</summary>
            <p class="max-w-3xl text-sm text-muted">{{ cs.summary }}</p>
            <ol class="mt-4 space-y-3 pb-6">
              <li v-for="(s, i) in cs.steps" :key="s.step" class="grid gap-2 card p-4 sm:grid-cols-[10rem_1fr]">
                <span class="font-semibold"><span class="font-mono text-xs text-primary">0{{ i + 1 }}</span> {{ s.step }}</span>
                <span class="text-sm">{{ s.fact }} <a :href="href(s.source)" class="text-primary underline underline-offset-2">Source</a></span>
              </li>
            </ol>
          </details>
        </div>
        <p class="mt-8 flex flex-wrap gap-x-8">
          <NuxtLink to="/security" :class="more">The security model<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          <NuxtLink to="/start" :class="more">Set it up<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.step { display: grid; grid-template-columns: 2.5rem minmax(0, 1fr); gap: 0.75rem; padding: 1rem 0; border-bottom: 1px solid var(--ui-border); }
.step-no { font-family: var(--font-mono); font-size: 0.875rem; color: var(--ui-text-muted); padding-top: 0.2rem; }
.step-title { font-size: 1.125rem; font-weight: 650; color: var(--ui-text-highlighted); }
.step-line { margin-top: 0.125rem; color: var(--ui-text-muted); }
.deep { border-bottom: 1px solid var(--ui-border); }
</style>
