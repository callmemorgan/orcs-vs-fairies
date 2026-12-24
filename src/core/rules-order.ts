import { SIMULATION_REVISION } from './versions';

const parts = (revision: string): number[] => revision.split('.').map(Number);

/** Whether a recorded revision came before another. Data without a revision predates the first one. */
export function earlierRules(revision: string | undefined, than: string = SIMULATION_REVISION): boolean {
  if (revision === undefined) return true;
  const left = parts(revision), right = parts(than);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] < right[i];
  return false;
}
export function laterRules(revision: string | undefined): boolean {
  return revision !== undefined && revision !== SIMULATION_REVISION && !earlierRules(revision);
}
export const rulesName = (revision: string | undefined): string => revision === undefined ? 'earlier rules' : `rules ${revision}`;
