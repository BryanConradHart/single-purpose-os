#!/usr/bin/env bash
# Wanted check (warn-only): the registry serving this image's update source
# answers. Never rolls anything back: an outage here is almost never caused by
# the new deployment, and a pinned or changed registry must not lock the boot.
# Reads the live image reference from bootc, so it follows registry changes.
set -uo pipefail

ref=$(bootc status --format json 2>/dev/null \
  | jq -r '[.[].image.reference?][]?' 2>/dev/null | head -n1)
[[ -z $ref || $ref == null ]] && {
  echo "no bootc image reference found; skipping update platform check"
  exit 0
}

registry=${ref%%/*}
[[ $registry == *.* || $registry == *:*[0-9] ]] || {
  echo "$registry is not a registry hostname; skipping update platform check"
  exit 0
}

status=$(curl -o /dev/null -m 10 -sw '%{http_code}' "https://${registry}/v2/" || echo 000)
if [[ $status == 2* || $status == 401 ]]; then
  # 401 is the expected unauthenticated ping response from a healthy registry.
  echo "update registry ${registry} is reachable"
  exit 0
fi

echo "cannot reach update registry ${registry} (HTTP ${status}); further updates may not be possible"
exit 1
