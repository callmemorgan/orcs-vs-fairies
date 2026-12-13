import { ABILITIES, FACTIONS, UPGRADES } from './content';
import { isGameOver, isVisible } from './simulation';
import type { Entity, GameEvent, GameState, ResourceNode, Side, UnitRole } from './types';

/** Health shown to a player, including enemy illusion disguises. */
export function observedHealth(s:GameState,side:Side,e:Entity):Pick<Entity,'hp'|'maxHp'>{
 const disguise=e.side!==side&&e.illusion&&e.kind==='unit';
 const maxHp=disguise?FACTIONS[s.players[e.side].faction].units[e.role as UnitRole].hp:e.maxHp;
 const hp=disguise&&e.maxHp?e.hp*(maxHp/e.maxHp):e.hp;
 return {hp,maxHp};
}

/** Resource memory contains only values observed while a node was visible. */
export class PlayerView {
 private state:GameState|undefined;
 private resources=new Map<number,ResourceNode & {lastSeen:number}>();
 constructor(readonly side:Side){}
 update(s:GameState){
  if(this.state!==s){this.resources.clear();this.state=s;}
  const visible=s.visible[this.side],width=s.width,height=s.height;
  for(const r of s.resources){
   if(r.x>=0&&r.y>=0&&r.x<width&&r.y<height&&visible.has(Math.floor(r.y)*width+Math.floor(r.x))){
    const prev=this.resources.get(r.id);
    if(prev){prev.x=r.x;prev.y=r.y;prev.kind=r.kind;prev.amount=r.amount;prev.maxAmount=r.maxAmount;prev.lastSeen=s.time;}
    else this.resources.set(r.id,{id:r.id,x:r.x,y:r.y,kind:r.kind,amount:r.amount,maxAmount:r.maxAmount,lastSeen:s.time});
   }
  }
 }
 /** Zero-allocation read-only iteration for renderers; do not mutate entries. */
 remembered(s:GameState):IterableIterator<ResourceNode & {lastSeen:number}>{this.update(s);return this.resources.values();}
 resourcesFor(s:GameState){this.update(s);return [...this.resources.values()].map(r=>({...r,visible:isVisible(s,this.side,r.x,r.y)}));}
 events(s:GameState):GameEvent[]{return s.events.filter(e=>e.side===this.side||isVisible(s,this.side,e.x,e.y)).map(e=>({...e}));}
 observe(s:GameState){
  this.update(s);const side=this.side;
  return {
   version:1,tick:s.tick,time:s.time,side,controller:s.controllers[side],
   map:{size:s.mapSize,width:s.width,height:s.height,version:s.mapVersion,seed:s.seed,starts:s.starts.map(p=>({...p})),terrain:s.terrain.map((t,i)=>s.explored[side].has(i)?t:null)},
   player:{...s.players[side]},opponent:{side:1-side,faction:s.players[side===0?1:0].faction},
   entities:s.entities.filter(e=>e.hp>0&&(e.side===side||isVisible(s,side,e.x,e.y))).map(e=>{
    const {hp,maxHp}=observedHealth(s,side,e);
    const publicFields={id:e.id,side:e.side,kind:e.kind,role:e.role,x:e.x,y:e.y,hp,maxHp,progress:e.progress,gateOpen:e.gateOpen,shield:e.shield,maxShield:e.maxShield,raised:e.raised,entrenchedAt:e.entrenchedAt,surgeUntil:e.surgeUntil};
    return e.side===side?{...publicFields,illusion:e.illusion,order:{...e.order},queue:[...e.queue],rally:e.rally?{...e.rally}:undefined,trainProgress:e.trainProgress,research:e.research,researchProgress:e.researchProgress,carried:e.carried,carriedKind:e.carriedKind,cooldown:e.cooldown,abilityReadyAt:e.abilityReadyAt,expires:e.expires}:publicFields;
   }),
   resources:this.resourcesFor(s),
   corpses:s.corpses.filter(c=>isVisible(s,side,c.x,c.y)).map(c=>({...c})),
   visible:[...s.visible[side]].sort((a,b)=>a-b),explored:[...s.explored[side]].sort((a,b)=>a-b),
   content:{faction:FACTIONS[s.players[side].faction],abilities:ABILITIES,upgrades:UPGRADES},
   result:{finished:isGameOver(s),winner:s.winner,draw:s.draw}
  };
 }
}
