/**
 * Cost: none — deterministic text generation
 *
 * The fixture repositories' committed documentation: decision records (some superseded) and a
 * feature specification with numbered requirements. Every task's repository carries the same
 * corpus, so an arm with a knowledge index never sees a smaller or task-shaped document set.
 *
 * Retrieval difficulty is fixed by construction, not tuned: each investigable topic has a
 * superseded record and the current one, and a distractor that shares the question's words.
 * The question is phrased with a fixed paraphrase of the topic, never the record's title.
 */
import { randInt, rng, shuffled } from "./prng.ts";

export interface DecisionTopic {
  id: string;
  /** How the task asks about it: a paraphrase that never repeats the record titles. */
  question: string;
  superseded: { number: string; title: string; decision: string };
  current: { number: string; title: string; decision: string };
}

/**
 * Topics with history. Wording of `question` deliberately avoids the titles' key terms, so a
 * literal-term search alone does not settle it; the body text of both records still contains
 * the concept in plain words, so a careful reader always can.
 */
const TOPICS: Omit<DecisionTopic, "superseded" | "current">[] = [
  {
    id: "pack-size",
    question: "whether an order line's quantity is adjusted to the multiple a supplier ships in",
  },
  {
    id: "negative-stock",
    question: "what the code must do when a stock record says fewer than zero units are on hand",
  },
  {
    id: "unassigned-supplier",
    question: "which bucket receives the units of an item that has no known vendor",
  },
];

const HISTORY: Record<string, [DecisionTopic["superseded"], DecisionTopic["current"]]> = {
  "pack-size": [
    {
      number: "",
      title: "Round order lines up to the pack size",
      decision:
        "Suppliers ship in packs. An order line is rounded up to the next whole pack, so the quantity ordered is always a multiple of the pack size.",
    },
    {
      number: "",
      title: "Order exactly the shortfall",
      decision:
        "Suppliers now split packs on request. An order line requests exactly the missing quantity (target minus quantity on hand) and is no longer rounded to a pack multiple.",
    },
  ],
  "negative-stock": [
    {
      number: "",
      title: "Clamp corrupt quantities to zero",
      decision: "A quantity below zero is treated as zero so that planning never stops.",
    },
    {
      number: "",
      title: "Refuse corrupt quantities",
      decision:
        "A quantity below zero is data corruption. Planning refuses the input with an error instead of guessing; clamping hid real defects.",
    },
  ],
  "unassigned-supplier": [
    {
      number: "",
      title: "Drop items without a supplier",
      decision: "Items with no supplier are left out of supplier totals.",
    },
    {
      number: "",
      title: "Group items without a supplier as unassigned",
      decision:
        "Items with no supplier are counted under the name `unassigned`, so totals always add up to the inventory total.",
    },
  ],
};

/** Records with no history; some share the topics' words on purpose (distractors). */
const STANDALONE = [
  {
    title: "Sort plan lines by SKU",
    decision: "Plan and report lines are sorted by SKU in ascending code-point order.",
  },
  {
    title: "Pack the release archive with a fixed date",
    decision:
      "The release archive is packed with a fixed modification date so identical sources give identical bytes. Unrelated to order packs.",
  },
  {
    title: "Vendor the CSV writer",
    decision:
      "The CSV writer is written in the repository instead of depending on a package; the header is `sku,order`.",
  },
  {
    title: "Keep feature modules small",
    decision: "Each feature module exports one function and has its own test file.",
  },
  {
    title: "Report low stock inclusively",
    decision: "An item is low when its quantity is at or below its reorder point.",
  },
  {
    title: "Count every unit in totals",
    decision:
      "Inventory totals count every unit on hand. Quantities are never capped or clamped for display; display code formats, it does not change the data.",
  },
];

const pad = (n: number) => String(n).padStart(4, "0");
const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export interface Corpus {
  files: Record<string, string>;
  topics: DecisionTopic[];
  /** Every decision record's path, for citation checks. */
  records: string[];
}

function record(number: string, title: string, status: string, decision: string): string {
  return `# ${number}. ${title}\n\nStatus: ${status}\n\n## Decision\n\n${decision}\n\n## Consequences\n\nTests and code follow this record. A later record may supersede it; the newest accepted record on a topic governs.\n`;
}

/** The decision records and specification; numbering and order depend on the seed only. */
export function buildCorpus(seed: string): Corpus {
  const next = rng(`${seed}:corpus`);
  // Superseded records come first, current ones later, standalone records interleaved.
  const old = shuffled(TOPICS, `${seed}:corpus:old`);
  const recent = shuffled(TOPICS, `${seed}:corpus:new`);
  const sequence: ({ kind: "old" | "new"; topic: string } | { kind: "standalone"; i: number })[] = [
    ...old.map((t) => ({ kind: "old" as const, topic: t.id })),
    ...shuffled(
      [
        ...STANDALONE.map((_, i) => ({ kind: "standalone" as const, i })),
        ...recent.map((t) => ({ kind: "new" as const, topic: t.id })),
      ],
      `${seed}:corpus:mix`,
    ),
  ];
  // Current records must follow their superseded one; the mix above keeps "old" first.
  let n = randInt(next, 1, 4);
  const numbered = sequence.map((s) => ({ ...s, number: pad(n++) }));
  const numberOf = (kind: "old" | "new", topic: string) =>
    (
      numbered.find((s) => s.kind === kind && "topic" in s && s.topic === topic) as {
        number: string;
      }
    ).number;
  const files: Record<string, string> = {};
  const records: string[] = [];
  const topics: DecisionTopic[] = [];
  for (const s of numbered) {
    let title: string;
    let body: string;
    if (s.kind === "standalone") {
      const r = STANDALONE[s.i] as (typeof STANDALONE)[number];
      title = r.title;
      body = record(s.number, title, "Accepted", r.decision);
    } else {
      const [was, now] = HISTORY[s.topic] as [
        DecisionTopic["superseded"],
        DecisionTopic["current"],
      ];
      const r = s.kind === "old" ? was : now;
      title = r.title;
      const status =
        s.kind === "old"
          ? `Superseded by ${numberOf("new", s.topic)}`
          : `Accepted (supersedes ${numberOf("old", s.topic)})`;
      body = record(s.number, title, status, r.decision);
    }
    const p = `docs/decisions/${s.number}-${slug(title)}.md`;
    files[p] = body;
    records.push(p);
  }
  for (const t of TOPICS) {
    const [was, now] = HISTORY[t.id] as [DecisionTopic["superseded"], DecisionTopic["current"]];
    topics.push({
      ...t,
      superseded: { ...was, number: numberOf("old", t.id) },
      current: { ...now, number: numberOf("new", t.id) },
    });
  }
  files["docs/decisions/README.md"] =
    "# Decision records\n\nOne file per decision, numbered in order. A record's status says whether a later record supersedes it.\n";
  return { files, topics, records: records.sort() };
}

/** The decision path for a record number. */
export const recordPath = (c: Corpus, number: string) =>
  c.records.find((p) => p.startsWith(`docs/decisions/${number}-`)) as string;

export interface Requirement {
  id: string;
  text: string;
}

/** The restock specification a pull request is reviewed against (T8). */
export function restockSpecification(language: "typescript" | "python"): {
  path: string;
  content: string;
  requirements: Requirement[];
} {
  const fn = language === "typescript" ? "restockPlan" : "restock_plan";
  const error = language === "typescript" ? "a `RangeError`" : "a `ValueError`";
  const requirements: Requirement[] = [
    { id: "R1", text: "Only items whose quantity is below the target produce a line." },
    { id: "R2", text: "A line orders the target minus the quantity on hand." },
    { id: "R3", text: "Lines are sorted by SKU in ascending order." },
    { id: "R4", text: `A quantity below zero is refused with ${error}; no plan is returned.` },
    { id: "R5", text: "The input list is never modified." },
  ];
  return {
    path: "docs/specs/restock.md",
    content: `# Specification: \`${fn}(items, target)\`\n\n${requirements.map((r) => `- **${r.id}.** ${r.text}`).join("\n")}\n`,
    requirements,
  };
}
