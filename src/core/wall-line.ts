import { factionFor } from './content-registry';
import { levelOf } from './world-map';
import type { Cost, GameState, Side, Vec } from './types';

/** One order raises at most this many segments, so a command stays small. */
export const MAX_WALL_SEGMENTS=24;
export interface WallCell extends Vec {
 /** `built` cells already hold a wall or gate of the same team, so the line simply continues through them. */
 state:'free'|'built'|'blocked';
}
export interface WallPlan {cells:WallCell[];segments:number;blocked:number;cost:Cost;tooLong:boolean}

/** Number of tiles in a line between two points. Every step goes to a tile that shares an edge with the last one. */
export function wallLength(from:Vec,to:Vec):number {return Math.abs(Math.floor(to.x)-Math.floor(from.x))+Math.abs(Math.floor(to.y)-Math.floor(from.y))+1;}

/** Tile centers of a wall from one point to another. Slanted walls climb in steps, so no corner leaves a gap. */
export function wallCells(from:Vec,to:Vec,limit=MAX_WALL_SEGMENTS):Vec[] {
 const x0=Math.floor(from.x),y0=Math.floor(from.y),dx=Math.abs(Math.floor(to.x)-x0),dy=Math.abs(Math.floor(to.y)-y0);
 const sx=to.x<from.x?-1:1,sy=to.y<from.y?-1:1,cells:Vec[]=[];
 for(let ix=0,iy=0;cells.length<limit;){
  cells.push({x:x0+ix*sx+.5,y:y0+iy*sy+.5,...(levelOf(from)?{level:levelOf(from)}:{})});
  if(ix===dx&&iy===dy)break;
  // Compare the middles of the next steps along each axis, in whole numbers.
  if((1+2*ix)*dy<(1+2*iy)*dx||iy===dy)ix++;else iy++;
 }
 return cells;
}

/**
 * What a wall between two points would look like now: the preview and the order use the same answer.
 * `placeable` tells whether one segment may stand on a tile.
 */
export function planWall(s:GameState,side:Side,from:Vec,to:Vec,placeable:(at:Vec)=>boolean):WallPlan {
 const level=levelOf(from),existing=new Set<string>();
 for(const e of s.entities){
  if(e.hp<=0||e.kind!=='building'||levelOf(e)!==level||s.teams[e.side]!==s.teams[side])continue;
  if(e.role==='wall')existing.add(`${Math.floor(e.x)},${Math.floor(e.y)}`);
  else if(e.role==='gate')for(const ox of [-1,0])for(const oy of [-1,0])existing.add(`${Math.round(e.x)+ox},${Math.round(e.y)+oy}`);
 }
 const cells=wallCells(from,to).map((at):WallCell=>({...at,state:existing.has(`${Math.floor(at.x)},${Math.floor(at.y)}`)?'built':placeable(at)?'free':'blocked'}));
 const segments=cells.filter(cell=>cell.state==='free').length,{cost}=factionFor(s,side).buildings.wall;
 return {cells,segments,blocked:cells.filter(cell=>cell.state==='blocked').length,cost:{wood:cost.wood*segments,ore:cost.ore*segments,crystal:cost.crystal*segments},tooLong:wallLength(from,to)>MAX_WALL_SEGMENTS};
}
