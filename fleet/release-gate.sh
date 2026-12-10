# Sourced by the release scripts (deploy-hub.sh, build-server.sh, update-machines.sh), #65:
# nothing goes out without a release batch Rigo approved on the hub. The batch id comes from
# --batch <id> or T3_RELEASE_BATCH; `items release show` lists it.
#
#   require_release_batch "<batch id>" [allow-unreachable]
require_release_batch() {
  local batch="${1:-${T3_RELEASE_BATCH:-}}" allow_unreachable="${2:-}"
  local hub="${T3_FLEET_HUB_URL:-$(cat "$HOME/.config/t3-fleet/hub-url" 2>/dev/null || echo https://t3-hub.tail0392d7.ts.net)}"
  if [[ -z "$batch" ]]; then
    echo "Refused: no release batch. Releases need a batch Rigo approved on the hub's Deploys view." >&2
    echo "  Dev thread: items release propose --items <n,n> \"<summary>\", wait for his Approve," >&2
    echo "  then items deploy start and run this with --batch <id> (or T3_RELEASE_BATCH=<id>)." >&2
    exit 1
  fi
  local answer status
  answer="$(curl -sS --max-time 15 -w '\n%{http_code}' "$hub/fleet/release/batches/$batch" 2>&1)" || {
    if [[ "$allow_unreachable" == allow-unreachable ]]; then
      echo "Warning: couldn't reach the hub at $hub to check batch $batch (first setup?); going on." >&2
      return 0
    fi
    echo "Refused: couldn't reach the hub at $hub to check release batch $batch." >&2
    exit 1
  }
  status="${answer##*$'\n'}"
  if [[ "$status" != 200 ]]; then
    echo "Refused: release batch $batch isn't cleared: ${answer%$'\n'*}" >&2
    exit 1
  fi
  echo "Release batch $batch approved by Rigo."
}
