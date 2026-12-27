#!/usr/bin/env bash
#
# If the current commit changed the shared version, tag it and start the release
# workflow. Only the Prepare release workflow runs this.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

read_version() {
    git show "$1:package.json" | node -p 'JSON.parse(fs.readFileSync(0)).version'
}

version=$(read_version HEAD)
# Later commits must not release a version whose own commit failed CI.
if [ "$version" = "$(read_version HEAD^)" ]; then
    echo "This commit does not change the version, $version"
    exit
fi

if git rev-parse --quiet --verify "refs/tags/$version" >/dev/null; then
    echo "$version is already tagged"
    exit
fi

scripts/set-version.sh --check "$version"
scripts/release-notes.sh "$version" >/dev/null

git tag "$version"
git push origin "refs/tags/$version"
gh workflow run release.yml --ref "$version"
