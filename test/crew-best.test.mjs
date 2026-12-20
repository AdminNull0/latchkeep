import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STEPS, triageIssue } from "../src/crew.mjs";

test("triageIssue labels docs, duplicate, enhancement, tests, and needs-human cleanly", () => {
  const docs = triageIssue({ id: 1, title: "Typo", kind: "docs", safe_auto_fix: true });
  assert.ok(docs.labels.includes("documentation"));
  assert.ok(docs.labels.includes("safe-autofix"));
  assert.equal(docs.safe_auto_fix, true);

  const dup = triageIssue({ id: 2, title: "Dup", kind: "duplicate_of", duplicate_of: 1, safe_auto_fix: true });
  assert.ok(dup.labels.includes("duplicate"));
  assert.equal(dup.duplicate_of, 1);

  const enh = triageIssue({ id: 3, title: "Health", kind: "feature_small", safe_auto_fix: true });
  assert.ok(enh.labels.includes("enhancement"));

  const tst = triageIssue({ id: 4, title: "Test", kind: "test", safe_auto_fix: true });
  assert.ok(tst.labels.includes("tests"));

  const human = triageIssue({ id: 5, title: "Auth", kind: "needs_human", safe_auto_fix: false });
  assert.ok(human.labels.includes("needs-human"));
  assert.equal(human.safe_auto_fix, false);
});

test("crew STEPS include sonar_gate between dispatch_fixes and morning report", () => {
  const ids = STEPS.map((s) => s.id);
  assert.deepEqual(ids, [
    "boot",
    "triage_all",
    "dispatch_fixes",
    "sonar_gate",
    "omega_morning_draft",
    "write_morning_report",
  ]);
});

test("write_morning_report emits SonarQube gate metrics and Tirion honesty counts", async () => {
  const writeStep = STEPS.find((s) => s.id === "write_morning_report");
  const realPath = "reports/morning-" + new Date().toISOString().slice(0, 10) + ".md";
  const prev = (() => { try { return readFileSync(realPath, "utf8"); } catch { return null; } })();
  const { writeFileSync, unlinkSync, existsSync } = await import("node:fs");
  try {
    const ctx = {
      issueSource: "github:AdminNull0/latchkeep",
      triaged: [{ id: 101, labels: ["documentation", "safe-autofix"], title: "Typo" }],
      fixed: [{ id: 101, action: "tirion_patch_verified", file: "sample-app/README.md", authoredBy: "tirion" }],
      deferred: [{ id: 104, reason: "needs-human" }],
      tirion: [{ id: 101, ok: true, skipped: false, patchVerified: true, rolledBack: false }],
      sonarGate: {
        projectKey: "AdminNull0_latchkeep",
        status: "OK",
        gateDecision: "ALLOW_MERGE",
        openIssues: [],
        checkedAt: "2026-12-20T09:00:00Z",
        conditions: [{ metricKey: "new_coverage", actualValue: "87.2", errorThreshold: "80", status: "OK" }],
      },
      omegaReport: null,
    };
    const res = await writeStep.run(ctx);
    const md = readFileSync(res.path, "utf8");
    assert.match(md, /ALLOW_MERGE/);
    assert.match(md, /new_coverage/);
    assert.match(md, /authoredBy=`tirion`/);
    assert.match(md, /1 patches syntax\/build-verified/);
  } finally {
    if (prev !== null) writeFileSync(realPath, prev, "utf8");
    else if (existsSync(realPath)) unlinkSync(realPath);
  }
});
