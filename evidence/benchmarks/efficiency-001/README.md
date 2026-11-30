# efficiency-001 evidence

Offline component measurements for [efficiency-001](../../../docs/benchmarks/efficiency-001.md).
No model, tokenizer, network or credential was used.

| File | What it is |
|---|---|
| `baseline.json` | `measure.ts` run on the frozen baseline tree (commit `1fd12329183bf561424f06d2378ce5cfe30f3276`) |
| `candidate.json` | The same script run on the candidate tree; its source digests name the exact code |
| `comparison.json` | `compare.ts` over the two files |
| `scale-baseline.json`, `scale-candidate.json` | `scale.ts` on each tree: a generated corpus of 1,228 documents and 26,081 sections through the real lexical index, and 30 initiatives |
| `scale-comparison.json` | `compare.ts --scale` over those two, with search and read parity |
| `cli-baseline.json`, `cli-candidate.json` | `cli.ts` on each tree: session start, an interrupted initiative to a planned delivery, repeated reads, lists, refusals and process time through the CLI |
| `cli-comparison.json` | `compare.ts --cli` over those two |

Reproduce, from a checkout of the candidate with the baseline commit in a second worktree:

```sh
bun benchmarks/experiments/efficiency-001/measure.ts --root <baseline-worktree> --label baseline --out baseline.json
bun benchmarks/experiments/efficiency-001/measure.ts --root . --label candidate --out candidate.json
bun benchmarks/experiments/efficiency-001/compare.ts --baseline baseline.json --candidate candidate.json
bun benchmarks/experiments/efficiency-001/scale.ts --root <tree> --label <name> --out scale-<name>.json
bun benchmarks/experiments/efficiency-001/compare.ts --scale --baseline scale-baseline.json --candidate scale-candidate.json
```

Latency and memory figures are from one machine and are indicative only. The corpus is generated
by `scale.ts` from a fixed vocabulary; it contains no private text.

Sizes are exact characters and bytes. `approxTokens` is `ceil(chars / 4)`: an estimate, not a
tokenizer count and not provider telemetry. These are single components on scripted workloads,
not an agent session, and no end-to-end saving follows from them.
