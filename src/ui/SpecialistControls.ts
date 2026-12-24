import { touchInput } from './touch-mode';
import { factionFor, unitFor } from '../core/content-registry';
import type { Command, Entity, GameState, Side, Vec } from '../core/types';
import { ARTIFACTS, PROMOTIONS, equipmentEligible, observedArtifacts, promotionChoices } from '../core/unit-progression';
import type { ArtifactItem, PromotionId } from '../core/specialist-types';
import { compactName, pluralName } from './selectionSummary';

/** A specialist can carry this many artifacts, equipped or not. */
const INVENTORY_LIMIT = 12;
const RECOVERY_RANGE = 2;

export interface SpecialistContext {
  state: GameState;
  side: Side;
  /** The player's own selected entities. */
  own: Entity[];
  /** False while the match is paused, over or being replayed. */
  enabled: boolean;
  /** Missing on hosts that cannot issue orders. */
  command?: (command: Command) => boolean | void;
}

/** Selected units of one kind that have earned the same choice. */
interface PromotionGroup { name: string; units: Entity[]; choices: PromotionId[] }

function promotionGroups(state: GameState, units: readonly Entity[]): PromotionGroup[] {
  const groups = new Map<string, PromotionGroup>();
  for (const entity of units) {
    const choices = promotionChoices(state, entity);
    if (!choices.length) continue;
    const { id, name } = unitFor(state, entity), group = groups.get(id);
    if (group) group.units.push(entity);
    else groups.set(id, { name, units: [entity], choices });
  }
  return [...groups.values()];
}

const byExperience = (a: Entity, b: Entity) => b.veteran!.experience - a.veteran!.experience || a.id - b.id;

/** One row for each kind of unit: a click promotes the most experienced one, Shift+click all of them. */
function promotionRow(group: PromotionGroup, faction: string, context: SpecialistContext): HTMLElement {
  const { units, choices, name } = group;
  const row = document.createElement('div'), title = document.createElement('span'), options = document.createElement('div');
  row.className = 'promotion-row';
  title.className = 'promotion-unit';
  title.append(compactName(name, faction));
  title.title = units.length === 1 ? `${name} has earned a promotion.` : `${units.length} ${pluralName(name)} have earned a promotion.`;
  if (units.length > 1) {
    const count = document.createElement('b');
    count.textContent = `×${units.length}`;
    title.append(' ', count);
  }
  options.className = 'promotion-choices';
  for (const promotion of choices) {
    const { name: promotionName, description } = PROMOTIONS[promotion], button = document.createElement('button');
    button.type = 'button';
    button.className = 'small-button';
    button.textContent = promotionName;
    button.setAttribute('aria-label', `Promote ${name}: ${promotionName}`);
    button.dataset.specialistAction = `promote:${unitFor(context.state, units[0]).id}:${promotion}`;
    button.disabled = !context.enabled;
    button.title = units.length === 1 ? description : `${description} Click to promote the most experienced, or Shift+click for all ${units.length}.`;
    button.onclick = event => {
      const ranked = [...units].sort(byExperience);
      for (const unit of event.shiftKey || touchInput.adding ? ranked : ranked.slice(0, 1)) context.command?.({ type: 'promote', id: unit.id, promotion });
    };
    options.append(button);
  }
  row.append(title, options);
  return row;
}

const distanceTo = (entity: Entity, point: Vec) =>
  (entity.level ?? 0) === (point.level ?? 0) ? Math.hypot(entity.x - point.x, entity.y - point.y) : Infinity;

function artifactButtons(specialists: Entity[], artifacts: ArtifactItem[], isVisible: (point: Vec) => boolean, context: SpecialistContext): HTMLElement[] {
  const { state, side } = context, buttons: HTMLElement[] = [];
  const add = (label: string, key: string, command: Command, reason: string, description: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'small-button';
    button.textContent = label;
    button.dataset.specialistAction = key;
    button.disabled = !context.enabled || !!reason;
    button.title = reason || description;
    button.onclick = () => context.command?.(command);
    buttons.push(button);
  };
  const heldBy = (entity: Entity) => artifacts.filter(item => item.owner === side && item.holder === entity.id);

  // One button for each artifact on the ground, offered to the specialist who is closest to it.
  for (const item of artifacts) {
    const position = item.position;
    if (!position || !isVisible(position)) continue;
    const closest = specialists.reduce((best, entity) => distanceTo(entity, position) < distanceTo(best, position) ? entity : best);
    const { name } = ARTIFACTS[item.definitionId];
    const reason = item.owner !== undefined && item.owner !== side ? 'Claimed by another player'
      : heldBy(closest).length >= INVENTORY_LIMIT ? `Inventory full (${INVENTORY_LIMIT} artifacts)`
        : distanceTo(closest, position) > RECOVERY_RANGE ? `Move within ${RECOVERY_RANGE} tiles to recover` : '';
    add(`Recover ${name}`, `recover:${closest.id}:${item.id}`, { type: 'recoverArtifact', id: closest.id, artifact: item.id }, reason, `Recover for ${unitFor(state, closest).name}.`);
  }
  for (const entity of specialists) {
    const unit = unitFor(state, entity);
    for (const item of heldBy(entity)) {
      const { name, slot, roles } = ARTIFACTS[item.definitionId], slotText = `${unit.name}'s ${slot} slot.`;
      if (entity.equipment?.[slot] === item.id) add(`Unequip ${name}`, `unequip:${entity.id}:${slot}`, { type: 'unequipArtifact', id: entity.id, slot }, '', slotText);
      else add(`Equip ${name}`, `equip:${entity.id}:${item.id}`, { type: 'equipArtifact', id: entity.id, artifact: item.id }, roles.includes(unit.role) ? '' : 'This unit cannot equip this artifact', slotText);
      add(`Drop ${name}`, `drop:${entity.id}:${item.id}`, { type: 'dropArtifact', id: entity.id, artifact: item.id }, '', `Drop beside ${unit.name}.`);
    }
  }
  return buttons;
}

/** Fills the foot of the orders panel with earned promotions and artifacts. Rebuilds only after a change. */
export function specialistControls(host: HTMLElement, context: SpecialistContext): void {
  const { state, side, own } = context;
  const specialists: Entity[] = [], promotable: Entity[] = [];
  for (const entity of own) {
    if (entity.kind !== 'unit') continue;
    if (equipmentEligible(state, entity)) specialists.push(entity);
    if (!entity.illusion && !entity.raised && entity.veteran?.pendingPromotion) promotable.push(entity);
  }
  if (!specialists.length && !promotable.length) {
    if (host.dataset.key !== 'empty') { host.dataset.key = 'empty'; host.replaceChildren(); host.hidden = true; }
    return;
  }
  const isVisible = (point: Vec) => state.visible[side].has((point.level ?? 0) * state.width * state.height + Math.floor(point.y) * state.width + Math.floor(point.x));
  const artifacts = specialists.length ? observedArtifacts(state, side) : [];
  const groups = promotionGroups(state, promotable);
  const key = JSON.stringify([
    groups.map(group => [group.name, group.choices, group.units.map(unit => unit.id)]),
    specialists.map(entity => [entity.id, entity.level, entity.equipment]),
    artifacts.map(item => [item.id, item.holder, item.owner, item.position, item.position && isVisible(item.position),
      specialists.map(entity => item.position && Math.min(3, Math.floor(distanceTo(entity, item.position) * 2) / 2))]),
    state.players[side].faction, state.content?.hash, context.enabled,
  ]);
  if (host.dataset.key === key) return;
  host.dataset.key = key;
  const focused = (document.activeElement as HTMLElement | null)?.dataset.specialistAction;
  const faction = factionFor(state, side).name;
  host.replaceChildren(...groups.map(group => promotionRow(group, faction, context)), ...(specialists.length ? artifactButtons(specialists, artifacts, isVisible, context) : []));
  host.hidden = !host.childElementCount;
  if (focused) host.querySelector<HTMLElement>(`[data-specialist-action="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}
