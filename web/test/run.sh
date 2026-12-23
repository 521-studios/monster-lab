#!/bin/sh
# `npm test`, cheap by default (after the 2026-11-10 ares OOMs; from
# encounter-builder-web #136): one run at a time per checkout, 2 workers, a 2 GB
# heap per worker. `npm test -- <file>...` runs just those files.
if command -v flock >/dev/null; then
  exec 9>node_modules/.test.lock
  flock -w 600 9 || { echo 'npm test: another run in this checkout held the lock for 10 min' >&2; exit 1; }
fi
# shellcheck disable=SC2046 # test paths have no spaces
[ "$#" -gt 0 ] || set -- $(find src -name '*.test.js' -o -name '*.test.jsx')
[ "$#" -gt 0 ] || { echo 'npm test: no *.test.js(x) files under src/' >&2; exit 1; }
# *.test.jsx render components with react-dom/server; the loader compiles .jsx.
NODE_OPTIONS="--max-old-space-size=2048 ${NODE_OPTIONS:-}" exec node --import ./test/jsx-loader.mjs --test --test-concurrency=2 "$@"
