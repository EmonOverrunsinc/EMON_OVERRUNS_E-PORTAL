#!/usr/bin/env bash
# Decides what a run of .github/workflows/android-app.yml does (build=yes|no, publish=yes|no in $GITHUB_OUTPUT).
# A push only builds. A night run publishes when versionCode is higher than the one in android-update.json (what the
# phones were last offered), between 1:00 and 5:59 AM in Manila, and only once a night.
set -euo pipefail
cd "$(dirname "$0")"
NOW="${NOW:-$(date +%s)}" # seconds; set only when testing
say() { echo "$3"; { echo "build=$1"; echo "publish=$2"; } >> "$GITHUB_OUTPUT"; exit 0; }

if [ "$EVENT" = workflow_dispatch ] && [ "${PUBLISH_NOW:-}" = true ]; then say yes yes "Publishing now, as asked."; fi
if [ "$EVENT" != schedule ]; then say yes no "Only a check: phones get the update after 1 AM."; fi

HOUR=$(TZ=Asia/Manila date -d "@$NOW" +%-H)
if [ "$HOUR" -lt 1 ] || [ "$HOUR" -ge 6 ]; then say no no "GitHub started this run late (hour $HOUR in Manila): waiting for the next night."; fi

# A failed answer from GitHub stops the run here; the next run of the night tries again.
ASSET=$(gh api "repos/$GITHUB_REPOSITORY/releases/tags/android-latest" --jq '.assets[] | select(.name == "android-update.json") | "\(.id) \(.updated_at)"')
[ -n "$ASSET" ] || { echo "android-update.json is missing in the release android-latest"; exit 1; }
LAST=$(gh api -H "Accept: application/octet-stream" "repos/$GITHUB_REPOSITORY/releases/assets/${ASSET%% *}" | jq -e .code)
CODE=$(grep -oP 'versionCode \K[0-9]+' app/build.gradle)
echo "On the phones: $LAST. On main: $CODE."

if [ "$CODE" -le "$LAST" ]; then say no no "Nothing new tonight."; fi
NIGHT=$(TZ=Asia/Manila date -d "$(TZ=Asia/Manila date -d "@$NOW" +%F) 01:00" +%s)
if [ "$(date -d "${ASSET#* }" +%s)" -ge "$NIGHT" ]; then say no no "Tonight's update is already out: the rest waits for the next night."; fi
say yes yes "Publishing tonight's update."
