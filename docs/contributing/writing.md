# Writing guide

Comforge's human-facing docs are written by one developer for another. This page is how to keep
them that way. Agent-facing files (`skills/`, `llms.txt`, `CLAUDE.md`, `context/routing.json`)
and the generated reference follow their own rules: precise, complete, and checked by
`bun run validate`.

## Voice

- **Problem first.** Say what goes wrong without Comforge in the reader's terms, then what
  changes. "Your agent cites the decision" before "revision-bound retrieval".
- **One claim per sentence.** If a sentence needs three qualifiers, it is three sentences, or
  the qualifiers belong on the reference page.
- **Plain words.** Prefer "checks" to "governs", "record" to "artifact", "the commit" to "the
  candidate head" outside reference pages. Keep a technical term when it's the term the reader
  will type.
- **Say each guarantee once, where it matters.** The full trust model lives in
  [security](../security/authorization-and-trust.md) and
  [known limitations](../troubleshooting/known-limitations.md). A landing page gives a guarantee
  one short sentence where it changes what the reader does.
- **No filler.** No "seamless", "powerful", "robust", no closing summaries that repeat the page,
  no emoji headings, no lists of three for rhythm. Bold only the words a scanning reader needs.
- **Keep the strength of every claim.** An edit for style never turns "may" into "does", drops
  "only", or removes a boundary the reader relies on ("guidance is not authority", "integrity is
  not correctness"). Commands, paths, flags and identifiers are never reworded.
- **Condition before instruction.** "If the base branch has no configuration, run …", so the
  reader who is not in that case can skip it.

## Claims and numbers

- Every number states its unit and scope in the same sentence, and links to its method.
- A positive result is never more than one click from its counterexamples and limits.
- Benchmark numbers come from `evidence/`, and the README headline is checked against it
  (`bun run validate benchmarks`). Never type a figure that a generator can read.
- Gross and net are different numbers. Say which one you mean.
- Published, implemented, experimental and planned are different states. A line that says
  "published" must name the current release (`bun run validate versions`).
- No invented users, testimonials, adoption numbers or comparisons with tools nobody ran.
- Client support says what was verified: registration, a session, or nothing.

## Examples

- Commands in docs are real. Recipes run in CI; README examples are copied from `examples/` or
  recorded demos (`bun run validate excerpts`).
- Use the synthetic world (`acme/widgets`, `ACME-101`) for examples, never a real repository.
- Show the dry run before `--execute`.
- An error is documented as what the reader sees, why it happens, and the exact fix.
- A placeholder is visibly fake (`<ISSUE>`, `ACME-101`) and every code block says in a sentence
  what it does.

## Visual assets

Rules for diagrams, charts, demos and brand files are in
[visual identity](visual-identity.md). In short: generated from code under `tooling/`, checked
in CI, legible in light and dark, with alt text that states what the picture shows, and small.
Prefer one good picture to decorating every section.

A diagram that is mostly boxes and arrows can be a Mermaid fence in the page itself: GitHub draws
it, and the site renders it to a static image. Give it an `accTitle` and an `accDescr` that says
what it shows, use only the [supported types and syntax](website.md#diagrams), and run
`bun run diagrams` in `apps/website` before committing. Do not use GitHub alerts
(`> [!NOTE]`); write `> **Note:** …` ([Markdown on the site](website.md#markdown-on-the-site)).

## Page types

Every page under `docs/` has one type, declared in [`docs/pages.json`](../pages.json) with its
place in the site's navigation (`bun run validate pages`). The types follow
[Diátaxis](https://diataxis.fr/), as Mintlify's
[guide to technical documentation](https://www.mintlify.com/library/how-to-write-technical-documentation)
applies it: a page that teaches, solves, describes and explains at once does none of them well.

| Type | Answers | Lives in | Rule |
|---|---|---|---|
| `tutorial` | "Show me it working" | Get started | one complete path from an empty project to a visible result, every step shown |
| `how-to` | "How do I …?" | Guides, Integrations | one task, for a reader who already knows what they want |
| `reference` | "What exactly does … do?" | Reference | complete and exact, generated where a contract exists |
| `explanation` | "Why does it work this way?" | Concepts, decisions | the model and the trade-offs, no steps |
| `reproduction` | "Prove it" | Resources › Recipes | the CI-executed `sh recipe` script for a task; linked from its guide, never the first page a reader is sent to |
| `evidence` | "What was measured?" | Resources, reports | demos, benchmarks, case studies, with their limits |
| `index`, `project` | landing pages; how this repository is run | anywhere; Project | |

One task has one canonical page: the manifest's `task` is unique. Another page that needs the
task links there instead of repeating it.

### A tutorial or how-to

The check requires the sections in bold; the rest is how to write them. The shape follows
Vercel's CLI guides (for example [deploying from the CLI](https://vercel.com/docs/projects/deploy-from-cli)):
the answer first, then numbered steps that each pair a command with what happens.

1. **Title**: a verb and the outcome ("Search your repository's decisions"), not a feature name.
2. **Opening**: one or two sentences: what the reader has at the end, and when this page
   applies. The first command or snippet is on the first screen.
3. **`## Before you begin`**: runtime and the exact published package versions the page was
   tested with; the starting state (any Git repository, a configured one, a pushed base branch);
   permissions and credentials; and any cost, network call or write. Say which interface the
   page uses, and name the equivalent ones only where they really do the same thing.
4. **`## 1. <action>`**, `## 2. <action>`, …: one action per step. One or two sentences on why,
   then the command or snippet with its filename (an info string like `ts [src/main.ts]`) and working
   directory, then what the reader should see. Every import, helper and variable a snippet uses
   is defined in it or in an earlier step, or the step links the complete file. Fixture plumbing
   stays in the example project. A step that writes says what it changes, and shows the dry run
   before `--execute`.
5. **`## Verify …`**: one deterministic check, its real output, and what that output means.
6. **`## Troubleshooting`**: symptom or error code, cause, the exact fix. Link
   [errors](../reference/errors.md) for the rest.
7. Optional: **cleanup or rollback**, saying what to remove and what stays.
8. **`## Next steps`**: two or three links: the next task, the reference, the complete runnable
   example or recipe.

Keep each step's purpose and its observable result together; cut anything that is neither. Use
second person and the imperative ("Run", "Add") and short paragraphs. Keep internal ticket ids,
evidence file names and CI mechanics out of the reading path: they belong under "How this page
is tested" on a recipe, or in `evidence/`. A block of commands at the top is welcome when it is
safe to paste as a whole; never put a write with `--execute` in one.

**Output is real**: copied from a run against the published packages, shortened with `…`, never
edited. Fence it with the info string `text [output]`.

**Anchors are a contract.** Links from READMEs, package pages, agents' context and other sites
point at headings. When you rename or remove a heading, keep its old anchor on its own line
above the new heading: `<a id="old-anchor"></a>`. `tests/docs/fixtures/doc-anchors.json` freezes
every anchor that existed; `bun run validate pages` fails when one disappears.

## Structure

- **README:** pitch, a read-only first command, one demo, outcomes, proof with its limits, packages,
  links. Reference depth goes elsewhere.
- **Getting started and guides:** one task per page, in the shape above.
- **Recipes:** executable, with "How this page is tested", errors and cleanup sections
  (`bun run validate recipes`). A recipe opens by linking the guide that owns its task.
- **Reference and concepts:** complete and exact. This is where precision lives.
- **Package READMEs:** useful alone on npm: what it does, install, one example, its surface, a
  link back. Image URLs use `https://github.com/vikramrao1994/comforge/raw/main/…`.

## Applying this guide

The skill [`contributor-technical-writing`](../../skills/contributor-technical-writing/SKILL.md)
is the working procedure: reader and task, audit with file:line evidence, a claim-to-source map,
the draft, an editorial pass, a blind reader review for substantial rewrites, and the checks.
`bun run validate pages links versions excerpts recipes benchmarks` enforces the mechanical
parts; voice, clarity and duplication are advisory and judged by review
([what enforces what](enforcement.md)). The principles here were checked against the external
guides listed in [docs-skill-001](../reports/docs-skill-001.md#sources); ideas were adopted, prose
was not copied.
