# Acceptance and reader trial
Freeze before testing; use same sources, constraints and comparable screenshots/text, blind subscription subagents only. Score each 0 missing/incorrect, 1 partial, 2 correct, list unsupported claims separately. No author rationale or variant labels.
1. What is Comforge, and what is it not?
2. How do repository context, rules, tests and delivery work together?
3. What is the first safe action for a new repository?
4. Is TDD mandatory, and who establishes the trusted policy?
5. What binds verification and delivery, and who merges?
6. Do hooks contain arbitrary agent execution?
7. Does an artifact hash prove content correctness?
8. What happens when a remote write remains uncertain?
9. Which interfaces offer hybrid retrieval?
10. Can the reader locate actual evidence, limits and setup instructions?
Report per-question before/after, sample size, model, limitations, unsupported claims and regressions; no invented scores. Previous 4/10→9/10 trial is not directly comparable to this rubric.
Mechanical checks: actual main baseline; preserve anchors, links, exact generated claims/versions, evidence schema and noJS fallback. All website/root checks in #147. Current ceilings gzip HTML 35000, JS 900000, largest 250000, search 250000; docs SVG raw 35000, chart/demo SVG 10KB. No further raising. Measure actual transfer, DOM, LCP/CLS across repeated local runs if feasible, idle and responsive behavior; no claim of field data. Capture matched before/after and commit-bound manifests. No privileged operations. 
