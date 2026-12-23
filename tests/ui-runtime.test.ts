// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { createGame } from '../src/core/simulation';
import { mountShell, type HudCallbacks } from '../src/ui/Hud';
import { createTooltip } from '../src/ui/Tooltip';
import { technologyTree } from '../src/ui/TechnologyTree';

const disposers: Array<() => void> = [];
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose());
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function mount() {
  const surface = () => ({
    fillRect: vi.fn(),
    clearRect: vi.fn(), putImageData: vi.fn(),
    createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    stroke: vi.fn(), fill: vi.fn(), rect: vi.fn(), arc: vi.fn(),
  });
  const ctx = surface(),
    tiles = surface();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return (this.id === 'minimap' ? ctx : tiles) as unknown as CanvasRenderingContext2D;
  });
  const root = document.createElement('div');
  document.body.append(root);
  const onStart = vi.fn(),
    shell = mountShell(root, onStart);
  disposers.push(shell.destroy);
  const s = createGame('orcs', 4127, 'fairies');
  const worker = s.entities.find((e) => e.side === 0 && e.role === 'worker')!;
  const hq = s.entities.find((e) => e.side === 0 && e.role === 'hq')!;
  const cb = {
    isMuted: () => false,
    groups: () => ({ '1': [worker.id] }),
    cameraCorners: () => [{ x: 0, y: 0 }],
    center: vi.fn(),
    build: vi.fn(),
    select: vi.fn(),
    cancelTrain: vi.fn(),
    pause: vi.fn(),
    restart: vi.fn(() => shell.showMenu()),
  } satisfies Partial<HudCallbacks>;
  const update = (ids: number[] = []) => shell.update(s, ids, cb as unknown as HudCallbacks);
  const el = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  shell.showGame();
  shell.ready();
  return { s, root, shell, el, cb, worker, hq, update, ctx, tiles, onStart };
}

it('keeps focus, text nodes and scroll positions across steady ticks and updates only changed slots', () => {
  const { s, el, worker, hq, update, cb } = mount();
  const extra = s.entities.find((e) => e.side === 0 && e.role === 'melee')!;
  hq.queue = ['worker'];
  const ids = [hq.id, worker.id];
  update(ids);
  const roster = el('#selection-roster'),
    queue = el('#production-queue');
  const portrait = el('.roster-unit'),
    slot = el('.queue-item'),
    action = el('.action-button'),
    group = el('.group-shortcut');
  slot.focus();
  roster.scrollLeft = 17;
  queue.scrollLeft = 9;
  const observer = new MutationObserver(() => {});
  observer.observe(el('.war-hud'), { subtree: true, childList: true, attributes: true, characterData: true });
  for (let i = 0; i < 10; i++) update(ids);
  expect(observer.takeRecords().map((record) => [record.type, record.attributeName])).toEqual([]);
  observer.disconnect();
  expect(document.activeElement).toBe(slot);
  expect(roster.scrollLeft).toBe(17);
  expect(queue.scrollLeft).toBe(9);
  expect(el('.action-button')).toBe(action);
  hq.queue.push('worker');
  worker.hp--;
  hq.trainProgress = 0.5;
  update([...ids, extra.id]);
  expect(el('.queue-item')).toBe(slot);
  expect(el('.roster-unit')).toBe(portrait);
  expect(el('.group-shortcut')).toBe(group);
  expect(slot.querySelector('i')!.style.width).toBe('50%');
  slot.click();
  expect(cb.cancelTrain).toHaveBeenCalledWith(hq.id, 0, JSON.stringify(hq.queue));
  portrait.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
  expect(cb.select.mock.lastCall?.[0]).not.toContain(Number(portrait.dataset.id));
  expect(cb.select.mock.lastCall?.[0]).toContain(extra.id);
  update([worker.id]);
  const stat = el('#selection-stats b'),
    status = el('#selection-status').firstChild;
  update([worker.id]);
  expect(el('#selection-stats b')).toBe(stat);
  expect(el('#selection-status').firstChild).toBe(status);
});

it('repaints terrain and fog only where they change, and refreshes a frozen map when the camera moves', () => {
  const { s, update, ctx, tiles, cb, el, shell } = mount();
  update();
  // The whole map starts dark. Tiles in sight are cleared and remembered ones are shaded.
  expect(tiles.fillRect.mock.calls[0]).toEqual([0, 0, s.width, s.height]);
  expect(tiles.clearRect).toHaveBeenCalledTimes(s.explored[0].size);
  expect(ctx.drawImage).toHaveBeenCalledTimes(1);
  const painted = tiles.putImageData.mock.calls.length;
  tiles.fillRect.mockClear(); tiles.clearRect.mockClear();
  update();
  expect(tiles.fillRect).not.toHaveBeenCalled();
  const tile = [...s.visible[0]][0];
  s.visible[0].delete(tile);
  update();
  expect(tiles.clearRect.mock.calls).toEqual([[tile % s.width, Math.floor(tile / s.width), 1, 1]]);
  expect(tiles.fillRect.mock.calls).toEqual([[tile % s.width, Math.floor(tile / s.width), 1, 1]]);
  expect(tiles.putImageData).toHaveBeenCalledTimes(painted);
  // A change hidden in the fog waits until the tile is seen again.
  s.terrain[tile] = s.terrain[tile] === 'water' ? 'grass' : 'water'; s.tick++;
  update();
  expect(tiles.putImageData).toHaveBeenCalledTimes(painted);
  s.visible[0].add(tile);
  update();
  expect(tiles.putImageData).toHaveBeenCalledTimes(painted + 1);
  el('#pause-button').click();
  ctx.drawImage.mockClear();
  cb.cameraCorners = () => [{ x: 3, y: 2 }];
  update();
  expect(ctx.drawImage).toHaveBeenCalledTimes(1);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  cb.cameraCorners = () => [{ x: 4, y: 2 }];
  update();
  expect(ctx.drawImage).toHaveBeenCalledTimes(1);
  vi.restoreAllMocks();
  shell.showGame('undead');
  tiles.fillRect.mockClear();
  const next = createGame('undead', 9, 'fairies', { mapSize: 'small' });
  shell.update(next, [], cb as unknown as HudCallbacks);
  expect(tiles.fillRect.mock.calls[0]).toEqual([0, 0, next.width, next.height]);
});

it('reports the result with statistics and offers a rematch, the replay and the analysis', () => {
  const { s, root, el, cb, update } = mount();
  const rematch = vi.fn(), watchReplay = vi.fn(), openAnalysis = vi.fn();
  Object.assign(cb, {
    rematch: () => rematch, watchReplay: () => watchReplay, openAnalysis,
    matchResult: () => [{ side: 0, name: 'Ironclad', own: true, gathered: 1200, mostUnits: 14, losses: 3, buildingsLost: 1, technologies: 2 }],
  });
  s.time = 754; s.winner = 0; s.winningTeam = s.teams[0];
  update();
  expect(el('.game-overlay').hidden).toBe(false);
  expect(el('.overlay-card').dataset.result).toBe('victory');
  expect(el('#overlay-duration').textContent).toBe('Battle time 12:34');
  expect(el('#overlay-stats tbody tr').textContent).toBe('Ironclad (you)1,20014312');
  expect(document.activeElement).toBe(el('#overlay-rematch'));
  for (const id of ['rematch', 'replay', 'analysis']) el(`#overlay-${id}`).click();
  for (const run of [rematch, watchReplay, openAnalysis]) expect(run).toHaveBeenCalledOnce();
  el('#overlay-restart').click();
  expect(cb.restart).toHaveBeenCalledOnce();
  expect(root.querySelector<HTMLElement>('.overlay-card')!.dataset.result).toBeUndefined();
  expect(el('#overlay-rematch').hidden).toBe(true);
});

it('pans from pointer down through a captured drag, clamps edges, and stops on cancel', () => {
  const { s, cb, el, update } = mount();
  update();
  const map = el<HTMLCanvasElement>('#minimap');
  vi.spyOn(map, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 200, 200));
  const capture = vi.fn(),
    release = vi.fn();
  Object.assign(map, {
    setPointerCapture: capture,
    hasPointerCapture: () => true,
    releasePointerCapture: release,
  });
  const pointer = (type: string, x: number, y: number, id: number, button = 0) =>
    map.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: id, button }));
  pointer('pointerdown', 110, 60, 7, 2);
  expect(cb.center).not.toHaveBeenCalled();
  pointer('pointerdown', 110, 60, 7);
  expect(capture).toHaveBeenCalledWith(7);
  expect(cb.center).toHaveBeenLastCalledWith(s.width / 2, s.height / 4);
  pointer('pointermove', 20, 20, 8);
  expect(cb.center).toHaveBeenCalledTimes(1);
  pointer('pointermove', 400, -10, 7);
  expect(cb.center).toHaveBeenLastCalledWith(s.width, 0);
  pointer('pointercancel', 0, 0, 7);
  expect(release).toHaveBeenCalledWith(7);
  pointer('pointermove', 50, 50, 7);
  expect(cb.center).toHaveBeenCalledTimes(2);
  map.dispatchEvent(new MouseEvent('click', { clientX: 60, clientY: 110 }));
  expect(cb.center).toHaveBeenLastCalledWith(s.width / 4, s.height / 2);
});

it('resets the overlay, menu, command category, research dialog and saved groups for another match', () => {
  const { s, el, root, shell, worker, update, cb } = mount();
  update([worker.id]);
  el('[data-mode="orders"]').click();
  shell.notice('Old match');
  el('#technology-button').click();
  const dialog = el<HTMLDialogElement>('dialog');
  expect(dialog.open).toBe(true);
  s.winner = 1;
  update([worker.id]);
  expect(dialog.open).toBe(false);
  expect(el('#overlay-title').textContent).toBe('Defeat');
  expect(document.activeElement).toBe(el('#overlay-restart'));
  el('#overlay-restart').click();
  expect(cb.restart).toHaveBeenCalledOnce();
  expect(root.dataset.uiFaction).toBeUndefined();
  expect(el('.notice').hidden).toBe(true);
  shell.showGame('undead');
  expect(el('#selection-name').textContent).toBe('Your command awaits');
  expect(el('#action-buttons').children).toHaveLength(0);
  el('#technology-button').click();
  expect(dialog.open).toBe(false);
  shell.ready();
  s.winner = null;
  s.players[0].faction = 'undead';
  update([worker.id]);
  expect(root.dataset.uiFaction).toBe('undead');
  expect(el('.group-shortcut')).not.toBeNull();
  expect(el('[data-mode="build"]').getAttribute('aria-pressed')).toBe('true');
  el('#pause-button').click();
  expect(el('.game-overlay').hidden).toBe(false);
  shell.showGame();
  update([worker.id]);
  expect(el('.game-overlay').hidden).toBe(true);
  expect(el('#pause-button').textContent).toBe('Pause');
});

it('blocks action slots while loading and accepts them after ready',()=>{
  const {shell,worker,cb,update}=mount();
  shell.showGame();
  update([worker.id]);
  shell.activateActionSlot(1);
  expect(cb.build).not.toHaveBeenCalled();
  shell.ready();
  shell.activateActionSlot(1);
  expect(cb.build).toHaveBeenCalledOnce();
});

it('rejects empty, fractional and out-of-range seeds and clears the validation error after editing', () => {
  const { el, shell, onStart } = mount();
  shell.showMenu();
  const input = el<HTMLInputElement>('#map-seed'),
    begin = el('.begin-match');
  for (const value of ['', '-1', '1.5', '4294967296']) {
    input.value = value;
    begin.click();
    expect(input.validity.customError).toBe(true);
  }
  expect(onStart).not.toHaveBeenCalled();
  for (const seed of [0, 4294967295]) {
    input.value = String(seed);
    input.dispatchEvent(new Event('input'));
    expect(input.validity.customError).toBe(false);
    begin.click();
    expect(onStart).toHaveBeenLastCalledWith('orcs', 'fairies', 'medium', seed);
  }
});

it('waits for the pointer to move before explaining a button that appeared under it', () => {
  const root = document.createElement('div');
  document.body.append(root);
  root.innerHTML = '<canvas></canvas><button data-tooltip="<p>Halt</p>">Halt</button>';
  const [canvas, button] = Array.from(root.children);
  const tooltip = createTooltip(root), tip = root.querySelector<HTMLElement>('[role=tooltip]')!;
  disposers.push(tooltip.destroy);
  const send = (target: Element, type: string, clientX: number) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, clientY: 40 }));
  send(canvas, 'pointermove', 30);
  // A hotkey selects a unit, and its orders appear below the pointer.
  send(button, 'pointerover', 30);
  tooltip.refresh();
  expect(tip.hidden).toBe(true);
  send(button, 'pointermove', 30);
  expect(tip.hidden).toBe(true);
  send(button, 'pointermove', 31);
  expect(tip.textContent).toBe('Halt');
  // A click dismisses it until the pointer leaves and comes back.
  send(button, 'pointerdown', 31);
  send(button, 'pointermove', 32);
  expect(tip.hidden).toBe(true);
  send(canvas, 'pointerover', 60);
  send(button, 'pointerover', 33);
  expect(tip.hidden).toBe(false);
});

it('keeps explaining an order when its panel is rebuilt under a resting pointer', () => {
  const root = document.createElement('div');
  document.body.append(root);
  root.innerHTML = '<canvas></canvas><button data-tooltip="<h3>Halt</h3><p>Ready</p>">Halt</button>';
  const [canvas, button] = Array.from(root.children) as HTMLElement[];
  const tooltip = createTooltip(root), tip = root.querySelector<HTMLElement>('[role=tooltip]')!;
  disposers.push(tooltip.destroy);
  const send = (target: Element, type: string, clientX: number, relatedTarget?: Element) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, clientY: 40, relatedTarget }));
  const rebuild = (markup: string) => { const next = document.createElement('button'); next.dataset.tooltip = markup; root.querySelector('button')!.replaceWith(next); tooltip.refresh(); send(next, 'pointerover', 30); return next; };
  send(button, 'pointerover', 30);
  expect(tip.hidden).toBe(false);
  // A selected unit falls, and the panel writes its buttons again.
  rebuild('<h3>Halt</h3><p>Wait</p>');
  expect(tip.hidden).toBe(false);
  expect(tip.textContent).toBe('HaltWait');
  // Another order in the same place has to wait for the pointer.
  const other = rebuild('<h3>War Cry</h3>');
  expect(tip.hidden).toBe(true);
  // So does one that covers an element which is still there.
  send(canvas, 'pointerover', 50);
  send(canvas, 'pointerout', 50, other);
  send(other, 'pointerover', 50);
  expect(tip.hidden).toBe(true);
  send(other, 'pointermove', 51);
  expect(tip.textContent).toBe('War Cry');
});

it('keeps tooltip ownership, placement and content in sync across focus, hover and removal', () => {
  const root = document.createElement('div');
  document.body.append(root);
  root.innerHTML =
    '<button aria-describedby="help" data-tooltip="<p>First</p>">First</button><button data-tooltip="<p>Second</p>">Second</button>';
  const [first, second] = Array.from(root.querySelectorAll('button'));
  const tooltip = createTooltip(root);
  disposers.push(tooltip.destroy);
  const tip = root.querySelector<HTMLElement>('[role=tooltip]')!;
  Object.defineProperties(tip, { offsetWidth: { value: 300 }, offsetHeight: { value: 2000 } });
  vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(window.innerWidth, 0, 10, 10));
  first.focus();
  expect(first.getAttribute('aria-describedby')).toBe('help command-tooltip');
  expect(tip.style.left).toBe(window.innerWidth - 312 + 'px');
  expect(tip.style.top).toBe('12px');
  const child = tip.firstChild;
  tooltip.refresh();
  expect(tip.firstChild).toBe(child);
  second.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  expect(first.getAttribute('aria-describedby')).toBe('help');
  expect(tip.textContent).toBe('Second');
  second.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
  expect(tip.textContent).toBe('First');
  first.dataset.tooltip = '<p>Updated</p>';
  tooltip.refresh();
  expect(tip.textContent).toBe('Updated');
  first.style.display = 'none';
  tooltip.refresh();
  expect(tip.hidden).toBe(true);
  first.style.display = '';
  first.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, clientX: 5 }));
  expect(tip.hidden).toBe(false);
  first.disabled = true;
  tooltip.refresh();
  expect(tip.hidden).toBe(true);
  second.focus();
  second.remove();
  tooltip.refresh();
  expect(tip.hidden).toBe(true);
  first.disabled = false;
  first.focus();
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(tip.hidden).toBe(true);
  expect(first.getAttribute('aria-describedby')).toBe('help');
});

it('retains research cards and scroll while open, restores focus on Escape and recognizes backdrop clicks', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const opener = document.createElement('button');
  root.append(opener);
  const s = createGame('orcs', 1, 'fairies'),
    research = vi.fn(),
    tree = technologyTree(root, research);
  tree.update(s, false);
  opener.focus();
  tree.open();
  tree.open();
  const dialog = root.querySelector('dialog')!,
    close = dialog.querySelector('button')!,
    card = dialog.querySelector<HTMLButtonElement>('[data-technology="town-age"]')!;
  expect(document.activeElement).toBe(close);
  card.focus();
  dialog.scrollTop = 170;
  s.players[0].wood += 5;
  tree.update(s, false);
  expect(document.activeElement).toBe(card);
  expect(dialog.scrollTop).toBe(170);
  s.players[0].wood = 0;
  tree.update(s, false);
  expect(dialog.querySelector('[data-technology="town-age"]')).toBe(card);
  expect(card.disabled).toBe(true);
  expect(card.textContent).toContain('Not enough resources');
  card.click();
  expect(research).not.toHaveBeenCalled();
  close.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(opener);
  tree.open();
  vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 200, 200));
  dialog.dispatchEvent(new MouseEvent('click', { clientX: 20, clientY: 20 }));
  expect(dialog.open).toBe(true);
  // Dragging from inside the dialog onto the backdrop must not dismiss it.
  dialog.dispatchEvent(new PointerEvent('pointerdown', { clientX: 20, clientY: 20 }));
  dialog.dispatchEvent(new MouseEvent('click', { clientX: 0, clientY: 0 }));
  expect(dialog.open).toBe(true);
  dialog.dispatchEvent(new PointerEvent('pointerdown', { clientX: 0, clientY: 0 }));
  dialog.dispatchEvent(new MouseEvent('click', { clientX: 0, clientY: 0 }));
  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(opener);
});

it('protects a queue slot when the first recruit completes during a click or held Space key', () => {
  const { hq, el, update, cb } = mount();
  hq.role = 'barracks';
  hq.queue = ['melee', 'ranged'];
  update([hq.id]);
  const button = el('.queue-item');
  button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  hq.queue.shift();
  update([hq.id]);
  button.click();
  expect(cb.cancelTrain).not.toHaveBeenCalled();
  // Repeat Space keydowns must not overwrite the initial queue snapshot.
  hq.queue = ['melee', 'ranged'];
  update([hq.id]);
  button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, repeat: false }));
  hq.queue.shift();
  update([hq.id]);
  button.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, repeat: true }));
  button.click();
  expect(cb.cancelTrain).not.toHaveBeenCalled();
  button.click();
  expect(cb.cancelTrain).toHaveBeenCalledWith(hq.id, 0, '["ranged"]');
});

it('keeps the HUD inert while the loading overlay is visible until ready() is called', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const shell = mountShell(root, () => {});
  shell.showGame('orcs');
  const hud = root.querySelector<HTMLElement>('.war-hud')!;
  expect(hud.inert).toBe(true);
  shell.ready();
  expect(hud.inert).toBe(false);
  shell.showMenu();
  expect(hud.inert).toBe(false);
});

it('uses the same selected producer as the train command and retains actions when that producer changes', () => {
  const { s, hq, el, update } = mount();
  const second = { ...hq, id: s.nextId++, queue: [...hq.queue], progress: 0.5 };
  s.entities.push(second);
  update([second.id, hq.id]);
  const recruit = el('.action-button');
  expect(recruit.dataset.tooltip).toContain('Under construction');
  update([hq.id, second.id]);
  expect(el('.action-button')).toBe(recruit);
  expect(recruit.getAttribute('aria-disabled')).toBe('false');
});

it('shows public enemy health and construction while keeping private orders and research out of the selection panel', () => {
  const { s, el, update } = mount();
  const enemy = s.entities.find((e) => e.side === 1 && e.role === 'hq')!;
  s.visible[0].add(Math.floor(enemy.y) * s.width + Math.floor(enemy.x));
  enemy.research = 'town-age';
  enemy.researchProgress = 0.5;
  update([enemy.id]);
  expect(el('#selection-status').textContent).toContain('Enemy');
  expect(el('#selection-status').textContent).not.toContain('Researching');
  expect(el('.construction-track').hidden).toBe(true);
  enemy.progress = 0.75;
  update([enemy.id]);
  expect(el('.construction-track').hidden).toBe(false);
  expect(el('.construction-track i').style.width).toBe('75%');
});
