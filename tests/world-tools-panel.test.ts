// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { createGame } from '../src/core/simulation';
import type { Command } from '../src/core/types';
import { generateWorldMap } from '../src/core/world-map';
import { mountWorldTools } from '../src/ui/WorldTools';

it('keeps the troop list open when the panel rebuilds its rows', () => {
  const state = createGame('orcs', 1977, 'fairies', { world: generateWorldMap(1977, 'small') });
  let selected: number[] = [];
  const root = document.createElement('div');
  document.body.append(root);
  const panel = mountWorldTools(root, {
    state: () => state, side: () => 0, level: () => 0, selected: () => selected, canCommand: () => true,
    command: (_: Command) => true, setLevel: () => {}, select: ids => { selected = ids; }, center: () => {}, notice: () => {},
  });
  root.querySelector<HTMLDetailsElement>('.world-tools')!.open = true;
  panel.update();
  const list = () => root.querySelector<HTMLDetailsElement>('.world-tools-body details')!;
  expect(list().open).toBe(false);
  const before = list();
  before.open = true;
  before.querySelector('button')!.click();
  expect(selected).toHaveLength(1);
  panel.update();
  expect(list()).not.toBe(before);
  expect(list().open).toBe(true);
});
