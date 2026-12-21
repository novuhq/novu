FROM node:24.24.0-alpine3.24 AS dev_base
RUN apk add --no-cache g++ make py3-pip
ENV NX_DAEMON=false
# pnpm-workspace.yaml turns on the shared global virtual store for dev worktrees; images need node_modules inside the build tree.
ENV PNPM_CONFIG_VIRTUAL_STORE_TYPE=project

# Install global dependencies
RUN npm --no-update-notifier --no-fund --global install pm2@6.0.14 pnpm@11.28.2&& \
    pnpm --version

# Set non-root user
USER 1000
WORKDIR /usr/src/app

FROM dev_base AS dev
ARG PACKAGE_PATH

COPY --chown=1000:1000 ./meta .
COPY --chown=1000:1000 ./deps .
COPY --chown=1000:1000 ./pkg .

RUN --mount=type=cache,id=pnpm-store-api,target=/root/.pnpm-store \
 pnpm install --filter "novuhq" --filter "{${PACKAGE_PATH}}..."\
 --frozen-lockfile\
 --unsafe-perm

RUN NODE_ENV=production NX_DAEMON=false pnpm build:api

WORKDIR /usr/src/app/apps/api

RUN cp src/.example.env dist/.env
RUN cp src/.env.development dist/.env.development
RUN cp src/.env.production dist/.env.production
RUN rm -f dist/.env.test dist/.env.ci

WORKDIR /usr/src/app

# ------- DEPLOY ----------
FROM dev AS deploy

WORKDIR /usr/src/app
RUN pnpm --filter @novu/api-service deploy --legacy --prod /usr/src/deploy

# ------- PRODUCTION BUILD ----------
FROM node:24.24.0-alpine3.24 AS prod

ENV CI=true

RUN apk upgrade --no-cache && \
    apk add --no-cache --repository=https://dl-cdn.alpinelinux.org/alpine/edge/main --upgrade libcrypto3 libssl3 musl musl-utils && \
    npm --no-update-notifier --no-fund --global install pm2@6.0.14 && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# Set non-root user
USER 1000
WORKDIR /usr/src/app

# Flat node_modules from pnpm deploy (no symlinks, no hoisting issues)
COPY --chown=1000:1000 --from=deploy /usr/src/deploy .

# Built output (not included by pnpm deploy because dist is gitignored)
COPY --chown=1000:1000 --from=dev /usr/src/app/apps/api/dist ./dist

# The NestJS swagger plugin generates dist/metadata.js with hardcoded
# monorepo-relative paths (e.g. ../../../packages/shared/dist/...).
# These break in the flat pnpm-deploy layout. Rewrite them so they
# resolve against node_modules instead.
RUN if [ -f dist/metadata.js ]; then \
      sed -i \
        -e 's|../../../packages/shared/dist|../node_modules/@novu/shared/dist|g' \
        -e 's|../../../libs/application-generic/build|../node_modules/@novu/application-generic/build|g' \
        -e 's|../../../libs/dal/dist|../node_modules/@novu/dal/dist|g' \
        dist/metadata.js; \
    fi

ENV NEW_RELIC_NO_CONFIG_FILE=true

# New Relic keeps the path of every request as `request.uri`. These routes carry a credential in the path, the MCP
# connect redirect token and the CLI device code, so New Relic gets `:secret` in its place. The access log middleware
# uses the same pattern.
ENV NEW_RELIC_URL_OBFUSCATION_ENABLED=true
ENV NEW_RELIC_URL_OBFUSCATION_REGEX_PATTERN='(/agents/mcp/r/|/cli/device-sessions/)[^/]+'
ENV NEW_RELIC_URL_OBFUSCATION_REGEX_FLAGS=i
ENV NEW_RELIC_URL_OBFUSCATION_REGEX_REPLACEMENT='$1:secret'

ENTRYPOINT [ "sh", "-c", "pm2-runtime start dist/main.js -i max" ]
