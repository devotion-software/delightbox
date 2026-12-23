# syntax=docker/dockerfile:1
# Production image. Coolify builds this with the "Dockerfile" build pack.

# --- Build -------------------------------------------------------------------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY . .
# Optional: with these set, the build uploads source maps to Sentry (and deletes them from
# ./build). The token is a build secret, mounted for this step only, so it stays out of the
# image and its history (docker build --secret id=SENTRY_AUTH_TOKEN,env=SENTRY_AUTH_TOKEN, or
# Coolify's build secrets). Coolify passes SOURCE_COMMIT, which names the release.
ARG SENTRY_ORG
ARG SENTRY_PROJECT
ARG SOURCE_COMMIT
# SvelteKit validates src/env.ts during the build. These variables are read when the app
# starts, not baked in, so a placeholder satisfies the build; Coolify supplies real values.
RUN --mount=type=secret,id=SENTRY_AUTH_TOKEN,env=SENTRY_AUTH_TOKEN \
    DATABASE_URL=mysql://build-placeholder/none ORIGIN=https://build.invalid \
    BETTER_AUTH_SECRET=build-placeholder-not-used-at-runtime-000 \
    S3_ENDPOINT=https://build.invalid S3_ACCESS_KEY_ID=build S3_SECRET_ACCESS_KEY=build \
    S3_BUCKET_PHOTOS=build S3_BUCKET_BACKUP=build npm run build && npm prune --omit=dev

# --- Run ---------------------------------------------------------------------
FROM node:24-alpine
ENV NODE_ENV=production PORT=3000
WORKDIR /app

COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY drizzle ./drizzle
COPY scripts/migrate.js scripts/invite.js scripts/storage-setup.js scripts/remake-previews.js scripts/start.sh ./scripts/

USER node
EXPOSE 3000

# Coolify's own health check replaces this; it is here for plain `docker run`.
# busybox wget ships with Alpine, which Coolify's HTTP check also needs.
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:3000/api/v1/health || exit 1

CMD ["sh", "scripts/start.sh"]
