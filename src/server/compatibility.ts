import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function compatibilityFingerprint(entryFile = fileURLToPath(import.meta.url)): string {
  const hash = createHash('sha256');
  const coreDirectory = resolve(entryFile, '../../core');
  if (existsSync(coreDirectory)) {
    for (const directory of [coreDirectory, resolve(entryFile, '..')]) {
      for (const filename of readdirSync(directory).filter(filename => filename.endsWith('.ts')).sort()) {
        hash.update(`${directory.endsWith('core') ? 'core' : 'server'}/${filename}`).update(readFileSync(resolve(directory, filename)));
      }
    }
    hash.update(readFileSync(resolve(entryFile, '../../online/protocol.ts')));
  } else {
    hash.update(readFileSync(entryFile)); // Production bundle contains the complete core and server.
  }
  return hash.digest('hex');
}

export function serverCompatibilityFingerprint(fromFile = fileURLToPath(import.meta.url)): string {
  const bundledServer = resolve(fromFile, '../rts-server.js');
  return compatibilityFingerprint(existsSync(bundledServer) ? bundledServer : fromFile);
}
