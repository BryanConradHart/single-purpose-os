#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
helper="$root/shared/files/greenboot-check-container"
temp=$(mktemp -d)
trap 'rm -rf "$temp"' EXIT
mkdir "$temp/bin"

cat >"$temp/bin/podman" <<'EOF'
#!/usr/bin/env bash
if [[ $1 == image && $2 == exists ]]; then
  [[ ${FAKE_IMAGE_PRESENT:-1} == 1 ]]
elif [[ $1 == ps && ${FAKE_CONTAINER_RUNNING:-0} == 1 ]]; then
  printf '%s\n' test-container
fi
EOF
chmod +x "$temp/bin/"*

check_status() {
  local expected=$1
  shift
  local actual=0
  if env PATH="$temp/bin:$PATH" RUNNING_DEADLINE=0 PULL_DEADLINE=0 "$@" \
    bash "$helper" example/image test-container; then
    actual=0
  else
    actual=$?
  fi
  if [[ $actual -ne $expected ]]; then
    echo "expected exit $expected, got $actual for $*" >&2
    exit 1
  fi
}

check_status 1 env FAKE_IMAGE_PRESENT=1
check_status 1 env FAKE_IMAGE_PRESENT=0
check_status 0 env FAKE_CONTAINER_RUNNING=1
