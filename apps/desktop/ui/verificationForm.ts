/** What Studio keeps of a verification report, whichever models it is about. */
import type { Label } from "./model.ts";
import { no, text } from "./reportText.ts";

export const OUTCOMES = [
  "counterexample",
  "inconclusive",
  "unsupported",
  "error",
  "proved",
] as const;
export type VerificationOutcome = (typeof OUTCOMES)[number];
export interface WitnessStep {
  action: string;
  state: Record<string, unknown>;
}
export interface Answer {
  id: string;
  scope: string;
  /** What a proof of it would say. */
  says: string;
  model: string;
  outcome: VerificationOutcome;
  reason: string | null;
  detail: string;
  complete: boolean;
  states: number;
  transitions: number;
  relevant: number;
  bounds: Record<string, number>;
  engine: string;
  /** What the system denied the engine while it ran, in words; empty when the report does not say. */
  contained: string;
  property: string | null;
  witness: WitnessStep[];
  /** Imports and circles of the dependency graph, in words. */
  found: string[];
  gaps: string[];
  notCovered: string[];
  /** Incomplete facts that the policy let pass: a proof is in spite of them. */
  tolerated: string[];
  /** Of a model that the repository brings itself; absent for the models of Comforge. */
  own?: OwnModel;
}
export interface OwnModel {
  namespace: string;
  assumptions: string[];
  /** Each guard, what its loss should do, and what it did. Empty when the model itself was not proved. */
  guards: { name: string; expected: string; found: string; ok: boolean }[];
}
export interface VerificationRun {
  head: string;
  outcome: string;
  state: string;
  detail: string;
  answers: Answer[];
  /** Models that the repository describes and that this run was not asked about. */
  notAsked?: string[];
  /** What `doctor` found, when the file is its result: it asks nothing and proves nothing. */
  setup: { label: Label; next: string; contained: string } | null;
}

const CONTAINED: Record<string, string> = {
  "macos-sandbox":
    "By the macOS sandbox: no network, no files but the system's libraries, no other program",
  bubblewrap: "By bubblewrap: no network, no files but the system's libraries, no other program",
  none: "Not contained: this system offered no way. Only the engine's compiler promises that it uses no network and no files",
};
export const containedBy = (v: unknown): string =>
  v === undefined || v === null
    ? ""
    : (CONTAINED[text(v, "containment", 40)] ?? no("The file names an unknown containment"));

export const MAX_STEPS = 500;
