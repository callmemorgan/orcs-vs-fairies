import { describe, expect, it } from 'vitest';
import { aiProfile, normalizeAiConfig } from '../src/core/ai-policy';
import { militaryResearch, outpostDefense, warChant } from '../src/core/ai-tactics';
import { FACTIONS, SPECIALIST_TECH, UPGRADES } from '../src/core/content';
import { contentHash, createContentBundle, decodeContentBundle, upgradesFor } from '../src/core/content-registry';
import { exampleMod } from '../src/core/example-mod';
import { loadGame, saveGame } from '../src/core/saves';
import { createMatch, issueCommand, refreshVisibility, spawnEntity, stepGame } from '../src/core/simulation';
import type { BuiltinFactionId, Entity, GameState, Side, UpgradeId } from '../src/core/types';

function field(first: BuiltinFactionId = 'orcs', second: BuiltinFactionId = 'orcs', controllers: ('external' | 'ai')[] = ['external', 'external'], difficulty: 'easy' | 'normal' | 'hard' = 'normal'): GameState {
  const s = createMatch({ map: { seed: 4127, size: 'medium' }, rules: { startingAge: 3 }, players: [first, second].map((factionId, id) => ({ id: id as Side, teamId: id as Side, factionId, controller: controllers[id], ai: { difficulty } })) });
  s.terrain.fill('grass'); s.resources = []; s.entities = s.entities.filter(e => e.role === 'hq'); return s;
}
const step = (s: GameState, seconds: number) => { for (let i = 0; i < seconds * 20; i++) stepGame(s, .05); };
const know = (s: GameState, side: Side, ...ids: UpgradeId[]) => { s.players[side].upgrades.push(...ids); };
/** Health lost to one blow. The target faces its attacker. */
function blow(s: GameState, attacker: Entity, target: Entity): number {
  Object.assign(attacker, { cooldown: 0, momentum: 0 }); target.cooldown = 100; target.facing = 4; target.order = { type: 'hold' }; refreshVisibility(s);
  const before = target.hp; expect(issueCommand(s, attacker.side, { type: 'attack', ids: [attacker.id], target: target.id })).toBe(true); stepGame(s, .05); return before - target.hp;
}

describe('technologies for pikes, buildings and specialists', () => {
  it('makes pikes choose between armor and attack', () => {
    const measure = (id?: UpgradeId) => { const s = field(); if (id) know(s, 0, id); const pike = spawnEntity(s, 0, 'unit', 'spear', 21.5, 20.5), foe = spawnEntity(s, 1, 'unit', 'melee', 20.5, 20.5); const taken = blow(s, foe, pike); const t = field(); if (id) know(t, 0, id); return { taken, dealt: blow(t, spawnEntity(t, 0, 'unit', 'spear', 20.5, 20.5), spawnEntity(t, 1, 'unit', 'melee', 21.5, 20.5)) }; };
    const plain = measure(), braced = measure('core:braced-pikes'), drilled = measure('core:pike-drill');
    expect(plain.taken - braced.taken).toBeCloseTo(3); expect(braced.dealt).toBeCloseTo(plain.dealt);
    expect(drilled.dealt - plain.dealt).toBeCloseTo(FACTIONS.orcs.units.spear.damage * .3); expect(drilled.taken).toBeCloseTo(plain.taken);
    expect(UPGRADES['core:braced-pikes'].exclusiveGroup).toBe(UPGRADES['core:pike-drill'].exclusiveGroup);
  });
  it('hardens buildings and sharpens towers without touching workers', () => {
    const measure = (...ids: UpgradeId[]) => {
      const s = field(); know(s, 0, ...ids); const tower = spawnEntity(s, 0, 'building', 'tower', 24, 24), foe = spawnEntity(s, 1, 'unit', 'melee', 22.4, 24), worker = spawnEntity(s, 0, 'unit', 'worker', 30, 30); foe.hp = foe.maxHp = 5000;
      foe.order = { type: 'hold' }; tower.cooldown = 0; foe.cooldown = 100; foe.facing = 0; refreshVisibility(s); stepGame(s, .05); const shot = 5000 - foe.hp; tower.cooldown = 100; const bruise = blow(s, foe, tower);
      return { shot, bruise, scratch: blow(s, spawnEntity(s, 1, 'unit', 'melee', 29, 30), worker) };
    };
    const plain = measure(), built = measure('core:masonry', 'core:tower-crews');
    expect(plain.bruise - built.bruise).toBeCloseTo(3); expect(built.shot - plain.shot).toBeCloseTo(19 * .4); expect(built.scratch).toBeCloseTo(plain.scratch);
  });
  it('gives every faction one technology for its own specialist', () => {
    const ids = Object.values(SPECIALIST_TECH) as UpgradeId[];
    for (const faction of Object.keys(FACTIONS) as BuiltinFactionId[]) {
      const own = Object.values(upgradesFor(field(faction), 0)).filter(u => ids.includes(u.id));
      expect(own).toHaveLength(1); expect(own[0]).toMatchObject({ age: 3, building: 'barracks', appliesTo: 'special', appliesToDefinitions: [FACTIONS[faction].units.special.id] });
    }
    const s = field('orcs'), barracks = spawnEntity(s, 0, 'building', 'barracks', 24, 24); Object.assign(s.players[0], { wood: 1000, ore: 1000, crystal: 100 });
    expect(issueCommand(s, 0, { type: 'research', id: barracks.id, upgrade: 'core:fairies-deep-veil' })).toBe(false);
    expect(issueCommand(s, 0, { type: 'research', id: barracks.id, upgrade: 'core:orcs-war-drums' })).toBe(true);
    step(s, 46); expect(s.players[0].upgrades).toContain('core:orcs-war-drums'); expect(saveGame(loadGame(saveGame(s)))).toEqual(saveGame(s));
  });
  it('strengthens each specialist as described', () => {
    const cast = (faction: BuiltinFactionId, tech: boolean, scene: (s: GameState, caster: Entity) => unknown) => { const s = field(faction); if (tech) know(s, 0, Object.values(SPECIALIST_TECH).find(id => id.startsWith(`core:${faction}-`))!); const caster = spawnEntity(s, 0, 'unit', 'special', 24, 24); refreshVisibility(s); return scene(s, caster); };
    const ability = (s: GameState, e: Entity) => { expect(issueCommand(s, 0, { type: 'ability', ids: [e.id] })).toBe(true); expect(saveGame(loadGame(saveGame(s)))).toEqual(saveGame(s)); };
    const both = (faction: BuiltinFactionId, scene: (s: GameState, caster: Entity) => unknown) => [cast(faction, false, scene), cast(faction, true, scene)];
    expect(both('fairies', (s, e) => { ability(s, e); return s.entities.find(c => c.illusion)!.hp; })).toEqual([32, 63]);
    expect(both('undead', (s, e) => { s.corpses.push({ id: 900, x: 25, y: 25, expires: 100 }); s.players[0].cap = 12; ability(s, e); const raised = s.entities.find(c => c.raised)!; return [raised.hp / raised.maxHp, raised.expires]; })).toEqual([[.5, 35], [1, 60]]);
    expect(both('tideborn', (s, e) => { const near = spawnEntity(s, 0, 'unit', 'melee', 25, 24), far = spawnEntity(s, 0, 'unit', 'melee', 28.5, 24); near.hp = far.hp = 100; ability(s, e); return [near.hp, far.hp]; })).toEqual([[135, 100], [150, 150]]);
    expect(both('automata', (s, e) => { const ally = spawnEntity(s, 0, 'unit', 'melee', 25, 24); ally.shield = 0; ability(s, e); return ally.shield; })).toEqual([24, 40]);
    expect(both('orcs', (s, e) => { const foe = spawnEntity(s, 1, 'unit', 'melee', 25, 24); foe.hp = foe.maxHp = 5000; blow(s, e, foe); return +e.momentum.toFixed(2); })).toEqual([.14, .28]);
    const reach = both('dwarves', (s, e) => { const foe = spawnEntity(s, 1, 'building', 'hq', 34, 24); ability(s, e); step(s, 1.2); return foe.hp < foe.maxHp; }); expect(reach).toEqual([false, true]);
  });
});

describe('commanders', () => {
  it('research what most of their troops use, on the branch that suits them', () => {
    const s = field(), army = [...Array(6)].map((_, i) => spawnEntity(s, 0, 'unit', 'ranged', 20 + i, 24)); army.push(...[...Array(3)].map((_, i) => spawnEntity(s, 0, 'unit', 'spear', 20 + i, 26)));
    const plan = (personality: 'balanced' | 'raid') => militaryResearch(s, 0, 'barracks', army, normalizeAiConfig({ personality })).map(u => u.id);
    expect(plan('balanced')).toEqual(['core:ranged-arms', 'core:braced-pikes']); expect(plan('raid')).toEqual(['core:ranged-arms', 'core:pike-drill']);
    know(s, 0, 'core:ranged-arms', 'core:braced-pikes'); expect(plan('balanced')).toEqual(['core:ranged-focus']); expect(plan('raid')).toEqual(['core:ranged-mobility']);
  });
  it('spend Fury on a chant only in a real fight', () => {
    const s = field(), army = [0, 1, 2, 3].map(i => spawnEntity(s, 0, 'unit', 'melee', 20 + i, 24)), foe = spawnEntity(s, 1, 'unit', 'melee', 22, 27); s.factionSystems!.fury[0] = 30;
    expect(warChant(s, 0, army, [])).toBeUndefined(); expect(warChant(s, 0, army.slice(1), [foe])).toBeUndefined();
    expect(warChant(s, 0, army, [foe])).toMatchObject({ type: 'warChant', chant: 'assault' }); for (const e of army) e.hp = 20; expect(warChant(s, 0, army, [foe])).toMatchObject({ chant: 'bulwark' });
    s.factionSystems!.fury[0] = 20; expect(warChant(s, 0, army, [foe])).toBeUndefined();
  });
  it('defend an expansion with enough troops or not at all', () => {
    const s = field(), hq = s.entities.find(e => e.side === 0)!, post = spawnEntity(s, 0, 'building', 'depot', hq.x + 20, hq.y), idle = [...Array(6)].map((_, i) => spawnEntity(s, 0, 'unit', 'melee', hq.x + 3 + i, hq.y + 3));
    const raiders = [0, 1].map(i => spawnEntity(s, 1, 'unit', 'cavalry', post.x + 3 + i, post.y)), owned = s.entities.filter(e => e.side === 0);
    expect(outpostDefense(s, hq, owned, idle, raiders)!.ids).toHaveLength(4); expect(outpostDefense(s, hq, owned, idle.slice(4), raiders)).toBeUndefined(); expect(outpostDefense(s, hq, owned, idle, [])).toBeUndefined();
  });
  it('rest hurt soldiers beside a Moonwell', () => {
    const s = field('fairies', 'orcs', ['ai', 'external']), hq = s.entities.find(e => e.side === 0)!, well = spawnEntity(s, 0, 'building', 'depot', hq.x + 9, hq.y), hurt = spawnEntity(s, 0, 'unit', 'melee', hq.x - 5, hq.y + 5); hurt.hp = 40;
    spawnEntity(s, 0, 'unit', 'worker', hq.x + 3, hq.y); for (const [kind, dy] of [['wood', 5], ['ore', 7]] as const) s.resources.push({ id: s.nextId++, kind, x: hq.x + 3, y: hq.y + dy, amount: 5000, maxAmount: 5000 }); refreshVisibility(s);
    step(s, 20); expect(Math.hypot(hurt.x - well.x, hurt.y - well.y)).toBeLessThan(6); expect(hurt.hp).toBeGreaterThan(60);
  });
  it('leave a beginner time on the easy level', () => {
    const gentle = aiProfile(normalizeAiConfig({ difficulty: 'easy' })).gentle!; expect(gentle.peaceUntil).toBeGreaterThanOrEqual(300);
    expect(aiProfile(normalizeAiConfig({ difficulty: 'normal' })).gentle).toBeUndefined(); expect(aiProfile(normalizeAiConfig({ difficulty: 'hard' })).gentle).toBeUndefined();
    const s = createMatch({ map: { seed: 3, size: 'small' }, players: [{ id: 0, teamId: 0, factionId: 'orcs', controller: 'external' }, { id: 1, teamId: 1, factionId: 'fairies', controller: 'ai', ai: { difficulty: 'easy' } }] });
    let attacked = false; while (s.time < gentle.peaceUntil) { stepGame(s, .05); attacked ||= s.events.some(e => e.type === 'attack' && e.side === 1); }
    expect(attacked).toBe(false); expect(s.entities.filter(e => e.side === 1 && e.kind === 'unit' && e.role !== 'worker').length).toBeLessThanOrEqual(11);
  });
});

describe('content of earlier releases', () => {
  it.each([['4.2.0', 'b94a68becfa84de014b063df4f553c3dba5d780089f8e60a329d0c6cd9c0af10'], ['4.3.0', '9ab5d280d75b23f9695c03cfab77a2273358e72a1953a92f5250f99fdcdc5cf4']])('continues a match with mods that was pinned to the built-in content of %s', (_revision, baseHash) => {
    const { hash: _, ...body } = createContentBundle([exampleMod()]), old = { ...body, baseHash };
    const pinned = { ...old, hash: contentHash(old) };
    expect(decodeContentBundle(pinned)).toEqual(createContentBundle([exampleMod()]));
    expect(() => decodeContentBundle({ ...pinned, hash: '0'.repeat(64) })).toThrow(/SHA-256/);
  });
  it('continues a match whose draft offered only the technologies of that time', () => {
    const fresh = createMatch({ map: { seed: 5, size: 'small' }, rules: { draft: { enabled: true } }, players: [0, 1].map(id => ({ id: id as Side, teamId: id as Side, factionId: 'orcs', controller: 'external' })) });
    const added = ['core:braced-pikes', 'core:pike-drill', 'core:masonry', 'core:tower-crews', 'core:orcs-war-drums'], saved = saveGame(fresh) as any;
    expect(fresh.draft.pool).toEqual(expect.arrayContaining(added));
    saved.state.draft.pool = saved.state.draft.pool.filter((id: string) => !added.includes(id));
    expect(loadGame(saved).draft.pool).not.toContain('core:masonry');
    saved.state.draft.pool.pop(); expect(() => loadGame(saved)).toThrow(/pool/);
  });
});
