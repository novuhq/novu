FROM node:24.24.0-alpine3.24 AS dev_base
RUN apk --update --no-cache add curl g++ make py3-pip git
ENV NX_DAEMON=false
# pnpm-workspace.yaml turns on the shared global virtual store for dev worktrees; images need node_modules inside the build tree.
ENV PNPM_CONFIG_VIRTUAL_STORE_TYPE=project


RUN npm i pm2@6.0.14 -g
RUN npm --no-update-notifier --no-fund --global install pnpm@11.28.2
RUN pnpm --version


USER 1000
WORKDIR /usr/src/app

# ------- DEV BUILD ----------
FROM dev_base AS dev
ARG PACKAGE_PATH

COPY --chown=1000:1000 ./meta .
COPY --chown=1000:1000 ./deps .
COPY --chown=1000:1000 ./pkg .

RUN --mount=type=cache,id=pnpm-store-worker,target=/root/.pnpm-store \
 pnpm install --filter "novuhq" --filter "{${PACKAGE_PATH}}..."\
 --frozen-lockfile\
 --unsafe-perm\
 --reporter=silent

RUN NODE_ENV=production NX_DAEMON=false pnpm build:worker

WORKDIR /usr/src/app/apps/worker

RUN cp src/.example.env dist/.env
RUN cp src/.env.development dist/.env.development
RUN cp src/.env.production dist/.env.production
RUN rm -f dist/.env.test dist/.env.ci

WORKDIR /usr/src/app

# ------- DEPLOY ----------
FROM dev AS deploy

WORKDIR /usr/src/app
RUN pnpm --filter @novu/worker deploy --legacy --prod /usr/src/deploy

# ------- PRODUCTION BUILD ----------
FROM node:24.24.0-alpine3.24 AS prod

ENV CI=true

RUN apk upgrade --no-cache && \
    apk add --no-cache --repository=https://dl-cdn.alpinelinux.org/alpine/edge/main --upgrade libcrypto3 libssl3 musl musl-utils && \
    apk --no-cache add curl && \
    npm i pm2@6.0.14 -g && \
    rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

USER 1000
WORKDIR /usr/src/app

# Flat node_modules from pnpm deploy (no symlinks, no hoisting issues)
COPY --chown=1000:1000 --from=deploy /usr/src/deploy .

# Built output (not included by pnpm deploy because dist is gitignored)
COPY --chown=1000:1000 --from=dev /usr/src/app/apps/worker/dist ./dist

ENV NEW_RELIC_NO_CONFIG_FILE=true

ENTRYPOINT [ "sh", "-c", "pm2-runtime start dist/main.js -i max" ]
