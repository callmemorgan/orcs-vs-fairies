import { noteMoved } from './near-index';
import { isBridgeTarget, isEntityTarget } from './combat-targets';
import type { CombatTarget } from './combat-targets';
import { bumpTerrainRevision, elevationAt } from './world-map';
import { getActiveIndex, getEntityById } from './step-cache';
import { isCrewless } from './tactics';
import type { ArtilleryModification } from './faction-systems';
import { DIRECTIONS_32, length2D } from './geometry';
import { ABILITIES } from './content';
import { availableUnits, buildingFor, unitFor } from './content-registry';
import { commanderAdmissionReason } from './commander-rules';
import { walkable } from './navigation';
import { terrainAt } from './maps';
import { promotionChoices as importPromotionChoices, specialistState } from './unit-progression';
import type { Command, Cost, Entity, GameState, Side, TerrainKind, Vec } from './types';
import type { SiegePayload, SpecialistAbility, SpecialistBuff, SpecialistSource } from './specialist-types';
export type { SiegePayload } from './specialist-types';
export interface SpecialistHooks {
 damage:(source:Entity|SpecialistSource,target:CombatTarget,amount:number,options?:{armorPiercing?:boolean;ranged?:boolean})=>void;
 die:(actor:Entity,text:string)=>void;
 spawn:(side:Side,kind:Entity['kind'],definitionId:string,x:number,y:number,progress?:number,level?:number)=>Entity;
 interrupt?:(actor:Entity)=>void;
 recordPaid?:(actor:Entity,cost:Cost)=>void;
 setTerrain?:(point:Vec,kind:TerrainKind)=>boolean;
 terrainRevision?:(point:Vec)=>number;
 impactTargets?:()=>CombatTarget[];
 targetDistance?:(at:Vec,target:CombatTarget)=>number;
 targetRadius?:(target:CombatTarget)=>number;
 ignite?:(point:Vec,source:SpecialistSource)=>void;
}
const sameLevel=(a:Vec,b:Vec)=>(a.level??0)===(b.level??0);
const dist=(a:Vec,b:Vec)=>sameLevel(a,b)?length2D(a.x-b.x,a.y-b.y):Infinity;
const allied=(s:GameState,a:{side:Side},b:{side:Side})=>s.teams[a.side]===s.teams[b.side];
const visible=(s:GameState,side:Side,p:Vec)=>s.visible[side].has((p.level??0)*s.width*s.height+Math.floor(p.y)*s.width+Math.floor(p.x));
const active=(e:Entity)=>e.hp>0&&e.kind==='unit'&&!e.illusion&&!e.raised;
function relocate(actor:Entity,point:Vec,hooks:SpecialistHooks):void {actor.x=point.x;actor.y=point.y;noteMoved(actor);actor.path=[];actor.entrenchedAt=undefined;actor.order={type:'idle'};delete actor.orderQueue;hooks.interrupt?.(actor);}
const targeted=new Set<SpecialistAbility>(['iron-command','queen-step','thane-ward','soul-drain','admiral-wave','prime-shield','forest-leap','shield-dash']);
const allAbilities=new Set<SpecialistAbility>(['iron-command','queen-step','thane-ward','soul-drain','admiral-wave','prime-shield','impact-fury','forest-leap','armored-brace','terror','wet-surge','shield-dash','incendiary-shell','rooting-shell','ammunition-cannon','corpse-shell','flood-shell','powered-beam']);
export function abilityNeedsTarget(s:GameState,e:Entity):boolean {return targeted.has(unitFor(s,e).ability as SpecialistAbility);}
function buff(s:GameState,e:Entity,value:Omit<SpecialistBuff,'until'>,seconds:number):void {e.specialistBuffs??=[];if(e.specialistBuffs.length>=64)e.specialistBuffs.shift();e.specialistBuffs.push({...value,until:s.time+seconds});}
export function heroRecruitmentReason(s:GameState,side:Side,definitionId:string):string|undefined {
 const def=s.players[side]&&availableUnits(s,side).find(def=>def.id===definitionId);if(!def?.tags?.includes('hero'))return undefined;
 return commanderAdmissionReason(s,side);
}
export function commanderDied(s:GameState,e:Entity):void {if(e.kind!=='unit'||e.illusion||e.raised||!unitFor(s,e).tags?.includes('hero'))return;const id=unitFor(s,e).id;if(!availableUnits(s,e.side).some(def=>def.id===id))return;const p=s.players[e.side];p.heroRecovery??=[];p.heroRecovery=p.heroRecovery.filter(r=>r.definitionId!==id);p.heroRecovery.push({definitionId:id,availableAt:s.time+30});}
export function specialistAbility(s:GameState,e:Entity,c:Extract<Command,{type:'ability'}>,hooks:SpecialistHooks):boolean|undefined {
 const ability=unitFor(s,e).ability as SpecialistAbility;if(!allAbilities.has(ability))return undefined;
 if(!active(e)||(e.abilityReadyAt??0)>s.time)return false;
 const target=c.target===undefined?undefined:s.entities.find(target=>target.id===c.target&&target.hp>0),point=c.x===undefined?target:{x:c.x,y:c.y!,level:c.level??e.level};
 const validPoint=(range:number)=>!!point&&Number.isFinite(point.x)&&Number.isFinite(point.y)&&point.x>=.5&&point.y>=.5&&point.x<=s.width-.5&&point.y<=s.height-.5&&dist(e,point)<=range&&visible(s,e.side,point);
 const nearby=(point:Vec,radius:number)=>s.entities.filter(target=>active(target)&&dist(target,point)<=radius);
 switch(ability){
  case 'iron-command':if(!validPoint(8))return false;for(const ally of nearby(point!,5))if(allied(s,e,ally))buff(s,ally,{damageFactor:1.25},8);break;
  case 'queen-step':if(!validPoint(7)||!fieldWalkable(s,point!))return false;relocate(e,point!,hooks);for(const ally of nearby(e,4))if(allied(s,e,ally))ally.hp=Math.min(ally.maxHp,ally.hp+35);break;
  case 'thane-ward':if(!target||!active(target)||!allied(s,e,target)||dist(e,target)>8||!visible(s,e.side,target))return false;target.hp=Math.min(target.maxHp,target.hp+80);buff(s,target,{armor:4},10);break;
  case 'soul-drain':if(!target||!active(target)||allied(s,e,target)||dist(e,target)>7||!visible(s,e.side,target))return false;hooks.damage(e,target,60);e.hp=Math.min(e.maxHp,e.hp+45);break;
  case 'admiral-wave':if(!validPoint(8))return false;for(const actor of nearby(point!,4))if(allied(s,e,actor))actor.hp=Math.min(actor.maxHp,actor.hp+50);else hooks.damage(e,actor,35);break;
  case 'prime-shield':if(!target||!active(target)||!allied(s,e,target)||!target.maxShield||dist(e,target)>8||!visible(s,e.side,target))return false;target.shield=target.maxShield;buff(s,target,{armor:4},10);break;
  case 'impact-fury':buff(s,e,{damageFactor:1.35},6);e.momentum=1;break;
  case 'forest-leap':if(!validPoint(5)||!fieldWalkable(s,point!))return false;relocate(e,point!,hooks);break;
  case 'armored-brace':buff(s,e,{armor:5,speedFactor:.75},8);break;
  case 'terror':{let count=0;for(const hostile of nearby(e,4))if(!allied(s,e,hostile)&&hostile.role!=='siege'){buff(s,hostile,{fearedFrom:{x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level})}},3);count++;}if(!count)return false;break;}
  case 'wet-surge':if(!['mud','shallows'].includes(fieldTerrainAt(s,e)))return false;buff(s,e,{speedFactor:1.6,damageFactor:1.2},8);break;
  case 'shield-dash':if(!validPoint(4)||!fieldWalkable(s,point!)||(e.shield??0)<15)return false;e.shield!-=15;relocate(e,point!,hooks);break;
  case 'incendiary-shell':if(s.players[e.side].wood<8||e.siegeMode?.prepared)return false;s.players[e.side].wood-=8;e.siegeMode??={ammo:0,deployed:false};e.siegeMode.prepared='incendiary';break;
  case 'rooting-shell':if(s.players[e.side].crystal<6||e.siegeMode?.prepared)return false;s.players[e.side].crystal-=6;e.siegeMode??={ammo:0,deployed:false};e.siegeMode.prepared='rooting';break;
  case 'ammunition-cannon':if(e.animation==='walk')return false;if(e.siegeMode&&!e.siegeMode.deployed&&e.siegeMode.ammo>0){e.siegeMode.deployed=true;e.order={type:'hold'};break;}if(s.players[e.side].ore<15||(e.siegeMode?.ammo??0)>5)return false;s.players[e.side].ore-=15;e.siegeMode??={ammo:0,deployed:false};e.siegeMode.ammo+=5;e.siegeMode.deployed=true;e.order={type:'hold'};break;
  case 'corpse-shell':{if(e.siegeMode?.prepared)return false;const corpse=s.corpses.find(c=>c.expires>s.time&&dist(e,c)<=6&&visible(s,e.side,c));if(!corpse)return false;s.corpses=s.corpses.filter(c=>c.id!==corpse.id);e.siegeMode??={ammo:0,deployed:false};e.siegeMode.prepared='corpse';break;}
  case 'flood-shell':if(s.players[e.side].crystal<6||e.siegeMode?.prepared)return false;s.players[e.side].crystal-=6;e.siegeMode??={ammo:0,deployed:false};e.siegeMode.prepared='flood';break;
  case 'powered-beam':if(s.players[e.side].crystal<8||(e.siegeMode?.ammo??0)>4)return false;s.players[e.side].crystal-=8;e.siegeMode??={ammo:0,deployed:false};e.siegeMode.ammo+=4;break;
 }
 e.abilityReadyAt=s.time+ABILITIES[ability].cooldown;s.events.push({type:'ability',side:e.side,x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level}),source:e.id,text:ABILITIES[ability].name,target:target?.id});return true;
}
export function prepareSiegeShot(s:GameState,e:Entity):SiegePayload|false|undefined {
 if(e.kind!=='unit'||e.role!=='siege')return undefined;const ability=unitFor(s,e).ability,mode=e.siegeMode;
 if(ability==='ammunition-cannon'){if(!mode?.deployed||mode.ammo<=0)return false;mode.ammo--;return {kind:'cannon',damageFactor:1.5,armorPiercing:false,radius:0};}
 if(ability==='powered-beam'){if(!mode||mode.ammo<=0)return false;mode.ammo--;return {kind:'beam',damageFactor:1,armorPiercing:true,radius:0};}
 const prepared=mode?.prepared;if(!prepared)return undefined;delete mode!.prepared;return {kind:prepared,damageFactor:prepared==='corpse'?1.4:1,armorPiercing:false,radius:prepared==='corpse'?2.5:2};
}
/** undefined follows the normal weapon path, false blocks an unloaded cannon. */
export function specialistShotReady(s:GameState,e:Entity):boolean {const ability=unitFor(s,e).ability;return ability==='ammunition-cannon'?!!e.siegeMode?.deployed&&(e.siegeMode.ammo??0)>0:ability==='powered-beam'?(e.siegeMode?.ammo??0)>0:true;}
export function launchSpecialistShot(s:GameState,e:Entity,target:CombatTarget,rawDamage:number,modification?:ArtilleryModification):boolean|undefined {
 if(e.illusion)return undefined;if(!specialistShotReady(s,e))return false;const player=s.players[e.side];if(modification==='incendiary'&&(player.wood<15||player.ore<5))return false;const payload=prepareSiegeShot(s,e);if(payload===undefined)return undefined;if(payload===false)return false;if(modification==='incendiary'){player.wood-=15;player.ore-=5;}
 const state=specialistState(s);state.nextShotId??=1;state.shots??=[];state.shots.push({id:state.nextShotId++,source:{id:e.id,side:e.side,definitionId:unitFor(s,e).id,faction:e.definitionFaction??s.players[e.side].faction,elevation:elevationAt(s,e),x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level})},target:{x:target.x,y:target.y,...(target.level===undefined?{}:{level:target.level})},rawDamage,buildingMultiplier:unitFor(s,e).buildingDamageMultiplier??1,payload,modification,impactAt:s.time+.25+dist(e,target)/12});
 s.events.push({type:'ability',side:e.side,x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level}),source:e.id,target:target.id,text:'Specialist siege shot launched.'});return true;
}
 export function resolveSpecialistShots(s:GameState,hooks:SpecialistHooks):void {
 const state=s.specialists;if(!state?.shots?.length)return;const pending:NonNullable<typeof state.shots>=[];
 const friendlyFire=(s as GameState & {rules?:{friendlyFire?:boolean};friendlyFire?:boolean}).rules?.friendlyFire??(s as GameState & {friendlyFire?:boolean}).friendlyFire??true;
 let targets:CombatTarget[]|undefined;
 for(const shot of state.shots){if(shot.impactAt>s.time){pending.push(shot);continue;}
  const radius=Math.max(shot.payload.radius,shot.modification==='grapeshot'?2.5:0);
  targets??=hooks.impactTargets?.()??s.entities;
  for(const actor of targets){const entity=isEntityTarget(actor),building=isBridgeTarget(actor)||entity&&actor.kind==='building';if(actor.hp<=0||(hooks.targetDistance?.(shot.target,actor)??dist(actor,shot.target))>(radius||.75)+(entity&&actor.kind==='building'?buildingFor(s,actor).size/2:0)||!friendlyFire&&entity&&allied(s,shot.source,actor)&&!isCrewless(actor))continue;
   const falloff=radius?1-.4*Math.min(1,(hooks.targetDistance?.(shot.target,actor)??dist(actor,shot.target))/radius):1;
   hooks.damage(shot.source,actor,shot.rawDamage*shot.payload.damageFactor*(building?shot.buildingMultiplier:1)*(shot.modification==='stone'&&building?1.25:shot.modification==='grapeshot'&&!building?1.5:1)*falloff,{armorPiercing:shot.payload.armorPiercing,ranged:true});
   if(!entity||!active(actor))continue;
   if(shot.payload.kind==='rooting')buff(s,actor,{rooted:true},4);else if(shot.payload.kind==='flood')buff(s,actor,{speedFactor:.5},6);else if(shot.payload.kind==='incendiary'||shot.modification==='incendiary'){actor.burning??=[];if(actor.burning.length>=64)actor.burning.shift();actor.burning.push({source:shot.source.id,side:shot.source.side,origin:{x:shot.source.x,y:shot.source.y,...(shot.source.level===undefined?{}:{level:shot.source.level})},until:s.time+6,nextAt:s.time+1,damage:5});}
  }
  if(shot.payload.kind==='incendiary'||shot.modification==='incendiary')hooks.ignite?.(shot.target,shot.source);
  s.events.push({type:'ability',side:shot.source.side,x:shot.target.x,y:shot.target.y,...(shot.target.level===undefined?{}:{level:shot.target.level}),source:shot.source.id,text:`${shot.payload.kind} impact.`});
 }
 state.shots=pending;
}
function fieldWalkable(s:GameState,point:Vec):boolean {return walkable(s,point.x,point.y,point.level??0);}
function fieldTerrainAt(s:GameState,point:Vec):TerrainKind {return terrainAt(s,point.x,point.y,point.level??0);}
function fieldSetTerrain(s:GameState,point:Vec,kind:TerrainKind,hooks:SpecialistHooks):boolean {if(hooks.setTerrain)return hooks.setTerrain(point,kind);if((point.level??0)!==0)return false;const index=Math.floor(point.y)*s.width+Math.floor(point.x);if(index<0||index>=s.terrain.length)return false;s.terrain[index]=kind;bumpTerrainRevision(s);for(const e of s.entities)e.path=[];return true;}
export function engineerBuild(s:GameState,side:Side,c:Extract<Command,{type:'engineerBuild'}>,hooks:SpecialistHooks):boolean {
 const engineers=s.entities.filter(e=>e.side===side&&c.ids.includes(e.id)&&active(e)&&unitFor(s,e).tags?.includes('engineer')),point={x:Math.floor(c.x)+.5,y:Math.floor(c.y)+.5,...(c.level===undefined?{}:{level:c.level})};
 if(!Number.isFinite(c.x)||!Number.isFinite(c.y)||!engineers.some(e=>dist(e,point)<=4)||!visible(s,side,point))return false;
 const player=s.players[side],cost:Cost=c.kind==='bridge'?{wood:60,ore:0,crystal:0}:{wood:35,ore:15,crystal:0};if(player.wood<cost.wood||player.ore<cost.ore)return false;
 const state=specialistState(s);
 let barricade:Entity|undefined;
 if(c.kind==='bridge'){
  const tiles=[-1,0,1].map(dx=>({...point,x:point.x+dx})),world=(s as GameState & {world?:{bridges?:Array<{level:number;tiles:number[]}>}}).world;if(world?.bridges?.some(bridge=>bridge.level===(point.level??0)&&bridge.tiles.some(tile=>tiles.some(p=>Math.floor(p.y)*s.width+Math.floor(p.x)===tile))))return false;if(tiles.some(tile=>tile.x<.5||tile.x>s.width-.5||tile.y<.5||tile.y>s.height-.5)||!tiles.some(tile=>fieldTerrainAt(s,tile)==='water')||tiles.some(tile=>!['water','shallows','grass','road'].includes(fieldTerrainAt(s,tile))||!visible(s,side,tile)||state.structures.some(item=>item.expires>s.time&&item.tiles?.some(prior=>dist(prior,tile)<.1))))return false;
  const saved=tiles.map(tile=>({...tile,previous:fieldTerrainAt(s,tile),placed:'bridge'}));const installed:typeof saved=[];
  for(const tile of saved){if(!fieldSetTerrain(s,tile,'bridge',hooks)){for(const prior of installed)fieldSetTerrain(s,prior,prior.previous as TerrainKind,hooks);return false;}if(hooks.terrainRevision)(tile as typeof tile & {stamp?:number}).stamp=hooks.terrainRevision(tile);installed.push(tile);}
  state.structures.push({id:state.nextStructureId++,kind:'bridge',owner:side,expires:s.time+60,tiles:saved});
 }else{
  if(point.x<.5||point.y<.5||point.x>s.width-.5||point.y>s.height-.5||!fieldWalkable(s,point)||s.entities.some(e=>e.hp>0&&dist(e,point)<1))return false;
  barricade=hooks.spawn(side,'building','core:field-barricade',point.x,point.y,1,point.level);state.structures.push({id:state.nextStructureId++,kind:'barricade',owner:side,expires:s.time+60,entityId:barricade.id});
 }
 player.wood-=cost.wood;player.ore-=cost.ore;if(barricade)hooks.recordPaid?.(barricade,cost);s.events.push({type:'build',side,x:point.x,y:point.y,...(point.level===undefined?{}:{level:point.level}),text:`Temporary ${c.kind}: expires in 60 seconds.`});return true;
}
export function fieldRepair(s:GameState,side:Side,id:number,targetId:number):boolean {
 const engineer=s.entities.find(e=>e.id===id&&e.side===side&&active(e)&&unitFor(s,e).tags?.includes('engineer')),target=s.entities.find(e=>e.id===targetId&&e.hp>0&&s.teams[e.side]===s.teams[side]);
 if(!engineer||!target||target.kind!=='building'&&target.role!=='siege'||target.hp>=target.maxHp||dist(engineer,target)>4||!visible(s,side,target))return false;
 const p=s.players[side],amount=Math.min(60,target.maxHp-target.hp),ore=Math.ceil(amount/10);if(p.ore<ore)return false;p.ore-=ore;target.hp+=amount;s.events.push({type:'ability',side,x:target.x,y:target.y,...(target.level===undefined?{}:{level:target.level}),source:engineer.id,target:target.id,text:`Field repair: ${amount} health for ${ore} ore.`});return true;
}
export function updateBeacons(s:GameState,alerts=true):void {
 const idx=getActiveIndex(s);
 const beaconPool=idx?idx.beacons:s.entities;
 if(!beaconPool.length)return;
 let beacons:Entity[]|undefined;
 for(let i=0;i<beaconPool.length;i++){const e=beaconPool[i];if(e.kind==='building'&&e.hp>0&&e.progress===1&&buildingFor(s,e).tags?.includes('beacon'))(beacons??=[]).push(e);}
 if(!beacons)return;
 const connected=new Set<number>(),buildingPool=idx?idx.buildings:s.entities;
 const sources=buildingPool.filter(e=>e.kind==='building'&&e.hp>0&&e.progress===1&&(e.role==='hq'||e.role==='depot')&&!buildingFor(s,e).tags?.includes('beacon'));
 for(let changed=true;changed;){changed=false;for(const beacon of beacons)if(!connected.has(beacon.id)&&[...sources,...beacons.filter(b=>connected.has(b.id))].some(source=>s.teams[source.side]===s.teams[beacon.side]&&dist(source,beacon)<=12)){connected.add(beacon.id);changed=true;}}
 for(const beacon of beacons){beacon.beacon??={connected:false,nextAlertAt:0};beacon.beacon.connected=connected.has(beacon.id);if(!alerts||!beacon.beacon.connected||s.time<beacon.beacon.nextAlertAt)continue;const intruder=s.entities.find(e=>e.hp>0&&s.teams[e.side]!==s.teams[beacon.side]&&dist(e,beacon)<=buildingFor(s,beacon).sight&&visible(s,beacon.side,e));if(intruder){s.events.push({type:'message',side:beacon.side,x:intruder.x,y:intruder.y,...(intruder.level===undefined?{}:{level:intruder.level}),source:beacon.id,target:intruder.id,text:'Beacon invasion alert.'});beacon.beacon.nextAlertAt=s.time+8;}}
}
export function stepSpecialists(s:GameState,hooks:SpecialistHooks):void {
 const entities=s.entities,now=s.time;
 for(let i=0;i<entities.length;i++){
  const e=entities[i];
  if(e.specialistBuffs&&e.specialistBuffs.length){
   let expired=false;for(let j=0;j<e.specialistBuffs.length;j++)if(e.specialistBuffs[j].until<=now){expired=true;break;}
   if(expired)e.specialistBuffs=e.specialistBuffs.filter(buff=>buff.until>now);
  }
  const burning=e.burning;
  if(burning&&burning.length){
   let expired=false;
   for(let j=0;j<burning.length;j++){const fire=burning[j];if(fire.until<=now){expired=true;continue;}if(fire.nextAt<=now&&e.hp>0){const found=getEntityById(s,fire.source),liveSource=found&&found.side===fire.side?found:undefined,source=liveSource??{id:fire.source,side:fire.side,definitionId:'',faction:s.players[fire.side].faction,x:fire.origin?.x??e.x,y:fire.origin?.y??e.y,...((fire.origin?.level??e.level)===undefined?{}:{level:fire.origin?.level??e.level})};hooks.damage(source,e,fire.damage,{armorPiercing:true});fire.nextAt=now+1;}}
   if(expired)e.burning=burning.filter(fire=>fire.until>now);
  }
 }
 const state=s.specialists;if(!state||!state.structures.length)return;
 for(const item of [...state.structures]){
  const entity=item.entityId===undefined?undefined:getEntityById(s,item.entityId);
  if(item.entityId!==undefined&&(!entity||entity.hp<=0)){state.structures=state.structures.filter(current=>current.id!==item.id);continue;}
  if(item.expires>s.time)continue;
  if(entity){entity.expires=s.time;}
  const restored:Vec[]=[];
  for(const tile of item.tiles??[])if(fieldTerrainAt(s,tile)===tile.placed&&(tile.stamp===undefined||!hooks.terrainRevision||hooks.terrainRevision(tile)===tile.stamp)&&fieldSetTerrain(s,tile,tile.previous as TerrainKind,hooks))restored.push(tile);
  for(const actor of s.entities)if(actor.hp>0&&actor.kind==='unit'&&restored.some(tile=>sameLevel(actor,tile)&&Math.abs(actor.x-tile.x)<.77&&Math.abs(actor.y-tile.y)<.77)&&!fieldWalkable(s,actor)){
   let shore:Vec|undefined;for(let ring=.5;ring<=8&&!shore;ring+=.5)for(const [dx,dy] of DIRECTIONS_32){const candidate={x:actor.x+dx*ring,y:actor.y+dy*ring,level:actor.level};if(fieldWalkable(s,candidate)){shore=candidate;break;}}
   if(shore){relocate(actor,shore,hooks);s.events.push({type:'message',side:actor.side,x:actor.x,y:actor.y,...(actor.level===undefined?{}:{level:actor.level}),source:actor.id,text:'Temporary bridge expired; moved to nearby shore.'});}
   else hooks.die(actor,'A unit drowned when the temporary bridge expired.');
  }
  state.structures=state.structures.filter(current=>current.id!==item.id);
 }
}

/** The AI uses the same observed targets and paid commands as the player. */
export function runSpecialistAI(s:GameState,side:Side,issue:(command:Command)=>boolean):void {
 const actors=s.entities.filter(e=>e.side===side&&active(e));
 if(!actors.length)return;
 let hostiles:Entity[]|undefined;
 for(const actor of actors){
  if(actor.veteran?.pendingPromotion){const choices=importPromotionChoices(s,actor);if(choices.length)issue({type:'promote',id:actor.id,promotion:choices[0]});}
  const def=unitFor(s,actor);
  if(def.tags?.includes('engineer')){const damaged=s.entities.find(e=>e.hp>0&&allied(s,actor,e)&&(e.kind==='building'||e.role==='siege')&&e.hp<e.maxHp&&dist(actor,e)<=4&&visible(s,side,e));if(damaged)issue({type:'fieldRepair',id:actor.id,target:damaged.id});}
  const ability=def.ability;
  if(!ability||!allAbilities.has(ability as SpecialistAbility)||(actor.abilityReadyAt??0)>s.time)continue;
  hostiles??=s.entities.filter(e=>e.hp>0&&!allied(s,{side},e)&&visible(s,side,e));
  const reach=actor.role==='siege'?def.range+2:8,enemies=hostiles.filter(e=>dist(actor,e)<=reach).sort((a,b)=>dist(actor,a)-dist(actor,b)||a.id-b.id),enemy=enemies[0];
  if(!enemy)continue;
  const at=actor.level===undefined?{}:{level:actor.level},friends=actors.filter(e=>dist(actor,e)<=8),soldiers=enemies.filter(e=>active(e)&&e.role!=='worker');
  const missing=(e:Entity,most:number)=>Math.min(most,e.maxHp-e.hp),cast=(where:object={})=>{issue({type:'ability',ids:[actor.id],...where});};
  const towards=(e:Entity,travel:number)=>{const length=dist(actor,e);return {x:actor.x+(e.x-actor.x)/length*travel,y:actor.y+(e.y-actor.y)/length*travel,...at};};
  // Each ability waits for the moment that its cooldown is worth.
  switch(ability){
   case 'iron-command':if(friends.filter(e=>e.role!=='worker'&&dist(actor,e)<=5).length>=3)cast({x:actor.x,y:actor.y,...at});break;
   case 'queen-step':
    if(actor.hp<actor.maxHp*.35&&soldiers.length)cast(towards(soldiers[0],-6));
    else if(friends.filter(e=>dist(actor,e)<=4).reduce((sum,e)=>sum+missing(e,35),0)>=70)cast({x:actor.x,y:actor.y,...at});
    break;
   case 'thane-ward':{const hurt=friends.filter(e=>e.maxHp-e.hp>=50).sort((a,b)=>a.hp/a.maxHp-b.hp/b.maxHp||a.id-b.id)[0];if(hurt&&soldiers.length)cast({target:hurt.id});break;}
   case 'soul-drain':{const victim=soldiers.filter(e=>dist(actor,e)<=7).sort((a,b)=>a.hp-b.hp||a.id-b.id)[0];if(victim)cast({target:victim.id});break;}
   case 'admiral-wave':{
    let best:Entity|undefined,most=90;
    for(const center of [...friends,...soldiers]){let value=0;for(const e of friends)if(dist(e,center)<=4)value+=missing(e,50);for(const e of soldiers)if(dist(e,center)<=4)value+=35;if(value>most){most=value;best=center;}}
    if(best)cast({x:best.x,y:best.y,...at});break;
   }
   case 'prime-shield':{const machine=friends.filter(e=>e.maxShield&&e.maxShield-(e.shield??0)>=25).sort((a,b)=>a.hp-b.hp||a.id-b.id)[0];if(machine)cast({target:machine.id});break;}
   case 'terror':if(soldiers.filter(e=>e.role!=='siege'&&dist(actor,e)<=4).length>=2)cast();break;
   case 'forest-leap':case 'shield-dash':{
    // Riders jump at archers, casters and engines, not into a wall of pikes.
    const prey=enemies.find(e=>['ranged','special','siege','worker'].includes(e.role)),length=prey?dist(actor,prey):0;
    if(prey&&length>2.5)cast(towards(prey,Math.min(length-1,ability==='forest-leap'?4:3)));break;
   }
   default:cast();
  }
 }
}
