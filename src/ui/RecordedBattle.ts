import type { AnalysisSample } from '../core/replays';
import type { RecordedBattle } from '../core/recorded-battle';
import type { Side } from '../core/types';
import { matchDuration, renderMatchResult, summarizeMatch } from './MatchResult';
import type { SessionAnalysis } from './SessionTools';
import './recorded-battle.css';

export const analysisSamples = (samples: AnalysisSample[]): SessionAnalysis['samples'] => samples.map(({ tick, time, players }) => ({
  tick, time, players: players.map(player => ({
    wood: player.wood, ore: player.ore, crystal: player.crystal, army: player.units, losses: player.losses, gathered: player.gathered,
    buildings: player.buildings, armyValue: player.armyValue, buildingLosses: player.buildingLosses, lostValue: player.lostValue,
  })),
}));

export const recordedBattleAnalysis = (battle: RecordedBattle): SessionAnalysis => ({
  complete: true, samples: analysisSamples(battle.samples), technologies: battle.technologies, playerNames: battle.players.map(player => player.name),
});

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) => {
  const element = document.createElement(tag); if (text !== undefined) element.textContent = text; if (className) element.className = className; return element;
};

/** Describes a recording that this build cannot play. */
export function mountRecordedBattle(actions: { play: () => void; charts: () => void; close: () => void }) {
  const element = node('section', undefined, 'recorded-battle'), heading = node('h3', 'Recorded battle');
  const reason = node('p'), facts = node('dl'), table = node('div', undefined, 'overlay-stats'), technologies = node('details'), buttons = node('div', undefined, 'recorded-battle-actions');
  const button = (text: string, run: () => void) => { const item = node('button', text); item.type = 'button'; item.onclick = run; return item; };
  const charts = button('Show charts', actions.charts), play = button('Play from the same start', actions.play);
  play.title = 'A new match with the same map, factions and seed, under the current rules. The computer leads the other players.';
  buttons.append(charts, play, button('Close recording', actions.close));
  element.hidden = true;
  element.setAttribute('aria-label', 'Recorded battle');
  element.append(heading, reason, facts, table, technologies, buttons);
  let shown: RecordedBattle | null = null;

  function update(battle: RecordedBattle | null) {
    if (battle === shown) return;
    shown = battle; element.hidden = !battle;
    if (!battle) return;
    reason.textContent = battle.reason;
    const teams = new Set(battle.players.map(player => player.team)).size < battle.players.length;
    const players = battle.players.map(player => `${player.name}${teams ? ` (team ${player.team + 1})` : ''}${player.computer ? ' · computer' : ''}`);
    facts.replaceChildren(...([
      ['Result', battle.result], ['Players', players.join(', ')], ['Length', matchDuration(battle.seconds)],
      ['Map', battle.mission ?? `${battle.mapSize[0].toUpperCase()}${battle.mapSize.slice(1)}, seed ${battle.seed}`], ['Rules', battle.revision],
    ] as const).flatMap(([term, text]) => [node('dt', term), node('dd', text)]));
    // The table has no player of its own: nobody in a file is the person who opens it.
    renderMatchResult(table, summarizeMatch(recordedBattleAnalysis(battle), -1 as Side));
    const list = node('ol');
    for (const item of battle.technologies) list.append(node('li', `${matchDuration(item.time)} · ${battle.players[item.side].name}: ${item.name}`));
    technologies.replaceChildren(node('summary', `${battle.technologies.length} technologies`), list);
    technologies.hidden = !battle.technologies.length;
    charts.hidden = !battle.samples.length;
    play.hidden = !battle.playable;
  }
  return { element, update };
}
