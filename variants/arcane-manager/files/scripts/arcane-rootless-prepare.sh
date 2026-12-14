#!/usr/bin/env bash
# Build-time preparation for rootless Podman projects managed by Arcane.
#
# The Arcane agent and manager run as system services against the rootful
# podman.socket, so rootful projects need nothing extra. Rootless projects run
# under `core`'s user Podman, which needs three things the shared provisioning
# does not provide:
#  - a home directory (provision-user.sh creates core with `useradd -M`, and
#    rootless Podman keeps its image and container storage under $HOME);
#  - a subuid/subgid range (rootless Podman cannot map uids without one);
#  - lingering, so systemd starts core's user manager at boot with no login.
#    The user podman.socket lives in that manager, so this is what makes
#    rootless projects start headlessly after a reboot.
set -euo pipefail

# core is the first regular user on the image, so it gets uid/gid 1000, which
# is also the directory name the Quadlet user-unit search paths use.
install -d -m 0700 -o 1000 -g 1000 /var/home/core

grep -q '^core:' /etc/subuid || echo 'core:100000:65536' >> /etc/subuid
grep -q '^core:' /etc/subgid || echo 'core:100000:65536' >> /etc/subgid

mkdir -p /var/lib/systemd/linger
touch /var/lib/systemd/linger/core