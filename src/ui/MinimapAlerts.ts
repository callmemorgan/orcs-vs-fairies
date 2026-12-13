import { fogKey, sameLevel } from '../core/world-map';
import { visibilityRevision } from '../core/step-cache';
import type { Entity, GameState } from '../core/types';
import { ownershipRelation } from '../game/Appearance';

export type MinimapAlertKind = 'raid' | 'expansion' | 'idle';
export interface MinimapAlert { id:string;kind:MinimapAlertKind;x:number;y:number;level?:number;entity:number;label:string;expires:number }
const DAMAGE_SECONDS=8,IDLE_SECONDS=12,THREAT_DISTANCE_SQ=36,EXPANSION_DISTANCE_SQ=100;
const KIND_RANK:Record<MinimapAlertKind,number>={expansion:0,idle:1,raid:2};
type AlertState=GameState&{teams?:readonly number[]};

/** The tracker reads only own information or entities inside the viewer's current vision. */
export class MinimapAlerts {
  private idleSince=new Map<number,number>();
  private attackedAt=new Map<number,number>();
  private lastState:AlertState|null=null;
  private lastTime=-Infinity;
  private lastTick=-Infinity;
  private lastSeed=-1;
  private lastWidth=-1;
  private lastHeight=-1;
  private lastViewer=-1;
  private lastStarts:AlertState['starts']|undefined;
  private lastTeams:AlertState['teams']|undefined;
  private lastVisRev=-1;
  private lastVisSize=-1;
  private entries:MinimapAlert[]=[];
  reset(){
    this.idleSince.clear();this.attackedAt.clear();this.entries=[];
    this.lastState=null;this.lastTime=-Infinity;this.lastTick=-Infinity;
    this.lastSeed=-1;this.lastWidth=-1;this.lastHeight=-1;this.lastViewer=-1;
    this.lastStarts=undefined;this.lastTeams=undefined;this.lastVisRev=-1;this.lastVisSize=-1;
  }
  private sameMatch(state:AlertState,viewer:number):boolean {
    if(state.seed!==this.lastSeed||state.width!==this.lastWidth||state.height!==this.lastHeight||viewer!==this.lastViewer)return false;
    if(state.starts!==this.lastStarts){
      if(!this.lastStarts||state.starts.length!==this.lastStarts.length)return false;
      for(let i=0;i<state.starts.length;i++)if(state.starts[i].x!==this.lastStarts[i].x||state.starts[i].y!==this.lastStarts[i].y||(state.starts[i].level??0)!==(this.lastStarts[i].level??0))return false;
    }
    if(state.teams!==this.lastTeams){
      if(!state.teams||!this.lastTeams||state.teams.length!==this.lastTeams.length)return false;
      for(let i=0;i<state.teams.length;i++)if(state.teams[i]!==this.lastTeams[i])return false;
    }
    return true;
  }
  update(state:AlertState,viewer:number):readonly MinimapAlert[] {
    const visSet=state.visible[viewer];
    const visRev=visibilityRevision(state);
    const visSize=visSet?.size??0;
    if(!this.sameMatch(state,viewer)||state.time<this.lastTime||state.tick<this.lastTick)this.reset();
    const newTick=state.tick!==this.lastTick;
    this.lastState=state;this.lastTime=state.time;this.lastTick=state.tick;
    this.lastSeed=state.seed;this.lastWidth=state.width;this.lastHeight=state.height;this.lastViewer=viewer;
    this.lastStarts=state.starts;this.lastTeams=state.teams;this.lastVisRev=visRev;this.lastVisSize=visSize;
    const friends:Entity[]=[],enemies:Entity[]=[];
    let friendById:Map<number,Entity>|null=null;
    const hasAttackEvents=newTick&&state.events.length>0;
    const entities=state.entities;
    for(let i=0;i<entities.length;i++){
      const e=entities[i];
      if(e.side!==viewer&&!(visSet&&visSet.has(fogKey(state,e))))continue;
      if(ownershipRelation(e.side,viewer,state.teams)!=='enemy'){
        friends.push(e);
        if(hasAttackEvents){if(!friendById)friendById=new Map();friendById.set(e.id,e);}
      }else if(e.hp>0&&e.kind==='unit'&&e.role!=='worker'){
        enemies.push(e);
      }
    }
    if(hasAttackEvents&&friendById){
      const evs=state.events;
      for(let i=0;i<evs.length;i++){
        const event=evs[i];
        if(event.type==='attack'&&event.target!==undefined){
          const target=friendById.get(event.target);
          if(target&&target.side===viewer)this.attackedAt.set(target.id,state.time);
        }
      }
    }
    if(this.attackedAt.size){
      for(const [id,at] of this.attackedAt)if(state.time-at>=DAMAGE_SECONDS)this.attackedAt.delete(id);
    }
    const idle=new Set<number>();
    const alerts:MinimapAlert[]=[];
    const enemyLen=enemies.length,friendLen=friends.length;
    for(let i=0;i<friendLen;i++){
      const target=friends[i];
      const damagedAt=Math.max(target.side===viewer?target.lastDamagedAt??-Infinity:-Infinity,this.attackedAt.get(target.id)??-Infinity);
      const recentDamage=damagedAt<=state.time&&state.time-damagedAt<DAMAGE_SECONDS;
      let threatened=false;
      if(target.hp>0&&target.kind==='building'&&enemyLen>0){
        for(let j=0;j<enemyLen;j++){
          const enemy=enemies[j];
          if(!sameLevel(enemy,target))continue;
          const dx=enemy.x-target.x,dy=enemy.y-target.y;
          if(dx*dx+dy*dy<=THREAT_DISTANCE_SQ){threatened=true;break;}
        }
      }
      if(recentDamage||threatened){
        const start=state.starts[target.side];
        let expansion=false;
        if(target.kind==='building'&&start){
          const dx=target.x-start.x,dy=target.y-start.y;
          expansion=dx*dx+dy*dy>EXPANSION_DISTANCE_SQ;
        }
        alerts.push({id:`${expansion?'expansion':'raid'}:${target.id}`,kind:expansion?'expansion':'raid',x:target.x,y:target.y,...(target.level===undefined?{}:{level:target.level}),entity:target.id,label:expansion?'Expansion threatened':'Under attack',expires:threatened?state.time+DAMAGE_SECONDS:damagedAt+DAMAGE_SECONDS});
      }
      // An idle queue is private. Only the viewer's own recruitment buildings qualify.
      if(target.side===viewer&&target.hp>0&&target.kind==='building'&&target.progress===1&&(target.role==='hq'||target.role==='barracks')&&!target.queue.length&&!target.research){
        idle.add(target.id);
        const since=this.idleSince.get(target.id)??state.time;this.idleSince.set(target.id,since);
        if(state.time-since>=IDLE_SECONDS)alerts.push({id:`idle:${target.id}`,kind:'idle',x:target.x,y:target.y,...(target.level===undefined?{}:{level:target.level}),entity:target.id,label:'Recruitment idle',expires:Infinity});
      }
    }
    // A visible approaching raider may be shown, but its marker disappears on losing vision.
    if(enemyLen>0){
      for(let i=0;i<enemyLen;i++){
        const enemy=enemies[i];
        let near=false;
        for(let j=0;j<friendLen;j++){
          const friend=friends[j];
          if(friend.hp<=0||(friend.kind!=='building'&&friend.role!=='worker')||!sameLevel(friend,enemy))continue;
          const dx=friend.x-enemy.x,dy=friend.y-enemy.y;
          if(dx*dx+dy*dy<=THREAT_DISTANCE_SQ){near=true;break;}
        }
        if(near)alerts.push({id:`raid:${enemy.id}`,kind:'raid',x:enemy.x,y:enemy.y,...(enemy.level===undefined?{}:{level:enemy.level}),entity:enemy.id,label:'Visible raid',expires:state.time+DAMAGE_SECONDS});
      }
    }
    if(this.idleSince.size){
      for(const id of this.idleSince.keys())if(!idle.has(id))this.idleSince.delete(id);
    }
    this.entries=alerts.sort((a,b)=>(KIND_RANK[a.kind]-KIND_RANK[b.kind])||(a.entity-b.entity));
    return this.entries;
  }
  get current():readonly MinimapAlert[]{return this.entries;}
}
