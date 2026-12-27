# FamilyGuard API. Multi-stage: build with dev dependencies, ship with production dependencies only.
# NOTE: written on a machine without Docker, so this file has not been built yet. CI builds it on every push.

FROM node:22-bookworm-slim AS base
# apt-get upgrade picks up Debian security fixes published after the base image was built (the CI Trivy scan fails on fixable HIGH/CRITICAL).
RUN apt-get update && apt-get upgrade -y --no-install-recommends && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# 1) all dependencies + compile
FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# 2) one-off job image: applies database migrations (needs the Prisma CLI, which is a dev dependency)
FROM build AS migrate
ENV NODE_ENV=production
CMD ["npx", "prisma", "migrate", "deploy"]

# 2b) Fly.io image: the app plus the Prisma CLI, so the platform's release command can run migrations inside the same image
# (Fly has no separate migration image). It keeps dev dependencies, so it is bigger and is NOT the image CI scans; the
# `runtime` stage below stays the strict one for platforms that can run the `migrate` image as a separate job.
FROM build AS fly
ENV NODE_ENV=production PORT=3000
# videos and pictures staff upload; mount a persistent volume here (MEDIA_DIR)
RUN mkdir -p media && chown node:node media
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]

# 3) production dependencies only
FROM base AS prod-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY prisma ./prisma
# the generated Prisma client lives in node_modules/.prisma and is produced in the build stage
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma

# 3b) speech to text for videos and recordings, with its model inside, so nothing is downloaded while the server runs
FROM base AS speech
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv && rm -rf /var/lib/apt/lists/*
# av 17 and later no longer work with this faster-whisper
RUN python3 -m venv /opt/speech && /opt/speech/bin/pip install --no-cache-dir faster-whisper==1.2.1 "av<17" pillow
# plain HTTPS and three tries: the chunked (xet) download has broken off part way
RUN for i in 1 2 3; do HF_HUB_DISABLE_XET=1 /opt/speech/bin/python -c "from faster_whisper import download_model; download_model('base', output_dir='/opt/speech/model')" && break; [ $i = 3 ] && exit 1; sleep 10; done
# not used at run time, and the old setuptools a new venv brings fails the image scan
RUN /opt/speech/bin/pip uninstall -y setuptools pip

# 4) runtime
FROM base AS runtime
ENV NODE_ENV=production PORT=3000
# transcripts (scripts/transcribe.py); setting WHISPER_PYTHON to nothing turns them off
ENV WHISPER_PYTHON=/opt/speech/bin/python WHISPER_MODEL=/opt/speech/model HF_HUB_OFFLINE=1
RUN apt-get update && apt-get install -y --no-install-recommends python3 && rm -rf /var/lib/apt/lists/*
COPY --from=speech /opt/speech /opt/speech
COPY scripts/transcribe.py ./scripts/
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# The runtime only runs `node`. Drop the package managers bundled in the base image: they are not needed, and their
# bundled libraries (tar, cross-spawn, ...) otherwise show up as vulnerabilities in the image scan.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
RUN mkdir -p media && chown node:node media
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
