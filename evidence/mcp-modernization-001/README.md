# mcp-modernization-001 evidence

Raw results for [the report](../../docs/reports/mcp-modernization-001.md).

- `benchmarks.json`: before/after latency, discovery size, startup, retention and package size,
  with Tasks and Apps off (the baseline), measured again at the final head of revision 2.
- `extension-benchmarks.json` (revision 2): the same server with Tasks and Apps on and off:
  discovery, the View resource and its render, a real test workload with and without a task,
  memory and queue bounds.
- `client-trials.json`: the protocol messages real clients sent, per client, transport and build
  (revision 1).
- `extension-trials.json` (revision 2): per client and transport, the negotiated protocol and, for
  Tasks and Apps separately, what the server offered and what the client declared.
- `view-browser-checks.json`: the review dashboard rendered in Chromium by the official AppBridge
  host (`bun run test:mcp-view`), per theme and width, with the checks it passed.
- `reviews/`: the blind reviews of revision 2, verbatim.

Screenshots are attached to the pull request as commit-bound artifacts, not committed.
