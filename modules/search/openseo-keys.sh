#!/bin/bash
# openseo-keys.sh: plug a key into a self hosted OpenSEO and restart it (optional helper).
#
#   OPENSEO_DIR=~/open-seo bash modules/search/openseo-keys.sh dataforseo <login> <password>
#   OPENSEO_DIR=~/open-seo bash modules/search/openseo-keys.sh google <client_id> <client_secret>
#   bash modules/search/openseo-keys.sh check          health and credit balance
#
# DataForSEO (pay as you go; OpenSEO's paid tools spend its credits) goes into OpenSEO as
# DATAFORSEO_API_KEY = base64("login:password"), the form OpenSEO wants. Google is the OAuth web
# client OpenSEO uses to read Search Console. Both are written into OpenSEO's own .env
# ($OPENSEO_DIR/deploy/standalone/.env); nothing is written anywhere else. Never prints a secret.
# Tip: run it with a leading space or from a script so the secret stays out of your shell history.
set -euo pipefail
OSEO="${OPENSEO_DIR:-}"
URL="${OPENSEO_URL:-http://localhost:3001}"

set_var() { # set_var <file> <NAME> <value>: replace the line if present, else append. Value never echoed.
  local file=$1 name=$2 value=$3 tmp
  tmp=$(mktemp)
  if grep -q "^${name}=" "$file"; then
    awk -v n="$name" -v v="$value" 'BEGIN{FS=OFS="="} $1==n{print n "=" v; next} {print}' "$file" > "$tmp"
  else
    cat "$file" > "$tmp"; printf '%s=%s\n' "$name" "$value" >> "$tmp"
  fi
  cat "$tmp" > "$file"; rm -f "$tmp"
}

need_dir() {
  [ -n "$OSEO" ] || { echo "Set OPENSEO_DIR to the folder you installed OpenSEO in."; exit 1; }
  [ -f "$OSEO/deploy/standalone/.env" ] || { echo "No $OSEO/deploy/standalone/.env; is OPENSEO_DIR right?"; exit 1; }
}

restart() {
  cd "$OSEO"
  export COMPOSE_FILE=deploy/standalone/compose.yaml
  docker compose up -d --force-recreate >/dev/null 2>&1
  for _ in $(seq 1 40); do curl -sf "$URL/api/health" >/dev/null && break; sleep 3; done
}

check() {
  curl -s "$URL/api/health" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const d=JSON.parse(s);console.log("OpenSEO",d.version||"","-",d.status||"");for(const[k,v]of Object.entries(d.checks||{}))console.log("  "+k+": "+(v&&v.status))}catch{console.log("OpenSEO is not answering at '"$URL"'")}})'
  curl -s -X POST "$URL/mcp" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
    -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"whoami","arguments":{}}}' \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const d=JSON.parse(s.split("\n").find(l=>l.startsWith("{"))||s.replace(/^data:\s*/m,""));console.log((d.result.content||[]).map(c=>c.text||"").join("\n").slice(0,600))}catch{}})'
}

case "${1:-}" in
  dataforseo)
    [ $# -eq 3 ] || { echo "usage: $0 dataforseo <login> <password>"; exit 1; }
    need_dir
    set_var "$OSEO/deploy/standalone/.env" DATAFORSEO_API_KEY "$(printf '%s:%s' "$2" "$3" | base64)"
    restart; check ;;
  google)
    [ $# -eq 3 ] || { echo "usage: $0 google <client_id> <client_secret>"; exit 1; }
    need_dir
    set_var "$OSEO/deploy/standalone/.env" GOOGLE_CLIENT_ID "$2"
    set_var "$OSEO/deploy/standalone/.env" GOOGLE_CLIENT_SECRET "$3"
    restart; check ;;
  check) check ;;
  *) sed -n 2,12p "$0"; exit 1 ;;
esac
