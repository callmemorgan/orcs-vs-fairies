import { playerAge, researchRequirement } from './progression';
import { ECONOMY, FACTIONS, UPGRADES } from './content';
import { walkable, segmentWalkable, openDestination, route, beginStepObstacles, invalidateStepObstacles, endStepObstacles } from './navigation';
import { generateMap, terrainAt, TERRAIN } from './maps';
import type { BuildingDef, BuildingRole, Command, Entity, FactionId, GameOptions, GameState, ResourceNode, Side, UnitDef, UnitRole, UpgradeId, Vec } from './types';

const distance = (a:Vec,b:Vec) => Math.hypot(a.x-b.x,a.y-b.y);
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n));
interface Runtime {
  fog:number;
  ai:number;
  aiTurns:number;
  hits:{source:Entity;target:Entity;amount:number;event:GameState['events'][number]}[];
  routes:Map<number,{key:string;at:number}>;
  abilities:Map<number,number>;
  returning:Set<number>;
  aiWave:[number,number];
  initialScoutDispatched:[boolean,boolean];
  expansionScout:[number|null,number|null];
  expansionScoutDispatched:[boolean,boolean];
  knownEnemyBuildings:[Map<number,Vec & {role:string}>,Map<number,Vec & {role:string}>];
  enemyStartCleared:[boolean,boolean];
  searched:[Set<number>,Set<number>];
  visStamp:Uint32Array;
  visGen:number;
  inStep:boolean;
  byId:Map<number,Entity>;
  resById:Map<number,ResourceNode>;
  aliveBySide:[Entity[],Entity[]];
  unitsScratch:Entity[];
}
const runtimes=new WeakMap<GameState,Runtime>();
function runtime(s:GameState):Runtime {
  let r=runtimes.get(s);
  if(!r){
    r={
      fog:0,ai:0,aiTurns:0,hits:[],routes:new Map(),abilities:new Map(),returning:new Set(),
      aiWave:[0,0],initialScoutDispatched:[false,false],expansionScout:[null,null],expansionScoutDispatched:[false,false],
      knownEnemyBuildings:[new Map(),new Map()],enemyStartCleared:[false,false],searched:[new Set(),new Set()],
      visStamp:new Uint32Array(0),visGen:0,inStep:false,byId:new Map(),resById:new Map(),aliveBySide:[[],[]],unitsScratch:[],
    };
    runtimes.set(s,r);
  }
  return r;
}
const alive=(e:Entity)=>e.hp>0;
function unitDef(s:GameState,e:Entity):UnitDef{return FACTIONS[s.players[e.side].faction].units[e.role as UnitRole];}
function buildingDef(s:GameState,e:Entity):BuildingDef{return FACTIONS[s.players[e.side].faction].buildings[e.role as BuildingRole];}
function radius(s:GameState,e:Entity):number{return e.kind==='building'?buildingDef(s,e).size/2:0.3;}
function near(s:GameState,a:Entity,b:Entity|ResourceNode,range:number):boolean{
  const limit=range+('kind' in b&&b.kind==='building'?radius(s,b):0);
  const dx=a.x-b.x;if(dx>limit||dx<-limit)return false;
  const dy=a.y-b.y;if(dy>limit||dy<-limit)return false;
  return Math.hypot(dx,dy)<=limit;
}
function emit(s:GameState,type:GameState['events'][number]['type'],e:Vec & {side:Side;id?:number},target?:number,text?:string){const event:GameState['events'][number]={type,x:e.x,y:e.y,side:e.side,target,text,source:e.id};s.events.push(event);return event;}
function spawn(s:GameState,side:Side,kind:Entity['kind'],role:UnitRole|BuildingRole,x:number,y:number,progress=1):Entity{
  const f=FACTIONS[s.players[side].faction];const def=kind==='unit'?f.units[role as UnitRole]:f.buildings[role as BuildingRole];
  const e:Entity={id:s.nextId++,side,kind,role,x,y,hp:progress===1?def.hp:Math.max(1,def.hp*.1),maxHp:def.hp,order:{type:'idle'},cooldown:0,progress,queue:[],trainProgress:0,researchProgress:0,facing:2,animation:'idle',animTime:0,momentum:0,illusion:false,expires:0,carried:0,carriedKind:'wood',path:[]};
  if(kind==='unit'&&(def as UnitDef).shield){e.maxShield=(def as UnitDef).shield;e.shield=e.maxShield;}
  s.entities.push(e);
  const rt=runtime(s);
  if(rt.inStep){rt.byId.set(e.id,e);rt.aliveBySide[side].push(e);}
  if(kind==='building')invalidateStepObstacles(s);
  return e;
}
export function createGame(faction:FactionId,seed=1977,opponent:FactionId=faction==='orcs'?'fairies':'orcs',options:GameOptions={}):GameState{
  const map=generateMap(seed,options.mapSize??'medium');
  const s:GameState={controllers:options.controllers??['human','ai'],mapSize:map.size,mapVersion:map.version,terrain:map.terrain,starts:map.starts,draw:false,tick:0,corpses:[],time:0,seed,width:map.width,height:map.height,entities:[],resources:[],players:[{faction,wood:420,ore:220,crystal:0,population:0,cap:12,upgrades:[]},{faction:opponent,wood:420,ore:220,crystal:0,population:0,cap:12,upgrades:[]}],winner:null,events:[],explored:[new Set(),new Set()],visible:[new Set(),new Set()],nextId:1};
  for(const side of [0,1] as Side[]){const {x,y}=s.starts[side],dir=side===0?1:-1;spawn(s,side,'building','hq',x,y);for(let i=0;i<5;i++)spawn(s,side,'unit','worker',x+(-2+i*.85)*dir,y+3*dir);spawn(s,side,'unit','melee',x+3*dir,y+dir);}
  for(const resource of map.resources)s.resources.push({...resource,id:s.nextId++});
  refreshVisibility(s);updatePopulation(s);return s;
}
export function isGameOver(s:GameState):boolean{return s.winner!==null||s.draw;}
export function isVisible(s:GameState,side:Side,x:number,y:number):boolean{return x>=0&&y>=0&&x<s.width&&y<s.height&&s.visible[side].has(Math.floor(y)*s.width+Math.floor(x));}
export function refreshVisibility(s:GameState):void{
  const rt=runtime(s),sw=s.width,sh=s.height,total=sw*sh;
  if(rt.visStamp.length<total)rt.visStamp=new Uint32Array(total);
  const stamp=rt.visStamp;
  const entities=s.entities;
  for(let side=0 as Side;side<=1;side=(side+1) as Side){
    const vis=s.visible[side],exp=s.explored[side];
    vis.clear();
    rt.visGen++;
    if(rt.visGen===0xffffffff){stamp.fill(0);rt.visGen=1;}
    const gen=rt.visGen;
    const fDef=FACTIONS[s.players[side].faction];
    for(let i=0;i<entities.length;i++){
      const e=entities[i];
      if(e.side!==side||e.hp<=0)continue;
      const sight=e.kind==='unit'?fDef.units[e.role as UnitRole].sight:fDef.buildings[e.role as BuildingRole].sight;
      const sightSq=sight*sight;
      const ex=e.x,ey=e.y;
      const y0=Math.max(0,Math.floor(ey-sight)),y1=Math.min(sh-1,Math.ceil(ey+sight));
      for(let y=y0;y<=y1;y++){
        const dy=y+.5-ey,dySq=dy*dy;
        if(dySq>sightSq)continue;
        const maxDx=Math.sqrt(sightSq-dySq);
        const x0=Math.max(0,Math.floor(ex-maxDx-.5)-1),x1=Math.min(sw-1,Math.ceil(ex+maxDx-.5)+1);
        const row=y*sw;
        for(let x=x0;x<=x1;x++){
          const key=row+x;
          if(stamp[key]===gen)continue;
          const dx=x+.5-ex,d2=dx*dx+dySq;
          if(d2<sightSq-1e-9||(d2<=sightSq+1e-9&&Math.hypot(dx,dy)<=sight)){
            stamp[key]=gen;
            vis.add(key);
            exp.add(key);
          }
        }
      }
    }
  }
}
function updatePopulation(s:GameState):void{
  let pop0=0,pop1=0,cap0=0,cap1=0;
  const entities=s.entities;
  for(let i=0;i<entities.length;i++){
    const e=entities[i];
    if(e.hp<=0)continue;
    if(e.kind==='unit'){
      if(!e.illusion){if(e.side===0)pop0++;else pop1++;}
    }else if(e.progress===1){
      const add=e.role==='hq'?12:e.role==='depot'?10:0;
      if(add){if(e.side===0)cap0+=add;else cap1+=add;}
    }
  }
  s.players[0].population=pop0;s.players[0].cap=cap0>100?100:cap0;
  s.players[1].population=pop1;s.players[1].cap=cap1>100?100:cap1;
}
function reserved(s:GameState,side:Side):number{
  let sum=0;const entities=s.entities;
  for(let i=0;i<entities.length;i++){const e=entities[i];if(e.side===side&&e.hp>0)sum+=e.queue.length;}
  return sum;
}
function footprintOverlap(e:Entity,x:number,y:number,size:number):boolean{return Math.abs(e.x-x)<size/2+.35&&Math.abs(e.y-y)<size/2+.35;}
function shovePoint(s:GameState,x:number,y:number,size:number):Vec|undefined{
  // The building is not spawned yet; exclude its collision box, including navigation's .27 unit clearance.
  for(let ring=size/2+1;ring<size/2+5;ring+=.5)for(let i=0;i<32;i++){const a=i/32*Math.PI*2,px=x+Math.cos(a)*ring,py=y+Math.sin(a)*ring;if((Math.abs(px-x)>=size/2+.27||Math.abs(py-y)>=size/2+.27)&&walkable(s,px,py))return {x:px,y:py};}
}
function rallyWalkable(s:GameState,side:Side,x:number,y:number):boolean{
  const fogged=new Set<Entity>();for(const e of s.entities)if(e.kind==='building'&&alive(e)&&e.side!==side&&!isVisible(s,side,e.x,e.y))fogged.add(e);
  if(!fogged.size)return walkable(s,x,y);
  const kept=s.entities;s.entities=kept.filter(e=>!fogged.has(e));
  invalidateStepObstacles(s);
  try{return walkable(s,x,y);}finally{s.entities=kept;invalidateStepObstacles(s);}
}
function refundCost(s:GameState,side:Side,role:UnitRole):void{const cost=FACTIONS[s.players[side].faction].units[role].cost,p=s.players[side];p.wood+=cost.wood;p.ore+=cost.ore;p.crystal+=cost.crystal;}
function refundQueue(s:GameState,e:Entity):void{if(!e.queue.length)return;for(const role of e.queue)refundCost(s,e.side,role);e.queue=[];e.trainProgress=0;}
export function canPlace(s:GameState,side:Side,role:BuildingRole,x:number,y:number):boolean{
  const def=FACTIONS[s.players[side].faction].buildings[role];if(!def||playerAge(s.players[side])<(role==='hq'?2:def.age??1)||!Number.isFinite(x)||!Number.isFinite(y))return false;const r=def.size/2;if(x-r<.5||y-r<.5||x+r>s.width-.5||y+r>s.height-.5)return false;
  for(const dx of [-r,0,r])for(const dy of [-r,0,r])if(!isVisible(s,side,x+dx,y+dy))return false;
  for(let ty=Math.floor(y-r);ty<Math.ceil(y+r);ty++)for(let tx=Math.floor(x-r);tx<Math.ceil(x+r);tx++)if(!TERRAIN[terrainAt(s,tx+.5,ty+.5)].buildable)return false;
  const isFort=role==='wall'||role==='gate';
  for(let i=0;i<s.entities.length;i++){
    const e=s.entities[i];
    if(e.hp<=0)continue;
    if(e.kind==='building'){
      const pad=isFort&&(e.role==='wall'||e.role==='gate')?0:.4;
      const lim=radius(s,e)+r+pad;
      if(Math.abs(e.x-x)<lim&&Math.abs(e.y-y)<lim)return false;
    }else if(e.side!==side&&footprintOverlap(e,x,y,def.size))return false;
  }
  const rLim=r+.8;
  for(let i=0;i<s.resources.length;i++){
    const e=s.resources[i];
    if(e.amount>0&&Math.abs(e.x-x)<rLim&&Math.abs(e.y-y)<rLim)return false;
  }
  return true;
}
function assign(s:GameState,e:Entity,order:Entity['order']):void{if(order.type!=='hold')e.entrenchedAt=undefined;e.order=order;e.path=[];runtime(s).routes.delete(e.id);runtime(s).returning.delete(e.id);}
export function issueCommand(s:GameState,side:Side,c:Command):boolean{
  if(isGameOver(s))return false;const p=s.players[side],f=FACTIONS[p.faction];
  if(c.type==='toggleGate'){
    let changed=false;
    for(const gate of s.entities.filter(e=>c.ids.includes(e.id)&&e.side===side&&alive(e)&&e.role==='gate'&&e.progress===1)){
      if(gate.gateOpen&&s.entities.some(e=>alive(e)&&e.kind==='unit'&&footprintOverlap(e,gate.x,gate.y,buildingDef(s,gate).size)))continue;
      gate.gateOpen=!gate.gateOpen;changed=true;
    }
    if(changed)invalidateStepObstacles(s);
    return changed;
  }
  if(c.type==='setRally'||c.type==='clearRally'){
    const producers=s.entities.filter(e=>c.ids.includes(e.id)&&e.side===side&&alive(e)&&e.kind==='building'&&(e.role==='hq'||e.role==='barracks'));
    if(!producers.length)return false;
    if(c.type==='setRally'){
      if(!Number.isFinite(c.x)||!Number.isFinite(c.y)||c.x<.5||c.y<.5||c.x>s.width-.5||c.y>s.height-.5)return false;
      if(!s.explored[side].has(Math.floor(c.y)*s.width+Math.floor(c.x)))return false;
      if(!rallyWalkable(s,side,c.x,c.y))return false;
    }
    for(const e of producers){if(c.type==='clearRally')delete e.rally;else e.rally={x:c.x,y:c.y};}return true;
  }
  if(c.type==='cancelTrain'){
    const e=s.entities.find(e=>e.id===c.id&&e.side===side&&alive(e)&&e.kind==='building');
    if(!e||!Number.isInteger(c.index)||c.index<0||c.index>=e.queue.length)return false;
    refundCost(s,side,e.queue[c.index]);
    e.queue.splice(c.index,1);if(c.index===0)e.trainProgress=0;return true;
  }
  if(c.type==='train'){
    const e=s.entities.find(e=>e.id===c.id&&e.side===side&&alive(e)&&e.kind==='building'&&e.progress===1);const d=f.units[c.role];if(!e||!d||playerAge(p)<(d.age??1)||(c.role==='worker'?e.role!=='hq':e.role!=='barracks')||e.queue.length>=5||p.wood<d.cost.wood||p.ore<d.cost.ore||p.crystal<d.cost.crystal||p.population+reserved(s,side)>=p.cap)return false;
    p.wood-=d.cost.wood;p.ore-=d.cost.ore;p.crystal-=d.cost.crystal;e.queue.push(c.role);return true;
  }
  if(c.type==='research'){
    const e=s.entities.find(e=>e.id===c.id&&e.side===side&&alive(e)&&e.kind==='building'&&e.progress===1);const d=UPGRADES[c.upgrade];
    if(!e||!d||d.building!==e.role||e.research||researchRequirement(s,side,c.upgrade)||p.wood<d.cost.wood||p.ore<d.cost.ore||p.crystal<d.cost.crystal)return false;
    p.wood-=d.cost.wood;p.ore-=d.cost.ore;p.crystal-=d.cost.crystal;e.research=c.upgrade;e.researchProgress=0;emit(s,'research',e,undefined,`${d.name} started`);return true;
  }
  const units=s.entities.filter(e=>c.ids.includes(e.id)&&e.side===side&&alive(e)&&e.kind==='unit'&&!e.illusion);
  if(!units.length)return false;
  if(c.type==='build'){
    const workers=units.filter(e=>e.role==='worker');const d=f.buildings[c.role];if(!workers.length||!d||(c.role==='hq'&&playerAge(p)<2)||p.wood<d.cost.wood||p.ore<d.cost.ore||p.crystal<d.cost.crystal||!canPlace(s,side,c.role,c.x,c.y))return false;
    const overlapping=s.entities.filter(e=>e.kind==='unit'&&alive(e)&&e.side===side&&footprintOverlap(e,c.x,c.y,d.size));
    const shoves:{e:Entity;x:number;y:number}[]=[];
    for(const u of overlapping){const dest=shovePoint(s,c.x,c.y,d.size);if(!dest)return false;shoves.push({e:u,...dest});}
    p.wood-=d.cost.wood;p.ore-=d.cost.ore;p.crystal-=d.cost.crystal;const b=spawn(s,side,'building',c.role,c.x,c.y,0);for(const shove of shoves){shove.e.x=shove.x;shove.e.y=shove.y;shove.e.path=[];}for(const e of workers)assign(s,e,{type:'build',target:b.id});emit(s,'build',b);return true;
  }
  if(c.type==='ability'){let success=false;for(const e of units){if(useAbility(s,e))success=true;}return success;}
  if(c.type==='move'||c.type==='attackMove'){
    if(!Number.isFinite(c.x)||!Number.isFinite(c.y))return false;
    const width=Math.ceil(Math.sqrt(units.length)),dir=side===0?1:-1;
    const destinations=units.map((e,i)=>{const dx=units.length===1?0:(i%width-(width-1)/2)*.8*dir,dy=units.length===1?0:(Math.floor(i/width)-(width-1)/2)*.8*dir;return openDestination(s,{x:clamp(c.x+dx,.6,s.width-.6),y:clamp(c.y+dy,.6,s.height-.6)},e);});
    let moved=false;units.forEach((e,i)=>{if(destinations[i]){assign(s,e,{type:c.type,...destinations[i]!});moved=true;}});return moved;
  }
  if(c.type==='stop'||c.type==='hold'){for(const e of units)assign(s,e,{type:c.type==='hold'?'hold':'idle'});return true;}
  if(!('target' in c))return false;
  const target=c.type==='gather'?s.resources.find(e=>e.id===c.target&&e.amount>0):s.entities.find(e=>e.id===c.target&&alive(e));
  if(!target||!isVisible(s,side,target.x,target.y))return false;
  if(c.type==='attack'){if(!('side' in target)||target.side===side)return false;for(const e of units)assign(s,e,{type:'attack',target:target.id});return true;}
  const workers=units.filter(e=>e.role==='worker');if(!workers.length)return false;
  if(c.type==='repair'&&(!('side' in target)||target.side!==side||target.kind!=='building'||(target.hp>=target.maxHp&&target.progress>=1)))return false;
  for(const e of workers)assign(s,e,{type:c.type==='gather'?'gather':'build',target:target.id});return true;
}
function useAbility(s:GameState,e:Entity):boolean{
  const rt=runtime(s);
  if((rt.abilities.get(e.id)??0)>s.time)return false;const ability=unitDef(s,e).ability;if(!ability)return false;
  const allies=rt.inStep?rt.aliveBySide[e.side]:s.entities;
  if(ability==='entrench'){
    if(e.entrenchedAt!==undefined){e.entrenchedAt=undefined;assign(s,e,{type:'idle'});}else{assign(s,e,{type:'hold'});e.entrenchedAt=s.time;}
  }else if(ability==='raise'){
    updatePopulation(s);let count=0;
    for(const corpse of [...s.corpses].sort((a,b)=>distance(e,a)-distance(e,b))){
      if(count>=2||s.players[e.side].population+reserved(s,e.side)>=s.players[e.side].cap)break;
      if(corpse.expires<=s.time||distance(e,corpse)>6||!isVisible(s,e.side,corpse.x,corpse.y)||!walkable(s,corpse.x,corpse.y))continue;
      const raised=spawn(s,e.side,'unit','melee',corpse.x,corpse.y);raised.hp=raised.maxHp*.5;raised.raised=true;raised.expires=s.time+35;raised.order={type:'attackMove',x:e.x,y:e.y};s.corpses=s.corpses.filter(c=>c.id!==corpse.id);count++;updatePopulation(s);
    }
    if(!count)return false;rt.abilities.set(e.id,s.time+22);
  }else if(ability==='illusion'){
    let placed=0;
    for(const offset of [-.6,.6]){
      const desired={x:clamp(e.x+offset,.5,s.width-.5),y:clamp(e.y-offset,.5,s.height-.5)};
      const point=walkable(s,desired.x,desired.y)?desired:openDestination(s,desired,e);if(!point)continue;
      const clone=spawn(s,e.side,'unit',e.role,point.x,point.y);clone.illusion=true;clone.hp=clone.maxHp*.4;clone.maxHp=clone.hp;clone.expires=s.time+18;clone.order={...e.order};placed++;
    }
    if(!placed)return false;rt.abilities.set(e.id,s.time+35);
  }else if(ability==='surge'){
    let affected=false;
    for(let i=0;i<allies.length;i++){
      const ally=allies[i];
      if(ally.side===e.side&&ally.hp>0&&ally.kind==='unit'&&!ally.illusion&&Math.abs(e.x-ally.x)<5&&Math.abs(e.y-ally.y)<5&&distance(e,ally)<5){ally.hp=Math.min(ally.maxHp,ally.hp+35);ally.surgeUntil=s.time+6;affected=true;}
    }
    if(!affected)return false;rt.abilities.set(e.id,s.time+20);
  }else if(ability==='ward'){
    let restored=false;
    for(let i=0;i<allies.length;i++){
      const ally=allies[i];
      if(ally.side===e.side&&ally.hp>0&&ally.kind==='unit'&&!ally.illusion&&(ally.shield??0)<(ally.maxShield??0)&&Math.abs(e.x-ally.x)<5&&Math.abs(e.y-ally.y)<5&&distance(e,ally)<5){ally.shield=Math.min(ally.maxShield!,(ally.shield??0)+24);restored=true;}
    }
    if(!restored)return false;rt.abilities.set(e.id,s.time+20);
  }else if(ability==='heal'){
    let healed=false;
    for(let i=0;i<allies.length;i++){
      const ally=allies[i];
      if(ally.side===e.side&&ally.hp>0&&ally.kind==='unit'&&!ally.illusion&&ally.hp<ally.maxHp&&Math.abs(e.x-ally.x)<5&&Math.abs(e.y-ally.y)<5&&distance(e,ally)<5){ally.hp=Math.min(ally.maxHp,ally.hp+35);healed=true;}
    }
    if(!healed)return false;rt.abilities.set(e.id,s.time+18);
  }else {e.momentum=Math.min(1,e.momentum+.5);rt.abilities.set(e.id,s.time+25);}
  e.abilityReadyAt=rt.abilities.get(e.id)??s.time;
  emit(s,'ability',e);return true;
}
function walkTo(e:Entity,x:number,y:number):void{
  const dx=x-e.x,dy=y-e.y;
  if(dx!==0||dy!==0)e.facing=(Math.round(Math.atan2(dy,dx)/(Math.PI/4))+8)%8;
  e.x=x;e.y=y;e.animation='walk';
}
function upgradeFactor(s:GameState,e:Entity,effect:'gather'|'speed'|'damage'):number{
  const upgrades=s.players[e.side].upgrades;
  if(!upgrades.length)return 1;
  let factor=1;
  for(let i=0;i<upgrades.length;i++){const u=UPGRADES[upgrades[i]];if(u.appliesTo===e.role)factor*=u.effects[effect]??1;}
  return factor;
}
function movementSpeed(s:GameState,e:Entity):number{
  const terrain=terrainAt(s,e.x,e.y);
  const terrainSpeed=FACTIONS[s.players[e.side].faction].terrainSpeeds?.[terrain]??TERRAIN[terrain].speed;
  return unitDef(s,e).speed*terrainSpeed*upgradeFactor(s,e,'speed')*(e.illusion?1.08:1)*((e.surgeUntil??0)>s.time?1.25:1);
}
function move(s:GameState,e:Entity,to:Vec,dt:number,reach=.45):boolean{
  const distTo=distance(e,to);
  if(distTo<=reach){e.path=[];return true;}
  if(distTo<reach+.85){const amount=Math.min(distTo-reach+.02,movementSpeed(s,e)*dt),x=e.x+(to.x-e.x)/distTo*amount,y=e.y+(to.y-e.y)/distTo*amount;if(segmentWalkable(s,e,{x,y})){walkTo(e,x,y);return distance(e,to)<=reach;}}
  const rt=runtime(s),key=`${Math.floor(to.x*2)},${Math.floor(to.y*2)},${reach.toFixed(1)}`,cache=rt.routes.get(e.id);
  if(!cache||cache.key!==key||(!e.path.length&&s.time-cache.at>1.3)||s.time-cache.at>5){e.path=route(s,e,to,reach,e.side);rt.routes.set(e.id,{key,at:s.time});}
  // Nearby troops may converge on the same grid center. Skip a nearby waypoint
  // when the following segment is already clear, rather than requiring exact arrival.
  while(e.path.length>1&&distance(e,e.path[0])<.6&&segmentWalkable(s,e,e.path[1]))e.path.shift();
  if(!e.path.length)return false;const p=e.path[0],d=distance(e,p),speed=movementSpeed(s,e),amount=Math.min(d,speed*dt);
  if(d<.09){e.path.shift();return false;}const nx=e.x+(p.x-e.x)/d*amount,ny=e.y+(p.y-e.y)/d*amount;
  if(segmentWalkable(s,e,{x:nx,y:ny})){walkTo(e,nx,ny);}else if(segmentWalkable(s,e,{x:nx,y:e.y})&&Math.abs(nx-e.x)>.001){walkTo(e,nx,e.y);}else if(segmentWalkable(s,e,{x:e.x,y:ny})&&Math.abs(ny-e.y)>.001){walkTo(e,e.x,ny);}else{e.path=[];rt.routes.delete(e.id);}
  if(d<=amount+.06)e.path.shift();return distance(e,to)<=reach;
}
function emplaced(s:GameState,e:Entity):boolean{return e.entrenchedAt!==undefined&&s.time-e.entrenchedAt>=3;}
function weaponRange(s:GameState,e:Entity):number{return e.kind==='building'?7:unitDef(s,e).range+(emplaced(s,e)&&e.role==='special'?3:0);}
function damage(s:GameState,a:Entity,b:Entity):void{
  const d=a.kind==='unit'?unitDef(s,a):null;
  let armor=(b.kind==='unit'?unitDef(s,b).armor:3)+(emplaced(s,b)?2:0);
  const bUpgrades=s.players[b.side].upgrades;
  for(let i=0;i<bUpgrades.length;i++){const u=UPGRADES[bUpgrades[i]];if(u.appliesTo===b.role)armor+=u.effects.armor??0;}
  const base=d?d.damage*upgradeFactor(s,a,'damage'):19;const bonus=d?.ability==='momentum'?1+a.momentum*.40:emplaced(s,a)?1.15:1;const hit=Math.max(1,base*bonus*(b.kind==='building'?(d?.buildingDamageMultiplier??1):(d?.bonusAgainst?.[b.role as UnitRole]??1))-armor)*(a.illusion?.25:1);
  a.cooldown=(d?.cooldown??1.4)/(d?.ability==='momentum'?1+a.momentum*.15:1);if(d?.ability==='momentum')a.momentum=Math.min(1,a.momentum+.15);a.animation='attack';a.animTime=0;const event=emit(s,'attack',a,b.id);runtime(s).hits.push({source:a,target:b,amount:hit,event});
}
function die(s:GameState,e:Entity):void{
  if(e.kind==='building'){refundQueue(s,e);invalidateStepObstacles(s);}
  if(e.kind==='unit'&&!e.illusion&&!e.raised)s.corpses.push({id:e.id,x:e.x,y:e.y,expires:s.time+45});
  e.hp=0;e.animation='death';e.animTime=0;e.order={type:'idle'};e.path=[];emit(s,'death',e);
}
function enemy(s:GameState,e:Entity,max:number,onlyInRange=false):Entity|undefined{
  const rt=runtime(s),foes=rt.inStep?rt.aliveBySide[1-e.side]:s.entities;
  const vis=s.visible[e.side],sw=s.width,sh=s.height;
  const ex=e.x,ey=e.y,bound=max+2;
  let best:Entity|undefined,bestDist=Infinity;
  for(let i=0;i<foes.length;i++){
    const b=foes[i];
    if(b.hp<=0||b.side===e.side)continue;
    const dx=ex-b.x;if(dx>bound||dx<-bound)continue;
    const dy=ey-b.y;if(dy>bound||dy<-bound)continue;
    if(b.x<0||b.y<0||b.x>=sw||b.y>=sh||!vis.has(Math.floor(b.y)*sw+Math.floor(b.x)))continue;
    const br=b.kind==='building'?buildingDef(s,b).size/2:0;
    const hyp=Math.hypot(dx,dy);
    if(onlyInRange&&hyp>max+br)continue;
    const d=hyp-(b.kind==='building'?br:0.3);
    if(d<=max&&(d<bestDist||(best?.kind==='building'&&b.kind==='unit'))){best=b;bestDist=d;}
  }
  return best;
}
function fight(s:GameState,e:Entity,b:Entity,dt:number):void{const range=weaponRange(s,e);if(near(s,e,b,range)){e.facing=(Math.round(Math.atan2(b.y-e.y,b.x-e.x)/(Math.PI/4))+8)%8;if(e.cooldown<=0)damage(s,e,b);}else if(e.kind==='unit')move(s,e,b,dt,range+(b.kind==='building'?radius(s,b):0)-.1);}
function gather(s:GameState,e:Entity,target:number,dt:number):void{
  const rt=runtime(s),node=rt.inStep?rt.resById.get(target):s.resources.find(n=>n.id===target);
  if(e.carried>=18||node?.amount===0&&e.carried>0)rt.returning.add(e.id);
  if(rt.returning.has(e.id)){
    const allies=rt.inStep?rt.aliveBySide[e.side]:s.entities;
    let depot:Entity|undefined,bestD=Infinity;
    for(let i=0;i<allies.length;i++){
      const b=allies[i];
      if(b.side===e.side&&b.hp>0&&b.kind==='building'&&b.progress===1&&(b.role==='hq'||b.role==='depot')){
        const d=distance(e,b);if(d<bestD){bestD=d;depot=b;}
      }
    }
    if(!depot){assign(s,e,{type:'idle'});return;}
    if(near(s,e,depot,1.1)){s.players[e.side][e.carriedKind]+=e.carried;const deposit=emit(s,'gather',e,depot.id);deposit.amount=e.carried;deposit.resource=e.carriedKind;e.carried=0;rt.returning.delete(e.id);}
    else move(s,e,depot,dt,radius(s,depot)+1);
    return;
  }
  if(!node||node.amount<=0){
    const wantKind=node?.kind??e.carriedKind;
    let next:ResourceNode|undefined,bestD=Infinity;
    for(let i=0;i<s.resources.length;i++){
      const n=s.resources[i];
      if(n.amount>0&&n.kind===wantKind&&isVisible(s,e.side,n.x,n.y)){
        const d=distance(e,n);if(d<bestD){bestD=d;next=n;}
      }
    }
    assign(s,e,next?{type:'gather',target:next.id}:{type:'idle'});return;
  }
  if(e.carried>0&&e.carriedKind!==node.kind){rt.returning.add(e.id);return;}
  if(distance(e,node)>1.2){move(s,e,node,dt,1.1);return;}
  e.animation='attack';e.carriedKind=node.kind;const amount=Math.min(node.amount,dt*ECONOMY.harvestPerSecond*upgradeFactor(s,e,'gather')*(node.kind==='crystal'?.6:1),18-e.carried);node.amount-=amount;e.carried+=amount;
  if(node.amount<=0)invalidateStepObstacles(s);
}
function construct(s:GameState,e:Entity,id:number,dt:number):void{
  const rt=runtime(s),cand=rt.inStep?rt.byId.get(id):s.entities.find(b=>b.id===id);
  const b=cand&&cand.hp>0&&cand.side===e.side&&cand.kind==='building'?cand:undefined;
  if(!b){assign(s,e,{type:'idle'});return;}if(!near(s,e,b,1.2)){move(s,e,b,dt,radius(s,b)+1.1);return;}
  const def=buildingDef(s,b);e.animation='attack';if(b.progress<1){const amount=Math.min(1-b.progress,dt/def.buildTime);b.progress+=amount;b.hp=Math.min(b.maxHp,b.hp+amount*b.maxHp*.9);if(b.progress>=1){b.progress=1;emit(s,'build',b,undefined,'Construction complete');updatePopulation(s);}}
  else if(b.hp<b.maxHp){const p=s.players[e.side],amount=Math.min(b.maxHp-b.hp,dt*18,p.wood*10);p.wood-=amount*.1;b.hp+=amount;}
  else assign(s,e,{type:'idle'});
}
function production(s:GameState,e:Entity,dt:number):void{
  if(e.progress<1||!e.queue.length)return;const role=e.queue[0],d=FACTIONS[s.players[e.side].faction].units[role];if(s.players[e.side].population>=s.players[e.side].cap)return;
  if(e.trainProgress<1)e.trainProgress=Math.min(1,e.trainProgress+dt/d.trainTime);if(e.trainProgress<1)return;
  let point:Vec|undefined;for(let ring=radius(s,e)+1;ring<=radius(s,e)+6&&!point;ring+=.5)for(let i=0;i<24;i++){const angle=i/24*Math.PI*2+(e.side===0?0:Math.PI),p={x:e.x+Math.cos(angle)*ring,y:e.y+Math.sin(angle)*ring};if(walkable(s,p.x,p.y)){point=p;break;}}
  if(!point){refundCost(s,e.side,role);e.queue.shift();e.trainProgress=0;return;}
  const u=spawn(s,e.side,'unit',role,point.x,point.y);e.trainProgress=0;e.queue.shift();emit(s,'train',u);updatePopulation(s);if(e.rally)issueCommand(s,e.side,{type:'move',ids:[u.id],...e.rally});
}
function separateUnits(s:GameState):void{
  const rt=runtime(s),units=rt.unitsScratch;units.length=0;
  const entities=s.entities;
  for(let i=0;i<entities.length;i++){const e=entities[i];if(e.kind==='unit'&&e.hp>0)units.push(e);}
  const len=units.length;
  for(let i=0;i<len;i++){
    const a=units[i];
    for(let j=i+1;j<len;j++){
      const b=units[j];
      const ddx=a.x-b.x;if(ddx>=.58||ddx<=-.58)continue;
      const ddy=a.y-b.y;if(ddy>=.58||ddy<=-.58)continue;
      const d=Math.hypot(ddx,ddy);if(d>=.58)continue;
      const dx=d>.001?ddx/d:(a.id%2?1:-1),dy=d>.001?ddy/d:.3,push=(.58-d)*.22;
      const ax=a.x+dx*push,ay=a.y+dy*push,bx=b.x-dx*push,by=b.y-dy*push;
      if(walkable(s,ax,ay)){a.x=ax;a.y=ay;}
      if(walkable(s,bx,by)){b.x=bx;b.y=by;}
    }
  }
}
// Units alive at the beginning of this step finish their attacks together.
// This prevents entity-array order from cancelling the other side's lethal hit.
function resolveHits(s:GameState):void{
  const hits=runtime(s).hits;
  if(hits.length){
    const groups=new Map<Entity,Runtime['hits']>();
    for(let i=0;i<hits.length;i++){const hit=hits[i],group=groups.get(hit.target);if(group)group.push(hit);else groups.set(hit.target,[hit]);}
    for(const [target,gHits] of groups){
      if(!alive(target))continue;
      let total=0,bestAmt=-Infinity,bestSrc=gHits[0].source.id;
      for(let i=0;i<gHits.length;i++){const h=gHits[i];total+=h.amount;if(h.amount>bestAmt){bestAmt=h.amount;bestSrc=h.source.id;}}
      const absorbed=Math.min(target.shield??0,total),actual=Math.min(target.hp,total-absorbed)+absorbed;
      target.shield=Math.max(0,(target.shield??0)-absorbed);target.hp=Math.max(0,target.hp-(total-absorbed));target.lastDamagedAt=s.time;
      for(let i=0;i<gHits.length;i++)gHits[i].event.amount=actual*gHits[i].amount/total;
      target.lastAttacker=bestSrc;
      if(target.hp===0)die(s,target);
    }
  }
  let hasHq0=false,hasHq1=false;
  const entities=s.entities;
  for(let i=0;i<entities.length;i++){
    const e=entities[i];
    if(e.role==='hq'&&e.hp>0&&e.progress===1){if(e.side===0)hasHq0=true;else hasHq1=true;}
  }
  if(!hasHq0&&!hasHq1)s.draw=true;else if(!hasHq0||!hasHq1)s.winner=!hasHq0?1:0;
}
function hasWoundedNearby(allies:Entity[],e:Entity):boolean{
  for(let i=0;i<allies.length;i++){
    const a=allies[i];
    if(a.side===e.side&&a.hp>0&&a.kind==='unit'&&a.hp<=a.maxHp-15&&Math.abs(e.x-a.x)<5&&Math.abs(e.y-a.y)<5&&distance(e,a)<5)return true;
  }
  return false;
}
export function stepGame(s:GameState,dt:number):void{
  s.events=[];if(isGameOver(s)||!Number.isFinite(dt)||dt<=0)return;dt=Math.min(dt,.25);s.time+=dt;s.tick++;
  const rt=runtime(s);rt.hits.length=0;
  beginStepObstacles(s);
  try{
    rt.fog-=dt;if(rt.fog<=0){refreshVisibility(s);rt.fog=.2;}
    rt.ai-=dt;if(rt.ai<=0){for(const side of (rt.aiTurns++%2?[1,0]:[0,1]) as Side[])if(s.controllers[side]==='ai')runAI(s,side);rt.ai+=1;}

    // Build O(1) lookup indices once for the main entity loop.
    rt.byId.clear();rt.resById.clear();rt.aliveBySide[0].length=0;rt.aliveBySide[1].length=0;
    const entities=s.entities;
    const initialCount=entities.length;
    for(let i=0;i<initialCount;i++){
      const e=entities[i];
      rt.byId.set(e.id,e);
      if(e.hp>0)rt.aliveBySide[e.side].push(e);
    }
    for(let i=0;i<s.resources.length;i++){const r=s.resources[i];rt.resById.set(r.id,r);}
    rt.inStep=true;

    for(let i=0;i<initialCount;i++){
      const e=entities[i];
      e.animTime+=dt;if(!alive(e)){if(e.kind==='building')refundQueue(s,e);continue;}if(e.expires&&s.time>=e.expires){die(s,e);continue;}e.cooldown=Math.max(0,e.cooldown-dt);if(e.animation!=='attack'||e.animTime>.4)e.animation='idle';e.momentum=Math.max(0,e.momentum-dt*.014);
      if(e.kind==='building'){
        if(e.progress===1&&buildingDef(s,e).ability==='heal'){
          const allies=rt.aliveBySide[e.side];
          for(let j=0;j<allies.length;j++){
            const ally=allies[j];
            if(ally.hp>0&&ally.kind==='unit'&&!ally.illusion&&Math.abs(ally.x-e.x)<6&&Math.abs(ally.y-e.y)<6&&distance(ally,e)<6)ally.hp=Math.min(ally.maxHp,ally.hp+dt*2.5);
          }
        }
        if(e.research){e.researchProgress+=dt/UPGRADES[e.research].researchTime;if(e.researchProgress>=1){s.players[e.side].upgrades.push(e.research);emit(s,'research',e,undefined,`${UPGRADES[e.research].name} complete`);e.research=undefined;e.researchProgress=0;}}
        production(s,e,dt);
        if(e.role==='tower'&&e.progress===1){const b=enemy(s,e,7);if(b)fight(s,e,b,dt);}
        continue;
      }
      const d=unitDef(s,e);
      if(e.maxShield&&s.time-(e.lastDamagedAt??-6)>=6)e.shield=Math.min(e.maxShield,(e.shield??0)+4*dt);
      if(!e.illusion&&(d.ability==='raise'||d.ability==='ward'))useAbility(s,e);
      const o=e.order;
      // Holding units defend within weapon range without pursuing beyond their position.
      if(o.type==='hold'){
        const range=weaponRange(s,e),b=enemy(s,e,range,true);
        if(b&&near(s,e,b,range)){fight(s,e,b,dt);if(!e.illusion&&(d.ability==='illusion'||d.ability==='heal'||(d.ability==='surge'&&hasWoundedNearby(rt.aliveBySide[e.side],e))))useAbility(s,e);}
        continue;
      }
      if(o.type==='gather'){gather(s,e,o.target,dt);continue;}
      if(o.type==='build'){construct(s,e,o.target,dt);continue;}
      if(o.type==='move'){if(move(s,e,o,dt,.5))assign(s,e,{type:'idle'});continue;}
      if(o.type==='attack'){
        const cand=rt.byId.get(o.target);
        const b=cand&&cand.hp>0&&cand.side!==e.side?cand:undefined;
        if(!b||!isVisible(s,e.side,b.x,b.y)){assign(s,e,{type:'idle'});continue;}
        fight(s,e,b,dt);continue;
      }
      const b=enemy(s,e,d.role==='worker'?2:Math.min(d.sight,7));
      if(b){fight(s,e,b,dt);if(!e.illusion&&(d.ability==='illusion'||d.ability==='heal'||(d.ability==='surge'&&hasWoundedNearby(rt.aliveBySide[e.side],e))))useAbility(s,e);}
      else if(o.type==='attackMove'&&move(s,e,o,dt,.65))assign(s,e,{type:'idle'});
    }
    resolveHits(s);
    if(s.corpses.length){
      let keepAll=true;
      for(let i=0;i<s.corpses.length;i++)if(s.corpses[i].expires<=s.time){keepAll=false;break;}
      if(!keepAll)s.corpses=s.corpses.filter(c=>c.expires>s.time);
    }
    separateUnits(s);
    let prune=false;
    for(let i=0;i<s.entities.length;i++)if(s.entities[i].hp<=0&&s.entities[i].animTime>=1.2){prune=true;break;}
    if(prune)s.entities=s.entities.filter(e=>alive(e)||e.animTime<1.2);
    updatePopulation(s);
  }finally{
    rt.inStep=false;
    endStepObstacles(s);
  }
}
/** AI issues exactly the commands accepted for humans, using current visibility only. */
export function runAI(s:GameState,side:Side=1):void{
  if(isGameOver(s))return;const owned=s.entities.filter(e=>e.side===side&&alive(e)),workers=owned.filter(e=>e.kind==='unit'&&e.role==='worker'),buildings=owned.filter(e=>e.kind==='building'),hq=buildings.find(e=>e.role==='hq');if(!hq)return;
  const f=FACTIONS[s.players[side].faction],p=s.players[side],age=playerAge(p);
  const available=s.resources.filter(n=>n.amount>0&&isVisible(s,side,n.x,n.y));
  const wantCrystal=buildings.some(b=>b.role==='barracks')&&available.some(n=>n.kind==='crystal')?(p.crystal<40?2:p.crystal<100?1:0):0;
  const desired={wood:Math.max(1,Math.ceil((workers.length-wantCrystal)*.6)),ore:Math.max(1,workers.length-wantCrystal-Math.ceil((workers.length-wantCrystal)*.6)),crystal:wantCrystal};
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
    if(workers.some(w=>w.order.type==='build'&&w.order.target===site.id))continue;
    const builder=workers.filter(w=>w.order.type==='idle'||w.order.type==='gather').sort((a,b)=>distance(a,site)-distance(b,site))[0];
    if(builder)issueCommand(s,side,{type:'repair',ids:[builder.id],target:site.id});
  }
  if(workers.length+ hq.queue.filter(r=>r==='worker').length<(age===1?13:age===2?19:24)&&hq.queue.length<2)issueCommand(s,side,{type:'train',id:hq.id,role:'worker'});
  if(hq.progress===1&&!hq.research&&workers.length>=7)for(const id of ['worker-harvest','worker-speed','town-age','citadel-age'] as UpgradeId[]){const u=UPGRADES[id];if(u.building==='hq'&&!researchRequirement(s,side,id)&&p.wood>=u.cost.wood+120&&p.ore>=u.cost.ore+80&&p.crystal>=u.cost.crystal){issueCommand(s,side,{type:'research',id:hq.id,upgrade:id});break;}}
  // Claim an observed outer deposit with a new production/drop-off center.
  if(age>=2&&workers.length>=13&&buildings.filter(b=>b.role==='hq').length<2&&!workers.some(w=>w.order.type==='build')&&p.wood>=400&&p.ore>=220){
    const deposit=available.filter(n=>n.amount>300&&distance(n,hq)>14&&!buildings.some(b=>(b.role==='hq'||b.role==='depot')&&distance(b,n)<8)).sort((a,b)=>distance(a,hq)-distance(b,hq))[0];
    if(deposit){const builder=workers.filter(w=>w.order.type==='gather'||w.order.type==='idle').sort((a,b)=>distance(a,deposit)-distance(b,deposit))[0];
      if(builder){let placed=false;for(let r=4;r<=7&&!placed;r++)for(let i=0;i<12&&!placed;i++){const x=Math.floor(deposit.x+Math.cos(i*Math.PI/6)*r)+.5,y=Math.floor(deposit.y+Math.sin(i*Math.PI/6)*r)+.5;if(canPlace(s,side,'hq',x,y))placed=issueCommand(s,side,{type:'build',ids:[builder.id],role:'hq',x,y});}}
    }
  }
  const queued=reserved(s,side);let buildRole:BuildingRole|undefined;
  if(!buildings.some(b=>b.role==='barracks'))buildRole='barracks';else if(p.cap-p.population-queued<5&&p.cap<100&&!buildings.some(b=>b.role==='depot'&&b.progress<1))buildRole='depot';else if(s.time>100&&!buildings.some(b=>b.role==='tower'))buildRole='tower';else if(s.time>180&&buildings.filter(b=>b.role==='barracks').length<(age===3&&p.wood>700&&p.ore>300?5:(age>=2||s.time>420)&&p.wood>400?3:2))buildRole='barracks';
  if(buildRole&&!workers.some(e=>e.order.type==='build')){const builder=workers[0];if(builder){const dir=side===0?1:-1;let placed=false;for(let r=5;r<=10&&!placed;r+=2)for(let i=0;i<16&&!placed;i++){const angle=i*Math.PI/8;const x=hq.x+Math.round(Math.cos(angle)*r)*dir,y=hq.y+Math.round(Math.sin(angle)*r)*dir;if(canPlace(s,side,buildRole,x,y))placed=issueCommand(s,side,{type:'build',ids:[builder.id],role:buildRole,x,y});}}}
  // A short defensive screen beside the tower leaves a gate in the army's route.
  if(age>=2&&p.wood>220&&p.ore>160&&!workers.some(w=>w.order.type==='build')){
    const tower=buildings.find(b=>b.role==='tower'&&b.progress===1),builder=workers.find(w=>w.order.type==='gather'||w.order.type==='idle');
    if(tower&&builder){const dir=side===0?1:-1;const slots:[BuildingRole,number,number][]=[['gate',0,3.5],['wall',-1.5,3.5],['wall',1.5,3.5],['wall',-2.5,3.5],['wall',2.5,3.5]];
      for(const [role,dx,dy] of slots){const x=tower.x+dx*dir,y=tower.y+dy*dir;if(buildings.some(b=>Math.hypot(b.x-x,b.y-y)<.4))continue;if(canPlace(s,side,role,x,y)&&issueCommand(s,side,{type:'build',ids:[builder.id],role,x,y}))break;}
    }
  }
  for(const gate of buildings.filter(b=>b.role==='gate'&&b.progress===1)){
    const danger=s.entities.some(e=>e.side!==side&&alive(e)&&isVisible(s,side,e.x,e.y)&&distance(e,gate)<9);
    if(!!gate.gateOpen===danger)issueCommand(s,side,{type:'toggleGate',ids:[gate.id]});
  }
  const army=owned.filter(e=>e.kind==='unit'&&e.role!=='worker'&&!e.illusion);
  const visibleEnemy=s.entities.filter(e=>e.side!==side&&alive(e)&&e.kind==='unit'&&isVisible(s,side,e.x,e.y));
  const planned=[...army.filter(e=>!e.raised).map(e=>e.role),...buildings.flatMap(e=>e.queue).filter(r=>r!=='worker')];
  const weights:Partial<Record<UnitRole,number>>={...f.ai.composition,spear:visibleEnemy.some(e=>e.role==='cavalry')?.28:.1,cavalry:visibleEnemy.some(e=>e.role==='ranged')?.25:.16,siege:.18};
  const roles=(Object.keys(f.units) as UnitRole[]).filter(r=>r!=='worker'&&(f.units[r].age??1)<=age);
  for(const b of buildings.filter(e=>e.role==='barracks'&&e.progress===1)){
    if(age>=2&&!b.research&&army.length>=5)for(const id of ['forged-weapons','tempered-armor','veteran-arms'] as UpgradeId[]){const d=UPGRADES[id];if(!researchRequirement(s,side,id)&&p.wood>d.cost.wood+180&&p.ore>d.cost.ore+120){issueCommand(s,side,{type:'research',id:b.id,upgrade:id});break;}}
    if(b.queue.length>=2)continue;
    // Maintain a small defensive force, then save enough to advance.
    const nextAge:UpgradeId|undefined=age===1?'town-age':age===2?'citadel-age':undefined;
    if(nextAge&&army.length>=7&&!hq.research&&s.time>(age===1?150:380)&&!visibleEnemy.some(e=>distance(e,hq)<14)&&p.wood<UPGRADES[nextAge].cost.wood+120)continue;
    const total=roles.reduce((n,r)=>n+(weights[r]??.1),0);
    const role=[...roles].sort((a,b)=>((planned.length+1)*(weights[b]??.1)/total-planned.filter(r=>r===b).length)-((planned.length+1)*(weights[a]??.1)/total-planned.filter(r=>r===a).length))[0];
    if(issueCommand(s,side,{type:'train',id:b.id,role}))planned.push(role);
  }
  // Emplace within firing distance, and pack up when the position has no targets.
  for(const unit of army.filter(e=>unitDef(s,e).ability==='entrench')){
    const target=enemy(s,unit,unitDef(s,unit).range+(unit.role==='special'?3:0),true);
    if(target&&unit.entrenchedAt===undefined)issueCommand(s,side,{type:'ability',ids:[unit.id]});
    else if(!target&&unit.entrenchedAt!==undefined)issueCommand(s,side,{type:'ability',ids:[unit.id]});
  }
  const seen=s.entities.filter(e=>e.side!==side&&alive(e)&&isVisible(s,side,e.x,e.y));const threat=seen.find(e=>distance(e,hq)<12);const rt=runtime(s);
  const remembered=rt.knownEnemyBuildings[side];
  for(const [id,point] of remembered)if(isVisible(s,side,point.x,point.y)&&!seen.some(e=>e.id===id))remembered.delete(id);
  for(const e of seen)if(e.kind==='building')remembered.set(e.id,{x:e.x,y:e.y,role:e.role});
  const enemyStart=s.starts[side===0?1:0];if(isVisible(s,side,enemyStart.x,enemyStart.y)&&!seen.some(e=>e.role==='hq'&&distance(e,enemyStart)<4))rt.enemyStartCleared[side]=true;

  if(age>=2&&(s.mapSize==='large'||s.mapSize==='huge')&&!rt.expansionScoutDispatched[side]&&army.length>=3){
    const scout=army.find(e=>e.role==='cavalry')??army.find(e=>e.role==='melee');
    const x=Math.floor(s.width*.23)+.5,y=Math.floor(s.height*.58)+.5;
    if(scout&&issueCommand(s,side,{type:'move',ids:[scout.id],x:side===0?x:s.width-x,y:side===0?y:s.height-y})){rt.expansionScout[side]=scout.id;rt.expansionScoutDispatched[side]=true;}
  }
  if(rt.expansionScout[side]!==null&&!army.some(e=>e.id===rt.expansionScout[side]&&e.order.type==='move'))rt.expansionScout[side]=null;

  if(threat){const ready=army.filter(e=>e.order.type!=='attack'&&e.entrenchedAt===undefined);if(ready.length)issueCommand(s,side,{type:'attackMove',ids:ready.map(e=>e.id),x:threat.x,y:threat.y});}
  else if(army.length>=f.ai.armySize&&s.time-rt.aiWave[side]>Math.max(25,65/f.ai.aggression)){
    const target=seen.find(e=>e.kind==='building'&&e.role==='hq')??[...remembered.values()].find(e=>e.role==='hq')??seen[0]??[...remembered.values()][0];
    let destination:Vec=target??s.starts[side===0?1:0];
    if(!target&&rt.enemyStartCleared[side]){
      // Search the fog after clearing the known enemy base. Never inspect hidden HQs.
      const origin=army[0],candidates:Vec[]=[];
      for(let y=4.5;y<s.height-3;y+=6)for(let x=4.5;x<s.width-3;x+=6)if(!isVisible(s,side,x,y)&&!rt.searched[side].has(Math.floor(y)*s.width+Math.floor(x)))candidates.push({x,y});
      if(candidates.length){destination=candidates.sort((a,b)=>distance(origin,a)-distance(origin,b))[0];rt.searched[side].add(Math.floor(destination.y)*s.width+Math.floor(destination.x));}else rt.searched[side].clear();
    }
    issueCommand(s,side,{type:'attackMove',ids:army.filter(e=>e.entrenchedAt===undefined&&e.id!==rt.expansionScout[side]).map(e=>e.id),x:destination.x,y:destination.y});rt.aiWave[side]=s.time;
  }else if(!rt.initialScoutDispatched[side]&&s.time>65&&army.length&&army.every(e=>e.order.type==='idle')){const scout=army[0];if(issueCommand(s,side,{type:'attackMove',ids:[scout.id],x:hq.x+(s.starts[side===0?1:0].x-hq.x)*.7,y:hq.y+(s.starts[side===0?1:0].y-hq.y)*.7}))rt.initialScoutDispatched[side]=true;}
}
