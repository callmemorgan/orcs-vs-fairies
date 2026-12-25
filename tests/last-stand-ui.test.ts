// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { createStand, dailyStand } from '../src/core/last-stand-match';
import { stepGame } from '../src/core/simulation';
import { fogKey } from '../src/core/world-map';
import { mountLastStandHud } from '../src/ui/LastStandHud';
import { mountLastStandMenu } from '../src/ui/LastStandMenu';

afterEach(() => { document.body.replaceChildren(); });

const stand = () => createStand({ faction: 'orcs', raiders: 'undead', battlefield: 'pass', seed: 5 });
function hudFor(state: ReturnType<typeof stand>, canCommand = true) {
  const command = vi.fn(), center = vi.fn(), root = document.body;
  const hud = mountLastStandHud(root, { state: () => state, side: () => 0, canCommand: () => canCommand, command, center, onScreen: () => undefined, bounds: () => ({ top: 50, bottom: 500 }) });
  hud.update();
  return { hud, command, center, bar: root.querySelector<HTMLElement>('.stand-bar')! };
}

it('announces the wave, its direction and its time, and calls it early', () => {
  const { bar, command, center, hud } = hudFor(stand());
  expect(bar.hidden).toBe(false);
  expect(bar.textContent).toContain('Scouts');
  expect(bar.textContent).toMatch(/from the (north|south|east|west)/);
  expect(bar.querySelector('.stand-timing strong')!.textContent).toBe('1:20');
  bar.querySelector<HTMLButtonElement>('.stand-from')!.click();
  expect(center).toHaveBeenCalledOnce();
  bar.querySelector<HTMLButtonElement>('.stand-call')!.click();
  expect(command).toHaveBeenCalledWith({ type: 'standCall' });
  hud.update(false);
  expect(bar.hidden).toBe(true);
  hud.dispose();
  expect(document.querySelector('.stand-bar')).toBeNull();
});

it('names a leader on the field only while the player sees them', () => {
  const state = stand(), { objectives: { stand: course } } = state;
  course!.wave = course!.held = 4; course!.nextTick = state.tick + 1; stepGame(state, .05);
  const { hud } = hudFor(state), crown = document.querySelector<HTMLElement>('.stand-crown')!, leader = state.entities.find(e => e.id === course!.leader)!;
  expect(crown.hidden).toBe(true);
  leader.hp = leader.maxHp / 2;
  state.visible[0].add(fogKey(state, leader)); hud.update();
  expect(crown.hidden).toBe(false);
  expect(crown.textContent).toMatch(/ 50%$/);
  leader.hp = 0; hud.update();
  expect(crown.hidden).toBe(true);
  hud.dispose();
});

it('offers three boons and sends the chosen one, but only for the commander', () => {
  const state = stand();
  state.objectives.stand!.offer = ['guard', 'oil', 'tithe'];
  const { bar, command } = hudFor(state);
  const cards = Array.from(bar.querySelectorAll<HTMLButtonElement>('.stand-card'));
  expect(cards.map(card => card.dataset.boon)).toEqual(['guard', 'oil', 'tithe']);
  cards[1].click();
  expect(command).toHaveBeenCalledWith({ type: 'standBoon', boon: 'oil' });
  document.body.replaceChildren();
  const watching = hudFor(state, false);
  watching.bar.querySelector<HTMLButtonElement>('.stand-card')!.click();
  expect(watching.command).not.toHaveBeenCalled();
});

it('begins a stand with the faction of the start screen, or the stand of the day', () => {
  const start = vi.fn(() => true), today = dailyStand('2026-12-24');
  const menu = mountLastStandMenu(document.body, { today: () => today, best: () => ({ waves: 12, seconds: 600, day: '2026-12-01' }), bestToday: () => undefined, start, onVisibility: () => {} });
  menu.open('dwarves', 'fairies');
  expect(document.querySelector('.stand-lands')!.textContent).toContain('12 waves');
  document.querySelector<HTMLButtonElement>('.stand-begin')!.click();
  expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ faction: 'dwarves', raiders: 'fairies', battlefield: 'crossroads' }));
  menu.open('dwarves', 'fairies');
  document.querySelector<HTMLButtonElement>('.stand-daily')!.click();
  expect(start).toHaveBeenLastCalledWith(expect.objectContaining({ daily: '2026-12-24', seed: today.seed }));
});
