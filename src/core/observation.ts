import { canObserveTacticalEntity, isCrewless } from './tactics';
import { observedArtifacts } from './unit-progression';
import { draftDefinitions, draftPlayers, legalDraftChoices } from './match-rules';
import { publicObjectives } from './objectives';
import { observeEconomy } from './economy';
import { ABILITIES } from './content';
import { factionFor, unitFor, upgradesFor } from './content-registry';
import { alliedAiStatus, isAllied, isGameOver, isHostile, isVisible } from './simulation';
import { environmentPhase } from './environment';
import { observeNeutralWorld } from './neutral-world';
import { fogKey, levelOf } from './world-map';
import type { Entity, GameEvent, GameState, ResourceNode, Side } from './types';

/** Health shown to a player, including enemy illusion disguises. */
export function observedHealth(s:GameState,side:Side,e:Entity):Pick<Entity,'hp'|'maxHp'>{
 const disguise=isHostile(s,side,e.side)&&e.illusion&&e.kind==='unit';
 const maxHp=disguise?unitFor(s,e).hp:e.maxHp;
 const hp=disguise&&e.maxHp?e.hp*(maxHp/e.maxHp):e.hp;
 return {hp,maxHp};
}

/** Resource memory contains only values observed while a node was visible. */
 export class PlayerView {
 private state:GameState|undefined;
 private resources=new Map<number,ResourceNode & {lastSeen:number}>();
 constructor(readonly side:Side){}
 update(s:GameState){
  if(!s.players[this.side])throw new Error('Observation side is not a player in this match.');
  if(this.state!==s){this.resources.clear();this.state=s;}
  const res=s.resources,side=this.side,time=s.time;
  for(let i=0;i<res.length;i++){
   const r=res[i];
   if(!isVisible(s,side,r.x,r.y,r.level??0))continue;
   const existing=this.resources.get(r.id);
   if(existing){
    existing.x=r.x;existing.y=r.y;existing.kind=r.kind;existing.amount=r.amount;existing.maxAmount=r.maxAmount;existing.lastSeen=time;
    if(r.level===undefined)delete existing.level;else existing.level=r.level;
   }else{
    this.resources.set(r.id,{...r,lastSeen:time});
   }
  }
 }
 forEachResource(s:GameState,fn:(r:ResourceNode & {lastSeen:number},visible:boolean)=>void){
  this.update(s);
  const side=this.side;
  for(const r of this.resources.values())fn(r,isVisible(s,side,r.x,r.y,r.level??0));
 }
 resourcesFor(s:GameState){this.update(s);const out:Array<ResourceNode & {lastSeen:number;visible:boolean}>=[];const side=this.side;for(const r of this.resources.values())out.push({...r,visible:isVisible(s,side,r.x,r.y,r.level??0)});return out;}
 events(s:GameState,identify?:(event:GameEvent)=>string):Array<GameEvent & {eventId?:string}>{
  this.update(s);
  const side=this.side,entities=new Map(s.entities.map(e=>[e.id,e])),resources=new Map(s.resources.map(r=>[r.id,r]));
  const known=(id:number|undefined)=>{
   if(id===undefined)return false;
   const entity=entities.get(id);if(entity)return canObserveTacticalEntity(s,side,entity);
   const resource=resources.get(id);return !!resource&&isVisible(s,side,resource.x,resource.y,levelOf(resource));
  };
  return s.events.flatMap(event=>{
   const own=event.side===side;
   if(!own&&['gather','research','message'].includes(event.type))return [];
   const target=event.target===undefined?undefined:entities.get(event.target);
   const affected=target&&isAllied(s,side,target.side)&&(target.side===side||isVisible(s,side,target.x,target.y,levelOf(target)));
   const source=event.source===undefined?undefined:entities.get(event.source);const visible=isVisible(s,side,event.x,event.y,levelOf(event))&&(!source||canObserveTacticalEntity(s,side,source));
   if(!own&&!visible&&!affected)return [];
   const result:GameEvent & {eventId?:string}={...event};
   if(identify)result.eventId=identify(event);
   // A hit on an owned unit can be reported without revealing the hidden attacker.
   if(!own&&!visible&&affected){result.x=target.x;result.y=target.y;}
   if(!known(event.source)){
    // Death events can outlive their source entity. Their location identifies it
    // only if the event is owned or happened in the observing player's vision.
    if(!(event.type==='death'&&(own||visible)&&!entities.has(event.source!)))delete result.source;
   }
   if(!known(event.target))delete result.target;
   if(!own){delete result.text;delete result.resource;if(event.type!=='attack')delete result.amount;}
   return [result];
  });
 }
 observe(s:GameState){
  this.update(s);const side=this.side,teamId=s.teams[side];
  const roster=s.players.map((player,i)=>({side:i as Side,teamId:s.teams[i],faction:player.faction}));
  const opponents=roster.filter(player=>isHostile(s,side,player.side)),allies=roster.filter(player=>player.side!==side&&isAllied(s,side,player.side));
  const opponent=opponents[0];
  const finished=isGameOver(s),outcome=finished?s.draw?'draw':s.winningTeam===teamId?'win':'loss':null;
  return {
   version:1,tick:s.tick,time:s.time,side,teamId,rules:structuredClone(s.rules),objectives:publicObjectives(s,side),draft:structuredClone(s.draft),draftDefinitions:draftDefinitions(s),draftChoices:legalDraftChoices(s.draft,draftPlayers(s),side,s.content),controller:s.controllers[side],sharedVision:s.sharedVision,winningTeam:s.winningTeam,eliminated:[...s.eliminated],
   map:{size:s.mapSize,width:s.width,height:s.height,version:s.mapVersion,seed:s.seed,starts:s.starts.map(p=>({...p})),terrain:s.terrain.map((t,i)=>s.explored[side].has(i)?t:null)},
   factionSystems:{fury:s.factionSystems?.fury[side]??0},player:{...s.players[side],heroRecovery:s.players[side].heroRecovery?.map(r=>({...r})),upgrades:[...s.players[side].upgrades]},opponent:opponent?{side:opponent.side,faction:opponent.faction}:null,opponents,allies,alliedAi:alliedAiStatus(s,side),
   entities:s.entities.filter(e=>e.hp>0&&canObserveTacticalEntity(s,side,e)).map(e=>{
    const {hp,maxHp}=observedHealth(s,side,e);
    const publicTactics=e.tactics?{morale:e.tactics.morale,recentLoss:0,siegeCrew:e.tactics.siegeCrew?{...e.tactics.siegeCrew}:undefined,guard:e.tactics.guard?{...e.tactics.guard}:undefined}:undefined;
    const publicFields={id:e.id,side:e.side,owner:isCrewless(e)?null:e.side,tactics:publicTactics,factionState:e.factionState?{chant:e.factionState.chant?{...e.factionState.chant}:undefined,artillery:e.factionState.artillery,power:e.factionState.power?{connected:e.factionState.power.connected,root:null}:undefined}:undefined,facing:e.facing,kind:e.kind,role:e.role,definitionId:e.definitionId,definitionFaction:e.definitionFaction,x:e.x,y:e.y,...(e.level===undefined?{}:{level:e.level}),hp,maxHp,progress:e.progress,gateOpen:e.gateOpen,...(e.gateBarred&&isAllied(s,side,e.side)?{gateBarred:true}:{}),shield:e.shield,maxShield:e.maxShield,raised:e.raised,entrenchedAt:e.entrenchedAt,surgeUntil:e.surgeUntil};
    return e.side===side&&!isCrewless(e)?{...publicFields,tactics:e.tactics?structuredClone(e.tactics):undefined,factionState:e.factionState?structuredClone(e.factionState):undefined,veteran:e.veteran?structuredClone(e.veteran):undefined,equipment:e.equipment?{...e.equipment}:undefined,specialistBuffs:e.specialistBuffs?.map(buff=>({...buff,fearedFrom:buff.fearedFrom?{...buff.fearedFrom}:undefined})),beacon:e.beacon?{...e.beacon}:undefined,siegeMode:e.siegeMode?{...e.siegeMode}:undefined,illusion:e.illusion,order:{...e.order},orderQueue:e.orderQueue?.map(order=>({...order})),queue:[...e.queue],queueDefinitionIds:e.queueDefinitionIds?[...e.queueDefinitionIds]:undefined,queuePaidCosts:e.queuePaidCosts?.map(cost=>({...cost})),rally:e.rally?{...e.rally}:undefined,trainProgress:e.trainProgress,research:e.research,researchProgress:e.researchProgress,carried:e.carried,carriedKind:e.carriedKind,cooldown:e.cooldown,abilityReadyAt:e.abilityReadyAt,expires:e.expires,lastDamagedAt:e.lastDamagedAt}:isAllied(s,side,e.side)?{...publicFields,illusion:e.illusion}:publicFields;
   }),
   world:s.world?{version:s.world.version,revision:s.world.revision,biome:s.world.biome,phase:environmentPhase(s),levels:s.world.levels.map(l=>({id:l.id,title:l.title,terrain:l.terrain.map((t,i)=>s.explored[side].has(l.id*s.width*s.height+i)?t:null),elevation:l.elevation.map((e,i)=>s.explored[side].has(l.id*s.width*s.height+i)?e:null)})),transitions:s.world.transitions.filter(t=>s.explored[side].has(fogKey(s,t.from))||s.explored[side].has(fogKey(s,t.to))).map(t=>({id:t.id,from:{...t.from},to:{...t.to}})),bridges:s.world.bridges.filter(b=>isVisible(s,side,b.x,b.y,b.level)).map(b=>({id:b.id,x:b.x,y:b.y,level:b.level,hp:b.hp,maxHp:b.maxHp,rebuilding:b.rebuilding})),fires:s.world.fires.filter(f=>isVisible(s,side,f.x,f.y,f.level)).map(f=>({...f})),...observeNeutralWorld(s,side)}:undefined,
   resources:this.resourcesFor(s),economy:observeEconomy(s,side,{visible:(state,observer,p)=>isVisible(state,observer,p.x,p.y,levelOf(p))}),artifacts:observedArtifacts(s,side),
   projectiles:(s.projectiles??[]).filter(p=>isVisible(s,side,p.x,p.y,levelOf(p))||p.side===side).map(p=>({id:p.id,side:p.side,x:p.x,y:p.y,...(p.level===undefined?{}:{level:p.level}),from:isVisible(s,side,p.from.x,p.from.y,levelOf(p.from))||p.side===side?{x:p.from.x,y:p.from.y,...(p.from.level===undefined?{}:{level:p.from.level})}:undefined,impactAt:p.impactAt,radius:p.radius})),
   corpses:s.corpses.filter(c=>isVisible(s,side,c.x,c.y,levelOf(c))).map(c=>({...c})),
   visible:[...s.visible[side]].sort((a,b)=>a-b),explored:[...s.explored[side]].sort((a,b)=>a-b),
   content:{faction:factionFor(s,side),abilities:ABILITIES,upgrades:upgradesFor(s,side),hash:s.content?.hash},
   result:{finished,winner:s.winner,winningTeam:s.winningTeam,draw:s.draw,eliminated:[...s.eliminated],outcome}
  };
 }
}
