#!/bin/sh
# Serve Wardline and the Brightwater partner on two origins, as two independent sites:
#   Wardline:   http://127.0.0.1:8080/
#   Brightwater: http://localhost:8081/
# Two host names keep each site's saved AI settings apart (see the runtime's byok.js).
set -e
cd "$(dirname "$0")/.."
SERVE=tools/agentify-website/scripts/serve_site.mjs
node "$SERVE" site --port 8080 &
WARD=$!
node "$SERVE" partner --port 8081 --open-as localhost &
PART=$!
trap 'kill $WARD $PART 2>/dev/null' INT TERM EXIT
echo "Wardline:    http://127.0.0.1:8080/"
echo "Brightwater: http://localhost:8081/"
wait
