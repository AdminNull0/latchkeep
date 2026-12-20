import test from "node:test";
import assert from "node:assert/strict";
import { checkSonarGate, formatSonarFeedback } from "../src/sonar-gate.mjs";
import { fetchRepoIssues, normalizeGithubIssues } from "../src/github-issues.mjs";

test("checkSonarGate returns ALLOW_MERGE when projectStatus is OK", async () => {
  const fakeFetch = async (url) => {
    if (url.includes("qualitygates/project_status")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          projectStatus: {
            status: "OK",
            conditions: [
              { metricKey: "new_security_rating", status: "OK", actualValue: "1", errorThreshold: "1" },
            ],
          },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ issues: [] }),
    };
  };

  const res = await checkSonarGate({
    projectKey: "AdminNull0_latchkeep",
    branch: "main",
    token: "tok",
    fetchImpl: fakeFetch,
  });
  assert.equal(res.ok, true);
  assert.equal(res.status, "OK");
  assert.equal(res.gateDecision, "ALLOW_MERGE");
  assert.equal(res.conditions.length, 1);
  assert.equal(res.openIssues.length, 0);
  assert.match(formatSonarFeedback(res), /ALLOW_MERGE/);
});

test("checkSonarGate fails closed with BLOCK_MERGE on ERROR, HTTP failure, and network error", async () => {
  const errorFetch = async (url) => {
    if (url.includes("qualitygates/project_status")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          projectStatus: {
            status: "ERROR",
            conditions: [
              { metricKey: "new_coverage", status: "ERROR", actualValue: "42", errorThreshold: "80" },
            ],
          },
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        issues: [
          { key: "i1", rule: "js:S1234", severity: "MAJOR", component: "src/a.mjs", line: 12, message: "Fix me" },
        ],
      }),
    };
  };

  const blocked = await checkSonarGate({ projectKey: "k", pullRequest: "7", fetchImpl: errorFetch });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.gateDecision, "BLOCK_MERGE");
  const fb = formatSonarFeedback(blocked);
  assert.match(fb, /new_coverage/);
  assert.match(fb, /js:S1234/);
  assert.match(fb, /:12/);

  const httpFail = await checkSonarGate({
    projectKey: "k",
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  assert.equal(httpFail.ok, false);
  assert.equal(httpFail.status, "HTTP_503");
  assert.equal(httpFail.gateDecision, "BLOCK_MERGE");

  const netFail = await checkSonarGate({
    projectKey: "k",
    fetchImpl: async () => {
      throw new Error("ECONNRESET");
    },
  });
  assert.equal(netFail.ok, false);
  assert.equal(netFail.status, "UNREACHABLE");
  assert.equal(netFail.gateDecision, "BLOCK_MERGE");
  assert.equal(formatSonarFeedback(null), "No SonarQube gate result available.");
});

test("checkSonarGate tolerates issues endpoint error when quality gate is OK", async () => {
  const fakeFetch = async (url) => {
    if (url.includes("qualitygates/project_status")) {
      return { ok: true, status: 200, json: async () => ({ projectStatus: { status: "OK" } }) };
    }
    throw new Error("issues endpoint flaky");
  };
  const res = await checkSonarGate({ projectKey: "k", fetchImpl: fakeFetch });
  assert.equal(res.ok, true);
  assert.equal(res.gateDecision, "ALLOW_MERGE");
  assert.equal(res.openIssues.length, 0);
});

test("normalizeGithubIssues filters PRs and classifies labels safely", () => {
  assert.deepEqual(normalizeGithubIssues(null), []);
  const out = normalizeGithubIssues([
    { number: 1, title: "PR", pull_request: {}, labels: ["docs"] },
    { number: 2, title: "Fix typo", labels: [{ name: "documentation" }], html_url: "https://example.com/2" },
    { number: 3, title: "OAuth change", labels: ["security"] },
    { number: 4, title: "Flaky test", labels: ["tests", "safe-autofix"] },
    { number: 5, title: "Small feature", labels: ["enhancement"] },
    { number: 6, title: "Unlabeled" },
  ]);
  assert.equal(out.length, 5);
  assert.equal(out[0].kind, "docs");
  assert.equal(out[0].safe_auto_fix, true);
  assert.equal(out[1].kind, "needs_human");
  assert.equal(out[1].safe_auto_fix, false);
  assert.equal(out[2].kind, "test");
  assert.equal(out[2].safe_auto_fix, true);
  assert.equal(out[3].kind, "feature_small");
  assert.equal(out[4].kind, "needs_human");
});

test("fetchRepoIssues reads live GitHub issues and falls back cleanly on errors or empty", async () => {
  const live = await fetchRepoIssues({
    repo: "AdminNull0/latchkeep",
    token: "gh",
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => [{ number: 10, title: "Docs fix", labels: ["docs"] }],
    }),
  });
  assert.equal(live.source, "github");
  assert.equal(live.issues.length, 1);

  const empty = await fetchRepoIssues({
    repo: "AdminNull0/latchkeep",
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => [] }),
  });
  assert.equal(empty.source, "fixtures");
  assert.equal(empty.reason, "github_zero_open_issues");

  const fail = await fetchRepoIssues({
    repo: "AdminNull0/latchkeep",
    fetchImpl: async () => ({ ok: false, status: 403 }),
  });
  assert.equal(fail.source, "fixtures");
  assert.equal(fail.reason, "github_http_403");

  const net = await fetchRepoIssues({
    repo: "AdminNull0/latchkeep",
    fetchImpl: async () => {
      throw new Error("offline");
    },
  });
  assert.equal(net.source, "fixtures");
  assert.match(net.reason, /github_error_/);
});
