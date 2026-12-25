import { EFFECTS, type EffectId } from './effects';
import { recordedNote, type InstrumentId } from './instruments';
import type { SoundRequest, SoundResult } from './render.worker';

type Port = Pick<Worker, 'postMessage' | 'terminate'> & { onmessage: ((event: MessageEvent<SoundResult>) => void) | null; onerror: unknown };
const noteKey = (id: InstrumentId, midi: number) => `i:${id}:${midi}`;
const effectKey = (id: EffectId, take: number) => `e:${id}:${take}`;

/**
 * Every sound of the game is computed here on first use. Nothing is downloaded. A sound that is
 * not ready yet is simply missing, so callers skip it.
 */
export class SoundBank {
  private readonly ready = new Map<string, AudioBuffer>();
  private readonly pending = new Map<string, Array<() => void>>();
  private worker?: Port;
  private failed = false;

  constructor(private readonly context: BaseAudioContext, private readonly createWorker: () => Port = () => new Worker(new URL('./render.worker.ts', import.meta.url), { type: 'module' })) {}

  /** The recording for a note, and how much faster to play it. */
  note(id: InstrumentId, midi: number): { buffer: AudioBuffer; speed: number } | undefined {
    const recorded = recordedNote(id, midi), buffer = this.ready.get(noteKey(id, recorded));
    if (!buffer) { void this.loadNote(id, midi); return undefined; }
    return { buffer, speed: 2 ** ((midi - recorded) / 12) };
  }
  effect(id: EffectId, choose: number): AudioBuffer | undefined {
    const takes = EFFECTS[id].takes, take = Math.floor(choose * takes) % takes, buffer = this.ready.get(effectKey(id, take));
    if (buffer) return buffer;
    void this.loadEffect(id);
    for (let i = 0; i < takes; i++) { const other = this.ready.get(effectKey(id, i)); if (other) return other; }
    return undefined;
  }

  loadNote(id: InstrumentId, midi: number): Promise<void> {
    const number = recordedNote(id, midi);
    return this.request({ key: noteKey(id, number), kind: 'instrument', id, number });
  }
  loadEffect(id: EffectId): Promise<unknown> {
    return Promise.all(Array.from({ length: EFFECTS[id].takes }, (_, number) => this.request({ key: effectKey(id, number), kind: 'effect', id, number })));
  }

  /** Forgets the instruments that the given music does not use. */
  keepNotes(wanted: ReadonlySet<string>) {
    for (const key of this.ready.keys()) if (key.startsWith('i:') && !wanted.has(key)) this.ready.delete(key);
  }
  static noteKey(id: InstrumentId, midi: number) { return noteKey(id, recordedNote(id, midi)); }

  get status() {
    let bytes = 0;
    for (const buffer of this.ready.values()) bytes += buffer.length * buffer.numberOfChannels * 4;
    return { sounds: this.ready.size, pending: this.pending.size, mebibytes: Math.round(bytes / 1048576 * 10) / 10 };
  }

  private request(request: SoundRequest): Promise<void> {
    if (this.ready.has(request.key) || this.failed) return Promise.resolve();
    return new Promise(resolve => {
      const waiting = this.pending.get(request.key);
      if (waiting) { waiting.push(resolve); return; }
      this.pending.set(request.key, [resolve]);
      try {
        this.port().postMessage(request);
      } catch { this.fail(); }
    });
  }

  private port(): Port {
    if (this.worker) return this.worker;
    const worker = this.worker = this.createWorker();
    worker.onmessage = ({ data: { key, rate, channels } }) => {
      const buffer = this.context.createBuffer(channels.length, channels[0].length, rate);
      channels.forEach((channel, index) => buffer.copyToChannel(channel, index));
      this.ready.set(key, buffer);
      this.settle(key);
    };
    worker.onerror = () => this.fail();
    return worker;
  }
  private settle(key: string) {
    const waiting = this.pending.get(key);
    this.pending.delete(key);
    waiting?.forEach(resolve => resolve());
  }
  /** Without a worker the game stays silent rather than slow. */
  private fail() {
    this.failed = true;
    for (const key of [...this.pending.keys()]) this.settle(key);
  }

  dispose() {
    this.fail();
    this.worker?.terminate();
    this.worker = undefined;
    this.ready.clear();
  }
}
