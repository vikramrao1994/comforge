# Assessors' scores (homepage-005)

Three Claude Sonnet subagents (subscription, no paid API), run in parallel and independently, each
with read access to the rubric and the two packets only. X is this change, Y the base
(`grader-mapping.json`); no assessor knew the mapping. Their full replies were returned to the
implementing agent and are summarized faithfully below, scores verbatim.

| Dimension | A1 X | A1 Y | A2 X | A2 Y | A3 X | A3 Y | Median X | Median Y |
|---|---|---|---|---|---|---|---|---|
| Marketing clarity | 4 | 3 | 3 | 4 | 4 | 3 | **4** | 3 |
| Visual hierarchy | 5 | 3 | 4 | 3 | 4 | 3 | **4** | 3 |
| Product credibility | 5 | 4 | 5 | 4 | 5 | 4 | **5** | 4 |
| Mobile usability | 4 | 3 | 4 | 2 | 4 | 3 | **4** | 3 |

Coverage: A1 and A2 read every tile and both texts. A3 read every mobile tile and both texts but
only the first two desktop tiles of each version, so its desktop judgments rest on the hero and
the first chapters.

## Disagreement

Marketing clarity, A2: Y 4, X 3. X's headline "is vivid but abstract" and its audience "is
implied, not stated"; Y's kicker and summary say what it is. A1 and A3 also called X's headline
abstract but scored X higher, because the summary, the two actions and the install line sit on
the first screen.

## Weaknesses and overclaims they named

- X, all three: the client list ("Works with … Cursor, ChatGPT") drops the per-client verification
  Y shows ("Cursor · untested"); A1 and A3 call it mildly overclaimed.
- X, A2 and A3: the headline does not say what the product is; the reader depends on the summary.
- X, A3: the session shows the search's raw highlight markers («hour») and Markdown asterisks.
- X, A2: the session player starts "Paused" with a large empty area.
- X and Y, all three: on 390 px the tabbed code panel's tab row is clipped at "Copy" and scrolls
  (the shared `CodeCopy`, unchanged by this change).
- X, A1: some evidence is small caption text; the language demo is low-key behind its button.
- Y, all three: too long and dense, many sections of the same weight, "reads like a docs page";
  three competing hero actions; small schematic text on mobile.
- Overclaims in Y: none seen; "Measured, not promised." over exploratory numbers is mildly strong
  (A2). In X: "Evidence over promises" and "Rules your agents can't talk their way past" are
  strong, each qualified on the page (A2, A3).
