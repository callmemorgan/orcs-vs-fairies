#!/usr/bin/env python3
"""Validate actual packed game assets. Does not substitute for visual review."""
import json,hashlib
from pathlib import Path
from PIL import Image
from check_sprite_detail import check_detail
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'public/assets'
import sys
sys.path.insert(0,str(ROOT/'art/blender'))
from companion_ids import UNITS, BUILDINGS, PROPS, LOOPS, BANNERS, SEALS, HOUSES
def validate():
    m=json.loads((OUT/'manifest.json').read_text());assert m['schemaVersion']==1
    required_units=[f'{f}-{r}' for f in ['orc','fairy','dwarf','undead','tideborn','automata'] for r in ['worker','melee','ranged','special','spear','cavalry','siege']]
    required_buildings=[f'{f}-{r}' for f in ['orc','fairy','dwarf','undead','tideborn','automata'] for r in ['hq','depot','barracks','tower','wall','gate']]
    required_env=['tile-grass-'+str(i) for i in range(4)]+['tile-dirt-'+str(i) for i in range(3)]+['tile-stone','ruin-pillar','ruin-ring','reeds','tile-water','tile-shallows','tile-mud','tile-rock','tile-bridge']
    required_units.extend(UNITS)
    required_buildings.extend(BUILDINGS)
    required_env.extend(PROPS)
    missing=[i for i in required_units+required_buildings+required_env if i not in m['assets']]
    assert not missing,f'Missing assets: {missing}'
    for faction in ('orcs','fairies','dwarves','undead','tideborn','automata'):
        portrait=m.get('portraits',{}).get(faction)
        assert portrait,f'Missing portrait: {faction}'
        with Image.open(OUT/Path(portrait).name) as image:
            assert image.convert('RGBA').getchannel('A').getbbox(),f'Empty portrait: {faction}'
    frames={};decoded=0
    for page in m['atlases']:
        image=Image.open(OUT/Path(page['image']).name).convert('RGBA')
        assert max(image.size)<=(2048 if page['key'].startswith('retinue-') else 4096),f'Oversized atlas {page["key"]}'
        decoded+=image.width*image.height*4
        atlas=json.loads((OUT/Path(page['data']).name).read_text())
        for name,record in atlas['frames'].items():
            assert name not in frames,f'Duplicate {name}'
            r=record['frame'];assert r['x']>=0 and r['y']>=0 and r['x']+r['w']<=image.width and r['y']+r['h']<=image.height
            crop=image.crop((r['x'],r['y'],r['x']+r['w'],r['y']+r['h']))
            assert crop.getchannel('A').getbbox(),f'Empty {name}'
            aid,clip,_,_=name.split('/')
            if aid in required_buildings and clip in ('idle','open'):
                asset=m['assets'][aid]
                anchor=asset['anchor']
                offset=record['spriteSourceSize']
                for point in ('banner','seal'):
                    dx,dy=asset['mounts'][point]
                    x,y=anchor[0]+dx-offset['x'],anchor[1]+dy-offset['y']
                    assert 0<=x<crop.width and 0<=y<crop.height and crop.getpixel((x,y))[3]>=160,(name,point)
            frames[name]=(record,hashlib.sha256(crop.tobytes()).hexdigest(),page['key'])
    for aid in required_units+required_buildings:
        with Image.open(OUT/f"selection-{aid.replace(':','-')}.webp") as portrait:assert portrait.convert('RGBA').getchannel('A').getbbox(),f'Empty selection artwork: {aid}'
        a=m['assets'][aid];w,h=a['width'],a['height'];x,y=a['anchor'];assert 0<=x<=w and 0<=y<=h
        expected=['idle','walk','attack','death'] if aid in required_units else ['idle','construction','death']
        if aid.endswith('-gate'):expected.append('open')
        for state in expected:
            anim=a['animations'][state]
            for d in range(8 if aid in required_units else 1):
                names=anim['directions'][str(d)];assert len(names)==anim['frames'] and names
                for name in names:
                    assert name in frames,f'Missing packed frame {name}'
                    record,_,key=frames[name]
                    assert key in a['pages'],f'Page mismatch for {name}'
                    assert record['sourceSize']=={'w':w,'h':h},f'Frame size mismatch for {name}'
                    offset=record['spriteSourceSize']
                    assert 0<=offset['x']<=w-offset['w'] and 0<=offset['y']<=h-offset['h'],name
                if state in ['walk','attack','death','construction'] and len(names)>1:assert len({frames[n][1] for n in names})>1,f'Frozen animation {aid}/{state}/{d}'
    for aid in required_env:
        a=m['assets'][aid]
        w,h=a['width'],a['height']
        count,fps=LOOPS.get(aid,(1,None))
        assert (a.get('frames',1),a.get('fps'))==(count,fps),aid
        with Image.open(OUT/Path(a['image']).name) as im:
            assert im.size==(w*count,h),aid
            for i in range(count):
                assert im.crop((w*i,0,w*(i+1),h)).convert('RGBA').getbbox(),(aid,i)
    # Every biome needs its trees with their stumps, and its deposits. Models may not overlap on their sheet.
    for biome in ('temperate','forest','desert','marsh','snow','cavern'):
        models={aid[len(biome)+1:]:a for aid,a in m['assets'].items() if a.get('biome')==biome}
        assert any(k.startswith('stump') for k in models) and any(k.startswith('ore-') for k in models) and any(k.startswith('crystal-') for k in models),biome
        image=Image.open(OUT/f'scenery-{biome}.avif').convert('RGBA');decoded+=image.width*image.height*4;used=[]
        for aid,a in models.items():
            assert a['image']==f'/assets/scenery-{biome}.avif',aid
            x,y,w,h,left,top=a['crop']
            assert x>=0 and y>=0 and x+w<=image.width and y+h<=image.height,aid
            assert left>=0 and top>=0 and left+w<=a['width'] and top+h<=a['height'] and 2*a['anchor'][0]==a['width'],aid
            assert image.crop((x,y,x+w,y+h)).getchannel('A').getextrema()[1]>250,f'Empty {aid}'
            assert all(x+w<=X or X+W<=x or y+h<=Y or Y+H<=y for X,Y,W,H in used),f'Overlap {biome}-{aid}'
            used.append((x,y,w,h))
    for aid in BANNERS+SEALS+[f'{house}-commander' for house in HOUSES]:
        with Image.open(OUT/f'cosmetic-{aid}.webp') as im:
            assert im.size==(160,160) and im.convert('RGBA').getbbox(),aid
    result={'assets':len(m['assets']),'frames':len(frames),'atlases':len(m['atlases']),'decodedAtlasMiB':round(decoded/1048576,2),'status':'pass','limits':'Checks coverage, frame bounds, alpha, and image differences. Human visual review and browser performance remain separate.'}
    result['detail']=check_detail(m['assets'],OUT)
    print(json.dumps(result,indent=2));return result
if __name__=='__main__':validate()
