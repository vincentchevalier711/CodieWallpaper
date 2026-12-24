#!/bin/sh
# On Linux: builds the AppImage into dist/ (needs Node.js 22.12+).
set -e
cd "$(dirname "$0")"
npm ci
npm run dist -- --linux AppImage
