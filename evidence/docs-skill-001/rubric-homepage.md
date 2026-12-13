# Frozen rubric: homepage layer chapters, before (1737a32) and after (this revision)

Each reader gets ONE text (P = one version, Q = the other; labels hidden) and these questions.
2 = correct and complete per key; 1 = partial; 0 = wrong or "the page does not say";
H = a claim contradicting the key.

Q1. An agent asks why prices are not cached for an hour. What does it get back, and how can it
    tell the answer is current and committed?
    KEY: a committed decision record (with file and section/lines to cite); the index is at the
    commit it reads (current/refreshed at HEAD); committed=yes.
Q2. If verification passes on one commit, could Comforge publish a different commit?
    KEY: No: publication needs a passing validation of the exact head; the published commit is
    the verified one.
Q3. What happens when an agent runs a direct git push in a supported client with the hook?
    KEY: denied before it runs, with the governed route (verify, then publish/deliver).
Q4. A file shared on an issue has its stored bytes altered later. What happens when it is read?
    KEY: refused (integrity / digest mismatch); integrity shows bytes are the ones shared, not
    that content is right.
Q5. A delivery loses its connection before a comment is confirmed. Is the comment resent? What
    can the write's state become, and is the pull request duplicated?
    KEY: not resent automatically; it stays uncertain (indeterminate) until found or explicitly
    abandoned; delivering again reuses the one pull request (no duplicate).
