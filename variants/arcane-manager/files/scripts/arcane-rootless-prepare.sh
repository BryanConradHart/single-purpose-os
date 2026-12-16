#!/usr/bin/env bash
# Build-time preparation for rootless Podman projects managed by Arcane.
# The shared core-rootless.conf tmpfiles rule creates core's home and linger
# marker on every boot. Rootless Podman also needs subordinate ID ranges.
set -euo pipefail

# Preserve any existing subordinate ID mappings.
grep -q '^core:' /etc/subuid || echo 'core:100000:65536' >> /etc/subuid
grep -q '^core:' /etc/subgid || echo 'core:100000:65536' >> /etc/subgid
