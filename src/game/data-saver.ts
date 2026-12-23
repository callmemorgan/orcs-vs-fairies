/** The player asked for less traffic, or the link is too slow for speculative downloads. */
export function savesData(): boolean {
  const connection = (globalThis.navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } } | undefined)?.connection;
  return !!connection?.saveData || !!connection?.effectiveType?.endsWith('2g');
}
