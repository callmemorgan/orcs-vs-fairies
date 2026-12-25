import { describe, expect, it } from 'vitest';
import { STAND_RECORDS_KEY, StandRecords } from '../src/app/last-stand-records';
import { entityDefinition } from '../src/core/content-registry';
import { BATTLEFIELD_IDS, BOONS, callReward, STAND_TIMING, standArrival, standFrontsOf, standStronghold, standWave, waveReward, type BoonId } from '../src/core/last-stand';
import { generateStandMap, standFronts } from '../src/core/last-stand-map';
import { createStand, dailyStand, type StandSetup } from '../src/core/last-stand-match';
import { normalizeMatchRules } from '../src/core/match-rules';
import { hasRoute } from '../src/core/navigation';
import { MatchRecorder, ReplayPlayer } from '../src/core/replays';
import { loadGame, saveGame } from '../src/core/saves';
import { createGame, issueCommand, spawnEntity, stepGame } from '../src/core/simulation';
import type { GameState } from '../src/core/types';

const stand = (setup: Partial<StandSetup> = {}, controller: 'external' | 'ai' = 'external') =>
  createStand({ faction: 'orcs', raiders: 'fairies', battlefield: 'crossroads', seed: 11, ...setup }, controller);
const run = (state: GameState, ticks: number) => { for (let i = 0; i < ticks; i++) stepGame(state, .05); };
const raidersOf = (state: GameState) => state.entities.filter(e => e.side === 1 && e.kind === 'unit' && e.hp > 0);
/** Ends a wave without a fight. */
const beat = (state: GameState) => {
  state.objectives.stand!.nextTick = state.tick + 1; run(state, 1);
  for (const raider of raidersOf(state)) raider.hp = 0;
  run(state, 1);
};

describe('the land of a stand', () => {
  it('lets every wave reach the stronghold on many seeds, alone and with an ally', () => {
    for (const battlefield of BATTLEFIELD_IDS) for (let seed = 0; seed < 40; seed++) for (const defenders of [1, 2] as const) {
      const map = generateStandMap(battlefield, seed * 7919, defenders);
      expect(map.starts).toHaveLength(defenders + 1);
      expect(standFronts(battlefield, seed * 7919).length).toBeGreaterThanOrEqual(3);
    }
    for (const battlefield of BATTLEFIELD_IDS) for (const ally of [undefined, 'dwarves'] as const) {
      const state = stand({ battlefield, seed: 5, ally }), hold = standStronghold(state)!;
      const fronts = standFrontsOf(state);
      for (const front of fronts) expect(hasRoute(state, { ...front, level: 0 }, hold, 2.7, 1)).toBe(true);
      // Every road is a different way in.
      expect(new Set(fronts.map(front => front.facing)).size).toBe(fronts.length);
    }
  });
});

describe('waves', () => {
  it('follow from the seed alone, grow, and bring a leader every fifth time', () => {
    const state = stand(), other = stand({ seed: 12 });
    const plan = (s: GameState) => Array.from({ length: 30 }, (_, i) => standWave(s, i + 1));
    expect(plan(state)).toEqual(plan(stand()));
    expect(plan(state)).not.toEqual(plan(other));
    const strength = plan(state).map(wave => wave.total * wave.vigor);
    expect(strength[0]).toBeLessThanOrEqual(4);
    expect(strength[9]).toBeGreaterThan(strength[4]);
    expect(strength[29]).toBeGreaterThan(strength[9] * 4);
    for (const wave of plan(state)) {
      expect(wave.kind === 'warlord').toBe(wave.number % 5 === 0);
      expect(wave.units.reduce((sum, unit) => sum + unit.count, 0)).toBe(wave.total);
      expect(wave.total).toBeLessThanOrEqual(46);
      if (wave.kind === 'pincer') expect(wave.fronts.length).toBeGreaterThan(1);
    }
  });

  it('arrive where and when they were announced', () => {
    const state = stand(), plan = standWave(state, 1), fronts = plan.fronts.map(front => standFrontsOf(state)[front]);
    run(state, STAND_TIMING.first - 1);
    expect(raidersOf(state)).toHaveLength(0);
    run(state, 1);
    expect(raidersOf(state)).toHaveLength(plan.total);
    for (const raider of raidersOf(state)) expect(Math.min(...fronts.map(front => Math.hypot(front.x - raider.x, front.y - raider.y)))).toBeLessThan(4);
    expect(state.objectives.stand).toMatchObject({ wave: 1, held: 0, phase: 'fight' });
  });

  it('do not wait for a straggler, and pay for everything that was beaten', () => {
    const state = stand();
    state.objectives.stand!.nextTick = 1; run(state, 1);
    const [straggler, ...rest] = raidersOf(state);
    for (const raider of rest) raider.hp = 0;
    state.objectives.stand!.nextTick = state.tick + 1; run(state, 1);
    expect(state.objectives.stand).toMatchObject({ wave: 2, held: 0, phase: 'fight' });
    expect(straggler.hp).toBeGreaterThan(0);
    const { wood } = state.players[0];
    for (const raider of raidersOf(state)) raider.hp = 0;
    for (const worker of state.entities) if (worker.role === 'worker') worker.order = { type: 'hold' };
    run(state, 1);
    expect(state.objectives.stand).toMatchObject({ wave: 2, held: 2, phase: 'prepare' });
    expect(state.players[0].wood - wood).toBeGreaterThanOrEqual(waveReward({ boons: [] }, 1).wood + waveReward({ boons: [] }, 2).wood);
  });

  it('are pointed to while they arrive, and again when the next one joins the fight', () => {
    const state = stand(), { objectives: { stand: course } } = state;
    expect(standArrival(state, course!)).toBe(1);
    course!.wave = course!.held = 9; course!.nextTick = state.tick + 1; run(state, 1);
    expect(standArrival(state, course!)).toBe(10);
    state.tick += 401;
    expect(standArrival(state, course!)).toBeUndefined();
    state.tick = course!.nextTick - 400;
    expect(standArrival(state, course!)).toBe(11);
  });

  it('come back after they fled, and look for the stronghold', () => {
    const state = stand();
    state.objectives.stand!.nextTick = 1; run(state, 1);
    const [raider] = raidersOf(state);
    raider.order = { type: 'hold' };
    run(state, 12);
    expect(raider.order.type).toBe('attackMove');
  });
});

describe('orders in a stand', () => {
  it('pays for calling a wave early, and only in a breather', () => {
    const state = stand(), before = { ...state.players[0] }, left = STAND_TIMING.first - STAND_TIMING.call;
    expect(issueCommand(state, 1, { type: 'standCall' })).toBe(false);
    expect(issueCommand(state, 0, { type: 'standCall' })).toBe(true);
    expect(state.players[0].wood - before.wood).toBe(callReward(left).wood);
    expect(issueCommand(state, 0, { type: 'standCall' })).toBe(false);
    run(state, STAND_TIMING.call);
    expect(state.objectives.stand!.phase).toBe('fight');
    expect(issueCommand(state, 0, { type: 'standCall' })).toBe(false);
  });

  it('offers three boons after the second wave and grants the chosen one', () => {
    const state = stand();
    beat(state);
    expect(state.objectives.stand!.offer).toHaveLength(0);
    beat(state);
    const { offer } = state.objectives.stand!;
    expect(new Set(offer).size).toBe(3);
    const refused = Object.keys(BOONS).find(id => !offer.includes(id as BoonId))!;
    expect(issueCommand(state, 0, { type: 'standBoon', boon: refused })).toBe(false);
    expect(issueCommand(state, 1, { type: 'standBoon', boon: offer[1] })).toBe(false);
    expect(issueCommand(state, 0, { type: 'standBoon', boon: offer[1] })).toBe(true);
    expect(state.objectives.stand).toMatchObject({ boons: [offer[1]], offer: [] });
    expect(() => saveGame(state)).not.toThrow();
  });

  it('applies every boon to a match that can still be saved', () => {
    for (const id of Object.keys(BOONS) as BoonId[]) {
      const state = stand({ ally: 'automata' });
      beat(state); beat(state);
      state.objectives.stand!.offer = [id];
      const troops = state.entities.length, hold = standStronghold(state)!, health = hold.maxHp;
      expect(issueCommand(state, 0, { type: 'standBoon', boon: id })).toBe(true);
      if (id === 'guard') expect(state.entities.length).toBeGreaterThan(troops + 8);
      if (id === 'bulwark') expect(hold.maxHp).toBe(health * 1.5);
      for (const upgrade of BOONS[id].technologies ?? []) for (const side of [0, 2]) expect(state.players[side].upgrades).toContain(upgrade);
      state.objectives.stand!.nextTick = state.tick + 1; run(state, 60);
      expect(saveGame(loadGame(saveGame(state)))).toEqual(saveGame(state));
    }
  }, 120_000);

  it('forbids flooding the way to the stronghold', () => {
    const state = stand({ faction: 'tideborn' }), workers = state.entities.filter(e => e.side === 0 && e.role === 'worker').map(e => e.id);
    expect(issueCommand(state, 0, { type: 'shapeWater', ids: workers, x: 30.5, y: 36.5, terrain: 'water' })).toBe(false);
  });
});

describe('the end of a stand', () => {
  it('comes with the first stronghold, whatever else stands', () => {
    const state = stand();
    spawnEntity(state, 0, 'building', 'hq', 40.5, 40.5, 1, undefined, 0);
    beat(state);
    standStronghold(state)!.hp = 0;
    run(state, 1);
    expect(state.objectives.stand).toMatchObject({ phase: 'fallen', held: 1 });
    expect(state.winner).toBe(1);
    expect(() => loadGame(saveGame(state))).not.toThrow();
  });

  it('is certain for somebody who never gives an order', () => {
    const state = stand();
    while (state.winner === null && state.tick < 24_000) stepGame(state, .05);
    expect(state.winner).toBe(1);
    expect(state.objectives.stand!.held).toBeLessThan(8);
  }, 120_000);
});

describe('records of a stand', () => {
  it('saves in the middle of a fight continue to the same state, and the replay ends there too', () => {
    const state = stand({ battlefield: 'pass', raiders: 'undead', ally: 'fairies' }), recorder = new MatchRecorder(state);
    issueCommand(state, 0, { type: 'standCall' });
    run(state, 200);
    expect(raidersOf(state).length).toBeGreaterThan(0);
    const resumed = loadGame(saveGame(state));
    run(state, 500); run(resumed, 500);
    expect(saveGame(resumed)).toEqual(saveGame(state));
    const player = new ReplayPlayer(recorder.export());
    player.seek(state.tick);
    expect(saveGame(player.state)).toEqual(saveGame(state));
    player.dispose(); recorder.dispose();
  }, 60_000);

  it('gives raiders who surrender the health of their kind', () => {
    const state = stand();
    state.objectives.stand!.wave = state.objectives.stand!.held = 12;
    state.objectives.stand!.nextTick = 1; run(state, 1);
    const raider = raidersOf(state).find(e => e.role !== 'siege')!, { hp } = entityDefinition(state, raider);
    expect(raider.maxHp).toBeGreaterThan(hp);
    raider.definitionFaction = 'fairies'; raider.side = 0; raider.tactics = { ...raider.tactics!, surrenderedTo: 0 };
    run(state, 1);
    expect(raider.maxHp).toBe(hp);
    expect(() => saveGame(state)).not.toThrow();
  });

  it('refuses a stand that was tampered with', () => {
    const save = JSON.stringify(saveGame(stand())), change = (edit: (envelope: { state: GameState }) => void) => { const envelope = JSON.parse(save); edit(envelope); return () => loadGame(envelope); };
    expect(change(() => {})).not.toThrow();
    expect(change(({ state }) => { state.objectives.stand!.held = 3; })).toThrow(/stand/);
    expect(change(({ state }) => { state.objectives.stand!.boons = ['oil']; })).toThrow(/boons/);
    expect(change(({ state }) => { state.objectives.stand!.stronghold = state.entities.find(e => e.role === 'barracks')!.id; })).toThrow(/stronghold/);
    expect(change(({ state }) => { delete state.objectives.stand; })).toThrow(/stand/);
    expect(change(({ state }) => { delete state.rules.stand; })).toThrow(/stand/);
  });

  it('leaves every other match as it was', () => {
    expect(normalizeMatchRules({ mode: 'survival' })).not.toHaveProperty('stand');
    expect(createGame('orcs').objectives).not.toHaveProperty('stand');
    expect(() => normalizeMatchRules({ stand: { battlefield: 'ford' } })).toThrow();
    expect(() => normalizeMatchRules({ mode: 'survival', stand: { battlefield: 'moon' as 'ford' } })).toThrow();
    expect(issueCommand(createGame('orcs'), 0, { type: 'standCall' })).toBe(false);
  });

  it('is the same battle for everyone on one day', () => {
    expect(dailyStand('2026-12-24')).toEqual(dailyStand('2026-12-24'));
    const month = Array.from({ length: 30 }, (_, day) => dailyStand(`2026-11-${String(day + 1).padStart(2, '0')}`));
    expect(new Set(month.map(setup => setup.seed)).size).toBe(30);
    expect(new Set(month.map(setup => setup.faction)).size).toBeGreaterThan(4);
    expect(month.every(setup => setup.faction !== setup.raiders)).toBe(true);
    expect(createStand(dailyStand('2026-12-24')).rules.stand!.daily).toBe('2026-12-24');
  });

  it('keeps the best result for each faction, land and company', () => {
    const kept = new Map<string, string>(), records = new StandRecords({ getItem: key => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } });
    const place = { faction: 'orcs', battlefield: 'ford' as const, allied: false, day: '2026-12-24' };
    expect(records.add({ waves: 5, seconds: 400 }, place)).toEqual({ best: true });
    expect(records.add({ waves: 4, seconds: 900 }, place)).toEqual({ best: false, previous: { waves: 5, seconds: 400, day: '2026-12-24' } });
    expect(records.add({ waves: 5, seconds: 401.4 }, place).best).toBe(true);
    expect(records.best('orcs', 'ford', false)).toMatchObject({ waves: 5, seconds: 401 });
    expect(records.best('orcs', 'ford', true)).toBeUndefined();
    records.add({ waves: 3, seconds: 100 }, { ...place, daily: '2026-12-24' });
    expect(records.daily('2026-12-24')).toEqual({ waves: 3, seconds: 100 });
    kept.set(STAND_RECORDS_KEY, '{"version":1,"best":{"orcs/ford":{"waves":-1},"__proto__":{"waves":1,"seconds":1}},"daily":[]}');
    expect(records.best('orcs', 'ford', false)).toBeUndefined();
  });
});
