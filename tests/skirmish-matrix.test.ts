import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { SKIRMISH_FACTIONS } from './helpers/skirmish';

// The full-game skirmishes live in one file per hosting faction so vitest can
// run them in parallel. Guard the split: every faction must host its games
// (6 x 6 = 36 ordered matchups) and every file must play exactly its own.
it('runs every ordered faction matchup in tests/skirmish', () => {
  const dir = new URL('./skirmish/', import.meta.url);
  const files = readdirSync(dir).filter(f => f.endsWith('.test.ts')).sort();
  expect(files).toEqual(SKIRMISH_FACTIONS.map(f => `${f}.test.ts`).sort());
  for (const faction of SKIRMISH_FACTIONS) {
    const source = readFileSync(new URL(`${faction}.test.ts`, dir), 'utf8');
    expect(source.match(/defineFactionSkirmishes\(/g)?.length, faction).toBe(1);
    expect(source, faction).toContain(`defineFactionSkirmishes('${faction}');`);
  }
});
