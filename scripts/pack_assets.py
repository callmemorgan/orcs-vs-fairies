#!/usr/bin/env python3
"""Pack Blender RGBA output into Phaser atlases, preserving ground anchors."""
import argparse, json, math
from pathlib import Path
from PIL import Image, ImageFilter
from sprite_encoding import save_lossless
from sprite_sampling import SpriteSheets, sample, tile_sample

ROOT=Path(__file__).resolve().parents[1]


def building_mounts(image, anchor):
    """Choose solid areas of the roof and facade for equipment, relative to the ground anchor."""
    alpha = image.getchannel('A')
    opaque = alpha.point(lambda value: 255 if value >= 160 else 0)
    area = opaque.filter(ImageFilter.MinFilter(7))
    if not area.getbbox():
        area = opaque if opaque.getbbox() else alpha
    left, top, right, bottom = area.getbbox()
    ax, ay = anchor
    pixels = area.load()
    points = [(x-ax, y-ay) for y in range(top, bottom) for x in range(left, right) if pixels[x,y]]

    def mount(dx, height):
        target = top + (bottom-top)*height - ay
        return list(min(points, key=lambda p: (p[0]-dx)**2 + (p[1]-target)**2))

    width = right-left
    return {'banner': mount(max(14, width*.31), .32), 'seal': mount(-max(4, width*.042), .43)}


def pack_portraits(source:Path,out:Path,kinds=('units',),asset_ids=None):
    # Selection portraits are crops of Blender renders, never concept-art substitutes.
    portraits={}
    for faction,unit in {'orcs':'orc-melee','fairies':'fairy-special','dwarves':'dwarf-melee','undead':'undead-special','tideborn':'tideborn-special','automata':'automata-special'}.items():
        path=source/'units'/unit/'idle-0-00.png'
        if 'units' not in kinds or not path.exists() or (asset_ids is not None and unit not in asset_ids):continue
        with Image.open(path) as im:
            im=im.convert('RGBA');bounds=im.getchannel('A').getbbox()
            if not bounds:raise ValueError(f'Empty portrait source: {path}')
            scale=im.width//json.loads((path.parent/'meta.json').read_text())['width']
            padding=4*scale
            im=im.crop((max(0,bounds[0]-padding),max(0,bounds[1]-padding),min(im.width,bounds[2]+padding),min(im.height,bounds[3]+padding)))
            im.thumbnail((256,256),Image.Resampling.LANCZOS)
            filename=f'portrait-{faction}.webp';save_lossless(im,out/filename)
            portraits[faction]=f'/assets/{filename}'
    for kind in ('units','buildings'):
        if kind not in kinds:continue
        for path in sorted((source/kind).glob('*/idle-0-00.png')):
            if asset_ids is not None and path.parent.name not in asset_ids:continue
            with Image.open(path) as im:
                im=im.convert('RGBA');bounds=im.getchannel('A').getbbox()
                if not bounds:raise ValueError(f'Empty selection portrait: {path}')
                im=im.crop(bounds);im.thumbnail((128,128),Image.Resampling.LANCZOS);save_lossless(im,out/f'selection-{path.parent.name}.webp')
    return portraits

def pack(source:Path,out:Path,kinds=('units','buildings','environment'),asset_ids=None):
    out.mkdir(parents=True,exist_ok=True)
    manifest={'schemaVersion':1,'projection':{'tileWidth':64,'tileHeight':32},'atlases':[], 'assets':{}}
    if asset_ids is not None:
        asset_ids=set(asset_ids)
        if not asset_ids:raise ValueError('Select at least one actor asset')
        available={p.parent.name for kind in ('units','buildings') if kind in kinds for p in (source/kind).glob('*/meta.json')}
        if asset_ids-available:raise ValueError(f'Missing actor metadata: {sorted(asset_ids-available)}')
        # A targeted export must preserve the rest of the complete runtime manifest.
        manifest=json.loads((out/'manifest.json').read_text())
        atlas_order={page['key']:i for i,page in enumerate(manifest['atlases'])}
        old_pages={page for aid in asset_ids for page in manifest['assets'].get(aid,{}).get('pages',[])}
        # Compacted faction sheets hold units and buildings together. Keep the
        # page (and its PNG) for surviving actors. Remove only obsolete names
        # so Phaser never sees two definitions for a replaced frame.
        shared=old_pages & {page for aid,a in manifest['assets'].items() if aid not in asset_ids
                            for page in a.get('pages',[])}
        shared_data={}
        for page in manifest['atlases']:
            if page['key'] not in shared:continue
            path=out/Path(page['data']).name
            atlas=json.loads(path.read_text())
            atlas['frames']={k:v for k,v in atlas['frames'].items() if k.split('/')[0] not in asset_ids}
            shared_data[path]=atlas
        obsolete=old_pages-shared
        manifest['atlases']=[page for page in manifest['atlases'] if page['key'] not in obsolete]
    # A second targeted export must still avoid keys retained by other actors.
    reserved={page['key'] for page in manifest['atlases']}
    for kind in ('units','buildings'):
        if kind not in kinds:continue
        for meta_path in sorted((source/kind).glob('*/meta.json')):
            if asset_ids is not None and meta_path.parent.name not in asset_ids:continue
            meta=json.loads(meta_path.read_text());asset=meta['id']
            if asset!=meta_path.parent.name:raise ValueError(f'Asset ID does not match its directory: {meta_path}')
            w,h=meta['width'],meta['height'];anchor=meta['anchor']
            files=[];animations={};visual_top=h;mounts=None
            detail=SpriteSheets((w,h))
            for state,info in meta['animations'].items():
                directions=8 if meta['kind']=='unit' else 1
                animations[state]={**info,'directions':{}}
                for direction in range(directions):
                    names=[]
                    for i in range(info['frames']):
                        name=f'{asset}/{state}/{direction}/{i}'
                        path=meta_path.parent/f'{state}-{direction}-{i:02}.png'
                        if not path.exists():raise FileNotFoundError(path)
                        names.append(name);files.append((name,path,direction))
                    animations[state]['directions'][str(direction)]=names
            cols=max(1,2048//(w+4));rows=max(1,2048//(h+4));capacity=cols*rows;pages=[]
            for offset in range(0,len(files),capacity):
                batch=files[offset:offset+capacity];page=f'{asset}-{offset//capacity}'
                while page in reserved:page=f'{page}-replacement'
                reserved.add(page)
                pages.append(page)
                used_cols=min(cols,len(batch));used_rows=math.ceil(len(batch)/cols)
                sheet=Image.new('RGBA',(used_cols*(w+4),used_rows*(h+4)))
                atlas={'frames':{},'meta':{'image':f'{page}.png','format':'RGBA8888','size':{'w':sheet.width,'h':sheet.height},'scale':'1'}}
                for j,(name,path,direction) in enumerate(batch):
                    with Image.open(path) as img:
                        img=detail.add(direction,img)
                        bounds=img.getchannel('A').getbbox()
                        if not bounds:raise ValueError(f'Empty asset frame: {path}')
                        if meta['kind']=='building' and name==f'{asset}/idle/0/0':
                            mounts=building_mounts(img,anchor)
                        if '/death/' not in name:visual_top=min(visual_top,bounds[1])
                        x=(j%cols)*(w+4)+2;y=(j//cols)*(h+4)+2;sheet.paste(img,(x,y))
                    # Keep sheet pixels and logical dimensions unchanged. Phaser
                    # renders only the alpha bounds while sourceSize/offsets keep
                    # the original ground anchor and pixel hit coordinates.
                    # One transparent pixel of padding preserves edge filtering.
                    left=max(0,bounds[0]-1);top=max(0,bounds[1]-1)
                    right=min(w,bounds[2]+1);bottom=min(h,bounds[3]+1)
                    cut_w=right-left;cut_h=bottom-top
                    atlas['frames'][name]={'frame':{'x':x+left,'y':y+top,'w':cut_w,'h':cut_h},'rotated':False,'trimmed':cut_w!=w or cut_h!=h,'spriteSourceSize':{'x':left,'y':top,'w':cut_w,'h':cut_h},'sourceSize':{'w':w,'h':h}}
                sheet.save(out/f'{page}.png',optimize=True);(out/f'{page}.json').write_text(json.dumps(atlas,separators=(',',':')))
                manifest['atlases'].append({'key':page,'image':f'/assets/{page}.png','data':f'/assets/{page}.json'})
            manifest['assets'][asset]={'kind':meta['kind'],'width':w,'height':h,'anchor':anchor,'visualTop':visual_top,'pages':pages,'animations':animations}
            detail.write(out,asset,manifest['assets'][asset])
            if meta['kind']=='building':
                if mounts is None:raise ValueError(f'Missing complete building frame for {asset}')
                manifest['assets'][asset]['mounts']=mounts
    env=source/'environment'/'manifest.json'
    if asset_ids is None and 'environment' in kinds and env.exists():
        data=json.loads(env.read_text());entries=data.get('assets',data) if isinstance(data,dict) else data
        if isinstance(entries,dict):entries=[dict(v,id=k) for k,v in entries.items()]
        for item in entries:
            # These five are the first models of the classic plains, on the sheet of pack_scenery.py.
            if item['id'] in ('tree-oak','tree-pine','ore','crystal','stump'):continue
            path=env.parent/item['file'];filename=f"{item['id']}.webp"
            asset={**item,'kind':'environment','image':f'/assets/{filename}'}
            size=(item['width'],item['height'])
            with Image.open(path) as im:
                if item['id'].startswith('tile-'):
                    frame=tile_sample(im,size,item['anchor'])
                else:
                    detail=SpriteSheets(size)
                    frame=detail.add(0,im)
                    detail.write(out,item['id'],asset)
                save_lossless(frame,out/filename)
            manifest['assets'][item['id']]=asset
        for icon in ('ui-halt.png','ui-hold.png'):
            if (source/icon).exists():
                with Image.open(source/icon) as im:
                    save_lossless(sample(im,(128,128)),(out/icon).with_suffix('.webp'))
    manifest.setdefault('portraits',{}).update(pack_portraits(source,out,kinds,asset_ids))
    if asset_ids is not None:
        for path,atlas in shared_data.items():
            path.write_text(json.dumps(atlas,separators=(',',':')))
        manifest['atlases'].sort(key=lambda page:atlas_order.get(page['key'],len(atlas_order)))
    (out/'manifest.json').write_text(json.dumps(manifest,separators=(',',':'))+'\n')
    print(json.dumps({'assets':len(manifest['assets']),'atlasPages':len(manifest['atlases']),'output':str(out)}))
    return manifest
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--source',type=Path,default=ROOT/'art/blender/raw');p.add_argument('--out',type=Path,default=ROOT/'public/assets');p.add_argument('--kinds',nargs='+',choices=['units','buildings','environment'],default=['units','buildings','environment']);p.add_argument('--assets',nargs='+',help='Replace only these actor IDs in an existing complete manifest');a=p.parse_args();pack(a.source,a.out,a.kinds,a.assets)
