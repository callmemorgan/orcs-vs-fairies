import { statSync } from 'node:fs';
import { ServerStore } from './store';

// The init container supplies a disposable copy, never the live data directory.
if (!statSync('/tmp/restore/server.sqlite').size) throw new Error('Missing snapshot');
const store = new ServerStore('/tmp/restore', 'migration-check');
try {
  const rows = store.db.prepare('PRAGMA integrity_check').all();
  if (rows.length !== 1 || rows[0].integrity_check !== 'ok') {
    throw new Error('SQLite integrity check failed after migration');
  }
} finally {
  store.close();
}
