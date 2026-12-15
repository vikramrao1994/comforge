# Assessors' scores, round 2 (homepage-006, revisions 1 and 2)

Three Claude Sonnet subagents, run in parallel and independently, each with read access to the
rubric and the three packets only. Z is the head delivered before the revisions (`9b978e4`); X is
the revised page under the brand headline (*Your agents write code. Comforge makes the work hold
together.*), Y the same page under the proposed one (*Your tools. Your agents. No lock-in.*)
(`grader-mapping.json`, seed 166). No assessor knew the mapping; all three said, unprompted, that
X and Y differ only in the headline and that Z is a different page. Their replies were returned to
the implementing agent and are summarized faithfully below, scores verbatim.

| Dimension | A1 X | A1 Y | A1 Z | A2 X | A2 Y | A2 Z | A3 X | A3 Y | A3 Z | Median X (brand) | Median Y (no lock-in) | Median Z (before) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Vendor independence (first two chapters) | 4 | 5 | 3 | 4 | 4 | 2 | 4 | 5 | 2 | **4** | 5 | 2 |
| Interoperability with existing tools (first two chapters) | 4 | 5 | 3 | 4 | 4 | 3 | 4 | 4 | 3 | **4** | 4 | 3 |
| Productivity through continuity (first two chapters) | 4 | 3 | 2 | 3 | 3 | 2 | 3 | 3 | 3 | **3** | 3 | 2 |
| Visual distinctiveness | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | **4** | 4 | 4 |
| Visual hierarchy | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 3 | **4** | 4 | 4 |
| MCP and permissions comprehension | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 3 | **4** | 4 | 4 |
| Product credibility | 5 | 5 | 5 | 5 | 5 | 5 | 4 | 4 | 4 | **5** | 5 | 5 |
| Mobile usability | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | 4 | **4** | 4 | 4 |

Coverage: all three read every tile of all three versions (6 desktop each; 9 mobile for X and Y,
8 for Z) and all three texts; nothing failed to open. The tiles are static, so no interactive
state or motion was assessed.

## The headline comparison

- **A1: the brand headline** lets a newcomer understand sooner: "it names a problem and a role
  for the product"; "No lock-in" "tells you what it is not, not what it does". The proposed one is
  clearer on vendor independence and more scannable.
- **A2: split.** The proposed headline says sooner *why* a reader would want it ("shorter, states
  a benefit, and speaks to the reader's existing setup"); the brand headline is "clearer about
  what the product is", though "hold together" is abstract.
- **A3: the brand headline** for comprehension: it "names the problem … and the product's role";
  the proposed one "states only a negative" and does not say what the product does until the
  kicker and the summary. The proposed one wins on vendor independence.

No assessor found that either headline claims more than the page supports; all three called "No
lock-in" the stronger claim, safe only because its qualification sits directly beneath it, and A1
that "Cursor untested" strains it.

## Disagreements

- The headline, above: two for the brand headline, one split.
- Vendor independence: Y above X for A1 and A3 (5 against 4), equal for A2.
- Productivity through continuity: A1 scored X 4 and Y 3 (the brand headline is about effort);
  A2 and A3 scored both 3. No version reached 4: the bounded figures sit below the first two
  chapters, and what effort is saved is named only as "re-entering context".
- Z: A3 scored its hierarchy and MCP comprehension 3 (a busier hero, roles "buried in a terminal
  transcript"); A1 and A2 scored them 4.

## Weaknesses and overclaims they named

- X, all three: the vendor-independence message is one small grey line under the actions.
- Y, all three: the headline does not say what the product is.
- X and Y, A2: the handoff chapter is still a dense panel; A1: all three have "dense
  dashboard-like middles".
- X and Y, A1: the hero graphic's labels overlap slightly on a phone.
- All versions, all three: the benchmark figures are larger than their caveats; the code tab row
  clips on 390 px. A1: "the same in every language" is shown with TypeScript fixtures only (the
  other languages are behind "Try each language").
- "Your tools" is only partly evidenced: the page shows agents and GitHub (A3).

## Changed after the assessment, not re-assessed

- The brand headline is kept, as revision 2 asks when it is understood better. The proposed line
  now stands directly under it as a second, prominent line (*Your tools. Your agents. No
  lock-in.*), ahead of the summary and its qualification, instead of in small grey text.
- The connected chapter links the bounded proof ("What it saved, and where it did not").
