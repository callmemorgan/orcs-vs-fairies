import { availableUnits, factionFor } from '../core/content-registry';
import { BATTLEFIELDS, BOONS, standFrontsOf, standWave, WAVES, type StandWave } from '../core/last-stand';
import type { GameState, Side } from '../core/types';
import type { MatchRules } from '../core/match-rules';

/** Directions as on the tactical map, where north is up. */
const DIRECTIONS = ['east', 'southeast', 'south', 'southwest', 'west', 'northwest', 'north', 'northeast'];
export const directionName = (facing: number) => DIRECTIONS[facing % 8];
export const joinWords = (words: readonly string[]) => words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
export const standTitle = (rules: Pick<MatchRules, 'stand'> | undefined) =>
  rules?.stand && `${rules.stand.daily ? 'Daily stand' : 'Last Stand'} · ${BATTLEFIELDS[rules.stand.battlefield].name}`;
export const waves = (count: number) => `${count} ${count === 1 ? 'wave' : 'waves'}`;

export interface WaveView extends StandWave {
  name: string; text: string; from: string;
  troops: { id: string; name: string; count: number }[];
  points: { x: number; y: number; facing: number }[];
}
/** One wave in the words and pictures of the raiders' faction. */
export function describeWave(state: GameState, number: number): WaveView {
  const wave = standWave(state, number), fronts = standFrontsOf(state), points = wave.fronts.map(front => fronts[front]);
  const raider = state.teams.findIndex(team => team !== state.rules.survival.defenderTeam) as Side, { units } = factionFor(state, raider);
  const troops = wave.units.map(({ role, count }) => ({ id: units[role].id, name: units[role].name, count }));
  const leader = wave.kind === 'warlord' && availableUnits(state, raider).find(unit => unit.tags?.includes('hero'));
  if (leader) troops.unshift({ id: leader.id, name: leader.name, count: 1 });
  return { ...wave, ...WAVES[wave.kind], ...(leader ? { name: leader.name } : {}), troops, points, from: `from the ${joinWords(points.map(point => directionName(point.facing)))}` };
}
export const troopList = (wave: WaveView) => joinWords(wave.troops.map(({ name, count }) => `${count} ${name}`));

/** Lines for the Objectives panel. */
export function standLines(view: { tick: number; rules?: Pick<MatchRules, 'stand'>; objectives?: Pick<GameState['objectives'], 'stand'> }): { status: string; details: string[] } | undefined {
  const stand = view.objectives?.stand;
  if (!view.rules?.stand || !stand) return undefined;
  const seconds = Math.max(0, Math.ceil((stand.nextTick - view.tick) / 20));
  return {
    status: stand.phase === 'fallen' ? `The stronghold fell. ${waves(stand.held)} beaten.` : `${waves(stand.held)} beaten · ${stand.phase === 'fight' ? `Wave ${stand.wave} is here` : `Wave ${stand.wave + 1} in ${seconds}s`}`,
    details: [
      'Keep the stronghold standing. There is no last wave.',
      `Raiders slain: ${stand.slain}`,
      stand.boons.length ? `Boons: ${stand.boons.map(id => BOONS[id].name).join(', ')}` : 'A boon can be chosen after the second wave, and after every third one from there.',
    ],
  };
}
