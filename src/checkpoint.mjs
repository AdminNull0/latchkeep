import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CHECKPOINT_DIR = join(ROOT, "checkpoints");
export const CHECKPOINT_FILE = join(CHECKPOINT_DIR, "latest.json");
export const CHECKPOINT_HISTORY = join(CHECKPOINT_DIR, "history.jsonl");

export function loadCheckpoint() {
  if (!existsSync(CHECKPOINT_FILE)) return null;
  return JSON.parse(readFileSync(CHECKPOINT_FILE, "utf8"));
}

/** Atomic write: temp + rename so SIGKILL mid-write keeps previous checkpoint. */
export function saveCheckpoint(state) {
  mkdirSync(CHECKPOINT_DIR, { recursive: true });
  const payload = {
    savedAt: new Date().toISOString(),
    ...state,
  };
  const tmp = `${CHECKPOINT_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(payload, null, 2));
  renameSync(tmp, CHECKPOINT_FILE);
  writeFileSync(CHECKPOINT_HISTORY, `${JSON.stringify({ savedAt: payload.savedAt, stepIndex: payload.stepIndex, stepId: payload.stepId })}\n`, {
    flag: "a",
  });
  return payload;
}

export function clearCheckpoint() {
  if (existsSync(CHECKPOINT_FILE)) {
    writeFileSync(CHECKPOINT_FILE, JSON.stringify({ clearedAt: new Date().toISOString(), stepIndex: -1, completed: [] }, null, 2));
  }
}
