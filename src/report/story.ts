import type { Side } from '../core/types';
import { matchDuration } from '../ui/MatchResult';
import type { ChronicleBattle, ChronicleData, ChroniclePlayer, MomentKind, UnitRecord } from './chronicle';

/** Turns the record of a finished match into the things worth telling about it. */

export type StoryKind = MomentKind | 'battle' | 'biggestBattle' | 'turningPoint';
export interface StoryMoment {
  kind: StoryKind; tick: number; time: number; title: string; detail: string;
  /** The player it is about. Missing when it concerns several. */
  side?: Side;
  x: number; y: number; level: number;
}
export interface Award { title: string; side: Side; detail: string }
export type Metric = 'army' | 'income' | 'buildings' | 'destroyed';
export interface MetricInfo { id: Metric; label: string; description: string }

export const METRICS: readonly MetricInfo[] = [
  { id: 'army', label: 'Army', description: 'Cost of all living troops' },
  { id: 'income', label: 'Income', description: 'Resources gathered a minute' },
  { id: 'buildings', label: 'Buildings', description: 'Finished buildings' },
  { id: 'destroyed', label: 'Destroyed', description: 'Cost of enemy units and buildings destroyed so far' },
];

const INCOME_WINDOW = 60;
/** Lesser battles listed besides the biggest one. */
const OTHER_BATTLES = 4;
const MAX_AWARDS = 4;
const AGE_GROUP = 4;
/** Seconds ahead of the next player that make the first one worth an award. */
const MIN_AGE_LEAD = 5;
/** With fewer troops on the field than this, a lead means nothing yet. */
const MIN_STRENGTH = 500;

const sum = (values: readonly number[]) => values.reduce((all, value) => all + value, 0);
const count = (value: number) => Math.round(value).toLocaleString('en');
export const battleValue = (battle: ChronicleBattle) => sum(battle.lostValue);

/** The values of one chart line, one for each sample. */
export function metricSeries({ samples }: ChronicleData, metric: Metric, side: Side): number[] {
  if (metric !== 'income') return samples.map(sample => sample.players[side][metric]);
  let from = 0;
  return samples.map((sample, index) => {
    while (from < index && samples[from + 1].time <= sample.time - INCOME_WINDOW) from++;
    const seconds = sample.time - samples[from].time;
    return seconds > 0 ? (sample.players[side].gathered - samples[from].players[side].gathered) / seconds * 60 : 0;
  });
}

const coversEveryone = (data: ChronicleData) => data.known.length === data.players.length;

interface Lead { time: number; share: number }

/** The winners' part of the fighting strength of the two strongest teams, smoothed over three samples. */
function winnersShare(data: ChronicleData): Lead[] {
  const { winningTeam, players, samples } = data;
  if (winningTeam === null) return [];
  const raw = samples.flatMap(sample => {
    const teams = new Map<number, number>();
    players.forEach((player, side) => teams.set(player.team, (teams.get(player.team) ?? 0) + sample.players[side].army));
    const own = teams.get(winningTeam) ?? 0;
    teams.delete(winningTeam);
    const rival = Math.max(0, ...teams.values());
    return own + rival >= MIN_STRENGTH ? [{ time: sample.time, share: own / (own + rival) }] : [];
  });
  return raw.map(({ time }, index) => {
    const near = raw.slice(Math.max(0, index - 1), index + 2);
    return { time, share: sum(near.map(item => item.share)) / near.length };
  });
}

const winnerName = (data: ChronicleData) => {
  const names = data.players.filter(player => player.team === data.winningTeam).map(player => player.name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? 'The winner';
};

/** The time after which the winners had the strongest army until the end, or the battle that decided a match they led anyway. */
function turningPoint(data: ChronicleData): StoryMoment | undefined {
  if (!coversEveryone(data) || data.winningTeam === null || !data.battles.length) return undefined;
  const lead = winnersShare(data), behind = lead.map(item => item.share <= .5).lastIndexOf(true), name = winnerName(data);
  const early = data.startTime + (data.endTime - data.startTime) * .1;
  const won = (battle: ChronicleBattle) => sum(battle.lostValue.map((value, side) => data.players[side].team === data.winningTeam ? -value : value));
  const at = ({ x, y, level }: ChronicleBattle) => ({ x, y, level });
  if (behind >= 0 && behind + 1 < lead.length && lead[behind].time > early) {
    const { time } = lead[behind + 1];
    // The battle that was under way, or had just ended, when the lead changed hands.
    const battle = data.battles.filter(item => item.startTime <= time && item.endTime >= time - 45 && won(item) > 0).sort((a, b) => won(b) - won(a))[0];
    if (battle) return { kind: 'turningPoint', tick: battle.start, time: battle.startTime, ...at(battle), title: 'Turning point', detail: `After this battle, ${name} had the strongest army until the end.` };
    const near = [...data.battles].sort((a, b) => Math.abs(a.startTime - time) - Math.abs(b.startTime - time))[0];
    const sample = data.samples.find(item => item.time >= time)!;
    return { kind: 'turningPoint', tick: sample.tick, time, ...at(near), title: 'Turning point', detail: `From here on, ${name} had the strongest army.` };
  }
  const decisive = [...data.battles].sort((a, b) => won(b) - won(a))[0];
  if (won(decisive) <= 0) return undefined;
  return { kind: 'turningPoint', tick: decisive.start, time: decisive.startTime, ...at(decisive), title: 'Decisive battle', detail: `${name} led for most of the match. This battle cost the other side ${count(won(decisive))} more.` };
}

function battleDetail(data: ChronicleData, battle: ChronicleBattle): string {
  const lines = battle.losses.flatMap((losses, side) => losses ? [`${losses} by ${data.players[side].name}`] : []);
  return `Lost: ${lines.join(', ')}. Worth ${count(battleValue(battle))} in all.`;
}

/** Key moments in the order they happened. */
export function keyMoments(data: ChronicleData): StoryMoment[] {
  const name = (side: Side | undefined) => side === undefined ? undefined : data.players[side].name;
  const events = data.moments.map((moment): StoryMoment => {
    const own = name(moment.side)!, by = name(moment.by);
    const text: Record<MomentKind, [string, string]> = {
      firstBlood: ['First blood', `${by} killed the first unit of ${own}: ${moment.subject ?? 'unknown'}.`],
      townAge: [`${own}: Town Age`, 'Advanced to the Town Age.'],
      citadelAge: [`${own}: Citadel Age`, 'Advanced to the Citadel Age.'],
      expansion: [`${own} expands`, `Finished another ${moment.subject ?? 'stronghold'}.`],
      strongholdLost: [`${own} loses a stronghold`, by ? `Destroyed by ${by}.` : `The ${moment.subject ?? 'stronghold'} fell.`],
      eliminated: [`${own} is defeated`, by ? `${by} took the last stronghold.` : 'The last stronghold is gone.'],
    };
    const { kind, tick, time, side, x, y, level } = moment, [title, detail] = text[kind];
    return { kind, tick, time, side, x, y, level, title, detail };
  });
  // The last stronghold and the defeat it causes are one moment.
  const moments = data.players.length < AGE_GROUP ? events : groupAges(data, events);
  return withBattles(data, moments.filter(event => event.kind !== 'strongholdLost' || !events.some(other => other.kind === 'eliminated' && other.side === event.side && other.tick - event.tick <= 1 && other.tick >= event.tick)));
}

/** With many players, one line for each age instead of one for each player who reached it. */
function groupAges(data: ChronicleData, events: StoryMoment[]): StoryMoment[] {
  const kept = events.filter(event => event.kind !== 'townAge' && event.kind !== 'citadelAge');
  for (const [kind, title] of [['townAge', 'Town Age'], ['citadelAge', 'Citadel Age']] as const) {
    const reached = events.filter(event => event.kind === kind);
    if (reached.length) kept.push({ ...reached[0], title: `${data.players[reached[0].side!].name} first in the ${title}`, detail: reached.length > 1 ? `Then ${reached.slice(1).map(event => `${data.players[event.side!].name} at ${matchDuration(event.time)}`).join(', ')}.` : 'Nobody else got there.' });
  }
  return kept;
}

/** Adds the battles that mattered, and puts everything in order. */
function withBattles(data: ChronicleData, moments: StoryMoment[]): StoryMoment[] {
  const turning = turningPoint(data), ranked = [...data.battles].sort((a, b) => battleValue(b) - battleValue(a));
  ranked.slice(0, OTHER_BATTLES + 1).forEach((battle, index) => {
    const biggest = index === 0;
    if (!biggest && (battleValue(battle) < battleValue(ranked[0]) * .2 || turning?.tick === battle.start)) return;
    moments.push({ kind: biggest ? 'biggestBattle' : 'battle', tick: battle.start, time: battle.startTime, x: battle.x, y: battle.y, level: battle.level, title: biggest ? 'Biggest battle' : 'Battle', detail: battleDetail(data, battle) });
  });
  if (turning) {
    const same = moments.find(moment => moment.kind === 'biggestBattle' && moment.tick === turning.tick);
    if (same) { same.title = `Biggest battle and ${turning.title.toLowerCase()}`; same.detail = `${same.detail} ${turning.detail}`; same.kind = 'turningPoint'; } else moments.push(turning);
  }
  return moments.sort((a, b) => a.tick - b.tick);
}

/** The single highest value, or nothing when it is shared or below the minimum. */
function leader(values: ReadonlyArray<number | undefined>, minimum: number): Side | undefined {
  const best = Math.max(...values.map(value => value ?? -Infinity));
  if (!(best >= minimum) || values.filter(value => value === best).length !== 1) return undefined;
  return values.indexOf(best) as Side;
}

/** Facts in which one player stood out. Shared first places give no award. */
export function awards(data: ChronicleData): Award[] {
  const last = data.samples.at(-1);
  if (!last || !coversEveryone(data) || data.players.length < 2) return [];
  const list: Award[] = [], players = last.players;
  const give = (title: string, side: Side | undefined, detail: (side: Side) => string) => { if (side !== undefined) list.push({ title, side, detail: detail(side) }); };

  const lead = winnersShare(data).filter(item => item.time > data.startTime + (data.endTime - data.startTime) * .1);
  const lowest = lead.reduce<Lead | undefined>((worst, item) => !worst || item.share < worst.share ? item : worst, undefined);
  // Raiders who come in waves have nothing between them, so their victory is no comeback.
  const settled = data.players.some((player, side) => player.team === data.winningTeam && (players[side].gathered > 0 || data.samples.some(sample => sample.players[side].strongholds > 0)));
  if (settled && lowest && lowest.share <= .4) {
    const winners = data.players.filter(player => player.team === data.winningTeam).length;
    give('Comeback', data.players.findIndex(player => player.team === data.winningTeam) as Side,
      () => `${winners > 1 ? 'With allies, won' : 'Won'} after holding only ${Math.round(lowest.share * 100)}% of the fighting strength at ${matchDuration(lowest.time)}.`);
  }
  const ratio = (player: ChroniclePlayer) => player.destroyed / Math.max(1, player.lost);
  give('Best fighter', leader(players.map(player => player.destroyed >= 300 ? ratio(player) : undefined), 1.25),
    side => players[side].lost ? `Destroyed ${ratio(players[side]).toFixed(1)} for every 1 lost.` : `Destroyed ${count(players[side].destroyed)} without a loss.`);
  give('Best economy', leader(players.map(player => player.gathered), 1), side => `Gathered ${count(players[side].gathered)}.`);
  const reached = (kind: MomentKind) => data.moments.filter(moment => moment.kind === kind);
  const [first, second] = reached('citadelAge').length ? reached('citadelAge') : reached('townAge');
  if (first && (!second || second.time - first.time >= MIN_AGE_LEAD)) give(`First to the ${first.kind === 'citadelAge' ? 'Citadel' : 'Town'} Age`, first.side, () => `Reached it at ${matchDuration(first.time)}${second ? `, ${matchDuration(second.time - first.time)} before anyone else` : '; nobody else did'}.`);
  const peak = players.map((_, side) => Math.max(...data.samples.map(sample => sample.players[side].army)));
  give('Largest army', leader(peak, 300), side => `Worth ${count(peak[side])} at its peak.`);
  const held = players.map((_, side) => Math.max(...data.samples.map(sample => sample.players[side].strongholds)));
  give('Most strongholds', leader(held, 2), side => `Held ${held[side]} at once.`);
  return list.slice(0, MAX_AWARDS);
}

/** The soldier who destroyed the most, over the whole match or for one player. */
export function bestSoldier(data: ChronicleData, side?: Side): UnitRecord | undefined {
  return [...data.living, ...data.fallen]
    .filter(record => record.killValue > 0 && data.known.includes(record.side) && (side === undefined || record.side === side))
    .sort((a, b) => b.killValue - a.killValue || b.damage - a.damage || a.entity - b.entity)[0];
}
