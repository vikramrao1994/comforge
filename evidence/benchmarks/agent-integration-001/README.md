# agent-integration-001 evidence

Offline component measurements for [agent-integration-001](../../../docs/benchmarks/agent-integration-001.md). No model, tokenizer, network or credential was used.

| File | What it is |
|---|---|
| `baseline.json` | `benchmarks/agent-integration/measure.ts` on Comforge `main` at `6bd35cf` |
| `revision-0.json` | The same script on the first version of this change (`01ed9a5`) |
| `candidate.json` | The same script on this revision |
| `client-observation.json` | What Claude Code 2.1.276 reads and starts for the generated configuration, observed without a model call |

Reproduce: `bun benchmarks/agent-integration/measure.ts --root <tree> --label <name> --out <file>`. Characters are exact; `approxTokens` is `ceil(chars / 4)`, an estimate.
