#!/usr/bin/env python3
"""Review every packed asset and compare it to a preserved pre-refinement export.

Run after generation:
  .venv/bin/python scripts/review_refined_assets.py --baseline work/refinement/before/assets
Writes contact sheets plus machine-readable coverage, clipping and size evidence.
"""
import argparse
import hashlib
import json
import sys
from functools import lru_cache
from pathlib import Path
from PIL import Image, ImageDraw
from sprite_encoding import find_picture
from sprite_sampling import sample

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "art/blender"))
from companion_ids import UNITS, BUILDINGS as EXTRA_BUILDINGS, PROPS, LOOPS
FACTIONS = ('orc', 'fairy', 'dwarf', 'undead', 'tideborn', 'automata')
ROLES = ('worker', 'melee', 'ranged', 'special', 'spear', 'cavalry', 'siege')
BUILDINGS = ('hq', 'depot', 'barracks', 'tower', 'wall', 'gate')


def load(path):
    with Image.open(path) as image:
        return image.convert('RGBA')


@lru_cache(maxsize=3)
def atlas_page(folder, page):
    data = json.loads((folder / (page + ".json")).read_text())
    return data["frames"], load(find_picture(folder, page))


def raw_frame(aid, asset, state, direction, frame):
    raw = ROOT / "art/blender/raw"
    if aid in UNITS + EXTRA_BUILDINGS:
        order = ("idle", "walk", "attack", "death") if aid in UNITS else ("idle", "construction", "death", "open")
        start = sum(asset["animations"][k]["frames"] for k in order[:order.index(state)])
        path = raw / "companions" / aid.replace(":", "-") / f"{direction}-{start+int(frame)+1:04}.png"
    else:
        path = raw / (asset["kind"] + "s") / aid / f"{state}-{direction}-{int(frame):02}.png"
    return sample(load(path), (asset["width"], asset["height"]))


def fingerprint(folder, manifest):
    """Hash each actor independently, even on compacted shared sheets."""
    hashes = {aid: {} for aid in manifest["assets"]}
    for page in manifest["atlases"]:
        frames, image = atlas_page(folder, page["key"])
        for name, record in frames.items():
            r = record["frame"]
            crop = image.crop((r["x"],r["y"],r["x"]+r["w"],r["y"]+r["h"]))
            hashes[name.split("/")[0]][name] = (record["spriteSourceSize"],hashlib.sha256(crop.tobytes()).digest())
    atlas_page.cache_clear()
    return hashes


def contact(ids, current, baseline, out, label):
    """Keep one common scale per before/after pair; never magnify just one side."""
    cell_w, cell_h = 240, 210
    cols = 4
    rows = (len(ids) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * cell_w, rows * cell_h + 48), '#23312e')
    draw = ImageDraw.Draw(sheet)
    draw.text((16, 12), label + '    /    Before and after', fill='#eee5cc')
    for index, aid in enumerate(ids):
        x, y = index % cols * cell_w, index // cols * cell_h + 48
        name = 'selection-' + aid.replace(':','-')
        if not (current / f'{name}.webp').exists():
            name = aid
        images = [load(find_picture(root, name)) for root in (baseline, current)]
        if aid in PROPS:
            # Display one frame of a field strip at the same scale as a prop.
            n = LOOPS.get(aid, (1,))[0]
            images = [im.crop((0,0,im.width//n,im.height)) for im in images]
        # Selection portraits already have their production fit; display them
        # without rescaling either image to an independent alpha bounding box.
        factor = min(1, 110 / max(im.width for im in images), 164 / max(im.height for im in images))
        for side, im in enumerate(images):
            im = im.resize((max(1, round(im.width * factor)), max(1, round(im.height * factor))), Image.Resampling.LANCZOS)
            sheet.paste(im, (x + side * 120 + (120-im.width)//2, y + (170-im.height)//2), im)
        draw.text((x+8, y+176), aid, fill='#eee5cc')
    sheet.save(out)


def states_contact(ids, samples, out, unit=False):
    columns=([(state,d) for state in ('idle','walk','attack','death') for d in (0,2)] if unit
             else [(state,0) for state in ('idle','construction-0','construction-1','construction-2','death','open')])
    width=150 if unit else 180;height=190
    sheet=Image.new('RGB',(len(columns)*width,len(ids)*height+30),'#23312e');draw=ImageDraw.Draw(sheet)
    for i,(state,direction) in enumerate(columns):draw.text((i*width+8,8),f'{state} / {direction}' if unit else state,fill='#eee5cc')
    for row,aid in enumerate(ids):
        for col,key in enumerate(columns):
            im=samples.get(aid,{}).get(key)
            if im is None:continue
            im=im.crop(im.getbbox());im.thumbnail((width-16,height-28))
            sheet.paste(im,(col*width+(width-im.width)//2,row*height+30+(height-28-im.height)//2),im)
        draw.text((8,(row+1)*height+8),aid,fill='#eee5cc')
    sheet.save(out)


def review(current, baseline, out):
    out.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((current/'manifest.json').read_text())
    old = json.loads((baseline/'manifest.json').read_text())
    failures, margins, changed, unchanged = [], {}, [], []
    if set(old['assets']) != set(manifest['assets']):failures.append('Asset inventory changed')
    if old['projection'] != manifest['projection']:failures.append('Projection changed')
    checked = reconstructed = 0
    samples = {}
    before = fingerprint(baseline, old)
    after = fingerprint(current, manifest)
    for aid, asset in manifest['assets'].items():
        if aid not in old['assets']:
            failures.append(f'No previous asset for {aid}')
            continue
        previous = old['assets'][aid]
        for field in ('kind', 'width', 'height', 'anchor'):
            if asset[field] != previous[field]:failures.append(f'{aid}: {field} changed')
        kind = asset['kind']
        scene = ROOT/'art/blender/scenes'/f"{kind}-{aid.replace(':','-')}.blend"
        if not scene.exists():failures.append(f'Missing scene {aid}')
        if kind=='environment':
            name = Path(asset['image']).name
            differs = load(current/name).tobytes() != load(baseline/name).tobytes()
        else:
            differs = before[aid] != after[aid]
        (changed if differs else unchanged).append(aid)
        if kind=='environment':continue
        # Metadata timing and direction lists are part of gameplay's contract.
        if asset['animations'] != previous['animations']:failures.append(f'{aid}: animation contract changed')
        margin = 999
        for page in asset['pages']:
            frames, sheet = atlas_page(current, page)
            for name, record in frames.items():
                if not name.startswith(aid + '/'):continue
                box=record['frame'];offset=record['spriteSourceSize'];size=record['sourceSize']
                restored=Image.new('RGBA',(size['w'],size['h']))
                crop=sheet.crop((box['x'],box['y'],box['x']+box['w'],box['y']+box['h']))
                restored.paste(crop,(offset['x'],offset['y']))
                _,state,direction,frame=name.split('/')
                chosen={'idle':0,'walk':3,'attack':2,'death':5 if kind=='unit' else 0,'construction':int(frame),'open':0}
                if int(direction) in (0,2) and int(frame)==chosen[state]:
                    sample_state=f'construction-{frame}' if state=='construction' else state
                    samples.setdefault(aid,{})[(sample_state,int(direction))]=restored.copy()
                raw=raw_frame(aid,asset,state,direction,frame)
                if raw.tobytes()!=restored.tobytes():failures.append(f'Packed pixels differ: {name}')
                else:reconstructed+=1
                bounds=restored.getchannel('A').point(lambda a:255 if a>32 else 0).getbbox()
                value=min(bounds[0],bounds[1],size['w']-bounds[2],size['h']-bounds[3]) if bounds else 0
                margin=min(margin,value);checked+=1
                if value<2:failures.append(f'Clipped or empty frame: {name} (margin {value})')
        margins[aid]=margin
    atlas_page.cache_clear()
    if checked != sum(map(len,after.values())):failures.append('Frame count does not match the available pages')
    if unchanged:failures.append(f'Unchanged assets: {unchanged}')
    for faction in FACTIONS:
        contact([f'{faction}-{r}' for r in ROLES],current,baseline,out/f'{faction}-units.png',f'{faction.title()} units')
        contact([f'{faction}-{r}' for r in BUILDINGS],current,baseline,out/f'{faction}-buildings.png',f'{faction.title()} buildings')
        states_contact([f'{faction}-{r}' for r in ROLES],samples,out/f'{faction}-poses.png',unit=True)
        states_contact([f'{faction}-{r}' for r in BUILDINGS],samples,out/f'{faction}-building-states.png')
    contact(UNITS,current,baseline,out/'additional-units.png','Commanders, engineers and neutral units')
    contact(EXTRA_BUILDINGS,current,baseline,out/'additional-buildings.png','Landmarks and other buildings')
    env=[aid for aid,a in manifest['assets'].items() if a['kind']=='environment']
    contact(env,current,baseline,out/'environment.png','Terrain and props')
    contact(['ui-halt','ui-hold'],current,baseline,out/'commands.png','Command models')
    for aid in ('ui-halt','ui-hold'):
        if load(find_picture(current,aid)).tobytes()==load(find_picture(baseline,aid)).tobytes():failures.append(f'Unchanged command model: {aid}')
    def decoded(m):
        total=0
        for page in m['atlases']:
            with Image.open(current/Path(page['image']).name) as image:total+=image.width*image.height*4
        return total
    result={'assets':len(manifest['assets']),'changedAssets':len(changed),'framesChecked':checked,
            'exactlyReconstructed':reconstructed,'minimumMargins':margins,
            'atlasPages':len(manifest['atlases']), 'decodedAtlasMiB':round(decoded(manifest)/1048576,2),
            'failures':failures,'status':'pass' if not failures else 'fail'}
    (out/'report.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps(result,indent=2))
    return bool(failures)


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--baseline',type=Path,required=True)
    p.add_argument('--current',type=Path,default=ROOT/'public/assets')
    p.add_argument('--out',type=Path,default=ROOT/'work/refinement/review');args=p.parse_args()
    raise SystemExit(review(args.current,args.baseline,args.out))
