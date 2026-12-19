#!/usr/bin/env bash
# Build-time preparation for rootless Podman projects managed by Arcane.
# The shared spos-rootless.conf tmpfiles rule creates _spos's home and linger
# marker on every boot. Rootless Podman also needs subordinate ID ranges.
set -euo pipefail

# Preserve any existing subordinate ID mappings. The range is keyed by _spos's
# pinned UID (5680), not the account name, so it does not depend on the account
# resolving; systemd-sysusers pins _spos to 5680 (see spos-sysusers.conf).
grep -q '^5680:' /etc/subuid || echo '5680:100000:65536' >> /etc/subuid
grep -q '^5680:' /etc/subgid || echo '5680:100000:65536' >> /etc/subgid
