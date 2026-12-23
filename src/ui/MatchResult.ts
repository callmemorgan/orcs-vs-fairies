import type { Side } from '../core/types';
import type { SessionAnalysis } from './SessionTools';
import './match-result.css';

export interface PlayerResult { side: Side; name: string; own: boolean; gathered: number; mostUnits: number; losses: number; buildingsLost: number; technologies: number }

export const matchDuration = (seconds: number): string => {
  const whole = Math.max(0, Math.floor(seconds)), hours = Math.floor(whole / 3600), minutes = Math.floor(whole / 60) % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${hours ? `${hours}:${pad(minutes)}` : minutes}:${pad(whole % 60)}`;
};

/** Condenses the recorded samples into one line per player, with the local player first. */
export function summarizeMatch(analysis: SessionAnalysis, own: Side): PlayerResult[] {
  const last = analysis.samples.at(-1);
  if (!last) return [];
  return last.players.map((player, index) => {
    const side = index as Side;
    return {
      side, own: side === own, name: analysis.playerNames?.[index] ?? `Player ${index + 1}`,
      gathered: Math.round(player.gathered ?? 0),
      mostUnits: Math.max(...analysis.samples.map(sample => sample.players[index]?.army ?? 0)),
      losses: player.losses, buildingsLost: player.buildingLosses ?? 0,
      technologies: analysis.technologies.filter(technology => technology.side === side).length,
    };
  }).sort((a, b) => Number(b.own) - Number(a.own) || a.side - b.side);
}

const COLUMNS: ReadonlyArray<readonly [string, (player: PlayerResult) => number]> = [
  ['Gathered', player => player.gathered], ['Most units', player => player.mostUnits], ['Units lost', player => player.losses],
  ['Buildings lost', player => player.buildingsLost], ['Technologies', player => player.technologies],
];

export function renderMatchResult(host: HTMLElement, players: readonly PlayerResult[]): void {
  host.replaceChildren(); host.hidden = !players.length;
  if (!players.length) return;
  const cell = (tag: 'td' | 'th', text: string, scope?: string) => {
    const node = document.createElement(tag); node.textContent = text; if (scope) node.setAttribute('scope', scope); return node;
  };
  const table = document.createElement('table'), head = document.createElement('thead'), body = document.createElement('tbody'), titles = document.createElement('tr');
  table.setAttribute('aria-label', 'Match statistics');
  titles.append(cell('th', 'Player', 'col'), ...COLUMNS.map(([title]) => cell('th', title, 'col'))); head.append(titles);
  for (const player of players) {
    const row = document.createElement('tr'); row.classList.toggle('own', player.own);
    row.append(cell('th', player.own ? `${player.name} (you)` : player.name, 'row'), ...COLUMNS.map(([, read]) => cell('td', read(player).toLocaleString('en'))));
    body.append(row);
  }
  table.append(head, body); host.append(table);
}
