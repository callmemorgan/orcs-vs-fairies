import { length2D } from './geometry';
import type { Entity, Vec } from './types';

/**
 * Places for a group that receives one move order.
 *
 * The camera looks along the map diagonal, and a tile is twice as wide on screen as it is tall. Rows therefore run
 * straight across the screen, and every second row is shifted so that each unit shows between the two in front.
 */

/** Half the room a standing unit wants, in tiles. Unlisted roles are infantry. */
const PERSONAL_SPACE:Readonly<Record<string,number>> = {siege:.9,cavalry:.72,special:.62,worker:.5};
const INFANTRY_SPACE=.55;
export function personalSpace(e:Pick<Entity,'role'>):number{return PERSONAL_SPACE[e.role]??INFANTRY_SPACE;}

/** Rows need slightly more room than neighbours, because sprites stand taller than the ground between rows. */
const ROW_FACTOR=1.1;
/** Fighters who meet the enemy first stand at the front of the march. */
const MARCH_RANK:Readonly<Record<string,number>> = {melee:0,spear:0,cavalry:0,special:1,ranged:2,worker:2,siege:3};
const rank=(e:SlotUnit)=>MARCH_RANK[e.role]??0;
/** A move shorter than this share of the group's radius keeps everyone's place in the group. */
const SHORT_MOVE=.5;
const HALF_SQRT=.7071067811865476;

export type SlotUnit=Pick<Entity,'id'|'role'|'x'|'y'>;

/**
 * Returns one offset from the ordered point for each unit, in the order given.
 * After a short move the units keep their present arrangement, so correcting a position does not shuffle the army.
 * `mirror` is 1 or -1. Opposite starting corners pass opposite values and get mirrored layouts, so neither side gains.
 */
export function groupOffsets(units:readonly SlotUnit[],destination:Vec,mirror:1|-1):Vec[] {
 const count=units.length;
 if(count<2)return units.map(()=>({x:0,y:0}));
 // `across` runs along a screen row and `deep` points at the viewer (away from the viewer when mirrored).
 const placed=units.map((unit,index)=>{const dx=(unit.x-destination.x)*mirror,dy=(unit.y-destination.y)*mirror;return {unit,index,across:(dx-dy)*HALF_SQRT,deep:(dx+dy)*HALF_SQRT};});
 let across=0,deep=0;for(const p of placed){across-=p.across;deep-=p.deep;}
 const columns=count<=3?count:Math.ceil(Math.sqrt(count*1.5)),rowCount=Math.ceil(count/columns);
 const rows:(typeof placed)[]=Array.from({length:rowCount},()=>[]);
 const byRank=[...placed].sort((a,b)=>rank(a.unit)-rank(b.unit)||a.unit.id-b.unit.id);
 if(length2D(across,deep)/count<groupRadius(count)*SHORT_MOVE){
  // Sorting by depth and then by column rebuilds the rows the group already stands in.
  [...placed].sort((a,b)=>a.deep-b.deep||a.unit.id-b.unit.id).forEach((p,i)=>rows[Math.floor(i*rowCount/count)].push(p));
  for(const row of rows)row.sort((a,b)=>a.across-b.across||a.unit.id-b.unit.id);
 }else if(Math.abs(deep)>=Math.abs(across)){
  // Marching up or down the screen: whole rows of front fighters lead.
  byRank.forEach((p,i)=>rows[Math.floor(i*rowCount/count)].push(p));
  if(deep>0)rows.reverse();
  for(const row of rows)row.sort((a,b)=>a.across-b.across||a.unit.id-b.unit.id);
 }else{
  // Marching across the screen: front fighters take the leading end of every row.
  byRank.forEach((p,i)=>rows[i%rowCount].push(p));
  if(across>0)for(const row of rows)row.reverse();
 }
 const offsets:Vec[]=new Array(count);
 const depth=rows.map(row=>Math.max(...row.map(p=>personalSpace(p.unit)))*ROW_FACTOR);
 let line=-depth.reduce((sum,d)=>sum+d,0);
 rows.forEach((row,r)=>{
  line+=depth[r];
  const stagger=rowCount>1?(r%2?.25:-.25)*2*INFANTRY_SPACE:0;
  let column=stagger-row.reduce((sum,p)=>sum+personalSpace(p.unit),0);
  for(const p of row){
   const space=personalSpace(p.unit);column+=space;
   offsets[p.index]={x:(column+line)*HALF_SQRT*mirror,y:(line-column)*HALF_SQRT*mirror};
   column+=space;
  }
  line+=depth[r];
 });
 return offsets;
}

/** Moves the whole layout inward at the edge of the map, where separate clamping would stack several units on one spot. */
export function fitOffsets(offsets:readonly Vec[],point:Vec,width:number,height:number,margin:number):Vec[] {
 const shift=(at:number,values:number[],size:number)=>Math.max(0,margin-at-Math.min(...values))-Math.max(0,at+Math.max(...values)-size+margin);
 const dx=shift(point.x,offsets.map(o=>o.x),width),dy=shift(point.y,offsets.map(o=>o.y),height);
 return offsets.map(o=>({x:o.x+dx,y:o.y+dy}));
}

/** Distance from the ordered point within which a whole group of this size stands. */
export function groupRadius(count:number):number{return Math.max(1.5,1.3*Math.sqrt(count));}
