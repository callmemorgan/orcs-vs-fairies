import { STAND_TIMING, standFrontsOf, standWave } from '../core/last-stand';
import type { GameState } from '../core/types';

/** Red arrows on the tactical map where the next wave arrives, and quiet dots at the other roads. */
export function drawStandFronts(context: CanvasRenderingContext2D, state: GameState, scale: number) {
  const stand = state.objectives?.stand;
  if (!stand || stand.phase === 'fallen') return;
  const fronts = standFrontsOf(state), size = context.canvas.width, middle = size / 2;
  const fighting = stand.phase === 'fight', arrived = fighting && state.tick > stand.nextTick - STAND_TIMING.patience + 400;
  const active = arrived ? [] : standWave(state, fighting ? stand.wave : stand.wave + 1).fronts, pulse = .85 + .15 * Math.sin(state.time * 5);
  fronts.forEach((front, index) => {
    const x = front.x / state.width * size, y = front.y / state.height * size;
    context.save();
    if (!active.includes(index)) {
      context.fillStyle = '#ffd9c8'; context.strokeStyle = '#0a1110'; context.lineWidth = 1.5 * scale;
      context.beginPath(); context.arc(x, y, 2 * scale, 0, Math.PI * 2); context.stroke(); context.fill();
    } else {
      const angle = Math.atan2(middle - y, middle - x), length = 13 * scale;
      // The arrow stands a little inside, so that it never leaves the map.
      context.translate(x + Math.cos(angle) * length * .7, y + Math.sin(angle) * length * .7); context.rotate(angle);
      context.beginPath(); context.moveTo(length, 0); context.lineTo(-length * .55, -length * .72); context.lineTo(-length * .2, 0); context.lineTo(-length * .55, length * .72); context.closePath();
      context.globalAlpha = pulse; context.lineJoin = 'round';
      context.strokeStyle = '#0a1110'; context.lineWidth = 3 * scale; context.stroke();
      context.fillStyle = '#ff6a4d'; context.fill();
    }
    context.restore();
  });
}
