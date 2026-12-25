/**
 * Which pointer the player is using. The page follows the last one, so a laptop with a touch
 * screen shows the touch strip after a tap and puts it away again when the mouse moves.
 * The first download includes this file, so it must stay small.
 */
export const touchInput = {
  /** The last pointer was a finger or a pen. */
  active: false,
  /** The Add button is on: taps add to the selection and orders line up, as with Shift. */
  adding: false,
};
export type InputKind = 'touch' | 'mouse';

const listeners = new Set<(kind: InputKind) => void>();
export function onInputChange(listener: (kind: InputKind) => void): () => void { listeners.add(listener); return () => listeners.delete(listener); }

/** True for phones and tablets with no mouse or trackpad attached. */
export function isTouchOnly(view: Window): boolean {
  if (typeof view.matchMedia !== 'function') return false;
  return view.matchMedia('(any-pointer: coarse)').matches && !view.matchMedia('(any-pointer: fine)').matches;
}
const isTouch = (event: Event) => (event as PointerEvent).pointerType === 'touch' || (event as PointerEvent).pointerType === 'pen';

export function setInput(kind: InputKind, root: HTMLElement = document.documentElement): void {
  const active = kind === 'touch';
  if (touchInput.active === active && root.dataset.input === kind) return;
  touchInput.active = active; touchInput.adding = false; root.dataset.input = kind;
  for (const listener of listeners) listener(kind);
}

/** Keeps `<html data-input>` in step with the last pointer. Style sheets and panels read it from there. */
export function watchInput(view: Window = window): () => void {
  const root = view.document.documentElement, stop = new AbortController(), options = { capture: true, passive: true, signal: stop.signal };
  setInput(isTouchOnly(view) ? 'touch' : 'mouse', root);
  view.addEventListener('pointerdown', event => setInput(isTouch(event) ? 'touch' : 'mouse', root), options);
  // A finger also produces imitation mouse events, but never a pointer event of type mouse.
  view.addEventListener('pointermove', event => {
    if (touchInput.active && event.pointerType === 'mouse' && (event.movementX || event.movementY)) setInput('mouse', root);
  }, options);
  // Safari zooms the page with its own gesture events, whatever touch-action says.
  view.addEventListener('gesturestart', event => { if (touchInput.active) event.preventDefault(); }, { capture: true, passive: false, signal: stop.signal } as AddEventListenerOptions);
  return () => stop.abort();
}

const WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Drag a box over/g, 'Hold, then drag a box over'],
  [/Click a unit or drag across your army\. Shift adds to your selection\. F2 selects combat units\./g, 'Tap a unit, or hold and drag across your army. Add keeps your selection. Army selects combat units.'],
  [/ Shift-click to remove from this selection\./g, ' With Add on, a tap removes it from this selection.'],
  [/ Shift\+click [^.]*\./g, ''],
  [/ Esc cancels\./g, ''], [/ or press Esc\b/g, ' or press Cancel'],
  [/Right-click/g, 'Tap'], [/right-click/g, 'tap'],
  [/\bClick\b/g, 'Tap'], [/\bclick\b/g, 'tap'], [/\bclicking\b/g, 'tapping'],
];
/** Rewrites instructions that name the mouse while a finger is in use. */
export function inputWords(text: string): string {
  return touchInput.active ? WORDS.reduce((result, [from, to]) => result.replace(from, to), text) : text;
}
