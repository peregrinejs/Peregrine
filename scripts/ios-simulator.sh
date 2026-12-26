#!/usr/bin/env bash
#
# Print the id of an iPhone simulator that can run the iOS tests: one with the
# newest iOS version that the selected Xcode supports.
#
# Asking Xcode avoids naming a device, since runner images drop old ones. It
# also excludes simulators that only another installed Xcode can use.
#
# On a slow machine, Xcode can answer before its simulators have loaded, and list
# only placeholders. Keep asking until one appears, for about three minutes.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

timeout=180

# Start CoreSimulator, so that Xcode is less likely to answer too early.
xcrun simctl list devices >/dev/null || true

while true; do
    destinations=$(xcodebuild -showdestinations -scheme Peregrine)

    id=$(perl -ne '
        last if /Ineligible destinations/;
        next unless /platform:iOS Simulator,.*\bid:([^,\s]+), OS:([\d.]+), name:iPhone/;
        my ($id, @os) = ($1, split /\./, $2);
        my $version = sprintf "%04d%04d%04d", map { $_ // 0 } @os[0..2];
        ($best, $best_id) = ($version, $id) if !defined $best || $version gt $best;
        END { print $best_id // "" }
    ' <<<"$destinations")

    if [ -n "$id" ]; then
        echo "$id"
        exit
    fi

    if [ "$SECONDS" -ge "$timeout" ]; then
        echo "error: Xcode reports no available iPhone simulator after $SECONDS seconds" >&2
        echo "$destinations" >&2
        exit 1
    fi

    echo "Xcode reports no available iPhone simulator yet; retrying" >&2
    sleep 5
done
