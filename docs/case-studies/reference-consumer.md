# Case study: the reference consumer

Comforge didn't start as a product. It grew inside a private production web application that
one developer maintains with coding agents, as the tooling that kept those agents honest:
specifications before work, one checkout per ticket, validation of the exact commit, and a
record of every GitHub write. In late 2026 that tooling was pulled out into the Comforge packages
here, and the application started consuming them from npm like any other user.

This page is what that move changed, measured in the application's own repository. The
application is private, so none of these figures can be reproduced from this repository. They
are copied, with their scope, into
[`evidence/case-study/reference-consumer.json`](../../evidence/case-study/reference-consumer.json).

![Bar chart: the consumer's Comforge integration surface fell from 38,322 to 28,649 lines; its tracked checkout fell from 2,078,786 to 1,772,618 lines after archiving old evidence; gross removals of its own policy engines and runtime are listed as notes](../assets/charts/case-study.svg)

## The problem

The agents were productive and forgetful. Sessions reopened settled decisions, and handovers
between sessions lost state. The home-grown lifecycle around them had grown to tens of
thousands of lines of tooling and tests, written for that one repository and maintained by the
same person who wrote the product.

## What changed

**The integration surface shrank by a quarter.** The application's own copies of the lifecycle,
the GitHub client and consumer verification were replaced by the published packages. Over the
audited surface (tooling, tests, generated records and configuration) it went from 193 files and
38,322 lines to 136 files and 28,649 lines, −25.2%. Production code was unchanged.

**Two engines became one dependency.** Its own hygiene and architecture engines were replaced
by `@comforge/validation`: 55 files and 4,846 lines removed, plus 24 test files and 46 rule
fixtures. That is a gross figure. No like-for-like net comparison was measured, so no percentage
is claimed here.

**A runtime was retired, not extracted.** 13,374 lines of its own execution runtime were deleted
on purpose. Comforge has no execution runtime; none of that code moved into it.

**Old evidence left the checkout, still verifiable.** Over three batches, the application's own
archive tool removed 1,145 old evidence files (318,706 lines) from the working tree. Across the
whole tree, manifests included, that is a net 1,132 fewer files, 306,168 fewer lines and 12.2 MB
less to check out. `@comforge/validation` 0.2.0 verifies that every removed file sits in a
committed manifest and is recoverable from Git, so old reports' references still resolve. A
clone and the Git history are no smaller.

## One feature, two agents

In December 2026 the application shipped a homepage feature, then a visual refinement of it with
one round of revision, without anyone copying files between tools:

1. **Planning, in ChatGPT.** Through the application's remote MCP host (`createHttpHandler`
   behind its own OAuth), ChatGPT published each specification as an issue and attached its
   design references to it: 13 files in all, 11 SVG mockups and 2 Markdown notes.
2. **Implementation, in Claude Code.** In its own checkout per ticket, the coding agent pulled
   those references verified, built the feature, validated the exact head and attached its
   screenshots to the issue as evidence: 69 WebP screenshots, 25 for the first feature and 44
   for the refinement and its revision, the latter bound to the two commits they show.
3. **Review and merge, by a person.** Both pull requests were reviewed and merged by the owner.

![Diagram: a planning assistant recalls decisions and publishes the specification and design references to an issue; a local coding agent pulls them, implements in its own checkout, verifies the head and attaches screenshots bound to that commit to the pull request; the assistant reviews the screenshots and asks for a revision; a person reviews and merges](../assets/diagrams/workflow.svg)

What it showed about the clients, not about the code: ChatGPT's connector drops MCP image
content before the model, so the host returns files to it as embedded resources, which it did
read; it could not fetch download links. Details per client are in the
[artifact guide](../guides/exchange-artifacts.md#what-each-client-receives).

These are counts of what was published
([evidence](../../evidence/case-study/reference-consumer.json), `workflows`), not a benchmark or
an adoption figure. They do not mean every screenshot was looked at by a model or a person, and
the two agents were run by the same maintainer. A reproducible version of the exchange is
[recipe 20](../recipes/20-artifact-exchange.md).

## What it measured on agents

The application's repository is where the [guided
benchmark](../benchmarks/guided-integration-001.md) ran: 18 blind-scored Claude Code sessions,
six tasks, one repetition, lexical retrieval only. The guided setup used fewer input-equivalent
tokens, less time and scored higher on average. It also lost the security task to plain Claude
Code, and did no better on citation accuracy. A synthetic campaign earlier found ordinary tools
cheapest ([diagnosis](../benchmarks/e2e-001-diagnosis.md)).

## Lessons

- **Extract what's stable, retire what isn't.** The lifecycle and the policy engines had settled
  shapes and moved into packages. The execution runtime didn't, and was deleted rather than
  generalised.
- **Measure the scope you claim.** Early estimates of the savings mixed scopes. The figures above
  each name what they count, and gross removals stay separate from net change.
- **Keep the negative results next to the positive ones.** The synthetic campaign that found
  ordinary tools cheapest stays linked from every benchmark claim, including this page.

## Limits

- One application, one maintainer, one stack. Nothing here predicts your repository.
- Line counts measure maintenance surface, not value.
- The remote MCP endpoint the application runs behind its own OAuth is private and is not shown
  here.
