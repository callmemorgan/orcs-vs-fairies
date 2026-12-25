import { displayBinding, type ControlProfiles } from '../game/Controls';
import { mountToolRail } from './ToolRail';
import './session-tools.css';

/** What the start screen offers besides a skirmish. The names match the launchers that replace them. */
const DESTINATIONS = [
  'Missions and realms', 'Online', 'Competitions', 'Tournaments',
  'Map and scenario editor', 'Community packages', 'Cosmetics',
  'Saves', 'Replay', 'Controls', 'Display settings', 'Sound settings', 'Report a bug',
];

/**
 * Shows the sidebar at once with stand-ins for its launchers. A click before the tools have
 * arrived waits for them and then opens the right one.
 */
export function mountMenuSidebar(root: HTMLElement, controls: ControlProfiles, loadTools: () => Promise<unknown>) {
  const host = document.createElement('section'), toolbar = document.createElement('nav');
  host.className = 'session-tools';
  toolbar.className = 'session-toolbar';
  toolbar.setAttribute('aria-label', 'Session tools');
  for (const name of DESTINATIONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.addEventListener('click', () => void open(button));
    toolbar.append(button);
  }
  host.append(toolbar);
  root.append(host);
  const rail = mountToolRail(toolbar, action => controls.bindingsFor(action).map(displayBinding));
  let wanted: string | undefined;

  const launcher = (name: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('.session-toolbar button')).find(button => button.textContent === name);

  /** Only the latest choice opens. */
  async function open(button: HTMLButtonElement) {
    const name = wanted = button.textContent!;
    button.setAttribute('aria-busy', 'true');
    try {
      await loadTools();
      if (wanted === name) launcher(name)?.click();
    } catch { /* The loader has already reported it. */ } finally {
      button.removeAttribute('aria-busy');
    }
  }

  return {
    /** Call right after the real launchers are in the page. Focus moves to the one that takes over. */
    replace() {
      const focused = toolbar.contains(document.activeElement) ? document.activeElement!.textContent! : undefined;
      rail.dispose();
      host.remove();
      if (focused) launcher(focused)?.focus();
    },
  };
}
