#!/usr/bin/env bash
#
# Print a version's section of CHANGELOG.md, or fail if it has none.
#
#   scripts/release-notes.sh X.Y.Z

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# GitHub shows line breaks in release notes, so wrapped lines are joined.
VERSION=$1 perl -0777 -ne '
    /^## \Q$ENV{VERSION}\E\n(.*?)(?=^## |\z)/ms or exit 1;
    $_ = $1;
    s/^\s+|\s+$//g;
    s/(\S)\n *(?=[^\s*#-])/$1 /g;
    length or exit 1;
    print "$_\n";
' CHANGELOG.md || {
    echo "error: CHANGELOG.md has no notes for $1" >&2
    exit 1
}
