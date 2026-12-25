# Always-on agent image. The worker runs its TypeScript source directly under
# Bun, which also resolves the worker's `.js`-specifier -> `.ts` imports. Node
# stays in the runtime for the bgutil sidecar, the Codex CLI and yt-dlp's JS
# runtime, and `tsx` stays installed so an earlier digest's
# `node_modules/.bin/tsx src/worker/runner.ts` command still works. The
# LangGraph development CLI stays in the dependency stage; the runtime receives
# production node_modules only.
ARG BUILD_NODE_IMAGE=node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
ARG RUNTIME_NODE_IMAGE=node:26.14.0-alpine3.23@sha256:b8c56f4bf34a261b6f580d6b0bc56cee3bd0271208a8457935d47d5778b411cc

FROM ${BUILD_NODE_IMAGE} AS dependencies
WORKDIR /app/agent

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates unzip patch \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Bun is not pinned: every build uses the latest release, so image builds are
# not reproducible across Bun releases. BuildKit re-fetches an ADD URL on each
# build, so a new release changes this checksum list and rebuilds the layers
# below instead of reusing a cached older Bun. The baseline builds need no
# AVX2; the musl one runs the worker in the Alpine runtime stage.
ADD https://github.com/oven-sh/bun/releases/latest/download/SHASUMS256.txt /tmp/bun/SHASUMS256.txt
RUN cd /tmp/bun \
    && for asset in bun-linux-x64-baseline bun-linux-x64-musl-baseline; do \
         curl -fsSLO "https://github.com/oven-sh/bun/releases/latest/download/${asset}.zip" \
         && grep " ${asset}.zip\$" SHASUMS256.txt | sha256sum -c - \
         && unzip -q "${asset}.zip"; \
       done \
    && install -m 0755 bun-linux-x64-baseline/bun /usr/local/bin/bun \
    && echo "Bun $(bun --version)"

COPY agent/package.json agent/bun.lock ./
COPY agent/patches ./patches
RUN bun install --frozen-lockfile --production --omit=peer

# YouTube audio for transcript capture (src/tools/youtubeTranscript.ts): a
# pinned, checksum-verified musl yt-dlp and the bgutil PO-token plugin. The
# bgutil token server itself runs as a sidecar in the worker pod.
ARG YTDLP_VERSION=2026.08.19
ARG YTDLP_SHA256=f3dec9cfeaf304cec98290fe41c6ad465d4b747d302473559643e7af24929722
ARG BGUTIL_PLUGIN_VERSION=2.0.1
ARG BGUTIL_PLUGIN_SHA256=6fc9d757578949ba3cad2f561f57dfbc16142dbf8d485fe1bf9f0733f23bf9e3
RUN curl -fsSLo /tmp/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}/yt-dlp_musllinux" \
    && echo "${YTDLP_SHA256}  /tmp/yt-dlp" | sha256sum -c - \
    && chmod 0755 /tmp/yt-dlp \
    && mkdir -p /tmp/yt-dlp-plugins \
    && curl -fsSLo /tmp/yt-dlp-plugins/bgutil-ytdlp-pot-provider.zip "https://github.com/Brainicism/bgutil-ytdlp-pot-provider/releases/download/${BGUTIL_PLUGIN_VERSION}/bgutil-ytdlp-pot-provider.zip" \
    && echo "${BGUTIL_PLUGIN_SHA256}  /tmp/yt-dlp-plugins/bgutil-ytdlp-pot-provider.zip" | sha256sum -c -
# The bgutil PO-token server at the plugin's version, built from its pinned
# source tarball. The worker pod runs it from this same image as a sidecar on
# 127.0.0.1:4416. canvas is never imported by the server; skipping install
# scripts leaves its native build out (jsdom loads it only if present).
ARG BGUTIL_SERVER_SHA256=bae71b7971fa22376af57edca8d3487724ac9a8ada56d1cccf07a547b4b9b62c
COPY agent/bgutil-security.patch /tmp/bgutil-security.patch
# Patch vulnerable sidecar dependencies in the verified upstream lockfile,
# including axios, basic-ftp, body-parser, undici, entities, follow-redirects,
# ip-address, parse5, proxy-addr, qs, and source-map-js.
# Exact versions and integrity hashes remain frozen for npm ci.
RUN curl -fsSLo /tmp/bgutil.tar.gz "https://github.com/Brainicism/bgutil-ytdlp-pot-provider/archive/refs/tags/${BGUTIL_PLUGIN_VERSION}.tar.gz" \
    && echo "${BGUTIL_SERVER_SHA256}  /tmp/bgutil.tar.gz" | sha256sum -c - \
    && mkdir -p /tmp/bgutil \
    && tar -xzf /tmp/bgutil.tar.gz -C /tmp/bgutil --strip-components=1 \
    && patch --batch --fuzz=0 -p1 -d /tmp/bgutil < /tmp/bgutil-security.patch \
    && cd /tmp/bgutil/server \
    && npm ci --ignore-scripts --no-audit --no-fund \
    && npx tsc \
    && npm prune --omit=dev --ignore-scripts --no-audit --no-fund \
    && mkdir -p /tmp/bgutil-server \
    && cp -R package.json build node_modules /tmp/bgutil-server/

FROM ${RUNTIME_NODE_IMAGE} AS runtime
WORKDIR /app/agent

# Keep the patched minimum while Alpine rotates security releases.
RUN apk add --no-cache --update-cache 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' \
    'busybox>=1.37.0-r34' 'ssl_client>=1.37.0-r34' 'libexpat>=2.10.0-r0' \
    'zlib>=1.4-r0'

ARG CODEX_CLI_VERSION=0.146.0
SHELL ["/bin/ash", "-o", "pipefail", "-c"]

# ffmpeg re-encodes YouTube audio over Groq's 25 MB upload limit into short
# Opus segments (src/tools/youtubeTranscript.ts). Under pipefail, a failing
# ffmpeg fails the build even if it printed libopus. ffmpeg pulls in glib,
# libxml2 and dbus-libs (via libpulse); changing their floors rebuilds this
# layer, and a stale mirror fails instead of publishing vulnerable packages.
RUN apk add --no-cache --update-cache ffmpeg=8.0.1-r1 'glib>=2.86.5-r0' \
    'libxml2>=2.13.9-r2' 'dbus-libs>=1.16.6-r0' \
    && ffmpeg -hide_banner -encoders | grep libopus >/dev/null

# Codex AUTH is never baked — auth.json is seeded once at runtime into the
# CODEX_HOME volume. npm is needed only to install the pinned CLI; removing it
# also removes its package-manager dependency tree from the runtime image.
RUN npm install -g "@openai/codex@${CODEX_CLI_VERSION}" \
    && codex --version \
    && npm cache clean --force \
    && rm -rf /root/.npm /usr/local/lib/node_modules/npm \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx
COPY --from=dependencies /tmp/yt-dlp /usr/local/bin/yt-dlp
COPY --from=dependencies /tmp/yt-dlp-plugins /opt/yt-dlp/plugins
COPY --from=dependencies /tmp/bgutil-server /opt/bgutil-server
COPY --from=dependencies /tmp/bun/bun-linux-x64-musl-baseline/bun /usr/local/bin/bun
RUN yt-dlp --version && echo "Bun $(bun --version)"
ENV YTDLP_PATH=/usr/local/bin/yt-dlp
ENV YTDLP_PLUGIN_DIRS=/opt/yt-dlp/plugins

RUN adduser -D -h /home/agent -s /bin/sh agent \
    && mkdir -p /data/codex-home /data/codex-scratch /data/outbox \
    && chmod 0700 /data/outbox \
    && chown -R agent:agent /data

# File-backed Codex credential store (no OS keyring exists in a container).
ENV CODEX_HOME=/data/codex-home
ENV CODEX_WORKDIR=/data/codex-scratch
ENV CODEX_ENABLED=false

COPY --from=dependencies --chown=agent:agent /app/agent/node_modules ./node_modules
COPY --chown=agent:agent agent/. ./
COPY --chown=agent:agent convex/shared /app/convex/shared
# convex/shared files resolve their imports (zod, convex-helpers, convex)
# upward from /app/convex — link them to the agent install.
RUN ln -s /app/agent/node_modules /app/node_modules
USER agent

# Start the worker once. It loads every graph under Bun, names the missing
# Convex settings and exits 0; a missing module fails the build. The graphs
# need a model key to load: this one is a placeholder, and there is no network.
RUN --network=none log="$(ANTHROPIC_API_KEY=smoke-placeholder BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 \
    bun --no-env-file src/worker/runner.ts 2>&1)" \
    && echo "$log" | grep -F 'are required to run the worker' \
    || { echo "$log"; exit 1; }
EXPOSE 2024

# Default to the always-on worker, run under Bun. Environment comes only from
# the container, as it did under tsx: no .env file is auto-loaded. The
# LangGraph Studio dev server is opt-in via the `dev` compose profile.
CMD ["bun", "--no-env-file", "src/worker/runner.ts"]
