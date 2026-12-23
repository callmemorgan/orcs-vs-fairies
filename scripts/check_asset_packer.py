#!/usr/bin/env python3
"""Exercise atlas packing against distinguishable transparent frames."""
import json,tempfile
from pathlib import Path
from PIL import Image, ImageChops
from pack_assets import pack
from sprite_encoding import ALPHA_TOLERANCE, bleed, save_sheet
from sprite_sampling import tile_sample
with tempfile.TemporaryDirectory(prefix='ovf-packer-') as temp:
    root=Path(temp);asset=root/'raw/units/test-unit';asset.mkdir(parents=True)
    (asset/'meta.json').write_text(json.dumps({'id':'test-unit','kind':'unit','width':32,'height':40,'anchor':[16,32],'animations':{'idle':{'frames':2,'fps':5,'loop':True}}}))
    expected={}
    for d in range(8):
        for f in range(2):
            rgba=(20+d*25,30+f*100,80,255);im=Image.new('RGBA',(32,40))
            # Different offsets expose anchor jitter; an alpha hole and a faint
            # edge pixel check hit testing and preservation of antialiased art.
            left=5+d;top=6+f*3;im.paste(rgba,(left,top,left+12,top+19))
            im.putpixel((left+4,top+5),(0,0,0,0));im.putpixel((left-2,top+2),(10,30,80,1))
            name=f'test-unit/idle/{d}/{f}';expected[name]=im.copy();im.save(asset/f'idle-{d}-{f:02}.png')
    result=pack(root/'raw',root/'out');assert result['assets']['test-unit']['anchor']==[16,32]
    atlas=json.loads((root/'out/test-unit-0.json').read_text());sheet=Image.open(root/'out/test-unit-0.png')
    assert len(atlas['frames'])==16
    for name,original in expected.items():
        record=atlas['frames'][name];frame=record['frame'];offset=record['spriteSourceSize'];size=record['sourceSize']
        assert record['trimmed'] and size=={'w':32,'h':40}
        assert frame['w']*frame['h']<32*40
        crop=sheet.crop((frame['x'],frame['y'],frame['x']+frame['w'],frame['y']+frame['h']))
        restored=Image.new('RGBA',(size['w'],size['h']));restored.paste(crop,(offset['x'],offset['y']))
        assert restored.tobytes()==original.tobytes(),f'Pixel reconstruction changed {name}'
        # Phaser puts the trimmed quad at offset minus the original origin.
        # A source pixel therefore keeps the same ground-relative position.
        anchor=result['assets']['test-unit']['anchor']
        for y in range(40):
            for x in range(32):
                cx=x-offset['x'];cy=y-offset['y']
                inside=0<=cx<crop.width and 0<=cy<crop.height
                alpha=crop.getpixel((cx,cy))[3] if inside else 0
                assert alpha==original.getpixel((x,y))[3],f'Alpha hit coordinate changed {name}/{x}/{y}'
                if alpha:
                    assert (offset['x']-anchor[0]+cx,offset['y']-anchor[1]+cy)==(x-anchor[0],y-anchor[1])
    # Targeted packing preserves unrelated records, pages and portraits, even
    # when the checkout has no raw exports for those unchanged assets.
    manifest_path=root/'out/manifest.json'
    baseline=json.loads(manifest_path.read_text())
    baseline['assets']['untouched']={'kind':'unit','pages':['untouched-0']}
    baseline['atlases'].append({'key':'untouched-0','image':'/assets/untouched-0.png','data':'/assets/untouched-0.json'})
    baseline['portraits']={'fairies':'/assets/portrait-fairies.webp'}
    baseline['assets']['grass']={'kind':'environment','image':'/assets/grass.webp'}
    manifest_path.write_text(json.dumps(baseline))
    untouched=root/'out/untouched-0.png';untouched.write_bytes(b'untouched page sentinel')
    before={p.name:p.read_bytes() for p in (root/'out').iterdir()}
    with Image.open(asset/'idle-0-00.png') as image:
        replacement=image.convert('RGBA');replacement.putpixel((6,7),(255,1,23,255));replacement.save(asset/'idle-0-00.png')
    revised=pack(root/'raw',root/'out',asset_ids=['test-unit'])
    assert revised==baseline
    assert (root/'out/test-unit-0.png').read_bytes()!=before['test-unit-0.png']
    record=json.loads((root/'out/test-unit-0.json').read_text())['frames']['test-unit/idle/0/0']
    r,offset=record['frame'],record['spriteSourceSize']
    with Image.open(root/'out/test-unit-0.png') as image:
        assert image.getpixel((r['x']+6-offset['x'],r['y']+7-offset['y']))==(255,1,23,255)
    assert untouched.read_bytes()==before[untouched.name]
    assert len({p['key'] for p in revised['atlases']})==len(revised['atlases'])
    for missing in (['not-rendered'],[]):
        snapshot=manifest_path.read_bytes()
        try:pack(root/'raw',root/'out',asset_ids=missing)
        except ValueError:pass
        else:raise AssertionError('missing targeted metadata accepted')
        assert manifest_path.read_bytes()==snapshot
    print('PASS: targeted replacement preserves unrelated assets, page order, portraits and bytes; rejects unknown and empty selections')
    # A compact atlas may hold another actor even when its raw files are absent.
    atlas_path=root/'out/test-unit-0.json'
    atlas=json.loads(atlas_path.read_text())
    other='untouched/idle/0/0'
    atlas['frames'][other]=record
    atlas_path.write_text(json.dumps(atlas))
    revised['assets']['untouched']['pages']=['test-unit-0']
    manifest_path.write_text(json.dumps(revised))
    shared_pixels=(root/'out/test-unit-0.png').read_bytes()
    split=pack(root/'raw',root/'out',asset_ids=['test-unit'])
    assert json.loads(atlas_path.read_text())['frames']=={other:record}
    assert (root/'out/test-unit-0.png').read_bytes()==shared_pixels
    assert split['assets']['untouched']['pages']==['test-unit-0']
    assert not set(split['assets']['test-unit']['pages']) & set(split['assets']['untouched']['pages'])
    assert len({p['key'] for p in split['atlases']})==len(split['atlases'])
    assert pack(root/'raw',root/'out',asset_ids=['test-unit'])==split
    assert json.loads(atlas_path.read_text())['frames']=={other:record}
    assert (root/'out/test-unit-0.png').read_bytes()==shared_pixels
    print('PASS: rebuilding one actor in a shared atlas preserves the other actors and avoids duplicate frame names')
    # Missing frames must fail, not produce a partial final asset silently.
    (asset/'idle-7-01.png').unlink()
    try:pack(root/'raw',root/'bad-output')
    except FileNotFoundError:pass
    else:raise AssertionError('missing frame accepted')
    snapshot={p.name:p.read_bytes() for p in (root/'out').iterdir()}
    try:pack(root/'raw',root/'out',asset_ids=['test-unit'])
    except FileNotFoundError:pass
    else:raise AssertionError('missing targeted frame accepted')
    assert {p.name:p.read_bytes() for p in (root/'out').iterdir()}==snapshot
    print('PASS: 16 trimmed frames reconstruct exact RGBA pixels; source dimensions, anchors, alpha hit coordinates, faint edges, and missing-frame rejection preserved')

# Supersampled input must supply both resolutions without changing the logical
# canvas. Exercise both moving crops and a partial export from an older tool.
with tempfile.TemporaryDirectory(prefix="ovf-detail-") as temp:
    base = Path(temp)
    folder = base / "raw/units/figure"
    folder.mkdir(parents=True)
    (folder / "meta.json").write_text(json.dumps({
        "id": "figure", "kind": "unit", "width": 32, "height": 40, "anchor": [16, 32],
        "animations": {"idle": {"frames": 2, "fps": 5, "loop": True}},
    }))
    for direction in range(8):
        for frame in range(2):
            image = Image.new("RGBA", (128, 160))
            x, y = 17 + 4 * direction, 23 + frame * 17
            image.paste((157, 94, 72, 255), (x, y, x + 52, y + 64))
            image.paste((0, 0, 0, 0), (x + 16, y + 12, x + 32, y + 28))
            image.save(folder / f"idle-{direction}-{frame:02}.png")
    dest = base / "out"
    asset = pack(base / "raw", dest)["assets"]["figure"]
    assert (asset["width"], asset["height"], asset["anchor"]) == (32, 40, [16, 32])
    assert len(asset["detail"]) == 8
    for direction, grid in enumerate(asset["detail"]):
        x, y, w, h, cols = [grid[key] for key in ("x", "y", "w", "h", "cols")]
        with Image.open(dest / grid["image"].removeprefix("/assets/")) as sheet:
            assert sheet.format == "AVIF" and sheet.mode == "RGBA"
            for i in range(2):
                sx, sy = i % cols * w, i // cols * h
                crop = sheet.crop((sx, sy, sx + w, sy + h))
                restored = Image.new("RGBA", (64, 80))
                restored.paste(crop, (x, y))
                left, top = (17 + direction * 4) // 2, (23 + i * 17) // 2
                assert restored.getpixel((left + 4, top + 4))[3] >= 255 - ALPHA_TOLERANCE
                assert restored.getpixel((left + 12, top + 10))[3] <= ALPHA_TOLERANCE
                assert restored.getpixel((left, top))[3] in range(1, 255)
    image.resize((32, 40)).save(folder / "idle-7-01.png")
    mixed = pack(base / "raw", dest, asset_ids=["figure"])
    assert "detail" not in mixed["assets"]["figure"]
    print("PASS: 4x masters produce aligned 2x crops and mixed-density updates drop stale detail")

# Test an actual 2:1 tile edge with partial coverage. Two semi-transparent
# edges blended together would otherwise show the ground layer underneath.
diamond = Image.new("RGBA", (256, 128))
for y in range(128):
    radius = 128 - abs(2 * (y - 64) + 1)
    diamond.paste((110, 140, 80, 255), (128 - radius, y, 128 + radius, y + 1))
tile = tile_sample(diamond, (64, 32), (32, 16))
surface = Image.new("RGBA", (192, 96))
for x in range(3):
    for y in range(3):
        surface.alpha_composite(tile, (64 + 32 * (x - y), 16 * (x + y)))
assert surface.crop((64, 32, 128, 64)).getchannel("A").getextrema() == (255, 255)
assert tile.getpixel((0, 0))[3] == 0
print("PASS: adjacent ground tiles leave no gaps along the isometric grid")

# Saturated color next to a transparent hole is the hard case for a sheet:
# subsampled chroma or a black matte would bleed across the outline.
figure = Image.new("RGBA", (96, 96))
for i in range(0, 80, 4):
    figure.paste([(214, 30, 24, 255), (28, 52, 200, 255)][i // 4 % 2], (8 + i, 8, 11 + i, 88))
hidden = bleed(figure)
assert hidden.getchannel("A").tobytes() == figure.getchannel("A").tobytes()
assert all(hidden.getpixel((x, y))[:3] == figure.getpixel((x, y))[:3] for x in range(8, 88) for y in (8, 40, 87) if figure.getpixel((x, y))[3])
assert max(hidden.getpixel((0, 0))[:3]) > 40, "Transparent pixels should continue the sprite color"
with tempfile.TemporaryDirectory(prefix="ovf-sheet-") as temp:
    path = Path(temp) / "sheet.avif"
    save_sheet(figure, path)
    with Image.open(path) as sheet:
        packed = sheet.convert("RGBA")
for x, y in ((9, 40), (13, 40), (41, 60), (45, 60)):
    assert max(abs(a - b) for a, b in zip(packed.getpixel((x, y)), figure.getpixel((x, y)))) <= 24, (x, y)
assert ImageChops.difference(packed.getchannel("A"), figure.getchannel("A")).getextrema()[1] <= ALPHA_TOLERANCE
print("PASS: sheet encoding keeps saturated stripes and outlines separate")
