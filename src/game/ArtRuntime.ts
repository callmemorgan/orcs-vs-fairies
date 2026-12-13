import type Phaser from 'phaser';
import type { Entity, GameState, FactionId, BuildingRole, UnitRole, Side, TerrainKind } from '../core/types';
import { FACTIONS } from '../core/content';

interface Animation {frames:number;fps:number;loop:boolean;directions:Record<string,string[]>}
interface Asset {kind:'unit'|'building'|'environment';width:number;height:number;anchor:[number,number];visualTop?:number;pages?:string[];animations?:Record<string,Animation>;image?:string}
interface Manifest {schemaVersion:number;assets:Record<string,Asset>;atlases:{key:string;image:string;data:string}[]}
interface CachedAsset {
  asset:Asset;
  originX:number;
  originY:number;
  visualTop:number|undefined;
  envKey:string;
  hasEnv:boolean;
}
interface SpriteEntry {
  sprite:Phaser.GameObjects.Image;
  texKey:string;
  frameName:string|undefined;
  originX:number;
  originY:number;
  x:number;
  y:number;
  depth:number;
  alpha:number;
  visualTop:number|undefined;
  visible:boolean;
  seen:number;
}
interface TerrainChunk {
  rt:Phaser.GameObjects.RenderTexture;
  left:number;
  top:number;
  right:number;
  bottom:number;
  visible:boolean;
}
export interface GroundUnderlay {
  textureKey:string;
  diamondFrame:string;
  tuftFrame?:string;
  colors:Record<TerrainKind,number>;
}

const DIRECTIONS=['0','1','2','3','4','5','6','7'] as const;
const CHUNK_W=1600;
const CHUNK_H=1024;
const RETIRE_AFTER_FRAMES=180;

/** Presentation only: simulation roles resolve through faction content IDs. */
export default class ArtRuntime {
  manifest:Manifest|null=null;
  private entitySprites=new Map<number,SpriteEntry>();
  private envSprites=new Map<string,SpriteEntry>();
  private cachedAssets=new Map<string,CachedAsset>();
  private factionUnitAssets:Record<string,Record<string,CachedAsset>>={};
  private factionBuildingAssets:Record<string,Record<string,CachedAsset>>={};
  private frames=new Map<string,string>();
  private terrainChunks:TerrainChunk[]=[];
  private complete=false;
  private requiredIds=new Set<string>();
  private frameStamp=0;
  private _loadedAtlasPages=0;
  private _decodedAtlasMiB=0;
  private _assetCount=0;
  public renderedUnits=0;
  constructor(private scene:Phaser.Scene,public enabled=true){}
  preload(factions:FactionId[]){
    this.requiredIds=new Set(factions.flatMap(id=>[...Object.values(FACTIONS[id].units),...Object.values(FACTIONS[id].buildings)].map(a=>a.id)));
    if(!this.enabled)return;
    this.scene.load.once('filecomplete-json-rts-manifest',(_key:string,_type:string,data:Manifest)=>{
      if(data.schemaVersion!==1)return;
      this.manifest=data;
      const pages=new Set([...this.requiredIds].flatMap(id=>data.assets[id]?.pages??[]));
      for(const atlas of data.atlases)if(pages.has(atlas.key))this.scene.load.atlas(atlas.key,atlas.image,atlas.data);
      for(const [id,asset] of Object.entries(data.assets))if(asset.kind==='environment'&&asset.image)this.scene.load.image(`env:${id}`,asset.image);
    });
    this.scene.load.json('rts-manifest','/assets/manifest.json');
  }
  ready(){
    if(!this.manifest)return;
    let unique=true;
    let loadedPages=0;
    let decodedBytes=0;
    this.frames.clear();
    this.cachedAssets.clear();
    this.factionUnitAssets={};
    this.factionBuildingAssets={};
    for(const atlas of this.manifest.atlases){
      if(!this.scene.textures.exists(atlas.key))continue;
      loadedPages++;
      const tex=this.scene.textures.get(atlas.key);
      const source=tex.source[0];
      decodedBytes+=source.width*source.height*4;
      for(const name of tex.getFrameNames()){if(this.frames.has(name))unique=false;this.frames.set(name,atlas.key);}
    }
    this._loadedAtlasPages=loadedPages;
    this._decodedAtlasMiB=decodedBytes/1048576;
    const entries=Object.entries(this.manifest.assets);
    this._assetCount=entries.length;
    for(const [id,asset] of entries){
      const envKey=`env:${id}`;
      this.cachedAssets.set(id,{
        asset,
        originX:asset.anchor[0]/asset.width,
        originY:asset.anchor[1]/asset.height,
        visualTop:asset.visualTop,
        envKey,
        hasEnv:asset.kind==='environment'&&this.scene.textures.exists(envKey),
      });
    }
    for(const [factionId,def] of Object.entries(FACTIONS)){
      const units:Record<string,CachedAsset>={};
      const buildings:Record<string,CachedAsset>={};
      for(const [role,u] of Object.entries(def.units)){
        const cached=this.cachedAssets.get(u.id);
        if(cached?.asset.animations)units[role]=cached;
      }
      for(const [role,b] of Object.entries(def.buildings)){
        const cached=this.cachedAssets.get(b.id);
        if(cached?.asset.animations)buildings[role]=cached;
      }
      this.factionUnitAssets[factionId]=units;
      this.factionBuildingAssets[factionId]=buildings;
    }
    const factionIds=[...this.requiredIds];
    const environmentIds=['tile-grass-0','tile-grass-1','tile-grass-2','tile-grass-3','tile-dirt-0','tile-dirt-1','tile-dirt-2','tile-stone','tree-pine','tree-oak','ore','stump','ruin-pillar','ruin-ring','flowers','crystal','reeds','tile-water','tile-shallows','tile-mud','tile-rock','tile-bridge'];
    this.complete=unique&&factionIds.every(id=>!!this.manifest!.assets[id])&&environmentIds.every(id=>this.hasEnvironment(id))&&entries.filter(([id,a])=>a.kind==='environment'||this.requiredIds.has(id)).every(([id,a])=>a.kind==='environment'?this.hasEnvironment(id):!!a.animations&&Object.values(a.animations).every(animation=>Object.values(animation.directions).every(names=>names.length===animation.frames&&names.every(name=>a.pages?.includes(this.frames.get(name)??'')))));
  }
  get loaded(){return this.complete;}
  get loadedAtlasPages(){return this._loadedAtlasPages;}
  get decodedAtlasMiB(){return this._decodedAtlasMiB;}
  get assetCount(){return this._assetCount;}
  hasEnvironment(id:string){return this.cachedAssets.get(id)?.hasEnv??false;}
  begin(){this.frameStamp++;this.renderedUnits=0;}
  end(){
    const stamp=this.frameStamp;
    for(const [id,entry] of this.entitySprites){
      if(entry.seen!==stamp){
        if(entry.visible){entry.sprite.setVisible(false);entry.visible=false;}
        if(stamp-entry.seen>RETIRE_AFTER_FRAMES){entry.sprite.destroy();this.entitySprites.delete(id);}
      }
    }
    for(const [key,entry] of this.envSprites){
      if(entry.seen!==stamp){
        if(entry.visible){entry.sprite.setVisible(false);entry.visible=false;}
        if(stamp-entry.seen>RETIRE_AFTER_FRAMES){entry.sprite.destroy();this.envSprites.delete(key);}
      }
    }
  }
  reset(){
    for(const entry of this.entitySprites.values())entry.sprite.destroy();
    this.entitySprites.clear();
    for(const entry of this.envSprites.values())entry.sprite.destroy();
    this.envSprites.clear();
  }
  destroyTerrain(){
    for(const chunk of this.terrainChunks)chunk.rt.destroy();
    this.terrainChunks.length=0;
  }
  private entryForKey(key:string):SpriteEntry|undefined{
    if(key.startsWith('entity:')){
      const id=Number(key.slice(7));
      if(Number.isFinite(id))return this.entitySprites.get(id);
    }
    return this.envSprites.get(key);
  }
  entityTop(id:number):number|null{
    const entry=this.entitySprites.get(id);
    if(!entry||!entry.visible||entry.visualTop===undefined)return null;
    return entry.y-entry.sprite.displayOriginY+entry.visualTop;
  }
  top(key:string):number|null{
    const entry=this.entryForKey(key);
    return entry&&entry.visualTop!==undefined?entry.y-entry.sprite.displayOriginY+entry.visualTop:null;
  }
  /** Null means this object is still using placeholder art. Sample only on clicks. */
  contains(key:string,x:number,y:number):boolean|null{
    const entry=this.entryForKey(key);if(!entry||!entry.visible)return null;
    const sprite=entry.sprite;
    const px=Math.floor(x-sprite.x+sprite.displayOriginX);
    const py=Math.floor(y-sprite.y+sprite.displayOriginY);
    if(px<0||py<0||px>=sprite.width||py>=sprite.height)return false;
    return (this.scene.textures.getPixelAlpha(px,py,sprite.texture.key,sprite.frame.name)??0)>32;
  }
  private updateEntry(entry:SpriteEntry|undefined,cached:CachedAsset,texture:string,frame:string|undefined,x:number,y:number,depth:number,alpha:number):SpriteEntry{
    if(!entry){
      const sprite=this.scene.add.image(x,y,texture,frame);
      sprite.setOrigin(cached.originX,cached.originY);
      sprite.setDepth(depth);
      if(alpha!==1)sprite.setAlpha(alpha);
      return {sprite,texKey:texture,frameName:frame,originX:cached.originX,originY:cached.originY,x,y,depth,alpha,visualTop:cached.visualTop,visible:true,seen:this.frameStamp};
    }
    const sprite=entry.sprite;
    if(!entry.visible){sprite.setVisible(true);entry.visible=true;}
    if(entry.texKey!==texture||entry.frameName!==frame){
      sprite.setTexture(texture,frame);
      entry.texKey=texture;entry.frameName=frame;
    }
    if(entry.originX!==cached.originX||entry.originY!==cached.originY){
      sprite.setOrigin(cached.originX,cached.originY);
      entry.originX=cached.originX;entry.originY=cached.originY;
    }
    if(entry.x!==x||entry.y!==y){
      sprite.setPosition(x,y);
      entry.x=x;entry.y=y;
    }
    // Phaser queues a scene-wide depth sort even when the value is unchanged.
    if(entry.depth!==depth){
      sprite.setDepth(depth);
      entry.depth=depth;
    }
    if(entry.alpha!==alpha){
      sprite.setAlpha(alpha);
      entry.alpha=alpha;
    }
    entry.visualTop=cached.visualTop;
    entry.seen=this.frameStamp;
    return entry;
  }
  environment(key:string,id:string,x:number,y:number){
    const cached=this.cachedAssets.get(id);if(!cached||!cached.hasEnv)return false;
    const prev=this.envSprites.get(key);
    const next=this.updateEntry(prev,cached,cached.envKey,undefined,x,y,y,1);
    if(!prev)this.envSprites.set(key,next);
    return true;
  }
  entity(e:Entity,state:GameState,x:number,y:number,viewSide:Side=0){
    const factionId=state.players[e.side].faction;
    const cached=e.kind==='unit'
      ? this.factionUnitAssets[factionId]?.[e.role]
      : this.factionBuildingAssets[factionId]?.[e.role];
    if(!cached)return false;
    const animations=cached.asset.animations!;
    let name=e.hp<=0?'death':e.kind==='building'?(e.progress<1?'construction':e.gateOpen?'open':'idle'):e.animation;
    // The simulation's short attack marker must not truncate a longer rendered recovery.
    const attack=animations.attack;
    if(e.kind==='unit'&&name==='idle'&&e.cooldown>0&&attack&&e.animTime<attack.frames/attack.fps)name='attack';
    const animation=animations[name]??animations.idle;if(!animation)return false;
    const direction=e.kind==='building'?'0':DIRECTIONS[((Math.round(e.facing)%8)+8)%8];
    const frames=animation.directions[direction]??animation.directions['0'];if(!frames?.length)return false;
    let index=0;
    if(name==='construction')index=Math.min(frames.length-1,Math.floor(e.progress*frames.length));
    else if(name==='death')index=Math.min(frames.length-1,Math.floor(e.animTime/1.2*frames.length));
    else {
      const tick=Math.floor(e.animTime*Math.max(1,animation.fps));
      const ot=e.order.type;
      const working=name==='attack'&&e.role==='worker'&&(ot==='gather'||ot==='build');
      index=animation.loop||working?tick%frames.length:Math.min(tick,frames.length-1);
    }
    const frame=frames[index],texture=this.frames.get(frame);if(!texture)return false;
    if(e.kind==='unit'&&e.hp>0)this.renderedUnits++;
    const alpha=e.illusion&&e.side===viewSide?.55:1;
    const prev=this.entitySprites.get(e.id);
    const next=this.updateEntry(prev,cached,texture,frame,x,y,y,alpha);
    if(!prev)this.entitySprites.set(e.id,next);
    return true;
  }
  ground(state:GameState,project:(x:number,y:number)=>{x:number;y:number},underlay?:GroundUnderlay):boolean{
    this.destroyTerrain();
    const hasTileArt=this.hasEnvironment('tile-grass-0');
    if(!hasTileArt&&!underlay)return false;
    const rawLeft=Math.floor(project(0,state.height).x-64);
    const left=rawLeft-(rawLeft&1);
    const top=-80;
    const totalW=(state.width+state.height)*32+128;
    const totalH=(state.width+state.height)*16+320;
    const cols=Math.ceil(totalW/CHUNK_W),rows=Math.ceil(totalH/CHUNK_H);
    const seed=state.seed||7;
    const w=state.width,h=state.height;
    const fallbackGrass=this.cachedAssets.get('tile-grass-0');
    for(let row=0;row<rows;row++){
      const cy=top+row*CHUNK_H;
      const ch=Math.min(CHUNK_H,top+totalH-cy);
      const minY=cy-24,maxY=cy+ch+48;
      for(let col=0;col<cols;col++){
        const cx=left+col*CHUNK_W;
        const cw=Math.min(CHUNK_W,left+totalW-cx);
        const minX=cx-36,maxX=cx+cw+36;
        let rt:Phaser.GameObjects.RenderTexture|null=null;
        for(let y=0;y<h;y++){
          for(let x=0;x<w;x++){
            const p=project(x+.5,y+.5);
            if(p.x<minX||p.x>maxX||p.y<minY||p.y>maxY)continue;
            if(!rt){
              rt=this.scene.add.renderTexture(cx,cy,cw,ch).setOrigin(0,0).setDepth(-100);
            }
            const n=((x*73856093)^(y*19349663)^seed)>>>0;
            const terrain=state.terrain[y*w+x];
            if(underlay){
              rt.stamp(underlay.textureKey,underlay.diamondFrame,p.x-cx,p.y-cy,{tint:underlay.colors[terrain],originX:.5,originY:.5});
              if(!hasTileArt&&terrain==='grass'&&n%4===0&&underlay.tuftFrame){
                rt.stamp(underlay.textureKey,underlay.tuftFrame,p.x-cx-7,p.y-cy+1,{alpha:.35,tint:0x91a262,originX:.5,originY:.5});
              }
            }
            if(hasTileArt){
              const id=terrain==='grass'?`tile-grass-${n%4}`:terrain==='road'?`tile-dirt-${n%3}`:`tile-${terrain}`;
              const cached=this.cachedAssets.get(id);
              const tile=cached?.hasEnv?cached:fallbackGrass!;
              rt.stamp(tile.envKey,undefined,p.x-cx-tile.asset.anchor[0],p.y-cy-tile.asset.anchor[1],{originX:0,originY:0});
            }
          }
        }
        if(rt){
          rt.render();
          this.terrainChunks.push({rt,left:cx,top:cy,right:cx+cw,bottom:cy+ch,visible:true});
        }
      }
    }
    return true;
  }
  cullTerrain(left:number,top:number,right:number,bottom:number){
    for(const chunk of this.terrainChunks){
      const inView=chunk.right>=left&&chunk.left<=right&&chunk.bottom>=top&&chunk.top<=bottom;
      if(inView!==chunk.visible){chunk.visible=inView;chunk.rt.setVisible(inView);}
    }
  }
}
