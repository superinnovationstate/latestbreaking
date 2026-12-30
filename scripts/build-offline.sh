#!/usr/bin/env bash
# Zone 2 offline static press & Worker builder (F15/F16 / TEST-03):
# Builds dist/ inside an unprivileged, read-only, --network=none pinned Node container
# with zero secrets so no release build can make an outbound network call.
set -euo pipefail
IMAGE="node:26.15.1-bookworm-slim@sha256:4efb752c7d33702f7c9411ee09342c53b41dacc97fa06620593b20c33521bc7c"
out_dir="$(mktemp -d)"
trap 'rm -rf "$out_dir"' EXIT
chmod 777 "$out_dir"
docker pull --quiet "$IMAGE" > /dev/null
docker run --rm \
  --network none --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m \
  --volume "$PWD:/repo:ro" --volume "$out_dir:/out" --workdir /repo \
  -e LB_OUT_DIR=/out/dist \
  -e "INDEXNOW_API_KEY=${INDEXNOW_API_KEY:-}" \
  -e "SOURCE_COMMIT=${SOURCE_COMMIT:-}" \
  "$IMAGE" sh -eu -c 'node packages/compiler/src/cli.ts && node scripts/build-worker.ts'
rm -rf dist
cp -R "$out_dir/dist" dist
