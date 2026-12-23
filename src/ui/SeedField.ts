/** Seeds stay short enough to read out to a friend. Any number up to 4294967295 can still be typed. */
const RANDOM_SEEDS = 999_999;
export const PLAYED_STORAGE_KEY = 'orcs-vs-fairies/played/v1';

export const randomSeed = (random: () => number = Math.random): number => 1 + Math.floor(random() * RANDOM_SEEDS);
const validSeed = (value: string | null): value is string => value !== null && /^\d{1,10}$/.test(value) && Number(value) <= 4294967295;

/**
 * A visitor's first battle uses the authored default seed, which is also what a `?seed=` link overrides.
 * After that, each visit and each return to the menu offers a new map until the player types a seed.
 */
export function mountSeedField(input: HTMLInputElement, button: HTMLButtonElement, query: string, storage: Pick<Storage, 'getItem' | 'setItem'> | null) {
  let chosen = false;
  const set = (seed: string) => { input.value = seed; input.setCustomValidity(''); };
  const played = () => { try { return storage?.getItem(PLAYED_STORAGE_KEY) === '1'; } catch { return false; } };
  const offer = () => { if (!chosen && played()) set(String(randomSeed())); };
  const linked = new URLSearchParams(query).get('seed');
  if (validSeed(linked)) { chosen = true; set(linked); } else offer();
  input.addEventListener('input', () => { chosen = input.value.trim() !== ''; });
  button.addEventListener('click', () => { chosen = false; set(String(randomSeed())); });
  return {
    /** Call when a skirmish starts. */
    markPlayed() { try { storage?.setItem(PLAYED_STORAGE_KEY, '1'); } catch { /* Only the variety is lost. */ } },
    /** Call when the start screen returns. */
    offer,
  };
}
