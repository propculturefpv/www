#!/bin/bash
#
# Deploys origin/main, or refuses. Never deploys anything else.
#
# The trap this exists for: ~/Code/propculture sits on a DETACHED commit
# rather than on the main branch, because the main branch itself is checked
# out in one of the worktrees under ~/Code/worktrees/propculture. So merging a
# pull request on GitHub does not move that checkout, and `npm run deploy`
# there faithfully rebuilds whatever commit it was last left on. On
# 2026-11-23 that published a tree three merges old and took a whole feature
# off the live site, twice, with the deploy reporting success both times and
# nothing anywhere going red.
#
# The deploy's own output cannot tell you which tree it built, so the check
# has to happen before the build rather than after it.
#
# Two refusals rather than a fix, because both cases mean the person running
# this wants something other than what it does:
#
#   - Uncommitted changes. They would not be deployed, and moving the
#     checkout would refuse anyway. Better to say so than to half-do it.
#   - Sitting on a feature branch. Deploying main from there would leave the
#     branch behind and the checkout detached, which is a surprising thing to
#     have happen to the tree you are working in.
#
# A checkout already on main is fast-forwarded instead of detached, so this
# is safe to run from the worktree that holds the branch.

set -eu

cd "$(dirname "$0")/.."

branch=$(git rev-parse --abbrev-ref HEAD)

if [ "$branch" != "HEAD" ] && [ "$branch" != "main" ]; then
    echo "Refusing: this checkout is on '$branch', and deploying main from here" >&2
    echo "would leave that branch behind. Run it from the deploy checkout" >&2
    echo "(~/Code/propculture) or from the worktree holding main." >&2
    exit 1
fi

if [ -n "$(git status --porcelain)" ]; then
    echo "Refusing: there are uncommitted changes here, and they are not what" >&2
    echo "would be deployed. Commit them, or deploy from a clean checkout." >&2
    git status --short >&2
    exit 1
fi

before=$(git rev-parse --short HEAD)

# The SSH remote goes through the 1Password agent, which is locked often
# enough that a deploy script depending on it would be a deploy script that
# works most days. A locked agent fails fast with "agent refused operation"
# rather than hanging, so fall back to the same repository over HTTPS, where
# the gh credential helper answers instead.
target="origin/main"
if ! git fetch origin; then
    https_url=$(git remote get-url origin | sed \
        -e 's#^git@ssh\.github\.com:#https://github.com/#' \
        -e 's#^git@github\.com:#https://github.com/#' \
        -e 's#^ssh://git@ssh\.github\.com/#https://github.com/#' \
        -e 's#^ssh://git@github\.com/#https://github.com/#')
    case "$https_url" in
        https://*) ;;
        *)
            echo "Refusing: cannot fetch, and '$https_url' is not an HTTPS URL to retry." >&2
            exit 1
            ;;
    esac
    echo
    echo "SSH fetch failed. Retrying over HTTPS: $https_url" >&2
    if ! git fetch "$https_url" main; then
        echo "Refusing: cannot fetch main over SSH or HTTPS. Not deploying a tree" >&2
        echo "that might be stale, which is the whole point of this script." >&2
        exit 1
    fi
    target="FETCH_HEAD"
fi

if [ "$branch" = "main" ]; then
    git merge --ff-only "$target"
else
    git checkout --detach "$target"
fi

after=$(git rev-parse --short HEAD)
if [ "$before" = "$after" ]; then
    echo "Already on origin/main: $(git log --oneline -1)"
else
    echo "Moved $before -> $(git log --oneline -1)"
fi

npm run deploy

echo
echo "Deployed $(git rev-parse --short HEAD). Check a URL that only the new"
echo "build has, because a deploy of the wrong tree looks exactly like this one."
