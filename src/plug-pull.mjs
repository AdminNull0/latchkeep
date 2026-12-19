/**
 * Pull-the-plug demo:
 * 1) Start a child that hangs mid-dispatch after first fix.
 * 2) SIGKILL it.
 * 3) Resume from checkpoint — completed steps must not redo.
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CHECKPOINT_FILE, loadCheckpoint } from "./checkpoint.mjs";
import { logLine, DEFAULT_LOG } from "./log.mjs";
import { runCrew } from "./crew.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const INDEX = join(ROOT, "src", "index.mjs");

function resetState() {
  for (const f of [CHECKPOINT_FILE, join(ROOT, "checkpoints", "history.jsonl")]) {
    if (existsSync(f)) unlinkSync(f);
  }
}

async function killMidRun() {
  resetState();
  logLine("plug-pull: spawning child with LATCHKEEP_HANG_AFTER=fixed_101");
  const child = spawn(process.execPath, [INDEX, "--fresh"], {
    cwd: ROOT,
    env: { ...process.env, LATCHKEEP_HANG_AFTER: "fixed_101" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d.toString();
    process.stdout.write(d);
  });
  child.stderr.on("data", (d) => process.stderr.write(d));

  const started = Date.now();
  while (!buf.includes("hanging after #101") && Date.now() - started < 60_000) {
    if (child.exitCode !== null) throw new Error(`child exited early: ${child.exitCode}`);
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!buf.includes("hanging after #101")) throw new Error("child never reached hang point");

  // Ensure checkpoint after triage (+ maybe boot) exists; dispatch may have partial progress
  // Wait briefly for checkpoint after fixed_101 is NOT written (hang is before next checkpoint of dispatch)
  // Actually hang is INSIDE dispatch_fixes before step completes — so last checkpoint should be triage_all.
  await new Promise((r) => setTimeout(r, 200));
  const before = loadCheckpoint();
  logLine(`plug-pull: killing child; last checkpoint stepId=${before?.stepId}`);
  if (process.platform === "win32") {
    const taskkill = join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
    spawn(taskkill, ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGKILL");
  }
  await Promise.race([
    new Promise((r) => child.once("exit", r)),
    new Promise((r) => setTimeout(r, 3000)),
  ]);
  return before;
}

const before = await killMidRun();
logLine("plug-pull: resuming crew");
const ctx = await runCrew({ resume: true });
const after = loadCheckpoint();

const redoneTriage = (after?.completed || []).filter((c) => c.id === "triage_all").length > 1;
logLine(
  `plug-pull: RESULT before=${before?.stepId} after=${after?.stepId} fixed=${ctx.fixed.length} triage_redone=${redoneTriage}`,
);
if (redoneTriage) {
  console.error("FAIL: triage_all was repeated after resume");
  process.exit(1);
}
if (!ctx.morningPath) {
  console.error("FAIL: morning report missing after resume");
  process.exit(1);
}
logLine(`plug-pull: PASS — resumed without redoing completed steps; log=${DEFAULT_LOG}`);
