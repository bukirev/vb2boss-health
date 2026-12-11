#!/usr/bin/env bash
set -euo pipefail

base=${VB2BOSS_HEALTH_TIMER_DIR:-"$HOME/.local/share/vb2boss-health-timer"}
cd "$base"
exec 9>timer.lock
flock -n 9 || exit 0

export GIT_SSH_COMMAND="ssh -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -i '$base/deploy-key' -o UserKnownHostsFile='$base/known_hosts'"
export GIT_AUTHOR_NAME="VB2BOSS Health Timer"
export GIT_AUTHOR_EMAIL="vb2boss-health-timer@users.noreply.github.com"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME"
export GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"

branch=refs/heads/health-tick
git --git-dir=trigger.git fetch --quiet origin master
base_commit=$(git --git-dir=trigger.git rev-parse FETCH_HEAD)
previous=$(git --git-dir=trigger.git ls-remote origin "$branch" | cut -f1)
tick=$(git --git-dir=trigger.git commit-tree "$base_commit^{tree}" -p "$base_commit" -m "Health refresh $(date -u +%FT%TZ)")
git --git-dir=trigger.git push --quiet --force-with-lease="$branch:$previous" origin "$tick:$branch"
printf '%s published trigger %s
' "$(date -u +%FT%TZ)" "$tick"
