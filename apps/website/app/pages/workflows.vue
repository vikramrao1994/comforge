<script setup lang="ts">
// One piece of work, from a published specification to a merged pull request: who decides at each
// step, and what Comforge records. The pictures are captures of the desktop application (one of
// four interfaces to the same steps) and the recorded delivery the homepage also shows; the
// mechanics live in the docs each step links.
useSeoMeta({
  title: "Workflows",
  description:
    "One piece of work from a published specification to a merged pull request: what an owner authorizes, what the dispatcher and your own coding agent do, what is verified on the exact commit, and what stays a person's decision.",
});
const link = "font-medium text-highlighted underline underline-offset-4";
const more = "inline-flex min-h-11 items-center gap-1 font-semibold text-highlighted underline-offset-4 hover:underline";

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
        One piece of work, from a specification to a merged pull request. Your own coding agent does the engineering; code checks every step; you decide what runs and what merges. The same
        steps work from the CLI, an MCP client or the <NuxtLink to="/desktop" :class="link">desktop application</NuxtLink>, whose screens illustrate them here.
      </p>
    </div>

    <ol class="mx-auto mt-14 max-w-6xl space-y-20 px-4 sm:px-6" aria-label="The workflow, step by step">
      <li id="specification" class="grid scroll-mt-20 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10">
        <div>
          <p class="font-mono text-sm text-muted" aria-hidden="true">01</p>
          <h2 class="mt-1 text-2xl font-bold text-highlighted">A specification, published as an issue</h2>
        </div>
        <div class="max-w-[65ch] text-muted">
          <p>
            The work starts as a GitHub issue. It can be published with the CLI, or from the planning client you already use through an MCP host. Either way the
            issue's exact text is bound to a digest. If the text changes afterwards, the digest no longer matches and the work does not start.
          </p>
          <p class="mt-2">Publishing is a proposal. It authorizes nothing.</p>
          <NuxtLink to="/docs/demos/connected-agents" :class="more">A recorded handoff between three clients<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </div>
      </li>

      <li id="authorization" class="scroll-mt-20">
        <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10">
          <div>
            <p class="font-mono text-sm text-muted" aria-hidden="true">02</p>
            <h2 class="mt-1 text-2xl font-bold text-highlighted">You authorize that exact text</h2>
            <p class="mt-3 text-muted">
              An approval names one specification revision, how many times an agent may be launched for it, how far delivery may go and when the approval expires. An edited specification or a
              moved head makes it void.
            </p>
            <NuxtLink to="/docs/guides/local-dispatch#_4-authorize-one-job" :class="more">Authorize one job<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          </div>
          <ProductCapture name="approval" />
        </div>
        <div class="mt-10 grid gap-8 border-t border-default pt-8 md:grid-cols-2" data-testid="authorization-contrast">
          <div>
            <h3 class="text-lg font-semibold text-highlighted">What authorizes a job</h3>
            <dl class="mt-3 space-y-3">
              <div v-for="a in authorizes" :key="a.what">
                <dt class="font-medium text-highlighted">{{ a.what }}</dt>
                <dd class="text-sm text-muted">{{ a.detail }}</dd>
              </div>
            </dl>
          </div>
          <div>
            <h3 class="text-lg font-semibold text-highlighted">What never does</h3>
            <ul class="mt-3 space-y-1 text-muted">
              <li v-for="n in neverAuthorizes" :key="n" class="border-b border-default py-1.5">{{ n }}</li>
            </ul>
            <p class="mt-3 text-sm text-muted">These are evidence a person reads. Code never takes them as permission.</p>
          </div>
        </div>
      </li>

      <li id="dispatch" class="grid scroll-mt-20 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10">
        <div>
          <p class="font-mono text-sm text-muted" aria-hidden="true">03</p>
          <h2 class="mt-1 text-2xl font-bold text-highlighted">The dispatcher finds it and routes it</h2>
          <p class="mt-3 text-muted">
            A dispatcher on your own computer watches the repositories you connected. It queues published specifications, and pull requests whose latest trusted review asks for a revision, in a
            local ledger, and waits for your authorization. How many jobs run at once is a limit you set; the default is one.
          </p>
          <NuxtLink to="/docs/guides/local-dispatch" :class="more">Run a local dispatcher<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </div>
        <div class="grid gap-8">
          <ProductCapture name="inbox" />
          <ProductCapture name="repositories" />
        </div>
      </li>

      <li id="agent" class="grid scroll-mt-20 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10">
        <div>
          <p class="font-mono text-sm text-muted" aria-hidden="true">04</p>
          <h2 class="mt-1 text-2xl font-bold text-highlighted">Your agent works in a governed checkout</h2>
        </div>
        <div class="max-w-[65ch] text-muted">
          <p>
            The dispatcher starts the coding agent you are already signed in to (Claude Code, Codex or OpenCode) in a checkout made for this one job. Tool-call hooks refuse a direct push, a GitHub
            write or a package publication before it runs; the repository's architecture and security rules judge the change.
          </p>
          <p class="mt-2">
            This is not isolation. The agent runs as you and can read what your account can read; a run is attended unless you declared an isolated deployment.
          </p>
          <NuxtLink to="/docs/concepts/tool-call-enforcement" :class="more">What the hooks enforce, and where<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </div>
      </li>

      <li id="attention" class="grid scroll-mt-20 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10">
        <div>
          <p class="font-mono text-sm text-muted" aria-hidden="true">05</p>
          <h2 class="mt-1 text-2xl font-bold text-highlighted">A question or a blocked job waits for you</h2>
          <p class="mt-3 text-muted">
            A job shows each step once the dispatcher recorded it. When the agent needs a decision, the job stops and asks. When a check before launch fails, no agent is started, and the job says
            what to fix before a retry.
          </p>
          <p class="mt-2 text-muted">
            A dispatcher that stopped mid-run leaves its jobs as outcome unknown. You reconcile them; nothing is rerun, and a delivery that was interrupted resumes at the stage it had recorded.
          </p>
          <NuxtLink to="/docs/guides/local-dispatch#troubleshooting" :class="more">Blocked, uncertain and recovered jobs<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </div>
        <div class="grid gap-8">
          <ProductCapture name="job-question" />
          <ProductCapture name="blocked" />
        </div>
      </li>
    </ol>

    <!-- 6 and 7: the recorded initiative the homepage's delivery chapter shows, one implementation. -->
    <section id="delivery" class="grid-band mt-20 scroll-mt-16 border-y border-default bg-muted/50" aria-labelledby="delivery-title">
      <div class="mx-auto max-w-[96rem] px-5 py-16 sm:px-8 lg:px-12">
        <p class="font-mono text-sm text-muted" aria-hidden="true">06</p>
        <h2 id="delivery-title" class="mt-1 max-w-3xl text-2xl font-bold text-highlighted">Verified on one commit, delivered as a draft pull request</h2>
        <p class="mt-3 max-w-[65ch] text-muted">
          Verification runs the repository's own validation on the committed head. Delivery publishes exactly that commit, with its evidence, as a draft pull request. This is one recorded
          initiative, stage by stage.
        </p>
        <DeliveryTrail class="mt-10" />
      </div>
    </section>

    <div class="mx-auto max-w-6xl px-4 sm:px-6">
      <section id="review" class="mt-20 grid scroll-mt-20 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10" aria-labelledby="review-title">
        <div>
          <p class="font-mono text-sm text-muted" aria-hidden="true">07</p>
          <h2 id="review-title" class="mt-1 text-2xl font-bold text-highlighted">You review and merge</h2>
        </div>
        <div class="max-w-[65ch] text-muted">
          <p>
            The pull request is yours to review, on GitHub, like any other. An advisory review from another agent can inform you; it approves nothing. After you merge, cleanup removes the job's
            checkout where you configured it to, and refuses while a write is unresolved.
          </p>
          <NuxtLink to="/docs/guides/local-dispatch#clean-up-after-you-merge" :class="more">Clean up after you merge<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </div>
      </section>

      <section id="control" class="mt-20 scroll-mt-20 border-t border-default pt-10" aria-labelledby="control-title">
        <h2 id="control-title" class="text-2xl font-bold text-highlighted">What stays yours</h2>
        <dl class="mt-6 grid gap-x-10 gap-y-6 sm:grid-cols-2 lg:grid-cols-4" data-testid="workflow-control">
          <div v-for="y in yours" :key="y.what" class="border-t border-default pt-3">
            <dt class="font-semibold text-highlighted">{{ y.what }}</dt>
            <dd class="mt-1 text-sm text-muted">{{ y.detail }}</dd>
          </div>
        </dl>
        <p class="mt-8 flex flex-wrap gap-x-8">
          <NuxtLink to="/showcase" :class="more">Step through the workflow<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          <NuxtLink to="/security" :class="more">The security model<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
          <NuxtLink to="/start" :class="more">Set it up<UIcon name="i-lucide-arrow-right" aria-hidden="true" /></NuxtLink>
        </p>
      </section>
    </div>
  </div>
</template>
