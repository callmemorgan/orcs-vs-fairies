import type { CoachObservation } from '../core/coach';
import type { Vec } from '../core/types';

export const GUIDE_STORAGE_KEY = 'orcs-vs-fairies/first-match-guide/v1';
export type GuideStepId = 'gather' | 'build' | 'recruit' | 'fight';
export interface GuideStep { id: GuideStepId; title: string; message: string; done: boolean; entityIds: number[]; point?: Vec }

type OwnEntity = Extract<CoachObservation['entities'][number], { order: unknown }>;
const GATHERERS = 3;
const RECRUITS = 3;
/** A loaded match with this many troops has nothing to learn from the recruiting step. */
const ESTABLISHED_ARMY = 6;

/** Reads the four opening steps from what the player can see. `startingArmy` is the army on the first look. */
export function guideSteps(view: CoachObservation, startingArmy: number): GuideStep[] {
  const own = view.entities.filter((entity): entity is OwnEntity => entity.side === view.side && 'order' in entity && entity.hp > 0);
  const workers = own.filter(entity => entity.kind === 'unit' && entity.role === 'worker');
  const army = own.filter(entity => entity.kind === 'unit' && entity.role !== 'worker' && !entity.illusion && !entity.raised);
  const barracks = own.filter(entity => entity.role === 'barracks'), finished = barracks.filter(entity => entity.progress === 1);
  const gathering = workers.filter(entity => entity.order.type === 'gather' || entity.carried > 0);
  const idle = workers.filter(entity => entity.order.type === 'idle');
  const { barracks: barracksUnit } = view.content.faction.buildings, { worker, melee } = view.content.faction.units;
  const recruited = Math.max(0, army.length - startingArmy);
  const attacking = army.some(entity => entity.order.type === 'attackMove' || entity.order.type === 'attack');
  const at = (entity: OwnEntity | undefined): Vec | undefined => entity && { x: entity.x, y: entity.y, ...(entity.level === undefined ? {} : { level: entity.level }) };
  const step = (id: GuideStepId, title: string, message: string, done: boolean, focus: OwnEntity[]): GuideStep =>
    ({ id, title, message, done, entityIds: focus.map(entity => entity.id), point: at(focus[0]) });
  return [
    step('gather', 'Gather', `Drag a box over your workers, then right-click a tree or an ore deposit. ${Math.min(GATHERERS, gathering.length)} of ${GATHERERS} are gathering.`,
      gathering.length >= GATHERERS, idle.length ? idle : workers),
    step('build', 'Build', barracks.length ? `Your ${barracksUnit.name} is going up. Recruitment opens when it is finished.`
      : `Select a ${worker.name}, choose ${barracksUnit.name} under Orders and place it on open ground. It costs ${barracksUnit.cost.wood} wood and ${barracksUnit.cost.ore} ore.`,
      finished.length > 0, barracks.length ? barracks.slice(0, 1) : workers.slice(0, 1)),
    step('recruit', 'Recruit', `Select the ${barracksUnit.name} and recruit ${RECRUITS} troops, such as ${melee.name}. ${Math.min(RECRUITS, recruited)} of ${RECRUITS} have joined. Build a depot if supply runs out.`,
      recruited >= RECRUITS || army.length >= ESTABLISHED_ARMY, finished.slice(0, 1)),
    step('fight', 'Fight', 'Select your army, choose Attack move, then click into the dark part of the map. Find the enemy stronghold and destroy it.',
      attacking, army),
  ];
}

/** Keeps steps done once they have been reached, so a lost worker does not undo the lesson. */
export class GuideProgress {
  private readonly done = new Set<GuideStepId>();
  private startingArmy: number | undefined;
  steps(view: CoachObservation): GuideStep[] {
    this.startingArmy ??= view.entities.filter(entity => entity.side === view.side && entity.kind === 'unit' && entity.role !== 'worker').length;
    const steps = guideSteps(view, this.startingArmy);
    // Steps unlock in order: the opening scout order should not finish the guide early.
    for (const step of steps) { if (step.done) this.done.add(step.id); if (!this.done.has(step.id)) break; }
    return steps.map(step => ({ ...step, done: this.done.has(step.id) }));
  }
}
