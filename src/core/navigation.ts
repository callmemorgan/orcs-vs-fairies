import { buildingFor, factionFor } from './content-registry';
import { DIRECTIONS_32, NEAREST_DIRECTION_INDICES_32, length2D } from './geometry';
import { terrainAt, TERRAIN } from './maps';
import { elevationAt, levelOf, sameLevel } from './world-map';
import type { GameState, Side, Vec } from './types';

const distance=(a:Vec,b:Vec)=>length2D(a.x-b.x,a.y-b.y);
const clamp=(v:number,a:number,b:number)=>Math.max(a,Math.min(b,v));
const buildingRadius=(s:GameState,e:GameState['entities'][number])=>buildingFor(s,e).size/2+.27;

export function walkable(s:GameState,x:number,y:number,level=0):boolean{
 if(!Number.isFinite(x)||!Number.isFinite(y)||x<.35||y<.35||x>s.width-.35||y>s.height-.35)return false;
 for(let ty=Math.floor(y-.27);ty<=Math.floor(y+.27);ty++)for(let tx=Math.floor(x-.27);tx<=Math.floor(x+.27);tx++)if(!TERRAIN[terrainAt(s,tx+.5,ty+.5,level)].walkable)return false;
 for(const b of s.entities)if(b.hp>0&&b.kind==='building'&&!b.gateOpen&&levelOf(b)===level){const r=buildingRadius(s,b);if(Math.abs(b.x-x)<r&&Math.abs(b.y-y)<r)return false;}
 for(const r of s.resources)if(r.amount>0&&levelOf(r)===level&&length2D(r.x-x,r.y-y)<.7)return false;
 return true;
}

export function segmentWalkable(s:GameState,a:Vec,b:Vec):boolean{
 const level=levelOf(a);if(!sameLevel(a,b)||!walkable(s,a.x,a.y,level)||!walkable(s,b.x,b.y,level))return false;
 const steps=Math.max(1,Math.ceil(distance(a,b)*5));let previous=elevationAt(s,a);for(let i=1;i<=steps;i++){const t=i/steps,p={x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,level},height=elevationAt(s,p);if(Math.abs(height-previous)>1)return false;previous=height;}
 const dx=b.x-a.x,dy=b.y-a.y,lengthSquared=dx*dx+dy*dy;
 for(let y=Math.floor(Math.min(a.y,b.y)-.27);y<=Math.floor(Math.max(a.y,b.y)+.27);y++)for(let x=Math.floor(Math.min(a.x,b.x)-.27);x<=Math.floor(Math.max(a.x,b.x)+.27);x++){
  if(TERRAIN[terrainAt(s,x+.5,y+.5,level)].walkable)continue;let enter=0,leave=1;
  for(const [origin,delta,center] of [[a.x,dx,x+.5],[a.y,dy,y+.5]]){if(delta===0){if(Math.abs(origin-center)>=.77){enter=1;leave=0;break;}}else{const t1=(center-.77-origin)/delta,t2=(center+.77-origin)/delta;enter=Math.max(enter,Math.min(t1,t2));leave=Math.min(leave,Math.max(t1,t2));}}
  if(enter<leave)return false;
 }

 for(const r of s.resources){if(r.amount<=0||levelOf(r)!==level)continue;const t=lengthSquared?clamp(((r.x-a.x)*dx+(r.y-a.y)*dy)/lengthSquared,0,1):0;if(length2D(a.x+t*dx-r.x,a.y+t*dy-r.y)<.7)return false;}
 for(const obstacle of s.entities){if(obstacle.hp<=0||obstacle.kind!=='building'||obstacle.gateOpen||levelOf(obstacle)!==level)continue;const r=buildingRadius(s,obstacle);let enter=0,leave=1;
  for(const [origin,delta,center] of [[a.x,dx,obstacle.x],[a.y,dy,obstacle.y]]){if(delta===0){if(Math.abs(origin-center)>=r){enter=1;leave=0;break;}}else{const t1=(center-r-origin)/delta,t2=(center+r-origin)/delta;enter=Math.max(enter,Math.min(t1,t2));leave=Math.min(leave,Math.max(t1,t2));}}
  if(enter<leave)return false;
 }
 return true;
}

export function openDestination(s:GameState,to:Vec,from:Vec):Vec|undefined{
 const level=to.level??levelOf(from);to={...to,...(level?{level}: {})};if(level!==levelOf(from))return undefined;
 if(walkable(s,to.x,to.y,level))return to;
 const dx=from.x-to.x,dy=from.y-to.y,length=length2D(dx,dy),ux=length?dx/length:1,uy=length?dy/length:0;
 // Visit mirror pairs in stable index order instead of sorting rounded near-ties.
 for(let r=.25;r<=6;r+=.25)for(const i of NEAREST_DIRECTION_INDICES_32){const [x,y]=DIRECTIONS_32[i],p={x:to.x+(ux*x-uy*y)*r,y:to.y+(uy*x+ux*y)*r,...(level?{level}: {})};if(walkable(s,p.x,p.y,level))return p;}
 return undefined;
}

interface SearchBuffers {score:Float64Array;parent:Int32Array;closed:Uint8Array}
interface Grid {search?:SearchBuffers;terrain:GameState['terrain'];terrainSignature:string;signature:string;width:number;height:number;blocked:Uint8Array;edges:Map<number,boolean>}
const grids=new WeakMap<GameState,Map<number,Grid>>();
function gridFor(s:GameState,CELL:number,level:number):Grid{
 const terrain=level===0?s.terrain:s.world?.levels[level]?.terrain??[],cacheKey=CELL+level*100;
 const buildings=s.entities.filter(e=>e.hp>0&&e.kind==='building'&&!e.gateOpen&&levelOf(e)===level);
 const resources=s.resources.filter(r=>r.amount>0&&levelOf(r)===level);
 const signature=`${s.width},${s.height};${buildings.map(b=>`${b.id},${b.x},${b.y},${buildingRadius(s,b)}`).join(';')}|${resources.map(r=>`${r.id},${r.x},${r.y}`).join(';')}`;
 // Terrain edits can keep the same array. Compare exact walkability so bridges, floods
 // and editor changes cannot reuse stale blocked cells or cached segment results.
 const terrainSignature=terrain.map(kind=>TERRAIN[kind].walkable?'1':'0').join('')+'|'+(s.world?.levels[level]?.elevation.join(',')??'');
 let caches=grids.get(s);if(!caches){caches=new Map();grids.set(s,caches);}
 const old=caches.get(cacheKey);if(old?.signature===signature&&old.terrain===terrain&&old.terrainSignature===terrainSignature)return old;
 const width=Math.round(s.width/CELL),height=Math.round(s.height/CELL),blocked=new Uint8Array(width*height);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if((x+.5)*CELL<.35||(y+.5)*CELL<.35||(x+.5)*CELL>s.width-.35||(y+.5)*CELL>s.height-.35)blocked[y*width+x]=1;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const px=(x+.5)*CELL,py=(y+.5)*CELL;
  for(let ty=Math.floor(py-.27);ty<=Math.floor(py+.27);ty++)for(let tx=Math.floor(px-.27);tx<=Math.floor(px+.27);tx++)if(!TERRAIN[terrainAt(s,tx+.5,ty+.5,level)].walkable)blocked[y*width+x]=1;
 }
 // Stamp obstacle bounds instead of testing every cell against every obstacle.
 for(const b of [...buildings,...resources]){
  const r='role' in b?buildingRadius(s,b):.7;
  for(let y=Math.max(0,Math.floor((b.y-r)/CELL));y<Math.min(height,Math.ceil((b.y+r)/CELL));y++)for(let x=Math.max(0,Math.floor((b.x-r)/CELL));x<Math.min(width,Math.ceil((b.x+r)/CELL));x++){
   const dx=Math.abs((x+.5)*CELL-b.x),dy=Math.abs((y+.5)*CELL-b.y);
   if('role' in b?dx<r&&dy<r:length2D(dx,dy)<r)blocked[y*width+x]=1;
  }
 }
 const grid={terrain,terrainSignature,signature,width,height,blocked,edges:new Map<number,boolean>()};caches.set(cacheKey,grid);return grid;
}

// Half-tile A* retains passages wide enough for a unit but missed by tile centers.
// Continuous connectors and edges prevent cutting through corners and deposits.
export function route(s:GameState,from:Vec,to:Vec,reach:number,side?:Side):Vec[]{
 if(![from.x,from.y,to.x,to.y,reach].every(Number.isFinite)||!sameLevel(from,to))return [];
 const coarse=routeOnGrid(s,from,to,reach,.5,side);
 return coarse.length?coarse:routeOnGrid(s,from,to,reach,.25,side);
}
// Refine only failed searches: legal one-tile building gaps can fall between coarse centers.
function routeOnGrid(s:GameState,from:Vec,to:Vec,reach:number,CELL:number,side?:Side):Vec[]{
 const level=levelOf(from),grid=gridFor(s,CELL,level),{width,height,blocked}=grid;
 const point=(k:number):Vec=>({x:(k%width+.5)*CELL,y:(Math.floor(k/width)+.5)*CELL,...(level?{level}: {})});
 const sx=Math.floor(from.x/CELL),sy=Math.floor(from.y/CELL),start=sy*width+sx;
 const starts:number[]=[];
 if(!blocked[start]&&segmentWalkable(s,from,point(start)))starts.push(start);
 else for(let ring=1;ring<=4&&!starts.length;ring++)for(let y=Math.max(0,sy-ring);y<=Math.min(height-1,sy+ring);y++)for(let x=Math.max(0,sx-ring);x<=Math.min(width-1,sx+ring);x++){const k=y*width+x;if(!blocked[k]&&segmentWalkable(s,from,point(k)))starts.push(k);}
 if(!starts.length)return [];
 const goals=new Set<number>(),rr=Math.max(reach+.2,.4);
 for(let y=Math.max(0,Math.floor((to.y-rr)/CELL));y<Math.min(height,Math.ceil((to.y+rr)/CELL));y++)for(let x=Math.max(0,Math.floor((to.x-rr)/CELL));x<Math.min(width,Math.ceil((to.x+rr)/CELL));x++){const k=y*width+x;if(!blocked[k]&&distance(point(k),to)<=rr)goals.add(k);}
 if(!goals.size)return [];
 const {score,parent,closed}=grid.search??={score:new Float64Array(width*height),parent:new Int32Array(width*height),closed:new Uint8Array(width*height)};
 score.fill(Infinity);parent.fill(-1);closed.fill(0);
 const open:{key:number;score:number}[]=[];
 const push=(key:number,value:number)=>{let i=open.length;open.push({key,score:value});while(i>0){const p=(i-1)>>1;if(open[p].score<=value)break;open[i]=open[p];i=p;}open[i]={key,score:value};};
 const pop=()=>{const top=open[0].key,last=open.pop()!;if(open.length){let i=0;while(i*2+1<open.length){let child=i*2+1;if(child+1<open.length&&open[child+1].score<open[child].score)child++;if(open[child].score>=last.score)break;open[i]=open[child];i=child;}open[i]=last;}return top;};
 const heuristic=(k:number)=>Math.max(0,distance(point(k),to)-rr)/1.15;
 for(const k of starts){score[k]=distance(from,point(k));push(k,score[k]+heuristic(k));}
 let end=-1;
 while(open.length){const k=pop();if(closed[k])continue;if(goals.has(k)){end=k;break;}closed[k]=1;const x=k%width,y=Math.floor(k/width);
  for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
   const nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=width||ny>=height)continue;const n=ny*width+nx;
   if(blocked[n]||closed[n]||(dx&&dy&&(blocked[y*width+nx]||blocked[ny*width+x])))continue;
   const edge=Math.min(k,n)*width*height+Math.max(k,n);let clear=grid.edges.get(edge);if(clear===undefined){clear=segmentWalkable(s,point(k),point(n));grid.edges.set(edge,clear);}if(!clear)continue;
   const p=point(n),terrain=terrainAt(s,p.x,p.y,level),speed=(side!==undefined?factionFor(s,side).terrainSpeeds?.[terrain]:undefined)??TERRAIN[terrain].speed;const value=score[k]+(dx&&dy?Math.SQRT2:1)*CELL/Math.max(.1,speed);if(value<score[n]){score[n]=value;parent[n]=k;push(n,value+heuristic(n));}
  }
 }
 if(end===-1)return [];
 const result:Vec[]=[];for(let k=end;k!==-1;k=parent[k])if(parent[k]!==-1||distance(from,point(k))>.08)result.push(point(k));
 return result.reverse();
}
