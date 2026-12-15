#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "$0")" && pwd)"
branch=previews
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

git -C "$dir" init -q
git -C "$dir" config user.name "github-actions[bot]"
git -C "$dir" config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git -C "$dir" remote add origin "https://x-access-token:$GH_TOKEN@github.com/$REPO.git"

live=$("$script_dir/retry.sh" gh pr list --repo "$REPO" --state open --label preview --limit 500 --json number --jq '.[].number')

for attempt in 1 2 3 4 5; do
  git -C "$dir" fetch -q --depth 1 origin "$branch" || exit 0
  git -C "$dir" checkout -q -f -B "$branch" FETCH_HEAD

  removed=()
  shopt -s nullglob
  for path in "$dir"/pr-*.json; do
    file=$(basename "$path")
    pr="${file#pr-}"
    pr="${pr%.json}"
    if ! printf '%s\n' "$live" | grep -qx "$pr"; then
      git -C "$dir" rm -q "$file"
      removed+=("pr-$pr")
    fi
  done
  shopt -u nullglob

  git -C "$dir" diff --cached --quiet && exit 0
  git -C "$dir" commit -q -m "preview reconcile: removed ${removed[*]}"
  git -C "$dir" push -q origin "$branch" && exit 0
  sleep $((attempt * 2))
done

exit 1
