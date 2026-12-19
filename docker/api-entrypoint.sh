#!/bin/sh
set -eu

echo "[mimicai] applying database migrations"
cd /app/packages/server
node ./node_modules/prisma/build/index.js migrate deploy

echo "[mimicai] starting api and console"
exec supervisord -c /etc/supervisord.conf
