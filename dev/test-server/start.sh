#!/usr/bin/env bash
# Runs a throwaway Komga on http://localhost:25601 (foreground; Ctrl-C to stop).
# Data lives in ./data, comics in ./library. Delete ./data to start fresh.
set -euo pipefail
cd "$(dirname "$0")"
PY=$(command -v python3 || command -v python)
HERE=$(pwd -W 2>/dev/null || pwd)   # Windows path for Java under Git Bash
VERSION="${KOMGA_VERSION:-1.30.3}"
JAR="komga-$VERSION.jar"
if [ ! -f "$JAR" ]; then
  echo "Downloading Komga ${VERSION}…"
  curl -fL -o "$JAR.tmp" "https://github.com/gotson/komga/releases/download/$VERSION/$JAR"
  mv "$JAR.tmp" "$JAR"
fi
[ -d library ] || "$PY" make_comics.py
mkdir -p data
export SERVER_PORT=25601 KOMGA_CONFIGDIR="$HERE/data"
exec java -Xmx768m -jar "$JAR"
