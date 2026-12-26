#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f backend/.env ] && [ -f frontend/.env.local ] || { echo "Configure backend/.env and frontend/.env.local first."; exit 1; }
(cd frontend && npm run build -- --config vite.shared.config.mjs)
cd backend
DOSELY_SAAS=1 exec node --env-file-if-exists=.env server.js
