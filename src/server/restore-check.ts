import { statSync } from 'node:fs';
import { join } from 'node:path';
import { ServerStore } from './store';

export interface StoredMatchRef {
  id: string;
  tick: number;
  engineHash: string;
}

export interface RestoreCheckReport {
  engineHash: string;
  total: number;
  compatible: number;
  incompatibleFinished: StoredMatchRef[];
  incompatibleUnfinished: StoredMatchRef[];
}

export interface RestoreCheckOptions {
  failOnIncompatible?: boolean;
  logger?: Pick<Console, 'log' | 'warn'>;
}

/**
 * Rehearses ServerStore schema migrations and SQLite integrity on a disposable
 * database copy, then reports stored-match compatibility against the new build.
 */
export function checkRestore(dataDir: string, engineHash: string, options: RestoreCheckOptions = {}): RestoreCheckReport {
  const dbPath = join(dataDir, 'server.sqlite');
  if (!statSync(dbPath).size) throw new Error('Missing snapshot');
  const logger = options.logger ?? console;
  const store = new ServerStore(dataDir, engineHash);
  try {
    const rows = store.db.prepare('PRAGMA integrity_check').all();
    if (rows.length !== 1 || rows[0].integrity_check !== 'ok') {
      throw new Error('SQLite integrity check failed after migration');
    }
    const stored = store.matches();
    let total = 0;
    let compatible = 0;
    const incompatibleFinished: StoredMatchRef[] = [];
    const incompatibleUnfinished: StoredMatchRef[] = [];
    for (const saved of stored) {
      total++;
      if (saved.engineHash === engineHash) {
        compatible++;
        continue;
      }
      const ref: StoredMatchRef = { id: saved.id, tick: saved.tick, engineHash: saved.engineHash };
      if (saved.finished) incompatibleFinished.push(ref);
      else incompatibleUnfinished.push(ref);
    }
    const shortEngine = engineHash.slice(0, 12);
    logger.log(`Restore check ok: ${total} stored match(es) (${compatible} compatible, ${incompatibleFinished.length} finished archived, ${incompatibleUnfinished.length} unfinished incompatible; engine ${shortEngine}).`);
    if (incompatibleFinished.length) {
      logger.log(`Restore check notice: ${incompatibleFinished.length} finished match(es) from earlier engine build(s) will be archived read-only with data preserved.`);
    }
    if (incompatibleUnfinished.length) {
      const summary = incompatibleUnfinished.map(match => `${match.id}@tick=${match.tick}(engine=${(match.engineHash || 'unknown').slice(0, 12)})`).join(', ');
      const message = `Restore check WARNING: ${incompatibleUnfinished.length} unfinished stored match(es) cannot resume on engine ${shortEngine} and will be suspended with data preserved: ${summary}`;
      logger.warn(message);
      if (options.failOnIncompatible) {
        throw new Error(`Refusing startup with ${incompatibleUnfinished.length} incompatible unfinished match(es) on engine ${shortEngine}: ${summary}. Finish them on their original build or unset RTS_FAIL_ON_INCOMPATIBLE_MATCHES to start with them suspended.`);
      }
    }
    return { engineHash, total, compatible, incompatibleFinished, incompatibleUnfinished };
  } finally {
    store.close();
  }
}
