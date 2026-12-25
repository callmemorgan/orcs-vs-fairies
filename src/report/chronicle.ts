import { entityDefinition, factionFor } from '../core/content-registry';
import { subscribeSimulation } from '../core/history-hooks';
import { isGameOver } from '../core/simulation';
import type { Entity, GameEvent, GameState, Side } from '../core/types';

/** One player's strength at one moment. Values are recruitment costs, the three resources added together. */
export interface ChroniclePlayer {
  army: number; armyUnits: number; workers: number; buildings: number; strongholds: number;
  /** Totals since the recording began. */
  gathered: number; lost: number; destroyed: number;
}
export interface ChronicleSample { tick: number; time: number; players: ChroniclePlayer[] }
export type MomentKind = 'firstBlood' | 'townAge' | 'citadelAge' | 'expansion' | 'strongholdLost' | 'eliminated';
/** `side` is the player it happened to; `by` is the other player involved, if known. */
export interface ChronicleMoment { kind: MomentKind; tick: number; time: number; side: Side; by?: Side; subject?: string; x: number; y: number; level: number }
export interface ChronicleBattle {
  start: number; end: number; startTime: number; endTime: number; x: number; y: number; level: number;
  /** For each player: units and buildings lost, and their value. */
  losses: number[]; lostValue: number[];
}
export interface UnitTally { id: string; name: string; kind: Entity['kind']; role: Entity['role']; fielded: number; lost: number; kills: number; killValue: number }
/** What one soldier did. */
export interface UnitRecord { entity: number; side: Side; id: string; name: string; kills: number; buildings: number; killValue: number; damage: number; born: number; died: number | null }
export interface ChroniclePlayerInfo { faction: string; name: string; team: number }
/** Plain data, so it can be copied and handed from a match to its replay. */
export interface ChronicleData {
  players: ChroniclePlayerInfo[];
  /** The players this page has complete figures for. An online client only knows its own side. */
  known: Side[];
  startTick: number; startTime: number; endTick: number; endTime: number;
  winningTeam: number | null; draw: boolean; over: boolean;
  /** Seconds between samples. It doubles whenever there are too many. */
  interval: number;
  samples: ChronicleSample[]; moments: ChronicleMoment[]; battles: ChronicleBattle[];
  tallies: UnitTally[][];
  /** The living soldiers with a record, then the best of the dead. */
  living: UnitRecord[]; fallen: UnitRecord[];
}

const FIRST_INTERVAL = 5, MAX_SAMPLES = 240, MAX_MOMENTS = 120, MAX_BATTLES = 32, FALLEN_PER_SIDE = 6;
/** Deaths this close together, with pauses no longer than this, are one battle. A long siege is told in parts. */
const BATTLE_RADIUS = 13, BATTLE_PAUSE = 12, BATTLE_LENGTH = 90;
/** Skirmishes that cost less than this are not kept. */
const BATTLE_MIN_LOSSES = 3;
/** Remembered identities of units that an online view may stop showing at any time. */
const MAX_REMEMBERED = 4000;
const AGE_MOMENTS = [['town-age', 'townAge'], ['citadel-age', 'citadelAge']] as const;

interface Identity { side: Side; id: string; name: string; kind: Entity['kind']; role: Entity['role']; value: number; decoy: boolean; x: number; y: number; level: number }

const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);
const byRecord = (a: UnitRecord, b: UnitRecord) => b.killValue - a.killValue || b.kills - a.kills || b.damage - a.damage || a.entity - b.entity;

/** An empty record of a match that starts, or is first seen, in this state. */
function emptyData(state: GameState, known: Side[]): ChronicleData {
  const names = state.players.map((_, side) => factionFor(state, side as Side).name);
  return {
    players: state.players.map((player, side) => ({
      faction: player.faction, team: state.teams[side],
      name: names.indexOf(names[side]) === names.lastIndexOf(names[side]) ? names[side] : `${names[side]} ${side + 1}`,
    })),
    known, startTick: state.tick, startTime: state.time, endTick: state.tick, endTime: state.time,
    winningTeam: null, draw: false, over: false, interval: FIRST_INTERVAL,
    samples: [], moments: [], battles: [], tallies: state.players.map(() => []), living: [], fallen: [],
  };
}

/**
 * Writes down what happens in a match for the report that follows it. It only reads the state
 * after each step, so it cannot change the match, and its size does not grow with match length.
 * Nothing here may be shown before the match has ended: it covers every player.
 */
export class Chronicle {
  private readonly data: ChronicleData;
  private readonly records = new Map<number, UnitRecord>();
  private readonly tallies: Map<string, UnitTally>[];
  private readonly upgrades: number[];
  private readonly eliminated: boolean[];
  private readonly totals: { gathered: number; lost: number; destroyed: number }[];
  private readonly strongholds: Set<number>;
  private open: ChronicleBattle[] = [];
  private lastId = 0;
  private byId?: Map<number, Entity>;
  private events?: readonly GameEvent[];
  private eventsRead = 0;
  private bloodDrawn: boolean;
  /** Online views leave out the dead and the attacker of each unit, so both are remembered from earlier frames. */
  private readonly remembered?: Map<number, Identity>;
  private readonly lastHit = new Map<number, number>();
  private unsubscribe?: () => void;

  /**
   * @param previous The record so far, when a saved match continues.
   * @param disclosed Set for an online view: the sides the server shows in full. Call `observe` with each frame.
   */
  constructor(private readonly state: GameState, previous?: ChronicleData, disclosed?: ReadonlySet<Side>) {
    const known = state.players.map((_, side) => side as Side).filter(side => !disclosed || disclosed.has(side));
    const continues = previous && previous.players.length === state.players.length && previous.endTick === state.tick;
    this.data = continues ? structuredClone(previous) : emptyData(state, known);
    for (const record of this.data.living) this.records.set(record.entity, record);
    this.data.living = [];
    this.tallies = this.data.tallies.map(list => new Map(list.map(tally => [tally.id, tally])));
    this.upgrades = state.players.map(player => player.upgrades.length);
    this.eliminated = [...state.eliminated];
    const last = this.data.samples.at(-1);
    this.totals = state.players.map((_, side) => ({ gathered: last?.players[side].gathered ?? 0, lost: last?.players[side].lost ?? 0, destroyed: last?.players[side].destroyed ?? 0 }));
    this.strongholds = new Set(state.entities.filter(entity => entity.role === 'hq' && entity.progress === 1).map(entity => entity.id));
    this.bloodDrawn = this.data.moments.some(moment => moment.kind === 'firstBlood');
    this.events = state.events;
    this.eventsRead = state.events.length;
    if (continues) this.lastId = Math.max(0, ...state.entities.map(entity => entity.id));
    if (disclosed) this.remembered = new Map();
    this.countArrivals();
    if (!this.data.samples.length) this.sample();
    if (!disclosed) this.unsubscribe = subscribeSimulation(state, { command: () => { this.byId = undefined; this.read(); }, step: () => this.observe() });
  }

  dispose() { this.unsubscribe?.(); this.unsubscribe = undefined; }

  /** Takes in the state after a step, or the next frame of an online view. */
  observe(events?: readonly GameEvent[]) {
    const { state, data } = this;
    if (data.over) return;
    this.byId = undefined;
    this.countArrivals();
    if (events) for (const event of events) this.readEvent(event); else this.read();
    this.checkPlayers();
    if (this.open.length) this.closeBattles(state.time);
    const last = data.samples.at(-1), ended = isGameOver(state);
    if (ended || !last || state.time - last.time >= data.interval - 1e-6) this.sample();
    if (!ended) return;
    this.closeBattles(Infinity);
    data.over = true;
    data.draw = state.draw;
    data.winningTeam = state.draw ? null : state.winningTeam;
  }

  /** A copy of everything recorded so far, up to the present moment. */
  export(): ChronicleData {
    const { data, state } = this, copy: ChronicleData = {
      ...data, endTick: state.tick, endTime: state.time, tallies: this.tallies.map(map => [...map.values()]),
      samples: data.samples.at(-1)?.tick === state.tick ? data.samples : [...data.samples, this.measure()],
      battles: [...data.battles, ...this.open.filter(battle => total(battle.losses) >= BATTLE_MIN_LOSSES)],
      living: [...this.records.values()].sort(byRecord),
    };
    return structuredClone(copy);
  }

  private read() {
    const { events } = this.state;
    if (events !== this.events) { this.events = events; this.eventsRead = 0; }
    while (this.eventsRead < events.length) this.readEvent(events[this.eventsRead++]);
  }

  /** New entities are added at the end and their numbers only go up. */
  private countArrivals() {
    const { entities } = this.state, before = this.lastId;
    if (this.remembered) { this.rememberAll(this.remembered); return; }
    for (let index = entities.length - 1; index >= 0 && entities[index].id > before; index--) {
      const entity = entities[index];
      this.lastId = Math.max(this.lastId, entity.id);
      if (entity.kind === 'unit' && !entity.illusion && !entity.raised) this.tally(this.identify(entity)).fielded++;
    }
  }

  private rememberAll(remembered: Map<number, Identity>) {
    for (const entity of this.state.entities) {
      if (entity.hp <= 0) continue;
      const known = remembered.get(entity.id);
      if (known) { known.x = entity.x; known.y = entity.y; known.level = entity.level ?? 0; known.side = entity.side; continue; }
      const identity = this.identify(entity);
      remembered.set(entity.id, identity);
      if (entity.kind === 'unit' && !identity.decoy && this.data.known.includes(entity.side)) this.tally(identity).fielded++;
    }
    if (remembered.size <= MAX_REMEMBERED) return;
    const present = new Set(this.state.entities.map(entity => entity.id));
    for (const id of remembered.keys()) if (!present.has(id)) { remembered.delete(id); this.lastHit.delete(id); }
  }

  private identify(entity: Entity): Identity {
    const { id, name, cost } = entityDefinition(this.state, entity);
    return {
      side: entity.side, id, name, kind: entity.kind, role: entity.role, value: cost.wood + cost.ore + cost.crystal,
      decoy: entity.illusion || !!entity.raised, x: entity.x, y: entity.y, level: entity.level ?? 0,
    };
  }

  /** Built once for each step that needs it. */
  private find(id: number | undefined): Entity | undefined {
    if (id === undefined) return undefined;
    this.byId ??= new Map(this.state.entities.map(entity => [entity.id, entity]));
    return this.byId.get(id);
  }

  private identity(id: number | undefined): Identity | undefined {
    if (id === undefined) return undefined;
    const entity = this.find(id);
    return entity ? this.identify(entity) : this.remembered?.get(id);
  }

  private tally({ side, id, name, kind, role }: Pick<Identity, 'side' | 'id' | 'name' | 'kind' | 'role'>): UnitTally {
    const map = this.tallies[side];
    let entry = map.get(id);
    if (!entry) map.set(id, entry = { id, name, kind, role, fielded: 0, lost: 0, kills: 0, killValue: 0 });
    return entry;
  }

  private record(entity: number, identity: Identity): UnitRecord {
    let record = this.records.get(entity);
    if (!record) this.records.set(entity, record = { entity, side: identity.side, id: identity.id, name: identity.name, kills: 0, buildings: 0, killValue: 0, damage: 0, born: this.state.time, died: null });
    return record;
  }

  private hostile(a: Side, b: Side) { return this.state.teams[a] !== this.state.teams[b]; }

  private readEvent(event: GameEvent) {
    const { side } = event;
    if (!this.totals[side]) return;
    if (event.type === 'gather') this.totals[side].gathered += event.amount ?? 0;
    else if (event.type === 'attack') this.readAttack(event);
    else if (event.type === 'death') this.readDeath(event);
    else if (event.type === 'build') this.checkStrongholds();
  }

  private readAttack(event: GameEvent) {
    if (event.source === undefined || event.target === undefined || !event.amount) return;
    const target = this.find(event.target) ?? this.remembered?.get(event.target);
    if (!target || !this.hostile(event.side, target.side)) return;
    if (this.remembered) this.lastHit.set(event.target, event.source);
    this.battleAt(target.x, target.y, target.level ?? 0);
    let record = this.records.get(event.source);
    if (!record) {
      const source = this.identity(event.source);
      if (!source || source.kind !== 'unit' || source.decoy || source.side !== event.side) return;
      record = this.record(event.source, source);
    }
    record.damage += event.amount;
  }

  private readDeath(event: GameEvent) {
    const { data, state, records } = this, id = event.source, victim = this.identity(id), dead = this.find(id);
    if (id !== undefined) this.remembered?.delete(id);
    if (!victim || victim.decoy) return;
    const { side, value } = victim;
    const tally = this.tally(victim);
    tally.lost++;
    // Troops that changed sides were not recruited here, but this player did field them.
    if (victim.kind === 'unit' && tally.lost > tally.fielded && data.known.includes(side)) tally.fielded = tally.lost;
    this.totals[side].lost += value;
    // A text names another cause, such as drowning. Fire and falling shells still belong to whoever hit last.
    const blamed = event.text === undefined || dead?.lastDamagedAt === state.time;
    const killerId = blamed && id !== undefined ? this.remembered ? this.lastHit.get(id) : dead?.lastAttacker : undefined;
    const known = killerId === undefined ? undefined : records.get(killerId);
    const killer = this.identity(killerId) ?? (known && { side: known.side, id: known.id, name: known.name, kind: 'unit', role: 'melee', value: 0, decoy: false, x: event.x, y: event.y, level: event.level ?? 0 } satisfies Identity);
    const by = killer && this.hostile(killer.side, side) ? killer.side : undefined;
    if (id !== undefined) this.lastHit.delete(id);
    const battle = this.battleAt(event.x, event.y, event.level ?? 0);
    battle.end = state.tick;
    battle.endTime = state.time;
    battle.losses[side]++;
    battle.lostValue[side] += value;
    if (killer && by !== undefined) {
      this.totals[by].destroyed += value;
      if (!killer.decoy) {
        const credit = this.tally(killer);
        credit.kills++;
        credit.killValue += value;
        if (killer.kind === 'unit') {
          const record = this.record(killerId!, killer);
          if (victim.kind === 'unit') record.kills++; else record.buildings++;
          record.killValue += value;
        }
      }
    }
    if (!this.bloodDrawn && by !== undefined && victim.kind === 'unit') {
      this.bloodDrawn = true;
      this.moment('firstBlood', side, event, by, victim.name);
    }
    if (victim.role === 'hq' && (this.strongholds.delete(id!) || this.remembered)) this.moment('strongholdLost', side, event, by, victim.name);
    const record = records.get(id!);
    if (!record) return;
    records.delete(id!);
    record.died = state.time;
    const best = [...data.fallen.filter(other => other.side === record.side), record].sort(byRecord).slice(0, FALLEN_PER_SIDE);
    data.fallen = [...data.fallen.filter(other => other.side !== record.side), ...best];
  }

  private battleAt(x: number, y: number, level: number): ChronicleBattle {
    const { state } = this, near = (battle: ChronicleBattle) => battle.level === level && Math.hypot(battle.x - x, battle.y - y) <= BATTLE_RADIUS;
    let battle = this.open.find(near);
    if (!battle) {
      const none = state.players.map(() => 0);
      this.open.push(battle = { start: state.tick, end: state.tick, startTime: state.time, endTime: state.time, x, y, level, losses: none, lostValue: [...none] });
    }
    // The place follows the fighting slowly, so one long push stays one battle.
    battle.x += (x - battle.x) * .04;
    battle.y += (y - battle.y) * .04;
    return battle;
  }

  private closeBattles(now: number) {
    const { data } = this, over = (battle: ChronicleBattle) => now - battle.endTime > BATTLE_PAUSE || now - battle.startTime > BATTLE_LENGTH;
    const done = this.open.filter(over);
    if (!done.length) return;
    this.open = this.open.filter(battle => !over(battle));
    data.battles.push(...done.filter(battle => total(battle.losses) >= BATTLE_MIN_LOSSES));
    if (data.battles.length <= MAX_BATTLES) return;
    const largest = [...data.battles].sort((a, b) => total(b.lostValue) - total(a.lostValue)).slice(0, MAX_BATTLES);
    data.battles = data.battles.filter(battle => largest.includes(battle));
  }

  /** Strongholds that have just been finished. The one a player starts with is known from the beginning. */
  private checkStrongholds() {
    for (const entity of this.state.entities) {
      if (entity.role !== 'hq' || entity.progress !== 1 || entity.hp <= 0 || this.strongholds.has(entity.id)) continue;
      this.strongholds.add(entity.id);
      if (this.data.known.includes(entity.side)) this.moment('expansion', entity.side, entity, undefined, entityDefinition(this.state, entity).name);
    }
  }

  private checkPlayers() {
    const { state } = this;
    for (let index = 0; index < state.players.length; index++) {
      const side = index as Side, { upgrades } = state.players[side];
      if (upgrades.length !== this.upgrades[side]) {
        const added = upgrades.slice(this.upgrades[side]);
        this.upgrades[side] = upgrades.length;
        for (const [upgrade, kind] of AGE_MOMENTS) {
          if (!added.includes(upgrade)) continue;
          const home = state.entities.find(entity => entity.side === side && entity.role === 'hq' && entity.hp > 0) ?? state.starts[side];
          this.moment(kind, side, home);
        }
      }
      if (state.eliminated[side] && !this.eliminated[side]) {
        const last = this.data.moments.filter(moment => moment.kind === 'strongholdLost' && moment.side === side).at(-1);
        this.moment('eliminated', side, last ?? state.starts[side], last?.by);
      }
      this.eliminated[side] = state.eliminated[side];
    }
  }

  private moment(kind: MomentKind, side: Side, at: { x: number; y: number; level?: number }, by?: Side, subject?: string) {
    if (this.data.moments.length >= MAX_MOMENTS) return;
    this.data.moments.push({ kind, side, tick: this.state.tick, time: this.state.time, x: at.x, y: at.y, level: at.level ?? 0, ...(by === undefined ? {} : { by }), ...(subject === undefined ? {} : { subject }) });
  }

  private measure(): ChronicleSample {
    const { state } = this, players = this.totals.map(({ gathered, lost, destroyed }): ChroniclePlayer => ({ army: 0, armyUnits: 0, workers: 0, buildings: 0, strongholds: 0, gathered, lost, destroyed }));
    for (const entity of state.entities) {
      const player = players[entity.side];
      if (!player || entity.hp <= 0 || entity.illusion || entity.raised) continue;
      if (entity.kind === 'building') {
        if (entity.progress !== 1) continue;
        player.buildings++;
        if (entity.role === 'hq') player.strongholds++;
      } else if (entity.role === 'worker') player.workers++;
      else {
        const { cost } = entityDefinition(state, entity);
        player.army += cost.wood + cost.ore + cost.crystal;
        player.armyUnits++;
      }
    }
    return { tick: state.tick, time: state.time, players };
  }

  private sample() {
    const { data } = this, sample = this.measure();
    if (data.samples.at(-1)?.tick === sample.tick) data.samples.pop();
    data.samples.push(sample);
    if (data.samples.length <= MAX_SAMPLES) return;
    data.samples = data.samples.filter((_, index) => index % 2 === 0);
    data.interval *= 2;
  }
}
