/** Seconds of game time in one simulation step. */
const STEP = .05;
/** A longer pause than this, for example in a hidden tab, is not caught up. */
const LONGEST_FRAME = .15;
/** Steps that may wait for later frames. The longest frame owes one more. */
const MOST_LEFT = 2;
/** Share of the last frame in the usual frame time. */
const SMOOTHING = .1;

/**
 * Decides how many simulation steps a frame takes. After a slow frame several are due. Taking them together would make
 * the next frame slow as well, so they are spread over the following frames, as many as frames of the usual length need.
 */
export class StepPacer {
  /** Seconds that have passed in the match but are not simulated yet. */
  owed = 0;
  private usual = 1 / 60;

  /** Call once per frame with its length in seconds. Returns the steps to take now. */
  frame(seconds: number): number {
    const elapsed = Math.min(seconds, LONGEST_FRAME);
    this.owed = Math.min(this.owed + elapsed, 2 * LONGEST_FRAME);
    this.usual += (elapsed - this.usual) * SMOOTHING;
    const due = Math.floor(this.owed / STEP + 1e-9);
    // When the frames suddenly become long, the usual length follows slowly. Never fall so far behind that time is lost.
    return Math.min(due, Math.max(1, Math.ceil(this.usual / STEP - .001), due - MOST_LEFT));
  }

  /** Call for each step taken. */
  stepped(): void { this.owed = Math.max(0, this.owed - STEP); }

  /** How far the time on screen has come between the last two steps, from 0 to 1. */
  get progress(): number { return Math.min(1, this.owed / STEP); }
}
