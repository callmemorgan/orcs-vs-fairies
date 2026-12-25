import { atLevel, distance, inContact, mainBody, nextLeg, offCourse, pathLength, pointAlong } from './army-march';
import { groupRadius } from './group-slots';
import { openDestination, route } from './navigation';
import { sameLevel } from './world-map';
import type { Entity, GameState, Side, TeamId, Vec } from './types';

/**
 * Allied armies start from different bases and walk at different speeds. They meet a safe distance short of the
 * target, whoever has the shorter way sets out later, and then attack as one army.
 */
export interface TeamMarch {
 id:number;teamId:TeamId;target:Vec;staging:Vec;phase:'gather'|'assault';startedAt:number;
 /** A player whose own attack this march supports. The commander never moves that player's troops. */
 leader?:Side;
 /** A few riders after workers and depots. They avoid soldiers and come home. */
 raid?:true;
 participants:{side:Side;ids:number[]}[];
}
export const MAX_TEAM_MARCHES=16;
/** Tiles between the meeting place and the target: outside the sight of a base and of the troops in front of it. */
const STAGING_DISTANCE=20;
/** An ally this many seconds closer than the slowest one waits where it is. */
const HEAD_START=3;
/** An army has gathered when its middle is this close to the meeting place, or when it stands still beside it. */
const CLOSE_UP=4;
/** After this many seconds whoever has arrived attacks anyway. */
const GATHER_LIMIT=150,MARCH_LIMIT=420;
const SMALLEST_ARMY=3;
/** Riders turn back when as many soldiers come this close, and after this many seconds. */
const RAID_CAUTION=7,RAID_LIMIT=110;
/** Fighters another player must send at an enemy base before allied commanders join in, and how closely together. */
const LEAD_FIGHTERS=4,LEAD_SPREAD=12,LEAD_FROM_HOME=16;

export interface MarchHooks {
 /** Hostile entities that this side sees now. */
 seen:(side:Side)=>readonly Entity[];
 /** Enemy buildings that this side sees or remembers. */
 known:(side:Side)=>readonly (Vec & {role:string})[];
 speed:(e:Entity)=>number;
 visible:(side:Side,at:Vec)=>boolean;
 attackMove:(side:Side,ids:number[],to:Vec)=>void;
 /** Walk back to the rally point without looking for a fight. */
 goHome:(side:Side,ids:number[])=>void;
}
interface Contingent {side:Side;units:Entity[]}

function contingents(s:GameState,march:TeamMarch):Contingent[] {
 const wanted=new Map(march.participants.flatMap(p=>p.ids.map(id=>[id,p.side] as const)));
 const units=new Map<Side,Entity[]>();
 for(const e of s.entities)if(e.hp>0&&wanted.get(e.id)===e.side&&sameLevel(e,march.target)){const list=units.get(e.side);if(list)list.push(e);else units.set(e.side,[e]);}
 return march.participants.flatMap(p=>{const list=units.get(p.side);return list?[{side:p.side,units:list}]:[];});
}
const bodyOf=(units:readonly Entity[])=>mainBody(units,groupRadius(units.length)+2);
/** Half of the troops are at least this fast, so the main body moves at about this speed. */
function pace(units:readonly Entity[],hooks:MarchHooks):number {
 const speeds=units.map(hooks.speed).sort((a,b)=>a-b);return Math.max(.1,speeds[Math.floor((speeds.length-1)/2)]);
}
/** Where the armies meet, or undefined when the way is too short to be worth a halt. */
export function stagingPoint(s:GameState,side:Side,bodies:readonly Vec[],target:Vec):Vec|undefined {
 const middle={x:bodies.reduce((sum,b)=>sum+b.x,0)/bodies.length,y:bodies.reduce((sum,b)=>sum+b.y,0)/bodies.length,...atLevel(target)};
 for(const from of [openDestination(s,middle,middle),...bodies]){
  if(!from)continue;
  const path=route(s,from,target,3,side),length=pathLength(from,path);
  if(!path.length)continue;
  const point=length>STAGING_DISTANCE+4?pointAlong(from,path,length+3-STAGING_DISTANCE):undefined;
  return point&&openDestination(s,point,from);
 }
 return undefined;
}
export function startMarch(s:GameState,hooks:MarchHooks,plan:{id:number;teamId:TeamId;target:Vec;leader?:Side;raid?:true;participants:{side:Side;ids:number[]}[]}):TeamMarch {
 const target={x:plan.target.x,y:plan.target.y,...atLevel(plan.target)};
 const march:TeamMarch={id:plan.id,teamId:plan.teamId,target,staging:target,phase:'assault',startedAt:s.time,...(plan.leader===undefined?{}:{leader:plan.leader}),...(plan.raid?{raid:true as const}:{}),participants:plan.participants.map(p=>({side:p.side,ids:[...p.ids]}))};
 const armies=contingents(s,march);
 if(armies.length>1||plan.leader!==undefined){
  const staging=armies.length?stagingPoint(s,armies[0].side,armies.map(a=>bodyOf(a.units)),target):undefined;
  if(staging){march.staging=staging;march.phase='gather';}
 }
 return march;
}
/** The enemy base that another player's troops are attacking, judged only from troops and orders the ally can see. */
export function allyAttack(s:GameState,leader:Side,viewer:Side,homes:readonly Vec[],hooks:MarchHooks):{target:Vec;fighters:Entity[]}|undefined {
 const attackers:{unit:Entity;to:Vec}[]=[];
 for(const unit of s.entities){
  if(unit.side!==leader||unit.kind!=='unit'||unit.hp<=0||unit.role==='worker'||unit.illusion||!hooks.visible(viewer,unit))continue;
  const order=unit.order;
  if(order.type==='attackMove')attackers.push({unit,to:order});
  else if(order.type==='attack'){const target=s.entities.find(e=>e.id===order.target&&e.hp>0);if(target&&hooks.visible(viewer,target))attackers.push({unit,to:target});}
 }
 const away=attackers.filter(a=>sameLevel(a.unit,a.to)&&homes.every(home=>distance(home,a.to)>LEAD_FROM_HOME));
 if(away.length<LEAD_FIGHTERS)return undefined;
 let group:typeof away=[];
 for(const a of away){const near=away.filter(b=>distance(a.to,b.to)<=LEAD_SPREAD);if(near.length>group.length)group=near;}
 if(group.length<LEAD_FIGHTERS)return undefined;
 const middle={x:group.reduce((sum,a)=>sum+a.to.x,0)/group.length,y:group.reduce((sum,a)=>sum+a.to.y,0)/group.length,...atLevel(group[0].to)};
 const base=nearest(hooks.known(viewer),middle);
 return base&&distance(base,middle)<=LEAD_SPREAD+2?{target:{x:base.x,y:base.y,...atLevel(base)},fighters:group.map(a=>a.unit)}:undefined;
}
function nearest<T extends Vec>(points:readonly T[],to:Vec):T|undefined {
 let best:T|undefined,bestDistance=Infinity;
 for(const point of points){const d=distance(point,to);if(d<bestDistance){best=point;bestDistance=d;}}
 return best;
}
/** Send a contingent to a point. Dug-in guns finish their shots first, and pack up when nothing is left to shoot. */
function send(hooks:MarchHooks,army:Contingent,to:Vec,armySize:number,last:boolean):void {
 const astray=offCourse(army.units.filter(e=>e.entrenchedAt===undefined),to,armySize,last);
 for(let i=0;i<astray.length;i+=100)hooks.attackMove(army.side,astray.slice(i,i+100).map(e=>e.id),to);
}
/** Moves a march on by one round of decisions. Returns false when it is over. */
export function stepMarch(s:GameState,march:TeamMarch,hooks:MarchHooks,homes:readonly Vec[]):boolean {
 const armies=contingents(s,march);
 march.participants=armies.map(a=>({side:a.side,ids:a.units.map(e=>e.id)}));
 const all=armies.flatMap(a=>a.units);
 if(march.raid)return raid(s,march,armies[0],hooks);
 if(all.length<SMALLEST_ARMY||s.time-march.startedAt>MARCH_LIMIT)return false;
 let lead:ReturnType<typeof allyAttack>;
 if(march.leader!==undefined){
  lead=allyAttack(s,march.leader,armies[0].side,homes,hooks);
  if(!lead){
   // The other player broke off. Troops that are not fighting yet go home, the others finish what they started.
   if(march.phase==='gather'){for(const a of armies)hooks.goHome(a.side,a.units.filter(e=>e.entrenchedAt===undefined).map(e=>e.id));return false;}
   delete march.leader;
  }else if(distance(lead.target,march.target)>LEAD_SPREAD){
   march.target=lead.target;
   const staging=stagingPoint(s,armies[0].side,armies.map(a=>bodyOf(a.units)),march.target);
   if(staging&&march.phase==='gather')march.staging=staging;else march.phase='assault';
  }
 }
 if(march.phase==='gather')gather(s,march,armies,hooks,lead?.fighters);
 return march.phase==='gather'||assault(s,march,armies,all,hooks);
}
function raid(s:GameState,march:TeamMarch,riders:Contingent|undefined,hooks:MarchHooks):boolean {
 if(!riders)return false;
 const {units,side}=riders,seen=hooks.seen(side),guards=seen.filter(e=>(e.kind==='unit'&&e.role!=='worker'||e.role==='tower')&&units.some(r=>distance(e,r)<RAID_CAUTION)).length;
 const finished=hooks.visible(side,march.target)&&!seen.some(e=>(e.role==='worker'||e.kind==='building')&&distance(e,march.target)<7);
 if(finished||guards>=units.length||s.time-march.startedAt>RAID_LIMIT||units.reduce((sum,e)=>sum+e.hp/e.maxHp,0)<units.length*.45){hooks.goHome(side,units.map(e=>e.id));return false;}
 // Workers first: they are why the riders came.
 const prey=seen.filter(e=>e.role==='worker'&&distance(e,units[0])<9).sort((a,b)=>distance(a,units[0])-distance(b,units[0])||a.id-b.id)[0],to=prey??march.target;
 const astray=units.filter(e=>e.order.type!=='attackMove'||distance(e.order,to)>3);
 if(astray.length)hooks.attackMove(side,astray.map(e=>e.id),to);
 return true;
}
function gather(s:GameState,march:TeamMarch,armies:Contingent[],hooks:MarchHooks,lead?:readonly Entity[]):void {
 const {staging}=march,room=groupRadius(armies.reduce((sum,a)=>sum+a.units.length,0))+2.5;
 const states=armies.map(army=>{
  const body=bodyOf(army.units),arrived=army.units.filter(e=>distance(e,staging)<=room).length>=army.units.length*.7
   &&(distance(body,staging)<=CLOSE_UP||army.units.filter(e=>e.order.type!=='attackMove').length>=army.units.length*.7);
  return {army,arrived,seconds:arrived?0:pathLength(body,route(s,body,staging,3,army.side))/pace(army.units,hooks)};
 });
 let slowest=Math.max(...states.map(state=>state.seconds)),ready=states.every(state=>state.arrived);
 if(lead?.length){
  // The leading army does not stop at the meeting place, so be there when it passes.
  const body=bodyOf(lead),remaining=distance(body,march.target);
  slowest=Math.max(slowest,Math.max(0,remaining*1.15-STAGING_DISTANCE)/pace(lead,hooks));
  ready=remaining<=STAGING_DISTANCE+4;
 }
 if(ready||s.time-march.startedAt>=GATHER_LIMIT){march.phase='assault';return;}
 for(const {army,arrived,seconds} of states){
  const seen=hooks.seen(army.side),count=army.units.length;
  if(inContact(army.units,seen))send(hooks,army,staging,count,true);
  else if(!arrived&&seconds+HEAD_START>=slowest){const to=nextLeg(s,army.side,army.units,staging,seen);send(hooks,army,to,count,to===staging);}
  else if(!arrived){
   // Wait close together. Troops that stand around their base already do.
   const body=bodyOf(army.units);if(army.units.some(e=>e.order.type==='attackMove'))send(hooks,army,{x:body.x,y:body.y,...atLevel(body)},count,true);
  }
 }
}
function assault(s:GameState,march:TeamMarch,armies:Contingent[],all:Entity[],hooks:MarchHooks):boolean {
 const seen=[...new Map(armies.flatMap(a=>hooks.seen(a.side)).map(e=>[e.id,e])).values()];
 const body=mainBody(all,groupRadius(all.length)+2);
 if(armies.some(a=>hooks.visible(a.side,march.target))&&!seen.some(e=>distance(e,march.target)<5)){
  // This place is taken. Go on to what the same owners know nearby, or finish.
  const next=nearest(armies.flatMap(a=>hooks.known(a.side)),body);
  if(!next||distance(next,march.target)<1||distance(next,body)>STAGING_DISTANCE*1.5)return false;
  march.target={x:next.x,y:next.y,...atLevel(next)};
 }
 const to=nextLeg(s,armies[0].side,all,march.target,seen);
 for(const army of armies)send(hooks,army,to,all.length,to===march.target);
 return true;
}
