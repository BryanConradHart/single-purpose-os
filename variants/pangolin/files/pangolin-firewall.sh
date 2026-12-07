#!/usr/bin/env bash
# Make sure Pangolin's ports are allowed in firewalld's default zone.
#
# The base image installs firewalld but leaves it disabled, so inbound is
# unrestricted by default. This runs from a drop-in on firewalld.service,
# so it only ever executes on a host that has chosen to enable firewalld;
# there the default zone would otherwise drop Pangolin's ports and the
# dashboard would be unreachable.
#
# It only ever adds the image-shipped `pangolin` service to the zone
# firewalld already uses as default. It never changes the default zone,
# never enables firewalld, and never removes anything, so it cannot lock
# out SSH. Every failure path exits 0: a closed port is recoverable, but
# failing firewalld's startup would take the whole host down with it.
set -uo pipefail

service=pangolin

if firewall-cmd --state >/dev/null 2>&1; then
  if ! firewall-cmd --query-service "$service" >/dev/null 2>&1; then
    # Runtime and permanent together, rather than permanent plus a reload:
    # firewalld's FlushAllOnReload would wipe the rules netavark added for
    # Podman, and the runtime call takes effect without one.
    firewall-cmd --add-service="$service" >/dev/null 2>&1 || true
    firewall-cmd --permanent --add-service="$service" || exit 0
  fi
else
  # Enabled but not started: edit the permanent config offline instead.
  zone=$(firewall-offline-cmd --get-default-zone 2>/dev/null) || exit 0
  [[ -n $zone ]] || exit 0
  firewall-offline-cmd --zone="$zone" --query-service "$service" >/dev/null 2>&1 && exit 0
  firewall-offline-cmd --zone="$zone" --add-service="$service" || exit 0
fi

exit 0
