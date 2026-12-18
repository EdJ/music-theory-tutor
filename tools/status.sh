#!/bin/bash
# Set Claude's status on the page.
#   tools/status.sh thinking "Resizing the stage"    working, with a note (shows a timer)
#   tools/status.sh note "Now editing the CSS"        update the note, keep the timer
#   tools/status.sh idle                              done (posting a reply also does this)
URL="${URL:-http://localhost:8000}"
case "$1" in
  note) body=$(python3 -c 'import json,sys; print(json.dumps({"note": sys.argv[1]}))' "$2") ;;
  *)    body=$(python3 -c 'import json,sys; print(json.dumps({"state": sys.argv[1], "note": sys.argv[2]}))' "$1" "${2:-}") ;;
esac
curl -s -m 3 -X POST "$URL/api/status" -H 'Content-Type: application/json' -d "$body" >/dev/null && echo "status: $*"
