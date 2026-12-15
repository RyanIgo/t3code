#!/usr/bin/env bash
# The hub's SSH address, one default for every fleet script that copies to or from the hub.
# The "t3hub" SSH alias exists only on some machines; elsewhere the hub takes root over Tailscale
# (root@t3-hub, as deploys use). An address given on the command line always wins.
#
#   source fleet/hub-host.sh; host="$(hub_ssh_host "$given")"
hub_ssh_host() {
  if [[ -n "${1:-}" ]]; then
    echo "$1"
  elif ssh -o BatchMode=yes -o ConnectTimeout=6 t3hub true 2>/dev/null; then
    echo t3hub
  else
    echo root@t3-hub
  fi
}
