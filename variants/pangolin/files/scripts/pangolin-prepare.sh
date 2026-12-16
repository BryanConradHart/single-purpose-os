#!/usr/bin/env bash
# Build-time preparation for the rootless Pangolin stack.
#
# Pangolin runs rootless as `core`, which needs three things the shared
# provisioning does not provide:
#  - a home directory (provision-user creates core with `useradd -M`, and
#    rootless Podman keeps its image and container storage under $HOME);
#  - a subuid/subgid range (rootless Podman cannot map uids without one);
#  - lingering, so systemd starts core's user manager at boot with no login
#    at all. The image ships a tmpfiles rule to recreate the linger marker on
#    every boot, including after bootc updates preserve the host's /var.
set -euo pipefail

# core is the first regular user on the image, so it gets uid/gid 1000, which
# is also the directory name the Quadlet user-unit search paths use.
install -d -m 0700 -o 1000 -g 1000 /var/home/core

grep -q '^core:' /etc/subuid || echo 'core:100000:65536' >> /etc/subuid
grep -q '^core:' /etc/subgid || echo 'core:100000:65536' >> /etc/subgid
