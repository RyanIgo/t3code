#!/usr/bin/env bash
# Install this fork's web client (with the /board page) into the T3 Code
# install on this machine. Only the browser UI changes; the t3 server binary,
# its data, and every other machine stay stock.
#
#   fleet/install-client.sh            build, check versions, swap, restart
#   fleet/install-client.sh --update   also move t3 to the fork's version first
#   fleet/install-client.sh --restore  put the upstream client back
#   fleet/install-client.sh --no-build use the existing apps/web/dist
#   fleet/install-client.sh --force    skip the version match check
#   fleet/install-client.sh --hub URL  where agents here publish artifacts (the fleet hub)
#   fleet/install-client.sh --skills-only  only the agent skills and hook: no build, no restart
#   fleet/install-client.sh --check    print what this machine runs, as one table; changes nothing
#
# A full install also sets up fleet/updater.mjs on a timer: when the Board asks machines to
# update, this checkout pulls and refreshes its skills on its own (never restarting T3).
#
# A `t3 update` installs a fresh upstream client; re-run this afterwards.
# Run from a T3 chat, the update/swap/restart step is handed to a separate job (systemd on
# Linux, launchd on a Mac), since the restart kills the chat; it logs to fleet/install.log and
# the outcome lands in ~/.config/t3-fleet/last-install.json. First install on a new machine:
# clone, then fleet/setup.sh (see fleet/README.md).
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
t3_home="${T3CODE_HOME:-$HOME/.t3}"
state_file="$t3_home/runtime/service-state.json"
log_file="$repo_root/fleet/install.log"

# Detached runs and fresh shells may not have these on PATH yet.
export PATH="$PATH:$HOME/.local/bin"
if ! command -v vp >/dev/null && [[ -f "$HOME/.config/vite-plus/env" ]]; then
  # shellcheck disable=SC1091
  . "$HOME/.config/vite-plus/env"
fi
# No global vp: use the repo's own copy, installed with its dependencies.
if ! command -v vp >/dev/null && [[ -x "$repo_root/node_modules/.bin/vp" ]]; then
  export PATH="$repo_root/node_modules/.bin:$PATH"
fi
# The repo's vp needs a pnpm on PATH; use the one vp already downloaded for this repo's pinned
# version when none is (a machine whose shell never got vp's setup, run from the updater).
if ! command -v pnpm >/dev/null; then
  pinned="$(sed -n 's/.*"packageManager": *"pnpm@\([^"]*\)".*/\1/p' "$repo_root/package.json")"
  vp_pnpm="$HOME/.local/share/vite-plus/package_manager/pnpm/$pinned/pnpm/bin"
  if [[ -n "$pinned" && -x "$vp_pnpm/pnpm" ]]; then
    export PATH="$PATH:$vp_pnpm"
  fi
fi

build=1 force=0 restore=0 update=0 detached=0 skills_only=0 check=0 hub=""
args=("$@")
for ((i = 0; i < ${#args[@]}; i++)); do
  arg="${args[$i]}"
  case "$arg" in
    --hub) i=$((i + 1)); hub="${args[$i]:-}"; [[ -n "$hub" ]] || { echo "--hub needs the hub's URL" >&2; exit 2; } ;;
    --hub=*) hub="${arg#--hub=}" ;;
    --no-build) build=0 ;;
    --skills-only) skills_only=1 ;;
    --check) check=1 ;;
    --force) force=1 ;;
    --restore) restore=1 ;;
    --update) update=1 ;;
    --detached) detached=1 ;; # internal: already running in its own systemd job
    -h | --help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [[ ! -f "$state_file" ]]; then
  echo "No T3 Code install found at $t3_home (missing runtime/service-state.json)." >&2
  exit 1
fi

installed_version() {
  sed -n 's/.*"activeVersion": *"\([^"]*\)".*/\1/p' "$state_file"
}

client_paths() {
  client_dir="$t3_home/runtime/versions/$(installed_version)/client"
  backup_dir="$client_dir.upstream"
}

# The fleet's T3 server (fleet/build-server.sh, on the hub): the same release plus the fleet's
# server changes, such as reporting chats to the hub. Only the program is swapped; chats,
# projects and settings stay in $t3_home/userdata, and a copy of the chat database is kept first.
fleet_target() {
  local os arch
  case "$(uname -s)" in Linux) os=linux ;; Darwin) os=darwin ;; *) return 1 ;; esac
  case "$(uname -m)" in x86_64 | amd64) arch=x64 ;; arm64 | aarch64) arch=arm64 ;; *) return 1 ;; esac
  echo "$os-$arch"
}

file_sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

# A consistent copy of the chat database while T3 runs (SQLite's online backup); keeps the last 3.
backup_chats() {
  local dir="$t3_home/userdata/backups"
  mkdir -p "$dir"
  node - "$t3_home/userdata/statev2.sqlite" "$dir/statev2-$(date -u +%Y%m%d-%H%M%S).sqlite" <<'NODE'
const NodeSqlite = require("node:sqlite");
const [from, to] = process.argv.slice(2);
const db = new NodeSqlite.DatabaseSync(from, { readOnly: true });
NodeSqlite.backup(db, to).then(() => db.close()).catch((error) => { console.error(String(error)); process.exit(1); });
NODE
  # shellcheck disable=SC2012
  ls -1t "$dir"/statev2-*.sqlite 2>/dev/null | tail -n +4 | xargs -r rm -f
}

install_fleet_server() {
  local hub_url target meta want_version sha bin_dir staging
  hub_url="$(cat "$HOME/.config/t3-fleet/hub-url" 2>/dev/null || true)"
  target="$(fleet_target)" || { echo "Fleet server: no build for this kind of machine; kept the standard server."; return 0; }
  if [[ -z "$hub_url" ]] || ! meta="$(curl -fsS --max-time 20 "$hub_url/fleet/server/main/meta.json")"; then
    echo "Fleet server: none on the hub; kept the standard server."
    return 0
  fi
  read -r want_version sha < <(node -e 'const m = JSON.parse(process.argv[1]); console.log(m.version, m.files?.[process.argv[2]]?.sha256 ?? "-")' "$meta" "$target")
  if [[ "$want_version" != "$(installed_version)" || "$sha" == "-" ]]; then
    echo "Fleet server: the hub's build is for t3 $want_version, not this machine's $(installed_version) on $target; kept the standard server."
    return 0
  fi
  bin_dir="$t3_home/runtime/versions/$(installed_version)"
  if [[ -f "$bin_dir/t3.upstream" && "$(file_sha256 "$bin_dir/t3")" == "$sha" ]]; then
    printf '%s\n' "$sha" >"$HOME/.config/t3-fleet/server-sha"
    echo "Fleet server: already this build."
    return 0
  fi
  staging="$bin_dir/t3.fleet-staging"
  curl -fsS --max-time 900 -o "$staging" "$hub_url/fleet/server/main/t3-$target"
  if [[ "$(file_sha256 "$staging")" != "$sha" ]]; then
    rm -f "$staging"
    echo "Fleet server: the download didn't match the hub's checksum; kept the standard server." >&2
    return 0
  fi
  chmod +x "$staging"
  # A Mac only runs a program that's signed; a local (ad-hoc) signature is enough here.
  if [[ "$(uname -s)" == Darwin ]] && ! codesign --sign - --force "$staging"; then
    rm -f "$staging"
    echo "Fleet server: couldn't sign it on this Mac; kept the standard server." >&2
    return 0
  fi
  if ! backup_chats; then
    rm -f "$staging"
    echo "Fleet server: couldn't copy the chat database first; kept the standard server." >&2
    return 0
  fi
  [[ -f "$bin_dir/t3.upstream" ]] || cp -a "$bin_dir/t3" "$bin_dir/t3.upstream"
  mv "$staging" "$bin_dir/t3"
  mkdir -p "$HOME/.config/t3-fleet"
  printf '%s\n' "$sha" >"$HOME/.config/t3-fleet/server-sha"
  echo "Fleet server: installed ($target). Chats untouched; a copy is in $t3_home/userdata/backups."
  echo "The standard server is kept at $bin_dir/t3.upstream; undo with: fleet/install-client.sh --restore"
}

# #88: this machine's own fleet hub key, made once and kept (only machines with a hub). T3 sends it
# with its chat reports and derives each chat's token from it. Never printed.
install_machine_key() {
  local file="$HOME/.config/t3-fleet/machine-key"
  [[ -f "$HOME/.config/t3-fleet/hub-url" ]] || return 0
  if [[ -s "$file" ]]; then
    echo "Fleet hub key: kept this machine's key."
    return 0
  fi
  node -e '
const fs = require("node:fs");
try {
  fs.writeFileSync(process.argv[1], require("node:crypto").randomBytes(32).toString("base64url") + "\n", { mode: 0o600, flag: "wx" });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}' "$file"
  echo "Fleet hub key: made this machine's own key (private to this user)."
}

# Agent skills that teach agents the fork's features, for Claude Code and Codex.
install_agent_skills() {
  local skill name target
  for skill in "$repo_root"/fleet/skills/*/; do
    [[ -f "$skill/SKILL.md" ]] || continue
    name="$(basename "$skill")"
    for target in "$HOME/.claude/skills" "$HOME/.codex/skills"; do
      [[ -d "$(dirname "$target")" ]] || continue
      mkdir -p "$target/$name"
      cp -a "$skill/." "$target/$name/"
    done
    # Files a skill dropped (#68 retired the old Desk flow) would linger after a copy.
    [[ "$name" == dev-desk ]] && for target in "$HOME/.claude/skills" "$HOME/.codex/skills"; do
      rm -f "$target/dev-desk/OLD-FLOW.md" "$target/dev-desk/doForm.mjs" "$target/dev-desk/doForm.test.mjs"
    done
    echo "Installed agent skill $name."
  done
}

# The old Desk flow added a Stop hook (dev-desk's `report --hook`) that reported every turn to a
# planner, and a question-sheet skill. Both are retired: remove them where an earlier install put
# them, and leave every other setting as it is.
remove_retired() {
  local target
  for target in "$HOME/.claude/skills" "$HOME/.codex/skills"; do
    [[ -d "$target/t3-questions" ]] && rm -rf "$target/t3-questions" && echo "Removed retired skill t3-questions."
  done
  local settings="$HOME/.claude/settings.json"
  [[ -f "$settings" ]] || return 0
  node - "$settings" <<'NODE'
const fs = require("node:fs");
const file = process.argv[2];
let settings;
try { settings = JSON.parse(fs.readFileSync(file, "utf8")); } catch { process.exit(0); }
const isReport = (hook) => /dev-desk\/desk\.mjs"? report --hook/.test(String(hook.command ?? ""));
const groups = settings.hooks?.Stop;
if (!Array.isArray(groups) || !groups.some((group) => (group.hooks ?? []).some(isReport))) process.exit(0);
const kept = groups
  .map((group) => ({ ...group, hooks: (group.hooks ?? []).filter((hook) => !isReport(hook)) }))
  .filter((group) => group.hooks.length > 0);
if (kept.length) settings.hooks.Stop = kept;
else delete settings.hooks.Stop;
if (Object.keys(settings.hooks).length === 0) delete settings.hooks;
fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
console.log("Removed the retired turn-report Stop hook from ~/.claude/settings.json.");
NODE
}

# The end-of-turn check (#6, stale asks): a Claude Stop hook that, in a T3 chat with something
# still in Rigo's court, asks the agent once to clear what the turn settled. Silent otherwise.
# Added once; every other hook and setting stays as it is.
install_asks_hook() {
  [[ -d "$HOME/.claude" ]] || return 0
  local settings="$HOME/.claude/settings.json"
  node - "$settings" <<'NODE'
const fs = require("node:fs");
const file = process.argv[2];
let settings = {};
if (fs.existsSync(file)) {
  try { settings = JSON.parse(fs.readFileSync(file, "utf8")); } catch { console.log("~/.claude/settings.json isn't valid JSON: skipped the end-of-turn asks hook."); process.exit(0); }
}
const isAsks = (hook) => /dev-desk\/desk\.mjs"? asks --hook/.test(String(hook.command ?? ""));
settings.hooks ??= {};
const groups = Array.isArray(settings.hooks.Stop) ? settings.hooks.Stop : [];
if (groups.some((group) => (group.hooks ?? []).some(isAsks))) process.exit(0);
groups.push({
  hooks: [
    { type: "command", command: 'node "$HOME/.claude/skills/dev-desk/desk.mjs" asks --hook', timeout: 10 },
  ],
});
settings.hooks.Stop = groups;
fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
console.log("Added the end-of-turn asks hook to ~/.claude/settings.json.");
NODE
}

# The release guard (#65): a Claude PreToolUse hook on Bash that blocks deploys and releases
# without a release batch Rigo approved, marking a Work Item Done, and git push --force.
# Added once; every other hook and setting stays as it is.
install_guard_hook() {
  [[ -d "$HOME/.claude" ]] || return 0
  local settings="$HOME/.claude/settings.json"
  node - "$settings" <<'NODE'
const fs = require("node:fs");
const file = process.argv[2];
let settings = {};
if (fs.existsSync(file)) {
  try { settings = JSON.parse(fs.readFileSync(file, "utf8")); } catch { console.log("~/.claude/settings.json isn't valid JSON: skipped the release guard hook."); process.exit(0); }
}
const isGuard = (hook) => /dev-desk\/guardHook\.mjs/.test(String(hook.command ?? ""));
settings.hooks ??= {};
const groups = Array.isArray(settings.hooks.PreToolUse) ? settings.hooks.PreToolUse : [];
if (groups.some((group) => (group.hooks ?? []).some(isGuard))) process.exit(0);
groups.push({
  matcher: "Bash",
  hooks: [{ type: "command", command: 'node "$HOME/.claude/skills/dev-desk/guardHook.mjs"', timeout: 15 }],
});
settings.hooks.PreToolUse = groups;
fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`);
console.log("Added the release guard hook to ~/.claude/settings.json.");
NODE
}

# Runs fleet/updater.mjs every 2 minutes: a systemd user timer on Linux and WSL, launchd on a Mac.
install_updater() {
  local node updater="$repo_root/fleet/updater.mjs"
  node="$(command -v node)" || { echo "No node on PATH: skipped the fleet updater."; return 0; }
  if [[ "$(uname)" == "Darwin" ]]; then
    local plist="$HOME/Library/LaunchAgents/com.t3.fleet-updater.plist"
    mkdir -p "$(dirname "$plist")"
    cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.t3.fleet-updater</string>
  <key>ProgramArguments</key><array><string>$node</string><string>$updater</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict>
  <key>StartInterval</key><integer>120</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$repo_root/fleet/updater.log</string>
  <key>StandardErrorPath</key><string>$repo_root/fleet/updater.log</string>
</dict></plist>
PLIST
    launchctl bootout "gui/$(id -u)/com.t3.fleet-updater" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$plist"
    echo "Fleet updater: on (launchd, every 2 minutes)."
  elif systemctl --user show-environment >/dev/null 2>&1; then
    local units="$HOME/.config/systemd/user"
    mkdir -p "$units"
    cat >"$units/t3-fleet-updater.service" <<UNIT
[Unit]
Description=Fleet updater: pull and refresh agent skills when the Board asks
[Service]
Type=oneshot
Environment=PATH=$PATH
ExecStart=$node $updater
UNIT
    cat >"$units/t3-fleet-updater.timer" <<UNIT
[Unit]
Description=Check the fleet hub for update requests every 2 minutes
[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
[Install]
WantedBy=timers.target
UNIT
    systemctl --user daemon-reload
    systemctl --user enable --now t3-fleet-updater.timer >/dev/null
    echo "Fleet updater: on (systemd timer, every 2 minutes)."
  else
    echo "Fleet updater: no systemd or launchd here; run 'node $updater' to update by hand."
  fi
}

# t3's launchd restart runs `launchctl bootout --wait`, which older macOS (Sonoma and earlier)
# rejects, so its bootstrap then fails with EIO. Boot the agent out plainly, wait, and load it again.
restart_launch_agent() {
  local plist="$HOME/Library/LaunchAgents/com.t3tools.t3code.service.plist"
  local target="gui/$(id -u)/com.t3tools.t3code.service" i=0
  [[ "$(uname)" == "Darwin" && -f "$plist" ]] || return 1
  echo "Restarting T3's launch agent directly..."
  launchctl bootout "$target" 2>/dev/null || true
  while ((i < 100)) && launchctl print "$target" >/dev/null 2>&1; do
    sleep 1
    i=$((i + 1))
  done
  launchctl bootstrap "gui/$(id -u)" "$plist"
}

restart_service() {
  if t3 service restart || restart_launch_agent; then
    restarted=1
    return 0
  fi
  echo "Couldn't restart T3's background service. 't3 service status' says:"
  t3 service status 2>&1 | sed 's/^/  /' | head -5
  echo "If it asks for a repair, run: t3 service install (it restarts T3)."
}

# Restarting the service kills every agent it launched, including a chat that
# is running this script. Re-run the rest in its own systemd job instead.
detach_if_inside_t3() {
  [[ "$detached" == 1 ]] && return 0
  grep -q 'app-t3code' /proc/self/cgroup 2>/dev/null || [[ -n "${T3CODE_THREAD_ID:-}" ]] || return 0
  local args=(--detached --no-build)
  [[ "$restore" == 1 ]] && args+=(--restore)
  [[ "$update" == 1 ]] && args+=(--update)
  [[ "$force" == 1 ]] && args+=(--force)
  local job="t3-fleet-install-$$"
  local run="sleep 3; '$repo_root/fleet/install-client.sh' ${args[*]} >>'$log_file' 2>&1"
  printf 'Install started %s from a T3 chat; the rest runs in job %s.\n' "$(date)" "$job" >"$log_file"
  if [[ "$(uname)" == "Darwin" ]]; then
    local plist="$HOME/Library/LaunchAgents/com.t3.$job.plist"
    cat >"$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.t3.$job</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>-c</string>
    <string>$run; rm -f '$plist'; launchctl bootout gui/\$(id -u)/com.t3.$job</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string><key>T3CODE_HOME</key><string>$t3_home</string></dict>
  <key>RunAtLoad</key><true/>
</dict></plist>
PLIST
    launchctl bootstrap "gui/$(id -u)" "$plist"
  elif command -v systemd-run >/dev/null; then
    systemd-run --user --collect --quiet --unit="$job" \
      --setenv=PATH="$PATH" --setenv=T3CODE_HOME="$t3_home" bash -c "$run"
  else
    echo "Inside T3 with no systemd or launchd to hand the restart to: run this from a terminal." >&2
    exit 1
  fi
  echo "Running inside T3: the swap and restart continue in job $job."
  echo "T3 restarts in a few seconds (this chat may stop). Then check: fleet/install-client.sh --check"
  exit 0
}

# One line per thing this machine runs, so a new chat can confirm an install without the log.
check_machine() {
  local head commit timer hub_url hub_ok skills
  head="$(git -C "$repo_root" rev-parse --short HEAD)"
  commit="$(cut -c1-10 "$HOME/.config/t3-fleet/client-commit" 2>/dev/null || echo none)"
  if [[ "$(uname)" == "Darwin" ]]; then
    timer="$(launchctl print "gui/$(id -u)/com.t3.fleet-updater" >/dev/null 2>&1 && echo on || echo off)"
  else
    timer="$(systemctl --user is-active t3-fleet-updater.timer 2>/dev/null || true)"
  fi
  hub_url="$(cat "$HOME/.config/t3-fleet/hub-url" 2>/dev/null || true)"
  hub_ok="$([[ -n "$hub_url" ]] && curl -fsS -o /dev/null --max-time 10 "$hub_url/fleet/updates" && echo reachable || echo "not reachable")"
  skills="$(diff -rq "$repo_root/fleet/skills/dev-desk" "$HOME/.claude/skills/dev-desk" >/dev/null 2>&1 && echo current || echo stale)"
  printf '%-16s %-14s %s\n' check expected found \
    "t3 version" "$(fork_release)" "$(installed_version)" \
    "fleet client" "$head" "$commit" \
    "updater" "on" "$timer" \
    "hub" "reachable" "${hub_url:-none} $hub_ok" \
    "skills" "current" "$skills" \
    "server" "fleet" "$([[ -f "$t3_home/runtime/versions/$(installed_version)/t3.upstream" ]] && echo fleet || echo standard)"
  [[ -f "$HOME/.config/t3-fleet/last-install.json" ]] &&
    echo "Last install: $(cat "$HOME/.config/t3-fleet/last-install.json")"
  return 0
}

# The upstream release this branch is built on: plain release tags only, never nightlies.
fork_release() {
  local tag
  tag="$(git -C "$repo_root" describe --tags --abbrev=0 --match 'v[0-9]*' --exclude '*-*' 2>/dev/null || true)"
  echo "${tag#v}"
}

if [[ "$check" == 1 ]]; then
  check_machine
  exit 0
fi

if [[ "$skills_only" == 1 ]]; then
  install_agent_skills
  remove_retired
  install_asks_hook
  install_guard_hook
  exit 0
fi

if [[ "$restore" == 1 ]]; then
  client_paths
  if [[ ! -d "$backup_dir" ]]; then
    echo "Nothing to restore: no $backup_dir." >&2
    exit 1
  fi
  detach_if_inside_t3
  rm -rf "$client_dir"
  mv "$backup_dir" "$client_dir"
  echo "Restored the upstream client for t3 $(installed_version)."
  server_dir="$t3_home/runtime/versions/$(installed_version)"
  if [[ -f "$server_dir/t3.upstream" ]]; then
    mv "$server_dir/t3.upstream" "$server_dir/t3"
    rm -f "$HOME/.config/t3-fleet/server-sha"
    echo "Restored the standard t3 server."
  fi
  restart_service
  exit 0
fi

fork_version="$(fork_release)"
if [[ ! "$fork_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Can't tell which t3 release this branch is built on (no v<x.y.z> tag in its history)." >&2
  echo "Fetch the release tags (git fetch --tags origin) and try again." >&2
  exit 1
fi
needs_update=0
machine_version="$(installed_version)"
if [[ -n "$fork_version" && "$fork_version" != "$machine_version" ]]; then
  newest="$(node -e 'const [a, b] = process.argv.slice(1); const n = (v) => v.split(/[.-]/).map(Number);
const [x, y] = [n(a), n(b)]; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) { console.log(x[i] > y[i] ? a : b); process.exit(0); }
console.log(a);' "$fork_version" "$machine_version")"
  if [[ "$newest" == "$machine_version" ]]; then
    # Never move a machine back: the fork has to catch up with it instead.
    cat >&2 <<EOF
The fleet build is behind this machine: it's based on t3 $fork_version, and this machine runs
t3 $machine_version. Installing it would need a downgrade, which the fleet never does.
Bring the fleet branch up to v$machine_version (or newer) first; this machine's agent skills
stay current meanwhile (fleet/install-client.sh --skills-only).
EOF
    [[ "$force" == 1 ]] || exit 1
  elif [[ "$update" == 1 ]]; then
    needs_update=1
  elif [[ "$force" != 1 ]]; then
    cat >&2 <<EOF
This machine runs t3 $machine_version; the fleet build is based on t3 $fork_version.
The web client and server must match. To move this machine up to $fork_version and install:
  fleet/install-client.sh --update
EOF
    exit 1
  fi
fi

if [[ "$detached" != 1 ]]; then
  echo "This install will:"
  [[ "$build" == 1 ]] && echo "  - install dependencies from the lockfile and build the web client"
  echo "  - copy the fleet's agent skills into ~/.claude/skills (and ~/.codex/skills), replacing them"
  echo "  - make sure ~/.claude/settings.json has the end-of-turn questions hook and the release guard"
  echo "  - turn on the fleet updater (every 2 minutes; pulls and refreshes skills, never restarts)"
  [[ "$needs_update" == 1 ]] && echo "  - move t3 $machine_version up to $fork_version"
  echo "  - swap in the fleet client and, when the hub has one for this machine, the fleet's T3 server"
  echo "    (a copy of the chat database is kept first; chats and settings stay as they are)"
  echo "  - restart T3, which stops every chat running on this machine"
fi

if [[ "$build" == 1 ]]; then
  # Untracked copies beside tracked files (FleetNav.ts beside FleetNav.tsx) win module
  # resolution and fail the build; name them instead of a wall of MISSING_EXPORT errors.
  node "$repo_root/fleet/strayFiles.mjs" "$repo_root"
  node "$repo_root/fleet/caseCollisions.mjs" "$repo_root"
  (cd "$repo_root" && vp install --frozen-lockfile && vp run --filter @t3tools/web build)
fi
dist_dir="$repo_root/apps/web/dist"
if [[ ! -f "$dist_dir/index.html" ]]; then
  echo "No build at $dist_dir; run without --no-build." >&2
  exit 1
fi

install_agent_skills
remove_retired
install_asks_hook
install_guard_hook
# Run by the updater itself (the Board's Install): re-registering it would stop this very run.
if [[ -n "${T3_FLEET_FROM_UPDATER:-}" ]]; then
  echo "Fleet updater: left as it is (this install was started by it)."
else
  install_updater
fi
if [[ -n "$hub" ]]; then
  mkdir -p "$HOME/.config/t3-fleet"
  printf '%s\n' "$hub" > "$HOME/.config/t3-fleet/hub-url"
  echo "Agents here publish artifacts to $hub."
fi
install_machine_key

detach_if_inside_t3

before_version="$(installed_version)"
# The outcome, for a chat that couldn't watch: written however the run ends.
record_install() {
  local code=$?
  mkdir -p "$HOME/.config/t3-fleet"
  printf '{"at":"%s","before":"%s","after":"%s","commit":"%s","result":"%s"}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$before_version" "$(installed_version)" \
    "$(git -C "$repo_root" rev-parse --short HEAD)" "$([[ $code == 0 ]] && echo ok || echo "failed ($code)")" \
    >"$HOME/.config/t3-fleet/last-install.json"
}
trap record_install EXIT
restarted=0

if [[ "$needs_update" == 1 ]]; then
  echo "Moving t3 $(installed_version) to the fork's version $fork_version..."
  if ! t3 update "$fork_version" -y; then
    # The old t3's own restart can fail after the new version is in place (older macOS rejects
    # its `launchctl bootout --wait`); restart_service below restarts it another way.
    [[ "$(installed_version)" == "$fork_version" ]] || exit 1
    echo "t3 $fork_version is installed but its restart failed; restarting it below."
  fi
fi

client_paths
if [[ ! -d "$client_dir" && ! -d "$backup_dir" ]]; then
  echo "Installed version $(installed_version) has no client directory at $client_dir." >&2
  exit 1
fi

# Keep the first upstream copy only, so repeated installs never back up a fork build.
if [[ ! -d "$backup_dir" ]]; then
  cp -a "$client_dir" "$backup_dir"
fi
staging="$client_dir.fleet-staging"
rm -rf "$staging"
cp -a "$dist_dir" "$staging"
rm -rf "$client_dir"
mv "$staging" "$client_dir"
mkdir -p "$HOME/.config/t3-fleet"
git -C "$repo_root" rev-parse HEAD >"$HOME/.config/t3-fleet/client-commit"
echo "Installed the fleet board client into t3 $(installed_version) ($client_dir)."
echo "Upstream copy kept at $backup_dir; undo with: fleet/install-client.sh --restore"
install_fleet_server
restart_service
echo "t3 $(installed_version) · fleet $(git -C "$repo_root" rev-parse --short HEAD) · $([[ $restarted == 1 ]] && echo restarted || echo "not restarted") · check: fleet/install-client.sh --check"
