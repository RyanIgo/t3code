#!/usr/bin/env bash
# Live review of the hosted UI (Board, Desk, artifacts) without deploying: Vite in hosted mode
# plus a local fleet hub on a copy of the real hub's data. Edits show in the browser in seconds.
#
#   fleet/dev-review.sh start [--from <ssh-host>] [--fresh-data] [--port 5740] [--hub-port 3799]
#   fleet/dev-review.sh stop
#   fleet/dev-review.sh status
#
# Open the DEV_REVIEW_URL address (localhost forwards to it). Everything saved there stays in the
# copy: it reads GitHub but never writes to it, and never alerts the real phone (#92). A change to
# release-flags.json or the hub's code reaches it without a restart (the watcher, below).
set -euo pipefail

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

original_args=("$@")
command="${1:-}"; shift || true
from="" fresh=0 port=5740 hub_port=3799
while [[ $# -gt 0 ]]; do
  case "$1" in
    --from) from="${2:?}"; shift ;;
    --fresh-data) fresh=1 ;;
    --port) port="${2:?}"; shift ;;
    --hub-port) hub_port="${2:?}"; shift ;;
    -h|--help) usage 0 ;;
    *) echo "Unknown option: $1" >&2; usage 1 ;;
  esac
  shift
done

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
state="${XDG_CACHE_HOME:-$HOME/.cache}/t3-fleet-dev"
mkdir -p "$state" && chmod 700 "$state"

alive() { [[ -f "$state/$1.pid" ]] && kill -0 "$(cat "$state/$1.pid")" 2>/dev/null; }

stop_one() {
  if alive "$1"; then
    # Each was started with setsid, so its PID is also its process group.
    kill -- "-$(cat "$state/$1.pid")" 2>/dev/null || true
    echo "Stopped the $1."
  fi
  rm -f "$state/$1.pid"
}

# The hub runs from the working tree's files, like a deploy would ship them. Built in a fresh
# directory and swapped in, so a hub file deleted or renamed in the tree is gone from the copy too.
# Only the hub's code lives there; its data is "$state/data", never touched here.
copy_hub() {
  local next="$state/hub.next"
  rm -rf "$next" && mkdir -p "$next"
  find "$repo_root/fleet/hub" -maxdepth 1 \( -name '*.mjs' -o -name '*.html' \) ! -name '*.test.mjs' \
    -exec cp {} "$next/" \;
  # Like deploy-hub.sh: the migrations ship with the hub (the preview's own living-docs PGlite runs one).
  mkdir -p "$next/migrations" && cp "$repo_root"/fleet/hub/migrations/*.sql "$next/migrations/"
  # Diagram tabs are drawn by Mermaid the hub serves; a deploy npm-installs it, the preview
  # copies the one file from the tree's install (made here once if it is missing).
  local mermaid="$repo_root/fleet/hub/node_modules/mermaid/dist/mermaid.min.js"
  [[ -f "$mermaid" ]] || (cd "$repo_root/fleet/hub" && npm ci --no-audit --no-fund --loglevel=error) || true
  if [[ -f "$mermaid" ]]; then
    mkdir -p "$next/node_modules/mermaid/dist" && cp "$mermaid" "$next/node_modules/mermaid/dist/"
  fi
  # Like deploy-hub.sh: without the flag file every hub-side release flag reads as off on the preview.
  cp "$repo_root/release-flags.json" "$next/release-flags.json"
  git -C "$repo_root" describe --always --dirty --abbrev=12 > "$next/hub-commit"
  node "$repo_root/fleet/writePricing.mjs" "$next/usagePricing.mjs"
  node --input-type=module -e '
    const shared = await import(process.argv[1]);
    const { writeFileSync } = await import("node:fs");
    writeFileSync(process.argv[2], JSON.stringify({ themeHead: shared.artifactThemeHead() }));
  ' "$repo_root/packages/shared/src/artifacts.ts" "$next/artifact-assets.json"
  rm -rf "$state/hub.old"
  [[ -d "$state/hub" ]] && mv "$state/hub" "$state/hub.old"
  mv "$next" "$state/hub"
  rm -rf "$state/hub.old"
}

# Needs hub_url, login and token (start sets them; the watcher gets them in its env).
launch_hub() {
  # A preview runs SQLite only and is given no database settings: it never reaches Postgres.
  HUB_ENV=preview HUB_STORE=sqlite HUB_DATABASE_URL= HUB_DATABASE_CA_CERT= HUB_MIRROR_CHATS_FROM="$hub_url" HUB_PORT="$hub_port" HUB_CONNECTOR_PORT="$((hub_port - 1))" HUB_OWNERS="$login" HUB_DATA="$state/data" HUB_WEB="$state/hub/no-web" \
    HUB_GITHUB_TOKEN="$token" HUB_PGLITE="$repo_root/fleet/hub/node_modules/@electric-sql/pglite/dist/index.js" setsid node "$state/hub/server.mjs" >> "$state/hub.log" 2>&1 < /dev/null &
  echo $! > "$state/hub.pid"
}

# Vite reads release-flags.json (outside apps/web) once and keeps it: a merge that adds or changes
# a flag only shows after Vite restarts, so the watcher restarts it when the file changes (#149).
# Needs url, login and port (start sets them; the watcher gets them in its env).
launch_vite() {
  (
    cd "$repo_root/apps/web"
    # Never set VITE_HTTP_URL / VITE_WS_URL: the hosted app connects to each machine itself.
    unset VITE_HTTP_URL VITE_WS_URL
    export PORT="$port" VITE_HOSTED_APP_URL="$url" \
      T3_FLEET_DEV_HUB="http://127.0.0.1:$hub_port" T3_FLEET_DEV_LOGIN="$login"
    setsid vp dev >> "$state/vite.log" 2>&1 < /dev/null &
    echo $! > "$state/vite.pid"
  )
}
flags_sum() { cksum < "$repo_root/release-flags.json" 2>/dev/null; }

# What the preview hub runs from: its code and the release flags. A merge that changes either
# (a new hub-side flag, or a flag's entry) restarts the preview hub; a flags change restarts Vite
# too, which otherwise keeps its first read of release-flags.json. Dev-only: the live hub changes only with a deploy.
hub_sources() {
  # Names as well as contents, so a rename alone counts as a change.
  local files
  files="$(find "$repo_root/fleet/hub" -maxdepth 1 \( -name '*.mjs' -o -name '*.html' \) \
    ! -name '*.test.mjs' | sort)"
  { printf '%s\n' "$files"; xargs -d '\n' cat "$repo_root/release-flags.json" <<< "$files"; } 2>/dev/null | cksum
}

case "$command" in
  stop)
    stop_one watcher
    stop_one vite
    stop_one hub
    exit 0
    ;;
  status)
    for name in hub vite watcher; do
      if alive "$name"; then echo "$name: running (log $state/$name.log)"; else echo "$name: stopped"; fi
    done
    [[ -f "$state/url" ]] && echo "Review at $(cat "$state/url")/hub/repos"
    exit 0
    ;;
  start) ;;
  watch-hub)
    # Started by start (setsid, so stop ends it): polls the hub's sources every 2 s.
    seen="$(hub_sources)"
    seen_flags="$(flags_sum)"
    while sleep 2; do
      now="$(hub_sources)"
      [[ "$now" == "$seen" ]] && continue
      sleep 1 # let a checkout or merge finish writing
      now="$(hub_sources)"
      seen="$now"
      now_flags="$(flags_sum)"
      if [[ "$now_flags" != "$seen_flags" ]]; then
        seen_flags="$now_flags"
        echo "{\"at\":\"$(date -u +%FT%TZ)\",\"message\":\"preview: release flags changed; restarting the web (reload the page)\"}" >> "$state/hub.log"
        stop_one vite > /dev/null
        launch_vite
      fi
      echo "{\"at\":\"$(date -u +%FT%TZ)\",\"message\":\"preview: hub code or release flags changed; restarting the hub\"}" >> "$state/hub.log"
      stop_one hub > /dev/null
      copy_hub && launch_hub
    done
    ;;
  *) usage 1 ;;
esac

# Started from a T3 chat, the processes sit in T3's service and die whenever T3 restarts (a client
# reinstall). Run in a scope of their own instead, so the test build outlives T3 restarts.
if [[ -z "${T3_FLEET_DEV_SCOPED:-}" ]] && command -v systemd-run >/dev/null 2>&1 \
  && systemctl --user show-environment >/dev/null 2>&1; then
  exec systemd-run --user --scope --quiet --collect --unit="t3-fleet-dev-$(date +%s)" \
    env T3_FLEET_DEV_SCOPED=1 "$0" "${original_args[@]}"
fi

if [[ "$fresh" == 1 ]] && { alive hub || alive vite; }; then
  echo "The preview is running, so --fresh-data did nothing. Run fleet/dev-review.sh stop, then start --fresh-data (it replaces the preview's test data and its sign-in)." >&2
  exit 1
fi
if alive hub || alive vite; then
  echo "Already running. Review at $(cat "$state/url")/hub/repos (fleet/dev-review.sh stop to end)."
  exit 0
fi

# The hub's database, copied through SQLite (fleet/hub/dbCopy.mjs, piped to the hub host's node):
# a consistent, compacted snapshot taken while the hub keeps serving, checked on both sides
# before it replaces the preview's copy. The snapshot on the hub host is removed afterwards.
copy_hub_database() {
  local from="$1" into="$2" snapshot="t3-fleet-hub/preview-copy.sqlite"
  echo "Copying the hub database through SQLite (a consistent snapshot)…"
  ssh "$from" "node --input-type=module - copy t3-fleet-hub/data/hub.sqlite $snapshot" \
    < "$repo_root/fleet/hub/dbCopy.mjs" > /dev/null || {
    echo "Couldn't take a snapshot of the hub database on $from." >&2
    exit 1
  }
  # A stale .incoming from an interrupted run must never be checked and installed.
  rm -f "$into/hub.sqlite.incoming"
  rsync -t "$from:$snapshot" "$into/hub.sqlite.incoming" || {
    echo "Couldn't copy the hub database snapshot from $from; the preview keeps its old copy." >&2
    rm -f "$into/hub.sqlite.incoming"
    exit 1
  }
  ssh "$from" "rm -f $snapshot" || true
  node "$repo_root/fleet/hub/dbCopy.mjs" check "$into/hub.sqlite.incoming" > /dev/null || {
    echo "The copied hub database failed its integrity check; the preview keeps its old copy." >&2
    rm -f "$into/hub.sqlite.incoming"
    exit 1
  }
  rm -f "$into/hub.sqlite" "$into/hub.sqlite-wal" "$into/hub.sqlite-shm"
  mv "$into/hub.sqlite.incoming" "$into/hub.sqlite"
}

# The notes from the hub's composed export (GET /fleet/store-export): whichever store the hub runs,
# Postgres included, the preview gets a fresh SQLite copy and never a connection to the database.
# Answers 1 when the hub has no export (a hub older than batch #42); the caller then copies
# hub.sqlite as before.
copy_hub_notes() {
  local into="$1" export="$1/notes-export.json.incoming" status
  rm -f "$export" "$into/hub.sqlite.incoming"
  status="$(curl -sS --max-time 120 -o "$export" -w '%{http_code}' "$hub_url/fleet/store-export" 2>/dev/null || true)"
  if [[ "$status" != 200 ]]; then
    rm -f "$export"
    return 1
  fi
  echo "Copying the hub's notes from its store export…"
  node "$repo_root/fleet/hub/storeRestore.mjs" sqlite "$export" "$into/hub.sqlite.incoming" > /dev/null \
    && node "$repo_root/fleet/hub/dbCopy.mjs" check "$into/hub.sqlite.incoming" > /dev/null || {
    echo "The hub's store export didn't restore; the preview keeps its old copy." >&2
    rm -f "$export" "$into/hub.sqlite.incoming"
    exit 1
  }
  rm -f "$export" "$into/hub.sqlite" "$into/hub.sqlite-wal" "$into/hub.sqlite-shm"
  mv "$into/hub.sqlite.incoming" "$into/hub.sqlite"
}

# Data: a copy of the real hub's documents, never the original. The GitHub token and the phone
# alert subscriptions stay there (#92): the preview never alerts the real phone.
# shellcheck source=fleet/hub-host.sh
source "$(dirname "${BASH_SOURCE[0]}")/hub-host.sh"
from="$(hub_ssh_host "$from")"
hub_url="${T3_FLEET_HUB_URL:-$(cat "$HOME/.config/t3-fleet/hub-url" 2>/dev/null || echo https://t3-hub.tail0392d7.ts.net)}"
if [[ "$fresh" == 1 && -d "$state/data" ]]; then
  echo "--fresh-data replaces the preview's data with a copy of the live hub's: anything saved on the preview (test items, marks, passes) is gone, and so is its sign-in (sign in again there)."
fi
if [[ "$fresh" == 1 || ! -d "$state/data" ]]; then
  echo "Copying the hub data from $from…"
  mkdir -p "$state/data" && chmod 700 "$state/data"
  # The preview's own history (#199) is rebuilt from the fresh notes.
  rm -f "$state/data/history.sqlite" "$state/data/history.sqlite-wal" "$state/data/history.sqlite-shm"
  # The database is not rsynced: copied while the hub writes, hub.sqlite and its -wal are caught
  # at different moments and the copy is torn ("database disk image is malformed", #146). Nor
  # are the hub's own nightly backups (GBs the preview never reads).
  rsync -rlpt --delete --exclude github-token --exclude push-subscriptions.json --exclude push-vapid.json \
    --exclude 'hub.sqlite*' --exclude 'history.sqlite*' --exclude backups/ "$from:t3-fleet-hub/data/" "$state/data/"
  copy_hub_notes "$state/data" || copy_hub_database "$from" "$state/data"
elif ! node "$repo_root/fleet/hub/dbCopy.mjs" check "$state/data/hub.sqlite" > /dev/null 2>&1; then
  echo "The preview's copy of the hub database is damaged; taking a fresh one."
  copy_hub_notes "$state/data" || copy_hub_database "$from" "$state/data"
fi
# The hub owner's login: ask the hub who this machine's user is (no SSH, so no Tailscale SSH
# check); fall back to reading the hub service's settings over SSH.
login="$(curl -fsS --max-time 10 "$hub_url/fleet/whoami" 2>/dev/null \
  | jq -r 'select(.owner == true) | .login // empty' 2>/dev/null || true)"
[[ -n "$login" ]] || login="$(ssh "$from" "systemctl --user show t3-fleet-hub -p Environment" | tr ' ' '\n' \
  | sed -n 's/^HUB_OWNERS=\([^,]*\).*/\1/p')"
[[ -n "$login" ]] || { echo "Could not read the hub owner's login from $from." >&2; exit 1; }
token="$(gh auth token 2>/dev/null || true)"
[[ -n "$token" ]] || echo "No gh login here: the Desk will be empty (run gh auth login)." >&2

copy_hub

# DEV_REVIEW_URL: the address you open it at (e.g. a tailscale serve HTTPS name); the hosted
# app only recognises itself there. Left unset, a restart keeps the address the last start used,
# so a restart never strands a reviewer's open link on a 500 (fetch-session-state).
saved_url=""
[[ -f "$state/url" ]] && saved_url="$(cat "$state/url")"
url="${DEV_REVIEW_URL:-${saved_url:-http://localhost:$port}}"
echo "$url" > "$state/url"

: > "$state/hub.log"
launch_hub
hub_url="$hub_url" login="$login" token="$token" url="$url" \
  setsid "$0" watch-hub --hub-port "$hub_port" --port "$port" > "$state/watcher.log" 2>&1 < /dev/null &
echo $! > "$state/watcher.pid"

: > "$state/vite.log"
launch_vite

echo "Waiting for the dev server…"
for _ in $(seq 1 90); do
  if curl -sf "$url/fleet/whoami" > /dev/null 2>&1; then
    echo "Review at $url/hub/repos"
    echo "Open test cards may have moved: run node ~/.claude/skills/dev-desk/desk.mjs items recheck"
    echo "Logs: $state/hub.log, $state/vite.log. Stop: fleet/dev-review.sh stop"
    exit 0
  fi
  if ! alive hub || ! alive vite; then break; fi
  sleep 1
done
echo "Did not come up. Check $state/hub.log and $state/vite.log." >&2
exit 1
