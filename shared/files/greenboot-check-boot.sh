#!/usr/bin/env bash
# Required check: the booted ostree deployment is the default one and is in a
# clean state (nothing staged or pending that failed to take effect).
#
# `ostree admin status` marks the booted deployment with a leading `*` and
# appends `(staged)` / `(pending)` / `(finalization locked)` / `(rollback)`
# suffixes; it never prints "finalized" (that wording belongs to `bootc
# status`). A booted deployment carrying a staged/pending marker means the
# last update did not cleanly take effect, and a rollback is the recovery.
set -euo pipefail

[[ -e /run/ostree-booted ]] || exit 0

booted=$(ostree admin status | awk 'NR==1')
[[ -n $booted ]] || {
  echo "ostree admin status produced no output"
  exit 1
}
[[ $booted == \** ]] || {
  echo "booted deployment is not the default: $booted"
  exit 1
}
case $booted in
  *"(staged)"* | *"(pending)"* | *"(finalization locked)"*)
    echo "booted deployment is not finalized: $booted"
    exit 1
    ;;
esac
