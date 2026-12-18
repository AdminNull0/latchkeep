import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const RUNS_DIR = join(ROOT, "runs");
export const DEFAULT_LOG = join(RUNS_DIR, "night-shift.log");

export function logLine(message, logFile = DEFAULT_LOG) {
  mkdirSync(dirname(logFile), { recursive: true });
  const line = `${new Date().toISOString()} ${message}\n`;
  appendFileSync(logFile, line, "utf8");
  process.stdout.write(line);
}
