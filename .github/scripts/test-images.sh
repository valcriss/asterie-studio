#!/usr/bin/env bash
set -euo pipefail

export GITHUB_REPOSITORY_OWNER=Valcriss GITHUB_SHA=0123456789abcdef0123456789abcdef01234567
export GITHUB_EVENT_NAME=push GITHUB_REF_TYPE=tag
docker() { echo "$*"; }
export -f docker
script=.github/scripts/images.sh
check() {
  local output expected='' tag image ref
  output=$(bash "$script")
  for tag in "$@"; do
    for image in asterie-studio asterie-ops; do
      ref="ghcr.io/valcriss/$image:$tag"
      expected+="tag $image:local $ref"$'\n'"push --platform linux/amd64 $ref"$'\n'
    done
  done
  [[ "$output" == "${expected%$'\n'}" ]]
}
for tag in 1.2.3 v0.1.0 1.2.3-rc.1 v1.2.3-beta; do
  GITHUB_REF_NAME=$tag check "$GITHUB_SHA" "$tag"
done
for tag in latest 1.2 01.2.3 1.2.3-01 1.2.3-rc..1 '1.2.3+build' '1.2.3-a/b'; do
  if GITHUB_REF_NAME=$tag bash "$script" --check 2>/dev/null; then exit 1; fi
done
export GITHUB_REF_TYPE=branch GITHUB_REF=refs/heads/main
if bash "$script" --check; then exit 1; fi
GITHUB_EVENT_NAME=workflow_dispatch check "$GITHUB_SHA"
echo "Références GHCR vérifiées."
