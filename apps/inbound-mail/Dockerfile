# Image for Novu Cloud and Enterprise self-hosted.

ARG BASE_REGISTRY=cgr.dev/novu.co
ARG NODE_VERSION=24

FROM ${BASE_REGISTRY}/node:${NODE_VERSION}-slim AS runtime

# ------- BUILD ----------
FROM ${BASE_REGISTRY}/node:${NODE_VERSION}-dev AS build
ARG PACKAGE_PATH
ENV NX_DAEMON=false

# Toolchain for native addons.
USER root
RUN apk add --no-cache build-base libstdc++-dev python3 libcap-utils && \
    npm --no-update-notifier --no-fund --global install pnpm@11.28.2 && \
    pnpm --version

WORKDIR /usr/src/app

COPY ./meta .
COPY ./deps .
COPY ./pkg .

RUN pnpm install --filter "novuhq" --filter "{${PACKAGE_PATH}}..."\
 --frozen-lockfile\
 --unsafe-perm\
 --reporter=silent

RUN NODE_ENV=production pnpm build:inbound-mail

WORKDIR /usr/src/app/apps/inbound-mail

RUN cp src/.env.development dist/src/.env.development && \
    cp src/.env.production dist/src/.env.production && \
    cp -r src/python dist/src/python

WORKDIR /usr/src/app

# Flat node_modules (no symlinks, no hoisting issues)
RUN pnpm --filter @novu/inbound-mail deploy --legacy --prod /usr/src/deploy

# The runtime image has no npm.
RUN npm --no-update-notifier --no-fund --no-audit install --omit=dev --prefix /opt/pm2 pm2@6.0.14

# Allow the non-root runtime user to bind to privileged ports (SMTP :25).
# The runtime image has no setcap, so its node binary gets the capability here.
RUN --mount=type=bind,from=runtime,source=/usr/bin,target=/runtime-bin \
    cp -L /runtime-bin/node /opt/node && \
    setcap 'cap_net_bind_service=+ep' /opt/node && \
    getcap /opt/node | grep -q cap_net_bind_service

# Python runs the SPF and DKIM checks (src/python). The runtime image has no
# package manager, so apk installs it here into a folder seeded with the
# runtime's package database; the prod stage copies that folder over /.
ARG PYTHON_PACKAGE=python-3.13
RUN --mount=type=bind,from=runtime,source=/,target=/runtime \
    mkdir -p /opt/python-root/etc /opt/python-root/usr/lib /opt/python-root/var/cache/apk && \
    cp -a /runtime/etc/apk /opt/python-root/etc/apk && \
    cp -a /runtime/usr/lib/apk /opt/python-root/usr/lib/apk && \
    ln -s usr/lib /opt/python-root/lib && \
    apk add --root /opt/python-root --no-cache --no-scripts "${PYTHON_PACKAGE}" && \
    rm -rf /opt/python-root/lib /opt/python-root/proc /opt/python-root/var/cache && \
    test -x /opt/python-root/usr/bin/python3

# The server spools incoming mail to .tmp, the app's only writable folder.
RUN mkdir /opt/mail-spool

# ------- PRODUCTION BUILD ----------
FROM runtime AS prod

ENV CI=true
ENV NEW_RELIC_NO_CONFIG_FILE=true
# The default (the working directory) is read-only here.
ENV NEW_RELIC_LOG=/tmp/newrelic_agent.log
ENV PM2_HOME=/tmp/.pm2
# pm2 runs `getconf` through a shell at start; without one it logs two errors.
ENV PIDUSAGE_SILENT=1

COPY --from=build /opt/python-root/ /
COPY --from=build /opt/node /usr/bin/node
COPY --from=build /opt/pm2 /opt/pm2

# App files are owned by root, so the runtime user cannot change them.
USER root
WORKDIR /usr/src/app

COPY --chown=0:0 --from=build /usr/src/deploy .

# Built output (not included by pnpm deploy because dist is gitignored)
COPY --chown=0:0 --from=build /usr/src/app/apps/inbound-mail/dist ./dist

COPY --chown=65532:65532 --from=build /opt/mail-spool ./.tmp

USER 65532:65532

ENTRYPOINT [ "node", "/opt/pm2/node_modules/pm2/bin/pm2-runtime", "start", "dist/src/main.js" ]
