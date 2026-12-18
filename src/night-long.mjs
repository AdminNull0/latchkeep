/**
 * Unattended ≥6h night shift: repeat crew cycles with sleeps, keep timestamped log.
 * Usage: node src/night-long.mjs [--hours 6] [--interval-min 20]
 */
import { runCrew } from "./crew.mjs";
import { logLine, DEFAULT_LOG } from "./log.mjs";
import { clearCheckpoint } from "./checkpoint.mjs";

const hours = Number(process.argv.find((a, i) => process.argv[i - 1] === "--hours") ?? 6);
const intervalMin = Number(process.argv.find((a, i) => process.argv[i - 1] === "--interval-min") ?? 20);
const endAt = Date.now() + hours * 60 * 60 * 1000;
let cycle = 0;

logLine(`night-long: start hours=${hours} intervalMin=${intervalMin} end=${new Date(endAt).toISOString()} log=${DEFAULT_LOG}`);

while (Date.now() < endAt) {
  cycle += 1;
  logLine(`night-long: cycle ${cycle} begin`);
  clearCheckpoint();
  try {
    const ctx = await runCrew({ resume: false });
    logLine(`night-long: cycle ${cycle} done fixed=${ctx.fixed.length} deferred=${ctx.deferred.length}`);
  } catch (err) {
    logLine(`night-long: cycle ${cycle} ERROR ${err.message}`);
  }
  const remaining = endAt - Date.now();
  if (remaining <= 0) break;
  const sleepMs = Math.min(intervalMin * 60_000, remaining);
  logLine(`night-long: sleeping ${Math.round(sleepMs / 1000)}s until next cycle`);
  await new Promise((r) => setTimeout(r, sleepMs));
}

logLine(`night-long: COMPLETE after ${cycle} cycles at ${new Date().toISOString()}`);
