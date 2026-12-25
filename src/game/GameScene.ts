import { canObserveTacticalEntity, isCrewless } from '../core/tactics';
import { WallPlacement } from './WallPlacement';
import { drawTacticsOverlay } from './TacticsOverlay';
import { Ambience } from './Ambience';
import { FestivalScenery } from './FestivalScenery';
import { activityOf, planStatusBars, type StatusPlan, type StatusSubject } from './StatusBars';
import Phaser from 'phaser';
import ArtRuntime from './ArtRuntime';
import { wantedArtIds } from './ArtDemand';
import { SceneSprites } from './SceneSprites';
import GameAudio,{type SoundView} from './GameAudio';
import type { Side, GameState, BuildingRole, Command, Entity, ResourceNode, Vec } from '../core/types';
import { canPlace, emplaced, isHostile, isVisible, issueCommand, stepGame } from '../core/simulation';
import { PlayerView } from '../core/observation';
import { publicObjectives } from '../core/objectives';
import { buildingFor, entityDefinition, factionFor, unitFor } from '../core/content-registry';
import { elevationAt, fogKey, levelOf, terrainRevision } from '../core/world-map';
import { beginActiveIndex, endActiveIndex, visibilityRevision } from '../core/step-cache';
import { terrainAt } from '../core/maps';
import { environmentPhase } from '../core/environment';
import { ruinGeometry } from '../core/ruins';
import { ControlProfiles, inputIsSuppressed } from './Controls';
import type { ControlAction, KeyboardState } from './Controls';
import { GamepadController } from './Gamepad';
import { StepPacer } from './StepPacer';
import { CameraMotion, edgeDirection } from './CameraMotion';
import { TouchControl, type Placement } from './TouchControl';
import { touchInput } from '../ui/touch-mode';
import { CombatEffects } from './CombatEffects';
import { Spectacle } from './effects/Spectacle';
import { effectPreferences } from './effects/EffectQuality';
import { drawAbilityAim } from './AbilityAim';
import { DayLight } from './effects/DayLight';
import { restoreEffectSheet } from './effects/EffectSheet';
import { LivingWater } from './effects/LivingWater';
import { DoubleTap, boxBetween, boxTouchesUnit, centralMember, nextInCycle, preferMilitary, toggleSelection } from './Selection';
import { economyEntityBusy } from '../core/economy';
import { applyOnlineRenderState } from '../online/render-state';
import type { OnlineRenderState } from '../online/render-state';
import type { ConstructionBlueprint } from '../core/planning';
import type { GameEvent } from '../core/types';
import { SHORE_TEXTURES, TerrainPainter } from './TerrainPainter';
import { resourceLook } from './ResourceLook';
import { biomeAt, builtOver, depositArt, depositShadow, matchScenery, treeLean } from './Scenery';
import { festive } from './SnowedScenery';
import { MIST_DARK } from './TerrainNoise';
import { AppearancePreferences, appearancePreferences, markerPolygon, ownershipStyle, type OwnershipStyle } from './Appearance';
import { abilityNeedsTarget } from '../core/specialist-systems';
import { ARTIFACTS, equipmentEligible, observedArtifacts } from '../core/unit-progression';
import { drawCosmeticBuilding } from './Cosmetics';
import type { CosmeticLoadout } from './Cosmetics';

const TILE_W = 64, TILE_H = 32, OX = 1600, OY = 80;
const CAMERA_TAP_ENTRIES:readonly (readonly [ControlAction, readonly [number, number]])[] = [
  ['cameraLeft',[-1,0]],['cameraRight',[1,0]],['cameraUp',[0,-1]],['cameraDown',[0,1]],
];
const CAMERA_TAP:Partial<Record<ControlAction,readonly [number,number]>> = {
  cameraLeft:[-1,0],cameraRight:[1,0],cameraUp:[0,-1],cameraDown:[0,1],
};
const TERRAIN_COLORS:Record<string,number> = {
  grass:0x536b48,road:0x85805a,mud:0x74634d,shallows:0x5b9b98,water:0x387986,
  rock:0x697980,bridge:0x95734e,sand:0xc3a568,snow:0xc8d9db,forest:0x2e4931,ice:0x94c9d9,
};
const HOVER_INTERVAL = 80;
/** Health of neutral creatures, which belong to nobody. */
const CREATURE_BAR=0xd47760;
/** Milliseconds between decisions about crowded status bars and covered units. In between they only follow their units. */
const PLAN_INTERVAL = 200;
/** A larger selection shows bars only for its wounded; the ground rings already mark the rest. */
const SMALL_SELECTION = 4;
const REDUCED_MOTION = typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
const RANK_COLORS = [0xc4bc9f, 0xdca676, 0xc9dbe3, 0xf4d77f] as const;
// Public objective markers render above fog but below selection and health UI.
const MARKER_DEPTH = 100000.5;
const ARTIFACT_COLORS = { weapon: 0xf6a55b, armor: 0xbdcddd, trinket: 0x83e2bc } as const;
const ARTWORK_NOTICE = 'Some artwork could not load. Check your connection, then refresh the page.';
export function project(x:number,y:number) { return {x:OX+(x-y)*TILE_W/2,y:OY+(x+y)*TILE_H/2}; }
export function unproject(x:number,y:number) { return {x:((x-OX)/32+(y-OY)/16)/2,y:((y-OY)/16-(x-OX)/32)/2}; }
export interface GameSceneOptions {
  pixelDensity?:number;state:GameState;onSelection:(ids:number[])=>void;onNotice:(text:string)=>void;onReady?:()=>void;onLoadProgress?:(progress:number)=>void;prefetchedManifest?:unknown;viewBounds?:()=>{top:number;bottom:number};
  controls?:ControlProfiles;appearance?:AppearancePreferences;viewSide?:Side;readOnly?:boolean;simulationEnabled?:boolean;remoteFrame?:OnlineRenderState;
  onCommand?:(side:Side,command:Command)=>boolean;onStep?:(state:GameState)=>void;onPhotoMode?:(enabled:boolean)=>void;onPause?:(paused:boolean)=>void;onActionSlot?:(slot:number)=>void;
}
export default class GameScene extends Phaser.Scene {
  public state:GameState;
  public selected:number[]=[];
  public buildRole:BuildingRole|null=null;
  private wallPlacement?:WallPlacement;
  /** Where a wall begins that a gamepad draws with two presses. */
  private wallStart:Vec|null=null;
  public buildDefinitionId:string|undefined;
  private _paused=false;
  get paused(){return this._paused;}
  set paused(value:boolean){
    if(value!==this._paused){this.pan=null;this.drag=null;}
    this._paused=value;
  }
  private options:GameSceneOptions;
  public readonly controls:ControlProfiles;
  public readonly appearance:AppearancePreferences;
  public readOnly=false;
  public simulationEnabled=true;
  public inputBlocked=false;
  private _viewSide:Side=0;
  public viewLevel=0;
  private lastGroundState:GameState|null=null;
  private lastGroundLevel=-1;
  private lastGroundRev=-1;
  private lastGroundWorldRev=-1;
  private lastGroundTerrain:GameState['terrain']|null=null;
  private lastGroundTiles:string[]=[];
  private lastGroundElev:number[]=[];
  private dirtyTilesBuf:number[]=[];
  private waterTiles:Array<{tile:number;x:number;y:number}>=[];
  private shallowReeds:Array<{tile:number;wx:number;wy:number}>=[];
  private prevPos=new Map<number,{x:number;y:number;level:number;animTime:number}>();
  private renderCoords=new Map<number,{x:number;y:number;wx:number;wy:number}>();
  private renderAlpha=1;
  private renderTime=0;
  private lastFogVisRev=-1;
  private lastFogVisSize=-1;
  private lastFogExpSize=-1;
  private lastFogLevel=-1;
  private lastFogSide=-1;
  private selectedSet=new Set<number>();
  private lastSelectionCheckTick=-1;
  private lastSelectionCheckCount=-1;
  private visibleEntities:Entity[]=[];
  private hasSelectedSiege=false;
  private hoveredId=0;
  private nextHoverAt=0;
  private lastCursor='';
  public setViewLevel(level:number){if(!Number.isInteger(level)||level<0||level>=(this.state.world?.levels.length??1))throw new Error('Unknown map level.');if(this.viewLevel===level)return;this.viewLevel=level;this.select([]);if(this.ground){this.drawGround();this.drawSceneObjects();this.drawFog();}this.events.emit('viewlevel',level);}
  private _photoMode=false;
  private photoPreviousPause=false;
  private art!:ArtRuntime;
  private sprites?:SceneSprites;
  private terrainPainter?:TerrainPainter;
  private ambience?:Ambience;private frameSeconds=0;
  private festival?:FestivalScenery;
  private statusPlans:ReadonlyMap<number,StatusPlan>=new Map();
  private coveredUnits:number[]=[];
  private nextPlanAt=0;
  private tacticsPanelOpen=false;
  private worldShapes=new Map<string,Phaser.GameObjects.Graphics>();
  private worldShapePool:Phaser.GameObjects.Graphics[]=[];
  private worldSeen=new Set<string>();
  private playerView=new PlayerView(0);
  private audio?:GameAudio;
  private resultSoundPlayed=false;
  public get muted(){return this.audio?.muted??false;}
  public toggleMuted(){return this.audio?.toggleMuted()??false;}
  public get audioStatus(){return this.audio?.status??{state:'locked',muted:false};}
  public get artStatus(){
    return {
      enabled:this.art?.enabled??false,loaded:this.art?.loaded??false,assets:this.art?.assetCount??0,
      loadedAtlasPages:this.art?.loadedAtlasPages??0,decodedAtlasMiB:this.art?.decodedAtlasMiB??0,
      detailSheets:this.art?.detailSheets??0,detailMiB:this.art?.detailMiB??0,renderedUnits:this.art?.renderedUnits??0,
    };
  }
  private ground!:Phaser.GameObjects.Graphics;
  private terrainDetails!:Phaser.GameObjects.Graphics;
  private actors!:Phaser.GameObjects.Graphics;
  /** Tactical marks: above the terrain and shadows, below every sprite. */
  private groundMarks!:Phaser.GameObjects.Graphics;
  private cosmeticLayer!:Phaser.GameObjects.Graphics;
  private cosmeticLoadouts=new Map<Side,CosmeticLoadout>();
  private decoratedBuildings:number[]=[];
  public setCosmeticLoadouts(loadouts:ReadonlyMap<Side,CosmeticLoadout>){this.cosmeticLoadouts=new Map([...loadouts].filter(([side])=>!!this.state.players[side]).map(([side,loadout])=>[side,Object.fromEntries(Object.entries(loadout).filter(([,item])=>item?.factionId===this.state.players[side].faction))]));if(this.cosmeticLayer)this.drawSceneObjects();}
  public getCosmetics(side:Side):CosmeticLoadout{return this.cosmeticLoadouts.get(side)??{};}
  public get cosmeticStatus(){return {players:[...this.cosmeticLoadouts].map(([side,loadout])=>({side,...Object.fromEntries(Object.entries(loadout).map(([slot,item])=>[slot,item?.id]))})),buildings:[...this.decoratedBuildings]};}
  private fog!:Phaser.GameObjects.Graphics;
  private overlay!:Phaser.GameObjects.Graphics;
  private heldKeys=new Set<string>();
  private queuedPointerModifiers=new WeakMap<Event,boolean>();
  private keyboardState:KeyboardState={codes:this.heldKeys,ctrl:false,meta:false,alt:false,shift:false};
  /** Battlefield gestures, and what the touch strip can ask of them. */
  public touch?:TouchControl;
  private controller=new GamepadController();
  private controllerCursor:{x:number;y:number}|null=null;
  private controllerActive=false;
  public gamepadConnected=false;
  private groups:Record<string,number[]>={};
  private drag:{x:number;y:number;wx:number;wy:number}|null=null;
  private pan:{x:number;y:number}|null=null;
  private attackMode=false;
  private targetMode:{kind:'ability'|'fieldRepair'|'bridge'|'barricade';ids:number[]}|null=null;
  private readonly pacer=new StepPacer();
  private fogClock=0;
  private attackedNoticeAt=new Map<number,number>();
  private buildingAlertAt=-Infinity;
  private workerAlertAt=-Infinity;
  private combatEffects=new CombatEffects();
  private spectacle?:Spectacle;
  private dayLight?:DayLight;
  private livingWater?:LivingWater;
  private motion=new CameraMotion(REDUCED_MOTION);
  private edgePointer:{x:number;y:number}|null=null;
  private clickRepeat=new DoubleTap();
  private keyRepeat=new DoubleTap(400);
  private lastAlert:Vec|null=null;
  private markers:{x:number;y:number;born:number;attack:boolean}[]=[];
  private remoteFrame:OnlineRenderState|undefined;
  private remoteEventTick=-1;
  private remoteFrameAt=0;
  private effectTime=0;
  private afterMatch=0;
  private blueprints:readonly ConstructionBlueprint[]=[];
  private blueprintSide:Side=0;
  private blueprintPlacement:{role:BuildingRole;point:(point:Vec)=>void;cancel:()=>void}|undefined;
  constructor(options:GameSceneOptions) {super({key:'world'});this.options=options;this.state=options.state;this.viewLevel=levelOf(options.state.starts[options.viewSide??0]);this.controls=options.controls??new ControlProfiles();this.appearance=options.appearance??appearancePreferences;this._viewSide=options.viewSide??0;this.playerView=new PlayerView(this._viewSide);this.readOnly=options.readOnly??false;this.simulationEnabled=options.simulationEnabled??true;this.remoteFrame=options.remoteFrame;if(this.remoteFrame)this.remoteEventTick=this.state.tick;}
  public get remote(){return !!this.remoteFrame;}
  public get objectiveObservation(){return this.remoteFrame?.objectiveView??this.playerView.observe(this.state);}
  public get canIssueCommands(){return this.canCommand;}
  public applyRemoteFrame(frame:OnlineRenderState){
    if(!this.remote||frame.localSide!==this.viewSide)throw new Error('Online frame has a different match perspective.');
    const terrainChanged=this.state.terrain.some((tile,i)=>tile!==frame.state.terrain[i]);
    applyOnlineRenderState(this.state,frame);this.remoteFrame=frame;
    this.prevPos.clear();this.renderCoords.clear();this.renderAlpha=1;this.renderTime=this.state.time;this.remoteFrameAt=performance.now();
    const events=frame.observedEvents.filter(event=>event.tick>this.remoteEventTick);
    if(this.actors){if(terrainChanged)this.drawGround();this.processEvents(events.map(event=>({type:event.type as GameEvent['type'],x:event.x,y:event.y,...(event.level===undefined?{}:{level:event.level}),side:event.side??this.viewSide,source:event.source,target:event.target,text:event.text,amount:event.amount,resource:event.resource as GameEvent['resource']})));this.drawFog();}
    this.remoteEventTick=Math.max(this.remoteEventTick,frame.state.tick);
  }
  public setBlueprints(items:readonly ConstructionBlueprint[],side:Side){this.blueprints=items.map(item=>({...item,workerIds:[...item.workerIds]}));this.blueprintSide=side;}
  public beginBlueprintPlacement(role:BuildingRole,point:(point:Vec)=>void,cancel:()=>void):()=>void {
    this.cancelBlueprintPlacement();this.setBuildRole(null);this.blueprintPlacement={role,point,cancel};
    return ()=>this.cancelBlueprintPlacement();
  }
  private cancelBlueprintPlacement(){const pending=this.blueprintPlacement;this.blueprintPlacement=undefined;pending?.cancel();}
  private placeBlueprint(pos:Vec):boolean {
    const pending=this.blueprintPlacement;if(!pending)return false;
    this.blueprintPlacement=undefined;pending.point({x:pending.role==='gate'?Math.round(pos.x):Math.floor(pos.x)+.5,y:pending.role==='gate'?Math.round(pos.y):Math.floor(pos.y)+.5,level:this.viewLevel});return true;
  }
  /** How far a replay has come between two steps, from 0 to 1. The replay steps outside this scene. */
  public playback:(()=>number)|undefined;
  /** Call before and after each replay step, so movement, sounds and effects match a live battle. */
  public beforePlaybackStep(){this.snapshotPrevPositions();}
  public afterPlaybackStep(state:GameState){this.state=state;this.processEvents();}
  public get viewSide(){return this._viewSide;}
  public set viewSide(side:Side){if(!Number.isInteger(side)||!this.state.players[side])throw new Error('Perspective must identify a player in this match.');if(this._viewSide===side)return;this._viewSide=side;this.playerView=new PlayerView(side);this.groups={};this.select([]);if(this.fog){this.drawSceneObjects();this.drawFog();}}
  public get photoMode(){return this._photoMode;}
  public setPhotoMode(enabled:boolean){
    if(this._photoMode===enabled)return;
    if(enabled){this.photoPreviousPause=this.paused;this.paused=true;this.setBuildRole(null);this.drag=null;this.pan=null;}
    else this.paused=this.photoPreviousPause;
    this._photoMode=enabled;this.options.onPhotoMode?.(enabled);this.options.onPause?.(this.paused);this.events.emit('photomode',enabled);
    if(this.actors){if(enabled)this.art.veilTrees([],true);this.drawSceneObjects();}
  }
  public togglePause(){if(this.remote){this.options.onNotice('The online match clock keeps running.');return;}if(this.photoMode||this.state.winner!==null||this.state.draw)return;this.paused=!this.paused;this.options.onPause?.(this.paused);}
  public command(command:Command):boolean {if(!this.canCommand)return false;if(command.type==='stop'||command.type==='hold')this.setBuildRole(null);const {events}=this.state,known=events.length,accepted=this.options.onCommand?.(this.viewSide,command)??issueCommand(this.state,this.viewSide,command);if(!this.remote&&this.spectacle)this.showCommand(events.slice(known));return accepted;}
  /** The next step starts a new list of events, so what an order sets off at once has to be shown now. */
  private showCommand(events:readonly GameEvent[]){const abilities=events.filter(event=>event.type==='ability'&&levelOf(event)===this.viewLevel);if(!abilities.length)return;const entities=new Map(this.state.entities.map(entity=>[entity.id,entity]));for(const event of abilities)this.showEvent(event,entities);}
  private get canCommand(){return !this.readOnly&&!this.photoMode&&!this.inputBlocked&&!this.paused&&!this.state.eliminated[this.viewSide]&&this.state.winner===null&&!this.state.draw;}
  private get controlContext(){return {selected:!!this.selected.length,playable:!this.photoMode&&(this.readOnly||!this.paused&&this.state.winner===null&&!this.state.draw)};}
  private inputSuppressed(target:EventTarget|null=document.activeElement){
    if(this.inputBlocked)return true;
    const modal=!!document.querySelector('dialog[open],.session-overlay:not([hidden]) [role="dialog"],[role="dialog"][aria-modal="true"]:not(dialog):not([hidden])');
    if(modal&&!document.querySelector('dialog[open],.session-overlay:not([hidden]) [role="dialog"]')){
      const custom=document.querySelectorAll('[role="dialog"][aria-modal="true"]:not(dialog):not([hidden])');
      let visibleModal=false;
      for(let i=0;i<custom.length;i++)if(!custom[i].closest('[hidden]')){visibleModal=true;break;}
      return inputIsSuppressed(target,visibleModal);
    }
    return inputIsSuppressed(target,modal);
  }
  private queueModifier(event?:{shiftKey?:boolean;ctrlKey?:boolean;metaKey?:boolean;altKey?:boolean}){
    if(!event)return this.controls.isHeld('queueModifier',this.keyboardState,this.controlContext);
    const captured=this.queuedPointerModifiers.get(event as Event);if(captured!==undefined)return captured;
    const codes=new Set(this.heldKeys);
    for(const [modifier,held] of [['Shift',event.shiftKey],['Control',event.ctrlKey],['Meta',event.metaKey],['Alt',event.altKey]] as const)if(held){codes.add(`${modifier}Left`);codes.add(`${modifier}Right`);}
    return this.controls.isHeld('queueModifier',{codes,shift:!!event.shiftKey,ctrl:!!event.ctrlKey,meta:!!event.metaKey,alt:!!event.altKey},this.controlContext);
  }
  private get pixelDensity(){return this.options.pixelDensity??1;}
  private get dragThreshold(){return 6*this.pixelDensity;}
  private onProgress?:(progress:number)=>void;
  private immediateAssetIds():Set<string>{
    const ids=new Set<string>(),seen=this.state.visible[this.viewSide];
    for(const e of this.state.entities){
      // Rivals still in the fog can wait. Spectators and replays can change sides at once.
      if(e.hp<=0||!this.readOnly&&e.side!==this.viewSide&&seen&&!seen.has(fogKey(this.state,e)))continue;
      const def=entityDefinition(this.state,e);
      ids.add(def.artId??def.id);
    }
    const visible=this.state.visible[this.viewSide];
    const world=this.state.world;
    if(world){
      for(const c of world.creatures){
        if(c.hp>0&&visible?.has(fogKey(this.state,c))){
          const monster=world.sites.find(site=>site.id===c.site)?.kind==='monster';
          ids.add(monster?'world-monster':'world-guardian');
        }
      }
    }
    return ids;
  }
  preload(){
    this.art=new ArtRuntime(this,new URLSearchParams(location.search).get('art')!=='placeholder');
    if(this.options.onLoadProgress&&typeof this.load.on==='function'){
      this.onProgress=(progress:number)=>this.options.onLoadProgress?.(progress);
      this.load.on('progress',this.onProgress);
    }
    this.art.preload(this.state.players.map(p=>p.faction),this.state.content,{
      immediateIds:this.immediateAssetIds(),
      deferSupplemental:true,
      wantedIds:()=>wantedArtIds(this.state),
      scenery:matchScenery(this.state),
      festive:festive(),
      manifest:this.options.prefetchedManifest,
    });
    const releaseArt=()=>{
      this.events.off(Phaser.Scenes.Events.SHUTDOWN,releaseArt);
      this.events.off(Phaser.Scenes.Events.DESTROY,releaseArt);
      if(this.onProgress){this.load.off('progress',this.onProgress);this.onProgress=undefined;}
      this.art.dispose();
    };
    this.events.once(Phaser.Scenes.Events.SHUTDOWN,releaseArt);
    this.events.once(Phaser.Scenes.Events.DESTROY,releaseArt);
  }
  create() {
    if(this.onProgress){this.load.off('progress',this.onProgress);this.onProgress=undefined;}
    const audio=this.audio=new GameAudio(),canvas=this.game.canvas,lifecycle=this.events;
    this.art.ready();
    if(this.art.enabled&&!this.art.loaded)this.options.onNotice(ARTWORK_NOTICE);
    if(typeof this.art.loadDeferred==='function')this.art.loadDeferred(()=>this.options.onNotice(ARTWORK_NOTICE));
    this.cameras.main.setBackgroundColor(`rgb(${MIST_DARK.join(',')})`);
    this.ground=this.add.graphics().setDepth(-101);this.terrainDetails=this.add.graphics().setDepth(-99);this.actors=this.add.graphics().setDepth(0);this.cosmeticLayer=this.add.graphics().setDepth(99999);this.fog=this.add.graphics().setDepth(100000);this.overlay=this.add.graphics().setDepth(100001);this.groundMarks=this.add.graphics().setDepth(.45);
    this.sprites=new SceneSprites(this,OX,OY);this.ambience=new Ambience(this.sprites,REDUCED_MOTION);this.terrainPainter=new TerrainPainter(this,OX,OY);
    this.festival=new FestivalScenery(this,this.art,REDUCED_MOTION,this.pixelDensity,()=>{const painter=this.terrainPainter;if(!painter)return;painter.snow=this.festival!.snow;painter.restore();this.drawGround();});
    this.terrainPainter.snow=this.festival.snow;this.spectacle=new Spectacle(this,this.art,effectPreferences,REDUCED_MOTION);this.dayLight=new DayLight(this,REDUCED_MOTION);this.livingWater=new LivingWater(this,OX,OY,SHORE_TEXTURES);
    this.drawGround();
    this.cameras.main.setBounds(OX-this.state.height*32-64,-80,(this.state.width+this.state.height)*32+128,(this.state.width+this.state.height)*16+320).setZoom(this.pixelDensity);
    this.centerOn(this.state.starts[this.viewSide].x,this.state.starts[this.viewSide].y);
    const preventMenu=(event:Event)=>event.preventDefault();
    canvas.addEventListener('contextmenu',preventMenu);
    const keydown=(e:KeyboardEvent)=>this.key(e),keyup=(e:KeyboardEvent)=>{this.heldKeys.delete(e.code);this.updateModifiers(e);};
    window.addEventListener('keydown',keydown);
    window.addEventListener('keyup',keyup);
    // Phaser dispatches pointer input later; remember the modifier at the native event.
    const captureQueue=(event:Event)=>this.queuedPointerModifiers.set(event,this.queueModifier(event as MouseEvent));
    for(const type of ['mousedown','mouseup','touchstart','touchend'])this.game.canvas.addEventListener(type,captureQueue,true);
    this.input.on('pointerdown',(p:Phaser.Input.Pointer)=>{
      if(this.inputSuppressed())return;
      if(p.middleButtonDown()){this.drag=null;this.pan={x:p.x,y:p.y};return;}
      this.controllerActive=false;
      if(this.photoMode||this.inputSuppressed()||!this.controlContext.playable)return;
      if(p.rightButtonDown()){this.order(p);return;}
      const world=this.cameras.main.getWorldPoint(p.x,p.y);this.drag={x:p.x,y:p.y,wx:world.x,wy:world.y};
    });
    this.input.on('pointermove',(p:Phaser.Input.Pointer)=>{
      if(this.inputSuppressed()){this.pan=null;return;}
      if(!this.pan)return;
      if(!p.middleButtonDown()){this.pan=null;return;}
      const c=this.cameras.main;c.scrollX-=(p.x-this.pan.x)/c.zoom;c.scrollY-=(p.y-this.pan.y)/c.zoom;this.motion.stop();this.pan={x:p.x,y:p.y};
    });
    this.input.on('pointerup',(p:Phaser.Input.Pointer)=>{
      if(p.button===1){this.pan=null;return;}
      if(p.button!==0||!this.drag)return;
      const drag=this.drag;this.drag=null;const world=this.cameras.main.getWorldPoint(p.x,p.y);
      if(this.photoMode||this.inputSuppressed()||!this.controlContext.playable)return;
      const pos=unproject(world.x,world.y);
      if(this.placeBlueprint(pos))return;
      if(this.completeTargetAt(world.x,world.y))return;
      if(this.drawsWall){this.orderWall(unproject(drag.wx,drag.wy),pos,this.queueModifier(this.input.activePointer.event));return;}
      if(this.buildRole){
        const role=this.buildRole,queued=this.queueModifier(this.input.activePointer.event);
        if(this.command({type:'build',...(queued?{queued}:{}),ids:this.selected,role,definitionId:this.buildDefinitionId,x:role==='gate'?Math.round(pos.x):Math.floor(pos.x)+.5,y:role==='gate'?Math.round(pos.y):Math.floor(pos.y)+.5,level:this.viewLevel})) {this.setBuildRole(null);this.options.onNotice('Construction ordered.');this.audio?.play('order');}
        else this.options.onNotice('Cannot build here. Select a worker and check resources and space.');
        return;
      }
      if(this.attackMode){this.order(p,true);return;}
      if(Math.hypot(p.x-drag.x,p.y-drag.y)<=this.dragThreshold&&this.recoverArtifactAt(world.x,world.y))return;
      let ids:number[]=[];const adding=this.queueModifier(this.input.activePointer.event);
      if(Math.hypot(p.x-drag.x,p.y-drag.y)>this.dragThreshold){
        this.selectBox(drag,world,p.event as MouseEvent|undefined,adding);return;
      } else {
        const hit=this.hit(world.x,world.y);
        if(hit?.side===this.viewSide)ids=this.clickRepeat.press(hit.id,this.time.now)?this.sameTypeOnScreen(hit):[hit.id];
        if(adding)ids=ids.length>1?[...new Set([...this.selected,...ids])]:toggleSelection(this.selected,ids);
      }
      this.select(ids);
    });
    const clearPointerDrag=()=>{this.pan=null;this.drag=null;this.heldKeys.clear();this.keyboardState={codes:this.heldKeys,ctrl:false,meta:false,alt:false,shift:false};this.controller.reset();this.controllerActive=false;};
    this.input.on('pointerupoutside',(p?:Phaser.Input.Pointer)=>{
      // A selection box often ends over the HUD. Finish it there instead of discarding it.
      const drag=this.drag,placing=this.buildRole||this.targetMode||this.attackMode||this.blueprintPlacement;
      clearPointerDrag();
      if(!p||!drag||placing||this.photoMode||this.inputSuppressed()||!this.controlContext.playable||Math.hypot(p.x-drag.x,p.y-drag.y)<=this.dragThreshold)return;
      this.selectBox(drag,this.cameras.main.getWorldPoint(p.x,p.y),p.event as MouseEvent|undefined,this.queueModifier(p.event));
    });
    window.addEventListener('blur',clearPointerDrag);
    this.input.on('wheel',(p:Phaser.Input.Pointer,_o:unknown,_dx:number,dy:number)=>{
      if(this.inputSuppressed())return;
      // One event can carry several notches when the browser merges them, or a runaway free-spinning wheel.
      this.zoomBy(Math.exp(-Phaser.Math.Clamp(dy,-400,400)*.0011),p);
    });
    const trackEdge=(event:MouseEvent)=>{this.edgePointer={x:event.clientX,y:event.clientY};},leaveWindow=()=>{this.edgePointer=null;};
    window.addEventListener('mousemove',trackEdge);document.documentElement.addEventListener('mouseleave',leaveWindow);window.addEventListener('blur',leaveWindow);
    const restoreGround=()=>{restoreEffectSheet(this);this.livingWater?.dispose();this.terrainPainter?.restore();this.drawGround();this.sprites?.onRestoreWebGL(this.state,this.viewSide,this.viewLevel);};
    this.game.renderer.on(Phaser.Renderer.Events.RESTORE_WEBGL,restoreGround);
    this.touch=this.createTouch();
    let cleaned=false;
    const cleanup=()=>{
      if(cleaned)return;cleaned=true;this.touch?.dispose();this.touch=undefined;
      this.game.renderer.off(Phaser.Renderer.Events.RESTORE_WEBGL,restoreGround);
      canvas.removeEventListener('contextmenu',preventMenu);
      lifecycle.off(Phaser.Scenes.Events.SHUTDOWN,cleanup);lifecycle.off(Phaser.Scenes.Events.DESTROY,cleanup);
      window.removeEventListener('keydown',keydown);window.removeEventListener('keyup',keyup);window.removeEventListener('blur',clearPointerDrag);
      window.removeEventListener('mousemove',trackEdge);document.documentElement.removeEventListener('mouseleave',leaveWindow);window.removeEventListener('blur',leaveWindow);
      for(const type of ['mousedown','mouseup','touchstart','touchend'])canvas.removeEventListener(type,captureQueue,true);
      clearPointerDrag();this.controllerCursor=null;this.gamepadConnected=false;audio.dispose();
      this.sprites?.dispose();this.sprites=undefined;this.terrainPainter?.dispose();this.terrainPainter=undefined;this.festival?.dispose();this.festival=undefined;this.spectacle?.dispose();this.spectacle=undefined;this.dayLight?.dispose();this.dayLight=undefined;this.livingWater?.dispose();this.livingWater=undefined;
      for(const g of this.worldShapes.values())g.destroy();this.worldShapes.clear();
      for(const g of this.worldShapePool)g.destroy();this.worldShapePool.length=0;
      this.cancelBlueprintPlacement();this.blueprints=[];
      if(this.photoMode){this._photoMode=false;this.paused=this.photoPreviousPause;this.options.onPhotoMode?.(false);this.options.onPause?.(this.paused);}
    };
    lifecycle.once(Phaser.Scenes.Events.SHUTDOWN,cleanup);lifecycle.once(Phaser.Scenes.Events.DESTROY,cleanup);
    this.drawFog();
    this.options.onReady?.();
  }
  private createTouch():TouchControl {
    const world=(at:Vec)=>this.cameras.main.getWorldPoint(at.x,at.y),camera=this.cameras.main;
    // A phone shows more of the field at the start. Nothing else about the view depends on touch.
    if(touchInput.active&&innerHeight<600)camera.setZoom(.6*this.pixelDensity);
    return new TouchControl({
      canvas:this.game.canvas,density:this.pixelDensity,camera,motion:this.motion,zoomLimits:[.55*this.pixelDensity,1.8*this.pixelDensity],reducedMotion:REDUCED_MOTION,
      blocked:()=>this.inputSuppressed(),playable:()=>!this.photoMode&&!this.inputSuppressed()&&this.controlContext.playable,canCommand:()=>this.canCommand,
      bounds:()=>this.options.viewBounds?.()??{top:0,bottom:camera.height},begin:()=>{this.controllerActive=false;this.drag=this.pan=null;},
      placement:()=>this.placement(),aiming:()=>this.attackMode||!!this.targetMode,place:at=>this.placeAt(at),placeLine:(from,to,keep)=>this.orderWall(unproject(from.x,from.y),unproject(to.x,to.y),keep),
      aim:(at,queued)=>{const point=world(at);if(this.attackMode)this.orderAt(at.x,at.y,true,queued);else this.completeTargetAt(point.x,point.y);},
      hit:at=>{const point=world(at);return this.hit(point.x,point.y);},deposit:at=>{const point=world(at);return !!this.depositAt(point.x,point.y);},own:entity=>entity.side===this.viewSide,
      selected:()=>this.state.entities.filter(e=>this.selectedSet.has(e.id)&&e.side===this.viewSide&&e.hp>0),select:ids=>this.select(ids),sameType:entity=>this.sameTypeOnScreen(entity),
      recover:at=>{const point=world(at);return this.recoverArtifactAt(point.x,point.y);},order:(at,queued)=>this.orderAt(at.x,at.y,false,queued),
      box:from=>{const point=from&&world(from);this.drag=from&&point?{x:from.x,y:from.y,wx:point.x,wy:point.y}:null;},
      boxEnd:(from,to,adding)=>{const point=world(from);this.selectBox({wx:point.x,wy:point.y},world(to),undefined,adding);},notice:text=>this.options.onNotice(text),
    });
  }
  /** What waits for a place on the ground: a building, a planned one or an engineer's structure. */
  private placement():Placement|null {
    const role=this.buildRole??this.blueprintPlacement?.role,definition=this.buildRole?this.buildDefinitionId:undefined,mode=this.targetMode?.kind;
    if(!role&&mode!=='bridge'&&mode!=='barricade')return null;
    const tile=(world:Vec)=>{const pos=unproject(world.x,world.y);return role==='gate'?{x:Math.round(pos.x),y:Math.round(pos.y)}:{x:Math.floor(pos.x)+.5,y:Math.floor(pos.y)+.5};};
    return {
      key:`${role??mode}:${definition??''}:${this.buildRole?'':'plan'}`,size:role?buildingFor(this.state,this.viewSide,role,definition).size:1,
      snap:world=>{const at=tile(world);return project(at.x,at.y);},
      valid:world=>{const at=tile(world);return role?canPlace(this.state,this.viewSide,role,at.x,at.y,definition,this.viewLevel):isVisible(this.state,this.viewSide,at.x,at.y,this.viewLevel);},
      ...(this.drawsWall?{line:(from:Vec,to:Vec)=>{const {text,ok}=this.walls.look(this.state,this.viewSide,this.onLevel(from),this.onLevel(to));return {valid:ok,text};}}:{}),
    };
  }
  private get drawsWall(){return WallPlacement.handles(this.state,this.viewSide,this.buildRole,this.buildDefinitionId);}
  private get walls(){return this.wallPlacement??=new WallPlacement(this,MARKER_DEPTH);}
  /** Map position of a point in world pixels, on the level in view. */
  private onLevel(world:Vec):Vec {return {...unproject(world.x,world.y),level:this.viewLevel};}
  /** The building as it will stand, with a border and arrows that say the outline can be dragged. */
  private drawOutline(g:Phaser.GameObjects.Graphics,world:Vec){
    const placement=this.placement();if(!placement)return;
    const at=placement.snap(world),color=placement.valid(world)?0xcdf5bd:0xff9d86,w=placement.size*32,h=placement.size*16,k=this.pixelDensity/this.cameras.main.zoom,role=this.buildRole??this.blueprintPlacement?.role;
    if(role)this.art.entity({id:-1,side:this.viewSide,kind:'building',role,definitionId:this.buildRole?this.buildDefinitionId:undefined,hp:1,maxHp:1,progress:1,illusion:true,animTime:0,facing:0,order:{type:'idle'}} as Entity,this.state,at.x,at.y,this.viewSide);
    g.lineStyle(2.5*k,color,.95).beginPath().moveTo(at.x,at.y-h).lineTo(at.x+w,at.y).lineTo(at.x,at.y+h).lineTo(at.x-w,at.y).closePath().strokePath();
    g.fillStyle(color,.95);
    for(const [sx,sy] of [[1,1],[1,-1],[-1,1],[-1,-1]]){
      const x=at.x+sx*(w/2+9*k),y=at.y+sy*(h/2+5*k);
      g.fillTriangle(x+sx*8*k,y+sy*4*k,x-sx*5*k,y+sy*5*k,x+sx*4*k,y-sy*5*k);
    }
  }
  /** Rings at both ends of a wall, large enough to take hold of. */
  private drawWallEnds(g:Phaser.GameObjects.Graphics,from:Vec,to:Vec){
    const k=this.pixelDensity/this.cameras.main.zoom,ends=[from,to].map(at=>project(Math.floor(at.x)+.5,Math.floor(at.y)+.5));
    for(const end of ends)g.fillStyle(0x14211f,.3).fillCircle(end.x,end.y,11*k).lineStyle(2.5*k,0xf7eed0,.95).strokeCircle(end.x,end.y,11*k);
  }
  /** What the next tap does, for the touch strip. */
  public get touchTask():'place'|'attack'|'target'|null {return this.placement()?'place':this.attackMode?'attack':this.targetMode?'target':null;}
  public runControl(action:ControlAction){this.activateControl(action);}
  public clearSelection(){this.select([]);}
  public controlGroups(){return Object.fromEntries(Object.entries(this.groups).map(([key,ids])=>[key,ids.filter(id=>this.state.entities.some(e=>e.id===id&&e.hp>0&&this.visible(e)))]));}
  public recallGroup(key:string){const ids=this.controlGroups()[key];if(ids?.length)this.select(ids);}
  public selectEntities(ids:number[]){const first=this.state.entities.find(e=>ids.includes(e.id)&&e.side===this.viewSide&&e.hp>0);if(first&&levelOf(first)!==this.viewLevel)this.setViewLevel(levelOf(first));this.select(ids.filter(id=>this.state.entities.some(e=>e.id===id&&e.hp>0&&this.visible(e))));}
  public beginAttackMove(){if(!this.canCommand||!this.selected.length)return;this.setBuildRole(null);this.attackMode=true;this.options.onNotice('Attack move: click a destination.');}
  public setBuildRole(role:BuildingRole|null,definitionId?:string){if(this.buildRole&&!role)this.drag=null;this.buildRole=role&&this.canCommand?role:null;this.buildDefinitionId=this.buildRole?definitionId:undefined;this.attackMode=false;this.targetMode=null;this.wallStart=null;}
  /** Build a wall between two points of the map. With `keep` the next line can follow and the workers build both. */
  public orderWall(from:Vec,to:Vec,keep=false):boolean {
    const ok=this.command({type:'buildWall',ids:this.selected,x:from.x,y:from.y,toX:to.x,toY:to.y,level:this.viewLevel,...(keep?{queued:true}:{})});
    if(ok&&!keep)this.setBuildRole(null);
    this.options.onNotice(ok?keep?'Wall ordered. Draw the next line.':'Wall ordered.':'Cannot build this wall. Select a worker and check resources, length and space.');
    if(ok)this.audio?.play('order');return ok;
  }
  public useAbility():boolean {
    if(!this.canCommand)return false;
    const casters=this.state.entities.filter(e=>this.selected.includes(e.id)&&e.side===this.viewSide&&e.hp>0&&e.kind==='unit'&&!e.illusion&&unitFor(this.state,e).ability&&(e.abilityReadyAt??0)<=this.state.time);
    if(!casters.length)return false;this.setBuildRole(null);
    if(casters.some(e=>abilityNeedsTarget(this.state,e))){this.targetMode={kind:'ability',ids:casters.map(e=>e.id)};this.options.onNotice('Ability: click a visible target or ground. Esc cancels.');return true;}
    const ok=this.command({type:'ability',ids:casters.map(e=>e.id)});if(ok)this.audio?.play('order');return ok;
  }
  public beginEngineerBuild(kind:'bridge'|'barricade'):boolean {
    if(!this.canCommand)return false;const ids=this.selectedEngineers();if(!ids.length)return false;this.setBuildRole(null);this.targetMode={kind,ids};this.options.onNotice(`Temporary ${kind}: click visible ground within 4 tiles. Esc cancels.`);return true;
  }
  public beginFieldRepair():boolean {
    if(!this.canCommand)return false;const ids=this.selectedEngineers();if(!ids.length)return false;this.setBuildRole(null);this.targetMode={kind:'fieldRepair',ids};this.options.onNotice('Field repair: click a damaged allied building or siege engine within 4 tiles. Esc cancels.');return true;
  }
  private selectedEngineers(){return this.state.entities.filter(e=>this.selected.includes(e.id)&&e.side===this.viewSide&&e.hp>0&&e.kind==='unit'&&!e.illusion&&unitFor(this.state,e).tags?.includes('engineer')).map(e=>e.id);}
  private completeTargetAt(x:number,y:number):boolean {
    const mode=this.targetMode;if(!mode)return false;if(!this.canCommand)return true;
    const pos=unproject(x,y),target=this.hit(x,y),level=(this as GameScene & {viewLevel?:number}).viewLevel,layer=level===undefined?{}:{level};let ok=false;
    if(mode.kind==='ability'){this.spectacle?.aim(mode.ids,target??pos);ok=this.command({type:'ability',ids:mode.ids,...(target?{target:target.id}:{x:pos.x,y:pos.y,...layer})});}
    else if(mode.kind==='fieldRepair'){
      const engineers=this.state.entities.filter(e=>mode.ids.includes(e.id)&&e.hp>0).sort((a,b)=>target?Math.hypot(a.x-target.x,a.y-target.y)-Math.hypot(b.x-target.x,b.y-target.y):a.id-b.id);
      if(target&&engineers.length)ok=this.command({type:'fieldRepair',id:engineers[0].id,target:target.id});
    }else ok=this.command({type:'engineerBuild',ids:mode.ids,kind:mode.kind,x:Math.floor(pos.x)+.5,y:Math.floor(pos.y)+.5,...layer});
    if(ok){this.targetMode=null;this.audio?.play('order');this.options.onNotice(mode.kind==='ability'?'Ability used.':mode.kind==='fieldRepair'?'Field repair ordered.':`Temporary ${mode.kind} ordered.`);}
    else this.options.onNotice(mode.kind==='ability'?'No selected ability can use this target. Choose another target or press Esc.':mode.kind==='fieldRepair'?'Choose a damaged allied building or siege engine within 4 tiles.':'Cannot build here. Check range, resources, visibility and terrain.');
    return true;
  }
  private visibleArtifact(p:Vec):boolean {const level=(this as GameScene & {viewLevel?:number}).viewLevel??0;return (p.level??0)===level&&this.state.visible[this.viewSide].has((p.level??0)*this.state.width*this.state.height+Math.floor(p.y)*this.state.width+Math.floor(p.x));}
  private recoverArtifactAt(x:number,y:number):boolean {
    if(!this.canCommand)return false;
    const item=observedArtifacts(this.state,this.viewSide).find(item=>item.position&&this.visibleArtifact(item.position)&&Math.abs(project(item.position.x,item.position.y).x-x)<15&&Math.abs(project(item.position.x,item.position.y).y-12-y)<15);
    if(!item)return false;
    const specialist=this.state.entities.filter(e=>this.selected.includes(e.id)&&e.side===this.viewSide&&e.hp>0&&e.kind==='unit'&&equipmentEligible(this.state,e)&&(e.level??0)===(item.position!.level??0)).sort((a,b)=>Math.hypot(a.x-item.position!.x,a.y-item.position!.y)-Math.hypot(b.x-item.position!.x,b.y-item.position!.y))[0];
    if(!specialist)return false;const ok=this.command({type:'recoverArtifact',id:specialist.id,artifact:item.id});this.options.onNotice(ok?`${ARTIFACTS[item.definitionId].name} recovered.`:'Move a selected specialist within 2 tiles to recover this artifact.');if(ok)this.audio?.play('order');return true;
  }
  private selectBox(from:{wx:number;wy:number},to:Vec,event:MouseEvent|undefined,adding:boolean){
    const box=boxBetween({x:from.wx,y:from.wy},to);
    const units=this.state.entities.filter(e=>e.side===this.viewSide&&e.kind==='unit'&&e.hp>0&&this.visible(e)&&!isCrewless(e)&&boxTouchesUnit(box,this.renderedPoint(e)));
    const ids=(event?.ctrlKey?units:preferMilitary(units)).map(e=>e.id);
    this.clickRepeat.reset();this.select(adding?[...new Set([...this.selected,...ids])]:ids);
  }
  private renderedPoint(e:Entity):Vec {const rc=this.renderCoords.get(e.id);return rc?{x:rc.wx,y:rc.wy}:project(e.x,e.y);}
  /** Own units or buildings of one definition inside the uncovered part of the battlefield. */
  private sameTypeOnScreen(like:Entity):number[] {
    const camera=this.cameras.main,bounds=this.options.viewBounds?.(),id=entityDefinition(this.state,like).id;
    const box=boxBetween(camera.getWorldPoint(0,bounds?.top??0),camera.getWorldPoint(camera.width,bounds?.bottom??camera.height));
    return this.state.entities.filter(e=>e.id===like.id||e.side===this.viewSide&&e.kind===like.kind&&e.hp>0&&this.visible(e)&&!isCrewless(e)
      &&entityDefinition(this.state,e).id===id&&boxTouchesUnit(box,this.renderedPoint(e))).map(e=>e.id);
  }
  private centerOnGroup(ids:readonly number[]){const member=centralMember(this.state.entities.filter(e=>ids.includes(e.id)));if(member)this.centerOn(member.x,member.y);}
  private selectIdleWorker(){
    const idle=this.state.entities.filter(e=>e.side===this.viewSide&&e.kind==='unit'&&e.role==='worker'&&e.hp>0&&!e.illusion&&e.order.type==='idle'&&e.definitionId!=='economy:caravan'&&!economyEntityBusy(this.state,e));
    const id=nextInCycle(idle.map(e=>e.id),this.selected.length===1?this.selected[0]:undefined),worker=idle.find(e=>e.id===id);
    if(!worker){this.options.onNotice('Every worker is busy.');return;}
    this.selectEntities([worker.id]);this.centerOn(worker.x,worker.y);
  }
  private raiseAlert(at:Vec){this.lastAlert={x:at.x,y:at.y,level:levelOf(at)};this.audio?.play('alert');}
  public centerOn(x:number,y:number){this.motion?.stop();const q=project(x,y),camera=this.cameras.main;camera.centerOn(q.x,q.y);const bounds=this.photoMode?undefined:this.options.viewBounds?.();if(bounds)camera.scrollY+=(camera.height/2-(bounds.top+bounds.bottom)/2)/camera.zoom;}
  public restart(state:GameState){this.setPhotoMode(false);this.audio?.reset();this.resultSoundPlayed=false;this.art.reset();this.sprites?.reset();this.state=state;this.viewLevel=levelOf(state.starts[this.viewSide]);this.playerView=new PlayerView(this.viewSide);this.paused=false;this.pacer.owed=0;this.prevPos.clear();this.renderCoords.clear();this.renderAlpha=1;this.renderTime=state.time;this.attackedNoticeAt.clear();this.buildingAlertAt=-Infinity;this.workerAlertAt=-Infinity;this.groups={};this.markers=[];this.combatEffects.clear();this.spectacle?.clear();this.motion.stop();this.lastAlert=null;this.heldKeys.clear();this.controller.reset();this.controllerCursor=null;this.lastGroundState=null;this.lastGroundTerrain=null;this.lastGroundTiles=[];this.lastGroundElev=[];this.lastFogVisRev=-1;this.lastSelectionCheckTick=-1;this.setBuildRole(null);this.select([]);this.drawGround();this.drawFog();this.centerOn(this.state.starts[this.viewSide].x,this.state.starts[this.viewSide].y);}
  public holdPosition(){if(!this.command({type:'hold',ids:this.selected}))return false;this.attackMode=false;this.setBuildRole(null);this.audio?.play('order');this.options.onNotice('Holding position: attack in range without pursuing.');return true;}
  private select(ids:number[],audible=true){const changed=ids.length!==this.selected.length||ids.some((id,index)=>id!==this.selected[index]);if(changed){this.targetMode=null;this.nextPlanAt=0;}this.selected=ids;this.selectedSet.clear();for(let i=0;i<ids.length;i++)this.selectedSet.add(ids[i]);this.options.onSelection(ids);if(audible&&changed&&ids.length)this.audio?.play('selection');}
  private key(e:KeyboardEvent){
    if(this.inputSuppressed(e.target))return;
    this.heldKeys.add(e.code);this.updateModifiers(e);
    const action=this.controls.matchKeyboard(e,this.controlContext);if(!action)return;
    e.preventDefault();
    // A complete tap can arrive between updates, so held-key polling alone loses it.
    const direction=CAMERA_TAP[action];
    if(direction){
      if(!e.repeat){const step=48*this.pixelDensity/this.cameras.main.zoom;this.motion.pan(direction[0]*step,direction[1]*step);}
      return;
    }
    if(e.repeat)return;
    this.activateControl(action);
  }
  private updateModifiers(e:KeyboardEvent){this.keyboardState={codes:this.heldKeys,ctrl:e.ctrlKey,meta:e.metaKey,alt:e.altKey,shift:e.shiftKey};}
  private activateControl(action:ControlAction){
    switch(action){
      case 'cancel':if(this.photoMode)this.setPhotoMode(false);else {this.cancelBlueprintPlacement();this.setBuildRole(null);this.attackMode=false;this.drag=null;}return;
      case 'photoMode':this.setPhotoMode(!this.photoMode);return;
      case 'pause':this.togglePause();return;
      case 'zoomIn':this.zoomBy(1.15);return;
      case 'zoomOut':this.zoomBy(1/1.15);return;
      case 'centerHQ':{const hq=this.state.entities.find(v=>v.side===this.viewSide&&v.role==='hq'&&v.hp>0);if(hq){this.setViewLevel(levelOf(hq));this.centerOn(hq.x,hq.y);}return;}
      case 'selectArmy':{const army=this.state.entities.filter(unit=>unit.side===this.viewSide&&this.visible(unit)&&unit.kind==='unit'&&unit.role!=='worker'&&unit.hp>0&&!isCrewless(unit)).map(unit=>unit.id);
        this.select(army);if(this.keyRepeat.press(action,this.time.now))this.centerOnGroup(army);return;}
      case 'selectIdleWorker':this.selectIdleWorker();return;
      case 'lastAlert':if(this.lastAlert){this.setViewLevel(levelOf(this.lastAlert));this.centerOn(this.lastAlert.x,this.lastAlert.y);}else this.options.onNotice('No alerts yet.');return;
      case 'edgeScroll':this.controls.setEdgeScroll(!this.controls.edgeScroll);this.options.onNotice(`Edge scrolling ${this.controls.edgeScroll?'on':'off'}.`);return;
      case 'attackMove':this.beginAttackMove();return;
      case 'hold':this.holdPosition();return;
      case 'stop':if(this.command({type:'stop',ids:this.selected}))this.audio?.play('order');return;
      case 'ability':this.useAbility();return;
    }
    if(action.startsWith('action')){if(this.canCommand)this.options.onActionSlot?.(Number(action.slice(6)));return;}
    if(action.startsWith('groupAssign')){const n=action.slice(-1);this.groups[n]=[...this.selected];this.options.onNotice(`Group ${n} assigned.`);}
    else if(action.startsWith('groupRecall')){this.recallGroup(action.slice(-1));if(this.keyRepeat.press(action,this.time.now))this.centerOnGroup(this.selected);}
  }
  private zoomBy(factor:number,anchor?:Vec){this.motion.zoom(this.cameras.main,factor,.55*this.pixelDensity,1.8*this.pixelDensity,anchor);}
  private visible(e:Entity){return levelOf(e)===this.viewLevel&&canObserveTacticalEntity(this.state,this.viewSide,e);}
  private hit(x:number,y:number,usePixelAlpha=true){
    const entities=this.state.entities;
    let best:Entity|undefined,bestSort=-Infinity,bestId=-Infinity;
    for(let i=0;i<entities.length;i++){
      const e=entities[i];
      if(e.hp<=0||!this.visible(e))continue;
      const rc=this.renderCoords.get(e.id);
      const qx=rc?rc.wx:OX+(e.x-e.y)*32,qy=rc?rc.wy:OY+(e.x+e.y)*16;
      const maxX=e.kind==='building'?130:70,maxTop=e.kind==='building'?170:110;
      if(Math.abs(x-qx)>maxX||y<qy-maxTop||y>qy+40)continue;
      const sort=e.x+e.y;
      if(sort<bestSort||(sort===bestSort&&e.id<=bestId))continue;
      const rendered=this.art.contains(`entity:${e.id}`,x,y,usePixelAlpha);
      const matched=rendered!==null?rendered:(Math.abs(x-qx)<(e.kind==='building'?35:14)&&y>qy-(e.kind==='building'?65:35)&&y<qy+12);
      if(matched){best=e;bestSort=sort;bestId=e.id;}
    }
    return best;
  }
  private order(p:Phaser.Input.Pointer,attack=false){
    this.orderAt(p.x,p.y,attack,this.queueModifier(p.event));
  }
  private orderAt(x:number,y:number,attack=false,queued=false){
    if(!this.canCommand)return;
    this.attackMode=false;
    if(this.blueprintPlacement){this.cancelBlueprintPlacement();return;}
    if(this.buildRole||this.targetMode){this.setBuildRole(null);return;}
    const world=this.cameras.main.getWorldPoint(x,y);const pos=unproject(world.x,world.y);const hit=this.hit(world.x,world.y);
    let ok=false,target:Entity|ResourceNode|undefined;
    const own=this.state.entities.filter(e=>this.selected.includes(e.id)&&e.side===this.viewSide&&e.hp>0);
    const producers=own.filter(e=>e.kind==='building'&&(e.role==='hq'||e.role==='barracks'));
    if(producers.length&&!attack&&!own.some(e=>e.kind==='unit')){
      const deposit=this.depositAt(world.x,world.y),at=deposit??pos;
      ok=this.command({type:'setRally',ids:producers.map(e=>e.id),x:at.x,y:at.y,level:this.viewLevel});
      const gathers=!!deposit&&producers.some(e=>e.role==='hq');
      this.options.onNotice(ok?gathers?'Rally point set. New workers will gather here.':'Rally point set. New units will move here.':'Choose open ground for the rally point.');
      if(ok&&deposit)this.acknowledge(deposit,0xe4c578);
      this.audio?.play(ok?'order':'denied');
      return;
    }
    if(hit&&(isHostile(this.state,this.viewSide,hit.side)||isCrewless(hit))){ok=this.command({type:'attack',ids:this.selected,target:hit.id,queued});if(ok)target=hit;}
    else {
      // Only workers repair and gather. Anyone else makes an ordinary move. An online match accepts
      // every order until the server answers, so check the roles here instead of waiting for a refusal.
      const workers=own.some(e=>e.kind==='unit'&&e.role==='worker');
      if(workers&&hit&&hit.side===this.viewSide&&hit.kind==='building'&&hit.hp<hit.maxHp&&this.command({type:'repair',ids:this.selected,target:hit.id,queued})){ok=true;target=hit;}
      const resource=!workers||ok||attack?undefined:this.depositAt(world.x,world.y);
      if(resource&&this.command({type:'gather',ids:this.selected,target:resource.id,queued})){ok=true;target=resource;}
      if(!ok)ok=this.command({type:attack?'attackMove':'move',ids:this.selected,x:Phaser.Math.Clamp(pos.x,.5,this.state.width-.5),y:Phaser.Math.Clamp(pos.y,.5,this.state.height-.5),level:this.viewLevel,queued});
    }
    if(ok){
      if(target)this.acknowledge(target,hit===target&&hit.side!==this.viewSide?0xf07a55:0xbfe39a);
      else this.markers.push({...project(pos.x,pos.y),born:this.time.now,attack});
      this.audio?.play('order');
    }else if(own.length)this.audio?.play('denied');
  }
  /** Blink a ring around whatever the player just ordered units to act on. */
  private acknowledge(target:Entity|ResourceNode,color:number){
    const point='kind' in target&&target.kind==='unit'?this.renderedPoint(target):project(target.x,target.y);
    const size='side' in target&&target.kind==='building'?buildingFor(this.state,target).size*64:'side' in target?40:54;
    this.combatEffects.target(point,size,color,this.renderTime);
  }
  private depositAt(x:number,y:number):ResourceNode|undefined {
    return [...this.state.resources].sort((a,b)=>(b.x+b.y)-(a.x+a.y)).find(r=>{
      if(r.amount<=0||levelOf(r)!==this.viewLevel||!this.state.visible[this.viewSide].has(fogKey(this.state,r)))return false;
      const rendered=this.art.contains(`resource:${r.id}`,x,y);if(rendered!==null)return rendered;
      const q=project(r.x,r.y);return Math.abs(q.x-x)<24&&Math.abs(q.y-15-y)<30;
    });
  }
  /** Orders placed on the minimap. Returns false when the click should move the camera instead. */
  public orderOnMap(x:number,y:number,secondary:boolean,queued=false):boolean {
    if(!this.canCommand||!secondary&&!this.attackMode)return false;
    const attack=this.attackMode,own=this.state.entities.filter(e=>this.selected.includes(e.id)&&e.side===this.viewSide&&e.hp>0);
    if(!own.length)return false;
    const units=own.filter(e=>e.kind==='unit'),level=this.viewLevel,at={x:Phaser.Math.Clamp(x,.5,this.state.width-.5),y:Phaser.Math.Clamp(y,.5,this.state.height-.5),level};
    const ok=units.length?this.command({type:attack?'attackMove':'move',ids:units.map(e=>e.id),...at,queued}):this.command({type:'setRally',ids:own.map(e=>e.id),...at});
    this.setBuildRole(null);
    if(ok)this.markers.push({...project(at.x,at.y),born:this.time.now,attack});
    this.audio?.play(ok?'order':'denied');
    return true;
  }
  /** Puts whatever waits for a place at this world point. False when nothing waits. */
  private placeAt(world:Vec):boolean {
    const pos=unproject(world.x,world.y);
    if(this.placeBlueprint(pos)||this.completeTargetAt(world.x,world.y))return true;
    if(!this.buildRole)return false;
    const role=this.buildRole;
    if(this.command({type:'build',ids:this.selected,role,definitionId:this.buildDefinitionId,x:role==='gate'?Math.round(pos.x):Math.floor(pos.x)+.5,y:role==='gate'?Math.round(pos.y):Math.floor(pos.y)+.5,level:this.viewLevel})){this.setBuildRole(null);this.options.onNotice('Construction ordered.');this.audio?.play('order');}
    else this.options.onNotice('Cannot build here. Select a worker and check resources and space.');
    return true;
  }
  private controllerSelect(queued:boolean){
    if(!this.controlContext.playable||!this.controllerCursor)return;
    const {x,y}=this.controllerCursor;
    if(this.drawsWall){this.controllerWall(this.cameras.main.getWorldPoint(x,y),queued);return;}
    if(this.placeAt(this.cameras.main.getWorldPoint(x,y)))return;
    if(this.attackMode){this.orderAt(x,y,true,queued);return;}
    const world=this.cameras.main.getWorldPoint(x,y),hit=this.hit(world.x,world.y);
    if(this.recoverArtifactAt(world.x,world.y))return;
    const ids=hit?.side===this.viewSide?[hit.id]:[];
    this.select(queued?[...new Set([...this.selected,...ids])]:ids);
  }
  /** The first press marks where the wall begins and the second where it ends. A queued line leads on to the next. */
  private controllerWall(world:Vec,queued:boolean){
    const at=unproject(world.x,world.y),from=this.wallStart;
    if(!from){this.wallStart=at;this.options.onNotice('The wall starts here. Move to its other end and press A again. B cancels.');return;}
    if(this.orderWall(from,at,queued))this.wallStart=queued?at:null;
  }
  private cycleSelection(direction:-1|1){
    if(!this.controlContext.playable)return;
    const entities=this.state.entities.filter(e=>e.side===this.viewSide&&e.hp>0).sort((a,b)=>a.id-b.id);
    if(!entities.length)return;
    const index=entities.findIndex(e=>e.id===this.selected[0]);
    const next=entities[index<0?(direction>0?0:entities.length-1):(index+direction+entities.length)%entities.length];
    this.selectEntities([next.id]);this.centerOn(next.x,next.y);
    const camera=this.cameras.main,bounds=this.options.viewBounds?.();this.controllerCursor={x:camera.width/2,y:bounds?(bounds.top+bounds.bottom)/2:camera.height/2};
  }
  private updateController(delta:number,suppressed:boolean|null){
    let pads:readonly (Gamepad|null)[]=[];try{pads=navigator.getGamepads?.()??[];}catch{/* The browser may disable controller access. */}
    let hasPad=false;
    for(let i=0;i<pads.length;i++)if(pads[i]){hasPad=true;break;}
    if(!hasPad&&!this.gamepadConnected)return;
    const isSuppressed=suppressed??this.inputSuppressed();
    const frame=this.controller.update(pads,delta,isSuppressed);this.gamepadConnected=frame.connected;
    if(!frame.connected){this.controllerActive=false;this.controllerCursor=null;return;}
    if(isSuppressed)return;
    const camera=this.cameras.main,bounds=this.photoMode?undefined:this.options.viewBounds?.();
    if(!this.controllerCursor)this.controllerCursor={x:camera.width/2,y:bounds?(bounds.top+bounds.bottom)/2:camera.height/2};
    if(frame.cameraX||frame.cameraY||frame.zoom||frame.cursorX||frame.cursorY||frame.pressed.length)this.controllerActive=true;
    camera.scrollX+=frame.cameraX*this.pixelDensity/camera.zoom;camera.scrollY+=frame.cameraY*this.pixelDensity/camera.zoom;
    if(frame.zoom)this.zoomBy(Math.exp(frame.zoom));
    this.controllerCursor.x=Phaser.Math.Clamp(this.controllerCursor.x+frame.cursorX*this.pixelDensity,0,camera.width);
    this.controllerCursor.y=Phaser.Math.Clamp(this.controllerCursor.y+frame.cursorY*this.pixelDensity,bounds?.top??0,bounds?.bottom??camera.height);
    for(const action of frame.pressed){
      switch(action){
        case 'selectPrevious':this.cycleSelection(-1);break;
        case 'selectNext':this.cycleSelection(1);break;
        case 'select':this.controllerSelect(frame.queued);break;
        case 'contextOrder':this.orderAt(this.controllerCursor.x,this.controllerCursor.y,this.attackMode,frame.queued);break;
        case 'attackMode':this.beginAttackMove();break;
        case 'cancel':this.activateControl('cancel');break;
        case 'ability':this.activateControl('ability');break;
        case 'hold':this.activateControl('hold');break;
        case 'stop':this.activateControl('stop');break;
        case 'centerHq':this.activateControl('centerHQ');break;
        case 'pause':this.activateControl('pause');break;
        case 'photo':this.activateControl('photoMode');break;
        default:if(action.startsWith('action'))this.activateControl(action as ControlAction);break;
      }
    }
  }
  /** World distance a held pan covers in one frame at the current zoom. */
  private panStep(delta:number){return Math.min(delta,40)*.75*this.pixelDensity/this.cameras.main.zoom;}
  private snapshotPrevPositions(){
    const entities=this.state.entities,map=this.prevPos;
    if(map.size>entities.length*2+64)map.clear();
    for(let i=0;i<entities.length;i++){
      const e=entities[i];
      const level=levelOf(e);
      const existing=map.get(e.id);
      if(existing){existing.x=e.x;existing.y=e.y;existing.level=level;existing.animTime=e.animTime;}
      else map.set(e.id,{x:e.x,y:e.y,level,animTime:e.animTime});
    }
  }
  update(_time:number,delta:number){
    if(!this.actors)return;
    this.frameSeconds=Math.min(delta,100)/1000;
    if(!this.paused){this.ambience?.advance(this.frameSeconds);this.festival?.advance(this.frameSeconds);}
    const simulating=this.simulationEnabled&&!this.paused&&(this.state.winner===null&&!this.state.draw);
    if(simulating){
      for(let steps=this.pacer.frame(delta/1000);steps>0&&this.state.winner===null&&!this.state.draw;steps--){
        this.snapshotPrevPositions();
        stepGame(this.state,.05);
        this.pacer.stepped();
        this.processEvents();
        this.options.onStep?.(this.state);
      }
      const running=this.state.winner===null&&!this.state.draw;
      this.renderAlpha=running&&this.prevPos.size>0?this.pacer.progress:1;
      this.renderTime=this.state.time+(running?this.pacer.owed:0);
    }else if(this.playback&&this.prevPos.size>0){
      this.renderAlpha=this.playback();
      this.renderTime=this.state.time+this.renderAlpha*.05;
    }else{
      if(this.prevPos.size>0)this.prevPos.clear();
      this.renderAlpha=1;
      this.renderTime=this.state.time;
    }
    if(this.selected.length&&(this.state.tick!==this.lastSelectionCheckTick||this.state.entities.length!==this.lastSelectionCheckCount)){
      this.lastSelectionCheckTick=this.state.tick;
      this.lastSelectionCheckCount=this.state.entities.length;
      const living:number[]=[];
      const entities=this.state.entities;
      for(let i=0;i<this.selected.length;i++){
        const id=this.selected[i];
        for(let j=0;j<entities.length;j++){const e=entities[j];if(e.id===id&&e.hp>0&&this.visible(e)){living.push(id);break;}}
      }
      if(living.length!==this.selected.length)this.select(living,false);
    }
    let suppressed:boolean|null=null;
    if(this.heldKeys.size>0){
      suppressed=this.inputSuppressed();
      if(suppressed){this.heldKeys.clear();}
      else{
        const s=this.panStep(delta),ctx=this.controlContext;
        for(let i=0;i<CAMERA_TAP_ENTRIES.length;i++){
          const [action,direction]=CAMERA_TAP_ENTRIES[i];
          if(this.controls.isHeld(action,this.keyboardState,ctx))this.motion.pan(direction[0]*s,direction[1]*s);
        }
      }
    }
    if(this.controls.edgeScroll&&this.edgePointer&&!touchInput.active&&!this.pan&&!this.photoMode){
      const edge=edgeDirection(this.edgePointer,innerWidth,innerHeight);
      if((edge.x||edge.y)&&!(suppressed??this.inputSuppressed())){const s=this.panStep(delta);this.motion.pan(edge.x*s,edge.y*s);}
    }
    this.touch?.update();this.motion.update(this.cameras.main,delta);
    this.updateController(delta,suppressed);
    const levelTerrain=this.viewLevel===0?this.state.terrain:this.state.world?.levels[this.viewLevel]?.terrain??this.state.terrain;
    const tRev=terrainRevision(this.state),wRev=this.state.world?.revision??0;
    let fullReset=this.state!==this.lastGroundState||this.viewLevel!==this.lastGroundLevel||levelTerrain!==this.lastGroundTerrain||levelTerrain.length!==this.lastGroundTiles.length;
    if(!fullReset&&wRev!==this.lastGroundWorldRev){
      const elev=this.state.world?.levels[this.viewLevel]?.elevation;
      if(elev){
        if(elev.length!==this.lastGroundElev.length){fullReset=true;}
        else{for(let i=0;i<elev.length;i++)if(elev[i]!==this.lastGroundElev[i]){fullReset=true;break;}}
      }
    }
    if(fullReset){
      this.drawGround();
    }else{
      const dirty=this.dirtyTilesBuf;dirty.length=0;
      const prev=this.lastGroundTiles;
      for(let i=0;i<levelTerrain.length;i++)if(levelTerrain[i]!==prev[i])dirty.push(i);
      if(dirty.length>0){
        if(this.terrainPainter?.active||dirty.length<=256&&typeof this.art.canPatchGround==='function'&&this.art.canPatchGround(this.state,this.viewLevel)){
          this.drawGround(dirty);
        }else{
          this.drawGround();
        }
      }else{
        this.lastGroundRev=tRev;
        this.lastGroundWorldRev=wRev;
      }
    }
    const camera=this.cameras.main;
    if(camera.worldView)this.terrainPainter?.focus(camera.worldView,camera.zoom);
    beginActiveIndex(this.state);
    try{
      this.drawSceneObjects();
    }finally{endActiveIndex(this.state);}
    const vRev=visibilityRevision(this.state),vSize=this.state.visible[this.viewSide].size,eSize=this.state.explored[this.viewSide].size;
    if(vRev!==this.lastFogVisRev||vSize!==this.lastFogVisSize||eSize!==this.lastFogExpSize||this.viewLevel!==this.lastFogLevel||this.viewSide!==this.lastFogSide){
      this.fogClock=0;this.drawFog();
    }
    this.sprites?.easeFog(delta);
    this.audio?.follow(()=>this.soundView());
  }
  private processEvents(events:readonly GameEvent[]=this.state.events){
    const state=this.state;
    if(!events.length){
      if((state.winner!==null||state.draw)&&!this.resultSoundPlayed){this.resultSoundPlayed=true;this.audio?.play(state.winningTeam===state.teams[this.viewSide]?'victory':'defeat');}
      return;
    }
    const entityById=new Map<number,Entity>();
    for(let i=0;i<state.entities.length;i++)entityById.set(state.entities[i].id,state.entities[i]);
    let buildingAlert:Entity|undefined,workerAlert:Entity|undefined;
    for(const event of events){
      if(event.type==='attack'&&levelOf(event)===this.viewLevel&&isVisible(state,this.viewSide,event.x,event.y,levelOf(event))){
        const source=event.source!==undefined?entityById.get(event.source):undefined,target=event.target!==undefined?entityById.get(event.target):undefined;
        if(source&&target&&this.visible(source)&&this.visible(target)){
          this.showAttack(source,target);
        }
      }
      if(levelOf(event)===this.viewLevel&&state.visible[this.viewSide].has(fogKey(state,event)))this.showEvent(event,entityById);
      // Notices and alarms are for the player who can still act on them.
      if(this.playback)continue;
      if(event.type==='attack'){
        const target=event.target!==undefined?entityById.get(event.target):undefined;
        // An own target is known even if its attacker is outside vision. Never reveal the attacker.
        if(!target||target.side!==this.viewSide)continue;
        if(target.kind==='building'&&state.time-(this.attackedNoticeAt.get(target.id)??-Infinity)>=12)buildingAlert??=target;
        else if(target.kind==='unit'&&target.role==='worker')workerAlert??=target;
      }else if(event.side===this.viewSide){
        if(event.type==='message'&&event.text)this.options.onNotice(event.text);
        if(event.type==='build'&&event.text==='Construction complete'){
          this.audio?.play('build');
          const entity=state.entities.find(e=>e.side===this.viewSide&&levelOf(e)===levelOf(event)&&e.kind==='building'&&Math.hypot(e.x-event.x,e.y-event.y)<.1);
          if(entity&&levelOf(entity)===this.viewLevel)this.combatEffects.complete(project(entity.x,entity.y),buildingFor(state,entity).size,0xf4d77f,state.time);
          this.options.onNotice(entity?`${entityDefinition(state,entity).name} complete.`:'Construction complete.');
        }
        if(event.type==='train'){
          this.audio?.play('train');
          const entity=state.entities.find(e=>e.side===this.viewSide&&levelOf(e)===levelOf(event)&&e.kind==='unit'&&Math.hypot(e.x-event.x,e.y-event.y)<.1);
          this.options.onNotice(entity?`${entityDefinition(state,entity).name} ready.`:'Unit recruited.');
        }
        if(event.type==='research'&&event.text?.endsWith('complete')){this.audio?.play('research');this.options.onNotice(`${event.text}.`);}
      }
    }
    if((state.winner!==null||state.draw)&&!this.resultSoundPlayed){this.resultSoundPlayed=true;this.audio?.play(state.winningTeam===state.teams[this.viewSide]?'victory':'defeat');}
    if(buildingAlert){
      this.attackedNoticeAt.set(buildingAlert.id,state.time);this.buildingAlertAt=state.time;this.raiseAlert(buildingAlert);
      this.options.onNotice(`${entityDefinition(state,buildingAlert).name} under attack!`);
    }else if(workerAlert&&state.time-this.buildingAlertAt>=12&&state.time-this.workerAlertAt>=12){
      this.workerAlertAt=state.time;this.raiseAlert(workerAlert);this.options.onNotice('Workers under attack!');
    }
  }
  private diamond(g:Phaser.GameObjects.Graphics,x:number,y:number,w:number,h:number,color:number,alpha=1){g.fillStyle(color,alpha);g.beginPath();g.moveTo(x,y-h/2);g.lineTo(x+w/2,y);g.lineTo(x,y+h/2);g.lineTo(x-w/2,y);g.closePath();g.fillPath();}
  private drawGroundTile(g:Phaser.GameObjects.Graphics,x:number,y:number,sw:number,seed:number){
    const p=project(x+.5,y+.5);const n=((x*73856093)^(y*19349663)^seed)>>>0;
    const terrain=terrainAt(this.state,x+.5,y+.5,this.viewLevel);
    this.diamond(g,p.x,p.y,65,33,TERRAIN_COLORS[terrain]);
    const elevation=elevationAt(this.state,{x:x+.5,y:y+.5,level:this.viewLevel});
    if(elevation){g.lineStyle(1+elevation,0xe5d6a3,.5).lineBetween(p.x-18,p.y+8,p.x,p.y+16);g.lineBetween(p.x,p.y+16,p.x+18,p.y+8);}
    if(terrain==='grass'&&n%4===0){g.lineStyle(1,0x91a262,.35);g.lineBetween(p.x-8,p.y+3,p.x-6,p.y-1);}
  }
  private drawGround(dirtyTiles?:readonly number[]){
    const levelTerrain=this.viewLevel===0?this.state.terrain:this.state.world?.levels[this.viewLevel]?.terrain??this.state.terrain;
    const sw=this.state.width,sh=this.state.height,seed=this.state.seed||7;
    this.lastGroundState=this.state;
    this.lastGroundLevel=this.viewLevel;
    this.lastGroundRev=terrainRevision(this.state);
    this.lastGroundWorldRev=this.state.world?.revision??0;
    this.lastGroundTerrain=levelTerrain;

    const g=this.ground;g.clear();
    // An online frame replaces the terrain array each time, so let the painter look for actual changes first.
    const painter=this.terrainPainter,hidden=this.remoteFrame?.hiddenStarts;
    if(painter?.patch(this.state,this.viewLevel,hidden)||painter?.paint(this.state,this.viewLevel,hidden)){
      this.rememberGround(levelTerrain);
      return;
    }
    if(dirtyTiles&&dirtyTiles.length>0&&typeof this.art.canPatchGround==='function'&&this.art.canPatchGround(this.state,this.viewLevel)){
      const patchSet=new Set<number>();
      for(let i=0;i<dirtyTiles.length;i++){
        const idx=dirtyTiles[i];
        const prevTile=this.lastGroundTiles[idx],nextTile=levelTerrain[idx];
        this.lastGroundTiles[idx]=nextTile;
        const tx=idx%sw,ty=(idx-tx)/sw;
        if(idx%7===0&&prevTile!==nextTile){
          if(prevTile==='shallows'){
            const rIdx=this.shallowReeds.findIndex(r=>r.tile===idx);
            if(rIdx>=0)this.shallowReeds.splice(rIdx,1);
          }
          if(nextTile==='shallows'){
            const p=project(tx+.5,ty+.5);
            this.shallowReeds.push({tile:idx,wx:p.x,wy:p.y});
          }
        }
        // Repaint the 3x3 isometric neighborhood in painter's order to preserve 64x64 tile overlaps.
        const y0=Math.max(0,ty-1),y1=Math.min(sh-1,ty+1);
        const x0=Math.max(0,tx-1),x1=Math.min(sw-1,tx+1);
        for(let ny=y0;ny<=y1;ny++)for(let nx=x0;nx<=x1;nx++)patchSet.add(ny*sw+nx);
      }
      const patchList=[...patchSet].sort((a,b)=>a-b);
      for(let i=0;i<patchList.length;i++){
        const idx=patchList[i],tx=idx%sw,ty=(idx-tx)/sw;
        this.drawGroundTile(g,tx,ty,sw,seed);
      }
      if(this.art.ground(this.state,project,g,this.viewLevel,patchList)){g.clear();return;}
      g.clear();
    }

    this.rememberGround(levelTerrain);
    for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
      this.drawGroundTile(g,x,y,sw,seed);
    }
    if(this.art.ground(this.state,project,g,this.viewLevel))g.clear();
  }
  /** Records the painted terrain for later comparison and places reeds in the shallows. */
  private rememberGround(terrain:GameState['terrain']){
    this.lastGroundTiles=terrain.slice();
    this.lastGroundElev=this.state.world?.levels[this.viewLevel]?.elevation?.slice()??[];
    this.shallowReeds.length=this.waterTiles.length=0;
    for(let tile=0;tile<terrain.length;tile++)if(terrain[tile]==='water'||terrain[tile]==='shallows'){
      const p=project(tile%this.state.width+.5,Math.floor(tile/this.state.width)+.5);
      this.waterTiles.push({tile,x:p.x,y:p.y});
    }
    for(let tile=0;tile<terrain.length;tile+=7)if(terrain[tile]==='shallows'){
      const p=project(tile%this.state.width+.5,Math.floor(tile/this.state.width)+.5);
      this.shallowReeds.push({tile,wx:p.x,wy:p.y});
    }
  }
  private showAttack(source:Entity,target:Entity){
    const from=this.renderedPoint(source),to=this.renderedPoint(target);
    from.y-=source.kind==='building'?62:26;to.y-=target.kind==='building'?30:20;
    this.spectacle?.attack(source,target,from,to,this.state.time);
  }
  /** Sounds and effects for an event the player can see. */
  private showEvent(event:GameEvent,entities:ReadonlyMap<number,Entity>){
    const at=project(event.x,event.y);
    const source=event.source===undefined?undefined:entities.get(event.source);
    this.audio?.event(event,source,event.target===undefined?undefined:entities.get(event.target),at);
    // An ability must not give away a unit the player cannot see.
    this.spectacle?.event(event,source&&(event.type==='death'||this.visible(source))?source:undefined,source&&event.type==='death'?this.renderedPoint(source):at,this.state);
  }
  private soundView():SoundView{
    const camera=this.cameras.main;
    return {state:this.state,side:this.viewSide,level:this.viewLevel,paused:this.paused,watching:this.readOnly,zoom:camera.zoom/this.pixelDensity,screen:camera.worldView?.width>0?camera.worldView:null,entities:this.visibleEntities,project,
      terrainAt:(x,y)=>{const p=unproject(x,y);return p.x<0||p.y<0||p.x>=this.state.width||p.y>=this.state.height?undefined:terrainAt(this.state,p.x,p.y,this.viewLevel);}};
  }
  private cameraBounds(){
    const view=this.cameras?.main?.worldView;
    if(!view||!(view.width>0)||!(view.height>0))return null;
    return {left:view.left-140,right:view.right+140,top:view.top-140,bottom:view.bottom+140};
  }
  private drawSceneObjects(){
    // Collect actors and world-space overlays together. End the frame only
    // after all visible sprites have been claimed, including after a view change.
    this.art.begin(this.frameSeconds);
    this.drawActors();
    this.drawSpectacle();
    this.drawCosmetics();
    this.drawOverlay();
    this.art.end();
  }
  /** What the battle throws up, and the light of the hour. */
  private drawSpectacle(){
    // The clock stops with the match, but the last stronghold still has to fall.
    if(this.state.winner===null&&!this.state.draw)this.afterMatch=0;else if(!this.photoMode)this.afterMatch+=this.frameSeconds;
    // Online frames arrive in steps. Effects move on between them, but never back.
    const lead=this.remote?Math.min(.12,(performance.now()-this.remoteFrameAt)/1000):0,ahead=lead+this.afterMatch,past=this.effectTime-this.renderTime-ahead,now=this.effectTime=this.remote&&past>0&&past<.25?this.effectTime:this.renderTime+ahead;
    const state=this.state,shown=this.visibleEntities,at=this.renderCoords,view=this.cameraBounds();
    this.spectacle?.draw({state,level:this.viewLevel,side:this.viewSide,now,shown,at,view,project,unproject,sees:place=>isVisible(state,this.viewSide,place.x,place.y,place.level??0)});
    this.livingWater?.draw(!REDUCED_MOTION&&this.spectacle?.level===2,!!this.terrainPainter?.active,this.waterTiles,view,state,this.ambience?.time??0);
    // Caverns have no sky.
    const phase=state.world&&this.viewLevel===0&&effectPreferences.value.night?this.remoteFrame?.worldPhase??environmentPhase(state):undefined;
    this.dayLight?.draw({state,shown,at,view,project,progress:phase?.dayProgress,resources:each=>this.remoteFrame?this.remoteFrame.resourceMemory.forEach(each):this.playerView.forEachResource(state,each)},this.ambience?.time??0);
  }
  private shadowWidth(e:Entity) {
    const def=entityDefinition(this.state,e);
    if('size' in def)return def.size*TILE_W+44;
    const id=def.artId??def.id;
    if(id==='economy:caravan'||id==='core:undead-corpse-wagon')return 144;
    if(def.role==='siege'||def.role==='cavalry'||id==='automata-special')return 113;
    if(id==='dwarf-special')return 94;
    return e.hp<=0?78:52;
  }
  /** Ownership and status marks on the ground, where sprites cover them instead of being crossed out. */
  private drawGroundMarks(g:Phaser.GameObjects.Graphics,e:Entity,wx:number,wy:number,style:OwnershipStyle,teamColor:number,selected:boolean){
    const appearance=this.appearance.current,building=e.kind==='building',own=style.relation==='own',hovered=e.id===this.hoveredId;
    const width=building?buildingFor(this.state,e).size*TILE_W+18:Math.max(40,this.shadowWidth(e)*.76);
    const badgeY=wy+(building?width/4-4:width/4+2);
    const raised=!!e.raised,surging=(e.surgeUntil??0)>this.state.time;
    if(this.sprites?.enabled){
      this.sprites.addMark(wx,wy+(building?0:1),{building,width,relation:style.relation,teamColor,outlineColor:style.outline,outlined:appearance.outlines,selected,hovered});
      if(raised)this.sprites.addGroundRing(wx,wy+1,width-10,0x82dec8,.8);
      if(surging)this.sprites.addGroundRing(wx,wy+1,width+8,0x83d5cf,.8);
      if(own&&appearance.patterns)this.sprites.addBadge(wx,badgeY,building,e.side,teamColor,appearance.outlines?style.outline:0x111a20,true);
      return;
    }
    g.fillStyle(teamColor,selected||hovered?.5:.3).fillEllipse(wx,wy+1,width,width/2);
    if(selected||hovered||appearance.outlines){
      g.lineStyle(selected?5:3,0x111a20,.7).strokeEllipse(wx,wy+1,width,width/2);
      g.lineStyle(selected?3:1.5,style.outline,selected||hovered||!own?1:.4).strokeEllipse(wx,wy+1,width,width/2);
    }
    if(raised)g.lineStyle(1,0x82dec8,.8).strokeEllipse(wx,wy+1,width-10,width/2-5);
    if(surging)g.lineStyle(2,0x83d5cf,.8).strokeEllipse(wx,wy+1,width+8,width/2+4);
    if(own&&appearance.patterns)this.drawBadge(g,wx,badgeY,building,e.side,teamColor,appearance.outlines?style.outline:0x111a20);
  }
  private drawBadge(g:Phaser.GameObjects.Graphics,x:number,y:number,building:boolean,shape:number,fill:number,stroke:number){
    g.fillStyle(fill,1).lineStyle(1.5,stroke,1).beginPath();
    markerPolygon(shape,x,y,building?6:4).forEach((point,i)=>i?g.lineTo(point.x,point.y):g.moveTo(point.x,point.y));
    g.closePath().fillPath().strokePath();
  }
  /** Looks up the entity under the pointer a few times per second: pixel tests are too slow for every frame. */
  private updateHover(){
    if(this.time.now<this.nextHoverAt)return;
    this.nextHoverAt=this.time.now+HOVER_INTERVAL;
    this.tacticsPanelOpen=!!document.querySelector('.tactics-panel:not([hidden])');
    const pointer=this.input.activePointer,busy=this.photoMode||touchInput.active&&!this.controllerActive||!!this.drag||!!this.pan||!!this.buildRole;
    // A lifted finger leaves its last position behind, but no longer points at anything.
    const pointing=!!pointer&&this.input.isOver&&(!pointer.wasTouch||pointer.isDown);
    const point=busy?null:this.controllerActive?this.controllerCursor:pointing?pointer:null;
    if(!point){this.hoveredId=0;return;}
    const world=this.cameras.main.getWorldPoint(point.x,point.y);
    const hovered=this.hit(world.x,world.y)?.id??0;
    // Show the new unit's bar at once instead of at the next plan.
    if(hovered!==this.hoveredId)this.nextPlanAt=0;
    this.hoveredId=hovered;
  }
  private drawActors(){
    this.updateHover();
    const g=this.actors;g.clear();
    const useSprites=!!this.sprites?.enabled;
    if(useSprites)this.sprites!.beginActors();
    const bounds=this.cameraBounds();
    const inView=(wx:number,wy:number)=>!bounds||(wx>=bounds.left&&wx<=bounds.right&&wy>=bounds.top&&wy<=bounds.bottom);
    const worldSeen=this.worldSeen;worldSeen.clear();
    const shape=(id:string,depth:number)=>{
      worldSeen.add(id);
      let graphic=this.worldShapes.get(id);
      if(!graphic){
        graphic=this.worldShapePool.pop()??this.add.graphics();
        graphic.setVisible(true);
        this.worldShapes.set(id,graphic);
      }else if(!graphic.visible){graphic.setVisible(true);}
      graphic.clear();
      if(graphic.depth!==depth)graphic.setDepth(depth);
      return graphic;
    };
    const appearance=this.appearance.current,teams=(this.state as GameState&{teams?:number[]}).teams;
    const explored=this.state.explored[this.viewSide];
    const sw=this.state.width,levelOff=this.viewLevel*sw*this.state.height;
    const biome=biomeAt(this.state,this.viewLevel),wind=this.ambience?.wind(this.viewLevel===0,!!this.state.world&&(this.remoteFrame?.worldPhase??environmentPhase(this.state)).weather==='wind')??0;
    const drawResource=(r:{id:number;x:number;y:number;kind:string;amount:number;level?:number})=>{
      if((r.level??0)!==this.viewLevel)return;
      if(!explored.has(fogKey(this.state,r)))return;
      const wx=OX+(r.x-r.y)*32,wy=OY+(r.x+r.y)*16;
      const vis=inView(wx,wy);
      if(r.amount<=0){
        const rest=depositArt(r.kind,r.x,r.y,biome,true);
        if(rest&&!(vis&&builtOver(r,this.visibleEntities,e=>buildingFor(this.state,e).size))){const shown=this.festival?.dress(rest)??rest;this.art.environment(`resource:${r.id}`,shown,wx,wy,vis,resourceLook(r.id,r.kind,shown!==rest));}
        return;
      }
      const environment=depositArt(r.kind,r.x,r.y,biome)!;
      const shown=this.festival?.dress(environment)??environment,look=resourceLook(r.id,r.kind,shown!==environment);
      if(this.art.environment(`resource:${r.id}`,shown,wx,wy,vis,look)){
        if(vis&&r.kind==='wood')this.art.lean(`resource:${r.id}`,wind&&treeLean(r.id,wx,wy,this.ambience!.time,wind));
        if(vis&&useSprites)this.sprites!.addShadow(wx,wy,depositShadow(r.kind,environment)*look.scale!);
        return;
      }
      if(!vis)return;
      g.fillStyle(0x142a22,.3).fillEllipse(wx+4,wy+4,41,17);
      if(r.kind==='wood'){g.fillStyle(0x634d34).fillRect(wx-3,wy-25,6,28);g.fillStyle(0x274b3b).fillTriangle(wx-22,wy-17,wx,wy-67,wx+22,wy-17);g.fillStyle(0x3d6950).fillTriangle(wx-18,wy-28,wx-2,wy-68,wx+12,wy-28);g.fillStyle(0x71915b).fillTriangle(wx-13,wy-44,wx-2,wy-68,wx+7,wy-44);}
      else{g.fillStyle(0x53616a).fillTriangle(wx-19,wy+1,wx-9,wy-22,wx+13,wy-2);g.fillStyle(0x92adad).fillTriangle(wx-9,wy-22,wx+3,wy-25,wx+13,wy-2);g.fillStyle(0xb8cfba).fillTriangle(wx+2,wy-4,wx+8,wy-18,wx+21,wy+1);}
    };
    if(this.remoteFrame){
      const mem=this.remoteFrame.resourceMemory;
      for(let i=0;i<mem.length;i++)drawResource(mem[i]);
    }else{
      this.playerView.forEachResource(this.state,r=>drawResource(r));
    }

    const visEntities=this.visibleEntities;visEntities.length=0;
    this.hasSelectedSiege=false;
    const entities=this.state.entities;
    for(let i=0;i<entities.length;i++){
      const e=entities[i];
      if(!this.visible(e))continue;
      visEntities.push(e);
      if(e.hp>0&&e.side===this.viewSide&&e.role==='siege'&&!isCrewless(e)&&this.selectedSet.has(e.id))this.hasSelectedSiege=true;
    }
    if(!this.art.loaded)visEntities.sort((a,b)=>(a.x+a.y)-(b.x+b.y));

    if(this.renderCoords.size>visEntities.length*2+64)this.renderCoords.clear();
    const rAlpha=this.renderAlpha,rTime=this.renderTime;
    for(let i=0;i<visEntities.length;i++){
      const e=visEntities[i];
      let rx=e.x,ry=e.y,rAnim=e.animTime;
      if(rAlpha<1&&e.kind==='unit'&&e.hp>0){
        const prev=this.prevPos.get(e.id);
        if(prev&&prev.level===levelOf(e)){
          const dx=e.x-prev.x,dy=e.y-prev.y;
          if(dx*dx+dy*dy<=4){rx=prev.x+dx*rAlpha;ry=prev.y+dy*rAlpha;}
          if(e.animTime>=prev.animTime&&e.animTime-prev.animTime<=0.1){
            rAnim=prev.animTime+(e.animTime-prev.animTime)*rAlpha;
          }
        }
      }
      const wx=OX+(rx-ry)*32,wy=OY+(rx+ry)*16;
      const rc=this.renderCoords.get(e.id);
      if(rc){rc.x=rx;rc.y=ry;rc.wx=wx;rc.wy=wy;}
      else this.renderCoords.set(e.id,{x:rx,y:ry,wx,wy});
      const vis=inView(wx,wy);
      const building=e.kind==='building';
      const style=ownershipStyle(e.side,this.viewSide,appearance,teams);
      const color=isCrewless(e)?0xaab4bd:style.color;
      const selected=!this.photoMode&&this.selectedSet.has(e.id);
      const dead=e.hp<=0;
      const alpha=dead?.35:e.illusion&&e.side===this.playerView.side?.5:1;
      if(vis){
        if(useSprites){
          this.sprites!.addShadow(wx,wy,this.shadowWidth(e));
        }else{
          g.fillStyle(0x14201c,.38).fillEllipse(wx+4,wy+4,building?70:27,building?30:12);
        }
        if(!dead&&!this.photoMode)this.drawGroundMarks(g,e,wx,wy,style,color,selected);
      }
      if(this.art.entity(e,this.state,wx,wy,this.playerView.side,vis,rAnim))continue;
      if(e.definitionId?.startsWith('economy:')){
        if(!vis)continue;
        const eg=shape(`entity:${e.id}`,wy);
        if(building){
          this.diamond(eg,wx,wy,76,38,0x4e5042,alpha);eg.fillStyle(0x7c7157,alpha).fillRect(wx-25,wy-38,50,36);
          if(e.definitionId==='economy:warehouse'){eg.fillStyle(0x443923,alpha).fillTriangle(wx-32,wy-35,wx,wy-59,wx+32,wy-35);eg.fillStyle(0xbf9660,alpha).fillRect(wx-20,wy-19,17,16).fillRect(wx+1,wy-23,18,20);eg.lineStyle(2,0x533f2b,alpha).strokeRect(wx-20,wy-19,17,16).strokeRect(wx+1,wy-23,18,20);}
          else if(e.definitionId==='economy:extractor'){eg.fillStyle(0x92d7df,alpha).fillTriangle(wx-12,wy-29,wx,wy-68,wx+12,wy-29);eg.lineStyle(3,0xd8e8cd,alpha).lineBetween(wx-23,wy-5,wx-15,wy-42).lineBetween(wx+23,wy-5,wx+15,wy-42);}
          else{eg.fillStyle(0x171d1c,alpha).fillEllipse(wx,wy-14,37,18);eg.lineStyle(4,0xb19c65,alpha).lineBetween(wx-23,wy-4,wx-15,wy-49).lineBetween(wx+23,wy-4,wx+15,wy-49).lineBetween(wx-15,wy-49,wx+15,wy-49);}
          eg.fillStyle(color,alpha).fillRect(wx+22,wy-48,12,10);
        }else{
          eg.fillStyle(0x40352d,alpha).fillCircle(wx-13,wy-2,6).fillCircle(wx+13,wy-2,6);eg.fillStyle(0xb29258,alpha).fillRect(wx-20,wy-24,40,21);eg.lineStyle(2,0x54422a,alpha).strokeRect(wx-20,wy-24,40,21);eg.fillStyle(color,alpha).fillRect(wx-5,wy-29,11,5);eg.fillStyle(0xe0bd7e,alpha).fillRect(wx-15,wy-35,13,11).fillRect(wx+3,wy-34,13,10);
        }
        continue;
      }
      if(!vis)continue;
      const faction=this.state.players[e.side].faction,orc=faction==='orcs';
      if(building){
        const size=e.role==='hq'?1.25:e.role==='tower'?.75:1;const w=48*size,h=(e.role==='tower'?78:43)*size;const y=wy;
        this.diamond(g,wx,y,82*size,40*size,orc?0x4c5148:0x427357,alpha);
        g.fillStyle(orc?0x64533f:0x837955,alpha).fillRect(wx-w/2,y-h,w,h-4);
        if(orc){g.fillStyle(0x353e43,alpha).fillTriangle(wx-w/2-10,y-h+4,wx,y-h-23,wx+w/2+10,y-h+4);g.lineStyle(3,0xb2a57a,alpha).lineBetween(wx-w/2,y-h+7,wx-w/2,y-5);g.lineBetween(wx+w/2,y-h+7,wx+w/2,y-5);}
        else{g.fillStyle(0x42765b,alpha).fillEllipse(wx,y-h,80*size,37);g.fillStyle(0x81aa70,alpha).fillEllipse(wx-9,y-h-7,50*size,22);g.fillStyle(0xa2dcb1,alpha*.8).fillCircle(wx,y-h-17,5);}
        g.fillStyle(0x263638,alpha).fillRect(wx-8,y-25,16,22);g.fillStyle(color,alpha).fillRect(wx+w/2-2,y-h-15,15,13);
        if(e.role==='barracks'){g.lineStyle(3,0xc7c2a0,alpha).lineBetween(wx-9,y-h+8,wx+9,y-h+24);g.lineBetween(wx+9,y-h+8,wx-9,y-h+24);}
        if(e.role==='depot'){g.fillStyle(0xa08a59,alpha).fillRect(wx+18,y-15,15,12);}
        if(!this.photoMode&&e.progress<1){g.fillStyle(0x182b2a,.6).fillRect(wx-34,y-12,68,6);g.fillStyle(0xe4c578).fillRect(wx-34,y-12,68*e.progress,6);}
      }else{
        const bob=e.animation==='walk'?Math.sin(rAnim*12)*2:Math.sin(rTime*2+e.id)*.5;const y=wy+bob;
        if(!orc){g.fillStyle(0xc4e8cb,.55*alpha).fillEllipse(wx-10,y-21,20,12);g.fillEllipse(wx+10,y-21,20,12);}
        g.lineStyle(3,orc?0x473f37:0x526c52,alpha).lineBetween(wx-4,y-10,wx-5,y);g.lineBetween(wx+4,y-10,wx+5,y);
        g.fillStyle(orc?0x545c51:0x94ac79,alpha).fillEllipse(wx,y-17,e.role==='melee'?23:17,20);
        g.fillStyle(orc?0x87936a:0xc9c4a0,alpha).fillCircle(wx,y-30,6);
        g.fillStyle(color,alpha).fillRect(wx-6,y-22,12,4);
        const facingAngle=e.facing*Math.PI/4;const dx=Math.cos(facingAngle),dy=Math.sin(facingAngle)*.5;const swing=e.animation==='attack'?Math.sin(rAnim*15)*7:0;
        if(e.role==='worker'){g.lineStyle(2,0xc9b78e,alpha).lineBetween(wx+7,y-9,wx+14+swing,y-31);g.lineBetween(wx+8,y-29,wx+20,y-27);}
        if(e.role==='melee'){g.lineStyle(4,0xc5c6b3,alpha).lineBetween(wx+8,y-12,wx+14+swing,y-35);g.fillStyle(orc?0x744d3c:0x849f6c,alpha).fillEllipse(wx-10,y-17,9,17);}
        if(e.role==='ranged'){g.lineStyle(2,0xd2ba7d,alpha).strokeEllipse(wx+11,y-20,10,23);}
        if(e.role==='special'){g.lineStyle(2,0xbfb586,alpha).lineBetween(wx+10,y-4,wx+10,y-36);g.fillStyle(orc?0xebaf58:0xa5e9cb,alpha).fillCircle(wx+10,y-38,5);}
        g.fillStyle(0xf4e7b7,alpha).fillCircle(wx+dx*4,y-30+dy*2,1.5);
        if(!this.photoMode&&e.momentum>0){g.lineStyle(2,0xe8a24e,.7).strokeEllipse(wx,wy+2,28+e.momentum,13);}
      }
      if(!this.photoMode&&!dead&&(selected||e.hp<e.maxHp)){
        const w=building?54:30,y=wy-(building?95:46);g.fillStyle(0x182426,.9).fillRect(wx-w/2-1,y-1,w+2,5);g.fillStyle(style.color).fillRect(wx-w/2,y,w*Math.max(0,e.hp/e.maxHp),3);
      }
    }
    const reeds=this.shallowReeds;
    for(let i=0;i<reeds.length;i++){
      const r=reeds[i];
      if(explored.has(levelOff+r.tile))this.art.environment(`reeds:${r.tile}`,'reeds',r.wx,r.wy,inView(r.wx,r.wy),resourceLook(r.tile,'reeds'));
    }
    const econ=this.remoteFrame?.economy??this.state.economy;
    if(econ){
      const checkEconVis=!this.remoteFrame;
      for(let i=0;i<econ.groves.length;i++){
        const grove=econ.groves[i];
        if(levelOf(grove)!==this.viewLevel||grove.burned||grove.resourceId||grove.plantedAt<0)continue;
        if(checkEconVis&&!isVisible(this.state,this.viewSide,grove.x,grove.y,grove.level??0))continue;
        const wx=OX+(grove.x-grove.y)*32,wy=OY+(grove.x+grove.y)*16;
        if(!inView(wx,wy))continue;
        if(this.art.environment(`grove:${grove.id}`,this.festival?.dress('sapling',this.viewLevel)??'sapling',wx,wy))continue;
        const eg=shape(`grove:${grove.id}`,wy);
        eg.lineStyle(3,0x987141).lineBetween(wx,wy,wx,wy-15);eg.fillStyle(0x92bf65).fillEllipse(wx-5,wy-14,13,7).fillEllipse(wx+5,wy-20,13,7);
      }
      for(let i=0;i<econ.markets.length;i++){
        const market=econ.markets[i];
        if(levelOf(market)!==this.viewLevel)continue;
        if(checkEconVis&&!isVisible(this.state,this.viewSide,market.x,market.y,market.level??0))continue;
        const wx=OX+(market.x-market.y)*32,wy=OY+(market.x+market.y)*16;
        if(!inView(wx,wy))continue;
        if(this.art.environment(`market:${market.id}`,this.festival?.dress('market',this.viewLevel)??'market',wx,wy)){
          if(useSprites)this.sprites!.addShadow(wx,wy,94);
          continue;
        }
        const eg=shape(`market:${market.id}`,wy);
        eg.fillStyle(0x5e466f,.8).fillRect(wx-20,wy-22,40,18);eg.fillStyle(0xd8be83).fillTriangle(wx-25,wy-21,wx,wy-37,wx+25,wy-21);eg.lineStyle(2,0xb29562).strokeEllipse(wx,wy,42,20);
      }
      for(let i=0;i<econ.salvage.length;i++){
        const salvage=econ.salvage[i];
        if(levelOf(salvage)!==this.viewLevel)continue;
        if(checkEconVis&&!isVisible(this.state,this.viewSide,salvage.x,salvage.y,salvage.level??0))continue;
        const wx=OX+(salvage.x-salvage.y)*32,wy=OY+(salvage.x+salvage.y)*16;
        if(!inView(wx,wy))continue;
        if(this.art.environment(`salvage:${salvage.id}`,salvage.kind==='cargo'?'cargo':'salvage',wx,wy))continue;
        const eg=shape(`salvage:${salvage.id}`,wy);
        eg.fillStyle(salvage.kind==='cargo'?0xc4a469:0x8e9995).fillRect(wx-9,wy-12,18,12);eg.lineStyle(2,0x392d22).strokeRect(wx-9,wy-12,18,12).lineBetween(wx-9,wy-12,wx+9,wy);
      }
    }
    if(this.state.world)this.drawWorldObjects(g,shape);
    this.festival?.draw({
      state:this.state,level:this.viewLevel,own:this.viewSide,shown:visEntities,at:this.renderCoords,inView,placing:!!this.buildRole||!!this.blueprintPlacement,economy:econ,
      sees:at=>levelOf(at)===this.viewLevel&&isVisible(this.state,this.viewSide,at.x,at.y,at.level??0),
      resources:each=>this.remoteFrame?this.remoteFrame.resourceMemory.forEach(each):this.playerView.forEachResource(this.state,each),
    });
    for(const [id,graphic] of this.worldShapes){
      if(worldSeen.has(id))continue;
      graphic.clear().setVisible(false);
      this.worldShapes.delete(id);
      if(this.worldShapePool.length<64)this.worldShapePool.push(graphic);else graphic.destroy();
    }
    if(useSprites){this.drawAmbience(visEntities,bounds,levelOff);this.sprites!.endActors();}
  }
  private drawAmbience(shown:readonly Entity[],view:ReturnType<GameScene['cameraBounds']>,levelOffset:number){
    if(!view||!this.ambience)return;
    const seen=this.state.visible[this.viewSide];
    this.ambience.water(this.waterTiles,view,tile=>seen.has(levelOffset+tile));
    // Level 1 is a cavern, which has no sky.
    if(this.viewLevel===0)this.ambience.clouds(view);
    this.ambience.begin();
    for(const e of shown){
      if(e.kind!=='building'||e.hp<=0||e.progress<1)continue;
      const at=this.renderCoords.get(e.id),def=entityDefinition(this.state,e);
      if(at&&at.wx>=view.left&&at.wx<=view.right&&at.wy>=view.top&&at.wy<=view.bottom)this.ambience.building(e.id,def.artId??def.id,at.wx,at.wy);
    }
  }
  /** Whether this unit deserves a bar right now, and what goes into it. */
  private statusSubject(e:Entity,x:number,y:number):StatusSubject|null {
    const building=e.kind==='building',selected=this.selectedSet.has(e.id),own=e.side===this.viewSide;
    const focus=e.id===this.hoveredId||selected&&this.selected.length===1;
    if(!focus&&!(selected&&this.selected.length<=SMALL_SELECTION)&&e.hp>=e.maxHp&&!isCrewless(e)&&!activityOf(this.state,e,own,false))return null;
    const top=this.art.top(`entity:${e.id}`)??(y-(building?89:40));
    // The artwork's top includes raised weapons. Sit a little lower, closer to the head.
    return {id:e.id,x,y:building?top-7:top+(y-top)*.1-5,building,health:e.hp/e.maxHp,focus};
  }
  /** Draws health, activity and rank above units, and repeats covered ones as silhouettes. */
  private drawStatus(inView:(x:number,y:number)=>boolean){
    const sprites=this.sprites!,subjects:{unit:Entity;subject:StatusSubject}[]=[];
    const replan=this.time.now>=this.nextPlanAt;
    const watched:number[]=[],veiled:number[]=[],creatures=this.creatureSubjects(inView);
    if(replan)this.nextPlanAt=this.time.now+PLAN_INTERVAL;
    for(const unit of this.visibleEntities){
      const at=this.renderCoords.get(unit.id);
      if(unit.hp<=0||!at||!inView(at.wx,at.wy))continue;
      const subject=this.statusSubject(unit,at.wx,at.wy);
      if(subject)subjects.push({unit,subject});
      if(!replan||unit.kind!=='unit')continue;
      const focus=this.selectedSet.has(unit.id)||unit.id===this.hoveredId;
      if(focus)watched.push(unit.id);
      // Workers stand behind the tree they fell all the time. It stays solid, unless the player looks for them.
      if(focus||unit.order.type!=='gather')veiled.push(unit.id);
    }
    if(replan){
      this.art.veilTrees(veiled,REDUCED_MOTION);
      this.coveredUnits=this.art.covered(watched);
      this.statusPlans=planStatusBars([...subjects.map(item=>item.subject),...creatures],this.cameras.main.zoom/this.pixelDensity,this.statusPlans);
    }
    const appearance=this.appearance.current;
    for(const {unit,subject} of subjects){
      const plan=this.statusPlans.get(unit.id);
      if(!plan)continue;
      const own=unit.side===this.viewSide,selected=this.selectedSet.has(unit.id),y=subject.y-plan.lift;
      const kind=subject.building?'building':plan.compact&&!subject.focus?'compact':'unit';
      const veteran=kind==='unit'&&!unit.illusion&&!unit.raised?unit.veteran:undefined;
      sprites.addStatus(subject.x,y,kind,subject.health,ownershipStyle(unit.side,this.viewSide,appearance,this.state.teams).color,
        activityOf(this.state,unit,own,selected||subject.focus),veteran?.rank,RANK_COLORS[veteran?.rank??0],own&&selected&&!!veteran?.pendingPromotion);
      if(isCrewless(unit))sprites.addCrewless(subject.x,y-9);
    }
    for(const creature of creatures){
      const plan=this.statusPlans.get(creature.id);
      if(plan)sprites.addStatus(creature.x,creature.y-plan.lift,plan.compact?'compact':'unit',creature.health,CREATURE_BAR);
    }
    this.drawCaptures(inView);
    for(const id of this.coveredUnits){
      const unit=this.visibleEntities.find(e=>e.id===id&&e.hp>0);
      if(unit)this.art.ghost(`entity:${id}`,Phaser.Display.Color.ValueToColor(ownershipStyle(unit.side,this.viewSide,appearance,this.state.teams).color).lighten(18).color);
    }
  }
  /** Wounded neutral creatures in sight. Their negative numbers cannot clash with those of units. */
  private creatureSubjects(inView:(x:number,y:number)=>boolean):StatusSubject[] {
    const subjects:StatusSubject[]=[];
    for(const creature of this.state.world?.creatures??[]){
      if(creature.hp<=0||creature.hp>=creature.maxHp||creature.level!==this.viewLevel||!this.state.visible[this.viewSide].has(fogKey(this.state,creature)))continue;
      const p=project(creature.x,creature.y);
      if(!inView(p.x,p.y))continue;
      const top=this.art.top(`creature:${creature.id}`)??p.y-34;
      subjects.push({id:-1-creature.id,x:p.x,y:top-6,building:false,health:creature.hp/creature.maxHp,focus:false});
    }
    return subjects;
  }
  /** Fills a bar below each site in the color of whoever is taking it. */
  private drawCaptures(inView:(x:number,y:number)=>boolean){
    for(const site of this.state.world?.sites??[]){
      if(site.progress<=0||site.level!==this.viewLevel||!this.state.visible[this.viewSide].has(fogKey(this.state,site)))continue;
      const p=project(site.x,site.y),side=site.capturing??site.owner;
      if(!inView(p.x,p.y))continue;
      const color=side===null?0xe6d38a:ownershipStyle(side,this.viewSide,this.appearance.current,this.state.teams).color;
      this.sprites!.addStatus(p.x,p.y+22,'building',site.progress,color);
    }
  }
  private drawCosmetics(){
    if(!this.cosmeticLoadouts.size){
      if(this.decoratedBuildings.length){this.cosmeticLayer.clear();this.decoratedBuildings.length=0;}
      return;
    }
    const g=this.cosmeticLayer;g.clear();this.decoratedBuildings=[];
    const entities=this.visibleEntities.length?this.visibleEntities:this.state.entities;
    const checkVis=!this.visibleEntities.length;
    for(let i=0;i<entities.length;i++){
      const entity=entities[i];
      if(entity.kind!=='building'||entity.hp<=0||entity.progress<1)continue;
      if(checkVis&&!this.visible(entity))continue;
      const loadout=this.getCosmetics(entity.side);if(!loadout.banner&&!loadout.decoration)continue;
      const point=project(entity.x,entity.y),roof=this.art.top(`entity:${entity.id}`)??point.y-89;
      const def=buildingFor(this.state,entity),size=def.size;
      const mounts=this.art.manifest?.assets[def.artId??def.id]?.mounts;
      const scale=size===1 ? .55 : .77;
      const [bx,by]=mounts?.banner??[size===1?19:31,Math.min(-3,roof-point.y+53*scale)];
      const [sx,sy]=mounts?.seal??[0,Math.min(-6,roof-point.y+28)];
      const banner=loadout.banner&&this.art.environment(`banner:${entity.id}`,loadout.banner.id,
        point.x+bx,point.y+by,true,
        {depth:99999,time:this.renderTime,scale});
      const seal=loadout.decoration&&this.art.environment(`seal:${entity.id}`,loadout.decoration.id,
        point.x+sx,point.y+sy,true,{depth:99999,scale:size===1 ? .49 : .65});
      if(loadout.banner&&!banner||loadout.decoration&&!seal){
        drawCosmeticBuilding(g,{banner:banner?undefined:loadout.banner,decoration:seal?undefined:loadout.decoration},point,roof);
      }
      this.decoratedBuildings.push(entity.id);
    }
  }
  private drawElevation(){
    const g=this.terrainDetails;if(!g)return;g.clear();if(this.terrainPainter?.active)return;const heights=this.state.world?.levels[this.viewLevel]?.elevation;if(!heights)return;
    for(let tile=0;tile<heights.length;tile++){const height=heights[tile],key=this.viewLevel*this.state.width*this.state.height+tile;if(!height||!this.state.explored[this.viewSide].has(key))continue;const p=project(tile%this.state.width+.5,Math.floor(tile/this.state.width)+.5);g.lineStyle(1.5,0xe7d29c,.75);for(let tier=0;tier<height;tier++){g.lineBetween(p.x-18,p.y+6-tier*3,p.x,p.y+14-tier*3);g.lineBetween(p.x,p.y+14-tier*3,p.x+18,p.y+6-tier*3);}}
  }
  private drawWorldObjects(g:Phaser.GameObjects.Graphics,graphic:(id:string,depth:number)=>Phaser.GameObjects.Graphics){
    const world=this.state.world;if(!world)return;const visible=(p:{x:number;y:number;level:number})=>p.level===this.viewLevel&&this.state.visible[this.viewSide].has(fogKey(this.state,p));
    for(const transition of world.transitions)for(const entrance of [transition.from,transition.to])if(visible(entrance)){const p=project(entrance.x,entrance.y);
      if(this.art.environment(`passage:${transition.id}:${entrance===transition.from?'from':'to'}`,'passage',p.x,p.y))continue;
      g.fillStyle(0x2a2233,.9).fillEllipse(p.x,p.y-4,36,22);g.lineStyle(3,0xb8d7e0).strokeEllipse(p.x,p.y-4,36,22);g.lineBetween(p.x-12,p.y-5,p.x+12,p.y-5);}
    for(const site of world.sites)if(visible(site)){
      const p=project(site.x,site.y),color=site.owner===null?0xe6d38a:ownershipStyle(site.owner,this.viewSide,this.appearance.current,this.state.teams).color,ruin=ruinGeometry(site);
      if(ruin){
        const stone=project(ruin.x,ruin.y);
        if(!this.art.environment(`ruin:${ruin.site}`,this.festival?.dress('ruin-pillar',this.viewLevel)??'ruin-pillar',stone.x,stone.y)){
          g.fillStyle(0x696d68).fillEllipse(stone.x,stone.y-2,ruin.radius*TILE_W,16).fillRect(stone.x-10,stone.y-49,20,46);
          g.fillStyle(0x92978d).fillTriangle(stone.x-10,stone.y-49,stone.x-3,stone.y-58,stone.x+10,stone.y-47);
          g.lineStyle(2,0x424b48).lineBetween(stone.x+2,stone.y-43,stone.x-3,stone.y-32).lineBetween(stone.x-3,stone.y-32,stone.x+4,stone.y-24);
        }
        if(!this.art.environment(`ruin-jewel:${site.id}`,'objective-relic',p.x,p.y-72,true,
          {depth:p.y+1,time:this.renderTime,tint:color})){
          g.fillStyle(color).fillTriangle(p.x-9,p.y-78,p.x,p.y-109,p.x+9,p.y-78);g.lineStyle(2,0xf1efd8).strokeCircle(p.x,p.y-91,8);
        }
      }else if(this.art.environment(`site:${site.id}`,site.kind==='village'?this.festival?.dress('village',this.viewLevel)??'village':'monster-den',p.x,p.y)){
        if(this.sprites?.enabled)this.sprites.addShadow(p.x,p.y,site.kind==='village'?118:99);
        if(site.kind==='village'&&!this.art.environment(`village-banner:${site.id}`,'objective-banner',
          p.x-12,p.y-39,true,{depth:p.y+1,time:this.renderTime,tint:color,scale:.61})){
          const flag=graphic(`village-owner:${site.id}`,p.y+1);
          flag.lineStyle(2,0x402d20).lineBetween(p.x-12,p.y-43,p.x-12,p.y-69);
          flag.fillStyle(color).fillTriangle(p.x-12,p.y-69,p.x+7,p.y-62,p.x-12,p.y-55);
        }
      }else if(site.kind==='village'){g.fillStyle(0x7b6550).fillRect(p.x-22,p.y-28,44,27);g.fillStyle(color).fillTriangle(p.x-30,p.y-28,p.x,p.y-49,p.x+30,p.y-28);}else{g.fillStyle(0x3a2b26).fillEllipse(p.x,p.y-8,50,34);g.lineStyle(3,0xa99576).strokeEllipse(p.x,p.y-8,50,34);}
      // The shared status bars take over where they are available.
      if(site.progress>0&&!this.sprites?.enabled){
        const barY=p.y+22, bar=graphic(`site-progress:${site.id}`,p.y+1);
        bar.fillStyle(0x182b2a).fillRect(p.x-24,barY,48,5);
        bar.fillStyle(color).fillRect(p.x-24,barY,48*site.progress,5);
      }
    }
    for(const creature of world.creatures)if(visible(creature)){
      const p=project(creature.x,creature.y);
      const monster=world.sites.find(site=>site.id===creature.site)?.kind==='monster';
      const rendered=this.art.creature(creature.id,monster,p.x,p.y,this.renderTime,creature.cooldown,creature.hp<=0);
      if(rendered&&this.sprites?.enabled)this.sprites.addShadow(p.x,p.y,86);
      if(creature.hp<=0)continue;
      if(!rendered){g.fillStyle(0x914e42).fillEllipse(p.x,p.y-13,25,24);g.fillStyle(0xd0b78d).fillTriangle(p.x-12,p.y-18,p.x-9,p.y-34,p.x-4,p.y-19);g.fillTriangle(p.x+4,p.y-19,p.x+9,p.y-34,p.x+12,p.y-18);}
      if(!this.photoMode&&!this.sprites?.enabled&&creature.hp<creature.maxHp){
        const y=(this.art.top(`creature:${creature.id}`)??p.y-34)-6;
        const bar=graphic(`creature-hp:${creature.id}`,p.y+1);
        bar.fillStyle(0x182b2a).fillRect(p.x-16,y,32,4);
        bar.fillStyle(0xd47760).fillRect(p.x-16,y,32*creature.hp/creature.maxHp,4);
      }
    }
    for(const fire of world.fires)if(visible(fire)){
      const p=project(fire.x,fire.y);
      if(this.art.environment(`fire:${fogKey(this.state,fire)}`,'world-fire',p.x,p.y,true,
        {time:this.renderTime+fire.x*.38+fire.y*.22,depth:p.y+1}))continue;
      const sway=Math.sin(this.renderTime*9+fire.x)*3;
      g.fillStyle(0xd45327,.8).fillTriangle(p.x-14,p.y+5,p.x+sway,p.y-34,p.x+14,p.y+5);
      g.fillStyle(0xf4cf65).fillTriangle(p.x-7,p.y+4,p.x-sway,p.y-22,p.x+7,p.y+4);
    }
  }
  private drawFog(){
    this.lastFogVisRev=visibilityRevision(this.state);
    this.lastFogVisSize=this.state.visible[this.viewSide].size;
    this.lastFogExpSize=this.state.explored[this.viewSide].size;
    const sameView=this.lastFogLevel===this.viewLevel&&this.lastFogSide===this.viewSide;
    this.lastFogLevel=this.viewLevel;
    this.lastFogSide=this.viewSide;
    this.drawElevation();
    const g=this.fog;g.clear();
    if(this.sprites?.updateFog(this.state,this.viewSide,this.viewLevel,sameView&&!REDUCED_MOTION))return;
    const vis=this.state.visible[this.viewSide],exp=this.state.explored[this.viewSide];
    const sw=this.state.width,sh=this.state.height,levelOff=this.viewLevel*sw*sh;
    for(let y=0;y<sh;y++)for(let x=0;x<sw;x++){
      const i=levelOff+y*sw+x;
      if(vis.has(i))continue;
      const p=project(x+.5,y+.5);
      this.diamond(g,p.x,p.y,65,33,0x102022,exp.has(i)?.48:.98);
    }
  }
  private setCursor(cursor:string){
    if(cursor!==this.lastCursor){this.lastCursor=cursor;this.game.canvas.style.cursor=cursor;}
  }
  private drawOverlay(){
    const g=this.overlay,marks=this.groundMarks;g.clear();marks.clear();
    const useSprites=!!this.sprites?.enabled;
    if(this.photoMode){
      if(useSprites){this.sprites!.beginOverlay();this.sprites!.endOverlay();}
      this.setCursor('default');return;
    }
    if(useSprites)this.sprites!.beginOverlay();
    const bounds=this.cameraBounds();
    const inView=(wx:number,wy:number)=>!bounds||(wx>=bounds.left&&wx<=bounds.right&&wy>=bounds.top&&wy<=bounds.bottom);
    // The canvas stops reporting the pointer over the HUD, so a selection box follows the window position.
    const dragged=this.drag&&this.edgePointer?{x:this.edgePointer.x*this.pixelDensity,y:this.edgePointer.y*this.pixelDensity}:null;
    const touched=this.touch?.aim,byTouch=touchInput.active&&!this.controllerActive;
    const p=touched?.screen??(this.controllerActive&&this.controllerCursor?this.controllerCursor:dragged??this.input.activePointer);
    const needWorld=!byTouch&&!!(this.blueprintPlacement||this.hasSelectedSiege||this.drag||this.buildRole||this.targetMode||(this.controllerActive&&this.controllerCursor));
    const world=touched?.world??(needWorld?this.cameras.main.getWorldPoint(p.x,p.y):null);
    const mode=this.remoteFrame?.objectiveView?.rules?.mode??this.state.rules?.mode;
    if(mode==='hill'||mode==='relic'){
      const objectives=this.remoteFrame?.objectiveView??{rules:this.state.rules,objectives:publicObjectives(this.state,this.viewSide)};
      const teamColor=(id:number|null)=>id===null?0xe2c987:ownershipStyle(
        this.state.teams.findIndex(team=>team===id) as Side,this.viewSide,this.appearance.current,this.state.teams).color;
      if(mode==='hill'&&objectives.objectives&&levelOf(objectives.objectives.hill)===this.viewLevel){
        const hill=objectives.objectives.hill,q=project(hill.x,hill.y);
        const color=hill.contested?0xe68c72:teamColor(hill.ownerTeam);
        g.lineStyle(3,color,.9).strokeEllipse(q.x,q.y,objectives.rules.hill.radius*64,objectives.rules.hill.radius*32);
        if(!this.art.environment('objective:hill','objective-banner',q.x,q.y,inView(q.x,q.y),
          {time:this.renderTime,tint:color,depth:MARKER_DEPTH})){
          g.lineBetween(q.x,q.y,q.x,q.y-50);g.fillStyle(color,.9).fillTriangle(q.x,q.y-50,q.x+27,q.y-43,q.x,q.y-34);
        }
      }
      if(mode==='relic')for(const relic of objectives.objectives?.relics??[]){
        if(relic.x===null||relic.y===null||levelOf(relic)!==this.viewLevel)continue;
        const q=project(relic.x,relic.y),color=teamColor(relic.heldTeam);
        g.lineStyle(2,color,.95).strokeEllipse(q.x,q.y,26,13);
        const carrierTop=relic.carrierId===null?null:this.art.top(`entity:${relic.carrierId}`);
        if(!this.art.environment(`objective:relic:${relic.id}`,'objective-relic',q.x,
          carrierTop===null?q.y:carrierTop-15,inView(q.x,q.y),{time:this.renderTime,tint:color,depth:MARKER_DEPTH})){
          g.fillStyle(color,.95).fillTriangle(q.x,q.y-32,q.x-8,q.y-19,q.x+8,q.y-19);
          g.fillTriangle(q.x,q.y-6,q.x-8,q.y-19,q.x+8,q.y-19);
        }
      }
    }
    const corpses=this.state.corpses;
    for(let i=0;i<corpses.length;i++){
      const corpse=corpses[i];
      if(levelOf(corpse)!==this.viewLevel||!isVisible(this.state,this.viewSide,corpse.x,corpse.y,levelOf(corpse)))continue;
      const cx=OX+(corpse.x-corpse.y)*32,cy=OY+(corpse.x+corpse.y)*16;
      if(!inView(cx,cy))continue;
      if(this.art.environment(`remains:${corpse.id}`,'remains',cx,cy,true,{depth:cy-.5}))continue;
      g.lineStyle(2,0xbbb79f,.6).lineBetween(cx-5,cy-2,cx+5,cy+2);g.lineBetween(cx-5,cy+2,cx+5,cy-2);
    }
    if(this.blueprintSide===this.viewSide&&this.blueprints.length)for(const blueprint of this.blueprints){
      if(blueprint.status!=='planned'||levelOf(blueprint)!==this.viewLevel||!this.state.explored[this.viewSide].has(fogKey(this.state,blueprint)))continue;
      const q=project(blueprint.x,blueprint.y),size=buildingFor(this.state,this.viewSide,blueprint.role).size;
      this.diamond(g,q.x,q.y,size*64,size*32,0xa6d9d4,.18);g.lineStyle(2,blueprint.reason?0xe27964:0xa6d9d4,.8).strokeEllipse(q.x,q.y,size*64,size*32);
    }
    if(this.blueprintPlacement&&world){const pos=unproject(world.x,world.y),role=this.blueprintPlacement.role,x=role==='gate'?Math.round(pos.x):Math.floor(pos.x)+.5,y=role==='gate'?Math.round(pos.y):Math.floor(pos.y)+.5,q=project(x,y),size=buildingFor(this.state,this.viewSide,role).size;this.diamond(g,q.x,q.y,size*64,size*32,0xa6d9d4,.4);}
    if(this.state.specialists?.artifacts.length){
      for(const item of observedArtifacts(this.state,this.viewSide)){
        if(!item.position||!this.visibleArtifact(item.position))continue;
        const c=project(item.position.x,item.position.y),color=ARTIFACT_COLORS[ARTIFACTS[item.definitionId].slot];
        const model='artifact-'+item.definitionId.slice('core:'.length);
        if(this.art.environment(`artifact:${item.id}`,model,c.x,c.y+2,inView(c.x,c.y),
          {depth:MARKER_DEPTH,time:this.renderTime+item.id*.19,scale:.78})){
          // The circle matches the interaction target used by recoverArtifactAt.
          g.lineStyle(3,0x28241c,.8).strokeCircle(c.x,c.y-12,14);
          g.lineStyle(1.5,0xfff1ba,.95).strokeCircle(c.x,c.y-12,14);
          continue;
        }
        this.diamond(g,c.x,c.y-12,22,22,color,.85);g.lineStyle(2,0xfff1ba,.95).strokeCircle(c.x,c.y-12,14);g.fillStyle(0x172720,1).fillRect(c.x-2,c.y-14,4,4);
      }
    }
    const appearance=this.appearance.current,teams=(this.state as GameState&{teams?:number[]}).teams;
    const visEntities=this.visibleEntities,sel=this.selectedSet;
    for(let i=0;i<visEntities.length;i++){
      const unit=visEntities[i];
      if(unit.hp<=0)continue;
      const rc=this.renderCoords.get(unit.id);
      const cx=rc?rc.wx:OX+(unit.x-unit.y)*32,cy=rc?rc.wy:OY+(unit.x+unit.y)*16;
      if(!inView(cx,cy))continue;
      const style=ownershipStyle(unit.side,this.viewSide,appearance,teams),building=unit.kind==='building';
      // Ground marks show who owns what. Players other than you also keep a badge above the
      // sprites, so a crowd or a building in front can never hide whose unit it is.
      if(style.relation!=='own'){
        const fillColor=isCrewless(unit)?0xaab4bd:style.color,strokeColor=appearance.outlines?style.outline:0x111a20;
        const shape=appearance.patterns?unit.side:1,badgeY=cy+(building?22:12);
        if(useSprites)this.sprites!.addBadge(cx,badgeY,building,shape,fillColor,strokeColor);
        else this.drawBadge(g,cx,badgeY,building,shape,fillColor,strokeColor);
      }
      if(unit.entrenchedAt!==undefined){
        const ready=emplaced(this.state,unit);marks.lineStyle(ready?3:1,0xedc675,ready?.7:.4).strokeEllipse(cx,cy+1,58,29);
        if(unit.role==='special'&&sel.has(unit.id)){
          const range=unitFor(this.state,unit).range+(ready?3:0);
          marks.lineStyle(1,0xedc675,.3).strokeEllipse(cx,cy,range*64*Math.SQRT2,range*32*Math.SQRT2);
        }
      }
      if(unit.definitionId==='economy:extractor'&&(this.remoteFrame?.economy??this.state.economy)?.structures.some(item=>item.entityId===unit.id&&item.overcharge)){
        g.lineStyle(3,0xffb75e,.8).strokeCircle(cx,cy-49,28);
      }
      if(!useSprites){
        const rank=building||unit.illusion||unit.raised?0:unit.veteran?.rank??0,above=(this.art.top(`entity:${unit.id}`)??cy-40)-15;
        if(rank)g.lineStyle(2,RANK_COLORS[rank],1);
        for(let r=0;r<rank;r++){g.lineBetween(cx-5,above-r*5,cx,above-r*5-3);g.lineBetween(cx,above-r*5-3,cx+5,above-r*5);}
        const subject=this.statusSubject(unit,cx,cy);
        if(subject){
          const w=building?54:30;
          g.fillStyle(0x182426,.9).fillRect(cx-w/2-1,subject.y-1,w+2,5);g.fillStyle(style.color).fillRect(cx-w/2,subject.y,w*Math.max(0,subject.health),3);
          if(building&&unit.progress<1){g.fillStyle(0x182b2a,.8).fillRect(cx-27,subject.y+7,54,4);g.fillStyle(0xe4c578).fillRect(cx-27,subject.y+7,54*unit.progress,4);}
        }
      }
      if(building&&unit.side===this.viewSide&&unit.rally&&sel.has(unit.id)){
        const to=project(unit.rally.x,unit.rally.y);
        marks.lineStyle(1,0xe4c578,.45).lineBetween(cx,cy,to.x,to.y);
        marks.lineStyle(2,0xe4c578,.9).strokeEllipse(to.x,to.y,22,11);
        if(!this.art.environment(`rally:${unit.id}`,'objective-banner',to.x,to.y,inView(to.x,to.y),
          {time:this.renderTime,tint:0xe4c578,scale:.64,depth:MARKER_DEPTH})){
          g.lineBetween(to.x,to.y,to.x,to.y-32);
          g.fillStyle(0xe4c578,1).fillTriangle(to.x,to.y-32,to.x+18,to.y-26,to.x,to.y-20);
        }
      }
    }
    const hover=this.hasSelectedSiege&&world?this.hit(world.x,world.y,false):undefined;
    drawTacticsOverlay(marks,{
      state:this.state,side:this.viewSide,level:this.viewLevel,selected:sel,shown:visEntities,hoveredId:this.hoveredId,detailed:this.tacticsPanelOpen,
      siegeTarget:hover&&this.visible(hover)?hover:undefined,time:this.renderTime,position:e=>this.renderCoords.get(e.id)??e,project,
    });
    if(useSprites)this.drawStatus(inView);
    this.combatEffects.draw(g,this.renderTime,inView);
    if(this.drag&&world&&Math.hypot(p.x-this.drag.x,p.y-this.drag.y)>this.dragThreshold&&!this.buildRole&&!this.targetMode){g.lineStyle(1,0xe5dca6).strokeRect(this.drag.wx,this.drag.wy,world.x-this.drag.wx,world.y-this.drag.wy);g.fillStyle(0xd6e9a5,.12).fillRect(this.drag.wx,this.drag.wy,world.x-this.drag.wx,world.y-this.drag.wy);}
    const wallLine=!!world&&this.drawsWall;
    if(wallLine){
      const to=this.onLevel(world!),from=touched?.from?this.onLevel(touched.from):this.drag?this.onLevel({x:this.drag.wx,y:this.drag.wy}):this.controllerActive&&this.wallStart?{...this.wallStart,level:this.viewLevel}:to;
      this.walls.draw(this.state,this.viewSide,from,to,(x,y,color,alpha)=>{const q=project(x,y);this.diamond(g,q.x,q.y,64,32,color,alpha);},this.pixelDensity,touched?null:world!);
      if(touched)this.drawWallEnds(g,from,to);
    }else this.wallPlacement?.hide();
    if(this.buildRole&&world&&!wallLine){const pos=unproject(world.x,world.y);const x=this.buildRole==='gate'?Math.round(pos.x):Math.floor(pos.x)+.5,y=this.buildRole==='gate'?Math.round(pos.y):Math.floor(pos.y)+.5,q=project(x,y);const valid=canPlace(this.state,this.viewSide,this.buildRole,x,y,this.buildDefinitionId,this.viewLevel);const size=buildingFor(this.state,this.viewSide,this.buildRole,this.buildDefinitionId).size;this.diamond(g,q.x,q.y,size*64,size*32,valid?0xa6d99a:0xe27964,.5);}
    if(this.targetMode&&world){const pos=unproject(world.x,world.y),q=project(Math.floor(pos.x)+.5,Math.floor(pos.y)+.5),visible=isVisible(this.state,this.viewSide,pos.x,pos.y,this.viewLevel);drawAbilityAim(marks,{state:this.state,ids:this.targetMode.ids,ability:this.targetMode.kind==='ability',point:pos,visible,position:e=>this.renderCoords.get(e.id)??e,project});if(this.targetMode.kind==='bridge')for(const dx of [-1,0,1]){const tile=project(Math.floor(pos.x)+.5+dx,Math.floor(pos.y)+.5);this.diamond(g,tile.x,tile.y,64,32,visible?0xa6d99a:0xe27964,.5);}else if(this.targetMode.kind==='barricade')this.diamond(g,q.x,q.y,64,32,visible?0xa6d99a:0xe27964,.5);else g.lineStyle(2,visible?0xf4d77f:0xe27964,.9).strokeCircle(world.x,world.y,14).lineBetween(world.x-20,world.y,world.x+20,world.y).lineBetween(world.x,world.y-20,world.x,world.y+20);}
    if(touched&&!this.drag&&!wallLine)this.drawOutline(g,touched.world);
    if(this.markers.length){
      let write=0;
      const now=this.time.now;
      for(let i=0;i<this.markers.length;i++){
        const m=this.markers[i];
        const dt=now-m.born;
        if(dt>=700)continue;
        this.markers[write++]=m;
        const age=dt/700;
        g.lineStyle(2,m.attack?0xe38b6b:0xf0dfa3,1-age).strokeEllipse(m.x,m.y,15+age*35,7+age*17);
      }
      this.markers.length=write;
    }
    if(this.controllerActive&&this.controllerCursor&&world){g.lineStyle(2,0xffefb6,.95).strokeCircle(world.x,world.y,7/this.cameras.main.zoom).lineBetween(world.x-12/this.cameras.main.zoom,world.y,world.x+12/this.cameras.main.zoom,world.y).lineBetween(world.x,world.y-12/this.cameras.main.zoom,world.x,world.y+12/this.cameras.main.zoom);}
    if(useSprites)this.sprites!.endOverlay();
    this.setCursor(this.buildRole||this.attackMode||this.blueprintPlacement||this.targetMode?'crosshair':'default');
  }
}
