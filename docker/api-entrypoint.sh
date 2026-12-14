#!/bin/sh
set -eu

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "[mimicai] applying database migrations"
  cd /app/packages/server
  node ./node_modules/prisma/build/index.js migrate deploy
else
  echo "[mimicai] skipping database migrations"
fi

echo "[mimicai] starting api and console"
exec supervisord -c /etc/supervisord.conf
