import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import {
  AMBIENT_OWNER,
  checkAmbient,
  checkDesign,
  checkIcons,
  loadSources,
} from "../../scripts/check-design";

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
  it("rejects an animation that loops, unless it is a marked exception", () => {
    const rm = " @media (prefers-reduced-motion: reduce) { .a { animation: none; } }";
    expect(
      checkDesign([vue(`.a { animation: spin var(--motion-base) infinite; }${rm}`)], {}).some((p) =>
        p.startsWith("no-loop"),
      ),
    ).toBe(true);
    expect(
      checkDesign([vue(".a { animation-iteration-count: 3; }")], {}).some((p) =>
        p.startsWith("no-loop"),
      ),
    ).toBe(true);
    expect(
      checkDesign(
        [
          vue(
            `.a { animation: spin var(--motion-base) infinite; } /* motion-exception: user-started */${rm}`,
          ),
        ],
        {},
      ).filter((p) => p.startsWith("no-loop")),
    ).toEqual([]);
  });
  it("keeps the ambient scene narrow: one owner, hidden, inert, finite, compositor-only", () => {
    const owner = (text: string) => vue(text, AMBIENT_OWNER);
    const good =
      '<div aria-hidden="true" class="pointer-events-none" /> .s { animation: sweep var(--motion-ambient) ease 1 both; } @keyframes sweep {\n  0% { opacity: 0; transform: none; }\n} @media (prefers-reduced-motion: reduce) { .s { animation: none; } }';
    expect(checkAmbient([owner(good)])).toEqual([]);
    expect(checkAmbient([vue(".x { animation-duration: var(--motion-ambient); }")])[0]).toMatch(
      /only app\/components\/AmbientField/,
    );
    expect(checkAmbient([owner(good.replace('aria-hidden="true" ', ""))]).join()).toMatch(
      /not aria-hidden/,
    );
    expect(checkAmbient([owner(good.replace("pointer-events-none", ""))]).join()).toMatch(
      /pointer events/,
    );
    expect(checkAmbient([owner(good.replace(" 1 both", " both"))]).join()).toMatch(/must run once/);
    expect(
      checkAmbient([owner(good.replace("var(--motion-ambient)", "var(--motion-base)"))]).join(),
    ).toMatch(/must run once/);
    expect(
      checkAmbient([owner(good.replace("transform: none", "filter: blur(4px)"))]).join(),
    ).toMatch(/only opacity and transform/);
    expect(checkAmbient([owner(`${good} const t = setTimeout(f, 1);`)]).join()).toMatch(
      /timers or frames/,
    );
    expect(
      checkAmbient([owner(`${good} :global(.scene:has(a:hover)) .p { opacity: 1; }`)]).join(),
    ).toMatch(/whole selector inside :global/);
    expect(
      checkAmbient([owner(`${good} :global(.scene:has(a:hover) .p) { opacity: 1; }`)]),
    ).toEqual([]);
  });
});

describe("icon grammar (#123)", () => {
  const registry = {
    path: "app/utils/capabilities.ts",
    text: 'export const CAPABILITY_ICONS = {\n  security: "i-lucide-shield-check",\n} as const;',
  };
  it("names a capability glyph only in its registry, unless a control states why", () => {
    expect(
      checkIcons([registry, vue('<UButton icon="i-lucide-shield-check">Verify</UButton>')]),
    ).toEqual([
      "icon-owner: app/components/X.vue:1 names the capability glyph i-lucide-shield-check; use CAPABILITY_ICONS, or mark icon-role: <reason> for a control",
    ]);
    expect(
      checkIcons([
        registry,
        vue('<UButton icon="i-lucide-shield-check"><!-- icon-role: a control --></UButton>'),
      ]),
    ).toEqual([]);
    expect(checkIcons([registry, vue('<UIcon :name="CAPABILITY_ICONS.security" />')])).toEqual([]);
    // Any spelling, inside a class list too; an empty reason is no reason.
    for (const line of [
      '<span class="i-lucide-shield-check size-5" />',
      '<UIcon name="i-lucide:shield-check" />',
      'const g = "lucide:shield-check";',
      '<UButton icon="i-lucide-shield-check"><!-- icon-role: --></UButton>',
    ])
      expect(checkIcons([registry, vue(line)])[0], line).toMatch(/^icon-owner/);
    // A longer glyph name that starts with a registry glyph is a different glyph.
    expect(checkIcons([registry, vue('<UIcon name="i-lucide-shield-check-2" />')])).toEqual([]);
  });
  it("refuses a missing or empty registry instead of passing", () => {
    expect(checkIcons([vue("<div />", "app/pages/index.vue")])).toEqual([
      "icon-registry: app/utils/capabilities.ts is missing or names no glyph",
    ]);
    expect(
      checkIcons([
        {
          path: "app/utils/capabilities.ts",
          text: 'export const CAPABILITY_ICONS = {\n  "workflowStep2": "i-lucide-shield-check",\n};',
        },
        vue('<UIcon name="i-lucide-shield-check" />'),
      ])[0],
    ).toMatch(/^icon-owner/);
  });
  it("keeps every homepage glyph decorative", () => {
    const page = (text: string) => checkIcons([registry, vue(text, "app/pages/index.vue")]);
    expect(page('<UIcon name="i-lucide-arrow-right" />')[0]).toMatch(/^icon-hidden/);
    expect(page('<UIcon name="i-lucide-arrow-right" aria-hidden="false" />')[0]).toMatch(
      /^icon-hidden/,
    );
    expect(page('<UIcon name="i-lucide-arrow-right" aria-hidden="true" />')).toEqual([]);
    expect(page('<UIcon :aria-hidden="true" name="i-lucide-arrow-right" />')).toEqual([]);
    // A > inside an attribute value does not end the tag early.
    expect(page('<UIcon v-if="n > 0" name="i-lucide-arrow-right" aria-hidden="true" />')).toEqual(
      [],
    );
    expect(
      checkIcons([
        registry,
        vue('<UIcon name="i-lucide-play" />', "app/components/FlagshipWorkflow.vue"),
      ])[0],
    ).toMatch(/^icon-hidden/);
  });
});
