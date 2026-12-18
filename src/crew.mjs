import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logLine } from "./log.mjs";
import { loadCheckpoint, saveCheckpoint } from "./checkpoint.mjs";
import { runTirionPrompt } from "./tirion-worker.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ISSUES_PATH = join(ROOT, "fixtures", "issues.json");
const SAMPLE_DIR = join(ROOT, "sample-app");
const STATE_DIR = join(ROOT, "checkpoints");

function loadIssues() {
  return JSON.parse(readFileSync(ISSUES_PATH, "utf8"));
}

function snapshotCtx(ctx) {
  return {
    issues: ctx.issues,
    triaged: ctx.triaged,
    fixed: ctx.fixed,
    deferred: ctx.deferred,
    tirion: ctx.tirion,
    omegaReport: ctx.omegaReport,
    morningPath: ctx.morningPath,
  };
}

/** Deterministic triage (no LLM required for P0 proof). */
export function triageIssue(issue) {
  const labels = new Set(issue.labels || []);
  if (issue.kind === "duplicate_of") labels.add("duplicate");
  if (issue.kind === "docs") labels.add("documentation");
  if (issue.kind === "test") labels.add("tests");
  if (issue.kind === "feature_small") labels.add("enhancement");
  if (issue.kind === "needs_human" || !issue.safe_auto_fix) labels.add("needs-human");
  else labels.add("safe-autofix");
  return {
    id: issue.id,
    title: issue.title,
    labels: [...labels],
    safe_auto_fix: Boolean(issue.safe_auto_fix) && issue.kind !== "needs_human",
    duplicate_of: issue.duplicate_of ?? null,
  };
}

function applySafeFix(issue) {
  mkdirSync(SAMPLE_DIR, { recursive: true });
  if (issue.id === 101 || issue.duplicate_of === 101) {
    const readme = join(SAMPLE_DIR, "README.md");
    const text = existsSync(readme)
      ? readFileSync(readme, "utf8")
      : "# Latchkeep night sample\n";
    writeFileSync(readme, text.replaceAll("Latchkeep", "LatchKeep"), "utf8");
    return { action: "docs_typo_fixed", file: "sample-app/README.md" };
  }
  if (issue.id === 103) {
    const health = join(SAMPLE_DIR, "health.mjs");
    writeFileSync(
      health,
      `export function health() {\n  return { ok: true, service: "latchkeep-sample" };\n}\n`,
      "utf8",
    );
    return { action: "health_endpoint_added", file: "sample-app/health.mjs" };
  }
  if (issue.id === 105) {
    const check = join(SAMPLE_DIR, "build-check.mjs");
    writeFileSync(
      check,
      `import { health } from "./health.mjs";\nconst h = health();\nif (!h.ok) throw new Error("health failed");\nconsole.log("build-check ok", h.service);\n`,
      "utf8",
    );
    return { action: "flaky_clock_removed", file: "sample-app/build-check.mjs" };
  }
  return { action: "noop", file: null };
}

const STEPS = [
  {
    id: "boot",
    async run(ctx) {
      logLine("crew: boot LatchKeep night shift");
      ctx.issues = loadIssues();
      ctx.triaged = [];
      ctx.fixed = [];
      ctx.deferred = [];
      ctx.tirion = [];
      return { ok: true };
    },
  },
  {
    id: "triage_all",
    async run(ctx) {
      for (const issue of ctx.issues) {
        const t = triageIssue(issue);
        ctx.triaged.push(t);
        logLine(`triage: #${t.id} labels=${t.labels.join(",")} safe=${t.safe_auto_fix}`);
      }
      return { count: ctx.triaged.length };
    },
  },
  {
    id: "dispatch_fixes",
    async run(ctx) {
      ctx.fixed = ctx.fixed || [];
      ctx.deferred = ctx.deferred || [];
      ctx.tirion = ctx.tirion || [];
      const doneIds = new Set(ctx.fixed.map((f) => f.id).concat(ctx.deferred.map((d) => d.id)));

      if (process.env.LATCHKEEP_HANG_AFTER === "dispatch_start") {
        logLine("dispatch: hanging for plug-pull demo");
        await new Promise(() => {});
      }

      for (const t of ctx.triaged) {
        if (doneIds.has(t.id)) {
          logLine(`dispatch: skip already-done #${t.id}`);
          continue;
        }
        if (!t.safe_auto_fix) {
          ctx.deferred.push({ id: t.id, reason: "needs-human" });
          doneIds.add(t.id);
          logLine(`dispatch: defer #${t.id} (needs human)`);
          saveCheckpoint({
            stepIndex: STEPS.findIndex((s) => s.id === "dispatch_fixes"),
            stepId: "dispatch_fixes",
            completed: (loadCheckpoint()?.completed || []).filter((c) => c.id !== "dispatch_fixes"),
            ctx: snapshotCtx(ctx),
            micro: { lastIssueId: t.id, phase: "deferred" },
          });
          continue;
        }
        if (t.duplicate_of) {
          logLine(`dispatch: skip #${t.id} duplicate of #${t.duplicate_of}`);
          doneIds.add(t.id);
          continue;
        }
        // Tirion is the LLM worker acknowledgment (short headless prompt).
        // Deterministic applySafeFix lands the patch so Sonar stays green without Tirion tool loops.
        const prompt =
          `Night Shift LatchKeep worker: acknowledge safe-autofix for issue #${t.id} (${t.title}). ` +
          `Reply with exactly: ACK #${t.id}`;
        const tirion = runTirionPrompt(prompt, { cwd: ROOT });
        ctx.tirion.push({ id: t.id, ...tirion });
        const fix = applySafeFix(t);
        ctx.fixed.push({ id: t.id, ...fix, tirionSkipped: Boolean(tirion.skipped) });
        doneIds.add(t.id);
        logLine(`dispatch: fixed #${t.id} action=${fix.action} tirion=${tirion.skipped ? "skipped" : tirion.ok}`);
        // Micro-checkpoint after each fix so plug-pull resume does not redo finished issues.
        saveCheckpoint({
          stepIndex: STEPS.findIndex((s) => s.id === "dispatch_fixes"),
          stepId: "dispatch_fixes",
          completed: (loadCheckpoint()?.completed || []).filter((c) => c.id !== "dispatch_fixes"),
          ctx: snapshotCtx(ctx),
          micro: { lastIssueId: t.id, phase: "fixed" },
        });
        if (process.env.LATCHKEEP_HANG_AFTER === `fixed_${t.id}`) {
          logLine(`dispatch: hanging after #${t.id} for plug-pull`);
          await new Promise(() => {});
        }
      }
      return { fixed: ctx.fixed.length, deferred: ctx.deferred.length };
    },
  },
  {
    id: "omega_morning_draft",
    async run(ctx) {
      // Optional Omega agent path when a model provider is configured.
      // Without keys we write a deterministic morning draft (still real artifacts).
      const draftPath = join(ROOT, "reports", "_draft.json");
      mkdirSync(dirname(draftPath), { recursive: true });
      const draft = {
        generatedAt: new Date().toISOString(),
        triaged: ctx.triaged.length,
        fixed: ctx.fixed,
        deferred: ctx.deferred,
        tirion: ctx.tirion.map((t) => ({ id: t.id, ok: t.ok, skipped: t.skipped })),
      };
      writeFileSync(draftPath, JSON.stringify(draft, null, 2));

      if (process.env.NULL_AI_GATEWAY && process.env.GATEWAY_TOKEN) {
        try {
          const { createOmega, agent, tool } = await import("@future-agi/omega-sdk");
          const { createOpenAICompatibleProvider } = await import("./null-gateway-provider.mjs");
          const provider = createOpenAICompatibleProvider();
          const app = createOmega({
            providers: [provider],
            agents: [
              agent({
                name: "morning-reporter",
                instructions:
                  "Write a short honest morning report for a maintainer. Mention fixes, deferred issues, Tirion skips, and what needs human review. No fake claims.",
                model: provider.id,
                tools: [
                  tool({
                    name: "get_night_stats",
                    description: "Return night shift stats",
                    parameters: { type: "object", properties: {} },
                    execute: async () => draft,
                  }),
                ],
              }),
            ],
          });
          const out = await app.run("Write tonight's morning report from get_night_stats.");
          ctx.omegaReport = typeof out === "string" ? out : out?.output || JSON.stringify(out);
          logLine("omega: morning reporter finished via @future-agi/omega-sdk");
        } catch (err) {
          logLine(`omega: morning reporter failed (${err.message}); using deterministic draft`);
          ctx.omegaReport = null;
        }
      } else {
        logLine("omega: packages present; LLM morning reporter idle (set NULL_AI_GATEWAY + GATEWAY_TOKEN)");
        ctx.omegaReport = null;
      }
      return { draftPath };
    },
  },
  {
    id: "write_morning_report",
    async run(ctx) {
      const day = new Date().toISOString().slice(0, 10);
      const dir = join(ROOT, "reports");
      mkdirSync(dir, { recursive: true });
      const path = join(dir, `morning-${day}.md`);
      const lines = [
        `# LatchKeep morning report — ${day}`,
        ``,
        ctx.omegaReport ? ctx.omegaReport.trim() : `_Deterministic report (Omega LLM optional)._`,
        ``,
        `## Triage`,
        `- Issues seen: ${ctx.triaged.length}`,
        ...ctx.triaged.map((t) => `- #${t.id} \`${t.labels.join(", ")}\` — ${t.title}`),
        ``,
        `## Fixes applied`,
        ...(ctx.fixed.length
          ? ctx.fixed.map((f) => `- #${f.id} → ${f.action} (\`${f.file}\`)${f.tirionSkipped ? " · Tirion skipped" : ""}`)
          : ["- none"]),
        ``,
        `## Needs human`,
        ...(ctx.deferred.length ? ctx.deferred.map((d) => `- #${d.id} (${d.reason})`) : ["- none"]),
        ``,
        `## Honesty`,
        ...(() => {
          const t = ctx.tirion || [];
          const ok = t.filter((x) => x.ok).length;
          const skipped = t.filter((x) => x.skipped).length;
          const failed = t.filter((x) => !x.ok && !x.skipped).length;
          if (!t.length) {
            return [
              `- Tirion was not invoked this cycle.`,
              `- Patches still land via deterministic safe-autofix when labeled.`,
            ];
          }
          return [
            `- Tirion worker: ${ok} ok · ${failed} failed · ${skipped} skipped (of ${t.length}).`,
            `- Sample-app patches are deterministic; Tirion supplies the LLM worker ACK on the Null AI Gateway.`,
            `- SonarQube gate: verify https://sonarcloud.io/dashboard?id=AdminNull0_latchkeep before submit.`,
          ];
        })(),
        ``,
      ];
      writeFileSync(path, lines.join("\n"), "utf8");
      logLine(`morning: wrote ${path}`);
      ctx.morningPath = path;
      return { path };
    },
  },
];

export async function runCrew({ resume = true } = {}) {
  mkdirSync(STATE_DIR, { recursive: true });
  const prior = resume ? loadCheckpoint() : null;
  let startIndex = 0;
  const ctx = {
    issues: [],
    triaged: [],
    fixed: [],
    deferred: [],
    tirion: [],
    omegaReport: null,
    morningPath: null,
  };

  if (prior && Array.isArray(prior.completed) && prior.ctx) {
    Object.assign(ctx, prior.ctx);
    const stepDone = prior.completed.some((c) => c.id === prior.stepId);
    // Mid-step micro-checkpoint (e.g. killed during dispatch) → re-enter same step.
    startIndex = stepDone ? prior.stepIndex + 1 : prior.stepIndex;
    logLine(
      `crew: resume from stepIndex=${prior.stepIndex} (${prior.stepId} done=${stepDone}); next=${STEPS[startIndex]?.id || "done"} micro=${prior.micro ? JSON.stringify(prior.micro) : "-"}`,
    );
  } else {
    logLine("crew: fresh run");
  }

  const completed = prior?.completed ? [...prior.completed] : [];

  for (let i = startIndex; i < STEPS.length; i++) {
    const step = STEPS[i];
    logLine(`crew: start step ${step.id}`);
    const result = await step.run(ctx);
    completed.push({ id: step.id, result });
    saveCheckpoint({
      stepIndex: i,
      stepId: step.id,
      completed,
      ctx: {
        issues: ctx.issues,
        triaged: ctx.triaged,
        fixed: ctx.fixed,
        deferred: ctx.deferred,
        tirion: ctx.tirion,
        omegaReport: ctx.omegaReport,
        morningPath: ctx.morningPath,
      },
    });
    logLine(`crew: checkpointed after ${step.id}`);
  }

  logLine("crew: night shift complete");
  return ctx;
}

export { STEPS };
