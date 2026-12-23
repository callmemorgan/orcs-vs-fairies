import { PlayerView } from '../core/observation';
import { randomUUID } from 'node:crypto';
import { levelOf } from '../core/world-map';
import { isVisible } from '../core/simulation';
import { canObserveTacticalEntity } from '../core/tactics';
import type { GameState, Side, GameEvent } from '../core/types';
import type { PlayerObservation } from '../online/protocol';
import type { ResourceMemory } from './store';

const eventIds=new WeakMap<GameEvent,string>();
function eventIdentity(event:GameEvent){let id=eventIds.get(event);if(!id){id=randomUUID();eventIds.set(event,id);}return id;}

/** Per-seat memory survives socket replacement and server checkpoints. */
export class OnlineView {
  private readonly view:PlayerView;
  private readonly memory=new Map<number,ResourceMemory[number]>();
  constructor(readonly side:Side,restored:ResourceMemory=[]){this.view=new PlayerView(side);for(const node of restored)this.memory.set(node.id,{...node});}
  private remember(state:GameState){
    for(const node of state.resources)if(isVisible(state,this.side,node.x,node.y,levelOf(node)))this.memory.set(node.id,{...node,lastSeen:state.time,visible:true});
  }
  /** Everything a tick without a frame must still record: resources seen briefly, and the tick's own events. */
  track(state:GameState):PlayerObservation['events'] {
    this.remember(state);
    return state.events.length?this.events(state):[];
  }
  /** The complete view, including this tick's events. Costs far more than track. */
  observe(state:GameState):PlayerObservation {
    const observed=this.view.observe(state);
    this.remember(state);
    const resources=[...this.memory.values()].map(node=>({...node,visible:isVisible(state,this.side,node.x,node.y,levelOf(node))}));
    const entityMap=new Map(state.entities.map(entity=>[entity.id,entity]));
    const {seed:_seed,starts,...map}=observed.map;
    return {...observed,map:{...map,starts:starts.map((point,side)=>side===this.side||isVisible(state,this.side,point.x,point.y,levelOf(point))?{...point}:null)},resources,events:this.events(state),
      entities:observed.entities.map(entity=>{const full=entityMap.get(entity.id)!;return {...entity,facing:full.facing,animation:full.animation,animTime:full.animTime,...(entity.side===this.side&&full.lastDamagedAt!==undefined?{lastDamagedAt:full.lastDamagedAt}:{})};})};
  }
  private events(state:GameState):PlayerObservation['events'] {
    const entityMap=new Map(state.entities.map(entity=>[entity.id,entity]));
    const permitted=(id:number)=>{const entity=entityMap.get(id);return !!entity&&entity.hp>0&&canObserveTacticalEntity(state,this.side,entity);};
    const events:PlayerObservation['events']=[];
    for(const event of this.view.events(state,eventIdentity)){
      const target=event.target===undefined?undefined:entityMap.get(event.target);
      const seen=isVisible(state,this.side,event.x,event.y,levelOf(event));
      const ownTarget=target?.side===this.side;
      const safe={...event};
      if(safe.source!==undefined&&!permitted(safe.source))delete safe.source;
      if(safe.target!==undefined&&!permitted(safe.target))delete safe.target;
      if(!seen&&event.side!==this.side){
        if(!ownTarget)continue;
        safe.x=target!.x;safe.y=target!.y;safe.level=target!.level;delete (safe as Partial<typeof safe>).side;delete safe.text;
      }
      if(event.type==='attack'&&event.side!==this.side&&safe.source===undefined)delete (safe as Partial<typeof safe>).side;
      events.push({...safe,tick:state.tick});
    }
    return events;
  }
  snapshot():ResourceMemory{return [...this.memory.values()].map(node=>({...node}));}
}
