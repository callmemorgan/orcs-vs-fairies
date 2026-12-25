import { inputWords, touchInput } from './touch-mode';

/** One tooltip for pointer and keyboard users, including unavailable actions. */
export function createTooltip(root: HTMLElement) {
  const tip = document.createElement('aside');
  tip.id = 'command-tooltip';
  tip.className = 'command-tooltip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  root.append(tip);
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let hovered: HTMLElement | null = null;
  let focused: HTMLElement | null = null;
  let target: HTMLElement | null = null;
  let markup = '';
  let lastPositionedTarget: HTMLElement | null = null;
  let lastViewportW = -1;
  let lastViewportH = -1;
  let pointerX = NaN;
  let pointerY = NaN;
  /** Something with a tooltip appeared under a pointer at rest. It waits for the pointer to move. */
  let resting = false;
  /** The last press was a key. A tap also moves the focus, but asks for no explanation. */
  let keyed = false;
  /** Heading of the last tooltip shown for the pointer. A rebuilt panel keeps explaining the same order. */
  let explained: string | undefined;
  const heading = (element: HTMLElement) => element.dataset.tooltip!.split('</h3>')[0];

  function describe(element: HTMLElement, active: boolean) {
    const ids = new Set(element.getAttribute('aria-describedby')?.split(/\s+/).filter(Boolean));
    if (active) ids.add(tip.id);
    else ids.delete(tip.id);
    if (ids.size) element.setAttribute('aria-describedby', [...ids].join(' '));
    else element.removeAttribute('aria-describedby');
  }
  function eligible(node: HTMLElement | null) {
    return node &&
      root.contains(node) &&
      node.dataset.tooltip &&
      !node.closest('[hidden], [inert]') &&
      !node.matches(':disabled') &&
      (node.checkVisibility
        ? node.checkVisibility({ visibilityProperty: true })
        : node.getClientRects().length > 0)
      ? node
      : null;
  }
  function refresh() {
    if (!hovered && !focused && !target && tip.hidden) return;
    hovered = eligible(hovered);
    focused = eligible(focused);
    if (hovered) explained = heading(hovered);
    const next = hovered ?? focused;
    if (next !== target) {
      if (target) describe(target, false);
      target = next;
      if (target) describe(target, true);
    }
    if (!target) {
      lastPositionedTarget = null;
      if (!tip.hidden) tip.hidden = true;
      return;
    }
    let markupChanged = false;
    if (target.dataset.tooltip !== markup) {
      markup = target.dataset.tooltip!;
      tip.innerHTML = inputWords(markup);
      markupChanged = true;
    }
    const wasHidden = tip.hidden;
    if (wasHidden) tip.hidden = false;
    if (wasHidden || markupChanged || target !== lastPositionedTarget || window.innerWidth !== lastViewportW || window.innerHeight !== lastViewportH) {
      lastPositionedTarget = target;
      lastViewportW = window.innerWidth;
      lastViewportH = window.innerHeight;
      const r = target.getBoundingClientRect();
      const width = tip.offsetWidth,
        height = tip.offsetHeight;
      const clamp = (n: number, max: number) => Math.max(12, Math.min(n, max - 12));
      const x = clamp(r.left, lastViewportW - width);
      const y = clamp(r.top >= height + 22 ? r.top - height - 10 : r.bottom + 10, lastViewportH - height);
      if (tip.style.left !== `${x}px`) tip.style.left = `${x}px`;
      if (tip.style.top !== `${y}px`) tip.style.top = `${y}px`;
    }
  }
  function hide() {
    hovered = focused = null;
    resting = false;
    explained = undefined;
    refresh();
  }
  const owner = (target: EventTarget | null) =>
    target instanceof Element ? target.closest<HTMLElement>('[data-tooltip]') : null;
  root.addEventListener(
    'pointerover',
    (e) => {
      // A finger has no rest position. The touch strip shows the tooltip after a long press.
      if (touchInput.active) return;
      const next = owner(e.target);
      // The browser also sends this event when the page changes below a pointer at rest.
      const moved = e.clientX !== pointerX || e.clientY !== pointerY;
      pointerX = e.clientX;
      pointerY = e.clientY;
      if (!moved && next !== hovered && !(next && heading(next) === explained)) {
        hovered = null;
        resting = !!next;
      } else {
        hovered = next;
        resting = false;
        if (!next && moved) explained = undefined;
      }
      refresh();
    },
    options,
  );
  window.addEventListener(
    'pointermove',
    (e) => {
      if (e.clientX === pointerX && e.clientY === pointerY) return;
      pointerX = e.clientX;
      pointerY = e.clientY;
      if (!resting) return;
      resting = false;
      hovered = owner(e.target);
      refresh();
    },
    { ...options, capture: true, passive: true },
  );
  root.addEventListener(
    'pointerout',
    (e) => {
      const next = owner(e.relatedTarget);
      // The page may also have covered the old element. `pointerover` follows and decides.
      hovered = next !== hovered && e.clientX === pointerX && e.clientY === pointerY ? null : next;
      refresh();
    },
    options,
  );
  root.addEventListener(
    'focusin',
    (e) => {
      if (touchInput.active && !keyed) return;
      focused = owner(e.target);
      hovered = null;
      refresh();
    },
    options,
  );
  root.addEventListener(
    'focusout',
    (e) => {
      focused = touchInput.active && !keyed ? null : owner(e.relatedTarget);
      refresh();
    },
    options,
  );
  root.addEventListener('pointerdown', () => { keyed = false; hide(); }, options);
  window.addEventListener(
    'keydown',
    (e) => {
      keyed = true;
      if (e.key === 'Escape') hide();
    },
    options,
  );
  window.addEventListener('blur', hide, options);
  return {
    refresh,
    hide,
    /** Explains one element until `hide` or the next press. Returns false when it has nothing to say. */
    show(element: Element): boolean {
      const next = eligible(owner(element));
      if (!next) return false;
      hovered = next;
      refresh();
      return true;
    },
    destroy() {
      listeners.abort();
      hide();
      tip.remove();
    },
  };
}
