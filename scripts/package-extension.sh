#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
PACKAGE_DIR="$DIST_DIR/clop-capture"
ZIP_PATH="$DIST_DIR/clop-capture.zip"

mkdir -p "$DIST_DIR"
rm -rf "$PACKAGE_DIR" "$ZIP_PATH"
mkdir -p "$PACKAGE_DIR"

cp -R "$ROOT_DIR/extension/." "$PACKAGE_DIR/"

(
  cd "$DIST_DIR"
  zip -qr "$(basename "$ZIP_PATH")" "$(basename "$PACKAGE_DIR")"
)

ZIP_SIZE="$(du -h "$ZIP_PATH" | cut -f1)"
printf 'Created %s (%s)\n' "$ZIP_PATH" "$ZIP_SIZE"
