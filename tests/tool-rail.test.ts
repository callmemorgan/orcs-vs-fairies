// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountToolRail } from '../src/ui/ToolRail';
import { TOOL_CATALOG } from '../src/ui/toolCatalog';

let toolbar: HTMLElement, rail: ReturnType<typeof mountToolRail>, bound: string[] | undefined;
const launcher = (name: string, click = () => {}) => {
  const button = document.createElement('button'); button.type = 'button'; button.textContent = name; button.onclick = click;
  toolbar.append(button); return button;
};
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const group = (button: HTMLElement) => button.closest<HTMLElement>('[data-tool-group]')?.dataset.toolGroup;
const more = () => toolbar.querySelector<HTMLButtonElement>('.tool-more')!;

beforeEach(() => {
  document.body.innerHTML = '<main class="war-shell"></main><nav class="session-toolbar"></nav>';
  toolbar = document.querySelector('nav')!; launcher('Saves'); bound = undefined; rail = mountToolRail(toolbar, action => action === 'toolTactics' ? bound : undefined);
});
afterEach(() => { rail.dispose(); document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('tool rail', () => {
  it('groups launchers in catalog order whenever they arrive and keeps their names', async () => {
    const names = Object.keys(TOOL_CATALOG).filter(name => name !== 'Saves').reverse();
    for (const name of names) launcher(name);
    await settle();
    for (const [name, entry] of Object.entries(TOOL_CATALOG)) {
      const button = Array.from(toolbar.querySelectorAll('button')).find(item => item.textContent === name)!;
      expect(group(button), name).toBe(entry.group);
    }
    const match = Array.from(toolbar.querySelectorAll('[data-tool-group="match"] button'), button => button.textContent);
    expect(match).toEqual(Object.entries(TOOL_CATALOG).filter(([, entry]) => entry.group === 'match').map(([name]) => name));
  });

  it('keeps an unknown launcher reachable', async () => {
    const button = launcher('Weather station'); await settle();
    expect(group(button)).toBe('workshop'); expect(button.textContent).toBe('Weather station');
  });

  it('puts battlefield tools first in a match and destinations first on the start screen', () => {
    const order = () => Array.from(toolbar.children, child => (child as HTMLElement).dataset.toolGroup ?? child.className);
    expect(order()[0]).toBe('tool-destinations');
    rail.setInMatch(true); expect(order()).toEqual(['match', 'session', 'tool-more', 'tool-destinations']);
    rail.setInMatch(false); expect(order()[0]).toBe('tool-destinations');
  });

  it('opens More tools, stays open for dialogs, and closes from the battlefield or Escape', () => {
    rail.setInMatch(true); more().click();
    expect(more().getAttribute('aria-expanded')).toBe('true');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(more().getAttribute('aria-expanded')).toBe('true');
    document.querySelector('.war-shell')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(more().getAttribute('aria-expanded')).toBe('false');
    more().click();
    const outside = vi.fn(); document.body.addEventListener('keydown', outside);
    toolbar.querySelector('button')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    document.body.removeEventListener('keydown', outside);
    expect(more().getAttribute('aria-expanded')).toBe('false'); expect(document.activeElement).toBe(more()); expect(outside).not.toHaveBeenCalled();
  });

  it('runs shortcuts only in a match, outside text entry and dialogs', async () => {
    const click = vi.fn(), tactics = launcher('Tactics', click); await settle();
    vi.spyOn(toolbar, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    const press = (target: EventTarget = document.body, init: KeyboardEventInit = {}) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT', key: 'T', shiftKey: true, bubbles: true, cancelable: true, ...init }));
    press(); expect(click).not.toHaveBeenCalled();
    rail.setInMatch(true); expect(tactics.getAttribute('aria-keyshortcuts')).toBe('Shift+T');
    press(document.body, { shiftKey: false }); press(document.body, { ctrlKey: true });
    const input = document.createElement('input'); document.body.append(input); press(input);
    const dialog = document.createElement('section'); dialog.setAttribute('aria-modal', 'true'); document.body.append(dialog);
    vi.spyOn(dialog, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList); press(); dialog.remove();
    tactics.disabled = true; press(); tactics.disabled = false;
    bound = ['G']; rail.refreshShortcuts(); press();
    expect(tactics.dataset.shortcut).toBe('G'); expect(click).not.toHaveBeenCalled();
    press(document.body, { code: 'KeyG', key: 'g', shiftKey: false }); expect(click).toHaveBeenCalledOnce(); click.mockClear();
    bound = []; rail.refreshShortcuts(); press(); expect(tactics.hasAttribute('aria-keyshortcuts')).toBe(false);
    bound = undefined; rail.refreshShortcuts();
    expect(click).not.toHaveBeenCalled();
    press(); expect(click).toHaveBeenCalledOnce(); expect(document.activeElement).not.toBe(tactics);
    rail.dispose(); press(); expect(click).toHaveBeenCalledOnce();
  });
});
