#!/usr/bin/env bash
# Required check: the Arcane Manager container reaches running state after a
# fresh deployment. Waits for the container, not for app readiness; the
# deadline stays under systemd's 90s default start timeout.
set -euo pipefail

# The unit is gated on setup completion; before enrollment there is no
# purpose service to check.
[[ -f /etc/arcane/manager.env ]] || exit 0

exec /usr/libexec/greenboot-check-container ghcr.io/getarcaneapp/manager:latest arcane-manager
