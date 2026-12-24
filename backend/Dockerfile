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

# 4) runtime
FROM base AS runtime
ENV NODE_ENV=production PORT=3000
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
