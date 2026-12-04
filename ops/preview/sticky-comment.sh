#!/usr/bin/env bash
# Creates or edits the one preview comment on a PR. It is found by its marker,
# so every run updates the same comment and the PR never collects a second one.
#
#   sticky-comment.sh <body-file> [--only-if-exists]
#
# Needs GH_TOKEN, REPO (owner/name) and PR (number) in the environment.
set -euo pipefail

marker='<!-- rms-preview -->'
body_file="$1"
only_if_exists="${2:-}"

id=$(gh api --paginate "repos/$REPO/issues/$PR/comments?per_page=100" \
  --jq ".[] | select(.body | contains(\"$marker\")) | .id" | head -n 1)

if [ -z "$id" ]; then
  if [ "$only_if_exists" = "--only-if-exists" ]; then
    echo "No preview comment yet; nothing to update."
    exit 0
  fi
  gh api -X POST "repos/$REPO/issues/$PR/comments" -F "body=@$body_file" >/dev/null
else
  gh api -X PATCH "repos/$REPO/issues/comments/$id" -F "body=@$body_file" >/dev/null
fi
