import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { logLine } from "./log.mjs";
import { loadCheckpoint, saveCheckpoint } from "./checkpoint.mjs";
import { runTirionPrompt } from "./tirion-worker.mjs";
import { checkSonarGate, formatSonarFeedback } from "./sonar-gate.mjs";
import { applyAndVerifyTirionPatch, extractCodeBlock } from "./tirion-patch.mjs";
import { fetchRepoIssues } from "./github-issues.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ISSUES_PATH = join(ROOT, "fixtures", "issues.json");
const SAMPLE_DIR = join(ROOT, "sample-app");
const STATE_DIR = join(ROOT, "checkpoints");

const ISSUE_TARGET_FILES = {
  101: "sample-app/README.md",
  103: "sample-app/health.mjs",
  105: "sample-app/build-check.mjs",
};

function snapshotCtx(ctx) {
  return {
    issues: ctx.issues,
    issueSource: ctx.issueSource,
    triaged: ctx.triaged,
    fixed: ctx.fixed,
    deferred: ctx.deferred,
    tirion: ctx.tirion,
    sonarGate: ctx.sonarGate,
    omegaReport: ctx.omegaReport,
    morningPath: ctx.morningPath,
  };
}

/** Deterministic triage classifier for Omega crew steps. */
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

function applyDeterministicFallback(issue) {
  mkdirSync(SAMPLE_DIR, { recursive: true });
  if (issue.id === 101 || issue.duplicate_of === 101) {
    const readme = join(SAMPLE_DIR, "README.md");
    const text = existsSync(readme)
      ? readFileSync(readme, "utf8")
      : "# Latchkeep night sample\n";
    writeFileSync(readme, text.replaceAll("Latchkeep", "LatchKeep"), "utf8");
    return { action: "docs_typo_fixed", file: "sample-app/README.md", authoredBy: "deterministic_fallback" };
  }
  if (issue.id === 103) {
    const health = join(SAMPLE_DIR, "health.mjs");
    writeFileSync(
      health,
      `export function health() {\n  return { ok: true, service: "latchkeep-sample" };\n}\n`,
      "utf8",
    );
    return { action: "health_endpoint_added", file: "sample-app/health.mjs", authoredBy: "deterministic_fallback" };
  }
  if (issue.id === 105) {
    const check = join(SAMPLE_DIR, "build-check.mjs");
    writeFileSync(
      check,
      `import { health } from "./health.mjs";\nconst h = health();\nif (!h.ok) throw new Error("health failed");\nconsole.log("build-check ok", h.service);\n`,
      "utf8",
    );
    return { action: "flaky_clock_removed", file: "sample-app/build-check.mjs", authoredBy: "deterministic_fallback" };
  }
  return { action: "noop", file: null, authoredBy: "deterministic_fallback" };
}

function buildTirionPatchPrompt(issue, relFile, currentContent, sonarHint) {
  const safeContent = currentContent.replace(/```/g, "").replace(/\s+/g, " ").trim().slice(0, 400);
  const safeHint = sonarHint ? ` Sonar feedback: ${sonarHint.replace(/\s+/g, " ").trim().slice(0, 200)}` : "";
  if (relFile.endsWith(".mjs")) {
    return `Output ONLY one fenced javascript code block containing the complete valid ES module to resolve issue #${issue.id} (${issue.title}). Existing module: ${safeContent}.${safeHint} Do not call any tools or add explanations.`;
  }
  return `Output ONLY one fenced markdown code block fixing issue #${issue.id} (${issue.title}). Existing text: ${safeContent}.${safeHint} Do not call any tools or add explanations.`;
}

function persistDispatchCheckpoint(ctx, lastIssueId, phase) {
  saveCheckpoint({
    stepIndex: STEPS.findIndex((s) => s.id === "dispatch_fixes"),
    stepId: "dispatch_fixes",
    completed: (loadCheckpoint()?.completed || []).filter((c) => c.id !== "dispatch_fixes"),
    ctx: snapshotCtx(ctx),
    micro: { lastIssueId, phase },
  });
}

const STEPS = [
  {
    id: "boot",
    async run(ctx) {
      logLine("crew: boot LatchKeep night shift (Best-tier: Omega -> Tirion patch -> SonarQube gate)");
      const loaded = await fetchRepoIssues({
        repo: process.env.GITHUB_REPO || "AdminNull0/latchkeep",
        fixturesPath: ISSUES_PATH,
      });
      ctx.issues = loaded.issues;
      ctx.issueSource = loaded.source === "github" ? `github:${loaded.repo}` : `fixtures:${loaded.reason}`;
      logLine(`boot: loaded ${ctx.issues.length} issues from ${ctx.issueSource}`);
      ctx.triaged = [];
      ctx.fixed = [];
      ctx.deferred = [];
      ctx.tirion = [];
      ctx.sonarGate = null;
      return { ok: true, issueCount: ctx.issues.length, source: ctx.issueSource };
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
      const allowFallback = process.env.LATCHKEEP_ALLOW_DETERMINISTIC === "1";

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
          persistDispatchCheckpoint(ctx, t.id, "deferred");
          continue;
        }
        if (t.duplicate_of) {
          logLine(`dispatch: skip #${t.id} duplicate of #${t.duplicate_of}`);
          doneIds.add(t.id);
          continue;
        }

        const relFile = ISSUE_TARGET_FILES[t.id] || "sample-app/README.md";
        const absFile = join(ROOT, relFile);
        const currentContent = existsSync(absFile) ? readFileSync(absFile, "utf8") : "";
        const prompt = buildTirionPatchPrompt(t, relFile, currentContent, ctx.sonarHint || "");

        const tirion = runTirionPrompt(prompt, { cwd: ROOT });
        let patchOutcome = null;

        if (tirion.ok) {
          const code = extractCodeBlock(tirion.stdout);
          if (code) {
            patchOutcome = applyAndVerifyTirionPatch({
              rootDir: ROOT,
              relFile,
              proposedContent: code,
              runBuildCheck: relFile.endsWith(".mjs"),
            });
            logLine(
              `dispatch: tirion patch #${t.id} file=${relFile} ok=${patchOutcome.ok} rolledBack=${patchOutcome.rolledBack}${patchOutcome.reason ? ` reason=${patchOutcome.reason}` : ""}`,
            );
          } else {
            logLine(`dispatch: tirion #${t.id} returned no fenced code block`);
          }
        }

        ctx.tirion.push({
          id: t.id,
          ok: Boolean(tirion.ok),
          skipped: Boolean(tirion.skipped),
          patchVerified: Boolean(patchOutcome?.ok),
          rolledBack: Boolean(patchOutcome?.rolledBack),
        });

        if (patchOutcome?.ok) {
          ctx.fixed.push({
            id: t.id,
            action: "tirion_patch_verified",
            file: patchOutcome.file,
            bytes: patchOutcome.bytes,
            authoredBy: "tirion",
            tirionSkipped: false,
          });
        } else if (allowFallback) {
          const fix = applyDeterministicFallback(t);
          ctx.fixed.push({
            id: t.id,
            ...fix,
            tirionSkipped: Boolean(tirion.skipped),
          });
        } else {
          ctx.deferred.push({
            id: t.id,
            reason: tirion.skipped
              ? "tirion_unavailable"
              : patchOutcome?.reason || "tirion_patch_not_verified",
          });
        }

        doneIds.add(t.id);
        logLine(`dispatch: handled #${t.id} fixed=${ctx.fixed.length} deferred=${ctx.deferred.length}`);
        persistDispatchCheckpoint(ctx, t.id, patchOutcome?.ok ? "tirion_fixed" : "handled");

        if (process.env.LATCHKEEP_HANG_AFTER === `fixed_${t.id}`) {
          logLine(`dispatch: hanging after #${t.id} for plug-pull`);
          await new Promise(() => {});
        }
      }
      return { fixed: ctx.fixed.length, deferred: ctx.deferred.length };
    },
  },
  {
    id: "sonar_gate",
    async run(ctx) {
      const projectKey = process.env.SONAR_PROJECT_KEY || "AdminNull0_latchkeep";
      const gate = await checkSonarGate({ projectKey });
      ctx.sonarGate = gate;
      logLine(
        `sonar: project=${gate.projectKey} status=${gate.status} decision=${gate.gateDecision} openIssues=${gate.openIssues.length}`,
      );
      if (!gate.ok) {
        const feedback = formatSonarFeedback(gate);
        ctx.sonarHint = feedback;
        logLine(`sonar: BLOCK_MERGE — ${feedback.replace(/\n/g, " | ")}`);
      }
      return { ok: gate.ok, status: gate.status, decision: gate.gateDecision };
    },
  },
  {
    id: "omega_morning_draft",
    async run(ctx) {
      const draftPath = join(ROOT, "reports", "_draft.json");
      mkdirSync(dirname(draftPath), { recursive: true });
      const draft = {
        generatedAt: new Date().toISOString(),
        issueSource: ctx.issueSource,
        triaged: ctx.triaged.length,
        fixed: ctx.fixed,
        deferred: ctx.deferred,
        tirion: ctx.tirion,
        sonarGate: ctx.sonarGate
          ? {
              projectKey: ctx.sonarGate.projectKey,
              status: ctx.sonarGate.status,
              gateDecision: ctx.sonarGate.gateDecision,
              openIssues: ctx.sonarGate.openIssues.length,
            }
          : null,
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
                  "Write a short honest morning report for a maintainer. Mention Tirion patch verification, SonarQube ALLOW_MERGE/BLOCK_MERGE decision, deferred issues, and what needs human review.",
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
      const gate = ctx.sonarGate;
      const condLines = gate?.conditions?.length
        ? gate.conditions.map(
            (c) => `- \`${c.metricKey}\`: actual **${c.actualValue}** (threshold ${c.errorThreshold}) — ${c.status}`,
          )
        : ["- No condition metrics returned."];

      const lines = [
        `# LatchKeep morning report — ${day}`,
        ``,
        ctx.omegaReport ? ctx.omegaReport.trim() : `_Structured overnight report (Omega crew + Tirion patch verification + live SonarQube Cloud API gate)._`,
        ``,
        `## SonarQube Quality Gate`,
        gate
          ? `- **Project:** \`${gate.projectKey}\` (https://sonarcloud.io/dashboard?id=${gate.projectKey})\n- **Status:** **${gate.status}**\n- **Merge Decision:** **${gate.gateDecision}**\n- **Open Issues:** ${gate.openIssues.length}\n- **Checked At:** ${gate.checkedAt}`
          : `- Gate was not evaluated in this run.`,
        ...condLines,
        ``,
        `## Triage (${ctx.issueSource || "local"})`,
        `- Issues seen: ${ctx.triaged.length}`,
        ...ctx.triaged.map((t) => `- #${t.id} \`${t.labels.join(", ")}\` — ${t.title}`),
        ``,
        `## Fixes applied`,
        ...(ctx.fixed.length
          ? ctx.fixed.map(
              (f) =>
                `- #${f.id} → ${f.action} (\`${f.file}\`, authoredBy=\`${f.authoredBy || "unknown"}\`)${f.tirionSkipped ? " · Tirion skipped" : ""}`,
            )
          : ["- none"]),
        ``,
        `## Needs human / Deferred`,
        ...(ctx.deferred.length ? ctx.deferred.map((d) => `- #${d.id} (${d.reason})`) : ["- none"]),
        ``,
        `## Honesty`,
        ...(() => {
          const t = ctx.tirion || [];
          const ok = t.filter((x) => x.ok).length;
          const verified = t.filter((x) => x.patchVerified).length;
          const rolledBack = t.filter((x) => x.rolledBack).length;
          const skipped = t.filter((x) => x.skipped).length;
          const failed = t.filter((x) => !x.ok && !x.skipped).length;
          if (!t.length) {
            return [`- Tirion was not invoked this cycle.`];
          }
          return [
            `- Tirion worker: ${ok} ok · ${verified} patches syntax/build-verified · ${rolledBack} rolled back · ${failed} failed · ${skipped} skipped (of ${t.length}).`,
            `- SonarQube gate decision is queried live from sonarcloud.io (fail-closed \`BLOCK_MERGE\` on any non-OK or network error).`,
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
    issueSource: null,
    triaged: [],
    fixed: [],
    deferred: [],
    tirion: [],
    sonarGate: null,
    sonarHint: "",
    omegaReport: null,
    morningPath: null,
  };

  if (prior && Array.isArray(prior.completed) && prior.ctx) {
    Object.assign(ctx, prior.ctx);
    const stepDone = prior.completed.some((c) => c.id === prior.stepId);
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
      ctx: snapshotCtx(ctx),
    });
    logLine(`crew: checkpointed after ${step.id}`);
  }

  logLine("crew: night shift complete");
  return ctx;
}

export { STEPS };
