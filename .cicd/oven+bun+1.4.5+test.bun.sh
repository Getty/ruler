#!/bin/sh
# The Bun checks (package.json "check": typecheck, bun test, check-dist,
# check-starters) on the Bun of gettyBun.bunVersion, from the oven/bun image
# this file name selects. Runs under simpici and by hand:
#   CICD_WORKSPACE=. CICD_OUTPUT=$(mktemp -d) sh .cicd/oven+bun+1.4.5+test.bun.sh
# check-starters fetches the agent-bun-runtime template and schema from GitHub.
set -eu
want=$(sed -n 's/^ *"bunVersion": *"\([^"]*\)".*/\1/p' "$CICD_WORKSPACE/package.json")
have=$(bun --version)
if [ "$have" != "$want" ]; then
	echo "FAIL Bun $have runs the checks, package.json gettyBun.bunVersion is $want"
	exit 1
fi
# The checkout is read only under simpici; bun install writes node_modules.
mkdir -p "$CICD_OUTPUT/src"
cp -a "$CICD_WORKSPACE"/. "$CICD_OUTPUT/src"
cd "$CICD_OUTPUT/src"
bun install --frozen-lockfile
bun run check
