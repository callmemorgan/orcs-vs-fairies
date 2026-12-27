#!/usr/bin/env python3
"""Package and smoke-test the two release builds from this checkout."""
import json
import os
import platform
from pathlib import Path
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'work' / 'releases'
OUT.mkdir(parents=True, exist_ok=True)
NAME = 'Orcs-vs-Fairies-Blood'
NATIVE = OUT / f'{NAME}-linux-{platform.machine()}.tar.gz'
WEB = OUT / f'{NAME}-web.zip'
EXE = ROOT / 'work' / 'ovf'
SITE = ROOT / 'dist-blood'
ASSETS = ROOT / 'public' / 'assets'

LAUNCHER = r'''#!/bin/sh
set -eu
root=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
# Preserve caller-relative paths for files while resolving game data here.
case "${1-}" in
  --play|--log|--replay)
    if [ "$#" = 2 ]; then
      case "$2" in /*) ;; *) set -- "$1" "$PWD/$2" ;; esac
    fi ;;
  --snapshot)
    if [ "$#" = 3 ] || [ "$#" = 5 ]; then
      op=$1 scene=$2 path=$3
      shift 3
      case "$path" in /*) ;; *) path=$PWD/$path ;; esac
      set -- "$op" "$scene" "$path" "$@"
    fi ;;
esac
cd "$root"
exec ./ovf "$@"
'''

LINUX_README = """Orcs vs Fairies in Blood

Run ./play from a terminal. Use ./play --help for headless commands.
Requires Linux, SDL 3.4+, SDL3_ttf, libavif, libwebp and Liberation or DejaVu
fonts. This package includes the compiled Blood program and the game data.
It does not need Node.js, npm or the Blood compiler.

Pick a banner and begin a skirmish. Click workers and right-click wood or
ore. Select a worker to build a barracks. Use How to play for shortcuts.
The pause menu includes saving, diagnostics and replay export. Linux saves
are under Morgana/Orcs vs Fairies in the XDG user data directory.
"""

WEB_README = """Orcs vs Fairies in Blood

Extract this directory and serve it over HTTP with a static file server.
For example, with Python 3 installed, run the following in this folder.

python3 -m http.server 4180 --bind 127.0.0.1

Open http://127.0.0.1:4180 and choose a faction. Saving uses local storage
in the current browser profile and origin. The static package supports
local play. Start the match server in the source checkout for multiplayer.
"""


def files_for_desktop():
    manifest = json.loads((ASSETS / 'manifest.json').read_text())
    pages = [ROOT / 'public' / entry['data'].lstrip('/') for entry in manifest['atlases']]
    return sorted([
        ASSETS / 'manifest.json', *pages, *ASSETS.glob('*.avif'), *ASSETS.glob('*.webp'),
        *(ROOT / 'blood' / 'data').glob('*.json'), *(ROOT / 'blood' / 'community').glob('*.json'),
    ])


def bundle(temp):
    launcher = temp / 'play'
    launcher.write_text(LAUNCHER)
    launcher.chmod(0o755)
    instructions = temp / 'README.txt'
    instructions.write_text(LINUX_README)
    with tarfile.open(NATIVE, 'w:gz', compresslevel=3) as archive:
        archive.add(launcher, NAME + '/play')
        archive.add(EXE, NAME + '/ovf')
        archive.add(instructions, NAME + '/README.txt')
        for file in files_for_desktop():
            if file.is_file() and not file.is_symlink():
                archive.add(file, NAME + '/' + file.relative_to(ROOT).as_posix())
    with zipfile.ZipFile(WEB, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
        archive.writestr('README.txt', WEB_README)
        for file in sorted(SITE.rglob('*')):
            if file.is_file() and not file.is_symlink():
                archive.write(file, file.relative_to(SITE).as_posix())


def check(temp):
    # Extract our own archives, then run from a directory without source assets.
    with tarfile.open(NATIVE) as archive:
        archive.extractall(temp, filter='data')
    binary = temp / NAME / 'play'
    subprocess.run([binary, '--snapshot', 'game', 'battle.png', '1280', '768'], cwd=temp, check=True)
    assert (temp / 'battle.png').read_bytes().startswith(b'\x89PNG')
    with zipfile.ZipFile(WEB) as archive:
        archive.extractall(temp / 'web')
    script = """
      const fs = require('node:fs');
      const assert = require('node:assert/strict');
      const wasm = new WebAssembly.Module(fs.readFileSync('ovf.wasm'));
      const api = new WebAssembly.Instance(wasm).exports;
      api.__wasm_call_ctors?.();
      const h = api.ovf_new(1);
      assert(api.ovf_frame(h,1280,768,0) > 0n);
      api.ovf_free(h);
      const files = fs.readdirSync('assets');
      assert(files.includes('manifest.json') && files.length >= 200);
      for (const name of ['index.html','main.mjs','sheets.bin','score.json','campaigns.json','community.json']) {
        assert(fs.statSync(name).size > 0);
      }
    """
    subprocess.run(['node', '-e', script], cwd=temp / 'web', check=True)


if __name__ == '__main__':
    if platform.system() != 'Linux' or not os.access(EXE, os.X_OK) or not (SITE / 'ovf.wasm').is_file():
        raise SystemExit('Run the native and web release builds on Linux first.')
    with tempfile.TemporaryDirectory(prefix='ovf-blood-package-') as scratch:
        bundle(Path(scratch))
        check(Path(scratch))
    for path in (NATIVE, WEB):
        print(f'Verified {path} ({path.stat().st_size / 1048576:.1f} MiB)')
