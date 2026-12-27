#!/usr/bin/env bash
#
# Open or update the release pull request from the pending changesets, if there
# are any. Only the Prepare release workflow runs this.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

branch=release

if ! compgen -G '.changeset/*.md' >/dev/null; then
    echo "There are no changesets to release"
    exit
fi

scripts/prepare-release.sh
version=$(node -p 'require("./package.json").version')
title="Release $version"
body="Merging this publishes $version. It is updated whenever \`main\` changes, which replaces any edits made here.

$(scripts/release-notes.sh "$version")"

git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git switch --force-create "$branch"
git add --all
git commit --message "$title"
git push --force origin "$branch"

number=$(gh pr list --head "$branch" --base main --state open --json number --jq '.[].number')
if [ -n "$number" ]; then
    gh pr edit "$number" --title "$title" --body "$body"
else
    gh pr create --head "$branch" --base main --title "$title" --body "$body"
fi

gh workflow run ci.yml --ref "$branch"
