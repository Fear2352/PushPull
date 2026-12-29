# Create base image nginx:1.29-alpine
FROM nginx:1.29-alpine@sha256:5616878291a2eed594aee8db4dade5878cf7edcb475e59193904b198d9b830de AS base

# Install packages
RUN apk add --no-cache gettext su-exec

# Non-root user is created by default

# Prepare directories and give access to non-root user 
RUN chown nginx:nginx /var/run /var/cache/nginx

RUN mkdir -p /etc/nginx/certs \
    && chown nginx:nginx /etc/nginx/certs \
    && chmod 700 /etc/nginx/certs

# Remove default reverse proxy config
RUN rm /etc/nginx/conf.d/default.conf

# Copy main config
COPY nginx.conf /etc/nginx/

# Copy templates
COPY conf-templates/ /etc/nginx/conf-templates/

# Copy base entrypoint file
COPY entrypoints/entrypoint.base.sh /entrypoint.base.sh
RUN chmod 755 /entrypoint.base.sh


# -----------------------------------------------
# Create dev image (ssl files from binded volumes)
FROM base AS dev

# Copy dev entrypoint file
COPY entrypoints/entrypoint.dev.sh /entrypoint.dev.sh
RUN chmod 755 /entrypoint.dev.sh

# Run entrypoint as dev
USER root
ENTRYPOINT ["/entrypoint.dev.sh"]
CMD ["nginx", "-g", "daemon off;"]


# -----------------------------------------------
# Create prod image (ssl files in Docker secret)
FROM base AS prod

# Copy prod entrypoint file
COPY entrypoints/entrypoint.prod.sh /entrypoint.prod.sh
RUN chmod 755 /entrypoint.prod.sh

# Run entrypoint as prod
USER root
ENTRYPOINT ["/entrypoint.prod.sh"]
CMD ["nginx", "-g", "daemon off;"]