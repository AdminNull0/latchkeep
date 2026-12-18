#!/usr/bin/env bash
set -euo pipefail
export PATH="/root/.local/bin:${PATH}"
export TIRION_BIN="${TIRION_BIN:-tirion}"

# Seed Tirion user settings from shared file if missing
if [[ ! -f /root/.tirion/config/user-settings.toml ]]; then
  mkdir -p /root/.tirion/config
  if [[ -f /app/tirion-settings.toml ]]; then
    cp /app/tirion-settings.toml /root/.tirion/config/user-settings.toml
  fi
fi

# Also drop shared workspace settings next to the app
if [[ -f /app/tirion-settings.toml && ! -f /app/tirion-settings.toml.baked ]]; then
  : # file already present as shared settings when cwd=/app
fi

# Start localhost-only Tirion -> Null AI Gateway adapter inside the container
if [[ -f /app/src/tirion-gateway-bridge.mjs ]]; then
  node /app/src/tirion-gateway-bridge.mjs &
  sleep 0.5
fi

exec "$@"
