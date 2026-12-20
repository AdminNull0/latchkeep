import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

/**
 * Extracts the first fenced code block from a Tirion `--prompt` response.
 * Returns null if no non-empty fenced block is present.
 */
export function extractCodeBlock(stdout) {
  if (typeof stdout !== "string" || !stdout.trim()) return null;
  const match = stdout.match(/```(?:[a-zA-Z0-9_+-]+)?\r?\n([\s\S]*?)```/);
  if (!match) return null;
  const body = match[1].replace(/\r\n/g, "\n").trimEnd() + "\n";
  return body.trim().length > 0 ? body : null;
}

/**
 * Resolves `relFile` strictly inside `<rootDir>/sample-app/`.
 * Throws on path traversal attempts (`../`, absolute escapes, etc.).
 */
export function resolveSafeSamplePath(rootDir, relFile) {
  if (typeof relFile !== "string" || !relFile.trim()) {
    throw new Error("invalid_target_path");
  }
  const sampleRoot = resolve(rootDir, "sample-app");
  const abs = resolve(rootDir, relFile);
  const relToSample = relative(sampleRoot, abs);
  if (!relToSample || relToSample.startsWith("..") || relToSample.includes(`..${sep}`)) {
    throw new Error(`path_outside_sample_app: ${relFile}`);
  }
  return abs;
}

/**
 * Writes a Tirion-authored code patch strictly inside `sample-app/`,
 * validates syntax (`node --check` for `.mjs`/`.js`) and optional build check,
 * and rolls back automatically on any failure (fail-closed).
 */
export function applyAndVerifyTirionPatch({
  rootDir,
  relFile,
  proposedContent,
  runBuildCheck = false,
  buildCheckFile = "sample-app/build-check.mjs",
}) {
  if (typeof proposedContent !== "string" || !proposedContent.trim()) {
    return { ok: false, rolledBack: false, file: relFile, reason: "empty_patch" };
  }

  let absPath;
  try {
    absPath = resolveSafeSamplePath(rootDir, relFile);
  } catch (err) {
    return { ok: false, rolledBack: false, file: relFile, reason: err.message };
  }

  const existed = existsSync(absPath);
  const backup = existed ? readFileSync(absPath, "utf8") : null;

  mkdirSync(dirname(absPath), { recursive: true });
  writeFileSync(absPath, proposedContent, "utf8");

  const rollback = () => {
    if (existed && backup !== null) {
      writeFileSync(absPath, backup, "utf8");
    } else if (!existed && existsSync(absPath)) {
      unlinkSync(absPath);
    }
  };

  if (absPath.endsWith(".mjs") || absPath.endsWith(".js")) {
    const check = spawnSync(process.execPath, ["--check", absPath], {
      encoding: "utf8",
      timeout: 10_000,
    });
    if (check.status !== 0) {
      rollback();
      return {
        ok: false,
        rolledBack: true,
        file: relFile,
        reason: `syntax_check_failed: ${(check.stderr || "").trim().slice(0, 200)}`,
      };
    }
  }

  if (runBuildCheck) {
    const checkScript = resolveSafeSamplePath(rootDir, buildCheckFile);
    if (existsSync(checkScript)) {
      const build = spawnSync(process.execPath, [checkScript], {
        cwd: rootDir,
        encoding: "utf8",
        timeout: 10_000,
      });
      if (build.status !== 0) {
        rollback();
        return {
          ok: false,
          rolledBack: true,
          file: relFile,
          reason: `build_check_failed: ${(build.stderr || build.stdout || "").trim().slice(0, 200)}`,
        };
      }
    }
  }

  return {
    ok: true,
    rolledBack: false,
    file: relFile,
    bytes: Buffer.byteLength(proposedContent, "utf8"),
    authoredBy: "tirion",
  };
}
