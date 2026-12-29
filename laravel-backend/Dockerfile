# Create base image from php:8.3-fpm-alpine
FROM php:8.3-fpm-alpine@sha256:9158b5d619387f3aeb903281228edfce08cab963e1591158532cf0271d3e61cc AS base

# Install packages
RUN apk add --no-cache \
    postgresql-dev \
    oniguruma-dev \
    libxml2-dev \
    icu-dev \
    libzip-dev \
    zip \
    unzip \
    gettext \
    su-exec

RUN docker-php-ext-install \
    pdo \
    pdo_pgsql \
    mbstring \
    xml \
    bcmath \
    zip \
    intl \
    opcache

# Non-root user is created by default

# Copy php-fpm conf
COPY fpm-conf/php-fpm.conf /usr/local/etc/php-fpm.conf
COPY fpm-conf/www.conf /usr/local/etc/php-fpm.d/www.conf

WORKDIR /var/www/app

# Create directories
RUN mkdir -p storage bootstrap/cache

# -----------------------------------------------
# Create vendor
FROM composer@sha256:dc292c5c0f95f526b051d4c341bf08e7e2b18504c74625e3203d7f123050e318 AS vendor

WORKDIR /app

# Install dependencies
COPY app/composer.json app/composer.lock ./

# Install dependencies
RUN composer install --no-dev --optimize-autoloader --no-interaction --no-scripts


# -----------------------------------------------
# Create dev image
FROM base AS dev

# Get vendor from composer stage so the build works on a fresh clone.
# The anonymous volume in docker-compose.dev.yml preserves this at runtime
# even though the bind mount covers /var/www/app.
COPY --from=vendor /app/vendor ./vendor

# Copy app (vendor is in .dockerignore so it will not overwrite the above)
COPY app/ ./

# Install remaining dependencies
RUN php artisan package:discover

# Give access to non-root user
RUN chown -R www-data:www-data vendor storage bootstrap/cache \
    && chmod -R 775 vendor storage bootstrap/cache

# Copy dev entrypoint file + shared base
COPY entrypoints/entrypoint.base.sh /entrypoint.base.sh
COPY entrypoints/entrypoint.dev.sh /entrypoint.dev.sh
RUN chmod 755 /entrypoint.base.sh /entrypoint.dev.sh

# Run entrypoint as dev
USER root
ENTRYPOINT ["/entrypoint.dev.sh"]
CMD ["php-fpm", "-F", "-y", "/usr/local/etc/php-fpm.conf"]


# -----------------------------------------------
# Create prod image
FROM base AS prod

# fcgi for container healthcheck (Reaudit 1 M4). cgi-fcgi lets us probe
# PHP-FPM over the unix/tcp FastCGI socket without needing a separate
# HTTP server inside the container.
RUN apk add --no-cache fcgi

# Prod-only PHP config: disable opcache timestamp validation so PHP never
# stats source files at runtime (safe because the image is immutable in prod).
COPY php-ini/opcache.prod.ini /usr/local/etc/php/conf.d/opcache.prod.ini

# Copy only the necessary folders
COPY --from=vendor /app/vendor ./vendor
COPY app/app ./app
COPY app/config ./config
COPY app/routes ./routes
COPY app/public ./public
COPY app/bootstrap ./bootstrap
COPY app/artisan ./

# Install remaining dependencies
RUN php artisan package:discover

# Give access to non-root user
RUN chown -R www-data:www-data vendor storage bootstrap/cache \
    && chmod -R 775 vendor storage bootstrap/cache

# Copy prod entrypoint file + shared base
COPY entrypoints/entrypoint.base.sh /entrypoint.base.sh
COPY entrypoints/entrypoint.prod.sh /entrypoint.prod.sh
RUN chmod 755 /entrypoint.base.sh /entrypoint.prod.sh

# Run entrypoint as prod
USER root
ENTRYPOINT ["/entrypoint.prod.sh"]
CMD ["php-fpm", "-F", "-y", "/usr/local/etc/php-fpm.conf"]