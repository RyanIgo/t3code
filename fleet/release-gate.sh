# Sourced by the release scripts (deploy-hub.sh, build-server.sh, update-machines.sh), #65:
# nothing goes out without a release batch Rigo approved on the hub. The batch id comes from
# --batch <id> or T3_RELEASE_BATCH; `items release show` lists it.
#
#   require_release_batch "<batch id>" [allow-unreachable]
#   require_release_checkout "<repo root>"   # after it: HEAD is the batch's release branch commit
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
  RELEASE_GATE_ANSWER=""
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
  RELEASE_GATE_ANSWER="${answer%$'\n'*}"
  echo "Release batch $batch approved by Rigo."
}

# #69, contract decision 4: a deploy runs from the batch's release branch (cut from the dev branch
# at one commit with only the batch's flags on, `items release cut`), never from the dev branch.
# Refuses when the batch has no release branch or this checkout isn't at its commit. Skipped when
# the hub couldn't be reached on a first setup.
require_release_checkout() {
  local repo_root="$1" want head
  [[ -n "${RELEASE_GATE_ANSWER:-}" ]] || return 0
  want="$(printf '%s' "$RELEASE_GATE_ANSWER" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const r=JSON.parse(s).batch?.release;console.log(r?`${r.commit} ${r.branch}`:"")}catch{console.log("")}})')"
  if [[ -z "$want" ]]; then
    echo "Refused: batch has no release branch. Cut it first (items release cut <batch #>), then run this from a checkout of that branch." >&2
    exit 1
  fi
  head="$(git -C "$repo_root" rev-parse HEAD)"
  if [[ "$head" != "${want%% *}"* ]]; then
    echo "Refused: this checkout is at ${head:0:10}, not the batch's release branch ${want#* } (${want:0:10}). Run it from a checkout of that branch." >&2
    exit 1
  fi
  if [[ -n "$(git -C "$repo_root" status --porcelain --untracked-files=no)" ]]; then
    echo "Refused: the release checkout has local changes; it must be the release branch as cut." >&2
    exit 1
  fi
  echo "Releasing from ${want#* } at ${head:0:10}."
}
