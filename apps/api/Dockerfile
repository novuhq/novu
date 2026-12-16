# Image for Novu Cloud and Enterprise self-hosted. Community: Dockerfile.community.
# Targets: prod (one process, Enterprise), prod-cluster (pm2, Cloud, the default).

ARG BASE_REGISTRY=cgr.dev/novu.co
ARG NODE_VERSION=24

# ------- BUILD ----------
FROM ${BASE_REGISTRY}/node:${NODE_VERSION}-dev AS build
ARG PACKAGE_PATH
ENV NX_DAEMON=false

# Toolchain for native addons (bcrypt).
USER root
RUN apk add --no-cache build-base libstdc++-dev python3 && \
    npm --no-update-notifier --no-fund --global install pnpm@11.28.2 && \
    pnpm --version

WORKDIR /usr/src/app

COPY ./meta .
COPY ./deps .
COPY ./pkg .

RUN pnpm install --filter "novuhq" --filter "{${PACKAGE_PATH}}..."\
 --frozen-lockfile\
 --unsafe-perm

RUN NODE_ENV=production NX_DAEMON=false pnpm build:api

WORKDIR /usr/src/app/apps/api

RUN cp src/.example.env dist/.env && \
    cp src/.env.development dist/.env.development && \
    cp src/.env.production dist/.env.production && \
    rm -f dist/.env.test dist/.env.ci

# The NestJS swagger plugin generates dist/metadata.js with monorepo-relative
# paths that break in the flat pnpm-deploy layout. Point them at node_modules.
RUN if [ -f dist/metadata.js ]; then \
      sed -i \
        -e 's|../../../packages/shared/dist|../node_modules/@novu/shared/dist|g' \
        -e 's|../../../libs/application-generic/build|../node_modules/@novu/application-generic/build|g' \
        -e 's|../../../libs/dal/dist|../node_modules/@novu/dal/dist|g' \
        dist/metadata.js; \
    fi

WORKDIR /usr/src/app

# Flat node_modules (no symlinks, no hoisting issues)
RUN pnpm --filter @novu/api-service deploy --legacy --prod /usr/src/deploy

# pm2 for the prod-cluster target: the runtime image has no npm.
RUN npm --no-update-notifier --no-fund --no-audit install --omit=dev --prefix /opt/pm2 pm2@6.0.14

# ------- PRODUCTION: SINGLE PROCESS ----------
FROM ${BASE_REGISTRY}/node:${NODE_VERSION}-slim AS prod

ENV CI=true
ENV NEW_RELIC_NO_CONFIG_FILE=true
# The default (the working directory) is read-only here.
ENV NEW_RELIC_LOG=/tmp/newrelic_agent.log

# New Relic keeps the path of every request as `request.uri`. These routes carry a credential in the path, the MCP
# connect redirect token and the CLI device code, so New Relic gets `:secret` in its place. The access log middleware
# uses the same pattern.
ENV NEW_RELIC_URL_OBFUSCATION_ENABLED=true
ENV NEW_RELIC_URL_OBFUSCATION_REGEX_PATTERN='(/agents/mcp/r/|/cli/device-sessions/)[^/]+'
ENV NEW_RELIC_URL_OBFUSCATION_REGEX_FLAGS=i
ENV NEW_RELIC_URL_OBFUSCATION_REGEX_REPLACEMENT='$1:secret'

# App files are owned by root, so the runtime user cannot change them.
USER root
WORKDIR /usr/src/app

COPY --chown=0:0 --from=build /usr/src/deploy .

# Built output (not included by pnpm deploy because dist is gitignored)
COPY --chown=0:0 --from=build /usr/src/app/apps/api/dist ./dist

# Health probe: ["CMD", "node", "healthcheck.mjs"]
COPY --chown=0:0 --from=build /usr/src/app/apps/api/healthcheck.mjs ./healthcheck.mjs

USER 65532:65532

ENTRYPOINT [ "node", "dist/main.js" ]

# ------- PRODUCTION: PM2 CLUSTER ----------
FROM prod AS prod-cluster

COPY --from=build /opt/pm2 /opt/pm2

ENV PM2_HOME=/tmp/.pm2
# pm2 runs `getconf` through a shell at start; without one it logs two errors.
ENV PIDUSAGE_SILENT=1

ENTRYPOINT [ "node", "/opt/pm2/node_modules/pm2/bin/pm2-runtime", "start", "dist/main.js", "-i", "max" ]
