#!/usr/bin/env bash
# Required check: the pangolin container reaches running state after a
# fresh deployment. The stack is rootless (user core, uid 1000), so this
# queries core's Podman service instead of the root one.
#
# Deadline logic mirrors /usr/libexec/greenboot-check-container: the normal
# case is a cached image and a start within seconds, but the first boot after
# a `bootc switch` has no cached images, so the units pull in-line and that
# can take many minutes while looking identical to "pod never starts".
set -uo pipefail

# Every unit is gated on the machine config; before it is supplied there is
# no purpose service to check.
[[ -f /etc/pangolin/config/config.yml ]] || exit 0

poll=5
running_deadline=${RUNNING_DEADLINE:-120}
pull_deadline=${PULL_DEADLINE:-600}

# Query core's Podman directly (no API socket needed). The environment
# variables are all rootless podman requires; linger guarantees core's user
# manager (and therefore the units) starts at boot.
as_core() {
  runuser -u core -- env HOME=/var/home/core XDG_RUNTIME_DIR=/run/user/1000 "$@"
}

waiting_for_image=0
deadline=$running_deadline

# Poll the pangolin container, not the pod: a pod reports Running as soon
# as its infra container starts, which says nothing about the purpose
# containers. `podman run --pod` pulls the image before creating the
# container, so a missing container also drives the pull-detection below.
while ! as_core podman ps --filter "name=^pangolin$" --format '{{.Names}}' 2>/dev/null | grep -qx pangolin; do
  if (( ! waiting_for_image )) && ! as_core podman image exists docker.io/fosrl/pangolin:latest 2>/dev/null; then
    waiting_for_image=1
    deadline=$(( SECONDS + pull_deadline ))
    echo "pangolin image not in core's storage; waiting for first-boot pull"
  fi
  if (( SECONDS >= deadline )); then
    echo "container pangolin is not running after ${SECONDS}s"
    exit 1
  fi
  sleep "$poll"
done
