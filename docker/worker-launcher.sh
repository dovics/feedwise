#!/bin/sh
if [ "$WORKER_ENABLED" = "false" ]; then
  exec sleep infinity
fi
export SKIP_DB_INIT=true
exec node /app/worker-dist/worker/index.js
