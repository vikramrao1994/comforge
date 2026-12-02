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

## Visual assets

Rules for diagrams, charts, demos and brand files are in
[visual identity](visual-identity.md). In short: generated from code under `tooling/`, checked
in CI, legible in light and dark, with alt text that states what the picture shows, and small.
Prefer one good picture to decorating every section.

## Structure

- **README:** pitch, a read-only first command, one demo, outcomes, proof with its limits, packages,
  links. Reference depth goes elsewhere.
- **Getting started and guides:** one task per page, the commands, then the limits.
- **Recipes:** executable, with "How this page is tested", errors and cleanup sections
  (`bun run validate recipes`).
- **Reference and concepts:** complete and exact. This is where precision lives.
- **Package READMEs:** useful alone on npm: what it does, install, one example, its surface, a
  link back. Image URLs use `https://github.com/vikramrao1994/comforge/raw/main/…`.
