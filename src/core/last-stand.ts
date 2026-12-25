import { availableUnits, buildingFor, entityDefinition, factionFor, upgradesFor } from './content-registry';
import { SPECIALIST_TECH } from './content';
import { length2D } from './geometry';
import { BATTLEFIELDS, BATTLEFIELD_IDS, standFronts, type BattlefieldId } from './last-stand-map';
import { seededRandom } from './maps';
import { walkable } from './navigation';
import { isCrewless } from './tactics';
import { levelOf, sameLevel } from './world-map';
import type { Command, Cost, Entity, GameState, Side, UnitDef, UnitRole, UpgradeId, Vec } from './types';

/**
 * Last Stand: one stronghold against waves without an end. It is a survival match with `rules.stand` set, and
 * everything here runs only then. The waves follow from the seed and the wave number alone, so the interface can
 * announce the next one and nothing about it has to be saved.
 */
export interface StandRules { battlefield: BattlefieldId; /** The day whose battle this is, as YYYY-MM-DD. */ daily?: string }
export interface StandState {
  /** Waves that have arrived, and waves beaten. */
  wave: number; held: number;
  phase: 'prepare' | 'fight' | 'fallen';
  /** When the next wave arrives. During a fight it comes even if the last one still stands. */
  nextTick: number;
  /** The building that must not fall. Another headquarters does not replace it. */
  stronghold: number;
  /** The leader of the latest warlord wave. */
  leader: number | null;
  boons: BoonId[];
  /** Three boons to choose from, or none. */
  offer: BoonId[];
  slain: number;
}
export type WaveKind = 'scouts' | 'assault' | 'riders' | 'volley' | 'siege' | 'horde' | 'pincer' | 'warlord';
export interface StandWave {
  number: number; kind: WaveKind;
  /** Indexes of `standFrontsOf`. */
  fronts: number[];
  units: { role: UnitRole; count: number }[];
  total: number;
  /** Health of the raiders, compared with ordinary troops. */
  vigor: number;
}
export type StandCommand = { type: 'standBoon'; boon: string } | { type: 'standCall' };
export const isStandCommand = (command: { type: string }): command is StandCommand => command.type === 'standBoon' || command.type === 'standCall';

export const WAVES: Readonly<Record<WaveKind, { name: string; text: string }>> = {
  scouts: { name: 'Scouts', text: 'A few soldiers test your guard.' },
  assault: { name: 'Assault', text: 'A mixed force marches on the stronghold.' },
  riders: { name: 'Riders', text: 'Cavalry hunts your workers. Pikes stop it.' },
  volley: { name: 'Archers', text: 'Ranged troops behind a thin line. Cavalry or walls get you close.' },
  siege: { name: 'Siege train', text: 'Engines break walls and towers from afar. Go out and meet them.' },
  horde: { name: 'Horde', text: 'A mass of infantry. Hold it at a narrow place.' },
  pincer: { name: 'Pincer', text: 'Several forces strike at once from different sides.' },
  warlord: { name: 'Warlord', text: 'A famous leader makes everyone nearby stronger. Bring the leader down first.' },
};

const SECOND = 20;
export const STAND_TIMING = {
  /** Before the first wave, between waves, extra time for a choice, and how long a wave has before the next one comes anyway. */
  first: 80 * SECOND, breather: 38 * SECOND, choice: 10 * SECOND, patience: 100 * SECOND, patienceEach: 4 * SECOND, longNight: 18 * SECOND, call: 3 * SECOND,
} as const;
/** Every fifth wave has a leader. A choice comes after the second wave and after every third one from there. */
const WARLORD_EVERY = 5, BOON_EVERY = 3, FIRST_BOON = 2;
const COST: Readonly<Record<Exclude<UnitRole, 'worker'>, number>> = { spear: .9, melee: 1, ranged: 1.1, cavalry: 1.5, special: 1.8, siege: 2.4 };
/** More raiders than this would only slow the game down. A larger wave gets stronger raiders instead. */
const MOST_RAIDERS = 46;
/** Troops of two settlements need more to do. */
const SHARED_BUDGET = 1.7;
export const waveBudget = (wave: number, defenders: number) => (3 + 2 * (wave - 1) + .2 * (wave - 1) ** 2) * (defenders > 1 ? SHARED_BUDGET : 1);

type Mix = Partial<Record<Exclude<UnitRole, 'worker'>, number>>;
const MIXES: Readonly<Record<WaveKind, Mix>> = {
  scouts: { melee: 2, ranged: 1 },
  assault: { melee: 4, ranged: 3, spear: 2, special: 1 },
  riders: { cavalry: 4, spear: 1 },
  volley: { ranged: 5, melee: 2, special: 1 },
  siege: { siege: 2, melee: 3, spear: 2 },
  horde: { melee: 4, spear: 5 },
  pincer: { melee: 3, ranged: 2, cavalry: 2, spear: 1 },
  warlord: { melee: 4, ranged: 3, special: 1, cavalry: 1 },
};
/** The opening waves teach one thing each. Later ones are drawn from what has been seen, siege included. */
const OPENING: readonly WaveKind[] = ['scouts', 'assault', 'riders', 'volley'];

export const standFrontsOf = (s: Pick<GameState, 'rules' | 'seed'>) => s.rules.stand ? standFronts(s.rules.stand.battlefield, s.seed) : [];
const kindOf = (seed: number, wave: number): WaveKind => {
  if (wave <= OPENING.length) return OPENING[wave - 1];
  if (wave % WARLORD_EVERY === 0) return 'warlord';
  const pool: WaveKind[] = ['assault', 'riders', 'volley', 'horde', 'pincer', 'siege', 'siege'];
  // Four waves between two leaders, each of another kind.
  const block = Math.floor(wave / WARLORD_EVERY), random = seededRandom((seed ^ Math.imul(block + 1, 0x9e3779b1)) >>> 0);
  const order: WaveKind[] = [];
  while (order.length < WARLORD_EVERY - 1) { const next = pool[Math.floor(random() * pool.length)]; if (!order.includes(next)) order.push(next); }
  return order[wave % WARLORD_EVERY - 1];
};

/** What comes with one wave, from where. The same seed always gives the same answer. */
export function standWave(s: Pick<GameState, 'rules' | 'seed' | 'teams'>, wave: number): StandWave {
  const kind = kindOf(s.seed, wave), roads = standFrontsOf(s).length, random = seededRandom((s.seed ^ Math.imul(wave, 0x85ebca6b)) >>> 0);
  const defenders = s.teams.filter(team => team === s.rules.survival.defenderTeam).length;
  const order = Array.from({ length: roads }, (_, index) => index);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const count = kind === 'pincer' ? wave >= 11 ? 3 : 2 : wave >= 12 && kind !== 'riders' ? 2 : wave >= 8 && kind === 'horde' ? 2 : 1;
  const budget = waveBudget(wave, defenders) * (kind === 'riders' ? .9 : 1), mix = MIXES[kind];
  const roles = (Object.keys(mix) as (keyof typeof COST)[]).filter(role => role !== 'special' || wave >= 5);
  const shares = roles.reduce((sum, role) => sum + mix[role]!, 0), price = roles.reduce((sum, role) => sum + mix[role]! * COST[role], 0) / shares;
  const wanted = Math.max(3, budget / price), total = Math.min(MOST_RAIDERS, Math.round(wanted));
  const units = roles.map(role => ({ role: role as UnitRole, count: Math.floor(total * mix[role]! / shares) }));
  for (let left = total - units.reduce((sum, unit) => sum + unit.count, 0), i = 0; left > 0; left--, i++) units[i % units.length].count++;
  return { number: wave, kind, fronts: order.slice(0, Math.min(count, roads)).sort((a, b) => a - b), units: units.filter(unit => unit.count > 0), total, vigor: (1 + .025 * (wave - 1)) * Math.max(1, wanted / total) };
}
/** Raiders hit harder from the ninth wave on. */
const might = (wave: number) => 1 + .04 * Math.max(0, wave - 8);

export type BoonId = 'supplies' | 'guard' | 'masons' | 'crews' | 'medics' | 'bulwark' | 'tithe' | 'levy' | 'smiths' | 'armorers' | 'harvest' | 'longNight' | 'oil';
interface Boon { name: string; text: string; /** Can be offered again. */ repeats?: boolean; technologies?: readonly UpgradeId[] }
export const BOONS: Readonly<Record<BoonId, Boon>> = {
  supplies: { name: 'Supply wagons', text: '500 wood, 350 ore and 60 crystal, at once.', repeats: true },
  guard: { name: 'Sworn guard', text: 'Three infantry, two archers and a rider join you now.', repeats: true },
  masons: { name: 'Night masons', text: 'All buildings are repaired now, and again in every breather.' },
  crews: { name: 'Second watch', text: 'Towers shoot half again as fast.' },
  medics: { name: 'Field hospital', text: 'Troops within 12 tiles of the stronghold slowly recover.' },
  bulwark: { name: 'Deep foundations', text: 'The stronghold gains half again its health and is fully repaired.' },
  tithe: { name: 'War tithe', text: 'Every wave you beat pays twice.' },
  levy: { name: 'Evening levy', text: 'Two soldiers join after every wave you beat.' },
  smiths: { name: 'Master smiths', text: 'Forged Weapons and Ranged Arms, researched for free.', technologies: ['forged-weapons', 'core:ranged-arms'] },
  armorers: { name: 'Master armorers', text: 'Tempered Armor and Cavalry Barding, researched for free.', technologies: ['tempered-armor', 'core:cavalry-barding'] },
  harvest: { name: 'Good harvest', text: 'Harvest Drills and Courier Training, researched for free.', technologies: ['worker-harvest', 'worker-speed'] },
  longNight: { name: 'Long night', text: 'Every breather lasts 18 seconds longer.' },
  oil: { name: 'Burning oil', text: 'Raiders beside your walls and gates burn.' },
};
const BOON_IDS = Object.keys(BOONS) as BoonId[];

interface Actions {
  spawn: (s: GameState, side: Side, kind: Entity['kind'], role: Entity['role'], x: number, y: number, progress?: number, definitionId?: string, level?: number) => Entity;
  command: (s: GameState, side: Side, command: Command) => boolean;
}
const alive = (e: Entity) => e.hp > 0 && !e.illusion;
const apart = (a: Vec, b: Vec) => sameLevel(a, b) ? length2D(a.x - b.x, a.y - b.y) : Infinity;
const defends = (s: GameState, side: Side) => s.teams[side] === s.rules.survival.defenderTeam;
const defendersOf = (s: GameState) => s.players.map((_, side) => side as Side).filter(side => defends(s, side));
const raiderSide = (s: GameState) => s.players.findIndex((_, side) => !defends(s, side as Side)) as Side;
/** The player who chooses boons and calls waves. */
export const standCommander = (s: GameState): Side => defendersOf(s).find(side => s.controllers[side] !== 'ai') ?? defendersOf(s)[0];
export const standStronghold = (s: GameState) => s.entities.find(e => e.id === s.objectives.stand?.stronghold && e.hp > 0);

/** An open place near a point. `clear` is half the width of a building that has to fit. */
function openPlace(s: GameState, at: Vec, first = 0, clear = 0): Vec | undefined {
  const reach = Math.ceil(clear), free = (x: number, y: number) => {
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) if (!walkable(s, x + dx, y + dy, levelOf(at))) return false;
    return !clear || !s.resources.some(node => Math.abs(node.x - x) < clear + 1.6 && Math.abs(node.y - y) < clear + 1.6) && !s.entities.some(e => e.hp > 0 && Math.abs(e.x - x) < clear + 1.2 && Math.abs(e.y - y) < clear + 1.2);
  };
  // A square spiral: near places first, and the first unit in the middle.
  for (let ring = 0, skip = first; ring < 12; ring++) for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
    const x = Math.floor(at.x) + .5 + dx, y = Math.floor(at.y) + .5 + dy;
    if (x < 1 || y < 1 || x > s.width - 1 || y > s.height - 1 || !free(x, y)) continue;
    if (skip-- > 0) continue;
    return { x, y, ...(s.world || levelOf(at) ? { level: levelOf(at) } : {}) };
  }
  return undefined;
}
function say(s: GameState, text: string) {
  for (const side of defendersOf(s)) s.events.push({ type: 'message', side, ...s.starts[side], text });
}

/** Gives every defender a barracks, a depot and a few soldiers, so the first minute is spent on decisions. */
export function initializeStand(s: GameState, actions: Pick<Actions, 'spawn'>): void {
  s.entities = s.entities.filter(e => defends(s, e.side));
  for (const side of defendersOf(s)) {
    const home = s.starts[side], faction = factionFor(s, side);
    // They know the land they live in, though not who walks there now.
    s.explored[side] = new Set(s.terrain.keys());
    for (const [role, dx, dy] of [['barracks', 0, -5], ['depot', -5, -2]] as const) {
      const at = openPlace(s, { ...home, x: home.x + dx, y: home.y + dy }, 0, faction.buildings[role].size / 2);
      if (at) actions.spawn(s, side, 'building', role, at.x, at.y, 1, undefined, levelOf(at));
    }
    muster(s, side, actions, ['melee', 'melee', 'ranged']);
    // The settlers are already at work.
    const near = (kind: string) => s.resources.filter(node => node.kind === kind).sort((a, b) => apart(a, home) - apart(b, home) || a.id - b.id)[0];
    s.entities.filter(e => e.side === side && e.role === 'worker').forEach((worker, index) => { const node = near(index % 5 < 3 ? 'wood' : 'ore'); if (node) worker.order = { type: 'gather', target: node.id }; });
  }
  const commander = standCommander(s), stronghold = s.entities.find(e => e.side === commander && e.role === 'hq')!;
  s.objectives.stand = { wave: 0, held: 0, phase: 'prepare', nextTick: s.tick + STAND_TIMING.first, stronghold: stronghold.id, leader: null, boons: [], offer: [], slain: 0 };
}

const unitOf = (s: GameState, side: Side, role: UnitRole): UnitDef | undefined => availableUnits(s, side).find(unit => unit.role === role && !unit.tags?.length && !s.rules.disabledDefinitionIds.includes(unit.id));
function muster(s: GameState, side: Side, actions: Pick<Actions, 'spawn'>, roles: readonly UnitRole[]) {
  const home = s.entities.find(e => e.side === side && e.role === 'hq' && e.hp > 0);
  if (!home) return;
  roles.forEach((role, index) => {
    const at = openPlace(s, { ...home, x: home.x, y: home.y - 2.5 }, index), unit = unitOf(s, side, role);
    if (at && unit) actions.spawn(s, side, 'unit', unit.role, at.x, at.y, 1, unit.id.includes(':') ? unit.id : undefined, levelOf(at));
  });
}

function pay(s: GameState, side: Side, amount: Cost) { for (const kind of ['wood', 'ore', 'crystal'] as const) s.players[side][kind] += amount[kind]; }
export function waveReward(stand: Pick<StandState, 'boons'>, wave: number): Cost {
  const factor = stand.boons.includes('tithe') ? 2 : 1;
  return { wood: (90 + 10 * wave) * factor, ore: (65 + 8 * wave) * factor, crystal: (6 + wave) * factor };
}
/** What calling the next wave early pays: the time that is left, turned into supplies. */
export const callReward = (ticks: number): Cost => { const seconds = Math.max(0, Math.floor(ticks / SECOND)); return { wood: seconds * 3, ore: seconds * 2, crystal: 0 }; };

/** How long arrows point to an arrival: after a wave came, and before one that joins a fight. */
const ARROWS = 20 * SECOND;
const patienceOf = (wave: number) => STAND_TIMING.patience + Math.min(wave, 20) * STAND_TIMING.patienceEach;
/** The wave whose arrival is worth pointing at now, if any. */
export function standArrival(s: Pick<GameState, 'tick'>, stand: StandState): number | undefined {
  if (stand.phase === 'fallen') return undefined;
  if (stand.phase === 'prepare' || stand.nextTick - s.tick <= ARROWS) return stand.wave + 1;
  return s.tick - (stand.nextTick - patienceOf(stand.wave)) <= ARROWS ? stand.wave : undefined;
}

function boonUseful(s: GameState, stand: StandState, id: BoonId): boolean {
  const boon = BOONS[id];
  if (stand.boons.includes(id) && !boon.repeats) return false;
  return !boon.technologies || defendersOf(s).some(side => boon.technologies!.some(upgrade => !s.players[side].upgrades.includes(upgrade)));
}
function offerBoons(s: GameState, stand: StandState) {
  const random = seededRandom((s.seed ^ Math.imul(stand.held, 0xc2b2ae35)) >>> 0), pool = BOON_IDS.filter(id => boonUseful(s, stand, id));
  stand.offer = [];
  while (stand.offer.length < 3 && pool.length) stand.offer.push(...pool.splice(Math.floor(random() * pool.length), 1));
}
function grantBoon(s: GameState, stand: StandState, id: BoonId, actions: Actions) {
  stand.offer = [];
  stand.boons.push(id);
  for (const side of defendersOf(s)) {
    const player = s.players[side];
    if (id === 'supplies') pay(s, side, { wood: 500, ore: 350, crystal: 60 });
    if (id === 'guard') muster(s, side, actions, ['melee', 'melee', 'melee', 'ranged', 'ranged', 'cavalry']);
    for (const upgrade of BOONS[id].technologies ?? []) if (!player.upgrades.includes(upgrade) && Object.hasOwn(upgradesFor(s, side), upgrade)) {
      // A building may be working on the same technology. That work is done, and its price comes back.
      for (const e of s.entities) if (e.side === side && e.research === upgrade) { pay(s, side, e.researchPaidCost ?? upgradesFor(s, side)[upgrade].cost); delete e.research; delete e.researchPaidCost; e.researchProgress = 0; }
      player.upgrades.push(upgrade);
    }
  }
  if (id === 'masons') for (const e of s.entities) if (e.kind === 'building' && e.progress === 1 && e.hp > 0 && defends(s, e.side)) e.hp = e.maxHp;
  if (id === 'bulwark') { const hold = standStronghold(s); if (hold) { hold.maxHp = Math.round(hold.maxHp * 1.5); hold.hp = hold.maxHp; } }
}

/** Orders of the player who holds the stronghold. Everybody else is refused. */
export function applyStandCommand(s: GameState, side: Side, command: StandCommand, actions: Actions): boolean {
  const stand = s.objectives.stand;
  if (!s.rules.stand || !stand || side !== standCommander(s) || stand.phase === 'fallen') return false;
  if (command.type === 'standBoon') {
    if (!stand.offer.includes(command.boon as BoonId)) return false;
    grantBoon(s, stand, command.boon as BoonId, actions);
    return true;
  }
  const left = stand.nextTick - s.tick;
  if (stand.phase !== 'prepare' || left <= STAND_TIMING.call) return false;
  for (const defender of defendersOf(s)) pay(s, defender, callReward(left - STAND_TIMING.call));
  stand.nextTick = s.tick + STAND_TIMING.call;
  return true;
}
/** Raiders have to be able to reach the stronghold, so nobody may flood the land around it. */
export const standForbids = (s: GameState, command: Command): boolean => !!s.rules.stand && command.type === 'shapeWater' && command.terrain === 'water';

/** Raiders learn as the stand goes on. */
const LESSONS: readonly (readonly [wave: number, upgrade: UpgradeId])[] = [
  [8, 'forged-weapons'], [9, 'core:ranged-arms'], [11, 'tempered-armor'], [12, 'core:cavalry-barding'], [13, 'core:braced-pikes'], [15, 'veteran-arms'], [17, 'core:ranged-focus'], [18, 'core:siege-gears'],
];

/** The raider that a computer ally should answer, also when only the other settlement is attacked. */
export function standThreat(s: GameState, seen: readonly Entity[]): Entity | undefined {
  const hold = standStronghold(s);
  if (!hold) return undefined;
  let best: Entity | undefined, distance = 16;
  for (const e of seen) { const away = apart(e, hold); if (e.kind === 'unit' && away < distance) { best = e; distance = away; } }
  return best;
}
/** Towers that a computer player keeps up as the waves grow. */
export const standTowers = (s: GameState) => Math.min(8, 2 + Math.floor((s.objectives.stand?.wave ?? 0) / 2));

/** Where a raider goes. Riders and engines have targets of their own at first, and everybody ends at the stronghold. */
function goalOf(s: GameState, raider: Entity, hold: Entity, arriving: boolean): Entity {
  const nearest = (reach: number, matches: (e: Entity) => boolean) => {
    let best: Entity | undefined, distance = reach;
    for (const e of s.entities) if (alive(e) && defends(s, e.side) && matches(e)) { const away = apart(e, raider); if (away < distance) { best = e; distance = away; } }
    return best;
  };
  if (raider.role === 'cavalry') return nearest(arriving ? Infinity : 14, e => e.role === 'worker') ?? hold;
  if (raider.role === 'siege' && arriving) return nearest(Infinity, e => e.kind === 'building') ?? hold;
  return hold;
}

function release(s: GameState, stand: StandState, hold: Entity, actions: Actions) {
  const plan = standWave(s, ++stand.wave), side = raiderSide(s), fronts = standFrontsOf(s), player = s.players[side];
  stand.phase = 'fight';
  stand.nextTick = s.tick + patienceOf(stand.wave);
  for (const [wave, upgrade] of [...LESSONS, [14, Object.values(SPECIALIST_TECH).find(id => Object.hasOwn(upgradesFor(s, side), id))] as const]) if (upgrade && stand.wave >= wave && Object.hasOwn(upgradesFor(s, side), upgrade) && !player.upgrades.includes(upgrade)) player.upgrades.push(upgrade);
  // Their engines pay for special shells.
  player.wood = player.ore = 400; player.crystal = stand.wave >= 10 ? 60 : 0;
  const placed = plan.fronts.map(() => 0);
  let next = 0;
  const arrive = (unit: UnitDef, vigor: number) => {
    const index = next++ % plan.fronts.length, at = openPlace(s, { ...fronts[plan.fronts[index]], level: 0 }, placed[index]++);
    if (!at) return undefined;
    const raider = actions.spawn(s, side, 'unit', unit.role, at.x, at.y, 1, unit.id.includes(':') ? unit.id : undefined, levelOf(at));
    // A captured engine must have the health of its kind, so engines stay as they are.
    if (raider.role !== 'siege') raider.hp = raider.maxHp = Math.round(raider.maxHp * vigor);
    return raider;
  };
  for (const { role, count } of plan.units) { const unit = unitOf(s, side, role) ?? unitOf(s, side, 'melee'); if (unit) for (let i = 0; i < count; i++) arrive(unit, plan.vigor); }
  if (plan.kind === 'warlord') {
    next = 0;
    const hero = availableUnits(s, side).find(unit => unit.tags?.includes('hero'));
    const leader = hero && arrive(hero, 2.6 + .32 * stand.wave);
    stand.leader = leader?.id ?? null;
  }
  advance(s, hold, actions, true);
  say(s, `Wave ${plan.number}: ${WAVES[plan.kind].name}. ${plan.total + (plan.kind === 'warlord' ? 1 : 0)} raiders are coming.`);
}
function advance(s: GameState, hold: Entity, actions: Actions, arriving = false) {
  for (const raider of s.entities) {
    if (raider.kind !== 'unit' || !alive(raider) || defends(s, raider.side) || isCrewless(raider) || raider.entrenchedAt !== undefined || raider.tactics?.retreat) continue;
    // Troops that fled hold where they stopped. They come back.
    if (!['idle', 'hold'].includes(raider.order.type)) continue;
    const goal = goalOf(s, raider, hold, arriving);
    actions.command(s, raider.side, { type: 'attackMove', ids: [raider.id], x: goal.x, y: goal.y, ...(goal.level === undefined ? {} : { level: goal.level }) });
  }
}

const AURA = 6;
/** The lasting effects of boons, and of leaders and seasoned raiders. */
function effects(s: GameState, stand: StandState, hold: Entity) {
  const has = (id: BoonId) => stand.boons.includes(id), half = s.tick % (SECOND / 2) === 0, second = s.tick % SECOND === 0, renew = s.tick % (2 * SECOND) === 0;
  if (has('crews')) for (const e of s.entities) if (e.role === 'tower' && e.cooldown > 0 && defends(s, e.side)) e.cooldown = Math.max(0, e.cooldown - .025);
  if (half && has('medics')) for (const e of s.entities) if (e.kind === 'unit' && alive(e) && defends(s, e.side) && e.hp < e.maxHp && apart(e, hold) < 12) e.hp = Math.min(e.maxHp, e.hp + 1.2);
  if (second && has('masons') && stand.phase === 'prepare') for (const e of s.entities) if (e.kind === 'building' && e.progress === 1 && e.hp > 0 && defends(s, e.side)) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * .04);
  if (second && has('oil')) {
    const walls = s.entities.filter(e => (e.role === 'wall' || e.role === 'gate') && e.hp > 0 && e.progress === 1 && defends(s, e.side));
    for (const raider of s.entities) {
      if (raider.kind !== 'unit' || raider.hp <= 0 || defends(s, raider.side)) continue;
      const wall = walls.find(e => apart(e, raider) < buildingFor(s, e).size / 2 + 1.7);
      if (wall && (raider.burning?.length ?? 0) < 8) (raider.burning ??= []).push({ source: wall.id, side: wall.side, until: s.time + .9, nextAt: s.time, damage: 9, origin: { x: wall.x, y: wall.y, ...(wall.level === undefined ? {} : { level: wall.level }) } });
    }
  }
  if (renew && stand.phase === 'fight') {
    const leader = s.entities.find(e => e.id === stand.leader && alive(e) && !defends(s, e.side)), strength = might(stand.wave);
    for (const raider of s.entities) {
      if (raider.kind !== 'unit' || !alive(raider) || raider.raised || defends(s, raider.side) || isCrewless(raider)) continue;
      const led = !!leader && apart(leader, raider) <= AURA;
      if (strength > 1 || led) (raider.specialistBuffs ??= []).push({ until: s.time + 1.96, damageFactor: strength * (led ? 1.25 : 1), ...(led ? { speedFactor: 1.1 } : {}) });
    }
  }
}

export function stepStand(s: GameState, actions: Actions): void {
  const stand = s.objectives.stand!, hold = standStronghold(s);
  for (const event of s.events) if (event.type === 'death' && !defends(s, event.side)) { const dead = s.entities.find(e => e.id === event.source); if (dead && !dead.illusion && !dead.raised) stand.slain++; }
  // Raiders that surrender serve on as ordinary troops of their kind.
  for (const e of s.entities) if (e.definitionFaction !== undefined && e.kind === 'unit' && !e.illusion && !e.raised) {
    const { hp } = entityDefinition(s, e);
    if (e.maxHp !== hp) { e.hp = e.hp > 0 ? Math.max(1, e.hp / e.maxHp * hp) : 0; e.maxHp = hp; }
  }
  if (!hold) {
    stand.phase = 'fallen'; stand.offer = [];
    s.winner = raiderSide(s); s.winningTeam = s.teams[s.winner];
    say(s, 'The stronghold has fallen.');
    return;
  }
  effects(s, stand, hold);
  if (stand.phase === 'fight') {
    if (!s.entities.some(e => e.kind === 'unit' && alive(e) && !defends(s, e.side) && !isCrewless(e))) beaten(s, stand, actions);
    else if (s.tick % 10 === 0) advance(s, hold, actions);
  }
  if (s.tick >= stand.nextTick) release(s, stand, hold, actions);
}
const choices = (held: number) => held < FIRST_BOON ? 0 : 1 + Math.floor((held - FIRST_BOON) / BOON_EVERY);
function beaten(s: GameState, stand: StandState, actions: Actions) {
  const before = stand.held;
  stand.held = stand.wave; stand.phase = 'prepare'; stand.leader = null;
  for (const side of defendersOf(s)) {
    for (let wave = before + 1; wave <= stand.held; wave++) pay(s, side, waveReward(stand, wave));
    if (stand.boons.includes('levy')) muster(s, side, actions, ['melee', 'ranged']);
  }
  const chooses = choices(stand.held) > choices(before);
  if (chooses) {
    // An offer that was never answered is not lost.
    if (stand.offer.length) grantBoon(s, stand, stand.offer[0], actions);
    offerBoons(s, stand);
    if (s.controllers[standCommander(s)] === 'ai' && stand.offer.length) grantBoon(s, stand, stand.offer[0], actions);
  }
  stand.nextTick = s.tick + STAND_TIMING.breather + (chooses ? STAND_TIMING.choice : 0) + (stand.boons.includes('longNight') ? STAND_TIMING.longNight : 0);
  say(s, `Wave ${stand.held} is beaten.${stand.offer.length ? ' Choose a boon.' : ''}`);
}

/** Everybody can work out the whole stand from the seed, so only the outcome of orders has to be checked. */
export function normalizeStandRules(value: unknown): StandRules {
  const rules = value as StandRules;
  if (!rules || typeof rules !== 'object' || Array.isArray(rules) || Object.keys(rules).some(key => key !== 'battlefield' && key !== 'daily') || !BATTLEFIELD_IDS.includes(rules.battlefield)) throw new Error('Unknown battlefield.');
  if (rules.daily !== undefined && (typeof rules.daily !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(rules.daily))) throw new Error('Invalid day of a stand.');
  return { battlefield: rules.battlefield, ...(rules.daily === undefined ? {} : { daily: rules.daily }) };
}
export function validateStandState(value: unknown, s: GameState): StandState {
  const fail = (what: string): never => { throw new Error(`Invalid saved stand: ${what}.`); };
  const stand = value as StandState, keys = ['wave', 'held', 'phase', 'nextTick', 'stronghold', 'leader', 'boons', 'offer', 'slain'];
  if (!stand || typeof stand !== 'object' || Array.isArray(stand) || Object.keys(stand).length !== keys.length || keys.some(key => !Object.hasOwn(stand, key))) fail('fields');
  const whole = (n: unknown, max: number): n is number => Number.isSafeInteger(n) && (n as number) >= 0 && (n as number) <= max;
  if (!whole(stand.wave, 10_000) || !whole(stand.held, stand.wave) || !whole(stand.slain, 1e9)) fail('counters');
  if (!['prepare', 'fight', 'fallen'].includes(stand.phase) || stand.phase === 'prepare' && stand.held !== stand.wave || stand.phase === 'fight' && stand.held >= stand.wave) fail('phase');
  if (!whole(stand.nextTick, s.tick + 10 * 60 * SECOND)) fail('schedule');
  if (!whole(stand.stronghold, s.nextId - 1) || stand.leader !== null && !whole(stand.leader, s.nextId - 1)) fail('entity');
  const hold = s.entities.find(e => e.id === stand.stronghold);
  if (hold && (hold.kind !== 'building' || hold.role !== 'hq' || !defends(s, hold.side))) fail('stronghold');
  if (![stand.boons, stand.offer].every(list => Array.isArray(list) && list.every(id => Object.hasOwn(BOONS, id)))) fail('boons');
  if (stand.boons.length > choices(stand.held) || stand.boons.some((id, i) => !BOONS[id].repeats && stand.boons.indexOf(id) !== i)) fail('boons');
  if (stand.offer.length > 3 || new Set(stand.offer).size !== stand.offer.length || stand.offer.length && stand.boons.length >= choices(stand.held)) fail('offer');
  return { wave: stand.wave, held: stand.held, phase: stand.phase, nextTick: stand.nextTick, stronghold: stand.stronghold, leader: stand.leader, boons: [...stand.boons], offer: [...stand.offer], slain: stand.slain };
}
/** A stand on one of its own battlefields always has two teams: the defenders and one raider. */
export function validateStandRoster(s: GameState): void {
  if (s.rules.mode !== 'survival') throw new Error('A stand is a survival match.');
  const defenders = defendersOf(s).length;
  if (defenders < 1 || defenders > 2 || s.players.length !== defenders + 1) throw new Error('A stand needs one or two defenders and one raider.');
  if (standFrontsOf(s).some(front => front.x >= s.width || front.y >= s.height)) throw new Error('A stand needs its own battlefield.');
}
export { BATTLEFIELDS, BATTLEFIELD_IDS };
export type { BattlefieldId };
