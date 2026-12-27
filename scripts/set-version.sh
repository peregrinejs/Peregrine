#!/usr/bin/env bash
#
# Set, or check, the version shared by all Peregrine packages.
#
#   scripts/set-version.sh X.Y.Z          write the version
#   scripts/set-version.sh --check X.Y.Z  exit nonzero if any version differs
#
# Android has no version to write: it uses the release tag (GITHUB_REF_NAME).

set -euo pipefail

usage() {
    echo "usage: $0 [--check] X.Y.Z" >&2
    exit 2
}

check=false
if [ "${1-}" = "--check" ]; then
    check=true
    shift
fi

[ $# -eq 1 ] || usage
version=$1

number='(0|[1-9][0-9]*)'
if ! [[ $version =~ ^$number\.$number\.$number$ ]]; then
    echo "error: invalid version '$version': expected X.Y.Z" >&2
    exit 2
fi

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Each pattern captures the text before the version, and the version itself.
root_json=package.json
web_json=web/package.json
json_pattern='^(  "version": ")([^"]*)(?=")'
podspec=Peregrine.podspec
podspec_pattern='^(\s*spec\.version\s*=\s*")([^"]*)(?=")'

# Perl behaves the same on macOS and Linux, unlike sed -i.
read_version() {
    local found
    found=$(PATTERN=$2 perl -ne 'print "$2\n" if /$ENV{PATTERN}/' "$1")
    if [ -z "$found" ] || [ "$(wc -l <<<"$found")" -ne 1 ]; then
        echo "error: expected exactly one version in $1" >&2
        return 1
    fi
    echo "$found"
}

write_version() {
    PATTERN=$2 VERSION=$version perl -pi -e 's/$ENV{PATTERN}/$1$ENV{VERSION}/' "$1"
    echo "$1: $version"
}

# Read them all first, so that nothing is written if any file is not as expected.
root_version=$(read_version "$root_json" "$json_pattern")
web_version=$(read_version "$web_json" "$json_pattern")
podspec_version=$(read_version "$podspec" "$podspec_pattern")

if ! $check; then
    write_version "$root_json" "$json_pattern"
    write_version "$web_json" "$json_pattern"
    write_version "$podspec" "$podspec_pattern"
    exit
fi

status=0
check_version() {
    if [ "$2" = "$version" ]; then
        echo "$1: $2"
    else
        echo "error: $1 has version $2, expected $version" >&2
        status=1
    fi
}
check_version "$root_json" "$root_version"
check_version "$web_json" "$web_version"
check_version "$podspec" "$podspec_version"
exit $status
