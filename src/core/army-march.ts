import { groupRadius } from './group-slots';
import { length2D } from './geometry';
import { route } from './navigation';
import { sameLevel } from './world-map';
import type { Entity, GameState, Side, Vec } from './types';

/** A marching army looks this far ahead of its main body, and closes up before it goes further. */
const MARCH_LEG=9,MARCH_CREEP=2.5,MARCH_CONTACT=8.5,MARCH_COMMIT=13;
/** Within this distance of the target the legs are short and the ranks close, because defenders can appear at any moment. */
const MARCH_CAREFUL=30,MARCH_SHORT_LEG=4;

export const distance=(a:Vec,b:Vec)=>sameLevel(a,b)?length2D(a.x-b.x,a.y-b.y):Infinity;
export const atLevel=(at:Vec):{level?:number}=>at.level===undefined?{}:{level:at.level};

/** The unit with most of the army around it. */
export function mainBody(units:readonly Entity[],reach:number):Entity {
 let best=units[0],most=-1;
 for(const unit of units){let near=0;for(const other of units)if(distance(unit,other)<=reach)near++;if(near>most){most=near;best=unit;}}
 return best;
}
/** The point this many tiles along a path, or undefined when the path ends sooner. */
export function pointAlong(from:Vec,path:readonly Vec[],length:number):Vec|undefined {
 let at=from;
 for(const next of path){
  const step=distance(at,next);
  if(step>=length){const share=length/step;return {x:at.x+(next.x-at.x)*share,y:at.y+(next.y-at.y)*share,...atLevel(from)};}
  length-=step;at=next;
 }
 return undefined;
}
export function pathLength(from:Vec,path:readonly Vec[]):number {
 let length=0,at=from;for(const next of path){length+=distance(at,next);at=next;}return length;
}
export const inContact=(units:readonly Entity[],seen:readonly Entity[])=>seen.some(e=>units.some(m=>distance(e,m)<MARCH_CONTACT));
/**
 * Units walk at very different speeds, so an army sent straight at a distant base arrives one unit at a time and
 * loses each of them. Advance in short legs measured from the main body instead: fast troops wait at the end of a
 * leg until most of the others have caught up. On contact, or close to the target, everyone attacks at once.
 */
export function nextLeg(s:GameState,side:Side,marchers:readonly Entity[],target:Vec,seen:readonly Entity[]):Vec {
 const spread=groupRadius(marchers.length),body=mainBody(marchers,spread+2);
 if(distance(body,target)<=MARCH_COMMIT||inContact(marchers,seen))return target;
 const careful=distance(body,target)<=MARCH_CAREFUL;
 const close=marchers.filter(m=>distance(m,body)<=spread+(careful?1:2)).length>=marchers.length*(careful?.8:.7);
 return pointAlong(body,route(s,body,target,3,side),!close?MARCH_CREEP:careful?MARCH_SHORT_LEG:MARCH_LEG)??target;
}
/** The marchers that need an order to reach this leg. A whole new leg moves everybody, so the group keeps its shape. */
export function offCourse(marchers:readonly Entity[],to:Vec,armySize:number,last:boolean):Entity[] {
 const spread=groupRadius(armySize);
 const astray=marchers.filter(e=>e.order.type!=='attackMove'&&distance(e,to)>spread||e.order.type==='attackMove'&&distance(e.order,to)>spread+1.5);
 if(last)return astray;
 // An army that has halted within reach of a short leg would otherwise stand there for good.
 return astray.length||marchers.every(e=>e.order.type==='idle')?[...marchers]:[];
}
