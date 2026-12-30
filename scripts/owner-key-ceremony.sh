#!/usr/bin/env bash
# HUMAN ONLY. Runs the owner key ceremony with two FIDO2 security keys (R3.0 / R3.10 / SIG-03).
# Usage: scripts/owner-key-ceremony.sh <editor-id> <email> [key-dir]
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Usage: $0 <editor-id> <email> [key-dir]" >&2
  exit 2
fi

cd "$(dirname "$0")/.."
node scripts/owner-key-ceremony.ts --editor-id "$1" --email "$2" ${3:+--key-dir "$3"}
