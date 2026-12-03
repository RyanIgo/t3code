#!/usr/bin/env bash
# Prepares an Ubuntu machine (desktop or laptop) to be an always-on remote T3 development
# host on the tailnet. This is the part that needs sudo; run it once from a real terminal:
#
#   sudo fleet/ubuntu-host.sh            everything below
#   sudo fleet/ubuntu-host.sh --no-lid   leave lid and sleep settings alone (desktops)
#
# It installs build tools and Tailscale, lets your user run T3's background service at boot
# (linger) and manage Tailscale (operator), keeps a laptop awake with the lid shut, raises file
# watch limits for dev servers, and lets the firewall accept traffic from the tailnet only.
# Safe to run again. Then, as your normal user: `sudo tailscale up --ssh`, T3, fleet/setup.sh.
set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "Run with sudo: sudo $0 $*" >&2
  exit 1
fi
user="${SUDO_USER:-}"
if [[ -z "$user" || "$user" == root ]]; then
  echo "Run it with sudo from your own account, so it knows which user to set up." >&2
  exit 1
fi

lid=1
for arg in "$@"; do
  case "$arg" in
    --no-lid) lid=0 ;;
    -h | --help) sed -n '2,11p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

step() { printf '\n== %s\n' "$1"; }

step "Packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq \
  build-essential pkg-config git gh curl wget ca-certificates gnupg unzip zip jq \
  ripgrep fd-find tmux htop tree python3-venv sqlite3 openssh-client >/dev/null
echo "Build tools, git, gh, ripgrep, fd, jq, tmux installed."

step "Tailscale"
if ! command -v tailscale >/dev/null; then
  curl -fsSL https://tailscale.com/install.sh | sh
fi
systemctl enable --now tailscaled >/dev/null
# Lets T3 (running as you) add its Tailscale HTTPS route without sudo.
tailscale set --operator="$user" 2>/dev/null &&
  echo "Tailscale: $user is operator." ||
  echo "Tailscale: not logged in yet; operator is set when you run 'sudo tailscale up --ssh --operator=$user'."

step "Background service at boot"
loginctl enable-linger "$user"
echo "Linger on: $user's services (T3, fleet updater) start at boot and survive logout."

step "File watch limits"
cat >/etc/sysctl.d/60-dev-watchers.conf <<'EOF'
# Dev servers, Vite and agents watch many files.
fs.inotify.max_user_watches = 1048576
fs.inotify.max_user_instances = 1024
EOF
sysctl --quiet --system
echo "inotify watches raised."

if [[ "$lid" == 1 ]]; then
  step "Stay awake"
  mkdir -p /etc/systemd/logind.conf.d
  cat >/etc/systemd/logind.conf.d/60-remote-host.conf <<'EOF'
# Remote development host: keep running with the lid shut, on battery or power.
[Login]
HandleLidSwitch=ignore
HandleLidSwitchExternalPower=ignore
HandleLidSwitchDocked=ignore
IdleAction=ignore
EOF
  systemctl mask --quiet sleep.target suspend.target hibernate.target hybrid-sleep.target
  # logind reads the drop-in on its next start; reloading avoids ending the desktop session.
  systemctl kill -s HUP systemd-logind
  echo "Lid close and idle no longer suspend; sleep targets masked."
fi

step "Firewall"
if command -v ufw >/dev/null; then
  ufw allow in on tailscale0 comment 'tailnet' >/dev/null
  ufw --force enable >/dev/null
  echo "ufw on: everything from the tailnet is allowed; nothing else is opened."
fi

step "Next, as $user"
cat <<EOF
  1. sudo tailscale up --ssh --operator=$user   (sign in in the browser; MagicDNS + HTTPS on)
  2. curl -fsSL https://t3.codes/install.sh | T3CODE_VERSION=<fork release> sh && t3 service install
     sudo ~/.t3/runtime/versions/<fork release>/t3 browser setup   (lets T3's built-in browser run)
  3. fleet/setup.sh --hub https://<hub>.<tailnet>.ts.net
  4. t3 service protect                          (keeps T3 and Tailscale alive under memory pressure)
EOF
