#!/usr/bin/env bash
# First-boot generator for the Arcane encryption key.
#
# Arcane encrypts every credential it stores with ARCANE_ENCRYPTION_KEY and
# refuses to start in production without one, so the value cannot ship in the
# image (a shared key would be no key at all). The key is therefore created on
# the machine, once, at first boot. A key supplied through the installation
# customizer is already in place before the first boot, and this script then
# does nothing: a key that ever existed is never replaced, because every secret
# Arcane stored was encrypted with it.
set -euo pipefail

env_file=/etc/arcane/manager.env

# Never touch an existing file, not even to add a missing key: whatever is in
# it is what Arcane already encrypted data with.
if [[ -e $env_file ]]; then
  exit 0
fi

key=$(openssl rand -hex 32)
if [[ ! "$key" =~ ^[[:xdigit:]]{64}$ ]]; then
  echo "Failed to generate a valid Arcane encryption key." >&2
  exit 1
fi

install -d -o root -g root -m 0711 /etc/arcane
umask 077
config_tmp=$(mktemp "${env_file}.XXXXXX")
trap 'rm -f "$config_tmp"' EXIT
cat > "$config_tmp" <<EOF
# Created automatically at first boot because no encryption key was supplied.
# Arcane encrypts the credentials it stores with this key; if it is lost,
# stored secrets are unrecoverable. To use your own key instead, stop the
# service, replace the value below, and start it again:
#   sudo systemctl stop arcane-manager.service
#   sudo systemctl start arcane-manager.service
ARCANE_ENCRYPTION_KEY=${key}
EOF
chown root:root "$config_tmp"
chmod 0600 "$config_tmp"
mv "$config_tmp" "$env_file"
trap - EXIT
