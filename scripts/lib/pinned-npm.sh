# shellcheck shell=bash
# The one install of a tool pinned in tools/<name>/package.json (Dependabot's
# npm ecosystem bumps it). Sourced, never run: scripts/knip.sh,
# scripts/typecheck-footer.sh and scripts/sync-footer-pure.sh call it.
#
#   pinned_npm_install <tools dir> <package> <caller label>
#
# Installs with `npm ci --ignore-scripts` (a transitive install script from a
# later bump must not run on every commit) only when the installed version is
# not the pinned one. Returns 0 when the pinned version is in place, 1 when it
# could not be installed (offline): the caller decides whether that fails.
# A missing pin is a hard failure in every caller.
pinned_npm_install() {
    local dir="$1" pkg="$2" label="$3" want have=""
    want="$(sed -n "s/^ *\"$pkg\": *\"\([0-9][0-9.]*\)\".*/\1/p" "$dir/package.json")"
    if [ -z "$want" ]; then
        echo "$label: no $pkg version pinned in $dir/package.json" >&2
        exit 1
    fi
    # Not installed yet is the first run, not an error: a sed on the missing
    # file exits 2, and under pipefail that killed the hook with no message.
    if [ -f "$dir/node_modules/$pkg/package.json" ]; then
        have="$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$dir/node_modules/$pkg/package.json" | head -1)"
    fi
    [ "$have" = "$want" ] && return 0
    echo "$label: installing $pkg $want into $dir/node_modules" >&2
    npm ci --prefix "$dir" --ignore-scripts --no-audit --no-fund --silent
}
