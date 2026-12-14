#!/usr/bin/env bash
# Ask every fleet machine to pull the latest and refresh its agent skills (no T3 restart), then
# show where each one stands. The same as "Update all machines" on the Board's Machines tab.
#
#   fleet/update-machines.sh --batch <id>   ask, then list the machines (needs a release batch
#                                           Rigo approved: --batch or T3_RELEASE_BATCH)
#   fleet/update-machines.sh status         only list them
set -euo pipefail
hub="${T3_FLEET_HUB_URL:-$(cat "$HOME/.config/t3-fleet/hub-url" 2>/dev/null || echo https://t3-hub.tail0392d7.ts.net)}"
if [[ "${1:-}" != "status" ]]; then
  batch="${T3_RELEASE_BATCH:-}"
  [[ "${1:-}" == "--batch" ]] && batch="${2:?--batch needs the approved release batch id}"
  # shellcheck source=fleet/release-gate.sh
  source "$(dirname "${BASH_SOURCE[0]}")/release-gate.sh"
  require_release_batch "$batch"
  # #93: the hub checks the batch is approved and this chat's (or handed to it).
  # #88: and the chat's token, read from a file descriptor so it never shows in the process list.
  curl -fsS -X POST -H "x-t3-thread: ${T3CODE_THREAD_ID:-}" \
    -H @<(printf 'x-t3-chat-token: %s\n' "${T3CODE_HUB_TOKEN:-}") \
    "$hub/fleet/updates/request?batch=$batch" >/dev/null
fi
curl -fsS "$hub/fleet/updates" | node -e '
const { request, machines } = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
console.log(request ? `Update asked ${request.at} (${request.id})` : "No update asked yet");
for (const m of Object.values(machines)) {
  const state = request && m.requestDone !== request.id ? "updating…" : m.ok ? "up to date" : "did not update";
  console.log(`- ${m.machine}: ${state} at ${m.commit} (seen ${m.seenAt})${m.clientBehind ? " · client needs install-client.sh" : ""}${m.ok ? "" : ` · ${m.result}`}`);
}'
