/** The names of the scores, apart from the scores themselves, which arrive with the sound engine. */
const FACTIONS = ['orcs', 'fairies', 'dwarves', 'undead', 'tideborn', 'automata'] as const;
export type StyleId = typeof FACTIONS[number] | 'menu';

/** Factions from mods borrow the music of a built-in one, always the same for the same name. */
export function styleFor(faction: string): StyleId {
  return FACTIONS.find(id => id === faction) ?? FACTIONS[[...faction].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 5) % FACTIONS.length];
}
