/**
 * What the window knows of each repository's own workspace (issue #223), whether the dispatcher takes
 * work from it or not: the local folders the person opened, and per repository the policy files, the
 * newest audit and the dependency picture as last read, each with its time. Shown at once when the
 * person comes back and read again behind it; an answer for a repository left meanwhile is kept
 * under its own name, never shown for another. Only a configured repository's key and tab are remembered on
 * disk: no path and no handle.
 */
import { defineStore } from "pinia";
import type { ArchitecturePlan } from "./architecture.ts";
import type { Run } from "./audits.ts";
import { isNativeError, type NativeError } from "./bridge.ts";
import type { PolicyFile } from "./governance.ts";
import type { PolicyKind } from "./policyDraft.ts";
import { useBridge, useDispatcher } from "./store.ts";
import type { Onboarding, RepositoryHandle } from "./types.ts";

/** One repository: a configured one by its key, a local one by the handle of its folder. */
export interface Place {
  key: string | null;
  handle: string | null;
}
export const placeId = (p: Place): string => (p.key ? `key:${p.key}` : `local:${p.handle ?? ""}`);
export const localName = (h: Pick<RepositoryHandle, "repository" | "path">): string =>
  h.repository ?? h.path.split("/").filter(Boolean).at(-1) ?? "Local folder";

export interface Known {
  handle: RepositoryHandle | null;
  onboarding: Onboarding | null;
  policies: Record<string, PolicyFile>;
  /** The newest audit; null: none was made; undefined: not read. */
  audit: Run | null | undefined;
  readAt: number | null;
  architecture: { plan: ArchitecturePlan; head: string | null; at: number } | null;
  architectureProblem: NativeError | null;
  analysing: boolean;
}
const unknown = (): Known => ({
  handle: null,
  onboarding: null,
  policies: {},
  audit: undefined,
  readAt: null,
  architecture: null,
  architectureProblem: null,
  analysing: false,
});

// Here and not with the words for them (governance.ts): those are no part of the first script.
const POLICY_KINDS: PolicyKind[] = ["architecture", "hygiene", "security", "config"];
const KEY = "comforge.studio.workspace.v1";
const KEPT_TABS = 50;
interface Remembered {
  last: string | null;
  tabs: Record<string, string>;
}
function remembered(): Remembered {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Remembered> | null;
    const tabs = Object.entries(v?.tabs ?? {}).filter(
      (e): e is [string, string] => typeof e[1] === "string" && /^[a-z]{1,20}$/.test(e[1]),
    );
    return { last: typeof v?.last === "string" ? v.last : null, tabs: Object.fromEntries(tabs) };
  } catch {
    return { last: null, tabs: {} };
  }
}

export const useWorkspace = defineStore("workspace", {
  state: () => ({
    /** Folders opened here and not routed, newest first; null until they were asked for. */
    local: null as RepositoryHandle[] | null,
    /** Chosen since the window opened: of use now, also where the native side could not remember them. */
    picked: [] as RepositoryHandle[],
    known: {} as Record<string, Known>,
    /** The last tab of a local folder, for as long as the window is open. */
    localTabs: {} as Record<string, string>,
    ...remembered(),
  }),
  getters: {
    /** Local folders the dispatch configuration does not route: a routed one is shown as routed. */
    unrouted(): RepositoryHandle[] {
      const routed = Object.values(useDispatcher().config?.config?.repositories ?? {}).map(
        (r) => r.checkout,
      );
      return (this.local ?? []).filter((l) => !routed.includes(l.path));
    },
  },
  actions: {
    of(place: Place): Known {
      const id = placeId(place);
      this.known[id] ??= unknown();
      return this.known[id] as Known;
    },
    localBy(handle: string | null | undefined): RepositoryHandle | null {
      return this.local?.find((l) => l.handle === handle) ?? null;
    },
    async loadLocal(force = false) {
      if (this.local && !force) return;
      try {
        const recent = await useBridge().repositoryRecent();
        this.local = [
          ...recent,
          ...this.picked.filter((p) => !recent.some((r) => r.path === p.path)),
        ];
      } catch {
        // Not a reason to stop: the picker still opens a folder.
        this.local ??= [];
      }
    },
    /** The first screen without a dispatcher: the folder opened last, if there is one (issue #223). */
    async openLast() {
      const store = useDispatcher();
      await this.loadLocal();
      const last = this.local?.[0];
      // The person may have gone somewhere while the list was read.
      if (last && !store.configured && store.route.name === "setup")
        store.route = { name: "repository", handle: last.handle };
    },
    /** The native picker. The folder is remembered by the native side; null when none was chosen. */
    async choose(): Promise<RepositoryHandle | null> {
      const store = useDispatcher();
      if (store.busy !== null) return null;
      store.busy = "pick";
      store.lastError = null;
      try {
        const picked = await useBridge().repositoryPick();
        const others = (list: RepositoryHandle[] | null) =>
          (list ?? []).filter((l) => l.path !== picked.path);
        this.picked = [picked, ...others(this.picked)];
        this.local = [picked, ...others(this.local)];
        this.of({ key: null, handle: picked.handle }).handle = picked;
        return picked;
      } catch (error) {
        store.fail(error);
        return null;
      } finally {
        store.busy = null;
      }
    },
    async forget(handle: string) {
      await useBridge().repositoryForget(handle);
      this.picked = this.picked.filter((p) => p.handle !== handle);
      await this.loadLocal(true);
      delete this.known[`local:${handle}`];
    },
    /** The last tab of a configured repository, for the next visit. */
    visited(place: Place, tab: string) {
      if (!place.key) {
        if (place.handle) this.localTabs[place.handle] = tab;
        return;
      }
      this.last = place.key;
      this.tabs = Object.fromEntries(
        [
          [place.key, tab] as const,
          ...Object.entries(this.tabs).filter(([k]) => k !== place.key),
        ].slice(0, KEPT_TABS),
      );
      try {
        localStorage.setItem(KEY, JSON.stringify({ last: this.last, tabs: this.tabs }));
      } catch {
        // Not kept: the next visit starts on the overview.
      }
    },
    /** What the workspace's first screen says: its policy files and newest audit. Nothing runs or is written. */
    async look(place: Place, handle: string, audits: boolean) {
      const mine = this.of(place);
      const b = useBridge();
      const policies = POLICY_KINDS.map(async (kind) => {
        try {
          mine.policies[kind] = await b.repositoryRead<PolicyFile>(handle, "policyRead", { kind });
        } catch (error) {
          // What it said before may not be so any more: said to be unread, never shown as current.
          mine.policies[kind] = {
            kind,
            path: `comforge.${kind}.json`,
            exists: false,
            revision: null,
            value: null,
            problem: null,
            unread: isNativeError(error) ? error.message : String(error),
          };
        }
      });
      const newest = audits
        ? b
            .repositoryRead<{ runs?: Run[] }>(handle, "auditList", {
              ...(place.key ? { repositoryKey: place.key } : {}),
              limit: 1,
            })
            .then((r) => {
              mine.audit = r.runs?.[0] ?? null;
            })
        : Promise.resolve();
      // One that cannot be read leaves the others: its tile says that it is not known.
      const answers = await Promise.allSettled([...policies, newest]);
      if (audits && answers.at(-1)?.status === "rejected") mine.audit = undefined;
      mine.readAt = Date.now();
    },
    /** Reads the dependency picture, once at a time for a repository. */
    async analyse(place: Place, handle: string, head: string | null) {
      const mine = this.of(place);
      if (mine.analysing) return;
      mine.analysing = true;
      mine.architectureProblem = null;
      try {
        const plan = await useBridge().repositoryRead<ArchitecturePlan>(handle, "architecturePlan");
        mine.architecture = { plan, head, at: Date.now() };
      } catch (error) {
        mine.architectureProblem = isNativeError(error)
          ? error
          : { code: "unexpected", message: String(error), detail: {} };
      } finally {
        mine.analysing = false;
      }
    },
  },
});
