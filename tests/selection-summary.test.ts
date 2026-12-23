import { expect, it } from 'vitest';
import { FACTIONS } from '../src/core/content';
import { compactName, pluralName, selectionSummary } from '../src/ui/selectionSummary';

it('describes a group by its largest kinds of unit', () => {
  expect(selectionSummary(['Shell Rider', 'Harpooner', 'Harpooner'])).toBe('2 Harpooners, 1 Shell Rider');
  expect(selectionSummary(['Harpooner', 'Harpooner', 'Shell Rider', 'Tidecaller', 'Shellguard'])).toBe('2 Harpooners, 1 Shell Rider + 2 more');
  expect(selectionSummary(['Tidecaller', 'Harpooner'], Infinity)).toBe('1 Tidecaller, 1 Harpooner');
});

it('forms readable plurals', () => {
  expect(['Mothbow', 'Siege Cannon', 'Ward Witch', 'Sentry', 'Guardsman', 'Shaman'].map(pluralName))
    .toEqual(['Mothbows', 'Siege Cannons', 'Ward Witches', 'Sentries', 'Guardsmen', 'Shamans']);
});

it('drops only the player\'s own faction from a button label', () => {
  expect(compactName(`${FACTIONS.orcs.name} Signal Beacon`, FACTIONS.orcs.name)).toBe('Signal Beacon');
  expect(compactName('Iron Hall', FACTIONS.orcs.name)).toBe('Iron Hall');
  expect(compactName('Automata', FACTIONS.automata.name)).toBe('Automata');
});
