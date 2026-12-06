FROM node:20-alpine AS base

# Use Alibaba Cloud mirror for faster downloads in China
RUN sed -i 's/dl-cdn.alpinelinux.org/mirrors.aliyun.com/g' /etc/apk/repositories

# Install PostgreSQL and utilities in the base image
RUN apk add --no-cache postgresql postgresql-contrib openrc su-exec netcat-openbsd supervisor

FROM base AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

COPY package.json package-lock.json* ./
COPY prisma ./prisma/
RUN npm ci

# Production-only tree, pruned of everything the standalone bundle already
# carries, that only the build needs, or that only a glibc host would load.
# Without this the runner would ship a second, larger copy of next alongside
# the traced one.
#
# @prisma/client is not imported anywhere at runtime: src/generated/prisma
# carries its own copy of the runtime. `@prisma/engines/libquery_engine` has to
# stay — the CLI writes through it during `migrate deploy` and fails with
# "Can't write to /app/node_modules/@prisma/engines" without it.
FROM base AS prod-deps
WORKDIR /app

COPY package.json package-lock.json* ./
COPY prisma ./prisma/
RUN npm ci --omit=dev \
    && rm -rf node_modules/@next \
              node_modules/@swc \
              node_modules/@img/sharp-libvips-linux-x64 \
              node_modules/@img/sharp-linux-x64 \
              node_modules/next \
              node_modules/typescript \
              node_modules/.bin/next \
              node_modules/@prisma/client \
              node_modules/prisma/prisma-client \
              node_modules/prisma/libquery_engine-linux-musl-openssl-3.0.x.so.node

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Set a dummy DATABASE_URL for prisma generate (doesn't need to be valid)
ARG DATABASE_URL=postgresql://dummy:dummy@localhost:5432/dummy?schema=public
ENV DATABASE_URL=${DATABASE_URL}

# Skip database initialization during build
ENV SKIP_DB_INIT=true

# Generate Prisma Client for Alpine Linux. The schema also lists `native` so
# host-side development keeps a glibc engine; that one is dead weight in this
# image, so drop it before tracing copies the directory into the standalone
# output.
RUN npx prisma generate \
    && rm -f src/generated/prisma/libquery_engine-debian-openssl-3.0.x.so.node

RUN npm run build

# Compile the long-running worker to plain CommonJS (Next standalone tracing
# does not include worker-only dependencies).
RUN npm run worker:build \
    # Tracing already dropped a copy of worker-dist into the standalone output;
    # the runner ships the freshly compiled one instead, so drop that copy.
    && rm -rf .next/standalone/worker-dist \
    # The worker's own copy of the generated client duplicates the one Next
    # traced into .next/standalone; point it at that copy instead.
    && rm -rf worker-dist/src/generated/prisma \
    && ln -s ../../../src/generated/prisma worker-dist/src/generated/prisma

FROM base AS runner
WORKDIR /app

ENV NODE_ENV=production

RUN mkdir -p /var/lib/postgresql/data \
    && chown -R postgres:postgres /var/lib/postgresql/data \
    && chmod 700 /var/lib/postgresql/data

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
# Worker-only packages that Next's tracing cannot see. Overlays the traced
# tree above, and carries the prisma CLI used by the entrypoint's migration.
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/worker-dist ./worker-dist

COPY --from=builder /app/docker/supervisord.conf /etc/supervisord.conf
COPY --from=builder /app/docker/worker-launcher.sh /usr/local/bin/worker-launcher.sh
COPY docker-entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/docker-entrypoint.sh /usr/local/bin/worker-launcher.sh

# The image runs `node` directly; npm, npx, corepack and yarn are build-time
# tools that would only add weight here.
RUN rm -rf /usr/local/lib/node_modules/npm \
           /usr/local/lib/node_modules/corepack \
           /opt/yarn-v1.22.22 \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx \
             /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Don't switch user here - let the entrypoint script handle it
# USER nextjs

EXPOSE 3000

ENV PORT=3000

ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["/usr/bin/supervisord", "-c", "/etc/supervisord.conf"]
