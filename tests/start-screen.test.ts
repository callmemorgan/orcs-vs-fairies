// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTROL_ACTIONS, displayBinding } from '../src/game/Controls';
import { LOADING_TIPS, loadingTip, TOUCH_TIPS } from '../src/ui/LoadingScreen';
import { inputWords, isTouchOnly, setInput, touchInput, watchInput } from '../src/ui/touch-mode';
import { matchDuration, summarizeMatch } from '../src/ui/MatchResult';
import { mountSeedField, PLAYED_STORAGE_KEY } from '../src/ui/SeedField';

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); localStorage.clear(); sessionStorage.clear(); });

describe('seed field', () => {
  const mount = (query = '') => {
    const input = document.createElement('input'), button = document.createElement('button'); input.value = '4127';
    return { input, button, field: mountSeedField(input, button, query, localStorage) };
  };
  it('keeps the authored seed for the first battle, then offers a new map', () => {
    const { input, field } = mount(); field.offer(); expect(input.value).toBe('4127');
    field.markPlayed(); field.offer(); expect(input.value).toMatch(/^\d{1,6}$/); expect(input.value).not.toBe('4127');
    expect(localStorage.getItem(PLAYED_STORAGE_KEY)).toBe('1');
  });
  it('never replaces a typed or linked seed, and rejects a bad link', () => {
    localStorage.setItem(PLAYED_STORAGE_KEY, '1');
    const typed = mount(); typed.input.value = '9'; typed.input.dispatchEvent(new Event('input')); typed.field.offer(); expect(typed.input.value).toBe('9');
    typed.button.click(); expect(typed.input.value).not.toBe('9');
    const linked = mount('?seed=4127'); linked.field.offer(); expect(linked.input.value).toBe('4127');
    expect(mount('?seed=5000000000').input.value).not.toBe('5000000000');
  });
});

it('names only real controls in loading tips, with their default keys', () => {
  for (const tip of LOADING_TIPS) for (const [, action, fallback] of tip.matchAll(/\{(\w+)\|([^}]+)\}/g)) {
    const definition = CONTROL_ACTIONS.find(item => item.id === action);
    expect(definition, action).toBeDefined(); expect(definition!.defaultBindings.map(displayBinding).join()).toContain(fallback);
  }
  expect(loadingTip(1, () => 'K')).toContain('Press K '); expect(loadingTip(1)).toContain('Press F2 ');
});

it('summarizes a match with the local player first', () => {
  const player = (army: number, gathered: number) => ({ wood: 0, ore: 0, crystal: 0, army, losses: 2, gathered, buildings: 1, buildingLosses: 1 });
  const summary = summarizeMatch({
    complete: true, playerNames: ['Ironclad', 'Wild Court'], technologies: [{ side: 1, tick: 1, time: 1, name: 'Town Age' }],
    samples: [{ tick: 0, time: 0, players: [player(9, 0), player(4, 0)] }, { tick: 20, time: 1, players: [player(3, 50), player(6, 80.6)] }],
  }, 1);
  expect(summary).toEqual([
    { side: 1, own: true, name: 'Wild Court', gathered: 81, mostUnits: 6, losses: 2, buildingsLost: 1, technologies: 1 },
    { side: 0, own: false, name: 'Ironclad', gathered: 50, mostUnits: 9, losses: 2, buildingsLost: 1, technologies: 0 },
  ]);
  expect([matchDuration(59.9), matchDuration(754), matchDuration(3671)]).toEqual(['0:59', '12:34', '1:01:11']);
});

describe('input kind', () => {
  const pointers = (coarse: boolean, fine: boolean) => vi.spyOn(window, 'matchMedia').mockImplementation(query =>
    ({ matches: query.includes('coarse') ? coarse : fine }) as MediaQueryList);
  it('starts with the device and then follows the last pointer', () => {
    pointers(true, true); expect(isTouchOnly(window)).toBe(false);
    pointers(true, false); const stop = watchInput(), page = document.documentElement;
    expect(page.dataset.input).toBe('touch');
    window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' })); expect(page.dataset.input).toBe('mouse');
    window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'pen' })); expect(touchInput.active).toBe(true);
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', movementX: 9 })); expect(touchInput.active).toBe(true);
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', movementX: 9 })); expect(touchInput.active).toBe(false);
    stop(); setInput('mouse');
  });
  it('talks about taps only while a finger is in use', () => {
    const text = 'Right-click to give orders'; expect(inputWords(text)).toBe(text);
    setInput('touch');
    expect(inputWords(text)).toBe('Tap to give orders'); expect(inputWords('Ability: click a visible target or ground. Esc cancels.')).toBe('Ability: tap a visible target or ground.');
    for (let index = 0; index < TOUCH_TIPS.length; index++) expect(loadingTip(index)).not.toMatch(/press|click|key|\{/i);
    setInput('mouse');
  });
});
