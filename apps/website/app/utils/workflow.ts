/**
 * The workflow's five stages: one list for FlagshipWorkflow and for the homepage's server-rendered
 * fallback, so the stages are written once.
 */
export type WorkflowNode = "a0" | "a1" | "a2" | "m0" | "m1" | "m2" | "m3" | "d0" | "d1" | "d2";
export interface WorkflowStage {
  title: string;
  /** The ready state's one line for this stage. */
  brief: string;
  summary: string;
  active: WorkflowNode[];
  command: string;
}
// Commands are the documented CLI (docs/reference/cli.md); identifiers are fixtures.
export const WORKFLOW_STAGES: WorkflowStage[] = [
  { title: "Specification", brief: "the plan and its inputs, each hashed", summary: "A planning agent publishes the specification and its design inputs, each with a SHA-256 manifest.", active: ["a0", "m2", "d1"], command: "comforge_publish_specification (MCP over HTTP)\ncomforge artifacts attach --issue 12 inputs/ --purpose input" },
  { title: "Discovery", brief: "what the repository already decided", summary: "The implementing agent starts an isolated checkout and retrieves what the repository already decided.", active: ["a1", "m0", "d0"], command: "npx comforge start ACME-101 --issue 12 --expect-digest <hex>\nnpx comforge knowledge search \"widget cache\"" },
  { title: "Governed operation", brief: "governed writes decided by code", summary: "Each write Comforge makes is decided by code from observed evidence, never by the agent's own report; hooks deny direct pushes in supported clients.", active: ["a1", "m1", "d1"], command: "npx comforge verify ACME-101\nnpx comforge publish ACME-101 --title \"…\" --execute" },
  { title: "Evidence exchange", brief: "results bound to their exact commit", summary: "Screenshots and reports are attached to the pull request, bound to the exact commit they show.", active: ["a2", "m2", "d2"], command: "npx comforge artifacts attach --pr 43 shots/ --purpose evidence --commit HEAD --execute" },
  { title: "Verification", brief: "integrity checked byte for byte", summary: "The reviewing agent verifies every file byte for byte; the ledger settles an interrupted write instead of repeating it.", active: ["a2", "m3", "d2"], command: "npx comforge artifacts verify --pr 43 art_…\nnpx comforge review get 43 latest" },
];
