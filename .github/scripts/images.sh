#!/usr/bin/env bash
set -euo pipefail

tags=("$GITHUB_SHA")
if [[ "$GITHUB_REF_TYPE" == tag ]]; then
  number='(0|[1-9][0-9]*)'
  identifier="($number|[0-9]*[A-Za-z-][0-9A-Za-z-]*)"
  version="^v?$number\.$number\.$number(-$identifier(\.$identifier)*)?$"
  if [[ ! "$GITHUB_REF_NAME" =~ $version || ${#GITHUB_REF_NAME} -gt 128 ]]; then
    echo "Tag de version incompatible avec SemVer ou GHCR." >&2
    exit 1
  fi
  tags+=("$GITHUB_REF_NAME")
elif [[ "$GITHUB_REF" != refs/heads/main || "$GITHUB_EVENT_NAME" != workflow_dispatch ]]; then
  exit 1
fi
if [[ ${1:-} == --check ]]; then exit 0; fi

for tag in "${tags[@]}"; do
  for image in asterie-studio asterie-ops; do
    ref="ghcr.io/${GITHUB_REPOSITORY_OWNER,,}/$image:$tag"
    docker tag "$image:local" "$ref"
    docker push --platform linux/amd64 "$ref"
  done
done
