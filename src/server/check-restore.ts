import { serverCompatibilityFingerprint } from './compatibility';
import { checkRestore } from './restore-check';

// The init container supplies a disposable copy, never the live data directory.
checkRestore('/tmp/restore', serverCompatibilityFingerprint(), {
  failOnIncompatible: process.env.RTS_FAIL_ON_INCOMPATIBLE_MATCHES === '1',
});
