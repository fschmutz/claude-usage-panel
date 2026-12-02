#!/usr/bin/env bash
# knip - unused files, exports, dependencies and unlisted imports - run with the
# version pinned in tools/knip/package-lock.json (Dependabot's npm ecosystem
# bumps it). Config: knip.jsonc. The pre-commit `knip` hook calls this, so it
# runs on every commit and in CI's lint job; the install is redone only when
# the installed knip is not the pinned one (that install needs the network:
# offline, a workstation skips loudly, CI fails).
#
#   scripts/knip.sh [knip args...]
set -euo pipefail

cd "$(dirname "$0")/.."
dir=tools/knip
# shellcheck source=scripts/lib/pinned-npm.sh
. scripts/lib/pinned-npm.sh
if ! pinned_npm_install "$dir" knip knip.sh; then
    # Offline on a workstation: say so and let the commit through - CI's
    # lint job installs it and is the gate. In CI it is a failure.
    want="$(sed -n 's/^ *"knip": *"\([0-9][0-9.]*\)".*/\1/p' "$dir/package.json")"
    if [ -n "${CI:-}" ]; then
        echo "knip.sh: could not install knip $want" >&2
        exit 1
    fi
    echo "knip.sh: could not install knip $want (offline?) - knip NOT run here; CI's lint job runs it" >&2
    exit 0
fi
# A configuration hint (a stale or redundant knip.jsonc entry) is config debt
# and fails like a finding.
exec "$dir/node_modules/.bin/knip" --no-progress \
    --treat-config-hints-as-errors --treat-tag-hints-as-errors "$@"
