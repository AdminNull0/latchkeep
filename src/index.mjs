import { runCrew } from "./crew.mjs";
import { logLine } from "./log.mjs";

const resume = !process.argv.includes("--fresh");
logLine(`latchkeep: starting night=${new Date().toISOString()} resume=${resume}`);
const ctx = await runCrew({ resume });
logLine(`latchkeep: done fixed=${ctx.fixed.length} deferred=${ctx.deferred.length} morning=${ctx.morningPath || "-"}`);
