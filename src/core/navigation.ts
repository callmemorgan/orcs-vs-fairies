import { FACTIONS } from './content';
import { TERRAIN } from './maps';
import type { GameState, Side, TerrainKind, Vec } from './types';

const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
const buildingRadius=(s:GameState,e:GameState['entities'][number])=>FACTIONS[s.players[e.side].faction].buildings[e.role as 'hq'].size/2+.27;

interface StepObstacles {
  dirty:boolean;
  buildings:{id:number;x:number;y:number;r:number}[];
  resources:{id:number;x:number;y:number}[];
  active:boolean;
}
const stepObstaclesMap=new WeakMap<GameState,StepObstacles>();

export function beginStepObstacles(s:GameState):void{
  let o=stepObstaclesMap.get(s);
  if(!o){o={dirty:true,buildings:[],resources:[],active:true};stepObstaclesMap.set(s,o);}
  else {o.active=true;o.dirty=true;}
}
export function invalidateStepObstacles(s:GameState):void{
  const o=stepObstaclesMap.get(s);
  if(o)o.dirty=true;
}
export function endStepObstacles(s:GameState):void{
  const o=stepObstaclesMap.get(s);
  if(o)o.active=false;
}
function getStepObstacles(s:GameState):StepObstacles|undefined{
  const o=stepObstaclesMap.get(s);
  if(!o||!o.active)return undefined;
  if(o.dirty){
    o.buildings.length=0;o.resources.length=0;
    const entities=s.entities;
    for(let i=0;i<entities.length;i++){
      const b=entities[i];
      if(b.kind==='building'&&b.hp>0&&!b.gateOpen){
        o.buildings.push({id:b.id,x:b.x,y:b.y,r:buildingRadius(s,b)});
      }
    }
    const resources=s.resources;
    for(let i=0;i<resources.length;i++){
      const r=resources[i];
      if(r.amount>0)o.resources.push({id:r.id,x:r.x,y:r.y});
    }
    o.dirty=false;
  }
  return o;
}

export function walkable(s:GameState,x:number,y:number):boolean{
  const sw=s.width,sh=s.height;
  if(x<.35||y<.35||x>sw-.35||y>sh-.35)return false;
  const terrain=s.terrain;
  const ty0=Math.floor(y-.27),ty1=Math.floor(y+.27),tx0=Math.floor(x-.27),tx1=Math.floor(x+.27);
  for(let ty=ty0;ty<=ty1;ty++){
    if(ty<0||ty>=sh)return false;
    const row=ty*sw;
    for(let tx=tx0;tx<=tx1;tx++){
      if(tx<0||tx>=sw)return false;
      if(!TERRAIN[terrain[row+tx]??'grass'].walkable)return false;
    }
  }
  const obs=getStepObstacles(s);
  if(obs){
    const bs=obs.buildings;
    for(let i=0;i<bs.length;i++){
      const b=bs[i];
      if(Math.abs(b.x-x)<b.r&&Math.abs(b.y-y)<b.r)return false;
    }
    const rs=obs.resources;
    for(let i=0;i<rs.length;i++){
      const r=rs[i],dx=r.x-x;
      if(dx>-.7&&dx<.7){
        const dy=r.y-y;
        if(dy>-.7&&dy<.7&&Math.hypot(dx,dy)<.7)return false;
      }
    }
    return true;
  }
  const entities=s.entities;
  for(let i=0;i<entities.length;i++){
    const b=entities[i];
    if(b.kind!=='building'||b.hp<=0||b.gateOpen)continue;
    const r=buildingRadius(s,b);
    if(Math.abs(b.x-x)<r&&Math.abs(b.y-y)<r)return false;
  }
  const resources=s.resources;
  for(let i=0;i<resources.length;i++){
    const r=resources[i];
    if(r.amount<=0)continue;
    const dx=r.x-x;
    if(dx>-.7&&dx<.7){
      const dy=r.y-y;
      if(dy>-.7&&dy<.7&&Math.hypot(dx,dy)<.7)return false;
    }
  }
  return true;
}

function slabHit(ax:number,ay:number,dx:number,dy:number,cx:number,cy:number,r:number):boolean{
  let enter=0,leave=1;
  if(dx===0){
    if(Math.abs(ax-cx)>=r)return false;
  }else{
    const t1=(cx-r-ax)/dx,t2=(cx+r-ax)/dx;
    if(t1<t2){if(t1>enter)enter=t1;if(t2<leave)leave=t2;}
    else{if(t2>enter)enter=t2;if(t1<leave)leave=t1;}
    if(enter>=leave)return false;
  }
  if(dy===0){
    if(Math.abs(ay-cy)>=r)return false;
  }else{
    const t1=(cy-r-ay)/dy,t2=(cy+r-ay)/dy;
    if(t1<t2){if(t1>enter)enter=t1;if(t2<leave)leave=t2;}
    else{if(t2>enter)enter=t2;if(t1<leave)leave=t1;}
  }
  return enter<leave;
}

export function segmentWalkable(s:GameState,a:Vec,b:Vec):boolean{
  const ax=a.x,ay=a.y,bx=b.x,by=b.y;
  if(!walkable(s,ax,ay)||!walkable(s,bx,by))return false;
  const dx=bx-ax,dy=by-ay,lengthSquared=dx*dx+dy*dy;
  const minX=ax<bx?ax:bx,maxX=ax>bx?ax:bx,minY=ay<by?ay:by,maxY=ay>by?ay:by;
  const sw=s.width,sh=s.height,terrain=s.terrain;
  const y0=Math.floor(minY-.27),y1=Math.floor(maxY+.27),x0=Math.floor(minX-.27),x1=Math.floor(maxX+.27);
  for(let y=y0;y<=y1;y++){
    for(let x=x0;x<=x1;x++){
      const kind=(x<0||y<0||x>=sw||y>=sh)?'rock':(terrain[y*sw+x]??'grass');
      if(TERRAIN[kind].walkable)continue;
      if(slabHit(ax,ay,dx,dy,x+.5,y+.5,.77))return false;
    }
  }
  const rMinX=minX-.7,rMaxX=maxX+.7,rMinY=minY-.7,rMaxY=maxY+.7;
  const obs=getStepObstacles(s);
  if(obs){
    const rs=obs.resources;
    for(let i=0;i<rs.length;i++){
      const r=rs[i];
      if(r.x<rMinX||r.x>rMaxX||r.y<rMinY||r.y>rMaxY)continue;
      const t=lengthSquared?clamp(((r.x-ax)*dx+(r.y-ay)*dy)/lengthSquared,0,1):0;
      if(Math.hypot(ax+t*dx-r.x,ay+t*dy-r.y)<.7)return false;
    }
    const bs=obs.buildings;
    for(let i=0;i<bs.length;i++){
      const o=bs[i],r=o.r;
      if(o.x+r<minX||o.x-r>maxX||o.y+r<minY||o.y-r>maxY)continue;
      if(slabHit(ax,ay,dx,dy,o.x,o.y,r))return false;
    }
    return true;
  }
  const resources=s.resources;
  for(let i=0;i<resources.length;i++){
    const r=resources[i];
    if(r.amount<=0||r.x<rMinX||r.x>rMaxX||r.y<rMinY||r.y>rMaxY)continue;
    const t=lengthSquared?clamp(((r.x-ax)*dx+(r.y-ay)*dy)/lengthSquared,0,1):0;
    if(Math.hypot(ax+t*dx-r.x,ay+t*dy-r.y)<.7)return false;
  }
  const entities=s.entities;
  for(let i=0;i<entities.length;i++){
    const obstacle=entities[i];
    if(obstacle.kind!=='building'||obstacle.hp<=0||obstacle.gateOpen)continue;
    const r=buildingRadius(s,obstacle);
    if(obstacle.x+r<minX||obstacle.x-r>maxX||obstacle.y+r<minY||obstacle.y-r>maxY)continue;
    if(slabHit(ax,ay,dx,dy,obstacle.x,obstacle.y,r))return false;
  }
  return true;
}

export function openDestination(s:GameState,to:Vec,from:Vec):Vec|undefined{
  if(walkable(s,to.x,to.y))return to;
  const angle=Math.atan2(from.y-to.y,from.x-to.x);
  for(let r=.25;r<=6;r+=.25){
    let best:Vec|undefined,bestDist=Infinity;
    for(let i=0;i<32;i++){
      const a=angle+i*Math.PI/16,px=to.x+Math.cos(a)*r,py=to.y+Math.sin(a)*r;
      if(walkable(s,px,py)){
        const d=Math.hypot(from.x-px,from.y-py);
        if(d<bestDist){bestDist=d;best={x:px,y:py};}
      }
    }
    if(best)return best;
  }
  return undefined;
}

interface Grid {
  terrain:GameState['terrain'];
  sWidth:number;
  sHeight:number;
  bSnap:number[];
  rSnap:number[];
  width:number;
  height:number;
  blocked:Uint8Array;
  nearObstacle:Uint8Array;
  edges:Uint8Array;
  comp:Uint32Array;
  nextComp:number;
}
const grids=new WeakMap<GameState,Map<number,Grid>>();

function gridMatches(s:GameState,g:Grid,obs:StepObstacles|undefined):boolean{
  if(g.terrain!==s.terrain||g.sWidth!==s.width||g.sHeight!==s.height)return false;
  const bSnap=g.bSnap,rSnap=g.rSnap;
  let bi=0;
  if(obs){
    const bs=obs.buildings;
    if(bs.length*4!==bSnap.length)return false;
    for(let i=0;i<bs.length;i++){
      const b=bs[i];
      if(bSnap[bi++]!==b.id||bSnap[bi++]!==b.x||bSnap[bi++]!==b.y||bSnap[bi++]!==b.r)return false;
    }
    const rs=obs.resources;
    if(rs.length*3!==rSnap.length)return false;
    let ri=0;
    for(let i=0;i<rs.length;i++){
      const r=rs[i];
      if(rSnap[ri++]!==r.id||rSnap[ri++]!==r.x||rSnap[ri++]!==r.y)return false;
    }
    return true;
  }
  const entities=s.entities;
  for(let i=0;i<entities.length;i++){
    const b=entities[i];
    if(b.kind!=='building'||b.hp<=0||b.gateOpen)continue;
    if(bi+4>bSnap.length)return false;
    if(bSnap[bi++]!==b.id||bSnap[bi++]!==b.x||bSnap[bi++]!==b.y||bSnap[bi++]!==buildingRadius(s,b))return false;
  }
  if(bi!==bSnap.length)return false;
  let ri=0;
  const resources=s.resources;
  for(let i=0;i<resources.length;i++){
    const r=resources[i];
    if(r.amount<=0)continue;
    if(ri+3>rSnap.length)return false;
    if(rSnap[ri++]!==r.id||rSnap[ri++]!==r.x||rSnap[ri++]!==r.y)return false;
  }
  return ri===rSnap.length;
}

function gridFor(s:GameState,CELL:number):Grid{
  const obs=getStepObstacles(s);
  let caches=grids.get(s);if(!caches){caches=new Map();grids.set(s,caches);}
  const old=caches.get(CELL);
  if(old&&gridMatches(s,old,obs))return old;

  const bSnap:number[]=[];
  const rSnap:number[]=[];
  if(obs){
    for(let i=0;i<obs.buildings.length;i++){const b=obs.buildings[i];bSnap.push(b.id,b.x,b.y,b.r);}
    for(let i=0;i<obs.resources.length;i++){const r=obs.resources[i];rSnap.push(r.id,r.x,r.y);}
  }else{
    for(let i=0;i<s.entities.length;i++){
      const b=s.entities[i];
      if(b.kind==='building'&&b.hp>0&&!b.gateOpen)bSnap.push(b.id,b.x,b.y,buildingRadius(s,b));
    }
    for(let i=0;i<s.resources.length;i++){
      const r=s.resources[i];
      if(r.amount>0)rSnap.push(r.id,r.x,r.y);
    }
  }

  const sw=s.width,sh=s.height,terrain=s.terrain;
  const width=Math.round(sw/CELL),height=Math.round(sh/CELL),size=width*height;
  const blocked=new Uint8Array(size);
  const nearObstacle=new Uint8Array(size);
  const pad=CELL*1.5;

  // Border bounds & terrain walkability
  for(let y=0;y<height;y++){
    const py=(y+.5)*CELL;
    const row=y*width;
    const yBorder=py<.35||py>sh-.35;
    const yNear=py<.35+pad||py>sh-.35-pad;
    for(let x=0;x<width;x++){
      const px=(x+.5)*CELL;
      if(yBorder||px<.35||px>sw-.35)blocked[row+x]=1;
      if(yNear||px<.35+pad||px>sw-.35-pad)nearObstacle[row+x]=1;
    }
  }

  // Stamp unwalkable terrain tiles into blocked and nearObstacle
  const tNear=.77+pad;
  for(let ty=0;ty<sh;ty++){
    const tRow=ty*sw;
    for(let tx=0;tx<sw;tx++){
      if(TERRAIN[terrain[tRow+tx]??'grass'].walkable)continue;
      const cx=tx+.5,cy=ty+.5;
      // Cells whose [px-.27, px+.27] overlaps tile [tx, tx+1]
      const bx0=Math.max(0,Math.floor((tx-.27)/CELL)),bx1=Math.min(width-1,Math.floor((tx+1.27)/CELL));
      const by0=Math.max(0,Math.floor((ty-.27)/CELL)),by1=Math.min(height-1,Math.floor((ty+1.27)/CELL));
      for(let y=by0;y<=by1;y++){
        const py=(y+.5)*CELL;
        if(Math.floor(py-.27)>ty||Math.floor(py+.27)<ty)continue;
        const row=y*width;
        for(let x=bx0;x<=bx1;x++){
          const px=(x+.5)*CELL;
          if(Math.floor(px-.27)<=tx&&Math.floor(px+.27)>=tx)blocked[row+x]=1;
        }
      }
      const nx0=Math.max(0,Math.floor((cx-tNear)/CELL)),nx1=Math.min(width,Math.ceil((cx+tNear)/CELL));
      const ny0=Math.max(0,Math.floor((cy-tNear)/CELL)),ny1=Math.min(height,Math.ceil((cy+tNear)/CELL));
      for(let y=ny0;y<ny1;y++){
        const row=y*width;
        for(let x=nx0;x<nx1;x++)nearObstacle[row+x]=1;
      }
    }
  }

  // Stamp buildings into blocked and nearObstacle
  for(let i=0;i<bSnap.length;i+=4){
    const bx=bSnap[i+1],by=bSnap[i+2],r=bSnap[i+3];
    const y0=Math.max(0,Math.floor((by-r)/CELL)),y1=Math.min(height,Math.ceil((by+r)/CELL));
    const x0=Math.max(0,Math.floor((bx-r)/CELL)),x1=Math.min(width,Math.ceil((bx+r)/CELL));
    for(let y=y0;y<y1;y++){
      const dy=Math.abs((y+.5)*CELL-by);
      if(dy>=r)continue;
      const row=y*width;
      for(let x=x0;x<x1;x++)if(Math.abs((x+.5)*CELL-bx)<r)blocked[row+x]=1;
    }
    const nr=r+pad;
    const ny0=Math.max(0,Math.floor((by-nr)/CELL)),ny1=Math.min(height,Math.ceil((by+nr)/CELL));
    const nx0=Math.max(0,Math.floor((bx-nr)/CELL)),nx1=Math.min(width,Math.ceil((bx+nr)/CELL));
    for(let y=ny0;y<ny1;y++){
      const row=y*width;
      for(let x=nx0;x<nx1;x++)nearObstacle[row+x]=1;
    }
  }

  // Stamp resources into blocked and nearObstacle
  const rNear=.7+pad;
  for(let i=0;i<rSnap.length;i+=3){
    const rx=rSnap[i+1],ry=rSnap[i+2];
    const y0=Math.max(0,Math.floor((ry-.7)/CELL)),y1=Math.min(height,Math.ceil((ry+.7)/CELL));
    const x0=Math.max(0,Math.floor((rx-.7)/CELL)),x1=Math.min(width,Math.ceil((rx+.7)/CELL));
    for(let y=y0;y<y1;y++){
      const dy=Math.abs((y+.5)*CELL-ry);
      const row=y*width;
      for(let x=x0;x<x1;x++)if(Math.hypot(Math.abs((x+.5)*CELL-rx),dy)<.7)blocked[row+x]=1;
    }
    const ny0=Math.max(0,Math.floor((ry-rNear)/CELL)),ny1=Math.min(height,Math.ceil((ry+rNear)/CELL));
    const nx0=Math.max(0,Math.floor((rx-rNear)/CELL)),nx1=Math.min(width,Math.ceil((rx+rNear)/CELL));
    for(let y=ny0;y<ny1;y++){
      const row=y*width;
      for(let x=nx0;x<nx1;x++)nearObstacle[row+x]=1;
    }
  }

  const grid:Grid={terrain,sWidth:sw,sHeight:sh,bSnap,rSnap,width,height,blocked,nearObstacle,edges:new Uint8Array(size*4),comp:new Uint32Array(size),nextComp:1};
  caches.set(CELL,grid);
  return grid;
}

// Reusable zero-allocation A* scratch buffers.
let bufCap=0;
let scoreBuf=new Float64Array(0);
let parentBuf=new Int32Array(0);
let seenGen=new Uint32Array(0);
let closedGen=new Uint32Array(0);
let goalGen=new Uint32Array(0);
let closedList=new Int32Array(0);
let curGen=0;
let curGoalGen=0;
let heapCap=1024;
let heapKey=new Int32Array(heapCap);
let heapScore=new Float64Array(heapCap);

function ensureScratch(size:number){
  if(size>bufCap){
    bufCap=size;
    scoreBuf=new Float64Array(size);
    parentBuf=new Int32Array(size);
    seenGen=new Uint32Array(size);
    closedGen=new Uint32Array(size);
    goalGen=new Uint32Array(size);
    closedList=new Int32Array(size);
    curGen=0;curGoalGen=0;
  }
  curGen++;
  if(curGen===0xffffffff){seenGen.fill(0);closedGen.fill(0);curGen=1;}
  curGoalGen++;
  if(curGoalGen===0xffffffff){goalGen.fill(0);curGoalGen=1;}
}

const DIRS_DX=[1,-1,0,0,1,1,-1,-1] as const;
const DIRS_DY=[0,0,1,-1,1,-1,1,-1] as const;
const DIRS_STEP=[1,1,1,1,Math.SQRT2,Math.SQRT2,Math.SQRT2,Math.SQRT2] as const;
// Undirected edge slot in [0..3] relative to min(k, n):
// (1,0)/(-1,0)->0, (0,1)/(0,-1)->1, (1,1)/(-1,-1)->2, (-1,1)/(1,-1)->3
const DIRS_EDGE=[0,0,1,1,2,3,3,2] as const;
const ptA:Vec={x:0,y:0};
const ptB:Vec={x:0,y:0};

// Half-tile A* retains passages wide enough for a unit but missed by tile centers.
// Continuous connectors and edges prevent cutting through corners and deposits.
export function route(s:GameState,from:Vec,to:Vec,reach:number,side?:Side):Vec[]{
  const coarse=routeOnGrid(s,from,to,reach,.5,side);
  return coarse.length?coarse:routeOnGrid(s,from,to,reach,.25,side);
}
// Refine only failed searches: legal one-tile building gaps can fall between coarse centers.
function routeOnGrid(s:GameState,from:Vec,to:Vec,reach:number,CELL:number,side?:Side):Vec[]{
  const grid=gridFor(s,CELL),{width,height,blocked,nearObstacle,edges,comp}=grid;
  const size=width*height;
  const sx=Math.floor(from.x/CELL),sy=Math.floor(from.y/CELL),start=sy*width+sx;
  const starts:number[]=[];
  if(sx>=0&&sy>=0&&sx<width&&sy<height&&!blocked[start]){
    ptB.x=(sx+.5)*CELL;ptB.y=(sy+.5)*CELL;
    if(segmentWalkable(s,from,ptB))starts.push(start);
  }
  if(!starts.length){
    for(let ring=1;ring<=4&&!starts.length;ring++){
      const y0=Math.max(0,sy-ring),y1=Math.min(height-1,sy+ring),x0=Math.max(0,sx-ring),x1=Math.min(width-1,sx+ring);
      for(let y=y0;y<=y1;y++){
        const py=(y+.5)*CELL,row=y*width;
        for(let x=x0;x<=x1;x++){
          const k=row+x;
          if(blocked[k])continue;
          ptB.x=(x+.5)*CELL;ptB.y=py;
          if(segmentWalkable(s,from,ptB))starts.push(k);
        }
      }
    }
  }
  if(!starts.length)return [];

  ensureScratch(size);
  const gGen=curGoalGen,gen=curGen;
  const rr=Math.max(reach+.2,.4);
  let goalCount=0;
  let firstGoalComp=-1;
  const toX=to.x,toY=to.y;
  const gy0=Math.max(0,Math.floor((toY-rr)/CELL)),gy1=Math.min(height,Math.ceil((toY+rr)/CELL));
  const gx0=Math.max(0,Math.floor((toX-rr)/CELL)),gx1=Math.min(width,Math.ceil((toX+rr)/CELL));
  const startComp=comp[starts[0]];
  let allStartsSameComp=startComp!==0;
  if(allStartsSameComp){
    for(let i=1;i<starts.length;i++)if(comp[starts[i]]!==startComp){allStartsSameComp=false;break;}
  }
  let goalInStartComp=false;
  for(let y=gy0;y<gy1;y++){
    const py=(y+.5)*CELL,row=y*width;
    for(let x=gx0;x<gx1;x++){
      const k=row+x;
      if(blocked[k])continue;
      if(Math.hypot((x+.5)*CELL-toX,py-toY)<=rr){
        goalGen[k]=gGen;goalCount++;
        if(allStartsSameComp&&comp[k]===startComp)goalInStartComp=true;
        if(firstGoalComp===-1)firstGoalComp=comp[k];
      }
    }
  }
  if(!goalCount)return [];
  // If every start belongs to a previously exhausted closed component and no goal is in it, unreachable!
  if(allStartsSameComp&&!goalInStartComp)return [];

  const factionSpeeds=side!==undefined?FACTIONS[s.players[side].faction].terrainSpeeds:undefined;
  const speedFor:Record<TerrainKind,number>={
    grass:Math.max(.1,factionSpeeds?.grass??TERRAIN.grass.speed),
    road:Math.max(.1,factionSpeeds?.road??TERRAIN.road.speed),
    mud:Math.max(.1,factionSpeeds?.mud??TERRAIN.mud.speed),
    shallows:Math.max(.1,factionSpeeds?.shallows??TERRAIN.shallows.speed),
    water:Math.max(.1,factionSpeeds?.water??TERRAIN.water.speed),
    rock:Math.max(.1,factionSpeeds?.rock??TERRAIN.rock.speed),
    bridge:Math.max(.1,factionSpeeds?.bridge??TERRAIN.bridge.speed),
  };

  let heapLen=0;
  const push=(key:number,val:number)=>{
    if(heapLen>=heapCap){
      heapCap*=2;
      const nk=new Int32Array(heapCap),ns=new Float64Array(heapCap);
      nk.set(heapKey);ns.set(heapScore);heapKey=nk;heapScore=ns;
    }
    let i=heapLen++;
    while(i>0){
      const p=(i-1)>>1;
      if(heapScore[p]<=val)break;
      heapKey[i]=heapKey[p];heapScore[i]=heapScore[p];i=p;
    }
    heapKey[i]=key;heapScore[i]=val;
  };
  const pop=():number=>{
    const top=heapKey[0];
    heapLen--;
    if(heapLen>0){
      const lk=heapKey[heapLen],ls=heapScore[heapLen];
      let i=0;
      while(i*2+1<heapLen){
        let child=i*2+1;
        if(child+1<heapLen&&heapScore[child+1]<heapScore[child])child++;
        if(heapScore[child]>=ls)break;
        heapKey[i]=heapKey[child];heapScore[i]=heapScore[child];i=child;
      }
      heapKey[i]=lk;heapScore[i]=ls;
    }
    return top;
  };

  for(let i=0;i<starts.length;i++){
    const k=starts[i],px=(k%width+.5)*CELL,py=(Math.floor(k/width)+.5)*CELL;
    const sc=Math.hypot(from.x-px,from.y-py);
    seenGen[k]=gen;scoreBuf[k]=sc;parentBuf[k]=-1;
    const h=Math.max(0,Math.hypot(px-toX,py-toY)-rr)/1.15;
    push(k,sc+h);
  }

  let end=-1,closedCount=0;
  const sw=s.width,sh=s.height,terrain=s.terrain;
  while(heapLen>0){
    const k=pop();
    if(closedGen[k]===gen)continue;
    if(goalGen[k]===gGen){end=k;break;}
    closedGen[k]=gen;
    closedList[closedCount++]=k;
    const x=k%width,y=(k-x)/width;
    const kNear=nearObstacle[k];
    const kx=(x+.5)*CELL,ky=(y+.5)*CELL;
    const baseScore=scoreBuf[k];
    for(let d=0;d<8;d++){
      const dx=DIRS_DX[d],dy=DIRS_DY[d];
      const nx=x+dx,ny=y+dy;
      if(nx<0||ny<0||nx>=width||ny>=height)continue;
      const n=ny*width+nx;
      if(blocked[n]||closedGen[n]===gen||(dx&&dy&&(blocked[y*width+nx]||blocked[ny*width+x])))continue;
      if(kNear){
        const edgeIdx=(k<n?k:n)*4+DIRS_EDGE[d];
        let clear=edges[edgeIdx];
        if(clear===0){
          ptA.x=kx;ptA.y=ky;ptB.x=(nx+.5)*CELL;ptB.y=(ny+.5)*CELL;
          clear=segmentWalkable(s,ptA,ptB)?2:1;
          edges[edgeIdx]=clear;
        }
        if(clear===1)continue;
      }
      const npx=(nx+.5)*CELL,npy=(ny+.5)*CELL;
      const tKind=(npx<0||npy<0||npx>=sw||npy>=sh)?'rock':(terrain[Math.floor(npy)*sw+Math.floor(npx)]??'grass');
      const value=baseScore+DIRS_STEP[d]*CELL/speedFor[tKind];
      if(seenGen[n]!==gen||value<scoreBuf[n]){
        seenGen[n]=gen;scoreBuf[n]=value;parentBuf[n]=k;
        const h=Math.max(0,Math.hypot(npx-toX,npy-toY)-rr)/1.15;
        push(n,value+h);
      }
    }
  }

  if(end===-1){
    // Label the completely explored closed component so future unreachable queries exit in O(1).
    const cid=grid.nextComp++;
    for(let i=0;i<closedCount;i++)comp[closedList[i]]=cid;
    return [];
  }
  const result:Vec[]=[];
  for(let k=end;k!==-1;k=parentBuf[k]){
    const px=(k%width+.5)*CELL,py=(Math.floor(k/width)+.5)*CELL;
    if(parentBuf[k]!==-1||Math.hypot(from.x-px,from.y-py)>.08)result.push({x:px,y:py});
  }
  return result.reverse();
}
