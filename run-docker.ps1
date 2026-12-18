# Run LatchKeep in Docker with Tirion + Null AI Gateway token from vault (never printed).
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$DockerCmd = @("npm", "run", "night")
)

$ErrorActionPreference = "Stop"
$Root = "C:\Users\VAI\Github\hackathon-factory"
$App = $PSScriptRoot

$token = & python (Join-Path $Root "scripts\vault_secret.py") get null_gateway_token
if (-not $token) { throw "vault missing null_gateway_token" }

$dockerArgs = @(
  "run", "--rm",
  "-e", "GATEWAY_TOKEN=$token",
  "-e", "NULL_AI_GATEWAY=https://null-ai-gateway.admin-null0.workers.dev",
  "-e", "TIRION_BIN=tirion",
  "-v", "${App}/runs:/app/runs",
  "-v", "${App}/checkpoints:/app/checkpoints",
  "-v", "${App}/reports:/app/reports",
  "-v", "${App}/sample-app:/app/sample-app",
  "latchkeep-tirion:night"
) + $DockerCmd

& docker @dockerArgs
exit $LASTEXITCODE
