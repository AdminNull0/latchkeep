/**
 * Real SonarQube Cloud API Quality Gate client (fail-closed).
 * Queries project_status and open issues so LatchKeep can allow or block merges
 * and hand concrete remediation feedback back to Tirion.
 */

const SONAR_API_BASE = "https://sonarcloud.io/api";

export function formatSonarFeedback(gateResult) {
  if (!gateResult) return "No SonarQube gate result available.";
  const lines = [
    `SonarQube status=${gateResult.status} decision=${gateResult.gateDecision}`,
  ];
  const failingConditions = (gateResult.conditions || []).filter(
    (c) => c.status && c.status !== "OK",
  );
  if (failingConditions.length) {
    lines.push("Failing conditions:");
    for (const c of failingConditions) {
      lines.push(`- ${c.metricKey}: actual=${c.actualValue} threshold=${c.errorThreshold} (${c.status})`);
    }
  }
  const issues = gateResult.openIssues || [];
  if (issues.length) {
    lines.push("Open issues:");
    for (const iss of issues.slice(0, 10)) {
      const loc = iss.line ? `:${iss.line}` : "";
      lines.push(`- [${iss.severity || "INFO"}] ${iss.rule || "rule"} ${iss.component || ""}${loc} — ${iss.message || ""}`);
    }
  }
  return lines.join("\n");
}

function buildAuthHeaders(token) {
  const headers = {
    Accept: "application/json",
    "User-Agent": "latchkeep-sonar-gate/1.0",
  };
  if (token) {
    headers.Authorization = `Basic ${Buffer.from(`${token}:`).toString("base64")}`;
  }
  return headers;
}

export async function checkSonarGate({
  projectKey = process.env.SONAR_PROJECT_KEY || "AdminNull0_latchkeep",
  pullRequest,
  branch,
  token = process.env.SONAR_TOKEN || "",
  fetchImpl = fetch,
  apiBase = SONAR_API_BASE,
} = {}) {
  const checkedAt = new Date().toISOString();
  const qs = new URLSearchParams({ projectKey });
  if (pullRequest) qs.set("pullRequest", String(pullRequest));
  else if (branch) qs.set("branch", String(branch));

  const headers = buildAuthHeaders(token);
  try {
    const statusRes = await fetchImpl(`${apiBase}/qualitygates/project_status?${qs.toString()}`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (!statusRes.ok) {
      return {
        ok: false,
        projectKey,
        status: `HTTP_${statusRes.status}`,
        gateDecision: "BLOCK_MERGE",
        conditions: [],
        openIssues: [],
        error: `SonarQube API returned HTTP ${statusRes.status}`,
        checkedAt,
      };
    }

    const statusJson = await statusRes.json();
    const projectStatus = statusJson?.projectStatus || {};
    const status = String(projectStatus.status || "NONE").toUpperCase();
    const conditions = Array.isArray(projectStatus.conditions)
      ? projectStatus.conditions.map((c) => ({
          metricKey: c.metricKey,
          status: c.status,
          actualValue: c.actualValue,
          errorThreshold: c.errorThreshold,
        }))
      : [];

    let openIssues = [];
    try {
      const issueQs = new URLSearchParams({
        componentKeys: projectKey,
        resolved: "false",
        ps: "10",
      });
      const issRes = await fetchImpl(`${apiBase}/issues/search?${issueQs.toString()}`, {
        headers,
        signal: AbortSignal.timeout(15_000),
      });
      if (issRes.ok) {
        const issJson = await issRes.json();
        openIssues = Array.isArray(issJson?.issues)
          ? issJson.issues.map((i) => ({
              key: i.key,
              rule: i.rule,
              severity: i.severity,
              component: i.component,
              line: i.line ?? null,
              message: i.message,
            }))
          : [];
      }
    } catch {
      // Non-fatal: quality gate status alone drives ALLOW/BLOCK decision
    }

    const passed = status === "OK";
    return {
      ok: passed,
      projectKey,
      status,
      gateDecision: passed ? "ALLOW_MERGE" : "BLOCK_MERGE",
      conditions,
      openIssues,
      checkedAt,
    };
  } catch (err) {
    return {
      ok: false,
      projectKey,
      status: "UNREACHABLE",
      gateDecision: "BLOCK_MERGE",
      conditions: [],
      openIssues: [],
      error: err?.message || "network_error",
      checkedAt,
    };
  }
}
