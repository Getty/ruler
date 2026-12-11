#!/bin/sh
# The Bun checks (package.json "check": typecheck, bun test, check-dist,
# check-starters, check-remeasure) on the Bun of gettyBun.bunVersion, from the oven/bun image
# this file name selects. Runs under simpici and by hand:
#   CICD_WORKSPACE=. CICD_OUTPUT=$(mktemp -d) sh .cicd/oven+bun+1.4.5+test.bun.sh
# check-remeasure runs a Python script test; the oven/bun image has no Python 3, so it is
# installed below (a failed install fails the run).
# check-starters fetches the agent-bun-runtime template and schema from GitHub.
set -eu
want=$(sed -n 's/^ *"bunVersion": *"\([^"]*\)".*/\1/p' "$CICD_WORKSPACE/package.json")
have=$(bun --version)
if [ "$have" != "$want" ]; then
	echo "FAIL Bun $have runs the checks, package.json gettyBun.bunVersion is $want"
	exit 1
fi
command -v python3 >/dev/null 2>&1 || {
	apt-get update -qq && apt-get install -y -qq --no-install-recommends python3
}
# The checkout is read only under simpici; bun install writes node_modules.
mkdir -p "$CICD_OUTPUT/src"
cp -a "$CICD_WORKSPACE"/. "$CICD_OUTPUT/src"
cd "$CICD_OUTPUT/src"
bun install --frozen-lockfile
bun run check
