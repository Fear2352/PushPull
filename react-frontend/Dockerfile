# Create base image from node:24-bookworm
FROM node:24-bookworm@sha256:33cf7f057918860b043c307751ef621d74ac96f875b79b6724dcebf2dfd0db6d AS base

# Pull Debian security patches for the base (RT-21, 2026-04-19): the
# node:24-bookworm image ships a fat Debian rootfs with imagemagick /
# libgdk-pixbuf / libtiff / openssl etc. pre-installed, and upstream
# debian-security lags the node image rebuild cadence. Apt-upgrade at
# build time pulls the latest deb12uN patches without waiting for a
# new base digest. Then install our own additions.
RUN apt-get update && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
    gettext \
    gosu \
    && rm -rf /var/lib/apt/lists/*

# Non-root user is created by default

WORKDIR /app

# Set server env vars
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

# -----------------------------------------------
# Create nextjs standalone builder
FROM base AS builder

# Set production environment
ENV NODE_ENV=production

# Build-time public API URL — baked into the client bundle (lib/api/apiConfig.ts
# reads process.env.NEXT_PUBLIC_API_URL). Without this ARG the prod build falls
# back to http://localhost:8000/api and every browser hits its own machine.
# Provided by setup-config/prod/docker-compose.prod.yml build.args.
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

# Copy app
COPY app/ ./

# Install dependencies without dev dependencies
RUN npm ci --omit=dev

# Build app
RUN npm run build


# -----------------------------------------------
# Create dev image
FROM base AS dev

# Set dev environment
ENV NODE_ENV=development

# Copy app
COPY app/ ./

# Give access to non-root user
RUN chown -R node:node /app

# Copy dev entrypoint file
COPY entrypoints/entrypoint.dev.sh /entrypoint.dev.sh
RUN chmod 755 /entrypoint.dev.sh

# Run entrypoint as dev
USER root
ENTRYPOINT ["/entrypoint.dev.sh"]
CMD ["npm", "run", "dev"]


# -----------------------------------------------
# Slim prod base (Reaudit 1 L-IN5). Full bookworm is ~1.65 GB uncompressed;
# slim halves that. We install only the single runtime dep we need (gosu)
# and skip gettext — it's only used by nginx templating, not the frontend.
FROM node:24-bookworm-slim@sha256:879b21aec4a1ad820c27ccd565e7c7ed955f24b92e6694556154f251e4bdb240 AS prod-base

# Pull Debian security patches for the prod base (RT-21, 2026-04-19) —
# same rationale as the dev base above. Slim base has a much smaller
# package footprint, but the same upgrade line keeps openssl / libssl
# / openssh-client at the latest debian-security version regardless of
# when the node image was last republished.
RUN apt-get update && apt-get upgrade -y \
    && apt-get install -y --no-install-recommends \
    gosu \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

# -----------------------------------------------
# Create prod image
FROM prod-base AS prod

# Set production environment
ENV NODE_ENV=production

# Copy only necessary folders from builder
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

# Give access to non-root user
RUN chown -R node:node /app

# Copy prod entrypoint file
COPY entrypoints/entrypoint.prod.sh /entrypoint.prod.sh
RUN chmod 755 /entrypoint.prod.sh

# Run entrypoint as prod
USER root
ENTRYPOINT ["/entrypoint.prod.sh"]
CMD ["node", "server.js"]