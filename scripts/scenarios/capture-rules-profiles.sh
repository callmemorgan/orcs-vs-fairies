#!/usr/bin/env zsh
# Writes tests/fixtures/rules-revisions/REVISION from the game as it was at COMMIT:
#   zsh scripts/scenarios/capture-rules-profiles.sh 4.2.0 41e8a729
# Run it for the last commit of a revision when the next one is released.
set -e
root=${0:A:h:h:h} revision=$1 commit=$2 work=$root/work/rules-revisions/$1
rm -rf $work && mkdir -p $work/game $work/out
git -C $root archive $commit src scripts/scenarios package.json tsconfig.json | tar -x -C $work/game
cp $root/scripts/scenarios/capture-rules-profiles.ts $work/game/scripts/scenarios/
$root/node_modules/.bin/esbuild $work/game/scripts/scenarios/capture-rules-profiles.ts --bundle --platform=node --format=esm --outfile=$work/capture.mjs --log-level=error
node $work/capture.mjs $work/out $revision
fixtures=$root/tests/fixtures/rules-revisions/$revision
mkdir -p $fixtures
for file in $work/out/*.json; do gzip -9 -n -c $file > $fixtures/${file:t}.gz; done
