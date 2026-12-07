#!/bin/sh
# Downloads the Fiber node (fnn) v0.11.0-rc1 release for this computer into
# .fiber/bin, checks it against the SHA-256 published on the release page,
# and copies the release's testnet config to .fiber/testnet-config.yml.
set -eu

VERSION="v0.11.0-rc1"
DIR="${FIBER_DIR:-$(cd "$(dirname "$0")/.." && pwd)/.fiber}"

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) TARGET="aarch64-darwin-portable"; SHA="d26b4fb88411d1992441910af8b00eb8dbf94918193f3df18caa30c4f97f840c" ;;
  Darwin-x86_64) TARGET="x86_64-darwin-portable"; SHA="17e4108a15090c6850e577908b0b9d3561921bcb2166791d04ae18f93adc120c" ;;
  Linux-aarch64 | Linux-arm64) TARGET="aarch64-linux-portable"; SHA="957bc0241697c5886077c75825aec2d25342ad4ba925a5c4d9d9c5ca746ca0c5" ;;
  Linux-x86_64) TARGET="x86_64-linux-portable"; SHA="58cbd37ec4aaa802e59aa6443974e449ab81a361998fac8de878146cfc2d0bb9" ;;
  *)
    echo "No fnn build for $(uname -s) $(uname -m). See https://github.com/nervosnetwork/fiber/releases/tag/$VERSION"
    exit 1
    ;;
esac

FILE="fnn_${VERSION}-${TARGET}.tar.gz"
URL="https://github.com/nervosnetwork/fiber/releases/download/${VERSION}/${FILE}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "Downloading $FILE"
curl -fL --progress-bar -o "$TMP/$FILE" "$URL"

if command -v sha256sum >/dev/null 2>&1; then
  GOT="$(sha256sum "$TMP/$FILE" | cut -d' ' -f1)"
else
  GOT="$(shasum -a 256 "$TMP/$FILE" | cut -d' ' -f1)"
fi
if [ "$GOT" != "$SHA" ]; then
  echo "Checksum mismatch for $FILE (got $GOT). Not installing it."
  exit 1
fi

tar -xzf "$TMP/$FILE" -C "$TMP"
mkdir -p "$DIR/bin"
# Copied in under a new name, then renamed over the old one: Linux won't let
# a running binary be overwritten in place, but a running node keeps the old
# file through a rename. Restart the nodes to use the new one.
for bin in fnn fnn-cli; do
  cp "$(find "$TMP" -type f -name "$bin" | head -n 1)" "$DIR/bin/$bin.new"
  chmod +x "$DIR/bin/$bin.new"
  mv -f "$DIR/bin/$bin.new" "$DIR/bin/$bin"
done
cp "$(find "$TMP" -type f -path '*testnet*' -name config.yml | head -n 1)" "$DIR/testnet-config.yml"
echo "Installed fnn $VERSION in $DIR/bin, testnet config in $DIR/testnet-config.yml"
