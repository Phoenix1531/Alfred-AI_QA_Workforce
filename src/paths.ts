// Where Alfred itself lives, so it can call its own CLI (the schedule tick, Tirion's validation runs).
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ALFRED_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** `alfred` as a command line, for child processes (no global install or PATH lookup needed). */
export const alfredArgs = (...args: string[]) => [resolve(ALFRED_ROOT, "node_modules/tsx/dist/cli.mjs"), resolve(ALFRED_ROOT, "src/cli.ts"), ...args];
export const alfredCmd = (...args: string[]) => [process.execPath, ...alfredArgs(...args)].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
