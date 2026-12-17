#!/usr/bin/env bash
# Authorize the installer SSH key for the _spos account too, so a key passed to
# `bootc install to-disk --root-ssh-authorized-keys` can log in as _spos, not just root.
#
# NOTE: _spos is a nologin service account (see spos-sysusers.conf), so this key
# is not actually usable to log in as _spos over SSH. The service is kept for
# compatibility; if the nologin model is final, this service can be removed.
#
# _spos is resolved by its pinned UID (5680), not by name: systemd-sysusers
# creates the account at boot, and the home directory / linger marker are owned
# by UID 5680, so nothing here depends on the account name resolving.
set -euo pipefail

spos_uid=5680
root_keys=/root/.ssh/authorized_keys
[[ -s $root_keys ]] || exit 0

# Only share the key when _spos is a real account (uid 5680 present in the
# database). If the account was never created, there is nothing to authorize.
home=$(getent passwd "$spos_uid" | cut -d: -f6) || exit 0
[[ -n $home && $home == /* ]] || exit 0

install -d -m 0700 -o "$spos_uid" -g "$spos_uid" "$home/.ssh"
if [[ ! -s $home/.ssh/authorized_keys ]]; then
  install -m 0600 -o "$spos_uid" -g "$spos_uid" "$root_keys" "$home/.ssh/authorized_keys"
  restorecon -R "$home/.ssh" 2>/dev/null || true
fi
