#!/usr/bin/env bash
#
# Prepare a release from the pending changesets: bump the version, add its
# section to CHANGELOG.md, and delete the changesets. Nothing is committed,
# tagged, or published.
#
#   pnpm prepare-release

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

read_version() {
    node -p 'require("./package.json").version'
}

previous=$(read_version)
# This fails if there are no changesets.
pnpm exec changeset version
version=$(read_version)

# Changesets that bump nothing are accepted by the command above.
if [ "$version" = "$previous" ]; then
    echo "error: no changeset bumps the version, which is still $version" >&2
    exit 1
fi

scripts/set-version.sh "$version"
