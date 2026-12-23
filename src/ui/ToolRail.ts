import { iconMask, MORE_ICON, TOOL_CATALOG, TOOL_GROUP_LABELS, UNKNOWN_TOOL } from './toolCatalog';
import type { ToolGroup } from './toolCatalog';
import './tool-rail.css';

const order = Object.keys(TOOL_CATALOG);
const nameOf = (button: Element) => button.textContent?.trim() ?? '';
const rank = (button: Element) => { const index = order.indexOf(nameOf(button)); return index < 0 ? order.length : index; };

/**
 * Sorts every launcher that panels append to the shared toolbar into named groups.
 * The start screen shows the groups as a sidebar. A match shows an icon rail, with
 * destinations that leave the battlefield behind the "More tools" button.
 * A control profile that binds a rail shortcut to a game action takes priority.
 */
export function mountToolRail(toolbar: HTMLElement, isBoundByPlayer: (shortcut: string) => boolean = () => false) {
  const document = toolbar.ownerDocument;
  const groups = {} as Record<ToolGroup, HTMLElement>;
  for (const id of Object.keys(TOOL_GROUP_LABELS) as ToolGroup[]) {
    const group = document.createElement('div'), title = document.createElement('span');
    group.className = 'tool-group'; group.dataset.toolGroup = id;
    group.setAttribute('role', 'group'); group.setAttribute('aria-label', TOOL_GROUP_LABELS[id]);
    title.className = 'tool-group-title'; title.setAttribute('aria-hidden', 'true'); title.textContent = TOOL_GROUP_LABELS[id];
    group.append(title); groups[id] = group;
  }
  const destinations = document.createElement('div'); destinations.className = 'tool-destinations'; destinations.id = 'tool-destinations';
  destinations.append(groups.play, groups.workshop);
  const more = document.createElement('button'); more.type = 'button'; more.className = 'tool-more'; more.textContent = 'More tools';
  more.dataset.tool = 'More tools'; more.style.setProperty('--tool-icon', iconMask(MORE_ICON));
  more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', destinations.id);

  let inMatch: boolean | undefined;
  function setOpen(open: boolean) { toolbar.classList.toggle('tools-open', open); more.setAttribute('aria-expanded', String(open)); }
  function adopt(button: HTMLElement) {
    const name = nameOf(button), entry = TOOL_CATALOG[name] ?? UNKNOWN_TOOL, group = groups[entry.group];
    button.dataset.tool = name; button.style.setProperty('--tool-icon', iconMask(entry.icon));
    if (entry.shortcut) { button.dataset.shortcut = entry.shortcut; button.setAttribute('aria-keyshortcuts', entry.shortcut); }
    const next = Array.from(group.querySelectorAll('button')).find(other => other !== button && rank(other) > rank(button));
    group.insertBefore(button, next ?? null);
  }
  /** Panels may mount late, so new launchers are picked up whenever they arrive. */
  function collect() {
    for (const button of Array.from(toolbar.querySelectorAll<HTMLElement>('button:not([data-tool])'))) adopt(button);
  }
  function setInMatch(value: boolean) {
    if (inMatch === value) return;
    inMatch = value; setOpen(false);
    // DOM order follows what the player sees, which keeps Tab order and layout in step.
    if (value) toolbar.append(groups.match, groups.session, more, destinations);
    else toolbar.append(destinations, groups.match, groups.session, more);
  }

  const onMore = () => setOpen(!toolbar.classList.contains('tools-open'));
  const onToolbarKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !toolbar.classList.contains('tools-open')) return;
    event.preventDefault(); event.stopPropagation(); setOpen(false); more.focus();
  };
  // The menu stays open under a dialog it launched, so focus can return to the launcher.
  const onPointer = (event: Event) => { if ((event.target as Element | null)?.closest?.('.war-shell')) setOpen(false); };
  const onShortcut = (event: KeyboardEvent) => {
    if (!inMatch || !event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.repeat || event.defaultPrevented) return;
    if ((event.target as Element | null)?.closest?.('input,textarea,select,[contenteditable],[role="dialog"]')) return;
    const button = Array.from(toolbar.querySelectorAll<HTMLButtonElement>('[data-shortcut]')).find(item => item.dataset.shortcut === `Shift+${event.code.replace('Key', '')}`);
    if (!button || button.disabled || button.hidden || toolbar.getClientRects().length === 0 || getComputedStyle(toolbar).visibility === 'hidden') return;
    const modal = Array.from(document.querySelectorAll('[aria-modal="true"],dialog[open]')).some(dialog => !dialog.closest('[hidden]') && (dialog as HTMLElement).getClientRects().length > 0);
    if (modal) return;
    if (isBoundByPlayer(button.dataset.shortcut!)) return;
    // Focus stays where it was, so Space and the other battlefield keys keep working afterwards.
    event.preventDefault(); button.click();
  };
  more.addEventListener('click', onMore); toolbar.addEventListener('keydown', onToolbarKey);
  document.addEventListener('pointerdown', onPointer, true); document.addEventListener('keydown', onShortcut);
  const observer = new MutationObserver(collect); observer.observe(toolbar, { childList: true, subtree: true });
  setInMatch(false); collect();
  return {
    setInMatch,
    dispose() { observer.disconnect(); document.removeEventListener('pointerdown', onPointer, true); document.removeEventListener('keydown', onShortcut); },
  };
}
