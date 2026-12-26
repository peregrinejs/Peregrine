#!/usr/bin/env bash
#
# Print live=true if URL exists or live=false if it does not, as a GitHub
# Actions output. Any other response is an error, so that an outage is never
# mistaken for an unpublished version.

set -euo pipefail

url=$1
status=$(curl --silent --show-error --location --retry 3 --max-time 30 \
    --output /dev/null --write-out '%{http_code}' "$url")

case $status in
    200) echo "live=true" ;;
    404) echo "live=false" ;;
    *)
        echo "error: unexpected HTTP status $status from $url" >&2
        exit 1
        ;;
esac
