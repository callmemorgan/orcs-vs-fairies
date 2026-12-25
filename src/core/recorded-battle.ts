import { factionFor, upgradeFor } from './content-registry';
import { replayRulesCompatible } from './replays';
import { laterRules } from './rules-order';
import { loadGame } from './saves';
import { SIMULATION_REVISION } from './versions';
import type { AnalysisSample, ReplayArchive } from './replays';
import type { GameState, Side, UpgradeId } from './types';

/** What a recording says about its match without playing it. */
export interface RecordedBattle {
  revision: string;
  /** Why this build cannot play it, or null when it can. */
  reason: string | null;
  players: Array<{ side: Side; name: string; team: number; computer: boolean }>;
  mapSize: string;
  seed: number;
  mission: string | null;
  /** Seconds between the first and the last recorded moment. */
  seconds: number;
  result: string;
  samples: AnalysisSample[];
  technologies: Array<{ side: Side; tick: number; time: number; name: string }>;
  /** The same opening can be played again under the current rules. */
  playable: boolean;
}

const named = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };

/** The archive must come from `decodeReplay`. Its statistics are repeated as recorded, not proven. */
export function readRecordedBattle(archive: ReplayArchive): RecordedBattle {
  const state = loadGame(archive.initial), revision = archive.simulationRevision ?? 'unknown';
  const players = state.players.map((player, side) => ({
    side: side as Side, name: named(() => factionFor(state, side as Side).name, player.faction),
    team: state.teams[side], computer: state.controllers[side] === 'ai',
  }));
  return {
    revision, players, reason: replayRulesCompatible(archive) ? null : laterRules(revision)
      ? `This battle was recorded under newer rules, ${revision}. This page has rules ${SIMULATION_REVISION}. Reload the page to update the game, then open the recording again.`
      : `This battle was recorded under rules ${revision}. The game now has rules ${SIMULATION_REVISION}, where the same orders lead to a different battle, so it cannot be played back. This is what the recording says about it.`,
    mapSize: state.mapSize, seed: state.seed, mission: state.scenario?.definition.title ?? null,
    seconds: Math.max(0, (archive.analysis.at(-1)?.time ?? state.time) - state.time),
    result: describeResult(archive, players), samples: archive.analysis,
    technologies: archive.technologies.map(({ side, tick, time, upgrade }) => ({ side, tick, time, name: named(() => upgradeFor(state, side, upgrade as UpgradeId).name, upgrade) })),
    playable: !state.scenario && state.winner === null && !state.draw,
  };
}

/** The opening as a new match. One player takes the side that a person had, or the first, against the computer. */
export function recordedOpening(archive: ReplayArchive): GameState {
  const state = loadGame(archive.initial), you = Math.max(0, state.controllers.indexOf('human'));
  state.controllers = state.controllers.map((_, side) => side === you ? 'human' : 'ai');
  return state;
}

function describeResult({ result, analysis }: ReplayArchive, players: RecordedBattle['players']): string {
  const list = (chosen: RecordedBattle['players']) => chosen.map(player => `${player.name}${players.filter(other => other.name === player.name).length > 1 ? ` (player ${player.side + 1})` : ''}`).join(' and ');
  if (result) return result.draw ? 'Draw' : `Victory for ${list(players.filter(player => player.team === result.winningTeam))}`;
  // Older recordings do not name their winner. Their last figures may still leave little doubt.
  const last = analysis.at(-1), strength = new Map<number, number>();
  if (last) for (const player of players) strength.set(player.team, (strength.get(player.team) ?? 0) + (last.players[player.side].armyValue ?? 0));
  const [first, second] = [...strength].sort((a, b) => b[1] - a[1]);
  if (first && second && first[1] > 0 && first[1] >= second[1] * 3) return `Not named in the recording. ${list(players.filter(player => player.team === first[0]))} had by far the stronger army at the end.`;
  return 'Not named in the recording.';
}
