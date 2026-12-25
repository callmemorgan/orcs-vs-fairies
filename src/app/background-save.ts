import type { SaveRepository, SessionSnapshot } from '../core/session-storage';
import type { AutosaveRequest, AutosaveResult } from './autosave.worker';

type Port = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;
interface Job { name: string; stored: string | null; attempts: number; outcome: SaveOutcome }
export interface SaveOutcome {
  /** Receives the save and its recording as text. */
  done(kept: string): void;
  failed(error: unknown): void;
  /** The worker did not start, so the caller has to save by itself. */
  unavailable(): void;
}

const createWorker = (): Port => new Worker(new URL('./autosave.worker.ts', import.meta.url), { type: 'module' });
/** Another tab may save at the same time. Then the worker adds the match to the new text. */
const MAX_ATTEMPTS = 3;

/** Autosaves on another thread. The main thread only hands over the match and stores the finished text. */
export class BackgroundSave {
  private worker?: Port;
  private job?: Job;
  private id = 0;
  available: boolean;

  constructor(private readonly repository: Pick<SaveRepository, 'text' | 'replaceText'>, private readonly create?: () => Port) {
    this.available = !!create || typeof Worker !== 'undefined';
  }

  get busy() { return !!this.job; }

  save(name: string, snapshot: SessionSnapshot, outcome: SaveOutcome) {
    this.job = { name, stored: null, attempts: 0, outcome };
    this.post(this.job, snapshot);
  }

  /** Forgets the running save, because a newer one was made at once. */
  cancel() { this.job = undefined; this.id++; }

  private post(job: Job, snapshot?: SessionSnapshot) {
    try {
      const worker = this.worker ??= (this.create ?? createWorker)();
      worker.onmessage = ({ data }: MessageEvent<AutosaveResult>) => { if (data.id === this.id && this.job) this.receive(this.job, data); };
      worker.onerror = () => this.breakDown();
      job.stored = this.repository.text;
      job.attempts++;
      worker.postMessage({ id: ++this.id, name: job.name, snapshot, stored: job.stored } satisfies AutosaveRequest);
    } catch (error) {
      console.warn('Could not save in the background', error);
      this.breakDown();
    }
  }

  private receive(job: Job, result: AutosaveResult) {
    try {
      if ('error' in result) throw new Error(result.error);
      if (!this.repository.replaceText(job.stored, result.text)) {
        if (job.attempts >= MAX_ATTEMPTS) throw new Error('another tab keeps saving');
        this.post(job);
        return;
      }
    } catch (error) {
      this.job = undefined;
      job.outcome.failed(error);
      return;
    }
    this.job = undefined;
    job.outcome.done(result.kept);
  }

  private breakDown() {
    const { job } = this;
    this.available = false;
    this.worker?.terminate();
    this.worker = undefined;
    this.cancel();
    job?.outcome.unavailable();
  }
}
