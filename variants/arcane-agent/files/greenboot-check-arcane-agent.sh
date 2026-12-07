#!/usr/bin/env bash
# Required check: the Arcane Agent container reaches running state after a
# fresh deployment. Waits for the container, not for app readiness; the
# deadline stays under systemd's 90s default start timeout.
set -euo pipefail

# The unit is gated on /etc/arcane/agent.env; before the credential file is
# supplied there is no purpose service to check.
[[ -f /etc/arcane/agent.env ]] || exit 0

exec /usr/libexec/greenboot-check-container ghcr.io/getarcaneapp/agent:latest arcane-agent
