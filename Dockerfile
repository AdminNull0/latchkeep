# LatchKeep night crew + Tirion CLI (containers-only toolchain)
FROM node:22-bookworm

USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates git \
  && rm -rf /var/lib/apt/lists/*

# Tirion official installer (Linux)
RUN curl -fsSL https://raw.githubusercontent.com/tirioncode/tirion/main/install.sh | sh \
  && (command -v tirion || ls -la /root/.local/bin /usr/local/bin 2>/dev/null || true)

ENV PATH="/root/.local/bin:/root/.tirion/bin:/usr/local/bin:${PATH}"

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev

COPY . .
# Keep runs/checkpoints/reports writable
RUN mkdir -p runs checkpoints reports /root/.tirion/config \
  && chmod +x src/*.mjs docker-entrypoint.sh || true \
  && cp docker/tirion-user-settings.toml /root/.tirion/config/user-settings.toml \
  && rm -f /app/tirion-settings.toml

ENTRYPOINT ["./docker-entrypoint.sh"]
# Default: full night shift (resume). Override: npm run plug-pull
CMD ["npm", "run", "night"]
