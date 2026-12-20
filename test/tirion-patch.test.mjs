import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyAndVerifyTirionPatch,
  extractCodeBlock,
  resolveSafeSamplePath,
} from "../src/tirion-patch.mjs";

test("extractCodeBlock extracts fenced code or returns null cleanly", () => {
  assert.equal(extractCodeBlock(""), null);
  assert.equal(extractCodeBlock("ACK #101 without code fence"), null);
  assert.equal(extractCodeBlock("```js\n\n```"), null);
  const code = extractCodeBlock("Here is the fix:\n```mjs\nexport const ok = true;\n```\nDone.");
  assert.equal(code, "export const ok = true;\n");
});

test("resolveSafeSamplePath blocks path traversal outside sample-app", () => {
  const root = mkdtempSync(join(tmpdir(), "lk-path-"));
  try {
    assert.throws(() => resolveSafeSamplePath(root, ""), /invalid_target_path/);
    assert.throws(() => resolveSafeSamplePath(root, "../secret.txt"), /path_outside_sample_app/);
    assert.throws(() => resolveSafeSamplePath(root, "src/crew.mjs"), /path_outside_sample_app/);
    const ok = resolveSafeSamplePath(root, "sample-app/health.mjs");
    assert.match(ok, /sample-app/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("applyAndVerifyTirionPatch writes valid patch and rolls back broken syntax or failing build check", () => {
  const root = mkdtempSync(join(tmpdir(), "lk-patch-"));
  try {
    mkdirSync(join(root, "sample-app"), { recursive: true });
    writeFileSync(join(root, "sample-app", "health.mjs"), "export const health = () => ({ ok: true });\n", "utf8");
    writeFileSync(
      join(root, "sample-app", "build-check.mjs"),
      'import { health } from "./health.mjs"; if (!health().ok) throw new Error("fail");\n',
      "utf8",
    );

    // Empty / traversal rejected
    assert.equal(
      applyAndVerifyTirionPatch({ rootDir: root, relFile: "sample-app/health.mjs", proposedContent: "   " }).ok,
      false,
    );
    assert.equal(
      applyAndVerifyTirionPatch({ rootDir: root, relFile: "../outside.mjs", proposedContent: "x" }).ok,
      false,
    );

    // Syntax error rolled back
    const badSyntax = applyAndVerifyTirionPatch({
      rootDir: root,
      relFile: "sample-app/health.mjs",
      proposedContent: "export const broken = (\n",
    });
    assert.equal(badSyntax.ok, false);
    assert.equal(badSyntax.rolledBack, true);
    assert.match(readFileSync(join(root, "sample-app", "health.mjs"), "utf8"), /ok: true/);

    // Failing build-check rolled back
    const badBuild = applyAndVerifyTirionPatch({
      rootDir: root,
      relFile: "sample-app/health.mjs",
      proposedContent: "export const health = () => ({ ok: false });\n",
      runBuildCheck: true,
    });
    assert.equal(badBuild.ok, false);
    assert.equal(badBuild.rolledBack, true);
    assert.match(readFileSync(join(root, "sample-app", "health.mjs"), "utf8"), /ok: true/);

    // Valid patch passes syntax + build check
    const good = applyAndVerifyTirionPatch({
      rootDir: root,
      relFile: "sample-app/health.mjs",
      proposedContent: 'export const health = () => ({ ok: true, service: "latchkeep-sample" });\n',
      runBuildCheck: true,
    });
    assert.equal(good.ok, true);
    assert.equal(good.authoredBy, "tirion");
    assert.match(readFileSync(join(root, "sample-app", "health.mjs"), "utf8"), /latchkeep-sample/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
