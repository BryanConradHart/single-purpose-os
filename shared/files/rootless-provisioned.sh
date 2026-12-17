#!/usr/bin/env bash
# Verify the rootless prerequisite before a rootless-dependent service starts.
#
# The rootless Quadlet units and the rootless Podman socket live under the
# pinned UID 5680 (_spos). systemd-sysusers creates _spos at UID 5680, but if a
# different account already holds UID 5680 on this machine, sysusers places
# _spos at another UID instead of adopting the existing account, and the
# UID-5680 paths would then belong to the wrong user. The reliable signal is
# the account's actual UID: if _spos is not at 5680 (or does not exist), the
# rootless stack cannot run correctly, so fail with a clear message instead of
# starting against a wrong-UID socket.
set -euo pipefail

spos_uid=5680

# Resolve _spos's actual UID. If the account does not exist, id fails.
if ! actual_uid=$(id -u _spos 2>/dev/null); then
  echo "rootless prerequisite missing: the _spos account does not exist." >&2
  echo "systemd-sysusers should have created it at boot; the rootless stack cannot start." >&2
  exit 1
fi

if [[ $actual_uid != "$spos_uid" ]]; then
  echo "rootless prerequisite conflict: _spos is uid ${actual_uid}, not ${spos_uid}." >&2
  echo "Another account holds uid ${spos_uid}; sysusers placed _spos elsewhere." >&2
  echo "The rootless stack (Quadlet units under users/${spos_uid}, /run/user/${spos_uid}) cannot" >&2
  echo "run correctly. Free uid ${spos_uid} or run the rootless workload as the existing" >&2
  echo "uid-${spos_uid} account instead." >&2
  exit 1
fi