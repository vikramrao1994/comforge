import { describe, expect, test } from "bun:test";
import { runUsage, scanTrace, sessionTelemetry } from "../../benchmarks/experiments/e2e-001/telemetry.ts";

const init = { type: "system", subtype: "init", tools: ["Bash", "Read"], mcp_servers: [] };
const usage = (i: number, o: number, cw: number, cr: number) => ({
  input_tokens: i,
  output_tokens: o,
  cache_creation_input_tokens: cw,
  cache_read_input_tokens: cr,
});
const assistant = (id: string, u: ReturnType<typeof usage> | null, content: unknown[] = []) => ({
  type: "assistant",
  message: { id, ...(u ? { usage: u } : {}), content },
});
const toolUse = (id: string, name: string, input: Record<string, unknown>) => ({
  type: "tool_use",
  id,
  name,
  input,
});
const toolResult = (id: string, content: string, isError = false) => ({
  type: "user",
  message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] },
});
const result = (u: ReturnType<typeof usage>, turns: number) => ({
  type: "result",
  subtype: "success",
  is_error: false,
  num_turns: turns,
  usage: u,
});
// Built at runtime so the repository's disclosure scan sees no literal home path or token.
const HOME = ["", "Users", "someone"].join("/");
const TOKEN_LIKE = `ghp_${"a1".repeat(18)}`;
const jsonl = (...lines: unknown[]) => `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`;

describe("e2e-001 session telemetry", () => {
  test("a message streamed as several lines is counted once, at its largest values", () => {
    const t = sessionTelemetry(
      jsonl(
        init,
        assistant("m1", usage(3, 1, 100, 1000), [{ type: "text", text: "thinking aloud" }]),
        assistant("m1", usage(3, 40, 100, 1000), [toolUse("c1", "Bash", { command: "git status" })]),
        toolResult("c1", "clean"),
        assistant("m2", usage(2, 25, 50, 1100)),
        result(usage(5, 65, 150, 2100), 2),
      ),
    );
    expect(t.observed).toMatchObject({
      inputTokens: 5,
      outputTokens: 65,
      cacheCreationTokens: 150,
      cacheReadTokens: 2100,
      messages: 2,
      contextCumulative: 1103 + 1152,
      peakContext: 1152,
      complete: true,
      incomplete: [],
    });
    expect(t.reconciliation?.delta).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationTokens: 0,
      cacheReadTokens: 0,
    });
    expect(t.reconciliation?.result.numTurns).toBe(2);
  });

  test("an interrupted session (no result line, last line cut) is a labelled lower bound", () => {
    const text = `${jsonl(
      init,
      assistant("m1", usage(3, 10, 2000, 0), [toolUse("c1", "Read", { file_path: "a.py" })]),
      toolResult("c1", "x".repeat(50)),
      assistant("m2", usage(1, 5, 100, 2000)),
    )}{"type":"assistant","message":{"id":"m3","usa`;
    const t = sessionTelemetry(text);
    expect(t.observed.complete).toBe(false);
    expect(t.observed.incomplete.sort()).toEqual(["no-result-line", "truncated-line"]);
    expect(t.observed.cacheReadTokens).toBe(2000);
    expect(t.observed.contextCumulative).toBe(2003 + 2101);
    expect(t.reconciliation).toBeNull();
    const run = runUsage([t]);
    expect(run.basis).toBe("lower-bound");
    expect(run.complete).toBe(false);
    expect(run.tokens).toBe(3 + 10 + 2000 + 1 + 5 + 100 + 2000);
  });

  test("a run with one interrupted and one complete session takes the result line where it exists", () => {
    const first = sessionTelemetry(jsonl(init, assistant("a", usage(1, 1, 10, 10))));
    const second = sessionTelemetry(jsonl(init, assistant("b", usage(1, 2, 3, 4)), result(usage(7, 8, 9, 10), 3)));
    const run = runUsage([first, second]);
    expect(run).toMatchObject({
      inputTokens: 8,
      outputTokens: 9,
      cacheCreationTokens: 19,
      cacheReadTokens: 20,
      complete: false,
      basis: "lower-bound",
      sessionsComplete: 1,
      sessions: 2,
    });
    expect(runUsage([second]).basis).toBe("result-lines");
  });

  test("a result showing more than the stream is reported as a positive delta, never adjusted", () => {
    const t = sessionTelemetry(jsonl(assistant("m1", usage(1, 1, 1, 1)), result(usage(11, 21, 31, 41), 1)));
    expect(t.reconciliation?.delta).toEqual({
      inputTokens: 10,
      outputTokens: 20,
      cacheCreationTokens: 30,
      cacheReadTokens: 40,
    });
    expect(t.observed.inputTokens).toBe(1);
  });

  test("retries, compactions, messages without usage and refusal codes are traced", () => {
    const refusal = JSON.stringify({
      schema: "comforge-mcp-error/v1",
      code: "dirty-checkout",
      message: "commit or remove local changes first",
    });
    const t = sessionTelemetry(
      jsonl(
        init,
        { type: "system", subtype: "api_retry", error: { type: "overloaded_error" } },
        assistant("m1", null, [
          toolUse("c1", "mcp__comforge__comforge_verify", {
            repository: "widgets",
            initiative: "BENCH-T4",
            result: { outcome: "completed" },
          }),
        ]),
        toolResult("c1", refusal, true),
        { type: "system", subtype: "compact_boundary" },
        assistant("m2", usage(1, 1, 1, 1)),
      ),
      [5, 10, 20, 30, 40, 50],
    );
    expect(t.retries).toBe(1);
    expect(t.compactions).toBe(1);
    expect(t.observed.incomplete).toContain("message-without-usage");
    const r = t.trace.find((e) => e.kind === "tool-result");
    expect(r).toMatchObject({
      t: 30,
      name: "mcp__comforge__comforge_verify",
      isError: true,
      code: "dirty-checkout",
    });
    const turn = t.trace.find((e) => e.kind === "turn" && e.toolCalls.length > 0);
    // MCP arguments are previewed by name; nested objects only by their keys.
    expect(turn && turn.kind === "turn" ? turn.toolCalls[0]?.input : "").toBe('{"repository":"widgets","initiative":"BENCH-T4","result":"{outcome}"}');
    expect(t.trace.map((e) => e.kind)).toEqual(["init", "retry", "turn", "tool-result", "compaction", "turn"]);
  });

  test("model prose is never kept, and redaction applies to tool inputs", () => {
    const t = sessionTelemetry(
      jsonl(
        assistant("m1", usage(1, 1, 1, 1), [
          { type: "text", text: "a private chain of reasoning" },
          toolUse("c1", "Bash", { command: `cat ${HOME}/world/widgets/a.py` }),
        ]),
      ),
      [],
      { roots: { [`${HOME}/world`]: "<run>" } },
    );
    const text = JSON.stringify(t.trace);
    expect(text).not.toContain("private chain");
    expect(text).toContain("<run>/widgets/a.py");
    expect(() => scanTrace(t.trace)).not.toThrow();
  });

  test("the publication scan refuses a trace holding a credential or a home path", () => {
    const leaked = sessionTelemetry(jsonl(assistant("m1", usage(1, 1, 1, 1), [toolUse("c1", "Bash", { command: `echo ${TOKEN_LIKE}` })])));
    expect(() => scanTrace(leaked.trace)).toThrow();
    const home = sessionTelemetry(jsonl(assistant("m1", usage(1, 1, 1, 1), [toolUse("c1", "Read", { file_path: `${HOME}/a` })])));
    expect(() => scanTrace(home.trace)).toThrow();
    expect(() => scanTrace(home.trace, [HOME])).toThrow();
  });
});
