import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import { checkDesign, loadSources } from "../../scripts/check-design";

const css = (text: string) => ({ path: "app/assets/css/main.css", text });
const vue = (text: string, p = "app/components/X.vue") => ({ path: p, text });

describe("check-design", () => {
  it("passes on the site as it is", () => {
    expect(checkDesign(loadSources(), pkg)).toEqual([]);
  });
  it("rejects a literal duration and accepts a token or a documented exception", () => {
    expect(checkDesign([vue(".a { transition: opacity 300ms ease; }")], {})[0]).toMatch(
      /^motion-token/,
    );
    expect(checkDesign([vue('<div class="duration-300" />')], {})[0]).toMatch(/^motion-token/);
    expect(
      checkDesign(
        [vue(".a { transition: opacity var(--motion-base) var(--motion-ease-standard); }")],
        {},
      ),
    ).toEqual([]);
    expect(
      checkDesign([vue(".a { transition: opacity 2s; } /* motion-exception: reading time */")], {}),
    ).toEqual([]);
  });
  it("requires an adjacent reduced-motion rule for an animation", () => {
    expect(checkDesign([vue(".a { animation: spin var(--motion-base); }")], {})[0]).toMatch(
      /^reduced-motion-pair/,
    );
    expect(
      checkDesign(
        [
          vue(
            ".a { animation: spin var(--motion-base); } @media (prefers-reduced-motion: reduce) { .a { animation: none; } }",
          ),
        ],
        {},
      ),
    ).toEqual([]);
  });
  it("rejects uncleared timers, intervals and animation frames", () => {
    expect(checkDesign([vue("setTimeout(f, 10)")], {})[0]).toMatch(/^timers/);
    expect(checkDesign([vue("setInterval(f, 10); clearTimeout(t)")], {})[0]).toMatch(/^timers/);
    expect(checkDesign([vue("const t = setTimeout(f, 10); clearTimeout(t)")], {})).toEqual([]);
  });
  it("finds a global rule without a consumer", () => {
    const problems = checkDesign(
      [css(".used { color: red; }\n.orphan { color: blue; }"), vue('<p class="used" />')],
      {},
    );
    expect(problems).toEqual(["orphan-rule: .orphan in main.css has no consumer in app/"]);
  });
  it("keeps colour to the palette's owners", () => {
    expect(checkDesign([vue('<div class="bg-orange-500" />')], {})[0]).toMatch(/^palette/);
    expect(checkDesign([vue(".a { color: #e9a23b; }")], {})[0]).toMatch(/^palette/);
    expect(
      checkDesign([vue('<div class="bg-slate-300 text-(--ui-primary) text-success" />')], {}),
    ).toEqual([]);
    expect(checkDesign([vue('<a href="#main">skip</a>')], {})).toEqual([]);
  });
  it("refuses React", () => {
    expect(checkDesign([], { dependencies: { react: "19.0.0" } })).toEqual([
      "no-react: react is a dependency",
    ]);
  });
});
