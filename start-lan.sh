#!/usr/bin/env sh
cd "$(dirname "$0")"
HARBOR_HOST=0.0.0.0 exec node server.mjs
