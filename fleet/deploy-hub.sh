#!/usr/bin/env bash
# Deploy the fleet hub: the fork's UI as a hosted web app plus fleet/hub/server.mjs, on an
# always-on Linux host on your tailnet (for example a DigitalOcean droplet).
#
#   fleet/deploy-hub.sh <ssh-host> --setup --owner you@example.com   first time
#   fleet/deploy-hub.sh <ssh-host> --batch <id>                       later updates: picks the option
#   fleet/deploy-hub.sh <ssh-host> --plan                             say which option, deploy nothing
#   fleet/deploy-hub.sh <ssh-host> --hub-only | --full                force one
#
# Every deploy but --plan needs a release batch Rigo approved (--batch or T3_RELEASE_BATCH; see
# fleet/release-gate.sh).
#
# Option picked by comparing the files changed (since the commit the running UI was built from,
# plus uncommitted edits) with what the UI build uses: hub files and pages ship in seconds
# (--hub-only); a change under apps/ or packages/, or to release-flags.json, needs the full UI
# build.
#
# Uploads only files that changed since the running release (rsync, hard links for the rest),
# over one reused ssh connection.
#
# The host needs Node 20+ and Tailscale. Everything lives in ~/t3-fleet-hub there and runs as
# a systemd user service behind `tailscale serve` (HTTPS on the host's tailnet name).
set -euo pipefail

usage() { sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

host="" setup=0 owner="" port=3790 hub_only=0 mode=auto plan=0 batch="${T3_RELEASE_BATCH:-}"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --setup) setup=1 ;;
    --owner) owner="${2:?--owner needs your Tailscale login}"; shift ;;
    --port) port="${2:?}"; shift ;;
    --hub-only) hub_only=1; mode=hub ;;
    --full) mode=full ;;
    --plan) plan=1 ;;
    --batch) batch="${2:?--batch needs the approved release batch id}"; shift ;;
    -h|--help) usage 0 ;;
    -*) echo "Unknown option: $1" >&2; usage 1 ;;
    *) host="$1" ;;
  esac
  shift
done
[[ -n "$host" ]] || usage 1
if [[ "$setup" == 1 && -z "$owner" ]]; then
  echo "--setup needs --owner <your Tailscale login>." >&2
  exit 1
fi

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=fleet/release-gate.sh
source "$repo_root/fleet/release-gate.sh"
if [[ "$plan" == 0 ]]; then
  require_release_batch "$batch" "$([[ "$setup" == 1 ]] && echo allow-unreachable)"
  [[ "$setup" == 1 ]] || require_release_checkout "$repo_root"
fi
remote_root='$HOME/t3-fleet-hub'
if [[ "$setup" == 1 && "$hub_only" == 1 ]]; then
  echo "--setup needs the UI too; drop --hub-only." >&2
  exit 1
fi

# One ssh connection for the whole deploy (each new one costs over a second).
control_dir="$(mktemp -d)"
ssh_opts=(-o ControlMaster=auto -o "ControlPath=$control_dir/%C" -o ControlPersist=60)
ssh() { command ssh "${ssh_opts[@]}" "$@"; }

echo "Checking $host…"
ssh "$host" 'command -v node >/dev/null && node -e "process.exit(Number(process.versions.node.split(\".\")[0]) >= 20 ? 0 : 1)"' \
  || { echo "$host needs Node 20 or newer." >&2; exit 1; }
hub_name="$(ssh "$host" "tailscale status --json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,"")))')"
[[ -n "$hub_name" ]] || { echo "Could not read $host's Tailscale name." >&2; exit 1; }
hub_url="https://$hub_name"
echo "Hub address: $hub_url"

# Choose the option: the UI build only matters when files it bundles changed.
web_commit="$(ssh "$host" "cat $remote_root/current/web-commit 2>/dev/null" || true)"
head_commit="$(git -C "$repo_root" rev-parse HEAD)"
if [[ "$mode" == auto && "$setup" == 0 ]]; then
  if [[ -z "$web_commit" ]] || ! git -C "$repo_root" cat-file -e "$web_commit^{commit}" 2>/dev/null; then
    mode=full; reason="the running UI has no recorded commit"
  else
    changed="$( { git -C "$repo_root" diff --name-only "$web_commit" HEAD; git -C "$repo_root" status --porcelain | cut -c4-; } | sort -u)"
    # The UI's inputs, release-flags.json included: a flag-only release rebuilds the UI too.
    ui_files="$(printf '%s\n' "$changed" | node "$repo_root/fleet/skills/dev-desk/releaseChanges.mjs" ui)"
    if [[ -n "$ui_files" ]]; then
      mode=full; reason="the UI changed: $(printf '%s\n' "$ui_files" | head -3 | tr '\n' ' ')…"
    else
      mode=hub; reason="only hub files and pages changed"
    fi
  fi
  echo "Option: $mode — $reason"
fi
[[ "$mode" == hub ]] && hub_only=1
if [[ "$plan" == 1 ]]; then echo "(--plan: nothing deployed)"; exit 0; fi

# A separate output folder, so this machine's own client build in apps/web/dist is untouched.
out_dir="$(mktemp -d)"
trap 'command ssh "${ssh_opts[@]}" -O exit "$host" 2>/dev/null; rm -rf "$out_dir" "$control_dir"' EXIT
if [[ "$hub_only" == 1 ]]; then
  echo "Keeping the running release's UI (--hub-only)."
else
  echo "Building the hosted UI…"
  (
    cd "$repo_root/apps/web"
    # Never set VITE_HTTP_URL / VITE_WS_URL: the hosted app connects to each machine itself.
    unset VITE_HTTP_URL VITE_WS_URL
    VITE_HOSTED_APP_URL="$hub_url" vp build --outDir "$out_dir/web" --emptyOutDir
  )
fi
if [[ "$hub_only" == 1 ]]; then printf '%s\n' "${web_commit:-unknown}" > "$out_dir/web-commit"; else printf '%s\n' "$head_commit" > "$out_dir/web-commit"; fi
# #70: the commit the hub runs, stamped on every Work Items write.
git -C "$repo_root" describe --always --dirty --abbrev=12 > "$out_dir/hub-commit"
# Every hub module (not tests), so a new one can't be left behind.
for module in "$repo_root"/fleet/hub/*.mjs; do
  case "$module" in *.test.mjs) continue ;; esac
  cp "$module" "$out_dir/$(basename "$module")"
done
# The hub's npm packages (pg, zod) are installed on the host from these, and its Postgres migrations.
cp "$repo_root/fleet/hub/package.json" "$repo_root/fleet/hub/package-lock.json" "$out_dir/"
mkdir -p "$out_dir/migrations"
cp "$repo_root"/fleet/hub/migrations/*.sql "$out_dir/migrations/"
# #192: the service limits, installed below before the restart.
cp "$repo_root/fleet/hub/service-limits.conf" "$out_dir/service-limits.conf"
# #93: the release flags, so the hub knows which of its own rules a release turned on.
cp "$repo_root/release-flags.json" "$out_dir/release-flags.json"
# T3's price rules, for the Progress page's AI cost (modelPrices.mjs).
node "$repo_root/fleet/writePricing.mjs" "$out_dir/usagePricing.mjs"
# Every hub page too (#66: a new page, like accountability.html, was left behind otherwise).
for page in "$repo_root"/fleet/hub/*.html; do
  cp "$page" "$out_dir/$(basename "$page")"
done
# Artifact pages (test sheet, page theme) come from packages/shared so they match T3's look.
node --input-type=module -e '
  const shared = await import(process.argv[1]);
  const { writeFileSync } = await import("node:fs");
  writeFileSync(process.argv[2], JSON.stringify({ themeHead: shared.artifactThemeHead() }));
' "$repo_root/packages/shared/src/artifacts.ts" "$out_dir/artifact-assets.json"

release="$(date -u +%Y%m%d-%H%M%S)"
echo "Uploading release $release…"
ssh "$host" "mkdir -p $remote_root/releases $remote_root/data && chmod 700 $remote_root/data"
if [[ "$hub_only" == 1 ]]; then
  ssh "$host" "test -d $remote_root/current/web && mkdir -p $remote_root/releases/$release \
    && cp -al $remote_root/current/web/. $remote_root/releases/$release/web" \
    || { echo "No running release to keep the UI from; deploy without --hub-only." >&2; exit 1; }
fi
# Unchanged files (same content) become hard links to the running release's copies; the
# link-dest path is relative to the new release folder. The first deploy has nothing to link to.
rsync -rlpt --checksum --compress -e "ssh ${ssh_opts[*]}" \
  --link-dest="../../current/" \
  "$out_dir/" "$host:t3-fleet-hub/releases/$release/" \
  || rsync -rlpt --checksum --compress -e "ssh ${ssh_opts[*]}" "$out_dir/" "$host:t3-fleet-hub/releases/$release/"

if [[ "$setup" == 1 ]]; then
  echo "Setting up the service and tailscale serve…"
  ssh "$host" "mkdir -p ~/.config/systemd/user && cat > ~/.config/systemd/user/t3-fleet-hub.service" <<UNIT
[Unit]
Description=T3 fleet hub (UI and shared connections)
After=network-online.target

[Service]
Environment=HUB_PORT=$port
Environment=HUB_OWNERS=$owner
Environment=HUB_WEB=%h/t3-fleet-hub/current/web
Environment=HUB_DATA=%h/t3-fleet-hub/data
# Secrets come from Doppler when ~/.config/t3-fleet-hub/doppler.env holds a DOPPLER_TOKEN
# (fleet/README.md, Secrets); without it the hub reads files in its data folder.
EnvironmentFile=-%h/.config/t3-fleet-hub/doppler.env
ExecStart=/bin/sh -c 'if [ -n "\$\$DOPPLER_TOKEN" ]; then exec doppler run -- $(ssh "$host" 'command -v node') %h/t3-fleet-hub/current/server.mjs; else exec $(ssh "$host" 'command -v node') %h/t3-fleet-hub/current/server.mjs; fi'
Restart=on-failure
RestartSec=3

[Install]
WantedBy=default.target
UNIT
  ssh "$host" "loginctl enable-linger \$USER 2>/dev/null || sudo loginctl enable-linger \$USER; systemctl --user daemon-reload && systemctl --user enable t3-fleet-hub"
  ssh "$host" "tailscale serve --bg --https=443 http://127.0.0.1:$port 2>/dev/null || sudo tailscale serve --bg --https=443 http://127.0.0.1:$port" \
    || echo "Run on $host: sudo tailscale serve --bg --https=443 http://127.0.0.1:$port" >&2
fi

echo "Installing the hub's packages…"
ssh "$host" "command -v npm >/dev/null" \
  || { echo "npm is missing on $host; install Node with npm, then deploy again." >&2; exit 1; }
ssh "$host" "cd $remote_root/releases/$release && npm ci --omit=dev --no-audit --no-fund --loglevel=error" \
  || { echo "npm ci failed on $host; the running release is unchanged." >&2; exit 1; }
# Postgres migrations, only when this release's hub uses Postgres (HUB_STORE not sqlite, and a
# database address when it is unset: migrate.mjs up-if-needed decides), with the hub's Doppler settings.
echo "Checking the hub database's migrations…"
ssh "$host" 'cd '"$remote_root/releases/$release"' && if [ -f ~/.config/t3-fleet-hub/doppler.env ]; then set -a && . ~/.config/t3-fleet-hub/doppler.env && set +a; fi; if [ -n "$DOPPLER_TOKEN" ]; then doppler run -- node migrate.mjs up-if-needed; else node migrate.mjs up-if-needed; fi' \
  || { echo "Migrations failed on $host; the running release is unchanged." >&2; exit 1; }

echo "Setting the service's limits…"
ssh "$host" "mkdir -p ~/.config/systemd/user/t3-fleet-hub.service.d \
  && cp $remote_root/releases/$release/service-limits.conf ~/.config/systemd/user/t3-fleet-hub.service.d/limits.conf \
  && systemctl --user daemon-reload" \
  || { echo "Could not set the service's limits on $host; the running release is unchanged." >&2; exit 1; }

echo "Switching to the new release…"
ssh "$host" "cd $remote_root && ln -sfn releases/$release current && systemctl --user restart t3-fleet-hub \
  && ls -1dt releases/* | tail -n +4 | xargs -r rm -rf"

login="$(ssh "$host" "systemctl --user show t3-fleet-hub -p Environment" | tr ' ' '\n' | sed -n 's/^HUB_OWNERS=\([^,]*\).*/\1/p')"
# A full UI build takes the hub a while to start: wait up to 60 s, not 1 s (batch #7's false alarm).
up=""
for _ in $(seq 1 30); do
  sleep 2
  if ssh "$host" "curl -sf -H 'Tailscale-User-Login: $login' http://127.0.0.1:$port/fleet/whoami" >/dev/null; then
    up=1
    break
  fi
done
if [ -n "$up" ]; then
  echo "Hub is up: $hub_url"
else
  echo "The hub service did not answer. Check: ssh $host journalctl --user -u t3-fleet-hub -n 50" >&2
  exit 1
fi
