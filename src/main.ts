import './ui/economy-tools.css';
import { observeEconomy } from './core/economy';
import { isVisible } from './core/simulation';
import './ui/tactics-tools.css';
import './ui/faction-tools.css';
import type Phaser from 'phaser';
import type GameScene from './game/GameScene';
import { createPerformanceGame, countPerformanceUnits, FrameCollector, PERFORMANCE_CENTER } from './qa/performance';
import { alliedAiStatus, createGame, createMatch, issueCommand, isGameOver } from './core/simulation';
import { createScenario, scenarioSessionForState } from './core/scenarios';
import type { ScenarioOverlay } from './game/ScenarioOverlay';
import { ScenarioCampaignHost } from './ui/ScenarioCampaignHost';
import { ContentLibrary, productionQueueKey, upgradeFor, factionFor } from './core/content-registry';
import { mountModLibrary } from './ui/ModLibrary';
// Panels loaded on demand keep their styles here so the cascade order does not depend on what was opened.
import './ui/scenario-authoring.css';
import './ui/editor-tools.css';
import './ui/community-browser.css';
import type { PackageIdentity } from './ui/CreatorPanels';
import { mountLazyPanel } from './ui/LazyPanel';
import { mountShell } from './ui/Hud';
import { mountSeedField } from './ui/SeedField';
import { mountDeviceNotice } from './ui/DeviceNotice';
import { summarizeMatch } from './ui/MatchResult';
import { mountWorldBiome, mountWorldTools } from './ui/WorldTools';
import { mountObjectivePanel } from './ui/ObjectivePanel';
import type { HudCallbacks } from './ui/Hud';
import type { FactionId, MapSize, GameState, Side, UpgradeId } from './core/types';
import { mountSessionTools } from './ui/SessionTools';
import type { SessionAnalysis, ReplaySpeed } from './ui/SessionTools';
import { CONTROL_ACTIONS, controlGroup, ControlProfiles, displayBinding, parseDisplayedBinding } from './game/Controls';
import type { ControlAction } from './game/Controls';
import { GAMEPAD_HELP } from './game/Gamepad';
import { MatchRecorder, ReplayPlayer, decodeReplay, replayRulesCompatible } from './core/replays';
import type { ReplayArchive, AnalysisSample, ArmySample, TechnologyTiming } from './core/replays';
import { SaveRepository, createSessionFile, decodeSessionFile, createBugReport } from './core/session-storage';
import type { SessionFile, SessionPlanning } from './core/session-storage';
import { OnlineApi, OnlineMatchConnection } from './online/client';
import { observationToRenderState } from './online/render-state';
import type { OnlineRenderState } from './online/render-state';
import './ui/online-lobby.css';
import type { OnlineMatchRequest } from './ui/OnlineLobby';
import type { PlanningEditContext } from './game/PlanningSession';
import { SkirmishOptions } from './ui/SkirmishOptions';
import { SkirmishRoster } from './ui/SkirmishRoster';
import { mountTeamAITools } from './ui/TeamAITools';
import { normalizeAiConfig } from './core/ai-policy';
import { PlayerView } from './core/observation';
import './ui/practice-coach.css';
import './ui/tournament-dashboard.css';
import './ui/competition-tools.css';
import { mountCosmeticTools } from './ui/CosmeticTools';
import { CosmeticApi } from './online/cosmetic-client';
import { ArtPrefetcher, battleArtUrls, savesData } from './game/ArtPrefetch';
import { resolveCosmeticLoadout, type CosmeticLoadout } from './game/Cosmetics';
import type { Account } from './online/protocol';
import './ui/style.css';
declare const __OVF_BUILD_ID__:string;

const editedPackages=new WeakMap<GameState,PackageIdentity>();
type EngineRuntime=typeof import('./game/engine-runtime');
type MatchPanels=ReturnType<typeof mountMatchPanels>;
/** Set together with engineRuntime, so a running match always has them. */
let panels:MatchPanels|undefined;
let engineRuntime:EngineRuntime|undefined;
let enginePromise:Promise<EngineRuntime>|undefined;
let prefetchedManifest:unknown;
let manifestPromise:Promise<unknown>|undefined;
function loadEngineRuntime():Promise<EngineRuntime>{
  if(engineRuntime)return Promise.resolve(engineRuntime);
  return (enginePromise??=Promise.all([import('./game/engine-runtime'),import('./ui/match-panels')]).then(([mod,panelModule])=>{panels=mountMatchPanels(panelModule);engineRuntime=mod;return mod;},error=>{enginePromise=undefined;throw error;}));
}
function prefetchManifest():Promise<unknown>{
  if(prefetchedManifest!==undefined)return Promise.resolve(prefetchedManifest);
  if(typeof fetch!=='function'||new URLSearchParams(location.search).get('art')==='placeholder')return Promise.resolve(undefined);
  return (manifestPromise??=fetch('/assets/manifest.json').then(r=>r.ok?r.json():undefined).then(data=>{if(data&&typeof data==='object')prefetchedManifest=data;return prefetchedManifest;}).catch(()=>{manifestPromise=undefined;return undefined;}));
}
const artPrefetcher=new ArtPrefetcher();
let game:Phaser.Game|undefined;
let scene:GameScene|undefined;
let scenarioOverlay:ScenarioOverlay|undefined;
let retiring:Phaser.Game|undefined;
let faction:FactionId='orcs';
let opponent:FactionId='fairies';
const benchmark=location.hostname==='127.0.0.1'&&new URLSearchParams(location.search).get('benchmark')==='1';
let collector=new FrameCollector();
let benchmarkCentered=false;
let renderDensity=1;
const root=document.querySelector<HTMLElement>('#app')!;
const shell=mountShell(root,start);
const browserStorage=()=>{try{return window.localStorage;}catch{return null;}};
const seedField=mountSeedField(root.querySelector<HTMLInputElement>('#map-seed')!,root.querySelector<HTMLButtonElement>('#random-seed')!,location.search,browserStorage());
/** Skirmishes started from the menu can be fought again with the same setup. */
const rematches=new WeakMap<GameState,()=>void>();
const setupHost=document.createElement('section'),advancedSetup=root.querySelector<HTMLElement>('.menu-advanced-body')!;advancedSetup.append(setupHost);
let roster:SkirmishRoster;
const menuFaction=()=>root.querySelector<HTMLElement>('[data-faction].selected')!.dataset.faction as FactionId;
const menuOpponent=()=>root.querySelector<HTMLSelectElement>('#opponent')!.value as FactionId;
const aiOptions=new SkirmishOptions(setupHost,normalizeAiConfig(),config=>roster?.updateDefaults(menuFaction(),menuOpponent(),config));
roster=new SkirmishRoster(setupHost);roster.updateDefaults(menuFaction(),menuOpponent(),aiOptions.value);
for(const button of Array.from(root.querySelectorAll<HTMLElement>('[data-faction]')))button.addEventListener('click',()=>roster.updateDefaults(menuFaction(),menuOpponent(),aiOptions.value));
root.querySelector('#opponent')!.addEventListener('change',()=>roster.updateDefaults(menuFaction(),menuOpponent(),aiOptions.value));
const modLibrary=new ContentLibrary();
try{const installed=localStorage.getItem('ovf-mod-library-v1');if(installed)modLibrary.restore(JSON.parse(installed));}catch(error){console.error('Installed mods could not be restored',error);}
roster.setContent(modLibrary.bundle());
mountModLibrary(advancedSetup,{installed:()=>modLibrary.list(),install:input=>{const admitted=modLibrary.install(input);localStorage.setItem('ovf-mod-library-v1',JSON.stringify(modLibrary.list()));roster.setContent(modLibrary.bundle());return admitted;},launch:id=>{const size=root.querySelector<HTMLSelectElement>('#map-size')!.value as MapSize,seed=Number(root.querySelector<HTMLInputElement>('#map-seed')!.value);start(id as FactionId,root.querySelector<HTMLSelectElement>('#opponent')!.value as FactionId,size,seed);}});
const selectedBiome=mountWorldBiome(root.querySelector<HTMLElement>('.map-settings')??root.querySelector<HTMLElement>('#map-size')!.parentElement!);
const controls=new ControlProfiles();
const saves=new SaveRepository(localStorage);
let recorder:MatchRecorder|undefined,replay:ReplayPlayer|undefined;
let replayPlaying=false;
let replayComplete=false;
let playReplayWhenReady=false;
let replaySpeed:ReplaySpeed=1,replayPerspective:Side=0,replayAccumulated=0,replayClock=performance.now();
let sessionModal=false,modalScene:GameScene|undefined,pausedBeforeModal=false;
let objectiveOpen=false;
const openModals=new Set<string>();
let onlineConnection:OnlineMatchConnection|undefined,onlineRender:OnlineRenderState|undefined;
let onlineConnecting:OnlineMatchConnection|undefined;
const onlineApi=new OnlineApi();
const cosmeticApi=new CosmeticApi();
const accountLoadouts=new Map<FactionId,CosmeticLoadout>();
let cosmeticAccountId:string|null|undefined;
let cosmeticAccountEpoch=0;
let hostedLoadouts=new Map<Side,CosmeticLoadout>();
let hostedCosmeticRequest=0;
let lastAutosaveTime=0,autosaveFailure=false,replacementGeneration=0;
const playerSide=():Side=>scene?.viewSide??0;
const callbacks:HudCallbacks={
 economyReserved:()=>onlineRender?.economy?.recruits.length??scene?.state.economy?.recruits.filter(r=>r.side===playerSide()).length??0,
 build:(role,definitionId)=>{scene?.setBuildRole(role,definitionId);shell.notice('Choose a clear location on explored ground. Right-click to cancel.');},
 train:(role,definitionId)=>{if(!scene)return;const id=scene.selected.find(id=>scene!.state.entities.some(e=>e.id===id&&e.side===playerSide()&&e.kind==='building'&&e.role===(role==='worker'?'hq':'barracks')));if(id===undefined||!scene.command({type:'train',id,role,definitionId}))shell.notice('Cannot recruit: check resources, population, and production building.');},
 cancelTrain:(id,index,expectedQueue)=>{if(!scene||scene.paused)return;const producer=scene.state.entities.find(e=>e.id===id);if(!producer||productionQueueKey(producer)!==expectedQueue)return;if(scene.command({type:'cancelTrain',id,index})){shell.update(scene.state,scene.selected,callbacks);shell.notice('Recruitment canceled. Resources refunded.');}},
 research:(upgrade,building)=>{if(!scene||scene.paused)return;const id=building??scene.selected.find(id=>scene!.state.entities.some(e=>e.id===id&&e.side===playerSide()&&e.kind==='building'&&e.role===upgradeFor(scene!.state,playerSide(),upgrade).building));if(id===undefined||!scene.command({type:'research',id,upgrade}))shell.notice('Cannot research: check resources and the production building.');},
 toggleGate:()=>{
  if(!scene||scene.paused)return;
  const gates=scene.state.entities.filter(e=>scene!.selected.includes(e.id)&&e.side===playerSide()&&e.role==='gate'&&e.hp>0&&e.progress===1),closing=gates.some(e=>e.gateOpen);
  const ids=gates.filter(e=>!!e.gateOpen===closing).map(e=>e.id);
  if(!scene.command({type:'toggleGate',ids}))shell.notice('Clear the doorway before closing the gate.');
  shell.update(scene.state,scene.selected,callbacks);
 },
 clearRally:()=>{if(scene&&!scene.paused&&scene.command({type:'clearRally',ids:scene.selected}))shell.update(scene.state,scene.selected,callbacks);},
 command:command=>scene?.command(command)??false,
 engineerBuild:kind=>{scene?.beginEngineerBuild(kind);},
 fieldRepair:()=>{scene?.beginFieldRepair();},
 ability:()=>{if(scene&&!scene.useAbility())shell.notice('No selected ability is ready or has an eligible target.');},
 hold:()=>{scene?.holdPosition();},
 attackMove:()=>scene?.beginAttackMove(),
 select:ids=>scene?.selectEntities(ids),
 stop:()=>{if(scene)scene.command({type:'stop',ids:scene.selected});},
 pause:()=>{if(scene)scene.togglePause();},
 restart:()=>{replacementGeneration++;campaignHost.clear();closeOnline();recorder?.dispose();recorder=undefined;replay?.dispose();replay=undefined;retireGame();shell.showMenu();seedField.offer();tools.update(null);},
 toggleMuted:()=>scene?.toggleMuted(),
 isMuted:()=>scene?.muted??false,
 isPaused:()=>scene?.paused??false,
 isReplay:()=>!!replay,
 canCommand:()=>!!scene&&!scene.readOnly&&!scene.photoMode&&!scene.state.eliminated[playerSide()]&&!isGameOver(scene.state),
 canPause:()=>!onlineConnection,
 isInspection:()=>!!replay||!!scene?.readOnly,
 resourceMemory:()=>onlineRender?.resourceMemory,
 cosmetics:()=>scene?.getCosmetics(playerSide())??{},
 matchResult:()=>{if(!scene||!recorder)return [];return summarizeMatch(analysisView(recorder.analysis,true,recorder.technologyTimings),playerSide());},
 rematch:()=>scene&&rematches.get(scene.state),
 watchReplay:()=>scene&&recorder&&!recorder.failure?watchReplay:undefined,
 openAnalysis:()=>root.querySelector<HTMLButtonElement>('[data-session-tool="analysis"]')?.click(),
 side:playerSide,
 level:()=>scene?.viewLevel??0,
 bindingLabel:action=>controls.bindingsFor(action as ControlAction).map(displayBinding).join(' / '),
 center:(x,y,level)=>{if(level!==undefined)scene?.setViewLevel(level);scene?.centerOn(x,y);},
 orderOnMap:(x,y,secondary,queued)=>scene?.orderOnMap(x,y,secondary,queued)??false,
 groups:()=>scene?.controlGroups()??{},
 recallGroup:group=>scene?.recallGroup(group),
 cameraCorners:()=>{if(!scene?.cameras?.main||!engineRuntime)return [];const c=scene.cameras.main;const {top,bottom}=shell.battlefieldBounds();return [[0,top],[innerWidth,top],[innerWidth,bottom],[0,bottom]].map(([x,y])=>{const p=c.getWorldPoint(x*renderDensity,y*renderDensity);return engineRuntime!.unproject(p.x,p.y);});}

};
function closeOnline(){onlineConnecting?.dispose();onlineConnecting=undefined;onlineConnection?.dispose();onlineConnection=undefined;onlineRender=undefined;}
function applyCosmetics(){if(!scene)return;scene.setCosmeticLoadouts(onlineConnection?hostedLoadouts:replay?new Map():new Map([[playerSide(),accountLoadouts.get(scene.state.players[playerSide()].faction)??{}]]));}
async function refreshHostedCosmetics(){const request=++hostedCosmeticRequest,connection=onlineConnection,generation=replacementGeneration;if(!connection)return;try{const result=await cosmeticApi.matchCosmetics(connection.matchId);if(request!==hostedCosmeticRequest||connection!==onlineConnection||generation!==replacementGeneration||!scene)return;hostedLoadouts=new Map(result.players.filter(player=>scene!.state.players[player.side]?.faction===player.factionId).map(player=>[player.side,resolveCosmeticLoadout(player.factionId,player.loadout)]));applyCosmetics();}catch{if(request===hostedCosmeticRequest&&connection===onlineConnection&&generation===replacementGeneration){hostedLoadouts.clear();applyCosmetics();}}}
function accountChanged(account:Account|null){const id=account?.id??null;if(cosmeticAccountId===id)return;cosmeticAccountId=id;cosmeticAccountEpoch++;campaignHost.resetCampaignReward();accountLoadouts.clear();applyCosmetics();cosmetics.reset();if(id)void cosmetics.refresh();}
/** A new mission waits behind its briefing. Some are lost within seconds of the first tick. */
const awaitsBriefing=(state:GameState)=>state.time===0&&!!scenarioSessionForState(state);
function setModal(source:string,open:boolean){
 const wasOpen=!!openModals.size;
 if(open)openModals.add(source);else openModals.delete(source);
 sessionModal=!!openModals.size;
 if(sessionModal&&!wasOpen){modalScene=scene;pausedBeforeModal=scene?.paused??false;}
 if(scene){scene.inputBlocked=sessionModal||objectiveOpen;if(sessionModal)scene.paused=true;else if(wasOpen)scene.paused=replay?!replayPlaying:scene===modalScene?pausedBeforeModal:awaitsBriefing(scene.state);shell.update(scene.state,scene.selected,callbacks);}
 if(!sessionModal)modalScene=undefined;
}
function dispatchCommand(side:Side,command:Parameters<typeof issueCommand>[2]):boolean {
 if(!scene||scene.readOnly||replay||scene.photoMode||side!==playerSide()||scene.state.eliminated[side]||isGameOver(scene.state))return false;
 return onlineConnection?onlineConnection.dispatch(command):issueCommand(scene.state,side,command);
}
async function joinOnline(request:OnlineMatchRequest){
 const generation=++replacementGeneration;let latest:OnlineRenderState|undefined;
 onlineConnecting?.dispose();
 const connection=new OnlineMatchConnection({api:onlineApi,...request,
  onObservation:view=>{latest=observationToRenderState(view,request.role);if(onlineConnection===connection){onlineRender=latest;scene?.applyRemoteFrame(latest);}},
  onStatus:(_status,message)=>{if(onlineConnection===connection||onlineConnecting===connection)shell.notice(message);},
  onNotice:message=>{if(onlineConnection===connection||onlineConnecting===connection)shell.notice(message);}
 });
 onlineConnecting=connection;
 try {await connection.connect();await connection.waitForSnapshot(45000);if(generation!==replacementGeneration||!latest)throw new Error('Another match replaced this connection request.');campaignHost.clear();launch(latest.state,undefined,undefined,{connection,render:latest},generation);}
 catch(error){connection.dispose();if(onlineConnecting===connection)onlineConnecting=undefined;throw error;}
}
function retireGame(onDestroyed?:()=>void){
 resetCoach();
 scenarioOverlay?.destroy();scenarioOverlay=undefined;
 objectives.close();
 if(retiring){retiring.events.once('destroy',()=>onDestroyed?.());return;}
 if(!game){updatePackageBadge();syncReplayTimer();onDestroyed?.();return;}
 if(scene){scene.paused=true;scene.input.keyboard?.removeAllListeners('keydown');}
 const previous=game;game=undefined;scene=undefined;retiring=previous;
 updatePackageBadge();syncReplayTimer();
 previous.events.once('destroy',()=>{if(retiring===previous)retiring=undefined;onDestroyed?.();});
 previous.destroy(true);
}
function start(next:FactionId,nextOpponent:FactionId=opponent,mapSize:MapSize="medium",seed=4127){
 try {
  const custom=next.includes(':')||nextOpponent.includes(':');
  roster.setContent(modLibrary.bundle());
  const state=benchmark?createPerformanceGame():custom||roster.enabled?createMatch({...(custom||modLibrary.list().length?{content:modLibrary.bundle()}:{}),map:{seed,size:mapSize,biome:selectedBiome()},players:roster.getPlayers(next,nextOpponent,aiOptions.value),rules:roster.getRules()}):createGame(next,seed,nextOpponent,{mapSize,biome:selectedBiome(),ai:[{},aiOptions.value]});
  campaignHost.clear();replacementGeneration++;seedField.markPlayed();rematches.set(state,()=>start(next,nextOpponent,mapSize,seed));launch(state);
 }catch(error){if(roster.enabled)root.querySelector<HTMLDetailsElement>('.menu-advanced')!.open=true;shell.notice(error instanceof Error?error.message:'Cannot start this skirmish.');}
}
/** Launch an admitted editor mission through the normal application host. */
export function launchAuthoredScenario(definition:unknown,label?:string):GameState {
 const session=createScenario(definition);campaignHost.clear();replacementGeneration++;launch(session.state);
 shell.notice(label??session.definition.title);return session.state;
}
/** An online match does not disclose its seed, so `online` leaves it out. */
function loadingScene(state:GameState,side:Side,online:boolean){
 const place=state.scenario?.definition.title??`${state.mapSize[0].toUpperCase()}${state.mapSize.slice(1)} map${online?'':` · seed ${state.seed}`}`;
 return {opponents:state.players.map(player=>player.faction).filter((_,index)=>index!==side),place,keyFor:(action:string)=>callbacks.bindingLabel?.(action).replace('Period','. (period)').replace('Left Shift / Right Shift','Shift')};
}
/** The match was recorded in this page, so it needs no second verification before playback. */
function watchReplay(){
 if(!recorder||!scene)return;
 try {
  const perspective=playerSide(),player=new ReplayPlayer(recorder.export());
  replacementGeneration++;campaignHost.clear();replayPerspective=perspective;replayComplete=true;launch(player.state,undefined,player);
  playReplayWhenReady=true;
 }catch(error){shell.notice(error instanceof Error?error.message:'The replay could not be opened.');}
}
const launching=()=>!!(game||retiring)||!root.querySelector<HTMLElement>('.loading-battle')!.hidden;
function launch(state:GameState,history?:ReplayArchive,playback?:ReplayPlayer,remote?:{connection:OnlineMatchConnection;render:OnlineRenderState},generation=replacementGeneration,planningData?:SessionPlanning,inspectionReason?:string){
 if(generation!==replacementGeneration){remote?.connection.dispose();playback?.dispose();return;}
 if(game||retiring){retireGame(()=>launch(state,history,playback,remote,generation,planningData,inspectionReason));return;}
 artPrefetcher.stop();
 const human=state.controllers.findIndex(c=>c==='human'),external=state.controllers.findIndex(c=>c==='external');
 const side=(remote?remote.render.localSide:playback?replayPerspective:human>=0?human:external>=0?external:0) as Side;
 if(!engineRuntime){
  shell.showGame(state.players[side]?.faction??state.players[0].faction,loadingScene(state,side,!!remote));
  shell.setLoadingProgress(0,'Loading game engine…');
  void Promise.all([loadEngineRuntime(),prefetchManifest()]).then(()=>{
   if(generation!==replacementGeneration){remote?.connection.dispose();playback?.dispose();return;}
   launch(state,history,playback,remote,generation,planningData,inspectionReason);
  },()=>{
   remote?.connection.dispose();playback?.dispose();
   if(generation===replacementGeneration){shell.showMenu();shell.notice('Could not load the game engine. Check your connection and try again.');}
  });
  return;
 }
 const {Phaser,GameScene,project,ScenarioOverlay}=engineRuntime;
 if(onlineConnection!==remote?.connection){onlineConnection?.dispose();onlineConnection=remote?.connection;onlineRender=remote?.render;}
 if(remote&&onlineConnecting===remote.connection)onlineConnecting=undefined;
 panels?.tactics.close();panels?.faction.close();
 recorder?.dispose();replay?.dispose();replay=playback;recorder=playback||remote||inspectionReason?undefined:new MatchRecorder(state,history);
 faction=state.players[0].faction;opponent=state.players[1]?.faction??faction;lastAutosaveTime=state.time;autosaveFailure=false;
 replayPlaying=false;replayAccumulated=0;replayClock=performance.now();syncReplayTimer();
 shell.showGame(state.players[side]?.faction??faction,loadingScene(state,side,!!remote));
 shell.setLoadingProgress(0);
 if(benchmark){collector=new FrameCollector();benchmarkCentered=false;}
 // Phaser scales the canvas in CSS; use a physical-pixel game size and
 // matching camera zoom so high-DPI displays do not stretch a low-res buffer.
 renderDensity=Math.min(2,Math.max(1,window.devicePixelRatio||1));
 scene=new GameScene({state,controls,viewSide:side,readOnly:!!playback||!!inspectionReason||remote?.render.role==='spectator',simulationEnabled:!playback&&!remote&&!inspectionReason,remoteFrame:remote?.render,pixelDensity:renderDensity,prefetchedManifest,
  onCommand:(side,command)=>!sessionModal&&dispatchCommand(side,command),
  onSelection:ids=>{if(scene)shell.update(scene.state,ids,callbacks);},onNotice:text=>shell.notice(text),onLoadProgress:progress=>shell.setLoadingProgress(progress),onReady:()=>{shell.ready();if(briefing&&scene)shell.update(scene.state,scene.selected,callbacks);if(playReplayWhenReady){playReplayWhenReady=false;if(replay&&scene){replayPlaying=true;scene.paused=sessionModal;syncReplayTimer();shell.notice('Playing your battle from the start. Open Replay on the right to change speed or jump ahead.');}}if(scene&&scenarioSessionForState(scene.state))scenarioOverlay=new ScenarioOverlay(scene,project);if(inspectionReason)shell.notice(inspectionReason);},
  onStep:()=>{campaignHost.step();panels?.planning.update({blocked:planningBlocked()});maybeAutosave();},onPhotoMode:enabled=>{root.classList.toggle('photo-mode',enabled);photoControls.hidden=!enabled;campaignHost.update({photo:enabled});panels?.planning.update({blocked:planningBlocked()});},
  onPause:()=>{if(scene){if(replay){replayPlaying=!scene.paused;syncReplayTimer();}shell.update(scene.state,scene.selected,callbacks);}},onActionSlot:slot=>{shell.activateActionSlot(slot);},
  viewBounds:()=>{const b=shell.battlefieldBounds();return {top:b.top*renderDensity,bottom:b.bottom*renderDensity};}});
 const briefing=!remote&&awaitsBriefing(state);
 scene.inputBlocked=sessionModal||objectiveOpen;scene.paused=!!playback||!!inspectionReason||sessionModal||briefing;
 updatePackageBadge();
 hostedLoadouts=new Map();applyCosmetics();if(remote)void refreshHostedCosmetics();
 panels!.planning.reset(state);if(planningData&&!panels!.planning.restore(planningData,state))throw new Error('Saved construction planning could not be restored.');panels?.planning.update({blocked:planningBlocked()});
 game=new Phaser.Game({type:Phaser.AUTO,parent:'game-canvas',backgroundColor:'#14201e',roundPixels:false,transparent:false,scale:{mode:Phaser.Scale.FIT,width:Math.round(innerWidth*renderDensity),height:Math.round(innerHeight*renderDensity)},scene:[scene],render:{antialias:true,antialiasGL:renderDensity===1,pixelArt:false,smoothPixelArt:false,powerPreference:'high-performance'},fps:{target:144,smoothStep:false}});
 const currentGame=game,density=renderDensity;
 const resize=()=>{
  const camera=scene?.sys?.game===currentGame?scene.cameras?.main:undefined,width=camera?.width??0,height=camera?.height??0;
  currentGame.scale.setGameSize(Math.round(innerWidth*density),Math.round(innerHeight*density));
  // Keep the same ground in the middle of the window.
  if(camera)camera.setScroll(camera.scrollX+(width-camera.width)/2,camera.scrollY+(height-camera.height)/2);
 };
 window.addEventListener('resize',resize);
 currentGame.events.once(Phaser.Core.Events.DESTROY,()=>window.removeEventListener('resize',resize));
 if(benchmark){
  let lastSampleTs=-Infinity;
  const canvas=game.canvas;
  let canvasRect=canvas.getBoundingClientRect();
  const refreshRect=()=>{canvasRect=canvas.getBoundingClientRect();};
  const ro=typeof ResizeObserver!=='undefined'?new ResizeObserver(refreshRect):null;
  ro?.observe(canvas);
  window.addEventListener('resize',refreshRect);
  currentGame.events.once(Phaser.Core.Events.DESTROY,()=>{ro?.disconnect();window.removeEventListener('resize',refreshRect);});
  game.events.on('postrender',function sample(){
   if(!scene?.cameras?.main||game!==currentGame||scene.state.time<=0)return;
   if(!benchmarkCentered){scene.centerOn(PERFORMANCE_CENTER.x,PERFORMANCE_CENTER.y);benchmarkCentered=true;refreshRect();return;}
   const now=performance.now();if(now<=lastSampleTs)return;lastSampleTs=now;
   const camera=scene.cameras.main,view=camera.worldView;
   const gl=game.renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer?game.renderer.gl:null;
   const phase=collector.record(now,{
    units:countPerformanceUnits(scene.state,e=>view.contains(1600+(e.x-e.y)*32,80+(e.x+e.y)*16)),
    viewport:{width:innerWidth,height:innerHeight},canvas:{width:canvasRect.width,height:canvasRect.height},
    drawingBuffer:{width:gl?.drawingBufferWidth??canvas.width,height:gl?.drawingBufferHeight??canvas.height},
    devicePixelRatio,renderDensity,documentVisible:document.visibilityState==='visible',artLoaded:scene.artStatus.loaded&&scene.artStatus.renderedUnits===100,paused:scene.paused
   });
   if(phase==='complete'){currentGame.events.off('postrender',sample);scene.paused=true;}
  });
 }
 shell.update(state,[],callbacks);
}
function currentArchive():ReplayArchive {
 if(onlineConnection)throw new Error('Online replay exports are not available in this client yet.');
 if(replay)return replay.exportCurrent();
 if(!recorder||!scene)throw new Error('Start or load a match first.');
 return recorder.export();
}
function currentFile():SessionFile {
 if(!scene)throw new Error('Start or load a match first.');
 if(onlineConnection)throw new Error('Online matches are saved by the server. Local save exports are available for local matches.');
 return createSessionFile(scene.state,scene.readOnly&&!replay?undefined:currentArchive(),panels?.planning.snapshot()??undefined,campaignHost.snapshot());
}
function maybeAutosave(force=false){
 if(!scene||!recorder||replay||benchmark||autosaveFailure)return;
 try {
  const settings=saves.getAutosave();if(!settings.enabled||!force&&scene.state.time-lastAutosaveTime<settings.intervalSeconds)return;
  saves.save('Autosave',currentFile(),true);lastAutosaveTime=scene.state.time;
 }catch(error){autosaveFailure=true;shell.notice(`Autosave stopped: ${error instanceof Error?error.message:'storage is unavailable'}`);}
}
async function verifyArchive(archive:ReplayArchive):Promise<{player:ReplayPlayer;complete:boolean}> {
 const player=new ReplayPlayer(archive);
 try {while(!player.finished){player.advance(100);await new Promise<void>(resolve=>setTimeout(resolve,0));}player.archive.analysis=player.analysis;player.archive.technologies=player.technologyTimings;return {player,complete:isGameOver(player.state)};}
 finally {player.dispose();}
}
async function importReplay(input:unknown){
 const source=decodeReplay(input),request=++replacementGeneration,verified=await verifyArchive(source);
 if(request!==replacementGeneration)throw new Error('Another replay load replaced this request.');
 const player=verified.player.forkForSeek(source.initial.state.tick);
 campaignHost.clear();replayPerspective=0;replayComplete=verified.complete;launch(player.state,undefined,player);
}
async function installFile(input:unknown){
 const {file,state}=decodeSessionFile(input),request=++replacementGeneration;
 const oldHistory=file.replay&&!replayRulesCompatible(file.replay);
 if(file.replay&&!oldHistory)file.replay=(await verifyArchive(file.replay)).player.archive;
 if(request!==replacementGeneration)throw new Error('Another match load replaced this request.');
 const inspectionReason=campaignHost.install(file.scenarioProfile,state);
 launch(state,oldHistory?undefined:file.replay,undefined,undefined,request,file.planning,inspectionReason??undefined);
 if(oldHistory)shell.notice('Saved match loaded. Its replay uses older simulation rules; new replay history starts from this save.');
}
function analysisView(samples:AnalysisSample[],complete:boolean,timings:TechnologyTiming[]):SessionAnalysis {
 const technologies=timings.map(t=>({side:t.side,tick:t.tick,time:t.time,name:(()=>{try{return upgradeFor(scene!.state,t.side,t.upgrade as UpgradeId).name;}catch{return undefined;}})()??t.upgrade}));
 const player=(p:ArmySample)=>({wood:p.wood,ore:p.ore,crystal:p.crystal,army:p.units,losses:p.losses,gathered:p.gathered,buildings:p.buildings,armyValue:p.armyValue,buildingLosses:p.buildingLosses,lostValue:p.lostValue});
 return {complete,samples:samples.map<SessionAnalysis['samples'][number]>(s=>({tick:s.tick,time:s.time,players:s.players.map(player)})),technologies,playerNames:scene?.state.players.map((_p,side)=>factionFor(scene!.state,side as Side).name)};
}
function productionCommand(command:Parameters<typeof issueCommand>[2],expectedQueue?:string):boolean {
 if(!scene||replay||scene.photoMode)return false;
 if(expectedQueue!==undefined){if(!('id' in command))return false;const building=scene.state.entities.find(e=>e.id===command.id);if(!building||productionQueueKey(building)!==expectedQueue)return false;}
 const accepted=dispatchCommand(playerSide(),command);
 if(accepted)shell.update(scene.state,scene.selected,callbacks);return accepted;
}
const controlGroups=[...new Set(CONTROL_ACTIONS.map(action=>controlGroup(action.id)))];
const controlsByGroup=controlGroups.flatMap(group=>CONTROL_ACTIONS.filter(action=>controlGroup(action.id)===group));
const tools=mountSessionTools(root,{
 listSaves:()=>saves.list().map(s=>({id:s.id,name:s.name,savedAt:s.updatedAt,autosave:s.autosave})),
 save:name=>{saves.save(name,currentFile());},load:async id=>{await installFile(saves.load(id).file);},deleteSave:id=>saves.delete(id),
 importSave:installFile,exportSave:currentFile,
 getAutosave:()=>saves.getAutosave(),setAutosave:settings=>{saves.setAutosave(settings);autosaveFailure=false;lastAutosaveTime=scene?.state.time??0;},
 getReplay:()=>replay&&scene?{initialTick:replay.archive.initial.state.tick,tick:replay.state.tick,totalTicks:replay.archive.finalTick,playing:replayPlaying&&!replay.finished,speed:replaySpeed,perspective:replayPerspective,roster:scene.state.players.map((_p,id)=>({id:id as Side,name:factionFor(scene!.state,id as Side).name}))}:null,
 importReplay,
 exportReplay:()=>replay?.archive??currentArchive(),
 seekReplay:async tick=>{
  if(!replay||!scene)throw new Error('Import a replay first.');
  if(!Number.isSafeInteger(tick)||tick<replay.archive.initial.state.tick||tick>replay.archive.finalTick)throw new Error('Seek tick is outside this replay.');
  const target=replay,request=++replacementGeneration;replayPlaying=false;scene.paused=true;
  const candidate=target.forkForSeek(tick);
  try {while(candidate.state.tick<tick){candidate.advance(Math.min(100,tick-candidate.state.tick));await new Promise<void>(resolve=>setTimeout(resolve,0));if(request!==replacementGeneration)throw new Error('Replay seek was replaced by another request.');}}
  catch(error){candidate.dispose();throw error;}
  if(!scene||replay!==target){candidate.dispose();throw new Error('Replay is no longer active.');}
  target.dispose();replay=candidate;scene.restart(candidate.state);scene.paused=true;scene.inputBlocked=sessionModal||objectiveOpen;replayAccumulated=0;syncReplayTimer();
 },
 setReplayPlaying:playing=>{if(!replay||!scene)throw new Error('Import a replay first.');if(playing&&replay.finished)throw new Error('Seek to an earlier tick before playing.');replayPlaying=playing;scene.paused=sessionModal||!playing;replayClock=performance.now();syncReplayTimer();},
 setReplaySpeed:speed=>{if(![.25,.5,1,2,4].includes(speed))throw new Error('Unsupported playback speed.');replaySpeed=speed;},
 setReplayPerspective:side=>{if(!replay||!scene)throw new Error('Import a replay first.');replayPerspective=side;scene.viewSide=side;},
 getAnalysis:()=>{if(replay)return analysisView(replay.archive.analysis,replayComplete,replay.archive.technologies);if(!scene||!recorder||scene.state.winner===null&&!scene.state.draw)return null;return analysisView(recorder.analysis,true,recorder.technologyTimings);},
 train:(id,role,definitionId)=>productionCommand({type:'train',id,role,definitionId}),cancelTrain:(id,index,expected)=>productionCommand({type:'cancelTrain',id,index},expected),
 reorderTrain:(id,from,to,expected)=>productionCommand({type:'reorderTrain',id,from,to},expected),
 selectBuilding:id=>{scene?.selectEntities([id]);const building=scene?.state.entities.find(e=>e.id===id);if(building)scene?.centerOn(building.x,building.y);},
 getBindings:()=>controlsByGroup.map(a=>({action:a.id,label:a.label,group:controlGroup(a.id),key:controls.bindingsFor(a.id).map(displayBinding).join(' or ')})),
 getBindingProfiles:()=>controls.profiles,
 getEdgeScroll:()=>controls.edgeScroll,setEdgeScroll:enabled=>controls.setEdgeScroll(enabled),
 setBinding:(action,key)=>{const keys=key.split(/\s+or\s+/).map(parseDisplayedBinding);if(keys.some(k=>!k))throw new Error('Choose a valid key combination.');const result=controls.setBinding(action as ControlAction,keys as string[]);if(!result.ok)throw new Error(result.error);if(controls.persistenceError)throw new Error(controls.persistenceError);},
 saveBindingProfile:name=>{const result=controls.saveProfile(name);if(!result.ok)throw new Error(result.error);if(controls.persistenceError)throw new Error(controls.persistenceError);},
 loadBindingProfile:name=>controls.selectProfile(name),resetBindings:()=>controls.resetDefaults(),getGamepadHelp:()=>GAMEPAD_HELP,
 photoExitHint:()=>`Press ${controls.bindingsFor('cancel').map(displayBinding).join(' or ')||'Photo mode'} or Select / View to leave photo mode.`,
 bugReport:description=>{if(!scene)throw new Error('Start or load a match first.');return createBugReport(description,scene.state,currentArchive(),{renderDensity,viewport:{width:innerWidth,height:innerHeight},fps:game?.loop.actualFps,art:scene.artStatus,userAgent:navigator.userAgent},__OVF_BUILD_ID__,panels?.planning.snapshot()??undefined);},
 photo:()=>{if(scene)scene.setPhotoMode(!scene.photoMode);},
 onModal:open=>setModal('session',open)
});
const sessionToolbar=root.querySelector<HTMLElement>('.session-toolbar')!;
const displayLauncher=document.createElement('button');displayLauncher.type='button';displayLauncher.textContent='Display settings';displayLauncher.onclick=()=>shell.openDisplaySettings();sessionToolbar.append(displayLauncher);
const campaignHost=new ScenarioCampaignHost(root,sessionToolbar,{
 state:()=>scene?.state??null,launch:(session,reason)=>{replacementGeneration++;launch(session.state,undefined,undefined,undefined,replacementGeneration,undefined,reason);},
 menu:()=>{replacementGeneration++;closeOnline();recorder?.dispose();recorder=undefined;replay?.dispose();replay=undefined;retireGame(()=>shell.showMenu());seedField.offer();tools.update(null);},
 select:ids=>scene?.selectEntities(ids),center:(x,y)=>scene?.centerOn(x,y),notice:shell.notice,visibility:open=>setModal('campaign',open),inspection:()=>replay?'Replay inspection is read-only.':null,
 claimCampaignVictory:async(missionId,profile)=>{
  const accountId=cosmeticAccountId,epoch=cosmeticAccountEpoch;
  if(!accountId)throw new Error('Sign in through Online play before claiming campaign cosmetics.');
  await cosmeticApi.claimCampaignVictory(missionId,profile);
  if(accountId!==cosmeticAccountId||epoch!==cosmeticAccountEpoch)throw new Error('The account changed while claiming the campaign reward. Review your cosmetic unlocks before retrying.');
  await cosmetics.refresh();
  if(accountId!==cosmeticAccountId||epoch!==cosmeticAccountEpoch)throw new Error('The account changed while refreshing cosmetic unlocks.');
 },
});
const canSubmitObjectives=()=>!!scene&&!scene.paused&&!scene.readOnly&&!scene.photoMode&&!sessionModal&&!isGameOver(scene.state)&&!scene.state.eliminated[playerSide()];
const objectives=mountObjectivePanel(root,{toolbar:sessionToolbar,getState:()=>scene?.state,getObservation:()=>scene?.objectiveObservation,getClosedSummary:()=>!scene?null:scene.remote?scene.objectiveObservation:{rules:scene.state.rules,draft:scene.state.draft},getContent:()=>scene?.state.content,side:playerSide,blocked:()=>!!scene?.photoMode||sessionModal,onVisibility:open=>{objectiveOpen=open;if(scene)scene.inputBlocked=sessionModal||objectiveOpen;},canSubmit:canSubmitObjectives,submit:command=>canSubmitObjectives()&&dispatchCommand(playerSide(),command)});
const teamAiTools=mountTeamAITools(root,{toolbar:sessionToolbar,command:command=>!teamAiBlocked()&&dispatchCommand(playerSide(),command),notice:shell.notice,onVisibility:open=>setModal('team-ai',open)});
function hasOtherModal(source:string){return openModals.size>(openModals.has(source)?1:0);}
function teamAiBlocked(){return !scene||!!replay||scene.readOnly||scene.photoMode||scene.state.eliminated[playerSide()]||isGameOver(scene.state)||hasOtherModal('team-ai')||(scene.paused&&(!openModals.has('team-ai')||pausedBeforeModal));}
const cosmetics=mountCosmeticTools(root,{api:cosmeticApi,toolbar:sessionToolbar,isBlocked:()=>toolBlocked('cosmetics'),getFaction:()=>scene?.state.players[playerSide()].faction??menuFaction(),onVisibility:open=>setModal('cosmetics',open),onEquipment:(id,loadout,accountId)=>{if(accountId!==cosmeticAccountId)return;accountLoadouts.set(id,loadout);applyCosmetics();},onProfile:async(_profile,account)=>{if(account?.id===cosmeticAccountId)await refreshHostedCosmetics();}});
const panelError=(message:string)=>shell.notice(message);
const competitions=mountLazyPanel({toolbar:sessionToolbar,onError:panelError,
 launchers:[{label:'Competitions',className:'competition-open small-button',attributes:{'aria-expanded':'false'}}],
 mount:async toolbar=>(await import('./ui/CompetitionTools')).mountCompetitionTools(root,{toolbar,isBlocked:()=>toolBlocked('competition'),onJoinMatch:joinOnline,onVisibility:open=>setModal('competition',open)})
});
mountLazyPanel({toolbar:sessionToolbar,onError:panelError,
 launchers:[{label:'Online',className:'online-open small-button'}],
 mount:async toolbar=>(await import('./ui/OnlineLobby')).mountOnlineLobby(root,{api:onlineApi,toolbar,onJoinMatch:joinOnline,onVisibility:open=>setModal('online',open),onAccount:accountChanged,
  surrender:()=>{const connection=onlineConnection;return connection&&scene&&!scene.readOnly&&!scene.state.eliminated[playerSide()]&&!isGameOver(scene.state)?()=>{if(!connection.dispatch({type:'surrender'}))shell.notice('The surrender was not sent. Wait for the connection to return, then try again.');}:undefined;}})
});
const tournaments=mountLazyPanel({toolbar:sessionToolbar,onError:panelError,
 launchers:[{label:'Tournaments',attributes:{'data-tournament-tool':'dashboard','aria-haspopup':'dialog','aria-expanded':'false'}}],
 mount:async toolbar=>{
  const [{mountTournamentDashboard},{createTournamentDashboardSource}]=await Promise.all([import('./ui/TournamentDashboard'),import('./tournament/client')]);
  return mountTournamentDashboard(root,{source:createTournamentDashboardSource(),toolbar,onReplay:importReplay,onVisibility:open=>setModal('tournament',open)});
 }
});
const packageBadge=document.createElement('p');packageBadge.className='editor-package-badge';packageBadge.setAttribute('aria-label','Running community package');packageBadge.hidden=true;root.append(packageBadge);
function rememberPackage(state:GameState,identity:PackageIdentity){editedPackages.set(state,identity);updatePackageBadge();}
function updatePackageBadge(){const value=scene&&editedPackages.get(scene.state);const label=value?.label??'';if(packageBadge.textContent!==label)packageBadge.textContent=label;if(packageBadge.hidden!==!label)packageBadge.hidden=!label;}
function editorBlocked(source:string){return !!scene?.photoMode||hasOtherModal(source);}
const creators=mountLazyPanel({toolbar:sessionToolbar,onError:panelError,
 launchers:[{label:'Map and scenario editor',className:'editor-entry'},{label:'Community packages',className:'community-entry'}],
 mount:async toolbar=>(await import('./ui/CreatorPanels')).mountCreatorPanels(root,{
  toolbar,blocked:editorBlocked,onOpen:(panel,open)=>setModal(panel,open),
  localMods:()=>modLibrary.list().length?modLibrary.bundle():null,opponentAi:()=>aiOptions.value,
  launchMatch:(state,identity)=>{campaignHost.clear();rememberPackage(state,identity);replacementGeneration++;launch(state);},
  launchScenario:(definition,identity)=>rememberPackage(launchAuthoredScenario(definition,identity.label),identity)
 })
});

function tournamentBlocked(){return !!scene?.photoMode||hasOtherModal('tournament');}
function toolBlocked(source:string){return !!scene?.photoMode||hasOtherModal(source);}
let checkingAccount=false;async function refreshAccount(){if(checkingAccount)return;checkingAccount=true;const epoch=cosmeticAccountEpoch;try{const account=await onlineApi.session();if(epoch===cosmeticAccountEpoch)accountChanged(account);}catch{}finally{checkingAccount=false;}}
if(!benchmark)void refreshAccount();
function planningBlocked(){return !!scene?.photoMode||hasOtherModal('planning');}
function canEditPlanning(side:Side,context:PlanningEditContext){
 if(!scene||replay||onlineConnection||scene.readOnly||scene.photoMode||isGameOver(scene.state)||scene.state.eliminated[side]||side!==playerSide()||planningBlocked())return false;
 return context==='dialog'||!scene.paused&&!sessionModal;
}
let coachState:GameState|undefined,coachSide:Side=0,coachView=new PlayerView(0),coachObservedAt=-Infinity;
function resetCoach(){panels?.coach.update(null);coachState=undefined;coachObservedAt=-Infinity;}
function updateCoach(){
 if(!scene||benchmark||onlineConnection||replay||scene.readOnly||scene.state.controllers[playerSide()]!=='human'||isGameOver(scene.state)){
  if(coachState)resetCoach();return;
 }
 const state=scene.state,side=playerSide();
 if(coachState!==state||coachSide!==side){resetCoach();coachState=state;coachSide=side;coachView=new PlayerView(side);}
 if(state.time-coachObservedAt<1)return;
 coachObservedAt=state.time;panels?.coach.update(coachView.observe(state));
}
function economyBlocked(){return !!scene?.photoMode||hasOtherModal('economy');}
let economyResourceView=new PlayerView(0);
/** Panels that only make sense during a match arrive with the engine. */
function mountMatchPanels(module:typeof import('./ui/match-panels')){
 const tactics=module.mountTacticsTools(root,{toolbar:sessionToolbar,state:()=>scene?.state??null,selected:()=>scene?.selected??[],side:playerSide,enabled:()=>scene?.canIssueCommands??false,command:c=>scene?.command(c)??false});
 const faction=module.mountFactionTools(root,{toolbar:sessionToolbar,state:()=>scene?.state??null,selected:()=>scene?.selected??[],side:playerSide,enabled:()=>scene?.canIssueCommands??false,command:c=>scene?.command(c)??false,coreCommand:c=>scene?.command(c)??false});
 root.querySelector('[data-tactics-launch]')!.addEventListener('click',()=>faction.close());
 root.querySelector('[data-faction-launch]')!.addEventListener('click',()=>tactics.close());
 const planning=module.mountPlanningSession(root,{
  toolbar:sessionToolbar,
  getState:()=>scene?.state??null,getSide:playerSide,canEdit:canEditPlanning,
  dispatch:(side,command)=>!!scene&&!onlineConnection&&!replay&&issueCommand(scene.state,side,command),
  selectedWorkerIds:()=>scene?.selected??[],onVisibility:open=>setModal('planning',open),
  beginPlacement:(role,point,cancel)=>{const current=scene;if(!current)throw new Error('Start a match before planning construction.');return current.beginBlueprintPlacement(role,point,cancel);},
  setBlueprints:(items,side)=>scene?.setBlueprints(items,side)
 });
 const coach=module.mountPracticeCoach(root,{firstMatchGuide:()=>!scene?.state.scenario,focus:(ids,point)=>{
  if(!scene||onlineConnection||replay||sessionModal||scene.photoMode)return;
  const owned=ids.filter(id=>scene!.state.entities.some(entity=>entity.id===id&&entity.side===playerSide()&&entity.hp>0));
  scene.selectEntities(owned);if(point&&scene.cameras?.main)scene.centerOn(point.x,point.y);
 }});
 const economy=module.mountEconomyTools(root,{
  toolbar:sessionToolbar,
  getGame:()=>scene?.state??null,
  getView:()=>scene?onlineRender?.economy??observeEconomy(scene.state,playerSide(),{visible:(state,side,p)=>isVisible(state,side,p.x,p.y,p.level??0)}):null,
  knownResources:()=>{if(!scene)return [];if(onlineRender)return onlineRender.resourceMemory;if(economyResourceView.side!==playerSide())economyResourceView=new PlayerView(playerSide());return economyResourceView.resourcesFor(scene.state);},
  selectedIds:()=>scene?.selected??[],
  submit:command=>!economyBlocked()&&dispatchCommand(playerSide(),command),
  onModal:open=>setModal('economy',open)
 });
 return {tactics,faction,planning,coach,economy};
}
const photoControls=document.createElement('section');photoControls.className='photo-controls';photoControls.hidden=true;
const photoHint=document.createElement('span');photoHint.textContent='Photo mode · Pan and zoom to compose your image';
const photoCapture=document.createElement('button');photoCapture.textContent='Download photo';photoCapture.onclick=()=>{
 if(!game||!scene?.photoMode)return;
 game.renderer.snapshot(image=>{if(!(image instanceof HTMLImageElement))return;const link=document.createElement('a');link.href=image.src;link.download=`orcs-vs-fairies-${scene?.state.tick??0}.png`;link.click();});
};
const photoExit=document.createElement('button');photoExit.textContent='Exit photo mode';photoExit.onclick=()=>scene?.setPhotoMode(false);
photoControls.append(photoHint,photoCapture,photoExit);root.append(photoControls);
let replayTimer:ReturnType<typeof setInterval>|null=null;
function syncReplayTimer(){
 const want=!!(replay&&replayPlaying&&scene&&!replay.finished);
 if(want&&replayTimer===null){
  replayClock=performance.now();
  replayTimer=setInterval(()=>{
   const now=performance.now(),elapsed=Math.min(.25,(now-replayClock)/1000);replayClock=now;
   if(!replay||!scene||scene.paused||scene.photoMode||replay.finished){if(!replay||replay.finished)syncReplayTimer();return;}
   replayAccumulated+=elapsed*20*replaySpeed;const ticks=Math.floor(replayAccumulated);if(!ticks)return;
   try {const advanced=replay.advance(ticks);replayAccumulated-=advanced;scene.state=replay.state;if(replay.finished){scene.paused=true;replayPlaying=false;syncReplayTimer();shell.notice('The replay has ended. Open Replay to jump back, or choose Restart for a new skirmish.');}}
   catch(error){scene.paused=true;replayPlaying=false;syncReplayTimer();shell.notice(`Replay stopped: ${error instanceof Error?error.message:'playback failed'}`);}
  },16);
 }else if(!want&&replayTimer!==null){
  clearInterval(replayTimer);replayTimer=null;
 }
}
document.addEventListener('visibilitychange',()=>{if(document.hidden){if(benchmark)collector.noteHidden(performance.now());maybeAutosave(true);}else if(!benchmark&&!scene){void refreshAccount();}});
window.addEventListener('pagehide',()=>maybeAutosave(true));
const SURFACE_LEVELS=Object.freeze([{id:0,name:'Surface'}]);
const EMPTY_ALLIES=Object.freeze([]);
const EMPTY_DIRECTIVES=Object.freeze([]);
// Read-only diagnostics for repeatable performance and state inspection. Player actions stay in the UI.
const worldTools=mountWorldTools(root,{phase:()=>onlineRender?.worldPhase,state:()=>scene?.state,side:playerSide,level:()=>scene?.viewLevel??0,selected:()=>scene?.selected??[],canCommand:()=>!!scene&&scene.canIssueCommands,command:c=>scene?.command(c)??false,setLevel:level=>scene?.setViewLevel(level),select:ids=>scene?.selectEntities(ids),center:p=>scene?.centerOn(p.x,p.y),notice:shell.notice});
setInterval(()=>{
 if(document.hidden)return;
 if(scene)shell.update(scene.state,scene.selected,callbacks);
 const side=playerSide(),state=scene?.state;
 const teamBlocked=teamAiBlocked();
 let hasAlly=false;
 if(state&&!onlineRender){
  const myTeam=state.teams[side];
  for(let i=0;i<state.teams.length;i++)if(i!==side&&state.teams[i]===myTeam){hasAlly=true;break;}
 }
 if(state&&(hasAlly||onlineRender)){
  const view=onlineRender?onlineRender.alliedAi:alliedAiStatus(state,side);
  const destination=state.entities.find(e=>e.side===side&&e.hp>0&&scene!.selected.includes(e.id))??state.entities.find(e=>e.side===side&&e.role==='hq'&&e.hp>0);
  teamAiTools.update({side,allies:(view?.allies??[]).map(ally=>({side:ally.side,name:`Player ${ally.side+1} · ${factionFor(state,ally.side).name}`})),directives:view?.directives??[],width:state.width,height:state.height,levels:state.world?.levels.map(l=>({id:l.id,name:l.title}))??SURFACE_LEVELS,enabled:!teamBlocked,...(destination?{destination:{x:destination.x,y:destination.y,...(destination.level===undefined?{}:{level:destination.level})}}:{})},{blocked:teamBlocked});
 }else{
  teamAiTools.update({side,allies:EMPTY_ALLIES,directives:EMPTY_DIRECTIVES,width:state?.width??1,height:state?.height??1,levels:SURFACE_LEVELS,enabled:false},{blocked:teamBlocked});
 }
 tools.update(state??null,{side,paused:scene?.paused,replaySpectator:!!replay||!!scene?.readOnly,remoteMatch:!!onlineConnection});objectives.update();panels?.planning.update({blocked:planningBlocked()});tournaments.update({blocked:tournamentBlocked()});campaignHost.update({blocked:hasOtherModal('campaign'),photo:scene?.photoMode,polling:true});scenarioOverlay?.update(scene?scenarioSessionForState(scene.state):null,!!scene?.photoMode,scene?.viewLevel??0);competitions.update({blocked:toolBlocked('competition')});cosmetics.update({blocked:toolBlocked('cosmetics')});panels?.tactics.update();panels?.faction.update();updateCoach();panels?.economy.update({side,readOnly:!!replay||!!scene?.readOnly,blocked:economyBlocked()});worldTools.update();
},100);
Object.defineProperty(window,'rts',{get:()=>scene?.cameras?.main?{state:scene.state,cosmetics:scene.cosmeticStatus,get activeScenario(){const session=scenarioSessionForState(scene!.state);return session?structuredClone({definition:session.definition,runtime:session.runtime,simulationRevision:session.simulationRevision}):null;},viewLevel:scene.viewLevel,viewSide:scene.viewSide,readOnly:scene.readOnly,selected:[...scene.selected],art:scene.artStatus,fps:game?.loop.actualFps,paused:scene.paused,mode:onlineConnection?'online':replay?'replay':'local',simulationEnabled:scene.simulationEnabled,online:onlineConnection?{status:onlineConnection.status,role:onlineRender?.role,side:playerSide(),delayTicks:onlineConnection.connectionInfo?.delayTicks,pendingCommands:onlineConnection.pendingCommands,privateSides:[...(onlineRender?.privateSides??[])]}:null,camera:{x:scene.cameras.main.scrollX,y:scene.cameras.main.scrollY,zoom:scene.cameras.main.zoom,width:scene.cameras.main.width,height:scene.cameras.main.height}}:null});
Object.defineProperty(window,'editorDiagnostics',{value:()=>{
 if(!scene?.cameras?.main)return null;
 const state=scene.state,metadata=editedPackages.get(state),scenario=state.scenario;
 return {packageHash:metadata?.packageHash??'',worldHash:metadata?.worldHash??'',tick:state.tick,starts:structuredClone(state.starts),width:state.width,height:state.height,terrain:[...state.terrain],resources:structuredClone(state.resources),players:structuredClone(state.players),world:structuredClone(state.world),selected:[...scene.selected],viewLevel:scene.viewLevel,entities:structuredClone(state.entities),content:state.content?structuredClone(state.content):null,art:structuredClone(scene.artStatus),camera:{x:scene.cameras.main.scrollX,y:scene.cameras.main.scrollY,zoom:scene.cameras.main.zoom,width:scene.cameras.main.width,height:scene.cameras.main.height},scenario:scenario?{runtime:structuredClone(scenario.runtime),definition:structuredClone(scenario.definition),entities:structuredClone(state.entities)}:null};
},writable:false});
if(!benchmark&&new URLSearchParams(location.search).get('lab')!=='1')mountDeviceNotice(root);
if(location.pathname.endsWith('/editor.html'))void creators.open();
if(location.hostname==='127.0.0.1'&&new URLSearchParams(location.search).has('qa'))setInterval(()=>{
 if(!scene||!game)return;
 const s=scene.state;
 void fetch('/__qa',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({at:new Date().toISOString(),time:s.time,fps:game.loop.actualFps,viewport:{width:innerWidth,height:innerHeight},drawingBuffer:{width:game.canvas.width,height:game.canvas.height},renderDensity,art:scene.artStatus,audio:scene.audioStatus,camera:{x:scene.cameras.main.scrollX,y:scene.cameras.main.scrollY,zoom:scene.cameras.main.zoom},benchmark:benchmark?collector.summary():undefined,paused:scene.paused,mapSize:s.mapSize,seed:s.seed,draw:s.draw,winner:s.winner,selected:scene.selected,players:s.players,entities:s.entities.map(({path,...e})=>e),resources:s.resources,visible:s.visible.map(x=>x.size)})}).catch(()=>{});
},5000);
if(benchmark){
 const status=document.createElement('div');status.id='benchmark-status';status.style.cssText='position:fixed;top:90px;left:50%;transform:translateX(-50%);z-index:9999;background:#101c18;color:#eee;padding:12px;pointer-events:none';document.body.append(status);
 const statusTimer=setInterval(()=>{const r=collector.summary();status.textContent=`SYNTHETIC BENCHMARK · 100 units · ${r.phase} · ${r.averageFps?.toFixed(1)??'—'} FPS${r.phase==='complete'?(r.valid?' · valid sample':' · INVALID: '+r.invalidReasons.join('; ')):''}`;if(r.phase==='complete')clearInterval(statusTimer);},1000);
 start('orcs');
}

if(import.meta.env.DEV && !benchmark && location.hostname==='127.0.0.1' && new URLSearchParams(location.search).get('lab')==='1'){
  void launchDevelopmentMatch();
}else if(!benchmark){
  const warmRuntime=()=>{
    if(savesData())return;
    void loadEngineRuntime().then(warmArt,()=>{});
    for(const button of Array.from(root.querySelectorAll('[data-faction]')))button.addEventListener('click',queueArt);
    root.querySelector('#opponent')!.addEventListener('change',queueArt);
  };
  // Browsing the factions should not download every atlas on the way past.
  let artTimer:ReturnType<typeof setTimeout>|undefined;
  const queueArt=()=>{clearTimeout(artTimer);artTimer=setTimeout(warmArt,600);};
  const warmArt=async()=>{
    const manifest=await prefetchManifest();
    if(manifest&&!launching())artPrefetcher.request(battleArtUrls(manifest,[menuFaction(),menuOpponent()]));
  };
  const win=window as Window&{requestIdleCallback?:(cb:()=>void,opts?:{timeout:number})=>number};
  if(typeof win.requestIdleCallback==='function')win.requestIdleCallback(warmRuntime,{timeout:1500});
  else setTimeout(warmRuntime,800);
}

async function launchDevelopmentMatch(){
  const generation=++replacementGeneration;
  root.inert=true;
  try {
    const [{parseScenario,prepareTakeover}]=await Promise.all([import('./qa/scenario'),loadEngineRuntime(),prefetchManifest()]);
    const scenario=parseScenario(new URLSearchParams(location.search));
    shell.showGame(scenario.faction);
    const state=await prepareTakeover(scenario,()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve())));
    if(generation!==replacementGeneration)return;
    campaignHost.clear();
    launch(state);
    if(scene?.state===state){scene.paused=true;shell.update(state,scene.selected,callbacks);}
  } catch(error){
    console.error('Could not launch development scenario',error);
    if(generation===replacementGeneration)shell.showMenu();
  } finally {
    root.inert=false;
  }
}
