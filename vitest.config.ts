import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

// The full-game skirmish files (tests/skirmish/) each take minutes, far longer
// than any other file. With no results cache (a fresh CI pod) vitest orders
// files by size, which would start these small files last and leave them
// running alone at the end. Start them first so the rest of the suite fills
// the remaining workers around them.
class SkirmishFirstSequencer extends BaseSequencer {
  override async sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = await super.sort(files);
    const slow = (file: TestSpecification) => /[\\/]tests[\\/]skirmish[\\/]/.test(file.moduleId);
    return [...sorted.filter(slow), ...sorted.filter(file => !slow(file))];
  }
}

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Node 25+ defines its own localStorage, which hides the one happy-dom provides.
    execArgv: ['--no-experimental-webstorage'],
    // Several tests simulate thousands of ticks. A busy machine must not fail them.
    testTimeout: 30_000,
    sequence: { sequencer: SkirmishFirstSequencer },
  },
});
