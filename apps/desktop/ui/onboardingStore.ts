/**
 * The setup of each repository the window has open (issue #241): what the engine read, what the person
 * chose, and the plan being looked at. Kept per repository for as long as the window is open, so going
 * elsewhere loses no choice. Every answer is fenced: one that belongs to an earlier question, or to a
 * repository left meanwhile, changes nothing that is on the screen now. Nothing is asked by a timer.
 */
import { defineStore } from "pinia";
import { isNativeError, type NativeError } from "./bridge.ts";
import {
  type Choices,
  firstOpen,
  type Inspection,
  type OnboardingPlan,
  planParams,
  refusal,
  type StageId,
  shownStages,
} from "./onboarding.ts";
import { useBridge } from "./store.ts";
import { type Place, placeId } from "./workspaceStore.ts";

export interface Setup {
  inspection: Inspection | null;
  readAt: number | null;
  reading: boolean;
  problem: string | null;
  stage: StageId;
  /** The person went to a stage themselves: a later reading does not move them. */
  moved: boolean;
  /** null until the engine's recommendation is there to start from. */
  choices: Choices | null;
  plan: { content: OnboardingPlan; planId: string; digest: string; for: string } | null;
  planning: boolean;
  applying: boolean;
  refused: { text: string; again: boolean } | null;
  /** The files the last apply wrote, for as long as nothing else was chosen. */
  written: string[] | null;
  /** The newest question of each kind; an answer to an older one is dropped. */
  asked: { read: number; plan: number };
}
const empty = (): Setup => ({
  inspection: null,
  readAt: null,
  reading: false,
  problem: null,
  stage: "discover",
  moved: false,
  choices: null,
  plan: null,
  planning: false,
  applying: false,
  refused: null,
  written: null,
  asked: { read: 0, plan: 0 },
});
const problemOf = (error: unknown): NativeError =>
  isNativeError(error) ? error : { code: "unexpected", message: String(error), detail: {} };

export const useOnboarding = defineStore("onboarding", {
  state: () => ({ setups: {} as Record<string, Setup> }),
  actions: {
    of(place: Place): Setup {
      const id = placeId(place);
      this.setups[id] ??= empty();
      return this.setups[id] as Setup;
    },
    async inspect(place: Place, handle: string) {
      const s = this.of(place);
      const mine = ++s.asked.read;
      s.reading = true;
      s.problem = null;
      try {
        const read = await useBridge().repositoryRead<Inspection>(handle, "onboardingInspect", {});
        if (mine !== s.asked.read) return;
        const head = s.inspection?.repository.head;
        // A plan of another commit is not shown as if it still held.
        if (s.plan && head !== read.repository.head) {
          this.drop(place);
          s.refused = refusal({ code: "stale", message: "", detail: { reason: "HEAD_MOVED" } });
        }
        // What was written is a draft only until it is on the base branch.
        if (read.stages.find((x) => x.id === "verify")?.state === "done") s.written = null;
        s.inspection = read;
        s.readAt = Date.now();
        s.choices ??= {
          profile: read.recommendation.profile,
          capabilities: [],
          agents: [...read.detectedAgents],
          baseBranch: "",
        };
        // A first visit starts with what is here; a setup that has begun continues where it is open.
        if (!s.moved)
          s.stage =
            read.state === "uninitialized" && !s.written
              ? "discover"
              : firstOpen(
                  shownStages(read, s.choices, { adds: null, written: s.written !== null }),
                );
      } catch (error) {
        if (mine === s.asked.read) s.problem = problemOf(error).message;
      } finally {
        if (mine === s.asked.read) s.reading = false;
      }
    },
    go(place: Place, stage: StageId) {
      const s = this.of(place);
      s.stage = stage;
      s.moved = true;
    },
    /** A choice makes the plan another one: the old one goes, also one that is still on its way. */
    choose(place: Place, change: Partial<Choices>) {
      const s = this.of(place);
      if (!s.choices || s.applying) return;
      Object.assign(s.choices, change);
      this.drop(place);
    },
    drop(place: Place) {
      const s = this.of(place);
      s.asked.plan++;
      s.plan = null;
      s.planning = false;
      s.refused = null;
      s.written = null;
    },
    async preview(place: Place, handle: string) {
      const s = this.of(place);
      if (!s.choices || s.applying) return;
      this.drop(place);
      const mine = s.asked.plan;
      const params = planParams(s.choices);
      s.planning = true;
      try {
        const r = await useBridge().repositoryPreview(handle, "onboarding", params);
        if (mine !== s.asked.plan) return;
        s.plan = {
          content: r.preview as unknown as OnboardingPlan,
          planId: String((r.plan as { planId?: unknown }).planId),
          digest: String((r.plan as { digest?: unknown }).digest),
          for: JSON.stringify(params),
        };
      } catch (error) {
        if (mine === s.asked.plan) s.refused = refusal(problemOf(error));
      } finally {
        if (mine === s.asked.plan) s.planning = false;
      }
    },
    /** Writes exactly the plan on the screen; the native side asks first and compares it again. */
    async apply(place: Place, handle: string) {
      const s = this.of(place);
      const { plan } = s;
      if (!plan || s.applying || !s.choices) return;
      if (plan.for !== JSON.stringify(planParams(s.choices))) return this.drop(place);
      s.applying = true;
      s.refused = null;
      try {
        const done = await useBridge().repositoryApply(plan.planId, plan.digest);
        s.plan = null;
        s.written = ((done.files as string[] | undefined) ?? []).slice();
        // On to the next stage, unless the person went to another one while it was written.
        if (s.stage === "configure") s.moved = false;
        await this.inspect(place, handle);
      } catch (error) {
        const e = problemOf(error);
        // Not confirmed is not a failure: the native side used the plan up, so it is made again.
        s.plan = null;
        s.refused =
          e.code === "cancelled"
            ? { text: "Nothing was written. The plan can be previewed again.", again: true }
            : refusal(e);
      } finally {
        s.applying = false;
      }
    },
  },
});
