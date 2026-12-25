#!/usr/bin/env bash
# Run generators one at a time: shared GPU and output paths must have one writer.
set -euo pipefail

usage() {
  cat <<'HELP'
Usage: scripts/generate_assets.sh [--from-scenes | --pack-only] [--help]

Default: render all environment, building, unit and terrain sheet assets sequentially in Blender,
then pack every asset kind and validate the resulting public/assets manifest.

  --from-scenes  Render the saved .blend files using the existing asset manifest.
                 Keeps manual Blender edits and checks every timeline. The small
                 dressing-*.blend ground details are still rebuilt from Python.
  --pack-only  Reuse complete art/blender/raw output; skip all Blender work.
  --help       Print this help without checking dependencies or changing files.

Requires Bash, flock, Blender (except --pack-only), and Pillow with WebP and AVIF in .venv.
With Node available the original six faction sheets are compacted and verified.
Run from any directory. The default command regenerates .blend files from Python.
All modes replace the packed atlases and manifest in place.
Logs go to work/asset-generation/. Do not run other generators concurrently.
HELP
}

pack_only=false
from_scenes=false
for arg in "$@"; do
  case "$arg" in
    --help|-h) usage; exit 0 ;;
    --pack-only) pack_only=true ;;
    --from-scenes) from_scenes=true ;;
    *) printf 'Unknown argument: %s\n' "$arg" >&2; usage >&2; exit 2 ;;
  esac
done
if [[ "$pack_only" == true && "$from_scenes" == true ]]; then
  printf '%s\n' 'Choose either --from-scenes or --pack-only.' >&2
  exit 2
fi

project_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd -- "$project_root"
python_bin="$project_root/.venv/bin/python"
fail() { printf 'Asset generation failed: %s\n' "$1" >&2; exit 1; }
[[ -x "$python_bin" ]] || fail 'Missing .venv/bin/python. See docs/REGENERATING_ASSETS.md for setup.'
"$python_bin" -c 'from PIL import Image' >/dev/null 2>&1 || fail 'Pillow is missing from .venv. Run .venv/bin/python -m pip install -r requirements-assets.txt.'
"$python_bin" -c 'from PIL import features; raise SystemExit(not (features.check("webp") and features.check("avif")))' || fail 'Pillow needs WebP and AVIF support to pack sprites.'
command -v flock >/dev/null 2>&1 || fail 'flock is missing; install util-linux before running this script.'
if [[ "$pack_only" == false ]]; then
  command -v blender >/dev/null 2>&1 || fail 'Blender is missing from PATH.'
  for generator in environment buildings units expansion world_expansion ui_orders progression fortifications companions commander_portraits scenery dressing; do
    [[ -f "art/blender/$generator.py" ]] || fail "Missing art/blender/$generator.py."
  done
  [[ -f art/blender/common.py ]] || fail 'Missing art/blender/common.py.'
fi
if [[ "$from_scenes" == true ]]; then
  for file in public/assets/manifest.json art/blender/audit_roster.py scripts/collect_scene_renders.py; do
    [[ -f "$file" ]] || fail "Missing $file for the saved scene export."
  done
fi
for script in pack_assets pack_companions pack_scenery pack_terrain validate_assets; do
  [[ -f "scripts/$script.py" ]] || fail "Missing scripts/$script.py."
done

mkdir -p work/asset-generation
exec 9>work/asset-generation.lock
flock -n 9 || fail 'Another generate_assets.sh process holds the project lock.'
log_dir="$project_root/work/asset-generation"
trap 'printf "Asset generation stopped at line %s; inspect %s.\n" "$LINENO" "$log_dir" >&2' ERR

if [[ "$pack_only" == false ]]; then
  blender --version | tee "$log_dir/blender-version.log"
  if [[ "$from_scenes" == true ]]; then
    blender --background --factory-startup --python-exit-code 1 \
      --python art/blender/audit_roster.py -- --full 2>&1 | tee "$log_dir/scenes.log"
    "$python_bin" scripts/collect_scene_renders.py 2>&1 | tee "$log_dir/collect.log"
    blender --background --factory-startup --python-exit-code 1 \
      --python art/blender/commander_portraits.py 2>&1 | tee "$log_dir/commander_portraits.log"
  else
    for generator in environment buildings units expansion world_expansion ui_orders progression fortifications companions commander_portraits; do
      printf 'Generating %s assets...\n' "$generator"
      blender --background --factory-startup --python-exit-code 1 \
        --python "art/blender/$generator.py" -- --all 2>&1 | tee "$log_dir/$generator.log"
    done
  fi
  printf 'Generating the trees and deposits of every biome...\n'
  blender --background --factory-startup --python-exit-code 1 \
    --python art/blender/scenery.py 2>&1 | tee "$log_dir/scenery.log"
  # The terrain tiles come from the environment scenes, so this runs after them.
  printf 'Generating terrain sheet masters...\n'
  blender --background --factory-startup --python-exit-code 1 \
    --python art/blender/dressing.py 2>&1 | tee "$log_dir/dressing.log"
fi
printf 'Packing all asset kinds...\n'
"$python_bin" scripts/pack_assets.py --kinds units buildings environment 2>&1 | tee "$log_dir/pack.log"
"$python_bin" scripts/pack_companions.py 2>&1 | tee "$log_dir/companions-pack.log"
if [[ -d art/blender/raw/scenery ]]; then
  "$python_bin" scripts/pack_scenery.py 2>&1 | tee "$log_dir/scenery-pack.log"
else
  printf 'No scenery masters in art/blender/raw/scenery. Run art/blender/scenery.py, then scripts/pack_scenery.py.\n' >&2
  exit 1
fi
if [[ -d art/blender/raw/terrain && -d art/blender/raw/scenery ]]; then
  "$python_bin" scripts/pack_terrain.py 2>&1 | tee "$log_dir/terrain-pack.log"
else
  printf 'No terrain masters in art/blender/raw/terrain. Keeping the current terrain sheet.\n'
fi
if command -v node >/dev/null 2>&1; then
  node scripts/repack-atlases.mjs 2>&1 | tee "$log_dir/compact.log"
else
  printf 'Node is unavailable. Keeping the larger, per-actor pages.\n'
fi
printf 'Validating packed assets...\n'
"$python_bin" scripts/validate_assets.py 2>&1 | tee "$log_dir/validate.log"
printf 'Generation and structural validation finished. Browser and visual review remain separate.\n'
