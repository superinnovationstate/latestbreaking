#!/usr/bin/env bash
# Runs scripts/newsroom-parse.ts on untrusted documents: no network, no secret, 512 MB, 30 seconds, and nothing to
# write to but one directory. Usage: bash scripts/in-container.sh <sources|releases|pack> <input dir> <output file>
set -euo pipefail
IMAGE="node:26.15.1-bookworm-slim@sha256:4efb752c7d33702f7c9411ee09342c53b41dacc97fa06620593b20c33521bc7c"
input="$(realpath "$2")"
output_dir="$(mktemp -d)"
chmod 777 "$output_dir"
docker pull --quiet "$IMAGE" > /dev/null
timeout --kill-after=5 30 docker run --rm \
  --network none --memory 512m --memory-swap 512m --cpus 1 --pids-limit 64 \
  --read-only --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 \
  --volume "$PWD:/repo:ro" --volume "$input:/in:ro" --volume "$output_dir:/out" --workdir /repo \
  "$IMAGE" node scripts/newsroom-parse.ts "$1" /in /out/result.json
# The result is data. A file that is too large is refused before anything reads it.
size="$(stat --format=%s "$output_dir/result.json")"
[ "$size" -le 20000000 ]
mkdir -p "$(dirname "$3")"
cp "$output_dir/result.json" "$3"
