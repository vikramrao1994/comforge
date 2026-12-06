/**
 * `bun scripts/check-design.ts` — the mechanical part of docs/contributing/website-frontend.md:
 *
 * - motion-token: a transition or animation duration in app/ uses a --motion-* token; a literal
 *   duration is allowed only on a line marked `motion-exception:` with its reason;
 * - reduced-motion-pair: a file that declares an `animation:` also has a prefers-reduced-motion
 *   rule for it (the adjacent disable);
 * - timers: setInterval and requestAnimationFrame are not used; setTimeout only where the file
 *   also clears it (clearTimeout), so no timer outlives its owner;
 * - orphan-rule: every class defined in main.css is used somewhere in app/;
 * - palette: colours come from the semantic tokens in main.css (primary, neutral surfaces,
 *   success/error/warning/info) or the neutral slate scale; no raw hex colour in a component and no
 *   other Tailwind colour family, so a palette decision has one owner;
 * - no-react: the site depends on no React or JSX runtime.
 *
 * Proportionate by design: it reads text, it does not parse CSS. Exit 1 with one line per problem.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface SourceFile {
  path: string;
  text: string;
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

export function loadSources(root = SITE): SourceFile[] {
  return files(path.join(root, "app"))
    .filter((f) => /\.(vue|ts|css)$/.test(f))
    .map((f) => ({ path: path.relative(root, f), text: readFileSync(f, "utf8") }));
}

const LITERAL_DURATION =
  /\b(?:transition(?:-duration)?|animation(?:-duration)?)\s*:[^;{}]*\b\d+(?:\.\d+)?m?s\b/;
const TAILWIND_DURATION = /\bduration-\d+\b/;

export function checkDesign(
  sources: SourceFile[],
  pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> },
): string[] {
  const problems: string[] = [];
  const css = sources.find((s) => s.path.endsWith("assets/css/main.css"));
  const others = sources.filter((s) => s !== css);

  for (const f of sources) {
    f.text.split("\n").forEach((line, i) => {
      if (line.includes("motion-exception:")) return;
      const isTokenDefinition = /--motion-[a-z-]+\s*:/.test(line);
      // A keyframe loop duration such as `1.1s linear infinite` must carry a motion-exception.
      if (
        !isTokenDefinition &&
        (LITERAL_DURATION.test(line) || TAILWIND_DURATION.test(line)) &&
        !line.includes("0.01ms")
      )
        problems.push(
          `motion-token: ${f.path}:${i + 1} uses a literal duration; use var(--motion-*) or mark motion-exception: <reason>`,
        );
    });
    if (/\banimation\s*:/.test(f.text) && !f.text.includes("prefers-reduced-motion"))
      problems.push(
        `reduced-motion-pair: ${f.path} animates without an adjacent prefers-reduced-motion rule`,
      );
    if (/\bsetInterval\s*\(|\brequestAnimationFrame\s*\(/.test(f.text))
      problems.push(
        `timers: ${f.path} uses setInterval or requestAnimationFrame; schedule with a cleared setTimeout`,
      );
    if (/\bsetTimeout\s*\(/.test(f.text) && !/\bclearTimeout\s*\(/.test(f.text))
      problems.push(`timers: ${f.path} sets a timeout it never clears`);
  }

  const OTHER_FAMILY =
    /\b(?:bg|text|border|fill|stroke|from|via|to|ring|outline|decoration|accent|caret|divide|shadow)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|gray|zinc|neutral|stone|ember|graphite)-\d{2,3}\b/;
  for (const f of others) {
    f.text.split("\n").forEach((line, i) => {
      if (
        /#[0-9a-fA-F]{3,8}\b/.test(line) &&
        !/\bhref=|url\(|#[a-z-]+\b["'`]/.test(line) &&
        /(?:color|fill|stroke|background|border)[^;]*#[0-9a-fA-F]{3,8}\b|["'`]#[0-9a-fA-F]{6}["'`]/.test(
          line,
        )
      )
        problems.push(
          `palette: ${f.path}:${i + 1} uses a raw hex colour; use a semantic token from main.css`,
        );
      if (OTHER_FAMILY.test(line))
        problems.push(
          `palette: ${f.path}:${i + 1} uses a colour family outside the palette; use a semantic token or slate`,
        );
    });
  }

  if (css) {
    const defined = new Set(
      [...css.text.matchAll(/(?:^|[\s,}])\.([a-z][a-z0-9-]*)(?=[\s,{:.>[])/gm)].map(
        (m) => m[1] as string,
      ),
    );
    const used = others.map((s) => s.text).join("\n");
    for (const cls of defined) {
      const ownedByTransition =
        /^(state|reveal)-/.test(cls) &&
        (cls.startsWith("state-") ? /name="state"/.test(used) : /useReveal\(/.test(used));
      if (!ownedByTransition && !used.includes(cls))
        problems.push(`orphan-rule: .${cls} in main.css has no consumer in app/`);
    }
  }

  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
  for (const name of Object.keys(deps))
    if (/^(react|react-dom|preact|@types\/react)$/.test(name) || name.includes("kern"))
      problems.push(`no-react: ${name} is a dependency`);
  return problems;
}

if (import.meta.main) {
  const pkg = JSON.parse(readFileSync(path.join(SITE, "package.json"), "utf8"));
  const problems = checkDesign(loadSources(), pkg);
  for (const p of problems) console.error(`check-design: ${p}`);
  if (problems.length > 0) process.exit(1);
  console.log(
    "check-design passed: motion tokens, reduced-motion pairs, timers, no orphan global rules, no React",
  );
}
