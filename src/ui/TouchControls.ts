import type { ControlAction } from '../game/Controls';
import type GameScene from '../game/GameScene';
import { GUIDE_STORAGE_KEY } from './FirstMatchGuide';
import { iconMask } from './toolCatalog';
import { onInputChange, touchInput } from './touch-mode';
import './touch.css';

export const TOUCH_HELP_KEY = 'orcs-vs-fairies/touch-help/v1';
/** Longer than a tap, and a little longer than the hold that starts a selection box. */
const EXPLAIN_MS = 420, MAP_ORDER_MS = 480, GROUPS = ['1', '2', '3', '4', '5'];

export interface TouchControlsOptions {
  root: HTMLElement;
  /** Tools of the match rail. Touch shows them as a named list behind the Menu button. */
  toolbar: HTMLElement;
  scene: () => GameScene | undefined;
  /** Whether the battle on screen can be paused. */
  canPause: () => boolean;
  notice: (text: string) => void;
  /** Shows the tooltip of an element, if it has one. */
  explain: (element: Element) => boolean;
  hideTooltip: () => void;
  /** Pauses the battle while one of these dialogs is open. */
  onDialog: (name: 'touch-help' | 'touch-leave', open: boolean) => void;
  storage?: Storage | null;
}

const ICONS = {
  box: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9l6 2.5-2.6 1-1 2.6z',
  add: 'M12 5v14M5 12h14',
  army: 'M5 19L16 6l3-1-1 3L7 21M19 19L8 6 5 5l1 3 11 13M4 15l5 5M20 15l-5 5',
  idle: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M12 8v4.5l3 2',
  groups: 'M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z',
  attack: 'M4 20l5-5M7 12l5 5M10 14L19 5h1v1l-9 9',
  hold: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z',
  clear: 'M6 6l12 12M18 6L6 18',
  menu: 'M5 7h14M5 12h14M5 17h14',
  panels: 'M4 5h16v14H4zM4 14h16M9 14v5M15 14v5',
  tools: 'M8 9l4 4 4-4',
} as const;
type Icon = keyof typeof ICONS;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
function button(icon: Icon | null, label: string, title: string, help: string, run: () => void): HTMLButtonElement {
  const node = make('button', 'touch-button', label);
  node.type = 'button';
  if (icon) node.style.setProperty('--touch-icon', iconMask(ICONS[icon])); else node.classList.add('plain');
  node.setAttribute('aria-label', title);
  node.dataset.tooltip = `<h3>${title}</h3><p>${help}</p>`;
  node.addEventListener('click', run);
  return node;
}
const show = (node: HTMLElement, visible: boolean) => { if (node.hidden === visible) node.hidden = !visible; };
const press = (node: HTMLElement, pressed: boolean) => { if (node.getAttribute('aria-pressed') !== String(pressed)) node.setAttribute('aria-pressed', String(pressed)); };
const write = (node: HTMLElement, text: string) => { if (node.textContent !== text) node.textContent = text; };

/**
 * Everything the interface adds while a finger is in use: the strip above the console, the
 * confirmation bar for placing and aiming, the menu that replaces the tool rail, and tooltips
 * on a long press. `touch.css` lays the page out from the same `<html data-input>` mark.
 */
export function mountTouchControls(options: TouchControlsOptions) {
  const { root, scene, notice } = options, stop = new AbortController(), signal = stop.signal;
  let storage = options.storage;
  if (storage === undefined) try { storage = localStorage; } catch { storage = null; }
  const hud = root.querySelector<HTMLElement>('.war-hud')!, console_ = root.querySelector<HTMLElement>('.tactical-bar')!, bar = root.querySelector<HTMLElement>('.resource-bar')!;
  const run = (action: ControlAction) => () => { scene()?.runControl(action); update(); };

  // The strip
  const strip = make('section', 'touch-strip'); strip.setAttribute('aria-label', 'Touch commands');
  const keys = make('div', 'touch-keys'), tasks = make('div', 'touch-task'); tasks.hidden = true;
  const box = button('box', 'Box', 'Select an area', 'Then drag one finger across your units. Holding a finger still before the drag does the same.', () => { const touch = scene()?.touch; if (touch) touch.selecting = !touch.selecting; update(); });
  const add = button('add', 'Add', 'Add and queue', 'While this is on, taps add units to the selection, and orders wait for the ones before them.', () => { touchInput.adding = !touchInput.adding; update(); });
  const army = button('army', 'Army', 'Select your army', 'Selects every soldier. Tap twice to look at them.', run('selectArmy'));
  const idle = button('idle', 'Idle', 'Next idle worker', 'Finds a worker with nothing to do.', run('selectIdleWorker'));
  const groups = button('groups', 'Groups', 'Control groups', 'Saves the selection under a number and brings it back later.', () => { drawer.hidden = !drawer.hidden; update(); });
  const attack = button('attack', 'Attack', 'Attack move', 'Then tap the ground or the small map. Your troops fight whatever they meet on the way.', run('attackMove'));
  const hold = button('hold', 'Hold', 'Hold position', 'Troops attack what comes into range and do not chase.', run('hold'));
  const clear = button('clear', 'Clear', 'Clear the selection', 'Lets go of everything you have selected.', () => { scene()?.clearSelection(); update(); });
  keys.append(box, add, army, idle, groups, attack, hold, clear);
  const taskText = make('span', 'touch-task-text'); taskText.setAttribute('role', 'status');
  const confirm = button(null, 'Build here', 'Confirm the place', 'Drag the outline first if it should stand somewhere else.', () => { scene()?.touch?.confirm(); update(); });
  confirm.classList.add('confirm');
  const more = button(null, 'Add line', 'Build and draw another line', 'Orders this wall. The next one starts where it ends.', () => { scene()?.touch?.confirm(true); update(); });
  const cancel = button(null, 'Cancel', 'Cancel', 'Leaves everything as it was.', run('cancel'));
  tasks.append(taskText, confirm, more, cancel);

  // Control groups
  const drawer = make('div', 'touch-groups'); drawer.hidden = true; drawer.setAttribute('role', 'group'); drawer.setAttribute('aria-label', 'Control groups');
  const slots = GROUPS.map(key => {
    const recall = button(null, key, `Group ${key}`, 'Tap to select this group, and twice to look at it.', () => { scene()?.runControl(`groupRecall${key}` as ControlAction); update(); });
    const save = button(null, 'Save', `Save group ${key}`, 'Puts the current selection into this group.', () => { scene()?.runControl(`groupAssign${key}` as ControlAction); drawer.hidden = true; update(); });
    recall.classList.add('recall');
    const slot = make('div', 'touch-group'); slot.append(recall, save); drawer.append(slot);
    return { key, recall, save };
  });
  strip.append(drawer, tasks, keys);
  console_.prepend(strip);

  // Resource bar
  const panels = button('panels', 'Panels', 'Show or hide the panels', 'Hides the console and the coach to show more of the battlefield.', () => { root.classList.toggle('touch-bare'); update(); });
  const menu = button('menu', 'Menu', 'Menu', 'Saves, tools and settings.', () => openMenu(!root.classList.contains('touch-menu')));
  for (const node of [panels, menu]) node.classList.add('touch-only', 'small-button');
  bar.append(panels, menu);

  // The menu borrows the tool rail. Its own entries stand in for the resource bar buttons that no longer fit.
  const extras = make('div', 'tool-group touch-extras'); extras.setAttribute('role', 'group'); extras.setAttribute('aria-label', 'Battle');
  const extra = (label: string, act: () => void) => {
    const node = make('button', '', label); node.type = 'button'; node.dataset.tool = label; node.addEventListener('click', act); extras.append(node); return node;
  };
  const press_ = (selector: string) => () => root.querySelector<HTMLButtonElement>(selector)?.click();
  const sound = extra('Mute sound', press_('#sound-button'));
  extra('Display', press_('#display-button'));
  const full = extra('Full screen', () => void toggleFullScreen());
  extra('Home', run('centerHQ'));
  extra('Last alert', run('lastAlert'));
  extra('Touch help', () => openHelp());
  extra('Leave battle', () => askToLeave());
  options.toolbar.prepend(extras);
  full.hidden = !document.fullscreenEnabled;
  function openMenu(open: boolean) { root.classList.toggle('touch-menu', open); menu.setAttribute('aria-expanded', String(open)); if (open) options.hideTooltip(); }
  options.toolbar.addEventListener('click', event => { if ((event.target as Element).closest('button')) openMenu(false); }, { signal });
  document.addEventListener('pointerdown', event => {
    const target = event.target as Element | null;
    if (!target?.closest?.('.session-toolbar') && !menu.contains(target)) openMenu(false);
    if (!target?.closest?.('.touch-strip')) drawer.hidden = true;
  }, { capture: true, signal });
  async function toggleFullScreen() {
    try {
      if (document.fullscreenElement) { await document.exitFullscreen(); return; }
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await (screen.orientation as ScreenOrientation & { lock?(to: string): Promise<void> }).lock?.('landscape');
    } catch { /* Tablets often refuse to lock the orientation. The page fills the screen all the same. */ }
  }

  // The coach folds to its title, so a phone keeps its battlefield.
  const foldCoach = (event: Event) => {
    if (!touchInput.active || !(event.target as Element).closest?.('.practice-coach h3')) return;
    root.classList.toggle('coach-folded');
  };
  root.addEventListener('click', foldCoach, { capture: true, signal });

  // Help
  const help = document.createElement('dialog'); help.className = 'touch-help'; help.setAttribute('aria-labelledby', 'touch-help-title');
  help.innerHTML = `<h2 id="touch-help-title">Playing by touch</h2>
    <dl><div><dt>Drag</dt><dd>Move the view</dd></div><div><dt>Pinch</dt><dd>Zoom in and out</dd></div>
    <div><dt>Tap a unit</dt><dd>Select it. Tap twice for all of its kind.</dd></div><div><dt>Tap the ground or a target</dt><dd>Move, gather, repair or attack</dd></div>
    <div><dt>Hold, then drag</dt><dd>Select everyone in a box</dd></div><div><dt>Hold a button</dt><dd>Read what it does and costs</dd></div></dl>
    <button type="button" class="primary">To battle</button>`;
  help.querySelector('button')!.addEventListener('click', () => help.close());
  help.addEventListener('close', () => { try { storage?.setItem(TOUCH_HELP_KEY, 'seen'); } catch { /* Shown again next time. */ } options.onDialog('touch-help', false); });
  const turn = make('div', 'touch-turn'); turn.innerHTML = '<div><i></i><strong>Turn your phone sideways</strong><p>The battlefield needs the width.</p></div>';
  // The menu's buttons are close together, and a battle cannot be brought back.
  const leaving = document.createElement('dialog'); leaving.className = 'touch-help touch-leave'; leaving.setAttribute('aria-labelledby', 'touch-leave-title');
  leaving.innerHTML = '<h2 id="touch-leave-title">Leave this battle?</h2><p></p><footer><button type="button" class="primary" autofocus>Stay</button><button type="button" class="small-button">Leave</button></footer>';
  const [stay, leave] = Array.from(leaving.querySelectorAll('button'));
  stay.addEventListener('click', () => leaving.close());
  leave.addEventListener('click', () => { leaving.close(); press_('#restart-button')(); });
  leaving.addEventListener('close', () => options.onDialog('touch-leave', false));
  function askToLeave() {
    const battle = scene();
    if (!battle || leaving.open) return;
    if (battle.readOnly || battle.state.winner !== null || battle.state.draw || battle.state.eliminated[battle.viewSide]) { press_('#restart-button')(); return; }
    leaving.querySelector('p')!.textContent = options.canPause() ? 'You can go on with it later only from a save.' : 'The match goes on without you. Join it again from Online.';
    options.onDialog('touch-leave', true); leaving.showModal();
  }
  root.append(help, leaving, turn);
  function openHelp() { if (help.open || !scene()) return; options.onDialog('touch-help', true); help.showModal(); }
  function stored(key: string) { try { return !!storage?.getItem(key); } catch { return true; } }

  // A phone held upright pauses the battle behind the note.
  const upright = typeof matchMedia === 'function' ? matchMedia('(orientation: portrait) and (max-width: 600px)') : undefined;
  const pauseUpright = () => { const battle = scene(); if (upright?.matches && touchInput.active && battle && !battle.paused && options.canPause()) battle.togglePause(); };
  upright?.addEventListener?.('change', pauseUpright, { signal });

  // Long press: tooltips on the interface, and orders on the small map.
  let explainTimer: ReturnType<typeof setTimeout> | undefined, from: { x: number; y: number; id: number } | undefined, swallow = false;
  const release = () => { clearTimeout(explainTimer); from = undefined; };
  const isTouch = (event: PointerEvent) => event.pointerType === 'touch' || event.pointerType === 'pen';
  // It listens on the way down, because panels keep presses to themselves and the small map uses up a waiting order.
  root.addEventListener('pointerdown', event => {
    release(); swallow = false;
    if (!isTouch(event) || !(event.target instanceof Element) || event.target.closest('#game-canvas,input,select,textarea')) return;
    const target = event.target, map = target.closest<HTMLCanvasElement>('#minimap'), subject = target.closest<HTMLElement>('[data-tooltip],[title]');
    if (!map && !subject || map && scene()?.touchTask) return;
    from = { x: event.clientX, y: event.clientY, id: event.pointerId };
    // A busy frame can hold back the lifted finger. It goes first if it is already waiting.
    const later = (act: () => void) => { explainTimer = setTimeout(() => { explainTimer = setTimeout(act, 16); }, map ? MAP_ORDER_MS : EXPLAIN_MS); };
    later(() => {
      if (map) { orderOnMap(map); return; }
      if (options.explain(target)) { swallow = true; return; }
      const title = subject!.closest<HTMLElement>('[title]')?.title;
      if (title) { swallow = true; notice(title); }
    });
  }, { signal, capture: true });
  function orderOnMap(map: HTMLCanvasElement) {
    const battle = scene(), rect = map.getBoundingClientRect();
    if (!battle || !from || !rect.width) return;
    const x = (from.x - rect.left) / rect.width * battle.state.width, y = (from.y - rect.top) / rect.height * battle.state.height;
    if (battle.orderOnMap(x, y, true, touchInput.adding)) notice('Selection sent to this place.');
  }
  window.addEventListener('pointermove', event => { if (from && event.pointerId === from.id && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) release(); }, { signal, passive: true });
  for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, release, { signal });
  // The finger that asked for an explanation did not mean to press the button.
  root.addEventListener('click', event => { if (!swallow) return; swallow = false; event.preventDefault(); event.stopPropagation(); }, { signal, capture: true });
  // Browsers make no click while another finger is on the glass. Players steer with one thumb and press with the other.
  const presses = new Map<number, { node: HTMLElement; x: number; y: number; shared: boolean }>(), touching = new Set<number>();
  let clicked: EventTarget | null = null;
  window.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'touch') return;
    touching.add(event.pointerId);
    const node = (event.target as Element | null)?.closest?.<HTMLElement>('.war-hud button');
    if (node) presses.set(event.pointerId, { node, x: event.clientX, y: event.clientY, shared: false });
    if (touching.size > 1) for (const press of presses.values()) press.shared = true;
  }, { signal, capture: true });
  window.addEventListener('click', event => { clicked = (event.target as Element | null)?.closest?.('button') ?? null; }, { signal, capture: true });
  for (const type of ['pointerup', 'pointercancel'] as const) window.addEventListener(type, event => {
    const press = presses.get(event.pointerId); touching.delete(event.pointerId); presses.delete(event.pointerId);
    if (type !== 'pointerup' || !press?.shared || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 14) return;
    clicked = null;
    // A browser that does send the click sends it first.
    setTimeout(() => { if (clicked !== press.node && press.node.isConnected) press.node.click(); }, 30);
  }, { signal, capture: true });
  root.addEventListener('contextmenu', event => { if (touchInput.active && !(event.target as Element).closest('input,textarea')) event.preventDefault(); }, { signal });

  /** Text only the scene can judge, so it is read again on every update. */
  function updateTask(battle: GameScene) {
    const task = battle.touchTask, outline = battle.touch?.outline;
    show(tasks, !!task); show(keys, !task);
    if (task) drawer.hidden = true;
    if (console_.dataset.touchTask !== (task ?? '')) console_.dataset.touchTask = task ?? '';
    if (!task) return;
    write(taskText, task === 'attack' ? 'Tap where to attack, or the small map' : task === 'target' ? 'Tap a target' : outline?.line ? `Drag to draw. ${outline.line.replace('\n', '. ')}` : outline?.valid === false ? 'Not here. Drag the outline to open ground.' : 'Drag the outline to move it');
    show(confirm, task === 'place'); show(more, !!outline?.line);
    for (const node of [confirm, more]) if (node.getAttribute('aria-disabled') !== String(!outline?.valid)) node.setAttribute('aria-disabled', String(!outline?.valid));
  }

  let shownFor: GameScene | undefined, introduced = false;
  function update() {
    const battle = scene();
    if (!battle || hud.hidden) { openMenu(false); shownFor = undefined; return; }
    if (!touchInput.active) return;
    if (hud.inert || !battle.touch) return;
    if (shownFor !== battle) {
      shownFor = battle; touchInput.adding = false; introduced = stored(TOUCH_HELP_KEY) || battle.readOnly;
      root.classList.toggle('coach-folded', innerHeight < 600 && stored(GUIDE_STORAGE_KEY));
      pauseUpright();
    }
    if (!introduced && !battle.paused) { introduced = true; openHelp(); }
    updateTask(battle);
    const own = battle.selected.length > 0 && battle.canIssueCommands, units = own && battle.state.entities.some(entity => entity.kind === 'unit' && battle.selected.includes(entity.id));
    show(attack, units); show(hold, units); show(clear, battle.selected.length > 0);
    press(box, !!battle.touch.selecting); press(add, touchInput.adding);
    press(panels, root.classList.contains('touch-bare'));
    groups.setAttribute('aria-expanded', String(!drawer.hidden));
    const selection = battle.selected.length > 0; if (console_.classList.contains('nothing-selected') === selection) console_.classList.toggle('nothing-selected', !selection);
    if (!drawer.hidden) {
      const saved = battle.controlGroups();
      for (const slot of slots) {
        const count = saved[slot.key]?.length ?? 0;
        if (slot.recall.dataset.count !== String(count)) slot.recall.dataset.count = String(count);
        slot.recall.disabled = !count; slot.save.disabled = !battle.selected.length;
      }
    }
    write(sound, battle.muted ? 'Sound on' : 'Mute sound');
  }
  const stopListening = onInputChange(kind => { if (kind === 'mouse') { openMenu(false); drawer.hidden = true; options.hideTooltip(); if (scene()?.touch) scene()!.touch!.selecting = false; } update(); });
  return { update, openHelp, destroy() { stop.abort(); stopListening(); release(); strip.remove(); help.remove(); leaving.remove(); turn.remove(); extras.remove(); panels.remove(); menu.remove(); } };
}
