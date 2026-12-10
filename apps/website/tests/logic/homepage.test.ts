import { describe, expect, it } from "vitest";
import site from "../../.generated/data/site.json";
import validation from "../../.generated/data/validation-languages.json";
import {
  CLIENTS,
  DEEPER,
  firstCommand,
  measuredFigures,
  VALIDATION_FLOW,
} from "../../app/utils/homepage";
import {
  LANGUAGE_STATE_LABEL,
  languageRows,
  publishedLanguageList,
} from "../../app/utils/validation";

describe("homepage content (utils/homepage.ts)", () => {
  it("takes the hero's command from the quickstart's first line, without its comment", () => {
    expect(firstCommand("npm i a b   # or: bun add\nnpx comforge x")).toBe("npm i a b");
    expect(firstCommand(site.install.readOnly)).toBe(
      site.install.readOnly.split("\n")[0]?.replace(/\s+#.*$/, ""),
    );
    expect(firstCommand("")).toBe("");
  });
  it("keeps all four figures, each under its claim-register condition", () => {
    const figures = measuredFigures(
      site.values as Record<string, string>,
      site.conditions as Record<string, string>,
    );
    expect(figures.map((f) => f.label)).toEqual([
      "Tokens",
      "Elapsed time",
      "Cost",
      "Blind quality (1–5)",
    ]);
    for (const f of figures) {
      expect(f.value).not.toBe("");
      expect(f.note).not.toBe("");
      expect(f.value).not.toMatch(/^-/); // a typographic minus, never a hyphen
    }
    expect(figures[3]?.note).toMatch(/→ guided$/);
  });
  it("links every client and every way further in", () => {
    expect(CLIENTS.map((c) => c.name)).toEqual([
      "Claude Code",
      "Codex",
      "OpenCode",
      "ChatGPT",
      "Cursor",
      "Any MCP client",
    ]);
    for (const l of [...CLIENTS, ...DEEPER]) expect(l.to).toMatch(/^\//);
  });
  it("draws the validation schematic from source through normalized facts to the rules, with security apart", () => {
    expect(VALIDATION_FLOW.steps.map((s) => s.label)).toEqual([
      "Source",
      "Normalized facts",
      "Architecture and hygiene rules",
    ]);
    expect(VALIDATION_FLOW.note).toMatch(/Security does not read the graph/);
  });
});

describe("language states (utils/validation.ts)", () => {
  const langs = [
    { label: "TypeScript / JavaScript", status: "published", analysis: "a" },
    { label: "Rust (bounded)", status: "published", analysis: "b" },
    { label: "Go", status: "published", analysis: "c" },
    { label: "Python", status: "planned", analysis: "d" },
  ];
  it("words each state once, and ends with the supplied-graph path", () => {
    const rows = languageRows(langs);
    expect(rows.map((r) => r.state)).toEqual([
      "published",
      "published",
      "published",
      "planned",
      "your graph",
    ]);
    expect(rows.at(-1)?.note).toMatch(/comforge-dependency-graph\/v1/);
    expect(rows.filter((r) => r.published)).toHaveLength(3);
    expect(languageRows([{ label: "X", status: "experimental", analysis: "" }])[0]?.state).toBe(
      "experimental",
    );
    expect(LANGUAGE_STATE_LABEL.implemented).toBe("implemented, not released");
  });
  it("names only published languages in the fallback, in prose", () => {
    expect(publishedLanguageList(langs)).toBe("TypeScript, Rust (bounded) and Go");
    expect(publishedLanguageList(langs.slice(0, 1))).toBe("TypeScript");
  });
  it("on the generated data, Go is published only as the pinned release says", () => {
    const go = validation.languages.find((l) => l.label.startsWith("Go"));
    expect(go).toBeDefined();
    expect(publishedLanguageList(validation.languages).includes("Go")).toBe(
      go?.status === "published",
    );
  });
});
