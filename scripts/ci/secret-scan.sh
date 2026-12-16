#!/usr/bin/env bash
# The secret scan of the gate (spec 13.4, rule 4), run by the `secret-scan` job of
# .github/workflows/ci.yml. It needs git, docker and openssl, and reads no secret.
#   scripts/ci/secret-scan.sh [repo]      # the repo defaults to the current directory
#
# It first tests itself: it plants a secret-shaped string in six throwaway repos, one for each
# place a secret can hide, and must fail on every one. Then it scans the repo three times, because
# a patch leaves out what is not text and what a commit says about itself.
#   1. The history, as patches: every commit reachable from HEAD, so every commit of a pull
#      request is read; with -m a merge commit's own changes are read too, and with --text an
#      attribute cannot mark a text file as binary.
#   2. Every file that is not text, in every version the history holds, as files. They are copied
#      out under another name, because gitleaks skips pictures and fonts by name.
#   3. The message of every commit in that history, as one file.
# The configuration is written here and nowhere else: a .gitleaks.toml, a .gitleaksignore or a
# gitleaks:allow comment in the repo changes nothing.
#
# The scan needs the full history: in CI the checkout runs with fetch-depth 0.
set -eo pipefail

# gitleaks v8.30.1
readonly GITLEAKS_IMAGE=ghcr.io/gitleaks/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f

repo="$(cd "${1:-.}" && pwd)"
config="$(mktemp -d)"
printf '[extend]\nuseDefault = true\n' > "$config/gitleaks.toml"
log="$config/scan.log"

gitleaks() {
  local mode="$1" target="$2" code=0
  shift 2
  docker run --rm -v "$target:/target:ro" -v "$config:/config:ro" "$GITLEAKS_IMAGE" \
    "$mode" /target "$@" \
    --config /config/gitleaks.toml --gitleaks-ignore-path /config --ignore-gitleaks-allow \
    --redact --no-banner --no-color --verbose \
    > "$log" 2>&1 || code=$?
  cat "$log"
  return "$code"
}

# 1. The history of the repo in $1, as patches.
scan_history() {
  gitleaks git "$1" --log-opts="--full-history -m --text HEAD"
}

# 2. Every version of every file that is not text (it holds a NUL byte), anywhere in the history
#    of the repo in $1. Each is copied out with a line of text before its bytes: gitleaks skips a
#    file that is named, or that starts, like a picture, a font or an archive.
scan_files_that_are_not_text() {
  local repo="$1" files raw type id path count
  files="$(mktemp -d)"
  raw="$(mktemp)"
  git -C "$repo" rev-list --objects HEAD |
    git -C "$repo" cat-file --batch-check='%(objecttype) %(objectname) %(rest)' |
    while read -r type id path; do
      [ "$type" = blob ] || continue
      git -C "$repo" cat-file blob "$id" > "$raw"
      if grep --quiet --binary-files=text --perl-regexp '\x00' "$raw"; then
        { printf 'A copy of %s, for the secret scan.\n' "$path"; cat "$raw"; } > "$files/$id.scan"
        echo "not text: $path ($id)"
      fi
    done
  rm -f "$raw"
  count="$(find "$files" -type f | wc -l)"
  echo "Files that are not text, in all their versions: $count"
  [ "$count" -eq 0 ] || gitleaks dir "$files"
}

# 3. The message of every commit in the history of the repo in $1.
scan_commit_messages() {
  local messages
  messages="$(mktemp -d)"
  git -C "$1" log --format='commit %H%n%B' HEAD > "$messages/commit-messages.txt"
  echo "Commit messages: $(git -C "$1" rev-list --count HEAD)"
  gitleaks dir "$messages"
}

# The scan in $1 must exit 1 on the repo in $2, which holds a secret-shaped string.
must_fail() {
  local code=0
  "$1" "$2" || code=$?
  if [ "$code" -ne 1 ]; then
    echo "::error::$1 exited $code on a planted secret; it must exit 1."
    exit 1
  fi
}
secret() {
  printf 'github_token = "ghp_%s"\n' "$(openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | head -c 36)"
}
new_repo() {
  local repo
  repo="$(mktemp -d)"
  git -C "$repo" init --quiet --initial-branch=main
  echo "$repo"
}
commit() {
  git -C "$1" add --all
  git -C "$1" -c user.name=ci -c user.email=ci@example.invalid commit --quiet -m "$2"
}

echo "::group::Test of the scan itself: a secret-shaped string in an ordinary commit"
planted="$(new_repo)"
secret > "$planted/settings.txt"
commit "$planted" 'Plant a secret-shaped string'
must_fail scan_history "$planted"
echo "The scan failed on the planted secret, as it must."
echo "::endgroup::"

echo "::group::Test of the scan itself: a secret-shaped string only in the resolution of a merge"
merged="$(new_repo)"
echo 'retries = 1' > "$merged/settings.txt"
commit "$merged" 'Base'
git -C "$merged" checkout --quiet -b side
echo 'retries = 2' > "$merged/settings.txt"
commit "$merged" 'Side'
git -C "$merged" checkout --quiet main
echo 'retries = 3' > "$merged/settings.txt"
commit "$merged" 'Main'
git -C "$merged" -c user.name=ci -c user.email=ci@example.invalid merge --quiet side || true
secret > "$merged/settings.txt"
commit "$merged" 'Merge side, with a secret-shaped string only in the resolution'
must_fail scan_history "$merged"
echo "The scan failed on the secret planted in a merge, as it must."
echo "::endgroup::"

echo "::group::Test of the scan itself: a secret-shaped string in a text file that an attribute marks as binary"
marked="$(new_repo)"
echo '*.txt binary' > "$marked/.gitattributes"
secret > "$marked/settings.txt"
commit "$marked" 'Plant a secret-shaped string under a binary attribute'
must_fail scan_history "$marked"
echo "The scan failed on the secret under a binary attribute, as it must."
echo "::endgroup::"

echo "::group::Test of the scan itself: a secret-shaped string inside a picture, removed again in a later commit"
picture="$(new_repo)"
{ printf '\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR\x00\x00\x00\x01'; secret; printf '\x00\x00\x00\x00IEND'; } > "$picture/shot.png"
commit "$picture" 'Plant a secret-shaped string in the metadata of a picture'
git -C "$picture" rm --quiet shot.png
echo 'nothing here' > "$picture/readme.txt"
commit "$picture" 'Remove the picture'
code=0
scan_history "$picture" || code=$?
echo "The scan of the patches exited $code on it: a patch does not hold what is not text."
must_fail scan_files_that_are_not_text "$picture"
echo "The scan of the files failed on the secret planted in a picture, as it must."
echo "::endgroup::"

echo "::group::Test of the scan itself: a secret-shaped string inside a font"
font="$(new_repo)"
{ printf 'wOF2\x00\x01\x00\x00\x00\x00\x13\xdc\x00\x0b'; secret; printf '\x00\x00\x00\x00'; } > "$font/letters.woff2"
commit "$font" 'Plant a secret-shaped string in a font'
must_fail scan_files_that_are_not_text "$font"
echo "The scan of the files failed on the secret planted in a font, as it must."
echo "::endgroup::"

echo "::group::Test of the scan itself: a secret-shaped string in a commit message"
spoken="$(new_repo)"
echo 'nothing here' > "$spoken/readme.txt"
commit "$spoken" "Add a readme

$(secret)"
code=0
scan_history "$spoken" || code=$?
echo "The scan of the patches exited $code on it: a patch does not hold the message."
must_fail scan_commit_messages "$spoken"
echo "The scan of the commit messages failed on the secret planted in one, as it must."
echo "::endgroup::"

echo "::group::Secret scan of this repository: its history, as patches"
scan_history "$repo"
# gitleaks exits 0 when git could not read the history at all; refuse that.
if grep -Eq ' ERR | 0 commits scanned' "$log"; then
  echo "::error::The secret scan did not read the history."
  exit 1
fi
echo "::endgroup::"

echo "::group::Secret scan of this repository: every file that is not text, as files"
scan_files_that_are_not_text "$repo"
if grep -Eq ' ERR ' "$log"; then
  echo "::error::The secret scan could not read the files."
  exit 1
fi
echo "::endgroup::"

echo "::group::Secret scan of this repository: the message of every commit"
scan_commit_messages "$repo"
if grep -Eq ' ERR |scanned ~0 bytes' "$log"; then
  echo "::error::The secret scan could not read the commit messages."
  exit 1
fi
echo "::endgroup::"

echo "The secret scan is clean: the history, the files that are not text and the commit messages."
