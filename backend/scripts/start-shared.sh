#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ ! -f backend/.env ]; then echo "Configure backend/.env first."; exit 1; fi
echo "Building Dosely for the shared HTTPS host..."
(cd frontend && npm run build -- --config vite.shared.config.mjs)
cd backend
# Load existing environment safely through Node; never source arbitrary .env contents.
node --env-file-if-exists=.env -e 'if(!process.env.DOSELY_PUBLIC_ORIGIN){console.error("Configure DOSELY_PUBLIC_ORIGIN before starting shared mode.");process.exit(1)}'
exec node --env-file-if-exists=.env server.js
