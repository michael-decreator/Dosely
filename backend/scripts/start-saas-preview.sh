#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f backend/.env ] && [ -f frontend/.env.local ] || { echo "Configure backend/.env and frontend/.env.local for a separate staging Supabase project first."; exit 1; }
echo "Building Dosely SaaS preview (local only)..."
(cd frontend && npm run build -- --config vite.shared.config.mjs)
cd backend
echo "Open http://localhost:4000. Preview data never replaces legacy inventory."
DOSELY_SAAS_PREVIEW=1 exec node --env-file-if-exists=.env server.js
