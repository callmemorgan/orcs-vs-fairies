import { entitiesNear } from './near-index';
import { isServerObservation } from './presentation-observation';
import { factionConcealment } from './faction-systems';
import { buildingFor, unitFor } from './content-registry';
import { commanderAdmissionReason } from './commander-rules';
import { getActiveIndex, getEntityById, SHIELD_FACTIONS } from './step-cache';
import type { ArtilleryModification } from './faction-systems';
import type { UnitDef } from './types';
import { terrainAt } from './maps';
import { ruinGeometry } from './ruins';
import type { Entity, FactionId, GameState, Side, UnitRole, Vec } from './types';

export type FormationKind='line'|'wedge'|'square'|'loose';
export type AmbushTarget='any'|'unit'|'building'|UnitRole;
export type TacticsCommand=
 | {type:'formation';ids:number[];formation:FormationKind;spacing:number;facing:number}
 | {type:'face';ids:number[];facing:number}
 | {type:'ambush';ids:number[];radius:number;target:AmbushTarget}
 | {type:'releaseAmbush';ids:number[]}
 | {type:'captureSiege';ids:number[];target:number};
export interface FormationState {kind:FormationKind;group:string;slot:number;count:number;spacing:number;facing:number;anchor:Vec;phase:'moving'|'broken'|'regrouping'|'formed'}
export interface TacticsState {
 morale:number;recentLoss:number;
 formation?:FormationState;
 retreat?:Vec & {until:number};
 surrenderedTo?:Side;
 ambush?:{radius:number;target:AmbushTarget;concealed:boolean;armedAt:number};
 charge?:{distance:number;heading:number;lastMovedAt:number};
 guard?:{value:number;max:number;lastDamagedAt:number};
 siegeCrew?:{hp:number;maxHp:number;uncrewed:boolean};
 capture?:{target:number;progress:number};
}
export interface SiegeProjectile extends Vec {id:number;source:number;side:Side;faction:FactionId;from:Vec & {elevation?:number};damage:number;buildingMultiplier:number;impactAt:number;radius:number;modification?:ArtilleryModification}
export const TACTICS={frontCos:.5,sideDamage:1.2,rearDamage:1.4,coverFactor:.65,shieldFraction:.6,shieldReach:3.5,shieldWidth:1.4,chargeDistance:5,chargeBonus:.8,pikeReturn:20,splashRadius:1.75,captureSeconds:4,crewHp:42,retreatMorale:22,surrenderMorale:10,scoutDetection:2.5,contactDetection:.8} as const;
const distance=(a:Vec,b:Vec)=>Math.hypot(a.x-b.x,a.y-b.y);
const level=(a:Vec)=>a.level?Number(a.level)||0:0;
const sameLevel=(a:Vec,b:Vec)=>level(a)===level(b);
const allied=(s:GameState,a:Side,b:Side)=>s.teams[a]===s.teams[b];
const hostile=(s:GameState,a:Side,b:Side)=>s.teams[a]!==s.teams[b];
const visible=(s:GameState,side:Side,p:Vec)=>s.visible[side]?.has(level(p)*s.width*s.height+Math.floor(p.y)*s.width+Math.floor(p.x))??false;
const dir=(facing:number)=>({x:Math.cos(facing*Math.PI/4),y:Math.sin(facing*Math.PI/4)});
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n));
export function tacticalUnitDef(s:GameState,e:Entity):UnitDef{return unitFor(s,e);}
export function isCrewless(e:Entity):boolean{return !!e.tactics?.siegeCrew?.uncrewed;}
export function initializeTactics(s:GameState,e:Entity):TacticsState {
 const t=e.tactics??={morale:100,recentLoss:0};
 if(e.kind==='unit'){
  if(e.role==='siege'&&!t.siegeCrew)t.siegeCrew={hp:TACTICS.crewHp,maxHp:TACTICS.crewHp,uncrewed:false};
  else if(e.role==='melee'&&!t.guard&&SHIELD_FACTIONS.has(e.definitionFaction??s.players[e.side].faction))t.guard={value:40,max:40,lastDamagedAt:0};
 }
 return t;
}
export function canAmbush(s:GameState,e:Entity):boolean {
 if(e.kind!=='unit'||e.hp<=0||e.illusion||e.role==='worker'||e.role==='siege'||isCrewless(e))return false;
 // Forest maps expose wooded cover as tiles. Existing maps use live wood nodes.
 return (terrainAt(s,e.x,e.y,e.level??0) as string)==='forest'||s.resources.some(r=>r.kind==='wood'&&r.amount>0&&sameLevel(e,r)&&Math.abs(e.x-r.x)<=1.5&&Math.abs(e.y-r.y)<=1.5&&distance(e,r)<=1.5);
}
/** Concealment is evaluated independently for each viewer; another team's scout cannot reveal it. */
export function canObserveTacticalEntity(s:GameState,side:Side,e:Entity):boolean {
 if(isServerObservation(s))return true;
 if(e.side===side&&!isCrewless(e))return true;
 if(!visible(s,side,e))return false;
 if(allied(s,side,e.side))return true;
 if(!(e.tactics?.ambush?.concealed||factionConcealment(s,e)))return true;
 const entities=s.entities,ex=e.x,ey=e.y,el=level(e),shared=s.sharedVision,team=s.teams[side];
 for(let i=0;i<entities.length;i++){
  const observer=entities[i];
  if(observer.hp<=0||observer.illusion||isCrewless(observer)||level(observer)!==el)continue;
  if(observer.side!==side&&!(shared&&s.teams[observer.side]===team))continue;
  const detect=observer.role==='cavalry'?TACTICS.scoutDetection:TACTICS.contactDetection;
  if(Math.abs(observer.x-ex)<=detect&&Math.abs(observer.y-ey)<=detect&&distance(observer,e)<=detect)return true;
 }
 return false;
}
export function canCaptureSiege(s:GameState,captor:Entity,target:Entity):boolean {
 return captor.hp>0&&captor.kind==='unit'&&!captor.illusion&&!captor.raised&&!isCrewless(captor)&&['worker','melee','spear','special'].includes(captor.role)&&target.hp>0&&target.kind==='unit'&&target.role==='siege'&&isCrewless(target)&&sameLevel(captor,target)&&canObserveTacticalEntity(s,captor.side,target)
  &&(target.side===captor.side||target.illusion||target.raised||!unitFor(s,target).tags?.includes('hero')||!commanderAdmissionReason(s,captor.side));
}
export function formationOffset(kind:FormationKind,slot:number,count:number,spacing:number):Vec {
 if(kind==='line')return {x:(slot-(count-1)/2)*spacing,y:0};
 if(kind==='wedge'){
  if(slot===0)return {x:0,y:0};const row=Math.ceil(slot/2);return {x:(slot%2?-1:1)*row*spacing*.75,y:-row*spacing};
 }
 const columns=Math.ceil(Math.sqrt(count)),rows=Math.ceil(count/columns),row=Math.floor(slot/columns),inRow=Math.min(columns,count-row*columns),scale=kind==='loose'?1.8:1;
 return {x:(slot%columns-(inRow-1)/2)*spacing*scale,y:(row-(rows-1)/2)*spacing*scale};
}
export function formationDestination(f:FormationState,s?:GameState):Vec {
 const offset=formationOffset(f.kind,f.slot,f.count,f.spacing),front=dir(f.facing);
 // Local x runs across the front; local y runs in its facing direction.
 return {x:clamp(f.anchor.x-front.y*offset.x+front.x*offset.y,s ? .6 : 0,s?s.width-.6:1e9),y:clamp(f.anchor.y+front.x*offset.x+front.y*offset.y,s ? .6 : 0,s?s.height-.6:1e9),...('level' in f.anchor?{level:f.anchor.level}:{})};
}
export function setFormation(s:GameState,units:Entity[],kind:FormationKind,spacing:number,facing:number,anchor:Vec):void {
 const sorted=[...units].sort((a,b)=>a.id-b.id),group=`${s.tick}:${sorted.map(e=>e.id).join(',')}`;
 const previous=new Set(sorted.map(e=>e.tactics?.formation?.group).filter(Boolean));
 for(const e of s.entities)if(e.tactics?.formation&&previous.has(e.tactics.formation.group)&&!sorted.includes(e))delete e.tactics.formation;
 sorted.forEach((e,slot)=>{const t=initializeTactics(s,e);delete t.ambush;delete t.capture;t.formation={kind,group,slot,count:sorted.length,spacing,facing,anchor:{...anchor},phase:'moving'};e.facing=facing;});
}
/** Repack casualties in ID order; individual routes may break the shape and regroup at its saved anchor. */
export function refreshFormations(s:GameState):void {
 let groups:Map<string,Entity[]>|undefined;
 const entities=s.entities;
 for(let i=0;i<entities.length;i++){
  const e=entities[i],formation=e.tactics?.formation;
  if(!formation||e.hp<=0||isCrewless(e))continue;
  groups??=new Map();
  let group=groups.get(formation.group);if(!group){group=[];groups.set(formation.group,group);}group.push(e);
 }
 if(!groups)return;
 for(const units of groups.values()){
  units.sort((a,b)=>a.id-b.id);const changed=units.some(e=>e.tactics!.formation!.count!==units.length);
  units.forEach((e,slot)=>{const f=e.tactics!.formation!;if(changed){f.slot=slot;f.count=units.length;f.phase='regrouping';e.path=[];}if(f.phase!=='broken'){const destination=formationDestination(f,s);if(distance(e,destination)<=.55){f.phase='formed';e.facing=f.facing;}else if(e.order.type==='idle'||e.order.type==='hold'){f.phase='regrouping';e.order={type:'move',...destination};}}});
 }
}
export function facingDamageFactor(source:Vec,target:Entity):number {
 if(target.kind!=='unit')return 1;
 const d=distance(source,target);if(d<.001)return 1;
 const angle=target.facing*Math.PI/4,fx=Math.cos(angle),fy=Math.sin(angle),dot=((source.x-target.x)*fx+(source.y-target.y)*fy)/d;
 return dot>=TACTICS.frontCos?1:dot<=-TACTICS.frontCos?TACTICS.rearDamage:TACTICS.sideDamage;
}
function segmentDistanceXY(px:number,py:number,ax:number,ay:number,bx:number,by:number):number {
 const dx=bx-ax,dy=by-ay,l=dx*dx+dy*dy,t=l?clamp(((px-ax)*dx+(py-ay)*dy)/l,0,1):0;return Math.hypot(px-ax-t*dx,py-ay-t*dy);
}
export function rangedCoverFactor(s:GameState,source:Vec,target:Entity):number {
 if(!sameLevel(source,target))return 1;
 const length=distance(source,target);if(length<1.8)return 1;
 const tx=target.x,ty=target.y,sx=source.x,sy=source.y,tl=level(target);
 // Cover must stand between the shot and its victim, within three tiles of the victim.
 const betweenXY=(px:number,py:number,radius:number)=>{
  const lim=radius+3;if(Math.abs(px-tx)>=lim||Math.abs(py-ty)>=lim)return false;
  const dt=Math.hypot(px-tx,py-ty);if(dt>=lim||dt<=.3)return false;
  return Math.hypot(px-sx,py-sy)>radius+.4&&segmentDistanceXY(px,py,sx,sy,tx,ty)<radius+.1;
 };
 const idx=getActiveIndex(s),buildings=idx?idx.buildings:s.entities;
 for(let i=0;i<buildings.length;i++){
  const e=buildings[i];
  if(e.id!==target.id&&e.hp>0&&e.kind==='building'&&e.progress===1&&level(e)===tl){
   const radius=buildingFor(s,e).size/2;if(betweenXY(e.x,e.y,radius))return TACTICS.coverFactor;
  }
 }
 const sites=s.world?.sites;
 if(sites){for(let i=0;i<sites.length;i++){const ruin=ruinGeometry(sites[i]);if(!ruin||level(ruin)!==tl)continue;const along=(ruin.x-sx)*(tx-sx)+(ruin.y-sy)*(ty-sy);if(along>0&&along<length*length&&betweenXY(ruin.x,ruin.y,ruin.radius))return TACTICS.coverFactor;}}
 const y0=Math.max(0,Math.floor(ty-3)),y1=Math.min(s.height-1,Math.ceil(ty+3)),x0=Math.max(0,Math.floor(tx-3)),x1=Math.min(s.width-1,Math.ceil(tx+3));
 const terr=tl===0?s.terrain:s.world?.levels[tl]?.terrain;
 if(terr){
  const w=s.width;
  for(let y=y0;y<=y1;y++){const row=y*w;for(let x=x0;x<=x1;x++)if(terr[row+x]==='rock'&&betweenXY(x+.5,y+.5,.55))return TACTICS.coverFactor;}
 }
 return 1;
}
const EMPTY_INTERCEPT=Object.freeze([]);
/** Shield energy absorbs intercepted damage; rear shots and shots outside the support cone bypass it. */
export function interceptDirectionalShield(s:GameState,source:Vec,target:Entity,amount:number):{remaining:number;intercepted:{bearer:Entity;amount:number}[]} {
 if(target.kind!=='unit')return {remaining:amount,intercepted:EMPTY_INTERCEPT as unknown as {bearer:Entity;amount:number}[]};
 const idx=getActiveIndex(s),pool=idx?idx.shieldBearers:s.entities;
 if(!pool.length)return {remaining:amount,intercepted:EMPTY_INTERCEPT as unknown as {bearer:Entity;amount:number}[]};
 const tl=level(target),tx=target.x,ty=target.y,team=s.teams[target.side];
 let candidates:Entity[]|undefined;
 for(let i=0;i<pool.length;i++){
  const b=pool[i];
  if(b===target||b.hp<=0||b.kind!=='unit'||b.illusion||isCrewless(b)||level(b)!==tl||s.teams[b.side]!==team)continue;
  if((b.tactics?.guard?.value??0)+(b.shield??0)<=0)continue;
  if(Math.abs(b.x-tx)>4.5||Math.abs(b.y-ty)>4.5)continue;
  (candidates??=[]).push(b);
 }
 if(!candidates)return {remaining:amount,intercepted:EMPTY_INTERCEPT as unknown as {bearer:Entity;amount:number}[]};
 if(candidates.length>1)candidates.sort((a,b)=>distance(a,target)-distance(b,target)||a.id-b.id);
 let remaining=amount;const intercepted:{bearer:Entity;amount:number}[]=[];
 for(let i=0;i<candidates.length;i++){const bearer=candidates[i],angle=bearer.facing*Math.PI/4,fx=Math.cos(angle),fy=Math.sin(angle),vx=tx-bearer.x,vy=ty-bearer.y,depth=-(vx*fx+vy*fy),width=Math.abs(vx*fy-vy*fx),shot=distance(source,bearer),attackFront=shot?((source.x-bearer.x)*fx+(source.y-bearer.y)*fy)/shot:0;
  if(depth<.2||depth>TACTICS.shieldReach||width>TACTICS.shieldWidth+depth*.2||attackFront<TACTICS.frontCos||segmentDistanceXY(bearer.x,bearer.y,source.x,source.y,tx,ty)>.85)continue;
  const guard=bearer.tactics?.guard,available=(guard?.value??0)+(bearer.shield??0),absorbed=Math.min(remaining*TACTICS.shieldFraction,available);if(absorbed<=0)continue;
  let energy=absorbed;if(guard){const spent=Math.min(guard.value,energy);guard.value-=spent;energy-=spent;guard.lastDamagedAt=s.time;}bearer.shield=Math.max(0,(bearer.shield??0)-energy);bearer.lastDamagedAt=s.time;remaining-=absorbed;intercepted.push({bearer,amount:absorbed});
  // One bearer protects a shot. A line of shields cannot stack to immunity.
  break;
 }
 return {remaining,intercepted};
}
export function updateCharge(s:GameState,e:Entity,from:Vec,dt:number):void {
 if(e.role!=='cavalry'||e.illusion)return;const t=initializeTactics(s,e),moved=distance(from,e),c=t.charge??={distance:0,heading:e.facing,lastMovedAt:s.time};
 if(moved>dt*.5){const turn=Math.abs(Math.atan2(Math.sin((e.facing-c.heading)*Math.PI/4),Math.cos((e.facing-c.heading)*Math.PI/4)));if(turn>Math.PI/4+.01)c.distance=0;c.distance=Math.min(TACTICS.chargeDistance,c.distance+moved);c.heading=e.facing;c.lastMovedAt=s.time;}

}
export function ageCharge(s:GameState,e:Entity,dt:number):void {const c=e.tactics?.charge;if(c&&s.time-c.lastMovedAt>.25)c.distance=Math.max(0,c.distance-dt*5);}
export function cavalryImpact(s:GameState,source:Entity,target:Entity):{factor:number;pikeDamage:number} {
 if(source.role!=='cavalry'||source.illusion)return {factor:1,pikeDamage:0};
 const c=initializeTactics(s,source).charge,turn=c?Math.abs(Math.atan2(Math.sin((source.facing-c.heading)*Math.PI/4),Math.cos((source.facing-c.heading)*Math.PI/4))):0,distanceCharged=turn>Math.PI/4+.01?0:c?.distance??0,charged=distanceCharged>=1.5,front=facingDamageFactor(source,target)===1,braced=target.kind==='unit'&&target.role==='spear'&&target.order.type==='hold'&&front;
 if(c)c.distance=0;
 return braced&&charged?{factor:1,pikeDamage:TACTICS.pikeReturn*(distanceCharged/TACTICS.chargeDistance)}:{factor:1+TACTICS.chargeBonus*(distanceCharged/TACTICS.chargeDistance),pikeDamage:0};
}
export function recordTacticsDamage(s:GameState,target:Entity,damage:number):void {
 if(target.kind!=='unit'||target.illusion||isCrewless(target))return;const t=initializeTactics(s,target);t.morale=Math.max(0,t.morale-damage/target.maxHp*65);if(t.ambush?.concealed){t.ambush.concealed=false;s.events.push({type:'message',side:target.side,x:target.x,y:target.y,source:target.id,text:'Ambush exposed by damage'});}
}
export function recordTacticsDeath(s:GameState,target:Entity):void {
 if(target.kind!=='unit'||target.illusion||isCrewless(target))return;
 for(const ally of s.entities)if(ally!==target&&ally.hp>0&&ally.kind==='unit'&&!ally.illusion&&!isCrewless(ally)&&sameLevel(ally,target)&&allied(s,ally.side,target.side)&&distance(ally,target)<6){const t=initializeTactics(s,ally);t.recentLoss=Math.min(60,t.recentLoss+12);t.morale=Math.max(0,t.morale-12);}
}
const nearUnits:Entity[]=[];
const TACTICS_CONTINUE=Object.freeze({skipCombat:false});
const TACTICS_SKIP=Object.freeze({skipCombat:true});
export function updateTactics(s:GameState,e:Entity,dt:number,interruptOrder?:(actor:Entity)=>void):{skipCombat:boolean;retreat?:Vec} {
 const t=initializeTactics(s,e);if(isCrewless(e))return TACTICS_SKIP;
 if(t.guard&&s.time-t.guard.lastDamagedAt>=8)t.guard.value=Math.min(t.guard.max,t.guard.value+dt*2);
 t.recentLoss=Math.max(0,t.recentLoss-dt*2);
 if(e.role==='worker'||e.illusion||e.role==='siege')return TACTICS_CONTINUE;
 const ex=e.x,ey=e.y,el=level(e),team=s.teams[e.side],entities=entitiesNear(s,ex,ey,5.5,nearUnits),wounded=e.hp/e.maxHp<.65;
 // Fast path: morale cannot drop below retreat threshold this tick and unit is not ambushing.
 if(t.morale>=TACTICS.retreatMorale+4*dt&&!t.ambush?.concealed){
  let support=0,hasEnemy=false;
  for(let i=0;i<entities.length;i++){
   const a=entities[i];
   if(a.hp<=0||Math.abs(a.x-ex)>=5.5||Math.abs(a.y-ey)>=5.5||isCrewless(a)||level(a)!==el)continue;
   if(s.teams[a.side]===team){
    if(a!==e&&a.kind==='unit'&&a.role!=='worker'&&!a.illusion&&Math.abs(a.x-ex)<4.5&&Math.abs(a.y-ey)<4.5&&distance(a,e)<4.5){
     if(++support>=5)break;
    }
   }else if(!support&&!hasEnemy&&distance(a,e)<5.5&&canObserveTacticalEntity(s,e.side,a)){
    hasEnemy=true;
   }
  }
  t.morale=clamp(t.morale+dt*(support?Math.min(4,1+support*.65):hasEnemy&&wounded?-4:hasEnemy?-.4:2.5),0,100);
  if(t.retreat){if(s.time>=t.retreat.until&&t.morale>=30){interruptOrder?.(e);delete t.retreat;e.order={type:'hold'};return TACTICS_CONTINUE;}return {skipCombat:true,retreat:t.retreat};}
  return TACTICS_CONTINUE;
 }
 // Preserve entity order for surrender and ambush tie breaks. Reject distant
 // entities before doing visibility and concealment work for every unit.
 let support=0;
 const enemies:Entity[]=[];
 for(let i=0;i<entities.length;i++){
  const a=entities[i];
  if(a.hp<=0||Math.abs(a.x-ex)>=5.5||Math.abs(a.y-ey)>=5.5||isCrewless(a)||level(a)!==el)continue;
  if(s.teams[a.side]===team){
   if(a!==e&&a.kind==='unit'&&a.role!=='worker'&&!a.illusion&&Math.abs(a.x-ex)<4.5&&Math.abs(a.y-ey)<4.5&&distance(a,e)<4.5)support++;
  }else if(distance(a,e)<5.5&&canObserveTacticalEntity(s,e.side,a))enemies.push(a);
 }
 t.morale=clamp(t.morale+dt*(support?Math.min(4,1+support*.65):enemies.length&&wounded?-4:enemies.length?-.4:2.5),0,100);
 if(t.morale<=TACTICS.surrenderMorale){const captors=enemies.filter(a=>a.kind==='unit'&&!a.illusion&&!a.raised&&['worker','melee','spear','special'].includes(a.role)&&distance(a,e)<2.5),sectors=new Set(captors.map(a=>(Math.round(Math.atan2(a.y-e.y,a.x-e.x)/(Math.PI/4))+8)%8)),surrounded=captors.length>=3&&sectors.size>=3&&captors.some(a=>captors.some(b=>(a.x-e.x)*(b.x-e.x)+(a.y-e.y)*(b.y-e.y)<0));
  if(surrounded){const captor=captors.sort((a,b)=>distance(a,e)-distance(b,e)||a.id-b.id)[0];
   if(e.raised||!unitFor(s,e).tags?.includes('hero')||!commanderAdmissionReason(s,captor.side)){
    const former=e.side;interruptOrder?.(e);e.definitionFaction??=s.players[former].faction;e.side=captor.side;if(e.factionState){delete e.factionState.chant;delete e.factionState.tunnel;delete e.factionState.corpseOrder;}t.morale=35;t.surrenderedTo=captor.side;delete t.retreat;delete t.formation;delete t.ambush;delete t.capture;e.order={type:'hold'};delete e.orderQueue;e.path=[];s.events.push({type:'message',side:former,x:e.x,y:e.y,source:e.id,text:'A surrounded unit surrendered'}, {type:'message',side:e.side,x:e.x,y:e.y,source:e.id,text:'Captured a surrendered unit'});return TACTICS_SKIP;
   }
  }
 }
 if(!t.retreat&&t.morale< TACTICS.retreatMorale&&enemies.length){
  const idx=getActiveIndex(s),bList=idx?idx.buildings:s.entities;
  const refuge=bList.filter(a=>a.hp>0&&!isCrewless(a)&&sameLevel(a,e)&&allied(s,a.side,e.side)&&a.kind==='building'&&(a.role==='hq'||a.role==='depot')&&(a.side===e.side||visible(s,e.side,a))).sort((a,b)=>distance(a,e)-distance(b,e))[0];
  let destination:Vec;if(refuge&&distance(refuge,e)>3)destination={x:refuge.x,y:refuge.y,...('level' in refuge?{level:refuge.level}:{})};else {const threats=enemies.reduce((p,a)=>({x:p.x+a.x,y:p.y+a.y}),{x:0,y:0}),dx=e.x-threats.x/enemies.length,dy=e.y-threats.y/enemies.length,d=Math.hypot(dx,dy)||1;destination={x:clamp(e.x+dx/d*6,.6,s.width-.6),y:clamp(e.y+dy/d*6,.6,s.height-.6),...('level' in e?{level:e.level}:{})};}
  interruptOrder?.(e);t.retreat={...destination,until:s.time+8};delete t.formation;delete t.ambush;delete t.capture;delete e.orderQueue;e.order={type:'move',...destination};e.path=[];s.events.push({type:'message',side:e.side,x:e.x,y:e.y,source:e.id,text:'Low morale: retreating to support'});
 }
 if(t.retreat){if(s.time>=t.retreat.until&&t.morale>=30){interruptOrder?.(e);delete t.retreat;e.order={type:'hold'};return TACTICS_CONTINUE;}return {skipCombat:true,retreat:t.retreat};}
 if(t.ambush?.concealed){if(!canAmbush(s,e)){t.ambush.concealed=false;s.events.push({type:'message',side:e.side,x:e.x,y:e.y,source:e.id,text:'Ambush lost concealment'});}else {const a=t.ambush,target=enemies.filter(b=>distance(e,b)<=a.radius&&(a.target==='any'||a.target===b.kind||a.target===b.role)).sort((x,y)=>distance(e,x)-distance(e,y)||x.id-y.id)[0];if(!target)return TACTICS_SKIP;interruptOrder?.(e);a.concealed=false;t.ambush=a;e.order={type:'attack',target:target.id};s.events.push({type:'message',side:e.side,x:e.x,y:e.y,source:e.id,text:'Ambush triggered'});}}
 return TACTICS_CONTINUE;
}
const NO_CAPTURE=Object.freeze({complete:false});
export function updateSiegeCapture(s:GameState,e:Entity,dt:number,interruptOrder?:(actor:Entity)=>void):{target?:Entity;complete:boolean} {
 const capture=e.tactics?.capture;if(!capture)return NO_CAPTURE;const target=getEntityById(s,capture.target);
 if(!target||!canCaptureSiege(s,e,target)){delete e.tactics!.capture;return {complete:false};}
 if(distance(e,target)>1.3)return {target,complete:false};
 const contested=s.entities.some(a=>a.hp>0&&!isCrewless(a)&&a.kind==='unit'&&sameLevel(a,target)&&hostile(s,e.side,a.side)&&canObserveTacticalEntity(s,e.side,a)&&distance(a,target)<2);
 if(contested){capture.progress=0;return {target,complete:false};}
 capture.progress=Math.min(1,capture.progress+dt/TACTICS.captureSeconds);
 if(capture.progress<1)return {target,complete:false};
 interruptOrder?.(target);interruptOrder?.(e);target.definitionFaction??=s.players[target.side].faction;target.side=e.side;if(target.factionState){delete target.factionState.chant;delete target.factionState.tunnel;delete target.factionState.corpseOrder;}const crew=target.tactics!.siegeCrew!;crew.uncrewed=false;crew.hp=crew.maxHp;target.order={type:'hold'};target.cooldown=1;delete target.tactics!.retreat;target.tactics!.morale=60;delete e.tactics!.capture;e.order={type:'hold'};s.events.push({type:'message',side:e.side,x:target.x,y:target.y,source:e.id,target:target.id,text:'Siege crew replaced: engine captured'});return {target,complete:true};
}
