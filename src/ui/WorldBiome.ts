import type { Biome } from '../core/world-types';

const BIOME_CHOICES: ReadonlyArray<readonly [Biome | '', string]> = [
  ['', 'Classic plains'], ['desert', 'Desert and caverns'], ['marsh', 'Marsh and caverns'],
  ['snow', 'Snow valley and caverns'], ['forest', 'Forest and caverns'],
];

/** Adds the world list to the start screen and returns a function that reads the choice. */
export function mountWorldBiome(menu: HTMLElement): () => Biome | undefined {
  const label = document.createElement('label'), select = document.createElement('select');
  label.textContent = 'World';
  select.id = 'world-biome';
  select.setAttribute('aria-label', 'World biome');
  for (const [id, title] of BIOME_CHOICES) {
    const option = document.createElement('option');
    option.value = id;
    option.textContent = title;
    select.append(option);
  }
  label.append(select);
  menu.append(label);
  return () => select.value ? select.value as Biome : undefined;
}
