#!/usr/bin/env bash
# Verify the rootless prerequisite before the rootless-dependent services start.
#
# The rootless stack needs BOTH of these to be true:
#   1. a user exists at the pinned UID 5680 (the Quadlet units, the
#      /run/user/5680 socket, and the subuid/subgid ranges are keyed by UID), and
#   2. that user is named _spos (the linger marker is keyed by user name).
# If either is false the rootless stack cannot run correctly, so this script
# fails and logs which condition was not met. The rootless-dependent services
# Requires= this unit, so they do not start when the check fails.
set -euo pipefail

rootless_uid=5680
rootless_user=_spos

# Condition 1: a user exists at the pinned UID.
if ! getent passwd "$rootless_uid" >/dev/null 2>&1; then
  echo "rootless prerequisite FAILED: no user exists at uid ${rootless_uid}." >&2
  echo "  expected: user ${rootless_user} at uid ${rootless_uid}." >&2
  echo "  systemd-sysusers should have created ${rootless_user} at boot." >&2
  exit 1
fi

# Condition 2: the user at that UID is named _spos.
holder_name=$(getent passwd "$rootless_uid" | cut -d: -f1)
if [[ $holder_name != "$rootless_user" ]]; then
  echo "rootless prerequisite FAILED: uid ${rootless_uid} is held by '${holder_name}', not '${rootless_user}'." >&2
  echo "  expected: user ${rootless_user} at uid ${rootless_uid}." >&2
  echo "  another account holds the pinned uid, so the rootless stack cannot run as ${rootless_user}." >&2
  exit 1
fi