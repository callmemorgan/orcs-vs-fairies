import { writeFileSync } from 'node:fs';
import { createGame, isGameOver, stepGame } from '../../src/core/simulation';
import { MatchRecorder } from '../../src/core/replays';
import { createSessionFile } from '../../src/core/session-storage';

/** A save shortly before the end of a match between two computer players. Loaded, it plays itself to the result. */
const SECONDS_LEFT = 12;
const start = () => createGame('orcs', 4127, 'fairies', { mapSize: 'small', controllers: ['ai', 'ai'] });
const whole = start();
while (!isGameOver(whole) && whole.tick < 54_000) stepGame(whole, .05);
if (!isGameOver(whole)) throw new Error('The fixture match did not finish within 45 minutes.');
const state = start(), recorder = new MatchRecorder(state);
while (state.tick < whole.tick - SECONDS_LEFT * 20) stepGame(state, .05);
writeFileSync(process.argv[2], JSON.stringify(createSessionFile(state, recorder.export())));
recorder.dispose();
