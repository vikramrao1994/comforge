# efficiency-001 evidence

Offline component measurements for [efficiency-001](../../../docs/benchmarks/efficiency-001.md).
No model, tokenizer, network or credential was used.

| File | What it is |
|---|---|
| `baseline.json` | `measure.ts` run on the frozen baseline tree (commit `1fd12329183bf561424f06d2378ce5cfe30f3276`) |
| `candidate.json` | The same script run on the candidate tree; its source digests name the exact code |
| `comparison.json` | `compare.ts` over the two files |

Reproduce, from a checkout of the candidate with the baseline commit in a second worktree:

```sh
bun benchmarks/experiments/efficiency-001/measure.ts --root <baseline-worktree> --label baseline --out baseline.json
bun benchmarks/experiments/efficiency-001/measure.ts --root . --label candidate --out candidate.json
bun benchmarks/experiments/efficiency-001/compare.ts --baseline baseline.json --candidate candidate.json
```

Sizes are exact characters and bytes. `approxTokens` is `ceil(chars / 4)`: an estimate, not a
tokenizer count and not provider telemetry. These are single components on scripted workloads,
not an agent session, and no end-to-end saving follows from them.
