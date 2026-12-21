/**
 * Writes `contract/presentation-v1.json` from `ui/contract.ts` (issue #208 §5): the presentation
 * contract as data, for consumers in other frameworks. `ui/test/contract.test.ts` keeps them equal.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { presentationContract } from "../ui/contract.ts";

const file = path.join(import.meta.dir, "..", "contract", "presentation-v1.json");
mkdirSync(path.dirname(file), { recursive: true });
writeFileSync(file, `${JSON.stringify(presentationContract(), null, 2)}\n`);
console.log(`wrote ${path.relative(process.cwd(), file)}`);
