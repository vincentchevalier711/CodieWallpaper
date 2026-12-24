#!/bin/sh
# On Linux: builds the Windows installer into dist/ (needs Node.js 22.12+ and wine).
set -e
cd "$(dirname "$0")"
command -v wine >/dev/null || { echo "wine is required to build the Windows installer on Linux." >&2; exit 1; }
npm ci
npm run dist -- --win
