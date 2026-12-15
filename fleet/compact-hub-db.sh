#!/usr/bin/env bash
# One-time compaction of the hub's database (hub.sqlite), a release step run after the batch's
# deploy-hub.sh (it uses the deployed release's dbCopy.mjs), at least 2 minutes after the hub
# started with flag smallerDataFile on: its first prune (a minute in) frees most of the file.
#
#   fleet/compact-hub-db.sh <ssh-host> --plan          measure only: a compacted snapshot taken
#                                                      while the hub serves; nothing stopped
#   fleet/compact-hub-db.sh <ssh-host> --batch <id>    compact (needs a batch Rigo approved)
#
# With --batch: checks the disk has room, stops the hub, writes a compacted copy (VACUUM INTO,
# which also folds in the -wal) and checks it (integrity_check), swaps it in keeping the old file
# as hub.pre-compact.sqlite, starts the hub and waits for it to answer. Then the old file goes. If
# the hub doesn't answer, the old file is put back and the hub restarted on it. The hub is stopped
# from the copy to the restart: seconds for the ~100 MB left after the prune (--plan times it);
# 86 s measured for an unpruned 2.6 GB file.
set -euo pipefail

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

host="" plan=0 port=3790 batch="${T3_RELEASE_BATCH:-}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --plan) plan=1 ;;
    --batch) batch="${2:?--batch needs the approved release batch id}"; shift ;;
    --port) port="${2:?}"; shift ;;
    -h|--help) usage 0 ;;
    -*) echo "Unknown option: $1" >&2; usage 1 ;;
    *) host="$1" ;;
  esac
  shift
done
repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=fleet/hub-host.sh
source "$repo_root/fleet/hub-host.sh"
host="$(hub_ssh_host "$host")"

data='t3-fleet-hub/data'
tool='t3-fleet-hub/current/dbCopy.mjs'
remote() { ssh "$host" "$@"; }
remote "test -f $tool" || {
  echo "The running release has no dbCopy.mjs: deploy the batch first (fleet/deploy-hub.sh)." >&2
  exit 1
}

# Room for the copy beside the file (the copy is at most the file's size).
size="$(remote "stat -c %s $data/hub.sqlite")"
wal="$(remote "stat -c %s $data/hub.sqlite-wal 2>/dev/null || echo 0")"
free="$(remote "df -B1 --output=avail $data | tail -1" | tr -d ' ')"
echo "hub.sqlite: $size bytes (+ $wal in its -wal); $free bytes free on the disk."
if (( free < size + wal + 512 * 1024 * 1024 )); then
  echo "Refused: not enough disk for the copy. Free space first (older backups in $data/backups)." >&2
  exit 1
fi

if [[ "$plan" == 1 ]]; then
  echo "Measuring: a compacted snapshot while the hub serves…"
  remote "node $tool copy $data/hub.sqlite $data/hub.measure.sqlite && rm -f $data/hub.measure.sqlite"
  exit 0
fi

# shellcheck source=fleet/release-gate.sh
source "$repo_root/fleet/release-gate.sh"
require_release_batch "$batch"

login="$(remote "systemctl --user show t3-fleet-hub -p Environment" | tr ' ' '\n' | sed -n 's/^HUB_OWNERS=\([^,]*\).*/\1/p')"
answers() { remote "curl -sf -H 'Tailscale-User-Login: $login' http://127.0.0.1:$port/fleet/whoami" > /dev/null; }
wait_up() {
  for _ in $(seq 1 30); do
    sleep 2
    answers && return 0
  done
  return 1
}

stopped="$(date +%s)"
echo "Stopping the hub…"
stopped_proof='state=$(systemctl --user show t3-fleet-hub -p ActiveState --value) && { [ "$state" = inactive ] || [ "$state" = failed ]; }'
if ! remote "systemctl --user stop t3-fleet-hub; $stopped_proof"; then
  echo "Couldn't confirm the hub stopped; nothing compacted or moved." >&2
  remote "systemctl --user start t3-fleet-hub" || true
  exit 1
fi
echo "Compacting (the hub is stopped)…"
if ! remote "node $tool copy $data/hub.sqlite $data/hub.compact.sqlite \
  && node $tool swap $data/hub.sqlite $data/hub.compact.sqlite $data/hub.pre-compact.sqlite"; then
  echo "Compaction failed; the hub starts on its old file, unchanged." >&2
  remote "rm -f $data/hub.compact.sqlite $data/hub.compact.sqlite.building; systemctl --user start t3-fleet-hub"
  exit 1
fi
# A failed start counts as not answering: the old file goes back either way.
if remote "systemctl --user start t3-fleet-hub" && wait_up; then
  echo "Hub is up on the compacted file; it was stopped $(( $(date +%s) - stopped )) s."
  remote "rm -f $data/hub.pre-compact.sqlite $data/hub.pre-compact.sqlite-wal $data/hub.pre-compact.sqlite-shm"
  remote "node $tool check $data/hub.sqlite"
else
  echo "The hub didn't answer on the compacted file; putting the old file back." >&2
  # No file is touched until the hub is confirmed stopped: never swap a file under a running hub.
  # Proof it stopped: systemd says inactive or failed. An error or any other answer counts as running.
  if ! remote "systemctl --user stop t3-fleet-hub; $stopped_proof"; then
    echo "Couldn't stop the hub to put the old file back; nothing moved. The old file is $data/hub.pre-compact.sqlite. Check: ssh $host journalctl --user -u t3-fleet-hub -n 50" >&2
    exit 1
  fi
  remote "mv $data/hub.sqlite $data/hub.compact-failed.sqlite && rm -f $data/hub.sqlite-wal $data/hub.sqlite-shm \
    && for s in '' -wal -shm; do [ -e $data/hub.pre-compact.sqlite\$s ] && mv $data/hub.pre-compact.sqlite\$s $data/hub.sqlite\$s; done; \
    systemctl --user start t3-fleet-hub" || true
  wait_up && echo "Hub is back up on its old file." >&2 \
    || echo "Hub still not answering. Check: ssh $host journalctl --user -u t3-fleet-hub -n 50" >&2
  exit 1
fi
