import Phaser from 'phaser';
import ArtRuntime from './ArtRuntime';
import GameAudio from './GameAudio';
import type { GameState, BuildingRole, Entity, TerrainKind, UnitRole } from '../core/types';
import { canPlace, isVisible, issueCommand, stepGame } from '../core/simulation';
import { PlayerView } from '../core/observation';
import { FACTIONS } from '../core/content';
import { captureDigitHotkeys } from '../ui/availability';

const TILE_W = 64, TILE_H = 32, OX = 1600, OY = 80;
const CAMERA_TAP:Record<string,readonly [number,number]> = {
  ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1],
  KeyW:[0,-1],KeyS:[0,1],KeyD:[1,0],
};
const TERRAIN_COLORS:Record<TerrainKind,number> = {
  grass:0x536b48,road:0x85805a,mud:0x74634d,shallows:0x5b9b98,water:0x387986,rock:0x697980,bridge:0x95734e,
};
let sceneUidCounter = 0;

export function project(x:number,y:number) { return {x:OX+(x-y)*TILE_W/2,y:OY+(x+y)*TILE_H/2}; }
export function unproject(x:number,y:number) { return {x:((x-OX)/32+(y-OY)/16)/2,y:((y-OY)/16-(x-OX)/32)/2}; }

interface PooledSprite {
  img:Phaser.GameObjects.Image;
  frame:string;
  x:number;
  y:number;
  sx:number;
  sy:number;
  tint:number;
  alpha:number;
  visible:boolean;
}

class FxPool {
  private pool:PooledSprite[]=[];
  private cursor=0;
  private prevCursor=0;
  readonly layer:Phaser.GameObjects.Layer;
  constructor(private scene:Phaser.Scene,private textureKey:string,depth:number){
    this.layer=scene.add.layer().setDepth(depth);
  }
  begin(){this.cursor=0;}
  draw(frame:string,x:number,y:number,tint=0xffffff,alpha=1,sx=1,sy=1){
    const idx=this.cursor++;
    let item=this.pool[idx];
    if(!item){
      const img=this.scene.add.image(x,y,this.textureKey,frame);
      if(sx!==1||sy!==1)img.setScale(sx,sy);
      if(tint!==0xffffff)img.setTint(tint);
      if(alpha!==1)img.setAlpha(alpha);
      this.layer.add(img);
      item={img,frame,x,y,sx,sy,tint,alpha,visible:true};
      this.pool[idx]=item;
      return;
    }
    const img=item.img;
    if(!item.visible){img.setVisible(true);item.visible=true;}
    if(item.frame!==frame){img.setFrame(frame);item.frame=frame;}
    if(item.x!==x||item.y!==y){img.setPosition(x,y);item.x=x;item.y=y;}
    if(item.sx!==sx||item.sy!==sy){img.setScale(sx,sy);item.sx=sx;item.sy=sy;}
    if(item.tint!==tint){
      if(tint===0xffffff)img.clearTint();else img.setTint(tint);
      item.tint=tint;
    }
    if(item.alpha!==alpha){img.setAlpha(alpha);item.alpha=alpha;}
  }
  end(){
    for(let i=this.cursor;i<this.prevCursor;i++){
      const item=this.pool[i];
      if(item.visible){item.img.setVisible(false);item.visible=false;}
    }
    this.prevCursor=this.cursor;
  }
  hideAll(){
    for(let i=0;i<this.prevCursor;i++){
      const item=this.pool[i];
      if(item.visible){item.img.setVisible(false);item.visible=false;}
    }
    this.cursor=0;this.prevCursor=0;
  }
}

interface Options {pixelDensity?:number;state:GameState;onSelection:(ids:number[])=>void;onNotice:(text:string)=>void;onReady?:()=>void;viewBounds?:()=>{top:number;bottom:number}}
export default class GameScene extends Phaser.Scene {
  public state:GameState;
  public selected:number[]=[];
  public buildRole:BuildingRole|null=null;
  public paused=false;
  private options:Options;
  private art!:ArtRuntime;
  private playerView=new PlayerView(0);
  private audio?:GameAudio;
  private resultSoundPlayed=false;
  public get muted(){return this.audio?.muted??false;}
  public toggleMuted(){return this.audio?.toggleMuted()??false;}
  public get audioStatus(){return this.audio?.status??{state:'locked',muted:false};}
  public get artStatus(){return {enabled:this.art?.enabled??false,loaded:this.art?.loaded??false,assets:this.art?.assetCount??0,loadedAtlasPages:this.art?.loadedAtlasPages??0,decodedAtlasMiB:this.art?.decodedAtlasMiB??0,renderedUnits:this.art?.renderedUnits??0};}
  private actors!:Phaser.GameObjects.Graphics;
  private overlay!:Phaser.GameObjects.Graphics;
  private fxKey='';
  private fogKey='';
  private shadowPool!:FxPool;
  private overlayPool!:FxPool;
  private fogTexture:Phaser.Textures.CanvasTexture|null=null;
  private fogContainer:Phaser.GameObjects.Container|null=null;
  private fogStates=new Uint8Array(0);
  private fogWidth=0;
  private fogHeight=0;
  private lastFogTick=-1;
  private lastVisSize=-1;
  private lastExpSize=-1;
  private shallowReeds:{index:number;key:string;px:number;py:number}[]=[];
  private resourceKeys=new Map<number,string>();
  private selectedSet=new Set<number>();
  private entityById=new Map<number,Entity>();
  private entityIndexTick=-1;
  private entityIndexCount=-1;
  private lastCursor='';
  private keys:Record<string,Phaser.Input.Keyboard.Key>={};
  private groups:Record<string,number[]>={};
  private drag:{x:number;y:number;wx:number;wy:number}|null=null;
  private pan:{x:number;y:number}|null=null;
  private attackMode=false;
  private accumulated=0;
  private fogClock=0;
  private attackedNoticeAt=new Map<number,number>();
  private buildingAlertAt=-Infinity;
  private workerAlertAt=-Infinity;
  private combatEffects:{from:{x:number;y:number};to:{x:number;y:number};born:number;color:number;heavy:boolean}[]=[];
  private markers:{x:number;y:number;born:number;attack:boolean}[]=[];
  constructor(options:Options) {super({key:'world'});this.options=options;this.state=options.state;}
  private get pixelDensity(){return this.options.pixelDensity??1;}
  private get dragThreshold(){return 6*this.pixelDensity;}
  preload(){this.art=new ArtRuntime(this,new URLSearchParams(location.search).get('art')!=='placeholder');this.art.preload(this.state.players.map(p=>p.faction));}
  private createFxAtlas(){
    const uid=++sceneUidCounter;
    this.fxKey=`rts-fx-${uid}`;
    this.fogKey=`rts-fog-${uid}`;
    const tex=this.textures.createCanvas(this.fxKey,256,256)!;
    const ctx=tex.context;
    ctx.clearRect(0,0,256,256);

    // 1. Solid white 2x2 sampled inside 4x4 pad for bars/rects
    ctx.fillStyle='#ffffff';
    ctx.fillRect(2,2,4,4);
    tex.add('pixel',0,3,3,2,2);

    // 2. Ownership chevron triangle (center at 15, 6 -> top at y-3, tip at y+2)
    ctx.beginPath();ctx.moveTo(12,3);ctx.lineTo(18,3);ctx.lineTo(15,8);ctx.closePath();ctx.fill();
    tex.add('chevron',0,10,2,10,8);

    // 3. Placeholder grass tuft
    ctx.strokeStyle='#ffffff';ctx.lineWidth=1;
    ctx.beginPath();ctx.moveTo(26,7);ctx.lineTo(28,3);ctx.stroke();
    tex.add('tuft',0,24,2,8,8);

    // 4. Projectile dot (radius 4 centered at 42, 8)
    ctx.beginPath();ctx.arc(42,8,4,0,Math.PI*2);ctx.fill();
    tex.add('dot',0,36,2,12,12);

    // 5. Corpse X mark (center 60, 7)
    ctx.lineWidth=2;
    ctx.beginPath();ctx.moveTo(55,5);ctx.lineTo(65,9);ctx.moveTo(55,9);ctx.lineTo(65,5);ctx.stroke();
    tex.add('corpse',0,52,2,16,10);

    // 6. Projectile impact ring (radius 8 centered at 84, 14)
    ctx.beginPath();ctx.arc(84,14,8,0,Math.PI*2);ctx.stroke();
    tex.add('impact',0,72,2,24,24);

    // 7. Unit shadow ellipse (27x12, #14201c @ 0.38)
    ctx.fillStyle='rgba(20,32,28,0.38)';
    ctx.beginPath();ctx.ellipse(116,10,13.5,6,0,0,Math.PI*2);ctx.fill();
    tex.add('shadow-unit',0,100,2,32,16);

    // 8. Ground base diamond (65x33 centered at 171, 21)
    ctx.fillStyle='#ffffff';
    ctx.beginPath();ctx.moveTo(171,4.5);ctx.lineTo(203.5,21);ctx.lineTo(171,37.5);ctx.lineTo(138.5,21);ctx.closePath();ctx.fill();
    tex.add('diamond',0,136,2,70,38);

    // 9. Building shadow ellipse (70x30, #14201c @ 0.38)
    ctx.fillStyle='rgba(20,32,28,0.38)';
    ctx.beginPath();ctx.ellipse(40,64,35,15,0,0,Math.PI*2);ctx.fill();
    tex.add('shadow-building',0,2,46,76,36);

    // 10. Building selection ring (82x39, 2px white)
    ctx.strokeStyle='#ffffff';ctx.lineWidth=2;
    ctx.beginPath();ctx.ellipse(127,70,41,19.5,0,0,Math.PI*2);ctx.stroke();
    tex.add('ring-building',0,82,46,90,48);

    // 11. Unit selection ring (35x17, 2px white)
    ctx.beginPath();ctx.ellipse(197,58,17.5,8.5,0,0,Math.PI*2);ctx.stroke();
    tex.add('ring-unit',0,176,46,42,24);

    // 12. Raised ring (28x13, 1px white)
    ctx.lineWidth=1;
    ctx.beginPath();ctx.ellipse(193,84,14,6.5,0,0,Math.PI*2);ctx.stroke();
    tex.add('raised',0,176,74,34,20);

    // 13. Shield ring (35x39, 1px white)
    ctx.beginPath();ctx.ellipse(24,124,17.5,19.5,0,0,Math.PI*2);ctx.stroke();
    tex.add('shield',0,2,100,44,48);

    // 14. Surge ring (36x16, 2px white)
    ctx.lineWidth=2;
    ctx.beginPath();ctx.ellipse(72,112,18,8,0,0,Math.PI*2);ctx.stroke();
    tex.add('surge',0,50,100,44,24);

    // 15. Click marker ring (50x24 base, 2px white)
    ctx.beginPath();ctx.ellipse(130,117,25,12,0,0,Math.PI*2);ctx.stroke();
    tex.add('marker',0,100,100,60,34);

    tex.setSmoothPixelArt(false);
    tex.refresh();
  }
  private initFog(){
    const w=this.state.width,h=this.state.height;
    if(this.fogTexture&&this.fogWidth===w&&this.fogHeight===h){
      this.fogStates.fill(255);
      this.lastFogTick=-1;this.lastVisSize=-1;this.lastExpSize=-1;
      return;
    }
    this.fogContainer?.destroy(true);
    this.fogContainer=null;
    if(this.textures.exists(this.fogKey))this.textures.remove(this.fogKey);
    const tex=this.textures.createCanvas(this.fogKey,w,h)!;
    // Linear + smoothPixelArt gives crisp anti-aliased isometric diamond edges in 1 quad.
    tex.setSmoothPixelArt(true);
    this.fogTexture=tex;
    this.fogWidth=w;this.fogHeight=h;
    this.fogStates=new Uint8Array(w*h).fill(255);
    this.lastFogTick=-1;this.lastVisSize=-1;this.lastExpSize=-1;
    const img=this.add.image(0,0,this.fogKey).setOrigin(0,0).setRotation(Math.PI/4).setScale(32*Math.SQRT2);
    this.fogContainer=this.add.container(OX,OY,[img]).setScale(1,.5).setDepth(100000);
  }
  create() {
    this.audio=new GameAudio();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN,()=>{
      this.audio?.dispose();
      this.art.reset();
      this.art.destroyTerrain();
      if(this.fxKey&&this.textures.exists(this.fxKey))this.textures.remove(this.fxKey);
      if(this.fogKey&&this.textures.exists(this.fogKey))this.textures.remove(this.fogKey);
    });
    this.art.ready();
    if(this.art.enabled&&!this.art.loaded)this.options.onNotice('Artwork could not load. Check that the local server is running, then restart the match.');
    this.cameras.main.setBackgroundColor('#131f22');
    this.createFxAtlas();
    this.shadowPool=new FxPool(this,this.fxKey,0);
    this.actors=this.add.graphics().setDepth(1);
    this.overlayPool=new FxPool(this,this.fxKey,100001);
    this.overlay=this.add.graphics().setDepth(100002);
    this.drawGround();
    this.initFog();
    this.cameras.main.setBounds(OX-this.state.height*32-64,-80,(this.state.width+this.state.height)*32+128,(this.state.width+this.state.height)*16+320).setZoom(this.pixelDensity);
    this.centerOn(this.state.starts[0].x,this.state.starts[0].y);
    this.input.mouse?.disableContextMenu();
    this.keys=this.input.keyboard!.addKeys('W,A,S,D,UP,DOWN,LEFT,RIGHT,SPACE,SHIFT') as Record<string,Phaser.Input.Keyboard.Key>;
    this.input.keyboard!.on('keydown',(e:KeyboardEvent)=>this.key(e));
    this.input.on('pointerdown',(p:Phaser.Input.Pointer)=>{
      if(p.middleButtonDown()){this.drag=null;this.pan={x:p.x,y:p.y};return;}
      if(this.paused||(this.state.winner!==null||this.state.draw))return;
      if(p.rightButtonDown()){this.order(p);return;}
      const world=this.cameras.main.getWorldPoint(p.x,p.y);this.drag={x:p.x,y:p.y,wx:world.x,wy:world.y};
    });
    this.input.on('pointermove',(p:Phaser.Input.Pointer)=>{
      if(!this.pan)return;
      if(!p.middleButtonDown()){this.pan=null;return;}
      const c=this.cameras.main;c.scrollX-=(p.x-this.pan.x)/c.zoom;c.scrollY-=(p.y-this.pan.y)/c.zoom;this.pan={x:p.x,y:p.y};
    });
    this.input.on('pointerup',(p:Phaser.Input.Pointer)=>{
      if(p.button===1){this.pan=null;return;}
      if(p.button!==0||!this.drag)return;
      const drag=this.drag;this.drag=null;const world=this.cameras.main.getWorldPoint(p.x,p.y);
      if(this.paused||(this.state.winner!==null||this.state.draw))return;
      const pos=unproject(world.x,world.y);
      if(this.buildRole){
        const role=this.buildRole;
        if(issueCommand(this.state,0,{type:'build',ids:this.selected,role,x:role==='gate'?Math.round(pos.x):Math.floor(pos.x)+.5,y:role==='gate'?Math.round(pos.y):Math.floor(pos.y)+.5})) {this.setBuildRole(null);this.options.onNotice('Construction ordered.');this.audio?.play('order');}
        else this.options.onNotice('Cannot build here. Select a worker and check resources and space.');
        return;
      }
      if(this.attackMode){this.attackMode=false;this.order(p,true);return;}
      let ids:number[]=[];
      if(Math.hypot(p.x-drag.x,p.y-drag.y)>this.dragThreshold){
        const x1=Math.min(drag.wx,world.x),x2=Math.max(drag.wx,world.x),y1=Math.min(drag.wy,world.y),y2=Math.max(drag.wy,world.y);
        for(const e of this.state.entities){
          if(e.side!==0||e.kind!=='unit'||e.hp<=0)continue;
          const qx=OX+(e.x-e.y)*32,qy=OY+(e.x+e.y)*16;
          if(qx>=x1&&qx<=x2&&qy>=y1&&qy<=y2)ids.push(e.id);
        }
      } else {const hit=this.hit(world.x,world.y);if(hit?.side===0)ids=[hit.id];}
      if(this.keys.SHIFT.isDown||this.input.activePointer.event.shiftKey)ids=[...new Set([...this.selected,...ids])];
      this.select(ids);
    });
    const clearPointerDrag=()=>{this.pan=null;this.drag=null;};
    this.input.on('pointerupoutside',clearPointerDrag);
    window.addEventListener('blur',clearPointerDrag);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN,()=>window.removeEventListener('blur',clearPointerDrag));
    this.input.on('wheel',(_p:Phaser.Input.Pointer,_o:unknown,_dx:number,dy:number)=>{
      this.cameras.main.setZoom(Phaser.Math.Clamp(this.cameras.main.zoom-dy*.001*this.pixelDensity,0.55*this.pixelDensity,1.8*this.pixelDensity));
    });
    this.events.once(Phaser.Scenes.Events.SHUTDOWN,()=>this.input.keyboard?.removeAllListeners('keydown'));
    this.drawFog(true);
    this.options.onReady?.();
  }
  private ensureEntityIndex(){
    const entities=this.state.entities;
    if(this.entityIndexTick===this.state.tick&&this.entityIndexCount===entities.length)return;
    this.entityById.clear();
    for(let i=0;i<entities.length;i++){const e=entities[i];this.entityById.set(e.id,e);}
    this.entityIndexTick=this.state.tick;
    this.entityIndexCount=entities.length;
  }
  public controlGroups(){
    this.ensureEntityIndex();
    const result:Record<string,number[]>={};
    for(const key in this.groups){
      const ids=this.groups[key],aliveIds:number[]=[];
      for(let i=0;i<ids.length;i++){const e=this.entityById.get(ids[i]);if(e&&e.hp>0)aliveIds.push(ids[i]);}
      result[key]=aliveIds;
    }
    return result;
  }
  public recallGroup(key:string){const ids=this.controlGroups()[key];if(ids?.length)this.select(ids);}
  public selectEntities(ids:number[]){
    this.ensureEntityIndex();
    this.select(ids.filter(id=>{const e=this.entityById.get(id);return !!e&&e.hp>0&&this.visible(e);}));
  }
  public beginAttackMove(){if(this.paused||this.state.winner!==null||this.state.draw||!this.selected.length)return;this.attackMode=true;this.buildRole=null;this.options.onNotice('Attack move: click a destination.');}
  public setBuildRole(role:BuildingRole|null){this.buildRole=role;this.attackMode=false;}
  public centerOn(x:number,y:number){const q=project(x,y),camera=this.cameras.main;camera.centerOn(q.x,q.y);const bounds=this.options.viewBounds?.();if(bounds)camera.scrollY+=(camera.height/2-(bounds.top+bounds.bottom)/2)/camera.zoom;}
  public restart(state:GameState){
    this.audio?.reset();this.resultSoundPlayed=false;this.art.reset();
    this.shadowPool.hideAll();this.overlayPool.hideAll();
    this.state=state;this.playerView=new PlayerView(0);this.paused=false;this.accumulated=0;
    this.attackedNoticeAt.clear();this.buildingAlertAt=-Infinity;this.workerAlertAt=-Infinity;
    this.groups={};this.markers=[];this.combatEffects=[];this.resourceKeys.clear();
    this.entityIndexTick=-1;this.entityIndexCount=-1;
    this.setBuildRole(null);this.select([]);
    this.drawGround();this.initFog();this.drawFog(true);
    this.cameras.main.setBounds(OX-this.state.height*32-64,-80,(this.state.width+this.state.height)*32+128,(this.state.width+this.state.height)*16+320);
    this.centerOn(this.state.starts[0].x,this.state.starts[0].y);
  }
  public holdPosition(){if(this.paused||(this.state.winner!==null||this.state.draw)||!issueCommand(this.state,0,{type:'hold',ids:this.selected}))return false;this.attackMode=false;this.setBuildRole(null);this.audio?.play('order');this.options.onNotice('Holding position: attack in range without pursuing.');return true;}
  private select(ids:number[],audible=true){
    const changed=ids.length!==this.selected.length||ids.some((id,index)=>id!==this.selected[index]);
    this.selected=ids;
    this.selectedSet.clear();
    for(let i=0;i<ids.length;i++)this.selectedSet.add(ids[i]);
    this.options.onSelection(ids);
    if(audible&&changed&&ids.length)this.audio?.play('selection');
  }
  private key(e:KeyboardEvent){
    if(document.querySelector('dialog[open]'))return;
    if((e.target as HTMLElement)?.closest('input,textarea,select'))return;
    if(e.code==='Escape'){this.setBuildRole(null);this.attackMode=false;this.drag=null;return;}
    const playable=captureDigitHotkeys(this.paused,this.state.winner!==null||this.state.draw);
    if(e.code==='F2'){
      if(!playable)return;
      e.preventDefault();
      this.select(this.state.entities.filter(unit=>unit.side===0&&unit.kind==='unit'&&unit.role!=='worker'&&unit.hp>0).map(unit=>unit.id));
      return;
    }
    // A complete tap can arrive between updates, so held-key polling alone loses it.
    const direction=CAMERA_TAP[e.code]??(e.code==='KeyA'&&!this.selected.length?[-1,0]:undefined);
    if(direction&&!e.ctrlKey&&!e.metaKey&&!e.altKey){
      e.preventDefault();
      if(!e.repeat){const c=this.cameras.main,step=48*this.pixelDensity/c.zoom;c.scrollX+=direction[0]*step;c.scrollY+=direction[1]*step;}
      return;
    }
    if(!playable)return;
    if(e.code==='KeyA'&&!e.ctrlKey&&!e.metaKey&&this.selected.length){this.attackMode=true;this.buildRole=null;this.options.onNotice('Attack move: click a destination.');}
    if(e.code==='Space'){e.preventDefault();const hq=this.state.entities.find(v=>v.side===0&&v.role==='hq');if(hq)this.centerOn(hq.x,hq.y);}
    if(e.code==='KeyH'&&!e.ctrlKey&&!e.metaKey&&!e.altKey)this.holdPosition();
    if(e.code==='KeyX'&&issueCommand(this.state,0,{type:'stop',ids:this.selected}))this.audio?.play('order');
    if((e.code==='KeyQ'||e.code==='KeyF')&&issueCommand(this.state,0,{type:'ability',ids:this.selected}))this.audio?.play('order');
    if(/^Digit[0-9]$/.test(e.code)){
      e.preventDefault();const n=e.code.slice(-1);
      if(e.ctrlKey||e.metaKey){this.groups[n]=[...this.selected];this.options.onNotice(`Group ${n} assigned.`);}
      else this.recallGroup(n);
    }
  }
  private visible(e:Entity){return e.side===0||this.state.visible[0].has(Math.floor(e.y)*this.state.width+Math.floor(e.x));}
  private hit(x:number,y:number){return [...this.state.entities].sort((a,b)=>(b.x+b.y)-(a.x+a.y)||b.id-a.id).find(e=>{if(e.hp<=0||!this.visible(e))return false;const rendered=this.art.contains(`entity:${e.id}`,x,y);if(rendered!==null)return rendered;const q=project(e.x,e.y);const r=e.kind==='building'?35:14;return Math.abs(x-q.x)<r&&y>q.y-(e.kind==='building'?65:35)&&y<q.y+12;});}
  private order(p:Phaser.Input.Pointer,attack=false){
    if(this.buildRole){this.setBuildRole(null);return;}
    const world=this.cameras.main.getWorldPoint(p.x,p.y);const pos=unproject(world.x,world.y);const hit=this.hit(world.x,world.y);
    let ok=false;
    const own=this.state.entities.filter(e=>this.selectedSet.has(e.id)&&e.side===0&&e.hp>0);
    const producers=own.filter(e=>e.kind==='building'&&(e.role==='hq'||e.role==='barracks'));
    if(producers.length&&!attack&&!own.some(e=>e.kind==='unit')){
      ok=issueCommand(this.state,0,{type:'setRally',ids:producers.map(e=>e.id),x:pos.x,y:pos.y});
      this.options.onNotice(ok?'Rally point set. New units will move here.':'Choose open ground for the rally point.');
      if(ok)this.audio?.play('order');
      return;
    }
    if(hit&&hit.side===1)ok=issueCommand(this.state,0,{type:'attack',ids:this.selected,target:hit.id});
    else if(hit&&hit.side===0&&hit.kind==='building'&&hit.hp<hit.maxHp)ok=issueCommand(this.state,0,{type:'repair',ids:this.selected,target:hit.id});
    else {
      const resource=[...this.state.resources].sort((a,b)=>(b.x+b.y)-(a.x+a.y)).find(r=>{if(r.amount<=0||!this.state.visible[0].has(Math.floor(r.y)*this.state.width+Math.floor(r.x)))return false;const rendered=this.art.contains(`resource:${r.id}`,world.x,world.y);if(rendered!==null)return rendered;const q=project(r.x,r.y);return Math.abs(q.x-world.x)<24&&Math.abs(q.y-15-world.y)<30;});
      if(resource&&!attack)ok=issueCommand(this.state,0,{type:'gather',ids:this.selected,target:resource.id});
      else ok=issueCommand(this.state,0,{type:attack?'attackMove':'move',ids:this.selected,x:Phaser.Math.Clamp(pos.x,.5,this.state.width-.5),y:Phaser.Math.Clamp(pos.y,.5,this.state.height-.5)});
    }
    if(ok){this.markers.push({...project(pos.x,pos.y),born:this.time.now,attack});this.audio?.play('order');}
  }
  update(_time:number,delta:number){
    if(!this.actors)return;
    if(!this.paused&&(this.state.winner===null&&!this.state.draw)){
      this.accumulated+=Math.min(delta/1000,.15);
      while(this.accumulated>=.05){stepGame(this.state,.05);this.accumulated-=.05;this.processEvents();}
    }
    if(this.selected.length){
      this.ensureEntityIndex();
      let dropped=false;
      for(let i=0;i<this.selected.length;i++){
        const e=this.entityById.get(this.selected[i]);
        if(!e||e.hp<=0||!this.visible(e)){dropped=true;break;}
      }
      if(dropped){
        const living:number[]=[];
        for(let i=0;i<this.selected.length;i++){
          const id=this.selected[i],e=this.entityById.get(id);
          if(e&&e.hp>0&&this.visible(e))living.push(id);
        }
        this.select(living,false);
      }
    }
    const k=this.keys;
    const left=k.LEFT.isDown||(k.A.isDown&&!this.selected.length);
    const right=k.RIGHT.isDown||k.D.isDown;
    const up=k.UP.isDown||k.W.isDown;
    const down=k.DOWN.isDown||k.S.isDown;
    if((left||right||up||down)&&!document.querySelector('dialog[open]')){
      const c=this.cameras.main,s=Math.min(delta,40)*.75*this.pixelDensity/c.zoom;
      if(left)c.scrollX-=s;
      if(right)c.scrollX+=s;
      if(up)c.scrollY-=s;
      if(down)c.scrollY+=s;
    }
    const c=this.cameras.main;
    const dispW=c.width/c.zoomX,dispH=c.height/c.zoomY;
    const vwLeft=c.scrollX+c.width*.5-dispW*.5,vwTop=c.scrollY+c.height*.5-dispH*.5;
    const vwRight=vwLeft+dispW,vwBottom=vwTop+dispH;
    this.art.cullTerrain(vwLeft-64,vwTop-64,vwRight+64,vwBottom+64);
    this.drawActors(vwLeft,vwTop,vwRight,vwBottom);
    this.drawOverlay(vwLeft,vwTop,vwRight,vwBottom);
    this.fogClock+=delta;
    if(this.fogClock>150){this.fogClock=0;this.drawFog(false);}
  }
  private processEvents(){
    const state=this.state;
    const events=state.events;
    if(!events.length){
      if((state.winner!==null||state.draw)&&!this.resultSoundPlayed){this.resultSoundPlayed=true;this.audio?.play(state.winner===0?'victory':'defeat');}
      return;
    }
    this.ensureEntityIndex();
    const faction=FACTIONS[state.players[0].faction],vis0=state.visible[0],width=state.width,height=state.height;
    let buildingAlert:Entity|undefined,workerAlert:Entity|undefined;
    for(let i=0;i<events.length;i++){
      const event=events[i];
      if(event.type==='attack'){
        const inBounds=event.x>=0&&event.y>=0&&event.x<width&&event.y<height;
        const vis=inBounds&&vis0.has(Math.floor(event.y)*width+Math.floor(event.x));
        if(vis){
          const source=event.source!==undefined?this.entityById.get(event.source):undefined;
          const target=event.target!==undefined?this.entityById.get(event.target):undefined;
          if(source&&target&&this.visible(target)){
            const sFaction=FACTIONS[state.players[source.side].faction];
            const def=source.kind==='unit'?sFaction.units[source.role as UnitRole]:undefined;
            if(source.kind==='building'||(def?.range??0)>3){
              this.combatEffects.push({from:project(source.x,source.y),to:project(target.x,target.y),born:state.time,color:sFaction.color,heavy:!!def?.buildingDamageMultiplier});
            }
          }
          this.audio?.play('attack');
        }
        const target=event.target!==undefined?this.entityById.get(event.target):undefined;
        // An own target is known even if its attacker is outside vision. Never reveal the attacker.
        if(!target||target.side!==0)continue;
        if(target.kind==='building'&&state.time-(this.attackedNoticeAt.get(target.id)??-Infinity)>=12)buildingAlert??=target;
        else if(target.kind==='unit'&&target.role==='worker')workerAlert??=target;
      }else if(event.side===0){
        if(event.type==='message'&&event.text)this.options.onNotice(event.text);
        if(event.type==='build'&&event.text==='Construction complete'){
          this.audio?.play('build');
          const entity=state.entities.find(e=>e.side===0&&e.kind==='building'&&Math.hypot(e.x-event.x,e.y-event.y)<.1);
          this.options.onNotice(entity?`${faction.buildings[entity.role as BuildingRole].name} complete.`:'Construction complete.');
        }
        if(event.type==='train'){
          this.audio?.play('train');
          const entity=state.entities.find(e=>e.side===0&&e.kind==='unit'&&Math.hypot(e.x-event.x,e.y-event.y)<.1);
          this.options.onNotice(entity?`${faction.units[entity.role as UnitRole].name} ready.`:'Unit recruited.');
        }
        if(event.type==='research'&&event.text?.endsWith('complete')){this.audio?.play('train');this.options.onNotice(`${event.text}.`);}
      }
    }
    if((state.winner!==null||state.draw)&&!this.resultSoundPlayed){this.resultSoundPlayed=true;this.audio?.play(state.winner===0?'victory':'defeat');}
    if(buildingAlert){
      this.attackedNoticeAt.set(buildingAlert.id,state.time);this.buildingAlertAt=state.time;
      this.options.onNotice(`${faction.buildings[buildingAlert.role as BuildingRole].name} under attack!`);
    }else if(workerAlert&&state.time-this.buildingAlertAt>=12&&state.time-this.workerAlertAt>=12){
      this.workerAlertAt=state.time;this.options.onNotice('Workers under attack!');
    }
  }
  private diamond(g:Phaser.GameObjects.Graphics,x:number,y:number,w:number,h:number,color:number,alpha=1){g.fillStyle(color,alpha);g.beginPath();g.moveTo(x,y-h/2);g.lineTo(x+w/2,y);g.lineTo(x,y+h/2);g.lineTo(x-w/2,y);g.closePath();g.fillPath();}
  private drawGround(){
    this.art.ground(this.state,project,{textureKey:this.fxKey,diamondFrame:'diamond',tuftFrame:'tuft',colors:TERRAIN_COLORS});
    // Precompute decorative reed coordinates once per map instead of scanning every tile per frame.
    this.shallowReeds.length=0;
    const terrain=this.state.terrain,w=this.state.width;
    for(let i=0;i<terrain.length;i++){
      if(terrain[i]==='shallows'&&i%7===0){
        const tx=i%w+.5,ty=Math.floor(i/w)+.5;
        this.shallowReeds.push({index:i,key:`reeds:${i}`,px:OX+(tx-ty)*32,py:OY+(tx+ty)*16});
      }
    }
  }
  private resourceKey(id:number){
    let key=this.resourceKeys.get(id);
    if(!key){key=`resource:${id}`;this.resourceKeys.set(id,key);}
    return key;
  }
  private drawPlaceholderResource(g:Phaser.GameObjects.Graphics,kind:string,px:number,py:number){
    g.fillStyle(0x142a22,.3).fillEllipse(px+4,py+4,41,17,16);
    if(kind==='wood'){g.fillStyle(0x634d34).fillRect(px-3,py-25,6,28);g.fillStyle(0x274b3b).fillTriangle(px-22,py-17,px,py-67,px+22,py-17);g.fillStyle(0x3d6950).fillTriangle(px-18,py-28,px-2,py-68,px+12,py-28);g.fillStyle(0x71915b).fillTriangle(px-13,py-44,px-2,py-68,px+7,py-44);}
    else{g.fillStyle(0x53616a).fillTriangle(px-19,py+1,px-9,py-22,px+13,py-2);g.fillStyle(0x92adad).fillTriangle(px-9,py-22,px+3,py-25,px+13,py-2);g.fillStyle(0xb8cfba).fillTriangle(px+2,py-4,px+8,py-18,px+21,py+1);}
  }
  private drawPlaceholderEntity(g:Phaser.GameObjects.Graphics,e:Entity,px:number,py:number,selected:boolean){
    const faction=this.state.players[e.side].faction,orc=faction==='orcs',color=FACTIONS[faction].color;
    const dead=e.hp<=0,alpha=dead?.35:e.illusion&&e.side===this.playerView.side?.5:1;
    if(e.kind==='building'){
      const size=e.role==='hq'?1.25:e.role==='tower'?.75:1;const w=48*size,h=(e.role==='tower'?78:43)*size;const y=py;
      this.diamond(g,px,y,82*size,40*size,orc?0x4c5148:0x427357,alpha);
      g.fillStyle(orc?0x64533f:0x837955,alpha).fillRect(px-w/2,y-h,w,h-4);
      if(orc){g.fillStyle(0x353e43,alpha).fillTriangle(px-w/2-10,y-h+4,px,y-h-23,px+w/2+10,y-h+4);g.lineStyle(3,0xb2a57a,alpha).lineBetween(px-w/2,y-h+7,px-w/2,y-5);g.lineBetween(px+w/2,y-h+7,px+w/2,y-5);}
      else{g.fillStyle(0x42765b,alpha).fillEllipse(px,y-h,80*size,37,20);g.fillStyle(0x81aa70,alpha).fillEllipse(px-9,y-h-7,50*size,22,16);g.fillStyle(0xa2dcb1,alpha*.8).fillCircle(px,y-h-17,5);}
      g.fillStyle(0x263638,alpha).fillRect(px-8,y-25,16,22);g.fillStyle(color,alpha).fillRect(px+w/2-2,y-h-15,15,13);
      if(e.role==='barracks'){g.lineStyle(3,0xc7c2a0,alpha).lineBetween(px-9,y-h+8,px+9,y-h+24);g.lineBetween(px+9,y-h+8,px-9,y-h+24);}
      if(e.role==='depot'){g.fillStyle(0xa08a59,alpha).fillRect(px+18,y-15,15,12);}
      if(e.progress<1){g.fillStyle(0x182b2a,.6).fillRect(px-34,y-12,68,6);g.fillStyle(0xe4c578).fillRect(px-34,y-12,68*e.progress,6);}
    }else{
      const bob=e.animation==='walk'?Math.sin(e.animTime*12)*2:Math.sin(this.state.time*2+e.id)*.5;const y=py+bob;
      if(!orc){g.fillStyle(0xc4e8cb,.55*alpha).fillEllipse(px-10,y-21,20,12,14);g.fillEllipse(px+10,y-21,20,12,14);}
      g.lineStyle(3,orc?0x473f37:0x526c52,alpha).lineBetween(px-4,y-10,px-5,y);g.lineBetween(px+4,y-10,px+5,y);
      g.fillStyle(orc?0x545c51:0x94ac79,alpha).fillEllipse(px,y-17,e.role==='melee'?23:17,20,16);
      g.fillStyle(orc?0x87936a:0xc9c4a0,alpha).fillCircle(px,y-30,6);
      g.fillStyle(color,alpha).fillRect(px-6,y-22,12,4);
      const facingAngle=e.facing*Math.PI/4;const dx=Math.cos(facingAngle),dy=Math.sin(facingAngle)*.5;const swing=e.animation==='attack'?Math.sin(e.animTime*15)*7:0;
      if(e.role==='worker'){g.lineStyle(2,0xc9b78e,alpha).lineBetween(px+7,y-9,px+14+swing,y-31);g.lineBetween(px+8,y-29,px+20,y-27);}
      if(e.role==='melee'){g.lineStyle(4,0xc5c6b3,alpha).lineBetween(px+8,y-12,px+14+swing,y-35);g.fillStyle(orc?0x744d3c:0x849f6c,alpha).fillEllipse(px-10,y-17,9,17,14);}
      if(e.role==='ranged'){g.lineStyle(2,0xd2ba7d,alpha).strokeEllipse(px+11,y-20,10,23,14);}
      if(e.role==='special'){g.lineStyle(2,0xbfb586,alpha).lineBetween(px+10,y-4,px+10,y-36);g.fillStyle(orc?0xebaf58:0xa5e9cb,alpha).fillCircle(px+10,y-38,5);}
      g.fillStyle(0xf4e7b7,alpha).fillCircle(px+dx*4,y-30+dy*2,1.5);
      if(e.momentum>0){g.lineStyle(2,0xe8a24e,.7).strokeEllipse(px,py+2,28+e.momentum,13,16);}
    }
    if(!dead&&(selected||e.hp<e.maxHp)){
      const w=e.kind==='building'?54:30,y=py-(e.kind==='building'?95:46);g.fillStyle(0x182426,.9).fillRect(px-w/2-1,y-1,w+2,5);g.fillStyle(e.side===0?0xa8cc85:0xd87560).fillRect(px-w/2,y,w*Math.max(0,e.hp/e.maxHp),3);
    }
  }
  private drawActors(vwLeft:number,vwTop:number,vwRight:number,vwBottom:number){
    const g=this.actors;
    if(g.commandBuffer.length)g.clear();
    this.art.begin();
    this.shadowPool.begin();
    const state=this.state,width=state.width,explored0=state.explored[0],vis0=state.visible[0];
    const vLeft=vwLeft-220,vRight=vwRight+220,vTop=vwTop-240,vBottom=vwBottom+240;

    if(this.art.loaded){
      // Final-art fast path: sprites depth-sort in Phaser DisplayList; shadows batch in 1 quad draw call.
      for(const r of this.playerView.remembered(state)){
        const tile=Math.floor(r.y)*width+Math.floor(r.x);
        if(!explored0.has(tile))continue;
        const px=OX+(r.x-r.y)*32,py=OY+(r.x+r.y)*16;
        if(px<vLeft||px>vRight||py<vTop||py>vBottom)continue;
        if(r.amount>0){
          const env=r.kind==='crystal'?'crystal':r.kind==='ore'?'ore':r.id%3===0?'tree-oak':'tree-pine';
          this.art.environment(this.resourceKey(r.id),env,px,py);
        }else if(r.kind==='wood'){
          this.art.environment(this.resourceKey(r.id),'stump',px,py);
        }
      }
      const entities=state.entities,viewSide=this.playerView.side;
      for(let i=0;i<entities.length;i++){
        const e=entities[i];
        if(e.side!==0&&!vis0.has(Math.floor(e.y)*width+Math.floor(e.x)))continue;
        const px=OX+(e.x-e.y)*32,py=OY+(e.x+e.y)*16;
        if(px<vLeft||px>vRight||py<vTop||py>vBottom)continue;
        const isBuilding=e.kind==='building';
        this.shadowPool.draw(isBuilding?'shadow-building':'shadow-unit',px+4,py+4);
        if(this.selectedSet.has(e.id)){
          this.shadowPool.draw(isBuilding?'ring-building':'ring-unit',px,py+2,e.side===0?0xe5d98e:0xec7269);
        }
        this.art.entity(e,state,px,py,viewSide);
      }
      for(let i=0;i<this.shallowReeds.length;i++){
        const reed=this.shallowReeds[i];
        if(!explored0.has(reed.index))continue;
        if(reed.px<vLeft||reed.px>vRight||reed.py<vTop||reed.py>vBottom)continue;
        this.art.environment(reed.key,'reeds',reed.px,reed.py);
      }
    }else{
      // Placeholder fallback preserves painter's order in Graphics.
      const remembered=[...this.playerView.remembered(state)];
      const objects:[number,'r'|'e',any][]=[];
      for(const r of remembered){
        if(r.amount>0&&explored0.has(Math.floor(r.y)*width+Math.floor(r.x)))objects.push([r.x+r.y,'r',r]);
      }
      for(const e of state.entities){
        if(this.visible(e))objects.push([e.x+e.y,'e',e]);
      }
      objects.sort((a,b)=>a[0]-b[0]);
      for(let i=0;i<objects.length;i++){
        const item=objects[i];
        if(item[1]==='r'){
          const r=item[2],px=OX+(r.x-r.y)*32,py=OY+(r.x+r.y)*16;
          if(px<vLeft||px>vRight||py<vTop||py>vBottom)continue;
          const env=r.kind==='crystal'?'crystal':r.kind==='ore'?'ore':r.id%3===0?'tree-oak':'tree-pine';
          if(!this.art.environment(this.resourceKey(r.id),env,px,py))this.drawPlaceholderResource(g,r.kind,px,py);
        }else{
          const e=item[2] as Entity,px=OX+(e.x-e.y)*32,py=OY+(e.x+e.y)*16;
          if(px<vLeft||px>vRight||py<vTop||py>vBottom)continue;
          const isBuilding=e.kind==='building',selected=this.selectedSet.has(e.id);
          this.shadowPool.draw(isBuilding?'shadow-building':'shadow-unit',px+4,py+4);
          if(selected)this.shadowPool.draw(isBuilding?'ring-building':'ring-unit',px,py+2,e.side===0?0xe5d98e:0xec7269);
          if(!this.art.entity(e,state,px,py,this.playerView.side))this.drawPlaceholderEntity(g,e,px,py,selected);
        }
      }
      for(let i=0;i<this.shallowReeds.length;i++){
        const reed=this.shallowReeds[i];
        if(explored0.has(reed.index)&&reed.px>=vLeft&&reed.px<=vRight&&reed.py>=vTop&&reed.py<=vBottom){
          this.art.environment(reed.key,'reeds',reed.px,reed.py);
        }
      }
      for(const r of remembered){
        if(r.kind==='wood'&&r.amount<=0&&explored0.has(Math.floor(r.y)*width+Math.floor(r.x))){
          const px=OX+(r.x-r.y)*32,py=OY+(r.x+r.y)*16;
          if(px>=vLeft&&px<=vRight&&py>=vTop&&py<=vBottom)this.art.environment(this.resourceKey(r.id),'stump',px,py);
        }
      }
    }
    this.shadowPool.end();
    this.art.end();
  }
  private drawFog(force=false){
    const tex=this.fogTexture;
    if(!tex)return;
    const state=this.state,vis0=state.visible[0],exp0=state.explored[0];
    if(!force&&state.tick===this.lastFogTick&&vis0.size===this.lastVisSize&&exp0.size===this.lastExpSize)return;
    this.lastFogTick=state.tick;this.lastVisSize=vis0.size;this.lastExpSize=exp0.size;
    const total=state.width*state.height,states=this.fogStates,data=tex.data;
    if(!data)return;
    let dirty=false;
    for(let i=0;i<total;i++){
      const next=vis0.has(i)?0:exp0.has(i)?1:2;
      if(states[i]===next)continue;
      states[i]=next;dirty=true;
      const o=i*4;
      data[o]=0x10;data[o+1]=0x20;data[o+2]=0x22;
      data[o+3]=next===0?0:next===1?122:250;
    }
    if(dirty){
      tex.context.putImageData(tex.imageData,0,0);
      tex.refresh();
    }
  }
  private drawOverlay(vwLeft:number,vwTop:number,vwRight:number,vwBottom:number){
    const g=this.overlay;
    if(g.commandBuffer.length)g.clear();
    const pool=this.overlayPool;
    pool.begin();
    const state=this.state,width=state.width,height=state.height,vis0=state.visible[0],time=state.time;
    const vLeft=vwLeft-220,vRight=vwRight+220,vTop=vwTop-240,vBottom=vwBottom+240;

    // Corpses
    const corpses=state.corpses;
    for(let i=0;i<corpses.length;i++){
      const corpse=corpses[i];
      if(corpse.x<0||corpse.y<0||corpse.x>=width||corpse.y>=height||!vis0.has(Math.floor(corpse.y)*width+Math.floor(corpse.x)))continue;
      const cx=OX+(corpse.x-corpse.y)*32,cy=OY+(corpse.x+corpse.y)*16;
      if(cx<vLeft||cx>vRight||cy<vTop||cy>vBottom)continue;
      pool.draw('corpse',cx,cy,0xbbb79f,.6);
    }

    // Units & buildings indicators + health/progress bars (all in one single-texture sprite batch!)
    const entities=state.entities;
    for(let i=0;i<entities.length;i++){
      const e=entities[i];
      if(e.hp<=0)continue;
      if(e.side!==0&&!vis0.has(Math.floor(e.y)*width+Math.floor(e.x)))continue;
      const cx=OX+(e.x-e.y)*32,cy=OY+(e.x+e.y)*16;
      if(cx<vLeft||cx>vRight||cy<vTop||cy>vBottom)continue;
      const selected=this.selectedSet.has(e.id);
      // Ownership stays readable when both armies have the same faction artwork.
      pool.draw('chevron',cx,cy+9,e.side===0?0xb9e493:0xf08572,.95);
      if((e.shield??0)>0){
        pool.draw('shield',cx,cy-14,0xb59af0,.35+.45*(e.shield!/e.maxShield!));
      }
      if((e.surgeUntil??0)>time){
        pool.draw('surge',cx,cy+2,0x83d5cf,.7);
      }
      if(e.entrenchedAt!==undefined){
        const ready=time-e.entrenchedAt>=3;
        g.lineStyle(ready?3:1,0xedc675,ready?.85:.4).strokeRect(cx-16,cy-8,32,16);
        if(!ready){
          const pw=32*Math.min(1,(time-e.entrenchedAt)/3);
          pool.draw('pixel',cx-16+pw/2,cy+15.5,0xedc675,.8,pw/2,1.5);
        }
      }
      if(e.raised){
        pool.draw('raised',cx,cy,0x82dec8,.7);
      }
      if(selected||e.hp<e.maxHp){
        const isBuilding=e.kind==='building';
        const w=isBuilding?54:30;
        const y=(this.art.entityTop(e.id)??(cy-(isBuilding?89:40)))-6;
        pool.draw('pixel',cx,y+1.5,0x182426,.9,(w+2)/2,2.5);
        const fillW=w*Math.max(0,e.hp/e.maxHp);
        if(fillW>0)pool.draw('pixel',cx-w/2+fillW/2,y+1.5,e.side===0?0xa8cc85:0xd87560,1,fillW/2,1.5);
        if(isBuilding&&e.progress<1){
          pool.draw('pixel',cx,y+9,0x182b2a,.8,27,2);
          const pw=54*e.progress;
          if(pw>0)pool.draw('pixel',cx-27+pw/2,y+9,0xe4c578,1,pw/2,2);
        }
      }
    }

    // Selected rally flags & emplaced cannon range rings (drawn even if the selected origin is off-screen).
    if(this.selected.length){
      this.ensureEntityIndex();
      for(let i=0;i<this.selected.length;i++){
        const e=this.entityById.get(this.selected[i]);
        if(!e||e.hp<=0)continue;
        if(e.side===0&&e.rally){
          const fx=OX+(e.x-e.y)*32,fy=OY+(e.x+e.y)*16;
          const tx=OX+(e.rally.x-e.rally.y)*32,ty=OY+(e.rally.x+e.rally.y)*16;
          g.lineStyle(1,0xe4c578,.55).lineBetween(fx,fy,tx,ty);
          g.lineStyle(2,0xe4c578,1).strokeEllipse(tx,ty,22,11,16).lineBetween(tx,ty,tx,ty-32);
          g.fillStyle(0xe4c578,1).fillTriangle(tx,ty-32,tx+18,ty-26,tx,ty-20);
        }
        if(e.entrenchedAt!==undefined&&e.role==='special'&&this.visible(e)){
          const cx=OX+(e.x-e.y)*32,cy=OY+(e.x+e.y)*16;
          const ready=time-e.entrenchedAt>=3;
          const range=FACTIONS[state.players[e.side].faction].units.special.range+(ready?3:0);
          g.lineStyle(1,0xedc675,.3).strokeEllipse(cx,cy,range*64*Math.SQRT2,range*32*Math.SQRT2,48);
        }
      }
    }

    // Combat projectiles & impact rings (batched sprites instead of 101-vertex Earcut circles!)
    let fxWrite=0;
    for(let i=0;i<this.combatEffects.length;i++){
      const f=this.combatEffects[i];
      if(time-f.born>=.5)continue;
      this.combatEffects[fxWrite++]=f;
      const t=Math.min(1,(time-f.born)/.35);
      const x=f.from.x+(f.to.x-f.from.x)*t;
      const y=f.from.y-24+(f.to.y-f.from.y)*t-Math.sin(t*Math.PI)*(f.heavy?25:5);
      const scale=f.heavy?1:.5;
      pool.draw('dot',x,y,f.color,1-t*.6,scale,scale);
      if(t>=1)pool.draw('impact',f.to.x,f.to.y-20,f.color,.5);
    }
    this.combatEffects.length=fxWrite;

    // Click order markers (batched sprites)
    const now=this.time.now;
    let mkWrite=0;
    for(let i=0;i<this.markers.length;i++){
      const m=this.markers[i];
      if(now-m.born>=700)continue;
      this.markers[mkWrite++]=m;
      const age=(now-m.born)/700;
      pool.draw('marker',m.x,m.y,m.attack?0xe38b6b:0xf0dfa3,1-age,(15+age*35)/50,(7+age*17)/24);
    }
    this.markers.length=mkWrite;

    // Interactive drag box & build placement preview (only active during user drag/build!)
    if(this.drag||this.buildRole){
      const p=this.input.activePointer;
      const world=this.cameras.main.getWorldPoint(p.x,p.y);
      if(this.drag&&Math.hypot(p.x-this.drag.x,p.y-this.drag.y)>this.dragThreshold&&!this.buildRole){
        g.lineStyle(1,0xe5dca6).strokeRect(this.drag.wx,this.drag.wy,world.x-this.drag.wx,world.y-this.drag.wy);
        g.fillStyle(0xd6e9a5,.12).fillRect(this.drag.wx,this.drag.wy,world.x-this.drag.wx,world.y-this.drag.wy);
      }
      if(this.buildRole){
        const pos=unproject(world.x,world.y);
        const x=this.buildRole==='gate'?Math.round(pos.x):Math.floor(pos.x)+.5,y=this.buildRole==='gate'?Math.round(pos.y):Math.floor(pos.y)+.5,q=project(x,y);
        const valid=canPlace(state,0,this.buildRole,x,y);
        const size=FACTIONS[state.players[0].faction].buildings[this.buildRole].size;
        this.diamond(g,q.x,q.y,size*64,size*32,valid?0xa6d99a:0xe27964,.5);
      }
    }
    pool.end();
    const nextCursor=this.buildRole||this.attackMode?'crosshair':'default';
    if(nextCursor!==this.lastCursor){
      this.lastCursor=nextCursor;
      this.game.canvas.style.cursor=nextCursor;
    }
  }
}
