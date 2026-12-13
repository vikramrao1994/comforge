# Frozen reader rubric (written before any reader ran) — docs-skill-001

Each reader gets ONE page (A = before, B = after; the label is never shown) and the questions for
that page. A reader may answer "the page does not say". Scoring per question: 2 = correct and
complete per the key; 1 = partially correct; 0 = wrong or "does not say" when the page in that
version contains the answer; H = asserts a fact contradicted by the key (hallucination count).
Also recorded: ambiguities the reader reports, and minutes are not measured.

## authorization-and-trust
Q1. You committed comforge.config.json with security.authorization {mode: owner-grant} locally,
    not pushed. Can Comforge now make governed writes? Why?
    KEY: No. Configuration is read from the remote base branch; a local commit is not trusted
    (doctor: awaiting-trusted-baseline). Must be merged through review and fetched.
Q2. After the merge, the base-branch config has no security.authorization. What works and what
    does not?  KEY: read-only use works; every GitHub write is refused (authorization-required);
    owner must set the mode on the base branch.
Q3. An agent runs the commands. Which mode, and what must not be true about the signing key?
    KEY: owner-grant; the agent must not be able to read the signing key.
Q4. Does Comforge stop a developer pushing directly from a terminal?  KEY: No (outside its
    control; branch rulesets enforce that; the hook only covers supported clients' calls it sees).

## troubleshooting
Q1. `deliver` exited 4. What do you do?  KEY: rerun the same command.
Q2. A write is reported `ambiguous`; afterwards one stays indeterminate after you checked GitHub.
    KEY: recover <ID> --execute; then recover --abandon --execute.
Q3. A Codex project hook never denies anything.  KEY: project not trusted / hook not reviewed in
    Codex (silently skipped); check hooks status --client codex (review.recorded), trust and approve.
Q4. cleanup fails with `stale`. Should you edit the initiative record?  KEY: No; the error's commit
    names the refused commit; owner reviews; removing the merged clone frees it.

## persistence-and-reconciliation
Q1. A write's answer was lost. Will Comforge resend it automatically?  KEY: No; indeterminate,
    never resent automatically.
Q2. Name the states a write can end in and how indeterminate is resolved.  KEY: succeeded, failed,
    indeterminate (recover finds → succeeded), abandoned (recover --abandon after complete search).
Q3. Is delivery exactly-once?  KEY: No exactly-once claim.

## Skill trial (old skill vs new skill), judged blind
Task for both authors: "Audit docs/integrations/cursor.md for a reader setting up Cursor; list
concrete problems with file:line and propose replacement text for the top 3. Do not edit files."
Judge criteria (each 1–5) + counts: factual accuracy against the repository; concreteness
(file:line); preservation of exact terms, qualifiers and boundaries (e.g. 'untested'); avoidance
of invented claims (count each claim not supported by the repo); usefulness of proposed text.
