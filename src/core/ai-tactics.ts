import { sameLevel } from './world-map';
import { length2D } from './geometry';
import { upgradesFor } from './content-registry';
import { factionCommandReason } from './faction-systems';
import { researchRequirement } from './progression';
import type { AiConfig } from './ai-policy';
import type { BuildingRole, Command, Entity, GameState, Side, UpgradeDef, UpgradeId } from './types';

const distance=(a:Entity,b:Entity)=>sameLevel(a,b)?length2D(a.x-b.x,a.y-b.y):Infinity;

/** The branch of an exclusive choice that suits a personality. Everybody else takes the first one. */
const MOBILE=new Set(['rush','raid']);
const MOBILE_CHOICES=new Set<UpgradeId>(['core:ranged-mobility','core:pike-drill']);
/** Troops of a role that an army needs before a technology for them is worth its price. */
const WORTHWHILE_TROOPS=3;

/**
 * Technologies that a commander can start in this kind of building, the most useful first. A technology is worth more
 * the more troops use it, and expensive ones wait until cheaper ones are done.
 */
export function militaryResearch(s:GameState,side:Side,building:BuildingRole,army:readonly Entity[],config:AiConfig):UpgradeDef[] {
 const count=(u:UpgradeDef)=>army.filter(e=>e.role===u.appliesTo&&(!u.appliesToDefinitions||!e.definitionId||u.appliesToDefinitions.includes(e.definitionId))).length;
 const useful=(u:UpgradeDef)=>count(u)/(u.cost.wood+u.cost.ore+4*u.cost.crystal);
 return Object.values(upgradesFor(s,side)).filter(u=>u.building===building&&!u.appliesToBuildings&&u.appliesTo!=='worker'
  &&(!u.exclusiveGroup||MOBILE_CHOICES.has(u.id)===MOBILE.has(config.personality)||!u.exclusiveGroup.startsWith('core:'))
  &&count(u)>=WORTHWHILE_TROOPS&&!researchRequirement(s,side,u.id)).sort((a,b)=>useful(b)-useful(a)||(a.id<b.id?-1:1));
}

/** Troops this close to an enemy are in the fight that a war chant should support. */
const CHANT_REACH=6,CHANT_FIGHTERS=4;
/** Ironclad commanders spend Fury on a chant when enough troops are fighting. */
export function warChant(s:GameState,side:Side,army:readonly Entity[],seen:readonly Entity[]):Command|undefined {
 if(s.players[side].faction!=='orcs'||(s.factionSystems?.fury[side]??0)<25)return undefined;
 const fighting=army.filter(e=>!e.factionState?.chant&&seen.some(enemy=>(enemy.kind==='unit'&&enemy.role!=='worker'||enemy.role==='tower'||enemy.role==='hq')&&distance(e,enemy)<CHANT_REACH));
 if(fighting.length<CHANT_FIGHTERS)return undefined;
 const health=fighting.reduce((sum,e)=>sum+e.hp/e.maxHp,0)/fighting.length;
 const command:Command={type:'warChant',ids:fighting.slice(0,100).map(e=>e.id),chant:health<.5?'bulwark':'assault'};
 return factionCommandReason(s,side,command)?undefined:command;
}

/** Tiles round an outer building, or a worker, in which an enemy counts as raiding it. */
const OUTPOST_REACH=9,OUTPOST_SUPERIORITY=1.5;
/** Idle troops at home that go and drive raiders away from an expansion, an outer depot or its workers. */
export function outpostDefense(s:GameState,hq:Entity,owned:readonly Entity[],idle:readonly Entity[],seen:readonly Entity[]):{ids:number[];target:Entity}|undefined {
 const outposts=owned.filter(e=>(e.kind==='building'&&(e.role==='hq'||e.role==='depot')||e.role==='worker'&&s.time-(e.lastDamagedAt??-Infinity)<4)&&distance(e,hq)>12);
 if(!outposts.length||!idle.length)return undefined;
 const raiders=seen.filter(e=>e.kind==='unit'&&outposts.some(post=>distance(e,post)<OUTPOST_REACH));
 if(!raiders.length)return undefined;
 const target=raiders.reduce((best,e)=>distance(e,hq)<distance(best,hq)?e:best),needed=Math.ceil(raiders.filter(e=>e.role!=='worker').length*OUTPOST_SUPERIORITY)+1;
 // Too few troops would only feed the raiders one by one.
 if(idle.length<Math.min(needed,3))return undefined;
 return {target,ids:[...idle].sort((a,b)=>distance(a,target)-distance(b,target)||a.id-b.id).slice(0,needed).map(e=>e.id)};
}
/** Ironclad victors raise a banner in the middle of a fight, where most comrades profit. */
export function trophyStandard(s:GameState,side:Side,army:readonly Entity[],seen:readonly Entity[]):Command|undefined {
 if(s.players[side].faction!=='orcs')return undefined;
 const bearer=army.find(e=>(e.factionState?.trophyKills??0)>=2&&seen.some(enemy=>distance(e,enemy)<CHANT_REACH)&&army.filter(other=>distance(e,other)<CHANT_REACH).length>=CHANT_FIGHTERS);
 return bearer&&{type:'trophyStandard',ids:[bearer.id]};
}

/** A shooter in a fight, and everything the choice of its target needs. */
export interface Shooter { unit:Entity; range:number; damage:number }
/** Seconds of reloading left at which there is time to step back, the distance that calls for it, and the step. */
const KITE_RELOAD=.45,KITE_DISTANCE=2.6,KITE_STEP=2;
/** What a shot at this enemy is worth, apart from how close it is to falling. */
const PREY:Partial<Record<string,number>>={special:1.35,siege:1.3,ranged:1.2,worker:.5};
/**
 * Orders for archers and casters in a fight. They share out targets, so that weak ones fall before they strike again
 * and no volley is wasted on somebody who is already as good as dead.
 */
export function volley(shooters:readonly Shooter[],hostiles:readonly Entity[],kite:boolean):Command[] {
 const orders:Command[]=[],chosen=new Map<number,number[]>(),promised=new Map<number,number>(),loose:Entity[]=[];
 for(const {unit,range,damage} of shooters){
  if(unit.entrenchedAt!==undefined||!['idle','attackMove','attack','move'].includes(unit.order.type))continue;
  const near=hostiles.filter(e=>e.kind==='unit'&&distance(unit,e)<=range);
  if(kite&&unit.cooldown>KITE_RELOAD){
   const close=near.filter(e=>e.role!=='worker'&&e.role!=='siege'&&distance(unit,e)<KITE_DISTANCE).sort((a,b)=>distance(unit,a)-distance(unit,b)||a.id-b.id)[0];
   if(close){
    const away=distance(unit,close)||1;
    orders.push({type:'move',ids:[unit.id],x:unit.x+(unit.x-close.x)/away*KITE_STEP,y:unit.y+(unit.y-close.y)/away*KITE_STEP,...(unit.level===undefined?{}:{level:unit.level})});continue;
   }
  }
  let best:Entity|undefined,most=0;
  for(const e of near){
   const left=e.hp+(e.shield??0)*1.4-(promised.get(e.id)??0);if(left<=0)continue;
   // Staying on a target saves the way to the next one.
   const value=(PREY[e.role]??1)*(unit.order.type==='attack'&&unit.order.target===e.id?1.15:1)/(left+damage*2);
   if(value>most||value===most&&best&&e.id<best.id){most=value;best=e;}
  }
  if(!best){if(unit.order.type==='attack'&&hostiles.some(e=>e.id===(unit.order as {target:number}).target&&e.kind==='unit'))loose.push(unit);continue;}
  promised.set(best.id,(promised.get(best.id)??0)+damage);
  if(unit.order.type==='attack'&&unit.order.target===best.id)continue;
  const group=chosen.get(best.id);if(group)group.push(unit.id);else chosen.set(best.id,[unit.id]);
 }
 for(const [target,ids] of chosen)orders.push({type:'attack',ids,target});
 // A target that got away is not worth a chase into the enemy's ranks.
 for(const unit of loose)orders.push({type:'attackMove',ids:[unit.id],x:unit.x,y:unit.y,...(unit.level===undefined?{}:{level:unit.level})});
 return orders;
}
