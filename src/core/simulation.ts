import { normalizeMatchRules, createDraft, applyDraftChoice, tickDraft, draftPlayers, definitionAllowed, validateDraftState } from './match-rules';
import { afterScenarioCommand, afterScenarioStep, isScenarioScriptedCommand, scenarioCommandPermitted, scenarioSessionForState, scenarioStateRulesCompatible } from './scenarios';
import { applyStandCommand, isStandCommand, standForbids, standThreat, standTowers } from './last-stand';
import { initializeObjectives, emptyObjectives, evaluateObjectives, collectRelic, dropRelic, objectiveAi } from './objectives';
import { ECONOMY_BUILDINGS, applyEconomyCommand, cancelEconomyTask, depositEconomyGather, economicState, economyEntityBusy, economyGatherDepot, economyGatherFactor, economyProductionFactor, economyResearchFactor, economyUnitDefinition, initializeEconomySites, onEconomyDeath, recordEconomyPaid, tickEconomy } from './economy';
import { isEconomyCommand } from './economy-validation';
import type { EconomyHooks } from './economy-types';
import { combatTargets, isBridgeTarget, isEntityTarget } from './combat-targets';
import type { CombatTarget } from './combat-targets';
import { ageCharge, canAmbush, canCaptureSiege, canObserveTacticalEntity, cavalryImpact, facingDamageFactor, formationDestination, initializeTactics, interceptDirectionalShield, isCrewless, rangedCoverFactor, recordTacticsDamage, recordTacticsDeath, refreshFormations, setFormation, tacticalUnitDef, TACTICS, updateCharge, updateSiegeCapture, updateTactics } from './tactics';
import { absorbFactionShield, factionArmorBonus, factionCanFire, factionDamageFactor, factionMovementFactor, factionSplashRadius, initializeFactionSystems, isFactionCommand, issueFactionCommand, recordFactionDamage, recordFactionDeath, stepFactionActor, stepFactionSystems } from './faction-systems';
import { factionSystemDefinition, TROPHY_STANDARD } from './faction-systems-content';
import type { FactionSystemHooks } from './faction-systems';
import { fitOffsets, groupOffsets, groupRadius, personalSpace } from './group-slots';
import { DIRECTIONS_24, DIRECTIONS_32, facing8, length2D } from './geometry';
import { commanderArtifact, creditCombat, dropArtifact, dropArtifacts, equipArtifact, promote, progressionStats, recordCombatExposure, recoverArtifact, stepVeterans, unequipArtifact } from './unit-progression';
import { commanderDied, engineerBuild, fieldRepair, heroRecruitmentReason, launchSpecialistShot, specialistShotReady, resolveSpecialistShots, runSpecialistAI, specialistAbility, stepSpecialists, updateBeacons } from './specialist-systems';
import { BaseLayout, isPocket } from './base-layout';
import { planWall } from './wall-line';
import type { WallPlan } from './wall-line';
import type { SpecialistHooks } from './specialist-systems';
import type { SpecialistSource } from './specialist-types';
import { aiProfile, DEFAULT_WORKERS, chooseAiRecruit, gentleSize, counterWeights, normalizeAiConfig, openingBuilding, rememberObservedUnits, shouldRetreat, skipsAiDecision } from './ai-policy';
import type { Drive, EnemyMemory, EnemyObservation } from './ai-policy';
import { buildingAgeRequired, canCompleteResearch, playerAge, researchRequirement, upgradeAppliesTo } from './progression';
import { isPlayerCommand } from './commands';
import { coordinateTeamAi, emptyTeamAiState, hasTeamAiMemory } from './team-ai';
import { mainBody, nextLeg, offCourse } from './army-march';
import { allyAttack, MAX_TEAM_MARCHES, startMarch, stepMarch } from './team-march';
import type { MarchHooks } from './team-march';
import { volley, militaryResearch, outpostDefense, trophyStandard, warChant } from './ai-tactics';
import type { TeamAiLaunch, TeamAiReport, TeamAiState } from './team-ai';
import { alliedAiObservation, applyAlliedPlayerCommand, processAllyDirectives } from './ally-directives';
import { ECONOMY, FACTIONS, SPECIALIST_TECH, UPGRADES } from './content';
import { availableBuildings, availableUnits, buildingFor, contentFactions, decodeContentBundle, factionFor, isNormalBuildingDefinition, queuedUnitFor, unitFor, upgradeFor } from './content-registry';
import { hasRoute, routeEnds, approachRoute, walkable, segmentWalkable, openDestination, route } from './navigation';
import { generateMatchMap, terrainAt, TERRAIN } from './maps';
import { notifyCommand, notifyStep } from './history-hooks';
import { validateCommand } from './commands';
import { BIOMES, elevationAt, fogKey, generatedMapFromWorld, generateWorldMap, highGroundDamageFactor, highGroundRangeBonus, highGroundSightBonus, initializeWorld, levelOf, sameLevel, setWorldTerrain, terrainLineOfSight, terrainLineOfSightCoords, terrainRevision } from './world-map';
import { beginNear, endNear, entitiesNear, noteMoved } from './near-index';
import { beginActiveIndex, bumpVisibilityRevision, endActiveIndex, getActiveIndex, getEntityById, getResourceById, indexSpawnedEntity } from './step-cache';
import { collapseBridge, issueWorldAction, processWorldAction, stepWorldActions } from './world-actions';
import { environmentalMovementFactor, environmentalSightFactor, issueEnvironmentCommand, projectileEnvironment, stepEnvironment, igniteWorldAt } from './environment';
import { defeatCreature, initializeWorldSites, issueNeutralWorldCommand, processNeutralOrder, relicBonus, stepNeutralWorld } from './neutral-world';
import type { NeutralCreature, WorldCommand } from './world-types';
import type { BuildingDef, BuildingRole, Command, Cost, Entity, FactionId, GameOptions, GameState, MatchConfig, ResourceNode, Side, UnitDef, UnitRole, UpgradeId, Vec } from './types';

const distance = (a:Vec,b:Vec) => sameLevel(a,b)?length2D(a.x-b.x,a.y-b.y):Infinity;
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n));
interface RetreatRecord { until:number; produced:number; afterId:number }
interface Runtime { teamAI:TeamAiState; aiBatchTurns:number; aiDecisionAt:number[]; aiDecisionTurns:number[]; knownEnemyUnits:EnemyMemory[]; retreating:Map<number,RetreatRecord>[]; producedFighters:number[]; stepping?:boolean; fog:number; ai:number; aiTurns:number; hits:{source:Pick<Entity,'id'|'side'> & Vec & {furyEligible?:boolean};target:CombatTarget;amount:number;crew?:boolean;ranged?:boolean;event:GameState['events'][number]}[]; routes:Map<number,{key:string;at:number}>; abilities:Map<number,number>; returning:Set<number>; queuedGather:Set<number>; aiWave:number[]; initialScoutDispatched:boolean[]; expansionScout:(number|null)[]; expansionScoutDispatched:boolean[]; knownEnemyBuildings:Map<number,Vec & {role:string}>[]; enemyStartCleared:boolean[]; clearedEnemyStarts:Set<Side>[]; searched:Set<number>[] }
/** The complete simulation memory that is not stored on GameState itself. */
export interface RuntimeSnapshot {
 teamAI?:TeamAiState;
 aiBatchTurns:number; aiDecisionAt:number[]; aiDecisionTurns:number[];
 knownEnemyUnits:[number,EnemyObservation][][]; retreating:[number,RetreatRecord][][]; producedFighters:number[];
 fog:number; ai:number; aiTurns:number;
 hits:{source:number;target:number;amount:number;event:number}[];
 routes:[number,{key:string;at:number}][];
 abilities:[number,number][]; returning:number[]; queuedGather:number[];
 aiWave:number[]; initialScoutDispatched:boolean[];
 expansionScout:(number|null)[]; expansionScoutDispatched:boolean[];
 knownEnemyBuildings:[number,Vec & {role:string}][][];
 enemyStartCleared:boolean[]; clearedEnemyStarts:Side[][]; searched:number[][];
}
const runtimes=new WeakMap<GameState,Runtime>();
// Reuse only within an AI batch, before movement, harvesting or fog can change.
const aiRecoveryScopes=new WeakMap<GameState,Map<Side,{key:string;value:boolean}>>();
function runtime(s:GameState):Runtime { let r=runtimes.get(s);if(!r){r={teamAI:emptyTeamAiState(),aiBatchTurns:0,aiDecisionAt:s.players.map(()=>0),aiDecisionTurns:s.players.map(()=>0),knownEnemyUnits:s.players.map(()=>new Map()),retreating:s.players.map(()=>new Map()),producedFighters:s.players.map(()=>0),fog:0,ai:0,aiTurns:0,hits:[],routes:new Map(),abilities:new Map(),returning:new Set(),queuedGather:new Set(),aiWave:s.players.map(()=>0),initialScoutDispatched:s.players.map(()=>false),expansionScout:s.players.map(()=>null),expansionScoutDispatched:s.players.map(()=>false),knownEnemyBuildings:s.players.map(()=>new Map()),enemyStartCleared:s.players.map(()=>false),clearedEnemyStarts:s.players.map(()=>new Set()),searched:s.players.map(()=>new Set())};runtimes.set(s,r);}return r; }
export function captureRuntime(s:GameState):RuntimeSnapshot {
 const r=runtime(s);
 return {...(hasTeamAiMemory(r.teamAI)?{teamAI:structuredClone(r.teamAI)}:{}),aiBatchTurns:r.aiBatchTurns,aiDecisionAt:[...r.aiDecisionAt],aiDecisionTurns:[...r.aiDecisionTurns],knownEnemyUnits:r.knownEnemyUnits.map(memory=>[...memory].map(([id,o])=>[id,{...o}])),retreating:r.retreating.map(memory=>[...memory].map(([id,o])=>[id,{...o}])),producedFighters:[...r.producedFighters],fog:r.fog,ai:r.ai,aiTurns:r.aiTurns,hits:r.hits.map(h=>({source:h.source.id,target:h.target.id,amount:h.amount,event:s.events.indexOf(h.event)})),routes:[...r.routes].map(([id,value])=>[id,{...value}]),abilities:[...r.abilities],returning:[...r.returning],queuedGather:[...r.queuedGather],aiWave:[...r.aiWave],initialScoutDispatched:[...r.initialScoutDispatched],expansionScout:[...r.expansionScout],expansionScoutDispatched:[...r.expansionScoutDispatched],knownEnemyBuildings:r.knownEnemyBuildings.map(memory=>[...memory].map(([id,p])=>[id,{...p}])),enemyStartCleared:[...r.enemyStartCleared],clearedEnemyStarts:r.clearedEnemyStarts.map(players=>[...players]),searched:r.searched.map(tiles=>[...tiles])};
}
/** Restore only a snapshot already validated by the save loader. */
export function restoreRuntime(s:GameState,r:RuntimeSnapshot):void {
 const entities=new Map(s.entities.map(e=>[e.id,e]));
 const hits=r.hits.map(h=>{const source=entities.get(h.source),target=entities.get(h.target),event=s.events[h.event];if(!source||!target||!event)throw new Error('Save runtime has an invalid hit reference.');return {source,target,amount:h.amount,event};});
 runtimes.set(s,{teamAI:r.teamAI?structuredClone(r.teamAI):emptyTeamAiState(),aiBatchTurns:r.aiBatchTurns,aiDecisionAt:[...r.aiDecisionAt],aiDecisionTurns:[...r.aiDecisionTurns],knownEnemyUnits:r.knownEnemyUnits.map(memory=>new Map(memory.map(([id,o])=>[id,{...o}]))),retreating:r.retreating.map(memory=>new Map(memory.map(([id,o])=>[id,{...o}]))),producedFighters:[...r.producedFighters],fog:r.fog,ai:r.ai,aiTurns:r.aiTurns,hits,routes:new Map(r.routes.map(([id,value])=>[id,{...value}])),abilities:new Map(r.abilities),returning:new Set(r.returning),queuedGather:new Set(r.queuedGather),aiWave:[...r.aiWave],initialScoutDispatched:[...r.initialScoutDispatched],expansionScout:[...r.expansionScout],expansionScoutDispatched:[...r.expansionScoutDispatched],knownEnemyBuildings:r.knownEnemyBuildings.map(memory=>new Map(memory.map(([id,p])=>[id,{...p}])) ),enemyStartCleared:[...r.enemyStartCleared],clearedEnemyStarts:r.clearedEnemyStarts.map(players=>new Set(players)),searched:r.searched.map(tiles=>new Set(tiles))});
}
export const MAX_ORDER_QUEUE=32;
const alive=(e:Entity)=>e.hp>0;
function unitDef(s:GameState,e:Entity):UnitDef{return unitFor(s,e);}
function buildingDef(s:GameState,e:Entity):BuildingDef{return buildingFor(s,e);}
function radius(s:GameState,e:Entity):number{return e.kind==='building'?buildingDef(s,e).size/2:0.3;}
function near(s:GameState,a:Entity,b:Entity|ResourceNode,range:number):boolean{return distance(a,b)<=range+('kind' in b&&b.kind==='building'?radius(s,b):0);}
function emit(s:GameState,type:GameState['events'][number]['type'],e:Vec & {side:Side;id?:number},target?:number,text?:string){const event:GameState['events'][number]={type,x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level}),side:e.side,target,text,source:e.id};s.events.push(event);return event;}
export function spawnEntity(s:GameState,side:Side,kind:Entity['kind'],role:UnitRole|BuildingRole,x:number,y:number,progress=1,definitionId?:string,level=0,definitionFaction?:FactionId):Entity{
 const subject={side,kind,role,definitionId,definitionFaction} as Entity,def=kind==='unit'?unitFor(s,subject):buildingFor(s,subject);
 const e:Entity={id:s.nextId++,side,kind,role,x,y,...(s.world||level?{level}:{}),hp:progress===1?def.hp:Math.max(1,def.hp*.1),maxHp:def.hp,order:{type:'idle'},cooldown:0,progress,queue:[],trainProgress:0,researchProgress:0,facing:2,animation:'idle',animTime:0,momentum:0,illusion:false,expires:0,carried:0,carriedKind:'wood',path:[]};if(s.content||definitionId)e.definitionId=def.id;if(definitionFaction)e.definitionFaction=definitionFaction;if(kind==='unit'&&(def as UnitDef).shield){e.maxShield=(def as UnitDef).shield;e.shield=e.maxShield;}if(kind==='unit')initializeTactics(s,e);s.entities.push(e);indexSpawnedEntity(s,e);return e;
}
export function spawnFactionDefinition(s:GameState,side:Side,definitionId:string,point:Vec,progress=1):Entity {
 const definition=factionSystemDefinition(definitionId);if(!definition)throw new Error('Unknown faction definition.');
 return spawnEntity(s,side,'trainTime' in definition?'unit':'building',definition.role,point.x,point.y,progress,definitionId,levelOf(point));
}
interface StepHooks {
 faction:FactionSystemHooks;
 specialist:SpecialistHooks;
 neutral:ReturnType<typeof createNeutralHooks>;
 worldAction:{attack:(actor:Entity,target:CombatTarget)=>void;range:(actor:Entity,target:CombatTarget)=>number;move:(actor:Entity,to:Vec,delta:number,reach:number)=>boolean;finish:(actor:Entity)=>void;interrupt:(actor:Entity)=>void;die:(actor:Entity,text?:string)=>void};
 environment:{interrupt:(actor:Entity)=>void;die:(actor:Entity,text?:string)=>void};
 bridgeCollapse:{move:(actor:Entity,to:Vec,dt:number,reach:number)=>boolean;finish:(actor:Entity)=>void;interrupt:(actor:Entity)=>void;die:(actor:Entity,text?:string)=>void};
 interrupt:(actor:Entity)=>void;
 objectives:{spawn:typeof spawnEntity;command:typeof issueCommand};
}
const stepHooksCache=new WeakMap<GameState,StepHooks>();
const EMPTY_ID_SET:ReadonlySet<number>=new Set();
function createNeutralHooks(s:GameState){return {
 attackStats:(e:Entity)=>{const def=unitDef(s,e);return {damage:def.damage*upgradeFactor(s,e,'damage')*progressionStats(s,e).damageFactor,range:weaponRange(s,e),cooldown:def.cooldown};},
 recruitCost:(side:Side,role:UnitRole)=>unitFor(s,side,role).cost,
 move:(actor:Entity|NeutralCreature,to:Vec,dt:number,reach:number)=>moveNeutral(s,actor,to,dt,reach),
 spawn:(side:Side,role:UnitRole,x:number,y:number,level:number)=>{const definition=unitFor(s,side,role);if(!definitionAllowed(s,side,definition.id))return undefined;const point=openDestination(s,{x,y,level},{x,y,level});if(!point)return undefined;return spawnEntity(s,side,'unit',role,point.x,point.y,1,definition.id,level);},
 hit:(source:Entity|NeutralCreature,target:Entity|NeutralCreature,_amount:number)=>{if('side' in source){damage(s,source,target);return;}if('side' in target)queueWeaponHit(s,{id:source.id,side:target.side,x:source.x,y:source.y,level:source.level},target,_amount,false);},
 attack:(source:Entity,target:NeutralCreature)=>damage(s,source,target),
 lineOfSight:(from:Vec,to:Vec)=>terrainLineOfSight(s,from,to),
};}
function stepHooksFor(s:GameState):StepHooks{
 let hooks=stepHooksCache.get(s);
 if(hooks)return hooks;
 const interrupt=(actor:Entity)=>interruptWorldOrder(s,actor);
 const dieHook=(actor:Entity,text?:string)=>die(s,actor,text);
 const finishHook=(actor:Entity)=>finishOrder(s,actor);
 const moveHook=(actor:Entity,to:Vec,delta:number,reach:number)=>move(s,actor,to,delta,reach);
 hooks={
  faction:{
   assignOrder:(e,order)=>interruptWorldOrder(s,e,order),
   recordPaid:(e,cost)=>recordEconomyPaid(s,e,cost),
   canPlace:(side,p,id)=>{const d=factionSystemDefinition(id);return !!d&&!('trainTime' in d)&&canPlace(s,side,d.role,p.x,p.y,id,levelOf(p))&&s.entities.filter(e=>alive(e)&&e.kind==='unit'&&sameLevel(e,p)&&isAllied(s,e.side,side)&&footprintOverlap(e,p.x,p.y,d.size)).every(()=>!!shovePoint(s,{side,role:d.role,definitionId:id},p.x,p.y,d.size,levelOf(p)));},
   spawnDefinition:(side,id,p,progress)=>{const d=factionSystemDefinition(id) as BuildingDef;if(progress===0)for(const e of s.entities.filter(e=>alive(e)&&e.kind==='unit'&&sameLevel(e,p)&&isAllied(s,e.side,side)&&footprintOverlap(e,p.x,p.y,d.size))){const point=shovePoint(s,{side,role:d.role,definitionId:id},p.x,p.y,d.size,levelOf(p))!;e.x=point.x;e.y=point.y;noteMoved(e);e.path=[];e.entrenchedAt=undefined;runtime(s).routes.delete(e.id);}return spawnFactionDefinition(s,side,id,p,progress);},
   move:moveHook,openDestination:(to,from)=>openDestination(s,to,from),
   terrainAt:p=>terrainAt(s,p.x,p.y,levelOf(p)),setTerrain:(p,kind)=>setWorldTerrain(s,p,kind)
  },
  specialist:{interrupt,recordPaid:(actor,cost)=>recordEconomyPaid(s,actor,cost),die:dieHook,spawn:(...args)=>spawnDefinition(s,...args),setTerrain:(point,kind)=>setWorldTerrain(s,point,kind),impactTargets:()=>combatTargets(s),targetDistance:(at,target)=>targetDistance(s,at,target),ignite:(point,source)=>{igniteWorldAt(s,point,source);},damage:(source,target,raw,options)=>{if(target.hp<=0)return;queueWeaponHit(s,source,target,raw,!!options?.ranged,false,!!options?.armorPiercing,!!options?.ranged);}},
  neutral:createNeutralHooks(s),
  worldAction:{attack:(actor,target)=>damage(s,actor,target),range:(actor,target)=>weaponRange(s,actor)*projectileEnvironment(s,actor,targetPoint(s,actor,target)).rangeFactor,move:moveHook,finish:finishHook,interrupt,die:dieHook},
  environment:{interrupt,die:dieHook},
  bridgeCollapse:{move:moveHook,finish:finishHook,interrupt,die:dieHook},
  interrupt,
  objectives:{spawn:spawnEntity,command:issueCommand},
 };
 stepHooksCache.set(s,hooks);
 return hooks;
}
function factionHooks(s:GameState):FactionSystemHooks{return stepHooksFor(s).faction;}
export function playerSides(s:GameState):Side[]{return s.players.map((_,i)=>i as Side);}
export function isAllied(s:GameState,a:Side,b:Side):boolean{return !!s.players[a]&&!!s.players[b]&&s.teams[a]===s.teams[b];}
export function isHostile(s:GameState,a:Side,b:Side):boolean{return !!s.players[a]&&!!s.players[b]&&s.teams[a]!==s.teams[b];}
function matchObject(value:unknown,allowed:string[],name:string):Record<string,unknown>{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).some(k=>!allowed.includes(k)))throw new Error(`Invalid ${name}.`);return value as Record<string,unknown>;
}
function matchNumber(value:unknown,min:number,max:number,name:string,integer=false):number{if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max||(integer&&!Number.isSafeInteger(value)))throw new Error(`Invalid ${name}.`);return value;}
export function createMatch(config:MatchConfig,options:{scenario?:boolean}={}):GameState{
 const c=matchObject(config,['schemaVersion','map','players','rules','content','draft'],'match configuration');if(c.schemaVersion!==undefined&&c.schemaVersion!==1)throw new Error('Unsupported match configuration version.');
 const content=c.content===undefined?undefined:decodeContentBundle(c.content),factions=contentFactions(content);
 const m=matchObject(c.map,['seed','size','biome','world'],'match map');const seed=matchNumber(m.seed,0,0xffffffff,'map seed',true),size=m.size===undefined?'medium':m.size;if(!['small','medium','large','huge'].includes(size as string))throw new Error('Invalid map size.');
 if(!Array.isArray(c.players)||c.players.length<1||c.players.length>8)throw new Error('A match requires 1 to 8 players.');
 for(let i=0;i<c.players.length;i++)if(!Object.hasOwn(c.players,i))throw new Error('Player slots cannot contain gaps.');
 const rules=normalizeMatchRules(c.rules===undefined?{}:c.rules,content);
 if(rules.mode==='scenario'&&!options.scenario)throw new Error('Scenario matches require a bound scenario definition.');
 const slots=new Set<number>(),teams:Side[]=[],incomeFactors:number[]=[],populationLimits:number[]=[];
 const definitions=c.players.map((value,i)=>{
  const p=matchObject(value,['id','teamId','factionId','controller','startingSlot','handicap','ai'],'player');if(p.id!==i)throw new Error('Player IDs must be ordered contiguous slots starting at zero.');
  teams.push(matchNumber(p.teamId,0,7,'team',true) as Side);if(typeof p.factionId!=='string'||!Object.hasOwn(factions,p.factionId))throw new Error('Unknown faction.');if(!['human','ai','external'].includes(p.controller as string))throw new Error('Unknown controller.');
  const slot=matchNumber(p.startingSlot===undefined?i:p.startingSlot,0,c.players instanceof Array?c.players.length-1:0,'starting slot',true);if(slots.has(slot))throw new Error('Starting slots must be unique.');slots.add(slot);
  const h=p.handicap===undefined?{}:matchObject(p.handicap,['startingResources','incomeFactor','populationCap'],'handicap');
  const resources=h.startingResources===undefined?rules.startingResources:matchObject(h.startingResources,['wood','ore','crystal'],'starting resources');
  const wood=matchNumber(resources.wood,0,1e9,'starting wood'),ore=matchNumber(resources.ore,0,1e9,'starting ore'),crystal=matchNumber(resources.crystal,0,1e9,'starting crystal');
  incomeFactors.push(matchNumber(h.incomeFactor===undefined?1:h.incomeFactor,0,10,'income factor'));populationLimits.push(matchNumber(h.populationCap===undefined?100:h.populationCap,1,500,'population cap',true));
  return {faction:p.factionId as FactionId,controller:p.controller as GameState['controllers'][number],slot,wood,ore,crystal,ai:normalizeAiConfig(p.ai as Parameters<typeof normalizeAiConfig>[0])};
 });
 const age=rules.startingAge;
 if(m.biome!==undefined&&!BIOMES.includes(m.biome as typeof BIOMES[number]))throw new Error('Unknown biome.');
 const packageMap=m.world as import('./world-types').WorldMapData|undefined??(m.biome===undefined?undefined:generateWorldMap(seed,size as GameState['mapSize'],definitions.length,m.biome as typeof BIOMES[number]));
 const map=packageMap?generatedMapFromWorld(packageMap,definitions.length,options):generateMatchMap(seed,size as GameState['mapSize'],definitions.length);
 if(packageMap&&packageMap.seed!==seed)throw new Error('Map package seed must match the match configuration.');
 const s:GameState={rules,draft:c.draft===undefined?createDraft(config.players,rules,content):validateDraftState(c.draft,config.players,rules,content),objectives:emptyObjectives(map),controllers:definitions.map(p=>p.controller),aiConfigs:definitions.map(p=>p.ai),teams,incomeFactors,populationLimits,sharedVision:rules.sharedVision!==false,eliminated:definitions.map(()=>false),winningTeam:null,mapSize:map.size,mapVersion:map.version,terrain:map.terrain,starts:definitions.map(p=>({...map.starts[p.slot]})),draw:false,tick:0,corpses:[],time:0,seed,width:map.width,height:map.height,entities:[],resources:[],players:definitions.map(p=>({faction:p.faction,wood:p.wood,ore:p.ore,crystal:p.crystal,population:0,cap:12,upgrades:age===3?['town-age','citadel-age']:age===2?['town-age']:[]})),winner:null,events:[],explored:definitions.map(()=>new Set()),visible:definitions.map(()=>new Set()),nextId:1};
 s.friendlyFire=rules.friendlyFire!==false;s.projectiles=[];initializeFactionSystems(s);
 if(content)s.content=content;
 if(packageMap)initializeWorld(s,packageMap,m.biome as typeof BIOMES[number]??'temperate');
 if(!options.scenario)for(const side of playerSides(s)){const {x,y}=s.starts[side],level=levelOf(s.starts[side]),dir=y<s.height/2?1:-1;spawnEntity(s,side,'building','hq',x,y,1,undefined,level);for(let i=0;i<5;i++)spawnEntity(s,side,'unit','worker',x+(-2+i*.85)*dir,y+3*dir,1,undefined,level);const starter=availableUnits(s,side).find(unit=>unit.role!=='worker'&&!rules.disabledDefinitionIds.includes(unit.id));if(starter)spawnEntity(s,side,'unit',starter.role,x+3*dir,y+dir,1,starter.id.includes(':')?starter.id:undefined,level);}
 for(const resource of map.resources)s.resources.push({...resource,id:s.nextId++});initializeWorldSites(s);if(!options.scenario)initializeEconomySites(s,s.world?.sites.filter(site=>site.kind==='village'));initializeObjectives(s,{spawn:spawnEntity});if(s.rules.draft.enabled&&s.draft.status==='complete')finalizeDraft(s);refreshVisibility(s);updatePopulation(s);return s;
}
function finalizeDraft(s:GameState):void {
 // The standard one-soldier starting army uses the first drafted combat unit.
 for(const side of playerSides(s)){
  const available=availableUnits(s,side),picked=s.draft.picks[side].map(id=>available.find(u=>u.id===id)).find(u=>u&&u.role!=='worker');
  if(!picked)throw new Error('Completed draft requires a combat unit for every player.');
  const starters=s.entities.filter(e=>e.side===side&&e.kind==='unit'&&e.role!=='worker'&&e.hp>0);
  for(const unit of starters){s.entities=s.entities.filter(e=>e!==unit);spawnEntity(s,side,'unit',picked.role,unit.x,unit.y,1,picked.id,levelOf(unit));}
 }
 if(s.rules.mode==='survival')s.objectives.survival.nextWaveTick=s.tick+s.rules.survival.intervalTicks;
 updatePopulation(s);
}
export function createGame(faction:FactionId,seed=1977,opponent:FactionId=faction==='orcs'?'fairies':'orcs',options:GameOptions={}):GameState{
 const controllers=options.controllers??['human','ai'];return createMatch({map:{seed,size:options.mapSize??'medium',...(options.biome?{biome:options.biome}:{}),...(options.world?{world:options.world}:{})},players:[{id:0,teamId:0,factionId:faction,controller:controllers[0],ai:options.ai?.[0]},{id:1,teamId:1,factionId:opponent,controller:controllers[1],ai:options.ai?.[1]}]});
}
export function isGameOver(s:GameState):boolean{return s.winner!==null||s.draw;}
export function isVisible(s:GameState,side:Side,x:number,y:number,level=0):boolean{return x>=0&&y>=0&&x<s.width&&y<s.height&&!!s.visible[side]?.has((level*s.height+Math.floor(y))*s.width+Math.floor(x));}
interface VisibilityEntry {x:number;y:number;level:number;sight:number;losHash:number;width:number;height:number;tiles:Int32Array}
const visibilityTileCaches=new WeakMap<GameState,Map<number,VisibilityEntry>>();
function worldLevelLosHash(s:GameState,level:number):number{
 const layer=s.world?.levels[level];
 if(!layer)return 0;
 const terr=layer.terrain,elev=layer.elevation,len=terr.length;
 let h=2166136261^len;
 for(let i=0;i<len;i++){
  const v=(terr[i]==='rock'?4:0)|(elev[i]&3);
  if(v){h^=(i<<3)|v;h=Math.imul(h,16777619);}
 }
 return h>>>0;
}
/** Every tile in any of the sets once, in first-seen order. The buffer holds one entry per tile. */
function unionTiles(sets:readonly Iterable<number>[],buffer:Uint8Array):number[]{
 const tiles:number[]=[];buffer.fill(0);
 for(const set of sets)for(const tile of set)if(!buffer[tile]){buffer[tile]=1;tiles.push(tile);}
 return tiles;
}
/**
 * The explored sets as the last refresh left them, with one entry per tile, which is cheaper to ask than the set.
 * Sets of one group hold the same ground.
 */
const exploredGround=new WeakMap<Set<number>,{size:number;group:object;tiles:Uint8Array}>();
/** One entry per tile, not zero where the player has explored. Do not change it. */
function exploredTiles(s:GameState,side:Side):Uint8Array {
 const set=s.explored[side],known=exploredGround.get(set);if(known?.size===set.size)return known.tiles;
 const tiles=new Uint8Array(s.width*s.height*(s.world?.levels.length??1));for(const tile of set)tiles[tile]=1;return tiles;
}
/** Allies who share vision see the same tiles, so they share one set. */
function fillVisible(sets:Set<number>[],members:readonly Side[],tiles:readonly number[]):void{
 const first=members[0];let set=sets[first];
 for(let side=0;side<first;side++)if(sets[side]===set){set=new Set();break;}
 set.clear();for(let i=0;i<tiles.length;i++)set.add(tiles[i]);
 for(const side of members)sets[side]=set;
}
export function refreshVisibility(s:GameState):void{
 updateBeacons(s,false);
 const visSets=s.visible,expSets=s.explored,playerCount=s.players.length;
 let tileCache=visibilityTileCaches.get(s);
 if(!tileCache){tileCache=new Map();visibilityTileCaches.set(s,tileCache);}
 const sw=s.width,sh=s.height,area=sw*sh,hasWorld=!!s.world;
 const seenBy=new Uint8Array(area*(s.world?.levels.length??1)); // One bit per side.
 // The tiles each side sees, in the order they are found. Saves keep the order of the sets, so it must not change.
 const found:number[][]=visSets.map(()=>[]);
 let levelHashes:number[]|undefined;
 if(hasWorld){
  const lvls=s.world!.levels;
  levelHashes=new Array(lvls.length);
  for(let l=0;l<lvls.length;l++)levelHashes[l]=worldLevelLosHash(s,l);
 }
 const entities=s.entities,teams=s.teams;
 for(let i=0;i<entities.length;i++){
  const e=entities[i];
  if(e.hp<=0)continue;
  let baseSight:number;
  if(e.kind==='building'){
   const bdef=buildingDef(s,e);
   if(bdef.tags?.includes('beacon')&&!e.beacon?.connected)continue;
   baseSight=bdef.sight;
  }else{
   baseSight=unitDef(s,e).sight;
  }
  const sight=(baseSight+(hasWorld?highGroundSightBonus(s,e):0))*environmentalSightFactor(s,e);
  const side=e.side,level=e.level??0,ex=e.x,ey=e.y;
  const losHash=levelHashes?(levelHashes[level]??0):0;
  let entry=tileCache.get(e.id);
  let tiles:Int32Array;
  if(entry&&entry.x===ex&&entry.y===ey&&entry.level===level&&entry.sight===sight&&entry.width===sw&&entry.height===sh&&entry.losHash===losHash){
   tiles=entry.tiles;
  }else{
   const y0=Math.max(0,Math.floor(ey-sight)),y1=Math.min(sh-1,Math.ceil(ey+sight));
   const x0=Math.max(0,Math.floor(ex-sight)),x1=Math.min(sw-1,Math.ceil(ex+sight));
   const levelOff=level*area;
   const buf:number[]=[];
   for(let y=y0;y<=y1;y++){
    const dy=y+.5-ey;
    if(Math.abs(dy)>sight)continue;
    const rowOff=levelOff+y*sw;
    for(let x=x0;x<=x1;x++){
     const dx=x+.5-ex;
     if(length2D(dx,dy)<=sight&&(!hasWorld||terrainLineOfSightCoords(s,ex,ey,x+.5,y+.5,level))){
      buf.push(rowOff+x);
     }
    }
   }
   tiles=Int32Array.from(buf);
   tileCache.set(e.id,{x:ex,y:ey,level,sight,losHash,width:sw,height:sh,tiles});
  }
  if(e.beacon?.connected){
   const team=teams[side];
   for(let k=0;k<tiles.length;k++){
    const key=tiles[k];
    for(let other=0;other<playerCount;other++){
     if(teams[other]===team&&!(seenBy[key]&(1<<other))){seenBy[key]|=1<<other;found[other].push(key);}
    }
   }
  }else{
   // Neighbouring units see mostly the same tiles. Take each tile once per side.
   const own=found[side],bit=1<<side;
   for(let k=0;k<tiles.length;k++){
    const key=tiles[k];
    if(seenBy[key]&bit)continue;
    seenBy[key]|=bit;own.push(key);
   }
  }
 }
 if(tileCache.size>entities.length*2+64){
  const liveIds=new Set<number>();
  for(let i=0;i<entities.length;i++)if(entities[i].hp>0)liveIds.add(entities[i].id);
  for(const id of tileCache.keys())if(!liveIds.has(id))tileCache.delete(id);
 }
 // Most tiles were explored before, so collect the few that were not.
 const ground=expSets.map(set=>{
  const known=exploredGround.get(set);if(known?.size===set.size&&known.tiles.length===seenBy.length)return known;
  const tiles=new Uint8Array(seenBy.length);for(const tile of set)tiles[tile]=1;
  const read={size:set.size,group:{},tiles};exploredGround.set(set,read);return read;
 });
 const explore=(side:number,tile:number)=>{const {tiles}=ground[side];if(tiles[tile])return false;tiles[tile]=1;expSets[side].add(tile);return true;};
 const discovered=found.map((tiles,side)=>{const added:number[]=[];for(let k=0;k<tiles.length;k++)if(explore(side,tiles[k]))added.push(tiles[k]);return added;});
 const seenTeams=new Set<number>();
 for(let i=0;i<playerCount;i++){
  const team=teams[i],members:Side[]=[];
  if(seenTeams.has(team))continue;
  if(s.sharedVision){seenTeams.add(team);for(let side=i;side<playerCount;side++)if(teams[side]===team)members.push(side as Side);}
  if(members.length<=1){fillVisible(visSets,[i as Side],found[i]);ground[i].group={};continue;}
  fillVisible(visSets,members,unionTiles(members.map(side=>found[side]),seenBy));
  // Allies who already knew the same ground only need each other's discoveries.
  if(members.every(side=>ground[side].group===ground[i].group)){
   for(const side of members)for(const ally of members)if(ally!==side)for(const tile of discovered[ally])explore(side,tile);
  }else{
   const explored=unionTiles(members.map(side=>expSets[side]),seenBy),group={};
   for(const side of members){
    if(expSets[side].size<explored.length)for(const tile of explored)explore(side,tile);
    ground[side].group=group;
   }
  }
 }
 for(let side=0;side<playerCount;side++)ground[side].size=expSets[side].size;
 bumpVisibilityRevision(s);
}
function updatePopulation(s:GameState):void{
 const n=s.players.length;
 for(let side=0;side<n;side++){s.players[side].population=0;s.players[side].cap=0;}
 const entities=s.entities;
 for(let i=0;i<entities.length;i++){
  const e=entities[i];
  if(e.hp<=0||e.tactics?.siegeCrew?.uncrewed)continue;
  if(e.kind==='unit'){
   if(!e.illusion)s.players[e.side].population++;
  }else if(e.progress===1){
   if(e.role==='hq')s.players[e.side].cap+=12;
   else if(e.role==='depot'&&e.definitionId!==TROPHY_STANDARD.id)s.players[e.side].cap+=10;
  }
 }
 for(let side=0;side<n;side++)if(s.players[side].cap>s.populationLimits[side])s.players[side].cap=s.populationLimits[side];
}
function reserved(s:GameState,side:Side):number{return s.entities.filter(e=>e.side===side&&alive(e)).reduce((v,e)=>v+e.queue.length,0)+(economicState(s)?.recruits.filter(r=>r.side===side).length??0);}
function footprintOverlap(e:Entity,x:number,y:number,size:number):boolean{return Math.abs(e.x-x)<size/2+.35&&Math.abs(e.y-y)<size/2+.35;}
/** The bases of a map are turned towards each other. Fixed orders of directions turn with them, so no corner has the better one. */
const turnOf=(s:GameState,side:Side):1|-1=>s.starts[side].y<s.height/2?1:-1;
function shovePoint(s:GameState,site:Pick<Entity,'side'|'role'|'definitionId'>,x:number,y:number,size:number,level=0):Vec|undefined{
 // Judge pockets as if the building already stood, so nobody is pushed into the gap it closes.
 const built={...s,entities:[...s.entities,{...site,id:-1,kind:'building',hp:1,x,y,level} as Entity]};const turn=turnOf(s,site.side);let fallback:Vec|undefined;
 // The building is not spawned yet; exclude its collision box, including navigation's .27 unit clearance.
 for(let ring=size/2+1;ring<size/2+5;ring+=.5)for(const [dx,dy] of DIRECTIONS_32){const px=x+dx*ring*turn,py=y+dy*ring*turn;if((Math.abs(px-x)>=size/2+.27||Math.abs(py-y)>=size/2+.27)&&walkable(s,px,py,level)){const point={x:px,y:py,...(level?{level}:{})};fallback??=point;if(!isPocket(built,point,site.side))return point;}}
 return fallback;
}
function rallyWalkable(s:GameState,side:Side,x:number,y:number,level=0):boolean{
 const fogged=new Set<Entity>();for(const e of s.entities)if(e.kind==='building'&&alive(e)&&isHostile(s,e.side,side)&&!isVisible(s,side,e.x,e.y,levelOf(e)))fogged.add(e);
 if(!fogged.size)return walkable(s,x,y,level,side);
 return walkable({...s,entities:s.entities.filter(e=>!fogged.has(e))},x,y,level,side);
}
const RALLY_DEPOSIT_REACH=1.3,RETALIATE_SECONDS=3,DEPOT_GATHER_RADIUS=8;
/** Live deposits the owner can currently see, nearest first with a stable tie-break. */
function visibleDeposit(s:GameState,side:Side,at:Vec,reach:number,kind?:ResourceNode['kind']):ResourceNode|undefined{
 let best:ResourceNode|undefined,bestDistance=Infinity;
 for(const node of s.resources){
  if(node.amount<=0||kind&&node.kind!==kind||!sameLevel(node,at)||!isVisible(s,side,node.x,node.y,levelOf(node)))continue;
  const d=distance(node,at);if(d<=reach&&d<bestDistance){best=node;bestDistance=d;}
 }
 return best;
}
/** Destination choices exposed in owned orders use only permitted obstacles. */
function observedCommandState(s:GameState,side:Side):GameState{
 return {...s,entities:s.entities.filter(e=>canObserveTacticalEntity(s,side,e)),resources:s.resources.filter(r=>isVisible(s,side,r.x,r.y,levelOf(r)))};
}
function commandDestination(s:GameState,side:Side,to:Vec,from:Vec,observed?:GameState):Vec|undefined{
 return openDestination(observed??observedCommandState(s,side),to,from,side);
}
function movementOrder(s:GameState,e:Entity,order:Vec,dt:number,reach:number):boolean{
 // Keep pathfinding against physical obstacles private; an unseen obstacle must
 // not change the destination visible in the accepted command.
 const destination=openDestination(s,order,e,e.side);return destination?move(s,e,destination,dt,reach):false;
}
function refundCost(s:GameState,side:Side,role:UnitRole,id?:string,paid?:Cost):void{const cost=paid??unitFor(s,side,role,id).cost,p=s.players[side];p.wood+=cost.wood;p.ore+=cost.ore;p.crystal+=cost.crystal;}
function refundQueue(s:GameState,e:Entity):void{if(!e.queue.length)return;for(const [index,role] of e.queue.entries())refundCost(s,e.side,role,e.queueDefinitionIds?.[index],e.queuePaidCosts?.[index]);e.queue=[];delete e.queueDefinitionIds;delete e.queuePaidCosts;e.trainProgress=0;}
/** A gate takes the place of the player's own finished wall segments under it. */
const givesWay=(e:Entity,side:Side,role:BuildingRole,x:number,y:number,size:number)=>role==='gate'&&e.role==='wall'&&e.side===side&&e.progress===1&&Math.abs(e.x-x)<size/2&&Math.abs(e.y-y)<size/2;
export function canPlace(s:GameState,side:Side,role:BuildingRole,x:number,y:number,definitionId?:string,level=0):boolean{
 if(!s.players[side]||(level!==0&&!s.world?.levels[level]))return false;const def=definitionId?definitionId.startsWith('economy:')?Object.values(ECONOMY_BUILDINGS).find(d=>d.id===definitionId&&d.role===role):availableBuildings(s,side).find(d=>d.id===definitionId&&d.role===role):factionFor(s,side).buildings[role];if(!def||def.role!==role||playerAge(s.players[side])<buildingAgeRequired(def)||!Number.isFinite(x)||!Number.isFinite(y))return false;const r=def.size/2;if(x-r<.5||y-r<.5||x+r>s.width-.5||y+r>s.height-.5)return false;
 for(const dx of [-r,0,r])for(const dy of [-r,0,r])if(!isVisible(s,side,x+dx,y+dy,level))return false;
 for(let ty=Math.floor(y-r);ty<Math.ceil(y+r);ty++)for(let tx=Math.floor(x-r);tx<Math.ceil(x+r);tx++)if(!TERRAIN[terrainAt(s,tx+.5,ty+.5,level)].buildable)return false;
 if(s.entities.some(e=>alive(e)&&levelOf(e)===level&&e.kind==='building'&&!givesWay(e,side,role,x,y,def.size)&&Math.abs(e.x-x)<radius(s,e)+r+(['wall','gate'].includes(role)&&['wall','gate'].includes(e.role)?0:.4)&&Math.abs(e.y-y)<radius(s,e)+r+(['wall','gate'].includes(role)&&['wall','gate'].includes(e.role)?0:.4)))return false;
 if(s.entities.some(e=>alive(e)&&levelOf(e)===level&&e.kind==='unit'&&isHostile(s,e.side,side)&&footprintOverlap(e,x,y,def.size)))return false;
 if(s.resources.some(e=>e.amount>0&&levelOf(e)===level&&Math.abs(e.x-x)<r+.8&&Math.abs(e.y-y)<r+.8))return false;return true;
}
function invalidateNavigation(s:GameState,e:Entity):void{e.path=[];e.entrenchedAt=undefined;runtime(s).routes.delete(e.id);}
function assign(s:GameState,e:Entity,order:Entity['order']):void{cancelEconomyTask(s,e.id);if(e.factionState){delete e.factionState.tunnel;delete e.factionState.corpseOrder;}if(e.siegeMode?.deployed&&(order.type==='move'||order.type==='attackMove'))e.siegeMode.deployed=false;if(order.type!=='hold')e.entrenchedAt=undefined;e.order=order;e.path=[];runtime(s).routes.delete(e.id);runtime(s).returning.delete(e.id);runtime(s).queuedGather.delete(e.id);}
function interruptWorldOrder(s:GameState,e:Entity,order:Entity['order']={type:'idle'}):void {if(e.hp<=0)onEconomyDeath(s,e,economyHooks);delete e.orderQueue;e.entrenchedAt=undefined;if(e.tactics){delete e.tactics.formation;delete e.tactics.ambush;delete e.tactics.capture;delete e.tactics.retreat;}assign(s,e,order);}
function commandOrder(s:GameState,e:Entity,order:Entity['order'],queued=false):boolean {
 if(queued&&e.order.type!=='idle'&&e.order.type!=='hold'){
  if((e.orderQueue?.length??0)>=MAX_ORDER_QUEUE)return false;
  (e.orderQueue??=[]).push(order);return true;
 }
 delete e.orderQueue;assign(s,e,order);if(queued&&order.type==='gather')runtime(s).queuedGather.add(e.id);return true;
}
function finishOrder(s:GameState,e:Entity):void {
 while(e.orderQueue?.length){
  const order=e.orderQueue.shift()!;
  if(order.type==='attack'){const target=s.entities.find(t=>t.id===order.target&&alive(t)&&isHostile(s,t.side,e.side));if(!target||!sameLevel(e,target)||!canObserveTacticalEntity(s,e.side,target))continue;}
  if(order.type==='gather'&&!s.resources.some(n=>n.id===order.target&&n.amount>0&&sameLevel(e,n)))continue;
  if(order.type==='build'&&!s.entities.some(t=>t.id===order.target&&alive(t)&&isAllied(s,t.side,e.side)&&t.kind==='building'&&sameLevel(e,t)&&(t.progress<1||t.hp<t.maxHp)))continue;
  if(!e.orderQueue.length)delete e.orderQueue;
  assign(s,e,order);if(order.type==='gather')runtime(s).queuedGather.add(e.id);return;
 }
 delete e.orderQueue;assign(s,e,{type:'idle'});
}
export function issueCommand(s:GameState,side:Side,c:Command):boolean{
 if(!validateCommand(c)||!scenarioCommandPermitted(s,side,c))return false;
 const eventStart=s.events.length,rt=runtime(s),accepted=applyCommand(s,side,c);
 if(accepted&&!rt.stepping){if(rt.hits.length)resolveHits(s);if(c.type==='ability'||c.type==='engineerBuild')refreshVisibility(s);}
 if(accepted&&!rt.stepping&&!isScenarioScriptedCommand(s)){afterScenarioCommand(s,side,c,eventStart);notifyCommand(s,side,c);}
 return accepted;
}
/** Fractions of the full group spacing to try when something stands between a unit's place and the ordered point. */
const GROUP_SHARES=[1,.7,.4,.2];
/** Harvesting has no end of its own, so queued construction interrupts it instead of waiting for the deposit to run out. */
const finishesFirst=(e:Entity)=>e.order.type!=='gather'||!!e.orderQueue?.length;
/** Length, cost and state of every segment of a wall between two points. */
export function wallPlan(s:GameState,side:Side,from:Vec,to:Vec):WallPlan {return planWall(s,side,from,to,at=>canPlace(s,side,'wall',at.x,at.y,undefined,levelOf(at)));}
/** Charge for a building and lay its foundation. Friends in the way step aside; without room for them nothing happens. */
function placeFoundation(s:GameState,side:Side,def:BuildingDef,at:Vec,level:number,definitionId?:string):Entity|undefined {
 const p=s.players[side],overlapping=s.entities.filter(e=>e.kind==='unit'&&alive(e)&&levelOf(e)===level&&isAllied(s,e.side,side)&&footprintOverlap(e,at.x,at.y,def.size));
 const shoves:{e:Entity;x:number;y:number}[]=[];
 for(const u of overlapping){const dest=shovePoint(s,{side,role:def.role,definitionId},at.x,at.y,def.size,level);if(!dest)return undefined;shoves.push({e:u,...dest});}
 // Taken down, not destroyed: the step that follows drops it without a death to count.
 for(const e of s.entities)if(alive(e)&&levelOf(e)===level&&givesWay(e,side,def.role,at.x,at.y,def.size)){e.hp=0;e.animation='death';e.animTime=1.2;}
 p.wood-=def.cost.wood;p.ore-=def.cost.ore;p.crystal-=def.cost.crystal;const b=spawnEntity(s,side,'building',def.role,at.x,at.y,0,definitionId,level);recordEconomyPaid(s,b,def.cost);
 for(const shove of shoves){shove.e.x=shove.x;shove.e.y=shove.y;noteMoved(shove.e);invalidateNavigation(s,shove.e);}
 return b;
}
function applyCommand(s:GameState,side:Side,c:Command):boolean{
 if(!validateCommand(c)||isGameOver(s)||!s.players[side]||s.eliminated[side])return false;
 if(c.type==='draftChoice'){const accepted=applyDraftChoice(s.draft,s.rules,draftPlayers(s),side,c.definitionId,s.content);if(accepted&&s.draft.status==='complete')finalizeDraft(s);return accepted;}
 if(s.draft.status!=='complete')return false;if(isEconomyCommand(c)){if(c.type==='trainCaravan'&&!definitionAllowed(s,side,'economy:caravan'))return false;return applyEconomyCommand(s,side,c,economyHooks);}
 if(isStandCommand(c))return applyStandCommand(s,side,c,stepHooksFor(s).objectives);
 if(standForbids(s,c))return false;
 if(c.type==='collectRelic')return collectRelic(s,side,c.id,c.relicId);
 if(c.type==='dropRelic')return dropRelic(s,side,c.id);
 if(isFactionCommand(c))return issueFactionCommand(s,side,c,factionHooks(s));
 const p=s.players[side],f=factionFor(s,side);
 if(isPlayerCommand(c))return applyAlliedPlayerCommand(s,side,c,runtime(s).teamAI,(viewer,x,y,level)=>isVisible(s,viewer,x,y,level));
 if('ids' in c&&['worldAttack','repairBridge','captureSite','supportVillage','recruitVillage','ignite','firebreak'].includes(c.type)){
  const ids=c.ids.filter(id=>!s.entities.some(e=>e.id===id&&economyUnitDefinition(s,e)));if(!ids.length)return false;c={...c,ids};
 }
 const environmentAction=issueEnvironmentCommand(s,side,c);if(environmentAction!==undefined)return environmentAction;
 const worldAction=issueWorldAction(s,side,c,(e,o)=>{commandOrder(s,e,o);});if(worldAction!==undefined)return worldAction;
 if(c.type==='recruitVillage'&&!definitionAllowed(s,side,unitFor(s,side,'melee').id))return false;
 const neutralAction=issueNeutralWorldCommand(s,side,c as WorldCommand);if(neutralAction!==undefined){if(neutralAction&&'ids' in c)for(const actor of s.entities)if(c.ids.includes(actor.id)&&actor.side===side&&['worldAttack','captureSite','supportVillage','recruitVillage'].includes(actor.order.type))assign(s,actor,{...actor.order});return neutralAction;}
 if(c.type==='toggleGate'){
  let changed=false;
  for(const gate of s.entities.filter(e=>c.ids.includes(e.id)&&e.side===side&&alive(e)&&e.role==='gate'&&e.progress===1)){
   // A bar cannot fall on somebody who stands in the doorway.
   if(!gate.gateBarred&&s.entities.some(e=>alive(e)&&sameLevel(e,gate)&&e.kind==='unit'&&footprintOverlap(e,gate.x,gate.y,buildingDef(s,gate).size)))continue;
   if(gate.gateBarred)delete gate.gateBarred;else{gate.gateBarred=true;delete gate.gateOpen;}changed=true;
  }
  return changed;
 }
 if(c.type==='setRally'||c.type==='clearRally'){
  const producers=s.entities.filter(e=>c.ids.includes(e.id)&&e.side===side&&alive(e)&&e.kind==='building'&&(e.role==='hq'||e.role==='barracks'));
  if(!producers.length||(c.type==='setRally'&&producers.some(e=>levelOf(e)!==(c.level??0))))return false;
  if(c.type==='setRally'){
   if(!Number.isFinite(c.x)||!Number.isFinite(c.y)||c.x<.5||c.y<.5||c.x>s.width-.5||c.y>s.height-.5)return false;
   if(!s.explored[side].has(fogKey(s,c)))return false;
   if(!rallyWalkable(s,side,c.x,c.y,c.level??0)&&!visibleDeposit(s,side,c,RALLY_DEPOSIT_REACH))return false;
  }
  for(const e of producers){if(c.type==='clearRally')delete e.rally;else e.rally={x:c.x,y:c.y,...(c.level===undefined?{}:{level:c.level})};}return true;
 }
 if(c.type==='cancelTrain'){
  const e=s.entities.find(e=>e.id===c.id&&e.side===side&&alive(e)&&e.kind==='building');
  if(!e||!Number.isInteger(c.index)||c.index<0||c.index>=e.queue.length)return false;
  refundCost(s,side,e.queue[c.index],e.queueDefinitionIds?.[c.index],e.queuePaidCosts?.[c.index]);
  e.queue.splice(c.index,1);e.queueDefinitionIds?.splice(c.index,1);e.queuePaidCosts?.splice(c.index,1);if(c.index===0)e.trainProgress=0;return true;
 }
 if(c.type==='reorderTrain'){
  const e=s.entities.find(e=>e.id===c.id&&e.side===side&&alive(e)&&e.kind==='building'&&e.progress===1&&(e.role==='hq'||e.role==='barracks'));
  if(!e||!Number.isInteger(c.from)||!Number.isInteger(c.to)||c.from<1||c.to<1||c.from>=e.queue.length||c.to>=e.queue.length||c.from===c.to)return false;
  const [role]=e.queue.splice(c.from,1);e.queue.splice(c.to,0,role);if(e.queueDefinitionIds){const [id]=e.queueDefinitionIds.splice(c.from,1);e.queueDefinitionIds.splice(c.to,0,id);if(e.queuePaidCosts){const [cost]=e.queuePaidCosts.splice(c.from,1);e.queuePaidCosts.splice(c.to,0,cost);}}return true;
 }
 if(c.type==='train'){
 const e=s.entities.find(e=>e.id===c.id&&e.side===side&&alive(e)&&e.kind==='building'&&e.progress===1);const d=c.definitionId?availableUnits(s,side).find(d=>d.id===c.definitionId&&d.role===c.role):f.units[c.role];if(!e||!d||d.tags?.includes('hero')&&heroRecruitmentReason(s,side,d.id)||!definitionAllowed(s,side,d.id)||playerAge(p)<(d.age??1)||(c.role==='worker'?e.role!=='hq':e.role!=='barracks')||e.queue.length>=5||p.wood<d.cost.wood||p.ore<d.cost.ore||p.crystal<d.cost.crystal||p.population+reserved(s,side)>=p.cap)return false;
 p.wood-=d.cost.wood;p.ore-=d.cost.ore;p.crystal-=d.cost.crystal;if(s.content||c.definitionId||e.queueDefinitionIds!==undefined||e.queuePaidCosts!==undefined){e.queueDefinitionIds??=e.queue.map(role=>f.units[role].id);e.queueDefinitionIds.push(d.id);e.queuePaidCosts??=e.queue.map(role=>({...f.units[role].cost}));e.queuePaidCosts.push({...d.cost});}e.queue.push(c.role);return true;
 }
 if(c.type==='research'){
 const e=s.entities.find(e=>e.id===c.id&&e.side===side&&alive(e)&&e.kind==='building'&&e.progress===1);const d=(()=>{try{return upgradeFor(s,side,c.upgrade);}catch{return undefined;}})();
 if(!e||!d||!definitionAllowed(s,side,c.upgrade)||d.building!==e.role||e.research||researchRequirement(s,side,c.upgrade)||p.wood<d.cost.wood||p.ore<d.cost.ore||p.crystal<d.cost.crystal)return false;
 p.wood-=d.cost.wood;p.ore-=d.cost.ore;p.crystal-=d.cost.crystal;e.research=c.upgrade;if(d.exclusiveGroup)e.researchPaidCost={...d.cost};e.researchProgress=0;emit(s,'research',e,undefined,`${d.name} started`);return true;
 }
 if(c.type==='promote')return promote(s,side,c.id,c.promotion);
 if(c.type==='recoverArtifact')return recoverArtifact(s,side,c.id,c.artifact);
 if(c.type==='equipArtifact')return equipArtifact(s,side,c.id,c.artifact);
 if(c.type==='unequipArtifact')return unequipArtifact(s,side,c.id,c.slot);
 if(c.type==='dropArtifact')return dropArtifact(s,side,c.id,c.artifact);
 if(c.type==='fieldRepair')return fieldRepair(s,side,c.id,c.target);
 if(c.type==='engineerBuild')return engineerBuild(s,side,c,specialistHooks(s));
 if(!('ids' in c))return false;
 const units=s.entities.filter(e=>c.ids.includes(e.id)&&e.side===side&&alive(e)&&e.kind==='unit'&&!e.illusion&&!isCrewless(e)&&!(['attack','attackMove','ability'].includes(c.type)&&economyUnitDefinition(s,e))).sort((a,b)=>a.id-b.id);
 if(!units.length)return false;
 if(c.type==='formation'){
  const army=units.filter(e=>e.role!=='worker'&&e.role!=='siege'&&sameLevel(e,units[0]));if(!army.length)return false;
  const anchor=army.reduce((p,e)=>({x:p.x+e.x/army.length,y:p.y+e.y/army.length}),{x:0,y:0});setFormation(s,army,c.formation,c.spacing,c.facing,{...anchor,level:levelOf(army[0])});
  const observed=observedCommandState(s,side);
  for(const e of army){const to=commandDestination(s,side,formationDestination(e.tactics!.formation!,s),e,observed);if(to)commandOrder(s,e,{type:'move',...to});}return true;
 }
 if(c.type==='face'){for(const e of units){e.facing=c.facing;commandOrder(s,e,{type:'hold'});if(e.tactics?.formation)e.tactics.formation.facing=c.facing;}return true;}
 if(c.type==='ambush'){
  const concealed=units.filter(e=>canAmbush(s,e));if(!concealed.length)return false;
  for(const e of concealed){const t=initializeTactics(s,e);delete t.formation;delete t.capture;commandOrder(s,e,{type:'hold'});t.ambush={radius:c.radius,target:c.target,concealed:true,armedAt:s.time};}return true;
 }
 if(c.type==='releaseAmbush'){let changed=false;for(const e of units)if(e.tactics?.ambush){delete e.tactics.ambush;changed=true;}return changed;}
 if(c.type==='captureSiege'){
  const target=s.entities.find(e=>e.id===c.target),captors=target?units.filter(e=>canCaptureSiege(s,e,target)):[];if(!captors.length)return false;
  for(const e of captors){const t=initializeTactics(s,e);delete t.ambush;delete t.formation;commandOrder(s,e,{type:'hold'});t.capture={target:target!.id,progress:0};}return true;
 }
 if(c.type==='build'){
 const level=c.level??0,workers=units.filter(e=>e.role==='worker'&&!economyUnitDefinition(s,e)&&levelOf(e)===level);const d=c.definitionId?availableBuildings(s,side).find(d=>d.id===c.definitionId&&d.role===c.role):f.buildings[c.role];if(!workers.length||!d||!isNormalBuildingDefinition(d)||playerAge(p)<buildingAgeRequired(d)||p.wood<d.cost.wood||p.ore<d.cost.ore||p.crystal<d.cost.crystal||!canPlace(s,side,c.role,c.x,c.y,c.definitionId,level))return false;
 if(c.queued&&workers.every(e=>(e.orderQueue?.length??0)>=MAX_ORDER_QUEUE))return false;
 const b=placeFoundation(s,side,d,c,level,c.definitionId);if(!b)return false;
 for(const e of workers)commandOrder(s,e,{type:'build',target:b.id},c.queued&&finishesFirst(e));emit(s,'build',b);return true;
 }
 if(c.type==='buildWall'){
  const level=c.level??0,def=f.buildings.wall,workers=units.filter(e=>e.role==='worker'&&!economyUnitDefinition(s,e)&&levelOf(e)===level);
  if(!workers.length||playerAge(p)<buildingAgeRequired(def))return false;
  // One worker's list of orders is limited, so a line that would not fit is refused as a whole.
  const waits=(e:Entity)=>!!c.queued&&finishesFirst(e);
  const waiting=Math.max(...workers.map(e=>waits(e)?e.orderQueue?.length??0:0));
  const at={level},plan=wallPlan(s,side,{x:c.x,y:c.y,...at},{x:c.toX,y:c.toY,...at});
  if(!plan.segments||plan.tooLong||waiting+plan.segments>MAX_ORDER_QUEUE||p.wood<plan.cost.wood||p.ore<plan.cost.ore||p.crystal<plan.cost.crystal)return false;
  // Start at the end that is closer to the builders.
  const cells=plan.cells.filter(cell=>cell.state==='free'),last=cells[cells.length-1];if(distance(workers[0],last)<distance(workers[0],cells[0]))cells.reverse();
  const sites=cells.flatMap(cell=>{const site=canPlace(s,side,'wall',cell.x,cell.y,undefined,level)?placeFoundation(s,side,def,cell,level):undefined;return site?[site]:[];});if(!sites.length)return false;
  for(const e of workers){const queued=waits(e);sites.forEach((site,i)=>commandOrder(s,e,{type:'build',target:site.id},i>0||queued));}
  emit(s,'build',sites[0]);return true;
 }
 if(c.type==='ability'){let success=false;for(const e of units){const special=specialistAbility(s,e,c,specialistHooks(s));if(special??useAbility(s,e))success=true;}return success;}
 if(c.type==='move'||c.type==='attackMove'){
 if(!Number.isFinite(c.x)||!Number.isFinite(c.y))return false;
 const formed=units.filter(e=>!!e.tactics?.formation&&levelOf(e)===(c.level??0));if(formed.length&&!c.queued){const f=formed[0].tactics!.formation!;setFormation(s,formed,f.kind,f.spacing,f.facing,{x:clamp(c.x,.6,s.width-.6),y:clamp(c.y,.6,s.height-.6),level:c.level??0});}
 const observed=observedCommandState(s,side),level=c.level===undefined?{}:{level:c.level};
 const offsets=fitOffsets(groupOffsets(units,c,s.starts[side].y<s.height/2?1:-1),c,s.width,s.height,.6);
 const slot=(offset:Vec,share:number):Vec=>({x:clamp(c.x+offset.x*share,.6,s.width-.6),y:clamp(c.y+offset.y*share,.6,s.height-.6),...level});
 const centerOpen=units.length>1&&walkable(observed,c.x,c.y,c.level??0,side);
 const destinations=units.map((e,i)=>{
  if(e.tactics?.formation&&!c.queued)return commandDestination(s,side,formationDestination(e.tactics.formation,s),e,observed);
  // Close ranks beside a wall, shore or building instead of sending part of the group round to its far side.
  const share=centerOpen?GROUP_SHARES.find(share=>segmentWalkable(observed,{x:c.x,y:c.y,...level},slot(offsets[i],share),side))??0:1;
  return commandDestination(s,side,slot(offsets[i],share),e,observed);
 });
 for(const e of units)if(e.tactics){delete e.tactics.ambush;delete e.tactics.capture;}
 let moved=false;units.forEach((e,i)=>{if(destinations[i]&&commandOrder(s,e,{type:c.type,...destinations[i]!},c.queued))moved=true;});return moved;
 }
 if(c.type==='stop'||c.type==='hold'){for(const e of units){if(e.tactics){delete e.tactics.formation;delete e.tactics.ambush;delete e.tactics.capture;}commandOrder(s,e,{type:c.type==='hold'?'hold':'idle'});}return true;}
 if(!('target' in c))return false;
 const target=c.type==='gather'?s.resources.find(e=>e.id===c.target&&e.amount>0):s.entities.find(e=>e.id===c.target&&alive(e));
 if(!target||!isVisible(s,side,target.x,target.y,levelOf(target))||'side' in target&&!canObserveTacticalEntity(s,side,target))return false;
 if(c.type==='attack'){if(!('side' in target)||!isHostile(s,target.side,side)&&!isCrewless(target))return false;for(const e of units)if(e.tactics){delete e.tactics.ambush;delete e.tactics.capture;if(e.tactics.formation)e.tactics.formation.phase='broken';}return units.filter(e=>sameLevel(e,target)).reduce((accepted,e)=>commandOrder(s,e,{type:'attack',target:target.id},c.queued)||accepted,false);}
 const workers=units.filter(e=>e.role==='worker'&&!economyUnitDefinition(s,e)&&sameLevel(e,target));if(!workers.length)return false;
 if(c.type==='repair'&&(!('side' in target)||!isAllied(s,target.side,side)||target.kind!=='building'||(target.hp>=target.maxHp&&target.progress>=1)))return false;
 return workers.reduce((accepted,e)=>commandOrder(s,e,{type:c.type==='gather'?'gather':'build',target:target.id},c.queued)||accepted,false);
}
/** Tiles within which a Tidecaller heals and speeds up allies. */
const SURGE_RADIUS=3.5;
const surgeRadius=(s:GameState,e:Entity)=>knows(s,e,'spring-tide')?5:SURGE_RADIUS;
const WARD_SHIELD=24,WARD_RADIUS=5;
const wardShield=(s:GameState,e:Entity)=>knows(s,e,'twin-coils')?40:WARD_SHIELD;
/** Ward Engines cast once half of the shielded troops nearby (three at most) can take a full charge, not at the first scratch. */
function wardWorthwhile(s:GameState,e:Entity):boolean{
 if((runtime(s).abilities.get(e.id)??0)>s.time)return false;
 const charge=wardShield(s,e);let shielded=0,missing=0;
 for(const ally of s.entities)if(ally.maxShield&&ally.kind==='unit'&&alive(ally)&&!ally.illusion&&isAllied(s,ally.side,e.side)&&distance(e,ally)<WARD_RADIUS){shielded++;missing+=Math.min(charge,ally.maxShield-(ally.shield??0));}
 return missing>0&&missing>=charge*Math.min(3,Math.ceil(shielded/2));
}
/** A Gravecaller raises so many bodies at once from within so many tiles, and again after so many seconds. */
export const RAISE_REACH=8;
const RAISE_BODIES=3,RAISE_COOLDOWN=14;
function useAbility(s:GameState,e:Entity):boolean{
 if((runtime(s).abilities.get(e.id)??0)>s.time)return false;const definition=unitDef(s,e),ability=definition.ability;if(!ability)return false;
 if(ability==='entrench'){
 if(e.entrenchedAt!==undefined){e.entrenchedAt=undefined;commandOrder(s,e,{type:'idle'});}else{commandOrder(s,e,{type:'hold'});e.entrenchedAt=s.time;}
 }else if(ability==='raise'){
 const originalFaction=e.definitionFaction??s.players[e.side].faction,raisedDefinition=availableUnits({content:s.content,players:[{faction:originalFaction}]},0).find(unit=>unit.role==='melee'&&definitionAllowed(s,e.side,unit.id));if(!raisedDefinition)return false;
 updatePopulation(s);let count=0;
 const delivered=e.factionState?.deliveredCorpses??[];
 for(const corpse of [...delivered,...s.corpses].sort((a,b)=>distance(e,a)-distance(e,b))){
 if(count>=RAISE_BODIES||s.players[e.side].population+reserved(s,e.side)>=s.players[e.side].cap)break;
 const cached=delivered.includes(corpse),point=cached?openDestination(s,{x:e.x+.7,y:e.y+.7,level:levelOf(e)},e):corpse;
 if(corpse.expires<=s.time||!point||!cached&&(distance(e,corpse)>RAISE_REACH||!isVisible(s,e.side,corpse.x,corpse.y,levelOf(corpse)))||!walkable(s,point.x,point.y,levelOf(point)))continue;
 const raised=spawnEntity(s,e.side,'unit','melee',point.x,point.y,1,raisedDefinition.id,levelOf(point),e.definitionFaction);raised.hp=raised.maxHp*(knows(s,e,'grave-oath')?1:.5);raised.raised=true;raised.expires=s.time+(knows(s,e,'grave-oath')?60:35);raised.order={type:'attackMove',x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level})};s.corpses=s.corpses.filter(c=>c.id!==corpse.id);if(e.factionState?.deliveredCorpses)e.factionState.deliveredCorpses=e.factionState.deliveredCorpses.filter(c=>c.id!==corpse.id);count++;updatePopulation(s);
 }
 if(!count)return false;runtime(s).abilities.set(e.id,s.time+RAISE_COOLDOWN);
 }else if(ability==='illusion'){
 if(!definitionAllowed(s,e.side,definition.id))return false;
 let placed=0;
 for(const offset of [-.6,.6]){
  const desired={x:clamp(e.x+offset,.5,s.width-.5),y:clamp(e.y-offset,.5,s.height-.5),...(e.level===undefined?{}:{level:e.level})};
  const point=walkable(s,desired.x,desired.y,levelOf(e))?desired:openDestination(s,desired,e);if(!point)continue;
  const clone=spawnEntity(s,e.side,'unit',e.role,point.x,point.y,1,definition.id,levelOf(e),e.definitionFaction);clone.illusion=true;clone.hp=Math.round(clone.maxHp*(knows(s,e,'deep-veil')?.6:.3));clone.maxHp=clone.hp;clone.expires=s.time+(knows(s,e,'deep-veil')?28:18);clone.order={...e.order};placed++;
 }
 if(!placed)return false;runtime(s).abilities.set(e.id,s.time+35);
 }else if(ability==='surge'){
 const reach=surgeRadius(s,e),healing=knows(s,e,'spring-tide')?50:35;let affected=false;for(const ally of s.entities)if(isAllied(s,ally.side,e.side)&&alive(ally)&&ally.kind==='unit'&&!ally.illusion&&distance(e,ally)<reach){ally.hp=Math.min(ally.maxHp,ally.hp+healing);ally.surgeUntil=s.time+6;affected=true;}if(!affected)return false;runtime(s).abilities.set(e.id,s.time+20);
 }else if(ability==='ward'){
 let restored=false;for(const ally of s.entities)if(isAllied(s,ally.side,e.side)&&alive(ally)&&ally.kind==='unit'&&!ally.illusion&&distance(e,ally)<WARD_RADIUS&&(ally.shield??0)<(ally.maxShield??0)){ally.shield=Math.min(ally.maxShield!,(ally.shield??0)+wardShield(s,e));restored=true;}if(!restored)return false;runtime(s).abilities.set(e.id,s.time+20);
 }else if(ability==='heal'){
 let healed=false;for(const ally of s.entities)if(isAllied(s,ally.side,e.side)&&alive(ally)&&ally.kind==='unit'&&!ally.illusion&&distance(e,ally)<5&&ally.hp<ally.maxHp){ally.hp=Math.min(ally.maxHp,ally.hp+35);healed=true;}if(!healed)return false;runtime(s).abilities.set(e.id,s.time+18);
 }else {e.momentum=Math.min(1,e.momentum+.5);runtime(s).abilities.set(e.id,s.time+25);}
 e.abilityReadyAt=runtime(s).abilities.get(e.id)??s.time;
 emit(s,'ability',e);return true;
}
function walkTo(e:Entity,x:number,y:number):void{if(e.siegeMode?.deployed&&Math.hypot(x-e.x,y-e.y)>.001)e.siegeMode.deployed=false;
 const dx=x-e.x,dy=y-e.y;
 if(dx!==0||dy!==0)e.facing=facing8(dx,dy);
 e.x=x;e.y=y;e.animation='walk';
}
function finishResearch(s:GameState,e:Entity):void {
 const id=e.research!,def=upgradeFor(s,e.side,id);
 if(canCompleteResearch(s,e.side,id,e.id)){
  s.players[e.side].upgrades.push(id);emit(s,'research',e,undefined,`${def.name} complete`);
 }else{
  // Only a command that charged this choice records a refundable cost.
  if(e.researchPaidCost)for(const resource of ['wood','ore','crystal'] as const)s.players[e.side][resource]+=e.researchPaidCost[resource];
  emit(s,'message',e,undefined,`${def.name} canceled: research requirements changed.`);
 }
 e.research=undefined;delete e.researchPaidCost;e.researchProgress=0;
}
type UpgradeEffect='gather'|'speed'|'damage';
/** What a player's research does to each definition. Asked for every unit in every step; research only ever adds to the list. */
const upgradeFactors=new WeakMap<readonly string[],{count:number;factors:Map<UnitDef,Record<UpgradeEffect,number>>}>();
function upgradeFactor(s:GameState,e:Entity,effect:UpgradeEffect):number{
 const upgrades=s.players[e.side].upgrades,count=upgrades.length;
 if(!count)return 1;
 let known=upgradeFactors.get(upgrades);
 if(known?.count!==count)upgradeFactors.set(upgrades,known={count,factors:new Map()});
 const def=unitDef(s,e);
 let factors=known.factors.get(def);
 if(!factors){
  factors={gather:1,speed:1,damage:1};
  for(const id of upgrades){const u=upgradeFor(s,e.side,id);if(upgradeAppliesTo(u,def)){factors.gather*=u.effects.gather??1;factors.speed*=u.effects.speed??1;factors.damage*=u.effects.damage??1;}}
  known.factors.set(def,factors);
 }
 return factors[effect];
}
function movementSpeed(s:GameState,e:Entity):number{
 const terrain=terrainAt(s,e.x,e.y,levelOf(e));
 const terrainSpeed=factionFor(s,e.side).terrainSpeeds?.[terrain]??TERRAIN[terrain].speed;
 return unitDef(s,e).speed*progressionStats(s,e).speedFactor*terrainSpeed*environmentalMovementFactor(s,e)*upgradeFactor(s,e,'speed')*factionMovementFactor(e)*(e.illusion?1.08:1)*((e.surgeUntil??0)>s.time?1.25:1);
}
function move(s:GameState,e:Entity,to:Vec,dt:number,reach=.45):boolean{
 if(!sameLevel(e,to))return false;
 const distTo=length2D(e.x-to.x,e.y-to.y);
 if(distTo<=reach){e.path=[];return true;}
 if(distTo<reach+.85){const amount=Math.min(distTo-reach+.02,movementSpeed(s,e)*dt),x=e.x+(to.x-e.x)/distTo*amount,y=e.y+(to.y-e.y)/distTo*amount;if(segmentWalkable(s,e,{x,y,level:levelOf(e)},e.side)){walkTo(e,x,y);return length2D(e.x-to.x,e.y-to.y)<=reach;}}
 const rt=runtime(s),key=`${s.world?.revision??0},${levelOf(to)},${Math.floor(to.x*2)},${Math.floor(to.y*2)},${reach.toFixed(1)}`,cache=rt.routes.get(e.id);
 if(!cache||cache.key!==key||(!e.path.length&&s.time-cache.at>1.3)||s.time-cache.at>5){e.path=approachRoute(s,e,to,reach,e.side);rt.routes.set(e.id,{key,at:s.time});}
 // Nearby troops may converge on the same grid center. Skip a nearby waypoint
 // when the following segment is already clear, rather than requiring exact arrival.
 while(e.path.length>1&&distance(e,e.path[0])<.6&&segmentWalkable(s,e,e.path[1],e.side))e.path.shift();
 if(!e.path.length)return false;const p=e.path[0],d=length2D(e.x-p.x,e.y-p.y),speed=movementSpeed(s,e),amount=Math.min(d,speed*dt);
 if(d<.09){e.path.shift();return false;}const nx=e.x+(p.x-e.x)/d*amount,ny=e.y+(p.y-e.y)/d*amount;
 const level=levelOf(e);
 if(segmentWalkable(s,e,{x:nx,y:ny,level},e.side)){walkTo(e,nx,ny);}else if(segmentWalkable(s,e,{x:nx,y:e.y,level},e.side)&&Math.abs(nx-e.x)>.001){walkTo(e,nx,e.y);}else if(segmentWalkable(s,e,{x:e.x,y:ny,level},e.side)&&Math.abs(ny-e.y)>.001){walkTo(e,e.x,ny);}else{e.path=[];rt.routes.delete(e.id);}
 if(d<=amount+.06)e.path.shift();return length2D(e.x-to.x,e.y-to.y)<=reach;
}
/** Emplacing takes 3 seconds, or 1 for Siege Cannons with Gun Carriages. */
export const emplaceTime=(s:GameState,e:Entity):number=>e.role==='special'&&knows(s,e,'gun-carriages')?1:3;
export function emplaced(s:GameState,e:Entity):boolean{return e.entrenchedAt!==undefined&&s.time-e.entrenchedAt>=emplaceTime(s,e);}
function weaponRange(s:GameState,e:Entity):number{const range=e.kind==='building'?7:unitDef(s,e).range+progressionStats(s,e).range+(emplaced(s,e)&&e.role==='special'?3:0);return range+(range>2?highGroundRangeBonus(s,e):0);}
function targetRadius(s:GameState,target:CombatTarget):number{return isEntityTarget(target)?radius(s,target):0;}
function targetDistance(s:GameState,at:Vec,target:CombatTarget):number {return isBridgeTarget(target)?Math.min(...target.tiles.map(tile=>distance(at,{x:tile%s.width+.5,y:Math.floor(tile/s.width)+.5,level:target.level}))):distance(at,target);}
function targetPoint(s:GameState,source:Vec,target:CombatTarget):Vec {return isBridgeTarget(target)?target.tiles.map(tile=>({x:tile%s.width+.5,y:Math.floor(tile/s.width)+.5,level:target.level})).sort((a,b)=>distance(source,a)-distance(source,b))[0]:target;}
function queueWeaponHit(s:GameState,a:Pick<Entity,'id'|'side'> & Vec & {elevation?:number;furyEligible?:boolean},b:CombatTarget,raw:number,ranged:boolean,crew=false,armorPiercing=false,weapon=true):void {
 const entity=isEntityTarget(b),def=entity&&b.kind==='unit'?unitDef(s,b):undefined;
 const armor=!entity||armorPiercing?0:(def?.armor??3+buildingUpgrade(s,b,'armor'))+progressionStats(s,b).armor+factionArmorBonus(s,b)+(emplaced(s,b)?2:0)+s.players[b.side].upgrades.reduce((sum,id)=>{const u=upgradeFor(s,b.side,id);return sum+(def&&upgradeAppliesTo(u,def)?u.effects.armor??0:0);},0);
 const point=targetPoint(s,a,b),height=a.elevation===undefined?highGroundDamageFactor(s,a,point):1+.12*Math.max(0,Math.min(3,a.elevation-elevationAt(s,point))),environment=ranged?projectileEnvironment(s,a,point).damageFactor*height:1;
 const flank=entity&&weapon?facingDamageFactor(a,b):1,cover=entity&&ranged&&weapon?rangedCoverFactor(s,a,b):1,event=emit(s,'attack',a,b.id),hit=Math.max(1,raw*environment*flank*cover-armor);
 runtime(s).hits.push({source:{id:a.id,side:a.side,x:a.x,y:a.y,furyEligible:a.furyEligible??('kind' in a?(a as Entity).kind==='unit'&&!(a as Entity).illusion:'definitionId' in a),...(a.level===undefined?{}:{level:a.level})},target:b,amount:hit,event,crew,ranged});
}
/** Researched armor, or the factor on damage, of a building. */
function buildingUpgrade(s:GameState,e:Entity,effect:'armor'|'damage'):number {
 let sum=0;
 for(const id of s.players[e.side].upgrades){const u=upgradeFor(s,e.side,id);if(u.appliesToBuildings?.includes(e.role as BuildingRole))sum+=effect==='armor'?u.effects.armor??0:(u.effects.damage??1)-1;}
 return effect==='armor'?sum:1+sum;
}
const knows=(s:GameState,e:Entity,tech:keyof typeof SPECIALIST_TECH)=>s.players[e.side].upgrades.includes(SPECIALIST_TECH[tech]);
function damage(s:GameState,a:Entity,b:CombatTarget):void {
 if(!factionCanFire(s,a)||isCrewless(a)||!sameLevel(a,b))return;
 const d=a.kind==='unit'?unitDef(s,a):null,base=(d?d.damage*upgradeFactor(s,a,'damage')*progressionStats(s,a).damageFactor:TOWER_DAMAGE*buildingUpgrade(s,a,'damage'))*(1+relicBonus(s,a.side,a)),bonus=d?.ability==='momentum'?1+a.momentum*.25:emplaced(s,a)?1.15:1;
 const shelling=!a.illusion&&(a.role==='siege'||a.role==='special'&&d?.ability==='entrench'&&!!a.factionState?.artillery),raw=base*bonus*factionDamageFactor(s,a)*(a.illusion?.25:1),modification=a.factionState?.artillery,point=targetPoint(s,a,b);
 if(shelling){
  if(!specialistShotReady(s,a))return;
  const shot=a.role==='siege'?launchSpecialistShot(s,a,{...b,...point},raw,modification):undefined;if(shot===false)return;
  if(!shot){if(modification==='incendiary'){const p=s.players[a.side];if(p.wood<15||p.ore<5)return;p.wood-=15;p.ore-=5;}
   (s.projectiles??=[]).push({id:s.nextId++,source:a.id,side:a.side,faction:a.definitionFaction??s.players[a.side].faction,from:{x:a.x,y:a.y,level:levelOf(a),elevation:elevationAt(s,a)},x:point.x,y:point.y,level:levelOf(point),damage:raw,buildingMultiplier:d?.buildingDamageMultiplier??1,impactAt:s.time+.25+distance(a,point)/12,radius:factionSplashRadius(a),modification});emit(s,'ability',a,b.id,'Siege shell launched');
  }
 }else{
  const entity=isEntityTarget(b),building=isBridgeTarget(b)||entity&&b.kind==='building',impact=entity?cavalryImpact(s,a,b):{factor:1,pikeDamage:0},multiplier=building?(d?.buildingDamageMultiplier??1):entity?(d?.bonusAgainst?.[b.role as UnitRole]??1):1,crew=entity&&b.role==='siege'&&!isCrewless(b)&&(d?.range??7)<=2.2;
  queueWeaponHit(s,a,b,raw*multiplier*impact.factor*(modification==='stone'&&building?1.25:modification==='grapeshot'&&!building?1.5:1),(d?.range??7)>2.2,crew);
  if(impact.pikeDamage>0&&entity){queueWeaponHit(s,b,a,impact.pikeDamage,false);emit(s,'message',a,b.id,'Charge stopped by braced pikes');}
 }
 a.cooldown=(d?.cooldown??1.4)/(d?.ability==='momentum'?1+a.momentum*.10:1);if(d?.ability==='momentum')a.momentum=Math.min(1,a.momentum+FURY_PER_ATTACK*(a.role==='special'&&knows(s,a,'war-drums')?2:1));a.animation='attack';a.animTime=0;
}
function resolveProjectiles(s:GameState):void {
 const list=s.projectiles;if(!list||!list.length)return;
 const pending:NonNullable<GameState['projectiles']>=[],friendlyFire=(s as GameState & {rules?:{friendlyFire?:boolean}}).rules?.friendlyFire??s.friendlyFire??true;
 for(const shell of list){if(shell.impactAt>s.time){pending.push(shell);continue;}
  const source={id:shell.source,side:shell.side,...shell.from,furyEligible:true};
  for(const target of combatTargets(s)){const entity=isEntityTarget(target),building=isBridgeTarget(target)||entity&&target.kind==='building',range=targetDistance(s,shell,target);
   if(target.hp<=0||!sameLevel(shell,target)||range>shell.radius+targetRadius(s,target)||!friendlyFire&&entity&&isAllied(s,shell.side,target.side)&&!isCrewless(target))continue;
   queueWeaponHit(s,source,target,shell.damage*(shell.modification==='stone'&&building?1.25:shell.modification==='grapeshot'&&!building?1.5:1)*(building?shell.buildingMultiplier:1)*(1-.4*Math.min(1,range/shell.radius)),true);
  }
  if(shell.modification==='incendiary')igniteWorldAt(s,shell,{id:shell.source,side:shell.side});emit(s,'ability',{id:shell.source,side:shell.side,x:shell.x,y:shell.y,level:levelOf(shell)},undefined,'Siege impact');
 }
 s.projectiles=pending;
}
function die(s:GameState,e:Entity,text?:string,sourceSide?:Side):void{if(e.animation==='death')return;const carried=e.carried;onEconomyDeath(s,e,economyHooks);for(const body of [...e.factionState?.corpseCargo??[],...e.factionState?.deliveredCorpses??[]])if(body.expires>s.time)s.corpses.push({...body,x:e.x,y:e.y,level:e.level});if(e.factionState){delete e.factionState.corpseCargo;delete e.factionState.deliveredCorpses;}if(sourceSide!==undefined)recordFactionDeath(s,e,sourceSide);recordTacticsDeath(s,e);commanderDied(s,e);commanderArtifact(s,e);dropArtifacts(s,e);if(s.specialists)s.specialists.structures=s.specialists.structures.filter(item=>item.entityId!==e.id);if(e.kind==='building')refundQueue(s,e);if(e.kind==='unit'&&!e.illusion&&!e.raised)s.corpses.push({id:e.id,x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level}),expires:s.time+45});e.hp=0;e.animation='death';e.animTime=0;e.order={type:'idle'};delete e.orderQueue;runtime(s).queuedGather.delete(e.id);e.path=[];const event=emit(s,'death',e,undefined,text);if(carried>0)event.amount=carried;}
const nearEnemies:Entity[]=[];
function enemy(s:GameState,e:Entity,max:number,onlyInRange=false):Entity|undefined{
 let best:Entity|undefined,bestDist=Infinity;
 const entities=entitiesNear(s,e.x,e.y,max+3,nearEnemies),teams=s.teams,eTeam=teams[e.side],ex=e.x,ey=e.y,eLevel=e.level??0,eSide=e.side;
 const aabbMax=max+3;
 for(let i=0;i<entities.length;i++){
  const b=entities[i];
  if(b.hp<=0||teams[b.side]===eTeam||(b.level??0)!==eLevel||b.tactics?.siegeCrew?.uncrewed)continue;
  const dx=b.x-ex;if(dx>aabbMax||dx<-aabbMax)continue;
  const dy=b.y-ey;if(dy>aabbMax||dy<-aabbMax)continue;
  const bRad=b.kind==='building'?buildingFor(s,b).size*.5:.3;
  const dist=length2D(dx,dy);
  const d=dist-bRad;
  if(d>max)continue;
  if(onlyInRange&&dist>max+(b.kind==='building'?bRad:0))continue;
  if(!(d<bestDist||(best?.kind==='building'&&b.kind==='unit')))continue;
  if(!canObserveTacticalEntity(s,eSide,b))continue;
  best=b;bestDist=d;
 }
 return best;
}
/** An idle or attack-moving soldier answers a visible attacker that outranges its normal watch radius. */
function recentAttacker(s:GameState,e:Entity):Entity|undefined{
 if(e.role==='worker'||e.lastAttacker===undefined||s.time-(e.lastDamagedAt??-Infinity)>RETALIATE_SECONDS)return undefined;
 const attacker=getEntityById(s,e.lastAttacker);
 return attacker&&attacker.hp>0&&isHostile(s,attacker.side,e.side)&&!isCrewless(attacker)&&sameLevel(e,attacker)&&canObserveTacticalEntity(s,e.side,attacker)?attacker:undefined;
}
function fight(s:GameState,e:Entity,b:Entity,dt:number):void{if(!factionCanFire(s,e))return;const range=weaponRange(s,e)*((e.kind==='building'||unitDef(s,e).range>2)?projectileEnvironment(s,e,b).rangeFactor:1);if(!sameLevel(e,b))return;if(near(s,e,b,range)&&terrainLineOfSight(s,e,b)){if(e.order.type!=='hold'&&e.tactics?.formation?.phase!=='formed')e.facing=facing8(b.x-e.x,b.y-e.y);if(e.cooldown<=0)damage(s,e,b);}else if(e.kind==='unit'){
  // Within range but without a clear shot, keep closing in rather than standing behind cover.
  const reach=range+(b.kind==='building'?radius(s,b):0)-.1,blocked=near(s,e,b,range);
  move(s,e,b,dt,blocked?Math.max(radius(s,b)+1,Math.min(reach,distance(e,b)-.5)):reach);
 }}
function nearestDropOff(s:GameState,worker:Entity):Entity|undefined{
 let nearest:Entity|undefined,nearestDistance=Infinity;
 for(const b of s.entities){
  if(b.role!=='hq'&&b.role!=='depot'||b.side!==worker.side||!alive(b)||b.progress!==1||!sameLevel(b,worker)||b.role==='depot'&&b.definitionId===TROPHY_STANDARD.id)continue;
  const d=distance(worker,b);if(d<nearestDistance){nearest=b;nearestDistance=d;}
 }
 return nearest;
}
/** Routes may end this far beyond the wanted reach. Workers must accept that, or they wait just out of reach forever. */
const ROUTE_SLACK=.22;
function gather(s:GameState,e:Entity,target:number,dt:number):void{
 const rawNode=getResourceById(s,target);
 const node=rawNode&&sameLevel(rawNode,e)?rawNode:undefined;
 const rt=runtime(s),finite=rt.queuedGather.has(e.id)||!!e.orderQueue?.length;if(e.carried>=18||node?.amount===0&&e.carried>0||finite&&(!node||node.amount<=0)&&e.carried>0)rt.returning.add(e.id);
 if(rt.returning.has(e.id)){
 const depot=economyGatherDepot(s,e)??nearestDropOff(s,e);
 if(!depot){finishOrder(s,e);return;}if(near(s,e,depot,1+ROUTE_SLACK)){const accepted=depositEconomyGather(s,e,depot,e.carried),income=accepted*s.incomeFactors[e.side];if(accepted>0){const deposit=emit(s,'gather',e,depot.id);deposit.amount=income;deposit.resource=e.carriedKind;}e.carried=Math.max(0,e.carried-accepted);if(e.carried===0)rt.returning.delete(e.id);if(e.carried===0&&finite&&(!node||node.amount<=0))finishOrder(s,e);}else move(s,e,depot,dt,radius(s,depot)+1);return;
 }
 if(!node||node.amount<=0){if(finite){finishOrder(s,e);return;}const next=s.resources.filter(n=>n.amount>0&&sameLevel(n,e)&&n.kind===(node?.kind??e.carriedKind)&&isVisible(s,e.side,n.x,n.y,levelOf(n))).sort((a,b)=>distance(e,a)-distance(e,b))[0];assign(s,e,next?{type:'gather',target:next.id}:{type:'idle'});return;}
 if(e.carried>0&&e.carriedKind!==node.kind){rt.returning.add(e.id);return;}
 if(distance(e,node)>1.1+ROUTE_SLACK){move(s,e,node,dt,1.1);return;}
 e.animation='attack';e.carriedKind=node.kind;const amount=Math.min(node.amount,dt*ECONOMY.harvestPerSecond*upgradeFactor(s,e,'gather')*economyGatherFactor(s,e,node)*(node.kind==='crystal'?.6:1),18-e.carried);node.amount-=amount;e.carried+=amount;
}
function construct(s:GameState,e:Entity,id:number,dt:number):void{
 const rawB=getEntityById(s,id);
 const b=rawB&&alive(rawB)&&sameLevel(rawB,e)&&isAllied(s,rawB.side,e.side)&&rawB.kind==='building'?rawB:undefined;
 if(!b){finishOrder(s,e);return;}if(!near(s,e,b,1.1+ROUTE_SLACK)){move(s,e,b,dt,radius(s,b)+1.1);return;}
 const def=buildingDef(s,b);e.animation='attack';if(b.progress<1){const amount=Math.min(1-b.progress,dt/def.buildTime);b.progress+=amount;b.hp=Math.min(b.maxHp,b.hp+amount*b.maxHp*.9);if(b.progress>=1){b.progress=1;emit(s,'build',b,undefined,'Construction complete');updatePopulation(s);}}
 else if(b.hp<b.maxHp){const p=s.players[e.side],amount=Math.min(b.maxHp-b.hp,dt*18,p.wood*10);p.wood=Math.max(0,p.wood-amount*.1);b.hp+=amount;}
 else{
  finishOrder(s,e);
  // Builders of a drop-off begin using it instead of standing beside it.
  if(e.order.type==='idle'&&(b.role==='hq'||b.role==='depot')&&b.side===e.side&&isNormalBuildingDefinition(def)){
   const deposit=e.carried>0&&visibleDeposit(s,e.side,b,DEPOT_GATHER_RADIUS,e.carriedKind)||visibleDeposit(s,e.side,b,DEPOT_GATHER_RADIUS);
   if(deposit)assign(s,e,{type:'gather',target:deposit.id});
  }
 }
}
function production(s:GameState,e:Entity,dt:number):void{
 if(e.progress<1||!e.queue.length)return;const role=e.queue[0],d=queuedUnitFor(s,e,0);if(s.players[e.side].population>=s.players[e.side].cap)return;
 if(e.trainProgress<1)e.trainProgress=Math.min(1,e.trainProgress+dt*economyProductionFactor(s,e)/d.trainTime);if(e.trainProgress<1)return;
 let point:Vec|undefined,fallback:Vec|undefined;const direction=turnOf(s,e.side);
 for(let ring=radius(s,e)+1;ring<=radius(s,e)+6&&!point;ring+=.5)for(const [dx,dy] of DIRECTIONS_24){
  const p={x:e.x+dx*ring*direction,y:e.y+dy*ring*direction,...(e.level===undefined?{}:{level:e.level})};
  if(!walkable(s,p.x,p.y,levelOf(e)))continue;
  fallback??=p;if(!isPocket(s,p,e.side)){point=p;break;}
 }
 point??=fallback;
 if(!point){refundCost(s,e.side,role,e.queueDefinitionIds?.[0],e.queuePaidCosts?.[0]);e.queue.shift();e.queueDefinitionIds?.shift();e.queuePaidCosts?.shift();e.trainProgress=0;return;}
 const u=spawnEntity(s,e.side,'unit',role,point.x,point.y,1,e.queueDefinitionIds?.[0],levelOf(e));recordEconomyPaid(s,u,e.queuePaidCosts?.[0]??d.cost);if(role!=='worker')runtime(s).producedFighters[e.side]++;e.trainProgress=0;e.queue.shift();e.queueDefinitionIds?.shift();e.queuePaidCosts?.shift();emit(s,'train',u);updatePopulation(s);if(e.rally){
  // A rally flag on a deposit puts new workers straight to work.
  const deposit=role==='worker'&&!economyUnitDefinition(s,u)?visibleDeposit(s,e.side,e.rally,RALLY_DEPOSIT_REACH):undefined;
  if(!deposit||!issueCommand(s,e.side,{type:'gather',ids:[u.id],target:deposit.id}))issueCommand(s,e.side,{type:'move',ids:[u.id],...e.rally});
 }
}
const sepCandidates:number[]=[];
/** Harvesting, approaching and returning workers pass through each other so a narrow deposit cannot jam. */
function gatherPhase(s:GameState,e:Entity):number{return e.role!=='worker'||e.order.type!=='gather'?0:runtime(s).returning.has(e.id)?1:e.animation==='attack'?2:3;}
/** Tiles a unit may drift in one step while it makes room. This is slower than any unit walks. */
const SPREAD_STEP=.022;
/** Ignore smaller gaps, so a settled group stands still. */
const SPREAD_SLACK=.06;
const MARCH_SPACE=.46,HARVEST_SPACE=.42;
const enum Spread {None,Standing,Marching,Harvesting}
/** Only units with nothing better to do make room. Fighting, holding, formed and dug-in units keep their place. */
function spreadMode(s:GameState,e:Entity):Spread{
 const order=e.order.type;
 if(order==='gather')return gatherPhase(s,e)===2?Spread.Harvesting:Spread.None;
 if(order!=='idle'&&order!=='move'&&order!=='attackMove'||e.cooldown>0||e.animation==='attack'||e.entrenchedAt!==undefined||e.siegeMode?.deployed||e.tactics?.formation||isCrewless(e))return Spread.None;
 if(order==='idle')return e.animation==='walk'?Spread.None:Spread.Standing;
 return e.role==='worker'?Spread.None:Spread.Marching;
}
function spreadSpace(e:Entity,mode:Spread):number{return mode===Spread.Standing?personalSpace(e):mode===Spread.Marching?MARCH_SPACE:HARVEST_SPACE;}
/** Drift by at most one spread step. A harvester slides round its deposit and so stays in reach of it. */
function spreadBy(s:GameState,e:Entity,dx:number,dy:number,around?:ResourceNode):boolean{
 let x=e.x+dx,y=e.y+dy;
 if(around){const from=length2D(e.x-around.x,e.y-around.y),to=length2D(x-around.x,y-around.y);if(to<.001)return false;x=around.x+(x-around.x)/to*from;y=around.y+(y-around.y)/to*from;}
 if(!walkable(s,x,y,e.level??0,e.side))return false;
 e.x=x;e.y=y;return true;
}
function separateUnits(s:GameState):void{
 const entities=s.entities,units:Entity[]=[];
 for(let i=0;i<entities.length;i++){const e=entities[i];if(e.kind==='unit'&&e.hp>0)units.push(e);}
 const n=units.length;
 if(n<2)return;
 const modes=new Map<number,Spread>();
 for(const e of units){const mode=spreadMode(s,e);if(mode!==Spread.None)modes.set(e.id,mode);}
 /** Friends in the same situation drift apart beyond the hard separation distance. */
 const spreadPair=(a:Entity,b:Entity,d:number):boolean=>{
  const mode=modes.get(a.id);
  if(mode===undefined||a.side!==b.side||modes.get(b.id)!==mode)return false;
  const gap=spreadSpace(a,mode)+spreadSpace(b,mode)-d;
  if(gap<=SPREAD_SLACK)return false;
  let deposit:ResourceNode|undefined;
  if(mode===Spread.Harvesting){
   const target=(a.order as {target:number}).target;
   if((b.order as {target:number}).target!==target||!(deposit=getResourceById(s,target)))return false;
  }
  const push=Math.min(gap*.08,SPREAD_STEP)/d,dx=(a.x-b.x)*push,dy=(a.y-b.y)*push;
  const movedA=spreadBy(s,a,dx,dy,deposit),movedB=spreadBy(s,b,-dx,-dy,deposit);
  return movedA||movedB;
 };
 const pushPair=(a:Entity,b:Entity):boolean=>{
  if(Math.abs(a.x-b.x)>=2||Math.abs(a.y-b.y)>=2||(a.level??0)!==(b.level??0))return false;
  const d=length2D(a.x-b.x,a.y-b.y);
  // Hard separation fades out as it nears its limit, so spreading must also act just below that limit.
  const spread=d>.4&&spreadPair(a,b,d);
  if(d>=.58)return spread;
  if(a.side===b.side){const phase=gatherPhase(s,a),other=gatherPhase(s,b);if(phase&&other&&phase!==other)return false;}
  const dx=d>.001?(a.x-b.x)/d:(a.id%2?1:-1),dy=d>.001?(a.y-b.y)/d:.3,push=(.58-d)*.22;
  const ax=a.x+dx*push,ay=a.y+dy*push,bx=b.x-dx*push,by=b.y-dy*push;
  let moved=false;
  if(!isCrewless(a)&&walkable(s,ax,ay,a.level??0,a.side)){a.x=ax;a.y=ay;moved=true;}
  if(!isCrewless(b)&&walkable(s,bx,by,b.level??0,b.side)){b.x=bx;b.y=by;moved=true;}
  return moved||spread;
 };
 if(n<=36){
  for(let i=0;i<n;i++){const a=units[i];for(let j=i+1;j<n;j++)pushPair(a,units[j]);}
  return;
 }
 // Spatial hash with cell size 2.0 (3x3 covers >=2.0 tiles beyond cell edges); exact ascending j order.
 const gridW=(s.width>>1)+2,gridH=(s.height>>1)+2,levelStride=gridW*gridH;
 const cells=new Map<number,number[]>();
 const unitCell=new Int32Array(n);
 const cellOf=(e:Entity)=>{const cx=Math.max(0,Math.min(gridW-1,Math.floor(e.x*.5))),cy=Math.max(0,Math.min(gridH-1,Math.floor(e.y*.5)));return (e.level??0)*levelStride+cy*gridW+cx;};
 for(let i=0;i<n;i++){
  const key=cellOf(units[i]);unitCell[i]=key;
  let bucket=cells.get(key);if(!bucket){bucket=[];cells.set(key,bucket);}bucket.push(i);
 }
 const moveCell=(idx:number)=>{
  const next=cellOf(units[idx]),prev=unitCell[idx];
  if(next===prev)return false;
  const oldBucket=cells.get(prev);
  if(oldBucket){const pos=oldBucket.indexOf(idx);if(pos!==-1)oldBucket.splice(pos,1);}
  let newBucket=cells.get(next);if(!newBucket){newBucket=[];cells.set(next,newBucket);}newBucket.push(idx);
  unitCell[idx]=next;
  return true;
 };
 for(let i=0;i<n;i++){
  const a=units[i],aKey=unitCell[i],aLevel=a.level??0,base=aLevel*levelStride;
  const local=aKey-base,cx=local%gridW,cy=(local-cx)/gridW;
  const x0=cx>0?cx-1:0,x1=cx+1<gridW?cx+1:gridW-1;
  const y0=cy>0?cy-1:0,y1=cy+1<gridH?cy+1:gridH-1;
  sepCandidates.length=0;
  for(let ny=y0;ny<=y1;ny++){
   const row=base+ny*gridW;
   for(let nx=x0;nx<=x1;nx++){
    const bucket=cells.get(row+nx);
    if(!bucket)continue;
    for(let k=0;k<bucket.length;k++){const j=bucket[k];if(j>i)sepCandidates.push(j);}
   }
  }
  const cLen=sepCandidates.length;
  for(let k=1;k<cLen;k++){const v=sepCandidates[k];let p=k-1;while(p>=0&&sepCandidates[p]>v){sepCandidates[p+1]=sepCandidates[p];p--;}sepCandidates[p+1]=v;}
  let aChanged=false;
  for(let k=0;k<cLen;k++){
   const j=sepCandidates[k];
   if(pushPair(a,units[j])){
    moveCell(j);
    if(moveCell(i)){
     aChanged=true;
     // Fallback for rare cell-crossing mid-loop to guarantee bit-identical pairs for remaining j.
     for(let r=j+1;r<n;r++){if(pushPair(a,units[r])){moveCell(r);moveCell(i);}}
     break;
    }
   }
  }
  if(aChanged)continue;
 }
}
// Units alive at the beginning of this step finish their attacks together.
// This prevents entity-array order from cancelling the other side's lethal hit.
function resolveHits(s:GameState):void{
 const rt=runtime(s),hitsList=rt.hits;
 if(hitsList.length){
  const groups=new Map<CombatTarget,Runtime['hits']>(),livingSources=new Set<number>();
  for(let i=0;i<hitsList.length;i++){
   const hit=hitsList[i];
   const src=getEntityById(s,hit.source.id);
   if(src&&src.hp>0)livingSources.add(src.id);
   let group=groups.get(hit.target);if(!group){group=[];groups.set(hit.target,group);}group.push(hit);
  }
  const hooks=stepHooksFor(s);
  const credit=(source:Pick<Entity,'id'|'side'> & {furyEligible?:boolean},target:CombatTarget,amount:number,killed=false)=>{
   const rawActor=getEntityById(s,source.id),actor=rawActor&&rawActor.side===source.side?rawActor:undefined;
   if((!isEntityTarget(target)||isHostile(s,source.side,target.side))&&(actor||source.furyEligible))recordFactionDamage(s,actor??{kind:'unit',side:source.side,illusion:false} as Entity,amount);
   if(actor&&isEntityTarget(target))creditCombat(s,actor,target,amount,killed,livingSources.has(actor.id));
  };
  for(const [target,hits] of [...groups].sort((a,b)=>a[0].id-b[0].id)){
   if(target.hp<=0)continue;
   if(!isEntityTarget(target)){const total=hits.reduce((n,h)=>n+h.amount,0),actual=Math.min(target.hp,total);target.hp=Math.max(0,target.hp-total);for(const hit of hits){hit.event.amount=total?actual*hit.amount/total:0;credit(hit.source,target,hit.event.amount);}
    if(target.hp===0){const killer=hits.reduce((best,h)=>h.amount>best.amount?h:best).source;if(isBridgeTarget(target))collapseBridge(s,target,killer.side,hooks.bridgeCollapse);else defeatCreature(s,target,killer.side);}continue;
   }
   if(target.kind==='unit')initializeTactics(s,target);const crew=target.tactics?.siegeCrew,crewHits=crew&&!crew.uncrewed?hits.filter(hit=>hit.crew):[],engineHits=crewHits.length?hits.filter(hit=>!crewHits.includes(hit)):hits;
   const crewDamage=crewHits.length?crewHits.reduce((n,h)=>n+h.amount,0):0;
   if(crew&&crewDamage>0){const actual=Math.min(crew.hp,crewDamage);for(const hit of crewHits){hit.event.amount=actual*hit.amount/crewDamage;credit(hit.source,target,hit.event.amount);}crew.hp=Math.max(0,crew.hp-crewDamage);if(crew.hp===0){crew.uncrewed=true;interruptWorldOrder(s,target);emit(s,'message',target,undefined,'Siege crew defeated: engine uncrewed');}}
   for(let i=0;i<engineHits.length;i++){const hit=engineHits[i];const protection=hit.ranged?interceptDirectionalShield(s,hit.source,target,hit.amount):undefined;if(protection){hit.amount=protection.remaining;for(const interception of protection.intercepted){const event=emit(s,'attack',hit.source,interception.bearer.id,'Shield intercepted shot');event.amount=interception.amount;credit(hit.source,interception.bearer,interception.amount);recordCombatExposure(s,interception.bearer);}}}
   let total=0;for(let i=0;i<engineHits.length;i++)total+=engineHits[i].amount;
   const networkAbsorbed=absorbFactionShield(s,target,total),shieldStrength=target.kind==='unit'?SHIELD_STRENGTH:1,ownAbsorbed=Math.min((target.shield??0)*shieldStrength,total-networkAbsorbed),absorbed=networkAbsorbed+ownAbsorbed,actual=Math.min(target.hp,total-absorbed)+absorbed;
   target.shield=Math.max(0,(target.shield??0)-ownAbsorbed/shieldStrength);target.hp=Math.max(0,target.hp-(total-absorbed));if(total||crewDamage)target.lastDamagedAt=s.time;
   for(let i=0;i<engineHits.length;i++){const hit=engineHits[i];hit.event.amount=total?actual*hit.amount/total:0;credit(hit.source,target,hit.event.amount);}
   if(actual>0){
    let exposed=false;
    for(let i=0;i<engineHits.length;i++){
     const hit=engineHits[i];
     if((hit.event.amount??0)>0&&isHostile(s,hit.source.side,target.side)){
      const rawActor=getEntityById(s,hit.source.id),actor=rawActor&&rawActor.side===hit.source.side?rawActor:undefined;
      if(!actor||!actor.illusion&&!actor.raised){exposed=true;break;}
     }
    }
    if(exposed)recordCombatExposure(s,target);
   }
   recordTacticsDamage(s,target,total-absorbed);if(total||crewDamage){let killerHit=hits[0];for(let i=1;i<hits.length;i++)if(hits[i].amount>killerHit.amount)killerHit=hits[i];const killer=killerHit.source;target.lastAttacker=killer.id;if(target.hp===0){credit(killer,target,0,true);die(s,target,undefined,killer.side);}}
  }
  rt.hits=[];
 }
 if(s.rules.standardDefeat){
  const n=s.players.length,entities=s.entities,idx=getActiveIndex(s),buildings=idx?idx.buildings:entities;
  const hasHq=new Uint8Array(n);
  for(let i=0;i<buildings.length;i++){const e=buildings[i];if(e.hp>0&&e.role==='hq'&&e.progress===1)hasHq[e.side]=1;}
  let livingTeam=-1,livingTeamCount=0,firstTeam=s.teams[0],multiTeam=false;
  for(let side=0;side<n;side++){
   const elim=hasHq[side]===0;
   s.eliminated[side]=elim;
   const t=s.teams[side];
   if(t!==firstTeam)multiTeam=true;
   if(!elim){if(livingTeamCount===0){livingTeam=t;livingTeamCount=1;}else if(t!==livingTeam)livingTeamCount=2;}
  }
  if(livingTeamCount===0)s.draw=true;
  else if(livingTeamCount===1&&multiTeam){s.winningTeam=livingTeam as Side;s.winner=s.teams.indexOf(s.winningTeam) as Side;}
 }
}
/** An engine that changes hands inside a gate would be stuck there. */
function leaveGate(s:GameState,e:Entity):void {
 if(walkable(s,e.x,e.y,levelOf(e),e.side))return;
 const free=openDestination(s,e,e,e.side);if(free){e.x=free.x;e.y=free.y;noteMoved(e);invalidateNavigation(s,e);}
}
function moveNeutral(s:GameState,actor:Entity|NeutralCreature,to:Vec,dt:number,reach:number):boolean {
 if('side' in actor)return move(s,actor,to,dt,reach);if(!sameLevel(actor,to))return false;
 const d=distance(actor,to);if(d<=reach){actor.path=[];return true;}
 if(!actor.path.length||distance(actor.path[actor.path.length-1],to)>reach+.7)actor.path=route(s,actor,to,reach);
 while(actor.path.length&&distance(actor,actor.path[0])<.08)actor.path.shift();const point=actor.path[0];if(!point)return false;
 const distanceTo=distance(actor,point),amount=Math.min(distanceTo,dt*1.7),next={x:actor.x+(point.x-actor.x)/distanceTo*amount,y:actor.y+(point.y-actor.y)/distanceTo*amount,level:levelOf(actor)};
 if(segmentWalkable(s,actor,next)){actor.x=next.x;actor.y=next.y;}else actor.path=[];
 return distance(actor,to)<=reach;
}
function neutralHooks(s:GameState){return stepHooksFor(s).neutral;}
const beforePos:Vec={x:0,y:0,level:0};
export function stepGame(s:GameState,dt:number):void{
 if(!scenarioStateRulesCompatible(s))throw new Error('This mission uses historical or unpinned simulation rules. It is available for inspection.');
 const before=s.tick,rt=runtime(s);rt.stepping=true;
 try{applyStep(s,dt);}finally{rt.stepping=false;aiRecoveryScopes.delete(s);}
 if(s.tick!==before){const scenario=scenarioSessionForState(s);if(scenario)afterScenarioStep(scenario,Math.min(dt,.25));}
 if(s.tick!==before)notifyStep(s,Math.min(dt,.25));
}
/** Damage of a shot from a tower. */
const TOWER_DAMAGE=19;
/** Damage that one point of a unit's shield stops. */
const SHIELD_STRENGTH=1.4;
/** Machines repair themselves at this many hit points a second, once their shield is full again. */
const SHIELDED_REPAIR=4;
/** Full Fury fades in about 29 seconds without attacking, so it rewards one long fight rather than a whole campaign. */
const FURY_DECAY=.035,FURY_PER_ATTACK=.14;
/**
 * At most one computer player decides in a step: the one that has waited longest. Players that become due together
 * therefore settle one step apart, which keeps the longest step short. Whoever decides later knows a little more, so
 * the first turn passes to the next player with every round and every seed.
 */
function nextAiDecision(s:GameState):Side|undefined{
 const {aiDecisionAt,aiDecisionTurns}=runtime(s),count=s.players.length,seed=Math.abs(Math.trunc(s.seed));let next:Side|undefined,nextPlace=0;
 for(let i=0;i<count;i++){
  const side=i as Side;
  if(s.controllers[side]!=='ai'||s.eliminated[side]||s.time+1e-9<aiDecisionAt[side])continue;
  const place=(side+seed+aiDecisionTurns[side])%count,earlier=next===undefined?-1:aiDecisionAt[side]-aiDecisionAt[next];
  if(earlier<-1e-9||earlier<1e-9&&place<nextPlace){next=side;nextPlace=place;}
 }
 return next;
}
/** Allied plans are remade once per round of decisions, and in every step while an attack waits for its launch. */
function teamCoordinationDue(s:GameState,decided:Side|undefined):boolean{
 if(runtime(s).teamAI.coordinator.waves.some(wave=>!wave.launched))return true;
 if(decided===undefined)return false;
 const interval=(side:Side)=>aiProfile(s.aiConfigs[side]).decisionInterval;
 return playerSides(s).every(side=>s.controllers[side]!=='ai'||s.eliminated[side]||interval(decided)<interval(side)||interval(decided)===interval(side)&&decided<=side);
}
/** Gates open for friends on the move and close behind them. Only the picture changes: who may pass is up to gateAdmits(). */
const GATE_OPENS=2.4,GATE_CLOSES=2.9,GATE_TICKS=4;
function stepGates(s:GameState,gates:readonly Entity[]):void {
 for(const gate of gates){
  if(gate.hp<=0||gate.progress<1)continue;
  if(gate.gateBarred){delete gate.gateOpen;continue;}
  const reach=gate.gateOpen?GATE_CLOSES:GATE_OPENS;let open=false;
  for(const e of s.entities){
   if(e.kind!=='unit'||e.hp<=0||!isAllied(s,e.side,gate.side))continue;
   const dx=Math.abs(e.x-gate.x),dy=Math.abs(e.y-gate.y);
   if(dx>reach||dy>reach||!sameLevel(e,gate))continue;
   if(e.animation==='walk'||dx<1.3&&dy<1.3){open=true;break;}
  }
  if(open)gate.gateOpen=true;else delete gate.gateOpen;
 }
}
function applyStep(s:GameState,dt:number):void{
 if(isGameOver(s)||!Number.isFinite(dt)||dt<=0)return;s.events=[];
 if(s.draft.status==='drafting'){tickDraft(s.draft,s.rules,draftPlayers(s),s.content);for(const side of playerSides(s))if(s.controllers[side]==='ai'&&s.draft.order[s.draft.turn]?.side===side){for(const id of s.draft.pool)if(applyDraftChoice(s.draft,s.rules,draftPlayers(s),side,id,s.content))break;}s.tick++;if(s.draft.turn===s.draft.order.length)finalizeDraft(s);return;}
 dt=Math.min(dt,.25);s.time+=dt;s.tick++;
 const hooks=stepHooksFor(s);
 beginActiveIndex(s);
 try{
  stepEnvironment(s,dt,hooks.environment);
  const rt=runtime(s);rt.hits=[];
  stepSpecialists(s,hooks.specialist);resolveSpecialistShots(s,hooks.specialist);stepVeterans(s);
  rt.fog-=dt;if(rt.fog<=0){refreshVisibility(s);rt.fog=.2;}
  rt.ai-=dt;if(rt.ai<=0){rt.aiTurns++;rt.ai+=1;}
  aiRecoveryScopes.set(s,new Map());
  const side=nextAiDecision(s);
  if(side!==undefined){
   rt.aiBatchTurns++;
   if(s.rules.mode!=='survival'||s.teams[side]===s.rules.survival.defenderTeam)runAI(s,side);
   else if(s.rules.stand)runSpecialistAI(s,side,c=>issueCommand(s,side,c));
   const requested=new Set(rt.teamAI.directives.filter(d=>d.recipient===side&&(d.status==='accepted'||d.status==='active')).flatMap(d=>d.assigned));
   objectiveAi(s,side,issueCommand,requested);const interval=aiProfile(s.aiConfigs[side]).decisionInterval,due=rt.aiDecisionAt[side]+interval;
   // Players of the same speed stay due together, so that their order can change.
   rt.aiDecisionAt[side]=due>s.time?due:s.time+interval;
  }
  if(s.rules.mode==='annihilation'&&teamCoordinationDue(s,side))runTeamCoordination(s);
  const entities=s.entities;
  for(let i=0;i<entities.length;i++){const actor=entities[i];if(actor.hp>0&&actor.tactics?.siegeCrew?.uncrewed)interruptWorldOrder(s,actor);}
  const econTasks=s.economy?.tasks;
  let economicActors:ReadonlySet<number>=EMPTY_ID_SET;
  if(econTasks&&econTasks.length){
   // Economy orders already cleared these states in older builds, so a saved
   // channel or construction order is the later command and must replace the job.
   for(let i=0;i<entities.length;i++){
    const actor=entities[i];
    if(actor.hp>0&&economyEntityBusy(s,actor)){
     const faction=actor.factionState,tunnel=faction?.tunnel,corpseOrder=faction?.corpseOrder,order=actor.order;
     if(tunnel||corpseOrder||order.type==='build'){interruptWorldOrder(s,actor,order.type==='build'?order:{type:'hold'});if(tunnel)faction!.tunnel=tunnel;if(corpseOrder)faction!.corpseOrder=corpseOrder;}
    }
   }
   for(let i=0;i<entities.length;i++){
    const actor=entities[i];
    if(actor.hp>0&&actor.specialistBuffs?.length&&economyEntityBusy(s,actor)){
     for(let k=0;k<actor.specialistBuffs.length;k++)if(actor.specialistBuffs[k].until>s.time&&actor.specialistBuffs[k].fearedFrom){interruptWorldOrder(s,actor);break;}
    }
   }
   const activeTasks=s.economy!.tasks;
   if(activeTasks.length){
    const set=new Set<number>();
    for(let i=0;i<activeTasks.length;i++)set.add(activeTasks[i].entityId);
    economicActors=set;
    // Older saves can contain a formation left behind when a later economy job took over.
    for(let i=0;i<entities.length;i++){const actor=entities[i];if(set.has(actor.id)&&actor.tactics?.formation){delete actor.tactics.formation;actor.order={type:'hold'};invalidateNavigation(s,actor);}}
   }
  }
  stepFactionSystems(s,dt,hooks.faction);
  tickEconomy(s,dt,economyHooks);
  const stepCount=entities.length;
  // Alternate the order. Whoever moves second may shoot first at a unit that just came into range, and players' units
  // stand in the list in the order of their corners.
  const forward=s.tick%2===0;
  beginNear(s);let previous:Entity|undefined;
  for(let i=0;i<stepCount;i++){
   const e=entities[forward?i:stepCount-1-i];
   if(previous)noteMoved(previous);previous=e;
   e.animTime+=dt;
   if(e.hp<=0){if(e.kind==='building'&&e.queue.length)refundQueue(s,e);continue;}
   if(e.expires&&s.time>=e.expires){die(s,e);continue;}
   e.cooldown=e.cooldown>dt?e.cooldown-dt:0;
   if(e.animation!=='attack'||e.animTime>.4)e.animation='idle';
   e.momentum=e.momentum>dt*FURY_DECAY?e.momentum-dt*FURY_DECAY:0;
   if(e.kind==='building'){
    const bdef=buildingDef(s,e);
    if(e.progress===1&&bdef.ability==='heal'){
     for(let j=0;j<entities.length;j++){const ally=entities[j];if(ally.hp>0&&ally.kind==='unit'&&!ally.illusion&&s.teams[ally.side]===s.teams[e.side]&&distance(ally,e)<6)ally.hp=Math.min(ally.maxHp,ally.hp+dt*2.5);}
    }
    if(e.research){e.researchProgress+=dt*economyResearchFactor(s,e)/upgradeFor(s,e.side,e.research).researchTime;if(e.researchProgress>=1)finishResearch(s,e);}
    if(e.queue.length)production(s,e,dt);
    if(e.role==='tower'&&e.progress===1&&!bdef.tags?.includes('beacon')){const b=enemy(s,e,7);if(b)fight(s,e,b,dt);}
    continue;
   }
   const d=unitDef(s,e),isCavalry=e.role==='cavalry'&&!e.illusion;
   if(isCavalry){beforePos.x=e.x;beforePos.y=e.y;beforePos.level=e.level??0;}
   if(stepFactionActor(s,e,dt,hooks.faction))continue;
   if(isCavalry)ageCharge(s,e,dt);
   const previousSide=e.side,tactics=updateTactics(s,e,dt,hooks.interrupt);
   if(e.side!==previousSide){dropArtifacts(s,e);leaveGate(s,e);}
   if(tactics.retreat){movementOrder(s,e,tactics.retreat,dt,1);if(isCavalry)updateCharge(s,e,beforePos,dt);continue;}
   if(tactics.skipCombat)continue;
   const capture=updateSiegeCapture(s,e,dt,hooks.interrupt);
   if(capture.complete&&capture.target){dropArtifacts(s,capture.target);leaveGate(s,capture.target);}
   if(capture.target&&!capture.complete){if(distance(e,capture.target)>1.3)move(s,e,capture.target,dt,1.2);if(isCavalry)updateCharge(s,e,beforePos,dt);continue;}
   if(e.maxShield&&s.time-(e.lastDamagedAt??-6)>=6){
    if((e.shield??0)<e.maxShield)e.shield=Math.min(e.maxShield,(e.shield??0)+4*dt);
    else if(e.hp<e.maxHp&&!e.illusion)e.hp=Math.min(e.maxHp,e.hp+SHIELDED_REPAIR*dt);
   }
   if(!e.illusion&&(d.ability==='raise'||d.ability==='ward'&&wardWorthwhile(s,e)))useAbility(s,e);
   const buffs=e.specialistBuffs;
   if(buffs&&buffs.length){
    let feared:Vec|undefined;
    for(let k=0;k<buffs.length;k++)if(buffs[k].until>s.time&&buffs[k].fearedFrom){feared=buffs[k].fearedFrom;break;}
    if(feared){const dx=e.x-feared.x,dy=e.y-feared.y,len=length2D(dx,dy)||1;move(s,e,{x:clamp(e.x+dx/len*3,.6,s.width-.6),y:clamp(e.y+dy/len*3,.6,s.height-.6),level:e.level??0},dt,.1);continue;}
   }
   if(economicActors.size&&economicActors.has(e.id))continue;
   const o=e.order;
   const isEconUnit=e.definitionId==='economy:caravan'&&!!economyUnitDefinition(s,e);
   if(isEconUnit&&o.type!=='move'&&o.type!=='traverse'){if(o.type!=='idle')finishOrder(s,e);continue;}
   if(s.world&&(o.type==='traverse'||o.type==='worldAttack'||o.type==='repairBridge')){if(processWorldAction(s,e,dt,hooks.worldAction))continue;}
   if(o.type==='worldAttack'||o.type==='captureSite'||o.type==='supportVillage'||o.type==='recruitVillage'){if(processNeutralOrder(s,e,dt,hooks.neutral))continue;}
   if(isEconUnit&&o.type!=='move')continue;
   // Holding units defend within weapon range without pursuing beyond their position.
   if(o.type==='hold'){
    const wr=weaponRange(s,e),b=enemy(s,e,wr,true);
    if(b&&near(s,e,b,wr)){fight(s,e,b,dt);if(!e.illusion&&(d.ability==='illusion'||d.ability==='heal'||d.ability==='surge'&&s.entities.some(a=>isAllied(s,a.side,e.side)&&alive(a)&&a.kind==='unit'&&a.hp<=a.maxHp-15&&distance(e,a)<surgeRadius(s,e))))useAbility(s,e);}
    continue;
   }
   if(o.type==='gather'){gather(s,e,o.target,dt);continue;}
   if(o.type==='build'){construct(s,e,o.target,dt);continue;}
   if(o.type==='move'){
    if(movementOrder(s,e,o,dt,.5)){if(e.tactics?.formation){e.tactics.formation.phase='formed';e.facing=e.tactics.formation.facing;assign(s,e,{type:'hold'});}else finishOrder(s,e);}
    if(isCavalry)updateCharge(s,e,beforePos,dt);continue;
   }
   if(o.type==='attack'){
    const rawB=getEntityById(s,o.target);
    const b=rawB&&rawB.hp>0&&(isHostile(s,rawB.side,e.side)||isCrewless(rawB))?rawB:undefined;
    if(!b||!sameLevel(e,b)||!canObserveTacticalEntity(s,e.side,b)){finishOrder(s,e);continue;}
    fight(s,e,b,dt);if(isCavalry)updateCharge(s,e,beforePos,dt);continue;
   }
   const b=enemy(s,e,d.role==='worker'?2:Math.min(d.sight,7))??recentAttacker(s,e);
   if(b){fight(s,e,b,dt);if(!e.illusion&&(d.ability==='illusion'||d.ability==='heal'||d.ability==='surge'&&s.entities.some(a=>isAllied(s,a.side,e.side)&&alive(a)&&a.kind==='unit'&&a.hp<=a.maxHp-15&&distance(e,a)<surgeRadius(s,e))))useAbility(s,e);}
   else if(o.type==='attackMove'&&movementOrder(s,e,o,dt,.65))finishOrder(s,e);
   if(isCavalry)updateCharge(s,e,beforePos,dt);
  }
  endNear();
  if(s.world){stepWorldActions(s);stepNeutralWorld(s,dt,hooks.neutral);}
  resolveProjectiles(s);resolveHits(s);updateBeacons(s);refreshFormations(s);
  if(s.economy)for(let i=0;i<s.entities.length;i++){const actor=s.entities[i];if(actor.hp<=0)onEconomyDeath(s,actor,economyHooks);}
  if(s.corpses.length){
   let expired=false;for(let i=0;i<s.corpses.length;i++)if(s.corpses[i].expires<=s.time){expired=true;break;}
   if(expired)s.corpses=s.corpses.filter(c=>c.expires>s.time);
  }
  separateUnits(s);
  const {gates}=getActiveIndex(s)!;if(gates.length&&s.tick%GATE_TICKS===0)stepGates(s,gates);
 }finally{endNear();endActiveIndex(s);}
 {
  let dropDead=false;
  for(let i=0;i<s.entities.length;i++){const e=s.entities[i];if(e.hp<=0&&e.animTime>=1.2){dropDead=true;break;}}
  if(dropDead)s.entities=s.entities.filter(e=>alive(e)||e.animTime<1.2);
 }
 updatePopulation(s);pruneTeamAssignments(s);evaluateObjectives(s,hooks.objectives);
}
function pruneTeamAssignments(s:GameState):void {
 const state=runtime(s).teamAI;
 if(!state.directives.length&&!state.coordinator.reservations.length&&!state.coordinator.waves.length&&!state.marches)return;
 const live=new Map(s.entities.filter(e=>alive(e)&&e.kind==='unit'&&e.role!=='worker'&&!e.illusion).map(e=>[e.id,e]));
 for(const d of state.directives)if(d.status==='accepted'||d.status==='active'){
  d.assigned=d.assigned.filter(id=>{const e=live.get(id);return e?.side===d.recipient&&!!d.destination&&sameLevel(e,d.destination);});
  if(!d.assigned.length)delete d.arrivedAt;
  if(s.time>=d.expiresAt||s.eliminated[d.issuer]||s.eliminated[d.recipient]||s.controllers[d.recipient]!=='ai'){d.status='failed';d.assigned=[];d.reason=s.time>=d.expiresAt?'Request expired.':'Ally is unavailable.';}
 }
 state.coordinator.reservations=state.coordinator.reservations.filter(r=>!s.eliminated[r.side]&&r.expiresAt>s.time&&(r.role==='expand'||r.ids.every(id=>{const e=live.get(id);return e?.side===r.side&&sameLevel(e,r.destination);})));
 state.coordinator.waves=state.coordinator.waves.flatMap(w=>{
  w.participants=w.participants.flatMap(p=>{const ids=p.ids.filter(id=>{const e=live.get(id);return e?.side===p.side&&!s.eliminated[p.side]&&sameLevel(e,w.target);});return ids.length?[{side:p.side,ids}]:[];});return w.participants.length?[w]:[];
 });
 if(state.marches)setMarches(state,state.marches.flatMap(m=>{
  const requested=new Set(state.directives.filter(d=>d.status==='accepted'||d.status==='active').flatMap(d=>d.assigned));
  m.participants=m.participants.flatMap(p=>{const ids=p.ids.filter(id=>{const e=live.get(id);return e?.side===p.side&&!s.eliminated[p.side]&&s.controllers[p.side]==='ai'&&!runtime(s).retreating[p.side].has(id)&&sameLevel(e,m.target)&&!requested.has(id);});return ids.length?[{side:p.side,ids}]:[];});
  if(m.leader!==undefined&&s.eliminated[m.leader])delete m.leader;
  return m.participants.length?[m]:[];
 }));
}
function setMarches(state:TeamAiState,marches:NonNullable<TeamAiState['marches']>):void {if(marches.length)state.marches=marches;else delete state.marches;}
/** Troops of one player that march with allies. Their owner's ordinary attack orders leave them alone. */
function marchingTroops(s:GameState,side:Side):Set<number> {
 return new Set((runtime(s).teamAI.marches??[]).flatMap(m=>m.participants.filter(p=>p.side===side).flatMap(p=>p.ids)));
}
export function alliedAiStatus(s:GameState,side:Side){return alliedAiObservation(s,side,runtimes.get(s)?.teamAI??emptyTeamAiState());}
/** Keep the faction's default recruits unless a draft or exclusion requires an admitted alternative. */
function aiRecruitDefinitions(s:GameState,side:Side):UnitDef[] {
 const age=playerAge(s.players[side]),available=availableUnits(s,side);
 return Object.values(factionFor(s,side).units).flatMap(def=>{
  const chosen=definitionAllowed(s,side,def.id)?def:available.find(candidate=>candidate.role===def.role&&!candidate.tags?.includes('hero')&&(candidate.age??1)<=age&&definitionAllowed(s,side,candidate.id));
  return chosen&&(chosen.age??1)<=age?[chosen]:[];
 });
}
/** Recovery considers only recruits the AI can select at its current age. */
function hasRecoverableAiIncome(s:GameState,side:Side,owned=s.entities.filter(e=>e.side===side&&alive(e))):boolean {
 const plan=aiRecruitPlan(s,side,owned);if(typeof plan==='boolean')return plan;
 const scope=aiRecoveryScopes.get(s);if(!scope)return computeRecoverableAiIncome(s,side,owned,plan);
 const p=s.players[side];
 // Commands in this batch can charge banks/queues, add buildings, or open gates.
 // Terrain, worker positions, cargo, resources and visibility stay fixed until
 // the batch ends. Include every command-mutable route or budget dependency.
 const key=JSON.stringify([p.wood,p.ore,p.crystal,p.population,p.cap,playerAge(p),s.nextId,owned.map(e=>[e.id,e.role,e.hp,e.progress,e.queue,e.order,runtime(s).returning.has(e.id)]),s.entities.filter(e=>e.kind==='building'&&(e.side===side||isVisible(s,side,e.x,e.y,levelOf(e)))).map(e=>[e.id,e.gateBarred,e.progress===1])]);
 const cached=scope.get(side);if(cached?.key===key)return cached.value;
 const value=computeRecoverableAiIncome(s,side,owned,plan);scope.set(side,{key,value});return value;
}
/** A worker this close to a deposit most often has a clear line to it. */
const NEARBY_WORKER=5;
interface AiRecoveryViewCache { exploredSize:number; worldRev:number; terrainRev:number; terrainRef:GameState['terrain']; view:GameState }
const aiRecoveryViews=new WeakMap<GameState,Map<Side,AiRecoveryViewCache>>();
interface AiRecruitPlan { definitions:UnitDef[]; recruits:UnitDef[]; workers:Entity[]; depots:Entity[]; buildings:Entity[] }
/** The answer, when the bank and the buildings alone decide it. Otherwise what the player could recruit and with whom. */
function aiRecruitPlan(s:GameState,side:Side,owned:Entity[]):boolean|AiRecruitPlan {
 const p=s.players[side],f=factionFor(s,side),age=playerAge(p),buildings=owned.filter(e=>e.kind==='building');
 // Queued recruits have already been charged, including named custom definitions.
 if(p.population<p.cap&&buildings.some(b=>b.role==='barracks'&&b.progress===1&&b.queue.some(role=>role!=='worker')))return true;
 const barracks=buildings.find(b=>b.role==='barracks'),factory=f.buildings.barracks,factoryCost=barracks?{wood:0,ore:0,crystal:0}:factory.cost;
 if(!barracks&&(buildingAgeRequired(factory)>age||!isNormalBuildingDefinition(factory)))return false;
 const definitions=aiRecruitDefinitions(s,side),recruits=definitions.filter(d=>d.role!=='worker').map(d=>({...d,cost:{wood:d.cost.wood+factoryCost.wood,ore:d.cost.ore+factoryCost.ore,crystal:d.cost.crystal+factoryCost.crystal}}));
 if(!recruits.length)return false;
 const bank:Cost=p;
 if(barracks?.progress===1&&recruits.some(d=>COST_KINDS.every(kind=>bank[kind]>=d.cost[kind])))return true;
 const workers=owned.filter(e=>e.kind==='unit'&&e.role==='worker'&&!e.illusion);
 if(workers.length&&recruits.some(d=>COST_KINDS.every(kind=>bank[kind]>=d.cost[kind])))return true;
 if(s.incomeFactors[side]<=0)return false;
 const depots=buildings.filter(b=>b.progress===1&&(b.role==='hq'||b.role==='depot'));
 return depots.length?{definitions,recruits,workers,depots,buildings}:false;
}
const COST_KINDS=['wood','ore','crystal'] as const;
function computeRecoverableAiIncome(s:GameState,side:Side,owned:Entity[],{definitions,recruits,workers,depots,buildings}:AiRecruitPlan):boolean {
 const p=s.players[side],kinds=COST_KINDS,bank:Cost={wood:p.wood,ore:p.ore,crystal:p.crystal};
 const nodes=s.resources.filter(n=>n.amount>0&&isVisible(s,side,n.x,n.y,levelOf(n)));
 // Unknown terrain stays optimistic. Hidden rocks, deposits and structures must
 // not alter an owned command or reveal whether an economy can recover.
 const cells=s.width*s.height,known=s.explored[side],worldRev=s.world?.revision??0,tRev=terrainRevision(s);
 let viewMap=aiRecoveryViews.get(s);if(!viewMap){viewMap=new Map();aiRecoveryViews.set(s,viewMap);}
 let cachedView=viewMap.get(side);
 const viewEntities=s.entities.filter(e=>e.side===side||isVisible(s,side,e.x,e.y,levelOf(e)));
 if(!cachedView||cachedView.exploredSize!==known.size||cachedView.worldRev!==worldRev||cachedView.terrainRev!==tRev||cachedView.terrainRef!==s.terrain){
  const seen=exploredTiles(s,side),terrain=s.terrain.map((tile,index)=>seen[index]?tile:'grass');
  const world=s.world?{...s.world,levels:s.world.levels.map(level=>({...level,terrain:level.terrain.map((tile,index)=>seen[level.id*cells+index]?tile:'grass'),elevation:level.elevation.map((height,index)=>seen[level.id*cells+index]?height:0)}))}:undefined;
  if(cachedView){
   Object.assign(cachedView.view,s,{entities:viewEntities,resources:nodes,terrain,world});
   cachedView.exploredSize=known.size;cachedView.worldRev=worldRev;cachedView.terrainRev=tRev;cachedView.terrainRef=s.terrain;
  }else{
   cachedView={exploredSize:known.size,worldRev,terrainRev:tRev,terrainRef:s.terrain,view:{...s,entities:viewEntities,resources:nodes,terrain,world}};
   viewMap.set(side,cachedView);
  }
 }else{
  cachedView.view.entities=viewEntities;cachedView.view.resources=nodes;cachedView.view.players=s.players;cachedView.view.teams=s.teams;cachedView.view.content=s.content;cachedView.view.width=s.width;cachedView.view.height=s.height;
 }
 const view=cachedView.view;
 // Nothing in the view changes while it is searched, so index it once like the state of a step.
 beginActiveIndex(view);
 try{return canRecoverIncome();}finally{endActiveIndex(view);}
 function canRecoverIncome():boolean{
 // Mirror production's first permitted spawn point, rather than the blocked
 // center. Each payable-worker budget charges its full cost once.
 const spawnPoint=(producer:Entity):Vec|undefined=>{
  const direction=turnOf(s,side);
  for(let ring=radius(s,producer)+1;ring<=radius(s,producer)+6;ring+=.5)for(const [dx,dy] of DIRECTIONS_24){const point={x:producer.x+dx*ring*direction,y:producer.y+dy*ring*direction,...(producer.level===undefined?{}:{level:producer.level})};if(walkable(view,point.x,point.y,levelOf(point)))return point;}
  return undefined;
 };
 const hqs=buildings.filter(b=>b.role==='hq'&&b.progress===1),worker=definitions.find(d=>d.role==='worker');
 const paid=hqs.filter(b=>b.queue.includes('worker')&&p.population<p.cap).flatMap(b=>{const point=spawnPoint(b);return point?[point]:[];});
 const collectors:Vec[]=[...workers,...paid],budgets:{collectors:Vec[];bank:Cost}[]=collectors.length?[{collectors,bank}]:[];
 if(worker&&p.population+reserved(s,side)<p.cap&&kinds.every(kind=>bank[kind]>=worker.cost[kind])){
  for(const producer of hqs.filter(b=>b.queue.length<5)){
   const point=spawnPoint(producer);if(point)budgets.push({collectors:[...collectors,point],bank:{wood:bank.wood-worker.cost.wood,ore:bank.ore-worker.cost.ore,crystal:bank.crystal-worker.cost.crystal}});
  }
 }
 if(!budgets.length)return false;
 // Workers share deposits, and deposits share places to stand at.
 const delivered=new Map<string,boolean>();
 const delivery=(from:Vec):boolean=>{const key=`${from.x},${from.y},${from.level??0}`;let value=delivered.get(key);if(value===undefined)delivered.set(key,value=canDeliver(from));return value;};
 const nearestDepot=(from:Vec):Entity|undefined=>depots.filter(b=>sameLevel(b,from)).sort((a,b)=>distance(from,a)-distance(from,b))[0];
 const deliversDirectly=(from:Vec,depot:Entity):boolean=>{
  const reach=radius(s,depot)+1,d=distance(from,depot);
  if(d<=reach)return true;
  const approach={x:depot.x+(from.x-depot.x)/d*reach,y:depot.y+(from.y-depot.y)/d*reach,...(from.level===undefined?{}:{level:from.level})};
  return segmentWalkable(view,from,approach,side);
 };
 const canDeliver=(from:Vec):boolean=>{
  const depot=nearestDepot(from);
  return !!depot&&(deliversDirectly(from,depot)||hasRoute(view,from,depot,radius(s,depot)+1,side));
 };
 const cargo:Cost={wood:0,ore:0,crystal:0};
 const distantHarvestPoint=(from:Vec,node:ResourceNode):Vec|undefined=>{
  const endpoint=route(view,from,node,1.1,side).at(-1);if(!endpoint)return undefined;
  if(distance(endpoint,node)<=1.2)return endpoint;
  return route(view,from,node,1,side).at(-1);
 };
 /** Where a worker beside a deposit, or with a clear line to it, stands to gather. */
 const directHarvestPoint=(from:Vec,node:ResourceNode):Vec|undefined=>{
  if(!sameLevel(from,node))return undefined;
  const d=distance(from,node);if(d<=1.2&&walkable(view,from.x,from.y,levelOf(from),side))return from;
  const approach={x:node.x+(from.x-node.x)/d*1.1,y:node.y+(from.y-node.y)/d*1.1,...(node.level===undefined?{}:{level:node.level})};
  return segmentWalkable(view,from,approach,side)?approach:undefined;
 };
 const canHarvest=(from:Vec,node:ResourceNode):boolean=>{
  if(!sameLevel(from,node))return false;
  const direct=directHarvestPoint(from,node);if(direct)return delivery(direct);
  // Most often every place to stand at a deposit can deliver, so no search is needed to pick one.
  const ends=distance(from,node)>1.2?routeEnds(view,from,node,1.1,side):undefined;
  if(ends?.some(end=>distance(end,node)<=1.2)&&ends.every(delivery))return true;
  const point=distantHarvestPoint(from,node);return !!point&&delivery(point);
 };
 // Any worker will do, and the answers are kept: the budgets share their workers.
 const harvestable=new Map<Vec[],Map<ResourceNode,boolean>>();
 const someHarvest=(collectors:Vec[],node:ResourceNode):boolean=>{
  let known=harvestable.get(collectors);if(!known)harvestable.set(collectors,known=new Map());
  let value=known.get(node);
  if(value===undefined)known.set(node,value=collectors.some(worker=>canHarvest(worker,node)));
  return value;
 };
 /** Deposits that a worker nearby plainly gathers from. Finding them needs no map of the ground. */
 const plainlyHarvest=(collectors:Vec[],node:ResourceNode):boolean=>collectors.some(worker=>{
  if(distance(worker,node)>NEARBY_WORKER)return false;
  const point=directHarvestPoint(worker,node),depot=point&&nearestDepot(point);return !!depot&&deliversDirectly(point!,depot);
 });
 // Each deposit and each cargo load is finite and can be counted only once.
 const enough=(harvests:typeof someHarvest)=>budgets.some(budget=>{
  const obtainable:Cost={wood:budget.bank.wood+cargo.wood,ore:budget.bank.ore+cargo.ore,crystal:budget.bank.crystal+cargo.crystal};
  for(const kind of kinds){
   const required=Math.max(...recruits.map(d=>d.cost[kind]));if(obtainable[kind]>=required)continue;
   for(const node of nodes.filter(n=>n.kind===kind)){
    if(harvests(budget.collectors,node))obtainable[kind]+=node.amount*s.incomeFactors[side];
    if(obtainable[kind]>=required)break;
   }
  }
  return recruits.some(d=>kinds.every(kind=>obtainable[kind]>=d.cost[kind]));
 });
 // More deposits and cargo never make the answer worse. The plain ones are most often enough.
 if(enough(plainlyHarvest)||enough(someHarvest))return true;
 for(const worker of workers){
  if(worker.carried<=0||!delivery(worker))continue;
  const gathering=worker.order.type==='gather',available=worker.order.type==='idle'||gathering;
  const current=gathering?s.resources.find(node=>node.id===(worker.order as {target:number}).target&&isVisible(s,side,node.x,node.y,levelOf(node))):undefined;
  const returning=gathering&&(runtime(s).returning.has(worker.id)||worker.carried>=18||!!current&&(current.amount<=0||current.kind!==worker.carriedKind));
  // A different-kind gather command sends cargo home before collection. A
  // partial same-kind load needs a collection route that fills or exhausts it.
  const trigger=available&&nodes.some(node=>sameLevel(node,worker)&&(node.kind!==worker.carriedKind||canHarvest(worker,node)));
  if(returning||trigger)cargo[worker.carriedKind]+=worker.carried*s.incomeFactors[side];
 }
 return kinds.some(kind=>cargo[kind]>0)&&enough(someHarvest);
 }
}
function coordinatedAiTeam(s:GameState,side:Side):boolean {
 if(s.rules.mode!=='annihilation')return false;
 const team=playerSides(s).filter(other=>s.controllers[other]==='ai'&&!s.eliminated[other]&&isAllied(s,side,other));
 if(team.length<2||!hasRecoverableAiIncome(s,side))return false;
 // Two commanders make a team, so the search for income stops at the second.
 let able=0;return team.some(other=>hasRecoverableAiIncome(s,other)&&++able>1);
}
function runTeamCoordination(s:GameState):void {
 const rt=runtime(s),reports:TeamAiReport[]=[];
 // One army at a time gathers. Later troops wait at home and form the next one.
 const meeting=new Set((rt.teamAI.marches??[]).filter(m=>m.phase==='gather').map(m=>m.teamId));
 for(const side of playerSides(s).filter(side=>s.controllers[side]==='ai'&&!s.eliminated[side])){
  const owned=s.entities.filter(e=>e.side===side&&alive(e)),hq=owned.find(e=>e.role==='hq'&&e.progress===1);if(!hq||!hasRecoverableAiIncome(s,side,owned))continue;
  const requested=new Set(rt.teamAI.directives.filter(d=>d.recipient===side&&(d.status==='accepted'||d.status==='active')).flatMap(d=>d.assigned));
  const marching=marchingTroops(s,side),army=owned.filter(e=>e.kind==='unit'&&e.role!=='worker'&&!e.illusion&&!rt.retreating[side].has(e.id)&&!requested.has(e.id)&&!marching.has(e.id)&&e.entrenchedAt===undefined&&sameLevel(e,hq));
  const seen=s.entities.filter(e=>alive(e)&&isHostile(s,side,e.side)&&isVisible(s,side,e.x,e.y,levelOf(e)));
  const enemies=playerSides(s).filter(other=>isHostile(s,side,other)&&!s.eliminated[other]);
  const targets:TeamAiReport['targets']=[...rt.knownEnemyBuildings[side]].map(([id,point])=>({key:`entity:${id}`,kind:point.role==='hq'?'hq':'building',x:point.x,y:point.y,...(point.level===undefined?{}:{level:point.level}),observer:side,seenAt:0}));
  for(const enemy of seen)targets.push({key:`entity:${enemy.id}`,kind:enemy.kind==='building'?(enemy.role==='hq'?'hq':'building'):'unit',x:enemy.x,y:enemy.y,...(enemy.level===undefined?{}:{level:enemy.level}),observer:side,seenAt:s.time});
  for(const enemy of enemies)if(!rt.clearedEnemyStarts[side].has(enemy))targets.push({key:`start:${enemy}`,kind:'start',...s.starts[enemy],observer:side,seenAt:0});
  targets.splice(0,targets.length,...targets.filter(target=>sameLevel(target,hq)));
  if(!targets.length){
   for(let y=4.5;y<s.height-3;y+=6)for(let x=4.5;x<s.width-3;x+=6){const tile=fogKey(s,{x,y,level:levelOf(hq)});if(!isVisible(s,side,x,y,levelOf(hq))&&!rt.searched[side].has(tile))targets.push({key:`search:${tile}`,kind:'start',x,y,...(hq.level===undefined?{}:{level:hq.level}),observer:side,seenAt:0});}
   targets.splice(0,targets.length,...targets.filter(target=>sameLevel(target,hq)));
  if(!targets.length){rt.searched[side].clear();const candidate={x:Math.floor(s.width*.5)+.5,y:Math.floor(s.height*.5)+.5,...(hq.level===undefined?{}:{level:hq.level})};targets.push({key:'search:middle',kind:'start',...candidate,observer:side,seenAt:0});}
  }
  const profile=aiProfile(s.aiConfigs[side]),f=factionFor(s,side),workers=owned.filter(e=>e.role==='worker'),available=s.resources.filter(n=>n.amount>300&&isVisible(s,side,n.x,n.y,levelOf(n)));
  const reservation=rt.teamAI.coordinator.reservations.find(r=>r.side===side&&r.role==='scout');
  const reservedScout=reservation?.ids.length?owned.find(e=>e.id===reservation.ids[0]):undefined;
  const scoutingNeeded=s.time>profile.scoutAt&&(!rt.initialScoutDispatched[side]||!!reservedScout&&distance(reservedScout,reservation!.destination)>2);
  const p=s.players[side],config=s.aiConfigs[side];
  const expansion=playerAge(p)>=2&&workers.length>=profile.expansionWorkers&&owned.filter(e=>e.role==='hq').length<2&&p.wood>=(config.personality==='expand'?340:400)&&p.ore>=(config.personality==='expand'?160:220)?available.filter(n=>sameLevel(n,hq)&&distance(n,hq)>14&&!s.entities.some(b=>(b.role==='hq'||b.role==='depot')&&alive(b)&&distance(b,n)<8&&isAllied(s,side,b.side)&&(b.side===side||isVisible(s,side,b.x,b.y,levelOf(b))))).sort((a,b)=>distance(a,hq)-distance(b,hq))[0]:undefined;
  const waveInterval=Math.max(15,65/f.ai.aggression*profile.waveIntervalFactor),waveReadyAt=rt.aiWave[side]+waveInterval,ordinary=Math.max(3,Math.ceil(f.ai.armySize*profile.attackSizeFactor));
  // Two halves make a proper army. After WAVE_PATIENCE intervals a pair of soldiers may join too.
  const joining=s.time-rt.aiWave[side]>waveInterval*WAVE_PATIENCE?2:Math.max(2,Math.ceil(ordinary*ALLIED_SHARE));
  reports.push({side,teamId:s.teams[side],time:s.time,hq:{x:hq.x,y:hq.y,...(hq.level===undefined?{}:{level:hq.level})},fighters:army.map(e=>({id:e.id,role:e.role as Exclude<UnitRole,'worker'>,x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level})})),
   threats:seen.filter(e=>distance(e,hq)<12).map(e=>({id:e.id,x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level})})),targets,readyToAttack:!meeting.has(s.teams[side])&&s.time>=(profile.gentle?.peaceUntil??0)&&army.length>=joining,soloReadyToAttack:!meeting.has(s.teams[side])&&s.time>=(profile.gentle?.peaceUntil??0)&&army.length>=ordinary,soloAttackSize:ordinary,waveReadyAt,scoutingNeeded,...(expansion?{expansion:{x:expansion.x,y:expansion.y,...(expansion.level===undefined?{}:{level:expansion.level})}}:{})});
 }
 const plan=coordinateTeamAi(rt.teamAI.coordinator,reports,s.time);rt.teamAI.coordinator=plan.coordinator;
 for(const assignment of plan.assignments){
  if(assignment.role==='attack'||assignment.role==='expand'||!assignment.ids.length)continue;
  const units=s.entities.filter(e=>e.side===assignment.side&&alive(e)&&assignment.ids.includes(e.id));
  const type=assignment.role==='defend'?'attackMove':'move';
  if(units.some(e=>e.order.type!==type||distance(e.order,assignment.destination)>groupRadius(units.length))){
   if(issueCommand(s,assignment.side,{type,ids:units.map(e=>e.id),...assignment.destination})&&assignment.role==='scout'){
    for(const member of reports.filter(r=>r.teamId===s.teams[assignment.side]))rt.initialScoutDispatched[member.side]=true;
   }
  }
 }
 // Apply all approved owners in the same step, regardless of their AI cadence.
 for(const launch of plan.launches){
  rt.aiWave[launch.side]=s.time;
  if(plan.assignments.some(a=>a.waveId===launch.waveId&&a.targetKey?.startsWith('search:')))rt.searched[launch.side].add(fogKey(s,launch.destination));
 }
 runMarches(s,plan.launches);
}
/** Start the marches of this step's launches, follow attacks of allied players, and move every march on by one round. */
function runMarches(s:GameState,launches:readonly TeamAiLaunch[]):void {
 const rt=runtime(s),state=rt.teamAI,marches=[...state.marches??[]];
 const visible=new Map<Side,Entity[]>(),known=new Map<Side,(Vec & {role:string})[]>();
 const seen=(side:Side)=>{let list=visible.get(side);if(!list)visible.set(side,list=s.entities.filter(e=>alive(e)&&isHostile(s,side,e.side)&&!isCrewless(e)&&isVisible(s,side,e.x,e.y,levelOf(e))));return list;};
 const hooks:MarchHooks={
  seen,speed:e=>unitDef(s,e).speed,visible:(side,at)=>isVisible(s,side,at.x,at.y,levelOf(at)),
  known:side=>{let list=known.get(side);if(!list){list=[...rt.knownEnemyBuildings[side].values(),...seen(side).filter(e=>e.kind==='building')];for(const other of playerSides(s))if(isHostile(s,side,other)&&!s.eliminated[other]&&!rt.clearedEnemyStarts[side].has(other))list.push({...s.starts[other],role:'hq'});known.set(side,list);}return list;},
  attackMove:(side,ids,to)=>{issueCommand(s,side,{type:'attackMove',ids,x:to.x,y:to.y,...(to.level===undefined?{}:{level:to.level})});},
  goHome:(side,ids)=>{const at=s.entities.find(e=>e.side===side&&alive(e)&&e.role==='barracks'&&e.rally)?.rally??s.starts[side];if(ids.length)issueCommand(s,side,{type:'move',ids,...at});}
 };
 const homes=(teamId:Side)=>s.entities.filter(e=>alive(e)&&e.role==='hq'&&s.teams[e.side]===teamId);
 const begin=(plan:Parameters<typeof startMarch>[2])=>{
  if(marches.length>=MAX_TEAM_MARCHES)return false;
  // Troops from an earlier attack that join a new one leave the old march.
  const ids=new Set(plan.participants.flatMap(p=>p.ids));for(const m of marches)for(const p of m.participants)p.ids=p.ids.filter(id=>!ids.has(id));
  marches.push(startMarch(s,hooks,plan));return true;
 };
 for(const waveId of new Set(launches.map(l=>l.waveId))){
  const parts=launches.filter(l=>l.waveId===waveId),participants:{side:Side;ids:number[]}[]=[];
  for(const part of parts){const known=participants.find(p=>p.side===part.side);if(known)known.ids.push(...part.ids);else participants.push({side:part.side,ids:[...part.ids]});}
  begin({id:waveId,teamId:s.teams[parts[0].side],target:parts[0].destination,participants});
 }
 for(const leader of playerSides(s)){
  if(s.controllers[leader]==='ai'||s.eliminated[leader]||marches.some(m=>m.leader===leader))continue;
  const helpers=playerSides(s).filter(side=>s.controllers[side]==='ai'&&!s.eliminated[side]&&isAllied(s,side,leader)&&s.time-rt.aiWave[side]>ALLY_ATTACK_PAUSE);if(!helpers.length)continue;
  const attack=allyAttack(s,leader,helpers[0],homes(s.teams[leader]),hooks);if(!attack)continue;
  const participants=helpers.flatMap(side=>{
   const hq=s.entities.find(e=>e.side===side&&alive(e)&&e.role==='hq');if(!hq||!sameLevel(hq,attack.target)||seen(side).some(e=>distance(e,hq)<12))return [];
   const busy=new Set([...marchingTroops(s,side),...state.directives.filter(d=>d.recipient===side&&(d.status==='accepted'||d.status==='active')).flatMap(d=>d.assigned),...state.coordinator.reservations.filter(r=>r.side===side).flatMap(r=>r.ids)]);
   const ids=s.entities.filter(e=>e.side===side&&alive(e)&&e.kind==='unit'&&e.role!=='worker'&&!e.illusion&&!isCrewless(e)&&!rt.retreating[side].has(e.id)&&!busy.has(e.id)&&e.id!==rt.expansionScout[side]&&e.entrenchedAt===undefined&&sameLevel(e,hq)).map(e=>e.id);
   return ids.length>=3?[{side,ids}]:[];
  });
  if(!participants.length||!begin({id:state.coordinator.nextWaveId,teamId:s.teams[leader],target:attack.target,leader,participants}))continue;
  state.coordinator.nextWaveId++;
  state.coordinator.waves=state.coordinator.waves.filter(w=>w.teamId!==s.teams[leader]);
  for(const {side} of participants){
   rt.aiWave[side]=s.time;const hq=s.entities.find(e=>e.side===side&&alive(e)&&e.role==='hq')!;
   const event=emit(s,'message',{side:leader,x:hq.x,y:hq.y,level:hq.level,id:hq.id},undefined,`${factionFor(s,side).name} joins your attack.`);if(hq.level===undefined)delete event.level;
  }
 }
 setMarches(state,marches.filter(m=>m.participants.some(p=>p.ids.length)&&stepMarch(s,m,hooks,homes(m.teamId))));
}

/** Seconds a regrouped soldier waits for reinforcements before fighting on without them. */
const RETREAT_LIMIT=45;
const MUSTER_DISTANCE=9;
/** Seconds after one attack before a commander joins an attack of another player. */
const ALLY_ATTACK_PAUSE=20;
/** Soldiers below HURT of their health go to a healing building, and leave it above HEALED. */
const HURT=.55,HEALED=.85,HEAL_REACH=5.5;
/** A hard commander considers a raid once in this many decisions, with at most so many riders. */
const RAID_DECISIONS=110,RAIDERS=5;
/** The share of its ordinary army that each commander brings to an allied attack. */
const ALLIED_SHARE=.6;
/** Troops on an allied march turn back for a threat at home only from this close, unless the base is badly outnumbered. */
const MARCH_RECALL=22,MARCH_RECALL_ODDS=3;
/** A long walk home under fire kills more troops than the fight does, so only troops near their rally point withdraw.
 * Troops already standing there defend it, except shielded ones, which recover their shields by stepping back. */
const WITHDRAW_DISTANCE=16,AT_RALLY=7;
/**
 * Reinforcements need this many seconds to reach the enemy, so an army on a large map must bring its strength with it.
 * Up to WAVE_FREE_TRAVEL seconds the ordinary army is enough. The army's own pace counts only half, the other half is
 * WAVE_PACE: otherwise the slowest faction would always strike with the largest army. An attack should also outnumber the fighters
 * seen lately, up to WAVE_LIMIT times the ordinary army. After WAVE_PATIENCE intervals the commander goes anyway.
 */
const WAVE_FREE_TRAVEL=12,WAVE_TRAVEL_SCALE=30,WAVE_PACE=2.2,WAVE_SUPERIORITY=1.25,WAVE_LIMIT=1.6,WAVE_PATIENCE=2,FIRST_WAVE_AT=270;
function waveSize(s:GameState,army:readonly Entity[],ordinary:number,travel:number,knownEnemies:number):number {
 if(!army.length)return ordinary;
 const speeds=army.map(e=>unitDef(s,e).speed).sort((a,b)=>a-b),seconds=travel/((speeds[Math.floor(speeds.length/2)]+WAVE_PACE)/2);
 return Math.ceil(Math.max(ordinary*(1+Math.max(0,seconds-WAVE_FREE_TRAVEL)/WAVE_TRAVEL_SCALE),Math.min(ordinary*WAVE_LIMIT,knownEnemies*WAVE_SUPERIORITY)));
}
/** Move an army on by one short leg, see nextLeg(). */
function marchTogether(s:GameState,side:Side,marchers:Entity[],target:Vec,seen:readonly Entity[]):void {
 const to=nextLeg(s,side,marchers,target,seen),moving=offCourse(marchers,to,marchers.length,to===target);
 if(moving.length)issueCommand(s,side,{type:'attackMove',ids:moving.map(e=>e.id),x:to.x,y:to.y,...(to.level===undefined?{}:{level:to.level})});
}
/** AI issues exactly the commands accepted for humans, using current visibility only. */
export function runAI(s:GameState,side:Side=1):void{
 if(isGameOver(s)||!s.players[side]||s.eliminated[side])return;const owned=s.entities.filter(e=>e.side===side&&alive(e)),workers=owned.filter(e=>e.kind==='unit'&&e.role==='worker'&&!economyUnitDefinition(s,e)),buildings=owned.filter(e=>e.kind==='building'),hq=buildings.find(e=>e.role==='hq');if(!hq)return;
 const f=factionFor(s,side),p=s.players[side],age=playerAge(p),config=s.aiConfigs[side],profile=aiProfile(config),{gentle,drive}=profile,rt=runtime(s);
 if(skipsAiDecision(config,++rt.aiDecisionTurns[side])){emit(s,'message',hq,undefined,'Easy commander hesitates before issuing orders.');return;}
 const available=s.resources.filter(n=>n.amount>0&&isVisible(s,side,n.x,n.y,levelOf(n)));
 const wantCrystal=(config.opening==='tower-defense'||buildings.some(b=>b.role==='barracks'))&&available.some(n=>n.kind==='crystal')?(p.crystal<40?2:p.crystal<100?1:0):0;
 // A driven commander gathers more of whatever it is short of.
 const woodShare=!drive?.6:p.wood>p.ore*2+150?.5:p.ore>p.wood+400?.82:p.ore>p.wood+100?.72:.62;
 const desired={wood:Math.max(1,Math.ceil((workers.length-wantCrystal)*woodShare)),ore:Math.max(1,workers.length-wantCrystal-Math.ceil((workers.length-wantCrystal)*woodShare)),crystal:wantCrystal};
 const assigned={wood:0,ore:0,crystal:0};
 for(const worker of workers){if(worker.order.type==='gather'){const n=s.resources.find(n=>n.id===(worker.order as {target:number}).target);if(n&&n.amount>0)assigned[n.kind]++;}}
 for(const worker of workers.filter(e=>e.order.type==='idle'||e.order.type==='gather')){
  const current=worker.order.type==='gather'?s.resources.find(n=>n.id===(worker.order as {target:number}).target):undefined;
  if(current&&current.amount>0&&assigned[current.kind]<=desired[current.kind])continue;
  const kinds=(['wood','ore','crystal'] as const).filter(k=>available.some(n=>n.kind===k)).sort((a,b)=>(desired[b]-assigned[b])-(desired[a]-assigned[a]));
  const kind=kinds[0];if(!kind)continue;
  const node=available.filter(n=>n.kind===kind).sort((a,b)=>distance(worker,a)-distance(worker,b))[0];
  if(node&&issueCommand(s,side,{type:'gather',ids:[worker.id],target:node.id})){if(current)assigned[current.kind]--;assigned[kind]++;}
 }

 // Resume paid foundations before committing workers to additional buildings.
 for(const site of buildings.filter(b=>b.progress<1)){
  const canReach=(w:Entity)=>hasRoute(s,w,site,radius(s,site)+1.1,side);
  const assignedBuilders=workers.filter(w=>w.order.type==='build'&&w.order.target===site.id);
  // Later buildings can enclose a foundation. Free a builder that waits outside, or nothing else is ever built.
  const stranded=assignedBuilders.filter(w=>w.animation==='idle'&&!near(s,w,site,1.1+ROUTE_SLACK)&&!canReach(w));
  if(stranded.length)issueCommand(s,side,{type:'stop',ids:stranded.map(w=>w.id)});
  if(assignedBuilders.length>stranded.length)continue;
  const builder=workers.filter(w=>(w.order.type==='idle'||w.order.type==='gather')&&!stranded.includes(w)&&canReach(w)).sort((a,b)=>distance(a,site)-distance(b,site))[0];
  if(builder)issueCommand(s,side,{type:'repair',ids:[builder.id],target:site.id});
 }
 const recruitDefinitions=aiRecruitDefinitions(s,side),workerDefinition=recruitDefinitions.find(d=>d.role==='worker');
 if(workerDefinition&&workers.length+ hq.queue.filter(r=>r==='worker').length<(drive?drive.workers[age-1]+profile.workerTarget-DEFAULT_WORKERS:age===1?profile.workerTarget:age===2?profile.workerTarget+6:profile.workerTarget+11)&&hq.queue.length<profile.trainingQueue)issueCommand(s,side,{type:'train',id:hq.id,role:'worker',...(workerDefinition.id===f.units.worker.id?{}:{definitionId:workerDefinition.id})});
 const researchPlan:UpgradeId[]=config.opening==='cavalry-raids'?['town-age','worker-harvest','worker-speed','citadel-age']:['worker-harvest','worker-speed','town-age','citadel-age'];
 // Buildings come after the ages, except for a commander that relies on them.
 const fortifying=config.personality==='fortify'||buildings.filter(b=>b.role==='tower').length>=2;
 if(fortifying)researchPlan.splice(3,0,'core:masonry');researchPlan.push('core:masonry');if(fortifying)researchPlan.push('core:tower-crews');
 if(hq.progress===1&&!hq.research&&workers.length>=7&&(config.personality!=='rush'||s.time>100))for(const id of researchPlan){const u=UPGRADES[id],spare=u.appliesToBuildings&&!fortifying?200:0;if(gentle&&(id==='town-age'&&s.time<gentle.townAgeAt||id==='citadel-age'&&s.time<gentle.citadelAgeAt))continue;if(u.building==='hq'&&!researchRequirement(s,side,id)&&p.wood>=u.cost.wood+(drive?40:120)+spare&&p.ore>=u.cost.ore+(drive?20:80)+spare&&p.crystal>=u.cost.crystal){issueCommand(s,side,{type:'research',id:hq.id,upgrade:id});break;}}
 // Claim an observed outer deposit with a new production/drop-off center.
 if(!s.rules.stand&&age>=2&&workers.length>=profile.expansionWorkers&&buildings.filter(b=>b.role==='hq').length<2&&!workers.some(w=>w.order.type==='build')&&p.wood>=(config.personality==='expand'?340:400)&&p.ore>=(config.personality==='expand'?160:220)&&(!coordinatedAiTeam(s,side)||rt.teamAI.coordinator.reservations.some(r=>r.side===side&&r.role==='expand'))){
  const deposit=available.filter(n=>n.amount>300&&distance(n,hq)>14&&!s.entities.some(b=>alive(b)&&isAllied(s,side,b.side)&&(b.side===side||isVisible(s,side,b.x,b.y))&&(b.role==='hq'||b.role==='depot'&&b.definitionId!==TROPHY_STANDARD.id)&&distance(b,n)<8)).sort((a,b)=>distance(a,hq)-distance(b,hq))[0];
  if(deposit){const builder=workers.filter(w=>w.order.type==='gather'||w.order.type==='idle').sort((a,b)=>distance(a,deposit)-distance(b,deposit))[0];
   if(builder){let placed=false;for(let r=4;r<=7&&!placed;r++)for(let i=0;i<24&&!placed;i+=2){const turn=turnOf(s,side),[dx,dy]=DIRECTIONS_24[i],x=deposit.x+Math.round(dx*r)*turn,y=deposit.y+Math.round(dy*r)*turn;if(canPlace(s,side,'hq',x,y))placed=issueCommand(s,side,{type:'build',ids:[builder.id],role:'hq',x,y});}}
  }
 }
 const queued=reserved(s,side);
 let buildRole:BuildingRole|undefined=openingBuilding(config,buildings.map(b=>b.role as BuildingRole));
 if(!buildRole){if(p.cap-p.population-queued<5&&p.cap<s.populationLimits[side]&&!buildings.some(b=>b.role==='depot'&&b.progress<1))buildRole='depot';else if(s.time>100&&!buildings.some(b=>b.role==='tower')||s.rules.stand&&p.crystal>=6&&buildings.filter(b=>b.role==='tower').length<standTowers(s))buildRole='tower';else if(s.time>180&&buildings.filter(b=>b.role==='barracks').length<(age>=2&&p.wood>600&&p.ore>300?5:(age>=2||s.time>420)&&p.wood>400?3:2))buildRole='barracks';}
 if(drive&&!s.rules.stand&&buildings.some(b=>b.role==='barracks'))buildRole=nextBuilding(drive);
 // Walls and distant expansions take long and must not hold up housing or barracks. A rich commander also raises
 // two buildings at once, to turn its surplus into troops.
 const busy=workers.flatMap(e=>e.order.type==='build'?[buildings.find(b=>b.id===(e.order as {target:number}).target)]:[]);
 const essential=busy.filter(b=>b&&!['wall','gate'].includes(b.role)&&distance(b,hq)<14).length,wealthy=buildRole==='barracks'&&p.wood>600&&p.ore>300;
 // Judging sites is slow, so a commander that thinks twice a second looks for them only every other time.
 if(buildRole&&(!drive||rt.aiDecisionTurns[side]%2)&&busy.length<3&&essential<(drive&&buildings.some(b=>b.role==='barracks')?drive.sites:wealthy?2:1)){const builder=workers.find(e=>e.order.type!=='build');if(builder){const dir=turnOf(s,side),size=f.buildings[buildRole].size;let placed=false,layout:BaseLayout|undefined;for(let r=5;r<=(drive?13:10)&&!placed;r+=2)for(let i=0;i<32&&!placed;i+=2){const [dx,dy]=DIRECTIONS_32[i],x=hq.x+Math.round(dx*r)*dir,y=hq.y+Math.round(dy*r)*dir;if(canPlace(s,side,buildRole,x,y)&&(layout??=new BaseLayout(s,side,hq)).keepsPassage(x,y,size))placed=issueCommand(s,side,{type:'build',ids:[builder.id],role:buildRole,x,y});}}}
 // A short defensive screen beside the tower leaves a gate in the army's route.
 if((!drive||config.personality==='fortify')&&age>=2&&p.wood>220&&p.ore>160&&!workers.some(w=>w.order.type==='build')){
  const tower=buildings.find(b=>b.role==='tower'&&b.progress===1),builder=workers.find(w=>w.order.type==='gather'||w.order.type==='idle');
  if(tower&&builder){const dir=turnOf(s,side);const slots:[BuildingRole,number,number][]=[['gate',0,3.5],['wall',-1.5,3.5],['wall',1.5,3.5],['wall',-2.5,3.5],['wall',2.5,3.5]];
   for(const [role,dx,dy] of slots){const x=tower.x+dx*dir,y=tower.y+dy*dir;if(buildings.some(b=>length2D(b.x-x,b.y-y)<.4))continue;if(canPlace(s,side,role,x,y)&&(role==='gate'||new BaseLayout(s,side,hq).keepsPassage(x,y,1))&&issueCommand(s,side,{type:'build',ids:[builder.id],role,x,y}))break;}
  }
 }
 const army=owned.filter(e=>e.kind==='unit'&&e.role!=='worker'&&!e.illusion&&!isCrewless(e));
 const visibleEnemy=s.entities.filter(e=>isHostile(s,e.side,side)&&alive(e)&&e.kind==='unit'&&isVisible(s,side,e.x,e.y,levelOf(e)));
 const planned=[...army.filter(e=>!e.raised).map(e=>e.role),...buildings.flatMap(e=>e.queue).filter(r=>r!=='worker')];
 rememberObservedUnits(rt.knownEnemyUnits[side],visibleEnemy,s.time);
 const weights=counterWeights(f,config,rt.knownEnemyUnits[side].values());
 const roles=recruitDefinitions.filter(d=>d.role!=='worker').map(d=>d.role);
 for(const b of buildings.filter(e=>e.role==='barracks'&&e.progress===1)){
  if(age>=2&&!b.research&&army.length>=5)for(const d of militaryResearch(s,side,'barracks',army,config))if(p.wood>d.cost.wood+180&&p.ore>d.cost.ore+120&&p.crystal>=d.cost.crystal&&issueCommand(s,side,{type:'research',id:b.id,upgrade:d.id}))break;
  if(b.queue.length>=profile.trainingQueue||gentle&&planned.length>=gentleSize(gentle.army,gentle.armyGrowth,s.time))continue;
  const commander=availableUnits(s,side).find(d=>d.tags?.includes('hero'));if(commander&&!gentle&&age>=2&&army.length>=5&&!heroRecruitmentReason(s,side,commander.id)&&p.wood>commander.cost.wood+(drive?60:220)&&p.ore>commander.cost.ore+(drive?40:160)&&p.crystal>=commander.cost.crystal&&issueCommand(s,side,{type:'train',id:b.id,role:commander.role,definitionId:commander.id}))continue;
  // Maintain a small defensive force, then save enough to advance.
  const nextAge:UpgradeId|undefined=age===1?'town-age':age===2?'citadel-age':undefined;
  if(nextAge&&army.length>=7&&!hq.research&&s.time>(age===1?150:380)&&!visibleEnemy.some(e=>distance(e,hq)<14)&&p.wood<UPGRADES[nextAge].cost.wood+120)continue;
  // Crystal comes in slowly. Train something else meanwhile, instead of leaving the barracks idle.
  const payable=roles.filter(role=>p.crystal>=recruitDefinitions.find(d=>d.role===role)!.cost.crystal);
  const role=chooseAiRecruit(payable.length?payable:roles,planned,weights);if(!role)continue;
  const definition=recruitDefinitions.find(d=>d.role===role)!;
  if(issueCommand(s,side,{type:'train',id:b.id,role,...(definition.id===f.units[role].id?{}:{definitionId:definition.id})}))planned.push(role);
 }
 // Evaluate after spending and recruitment so newly paid fighters count.
 // Every required resource must be payable or recoverable through observed routes.
 // Count finite owned cargo and paid queues, but never inspect deposits in the fog.
 const incomeRecoverable=hasRecoverableAiIncome(s,side);
 // Emplace within firing distance, and pack up when the position has no targets.
 const packed=new Set<number>();
 for(const unit of army.filter(e=>unitDef(s,e).ability==='entrench')){
 const target=enemy(s,unit,unitDef(s,unit).range+(unit.role==='special'?3:0),true);
 if(target&&unit.entrenchedAt===undefined)issueCommand(s,side,{type:'ability',ids:[unit.id]});
 else if(!target&&unit.entrenchedAt!==undefined&&issueCommand(s,side,{type:'ability',ids:[unit.id]}))packed.add(unit.id);
 }
 // Troops ignore an abandoned siege engine, so one must not draw every wave or alarm the base.
 const seen=s.entities.filter(e=>isHostile(s,e.side,side)&&alive(e)&&!isCrewless(e)&&isVisible(s,side,e.x,e.y,levelOf(e)));const threat=seen.find(e=>distance(e,hq)<12)??(s.rules.stand?standThreat(s,seen):undefined);
 const remembered=rt.knownEnemyBuildings[side];
 for(const [id,point] of remembered)if(isVisible(s,side,point.x,point.y,levelOf(point))&&!seen.some(e=>e.id===id))remembered.delete(id);
 for(const e of seen)if(e.kind==='building')remembered.set(e.id,{x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level}),role:e.role});
 const enemySides=playerSides(s).filter(other=>isHostile(s,side,other)&&!s.eliminated[other]);const enemySide=enemySides.sort((a,b)=>distance(hq,s.starts[a])-distance(hq,s.starts[b]))[0];if(enemySide===undefined)return;const enemyStart=s.starts[enemySide];
 // Muster ahead of the buildings. Closer in, later construction closes round the waiting troops.
 const enemyDistance=distance(hq,enemyStart)||1,muster=Math.min(MUSTER_DISTANCE,enemyDistance*.3)/enemyDistance;
 const forward={x:hq.x+(enemyStart.x-hq.x)*muster,y:hq.y+(enemyStart.y-hq.y)*muster};
 const rally=commandDestination(s,side,forward,hq)??{x:hq.x+4,y:hq.y};
 // Production buildings usually share one flag, so judge each flag once.
 const flags=new Map<string,boolean>(),sealed=(at:Vec)=>{const key=`${at.x},${at.y},${levelOf(at)}`;let pocket=flags.get(key);if(pocket===undefined)flags.set(key,pocket=isPocket(s,at,side));return pocket;};
 for(const producer of buildings.filter(e=>e.role==='barracks'&&e.progress===1&&(!e.rally||sealed(e.rally))))issueCommand(s,side,{type:'setRally',ids:[producer.id],...rally});
 const retreats=rt.retreating[side];
 for(const [id,record] of retreats){const soldier=army.find(e=>e.id===id);if(!soldier){retreats.delete(id);continue;}if(s.time>=record.until&&(!incomeRecoverable||s.time>=record.until+RETREAT_LIMIT||rt.producedFighters[side]>record.produced&&distance(soldier,rally)<9&&army.some(reinforcement=>!reinforcement.raised&&reinforcement.id>record.afterId&&distance(reinforcement,rally)<6&&!retreats.has(reinforcement.id))))retreats.delete(id);}
 for(const soldier of army){
  if(!incomeRecoverable||retreats.has(soldier.id)||distance(soldier,hq)<9)continue;
  const enemies=seen.filter(e=>(e.kind==='unit'&&e.role!=='worker'||e.role==='tower')&&distance(e,soldier)<7);
  const allies=army.filter(e=>distance(e,soldier)<7&&!retreats.has(e.id));
  if(shouldRetreat(config,soldier,allies,enemies)&&(soldier.maxShield||distance(soldier,rally)>AT_RALLY)&&distance(soldier,rally)<WITHDRAW_DISTANCE&&issueCommand(s,side,{type:'move',ids:[soldier.id],...rally})){retreats.set(soldier.id,{until:s.time+profile.regroupSeconds,produced:rt.producedFighters[side],afterId:s.nextId-1});emit(s,'message',soldier,undefined,'Retreating to rally with reinforcements.');}
 }
 const tacticalArmy=army.filter(e=>!retreats.has(e.id));
 const directiveIds=processAllyDirectives(s,side,rt.teamAI,tacticalArmy.filter(e=>e.entrenchedAt===undefined),!!threat,(viewer,x,y,level)=>isVisible(s,viewer,x,y,level),(owner,command)=>issueCommand(s,owner,command));
 // An allied march keeps its troops, unless the base needs them.
 const marching=marchingTroops(s,side);
 if(threat&&marching.size){
  const raiders=seen.filter(e=>e.kind==='unit'&&e.role!=='worker'&&distance(e,hq)<16).length,guards=tacticalArmy.filter(e=>!marching.has(e.id)&&distance(e,hq)<20).length;
  for(const e of tacticalArmy)if(marching.has(e.id)&&(distance(e,hq)<MARCH_RECALL||raiders>=guards+MARCH_RECALL_ODDS))marching.delete(e.id);
  for(const march of rt.teamAI.marches??[])for(const p of march.participants)if(p.side===side)p.ids=p.ids.filter(id=>marching.has(id));
 }
 const healing=threat||!incomeRecoverable||config.difficulty==='easy'?new Set<number>():sendToHeal();
 const readyArmy=tacticalArmy.filter(e=>!directiveIds.has(e.id)&&!marching.has(e.id)&&!healing.has(e.id));if(isVisible(s,side,enemyStart.x,enemyStart.y,levelOf(enemyStart))&&!seen.some(e=>e.role==='hq'&&distance(e,enemyStart)<4))rt.clearedEnemyStarts[side].add(enemySide);rt.enemyStartCleared[side]=rt.clearedEnemyStarts[side].has(enemySide);

 // In a stand nobody marches out: troops fight what comes near and return to their flag.
 if(s.rules.stand){
  const strays=threat?tacticalArmy.filter(e=>e.order.type!=='attack'&&e.entrenchedAt===undefined):readyArmy.filter(e=>e.order.type==='idle'&&e.entrenchedAt===undefined&&distance(e,rally)>AT_RALLY),to=threat??rally;
  if(strays.length)issueCommand(s,side,{type:'attackMove',ids:strays.map(e=>e.id),x:to.x,y:to.y,...(to.level===undefined?{}:{level:to.level})});
  fieldTactics();
  return;
 }
 if(coordinatedAiTeam(s,side)&&incomeRecoverable){
  if(threat){const defenders=tacticalArmy.filter(e=>e.order.type!=='attack'&&e.entrenchedAt===undefined&&!marching.has(e.id));if(defenders.length)issueCommand(s,side,{type:'attackMove',ids:defenders.map(e=>e.id),x:threat.x,y:threat.y,...(threat.level===undefined?{}:{level:threat.level})});}
  else defendOutposts();
  fieldTactics();
  return;
 }

 if(incomeRecoverable&&age>=2&&(s.mapSize==='large'||s.mapSize==='huge')&&!rt.expansionScoutDispatched[side]&&readyArmy.length>=3){
  const scout=readyArmy.find(e=>e.role==='cavalry')??readyArmy.find(e=>e.role==='melee');
  const x=Math.floor(s.width*.23)+.5,y=Math.floor(s.height*.58)+.5;
  if(scout&&issueCommand(s,side,{type:'move',ids:[scout.id],x:s.starts[side].x<s.width/2?x:s.width-x,y:s.starts[side].y<s.height/2?y:s.height-y})){rt.expansionScout[side]=scout.id;rt.expansionScoutDispatched[side]=true;}
 }
 if(rt.expansionScout[side]!==null&&!army.some(e=>e.id===rt.expansionScout[side]&&e.order.type==='move'))rt.expansionScout[side]=null;

 const raidTarget=config.personality==='raid'?seen.find(e=>e.role==='worker')??seen.find(e=>e.role==='depot'):undefined;
 const target=raidTarget??seen.find(e=>e.kind==='building'&&e.role==='hq')??[...remembered.values()].find(e=>e.role==='hq')??seen[0]??[...remembered.values()][0];
 // Packing up or finishing a skirmish leaves troops idle in the field. Send them on with
 // the wave instead of leaving them exposed until the next one gathers at home.
 const advance:Vec|undefined=target??(rt.enemyStartCleared[side]?undefined:enemyStart);
 const inField=readyArmy.filter(e=>e.order.type==='idle'&&e.entrenchedAt===undefined&&e.id!==rt.expansionScout[side]&&distance(e,hq)>14);
 const rejoining=inField.length>=3?inField:inField.filter(e=>packed.has(e.id));
 const keepsTogether=config.difficulty!=='easy'&&incomeRecoverable&&config.personality!=='raid';
 const marchers=!keepsTogether||threat||!advance?[]:readyArmy.filter(e=>e.entrenchedAt===undefined&&e.id!==rt.expansionScout[side]&&sameLevel(e,advance)&&(e.order.type==='attackMove'?distance(e.order,hq)>14||distance(e,hq)>14:e.order.type==='idle'&&distance(e,hq)>14));
 if(marchers.length>=3&&advance)marchTogether(s,side,marchers,advance,seen);
 else if(!threat&&advance&&rejoining.length)issueCommand(s,side,{type:'attackMove',ids:rejoining.map(e=>e.id),x:advance.x,y:advance.y});

 const waveInterval=Math.max(15,65/f.ai.aggression*profile.waveIntervalFactor*(drive?.waveInterval??1)),ordinaryWave=Math.max(3,Math.ceil(f.ai.armySize*profile.attackSizeFactor*(drive?.wave??1)));
 const party=gentle?gentleSize(gentle.party,gentle.partyGrowth,s.time,gentle.peaceUntil):Infinity;
 if(threat){const ready=tacticalArmy.filter(e=>e.order.type!=='attack'&&e.entrenchedAt===undefined&&!marching.has(e.id));if(ready.length)issueCommand(s,side,{type:'attackMove',ids:ready.map(e=>e.id),x:threat.x,y:threat.y});}
 else if(defendOutposts()){} else if(gentle&&incomeRecoverable&&s.time<gentle.peaceUntil){}
 else if(s.time-rt.aiWave[side]>waveInterval&&readyArmy.length>=(!incomeRecoverable?1:gentle?party:s.time-Math.max(FIRST_WAVE_AT,rt.aiWave[side])>waveInterval*WAVE_PATIENCE?ordinaryWave:waveSize(s,readyArmy,ordinaryWave,enemyDistance,rt.knownEnemyUnits[side].size))){
 let destination:Vec=target??enemyStart;
 if(!target&&rt.enemyStartCleared[side]){
  // Search the fog after clearing the known enemy base. Never inspect hidden HQs.
  const origin=readyArmy[0],candidates:Vec[]=[];
  for(let y=4.5;y<s.height-3;y+=6)for(let x=4.5;x<s.width-3;x+=6)if(!isVisible(s,side,x,y)&&!rt.searched[side].has(Math.floor(y)*s.width+Math.floor(x)))candidates.push({x,y});
  if(candidates.length){destination=candidates.sort((a,b)=>distance(origin,a)-distance(origin,b))[0];rt.searched[side].add(Math.floor(destination.y)*s.width+Math.floor(destination.x));}else rt.searched[side].clear();
 }
issueCommand(s,side,{type:'attackMove',ids:readyArmy.filter(e=>e.entrenchedAt===undefined&&(!incomeRecoverable||e.id!==rt.expansionScout[side])).slice(0,incomeRecoverable?party:Infinity).map(e=>e.id),x:destination.x,y:destination.y});rt.aiWave[side]=s.time;
 }else if(!rt.initialScoutDispatched[side]&&s.time>(gentle?gentle.peaceUntil:profile.scoutAt)&&readyArmy.length&&readyArmy.every(e=>e.order.type==='idle')){const scout=readyArmy[0];if(issueCommand(s,side,{type:'attackMove',ids:[scout.id],x:hq.x+(enemyStart.x-hq.x)*.7,y:hq.y+(enemyStart.y-hq.y)*.7}))rt.initialScoutDispatched[side]=true;}
 fieldTactics();
 startRaid();
 /** Housing ahead of need, then barracks for as long as the income outruns the ones that stand. */
 function nextBuilding(plan:Drive):BuildingRole|undefined {
  const of=(role:BuildingRole)=>buildings.filter(b=>b.role===role),rising=(role:BuildingRole)=>of(role).filter(b=>b.progress<1).length;
  const halls=of('barracks'),room=p.cap+rising('depot')*10-p.population-queued;
  if(room<4+halls.length*1.5&&p.cap+rising('depot')*10<s.populationLimits[side]&&rising('depot')<2)return 'depot';
  if(s.time>plan.towerAt&&!of('tower').length||config.personality==='fortify'&&of('tower').length<2&&s.time>150)return 'tower';
  // Three barracks can use what comes in before Town Age. After that every spare coin should become another one.
  const enough=age===1&&!hq!.research?Math.min(3,plan.barracks):plan.barracks;
  if(halls.length<enough&&rising('barracks')<(p.wood>500?3:2)&&halls.every(b=>b.progress<1||b.queue.length>0))return 'barracks';
  return undefined;
 }
 /** Badly hurt soldiers at home rest beside a building that heals, and miss the next attack until they are fit. */
 function sendToHeal():Set<number> {
  const resting=new Set<number>(),places=buildings.filter(b=>b.progress===1&&buildingDef(s,b).ability==='heal');if(!places.length)return resting;
  for(const e of tacticalArmy){
   if(e.hp>=e.maxHp*HEALED||e.maxShield||e.order.type!=='idle'&&e.order.type!=='move'||e.entrenchedAt!==undefined||directiveIds.has(e.id)||marching.has(e.id)||distance(e,hq!)>20)continue;
   const place=places.reduce((best,b)=>distance(e,b)<distance(e,best)?b:best),away=distance(e,place);
   if(away<HEAL_REACH)resting.add(e.id);
   else if(away<22&&e.hp<e.maxHp*HURT&&(e.order.type==='move'&&distance(e.order,place)<HEAL_REACH||issueCommand(s,side,{type:'move',ids:[e.id],x:place.x+(e.x-place.x)/away*3,y:place.y+(e.y-place.y)/away*3,...(e.level===undefined?{}:{level:e.level})})))resting.add(e.id);
  }
  return resting;
 }
 function defendOutposts():boolean {
  const idle=readyArmy.filter(e=>e.entrenchedAt===undefined&&e.id!==rt.expansionScout[side]&&distance(e,hq!)<20&&!(e.order.type==='attackMove'&&distance(e.order,hq!)>20&&distance(e,hq!)>14));
  const defense=outpostDefense(s,hq!,owned,idle,seen);
  return !!defense&&issueCommand(s,side,{type:'attackMove',ids:defense.ids,x:defense.target.x,y:defense.target.y,...(defense.target.level===undefined?{}:{level:defense.target.level})});
 }
 /** Hard commanders send riders that have nothing to do against outer depots and the workers around them. */
 function startRaid():void {
  if(!drive||threat||s.rules.mode!=='annihilation'||rt.aiDecisionTurns[side]%RAID_DECISIONS||(rt.teamAI.marches?.length??0)>=MAX_TEAM_MARCHES)return;
  const riders=readyArmy.filter(e=>e.role==='cavalry'&&e.order.type==='idle'&&distance(e,hq!)<20&&sameLevel(e,hq!)).slice(0,RAIDERS);if(riders.length<3)return;
  const base=[...remembered.values()].filter(b=>b.role==='hq'),goal=[...remembered.values()].filter(b=>b.role==='depot'&&base.every(b2=>distance(b,b2)>5)&&sameLevel(b,hq!)).sort((a,b)=>distance(a,hq!)-distance(b,hq!))[0]??seen.find(e=>e.role==='worker'&&sameLevel(e,hq!)&&base.every(b=>distance(b,e)>5));if(!goal)return;
  const state=rt.teamAI;(state.marches??=[]).push(startMarch(s,{speed:e=>unitDef(s,e).speed} as MarchHooks,{id:state.coordinator.nextWaveId++,teamId:s.teams[side],target:goal,raid:true,participants:[{side,ids:riders.map(e=>e.id)}]}));
 }
 function fieldTactics():void {
  if(config.difficulty!=='easy')for(const command of [warChant(s,side,army,seen),trophyStandard(s,side,army,seen)])if(command)issueCommand(s,side,command);
  if(drive){
   const shooters=army.flatMap(unit=>{const def=unitDef(s,unit);return def.range>2.2&&def.role!=='siege'&&!retreats.has(unit.id)&&!directiveIds.has(unit.id)?[{unit,range:weaponRange(s,unit),damage:def.damage}]:[];});
   for(const order of volley(shooters,seen,!!drive.kite))issueCommand(s,side,order);
  }
  runSpecialistAI(s,side,c=>issueCommand(s,side,c));
 }
}

/** Scripted attacks share shields, combat credit and the ordinary death cleanup. */
export function applyScenarioDamage(s:GameState,source:Entity,target:Entity,amount:number,options:{armorPiercing?:boolean;text?:string}={}):boolean {
 if(isGameOver(s)||!Number.isFinite(amount)||amount<=0||amount>1e9||!s.entities.includes(source)||!s.entities.includes(target)||source.hp<=0||target.hp<=0||!sameLevel(source,target))return false;
 const rt=runtime(s),before=rt.hits.length;
 specialistHooks(s).damage(source,target,amount,{armorPiercing:options.armorPiercing});
 if(rt.hits.length===before)return false;
 if(options.text)rt.hits.at(-1)!.event.text=options.text;
 resolveHits(s);return true;
}
/** Constructor for validated deterministic systems; the caller charges costs and checks rules. */
export function spawnDefinition(s:GameState,side:Side,kind:Entity['kind'],definitionId:string,x:number,y:number,progress=1,level?:number):Entity {const d=kind==='unit'?availableUnits(s,side).find(d=>d.id===definitionId):availableBuildings(s,side).find(d=>d.id===definitionId);if(!d)throw new Error('Definition is absent from player content.');return spawnEntity(s,side,kind,d.role,x,y,progress,definitionId,level??0);}

function specialistHooks(s:GameState):SpecialistHooks {return stepHooksFor(s).specialist;}
const economyHooks:EconomyHooks={visible:(s,side,p)=>isVisible(s,side,p.x,p.y,p.level??0),allied:isAllied,spawn:spawnEntity,die,assign:interruptWorldOrder,invalidateNavigation,move,canPlace:(s,side,x,y,level)=>canPlace(s,side,'depot',x,y,'economy:warehouse',level),radius,buildingDef,unitDef};
