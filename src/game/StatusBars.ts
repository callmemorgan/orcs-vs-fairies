import { isCrewless, TACTICS } from '../core/tactics';
import { emplaced, emplaceTime } from '../core/simulation';
import type { Entity, GameState } from '../core/types';

/** One line under the health bar. Only the most urgent activity is shown. */
export interface Activity { value: number; color: number }

const COLORS = { progress: 0xe4c578, capture: 0x94cee5, charge: 0xeab177, crew: 0xb2c9dc, corpses: 0xc9b2e6, shield: 0xb59af0, shaken: 0xf0c164, routing: 0xe67c6b } as const;
/** Below this morale a unit fights worse, which is worth a line of its own. */
const SHAKEN = 45, ROUTING = 22;

/** What a unit or building is busy with. Details about your own army stay hidden for everyone else's. */
export function activityOf(state: GameState, e: Entity, own: boolean, selected: boolean): Activity | undefined {
  if (e.kind === 'building' && e.progress < 1) return { value: e.progress, color: COLORS.progress };
  const t = e.tactics, f = e.factionState;
  if (own && t?.capture) return { value: t.capture.progress, color: COLORS.capture };
  if (own && f?.tunnel) return { value: f.tunnel.progress, color: COLORS.progress };
  if (own && f?.corpseOrder) return { value: f.corpseOrder.progress, color: COLORS.corpses };
  if (e.entrenchedAt !== undefined && !emplaced(state, e)) return { value: (state.time - e.entrenchedAt) / emplaceTime(state, e), color: COLORS.progress };
  if (own && t && t.morale < SHAKEN) return { value: t.morale / 100, color: t.morale < ROUTING ? COLORS.routing : COLORS.shaken };
  if (own && selected && t?.charge && t.charge.distance > 0.4) return { value: Math.min(1, t.charge.distance / TACTICS.chargeDistance), color: COLORS.charge };
  if (selected && t?.siegeCrew && !isCrewless(e) && t.siegeCrew.hp < t.siegeCrew.maxHp) return { value: t.siegeCrew.hp / t.siegeCrew.maxHp, color: COLORS.crew };
  // A full shield is the normal state, so it stays quiet until it matters.
  if (e.maxShield && (e.shield ?? 0) > 0 && (selected || e.shield! < e.maxShield)) return { value: e.shield! / e.maxShield, color: COLORS.shield };
  return undefined;
}

export interface StatusSubject {
  id: number;
  /** Center of the bar in world pixels. */
  x: number;
  y: number;
  building: boolean;
  /** Share of health left. */
  health: number;
  /** Under the pointer, or selected alone. Always gets the full bar. */
  focus: boolean;
}
export interface StatusPlan { compact: boolean; /** Pixels the bar moves up to clear another one. */ lift: number }

export const BAR = { building: 50, unit: 28, compact: 18, height: 3, compactHeight: 2 } as const;
/** Units this close together share the space for their bars. */
const CROWD_X = 30, CROWD_Y = 20, CROWD = 3;
const LIFTS = [0, 5, 10] as const;

/**
 * Decides which bars to draw and how. Bars shrink in a crowd and when zoomed out, step
 * aside for each other, and disappear when there is no room. Critical units go first.
 * Pass the previous plan so that bars in a moving crowd keep their size and place where they can.
 */
export function planStatusBars(subjects: readonly StatusSubject[], zoom: number, previous?: ReadonlyMap<number, StatusPlan>): Map<number, StatusPlan> {
  const plans = new Map<number, StatusPlan>(), cells = new Map<string, StatusSubject[]>(), far = zoom < 0.75;
  const cell = (x: number, y: number) => `${Math.floor(x / CROWD_X)},${Math.floor(y / CROWD_Y)}`;
  for (const subject of subjects) {
    const key = cell(subject.x, subject.y), list = cells.get(key);
    if (list) list.push(subject); else cells.set(key, [subject]);
  }
  const neighbors = (subject: StatusSubject) => {
    let count = 0;
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
      for (const other of cells.get(cell(subject.x + dx * CROWD_X, subject.y + dy * CROWD_Y)) ?? []) {
        if (Math.abs(other.x - subject.x) < CROWD_X && Math.abs(other.y - subject.y) < CROWD_Y) count++;
      }
    }
    return count - 1;
  };
  const rank = (s: StatusSubject) => s.focus ? 0 : s.health < 0.35 ? 1 : s.building ? 2 : 3;
  const placed: { left: number; right: number; y: number }[] = [];
  for (const subject of [...subjects].sort((a, b) => rank(a) - rank(b) || a.id - b.id)) {
    const crowd = neighbors(subject), before = previous?.get(subject.id);
    const compact = !subject.building && !subject.focus && (far || crowd >= (before?.compact ? CROWD - 1 : CROWD));
    // From far away, light wounds are noise.
    if (far && !subject.focus && subject.health > 0.85) continue;
    const half = (subject.building ? BAR.building : compact ? BAR.compact : BAR.unit) / 2 + 1;
    const left = subject.x - half, right = subject.x + half;
    const lift = (before && crowd ? [before.lift, ...LIFTS] : LIFTS).find(step => !placed.some(p => Math.abs(p.y - (subject.y - step)) < 5 && p.left < right && p.right > left));
    if (lift === undefined && !subject.focus) continue;
    placed.push({ left, right, y: subject.y - (lift ?? 0) });
    plans.set(subject.id, { compact, lift: lift ?? 0 });
  }
  return plans;
}
