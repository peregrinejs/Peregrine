#!/usr/bin/env bash
#
# Print the id of an iPhone simulator that can run the iOS tests: one with the
# newest iOS version that the selected Xcode supports.
#
# Asking Xcode avoids naming a device, since runner images drop old ones. It
# also excludes simulators that only another installed Xcode can use.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

destinations=$(xcodebuild -showdestinations -scheme Peregrine)

id=$(perl -ne '
    last if /Ineligible destinations/;
    next unless /platform:iOS Simulator,.*\bid:([^,\s]+), OS:([\d.]+), name:iPhone/;
    my ($id, @os) = ($1, split /\./, $2);
    my $version = sprintf "%04d%04d%04d", map { $_ // 0 } @os[0..2];
    ($best, $best_id) = ($version, $id) if !defined $best || $version gt $best;
    END { print $best_id // "" }
' <<<"$destinations")

if [ -z "$id" ]; then
    echo "error: Xcode reports no available iPhone simulator" >&2
    echo "$destinations" >&2
    exit 1
fi

echo "$id"
