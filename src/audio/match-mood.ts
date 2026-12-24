import type { Mood } from './composer';

const HALF_LIFE = 5;
/** Fighting that counts as a battle lasts for at least this many seconds of the match, and tension for as long. */
const HOLD = { battle: 11, tension: 9 };

/**
 * Judges from what the player can see whether the music should be calm, tense or at war. It counts
 * blows, forgets them over a few seconds, and changes its mind slowly enough for the music.
 */
export class MatchMood {
  private heat = 0;
  private time = 0;
  private current: Mood = 'calm';
  private since = -Infinity;
  private threat = false;

  get mood() { return this.current; }
  /** A blow seen by the player. Blows against the player's own buildings weigh more. */
  blow(weight = 1) { this.heat = Math.min(60, this.heat + weight); }
  /** Enemy troops stand close to the player's settlement. */
  threatened(near: boolean) { this.threat = near; }

  /** `time` is the clock of the match, so a pause holds the mood. */
  update(time: number): Mood {
    const passed = Math.max(0, time - this.time);
    // A jump in a replay starts over.
    if (time < this.time || passed > 30) { this.reset(time); return this.current; }
    this.time = time;
    this.heat *= .5 ** (passed / HALF_LIFE);
    const held = time - this.since, previous = this.current;
    if (this.heat >= 13) this.current = 'battle';
    else if (previous === 'battle') { if (this.heat < 5 && held >= HOLD.battle) this.current = 'tension'; }
    else if (this.heat >= 1.8 || this.threat) this.current = 'tension';
    else if (previous === 'tension' && this.heat < .5 && held >= HOLD.tension) this.current = 'calm';
    if (this.current !== previous || this.current === 'battle' && this.heat >= 13) this.since = time;
    return this.current;
  }
  reset(time = 0) { this.heat = 0; this.threat = false; this.time = time; this.current = 'calm'; this.since = -Infinity; }
}
