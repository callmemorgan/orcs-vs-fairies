import type Phaser from 'phaser';
import { factionConcealment, isCorpseWagon } from '../core/faction-systems';
import { FACTION_STRUCTURE_INFO, factionStructureKind } from '../core/faction-systems-content';
import type { Entity, GameState, Side, Vec } from '../core/types';

/** Only draw state belonging to the viewer or an actor the viewer can observe. */
export function drawFactionOverlay(
  g: Phaser.GameObjects.Graphics,
  state: GameState,
  side: Side,
  selected: readonly number[],
  visible: (e: Entity) => boolean,
  project: (x: number, y: number) => Vec,
  activeLevel = 0,
  preFiltered?: readonly Entity[],
  selectedSet?: ReadonlySet<number>,
  renderTime = state.time,
  entityPos?: (e: Entity) => Vec,
): void {
  const shown = preFiltered ?? state.entities.filter(e => e.hp > 0 && visible(e));
  const sel = selectedSet ?? (selected.length ? new Set(selected) : undefined);
  for (let i = 0; i < shown.length; i++) {
    const e = shown[i];
    if (e.hp <= 0) continue;
    const own = e.side === side, chosen = !!sel?.has(e.id), f = e.factionState;
    const kind = own && chosen ? factionStructureKind(e.definitionId) : undefined;
    const concealed = own && e.kind === 'unit' && factionConcealment(state, e);
    const chanting = !!f?.chant && f.chant.until > state.time;
    const hasSelectedDetail = own && chosen && !!(f?.tunnel || f?.corpseOrder || f?.power || isCorpseWagon(e));
    if (!kind && !concealed && !chanting && !hasSelectedDetail) continue;
    const pos = entityPos ? entityPos(e) : e;
    const p = project(pos.x, pos.y);
    if (kind) {
      const r = FACTION_STRUCTURE_INFO[kind].radius;
      const color = kind === 'power-relay' ? 0xb59fe5 : kind === 'tunnel' ? 0xe2bc86 : kind === 'necropolis' ? 0xb7a2d9 : 0x8dd6b0;
      g.lineStyle(1, color, 0.3).strokeEllipse(p.x, p.y, r * 64 * Math.SQRT2, r * 32 * Math.SQRT2);
    }
    if (concealed) g.lineStyle(1.5, 0x8bd6b0, 0.75).strokeEllipse(p.x, p.y + 2, 38, 18);
    if (chanting) g.lineStyle(2, f!.chant!.kind === 'assault' ? 0xe7a465 : 0xa4b9e0, 0.75).strokeEllipse(p.x, p.y, 30, 15);
    if (!hasSelectedDetail) continue;
    if (f?.tunnel) {
      g.fillStyle(0x182426, 0.9).fillRect(p.x - 16, p.y + 28, 32, 4);
      g.fillStyle(0xe2bc86, 0.95).fillRect(p.x - 15, p.y + 29, 30 * f.tunnel.progress, 2);
      const target = shown.find(t => t.id === f.tunnel!.target);
      if (target && (target.level ?? 0) === (e.level ?? 0)) {
        const exit = project(target.x, target.y);
        g.lineStyle(1, 0xe2bc86, 0.35).lineBetween(p.x, p.y, exit.x, exit.y);
      }
    }
    if (f?.corpseOrder) {
      g.fillStyle(0x182426, 0.9).fillRect(p.x - 16, p.y + 28, 32, 4);
      g.fillStyle(0xc9b2e6, 0.95).fillRect(p.x - 15, p.y + 29, 30 * f.corpseOrder.progress, 2);
    }
    if (isCorpseWagon(e)) {
      const cargoLen = f?.corpseCargo?.length ?? 0;
      for (let k = 0; k < 6; k++) g.fillStyle(k < cargoLen ? 0xc9b2e6 : 0x384047, 0.9).fillRect(p.x - 15 + k * 5, p.y + 21, 4, 4);
    }
    if (f?.power) {
      g.fillStyle(f.power.connected ? 0xb9a3e8 : 0x7e7b84, 0.95).fillRect(p.x + 15, p.y - 40, 6, 6);
      if (f.power.connected) {
        for (let j = 0; j < shown.length; j++) {
          const target = shown[j];
          if (target.side === side && target.kind === 'building' && target.id !== e.id && target.factionState?.power?.connected && (target.level ?? 0) === (e.level ?? 0) && Math.hypot(target.x - e.x, target.y - e.y) <= 8) {
            const to = project(target.x, target.y);
            g.lineStyle(1, 0xb9a3e8, 0.35).lineBetween(p.x, p.y, to.x, to.y);
          }
        }
      }
    }
  }
  const terrainEffects = state.factionSystems?.terrainEffects;
  if (terrainEffects && terrainEffects.length) {
    const vis = state.visible[side], w = state.width, area = w * state.height;
    for (let i = 0; i < terrainEffects.length; i++) {
      const effect = terrainEffects[i];
      const alpha = 0.12 + 0.1 * Math.min(1, Math.max(0, effect.until - renderTime) / 20);
      for (let j = 0; j < effect.tiles.length; j++) {
        const tile = effect.tiles[j];
        if (tile.level !== activeLevel || !vis?.has(tile.level * area + Math.floor(tile.y) * w + Math.floor(tile.x))) continue;
        const p = project(tile.x, tile.y);
        g.lineStyle(1, tile.after === 'mud' ? 0xbca886 : 0x7dbbc9, alpha).strokeEllipse(p.x, p.y, 38, 17);
      }
    }
  }
}
