#!/usr/bin/env node
import path from "node:path";
import { createInterface } from "node:readline";
import { createBroker } from "./broker.js";
/** `brokerBin DIRECTORY`: the deep audit's read broker over standard input and output. */
const directory = process.argv[2] ?? "";
if (process.argv.length !== 3 || !path.isAbsolute(directory)) {
    process.stderr.write("usage: brokerBin ABSOLUTE-DIRECTORY\n");
    process.exit(2);
}
const broker = createBroker(directory);
createInterface({ input: process.stdin }).on("line", (line) => {
    if (line.trim() === "" || line.length > 65_536)
        return;
    let message;
    try {
        message = JSON.parse(line);
    }
    catch {
        return;
    }
    const answer = broker.handle(message);
    if (answer)
        process.stdout.write(`${JSON.stringify(answer)}\n`);
});
