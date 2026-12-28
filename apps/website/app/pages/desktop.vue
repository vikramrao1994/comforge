<script setup lang="ts">
// The desktop application's page. Every version, file, checksum and signing state comes from the
// committed release records, and every picture from the capture manifest (composables/useDesktop).
// The words here say what the application is and is not; they state no fact about a release.
useSeoMeta({
  title: "Comforge Studio",
  description:
    "Comforge Studio (formerly Comforge Dispatcher Desktop), a developer preview: a window around the local dispatcher for approving, following and reviewing authorized engineering work. Downloads, checksums, signing status and limitations.",
});
const { repository } = useSite();
const { latest, releases, updatesTo, captures, megabytes } = useDesktop();

const SIGNING: Record<string, string> = {
  signed: "Signed with an Apple Developer ID and notarized; both were verified before publication.",
  adhoc: "Signed ad hoc and not notarized: Apple has not checked this build, and macOS asks before it opens it the first time.",
  unsigned: "No code signature: the checksum is the check.",
};
const offered = computed(() => latest.platforms.filter((p) => !p.defect));
const withheld = computed(() => latest.platforms.filter((p) => p.defect));
// The primary download is the supported platform's, and only when that file is fit to offer.
const primary = computed(() => offered.value.find((p) => p.support === "supported")?.files[0] ?? null);
const primaryPlatform = computed(() => offered.value.find((p) => p.support === "supported") ?? null);

const steps = [
  {
    title: "Install and check",
    text: "Download the file for your platform, compare its SHA-256 with the one listed here, and open it. It asks for one thing: the folder of a repository you cloned. No account is needed for that.",
    captures: ["repository"],
  },
  {
    title: "See what the repository needs",
    text: "Audit one exact commit, read the rules the repository sets itself, and see who imports whom. Findings come with their evidence and with what could not be checked, never a score. The ones you select become a specification draft; publishing and approving it stay separate decisions. An audit runs none of your tests or builds.",
    captures: ["health", "architecture"],
  },
  {
    title: "Let agents work on it, if you want",
    text: "This part needs your GitHub account, a coding agent you are signed in to, and a readiness check that must pass. The repository then becomes a route the dispatcher may take work from. Its own Comforge setup and policies are previewed as exact differences, written only after you confirm, and trusted only once they are merged to the base branch.",
    captures: ["repositories", "policy-review"],
  },
  {
    title: "Approve the exact specification",
    text: "A published specification waits in the overview until you approve it. The review names the agent, the commands it may run, how many launches and for how long. The approval is bound to that issue revision's digest.",
    captures: ["approval"],
  },
  {
    title: "Follow the job",
    text: "A job shows who holds it now: the dispatcher, an agent, the checks on your computer or you. Each stage appears once it is recorded, and an agent is shown at work only once its process is. An agent's question stops the job and waits for your answer; a blocked job says why and what to fix.",
    captures: ["execution", "job-question"],
  },
  {
    title: "Review the pull request",
    text: "Work that passed verification arrives as a draft pull request on GitHub. The files of the issue and the pull request (mockups, screenshots, PDFs, recordings) open in the window, checked against their manifests first. Reviewing and merging it is yours: the application never merges, approves or pushes for you.",
    captures: ["file-viewer"],
  },
];
const limits = [
  "macOS on Apple silicon and Linux on x86-64 only. Windows is not supported: the dispatcher itself refuses it. macOS on Intel is not built or tested.",
  "Linux is a preview platform: built, tested and smoke-tested in CI, not yet verified in use on a Linux desktop.",
  "Not a sandbox. An agent runs on your computer, as you, and can read what your account can read. A run is attended unless you declared an isolated deployment.",
  "It never merges, approves or pushes for you, and opens no network port.",
  "Agents sign in with their own interactive programs; the application shows the command and checks again.",
  "No build provenance attestation is made yet: verify downloads by checksum.",
];
// Released, without a picture: each with its limit and its guide.
const more = [
  {
    title: "A deep audit, by an agent",
    text: "After the fixed checks, Claude Code can investigate a copy of the audited commit, which it can only read.",
    limit: "It needs Claude Code, and its findings are claims to check.",
    to: "/docs/guides/audit-repository",
    label: "How audits work",
  },
  {
    title: "Continue a stopped job yourself",
    text: "Take a job over in your own terminal agent, with a prompt that says where it stopped. The dispatcher starts nothing there until you return it, and then verifies your commits like any others.",
    limit: "Your terminal agent works under its own permissions. The prompt restricts nothing and grants nothing.",
    to: "/docs/guides/local-dispatch#continue-a-held-job-in-your-own-terminal",
    label: "Continue a held job",
  },
  {
    title: "Choose the model, see the usage",
    text: "Pick the model, effort and output limit when you approve, within what your configuration allows. The job then shows which model its client used and the tokens it reported.",
    limit: "Tokens are not a price or a quota. A forecast appears only after five comparable launches that finished.",
    to: "/docs/guides/local-dispatch#choose-the-model-for-one-launch",
    label: "Models and estimates",
  },
];
const link = "font-medium text-highlighted underline underline-offset-4";
</script>

<template>
  <div class="mx-auto max-w-6xl px-4 py-12 sm:px-6">
    <p class="eyebrow">Comforge Studio · Developer preview (alpha)</p>
    <h1 class="mt-3 max-w-4xl text-4xl font-bold tracking-tight text-highlighted sm:text-5xl">One place to supervise authorized engineering work.</h1>
    <p class="mt-4 max-w-3xl text-lg text-muted">
      Comforge Studio (formerly Comforge Dispatcher Desktop) is an optional window around the
      <NuxtLink to="/docs/guides/local-dispatch" :class="link">local dispatcher</NuxtLink>: approve a specification, follow the job, answer the agent, review the pull request. It runs on your computer
      and bundles the published dispatcher unchanged. You do not need it to use Comforge.
    </p>
    <div class="mt-6 flex flex-wrap items-center gap-3" data-testid="desktop-actions">
      <UButton v-if="primary" :to="primary.url" external size="xl" class="min-h-11" icon="i-lucide-download" data-testid="desktop-download">Download {{ latest.version }} for {{ primaryPlatform?.os }}</UButton>
      <UButton to="#download" size="xl" class="min-h-11" icon="i-lucide-file-check-2" :color="primary ? 'neutral' : 'primary'" :variant="primary ? 'outline' : 'solid'">Files and checksums</UButton>
      <UButton to="#tour" size="xl" class="min-h-11" icon="i-lucide-play" color="neutral" variant="outline">Watch the tour</UButton>
      <UButton :to="latest.url" external target="_blank" rel="noopener" size="xl" class="min-h-11" icon="i-lucide-scroll-text" color="neutral" variant="ghost">Release notes</UButton>
      <UButton to="/docs/guides/dispatcher-desktop" size="xl" class="min-h-11" color="neutral" variant="ghost" trailing-icon="i-lucide-arrow-right">Read the guide</UButton>
    </div>
    <UAlert
      v-for="p in withheld"
      :key="p.target"
      class="mt-6 max-w-3xl"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      :title="`${p.os}: version ${latest.version} is not offered here`"
      :description="p.defect ?? ''"
      data-testid="desktop-withheld"
    />

    <ProductCapture name="workflows" eager class="mt-10" />

    <section id="tour" class="mt-16 scroll-mt-20" aria-labelledby="tour-title">
      <h2 id="tour-title" class="text-2xl font-bold text-highlighted">A tour of the window</h2>
      <MediaPlayer media="studio-tour" class="mt-6" />
    </section>

    <section id="download" class="mt-16 scroll-mt-20" aria-labelledby="download-title">
      <h2 id="download-title" class="text-2xl font-bold text-highlighted">Download and verify</h2>
      <p class="mt-3 max-w-3xl text-muted">
        Version {{ latest.version }}, published {{ latest.published }}, built from commit
        <a :href="`${repository}/commit/${latest.commit}`" class="font-mono" :class="link">{{ latest.commit.slice(0, 7) }}</a>. Release channel: {{ latest.channel }}.
      </p>
      <div class="mt-6 overflow-x-auto" role="region" aria-label="Files of this release" tabindex="0">
        <table class="w-full min-w-[44rem] text-sm" data-testid="desktop-files">
          <thead>
            <tr class="border-b border-default text-left">
              <th scope="col" class="py-2 pr-4">Platform</th>
              <th scope="col" class="py-2 pr-4">File</th>
              <th scope="col" class="py-2 pr-4">Size</th>
              <th scope="col" class="py-2">SHA-256</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="p in latest.platforms" :key="p.target">
              <tr v-for="f in p.files" :key="f.name" class="border-b border-default align-top">
                <th scope="row" class="py-3 pr-4 text-left font-medium text-highlighted">
                  {{ p.os }}
                  <span class="block text-xs font-normal text-muted">{{ p.label }}</span>
                </th>
                <td class="py-3 pr-4">
                  <a v-if="!p.defect" :href="f.url" :class="link">{{ f.kind }}</a>
                  <span v-else class="font-medium text-highlighted">{{ f.kind }}: not offered</span>
                  <span class="block break-all font-mono text-xs text-muted">{{ f.name }}</span>
                </td>
                <td class="py-3 pr-4 whitespace-nowrap text-muted">{{ megabytes(f.bytes) }}</td>
                <td class="py-3"><code class="break-all font-mono text-xs text-toned">{{ f.sha256 }}</code></td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <details class="mt-6 max-w-3xl text-sm" data-testid="desktop-signing">
        <summary class="min-h-11 cursor-pointer py-3 font-semibold text-highlighted">Signing, checksums, warnings and the bundled engine</summary>
      <ul class="space-y-2 text-muted">
        <li v-for="p in offered" :key="p.target"><strong class="text-highlighted">{{ p.os }}.</strong> {{ SIGNING[p.signing] }}</li>
        <li>
          <strong class="text-highlighted">Before you open a file,</strong> compare its SHA-256 with the one above. A match shows the file is the one published here. It is not Apple's verdict on it, and
          it does not show the software is free of malware.
        </li>
        <li>
          <strong class="text-highlighted">If macOS says the application is damaged, or warns of malware, stop.</strong> That is not the first-open prompt of software that is not notarized. Delete
          the file, download it again, and <a :href="`${repository}/issues`" :class="link">report it</a> if the checksum still matches.
          <NuxtLink to="/docs/guides/dispatcher-desktop#_1-install-and-check-the-application" :class="link">Install and first open, step by step</NuxtLink>.
        </li>
        <li>
          Bundled engine:
          <span v-for="(e, i) in latest.engine.packages" :key="e.name"><code class="font-mono text-xs">{{ e.name }}</code> {{ e.version }}<template v-if="i < latest.engine.packages.length - 1">, </template></span>,
          run by {{ latest.engine.runtime }}. The application verifies this engine against a digest built into it. Its version and its preview status are its own: the packages it bundles are published
          releases with their own <NuxtLink to="/changelog" :class="link">changelog</NuxtLink>.
        </li>
      </ul>
      </details>
    </section>

    <section id="walkthrough" class="mt-16 scroll-mt-20" aria-labelledby="walkthrough-title">
      <h2 id="walkthrough-title" class="text-2xl font-bold text-highlighted">From install to review</h2>
      <ol class="mt-8 space-y-14">
        <li v-for="(s, i) in steps" :key="s.title" class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-10">
          <div>
            <p class="font-mono text-sm text-muted" aria-hidden="true">0{{ i + 1 }}</p>
            <h3 class="mt-1 text-xl font-semibold text-highlighted">{{ s.title }}</h3>
            <p class="mt-2 text-muted">{{ s.text }}</p>
          </div>
          <div v-if="s.captures.length" class="grid gap-8">
            <ProductCapture v-for="c in s.captures" :key="c" :name="c" />
          </div>
        </li>
      </ol>
    </section>

    <section id="more" class="mt-16 scroll-mt-20" aria-labelledby="more-title" data-testid="desktop-more">
      <h2 id="more-title" class="text-2xl font-bold text-highlighted">Also in version {{ latest.version }}</h2>
      <ul class="mt-6 grid gap-8 border-t border-default pt-6 lg:grid-cols-3">
        <li v-for="n in more" :key="n.title">
          <h3 class="text-lg font-semibold text-highlighted">{{ n.title }}</h3>
          <p class="mt-2 text-muted">{{ n.text }}</p>
          <p class="mt-2 text-sm text-muted">{{ n.limit }}</p>
          <p class="mt-3 text-sm"><NuxtLink :to="n.to" :class="link">{{ n.label }}</NuxtLink></p>
        </li>
      </ul>
    </section>

    <section id="connections" class="mt-16 scroll-mt-20" aria-labelledby="connections-title">
      <h2 id="connections-title" class="text-2xl font-bold text-highlighted">Sign-in and optional connections</h2>
      <ul class="mt-4 max-w-3xl list-disc space-y-2 pl-5 text-muted">
        <li>Signing in is the GitHub CLI's own browser flow. The window shows its one-time code and never sees a password or a token.</li>
        <li>Remote connections are optional. An event target is an HTTPS address you run, the repositories whose events it receives, and a signing secret kept in the system's credential store.</li>
      </ul>
    </section>

    <section id="updates" class="mt-16 scroll-mt-20" aria-labelledby="updates-title">
      <h2 id="updates-title" class="text-2xl font-bold text-highlighted">Updates</h2>
      <p v-if="updatesTo" class="mt-3 max-w-3xl text-muted" data-testid="desktop-updates">
        On macOS the application checks for a newer version and offers it under Settings → Updates; the current update is {{ updatesTo }}. It installs an update only if the archive verifies against a
        key built into the application, never an older version, and never while the dispatcher is listening or a job is running. That key is the project's own and is separate from Apple's code
        signing. Linux packages update by installing the newer package.
      </p>
      <p v-else class="mt-3 max-w-3xl text-muted" data-testid="desktop-updates">
        Version {{ latest.version }} does not update itself: a newer version is installed by hand, from this page.
      </p>
      <p class="mt-2 max-w-3xl text-sm text-muted">
        <NuxtLink to="/docs/guides/dispatcher-desktop#upgrade-uninstall-and-roll-back" :class="link">Update, uninstall and roll back</NuxtLink>
      </p>
    </section>

    <section id="limits" class="mt-16 scroll-mt-20" aria-labelledby="limits-title">
      <h2 id="limits-title" class="text-2xl font-bold text-highlighted">What this preview is, and is not</h2>
      <ul class="mt-4 max-w-3xl list-disc space-y-2 pl-5 text-muted">
        <li v-for="l in limits" :key="l">{{ l }}</li>
        <li>
          The pictures on this page: {{ captures.statement }}
          <span class="block text-sm">{{ captures.renderer }}. Release commit <code class="font-mono text-xs">{{ captures.release.commit.slice(0, 12) }}</code>.</span>
        </li>
      </ul>
      <p class="mt-4 text-sm text-muted">
        <NuxtLink to="/docs/troubleshooting/known-limitations" :class="link">Known limitations</NuxtLink>
        ·
        <a :href="`${repository}/issues`" :class="link">Report a problem or send feedback</a>
      </p>
    </section>

    <section id="alternatives" class="mt-16 scroll-mt-20" aria-labelledby="alternatives-title">
      <h2 id="alternatives-title" class="text-2xl font-bold text-highlighted">You do not need the application</h2>
      <p class="mt-3 max-w-3xl text-muted">
        Comforge Studio is one of four ways to the same services. The
        <NuxtLink to="/docs/guides/local-dispatch" :class="link">CLI</NuxtLink> runs the dispatcher from a terminal, the
        <NuxtLink to="/docs/getting-started/quickstart-mcp" :class="link">MCP server</NuxtLink> connects the agent client you already use, and the packages embed in your own host. <NuxtLink to="/docs/api/tool-selection" :class="link">Choosing an interface</NuxtLink>.
      </p>
      <p v-if="releases.length > 1" class="mt-3 text-sm text-muted">
        Earlier versions:
        <span v-for="(r, i) in releases.slice(1)" :key="r.version"><a :href="r.url" :class="link">{{ r.version }}</a><template v-if="i < releases.length - 2">, </template></span>.
      </p>
    </section>
  </div>
</template>
