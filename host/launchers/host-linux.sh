#!/usr/bin/env bash
DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [[ -x "$DIR/../bin/node" ]]; then
  exec "$DIR/../bin/node" "$DIR/../host.js" "$@"
fi
exec node "$DIR/../host.js" "$@"
