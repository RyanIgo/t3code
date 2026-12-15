#!/usr/bin/env bash
# Builds the fleet's T3 server program (the release it's based on, plus the fleet's server
# changes) for Linux and Mac, and puts it on the hub, where each machine's Install picks it up.
# Chats and settings live in ~/.t3/userdata and are never touched; only the program is swapped.
#
#   fleet/build-server.sh [hub-host] --batch <id>   build both targets and upload (hub-host: an ssh name; default: fleet/hub-host.sh)
#
# Needs a release batch Rigo approved (--batch or T3_RELEASE_BATCH; fleet/release-gate.sh).
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
host="" batch="${T3_RELEASE_BATCH:-}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --batch) batch="${2:?--batch needs the approved release batch id}"; shift ;;
    *) host="$1" ;;
  esac
  shift
done
# shellcheck source=fleet/hub-host.sh
source "$repo_root/fleet/hub-host.sh"
host="$(hub_ssh_host "$host")"
# shellcheck source=fleet/release-gate.sh
source "$repo_root/fleet/release-gate.sh"
require_release_batch "$batch"
require_release_checkout "$repo_root"
# This branch's builds live in their own folder on the hub (/fleet/server/main/), apart from the
# older fleet branch's, so machines on either branch only ever take a server built from their own.
channel=main
targets=(linux-x64 darwin-arm64)

# The executable embeds the Node the repo pins (engines.node); nvm's copy is used when it's there.
want_node="$(node -p 'require(process.argv[1]).engines.node' "$repo_root/package.json")"
if [[ "$(node -v)" != "v$want_node" ]]; then
  if [[ -x "$HOME/.nvm/versions/node/v$want_node/bin/node" ]]; then
    export PATH="$HOME/.nvm/versions/node/v$want_node/bin:$PATH"
  else
    echo "Needs Node $want_node (nvm install $want_node)." >&2
    exit 1
  fi
fi

version="$(git -C "$repo_root" describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*')"
version="${version#v}"
commit="$(git -C "$repo_root" rev-parse --short HEAD)"
if [[ -n "$(git -C "$repo_root" status --porcelain --untracked-files=no)" ]]; then
  echo "Commit or stash local changes first: the build is labelled with $commit." >&2
  exit 1
fi

# Stamp the release's version, as T3's release does, so the machine still reports $version.
manifests=(apps/server/package.json apps/desktop/package.json apps/web/package.json packages/contracts/package.json)
trap 'git -C "$repo_root" checkout -- "${manifests[@]}"' EXIT
(cd "$repo_root" && node scripts/update-release-package-versions.ts "$version" >/dev/null)

out="$(mktemp -d)"
trap 'git -C "$repo_root" checkout -- "${manifests[@]}"; rm -rf "$out"' EXIT
cap=(nice -n 10)
# Machines with little memory (igo-dell): stop the build rather than the machine.
if command -v systemd-run >/dev/null && systemctl --user is-system-running >/dev/null 2>&1; then
  cap=(systemd-run --user --scope --quiet -p MemoryMax=4500M -p MemorySwapMax=0 nice -n 10)
fi
for target in "${targets[@]}"; do
  echo "Building t3 $version ($commit) for $target…"
  (cd "$repo_root/apps/server" && rm -rf dist-exe && "${cap[@]}" node scripts/cli.ts build-exe --target "$target")
  built="$repo_root/apps/server/dist-exe/t3-$target"
  [[ -f "$built" ]] || built="$repo_root/apps/server/dist-exe/t3"
  cp "$built" "$out/t3-$target"
done

node - "$out" "$version" "$commit" "${targets[@]}" <<'NODE'
const fs = require("node:fs");
const crypto = require("node:crypto");
const [out, version, commit, ...targets] = process.argv.slice(2);
const files = Object.fromEntries(
  targets.map((target) => {
    const bytes = fs.readFileSync(`${out}/t3-${target}`);
    return [target, { sha256: crypto.createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length }];
  }),
);
fs.writeFileSync(`${out}/meta.json`, JSON.stringify({ version, commit, builtAt: new Date().toISOString(), files }, null, 2));
NODE

echo "Uploading to $host…"
dir="server-$channel"
ssh "$host" "mkdir -p ~/t3-fleet-hub/data/$dir.next"
scp -q "$out"/t3-* "$out/meta.json" "$host:t3-fleet-hub/data/$dir.next/"
# Swap the whole folder at once, so a machine never reads a new meta.json beside an old program.
ssh "$host" "cd ~/t3-fleet-hub/data && rm -rf $dir.old && { [ -d $dir ] && mv $dir $dir.old || true; } && mv $dir.next $dir"
echo "The fleet server t3 $version ($commit) is on the hub. Machines take it on their next Install."
