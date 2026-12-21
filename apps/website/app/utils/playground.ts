/**
 * The workflow playground's state machine (#203): which scenario, which step, and the shareable
 * link that names them. Pure and deterministic over the generated scenarios
 * (`.generated/data/scenarios.json`, lib/scenarios.ts), unit-tested. A link carries only a
 * scenario's public id and a step's position: no text a person typed, no path, no secret. Anything
 * it does not recognise falls back to the first step of the first scenario.
 */
import type { ResolvedScenario } from "../../lib/scenarios";

export interface PlaygroundState {
  scenario: string;
  /** 0-based position of the current step. */
  step: number;
}

export const initialState = (scenarios: readonly ResolvedScenario[]): PlaygroundState => ({
  scenario: scenarios[0]?.id ?? "",
  step: 0,
});

const find = (scenarios: readonly ResolvedScenario[], id: string) => scenarios.find((s) => s.id === id);

/** The state a link names: `scenario` a known id, `step` 1-based within it; anything else falls back. */
export function fromQuery(scenarios: readonly ResolvedScenario[], query: Record<string, unknown>): PlaygroundState {
  const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
  const id = first(query.scenario);
  const scenario = typeof id === "string" ? find(scenarios, id) : undefined;
  if (!scenario) return initialState(scenarios);
  const raw = first(query.step);
  const n = typeof raw === "string" && /^\d{1,3}$/.test(raw) ? Number(raw) : 1;
  return { scenario: scenario.id, step: Math.min(Math.max(n, 1), scenario.steps.length) - 1 };
}

/** The query a state is shared as. */
export const stateQuery = (state: PlaygroundState) => ({ scenario: state.scenario, step: String(state.step + 1) });

/** The shareable link: always the canonical /workflows page, whichever page the playground is on. */
export const shareLink = (origin: string, state: PlaygroundState) =>
  `${origin}/workflows?${new URLSearchParams(stateQuery(state)).toString()}#playground`;

const length = (scenarios: readonly ResolvedScenario[], s: PlaygroundState) => find(scenarios, s.scenario)?.steps.length ?? 0;

export const isLast = (scenarios: readonly ResolvedScenario[], s: PlaygroundState) => s.step >= length(scenarios, s) - 1;

/** One step on; the last step stays where it is (playback stops there, it never wraps). */
export const next = (scenarios: readonly ResolvedScenario[], s: PlaygroundState): PlaygroundState =>
  isLast(scenarios, s) ? s : { ...s, step: s.step + 1 };

export const back = (s: PlaygroundState): PlaygroundState => (s.step <= 0 ? s : { ...s, step: s.step - 1 });

export const goTo = (scenarios: readonly ResolvedScenario[], s: PlaygroundState, step: number): PlaygroundState => ({
  ...s,
  step: Math.min(Math.max(step, 0), Math.max(length(scenarios, s) - 1, 0)),
});

/** Choosing a scenario starts it at its first step; an unknown id changes nothing. */
export const choose = (scenarios: readonly ResolvedScenario[], s: PlaygroundState, id: string): PlaygroundState =>
  find(scenarios, id) ? { scenario: id, step: 0 } : s;

export const reset = (s: PlaygroundState): PlaygroundState => ({ ...s, step: 0 });
