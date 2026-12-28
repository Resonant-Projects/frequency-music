# Frequency Music media service (wave 0: probe pipeline), published as
# ghcr.io/resonant-projects/frequency-music-media. The worker runs under `tsx`
# like the agent image; ffmpeg and ffprobe come from Debian in the runtime
# stage so the host needs no media tooling. Bun stays in the dependency stage;
# the runtime receives production node_modules only.
ARG NODE_IMAGE=node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e

FROM ${NODE_IMAGE} AS dependencies
WORKDIR /app/media

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ca-certificates unzip \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# Bun is not pinned: every build uses the latest release, so image builds are
# not reproducible across Bun releases. BuildKit re-fetches an ADD URL on each
# build, so a new release changes this checksum list and rebuilds the layers
# below instead of reusing a cached older Bun.
ADD https://github.com/oven-sh/bun/releases/latest/download/SHASUMS256.txt /tmp/bun/SHASUMS256.txt
ARG TARGETARCH
RUN case "${TARGETARCH:-amd64}" in \
      amd64) asset=bun-linux-x64-baseline ;; \
      arm64) asset=bun-linux-aarch64 ;; \
      *) echo "No Bun build for ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
    && cd /tmp/bun \
    && curl -fsSLO "https://github.com/oven-sh/bun/releases/latest/download/${asset}.zip" \
    && grep " ${asset}.zip\$" SHASUMS256.txt | sha256sum -c - \
    && unzip -q "${asset}.zip" \
    && install -m 0755 "${asset}/bun" /usr/local/bin/bun \
    && echo "Bun $(bun --version)"

COPY media/package.json media/bun.lock ./
RUN bun install --frozen-lockfile --production --omit=peer

FROM ${NODE_IMAGE} AS runtime
SHELL ["/bin/bash", "-o", "pipefail", "-c"]

# Upgrade the pinned base first: trivy fails the publish workflow on fixable
# HIGH/CRITICAL CVEs in Debian packages (util-linux, gzip, pcre2, sqlite …).
# Bump DEBIAN_SECURITY_REFRESH to rebuild this layer when a fix lands after
# the build cache was populated; the floor check fails a stale mirror rather
# than publishing an unpatched OpenSSL (CVE-2026-107494, CVE-2026-124709) or
# expat (CVE-2026-66046, CVE-2026-76956, CVE-2026-76957, CVE-2026-77214,
# CVE-2026-93990) or krb5 (CVE-2026-107364, CVE-2026-112315, CVE-2026-112316,
# CVE-2026-112317), which ffmpeg and SuperCollider pull in, an ffmpeg whose
# libraries predate 7.1.6 (CVE-2026-75146, CVE-2026-135736 and others), or
# shadow's passwd and login.defs (CVE-2026-150246).
ARG DEBIAN_SECURITY_REFRESH=2026-12-19
ARG OPENSSL_FLOOR=3.5.10-1~deb13u1
ARG EXPAT_FLOOR=2.9.0-1~deb13u1
ARG KRB5_FLOOR=1.21.3-5+deb13u2
ARG FFMPEG_FLOOR=7:7.1.6-0+deb13u1
ARG SHADOW_FLOOR=1:4.17.5-0+deb13u1
RUN echo "security refresh ${DEBIAN_SECURITY_REFRESH}" \
    && apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
       supercollider-server supercollider-language \
    && for check in "libssl3t64 $OPENSSL_FLOOR" "openssl $OPENSSL_FLOOR" \
         "openssl-provider-legacy $OPENSSL_FLOOR" "libexpat1 $EXPAT_FLOOR" "libkrb5-3 $KRB5_FLOOR" \
         "libgssapi-krb5-2 $KRB5_FLOOR" "libk5crypto3 $KRB5_FLOOR" \
         "libkrb5support0 $KRB5_FLOOR" "ffmpeg $FFMPEG_FLOOR" \
         "libavcodec61 $FFMPEG_FLOOR" "libavdevice61 $FFMPEG_FLOOR" \
         "libavfilter10 $FFMPEG_FLOOR" "libavformat61 $FFMPEG_FLOOR" \
         "libavutil59 $FFMPEG_FLOOR" "libpostproc58 $FFMPEG_FLOOR" \
         "libswresample5 $FFMPEG_FLOOR" "libswscale8 $FFMPEG_FLOOR" \
         "passwd $SHADOW_FLOOR" "login.defs $SHADOW_FLOOR"; do \
         read -r pkg floor <<< "$check"; \
         installed="$(dpkg-query -W -f='${Version}' "$pkg")"; \
         dpkg --compare-versions "$installed" ge "$floor" \
           || { echo "$pkg $installed is below $floor" >&2; exit 1; }; \
       done \
    && apt-get clean && rm -rf /var/lib/apt/lists/*

# sclang and scsynth (Debian's SuperCollider 3.13) render litmus studies
# offline. sclang links Qt; the renderer runs it with QT_QPA_PLATFORM=offscreen
# and a private HOME, so no display or user config is involved.
# The base image bundles npm, whose vendored tar/brace-expansion carry open
# CVEs the scan rejects; the worker runs under tsx and never needs npm.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# Non-root worker; /work is the scratch directory for renders and encodes.
RUN useradd --uid 1001 --create-home --shell /usr/sbin/nologin media \
    && mkdir -p /work && chown media:media /work

WORKDIR /app/media
COPY --from=dependencies --chown=media:media /app/media/node_modules ./node_modules
# media/ includes .env.schema: varlock/auto-load (first import in src/main.ts)
# execs `varlock load`, which reads the schema from the working directory.
# Real values arrive from the container environment; no .env.local is baked.
COPY --chown=media:media media/ ./
COPY --chown=media:media convex/shared /app/convex/shared
# convex/shared files resolve their imports (zod, convex-helpers, convex)
# upward from /app/convex — link them to the media install.
RUN ln -s /app/media/node_modules /app/node_modules
# The repo root's package.json makes convex/shared ESM; without the same
# boundary here tsx loads it as CommonJS and barrel re-exports
# (convex/shared/tuning) lose their named exports.
RUN printf '{ "type": "module", "private": true }\n' > /app/package.json
USER media

ENV MEDIA_WORK_DIR=/work
CMD ["node_modules/.bin/tsx", "src/main.ts"]
