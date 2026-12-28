/** The shared forgeries: Studio's reader is given the same ones (apps/desktop/ui/test/verification.test.ts). */
import { readFileSync } from "node:fs";
import path from "node:path";

export const sample = readFileSync(
  path.join(import.meta.dirname, "../../../evidence/verification-001/sample-report.json"),
  "utf8",
);
const table = JSON.parse(readFileSync(path.join(import.meta.dirname, "forged.json"), "utf8")) as {
  forged: { name: string; change: [string, unknown][] }[];
};
const gone = (v: unknown) => (v as { $delete?: true } | null)?.$delete === true;
// biome-ignore lint/suspicious/noExplicitAny: a path walks through any JSON
const at = (file: any, where: string) => where.split(".").reduce((x, k) => x[k], file);
// biome-ignore lint/suspicious/noExplicitAny: a path walks through any JSON
function put(at: any, [key, ...rest]: string[], value: unknown): void {
  if (key === "*") for (const i of Object.keys(at)) put(at, [i, ...rest], value);
  else if (rest.length === 0) {
    if (Array.isArray(at) && gone(value)) at.splice(Number(key), 1);
    else if (gone(value)) delete at[key as string];
    else at[key as string] = value;
  } else put(at[key as string], rest, value);
}
export const forged = table.forged.map(({ name, change }) => {
  const file = JSON.parse(sample);
  for (const [where, value] of change) {
    const from = (value as { $copy?: string } | null)?.$copy;
    put(file, where.split("."), from ? at(file, from) : value);
  }
  return { name, text: JSON.stringify(file) };
});
