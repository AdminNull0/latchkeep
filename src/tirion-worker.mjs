import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { logLine } from "./log.mjs";

/**
 * Bridge to Tirion headless mode (`tirion --prompt "..."`).
 * Returns { ok, skipped?, stdout, stderr }. Never invents a successful Tirion run.
 */
export function runTirionPrompt(prompt, { cwd, timeoutMs = 45_000 } = {}) {
  const bin = process.env.TIRION_BIN || "tirion";
  const which = spawnSync(process.platform === "win32" ? "where" : "which", [bin], {
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  const found =
    which.status === 0 ||
    existsSync(bin) ||
    (process.env.TIRION_BIN && existsSync(process.env.TIRION_BIN));

  if (!found && which.status !== 0) {
    logLine(`tirion: SKIP — CLI not found (set TIRION_BIN or install Tirion). Prompt was: ${prompt.slice(0, 120)}…`);
    return { ok: false, skipped: true, reason: "tirion_not_installed", stdout: "", stderr: which.stderr || "" };
  }

  logLine(`tirion: running --prompt (${prompt.length} chars)`);
  const run = spawnSync(bin, ["--prompt", prompt], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: timeoutMs,
    env: process.env,
    shell: process.platform === "win32",
  });
  const ok = run.status === 0;
  logLine(`tirion: exit=${run.status} ok=${ok}`);
  return { ok, skipped: false, stdout: run.stdout || "", stderr: run.stderr || "", status: run.status };
}
