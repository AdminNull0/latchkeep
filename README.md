# LatchKeep — overnight Sonar-gated issue triage

Omega crew triages issues overnight, hands safe fixes to **Tirion**, and refuses merge noise until **SonarQube** is green.

- **Live / repo:** https://github.com/AdminNull0/latchkeep
- **Demo video:** https://youtu.be/IwgW56BOHJA
- **SonarQube:** https://sonarcloud.io/dashboard?id=AdminNull0_latchkeep (quality gate Passed)

![LatchKeep morning report](docs/screenshots/morning-report.png)

## What it does

1. **Triage** seeded issues (labels, duplicates, needs-human).
2. **Dispatch** safe fixes via `tirion --prompt` (Null AI Gateway) + deterministic sample-app patches.
3. **Checkpoint** after each issue — **pull-the-plug** resumes without redoing finished work.
4. **Morning report** in `reports/morning-*.md`.

## Quick start (Docker — required for Tirion)

```bash
docker build -t latchkeep-tirion:night .
# Windows helper loads GATEWAY_TOKEN from vault (never printed):
powershell -File .\run-docker.ps1 npm run plug-pull
powershell -File .\run-docker.ps1 npm run night:long
```

Host Node alone is fine for plug-pull mechanics; Tirion lives in the image.

## Prove plug-pull

```bash
npm run plug-pull
# or in Docker:
powershell -File .\run-docker.ps1 npm run plug-pull
```

## 6-hour unattended log

```bash
powershell -File .\run-docker.ps1 npm run night:long
# → runs/night-shift.log with ISO timestamps spanning ≥6h
```

## Stack

- `@future-agi/omega-sdk` / omega-core (crew + optional morning LLM)
- Tirion CLI (`openai_compatible` → Null AI Gateway)
- SonarQube Cloud on public GitHub Actions CI (`main` quality gate)

## AI tools used besides Tirion

- **Null AI Gateway** (OpenAI-compatible router over free-tier inference providers, backing Tirion's `--prompt` calls and optional Omega morning report drafting)
- **Coding agents** (Antigravity / Cursor / Grok) for scaffolding, test execution, and documentation review

## License

Apache-2.0
