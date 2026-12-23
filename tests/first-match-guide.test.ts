// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayerView } from '../src/core/observation';
import { canPlace, createGame, issueCommand, refreshVisibility, spawnEntity, stepGame } from '../src/core/simulation';
import type { GameState } from '../src/core/types';
import { GUIDE_STORAGE_KEY } from '../src/ui/FirstMatchGuide';
import { mountPracticeCoach } from '../src/ui/PracticeCoach';

afterEach(() => { document.body.replaceChildren(); localStorage.clear(); });

function setup() {
  const state = createGame('orcs', 4127, 'fairies', { controllers: ['human', 'external'] });
  const root = document.createElement('div'), observer = new PlayerView(0), focus = vi.fn(); document.body.append(root);
  const coach = mountPracticeCoach(root, { firstMatchGuide: () => true, focus });
  const update = () => coach.update(observer.observe(state));
  const guide = root.querySelector<HTMLElement>('.practice-guide')!, title = () => guide.hidden ? null : guide.querySelector('h4')!.textContent;
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find(item => item.textContent === text)!;
  update();
  return { state, root, coach, focus, update, guide, title, button };
}
const workers = (state: GameState) => state.entities.filter(entity => entity.side === 0 && entity.role === 'worker');
const advance = (state: GameState, seconds: number) => { for (let i = 0; i < seconds * 20; i++) stepGame(state, .05); };

describe('first battle guide', () => {
  it('follows the real opening from gathering to the first attack', () => {
    const { state, title, update, focus, button } = setup();
    expect(title()).toBe('Step 1 of 4: Gather');
    button('Show me').click(); expect(focus.mock.calls[0][0]).toEqual(workers(state).map(worker => worker.id));
    const tree = state.resources.filter(resource => resource.kind === 'wood').sort((a, b) => Math.hypot(a.x - state.starts[0].x, a.y - state.starts[0].y) - Math.hypot(b.x - state.starts[0].x, b.y - state.starts[0].y))[0];
    expect(issueCommand(state, 0, { type: 'gather', ids: workers(state).map(worker => worker.id), target: tree.id })).toBe(true);
    update(); expect(title()).toBe('Step 2 of 4: Build');

    let site: { x: number; y: number } | undefined;
    for (let y = 2.5; y < 20 && !site; y++) for (let x = 2.5; x < 20 && !site; x++) if (canPlace(state, 0, 'barracks', x, y)) site = { x, y };
    expect(issueCommand(state, 0, { type: 'build', ids: [workers(state)[0].id], role: 'barracks', ...site! })).toBe(true);
    update(); expect(title()).toBe('Step 2 of 4: Build');
    advance(state, 60); update(); expect(title()).toBe('Step 3 of 4: Recruit');

    for (let i = 0; i < 3; i++) spawnEntity(state, 0, 'unit', 'melee', state.starts[0].x + 3 + i, state.starts[0].y + 3, 1);
    refreshVisibility(state); update(); expect(title()).toBe('Step 4 of 4: Fight');
    const army = state.entities.filter(entity => entity.side === 0 && entity.role === 'melee').map(entity => entity.id);
    expect(issueCommand(state, 0, { type: 'attackMove', ids: army, x: state.starts[1].x, y: state.starts[1].y })).toBe(true);
    update(); expect(title()).toBeNull(); expect(localStorage.getItem(GUIDE_STORAGE_KEY)).toBe('finished');
  });

  it('stays away once skipped and can be asked for again', () => {
    const first = setup(); first.button('Skip guide').click();
    expect(first.title()).toBeNull(); expect(localStorage.getItem(GUIDE_STORAGE_KEY)).toBe('skipped'); first.coach.dispose();
    const second = setup(); expect(second.title()).toBeNull();
    second.button('Show the first battle guide again').click(); expect(second.title()).toBe('Step 1 of 4: Gather');
  });

  it('stays out of a loaded match unless the player asks for it', () => {
    const { state, root, coach, title, button } = setup();
    advance(state, 60);
    coach.update(null); coach.update(new PlayerView(0).observe(state));
    expect(root.querySelector<HTMLElement>('.practice-coach')!.hidden).toBe(false);
    expect(title()).toBeNull(); expect(localStorage.getItem(GUIDE_STORAGE_KEY)).toBeNull();
    button('Show the first battle guide again').click(); expect(title()).toBe('Step 1 of 4: Gather');
  });
});
