#!/usr/bin/env bash
#
# Print which platforms CI must verify, as GitHub Actions outputs.
#
#   scripts/changed-platforms.sh [BASE]
#
# Compares BASE with HEAD. Without a usable BASE, every platform is verified.

set -euo pipefail

base=${1-}
ios=false
web=false
android=false

if [ -n "$base" ] && git rev-parse --quiet --verify "$base^{commit}" >/dev/null; then
    files=$(git diff --name-only --no-renames "$base" HEAD)
else
    files=unknown
fi

while IFS= read -r file; do
    case $file in
        '') ;;
        ios/* | Package.swift | Peregrine.podspec) ios=true ;;
        web/*) web=true ;;
        android/*) android=true ;;
        *.md | LICENSE) ;;
        # Shared files, such as workflows and scripts, and anything unrecognized.
        *) ios=true web=true android=true ;;
    esac
done <<<"$files"

echo "ios=$ios"
echo "web=$web"
echo "android=$android"
