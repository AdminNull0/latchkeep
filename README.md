# LatchKeep — Sonar-gated overnight issue triage (`Best` tier)

Omega crew triages issues overnight, hands **every safe code change to Tirion** (syntax & build verified with automatic rollback on failure), and checks the **live SonarQube Cloud Quality Gate API** (`ALLOW_MERGE` / `BLOCK_MERGE`) before any change can merge.

- **Repo:** https://github.com/AdminNull0/latchkeep
- **Demo video:** https://youtu.be/IwgW56BOHJA
- **SonarQube Cloud:** https://sonarcloud.io/dashboard?id=AdminNull0_latchkeep (`status: OK`, `1/1/1`, `ALLOW_MERGE`)
- **6-hour unattended log:** [`runs/night-shift.log`](runs/night-shift.log) (18 cycles, 54/54 Tirion calls `exit=0 ok=true`)
- **Latest morning report:** [`reports/morning-2026-12-20.md`](reports/morning-2026-12-20.md)

![LatchKeep morning report](docs/screenshots/morning-report.png)

## Architecture (`Best`-tier loop)

1. **Boot & Issue Intake (`src/github-issues.mjs`):** Reads live open GitHub issues (`AdminNull0/latchkeep`, filtering out PRs) and falls back cleanly to `fixtures/issues.json` when offline or when 0 open issues exist (`issueSource` is logged explicitly).
2. **Triage (`src/crew.mjs`):** Labels issues (`documentation`, `enhancement`, `tests`, `duplicate`, `needs-human`), skips duplicates (`#102`), and defers risky changes (`#104` OAuth + RBAC) to humans.
3. **Tirion Code Patches (`src/tirion-worker.mjs`, `src/tirion-patch.mjs`):** Prompts `tirion --prompt` with the current file content and any previous SonarQube feedback. Extracts the fenced code block, enforces a strict path-traversal guard (`sample-app/` only), verifies `node --check` + `sample-app/build-check.mjs`, and **rolls back automatically** on any failure (fail-closed).
4. **Live SonarQube Quality Gate (`src/sonar-gate.mjs`):** Queries `sonarcloud.io/api/qualitygates/project_status` and `issues/search`. Returns `ALLOW_MERGE` strictly on `OK`, or fails closed with `BLOCK_MERGE` + formatted remediation feedback on `ERROR`, HTTP error, or network error.
5. **Micro-Checkpoints & Pull-the-Plug (`src/checkpoint.mjs`, `src/plug-pull.mjs`):** Checkpoints after every step and every individual issue so killing the process mid-run resumes cleanly without redoing finished work.
6. **Morning Report (`omega_morning_draft` + `write_morning_report`):** Produces `reports/morning-YYYY-MM-DD.md` with live SonarQube Quality Gate metrics, `ALLOW_MERGE`/`BLOCK_MERGE` decision, Tirion patch verification counts, deferred items, and an explicit honesty section.

## Quick start (Docker — required for Tirion)

```bash
docker build -t latchkeep-tirion:night .
# Windows helper loads GATEWAY_TOKEN from vault (never printed):
powershell -File .\run-docker.ps1 npm run plug-pull
powershell -File .\run-docker.ps1 npm run night:long
```

## Tests & coverage

```bash
npm test
# Runs unit tests for sonar-gate, github-issues, tirion-patch, and tirion-gateway-bridge
# Also runs with --experimental-test-coverage -> coverage/lcov.info in SonarQube CI
```

## Prove plug-pull

```bash
LATCHKEEP_ALLOW_DETERMINISTIC=1 LATCHKEEP_FORCE_FIXTURES=1 npm run plug-pull
# or in Docker with live Tirion:
powershell -File .\run-docker.ps1 npm run plug-pull
```

## Stack

- `@future-agi/omega-sdk` / `@future-agi/omega-core` (crew + morning reporter)
- Tirion CLI (`openai_compatible` → Null AI Gateway)
- SonarQube Cloud API + GitHub Actions CI (`main` quality gate)

## AI tools used besides Tirion

- **Null AI Gateway** (OpenAI-compatible router over free-tier inference providers, backing Tirion's `--prompt` calls and optional Omega morning report drafting)
- **Coding agents** (Antigravity / Cursor / Grok) for scaffolding, test execution, and documentation review

## License

Apache-2.0
