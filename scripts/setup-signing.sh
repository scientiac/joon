#!/usr/bin/env bash
# Set up release signing for the GitHub Actions build.
#
#   scripts/setup-signing.sh          use the existing keystore if there is one, else create it
#   scripts/setup-signing.sh --new    create a fresh keystore (the old one is kept as a backup)
#
# The only thing it asks for is the keystore password. It then uploads the keystore
# and password as repository secrets with the gh CLI. The keystore never enters the repo.
set -euo pipefail

DIR="$HOME/keys/joon"
KS="$DIR/joon-release.jks"
ALIAS="joon"

command -v keytool >/dev/null || { echo "keytool not found: install a JDK (17+)." >&2; exit 1; }
command -v gh >/dev/null || { echo "gh not found: install the GitHub CLI and run 'gh auth login'." >&2; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Not logged in: run 'gh auth login' first." >&2; exit 1; }
REPO="${REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"
echo "Repository: $REPO"

if [[ "${1:-}" == "--new" && -f "$KS" ]]; then
  backup="$KS.$(date +%Y%m%d-%H%M%S).bak"
  mv "$KS" "$backup"
  echo "Moved the old keystore to $backup"
fi

if [[ -f "$KS" ]]; then
  echo "Using the existing keystore: $KS"
  [[ -f "$DIR/credentials.env" ]] && echo "(Its password is in $DIR/credentials.env if you didn't choose one yourself.)"
  read -rsp "Keystore password: " PW; echo
  keytool -list -keystore "$KS" -storepass "$PW" >/dev/null 2>&1 || { echo "That password doesn't open the keystore." >&2; exit 1; }
else
  read -rsp "Choose a keystore password (6+ characters): " PW; echo
  read -rsp "Repeat it: " PW2; echo
  [[ "$PW" == "$PW2" ]] || { echo "The passwords don't match." >&2; exit 1; }
  [[ ${#PW} -ge 6 ]] || { echo "Use at least 6 characters." >&2; exit 1; }
  mkdir -p "$DIR" && chmod 700 "$DIR"
  keytool -genkeypair -storetype PKCS12 -keystore "$KS" -alias "$ALIAS" -keyalg RSA -keysize 4096 \
    -validity 10000 -storepass "$PW" -keypass "$PW" -dname "CN=Joon" >/dev/null 2>&1
  chmod 600 "$KS"
  echo "Created $KS"
fi

echo "Uploading secrets to $REPO…"
base64 -w0 "$KS" | gh secret set ANDROID_KEYSTORE_BASE64 --repo "$REPO"
printf '%s' "$PW" | gh secret set ANDROID_KEYSTORE_PASSWORD --repo "$REPO"
printf '%s' "$PW" | gh secret set ANDROID_KEY_PASSWORD --repo "$REPO" # PKCS12: same as the store password

echo
echo "Done. Signing certificate:"
keytool -list -keystore "$KS" -storepass "$PW" 2>/dev/null | grep -i "SHA-256" || true
echo
echo "Back up $DIR somewhere safe. Without it, installed copies of Joon can't be updated."
echo "Next: push to master (or re-run the workflow) and download the APK from the run's artifacts."
