import { SaveRepository, sealSession, type SessionFile, type SessionSnapshot } from '../core/session-storage';

/**
 * Checks and writes a save away from the main thread, where it would stop the picture for up to a second.
 * `stored` is the text of all saves so far. Without a snapshot the last one is added to that text again.
 */
export interface AutosaveRequest { id: number; name: string; snapshot?: SessionSnapshot; stored: string | null }
/** The new text of all saves, and this one alone for the replay. */
export type AutosaveResult = { id: number; text: string; kept: string } | { id: number; error: string };

const scope = self as unknown as { onmessage: ((event: MessageEvent<AutosaveRequest>) => void) | null; postMessage(message: AutosaveResult): void };
let text: string | null = null, file: SessionFile | undefined;
/** Kept between saves, so it only decodes the older ones once. */
const repository = new SaveRepository({ getItem: () => text, setItem: (_, value) => { text = value; }, removeItem: () => { text = null; } });

scope.onmessage = ({ data: { id, name, snapshot, stored } }) => {
  try {
    if (snapshot) file = sealSession(snapshot);
    if (!file) throw new Error('There is nothing to save.');
    text = stored;
    repository.save(name, file, true);
    scope.postMessage({ id, text: text!, kept: JSON.stringify({ save: file.game, archive: file.replay }) });
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
