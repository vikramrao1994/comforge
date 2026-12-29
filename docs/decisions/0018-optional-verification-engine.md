# 0018 — An optional engine checks models, and is never an authority

Status: accepted.

`@comforge/verification` asks a separate program whether bounded models of Comforge's rules can be broken (issue #232). It is
experimental, off by default and advisory. Validation, the lifecycle and the dispatcher do not know that it exists.

**A package of its own, not a part of validation.** Validation judges repositories and must run everywhere without it. The
new package depends on `core` for canonical JSON and on `zod`; it reads validation's graph and report as data.

**A separate program behind an adapter.** The engine is written in Blood 0.0.25, whose library has a model checker that walks a
finite space breadth first, compares whole states and says `Proved` only at the end of it. That was read in its source and
checked against spaces whose size is known. Blood is an early pre-alpha: another engine can take its place behind the same
JSON, and nothing else changes. It is not embedded, and no binary is distributed.

**The owner names the program.** Its path and SHA-256 stand in the owner's own file, outside every repository. No policy,
candidate, MCP client, flag or environment variable can name one: the home folder is read from the account, not from `HOME`. The configuration can only switch it on and set limits.
The command line names what is checked, so a changed configuration cannot take a check out of an owner's gate.

**Only a complete walk is a proof.** A limit, a missing fact, a policy that cannot be judged exactly, an engine that is missing,
changed, broken or answers another question are other outcomes with a reason, and none exits 0. So is a walk that never met
what the property is about. A proof is said of the model, with its bounds, and names the rules that were not asked.

**Not decided here.** There is no `required` mode in the configuration: an owner who wants a gate puts the command among
`validation.commands`. Running it is not offered over MCP; a report among the artifacts can be read there, as a claim of a file. A signal to the
command ends the engine; a command that is killed outright cannot, and the engine then ends by itself when its walk does.

**Contained where the system can, and said where it cannot.** The compiler's promise is not a boundary. The host takes the
network, the files and other programs away with the macOS sandbox or bubblewrap, tried before it is relied on, and every report
says which it was. There is no mode that calls itself enforced, so a system without a way still gives advisory answers, marked
`none`. No privilege, download or service is added for it.

## Consequences

- What the models say is as good as the reading of the code behind them. Conformance tests tie each guard to the real
  function (`tests/verification/conformance.test.ts`).
- Someone who wants it builds the engine themselves. Most people will not, and lose nothing.
- An update of Blood is a new pin, a new digest for every owner and a new look at its checker.
