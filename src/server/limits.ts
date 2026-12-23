import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';

/** Bounds that keep one busy or careless client from exhausting the shared server process. */
export const SERVER_LIMITS = {
  authAttemptsPerMinute: 30,
  writesPerMinute: 240,
  openLobbiesPerAccount: 8,
  unfinishedMatchesPerAccount: 10,
  /** Of those, how many may be simulated at once, so that a few accounts cannot fill the server. */
  runningMatchesPerAccount: 3,
  /** Matches being simulated at once. Paused and finished matches do not count. */
  runningMatches: 24,
  spectatorsPerMatch: 64,
  listedLobbies: 200,
  listedOwnMatches: 50,
};

/** How long unattended state stays before the server reclaims it. */
export const RETENTION = {
  /** Nobody is connected: stop simulating. The match resumes when a player returns. */
  idleMatchPauseMs: 2 * 60_000,
  /** Still nobody: release the memory. The database record is kept. */
  idleMatchUnloadMs: 24 * 60 * 60_000,
  /** Finished and unwatched: release the memory and its spectator frames. */
  finishedMatchMs: 15 * 60_000,
  /** An unstarted lobby whose members no longer look at it. */
  idleLobbyMs: 30 * 60_000,
  heartbeatMs: 30_000,
};
export type Retention = typeof RETENTION;

/** Fixed one-minute windows, forgotten as soon as they expire. */
export class RateLimiter {
  private windows = new Map<string, { count: number; startedAt: number }>();
  constructor(private readonly limit: number, private readonly windowMs = 60_000) {}
  allow(key: string, now = Date.now()): boolean {
    let window = this.windows.get(key);
    if (!window || now - window.startedAt >= this.windowMs) this.windows.set(key, window = { count: 0, startedAt: now });
    return ++window.count <= this.limit;
  }
  prune(now = Date.now()) {
    for (const [key, window] of this.windows) if (now - window.startedAt >= this.windowMs) this.windows.delete(key);
  }
  get size() { return this.windows.size; }
}

/**
 * The client a sign-in limit counts. One IPv6 customer usually holds a whole /64 and can use any
 * address in it, so those addresses share one limit.
 */
export function addressGroup(address: string): string {
  if (isIP(address) !== 6) return address;
  // URL parsing gives the shortest form, with hexadecimal groups only.
  const [head, tail] = new URL(`http://[${address.replace(/%.*$/, '')}]`).hostname.slice(1, -1).split('::');
  const start = head ? head.split(':') : [], end = tail ? tail.split(':') : [];
  const groups = tail === undefined ? start : [...start, ...Array<string>(8 - start.length - end.length).fill('0'), ...end];
  if (groups.slice(0, 5).every(group => group === '0') && groups[5] === 'ffff') return groups.slice(6).flatMap(group => { const value = parseInt(group, 16); return [value >> 8, value & 255]; }).join('.');
  return `${groups.slice(0, 4).join(':')}::/64`;
}

const LOOPBACK = ['127.0.0.0/8', '::1'];
const plainAddress = (address: string) => address.replace(/^::ffff:(?=\d+\.)/i, '');

/**
 * Finds the address that sign-in limits apply to. X-Forwarded-For is believed only when the
 * connection itself comes from a listed proxy, and then only its last entry, which that proxy wrote.
 */
export function clientAddressReader(proxies: readonly string[], trustLoopback = false) {
  const trusted = new BlockList();
  for (const entry of [...(trustLoopback ? LOOPBACK : []), ...proxies]) {
    const [address, prefix, extra] = entry.split('/'), version = isIP(address);
    const bits = prefix === undefined ? (version === 6 ? 128 : 32) : /^\d+$/.test(prefix) ? Number(prefix) : NaN;
    if (!version || extra !== undefined || !(bits <= (version === 6 ? 128 : 32))) throw new Error(`Trusted proxy "${entry}" must be an IP address or CIDR range.`);
    trusted.addSubnet(address, bits, version === 6 ? 'ipv6' : 'ipv4');
  }
  return (request: IncomingMessage): string => {
    const direct = plainAddress(request.socket.remoteAddress ?? ''), version = isIP(direct);
    if (!version) return 'unknown';
    if (!trusted.check(direct, version === 6 ? 'ipv6' : 'ipv4')) return direct;
    const header = request.headers['x-forwarded-for'];
    const forwarded = plainAddress((Array.isArray(header) ? header.join(',') : header ?? '').split(',').at(-1)!.trim());
    return isIP(forwarded) ? forwarded : direct;
  };
}
