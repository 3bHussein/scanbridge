# Linux image for running the ScanBridge test suites (PHP + agent + browser SDK).
# NAPS2 is simulated by tests/fixtures/fake-naps2.js, so no scanner or NAPS2 install is needed.
#
#   docker compose run --rm test
#
FROM php:8.3-cli-bookworm

RUN apt-get update \
 && apt-get install -y --no-install-recommends git unzip ca-certificates curl gnupg libzip-dev \
 && docker-php-ext-install zip \
 && curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

WORKDIR /app
COPY composer.json ./
RUN composer install --no-interaction --no-progress --prefer-dist --no-scripts

COPY . .
RUN composer dump-autoload

# Run as an unprivileged user.
RUN useradd --create-home scanbridge && chown -R scanbridge /app
USER scanbridge

CMD ["sh", "-c", "composer test && composer analyse && cd agent && npm test && cd ../js && npm test && cd .. && php tools/generate-options-doc.php --check"]
