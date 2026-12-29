# Create base image postgres:18-alpine
FROM postgres:18-alpine@sha256:52098013b4b64a746626437d38afc03cabff6cdeb4d3d92e2342aa95f0ce56ea AS base

# Install packages
RUN apk add --no-cache gettext

# Copy templates
COPY conf-templates/ /conf-templates/

# Copy base entrypoint file
COPY entrypoints/entrypoint.base.sh /entrypoint.base.sh
RUN chmod +x /entrypoint.base.sh

# -----------------------------------------------
# Create dev image
FROM base AS dev

# Copy dev entrypoint file
COPY entrypoints/entrypoint.dev.sh /entrypoint.dev.sh
RUN chmod +x /entrypoint.dev.sh

# Run entrypoint as dev
USER root
ENTRYPOINT ["/entrypoint.dev.sh"]
CMD ["postgres"]


# -----------------------------------------------
# Create prod image
FROM base AS prod

# Copy prod entrypoint file
COPY entrypoints/entrypoint.prod.sh /entrypoint.prod.sh
RUN chmod +x /entrypoint.prod.sh

# Run entrypoint as prod
USER root
ENTRYPOINT ["/entrypoint.prod.sh"]
CMD ["postgres"]