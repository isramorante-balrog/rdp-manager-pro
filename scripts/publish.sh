#!/usr/bin/env bash
# Adds installers to a release: publish.sh <tag> <folder>. Used by the release workflow.
set -euo pipefail
tag=$1 dir=$2 work=$(mktemp -d)
node scripts/release-notes.mjs "$tag" > "$work/notes.md"
# A release made on the website already exists by now and only needs its files and, if empty, its notes.
if body=$(gh release view "$tag" --json body --jq .body 2>/dev/null); then
  [ -n "$body" ] || gh release edit "$tag" --notes-file "$work/notes.md"
else
  gh release create "$tag" --title "RDP Manager Pro ${tag#v}" --notes-file "$work/notes.md"
fi
gh release upload "$tag" "$dir"/* --clobber
# The list goes last and keeps what other systems added before.
(cd "$dir" && sha256sum -- *) > "$work/new"
gh release download "$tag" --pattern SHA256SUMS.txt --dir "$work" 2>/dev/null || true
[ -f "$work/SHA256SUMS.txt" ] || touch "$work/SHA256SUMS.txt"
awk 'NR == FNR { seen[$2] = 1; print; next } !($2 in seen)' "$work/new" "$work/SHA256SUMS.txt" | sort -k2 > "$work/all"
mv "$work/all" "$work/SHA256SUMS.txt"
cat "$work/SHA256SUMS.txt"
gh release upload "$tag" "$work/SHA256SUMS.txt" --clobber
