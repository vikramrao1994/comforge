# Assessors' scores (homepage-006)

Three Claude Sonnet subagents, run in parallel and independently, each with read access to the
rubric and the two packets only. X is this change, Y the base (`grader-mapping.json`, seed 165);
no assessor knew the mapping. Their replies were returned to the implementing agent and are
summarized faithfully below, scores verbatim.

| Dimension | A1 X | A1 Y | A2 X | A2 Y | A3 X | A3 Y | Median X | Median Y |
|---|---|---|---|---|---|---|---|---|
| Marketing clarity | 5 | 5 | 5 | 5 | 5 | 5 | **5** | 5 |
| Visual hierarchy | 4 | 4 | 4 | 4 | 4 | 4 | **4** | 4 |
| Product credibility | 4 | 4 | 5 | 4 | 5 | 4 | **5** | 4 |
| Mobile usability | 4 | 4 | 4 | 4 | 4 | 4 | **4** | 4 |
| Visual distinctiveness | 4 | 3 | 4 | 3 | 4 | 3 | **4** | 3 |
| MCP comprehension | 4 | 1 | 4 | 1 | 4 | 1 | **4** | 1 |

Coverage: all three read every tile of both versions (X: 6 desktop, 8 mobile; Y: 5 desktop,
7 mobile) and both texts; nothing failed to open. The tiles are static full-page screenshots, so
interactive states (other clients, other stages) were not visible; all three said so.

## Disagreement

Product credibility, A1: X 4, Y 4, against 5 and 4 from A2 and A3. A1 credited X's CI label and
its repository case, but found Y "slightly cleaner" with "no scope gaps". No assessor scored X
lower than Y on any dimension.

## Weaknesses and overclaims they named

- X, all three: the connected-agents chapter is dense, and long on a phone (about three screens);
  the static tile shows only ChatGPT's paths, so what the coding agents may do needs a click.
- X, all three: in the static screenshot the run's frame is cut off mid-transcript. (Without
  JavaScript the frame holds all five stages and scrolls; hydrated, it shows one stage. The
  screenshots show the server state.)
- X, A1 and A3: the verification labels ("registration", "live sessions") are terse and not
  explained on the page; each links its integration page, which explains them.
- X, A2 (possible overclaim): "Every client works on the same repository records" beside very
  different verification labels may read as equal capability. A1 (qualified overclaim): the same
  sentence next to ChatGPT's "not used" local lane, and "Review from anywhere" while the
  repository case says no connected review was recorded.
- X and Y, all three: the benchmark figures dominate their caveats; the code tab row is clipped
  on 390 px (the shared `CodeCopy`, unchanged here).
- X and Y, A1: the hero says "Sets up … Cursor (untested)".
- Y, all three: MCP is nearly absent; "Handed between agents, verified on read" names no client
  or transport.

## Changed after the assessment, not re-assessed

- The chapter's lead now reads "Each client reaches the same repository records through MCP or
  the CLI, with only what your host grants it", so the sentence no longer reads as equal
  capability (A1, A2).
