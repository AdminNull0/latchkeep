import { readFileSync } from "node:fs";

/**
 * Normalizes a GitHub REST issue object into LatchKeep's triage schema.
 * Filters out pull requests (GitHub returns PRs from /issues).
 */
export function normalizeGithubIssues(rawList) {
  if (!Array.isArray(rawList)) return [];
  return rawList
    .filter((item) => item && !item.pull_request && typeof item.number === "number")
    .map((item) => {
      const labels = Array.isArray(item.labels)
        ? item.labels.map((l) => (typeof l === "string" ? l : l?.name)).filter(Boolean)
        : [];
      const lower = labels.map((l) => l.toLowerCase());
      const needsHuman =
        lower.includes("needs-human") || lower.includes("security") || lower.includes("breaking");
      const isDocs = lower.includes("documentation") || lower.includes("docs");
      const isTest = lower.includes("tests") || lower.includes("test");
      const isEnh = lower.includes("enhancement") || lower.includes("feature");
      const kind = needsHuman
        ? "needs_human"
        : isDocs
          ? "docs"
          : isTest
            ? "test"
            : isEnh
              ? "feature_small"
              : "needs_human";
      const safe = !needsHuman && (lower.includes("safe-autofix") || isDocs || isTest);
      return {
        id: item.number,
        title: String(item.title || `Issue #${item.number}`),
        labels,
        kind,
        safe_auto_fix: safe,
        duplicate_of: null,
        url: item.html_url || null,
      };
    });
}

/**
 * Reads live open GitHub issues when available; falls back cleanly to local
 * `fixturesPath` when offline or when the repo has 0 open issues.
 */
export async function fetchRepoIssues({
  repo = process.env.GITHUB_REPO || "AdminNull0/latchkeep",
  token = process.env.GITHUB_TOKEN || "",
  fixturesPath,
  fetchImpl = fetch,
} = {}) {
  const loadFallback = (reason) => ({
    source: "fixtures",
    reason,
    issues: fixturesPath ? JSON.parse(readFileSync(fixturesPath, "utf8")) : [],
  });

  if (process.env.LATCHKEEP_FORCE_FIXTURES === "1") {
    return loadFallback("forced_fixtures");
  }

  try {
    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": "latchkeep-night-shift/1.0",
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/issues?state=open&per_page=10`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return loadFallback(`github_http_${res.status}`);
    const data = await res.json();
    const normalized = normalizeGithubIssues(data);
    if (normalized.length === 0) return loadFallback("github_zero_open_issues");
    return { source: "github", repo, issues: normalized };
  } catch (err) {
    return loadFallback(`github_error_${err?.message || "unknown"}`);
  }
}
