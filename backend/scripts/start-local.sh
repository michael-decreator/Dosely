#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f backend/.env ] || { echo "Configure backend/.env first."; exit 1; }
echo "Building Dosely for this computer..."
(cd frontend && npm run build -- --config vite.shared.config.mjs)
cd backend
node --env-file-if-exists=.env -e 'if(process.env.DOSELY_PUBLIC_ORIGIN||process.env.DOSELY_SAAS==="1"||process.env.DOSELY_SAAS_PREVIEW==="1"){console.error("Shared host configured. Use start-shared.sh instead.");process.exit(1)}'
echo "Open http://localhost:4000 after the server starts."
DOSELY_LOCAL_APP=1 exec node --env-file-if-exists=.env server.js
