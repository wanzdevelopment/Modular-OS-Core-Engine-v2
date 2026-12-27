FROM php:8.4-cli-alpine

RUN apk add --no-cache \
    curl \
    unzip \
    oniguruma \
    libpq \
    && apk add --no-cache --virtual .build-deps \
    oniguruma-dev \
    postgresql-dev \
    linux-headers \
    $PHPIZE_DEPS \
    && docker-php-ext-install pdo_mysql pdo_pgsql mbstring pcntl bcmath sockets \
    && pecl install redis \
    && docker-php-ext-enable redis \
    && apk del .build-deps

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
COPY --from=ghcr.io/roadrunner-server/roadrunner:2025.1.15 /usr/bin/rr /usr/local/bin/rr

WORKDIR /var/www/html

COPY core/kernel/composer.json core/kernel/composer.lock ./
RUN composer install --no-dev --no-scripts --prefer-dist --no-interaction

COPY core/kernel ./
COPY core/extensions ./core/extensions

RUN composer dump-autoload --optimize --no-dev \
    && chmod +x /usr/local/bin/rr \
    && chown -R www-data:www-data /var/www/html/storage /var/www/html/bootstrap/cache

USER www-data
EXPOSE 8000

CMD ["php", "artisan", "octane:start", "--server=roadrunner", "--host=0.0.0.0", "--port=8000", "--rpc-host=127.0.0.1"]
