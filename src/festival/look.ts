import type { FactionId } from '../core/types';
import { savesData } from '../game/data-saver';
import { festival } from './season';
import './festival.css';

const HOUSES: readonly FactionId[] = ['orcs', 'fairies', 'dwarves', 'undead', 'tideborn', 'automata'];
const FRAME_MS = 1000 / 40;

/** Dresses the start screen and the panels. Loaded only when the festival is on. */
export function mountFestivalLook(menu: HTMLElement): void {
  const page = document.documentElement, sky = document.createElement('canvas'), yard = document.createElement('div');
  sky.className = 'festival-sky';
  yard.className = 'festival-yard';
  sky.setAttribute('aria-hidden', 'true');
  yard.setAttribute('aria-hidden', 'true');
  if (!savesData()) for (const house of HOUSES) {
    const tree = document.createElement('img');
    tree.alt = '';
    tree.decoding = 'async';
    // A hidden yard, on a low screen, then downloads nothing.
    tree.loading = 'lazy';
    tree.src = `/assets/detail/festival-tree-${house}.avif`;
    yard.append(tree);
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;

  const show = (active: boolean) => {
    page.classList.toggle('winter-festival', active);
    if (active) menu.querySelector('.menu-mist')!.after(sky, yard);
    else { sky.remove(); yard.remove(); }
    cancelAnimationFrame(frame);
    if (active) frame = requestAnimationFrame(draw);
  };

  let drawn = 0;
  function draw(now: number) {
    if (!festival.active) return;
    // Nothing to do while a battle covers the start screen.
    if (menu.hidden) { drawn = 0; frame = 0; return; }
    frame = still.matches && drawn ? 0 : requestAnimationFrame(draw);
    if (drawn && now - drawn < FRAME_MS && !still.matches) return;
    drawn = now;
    const width = sky.clientWidth, height = sky.clientHeight, pen = sky.getContext('2d');
    if (!pen || !width) return;
    if (sky.width !== width || sky.height !== height) { sky.width = width; sky.height = height; }
    pen.clearRect(0, 0, width, height);
    pen.fillStyle = '#ffffff';
    const seconds = now / 1000, count = Math.min(190, Math.round(width * height / 9000));
    for (let i = 0; i < count; i++) {
      const depth = (i * 0.7548777) % 1, size = 0.7 + depth * depth * 2.4, pace = 14 + depth * 34;
      const x = ((i * 0.618034 % 1) * (width + 60) + seconds * (5 + depth * 12) + Math.sin(seconds * 0.8 + i) * 12) % (width + 60) - 30;
      const y = ((i * 0.5698403 % 1) * (height + 20) + seconds * pace) % (height + 20) - 10;
      pen.globalAlpha = 0.25 + depth * 0.5;
      pen.beginPath();
      pen.arc(x, y, size, 0, Math.PI * 2);
      pen.fill();
    }
  }
  const resume = () => { if (!frame && festival.active && !menu.hidden) { drawn = 0; frame = requestAnimationFrame(draw); } };
  new MutationObserver(resume).observe(menu, { attributes: true, attributeFilter: ['hidden'] });
  addEventListener('resize', () => { if (still.matches) resume(); });
  still.addEventListener('change', resume);
  festival.subscribe(show);
  show(festival.active);
}
