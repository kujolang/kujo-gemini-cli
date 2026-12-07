#!/usr/bin/env bash
set -euo pipefail
root=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P)
case "${1:-}" in /*) ;; *) echo 'Supply a new absolute cache directory.' >&2; exit 64 ;; esac
if [[ $# -ne 1 ]]; then exit 64; fi
umask 077
mkdir -- "$1"
pins=$(node -e '
  const {sources} = require(process.argv[1]);
  for (const {url,sha256} of Object.values(sources)) console.log(url, sha256);
' "$root/catalog/review-dependencies.json")
while read -r url hash; do
  file="$1/$hash.tar.gz"
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --max-time 120 "$url" --output "$file"
  printf '%s  %s\n' "$hash" "$file" | shasum -a 256 -c
  mkdir -- "$1/$hash"
  tar -xzf "$file" --strip-components=1 -C "$1/$hash"
done <<< "$pins"
