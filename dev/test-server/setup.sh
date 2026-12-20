#!/usr/bin/env bash
# One-time setup of the test Komga: admin account, library, reading
# directions, and an API key. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")"
PY=$(command -v python3 || command -v python)
HERE=$(pwd -W 2>/dev/null || pwd)   # Windows path for Java under Git Bash
URL=http://localhost:25601
EMAIL=admin@test.local
PASS=testpass123
AUTH=(-u "$EMAIL:$PASS")

echo "Waiting for Komga…"
until curl -sf "$URL/api/v1/claim" >/dev/null; do sleep 2; done

if [ "$(curl -s "$URL/api/v1/claim" | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["isClaimed"])')" = "False" ]; then
  curl -sf -X POST "$URL/api/v1/claim" -H "X-Komga-Email: $EMAIL" -H "X-Komga-Password: $PASS" >/dev/null
  echo "Created admin $EMAIL"
fi

LIB=$(curl -sf "${AUTH[@]}" "$URL/api/v1/libraries" | "$PY" -c 'import sys,json;l=[x["id"] for x in json.load(sys.stdin) if x["name"]=="Test Comics"];print(l[0] if l else "")')
if [ -z "$LIB" ]; then
  LIB=$(curl -sf "${AUTH[@]}" -X POST "$URL/api/v1/libraries" -H 'Content-Type: application/json' \
    -d "{\"name\":\"Test Comics\",\"root\":\"$HERE/library\"}" | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["id"])')
  echo "Created library $LIB"
fi

echo "Waiting for scan…"
for _ in $(seq 1 90); do
  N=$(curl -sf "${AUTH[@]}" "$URL/api/v1/books?size=1&media_status=READY" | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["totalElements"])')
  [ "$N" -ge 79 ] && break
  sleep 2
done
echo "Books analyzed: $N/79"

series_id() {
  curl -sf "${AUTH[@]}" -G "$URL/api/v1/series" --data-urlencode "search=$1" | "$PY" -c "import sys,json;print([s['id'] for s in json.load(sys.stdin)['content'] if s['name']=='$1'][0])"
}
curl -sf "${AUTH[@]}" -X PATCH "$URL/api/v1/series/$(series_id 'Test Webtoon')/metadata" -H 'Content-Type: application/json' -d '{"readingDirection":"WEBTOON"}'
curl -sf "${AUTH[@]}" -X PATCH "$URL/api/v1/series/$(series_id 'Test Manga')/metadata" -H 'Content-Type: application/json' -d '{"readingDirection":"RIGHT_TO_LEFT"}'
echo "Set reading directions"

# A collection (3 series) and a read list that alternates between two series.
if [ "$(curl -sf "${AUTH[@]}" "$URL/api/v1/collections" | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["totalElements"])')" = "0" ]; then
  LTR=$(series_id 'Test LTR Comic'); MANGA=$(series_id 'Test Manga'); WEB=$(series_id 'Test Webtoon')
  curl -sf "${AUTH[@]}" -X POST "$URL/api/v1/collections" -H 'Content-Type: application/json' \
    -d "{\"name\":\"Test Collection\",\"ordered\":true,\"seriesIds\":[\"$LTR\",\"$MANGA\",\"$WEB\"]}" >/dev/null
  books() { curl -sf "${AUTH[@]}" "$URL/api/v1/series/$1/books?unpaged=true&sort=metadata.numberSort,asc" | "$PY" -c 'import sys,json;print(" ".join(b["id"] for b in json.load(sys.stdin)["content"]))'; }
  read -r L1 L2 L3 <<<"$(books "$LTR")"
  read -r M1 M2 <<<"$(books "$MANGA")"
  curl -sf "${AUTH[@]}" -X POST "$URL/api/v1/readlists" -H 'Content-Type: application/json' \
    -d "{\"name\":\"Test Read List\",\"summary\":\"Crossover reading order\",\"ordered\":true,\"bookIds\":[\"$L1\",\"$M1\",\"$L2\",\"$M2\"]}" >/dev/null
  echo "Created collection and read list"
fi

if [ ! -f data/apikey.txt ]; then
  curl -sf "${AUTH[@]}" -X POST "$URL/api/v2/users/me/api-keys" -H 'Content-Type: application/json' -d '{"comment":"flip-thru test"}' \
    | "$PY" -c 'import sys,json;print(json.load(sys.stdin)["key"])' > data/apikey.txt
fi
echo
echo "Test server ready:"
echo "  URL       $URL"
echo "  Login     $EMAIL / $PASS"
echo "  API key   $(cat data/apikey.txt)"
