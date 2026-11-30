#!/usr/bin/env bash
# Uploads an app bundle (and the store listing text) to Google Play with the Play
# Developer API: curl, openssl and jq only (all preinstalled on GitHub's runners), no
# third-party actions or fastlane.
#
#   PLAY_SERVICE_ACCOUNT_JSON='{…}' scripts/play-upload.sh app.aab <track> <status> [notes.txt]
#
# track:  internal | alpha (closed testing) | beta (open testing) | production
# status: completed (roll out) | draft (upload only; required while the app itself is
#         still a draft in Play Console)
set -euo pipefail

AAB=$1
TRACK=${2:-internal}
STATUS=${3:-completed}
NOTES_FILE=${4:-}
PACKAGE=space.scientiac.joon
API=https://androidpublisher.googleapis.com/androidpublisher/v3/applications/$PACKAGE
UPLOAD=https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/$PACKAGE

: "${PLAY_SERVICE_ACCOUNT_JSON:?PLAY_SERVICE_ACCOUNT_JSON is not set}"
KEY_FILE=$(mktemp)
trap 'rm -f "$KEY_FILE"' EXIT
jq -r .private_key <<<"$PLAY_SERVICE_ACCOUNT_JSON" >"$KEY_FILE"
EMAIL=$(jq -r .client_email <<<"$PLAY_SERVICE_ACCOUNT_JSON")

# OAuth: a JWT signed with the service account's key, swapped for an access token.
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
NOW=$(date +%s)
HEADER=$(printf '{"alg":"RS256","typ":"JWT"}' | b64url)
CLAIMS=$(jq -cn --arg iss "$EMAIL" --argjson now "$NOW" '{
  iss: $iss,
  scope: "https://www.googleapis.com/auth/androidpublisher",
  aud: "https://oauth2.googleapis.com/token",
  iat: $now,
  exp: ($now + 3600)
}' | b64url)
SIGNATURE=$(printf '%s.%s' "$HEADER" "$CLAIMS" | openssl dgst -sha256 -sign "$KEY_FILE" | b64url)
TOKEN=$(curl -sS --fail-with-body https://oauth2.googleapis.com/token \
  --data-urlencode grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer \
  --data-urlencode "assertion=$HEADER.$CLAIMS.$SIGNATURE" | jq -r .access_token)
AUTH=(-H "Authorization: Bearer $TOKEN")

# An "edit" is Play's transaction: upload, assign to a track, commit.
EDIT=$(curl -sS --fail-with-body -X POST "${AUTH[@]}" "$API/edits" | jq -r .id)
echo "Edit $EDIT"

VERSION_CODE=$(curl -sS --fail-with-body -X POST "${AUTH[@]}" \
  -H "Content-Type: application/octet-stream" --data-binary "@$AAB" \
  "$UPLOAD/edits/$EDIT/bundles?uploadType=media" | jq -r .versionCode)
echo "Uploaded version code $VERSION_CODE"

NOTES=""
[[ -n "$NOTES_FILE" && -s "$NOTES_FILE" ]] && NOTES=$(head -c 500 "$NOTES_FILE") # Play's limit
RELEASE=$(jq -cn --arg track "$TRACK" --arg status "$STATUS" --arg code "$VERSION_CODE" --arg notes "$NOTES" '{
  track: $track,
  releases: [{
    versionCodes: [$code],
    status: $status
  } + (if $notes == "" then {} else { releaseNotes: [{ language: "en-US", text: $notes }] } end)]
}')
curl -sS --fail-with-body -X PUT "${AUTH[@]}" -H "Content-Type: application/json" \
  --data "$RELEASE" "$API/edits/$EDIT/tracks/$TRACK" >/dev/null
echo "Assigned to $TRACK ($STATUS)"

# The store listing text follows the repo (fastlane/metadata/android/en-US). Images
# (icon, feature graphic, screenshots) are uploaded once by hand in Play Console.
LISTING=fastlane/metadata/android/en-US
if [[ -f "$LISTING/title.txt" ]]; then
  jq -cn --rawfile title "$LISTING/title.txt" --rawfile short "$LISTING/short_description.txt" \
    --rawfile full "$LISTING/full_description.txt" \
    '{ language: "en-US", title: ($title | rtrimstr("\n")), shortDescription: ($short | rtrimstr("\n")),
       fullDescription: ($full | rtrimstr("\n")) }' |
    curl -sS --fail-with-body -X PUT "${AUTH[@]}" -H "Content-Type: application/json" --data @- \
      "$API/edits/$EDIT/listings/en-US" >/dev/null
  echo "Store listing updated"
fi

curl -sS --fail-with-body -X POST "${AUTH[@]}" "$API/edits/$EDIT:commit" >/dev/null
echo "Committed: version code $VERSION_CODE is on the $TRACK track."
