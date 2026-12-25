#!/bin/sh
set -eu

echo "[mimicai] starting api and console"
exec supervisord -c /etc/supervisord.conf
