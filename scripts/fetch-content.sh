#!/usr/bin/env bash
# Copies the data of the `content` branch into this checkout. Before the first automated brief there is no such branch.
# A network error must never look like a missing branch, because the build would then drop every brief on it.
set -euo pipefail
status=0
git ls-remote --exit-code --heads origin refs/heads/content > /dev/null || status=$?
if [ "$status" -eq 2 ]; then
  echo "No content branch yet"
  exit 0
fi
[ "$status" -eq 0 ]
git fetch --depth 1 origin refs/heads/content
git worktree add --detach "$RUNNER_TEMP/content-branch" FETCH_HEAD
node scripts/overlay-content.ts --from "$RUNNER_TEMP/content-branch"
