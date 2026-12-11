#!/bin/bash
set -e
pnpm install --frozen-lockfile
node artifacts/api-server/scripts/migrate-biometric-mappings.mjs
node artifacts/api-server/scripts/migrate-lead-assignment-identity.mjs
node artifacts/api-server/scripts/migrate-lead-assignment-events.mjs
